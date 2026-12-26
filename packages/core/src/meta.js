// 加工与监控层（本轮新增）：注意力、直觉、元认知、梦境/预演、自我叙事、联想。
// 元认知站在所有层之上：盯置信度、盯矛盾、盯"不知道什么"——防一本正经胡说的关键层。
// 梦境/预演与真实记忆严格分开：simulations.jsonl 独立命名空间，unverified=true 是永久字段，
// retrieval 默认排除、consolidate 禁止把 simulation 提炼为语义事实（见 retrieval/consolidate 的显式过滤）。
import { readFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { clamp, round3, iso, toDate, tokenize, jaccard, localDayKey, writeFileAtomic } from './util.js';
import { briefing } from './retrieval.js';
import { getMood, compileWorldviewSummary, listBeliefs } from './state.js';
import { loadPersonality } from './persona.js';

const pad4 = (n) => String(n).padStart(4, '0');
function nextId(core, kind, prefix) {
  // 批4 / A1：store.nextSeq 已是锁内分配并即时落盘，不再整表 saveState。
  const key = `${kind}_seq`;
  if (typeof core.store.state[key] !== 'number') core.store.state[key] = 0;
  const seq = core.store.nextSeq(key);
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
// 批4 / A1：焦点是单对象读-改-写，走 updateJsonFile 在锁内新鲜读后改。
function mutateAttention(core, action, mutate) {
  return core.store.updateJsonFile(core.store.paths.focus,
    { topic: null, stack: [], busy: false, updated_at: null },
    (s) => { mutate(s); return saveAttention(core, s, action); });
}
export function setFocus(core, topic) {
  return mutateAttention(core, 'set', (s) => { s.topic = topic ? String(topic) : null; });
}
export function pushFocus(core, topic) {
  return mutateAttention(core, 'push', (s) => {
    if (s.topic) s.stack = [...(s.stack || []), s.topic];
    s.topic = String(topic);
  });
}
export function popFocus(core) {
  return mutateAttention(core, 'pop', (s) => {
    const stack = s.stack || [];
    s.topic = stack.length ? stack[stack.length - 1] : null;
    s.stack = stack.slice(0, -1);
  });
}
export function setBusy(core, busy) {
  return mutateAttention(core, 'busy', (s) => { s.busy = !!busy; });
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
  // 教训随评估同行（P3 #14 / N11）：与当前情境词面相关的旧教训一并带回——
  // Reflexion 回路的「下轮注入」在快思考面的落点（慢面走简报 lessons 段）。
  return { ...entry, basis_detail: cases.slice(0, 5).map((e) => e.event_id),
    lessons: relevantLessons(core, query, { limit: 3 }) };
}

// ================= 教训账 lessons（P3 #14 / N11） =================
// 文献定案（LITERATURE N11 附记修正）：fastEval 本就是预期账本的一种（评估
// + outcome 对账 + 准确率统计齐备），真缺口是「没有 Reflexion 式教训文本
// 沉淀」与「直觉回路零生产调用方」。本节补教训账：第一人称教训文本独立
// 成账（lessons.jsonl，只追加），带情境与保鲜期；召回按与 fastEval 同量级
// 的词面相似（jaccard ≥ 0.12，情境+教训文本合并计），过期不召回。
// 记账纪律：教训只许记「我学到了什么」（第一人称经验），不是事实——不进
// facts、不进检索语义面；自动生成（从被纠正/失败里机械提炼）本片不做：
// 「被纠正」的机械判定太脆，误报会把噪声写成教训。半自动定案：记账经
// 工具面 memory_intuition 的 lesson_add（她/宿主复盘时落账），召回与
// 注入是机械的。自动生成留给评价层机械通道（N7 片 1）接续。
export function recordLesson(core, input = {}) {
  const store = core.store;
  const text = String(input.text || '').trim();
  if (!text) return { error: 'text 必填（第一人称教训，如「我上次……下次应该……」）' };
  const now = core._now();
  const ttlDays = Number.isFinite(Number(input.ttl_days)) ? Number(input.ttl_days)
    : (Number(core.cfg?.meta?.lesson_ttl_days) || 90);
  const entry = { lesson_id: nextId(core, 'les', 'les'), at: iso(now), text,
    context: String(input.context || ''), source_event_id: input.source_event_id ? String(input.source_event_id) : null,
    tags: Array.isArray(input.tags) ? input.tags.map(String).slice(0, 6) : [],
    expires_at: iso(new Date(now.getTime() + Math.max(1, ttlDays) * 86400e3)) };
  store.appendLesson(entry);
  core.audit('lesson_recorded', { lesson_id: entry.lesson_id, has_context: !!entry.context });
  return { ok: true, lesson: entry };
}

export function listLessons(store, opts = {}) {
  const now = opts.at ? toDate(opts.at) : new Date();
  let rows = store.readLessons();
  if (opts.activeOnly) rows = rows.filter((l) => !l.expires_at || toDate(l.expires_at) > now);
  return rows;
}

export function relevantLessons(core, text, opts = {}) {
  const q = tokenize(String(text || ''));
  if (!q.size) return []; // tokenize 返回 Set：查 size 不查 length（一度因此恒空，已由组 66 冒烟抓出）
  const limit = Math.max(1, Math.min(10, Number(opts.limit) || 3));
  // 相似度口径（本账定案，与 fastEval 的 0.12 不同，理由在案）：教训的
  // context+text 拼接面远长于单条事件 summary，tokenize 的整串 token 与
  // 长面 bigram 会把 jaccard 稀释到 fastEval 阈值之下（实测同义情境约
  // 0.09–0.13）。故按 context 面与 text 面分别计、取大，阈值定 0.10——
  // context 本就是「供日后按情境召回」的短文本面，是主匹配面。
  return listLessons(core.store, { activeOnly: true, at: core._now() })
    .map((l) => ({ lesson: l, sim: Math.max(jaccard(q, tokenize(l.context || '')), jaccard(q, tokenize(l.text || ''))) }))
    .filter((x) => x.sim >= 0.10)
    .sort((a, b) => b.sim - a.sim || String(b.lesson.at).localeCompare(String(a.lesson.at)))
    .slice(0, limit)
    .map((x) => ({ lesson_id: x.lesson.lesson_id, text: x.lesson.text, at: x.lesson.at,
      context: x.lesson.context || '', similarity: round3(x.sim), note: '旧教训，未必适用于这次' }));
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
    // 教训账观测面（P3 #14 / N11）：未过期条数 + 最近三条——元认知巡检能看见
    // 「她攒了哪些教训」，过期数单列（保鲜期纪律是否在起作用）。
    lessons: (() => {
      const all = listLessons(store, { at: now });
      const active = all.filter((l) => !l.expires_at || toDate(l.expires_at) > now);
      return { total: all.length, active: active.length, expired: all.length - active.length,
        recent: active.slice(-3).reverse().map((l) => ({ lesson_id: l.lesson_id, text: l.text, at: l.at })) };
    })(),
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
// P1 #7a 自传版本留存：narrative.md 是整文件覆盖的派生产物，覆盖即永失——
// 写新版前先把现行版归档进 narrative-history/（文件名=归档时刻，只存她自己的叙事
// 全文，不带任何新内容副本），保留最近 30 份。归档是旁路留痕：整段 try/catch，
// 抛错只丢这一份历史，自传更新照常完成（巩固流水线 step 纪律）。
export const NARRATIVE_HISTORY_KEEP = 30;
const NARRATIVE_VERSION_RE = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-(\d+))?\.md$/;
const _p2 = (n) => String(n).padStart(2, '0');
function narrativeStamp(d) {
  const t = toDate(d);
  return `${t.getFullYear()}${_p2(t.getMonth() + 1)}${_p2(t.getDate())}-${_p2(t.getHours())}${_p2(t.getMinutes())}${_p2(t.getSeconds())}`;
}
function listNarrativeVersionFiles(store) {
  const dir = store.paths.narrativeHistory;
  if (!existsSync(dir)) return [];
  try { return readdirSync(dir).filter((f) => NARRATIVE_VERSION_RE.test(f)).sort(); }
  catch { return []; } // 路径异常（如被占为普通文件）时清单为空，不许拖垮 innerView
}
// 只读清单：文件名 + 归档时刻（由文件名解析），不带正文。最新在前。
export function narrativeVersions(store) {
  return listNarrativeVersionFiles(store).slice().reverse().map((f) => {
    const m = NARRATIVE_VERSION_RE.exec(f);
    return { file: f, at: `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}` };
  });
}
// 归档现行自传一份。无现行文件（首版）→ 跳过返回 null；任何失败 → 返回 null 不抛。
function archiveNarrativeVersion(store, now) {
  let name = null;
  try {
    if (!existsSync(store.paths.narrative)) return null;
    const old = readFileSync(store.paths.narrative, 'utf8');
    mkdirSync(store.paths.narrativeHistory, { recursive: true });
    const stamp = narrativeStamp(now);
    name = `${stamp}.md`;
    let n = 1;
    while (existsSync(join(store.paths.narrativeHistory, name))) { n += 1; name = `${stamp}-${n}.md`; }
    writeFileAtomic(join(store.paths.narrativeHistory, name), old);
  } catch { return null; }
  try { // 封顶修剪独立兜底：修剪失败只多留几份，无害。
    const files = listNarrativeVersionFiles(store);
    while (files.length > NARRATIVE_HISTORY_KEEP) unlinkSync(join(store.paths.narrativeHistory, files.shift()));
  } catch { /* 忽略 */ }
  return name;
}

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
  // 批4 / A1：自传是整文件派生文档，两进程同写时后写者胜——写入动作本身串行化，
  // 避免同刻交错（内容口径不变，仍以生成时刻的快照为准）。
  // P1 #7a：归档在同一锁内、写新版之前完成——锁外归档会把别人的新版当旧版存。
  let archived = null;
  store.withLock(() => {
    archived = archiveNarrativeVersion(store, now);
    writeFileAtomic(store.paths.narrative, text);
  });
  core.audit('narrative_update', { bytes: text.length, archived });
  return { path: 'narrative.md', text, archived };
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
  const idea = { idea_id: nextId(core, 'idea', 'idea'), at: iso(core._now()),
    fact_a: best.a.fact_id, fact_b: best.b.fact_id,
    text: `把「${best.a.subject}·${best.a.object}」和「${best.b.subject}·${best.b.object}」放在一起想：两者表面无关，也许能互相借力——值得主人翻一翻。`,
    generated_by: 'template', starred: false };
  // 批4 / A1：灵感箱整表在锁内追加，防与面板的星标/删除互相覆盖。
  core.store.updateJsonFile(store.paths.ideas, [], (ideas) => { ideas.push(idea); return idea; });
  core.audit('idea_generated', { idea_id: idea.idea_id });
  return { ideas: [idea] };
}

export function setIdeaStarred(core, ideaId, starred) {
  return core.store.updateJsonFile(core.store.paths.ideas, [], (ideas) => {
    const idea = ideas.find((i) => i.idea_id === ideaId);
    if (!idea) return { error: `灵感不存在：${ideaId}` };
    idea.starred = !!starred;
    return { ok: true, idea };
  });
}
export function deleteIdea(core, ideaId) {
  return core.store.updateJsonFile(core.store.paths.ideas, [], (ideas) => {
    const idx = ideas.findIndex((i) => i.idea_id === ideaId);
    if (idx < 0) return { error: `灵感不存在：${ideaId}` };
    ideas.splice(idx, 1);
    core.audit('idea_delete', { idea_id: ideaId });
    return { ok: true };
  });
}

// 内心页聚合视图
export function innerView(core) {
  return {
    narrative: readNarrative(core.store),
    narrative_versions: narrativeVersions(core.store),
    attention: getAttention(core.store),
    focus_log: focusLog(core.store, 30),
    simulations: listSimulations(core.store).slice().reverse(),
    ideas: listIdeas(core.store).slice().reverse(),
    health: metacogHealth(core),
  };
}
