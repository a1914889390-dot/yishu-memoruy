#!/usr/bin/env node
// 忆枢管理面板：属于本体的本机 Web 工具（有意不依赖 DSH 的 UI 插件 API，DSH 之外也能管）。
// 安全姿态（第 0 章）：只绑定 127.0.0.1；API 令牌鉴权；面板写操作全部经 core 落审计（actor=panel）；
// 受控级默认掩码（数据落盘即脱敏），解封只走 core.revealControlled 并留审计；绝密不在库里，面板无从显示。
// 零依赖：Node 标准库 http + 手写 stored-ZIP 导出。
import { createServer } from 'node:http';
import { existsSync, readFileSync, chmodSync, readdirSync, openSync, fstatSync, readSync, closeSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { MemoryCore, loadConfig, exportFileList, readForgetShadow } from '../../core/src/index.js';
import { writeFileAtomic } from '../../core/src/util.js';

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
    writeFileAtomic(tokenFile, token + '\n', { mode: 0o600 });
    try { chmodSync(tokenFile, 0o600); } catch { /* 个别平台忽略 */ }
    tokenSource = `${tokenFile}（首次启动已生成）`;
  }
}
// ---------- 旁路子令牌（P3 #14 / A37 令牌分面） ----------
// 一把 panel.token 通行两面板 + 两旁路的旧形态到此分面：旁路（TTS/股票
// 分析）改用独立 sidecar.token——QQ 插件经 readSidecarToken 优先读它。
// 由本进程（数据目录的令牌管理方，与 panel.token 同口径）首次启动生成，
// 0600；已存在则沿用。面板自身的校验仍只认 panel.token，两把钥匙自此
// 各开各的锁：轮换/泄露互不连带。
const sidecarTokenFile = join(dataDir, 'sidecar.token');
let sidecarTokenSource = '';
if (existsSync(sidecarTokenFile)) { sidecarTokenSource = sidecarTokenFile; }
else {
  const st = randomBytes(24).toString('hex');
  writeFileAtomic(sidecarTokenFile, st + '\n', { mode: 0o600 });
  try { chmodSync(sidecarTokenFile, 0o600); } catch { /* 个别平台忽略 */ }
  sidecarTokenSource = `${sidecarTokenFile}（首次启动已生成）`;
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
function crc32Update(c, buf) { for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return c; }
function crc32(buf) { return (crc32Update(0xffffffff, buf) ^ 0xffffffff) >>> 0; }
// A33（审计）：导出改流式——旧实现把整个数据目录逐文件读进内存再拼 zip，
// data 含 media 图片库时可达数百 MB、顶爆面板进程。现逐文件分块读、分块
// 写响应：本地头用数据描述符（bit3）占位 CRC/大小、数据后补描述符，单遍
// 读完；内存只驻留当前分块 + 中央目录（每文件 46B+文件名），与目录总
// 大小脱钩。格式仍为 stored（无压缩），与旧导出可互解。
async function streamZip(res, files) {
  const central = [];
  let offset = 0, count = 0;
  const dosTime = (d) => {
    const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() >> 1) & 31);
    const date = (((Math.max(1980, d.getFullYear()) - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
    return { time, date };
  };
  const write = (buf) => new Promise((resolve) => { offset += buf.length; if (res.write(buf)) resolve(); else res.once('drain', resolve); });
  for (const f of files) {
    let fd;
    try { fd = openSync(f.path, 'r'); } catch { continue; } // 读不开的文件跳过，不让单个坏文件毁整份导出
    try {
      const st = fstatSync(fd);
      const nameBuf = Buffer.from(f.rel, 'utf8');
      const { time, date } = dosTime(st.mtime || new Date());
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0808, 6); // UTF-8 + 数据描述符
      local.writeUInt16LE(0, 8); local.writeUInt16LE(time, 10); local.writeUInt16LE(date, 12);
      local.writeUInt32LE(0, 14); local.writeUInt32LE(0, 18); local.writeUInt32LE(0, 22); // CRC/大小在描述符里
      local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
      const localOffset = offset;
      await write(local); await write(nameBuf);
      let crc = 0xffffffff, size = 0;
      const chunk = Buffer.alloc(1024 * 1024);
      let n;
      while ((n = readSync(fd, chunk, 0, chunk.length, null)) > 0) {
        const part = n === chunk.length ? chunk : chunk.subarray(0, n);
        crc = crc32Update(crc, part); size += n;
        await write(part);
      }
      crc = (crc ^ 0xffffffff) >>> 0;
      const desc = Buffer.alloc(16);
      desc.writeUInt32LE(0x08074b50, 0); desc.writeUInt32LE(crc, 4); desc.writeUInt32LE(size, 8); desc.writeUInt32LE(size, 12);
      await write(desc);
      const cen = Buffer.alloc(46);
      cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0808, 8);
      cen.writeUInt16LE(0, 10); cen.writeUInt16LE(time, 12); cen.writeUInt16LE(date, 14);
      cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(size, 20); cen.writeUInt32LE(size, 24);
      cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(0, 38); cen.writeUInt32LE(localOffset, 42);
      central.push(cen, nameBuf);
      count++;
    } finally { try { closeSync(fd); } catch { /* 忽略 */ } }
  }
  const centralStart = offset;
  for (const b of central) await write(b);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
  end.writeUInt32LE(offset - centralStart, 12); end.writeUInt32LE(centralStart, 16);
  await write(end);
  return { files: count, bytes: offset };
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
    // A11（审计）：查询参数令牌只保留给导出下载一个回退通道（前端导出按钮
    // 是裸 <a href> 链接、带不了请求头）；其余 API 一律只认请求头——令牌
    // 不再随每条 API 的 URL 进浏览器历史与中间日志。
    const given = req.headers['x-yishu-token'] || (path === '/api/export' ? url.searchParams.get('token') : '') || '';
    if (!tokenOk(given)) { sendJson(res, 401, { error: '未授权：缺少或错误的面板令牌（请求头 X-Yishu-Token）' }); return; }

    const seg = path.split('/').filter(Boolean); // ['api', ...]
    const body = (req.method === 'POST') ? await readBody(req) : {};
    // A11（审计）：/api/people/:id 全路由统一穿越守卫——底层以 id 拼
    // people/<id>.json 路径，含路径分隔符或 .. 段的 id 在分发前一律拒绝。
    // 人物 id 形态由各器官自定（UIN/owner 等），不用字符集白名单防误伤。
    if (seg[1] === 'people' && seg[2]) {
      const pidCheck = decodeURIComponent(seg[2]);
      if (!pidCheck || pidCheck.includes('/') || pidCheck.includes('\\') || pidCheck.split(/[\\/]/).includes('..')) {
        return sendJson(res, 400, { error: '人物 id 形状非法' });
      }
    }

    // ----- 总览 -----
    if (req.method === 'GET' && path === '/api/overview') {
      const ov = core.overview();
      ov.event_queue = core.busStats(); // 事件队列（10.5 节）：各级待处理数 / 最高待处理等级 / 通胀警告（进程内近似统计）
      return sendJson(res, 200, ov);
    }
    // ----- 脾气账（N7 片 1）：模式开关 / 各人 grievance 与档位 / 近 7 天失望计数（爸爸目标带 ≤2 次/周）/ 遗忘律影子汇总 -----
    if (req.method === 'GET' && path === '/api/temper') {
      let forgetShadow = null;
      try { forgetShadow = readForgetShadow(core.store); } catch { /* 影子读不到不拦本路由 */ }
      return sendJson(res, 200, { temper: typeof core.temperStatus === 'function' ? core.temperStatus() : null, forget_shadow: forgetShadow });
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
      const pid = decodeURIComponent(seg[2]);
      // A11（审计）：personDetail 底层以 id 拼 people/<id>.json 路径——含
      // 路径分隔符或 .. 段的 id 一律拒绝（穿越守卫）。人物 id 形态由各
      // 器官自定（UIN/owner 等），不用字符集白名单，避免误伤合法 id。
      if (!pid || pid.includes('/') || pid.includes('\\') || pid.split(/[\\/]/).includes('..')) return sendJson(res, 400, { error: '人物 id 形状非法' });
      const d = core.personDetail(pid);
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
            superseded_at: p.superseded_at || null,
            facts: (p.fact_drafts || []).length, affinity: (p.affinity_drafts || []).length + (p.drift_drafts || []).length });
        }
      } catch { /* 无预览目录时返回空 */ }
      items.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return sendJson(res, 200, { items });
    }
    if (req.method === 'GET' && seg[1] === 'previews' && seg[2]) {
      const id = decodeURIComponent(seg[2]);
      // A11（审计）：id 先过白名单字符集再拼路径——%2e%2e%2f 类编码不得
      // 逃出 previews 目录读任意 .json/.md。preview_id 是系统生成的
      // pv_<日期>_<序号> 形态，白名单不误伤。
      if (!/^[A-Za-z0-9_-]+$/.test(id)) return sendJson(res, 400, { error: '预览 id 形状非法' });
      const jf = join(core.store.paths.previews, `${id}.json`);
      const mf = join(core.store.paths.previews, `${id}.md`);
      if (!existsSync(jf)) return sendJson(res, 404, { error: '预览不存在' });
      return sendJson(res, 200, { preview: JSON.parse(readFileSync(jf, 'utf8')), md: existsSync(mf) ? readFileSync(mf, 'utf8') : '' });
    }
    if (req.method === 'POST' && seg[1] === 'previews' && seg[2] && seg[3] === 'apply') {
      const pid = decodeURIComponent(seg[2]);
      if (!/^[A-Za-z0-9_-]+$/.test(pid)) return sendJson(res, 400, { error: '预览 id 形状非法' });
      const r = core.consolidateApply(pid, {});
      return r.error ? sendJson(res, 400, { error: r.error }) : sendJson(res, 200, r);
    }
    // ----- 审计与安全 -----
    if (req.method === 'GET' && path === '/api/audit') {
      return sendJson(res, 200, core.listAudit({ limit: Number(url.searchParams.get('limit') || 100), action: url.searchParams.get('action') || undefined }));
    }
    if (req.method === 'GET' && path === '/api/secret-refs') return sendJson(res, 200, core.listSecretRefs());
    if (req.method === 'GET' && path === '/api/export') {
      const files = exportFileList(core.store).filter((f) => f.rel !== 'panel.token' && f.rel !== 'sidecar.token'); // 令牌绝不随导出外带（A37 分面后两把都滤）
      // A33：流式写出（见 streamZip）——不再整目录读入内存、无 content-length
      res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="yishu-data-export.zip"' });
      const r = await streamZip(res, files);
      core.audit('panel_export', { files: r.files, bytes: r.bytes });
      res.end();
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
    // 一键遗忘（P3 #14 / A24）：级联真删除——与封存相邻但语义不同：封存是
    // 压下去不看，遗忘是连落点一起删净、只留墓碑。主人面专用（令牌已校验）。
    if (req.method === 'POST' && path === '/api/forget') {
      const r = core.forget({ kind: String(body.kind || ''), id: String(body.id || ''), reason: body.reason ? String(body.reason) : undefined });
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
  console.log(`旁路子令牌：${sidecarTokenSource}（A37 分面：TTS/分析旁路专用，与面板令牌互不连带）`);
});

// ---------- 夜间深巩固触发面（批10 / A39 定案） ----------
// 原触发面在 DSH 插件内（宿主 jobs.schedule → ctx 定时器逐级降级）：生产三夜
// 零触发——两条路都与宿主插件上下文同生死、日志走宿主内部通道不可外验（诊断
// 见 BATCH10-A39-REPORT）。改由本独立进程（不随 DSH 重启、守护巡检保活）的
// 分钟节拍驱动：每拍只敲门，due 判定/当日防重/mode 分支全在
// core.nightlyConsolidate（mode/schedule 每次现读 config）；错过 03:00（整机
// 睡眠/进程重启）由下一拍追赶补跑，当日只跑一次。
// ---------- 配置热重载节拍（P1 #10 / A16） ----------
// 面板自己保存参数时已同步 reloadCore；这一拍兜的是外部变更（手改 config.yaml、
// 其他进程保存）：每分钟对一次 mtime，变了就热重载本进程 core。失败保留旧配置
// 并打日志，不静默、不崩面板。插件与 MCP 进程各有自己的同口径轮询。
const configWatchBeat = setInterval(() => {
  try {
    if (typeof core.reloadConfigIfChanged !== 'function') return;
    const r = core.reloadConfigIfChanged();
    if (r && r.changed) console.log('[yishu] 配置已热重载（config.yaml 外部变更，A16）');
    else if (r && r.error) console.error(`[yishu] 配置热重载失败，保留旧配置：${r.error}`);
  } catch (e) { console.error(`[yishu] 配置热重载节拍异常：${(e && e.message) || e}`); }
}, 60 * 1000);
if (configWatchBeat.unref) configWatchBeat.unref();

const nightlyBeat = setInterval(() => {
  try {
    const r = core.nightlyConsolidate({ via: 'panel-beat' });
    if (r && r.ran) {
      console.log(`[yishu] 夜间巩固已执行：mode=${r.mode}，预览 ${r.preview_id || '—'}，事件 ${r.events_considered ?? '—'} 条${r.error ? `，失败：${r.error}` : (r.applied ? '，已自动落盘' : '')}`);
    }
  } catch (e) { console.error(`[yishu] 夜间巩固节拍异常：${(e && e.message) || e}`); }
}, 60 * 1000);
if (nightlyBeat.unref) nightlyBeat.unref();

// ---------- 压力巩固节拍（P3 #14 / A23） ----------
// 双触发的压力腿：宿主上下文占用真信号未接线，core 以未巩固缓冲估算 token
// 为代理量（pressureConsolidate 内判定，含滞回与 trigger_mode 门）；本拍与
// 夜间拍同节拍，只敲门、有动作才打日志。判定全在 core、面板不复算口径。
const pressureBeat = setInterval(() => {
  try {
    if (typeof core.pressureConsolidate !== 'function') return;
    const r = core.pressureConsolidate({ via: 'panel-beat' });
    if (r && r.ran) {
      console.log(`[yishu] 压力巩固已执行：代理压力 ${r.pressure}，未巩固 ${r.pending_events} 条/约 ${r.tokens} token，新增事实 ${(r.facts_added || []).length} 条`);
    }
  } catch (e) { console.error(`[yishu] 压力巩固节拍异常：${(e && e.message) || e}`); }
}, 60 * 1000);
if (pressureBeat.unref) pressureBeat.unref();

// ---------- 前瞻影子评估节拍（P1 #9a / grind43） ----------
// core.driveTick 在生产没有任何自动调用方（A18）：event/person/topic 型
// prospective 登记了也永不评估、三驱动意图永不生成。转正（9b 真调 driveTick
// 产意图）之前先影子跑：本节拍每 10 分钟调 core.prospectiveShadowEval——只记
// 审计 + 计数，不改条目 status、不产意图、不触发任何发送；命中质量（尤其
// topic 关键词包含的误报率）攒够一周再判转正。core 侧另有同窗防重（10 分钟
// 内重入 skipped），本进程的时间闸只是省下无谓调用。
// 同拍顺带归档：archiveExpiredProspective 此前经 grind43 施工前核清——只有
// core 包装与 CLI 两个手工调用面、无任何自动面（全仓 grep + 面板节拍实读），
// 故并入同一节拍，只做它既定的「过期 armed time 条目转 archived」语义，不扩权。
let lastProsShadowAt = 0;
const prosShadowBeat = setInterval(() => {
  try {
    const nowMs = Date.now();
    if (nowMs - lastProsShadowAt < 10 * 60 * 1000) return;
    lastProsShadowAt = nowMs;
    const arch = core.archiveExpiredProspective({});
    const r = core.prospectiveShadowEval({ via: 'panel-beat' });
    const archN = arch && Array.isArray(arch.archived) ? arch.archived.length : 0;
    if (archN || (r && !r.skipped && r.hits && r.hits.length)) {
      console.log(`[yishu] 前瞻影子评估：armed ${r && !r.skipped ? r.armed : '—'}，命中 ${r && !r.skipped && r.hits.length ? r.hits.map((h) => `${h.pros_id}/${h.type}`).join(',') : '无'}${archN ? `；过期归档 ${archN} 条` : ''}`);
    }
  } catch (e) { console.error(`[yishu] 前瞻影子评估节拍异常：${(e && e.message) || e}`); }
}, 60 * 1000);
if (prosShadowBeat.unref) prosShadowBeat.unref();

// 脾气账评估节拍（N7 片 1 · C 件）：与前瞻影子同拍频（10 分钟），把到点
// 未兑现/已兑现的有锚约定结算成失望/兑现记账——器官 proactiveTick 也会
// 递 firedPros 账评估，两路靠 core 侧 evaluated 幂等防重。默认影子：
// 只落 disappointments.jsonl 与 grievance 账，不进心情（开关在本体配置）。
let lastTemperAt = 0;
const temperBeat = setInterval(() => {
  try {
    const nowMs = Date.now();
    if (nowMs - lastTemperAt < 10 * 60 * 1000) return;
    lastTemperAt = nowMs;
    if (typeof core.n7EvaluateTemper !== 'function') return;
    const r = core.n7EvaluateTemper({});
    if (r && (r.fulfilled || r.late || r.missed)) {
      console.log(`[yishu] 脾气账评估：兑现 ${r.fulfilled || 0}，迟到 ${r.late || 0}，落空 ${r.missed || 0}（模式：${core.cfg && core.cfg.temper && core.cfg.temper.disappoint_enabled ? '真行' : '影子'}）`);
    }
  } catch (e) { console.error(`[yishu] 脾气账评估节拍异常：${(e && e.message) || e}`); }
}, 60 * 1000);
if (temperBeat.unref) temperBeat.unref();
