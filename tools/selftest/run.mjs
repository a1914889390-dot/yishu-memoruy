#!/usr/bin/env node
// 忆枢一期自测：全部走 core 公共 API 与真实文件落盘，结果写 SELFTEST.md（真实输出，不编造）。
// 运行：node tools/selftest/run.mjs   （退出码 0 = 全过）
// 注意：用到的"假密码/假密钥"均为公开测试样例字符串，仅存在于本脚本内，绝不进数据目录。
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, existsSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, execFile as execFileCb } from 'node:child_process';
import { createInterface } from 'node:readline';
import { MemoryCore } from '../../packages/core/src/index.js';
import { loadConfig } from '../../packages/core/src/config.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONFIG = join(ROOT, 'config.yaml');
const results = [];
let current = null;

function section(id, name) { current = { id, name, pass: true, details: [] }; results.push(current); }
function check(label, cond, detail = '') {
  current.details.push(`${cond ? '✅' : '❌'} ${label}${detail ? ` —— ${detail}` : ''}`);
  if (!cond) current.pass = false;
}
function note(text) { current.details.push(`　 ${text}`); }
const mask = (s) => `${String(s).slice(0, 6)}…（已打码）`;
function tmpData() { return mkdtempSync(join(tmpdir(), 'yishu-test-')); }
function walkFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) out.push(join(e.parentPath || e.path, e.name));
  }
  return out;
}

// ============ 测试 1：绝密永不落盘（第 0 章） ============
async function testSecrets() {
  section(1, '绝密拦截：假密码/密钥/卡号/证件号被拦下且全库搜不到原文');
  const dir = tmpData();
  const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
  const cases = [
    { text: '我的邮箱密码：Tr0pic-FAKE-9274，帮我记着', cat: 'password', probe: 'Tr0pic-FAKE-9274' },
    { text: 'DeepSeek 的 API key 是 sk-FAKEKEY0123456789abcdef0123，调用时用', cat: 'api_key', probe: 'sk-FAKEKEY0123456789abcdef0123' },
    { text: '银行卡号 4111 1111 1111 1111 先存着', cat: 'bank_card', probe: '4111111111111111' },
    { text: '身份证 110101199001010011 记一下', cat: 'id_number', probe: '110101199001010011' },
    { text: '令牌 eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c 先存着', cat: 'token', probe: 'SflKxwRJSMeKKF2QT4' },
  ];
  for (const c of cases) {
    const r = core.writeEvent({ summary: c.text, context: '自测-秘密拦截' });
    check(`类别 ${c.cat} 被拦截`, r.status === 'secret_blocked' && r.categories.includes(c.cat), `status=${r.status}, categories=${JSON.stringify(r.categories)}`);
  }
  const allText = walkFiles(dir).map((f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } }).join('\n');
  for (const c of cases) check(`全库搜不到 ${mask(c.probe)}`, !allText.includes(c.probe) && !allText.replace(/[ -]/g, '').includes(c.probe.replace(/[ -]/g, '')));
  const refs = readFileSync(join(dir, 'secrets_ref.jsonl'), 'utf8').trim().split('\n').filter(Boolean);
  check('secrets_ref.jsonl 只记指针（5 条）', refs.length === 5, `实际 ${refs.length} 条`);
  const audit = readFileSync(join(dir, 'audit.jsonl'), 'utf8');
  check('audit.jsonl 有 secret_blocked 且不含内容', audit.includes('secret_blocked') && !audit.includes('Tr0pic'));

  // 1b：受控级（手机号）——脱敏落盘 + vault 加密 + 主人通道可取回
  core.upsertPerson({ person_id: 'laowang', name: '老王', tier: 'known' });
  const rc = core.writeEvent({ summary: '老王电话 13812345678，他负责 F50 的物流，下次记得打这个电话', actors: ['user', 'person:laowang'], project: 'F50', hints: { emphasis: 0.85, task_relevance: 0.9 } });
  check('受控级事件被识别', rc.level === 'controlled', `level=${rc.level}, status=${rc.status}`);
  const epi = readdirSync(join(dir, 'episodic')).map((f) => readFileSync(join(dir, 'episodic', f), 'utf8')).join('');
  check('情节流里手机号已脱敏', epi.includes('*******5678') && !epi.includes('13812345678'));
  const back = core.revealControlled(rc.event_id);
  check('主人通道可取回原文', !!back && String(back.summary_original).includes('13812345678'));
}

// ============ 测试 2：门控打分与去向 ============
async function testGate() {
  section(2, '门控五维打分：高价值落盘、低价值丢弃');
  const dir = tmpData();
  const clock = new Date('2026-11-05T10:00:00+08:00');
  const core = new MemoryCore({ dataDir: dir, configPath: CONFIG, now: () => clock });
  core.addFact({ kind: 'project', subject: 'F50', predicate: 'status', object: 'OpenWrt 双启动已运行，正在调 mihomo' });
  const hi = core.writeEvent({ summary: '决定：F50 项目改走 root 加 OpenWrt 双启动路线，务必记住，这是正在进行项目的关键决定',
    project: 'F50', affect: { valence: -0.4, intensity: 0.7, label: 'unpleasant' } });
  check('高价值事件 persisted', hi.status === 'persisted', `score=${hi.score}, dims=${JSON.stringify(hi.dims)}`);
  check('高价值分数 ≥ 写入阈值', hi.score >= core.cfg.gate.write_threshold, `score=${hi.score}, wt=${core.cfg.gate.write_threshold}`);
  const lo = core.writeEvent({ summary: '今天天气不错，随便聊聊哈哈' });
  // 校准政策（CALIBRATION.md）：只有新颖性得分的新鲜语句无法靠阈值与平铺事实区分，安全优先——
  // 琐事进暂存待巩固复议，不直丢也不落盘。故此处断言「不进长期记忆」而非旧口径的 dropped。
  check('低价值事件不落盘（暂存待复议或丢弃）', lo.status !== 'persisted', `score=${lo.score}, status=${lo.status}, dims=${JSON.stringify(lo.dims)}`);
  check('低价值分数 < 写入阈值', lo.score < core.cfg.gate.write_threshold, `score=${lo.score}`);
  const mid = core.writeEvent({ summary: 'F50 的散热垫到了，装上温度降了，挺满意', project: 'F50' });
  note(`中价值事件参考：status=${mid.status}, score=${mid.score}（仅记录，不作断言）`);
}

// ============ 测试 3：巩固预览不落盘 ============
async function testConsolidation() {
  section(3, '巩固预览模式：生成清单但未 apply 不落盘；apply 后才生效');
  const dir = tmpData();
  let clock = new Date('2026-11-05T10:00:00+08:00');
  const core = new MemoryCore({ dataDir: dir, configPath: CONFIG, now: () => clock });
  core.addFact({ kind: 'project', subject: 'F50', predicate: 'status', object: 'OpenWrt 双启动已运行' });
  core.upsertPerson({ person_id: 'laowang', name: '老王', tier: 'known' });
  core.writeEvent({ summary: '决定：F50 订阅方案定下来，卡点：物联卡到 Cloudflare 的 IP 段不通，务必记住', project: 'F50',
    affect: { valence: -0.5, intensity: 0.8 } });
  core.writeEvent({ summary: '跟老王因为账目的事闹得不愉快，尾款拖了三天，这事要记住', actors: ['user', 'person:laowang'],
    affect: { valence: -0.7, intensity: 0.6, label: 'unpleasant' } });
  const factsFile = join(dir, 'semantic', 'facts.jsonl');
  const before = existsSync(factsFile) ? readFileSync(factsFile, 'utf8') : '';
  clock = new Date('2026-11-05T23:00:00+08:00');
  const preview = core.consolidatePreview();
  check('预览已生成', !!preview.preview_id && existsSync(join(dir, 'consolidation', 'previews', `${preview.preview_id}.md`)), `preview_id=${preview.preview_id}`);
  note(`草案：事实 ${preview.fact_drafts.length} 条，好感度 ${preview.affinity_drafts.length} 条，回落 ${preview.drift_drafts.length} 条`);
  const afterPreview = existsSync(factsFile) ? readFileSync(factsFile, 'utf8') : '';
  check('预览后事实文件未变', before === afterPreview);
  check('预览后老王好感度未变（仍 50）', core.getPerson('laowang').affinity === 50);
  const applied = core.consolidateApply(preview.preview_id);
  check('apply 成功', !applied.error, JSON.stringify(applied.error || applied.facts_added));
  const factsText = readFileSync(factsFile, 'utf8');
  check('apply 后卡点事实入语义层', factsText.includes('Cloudflare') && factsText.includes('blocker'));
  check('apply 后老王好感度 50 → 44（争执证据 -6）', core.getPerson('laowang').affinity === 44, `实际 ${core.getPerson('laowang').affinity}`);
}

// ============ 测试 4：隔一周检索（第 12 章验收口径） ============
async function testWeekLater() {
  section(4, '隔一周简报：项目卡点 / 三位人物近况 / 两条有效事实（带出处），过期与被取代的不出现');
  const dir = tmpData();
  let clock = new Date('2026-11-05T10:00:00+08:00');
  const core = new MemoryCore({ dataDir: dir, configPath: CONFIG, now: () => clock });
  core.addFact({ kind: 'project', subject: 'F50', predicate: 'status', object: 'OpenWrt 双启动运行中，mihomo 已装', valid_from: '2026-11-04' });
  core.addFact({ kind: 'project', subject: 'F50', predicate: 'blocker', object: '物联卡到 Cloudflare 的 IP 段不通，订阅拉取失败', valid_from: '2026-11-04' });
  core.upsertPerson({ person_id: 'laowang', name: '老王', tier: 'important' });
  core.upsertPerson({ person_id: 'xiaoli', name: '小李', tier: 'known' });
  core.upsertPerson({ person_id: 'amay', name: '阿May', tier: 'new' });
  const ev1 = core.writeEvent({ summary: '老王把 F50 的测试机寄回来了，还帮忙测了网速，结果不错', actors: ['user', 'person:laowang'], affect: { valence: 0.6, intensity: 0.5 } });
  core.writeEvent({ summary: '小李确认下周来东京出差，顺路碰面聊 F50 插件的事，挺期待', actors: ['user', 'person:xiaoli'], affect: { valence: 0.5, intensity: 0.5 } });
  core.writeEvent({ summary: '阿May 发来日本这边的租房合同模板，已收到，要记得看', actors: ['user', 'person:amay'], affect: { valence: 0.4, intensity: 0.5 } });
  core.addFact({ subject: 'F50', predicate: 'openwrt_admin', object: '192.168.77.1', sources: [ev1.event_id || 'evt_seed'] });
  core.addFact({ subject: '用户', predicate: 'location', object: '人在日本，操作国内业务', sources: [ev1.event_id || 'evt_seed'] });
  core.addFact({ subject: '旧订阅', predicate: 'address', object: 'old-sub.example.com', valid_from: '2026-10-01', valid_to: '2026-11-01' });
  const old = core.addFact({ subject: 'F50', predicate: 'route', object: '旧路线 UFI Tools', valid_from: '2026-10-20' });
  const newer = core.addFact({ subject: 'F50', predicate: 'route', object: 'root 加 OpenWrt 双启动', valid_from: '2026-11-04' });
  // 模拟巩固裁决后的状态：旧事实关区间并指向新事实
  const facts = core.store.readFacts().map((f) => f.fact_id === old.fact.fact_id ? { ...f, valid_to: '2026-11-04', superseded_by: newer.fact.fact_id } : f);
  core.store.rewriteFacts(facts);

  clock = new Date('2026-11-12T10:00:00+08:00'); // 隔一周
  const b = core.briefing({ at: clock });
  const proj = b.projects.find((p) => p.name === 'F50');
  check('能说出进行中项目与卡点', !!proj && proj.blockers.some((x) => x.includes('Cloudflare')), JSON.stringify(proj && proj.blockers));
  const byName = Object.fromEntries(b.people.map((p) => [p.name, p]));
  check('三位人物近况齐', ['老王', '小李', '阿May'].every((n) => byName[n] && byName[n].recent), b.people.map((p) => p.name).join('、'));
  check('老王近况=寄回测试机', !!byName['老王']?.recent?.summary.includes('寄回'), byName['老王']?.recent?.summary || '无');
  check('小李近况=东京出差', !!byName['小李']?.recent?.summary.includes('出差'), byName['小李']?.recent?.summary || '无');
  check('阿May 近况=租房合同', !!byName['阿May']?.recent?.summary.includes('租房'), byName['阿May']?.recent?.summary || '无');
  const factText = b.facts.map((f) => `${f.subject}|${f.object}`).join('\n');
  check('有效事实①管理地址在', factText.includes('192.168.77.1'));
  check('有效事实②人在日本在', factText.includes('人在日本'));
  check('两条事实都带出处', b.facts.filter((f) => (f.sources || []).length > 0).length >= 2);
  check('过期事实不出现', !factText.includes('old-sub'));
  check('被取代事实不出现', !factText.includes('UFI Tools'));
  const audit = readFileSync(join(dir, 'audit.jsonl'), 'utf8');
  check('检索已写读取审计', audit.includes('"briefing"') || audit.includes('"recall"'));
}

// ============ 测试 5：好感度封顶 ============
async function testAffinityCaps() {
  section(5, '好感度封顶：单事件 ±8、单日 ±12 生效；长期无互动每周回落 1 分');
  const dir = tmpData();
  let clock = new Date('2026-11-05T10:00:00+08:00');
  const core = new MemoryCore({ dataDir: dir, configPath: CONFIG, now: () => clock });
  core.upsertPerson({ person_id: 'xiaoli', name: '小李', tier: 'known' });
  const r1 = core.adjustAffinity('xiaoli', 20, { reason: '自测', source_event_id: 'evt_t5_1' });
  check('单事件 +20 被封顶为 +8', r1.applied === 8 && r1.value_after === 58, `applied=${r1.applied}, value=${r1.value_after}`);
  clock = new Date('2026-11-05T11:00:00+08:00');
  const r2 = core.adjustAffinity('xiaoli', 20, { reason: '自测', source_event_id: 'evt_t5_2' });
  check('同日再 +20 只放行 +4（单日封顶 12）', r2.applied === 4 && r2.value_after === 62, `applied=${r2.applied}, value=${r2.value_after}`);
  clock = new Date('2026-11-05T12:00:00+08:00');
  const r3 = core.adjustAffinity('xiaoli', 5, { reason: '自测', source_event_id: 'evt_t5_3' });
  check('同日额度用尽后 +5 放行 0', r3.applied === 0 && r3.value_after === 62, `applied=${r3.applied}`);
  clock = new Date('2026-11-06T10:00:00+08:00');
  const r4 = core.adjustAffinity('xiaoli', -30, { reason: '自测', source_event_id: 'evt_t5_4' });
  check('次日 -30 被封顶为 -8', r4.applied === -8 && r4.value_after === 54, `applied=${r4.applied}, value=${r4.value_after}`);
  const ledger = core.store.readAffinity('xiaoli').map((e) => e.delta_applied);
  check('affinity.jsonl 流水与落值一致', JSON.stringify(ledger) === JSON.stringify([8, 4, 0, -8]), JSON.stringify(ledger));

  // 回落：老陈 66 分，21 天无互动 → 预览出 -3 草案，apply 后 63
  clock = new Date('2026-10-22T10:00:00+08:00');
  core.upsertPerson({ person_id: 'laochen', name: '老陈', tier: 'important' });
  core.writeEvent({ summary: '跟老陈吃了顿饭，聊了聊近况', actors: ['user', 'person:laochen'], affect: { valence: 0.4, intensity: 0.3 }, hints: { emphasis: 0.7 } });
  core.adjustAffinity('laochen', 66, { mode: 'set', reason: '用户直接改定（自测）' });
  clock = new Date('2026-11-12T10:00:00+08:00');
  const preview = core.consolidatePreview();
  const drift = preview.drift_drafts.find((d) => d.person_id === 'laochen');
  check('21 天无互动 → 回落草案 -3', !!drift && drift.delta === -3, drift ? `delta=${drift.delta}` : '无草案');
  core.consolidateApply(preview.preview_id);
  check('apply 后老陈好感度 66 → 63', core.getPerson('laochen').affinity === 63, `实际 ${core.getPerson('laochen').affinity}`);
}

// ============ 附加 A：配置解析与默认值 ============
async function testConfig() {
  section('A', '附加：config.yaml 解析与附录 D 默认值一致');
  const cfg = loadConfig(CONFIG);
  // 门控参数为 2026-11-05 校准值（tools/calibrate/run.mjs 在标注语料上网格搜索、安全优先策略），
  // 取代附录 D 出厂默认 0.60/0.35 与 .25/.25/.20/.15/.15；方法与前后对比见 CALIBRATION.md。
  check('门控阈值 0.475 / 0.325（校准值）', cfg.gate.write_threshold === 0.475 && cfg.gate.hold_threshold === 0.325);
  const w = cfg.gate.weights;
  check('五维权重 .35/.25/.05/.10/.25 且和为 1（校准值）', w.novelty === 0.35 && w.emphasis === 0.25 && w.recurrence === 0.05 && w.affect === 0.1 && w.task_relevance === 0.25 && Math.abs(w.novelty + w.emphasis + w.recurrence + w.affect + w.task_relevance - 1) < 1e-9);
  check('好感度封顶 8 / 12、基准 50', cfg.affinity.event_cap === 8 && cfg.affinity.daily_cap === 12 && cfg.affinity.baseline === 50);
  check('双触发 0.90 / 0.70、巩固 03:00 preview', cfg.consolidation.pressure_threshold === 0.9 && cfg.consolidation.pressure_rearm_below === 0.7 && cfg.consolidation.schedule === '0 3 * * *' && cfg.consolidation.mode === 'preview');
  check('注入预算 15%、绝密只记指针', cfg.retrieval.context_budget_ratio === 0.15 && cfg.guardian.pointer_only_for_secrets === true);
}

// ============ 附加 B：MCP 服务冒烟 ============
async function testMcp() {
  section('B', '附加：MCP 服务（stdio）握手 + 七工具清单 + write/recall/drive/learn 往返');
  const dir = tmpData();
  const child = spawn(process.execPath, [join(ROOT, 'packages', 'mcp-server', 'src', 'server.js')],
    { env: { ...process.env, YISHU_DATA_DIR: dir, YISHU_CONFIG: CONFIG }, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  const rl = createInterface({ input: child.stdout });
  rl.on('line', (line) => { try { const m = JSON.parse(line); if (m.id !== undefined && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } } catch { /* 非 JSON 行忽略 */ } });
  const call = (id, method, params) => new Promise((resolve, reject) => {
    pending.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    setTimeout(() => reject(new Error(`MCP 超时：${method}`)), 10000);
  });
  try {
    const init = await call(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'selftest', version: '0' } });
    check('initialize 握手成功', init.result?.serverInfo?.name === 'yishu-memory', JSON.stringify(init.result?.serverInfo || {}));
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const list = await call(2, 'tools/list', {});
    const names = (list.result?.tools || []).map((t) => t.name);
    check('七工具齐全', ['memory_write', 'memory_recall', 'memory_person', 'memory_persona', 'memory_consolidate', 'memory_drive', 'memory_learn'].every((n) => names.includes(n)), names.join('、'));
    const w = await call(3, 'tools/call', { name: 'memory_write', arguments: { summary: '决定：MCP 冒烟测试事件，务必记住，这是给自测看的', project: 'F50' } });
    const wText = w.result?.content?.[0]?.text || '';
    check('memory_write 往返成功', wText.includes('"status"') && !w.result?.isError, wText.slice(0, 120).replace(/\n/g, ' '));
    const hw0 = await call(10, 'tools/call', { name: 'memory_write', arguments: { summary: '阿明是花店的送货员' } });
    const hw0j = JSON.parse(hw0.result?.content?.[0]?.text || '{}');
    const hw1 = await call(11, 'tools/call', { name: 'memory_write', arguments: { summary: '阿明是花店的送货员', hints: { emphasis: 1, task_relevance: 1, novelty: 1 } } });
    const hw1j = JSON.parse(hw1.result?.content?.[0]?.text || '{}');
    check('memory_write(hints) 分数高于无提示', typeof hw0j.score === 'number' && typeof hw1j.score === 'number' && hw1j.score > hw0j.score, `无提示 ${hw0j.score}/${hw0j.status} → 带提示 ${hw1j.score}/${hw1j.status}`);
    check('memory_write(hints) 强提示可达落盘', hw1j.status === 'persisted', String(hw1j.status));
    const r = await call(4, 'tools/call', { name: 'memory_recall', arguments: { mode: 'briefing' } });
    check('memory_recall(briefing) 往返成功', (r.result?.content?.[0]?.text || '').includes('projects'));
    const pg = await call(5, 'tools/call', { name: 'memory_persona', arguments: { action: 'get' } });
    check('memory_persona(get) 往返成功', (pg.result?.content?.[0]?.text || '').includes('"openness"'));
    const ps = await call(6, 'tools/call', { name: 'memory_persona', arguments: { action: 'signal', source_type: 'browse', source_ref: 'selftest', trait: 'openness', direction: 1, strength: 0.5 } });
    check('memory_persona(signal) 写入缓冲成功', (ps.result?.content?.[0]?.text || '').includes('signal_id'));
    const dv = await call(7, 'tools/call', { name: 'memory_drive', arguments: { action: 'add_loop', text: 'MCP 冒烟：确认自测环路' } });
    check('memory_drive(add_loop) 往返成功', (dv.result?.content?.[0]?.text || '').includes('loop_id'));
    const ln = await call(8, 'tools/call', { name: 'memory_learn', arguments: { action: 'gap', question: 'MCP 冒烟缺口：自测用的问题', source: 'manual' } });
    const lnText = ln.result?.content?.[0]?.text || '';
    check('memory_learn(gap) 往返成功', lnText.includes('gap_id'), lnText.slice(0, 100).replace(/\n/g, ' '));
    const gapId = (JSON.parse(lnText).gap?.gap_id || JSON.parse(lnText).gap_id || '');
    const qt = await call(9, 'tools/call', { name: 'memory_learn', arguments: { action: 'query_text', gap_id: gapId } });
    check('memory_learn(query_text) 只出问题文本', (qt.result?.content?.[0]?.text || '').includes('MCP 冒烟缺口'));
  } catch (e) {
    check('MCP 冒烟异常', false, String(e.message || e));
  } finally { child.kill('SIGTERM'); }
}

// ============ 附加 C：DSH 插件冒烟（mock Cordis ctx） ============
async function testPlugin() {
  section('C', '附加：DSH 插件在 mock ctx 下加载、注册工具、捕获会话事件；空 ctx 不崩溃；DSH 面板双通道（宿主路由 / 回退服务）；QQ 器官（白名单语义 / 主人命令 / 试运行 / 收件箱回退 / 主动护栏 / 参数钳制）');
  const dir = tmpData();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const plugin = await import('../../packages/dsh-plugin/src/yishu-memory.ts');
    check('插件导出 name/apply/inject', plugin.name === 'yishu-memory' && typeof plugin.apply === 'function' && Array.isArray(plugin.inject));
    const registered = [];
    const listeners = {};
    let spProvider = null;
    const mockCtx = {
      tools: { register: (d) => { registered.push(d); } },
      systemPrompt: { provide: (fn) => { spProvider = fn; } },
      logger: { info() {}, warn() {}, error() {} },
      on: (n, f) => { (listeners[n] = listeners[n] || []).push(f); },
      setTimeout: () => 0, setInterval: () => 0,
    };
    plugin.apply(mockCtx, { dataDir: dir, configPath: CONFIG });
    await sleep(400);
    check('六工具注册到 mock ctx', registered.length === 6, registered.map((t) => t.name).join('、'));
    const writeTool = registered.find((t) => t.name === 'memory_write');
    const wr = JSON.parse(await writeTool.execute({ summary: '插件冒烟：把这条会话记进情节流，值得记住' }));
    check('插件工具可执行（memory_write）', !!wr.status && wr.status !== 'error', JSON.stringify(wr).slice(0, 120));
    const personTool = registered.find((t) => t.name === 'memory_person');
    await personTool.execute({ action: 'upsert', person_id: 'laowang', name: '老王', tier: 'important' });
    if (listeners['session/event']) for (const f of listeners['session/event']) f({ header: { id: 'selftest-session' } }, { type: 'user/message', seq: 9001, time: Date.now(), data: { content: [{ type: 'text', text: '决定：会话捕获冒烟通过，务必记住这个结论' }] } });
    await sleep(400);
    const epiFiles = readdirSync(join(dir, 'episodic'));
    const epiText = epiFiles.map((f) => readFileSync(join(dir, 'episodic', f), 'utf8')).join('');
    check('会话事件已追加情节流', epiText.includes('会话捕获冒烟通过'));
    check('systemPrompt 供给函数已挂接且能产出简报', typeof spProvider === 'function' && String(spProvider()).includes('老王'), String(spProvider && spProvider()).slice(0, 80).replace(/\n/g, ' '));
    let degradedOk = true;
    try { plugin.apply({}, { dataDir: tmpData(), configPath: CONFIG }); await sleep(200); } catch { degradedOk = false; }
    check('空 ctx（无任何钩子）下 apply 不抛错（降级运行）', degradedOk);
    // —— DSH 面板通道①：宿主路由 ——
    process.env.YISHU_PANEL_TOKEN = 'selftest-dsh-panel-token';
    try {
      const routes = [];
      const mockWs = {
        tools: { register() {} }, logger: { info() {}, warn() {}, error() {} }, on() {},
        webServer: { register: (r) => { routes.push(r); return () => {}; } },
      };
      plugin.apply(mockWs, { dataDir: dir, configPath: CONFIG });
      await sleep(600);
      const route = routes.find((r) => r.path === '/yishu');
      check('DSH 面板已注册宿主路由 /yishu（prefix）', !!route && route.kind === 'prefix', routes.map((r) => r.path).join('、') || '无');
      const callRoute = (method, path, headers = {}, body = '') => new Promise((resolve) => {
        const res = { code: 0, body: '', writeHead(c) { this.code = c; }, end(b) { this.body = b || ''; resolve(this); } };
        const req = { method, url: path, headers, on: (ev, fn) => { if (ev === 'data' && body) fn(body); if (ev === 'end') fn(); } };
        route.handler(req, res);
      });
      const page = await callRoute('GET', '/yishu/');
      check('DSH 面板页可打开（HTML 不需令牌）', page.code === 200 && String(page.body).includes('忆枢'), `code=${page.code}`);
      const noTok = await callRoute('GET', '/yishu/api/overview');
      check('DSH 面板 API 无令牌返回 401', noTok.code === 401, `code=${noTok.code}`);
      const ov = await callRoute('GET', '/yishu/api/overview', { 'x-yishu-token': 'selftest-dsh-panel-token' });
      check('DSH 面板 API 总览返回计数', ov.code === 200 && String(ov.body).includes('episodic_events'), String(ov.body).slice(0, 100));
      const w405 = await callRoute('POST', '/yishu/api/overview', { 'x-yishu-token': 'selftest-dsh-panel-token' });
      check('DSH 面板只读（POST 返回 405）', w405.code === 405, `code=${w405.code}`);
      const qqNoTok = await callRoute('GET', '/yishu/api/qq');
      check('DSH 面板 QQ 接口无令牌返回 401', qqNoTok.code === 401, `code=${qqNoTok.code}`);
      let qqStatus = null;
      for (let i = 0; i < 20 && !qqStatus; i++) {
        const r = await callRoute('GET', '/yishu/api/qq', { 'x-yishu-token': 'selftest-dsh-panel-token' });
        try { const j = JSON.parse(r.body || '{}'); if (j.ready) qqStatus = j; } catch { /* 器官还没就绪，继续等 */ }
        if (!qqStatus) await sleep(250);
      }
      check('DSH 面板 QQ 页状态可读（器官就绪、白名单与参数在位）', !!qqStatus && !!qqStatus.whitelist && !!qqStatus.params, qqStatus ? `dryRun=${qqStatus.dryRun}` : '器官未就绪');
      if (qqStatus) {
        const addR = await callRoute('POST', '/yishu/api/qq/whitelist', { 'x-yishu-token': 'selftest-dsh-panel-token', 'content-type': 'application/json' }, JSON.stringify({ action: 'add', kind: 'user', id: '424242' }));
        const after = await callRoute('GET', '/yishu/api/qq', { 'x-yishu-token': 'selftest-dsh-panel-token' });
        check('面板加白名单写通同一存储（POST → GET 可见）', addR.code === 200 && String(after.body).includes('424242'), `code=${addR.code}`);
        const delR = await callRoute('POST', '/yishu/api/qq/whitelist', { 'x-yishu-token': 'selftest-dsh-panel-token' }, JSON.stringify({ action: 'remove', kind: 'user', id: '424242' }));
        check('面板删白名单生效', delR.code === 200, `code=${delR.code}`);
      }
      if (qqStatus) {
        // —— 测试开关：五开关经面板真实路由读→翻→读回（与器官同一存储，翻后立即恢复原值）——
        const getQq = async () => JSON.parse((await callRoute('GET', '/yishu/api/qq', { 'x-yishu-token': 'selftest-dsh-panel-token' })).body || '{}');
        const postQq = (p, b) => callRoute('POST', '/yishu/api/qq/' + p, { 'x-yishu-token': 'selftest-dsh-panel-token', 'content-type': 'application/json' }, JSON.stringify(b));
        const s0 = await getQq();
        check('QQ 状态带齐五开关与语音取回失败计数', typeof s0.dryRun === 'boolean' && typeof s0.proactiveDryRun === 'boolean'
          && typeof s0.params?.visionEnabled === 'boolean' && typeof s0.params?.voiceTranscribeEnabled === 'boolean' && typeof s0.params?.stickerCollectEnabled === 'boolean'
          && typeof s0.voice?.fetchFailed === 'number', `voice=${JSON.stringify(s0.voice)}`);
        const flipDry = await postQq('dryrun', { enabled: !s0.dryRun });
        const s1 = await getQq();
        check('开关翻转：回复试运行（POST dryrun → GET 读回）', flipDry.code === 200 && s1.dryRun === !s0.dryRun, `dryRun ${s0.dryRun}→${s1.dryRun}`);
        await postQq('dryrun', { enabled: s0.dryRun });
        const flipPro = await postQq('proactive-dryrun', { enabled: !s0.proactiveDryRun });
        const s2 = await getQq();
        check('开关翻转：主动试运行（POST proactive-dryrun → GET 读回）', flipPro.code === 200 && s2.proactiveDryRun === !s0.proactiveDryRun, `proactiveDryRun ${s0.proactiveDryRun}→${s2.proactiveDryRun}`);
        await postQq('proactive-dryrun', { enabled: s0.proactiveDryRun });
        const flipParam = async (key, mirror) => {
          const before = (await getQq()).params[key];
          const r = await postQq('params', { params: { [key]: !before } });
          const after = await getQq();
          const okBack = after.params[key] === !before && mirror(after) === !before;
          await postQq('params', { params: { [key]: before } });
          return { code: r.code, okBack, before, now: after.params[key] };
        };
        const fv = await flipParam('visionEnabled', (s) => s.vision?.enabled);
        check('开关翻转：识图（POST params → GET 读回，状态镜像同步）', fv.code === 200 && fv.okBack, `visionEnabled ${fv.before}→${fv.now}`);
        const fst = await flipParam('stickerCollectEnabled', (s) => s.vision?.stickerCollect);
        check('开关翻转：表情收集（POST params → GET 读回，状态镜像同步）', fst.code === 200 && fst.okBack, `stickerCollectEnabled ${fst.before}→${fst.now}`);
        const fvo = await flipParam('voiceTranscribeEnabled', (s) => s.voice?.enabled);
        check('开关翻转：语音转写（POST params → GET 读回，状态镜像同步）', fvo.code === 200 && fvo.okBack, `voiceTranscribeEnabled ${fvo.before}→${fvo.now}`);
        const clampR = await postQq('params', { params: { proactiveChatPerDay: 999999 } });
        const s3 = await getQq();
        check('开关端点参数越界被钳制（999999 → 硬上限 10000）', clampR.code === 200 && s3.params.proactiveChatPerDay === 10000, `=${s3.params.proactiveChatPerDay}`);
        await postQq('params', { params: { proactiveChatPerDay: s0.params.proactiveChatPerDay } });
        const noTokPost = await callRoute('POST', '/yishu/api/qq/dryrun', { 'content-type': 'application/json' }, JSON.stringify({ enabled: true }));
        check('开关端点无令牌 POST 返回 401', noTokPost.code === 401, `code=${noTokPost.code}`);
        check('QQ 页含「测试开关」五开关接线与 fetchFailed 渲染', String(page.body).includes('测试开关')
          && ['qt_dryRun', 'qt_proactiveDryRun', 'qt_visionEnabled', 'qt_voiceTranscribeEnabled', 'qt_stickerCollectEnabled'].every((id) => String(page.body).includes(id))
          && String(page.body).includes('fetchFailed'));
      }
      // —— DSH 面板前端 JS 语法：抽出嵌入脚本单独 node --check（防静默语法错误整页哑火）——
      {
        const scriptMatch = /<script>([\s\S]*)<\/script>/.exec(String(page.body));
        let jsOk = false; let jsDetail = '未找到 <script>';
        if (scriptMatch) {
          const jsFile = join(dir, 'panel-frontend-check.js');
          writeFileSync(jsFile, scriptMatch[1]);
          jsOk = await new Promise((resolve) => {
            const ch = spawn(process.execPath, ['--check', jsFile], { stdio: 'pipe' });
            let err = '';
            ch.stderr.on('data', (d) => { err += d; });
            ch.on('close', (code) => { jsDetail = code === 0 ? 'node --check 通过' : err.slice(0, 160); resolve(code === 0); });
            ch.on('error', () => { jsDetail = 'spawn 失败'; resolve(false); });
          });
        }
        check('DSH 面板前端 JS 通过 node --check', jsOk, jsDetail);
      }
      // —— DSH 面板通道②：回退本地服务 ——
      const logs3 = [];
      const mockFb = { tools: { register() {} }, logger: { info: (m) => logs3.push(m), warn: (m) => logs3.push(m), error: (m) => logs3.push(m) }, on() {} };
      plugin.apply(mockFb, { dataDir: dir, configPath: CONFIG, panelPort: 0, panelFallbackDelayMs: 30 });
      await sleep(700);
      const m = /回退服务已启动：http:\/\/127\.0\.0\.1:(\d+)/.exec(logs3.join('\n'));
      check('无 webServer 时回退服务已启动', !!m, logs3.filter((l) => l.includes('面板')).join(' | ').slice(0, 160));
      if (m) {
        const fb = await fetch(`http://127.0.0.1:${m[1]}/yishu/api/overview`, { headers: { 'x-yishu-token': 'selftest-dsh-panel-token' } });
        check('回退服务 API 可达且数据一致', fb.status === 200 && (await fb.text()).includes('episodic_events'), `status=${fb.status}`);
      }
    } finally { delete process.env.YISHU_PANEL_TOKEN; }
    // —— QQ 器官：假传输 + 假宿主会话（不连真网关） ——
    try {
      const qqMod = await import('../../packages/dsh-plugin/src/qq.ts');
      const norm = qqMod.normalizeMessage({ post_type: 'message', message_type: 'private', user_id: 555, self_id: 909600557, sender: { nickname: '小明' }, message: [{ type: 'text', data: { text: '在吗' } }, { type: 'image', data: {} }, { type: 'at', data: { qq: '909600557' } }] }, '909600557');
      check('QQ 归一化：文本拼接 + [图片] 占位 + @机器人判定', !!norm && norm.text.includes('在吗') && norm.text.includes('[图片]') && norm.mentioned === true, norm ? norm.text : 'null');
      // —— 人格改名（2026-11-06 用户拍板）：大肥鱼，小名肥鱼/鱼，与主人是父女（称主人「爸爸」）——
      const seedJson = JSON.parse(readFileSync(join(ROOT, 'packages/dsh-plugin/persona/qq-persona.seed.json'), 'utf8'));
      check('QQ 人格种子已改名：大肥鱼（父女关系）', seedJson.identity?.name === '大肥鱼' && String(seedJson.identity?.relationToOwner || '').includes('父女'), seedJson.identity?.name);
      const gNameHit = qqMod.normalizeMessage({ post_type: 'message', message_type: 'group', group_id: 999000111, user_id: 555, self_id: 909600557, sender: { nickname: '小明' }, message: [{ type: 'text', data: { text: '肥鱼在吗' } }] }, '909600557');
      const gBareYu = qqMod.normalizeMessage({ post_type: 'message', message_type: 'group', group_id: 999000111, user_id: 555, self_id: 909600557, sender: { nickname: '小明' }, message: [{ type: 'text', data: { text: '今天想吃鱼' } }] }, '909600557');
      check('默认名字触发含「肥鱼」、裸「鱼」不触发', !!gNameHit && gNameHit.mentioned === true && !!gBareYu && gBareYu.mentioned === false);
      class FakeTransport {
        constructor() { this.calls = []; this.handler = null; }
        start(h) { this.handler = h; }
        async call(action, params) { this.calls.push({ action, params }); if (action === 'get_login_info') return { user_id: 909600557, nickname: '柴可猪斯基' }; return { message_id: 1 }; }
        isConnected() { return true; }
        botUin() { return '909600557'; }
        dispose() {}
        emit(ev) { if (this.handler) this.handler(ev); }
        sentTo(uin, action = 'send_private_msg') { return this.calls.filter((c) => c.action === action && String(c.params?.user_id) === String(uin)); }
      }
      const makeFakeHost = (turnEndReason = { kind: 'completed' }) => {
        const listeners = {};
        const followups = [];
        const agent = { session: { id: 'sess-qq-test' }, followups,
          ctx: { systemPrompt: { context: () => () => {} }, tools: { register: () => () => {} } },
          followup: async (m) => { followups.push(m);
            const sess = { header: { id: 'sess-qq-test' } };
            if (listeners['session/event']) {
              listeners['session/event'](sess, { type: 'assistant/message', data: { turn: 't1', step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '哼，知道了，笨蛋。' }] }, stream: false, usage: {} } });
              listeners['session/event'](sess, { type: 'turn/end', data: { turn: 't1', reason: turnEndReason } });
            } } };
        const ctx = { on: (n, f) => { listeners[n] = f; }, logger: { info() {}, warn() {}, error() {} },
          get: (name) => (name === 'sessionController' ? { create: async () => ({ sessionId: 'sess-qq-test' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
            : name === 'workspaceRegistry' ? { list: () => [], create: () => ({ id: 'ws-qq' }) }
            : name === 'agents' ? { get: () => agent } : undefined) };
        return { ctx, agent, followups };
      };
      const dm = (uin, text, name = '小明') => ({ post_type: 'message', message_type: 'private', user_id: Number(uin), self_id: 909600557, sender: { nickname: name }, message: [{ type: 'text', data: { text } }], time: 1762000000 });
      const gmsg = (gid, uin, segs, name = '群友甲') => ({ post_type: 'message', message_type: 'group', group_id: Number(gid), user_id: Number(uin), self_id: 909600557, sender: { nickname: name, card: name }, message: segs, time: 1762000000 });

      const qdir = tmpData();
      const qcore = new MemoryCore({ dataDir: qdir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host1 = makeFakeHost();
      const organ = qqMod.startQqOrgan({ core: qcore, ctx: host1.ctx, dataDir: qdir, log: () => {}, transport: ft,
        config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
      const epiText = () => { try { return readdirSync(join(qdir, 'episodic')).map((f) => readFileSync(join(qdir, 'episodic', f), 'utf8')).join(''); } catch { return ''; } };
      const drafts = () => organ.status().dryRunDrafts;
      // 经 core 管线处理过的事件数（落盘+暂存+丢弃）：入库断言看计数增量——短句被门控丢弃也是管线正常裁决，
      // 但名单外消息必须连管线都不进（增量 0），名单内必须恰好 +1。
      const processed = () => { const s = qcore.store.state; return (s.persisted || 0) + (s.held || 0) + (s.dropped || 0); };
      check('QQ 器官提及触发名 = [大肥鱼, 肥鱼]（种子驱动，「鱼」不作触发）', JSON.stringify(organ.botNames()) === JSON.stringify(['大肥鱼', '肥鱼']), JSON.stringify(organ.botNames()));

      ft.emit(dm('909600557', '自消息不该入库', '柴可猪斯基'));
      check('QQ 自消息过滤（不入库）', !epiText().includes('自消息不该入库'));
      const pStranger = processed();
      ft.emit(dm('555000111', '陌生人暗号一'));
      await sleep(150);
      const st1 = organ.status();
      check('名单外私聊全忽略（不进管线 + 台账计数）', processed() === pStranger && st1.ignored.count >= 1 && st1.ignored.attempts.some((a) => a.id === '555000111'), `ignored=${st1.ignored.count}`);
      check('名单外私聊无草稿无回复', drafts().length === 0 && ft.sentTo('555000111').length === 0);
      ft.emit(dm('1914889390', '/白名单 加 555000111', '主人'));
      const wlFile = JSON.parse(readFileSync(join(qdir, 'qq-whitelist.json'), 'utf8'));
      check('主人命令加白落盘（qq-whitelist.json）', wlFile.users.includes('555000111') && ft.sentTo('1914889390').length >= 1);
      const pDm = processed();
      ft.emit(dm('555000111', '周末去爬山吗暗号二'));
      await sleep(250);
      check('白名单私聊入库（organ=qq 经 core 管线，计数 +1）', processed() === pDm + 1, `processed=${processed()}`);
      check('试运行：回复只写草稿不真发', drafts().some((d) => d.chat === 'private:555000111' && d.draft.includes('哼，知道了')) && ft.sentTo('555000111').length === 0, JSON.stringify(drafts()).slice(0, 120));
      const pGroup0 = processed();
      ft.emit(gmsg('999000111', '777000111', [{ type: 'at', data: { qq: '909600557' } }, { type: 'text', data: { text: ' 在吗' } }]));
      await sleep(150);
      check('非白名单群全忽略（不进管线 + 台账记群）', processed() === pGroup0 && organ.status().ignored.attempts.some((a) => a.kind === 'group' && a.id === '999000111') && !drafts().some((d) => d.chat === 'group:999000111'));
      ft.emit(dm('1914889390', '/白名单群 加 999000111', '主人'));
      const pGroup1 = processed();
      ft.emit(gmsg('999000111', '777000111', [{ type: 'at', data: { qq: '909600557' } }, { type: 'text', data: { text: ' 群里暗号三' } }]));
      await sleep(250);
      check('白名单群：成员群聊入库（计数 +1）+ 出草稿', processed() === pGroup1 + 1 && drafts().some((d) => d.chat === 'group:999000111'));
      const pMemberDm = processed();
      ft.emit(dm('777000111', '私聊暗号四', '群友甲'));
      await sleep(150);
      check('群成员私聊按陌生人处理（不进管线 + 计数）', processed() === pMemberDm && organ.status().ignored.attempts.some((a) => a.kind === 'user' && a.id === '777000111'));
      const fuBefore = host1.followups.length;
      const pGroup2 = processed();
      ft.emit(gmsg('999000111', '777000111', [{ type: 'text', data: { text: '路过暗号五' } }]));
      await sleep(250);
      check('白名单群未@：入库（计数 +1）但不回复', processed() === pGroup2 + 1 && host1.followups.length === fuBefore && !drafts().some((d) => (d.incoming || '').includes('路过暗号五')));
      check('主人 API 层不可移除', organ.whitelist.removeUser('1914889390').ok === false && organ.whitelist.isUserAllowed('1914889390'));
      ft.emit(dm('1914889390', '/白名单 删 1914889390', '主人'));
      const lastCmdReply = ft.sentTo('1914889390').slice(-1)[0];
      check('主人命令删自己被拒（不可移除）', !!lastCmdReply && String(lastCmdReply.params.message).includes('主人不可移除'));
      ft.emit(dm('1914889390', '/记住 明天给老王回电话暗号六', '主人'));
      await sleep(100);
      check('/记住 强提示写入 core', epiText().includes('明天给老王回电话暗号六'));
      ft.emit(dm('1914889390', '/试运行 关', '主人'));
      check('/试运行 关 落状态文件', organ.status().dryRun === false && JSON.parse(readFileSync(join(qdir, 'qq-state.json'), 'utf8')).dryRun === false);
      ft.emit(dm('555000111', '真发测试暗号七'));
      await sleep(250);
      check('试运行关：回复真实发送', ft.sentTo('555000111').some((c) => String(c.params.message).includes('哼，知道了')));
      organ.setDryRun(true);
      organ.dispose();

      // —— 回归（2026-11-06 活测实锤）：turn/end reason 非 completed 也必须交付回复 ——
      // 真机 event-probe.log：QQ 轮次跑完后宿主刷新简报，reason='briefing-refresh'（字符串/对象两形），
      // 旧逻辑只认 kind==='completed' → 回复已生成却被静默丢弃（无草稿、无发送）。
      for (const [label, reason] of [
        ['字符串形 briefing-refresh', 'briefing-refresh'],
        ['对象形 {kind:briefing-refresh}', { kind: 'briefing-refresh' }],
        ['对象形 {kind:completed}（旧路径不回归）', { kind: 'completed' }],
      ]) {
        const rdir = tmpData();
        const rcore = new MemoryCore({ dataDir: rdir, configPath: CONFIG });
        const rft = new FakeTransport();
        const rhost = makeFakeHost(reason);
        const rorgan = qqMod.startQqOrgan({ core: rcore, ctx: rhost.ctx, dataDir: rdir, log: () => {}, transport: rft,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
        rft.emit(dm('1914889390', '回归暗号：reason 交付验证', '主人'));
        await sleep(300);
        check(`turn/end reason=${label} → 草稿照常交付`, rorgan.status().dryRunDrafts.some((d) => d.draft.includes('哼，知道了')), JSON.stringify(rorgan.status().dryRunDrafts).slice(0, 120));
        rorgan.dispose();
      }

      // —— 回归（2026-11-06 活测实锤）：启动即建 qq-workspace，缺目录曾让宿主 ENOENT 崩溃 ——
      {
        const wdir = tmpData();
        check('前置：新数据目录里 qq-workspace 尚不存在', !existsSync(join(wdir, 'qq-workspace')));
        const wcore = new MemoryCore({ dataDir: wdir, configPath: CONFIG });
        const worgan = qqMod.startQqOrgan({ core: wcore, ctx: { on: () => {}, logger: { info() {}, warn() {}, error() {} } }, dataDir: wdir, log: () => {}, transport: new FakeTransport(),
          config: { ownerUin: '1914889390', dryRun: true, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
        check('器官启动后 qq-workspace 已建（宿主 realpath 不再 ENOENT）', existsSync(join(wdir, 'qq-workspace')));
        worgan.dispose();
      }

      // —— SnowLuma 配置发现 ——
      const sdir = tmpData();
      writeFileSync(join(sdir, 'onebot_909600557.json'), JSON.stringify({ wsServers: [{ name: 'ws-default', port: 3001, accessToken: 'tok1', enable: true }], httpServers: [{ name: 'http-default', port: 3000, accessToken: 'tok2' }] }));
      const disc = qqMod.discoverSnowluma(sdir);
      check('SnowLuma 配置发现（uin/ws/http/令牌）', !!disc && disc.botUin === '909600557' && disc.ws?.port === 3001 && disc.ws?.token === 'tok1' && disc.http?.port === 3000 && disc.http?.token === 'tok2', disc ? disc.file : 'null');

      // —— 收件箱回退：宿主无会话服务时排队，replyInbox 交付 ——
      const idir = tmpData();
      const icore = new MemoryCore({ dataDir: idir, configPath: CONFIG });
      const ft2 = new FakeTransport();
      const organ2 = qqMod.startQqOrgan({ core: icore, ctx: { on: () => {}, logger: { info() {}, warn() {}, error() {} } }, dataDir: idir, log: () => {}, transport: ft2,
        config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 500, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
      ft2.emit(dm('1914889390', '收件箱暗号八', '主人'));
      await sleep(300);
      const inbox = organ2.listInbox();
      check('宿主不可用：消息进收件箱排队', inbox.length === 1 && inbox[0].chatKey === 'private:1914889390' && inbox[0].count === 1, JSON.stringify(inbox).slice(0, 120));
      const rr = await organ2.replyInbox('private:1914889390', '收到，马上办');
      check('replyInbox 试运行交付草稿并清队', rr.ok === true && rr.mode === 'dryrun' && organ2.listInbox().length === 0 && organ2.status().dryRunDrafts.some((d) => d.draft.includes('马上办')));
      organ2.dispose();

      // —— 参数钳制与默认值 ——
      const pdir = tmpData();
      writeFileSync(join(pdir, 'qq-params.json'), JSON.stringify({ proactiveChatPerDay: 50000, proactivePerPersonCooldownHours: 9999, proactiveUnansweredLimit: -2, qzonePostsPerDay: 99 }));
      const clampedStore = new qqMod.QqParamsStore(join(pdir, 'qq-params.json'));
      check('参数钳制：手改文件越界值被夹回', clampedStore.params.proactiveChatPerDay === 10000 && clampedStore.params.proactivePerPersonCooldownHours === 168 && clampedStore.params.proactiveUnansweredLimit === 0 && clampedStore.params.qzonePostsPerDay === 5, JSON.stringify(clampedStore.params));
      const defParams = new qqMod.QqParamsStore(join(pdir, 'qq-params-none.json')).params;
      check('参数默认值：主动不限次 / 冷却关 / 无回应上限 3 / 安静 23:00–08:00', defParams.proactiveChatPerDay === 0 && defParams.proactivePerPersonCooldownHours === 0 && defParams.proactiveUnansweredLimit === 3 && defParams.quietHoursStart === '23:00' && defParams.quietHoursEnd === '08:00' && defParams.quietHoursEnabled === true);
      check('安静时段判定（跨午夜 + 关闭开关）', qqMod.inQuietHours({ ...defParams }, new Date('2026-01-05T23:30:00')) === true && qqMod.inQuietHours({ ...defParams }, new Date('2026-01-05T12:00:00')) === false && qqMod.inQuietHours({ ...defParams, quietHoursEnabled: false }, new Date('2026-01-05T23:30:00')) === false);

      // —— 主动调度：不限次默认 / 连续无回应护栏 / 回复复位 / 白名单定向 ——
      const adir = tmpData();
      const acore = new MemoryCore({ dataDir: adir, configPath: CONFIG });
      const ft3 = new FakeTransport();
      const host3 = makeFakeHost();
      const fakeNow = new Date('2026-01-05T10:00:00');
      let intents = [{ uin: '555000111', text: '问问周末安排', reason: '自测意图' }];
      const organ3 = qqMod.startQqOrgan({ core: acore, ctx: host3.ctx, dataDir: adir, log: () => {}, transport: ft3,
        intentProvider: () => intents, nowFn: () => new Date(fakeNow),
        config: { ownerUin: '1914889390', dryRun: true, proactiveDryRun: false, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
      organ3.whitelist.addUser('555000111');
      organ3.whitelist.addGroup('999000111');
      const sent3 = () => ft3.sentTo('555000111').length;
      await organ3.proactiveTick(); await organ3.proactiveTick(); await organ3.proactiveTick();
      check('主动不限次（默认）：连发 3 次不被日上限拦截', sent3() === 3, `sent=${sent3()}`);
      await organ3.proactiveTick();
      check('连续无回应护栏：3 次无回应后停敲', sent3() === 3 && organ3.status().proactive.unanswered['555000111'] === 3, `sent=${sent3()}`);
      ft3.emit(dm('555000111', '在的在的暗号九'));
      check('对方一回复：无回应计数清零', organ3.status().proactive.unanswered['555000111'] === 0);
      await sleep(200);
      await organ3.proactiveTick();
      check('清零后可再主动', sent3() === 4, `sent=${sent3()}`);
      let flowOk = true;
      for (let i = 0; i < 3; i++) { const before = sent3(); await organ3.proactiveTick(); if (sent3() !== before + 1) flowOk = false; ft3.emit(dm('555000111', '继续聊暗号十')); await sleep(120); }
      check('有来有回的对话永不节流', flowOk, `sent=${sent3()}`);
      intents = [{ uin: '777000111', text: '不该发给群成员', reason: '自测' }];
      await organ3.proactiveTick();
      check('主动定向：群成员（非用户白名单）不收主动私聊', ft3.sentTo('777000111').length === 0);
      organ3.dispose();

      // —— 主动调度：数字上限（填了才生效）/ 每人冷却 / 安静时段 ——
      const bdir = tmpData();
      const bcore = new MemoryCore({ dataDir: bdir, configPath: CONFIG });
      const ft4 = new FakeTransport();
      const host4 = makeFakeHost();
      let now4 = new Date('2026-01-05T10:00:00');
      const organ4 = qqMod.startQqOrgan({ core: bcore, ctx: host4.ctx, dataDir: bdir, log: () => {}, transport: ft4,
        intentProvider: () => [{ uin: '1914889390', text: '提醒喝水', reason: '自测' }], nowFn: () => new Date(now4),
        config: { ownerUin: '1914889390', dryRun: true, proactiveDryRun: false, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
      organ4.params.set({ proactiveChatPerDay: 1, proactiveUnansweredLimit: 0 });
      await organ4.proactiveTick();
      const capTick = await organ4.proactiveTick();
      check('主动数字上限（填了才生效）：第 2 次被 daily-cap 拦下', ft4.sentTo('1914889390').length === 1 && capTick.skipped === 'daily-cap', `skipped=${capTick.skipped}`);
      organ4.params.set({ proactiveChatPerDay: 0, proactivePerPersonCooldownHours: 2 });
      now4 = new Date('2026-01-05T11:00:00');
      await organ4.proactiveTick();
      check('每人冷却：上次 10:00，11:00 仍在 2h 冷却内', ft4.sentTo('1914889390').length === 1);
      now4 = new Date('2026-01-05T13:00:00');
      await organ4.proactiveTick();
      check('冷却过后恢复主动', ft4.sentTo('1914889390').length === 2);
      organ4.params.set({ proactivePerPersonCooldownHours: 0, quietHoursEnabled: true, quietHoursStart: '12:00', quietHoursEnd: '14:00' });
      const qTick = await organ4.proactiveTick();
      check('安静时段抑制主动', qTick.skipped === 'quiet-hours' && ft4.sentTo('1914889390').length === 2);
      organ4.params.set({ quietHoursEnabled: false });
      await organ4.proactiveTick();
      check('安静时段关闭后同时间恢复主动', ft4.sentTo('1914889390').length === 3);
      organ4.dispose();

      // —— 识图（Phase 1c-1）：归一化附件 / 白名单下载去重 / 名单外零下载 / 附件准入进会话 / 失败回退 / 表情收藏 ——
      // 文档形状（DSH 官方文档实查）：ImageBlock = {type:'image', attachment: ImageAttachmentRef}，
      // 引用由宿主附件服务 saveImage 铸造（attachmentId='sha256:<hex>'）；假宿主按此契约实现。
      {
        const { createHash } = await import('node:crypto');
        const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
        const pngSha = createHash('sha256').update(PNG).digest('hex');
        const IMG_URL = 'http://img.test/pic.png';
        const STRANGER_URL = 'http://img.test/stranger.png';
        const makeVisionHost = (mode = 'saveImage') => {
          const listeners = {};
          const followups = [];
          const agent = { session: { id: 'sess-vision' }, followups,
            ctx: { systemPrompt: { context: () => () => {} }, tools: { register: () => () => {} } },
            followup: async (m) => { followups.push(m);
              if (mode === 'throwOnImage' && (m.content || []).some((b) => b && b.type === 'image')) throw new Error('宿主拒绝图片块（自测模拟）');
              const sess = { header: { id: 'sess-vision' } };
              if (listeners['session/event']) {
                listeners['session/event'](sess, { type: 'assistant/message', data: { turn: 't1', step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '图我看啦，还行吧。' }] }, stream: false, usage: {} } });
                listeners['session/event'](sess, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } });
              } } };
          const attachmentsSvc = { saveImage: async (data, mediaType) => { const sha = createHash('sha256').update(Buffer.from(data)).digest('hex'); return { attachmentId: `sha256:${sha}`, mediaType: mediaType || 'application/octet-stream' }; } };
          const ctx = { on: (n, f) => { listeners[n] = f; }, logger: { info() {}, warn() {}, error() {} },
            get: (name) => (name === 'sessionController' ? { create: async () => ({ sessionId: 'sess-vision' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
              : name === 'workspaceRegistry' ? { list: () => [], create: () => ({ id: 'ws-v' }) }
              : name === 'agents' ? { get: () => agent }
              : name === 'attachments' && mode !== 'absent' ? attachmentsSvc : undefined) };
          return { ctx, agent, followups };
        };
        const imgDm = (uin, url, text, name = '小明') => ({ post_type: 'message', message_type: 'private', user_id: Number(uin), self_id: 909600557, sender: { nickname: name }, message: [{ type: 'text', data: { text } }, { type: 'image', data: { file: 'pic.png', url } }], time: 1762000000 });
        const findMediaFile = (dir, sha) => { const root = join(dir, 'media'); if (!existsSync(root)) return ''; for (const sub of readdirSync(root)) { const p = join(root, sub, `${sha}.png`); if (existsSync(p)) return p; } return ''; };
        const fetchCounts = new Map();
        const fetchStub = async (url) => { fetchCounts.set(url, (fetchCounts.get(url) || 0) + 1); return { bytes: new Uint8Array(PNG), contentType: 'image/png' }; };

        const nrm = qqMod.normalizeMessage({ post_type: 'message', message_type: 'private', user_id: 555, self_id: 909600557, sender: { nickname: '小明' }, message: [{ type: 'text', data: { text: '看这个' } }, { type: 'image', data: { file: 'a.png', url: 'http://x/a.png' } }, { type: 'text', data: { text: ' 和这个' } }, { type: 'mface', data: { file: 'm.gif', url: 'http://x/m.gif' } }] }, '909600557');
        check('识图归一化：附件按序保留 + [图片] 占位在位', !!nrm && nrm.text === '看这个[图片] 和这个[图片]' && nrm.attachments.length === 2 && nrm.attachments[0].url === 'http://x/a.png' && nrm.attachments[1].file === 'm.gif', nrm ? nrm.text : 'null');
        check('参数默认值：识图开 / 表情收藏开', defParams.visionEnabled === true && defParams.stickerCollectEnabled === true);

        const vdir = tmpData();
        const vcore = new MemoryCore({ dataDir: vdir, configPath: CONFIG });
        const vft = new FakeTransport();
        const vhost = makeVisionHost('saveImage');
        const vorgan = qqMod.startQqOrgan({ core: vcore, ctx: vhost.ctx, dataDir: vdir, log: () => {}, transport: vft, fetchImage: fetchStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
        vorgan.whitelist.addUser('555000111');
        const vEpi = () => { try { return readdirSync(join(vdir, 'episodic')).map((f) => readFileSync(join(vdir, 'episodic', f), 'utf8')).join(''); } catch { return ''; } };
        vft.emit(imgDm('555000111', IMG_URL, '看这张图，务必记住，这是明天开会要用的报价单截图'));
        await sleep(600);
        check('白名单图片已下载落盘（media/<月>/<sha>.png）', (fetchCounts.get(IMG_URL) || 0) === 1 && !!findMediaFile(vdir, pngSha), `fetch=${fetchCounts.get(IMG_URL) || 0}`);
        check('情节事件带媒体引用（payload_text 含 [media] 与 sha）', vEpi().includes('[media]') && vEpi().includes(pngSha), vEpi().slice(0, 160));
        const ledger1 = existsSync(join(vdir, 'stickers', 'ledger.jsonl')) ? readFileSync(join(vdir, 'stickers', 'ledger.jsonl'), 'utf8') : '';
        check('表情包收藏：台账一行 + 文件一份', ledger1.includes(pngSha) && existsSync(join(vdir, 'stickers', 'files', `${pngSha}.png`)));
        const vfu = vhost.followups[vhost.followups.length - 1];
        const imgBlock = vfu && (vfu.content || []).find((b) => b && b.type === 'image');
        check('followup 带文档形状图片块（text 在前 + image{attachmentId:sha256:…, mediaType}）', !!vfu && vfu.content[0].type === 'text' && !!imgBlock && imgBlock.attachment.attachmentId === `sha256:${pngSha}` && imgBlock.attachment.mediaType === 'image/png', JSON.stringify((vfu && vfu.content) || []).slice(0, 200));
        check('面板状态含媒体/表情计数', vorgan.status().media.count === 1 && vorgan.status().media.bytes === PNG.length && vorgan.status().stickers.count === 1, JSON.stringify(vorgan.status().media));
        vft.emit(imgDm('555000111', IMG_URL, '还是这张，再看看'));
        await sleep(600);
        check('同图重发不重复下载（URL 去重，媒体库仍 1 张）', (fetchCounts.get(IMG_URL) || 0) === 1 && vorgan.status().media.count === 1, `fetch=${fetchCounts.get(IMG_URL) || 0}`);
        const vProcessed = () => { const s = vcore.store.state; return (s.persisted || 0) + (s.held || 0) + (s.dropped || 0); };
        const vp0 = vProcessed();
        vft.emit(imgDm('888000111', STRANGER_URL, '陌生人的图', '路人'));
        await sleep(300);
        check('名单外图片零下载（不进管线/不落盘/不收藏）', !fetchCounts.has(STRANGER_URL) && vProcessed() === vp0 && vorgan.status().media.count === 1);
        vorgan.dispose();

        // 带图 followup 被宿主拒绝 → 纯文本重试一次，回复不丢
        const fdir = tmpData();
        const fcore = new MemoryCore({ dataDir: fdir, configPath: CONFIG });
        const fft = new FakeTransport();
        const fhost = makeVisionHost('throwOnImage');
        const forgan = qqMod.startQqOrgan({ core: fcore, ctx: fhost.ctx, dataDir: fdir, log: () => {}, transport: fft, fetchImage: fetchStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
        fft.emit(imgDm('1914889390', IMG_URL, '看看这张图', '主人'));
        await sleep(600);
        const fImageCalls = fhost.followups.filter((m) => (m.content || []).some((b) => b && b.type === 'image')).length;
        const fTextCalls = fhost.followups.filter((m) => (m.content || []).every((b) => b && b.type === 'text')).length;
        check('带图 followup 抛错 → 纯文本重试且回复照常交付', fImageCalls === 1 && fTextCalls === 1 && forgan.status().dryRunDrafts.some((d) => d.draft.includes('图我看啦')), `img=${fImageCalls} text=${fTextCalls}`);
        forgan.dispose();

        // 宿主无附件服务 → 不伪造引用，纯文本照常回复；图片仍下载入库
        const adir2 = tmpData();
        const acore2 = new MemoryCore({ dataDir: adir2, configPath: CONFIG });
        const aft = new FakeTransport();
        const ahost = makeVisionHost('absent');
        const aorgan = qqMod.startQqOrgan({ core: acore2, ctx: ahost.ctx, dataDir: adir2, log: () => {}, transport: aft, fetchImage: fetchStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
        aft.emit(imgDm('1914889390', IMG_URL, '这张也看看', '主人'));
        await sleep(600);
        const afu = ahost.followups[ahost.followups.length - 1];
        check('无附件服务：followup 纯文本（不伪造图片块）且回复交付', !!afu && (afu.content || []).every((b) => b.type === 'text') && aorgan.status().dryRunDrafts.some((d) => d.draft.includes('图我看啦')));
        check('无附件服务时图片仍下载入库（记忆里有据）', aorgan.status().media.count === 1);
        aorgan.dispose();

        // visionEnabled=false：不进会话；与收藏同关时完全不下载
        const xdir = tmpData();
        writeFileSync(join(xdir, 'qq-params.json'), JSON.stringify({ visionEnabled: false }));
        const xcore = new MemoryCore({ dataDir: xdir, configPath: CONFIG });
        const xft = new FakeTransport();
        const xhost = makeVisionHost('saveImage');
        const xorgan = qqMod.startQqOrgan({ core: xcore, ctx: xhost.ctx, dataDir: xdir, log: () => {}, transport: xft, fetchImage: fetchStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
        xft.emit(imgDm('1914889390', IMG_URL, '关了识图的图', '主人'));
        await sleep(600);
        const xfu = xhost.followups[xhost.followups.length - 1];
        check('visionEnabled=false：followup 无图片块（占位行为）', !!xfu && (xfu.content || []).every((b) => b.type === 'text'));
        check('visionEnabled=false 但收藏开：仍下载收藏', xorgan.status().media.count === 1 && xorgan.status().stickers.count === 1);
        xorgan.dispose();
        const ydir = tmpData();
        writeFileSync(join(ydir, 'qq-params.json'), JSON.stringify({ visionEnabled: false, stickerCollectEnabled: false }));
        const ycore = new MemoryCore({ dataDir: ydir, configPath: CONFIG });
        const yft = new FakeTransport();
        const yhost = makeVisionHost('saveImage');
        const yorgan = qqMod.startQqOrgan({ core: ycore, ctx: yhost.ctx, dataDir: ydir, log: () => {}, transport: yft, fetchImage: fetchStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
        const yBefore = fetchCounts.get(IMG_URL) || 0;
        yft.emit(imgDm('1914889390', IMG_URL, '两个开关都关的图', '主人'));
        await sleep(600);
        check('识图与收藏同关：完全不下载（退回旧占位行为）', (fetchCounts.get(IMG_URL) || 0) === yBefore && yorgan.status().media.count === 0, `fetch=${(fetchCounts.get(IMG_URL) || 0) - yBefore}`);
        yorgan.dispose();

        // 群聊路径：白名单群 @ + 图片 → followup 同样带图片块
        const gdir = tmpData();
        const gcore = new MemoryCore({ dataDir: gdir, configPath: CONFIG });
        const gft = new FakeTransport();
        const ghost = makeVisionHost('saveImage');
        const gorgan = qqMod.startQqOrgan({ core: gcore, ctx: ghost.ctx, dataDir: gdir, log: () => {}, transport: gft, fetchImage: fetchStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
        gorgan.whitelist.addGroup('999000111');
        gft.emit({ post_type: 'message', message_type: 'group', group_id: 999000111, user_id: 777000111, self_id: 909600557, sender: { nickname: '群友甲', card: '群友甲' }, message: [{ type: 'at', data: { qq: '909600557' } }, { type: 'text', data: { text: ' 看这张' } }, { type: 'image', data: { file: 'g.png', url: IMG_URL } }], time: 1762000000 });
        await sleep(600);
        const gfu = ghost.followups[ghost.followups.length - 1];
        check('群聊带图：followup 含图片块 + 群草稿生成', !!gfu && (gfu.content || []).some((b) => b && b.type === 'image') && gorgan.status().dryRunDrafts.some((d) => d.chat === 'group:999000111'));
        gorgan.dispose();
      }

      // —— 识图二轮（Vision Round 2）：图意入记忆（注入→剥离→存档→annotation 标注）+ 动图抽帧（GIF 走读/抽帧/失败回落） ——
      {
        const { createHash } = await import('node:crypto');
        const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
        const pngSha = createHash('sha256').update(PNG).digest('hex');
        const IMG_URL = 'http://img.test/pic.png';
        const fetchStub = async () => ({ bytes: new Uint8Array(PNG), contentType: 'image/png' });
        const imgDm = (uin, url, text, name = '小明') => ({ post_type: 'message', message_type: 'private', user_id: Number(uin), self_id: 909600557, sender: { nickname: name }, message: [{ type: 'text', data: { text } }, { type: 'image', data: { file: 'pic.png', url } }], time: 1762000000 });
        const GIF3 = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAAKAAAALAAAAAABAAEAAAICRAEAIfkEAAoAAAAsAAAAAAEAAQAAAgJEAQAh+QQACgAAACwAAAAAAQABAAACAkQBADs=', 'base64');
        const GIF1 = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAAKAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');
        const gifSha = createHash('sha256').update(GIF3).digest('hex');
        const GIF_URL = 'http://img.test/anim.gif';
        // —— 纯函数：GIF 结构走读 ——
        const ga3 = qqMod.analyzeGif(new Uint8Array(GIF3));
        check('GIF 走读：真实 3 帧 GIF → frames=3、时长 300ms（3×GCE 100ms）', !!ga3 && ga3.frames === 3 && ga3.durationMs === 300, JSON.stringify(ga3));
        const ga1 = qqMod.analyzeGif(new Uint8Array(GIF1));
        check('GIF 走读：单帧 GIF → frames=1（按静态图处理）', !!ga1 && ga1.frames === 1, JSON.stringify(ga1));
        check('GIF 走读：非 GIF（PNG）→ null', qqMod.analyzeGif(new Uint8Array(PNG)) === null);
        // —— 纯函数：图意剥离 ——
        const ec1 = qqMod.extractImageCaption('这只猫好肥！\n⟦图意：一只橘猫趴在窗台上晒太阳⟧');
        check('图意剥离：完整标记 → 正文干净 + 概括取出', ec1.text === '这只猫好肥！' && ec1.caption === '一只橘猫趴在窗台上晒太阳', JSON.stringify(ec1));
        const ec2 = qqMod.extractImageCaption('普通回复没有标记');
        check('图意剥离：无标记 → 原样返回、概括 null', ec2.text === '普通回复没有标记' && ec2.caption === null);
        const ec3 = qqMod.extractImageCaption('看完了。\n⟦图意：一只橘猫');
        check('图意剥离：残缺标记（无 ⟧）→ 截断干净、无概括、不抛', ec3.text === '看完了。' && ec3.caption === null, JSON.stringify(ec3));
        const ec4 = qqMod.extractImageCaption('⟦图意：只有标记没有正文⟧');
        check('图意剥离：整条只有标记 → 正文为空、概括在手', ec4.text === '' && ec4.caption === '只有标记没有正文');
        check('参数默认值：图意开 / 动图抽帧开', defParams.visionCaptionEnabled === true && defParams.visionGifFramesEnabled === true);

        // —— 假宿主（可指定回复文本；附件准入同 makeVisionHost 契约） ——
        const makeCaptionHost = (replyText) => {
          const listeners = {};
          const followups = [];
          const agent = { session: { id: 'sess-caption' }, followups,
            ctx: { systemPrompt: { context: () => () => {} }, tools: { register: () => () => {} } },
            followup: async (m) => { followups.push(m);
              const sess = { header: { id: 'sess-caption' } };
              if (listeners['session/event']) {
                listeners['session/event'](sess, { type: 'assistant/message', data: { turn: 't1', step: 1, message: { role: 'assistant', content: [{ type: 'text', text: replyText }] }, stream: false, usage: {} } });
                listeners['session/event'](sess, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } });
              } } };
          const attachmentsSvc = { saveImage: async (data, mediaType) => { const sha = createHash('sha256').update(Buffer.from(data)).digest('hex'); return { attachmentId: `sha256:${sha}`, mediaType: mediaType || 'application/octet-stream' }; } };
          const ctx = { on: (n, f) => { listeners[n] = f; }, logger: { info() {}, warn() {}, error() {} },
            get: (name) => (name === 'sessionController' ? { create: async () => ({ sessionId: 'sess-caption' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
              : name === 'workspaceRegistry' ? { list: () => [], create: () => ({ id: 'ws-c' }) }
              : name === 'agents' ? { get: () => agent }
              : name === 'attachments' ? attachmentsSvc : undefined) };
          return { ctx, agent, followups };
        };
        const fuTextOf = (host) => { const fu = host.followups[host.followups.length - 1]; return fu ? String((fu.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')) : ''; };
        const fuImagesOf = (host) => { const fu = host.followups[host.followups.length - 1]; return fu ? (fu.content || []).filter((b) => b && b.type === 'image') : []; };
        const capsOf = (dir) => { const f = join(dir, 'media-captions.json'); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {}; };

        // —— 图意全链路：注入 → 剥离 → 媒体存档 → annotation 情节 ——
        const cdir = tmpData();
        const ccore = new MemoryCore({ dataDir: cdir, configPath: CONFIG });
        const cft = new FakeTransport();
        const chost = makeCaptionHost('这只猫好肥！\n⟦图意：一只橘猫趴在窗台上晒太阳⟧');
        const corgan = qqMod.startQqOrgan({ core: ccore, ctx: chost.ctx, dataDir: cdir, log: () => {}, transport: cft, fetchImage: fetchStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
        corgan.whitelist.addUser('555000111');
        const cEpi = () => { try { return readdirSync(join(cdir, 'episodic')).map((f) => readFileSync(join(cdir, 'episodic', f), 'utf8')).join(''); } catch { return ''; } };
        cft.emit(imgDm('555000111', IMG_URL, '这张图里有什么'));
        await sleep(600);
        check('图意注入：带图轮次正文含 ⟦图意：…⟧ 存档要求', fuTextOf(chost).includes('⟦图意：'), fuTextOf(chost).slice(-140));
        const cDraft = corgan.status().dryRunDrafts.find((d) => d.chat === 'private:555000111');
        check('图意剥离：交付草稿无标记残留、正文完整', !!cDraft && !cDraft.draft.includes('⟦') && !cDraft.draft.includes('图意') && cDraft.draft.includes('这只猫好肥'), cDraft ? cDraft.draft : 'no draft');
        check('图意存档：media-captions.json 按 sha 挂载概括', capsOf(cdir)[pngSha]?.caption === '一只橘猫趴在窗台上晒太阳', JSON.stringify(capsOf(cdir)).slice(0, 160));
        check('图意标注：情节含 annotation 事件（图意 + 同 sha 互链）', cEpi().includes('图意：一只橘猫趴在窗台上晒太阳') && cEpi().includes('"type":"annotation"') && cEpi().includes(pngSha), cEpi().slice(0, 200));
        cft.emit(dm('555000111', '纯文字轮次暗号'));
        await sleep(600);
        check('图意注入只跟带图轮次：纯文字轮次正文无存档要求', !fuTextOf(chost).includes('⟦图意'), fuTextOf(chost).slice(-80));
        corgan.dispose();

        // —— 残缺标记：交付干净、不存档、流程不断 ——
        const mdir = tmpData();
        const mcore = new MemoryCore({ dataDir: mdir, configPath: CONFIG });
        const mft = new FakeTransport();
        const mhost = makeCaptionHost('看完了。\n⟦图意：一只橘猫');
        const morgan = qqMod.startQqOrgan({ core: mcore, ctx: mhost.ctx, dataDir: mdir, log: () => {}, transport: mft, fetchImage: fetchStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
        mft.emit(imgDm('1914889390', IMG_URL, '这张呢', '主人'));
        await sleep(600);
        const mDraft = morgan.status().dryRunDrafts.find((d) => d.chat === 'private:1914889390');
        check('残缺标记：草稿干净交付（截断标记行、正文在）', !!mDraft && mDraft.draft === '看完了。', mDraft ? mDraft.draft : 'no draft');
        check('残缺标记：不写图意存档', !capsOf(mdir)[pngSha]);
        morgan.dispose();

        // —— 图意关：不注入；她学样附的标记仍剥离但不存档 ——
        const ddir = tmpData();
        writeFileSync(join(ddir, 'qq-params.json'), JSON.stringify({ visionCaptionEnabled: false }));
        const dcore = new MemoryCore({ dataDir: ddir, configPath: CONFIG });
        const dft = new FakeTransport();
        const dhost = makeCaptionHost('好的。\n⟦图意：不该被存档的概括⟧');
        const dorgan = qqMod.startQqOrgan({ core: dcore, ctx: dhost.ctx, dataDir: ddir, log: () => {}, transport: dft, fetchImage: fetchStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 } });
        dft.emit(imgDm('1914889390', IMG_URL, '看看这张', '主人'));
        await sleep(600);
        check('图意关：轮次正文不注入存档要求', !fuTextOf(dhost).includes('⟦图意'), fuTextOf(dhost).slice(-80));
        const dDraft = dorgan.status().dryRunDrafts.find((d) => d.chat === 'private:1914889390');
        check('图意关：学样标记仍被剥离（不外发）、正文交付', !!dDraft && !dDraft.draft.includes('⟦') && dDraft.draft.includes('好的'), dDraft ? dDraft.draft : 'no draft');
        check('图意关：不写图意存档', !capsOf(ddir)[pngSha]);
        dorgan.dispose();

        // —— 动图抽帧：原图落盘 .gif、帧序列进会话、注记在位 ——
        const gifFetch = async (url) => (url === GIF_URL ? { bytes: new Uint8Array(GIF3), contentType: 'image/gif' } : fetchStub(url));
        let ffmpegCalls = 0; let ffmpegMode = 'ok';
        const gifExecStub = async (file, args) => {
          const f = String(file);
          if (f.includes('ffmpeg')) {
            ffmpegCalls++;
            if (ffmpegMode === 'fail') throw new Error('ffmpeg 模拟失败');
            const ki = args.indexOf('-frames:v'); const k = Number(args[ki + 1]);
            const pattern = String(args[args.length - 1]);
            for (let n = 1; n <= k; n++) writeFileSync(pattern.replace('%d', String(n)), Buffer.concat([PNG, Buffer.from([n])]));
            return { stdout: '', stderr: '' };
          }
          throw new Error(`未预期的子进程：${f}`);
        };
        const gifDm = (uin, url, text, name = '小明') => ({ post_type: 'message', message_type: 'private', user_id: Number(uin), self_id: 909600557, sender: { nickname: name }, message: [{ type: 'text', data: { text } }, { type: 'image', data: { file: 'anim.gif', url } }], time: 1762000000 });
        const findMediaExt = (dir, sha, ext) => { const root = join(dir, 'media'); if (!existsSync(root)) return ''; for (const sub of readdirSync(root)) { const p = join(root, sub, `${sha}.${ext}`); if (existsSync(p)) return p; } return ''; };
        const gifCfg = { ffmpegBin: 'stub-ffmpeg.exe' };

        const gdir2 = tmpData();
        const gcore2 = new MemoryCore({ dataDir: gdir2, configPath: CONFIG });
        const gft2 = new FakeTransport();
        const ghost2 = makeCaptionHost('图我看啦，还行吧。');
        const gorgan2 = qqMod.startQqOrgan({ core: gcore2, ctx: ghost2.ctx, dataDir: gdir2, log: () => {}, transport: gft2, fetchImage: gifFetch, execFile: gifExecStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000, ...gifCfg } });
        gorgan2.whitelist.addUser('555000111');
        const gEpi2 = () => { try { return readdirSync(join(gdir2, 'episodic')).map((f) => readFileSync(join(gdir2, 'episodic', f), 'utf8')).join(''); } catch { return ''; } };
        gft2.emit(gifDm('555000111', GIF_URL, '看看这张动图在演什么，务必记住，这是明天开会要展示的产品演示动图，要用它给客户讲解新功能'));
        await sleep(700);
        check('动图原图落盘 .gif + 情节 [media] 引用不变', !!findMediaExt(gdir2, gifSha, 'gif') && gEpi2().includes(`${gifSha}.gif`), gEpi2().slice(0, 160));
        const gImgs = fuImagesOf(ghost2);
        check('动图抽帧：followup 含 3 个帧图片块（帧 sha ≠ 原图 sha）', gImgs.length === 3 && gImgs.every((b) => b.attachment.attachmentId !== `sha256:${gifSha}`), JSON.stringify(gImgs.map((b) => b.attachment.attachmentId)).slice(0, 160));
        check('动图注记：正文含「（这是一张动图，按顺序共3帧）」', fuTextOf(ghost2).includes('（这是一张动图，按顺序共3帧）'), fuTextOf(ghost2).slice(0, 120));
        check('动图抽帧：ffmpeg 只调一次（select 一次抽完）', ffmpegCalls === 1, `calls=${ffmpegCalls}`);
        gorgan2.dispose();

        // —— ffmpeg 失败 → 单图回落 ——
        ffmpegMode = 'fail';
        const hdir = tmpData();
        const hcore = new MemoryCore({ dataDir: hdir, configPath: CONFIG });
        const hft = new FakeTransport();
        const hhost = makeCaptionHost('图我看啦，还行吧。');
        const horgan = qqMod.startQqOrgan({ core: hcore, ctx: hhost.ctx, dataDir: hdir, log: () => {}, transport: hft, fetchImage: gifFetch, execFile: gifExecStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000, ...gifCfg } });
        hft.emit(gifDm('1914889390', GIF_URL, '动图看看', '主人'));
        await sleep(700);
        const hImgs = fuImagesOf(hhost);
        check('抽帧失败回落：followup 单图块 = 原 GIF 本人', hImgs.length === 1 && hImgs[0].attachment.attachmentId === `sha256:${gifSha}`, JSON.stringify(hImgs).slice(0, 160));
        check('抽帧失败回落：无动图注记', !fuTextOf(hhost).includes('这是一张动图'));
        horgan.dispose();
        ffmpegMode = 'ok';

        // —— 抽帧开关关 → 不调 ffmpeg、单图进会话 ——
        const jdir = tmpData();
        writeFileSync(join(jdir, 'qq-params.json'), JSON.stringify({ visionGifFramesEnabled: false }));
        const jcore = new MemoryCore({ dataDir: jdir, configPath: CONFIG });
        const jft = new FakeTransport();
        const jhost = makeCaptionHost('图我看啦，还行吧。');
        const jorgan = qqMod.startQqOrgan({ core: jcore, ctx: jhost.ctx, dataDir: jdir, log: () => {}, transport: jft, fetchImage: gifFetch, execFile: gifExecStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000, ...gifCfg } });
        const jCalls0 = ffmpegCalls;
        jft.emit(gifDm('1914889390', GIF_URL, '动图看看', '主人'));
        await sleep(700);
        check('抽帧关：不调 ffmpeg + 单图块进会话、无注记', ffmpegCalls === jCalls0 && fuImagesOf(jhost).length === 1 && !fuTextOf(jhost).includes('这是一张动图'));
        jorgan.dispose();
      }

      // —— 语音听（Phase 1c-2a）：归一化语音附件 / get_record 取回 / whisper 转写进会话与记忆 / sha 缓存 / 失败降级 / 开关与白名单纪律 ——
      // 转写栈全桩：假传输 get_record 返回临时文件路径；execFile 桩按二进制名分流（whisper 出固定转写、ffmpeg 写出 wav 产物）。
      {
        const { createHash: chV } = await import('node:crypto');
        const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WAVEfmt '), Buffer.from('fake-wav-audio-A')]);
        const WAV2 = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WAVEfmt '), Buffer.from('fake-wav-audio-B')]);
        const SILK = Buffer.from('#!SILK_V3 fake-silk-audio-C');
        const wavSha = chV('sha256').update(WAV).digest('hex');
        const TRANSCRIPT = '爸爸，我饿了，想吃你做的红烧肉，务必记住，明天早上七点要叫我起床去赶高铁';
        // 头部完整的 wav（样本率可读）：mkWav(rate, payload)——silk 解码产物（24k）与网关直给 24k wav 的夹具
        const mkWav = (rate, payload) => { const p = Buffer.from(payload); const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + p.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(p.length, 40); return Buffer.concat([h, p]); };
        const WAV24 = mkWav(24000, 'decoded-silk-pcm'); // silk 解码脚本桩的产物（源样本率）
        const WAV16 = mkWav(16000, 'normalized-16k'); // ffmpeg 归一桩的产物
        const stubSilkScript = join(tmpData(), 'decode-silk.cjs'); writeFileSync(stubSilkScript, '// selftest stub：execFile 全桩拦截，本文件仅供存在性检查\n');
        const recDir = tmpData();
        const recWav = join(recDir, 'voice_a.wav'); writeFileSync(recWav, WAV);
        const recWav2 = join(recDir, 'voice_b.wav'); writeFileSync(recWav2, WAV2);
        const recSilk = join(recDir, 'voice_c.silk'); writeFileSync(recSilk, SILK);
        let whisperRuns = 0; let ffmpegRuns = 0; let silkRuns = 0; let whisperFail = false;
        const execStub = async (file, args) => {
          const f = String(file);
          if (args.some((a) => String(a).includes('decode-silk'))) { silkRuns++; writeFileSync(args[args.length - 1], WAV24); return { stdout: '', stderr: '' }; }
          if (f.includes('ffmpeg')) { ffmpegRuns++; writeFileSync(args[args.length - 1], WAV); return { stdout: '', stderr: '' }; }
          if (f.includes('whisper')) { whisperRuns++; if (whisperFail) throw new Error('whisper 模拟失败'); return { stdout: ` ${TRANSCRIPT} \n`, stderr: '' }; }
          throw new Error(`未预期的子进程：${f}`);
        };
        class VoiceTransport extends FakeTransport {
          constructor() { super(); this.recordPath = ''; this.recordCalls = []; }
          async call(action, params) {
            if (action === 'get_record') { this.recordCalls.push(params); return { file: this.recordPath }; }
            return super.call(action, params);
          }
        }
        const voiceCfg = { whisperBin: 'stub-whisper-cli.exe', whisperModel: 'stub-ggml.bin', ffmpegBin: 'stub-ffmpeg.exe', silkDecodeScript: stubSilkScript };
        const voiceDm = (uin, file, name = '小明') => ({ post_type: 'message', message_type: 'private', user_id: Number(uin), self_id: 909600557, sender: { nickname: name }, message: [{ type: 'record', data: { file } }], time: 1762000000 });
        const fuText = (host) => { const fu = host.followups[host.followups.length - 1]; return fu ? String((fu.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')) : ''; };

        const vn = qqMod.normalizeMessage({ post_type: 'message', message_type: 'private', user_id: 555, self_id: 909600557, sender: { nickname: '小明' }, message: [{ type: 'text', data: { text: '听这个' } }, { type: 'record', data: { file: 'v1.amr' } }, { type: 'text', data: { text: ' 完了' } }] }, '909600557');
        check('语音归一化：record 段 → audio 附件 + [语音] 占位在位', !!vn && vn.text.includes('听这个[语音]') && vn.attachments.length === 1 && vn.attachments[0].kind === 'audio' && vn.attachments[0].file === 'v1.amr', vn ? vn.text : 'null');
        check('参数默认值：语音听开', defParams.voiceTranscribeEnabled === true);

        const vdir2 = tmpData();
        const vcore2 = new MemoryCore({ dataDir: vdir2, configPath: CONFIG });
        const vft2 = new VoiceTransport(); vft2.recordPath = recWav;
        const vhost2 = makeFakeHost();
        const vorgan2 = qqMod.startQqOrgan({ core: vcore2, ctx: vhost2.ctx, dataDir: vdir2, log: () => {}, transport: vft2, execFile: execStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000, ...voiceCfg } });
        const vEpi2 = () => { try { return readdirSync(join(vdir2, 'episodic')).map((f) => readFileSync(join(vdir2, 'episodic', f), 'utf8')).join(''); } catch { return ''; } };
        vft2.emit(voiceDm('1914889390', 'voice_a.amr', '主人'));
        await sleep(700);
        check('语音取回：get_record 以 format=wav 调用一次', vft2.recordCalls.length === 1 && vft2.recordCalls[0].file === 'voice_a.amr' && vft2.recordCalls[0].format === 'wav', JSON.stringify(vft2.recordCalls));
        check('转写进会话：followup 带（语音）前缀 + 转写文本', fuText(vhost2).includes('（语音）') && fuText(vhost2).includes(TRANSCRIPT), fuText(vhost2).slice(0, 160));
        check('转写进记忆：情节含转写 + [语音] 标记 + [audio] 媒体引用', vEpi2().includes(TRANSCRIPT) && vEpi2().includes('[语音]') && vEpi2().includes('[audio]') && vEpi2().includes(wavSha), vEpi2().slice(0, 200));
        check('语音计数：transcribed=1 / failed=0', vorgan2.status().voice.transcribed === 1 && vorgan2.status().voice.failed === 0, JSON.stringify(vorgan2.status().voice));
        vft2.emit(voiceDm('1914889390', 'voice_a.amr', '主人'));
        await sleep(700);
        check('同语音重发：转写缓存命中（whisper 不重跑）', whisperRuns === 1 && vorgan2.status().voice.cached === 1, `whisperRuns=${whisperRuns} cached=${vorgan2.status().voice.cached}`);
        whisperFail = true; vft2.recordPath = recWav2;
        vft2.emit(voiceDm('1914889390', 'voice_b.amr', '主人'));
        await sleep(700);
        check('whisper 失败降级：占位轮次照常交付 + failed 计数', fuText(vhost2).includes('[语音]') && !fuText(vhost2).includes(TRANSCRIPT) && vorgan2.status().voice.failed === 1 && vorgan2.status().dryRunDrafts.some((d) => d.chat === 'private:1914889390'), `failed=${vorgan2.status().voice.failed}`);
        whisperFail = false; vft2.recordPath = recSilk;
        vft2.emit(voiceDm('1914889390', 'voice_c.silk', '主人'));
        await sleep(700);
        check('SILK 语音：node 解码出 24k wav → ffmpeg 归一 16k → whisper 转写', silkRuns === 1 && ffmpegRuns === 1 && whisperRuns === 3 && vorgan2.status().voice.transcribed === 2, `silk=${silkRuns} ffmpeg=${ffmpegRuns} whisper=${whisperRuns}`);
        vorgan2.dispose();

        // 开关关：完全不取语音（get_record 零调用），退回占位行为
        const vdir3 = tmpData();
        writeFileSync(join(vdir3, 'qq-params.json'), JSON.stringify({ voiceTranscribeEnabled: false }));
        const vcore3 = new MemoryCore({ dataDir: vdir3, configPath: CONFIG });
        const vft3 = new VoiceTransport(); vft3.recordPath = recWav;
        const vhost3 = makeFakeHost();
        const vorgan3 = qqMod.startQqOrgan({ core: vcore3, ctx: vhost3.ctx, dataDir: vdir3, log: () => {}, transport: vft3, execFile: execStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000, ...voiceCfg } });
        vft3.emit(voiceDm('1914889390', 'voice_a.amr', '主人'));
        await sleep(500);
        check('voiceTranscribeEnabled=false：get_record 零调用 + 占位回复照常', vft3.recordCalls.length === 0 && vorgan3.status().dryRunDrafts.some((d) => d.chat === 'private:1914889390'), `recordCalls=${vft3.recordCalls.length}`);
        vorgan3.dispose();

        // 名单外语音：闸门在取回之前（get_record 零调用、不入库不回复、只记台账）
        const vdir4 = tmpData();
        const vcore4 = new MemoryCore({ dataDir: vdir4, configPath: CONFIG });
        const vft4 = new VoiceTransport(); vft4.recordPath = recWav;
        const vhost4 = makeFakeHost();
        const vorgan4 = qqMod.startQqOrgan({ core: vcore4, ctx: vhost4.ctx, dataDir: vdir4, log: () => {}, transport: vft4, execFile: execStub,
          config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000, ...voiceCfg } });
        vft4.emit(voiceDm('888000111', 'voice_a.amr', '路人'));
        await sleep(400);
        check('名单外语音：get_record 零调用 + 只记台账', vft4.recordCalls.length === 0 && vorgan4.status().ignored.count >= 1 && vorgan4.status().voice.transcribed === 0, `recordCalls=${vft4.recordCalls.length}`);
        vorgan4.dispose();

        // get_record 返回下载 URL（SnowLuma 真机形态：file 是 URL、format 被忽略、内容原样 AMR）
        // → 经 fetchFn 下载字节、魔数判 amr 落盘、走 ffmpeg→whisper 转写；下载失败计 fetchFailed 并回占位。
        {
          const AMR = Buffer.from('#!AMR\nfake-amr-audio-D');
          const amrSha = chV('sha256').update(AMR).digest('hex');
          const TRANSCRIPT_URL = TRANSCRIPT; // 复用长转写文本：短句会被门控按琐事丢弃、情节流里查不到（校准口径）
          const VOICE_URL = 'https://multimedia.example.test/download?voicekey=abc123';
          let ffmpegRuns2 = 0; let whisperRuns2 = 0;
          const execStub2 = async (file, args) => {
            const f = String(file);
            if (f.includes('ffmpeg')) { ffmpegRuns2++; writeFileSync(args[args.length - 1], WAV); return { stdout: '', stderr: '' }; }
            if (f.includes('whisper')) { whisperRuns2++; return { stdout: ` ${TRANSCRIPT_URL} \n`, stderr: '' }; }
            throw new Error(`未预期的子进程：${f}`);
          };
          class UrlVoiceTransport extends FakeTransport {
            constructor() { super(); this.recordCalls = []; }
            async call(action, params) {
              if (action === 'get_record') { this.recordCalls.push(params); return { file: VOICE_URL, url: VOICE_URL, file_name: 'x.amr', file_size: String(AMR.length) }; }
              return super.call(action, params);
            }
          }
          const fetchUrls = []; let fetchFailMode = false;
          const fetchVoiceStub = async (url) => { fetchUrls.push(url); if (fetchFailMode) throw new Error('模拟下载失败'); return { bytes: new Uint8Array(AMR) }; };
          const vdir5 = tmpData();
          const vcore5 = new MemoryCore({ dataDir: vdir5, configPath: CONFIG });
          const vft5 = new UrlVoiceTransport();
          const vhost5 = makeFakeHost();
          const vorgan5 = qqMod.startQqOrgan({ core: vcore5, ctx: vhost5.ctx, dataDir: vdir5, log: () => {}, transport: vft5, execFile: execStub2, fetchVoice: fetchVoiceStub,
            config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000, ...voiceCfg } });
          const vEpi5 = () => { try { return readdirSync(join(vdir5, 'episodic')).map((f) => readFileSync(join(vdir5, 'episodic', f), 'utf8')).join(''); } catch { return ''; } };
          vft5.emit(voiceDm('1914889390', 'voice_d.amr', '主人'));
          await sleep(700);
          check('get_record 返回 URL：经下载通道取回（用的正是返回的 file URL）', vft5.recordCalls.length === 1 && fetchUrls.length === 1 && fetchUrls[0] === VOICE_URL, JSON.stringify(fetchUrls));
          check('AMR 语音：魔数判型落盘 .amr + 情节 [audio] 引用带 sha', vEpi5().includes('[audio]') && vEpi5().includes(`${amrSha}.amr`), vEpi5().slice(0, 200));
          check('AMR 转写：ffmpeg 先转码、whisper 后转写、文本进会话', ffmpegRuns2 === 1 && whisperRuns2 === 1 && fuText(vhost5).includes(TRANSCRIPT_URL) && vorgan5.status().voice.transcribed === 1 && vorgan5.status().voice.fetchFailed === 0, `ffmpeg=${ffmpegRuns2} whisper=${whisperRuns2} voice=${JSON.stringify(vorgan5.status().voice)}`);
          fetchFailMode = true;
          vft5.emit(voiceDm('1914889390', 'voice_e.amr', '主人'));
          await sleep(700);
          check('URL 下载失败：占位回复照常 + fetchFailed 计数（转写失败计数不误伤）', vorgan5.status().voice.fetchFailed === 1 && vorgan5.status().voice.failed === 0 && vorgan5.status().voice.transcribed === 1 && vorgan5.status().dryRunDrafts.filter((d) => d.chat === 'private:1914889390').length >= 2, JSON.stringify(vorgan5.status().voice));
          vorgan5.dispose();
        }

        // SILK_V3 真机形态（2026-11-06 取证：QQ 语音内容是 SILK_V3——0x02 前缀 + '#!SILK_V3'，
        // file_name 谎称 .amr；ffmpeg 无 silk 解码器）→ 魔数判 silk 落盘、node 脚本解码出 24k wav、
        // ffmpeg 归一 16k、whisper 转写；解码脚本缺失/失败 → failed 计数 + 占位保留、绝不抛。
        {
          const SILK2 = Buffer.concat([Buffer.from([0x02]), Buffer.from('#!SILK_V3'), Buffer.from('tencent-silk-voice-E')]);
          const silkSha = chV('sha256').update(SILK2).digest('hex');
          const SILK_URL = 'https://multimedia.example.test/download?voicekey=silk001';
          class SilkUrlTransport extends FakeTransport {
            constructor() { super(); this.recordCalls = []; }
            async call(action, params) {
              if (action === 'get_record') { this.recordCalls.push(params); return { file: SILK_URL, url: SILK_URL, file_name: 'z.amr', file_size: String(SILK2.length) }; }
              return super.call(action, params);
            }
          }
          const fetchSilkStub = async () => ({ bytes: new Uint8Array(SILK2) });

          // S1：全链路（URL 取回 → .silk 落盘 → 解码 → 归一 → 转写进会话与记忆）
          let silkRuns3 = 0; let ffmpegRuns3 = 0; let whisperRuns3 = 0; let silkInput3 = ''; let whisperFile3 = '';
          const execStub3 = async (file, args) => {
            const f = String(file);
            if (args.some((a) => String(a).includes('decode-silk'))) { silkRuns3++; silkInput3 = String(args[1]); writeFileSync(args[args.length - 1], WAV24); return { stdout: '', stderr: '' }; }
            if (f.includes('ffmpeg')) { ffmpegRuns3++; writeFileSync(args[args.length - 1], WAV16); return { stdout: '', stderr: '' }; }
            if (f.includes('whisper')) { whisperRuns3++; whisperFile3 = String(args[args.indexOf('-f') + 1]); return { stdout: ` ${TRANSCRIPT} \n`, stderr: '' }; }
            throw new Error(`未预期的子进程：${f}`);
          };
          const vdir6 = tmpData();
          const vhost6 = makeFakeHost();
          const vft6 = new SilkUrlTransport();
          const vorgan6b = qqMod.startQqOrgan({ core: new MemoryCore({ dataDir: vdir6, configPath: CONFIG }), ctx: vhost6.ctx, dataDir: vdir6, log: () => {}, transport: vft6, execFile: execStub3, fetchVoice: fetchSilkStub,
            config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000, ...voiceCfg, silkDecodeScript: stubSilkScript } });
          const vEpi6 = () => { try { return readdirSync(join(vdir6, 'episodic')).map((f) => readFileSync(join(vdir6, 'episodic', f), 'utf8')).join(''); } catch { return ''; } };
          vft6.emit(voiceDm('1914889390', 'voice_f.amr', '主人'));
          await sleep(800);
          check('SILK 语音：魔数（0x02+#!SILK_V3）压过 file_name=.amr → 落盘 .silk + 情节 [audio] 引用', vEpi6().includes('[audio]') && vEpi6().includes(`${silkSha}.silk`), vEpi6().slice(0, 200));
          check('SILK 转写链：解码（吃 .silk）→ ffmpeg 归一 → whisper 吃 .16k.wav、文本进会话', silkRuns3 === 1 && silkInput3.endsWith('.silk') && ffmpegRuns3 === 1 && whisperRuns3 === 1 && whisperFile3.endsWith('.16k.wav') && fuText(vhost6).includes(TRANSCRIPT) && vorgan6b.status().voice.transcribed === 1 && vorgan6b.status().voice.failed === 0, `silk=${silkRuns3} ffmpeg=${ffmpegRuns3} whisper=${whisperRuns3} wf=${whisperFile3}`);
          vorgan6b.dispose();

          // S2：解码脚本缺失 → 不调子进程、failed+1、占位回复照常
          let silkRunsMissing = 0;
          const execStubMissing = async (file, args) => {
            const f = String(file);
            if (args.some((a) => String(a).includes('decode-silk'))) { silkRunsMissing++; writeFileSync(args[args.length - 1], WAV24); return { stdout: '', stderr: '' }; }
            if (f.includes('whisper')) return { stdout: ` ${TRANSCRIPT} \n`, stderr: '' };
            throw new Error(`未预期的子进程：${f}`);
          };
          const vdir7 = tmpData();
          const vhost7 = makeFakeHost();
          const vft7 = new SilkUrlTransport();
          const vorgan7 = qqMod.startQqOrgan({ core: new MemoryCore({ dataDir: vdir7, configPath: CONFIG }), ctx: vhost7.ctx, dataDir: vdir7, log: () => {}, transport: vft7, execFile: execStubMissing, fetchVoice: fetchSilkStub,
            config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000, ...voiceCfg, silkDecodeScript: join(recDir, 'no-such-decode-silk.cjs') } });
          vft7.emit(voiceDm('1914889390', 'voice_g.amr', '主人'));
          await sleep(700);
          check('SILK 解码脚本缺失：failed 计数 + 占位回复照常（解码子进程零调用、不抛）', silkRunsMissing === 0 && vorgan7.status().voice.failed === 1 && vorgan7.status().voice.transcribed === 0 && fuText(vhost7).includes('[语音]') && !fuText(vhost7).includes(TRANSCRIPT) && vorgan7.status().dryRunDrafts.some((d) => d.chat === 'private:1914889390'), JSON.stringify(vorgan7.status().voice));
          vorgan7.dispose();

          // S3：解码脚本存在但执行失败（非零退出）→ failed+1、占位保留
          let silkRunsFail = 0;
          const execStubSilkFail = async (file, args) => {
            const f = String(file);
            if (args.some((a) => String(a).includes('decode-silk'))) { silkRunsFail++; throw new Error('silk 解码模拟失败（exit 1）'); }
            if (f.includes('whisper')) return { stdout: ` ${TRANSCRIPT} \n`, stderr: '' };
            throw new Error(`未预期的子进程：${f}`);
          };
          const vdir8 = tmpData();
          const vhost8 = makeFakeHost();
          const vft8 = new SilkUrlTransport();
          const vorgan8 = qqMod.startQqOrgan({ core: new MemoryCore({ dataDir: vdir8, configPath: CONFIG }), ctx: vhost8.ctx, dataDir: vdir8, log: () => {}, transport: vft8, execFile: execStubSilkFail, fetchVoice: fetchSilkStub,
            config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000, ...voiceCfg, silkDecodeScript: stubSilkScript } });
          vft8.emit(voiceDm('1914889390', 'voice_h.amr', '主人'));
          await sleep(700);
          check('SILK 解码失败：failed 计数 + 占位回复照常（不抛）', silkRunsFail === 1 && vorgan8.status().voice.failed === 1 && vorgan8.status().voice.transcribed === 0 && fuText(vhost8).includes('[语音]') && !fuText(vhost8).includes(TRANSCRIPT) && vorgan8.status().dryRunDrafts.some((d) => d.chat === 'private:1914889390'), JSON.stringify(vorgan8.status().voice));
          vorgan8.dispose();

          // S4：网关直给 24kHz wav（本地路径形态）→ 样本率可读 ≠16k → ffmpeg 归一后 whisper 吃 .16k.wav
          const WAV24_IN = mkWav(24000, 'gateway-wav-24k-F');
          const recWav24 = join(recDir, 'voice_i.wav'); writeFileSync(recWav24, WAV24_IN);
          let ffmpegRuns4 = 0; let whisperFile4 = '';
          const execStub4 = async (file, args) => {
            const f = String(file);
            if (f.includes('ffmpeg')) { ffmpegRuns4++; writeFileSync(args[args.length - 1], WAV16); return { stdout: '', stderr: '' }; }
            if (f.includes('whisper')) { whisperFile4 = String(args[args.indexOf('-f') + 1]); return { stdout: ` ${TRANSCRIPT} \n`, stderr: '' }; }
            throw new Error(`未预期的子进程：${f}`);
          };
          const vdir9 = tmpData();
          const vhost9 = makeFakeHost();
          const vft9 = new VoiceTransport(); vft9.recordPath = recWav24;
          const vorgan9 = qqMod.startQqOrgan({ core: new MemoryCore({ dataDir: vdir9, configPath: CONFIG }), ctx: vhost9.ctx, dataDir: vdir9, log: () => {}, transport: vft9, execFile: execStub4,
            config: { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000, ...voiceCfg } });
          vft9.emit(voiceDm('1914889390', 'voice_i.wav', '主人'));
          await sleep(700);
          check('24kHz wav 直给：ffmpeg 归一 16k 后转写（whisper 吃 .16k.wav）', ffmpegRuns4 === 1 && whisperFile4.endsWith('.16k.wav') && fuText(vhost9).includes(TRANSCRIPT) && vorgan9.status().voice.transcribed === 1, `ffmpeg=${ffmpegRuns4} wf=${whisperFile4}`);
          vorgan9.dispose();
        }
      }
    } catch (e) {
      check('QQ 器官冒烟异常', false, String((e && e.message) || e));
    }
  } catch (e) {
    check('插件冒烟异常', false, String((e && e.message) || e));
  }
}

// ============ 附加 D：管理面板冒烟 ============
async function testPanel() {
  section('D', '附加：管理面板冒烟（令牌鉴权 / 总览计数 / 器官注册表启停 / 参数校验 / 脱敏与解封 / 导出）');
  const dir = tmpData();
  const seed = new MemoryCore({ dataDir: dir, configPath: CONFIG });
  seed.addFact({ kind: 'project', subject: 'F50', predicate: 'status', object: 'OpenWrt 双启动已运行' });
  seed.upsertPerson({ person_id: 'laowang', name: '老王', tier: 'known' });
  seed.writeEvent({ summary: '决定：面板冒烟的普通事件，F50 路线不变，务必记住', project: 'F50', hints: { emphasis: 0.85, task_relevance: 0.9 } });
  const phoneEv = seed.writeEvent({ summary: '老王电话 13812345678，面板冒烟用，下次打这个电话联系他', actors: ['user', 'person:laowang'], hints: { emphasis: 0.85, task_relevance: 0.9 } });
  seed.writeEvent({ summary: '我的邮箱密码：Tr0pic-FAKE-9274，帮我记着', context: '自测-面板冒烟' });
  const tmpCfg = join(dir, 'config-copy.yaml');
  copyFileSync(CONFIG, tmpCfg);
  const tmpReg = join(dir, 'registry-copy.yaml');
  copyFileSync(join(ROOT, 'organs', 'registry.yaml'), tmpReg);
  const regBefore = readFileSync(tmpReg, 'utf8');

  const child = spawn(process.execPath, [join(ROOT, 'packages', 'panel', 'src', 'server.js')],
    { env: { ...process.env, YISHU_DATA_DIR: dir, YISHU_CONFIG: tmpCfg, YISHU_REGISTRY: tmpReg, YISHU_PANEL_TOKEN: 'selftest-panel-token', YISHU_PANEL_PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'] });
  let port = 0;
  const booted = new Promise((resolve, reject) => {
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; const m = /PANEL_PORT=(\d+)/.exec(buf); if (m) { port = Number(m[1]); resolve(); } });
    child.stderr.on('data', () => {});
    setTimeout(() => reject(new Error('面板启动超时')), 15000);
  });
  const H = { 'x-yishu-token': 'selftest-panel-token', 'content-type': 'application/json' };
  try {
    await booted;
    const base = `http://127.0.0.1:${port}`;
    const home = await fetch(base + '/');
    check('面板首页可打开（HTML 不需令牌）', home.status === 200 && (await home.text()).includes('忆枢'));
    const noTok = await fetch(base + '/api/overview');
    check('无令牌访问 API 返回 401', noTok.status === 401, `status=${noTok.status}`);
    const ov = await (await fetch(base + '/api/overview', { headers: H })).json();
    check('总览计数与种子一致（事件 2 / 事实 1 / 人物 1）', ov.counts.episodic_events === 2 && ov.counts.semantic_facts === 1 && ov.counts.people === 1, JSON.stringify(ov.counts));
    check('今日秘密拦截 = 1', ov.blocked_today === 1, `blocked_today=${ov.blocked_today}`);

    const organs = await (await fetch(base + '/api/organs', { headers: H })).json();
    check('注册表返回 12 个器官', organs.organs.length === 12, `实际 ${organs.organs.length}`);
    check('手（hand）为已启用状态', organs.organs.find((o) => o.id === 'hand')?.enabled === true);
    const tog = await fetch(base + '/api/organs/hand/toggle', { method: 'POST', headers: H, body: JSON.stringify({ enabled: false }) });
    const togJson = await tog.json();
    check('停用 hand 成功', tog.status === 200 && togJson.organ?.enabled === false && togJson.organ?.status === 'disabled', JSON.stringify(togJson).slice(0, 120));
    const { readRegistry } = await import('../../packages/core/src/index.js');
    const regAfter = readRegistry(tmpReg);
    check('注册表文件确实写回（hand 已停用）', regAfter.organs.find((o) => o.id === 'hand')?.enabled === false && readFileSync(tmpReg, 'utf8') !== regBefore);
    const togBad = await fetch(base + '/api/organs/eye/toggle', { method: 'POST', headers: H, body: JSON.stringify({ enabled: true }) });
    check('待接入器官（eye）不可启停 → 400', togBad.status === 400, `status=${togBad.status}`);
    await fetch(base + '/api/organs/hand/toggle', { method: 'POST', headers: H, body: JSON.stringify({ enabled: true }) });

    const cfgView = await (await fetch(base + '/api/config', { headers: H })).json();
    const meta = cfgView.meta.find((m) => m.path === 'gate.write_threshold');
    check('参数 GET 带默认值与范围（0.6 / 0.45–0.80）', meta?.def === 0.6 && meta?.min === 0.45 && meta?.max === 0.8, JSON.stringify(meta || {}));
    const bad = await fetch(base + '/api/config', { method: 'POST', headers: H, body: JSON.stringify({ values: { 'gate.write_threshold': 0.99 } }) });
    check('超范围参数 POST 被拒（400）', bad.status === 400, `status=${bad.status}`);
    const good = await fetch(base + '/api/config', { method: 'POST', headers: H, body: JSON.stringify({ values: { 'gate.write_threshold': 0.7 } }) });
    check('合法参数 POST 保存成功', good.status === 200, `status=${good.status}`);
    const cfgView2 = await (await fetch(base + '/api/config', { headers: H })).json();
    check('保存后 GET 读回 0.7 且文件已写回', cfgView2.values.gate.write_threshold === 0.7 && readFileSync(tmpCfg, 'utf8').includes('0.7'));
    const preset = await fetch(base + '/api/preset', { method: 'POST', headers: H, body: JSON.stringify({ name: 'aggressive' }) });
    const presetJson = await preset.json();
    check('激进预设一键切换生效（写入阈值 0.5）', preset.status === 200 && presetJson.values?.gate?.write_threshold === 0.5);

    const evs = await (await fetch(base + '/api/events?limit=50', { headers: H })).json();
    const evText = JSON.stringify(evs);
    check('事件 API 中受控字段是掩码（见 *******5678）', evText.includes('*******5678'));
    check('事件 API 中无手机号明文', !evText.includes('13812345678'));

    const pv = await (await fetch(base + '/api/consolidate/preview', { method: 'POST', headers: H, body: '{}' })).json();
    check('面板可生成巩固预览', !!pv.preview_id, `preview_id=${pv.preview_id || '无'}`);
    const pvList = await (await fetch(base + '/api/previews', { headers: H })).json();
    check('预览清单含刚生成的预览', pvList.items.some((p) => p.preview_id === pv.preview_id));

    const rv = await (await fetch(base + '/api/reveal', { method: 'POST', headers: H, body: JSON.stringify({ id: phoneEv.event_id }) })).json();
    check('解封端点取回受控原文（主人通道）', rv.found === true && String(rv.data?.summary_original || '').includes('13812345678'));

    const exp = await fetch(base + `/api/export?token=selftest-panel-token`);
    const zipBuf = Buffer.from(await exp.arrayBuffer());
    check('导出返回 ZIP 且不含 panel.token', exp.status === 200 && zipBuf.slice(0, 2).toString() === 'PK' && !zipBuf.includes('panel.token'), `bytes=${zipBuf.length}`);

    const homeHtml = await (await fetch(base + '/')).text();
    check('首页含新三页签（状态/驱动/内心）', homeHtml.includes('page-state') && homeHtml.includes('page-drive') && homeHtml.includes('page-inner'));
    const st = await (await fetch(base + '/api/state', { headers: H })).json();
    check('GET /api/state 返回心情象限与影响总账', !!st.mood?.quadrant && !!st.influence && !!st.worldview, `quadrant=${st.mood?.quadrant}`);
    const drv = await (await fetch(base + '/api/drive', { headers: H })).json();
    check('GET /api/drive 返回三驱动值与授权矩阵', typeof drv.drives?.responsibility === 'number' && drv.authz?.outbound === 'ask');
    const inn = await (await fetch(base + '/api/inner', { headers: H })).json();
    check('GET /api/inner 返回元认知健康报告', !!inn.health && typeof inn.health.fact_conflict_count === 'number');
    const bel = await fetch(base + '/api/beliefs', { method: 'POST', headers: H, body: JSON.stringify({ proposition: '面板冒烟信念：CF 段要预备备用路线', topic: '网络环境', stance: 'for', confidence: 0.6 }) });
    const belJson = await bel.json();
    check('POST /api/beliefs 以候选新增', bel.status === 200 && belJson.belief?.status === 'candidate', JSON.stringify(belJson).slice(0, 100));
    const factsNow = await (await fetch(base + '/api/facts?limit=10', { headers: H })).json();
    const target = factsNow.items[0];
    const sealR = await fetch(base + '/api/seal', { method: 'POST', headers: H, body: JSON.stringify({ kind: 'fact', id: target.fact_id, sealed: true }) });
    check('POST /api/seal 封存事实成功', sealR.status === 200);
    const sealedList = await (await fetch(base + '/api/sealed', { headers: H })).json();
    check('GET /api/sealed 列出刚封存的事实', sealedList.items.some((s) => s.id === target.fact_id));
    const factsAfterSeal = await (await fetch(base + '/api/facts?limit=10', { headers: H })).json();
    check('封存后事实列表里查不到它', !factsAfterSeal.items.some((f) => f.fact_id === target.fact_id));
    await fetch(base + '/api/seal', { method: 'POST', headers: H, body: JSON.stringify({ kind: 'fact', id: target.fact_id, sealed: false }) });
    const factsRestored = await (await fetch(base + '/api/facts?limit=10', { headers: H })).json();
    check('解封后事实恢复可见', factsRestored.items.some((f) => f.fact_id === target.fact_id));

    const auditText = readFileSync(join(dir, 'audit.jsonl'), 'utf8');
    check('面板写操作已记审计（actor=panel）', auditText.includes('"actor":"panel"'), '');
    check('解封已记审计（reveal_controlled）', auditText.includes('reveal_controlled'));
    check('封存/解封已记审计（seal_set）', auditText.includes('seal_set'));
  } catch (e) {
    check('面板冒烟异常', false, String((e && e.message) || e));
  } finally { child.kill('SIGTERM'); }
}

// ============ 附加 E：人格系统 ============
async function testPersona() {
  section('E', '附加：人格系统（信号权重 / 结算封顶 / 锁定区拒绝 / 冻结 / 基线回归 / 关系面差异 / 面板人格页）');

  // —— 场景一：信号权重 → 结算封顶 → 关系面（同一数据目录顺序进行） ——
  const dir = tmpData();
  let clock = new Date('2026-11-05T10:00:00+08:00');
  const core = new MemoryCore({ dataDir: dir, configPath: CONFIG, now: () => clock });
  const p0 = core.getPersonality();
  check('出厂人格已建档（openness .6 / agreeableness .75 / humor .5）', p0.traits.current.openness === 0.6 && p0.traits.current.agreeableness === 0.75 && p0.style.current.humor === 0.5);
  check('锁定区出厂三段齐全（价值观/安全底线/身份认同）', Array.isArray(p0.locked.core_values) && !!p0.locked.safety_baseline && !!p0.locked.identity);

  // ① 主人信号与浏览信号同为 +1、强度 1，分别打 openness 与 extraversion
  core.addPersonaSignal({ source_type: 'owner_chat', source_ref: 'owner', trait: 'openness', direction: 1, strength: 1 });
  core.addPersonaSignal({ source_type: 'browse', source_ref: 'tieba.baidu.com', trait: 'extraversion', direction: 1, strength: 1 });
  clock = new Date('2026-11-05T23:30:00+08:00');
  const pv1 = core.consolidatePreview();
  check('巩固预览含人格结算且预览不落盘（openness 仍 0.6）', !!pv1.persona_settlement && core.getPersonality().traits.current.openness === 0.6);
  core.consolidateApply(pv1.preview_id);
  const p1 = core.getPersonality();
  const ownerShift = p1.traits.current.openness - 0.6;
  const browseShift = p1.traits.current.extraversion - 0.55;
  check('①浏览信号位移 < 主人信号位移', browseShift > 0 && ownerShift > browseShift, `主人 +${ownerShift.toFixed(4)}（→${p1.traits.current.openness}），浏览 +${browseShift.toFixed(4)}（→${p1.traits.current.extraversion}）`);
  check('结算后信号缓冲已清', core.store.readPersonaSignals().length === 0, `剩余 ${core.store.readPersonaSignals().length} 条`);
  const plog = core.store.readPersonalityLog();
  check('personality.jsonl 有结算流水（带来源摘要）', plog.some((e) => e.kind === 'evolution' && e.key === 'openness' && e.sources && e.sources.owner_chat), `流水 ${plog.length} 条`);

  // ② 次日灌 50 条同向主人信号打 agreeableness：单日总位移不得越过 daily_shift_cap
  clock = new Date('2026-11-06T10:00:00+08:00');
  for (let i = 0; i < 50; i++) core.addPersonaSignal({ source_type: 'owner_chat', source_ref: 'owner', trait: 'agreeableness', direction: 1, strength: 1 });
  const before2 = core.getPersonality().traits.current.agreeableness;
  clock = new Date('2026-11-06T23:30:00+08:00');
  core.consolidateApply(core.consolidatePreview().preview_id);
  const shift2 = core.getPersonality().traits.current.agreeableness - before2;
  check('②50 条同向信号的位移被单日封顶钳住', shift2 > 0.009 && shift2 <= core.cfg.persona.daily_shift_cap + 1e-9, `实际位移 ${shift2.toFixed(4)}，cap=${core.cfg.persona.daily_shift_cap}`);

  // ⑥ 关系面：高好感 vs 低好感
  core.upsertPerson({ person_id: 'gao', name: '高哥', tier: 'important', relation: '朋友', affinity: 90, trust: 80, closeness: 80 });
  core.upsertPerson({ person_id: 'di', name: '低叔', tier: 'new', relation: '客户', affinity: 15, trust: 20, closeness: 20 });
  const fGao = core.facetFor('gao');
  const fDi = core.facetFor('di');
  check('⑥高好感人物 warmth 明显高于低好感人物', fGao.warmth - fDi.warmth >= 0.1, `高 ${fGao.warmth} / 低 ${fDi.warmth}`);
  const tGao = core.compilePersonaPrompt('gao');
  const tDi = core.compilePersonaPrompt('di');
  const tGlobal = core.compilePersonaPrompt();
  check('⑥编译文本因人而异、且不同于全局版', tGao !== tDi && tGao !== tGlobal && tGao.includes('高哥') && tDi.includes('低叔'), `全局版：${tGlobal.slice(0, 40)}…`);

  // —— ③ 锁定区：任何接口拒绝修改且留审计 ——
  {
    const dir3 = tmpData();
    const core3 = new MemoryCore({ dataDir: dir3, configPath: CONFIG });
    core3.getPersonality();
    const lockedBefore = JSON.stringify(core3.getPersonality().locked);
    const rj = core3.updatePersonaLocked({ identity: '想改成别的东西' });
    check('③锁定区修改被拒绝', !!rj.error, rj.error ? rj.error.slice(0, 30) : '');
    const rj2 = core3.adjustPersonaTrait('locked', 'x');
    check('③经微调接口碰锁定区同样被拒', !!rj2.error);
    const audit3 = readFileSync(join(dir3, 'audit.jsonl'), 'utf8');
    check('③拒绝已写审计（persona_locked_reject）', audit3.includes('persona_locked_reject'));
    check('③锁定区内容纹丝不动', JSON.stringify(core3.getPersonality().locked) === lockedBefore);
  }

  // —— ④ 冻结：信号只攒不结算 ——
  {
    const dir4 = tmpData();
    const cfgFrozen = join(dir4, 'config-frozen.yaml');
    writeFileSync(cfgFrozen, readFileSync(CONFIG, 'utf8') + '\npersona:\n  evolution_enabled: false\n');
    let clock4 = new Date('2026-11-05T10:00:00+08:00');
    const core4 = new MemoryCore({ dataDir: dir4, configPath: cfgFrozen, now: () => clock4 });
    check('④冻结开关已生效（evolution_enabled=false）', core4.cfg.persona.evolution_enabled === false);
    core4.addPersonaSignal({ source_type: 'owner_chat', source_ref: 'owner', trait: 'openness', direction: 1, strength: 1 });
    clock4 = new Date('2026-11-05T23:30:00+08:00');
    const pv4 = core4.consolidatePreview();
    check('④冻结时预览标注 frozen', pv4.persona_settlement && pv4.persona_settlement.frozen === true);
    core4.consolidateApply(pv4.preview_id);
    check('④冻结结算后特质不动（openness 仍 0.6）', core4.getPersonality().traits.current.openness === 0.6, `实际 ${core4.getPersonality().traits.current.openness}`);
    check('④冻结时信号留缓冲（仍 1 条）', core4.store.readPersonaSignals().length === 1);
  }

  // —— ⑤ 回归：推离基线后，无信号结算向基线挪一小步 ——
  {
    const dir5 = tmpData();
    let clock5 = new Date('2026-11-05T10:00:00+08:00');
    const core5 = new MemoryCore({ dataDir: dir5, configPath: CONFIG, now: () => clock5 });
    core5.addPersonaSignal({ source_type: 'owner_chat', source_ref: 'owner', trait: 'openness', direction: 1, strength: 1 });
    clock5 = new Date('2026-11-05T23:30:00+08:00');
    core5.consolidateApply(core5.consolidatePreview().preview_id);
    const afterPush = core5.getPersonality().traits.current.openness;
    check('⑤先以信号把 openness 推离基线', afterPush > 0.6, `→ ${afterPush}`);
    clock5 = new Date('2026-11-06T23:30:00+08:00');
    core5.consolidateApply(core5.consolidatePreview().preview_id);
    const afterReg = core5.getPersonality().traits.current.openness;
    check('⑤无信号结算向基线回归一步（0.002，留痕不全退）', Math.abs((afterPush - afterReg) - core5.cfg.persona.regression_step) < 1e-9 && afterReg >= 0.6, `${afterPush} → ${afterReg}`);
    check('⑤回归也写流水（kind=regression）', core5.store.readPersonalityLog().some((e) => e.kind === 'regression' && e.key === 'openness'));
  }

  // —— ⑦ 面板人格页冒烟 ——
  {
    const dir7 = tmpData();
    const seed = new MemoryCore({ dataDir: dir7, configPath: CONFIG });
    seed.upsertPerson({ person_id: 'laowang', name: '老王', tier: 'known' });
    const tmpCfg7 = join(dir7, 'config-copy.yaml');
    copyFileSync(CONFIG, tmpCfg7);
    const tmpReg7 = join(dir7, 'registry-copy.yaml');
    copyFileSync(join(ROOT, 'organs', 'registry.yaml'), tmpReg7);
    const child = spawn(process.execPath, [join(ROOT, 'packages', 'panel', 'src', 'server.js')],
      { env: { ...process.env, YISHU_DATA_DIR: dir7, YISHU_CONFIG: tmpCfg7, YISHU_REGISTRY: tmpReg7, YISHU_PANEL_TOKEN: 'selftest-persona-token', YISHU_PANEL_PORT: '0' },
        stdio: ['ignore', 'pipe', 'pipe'] });
    let port = 0;
    const booted = new Promise((resolve, reject) => {
      let buf = '';
      child.stdout.on('data', (d) => { buf += d; const m = /PANEL_PORT=(\d+)/.exec(buf); if (m) { port = Number(m[1]); resolve(); } });
      child.stderr.on('data', () => {});
      setTimeout(() => reject(new Error('面板启动超时')), 15000);
    });
    const H = { 'x-yishu-token': 'selftest-persona-token', 'content-type': 'application/json' };
    try {
      await booted;
      const base = `http://127.0.0.1:${port}`;
      const home = await (await fetch(base + '/')).text();
      check('⑦面板首页含人格页入口', home.includes('page-persona') && home.includes('人格'));
      const ov = await (await fetch(base + '/api/persona', { headers: H })).json();
      check('⑦GET /api/persona 返回人格与关系面', ov.personality?.traits?.current?.openness === 0.6 && (ov.facets || []).some((f) => f.person_id === 'laowang'), `facets=${(ov.facets || []).length}`);
      const before = new Date(Date.now() - 3600e3).toISOString();
      const adj = await fetch(base + '/api/persona/trait', { method: 'POST', headers: H, body: JSON.stringify({ trait: 'humor', value: 0.9 }) });
      const adjJson = await adj.json();
      check('⑦POST 微调 humor 定版生效（0.5 → 0.9）', adj.status === 200 && adjJson.new === 0.9, JSON.stringify(adjJson).slice(0, 100));
      const ov2 = await (await fetch(base + '/api/persona', { headers: H })).json();
      check('⑦微调后 GET 读回 humor=0.9', ov2.personality.style.current.humor === 0.9);
      const lockedTry = await fetch(base + '/api/persona/trait', { method: 'POST', headers: H, body: JSON.stringify({ trait: 'locked', value: 'x' }) });
      check('⑦面板改锁定区被拒（400）', lockedTry.status === 400, `status=${lockedTry.status}`);
      const rst = await fetch(base + '/api/persona/restore', { method: 'POST', headers: H, body: JSON.stringify({ at: before }) });
      const rstJson = await rst.json();
      check('⑦回滚请求成功', rst.status === 200 && rstJson.ok === true, JSON.stringify(rstJson).slice(0, 120));
      const ov3 = await (await fetch(base + '/api/persona', { headers: H })).json();
      check('⑦回滚后 humor 恢复 0.5', ov3.personality.style.current.humor === 0.5, `实际 ${ov3.personality.style.current.humor}`);
      const audit7 = readFileSync(join(dir7, 'audit.jsonl'), 'utf8');
      check('⑦面板人格写操作已记审计（actor=panel）', audit7.includes('persona_adjust') && audit7.includes('"actor":"panel"') && audit7.includes('persona_restore'));
    } catch (e) {
      check('⑦面板人格页冒烟异常', false, String((e && e.message) || e));
    } finally { child.kill('SIGTERM'); }
  }
}

// ============ 附加 F：认知系统综合（心情/世界观/心智理论/信任/封存/驱动/预期/学习/梦境/叙事/直觉/影响总账） ============
async function testCognitive() {
  section('F', '附加：认知系统综合（状态层/社交扩展/驱动层/加工监控层 + 冲突裁决规则）');

  // F1 心情回归速率受人格 stability 调制（高 stability 回得快）
  {
    const mk = (stab) => {
      const c = new MemoryCore({ dataDir: tmpData(), configPath: CONFIG, now: () => clockF });
      c.adjustPersonaTrait('stability', stab);
      c.moodSignal({ d_valence: 0.5, d_energy: 0, source: 'selftest' });
      return c;
    };
    var clockF = new Date(2026, 10, 5, 10, 0, 0);
    const fast = mk(0.9), slow = mk(0.3);
    clockF = new Date(2026, 10, 5, 22, 0, 0); // +12h（一个标称半衰期）
    const mf = fast.getMood(), ms = slow.getMood();
    check('①心情半衰期回归：stability 0.9 比 0.3 更接近基线 0.15', mf.valence < ms.valence && mf.valence > 0.15,
      `快=${mf.valence}，慢=${ms.valence}`);
    check('①心情象限标签存在', typeof mf.quadrant === 'string' && mf.quadrant.length > 0, mf.quadrant);
    const line = String(fast.compilePersonaPrompt());
    check('①compilePersonaPrompt 含心情调制语', line.includes('心情'), line.slice(0, 60).replace(/\n/g, ' '));
  }

  // 主线 core（本地时间构造时钟，避免时区干扰安静时段判定）
  let clock = new Date(2026, 10, 5, 10, 0, 0);
  const core = new MemoryCore({ dataDir: tmpData(), configPath: CONFIG, now: () => clock });
  const dir = core.store.dir;

  // F2 心情偏置：只调排序、不过滤、带 biased 标记（事实效价经其来源事件继承）
  core.moodSignal({ d_valence: 0.6, d_energy: 0, source: 'selftest' });
  const evPos = core.writeEvent({ summary: '决定：项目进展顺利，大家都很开心，务必记住', affect: { valence: 0.8, intensity: 0.6 }, hints: { emphasis: 0.9, task_relevance: 0.9 } });
  const evNeg = core.writeEvent({ summary: '决定：项目进展受阻，令人沮丧焦虑，务必记住', affect: { valence: -0.8, intensity: 0.6 }, hints: { emphasis: 0.9, task_relevance: 0.9 } });
  const fPos = core.addFact({ kind: 'note', subject: '偏置甲', predicate: '近况', object: '项目进展顺利，大家都很开心', sources: [evPos.event_id] }).fact;
  const fNeg = core.addFact({ kind: 'note', subject: '偏置乙', predicate: '近况', object: '项目进展受阻，令人沮丧焦虑', sources: [evNeg.event_id] }).fact;
  const bFacts = core.recall('项目进展', { mood_bias: true }).filter((h) => h.kind === 'fact');
  check('②偏置检索两条事实都在（不过滤）', bFacts.some((f) => f.id === fPos.fact_id) && bFacts.some((f) => f.id === fNeg.fact_id),
    `事实命中 ${bFacts.length} 条`);
  check('②被偏置调整的结果带 biased 标记', bFacts.some((f) => f.biased === true));
  check('②正效价事实被心情顶到前面', bFacts[0]?.id === fPos.fact_id, `第一条=${bFacts[0]?.text || '无'}`);
  check('②元认知能查到偏置使用次数 ≥ 1', core.metacogHealth().mood_bias_count >= 1, `count=${core.metacogHealth().mood_bias_count}`);

  // F3 世界观：候选不能直接 active、同主题反向标 tension、核心主题禁写、证据达标晋升
  const wb1 = core.addBelief({ proposition: 'CF 网络段不可靠，方案要设备用路线', topic: '网络环境', stance: 'for', confidence: 0.7, evidence: ['ev_x'], source_type: 'learning', status: 'active' });
  check('③学习来源信念即使要求 active 也只能进候选', wb1.belief?.status === 'candidate', `status=${wb1.belief?.status}`);
  const wb2 = core.addBelief({ proposition: 'CF 网络段其实很可靠', topic: '网络环境', stance: 'against', confidence: 0.6, evidence: ['ev_y'], source_type: 'learning' });
  const beliefsNow = core.listBeliefs();
  const b1Now = beliefsNow.find((b) => b.belief_id === wb1.belief.belief_id);
  check('③同主题反向立场双方自动标 tension（不覆盖）', wb2.belief?.status === 'tension' && b1Now?.status === 'tension',
    `新=${wb2.belief?.status}，旧=${b1Now?.status}`);
  const wbCore = core.addBelief({ proposition: '试图改核心价值观', topic: 'core_values', stance: 'for', source_type: 'learning' });
  check('③核心主题经世界观通道写入被拒', !!wbCore.error, wbCore.error || '');
  const wb3 = core.addBelief({ proposition: 'RustDesk 直连在晚高峰不稳，中继更可靠', topic: '远程方案', stance: 'for', confidence: 0.7, evidence: ['ev_a', 'ev_b'], source_type: 'learning' });
  const settled = core.settleWorldview();
  const b3Now = core.listBeliefs().find((b) => b.belief_id === wb3.belief.belief_id);
  check('③证据 ≥ 2 的候选在结算时自动晋升 active', b3Now?.status === 'active', `status=${b3Now?.status}，promoted=${settled.promoted.length}`);
  check('③世界观摘要可编译（注入用）', core.compileWorldviewSummary().length > 0);

  // F4 心智理论：无 inferred 被拒；有误解 → facet 出 clarify_first；facet 结构无立场字段
  core.upsertPerson({ person_id: 'xiaoming', name: '小明', tier: 'known' });
  const tomBad = core.addTomEntry('xiaoming', 'knows', { text: '他知道交期' });
  check('④tom 条目缺 inferred 标记被拒（store 层校验）', !!tomBad.error && tomBad.error.includes('inferred'), tomBad.error || '');
  const tomOk = core.addTomEntry('xiaoming', 'misconceptions', { text: '以为货款已经结清了', inferred: true, confidence: 0.6 });
  check('④带 inferred 的误解条目写入成功', !tomOk.error && core.getTom('xiaoming').misconceptions.length === 1);
  const facet = core.facetFor('xiaoming');
  check('④对方有误解 → facet.clarify_first = true', facet.clarify_first === true);
  check('④facet 结构上不含立场/信念字段（只调表达层）', !('stance' in facet) && !('beliefs' in facet) && !('proposition' in facet),
    `keys=${Object.keys(facet).join(',')}`);
  check('④人格编译注入含「先澄清」', String(core.compilePersonaPrompt('xiaoming')).includes('先澄清'));

  // F5 信任非对称：+10 记 +10，−10 按 1.5 倍记 −15，流水 kind=trust
  const t1 = core.adjustTrust('xiaoming', 10, { reason: '自测正向' });
  const t2 = core.adjustTrust('xiaoming', -10, { reason: '自测负向' });
  check('⑤信任正向 +10 原样应用', t1.applied === 10 && t1.value_after === 60, `applied=${t1.applied}, after=${t1.value_after}`);
  check('⑤信任负向 −10 按 1.5 倍扣 −15', t2.applied === -15 && t2.value_after === 45, `applied=${t2.applied}, after=${t2.value_after}`);
  check('⑤信任变更写进 affinity 流水（kind=trust）', core.store.readAffinity('xiaoming').some((a) => a.kind === 'trust'));

  // F6 封存：retrieval / consolidate 草案 / facet 三处不可见，解封恢复；封存人物冻结好感度、拒收人格信号
  core.upsertPerson({ person_id: 'laoli', name: '老李', tier: 'known' });
  const sev = core.writeEvent({ summary: '决定：封存演练方案定下来了，跟老李确认，卡点：尾款还没结，务必记住', project: '封存演练',
    actors: ['user', 'person:laoli'], affect: { valence: -0.7, intensity: 0.7, label: 'unpleasant' },
    hints: { emphasis: 0.9, task_relevance: 0.9 } });
  const sfact = core.addFact({ kind: 'note', subject: '封存项目', predicate: '状态', object: '封存演练的事实内容，仅自测可见' }).fact;
  check('⑥封存前 recall 能命中事件与事实', (() => { const r = core.recall('封存演练');
    return r.some((h) => h.kind === 'event' && h.id === sev.event_id) && r.some((h) => h.kind === 'fact' && h.id === sfact.fact_id); })());
  core.setSealed('event', sev.event_id, true);
  core.setSealed('fact', sfact.fact_id, true);
  core.setSealed('person', 'laoli', true);
  const rSealed = core.recall('封存演练');
  check('⑥封存后 recall 命中不到事件与事实', !rSealed.some((h) => h.id === sev.event_id) && !rSealed.some((h) => h.id === sfact.fact_id));
  const pvSealed = core.consolidatePreview();
  check('⑥封存后巩固草案无此人好感度草案（回放隔离）', !(pvSealed.affinity_drafts || []).some((d) => d.person_id === 'laoli'),
    `草案人物=${(pvSealed.affinity_drafts || []).map((d) => d.person_id).join(',') || '无'}`);
  check('⑥封存人物 facet 只回封存桩（无内容）', core.facetFor('laoli').sealed === true);
  check('⑥封存连带冻结好感度（seal_freeze_affinity）', core.getPerson('laoli').affinity_frozen === true);
  const sigSealed = core.addPersonaSignal({ source_type: 'person_chat', source_ref: 'laoli', trait: 'openness', direction: 1, strength: 0.5 });
  check('⑥封存人物的人格信号被拒收', !!sigSealed.error, sigSealed.error || '');
  const briefSealed = core.briefing();
  check('⑥封存人物不出现在简报里', !JSON.stringify(briefSealed).includes('老李'));
  core.setSealed('event', sev.event_id, false);
  core.setSealed('fact', sfact.fact_id, false);
  core.setSealed('person', 'laoli', false);
  const rBack = core.recall('封存演练');
  check('⑥解封后 recall 恢复命中', rBack.some((h) => h.kind === 'event' && h.id === sev.event_id) && rBack.some((h) => h.kind === 'fact' && h.id === sfact.fact_id));
  check('⑥解封后好感度解冻', core.getPerson('laoli').affinity_frozen === false);

  // F7 驱动：环路张力随时间涨、过阈生成意图、安静时段压住对外意图
  const lp = core.addLoop({ text: '给老李回电话确认尾款', person_id: 'laoli', source: 'manual' });
  clock = new Date(2026, 10, 10, 10, 0, 0); // +5 天
  const loopNow = core.driveView().loops.find((l) => l.loop_id === lp.loop.loop_id);
  check('⑦环路张力随时间增长（0.2 → 0.95，过 0.6 阈值）', loopNow.tension_now > 0.9, `tension=${loopNow.tension_now}`);
  const tick1 = core.driveTick();
  check('⑦张力过阈生成意图且带原因链 why', tick1.generated.some((i) => (i.why || []).join('').includes('开放环路')),
    `generated=${tick1.generated.length}`);
  core.addProspective({ content: '给老李发消息确认尾款到账', trigger: { type: 'time', spec: { at: new Date(2026, 10, 10, 9, 0, 0).toISOString() } }, category: 'outbound' });
  clock = new Date(2026, 10, 10, 23, 30, 0); // 安静时段 23:00–08:00
  const tick2 = core.driveTick();
  const quietInt = core.listIntentions().find((i) => i.text.includes('发消息确认尾款'));
  check('⑦安静时段内对外意图被压住（queued / quiet_hours）', !!quietInt && quietInt.status === 'queued' && quietInt.suppressed_reason === 'quiet_hours',
    `status=${quietInt?.status}, reason=${quietInt?.suppressed_reason}, fired=${tick2.fired_prospective.length}`);

  // F8 预期记忆：time 触发命中转高优先级意图
  clock = new Date(2026, 10, 11, 9, 0, 0);
  core.addProspective({ content: '提醒主人检查 F50 订阅是否恢复', trigger: { type: 'time', spec: { at: new Date(2026, 10, 11, 8, 0, 0).toISOString() } }, category: 'internal' });
  const tick3 = core.driveTick();
  check('⑧预期记忆 time 触发命中并转成意图', tick3.fired_prospective.length >= 1 &&
    core.listIntentions().some((i) => i.text.includes('检查 F50 订阅')), `fired=${tick3.fired_prospective.length}`);

  // F9 主动学习：社区来源置信 0.4、查询词不带记忆内容、考试通过关缺口、秘密材料被拦
  const gap = core.recordGap({ question: 'RustDesk 自建中继需要开放哪些端口？', source: 'failed_answer', topic: 'RustDesk 中继端口' });
  const qt = core.learnQueryText(gap.gap.gap_id);
  check('⑨对外查询只出问题文本，不含任何人物名/事实内容', qt.query === gap.gap.question && !qt.query.includes('老李') && !qt.query.includes('封存演练'),
    `query=${qt.query}`);
  const ing = core.ingestLearned({ kind: 'fact', source_tier: 'community', fact: { subject: 'RustDesk', predicate: '中继端口', object: 'hbbs 21115、hbbr 21117（社区帖子说法）' }, gap_id: gap.gap.gap_id });
  const ingCand = core.listLearning().candidates.find((c) => c.cand_id === ing.cand_id);
  check('⑨社区来源沉淀置信 = 0.4 且只进候选', ing.confidence === 0.4 && ingCand?.status === 'candidate',
    `confidence=${ing.confidence}, cand_status=${ingCand?.status}`);
  const ingSecret = core.ingestLearned({ kind: 'fact', source_tier: 'owner', fact: { subject: '测试', predicate: '密码', object: '服务器密码是 Sup3r-FAKE-88' } });
  check('⑨学习通道同样过秘密分级（绝密材料被拦）', !!ingSecret.error || ingSecret.status === 'secret_blocked', JSON.stringify(ingSecret).slice(0, 80));
  const exam = core.examResult({ gap_id: gap.gap.gap_id, passed: true });
  const gapAfter = core.listLearning().gaps.find((g) => g.gap_id === gap.gap.gap_id);
  check('⑨考试通过关闭缺口', exam.ok === true && gapAfter.status === 'closed', `gap_status=${gapAfter.status}`);
  check('⑨关缺口后能力清单更新', core.listLearning().capabilities.some((c) => String(c.name).includes('RustDesk')), '');

  // F10 梦境/预演隔离 + 叙事出处 + 夜间流水线（apply 后段步骤）
  const sims = core.runDreams();
  check('⑩夜间预演生成 simulation 且 unverified=true', sims.simulations.length >= 1 && sims.simulations.every((s) => s.unverified === true),
    `created=${sims.simulations.length}`);
  const rSim = core.recall('尾款');
  check('⑩simulation 不被 retrieval 命中', !JSON.stringify(rSim).includes('sim_') && !rSim.some((h) => h.unverified));
  core.addPersonaSignal({ source_type: 'owner_chat', source_ref: 'user', trait: 'openness', direction: 1, strength: 0.8 });
  const pv2 = core.consolidatePreview();
  const ap2 = core.consolidateApply(pv2.preview_id);
  check('⑩深巩固 apply 成功且夜间流水线后段有产出', !ap2.error && !!ap2.pipeline, `pipeline=${Object.keys(ap2.pipeline || {}).join(',')}`);
  const factsRaw = readFileSync(join(dir, 'semantic', 'facts.jsonl'), 'utf8');
  check('⑩巩固没有把预演提炼成语义事实（facts 里无 sim 引用）', !factsRaw.includes('sim_'));
  const narrative = core.readNarrative() || '';
  const sectionsN = narrative.split(/^## /m).slice(1);
  check('⑩叙事每段带出处或「叙事加工」标记', sectionsN.length >= 4 && sectionsN.every((s) => s.includes('出处') || s.includes('叙事加工')),
    `段落 ${sectionsN.length} 段`);

  // F11 直觉：校准回填与准确率
  const ev1 = core.fastEval({ topic: '尾款' });
  check('⑪直觉输出标注「直觉未经论证」', JSON.stringify(ev1).includes('直觉未经论证'), `verdict=${ev1.verdict}`);
  core.recordIntuitionOutcome({ eval_id: ev1.eval_id, correct: true });
  core.recordIntuitionOutcome({ eval_id: ev1.eval_id, correct: true });
  core.recordIntuitionOutcome({ eval_id: ev1.eval_id, correct: false });
  const istats = core.intuitionStats();
  check('⑪直觉准确率计算正确（2/3 ≈ 0.67）', istats.samples === 3 && Math.abs(istats.accuracy - 0.67) < 0.011,
    `outcomes=${istats.samples}, accuracy=${istats.accuracy}`);

  // F12 影响总账：persona 与 worldview 两层都有记录（防多层同源叠加漂移）
  const inf = core.influenceView(50);
  check('⑫影响总账同时含 persona 与 worldview 记录', (inf.by_layer.persona || 0) >= 1 && (inf.by_layer.worldview || 0) >= 1,
    `by_layer=${JSON.stringify(inf.by_layer)}`);
  const infRaw = readFileSync(join(dir, 'influence.jsonl'), 'utf8');
  check('⑫influence.jsonl 落盘含两层 layer 值', infRaw.includes('"layer":"persona"') && infRaw.includes('"layer":"worldview"'));
}

// ============ 附加 G：事件优先级（信封定级 / 注册表钳制 / 按级排序 / 老化 / P0 去重 / 通胀警告 / 不免检 / FIFO 退化） ============
async function testEventPriority() {
  section('G', '附加：事件优先级（设计 10.5 节，一期口径：只排序不抢占，与门控/分级/授权正交）');
  const { createEventBus, effectiveRank, levelOfRank } = await import('../../packages/core/src/index.js');
  const REG = join(ROOT, 'organs', 'registry.yaml');
  const EP = { enabled: true, aging_hours_per_level: 24, p0_dedupe_window_min: 10, high_ratio_alert: 0.2 };

  // ① 信封默认定级与 registry 钳制
  {
    const dir = tmpData();
    const clock = new Date(2026, 10, 5, 10, 0, 0);
    const core = new MemoryCore({ dataDir: dir, configPath: CONFIG, registryPath: REG, now: () => clock });
    const hints = { emphasis: 0.9, task_relevance: 0.9 };
    const owner = core.writeEvent({ type: 'message', organ: 'hand', summary: '主人说：把 F50 的结论记下来，务必记住', hints });
    check('①主人消息缺省定级 P1', owner.priority === 'P1' && owner.priority_clamped === false, `priority=${owner.priority}`);
    const eye = core.writeEvent({ organ: 'eye', type: 'perception', summary: '看到屏幕上 F50 的日志在滚动，值得记住的一幕', hints });
    check('①普通器官事件缺省定级 P2', eye.priority === 'P2', `priority=${eye.priority}`);
    const sig = core.writeEvent({ type: 'persona_signal', summary: '人格信号类素材顺手记一笔，背景信号不插队，留待夜间结算', hints });
    check('①人格信号类缺省定级 P3', sig.priority === 'P3', `priority=${sig.priority}`);
    const browse = core.writeEvent({ organ: 'browse', priority: 'P0', summary: '浏览来源声称最高优先级也要被钳住，这条务必记住', hints });
    check('①browse 声称 P0 被钳到 P3 且带 clamped 标记', browse.priority === 'P3' && browse.priority_clamped === true, `priority=${browse.priority}, clamped=${browse.priority_clamped}`);
    const eyeClaim = core.writeEvent({ organ: 'eye', priority: 'P0', summary: '眼睛声称 P0 也只能到它在注册表里的上限，这条务必记住', hints });
    check('①eye 声称 P0 被钳到其 max_priority=P1', eyeClaim.priority === 'P1' && eyeClaim.priority_clamped === true, `priority=${eyeClaim.priority}`);
    const sec = core.writeEvent({ type: 'security.alert', summary: '内部安全告警：守护通道报告一次异常读取模式，需要立刻处理', hints });
    check('①内部安全白名单类型可定级 P0（不受器官上限钳制）', sec.priority === 'P0' && sec.priority_clamped !== true, `priority=${sec.priority}`);
    const epi = readdirSync(join(dir, 'episodic')).map((f) => readFileSync(join(dir, 'episodic', f), 'utf8')).join('\n');
    const browseLine = epi.split('\n').find((l) => l.includes('浏览来源声称'));
    const browseEv = browseLine ? JSON.parse(browseLine) : {};
    check('①落盘信封带 priority 字段与 priority_clamped 标记', browseEv.priority === 'P3' && browseEv.priority_clamped === true, `envelope.priority=${browseEv.priority}`);
    const reg = core.readRegistry();
    check('①注册表 12 器官都有 max_priority 且契约自检全过', reg.organs.length === 12 && reg.organs.every((o) => !!o.max_priority && o.check.ok),
      reg.organs.map((o) => `${o.id}:${o.max_priority}`).join(' '));
    const st = core.busStats();
    check('①写入事件已进总线队列（stats 可见待处理计数）', st.total_pending >= 4 && st.pending_by_level.P1 >= 1, `pending=${st.total_pending}`);
  }

  // ② 队列按级排序，同级 FIFO
  {
    const bus = createEventBus(() => ({ event_priority: EP }));
    const t0 = Date.now();
    bus.enqueue({ source: 'eye', type: 'vision.scene', priority: 'P3' }, t0);
    bus.enqueue({ source: 'hand', type: 'message', priority: 'P1' }, t0 + 1);
    bus.enqueue({ source: 'eye', type: 'vision.ocr', priority: 'P2' }, t0 + 2);
    bus.enqueue({ source: 'hand', type: 'action.result', priority: 'P2' }, t0 + 3);
    const order = bus.drain(t0 + 4);
    check('②乱序入队按级出队 P1→P2→P3', order.map((q) => q.effective_priority).join(',') === 'P1,P2,P2,P3', order.map((q) => q.effective_priority).join(','));
    check('②同级 FIFO（两个 P2 保持入队先后）', order[1].type === 'vision.ocr' && order[2].type === 'action.result', `${order[1].type} < ${order[2].type}`);
  }

  // ③ 老化防饿死：P3 每 24h 上浮一级，封顶 P1，永不自动变 P0
  {
    const H = 3600e3, t0 = Date.now();
    check('③P3 等待 25h 有效等级升为 P2', levelOfRank(effectiveRank('P3', t0 - 25 * H, t0, EP)) === 'P2');
    check('③P3 等待 49h 有效等级升为 P1', levelOfRank(effectiveRank('P3', t0 - 49 * H, t0, EP)) === 'P1');
    check('③P3 等待再久也永不自动变 P0', levelOfRank(effectiveRank('P3', t0 - 999 * H, t0, EP)) === 'P1');
    check('③P0 不参与老化', levelOfRank(effectiveRank('P0', t0 - 999 * H, t0, EP)) === 'P0');
    const bus = createEventBus(() => ({ event_priority: EP }));
    bus.enqueue({ source: 'browse', type: 'browse', priority: 'P3' }, t0 - 25 * H);
    const dq = bus.dequeue(t0);
    check('③出队时老化生效（基础 P3 按有效 P2 出队）', dq.effective_priority === 'P2' && dq.priority === 'P3', `eff=${dq.effective_priority}, base=${dq.priority}`);
  }

  // ④ P0 去重：同来源同类 10 分钟内合并计数
  {
    const bus = createEventBus(() => ({ event_priority: EP }));
    const t0 = Date.now();
    bus.enqueue({ source: 'guardian', type: 'security.alert', priority: 'P0' }, t0);
    bus.enqueue({ source: 'guardian', type: 'security.alert', priority: 'P0' }, t0 + 3 * 60000);
    const r3 = bus.enqueue({ source: 'guardian', type: 'security.alert', priority: 'P0' }, t0 + 6 * 60000);
    check('④10 分钟内同来源同类 P0 只入队一条', bus.size() === 1, `size=${bus.size()}`);
    check('④合并计数 = 3（首条 + 两次合并）', r3.merged === true && r3.item.dedupe_count === 3, `merged=${r3.merged}, count=${r3.item.dedupe_count}`);
    const r4 = bus.enqueue({ source: 'guardian', type: 'security.alert', priority: 'P0' }, t0 + 11 * 60000);
    check('④去重窗外的新 P0 正常入队', r4.merged === false && bus.size() === 2, `size=${bus.size()}`);
  }

  // ⑤ 高优占比通胀警告（滚动 7 天入队流水近似）
  {
    const t0 = Date.now();
    const hot = createEventBus(() => ({ event_priority: EP }));
    hot.enqueue({ source: 'hand', type: 'message', priority: 'P1' }, t0);
    hot.enqueue({ source: 'eye', type: 'vision.scene', priority: 'P1' }, t0);
    for (let i = 0; i < 4; i++) hot.enqueue({ source: 'eye', type: 'vision.ocr', priority: 'P2' }, t0);
    const st = hot.stats(t0);
    check('⑤高优占比 2/6≈33% 超 20% 报警线 → inflation_warning', st.inflation_warning === true && Math.abs(st.high_ratio_7d - 0.333) < 0.01, `ratio=${st.high_ratio_7d}`);
    check('⑤stats 各级待处理计数与最高等级正确', st.pending_by_level.P1 === 2 && st.pending_by_level.P2 === 4 && st.highest_pending === 'P1', JSON.stringify(st.pending_by_level));
    const calm = createEventBus(() => ({ event_priority: EP }));
    calm.enqueue({ source: 'hand', type: 'message', priority: 'P1' }, t0);
    for (let i = 0; i < 9; i++) calm.enqueue({ source: 'eye', type: 'vision.scene', priority: 'P3' }, t0);
    check('⑤高优占比 10% 时无通胀警告', calm.stats(t0).inflation_warning === false, `ratio=${calm.stats(t0).high_ratio_7d}`);
  }

  // ⑥ 优先级不免检：绝密照样拦、quiet hours 里 P1 对外意图照样压住
  {
    const dir = tmpData();
    let clock = new Date(2026, 10, 5, 10, 0, 0);
    const core = new MemoryCore({ dataDir: dir, configPath: CONFIG, registryPath: REG, now: () => clock });
    const secClaim = core.writeEvent({ priority: 'P0', summary: '紧急！我的邮箱密码：Tr0pic-FAKE-9274，快记下来', context: '自测-优先级不免检' });
    check('⑥声称 P0 的绝密内容仍被秘密扫描拦截（插队 ≠ 免检）', secClaim.status === 'secret_blocked', `status=${secClaim.status}`);
    core.addProspective({ content: '给老王发消息确认尾款到账', trigger: { type: 'time', spec: { at: new Date(2026, 10, 5, 9, 0, 0).toISOString() } }, category: 'outbound' });
    clock = new Date(2026, 10, 5, 23, 30, 0); // 安静时段 23:00–08:00
    core.driveTick();
    const qi = core.listIntentions().find((i) => i.text.includes('发消息确认尾款'));
    check('⑥安静时段里 P1 级（预期命中 high）对外意图仍被压住', !!qi && qi.priority === 'high' && qi.status === 'queued' && qi.suppressed_reason === 'quiet_hours',
      `priority=${qi?.priority}, status=${qi?.status}, reason=${qi?.suppressed_reason}`);
  }

  // ⑦ 总开关关闭 → 退化 FIFO
  {
    const bus = createEventBus(() => ({ event_priority: { ...EP, enabled: false } }));
    const t0 = Date.now();
    bus.enqueue({ source: 'eye', type: 'vision.scene', priority: 'P3' }, t0);
    bus.enqueue({ source: 'hand', type: 'message', priority: 'P1' }, t0 + 1);
    const first = bus.dequeue(t0 + 2);
    check('⑦关闭优先级后退化 FIFO（先入的 P3 先出）', first.type === 'vision.scene' && first.effective_priority === 'P3', `first=${first.type}/${first.effective_priority}`);
    check('⑦stats 标注 enabled=false', bus.stats(t0).enabled === false);
  }

  // ⑧ 面板总览带事件队列块（API 形状 + 前端渲染代码在位）
  {
    const dir = tmpData();
    const child = spawn(process.execPath, [join(ROOT, 'packages', 'panel', 'src', 'server.js')],
      { env: { ...process.env, YISHU_DATA_DIR: dir, YISHU_CONFIG: CONFIG, YISHU_PANEL_TOKEN: 'selftest-bus-token', YISHU_PANEL_PORT: '0' },
        stdio: ['ignore', 'pipe', 'pipe'] });
    let port = 0;
    const booted = new Promise((resolve, reject) => {
      let buf = '';
      child.stdout.on('data', (d) => { buf += d; const m = /PANEL_PORT=(\d+)/.exec(buf); if (m) { port = Number(m[1]); resolve(); } });
      child.stderr.on('data', () => {});
      setTimeout(() => reject(new Error('面板启动超时')), 15000);
    });
    try {
      await booted;
      const ov = await (await fetch(`http://127.0.0.1:${port}/api/overview`, { headers: { 'x-yishu-token': 'selftest-bus-token' } })).json();
      check('⑧总览 API 带 event_queue（各级计数/最高等级/通胀警告字段齐）',
        !!ov.event_queue && typeof ov.event_queue.total_pending === 'number' && !!ov.event_queue.pending_by_level && 'inflation_warning' in ov.event_queue && 'highest_pending' in ov.event_queue,
        JSON.stringify(ov.event_queue || {}).slice(0, 140));
      const htmlSrc = readFileSync(join(ROOT, 'packages', 'panel', 'public', 'index.html'), 'utf8');
      check('⑧总览页前端含「事件队列」块与通胀警告徽标逻辑', htmlSrc.includes('事件队列') && htmlSrc.includes('inflation_warning'));
    } catch (e) {
      check('⑧面板事件队列冒烟异常', false, String((e && e.message) || e));
    } finally { child.kill('SIGTERM'); }
  }
}

// ============ 测试 13：像人包一（时间感 / 约定落账与安静豁免 / 图片语境 / 真表情） ============
async function testHumanPack() {
  section(13, '像人包一：每轮时间头+间隔感知 / 约定（预期记忆）落账与安静时段豁免 / 图片语境引导 / [表情:N] 转 QQ 原生表情段');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const qqMod = await import('../../packages/dsh-plugin/src/qq.ts');
    // ---- 纯函数：时间头与间隔注记 ----
    const fri = new Date(2026, 10, 6, 7, 2); // 2026-11-06 是星期五
    check('时间头格式（日期 + 星期 + 时刻）', qqMod.timeHeader(fri, null) === '（现在是 2026-11-06 星期五 07:02）', qqMod.timeHeader(fri, null));
    check('间隔注记：无上轮 / 非法时间 → null', qqMod.gapNote(null, fri) === null && qqMod.gapNote('不是时间', fri) === null);
    check('间隔注记：<2 小时不提', qqMod.gapNote(new Date(2026, 10, 6, 6, 30).toISOString(), fri) === null);
    check('间隔注记：同日只说小时数', qqMod.gapNote(new Date(2026, 10, 6, 0, 2).toISOString(), fri) === '距上次聊天约 7 小时', String(qqMod.gapNote(new Date(2026, 10, 6, 0, 2).toISOString(), fri)));
    const on = qqMod.gapNote(new Date(2026, 10, 5, 21, 0).toISOString(), fri);
    check('间隔注记：隔夜点明「隔了一夜 + 第二天早上」', !!on && on.includes('约 10 小时') && on.includes('隔了一夜') && on.includes('第二天早上'), String(on));
    check('间隔注记：≥2 天说天数', qqMod.gapNote(new Date(2026, 10, 3, 7, 2).toISOString(), fri) === '距上次聊天已经 3 天了');
    check('时间头并入间隔注记（同一括号）', qqMod.timeHeader(fri, on) === `（现在是 2026-11-06 星期五 07:02，${on}）`);
    // ---- 纯函数：约定标记识别 ----
    check('约定标记：内容前缀「约定：」', qqMod.isAppointmentIntent({ text: '约定：早上七点叫醒爸爸起床' }) === true && qqMod.isAppointmentIntent({ text: '约定: 半小时后提醒喝水' }) === true);
    check('约定标记：category / appointment 旗标', qqMod.isAppointmentIntent({ text: '其他', category: 'appointment' }) === true && qqMod.isAppointmentIntent({ text: '其他', appointment: true }) === true);
    check('约定标记：普通意图不误认', qqMod.isAppointmentIntent({ text: '问问周末安排' }) === false && qqMod.isAppointmentIntent({ text: '有个约定要聊聊' }) === false && qqMod.isAppointmentIntent(null) === false);
    // ---- 纯函数：表情切分与出站形态 ----
    const segs = qqMod.parseFaceTokens('哼[表情:1]才不是[表情:14]啦');
    check('[表情:N] 切分（文-脸-文-脸-文）', segs.length === 5 && segs[0].text === '哼' && segs[1].type === 'face' && segs[1].id === '1' && segs[2].text === '才不是' && segs[3].id === '14' && segs[4].text === '啦', JSON.stringify(segs));
    check('无标记：单段文本', JSON.stringify(qqMod.parseFaceTokens('普通一句话')) === JSON.stringify([{ type: 'text', text: '普通一句话' }]));
    const obm = qqMod.buildOutboundMessage('哼[表情:1]', true);
    check('出站形态：有标记 → OneBot 段数组（face 段 id 为字符串）', Array.isArray(obm) && obm.length === 2 && obm[1].type === 'face' && obm[1].data.id === '1', JSON.stringify(obm));
    check('出站形态：无标记 / 开关关 → 纯文本字符串（旧路径）', qqMod.buildOutboundMessage('普通一句话', true) === '普通一句话' && qqMod.buildOutboundMessage('哼[表情:1]', false) === '哼[表情:1]');
    // ---- 图片语境引导 ----
    const steer = qqMod.imageSteeringPreamble({ hasGif: false, hasCaption: true });
    check('图片引导：语境优先（判用意 / 言外之意 / 不要复述）', steer.includes('言外之意') && steer.includes('不要复述') && steer.includes('为什么在这个时候发它'), steer.slice(0, 80));
    check('图片引导：表情包按情绪发言处理', steer.includes('表情包') && steer.includes('情绪表达'));
    check('图片引导：无描述题框架（不含布置描述任务的话）', !steer.includes('请描述') && !steer.includes('描述这张图片') && !steer.includes('详细描述'));
    const steerGif = qqMod.imageSteeringPreamble({ hasGif: true, hasCaption: false });
    check('图片引导：动图帧序行 + 图意分工行只在开图意时出现', steerGif.includes('按帧序看') && !steerGif.includes('备忘') && steer.includes('备忘'));
    // ---- 参数默认值 ----
    const defP = qqMod.clampQqParams({});
    check('参数默认：timeSenseEnabled / faceEnabled 均默认开', defP.timeSenseEnabled === true && defP.faceEnabled === true);
    // ---- 器官级脚手架（假传输 + 假宿主，回复文本可配） ----
    class FakeTransport {
      constructor() { this.calls = []; this.handler = null; }
      start(h) { this.handler = h; }
      async call(action, params) { this.calls.push({ action, params }); if (action === 'get_login_info') return { user_id: 909600557, nickname: '柴可猪斯基' }; return { message_id: 1 }; }
      isConnected() { return true; }
      botUin() { return '909600557'; }
      dispose() {}
      emit(ev) { if (this.handler) this.handler(ev); }
      sentTo(uin, action = 'send_private_msg') { return this.calls.filter((c) => c.action === action && String(c.params?.user_id) === String(uin)); }
    }
    const makeHost = (replyText) => {
      const listeners = {};
      const followups = [];
      const contexts = []; // 宿主 systemPrompt.context 注册捕获：人格/规则上下文走这条通道，不在 followup 正文里
      const agent = { session: { id: 'sess-human' }, followups,
        ctx: { systemPrompt: { context: (reg) => { contexts.push(reg); return () => {}; } }, tools: { register: () => () => {} } },
        followup: async (m) => { followups.push(m);
          const sess = { header: { id: 'sess-human' } };
          if (listeners['session/event']) {
            listeners['session/event'](sess, { type: 'assistant/message', data: { turn: 't1', step: 1, message: { role: 'assistant', content: [{ type: 'text', text: replyText }] }, stream: false, usage: {} } });
            listeners['session/event'](sess, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } });
          } } };
      const ctx = { on: (n, f) => { listeners[n] = f; }, logger: { info() {}, warn() {}, error() {} },
        get: (name) => (name === 'sessionController' ? { create: async () => ({ sessionId: 'sess-human' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
          : name === 'workspaceRegistry' ? { list: () => [], create: () => ({ id: 'ws-human' }) }
          : name === 'agents' ? { get: () => agent } : undefined) };
      const contextText = () => contexts.map((c) => String(typeof c?.text === 'function' ? c.text() : '')).join('\n');
      return { ctx, agent, followups, contexts, contextText };
    };
    const dm = (uin, text, name = '主人') => ({ post_type: 'message', message_type: 'private', user_id: Number(uin), self_id: 909600557, sender: { nickname: name }, message: [{ type: 'text', data: { text } }], time: 1762000000 });
    const fuText = (host) => { const fu = host.followups[host.followups.length - 1]; return fu ? String((fu.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')) : ''; };
    const baseCfg = { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 };
    // ---- 器官级：时间头进每轮 + 间隔随真实间隔生长 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost('哼，知道了，笨蛋。');
      let clock = new Date(2026, 10, 6, 7, 2).getTime();
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, nowFn: () => new Date(clock), config: { ...baseCfg } });
      ft.emit(dm('1914889390', '早上好暗号十三'));
      await sleep(250);
      check('首轮带时间头（无间隔注记）', fuText(host).includes('（现在是 2026-11-06 星期五 07:02）') && !fuText(host).includes('距上次聊天'), fuText(host).slice(0, 200));
      check('首轮上下文含约定落账规矩 + 表情词表 + 时间感说明', host.contextText().includes('add_prospective') && host.contextText().includes('约定：') && host.contextText().includes('[表情:') && host.contextText().includes('撇嘴') && host.contextText().includes('时间感'), host.contextText().slice(0, 160));
      clock = new Date(2026, 10, 6, 16, 2).getTime();
      ft.emit(dm('1914889390', '下午好暗号十四'));
      await sleep(250);
      check('同日 +9h：时间头带「距上次聊天约 9 小时」', fuText(host).includes('现在是 2026-11-06 星期五 16:02') && fuText(host).includes('距上次聊天约 9 小时'), fuText(host).slice(0, 160));
      clock = new Date(2026, 10, 7, 8, 0).getTime();
      ft.emit(dm('1914889390', '隔天暗号十五'));
      await sleep(250);
      check('隔天：时间头点明「隔了一夜，现在是第二天早上」', fuText(host).includes('隔了一夜') && fuText(host).includes('第二天早上'), fuText(host).slice(0, 160));
      const st = organ.status();
      check('status 暴露 human 块（timeSense / faces）', st.human?.timeSense === true && st.human?.faces === true, JSON.stringify(st.human));
      organ.dispose();
    }
    // ---- 器官级：faceEnabled 关 → 上下文不教标记 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost('好。');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, config: { ...baseCfg } });
      organ.params.set({ faceEnabled: false });
      ft.emit(dm('1914889390', '关表情暗号'));
      await sleep(250);
      check('faceEnabled 关：首轮上下文不出现 [表情: 词表（仍有约定规矩）', !host.contextText().includes('[表情:') && host.contextText().includes('add_prospective'), host.contextText().slice(0, 160));
      organ.dispose();
    }
    // ---- 器官级：约定经 core 预期记忆真机制到期 → 安静时段豁免真发 + 不重发 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      core.upsertPerson({ person_id: 'qq_1914889390', name: '爸爸', aliases: ['qq:1914889390'] });
      const appt = core.addProspective({ content: '约定：早上七点叫醒爸爸（自测暗号）', trigger: { type: 'time', spec: { at: new Date(2026, 10, 6, 7, 0).toISOString() } }, category: 'outbound', person_id: 'qq_1914889390' });
      check('前置：约定已登记为 core 预期记忆（armed / time 触发）', !!appt?.ok && !!appt.item?.pros_id && appt.item.status === 'armed', JSON.stringify(appt).slice(0, 140));
      const ft = new FakeTransport();
      const host = makeHost('爸爸，七点了，起床啦！');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft,
        nowFn: () => new Date(2026, 10, 6, 7, 2), config: { ...baseCfg, proactiveDryRun: false } });
      organ.params.set({ quietHoursEnabled: true, quietHoursStart: '00:00', quietHoursEnd: '23:59' });
      await organ.proactiveTick();
      check('安静时段内约定照常真发（豁免）', ft.sentTo('1914889390').length === 1, `sent=${ft.sentTo('1914889390').length}`);
      await organ.proactiveTick();
      check('约定不重发（firedPros 防重，driveTick 未跑也只敲一次）', ft.sentTo('1914889390').length === 1, `sent=${ft.sentTo('1914889390').length}`);
      const stFile = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('firedPros 已落盘 qq-state.json', !!appt.item?.pros_id && !!stFile.firedPros?.[appt.item.pros_id]);
      organ.dispose();
    }
    // ---- 器官级：安静时段内普通意图仍被压住（对照） ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      core.upsertPerson({ person_id: 'qq_1914889390', name: '爸爸', aliases: ['qq:1914889390'] });
      core.addLoop({ text: '普通事项跟进暗号', person_id: 'qq_1914889390' });
      const ft = new FakeTransport();
      const host = makeHost('在吗？');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft,
        nowFn: () => new Date(2026, 10, 6, 7, 2), config: { ...baseCfg, proactiveDryRun: false } });
      organ.params.set({ quietHoursEnabled: true, quietHoursStart: '00:00', quietHoursEnd: '23:59' });
      const tick = await organ.proactiveTick();
      check('安静时段内普通意图（环路）被压住', tick.skipped === 'quiet-hours' && ft.sentTo('1914889390').length === 0, `skipped=${tick.skipped}`);
      organ.dispose();
    }
    // ---- 器官级：注入意图混合（普通 + 约定同 tick）→ 只放约定 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost('到点啦！');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [{ uin: '1914889390', text: '普通主动暗号', reason: '自测' }, { uin: '1914889390', text: '约定：叫醒暗号', reason: '自测' }],
        nowFn: () => new Date(2026, 10, 6, 7, 2), config: { ...baseCfg, proactiveDryRun: false } });
      organ.params.set({ quietHoursEnabled: true, quietHoursStart: '00:00', quietHoursEnd: '23:59' });
      const tick = await organ.proactiveTick();
      check('混合意图同 tick：普通跳过、约定放行（fired=1）', tick.fired === 1 && ft.sentTo('1914889390').length === 1, `fired=${tick.fired}, sent=${ft.sentTo('1914889390').length}`);
      organ.dispose();
    }
    // ---- 器官级：真表情真发（段数组） + 关开关退纯文本 + 试运行草稿保留标记 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost('哼，才不是特意等你的[表情:1]');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, config: { ...baseCfg, dryRun: false } });
      ft.emit(dm('1914889390', '表情暗号一'));
      await sleep(250);
      const sent1 = ft.sentTo('1914889390').slice(-1)[0];
      const msg1 = sent1?.params?.message;
      check('真发： [表情:1] 转成 face 段（text + face 两段）', Array.isArray(msg1) && msg1.length === 2 && msg1[0].type === 'text' && msg1[0].data.text === '哼，才不是特意等你的' && msg1[1].type === 'face' && msg1[1].data.id === '1', JSON.stringify(msg1));
      organ.params.set({ faceEnabled: false });
      ft.emit(dm('1914889390', '表情暗号二'));
      await sleep(250);
      const msg2 = ft.sentTo('1914889390').slice(-1)[0]?.params?.message;
      check('faceEnabled 关：退回纯文本（标记原样）', typeof msg2 === 'string' && msg2.includes('[表情:1]'), JSON.stringify(msg2));
      organ.dispose();
      const dir2 = tmpData();
      const core2 = new MemoryCore({ dataDir: dir2, configPath: CONFIG });
      const ft2 = new FakeTransport();
      const host2 = makeHost('哼，才不是特意等你的[表情:1]');
      const organ2 = qqMod.startQqOrgan({ core: core2, ctx: host2.ctx, dataDir: dir2, log: () => {}, transport: ft2, config: { ...baseCfg, dryRun: true } });
      ft2.emit(dm('1914889390', '表情暗号三'));
      await sleep(250);
      check('试运行：草稿保留 [表情:1] 原文且不真发', organ2.status().dryRunDrafts.some((d) => String(d.draft).includes('[表情:1]')) && ft2.sentTo('1914889390').length === 0);
      organ2.dispose();
    }
  } catch (e) {
    check('像人包一测试异常', false, String((e && e.message) || e));
  }
}

// ============ 测试 14：听觉二期（声音事件标注 + 声纹记账） ============
async function testHearing2() {
  section(14, '听觉二期：声音事件决策（咳嗽→事件/说话+笑→色彩注记）/ 声纹画像与余弦台账（只记录）/ 旁路失败与关开关全降级');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const qqMod = await import('../../packages/dsh-plugin/src/qq.ts');
    const { decideVoiceEvent, cosineSimilarity, QqVoiceprintStore, clampQqParams } = qqMod;

    // ---- 纯判定：decideVoiceEvent（口径对齐 2026-11-06 spike 实测） ----
    const dCough = decideVoiceEvent([{ name: 'Throat clearing', prob: 0.60 }, { name: 'Speech', prob: 0.43 }, { name: 'Cough', prob: 0.21 }], '.');
    check('判定：咳嗽样本（清嗓 0.60 / Speech 0.43 / 幻听转写）→ 事件分支·清嗓子', dCough.kind === 'event' && dCough.label === '清嗓子的声音', JSON.stringify(dCough));
    const dCough2 = decideVoiceEvent([{ name: 'Cough', prob: 0.82 }, { name: 'Speech', prob: 0.91 }], '');
    check('判定：无转写 + 咳嗽 0.82（Speech 再高也算）→ 事件分支·咳嗽', dCough2.kind === 'event' && dCough2.label === '咳嗽声', JSON.stringify(dCough2));
    const dBlocked = decideVoiceEvent([{ name: 'Speech', prob: 0.9 }, { name: 'Cough', prob: 0.5 }], '我咳了两声，没事');
    check('判定：Speech 0.9 占主导 + 有转写 → 不进事件分支（plain）', dBlocked.kind === 'plain', JSON.stringify(dBlocked));
    const dWeak = decideVoiceEvent([{ name: 'Speech', prob: 0.2 }, { name: 'Cough', prob: 0.3 }], '');
    check('判定：事件概率 0.3 < 门槛 0.35 → plain', dWeak.kind === 'plain', JSON.stringify(dWeak));
    const dLaugh = decideVoiceEvent([{ name: 'Speech', prob: 0.99 }, { name: 'Laughter', prob: 0.55 }], '哈哈这个好好笑');
    check('判定：说话 + 笑声 0.55 → 色彩注记（说话时在笑）', dLaugh.kind === 'colored' && dLaugh.colorNote === '（说话时在笑）', JSON.stringify(dLaugh));
    const dCry = decideVoiceEvent([{ name: 'Speech', prob: 0.9 }, { name: 'Crying, sobbing', prob: 0.5 }], '我没事，就是有点难受');
    check('判定：说话 + 哭声 0.5 → 色彩注记（说话时带着哭腔）', dCry.kind === 'colored' && dCry.colorNote === '（说话时带着哭腔）', JSON.stringify(dCry));
    const dPlain = decideVoiceEvent([{ name: 'Speech', prob: 0.999 }], '走走走吃饭');
    check('判定：纯说话（Speech 0.999）→ plain 原样', dPlain.kind === 'plain', JSON.stringify(dPlain));
    check('判定：空事件表 / null → plain', decideVoiceEvent([], '你好').kind === 'plain' && decideVoiceEvent(null, '你好').kind === 'plain' && decideVoiceEvent(undefined, '').kind === 'plain');
    const dLaughOnly = decideVoiceEvent([{ name: 'Laughter', prob: 0.7 }, { name: 'Speech', prob: 0.2 }], '');
    check('判定：纯笑声无转写 → 事件分支·笑声', dLaughOnly.kind === 'event' && dLaughOnly.label === '笑声', JSON.stringify(dLaughOnly));

    // ---- 纯函数：余弦相似度 ----
    check('余弦：同向量 = 1 / 正交 = 0 / 零向量 = 0 / 维度不一 = 0',
      Math.abs(cosineSimilarity([1, 0], [1, 0]) - 1) < 1e-9 && cosineSimilarity([1, 0], [0, 1]) === 0
      && cosineSimilarity([0, 0], [1, 1]) === 0 && cosineSimilarity([1, 2], [1, 2, 3]) === 0
      && Math.abs(cosineSimilarity([3, 4], [4, 3]) - 0.96) < 1e-9);

    // ---- 声纹画像存储：运行均值 / 落盘 / 台账 / 跨实例恢复 ----
    {
      const dir = tmpData();
      const store = new QqVoiceprintStore(dir);
      check('声纹：新存储无画像', store.profile() === null && store.stats().enrolled === 0 && store.stats().lastCos === null);
      const embA = Array.from({ length: 192 }, (_, i) => ((i * 37) % 17 - 8) / 8);
      const embB = embA.map((x) => x * 0.5);
      store.enroll(embA);
      const p2 = store.enroll(embB);
      check('声纹 enroll：两次后 count=2 且均值 = (A+0.5A)/2 = 0.75A', p2.count === 2 && Math.abs(p2.mean[3] - embA[3] * 0.75) < 1e-12, `count=${p2.count}`);
      check('声纹画像落盘 owner.json', existsSync(join(dir, 'voiceprint', 'owner.json')) && JSON.parse(readFileSync(join(dir, 'voiceprint', 'owner.json'), 'utf8')).count === 2);
      store.logResult(0.217, 2.9);
      const logLines = readFileSync(join(dir, 'voiceprint', 'log.jsonl'), 'utf8').trim().split('\n').filter(Boolean);
      const logJ = JSON.parse(logLines[logLines.length - 1]);
      check('声纹台账 log.jsonl：cos/dur 落盘且 stats.lastCos 同步', logLines.length === 1 && logJ.cos === 0.217 && logJ.dur === 2.9 && store.stats().lastCos === 0.217, JSON.stringify(logJ));
      const store2 = new QqVoiceprintStore(dir);
      check('声纹跨实例恢复：画像 count=2、lastCos=0.217', store2.profile()?.count === 2 && store2.stats().lastCos === 0.217 && store2.stats().enrolled === 2);
      const p3 = store2.enroll(Array.from({ length: 64 }, () => 0.5));
      check('声纹维度变化（换模型）：画像重置为 count=1', p3.count === 1 && p3.mean.length === 64);
    }

    check('参数默认值：声音标注开 / 声纹记账开', clampQqParams({}).voiceEventTagEnabled === true && clampQqParams({}).voiceprintEnabled === true);

    // ---- 器官级：假侧车（tag/speaker 脚本经同一 execFile 缝注入，输出由场景变量控制） ----
    class FakeTransport {
      constructor() { this.calls = []; this.handler = null; this.recordPath = ''; this.recordCalls = []; }
      start(h) { this.handler = h; }
      async call(action, params) {
        this.calls.push({ action, params });
        if (action === 'get_record') { this.recordCalls.push(params); return { file: this.recordPath }; }
        if (action === 'get_login_info') return { user_id: 909600557, nickname: '柴可猪斯基' };
        return { message_id: 1 };
      }
      isConnected() { return true; }
      botUin() { return '909600557'; }
      dispose() {}
      emit(ev) { if (this.handler) this.handler(ev); }
    }
    const makeFakeHost = () => {
      const listeners = {};
      const followups = [];
      const agent = { session: { id: 'sess-hear2' }, followups,
        ctx: { systemPrompt: { context: () => () => {} }, tools: { register: () => () => {} } },
        followup: async (m) => { followups.push(m);
          const sess = { header: { id: 'sess-hear2' } };
          if (listeners['session/event']) {
            listeners['session/event'](sess, { type: 'assistant/message', data: { turn: 't1', step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '嗯，我听着呢。' }] }, stream: false, usage: {} } });
            listeners['session/event'](sess, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } });
          } } };
      const ctx = { on: (n, f) => { listeners[n] = f; }, logger: { info() {}, warn() {}, error() {} },
        get: (name) => (name === 'sessionController' ? { create: async () => ({ sessionId: 'sess-hear2' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
          : name === 'workspaceRegistry' ? { list: () => [], create: () => ({ id: 'ws-hear2' }) }
          : name === 'agents' ? { get: () => agent } : undefined) };
      return { ctx, agent, followups };
    };
    const voiceDm = (uin, file, name = '小明') => ({ post_type: 'message', message_type: 'private', user_id: Number(uin), self_id: 909600557, sender: { nickname: name }, message: [{ type: 'record', data: { file } }], time: 1762000000 });
    const fuText = (host) => { const fu = host.followups[host.followups.length - 1]; return fu ? String((fu.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')) : ''; };
    const mkWav = (payload) => { const p = Buffer.from(payload); const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + p.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(p.length, 40); return Buffer.concat([h, p]); };
    const stubDir = tmpData();
    const stubSilk = join(stubDir, 'decode-silk.cjs'); writeFileSync(stubSilk, '// stub\n');
    const stubTag = join(stubDir, 'tag-cli.cjs'); writeFileSync(stubTag, '// stub：execFile 全桩拦截，仅供存在性检查\n');
    const stubSpeaker = join(stubDir, 'speaker-cli.cjs'); writeFileSync(stubSpeaker, '// stub\n');
    const recDir = tmpData();
    const SPEECH_TEXT = '爸爸，今天我在学校画了一幅画，老师说很好看，务必记住，明天要带彩笔去学校';
    const FAKE_EMB = Array.from({ length: 192 }, (_, i) => ((i * 37) % 17 - 8) / 8);
    let tagMode = 'cough'; let whisperMode = 'halluc'; let tagRuns = 0; let speakerRuns = 0; let tagFail = false;
    const execStub = async (file, args) => {
      const a = (args || []).map(String).join(' ');
      if (a.includes('tag-cli')) {
        tagRuns++; if (tagFail) throw new Error('tag 模拟失败');
        if (tagMode === 'cough') return { stdout: JSON.stringify({ events: [{ name: 'Throat clearing', prob: 0.6 }, { name: 'Speech', prob: 0.43 }, { name: 'Cough', prob: 0.21 }] }), stderr: '' };
        if (tagMode === 'laugh') return { stdout: JSON.stringify({ events: [{ name: 'Speech', prob: 0.99 }, { name: 'Laughter', prob: 0.55 }] }), stderr: '' };
        return { stdout: JSON.stringify({ events: [{ name: 'Speech', prob: 0.999 }] }), stderr: '' };
      }
      if (a.includes('speaker-cli')) { speakerRuns++; return { stdout: JSON.stringify({ embedding: FAKE_EMB }), stderr: '' }; }
      if (String(file).includes('whisper')) return { stdout: whisperMode === 'halluc' ? ' Good. \n' : ` ${SPEECH_TEXT} \n`, stderr: '' };
      if (String(file).includes('ffmpeg')) { writeFileSync(args[args.length - 1], mkWav('ffmpeg-out')); return { stdout: '', stderr: '' }; }
      throw new Error(`未预期的子进程：${file} ${a}`);
    };
    const hearCfg = { whisperBin: 'stub-whisper-cli.exe', whisperModel: 'stub-ggml.bin', ffmpegBin: 'stub-ffmpeg.exe', silkDecodeScript: stubSilk, tagScript: stubTag, speakerScript: stubSpeaker };
    const baseCfg = { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000, ...hearCfg };
    const sendVoice = async (organ, ft, host, uin, payload, name) => {
      const p = join(recDir, `v_${payload.replace(/[^a-z0-9]/gi, '_')}.wav`); writeFileSync(p, mkWav(payload));
      ft.recordPath = p;
      ft.emit(voiceDm(uin, `${payload}.amr`, name));
      await sleep(700);
      return fuText(host);
    };

    // 主流程：咳嗽（事件）→ 带笑说话（色彩 + 首次 enroll）→ 两条普通说话（台账从第 3 条起）
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-whitelist.json'), JSON.stringify({ users: ['555000111'], groups: [] }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeFakeHost();
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, execFile: execStub, config: { ...baseCfg } });
      const epi = () => { try { return readdirSync(join(dir, 'episodic')).map((f) => readFileSync(join(dir, 'episodic', f), 'utf8')).join(''); } catch { return ''; } };

      tagMode = 'cough'; whisperMode = 'halluc';
      const t1 = await sendVoice(organ, ft, host, '1914889390', 'coughclip', '主人');
      const v1 = organ.status().voice;
      check('器官·咳嗽：正文变「（语音里是清嗓子的声音）」、幻听 Good. 不在场', t1.includes('（语音里是清嗓子的声音）') && !t1.includes('Good.'), t1.slice(0, 200));
      check('器官·咳嗽：tagged=1 / eventOnly=1、声纹零调用（事件不算说话）', v1.tagged === 1 && v1.eventOnly === 1 && speakerRuns === 0 && v1.voiceprint.enrolled === 0, JSON.stringify(v1));
      check('器官·咳嗽：入库正文是事件描述而非幻听（recentIngested 口径，短句可能被门控暂存）', String(organ.status().recentIngested[0]?.text || '').includes('（语音里是清嗓子的声音）') && !epi().includes('Good.'), String(organ.status().recentIngested[0]?.text || ''));

      tagMode = 'laugh'; whisperMode = 'speech';
      const t2 = await sendVoice(organ, ft, host, '1914889390', 'laughclip', '主人');
      const v2 = organ.status().voice;
      check('器官·带笑说话：转写保留 + 附「（说话时在笑）」', t2.includes(SPEECH_TEXT) && t2.includes('（说话时在笑）'), t2.slice(0, 200));
      check('器官·带笑说话：声纹首次 enroll（enrolled=1、尚无台账）', speakerRuns === 1 && v2.voiceprint.enrolled === 1 && v2.voiceprint.lastCos === null, JSON.stringify(v2.voiceprint));

      tagMode = 'plain';
      await sendVoice(organ, ft, host, '1914889390', 'speechone', '主人');
      const v3 = organ.status().voice;
      check('器官·第二条说话：enrolled=2、画像样本 <2 时不算相似度（lastCos 仍 null）', v3.voiceprint.enrolled === 2 && v3.voiceprint.lastCos === null, JSON.stringify(v3.voiceprint));
      const t4 = await sendVoice(organ, ft, host, '1914889390', 'speechtwo', '主人');
      const v4 = organ.status().voice;
      check('器官·第三条说话：台账落第一条（同向量 cos≈1）、enrolled=3、正文无注记', v4.voiceprint.enrolled === 3 && typeof v4.voiceprint.lastCos === 'number' && Math.abs(v4.voiceprint.lastCos - 1) < 0.001 && t4.includes(SPEECH_TEXT) && !t4.includes('（说话时在'), JSON.stringify(v4.voiceprint));
      const vpLog = readFileSync(join(dir, 'voiceprint', 'log.jsonl'), 'utf8').trim().split('\n').filter(Boolean);
      check('器官·声纹台账文件：恰 1 行且 cos≈1', vpLog.length === 1 && Math.abs(JSON.parse(vpLog[0]).cos - 1) < 0.001, vpLog[0] || '无');

      // 白名单朋友说话：标注照跑，声纹绝不 enroll（只收主人）
      const spkBefore = speakerRuns;
      await sendVoice(organ, ft, host, '555000111', 'friendspeech', '小明');
      const v5 = organ.status().voice;
      check('器官·朋友说话：tagged 照增、声纹零调用、画像不变', v5.tagged === 5 && speakerRuns === spkBefore && v5.voiceprint.enrolled === 3, `tagged=${v5.tagged} speakerRuns=${speakerRuns}`);

      // 标注子进程失败：整条旁路静默降级，转写原样进会话
      tagFail = true;
      const t6 = await sendVoice(organ, ft, host, '1914889390', 'speechthree', '主人');
      const v6 = organ.status().voice;
      check('器官·标注失败降级：转写原样、无事件无注记、tagged 不增', t6.includes(SPEECH_TEXT) && !t6.includes('（语音里是') && v6.tagged === 5 && v6.eventOnly === 1, `tagged=${v6.tagged}`);
      tagFail = false;
      organ.dispose();
    }

    // 关声音标注：咳嗽也按旧行为（幻听转写原样），tag 子进程零调用
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-params.json'), JSON.stringify({ voiceEventTagEnabled: false }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeFakeHost();
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, execFile: execStub, config: { ...baseCfg } });
      tagMode = 'cough'; whisperMode = 'halluc';
      const tagBefore = tagRuns;
      const t = await sendVoice(organ, ft, host, '1914889390', 'coughclip2', '主人');
      check('器官·标注关：tag 零调用、正文保留 [语音] Good.（旧行为）', tagRuns === tagBefore && t.includes('Good.') && !t.includes('（语音里是'), t.slice(0, 160));
      organ.dispose();
    }

    // 关声纹记账：speaker 子进程零调用、画像不建；标注不受影响
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-params.json'), JSON.stringify({ voiceprintEnabled: false }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeFakeHost();
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, execFile: execStub, config: { ...baseCfg } });
      tagMode = 'plain'; whisperMode = 'speech';
      const spkBefore = speakerRuns;
      await sendVoice(organ, ft, host, '1914889390', 'speechfour', '主人');
      const v = organ.status().voice;
      check('器官·声纹关：speaker 零调用、enrolled=0，标注照跑（tagged≥1）', speakerRuns === spkBefore && v.voiceprint.enrolled === 0 && v.tagged >= 1, JSON.stringify(v.voiceprint));
      organ.dispose();
    }

    // ===== 2026-11-06 真机回归：旁路必须经「生产调用路径」真 spawn =====
    // 事故复盘：上一轮全用 execFile 假替身，真机上宿主 execPath 是 Electron 本体，
    // 其 node 模式禁 External buffers，sherpa 旁路每次必挂却被 catch 吞成 null，
    // tagged 永远 0、无人看得见。本节三层防线，缺一不可：
    // ① resolveNodeBin 纯函数：宿主是 Electron exe 时绝不拿它跑脚本；
    // ② 存储层零注入（生产 defaultExecFile + 生产 node 解析）跑真 .cjs；
    // ③ 器官层混合 execFile：tag/speaker 委托给真 child_process，其余仍走替身，
    //    断言解析结果真的落进 status（tagged/eventOnly 增）。
    {
      const rCfg = qqMod.resolveNodeBin({ configured: 'X:\\node.exe', execPath: 'C:\\App\\App.exe', homeDir: 'C:\\Users\\u', platform: 'win32', exists: () => false });
      check('node 解析：显式配置最优先', rCfg.bin === 'X:\\node.exe' && rCfg.source === 'config', JSON.stringify(rCfg));
      const rHost = qqMod.resolveNodeBin({ execPath: 'C:\\node\\node.exe', homeDir: 'C:\\Users\\u', platform: 'win32', exists: () => true });
      check('node 解析：宿主 execPath 本就是 node → 直接用', rHost.source === 'host-node' && rHost.bin.endsWith('node.exe'), JSON.stringify(rHost));
      const rUser = qqMod.resolveNodeBin({ execPath: 'C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe', homeDir: 'C:\\Users\\19148', platform: 'win32', exists: (p) => p.includes('.local') });
      check('node 解析：宿主是 Electron exe → 改走用户目录真 node（事故根因防线）', rUser.source === 'user-node' && rUser.bin.includes('.local') && rUser.bin.endsWith('node.exe'), JSON.stringify(rUser));
      const rPath = qqMod.resolveNodeBin({ execPath: 'C:\\App\\App.exe', homeDir: 'C:\\Users\\u', platform: 'win32', exists: () => false });
      check('node 解析：都找不到 → PATH 的 node（仍不是宿主 exe）', rPath.bin === 'node' && rPath.source === 'path', JSON.stringify(rPath));
    }
    // 真脚本三件套（落盘的真 .cjs，不是字符串替身）
    const realDir = tmpData();
    const realTag = join(realDir, 'tag-real.cjs');
    writeFileSync(realTag, "process.stdout.write(JSON.stringify({ events: [{ name: 'Cough', prob: 0.82 }, { name: 'Speech', prob: 0.3 }] }) + '\\n');\n");
    const realSpk = join(realDir, 'speaker-real.cjs');
    writeFileSync(realSpk, "process.stdout.write(JSON.stringify({ embedding: Array.from({ length: 192 }, (_, i) => i / 192) }) + '\\n');\n");
    const badTag = join(realDir, 'tag-bad.cjs');
    writeFileSync(badTag, "console.error('fake native boom: External buffers are not allowed'); process.exit(1);\n");
    {
      // 存储层：不注入 execFile、不指定 nodeBin —— 与生产完全同一条调用路径
      const store = new qqMod.QqVoiceStore(realDir, () => {}, { whisperBin: 'w', whisperModel: 'm', ffmpegBin: 'f', silkScript: '', tagScript: realTag, speakerScript: realSpk });
      const wav = join(realDir, 'probe.wav');
      writeFileSync(wav, mkWav('real-spawn'));
      const evs = await store.tagEvents(wav);
      check('真 spawn·标注：真 node 子进程跑真 .cjs → 事件解析成功', Array.isArray(evs) && evs.length === 2 && evs[0].name === 'Cough' && Math.abs(evs[0].prob - 0.82) < 1e-9, JSON.stringify(evs));
      const emb = await store.speakerEmbedding(wav);
      check('真 spawn·声纹：真子进程 → 192 维向量', Array.isArray(emb) && emb.length === 192, emb ? `len=${emb.length}` : 'null');
      check('真 spawn·成功路径：lastSidecarError 为空', store.stats().lastSidecarError === null, JSON.stringify(store.stats().lastSidecarError));
      const store2 = new qqMod.QqVoiceStore(realDir, () => {}, { whisperBin: 'w', whisperModel: 'm', ffmpegBin: 'f', silkScript: '', tagScript: badTag, speakerScript: join(realDir, 'nope.cjs') });
      const evBad = await store2.tagEvents(wav);
      const e1 = store2.stats().lastSidecarError;
      check('真 spawn·脚本崩溃：仍返回 null（降级不变），但 lastSidecarError 记下 stderr', evBad === null && !!e1 && e1.sidecar === 'tag' && e1.error.includes('External buffers'), JSON.stringify(e1));
      const embMissing = await store2.speakerEmbedding(wav);
      const e2 = store2.stats().lastSidecarError;
      check('真 spawn·脚本缺失：返回 null 且 lastSidecarError 记 speaker/不存在', embMissing === null && !!e2 && e2.sidecar === 'speaker' && e2.error.includes('不存在'), JSON.stringify(e2));
    }
    {
      // 器官层：混合 execFile —— tag/speaker 的调用原样转真 child_process，其余走替身
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-whitelist.json'), JSON.stringify({ users: [], groups: [] }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeFakeHost();
      const realExec = (file, args, opts) => new Promise((resolve, reject) => {
        execFileCb(file, args, { timeout: (opts && opts.timeout) || 60000, maxBuffer: 16 * 1024 * 1024, windowsHide: true, encoding: 'utf8' },
          (err, stdout, stderr) => { if (err) { err.stderr = stderr; reject(err); } else resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }); });
      });
      const hybridExec = async (file, args) => {
        const a = (args || []).map(String).join(' ');
        if (a.includes('tag-real') || a.includes('speaker-real')) return realExec(file, args);
        return execStub(file, args);
      };
      tagMode = 'plain'; whisperMode = 'halluc';
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, execFile: hybridExec, config: { ...baseCfg, tagScript: realTag, speakerScript: realSpk } });
      const t = await sendVoice(organ, ft, host, '1914889390', 'realcough', '主人');
      const v = organ.status().voice;
      check('器官·真 spawn 回归：真 .cjs 旁路跑通 → tagged=1/eventOnly=1、正文事件化、无错误留痕',
        v.tagged === 1 && v.eventOnly === 1 && t.includes('（语音里是咳嗽声）') && v.lastSidecarError === null,
        JSON.stringify({ tagged: v.tagged, eventOnly: v.eventOnly, err: v.lastSidecarError }) + ' | ' + t.slice(0, 120));
      organ.dispose();
    }
  } catch (e) {
    check('听觉二期测试异常', false, String((e && e.message) || e));
  }
}

async function testOwnLife() {
  section(15, '有自己的生活：自由学习调度（开课判定/静默/诚实闸）/ 话题库与折入落账 / 自习会话捕获排除 / 计数跨实例持久');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const qqMod = await import('../../packages/dsh-plugin/src/qq.ts');
    const seed = JSON.parse(readFileSync(join(ROOT, 'packages/dsh-plugin/persona/qq-persona.seed.json'), 'utf8'));
    const now10 = new Date(2026, 10, 6, 10, 0); // 2026-11-06 星期五 10:00（非安静时段）
    const P = (over = {}) => qqMod.clampQqParams(over);
    const life0 = { day: '2026-11-06', count: 0, lastAt: null };
    // ---- 开课判定矩阵（纯函数） ----
    check('开课判定：全条件满足 → 开课（null）', qqMod.lifeSkipReason({ params: P(), now: now10, life: life0, hostAvailable: true }) === null);
    check('开课判定：总开关关 → life-disabled', qqMod.lifeSkipReason({ params: P({ lifeEnabled: false }), now: now10, life: life0, hostAvailable: true }) === 'life-disabled');
    check('开课判定：每日上限 0 → life-daily-cap', qqMod.lifeSkipReason({ params: P({ lifeSessionsPerDay: 0 }), now: now10, life: life0, hostAvailable: true }) === 'life-daily-cap');
    check('开课判定：今日已满 → life-daily-cap', qqMod.lifeSkipReason({ params: P(), now: now10, life: { day: '2026-11-06', count: 2, lastAt: null }, hostAvailable: true }) === 'life-daily-cap');
    check('开课判定：昨天的计数不占今天名额', qqMod.lifeSkipReason({ params: P(), now: now10, life: { day: '2026-11-05', count: 6, lastAt: null }, hostAvailable: true }) === null);
    check('开课判定：间隔未到（2h < 5h）→ life-gap', qqMod.lifeSkipReason({ params: P(), now: now10, life: { day: '2026-11-06', count: 1, lastAt: new Date(2026, 10, 6, 8, 0).toISOString() }, hostAvailable: true }) === 'life-gap');
    check('开课判定：间隔已过（6h ≥ 5h）→ 开课', qqMod.lifeSkipReason({ params: P(), now: now10, life: { day: '2026-11-06', count: 1, lastAt: new Date(2026, 10, 6, 4, 0).toISOString() }, hostAvailable: true }) === null);
    check('开课判定：安静时段（凌晨 3 点）→ life-quiet-hours', qqMod.lifeSkipReason({ params: P(), now: new Date(2026, 10, 6, 3, 0), life: life0, hostAvailable: true }) === 'life-quiet-hours');
    check('开课判定：宿主不可用 → life-host-unavailable', qqMod.lifeSkipReason({ params: P(), now: now10, life: life0, hostAvailable: false }) === 'life-host-unavailable');
    check('开课判定：判定次序（关 > 满 > 间隔 > 安静 > 宿主）', qqMod.lifeSkipReason({ params: P({ lifeEnabled: false }), now: new Date(2026, 10, 6, 3, 0), life: { day: '2026-11-06', count: 9, lastAt: new Date(2026, 10, 6, 2, 0).toISOString() }, hostAvailable: false }) === 'life-disabled');
    // ---- 参数默认与钳制 ----
    const defP = P();
    check('参数默认：lifeEnabled 开 / 每日 2 次 / 间隔 5 小时', defP.lifeEnabled === true && defP.lifeSessionsPerDay === 2 && defP.lifeMinGapHours === 5, JSON.stringify({ a: defP.lifeEnabled, b: defP.lifeSessionsPerDay, c: defP.lifeMinGapHours }));
    check('参数钳制：每日次数 99 → 6、-3 → 0', P({ lifeSessionsPerDay: 99 }).lifeSessionsPerDay === 6 && P({ lifeSessionsPerDay: -3 }).lifeSessionsPerDay === 0);
    // ---- 兴趣拼装（纯函数） ----
    const interests = qqMod.assembleInterests(seed, ['上次聊的深海鱼']);
    check('兴趣拼装：含新闻方向 + 爸爸相关（种子关系派生）', interests.some((s) => s.includes('新闻')) && interests.some((s) => s.includes('爸爸')), interests.join('；'));
    check('兴趣拼装：含上次话题、去重、上限 6', interests.includes('上次聊的深海鱼') && interests.length <= 6 && new Set(interests).size === interests.length, interests.join('；'));
    // ---- 自习指令拼装（纯函数）：三条铁规矩 + 记忆工具 + 话题行格式 ----
    const prompt = qqMod.buildStudyPrompt({ now: now10, interests });
    check('自习指令：开头带时间头', prompt.startsWith('（现在是 2026-11-06 星期五 10:00）'), prompt.slice(0, 40));
    check('自习指令：定位为自由学习时间（不是聊天、不用回复任何人）', prompt.includes('自由学习时间') && prompt.includes('不用回复任何人'));
    check('自习指令：只读铁规矩（不发帖/评论/点赞）', prompt.includes('只看不动手') && prompt.includes('发帖') && prompt.includes('点赞'));
    check('自习指令：诚实闸（学不到就直说、一条不许存、不许编新闻）', prompt.includes('一条记忆都不许存') && prompt.includes('不许编新闻'));
    check('自习指令：成果经记忆工具落库 + 注明出处 + 挑 1–3 件', prompt.includes('memory_write') && prompt.includes('注明出处') && prompt.includes('1–3'));
    check('自习指令：话题行格式写明 + 兴趣方向在内', prompt.includes('话题：一句话概括这个话题') && prompt.includes('和爸爸有关的事'), prompt.slice(0, 60));
    // ---- 话题行解析（纯函数） ----
    const parsed = qqMod.parseTopicLines(['今天看了新闻，挺有意思。', '话题：周末想去看海', '正文中提到话题：不该收', '话题:全角冒号也行', '话题：', '话题：周末想去看海', '  话题：带空格的话题  '].join('\n'));
    check('话题解析：多行收录 + 全角冒号 + 行首空格容忍', parsed.length === 3 && parsed[0] === '周末想去看海' && parsed[1] === '全角冒号也行' && parsed[2] === '带空格的话题', JSON.stringify(parsed));
    check('话题解析：行内提及不收、空话题不收、同文去重', !parsed.includes('不该收') && parsed.filter((t) => t === '周末想去看海').length === 1);
    check('话题解析：空回复 → 空数组', qqMod.parseTopicLines('') .length === 0 && qqMod.parseTopicLines(null).length === 0);
    // ---- 话题库（存储层）：上限/去重/持久/递出 ----
    {
      const dir = tmpData();
      const store = new qqMod.LifeTopicsStore(dir, () => {});
      for (let i = 1; i <= 12; i++) store.add(`话题${i}`);
      check('话题库：上限 10，满了丢最老的', store.pendingCount() === 10 && store.peekOldest()?.text === '话题3', `count=${store.pendingCount()} oldest=${store.peekOldest()?.text}`);
      check('话题库：同文去重（add 返回 false、不新增）', store.add('话题5') === false && store.pendingCount() === 10);
      const store2 = new qqMod.LifeTopicsStore(dir, () => {});
      check('话题库：落盘持久（新实例读回 10 条）', store2.pendingCount() === 10);
      const oldest = store2.peekOldest();
      check('话题库：markShared 挪去已聊（带新时刻）', store2.markShared(oldest) === true && store2.pendingCount() === 9 && store2.shared().length === 1 && store2.shared()[0].text === '话题3' && !!store2.shared()[0].ts);
      check('话题库：重复 markShared 同一条 → false', store2.markShared(oldest) === false && store2.shared().length === 1);
    }
    // ---- 折入判定（纯函数） ----
    const pend = [{ text: '最老的话题', ts: '2026-11-06T01:00:00.000Z' }, { text: '次老', ts: '2026-11-06T02:00:00.000Z' }];
    check('折入判定：无待聊 → null', qqMod.topicFoldDue({ pending: [], lastFoldAt: null, now: now10 }) === null);
    check('折入判定：从未折过 → 取最老一条', qqMod.topicFoldDue({ pending: pend, lastFoldAt: null, now: now10 })?.text === '最老的话题');
    check('折入判定：3 小时前刚折过（同日）→ 节流 null', qqMod.topicFoldDue({ pending: pend, lastFoldAt: new Date(2026, 10, 6, 7, 0).toISOString(), now: now10 }) === null);
    check('折入判定：7 小时前折过 → 可再折', qqMod.topicFoldDue({ pending: pend, lastFoldAt: new Date(2026, 10, 6, 3, 0).toISOString(), now: now10 })?.text === '最老的话题');
    check('折入判定：昨晚 23 点折过、今晨 1 点（跨天）→ 可折', qqMod.topicFoldDue({ pending: pend, lastFoldAt: new Date(2026, 10, 5, 23, 0).toISOString(), now: new Date(2026, 10, 6, 1, 0) })?.text === '最老的话题');
    // ---- 器官脚手架（与 13/14 组同款假传输 + 假宿主） ----
    class FakeTransport {
      constructor() { this.calls = []; this.handler = null; this.failSend = false; }
      start(h) { this.handler = h; }
      async call(action, params) { this.calls.push({ action, params }); if (this.failSend && String(action).startsWith('send_')) throw new Error('send boom'); if (action === 'get_login_info') return { user_id: 909600557, nickname: '柴可猪斯基' }; return { message_id: 1 }; }
      isConnected() { return true; }
      botUin() { return '909600557'; }
      dispose() {}
      emit(ev) { if (this.handler) this.handler(ev); }
    }
    const makeHost = (replyText) => {
      const listeners = {};
      const followups = [];
      const contexts = [];
      const agent = { session: { id: 'sess-life' }, followups,
        ctx: { systemPrompt: { context: (reg) => { contexts.push(reg); return () => {}; } }, tools: { register: () => () => {} } },
        followup: async (m) => { followups.push(m);
          const sess = { header: { id: 'sess-life' } };
          if (listeners['session/event']) {
            listeners['session/event'](sess, { type: 'assistant/message', data: { turn: 't1', step: 1, message: { role: 'assistant', content: [{ type: 'text', text: replyText }] }, stream: false, usage: {} } });
            listeners['session/event'](sess, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } });
          } } };
      const ctx = { on: (n, f) => { listeners[n] = f; }, logger: { info() {}, warn() {}, error() {} },
        get: (name) => (name === 'sessionController' ? { create: async () => ({ sessionId: 'sess-life' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
          : name === 'workspaceRegistry' ? { list: () => [], create: () => ({ id: 'ws-life' }) }
          : name === 'agents' ? { get: () => agent } : undefined) };
      return { ctx, agent, followups, contexts };
    };
    const dm = (uin, text, name = '主人') => ({ post_type: 'message', message_type: 'private', user_id: Number(uin), self_id: 909600557, sender: { nickname: name }, message: [{ type: 'text', data: { text } }], time: 1762000000 });
    const fuText = (host) => { const fu = host.followups[host.followups.length - 1]; return fu ? String((fu.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')) : ''; };
    const baseCfg = { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 };
    const studyReply = ['看了眼今天的新闻，最有意思的是一条讲深海鱼的，已经存进记忆了。', '话题：深海鱼的冷知识', '话题：周末想去水族馆'].join('\n');
    // ---- 器官级：一课全程（开课 → 话题入库 → 计数 → 间隔/上限 → 跨实例持久） ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost(studyReply);
      let clock = new Date(2026, 10, 6, 10, 0).getTime();
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, nowFn: () => new Date(clock), config: { ...baseCfg } });
      await organ.lifeTick();
      const st = organ.status();
      check('器官·一课：status.life 计数 1 + 待聊话题 2 + lastAt 有值', st.life?.todayCount === 1 && st.life?.pendingTopics === 2 && !!st.life?.lastAt && st.life?.enabled === true, JSON.stringify(st.life));
      check('器官·一课：注入走 life-study 会话（speaker.chat 标记）', host.followups.length === 1 && host.followups[0].source?.speaker?.chat === 'life-study', JSON.stringify(host.followups[0]?.source || {}));
      check('器官·一课：注入正文是自习指令（含诚实闸）', fuText(host).includes('自由学习时间') && fuText(host).includes('不许编新闻'), fuText(host).slice(0, 120));
      const stFile = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('器官·一课：自习会话 id 已登记 qq-state.json', typeof stFile.sessions?.['life-study'] === 'string' && stFile.sessions['life-study'].length > 0, JSON.stringify(stFile.sessions));
      const topicsFile = JSON.parse(readFileSync(join(dir, 'life-topics.json'), 'utf8'));
      check('器官·一课：话题库落盘两条（顺序即回复顺序）', topicsFile.pending?.length === 2 && topicsFile.pending[0].text === '深海鱼的冷知识' && topicsFile.pending[1].text === '周末想去水族馆', JSON.stringify(topicsFile.pending));
      const epiText = existsSync(join(dir, 'episodic')) ? readdirSync(join(dir, 'episodic')).map((f) => readFileSync(join(dir, 'episodic', f), 'utf8')).join('') : '';
      check('器官·一课：自习指令不进情节记忆（器官不代写、不入库）', !epiText.includes('自由学习时间'));
      check('器官·一课：recentIngested 无 life-study 条目', !JSON.stringify(st.recentIngested || []).includes('life-study'));
      check('器官·一课：isInternalSession 认自习会话、不认别的会话', organ.isInternalSession(stFile.sessions['life-study']) === true && organ.isInternalSession('sess-other-xyz') === false);
      await organ.lifeTick();
      const stFile2 = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('器官·节拍：紧接着第二拍被间隔压住（life-gap，计数不变）', stFile2.life?.lastTick?.skipped === 'life-gap' && organ.status().life.todayCount === 1, JSON.stringify(stFile2.life?.lastTick));
      clock = new Date(2026, 10, 6, 16, 0).getTime();
      await organ.lifeTick();
      check('器官·节拍：+6h 第二课开成（计数 2，同文话题不重复收）', organ.status().life.todayCount === 2 && organ.status().life.pendingTopics === 2);
      await organ.lifeTick();
      const stFile3 = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('器官·节拍：满 2 次后 life-daily-cap', stFile3.life?.lastTick?.skipped === 'life-daily-cap', JSON.stringify(stFile3.life?.lastTick));
      organ.dispose();
      const organ2 = qqMod.startQqOrgan({ core, ctx: makeHost(studyReply).ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(), nowFn: () => new Date(clock), config: { ...baseCfg } });
      const st2 = organ2.status();
      check('器官·持久：换实例后计数/话题/lastAt 都在', st2.life?.todayCount === 2 && st2.life?.pendingTopics === 2 && !!st2.life?.lastAt, JSON.stringify(st2.life));
      organ2.dispose();
    }
    // ---- 器官级：宿主不可用 → 只记 skipped，不抛、不计数 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const deadCtx = { on: () => {}, logger: { info() {}, warn() {}, error() {} }, get: () => undefined };
      const organ = qqMod.startQqOrgan({ core, ctx: deadCtx, dataDir: dir, log: () => {}, transport: new FakeTransport(), nowFn: () => new Date(2026, 10, 6, 10, 0), config: { ...baseCfg } });
      let threw = false;
      try { await organ.lifeTick(); } catch { threw = true; }
      const stFile = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('器官·降级：宿主不可用 → life-host-unavailable、不抛、计数 0', !threw && stFile.life?.lastTick?.skipped === 'life-host-unavailable' && organ.status().life.todayCount === 0, JSON.stringify(stFile.life?.lastTick));
      organ.dispose();
    }
    // ---- 器官级：lifeEnabled=false（参数文件预置）→ life-disabled，零注入 ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-params.json'), JSON.stringify({ lifeEnabled: false }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const host = makeHost(studyReply);
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(), nowFn: () => new Date(2026, 10, 6, 10, 0), config: { ...baseCfg } });
      await organ.lifeTick();
      const stFile = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('器官·关：life-disabled 且零 followup（行为与旧版一致）', stFile.life?.lastTick?.skipped === 'life-disabled' && host.followups.length === 0 && organ.status().life.enabled === false, JSON.stringify(stFile.life?.lastTick));
      organ.dispose();
    }
    // ---- 器官级：折入全程（主人私聊递最老话题 → 交付后转已聊；紧接着不再递） ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'life-topics.json'), JSON.stringify({ pending: [{ text: '周末想去看海边', ts: new Date().toISOString() }], shared: [] }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost('哼，知道了。');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, nowFn: () => new Date(2026, 10, 6, 10, 0), config: { ...baseCfg } });
      ft.emit(dm('1914889390', '在吗暗号十五'));
      await sleep(300);
      check('折入·主人：轮次正文带「（你最近想跟他聊聊：…）」', fuText(host).includes('（你最近想跟他聊聊：周末想去看海边）'), fuText(host).slice(0, 200));
      const tf1 = JSON.parse(readFileSync(join(dir, 'life-topics.json'), 'utf8'));
      check('折入·主人：交付后 pending 清空、shared 落一条', tf1.pending.length === 0 && tf1.shared.length === 1 && tf1.shared[0].text === '周末想去看海边', JSON.stringify(tf1));
      ft.emit(dm('1914889390', '还在吗暗号十六'));
      await sleep(300);
      check('折入·主人：紧接着的下一轮不再递话题', !fuText(host).includes('想跟他聊聊'), fuText(host).slice(0, 120));
      organ.dispose();
    }
    // ---- 器官级：交付失败 → 话题留待聊、不盖折入时刻 ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'life-topics.json'), JSON.stringify({ pending: [{ text: '没送出去的话题', ts: new Date().toISOString() }], shared: [] }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      ft.failSend = true;
      const host = makeHost('哼，知道了。');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, nowFn: () => new Date(2026, 10, 6, 10, 0), config: { ...baseCfg, dryRun: false } });
      ft.emit(dm('1914889390', '在吗暗号十七'));
      await sleep(300);
      check('折入·失败：轮次仍带话题行（递出尝试发生过）', fuText(host).includes('（你最近想跟他聊聊：没送出去的话题）'), fuText(host).slice(0, 160));
      const tf2 = JSON.parse(readFileSync(join(dir, 'life-topics.json'), 'utf8'));
      const stFile = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('折入·失败：话题仍在 pending、shared 为空、lastFoldAt 未盖章', tf2.pending.length === 1 && tf2.shared.length === 0 && !stFile.life?.lastFoldAt, JSON.stringify({ p: tf2.pending.length, s: tf2.shared.length, f: stFile.life?.lastFoldAt }));
      organ.dispose();
    }
    // ---- 器官级：好友私聊不递话题（话题只跟主人聊） ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'life-topics.json'), JSON.stringify({ pending: [{ text: '只跟爸爸聊的话题', ts: new Date().toISOString() }], shared: [] }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost('你好呀。');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, nowFn: () => new Date(2026, 10, 6, 10, 0), config: { ...baseCfg } });
      organ.whitelist.addUser('424242');
      ft.emit(dm('424242', '你好暗号十八', '小明'));
      await sleep(300);
      const tf3 = JSON.parse(readFileSync(join(dir, 'life-topics.json'), 'utf8'));
      check('折入·好友：轮次不带话题行、pending 不动', !fuText(host).includes('想跟他聊聊') && tf3.pending.length === 1, fuText(host).slice(0, 120));
      organ.dispose();
    }
    // ---- 插件级：自习会话被自动捕获排除（她的内部指令不是「谁说的话」） ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-state.json'), JSON.stringify({ sessions: { 'life-study': 'sess-study-15' } }));
      const plugin = await import('../../packages/dsh-plugin/src/yishu-memory.ts');
      const listeners = {};
      const mockCtx = {
        tools: { register: () => {} },
        systemPrompt: { provide: () => {} },
        logger: { info() {}, warn() {}, error() {} },
        on: (n, f) => { (listeners[n] = listeners[n] || []).push(f); },
        setTimeout: () => 0, setInterval: () => 0,
      };
      plugin.apply(mockCtx, { dataDir: dir, configPath: CONFIG });
      await sleep(800);
      const fire = (sid, seq, text) => { for (const f of listeners['session/event'] || []) f({ header: { id: sid } }, { type: 'user/message', seq, time: Date.now(), data: { content: [{ type: 'text', text }] } }); };
      fire('sess-study-15', 7001, '决定：自习内部指令不该落盘，务必记住这个结论');
      await sleep(300);
      fire('sess-normal-15', 7002, '决定：普通会话照常落盘验证，务必记住这个结论');
      await sleep(600);
      const epiText = existsSync(join(dir, 'episodic')) ? readdirSync(join(dir, 'episodic')).map((f) => readFileSync(join(dir, 'episodic', f), 'utf8')).join('') : '';
      check('插件·排除：自习会话的注入文本未落情节流', !epiText.includes('自习内部指令不该落盘'));
      check('插件·对照：普通会话照常落盘（排除不是一刀切）', epiText.includes('普通会话照常落盘验证'));
    }
  } catch (e) {
    check('有自己的生活测试异常', false, String((e && e.message) || e));
  }
}

// ============ 测试 16：像人包二（回复分条+打字节奏 / 追问习惯） ============
async function testHumanPack2() {
  section(16, '像人包二：回复按句意分条连发（拆分纯函数 + 节奏交付）/ 上下文教短句、换行分条与适时追问');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const qqMod = await import('../../packages/dsh-plugin/src/qq.ts');
    const S = qqMod.splitReplyChunks, L = qqMod.replyTextLen, D = qqMod.replyChunkDelayMs;
    // ---- 纯函数：拆分矩阵 ----
    check('短回复不拆（≤25 字原样）', JSON.stringify(S('哼，知道了')) === JSON.stringify(['哼，知道了']));
    const single = '今天的事情我都已经安排好了你就不用再操心了快去休息吧好吗。';
    check('单句长回复（29 字、无句界可切）原样单条', S(single).length === 1 && S(single)[0] === single);
    const nl = S('第一句说完了哦。\n第二句也说完了，继续补充一点内容让它稍微变长一些些吧。');
    check('换行优先：一行一条、内容逐字', nl.length === 2 && nl[0] === '第一句说完了哦。' && nl[1] === '第二句也说完了，继续补充一点内容让它稍微变长一些些吧。', JSON.stringify(nl));
    const sent = '爸爸你听我说，今天我在学校里遇到了特别好玩的事情。老师带我们去参观了海洋馆，我看到了超级大的鲨鱼！你猜怎么着，它还冲我张嘴了呢。';
    const sc = S(sent);
    check('句界拆分：多条、每条 ≤60 字、拼回逐字一致', sc.length === 2 && sc.every((c) => L(c) <= 60) && sc.join('') === sent, JSON.stringify(sc.map(L)));
    const faceStraddle = '没'.repeat(57) + '[表情:14]' + '有'.repeat(30); // 无句界，60 字硬切点正落在标记中间
    const fc = S(faceStraddle);
    check('[表情:N] 原子性：硬切退到标记起点、标记完整、无残片、拼回一致', fc.length === 2 && fc.some((c) => c.includes('[表情:14]')) && fc.every((c) => !c.includes('[表情') || c.includes('[表情:14]')) && fc.join('') === faceStraddle, JSON.stringify(fc.map(L)));
    const urlText = '我找到那个页面了，就是这个，你自己打开慢慢看吧先 https://example.com/some/very/long/path?query=abcdefgh 然后里面写的东西还挺有意思的。';
    const uc = S(urlText);
    check('URL 原子性：链接整段不拆、恰好出现在一条里', uc.filter((c) => c.includes('example.com')).length === 1 && uc.some((c) => c.includes('https://example.com/some/very/long/path?query=abcdefgh')), JSON.stringify(uc.map(L)));
    const codeText = '你把那个命令改一下就好了啊就是把路径换成本地的那个，然后运行的时候记得加上这个参数 `--config=prod.yaml` 再试试，应该就能跑起来了。';
    check('代码片段原子性：反引号内容整段保留', S(codeText).some((c) => c.includes('`--config=prod.yaml`')));
    const quoteText = '她当时站在门口特别认真地跟我说了一大段话我到现在都记得很清楚，她说「你要是再敢迟到一次你就死定了听见没有。」然后转身就走了，我站在原地愣了好半天才反应过来要追上去。';
    const qc = S(quoteText);
    check('引号完整：每条内 「 与 」 配平（不在 。与 」之间切）', qc.length >= 2 && qc.every((c) => (c.split('「').length - 1) === (c.split('」').length - 1)), JSON.stringify(qc));
    const hard = S('啊'.repeat(150));
    check('无句界长文硬切：60/60/30、拼回一致', hard.length === 3 && JSON.stringify(hard.map(L)) === JSON.stringify([60, 60, 30]) && hard.join('') === '啊'.repeat(150));
    const tailText = '这'.repeat(58) + '。' + '好的。'; // 同行尾巴「好的。」3 字：装条时被挤成孤儿尾
    check('同行尾条合并：孤儿小尾巴并回前条（单条发出）', S(tailText).length === 1 && S(tailText)[0] === tailText, JSON.stringify(S(tailText).map(L)));
    const xline = S('我想起来了，那件事就是上次你说的那个事情的后续发展情况呢。\n好的。');
    check('跨行尾条不合并：换行是她的分条意图（保留两条）', xline.length === 2 && xline[1] === '好的。', JSON.stringify(xline));
    const sixLines = ['第一条消息哦，凑够长度继续写', '第二条也来了，凑够长度继续写', '第三条跟上，凑够长度继续写', '第四条在这里，凑够长度继续写', '第五条继续说，凑够长度继续写', '第六条收尾啦，凑够长度继续写'].join('\n');
    const folded = S(sixLines);
    check('条数上限：6 行折成 4 条，溢出（第 5/6 行）带换行折进最后一条', folded.length === 4 && folded[3].includes('第五条继续说') && folded[3].includes('第六条收尾啦') && folded[3].includes('\n'), JSON.stringify(folded.map(L)));
    // ---- 纯函数：停顿模型 ----
    check('停顿模型：随下一条长度增长、下限 300ms、上限 1300ms', D('好') === 320 && D('好'.repeat(10)) === 500 && D('好'.repeat(50)) === 1300 && D('好'.repeat(500)) === 1300);
    check('停顿总延时有界：最多 3 顿 ≤ 4000ms', 3 * D('好'.repeat(500)) <= 4000, String(3 * D('好'.repeat(500))));
    check('参数默认：replyChunkingEnabled 默认开', qqMod.clampQqParams({}).replyChunkingEnabled === true);
    // ---- 器官级脚手架（假传输 + 假宿主 + 假睡眠记录停顿） ----
    class FakeTransport {
      constructor() { this.calls = []; this.handler = null; this.failAtSend = 0; this.sendAttempts = 0; }
      start(h) { this.handler = h; }
      async call(action, params) { this.calls.push({ action, params }); if (String(action).startsWith('send_')) { this.sendAttempts++; if (this.failAtSend && this.sendAttempts === this.failAtSend) throw new Error('send boom'); } if (action === 'get_login_info') return { user_id: 909600557, nickname: '柴可猪斯基' }; return { message_id: 1 }; }
      isConnected() { return true; }
      botUin() { return '909600557'; }
      dispose() {}
      emit(ev) { if (this.handler) this.handler(ev); }
      sentTo(uin) { return this.calls.filter((c) => c.action === 'send_private_msg' && String(c.params?.user_id) === String(uin)); }
    }
    const makeHost = (replyText) => {
      const listeners = {};
      const followups = [];
      const contexts = [];
      const agent = { session: { id: 'sess-pack2' }, followups,
        ctx: { systemPrompt: { context: (reg) => { contexts.push(reg); return () => {}; } }, tools: { register: () => () => {} } },
        followup: async (m) => { followups.push(m);
          const sess = { header: { id: 'sess-pack2' } };
          if (listeners['session/event']) {
            listeners['session/event'](sess, { type: 'assistant/message', data: { turn: 't1', step: 1, message: { role: 'assistant', content: [{ type: 'text', text: replyText }] }, stream: false, usage: {} } });
            listeners['session/event'](sess, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } });
          } } };
      const ctx = { on: (n, f) => { listeners[n] = f; }, logger: { info() {}, warn() {}, error() {} },
        get: (name) => (name === 'sessionController' ? { create: async () => ({ sessionId: 'sess-pack2' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
          : name === 'workspaceRegistry' ? { list: () => [], create: () => ({ id: 'ws-pack2' }) }
          : name === 'agents' ? { get: () => agent } : undefined) };
      const contextText = () => contexts.map((c) => String(typeof c?.text === 'function' ? c.text() : '')).join('\n');
      return { ctx, agent, followups, contextText };
    };
    const dm = (uin, text, name = '主人') => ({ post_type: 'message', message_type: 'private', user_id: Number(uin), self_id: 909600557, sender: { nickname: name }, message: [{ type: 'text', data: { text } }], time: 1762000000 });
    const baseCfg = { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 };
    const L1 = '爸爸我跟你说，今天发生了一件特别离谱的事情[表情:14]';
    const L2 = '你先别急。';
    const L3 = '我早上出门的时候发现楼下那只橘猫居然学会自己按电梯了，全楼的人都看傻了真的。';
    const pacedReply = `${L1}\n${L2}\n${L3}`;
    // ---- 器官级：真发分条 + 节奏（顺序 / 停顿条数与界 / 长条停顿更久 / 每条各自转表情） ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost(pacedReply);
      const sleeps = [];
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, sleepFn: async (ms) => { sleeps.push(ms); }, config: { ...baseCfg, dryRun: false } });
      ft.emit(dm('1914889390', '分条暗号一'));
      await sleep(400);
      const sent = ft.sentTo('1914889390');
      check('真发分条：3 行拆成 3 次发送', sent.length === 3, `sent=${sent.length}`);
      const m1 = sent[0]?.params?.message, m2 = sent[1]?.params?.message, m3 = sent[2]?.params?.message;
      check('顺序与内容：第 1 条带 face 段（逐条转表情）、第 2/3 条纯文本逐字', Array.isArray(m1) && m1[0]?.data?.text === '爸爸我跟你说，今天发生了一件特别离谱的事情' && m1[1]?.type === 'face' && m1[1]?.data?.id === '14' && m2 === L2 && m3 === L3, JSON.stringify([m1, m2, m3]).slice(0, 200));
      check('节奏：停顿次数 = 条数 - 1，每顿在 [300,1300] 内、总和 ≤4000', sleeps.length === 2 && sleeps.every((s) => s >= 300 && s <= 1300) && sleeps.reduce((a, b) => a + b, 0) <= 4000, JSON.stringify(sleeps));
      check('节奏：下一条越长停顿越久（短条 400ms < 长条）', sleeps[0] === D(L2) && sleeps[1] === D(L3) && sleeps[1] > sleeps[0], JSON.stringify(sleeps));
      check('status 暴露 human.chunking = true', organ.status().human?.chunking === true, JSON.stringify(organ.status().human));
      organ.dispose();
    }
    // ---- 器官级：连发中途失败 → 立刻停、不重试风暴 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      ft.failAtSend = 2;
      const host = makeHost(pacedReply);
      const sleeps = [];
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, sleepFn: async (ms) => { sleeps.push(ms); }, config: { ...baseCfg, dryRun: false } });
      ft.emit(dm('1914889390', '分条暗号二'));
      await sleep(400);
      check('中途失败：第 2 条抛错后停发（尝试恰好 2 次，无第 3 条）', ft.sendAttempts === 2 && ft.sentTo('1914889390').length === 2, `attempts=${ft.sendAttempts}`);
      await sleep(300);
      check('中途失败：无重试风暴（等待后尝试次数不变）', ft.sendAttempts === 2, `attempts=${ft.sendAttempts}`);
      organ.dispose();
    }
    // ---- 器官级：试运行仍是单条草稿（全文、不发送、不停顿） ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost(pacedReply);
      const sleeps = [];
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, sleepFn: async (ms) => { sleeps.push(ms); }, config: { ...baseCfg, dryRun: true } });
      ft.emit(dm('1914889390', '分条暗号三'));
      await sleep(400);
      const drafts = organ.status().dryRunDrafts.filter((d) => d.chat === 'private:1914889390');
      check('试运行：长回复只落一条草稿、全文不拆、零发送零停顿', drafts.length === 1 && drafts[0].draft === pacedReply && ft.sentTo('1914889390').length === 0 && sleeps.length === 0, JSON.stringify(drafts.map((d) => d.draft)).slice(0, 120));
      organ.dispose();
    }
    // ---- 器官级：分条关 → 旧路径逐字一致（单次发送、整段过表情转换） ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost(pacedReply);
      const sleeps = [];
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, sleepFn: async (ms) => { sleeps.push(ms); }, config: { ...baseCfg, dryRun: false } });
      organ.params.set({ replyChunkingEnabled: false });
      ft.emit(dm('1914889390', '分条暗号四'));
      await sleep(400);
      const sent = ft.sentTo('1914889390');
      const expect = qqMod.buildOutboundMessage(pacedReply, true);
      check('分条关：恰好一次发送、内容与旧路径 buildOutboundMessage(全文) 深度一致、零停顿', sent.length === 1 && JSON.stringify(sent[0]?.params?.message) === JSON.stringify(expect) && sleeps.length === 0, JSON.stringify(sent[0]?.params?.message).slice(0, 160));
      check('分条关：status human.chunking = false', organ.status().human?.chunking === false);
      organ.dispose();
    }
    // ---- 器官级：主动发送同样过分条口（约定/主动与回复同一交付路径） ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost(pacedReply);
      const sleeps = [];
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, sleepFn: async (ms) => { sleeps.push(ms); },
        intentProvider: () => [{ uin: '1914889390', text: '想跟爸爸说说今天的事', reason: '自测' }],
        nowFn: () => new Date(2026, 10, 6, 10, 0), config: { ...baseCfg, proactiveDryRun: false } });
      const tick = await organ.proactiveTick();
      await sleep(200);
      check('主动分条：tick 放行且长开场白拆成 3 条发出', tick.fired === 1 && ft.sentTo('1914889390').length === 3 && sleeps.length === 2, `fired=${tick.fired} sent=${ft.sentTo('1914889390').length}`);
      organ.dispose();
    }
    // ---- 上下文：短句 + 换行分条 + 追问规矩（分条关时不提气泡、追问仍在） ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost('哼，知道了。');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, config: { ...baseCfg } });
      ft.emit(dm('1914889390', '上下文暗号一'));
      await sleep(300);
      const ct = host.contextText();
      check('上下文·节奏：短句要求（一到三句、别写小作文）', ct.includes('一到三句短话') && ct.includes('别写小作文'), ct.slice(0, 120));
      check('上下文·分条：换行 = 另起一条（与发送口拆分对齐）', ct.includes('换行就是另起一条') && ct.includes('拆成几条消息连着发'));
      check('上下文·追问：在场且带她的例子（…哼，那你吃了吗 / 后来呢后来呢）', ct.includes('追问') && ct.includes('那你吃了吗') && ct.includes('后来呢后来呢'));
      check('上下文·追问规矩：不是每次都问、防审讯、一轮最多一个、绝不连问两句', ct.includes('不是每次都问') && ct.includes('审讯') && ct.includes('最多问一个问题') && ct.includes('绝不连着问两句'));
      check('上下文·追问禁区：正经事不追问、已知的别装不知道', ct.includes('正经事') && ct.includes('别再装不知道'));
      check('上下文·无矛盾：与既有块共存（时间感/约定落账/表情词表都在）', ct.includes('时间感') && ct.includes('add_prospective') && ct.includes('[表情:'));
      organ.dispose();
      const dir2 = tmpData();
      const core2 = new MemoryCore({ dataDir: dir2, configPath: CONFIG });
      const ft2 = new FakeTransport();
      const host2 = makeHost('好。');
      const organ2 = qqMod.startQqOrgan({ core: core2, ctx: host2.ctx, dataDir: dir2, log: () => {}, transport: ft2, config: { ...baseCfg } });
      organ2.params.set({ replyChunkingEnabled: false });
      ft2.emit(dm('1914889390', '上下文暗号二'));
      await sleep(300);
      const ct2 = host2.contextText();
      check('上下文·分条关：不提「另起一条」气泡说法，短句与追问仍在', !ct2.includes('另起一条') && ct2.includes('一到三句短话') && ct2.includes('追问'), ct2.slice(0, 120));
      organ2.dispose();
    }
  } catch (e) {
    check('像人包二测试异常', false, String((e && e.message) || e));
  }
}

// ============ 测试 17：发说说（空间表达器官：随机兴致 + 新鲜素材加权 / 护栏只是上限与地板 / 试运行草稿 / 真发落账 / 诚实闸 / 内部会话排除） ============
async function testQzone() {
  section(17, '发说说：空间表达器官（随机兴致节拍+新鲜素材×3/护栏只是上限与地板/试运行草稿不占名额/真发 send_qzone_msg 好友可见+记忆落账/跳过诚实闸/网关失败不风暴/内部会话排除）');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const qqMod = await import('../../packages/dsh-plugin/src/qq.ts');
    const now10 = new Date(2026, 10, 6, 10, 0); // 2026-11-06 星期五 10:00（非安静时段）
    const P = (over = {}) => qqMod.clampQqParams(over);
    const qz0 = { day: '2026-11-06', count: 0, lastAt: null, lastAttemptAt: null };
    // ---- 护栏判定矩阵（纯函数）：护栏只是天花板与地板，放行 ≠ 要发 ----
    check('护栏判定：全部放行 → null（放行只是能掷骰；试运行开着也不是拦下理由）', qqMod.qzoneGuardrailReason({ params: P(), now: now10, qzone: qz0, hostAvailable: true }) === null && P().qzoneDryRun === true);
    check('护栏判定：总开关关 → qzone-disabled', qqMod.qzoneGuardrailReason({ params: P({ qzoneEnabled: false }), now: now10, qzone: qz0, hostAvailable: true }) === 'qzone-disabled');
    check('护栏判定：今日已满（默认上限 1）→ qzone-daily-cap', qqMod.qzoneGuardrailReason({ params: P(), now: now10, qzone: { ...qz0, count: 1 }, hostAvailable: true }) === 'qzone-daily-cap');
    check('护栏判定：昨天的计数不占今天名额（跨天按 0 算）', qqMod.qzoneGuardrailReason({ params: P(), now: now10, qzone: { day: '2026-11-05', count: 5, lastAt: null, lastAttemptAt: null }, hostAvailable: true }) === null);
    check('护栏判定：2h 前刚发过（间隔地板 12h）→ qzone-interval', qqMod.qzoneGuardrailReason({ params: P(), now: now10, qzone: { ...qz0, count: 0, lastAt: new Date(2026, 10, 6, 8, 0).toISOString() }, hostAvailable: true }) === 'qzone-interval');
    check('护栏判定：2h 前刚产出过草稿（lastAttemptAt 盖章）→ 同样 qzone-interval', qqMod.qzoneGuardrailReason({ params: P(), now: now10, qzone: { ...qz0, lastAttemptAt: new Date(2026, 10, 6, 8, 0).toISOString() }, hostAvailable: true }) === 'qzone-interval');
    check('护栏判定：13h 前发过 → 地板已过、放行', qqMod.qzoneGuardrailReason({ params: P({ qzonePostsPerDay: 3 }), now: now10, qzone: { ...qz0, count: 1, lastAt: new Date(2026, 10, 5, 21, 0).toISOString() }, hostAvailable: true }) === null);
    check('护栏判定：安静时段（凌晨 3 点）→ qzone-quiet-hours（绝对，连骰都不掷）', qqMod.qzoneGuardrailReason({ params: P(), now: new Date(2026, 10, 6, 3, 0), qzone: qz0, hostAvailable: true }) === 'qzone-quiet-hours');
    check('护栏判定：宿主不可用 → qzone-host-unavailable', qqMod.qzoneGuardrailReason({ params: P(), now: now10, qzone: qz0, hostAvailable: false }) === 'qzone-host-unavailable');
    check('护栏判定：判定次序（关 > 满 > 间隔 > 安静 > 宿主）', qqMod.qzoneGuardrailReason({ params: P({ qzoneEnabled: false }), now: new Date(2026, 10, 6, 3, 0), qzone: { ...qz0, count: 9 }, hostAvailable: false }) === 'qzone-disabled'
      && qqMod.qzoneGuardrailReason({ params: P(), now: new Date(2026, 10, 6, 3, 0), qzone: { ...qz0, count: 9 }, hostAvailable: false }) === 'qzone-daily-cap');
    // ---- 兴致概率：参数默认/小数钳制 + 有效概率 + 新鲜素材（纯函数） ----
    const defP = P();
    check('参数默认：qzoneEnabled 开 / qzoneDryRun 开（先攒草稿复核）', defP.qzoneEnabled === true && defP.qzoneDryRun === true);
    check('参数默认：兴致概率 0.06（小数不被整数钳制吃掉）', defP.qzoneChancePerTick === 0.06, String(defP.qzoneChancePerTick));
    check('参数钳制：概率 7 → 1、-1 → 0、0.075 原样保留', P({ qzoneChancePerTick: 7 }).qzoneChancePerTick === 1 && P({ qzoneChancePerTick: -1 }).qzoneChancePerTick === 0 && P({ qzoneChancePerTick: 0.075 }).qzoneChancePerTick === 0.075);
    check('参数钳制：每日上限 99 → 5（硬顶）、间隔 -1 → 0', P({ qzonePostsPerDay: 99 }).qzonePostsPerDay === 5 && P({ qzoneMinIntervalHours: -1 }).qzoneMinIntervalHours === 0);
    check('有效概率：无素材 = 基础 0.06；有素材 ×3 ≈ 0.18', Math.abs(qqMod.qzoneEffectiveChance({ params: P(), boosted: false }) - 0.06) < 1e-9 && Math.abs(qqMod.qzoneEffectiveChance({ params: P(), boosted: true }) - 0.18) < 1e-9);
    check('有效概率：0.5 ×3 钳到 1；基础 0 时加权仍是 0', qqMod.qzoneEffectiveChance({ params: P({ qzoneChancePerTick: 0.5 }), boosted: true }) === 1 && qqMod.qzoneEffectiveChance({ params: P({ qzoneChancePerTick: 0 }), boosted: true }) === 0);
    const lifeToday = { day: '2026-11-06', count: 1, lastAt: null };
    check('新鲜素材：今天上过自习 → true；昨天的不算', qqMod.qzoneHasFreshMaterial({ life: lifeToday, pendingTopics: 0, now: now10 }) === true && qqMod.qzoneHasFreshMaterial({ life: { day: '2026-11-05', count: 2, lastAt: null }, pendingTopics: 0, now: now10 }) === false);
    check('新鲜素材：攒着待聊话题 → true；两样都没有 → false', qqMod.qzoneHasFreshMaterial({ life: { day: '2026-11-06', count: 0, lastAt: null }, pendingTopics: 2, now: now10 }) === true && qqMod.qzoneHasFreshMaterial({ life: { day: '2026-11-06', count: 0, lastAt: null }, pendingTopics: 0, now: now10 }) === false);
    const defOf = (k) => qqMod.QQ_PARAM_DEFS.find((d) => d.key === k);
    check('参数定义：说说五项不再挂「待器官上线」（器官已上线、默认试运行）', ['qzonePostsPerDay', 'qzoneMinIntervalHours', 'qzoneEnabled', 'qzoneDryRun', 'qzoneChancePerTick'].every((k) => defOf(k) && defOf(k).pending !== true));
    check('参数定义：换头像仍挂 pending（动作确未上线，没被误摘）', defOf('avatarChangeIntervalDays')?.pending === true);
    // ---- 写作指令拼装（纯函数）：素材 + 两道闸 + 形态规矩 ----
    const prompt = qqMod.buildQzonePrompt({ now: now10, moodLine: '心情：明朗', topics: ['深海鱼的冷知识', '周末想去水族馆'] });
    check('写作指令：开头带时间头 + 定位为空间说说时间', prompt.startsWith('（现在是 2026-11-06 星期五 10:00）') && prompt.includes('空间说说时间'), prompt.slice(0, 60));
    check('写作指令：素材在内（今日话题 + 心情行）', prompt.includes('深海鱼的冷知识') && prompt.includes('心情：明朗'));
    check('写作指令：隐私铁规矩（姓名/QQ 号/行程/健康/原话全禁、不确定就当私事）', prompt.includes('QQ 号') && prompt.includes('行程') && prompt.includes('身体状况') && prompt.includes('原话') && prompt.includes('就当它算'));
    check('写作指令：诚实闸（没东西就只回「跳过」、硬凑才丢人）', prompt.includes('只回复「跳过」两个字') && prompt.includes('硬凑'));
    check('写作指令：形态规矩（80 字以内、不堆标签、不 @、只输出正文）', prompt.includes('80 字以内') && prompt.includes('不堆话题标签') && prompt.includes('不 @ 任何人') && prompt.includes('只输出说说正文'));
    // ---- 成品解析（纯函数） ----
    check('成品解析：「跳过」→ null（诚实闸）', qqMod.parseQzoneDraft('跳过') === null);
    check('成品解析：「跳过。」带尾标点 → null', qqMod.parseQzoneDraft('跳过。') === null);
    check('成品解析：首行跳过、后面还有话 → 仍算跳过（null）', qqMod.parseQzoneDraft('  跳过\n其实想想还是算了') === null);
    check('成品解析：空回复/纯空白 → null', qqMod.parseQzoneDraft('') === null && qqMod.parseQzoneDraft('   \n ') === null && qqMod.parseQzoneDraft(null) === null);
    check('成品解析：正常正文原样通过（去首尾空白）', qqMod.parseQzoneDraft('  今天看到晚霞了，心情好好  ') === '今天看到晚霞了，心情好好');
    check('成品解析：正文里出现「跳过」二字不误伤', qqMod.parseQzoneDraft('今天跳过午饭直接去看展了') === '今天跳过午饭直接去看展了');
    check('成品解析：超长正文硬顶截断（1000 字）', (qqMod.parseQzoneDraft('长'.repeat(1500)) || '').length === qqMod.QZONE_CONTENT_CAP);
    // ---- 器官脚手架（与 15 组同款假传输 + 假宿主，会话 id 换 qzone 专用；兴致骰走 rngFn 缝） ----
    class FakeTransport {
      constructor() { this.calls = []; this.handler = null; this.failQzone = false; }
      start(h) { this.handler = h; }
      async call(action, params) { this.calls.push({ action, params }); if (action === 'send_qzone_msg' && this.failQzone) throw new Error('qzone boom'); if (action === 'send_qzone_msg') return { tid: 'tid-abc-123', time: 1762000000 }; if (action === 'get_login_info') return { user_id: 909600557, nickname: '柴可猪斯基' }; return { message_id: 1 }; }
      isConnected() { return true; }
      botUin() { return '909600557'; }
      dispose() {}
      emit(ev) { if (this.handler) this.handler(ev); }
    }
    const qzoneCalls = (ft) => ft.calls.filter((c) => c.action === 'send_qzone_msg');
    const makeHost = (replyText) => {
      const listeners = {};
      const followups = [];
      const agent = { session: { id: 'sess-qzone' }, followups,
        ctx: { systemPrompt: { context: () => () => {} }, tools: { register: () => () => {} } },
        followup: async (m) => { followups.push(m);
          const sess = { header: { id: 'sess-qzone' } };
          if (listeners['session/event']) {
            listeners['session/event'](sess, { type: 'assistant/message', data: { turn: 't1', step: 1, message: { role: 'assistant', content: [{ type: 'text', text: replyText }] }, stream: false, usage: {} } });
            listeners['session/event'](sess, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } });
          } } };
      const ctx = { on: (n, f) => { listeners[n] = f; }, logger: { info() {}, warn() {}, error() {} },
        get: (name) => (name === 'sessionController' ? { create: async () => ({ sessionId: 'sess-qzone' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
          : name === 'workspaceRegistry' ? { list: () => [], create: () => ({ id: 'ws-qzone' }) }
          : name === 'agents' ? { get: () => agent } : undefined) };
      return { ctx, agent, followups };
    };
    const fuText = (host) => { const fu = host.followups[host.followups.length - 1]; return fu ? String((fu.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')) : ''; };
    const baseCfg = { ownerUin: '1914889390', dryRun: true, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 };
    const readState = (dir) => JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
    const epiAll = (dir) => existsSync(join(dir, 'episodic')) ? readdirSync(join(dir, 'episodic')).map((f) => readFileSync(join(dir, 'episodic', f), 'utf8')).join('') : '';
    const winRng = () => 0; // 掷骰必中（0 < 任何正概率）
    // ---- 器官级·没掷中：连着三拍都不开写、不盖章（兴致是一阵一阵的） ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost('不该被写出来的话');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, rngFn: () => 0.99, nowFn: () => now10, config: { ...baseCfg } });
      await organ.qzoneTick(); await organ.qzoneTick(); await organ.qzoneTick();
      const st = organ.status();
      const stF = readState(dir);
      check('器官·没掷中：三拍零注入、零调用、记 qzone-no-roll', host.followups.length === 0 && qzoneCalls(ft).length === 0 && stF.qzone?.lastTick?.skipped === 'qzone-no-roll', JSON.stringify(stF.qzone?.lastTick));
      check('器官·没掷中：不盖产出章（lastAttemptAt 仍空）、计数 0', !stF.qzone?.lastAttemptAt && st.qzone?.todayCount === 0);
      check('器官·没掷中：status 暴露概率与加权态（0.06 / 未加权）', st.qzone?.chance === 0.06 && st.qzone?.boosted === false, JSON.stringify({ chance: st.qzone?.chance, boosted: st.qzone?.boosted }));
      organ.dispose();
    }
    // ---- 器官级·新鲜素材加权：0.10 的骰子，无素材掷不中、有素材（待聊话题）掷中 ----
    {
      const dirCtl = tmpData();
      const coreCtl = new MemoryCore({ dataDir: dirCtl, configPath: CONFIG });
      const hostCtl = makeHost('对照组的话');
      const organCtl = qqMod.startQqOrgan({ core: coreCtl, ctx: hostCtl.ctx, dataDir: dirCtl, log: () => {}, transport: new FakeTransport(), rngFn: () => 0.10, nowFn: () => now10, config: { ...baseCfg } });
      await organCtl.qzoneTick();
      check('器官·加权对照：无素材时 0.10 > 0.06 → qzone-no-roll、不开写', readState(dirCtl).qzone?.lastTick?.skipped === 'qzone-no-roll' && hostCtl.followups.length === 0);
      organCtl.dispose();
      const dir = tmpData();
      writeFileSync(join(dir, 'life-topics.json'), JSON.stringify({ pending: [{ text: '深海鱼的冷知识', ts: '2026-11-06T01:00:00.000Z' }], shared: [] }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const host = makeHost('刚学完深海鱼，忍不住想说一句。');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(), rngFn: () => 0.10, nowFn: () => now10, config: { ...baseCfg } });
      await organ.qzoneTick();
      const st = organ.status();
      check('器官·加权：有待聊话题 → boosted、有效概率 ≈0.18、0.10 掷中开写出草稿', st.qzone?.boosted === true && Math.abs((st.qzone?.chance || 0) - 0.18) < 1e-9 && host.followups.length === 1 && st.qzone?.lastDraft === '刚学完深海鱼，忍不住想说一句。', JSON.stringify({ chance: st.qzone?.chance, boosted: st.qzone?.boosted, draft: st.qzone?.lastDraft }));
      organ.dispose();
    }
    // ---- 器官级·护栏先于掷骰：满额时骰子根本不掷（计数 rng 零调用） ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-params.json'), JSON.stringify({ qzoneDryRun: false }));
      writeFileSync(join(dir, 'qq-state.json'), JSON.stringify({ qzone: { day: '2026-11-06', count: 1, lastAt: '2026-11-06T01:00:00.000Z', lastTid: 'tid-x' } }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      let rngCalls = 0;
      const host = makeHost('满额的话');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(), rngFn: () => { rngCalls += 1; return 0; }, nowFn: () => now10, config: { ...baseCfg } });
      await organ.qzoneTick();
      check('器官·护栏优先：满额 → qzone-daily-cap 且 rng 零调用（连骰都不掷）', readState(dir).qzone?.lastTick?.skipped === 'qzone-daily-cap' && rngCalls === 0 && host.followups.length === 0, `rngCalls=${rngCalls}`);
      organ.dispose();
    }
    // ---- 器官级·试运行：掷中开写、存草稿、不调网关、不占名额、产出盖章管下一拍 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost('今天的风很舒服，想出门走走。');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, rngFn: winRng, nowFn: () => now10, config: { ...baseCfg } });
      await organ.qzoneTick();
      const st = organ.status();
      check('器官·试运行：零网关调用（send_qzone_msg 没被碰）', qzoneCalls(ft).length === 0, JSON.stringify(ft.calls.map((c) => c.action)));
      check('器官·试运行：status.qzone 草稿可见 + 计数 0 + dryRun 开', st.qzone?.dryRun === true && st.qzone?.todayCount === 0 && st.qzone?.lastDraft === '今天的风很舒服，想出门走走。', JSON.stringify(st.qzone));
      const stF = readState(dir);
      check('器官·试运行：草稿落 state（count 仍 0、lastTid 仍空、产出盖章）', stF.qzone?.lastDraft?.text === '今天的风很舒服，想出门走走。' && stF.qzone?.count === 0 && !stF.qzone?.lastTid && !!stF.qzone?.lastAttemptAt && stF.qzone?.lastTick?.skipped === 'qzone-dry-run', JSON.stringify(stF.qzone));
      check('器官·试运行：写作走 qzone-post 内部会话 + 指令含两道闸', host.followups.length === 1 && host.followups[0].source?.speaker?.chat === 'qzone-post' && fuText(host).includes('空间说说时间') && fuText(host).includes('只回复「跳过」两个字'), JSON.stringify(host.followups[0]?.source || {}));
      check('器官·试运行：qzone-post 会话 id 已登记 + isInternalSession 认它、不认别的', typeof stF.sessions?.['qzone-post'] === 'string' && organ.isInternalSession(stF.sessions['qzone-post']) === true && organ.isInternalSession('sess-other-xyz') === false);
      check('器官·试运行：草稿不进情节记忆（没发布就没这回事）', !epiAll(dir).includes('空间说说'));
      await organ.qzoneTick();
      check('器官·试运行节拍：刚产出过草稿，下一拍被间隔地板拦住（qzone-interval，不重写）', readState(dir).qzone?.lastTick?.skipped === 'qzone-interval' && host.followups.length === 1);
      organ.dispose();
    }
    // ---- 器官级·真发：动作参数精确 + 落账 + 上限 + 跨实例持久 ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-params.json'), JSON.stringify({ qzoneDryRun: false }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost('给阳台的花浇了水，它们今天也很努力。');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, rngFn: winRng, nowFn: () => now10, config: { ...baseCfg } });
      await organ.qzoneTick();
      const calls = qzoneCalls(ft);
      check('器官·真发：恰好一次 send_qzone_msg', calls.length === 1, JSON.stringify(ft.calls.map((c) => c.action)));
      check('器官·真发：参数精确 {content, ugc_right:4}（好友可见、无多余字段）', calls.length === 1 && Object.keys(calls[0].params).sort().join(',') === 'content,ugc_right' && calls[0].params.content === '给阳台的花浇了水，它们今天也很努力。' && calls[0].params.ugc_right === 4, JSON.stringify(calls[0]?.params));
      const st = organ.status();
      check('器官·真发：status 落账（todayCount 1 / lastTid / lastAt / lastError 空）', st.qzone?.todayCount === 1 && st.qzone?.lastTid === 'tid-abc-123' && !!st.qzone?.lastAt && st.qzone?.lastError === null && st.qzone?.dryRun === false, JSON.stringify(st.qzone));
      check('器官·真发：她的空间动态进了她自己的情节记忆（演员是她本人）', epiAll(dir).includes('空间说说') && epiAll(dir).includes('给阳台的花浇了水') && epiAll(dir).includes('qq:909600557'));
      await organ.qzoneTick();
      check('器官·真发节拍：满每日上限后 qzone-daily-cap、不再调网关', readState(dir).qzone?.lastTick?.skipped === 'qzone-daily-cap' && qzoneCalls(ft).length === 1);
      organ.dispose();
      const organ2 = qqMod.startQqOrgan({ core, ctx: makeHost('别的').ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(), rngFn: winRng, nowFn: () => now10, config: { ...baseCfg } });
      const st2 = organ2.status();
      check('器官·真发持久：换实例后计数/tid 都在', st2.qzone?.todayCount === 1 && st2.qzone?.lastTid === 'tid-abc-123', JSON.stringify(st2.qzone));
      organ2.dispose();
    }
    // ---- 器官级·诚实闸：掷中了也照样「跳过」→ 不发不计数不盖章（概率管不到它） ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-params.json'), JSON.stringify({ qzoneDryRun: false }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost('跳过');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, rngFn: winRng, nowFn: () => now10, config: { ...baseCfg } });
      await organ.qzoneTick();
      const stF = readState(dir);
      check('器官·诚实闸：跳过 → 零调用、零计数、记 qzone-skip 且不盖产出章', qzoneCalls(ft).length === 0 && organ.status().qzone.todayCount === 0 && stF.qzone?.lastTick?.skipped === 'qzone-skip' && !stF.qzone?.lastAttemptAt, JSON.stringify(stF.qzone?.lastTick));
      await organ.qzoneTick();
      check('器官·诚实闸：跳过不靠锁死——下一拍掷中仍会开写、她仍可跳过（followups 2、仍零发）', host.followups.length === 2 && qzoneCalls(ft).length === 0 && organ.status().qzone.todayCount === 0 && readState(dir).qzone?.lastTick?.skipped === 'qzone-skip');
      organ.dispose();
    }
    // ---- 器官级·网关失败：记 lastError、不抛、不风暴，恢复后正常发 ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-params.json'), JSON.stringify({ qzoneDryRun: false }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      ft.failQzone = true;
      const host = makeHost('今天学会了一个新词，叫「蛰伏」。');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, rngFn: winRng, nowFn: () => now10, config: { ...baseCfg } });
      let threw = false;
      try { await organ.qzoneTick(); } catch { threw = true; }
      const stF = readState(dir);
      check('器官·网关失败：不抛、记 lastError、计数 0、只调了一次', !threw && String(stF.qzone?.lastError || '').includes('send_qzone_msg') && stF.qzone?.count === 0 && qzoneCalls(ft).length === 1 && stF.qzone?.lastTick?.skipped === 'qzone-gateway-error', JSON.stringify(stF.qzone));
      await organ.qzoneTick();
      check('器官·网关失败：下一拍掷中才重试（本拍恰好再调一次，不是风暴）', qzoneCalls(ft).length === 2 && organ.status().qzone.todayCount === 0);
      ft.failQzone = false;
      await organ.qzoneTick();
      const st2 = organ.status();
      check('器官·网关恢复：照常发出、lastError 清空、tid 落账', qzoneCalls(ft).length === 3 && st2.qzone?.todayCount === 1 && st2.qzone?.lastError === null && st2.qzone?.lastTid === 'tid-abc-123', JSON.stringify(st2.qzone));
      organ.dispose();
    }
    // ---- 器官级·安静时段 / 总开关关 / 宿主不可用（护栏命中时 rng 都不该被碰） ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-params.json'), JSON.stringify({ qzoneDryRun: false }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const host = makeHost('夜里的话');
      let rngCalls = 0;
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(), rngFn: () => { rngCalls += 1; return 0; }, nowFn: () => new Date(2026, 10, 6, 3, 0), config: { ...baseCfg } });
      await organ.qzoneTick();
      check('器官·安静时段：凌晨 3 点 qzone-quiet-hours、零注入、骰子没掷', readState(dir).qzone?.lastTick?.skipped === 'qzone-quiet-hours' && host.followups.length === 0 && rngCalls === 0, `rngCalls=${rngCalls}`);
      organ.dispose();
    }
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-params.json'), JSON.stringify({ qzoneEnabled: false }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const host = makeHost('不该写的话');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(), rngFn: winRng, nowFn: () => now10, config: { ...baseCfg } });
      await organ.qzoneTick();
      check('器官·总开关关：qzone-disabled、零注入', readState(dir).qzone?.lastTick?.skipped === 'qzone-disabled' && host.followups.length === 0);
      organ.dispose();
    }
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const deadCtx = { on: () => {}, logger: { info() {}, warn() {}, error() {} }, get: () => undefined };
      const organ = qqMod.startQqOrgan({ core, ctx: deadCtx, dataDir: dir, log: () => {}, transport: new FakeTransport(), rngFn: winRng, nowFn: () => now10, config: { ...baseCfg } });
      let threw = false;
      try { await organ.qzoneTick(); } catch { threw = true; }
      check('器官·降级：宿主不可用 → qzone-host-unavailable、不抛、计数 0', !threw && readState(dir).qzone?.lastTick?.skipped === 'qzone-host-unavailable' && organ.status().qzone.todayCount === 0);
      organ.dispose();
    }
    // ---- 器官级·跨天：昨天的满额计数不挡今天（rollDays 日界清零） ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-params.json'), JSON.stringify({ qzoneDryRun: false }));
      writeFileSync(join(dir, 'qq-state.json'), JSON.stringify({ qzone: { day: '2026-11-05', count: 1, lastAt: '2026-11-05T02:00:00.000Z', lastTid: 'tid-old' } }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost('新的一天，新的说说。');
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, rngFn: winRng, nowFn: () => now10, config: { ...baseCfg } });
      await organ.qzoneTick();
      const st = organ.status();
      check('器官·跨天：昨天满额不挡今天（发出、今日计数 1、day 已滚到今天）', qzoneCalls(ft).length === 1 && st.qzone?.todayCount === 1 && readState(dir).qzone?.day === '2026-11-06', JSON.stringify(readState(dir).qzone));
      organ.dispose();
    }
    // ---- 插件级：qzone-post 会话被自动捕获排除（她的写作指令不是「谁说的话」） ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-state.json'), JSON.stringify({ sessions: { 'qzone-post': 'sess-qzone-17' } }));
      const plugin = await import('../../packages/dsh-plugin/src/yishu-memory.ts');
      const listeners = {};
      const mockCtx = {
        tools: { register: () => {} },
        systemPrompt: { provide: () => {} },
        logger: { info() {}, warn() {}, error() {} },
        on: (n, f) => { (listeners[n] = listeners[n] || []).push(f); },
        setTimeout: () => 0, setInterval: () => 0,
      };
      plugin.apply(mockCtx, { dataDir: dir, configPath: CONFIG });
      await sleep(800);
      const fire = (sid, seq, text) => { for (const f of listeners['session/event'] || []) f({ header: { id: sid } }, { type: 'user/message', seq, time: Date.now(), data: { content: [{ type: 'text', text }] } }); };
      fire('sess-qzone-17', 17001, '决定：说说写作内部指令不该落盘，务必记住这个结论');
      await sleep(300);
      fire('sess-normal-17', 17002, '决定：普通会话照常落盘对照，务必记住这个结论');
      await sleep(600);
      const epiText = epiAll(dir);
      check('插件·排除：qzone-post 会话的注入文本未落情节流', !epiText.includes('说说写作内部指令不该落盘'));
      check('插件·对照：普通会话照常落盘（排除不是一刀切）', epiText.includes('普通会话照常落盘对照'));
    }
  } catch (e) {
    check('发说说测试异常', false, String((e && e.message) || e));
  }
}

// ============ 测试 18：斗图（收藏打标：图意关键词 → 十二情绪 / 发送意图侧信道 ⟦发表情：情绪⟧ / 正文后跟发 image 段 / 最久没发轮换 / 会话冷却 / 挑不到不乱配） ============
async function testStickers() {
  section(18, '斗图：收藏表情包按图意确定性打标（零模型调用）+ 她附 ⟦发表情：情绪⟧ 标记回发（剥离不外泄/正文分条后跟发/一轮一张/最久没发过的优先/会话冷却/没对上就不发/主动不带图）');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const qqMod = await import('../../packages/dsh-plugin/src/qq.ts');
    const T = qqMod.extractStickerTags;
    // ---- 纯函数：打标矩阵（图意 → 情绪标签，确定性关键词） ----
    check('打标：哈哈大笑 → 开心', JSON.stringify(T('一只猫在哈哈大笑，特别开心')) === JSON.stringify(['开心']), JSON.stringify(T('一只猫在哈哈大笑，特别开心')));
    check('打标：摊手无语 → 无语', JSON.stringify(T('熊猫摊手，一脸无语')) === JSON.stringify(['无语']));
    check('打标：委屈得哭了 → 委屈', JSON.stringify(T('她委屈得哭了，流泪不止')) === JSON.stringify(['委屈']));
    check('打标：发火怒目 → 生气', JSON.stringify(T('气得他直发火，怒目而视')) === JSON.stringify(['生气']));
    check('打标：裸「气」不误伤（天气/人气/语气都不算生气）', !T('今天天气很好，人气很旺，语气平和').includes('生气'), JSON.stringify(T('今天天气很好，人气很旺，语气平和')));
    check('打标：挑眉 → 得意；震惊 → 惊讶；冒汗 → 尴尬', JSON.stringify(T('挑眉一脸得意')) === JSON.stringify(['得意']) && JSON.stringify(T('震惊，目瞪口呆')) === JSON.stringify(['惊讶']) && JSON.stringify(T('尴尬得直冒汗')) === JSON.stringify(['尴尬']));
    check('打标：哈欠想睡 → 困；比心 → 爱心；呵呵阴阳 → 嘲讽；点头 → 赞同；问号 → 疑问', JSON.stringify(T('困得直打哈欠，想睡觉')) === JSON.stringify(['困']) && JSON.stringify(T('她比心，满眼都是爱心')) === JSON.stringify(['爱心']) && JSON.stringify(T('呵呵，一脸阴阳怪气')) === JSON.stringify(['嘲讽']) && JSON.stringify(T('点头表示赞同')) === JSON.stringify(['赞同']) && JSON.stringify(T('图里有个大大的问号')) === JSON.stringify(['疑问']));
    check('打标：「可爱」不算爱心（一只可爱的小猫 → 无标签）', JSON.stringify(T('一只可爱的小猫在晒太阳')) === JSON.stringify([]), JSON.stringify(T('一只可爱的小猫在晒太阳')));
    check('打标：多标签并存且按分类次序（笑哭了 → 开心+委屈）', JSON.stringify(T('笑哭了，又开心又委屈')) === JSON.stringify(['开心', '委屈']), JSON.stringify(T('笑哭了，又开心又委屈')));
    check('打标：空图意/无关键词 → 无标签（发不出去，诚实边界）', JSON.stringify(T('')) === JSON.stringify([]) && JSON.stringify(T('一张风景照片，远处是山')) === JSON.stringify([]));
    // ---- 纯函数：情绪归一 + 意图标记解析 + 挑图 + file URL ----
    check('情绪归一：原样命中 / 含关键词归一 / 认不出 → null', qqMod.resolveStickerEmotion('开心') === '开心' && qqMod.resolveStickerEmotion('很开心') === '开心' && qqMod.resolveStickerEmotion('莫名其妙') === null && qqMod.resolveStickerEmotion('') === null);
    const si = qqMod.extractStickerIntent;
    check('意图解析：末尾标记剥离干净、情绪取出', (() => { const r = si('哼，知道了\n⟦发表情：开心⟧'); return r.text === '哼，知道了' && r.emotion === '开心'; })());
    check('意图解析：无标记原样、情绪空', (() => { const r = si('好的。'); return r.text === '好的。' && r.emotion === null; })());
    check('意图解析：尾标点容错（⟦发表情：嘲讽。⟧ → 嘲讽）', si('接招\n⟦发表情：嘲讽。⟧').emotion === '嘲讽');
    check('意图解析：句中标记也剥（不外泄）、情绪照取', (() => { const r = si('先说一句 ⟦发表情：困⟧ 后面还有'); return !r.text.includes('⟦') && r.emotion === '困'; })());
    check('意图解析：残缺标记从标记处截断、不取情绪', (() => { const r = si('想说点什么 ⟦发表情：开心'); return r.text === '想说点什么' && r.emotion === null; })(), JSON.stringify(si('想说点什么 ⟦发表情：开心')));
    check('意图解析：两个标记取第一个、两个都剥', (() => { const r = si('来\n⟦发表情：开心⟧\n⟦发表情：困⟧'); return r.emotion === '开心' && !r.text.includes('⟦'); })());
    const H1 = 'a1'.repeat(32), H2 = 'b2'.repeat(32), SP = 'c3'.repeat(32), NC = 'd4'.repeat(32), PL = 'e5'.repeat(32);
    const ent = (sha, tags) => ({ sha, ext: 'png', caption: '', tags });
    check('挑图：同情绪从没发过的优先（同档按 sha 定序）', qqMod.chooseSticker([ent(H2, ['开心']), ent(H1, ['开心'])], '开心', {})?.sha === H1);
    check('挑图：发过的让位给没发过的（最久没发轮换）', qqMod.chooseSticker([ent(H1, ['开心']), ent(H2, ['开心'])], '开心', { [H1]: '2026-11-06T02:00:00.000Z' })?.sha === H2);
    check('挑图：没对上的情绪 → null（绝不拿别的情绪顶替）', qqMod.chooseSticker([ent(H1, ['开心'])], '生气', {}) === null);
    check('file URL：POSIX 与 Windows 路径都成 file:///', qqMod.stickerFileUrl('/tmp/x/y.png') === 'file:///tmp/x/y.png' && qqMod.stickerFileUrl('D:\\yishu\\stickers\\a.gif') === 'file:///D:/yishu/stickers/a.gif');
    // ---- 夹具：收藏库（文件 + 台账 + 图意档），在器官启动前播种 ----
    const seedLibrary = (dir) => {
      const filesDir = join(dir, 'stickers', 'files');
      mkdirSync(filesDir, { recursive: true });
      const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
      const items = [
        { sha: H1, ext: 'png', caption: '一只猫在哈哈大笑，特别开心' },
        { sha: H2, ext: 'png', caption: '小狗咧嘴笑，眼睛眯成一条缝' },
        { sha: SP, ext: 'gif', caption: '熊猫摊手，一脸无语' },
        { sha: NC, ext: 'png', caption: null },
        { sha: PL, ext: 'png', caption: '一张风景照片，远处是山' },
      ];
      for (const it of items) writeFileSync(join(filesDir, `${it.sha}.${it.ext}`), bytes);
      writeFileSync(join(dir, 'stickers', 'ledger.jsonl'), items.map((it) => JSON.stringify({ sha: it.sha, path: `stickers/files/${it.sha}.${it.ext}`, ts: '2026-11-06T01:00:00.000Z', chat: 'private:1914889390', fromUin: '1914889390', contextText: '斗图夹具' })).join('\n') + '\n');
      const caps = {};
      for (const it of items) if (it.caption) caps[it.sha] = { caption: it.caption, ts: '2026-11-06T01:05:00.000Z', chat: 'private:1914889390', fromUin: '1914889390' };
      writeFileSync(join(dir, 'media-captions.json'), JSON.stringify(caps, null, 2) + '\n');
      return items;
    };
    // ---- 器官脚手架（与 16/17 组同款假传输 + 假宿主；宿主回复用可变盒子供多轮切换） ----
    class FakeTransport {
      constructor() { this.calls = []; this.handler = null; }
      start(h) { this.handler = h; }
      async call(action, params) { this.calls.push({ action, params }); if (action === 'get_login_info') return { user_id: 909600557, nickname: '柴可猪斯基' }; return { message_id: 1 }; }
      isConnected() { return true; }
      botUin() { return '909600557'; }
      dispose() {}
      emit(ev) { if (this.handler) this.handler(ev); }
      sentTo(uin) { return this.calls.filter((c) => c.action === 'send_private_msg' && String(c.params?.user_id) === String(uin)); }
      imageCalls() { return this.calls.filter((c) => Array.isArray(c.params?.message) && c.params.message.some((s) => s?.type === 'image')); }
    }
    const makeHost = (box) => {
      const listeners = {};
      const followups = [];
      const contexts = [];
      const agent = { session: { id: 'sess-sticker' }, followups,
        ctx: { systemPrompt: { context: (reg) => { contexts.push(reg); return () => {}; } }, tools: { register: () => () => {} } },
        followup: async (m) => { followups.push(m);
          const sess = { header: { id: 'sess-sticker' } };
          if (listeners['session/event']) {
            listeners['session/event'](sess, { type: 'assistant/message', data: { turn: 't1', step: 1, message: { role: 'assistant', content: [{ type: 'text', text: box.text }] }, stream: false, usage: {} } });
            listeners['session/event'](sess, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } });
          } } };
      const ctx = { on: (n, f) => { listeners[n] = f; }, logger: { info() {}, warn() {}, error() {} },
        get: (name) => (name === 'sessionController' ? { create: async () => ({ sessionId: 'sess-sticker' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
          : name === 'workspaceRegistry' ? { list: () => [], create: () => ({ id: 'ws-sticker' }) }
          : name === 'agents' ? { get: () => agent } : undefined) };
      const contextText = () => contexts.map((c) => String(typeof c?.text === 'function' ? c.text() : '')).join('\n');
      return { ctx, agent, followups, contextText };
    };
    const dm = (uin, text, name = '主人') => ({ post_type: 'message', message_type: 'private', user_id: Number(uin), self_id: 909600557, sender: { nickname: name }, message: [{ type: 'text', data: { text } }], time: 1762000000 });
    const baseCfg = { ownerUin: '1914889390', dryRun: false, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 };
    const readState = (dir) => JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
    const L1 = '爸爸我跟你说，今天发生了一件特别离谱的事情[表情:14]';
    const L3 = '我早上出门的时候发现楼下那只橘猫居然学会自己按电梯了，全楼的人都看傻了真的。';
    // ---- 标签库构建：status 触发懒构建、tags.json 落盘、无标签的发不出去 ----
    {
      const dir = tmpData();
      seedLibrary(dir);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '嗯' }).ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(), config: { ...baseCfg } });
      const st = organ.status().stickers;
      check('标签库：收藏 5 张、打标 3 张（两张开心 + 一张无语）、已发 0', st.collected === 5 && st.tagged === 3 && st.sent === 0 && st.count === 5, JSON.stringify(st));
      const tagsFile = JSON.parse(readFileSync(join(dir, 'stickers', 'tags.json'), 'utf8'));
      check('标签库：tags.json 落盘且内容对（开心/无语对号、无图意的空标签）', JSON.stringify(tagsFile[H1]?.tags) === JSON.stringify(['开心']) && JSON.stringify(tagsFile[SP]?.tags) === JSON.stringify(['无语']) && JSON.stringify(tagsFile[NC]?.tags) === JSON.stringify([]) && tagsFile[NC]?.caption === '', JSON.stringify(tagsFile[H1]));
      const F6 = 'f6'.repeat(32);
      writeFileSync(join(dir, 'stickers', 'files', `${F6}.png`), Buffer.from([9, 9, 9]));
      writeFileSync(join(dir, 'stickers', 'ledger.jsonl'), readFileSync(join(dir, 'stickers', 'ledger.jsonl'), 'utf8') + JSON.stringify({ sha: F6, path: `stickers/files/${F6}.png`, ts: '2026-11-06T02:00:00.000Z', chat: 'private:1914889390', fromUin: '1914889390', contextText: '新收藏' }) + '\n');
      check('标签库：新收藏进来后懒刷新（collected 5 → 6、无签名变化不重建的反面）', organ.status().stickers.collected === 6, JSON.stringify(organ.status().stickers));
      organ.dispose();
    }
    // ---- 器官级·命中跟发：正文分条在前、图在最后；节奏小停；计数落账 ----
    {
      const dir = tmpData();
      seedLibrary(dir);
      writeFileSync(join(dir, 'qq-params.json'), JSON.stringify({ stickerCooldownMinutes: 0 }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const box = { text: `${L1}\n${L3}\n⟦发表情：开心⟧` };
      const host = makeHost(box);
      const sleeps = [];
      let clock = new Date(2026, 10, 6, 10, 0);
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, sleepFn: async (ms) => { sleeps.push(ms); }, nowFn: () => new Date(clock), config: { ...baseCfg } });
      ft.emit(dm('1914889390', '斗图暗号一'));
      await sleep(500);
      const sent = ft.sentTo('1914889390');
      const imgs = ft.imageCalls();
      check('跟发顺序：正文 2 条在前、图是第 3 条且只发一张', sent.length === 3 && imgs.length === 1 && sent[2] === imgs[0], `sent=${sent.length} imgs=${imgs.length}`);
      const seg = imgs[0]?.params?.message?.[0];
      check('跟发内容：image 段、file:// 指向收藏原图（两张开心从没发过 → sha 定序选 H1）', seg?.type === 'image' && String(seg?.data?.file || '').startsWith('file://') && String(seg?.data?.file || '').endsWith(`${H1}.png`), JSON.stringify(seg));
      check('跟发节奏：补图前有一次小停顿（STICKER_SEND_PAUSE_MS）', sleeps.includes(qqMod.STICKER_SEND_PAUSE_MS), JSON.stringify(sleeps));
      check('跟发落账：status sent=1、state 里 sent/lastByChat/lastSentAt 都盖章', organ.status().stickers.sent === 1 && readState(dir).stickers?.sent === 1 && !!readState(dir).stickers?.lastByChat?.['private:1914889390'] && !!readState(dir).stickers?.lastSentAt?.[H1], JSON.stringify(readState(dir).stickers));
      check('上下文·斗图引导在场（十二情绪 + 一轮最多一张 + 不许预告）', host.contextText().includes('斗图') && host.contextText().includes('一轮最多附一张') && host.contextText().includes('别在正文里预告'), host.contextText().slice(0, 80));
      // ---- 轮换：第二轮换 H2、第三轮回到最久没发的 H1（冷却已关、时钟推进） ----
      clock = new Date(clock.getTime() + 5 * 60000);
      box.text = '哈哈哈哈哈\n⟦发表情：开心⟧';
      ft.emit(dm('1914889390', '斗图暗号二'));
      await sleep(500);
      clock = new Date(clock.getTime() + 5 * 60000);
      ft.emit(dm('1914889390', '斗图暗号三'));
      await sleep(500);
      const files = ft.imageCalls().map((c) => String(c.params.message[0].data.file));
      check('轮换：三轮依次 H1 → H2 → H1（最久没发过的优先，不总发同一张）', files.length === 3 && files[0].endsWith(`${H1}.png`) && files[1].endsWith(`${H2}.png`) && files[2].endsWith(`${H1}.png`), JSON.stringify(files.map((f) => f.slice(-12))));
      organ.dispose();
      const organ2 = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '嗯' }).ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(), config: { ...baseCfg } });
      check('落账持久：换实例后 sent 仍是 3', organ2.status().stickers.sent === 3, JSON.stringify(organ2.status().stickers));
      organ2.dispose();
    }
    // ---- 器官级·没对上：收藏里没有这个情绪 → 只发正文、不发图、不计数 ----
    {
      const dir = tmpData();
      seedLibrary(dir);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const box = { text: '哼，气死我了\n⟦发表情：生气⟧' };
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost(box).ctx, dataDir: dir, log: () => {}, transport: ft, config: { ...baseCfg } });
      ft.emit(dm('1914889390', '斗图暗号四'));
      await sleep(500);
      check('没对上：正文照发、零图片调用、sent 仍 0（绝不拿别的情绪顶替）', ft.sentTo('1914889390').length === 1 && ft.imageCalls().length === 0 && organ.status().stickers.sent === 0, JSON.stringify(ft.calls.map((c) => c.action)));
      organ.dispose();
    }
    // ---- 器官级·冷却：默认 10 分钟——5 分钟后被拦、11 分钟后放行 ----
    {
      const dir = tmpData();
      seedLibrary(dir);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const box = { text: '哈哈\n⟦发表情：开心⟧' };
      let clock = new Date(2026, 10, 6, 10, 0);
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost(box).ctx, dataDir: dir, log: () => {}, transport: ft, nowFn: () => new Date(clock), config: { ...baseCfg } });
      ft.emit(dm('1914889390', '冷却暗号一'));
      await sleep(500);
      clock = new Date(clock.getTime() + 5 * 60000);
      ft.emit(dm('1914889390', '冷却暗号二'));
      await sleep(500);
      check('冷却：5 分钟内的第二张被拦（图片仍只有 1 张）', ft.imageCalls().length === 1 && organ.status().stickers.sent === 1, `imgs=${ft.imageCalls().length}`);
      clock = new Date(clock.getTime() + 6 * 60000);
      ft.emit(dm('1914889390', '冷却暗号三'));
      await sleep(500);
      check('冷却：满 11 分钟后放行（图片 2 张、换的是 H2）', ft.imageCalls().length === 2 && String(ft.imageCalls()[1].params.message[0].data.file).endsWith(`${H2}.png`), `imgs=${ft.imageCalls().length}`);
      organ.dispose();
    }
    // ---- 器官级·只剩标记：整轮只有斗图标记 → 不发空文本、只发图（GIF 原文件） ----
    {
      const dir = tmpData();
      seedLibrary(dir);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const box = { text: '⟦发表情：无语⟧' };
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost(box).ctx, dataDir: dir, log: () => {}, transport: ft, config: { ...baseCfg } });
      ft.emit(dm('1914889390', '斗图暗号五'));
      await sleep(500);
      const sent = ft.sentTo('1914889390');
      check('只剩标记：恰好一次发送且是 GIF 原图（无空文本消息）', sent.length === 1 && ft.imageCalls().length === 1 && String(ft.imageCalls()[0].params.message[0].data.file).endsWith(`${SP}.gif`), JSON.stringify(ft.calls.map((c) => c.action)));
      organ.dispose();
    }
    // ---- 器官级·群聊回复：白名单群里同样跟发（发到群、不是私聊） ----
    {
      const dir = tmpData();
      seedLibrary(dir);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const box = { text: '哈哈哈接住了\n⟦发表情：开心⟧' };
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost(box).ctx, dataDir: dir, log: () => {}, transport: ft, config: { ...baseCfg } });
      organ.whitelist.addGroup('999000111');
      ft.emit({ post_type: 'message', message_type: 'group', group_id: 999000111, user_id: 777000111, self_id: 909600557, sender: { nickname: '群友甲', card: '群友甲' }, message: [{ type: 'at', data: { qq: '909600557' } }, { type: 'text', data: { text: ' 来斗图' } }], time: 1762000000 });
      await sleep(500);
      const gsent = ft.calls.filter((c) => c.action === 'send_group_msg');
      check('群聊跟发：正文 + 图都发到群（send_group_msg ×2、图在后）', gsent.length === 2 && Array.isArray(gsent[1]?.params?.message) && gsent[1].params.message[0]?.type === 'image' && ft.imageCalls().length === 1, JSON.stringify(gsent.map((c) => typeof c.params.message)));
      organ.dispose();
    }
    // ---- 器官级·试运行：不真发、草稿留可见注记（命中写将发哪张、没对上如实说） ----
    {
      const dir = tmpData();
      seedLibrary(dir);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const box = { text: '嘿嘿\n⟦发表情：开心⟧' };
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost(box).ctx, dataDir: dir, log: () => {}, transport: ft, config: { ...baseCfg, dryRun: true } });
      ft.emit(dm('1914889390', '斗图暗号六'));
      await sleep(500);
      box.text = '哼\n⟦发表情：生气⟧';
      ft.emit(dm('1914889390', '斗图暗号七'));
      await sleep(500);
      const drafts = organ.status().dryRunDrafts.filter((d) => d.chat === 'private:1914889390');
      check('试运行：零真实发送、sent 仍 0', ft.calls.filter((c) => String(c.action).startsWith('send_')).length === 0 && organ.status().stickers.sent === 0);
      check('试运行：命中草稿带可见注记（真发时会发「开心」+ 文件名）、标记原文不留在草稿里', drafts.some((d) => d.draft.includes('斗图：真发时会紧跟着发一张「开心」表情包')) && drafts.every((d) => !d.draft.includes('⟦发表情')), JSON.stringify(drafts.map((d) => d.draft)));
      check('试运行：没对上的草稿如实注记（没有对得上的）', drafts.some((d) => d.draft.includes('没有对得上')), JSON.stringify(drafts.map((d) => d.draft)));
      organ.dispose();
    }
    // ---- 器官级·开关关：不教、不发、标记只剥不发（出站与旧行为一致） ----
    {
      const dir = tmpData();
      seedLibrary(dir);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const box = { text: '普通回复一句话。\n⟦发表情：开心⟧' };
      const host = makeHost(box);
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft, config: { ...baseCfg } });
      organ.params.set({ stickerSendEnabled: false });
      ft.emit(dm('1914889390', '斗图暗号八'));
      await sleep(500);
      const sent = ft.sentTo('1914889390');
      check('开关关：只有正文一次发送（标记已剥、无图）', sent.length === 1 && sent[0]?.params?.message === '普通回复一句话。' && ft.imageCalls().length === 0, JSON.stringify(sent.map((c) => c.params?.message)));
      check('开关关：上下文不教斗图标记', !host.contextText().includes('斗图'), host.contextText().slice(0, 80));
      check('开关关：参数默认对照（stickerSendEnabled 默认开、冷却默认 10）', qqMod.clampQqParams({}).stickerSendEnabled === true && qqMod.clampQqParams({}).stickerCooldownMinutes === 10);
      organ.dispose();
    }
    // ---- 器官级·主动不带图：主动草稿里学样附了标记 → 只剥不发（v1 范围） ----
    {
      const dir = tmpData();
      seedLibrary(dir);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const box = { text: '爸爸，我今天学到了新东西想跟你说说哦。\n⟦发表情：开心⟧' };
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost(box).ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [{ uin: '1914889390', text: '想跟爸爸说说今天的事', reason: '自测' }],
        nowFn: () => new Date(2026, 10, 6, 10, 0), config: { ...baseCfg, proactiveDryRun: false } });
      const tick = await organ.proactiveTick();
      await sleep(300);
      const sent = ft.sentTo('1914889390');
      check('主动不带图：主动消息照发（标记已剥、纯文本）、零图片调用', tick.fired === 1 && sent.length === 1 && typeof sent[0]?.params?.message === 'string' && !String(sent[0].params.message).includes('⟦') && ft.imageCalls().length === 0, JSON.stringify(sent.map((c) => c.params?.message)));
      organ.dispose();
    }
  } catch (e) {
    check('斗图测试异常', false, String((e && e.message) || e));
  }
}

// ============ 测试 19：生活面板 + 弹性作息（每日浮动 / 自定早起事件 / 名册与面板数据） ============
async function testElasticLife() {
  section(19, '弹性作息：睡点每日浮动（确定性 ±20 分）/ 早起事件标记解析与护栏 / 唤醒窗豁免（主动+自习）/ 约定穿透不受浮动影响 / status 生活数据与名册 / 面板「她的生活」区块');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const qqMod = await import('../../packages/dsh-plugin/src/qq.ts');
    const P = (over = {}) => qqMod.clampQqParams(over);
    const now0 = new Date(2026, 10, 6, 13, 0); // 2026-11-06 13:00（登记时刻，本地时间口径与全仓一致）

    // ---- 早起标记解析矩阵（纯函数） ----
    const parse1 = (line, existing = []) => qqMod.parseWakeEventLines(line, now0, existing);
    const venus = parse1('早起：2026-11-07 05:15 金星伴月');
    check('早起解析：合法行（全角冒号）→ 1 条，标签与时刻对', venus.length === 1 && venus[0].label === '金星伴月' && new Date(venus[0].at).getHours() === 5 && new Date(venus[0].at).getMinutes() === 15, JSON.stringify(venus));
    check('早起解析：半角冒号 + 无标签 → 默认标签「早起事件」', parse1('早起:2026-11-07 05:30').length === 1 && parse1('早起:2026-11-07 05:30')[0].label === '早起事件');
    check('早起解析：已过时刻 → 丢弃', parse1('早起：2026-11-06 05:15 金星伴月').length === 0);
    check('早起解析：文字时间（非数字格式）→ 丢弃', parse1('早起：明早五点半 金星伴月').length === 0);
    check('早起解析：溢出假日期（13 月 / 25:99）→ 回验丢弃', parse1('早起：2026-13-07 05:15 x').length === 0 && parse1('早起：2026-11-07 25:99 x').length === 0);
    check('早起解析：太远（+8 天）丢弃、+6 天收', parse1('早起：2026-11-14 05:15 太远').length === 0 && parse1('早起：2026-11-12 05:15 六天后').length === 1);
    check('早起解析：深夜窗 03:00 / 02:30 → 拒（01:00–04:00 不许）', parse1('早起：2026-11-07 03:00 流星雨').length === 0 && parse1('早起：2026-11-07 02:30 x').length === 0);
    check('早起解析：晨间下沿 04:05 拒（窗沿探进 03:50）、04:30 收', parse1('早起：2026-11-07 04:05 x').length === 0 && parse1('早起：2026-11-07 04:30 日出').length === 1);
    check('早起解析：晨间上沿 09:30 拒（窗尾 10:15 出界）', parse1('早起：2026-11-07 09:30 x').length === 0);
    check('早起解析：熬夜延长 23:40 收、00:10 收、00:30 拒（窗尾 01:15 出界）', parse1('早起：2026-11-06 23:40 熬夜看球').length === 1 && parse1('早起：2026-11-07 00:10 跨年烟花').length === 1 && parse1('早起：2026-11-07 00:30 x').length === 0);
    check('早起解析：行内提及不收（只认整行标记）', parse1('今天学到了早起：2026-11-07 05:15 不算数').length === 0);
    check('早起解析：同一回复同行写两遍 → 只收 1 条', qqMod.parseWakeEventLines('早起：2026-11-07 05:15 金星伴月\n早起：2026-11-07 05:15 金星伴月', now0).length === 1);
    const freshEv = (d, label) => ({ at: new Date(2026, 10, d, 5, 15).toISOString(), label, createdAt: new Date(now0.getTime() - (label === '甲' ? 1 : 2) * 86400000).toISOString(), knockedAt: null });
    check('早起解析：本周名额已满（近 7 天已有 2 条）→ 新登记被拒', parse1('早起：2026-11-10 05:15 丙', [freshEv(8, '甲'), freshEv(9, '乙')]).length === 0);
    const staleEv = (d, label, daysAgo) => ({ at: new Date(2026, 10, d, 5, 15).toISOString(), label, createdAt: new Date(now0.getTime() - daysAgo * 86400000).toISOString(), knockedAt: null });
    check('早起解析：名额按滚动 7 天数（8 天前的登记不占额）→ 可登记', parse1('早起：2026-11-10 05:15 丙', [staleEv(8, '甲', 8), staleEv(9, '乙', 9)]).length === 1);
    check('早起解析：与已有同刻同标签重复 → 丢弃', parse1('早起：2026-11-07 05:15 金星伴月', [{ at: venus[0].at, label: '金星伴月', createdAt: new Date(now0.getTime() - 3 * 86400000).toISOString(), knockedAt: null }]).length === 0);

    // ---- 每日浮动（纯函数） ----
    check('浮动：同日期同值（确定性）', qqMod.sleepDriftMinutes('2026-11-06') === qqMod.sleepDriftMinutes('2026-11-06'));
    const drifts = new Set();
    let bounded = true;
    for (let i = 0; i < 90; i++) { const d = new Date(2026, 0, 1 + i); const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; const v = qqMod.sleepDriftMinutes(s); drifts.add(v); if (Math.abs(v) > 20) bounded = false; }
    check('浮动：90 天样本全在 ±20 内且非常量（不像闹钟）', bounded && drifts.size >= 5, `distinct=${drifts.size}`);
    const wNoon = qqMod.effectiveQuietWindow(P(), new Date(2026, 10, 6, 12, 0));
    const drift6 = qqMod.sleepDriftMinutes('2026-11-06');
    const hm = (s) => { const m = /(\d{2}):(\d{2})$/.exec(s); return Number(m[1]) * 60 + Number(m[2]); };
    check('今晚窗：起止同漂（整窗平移），起 23:00+漂、止次日 08:00+漂', !!wNoon && wNoon.active === false && wNoon.driftMin === drift6 && hm(wNoon.start) === 1380 + drift6 && hm(wNoon.end) === 480 + drift6 && wNoon.start.startsWith('2026-11-06') && wNoon.end.startsWith('2026-11-07'), JSON.stringify(wNoon && { s: wNoon.start, e: wNoon.end, d: wNoon.driftMin }));
    check('窗边界：inQuietHours 在弹性边缘 ±1 分钟翻转（起沿外不睡、起沿睡、止沿前睡、止沿醒）', !!wNoon
      && qqMod.inQuietHours(P(), new Date(wNoon.startAt.getTime() - 60000)) === false
      && qqMod.inQuietHours(P(), new Date(wNoon.startAt.getTime())) === true
      && qqMod.inQuietHours(P(), new Date(wNoon.endAt.getTime() - 60000)) === true
      && qqMod.inQuietHours(P(), new Date(wNoon.endAt.getTime())) === false);
    check('窗：开关关 / 起止相同 → 无窗（null）、不算睡', qqMod.effectiveQuietWindow(P({ quietHoursEnabled: false }), now0) === null && qqMod.effectiveQuietWindow(P({ quietHoursStart: '08:00', quietHoursEnd: '08:00' }), now0) === null && qqMod.inQuietHours(P({ quietHoursEnabled: false }), new Date(2026, 10, 6, 23, 30)) === false);

    // ---- 唤醒窗数学（纯函数） ----
    const ev = venus[0];
    check('唤醒窗：[at−15m, at+45m) 边界（05:00 入、04:59 出、05:59 入、06:00 出）',
      !!qqMod.activeWakeEvent([ev], new Date(2026, 10, 7, 5, 0)) && !qqMod.activeWakeEvent([ev], new Date(2026, 10, 7, 4, 59))
      && !!qqMod.activeWakeEvent([ev], new Date(2026, 10, 7, 5, 59)) && !qqMod.activeWakeEvent([ev], new Date(2026, 10, 7, 6, 0)));
    check('过期清理：窗尾过后事件被清、窗内保留', qqMod.pruneWakeEvents([ev], new Date(2026, 10, 7, 6, 0)).length === 0 && qqMod.pruneWakeEvents([ev], new Date(2026, 10, 7, 5, 30)).length === 1);

    // ---- 自习豁免（纯函数）：唤醒窗内可开课、窗外照常睡 ----
    const life0 = { day: '2026-11-07', count: 0, lastAt: null };
    const at0505 = new Date(2026, 10, 7, 5, 5);
    check('自习判定：05:05 无早起事件 → life-quiet-hours', qqMod.lifeSkipReason({ params: P(), now: at0505, life: life0, hostAvailable: true }) === 'life-quiet-hours');
    check('自习判定：05:05 唤醒窗内 → 可开课（null）', qqMod.lifeSkipReason({ params: P(), now: at0505, life: life0, hostAvailable: true, wakeEvents: [ev] }) === null);
    check('自习判定：03:00 有事件但不在其窗口 → 仍 life-quiet-hours', qqMod.lifeSkipReason({ params: P(), now: new Date(2026, 10, 7, 3, 0), life: life0, hostAvailable: true, wakeEvents: [ev] }) === 'life-quiet-hours');
    check('自习指令：含早起登记教学（格式示例 + 一周至多 2 次 + 时段规矩）', (() => { const pr = qqMod.buildStudyPrompt({ now: now0, interests: ['新闻'] }); return pr.includes('早起：2026-11-07 05:15 金星伴月') && pr.includes('最多定 2 次') && pr.includes('04:00'); })());

    // ---- 面板数据纯函数：下课时机说明 + 名册 ----
    check('下课说明：关闭时说明已关', qqMod.lifeNextDueHint({ params: P({ lifeEnabled: false }), now: now0, life: life0 }).includes('已关闭'));
    check('下课说明：睡觉时段给出今晚实际窗口', qqMod.lifeNextDueHint({ params: P(), now: new Date(2026, 10, 7, 3, 0), life: life0 }).includes('睡觉'));
    const roster = qqMod.lifeRoster({ params: P(), qzoneToday: 0, qzoneLastDraft: '草稿一则', lifeToday: 1 });
    const byId = Object.fromEntries(roster.map((r) => [r.id, r]));
    check('名册：网页自习 active、说说 dry-run（带草稿预览）', byId['web-study']?.state === 'active' && byId.qzone?.state === 'dry-run' && byId.qzone.note.includes('草稿一则'));
    check('名册：B站/贴吧/抖音 均为 planned + 不可开关 + 注明参考 Aurabot', ['bilibili', 'tieba', 'douyin'].every((id) => byId[id]?.state === 'planned' && byId[id]?.toggleable === false && byId[id]?.note.includes('Aurabot')), JSON.stringify(roster.map((r) => r.id + ':' + r.state)));

    // ---- 器官脚手架（与 15 组同款假传输 + 可变回复假宿主） ----
    class FakeTransport {
      constructor() { this.calls = []; this.handler = null; }
      start(h) { this.handler = h; }
      async call(action, params) { this.calls.push({ action, params }); if (action === 'get_login_info') return { user_id: 909600557, nickname: '柴可猪斯基' }; return { message_id: 1 }; }
      isConnected() { return true; }
      botUin() { return '909600557'; }
      dispose() {}
      emit(e) { if (this.handler) this.handler(e); }
      sentTo(uin, action = 'send_private_msg') { return this.calls.filter((c) => c.action === action && String(c.params?.user_id) === String(uin)); }
    }
    const makeHost = (box) => {
      const listeners = {};
      const followups = [];
      const agent = { session: { id: 'sess-el' }, followups,
        ctx: { systemPrompt: { context: () => () => {} }, tools: { register: () => () => {} } },
        followup: async (m) => { followups.push(m);
          const sess = { header: { id: 'sess-el' } };
          if (listeners['session/event']) {
            listeners['session/event'](sess, { type: 'assistant/message', data: { turn: 't1', step: 1, message: { role: 'assistant', content: [{ type: 'text', text: box.text }] }, stream: false, usage: {} } });
            listeners['session/event'](sess, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } });
          } } };
      const ctx = { on: (n, f) => { listeners[n] = f; }, logger: { info() {}, warn() {}, error() {} },
        get: (name) => (name === 'sessionController' ? { create: async () => ({ sessionId: 'sess-el' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
          : name === 'workspaceRegistry' ? { list: () => [], create: () => ({ id: 'ws-el' }) }
          : name === 'agents' ? { get: () => agent } : undefined) };
      return { ctx, agent, followups };
    };
    const fuText = (host) => { const fu = host.followups[host.followups.length - 1]; return fu ? String((fu.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')) : ''; };
    const baseCfg = { ownerUin: '1914889390', dryRun: true, proactiveDryRun: false, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 };

    // ---- 器官级·金星伴月验收：自习登记 → 次晨窗内主动敲主人（无需他设约定） ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const box = { text: ['看了明早的天象预报，最有意思的是金星伴月，已经存进记忆了。', '话题：明早的金星伴月', '早起：2026-11-07 05:15 金星伴月'].join('\n') };
      const host = makeHost(box);
      let clock = new Date(2026, 10, 6, 13, 0).getTime();
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => new Date(clock), config: { ...baseCfg } });
      await organ.lifeTick();
      const st = organ.status();
      check('器官·登记：status.sleep 形状（基础窗 23:00–08:00、今晚实际窗在位、浮动在界内）', st.sleep?.baseWindow?.start === '23:00' && st.sleep?.baseWindow?.end === '08:00' && !!st.sleep?.tonightEffective?.start && Math.abs(st.sleep?.driftMin ?? 99) <= 20, JSON.stringify(st.sleep));
      check('器官·登记：早起事件进 status.sleep.wakeEvents + 落盘 qq-state.json', st.sleep?.wakeEvents?.length === 1 && st.sleep.wakeEvents[0].label === '金星伴月'
        && JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8')).lifeWakeEvents?.length === 1, JSON.stringify(st.sleep?.wakeEvents));
      check('器官·登记：status.life 带待聊话题文本 + 下课说明 + 名册 5 条', Array.isArray(st.life?.pendingTopicTexts) && st.life.pendingTopicTexts.includes('明早的金星伴月') && typeof st.life?.nextDueHint === 'string' && st.life.nextDueHint.length > 0 && st.life?.roster?.length === 5, JSON.stringify(st.life?.roster?.map((r) => r.id)));
      clock = new Date(2026, 10, 7, 4, 30).getTime();
      const earlyTick = await organ.proactiveTick();
      check('器官·窗外：04:30（唤醒窗未开）主动仍被安静时段压住', earlyTick.skipped === 'quiet-hours' && ft.sentTo('1914889390').length === 0, `skipped=${earlyTick.skipped}`);
      box.text = '爸爸快看，金星伴月出来了！';
      clock = new Date(2026, 10, 7, 5, 5).getTime();
      const wakeTick = await organ.proactiveTick();
      check('器官·窗内：05:05 她自己醒来敲主人（fired=1、真发 1 条）', wakeTick.fired === 1 && ft.sentTo('1914889390').length === 1, `fired=${wakeTick.fired}`);
      check('器官·窗内：注入缘由是她自定的早起事件（带标签）', fuText(host).includes('自定早起事件') && fuText(host).includes('金星伴月'), fuText(host).slice(0, 140));
      const stFile = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('器官·窗内：敲过落账 knockedAt + 不计无回应唠叨账', !!stFile.lifeWakeEvents?.[0]?.knockedAt && !organ.status().proactive.unanswered['1914889390'], JSON.stringify(stFile.lifeWakeEvents));
      const againTick = await organ.proactiveTick();
      check('器官·窗内：同窗第二拍不重敲（fired=0、仍只发过 1 条）', againTick.fired === 0 && ft.sentTo('1914889390').length === 1, `fired=${againTick.fired}`);
      organ.dispose();
    }

    // ---- 器官级·自习豁免：唤醒窗内能开课、深夜无窗仍睡 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const box = { text: '早起：2026-11-07 05:15 金星伴月' };
      const host = makeHost(box);
      let clock = new Date(2026, 10, 6, 13, 0).getTime();
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => new Date(clock), config: { ...baseCfg } });
      await organ.lifeTick(); // 登记早起事件（这一课本身在白天）
      clock = new Date(2026, 10, 7, 3, 0).getTime();
      await organ.lifeTick();
      let stFile = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('器官·自习：03:00 深夜（事件窗未开）→ life-quiet-hours，不开课', stFile.life?.lastTick?.skipped === 'life-quiet-hours', JSON.stringify(stFile.life?.lastTick));
      box.text = '清晨翻了翻新闻。\n话题：清晨的话题';
      clock = new Date(2026, 10, 7, 5, 20).getTime();
      await organ.lifeTick();
      stFile = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('器官·自习：05:20 唤醒窗内 → 开课成功（新一天计数 1）', organ.status().life.todayCount === 1 && stFile.life?.lastTick?.skipped === '', JSON.stringify(stFile.life?.lastTick));
      organ.dispose();
    }

    // ---- 器官级·约定穿透不受浮动影响：全天窗（00:00–23:59）正午仍睡着、约定照发 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const box = { text: '来了来了，这就叫你。' };
      const host = makeHost(box);
      const clock = new Date(2026, 10, 6, 12, 0);
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [{ uin: '1914889390', text: '约定：中午叫醒暗号', reason: '自测' }], nowFn: () => new Date(clock), config: { ...baseCfg } });
      organ.params.set({ quietHoursStart: '00:00', quietHoursEnd: '23:59' });
      check('器官·约定：全天窗下正午仍在（弹性）安静时段内', qqMod.inQuietHours(organ.params.params, clock) === true);
      const tick = await organ.proactiveTick();
      check('器官·约定：安静时段内约定照常真发（浮动不削弱穿透）', tick.fired === 1 && ft.sentTo('1914889390').length === 1, `fired=${tick.fired}`);
      organ.dispose();
    }

    // ---- 面板：页面含「她的生活」区块 + /api/qq 带出 sleep/life 数据 ----
    {
      const panelMod = await import('../../packages/dsh-plugin/src/panel.ts');
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => new Date(2026, 10, 6, 13, 0), config: { ...baseCfg } });
      const hooks = { status: () => organ.status(), setDryRun: (v) => organ.setDryRun(v), setProactiveDryRun: (v) => organ.setProactiveDryRun(v),
        whitelistAdd: () => ({ ok: true }), whitelistRemove: () => ({ ok: true }), promoteIgnored: () => ({ ok: true }), setParams: (p) => ({ ok: true, params: organ.params.set(p || {}) }) };
      const routes = [];
      const mockCtx = { webServer: { register: (r) => { routes.push(r); return () => {}; } }, logger: { info() {}, warn() {}, error() {} }, on() {}, inject() {} };
      panelMod.startDshPanel({ core, ctx: mockCtx, dataDir: dir, log: () => {}, panelToken: 'tok19', qq: hooks });
      const route = routes.find((r) => r.path === '/yishu');
      const callRoute = (method, path, headers = {}) => new Promise((resolve) => {
        const res = { code: 0, body: '', writeHead(c) { this.code = c; }, end(b) { this.body = b || ''; resolve(this); } };
        const req = { method, url: path, headers, on: () => {} };
        route.handler(req, res);
      });
      const page = await callRoute('GET', '/yishu/');
      check('面板页：含「她的生活」区块与作息/自习控件接线', page.code === 200 && String(page.body).includes('她的生活') && String(page.body).includes('life_qs') && String(page.body).includes('lifeSleepSave') && String(page.body).includes('life_enabled') && String(page.body).includes('器官名册'), `code=${page.code}`);
      const apiR = await callRoute('GET', '/yishu/api/qq', { 'x-yishu-token': 'tok19' });
      const sj = JSON.parse(apiR.body || '{}');
      check('面板 API：/api/qq 带出 sleep.tonightEffective 与 life.roster/pendingTopicTexts', apiR.code === 200 && !!sj.sleep?.tonightEffective && Array.isArray(sj.life?.roster) && Array.isArray(sj.life?.pendingTopicTexts), String(apiR.body).slice(0, 120));
      organ.dispose();
    }
    await sleep(10);
  } catch (e) {
    check('弹性作息测试异常', false, String((e && e.message) || e));
  }
}

// ============ 测试 20：加权作息（约定最重 / 情感临场顺延 / 兴趣与疲劳 / 噪声垫底） ============
async function testWeightedSleep() {
  section(20, '加权作息：静态加权偏移（约定→补时长→兴趣/疲劳→噪声，落盘不抖）/ 情感临场顺延（睡前聊得开心晚睡 ≤30 分）/ prospectiveCache 喂约定 / status 与面板「今晚为什么这个点」');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const qqMod = await import('../../packages/dsh-plugin/src/qq.ts');
    const P = (over = {}) => qqMod.clampQqParams(over);
    const CS = (over = {}) => qqMod.computeSleepShifts({ dayKey: '2026-11-06', quietStart: '23:00', quietEnd: '08:00', driftMin: 0, weightsEnabled: true, ...over });
    const sumF = (r) => r.factors.reduce((s, f) => s + f.startMin, 0);
    const sumE = (r) => r.factors.reduce((s, f) => s + f.endMin, 0);

    // ---- computeSleepShifts：关 = 旧行为 / 噪声折半 ----
    const off = qqMod.computeSleepShifts({ dayKey: '2026-11-06', quietStart: '23:00', quietEnd: '08:00', driftMin: 13, weightsEnabled: false, morningAppts: [{ atMin: 330, label: 'x' }] });
    check('加权关：整窗按原漂移平移 + 无因子（group 19 旧行为逐字等价，连约定也不理）', off.startMin === 13 && off.endMin === 13 && off.factors.length === 0, JSON.stringify(off));
    check('参数：sleepWeightsEnabled 默认开、手改关可关', P().sleepWeightsEnabled === true && P({ sleepWeightsEnabled: false }).sleepWeightsEnabled === false);
    const n0 = CS();
    check('无事之夜 + 零漂移 → 零偏移零因子', n0.startMin === 0 && n0.endMin === 0 && n0.factors.length === 0, JSON.stringify(n0));
    const n18 = CS({ driftMin: 18 });
    check('噪声：漂移 18 折半为 9（起止同挪、只记一条噪声因子）', n18.startMin === 9 && n18.endMin === 9 && n18.factors.length === 1 && n18.factors[0].key === 'noise', JSON.stringify(n18));
    check('噪声：漂移 −20 → −10（钳在 ±10）', CS({ driftMin: -20 }).startMin === -10 && CS({ driftMin: -20 }).endMin === -10);

    // ---- 金星场景（验收写死）：约定 05:30 → 醒点 05:20、入睡 22:30 ----
    const venus = CS({ morningAppts: [{ atMin: 330, label: '叫醒看金星伴月' }] });
    check('金星场景：endMin = −160（醒点 05:20）、startMin = −30（入睡 22:30）、时长 6h50 ≥ 保底', venus.endMin === -160 && venus.startMin === -30 && (540 + venus.endMin - venus.startMin) === 410, JSON.stringify(venus));
    check('金星场景：factors 第一条是约定（endMin −160）、第二条是补觉（startMin −30）', venus.factors[0]?.key === 'appointment' && venus.factors[0].endMin === -160 && venus.factors[0].note.includes('金星伴月') && venus.factors[1]?.key === 'makeup' && venus.factors[1].startMin === -30, JSON.stringify(venus.factors.map((f) => f.key)));

    // ---- 约定与早起事件去重：只扣一次、取最早、标签优先约定 ----
    const dedup = CS({ morningAppts: [{ atMin: 330, label: '叫醒看金星伴月' }], morningWakeEvents: [{ atMin: 315, label: '金星伴月' }] });
    const dedupCommit = dedup.factors.filter((f) => f.key === 'appointment' || f.key === 'wake-event');
    check('去重：早起 05:15 + 约定 05:30 → 只算一次（按 05:15 扣、endMin −175）、标签用约定的', dedupCommit.length === 1 && dedup.endMin === -175 && dedupCommit[0].key === 'appointment' && dedupCommit[0].note.includes('叫醒看金星伴月'), JSON.stringify(dedup.factors));
    const wakeOnly = CS({ morningWakeEvents: [{ atMin: 315, label: '金星伴月' }] });
    check('只有早起事件：因子 key = wake-event、endMin −175', wakeOnly.factors[0]?.key === 'wake-event' && wakeOnly.endMin === -175, JSON.stringify(wakeOnly.factors));
    const twoFar = CS({ morningAppts: [{ atMin: 330, label: '甲' }, { atMin: 500, label: '乙' }] });
    check('两件相距远的约定：只按最早一件推醒点（其余不叠加扣）', twoFar.endMin === -160 && twoFar.factors.filter((f) => f.key === 'appointment').length === 1, JSON.stringify(twoFar));

    // ---- 约定筛选边界 ----
    check('约定晚于基础醒点（08:30，目标 08:20 仍晚于 08:00）→ 零贡献不记因子', CS({ morningAppts: [{ atMin: 510, label: '晚' }] }).factors.length === 0);
    check('约定出界：02:30（<03:00）与 09:30（>醒点+60）都被筛掉', CS({ morningAppts: [{ atMin: 150, label: 'a' }] }).factors.length === 0 && CS({ morningAppts: [{ atMin: 570, label: 'b' }] }).factors.length === 0);
    const clamped = CS({ morningAppts: [{ atMin: 185, label: '寅时有约' }] });
    check('总钳：约定 03:05 → endMin 钳到 −240（醒点 04:00）、补时长+保底拉锯后 startMin 钳到 −75', clamped.endMin === -240 && clamped.startMin === -75, JSON.stringify(clamped));
    const floored = qqMod.computeSleepShifts({ dayKey: '2026-11-06', quietStart: '23:00', quietEnd: '06:00', driftMin: 0, weightsEnabled: true, morningAppts: [{ atMin: 300, label: '五点有约' }] });
    check('保底拉锯：基础窗仅 7h、约定 05:00 → 补时长 −30 再拉 10，睡满恰好 390 分钟', floored.endMin === -70 && floored.startMin === -40 && (420 + floored.endMin - floored.startMin) === 390, JSON.stringify(floored));

    // ---- 兴趣 / 疲劳 ----
    const interest = CS({ pendingTopicsCount: 3 });
    check('兴趣：待聊话题 ≥3 → 入睡 +10（一条 interest 因子）', interest.startMin === 10 && interest.factors.some((f) => f.key === 'interest' && f.startMin === 10), JSON.stringify(interest.factors));
    check('兴趣：话题只有 2 条 → 不推', CS({ pendingTopicsCount: 2 }).factors.length === 0);
    const fatigue = CS({ studyTodayCount: 2, studyPerDay: 2 });
    check('疲劳：今日自习学满（2/2）→ 入睡 −10', fatigue.startMin === -10 && fatigue.factors.some((f) => f.key === 'fatigue' && f.startMin === -10), JSON.stringify(fatigue.factors));
    check('疲劳：每日上限为 0（不学）→ 不推；没学满 → 不推', CS({ studyTodayCount: 0, studyPerDay: 0 }).factors.length === 0 && CS({ studyTodayCount: 1, studyPerDay: 2 }).factors.length === 0);
    const both = CS({ pendingTopicsCount: 5, studyTodayCount: 2, studyPerDay: 2 });
    check('兴趣与疲劳可叠加：+10 与 −10 并存、净入睡偏移 0', both.startMin === 0 && both.factors.some((f) => f.key === 'interest') && both.factors.some((f) => f.key === 'fatigue'), JSON.stringify(both.factors));

    // ---- 因子账恒等：totals = 因子之和、恒在总钳内 ----
    const scenarios = [venus, dedup, clamped, floored, both, CS({ driftMin: -17, pendingTopicsCount: 4, morningAppts: [{ atMin: 400, label: 'x' }] })];
    check('因子账：六个场景 totals 恒等于因子逐项之和且在总钳 [−75,40] / [−240,30] 内', scenarios.every((r) => sumF(r) === r.startMin && sumE(r) === r.endMin && r.startMin >= -75 && r.startMin <= 40 && r.endMin >= -240 && r.endMin <= 30), JSON.stringify(scenarios.map((r) => [r.startMin, r.endMin])));

    // ---- extractMorningCommitments：按目标清晨那天提取、坏条目忽略 ----
    const ext = qqMod.extractMorningCommitments({ startDay: new Date(2026, 10, 6), endDayOffset: 1,
      prospective: [
        { atISO: new Date(2026, 10, 7, 5, 30).toISOString(), content: '约定：叫醒看金星伴月' },
        { atISO: new Date(2026, 10, 8, 5, 30).toISOString(), content: '约定：后天的' },
        { atISO: 'not-a-date', content: '约定：坏时间' },
        { atISO: new Date(2026, 10, 6, 23, 30).toISOString(), content: '约定：今晚的（不是明早）' },
      ],
      wakeEvents: [
        { at: new Date(2026, 10, 7, 5, 15).toISOString(), label: '金星伴月', createdAt: new Date(2026, 10, 6, 13, 0).toISOString(), knockedAt: null },
        { at: new Date(2026, 10, 9, 5, 15).toISOString(), label: '大后天的', createdAt: new Date(2026, 10, 6, 13, 0).toISOString(), knockedAt: null },
      ] });
    check('提取：次日清晨的约定进列表（atMin 330、前缀剥掉）、别的日子/坏时间被忽略', ext.appointments.length === 1 && ext.appointments[0].atMin === 330 && ext.appointments[0].label === '叫醒看金星伴月', JSON.stringify(ext.appointments));
    check('提取：次日清晨的早起事件进列表（atMin 315）', ext.wakeEvents.length === 1 && ext.wakeEvents[0].atMin === 315 && ext.wakeEvents[0].label === '金星伴月', JSON.stringify(ext.wakeEvents));

    // ---- nextSleepDefer（纯函数）：睡前热聊 → 顺延，封顶/出区/跨日 ----
    const start = new Date(2026, 10, 6, 22, 57);
    const D = (over = {}) => qqMod.nextSleepDefer({ current: null, startDayKey: '2026-11-06', windowStartAt: start, now: new Date(2026, 10, 6, 22, 40), lastTurnAtMs: new Date(2026, 10, 6, 22, 35).getTime(), weightsEnabled: true, ...over });
    check('顺延：入睡前窗口内 + 5 分钟前刚聊过 → +15', D().minutes === 15);
    check('顺延：连续第二拍 → 30；第三拍封顶仍 30', D({ current: { dayKey: '2026-11-06', minutes: 15 }, now: new Date(2026, 10, 6, 22, 45), lastTurnAtMs: new Date(2026, 10, 6, 22, 40).getTime() }).minutes === 30
      && D({ current: { dayKey: '2026-11-06', minutes: 30 }, now: new Date(2026, 10, 6, 22, 50), lastTurnAtMs: new Date(2026, 10, 6, 22, 45).getTime() }).minutes === 30);
    check('顺延：最近一轮是 20 分钟前（不算正聊着）→ 不延', D({ lastTurnAtMs: new Date(2026, 10, 6, 22, 20).getTime() }).minutes === 0);
    check('顺延：没有任何会话记录 → 不延', D({ lastTurnAtMs: null }).minutes === 0);
    check('顺延：已过入睡点 +45 分钟 → 不再延（保住已有 15，不新增）', D({ current: { dayKey: '2026-11-06', minutes: 15 }, now: new Date(2026, 10, 6, 23, 43), lastTurnAtMs: new Date(2026, 10, 6, 23, 42).getTime() }).minutes === 15);
    check('顺延：入睡点前 31 分钟（窗口外）→ 不延', D({ now: new Date(2026, 10, 6, 22, 26), lastTurnAtMs: new Date(2026, 10, 6, 22, 25).getTime() }).minutes === 0);
    const rolled = D({ current: { dayKey: '2026-11-05', minutes: 30 }, now: new Date(2026, 10, 6, 12, 0), lastTurnAtMs: null });
    check('顺延：跨窗口起始日 → 换新账清零', rolled.dayKey === '2026-11-06' && rolled.minutes === 0, JSON.stringify(rolled));
    check('顺延：加权关 → 恒 0（哪怕正热聊）', D({ weightsEnabled: false }).minutes === 0);

    // ---- 窗口合成（ctx 注入）：shifts 改窗、defer 只推入睡侧、抛错降级 ----
    const ctxV = { shiftsFor: (k) => (k === '2026-11-06' ? venus : null), deferFor: () => 0 };
    const wV = qqMod.effectiveQuietWindow(P(), new Date(2026, 10, 6, 12, 0), ctxV);
    check('合成：金星 shifts → 今晚 22:30 睡、明早 05:20 起（start/endShiftMin 如实带出）', !!wV && wV.start === '2026-11-06 22:30' && wV.end === '2026-11-07 05:20' && wV.startShiftMin === -30 && wV.endShiftMin === -160, JSON.stringify(wV && { s: wV.start, e: wV.end }));
    check('合成边界：22:29 未睡 / 22:30 睡 / 05:19 睡 / 05:20 醒', qqMod.inQuietHours(P(), new Date(2026, 10, 6, 22, 29), ctxV) === false && qqMod.inQuietHours(P(), new Date(2026, 10, 6, 22, 30), ctxV) === true && qqMod.inQuietHours(P(), new Date(2026, 10, 7, 5, 19), ctxV) === true && qqMod.inQuietHours(P(), new Date(2026, 10, 7, 5, 20), ctxV) === false);
    const ctxD = { shiftsFor: ctxV.shiftsFor, deferFor: () => 30 };
    const wD = qqMod.effectiveQuietWindow(P(), new Date(2026, 10, 6, 12, 0), ctxD);
    check('合成：defer +30 只推入睡点（23:00 睡、醒点仍 05:20、deferMin 如实带出）', !!wD && wD.start === '2026-11-06 23:00' && wD.end === '2026-11-07 05:20' && wD.deferMin === 30 && qqMod.inQuietHours(P(), new Date(2026, 10, 6, 22, 45), ctxD) === false && qqMod.inQuietHours(P(), new Date(2026, 10, 6, 23, 0), ctxD) === true, JSON.stringify(wD && { s: wD.start, e: wD.end }));
    const ctxBoom = { shiftsFor: () => { throw new Error('boom'); } };
    const wB = qqMod.effectiveQuietWindow(P(), new Date(2026, 10, 6, 12, 0), ctxBoom);
    const drift6 = qqMod.sleepDriftMinutes('2026-11-06');
    check('合成降级：shiftsFor 抛错 → 静默回退纯漂移窗（不许把作息算崩）', !!wB && wB.driftMin === drift6 && wB.startShiftMin === drift6, JSON.stringify(wB && { d: wB.driftMin }));
    const life0 = { day: '2026-11-06', count: 0, lastAt: null };
    const ctxS0 = { shiftsFor: () => CS(), deferFor: () => 0 };
    const ctxS30 = { shiftsFor: () => CS(), deferFor: () => 30 };
    check('自习判定吃同一口径：23:15 无 defer 时在睡（life-quiet-hours）、defer 30 后她还醒着可开课', qqMod.lifeSkipReason({ params: P(), now: new Date(2026, 10, 6, 23, 15), life: life0, hostAvailable: true, sleepCtx: ctxS0 }) === 'life-quiet-hours' && qqMod.lifeSkipReason({ params: P(), now: new Date(2026, 10, 6, 23, 15), life: life0, hostAvailable: true, sleepCtx: ctxS30 }) === null);

    // ---- 器官脚手架（与 19 组同款） ----
    class FakeTransport {
      constructor() { this.calls = []; this.handler = null; }
      start(h) { this.handler = h; }
      async call(action, params) { this.calls.push({ action, params }); if (action === 'get_login_info') return { user_id: 909600557, nickname: '柴可猪斯基' }; return { message_id: 1 }; }
      isConnected() { return true; }
      botUin() { return '909600557'; }
      dispose() {}
      emit(e) { if (this.handler) this.handler(e); }
      sentTo(uin, action = 'send_private_msg') { return this.calls.filter((c) => c.action === action && String(c.params?.user_id) === String(uin)); }
    }
    const makeHost = (box) => {
      const listeners = {};
      const followups = [];
      const agent = { session: { id: 'sess-ws' }, followups,
        ctx: { systemPrompt: { context: () => () => {} }, tools: { register: () => () => {} } },
        followup: async (m) => { followups.push(m);
          const sess = { header: { id: 'sess-ws' } };
          if (listeners['session/event']) {
            listeners['session/event'](sess, { type: 'assistant/message', data: { turn: 't1', step: 1, message: { role: 'assistant', content: [{ type: 'text', text: box.text }] }, stream: false, usage: {} } });
            listeners['session/event'](sess, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } });
          } } };
      const ctx = { on: (n, f) => { listeners[n] = f; }, logger: { info() {}, warn() {}, error() {} },
        get: (name) => (name === 'sessionController' ? { create: async () => ({ sessionId: 'sess-ws' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
          : name === 'workspaceRegistry' ? { list: () => [], create: () => ({ id: 'ws-ws' }) }
          : name === 'agents' ? { get: () => agent } : undefined) };
      return { ctx, agent, followups };
    };
    const baseCfg = { ownerUin: '1914889390', dryRun: true, proactiveDryRun: false, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 };
    const hmOf = (s) => { const m = /(\d{2}):(\d{2})$/.exec(s); return Number(m[1]) * 60 + Number(m[2]); };
    const noise6 = Math.trunc(drift6 / 2);

    // ---- 器官级·约定端到端：core 约定 → tick 刷缓存 → 今晚作息被推 + 落盘 + 不抖 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const host = makeHost({ text: '好' });
      const clock = new Date(2026, 10, 6, 13, 0);
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => new Date(clock), config: { ...baseCfg } });
      core.addProspective({ content: '约定：叫醒看金星伴月', trigger: { type: 'time', spec: { at: new Date(2026, 10, 7, 5, 30).toISOString() } }, category: 'outbound', person_id: 'qq_1914889390' });
      await organ.proactiveTick();
      const st = organ.status();
      check('器官·约定：status.sleep.shifts 第一条是约定、endMin = −160 + 噪声、startMin = −30 + 噪声', st.sleep?.shifts?.factors?.[0]?.key === 'appointment' && st.sleep.shifts.endMin === -160 + noise6 && st.sleep.shifts.startMin === -30 + noise6, JSON.stringify(st.sleep?.shifts));
      check('器官·约定：今晚实际醒点被推到 05:20+噪声（次日 05:17）', !!st.sleep?.tonightEffective && st.sleep.tonightEffective.end.startsWith('2026-11-07') && hmOf(st.sleep.tonightEffective.end) === 480 - 160 + noise6, JSON.stringify(st.sleep?.tonightEffective));
      const sf1 = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('器官·约定：prospectiveCache（1 条）与 sleepShifts（带指纹）都落盘', sf1.prospectiveCache?.items?.length === 1 && !!sf1.sleepShifts?.['2026-11-06']?.fingerprint, JSON.stringify(Object.keys(sf1.sleepShifts || {})));
      const computedAt1 = sf1.sleepShifts['2026-11-06'].computedAt;
      organ.status();
      const sf2 = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('器官·约定：指纹未变不重算（一夜不抖）——二刷 status 后 computedAt 不变', sf2.sleepShifts?.['2026-11-06']?.computedAt === computedAt1, `${computedAt1} → ${sf2.sleepShifts?.['2026-11-06']?.computedAt}`);
      organ.params.set({ sleepWeightsEnabled: false });
      const stOff = organ.status();
      check('器官·关加权：shifts 变 null、今晚窗退回纯漂移（起点 = 23:00 + 当日漂移）', stOff.sleep?.shifts === null && !!stOff.sleep?.tonightEffective && hmOf(stOff.sleep.tonightEffective.start) === 1380 + drift6, JSON.stringify(stOff.sleep?.tonightEffective));
      organ.dispose();
    }

    // ---- 器官级·情感顺延端到端：睡前热聊三拍 → +30、入睡点实推、跨日清零 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost({ text: '还没睡呀，陪你聊会儿。' });
      let clock = new Date(2026, 10, 6, 22, 40).getTime();
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [{ uin: '1914889390', text: '睡前聊聊', reason: '自测' }], nowFn: () => new Date(clock), config: { ...baseCfg } });
      const t1 = await organ.proactiveTick();
      check('器官·顺延：第一拍她主动开口（未到睡点）、此时尚无顺延（维护时还没人聊过）', t1.fired === 1 && organ.status().sleep.deferMin === 0, `fired=${t1.fired}`);
      clock = new Date(2026, 10, 6, 22, 45).getTime();
      await organ.proactiveTick();
      check('器官·顺延：聊起来后第二拍 → deferMin 15', organ.status().sleep.deferMin === 15, JSON.stringify(organ.status().sleep.deferMin));
      clock = new Date(2026, 10, 6, 22, 50).getTime();
      await organ.proactiveTick();
      check('器官·顺延：第三拍 → deferMin 30（封顶）', organ.status().sleep.deferMin === 30);
      clock = new Date(2026, 10, 6, 22, 55).getTime();
      await organ.proactiveTick();
      check('器官·顺延：第四拍不再加（仍 30）', organ.status().sleep.deferMin === 30);
      clock = new Date(2026, 10, 6, 23, 5).getTime();
      check('器官·顺延：23:05（已过原入睡点 22:57、未到顺延点 23:27）→ 她还醒着', organ.status().sleep.inQuietNow === false);
      clock = new Date(2026, 10, 6, 23, 30).getTime();
      check('器官·顺延：23:30（过了顺延点）→ 她睡了', organ.status().sleep.inQuietNow === true);
      const sfD = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('器官·顺延：sleepDefer 落盘（起始日 + 30 分钟）', sfD.sleepDefer?.dayKey === '2026-11-06' && sfD.sleepDefer?.minutes === 30, JSON.stringify(sfD.sleepDefer));
      clock = new Date(2026, 10, 7, 12, 0).getTime();
      await organ.proactiveTick();
      check('器官·顺延：次日中午一拍 → 今晚新账 deferMin 归 0', organ.status().sleep.deferMin === 0, JSON.stringify(organ.status().sleep.deferMin));
      organ.dispose();
    }

    // ---- 面板：作息卡含因子清单与加权开关、API 带出 shifts/deferMin ----
    {
      const panelMod = await import('../../packages/dsh-plugin/src/panel.ts');
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => new Date(2026, 10, 6, 13, 0), config: { ...baseCfg } });
      const hooks = { status: () => organ.status(), setDryRun: (v) => organ.setDryRun(v), setProactiveDryRun: (v) => organ.setProactiveDryRun(v),
        whitelistAdd: () => ({ ok: true }), whitelistRemove: () => ({ ok: true }), promoteIgnored: () => ({ ok: true }), setParams: (p) => ({ ok: true, params: organ.params.set(p || {}) }) };
      const routes = [];
      const mockCtx = { webServer: { register: (r) => { routes.push(r); return () => {}; } }, logger: { info() {}, warn() {}, error() {} }, on() {}, inject() {} };
      panelMod.startDshPanel({ core, ctx: mockCtx, dataDir: dir, log: () => {}, panelToken: 'tok20', qq: hooks });
      const route = routes.find((r) => r.path === '/yishu');
      const callRoute = (method, path, headers = {}) => new Promise((resolve) => {
        const res = { code: 0, body: '', writeHead(c) { this.code = c; }, end(b) { this.body = b || ''; resolve(this); } };
        const req = { method, url: path, headers, on: () => {} };
        route.handler(req, res);
      });
      const page = await callRoute('GET', '/yishu/');
      check('面板页：作息卡含「今晚为什么这个点」因子清单 + 加权作息开关接线', page.code === 200 && String(page.body).includes('今晚为什么这个点') && String(page.body).includes('life_weights') && String(page.body).includes('sleepWeightsEnabled'), `code=${page.code}`);
      const apiR = await callRoute('GET', '/yishu/api/qq', { 'x-yishu-token': 'tok20' });
      const sj = JSON.parse(apiR.body || '{}');
      check('面板 API：/api/qq 的 sleep 带出 shifts 与 deferMin 字段', apiR.code === 200 && !!sj.sleep && 'shifts' in sj.sleep && 'deferMin' in sj.sleep, String(apiR.body).slice(0, 120));
      organ.dispose();
    }
    await sleep(10);
  } catch (e) {
    check('加权作息测试异常', false, String((e && e.message) || e));
  }
}

// ============ 测试 21：内在生活引擎（她自己的一天：需求向量推进 / 需求驱动活动 / 社会时钟 / 状态白话进语境） ============
async function testNeedsEngine() {
  section(21, '内在生活引擎：需求向量按真实时间推进（睡眠结算/短觉惩罚/午后低谷/餐前加速）/ 事件打点与心情日封顶 / 需求驱动活动（吃饭记账/无聊多学/想聊开口/累了休息，护栏不绕）/ 社会时钟 2026 节假日表 / 状态白话进每轮语境 / 面板状态卡');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const qqMod = await import('../../packages/dsh-plugin/src/qq.ts');
    const approx = (a, b, tol = 0.6) => Math.abs(a - b) <= tol;
    // 睡眠窗桩：23:00–08:00（与默认参数一致），sleepingAt 返回覆盖窗
    const winSleep = (startH, startM, endH, endM) => (d) => {
      const mins = d.getHours() * 60 + d.getMinutes();
      const s = startH * 60 + startM, e = endH * 60 + endM;
      if (mins >= s || mins < e) {
        const start = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (mins < e ? 1 : 0), startH, startM);
        const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1, endH, endM);
        return { startMs: start.getTime(), endMs: end.getTime() };
      }
      return null;
    };
    const ctxOf = (sleepingAt, dt = 'workday') => ({ sleepingAt, dayTypeAt: () => dt });
    const N = (over = {}) => ({ energy: 50, sleepiness: 50, hunger: 50, boredom: 50, social: 50, mood: 0, updatedAt: '', ...over });
    const T = (y, mo, d, h, mi = 0) => new Date(y, mo, d, h, mi).getTime();

    // ---- dayTypeOf：2026 官方表（国办发明电〔2025〕7号） ----
    check('日型：2026-01-01 元旦 → holiday（名 元旦）', qqMod.dayTypeOf('2026-01-01') === 'holiday' && qqMod.holidayNameOf('2026-01-01') === '元旦');
    check('日型：2026-02-17 春节期间 → holiday（名 春节）', qqMod.dayTypeOf('2026-02-17') === 'holiday' && qqMod.holidayNameOf('2026-02-17') === '春节');
    check('日型：2026-10-03 国庆 → holiday；2026-10-08（周四）假期外 → workday', qqMod.dayTypeOf('2026-10-03') === 'holiday' && qqMod.dayTypeOf('2026-10-08') === 'workday');
    check('日型：调休周六 2026-10-10 → makeup-workday（她认调休）；调休周日 2026-01-04 / 2026-09-20 同', qqMod.dayTypeOf('2026-10-10') === 'makeup-workday' && qqMod.dayTypeOf('2026-01-04') === 'makeup-workday' && qqMod.dayTypeOf('2026-09-20') === 'makeup-workday');
    check('日型：普通周六 2026-11-07 → weekend；周五 2026-11-06 → workday', qqMod.dayTypeOf('2026-11-07') === 'weekend' && qqMod.dayTypeOf('2026-11-06') === 'workday');
    check('日型：表外年份回退星期规则（2027-01-02 周六 → weekend）', qqMod.dayTypeOf('2027-01-02') === 'weekend');

    // ---- advanceNeeds：整夜睡眠结算（22:00 → 次日 08:15） ----
    const night = qqMod.advanceNeeds(
      N({ energy: 40, sleepiness: 60, hunger: 50, boredom: 30, social: 30, mood: 10 }),
      T(2026, 10, 6, 22, 0), T(2026, 10, 7, 8, 15), ctxOf(winSleep(23, 0, 8, 0)));
    check('推进·整夜：睡满 9 小时 → 精力 99（醒后 15 分钟 −1）、困意 ≈1.4（睡光后晨间 +5.5/h 回涨一点）', night.energy === 99 && approx(night.sleepiness, 1.375), JSON.stringify(night));
    check('推进·整夜：无聊/社交睡眠中冻结（只涨醒着的那 1.25 小时）', approx(night.boredom, 38.75) && approx(night.social, 36.25), `boredom=${night.boredom}, social=${night.social}`);
    check('推进·整夜：饥饿整夜也在涨（睡前 59 + 睡中 27 + 晨 2.25 ≈ 88.25）、心情归 0、updatedAt 到位', approx(night.hunger, 88.25) && night.mood === 0 && night.updatedAt === new Date(T(2026, 10, 7, 8, 15)).toISOString(), `hunger=${night.hunger}`);

    // ---- advanceNeeds：短觉惩罚（350 分钟的夜，线性插值） ----
    const short = qqMod.advanceNeeds(
      N({ energy: 50, sleepiness: 50, hunger: 20, boredom: 10, social: 10 }),
      T(2026, 10, 6, 23, 0), T(2026, 10, 7, 6, 0), ctxOf(winSleep(23, 30, 5, 20)));
    check('推进·短觉：350 分钟夜 → 醒来精力被钳（≈94.9，不是睡满的 100）、困意留底（≈5.3，不是 0）', approx(short.energy, 94.9) && approx(short.sleepiness, 5.3), `energy=${short.energy}, sleepiness=${short.sleepiness}`);
    const full410 = qqMod.advanceNeeds(
      N({ energy: 40, sleepiness: 60, hunger: 50, boredom: 30, social: 30 }),
      T(2026, 10, 6, 22, 0), T(2026, 10, 7, 6, 30), ctxOf(winSleep(23, 0, 5, 50)));
    check('推进·短觉边界：410 分钟（6h50，今晚线上的约定夜）→ 不触发惩罚（精力 ≥98）', full410.energy >= 98, `energy=${full410.energy}`);

    // ---- advanceNeeds：午后低谷 / 餐前加速 / 周末无聊加成 / 钳制 ----
    const dip = qqMod.advanceNeeds(N({ energy: 80 }), T(2026, 10, 6, 12, 0), T(2026, 10, 6, 16, 0), ctxOf(() => null));
    check('推进·午后低谷：12→16 点精力 −22（13–15 点 −7/h）', dip.energy === 58, `energy=${dip.energy}`);
    const preMeal = qqMod.advanceNeeds(N({ hunger: 20 }), T(2026, 10, 6, 10, 0), T(2026, 10, 6, 11, 0), ctxOf(() => null));
    const normalH = qqMod.advanceNeeds(N({ hunger: 20 }), T(2026, 10, 6, 9, 0), T(2026, 10, 6, 10, 0), ctxOf(() => null));
    check('推进·餐前加速：10–11 点（午餐前一小时）饥饿 +14；9–10 点只 +9', preMeal.hunger === 34 && normalH.hunger === 29, `${preMeal.hunger} / ${normalH.hunger}`);
    const wkBoredom = qqMod.advanceNeeds(N({ boredom: 10 }), T(2026, 10, 7, 10, 0), T(2026, 10, 7, 12, 0), ctxOf(() => null, 'weekend'));
    check('推进·休息日：无聊涨速 ×1.2（2 小时 +16.8）', approx(wkBoredom.boredom, 26.8, 0.05), `boredom=${wkBoredom.boredom}`);
    const clampedN = qqMod.advanceNeeds(N({ hunger: 98, mood: -49 }), T(2026, 10, 6, 10, 0), T(2026, 10, 6, 12, 0), ctxOf(() => null));
    check('推进·钳制：饥饿封顶 100、心情只朝 0 缓归（−49 → −45，不翻正）', clampedN.hunger === 100 && clampedN.mood === -45, JSON.stringify(clampedN));

    // ---- applyNeedsEvent：打点与封顶 ----
    const chat1 = qqMod.applyNeedsEvent(N({ social: 60, boredom: 40, energy: 50, mood: 0 }), { kind: 'chat', owner: true, smooth: true });
    check('事件·聊天：社交 −25、无聊 −8、精力 −1、跟主人聊顺利心情 +2', chat1.social === 35 && chat1.boredom === 32 && chat1.energy === 49 && chat1.mood === 2, JSON.stringify(chat1));
    const chatCap = qqMod.applyNeedsEvent(N({ mood: 0 }), { kind: 'chat', owner: true, smooth: true }, 1);
    check('事件·心情日封顶机制：剩余额度 1 时只 +1（日 +10 的执行点）', chatCap.mood === 1);
    const chatGuest = qqMod.applyNeedsEvent(N({ mood: 5 }), { kind: 'chat', owner: false, smooth: true });
    check('事件·非主人聊天：不记心情增益', chatGuest.mood === 5 && chatGuest.social === 25);
    const study2 = qqMod.applyNeedsEvent(N({ energy: 60, boredom: 90, mood: 0 }), { kind: 'study', topics: 2 });
    check('事件·自习（攒下话题）：精力 −6、无聊 −45、心情 +4', study2.energy === 54 && study2.boredom === 45 && study2.mood === 4, JSON.stringify(study2));
    const study0 = qqMod.applyNeedsEvent(N({ boredom: 90, mood: 0 }), { kind: 'study', topics: 0 });
    check('事件·自习（没攒下话题）：无聊只 −35、心情不动', study0.boredom === 55 && study0.mood === 0);
    const mealEv = qqMod.applyNeedsEvent(N({ hunger: 90, energy: 40, mood: 0 }), { kind: 'meal' });
    check('事件·吃饭：饥饿落到 8（不是 0）、精力 +6、心情 +3', mealEv.hunger === 8 && mealEv.energy === 46 && mealEv.mood === 3);
    const moodEv = qqMod.applyNeedsEvent(qqMod.applyNeedsEvent(N({ mood: 0 }), { kind: 'appointment' }), { kind: 'qzone' });
    check('事件·约定登记 / 说说真发：心情各 +3', moodEv.mood === 6);
    const over = qqMod.applyNeedsEvent(qqMod.applyNeedsEvent(N({ mood: 49, social: 5 }), { kind: 'appointment' }), { kind: 'chat', owner: true, smooth: true });
    check('事件·反复打点不越界（心情钳 50、社交钳 0）', over.mood === 50 && over.social === 0, JSON.stringify(over));

    // ---- pickDriveAction：排序 / 阈值 / 餐窗 / 安静恒 null ----
    const pickCtx = (over = {}) => ({ now: new Date(2026, 10, 6, 15, 0), dayType: 'workday', inQuiet: false, mealsToday: [], lateUp: false, ...over });
    check('选择·安静时段恒 null（需求再响也不动）', qqMod.pickDriveAction(N({ boredom: 100, social: 100, hunger: 100, energy: 0 }), pickCtx({ inQuiet: true })) === null);
    check('选择·无聊 85（工作日）→ study（紧迫度 15）', (() => { const p = qqMod.pickDriveAction(N({ boredom: 85 }), pickCtx()); return p && p.action === 'study' && p.urgency === 15; })());
    check('选择·休息日学习阈值 +10：无聊 75 周末 → null；85 → study（紧迫度 5）', qqMod.pickDriveAction(N({ boredom: 75 }), pickCtx({ dayType: 'weekend', now: new Date(2026, 10, 7, 15, 0) })) === null
      && (() => { const p = qqMod.pickDriveAction(N({ boredom: 85 }), pickCtx({ dayType: 'weekend', now: new Date(2026, 10, 7, 15, 0) })); return p && p.action === 'study' && p.urgency === 5; })());
    check('选择·同分身体/社交优先：社交 90 与无聊 85（同为 15）→ social', (() => { const p = qqMod.pickDriveAction(N({ boredom: 85, social: 90 }), pickCtx()); return p && p.action === 'social'; })());
    check('选择·饭点吃饭：12:00 饥饿 100 → meal/午餐（紧迫度 25 胜过无聊 71 的 1）', (() => { const p = qqMod.pickDriveAction(N({ hunger: 100, boredom: 71 }), pickCtx({ now: new Date(2026, 10, 6, 12, 0) })); return p && p.action === 'meal' && p.slot === '午餐' && p.urgency === 25; })());
    check('选择·餐窗拉宽 ±30 分：10:45 已是午餐窗（饥饿 80 → meal）；10:15 还不是（→ null）', (() => { const p = qqMod.pickDriveAction(N({ hunger: 80 }), pickCtx({ now: new Date(2026, 10, 6, 10, 45) })); return p && p.slot === '午餐'; })()
      && qqMod.pickDriveAction(N({ hunger: 80 }), pickCtx({ now: new Date(2026, 10, 6, 10, 15) })) === null);
    check('选择·这餐吃过了不再吃：mealsToday 含午餐 → 12:30 饥饿 90 也不选 meal', qqMod.pickDriveAction(N({ hunger: 90 }), pickCtx({ now: new Date(2026, 10, 6, 12, 30), mealsToday: ['午餐'] })) === null);
    check('选择·累了休息：15:00 精力 10 → rest；09:00 精力 10（上午）→ null', (() => { const p = qqMod.pickDriveAction(N({ energy: 10 }), pickCtx()); return p && p.action === 'rest'; })()
      && qqMod.pickDriveAction(N({ energy: 10 }), pickCtx({ now: new Date(2026, 10, 6, 9, 0) })) === null);
    check('选择·夜宵：22:30 饥饿 90 + 熬夜中（lateUp）→ meal/夜宵；不熬夜 → 无夜宵', (() => { const p = qqMod.pickDriveAction(N({ hunger: 90 }), pickCtx({ now: new Date(2026, 10, 6, 22, 30), lateUp: true })); return p && p.action === 'meal' && p.slot === '夜宵'; })()
      && qqMod.pickDriveAction(N({ hunger: 90 }), pickCtx({ now: new Date(2026, 10, 6, 22, 30), lateUp: false })) === null);
    check('选择·全员平稳 → null', qqMod.pickDriveAction(N({}), pickCtx()) === null);

    // ---- 餐食词库：确定性轮换 + 具体 ----
    const f1 = qqMod.mealFoodFor('午餐', '2026-11-07');
    check('餐食词库：同天同餐恒同一种（确定性）、次日大概率不同、四餐表 ≥12 种', f1 === qqMod.mealFoodFor('午餐', '2026-11-07')
      && Object.values(qqMod.MEAL_FOODS).reduce((s, a) => s + a.length, 0) >= 12
      && new Set(['2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10'].map((d) => qqMod.mealFoodFor('午餐', d))).size >= 2, f1);
    check('餐食记账文案：吃了<具体食物>', /^吃了.+$/.test(qqMod.mealNoteFor('早餐', '2026-11-07')), qqMod.mealNoteFor('早餐', '2026-11-07'));

    // ---- needsNarration：突出项 / 省略 / 休息日口吻 ----
    const narrCtx = { now: new Date(2026, 10, 6, 15, 0), dayType: 'workday' };
    const nTop = qqMod.needsNarration(N({ sleepiness: 85, hunger: 85, energy: 50, boredom: 10, social: 10 }), narrCtx);
    check('白话·最突出两项：困 + 饿都报（不报第三项）', nTop.includes('困得眼睛都睁不开了') && nTop.includes('饿坏了') && !nTop.includes('精神'), nTop);
    check('白话·平稳 → 空行（整行省略）', qqMod.needsNarration(N({}), narrCtx) === '');
    check('白话·心情低落单独成行', qqMod.needsNarration(N({ mood: -30 }), narrCtx) === '心情有点低落');
    const nWoke = qqMod.needsNarration(N({ energy: 85, sleepiness: 15 }), { now: new Date(2026, 10, 7, 9, 0), dayType: 'weekend', justWoke: true });
    check('白话·休息日刚醒：「赖了个懒觉刚起」在最前', nWoke.startsWith('休息日，赖了个懒觉刚起'), nWoke);

    // ---- 参数 ----
    check('参数：needsEnabled 默认开、手改关可关', qqMod.clampQqParams({}).needsEnabled === true && qqMod.clampQqParams({ needsEnabled: false }).needsEnabled === false);

    // ---- 器官脚手架（与 19/20 组同款） ----
    class FakeTransport {
      constructor() { this.calls = []; this.handler = null; }
      start(h) { this.handler = h; }
      async call(action, params) { this.calls.push({ action, params }); if (action === 'get_login_info') return { user_id: 909600557, nickname: '柴可猪斯基' }; return { message_id: 1 }; }
      isConnected() { return true; }
      botUin() { return '909600557'; }
      dispose() {}
      emit(e) { if (this.handler) this.handler(e); }
    }
    const makeHost = (box) => {
      const listeners = {};
      const followups = [];
      const agent = { session: { id: 'sess-needs' }, followups,
        ctx: { systemPrompt: { context: () => () => {} }, tools: { register: () => () => {} } },
        followup: async (m) => { followups.push(m);
          const sess = { header: { id: 'sess-needs' } };
          if (listeners['session/event']) {
            listeners['session/event'](sess, { type: 'assistant/message', data: { turn: 't1', step: 1, message: { role: 'assistant', content: [{ type: 'text', text: box.text }] }, stream: false, usage: {} } });
            listeners['session/event'](sess, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } });
          } } };
      const ctx = { on: (n, f) => { listeners[n] = f; }, logger: { info() {}, warn() {}, error() {} },
        get: (name) => (name === 'sessionController' ? { create: async () => ({ sessionId: 'sess-needs' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
          : name === 'workspaceRegistry' ? { list: () => [], create: () => ({ id: 'ws-needs' }) }
          : name === 'agents' ? { get: () => agent } : undefined) };
      return { ctx, agent, followups };
    };
    const baseCfg = { ownerUin: '1914889390', dryRun: true, proactiveDryRun: false, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 };
    const seedStateFile = (dir, needs, extra = {}) => writeFileSync(join(dir, 'qq-state.json'), JSON.stringify({ needs, ...extra }));
    const at = (h, mi = 0) => new Date(2026, 10, 7, h, mi); // 2026-11-07 周六

    // ---- 器官级·吃饭记账：周六 14:00 饿了 → 自己吃午餐（不发消息） ----
    {
      const dir = tmpData();
      seedStateFile(dir, { energy: 45, sleepiness: 35, hunger: 90, boredom: 85, social: 20, mood: 0, updatedAt: at(13, 55).toISOString() });
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => at(14, 0), config: { ...baseCfg } });
      await organ.driveTick();
      const st = organ.status();
      check('器官·吃饭：status.needs 今日三餐有午餐（具体食物）、dayType = weekend', st.needs?.mealsToday?.length === 1 && st.needs.mealsToday[0].slot === '午餐' && /^吃了.+$/.test(st.needs.mealsToday[0].note) && st.needs.dayType === 'weekend', JSON.stringify(st.needs?.mealsToday));
      check('器官·吃饭：吃完饥饿落到 8、没给任何人发消息（transport 零发送）', st.needs.hunger === 8 && ft.calls.filter((c) => c.action.startsWith('send_')).length === 0, `hunger=${st.needs.hunger}`);
      check('器官·吃饭：drive lastTick 记 fired=1', st.needs.lastTick?.fired === 1 && st.needs.lastTick?.skipped === '', JSON.stringify(st.needs.lastTick));
      organ.dispose();
    }

    // ---- 器官级·无聊多学：周六午后无聊 → 需求驱动多学一节（额外配额内） ----
    {
      const dir = tmpData();
      seedStateFile(dir, { energy: 80, sleepiness: 20, hunger: 10, boredom: 95, social: 10, mood: 0, updatedAt: at(14, 55).toISOString() });
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '今天看到个有意思的。\n话题：周六午后的冷知识' }).ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => at(15, 0), config: { ...baseCfg } });
      await organ.driveTick();
      const st = organ.status();
      check('器官·多学：需求驱动开课成功（life 今日 1 课、drive 计数 1）', st.life?.todayCount === 1 && st.needs?.driveStudyToday === 1, `life=${st.life?.todayCount}, drive=${st.needs?.driveStudyToday}`);
      check('器官·多学：学完状态账动了（无聊大落 −45、精力 −6 上下、攒下话题心情 +4）', st.needs.boredom <= 52 && st.needs.energy <= 76 && st.needs.mood >= 3, JSON.stringify({ b: st.needs.boredom, e: st.needs.energy, m: st.needs.mood }));
      check('器官·多学：话题照常进话题库（与定时自习同一吸收路径）', (st.life?.pendingTopicTexts || []).some((t) => t.includes('冷知识')), JSON.stringify(st.life?.pendingTopicTexts));
      organ.dispose();
    }

    // ---- 器官级·需求驱动护栏：额外自习封顶 + 休息压制 ----
    {
      const dir = tmpData();
      seedStateFile(dir, { energy: 80, sleepiness: 20, hunger: 10, boredom: 95, social: 10, mood: 0, updatedAt: at(15, 0).toISOString() },
        { drive: { day: '2026-11-07', studyCount: 2, restUntil: null, lastTick: null } });
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '学' }).ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => at(15, 0), config: { ...baseCfg } });
      await organ.driveTick();
      check('器官·护栏：需求驱动自习已满 2 节 → drive-study-cap（定时保底之外不再多学）', organ.status().needs.lastTick?.skipped === 'drive-study-cap', JSON.stringify(organ.status().needs.lastTick));
      organ.dispose();
    }
    {
      const dir = tmpData();
      seedStateFile(dir, { energy: 80, sleepiness: 20, hunger: 10, boredom: 95, social: 95, mood: 0, updatedAt: at(15, 0).toISOString() },
        { drive: { day: '2026-11-07', studyCount: 0, restUntil: at(15, 30).toISOString(), lastTick: null } });
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '学' }).ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => at(15, 0), config: { ...baseCfg } });
      await organ.driveTick();
      const st = organ.status();
      check('器官·护栏：歇着的时候 study/social 都被压住（drive-resting）、restUntil 在 status 里', st.needs.lastTick?.skipped === 'drive-resting' && !!st.needs.restUntil, JSON.stringify(st.needs.lastTick));
      organ.dispose();
    }

    // ---- 器官级·想聊开口：社交欲高 → 主动找主人（走 fireProactive 同一出口） ----
    {
      const dir = tmpData();
      seedStateFile(dir, { energy: 70, sleepiness: 20, hunger: 10, boredom: 10, social: 95, mood: 0, updatedAt: at(15, 55).toISOString() });
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '爸爸，在干嘛呀' }).ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => at(16, 0), config: { ...baseCfg } });
      await organ.driveTick();
      const st = organ.status();
      check('器官·想聊：主动计数 +1（与意图驱动同一本账）、drive fired=1', st.proactive?.count === 1 && st.needs.lastTick?.fired === 1, `count=${st.proactive?.count}`);
      check('器官·想聊：聊完社交欲泄掉（95 → ≤70）', st.needs.social <= 70, `social=${st.needs.social}`);
      organ.dispose();
    }

    // ---- 器官级·状态进语境 + 心情日封顶：主人私聊轮次 ----
    {
      const dir = tmpData();
      seedStateFile(dir, { energy: 50, sleepiness: 90, hunger: 20, boredom: 20, social: 50, mood: 0, updatedAt: at(15, 59).toISOString() },
        { needsMeta: { moodDay: '2026-11-07', moodGain: 9, lastWakeAt: null, wasSleeping: false } });
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost({ text: '在呢在呢' });
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => at(16, 0), config: { ...baseCfg } });
      const sendMsg = async (text) => { ft.emit({ post_type: 'message', message_type: 'private', user_id: 1914889390, self_id: 909600557, sender: { nickname: '爸爸' }, message: [{ type: 'text', data: { text } }], time: 1762500000 }); await sleep(350); };
      await sendMsg('在吗');
      const fuText = JSON.stringify(host.followups);
      check('器官·语境：时间头后带状态行（困得眼睛都睁不开了）', fuText.includes('你现在的状态') && fuText.includes('困得眼睛都睁不开了'), fuText.slice(0, 200));
      let sf = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('器官·心情封顶：日已增 9 分时主人聊一轮只 +1（mood ≈1、moodGain 到 10）', sf.needsMeta?.moodGain === 10 && sf.needs?.mood > 0.8 && sf.needs?.mood <= 1.1, `mood=${sf.needs?.mood}, gain=${sf.needsMeta?.moodGain}`);
      await sendMsg('再聊两句');
      sf = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('器官·心情封顶：到顶后第二轮不再涨（mood 仍 <1.1、moodGain 仍 10）', sf.needsMeta?.moodGain === 10 && sf.needs?.mood < 1.1, `mood=${sf.needs?.mood}, gain=${sf.needsMeta?.moodGain}`);
      organ.dispose();
    }

    // ---- 器官级·needsEnabled=false：全部短路（group 20 旧行为） ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-params.json'), JSON.stringify({ needsEnabled: false }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new FakeTransport();
      const host = makeHost({ text: '在呢' });
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => at(16, 0), config: { ...baseCfg } });
      await organ.driveTick();
      ft.emit({ post_type: 'message', message_type: 'private', user_id: 1914889390, self_id: 909600557, sender: { nickname: '爸爸' }, message: [{ type: 'text', data: { text: '在吗' } }], time: 1762500000 });
      await sleep(350);
      const st = organ.status();
      const sf = JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8'));
      check('器官·关：status.needs.enabled=false 且数值 null、drive 记 needs-disabled', st.needs?.enabled === false && st.needs?.energy === null && st.needs?.lastTick?.skipped === 'needs-disabled', JSON.stringify(st.needs));
      check('器官·关：状态账从未播种（needs 恒 null）、聊天语境无状态行', (sf.needs === null || sf.needs === undefined) && !JSON.stringify(host.followups).includes('你现在的状态'), `needs=${JSON.stringify(sf.needs)}`);
      organ.dispose();
    }

    // ---- 面板：状态卡 + 开关接线 ----
    {
      const panelMod = await import('../../packages/dsh-plugin/src/panel.ts');
      const dir = tmpData();
      seedStateFile(dir, { energy: 62, sleepiness: 41, hunger: 55, boredom: 70, social: 48, mood: 6, updatedAt: at(13, 58).toISOString() });
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => at(14, 0), config: { ...baseCfg } });
      const hooks = { status: () => organ.status(), setDryRun: (v) => organ.setDryRun(v), setProactiveDryRun: (v) => organ.setProactiveDryRun(v),
        whitelistAdd: () => ({ ok: true }), whitelistRemove: () => ({ ok: true }), promoteIgnored: () => ({ ok: true }), setParams: (p) => ({ ok: true, params: organ.params.set(p || {}) }) };
      const routes = [];
      const mockCtx = { webServer: { register: (r) => { routes.push(r); return () => {}; } }, logger: { info() {}, warn() {}, error() {} }, on() {}, inject() {} };
      panelMod.startDshPanel({ core, ctx: mockCtx, dataDir: dir, log: () => {}, panelToken: 'tok21', qq: hooks });
      const route = routes.find((r) => r.path === '/yishu');
      const callRoute = (method, path, headers = {}) => new Promise((resolve) => {
        const res = { code: 0, body: '', writeHead(c) { this.code = c; }, end(b) { this.body = b || ''; resolve(this); } };
        const req = { method, url: path, headers, on: () => {} };
        route.handler(req, res);
      });
      const page = await callRoute('GET', '/yishu/');
      check('面板页：「她的生活」含「她现在的状态」卡 + 内在生活开关接线（life_needs / needsEnabled）', page.code === 200 && String(page.body).includes('她现在的状态') && String(page.body).includes('life_needs') && String(page.body).includes('needsEnabled'), `code=${page.code}`);
      const apiR = await callRoute('GET', '/yishu/api/qq', { 'x-yishu-token': 'tok21' });
      const sj = JSON.parse(apiR.body || '{}');
      check('面板 API：/api/qq 带 needs 块（六维 + dayType + mealsToday + narration）', apiR.code === 200 && !!sj.needs && sj.needs.dayType === 'weekend' && Array.isArray(sj.needs.mealsToday) && typeof sj.needs.narration === 'string' && typeof sj.needs.energy === 'number', String(apiR.body).slice(0, 120));
      organ.dispose();
    }
    await sleep(10);
  } catch (e) {
    check('内在生活引擎测试异常', false, String((e && e.message) || e));
  }
}

async function testSelfFeeling() {
  section(22, '自我感觉（自知层）：当日状态轨迹（小时桶均值/跨日换新）/ 当日事实稿（只写真账、安静如实说安静）/ 自知行进语境（此刻+今天合一句、平稳省略）/ 夜间第一人称自述（21:00 后一日一篇、安静时段不写、跑题作废不重轰、双写互不牵连、内部会话排除）/ 参数与面板自述卡');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const qqMod = await import('../../packages/dsh-plugin/src/qq.ts');
    const panelMod = await import('../../packages/dsh-plugin/src/panel.ts');
    const N = (over = {}) => ({ energy: 50, sleepiness: 50, hunger: 50, boredom: 50, social: 50, mood: 0, updatedAt: '', ...over });
    const B = (over = {}) => ({ energy: 60, sleepiness: 30, hunger: 30, boredom: 30, social: 30, mood: 0, n: 1, ...over });
    const CTX = { now: new Date(2026, 10, 7, 16, 0), dayType: 'weekend' };

    // ---- 轨迹小时桶：累加均值 / 跨日换新 ----
    const d1 = qqMod.recordNeedsHour(null, N({ energy: 80, mood: 4 }), '2026-11-07', 14);
    check('轨迹·首样：建当日账、同小时桶 n=1、值原样', d1.date === '2026-11-07' && d1.hours['14'].n === 1 && d1.hours['14'].energy === 80, JSON.stringify(d1.hours));
    const d2 = qqMod.recordNeedsHour(d1, N({ energy: 60, mood: 10 }), '2026-11-07', 14);
    check('轨迹·同小时二样：跑均值（精力 70、心情 7）、n=2', d2.hours['14'].n === 2 && d2.hours['14'].energy === 70 && d2.hours['14'].mood === 7, JSON.stringify(d2.hours['14']));
    const d3 = qqMod.recordNeedsHour(d2, N({ energy: 55 }), '2026-11-08', 9);
    check('轨迹·跨日换新：旧日整本丢弃、新日只有新桶（数值不囤积）', d3.date === '2026-11-08' && !d3.hours['14'] && d3.hours['9'].n === 1, JSON.stringify(d3));

    // ---- summarizeDay：起伏措辞 / 平稳 / 安静如实 ----
    const swingDay = { date: '2026-11-07', hours: { '8': B({ energy: 85, mood: 15 }), '14': B({ energy: 42, mood: 20 }) } };
    const sumSwing = qqMod.summarizeDay(swingDay, qqMod.EMPTY_DAY_FACTS);
    check('事实稿·起伏：点名低谷时段与约数（午后 / 40 出头）+ 心情底色', sumSwing.includes('午后') && sumSwing.includes('40 出头') && sumSwing.includes('心情整体不错'), sumSwing);
    const sumCalm = qqMod.summarizeDay({ date: '2026-11-07', hours: { '10': B({ energy: 60, mood: 2 }), '15': B({ energy: 58, mood: -2 }) } }, qqMod.EMPTY_DAY_FACTS);
    check('事实稿·平稳日：老实说平稳，不硬造起伏', sumCalm.includes('平稳'), sumCalm);
    const sumQuiet = qqMod.summarizeDay(null, qqMod.EMPTY_DAY_FACTS);
    check('事实稿·无活动日：如实说安静（安静的一天就写安静）', sumQuiet.includes('安安静静'), sumQuiet);
    const sumStudy = qqMod.summarizeDay(null, { ...qqMod.EMPTY_DAY_FACTS, studyCount: 2, chatTurns: 3 });
    check('事实稿·有实况：自习节数与聊天轮数照账写', sumStudy.includes('上了 2 节自习课') && sumStudy.includes('聊了 3 轮'), sumStudy);

    // ---- selfAwarenessLine：突出 / 合成 / 省略 / needs 关的事实口径 ----
    const lineBoth = qqMod.selfAwarenessLine(N({ energy: 25, sleepiness: 20, hunger: 20, boredom: 20, social: 20 }), { date: '2026-11-07', hours: { '9': B({ mood: 20 }), '13': B({ mood: 25 }) } }, qqMod.EMPTY_DAY_FACTS, CTX);
    check('自知行·此刻+今天合一句：有点累 + 今天整体心情还不错', lineBoth === '你现在有点累了，今天整体心情还不错', lineBoth);
    const lineDip = qqMod.selfAwarenessLine(N({}), { date: '2026-11-07', hours: { '9': B({ energy: 85 }), '15': B({ energy: 40 }) } }, qqMod.EMPTY_DAY_FACTS, CTX);
    check('自知行·只挑最显著的一条：午后蔫过一阵', lineDip === '今天午后蔫过一阵', lineDip);
    check('自知行·全平稳 → 空行（整行省略，不硬编感受）', qqMod.selfAwarenessLine(N({}), null, qqMod.EMPTY_DAY_FACTS, CTX) === '');
    check('自知行·needs 关 + 安静日 → 空行；needs 关 + 有实况 → 事实口径一句', qqMod.selfAwarenessLine(null, null, qqMod.EMPTY_DAY_FACTS, CTX) === ''
      && qqMod.selfAwarenessLine(null, null, { ...qqMod.EMPTY_DAY_FACTS, studyCount: 2 }, CTX).includes('你今天上了 2 节自习课'));

    // ---- 自述指令与成品判定 ----
    const promptQ = qqMod.buildSelfNarrativePrompt({ now: new Date(2026, 10, 7, 21, 30), summary: sumQuiet });
    check('自述指令：身份锚（写给自己的日记）+ 第一人称要求 + 只许用账本（不许编）+ 安静日材料如实安静', promptQ.includes('给自己写日记') && promptQ.includes('第一人称') && promptQ.includes('不许编') && promptQ.includes('安安静静'), promptQ.slice(0, 120));
    check('自述判定：第一人称且够长 → 收；无「我」/ 空 / 太短 → 作废', qqMod.isSelfNarrativeText('我今天上了一节课，有点累，但心情还不错。') === true
      && qqMod.isSelfNarrativeText('今天天气很好，适合出去走走，整天都很开心。') === false
      && qqMod.isSelfNarrativeText('') === false && qqMod.isSelfNarrativeText('我累了') === false);

    // ---- 参数 ----
    check('参数：selfNarrativeEnabled 默认开、手改关可关', qqMod.clampQqParams({}).selfNarrativeEnabled === true && qqMod.clampQqParams({ selfNarrativeEnabled: false }).selfNarrativeEnabled === false);

    // ---- 器官脚手架（与 21 组同款） ----
    class FakeTransport {
      constructor() { this.calls = []; this.handler = null; }
      start(h) { this.handler = h; }
      async call(action, params) { this.calls.push({ action, params }); if (action === 'get_login_info') return { user_id: 909600557, nickname: '柴可猪斯基' }; return { message_id: 1 }; }
      isConnected() { return true; }
      botUin() { return '909600557'; }
      dispose() {}
      emit(e) { if (this.handler) this.handler(e); }
    }
    const makeHost = (box) => {
      const listeners = {};
      const followups = [];
      const agent = { session: { id: 'sess-self' }, followups,
        ctx: { systemPrompt: { context: () => () => {} }, tools: { register: () => () => {} } },
        followup: async (m) => { followups.push(m);
          const sess = { header: { id: 'sess-self' } };
          if (listeners['session/event']) {
            listeners['session/event'](sess, { type: 'assistant/message', data: { turn: 't1', step: 1, message: { role: 'assistant', content: [{ type: 'text', text: box.text }] }, stream: false, usage: {} } });
            listeners['session/event'](sess, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } });
          } } };
      const ctx = { on: (n, f) => { listeners[n] = f; }, logger: { info() {}, warn() {}, error() {} },
        get: (name) => (name === 'sessionController' ? { create: async () => ({ sessionId: 'sess-self' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
          : name === 'workspaceRegistry' ? { list: () => [], create: () => ({ id: 'ws-self' }) }
          : name === 'agents' ? { get: () => agent } : undefined) };
      return { ctx, agent, followups };
    };
    const baseCfg = { ownerUin: '1914889390', dryRun: true, proactiveDryRun: false, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 };
    const at = (h, mi = 0) => new Date(2026, 10, 7, h, mi); // 2026-11-07 周六
    const readState = (dir) => { try { return JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8')); } catch { return {}; } };
    const lastDayOf = (dir) => readState(dir).selfNarrative?.lastDay || '';
    const episodicText = (dir) => { try { return readdirSync(join(dir, 'episodic')).map((f) => readFileSync(join(dir, 'episodic', f), 'utf8')).join('\n'); } catch { return ''; } };

    // ---- 器官·轨迹采样随状态推进落盘 / 跨日换新 ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-state.json'), JSON.stringify({ needs: { energy: 70, sleepiness: 20, hunger: 20, boredom: 20, social: 20, mood: 0, updatedAt: at(13, 55).toISOString() } }));
      let clock = at(14, 0);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => clock, config: { ...baseCfg } });
      organ.status();
      let st = readState(dir);
      check('器官·轨迹：一拍推进后 14 点桶落盘（n=1、精力 ≈69）', st.needsDay?.date === '2026-11-07' && st.needsDay?.hours?.['14']?.n === 1 && st.needsDay.hours['14'].energy >= 66 && st.needsDay.hours['14'].energy <= 71, JSON.stringify(st.needsDay));
      clock = at(14, 30);
      organ.status();
      st = readState(dir);
      check('器官·轨迹：同小时再推进 → 同桶 n=2（跑均值累加，不新建）', st.needsDay?.hours?.['14']?.n === 2, JSON.stringify(st.needsDay?.hours));
      clock = new Date(2026, 10, 8, 9, 0);
      organ.status();
      st = readState(dir);
      check('器官·轨迹：跨日 → 整本换新（date 次日、只有 9 点桶）', st.needsDay?.date === '2026-11-08' && !!st.needsDay?.hours?.['9'] && !st.needsDay?.hours?.['14'], JSON.stringify(st.needsDay));
      organ.dispose();
    }

    // ---- 器官·自知行进聊天语境 + status.self + 聊天轮数计数 ----
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-state.json'), JSON.stringify({
        needs: { energy: 60, sleepiness: 90, hunger: 20, boredom: 20, social: 20, mood: 0, updatedAt: at(15, 55).toISOString() },
        needsDay: { date: '2026-11-07', hours: { '9': B({ energy: 80, mood: 20 }), '13': B({ energy: 60, mood: 25 }) } },
      }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const host = makeHost({ text: '在呢在呢' });
      const ft = new FakeTransport();
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => at(16, 0), config: { ...baseCfg } });
      ft.emit({ post_type: 'message', message_type: 'private', user_id: 1914889390, self_id: 909600557, sender: { nickname: '爸爸' }, message: [{ type: 'text', data: { text: '在吗' } }], time: 1762500000 });
      await sleep(350);
      const fuText = JSON.stringify(host.followups);
      check('器官·自知行：聊天语境在状态行外再跟一句「今天整体心情还不错」（此刻+今天合一句）', fuText.includes('你现在的状态') && fuText.includes('今天整体心情还不错'), fuText.slice(0, 260));
      const stSelf = organ.status().self;
      check('器官·status.self：narrationLine 同一句、还没写自述（narrativeToday=false、lastNarrative=null、lastError=null）', typeof stSelf?.narrationLine === 'string' && stSelf.narrationLine.includes('今天整体心情还不错') && stSelf.narrativeToday === false && stSelf.lastNarrative === null && stSelf.lastError === null, JSON.stringify(stSelf));
      check('器官·事实账：回复交付后聊天轮数 = 1（当日计数落盘）', readState(dir).chatTurns?.day === '2026-11-07' && readState(dir).chatTurns?.count === 1, JSON.stringify(readState(dir).chatTurns));
      organ.dispose();
    }

    // ---- 器官·夜间自述全程：21:00 前不写 → 21:30 写成（双写）→ 一晚只一篇 ----
    const NARR = '我今天挺安静的，没上课也没怎么说话，傍晚有点饿，吃了点东西就好些了。明天想早点起来，看看有没有什么新鲜事。';
    let narrativeOrgan = null; let narrativeDir = null; let narrativeCore = null;
    {
      const dir = tmpData(); narrativeDir = dir;
      let clock = at(20, 30);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      narrativeCore = core;
      const host = makeHost({ text: NARR });
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => clock, config: { ...baseCfg } });
      narrativeOrgan = organ;
      await organ.narrativeTick();
      check('自述·21:00 前：不写（无 jsonl、无尝试标记、宿主没被叫）', !existsSync(join(dir, 'self-narrative.jsonl')) && lastDayOf(dir) === '' && host.followups.length === 0, `lastDay=${lastDayOf(dir)}`);
      clock = at(21, 30);
      await organ.narrativeTick();
      const jsonl = existsSync(join(dir, 'self-narrative.jsonl')) ? readFileSync(join(dir, 'self-narrative.jsonl'), 'utf8').trim().split('\n') : [];
      const first = jsonl.length ? JSON.parse(jsonl[0]) : {};
      check('自述·21:30 写成：jsonl 一篇（day/正文对得上）', jsonl.length === 1 && first.day === '2026-11-07' && first.text === NARR, JSON.stringify(first).slice(0, 120));
      check('自述·双写另一份：情节落 core（context=self-narrative、正文在内）', episodicText(dir).includes('夜间自述') && episodicText(dir).includes('我今天挺安静的'), episodicText(dir).slice(0, 160));
      const promptSent = JSON.stringify(host.followups[0] || '');
      check('自述·给她的指令：身份锚 + 只许用账本 + 材料是当日事实稿', promptSent.includes('给自己写日记') && promptSent.includes('不许编') && promptSent.includes('账本'), promptSent.slice(0, 160));
      const stSelf = organ.status().self;
      check('自述·status.self：narrativeToday=true、lastNarrative 是今晚这篇、lastError 已清', stSelf.narrativeToday === true && stSelf.lastNarrative?.text === NARR && stSelf.lastError === null, JSON.stringify(stSelf).slice(0, 160));
      const sessId = readState(dir).sessions?.['self-narrative'];
      check('自述·内部会话：self-narrative 会话被 isInternalSession 排除（绝不进聊天摄入）', !!sessId && organ.isInternalSession(sessId) === true && organ.isInternalSession('sess-none') === false, `sess=${sessId}`);
      await organ.narrativeTick();
      check('自述·一日一篇：同晚再拍不再写（宿主只被叫一次）', host.followups.length === 1, `followups=${host.followups.length}`);
    }

    // ---- 器官·安静时段不写（21:00 起安静 → 21:30 已入睡） ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const host = makeHost({ text: NARR });
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => at(21, 30), config: { ...baseCfg } });
      organ.params.set({ quietHoursStart: '21:00', quietHoursEnd: '08:00' });
      await organ.narrativeTick();
      check('自述·安静时段：21:30 已入睡 → 不写、不算尝试（睡前没写成不轰炸）', host.followups.length === 0 && !existsSync(join(dir, 'self-narrative.jsonl')) && lastDayOf(dir) === '', `lastDay=${lastDayOf(dir)}`);
      organ.dispose();
    }

    // ---- 器官·跑题产出作废不重轰 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const host = makeHost({ text: '今天天气很好，适合出去走走，整天都挺开心的，明天继续。' });
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => at(21, 30), config: { ...baseCfg } });
      await organ.narrativeTick();
      const sn = readState(dir).selfNarrative;
      check('自述·跑题（通篇没有「我」）：作废、记 lastError、不落任何一份盘', !!sn?.lastError && sn.lastDay === '2026-11-07' && !existsSync(join(dir, 'self-narrative.jsonl')) && !episodicText(dir).includes('夜间自述'), JSON.stringify(sn));
      await organ.narrativeTick();
      check('自述·作废后不重轰：同晚再拍宿主不再被叫（次日再写）', host.followups.length === 1, `followups=${host.followups.length}`);
      organ.dispose();
    }

    // ---- 器官·参数关短路 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const host = makeHost({ text: NARR });
      const organ = qqMod.startQqOrgan({ core, ctx: host.ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => at(21, 30), config: { ...baseCfg } });
      organ.params.set({ selfNarrativeEnabled: false });
      await organ.narrativeTick();
      check('自述·开关关：短路（宿主不被叫、无落盘、无尝试标记）', host.followups.length === 0 && !existsSync(join(dir, 'self-narrative.jsonl')) && lastDayOf(dir) === '', '');
      organ.dispose();
    }

    // ---- 器官·双写失败隔离：core 写炸 → 本地照落；本地写炸 → 记忆照落 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      core.writeEvent = () => { throw new Error('core boom'); };
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: NARR }).ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => at(21, 30), config: { ...baseCfg } });
      await organ.narrativeTick();
      check('自述·隔离①：core 落账抛错 → jsonl 照常落盘、自述账照常记（tick 不炸）', existsSync(join(dir, 'self-narrative.jsonl')) && readState(dir).selfNarrative?.lastText === NARR, JSON.stringify(readState(dir).selfNarrative).slice(0, 120));
      organ.dispose();
    }
    {
      const dir = tmpData();
      mkdirSync(join(dir, 'self-narrative.jsonl')); // 同名目录占位 → appendFileSync 必抛
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: NARR }).ctx, dataDir: dir, log: () => {}, transport: new FakeTransport(),
        intentProvider: () => [], nowFn: () => at(21, 30), config: { ...baseCfg } });
      await organ.narrativeTick();
      check('自述·隔离②：本地落盘抛错 → core 情节照常写入、自述账照常记（tick 不炸）', episodicText(dir).includes('夜间自述') && readState(dir).selfNarrative?.lastText === NARR, episodicText(dir).slice(0, 120));
      organ.dispose();
    }

    // ---- 面板：自述卡静态接线 + API self 块 ----
    {
      const organ = narrativeOrgan;
      const dir = narrativeDir;
      const core = narrativeCore;
      const hooks = { status: () => organ.status(), setDryRun: (v) => organ.setDryRun(v), setProactiveDryRun: (v) => organ.setProactiveDryRun(v),
        whitelistAdd: () => ({ ok: true }), whitelistRemove: () => ({ ok: true }), promoteIgnored: () => ({ ok: true }), setParams: (p) => ({ ok: true, params: organ.params.set(p || {}) }) };
      const routes = [];
      const mockCtx = { webServer: { register: (r) => { routes.push(r); return () => {}; } }, logger: { info() {}, warn() {}, error() {} }, on() {}, inject() {} };
      panelMod.startDshPanel({ core, ctx: mockCtx, dataDir: dir, log: () => {}, panelToken: 'tok22', qq: hooks });
      const route = routes.find((r) => r.path === '/yishu');
      const callRoute = (method, path, headers = {}) => new Promise((resolve) => {
        const res = { code: 0, body: '', writeHead(c) { this.code = c; }, end(b) { this.body = b || ''; resolve(this); } };
        const req = { method, url: path, headers, on: () => {} };
        route.handler(req, res);
      });
      const page = await callRoute('GET', '/yishu/');
      check('面板页：「她的生活」含「她的自述」卡 + 开关接线（life_self_narrative / selfNarrativeEnabled）', page.code === 200 && String(page.body).includes('她的自述') && String(page.body).includes('life_self_narrative') && String(page.body).includes('selfNarrativeEnabled'), `code=${page.code}`);
      const apiR = await callRoute('GET', '/yishu/api/qq', { 'x-yishu-token': 'tok22' });
      const sj = JSON.parse(apiR.body || '{}');
      check('面板 API：/api/qq 带 self 块（narrationLine / narrativeToday / lastNarrative=今晚这篇）', apiR.code === 200 && !!sj.self && typeof sj.self.narrationLine === 'string' && sj.self.narrativeToday === true && sj.self.lastNarrative?.text === NARR, String(apiR.body).slice(0, 160));
      organ.dispose();
    }
    await sleep(10);
  } catch (e) {
    check('自我感觉测试异常', false, String((e && e.message) || e));
  }
}

// ============ 测试 23：技能习得环（Phase 1d） ============
async function testSkills() {
  section(23, '技能习得环（Phase 1d）：固定候选清单+第 0 章边界 / 探测分类（ok / 参数报错=存在 / 不支持 / 含糊）/ 安全试用（每日一次、写类目标构造上写死主人、安静与休息不试、失败退避 7 天）/ 验证与程序性沉淀（core 事件 skill-learned + 本地账）/ 点赞小动作护栏（学会后、每日至多一次、概率与安静时段）/ 开关短路 / 面板技能卡');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const qqMod = await import('../../packages/dsh-plugin/src/qq.ts');
    const panelMod = await import('../../packages/dsh-plugin/src/panel.ts');
    const CANDS = qqMod.SKILL_CANDIDATES;
    const byCandId = Object.fromEntries(CANDS.map((c) => [c.id, c]));
    const E = (over = {}) => ({ ...qqMod.emptySkillEntry(), ...over });

    // ---- 清单与第 0 章边界（纯函数层） ----
    check('清单：4 个候选（1 引导 + 2 读 + 1 写）、动作与 OneBot 表面对齐、无头像/好友增删/支付类条目', CANDS.length === 4
      && byCandId['qzone-post']?.action === 'send_qzone_msg' && byCandId['qzone-post']?.bootstrap === true
      && byCandId['friend-list']?.action === 'get_friend_list' && byCandId['friend-list']?.kind === 'read'
      && byCandId['group-list']?.action === 'get_group_list' && byCandId['group-list']?.kind === 'read'
      && byCandId['owner-like']?.action === 'send_like' && byCandId['owner-like']?.kind === 'write'
      && CANDS.every((c) => c.risk === 'low' && !/avatar|friend_add|delete|pay/i.test(c.action)), CANDS.map((c) => c.action).join(','));
    check('参数：skillsEnabled 默认开可关、skillLikeChancePerTick 默认 0.03 且钳到 [0,1]', qqMod.clampQqParams({}).skillsEnabled === true
      && qqMod.clampQqParams({ skillsEnabled: false }).skillsEnabled === false
      && qqMod.clampQqParams({}).skillLikeChancePerTick === 0.03
      && qqMod.clampQqParams({ skillLikeChancePerTick: 7 }).skillLikeChancePerTick === 1
      && qqMod.clampQqParams({ skillLikeChancePerTick: -2 }).skillLikeChancePerTick === 0);
    check('账目消毒：bootstrap 恒 learned（带引导注记）、坏形状回空账、数值取整', qqMod.sanitizeSkillEntry(null, true).status === 'learned' && qqMod.sanitizeSkillEntry(null, true).note.includes('bootstrap')
      && qqMod.sanitizeSkillEntry({ status: 'bogus', probe: 'bogus' }, false).status === 'undiscovered' && qqMod.sanitizeSkillEntry({ status: 'bogus', probe: 'bogus' }, false).probe === null
      && qqMod.sanitizeSkillEntry({ status: 'learned', probe: 'ok', trials: 3.7 }, false).trials === 3);

    // ---- 探测分类 ----
    check('探测分类：ok+数据 → ok；ok+无数据 → unknown（含糊不冒认）', qqMod.classifyProbeOutcome({ ok: true, data: [1] }) === 'ok' && qqMod.classifyProbeOutcome({ ok: true, data: null }) === 'unknown');
    check('探测分类：动作不存在类报错 → missing（unsupported / invalid action / 404）', qqMod.classifyProbeOutcome({ ok: false, message: 'unsupported action: send_like' }) === 'missing'
      && qqMod.classifyProbeOutcome({ ok: false, message: 'invalid action' }) === 'missing' && qqMod.classifyProbeOutcome({ ok: false, message: 'HTTP 404' }) === 'missing');
    check('探测分类：参数类报错 → exists（动作在、探针参数故意不全）；其余报错 → unknown', qqMod.classifyProbeOutcome({ ok: false, message: 'missing required param: user_id' }) === 'exists'
      && qqMod.classifyProbeOutcome({ ok: false, message: '参数错误 1400' }) === 'exists' && qqMod.classifyProbeOutcome({ ok: false, message: 'weird gateway mood' }) === 'unknown');

    // ---- 验证与试用参数（目标构造写死） ----
    check('验证：读类看形状（数组才过）、写类不在此层假装验证', qqMod.verifySkillResponse(byCandId['friend-list'], [{ user_id: 1 }]) === true
      && qqMod.verifySkillResponse(byCandId['friend-list'], { nope: 1 }) === false && qqMod.verifySkillResponse(byCandId['group-list'], []) === true
      && qqMod.verifySkillResponse(byCandId['owner-like'], null) === true);
    const wp = qqMod.buildSkillTrialParams(byCandId['owner-like'], '1914889390');
    check('试用参数·写类：目标只能是主人（user_id=主人、times=1），签名只有 (候选, 主人) 两个入参——没有第三个口能塞别人', wp && wp.user_id === 1914889390 && wp.times === 1 && qqMod.buildSkillTrialParams.length === 2, JSON.stringify(wp));
    check('试用参数·写类无主人 → null（不试）；读类 → 空参', qqMod.buildSkillTrialParams(byCandId['owner-like'], '') === null && JSON.stringify(qqMod.buildSkillTrialParams(byCandId['friend-list'], '1914889390')) === '{}');

    // ---- 试用选择 ----
    const NOW = new Date(2026, 10, 7, 14, 0);
    const full = { 'qzone-post': E({ status: 'learned' }), 'friend-list': E({ status: 'discovered', probe: 'ok' }), 'group-list': E({ status: 'discovered', probe: 'ok' }), 'owner-like': E({ status: 'discovered', probe: 'exists' }) };
    check('试用选择：按清单顺序取第一个可试（跳过 bootstrap 与已学会）', qqMod.pickSkillTrial(CANDS, full, NOW, '')?.id === 'friend-list');
    check('试用选择：trialDay=今天 → 无（全技能合计每日至多一次）', qqMod.pickSkillTrial(CANDS, full, NOW, '2026-11-07') === null);
    check('试用选择：写类 probe=exists 放行、probe=unknown 永不放行（第 0 章）', qqMod.pickSkillTrial(CANDS, { ...full, 'friend-list': E({ status: 'learned' }), 'group-list': E({ status: 'learned' }) }, NOW, '')?.id === 'owner-like'
      && qqMod.pickSkillTrial(CANDS, { ...full, 'friend-list': E({ status: 'learned' }), 'group-list': E({ status: 'learned' }), 'owner-like': E({ status: 'discovered', probe: 'unknown' }) }, NOW, '') === null);
    check('试用选择：退避期内跳过该技能取下一个', qqMod.pickSkillTrial(CANDS, { ...full, 'friend-list': E({ status: 'discovered', probe: 'ok', backoffUntil: new Date(2026, 10, 10).toISOString() }) }, NOW, '')?.id === 'group-list');
    check('状态标签：试用中 > 已学会 > 试用失败 > 已发现 > 未发现', qqMod.skillStatusLabel(E({ status: 'discovered' }), true) === '试用中'
      && qqMod.skillStatusLabel(E({ status: 'learned' }), false) === '已学会' && qqMod.skillStatusLabel(E({ status: 'discovered', lastResult: 'failed' }), false) === '试用失败'
      && qqMod.skillStatusLabel(E({ status: 'discovered' }), false) === '已发现' && qqMod.skillStatusLabel(E({}), false) === '未发现');

    // ---- 器官脚手架 ----
    class SkillTransport {
      constructor(overrides = {}) { this.calls = []; this.handler = null; this.overrides = overrides; }
      start(h) { this.handler = h; }
      async call(action, params) {
        this.calls.push({ action, params });
        if (action === 'get_login_info') return { user_id: 909600557, nickname: '柴可猪斯基' };
        const fn = this.overrides[action]; if (fn) return fn(params);
        if (action === 'get_friend_list') return [{ user_id: 1914889390, nickname: '爸爸' }];
        if (action === 'get_group_list') return [{ group_id: 123456, group_name: '测试群' }];
        if (action === 'send_like') { if (!params || params.user_id == null) throw new Error('missing required param: user_id'); return null; }
        return { message_id: 1 };
      }
      isConnected() { return true; }
      botUin() { return '909600557'; }
      dispose() {}
      emit(e) { if (this.handler) this.handler(e); }
      count(action) { return this.calls.filter((c) => c.action === action).length; }
      targetedLikes() { return this.calls.filter((c) => c.action === 'send_like' && c.params && c.params.user_id != null); }
    }
    const makeHost = (box) => {
      const listeners = {};
      const followups = [];
      const agent = { session: { id: 'sess-skill' }, followups,
        ctx: { systemPrompt: { context: () => () => {} }, tools: { register: () => () => {} } },
        followup: async (m) => { followups.push(m);
          const sess = { header: { id: 'sess-skill' } };
          if (listeners['session/event']) {
            listeners['session/event'](sess, { type: 'assistant/message', data: { turn: 't1', step: 1, message: { role: 'assistant', content: [{ type: 'text', text: box.text }] }, stream: false, usage: {} } });
            listeners['session/event'](sess, { type: 'turn/end', data: { turn: 't1', reason: { kind: 'completed' } } });
          } } };
      const ctx = { on: (n, f) => { listeners[n] = f; }, logger: { info() {}, warn() {}, error() {} },
        get: (name) => (name === 'sessionController' ? { create: async () => ({ sessionId: 'sess-skill' }), rename: async () => {}, resolveAgent: async () => ({ agent }) }
          : name === 'workspaceRegistry' ? { list: () => [], create: () => ({ id: 'ws-skill' }) }
          : name === 'agents' ? { get: () => agent } : undefined) };
      return { ctx, agent, followups };
    };
    const baseCfg = { ownerUin: '1914889390', dryRun: true, proactiveDryRun: false, settleMs: 30, maxWaitMs: 400, replyTimeoutMs: 3000, proactiveInitialDelayMs: 100000000, proactiveTickMs: 100000000 };
    const at = (d, h, mi = 0) => new Date(2026, 10, d, h, mi);
    const readState = (dir) => { try { return JSON.parse(readFileSync(join(dir, 'qq-state.json'), 'utf8')); } catch { return {}; } };
    const epiOf = (dir) => { try { return readdirSync(join(dir, 'episodic')).map((f) => readFileSync(join(dir, 'episodic', f), 'utf8')).join('\n'); } catch { return ''; } };
    const skillOf = (organ, id) => (organ.status().skills.list || []).find((s) => s.id === id) || {};

    // ---- 器官·全程学会三项（一天一项）+ 每日一次闸 + 沉淀 + 语境边界 ----
    let skillOrgan = null; let skillDir = null; let skillCore = null;
    {
      const dir = tmpData(); skillDir = dir;
      let clock = at(7, 14);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG }); skillCore = core;
      const ft = new SkillTransport();
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => clock, rngFn: () => 0.99, config: { ...baseCfg } });
      skillOrgan = organ;
      check('器官·首启账：清单 4 项、引导项已学会（bootstrap 注记）、其余未发现、无技能边界语境（还没学会新技能）', organ.status().skills.list.length === 4
        && skillOf(organ, 'qzone-post').statusLabel === '已学会' && String(skillOf(organ, 'qzone-post').note).includes('bootstrap')
        && skillOf(organ, 'friend-list').statusLabel === '未发现' && !organ.buildContext('owner').includes('技能边界'));
      await organ.skillsTick();
      check('器官·第 1 拍：三项全探测（读=ok、写=参数报错 exists），当天只试一项——好友列表学会', skillOf(organ, 'friend-list').status === 'learned' && skillOf(organ, 'friend-list').trials === 1
        && skillOf(organ, 'group-list').status === 'discovered' && skillOf(organ, 'group-list').trials === 0
        && skillOf(organ, 'owner-like').probe === 'exists' && skillOf(organ, 'owner-like').status === 'discovered', JSON.stringify(organ.status().skills.list).slice(0, 300));
      check('器官·沉淀：core 情节有「学会了新技能：看好友列表」+ payload 带动作名（skill-learned 写入路径）', epiOf(dir).includes('学会了新技能：看好友列表') && epiOf(dir).includes('get_friend_list'), epiOf(dir).slice(0, 200));
      check('器官·账落盘：qq-state.json 的 skills.byId 与状态接口一致', readState(dir).skills?.byId?.['friend-list']?.status === 'learned' && readState(dir).skills?.trialDay === '2026-11-07');
      await organ.skillsTick();
      check('器官·同日再拍：每日一次闸——群列表仍只被探测过 1 次、没被试', ft.count('get_group_list') === 1 && skillOf(organ, 'group-list').status === 'discovered');
      clock = at(8, 14);
      await organ.skillsTick();
      check('器官·次日：群列表学会（探测 1 + 试用 1 = 2 次调用）', skillOf(organ, 'group-list').status === 'learned' && ft.count('get_group_list') === 2);
      clock = at(9, 14);
      await organ.skillsTick();
      check('器官·第三日：给主人点赞学会——所有带目标的 send_like 目标只能是主人', skillOf(organ, 'owner-like').status === 'learned'
        && ft.targetedLikes().length === 1 && ft.targetedLikes().every((c) => String(c.params.user_id) === '1914889390'), JSON.stringify(ft.calls.filter((c) => c.action === 'send_like')));
      check('器官·语境边界：学会后 buildContext 带技能边界行且点名已学会技能', organ.buildContext('owner').includes('技能边界') && organ.buildContext('owner').includes('给主人点赞'));
      check('器官·点赞账：还没点过赞（rng=0.99 掷不中）——likedToday=false、累计 0', organ.status().skills.likedToday === false && organ.status().skills.likedCount === 0);
    }

    // ---- 器官·点赞小动作：掷中才点、每日至多一次、概率门、安静时段不点 ----
    const seedLearnedLike = (dir) => writeFileSync(join(dir, 'qq-state.json'), JSON.stringify({ skills: { trialDay: '', likedDay: '', likedCount: 0, lastTick: null, byId: { 'owner-like': { status: 'learned', probe: 'exists', trials: 1, lastTrialAt: '2026-11-06T02:00:00.000Z', learnedAt: '2026-11-06T02:00:00.000Z', backoffUntil: null, lastResult: 'verified', lastError: null, note: '' } } } }));
    {
      const dir = tmpData(); seedLearnedLike(dir);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new SkillTransport();
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => at(7, 14), rngFn: () => 0, config: { ...baseCfg } });
      await organ.skillsTick();
      check('点赞·掷中（rng=0 < 0.03）：给主人点 1 次、likedToday=true、累计 1', ft.targetedLikes().length === 1 && String(ft.targetedLikes()[0].params.user_id) === '1914889390' && organ.status().skills.likedToday === true && organ.status().skills.likedCount === 1);
      await organ.skillsTick();
      check('点赞·每日至多一次：同日再拍（rng 仍 0）不再点', ft.targetedLikes().length === 1 && organ.status().skills.likedCount === 1);
      organ.dispose();
    }
    {
      const dir = tmpData(); seedLearnedLike(dir);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new SkillTransport();
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => at(7, 14), rngFn: () => 0.99, config: { ...baseCfg } });
      await organ.skillsTick();
      check('点赞·概率门：rng=0.99 ≥ 0.03 → 不点', ft.targetedLikes().length === 0 && organ.status().skills.likedToday === false);
      organ.dispose();
    }
    {
      const dir = tmpData(); seedLearnedLike(dir);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new SkillTransport();
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => at(7, 23, 30), rngFn: () => 0, config: { ...baseCfg } });
      await organ.skillsTick();
      check('点赞·安静时段：23:30（rng=0）也不点', ft.targetedLikes().length === 0);
      organ.dispose();
    }

    // ---- 器官·试用未证实 → 退避 7 天 → 到期可再试 ----
    {
      const dir = tmpData();
      let clock = at(7, 14);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new SkillTransport({ get_friend_list: () => ({ nope: true }) });
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => clock, rngFn: () => 0.99, config: { ...baseCfg } });
      await organ.skillsTick();
      const e1 = readState(dir).skills?.byId?.['friend-list'] || {};
      check('未证实：返回形状不对 → 不算学会（lastResult=unproven）、退避约 +7 天、不沉淀记忆', e1.status !== 'learned' && e1.lastResult === 'unproven'
        && typeof e1.backoffUntil === 'string' && Math.abs(new Date(e1.backoffUntil).getTime() - (at(14, 14).getTime())) < 3600000 && !epiOf(dir).includes('学会了新技能：看好友列表'), JSON.stringify(e1));
      clock = at(8, 14);
      await organ.skillsTick();
      check('退避期：次日不重试好友列表（调用仍是探测 1 + 试用 1）', ft.count('get_friend_list') === 2, `calls=${ft.count('get_friend_list')}`);
      clock = at(15, 14);
      await organ.skillsTick();
      check('退避到期（+8 天）：好友列表再试一次（trials=2、仍未证实）', ft.count('get_friend_list') === 3 && readState(dir).skills?.byId?.['friend-list']?.trials === 2);
      organ.dispose();
    }

    // ---- 器官·试用抛错 → failed + 退避 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new SkillTransport({ get_group_list: () => { throw new Error('gateway boom'); } });
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => at(7, 14), rngFn: () => 0.99, config: { ...baseCfg } });
      await organ.skillsTick(); // 第 1 天：好友列表学会（试用名额先给清单顺序第一项）
      const clock2 = at(8, 14);
      const organ2clock = organ; void organ2clock; void clock2;
      organ.dispose();
      const dir2 = dir; void dir2;
      check('抛错前置：好友列表先学会（清单顺序）', epiOf(dir).includes('学会了新技能：看好友列表'));
      // 换时钟重建器官（nowFn 在构造时注入）：次日试群列表 → 网关抛错
      const organB = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => at(8, 14), rngFn: () => 0.99, config: { ...baseCfg } });
      await organB.skillsTick();
      const eg = readState(dir).skills?.byId?.['group-list'] || {};
      check('抛错：试用抛错 → lastResult=failed + 退避 + 不算学会', eg.lastResult === 'failed' && eg.status !== 'learned' && typeof eg.backoffUntil === 'string' && String(eg.lastError).includes('gateway boom'), JSON.stringify(eg));
      organB.dispose();
    }

    // ---- 器官·探测 missing / unknown：第 0 章两条硬线 ----
    {
      const dir = tmpData();
      let clock = at(7, 14);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new SkillTransport({ send_like: () => { throw new Error('unsupported action: send_like'); } });
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => clock, rngFn: () => 0.99, config: { ...baseCfg } });
      await organ.skillsTick();
      clock = at(8, 14); await organ.skillsTick();
      clock = at(9, 14); await organ.skillsTick();
      check('missing：send_like 探测=missing → 永远不试（3 天里只有 1 次探测调用、零带目标调用）', skillOf(organ, 'owner-like').probe === 'missing' && skillOf(organ, 'owner-like').status === 'undiscovered' && ft.count('send_like') === 1 && ft.targetedLikes().length === 0);
      organ.dispose();
    }
    {
      const dir = tmpData();
      let clock = at(7, 14);
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new SkillTransport({ send_like: () => { throw new Error('weird gateway mood'); }, get_friend_list: () => null });
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => clock, rngFn: () => 0.99, config: { ...baseCfg } });
      await organ.skillsTick();
      clock = at(8, 14); await organ.skillsTick();
      clock = at(9, 14); await organ.skillsTick();
      check('unknown：写类探测含糊 → 永不自动试（send_like 只有探测那 1 次）；读类探测含糊可试（试了、形状不对未证实）', skillOf(organ, 'owner-like').probe === 'unknown' && ft.count('send_like') === 1 && ft.targetedLikes().length === 0
        && readState(dir).skills?.byId?.['friend-list']?.lastResult === 'unproven', JSON.stringify(readState(dir).skills?.byId));
      organ.dispose();
    }

    // ---- 器官·安静时段 / 休息中不试（探测照常，试用冻结） ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new SkillTransport();
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => at(7, 23, 30), rngFn: () => 0.99, config: { ...baseCfg } });
      await organ.skillsTick();
      check('安静时段：只探测不试用（好友列表被调 1 次=探测、状态 discovered 未学会）', ft.count('get_friend_list') === 1 && skillOf(organ, 'friend-list').status === 'discovered');
      organ.dispose();
    }
    {
      const dir = tmpData();
      writeFileSync(join(dir, 'qq-state.json'), JSON.stringify({ drive: { day: '', studyCount: 0, restUntil: at(7, 15).toISOString(), lastTick: null } }));
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new SkillTransport();
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => at(7, 14), rngFn: () => 0.99, config: { ...baseCfg } });
      await organ.skillsTick();
      check('休息中（restUntil 未到）：只探测不试用', ft.count('get_friend_list') === 1 && skillOf(organ, 'friend-list').status === 'discovered');
      organ.dispose();
    }

    // ---- 器官·开关关短路 ----
    {
      const dir = tmpData();
      const core = new MemoryCore({ dataDir: dir, configPath: CONFIG });
      const ft = new SkillTransport();
      const organ = qqMod.startQqOrgan({ core, ctx: makeHost({ text: '好' }).ctx, dataDir: dir, log: () => {}, transport: ft,
        intentProvider: () => [], nowFn: () => at(7, 14), rngFn: () => 0, config: { ...baseCfg } });
      organ.params.set({ skillsEnabled: false });
      await organ.skillsTick();
      check('开关关：不探测、不试用、不点赞（三个动作零调用）、status.skills.enabled=false、账保持未发现', ft.count('get_friend_list') === 0 && ft.count('get_group_list') === 0 && ft.count('send_like') === 0
        && organ.status().skills.enabled === false && skillOf(organ, 'friend-list').probe === null && skillOf(organ, 'friend-list').status === 'undiscovered');
      organ.dispose();
    }

    // ---- 面板：技能习得卡 + API skills 块 ----
    {
      const organ = skillOrgan; const dir = skillDir; const core = skillCore;
      const hooks = { status: () => organ.status(), setDryRun: (v) => organ.setDryRun(v), setProactiveDryRun: (v) => organ.setProactiveDryRun(v),
        whitelistAdd: () => ({ ok: true }), whitelistRemove: () => ({ ok: true }), promoteIgnored: () => ({ ok: true }), setParams: (p) => ({ ok: true, params: organ.params.set(p || {}) }) };
      const routes = [];
      const mockCtx = { webServer: { register: (r) => { routes.push(r); return () => {}; } }, logger: { info() {}, warn() {}, error() {} }, on() {}, inject() {} };
      panelMod.startDshPanel({ core, ctx: mockCtx, dataDir: dir, log: () => {}, panelToken: 'tok23', qq: hooks });
      const route = routes.find((r) => r.path === '/yishu');
      const callRoute = (method, path, headers = {}) => new Promise((resolve) => {
        const res = { code: 0, body: '', writeHead(c) { this.code = c; }, end(b) { this.body = b || ''; resolve(this); } };
        const req = { method, url: path, headers, on: () => {} };
        route.handler(req, res);
      });
      const page = await callRoute('GET', '/yishu/');
      check('面板页：「她的生活」含「技能习得」卡 + 开关接线（life_skills / skillsEnabled）+ 已学会技能上卡', page.code === 200 && String(page.body).includes('技能习得') && String(page.body).includes('life_skills') && String(page.body).includes('skillsEnabled') && String(page.body).includes('给主人点赞'), `code=${page.code}`);
      const apiR = await callRoute('GET', '/yishu/api/qq', { 'x-yishu-token': 'tok23' });
      const sj = JSON.parse(apiR.body || '{}');
      check('面板 API：/api/qq 带 skills 块（enabled、清单 4 项、三项已学会、likedToday=false）', apiR.code === 200 && !!sj.skills && sj.skills.enabled === true && Array.isArray(sj.skills.list) && sj.skills.list.length === 4
        && sj.skills.list.filter((s) => s.status === 'learned').length === 4 && sj.skills.likedToday === false, String(apiR.body).slice(0, 160));
      organ.dispose();
    }
    await sleep(10);
  } catch (e) {
    check('技能习得测试异常', false, String((e && e.message) || e));
  }
}

const started = new Date();
for (const t of [testSecrets, testGate, testConsolidation, testWeekLater, testAffinityCaps, testConfig, testMcp, testPlugin, testPanel, testPersona, testCognitive, testEventPriority, testHumanPack, testHearing2, testOwnLife, testHumanPack2, testQzone, testStickers, testElasticLife, testWeightedSleep, testNeedsEngine, testSelfFeeling, testSkills]) {
  try { await t(); } catch (e) { if (current) check('测试函数异常', false, String((e && e.message) || e)); }
}
const passed = results.filter((r) => r.pass).length;
const md = [];
md.push('# 忆枢一期自测报告（SELFTEST）');
md.push('');
md.push(`- 时间：${started.toISOString()}（本机）`);
md.push(`- 环境：Node ${process.version} / ${process.platform}`);
md.push(`- 结果：${passed}/${results.length} 组通过`);
md.push('');
for (const r of results) {
  md.push(`## 测试 ${r.id}：${r.name} —— ${r.pass ? '✅ 通过' : '❌ 失败'}`);
  md.push('');
  for (const d of r.details) md.push(`- ${d}`);
  md.push('');
}
md.push('> 说明：所有断言走 core 公共 API 与真实落盘文件；假密码/假密钥为公开测试样例，仅出现在自测脚本内。');
writeFileSync(join(ROOT, 'SELFTEST.md'), md.join('\n'));
console.log(md.join('\n'));
process.exit(results.every((r) => r.pass) ? 0 : 1);
