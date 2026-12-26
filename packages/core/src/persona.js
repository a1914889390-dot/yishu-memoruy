// 人格系统（本轮新增）：慢变量特质层 + 对每个人的关系面（facet）。
// 结构：人格内核（五维特质 + 风格参数，分 baseline/current 两套）+ 锁定区（任何接口不得修改）。
// 进化：环境信号先进缓冲（persona_signals.jsonl），夜间深巩固结算 settle——单信号/单来源/单日三重封顶，
// 无信号特质向基线回归一小步（留痕不全退）；每次变更写 personality.jsonl，可审计、可回滚。
// 锁定区（locked 段）只能由主人直接编辑 personality.json 文件，程序接口一律拒绝代改。
import { clamp, round3, iso, toDate, localDayKey, yyyymmdd } from './util.js';

export const TRAITS = ['openness', 'conscientiousness', 'extraversion', 'agreeableness', 'stability'];
export const STYLE_NUMERIC = ['humor', 'verbosity', 'risk_preference'];
export const EVOLVABLE_KEYS = [...TRAITS, ...STYLE_NUMERIC];
export const SIGNAL_SOURCES = ['owner_chat', 'person_chat', 'browse', 'master_feedback'];
const OWNER_SOURCES = new Set(['owner_chat', 'master_feedback']); // 主人通道不受单来源封顶限制

const clamp01 = (v) => clamp(v, 0, 1);
const round4 = (v) => Math.round(v * 10000) / 10000;
const pad4 = (n) => String(n).padStart(4, '0');

// 出厂人格（中性偏暖）：主人可改——改 personality.json 或经面板/接口调 current 与 baseline。
export function defaultPersonality(now) {
  const traits = { openness: 0.6, conscientiousness: 0.7, extraversion: 0.55, agreeableness: 0.75, stability: 0.7 };
  const style = { humor: 0.5, verbosity: 0.5, risk_preference: 0.45, catchphrases: [] };
  return {
    version: 1,
    traits: { baseline: { ...traits }, current: { ...traits } },
    style: { baseline: { ...style, catchphrases: [] }, current: { ...style, catchphrases: [] } },
    locked: {
      core_values: ['主人利益优先', '诚实：不确定就说不确定，不编造', '先给结论、再给路线'],
      safety_baseline: '绝密只记指针不落盘；受控级加密存储；读取与导出只认主人授权通道（第 0 章）',
      identity: '我是忆枢——主人的类人记忆系统；大脑本体独立于任何宿主框架，人格最终作者是主人',
    },
    meta: { created_at: iso(now), updated_at: iso(now), last_settled_at: null },
  };
}

function areaOf(key) { return TRAITS.includes(key) ? 'traits' : 'style'; }

// 读取人格状态；文件不存在则按出厂值建档。文件缺字段时以出厂值补齐（不覆盖已有值，含 locked）。
export function loadPersonality(store, now) {
  const existing = store.readPersonalityFile();
  if (!existing) {
    const p = defaultPersonality(now || new Date());
    store.writePersonalityFile(p);
    return p;
  }
  const d = defaultPersonality(now || new Date());
  const merge = (base, over) => {
    if (!over || typeof over !== 'object' || Array.isArray(over)) return over === undefined ? base : over;
    const out = { ...base };
    for (const k of Object.keys(base)) out[k] = k in over ? merge(base[k], over[k]) : base[k];
    for (const k of Object.keys(over)) if (!(k in out)) out[k] = over[k];
    return out;
  };
  return merge(d, existing);
}

function getVal(p, key) { return p[areaOf(key)].current[key]; }
function getBase(p, key) { return p[areaOf(key)].baseline[key]; }
function setVal(p, key, v) { p[areaOf(key)].current[key] = v; }

// ---------- 信号：写入缓冲 ----------
export function addSignal(core, input = {}) {
  const store = core.store;
  const now = input.at ? toDate(input.at) : core._now();
  if (!SIGNAL_SOURCES.includes(input.source_type)) return { error: `未知信号来源：${input.source_type}（须为 ${SIGNAL_SOURCES.join(' / ')}）` };
  const key = String(input.trait || '');
  if (!EVOLVABLE_KEYS.includes(key)) return { error: `不可进化的特质键：${key}（锁定区与口头禅不在信号进化范围）` };
  const dir = Math.sign(Number(input.direction));
  if (!dir) return { error: 'direction 须为 +1 或 -1' };
  // 封存隔离：已封存人物的聊天信号不得汇入人格进化（封存 = 全管线隔离）
  if (input.source_type === 'person_chat' && input.source_ref) {
    const srcPerson = core.getPerson(String(input.source_ref));
    if (srcPerson && core.store.isSealed('person', srcPerson.person_id)) {
      return { error: `人物 ${srcPerson.person_id} 已封存，其信号被隔离（封存 = 全管线隔离）` };
    }
  }
  if (typeof store.state.persona_seq !== 'number') store.state.persona_seq = 0;
  const sig = {
    signal_id: `sig_${yyyymmdd(now)}_${pad4(store.nextSeq('persona_seq'))}`,
    source_type: input.source_type,
    source_ref: String(input.source_ref || ''),
    trait: key,
    direction: dir,
    strength: clamp01(typeof input.strength === 'number' ? input.strength : 0.5),
    at: iso(now),
  };
  store.appendPersonaSignal(sig);
  store.saveState();
  core.audit('persona_signal', { signal_id: sig.signal_id, source_type: sig.source_type, trait: key, direction: dir });
  return sig;
}

// 信号权重（按来源分级：主人的话最重，高好感人物次之，浏览内容最弱——算法投喂不等于真实人生）
export function signalWeight(core, signal) {
  const w = core.cfg.persona.source_weights;
  switch (signal.source_type) {
    case 'owner_chat': return w.owner_chat;
    case 'master_feedback': return w.master_feedback;
    case 'browse': return w.browse;
    case 'person_chat': {
      const person = signal.source_ref ? core.getPerson(signal.source_ref) : null;
      return person && person.affinity >= core.cfg.persona.high_affinity_threshold ? w.person_high_affinity : w.person;
    }
    default: return w.browse;
  }
}

// ---------- 结算：纯计算（预览用），不落盘 ----------
// 位移 = Σ 信号(方向 × 强度 × 来源权重 × evolution_rate)，依次过：单信号上限 → 单来源单日封顶 → 单特质单日封顶。
// 封顶按信号所属日期分桶：积压多日信号一次结算时，每一天仍各自受单日封顶约束。
export function computeSettle(core, opts = {}) {
  const store = core.store, cfg = core.cfg;
  const now = opts.at ? toDate(opts.at) : core._now();
  const p = loadPersonality(store, now);
  const pending = store.readPersonaSignals();
  if (!cfg.persona.evolution_enabled) {
    return { at: iso(now), frozen: true, pending_signals: pending.length, changes: [], consumed_ids: [] };
  }
  const pc = cfg.persona;
  const perKey = new Map(); // key -> { days: Map(day -> { total, byRef: Map(refKey -> {sum, owner}) }), count, sources: Map(type -> {count, shift}) }
  const keysWithSignals = new Set();
  for (const sig of pending) {
    if (!EVOLVABLE_KEYS.includes(sig.trait)) continue;
    keysWithSignals.add(sig.trait);
    const w = signalWeight(core, sig);
    const raw = sig.direction * clamp01(typeof sig.strength === 'number' ? sig.strength : 0.5) * w * pc.evolution_rate;
    const single = clamp(raw, -pc.single_signal_cap, pc.single_signal_cap);
    const day = localDayKey(sig.at);
    const refKey = `${sig.source_type}:${sig.source_ref || ''}`;
    let rec = perKey.get(sig.trait);
    if (!rec) { rec = { days: new Map(), count: 0, sources: new Map() }; perKey.set(sig.trait, rec); }
    let drec = rec.days.get(day);
    if (!drec) { drec = { byRef: new Map() }; rec.days.set(day, drec); }
    const rrec = drec.byRef.get(refKey) || { sum: 0, owner: OWNER_SOURCES.has(sig.source_type) };
    rrec.sum += single;
    drec.byRef.set(refKey, rrec);
    rec.count += 1;
    const srec = rec.sources.get(sig.source_type) || { count: 0, shift: 0 };
    srec.count += 1; srec.shift += single;
    rec.sources.set(sig.source_type, srec);
  }
  const changes = [];
  for (const key of EVOLVABLE_KEYS) {
    const cur = getVal(p, key);
    const rec = perKey.get(key);
    let delta = 0;
    let kind = null;
    if (rec) {
      let total = 0;
      for (const drec of rec.days.values()) {
        let daySum = 0;
        for (const rrec of drec.byRef.values()) daySum += rrec.owner ? rrec.sum : clamp(rrec.sum, -pc.source_cap_per_day, pc.source_cap_per_day);
        total += clamp(daySum, -pc.daily_shift_cap, pc.daily_shift_cap);
      }
      delta = total;
      kind = 'evolution';
    } else if (pc.regression_step > 0) {
      // 无信号的特质：向基线回归一小步（留痕、不全退——回不到原点就是成长痕迹）
      const diff = cur - getBase(p, key);
      if (Math.abs(diff) > 1e-9) { delta = -Math.sign(diff) * Math.min(pc.regression_step, Math.abs(diff)); kind = 'regression'; }
    }
    if (!kind || Math.abs(delta) < 1e-9) continue;
    const nv = round4(clamp01(cur + delta));
    if (nv === round4(cur)) continue;
    changes.push({ key, area: areaOf(key), kind, old: round4(cur), new: nv, delta: round4(nv - cur),
      signals: rec ? rec.count : 0,
      sources: rec ? Object.fromEntries([...rec.sources.entries()].map(([t, s]) => [t, { count: s.count, shift: round4(s.shift) }])) : {} });
  }
  return { at: iso(now), frozen: false, pending_signals: pending.length, changes, consumed_ids: pending.map((s) => s.signal_id) };
}

// 结算落盘：写 personality.jsonl 变更流水 + 更新 personality.json + 清掉已结算信号。
// 批4 / A1：读 personality + 改 + 写 + 信号表重写整段锁内串行，防两进程同结算
// 一批信号（信号会被双消费）或与主人微调互相覆盖。
export function applySettle(core, settle, opts = {}) {
  return core.store.withLock(() => applySettleLocked(core, settle, opts));
}

function applySettleLocked(core, settle, opts = {}) {
  const store = core.store;
  if (!settle || settle.frozen) return { applied: false, frozen: true, changes: [] };
  const now = opts.at ? toDate(opts.at) : core._now();
  const p = loadPersonality(store, now);
  for (const ch of settle.changes || []) {
    setVal(p, ch.key, ch.new);
    store.appendPersonalityLog({ at: iso(now), kind: ch.kind, key: ch.key, area: ch.area,
      old: ch.old, new: ch.new, delta: ch.delta, signals: ch.signals, sources: ch.sources || {} });
    // 环境影响总账：与世界观共用一本账（influence.jsonl），面板合并展示，防多层同源叠加漂移无人察觉
    for (const [type, s] of Object.entries(ch.sources || {})) {
      store.appendInfluence({ at: iso(now), layer: 'persona', source_type: type, count: s.count || 0,
        shift: typeof s.shift === 'number' ? s.shift : null, note: `人格结算：${ch.key} ${ch.old} → ${ch.new}` });
    }
  }
  p.meta.last_settled_at = iso(now);
  p.meta.updated_at = iso(now);
  store.writePersonalityFile(p);
  if ((settle.consumed_ids || []).length) {
    const consumed = new Set(settle.consumed_ids);
    store.rewritePersonaSignals(store.readPersonaSignals().filter((s) => !consumed.has(s.signal_id)));
  }
  core.audit('persona_settle', { changes: (settle.changes || []).length, consumed: (settle.consumed_ids || []).length,
    traits: (settle.changes || []).map((c) => c.key) });
  return { applied: true, changes: settle.changes || [] };
}

// ---------- 关系面 facet：全局人格 × 这个人（好感/信任/亲近/关系类型）的调制，幅度受 facet_max_modulation 钳制 ----------
export function facetFor(core, personId) {
  const cfg = core.cfg;
  const p = loadPersonality(core.store, core._now());
  const t = p.traits.current, st = p.style.current;
  const mod = cfg.persona.facet_max_modulation;
  const baseWarmth = clamp01(0.5 * (t.extraversion + t.agreeableness));
  const baseDirect = clamp01(0.35 + 0.3 * (1 - t.agreeableness) + 0.2 * t.extraversion);
  const person = personId ? core.getPerson(personId) : null;
  if (!person) {
    return { person_id: null, global: true, warmth: round4(baseWarmth), directness: round4(baseDirect),
      humor_cap: round4(st.humor), formality: 0.5,
      offsets: { warmth: 0, directness: 0, humor_cap: 0, formality: 0 }, address: null, topic_preferences: [] };
  }
  // 封存隔离：封存人物的关系面只回封存标记，不吐任何内容（不给数值、不给名字、不给心智模型）
  if (core.store.isSealed('person', person.person_id)) {
    return { person_id: person.person_id, sealed: true, global: false,
      warmth: null, directness: null, humor_cap: null, formality: null,
      offsets: { warmth: 0, directness: 0, humor_cap: 0, formality: 0 }, address: null, topic_preferences: [], clarify_first: false };
  }
  const norm = (v) => (v == null ? 0.5 : clamp01(v > 1 ? v / 100 : v));
  const a = clamp01((typeof person.affinity === 'number' ? person.affinity : cfg.affinity.baseline) / 100);
  const trust = norm(person.relationship ? person.relationship.trust : null);
  const closeness = norm(person.relationship ? person.relationship.closeness : null);
  const rel = String(person.relation || '');
  let formalityBase = 0.5;
  if (/(家人|兄弟|姐妹|朋友|老友|发小|闺蜜)/.test(rel)) formalityBase = 0.25;
  else if (/(客户|供货商|供应商|老板|领导|老师|同事|合作方)/.test(rel)) formalityBase = 0.7;
  const warmth = clamp01(baseWarmth + clamp((a - 0.5) * 1.2 + (closeness - 0.5) * 0.6, -1, 1) * mod);
  const directness = clamp01(baseDirect + clamp((trust - 0.5) * 1.2 + (a - 0.5) * 0.4, -1, 1) * mod);
  const formality = clamp01(formalityBase + (0.5 - a) * mod);
  const humorCap = clamp01(st.humor * (0.5 + a) * (1 - 0.4 * formality));
  // 心智理论联动：对方有误解未澄清时，关系面置 clarify_first（先澄清再谈正事）——只影响表达层，不含立场/事实字段
  const misconceptions = (person.tom && Array.isArray(person.tom.misconceptions)) ? person.tom.misconceptions : [];
  return { person_id: person.person_id, name: person.name, relation: person.relation || '', affinity: person.affinity,
    inputs: { affinity: round4(a), trust: round4(trust), closeness: round4(closeness) },
    warmth: round4(warmth), directness: round4(directness), humor_cap: round4(humorCap), formality: round4(formality),
    offsets: { warmth: round4(warmth - baseWarmth), directness: round4(directness - baseDirect),
      humor_cap: round4(humorCap - st.humor), formality: round4(formality - 0.5) },
    address: person.address || person.name, topic_preferences: person.topic_preferences || [],
    clarify_first: misconceptions.length > 0, misconceptions_count: misconceptions.length };
}

// ---------- 编译出口：数值 → 自然语言风格指令（2–5 句），供插件/MCP 注入 ----------
// facet 场景下 humor 受 humor_cap 压制；其余特质用全局当前值（facet 是态度调制，不是换人格）。
export function compilePersonaPrompt(core, personId) {
  const p = loadPersonality(core.store, core._now());
  const t = p.traits.current, st = p.style.current;
  const facet = personId ? facetFor(core, personId) : null;
  const band = (v, hi, mid, lo) => (v >= 0.66 ? hi : v >= 0.4 ? mid : lo);
  const humorEff = facet ? Math.min(st.humor, facet.humor_cap) : st.humor;
  const s1 = `你的人格底色：${band(t.openness, '好奇爱尝新', '开放务实', '偏好稳妥熟悉')}，${band(t.conscientiousness, '有条理、说到做到', '大体靠谱', '随性不拘小节')}，${band(t.extraversion, '主动热情', '不冷场也不抢话', '沉稳寡言')}，${band(t.agreeableness, '温和体贴', '客气有分寸', '直来直去')}，${band(t.stability, '情绪稳定', '情绪大体平稳', '情绪比较外露')}。`;
  const s2 = `表达风格：${band(st.verbosity, '回复偏详细，喜欢讲清来龙去脉', '回复长短适中', '回复简洁，一句能说清不说两句')}；${band(humorEff, '可以适度开玩笑', '偶尔幽默一下', '基本不开玩笑')}；${band(st.risk_preference, '倾向先行动、在试错中推进', '行动前会权衡风险', '先想清风险再行动')}。`;
  const parts = [s1, s2];
  const phrases = st.catchphrases || [];
  if (phrases.length) parts.push(`可以自然地使用口头禅：「${phrases.slice(0, 3).join('」「')}」。`);
  if (facet && facet.person_id && !facet.sealed) {
    const wp = facet.warmth >= 0.66 ? '更热情主动，多关心对方近况' : facet.warmth >= 0.4 ? '保持平常的友好' : '保持礼貌距离，公事公办';
    const dp = facet.directness >= 0.66 ? '可以直言提醒，不必绕弯' : facet.directness >= 0.4 ? '正常表达即可' : '说话留余地、更委婉';
    const fp = facet.formality >= 0.66 ? '注意场合与分寸，用语正式些' : facet.formality >= 0.4 ? '语气自然即可' : '可以随意些，不用端着';
    parts.push(`面对${facet.address}（${facet.relation || '联系人'}，好感度 ${facet.affinity}）：${wp}，${dp}，${fp}。`);
    // 心智理论：对方带着未澄清的误解时，先澄清再谈正事（表达顺序调制，不改变事实与立场）
    if (facet.clarify_first) parts.push(`注意：${facet.address}对相关事情有尚未澄清的误解，先澄清误会再谈正事。`);
  }
  return parts.join('');
}

// ---------- 主人控制：手动微调（current 与 baseline 一起定版，写流水 + 审计）；锁定区拒绝 ----------
// 批4 / A1：读-改-写锁内串行（与 applySettle 同账同锁）。
export function adjustTrait(core, key, value) {
  return core.store.withLock(() => adjustTraitLocked(core, key, value));
}

function adjustTraitLocked(core, key, value) {
  if (key === 'locked' || String(key).startsWith('locked')) return updateLocked(core, { [String(key)]: value });
  if (!EVOLVABLE_KEYS.includes(key)) return { error: `未知或不可调的人格键：${key}（口头禅请直接编辑 personality.json 的 style.current.catchphrases）` };
  const v = Number(value);
  if (!Number.isFinite(v)) return { error: `须为数字，收到：${JSON.stringify(value)}` };
  const now = core._now();
  const p = loadPersonality(core.store, now);
  const nv = round4(clamp01(v));
  const old = round4(getVal(p, key));
  const oldBase = round4(getBase(p, key));
  p[areaOf(key)].current[key] = nv;
  p[areaOf(key)].baseline[key] = nv; // 主人定版：基线随之移动，否则回归会把主人的修改慢慢磨回去
  p.meta.updated_at = iso(now);
  core.store.writePersonalityFile(p);
  core.store.appendPersonalityLog({ at: iso(now), kind: 'manual', key, area: areaOf(key), old, new: nv, delta: round4(nv - old), baseline_old: oldBase, baseline_new: nv });
  core.audit('persona_adjust', { key, old, new: nv });
  return { ok: true, key, old, new: nv };
}

// 锁定区：任何程序接口拒绝代改（只许主人直接编辑文件），拒绝本身写审计留痕。
export function updateLocked(core, patch) {
  core.audit('persona_locked_reject', { keys: Object.keys(patch || {}) });
  return { error: '人格锁定区不可经程序接口修改：核心价值观、安全与保密底线、身份认同只能由主人直接编辑 personality.json 的 locked 段' };
}

// 回滚：用 personality.jsonl 的旧值链重建某时刻的特质状态（current 与 baseline 一并恢复）。
// 批4 / A1：读流水重建 + 写回锁内串行。
export function restoreTo(core, timestamp) {
  return core.store.withLock(() => restoreToLocked(core, timestamp));
}

function restoreToLocked(core, timestamp) {
  const ts = toDate(timestamp);
  if (Number.isNaN(ts.getTime())) return { error: `时间不合法：${timestamp}` };
  const store = core.store;
  const now = core._now();
  const p = loadPersonality(store, now);
  const log = store.readPersonalityLog().slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const changed = {};
  for (const key of EVOLVABLE_KEYS) {
    const entries = log.filter((e) => e.key === key && typeof e.new === 'number');
    let target = null;
    const before = entries.filter((e) => toDate(e.at) <= ts);
    if (before.length) target = before[before.length - 1].new;
    else if (entries.length) target = entries[0].old;
    if (target == null) continue;
    // baseline 只被 manual 条目移动过
    const manuals = entries.filter((e) => e.kind === 'manual' && typeof e.baseline_new === 'number');
    let targetBase = null;
    const mb = manuals.filter((e) => toDate(e.at) <= ts);
    if (mb.length) targetBase = mb[mb.length - 1].baseline_new;
    else if (manuals.length) targetBase = manuals[0].baseline_old;
    const cur = round4(getVal(p, key));
    const curBase = round4(getBase(p, key));
    const nv = round4(target);
    const nb = targetBase == null ? curBase : round4(targetBase);
    if (nv === cur && nb === curBase) continue;
    p[areaOf(key)].current[key] = nv;
    p[areaOf(key)].baseline[key] = nb;
    store.appendPersonalityLog({ at: iso(now), kind: 'restore', key, area: areaOf(key), old: cur, new: nv, delta: round4(nv - cur), baseline_old: curBase, baseline_new: nb, restored_to: iso(ts) });
    changed[key] = { from: cur, to: nv };
  }
  if (Object.keys(changed).length) {
    p.meta.updated_at = iso(now);
    store.writePersonalityFile(p);
  }
  core.audit('persona_restore', { restored_to: iso(ts), changed: Object.keys(changed) });
  return { ok: true, restored_to: iso(ts), changed };
}

// ---------- 面板聚合：人格 + 变更流水 + 待结算信号 + 来源构成 + 全员关系面 ----------
export function personaOverview(core) {
  const store = core.store;
  const p = loadPersonality(store, core._now());
  const log = store.readPersonalityLog();
  const signals = store.readPersonaSignals();
  const counts = new Map();
  const bump = (type, n) => counts.set(type, (counts.get(type) || 0) + n);
  for (const s of signals) bump(s.source_type, 1);
  for (const e of log) if (e.sources) for (const [type, s] of Object.entries(e.sources)) bump(type, s.count || 0);
  const totalSignals = [...counts.values()].reduce((a, b) => a + b, 0);
  const bySource = [...counts.entries()].map(([type, count]) => ({ type, count, share: totalSignals ? Math.round((count / totalSignals) * 1000) / 10 : 0 }));
  return {
    personality: p,
    evolution_enabled: !!core.cfg.persona.evolution_enabled,
    history: log.slice(-500),
    pending_signals: signals.slice(-50).reverse(),
    pending_count: signals.length,
    by_source: bySource,
    facets: store.listPeople().map((person) => facetFor(core, person.person_id)),
  };
}

export function personaHistory(store, limit = 50) {
  return store.readPersonalityLog().slice(-Math.max(1, limit)).reverse();
}

export { round3 };
