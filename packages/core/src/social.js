// 社交层扩展（本轮新增）：心智理论（ToM）、群体感情、信任非对称、封存隔离。
// 都长在现有人物页与好感度结构上，不另起炉灶。
// 纪律：心智模型全部条目强制 inferred 标记（store 层校验，无标记拒绝写入）——
// 它记的是"我以为他怎么想"，不是事实，混进事实层是社交翻车的头号来源。
import { clamp, round3, iso, toDate, shortHash } from './util.js';

// ================= 心智理论 tom =================
export const TOM_KINDS = ['knows', 'wants', 'misconceptions'];

export function emptyTom() { return { knows: [], wants: [], believes_about_owner: null, misconceptions: [] }; }

export function getTom(core, personId) {
  const person = core.getPerson(personId);
  if (!person) return null;
  return { ...emptyTom(), ...(person.tom || {}) };
}

function checkInferred(entry) {
  // 强制推断标记：无 inferred:true 一律拒绝（不是宽容地补上——补上等于替推断背书）
  if (!entry || entry.inferred !== true) {
    return '心智模型条目必须带 inferred:true 标记：心智模型记的是推断，不是事实，无标记拒绝写入';
  }
  return null;
}

export function addTomEntry(core, personId, kind, entry = {}) {
  const person = core.getPerson(personId);
  if (!person) return { error: `人物不存在：${personId}` };
  if (!TOM_KINDS.includes(kind)) return { error: `未知的心智模型类别：${kind}（须为 ${TOM_KINDS.join(' / ')}）` };
  const bad = checkInferred(entry);
  if (bad) return { error: bad };
  const text = String(entry.text || '').trim();
  if (!text) return { error: 'text 必填' };
  const item = { text, confidence: clamp(typeof entry.confidence === 'number' ? entry.confidence : 0.5, 0, 1),
    inferred: true, source_event_id: entry.source_event_id || null, at: iso(core._now()) };
  // 批4 / A1：人物页在锁内新鲜读后改（updatePerson），防与好感度/互动簿记互相覆盖。
  const out = core.store.updatePerson(person.person_id, (p) => {
    p.tom = { ...emptyTom(), ...(p.tom || {}) };
    p.tom[kind] = [...(p.tom[kind] || []), item];
  });
  if (!out) return { error: `人物不存在：${personId}` };
  core.audit('tom_add', { person_id: person.person_id, kind });
  return { ok: true, person_id: person.person_id, kind, item };
}

export function setTomBeliefAboutOwner(core, personId, entry = {}) {
  const person = core.getPerson(personId);
  if (!person) return { error: `人物不存在：${personId}` };
  const bad = checkInferred(entry);
  if (bad) return { error: bad };
  const text = String(entry.text || '').trim();
  if (!text) return { error: 'text 必填' };
  const belief = { text, confidence: clamp(typeof entry.confidence === 'number' ? entry.confidence : 0.5, 0, 1),
    inferred: true, source_event_id: entry.source_event_id || null, at: iso(core._now()) };
  const out = core.store.updatePerson(person.person_id, (p) => {
    p.tom = { ...emptyTom(), ...(p.tom || {}) };
    p.tom.believes_about_owner = belief;
  });
  if (!out) return { error: `人物不存在：${personId}` };
  core.audit('tom_belief_about_owner', { person_id: person.person_id });
  return { ok: true, person_id: person.person_id, believes_about_owner: belief };
}

export function removeTomEntry(core, personId, kind, index) {
  const person = core.getPerson(personId);
  if (!person) return { error: `人物不存在：${personId}` };
  if (!TOM_KINDS.includes(kind)) return { error: `未知类别：${kind}` };
  // 下标校验以锁内新鲜读到的数组为准；越界时 mutator 返回 SKIP_WRITE 不落盘。
  let removed = null;
  const out = core.store.updatePerson(person.person_id, (p) => {
    p.tom = { ...emptyTom(), ...(p.tom || {}) };
    const arr = p.tom[kind] || [];
    if (typeof index !== 'number' || index < 0 || index >= arr.length) return core.store.SKIP_WRITE;
    [removed] = arr.splice(index, 1);
    p.tom[kind] = arr;
  });
  if (!out) return { error: `人物不存在：${personId}` };
  if (out === core.store.SKIP_WRITE) return { error: `下标越界：${index}` };
  core.audit('tom_remove', { person_id: person.person_id, kind, index });
  return { ok: true, removed };
}

// ================= 群体感情 groups =================
// 群体页：{group_id, name, type, owner_role（主人在其中的位置）, attitude(-100..100), status_note（近况）}
export function listGroups(store) { return store.readJsonFile(store.paths.groups, []); }

export function upsertGroup(core, input = {}) {
  const store = core.store;
  const now = core._now();
  // 批4 / A1：群体整表锁内读-改-写（attitude_delta 是增量口径，必须以盘面为准）。
  return store.updateJsonFile(store.paths.groups, [], (groups) => {
    let g = input.group_id ? groups.find((x) => x.group_id === input.group_id) : null;
    if (!g && input.name) g = groups.find((x) => x.name === String(input.name));
    if (!g) {
      const name = String(input.name || '').trim();
      if (!name) return { error: 'name 必填' };
      g = { group_id: input.group_id || `group_${shortHash(name).slice(0, 8)}`, name,
        type: input.type || '', owner_role: input.owner_role || '', attitude: 0, status_note: '',
        created_at: iso(now), updated_at: iso(now) };
      groups.push(g);
    }
    if (input.type != null) g.type = String(input.type);
    if (input.owner_role != null) g.owner_role = String(input.owner_role);
    if (input.status_note != null) g.status_note = String(input.status_note);
    if (typeof input.attitude === 'number') g.attitude = clamp(Math.round(input.attitude), -100, 100);
    if (typeof input.attitude_delta === 'number') g.attitude = clamp(Math.round(g.attitude + input.attitude_delta), -100, 100);
    g.updated_at = iso(now);
    core.audit('group_upsert', { group_id: g.group_id, attitude: g.attitude });
    return { ok: true, group: g };
  });
}

export function removeGroup(core, groupId) {
  const store = core.store;
  return store.updateJsonFile(store.paths.groups, [], (groups) => {
    const idx = groups.findIndex((g) => g.group_id === groupId);
    if (idx < 0) return { error: `群体不存在：${groupId}` };
    groups.splice(idx, 1);
    core.audit('group_remove', { group_id: groupId });
    return { ok: true };
  });
}

// ================= 信任非对称 =================
// 信任按 0–100 制记账（人物页 relationship.trust 历史上有 0–1 写法，读取时归一）。
// 负向变动先乘 trust_loss_multiplier（默认 1.5）：信任跌得比涨得快，恢复靠连续兑现。
// 每次变动写进 affinity.jsonl 流水（kind:'trust'），与好感度同账可查。
export function trustOf(person) {
  const t = person && person.relationship ? person.relationship.trust : null;
  if (t == null) return 50; // 未评按中性 50
  return t > 1 ? clamp(t, 0, 100) : clamp(t * 100, 0, 100);
}

export function adjustTrust(core, personId, delta, opts = {}) {
  const person = core.getPerson(personId);
  if (!person) return { error: `人物不存在：${personId}` };
  const d = Number(delta);
  if (!Number.isFinite(d) || d === 0) return { error: 'delta 须为非零数字（0–100 制）' };
  const mult = core.cfg.social.trust_loss_multiplier;
  const applied = round3(d < 0 ? d * mult : d);
  // 批4 / A1：before/after 必须以锁内新鲜读到的人物值为准计算。
  let calc = null;
  const out = core.store.updatePerson(person.person_id, (p) => {
    const before = trustOf(p);
    const after = round3(clamp(before + applied, 0, 100));
    const realApplied = round3(after - before);
    p.relationship = { ...(p.relationship || {}), trust: after };
    calc = { before, after, realApplied };
  });
  if (!out || !calc) return { error: `人物不存在：${personId}` };
  const { after, realApplied } = calc;
  const at = opts.at ? toDate(opts.at) : core._now();
  core.store.appendAffinity({ ts: iso(at), person_id: person.person_id, kind: 'trust',
    delta_requested: d, delta_applied: realApplied, value_after: after,
    source_event_id: opts.source_event_id || null, reason: opts.reason || '', mode: 'trust' });
  core.audit('trust_adjust', { person_id: person.person_id, requested: d, applied: realApplied, value_after: after, multiplier: d < 0 ? mult : 1 });
  return { person_id: person.person_id, requested: d, applied: realApplied, value_after: after, multiplier_applied: d < 0 ? mult : 1 };
}

// ================= 封存 sealed =================
// 封存 = 全管线隔离：不是删除，是锁起来。过滤点统一走 store.isSealed：
// queries（列表）/ retrieval（检索与简报）/ consolidate（回放与抽取）/ persona（信号汇入与关系面）/ learning（提炼）。
// 人物封存时连带冻结好感度（social.seal_freeze_affinity），解封时恢复封存前的冻结状态。
export const SEAL_KINDS = ['event', 'fact', 'person'];
const INDEX_KEY = { event: 'events', fact: 'facts', person: 'people' };

export function setSealed(core, kind, id, sealedFlag, opts = {}) {
  // 批4 / A1：封存索引 + 连带的人物冻结标记在同一锁内更新。
  return core.store.withLock(() => setSealedLocked(core, kind, id, sealedFlag, opts));
}

function setSealedLocked(core, kind, id, sealedFlag, opts = {}) {
  const store = core.store;
  if (!SEAL_KINDS.includes(kind)) return { error: `未知封存类别：${kind}（须为 ${SEAL_KINDS.join(' / ')}）` };
  if (!id) return { error: 'id 必填' };
  const idx = store.readSealedIndex();
  const key = INDEX_KEY[kind];
  const has = idx[key].includes(id);
  if (sealedFlag && !has) idx[key].push(id);
  if (!sealedFlag && has) idx[key] = idx[key].filter((x) => x !== id);
  store.writeSealedIndex(idx);
  if (kind === 'person') {
    const person = store.readPerson(id);
    if (person) {
      if (sealedFlag && core.cfg.social.seal_freeze_affinity && !person.affinity_frozen) {
        person.affinity_frozen = true;
        person.sealed_freeze_applied = true; // 记住这次冻结是封存连带的，解封时才恢复
        store.writePerson(person);
      } else if (!sealedFlag && person.sealed_freeze_applied) {
        person.affinity_frozen = false;
        delete person.sealed_freeze_applied;
        store.writePerson(person);
      }
    }
  }
  core.audit('seal_set', { kind, id, sealed: !!sealedFlag, reason: opts.reason || null });
  return { ok: true, kind, id, sealed: !!sealedFlag };
}

// 封存清单（面板管理用）：把索引解析成可读条目；这是唯一允许"看见"封存内容的通道（主人管理权）。
export function listSealed(core) {
  const store = core.store;
  const idx = store.readSealedIndex();
  const events = store.readAllEvents();
  const facts = store.readFacts();
  return {
    events: idx.events.map((id) => {
      const e = events.find((x) => x.event_id === id);
      return { id, summary: e ? e.summary : '（事件已不在情节流）', at: e ? e.event_at : null };
    }),
    facts: idx.facts.map((id) => {
      const f = facts.find((x) => x.fact_id === id);
      return { id, summary: f ? `${f.subject}｜${f.predicate}｜${f.object}` : '（事实不存在）' };
    }),
    people: idx.people.map((id) => {
      const p = store.readPerson(id);
      return { id, summary: p ? p.name : '（人物不存在）' };
    }),
  };
}
