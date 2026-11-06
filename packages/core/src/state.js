// 状态层（本轮新增）：心情（快变量）+ 世界观（信念层）+ 环境影响总账聚合。
// 时间尺度分工：人格是气候（年）、感情是对人的态度存量（周月）、心情是天气（此刻，小时级）。
// 世界观存"看法"而非"事实"：事实在语义层，信念带置信度与证据，可被证据慢慢修订；
// 核心信念与人格锁定区共享引用，世界观通道无权修改（第 0 章与人格锁定区同级纪律）。
import { clamp, round3, iso, toDate } from './util.js';
import { loadPersonality } from './persona.js';

const round4 = (v) => Math.round(v * 10000) / 10000;

// ================= 心情 mood =================
// 状态：{valence(-1..1), energy(0..1), baseline:{valence,energy}, updated_at, bias_count}
function defaultMood(cfg, now) {
  return { valence: cfg.mood.baseline_valence, energy: cfg.mood.baseline_energy,
    baseline: { valence: cfg.mood.baseline_valence, energy: cfg.mood.baseline_energy },
    updated_at: iso(now), bias_count: 0 };
}

export function loadMoodRaw(store, cfg, now) {
  const m = store.readJsonFile(store.paths.mood, null);
  if (!m || typeof m.valence !== 'number') {
    const d = defaultMood(cfg, now);
    store.writeJsonFile(store.paths.mood, d);
    return d;
  }
  return m;
}

// 向基线回归：半衰期由 cfg.mood.half_life_hours 给定，实际速率乘以 (0.5 + stability)——
// 情绪稳定性高的人回得快（人格 → 心情的咬合点）。
function decayedValues(mood, cfg, stability, now) {
  const elapsedH = Math.max(0, (toDate(now) - toDate(mood.updated_at)) / 3600000);
  if (elapsedH <= 0) return { valence: mood.valence, energy: mood.energy };
  const hl = cfg.mood.half_life_hours / (0.5 + stability);
  const f = Math.pow(0.5, elapsedH / hl);
  return {
    valence: mood.baseline.valence + (mood.valence - mood.baseline.valence) * f,
    energy: mood.baseline.energy + (mood.energy - mood.baseline.energy) * f,
  };
}

export function quadrantOf(m) {
  const pos = m.valence >= 0.1, neg = m.valence <= -0.1, high = m.energy >= 0.5;
  if (pos && high) return '明朗活跃';
  if (pos && !high) return '平静满足';
  if (neg && high) return '焦躁紧绷';
  if (neg && !high) return '低落疲惫';
  return '平稳';
}

// 读当前心情（先结算时间回归；回归幅度明显时落一条 decay 流水，供面板画曲线）
export function getMood(core, opts = {}) {
  const store = core.store, cfg = core.cfg;
  const now = opts.at ? toDate(opts.at) : core._now();
  const mood = loadMoodRaw(store, cfg, now);
  const stability = loadPersonality(store, now).traits.current.stability ?? 0.7;
  const d = decayedValues(mood, cfg, stability, now);
  const changed = Math.abs(d.valence - mood.valence) > 0.005 || Math.abs(d.energy - mood.energy) > 0.005;
  const out = { ...mood, valence: round4(clamp(d.valence, -1, 1)), energy: round4(clamp(d.energy, 0, 1)), updated_at: iso(now) };
  if (changed) {
    store.writeJsonFile(store.paths.mood, out);
    store.appendJsonlFile(store.paths.moodLog, { at: iso(now), kind: 'decay', valence: out.valence, energy: out.energy, source: 'half_life_regression' });
  } else if (toDate(mood.updated_at).getTime() !== now.getTime() && opts.touch) {
    store.writeJsonFile(store.paths.mood, out);
  }
  return { ...out, quadrant: quadrantOf(out), stability_used: round3(stability) };
}

function persistMood(core, mood, logEntry) {
  core.store.writeJsonFile(core.store.paths.mood, mood);
  if (logEntry) core.store.appendJsonlFile(core.store.paths.moodLog, logEntry);
  return { ...mood, quadrant: quadrantOf(mood) };
}

// 事件 affect 自动汇入（core.writeEvent 的钩子）：效价×强度推效价，强度推精力。
export function applyAffectToMood(core, affect, opts = {}) {
  if (!affect || typeof affect.valence !== 'number') return null;
  const cfg = core.cfg;
  const now = opts.at ? toDate(opts.at) : core._now();
  const cur = getMood(core, { at: now });
  const inten = clamp(typeof affect.intensity === 'number' ? affect.intensity : 0.5, 0, 1);
  const gain = cfg.mood.event_gain;
  const mood = { ...cur, updated_at: iso(now),
    valence: round4(clamp(cur.valence + affect.valence * inten * gain, -1, 1)),
    energy: round4(clamp(cur.energy + (inten - 0.45) * gain * 0.6, 0, 1)) };
  delete mood.quadrant; delete mood.stability_used;
  return persistMood(core, mood, { at: iso(now), kind: 'event', valence: mood.valence, energy: mood.energy,
    source: opts.source || 'event', event_id: opts.event_id || null, affect: { valence: affect.valence, intensity: inten } });
}

// 手动/外部信号：直接给效价与精力的增量（面板、宿主、器官用）
export function moodSignal(core, input = {}) {
  const now = input.at ? toDate(input.at) : core._now();
  const cur = getMood(core, { at: now });
  const mood = { ...cur, updated_at: iso(now),
    valence: round4(clamp(cur.valence + (Number(input.d_valence) || 0), -1, 1)),
    energy: round4(clamp(cur.energy + (Number(input.d_energy) || 0), 0, 1)) };
  delete mood.quadrant; delete mood.stability_used;
  const out = persistMood(core, mood, { at: iso(now), kind: 'signal', valence: mood.valence, energy: mood.energy, source: input.source || 'manual', note: input.note || null });
  core.audit('mood_signal', { source: input.source || 'manual', valence: out.valence, energy: out.energy });
  return out;
}

const MOOD_LINES = {
  '明朗活跃': '当前心情明朗、精力充沛，可以更主动热情些。',
  '平静满足': '当前心情平静满足，语气放松自然即可。',
  '焦躁紧绷': '当前心情有些焦躁紧绷，回复先稳住、把事实讲清，少开玩笑。',
  '低落疲惫': '当前心情偏低落、精力不足，回复更简短温和些，先共情再给方案。',
  '平稳': '当前心情平稳，按平常语气即可。',
};
export function compileMoodLine(core) {
  const m = getMood(core);
  return `心情：${MOOD_LINES[m.quadrant] || MOOD_LINES['平稳']}`;
}

// 检索偏置被使用时计数（元认知可查"它被自己的心情影响过多少次"）
export function noteMoodBiasUsed(core) {
  const store = core.store;
  const mood = loadMoodRaw(store, core.cfg, core._now());
  mood.bias_count = (mood.bias_count || 0) + 1;
  store.writeJsonFile(store.paths.mood, mood);
  return mood.bias_count;
}

export function moodHistory(store, limit = 60) {
  return store.readJsonlFile(store.paths.moodLog).slice(-Math.max(1, limit));
}

// ================= 世界观 worldview =================
// 信念：{belief_id, proposition, topic, stance(for|against|neutral), confidence, evidence[],
//        status(candidate|active|tension|retired), source_type, core, created_at, updated_at}
// 纪律：学习/巩固提炼只能进 candidate；同主题反向立场自动标 tension（不覆盖，攒证据或主人裁决）；
// core 信念与人格 locked 共享引用——世界观通道拒绝修改，只能改 personality.json 的 locked 段。
export const CORE_TOPICS = ['core_values', 'safety_baseline', 'identity'];

export function listBeliefs(store) { return store.readJsonlFile(store.paths.beliefs); }

function saveBeliefs(store, beliefs) { store.rewriteJsonlFile(store.paths.beliefs, beliefs); }

export function addBelief(core, input = {}) {
  const store = core.store;
  const now = core._now();
  const proposition = String(input.proposition || '').trim();
  const topic = String(input.topic || '').trim();
  if (!proposition || !topic) return { error: 'proposition 与 topic 必填' };
  const sourceType = input.source_type || 'manual';
  const isCore = !!input.core || CORE_TOPICS.includes(topic);
  if (isCore && sourceType !== 'owner') {
    return { error: '核心信念与人格锁定区共享引用：世界观通道（学习/巩固）无权写入，只能由主人经 owner 通道或直接编辑 personality.json 的 locked 段' };
  }
  const beliefs = listBeliefs(store);
  const stance = ['for', 'against', 'neutral'].includes(input.stance) ? input.stance : 'neutral';
  // 候选纪律：非主人来源一律先进 candidate，哪怕调用方声称 active
  let status = 'candidate';
  if (sourceType === 'owner' || sourceType === 'manual') status = input.status === 'active' ? 'active' : 'candidate';
  const belief = {
    belief_id: `bel_${String(beliefs.length + 1).padStart(4, '0')}_${Math.abs([...proposition].reduce((a, c) => a + c.charCodeAt(0), 0) % 997)}`,
    proposition, topic, stance,
    confidence: clamp(typeof input.confidence === 'number' ? input.confidence : 0.5, 0, 1),
    evidence: [...new Set((input.evidence || []).map(String))],
    status, source_type: sourceType, core: isCore,
    created_at: iso(now), updated_at: iso(now),
  };
  beliefs.push(belief);
  // 张力检测：同主题、立场相反、未退役 → 双方标 tension（核心信念不参与被标）
  let tensionWith = [];
  if (stance !== 'neutral') {
    for (const b of beliefs) {
      if (b.belief_id === belief.belief_id || b.core || b.status === 'retired') continue;
      if (b.topic === topic && b.stance !== 'neutral' && b.stance !== stance) {
        tensionWith.push(b.belief_id);
        if (b.status !== 'tension') { b.status = 'tension'; b.updated_at = iso(now); }
      }
    }
    if (tensionWith.length && !belief.core) belief.status = 'tension';
  }
  saveBeliefs(store, beliefs);
  store.appendInfluence({ at: iso(now), layer: 'worldview', source_type: sourceType,
    source_ref: topic, count: 1, note: `信念候选/新增：${topic}` });
  core.audit('belief_add', { belief_id: belief.belief_id, topic, status: belief.status, source_type: sourceType, tension_with: tensionWith.length });
  return { status: 'added', belief, tension_with: tensionWith };
}

export function setBeliefStatus(core, beliefId, status, opts = {}) {
  const store = core.store;
  const beliefs = listBeliefs(store);
  const b = beliefs.find((x) => x.belief_id === beliefId);
  if (!b) return { error: `信念不存在：${beliefId}` };
  if (b.core) return { error: '核心信念与人格锁定区共享引用，世界观通道不可改判；请直接编辑 personality.json 的 locked 段' };
  if (!['candidate', 'active', 'tension', 'retired'].includes(status)) return { error: `非法状态：${status}` };
  b.status = status;
  b.updated_at = iso(core._now());
  if (opts.confidence != null) b.confidence = clamp(Number(opts.confidence) || b.confidence, 0, 1);
  if (opts.evidence) b.evidence = [...new Set([...(b.evidence || []), ...opts.evidence.map(String)])];
  saveBeliefs(store, beliefs);
  core.audit('belief_status', { belief_id: beliefId, status });
  return { ok: true, belief: b };
}

// 世界观结算（夜间流水线一步）：达标且无张力的候选 → active（auto_promote 开时）；张力只报告不裁决。
export function settleWorldview(core, opts = {}) {
  const store = core.store, cfg = core.cfg;
  const now = opts.at ? toDate(opts.at) : core._now();
  const beliefs = listBeliefs(store);
  const promoted = [], promotable = [];
  let tensions = 0;
  for (const b of beliefs) {
    if (b.status === 'tension') tensions++;
    if (b.status !== 'candidate' || b.core) continue;
    const evCount = new Set(b.evidence || []).size;
    if (evCount >= cfg.worldview.candidate_min_evidence) {
      if (cfg.worldview.auto_promote) {
        b.status = 'active'; b.updated_at = iso(now); promoted.push(b.belief_id);
      } else promotable.push(b.belief_id);
    }
  }
  if (promoted.length) saveBeliefs(store, beliefs);
  core.audit('worldview_settle', { promoted: promoted.length, promotable: promotable.length, tensions });
  return { promoted, promotable, tensions, candidates: beliefs.filter((b) => b.status === 'candidate').length };
}

// 立场摘要（注入用）：锁定区核心价值观为固定前提，其后是置信最高的 active 信念。
export function compileWorldviewSummary(core) {
  const p = loadPersonality(core.store, core._now());
  const parts = [];
  if (p.locked && Array.isArray(p.locked.core_values) && p.locked.core_values.length) {
    parts.push(`核心价值观（锁定）：${p.locked.core_values.join('；')}`);
  }
  const actives = listBeliefs(core.store)
    .filter((b) => b.status === 'active')
    .sort((a, b) => b.confidence - a.confidence).slice(0, 5);
  for (const b of actives) parts.push(`立场：${b.proposition}（置信 ${round3(b.confidence)}）`);
  return parts.join('；');
}

export function worldviewView(core) {
  const beliefs = listBeliefs(core.store).slice().reverse();
  const p = loadPersonality(core.store, core._now());
  return {
    beliefs,
    tensions: beliefs.filter((b) => b.status === 'tension').length,
    candidates: beliefs.filter((b) => b.status === 'candidate').length,
    actives: beliefs.filter((b) => b.status === 'active').length,
    locked_reference: p.locked, // 只读引用：与人格锁定区同一份，主人改文件即同步
    summary: compileWorldviewSummary(core),
  };
}

// ================= 环境影响总账（人格 + 世界观共用视图） =================
export function influenceView(store, limit = 100) {
  const all = store.readInfluence();
  const byLayer = {}, bySource = {};
  let total = 0;
  for (const e of all) {
    const n = e.count || 1;
    total += n;
    byLayer[e.layer] = (byLayer[e.layer] || 0) + n;
    const sk = `${e.layer}:${e.source_type}`;
    bySource[sk] = (bySource[sk] || 0) + n;
  }
  const top = Object.entries(bySource).sort((a, b) => b[1] - a[1])[0];
  return {
    total,
    by_layer: byLayer,
    by_source: bySource,
    top_source: top ? { key: top[0], count: top[1], share: total ? Math.round((top[1] / total) * 1000) / 10 : 0 } : null,
    items: all.slice(-Math.max(1, limit)).reverse(),
  };
}
