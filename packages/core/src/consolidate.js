// 离线巩固（设计第 6 章）：夜间深巩固六步的 MVP 实现 + 压力触发的轻巩固函数。
// 铁律：预览模式只产出"拟变更清单"，--apply 才落盘（第 6.4 节：可重跑、可预览）。
import { existsSync, readFileSync, writeFileSync, appendFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { toDate, iso, yyyymmdd, localDayKey, round3, writeFileAtomic } from './util.js';
import { estimateTokens } from './queries.js'; // 与 overview 同一函数：代理压力与面板显示永不双口径
import { loadConfig } from './config.js';
import { deltaFromEvidence, driftDelta } from './affinity.js';
import { factValidAt } from './retrieval.js';
import { computeSettle as computePersonaSettle, applySettle as applyPersonaSettle } from './persona.js';
import { settleWorldview } from './state.js';
import { settleLearning } from './drive.js';
import { runDreams, updateNarrative, runIdeation } from './meta.js';

const MEMORY_DOMAINS = ['life', 'finance', 'fiction', 'world', 'self']; // grind23：与 core.addFact 同一全集（领域标记校验）

function eventSeqOf(eventId) { const m = /_(\d+)$/.exec(eventId || ''); return m ? Number(m[1]) : 0; }

// 从情节事件抽取草案（事实候选 + 好感度证据 + 回落）。纯计算，不落盘。
export function extractDrafts(store, cfg, events, now) {
  const factDrafts = [];
  const seenFact = new Set();
  const affinityDrafts = [];
  for (const ev of events) {
    if (ev.unverified === true) continue; // 硬规则：预演/模拟记录禁止被提炼为语义事实（双保险；模拟本就不在情节流）
    if (store.isSealed('event', ev.event_id)) continue; // 封存隔离：巩固回放绕开封存事件
    if (ev.gate && ev.gate.status === 'persisted') {
      // 批11 / 7b：来源判定——只有显式 utterance/external 才不是派生；字段缺失
      // （本批之前的存量事件）与 self 一律按派生处理（保守：宁可多对账）。
      const evOrigin = (ev.origin === 'utterance' || ev.origin === 'external') ? ev.origin : 'self';
      const pushFact = (d, sourceText) => {
        const key = `${d.subject}|${d.predicate}|${d.object}`;
        if (seenFact.has(key)) return;
        seenFact.add(key);
        const draft = { ...d, sources: [ev.event_id] };
        if (evOrigin === 'self') {
          draft.derived = true;
          draft.derived_from = ev.event_id;
          draft.derived_text = String(sourceText || ev.summary || '').slice(0, 120);
          draft.verbatim_anchor = String(ev.summary || '').slice(0, 80);
        }
        factDrafts.push(draft);
      };
      if (ev.fact_candidate && ev.fact_candidate.subject) {
        pushFact({ kind: ev.fact_candidate.kind || null, domain: MEMORY_DOMAINS.includes(ev.fact_candidate.domain) ? ev.fact_candidate.domain : undefined, subject: ev.fact_candidate.subject,
          predicate: ev.fact_candidate.predicate || 'note', object: ev.fact_candidate.object || '',
          inferred: !!ev.inferred }, ev.summary);
      }
      const dec = /决定[:：]\s*(.+)$/.exec(ev.summary || '');
      if (dec) pushFact({ kind: ev.project ? 'project' : null, subject: ev.project || '未归类', predicate: 'decision', object: dec[1].trim(), inferred: true }, dec[0]);
      const blk = /卡点[:：]\s*(.+)$/.exec(ev.summary || '');
      if (blk) pushFact({ kind: ev.project ? 'project' : null, subject: ev.project || '未归类', predicate: 'blocker', object: blk[1].trim(), inferred: true }, blk[0]);
    }
    // 好感度只认情节证据（第 3.3 节）；封存人物跳过（封存连带冻结好感度）
    // 单一写者（N7 片 1 · B 件）：好感更新律开启后，证据草案停产——按事件写
    // 好感的口只剩本律（n7.js）；律关闭时本段逐字旧行为。迁移点即开关翻转，
    // affinityLog 可回放对账（清点清单 AFFINITY-WRITERS-INVENTORY 裁定 1）。
    const personActors = (ev.actors || []).filter((a) => String(a).startsWith('person:')).map((a) => a.slice(7))
      .filter((pid) => !store.isSealed('person', pid));
    if (personActors.length && !(cfg.affinityLaw && cfg.affinityLaw.enabled === true)) {
      const evd = deltaFromEvidence(ev);
      if (evd) for (const pid of personActors) affinityDrafts.push({ person_id: pid, delta: evd.delta, reason: evd.reason, source_event_id: ev.event_id });
    }
  }
  const driftDrafts = [];
  for (const p of store.listPeople()) {
    if (store.isSealed('person', p.person_id)) continue; // 封存隔离：封存人物不回落、不惦记
    const d = driftDelta(p, now, cfg);
    if (d !== 0) driftDrafts.push({ person_id: p.person_id, delta: d, reason: '长期无互动回落（每周 1 分向基准靠拢）' });
  }
  // 冲突预告：同主谓不同宾的现行事实
  // A5（审计）：预告收全量——同主谓异宾的并存冲突可能不止一条（历史导入、
  // 多次轻巩固都可能造出），只标第一条会让其余条目在 apply 后继续以「现行」
  // 身份被召回。conflict_with 保留第一条（批11 派生对账清单的口径不变），
  // conflict_with_all 带全集，apply 按全集 + 落盘时实时复查一并关闭。
  const facts = store.readFacts();
  for (const d of factDrafts) {
    const conflicts = facts.filter((f) => f.subject === d.subject && f.predicate === d.predicate && f.object !== d.object && factValidAt(f, now));
    if (conflicts.length) { d.conflict_with = conflicts[0].fact_id; d.conflict_with_all = conflicts.map((f) => f.fact_id); }
  }
  // 批11 / 7c 派生对账清单（预览可见层）：derived 草案与现行事实同主谓异宾——
  // 开关开时 apply 将 held 不落盘（落盘前实时复判，见 applyDraftsLocked）。
  // 对账详情（派生句原文 vs 现行事实文本 + 其来源事件原文锚）只进预览与
  // 面板口径，不外发（隐私第零）。开关关时整段缺席、行为回退现行关旧立新。
  const derivedReconcile = cfg?.consolidation?.derived_reconcile !== false;
  const derivedConflicts = [];
  if (derivedReconcile) {
    let evById = null;
    for (const d of factDrafts) {
      if (!d.derived || !d.conflict_with) continue;
      const cur = facts.find((f) => f.fact_id === d.conflict_with);
      if (!cur) continue;
      let anchor = '';
      const srcId = (cur.sources || [])[0];
      if (srcId) {
        if (!evById) { evById = new Map(); for (const e of store.readAllEvents()) evById.set(e.event_id, e); }
        const se = evById.get(srcId);
        if (se) anchor = String(se.summary || '').slice(0, 80);
      }
      derivedConflicts.push({ subject: d.subject, predicate: d.predicate, derived_object: d.object,
        derived_text: d.derived_text || null, derived_from: d.derived_from || null,
        conflict_fact_id: cur.fact_id, conflict_fact_text: `${cur.subject}｜${cur.predicate}｜${cur.object}`,
        conflict_anchor: anchor });
    }
  }
  return { fact_drafts: factDrafts, affinity_drafts: affinityDrafts, drift_drafts: driftDrafts,
    derived_conflicts: derivedConflicts, derived_reconcile: derivedReconcile };
}

// 批4 / A1：facts 整表读-改-写回 + 一串 adjustAffinity + saveState 在同一锁内串行，
// 防与聊天写入的 addFact/writeEvent 跨进程交错（序号由 nextSeq 锁内分配，本函数
// 内的 facts 新鲜读也在锁内，不会拿旧快照整表覆盖别人的新事实）。
function applyDrafts(core, drafts, at) {
  return core.store.withLock(() => applyDraftsLocked(core, drafts, at));
}

// 批10 / A4 幂等键（批5 施工案 §1.3）：apply 在全部落盘之后才写 applied_at，进程在
// 中途崩溃会留下「账已落一半、预览仍未应用」的残窗，重跑必须无副作用——
//   事实草案：(subject|predicate|object|来源事件) 同源同键已在事实表 → 跳过插入
//     （连带不再关 conflict 目标：孪生事实在场即说明那次关闭已随它发生）；
//   好感度证据草案：affinity 流水已有 (person_id, source_event_id, mode='adjust')
//     → 跳过（日封顶只防同日重跑，跨日重跑靠这把键）；
//   回落草案：人物 last_drift_at 已 ≥ 本预览生成时刻 → 本轮回落已落过，跳过。
function applyDraftsLocked(core, drafts, at) {
  const store = core.store, cfg = core.cfg;
  const result = { facts_added: [], facts_closed: [], affinity_changes: [], facts_skipped_idempotent: 0, affinity_skipped_idempotent: 0, facts_held_derived: [] };
  const reconcileDerived = cfg.consolidation?.derived_reconcile !== false; // 7c 开关：默认开，关即回退现行关旧立新
  const facts = store.readFacts();
  // A5 实时复查的边界：只关 apply 开始前已在盘面的事实，本批内刚落盘的姊妹
  // 草案（同主谓异宾可能是并立新知）不在复查面，仍按各自预告处置。
  const preApplyFactIds = new Set(facts.map((f) => f.fact_id));
  const factKeySet = new Set();
  for (const f of facts) for (const s of f.sources || []) factKeySet.add(`${f.subject}|${f.predicate}|${f.object}|${s}`);
  const affinityKeySet = new Set();
  for (const e of store.readAffinity()) {
    if (e && e.mode === 'adjust' && e.source_event_id) affinityKeySet.add(`${e.person_id}|${e.source_event_id}`);
  }
  for (const d of drafts.fact_drafts) {
    if ((d.sources || []).some((s) => factKeySet.has(`${d.subject}|${d.predicate}|${d.object}|${s}`))) {
      result.facts_skipped_idempotent++; continue;
    }
    // 批11 / 7c 冲突闸：派生草案（她自己的产出回写）与现行事实同主谓异宾 →
    // 不关旧、不落盘，转 held 对账（详情随 result 回写预览、小结计数）。
    // 落盘前按盘面现行事实实时判定，不吃预览生成时的预标（两点之间事实
    // 可能已被别处更新）。非派生草案维持现行关旧立新，逐字不变。
    if (reconcileDerived && d.derived) {
      const live = facts.find((f) => f.subject === d.subject && f.predicate === d.predicate && f.object !== d.object && factValidAt(f, at));
      if (live) {
        result.facts_held_derived.push({ subject: d.subject, predicate: d.predicate, derived_object: d.object,
          derived_from: d.derived_from || (d.sources || [])[0] || null, derived_text: d.derived_text || null,
          conflict_fact_id: live.fact_id, conflict_fact_text: `${live.subject}｜${live.predicate}｜${live.object}` });
        continue;
      }
    }
    const factId = `sem_${String(store.nextSeq('fact_seq')).padStart(4, '0')}`;
    // A5（审计）：关旧改全量——预告全集（conflict_with_all；旧预览只有单条
    // conflict_with 时退回单条）∪ 落盘此刻盘面上同主谓异宾仍现行的事实，
    // 逐条写 valid_to + superseded_by。预览与落盘之间新冒出的冲突也一并关，
    // 不留「关了第一条、其余继续现行」的漏网。派生草案的 held 分支在上方
    // 已 continue，不走这条关旧路（7c 口径不变）。
    {
      const closeIds = new Set(Array.isArray(d.conflict_with_all) && d.conflict_with_all.length ? d.conflict_with_all : (d.conflict_with ? [d.conflict_with] : []));
      for (const f of facts) {
        if (!f.valid_to && preApplyFactIds.has(f.fact_id) && f.subject === d.subject && f.predicate === d.predicate && f.object !== d.object && factValidAt(f, at)) closeIds.add(f.fact_id);
      }
      for (const cid of closeIds) {
        const old = facts.find((f) => f.fact_id === cid);
        if (old && !old.valid_to) { old.valid_to = localDayKey(at); old.superseded_by = factId; result.facts_closed.push(old.fact_id); }
      }
    }
    const fact = { fact_id: factId, kind: d.kind || null, domain: d.domain || 'life', subject: d.subject, predicate: d.predicate, object: d.object,
      summary: d.summary || null, valid_from: localDayKey(at), valid_to: null, strength: 0.85,
      stability_days: cfg.decay.stability_days.semantic, sources: d.sources || [], superseded_by: null,
      recorded_at: iso(at), inferred: !!d.inferred,
      // 7c 溯源锚：派生事实带派生标记与来源事件原文片段（≤80 字），供 #8 的
      // derived 分量与「总结 vs 原话」抽查消费；非派生事实不带这两字段。
      ...(d.derived ? { derived: true, verbatim_anchor: d.verbatim_anchor || null } : {}) };
    facts.push(fact);
    result.facts_added.push(factId);
  }
  if (drafts.fact_drafts.length) store.rewriteFacts(facts);
  for (const a of drafts.affinity_drafts) {
    if (a.source_event_id && affinityKeySet.has(`${a.person_id}|${a.source_event_id}`)) {
      result.affinity_skipped_idempotent++; continue;
    }
    const r = core.adjustAffinity(a.person_id, a.delta, { source_event_id: a.source_event_id, reason: a.reason, mode: 'adjust', at });
    if (!r.error) {
      result.affinity_changes.push(r);
      if (a.source_event_id) affinityKeySet.add(`${a.person_id}|${a.source_event_id}`);
    }
  }
  for (const a of drafts.drift_drafts || []) {
    const person = store.readPerson(a.person_id);
    if (person && person.last_drift_at && drafts.created_at && String(person.last_drift_at) >= String(drafts.created_at)) {
      result.affinity_skipped_idempotent++; continue; // 本预览周期的回落已落过（崩溃重跑防双计）
    }
    const r = core.adjustAffinity(a.person_id, a.delta, { source_event_id: null, reason: a.reason, mode: 'drift', at });
    if (!r.error) result.affinity_changes.push(r);
  }
  store.saveState();
  return result;
}

export function buildPreview(core, opts = {}) {
  const store = core.store, cfg = core.cfg;
  const now = opts.at ? toDate(opts.at) : core._now();
  const all = store.readAllEvents();
  const lastSeq = eventSeqOf(store.state.last_consolidated_event_id);
  const pending = all.filter((e) => eventSeqOf(e.event_id) > lastSeq);
  const drafts = extractDrafts(store, cfg, pending, now);
  // 人格结算（人格系统一节）：深巩固顺带结算人格信号——预览只出拟变更，apply 才落盘，语义与巩固一致。
  const personaSettlement = computePersonaSettle(core, { at: now });
  // 批4 / A1：预览号改走计数器——旧式「当日秒数%100000」两进程同秒必撞、且会覆盖
  // 同名预览文件。计数器以 100000 播种：新后缀 ≥6 位，与旧 5 位后缀格式长度不同，
  // 与存量预览永不重名。
  const previewId = `pv_${yyyymmdd(now)}_${String(store.nextSeq('preview_seq', 100000)).padStart(5, '0')}`;
  const preview = { preview_id: previewId, created_at: iso(now), mode: opts.mode || cfg.consolidation.mode,
    // 批10 / A39：生成时的巩固点（范围下界）。apply 时点校验靠它区分「新鲜 /
    // 已被覆盖 / 部分重叠」三态；旧预览无此字段，校验时按无界处理（靠草案幂等键兜底）。
    base_event_id: store.state.last_consolidated_event_id || null,
    through_event_id: pending.length ? pending[pending.length - 1].event_id : store.state.last_consolidated_event_id,
    events_considered: pending.length,
    held_review_count: pending.filter((e) => e.gate && e.gate.status === 'held').length,
    // 夜间流水线后段计划（顺序固定：人格结算 → 世界观结算 → 学习沉淀 → 梦境预演 → 叙事更新 → 联想；开关只决定是否执行）
    night_pipeline: { persona: true, ...(cfg.consolidation.night_pipeline || {}) },
    ...drafts, persona_settlement: personaSettlement, applied_at: null };
  writeFileAtomic(join(store.paths.previews, `${previewId}.json`), JSON.stringify(preview, null, 2));
  writeFileSync(join(store.paths.previews, `${previewId}.md`), renderPreviewMd(preview, store));
  core.audit('consolidate_preview', { preview_id: previewId, events: preview.events_considered,
    facts: drafts.fact_drafts.length, affinity: drafts.affinity_drafts.length + drafts.drift_drafts.length,
    persona_changes: personaSettlement.changes ? personaSettlement.changes.length : 0 });
  return preview;
}

// 预览目录清单（只读元数据：id/生成时刻/落盘与作废标记/范围两端）。apply 的
// 「只有最新一份未应用预览可 apply」校验与 overview 的积压计数共用同一口径。
export function listPreviewFiles(store) {
  const out = [];
  let files = [];
  try { files = readdirSync(store.paths.previews).filter((f) => f.endsWith('.json')); } catch { files = []; }
  for (const f of files) {
    try {
      const p = JSON.parse(readFileSync(join(store.paths.previews, f), 'utf8'));
      out.push({ preview_id: p.preview_id, created_at: p.created_at || '', applied_at: p.applied_at || null,
        superseded_at: p.superseded_at || null, base_event_id: p.base_event_id || null,
        through_event_id: p.through_event_id || null, events_considered: p.events_considered || 0 });
    } catch { /* 坏预览文件跳过：不让一份坏档堵住整条巩固链 */ }
  }
  out.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.preview_id).localeCompare(String(b.preview_id)));
  return out;
}

// 批4 / A1：整段在锁内——applied_at 的判重读与落盘标记之间无人能插队（A4 的
// 并发重入窗口在多进程形态下由本锁关闭；崩溃续跑的幂等键仍归 A4 本批处理）。
export function applyPreview(core, previewId, opts = {}) {
  return core.store.withLock(() => applyPreviewLocked(core, previewId, opts));
}

function applyPreviewLocked(core, previewId, opts = {}) {
  const store = core.store;
  const file = join(store.paths.previews, `${previewId}.json`);
  if (!existsSync(file)) return { error: `预览不存在：${previewId}` };
  const preview = JSON.parse(readFileSync(file, 'utf8'));
  // 批10 / A39 时点校验（批5 施工案 §1.3）：以盘面为准刷新巩固点（本进程内存
  // 可能是旧快照），再按「范围 vs 巩固点」三态判——已被覆盖 → 标记 superseded
  // 跳过；部分重叠 → 拒绝并指示重生成；新鲜 → 放行。force 为人工兜底，跳过
  // 全部时点校验（但草案幂等键与人格防重仍在，见下）。
  store._mergeDiskState(store._readDiskState());
  if (preview.superseded_at && !opts.force) {
    return { preview_id: previewId, skipped: 'superseded', superseded_at: preview.superseded_at };
  }
  if (preview.applied_at && !opts.force) return { error: `预览 ${previewId} 已落盘（${preview.applied_at}），拒绝重复应用` };
  const at = opts.at ? toDate(opts.at) : core._now();
  if (!opts.force) {
    const curSeq = eventSeqOf(store.state.last_consolidated_event_id);
    const throughSeq = eventSeqOf(preview.through_event_id);
    // base 字段缺失 = 批10 之前的旧预览：无从分类，跳过点校验靠草案幂等键兜底。
    // 字段在而值为 null = 生成时巩固点为空，baseSeq 按 0 计（不是「未知」）——
    // 否则零事件账的第一份预览会被误判为已覆盖而永不落盘。
    const hasBase = Object.prototype.hasOwnProperty.call(preview, 'base_event_id');
    const baseSeq = hasBase ? eventSeqOf(preview.base_event_id) : null;
    const covered = hasBase && throughSeq <= curSeq && baseSeq !== curSeq;
    if (covered) {
      preview.superseded_at = iso(at);
      writeFileAtomic(file, JSON.stringify(preview, null, 2));
      core.audit('consolidate_apply_superseded', { preview_id: previewId, reason: 'covered_by_point', point: store.state.last_consolidated_event_id });
      return { preview_id: previewId, skipped: 'superseded', reason: 'covered_by_point' };
    }
    if (baseSeq !== null && baseSeq < curSeq && curSeq < throughSeq) {
      return { error: `预览 ${previewId} 的范围已被部分巩固（巩固点已推进到其范围之内），拒绝应用——请重新生成预览` };
    }
    const newer = listPreviewFiles(store).filter((p) => p.preview_id !== previewId && !p.applied_at && !p.superseded_at
      && (String(p.created_at) > String(preview.created_at)
        || (String(p.created_at) === String(preview.created_at) && String(p.preview_id) > String(previewId))));
    if (newer.length) {
      return { error: `存在更新的未应用预览 ${newer[newer.length - 1].preview_id}，只能应用最新一份（旧份将在新份应用时标记 superseded）` };
    }
  }
  // 批10 / A4 认领标记：落账开始先在锁内写 applying_at——进程若在落账中途崩溃，
  // 预览呈「已认领未落盘」，重跑凭此识别为崩溃续跑（草案幂等键保证无副作用）。
  const resumedFromCrash = !!preview.applying_at && !preview.applied_at;
  preview.applying_at = iso(at);
  writeFileAtomic(file, JSON.stringify(preview, null, 2));
  const result = applyDrafts(core, preview, at);
  if (resumedFromCrash) result.resumed_from_crash = true;
  // 人格结算随深巩固一并落盘（预览里冻结或无变更时自动跳过；旧预览没有该字段也不受影响）
  if (preview.persona_settlement) {
    // 批10 / A4 人格防重：结算的 consumed_ids 已全部不在信号表 = 这份结算落过
    // （信号是被消费掉的，绝对值重设虽幂等、流水会双记）——跳过并留痕。
    const consumed = preview.persona_settlement.consumed_ids || [];
    const alreadySettled = consumed.length > 0
      && !store.readPersonaSignals().some((s) => consumed.includes(s.signal_id));
    if (alreadySettled) {
      result.persona_changes = [];
      result.persona_skipped = 'already_settled';
    } else {
      const ps = applyPersonaSettle(core, preview.persona_settlement, { at });
      result.persona_changes = ps.applied ? ps.changes : [];
    }
  }
  // 夜间流水线后段（顺序固定，不可重排）：世界观结算 → 学习沉淀 → 梦境预演 → 叙事更新 → 联想。
  // 每步独立 try/catch：后段是加工层，单步失败不回滚已落盘的记忆整理，只记进结果与审计。
  const pipeCfg = (preview.night_pipeline) || core.cfg.consolidation.night_pipeline || {};
  const pipeline = {};
  const step = (name, fn) => {
    if (pipeCfg[name] === false) { pipeline[name] = { skipped: 'disabled' }; return; }
    try { pipeline[name] = fn(); } catch (e) { pipeline[name] = { error: String((e && e.message) || e) }; }
  };
  step('worldview', () => settleWorldview(core, { at }));
  step('learning', () => settleLearning(core, { at }));
  step('dreams', () => ({ simulations: runDreams(core, { at }).simulations.length }));
  step('narrative', () => { updateNarrative(core, { at }); return { updated: true }; });
  step('ideation', () => ({ ideas: runIdeation(core, { at }).ideas.length }));
  result.pipeline = pipeline;
  if (preview.through_event_id) store.state.last_consolidated_event_id = preview.through_event_id;
  store.state.last_consolidation_at = iso(at);
  // 批10 / A39：最近一次 apply 小结进 state，overview 的积压块直接读（纯读不写侧）。
  store.state.last_apply = { at: iso(at), preview_id: previewId, facts_added: result.facts_added.length,
    facts_skipped_idempotent: result.facts_skipped_idempotent || 0,
    affinity_changes: result.affinity_changes.length, persona_changes: (result.persona_changes || []).length };
  store.saveState();
  preview.applied_at = iso(at);
  preview.applying_at = null;
  preview.apply_result = result;
  writeFileAtomic(file, JSON.stringify(preview, null, 2));
  // 批10 / A39：其余未应用预览一律标记 superseded（范围恒为「点后全集」，本份
  // 落盘后旧份范围必被覆盖；防积压堆积与日后误 apply 双计）。force 重跑同理。
  let supersededOthers = 0;
  for (const other of listPreviewFiles(store)) {
    if (other.preview_id === previewId || other.applied_at || other.superseded_at) continue;
    try {
      const of = join(store.paths.previews, `${other.preview_id}.json`);
      const op = JSON.parse(readFileSync(of, 'utf8'));
      op.superseded_at = iso(at);
      op.superseded_by = previewId;
      writeFileAtomic(of, JSON.stringify(op, null, 2));
      supersededOthers++;
    } catch { /* 单份标记失败不回滚已落盘的账 */ }
  }
  result.superseded_others = supersededOthers;
  // 自传摘要（六步之六的 MVP 版）：当日巩固小结
  const sumFile = join(store.paths.summaries, `${localDayKey(at)}-consolidation.md`);
  const pipeText = Object.entries(result.pipeline || {}).map(([k, v]) => `${k}=${v && v.error ? '失败:' + v.error : v && v.skipped ? '关' : '完成'}`).join('，');
  const heldDerivedLine = (result.facts_held_derived || []).length ? `\n- 派生对账拦截：${result.facts_held_derived.length} 条（派生草案与现行事实冲突，held 不落盘，详见预览 ${previewId} 的 apply_result）` : '';
  writeFileSync(sumFile, `# 巩固小结 ${localDayKey(at)}\n\n- 处理事件：${preview.events_considered} 条（巩固点至 ${preview.through_event_id || '无'}）\n- 新增事实：${result.facts_added.join('、') || '无'}\n- 关闭旧事实：${result.facts_closed.join('、') || '无'}${heldDerivedLine}\n- 好感度变更：${result.affinity_changes.map((c) => `${c.person_id} ${c.applied > 0 ? '+' : ''}${c.applied} → ${c.value_after}`).join('；') || '无'}\n- 人格结算：${(result.persona_changes || []).map((c) => `${c.key} ${c.old} → ${c.new}`).join('；') || '无'}\n- 夜间流水线后段：${pipeText || '无'}\n`);
  core.audit('consolidate_apply', { preview_id: previewId, facts_added: result.facts_added.length, affinity_changes: result.affinity_changes.length, persona_changes: (result.persona_changes || []).length, pipeline: Object.keys(result.pipeline || {}),
    facts_held_derived: (result.facts_held_derived || []).length,
    facts_skipped_idempotent: result.facts_skipped_idempotent || 0, affinity_skipped_idempotent: result.affinity_skipped_idempotent || 0,
    superseded_others: supersededOthers, ...(resumedFromCrash ? { resumed_from_crash: true } : {}) });
  return { preview_id: previewId, ...result };
}

// 批10 / A39：夜间巩固的单一入口——面板进程的分钟节拍（触发面定案见
// BATCH10-A39-REPORT：宿主 jobs/ctx 定时器与插件上下文同生死、生产三夜零触发）
// 与 CLI 手工调用共用。判定口径：
//   - mode/schedule 每次 run 从 configPath 现读（不吃构造时快照——面板改参对
//     本进程之外的触发面同样生效，批5 施工案 §1.4 步骤 2 的 contained 处理）；
//   - 到点才跑；错过时刻（整机睡眠/进程重启）由下一次调用追赶补跑（due 语义
//     是「今日时刻已过且今日未跑」，不是「恰好在 03:00 整分」）；
//   - 当日只跑一次：state.nightly_last_run_day 落盘防重，--force 人工越过；
//   - mode：auto = 生成后同 run apply 最新一份（即刚生成的这份）；preview /
//     review = 只生成（review 与 preview 的差别只在口径标注，待审走面板）；
//   - 任何已尝试的 run（生成失败/apply 报错）都记当日已跑 + 审计留痕，避免
//     节拍每分钟重试刷出一地预览；要重试走 CLI --force。
export function parseConsolidationSchedule(schedule) {
  const parts = String(schedule || '').trim().split(/\s+/);
  if (parts.length === 5 && parts[2] === '*' && parts[3] === '*' && parts[4] === '*') {
    const m = Number(parts[0]), h = Number(parts[1]);
    if (Number.isInteger(m) && m >= 0 && m <= 59 && Number.isInteger(h) && h >= 0 && h <= 23) return { h, m, fallback: false };
  }
  return { h: 3, m: 0, fallback: true }; // 非「每日 HH:MM」形态回落 03:00（结果与审计会标注）
}

export function nightlyConsolidate(core, opts = {}) {
  const store = core.store;
  const cfg = core.configPath ? loadConfig(core.configPath) : core.cfg;
  const ccfg = cfg.consolidation || {};
  const sched = parseConsolidationSchedule(ccfg.schedule);
  const mode = ['auto', 'preview', 'review'].includes(ccfg.mode) ? ccfg.mode : 'preview';
  const now = opts.at ? toDate(opts.at) : core._now();
  const dayKey = localDayKey(now);
  const dueAt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), sched.h, sched.m, 0, 0);
  return store.withLock(() => {
    store._mergeDiskState(store._readDiskState());
    if (!opts.force && store.state.nightly_last_run_day === dayKey) {
      return { ran: false, skipped: 'already_ran_today', mode, day: dayKey };
    }
    if (!opts.force && now < dueAt) {
      return { ran: false, skipped: 'not_due', mode, due_at: iso(dueAt) };
    }
    let preview = null, applied = null, failure = null;
    try {
      preview = buildPreview(core, { at: now, mode });
      if (mode === 'auto') {
        applied = applyPreviewLocked(core, preview.preview_id, { at: now });
        if (applied && applied.error) failure = `apply 失败：${applied.error}`;
      }
    } catch (e) {
      failure = String((e && e.message) || e);
    }
    store.state.nightly_last_run_day = dayKey;
    store.state.nightly_last_result = { at: iso(now), mode, via: opts.via || 'manual',
      preview_id: preview ? preview.preview_id : null,
      events_considered: preview ? preview.events_considered : null,
      applied: !!(applied && !applied.error && !applied.skipped),
      ...(failure ? { error: failure } : {}), ...(sched.fallback ? { schedule_fallback: true } : {}) };
    store.saveState();
    core.audit('consolidate_nightly', { mode, day: dayKey, preview_id: preview ? preview.preview_id : null,
      events: preview ? preview.events_considered : null, applied: store.state.nightly_last_result.applied,
      ...(failure ? { error: failure } : {}), ...(sched.fallback ? { schedule_fallback: true } : {}),
      ...(opts.via ? { via: opts.via } : {}) });
    if (failure) return { ran: true, mode, day: dayKey, preview_id: preview ? preview.preview_id : null, error: failure };
    return { ran: true, mode, day: dayKey, preview_id: preview.preview_id,
      events_considered: preview.events_considered, applied };
  });
}

// 轻巩固（第 6.3 节）：处理给定增量——抽取→门控→写入，落盘确认后返回；失败原文进隔离区不丢弃。
export function lightConsolidate(core, events, opts = {}) {
  const store = core.store;
  const now = opts.at ? toDate(opts.at) : core._now();
  const summary = { received: events.length, persisted: 0, held: 0, dropped: 0, secret_blocked: 0, quarantined: 0, facts_added: [], affinity_changes: [] };
  const writtenIds = [];
  for (const ev of events) {
    try {
      const r = core.writeEvent({ ...ev, origin: ev.origin, at: ev.at || ev.event_at || now }); // 7b：来源标记显式透传（未传由 writeEvent 按 self 保守缺省）
      if (r.status === 'persisted') { summary.persisted++; writtenIds.push(r.event_id); }
      else if (r.status === 'held') { summary.held++; writtenIds.push(r.event_id); }
      else if (r.status === 'dropped') summary.dropped++;
      else if (r.status === 'secret_blocked') summary.secret_blocked++;
    } catch (err) {
      summary.quarantined++;
      appendFileSync(join(store.paths.consolidation, 'quarantine.jsonl'),
        JSON.stringify({ at: iso(now), error: String((err && err.message) || err), raw: ev }) + '\n');
    }
  }
  const written = store.readAllEvents().filter((e) => writtenIds.includes(e.event_id));
  const drafts = extractDrafts(store, core.cfg, written, now);
  drafts.drift_drafts = []; // 轻巩固不做回落（留给夜间深巩固）
  const applied = applyDrafts(core, drafts, now);
  summary.facts_added = applied.facts_added;
  summary.facts_held_derived = (applied.facts_held_derived || []).length;
  summary.affinity_changes = applied.affinity_changes;
  if (writtenIds.length) {
    const lastId = writtenIds.reduce((a, b) => (eventSeqOf(a) > eventSeqOf(b) ? a : b));
    store.state.last_consolidated_event_id = lastId;
    store.state.last_consolidation_at = iso(now);
    store.saveState();
    summary.consolidation_point = lastId;
  }
  core.audit('consolidate_light', { received: summary.received, persisted: summary.persisted, facts_added: summary.facts_added.length });
  return summary;
}

function renderPreviewMd(p, store) {
  const L = [];
  L.push(`# 巩固预览 ${p.preview_id}`);
  L.push('');
  L.push(`生成时间：${p.created_at}｜模式：${p.mode}（预览不落盘，--apply 才生效）`);
  L.push(`处理范围：巩固点之后 ${p.events_considered} 条事件（至 ${p.through_event_id || '无'}），其中暂存待复议 ${p.held_review_count} 条。`);
  L.push('');
  L.push('## 拟新增事实');
  if (p.fact_drafts.length) for (const d of p.fact_drafts) {
    const conflictNote = !d.conflict_with ? '' : (d.derived && p.derived_reconcile !== false)
      ? `；派生冲突，apply 时拦截 held（见派生对账节）` : `；将关闭旧事实 ${d.conflict_with}`;
    L.push(`- ${d.subject}｜${d.predicate}｜${d.object}${d.inferred ? '（推断，已标注）' : ''}${d.derived ? '（派生）' : ''}（来源：${(d.sources || []).join('、')}）${conflictNote}`);
  }
  else L.push('- （无）');
  L.push('');
  if (p.derived_reconcile !== false && (p.derived_conflicts || []).length) {
    L.push('## 派生回写对账（apply 时拦截，不落盘）');
    for (const c of p.derived_conflicts) L.push(`- 派生句：${c.derived_text || '（无原文）'} → 拟写 ${c.subject}｜${c.predicate}｜${c.derived_object}；现行事实 ${c.conflict_fact_id}：${c.conflict_fact_text}${c.conflict_anchor ? `（原文锚：${c.conflict_anchor}）` : ''}`);
    L.push('');
  }
  L.push('## 拟调整好感度');
  const all = [...p.affinity_drafts.map((a) => ({ ...a, kind: '证据' })), ...(p.drift_drafts || []).map((a) => ({ ...a, kind: '回落' }))];
  if (all.length) for (const a of all) {
    const person = store.readPerson(a.person_id);
    L.push(`- ${person ? person.name : a.person_id}：${a.delta > 0 ? '+' : ''}${a.delta}（${a.kind}·${a.reason}，来源事件：${a.source_event_id || '—'}，落盘时再过封顶）`);
  } else L.push('- （无）');
  L.push('');
  L.push('## 拟人格结算');
  const ps = p.persona_settlement;
  if (!ps) L.push('- （本预览生成于人格模块接入之前，无人格结算）');
  else if (ps.frozen) L.push(`- 进化已冻结：${ps.pending_signals} 条信号只攒不结算，特质不动。`);
  else if ((ps.changes || []).length) for (const c of ps.changes) {
    L.push(`- ${c.key}：${c.old} → ${c.new}（${c.kind === 'regression' ? '无信号向基线回归' : `信号 ${c.signals} 条结算`}）`);
  } else L.push(`- （无变更；待结算信号 ${ps.pending_signals || 0} 条）`);
  L.push('');
  L.push('> 复核无误后执行 apply 落盘；有误直接改人物页/事实或删除本预览。');
  return L.join('\n') + '\n';
}

// ---------- 压力巩固（P3 #14 / A23 + COMPARE P6 定案） ----------
// 背景：设计 6.x 的双触发（定时 + 上下文压力）在施工前只有图纸——宿主上下文
// 占用信号从未接线（overview.pressure.host_signal 硬编码 false 诚实标注在案），
// consolidateLight 也没有任何自动调用方，trigger_mode='dual' 名存实亡。
// 本件按 COMPARE P6 既定修法落代理信号：宿主真信号拿不到，就用 core 自己
// 可读的计量——未巩固事件的缓冲估算 token（与 overview 同公式同口径）÷
// pressure_budget_tokens = 代理压力。滞回（触发线/再布防线）复用既有
// pressure_threshold / pressure_rearm_below 两参数，状态落 state.pressure。
// 触发后的加工与轻巩固同构：只处理巩固点之后的增量、extractDrafts →
// drift 置空（回落留给夜间深巩固，与 lightConsolidate 同纪律）→ applyDrafts
// （A4 幂等键在内）→ 手动推进巩固点。mode 只管夜间腿（preview/auto），
// 本腿与 lightConsolidate 一样不受 mode 管辖；受 trigger_mode 管辖
// （nightly_only 时不跑）。自动调用方 = 面板分钟节拍（与 nightlyConsolidate
// 同一节拍面）+ CLI 手工。
export function pendingPressureOf(store, cfg) {
  const ccfg = (cfg && cfg.consolidation) || {};
  const budget = Math.max(1, Number(ccfg.pressure_budget_tokens) || 20000);
  const lastSeq = eventSeqOf(store.state.last_consolidated_event_id);
  const pending = store.readAllEvents().filter((e) => eventSeqOf(e.event_id) > lastSeq);
  const tokens = pending.reduce((s, e) => s + estimateTokens(e.summary) + estimateTokens(e.payload_text), 0);
  return { pending, tokens, budget, pressure: Math.min(1, tokens / budget) };
}

export function pressureConsolidate(core, opts = {}) {
  const store = core.store;
  const cfg = core.configPath ? loadConfig(core.configPath) : core.cfg;
  const ccfg = cfg.consolidation || {};
  const now = opts.at ? toDate(opts.at) : core._now();
  if (ccfg.trigger_mode && ccfg.trigger_mode !== 'dual') {
    return { ran: false, skipped: 'trigger_mode_not_dual', trigger_mode: ccfg.trigger_mode };
  }
  const threshold = Number(ccfg.pressure_threshold) || 0.90;
  const rearmBelow = Number(ccfg.pressure_rearm_below) || 0.70;
  return store.withLock(() => {
    store._mergeDiskState(store._readDiskState());
    const st = (store.state.pressure && typeof store.state.pressure === 'object')
      ? store.state.pressure : { armed: true, last: 0, last_run_at: null, runs: 0 };
    const { pending, tokens, budget, pressure } = pendingPressureOf(store, cfg);
    let rearmed = false;
    if (!st.armed && pressure <= rearmBelow) { st.armed = true; rearmed = true; }
    if (!st.armed || pressure < threshold || !pending.length) {
      // 无动作：仅在滞回状态或读数真变化时才落盘，节拍每分钟空转不写盘。
      if (rearmed || st.last !== pressure) {
        st.last = pressure;
        store.state.pressure = st;
        store.saveState();
      }
      return { ran: false, skipped: !pending.length ? 'no_pending' : (!st.armed ? 'not_armed' : 'below_threshold'),
        pressure, tokens, budget, pending_events: pending.length, armed: st.armed };
    }
    const drafts = extractDrafts(store, cfg, pending, now);
    drafts.drift_drafts = []; // 压力腿同轻巩固纪律：不做人格回落
    const applied = applyDrafts(core, drafts, now);
    const lastId = pending.reduce((a, b) => (eventSeqOf(a.event_id) > eventSeqOf(b.event_id) ? a : b)).event_id;
    store.state.last_consolidated_event_id = lastId;
    store.state.last_consolidation_at = iso(now);
    st.armed = false;
    st.last = pressure;
    st.last_run_at = iso(now);
    st.runs = (st.runs || 0) + 1;
    store.state.pressure = st;
    store.saveState();
    core.audit('consolidate_pressure', { via: opts.via || 'manual', pressure, tokens, budget,
      events: pending.length, facts_added: (applied.facts_added || []).length, runs: st.runs });
    return { ran: true, pressure, tokens, budget, pending_events: pending.length,
      facts_added: applied.facts_added || [], affinity_changes: applied.affinity_changes || [],
      consolidation_point: lastId };
  });
}

export { round3 };
