// 写入门控（设计第 5.1 节）：五维打分 → 决定去向。
// 一期为启发式打分（词库 + 相似度 + 结构化信号）；调用方（模型）可通过 hints 覆盖任一维度，
// 后续可整体替换为小模型打分而不动流水线。
import { tokenize, jaccard, clamp, round3 } from './util.js';

const EMPHASIS_WORDS = ['记住', '记得', '别忘', '别忘了', '重要', '务必', '以后都', '决定', '卡点', '截止', '承诺', '小心', '注意', '关键', '必须', '千万', '提醒我'];
const AFFECT_POS = ['开心', '高兴', '满意', '感谢', '谢谢', '喜欢', '顺利', '太好了', '感动', '愉快'];
const AFFECT_NEG = ['生气', '难过', '不愉快', '失望', '着急', '糟糕', '郁闷', '不满', '愤怒', '尴尬', '争执', '闹得'];

function lexiconScore(text, words, per) {
  let hits = 0;
  for (const w of words) if (text.includes(w)) hits++;
  return clamp(hits * per, 0, 1);
}

// candidate: {summary, affect?, projects?: string[]}
// ctx: {eventTokens: Set[], factTokens: Set[], projects: [{subject, tokens:Set}], hints?: {}}
export function scoreCandidate(candidate, ctx, weights) {
  const text = String(candidate.summary || '');
  const tokens = tokenize(text);
  const hints = candidate.hints || ctx.hints || {};
  const dims = {};

  // 新颖性：与已有事件/事实的最大相似度的补
  const corpus = [...(ctx.eventTokens || []), ...(ctx.factTokens || [])];
  if (!corpus.length) dims.novelty = 0.75;
  else {
    let maxSim = 0;
    for (const set of corpus) { const s = jaccard(tokens, set); if (s > maxSim) maxSim = s; }
    dims.novelty = clamp(1 - maxSim, 0.05, 1);
  }

  // 用户强调：词库命中或调用方提示
  dims.emphasis = lexiconScore(text, EMPHASIS_WORDS, 0.3);

  // 复现频次：与既往事件的相似计数
  let similar = 0;
  for (const set of ctx.eventTokens || []) if (jaccard(tokens, set) >= 0.45) similar++;
  dims.recurrence = similar ? clamp(0.45 + 0.3 * similar, 0, 1) : 0;

  // 情感强度：结构化 affect 优先，否则词库兜底
  if (candidate.affect && typeof candidate.affect.valence === 'number') {
    dims.affect = clamp(Math.abs(candidate.affect.valence) * 0.6 + clamp(candidate.affect.intensity ?? 0, 0, 1) * 0.4, 0, 1);
  } else {
    dims.affect = (AFFECT_POS.some((w) => text.includes(w)) || AFFECT_NEG.some((w) => text.includes(w))) ? 0.45 : 0;
  }

  // 任务相关性：与进行中项目（语义层 kind=project 的事实）的关键词重合
  let rel = 0;
  for (const p of ctx.projects || []) {
    const subjectTokens = tokenize(p.subject);
    const subjectHit = [...subjectTokens].some((t) => tokens.has(t));
    let otherHits = 0;
    for (const t of p.tokens) if (tokens.has(t) && !subjectTokens.has(t)) otherHits++;
    rel = Math.max(rel, clamp((subjectHit ? 0.55 : 0) + 0.15 * otherHits, 0, 1));
  }
  dims.task_relevance = rel;

  // 调用方提示覆盖（模型打分通道）
  for (const k of ['novelty', 'emphasis', 'recurrence', 'affect', 'task_relevance']) {
    if (typeof hints[k] === 'number') dims[k] = clamp(hints[k], 0, 1);
  }

  const score = round3(
    dims.novelty * weights.novelty + dims.emphasis * weights.emphasis +
    dims.recurrence * weights.recurrence + dims.affect * weights.affect +
    dims.task_relevance * weights.task_relevance
  );
  return { score, dims: Object.fromEntries(Object.entries(dims).map(([k, v]) => [k, round3(v)])) };
}

export function routeFor(score, cfg) {
  if (score >= cfg.gate.write_threshold) return 'persisted';   // 写入长期记忆（情节流 + 晋升候选）
  if (score >= cfg.gate.hold_threshold) return 'held';         // 只留情节流，等巩固复议
  return 'dropped';                                            // 丢弃（计数留审计）
}
