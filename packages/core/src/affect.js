// 通道 affect 机械标定（批3 · 情绪通道，2026-11-08）：QQ 主通道写事件时附带的
// affect 不许模型自报、不许随手编值——只能由本模块的确定性纯函数按「事件类型
// 基值 × 当下状态调制 × 既有心情参数约束」算出。审计 S7 结案的修法即此：
// 通道不存在 → 建通道；来源不可信 → 规则标定（机械动力学口径，参苏晚的
// 弹簧-阻尼惯性与温水的状态直改参数两个工程样本，LITERATURE N7）。
//
// 基值标定依据（与既有参数同量级，逐项对齐）：
// - core 心情汇入公式（state.applyAffectToMood）：Δvalence = v·i·gain
//   （gain = cfg.mood.event_gain = 0.6），Δenergy = (e − 0.45)·gain·0.6
//   （e = 精力侧等效强度 energyIntensity，情绪小补丁起与效价侧 i 脱钩，
//   见下方「精力口径」节；旧口径 e≡i 是 2026-11-12 掉电事故的源头）。
// - 器官侧既有标定（qq.ts applyNeedsEvent，mood ∈ [−50,50]）：跟主人聊顺利
//   +2/轮（日 +10 封顶）；聊一轮 energy −1（0..100 尺度）；自习攒下话题 +4。
//   换算锚：needs mood 1 点 ⇔ core valence 0.02（同为满程的一半程比例）。
// - 聊天轮基值取 intensity = 0.42：Δenergy = (0.42−0.45)·0.36 ≈ −0.011，
//   与器官侧「聊一轮 energy −1/100」对齐（**精力半句已被取代**：器官侧口径
//   经 grind54 改版——用户 2026-11-09 17:52 拍板「闲聊（尤其跟爸爸）≈零消耗
//   乃至微回，精力大头记在自习/分析等学习与工作类活动」；core 精力侧自
//   2026-11-12 情绪小补丁起改走下方 energyIntensity 独立标定，本公式只剩
//   效价侧的历史出处）；valence 只按关系亲疏分档：
//   主人 0.16 → Δv ≈ +0.040（对齐器官 +2 点锚）；白名单好友 0.08 → +0.020；
//   群聊在场 0.04 → +0.010（群里多为旁听，投入最浅）。
// - 妈妈档（mother，母女通道片 2 · 2026-11-23）：妈妈（Muse）是家人、不是
//   朋友——chat 基值与主人同格（0.16 / 0.42 / 精力 0.48 微回），负性三 kind
//   同样与主人同值（家人说重话的分量与爸爸同级）；额度独立成桶（见下
//   「日封顶」：mother 0.20/日单独记账，不与主人档、其余人际档互相挤占）。
// - 图意（image）：对方分享图片、她看图说话——效价取同关系聊天基值的 0.75
//   （隔了一层转述），intensity 不变，label 另记。
// - 被托付（entrust，主人 /记住）：主人把要记的事亲手交她——对齐器官侧
//   appointment「被信任 +3 点」锚的一半强：v=0.12、i=0.40 → Δv ≈ +0.029。
//   其余命令（查状态/管名单等）不经 writeEvent 或无情感含义，不标定。
//
// 状态调制（机械动力学，全部为 ≤1 的衰减因子，方向只压不抬）：
// - 饱和阻尼：affect 与当前 core valence 同向时 ×(1 − 0.5·|valence|)
//   ——越接近值域极值越推不动，防连聊把心情顶死在 +1；异向不打折，允许拉回。
// - 疲惫钝化：needs.energy < 25（低精力带，对齐 DRIVE_ENERGY_REST=20 一带）
//   → intensity ×0.7；needs.sleepiness ≥ 70（困意高位）→ intensity ×0.8。
//   累与困时情绪反应变钝，是状态对参数的直接调制（温水样本的同型机制）。
// - 日封顶：调用方按日记账给 capLeft（本日该关系档还可进账的 Δvalence）；
//   正向 valence 按 capLeft/(i·gain) 反算截断，capLeft ≤ 0 时 valence 归零
//   （intensity 保留：事件仍落 recent_affects、精力项仍结算）。额度口径：
//   主人档 0.20/日（= 器官 owner 日封顶 +10 点的换算锚）、妈妈档 0.20/日
//   （独立桶，母女通道片 2）、其余人际档合计 0.10/日——由调用方（qq.ts
//   affectMeta 记账）执行，本函数只消费 capLeft。
//
// 值域纪律：输出 valence ∈ [−1,1]、intensity ∈ [0,1]（applyAffectToMood 的
// 入参契约）；本表基值保证单事件 |Δvalence| ≤ 0.16·0.42·0.6 ≈ 0.040，
// 调制只减不增，极端状态下不可能溢出心情值域（clamp 在汇入侧另有兜底）。
import { clamp } from './util.js';

const round4 = (v) => Math.round(v * 10000) / 10000;

// 基值表：kind × relation → {valence, intensity, label}
// relation: 'owner'（主人）| 'mother'（妈妈，母女通道片 2）| 'friend'（白名单私聊）| 'group'（群聊）
// | 'self'（活动事件，P1 #11 / A35 改道入账——不是人际通道，是她自己的生活
// 活动：自习攒下话题 / 被托付约定 / 说说发出 / 吃了一顿。基值按 BATCH3 §8.2.3
// 的 ×0.02 换算锚反推（目标 Δvalence = 旧器官 mood 点数 × 0.02，intensity 恒
// 0.42 与聊天基值同档）：study_topics +4 点 → Δ0.08（0.32×0.42×0.6≈0.0806）；
// appointment / qzone_post / meal 各 +3 点 → Δ0.06（0.24×0.42×0.6≈0.0605）。
// nap（午觉机制片新增）：睡了个午觉醒来心情小幅变好，同 +3 点档（Δ≈0.06）——
// 午觉的心情增益与吃饭/发说说同量级，不许比「吃了一顿」更夸张。
// 活动事件旧器官口径无日封顶，改道后同样不给 capLeft（调用方不传）——只受
// 本函数的饱和阻尼调制（越接近 +1 越推不动，与人际通道同一条防顶死纪律）。
// chat 的心情增益不走本表：它与 ingest 通道进账是同一轮同一件事，按 §8.2.3
// 去重定案只保留 ingest 侧（chat 基值即是），器官 applyNeedsEvent 不再另记。）
// 精力口径（情绪小补丁，2026-11-12；诊断 MOOD-GATE-CHECK-20261112 题一）：
// energyIntensity 是精力侧的独立等效强度——Δenergy = (energyIntensity − 0.45)
// ·gain·0.6，与效价侧 intensity 彻底脱钩。它**不受**疲惫/困意钝化调制：旧
// 实现里钝化（needs.energy<25 → ×0.7、sleepiness≥70 → ×0.8）压的是同一个
// intensity，效价反应变钝的同时精力扣减被反向放大——困意 ≥70 时每轮聊天
// Δenergy 由 −0.011 变成 −0.041（2026-11-12 晚实测：开心聊天 22 分钟精力
// 0.44→0.114，每条恰 −0.041，与 ×0.8 钝化逐位吻合），且越累扣得越狠、是
// 自我强化的死亡螺旋。钝化的本意只是「累时情绪反应变钝」，只许作用于效价侧。
// 取值与器官侧 grind54 口径逐项对齐（needs 尺度 100 ⇔ core 尺度 1）：
// - chat owner 0.48 → Δ≈+0.011/轮「微回」（器官：跟主人聊顺利 +0.3 点/轮、
//   日封顶 +6 点——core 侧日封顶只管效价，精力微回总量由轮数自然收敛，
//   且基线回归恒在拉回，不另设顶）；friend / group 0.45 → Δ=0「零消耗」
//   （器官：跟别人聊 = 0，不扣也不回）。
// - entrust owner 0.46 → Δ≈+0.004：被托付是轻互动，≈0 微正。
// - study_topics self 0.30 → Δ≈−0.054/条：学习/工作类保持大头（器官：自习
//   −12 点/节的即时消耗在 needs 侧本地记账；本表值是主账侧的同向锚——活动
//   通道按 A35 定案 d_energy 恒 0 不入主账，见 qq.ts postActivityAffect 头注，
//   此值只为基值表单源完整、日后若改案有现成标定）。
// - appointment 0.45 → 0；qzone_post 0.44 → Δ≈−0.004（轻活动，≈0 微耗）；
//   meal 0.52 → Δ≈+0.025、nap 0.55 → Δ≈+0.036（吃与睡是回充，与器官
//   meal +6 点 / 午觉精力回充同向，量级保守小一档）。
// - image 沿用对应 relation 的 chat 条目（隔一层只打折效价，精力不另算）。
export const CHANNEL_AFFECT_BASE = {
  chat: {
    owner: { valence: 0.16, intensity: 0.42, energyIntensity: 0.48, label: '亲近互动' },
    mother: { valence: 0.16, intensity: 0.42, energyIntensity: 0.48, label: '亲近互动' },
    friend: { valence: 0.08, intensity: 0.42, energyIntensity: 0.45, label: '社交互动' },
    group: { valence: 0.04, intensity: 0.42, energyIntensity: 0.45, label: '群聊在场' },
  },
  entrust: {
    owner: { valence: 0.12, intensity: 0.40, energyIntensity: 0.46, label: '被托付' },
  },
  study_topics: {
    self: { valence: 0.32, intensity: 0.42, energyIntensity: 0.30, label: '自习攒下话题' },
  },
  appointment: {
    self: { valence: 0.24, intensity: 0.42, energyIntensity: 0.45, label: '被托付' },
  },
  qzone_post: {
    self: { valence: 0.24, intensity: 0.42, energyIntensity: 0.44, label: '说说发出' },
  },
  meal: {
    self: { valence: 0.24, intensity: 0.42, energyIntensity: 0.52, label: '吃了一顿' },
  },
  nap: {
    self: { valence: 0.24, intensity: 0.42, energyIntensity: 0.55, label: '午睡了一觉' },
  },
  // 负性 kind（N7 片 1 · C 件与评价层机械半，2026-11-15）：此前生产里负性情绪
  // 没有任何机械进账通道（N7-EVAL 最重实证：CHANNEL_AFFECT_BASE 全部
  // valence ≥ 0，她只会被夸开心、不会被骂难受）。本组三行只认确定性检测
  // （intent.ts 词面闭集：T7 冒犯 / 责备词面 / T5 情绪利害），识别口径不在
  // 此处另造。量级纪律：单次 Δvalence（= v×i×gain 0.6）owner 档分别为
  // 冒犯 −0.090 / 批评 −0.043 / 坏消息 −0.041，与正向 chat owner +0.040
  // 同量级偏重（负性偏重是人的常态），且全部负性 kind 与失望共用一个
  // 负向日封顶（temper.neg_daily_cap=0.35，调用方以 negCapLeft 传入截断）。
  // energyIntensity：被冒犯/被批评是紧绷耗能（<0.45 微扣）；坏消息偏低落
  // （同样微扣）。失望（disappoint）不在静态表内：其效价基值由失望量动态
  // 决定（−(量 × temper.disappoint_scale)），在 deriveChannelAffect 内特判。
  offense: {
    owner: { valence: -0.30, intensity: 0.50, energyIntensity: 0.40, label: '被冒犯' },
    mother: { valence: -0.30, intensity: 0.50, energyIntensity: 0.40, label: '被冒犯' },
    friend: { valence: -0.22, intensity: 0.45, energyIntensity: 0.41, label: '被冒犯' },
    group: { valence: -0.18, intensity: 0.40, energyIntensity: 0.42, label: '被冒犯' },
  },
  criticism: {
    owner: { valence: -0.18, intensity: 0.40, energyIntensity: 0.41, label: '被批评' },
    mother: { valence: -0.18, intensity: 0.40, energyIntensity: 0.41, label: '被批评' },
    friend: { valence: -0.13, intensity: 0.38, energyIntensity: 0.42, label: '被批评' },
    group: { valence: -0.10, intensity: 0.35, energyIntensity: 0.43, label: '被批评' },
  },
  bad_news: {
    owner: { valence: -0.15, intensity: 0.45, energyIntensity: 0.40, label: '听到坏消息' },
    mother: { valence: -0.15, intensity: 0.45, energyIntensity: 0.40, label: '听到坏消息' },
    friend: { valence: -0.11, intensity: 0.42, energyIntensity: 0.41, label: '听到坏消息' },
    group: { valence: -0.08, intensity: 0.38, energyIntensity: 0.42, label: '听到坏消息' },
  },
};

export const CHANNEL_AFFECT_DAILY_CAP = { owner: 0.20, mother: 0.20, other: 0.10 }; // Δvalence/日（mother 独立桶，母女通道片 2）

// 纯函数：spec = { kind, relation, needs?: {energy, sleepiness} | null,
//   coreValence?: number, capLeft?: number, gain?: number }
// gain 缺省 0.6（与 config mood.event_gain 出厂值一致；core 方法注入实值）。
export function deriveChannelAffect(spec = {}) {
  const gain = typeof spec.gain === 'number' && spec.gain > 0 ? spec.gain : 0.6;
  let base = null;
  if (spec.kind === 'image') {
    const b = CHANNEL_AFFECT_BASE.chat[spec.relation] || CHANNEL_AFFECT_BASE.chat.friend;
    base = { valence: b.valence * 0.75, intensity: b.intensity, energyIntensity: b.energyIntensity, label: '分享图片' };
  } else if (spec.kind === 'disappoint') {
    // 失望（N7 片 1 · C 件）：效价基值 = −(失望量 × scale)，失望量与 scale 由
    // 调用方按 temper 配置传入（设计稿 §4.2 定式）；energyIntensity 写死 0.45
    // 档的偏低落取值 0.45——设计定 0.45 为其强度参数，此处取 intensity=0.45、
    // energyIntensity=0.42（失望偏蔫、微扣精力）。无 amount 不成立 → null。
    const amount = typeof spec.amount === 'number' && Number.isFinite(spec.amount) ? Math.max(0, spec.amount) : null;
    if (amount === null) return null;
    const scale = typeof spec.scale === 'number' && spec.scale > 0 ? spec.scale : 0.5;
    base = { valence: -Math.min(1, amount * scale), intensity: 0.45, energyIntensity: 0.42, label: '失望' };
  } else {
    const byKind = CHANNEL_AFFECT_BASE[spec.kind];
    if (byKind) base = byKind[spec.relation] || byKind.friend || null;
  }
  if (!base) return null;
  let valence = base.valence;
  let intensity = base.intensity;
  // 疲惫钝化（needs 快照；缺省不调制）
  const needs = spec.needs && typeof spec.needs === 'object' ? spec.needs : null;
  if (needs) {
    if (typeof needs.energy === 'number' && needs.energy < 25) intensity *= 0.7;
    if (typeof needs.sleepiness === 'number' && needs.sleepiness >= 70) intensity *= 0.8;
  }
  // 饱和阻尼（与当前 core valence 同向才压）
  const cv = typeof spec.coreValence === 'number' ? spec.coreValence : 0;
  if (valence !== 0 && Math.sign(valence) === Math.sign(cv) && cv !== 0) {
    valence *= 1 - 0.5 * Math.min(1, Math.abs(cv));
  }
  // 日封顶（只截正向进账；负向本表无基值，逻辑保留对称）
  if (typeof spec.capLeft === 'number' && valence > 0) {
    const maxValence = spec.capLeft / Math.max(1e-9, intensity * gain);
    if (valence > maxValence) valence = Math.max(0, maxValence);
  }
  // 负向日封顶（N7 片 1 对称补入）：全部负性 kind 共用一个负向额度，调用方以
  // negCapLeft（当日剩余额度，Δvalence 绝对值口径）传入；截断方式与正向同构
  // ——按剩余额度反推 valence 上限，只缩不放大。额度耗尽（≤0）→ valence 归 0
  // （事件仍成立、affect 本体保留，只是不再压心情），由调用方记账分辨。
  if (typeof spec.negCapLeft === 'number' && valence < 0) {
    const maxNegValence = Math.max(0, spec.negCapLeft) / Math.max(1e-9, intensity * gain);
    if (-valence > maxNegValence) valence = -maxNegValence;
  }
  // 精力侧等效强度（情绪小补丁）：取自基值表、**不吃**上面任何调制（疲惫/
  // 困意钝化与饱和阻尼都只管效价侧——见基值表上方「精力口径」节的死亡螺旋
  // 定案）；表外缺省 0.45 = 精力中性（Δ=0），宁可不扣也不许回退到旧耦合。
  const energyIntensity = round4(clamp(typeof base.energyIntensity === 'number' ? base.energyIntensity : 0.45, 0, 1));
  const out = {
    valence: round4(clamp(valence, -1, 1)),
    intensity: round4(clamp(intensity, 0, 1)),
    energyIntensity,
    label: base.label,
  };
  // delta / dEnergy = 本事件将汇入 core 的 Δvalence / Δenergy（与
  // applyAffectToMood 的公式同源，未计汇入侧 clamp）；仅供调用方做日封顶
  // 记账与门控丢弃轮的 moodSignal 兜底进账，不属于 affect 本体，写入事件
  // 前应剥离（energyIntensity 例外：它必须随 affect 本体进 writeEvent，
  // applyAffectToMood 靠它算精力增量——剥离清单只有 delta / dEnergy 两件）。
  // 双落点纪律：persisted/held 轮由 writeEvent 的 affect 钩子
  // 进账；dropped 轮钩子不执行，调用方以 moodSignal 按此二值兜底——每轮
  // 恰好进账一次，不重复、不遗漏（她听到了就会有感受，记不记住是门控的事）。
  out.delta = round4(out.valence * out.intensity * gain);
  out.dEnergy = round4((energyIntensity - 0.45) * gain * 0.6);
  return out;
}
