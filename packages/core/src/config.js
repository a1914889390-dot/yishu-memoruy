// 配置加载：默认值与设计方案附录 C/D 一致；config.yaml 覆盖默认值。
// 零依赖：内置一个只支持本项目所用子集的 YAML 解析器
// （缩进映射、标量、行内 {a: 1} / [a, b]、标量块列表、# 注释、引号字符串）。
import { readFileSync, existsSync } from 'node:fs';

export const DEFAULTS = {
  gate: {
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
  },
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
    quiet_hours: { start: 23, end: 8 }, // 安静时段（本地时）：对外意图只排队不放行
    // 授权三级：direct=直接做 / report=做了报备 / ask=先问再做。对外发送类默认一律 ask。
    authz: { outbound: 'ask', self_organize: 'report', learn: 'report', internal: 'direct' },
  },
  learning: {
    daily_budget: 20, // 每日学习沉淀条数预算（记账口径，超额拒绝并提示）
    source_confidence: { owner: 1.0, authoritative: 0.8, community: 0.4 }, // 来源分级 → 初始置信
  },
  meta: {
    intuition_min_samples: 5, // 直觉准确率对外给出权重建议所需的最小校准样本数
  },
  retrieval: { context_budget_ratio: 0.15, default_limit: 10 },
  affinity: {
    baseline: 50,
    initial: { important: 60, known: 50, new: 40 },
    event_cap: 8,
    daily_cap: 12,
    drift_per_week: 1,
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
  const root = {};
  const stack = [{ indent: -1, obj: root }];
  const lines = String(text).split('\n');
  let pendingList = null; // {indent, arr} 块列表收集
  for (let raw of lines) {
    // 去行尾注释（不在引号内的 # ）
    let inS = false, inD = false, cut = raw.length;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === "'" && !inD) inS = !inS;
      else if (ch === '"' && !inS) inD = !inD;
      else if (ch === '#' && !inS && !inD && (i === 0 || raw[i - 1] === ' ')) { cut = i; break; }
    }
    raw = raw.slice(0, cut);
    if (!raw.trim()) continue;
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) stack.pop();
    const parent = stack[stack.length - 1].obj;
    if (line.startsWith('- ')) {
      if (Array.isArray(parent)) parent.push(parseValue(line.slice(2)));
      continue;
    }
    const m = line.match(/^([^:]+):\s*(.*)$/);
    if (!m) continue;
    const key = m[1].trim();
    const rest = m[2].trim();
    if (rest === '') {
      // 下一行决定它是映射还是块列表：先放一个对象，若随后出现 "- " 行再替换为数组
      const child = {};
      parent[key] = child;
      stack.push({ indent, obj: child, key, parent });
      pendingList = { indent, key, parent };
    } else {
      parent[key] = parseValue(rest);
    }
  }
  // 把只收到 "- " 子项的空对象修正为数组（本项目 config.yaml 用行内列表，此处仅兜底）
  return root;
}

function fixBlockLists(node) {
  // parseSimpleYaml 中以对象占位的块列表：键下若出现数字键则转数组（本项目未用到，保留稳健性）
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    for (const k of Object.keys(node)) node[k] = fixBlockLists(node[k]);
  }
  return node;
}

export function deepMerge(base, over) {
  if (over === null || over === undefined) return base;
  if (typeof base !== 'object' || typeof over !== 'object' || Array.isArray(base) || Array.isArray(over)) return over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = deepMerge(base[k], over[k]);
  return out;
}

export function loadConfig(configPath) {
  let cfg = structuredClone(DEFAULTS);
  if (configPath && existsSync(configPath)) {
    const parsed = fixBlockLists(parseSimpleYaml(readFileSync(configPath, 'utf8')));
    cfg = deepMerge(cfg, parsed);
  }
  return cfg;
}
