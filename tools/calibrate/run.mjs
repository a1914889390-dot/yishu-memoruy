#!/usr/bin/env node
// 忆枢 · 门控参数校准（tools/calibrate/run.mjs）
// 做什么：在一组带标签的代表性语句上，网格搜索 gate 的五维权重与双阈值，
// 以「代价最小」为目标求最优参数——代价矩阵按设计意图定：把正经事丢弃（persisted→dropped）
// 是最严重的错误（静默丢数据），把琐事放进长期记忆（dropped→persisted）次之，其余错位较轻。
// 语料来源三部分：① 用户真机安装简报里的实测锚点句；② 自测的经典样例；③ 按设计意图编写的
// 代表性日常语句。维度由 core 的 scoreCandidate 在固定背景语料下算出（与线上 _gateContext 同构），
// 搜索只做加权与阈值比较，因此穷举很快。
// 搜索范围受附录 D 允许区间约束：write_threshold ∈ [0.45, 0.80]、hold_threshold ∈ [0.20, 0.50]，
// 权重步长 0.05、每维 ≥ 0.05、和为 1。同代价时依次按：决策裕度最大、离出厂默认最近 破平。
// 用法：node tools/calibrate/run.mjs [--write]   （--write 把最优值写回 config.yaml 的 gate 段）
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreCandidate } from '../../packages/core/src/gate.js';
import { tokenize } from '../../packages/core/src/util.js';
import { loadConfig } from '../../packages/core/src/index.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONFIG = join(ROOT, 'config.yaml');

// ---------- 背景语料（模拟已用一段时间的记忆库：两个进行中项目 + 若干既往事件/事实） ----------
const BG_EVENTS = [
  '决定：F50 走 root + OpenWrt 双启动路线，TF 卡装系统',
  'F50 的物联卡到 Cloudflare 的 IP 段不通，订阅拉取失败',
  '跟老陈吃了顿饭，聊了聊近况',
  '小林问起数字会员渠道的事',
];
const BG_FACTS = [
  { subject: 'F50', predicate: 'status', object: 'OpenWrt 双启动已运行，正在调 mihomo', kind: 'project' },
  { subject: '数字渠道', predicate: 'status', object: '正在研究正规分销货源', kind: 'project' },
  { subject: '老王', predicate: '角色', object: 'F50 项目对接人', kind: 'fact' },
];
const ctx = {
  eventTokens: BG_EVENTS.map((s) => tokenize(s)),
  factTokens: BG_FACTS.map((f) => tokenize(`${f.subject} ${f.predicate} ${f.object}`)),
  projects: BG_FACTS.filter((f) => f.kind === 'project')
    .map((f) => ({ subject: f.subject, tokens: tokenize(`${f.subject} ${f.predicate} ${f.object}`) })),
};

// ---------- 标注语料（label: 落盘 persisted / 暂存 held / 丢弃 dropped） ----------
const SAMPLES = [
  // 应落盘
  { label: 'persisted', text: '决定：F50 由老王负责对接', src: '真机简报锚点（原分 0.445 只进暂存）' },
  { label: 'persisted', text: '记住：每周三下午是 F50 的对接窗口，务必提前约老王' },
  { label: 'persisted', text: '我决定远程访问先用 Tailscale 试一周，再定要不要换' },
  { label: 'persisted', text: '老陈不吃辣，他生日是下个月 15 号' },
  { label: 'persisted', text: '今天跟小林吵了一架，因为渠道报价的事，闹得很不愉快' },
  { label: 'persisted', text: '乐辰数卡的 Q 币报价 95 折，已经小额试单验证过，是正规货源' },
  { label: 'persisted', text: '截止周五必须把 F50 的订阅问题解决，不然周末没法用' },
  { label: 'persisted', text: '我承诺老王下周把测试报告发给他' },
  { label: 'persisted', text: '重要发现：物联卡换了 APN 之后能连上 Cloudflare 了' },
  { label: 'persisted', text: '跟老王聊得很开心，他答应帮我盯着订阅的备用域名' },
  { label: 'persisted', text: '公司团建定在下下周六', hints: { emphasis: 1, task_relevance: 1 }, src: 'hints 通道' },
  { label: 'persisted', text: '小林对花生过敏', hints: { emphasis: 0.9, task_relevance: 0.9 }, src: 'hints 通道（安全相关）' },
  { label: 'persisted', text: '阿May 刚加入社群，她在日本做代购，对渠道很熟' },
  { label: 'persisted', text: '决定：F50 项目改走 root 加 OpenWrt 双启动路线，务必记住，这是正在进行项目的关键决定', affect: { valence: -0.4, intensity: 0.7 }, src: '自测组 2 高价值样例' },
  // 应暂存
  { label: 'held', text: '测试记忆：老王是 F50 项目的联系人', src: '真机简报锚点（原分 0.188 被丢弃，最低要求进暂存）' },
  { label: 'held', text: '我的护照放在书房第二个抽屉里' },
  { label: 'held', text: '公司地址在东京都港区六本木三丁目' },
  { label: 'held', text: '老王是 F50 项目的联系人' },
  { label: 'held', text: '下午三点跟小林有个电话' },
  { label: 'held', text: '数字渠道那边还没回消息' },
  { label: 'held', text: 'F50 的物联卡连不上 Cloudflare，订阅还是拉不下来', src: '与背景事件近重复：复现应抬分' },
  { label: 'held', text: '今天跟老王又聊了聊 F50 的进展' },
  { label: 'held', text: '楼下新开了家拉面店', hints: { emphasis: 0.5, task_relevance: 0.5 }, src: '弱 hints 不该直升落盘' },
  { label: 'held', text: 'F50 的散热垫到了，装上温度降了，挺满意', src: '自测组 2 中价值样例' },
  // 应丢弃
  { label: 'dropped', text: '今天天气不错，随手记一下' },
  { label: 'dropped', text: '刚吃了碗面，有点咸' },
  { label: 'dropped', text: '嗯嗯，好的，知道了' },
  { label: 'dropped', text: '哈哈哈这个视频太好笑了' },
  { label: 'dropped', text: '又刷到一条讲 F50 的短视频，没什么新东西' },
  { label: 'dropped', text: '中午吃什么呢，随便吧' },
  { label: 'dropped', text: '刚睡醒，还迷糊' },
  { label: 'dropped', text: '看到篇讲 OpenWrt 的文章，感觉有点意思' },
  { label: 'dropped', text: '刚在楼下看到一只猫', hints: { emphasis: 0.3 }, src: '弱 hints 的琐事' },
  { label: 'dropped', text: '今天天气不错，随便聊聊哈哈', src: '自测组 2 低价值样例' },
];

// ---------- 代价矩阵（行=真实标签，列=预测去向） ----------
const COST = {
  persisted: { persisted: 0, held: 2, dropped: 6 },
  held: { persisted: 1.5, held: 0, dropped: 2.5 },
  dropped: { persisted: 4, held: 1, dropped: 0 },
};

// ---------- 硬约束：安全优先（校准政策，见 CALIBRATION.md） ----------
// 五维启发式的结构事实：只有新颖性一维得分的新鲜语句（无论是「老陈不吃辣」这类平铺事实，
// 还是「今天天气不错」这类琐事）分数都挤在 w_novelty × 0.85~1.0 的窄带里，靠阈值无法彼此分开——
// 同一条阈值要么全丢、要么全留。记忆系统的取舍只能是：宁可琐事进暂存待复议（可清理），
// 绝不让平铺的正经事实被静默丢弃（不可恢复）。故硬约束为：
//   ① 标注为落盘/暂存的样本一律不许被丢弃（零静默丢失）；
//   ② 调用方以强 hints 明确标注重要的，必须落盘；弱 hints 的琐事不许直升落盘；
//   ③ 真机锚点「决定句」必须落盘。
function hardOk(s, route) {
  if ((s.label === 'persisted' || s.label === 'held') && route === 'dropped') return false;
  if (s.src && s.src.includes('hints 通道')) return route === 'persisted';
  if (s.text.startsWith('决定：F50 由老王负责对接')) return route === 'persisted';
  if (s.src && s.src.includes('弱 hints 的琐事')) return route !== 'persisted';
  return true;
}
const KEYS = ['novelty', 'emphasis', 'recurrence', 'affect', 'task_relevance'];

// 每条样本只算一次五维（维度与权重/阈值无关）
for (const s of SAMPLES) {
  const { dims } = scoreCandidate({ summary: s.text, affect: s.affect || null, hints: s.hints || null }, ctx, { novelty: 0.2, emphasis: 0.2, recurrence: 0.2, affect: 0.2, task_relevance: 0.2 });
  s.dims = dims;
}
const scoreOf = (s, w) => KEYS.reduce((a, k) => a + s.dims[k] * w[k], 0);
const routeOf = (score, wt, ht) => (score >= wt ? 'persisted' : score >= ht ? 'held' : 'dropped');
function evaluate(w, wt, ht) {
  let cost = 0, correct = 0, margin = Infinity, feasible = true;
  const confusion = {};
  for (const s of SAMPLES) {
    const sc = scoreOf(s, w);
    const r = routeOf(sc, wt, ht);
    if (!hardOk(s, r)) feasible = false;
    cost += COST[s.label][r];
    if (r === s.label) correct++;
    confusion[`${s.label}→${r}`] = (confusion[`${s.label}→${r}`] || 0) + 1;
    const mg = s.label === 'persisted' ? sc - wt : s.label === 'dropped' ? ht - sc : Math.min(sc - ht, wt - sc);
    if (mg < margin) margin = mg;
  }
  return { cost, correct, margin, confusion, feasible };
}

// ---------- 网格搜索 ----------
function* weightGrid() {
  const steps = [];
  for (let v = 0.05; v <= 0.501; v += 0.05) steps.push(Math.round(v * 100) / 100);
  for (const a of steps) for (const b of steps) for (const c of steps) for (const d of steps) {
    const e = Math.round((1 - a - b - c - d) * 100) / 100;
    if (e < 0.049 || e > 0.501) continue;
    yield { novelty: a, emphasis: b, recurrence: c, affect: d, task_relevance: e };
  }
}
const cfg = loadConfig(CONFIG);
const DEF = { w: cfg.gate.weights, wt: cfg.gate.write_threshold, ht: cfg.gate.hold_threshold };
const distToDefault = (w, wt, ht) => KEYS.reduce((a, k) => a + Math.abs(w[k] - DEF.w[k]), 0) + Math.abs(wt - DEF.wt) + Math.abs(ht - DEF.ht);

let best = null;
for (const w of weightGrid()) {
  for (let wt = 0.45; wt <= 0.651; wt += 0.025) {
    for (let ht = 0.20; ht <= Math.min(0.45, wt - 0.10) + 1e-9; ht += 0.025) {
      const r = evaluate(w, Math.round(wt * 1000) / 1000, Math.round(ht * 1000) / 1000);
      if (!r.feasible) continue; // 硬约束（锚点）不满足的参数组合直接淘汰
      const cand = { w, wt: Math.round(wt * 1000) / 1000, ht: Math.round(ht * 1000) / 1000, ...r, dist: distToDefault(w, wt, ht) };
      if (!best || cand.cost < best.cost
        || (cand.cost === best.cost && cand.margin > best.margin + 1e-9)
        || (cand.cost === best.cost && Math.abs(cand.margin - best.margin) <= 1e-9 && cand.dist < best.dist)) best = cand;
    }
  }
}

const defEval = evaluate(DEF.w, DEF.wt, DEF.ht);
console.log(`语料：${SAMPLES.length} 条（落盘 ${SAMPLES.filter((s) => s.label === 'persisted').length} / 暂存 ${SAMPLES.filter((s) => s.label === 'held').length} / 丢弃 ${SAMPLES.filter((s) => s.label === 'dropped').length}）`);
console.log(`出厂默认：权重 ${JSON.stringify(DEF.w)} 阈值 ${DEF.wt}/${DEF.ht} → 正确 ${defEval.correct}/${SAMPLES.length}，代价 ${defEval.cost}，混淆 ${JSON.stringify(defEval.confusion)}`);
console.log(`校准最优：权重 ${JSON.stringify(best.w)} 阈值 ${best.wt}/${best.ht} → 正确 ${best.correct}/${SAMPLES.length}，代价 ${best.cost}，裕度 ${best.margin.toFixed(3)}，混淆 ${JSON.stringify(best.confusion)}`);
console.log('\n锚点复核（最优参数下）：');
for (const s of SAMPLES.filter((x) => x.src)) {
  const sc = scoreOf(s, best.w);
  console.log(`  [${s.src}] 期望 ${s.label} → 实际 ${routeOf(sc, best.wt, best.ht)}（分 ${sc.toFixed(3)}）｜${s.text}`);
}
const wrong = SAMPLES.filter((s) => routeOf(scoreOf(s, best.w), best.wt, best.ht) !== s.label);
if (wrong.length) {
  console.log('\n仍错分的样本（诚实清单）：');
  for (const s of wrong) console.log(`  期望 ${s.label} → 实际 ${routeOf(scoreOf(s, best.w), best.wt, best.ht)}（分 ${scoreOf(s, best.w).toFixed(3)}）｜${s.text}`);
}

if (process.argv.includes('--write')) {
  let y = readFileSync(CONFIG, 'utf8');
  const w = best.w;
  const fmt = (v) => String(Math.round(v * 1000) / 1000); // 保留三位小数，避免 toFixed 的二进制舍入把 0.475 写成 0.47
  y = y.replace(/write_threshold:\s*[\d.]+/, `write_threshold: ${fmt(best.wt)}`);
  y = y.replace(/hold_threshold:\s*[\d.]+/, `hold_threshold: ${fmt(best.ht)}`);
  y = y.replace(/weights:\s*\{[^}]*\}/, `weights: {novelty: ${w.novelty}, emphasis: ${w.emphasis}, recurrence: ${w.recurrence}, affect: ${w.affect}, task_relevance: ${w.task_relevance}}`);
  writeFileSync(CONFIG, y);
  console.log('\n已写回 config.yaml 的 gate 段（--write）。');
} else {
  console.log('\n（未写回；加 --write 才落盘 config.yaml）');
}
