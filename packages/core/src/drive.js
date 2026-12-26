// 驱动层（本轮新增）：主动性（开放环路 + 三驱动 + 意图队列）、预期记忆、主动学习记账。
// 主动性负责"想动"，主动学习负责"真去学并沉淀"。本体在这里只做记账与规则：
// 真正的对外发送、上网抓取由宿主/器官执行，意图过阈也只是生成意图，不自作主张。
// 纪律：对外意图默认 ask；意图内容过 scanner 分级（只许普通级、受控级脱敏）；
// 学习对外查询只出问题文本，绝不拼接任何记忆内容（第 0 章在学习通道同样生效）。
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clamp, round3, iso, toDate, daysBetween, localDayKey } from './util.js';
import { classifyText, redactControlled, SECRET, CONTROLLED } from './scanner.js';
import { getAttention } from './meta.js';
import { addBelief } from './state.js';
import { addTomEntry, getTom } from './social.js';
import { orderByPriority } from './bus.js';

const pad4 = (n) => String(n).padStart(4, '0');
function nextId(core, kind, prefix) {
  // 批4 / A1：store.nextSeq 已是锁内分配并即时落盘（跨进程全局单调），此处不再
  // 整表 saveState——旧实现的两步之间正是跨进程撞号/回滚的窗口。
  const key = `${kind}_seq`;
  if (typeof core.store.state[key] !== 'number') core.store.state[key] = 0;
  const seq = core.store.nextSeq(key);
  return `${prefix}_${pad4(seq)}`;
}

// ================= 开放环路 loops =================
// 环路：{loop_id, text, source(manual|commitment|prospective), person_id, created_at, due_at, base_tension, status(open|done)}
// 张力随时间增长（蔡格尼克效应）：tension = base + 天数 × 日增速，过期再加权。
export function loopTension(loop, cfg, now) {
  if (loop.status !== 'open') return 0;
  const days = Math.max(0, daysBetween(loop.created_at, now));
  let t = (loop.base_tension || 0.2) + days * cfg.drive.loop_tension_per_day;
  if (loop.due_at && toDate(loop.due_at) < toDate(now)) t += 0.2;
  return round3(clamp(t, 0, 1));
}

export function listLoops(store) { return store.readJsonFile(store.paths.loops, []); }

export function addLoop(core, input = {}) {
  const text = String(input.text || '').trim();
  if (!text) return { error: 'text 必填（未了事项内容）' };
  // 批6 / A3：写入前秘密扫描（第 0 章，与 writeEvent/addFact 同纪律）——绝密整条
  // 拒绝、只记指针；受控脱敏落盘、原文进 vault（键 = loop_id，revealControlled 可取回）。
  // 扫描是纯计算，在锁外完成，不新增任何锁外读-改-写。
  const cls = classifyText(text, core.cfg.guardian.controlled_mask_keep_last);
  if (cls.level === SECRET) return core._secretBlock(cls.secrets.map((s) => s.category), 'addLoop');
  const red = cls.level === CONTROLLED ? redactControlled(text, core.cfg.guardian.controlled_mask_keep_last) : null;
  const now = core._now();
  // 批4 / A1：整表读-改-写收口到锁内（updateJsonFile），防跨进程整表覆盖丢写。
  const r = core.store.updateJsonFile(core.store.paths.loops, [], (loops) => {
    const loop = { loop_id: nextId(core, 'loop', 'loop'), text: red ? red.text : text,
      source: input.source || 'manual', person_id: input.person_id || null,
      created_at: iso(now), due_at: input.due_at || null,
      base_tension: clamp(typeof input.base_tension === 'number' ? input.base_tension : 0.2, 0, 1),
      status: 'open' };
    loops.push(loop);
    core.audit('loop_add', { loop_id: loop.loop_id, source: loop.source });
    return { ok: true, loop };
  });
  if (red && r.ok) core.store.vaultPut(r.loop.loop_id, { loop_id: r.loop.loop_id, text_original: text, spans: red.spans });
  return r;
}

export function closeLoop(core, loopId, opts = {}) {
  return core.store.updateJsonFile(core.store.paths.loops, [], (loops) => {
    const loop = loops.find((l) => l.loop_id === loopId);
    if (!loop) return { error: `环路不存在：${loopId}` };
    loop.status = 'done';
    loop.closed_at = iso(core._now());
    core.audit('loop_close', { loop_id: loopId });
    return { ok: true, loop };
  });
}

// ================= 预期记忆 prospective =================
// 未来的意图：{pros_id, content, trigger:{type: time|event|person|topic|standing, spec}, category, person_id, status(armed|fired|cancelled|archived|rejected)}
// rejected（P1 #11 / A7）：命中后意图内容被绝密分级拒绝的终态——不再评估、
// 不再重试，驱动页可见（旧行为是先标 fired 再生成意图，被拒时约定无声消失）。
// standing（批10）：长期约定——无触发时间、不进计时器、永不自动命中，只常驻
// 简报/事实口径（手头惦记栏）供提及与履约；为「天上有热闹提前报一声」这类
// 她自提的无时间点约定补的登记路径（此前无此形态，约定只停留在对话里）。
export function listProspective(store) { return store.readJsonFile(store.paths.prospective, []); }

// 期望锚机械派生（N7 片 1 · C 件，设计稿 §4.1 + 用户 2026-11-15 21:43 裁决）：
// prospective 入账时由本函数派生 anchor {im, im_kind, promiser_id} 落盘——
// 不许模型自评（工具面/器官面都没有 I_m 入参，派生只读人物档位与好感现值）。
// promiser（许诺人）解析：input.promiser_id 显式优先；缺省 = person_id（条目
// 的相关人物即许诺人——工具面登记「某人答应她某事」的自然形态）；器官的
// 约定安全网/自发承诺网是「她欠对方」的反向条目，调用点显式传 'self'。
// promiser='self' → 不立锚（她对别人的承诺落空走既有道歉事实锚，不进失望账）。
// I_m 分档：standing 长期约定 = 1.0；带明确时点（time 触发）= 0.7；其余
// （顺口约定：event/person/topic 触发的口头许诺）按与许诺人的关系梯度——
// 爸爸档（人物 tier='important'）= owner_casual_im（与明确时点同级：亲近的
// 人顺口一说也当真）；好感 < casual_floor 不立锚；floor..full 之间线性插值
// low→high；≥ full 取 high。梯度参数全在 cfg.temper，面板可调。
export function deriveProsAnchor(core, input = {}) {
  const personId = input.person_id || null;
  const promiserId = input.promiser_id || personId;
  if (!promiserId || promiserId === 'self') return null;
  const trigger = input.trigger || {};
  const t = (core.cfg && core.cfg.temper) || {};
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  if (trigger.type === 'standing') return { im: 1.0, im_kind: 'standing', promiser_id: promiserId };
  if (trigger.type === 'time') return { im: 0.7, im_kind: 'timed', promiser_id: promiserId };
  // 顺口档：关系梯度（用户裁决口径）
  let person = null;
  try { person = core.getPerson(promiserId); } catch { person = null; }
  if (person && person.tier === 'important') {
    return { im: num(t.owner_casual_im, 0.7), im_kind: 'casual', promiser_id: promiserId, via: 'tier-important' };
  }
  const aff = person && typeof person.affinity === 'number' ? person.affinity : 0;
  const floor = num(t.casual_floor, 15), full = num(t.casual_full, 50);
  if (!person || aff < floor) return null; // 生人/低好感：顺口话不立锚
  const low = num(t.casual_low_im, 0.15), high = num(t.casual_high_im, 0.6);
  const ratio = full > floor ? Math.min(1, Math.max(0, (aff - floor) / (full - floor))) : 1;
  const im = Math.round((low + (high - low) * ratio) * 1000) / 1000;
  return { im, im_kind: 'casual', promiser_id: promiserId, via: 'affinity-gradient' };
}

export function addProspective(core, input = {}) {
  const content = String(input.content || '').trim();
  if (!content) return { error: 'content 必填（未来要做的事）' };
  const trigger = input.trigger || {};
  if (!['time', 'event', 'person', 'topic', 'standing'].includes(trigger.type)) {
    return { error: 'trigger.type 须为 time / event / person / topic / standing' };
  }
  // 批6 / A3：写入前秘密扫描（第 0 章）——约定内容与 topic 触发关键词同扫；绝密整条
  // 拒绝、只记指针（堵住「落盘后才被 gradeIntentionText 拦」的后门）；受控脱敏落盘、
  // 原文进 vault（键 = pros_id）。扫描为纯计算，在锁外先行，不新增锁外读-改-写。
  const scanText = [content, trigger.spec && typeof trigger.spec.keyword === 'string' ? trigger.spec.keyword : '']
    .filter(Boolean).join('\n');
  const cls = classifyText(scanText, core.cfg.guardian.controlled_mask_keep_last);
  if (cls.level === SECRET) return core._secretBlock(cls.secrets.map((s) => s.category), 'addProspective');
  const red = cls.level === CONTROLLED ? redactControlled(content, core.cfg.guardian.controlled_mask_keep_last) : null;
  // 批4 / A1：pros_id 由锁内序号分配、整表在锁内读-改-写——pros_id 全局唯一，
  // 器官侧 firedPros 按 pros_id 防重的语义不再被撞号压掉（审计 A1 补强点）。
  const r = core.store.updateJsonFile(core.store.paths.prospective, [], (items) => {
    const item = { pros_id: nextId(core, 'pros', 'pros'), content: red ? red.text : content,
      trigger: { type: trigger.type, spec: trigger.spec || {} },
      category: input.category || 'internal', person_id: input.person_id || null,
      status: 'armed', created_at: iso(core._now()), fired_at: null };
    // 期望锚（N7 片 1 · C 件）：入账时机械派生、随条目落盘；派生失败/不立锚
    // → 两字段恒在（null），评估侧见 null 即跳过（存量旧条目无此二字段、同跳）。
    try {
      const anchor = deriveProsAnchor(core, input);
      item.promiser_id = anchor ? anchor.promiser_id : (input.promiser_id || input.person_id || null);
      item.anchor = anchor;
    } catch { item.promiser_id = input.promiser_id || input.person_id || null; item.anchor = null; }
    items.push(item);
    core.audit('prospective_add', { pros_id: item.pros_id, trigger: trigger.type });
    return { ok: true, item };
  });
  if (red && r.ok) core.store.vaultPut(r.item.pros_id, { pros_id: r.item.pros_id, content_original: content, spans: red.spans });
  // N6 接线（P1 #11）：ToM 自动填充——带 person_id 的预期记忆落账后，把它
  // 机械派生为对方心智模型的一条 wants（「他惦记着这件事」）：文本即约定
  // 内容本身（落盘口径，受控级已脱敏）、出处即 pros_id，不发明、不转述。
  // 纪律：同文去重（同一件事反复登记只留一条）、封存人物不填、人物不存在
  // 不填；填充失败绝不反噬约定登记本身（约定是正账，ToM 是推断层）。
  if (r.ok && input.person_id && !core.store.isSealed('person', input.person_id)) {
    try {
      const tom = getTom(core, input.person_id);
      if (tom && !(tom.wants || []).some((w) => w && w.text === r.item.content)) {
        addTomEntry(core, input.person_id, 'wants', { text: r.item.content, confidence: 0.6, inferred: true, source_event_id: r.item.pros_id });
      }
    } catch { /* ToM 填充失败不反噬约定登记 */ }
  }
  return r;
}

export function cancelProspective(core, prosId) {
  return core.store.updateJsonFile(core.store.paths.prospective, [], (items) => {
    const matches = items.filter((x) => x.pros_id === prosId);
    if (!matches.length) return { error: `预期记忆不存在：${prosId}` };
    // GRIND43 留观（1-45）：A1 修复前存量里 pros_0001/0002 各有两条同号
    // （序号非锁内分配年代的产物，现行 addProspective 已锁内序号、不再
    // 产生）。同号多条时旧实现 find 命中第一条就取消——可能误杀另一条
    // 同号约定且无声。改：同号多命中直接报歧义（带各条 created_at 与
    // 内容摘要供人工分辨），一条都不动；存量数据本身的清理另行处置。
    if (matches.length > 1) {
      const cands = matches.map((x) => `${x.created_at || '?'}「${String(x.content || '').slice(0, 30)}」`).join('；');
      core.audit('prospective_cancel_ambiguous', { pros_id: prosId, count: matches.length });
      return { error: `预期记忆 ${prosId} 有 ${matches.length} 条同号存量，无法确定取消哪一条（${cands}），已全部保留` };
    }
    const it = matches[0];
    it.status = 'cancelled';
    core.audit('prospective_cancel', { pros_id: prosId });
    return { ok: true, item: it };
  });
}

// 交付回写（prospective 回写修复片，方案 A）：器官真实交付了一条预期记忆
// 后回写 core 账——此前全仓没有这个写方向：交付记账只落器官自家
// qq-state.json 的 firedPros，prospective.json 的 status 永远停在 armed、
// 最后被归档成 expired_armed（PROS-WRITEBACK-DIAGNOSIS-20261121 三段断裂）。
// 与 driveTickLocked 命中段的 fired 预标语义不同：那是「生成意图时预标」，
// 这里 fired_at 取实际交付时刻、fired_source 标明回写来源（qq-delivery =
// 带 prosId 意图交付；qq-wake = wake 路径按同收信人+同刻匹配回写）。
// 纪律：仅当条目仍 armed 才置 fired——已归档/取消/触发过的条目一律不动
// （归档先行时回写落空属已知形态，器官侧 firedPros 仍防重发）；同号多条
// 存量按 cancelProspective 先例报歧义、一条都不动（宁漏勿错）。
export function markProspectiveFired(core, prosId, opts = {}) {
  const at = opts.at ? toDate(opts.at) : core._now();
  return core.store.updateJsonFile(core.store.paths.prospective, [], (items) => {
    const matches = items.filter((x) => x.pros_id === prosId);
    if (!matches.length) return { error: `预期记忆不存在：${prosId}` };
    if (matches.length > 1) {
      core.audit('prospective_fired_ambiguous', { pros_id: prosId, count: matches.length });
      return { error: `预期记忆 ${prosId} 有 ${matches.length} 条同号存量，无法确定回写哪一条，已全部保留` };
    }
    const it = matches[0];
    if (it.status !== 'armed') return { ok: false, skipped: 'not_armed', status: it.status, item: it };
    it.status = 'fired';
    it.fired_at = iso(at);
    it.fired_source = opts.source || 'delivery';
    core.audit('prospective_fired', { pros_id: prosId, at: it.fired_at, source: it.fired_source });
    return { ok: true, item: it };
  });
}

// 过期 armed 归档（批10）：time 型、触发时刻已过、仍挂 armed 的条目批量转
// archived——不删历史（条目与审计都在），只是退出 armed 集合：不再被
// driveTick 评估、不再进器官 prospectiveCache、不再占事实段「手头惦记」的
// 第一顺位（批7 §7 观察的落点）。fired 的判定在器官侧 firedPros（双账），
// core 侧无法区分「已交付未回写」与「压根没响」——两者都已过期、都不该
// 再占 armed，统一以 expired_armed 归档；真要复活走 cancel 的反向人工操作。
export function archiveExpiredProspective(core, opts = {}) {
  const now = opts.at ? toDate(opts.at) : core._now();
  return core.store.updateJsonFile(core.store.paths.prospective, [], (items) => {
    const archived = [];
    for (const it of items) {
      if (!it || it.status !== 'armed') continue;
      if (!it.trigger || it.trigger.type !== 'time') continue;
      const atRaw = it.trigger.spec && it.trigger.spec.at;
      if (!atRaw || Number.isNaN(toDate(atRaw).getTime())) continue;
      if (toDate(atRaw) > now) continue;
      it.status = 'archived';
      it.archived_at = iso(now);
      it.archive_reason = 'expired_armed';
      archived.push({ pros_id: it.pros_id, created_at: it.created_at, content: it.content });
      core.audit('prospective_archived', { pros_id: it.pros_id, created_at: it.created_at, reason: 'expired_armed' });
    }
    return { archived, total: items.length };
  });
}

// ================= 前瞻影子评估（P1 #9a / grind43） =================
// 背景：driveTick 在生产无自动调用方（A18），event/person/topic 型条目登记了
// 也永不评估。转正（9b 真调 driveTick）之前先影子跑：对全部 armed 条目跑
// prospectiveHit，只记审计 + 计数——不改 status、不产意图、不写事件。本函数
// 是纯读 + 一次计数落盘，任何让它改账的实现都算越界。
// 计数载体：独立文件 prospective_shadow.json，走 updateJsonFile（锁内以盘面
// 为准新鲜读-改-写）。不进 store.state 的理由：state 合并对未知键以进程内存
// 为准（store._mergeDiskState），面板/插件两进程各持内存副本会互相覆盖；
// 独立文件无此问题，且面板经 driveView 直接可读。
// 窗口防重：距上次评估不足 min_interval_ms（默认 10 分钟）直接 skipped，
// 判定在计数落盘的锁内做——节拍重入、双进程同窗都不会重复计数同窗命中。
export function prospectiveShadowEval(core, opts = {}) {
  const now = opts.at ? toDate(opts.at) : core._now();
  const store = core.store;
  const minMs = typeof opts.min_interval_ms === 'number' ? opts.min_interval_ms : 10 * 60 * 1000;
  // 封存隔离与 driveTick 同口径：封存人物的条目不评估。
  const items = listProspective(store).filter((it) => it.status === 'armed' && !(it.person_id && store.isSealed('person', it.person_id)));
  const hits = [];
  for (const item of items) {
    if (prospectiveHit(core, item, now)) hits.push({ pros_id: item.pros_id, type: item.trigger.type });
  }
  let result = null;
  store.updateJsonFile(store.paths.prospectiveShadow,
    { runs: 0, total_hits: 0, last_at: null, last_armed: 0, last_hits: [], history: [] }, (s) => {
      if (!opts.force && s.last_at) {
        const elapsed = now.getTime() - toDate(s.last_at).getTime();
        if (elapsed >= 0 && elapsed < minMs) {
          result = { skipped: true, reason: 'within_window', last_at: s.last_at, runs: s.runs || 0, total_hits: s.total_hits || 0 };
          return store.SKIP_WRITE;
        }
      }
      s.runs = (s.runs || 0) + 1;
      s.total_hits = (s.total_hits || 0) + hits.length;
      s.last_at = iso(now);
      s.last_armed = items.length;
      s.last_hits = hits;
      s.history = [...(Array.isArray(s.history) ? s.history : []), { at: iso(now), armed: items.length, hits }].slice(-50);
      result = { skipped: false, at: iso(now), armed: items.length, hits, runs: s.runs, total_hits: s.total_hits };
      return result;
    });
  if (result && !result.skipped) {
    core.audit('prospective_shadow', { armed: result.armed, hit_count: hits.length, hits, ...(opts.via ? { via: opts.via } : {}) });
  }
  return result;
}

export function prospectiveShadowState(store) {
  return store.readJsonFile(store.paths.prospectiveShadow, null);
}

function prospectiveHit(core, item, now) {
  const spec = item.trigger.spec || {};
  const store = core.store;
  switch (item.trigger.type) {
    case 'time': return spec.at ? toDate(spec.at) <= now : false;
    case 'event': {
      const events = store.readAllEvents().filter((e) => toDate(e.recorded_at) >= toDate(item.created_at));
      if (spec.event_id) return events.some((e) => e.event_id === spec.event_id);
      if (spec.keyword) return events.some((e) => String(e.summary || '').includes(spec.keyword));
      return false;
    }
    case 'person': {
      const p = spec.person_id ? store.readPerson(spec.person_id) : null;
      return !!(p && p.last_interaction_at && toDate(p.last_interaction_at) > toDate(item.created_at));
    }
    case 'topic': {
      if (!spec.keyword) return false;
      return store.readAllEvents().some((e) => toDate(e.recorded_at) >= toDate(item.created_at) && String(e.summary || '').includes(spec.keyword));
    }
    case 'standing': return false; // 长期约定：无触发点，永不自动命中（只常驻简报/事实口径）
    default: return false;
  }
}

// ================= 驱动值与意图 =================
export function listIntentions(store) { return store.readJsonFile(store.paths.intentions, []); }

export function computeDrives(core, now) {
  const cfg = core.cfg;
  const at = now ? toDate(now) : core._now();
  const loops = listLoops(core.store).filter((l) => l.status === 'open');
  const tensions = loops.map((l) => ({ loop: l, tension: loopTension(l, cfg, at) }));
  const responsibility = tensions.length ? Math.max(...tensions.map((t) => t.tension)) : 0;
  const learning = loadLearning(core.store);
  const openGaps = learning.gaps.filter((g) => g.status === 'open').length;
  const curiosity = round3(clamp(openGaps * 0.2, 0, 1));
  let affinityDrive = 0, affinityRef = null;
  for (const p of core.store.listPeople()) {
    if (core.store.isSealed('person', p.person_id)) continue; // 封存隔离：不惦记封存的人
    if ((p.affinity || 0) < cfg.persona.high_affinity_threshold || !p.last_interaction_at) continue;
    const days = daysBetween(p.last_interaction_at, at);
    if (days >= 14) {
      const v = clamp(0.4 + 0.02 * (days - 14), 0, 1);
      if (v > affinityDrive) { affinityDrive = round3(v); affinityRef = { person_id: p.person_id, name: p.name, days: Math.floor(days) }; }
    }
  }
  return { responsibility: round3(responsibility), curiosity, affinity: affinityDrive,
    detail: { top_loop: tensions.sort((a, b) => b.tension - a.tension)[0] || null, open_gaps: openGaps, affinity_ref: affinityRef } };
}

// 安静时段兜底窗：config.yaml drive.quiet_hours 的整点固定窗（默认 23–8）。
// P1 #10 / A14 起它只是缺省回退，不是第二套定义：QQ 器官所在进程由器官经
// core.setQuietPredicate 注入弹性作息判定（qq.ts effectiveQuietWindow 是安静
// 窗的唯一定义源）；本函数只在没有器官谓词的进程（面板 / MCP / CLI）里生效。
// （旧名 inQuietHours 与器官侧同名异义，已改名消歧。）
function quietHoursFallback(cfg, now) {
  const { start, end } = cfg.drive.quiet_hours;
  if (start === end) return false;
  const h = toDate(now).getHours();
  return start < end ? (h >= start && h < end) : (h >= start || h < end);
}

// 安静判定唯一收口：有器官谓词 → 谓词为准（谓词抛错自动回退兜底窗，判定不卡死）；
// 无 → 兜底窗。drive 的放行判定与视图展示共用这一处，不许再各写一套。
export function quietNow(core, now) {
  const fn = core && core.quietPredicate;
  if (typeof fn === 'function') {
    try { return !!fn(toDate(now)); } catch { /* 谓词抛错回退兜底窗 */ }
  }
  return quietHoursFallback(core.cfg, now);
}

// 当前进程的安静口径来源（视图/排障用）：organ = 器官注入；config_fallback = 兜底窗。
export function quietSource(core) {
  return typeof (core && core.quietPredicate) === 'function' ? 'organ' : 'config_fallback';
}

// 意图内容分级（第 0 章在主动通道的落地）：只许普通级；受控级脱敏后放行；绝密直接拒绝生成。
function gradeIntentionText(core, text) {
  const cls = classifyText(text, core.cfg.guardian.controlled_mask_keep_last);
  if (cls.level === SECRET) return { ok: false, reason: '意图内容含绝密类别，拒绝生成（只记指针纪律）' };
  if (cls.level === CONTROLLED) return { ok: true, text: redactControlled(text, core.cfg.guardian.controlled_mask_keep_last).text, redacted: true };
  return { ok: true, text, redacted: false };
}

function makeIntention(core, draft, now, gate) {
  const graded = gradeIntentionText(core, draft.text);
  if (!graded.ok) return { rejected: graded.reason, text: draft.text };
  const authz = core.cfg.drive.authz[draft.category] || 'ask';
  const intention = { intention_id: nextId(core, 'intent', 'int'), type: draft.type, category: draft.category,
    authz, text: graded.text, redacted: !!graded.redacted, why: draft.why || [], ref: draft.ref || null,
    priority: draft.priority || 'normal', status: 'pending', disposition: null, suppressed_reason: null,
    dedupe_key: draft.dedupe_key || `${draft.type}:${draft.ref || ''}`, created_at: iso(now) };
  // 放行门：direct 不打扰直接放行；report/ask 受安静时段、专注模式、每日打扰上限约束
  if (authz === 'direct') intention.disposition = 'auto_ok';
  else if (gate.quiet) { intention.status = 'queued'; intention.suppressed_reason = 'quiet_hours'; }
  else if (gate.busy && intention.priority !== 'high') { intention.status = 'queued'; intention.suppressed_reason = 'attention_busy'; }
  else if (gate.interruptsToday >= core.cfg.drive.daily_interrupt_cap) { intention.status = 'queued'; intention.suppressed_reason = 'daily_interrupt_cap'; }
  else { intention.disposition = authz === 'ask' ? 'awaiting_owner' : 'surfaced'; gate.interruptsToday++; }
  return { intention };
}

// 驱动 tick：queued 复活重估 → 预期记忆命中 → 高优先意图；三驱动过阈 → 意图。返回本次生成/排队/拒绝/复活清单。
// 批4 / A1：tick 内含 prospective/intentions 两本账的读-改-写与多次序号分配，
// 整段在锁内串行（锁可重入，内层原语锁自动 no-op）。
export function driveTick(core, opts = {}) {
  return core.store.withLock(() => driveTickLocked(core, opts));
}

function driveTickLocked(core, opts = {}) {
  const cfg = core.cfg;
  const now = opts.at ? toDate(opts.at) : core._now();
  const store = core.store;
  const intentions = listIntentions(store);
  const gate = { quiet: quietNow(core, now), busy: getAttention(store).busy,
    interruptsToday: intentions.filter((i) => localDayKey(i.created_at) === localDayKey(now) && (i.disposition === 'surfaced' || i.disposition === 'awaiting_owner')).length };
  const generated = [], queued = [], rejected = [], fired = [], revived = [], rejectedPros = [];
  const pushResult = (r) => {
    if (!r) return;
    if (r.rejected) { rejected.push(r); return; }
    intentions.push(r.intention);
    (r.intention.status === 'queued' ? queued : generated).push(r.intention);
  };
  const hasOpen = (key) => intentions.some((i) => i.dedupe_key === key && (i.status === 'pending' || i.status === 'queued'));

  // 0) queued 复活段（P1 #11 / A7）：旧实现里 queued 是只进不出的死格——被安静
  // 时段/专注/打扰上限压住的意图永不重估，还占着 dedupe_key 堵住同题再生，
  // 「只排队」实际是永久丢弃。每拍先按当前闸口逐条重估：压制原因已消失的
  // 按其授权级放行（direct→auto_ok、ask→awaiting_owner、report→surfaced），
  // 放行即占用当日打扰计数（与新建意图同一本账，防复活潮绕过上限）；原因
  // 还在的保持 queued、下拍再议。未知/缺失压制原因按全闸口重估（保守口径）。
  for (const it of intentions) {
    if (it.status !== 'queued') continue;
    const authz = it.authz || cfg.drive.authz[it.category] || 'ask';
    if (authz === 'direct') {
      it.status = 'pending'; it.disposition = 'auto_ok'; it.suppressed_reason = null; it.revived_at = iso(now);
      revived.push(it); continue;
    }
    const reason = it.suppressed_reason || null;
    let pass;
    if (reason === 'quiet_hours') pass = !gate.quiet;
    else if (reason === 'attention_busy') pass = !gate.busy || it.priority === 'high';
    else if (reason === 'daily_interrupt_cap') pass = gate.interruptsToday < cfg.drive.daily_interrupt_cap;
    else pass = !gate.quiet && (!gate.busy || it.priority === 'high') && gate.interruptsToday < cfg.drive.daily_interrupt_cap;
    if (!pass) continue;
    // 具体原因虽已消失，仍要过其余闸口（与 makeIntention 同口径，不许借复活绕闸）
    if (reason !== 'quiet_hours' && gate.quiet) continue;
    if (reason !== 'attention_busy' && gate.busy && it.priority !== 'high') continue;
    if (reason !== 'daily_interrupt_cap' && gate.interruptsToday >= cfg.drive.daily_interrupt_cap) continue;
    it.status = 'pending'; it.disposition = authz === 'ask' ? 'awaiting_owner' : 'surfaced'; it.suppressed_reason = null; it.revived_at = iso(now);
    gate.interruptsToday++;
    revived.push(it);
  }

  // 1) 预期记忆触发检查
  // fired 时序（P1 #11 / A7）：先生成意图、成功才标 fired；内容被绝密分级
  // 拒绝时条目转 rejected 终态（落盘可见、不再评估），不再出现「约定已
  // fired 却无声消失」。批6 起新增约定在写入时已过扫描，此路主要兜住更早
  // 的存量条目与扫描口径变化。
  const pros = listProspective(store);
  let prosChanged = false;
  for (const item of pros) {
    if (item.status !== 'armed') continue;
    if (item.person_id && store.isSealed('person', item.person_id)) continue; // 封存隔离
    if (prospectiveHit(core, item, now)) {
      const r = makeIntention(core, { type: 'proposal', category: item.category || 'internal', priority: 'high',
        text: item.content, ref: item.pros_id, dedupe_key: `pros:${item.pros_id}`,
        why: [`预期记忆 ${item.pros_id} 的触发条件（${item.trigger.type}）已命中`] }, now, gate);
      if (r && r.rejected) {
        item.status = 'rejected'; item.rejected_at = iso(now); item.reject_reason = r.rejected; prosChanged = true;
        rejectedPros.push(item.pros_id);
        rejected.push(r);
      } else {
        item.status = 'fired'; item.fired_at = iso(now); prosChanged = true; fired.push(item.pros_id);
        pushResult(r);
      }
    }
  }
  if (prosChanged) store.writeJsonFile(store.paths.prospective, pros);

  // 2) 三驱动过阈生成意图
  const drives = computeDrives(core, now);
  const th = cfg.drive.intention_threshold;
  if (drives.responsibility >= th && drives.detail.top_loop) {
    const { loop, tension } = drives.detail.top_loop;
    const key = `loop:${loop.loop_id}`;
    if (!hasOpen(key)) pushResult(makeIntention(core, { type: 'proposal', category: loop.person_id ? 'outbound' : 'self_organize',
      text: `跟进未了事项：${loop.text}`, ref: loop.loop_id, dedupe_key: key,
      why: [`开放环路「${loop.text}」张力已达 ${tension}`, `责任驱动 ${drives.responsibility} ≥ 阈值 ${th}`] }, now, gate));
  }
  if (drives.curiosity >= th) {
    const learning = loadLearning(store);
    const gap = learning.gaps.find((g) => g.status === 'open');
    if (gap) {
      const key = `learn:${gap.gap_id}`;
      if (!hasOpen(key)) pushResult(makeIntention(core, { type: 'learn', category: 'learn',
        text: `学习缺口待补：${gap.question}`, ref: gap.gap_id, dedupe_key: key,
        why: [`未关学习缺口 ${drives.detail.open_gaps} 个`, `好奇驱动 ${drives.curiosity} ≥ 阈值 ${th}`] }, now, gate));
    }
  }
  if (drives.affinity >= th && drives.detail.affinity_ref) {
    const ref = drives.detail.affinity_ref;
    const key = `affinity:${ref.person_id}`;
    if (!hasOpen(key)) pushResult(makeIntention(core, { type: 'proposal', category: 'outbound',
      text: `已 ${ref.days} 天没联系 ${ref.name} 了，要不要问候一下近况`, ref: ref.person_id, dedupe_key: key,
      why: [`${ref.name} 好感度在高好感区且 ${ref.days} 天无互动`, `亲和驱动 ${drives.affinity} ≥ 阈值 ${th}`] }, now, gate));
  }

  // 本 tick 新生成的意图按事件优先级排序（10.5 节）：预期记忆命中的意图为 high→P1，其余 normal→P2。
  // 只排顺序——放行/压住已由 makeIntention 的授权、安静时段、专注、打扰上限决定，P1 在 quiet hours 照样 queued。
  const newOnes = [...generated, ...queued];
  if (newOnes.length > 1) {
    const ordered = orderByPriority(newOnes.map((i) => ({ ref: i, priority: i.priority === 'high' ? 'P1' : 'P2', at: i.created_at })), cfg.event_priority, now).map((m) => m.ref);
    const rank = new Map(ordered.map((it, idx) => [it.intention_id, idx]));
    const byRank = (a, b) => rank.get(a.intention_id) - rank.get(b.intention_id);
    generated.sort(byRank); queued.sort(byRank);
    const tailStart = intentions.length - newOnes.length;
    intentions.splice(tailStart, newOnes.length, ...intentions.slice(tailStart).sort(byRank));
  }

  store.writeJsonFile(store.paths.intentions, intentions);
  core.audit('drive_tick', { generated: generated.length, queued: queued.length, rejected: rejected.length, fired: fired.length,
    revived: revived.length, rejected_prospective: rejectedPros.length,
    drives: { responsibility: drives.responsibility, curiosity: drives.curiosity, affinity: drives.affinity } });
  return { at: iso(now), drives, generated, queued, rejected, fired_prospective: fired, revived, rejected_prospective: rejectedPros, quiet: gate.quiet, busy: gate.busy };
}

export function setIntentionStatus(core, intentionId, status) {
  return core.store.updateJsonFile(core.store.paths.intentions, [], (intentions) => {
    const it = intentions.find((i) => i.intention_id === intentionId);
    if (!it) return { error: `意图不存在：${intentionId}` };
    if (!['done', 'dismissed', 'pending'].includes(status)) return { error: `非法状态：${status}` };
    it.status = status;
    if (status === 'pending') { it.suppressed_reason = null; }
    core.audit('intention_status', { intention_id: intentionId, status });
    return { ok: true, intention: it };
  });
}

// ================= 主动学习 learning =================
// 本体侧职责：缺口记账、学习队列、按来源分级的沉淀、考试验收、能力清单更新。
// 真正的抓取与理解由宿主/器官执行后把材料交给 ingestLearned——本体不假装会上网。
export function loadLearning(store) {
  const l = store.readJsonFile(store.paths.learning, { gaps: [], queue: [], ingest_log: [] });
  return { gaps: l.gaps || [], queue: l.queue || [], ingest_log: l.ingest_log || [] };
}
function saveLearning(store, l) { store.writeJsonFile(store.paths.learning, l); }

export const GAP_SOURCES = ['failed_answer', 'corrected', 'new_entity', 'manual'];

// 批4 / A1：learning 整本账（gaps+queue+ingest_log）在锁内读-改-写。
export function recordGap(core, input = {}) {
  return core.store.withLock(() => recordGapLocked(core, input));
}

function recordGapLocked(core, input = {}) {
  const question = String(input.question || '').trim();
  if (!question) return { error: 'question 必填（不知道什么，要问得出来）' };
  // 批6 / A3：写入前秘密扫描（第 0 章）——缺口问题会经 learnQueryText 原样出网，
  // 绝密问题一旦落盘迟早外发，故整条拒绝、只记指针；受控脱敏落盘（出网的也只会是
  // 脱敏版）、原文进 vault（键 = gap_id）。
  const cls = classifyText([question, input.topic || ''].filter(Boolean).join('\n'), core.cfg.guardian.controlled_mask_keep_last);
  if (cls.level === SECRET) return core._secretBlock(cls.secrets.map((s) => s.category), 'recordGap');
  const red = cls.level === CONTROLLED ? redactControlled(question, core.cfg.guardian.controlled_mask_keep_last) : null;
  const storedQuestion = red ? red.text : question;
  const source = GAP_SOURCES.includes(input.source) ? input.source : 'manual';
  const l = loadLearning(core.store);
  const now = core._now();
  const gap = { gap_id: nextId(core, 'gap', 'gap'), question: storedQuestion, topic: input.topic || null, source,
    status: 'open', created_at: iso(now), closed_at: null, exam: null };
  const item = { item_id: nextId(core, 'learn', 'learn'), gap_id: gap.gap_id, goal: storedQuestion,
    motive: source, source_plan: input.source_plan || [], status: 'queued', created_at: iso(now) };
  l.gaps.push(gap); l.queue.push(item);
  saveLearning(core.store, l);
  if (red) core.store.vaultPut(gap.gap_id, { gap_id: gap.gap_id, question_original: question, spans: red.spans });
  core.audit('learn_gap', { gap_id: gap.gap_id, source });
  return { ok: true, gap, queue_item: item };
}

export const SOURCE_TIERS = ['owner', 'authoritative', 'community'];

export function listCandidates(store) { return store.readJsonlFile(store.paths.semanticCandidates); }

// 沉淀：按来源分级定初始置信，分流到语义候选 / 程序候选 / 世界观候选。
// 批4 / A1：预算口径读 learning、末尾回写 learning，整段锁内串行防丢账。
export function ingestLearned(core, input = {}) {
  return core.store.withLock(() => ingestLearnedLocked(core, input));
}

function ingestLearnedLocked(core, input = {}) {
  const store = core.store, cfg = core.cfg;
  const tier = input.source_tier;
  if (!SOURCE_TIERS.includes(tier)) return { error: `source_tier 须为 ${SOURCE_TIERS.join(' / ')}` };
  const kind = input.kind || 'fact';
  if (!['fact', 'procedure', 'belief'].includes(kind)) return { error: `未知沉淀类别：${kind}` };
  // 领域标记（grind23 / ISOLATION.md）：fact/procedure 候选带 domain 透传到晋升后的
  // 事实；belief 走世界观通道不打 domain（观点塑人格是设计内行为，不隔离）。
  const domain = ['life', 'finance', 'fiction', 'world', 'self'].includes(input.domain) ? input.domain : 'life';
  // 封存隔离：来源指向已封存对象时，提炼被隔离
  if (input.source_ref && (store.isSealed('person', input.source_ref) || store.isSealed('fact', input.source_ref) || store.isSealed('event', input.source_ref))) {
    return { error: '来源已封存，提炼被隔离（封存 = 全管线隔离）' };
  }
  const now = core._now();
  const l = loadLearning(store);
  const usedToday = l.ingest_log.filter((e) => localDayKey(e.at) === localDayKey(now)).length;
  if (usedToday >= cfg.learning.daily_budget) return { error: `今日学习沉淀预算已用完（${usedToday}/${cfg.learning.daily_budget}），明天再学——体力也是成本` };
  const confidence = cfg.learning.source_confidence[tier];
  const candId = nextId(core, 'cand', 'cand');
  let result;
  if (kind === 'belief') {
    // 世界观候选：走 worldview 通道（学习来源强制 candidate，见 state.addBelief）
    const beliefText = String(input.text || input.proposition || '').trim();
    if (!beliefText) return { error: 'belief 类沉淀须给 text/proposition' };
    // 批6 / A3：belief 分支补绝密预检——与 fact/procedure 两分支同口径在此拦截
    // （context 同为 learning-ingest）；受控级脱敏由 addBelief 本体统一处置，
    // 本层不再重复脱敏（防二次打码）。
    const clsB = classifyText(beliefText, cfg.guardian.controlled_mask_keep_last);
    if (clsB.level === SECRET) return core._secretBlock(clsB.secrets.map((s) => s.category), 'learning-ingest');
    const r = addBelief(core, { proposition: beliefText, topic: input.topic || '未分类', stance: input.stance || 'neutral',
      confidence, evidence: input.evidence || [], source_type: 'learning' });
    if (r.error) return r;
    // addBelief 本体扫描命中绝密（如绝密藏在 evidence 里）时透传拦截结果，不记沉淀账
    if (r.status === 'secret_blocked') return r;
    result = { via: 'worldview', belief: r.belief };
  } else if (kind === 'procedure') {
    const text = String(input.text || '').trim();
    if (!text) return { error: 'procedure 类沉淀须给 text（方法步骤）' };
    const cls = classifyText(text, cfg.guardian.controlled_mask_keep_last);
    if (cls.level === SECRET) return core._secretBlock(cls.secrets.map((s) => s.category), 'learning-ingest');
    const body = cls.level === CONTROLLED ? redactControlled(text, cfg.guardian.controlled_mask_keep_last).text : text;
    writeFileSync(join(store.paths.procedural, 'candidates', `${candId}.md`), `# 学习沉淀（候选）：${input.topic || '未命名方法'}\n\n${body}\n\n> 来源分级：${tier}（初始置信 ${confidence}）；试过有效才晋升正式区。\n`);
    const cand = { cand_id: candId, kind, domain, file: `candidates/${candId}.md`, topic: input.topic || null,
      confidence, source_tier: tier, source_ref: input.source_ref || null, status: 'candidate', at: iso(now), gap_id: input.gap_id || null };
    store.appendJsonlFile(store.paths.semanticCandidates, cand);
    result = { candidate: cand };
  } else {
    const f = input.fact || {};
    const text = `${f.subject || ''} ${f.predicate || ''} ${f.object || ''} ${input.text || ''}`;
    if (!String(f.subject || input.text || '').trim()) return { error: 'fact 类沉淀须给 fact{subject,predicate,object} 或 text' };
    const cls = classifyText(text, cfg.guardian.controlled_mask_keep_last);
    if (cls.level === SECRET) return core._secretBlock(cls.secrets.map((s) => s.category), 'learning-ingest');
    const cand = { cand_id: candId, kind, domain, subject: String(f.subject || input.topic || ''), predicate: String(f.predicate || 'note'),
      object: cls.level === CONTROLLED ? redactControlled(String(f.object || input.text || ''), cfg.guardian.controlled_mask_keep_last).text : String(f.object || input.text || ''),
      confidence, source_tier: tier, source_ref: input.source_ref || null, status: 'candidate', at: iso(now), gap_id: input.gap_id || null };
    store.appendJsonlFile(store.paths.semanticCandidates, cand);
    result = { candidate: cand };
  }
  l.ingest_log.push({ at: iso(now), cand_id: candId, kind, source_tier: tier });
  saveLearning(store, l);
  core.audit('learn_ingest', { cand_id: candId, kind, source_tier: tier, confidence });
  return { ok: true, cand_id: candId, confidence, ...result };
}

// 候选晋升（语义候选 → 正式事实，仍走 core.addFact 的扫描与落盘纪律）
// 批4 / A1：候选表读-改-写回与 addFact 在同一锁内，防两进程同晋升一条候选。
export function promoteCandidate(core, candId, opts = {}) {
  return core.store.withLock(() => promoteCandidateLocked(core, candId, opts));
}

function promoteCandidateLocked(core, candId, opts = {}) {
  const store = core.store;
  const cands = listCandidates(store);
  const cand = cands.find((c) => c.cand_id === candId);
  if (!cand) return { error: `候选不存在：${candId}` };
  if (cand.status === 'promoted') return { error: `候选 ${candId} 已晋升` };
  if (cand.kind !== 'fact') return { error: `只有 fact 类候选可经此晋升（${cand.kind} 类走各自通道）` };
  const r = core.addFact({ subject: cand.subject, predicate: cand.predicate, object: cand.object, domain: cand.domain,
    sources: [`learn:${cand.cand_id}`], inferred: true });
  if (r.status !== 'added') return r;
  cand.status = 'promoted'; cand.promoted_fact_id = r.fact.fact_id; cand.promoted_at = iso(core._now());
  store.rewriteJsonlFile(store.paths.semanticCandidates, cands);
  core.audit('learn_promote', { cand_id: candId, fact_id: r.fact.fact_id });
  return { ok: true, cand_id: candId, fact: r.fact };
}

// 学习沉淀结算（夜间流水线一步）：高置信（≥0.8，即主人/权威来源）的语义候选自动晋升；社区来源留候选等验证。
export function settleLearning(core, opts = {}) {
  const cands = listCandidates(core.store).filter((c) => c.status === 'candidate' && c.kind === 'fact' && c.confidence >= 0.8);
  const promoted = [];
  for (const c of cands) {
    const r = promoteCandidate(core, c.cand_id, opts);
    if (r.ok) promoted.push({ cand_id: c.cand_id, fact_id: r.fact.fact_id });
  }
  core.audit('learn_settle', { promoted: promoted.length });
  return { promoted, remaining_candidates: listCandidates(core.store).filter((c) => c.status === 'candidate').length };
}

// 考试回填：拿新知识回头答原题——答对关缺口、更新能力清单；答错缺口保持开放。
// 批4 / A1：learning + capabilities 两本账在同一锁内更新。
export function examResult(core, input = {}) {
  return core.store.withLock(() => examResultLocked(core, input));
}

function examResultLocked(core, input = {}) {
  const store = core.store;
  const l = loadLearning(store);
  const gap = l.gaps.find((g) => g.gap_id === input.gap_id);
  if (!gap) return { error: `缺口不存在：${input.gap_id}` };
  const now = core._now();
  const passed = !!input.passed;
  gap.exam = { passed, note: input.note || null, at: iso(now) };
  if (passed) {
    gap.status = 'closed'; gap.closed_at = iso(now);
    const item = l.queue.find((q) => q.gap_id === gap.gap_id);
    if (item) item.status = 'done';
    const caps = store.readJsonFile(store.paths.capabilities, { skills: [] });
    const name = gap.topic || gap.question;
    const existing = caps.skills.find((s) => s.name === name);
    if (existing) { existing.via = 'exam_passed'; existing.updated_at = iso(now); }
    else caps.skills.push({ name, via: 'exam_passed', updated_at: iso(now) });
    store.writeJsonFile(store.paths.capabilities, caps);
  }
  saveLearning(store, l);
  core.audit('learn_exam', { gap_id: gap.gap_id, passed });
  return { ok: true, gap, capabilities_updated: passed };
}

// 对外查询词生成（隐私红线）：只出缺口的问题文本本身——不拼接任何人物名、事实、情节。
// 理由：出去学习时搜的是"问题"，不是主人的数据（第 0 章在学习通道的落地）。
export function learnQueryText(core, gapId) {
  const l = loadLearning(core.store);
  const gap = l.gaps.find((g) => g.gap_id === gapId);
  if (!gap) return { error: `缺口不存在：${gapId}` };
  // 批6 / A3 纵深防线：出网前再扫一道，护住本批之前已落盘的存量问题——绝密不出网
  // （只记指针纪律在出口同样生效），受控脱敏后出网。正常问题原样返回，行为不变。
  const cls = classifyText(gap.question, core.cfg.guardian.controlled_mask_keep_last);
  if (cls.level === SECRET) return { error: '缺口问题含绝密类别，拒绝生成外查词（第 0 章：绝密不出网）', gap_id: gapId };
  if (cls.level === CONTROLLED) return { gap_id: gapId, query: redactControlled(gap.question, core.cfg.guardian.controlled_mask_keep_last).text, redacted: true };
  return { gap_id: gapId, query: gap.question };
}

// 驱动页聚合视图
export function driveView(core) {
  const now = core._now();
  const cfg = core.cfg;
  const learning = loadLearning(core.store);
  return {
    drives: computeDrives(core, now),
    threshold: cfg.drive.intention_threshold,
    quiet_now: quietNow(core, now),
    quiet_source: quietSource(core),
    quiet_hours: cfg.drive.quiet_hours,
    daily_interrupt_cap: cfg.drive.daily_interrupt_cap,
    authz: cfg.drive.authz,
    loops: listLoops(core.store).map((l) => ({ ...l, tension_now: loopTension(l, cfg, now) })),
    intentions: listIntentions(core.store).slice().reverse(),
    prospective: listProspective(core.store).slice().reverse(),
    prospective_shadow: prospectiveShadowState(core.store),
    learning: { gaps: learning.gaps.slice().reverse(), queue: learning.queue.slice().reverse(),
      open_gaps: learning.gaps.filter((g) => g.status === 'open').length,
      budget_today: { used: learning.ingest_log.filter((e) => localDayKey(e.at) === localDayKey(now)).length, limit: cfg.learning.daily_budget } },
  };
}
