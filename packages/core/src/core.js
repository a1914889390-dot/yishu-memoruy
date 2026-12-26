// 忆枢记忆本体（框架无关）：写入流水线 = 秘密扫描 → 三级分级 → 门控打分 → 路由落盘。
// 长期记忆单一写入者原则在本类内收口：外部只能经 writeEvent / addFact / adjustAffinity 进入。
import { statSync, existsSync, copyFileSync } from 'node:fs';
import { Store } from './store.js';
import { loadConfig } from './config.js';
import { classifyText, redactControlled, scanSecrets, SECRET, CONTROLLED } from './scanner.js';
import { scoreCandidate, routeFor } from './gate.js';
import { clampAffinityDelta } from './affinity.js';
import { search, briefing, confidenceTier, queryTierOf, gapMatches } from './retrieval.js';
import { buildPreview, applyPreview, lightConsolidate, nightlyConsolidate, pressureConsolidate } from './consolidate.js';
import { forgetEntity } from './forget.js';
import { decayNightlyRecompute } from './decay.js';
import * as n7 from './n7.js';
import * as persona from './persona.js';
import * as state from './state.js';
import * as social from './social.js';
import * as drive from './drive.js';
import * as meta from './meta.js';
import { readRegistry as readRegistryFile, setOrganEnabled as setOrganEnabledFile } from './registry.js';
import { createEventBus, resolveEventPriority } from './bus.js';
import { PARAM_META, PRESET_LABELS, presetUpdates, validateUpdates, serializeConfig } from './configmeta.js';
import * as queries from './queries.js';
import { deriveChannelAffect as deriveChannelAffectFn } from './affect.js';
import { predErrRows, hebbianRows, deliveryCapRow, fsrsShadowRow, predErrShadowPath } from './brainborrow.js';
import { tokenize, tokenizeMemo, iso, toDate, yyyymmdd, localDayKey, clamp, round3, shortHash, writeFileAtomic } from './util.js';

// 记忆领域全集（grind23 书架接线 / ISOLATION.md）：语义事实的隔离标记。写入时由
// 器官按开课书架覆写定死、模型自报不算数；addFact 在此收口校验，非法值一律 life。
export const MEMORY_DOMAINS = ['life', 'finance', 'fiction', 'world', 'self'];

const pad4 = (n) => String(n).padStart(4, '0');

export class MemoryCore {
  constructor(opts = {}) {
    if (!opts.dataDir) throw new Error('MemoryCore 需要 dataDir');
    this.store = new Store(opts.dataDir);
    this.configPath = opts.configPath || null;
    this.cfg = loadConfig(opts.configPath);
    // 安静谓词（P1 #10 / A14）：器官可经 opts/setQuietPredicate 注入自己的安静
    // 判定，本进程的 drive 安静口径随之与器官同源；null = 用 config 兜底窗。
    this.quietPredicate = typeof opts.quietPredicate === 'function' ? opts.quietPredicate : null;
    // 配置文件 mtime 基线（P1 #10 / A16 热重载轮询用）；无文件模式恒 null。
    this._cfgMtimeMs = null;
    if (this.configPath) {
      try { this._cfgMtimeMs = statSync(this.configPath).mtimeMs; } catch { /* 文件暂不可读：保持 null，轮询时再试 */ }
    }
    this.actor = opts.actor || null; // 调用方标识（如 'panel'），随审计落盘，便于区分来源通道
    this.registryPath = opts.registryPath || null; // 器官注册表路径（organs/registry.yaml）
    // 事件总线优先队列（10.5 节，一期只排序不抢占）；P3 #14 / A25 起经 store 落盘恢复
    this.bus = createEventBus(() => this.cfg, {
      load: () => this.store.readBusQueue(),
      save: (snap) => this.store.writeBusQueue(snap),
    });
    this._nowFn = typeof opts.now === 'function' ? opts.now : () => (opts.now ? toDate(opts.now) : new Date());
  }

  // 器官优先级上限表（注册表 max_priority；读不到注册表时 bus 内部有兜底表）
  _organCaps() {
    try {
      const { organs } = this.readRegistry();
      if (organs && organs.length) {
        const m = {};
        for (const o of organs) if (o.max_priority) m[o.id] = o.max_priority;
        return m;
      }
    } catch { /* 注册表不可读时回退 bus 兜底上限 */ }
    return {};
  }

  // 总线队列统计（面板总览「事件队列」块；进程内近似，见 bus.js 注释）
  busStats() { return this.bus.stats(this._now().getTime()); }
  _now() { return this._nowFn(); }

  audit(action, detail = {}) {
    // 审计只记元数据；detail 由各调用点保证不含原文内容
    this.store.appendAudit({ ts: iso(this._now()), ...(this.actor ? { actor: this.actor } : {}), action, ...detail });
  }

  _secretBlock(categories, contextLabel) {
    const now = this._now();
    const refId = `ref_${yyyymmdd(now)}_${pad4(this.store.nextSeq('ref_seq'))}`;
    this.store.appendSecretRef({ ref_id: refId, detected_at: iso(now),
      categories, context: contextLabel || '未注明来源', note: '只记指针：类别与来源，不记值（第 0 章）' });
    this.store.state.blocked += 1;
    this.store.saveState();
    this.audit('secret_blocked', { ref_id: refId, categories });
    return { status: 'secret_blocked', ref_id: refId, categories };
  }

  _gateContext() {
    // P3 #13 / A22：行数据走 store 行缓存（不再整史读盘），分词走内容寻址备忘
    // tokenizeMemo（同一文本只分词一次）——每写一条事件的上下文组装从
    // O(全史读盘+全史分词) 降为 O(新增行)。打分算法本身未动（scoreCandidate
    // 对语料的 jaccard 扫描是算法内禀成本，不在本片范围）。
    const events = this.store.readAllEvents();
    const facts = this.store.readFacts();
    return {
      eventTokens: events.map((e) => tokenizeMemo(e.summary || '')),
      factTokens: facts.map((f) => tokenizeMemo(`${f.subject} ${f.predicate} ${f.object}`)),
      projects: facts.filter((f) => f.kind === 'project')
        .map((f) => ({ subject: f.subject, tokens: tokenizeMemo(`${f.subject} ${f.predicate} ${f.object} ${f.summary || ''}`) })),
    };
  }

  // ---------- 写入：情节事件 ----------
  writeEvent(input = {}) {
    const now = this._now();
    const cfg = this.cfg;
    const summary = String(input.summary || '');
    const payloadText = input.payload_text ? String(input.payload_text) : '';
    const scanText = [summary, payloadText].filter(Boolean).join('\n');
    if (!scanText) return { status: 'error', error: 'summary 为空' };

    // 第一道防线：门控之前先过秘密扫描（第 0.2 节）
    const cls = classifyText(scanText, cfg.guardian.controlled_mask_keep_last);
    if (cls.level === SECRET) return this._secretBlock(cls.secrets.map((s) => s.category), input.context || input.source);

    // 事件优先级定级（设计 10.5 节）：按来源缺省 + 注册表 max_priority 钳制。
    // 纪律：优先级在扫描之后定——声称 P0 的内容照样已经被上面的秘密扫描拦过，插队 ≠ 免检。
    const pr = resolveEventPriority(input, this._organCaps());

    const eventAt = input.event_at ? toDate(input.event_at) : (input.at ? toDate(input.at) : now);
    const seq = this.store.nextSeq('event_seq');
    const eventId = `evt_${yyyymmdd(eventAt)}_${pad4(seq)}`;

    // 受控级：落盘文本脱敏，原文加密进 vault（第 0.1 节）
    let storedSummary = summary, storedPayload = payloadText || null;
    if (cls.level === CONTROLLED) {
      const r1 = redactControlled(summary, cfg.guardian.controlled_mask_keep_last);
      storedSummary = r1.text;
      let spans = r1.spans;
      if (payloadText) { const r2 = redactControlled(payloadText, cfg.guardian.controlled_mask_keep_last); storedPayload = r2.text; spans = spans.concat(r2.spans); }
      this.store.vaultPut(eventId, { event_id: eventId, summary_original: summary, payload_original: payloadText || null, spans });
    }

    // 门控打分（五维）
    const candidate = { summary, affect: input.affect || null, hints: input.hints || null };
    const { score, dims } = scoreCandidate(candidate, this._gateContext(), cfg.gate.weights);
    const route = routeFor(score, cfg);

    if (route === 'dropped') {
      this.store.state.dropped += 1;
      this.store.saveState();
      this.audit('write_dropped', { score, dims });
      return { status: 'dropped', score, dims, priority: pr.priority };
    }

    const ev = {
      event_id: eventId,
      type: input.type || 'perception',
      organ: input.organ || 'hand',
      // 批11 / 7b 来源标记：utterance=用户/他人原话捕获｜self=她自己的产出｜
      // external=外部摄入材料。未传或非法值一律按 self 保守缺省（宁可多对账、
      // 不可漏对账——self 产出的草案在巩固时走派生对账，见 consolidate.js 7c）。
      origin: ['utterance', 'self', 'external'].includes(input.origin) ? input.origin : 'self',
      event_at: iso(eventAt),
      recorded_at: iso(now),
      timezone: input.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      actors: input.actors || ['user'],
      summary: storedSummary,
      payload_text: storedPayload,
      payload_ref: null,
      confidence: typeof input.confidence === 'number' ? input.confidence : 0.9,
      affect: input.affect || null,
      project: input.project || null,
      fact_candidate: input.fact || null,
      inferred: !!input.inferred,
      level: cls.level,
      priority: pr.priority,
      ...(pr.clamped ? { priority_clamped: true } : {}),
      gate: { score, dims, status: route },
    };
    const ref = this.store.appendEvent(ev);
    // 入总线优先队列（宿主按队列顺序取件处理；一期只排序不抢占）
    try { this.bus.enqueue({ kind: 'event', ref: eventId, source: ev.organ, type: ev.type, priority: pr.priority }, now.getTime()); } catch { /* 总线故障不拦写入主流程 */ }
    if (route === 'held') { this.store.appendBuffer({ event_id: eventId, score, at: iso(now), note: '低分暂存，等巩固复议' }); this.store.state.held += 1; }
    else this.store.state.persisted += 1;
    this.store.saveState();

    // 人物簿记：最近互动与情感标记（好感度数值只由证据经巩固/调整接口变更）
    this._touchPeople(ev);
    // 心情汇入：事件的 affect 自动推动心情（快变量；失败不影响写入主流程）
    if (input.affect) { try { state.applyAffectToMood(this, input.affect, { at: now, event_id: eventId, source: input.organ || 'event', eval: input.affect_eval || null }); } catch { /* 心情是调制层，不拦写入 */ } }
    // 开放环路登记：事件显式带 commitment 时进驱动层环路（主动性的原料）
    if (input.commitment) {
      try {
        const pid = (ev.actors || []).find((a) => String(a).startsWith('person:'));
        drive.addLoop(this, { text: String(input.commitment), source: 'commitment', person_id: pid ? pid.slice(7) : null, due_at: input.commitment_due || null });
      } catch { /* 环路登记失败不拦写入 */ }
    }
    this.audit('write', { event_id: eventId, status: route, score, level: cls.level, priority: pr.priority });
    return { status: route, event_id: eventId, score, dims, level: cls.level, priority: pr.priority, priority_clamped: pr.clamped, payload_ref: ref };
  }

  _touchPeople(ev) {
    // 批4 / A1：人物页是读-改-写，收口到 store.updatePerson（锁内新鲜读后改），
    // 防与面板/MCP 进程的人物编辑互相覆盖。
    for (const actor of ev.actors || []) {
      let pid = null;
      if (String(actor).startsWith('person:')) pid = String(actor).slice(7);
      else { const found = this.getPerson(actor); pid = found ? found.person_id : null; }
      if (!pid) continue;
      this.store.updatePerson(pid, (person) => {
        if (!person.last_interaction_at || toDate(ev.event_at) > toDate(person.last_interaction_at)) {
          person.last_interaction_at = ev.event_at;
        }
        if (ev.affect) {
          person.recent_affects = [...(person.recent_affects || []),
            { valence: ev.affect.valence ?? 0, intensity: ev.affect.intensity ?? 0, label: ev.affect.label || null, event_id: ev.event_id, at: ev.event_at }].slice(-20);
          this.store.appendAffect({ event_id: ev.event_id, person_id: person.person_id, at: ev.event_at, ...ev.affect });
        }
      });
    }
  }

  // ---------- 写入：语义事实（巩固落盘与人工录入共用；同样先过扫描） ----------
  addFact(input = {}) {
    const now = this._now();
    const text = `${input.subject || ''} ${input.predicate || ''} ${input.object || ''} ${input.summary || ''}`;
    const cls = classifyText(text, this.cfg.guardian.controlled_mask_keep_last);
    if (cls.level === SECRET) return this._secretBlock(cls.secrets.map((s) => s.category), input.context || 'addFact');
    let object = String(input.object || ''), summary = input.summary || null;
    const factId = `sem_${pad4(this.store.nextSeq('fact_seq'))}`;
    if (cls.level === CONTROLLED) {
      const r = redactControlled(object, this.cfg.guardian.controlled_mask_keep_last);
      object = r.text;
      this.store.vaultPut(factId, { fact_id: factId, object_original: String(input.object || ''), spans: r.spans });
      if (summary) summary = redactControlled(summary, this.cfg.guardian.controlled_mask_keep_last).text;
    }
    const fact = { fact_id: factId, kind: input.kind || null, domain: MEMORY_DOMAINS.includes(input.domain) ? input.domain : 'life', subject: String(input.subject || ''), predicate: String(input.predicate || 'note'),
      object, summary, valid_from: input.valid_from || localDayKey(now), valid_to: input.valid_to || null,
      strength: typeof input.strength === 'number' ? input.strength : 0.85,
      stability_days: this.cfg.decay.stability_days.semantic, sources: input.sources || [], superseded_by: null,
      recorded_at: iso(now), inferred: !!input.inferred };
    this.store.appendFact(fact);
    this.audit('fact_add', { fact_id: factId, kind: fact.kind, level: cls.level });
    return { status: 'added', fact };
  }

  // ---------- 人物与好感度 ----------
  upsertPerson(input = {}) {
    // 批4 / A1：查-建-改-写整段在锁内串行，避免两进程同时建同一人/覆盖彼此字段。
    return this.store.withLock(() => this._upsertPersonLocked(input));
  }

  _upsertPersonLocked(input = {}) {
    const now = this._now();
    const name = String(input.name || '');
    // 批6 / A3：写入前秘密扫描（第 0 章）——名字/别名/关系/边界/特征/未了事项同扫；
    // 绝密整单拒绝、只记指针；受控逐字段脱敏落盘、原文本包进 vault（键 = person_id）。
    // 查人仍用调用方原名（保持同名同人的既有语义），脱敏只作用于落盘值；person_id 的
    // 哈希原料不变（哈希不含原文，且与存量同名人物 id 保持一致）。
    const keepLast = this.cfg.guardian.controlled_mask_keep_last;
    const scanText = [name, input.relation || '', ...(input.aliases || []).map(String),
      ...(input.boundaries || []).map(String), input.trait || '', input.open_loop || '']
      .filter(Boolean).join('\n');
    const cls = classifyText(scanText, keepLast);
    if (cls.level === SECRET) return this._secretBlock(cls.secrets.map((s) => s.category), 'upsertPerson');
    const redV = (v) => cls.level === CONTROLLED ? redactControlled(String(v), keepLast).text : v;
    const storedName = redV(name);
    const storedAliases = (input.aliases || []).map((a) => redV(a));
    const storedRelation = redV(input.relation || '');
    const storedBoundaries = (input.boundaries || []).map((b) => redV(b));
    let person = input.person_id ? this.store.readPerson(input.person_id) : (name ? this.getPerson(name) : null);
    if (!person) {
      const tier = input.tier || 'new';
      person = { person_id: input.person_id || `person_${shortHash(name || 'unknown').slice(0, 8)}`,
        name: storedName, aliases: storedAliases, relation: storedRelation, tier,
        traits: [], boundaries: storedBoundaries,
        relationship: { closeness: input.closeness ?? null, trust: input.trust ?? null, trend: '稳定' },
        affinity: typeof input.affinity === 'number' ? clamp(input.affinity, 0, 100) : this.cfg.affinity.initial[tier],
        affinity_frozen: false, last_interaction_at: null, last_drift_at: null,
        tom: social.emptyTom(), // 心智模型（他知道什么/想要什么/对我的看法/误解），条目强制 inferred
        open_loops: [], recent_affects: [], created_at: iso(now), updated_at: iso(now) };
    }
    if (input.aliases) person.aliases = [...new Set([...(person.aliases || []), ...storedAliases])];
    if (input.relation) person.relation = storedRelation;
    if (input.tier) person.tier = input.tier;
    if (typeof input.closeness === 'number') person.relationship.closeness = input.closeness;
    if (typeof input.trust === 'number') person.relationship.trust = input.trust;
    if (input.trait) person.traits = [...(person.traits || []), { text: redV(input.trait), source_event_id: input.source_event_id || null }];
    if (input.open_loop) person.open_loops = [...(person.open_loops || []), { text: redV(input.open_loop), due_at: input.open_loop_due || null, source_event_id: input.source_event_id || null, done: false }];
    if (typeof input.affinity_frozen === 'boolean') person.affinity_frozen = input.affinity_frozen;
    if (cls.level === CONTROLLED) {
      this.store.vaultPut(person.person_id, { person_id: person.person_id, upsert_original: {
        name, aliases: input.aliases || null, relation: input.relation || null,
        boundaries: input.boundaries || null, trait: input.trait || null, open_loop: input.open_loop || null } });
    }
    this.store.writePerson(person);
    this.audit('person_upsert', { person_id: person.person_id });
    return person;
  }

  getPerson(idOrName) {
    if (!idOrName) return null;
    const byId = this.store.readPerson(String(idOrName));
    if (byId) return byId;
    return this.store.listPeople().find((p) => p.name === idOrName || (p.aliases || []).includes(idOrName)) || null;
  }

  // mode: adjust=证据增减（过双封顶）| set=用户直接改定（不过封顶）| drift=系统回落（不过封顶）
  adjustAffinity(personId, delta, opts = {}) {
    // 批4 / A1：读人→算增量→写流水→写人，整段锁内串行（封顶的日累计口径以盘面为准）。
    return this.store.withLock(() => this._adjustAffinityLocked(personId, delta, opts));
  }

  _adjustAffinityLocked(personId, delta, opts = {}) {
    const person = this.store.readPerson(personId) || this.getPerson(personId);
    if (!person) return { error: `人物不存在：${personId}` };
    const at = opts.at ? toDate(opts.at) : this._now();
    const mode = opts.mode || 'adjust';
    if (person.affinity_frozen && (mode === 'adjust' || mode === 'law')) {
      return { person_id: person.person_id, requested: delta, applied: 0, value_after: person.affinity, note: '好感度已冻结' };
    }
    let applied;
    if (mode === 'set') applied = clamp(Math.round(delta), 0, 100) - person.affinity;
    else if (mode === 'drift') applied = delta;
    // law（N7 片 1 · 好感更新律）：增量已由本律自算（日钳制 ±cap 与低好感保护
    // 都在本律内完成，口径见 n7.js），此处只落账——不许再过证据路的双封顶，
    // 两条账的封顶分账是设计定式（affinityLaw.daily_cap vs affinity.daily_cap）。
    else if (mode === 'law') applied = delta;
    else {
      const appliedToday = this.store.readAffinity(person.person_id)
        .filter((e) => e.mode === 'adjust' && localDayKey(e.ts) === localDayKey(at))
        .reduce((s, e) => s + e.delta_applied, 0);
      applied = clampAffinityDelta(delta, appliedToday, this.cfg);
    }
    const newValue = clamp(Math.round((person.affinity + applied) * 10) / 10, 0, 100);
    const realApplied = round3(newValue - person.affinity);
    this.store.appendAffinity({ ...(opts.log_extra && typeof opts.log_extra === 'object' ? opts.log_extra : {}),
      ts: iso(at), person_id: person.person_id, delta_requested: delta, delta_applied: realApplied,
      value_after: newValue, source_event_id: opts.source_event_id || null, reason: opts.reason || '', mode });
    person.affinity = newValue;
    if (mode === 'drift') person.last_drift_at = iso(at);
    this.store.writePerson(person);
    this.audit('affinity_adjust', { person_id: person.person_id, applied: realApplied, value_after: newValue, mode });
    return { person_id: person.person_id, requested: delta, applied: realApplied, value_after: newValue };
  }

  // ---------- 读取（全部留审计；查询文本先脱敏再进审计） ----------
  // opts.mood_bias：true 用配置默认强度，或直接给数字强度。偏置只调排序、不过滤，命中带 biased 标记并计数入元认知。
  recall(query, opts = {}) {
    let searchOpts = opts;
    if (opts.mood_bias) {
      const mood = state.getMood(this, { at: opts.at });
      const strength = typeof opts.mood_bias === 'number' ? opts.mood_bias : this.cfg.mood.bias_strength;
      searchOpts = { ...opts, moodBias: { strength, valence: mood.valence } };
    }
    const hits = search(this.store, this.cfg, query, searchOpts);
    if (opts.mood_bias && hits.some((h) => h.biased)) state.noteMoodBiasUsed(this);
    // 元记忆置信信号（P1 #8a / N1）：每条命中按机械分量合成档位，本轮查询合成
    // query_tier（无可用记录）与 known_gap（明确记着的学习缺口）。纯附加信号——
    // 不改排序、不改过滤、不改条数，表达层如何用（直答/带保留/弃答）是 8b 的事。
    // query 级标记挂在返回数组对象上供同进程消费；档位分布另进 recall 审计作计数遥测。
    const tierCounts = { solid: 0, fuzzy: 0 };
    for (const h of hits) { h.tier = confidenceTier(h, this.cfg); tierCounts[h.tier] = (tierCounts[h.tier] || 0) + 1; }
    const query_tier = queryTierOf(hits, this.cfg);
    const learning = this.store.readJsonFile(this.store.paths.learning, { gaps: [] });
    const known_gap_ids = gapMatches(query, learning.gaps || [], this.cfg);
    hits.query_tier = query_tier;
    hits.known_gap = known_gap_ids.length > 0;
    hits.known_gap_ids = known_gap_ids;
    let auditQuery;
    const secretCats = scanSecrets(query).map((s) => s.category);
    if (secretCats.length) auditQuery = `[查询含绝密类别，已略：${secretCats.join(',')}]`;
    else auditQuery = redactControlled(String(query), this.cfg.guardian.controlled_mask_keep_last).text;
    this.audit('recall', { query: auditQuery, hits: hits.map((h) => h.id), count: hits.length,
      tiers: tierCounts, query_tier, known_gap: hits.known_gap });
    // GitHub 借鉴影子账（2026-12-19）：预测误差再巩固 / Hebbian 共召回 /
    // 投递上限——只落 pred-err-shadow.jsonl 观测，不改 hits 本体（排序/条数/
    // 强度逐字不变）；影子写失败绝不拦召回。enabled 转正不在本片。
    try {
      const pc = this.cfg.predErr || {};
      if (pc.shadow_enabled !== false && hits.length) {
        const at = opts.at ? toDate(opts.at) : this._now();
        const mood = state.getMood(this, { at });
        const evVal = new Map();
        for (const e of this.store.readAllEvents()) evVal.set(e.event_id, e.affect?.valence ?? 0);
        const factVal = new Map();
        for (const f of this.store.readFacts()) factVal.set(f.fact_id, evVal.get((f.sources || [])[0]) ?? 0);
        const valenceOf = (h) => (h.kind === 'event' ? evVal.get(h.id) : factVal.get(h.id)) ?? 0;
        const rows = [...predErrRows(hits, mood.valence, valenceOf, this.cfg, at),
          ...hebbianRows(hits, this.cfg, at)];
        const capRow = deliveryCapRow(hits, this.cfg, at);
        if (capRow) rows.push(capRow);
        for (const r of rows) this.store.appendJsonlFile(predErrShadowPath(this.store), r);
      }
    } catch { /* 影子账失败不拦召回 */ }
    return hits;
  }

  briefing(opts = {}) {
    const b = briefing(this.store, this.cfg, opts);
    this.audit('briefing', { projects: b.projects.length, people: b.people.length, facts: b.facts.length, prospective: b.prospective ? b.prospective.total_armed : 0 });
    // 影子账逐轮入口（2026-12-21 影子触发修复）：三件影子原挂 recall()，
    // 但 QQ 逐轮只调 briefing、从不调 recall（audit 12-19 起 recall=0、
    // briefing=254），影子账恒零样本。改挂简报：简报事实即本轮真正投递
    // 给她的记忆面，predErr/Hebbian/投递上限以它为命中集，FSRS 另记
    // 全量到期观测行。只落 pred-err-shadow.jsonl，不改简报本体一字；
    // 失败绝不拦简报。财经域简报不入账（领域隔离）；历史时点查询不入账。
    try { this._shadowBriefingRows(b, opts); } catch { /* 影子账失败不拦简报 */ }
    return b;
  }

  _shadowBriefingRows(b, opts = {}) {
    const pc = this.cfg.predErr || {};
    const fc = this.cfg.fsrsReview || {};
    if (pc.shadow_enabled === false && fc.shadow_enabled === false) return;
    const domains = Array.isArray(opts.domains) && opts.domains.length ? opts.domains : ['life', 'world', 'self'];
    if (!domains.includes('life')) return;
    const at = opts.at ? toDate(opts.at) : this._now();
    if (Math.abs(Date.now() - at.getTime()) > 86400000) return;
    const hits = (b.facts || []).map((f) => ({ id: f.fact_id, kind: 'fact', strength: f.strength, sources: f.sources || [] }));
    const rows = [];
    if (pc.shadow_enabled !== false && hits.length) {
      const mood = state.getMood(this, { at });
      const evVal = new Map();
      for (const e of this.store.readAllEvents()) evVal.set(e.event_id, e.affect?.valence ?? 0);
      const valenceOf = (h) => evVal.get((h.sources || [])[0]) ?? 0;
      rows.push(...predErrRows(hits, mood.valence, valenceOf, this.cfg, at),
        ...hebbianRows(hits, this.cfg, at));
      const capRow = deliveryCapRow(hits, this.cfg, at);
      if (capRow) rows.push(capRow);
      for (const r of rows) r.via = 'briefing';
    }
    if (fc.shadow_enabled !== false) {
      const facts = this.store.readFacts()
        .filter((f) => domains.includes(f.domain || 'life') && !this.store.isSealed('fact', f.fact_id));
      const fr = fsrsShadowRow(facts, this.cfg, at);
      if (fr) rows.push(fr);
    }
    if (!rows.length) return;
    // 节流：同签名 6 小时内不重复落（简报逐轮调用，同批事实会刷屏）；
    // 签名变化也至少间隔 5 分钟。进程重启后首拍必落（样本不断档）。
    const sig = JSON.stringify(rows.map(({ at: _at, ...rest }) => rest));
    const last = this._shadowBriefLast;
    const nowMs = at.getTime();
    if (last && ((sig === last.sig && nowMs - last.atMs < 6 * 3600000) ||
        (sig !== last.sig && nowMs - last.atMs < 5 * 60000))) return;
    for (const r of rows) this.store.appendJsonlFile(predErrShadowPath(this.store), r);
    this._shadowBriefLast = { sig, atMs: nowMs };
  }

  // 主人通道：取回受控级原文（第 0 章：只认主人授权通道；调用即留审计）
  revealControlled(id) {
    const data = this.store.vaultGet(id);
    this.audit('reveal_controlled', { target: id, found: !!data });
    return data;
  }

  // ---------- 巩固 ----------
  consolidatePreview(opts = {}) { return buildPreview(this, opts); }
  consolidateApply(previewId, opts = {}) { return applyPreview(this, previewId, opts); }
  consolidateLight(events, opts = {}) { return lightConsolidate(this, events, opts); }
  // 批10 / A39：夜间巩固单一入口（面板节拍/CLI 共用；mode 与 schedule 现读 config）
  nightlyConsolidate(opts = {}) {
    const r = nightlyConsolidate(this, opts);
    // 遗忘律夜间批算（N7 片 1 · A 件）：巩固成功后顺带重算三通道衰减——独立
    // 于 preview/apply 语义（衰减是记账不是记忆变更），失败不反噬巩固结果。
    try { this.decayRecompute(opts); } catch { /* 衰减批算失败不拦巩固 */ }
    return r;
  }
  // ---------- N7 片 1（好感更新律 / 遗忘律 / 脾气账） ----------
  decayRecompute(opts = {}) { return decayNightlyRecompute(this, opts); }
  applyAffinityLawEvent(input = {}) { return n7.applyAffinityLawEvent(this, input); }
  n7EvaluateTemper(opts = {}) { return n7.evaluateTemper(this, opts); }
  n7NoteApology(input = {}) { return n7.noteApology(this, input); }
  temperView(personId, opts = {}) { return n7.temperView(this, personId, opts); }
  temperStatus(opts = {}) { return n7.temperStatus(this, opts); }
  negativeCapLeft(at) { return n7.negativeCapLeft(this, at); }
  noteNegativeUsed(deltaAbs, at) { return n7.noteNegativeUsed(this, deltaAbs, at); }
  // P3 #14 / A23：压力巩固（代理信号触发的轻巩固；面板节拍/CLI 共用，判定现读 config）
  pressureConsolidate(opts = {}) { return pressureConsolidate(this, opts); }
  // P3 #14 / A24：一键遗忘级联真删除（主人面专用：CLI + 面板 API；工具面不暴露）
  forget(opts = {}) { return forgetEntity(this, opts); }

  // ---------- 人格：内核状态 / 信号缓冲 / 结算 / 关系面 / 编译出口 / 主人控制 ----------
  getPersonality() { return persona.loadPersonality(this.store, this._now()); }
  addPersonaSignal(input = {}) { return persona.addSignal(this, input); }
  personaSettlePreview(opts = {}) { return persona.computeSettle(this, opts); }
  personaHistory(limit) { return persona.personaHistory(this.store, limit); }
  personaOverview() { return persona.personaOverview(this); }
  facetFor(personId) { return persona.facetFor(this, personId); }
  // 编译出口 = 人格指令 + 心情调制语（心情是此刻的天气，拼在人格底色之后）
  compilePersonaPrompt(personId) {
    const base = persona.compilePersonaPrompt(this, personId);
    try { return base + state.compileMoodLine(this); } catch { return base; }
  }
  adjustPersonaTrait(key, value) { return persona.adjustTrait(this, key, value); }
  updatePersonaLocked(patch) { return persona.updateLocked(this, patch); }
  restorePersonality(timestamp) { return persona.restoreTo(this, timestamp); }

  // ---------- 状态层：心情 / 世界观 / 影响总账 ----------
  getMood(opts = {}) { return state.getMood(this, opts); }
  moodSignal(input = {}) { return state.moodSignal(this, input); }
  // 通道 affect 机械标定（批3）：器官写事件前按事件类型/关系/当下状态算 affect，
  // 标定表与调制规则在 affect.js（纯函数）；此处只注入本机 event_gain 实值。
  deriveChannelAffect(spec = {}) { return deriveChannelAffectFn({ ...spec, gain: this.cfg?.mood?.event_gain }); }
  moodHistory(limit) { return state.moodHistory(this.store, limit); }
  compileMoodLine() { return state.compileMoodLine(this); }
  addBelief(input = {}) { return state.addBelief(this, input); }
  listBeliefs() { return state.listBeliefs(this.store); }
  setBeliefStatus(id, status, opts = {}) { return state.setBeliefStatus(this, id, status, opts); }
  settleWorldview(opts = {}) { return state.settleWorldview(this, opts); }
  worldviewView() { return state.worldviewView(this); }
  compileWorldviewSummary() { return state.compileWorldviewSummary(this); }
  influenceView(limit) { return state.influenceView(this.store, limit); }
  stateView() {
    return { mood: { ...state.getMood(this), history: state.moodHistory(this.store, 60) },
      worldview: state.worldviewView(this), influence: state.influenceView(this.store, 100) };
  }

  // ---------- 社交层扩展：心智理论 / 群体 / 信任 / 封存 ----------
  getTom(personId) { return social.getTom(this, personId); }
  addTomEntry(personId, kind, entry) { return social.addTomEntry(this, personId, kind, entry); }
  setTomBeliefAboutOwner(personId, entry) { return social.setTomBeliefAboutOwner(this, personId, entry); }
  removeTomEntry(personId, kind, index) { return social.removeTomEntry(this, personId, kind, index); }
  listGroups() { return social.listGroups(this.store); }
  upsertGroup(input = {}) { return social.upsertGroup(this, input); }
  removeGroup(groupId) { return social.removeGroup(this, groupId); }
  adjustTrust(personId, delta, opts = {}) { return social.adjustTrust(this, personId, delta, opts); }
  setSealed(kind, id, sealedFlag, opts = {}) { return social.setSealed(this, kind, id, sealedFlag, opts); }
  listSealed() { return social.listSealed(this); }
  isSealed(kind, id) { return this.store.isSealed(kind, id); }

  // ---------- 驱动层：主动性 / 预期记忆 / 主动学习 ----------
  addLoop(input = {}) { return drive.addLoop(this, input); }
  closeLoop(loopId) { return drive.closeLoop(this, loopId); }
  listLoops() { return drive.listLoops(this.store); }
  addProspective(input = {}) { return drive.addProspective(this, input); }
  cancelProspective(prosId) { return drive.cancelProspective(this, prosId); }
  // 回写修复片（方案 A）：器官交付后回写 prospective fired（仅 armed 才置，仿 setIntentionStatus 形制）
  markProspectiveFired(prosId, opts = {}) { return drive.markProspectiveFired(this, prosId, opts); }
  // 批10：过期未触发的 time 型预期记忆归档（出 armed 集合、不删历史）
  archiveExpiredProspective(opts = {}) { return drive.archiveExpiredProspective(this, opts); }
  // P1 #9a / grind43：前瞻影子评估（只记审计+计数，不改账、不产意图）
  prospectiveShadowEval(opts = {}) { return drive.prospectiveShadowEval(this, opts); }
  prospectiveShadowState() { return drive.prospectiveShadowState(this.store); }
  listProspective() { return drive.listProspective(this.store); }
  listIntentions() { return drive.listIntentions(this.store); }
  setIntentionStatus(id, status) { return drive.setIntentionStatus(this, id, status); }
  computeDrives(now) { return drive.computeDrives(this, now); }
  driveTick(opts = {}) { return drive.driveTick(this, opts); }
  driveView() { return drive.driveView(this); }
  recordGap(input = {}) { return drive.recordGap(this, input); }
  listLearning() {
    const l = drive.loadLearning(this.store);
    return { gaps: l.gaps, queue: l.queue, candidates: drive.listCandidates(this.store),
      capabilities: this.store.readJsonFile(this.store.paths.capabilities, { skills: [] }).skills };
  }
  ingestLearned(input = {}) { return drive.ingestLearned(this, input); }
  promoteCandidate(candId) { return drive.promoteCandidate(this, candId); }
  settleLearning(opts = {}) { return drive.settleLearning(this, opts); }
  examResult(input = {}) { return drive.examResult(this, input); }
  learnQueryText(gapId) { return drive.learnQueryText(this, gapId); }

  // ---------- 加工与监控层：注意力 / 直觉 / 元认知 / 梦境 / 叙事 / 联想 ----------
  getAttention() { return meta.getAttention(this.store); }
  setFocus(topic) { return meta.setFocus(this, topic); }
  pushFocus(topic) { return meta.pushFocus(this, topic); }
  popFocus() { return meta.popFocus(this); }
  setBusy(busy) { return meta.setBusy(this, busy); }
  fastEval(input = {}) { return meta.fastEval(this, input); }
  // P3 #14 / N11：教训账（记账/列账/情境召回）——直觉回路复活的沉淀半边
  recordLesson(input = {}) { return meta.recordLesson(this, input); }
  listLessons(opts = {}) { return meta.listLessons(this.store, opts); }
  relevantLessons(text, opts = {}) { return meta.relevantLessons(this, text, opts); }
  recordIntuitionOutcome(input = {}) { return meta.recordIntuitionOutcome(this, input); }
  intuitionStats() { return meta.intuitionStats(this.store); }
  metacogHealth() { return meta.metacogHealth(this); }
  listSimulations() { return meta.listSimulations(this.store); }
  runDreams(opts = {}) { return meta.runDreams(this, opts); }
  simToProspective(simId, trigger) {
    const sim = meta.listSimulations(this.store).find((s) => s.sim_id === simId);
    if (!sim) return { error: `预演不存在：${simId}` };
    return drive.addProspective(this, { content: `按预演预案推进：${sim.subject}`,
      trigger: trigger || { type: 'topic', spec: { keyword: String(sim.subject).slice(0, 8) } }, category: 'internal' });
  }
  updateNarrative(opts = {}) { return meta.updateNarrative(this, opts); }
  readNarrative() { return meta.readNarrative(this.store); }
  listIdeas() { return meta.listIdeas(this.store); }
  setIdeaStarred(ideaId, starred) { return meta.setIdeaStarred(this, ideaId, starred); }
  deleteIdea(ideaId) { return meta.deleteIdea(this, ideaId); }
  innerView() { return meta.innerView(this); }

  stats() {
    return { ...this.store.state, events: this.store.readAllEvents().length, facts: this.store.readFacts().length, people: this.store.listPeople().length };
  }

  // ---------- 只读查询（管理面板用；返回落盘形态，受控已脱敏、绝密不在库） ----------
  overview(opts = {}) { return queries.overview(this.store, this.cfg, { at: this._now(), ...opts }); }
  listEvents(opts = {}) { return queries.listEvents(this.store, opts); }
  listFacts(opts = {}) { return queries.listFacts(this.store, this.cfg, { at: this._now(), ...opts }); }
  listAudit(opts = {}) { return queries.listAudit(this.store, opts); }
  listSecretRefs() { return queries.listSecretRefs(this.store); }
  listProcedural() { return queries.listProcedural(this.store); }
  personDetail(idOrName) {
    const person = this.getPerson(idOrName);
    if (!person) return null;
    const ledger = this.store.readAffinity(person.person_id).slice().reverse();
    const recentEvents = queries.listEvents(this.store, { person: person.person_id, limit: 20 }).items;
    return { person, affinity_ledger: ledger, recent_events: recentEvents,
      tom: social.getTom(this, person.person_id), trust_value: social.trustOf(person),
      sealed: this.store.isSealed('person', person.person_id),
      facet: persona.facetFor(this, person.person_id) };
  }

  // ---------- 参数（面板参数页）：视图 / 保存 / 预设 ----------
  configView() {
    return { values: this.cfg, meta: PARAM_META, presets: Object.keys(PRESET_LABELS).map((k) => ({ name: k, label: PRESET_LABELS[k] })) };
  }
  // 安静谓词注入（P1 #10 / A14）：QQ 器官构造时把自己的弹性作息判定注进来，
  // 本进程的 core 安静判定自此与器官同源（drive.quietNow 消费）；传非函数撤销，
  // 回退 config.yaml quiet_hours 兜底窗（无器官进程的常态）。
  setQuietPredicate(fn) {
    this.quietPredicate = typeof fn === 'function' ? fn : null;
  }

  // 配置热重载（P1 #10 / A16）：各常驻进程轮询调用——config.yaml 的 mtime 变了
  // 才重读，换入本进程即时生效（cfg 在各消费点都是现读 this.cfg，换对象即通）。
  // 重读失败（文件被改坏/缺校准键）→ 保留当前 cfg + 审计留痕 + 返回 error：
  // 绝不静默换值，也绝不让坏文件把正在跑的进程带走（响亮在审计与调用方日志）。
  reloadConfigIfChanged() {
    if (!this.configPath) return { changed: false, reason: 'no_config_path' };
    let mtimeMs;
    try {
      mtimeMs = statSync(this.configPath).mtimeMs;
    } catch (e) {
      return { changed: false, error: `配置不可读：${(e && e.message) || e}` };
    }
    if (this._cfgMtimeMs !== null && mtimeMs === this._cfgMtimeMs) return { changed: false };
    try {
      const next = loadConfig(this.configPath);
      this.cfg = next;
      this._cfgMtimeMs = mtimeMs;
      this.audit('config_reloaded', { via: 'mtime_watch' });
      return { changed: true };
    } catch (e) {
      const msg = String((e && e.message) || e);
      try { this.audit('config_reload_failed', { error: msg.slice(0, 200) }); } catch { /* 审计失败不掩盖原错误 */ }
      return { changed: false, error: msg };
    }
  }

  saveConfig(updates) {
    if (!this.configPath) return { ok: false, errors: [{ path: '*', error: '未指定 configPath，无法保存' }] };
    const { ok, errors, merged } = validateUpdates(this.cfg, updates);
    if (!ok) return { ok: false, errors };
    writeFileAtomic(this.configPath, serializeConfig(merged));
    this.cfg = merged;
    // 自己刚写的文件不算「外部变更」：同步 mtime 基线，免本进程轮询重复重载（A16）
    try { this._cfgMtimeMs = statSync(this.configPath).mtimeMs; } catch { /* 忽略 */ }
    this.audit('config_save', { paths: Object.keys(updates || {}) });
    return { ok: true, values: this.cfg };
  }
  applyPreset(name) {
    const updates = presetUpdates(name);
    if (!updates) return { ok: false, errors: [{ path: 'preset', error: `未知预设：${name}` }] };
    // A6（审计）：应用预设前先给 config.yaml 留一份带时间戳的原件备份——
    // 预设是整表重写（serializeConfig 不保留手写注释），没有备份就没有回滚。
    // 备份失败即中止应用（fail-closed：宁可不换档，也不无备份地抹配置）。
    let backup = null;
    if (this.configPath) {
      try {
        if (existsSync(this.configPath)) {
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          backup = `${this.configPath}.bak-preset-${stamp}`;
          copyFileSync(this.configPath, backup);
        }
      } catch (e) {
        return { ok: false, errors: [{ path: 'preset', error: `预设应用前备份失败，已中止：${String((e && e.message) || e)}` }] };
      }
    }
    const r = this.saveConfig(updates);
    if (r.ok) this.audit('config_preset', { preset: name, backup });
    return r.ok ? { ...r, backup } : r;
  }

  // ---------- 器官注册表 ----------
  readRegistry(path) {
    return readRegistryFile(path || this.registryPath);
  }
  setOrganEnabled(organId, enabled) {
    if (!this.registryPath) return { error: '未配置 registryPath，无法写回注册表' };
    const r = setOrganEnabledFile(this.registryPath, organId, enabled);
    if (!r.error) this.audit('organ_toggle', { organ: organId, enabled: !!enabled, status: r.organ.status });
    return r;
  }
}
