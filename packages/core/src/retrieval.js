// 基础检索（一期）：关键词种子召回 × 时间衰减 × 当前强度；向量与图扩散是二期。
// 时间感来自双时间轴：事实按 valid_from/valid_to 做时点过滤，旧事实关区间而非删除（第 4 章）。
import { tokenize, daysBetween, strength, round3, toDate } from './util.js';
import { affinityBand } from './affinity.js';

export function factValidAt(fact, at) {
  const t = toDate(at).getTime();
  const from = fact.valid_from ? new Date(fact.valid_from).getTime() : -Infinity;
  const to = fact.valid_to ? new Date(fact.valid_to).getTime() : Infinity;
  return t >= from && t <= to;
}

function coverage(queryTokens, textTokens) {
  if (!queryTokens.size) return 0;
  let hit = 0;
  for (const t of queryTokens) if (textTokens.has(t)) hit++;
  return hit / queryTokens.size;
}

function eventSeqOf(eventId) {
  const m = /_(\d+)$/.exec(eventId || '');
  return m ? Number(m[1]) : 0;
}

export function search(store, cfg, query, opts = {}) {
  const at = opts.at ? toDate(opts.at) : new Date();
  const limit = opts.limit || cfg.retrieval.default_limit;
  const includeArchived = !!opts.includeArchived;
  const archiveBelow = cfg.decay.archive_below_strength;
  const qTokens = tokenize(query);
  const hits = [];
  const lastConsolSeq = eventSeqOf(store.state.last_consolidated_event_id);
  // 心情偏置用的效价索引（事实经其来源事件继承效价）
  const eventValence = new Map();
  for (const e of store.readAllEvents()) eventValence.set(e.event_id, e.affect?.valence ?? 0);
  const factValence = new Map();
  for (const f of store.readFacts()) factValence.set(f.fact_id, eventValence.get((f.sources || [])[0]) ?? 0);

  // 语义事实（按有效区间做时点过滤）
  for (const f of store.readFacts()) {
    if (f.unverified === true) continue; // 硬规则：预演/模拟记录永不入检索（它们本不该出现在事实层，此处双保险）
    if (store.isSealed('fact', f.fact_id)) continue; // 封存隔离
    if (!factValidAt(f, at)) continue;
    const cov = coverage(qTokens, tokenize(`${f.subject} ${f.predicate} ${f.object} ${f.summary || ''}`));
    if (cov <= 0) continue;
    const age = Math.max(0, daysBetween(f.recorded_at || f.valid_from || at, at));
    const s = strength(age, f.stability_days || cfg.decay.stability_days.semantic);
    if (s < archiveBelow && !includeArchived) continue;
    hits.push({ kind: 'fact', id: f.fact_id, score: round3(cov * (0.4 + 0.6 * s)), strength: round3(s),
      text: `${f.subject}｜${f.predicate}｜${f.object}`, sources: f.sources || [], at: f.valid_from });
  }

  // 情节事件
  for (const ev of store.readAllEvents()) {
    if (ev.unverified === true) continue; // 同上：模拟记录显式排除
    if (store.isSealed('event', ev.event_id)) continue; // 封存隔离
    const cov = coverage(qTokens, tokenize(`${ev.summary} ${(ev.actors || []).join(' ')}`));
    if (cov <= 0) continue;
    const age = Math.max(0, daysBetween(ev.event_at, at));
    const consolidated = eventSeqOf(ev.event_id) <= lastConsolSeq && lastConsolSeq > 0;
    let S = consolidated ? cfg.decay.stability_days.episodic_consolidated : cfg.decay.stability_days.episodic;
    if (ev.affect && typeof ev.affect.intensity === 'number') S *= 1 + ev.affect.intensity; // 情感调制衰减
    const s = strength(age, S);
    if (s < archiveBelow && !includeArchived) continue;
    hits.push({ kind: 'event', id: ev.event_id, score: round3(cov * (0.4 + 0.6 * s)), strength: round3(s),
      text: ev.summary, sources: [ev.payload_ref || ev.event_id], at: ev.event_at });
  }

  // 人物
  for (const p of store.listPeople()) {
    if (store.isSealed('person', p.person_id)) continue; // 封存隔离
    const cov = coverage(qTokens, tokenize(`${p.name} ${(p.aliases || []).join(' ')} ${(p.traits || []).map((t) => t.text).join(' ')}`));
    if (cov <= 0) continue;
    hits.push({ kind: 'person', id: p.person_id, score: round3(cov), strength: null,
      text: `${p.name}（好感度 ${p.affinity}·${affinityBand(p.affinity)}，最近互动 ${p.last_interaction_at || '无'}）`,
      sources: [`people/${p.person_id}.md`], at: p.last_interaction_at });
  }

  // 心情偏置（可选）：只微调排序分，绝不过滤任何命中——被心情"藏起来"的事实不存在（裁决规则）。
  // 生效时被调整的命中带 biased 标记，调用方（core.recall）负责计数入元认知。
  const mb = opts.moodBias;
  if (mb && mb.strength > 0 && mb.valence) {
    for (const h of hits) {
      let v = 0;
      if (h.kind === 'event') v = eventValence.get(h.id) ?? 0;
      else if (h.kind === 'fact') v = factValence.get(h.id) ?? 0;
      if (!v) continue;
      const adj = mb.strength * mb.valence * v;
      if (adj !== 0) { h.score = round3(h.score + adj); h.biased = true; }
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit);
}

// 验收口径的组装（第 12 章）：进行中的项目与卡点 / 重要人物近况 / 仍有效的关键事实（带出处）
export function briefing(store, cfg, opts = {}) {
  const at = opts.at ? toDate(opts.at) : new Date();
  // 封存隔离：简报同样绕开封存的事实/事件/人物
  const facts = store.readFacts().filter((f) => factValidAt(f, at) && !store.isSealed('fact', f.fact_id));
  const events = store.readAllEvents().filter((e) => toDate(e.event_at) <= at && !store.isSealed('event', e.event_id));

  const projectMap = new Map();
  for (const f of facts.filter((x) => x.kind === 'project')) {
    if (!projectMap.has(f.subject)) projectMap.set(f.subject, { name: f.subject, status: null, blockers: [], sources: [] });
    const p = projectMap.get(f.subject);
    if (f.predicate === 'status') p.status = f.object;
    if (f.predicate === 'blocker') p.blockers.push(f.object);
    p.sources.push(f.fact_id);
  }
  // 情节里带 project 标记的事件补进项目动态
  for (const p of projectMap.values()) {
    const rel = events.filter((e) => e.project === p.name).sort((a, b) => toDate(b.event_at) - toDate(a.event_at));
    p.latest_event = rel.length ? { id: rel[0].event_id, at: rel[0].event_at, summary: rel[0].summary } : null;
  }

  const people = store.listPeople()
    .filter((p) => !store.isSealed('person', p.person_id))
    .sort((a, b) => (b.affinity - a.affinity) || String(b.last_interaction_at || '').localeCompare(String(a.last_interaction_at || '')))
    .map((p) => {
      const mine = events.filter((e) => (e.actors || []).includes(`person:${p.person_id}`) || String(e.summary || '').includes(p.name))
        .sort((a, b) => toDate(b.event_at) - toDate(a.event_at));
      return { person_id: p.person_id, name: p.name, affinity: p.affinity, band: affinityBand(p.affinity),
        last_interaction_at: p.last_interaction_at,
        recent: mine.length ? { id: mine[0].event_id, at: mine[0].event_at, summary: mine[0].summary } : null,
        open_loops: (p.open_loops || []).filter((l) => !l.done).map((l) => l.text) };
    });

  const keyFacts = facts.filter((f) => f.kind !== 'project')
    .map((f) => ({ ...f, _s: strength(Math.max(0, daysBetween(f.recorded_at || f.valid_from || at, at)), f.stability_days || cfg.decay.stability_days.semantic) }))
    .sort((a, b) => b._s - a._s)
    .slice(0, 10)
    .map((f) => ({ fact_id: f.fact_id, subject: f.subject, predicate: f.predicate, object: f.object,
      valid_from: f.valid_from, valid_to: f.valid_to, strength: round3(f._s), sources: f.sources || [] }));

  return { at: at.toISOString(), projects: [...projectMap.values()], people, facts: keyFacts };
}
