// 事件总线 · 优先级（设计 10.5 节，一期口径）：信封定级 + 注册表钳制 + 按级排序 + 老化防饿死。
// 一期只排序不抢占：队列决定"下一个处理谁"；真抢占（检查点切换、注意力压栈）属三期。
// 正交纪律（10.5 节）：优先级只管处理顺序——不改门控分数、不改保密分级、不绕授权与安静时段。
// 插队 ≠ 免检：P0 声称的事件照样先过秘密扫描；P1 的对外意图在 quiet hours 照样被压住。
import { toDate } from './util.js';

export const PRIORITY_LEVELS = ['P0', 'P1', 'P2', 'P3'];
export const rankOf = (p) => { const i = PRIORITY_LEVELS.indexOf(p); return i < 0 ? 2 : i; };
export const levelOfRank = (r) => PRIORITY_LEVELS[Math.min(3, Math.max(0, r))];

// 内部安全事件类型白名单：只有 core 内部产生的这些 type 可以是 P0（如秘密拦截告警、守护告警）。
// 红线（不入参数）：外部器官/调用方声称 P0 一律钳到其来源的 max_priority，白名单之外的类型不可能拿到 P0。
export const SECURITY_EVENT_TYPES = ['security', 'security.alert', 'guardian.alert', 'system.security'];
export function isSecurityType(type) {
  const t = String(type || '');
  return SECURITY_EVENT_TYPES.includes(t) || t.startsWith('security.');
}

// 注册表读不到或条目缺 max_priority 时的兜底上限（与 organs/registry.yaml 保持一致）。
// browse 不是器官而是来源类别：浏览内容恒 P3（算法投喂不配插队）。
export const DEFAULT_MAX_PRIORITY = {
  eye: 'P1', ear: 'P1', nose: 'P1', skin: 'P1',
  tongue: 'P2', vestibular: 'P2', head_neck: 'P2', face: 'P2',
  mouth: 'P2', torso: 'P2', hand: 'P2', foot: 'P2', browse: 'P3',
};

// 信封定级：先定基础等级（声称优先，其次按来源缺省），声称再按来源器官的 max_priority 钳制。
// 缺省定级（10.5 节）：主人消息 P1 / 普通器官事件 P2 / 浏览与人格信号类 P3 / 内部安全类 P0（仅白名单）。
// 钳制只针对"声称"：上限管的是器官/调用方能自抬到哪一级；缺省是信封层按来源做的分类，
// 不算器官自抬——尤其主人消息的 P1：主人经手的通道（hand=键盘）本身就是主人通道，
// 其 P1 是来源分类而非手的自抬（手的 max_priority=P2 管的是它替自己声称的等级）。
export function resolveEventPriority(input = {}, caps = {}) {
  const organ = String(input.organ || 'hand');
  const type = String(input.type || 'perception');
  const security = isSecurityType(type);
  const browseClass = organ === 'browse' || input.source_type === 'browse' || type === 'browse';
  const signalClass = type === 'persona_signal' || type === 'signal';
  const ownerMsg = input.owner_message === true || (organ === 'hand' && (type === 'message' || type === 'user_message'));
  const claimed = PRIORITY_LEVELS.includes(input.priority) ? input.priority : null;
  if (security) return { priority: claimed || 'P0', base: claimed || 'P0', cap: null, clamped: false, security };
  const cap = browseClass ? 'P3' : (caps[organ] || DEFAULT_MAX_PRIORITY[organ] || 'P2');
  if (claimed) {
    const clamped = rankOf(claimed) < rankOf(cap);
    return { priority: clamped ? cap : claimed, base: claimed, cap, clamped, security };
  }
  const base = (browseClass || signalClass) ? 'P3' : ownerMsg ? 'P1' : 'P2';
  return { priority: base, base, cap, clamped: false, security };
}

// 有效等级：老化上浮（防饿死）。低优（P2/P3）每等待 aging_hours_per_level 小时上浮一级，
// 封顶 P1、永不自动变 P0；P0/P1 不参与老化。总开关关闭时不老化（队列退化 FIFO，见 createEventBus）。
export function effectiveRank(basePriority, enqueuedAtMs, nowMs, epCfg = {}) {
  const r = rankOf(basePriority);
  if (epCfg.enabled === false || r < 2) return r;
  const per = Math.max(1, epCfg.aging_hours_per_level || 24);
  const steps = Math.floor(Math.max(0, nowMs - enqueuedAtMs) / (per * 3600e3));
  return Math.max(1, r - steps);
}

// 纯排序助手（驱动层给意图排序用）：按 (有效等级, 时间) 排，不改变任何放行/处置决定。
export function orderByPriority(entries, epCfg = {}, now) {
  const nowMs = now ? toDate(now).getTime() : Date.now();
  return entries.slice().sort((a, b) => {
    const ta = a.at ? toDate(a.at).getTime() : nowMs;
    const tb = b.at ? toDate(b.at).getTime() : nowMs;
    const ra = effectiveRank(a.priority || 'P2', ta, nowMs, epCfg);
    const rb = effectiveRank(b.priority || 'P2', tb, nowMs, epCfg);
    return ra - rb || ta - tb;
  });
}

// 轻量优先队列：宿主/驱动从这里取"下一个处理谁"。
// 通胀统计用入队流水近似滚动 7 天窗口。
// 落盘（P3 #14 / A25，PRIORITY #14 已定案）：施工前队列纯进程内——进程重启
// 排队清零、P0 去重窗与 7 天通胀统计一并归零，与 AUDIT 的「优先队列进程内
// 内存重启清零」病灶字面对应。现经可选 persist 钩子（{load, save}，core 侧
// 绑 store 的 bus-queue.json）整队快照落盘：enqueue（含去重合并）/dequeue
// 后同步保存，构造时恢复。钩子缺省不注入 = 与旧行为逐字一致（自测/独立
// 用法不受影响）；落盘失败吞错不拦主流程（同 writeEvent 里总线故障不拦
// 写入的既有纪律）。多进程同开一个数据目录时快照是后写者胜——队列语义
// 本就是近似调度，定案接受，不为它上锁。
export function createEventBus(getCfg, persist = null) {
  const items = [];   // {qid, kind, ref, source, type, priority(基础等级), enqueued_at(ms), dedupe_count, payload}
  let history = [];   // {at(ms), rank}，仅留近 7 天
  let seq = 0;
  let restoredItems = 0;
  const ep = () => {
    const cfg = typeof getCfg === 'function' ? getCfg() : getCfg;
    return (cfg && cfg.event_priority) || {};
  };
  const pruneHistory = (nowMs) => { const cut = nowMs - 7 * 86400e3; history = history.filter((h) => h.at >= cut); };
  const saveNow = () => {
    if (!persist || typeof persist.save !== 'function') return;
    try {
      pruneHistory(Date.now());
      persist.save({ v: 1, saved_at: Date.now(), seq, items: items.slice(), history: history.slice() });
    } catch { /* 落盘失败不拦队列主流程 */ }
  };
  if (persist && typeof persist.load === 'function') {
    try {
      const snap = persist.load();
      if (snap && Array.isArray(snap.items)) {
        for (const q of snap.items) {
          if (q && typeof q === 'object' && Number.isFinite(q.qid)) items.push(q);
        }
        restoredItems = items.length;
        if (Array.isArray(snap.history)) history = snap.history.filter((h) => h && Number.isFinite(h.at));
        if (Number.isFinite(snap.seq)) seq = Math.max(seq, snap.seq, ...items.map((q) => q.qid));
        pruneHistory(Date.now());
      }
    } catch { /* 快照坏档降级为空队列启动（旧行为），不拦构造 */ }
  }

  function enqueue(item, nowMs = Date.now()) {
    const priority = PRIORITY_LEVELS.includes(item.priority) ? item.priority : 'P2';
    const cfg = ep();
    if (priority === 'P0') {
      const winMs = Math.max(0, cfg.p0_dedupe_window_min ?? 10) * 60000;
      const dup = items.find((q) => q.priority === 'P0' && q.source === item.source && q.type === item.type && nowMs - q.enqueued_at <= winMs);
      if (dup) {
        dup.dedupe_count += 1;
        history.push({ at: nowMs, rank: 0 });
        saveNow();
        return { merged: true, item: dup };
      }
    }
    const q = { qid: ++seq, kind: item.kind || 'event', ref: item.ref || null,
      source: item.source || 'hand', type: item.type || 'perception', priority,
      enqueued_at: nowMs, dedupe_count: 1, payload: item.payload || null };
    items.push(q);
    history.push({ at: nowMs, rank: rankOf(priority) });
    saveNow();
    return { merged: false, item: q };
  }

  function dequeue(nowMs = Date.now()) {
    if (!items.length) return null;
    const cfg = ep();
    let best = items[0], bestKey = null;
    for (const q of items) {
      const key = cfg.enabled === false
        ? [0, q.qid] // 总开关关闭：退化 FIFO（按入队序）
        : [effectiveRank(q.priority, q.enqueued_at, nowMs, cfg), q.enqueued_at, q.qid];
      if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && (key[1] < bestKey[1] || (key[1] === bestKey[1] && key[2] < bestKey[2])))) {
        best = q; bestKey = key;
      }
    }
    items.splice(items.indexOf(best), 1);
    saveNow();
    const eff = cfg.enabled === false ? best.priority : levelOfRank(effectiveRank(best.priority, best.enqueued_at, nowMs, cfg));
    return { ...best, effective_priority: eff };
  }

  function drain(nowMs = Date.now()) {
    const out = [];
    let q;
    while ((q = dequeue(nowMs))) out.push(q);
    return out;
  }

  function stats(nowMs = Date.now()) {
    const cfg = ep();
    pruneHistory(nowMs);
    const byLevel = { P0: 0, P1: 0, P2: 0, P3: 0 };
    let highest = null, highestRank = Infinity;
    for (const q of items) {
      const r = cfg.enabled === false ? rankOf(q.priority) : effectiveRank(q.priority, q.enqueued_at, nowMs, cfg);
      byLevel[levelOfRank(r)] += 1;
      if (r < highestRank) { highestRank = r; highest = levelOfRank(r); }
    }
    const enqueued7d = history.length;
    const high7d = history.filter((h) => h.rank <= 1).length;
    const ratio = enqueued7d ? high7d / enqueued7d : 0;
    const alertLine = typeof cfg.high_ratio_alert === 'number' ? cfg.high_ratio_alert : 0.20;
    return {
      enabled: cfg.enabled !== false,
      total_pending: items.length,
      pending_by_level: byLevel,
      highest_pending: highest,
      window_days: 7,
      enqueued_7d: enqueued7d,
      high_7d: high7d,
      high_ratio_7d: Math.round(ratio * 1000) / 1000,
      high_ratio_alert: alertLine,
      inflation_warning: enqueued7d > 0 && ratio > alertLine,
      persisted: !!persist, // P3 #14 / A25：队列落盘面（面板/自测据此核恢复是否生效）
      restored_items: restoredItems,
    };
  }

  return { enqueue, dequeue, drain, stats, size: () => items.length, peek: () => items.slice() };
}
