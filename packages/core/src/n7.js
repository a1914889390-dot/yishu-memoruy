// N7 片 1 · B/C 件核心（设计稿 N7P1-BORROW-DESIGN §4.3/§4.1/§4.4）：
// 好感更新律（单一写者）+ 失望/回避通道（脾气账）。评价层只读不写好感——
// 全系统按事件写 affinity 的口只有本文件的 applyAffinityLawEvent（mode='law'）
// 与人工校正口（mode='set'）；证据草案路在本律开启时停产（见 consolidate.js）。
//
// 生效模式（建成默认全影子）：
//   - affinityLaw.enabled=false：本律只落 affinity.jsonl 的 law-shadow 审计行
//     （delta_applied=0），人物数值一字不动；影子增量按真行同口径算（含日钳制
//     与低好感保护），翻开关后行为与影子账可逐行对账。
//   - temper.disappoint_enabled=false：失望只落 disappointments.jsonl 影子账
//     + grievance 影子累加，不进心情；grievance 是账不是行为，没有任何生产
//     路径读它做决定（temperView/temperStatus 只供面板与 rig 查询）。
//   - temper.avoidance_enabled=false：回避档位只算只记，不驱动行为。
// 与包四期 3 共用一套 grievance 账（设计 §4.4 定式）：账落 data/temper.json，
// 字段按期 3 §3 形状预留 person 键与 tier 派生——期 3 到时用律不另建账，
// 本文件不做 patience/状态机本体。
import { deriveChannelAffect } from './affect.js';
import { iso, toDate, localDayKey, clamp } from './util.js';

const round1 = (v) => Math.round(v * 10) / 10;
const round4 = (v) => Math.round(v * 10000) / 10000;
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

// ================= B 件：好感更新律 =================

// 纯函数：事件 → 未钳制增量。P 顺利场次 +α·units（units=场次，恒 1）；
// C 承诺兑现 +β·units（重大承诺 units=2）；V 失约 −γ·units（部分兑现
// units=partial_ratio）；B 边界侵犯 −δ·units（units=件数）。
export function lawDeltaFor(kind, units = 1, cfgL = {}) {
  const u = typeof units === 'number' && Number.isFinite(units) && units > 0 ? units : 1;
  switch (kind) {
    case 'P': return round1(num(cfgL.alpha, 0.4) * u);
    case 'C': return round1(num(cfgL.beta, 1.2) * u);
    case 'V': return -round1(num(cfgL.gamma, 1.5) * u);
    case 'B': return -round1(num(cfgL.delta, 1.0) * u);
    default: return 0;
  }
}

// 本律当日已算增量（真行 law 行的 delta_computed + 影子行的 delta_computed
// 同账——影子期按真行口径累计，钳制行为与开启后逐字一致）。
function lawComputedToday(core, personId, at) {
  const day = localDayKey(at);
  return core.store.readAffinity(personId)
    .filter((e) => (e.mode === 'law' || e.mode === 'law-shadow') && localDayKey(e.ts) === day)
    .reduce((s, e) => s + (typeof e.delta_computed === 'number' ? e.delta_computed : (e.delta_applied || 0)), 0);
}

// 唯一入口。input: {kind: 'P'|'C'|'V'|'B', person_id, units?, source_id,
//   at?, via?, grievance?: 'g2'|'g3'|null}
// grievance 联动（设计 §4.4 累加表）：B 事件默认按 g3（边界侵犯）累加；
// 由冒犯（T7）触发的 B 由调用方显式传 'g2'（冒犯口径，不双计 g3）。
export function applyAffinityLawEvent(core, input = {}) {
  const cfgL = (core.cfg && core.cfg.affinityLaw) || {};
  const kind = input.kind;
  if (!['P', 'C', 'V', 'B'].includes(kind)) return { error: `未知律事件：${kind}` };
  const personId = input.person_id;
  if (!personId) return { error: 'person_id 必填' };
  const at = input.at ? toDate(input.at) : core._now();
  return core.store.withLock(() => {
    const person = core.getPerson(personId);
    if (!person) return { error: `人物不存在：${personId}` };
    let delta = lawDeltaFor(kind, input.units, cfgL);
    // 低好感保护：现值低于保护线时负向增量减半（在钳制之前）
    if (delta < 0 && typeof person.affinity === 'number' && person.affinity < num(cfgL.floor_below, 15)) {
      delta = round1(delta * num(cfgL.floor_factor, 0.5));
    }
    // 日钳制：本律当日净增量钳在 ±daily_cap 内
    const cap = num(cfgL.daily_cap, 3);
    const sumBefore = lawComputedToday(core, person.person_id, at);
    const sumAfter = clamp(sumBefore + delta, -cap, cap);
    delta = round1(sumAfter - sumBefore);
    const enabled = cfgL.enabled === true;
    const extra = { law_kind: kind, units: typeof input.units === 'number' ? input.units : 1, delta_computed: delta, via: input.via || null };
    let applied = 0, valueAfter = person.affinity;
    if (enabled && delta !== 0) {
      const r = core.adjustAffinity(person.person_id, delta, {
        mode: 'law', at, source_event_id: input.source_id || null,
        reason: `law:${kind}`, log_extra: extra,
      });
      if (!r.error) { applied = r.applied; valueAfter = r.value_after; }
    } else {
      core.store.appendAffinity({ ...extra, ts: iso(at), person_id: person.person_id,
        delta_requested: delta, delta_applied: 0, value_after: person.affinity,
        source_event_id: input.source_id || null, reason: `law-shadow:${kind}`, mode: 'law-shadow', shadow: true });
    }
    // grievance 联动（脾气账）：只在事件真成立（delta_computed 已按口径算出，
    // 含被日钳制吃掉的情形——账面积累认事件不认增量是否被钳）时累加。
    const g = input.grievance === null ? null : (input.grievance || (kind === 'B' ? 'g3' : null));
    if (g === 'g2' || g === 'g3') addGrievance(core, person.person_id, kind === 'B' ? 1 : 1, g, at, input.source_id || null);
    return { person_id: person.person_id, kind, delta_computed: delta, delta_applied: applied, value_after: valueAfter, shadow: !(enabled && delta !== 0) };
  });
}

// ================= C 件：脾气账（temper.json） =================

function emptyTemper() { return { persons: {}, evaluated: {}, neg_day: { day: '', used: 0 } }; }

function loadTemper(core) {
  const t = core.store.readJsonFile(core.store.paths.temper, emptyTemper());
  if (!t || typeof t !== 'object') return emptyTemper();
  if (!t.persons || typeof t.persons !== 'object') t.persons = {};
  if (!t.evaluated || typeof t.evaluated !== 'object') t.evaluated = {};
  if (!t.neg_day || typeof t.neg_day !== 'object') t.neg_day = { day: '', used: 0 };
  return t;
}

function personEntry(t, personId) {
  if (!t.persons[personId]) {
    t.persons[personId] = { grievance: 0, tier: 0, tier_since: null, last_event_at: null,
      last_decay_at: null, repair_until: null, last_disappoint_at: null, last_disappoint_delta: 0 };
  }
  return t.persons[personId];
}

function isOwnerTier(core, personId) {
  try { const p = core.getPerson(personId); return !!(p && p.tier === 'important'); } catch { return false; }
}

// 回避驱动与档位（纯派生）：A = clamp(grievance/scale, 0, 1)；档位线在
// cfg.temper；对爸爸（important 档）封顶 owner_tier_cap（Q4：不真冷战）。
export function deriveTier(grievance, cfgT = {}, owner = false) {
  const scale = Math.max(1e-9, num(cfgT.avoidance_scale, 3.0));
  const A = clamp((typeof grievance === 'number' ? grievance : 0) / scale, 0, 1);
  let tier = 0;
  if (A >= num(cfgT.tier3, 0.8)) tier = 3;
  else if (A >= num(cfgT.tier2, 0.55)) tier = 2;
  else if (A >= num(cfgT.tier1, 0.3)) tier = 1;
  if (owner) tier = Math.min(tier, Math.floor(num(cfgT.owner_tier_cap, 2)));
  return { A: round4(A), tier };
}

// grievance 时间衰减（读时纯计算，不落盘）：半衰期口径 v1 用
// grievance_half_life_days（片 2 惯性分化接管）；修复窗内半衰期 ×加速系数。
function decayedGrievance(entry, now, cfgT) {
  const g = typeof entry.grievance === 'number' ? entry.grievance : 0;
  if (g <= 0 || !entry.last_decay_at) return g;
  const days = Math.max(0, (toDate(now).getTime() - toDate(entry.last_decay_at).getTime()) / 86400000);
  if (days <= 0) return g;
  let half = num(cfgT.grievance_half_life_days, 3);
  if (entry.repair_until && toDate(entry.repair_until).getTime() > toDate(entry.last_decay_at).getTime()) {
    half *= num(cfgT.repair_halflife_factor, 0.4);
  }
  return round4(g * Math.pow(0.5, days / Math.max(1e-9, half)));
}

function addGrievance(core, personId, amount, coefKey, at, sourceId) {
  const cfgT = (core.cfg && core.cfg.temper) || {};
  const t = loadTemper(core);
  const added = addGrievanceOn(t, cfgT, personId, amount, coefKey, at);
  if (added > 0) core.store.writeJsonFile(core.store.paths.temper, t);
  return added;
}

// 在已加载的 temper 对象上累加（evaluateTemper 批内专用：整拍只落一次盘，
// 防与 addGrievance/noteNegativeUsed 的独立 load/save 互相覆盖）。
function addGrievanceOn(t, cfgT, personId, amount, coefKey, at) {
  const coef = coefKey === 'g1' ? num(cfgT.grievance_g1, 1.0) : coefKey === 'g2' ? num(cfgT.grievance_g2, 0.6) : num(cfgT.grievance_g3, 0.8);
  const add = round4(Math.max(0, amount) * coef);
  if (add <= 0) return 0;
  const e = personEntry(t, personId);
  e.grievance = round4(decayedGrievance(e, at, cfgT) + add);
  e.last_decay_at = iso(at);
  e.last_event_at = iso(at);
  return add;
}

// 负向日封顶账（全负性 kind 合计）：core 侧单一账本在 temper.json 的 neg_day
// ——器官负性 kind 与失望通道都先问额度、落账后回记，防两路各算各的穿顶。
export function negativeCapLeft(core, at) {
  const cfgT = (core.cfg && core.cfg.temper) || {};
  const cap = num(cfgT.neg_daily_cap, 0.35);
  const t = loadTemper(core);
  const day = localDayKey(at || core._now());
  const used = t.neg_day && t.neg_day.day === day ? (t.neg_day.used || 0) : 0;
  return Math.max(0, round4(cap - used));
}

export function noteNegativeUsed(core, deltaAbs, at) {
  const v = Math.abs(typeof deltaAbs === 'number' ? deltaAbs : 0);
  if (!(v > 0)) return;
  const when = at ? toDate(at) : core._now();
  const day = localDayKey(when);
  core.store.withLock(() => {
    const t = loadTemper(core);
    if (!t.neg_day || t.neg_day.day !== day) t.neg_day = { day, used: 0 };
    t.neg_day.used = round4((t.neg_day.used || 0) + v);
    core.store.writeJsonFile(core.store.paths.temper, t);
  });
}

// ================= C 件：失望评估 =================

function prosDueMs(p) {
  if (!p.trigger || p.trigger.type !== 'time') return NaN;
  const spec = p.trigger.spec;
  const raw = typeof spec === 'string' ? spec : (spec && (spec.at || spec.time || spec.due_at || spec.when));
  const ms = raw ? toDate(raw).getTime() : NaN;
  return Number.isFinite(ms) ? ms : NaN;
}

function bigrams(text) {
  const s = String(text || '').replace(/\s+/g, '');
  const out = new Set();
  for (let i = 0; i + 1 < s.length; i++) out.add(s.slice(i, i + 2));
  return out;
}

// 失望评估一拍（面板节拍与器官 proactiveTick 双驱动，靠 evaluated 幂等）：
// 只认有锚期望——条目带 anchor 且 promiser 非 self 才评估。结局三路：
//   on-time 兑现 → 本律 C（standing 锚按重大承诺 units=2）；
//   迟到兑现（超宽限）→ 失望（PE 按迟到比例封顶 late_pe_cap）+ 本律 V（部分）；
//   落空（到点未兑现 / 被取消 / 未兑现被归档）→ 失望（PE=1）+ 本律 V。
// 失望量 = E_x(1) × I_m(anchor.im) × PE。无锚不产失望（没回消息/冷场/没接梗
// 根本不进本函数视野——设计 §4.1 明确排除项）。
export function evaluateTemper(core, opts = {}) {
  const cfgT = (core.cfg && core.cfg.temper) || {};
  const cfgL = (core.cfg && core.cfg.affinityLaw) || {};
  const now = opts.at ? toDate(opts.at) : core._now();
  const firedPros = opts.firedPros && typeof opts.firedPros === 'object' ? opts.firedPros : {};
  const graceMs = num(cfgT.grace_minutes, 30) * 60000;
  const live = cfgT.disappoint_enabled === true;
  const summary = { evaluated: 0, fulfilled: 0, late: 0, missed: 0, disappointments: [] };
  const items = core.store.readJsonFile(core.store.paths.prospective, []);
  if (!Array.isArray(items)) return summary;
  return core.store.withLock(() => {
    const t = loadTemper(core);
    let temperDirty = false;
    // 负向额度在本拍内本地记账（整拍落盘一次）：初值 = 当日剩余额度
    const negCap = num(cfgT.neg_daily_cap, 0.35);
    let negLeft = t.neg_day && t.neg_day.day === localDayKey(now)
      ? Math.max(0, negCap - (t.neg_day.used || 0)) : negCap;
    for (const p of items) {
      if (!p || !p.pros_id || t.evaluated[p.pros_id]) continue;
      const anchor = p.anchor && typeof p.anchor === 'object' ? p.anchor : null;
      const promiser = p.promiser_id || (anchor && anchor.promiser_id) || null;
      if (!anchor || !promiser || promiser === 'self') continue;
      const firedAtRaw = p.fired_at || firedPros[p.pros_id] || null;
      const firedMs = firedAtRaw ? toDate(firedAtRaw).getTime() : NaN;
      const dueMs = prosDueMs(p);
      let outcome = null, pe = 0;
      if (Number.isFinite(firedMs)) {
        if (Number.isFinite(dueMs) && firedMs - dueMs > graceMs) {
          const lateMin = (firedMs - dueMs) / 60000;
          pe = round4(Math.min(num(cfgT.late_pe_cap, 0.6), num(cfgT.late_pe_cap, 0.6) * Math.min(1, lateMin / 720)));
          outcome = 'late';
        } else outcome = 'fulfilled';
      } else if (Number.isFinite(dueMs) && now.getTime() - dueMs > graceMs && (p.status === 'armed' || p.status === 'expired')) {
        outcome = 'missed'; pe = 1;
      } else if ((p.status === 'cancelled' || p.status === 'archived') && p.created_at
        && now.getTime() - toDate(p.created_at).getTime() > graceMs) {
        outcome = 'missed'; pe = 1; // 口头约定被取消/无声归档 = 落空（standing 锚亦走此路）
      }
      if (!outcome) continue;
      t.evaluated[p.pros_id] = { outcome, at: iso(now) };
      temperDirty = true;
      summary.evaluated++;
      if (outcome === 'fulfilled') {
        summary.fulfilled++;
        applyAffinityLawEvent(core, { kind: 'C', person_id: promiser, units: anchor.im_kind === 'standing' ? 2 : 1,
          source_id: p.pros_id, at: now, via: 'pros-fulfilled', grievance: null });
        continue;
      }
      // late / missed：失望成立
      if (outcome === 'late') summary.late++; else summary.missed++;
      const amount = round4(1 * (typeof anchor.im === 'number' ? anchor.im : 0) * pe);
      let moodDelta = 0;
      if (amount > 0) {
        addGrievanceOn(t, cfgT, promiser, amount, 'g1', now);
        temperDirty = true;
        const e = personEntry(t, promiser);
        e.last_disappoint_at = iso(now);
        if (live) {
          const aff = deriveChannelAffect({ kind: 'disappoint', amount, scale: num(cfgT.disappoint_scale, 0.5),
            relation: isOwnerTier(core, promiser) ? 'owner' : 'friend', gain: core.cfg.mood && core.cfg.mood.event_gain });
          if (aff && aff.delta < 0) {
            const capped = Math.max(aff.delta, -negLeft);
            if (capped < 0) {
              try {
                core.moodSignal({ d_valence: capped, d_energy: aff.dEnergy, source: 'n7-temper', note: `disappoint:${p.pros_id}`, at: now,
                  eval: { eval_kind: 'disappoint', eval_source_id: p.pros_id, pe, person: promiser } });
                moodDelta = capped;
                negLeft = Math.max(0, round4(negLeft + capped));
                e.last_disappoint_delta = Math.abs(capped);
              } catch { /* 心情是调制层，失败不拦评估 */ }
            }
          }
        }
        core.store.appendJsonlFile(core.store.paths.disappointLog, { kind: 'disappoint', ts: iso(now), person_id: promiser,
          pros_id: p.pros_id, amount, im: anchor.im, im_kind: anchor.im_kind, pe, outcome,
          mode: live ? 'live' : 'shadow', mood_delta: moodDelta });
        summary.disappointments.push({ person_id: promiser, pros_id: p.pros_id, amount, outcome });
      }
      applyAffinityLawEvent(core, { kind: 'V', person_id: promiser,
        units: outcome === 'late' ? num(cfgL.partial_ratio, 0.5) : 1,
        source_id: p.pros_id, at: now, via: outcome === 'late' ? 'pros-late' : 'pros-missed', grievance: null });
    }
    // grievance 衰减结算 + 档位维护（升档即时、降档冷却 1 小时至多一档、
    // 清零且 48h 无新事件 → 档位归 0）
    for (const [pid, e] of Object.entries(t.persons)) {
      const g = decayedGrievance(e, now, cfgT);
      if (g !== e.grievance) { e.grievance = g; e.last_decay_at = iso(now); temperDirty = true; }
      const owner = isOwnerTier(core, pid);
      const derived = deriveTier(e.grievance, cfgT, owner).tier;
      if (derived > e.tier) { e.tier = derived; e.tier_since = iso(now); temperDirty = true; }
      else if (derived < e.tier) {
        const clean48 = e.grievance <= 0.001 && (!e.last_event_at || now.getTime() - toDate(e.last_event_at).getTime() > 48 * 3600000);
        const cooled = !e.tier_since || now.getTime() - toDate(e.tier_since).getTime() >= 3600000;
        if (clean48) { e.tier = 0; e.tier_since = iso(now); temperDirty = true; }
        else if (cooled) { e.tier = e.tier - 1; e.tier_since = iso(now); temperDirty = true; }
      }
    }
    // 本拍负向额度消耗并账（与拍外 noteNegativeUsed 同一账本 neg_day）
    const usedNow = round4(negCap - negLeft);
    if (usedNow > 0) {
      const day = localDayKey(now);
      if (!t.neg_day || t.neg_day.day !== day) t.neg_day = { day, used: 0 };
      t.neg_day.used = round4((t.neg_day.used || 0) + usedNow);
      temperDirty = true;
    }
    if (temperDirty) core.store.writeJsonFile(core.store.paths.temper, t);
    return summary;
  });
}

// ================= C 件：修复 =================

// 对方道歉/补兑现/解释澄清的入口（器官在入站轮调用，文本即对方原话）：
// 无 open grievance 且近 7 天无失望 → 不成立（不许凭空修复）。
// 强修复 = 道歉指向具体事件（与最近一笔失望的约定内容有 bigram 交集）或
// 失望发生在 24 小时内；其余成立者为弱修复。三写：grievance 按强/弱比例
// 消减（账面，影子期同样落账以便观测）、开修复加速窗、心情定向回补
// （仅 disappoint 真行时；回补 = 原失望压幅 × repair_mood_ratio，弱修复
// 再 × weak_repair_factor，封顶不超原压幅）。
export function noteApology(core, input = {}) {
  const cfgT = (core.cfg && core.cfg.temper) || {};
  const personId = input.person_id;
  if (!personId) return { applied: false, reason: 'no-person' };
  const at = input.at ? toDate(input.at) : core._now();
  const text = String(input.text || '');
  return core.store.withLock(() => {
    const t = loadTemper(core);
    const e = t.persons[personId];
    const recentDisappoint = e && e.last_disappoint_at && at.getTime() - toDate(e.last_disappoint_at).getTime() <= 7 * 86400000;
    if (!e || (!((e.grievance || 0) > 0) && !recentDisappoint)) return { applied: false, reason: 'no-open-grievance' };
    // 强/弱判定
    let strong = recentDisappoint && at.getTime() - toDate(e.last_disappoint_at).getTime() <= 24 * 3600000;
    if (!strong && text) {
      try {
        const logs = core.store.readJsonlFile(core.store.paths.disappointLog).filter((l) => l && l.kind === 'disappoint' && l.person_id === personId);
        const last = logs[logs.length - 1];
        if (last && last.pros_id) {
          const pros = (core.store.readJsonFile(core.store.paths.prospective, []) || []).find((p) => p && p.pros_id === last.pros_id);
          if (pros && pros.content) {
            const tb = bigrams(text);
            for (const b of bigrams(pros.content)) { if (tb.has(b)) { strong = true; break; } }
          }
        }
      } catch { /* 判定失败按弱修复，不拦 */ }
    }
    const ratio = strong ? num(cfgT.repair_grievance_strong, 0.6) : num(cfgT.repair_grievance_weak, 0.25);
    const before = decayedGrievance(e, at, cfgT);
    e.grievance = round4(before * (1 - ratio));
    e.last_decay_at = iso(at);
    e.repair_until = iso(new Date(at.getTime() + num(cfgT.repair_window_hours, 2) * 3600000));
    e.last_event_at = iso(at);
    core.store.writeJsonFile(core.store.paths.temper, t);
    // 心情回补（仅真行）：以最近一笔失望的实际压幅为基数
    let moodBack = 0;
    if (cfgT.disappoint_enabled === true && e.last_disappoint_delta > 0) {
      moodBack = round4(Math.min(e.last_disappoint_delta,
        e.last_disappoint_delta * num(cfgT.repair_mood_ratio, 0.5) * (strong ? 1 : num(cfgT.weak_repair_factor, 0.4))));
      if (moodBack > 0) {
        try { core.moodSignal({ d_valence: moodBack, d_energy: 0, source: 'n7-repair', note: `repair:${strong ? 'strong' : 'weak'}`, at,
          eval: { eval_kind: 'repair', eval_source_id: null, pe: null, person: personId } }); } catch { /* 不拦 */ }
      }
    }
    core.store.appendJsonlFile(core.store.paths.disappointLog, { kind: 'repair', ts: iso(at), person_id: personId,
      strong, grievance_before: before, grievance_after: e.grievance, mood_back: moodBack,
      mode: cfgT.disappoint_enabled === true ? 'live' : 'shadow' });
    return { applied: true, strong, grievance_before: before, grievance_after: e.grievance, mood_back: moodBack };
  });
}

// ================= 查询面 =================

// 单人脾气视图（读时衰减纯计算，不落盘）：供面板/rig/期 3 钩子读。
export function temperView(core, personId, opts = {}) {
  const cfgT = (core.cfg && core.cfg.temper) || {};
  const now = opts.at ? toDate(opts.at) : core._now();
  const t = loadTemper(core);
  const e = t.persons[personId];
  if (!e) return { person_id: personId, grievance: 0, A: 0, tier: 0, repair_active: false };
  const g = decayedGrievance(e, now, cfgT);
  const owner = isOwnerTier(core, personId);
  const { A, tier } = deriveTier(g, cfgT, owner);
  return { person_id: personId, grievance: g, A, tier: cfgT.avoidance_enabled === true ? tier : (e.tier || 0),
    tier_raw: tier, repair_active: !!(e.repair_until && toDate(e.repair_until).getTime() > now.getTime()),
    last_disappoint_at: e.last_disappoint_at || null };
}

// 全局脾气状态（面板 /api/temper）：含设计目标带观测——爸爸相关失望
// 近 7 天计数（目标 ≤2 次/周，转正判读用）。
export function temperStatus(core, opts = {}) {
  const now = opts.at ? toDate(opts.at) : core._now();
  const t = loadTemper(core);
  const persons = Object.keys(t.persons).map((pid) => temperView(core, pid, { at: now }));
  let disappoint7d = 0, dadDisappoint7d = 0;
  try {
    const since = now.getTime() - 7 * 86400000;
    for (const l of core.store.readJsonlFile(core.store.paths.disappointLog)) {
      if (!l || l.kind !== 'disappoint' || toDate(l.ts).getTime() < since) continue;
      disappoint7d++;
      if (isOwnerTier(core, l.person_id)) dadDisappoint7d++;
    }
  } catch { /* 流水不可读按 0 */ }
  return { persons, evaluated_count: Object.keys(t.evaluated).length,
    disappointments_last_7d: disappoint7d, dad_disappointments_last_7d: dadDisappoint7d,
    negative_cap_left: negativeCapLeft(core, now),
    modes: { affinity_law: (core.cfg.affinityLaw || {}).enabled === true,
      disappoint: (core.cfg.temper || {}).disappoint_enabled === true,
      avoidance: (core.cfg.temper || {}).avoidance_enabled === true,
      negative_kinds: (core.cfg.temper || {}).negative_kinds_enabled === true,
      forget_shadow: (core.cfg.forget || {}).shadow_enabled !== false,
      forget_law: (core.cfg.forget || {}).law_enabled === true } };
}
