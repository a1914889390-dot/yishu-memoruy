// 基础检索（一期）：关键词种子召回 × 时间衰减 × 当前强度；向量与图扩散是二期。
// 时间感来自双时间轴：事实按 valid_from/valid_to 做时点过滤，旧事实关区间而非删除（第 4 章）。
import { tokenize, tokenizeMemo, daysBetween, strength, round3, toDate } from './util.js';
import { affinityBand } from './affinity.js';

// valid_from / valid_to 由 localDayKey 落盘，是进程本地帧的「日」字符串
// （util.localDayKey 按本地年月日取日）。new Date('YYYY-MM-DD') 按 ECMAScript
// 规范解析为 UTC 午夜，在 Asia/Shanghai 下等于本地 08:00——当日 00:00–08:00
// 新立的事实会被误判尚未生效，夜间巩固（03:00）的冲突判定正落在这个盲窗里
// （grind45 rig 暴露，grind46 修）。口径与全仓本地帧对齐：日字符串按本地午夜
// 起算，有效区间取半开 [valid_from 日本地 00:00, valid_to 日本地 00:00)——
// valid_to 是关区间日，关旧与新事实 valid_from 恒同日（consolidate 关旧立新），
// 半开保证同日交替不重叠。带时刻的全 ISO 值（旧格式/外部传入）沿用瞬时解析
// （from 含界、to 含界，与旧行为一致），读取不炸。
function dayKeyStartMs(v) {
  if (typeof v !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
}

export function factValidAt(fact, at) {
  const t = toDate(at).getTime();
  if (fact.valid_from) {
    const ds = dayKeyStartMs(fact.valid_from);
    const from = ds !== null ? ds : new Date(fact.valid_from).getTime();
    if (!(t >= from)) return false;
  }
  if (fact.valid_to) {
    const ds = dayKeyStartMs(fact.valid_to);
    if (ds !== null) { if (!(t < ds)) return false; }
    else if (!(t <= new Date(fact.valid_to).getTime())) return false;
  }
  return true;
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

// ================= 元记忆置信信号（P1 #8a / N1） =================
// 全部机械派生、确定性可复算、零模型参与（禁自报，grind28 口径的延伸）：
// 分量在 search/briefing 内由已加载的事实/事件表直接算，档位由此处纯函数合成。
// 本层只产信号，不改排序、不改过滤、不改返回条数；表达层怎么用是 8b 的事。

// 与 meta.js metacogHealth 的 fact_conflicts 同口径的冲突键集合：现行事实按
// subject|predicate 分组、同组 ≥2 个不同 object 即冲突。metacog 以 !superseded_by
// 判现行，此处再叠 factValidAt 时点过滤——当前时刻两者等价（被 supersede 的事实
// valid_to 已关），历史时点查询以时点口径为准，不与巡检打架。
function conflictedFactKeys(facts, at, store) {
  const byKey = new Map();
  for (const f of facts || []) {
    if (!f || f.unverified === true || f.superseded_by) continue;
    if (store.isSealed('fact', f.fact_id)) continue;
    if (!factValidAt(f, at)) continue;
    const k = `${f.subject}|${f.predicate}`;
    if (!byKey.has(k)) byKey.set(k, new Set());
    byKey.get(k).add(f.object);
  }
  const out = new Set();
  for (const [k, objs] of byKey) if (objs.size > 1) out.add(k);
  return out;
}

// 档位合成：solid（确信）= (证据 ≥ 阈值 且 强度 ≥ 线 且 无冲突) 或
// (原文命中 且 强度 ≥ 原文线 且 无冲突)；其余一律 fuzzy（含冲突、派生单源、
// 强度缺失如人物命中）——缺数据给显式低置信，绝不静默满置信。
// 阈值全在 config.retrieval.confidence，8c 校准只调阈值不改公式。
export function confidenceTier(hit, cfg) {
  const c = (cfg && cfg.retrieval && cfg.retrieval.confidence) || {};
  const minEv = typeof c.solid_min_evidence === 'number' ? c.solid_min_evidence : 2;
  const minS = typeof c.solid_min_strength === 'number' ? c.solid_min_strength : 0.5;
  const minV = typeof c.verbatim_min_strength === 'number' ? c.verbatim_min_strength : 0.6;
  if (!hit || hit.conflicted) return 'fuzzy';
  if (hit.derived && hit.ev_count === 1) return 'fuzzy';
  const s = typeof hit.strength === 'number' ? hit.strength : null;
  if (s === null || s < minS) return 'fuzzy';
  if ((hit.ev_count || 0) >= minEv) return 'solid';
  if (hit.verbatim && s >= minV) return 'solid';
  return 'fuzzy';
}

// 查询级档位：零命中，或全部命中都弱于归档线（decay.archive_below_strength）
// → 'none'（无可用记录）；否则 'ok'。人物命中 strength 恒 null，是实存记录，
// 不计弱命中——只有事实/事件的衰减强度参与「全弱」判定。
export function queryTierOf(hits, cfg) {
  if (!hits || !hits.length) return 'none';
  const below = cfg && cfg.decay && typeof cfg.decay.archive_below_strength === 'number'
    ? cfg.decay.archive_below_strength : 0.20;
  const allWeak = hits.every((h) => typeof h.strength === 'number' && h.strength < below);
  return allWeak ? 'none' : 'ok';
}

// 学习缺口命中（known_gap）：query 与 open 缺口的问题词面 jaccard ≥ 阈值。
// 与 none 区分：none 是没查到，known_gap 是她明确记着这里有个洞。
export function gapMatches(query, gaps, cfg) {
  const c = (cfg && cfg.retrieval && cfg.retrieval.confidence) || {};
  const th = typeof c.gap_jaccard === 'number' ? c.gap_jaccard : 0.3;
  const q = tokenize(query);
  if (!q.size) return [];
  const out = [];
  for (const g of gaps || []) {
    if (!g || g.status !== 'open' || !g.question) continue;
    const t = tokenize(g.question);
    if (!t.size) continue;
    let inter = 0;
    for (const x of q) if (t.has(x)) inter++;
    const jac = inter / (q.size + t.size - inter);
    if (jac >= th) out.push(g.gap_id);
  }
  return out;
}

export function search(store, cfg, query, opts = {}) {
  const at = opts.at ? toDate(opts.at) : new Date();
  const limit = opts.limit || cfg.retrieval.default_limit;
  const includeArchived = !!opts.includeArchived;
  const archiveBelow = cfg.decay.archive_below_strength;
  const qTokens = tokenize(query);
  const hits = [];
  const lastConsolSeq = eventSeqOf(store.state.last_consolidated_event_id);
  // 置信分量·冲突键（#8a）：在已加载的事实表内判定，零额外数据面
  const conflictKeys = conflictedFactKeys(store.readFacts(), at, store);
  // 心情偏置用的效价索引（事实经其来源事件继承效价）
  const eventValence = new Map();
  for (const e of store.readAllEvents()) eventValence.set(e.event_id, e.affect?.valence ?? 0);
  const factValence = new Map();
  for (const f of store.readFacts()) factValence.set(f.fact_id, eventValence.get((f.sources || [])[0]) ?? 0);

  // 语义事实（按有效区间做时点过滤）
  for (const f of store.readFacts()) {
    if (f.unverified === true) continue; // 硬规则：预演/模拟记录永不入检索（它们本不该出现在事实层，此处双保险）
    if (store.isSealed('fact', f.fact_id)) continue; // 封存隔离
    // 领域隔离（grind23 / ISOLATION.md）：opts.domains 给定时只召回名单内领域的事实
    // （旧条目无 domain 按 life 算）；不给 = 不过滤，其他调用方行为逐字不变。只过滤
    // 事实——事件/人物是共同经历与关系，不打领域标、永不隔离。
    if (Array.isArray(opts.domains) && opts.domains.length && !opts.domains.includes(f.domain || 'life')) continue;
    if (!factValidAt(f, at)) continue;
    const cov = coverage(qTokens, tokenizeMemo(`${f.subject} ${f.predicate} ${f.object} ${f.summary || ''}`));
    if (cov <= 0) continue;
    const age = Math.max(0, daysBetween(f.recorded_at || f.valid_from || at, at));
    const s = strength(age, f.stability_days || cfg.decay.stability_days.semantic);
    if (s < archiveBelow && !includeArchived) continue;
    const fsrc = f.sources || [];
    // 双时态浮出（借 TAIPANBOX/engram bitemporal 机制，Apache-2.0，2026-12-17）：
    // 事实本有 valid_from/valid_to（何时为真）与 recorded_at（何时学到）双轴，
    // 此前命中只带 valid_from，旧说法与新说法冲突时表达层无从分辨新旧、易拿
    // 旧话当事实源。现命中带齐双轴；冲突时在文本尾机械标注记下日期（零模型
    // 参与），让她能以新者为准。无冲突时文本逐字不变，零噪音。
    const conflicted = conflictKeys.has(`${f.subject}|${f.predicate}`);
    const recDay = typeof f.recorded_at === 'string' ? f.recorded_at.slice(0, 10) : null;
    hits.push({ kind: 'fact', id: f.fact_id, score: round3(cov * (0.4 + 0.6 * s)), strength: round3(s),
      text: `${f.subject}｜${f.predicate}｜${f.object}` + (conflicted && recDay ? `（此说法记于${recDay}，与另一说法冲突，以记下较新者为准）` : ''),
      sources: fsrc, at: f.valid_from, valid_from: f.valid_from || null, valid_to: f.valid_to || null,
      recorded_at: f.recorded_at || null, superseded_by: f.superseded_by || null,
      // 置信分量（#8a）：证据条数=来源去重计数；事实是派生摘要非原文，verbatim 恒 false，
      // anchor_id 指回首个来源事件供回溯；derived 读 #7c 落盘标记（无标记恒 false）
      ev_count: new Set(fsrc).size, verbatim: false, anchor_id: fsrc[0] || null,
      conflicted, derived: f.derived === true });
  }

  // 情节事件
  for (const ev of store.readAllEvents()) {
    if (ev.unverified === true) continue; // 同上：模拟记录显式排除
    if (store.isSealed('event', ev.event_id)) continue; // 封存隔离
    const cov = coverage(qTokens, tokenizeMemo(`${ev.summary} ${(ev.actors || []).join(' ')}`));
    if (cov <= 0) continue;
    const age = Math.max(0, daysBetween(ev.event_at, at));
    const consolidated = eventSeqOf(ev.event_id) <= lastConsolSeq && lastConsolSeq > 0;
    let S = consolidated ? cfg.decay.stability_days.episodic_consolidated : cfg.decay.stability_days.episodic;
    if (ev.affect && typeof ev.affect.intensity === 'number') S *= 1 + ev.affect.intensity; // 情感调制衰减
    let s = strength(age, S);
    // 遗忘律接入（N7 片 1 · A 件）：律开启且事件带夜间批算回写的 decay 锚点时，
    // 留存度 R 按 recall_weight 混入强度——召回排序与 #8 置信（同读 hit.strength）
    // 一处生效；律关或无锚点时逐字旧口径（影子期零行为变化是硬纪律）。
    if (cfg.forget && cfg.forget.law_enabled === true && ev.decay && typeof ev.decay.r === 'number') {
      const w = typeof cfg.forget.recall_weight === 'number' ? Math.min(1, Math.max(0, cfg.forget.recall_weight)) : 0.2;
      s = s * (1 - w) + ev.decay.r * w;
    }
    if (s < archiveBelow && !includeArchived) continue;
    hits.push({ kind: 'event', id: ev.event_id, score: round3(cov * (0.4 + 0.6 * s)), strength: round3(s),
      text: ev.summary, sources: [ev.payload_ref || ev.event_id], at: ev.event_at,
      // 置信分量（#8a）：事件自身即一手原文——证据 1、verbatim 恒 true、锚即自身
      ev_count: 1, verbatim: true, anchor_id: ev.event_id, conflicted: false, derived: false });
  }

  // 人物
  for (const p of store.listPeople()) {
    if (store.isSealed('person', p.person_id)) continue; // 封存隔离
    const cov = coverage(qTokens, tokenize(`${p.name} ${(p.aliases || []).join(' ')} ${(p.traits || []).map((t) => t.text).join(' ')}`));
    if (cov <= 0) continue;
    hits.push({ kind: 'person', id: p.person_id, score: round3(cov), strength: null,
      text: `${p.name}（好感度 ${p.affinity}·${affinityBand(p.affinity)}，最近互动 ${p.last_interaction_at || '无'}）`,
      sources: [`people/${p.person_id}.md`], at: p.last_interaction_at,
      // 置信分量（#8a）：人物页是派生汇总非原文；strength 无信号（恒 null），
      // 档位合成时按缺数据落 fuzzy——显式低置信，不静默满置信
      ev_count: 1, verbatim: false, anchor_id: `people/${p.person_id}.md`, conflicted: false, derived: false });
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
// ToM 简报摘要（P1 #11 / N6）：人物页 tom 的精简投影——各类只取最近 2 条
// （误解类 1 条，persona 消费的就是它）、believes_about_owner 只取文本与
// 置信；全空返回 null（简报不占版面）。条目形状与 social.js 落盘一致
// （{text, confidence, inferred, source_event_id, at}），此处只读不改。
export function slimTomForBriefing(tom) {
  if (!tom || typeof tom !== 'object') return null;
  const pick = (arr, n) => (Array.isArray(arr) ? arr : [])
    .filter((e) => e && typeof e.text === 'string' && e.text.trim())
    .slice(-n)
    .map((e) => ({ text: e.text, confidence: typeof e.confidence === 'number' ? e.confidence : null }));
  const wants = pick(tom.wants, 2);
  const knows = pick(tom.knows, 2);
  const misconceptions = pick(tom.misconceptions, 1);
  const bao = tom.believes_about_owner && typeof tom.believes_about_owner.text === 'string' && tom.believes_about_owner.text.trim()
    ? { text: tom.believes_about_owner.text, confidence: typeof tom.believes_about_owner.confidence === 'number' ? tom.believes_about_owner.confidence : null }
    : null;
  if (!wants.length && !knows.length && !misconceptions.length && !bao) return null;
  return { wants, knows, misconceptions, believes_about_owner: bao, inferred: true };
}

export function briefing(store, cfg, opts = {}) {
  const at = opts.at ? toDate(opts.at) : new Date();
  // 封存隔离：简报同样绕开封存的事实/事件/人物
  let facts = store.readFacts().filter((f) => factValidAt(f, at) && !store.isSealed('fact', f.fact_id));
  // 领域隔离（grind23 / ISOLATION.md）：opts.domains 给定时简报事实先过领域名单
  // （项目事实同为事实、一并过滤；旧条目无 domain 按 life 算）。不给 = 不过滤。
  if (Array.isArray(opts.domains) && opts.domains.length) facts = facts.filter((f) => opts.domains.includes(f.domain || 'life'));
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
        open_loops: (p.open_loops || []).filter((l) => !l.done).map((l) => l.text),
        // 简报消费 ToM（P1 #11 / N6）：心智模型此前只在人物视图与面板手动面
        // 出现、简报零引用——她开口前看不见「我以为他想要什么」。这里给
        // 精简摘要（各类只带最近几条、带置信），条目本体仍在人物页；摘要
        // 恒带 inferred 语义（渲染层必须以「推测」措辞呈现，不许当事实转述）。
        tom: slimTomForBriefing(p.tom) };
    });

  // 置信分量·冲突键（#8a）：与 search 同口径同函数，全事实表内判定（不受简报领域过滤影响）
  const briefConflictKeys = conflictedFactKeys(store.readFacts(), at, store);
  const keyFacts = facts.filter((f) => f.kind !== 'project')
    .map((f) => ({ ...f, _s: strength(Math.max(0, daysBetween(f.recorded_at || f.valid_from || at, at)), f.stability_days || cfg.decay.stability_days.semantic) }))
    .sort((a, b) => b._s - a._s)
    .slice(0, 10)
    .map((f) => {
      const srcs = f.sources || [];
      const kf = { fact_id: f.fact_id, subject: f.subject, predicate: f.predicate, object: f.object,
        valid_from: f.valid_from, valid_to: f.valid_to, recorded_at: f.recorded_at || null,
        superseded_by: f.superseded_by || null, strength: round3(f._s), sources: srcs,
        // 置信分量 + 档位（#8a）：与 search 命中同口径，简报事实自带把握信号
        ev_count: new Set(srcs).size, verbatim: false, anchor_id: srcs[0] || null,
        conflicted: briefConflictKeys.has(`${f.subject}|${f.predicate}`), derived: f.derived === true };
      kf.tier = confidenceTier(kf, cfg);
      return kf;
    });

  // 预期记忆段（P1 #9d / grind43）：她待赴的事项。armed 按类型分组——standing
  // 长期约定单列常驻、time 按到期升序、其余按登记序；全部条目总量上限 5 条
  // （填充序 standing → time → event → person → topic），超出只在 total_armed
  // 里见数。无 armed 时整段缺席，不占简报版面。封存人物的条目与 driveTick
  // 同口径排除。财经纪律沿既有口径：prospective 内容不打 domain、不触发
  // 话题门——本段只是她自己的待赴清单，与事实段的领域隔离无关，不新开门。
  const prosArmed = store.readJsonFile(store.paths.prospective, [])
    .filter((p) => p && p.status === 'armed' && !(p.person_id && store.isSealed('person', p.person_id)));
  let prospectiveSeg = null;
  if (prosArmed.length) {
    const slim = (p) => {
      const spec = (p.trigger && p.trigger.spec) || {};
      const trigger = { type: (p.trigger && p.trigger.type) || 'time' };
      if (spec.at) trigger.at = spec.at;
      if (spec.keyword) trigger.keyword = spec.keyword;
      if (spec.person_id) trigger.person_id = spec.person_id;
      if (spec.event_id) trigger.event_id = spec.event_id;
      return { pros_id: p.pros_id, content: p.content, status: p.status, trigger };
    };
    const groups = { standing: [], time: [], event: [], person: [], topic: [] };
    for (const p of prosArmed) (groups[p.trigger && p.trigger.type] || groups.time).push(p);
    groups.time.sort((a, b) => String((a.trigger.spec && a.trigger.spec.at) || '￿').localeCompare(String((b.trigger.spec && b.trigger.spec.at) || '￿')));
    let budget = 5;
    const seg = { total_armed: prosArmed.length };
    for (const g of ['standing', 'time', 'event', 'person', 'topic']) {
      if (!groups[g].length || budget <= 0) continue;
      seg[g] = groups[g].slice(0, budget).map(slim);
      budget -= seg[g].length;
    }
    prospectiveSeg = seg;
  }

  // 教训段（P3 #14 / N11）：最近未过期的教训，上限 3 条（新近序）。简报无
  // 情境输入，这里只给最近的（情境匹配版走 fastEval 的 lessons 随行）；
  // 渲染层必须带「旧教训、未必适用」标注，不许当事实转述。无有效教训时
  // 整段缺席，不占简报版面（与 prospective 段同纪律）。
  const lessonRows = store.readLessons()
    .filter((l) => !l.expires_at || toDate(l.expires_at) > at)
    .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
    .slice(0, 3)
    .map((l) => ({ lesson_id: l.lesson_id, text: l.text, at: l.at, context: l.context || '' }));
  // FSRS 到期复述影子段（2026-12-19 借 zenbrain review queue 思路）：留存强度
  // 落入到期窗的现行事实 = 快忘了但还没忘干净，主动想起的候选。影子期只随
  // 简报数据面输出 due_review（带 shadow 标记），渲染层不消费、不进她的话。
  let dueReview = null;
  const fc = cfg.fsrsReview || {};
  if (fc.shadow_enabled !== false) {
    const lo = typeof fc.due_low === 'number' ? fc.due_low : 0.20;
    const hi = typeof fc.due_high === 'number' ? fc.due_high : 0.45;
    const maxItems = typeof fc.max_items === 'number' ? fc.max_items : 3;
    const due = facts.filter((f) => f.kind !== 'project')
      .map((f) => ({ f, s: strength(Math.max(0, daysBetween(f.recorded_at || f.valid_from || at, at)), f.stability_days || cfg.decay.stability_days.semantic) }))
      .filter((x) => x.s >= lo && x.s <= hi)
      .sort((a, b) => a.s - b.s)
      .slice(0, maxItems)
      .map((x) => ({ fact_id: x.f.fact_id, subject: x.f.subject, predicate: x.f.predicate,
        object: x.f.object, retrievability: round3(x.s), recorded_at: x.f.recorded_at || null }));
    if (due.length) dueReview = { shadow: true, items: due };
  }
  return { at: at.toISOString(), projects: [...projectMap.values()], people, facts: keyFacts,
    ...(prospectiveSeg ? { prospective: prospectiveSeg } : {}),
    ...(lessonRows.length ? { lessons: lessonRows } : {}),
    ...(dueReview ? { due_review: dueReview } : {}) };
}
