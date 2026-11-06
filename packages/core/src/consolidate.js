// 离线巩固（设计第 6 章）：夜间深巩固六步的 MVP 实现 + 压力触发的轻巩固函数。
// 铁律：预览模式只产出"拟变更清单"，--apply 才落盘（第 6.4 节：可重跑、可预览）。
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { toDate, iso, yyyymmdd, localDayKey, round3 } from './util.js';
import { deltaFromEvidence, driftDelta } from './affinity.js';
import { factValidAt } from './retrieval.js';
import { computeSettle as computePersonaSettle, applySettle as applyPersonaSettle } from './persona.js';
import { settleWorldview } from './state.js';
import { settleLearning } from './drive.js';
import { runDreams, updateNarrative, runIdeation } from './meta.js';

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
      const pushFact = (d) => {
        const key = `${d.subject}|${d.predicate}|${d.object}`;
        if (seenFact.has(key)) return;
        seenFact.add(key);
        factDrafts.push({ ...d, sources: [ev.event_id] });
      };
      if (ev.fact_candidate && ev.fact_candidate.subject) {
        pushFact({ kind: ev.fact_candidate.kind || null, subject: ev.fact_candidate.subject,
          predicate: ev.fact_candidate.predicate || 'note', object: ev.fact_candidate.object || '',
          inferred: !!ev.inferred });
      }
      const dec = /决定[:：]\s*(.+)$/.exec(ev.summary || '');
      if (dec) pushFact({ kind: ev.project ? 'project' : null, subject: ev.project || '未归类', predicate: 'decision', object: dec[1].trim(), inferred: true });
      const blk = /卡点[:：]\s*(.+)$/.exec(ev.summary || '');
      if (blk) pushFact({ kind: ev.project ? 'project' : null, subject: ev.project || '未归类', predicate: 'blocker', object: blk[1].trim(), inferred: true });
    }
    // 好感度只认情节证据（第 3.3 节）；封存人物跳过（封存连带冻结好感度）
    const personActors = (ev.actors || []).filter((a) => String(a).startsWith('person:')).map((a) => a.slice(7))
      .filter((pid) => !store.isSealed('person', pid));
    if (personActors.length) {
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
  const facts = store.readFacts();
  for (const d of factDrafts) {
    const conflict = facts.find((f) => f.subject === d.subject && f.predicate === d.predicate && f.object !== d.object && factValidAt(f, now));
    if (conflict) d.conflict_with = conflict.fact_id;
  }
  return { fact_drafts: factDrafts, affinity_drafts: affinityDrafts, drift_drafts: driftDrafts };
}

function applyDrafts(core, drafts, at) {
  const store = core.store, cfg = core.cfg;
  const result = { facts_added: [], facts_closed: [], affinity_changes: [] };
  const facts = store.readFacts();
  for (const d of drafts.fact_drafts) {
    const factId = `sem_${String(store.nextSeq('fact_seq')).padStart(4, '0')}`;
    if (d.conflict_with) {
      const old = facts.find((f) => f.fact_id === d.conflict_with);
      if (old && !old.valid_to) { old.valid_to = localDayKey(at); old.superseded_by = factId; result.facts_closed.push(old.fact_id); }
    }
    const fact = { fact_id: factId, kind: d.kind || null, subject: d.subject, predicate: d.predicate, object: d.object,
      summary: d.summary || null, valid_from: localDayKey(at), valid_to: null, strength: 0.85,
      stability_days: cfg.decay.stability_days.semantic, sources: d.sources || [], superseded_by: null,
      recorded_at: iso(at), inferred: !!d.inferred };
    facts.push(fact);
    result.facts_added.push(factId);
  }
  if (drafts.fact_drafts.length) store.rewriteFacts(facts);
  for (const a of drafts.affinity_drafts) {
    const r = core.adjustAffinity(a.person_id, a.delta, { source_event_id: a.source_event_id, reason: a.reason, mode: 'adjust', at });
    if (!r.error) result.affinity_changes.push(r);
  }
  for (const a of drafts.drift_drafts || []) {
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
  const previewId = `pv_${yyyymmdd(now)}_${String(Math.floor(toDate(now).getTime() / 1000) % 100000).padStart(5, '0')}`;
  const preview = { preview_id: previewId, created_at: iso(now), mode: cfg.consolidation.mode,
    through_event_id: pending.length ? pending[pending.length - 1].event_id : store.state.last_consolidated_event_id,
    events_considered: pending.length,
    held_review_count: pending.filter((e) => e.gate && e.gate.status === 'held').length,
    // 夜间流水线后段计划（顺序固定：人格结算 → 世界观结算 → 学习沉淀 → 梦境预演 → 叙事更新 → 联想；开关只决定是否执行）
    night_pipeline: { persona: true, ...(cfg.consolidation.night_pipeline || {}) },
    ...drafts, persona_settlement: personaSettlement, applied_at: null };
  writeFileSync(join(store.paths.previews, `${previewId}.json`), JSON.stringify(preview, null, 2));
  writeFileSync(join(store.paths.previews, `${previewId}.md`), renderPreviewMd(preview, store));
  core.audit('consolidate_preview', { preview_id: previewId, events: preview.events_considered,
    facts: drafts.fact_drafts.length, affinity: drafts.affinity_drafts.length + drafts.drift_drafts.length,
    persona_changes: personaSettlement.changes ? personaSettlement.changes.length : 0 });
  return preview;
}

export function applyPreview(core, previewId, opts = {}) {
  const store = core.store;
  const file = join(store.paths.previews, `${previewId}.json`);
  if (!existsSync(file)) return { error: `预览不存在：${previewId}` };
  const preview = JSON.parse(readFileSync(file, 'utf8'));
  if (preview.applied_at && !opts.force) return { error: `预览 ${previewId} 已落盘（${preview.applied_at}），拒绝重复应用` };
  const at = opts.at ? toDate(opts.at) : core._now();
  const result = applyDrafts(core, preview, at);
  // 人格结算随深巩固一并落盘（预览里冻结或无变更时自动跳过；旧预览没有该字段也不受影响）
  if (preview.persona_settlement) {
    const ps = applyPersonaSettle(core, preview.persona_settlement, { at });
    result.persona_changes = ps.applied ? ps.changes : [];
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
  store.saveState();
  preview.applied_at = iso(at);
  preview.apply_result = result;
  writeFileSync(file, JSON.stringify(preview, null, 2));
  // 自传摘要（六步之六的 MVP 版）：当日巩固小结
  const sumFile = join(store.paths.summaries, `${localDayKey(at)}-consolidation.md`);
  const pipeText = Object.entries(result.pipeline || {}).map(([k, v]) => `${k}=${v && v.error ? '失败:' + v.error : v && v.skipped ? '关' : '完成'}`).join('，');
  writeFileSync(sumFile, `# 巩固小结 ${localDayKey(at)}\n\n- 处理事件：${preview.events_considered} 条（巩固点至 ${preview.through_event_id || '无'}）\n- 新增事实：${result.facts_added.join('、') || '无'}\n- 关闭旧事实：${result.facts_closed.join('、') || '无'}\n- 好感度变更：${result.affinity_changes.map((c) => `${c.person_id} ${c.applied > 0 ? '+' : ''}${c.applied} → ${c.value_after}`).join('；') || '无'}\n- 人格结算：${(result.persona_changes || []).map((c) => `${c.key} ${c.old} → ${c.new}`).join('；') || '无'}\n- 夜间流水线后段：${pipeText || '无'}\n`);
  core.audit('consolidate_apply', { preview_id: previewId, facts_added: result.facts_added.length, affinity_changes: result.affinity_changes.length, persona_changes: (result.persona_changes || []).length, pipeline: Object.keys(result.pipeline || {}) });
  return { preview_id: previewId, ...result };
}

// 轻巩固（第 6.3 节）：处理给定增量——抽取→门控→写入，落盘确认后返回；失败原文进隔离区不丢弃。
export function lightConsolidate(core, events, opts = {}) {
  const store = core.store;
  const now = opts.at ? toDate(opts.at) : core._now();
  const summary = { received: events.length, persisted: 0, held: 0, dropped: 0, secret_blocked: 0, quarantined: 0, facts_added: [], affinity_changes: [] };
  const writtenIds = [];
  for (const ev of events) {
    try {
      const r = core.writeEvent({ ...ev, at: ev.at || ev.event_at || now });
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
  if (p.fact_drafts.length) for (const d of p.fact_drafts) L.push(`- ${d.subject}｜${d.predicate}｜${d.object}${d.inferred ? '（推断，已标注）' : ''}（来源：${(d.sources || []).join('、')}）${d.conflict_with ? `；将关闭旧事实 ${d.conflict_with}` : ''}`);
  else L.push('- （无）');
  L.push('');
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

export { round3 };
