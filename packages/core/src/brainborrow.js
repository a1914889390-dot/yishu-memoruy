// GitHub 大脑借鉴机制层（2026-12-19，用户授权参考完直接开干；只借机制不抄代码，
// 脑子仍忆枢 core）。本模块收三件可独立开关的机制，全部先影子/小幅：
// ① 预测误差再巩固（借 solidaxelproject/affective-episodic-memory，MIT）：
//    回忆当刻心情与记忆自身情感标记落差大 → 该记忆本应被重新激活强化。
//    影子期只落账 pred-err-shadow.jsonl，不改召回排序/强度/好感。
// ② Hebbian 共召回（借 zensation-ai/zenbrain hebbian 模块思路，Apache-2.0）：
//    同轮一起被想起的记忆对本应加强关联。影子期只记共现对，不建图不改排序。
// ③ 每轮投递上限（借 affective 每轮至多 3 条 + Aurabot 衔接层克制投递思路，MIT）：
//    影子期只记「若按上限投递会截掉几条」，不真截（简报事实上限 5 已在跑）。
// circadian 基线在 state.js、FSRS 到期复述在 retrieval.js briefing 段。
import { join } from 'node:path';
import { clamp, round3, iso, strength, daysBetween } from './util.js';

export function predErrShadowPath(store) { return join(store.dir, 'pred-err-shadow.jsonl'); }

// 纯函数：给定命中、当前心情效价、命中情感效价查询器，算影子行。
// PE = |当前心情 − 记忆情感标记|；超阈值的命中记 would_boost（转正后拟加的
// 强度增量 = boost_scale × 超阈量，封顶 boost_cap）。无情感标记（效价 0 且
// 非事件/事实）不入账，避免把中性记忆误判为落差。
export function predErrRows(hits, moodValence, valenceOf, cfg, at) {
  const c = (cfg && cfg.predErr) || {};
  const threshold = typeof c.threshold === 'number' ? c.threshold : 0.35;
  const boostScale = typeof c.boost_scale === 'number' ? c.boost_scale : 0.15;
  const boostCap = typeof c.boost_cap === 'number' ? c.boost_cap : 0.08;
  const maxRows = typeof c.max_rows_per_recall === 'number' ? c.max_rows_per_recall : 3;
  const rows = [];
  for (const h of hits || []) {
    if (h.kind !== 'event' && h.kind !== 'fact') continue;
    const mv = valenceOf(h);
    if (typeof mv !== 'number' || mv === 0) continue;
    const pe = Math.abs(moodValence - mv);
    if (pe < threshold) continue;
    rows.push({ at: iso(at), type: 'pred_err', id: h.id, kind: h.kind,
      mood_valence: round3(moodValence), memory_valence: round3(mv),
      pred_err: round3(pe), strength_now: h.strength ?? null,
      would_boost: round3(Math.min(boostCap, boostScale * (pe - threshold))),
      mode: c.enabled === true ? 'live' : 'shadow' });
    if (rows.length >= maxRows) break;
  }
  return rows;
}

// Hebbian 共召回影子行：同轮命中前 N 条两两成对（封顶防组合爆炸）。
export function hebbianRows(hits, cfg, at) {
  const c = (cfg && cfg.predErr) || {};
  if (c.hebbian_shadow_enabled === false) return [];
  const top = (hits || []).filter((h) => h.kind === 'event' || h.kind === 'fact').slice(0, 4);
  const rows = [];
  for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) {
    rows.push({ at: iso(at), type: 'hebbian_co_recall', a: top[i].id, b: top[j].id, mode: 'shadow' });
  }
  return rows;
}

// 投递上限影子行：命中数超上限时记会截掉几条（不真截）。
export function deliveryCapRow(hits, cfg, at) {
  const c = (cfg && cfg.predErr) || {};
  const cap = typeof c.delivery_cap === 'number' ? c.delivery_cap : 3;
  const n = (hits || []).length;
  if (n <= cap) return null;
  return { at: iso(at), type: 'delivery_cap', hits: n, cap, would_trim: n - cap, mode: 'shadow' };
}

// FSRS 到期复述影子落账行（2026-12-21 影子触发修复）：此前 due_review 只随
// 简报数据面输出、渲染层不消费、从不落账，且到期窗 [0.20,0.45] 对应事实
// 年龄约 96-193 天（stability 120），她最老事实才 45 天——到期量恒 0 时
// 若只记 due 行，影子账永远零样本、无法判读「窗是不是定错了」。故每拍记
// 一行全量观测：现行非 project 事实总数、到期数/到期 id（封顶 max_items）、
// 最弱强度、离到期窗上沿最近一条的预计天数。只落账，不改强度/排序/简报。
export function fsrsShadowRow(facts, cfg, at) {
  const fc = (cfg && cfg.fsrsReview) || {};
  if (fc.shadow_enabled === false) return null;
  const lo = typeof fc.due_low === 'number' ? fc.due_low : 0.20;
  const hi = typeof fc.due_high === 'number' ? fc.due_high : 0.45;
  const maxItems = typeof fc.max_items === 'number' ? fc.max_items : 3;
  const semStab = (cfg && cfg.decay && cfg.decay.stability_days && cfg.decay.stability_days.semantic) || 120;
  let total = 0; const due = []; let weakest = null; let nearest = null;
  for (const f of facts || []) {
    if (!f || f.kind === 'project' || f.superseded_by) continue;
    total++;
    const stab = f.stability_days || semStab;
    const age = Math.max(0, daysBetween(f.recorded_at || f.valid_from || at, at));
    const s = strength(age, stab);
    if (!weakest || s < weakest.strength) weakest = { id: f.fact_id, strength: round3(s), age_days: round3(age) };
    if (s >= lo && s <= hi) due.push({ id: f.fact_id, strength: round3(s) });
    else if (s > hi) {
      const eta = Math.max(0, -stab * Math.log(hi) - age);
      if (!nearest || eta < nearest.eta_days) nearest = { id: f.fact_id, strength: round3(s), eta_days: round3(eta) };
    }
  }
  due.sort((a, b) => a.strength - b.strength);
  return { at: iso(at), type: 'fsrs_review', via: 'briefing', total,
    due_count: due.length, due: due.slice(0, maxItems),
    window: [lo, hi], weakest, nearest_to_window: nearest, mode: 'shadow' };
}

// circadian 基线（借 whyever77/dafeiyu-astrbot dynamics circadian 思路，MIT）：
// 心情基线随昼夜小幅漂移——午后微高、深夜微低，余弦曲线峰值在 peak_hour。
// 只动回归目标（基线），不动事件进账；幅度小（效价 ≤0.04）防标签翻转。
export function circadianBaseline(base, date, cfg) {
  const c = (cfg && cfg.mood && cfg.mood.circadian) || {};
  if (c.enabled !== true) return base;
  const ampV = typeof c.amplitude_valence === 'number' ? c.amplitude_valence : 0.04;
  const ampE = typeof c.amplitude_energy === 'number' ? c.amplitude_energy : 0.03;
  const peak = typeof c.peak_hour === 'number' ? c.peak_hour : 15;
  const h = date.getHours() + date.getMinutes() / 60;
  const wave = Math.cos(((h - peak) / 24) * 2 * Math.PI);
  return { valence: clamp(base.valence + ampV * wave, -1, 1),
    energy: clamp(base.energy + ampE * wave, 0, 1) };
}
