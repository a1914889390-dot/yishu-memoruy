// 配置加载：默认值与设计方案附录 C/D 一致；config.yaml 覆盖默认值。
// 零依赖：内置一个只支持本项目所用子集的 YAML 解析器
// （缩进映射、标量、行内 {a: 1} / [a, b]、标量块列表、# 注释、引号字符串）。
// 解析纪律（P1 #10 / A15 + S5）：子集之外或形状含混的内容一律响亮抛错（带行号），
// 绝不静默跳过/丢弃——旧解析器会把块列表项与认不出的行悄悄扔掉，配置写错时
// 系统带着出厂参数跑、没人知道；现在宁可起不来，不许带错跑。
import { readFileSync, existsSync } from 'node:fs';

export const DEFAULTS = {
  gate: {
    // 出厂门控：仅无文件嵌入模式下生效；生产校准真值在 config.yaml（0.475/0.325
    // 与校准五维），文件模式下缺键即报错、不拿这里顶替（P1 #10 / A15）。
    write_threshold: 0.60,
    hold_threshold: 0.35,
    weights: { novelty: 0.25, emphasis: 0.25, recurrence: 0.20, affect: 0.15, task_relevance: 0.15 },
  },
  decay: {
    stability_days: { episodic: 14, episodic_consolidated: 45, semantic: 120, procedural: 180, social: 90 },
    archive_below_strength: 0.20,
  },
  consolidation: {
    schedule: '0 3 * * *',
    mode: 'preview',
    trigger_mode: 'dual',
    pressure_threshold: 0.90,
    pressure_rearm_below: 0.70,
    // P3 #14 / A23：压力代理的预算分母——未巩固缓冲估算 token 达到
    // budget × pressure_threshold 即触发压力轻巩固（宿主真占用信号仍未接线，
    // overview 的 host_signal 恒 false 诚实标注；代理量与 overview 同口径）。
    pressure_budget_tokens: 20000,
    // 夜间流水线后段步骤开关（顺序固定：人格结算 → 世界观结算 → 学习沉淀 → 梦境预演 → 叙事更新 → 联想）
    night_pipeline: { worldview: true, learning: true, dreams: true, narrative: true, ideation: true },
  },
  mood: {
    // 心情（快变量，小时级）：效价×精力双轴，向基线半衰期回归，回归速率受人格 stability 调制。
    half_life_hours: 12, // 心情半衰期（小时）：无新事件时向基线衰减一半所需时间
    baseline_valence: 0.15, // 心情基线效价（-1..1），默认微正
    baseline_energy: 0.55, // 心情基线精力（0..1）
    event_gain: 0.6, // 事件 affect 汇入心情的增益
    bias_strength: 0.05, // 检索心情偏置默认强度（只调排序、不过滤，结果带 biased 标记）
    // circadian 基线（2026-12-19 借 dafeiyu-astrbot dynamics 思路，MIT，只借机制）：
    // 回归目标随昼夜小幅漂移（午后微高、深夜微低），跨天软结算不硬重置。
    circadian: { enabled: true, amplitude_valence: 0.04, amplitude_energy: 0.03, peak_hour: 15 },
  },
  // 预测误差再巩固 + Hebbian 共召回 + 投递上限（2026-12-19 GitHub 借鉴片）：
  // 影子先行——shadow_enabled 只落 pred-err-shadow.jsonl 观测账，不改召回/
  // 强度/好感；enabled=true 才谈转正（本片不打开）。转正判据见施工报告。
  predErr: {
    shadow_enabled: true,
    enabled: false,
    threshold: 0.35, // PE=|当前心情−记忆情感标记| 超此线记 would_boost
    boost_scale: 0.15,
    boost_cap: 0.08,
    max_rows_per_recall: 3,
    hebbian_shadow_enabled: true,
    delivery_cap: 3, // 每轮投递上限影子口径（只记 would_trim，不真截）
  },
  // FSRS 到期复述（借 zenbrain review queue 思路，Apache-2.0）：留存强度落入
  // [due_low, due_high] 的事实进简报 due_review 影子段——她主动想起旧事的
  // 候选触发器；影子期渲染层不消费，只供观测到期量与命中质量。
  fsrsReview: { shadow_enabled: true, due_low: 0.20, due_high: 0.45, max_items: 3 },
  worldview: {
    candidate_min_evidence: 2, // 候选信念晋升 active 所需的最少证据条数（结算时判定）
    auto_promote: true, // 结算时是否自动晋升达标且无张力的候选（主人可随时改判）
  },
  social: {
    trust_loss_multiplier: 1.5, // 信任非对称：负向扣减倍率（信任跌得比涨得快）
    seal_freeze_affinity: true, // 人物封存时连带冻结其好感度（解封时恢复封存前的冻结状态）
  },
  drive: {
    loop_tension_per_day: 0.15, // 开放环路张力日增速（蔡格尼克效应：没做完的事越拖越惦记）
    intention_threshold: 0.6, // 驱动值达到此阈值生成意图
    daily_interrupt_cap: 5, // 每日打扰上限（ask/report 类意图的放行计数）
    quiet_hours: { start: 23, end: 8 }, // 安静时段兜底窗（本地时）：仅无器官进程（面板/MCP/CLI）用；QQ 器官所在进程以器官弹性作息为准（谓词注入，P1 #10 / A14）
    // 授权三级：direct=直接做 / report=做了报备 / ask=先问再做。对外发送类默认一律 ask。
    authz: { outbound: 'ask', self_organize: 'report', learn: 'report', internal: 'direct' },
  },
  learning: {
    daily_budget: 20, // 每日学习沉淀条数预算（记账口径，超额拒绝并提示）
    source_confidence: { owner: 1.0, authoritative: 0.8, community: 0.4 }, // 来源分级 → 初始置信
  },
  meta: {
    intuition_min_samples: 5, // 直觉准确率对外给出权重建议所需的最小校准样本数
    lesson_ttl_days: 90, // 教训账缺省保鲜期（P3 #14 / N11）：过期教训不再召回/注入，账面留痕
  },
  retrieval: { context_budget_ratio: 0.15, default_limit: 10,
    // 元记忆置信阈值（P1 #8a / N1）：档位公式在 retrieval.js，8c 校准只调此处不改公式
    confidence: { solid_min_evidence: 2, solid_min_strength: 0.5, verbatim_min_strength: 0.6, gap_jaccard: 0.3 } },
  affinity: {
    baseline: 50,
    initial: { important: 60, known: 50, new: 40 },
    event_cap: 8,
    daily_cap: 12,
    drift_per_week: 1,
  },
  // 好感更新律（N7 片 1 · B 件）：全系统唯一「按事件写好感」的律——Δ = α·P +
  // β·C − γ·V − δ·B，日净增量钳制 ±daily_cap，低好感保护带内负向减半。
  // 建成默认关：关闭时只落影子审计行（affinity.jsonl mode='law-shadow'、
  // delta_applied=0），数值一字不动；开启后巩固证据草案（deltaFromEvidence）
  // 同步停产（单一写者，见 consolidate.js 与清点清单 AFFINITY-WRITERS-INVENTORY）。
  affinityLaw: {
    enabled: false,
    alpha: 0.4, // P 顺利场次：每场次 +alpha×1 单位
    beta: 1.2, // C 承诺兑现：每件 +beta×单位（重大承诺 units=2 → ×2）
    gamma: 1.5, // V 失约：每件 −gamma×单位（部分兑现 units=0.5）
    delta: 1.0, // B 边界侵犯：每件 −delta×1 单位（信号闭集见 n7.js）
    daily_cap: 3, // 本律日净增量钳制（±，点/日）——与 affinity.daily_cap（证据路）分账
    floor_below: 15, // 低好感保护：现值 < 此线时负向增量减半（防把人一棍子打死）
    floor_factor: 0.5,
    partial_ratio: 0.5, // 部分兑现的 V 记账比例
  },
  // 遗忘律（N7 片 1 · A 件）：情节三通道（细节 D / 意义 S / 情绪残留 E）指数衰减，
  // 半衰期结构约束 H_D < H_S < H_E（细节先淡、意义长存、情绪残留最久）。
  // 建成默认影子：shadow_enabled=true 只落 forget-shadow.json 对账，不改记忆；
  // law_enabled=true 才把衰减值回写事件并接召回排序（R 混入权重 recall_weight），
  // 且只开可逆的「摘要降级」——删除的手仍只有 A24（forget.js），本律永不删除。
  forget: {
    shadow_enabled: true,
    law_enabled: false,
    half_detail_days: 21,
    half_meaning_days: 120,
    half_emotion_days: 240,
    emo_intensity_min: 0.6, // 入账情绪强度 ≥ 此线才给半衰期加成
    emo_boost: 0.35, // 情绪加成：H × (1 + emo_boost × 超线量/0.4)，封顶见 n7/decay
    cons_boost: 0.12, // 巩固加成：每多巩固/想起 1 次 H_S × (1+cons_boost)，计次封顶 cons_cap
    cons_cap: 5,
    interf_max: 0.25, // 干扰折损上限：H × (1 − interf)，interf 由夜间批算（同 domain/actors 近邻密度）
    interf_neighbor_days: 7, // 干扰近邻窗（天）：同 domain 且同 actors 的事件在此窗内扎堆 → 密度计入 interf
    w_meaning: 0.45, // 留存度 R = w_meaning·S + w_emotion·|E| + w_detail·D + cueBoost
    w_emotion: 0.3,
    w_detail: 0.25,
    cue_boost: 0.2, // 被cueBoost（近期被想起/被提及）直接加进 R 的量（召回时另算）
    recall_weight: 0.2, // R 混入召回 strength 的权重（law 开启后生效；#8 置信同源读 strength）
    detail_line: 0.15, // D 跌破此线 → 摘要降级（可逆：原文存 summary_full）
    meaning_line: 0.2, // S 与 D 双双跌破（此线/细节线）→ 仅标记 A24 删除候选，本律不动手
    emerge_e: 0.55, // 涌现阈：|E| ≥ 此线 ∧ D < emerge_d → 无细节的情绪残留（供 #10/#11 读）
    emerge_d: 0.3,
  },
  // 脾气账（N7 片 1 · C 件）：失望/回避通道——只认有锚期望（约定锚的 I_m 在
  // prospective 入账时机械派生：standing=1.0 / 明确时点=0.7 / 顺口档按与许诺人
  // 的关系梯度派生，见 drive.js deriveProsAnchor 与用户 2026-11-15 21:43 裁决）。
  // disappoint_enabled / avoidance_enabled 建成默认关：关闭时失望只落
  // disappointments.jsonl 影子账 + grievance 影子累加，不进心情、不驱动行为；
  // 负性 kind（冒犯/批评/坏消息/失望）共用一个负向日封顶 neg_daily_cap。
  temper: {
    disappoint_enabled: false,
    avoidance_enabled: false,
    negative_kinds_enabled: false, // 负性 kind 真行开关（器官触发、core 标定；关时器官只在 gateLog.temper 记影子计数）
    neg_daily_cap: 0.35, // 负向 Δvalence 日封顶（绝对值，全负性 kind 合计）
    disappoint_scale: 0.5, // 失望 kind 效价基值 = −(失望量 × 本系数)
    grace_minutes: 30, // 约定落空宽限：迟到在此内不算落空
    late_pe_cap: 0.6, // 迟到超宽限的 PE⁻ 按迟到比例计、封顶此值
    pay_im: 0.5, // 付出锚 I_m（她为约定的事做了准备/投入，对方未到场类）
    pay_ex: 0.8, // 付出锚 E_x
    meet_im: 0.5, // 约见/约聊锚 I_m（无正式 prospective 条目时的口头约见）
    casual_floor: 15, // 顺口约定关系梯度：许诺人好感 < 此线 → 不立锚（I_m 不成立）
    casual_full: 50, // 顺口约定关系梯度：好感 ≥ 此线 → 高档
    casual_low_im: 0.15, // 顺口档低端 I_m（好感恰在 floor 时）
    casual_high_im: 0.6, // 顺口档高端 I_m（好感 ≥ full 时，接近明确时点档 0.7）
    owner_casual_im: 0.7, // 爸爸（人物档位 core）的顺口约定 I_m：与明确时点档同级——亲近的人顺口一说也当真（用户裁决口径）
    grievance_g1: 1.0, // grievance 累加系数：失望 ×g1
    grievance_g2: 0.6, // grievance 累加系数：冒犯（T7 命中）×g2
    grievance_g3: 0.8, // grievance 累加系数：边界侵犯（B 信号）×g3
    grievance_half_life_days: 3, // grievance 时间衰减半衰期（v1 临时口径：N7 片 2 惯性分化落地后由其正/负不对称半衰期接管）
    avoidance_scale: 3.0, // 回避驱动 A = clamp(grievance / 本值, 0, 1) × 状态修正
    tier1: 0.3, // 脾气阶梯阈（对 A）：档1 语气变冲
    tier2: 0.55, // 档2 明确不高兴
    tier3: 0.8, // 档3 拒绝/冷处理
    owner_tier_cap: 2, // 对爸爸封顶档 2（Q4 定版：不跟爸爸真冷战）
    repair_mood_ratio: 0.5, // 修复：moodSignal 定向回补 = 原失望 |Δvalence| × 本比例（封顶）
    repair_grievance_strong: 0.6, // 强修复（道歉指向具体事件/补兑现）：grievance ×(1−本值)
    repair_grievance_weak: 0.25, // 弱修复（无指向道歉/解释澄清）：grievance ×(1−本值)
    repair_window_hours: 2, // 修复加速窗：窗内 grievance 衰减半衰期 ×repair_halflife_factor
    repair_halflife_factor: 0.4,
    weak_repair_factor: 0.4, // 无指向道歉的修复效力折扣（相对强修复）
  },
  promotion: { recurrence_required: 2 },
  graph: { diffusion_hops: 2 },
  persona: {
    // 人格进化（本轮新增，人格系统一节）：慢变量——位移以千分位计，靠长期反复信号成形。
    evolution_enabled: true, // 进化总开关；冻结时信号只攒进缓冲、不结算
    evolution_rate: 0.05, // 基础进化速率：位移 = 方向 × 强度 × 来源权重 × 本速率
    single_signal_cap: 0.02, // 单条信号位移上限（钳制后再汇总）
    daily_shift_cap: 0.01, // 单特质单日总位移封顶（同一天内多日结算也按信号所属日分桶封顶）
    source_cap_per_day: 0.006, // 单一来源（同一 source_ref）单日贡献封顶；主人通道（owner_chat / master_feedback）不受此限
    regression_step: 0.002, // 无信号特质每次结算向基线回归的步长（留痕、不全退）
    high_affinity_threshold: 70, // 好感度 ≥ 此值的人物，其聊天信号按"高好感人物"权重计
    facet_max_modulation: 0.25, // 关系面对全局特质的最大调制幅度（±）
    source_weights: { owner_chat: 1.0, master_feedback: 1.0, person_high_affinity: 0.5, person: 0.25, browse: 0.1 },
  },
  event_priority: {
    // 事件优先级（设计 10.5 节，一期口径：只排序不抢占）：总线层机制，经信封 priority 字段体现。
    // 红线不入参数：P0 只许内部安全白名单类型产生，外部声称 P0 一律钳到来源 max_priority（见 bus.js）。
    enabled: true, // 总开关；关闭 = 优先队列退化为 FIFO 先来后到
    aging_hours_per_level: 24, // 低优事件每等待此时长上浮一级（封顶 P1、永不自动变 P0），防饿死
    p0_dedupe_window_min: 10, // 同来源同类 P0 在此窗内合并计数，不重复入队
    high_ratio_alert: 0.20, // 滚动 7 天 P0+P1 占比超此线 → 总览通胀警告
  },
  panel: { port: 18765 },
  organs: {
    enabled: ['eye', 'ear', 'nose', 'tongue', 'skin', 'vestibular', 'head_neck', 'face', 'mouth', 'hand', 'torso', 'foot'],
    heartbeat_missed_limit: 3,
  },
  guardian: {
    never_store: ['password', 'api_key', 'token', 'otp', 'private_key', 'bank_card', 'id_number'],
    secret_scan: ['pattern_lib', 'regex'],
    pointer_only_for_secrets: true,
    controlled_encrypted: true,
    controlled_mask_keep_last: 4,
    owner_channel_only: true,
    inference_must_label: true,
    audit_retention_days: 180,
  },
};

function parseScalar(raw) {
  const s = raw.trim();
  if (s === '') return '';
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null' || s === '~') return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

function splitFlow(inner) {
  // 按顶层逗号切分（不处理嵌套引号内的逗号，本项目配置用不到）
  const parts = [];
  let depth = 0, cur = '';
  for (const ch of inner) {
    if (ch === '{' || ch === '[') depth++;
    if (ch === '}' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim() !== '') parts.push(cur);
  return parts;
}

function parseValue(raw) {
  const s = raw.trim();
  if (s.startsWith('{') && s.endsWith('}')) {
    const obj = {};
    for (const part of splitFlow(s.slice(1, -1))) {
      const idx = part.indexOf(':');
      if (idx > 0) obj[part.slice(0, idx).trim()] = parseValue(part.slice(idx + 1));
    }
    return obj;
  }
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitFlow(inner).map((p) => parseValue(p));
  }
  return parseScalar(s);
}

export function parseSimpleYaml(text) {
  // 预处理：剥行尾注释（口径与旧解析器逐字一致）、去空行、记行号；缩进含 Tab 直接报错。
  const rawLines = String(text).split('\n');
  const lines = [];
  for (let i = 0; i < rawLines.length; i++) {
    let raw = rawLines[i];
    let inS = false, inD = false, cut = raw.length;
    for (let j = 0; j < raw.length; j++) {
      const ch = raw[j];
      if (ch === "'" && !inD) inS = !inS;
      else if (ch === '"' && !inS) inD = !inD;
      else if (ch === '#' && !inS && !inD && (j === 0 || raw[j - 1] === ' ')) { cut = j; break; }
    }
    raw = raw.slice(0, cut);
    if (!raw.trim()) continue;
    const indent = raw.length - raw.trimStart().length;
    if (raw.slice(0, indent).includes('\t')) {
      throw new Error(`YAML 子集解析失败：第 ${i + 1} 行缩进含制表符（本项目配置只许空格缩进）`);
    }
    lines.push({ indent, text: raw.trim(), lineNo: i + 1 });
  }
  if (!lines.length) return {};
  const [value, next] = parseYamlBlock(lines, 0, lines[0].indent);
  if (next < lines.length) {
    throw new Error(`YAML 子集解析失败：第 ${lines[next].lineNo} 行缩进与上下文不一致：${lines[next].text}`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('YAML 子集解析失败：顶层必须是映射（键: 值）');
  }
  return value;
}

// 递归块解析：返回 [值, 下一行下标]。映射块与块列表（标量项）两种形状；
// 子集之外的形状（块列表里的映射、列表项下再嵌套、缩进无主、非键值行）一律
// 带行号抛错——S5 的教训是静默丢弃比报错危险得多。
function parseYamlBlock(lines, start, indent) {
  const first = lines[start];
  if (first.text === '-' || first.text.startsWith('- ')) {
    const arr = [];
    let i = start;
    while (i < lines.length) {
      const L = lines[i];
      if (L.indent < indent) break;
      if (L.indent > indent) {
        throw new Error(`YAML 子集解析失败：第 ${L.lineNo} 行缩进深入块列表项之下（列表项下嵌套块不支持）：${L.text}`);
      }
      if (!(L.text === '-' || L.text.startsWith('- '))) break; // 同缩进的映射键：紧凑记法的列表到此为止
      const rest = L.text === '-' ? '' : L.text.slice(2).trim();
      if (rest === '') {
        throw new Error(`YAML 子集解析失败：第 ${L.lineNo} 行块列表项为空或带嵌套块（本子集不支持）`);
      }
      const flowOrQuoted = rest.startsWith('{') || rest.startsWith('[') || rest.startsWith('"') || rest.startsWith("'");
      if (!flowOrQuoted && (/^[^:\s][^:]*:\s/.test(rest) || /^[^:\s][^:]*:$/.test(rest))) {
        throw new Error(`YAML 子集解析失败：第 ${L.lineNo} 行块列表项是映射（本子集不支持，请改行内 {…} 写法）：${L.text}`);
      }
      arr.push(parseValue(rest));
      i++;
    }
    return [arr, i];
  }
  const obj = {};
  let i = start;
  while (i < lines.length) {
    const L = lines[i];
    if (L.indent < indent) break;
    if (L.indent > indent) {
      throw new Error(`YAML 子集解析失败：第 ${L.lineNo} 行缩进无主（上一行不是可嵌套的空值键）：${L.text}`);
    }
    if (L.text === '-' || L.text.startsWith('- ')) break; // 交回上层处理（紧凑列表）或顶层报错
    const m = L.text.match(/^([^:]+):\s*(.*)$/);
    if (!m) {
      throw new Error(`YAML 子集解析失败：第 ${L.lineNo} 行不是「键: 值」行：${L.text}`);
    }
    const key = m[1].trim();
    const rest = m[2].trim();
    i++;
    if (rest !== '') { obj[key] = parseValue(rest); continue; }
    // 空值键：下一行更深 → 嵌套块；与键同缩进的列表项 → 紧凑块列表；都没有 → 空映射（与旧解析器一致）
    const N = lines[i];
    if (N && N.indent > L.indent) {
      const [v, ni] = parseYamlBlock(lines, i, N.indent);
      obj[key] = v; i = ni;
    } else if (N && N.indent === L.indent && (N.text === '-' || N.text.startsWith('- '))) {
      const [v, ni] = parseYamlBlock(lines, i, N.indent);
      obj[key] = v; i = ni;
    } else {
      obj[key] = {};
    }
  }
  return [obj, i];
}

export function deepMerge(base, over) {
  if (over === null || over === undefined) return base;
  if (typeof base !== 'object' || typeof over !== 'object' || Array.isArray(base) || Array.isArray(over)) return over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = deepMerge(base[k], over[k]);
  return out;
}

// 门控校准键（A15）：这组值是校准真值，只许活在 config.yaml 一处。文件模式下
// 文件里缺任何一键 → 响亮报错，绝不拿 DEFAULTS 的出厂值静默顶替（出厂门控
// 0.60/0.35 与校准值 0.475/0.325 曾是两套真值，文件一坏全家悄悄换回出厂跑）。
const REQUIRED_FILE_KEYS = [
  'gate.write_threshold', 'gate.hold_threshold',
  'gate.weights.novelty', 'gate.weights.emphasis', 'gate.weights.recurrence',
  'gate.weights.affect', 'gate.weights.task_relevance',
];

function getPathLocal(obj, path) {
  return path.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
}

export function loadConfig(configPath) {
  // 无路径 = 嵌入/自测模式：只用 DEFAULTS（出厂值在此模式下即声明口径，非生产真值）。
  if (!configPath) return structuredClone(DEFAULTS);
  // 路径给了而文件不在 = 响亮失败（A15）：生产四进程都显式传路径，缺文件说明
  // 部署/挂载出了问题，静默回落出厂参数只会把事故藏起来。
  if (!existsSync(configPath)) {
    throw new Error(`配置文件不存在：${configPath}（拒绝静默回落出厂参数——A15）`);
  }
  let parsed;
  try {
    parsed = parseSimpleYaml(readFileSync(configPath, 'utf8'));
  } catch (e) {
    throw new Error(`配置文件解析失败：${configPath}：${(e && e.message) || e}`);
  }
  const missing = REQUIRED_FILE_KEYS.filter((k) => getPathLocal(parsed, k) === undefined);
  if (missing.length) {
    throw new Error(`配置文件缺失门控校准键：${configPath}：${missing.join(', ')}（校准值只许在 config.yaml 里，缺失即响亮失败——A15）`);
  }
  return deepMerge(structuredClone(DEFAULTS), parsed);
}
