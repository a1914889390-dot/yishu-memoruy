#!/usr/bin/env node
// 忆枢管理面板：属于本体的本机 Web 工具（有意不依赖 DSH 的 UI 插件 API，DSH 之外也能管）。
// 安全姿态（第 0 章）：只绑定 127.0.0.1；API 令牌鉴权；面板写操作全部经 core 落审计（actor=panel）；
// 受控级默认掩码（数据落盘即脱敏），解封只走 core.revealControlled 并留审计；绝密不在库里，面板无从显示。
// 零依赖：Node 标准库 http + 手写 stored-ZIP 导出。
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync, chmodSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { MemoryCore, loadConfig, exportFileList } from '../../core/src/index.js';

const SRC_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SRC_DIR, '..', '..', '..');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && i + 1 < argv.length) out[a.slice(2)] = argv[++i];
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
const dataDir = args['data-dir'] || process.env.YISHU_DATA_DIR || join(ROOT, 'data');
const configPath = args.config || process.env.YISHU_CONFIG || join(ROOT, 'config.yaml');
const registryPath = args.registry || process.env.YISHU_REGISTRY || join(ROOT, 'organs', 'registry.yaml');

// ---------- 令牌：环境变量优先，否则数据目录 panel.token（首次启动生成，0600） ----------
const tokenFile = join(dataDir, 'panel.token');
let token = process.env.YISHU_PANEL_TOKEN || '';
let tokenSource = token ? '环境变量 YISHU_PANEL_TOKEN' : '';
if (!token) {
  if (existsSync(tokenFile)) { token = readFileSync(tokenFile, 'utf8').trim(); tokenSource = tokenFile; }
  else {
    token = randomBytes(24).toString('hex');
    writeFileSync(tokenFile, token + '\n', { mode: 0o600 });
    try { chmodSync(tokenFile, 0o600); } catch { /* 个别平台忽略 */ }
    tokenSource = `${tokenFile}（首次启动已生成）`;
  }
}
function tokenOk(given) {
  if (!given) return false;
  const a = Buffer.from(String(given)), b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------- 本体（actor=panel：面板发起的审计可与其它通道区分） ----------
let core = new MemoryCore({ dataDir, configPath, registryPath, actor: 'panel' });
function reloadCore() { core = new MemoryCore({ dataDir, configPath, registryPath, actor: 'panel' }); }

// ---------- stored-ZIP（无压缩）写入：导出数据目录用 ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function buildZip(entries) {
  const chunks = [], central = [];
  let offset = 0;
  const dosTime = (d) => {
    const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() >> 1) & 31);
    const date = (((Math.max(1980, d.getFullYear()) - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
    return { time, date };
  };
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data);
    const { time, date } = dosTime(e.mtime || new Date());
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8); local.writeUInt16LE(time, 10); local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(e.data.length, 18); local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, e.data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(0, 10); cen.writeUInt16LE(time, 12); cen.writeUInt16LE(date, 14);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(e.data.length, 20); cen.writeUInt32LE(e.data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(0, 38); cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += local.length + nameBuf.length + e.data.length;
  }
  const centralSize = central.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, ...central, end]);
}

// ---------- HTTP 层 ----------
const htmlPath = join(SRC_DIR, '..', 'public', 'index.html');
const html = existsSync(htmlPath) ? readFileSync(htmlPath, 'utf8') : '<h1>忆枢面板</h1><p>前端文件缺失</p>';

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 2 * 1024 * 1024) { reject(new Error('请求体过大')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try { resolve(JSON.parse(text)); } catch { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const path = url.pathname;
    if (req.method === 'GET' && (path === '/' || path === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(html);
      return;
    }
    if (!path.startsWith('/api/')) { sendJson(res, 404, { error: 'not found' }); return; }
    const given = req.headers['x-yishu-token'] || url.searchParams.get('token') || '';
    if (!tokenOk(given)) { sendJson(res, 401, { error: '未授权：缺少或错误的面板令牌（请求头 X-Yishu-Token）' }); return; }

    const seg = path.split('/').filter(Boolean); // ['api', ...]
    const body = (req.method === 'POST') ? await readBody(req) : {};

    // ----- 总览 -----
    if (req.method === 'GET' && path === '/api/overview') {
      const ov = core.overview();
      ov.event_queue = core.busStats(); // 事件队列（10.5 节）：各级待处理数 / 最高待处理等级 / 通胀警告（进程内近似统计）
      return sendJson(res, 200, ov);
    }
    // ----- 记忆浏览 -----
    if (req.method === 'GET' && path === '/api/events') {
      return sendJson(res, 200, core.listEvents({ person: url.searchParams.get('person') || undefined, q: url.searchParams.get('q') || undefined,
        level: url.searchParams.get('level') || undefined, limit: Number(url.searchParams.get('limit') || 50), offset: Number(url.searchParams.get('offset') || 0) }));
    }
    if (req.method === 'GET' && path === '/api/facts') {
      return sendJson(res, 200, core.listFacts({ status: url.searchParams.get('status') || 'all', q: url.searchParams.get('q') || undefined }));
    }
    if (req.method === 'GET' && path === '/api/people') return sendJson(res, 200, { items: core.store.listPeople().map((p) => ({ ...p, sealed: core.isSealed('person', p.person_id) })) });
    if (req.method === 'GET' && seg[1] === 'people' && seg[2]) {
      const d = core.personDetail(decodeURIComponent(seg[2]));
      return d ? sendJson(res, 200, d) : sendJson(res, 404, { error: '人物不存在' });
    }
    if (req.method === 'GET' && path === '/api/procedural') return sendJson(res, 200, core.listProcedural());
    // ----- 解封受控级（主人通道；core 内已审计，actor=panel 随实例落盘） -----
    if (req.method === 'POST' && path === '/api/reveal') {
      if (!body.id) return sendJson(res, 400, { error: '缺少 id（事件或事实编号）' });
      const data = core.revealControlled(String(body.id));
      return sendJson(res, 200, { found: !!data, data });
    }
    // ----- 参数 -----
    if (req.method === 'GET' && path === '/api/config') return sendJson(res, 200, core.configView());
    if (req.method === 'POST' && path === '/api/config') {
      const r = core.saveConfig(body.values || {});
      if (!r.ok) return sendJson(res, 400, { error: '参数校验未通过', errors: r.errors });
      reloadCore();
      return sendJson(res, 200, { ok: true, values: core.cfg });
    }
    if (req.method === 'POST' && path === '/api/preset') {
      const r = core.applyPreset(String(body.name || ''));
      if (!r.ok) return sendJson(res, 400, { error: '预设应用失败', errors: r.errors });
      reloadCore();
      return sendJson(res, 200, { ok: true, preset: body.name, values: core.cfg });
    }
    // ----- 巩固中心 -----
    if (req.method === 'POST' && path === '/api/consolidate/preview') {
      const p = core.consolidatePreview({});
      return sendJson(res, 200, { preview_id: p.preview_id, created_at: p.created_at, events_considered: p.events_considered,
        fact_drafts: p.fact_drafts, affinity_drafts: p.affinity_drafts, drift_drafts: p.drift_drafts, applied_at: p.applied_at });
    }
    if (req.method === 'POST' && path === '/api/consolidate/light') {
      if (!Array.isArray(body.events)) return sendJson(res, 400, { error: 'events 须为事件数组（轻巩固处理外部增量，按设计即时落盘）' });
      const r = core.consolidateLight(body.events, {});
      return sendJson(res, 200, r);
    }
    if (req.method === 'GET' && path === '/api/previews') {
      const dir = core.store.paths.previews;
      const items = [];
      try {
        for (const f of readdirSync(dir)) {
          if (!f.endsWith('.json')) continue;
          const p = JSON.parse(readFileSync(join(dir, f), 'utf8'));
          items.push({ preview_id: p.preview_id, created_at: p.created_at, events_considered: p.events_considered, applied_at: p.applied_at,
            facts: (p.fact_drafts || []).length, affinity: (p.affinity_drafts || []).length + (p.drift_drafts || []).length });
        }
      } catch { /* 无预览目录时返回空 */ }
      items.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return sendJson(res, 200, { items });
    }
    if (req.method === 'GET' && seg[1] === 'previews' && seg[2]) {
      const id = decodeURIComponent(seg[2]);
      const jf = join(core.store.paths.previews, `${id}.json`);
      const mf = join(core.store.paths.previews, `${id}.md`);
      if (!existsSync(jf)) return sendJson(res, 404, { error: '预览不存在' });
      return sendJson(res, 200, { preview: JSON.parse(readFileSync(jf, 'utf8')), md: existsSync(mf) ? readFileSync(mf, 'utf8') : '' });
    }
    if (req.method === 'POST' && seg[1] === 'previews' && seg[2] && seg[3] === 'apply') {
      const r = core.consolidateApply(decodeURIComponent(seg[2]), {});
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    // ----- 审计与安全 -----
    if (req.method === 'GET' && path === '/api/audit') {
      return sendJson(res, 200, core.listAudit({ limit: Number(url.searchParams.get('limit') || 100), action: url.searchParams.get('action') || undefined }));
    }
    if (req.method === 'GET' && path === '/api/secret-refs') return sendJson(res, 200, core.listSecretRefs());
    if (req.method === 'GET' && path === '/api/export') {
      const files = exportFileList(core.store).filter((f) => f.rel !== 'panel.token'); // 令牌绝不随导出外带
      const entries = files.map((f) => ({ name: f.rel, data: readFileSync(f.path) }));
      const zip = buildZip(entries);
      core.audit('panel_export', { files: entries.length, bytes: zip.length });
      res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="yishu-data-export.zip"', 'content-length': zip.length });
      res.end(zip);
      return;
    }
    // ----- 人格 -----
    if (req.method === 'GET' && path === '/api/persona') return sendJson(res, 200, core.personaOverview());
    if (req.method === 'POST' && path === '/api/persona/trait') {
      if (!body.trait) return sendJson(res, 400, { error: '缺少 trait（特质键）' });
      const r = core.adjustPersonaTrait(String(body.trait), body.value);
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    if (req.method === 'POST' && path === '/api/persona/evolution') {
      // 进化总开关就是 persona.evolution_enabled 参数，走参数保存同一条校验/写回路径
      const r = core.saveConfig({ 'persona.evolution_enabled': !!body.enabled });
      if (!r.ok) return sendJson(res, 400, { error: '开关保存失败', errors: r.errors });
      reloadCore();
      return sendJson(res, 200, { ok: true, evolution_enabled: !!body.enabled });
    }
    if (req.method === 'POST' && path === '/api/persona/restore') {
      if (!body.at) return sendJson(res, 400, { error: '缺少 at（回滚目标时间）' });
      const r = core.restorePersonality(String(body.at));
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }

    // ----- 社交扩展：心智理论 / 信任 / 群体（并入人物相关通道） -----
    if (req.method === 'POST' && seg[1] === 'people' && seg[2] && seg[3] === 'tom') {
      const r = core.addTomEntry(decodeURIComponent(seg[2]), String(body.kind || ''), body.entry || {});
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    if (req.method === 'POST' && seg[1] === 'people' && seg[2] && seg[3] === 'tom-owner') {
      const r = core.setTomBeliefAboutOwner(decodeURIComponent(seg[2]), body.entry || {});
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    if (req.method === 'POST' && seg[1] === 'people' && seg[2] && seg[3] === 'trust') {
      const r = core.adjustTrust(decodeURIComponent(seg[2]), Number(body.delta), { reason: body.reason || '' });
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    if (req.method === 'GET' && path === '/api/groups') return sendJson(res, 200, { items: core.listGroups() });
    if (req.method === 'POST' && path === '/api/groups') {
      const r = core.upsertGroup(body || {});
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    // ----- 封存（全管线隔离；清单与解封是主人管理通道，core 内已审计） -----
    if (req.method === 'GET' && path === '/api/sealed') {
      const s = core.listSealed();
      const items = [
        ...(s.events || []).map((e) => ({ kind: 'event', id: e.id, name: e.summary })),
        ...(s.facts || []).map((f) => ({ kind: 'fact', id: f.id, name: f.summary })),
        ...(s.people || []).map((p) => ({ kind: 'person', id: p.id, name: p.summary })),
      ];
      return sendJson(res, 200, { items });
    }
    if (req.method === 'POST' && path === '/api/seal') {
      const r = core.setSealed(String(body.kind || ''), String(body.id || ''), !!body.sealed, { reason: body.reason || null });
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    // ----- 状态页：心情 / 世界观 / 影响总账 -----
    if (req.method === 'GET' && path === '/api/state') return sendJson(res, 200, core.stateView());
    if (req.method === 'POST' && path === '/api/mood/signal') {
      return sendJson(res, 200, core.moodSignal({ d_valence: Number(body.d_valence) || 0, d_energy: Number(body.d_energy) || 0, source: 'panel', note: body.note || null }));
    }
    if (req.method === 'POST' && path === '/api/beliefs') {
      const r = core.addBelief({ proposition: body.proposition, topic: body.topic, stance: body.stance, confidence: body.confidence,
        evidence: Array.isArray(body.evidence) ? body.evidence : [], source_type: 'manual', status: body.status });
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    if (req.method === 'POST' && seg[1] === 'beliefs' && seg[2] && seg[3] === 'status') {
      const r = core.setBeliefStatus(decodeURIComponent(seg[2]), String(body.status || ''), { confidence: body.confidence, evidence: body.evidence });
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    // ----- 驱动页：主动性 / 预期记忆 -----
    if (req.method === 'GET' && path === '/api/drive') return sendJson(res, 200, core.driveView());
    if (req.method === 'POST' && path === '/api/drive/tick') return sendJson(res, 200, core.driveTick({}));
    if (req.method === 'POST' && path === '/api/loops') {
      const r = core.addLoop({ text: body.text, person_id: body.person_id || null, due_at: body.due_at || null, source: 'manual' });
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    if (req.method === 'POST' && seg[1] === 'loops' && seg[2] && seg[3] === 'close') {
      const r = core.closeLoop(decodeURIComponent(seg[2]));
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    if (req.method === 'POST' && path === '/api/prospective') {
      const r = core.addProspective({ content: body.content, trigger: body.trigger, category: body.category, person_id: body.person_id || null });
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    if (req.method === 'POST' && seg[1] === 'prospective' && seg[2] && seg[3] === 'cancel') {
      const r = core.cancelProspective(decodeURIComponent(seg[2]));
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    if (req.method === 'POST' && seg[1] === 'intentions' && seg[2] && seg[3] === 'status') {
      const r = core.setIntentionStatus(decodeURIComponent(seg[2]), String(body.status || ''));
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    // ----- 学习（驱动页下半区） -----
    if (req.method === 'GET' && path === '/api/learn') return sendJson(res, 200, core.listLearning());
    if (req.method === 'POST' && path === '/api/learn/gap') {
      const r = core.recordGap({ question: body.question, source: body.source, topic: body.topic });
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    if (req.method === 'POST' && path === '/api/learn/ingest') {
      const r = core.ingestLearned({ kind: body.kind, source_tier: body.source_tier, fact: body.fact, text: body.text, topic: body.topic, stance: body.stance, gap_id: body.gap_id });
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    if (req.method === 'POST' && path === '/api/learn/exam') {
      const r = core.examResult({ gap_id: body.gap_id, passed: !!body.passed, note: body.note });
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    if (req.method === 'POST' && path === '/api/learn/promote') {
      const r = core.promoteCandidate(String(body.cand_id || ''));
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    // ----- 内心页：自传 / 意识流 / 预演 / 灵感箱 / 元认知 -----
    if (req.method === 'GET' && path === '/api/inner') return sendJson(res, 200, core.innerView());
    if (req.method === 'POST' && path === '/api/attention/focus') return sendJson(res, 200, core.setFocus(body.topic || null));
    if (req.method === 'POST' && path === '/api/attention/busy') return sendJson(res, 200, core.setBusy(!!body.busy));
    if (req.method === 'POST' && seg[1] === 'ideas' && seg[2] && seg[3] === 'star') {
      const r = core.setIdeaStarred(decodeURIComponent(seg[2]), !!body.starred);
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    if (req.method === 'POST' && seg[1] === 'ideas' && seg[2] && seg[3] === 'delete') {
      const r = core.deleteIdea(decodeURIComponent(seg[2]));
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }

    // ----- 器官（插件） -----
    if (req.method === 'GET' && path === '/api/organs') return sendJson(res, 200, core.readRegistry());
    if (req.method === 'POST' && seg[1] === 'organs' && seg[2] && seg[3] === 'toggle') {
      const r = core.setOrganEnabled(decodeURIComponent(seg[2]), !!body.enabled);
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, { ok: true, organ: r.organ });
    }

    return sendJson(res, 404, { error: 'not found' });
  } catch (e) {
    return sendJson(res, 500, { error: String((e && e.message) || e) });
  }
});

const cfgAtBoot = loadConfig(configPath);
const port = Number(args.port || process.env.YISHU_PANEL_PORT || cfgAtBoot.panel?.port || 18765);
server.listen(port, '127.0.0.1', () => {
  const actual = server.address().port;
  console.log(`忆枢管理面板已启动：http://127.0.0.1:${actual}/`);
  console.log(`PANEL_PORT=${actual}`);
  console.log(`数据目录：${dataDir}｜配置：${configPath}｜注册表：${registryPath}`);
  console.log(`令牌来源：${tokenSource}（请求头 X-Yishu-Token；令牌值不打印到日志）`);
});
