// 器官注册表（设计第 10.3 节）：organs/registry.yaml，每个器官一张卡。
// 内核不写死器官：加装 = 注册表加一条 + 实现发布/订阅适配器；拔除 = 关启用开关，历史事件仍在情节流可回溯。
// 格式为本项目 YAML 子集可解析的嵌套映射（键为器官 id），写回由本模块的序列化器负责（键序固定）。
import { existsSync, readFileSync } from 'node:fs';
import { parseSimpleYaml } from './config.js';
import { writeFileAtomic } from './util.js';
import { PRIORITY_LEVELS, DEFAULT_MAX_PRIORITY } from './bus.js';

export const ORGAN_KINDS = ['感知', '表达行动', '协调'];
export const ORGAN_STATUSES = ['not_installed', 'installed', 'active', 'disabled'];
export const ORGAN_ACCESSES = ['mcp', 'plugin', 'module'];
export const ORGAN_PRIVACY = ['public', 'controlled'];
const REQUIRED_FIELDS = ['name', 'kind', 'status', 'version', 'publishes', 'subscribes', 'privacy_level', 'max_priority', 'access', 'notes'];
const FIELD_ORDER = ['name', 'kind', 'status', 'enabled', 'version', 'publishes', 'subscribes', 'privacy_level', 'max_priority', 'access', 'notes'];

function asArray(v) { return Array.isArray(v) ? v.map((x) => String(x)) : (v === undefined || v === null || v === '' ? [] : [String(v)]); }

export function normalizeOrgan(id, raw = {}) {
  const status = ORGAN_STATUSES.includes(raw.status) ? raw.status : 'not_installed';
  return {
    id,
    name: raw.name !== undefined ? String(raw.name) : '',
    kind: raw.kind !== undefined ? String(raw.kind) : '',
    status,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : status === 'active',
    version: raw.version !== undefined ? String(raw.version) : '',
    publishes: asArray(raw.publishes),
    subscribes: asArray(raw.subscribes),
    privacy_level: raw.privacy_level !== undefined ? String(raw.privacy_level) : '',
    // 事件优先级上限（10.5 节）：该器官的事件最高能到哪一级；缺省按内置表，再兜底按类别（感知 P1 / 其余 P2）
    max_priority: PRIORITY_LEVELS.includes(raw.max_priority) ? raw.max_priority
      : (DEFAULT_MAX_PRIORITY[id] || (raw.kind === '感知' ? 'P1' : 'P2')),
    access: raw.access !== undefined ? String(raw.access) : '',
    notes: raw.notes !== undefined ? String(raw.notes) : '',
  };
}

// 契约自检（静态）：字段完整性与枚举合法性是错误；方向与事件不匹配、启停状态不自洽是警告。
export function checkOrgan(organ) {
  const errors = [], warnings = [];
  for (const f of REQUIRED_FIELDS) {
    const v = organ[f];
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && f !== 'publishes' && f !== 'subscribes' && !v.length)) {
      errors.push(`缺字段：${f}`);
    }
  }
  if (organ.kind && !ORGAN_KINDS.includes(organ.kind)) errors.push(`kind 非法：${organ.kind}（应为 ${ORGAN_KINDS.join('/')}）`);
  if (organ.status && !ORGAN_STATUSES.includes(organ.status)) errors.push(`status 非法：${organ.status}`);
  if (organ.access && !ORGAN_ACCESSES.includes(organ.access)) errors.push(`access 非法：${organ.access}（应为 ${ORGAN_ACCESSES.join('/')}）`);
  if (organ.privacy_level && !ORGAN_PRIVACY.includes(organ.privacy_level)) errors.push(`privacy_level 非法：${organ.privacy_level}（绝密级对任何器官都不存在，故只有 public/controlled）`);
  if (organ.max_priority && !PRIORITY_LEVELS.includes(organ.max_priority)) errors.push(`max_priority 非法：${organ.max_priority}（应为 ${PRIORITY_LEVELS.join('/')}）`);
  if (organ.max_priority === 'P0') errors.push('max_priority 不可为 P0：P0 只许内部安全白名单事件，任何器官的事件都要被钳制');
  if (organ.enabled && organ.status === 'not_installed') errors.push('未接入（not_installed）的器官不可启用');
  if (organ.enabled && organ.status !== 'active' && organ.status !== 'not_installed') warnings.push(`enabled=true 但 status=${organ.status}，建议置 active`);
  if (!organ.enabled && organ.status === 'active') warnings.push('status=active 但 enabled=false，状态不自洽');
  if (organ.kind === '感知' && !organ.publishes.length) warnings.push('感知器官应至少发布一类事件');
  if (organ.kind === '表达行动' && !organ.subscribes.length) warnings.push('表达/行动器官应至少订阅一类意图事件');
  return { ok: errors.length === 0, errors, warnings };
}

export function readRegistry(registryPath) {
  if (!registryPath || !existsSync(registryPath)) return { organs: [], source: null };
  const parsed = parseSimpleYaml(readFileSync(registryPath, 'utf8'));
  const map = (parsed && parsed.organs) || {};
  const organs = Object.entries(map).map(([id, o]) => {
    const organ = normalizeOrgan(id, o || {});
    return { ...organ, check: checkOrgan(organ) };
  });
  return { organs, source: String(registryPath) };
}

function yamlScalar(v) {
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return String(v);
  const s = String(v ?? '');
  if (s === '') return '""';
  const needQuote = /[:#*{}\[\],&!|>'"%@`]/.test(s) || /^-?\d+(\.\d+)?$/.test(s) || ['true', 'false', 'null', '~'].includes(s) || s.trim() !== s;
  return needQuote ? `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : s;
}

export function serializeRegistry(organs) {
  const L = [];
  L.push('# 忆枢器官注册表（设计第 10.3 节）：每个器官一张卡。');
  L.push('# 加装新器官三步：① 在此加一条 → ② 放好适配器（MCP 服务 / DSH 插件 / 本体模块）→ ③ 在管理面板「插件」页启用。');
  L.push('# status: not_installed（待接入）/ installed（已装未启用）/ active（启用中）/ disabled（已停用）；enabled 为启停开关，与 status 联动写回。');
  L.push('# max_priority（10.5 节）：该器官事件的优先级上限，写入时钳制——感知报警类（眼/耳/鼻/皮肤）P1，试探/定位（舌/前庭）与表达行动类 P2；P0 只许内部安全事件，任何器官不可为 P0。');
  L.push('organs:');
  for (const o of organs) {
    L.push(`  ${o.id}:`);
    for (const f of FIELD_ORDER) {
      const v = o[f];
      if (f === 'publishes' || f === 'subscribes') L.push(`    ${f}: [${(v || []).join(', ')}]`);
      else L.push(`    ${f}: ${yamlScalar(v)}`);
    }
  }
  return L.join('\n') + '\n';
}

// 启停写回：只允许对已接入（非 not_installed）的器官操作；enabled=true → status=active，false → status=disabled。
export function setOrganEnabled(registryPath, organId, enabled) {
  const { organs } = readRegistry(registryPath);
  const organ = organs.find((o) => o.id === organId);
  if (!organ) return { error: `注册表中没有器官：${organId}` };
  if (organ.status === 'not_installed') return { error: `器官「${organ.name || organId}」尚未接入（not_installed），不可启停` };
  organ.enabled = !!enabled;
  organ.status = enabled ? 'active' : 'disabled';
  organ.check = checkOrgan(organ);
  writeFileAtomic(registryPath, serializeRegistry(organs.map(({ check, ...rest }) => rest)));
  return { organ };
}
