// 状态层（本轮新增）：心情（快变量）+ 世界观（信念层）+ 环境影响总账聚合。
// 时间尺度分工：人格是气候（年）、感情是对人的态度存量（周月）、心情是天气（此刻，小时级）。
// 世界观存"看法"而非"事实"：事实在语义层，信念带置信度与证据，可被证据慢慢修订；
// 核心信念与人格锁定区共享引用，世界观通道无权修改（第 0 章与人格锁定区同级纪律）。
import { statSync } from 'node:fs';
import { clamp, round3, iso, toDate } from './util.js';
import { circadianBaseline } from './brainborrow.js';
import { loadPersonality } from './persona.js';
import { classifyText, redactControlled, SECRET, CONTROLLED } from './scanner.js';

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
  // circadian 基线漂移（2026-12-19 借鉴片）：回归目标按当前时刻昼夜相位小幅
  // 偏移；关开关时 circadianBaseline 原样返回，旧口径逐字不变。
  const base = circadianBaseline(mood.baseline, toDate(now), cfg);
  return {
    valence: base.valence + (mood.valence - base.valence) * f,
    energy: base.energy + (mood.energy - base.energy) * f,
  };
}

// 心情象限的效价线（情绪小补丁，2026-11-12；诊断 MOOD-GATE-CHECK-20261112
// 题一 (b).1）：与器官侧投影锚表单源同线——qq.ts moodProjectionOf 的读点
// 语义锚写死：投影 +25 ⇔ valence 0.5（自知行「心情不错」线）、−25 ⇔ −0.5
// （「心情有点低落」线）。旧线 ±0.1 远低于这两条线：2026-11-12 复机当刻
// valence 0.2018（投影 mood=10）被本函数标成「平静满足」写进自传，与同一
// 时刻的投影读数当面打架。改线后标签与投影恒同向：够不上「心情不错」的
// 效价就不许自称「平静满足」。代价如实记：0.5 的正线她很少够得着（8 天里
// 效价峰值 0.52），多数时候标签会是「平稳」——这正是旧标签系统性偏乐观的
// 反面，不是新毛病。改这两条线必须同步 moodProjectionOf 的锚表，反之亦然。
// 精力高低线 0.5 维持中点切分：mood.energy 没有第二处读点锚，不另立线。
export const MOOD_QUADRANT_VALENCE_POS = 0.5;
export const MOOD_QUADRANT_VALENCE_NEG = -0.5;
export const MOOD_QUADRANT_ENERGY_HIGH = 0.5;

export function quadrantOf(m) {
  const pos = m.valence >= MOOD_QUADRANT_VALENCE_POS, neg = m.valence <= MOOD_QUADRANT_VALENCE_NEG, high = m.energy >= MOOD_QUADRANT_ENERGY_HIGH;
  if (pos && high) return '明朗活跃';
  if (pos && !high) return '平静满足';
  if (neg && high) return '焦躁紧绷';
  if (neg && !high) return '低落疲惫';
  return '平稳';
}

// 读当前心情（先结算时间回归；回归幅度明显时落一条 decay 流水，供面板画曲线）
// 批4 / A1：整段锁内串行——两进程同时结算不会互相回滚心情值；
// applyAffectToMood / moodSignal 同样套外层锁（可重入，内层自动 no-op）。
// A30（审计）：衰减是 (盘面值, updated_at, 配置) 的纯函数，指数回归无记忆
// ——任何进程任何时刻从同一锚点复算都得同一个当前值，读路径没有义务每次
// 把结算结果写回。旧实现「读即写」让纯读产生写盘 + moodLog 流水、多进程
// 放大写面；现改为节流合并写：值照常纯计算返回，落盘只在变化显著（任一
// 维 ≥0.05）或 mood 文件已满 10 分钟无人写过时顺手做一次（以文件 mtime
// 为锚，跨进程同一口径）。事件/信号类写入走 persistMood 不经此节流，
// 逐笔必落、数值口径逐字不变。
const DECAY_PERSIST_MIN_MS = 10 * 60 * 1000;
export function getMood(core, opts = {}) {
  return core.store.withLock(() => getMoodLocked(core, opts));
}

function getMoodLocked(core, opts = {}) {
  const store = core.store, cfg = core.cfg;
  const now = opts.at ? toDate(opts.at) : core._now();
  const mood = loadMoodRaw(store, cfg, now);
  const stability = loadPersonality(store, now).traits.current.stability ?? 0.7;
  const d = decayedValues(mood, cfg, stability, now);
  const changed = Math.abs(d.valence - mood.valence) > 0.005 || Math.abs(d.energy - mood.energy) > 0.005;
  const out = { ...mood, valence: round4(clamp(d.valence, -1, 1)), energy: round4(clamp(d.energy, 0, 1)), updated_at: iso(now) };
  if (changed) {
    const big = Math.abs(d.valence - mood.valence) >= 0.05 || Math.abs(d.energy - mood.energy) >= 0.05;
    let stale = true; // 文件状态读不到时按可写处理（回退旧行为，不丢结算）
    try { stale = now.getTime() - statSync(store.paths.mood).mtimeMs >= DECAY_PERSIST_MIN_MS; } catch { /* 同上 */ }
    if (big || stale) {
      store.writeJsonFile(store.paths.mood, out);
      store.appendJsonlFile(store.paths.moodLog, { at: iso(now), kind: 'decay', valence: out.valence, energy: out.energy, source: 'half_life_regression' });
    }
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
  return core.store.withLock(() => applyAffectToMoodLocked(core, affect, opts));
}

function applyAffectToMoodLocked(core, affect, opts = {}) {
  const cfg = core.cfg;
  const now = opts.at ? toDate(opts.at) : core._now();
  const cur = getMoodLocked(core, { at: now });
  const inten = clamp(typeof affect.intensity === 'number' ? affect.intensity : 0.5, 0, 1);
  // 精力侧等效强度（情绪小补丁，2026-11-12）：通道 affect 自带
  // energyIntensity 时按它算精力增量——它与效价侧 intensity 已在标定层
  // （core/src/affect.js）脱钩，疲惫/困意钝化只压效价、不再反向放大精力
  // 扣减（旧耦合是「越聊越没电」的死亡螺旋，定案见 affect.js 精力口径节）。
  // 没有 energyIntensity 的 affect（工具面自报等旧形态）回退旧公式
  // （e≡i），行为与本片之前逐字一致。
  const eInten = clamp(typeof affect.energyIntensity === 'number' ? affect.energyIntensity : inten, 0, 1);
  const gain = cfg.mood.event_gain;
  const mood = { ...cur, updated_at: iso(now),
    valence: round4(clamp(cur.valence + affect.valence * inten * gain, -1, 1)),
    energy: round4(clamp(cur.energy + (eInten - 0.45) * gain * 0.6, 0, 1)) };
  delete mood.quadrant; delete mood.stability_used;
  const evalFieldsE = opts.eval && typeof opts.eval === 'object'
    ? { eval_kind: opts.eval.eval_kind || null, eval_source_id: opts.eval.eval_source_id || null,
        pe: typeof opts.eval.pe === 'number' ? opts.eval.pe : null, person: opts.eval.person || null }
    : {};
  return persistMood(core, mood, { at: iso(now), kind: 'event', valence: mood.valence, energy: mood.energy,
    source: opts.source || 'event', event_id: opts.event_id || null, affect: { valence: affect.valence, intensity: inten, energy_intensity: eInten }, ...evalFieldsE });
}

// 手动/外部信号：直接给效价与精力的增量（面板、宿主、器官用）
export function moodSignal(core, input = {}) {
  return core.store.withLock(() => moodSignalLocked(core, input));
}

function moodSignalLocked(core, input = {}) {
  const now = input.at ? toDate(input.at) : core._now();
  const cur = getMoodLocked(core, { at: now });
  const mood = { ...cur, updated_at: iso(now),
    valence: round4(clamp(cur.valence + (Number(input.d_valence) || 0), -1, 1)),
    energy: round4(clamp(cur.energy + (Number(input.d_energy) || 0), 0, 1)) };
  delete mood.quadrant; delete mood.stability_used;
  // eval 字段（N7 片 1 · §4.7）：评价层落账标记——eval_kind/eval_source_id/pe/
  // person 只在调用方显式传 input.eval 时出现，旧流水形状逐字不变。
  const evalFields = input.eval && typeof input.eval === 'object'
    ? { eval_kind: input.eval.eval_kind || null, eval_source_id: input.eval.eval_source_id || null,
        pe: typeof input.eval.pe === 'number' ? input.eval.pe : null, person: input.eval.person || null }
    : {};
  const out = persistMood(core, mood, { at: iso(now), kind: 'signal', valence: mood.valence, energy: mood.energy, source: input.source || 'manual', note: input.note || null,
    d_valence: round4(Number(input.d_valence) || 0), d_energy: round4(Number(input.d_energy) || 0), ...evalFields });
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
  return store.withLock(() => {
    const mood = loadMoodRaw(store, core.cfg, core._now());
    mood.bias_count = (mood.bias_count || 0) + 1;
    store.writeJsonFile(store.paths.mood, mood);
    return mood.bias_count;
  });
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

// 批4 / A1：信念整表（读-改-整表重写）在锁内串行；belief_id 改走计数器——旧式
// 「条数+1_命题哈希%997」在两进程同读同一条数时可撞号，新计数器以现存条数播种
// （旧规则下序号恰等于条数，无缝续号），哈希后缀保留只作可读性点缀、不再担唯一性。
export function addBelief(core, input = {}) {
  return core.store.withLock(() => addBeliefLocked(core, input));
}

function addBeliefLocked(core, input = {}) {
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
  // 批6 / A3：写入前秘密扫描（第 0 章）——命题/主题/证据同扫；绝密整条拒绝、只记
  // 指针；受控逐字段脱敏落盘、原文进 vault（键 = belief_id）。本函数已在锁内
  // （addBelief 外层 withLock），_secretBlock 的计数/落盘走锁内原语，不引入新 RMW。
  const keepLast = core.cfg.guardian.controlled_mask_keep_last;
  const evidenceIn = (input.evidence || []).map(String);
  const cls = classifyText([proposition, topic, ...evidenceIn].join('\n'), keepLast);
  if (cls.level === SECRET) return core._secretBlock(cls.secrets.map((s) => s.category), 'addBelief');
  const redF = (v) => cls.level === CONTROLLED ? redactControlled(v, keepLast).text : v;
  const storedProposition = redF(proposition);
  const storedTopic = redF(topic);
  const storedEvidence = [...new Set(evidenceIn.map((e) => redF(e)))];
  const beliefs = listBeliefs(store);
  const stance = ['for', 'against', 'neutral'].includes(input.stance) ? input.stance : 'neutral';
  // 候选纪律：非主人来源一律先进 candidate，哪怕调用方声称 active
  let status = 'candidate';
  if (sourceType === 'owner' || sourceType === 'manual') status = input.status === 'active' ? 'active' : 'candidate';
  const beliefSeq = store.nextSeq('belief_seq', beliefs.length);
  const belief = {
    belief_id: `bel_${String(beliefSeq).padStart(4, '0')}_${Math.abs([...storedProposition].reduce((a, c) => a + c.charCodeAt(0), 0) % 997)}`,
    proposition: storedProposition, topic: storedTopic, stance,
    confidence: clamp(typeof input.confidence === 'number' ? input.confidence : 0.5, 0, 1),
    evidence: storedEvidence,
    status, source_type: sourceType, core: isCore,
    created_at: iso(now), updated_at: iso(now),
  };
  beliefs.push(belief);
  // 张力检测：同主题、立场相反、未退役 → 双方标 tension（核心信念不参与被标）
  let tensionWith = [];
  if (stance !== 'neutral') {
    for (const b of beliefs) {
      if (b.belief_id === belief.belief_id || b.core || b.status === 'retired') continue;
      if (b.topic === storedTopic && b.stance !== 'neutral' && b.stance !== stance) {
        tensionWith.push(b.belief_id);
        if (b.status !== 'tension') { b.status = 'tension'; b.updated_at = iso(now); }
      }
    }
    if (tensionWith.length && !belief.core) belief.status = 'tension';
  }
  saveBeliefs(store, beliefs);
  if (cls.level === CONTROLLED) {
    store.vaultPut(belief.belief_id, { belief_id: belief.belief_id, proposition_original: proposition,
      topic_original: topic, evidence_original: evidenceIn });
  }
  store.appendInfluence({ at: iso(now), layer: 'worldview', source_type: sourceType,
    source_ref: storedTopic, count: 1, note: `信念候选/新增：${storedTopic}` });
  core.audit('belief_add', { belief_id: belief.belief_id, topic: storedTopic, status: belief.status, source_type: sourceType, tension_with: tensionWith.length });
  return { status: 'added', belief, tension_with: tensionWith };
}

export function setBeliefStatus(core, beliefId, status, opts = {}) {
  const store = core.store;
  // 批4 / A1：整表读-改-写收口到锁内（updateJsonlFile）。
  return store.updateJsonlFile(store.paths.beliefs, (beliefs) => {
    const b = beliefs.find((x) => x.belief_id === beliefId);
    if (!b) return { error: `信念不存在：${beliefId}` };
    if (b.core) return { error: '核心信念与人格锁定区共享引用，世界观通道不可改判；请直接编辑 personality.json 的 locked 段' };
    if (!['candidate', 'active', 'tension', 'retired'].includes(status)) return { error: `非法状态：${status}` };
    b.status = status;
    b.updated_at = iso(core._now());
    if (opts.confidence != null) b.confidence = clamp(Number(opts.confidence) || b.confidence, 0, 1);
    if (opts.evidence) b.evidence = [...new Set([...(b.evidence || []), ...opts.evidence.map(String)])];
    core.audit('belief_status', { belief_id: beliefId, status });
    return { ok: true, belief: b };
  });
}

// 世界观结算（夜间流水线一步）：达标且无张力的候选 → active（auto_promote 开时）；张力只报告不裁决。
// 批4 / A1：整表读-改-写在锁内串行。
export function settleWorldview(core, opts = {}) {
  return core.store.withLock(() => settleWorldviewLocked(core, opts));
}

function settleWorldviewLocked(core, opts = {}) {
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
