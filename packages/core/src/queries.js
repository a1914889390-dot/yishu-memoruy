// 只读查询层（管理面板与调试工具用）：列事件/事实、查审计/拦截/指针、程序记忆清单、总览统计。
// 纪律：返回的都是落盘形态——受控级在落盘时已脱敏，绝密根本不在库里，因此本层不存在"查出明文"的路径；
// 唯一解封入口是 core.revealControlled（主人通道，调用即审计）。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonl, toDate, localDayKey, daysBetween, strength, round3 } from './util.js';
import { factValidAt } from './retrieval.js';

function eventSeqOf(eventId) { const m = /_(\d+)$/.exec(eventId || ''); return m ? Number(m[1]) : 0; }
// 上下文 token 粗估：中英混排按 字符数/2 近似（仅供面板显示缓冲压力，不是精确计量）
export function estimateTokens(text) { return Math.ceil(String(text || '').length / 2); }

export function listEvents(store, opts = {}) {
  let events = store.readAllEvents().slice().sort((a, b) => toDate(b.event_at) - toDate(a.event_at) || toDate(b.recorded_at) - toDate(a.recorded_at));
  if (!opts.includeSealed) events = events.filter((e) => !store.isSealed('event', e.event_id)); // 封存隔离（封存清单走 social.listSealed 专用通道）
  if (opts.person) {
    const p = store.readPerson(opts.person);
    const name = p ? p.name : opts.person;
    events = events.filter((e) => (e.actors || []).includes(`person:${opts.person}`) || (name && String(e.summary || '').includes(name)));
  }
  if (opts.q) {
    const q = String(opts.q).toLowerCase();
    events = events.filter((e) => String(e.summary || '').toLowerCase().includes(q));
  }
  if (opts.level) events = events.filter((e) => e.level === opts.level);
  const total = events.length;
  const offset = Math.max(0, opts.offset || 0);
  const limit = Math.min(500, Math.max(1, opts.limit || 50));
  return { total, items: events.slice(offset, offset + limit) };
}

export function factStatus(fact, now) {
  if (fact.superseded_by) return 'superseded';
  if (fact.valid_to && toDate(fact.valid_to) < toDate(localDayKey(now))) return 'expired';
  return 'valid';
}

export function listFacts(store, cfg, opts = {}) {
  const now = opts.at ? toDate(opts.at) : new Date();
  let facts = store.readFacts().filter((f) => opts.includeSealed || !store.isSealed('fact', f.fact_id)).map((f) => {
    const age = Math.max(0, daysBetween(f.recorded_at || f.valid_from || now, now));
    const s = strength(age, f.stability_days || cfg.decay.stability_days.semantic);
    return { ...f, status: factStatus(f, now), valid_now: factValidAt(f, now), strength_now: round3(s) };
  });
  facts.sort((a, b) => String(b.recorded_at || '').localeCompare(String(a.recorded_at || '')));
  if (opts.status && opts.status !== 'all') facts = facts.filter((f) => f.status === opts.status);
  if (opts.q) {
    const q = String(opts.q).toLowerCase();
    facts = facts.filter((f) => `${f.subject} ${f.predicate} ${f.object}`.toLowerCase().includes(q));
  }
  return { total: facts.length, items: facts };
}

export function listAudit(store, opts = {}) {
  const all = readJsonl(store.paths.audit);
  const filtered = opts.action ? all.filter((e) => e.action === opts.action) : all;
  const limit = Math.min(500, Math.max(1, opts.limit || 100));
  return { total: filtered.length, items: filtered.slice(-limit).reverse() };
}

export function listSecretRefs(store) {
  const all = readJsonl(store.paths.secretsRef);
  return { total: all.length, items: all.slice().reverse() };
}

export function listProcedural(store) {
  const items = [];
  const walk = (dir, rel) => {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === '.gitkeep') continue;
      const p = join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(p, r);
      else {
        const st = statSync(p);
        const item = { file: r, size: st.size, updated_at: st.mtime.toISOString(), area: rel.startsWith('candidates') ? 'candidates' : 'rules' };
        if (e.name.endsWith('.md') && st.size <= 65536) item.content = readFileSync(p, 'utf8');
        items.push(item);
      }
    }
  };
  walk(store.paths.procedural, '');
  return { total: items.length, items };
}

export function episodicSizeBytes(store) {
  let total = 0;
  try {
    for (const f of readdirSync(store.paths.episodic)) if (f.endsWith('.jsonl')) total += statSync(join(store.paths.episodic, f)).size;
  } catch { /* 目录不存在按 0 */ }
  return total;
}

// 总览统计（面板首页）：四类计数、情节流体积、巩固状态、今日拦截、双触发缓冲估算、最近审计。
export function overview(store, cfg, opts = {}) {
  const now = opts.at ? toDate(opts.at) : new Date();
  const events = store.readAllEvents();
  const facts = store.readFacts();
  const people = store.listPeople();
  const procedural = listProcedural(store);
  const refs = readJsonl(store.paths.secretsRef);
  const today = localDayKey(now);
  const lastSeq = eventSeqOf(store.state.last_consolidated_event_id);
  const pending = events.filter((e) => eventSeqOf(e.event_id) > lastSeq);
  const bufferTokens = pending.reduce((s, e) => s + estimateTokens(e.summary) + estimateTokens(e.payload_text), 0);
  const audit = readJsonl(store.paths.audit);
  return {
    at: now.toISOString(),
    counts: {
      episodic_events: events.length,
      semantic_facts: facts.length,
      people: people.length,
      procedural_items: procedural.total,
      held_buffer: store.readBuffer().length,
    },
    episodic_bytes: episodicSizeBytes(store),
    state: { persisted: store.state.persisted || 0, held: store.state.held || 0, dropped: store.state.dropped || 0, blocked_total: store.state.blocked || 0 },
    consolidation: {
      last_at: store.state.last_consolidation_at || null,
      last_event_id: store.state.last_consolidated_event_id || null,
      mode: cfg.consolidation.mode,
      schedule: cfg.consolidation.schedule,
      trigger_mode: cfg.consolidation.trigger_mode,
    },
    blocked_today: refs.filter((r) => localDayKey(r.detected_at || now) === today).length,
    pressure: {
      threshold: cfg.consolidation.pressure_threshold,
      rearm_below: cfg.consolidation.pressure_rearm_below,
      unconsolidated_events: pending.length,
      buffer_tokens_est: bufferTokens,
      host_signal: false, // 宿主上下文占用信号未接线（见 README 已知限制）：此处只给缓冲估算，不伪造占用率
    },
    recent_audit: audit.slice(-8).reverse(),
  };
}

// 数据导出清单（面板导出端点用）：数据目录内全部文件（相对路径）；panel.token 由调用方排除，绝不外带。
export function exportFileList(store) {
  const out = [];
  const walk = (dir, rel) => {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(p, r);
      else out.push({ rel: r, path: p });
    }
  };
  walk(store.dir, '');
  return out;
}
