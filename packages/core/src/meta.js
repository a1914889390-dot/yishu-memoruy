// 加工与监控层（本轮新增）：注意力、直觉、元认知、梦境/预演、自我叙事、联想。
// 元认知站在所有层之上：盯置信度、盯矛盾、盯"不知道什么"——防一本正经胡说的关键层。
// 梦境/预演与真实记忆严格分开：simulations.jsonl 独立命名空间，unverified=true 是永久字段，
// retrieval 默认排除、consolidate 禁止把 simulation 提炼为语义事实（见 retrieval/consolidate 的显式过滤）。
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { clamp, round3, iso, toDate, tokenize, jaccard, localDayKey } from './util.js';
import { briefing } from './retrieval.js';
import { getMood, compileWorldviewSummary, listBeliefs } from './state.js';
import { loadPersonality } from './persona.js';

const pad4 = (n) => String(n).padStart(4, '0');
function nextId(core, kind, prefix) {
  const key = `${kind}_seq`;
  if (typeof core.store.state[key] !== 'number') core.store.state[key] = 0;
  const seq = core.store.nextSeq(key);
  core.store.saveState();
  return `${prefix}_${pad4(seq)}`;
}

// ================= 注意力 attention =================
// 焦点状态 {topic, stack[], busy} + 意识流日志 focus.jsonl（每次变更一条，面板可读——它在想什么，外显可见）。
export function getAttention(store) {
  return store.readJsonFile(store.paths.focus, { topic: null, stack: [], busy: false, updated_at: null });
}
function saveAttention(core, state, action) {
  state.updated_at = iso(core._now());
  core.store.writeJsonFile(core.store.paths.focus, state);
  core.store.appendJsonlFile(core.store.paths.focusLog, { at: state.updated_at, action, topic: state.topic, busy: state.busy, stack_depth: state.stack.length });
  return state;
}
export function setFocus(core, topic) {
  const s = getAttention(core.store);
  s.topic = topic ? String(topic) : null;
  return saveAttention(core, s, 'set');
}
export function pushFocus(core, topic) {
  const s = getAttention(core.store);
  if (s.topic) s.stack = [...(s.stack || []), s.topic];
  s.topic = String(topic);
  return saveAttention(core, s, 'push');
}
export function popFocus(core) {
  const s = getAttention(core.store);
  const stack = s.stack || [];
  s.topic = stack.length ? stack[stack.length - 1] : null;
  s.stack = stack.slice(0, -1);
  return saveAttention(core, s, 'pop');
}
export function setBusy(core, busy) {
  const s = getAttention(core.store);
  s.busy = !!busy;
  return saveAttention(core, s, 'busy');
}
export function focusLog(store, limit = 50) {
  return store.readJsonlFile(store.paths.focusLog).slice(-Math.max(1, limit)).reverse();
}

// ================= 直觉 intuition =================
// 快思考（系统 1）：基于相似旧事的快速评估——先给信号、后补理由，并用事后结果校准准不准。
// 每条评估都标注"直觉未经论证"，与慢思考的结论分开记账。
export function fastEval(core, input = {}) {
  const store = core.store;
  const query = String(input.query || input.topic || '');
  const qTokens = tokenize(query);
  const cases = [];
  for (const ev of store.readAllEvents()) {
    if (store.isSealed('event', ev.event_id)) continue; // 封存隔离
    const sim = jaccard(qTokens, tokenize(`${ev.summary} ${(ev.actors || []).join(' ')}`));
    if (sim >= 0.12) cases.push(ev);
  }
  const pos = cases.filter((e) => (e.affect?.valence ?? 0) >= 0.3).length;
  const neg = cases.filter((e) => (e.affect?.valence ?? 0) <= -0.3).length;
  const judged = pos + neg;
  let verdict, confidence;
  if (!cases.length || judged === 0) { verdict = '无从判断'; confidence = 0.1; }
  else {
    const ratio = pos / judged;
    verdict = ratio >= 0.65 ? '感觉可行' : ratio <= 0.35 ? '感觉不对劲' : '谨慎观望';
    confidence = round3(clamp(0.25 + 0.08 * cases.length + 0.9 * Math.abs(ratio - 0.5), 0, 0.95));
  }
  const entry = { type: 'eval', eval_id: nextId(core, 'intuition', 'int'), at: iso(core._now()),
    query, verdict, confidence, basis: { cases: cases.length, positive: pos, negative: neg },
    note: '直觉未经论证：基于相似旧事的快速评估，不是结论' };
  store.appendJsonlFile(store.paths.intuitionLog, entry);
  return { ...entry, basis_detail: cases.slice(0, 5).map((e) => e.event_id) };
}

export function recordIntuitionOutcome(core, input = {}) {
  if (!input.eval_id) return { error: 'eval_id 必填' };
  const entry = { type: 'outcome', eval_id: String(input.eval_id), correct: !!input.correct, at: iso(core._now()), note: input.note || null };
  core.store.appendJsonlFile(core.store.paths.intuitionLog, entry);
  core.audit('intuition_outcome', { eval_id: entry.eval_id, correct: entry.correct });
  return { ok: true, entry };
}

export function intuitionStats(store) {
  const rows = store.readJsonlFile(store.paths.intuitionLog);
  const outcomes = rows.filter((r) => r.type === 'outcome');
  const correct = outcomes.filter((r) => r.correct).length;
  return { samples: outcomes.length, correct,
    accuracy: outcomes.length ? round3(correct / outcomes.length) : null,
    evals: rows.filter((r) => r.type === 'eval').length };
}

// ================= 元认知 metacog =================
// 健康报告：矛盾巡检 + 张力 + 低置信信念 + 直觉准确率 + 不知道清单 + 能力清单 + 偏置计数 + 影响总账头部来源。
export function metacogHealth(core) {
  const store = core.store, cfg = core.cfg;
  const now = core._now();
  const facts = store.readFacts().filter((f) => !f.superseded_by && !store.isSealed('fact', f.fact_id));
  const byKey = new Map();
  for (const f of facts) {
    const k = `${f.subject}|${f.predicate}`;
    if (!byKey.has(k)) byKey.set(k, new Set());
    byKey.get(k).add(f.object);
  }
  const conflicts = [...byKey.entries()].filter(([, s]) => s.size > 1)
    .map(([k, s]) => ({ key: k, objects: [...s] }));
  const beliefs = listBeliefs(store);
  const intu = intuitionStats(store);
  let intuitionSuggestion;
  if (intu.samples < cfg.meta.intuition_min_samples) intuitionSuggestion = `校准样本不足（${intu.samples}/${cfg.meta.intuition_min_samples}），暂不给直觉权重建议`;
  else if (intu.accuracy >= 0.7) intuitionSuggestion = '直觉近期较准，可适当提高其在主动性触发中的权重';
  else if (intu.accuracy <= 0.45) intuitionSuggestion = '直觉近期不准，建议忽略直觉信号、只认慢思考';
  else intuitionSuggestion = '直觉准确率中等，保持现状';
  const learning = store.readJsonFile(store.paths.learning, { gaps: [] });
  const openGaps = (learning.gaps || []).filter((g) => g.status === 'open');
  const moodRaw = store.readJsonFile(store.paths.mood, { bias_count: 0 });
  const caps = store.readJsonFile(store.paths.capabilities, { skills: [] });
  const influence = store.readInfluence();
  const srcCounts = {};
  for (const e of influence) srcCounts[`${e.layer}:${e.source_type}`] = (srcCounts[`${e.layer}:${e.source_type}`] || 0) + (e.count || 1);
  const topSrc = Object.entries(srcCounts).sort((a, b) => b[1] - a[1])[0];
  const totalInfluence = Object.values(srcCounts).reduce((a, b) => a + b, 0);
  return {
    at: iso(now),
    fact_conflicts: conflicts,
    fact_conflict_count: conflicts.length,
    worldview_tensions: beliefs.filter((b) => b.status === 'tension').length,
    low_confidence_beliefs: beliefs.filter((b) => b.status === 'active' && b.confidence < 0.5).map((b) => ({ belief_id: b.belief_id, proposition: b.proposition, confidence: b.confidence })),
    intuition: { ...intu, suggestion: intuitionSuggestion },
    open_gaps: openGaps.length,
    unknown_list: openGaps.map((g) => ({ gap_id: g.gap_id, question: g.question, source: g.source })),
    capabilities: caps.skills || [],
    mood_bias_count: moodRaw.bias_count || 0,
    influence_top_source: topSrc ? { key: topSrc[0], share: totalInfluence ? Math.round((topSrc[1] / totalInfluence) * 1000) / 10 : 0 } : null,
  };
}

// ================= 梦境/预演 dreams =================
// 夜间从预期记忆/开放环路挑 1–2 件生成预演：只是沙盘推演，不是经历。
// 硬规则：simulations 独立命名空间、unverified=true 永久字段；不进 facts/events，
// 故 retrieval 天然命中不到；consolidate 的抽取也显式跳过 unverified 记录（双保险，见 consolidate/retrieval）。
export function listSimulations(store) { return store.readJsonlFile(store.paths.simulations); }

export function runDreams(core, opts = {}) {
  const store = core.store;
  const now = opts.at ? toDate(opts.at) : core._now();
  const subjects = [];
  for (const p of store.readJsonFile(store.paths.prospective, [])) {
    if (p.status === 'armed') subjects.push({ ref: p.pros_id, text: p.content, kind: 'prospective' });
  }
  for (const l of store.readJsonFile(store.paths.loops, [])) {
    if (l.status === 'open') subjects.push({ ref: l.loop_id, text: l.text, kind: 'open_loop' });
  }
  const made = [];
  for (const s of subjects.slice(0, 2)) {
    const sim = { sim_id: nextId(core, 'sim', 'sim'), at: iso(now), kind: s.kind, ref: s.ref, subject: s.text,
      scenario: `预演（未发生）：围绕「${s.text}」，先在脑子里过一遍可能的走向与卡点。`,
      plan: [`先确认「${s.text}」的现状与缺口`, '列出最可能的两种走向及各自的第一步', '把预案写回预期记忆，等触发条件命中再执行'],
      unverified: true, source: 'simulation' };
    store.appendJsonlFile(store.paths.simulations, sim);
    made.push(sim);
  }
  if (made.length) core.audit('dreams_run', { simulations: made.length });
  return { simulations: made };
}

// 预演转预案在 core 层组合（core.simToProspective：查 simulations 后调 drive.addProspective），
// 仍需触发条件命中才生成意图，不直接执行。

// ================= 自我叙事 narrative =================
// 巩固末步更新自传：模板拼装，每段附出处；无出处的内容显式标「叙事加工」——叙事可以加工，账目不能含糊。
export function updateNarrative(core, opts = {}) {
  const store = core.store;
  const now = opts.at ? toDate(opts.at) : core._now();
  const p = loadPersonality(store, now);
  const b = briefing(store, core.cfg, { at: now });
  const mood = getMood(core, { at: now });
  const L = [];
  L.push(`# 自传 · 忆枢（更新于 ${localDayKey(now)}）`);
  L.push('');
  L.push(`## 我是谁`);
  L.push(`${p.locked.identity}。核心价值观：${(p.locked.core_values || []).join('；')}。（出处：personality.json·locked）`);
  L.push('');
  L.push(`## 我在做的事`);
  if (b.projects.length) {
    for (const pr of b.projects) {
      L.push(`- ${pr.name}：${pr.status || '进行中'}${pr.blockers.length ? `；卡点：${pr.blockers.join('；')}` : ''}（出处：${(pr.sources || []).join('、') || '—'}）`);
    }
  } else L.push('（叙事加工）最近没有进行中的项目记录——这段是叙事拼装，不是事实断言。');
  L.push('');
  L.push(`## 重要的人`);
  const top = b.people.filter((x) => !store.isSealed('person', x.person_id)).slice(0, 5);
  if (top.length) {
    for (const person of top) L.push(`- ${person.name}（好感度 ${person.affinity}）：${person.recent ? person.recent.summary : '暂无近况'}（出处：people/${person.person_id}.json${person.recent ? `、${person.recent.id}` : ''}）`);
  } else L.push('（叙事加工）暂时还没有记录在册的重要人物。');
  L.push('');
  L.push(`## 最近的转折`);
  const turns = store.readAllEvents()
    .filter((e) => !store.isSealed('event', e.event_id) && e.affect && Math.abs(e.affect.valence || 0) * (e.affect.intensity || 0) >= 0.3)
    .sort((a, b2) => toDate(b2.event_at) - toDate(a.event_at)).slice(0, 3);
  if (turns.length) for (const e of turns) L.push(`- ${String(e.event_at).slice(0, 10)}：${e.summary}（出处：${e.event_id}）`);
  else L.push('（叙事加工）最近没有情绪强度够高的事件可称转折。');
  L.push('');
  L.push(`## 此刻的状态`);
  L.push(`心情${mood.quadrant}（效价 ${mood.valence}、精力 ${mood.energy}）。${compileWorldviewSummary(core) || '世界观尚在形成中'}。（出处：mood.json、semantic/beliefs.jsonl）`);
  L.push('');
  const text = L.join('\n');
  writeFileSync(store.paths.narrative, text);
  core.audit('narrative_update', { bytes: text.length });
  return { path: 'narrative.md', text };
}

export function readNarrative(store) {
  return existsSync(store.paths.narrative) ? readFileSync(store.paths.narrative, 'utf8') : '';
}

// ================= 联想 ideation =================
// 巩固时抽两条语义距离远的事实，模板组合成灵感卡进灵感箱（generated_by=template 标注；
// 宿主模型增强留接口——本体只负责记账与规则，不假装有创意）。
export function listIdeas(store) { return store.readJsonFile(store.paths.ideas, []); }

export function runIdeation(core, opts = {}) {
  const store = core.store;
  const facts = store.readFacts().filter((f) => !f.superseded_by && !store.isSealed('fact', f.fact_id));
  if (facts.length < 2) return { ideas: [] };
  let best = null;
  for (let i = 0; i < facts.length; i++) {
    for (let j = i + 1; j < facts.length; j++) {
      const sim = jaccard(tokenize(`${facts[i].subject} ${facts[i].object}`), tokenize(`${facts[j].subject} ${facts[j].object}`));
      if (!best || sim < best.sim) best = { a: facts[i], b: facts[j], sim };
    }
  }
  if (!best || best.sim >= 0.34) return { ideas: [] };
  const ideas = listIdeas(store);
  const idea = { idea_id: nextId(core, 'idea', 'idea'), at: iso(core._now()),
    fact_a: best.a.fact_id, fact_b: best.b.fact_id,
    text: `把「${best.a.subject}·${best.a.object}」和「${best.b.subject}·${best.b.object}」放在一起想：两者表面无关，也许能互相借力——值得主人翻一翻。`,
    generated_by: 'template', starred: false };
  ideas.push(idea);
  store.writeJsonFile(store.paths.ideas, ideas);
  core.audit('idea_generated', { idea_id: idea.idea_id });
  return { ideas: [idea] };
}

export function setIdeaStarred(core, ideaId, starred) {
  const ideas = listIdeas(core.store);
  const idea = ideas.find((i) => i.idea_id === ideaId);
  if (!idea) return { error: `灵感不存在：${ideaId}` };
  idea.starred = !!starred;
  core.store.writeJsonFile(core.store.paths.ideas, ideas);
  return { ok: true, idea };
}
export function deleteIdea(core, ideaId) {
  const ideas = listIdeas(core.store);
  const next = ideas.filter((i) => i.idea_id !== ideaId);
  if (next.length === ideas.length) return { error: `灵感不存在：${ideaId}` };
  core.store.writeJsonFile(core.store.paths.ideas, next);
  core.audit('idea_delete', { idea_id: ideaId });
  return { ok: true };
}

// 内心页聚合视图
export function innerView(core) {
  return {
    narrative: readNarrative(core.store),
    attention: getAttention(core.store),
    focus_log: focusLog(core.store, 30),
    simulations: listSimulations(core.store).slice().reverse(),
    ideas: listIdeas(core.store).slice().reverse(),
    health: metacogHealth(core),
  };
}
