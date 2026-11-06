// 驱动层（本轮新增）：主动性（开放环路 + 三驱动 + 意图队列）、预期记忆、主动学习记账。
// 主动性负责"想动"，主动学习负责"真去学并沉淀"。本体在这里只做记账与规则：
// 真正的对外发送、上网抓取由宿主/器官执行，意图过阈也只是生成意图，不自作主张。
// 纪律：对外意图默认 ask；意图内容过 scanner 分级（只许普通级、受控级脱敏）；
// 学习对外查询只出问题文本，绝不拼接任何记忆内容（第 0 章在学习通道同样生效）。
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clamp, round3, iso, toDate, daysBetween, localDayKey } from './util.js';
import { classifyText, redactControlled, SECRET, CONTROLLED } from './scanner.js';
import { getAttention } from './meta.js';
import { addBelief } from './state.js';
import { orderByPriority } from './bus.js';

const pad4 = (n) => String(n).padStart(4, '0');
function nextId(core, kind, prefix) {
  const key = `${kind}_seq`;
  if (typeof core.store.state[key] !== 'number') core.store.state[key] = 0;
  const seq = core.store.nextSeq(key);
  core.store.saveState();
  return `${prefix}_${pad4(seq)}`;
}

// ================= 开放环路 loops =================
// 环路：{loop_id, text, source(manual|commitment|prospective), person_id, created_at, due_at, base_tension, status(open|done)}
// 张力随时间增长（蔡格尼克效应）：tension = base + 天数 × 日增速，过期再加权。
export function loopTension(loop, cfg, now) {
  if (loop.status !== 'open') return 0;
  const days = Math.max(0, daysBetween(loop.created_at, now));
  let t = (loop.base_tension || 0.2) + days * cfg.drive.loop_tension_per_day;
  if (loop.due_at && toDate(loop.due_at) < toDate(now)) t += 0.2;
  return round3(clamp(t, 0, 1));
}

export function listLoops(store) { return store.readJsonFile(store.paths.loops, []); }

export function addLoop(core, input = {}) {
  const text = String(input.text || '').trim();
  if (!text) return { error: 'text 必填（未了事项内容）' };
  const loops = listLoops(core.store);
  const now = core._now();
  const loop = { loop_id: nextId(core, 'loop', 'loop'), text,
    source: input.source || 'manual', person_id: input.person_id || null,
    created_at: iso(now), due_at: input.due_at || null,
    base_tension: clamp(typeof input.base_tension === 'number' ? input.base_tension : 0.2, 0, 1),
    status: 'open' };
  loops.push(loop);
  core.store.writeJsonFile(core.store.paths.loops, loops);
  core.audit('loop_add', { loop_id: loop.loop_id, source: loop.source });
  return { ok: true, loop };
}

export function closeLoop(core, loopId, opts = {}) {
  const loops = listLoops(core.store);
  const loop = loops.find((l) => l.loop_id === loopId);
  if (!loop) return { error: `环路不存在：${loopId}` };
  loop.status = 'done';
  loop.closed_at = iso(core._now());
  core.store.writeJsonFile(core.store.paths.loops, loops);
  core.audit('loop_close', { loop_id: loopId });
  return { ok: true, loop };
}

// ================= 预期记忆 prospective =================
// 未来的意图：{pros_id, content, trigger:{type: time|event|person|topic, spec}, category, person_id, status(armed|fired|cancelled)}
export function listProspective(store) { return store.readJsonFile(store.paths.prospective, []); }

export function addProspective(core, input = {}) {
  const content = String(input.content || '').trim();
  if (!content) return { error: 'content 必填（未来要做的事）' };
  const trigger = input.trigger || {};
  if (!['time', 'event', 'person', 'topic'].includes(trigger.type)) {
    return { error: 'trigger.type 须为 time / event / person / topic' };
  }
  const items = listProspective(core.store);
  const item = { pros_id: nextId(core, 'pros', 'pros'), content,
    trigger: { type: trigger.type, spec: trigger.spec || {} },
    category: input.category || 'internal', person_id: input.person_id || null,
    status: 'armed', created_at: iso(core._now()), fired_at: null };
  items.push(item);
  core.store.writeJsonFile(core.store.paths.prospective, items);
  core.audit('prospective_add', { pros_id: item.pros_id, trigger: trigger.type });
  return { ok: true, item };
}

export function cancelProspective(core, prosId) {
  const items = listProspective(core.store);
  const it = items.find((x) => x.pros_id === prosId);
  if (!it) return { error: `预期记忆不存在：${prosId}` };
  it.status = 'cancelled';
  core.store.writeJsonFile(core.store.paths.prospective, items);
  core.audit('prospective_cancel', { pros_id: prosId });
  return { ok: true, item: it };
}

function prospectiveHit(core, item, now) {
  const spec = item.trigger.spec || {};
  const store = core.store;
  switch (item.trigger.type) {
    case 'time': return spec.at ? toDate(spec.at) <= now : false;
    case 'event': {
      const events = store.readAllEvents().filter((e) => toDate(e.recorded_at) >= toDate(item.created_at));
      if (spec.event_id) return events.some((e) => e.event_id === spec.event_id);
      if (spec.keyword) return events.some((e) => String(e.summary || '').includes(spec.keyword));
      return false;
    }
    case 'person': {
      const p = spec.person_id ? store.readPerson(spec.person_id) : null;
      return !!(p && p.last_interaction_at && toDate(p.last_interaction_at) > toDate(item.created_at));
    }
    case 'topic': {
      if (!spec.keyword) return false;
      return store.readAllEvents().some((e) => toDate(e.recorded_at) >= toDate(item.created_at) && String(e.summary || '').includes(spec.keyword));
    }
    default: return false;
  }
}

// ================= 驱动值与意图 =================
export function listIntentions(store) { return store.readJsonFile(store.paths.intentions, []); }

export function computeDrives(core, now) {
  const cfg = core.cfg;
  const at = now ? toDate(now) : core._now();
  const loops = listLoops(core.store).filter((l) => l.status === 'open');
  const tensions = loops.map((l) => ({ loop: l, tension: loopTension(l, cfg, at) }));
  const responsibility = tensions.length ? Math.max(...tensions.map((t) => t.tension)) : 0;
  const learning = loadLearning(core.store);
  const openGaps = learning.gaps.filter((g) => g.status === 'open').length;
  const curiosity = round3(clamp(openGaps * 0.2, 0, 1));
  let affinityDrive = 0, affinityRef = null;
  for (const p of core.store.listPeople()) {
    if (core.store.isSealed('person', p.person_id)) continue; // 封存隔离：不惦记封存的人
    if ((p.affinity || 0) < cfg.persona.high_affinity_threshold || !p.last_interaction_at) continue;
    const days = daysBetween(p.last_interaction_at, at);
    if (days >= 14) {
      const v = clamp(0.4 + 0.02 * (days - 14), 0, 1);
      if (v > affinityDrive) { affinityDrive = round3(v); affinityRef = { person_id: p.person_id, name: p.name, days: Math.floor(days) }; }
    }
  }
  return { responsibility: round3(responsibility), curiosity, affinity: affinityDrive,
    detail: { top_loop: tensions.sort((a, b) => b.tension - a.tension)[0] || null, open_gaps: openGaps, affinity_ref: affinityRef } };
}

function inQuietHours(cfg, now) {
  const { start, end } = cfg.drive.quiet_hours;
  if (start === end) return false;
  const h = toDate(now).getHours();
  return start < end ? (h >= start && h < end) : (h >= start || h < end);
}

// 意图内容分级（第 0 章在主动通道的落地）：只许普通级；受控级脱敏后放行；绝密直接拒绝生成。
function gradeIntentionText(core, text) {
  const cls = classifyText(text, core.cfg.guardian.controlled_mask_keep_last);
  if (cls.level === SECRET) return { ok: false, reason: '意图内容含绝密类别，拒绝生成（只记指针纪律）' };
  if (cls.level === CONTROLLED) return { ok: true, text: redactControlled(text, core.cfg.guardian.controlled_mask_keep_last).text, redacted: true };
  return { ok: true, text, redacted: false };
}

function makeIntention(core, draft, now, gate) {
  const graded = gradeIntentionText(core, draft.text);
  if (!graded.ok) return { rejected: graded.reason, text: draft.text };
  const authz = core.cfg.drive.authz[draft.category] || 'ask';
  const intention = { intention_id: nextId(core, 'intent', 'int'), type: draft.type, category: draft.category,
    authz, text: graded.text, redacted: !!graded.redacted, why: draft.why || [], ref: draft.ref || null,
    priority: draft.priority || 'normal', status: 'pending', disposition: null, suppressed_reason: null,
    dedupe_key: draft.dedupe_key || `${draft.type}:${draft.ref || ''}`, created_at: iso(now) };
  // 放行门：direct 不打扰直接放行；report/ask 受安静时段、专注模式、每日打扰上限约束
  if (authz === 'direct') intention.disposition = 'auto_ok';
  else if (gate.quiet) { intention.status = 'queued'; intention.suppressed_reason = 'quiet_hours'; }
  else if (gate.busy && intention.priority !== 'high') { intention.status = 'queued'; intention.suppressed_reason = 'attention_busy'; }
  else if (gate.interruptsToday >= core.cfg.drive.daily_interrupt_cap) { intention.status = 'queued'; intention.suppressed_reason = 'daily_interrupt_cap'; }
  else { intention.disposition = authz === 'ask' ? 'awaiting_owner' : 'surfaced'; gate.interruptsToday++; }
  return { intention };
}

// 驱动 tick：预期记忆命中 → 高优先意图；三驱动过阈 → 意图。返回本次生成/排队/拒绝清单。
export function driveTick(core, opts = {}) {
  const cfg = core.cfg;
  const now = opts.at ? toDate(opts.at) : core._now();
  const store = core.store;
  const intentions = listIntentions(store);
  const gate = { quiet: inQuietHours(cfg, now), busy: getAttention(store).busy,
    interruptsToday: intentions.filter((i) => localDayKey(i.created_at) === localDayKey(now) && (i.disposition === 'surfaced' || i.disposition === 'awaiting_owner')).length };
  const generated = [], queued = [], rejected = [], fired = [];
  const pushResult = (r) => {
    if (!r) return;
    if (r.rejected) { rejected.push(r); return; }
    intentions.push(r.intention);
    (r.intention.status === 'queued' ? queued : generated).push(r.intention);
  };
  const hasOpen = (key) => intentions.some((i) => i.dedupe_key === key && (i.status === 'pending' || i.status === 'queued'));

  // 1) 预期记忆触发检查
  const pros = listProspective(store);
  let prosChanged = false;
  for (const item of pros) {
    if (item.status !== 'armed') continue;
    if (item.person_id && store.isSealed('person', item.person_id)) continue; // 封存隔离
    if (prospectiveHit(core, item, now)) {
      item.status = 'fired'; item.fired_at = iso(now); prosChanged = true; fired.push(item.pros_id);
      pushResult(makeIntention(core, { type: 'proposal', category: item.category || 'internal', priority: 'high',
        text: item.content, ref: item.pros_id, dedupe_key: `pros:${item.pros_id}`,
        why: [`预期记忆 ${item.pros_id} 的触发条件（${item.trigger.type}）已命中`] }, now, gate));
    }
  }
  if (prosChanged) store.writeJsonFile(store.paths.prospective, pros);

  // 2) 三驱动过阈生成意图
  const drives = computeDrives(core, now);
  const th = cfg.drive.intention_threshold;
  if (drives.responsibility >= th && drives.detail.top_loop) {
    const { loop, tension } = drives.detail.top_loop;
    const key = `loop:${loop.loop_id}`;
    if (!hasOpen(key)) pushResult(makeIntention(core, { type: 'proposal', category: loop.person_id ? 'outbound' : 'self_organize',
      text: `跟进未了事项：${loop.text}`, ref: loop.loop_id, dedupe_key: key,
      why: [`开放环路「${loop.text}」张力已达 ${tension}`, `责任驱动 ${drives.responsibility} ≥ 阈值 ${th}`] }, now, gate));
  }
  if (drives.curiosity >= th) {
    const learning = loadLearning(store);
    const gap = learning.gaps.find((g) => g.status === 'open');
    if (gap) {
      const key = `learn:${gap.gap_id}`;
      if (!hasOpen(key)) pushResult(makeIntention(core, { type: 'learn', category: 'learn',
        text: `学习缺口待补：${gap.question}`, ref: gap.gap_id, dedupe_key: key,
        why: [`未关学习缺口 ${drives.detail.open_gaps} 个`, `好奇驱动 ${drives.curiosity} ≥ 阈值 ${th}`] }, now, gate));
    }
  }
  if (drives.affinity >= th && drives.detail.affinity_ref) {
    const ref = drives.detail.affinity_ref;
    const key = `affinity:${ref.person_id}`;
    if (!hasOpen(key)) pushResult(makeIntention(core, { type: 'proposal', category: 'outbound',
      text: `已 ${ref.days} 天没联系 ${ref.name} 了，要不要问候一下近况`, ref: ref.person_id, dedupe_key: key,
      why: [`${ref.name} 好感度在高好感区且 ${ref.days} 天无互动`, `亲和驱动 ${drives.affinity} ≥ 阈值 ${th}`] }, now, gate));
  }

  // 本 tick 新生成的意图按事件优先级排序（10.5 节）：预期记忆命中的意图为 high→P1，其余 normal→P2。
  // 只排顺序——放行/压住已由 makeIntention 的授权、安静时段、专注、打扰上限决定，P1 在 quiet hours 照样 queued。
  const newOnes = [...generated, ...queued];
  if (newOnes.length > 1) {
    const ordered = orderByPriority(newOnes.map((i) => ({ ref: i, priority: i.priority === 'high' ? 'P1' : 'P2', at: i.created_at })), cfg.event_priority, now).map((m) => m.ref);
    const rank = new Map(ordered.map((it, idx) => [it.intention_id, idx]));
    const byRank = (a, b) => rank.get(a.intention_id) - rank.get(b.intention_id);
    generated.sort(byRank); queued.sort(byRank);
    const tailStart = intentions.length - newOnes.length;
    intentions.splice(tailStart, newOnes.length, ...intentions.slice(tailStart).sort(byRank));
  }

  store.writeJsonFile(store.paths.intentions, intentions);
  core.audit('drive_tick', { generated: generated.length, queued: queued.length, rejected: rejected.length, fired: fired.length,
    drives: { responsibility: drives.responsibility, curiosity: drives.curiosity, affinity: drives.affinity } });
  return { at: iso(now), drives, generated, queued, rejected, fired_prospective: fired, quiet: gate.quiet, busy: gate.busy };
}

export function setIntentionStatus(core, intentionId, status) {
  const intentions = listIntentions(core.store);
  const it = intentions.find((i) => i.intention_id === intentionId);
  if (!it) return { error: `意图不存在：${intentionId}` };
  if (!['done', 'dismissed', 'pending'].includes(status)) return { error: `非法状态：${status}` };
  it.status = status;
  if (status === 'pending') { it.suppressed_reason = null; }
  core.store.writeJsonFile(core.store.paths.intentions, intentions);
  core.audit('intention_status', { intention_id: intentionId, status });
  return { ok: true, intention: it };
}

// ================= 主动学习 learning =================
// 本体侧职责：缺口记账、学习队列、按来源分级的沉淀、考试验收、能力清单更新。
// 真正的抓取与理解由宿主/器官执行后把材料交给 ingestLearned——本体不假装会上网。
export function loadLearning(store) {
  const l = store.readJsonFile(store.paths.learning, { gaps: [], queue: [], ingest_log: [] });
  return { gaps: l.gaps || [], queue: l.queue || [], ingest_log: l.ingest_log || [] };
}
function saveLearning(store, l) { store.writeJsonFile(store.paths.learning, l); }

export const GAP_SOURCES = ['failed_answer', 'corrected', 'new_entity', 'manual'];

export function recordGap(core, input = {}) {
  const question = String(input.question || '').trim();
  if (!question) return { error: 'question 必填（不知道什么，要问得出来）' };
  const source = GAP_SOURCES.includes(input.source) ? input.source : 'manual';
  const l = loadLearning(core.store);
  const now = core._now();
  const gap = { gap_id: nextId(core, 'gap', 'gap'), question, topic: input.topic || null, source,
    status: 'open', created_at: iso(now), closed_at: null, exam: null };
  const item = { item_id: nextId(core, 'learn', 'learn'), gap_id: gap.gap_id, goal: question,
    motive: source, source_plan: input.source_plan || [], status: 'queued', created_at: iso(now) };
  l.gaps.push(gap); l.queue.push(item);
  saveLearning(core.store, l);
  core.audit('learn_gap', { gap_id: gap.gap_id, source });
  return { ok: true, gap, queue_item: item };
}

export const SOURCE_TIERS = ['owner', 'authoritative', 'community'];

export function listCandidates(store) { return store.readJsonlFile(store.paths.semanticCandidates); }

// 沉淀：按来源分级定初始置信，分流到语义候选 / 程序候选 / 世界观候选。
export function ingestLearned(core, input = {}) {
  const store = core.store, cfg = core.cfg;
  const tier = input.source_tier;
  if (!SOURCE_TIERS.includes(tier)) return { error: `source_tier 须为 ${SOURCE_TIERS.join(' / ')}` };
  const kind = input.kind || 'fact';
  if (!['fact', 'procedure', 'belief'].includes(kind)) return { error: `未知沉淀类别：${kind}` };
  // 封存隔离：来源指向已封存对象时，提炼被隔离
  if (input.source_ref && (store.isSealed('person', input.source_ref) || store.isSealed('fact', input.source_ref) || store.isSealed('event', input.source_ref))) {
    return { error: '来源已封存，提炼被隔离（封存 = 全管线隔离）' };
  }
  const now = core._now();
  const l = loadLearning(store);
  const usedToday = l.ingest_log.filter((e) => localDayKey(e.at) === localDayKey(now)).length;
  if (usedToday >= cfg.learning.daily_budget) return { error: `今日学习沉淀预算已用完（${usedToday}/${cfg.learning.daily_budget}），明天再学——体力也是成本` };
  const confidence = cfg.learning.source_confidence[tier];
  const candId = nextId(core, 'cand', 'cand');
  let result;
  if (kind === 'belief') {
    // 世界观候选：走 worldview 通道（学习来源强制 candidate，见 state.addBelief）
    const beliefText = String(input.text || input.proposition || '').trim();
    if (!beliefText) return { error: 'belief 类沉淀须给 text/proposition' };
    const r = addBelief(core, { proposition: beliefText, topic: input.topic || '未分类', stance: input.stance || 'neutral',
      confidence, evidence: input.evidence || [], source_type: 'learning' });
    if (r.error) return r;
    result = { via: 'worldview', belief: r.belief };
  } else if (kind === 'procedure') {
    const text = String(input.text || '').trim();
    if (!text) return { error: 'procedure 类沉淀须给 text（方法步骤）' };
    const cls = classifyText(text, cfg.guardian.controlled_mask_keep_last);
    if (cls.level === SECRET) return core._secretBlock(cls.secrets.map((s) => s.category), 'learning-ingest');
    const body = cls.level === CONTROLLED ? redactControlled(text, cfg.guardian.controlled_mask_keep_last).text : text;
    writeFileSync(join(store.paths.procedural, 'candidates', `${candId}.md`), `# 学习沉淀（候选）：${input.topic || '未命名方法'}\n\n${body}\n\n> 来源分级：${tier}（初始置信 ${confidence}）；试过有效才晋升正式区。\n`);
    const cand = { cand_id: candId, kind, file: `candidates/${candId}.md`, topic: input.topic || null,
      confidence, source_tier: tier, source_ref: input.source_ref || null, status: 'candidate', at: iso(now), gap_id: input.gap_id || null };
    store.appendJsonlFile(store.paths.semanticCandidates, cand);
    result = { candidate: cand };
  } else {
    const f = input.fact || {};
    const text = `${f.subject || ''} ${f.predicate || ''} ${f.object || ''} ${input.text || ''}`;
    if (!String(f.subject || input.text || '').trim()) return { error: 'fact 类沉淀须给 fact{subject,predicate,object} 或 text' };
    const cls = classifyText(text, cfg.guardian.controlled_mask_keep_last);
    if (cls.level === SECRET) return core._secretBlock(cls.secrets.map((s) => s.category), 'learning-ingest');
    const cand = { cand_id: candId, kind, subject: String(f.subject || input.topic || ''), predicate: String(f.predicate || 'note'),
      object: cls.level === CONTROLLED ? redactControlled(String(f.object || input.text || ''), cfg.guardian.controlled_mask_keep_last).text : String(f.object || input.text || ''),
      confidence, source_tier: tier, source_ref: input.source_ref || null, status: 'candidate', at: iso(now), gap_id: input.gap_id || null };
    store.appendJsonlFile(store.paths.semanticCandidates, cand);
    result = { candidate: cand };
  }
  l.ingest_log.push({ at: iso(now), cand_id: candId, kind, source_tier: tier });
  saveLearning(store, l);
  core.audit('learn_ingest', { cand_id: candId, kind, source_tier: tier, confidence });
  return { ok: true, cand_id: candId, confidence, ...result };
}

// 候选晋升（语义候选 → 正式事实，仍走 core.addFact 的扫描与落盘纪律）
export function promoteCandidate(core, candId, opts = {}) {
  const store = core.store;
  const cands = listCandidates(store);
  const cand = cands.find((c) => c.cand_id === candId);
  if (!cand) return { error: `候选不存在：${candId}` };
  if (cand.status === 'promoted') return { error: `候选 ${candId} 已晋升` };
  if (cand.kind !== 'fact') return { error: `只有 fact 类候选可经此晋升（${cand.kind} 类走各自通道）` };
  const r = core.addFact({ subject: cand.subject, predicate: cand.predicate, object: cand.object,
    sources: [`learn:${cand.cand_id}`], inferred: true });
  if (r.status !== 'added') return r;
  cand.status = 'promoted'; cand.promoted_fact_id = r.fact.fact_id; cand.promoted_at = iso(core._now());
  store.rewriteJsonlFile(store.paths.semanticCandidates, cands);
  core.audit('learn_promote', { cand_id: candId, fact_id: r.fact.fact_id });
  return { ok: true, cand_id: candId, fact: r.fact };
}

// 学习沉淀结算（夜间流水线一步）：高置信（≥0.8，即主人/权威来源）的语义候选自动晋升；社区来源留候选等验证。
export function settleLearning(core, opts = {}) {
  const cands = listCandidates(core.store).filter((c) => c.status === 'candidate' && c.kind === 'fact' && c.confidence >= 0.8);
  const promoted = [];
  for (const c of cands) {
    const r = promoteCandidate(core, c.cand_id, opts);
    if (r.ok) promoted.push({ cand_id: c.cand_id, fact_id: r.fact.fact_id });
  }
  core.audit('learn_settle', { promoted: promoted.length });
  return { promoted, remaining_candidates: listCandidates(core.store).filter((c) => c.status === 'candidate').length };
}

// 考试回填：拿新知识回头答原题——答对关缺口、更新能力清单；答错缺口保持开放。
export function examResult(core, input = {}) {
  const store = core.store;
  const l = loadLearning(store);
  const gap = l.gaps.find((g) => g.gap_id === input.gap_id);
  if (!gap) return { error: `缺口不存在：${input.gap_id}` };
  const now = core._now();
  const passed = !!input.passed;
  gap.exam = { passed, note: input.note || null, at: iso(now) };
  if (passed) {
    gap.status = 'closed'; gap.closed_at = iso(now);
    const item = l.queue.find((q) => q.gap_id === gap.gap_id);
    if (item) item.status = 'done';
    const caps = store.readJsonFile(store.paths.capabilities, { skills: [] });
    const name = gap.topic || gap.question;
    const existing = caps.skills.find((s) => s.name === name);
    if (existing) { existing.via = 'exam_passed'; existing.updated_at = iso(now); }
    else caps.skills.push({ name, via: 'exam_passed', updated_at: iso(now) });
    store.writeJsonFile(store.paths.capabilities, caps);
  }
  saveLearning(store, l);
  core.audit('learn_exam', { gap_id: gap.gap_id, passed });
  return { ok: true, gap, capabilities_updated: passed };
}

// 对外查询词生成（隐私红线）：只出缺口的问题文本本身——不拼接任何人物名、事实、情节。
// 理由：出去学习时搜的是"问题"，不是主人的数据（第 0 章在学习通道的落地）。
export function learnQueryText(core, gapId) {
  const l = loadLearning(core.store);
  const gap = l.gaps.find((g) => g.gap_id === gapId);
  if (!gap) return { error: `缺口不存在：${gapId}` };
  return { gap_id: gapId, query: gap.question };
}

// 驱动页聚合视图
export function driveView(core) {
  const now = core._now();
  const cfg = core.cfg;
  const learning = loadLearning(core.store);
  return {
    drives: computeDrives(core, now),
    threshold: cfg.drive.intention_threshold,
    quiet_now: inQuietHours(cfg, now),
    quiet_hours: cfg.drive.quiet_hours,
    daily_interrupt_cap: cfg.drive.daily_interrupt_cap,
    authz: cfg.drive.authz,
    loops: listLoops(core.store).map((l) => ({ ...l, tension_now: loopTension(l, cfg, now) })),
    intentions: listIntentions(core.store).slice().reverse(),
    prospective: listProspective(core.store).slice().reverse(),
    learning: { gaps: learning.gaps.slice().reverse(), queue: learning.queue.slice().reverse(),
      open_gaps: learning.gaps.filter((g) => g.status === 'open').length,
      budget_today: { used: learning.ingest_log.filter((e) => localDayKey(e.at) === localDayKey(now)).length, limit: cfg.learning.daily_budget } },
  };
}
