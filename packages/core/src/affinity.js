// 好感度规则（设计第 3.3 节）：只认情节证据，按封顶增减；纯函数，便于单测。
import { clamp, daysBetween } from './util.js';

// 单事件封顶 + 单日累计封顶。appliedToday 为当日已落账的带符号累计。
export function clampAffinityDelta(requested, appliedToday, cfg) {
  const a = cfg.affinity;
  let d = clamp(requested, -a.event_cap, a.event_cap);
  const room = a.daily_cap - Math.abs(appliedToday);
  if (room <= 0) d = 0;
  else if (Math.sign(d) === Math.sign(appliedToday) || appliedToday === 0) d = clamp(d, -room, room);
  // 反向增减不占用同向额度，但仍受单事件封顶（上面已处理）
  return Math.round(d * 10) / 10;
}

// 长期无互动回落：自 lastInteraction / lastDrift 较晚者起，每满 7 天向 baseline 靠 1 分，不越过 baseline。
export function driftDelta(person, now, cfg) {
  const a = cfg.affinity;
  const value = person.affinity;
  if (value === a.baseline) return 0;
  const since = [person.last_interaction_at, person.last_drift_at].filter(Boolean).sort().pop();
  if (!since) return 0;
  const idleDays = daysBetween(since, now);
  const weeks = Math.floor(idleDays / 7);
  if (weeks < 1) return 0;
  const want = weeks * a.drift_per_week;
  const dist = Math.abs(value - a.baseline);
  const step = Math.min(want, dist);
  return value > a.baseline ? -step : step;
}

// 情节证据 → 建议增减（设计 3.3 证据表；巩固抽取与轻巩固共用）
export function deltaFromEvidence(ev) {
  const text = String(ev.summary || '');
  const affect = ev.affect || {};
  const v = typeof affect.valence === 'number' ? affect.valence : 0;
  const inten = typeof affect.intensity === 'number' ? affect.intensity : 0.5;
  if (/(爽约|失信|放鸽子|没兑现|食言)/.test(text)) return { delta: -6, reason: '爽约/失信证据' };
  if (/(兑现|结清|帮了|帮忙|帮上|办成|说到做到)/.test(text) && v >= 0) return { delta: 4, reason: '兑现承诺/帮上忙' };
  if (/(感谢|谢谢|夸赞|夸|想念|想你)/.test(text)) return { delta: 4, reason: '感谢/夸赞/想念' };
  if (v <= -0.3 || /(争执|不愉快|吵|闹得|冲突|批评)/.test(text)) {
    return { delta: Math.round(clamp(-4 - 4 * inten, -8, -4)), reason: '争执/不愉快互动' };
  }
  if (v >= 0.3 && inten >= 0.5) return { delta: 2, reason: '愉快的较长互动' };
  return null; // 普通寒暄不计分
}

export function affinityBand(value) {
  if (value >= 80) return '核心圈';
  if (value >= 60) return '亲近';
  if (value >= 40) return '中性熟悉';
  if (value >= 20) return '生疏';
  return '疏远/警戒';
}
