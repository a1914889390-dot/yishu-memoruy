// 遗忘律 v1（N7 片 1 · A 件，设计稿 N7P1-BORROW-DESIGN §3）：情节记忆的衰减
// 不再只有一条 stability 曲线——每条情节维护三个派生通道：
//   D 细节度（原文/细节还在多少）、S 意义度（这件事还算不算数）、
//   E 情绪残留（当时的感觉还剩多少，带符号）。
// 三通道各自指数衰减，半衰期结构约束 H_D(21d) < H_S(120d) < H_E(240d)：
// 细节先淡、意义长存、情绪残留最久——「忘了细节但记得这件事重要、当时很
// 难受」是这条律要产出的涌现形态（E 高 D 低 → emergence 标记）。
// 分工（设计 §3.3，叠加不替换）：
//   - 巩固队列管入账晋升（consolidate.js，不动）；
//   - 本律只算值：影子模式落 data/forget-shadow.json 对账，零行为变化；
//   - law_enabled 后才回写 ev.decay 并接召回（retrieval 混入 R）、才执行
//     可逆的「摘要降级」（D 跌破细节线：summary 换短版、原文存 summary_full）；
//   - 删除的手仍只有 A24（forget.js）：S/D 双跌破线只打 delete_candidate
//     标记，本律永不删除、永不封存。
// 派生量存锚点 + 读时重算：本模块全部纯函数（now 由参数给），夜间批算把
// 当晚快照落影子文件/回写事件；interf（干扰）只许夜间批算（要全库密度），
// 读时重算不含 interf（以最近一次批算落盘值为准，缺省 0）。
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { iso, toDate, writeFileAtomic, clamp } from './util.js';

const round4 = (v) => Math.round(v * 10000) / 10000;
const DAY_MS = 86400000;

function daysBetween(a, b) {
  return Math.max(0, (toDate(b).getTime() - toDate(a).getTime()) / DAY_MS);
}

// 入账情绪强度：事件 affect.intensity；无 affect 记录时以门控分（gate.score）
// 代偿并打 emo_proxy 标（设计 §3.1：无记录以 importance 代偿——本仓事件无
// 独立 importance 字段，门控综合分即其入账重要度口径）。
export function eventEmo(ev) {
  const a = ev && ev.affect && typeof ev.affect === 'object' ? ev.affect : null;
  if (a && typeof a.intensity === 'number') {
    return { intensity: clamp(a.intensity, 0, 1), valence: typeof a.valence === 'number' ? clamp(a.valence, -1, 1) : 0, proxy: false };
  }
  const g = ev && ev.gate && typeof ev.gate.score === 'number' ? clamp(ev.gate.score, 0, 1) : 0.4;
  return { intensity: g, valence: 0, proxy: true };
}

// 巩固计次（v1 口径）：已过巩固点（事件序号 ≤ last_consolidated）记 1 次；
// 「被想起次数」暂无逐事件落盘计数（检索不落逐条召回账），缺省 0——批算时
// 若事件带 decay.recalls（未来接线）一并计入。此为已知 v1 口径，报告已注。
export function eventCons(ev, lastConsolSeq = 0) {
  let n = 0;
  const m = /^ev_(\d+)$/.exec(String((ev && ev.event_id) || ''));
  if (m && lastConsolSeq > 0 && Number(m[1]) <= lastConsolSeq) n += 1;
  if (ev && ev.decay && typeof ev.decay.recalls === 'number') n += Math.max(0, Math.floor(ev.decay.recalls));
  return n;
}

// 三通道派生（纯函数）：ev + now + cfg.forget + {interf, lastConsolSeq, cue}
// → {D, S, E, R, half: {d, s, e}, emo_proxy, emergence, delete_candidate}
// cue = 近期被想起加成量（0..cue_boost，由调用方按「近 7 天被召回」给；
// 夜间批算无实时 cue 上下文，恒 0——cue 只在读时/召回时生效，不落盘）。
export function decayChannels(ev, now, cfgF = {}, opts = {}) {
  const f = cfgF || {};
  const hd0 = num(f.half_detail_days, 21), hs0 = num(f.half_meaning_days, 120), he0 = num(f.half_emotion_days, 240);
  const age = daysBetween(ev.event_at || ev.recorded_at, now);
  const emo = eventEmo(ev);
  // 情绪加成：强度过线部分线性放大半衰期（浓情绪记得久），三通道同吃。
  const emoMin = num(f.emo_intensity_min, 0.6);
  const emoFactor = emo.intensity >= emoMin
    ? 1 + num(f.emo_boost, 0.35) * Math.min(1, (emo.intensity - emoMin) / Math.max(1e-9, 1 - emoMin))
    : 1;
  // 巩固加成：只给意义通道（被反复巩固的是「这件事算数」，不是细节复活）。
  const cons = Math.min(num(f.cons_cap, 5), eventCons(ev, opts.lastConsolSeq || 0));
  const consFactor = 1 + num(f.cons_boost, 0.12) * cons;
  // 干扰折损：夜间批算给的密度值（0..interf_max），三通道同吃。
  const interf = clamp(typeof opts.interf === 'number' ? opts.interf : (ev.decay && typeof ev.decay.interf === 'number' ? ev.decay.interf : 0), 0, num(f.interf_max, 0.25));
  const interfFactor = 1 - interf;
  const hd = hd0 * emoFactor * interfFactor;
  const hs = hs0 * emoFactor * consFactor * interfFactor;
  const he = he0 * emoFactor * interfFactor;
  const D = Math.pow(0.5, age / Math.max(1e-9, hd));
  const S = Math.pow(0.5, age / Math.max(1e-9, hs));
  const E = emo.valence * Math.pow(0.5, age / Math.max(1e-9, he));
  const cue = clamp(typeof opts.cue === 'number' ? opts.cue : 0, 0, num(f.cue_boost, 0.2));
  const R = clamp(num(f.w_meaning, 0.45) * S + num(f.w_emotion, 0.3) * Math.abs(E) + num(f.w_detail, 0.25) * D + cue, 0, 1);
  const emergence = Math.abs(E) >= num(f.emerge_e, 0.55) && D < num(f.emerge_d, 0.3);
  const deleteCandidate = S < num(f.meaning_line, 0.2) && D < num(f.detail_line, 0.15)
    && ev.pinned !== true && ev.grave !== true;
  return {
    D: round4(D), S: round4(S), E: round4(E), R: round4(R),
    half: { d: round4(hd), s: round4(hs), e: round4(he) },
    interf: round4(interf), cons, emo_proxy: emo.proxy,
    emergence, delete_candidate: deleteCandidate,
    age_days: round4(age),
  };
}

function num(v, dflt) { return typeof v === 'number' && Number.isFinite(v) ? v : dflt; }

// 干扰批算：同 domain（context 优先、缺省 organ）且 actors 有交集的事件，在
// 近邻窗内扎堆 → 密度映射到 [0, interf_max]。密度口径：对每条事件数其窗内
// 近邻数 n，interf = interf_max × n/(n+4)（4 个近邻达半幅，渐近不爆）。
// 全库 O(N×窗内) 以事件时间排序 + 双指针实现，避免 O(N²) 全扫。
export function computeInterf(events, cfgF = {}) {
  const f = cfgF || {};
  const winMs = num(f.interf_neighbor_days, 7) * DAY_MS;
  const maxI = num(f.interf_max, 0.25);
  const key = (ev) => `${ev.context || ev.organ || ''}`;
  const sorted = [...events].sort((a, b) => toDate(a.event_at || a.recorded_at).getTime() - toDate(b.event_at || b.recorded_at).getTime());
  const out = new Map();
  let left = 0;
  for (let i = 0; i < sorted.length; i++) {
    const ev = sorted[i];
    const t = toDate(ev.event_at || ev.recorded_at).getTime();
    while (left < i && t - toDate(sorted[left].event_at || sorted[left].recorded_at).getTime() > winMs) left++;
    let n = 0;
    const actors = new Set(ev.actors || []);
    for (let j = left; j < i; j++) {
      const o = sorted[j];
      if (key(o) !== key(ev)) continue;
      if ((o.actors || []).some((a) => actors.has(a))) n++;
    }
    out.set(ev.event_id, round4(maxI * (n / (n + 4))));
  }
  return out;
}

// 夜间批算（consolidate 成功后顺带调；独立函数、不进 preview/apply 语义）：
// 影子开 → 写 data/forget-shadow.json（每条 {D,S,E,R,interf,emergence,
// delete_candidate} + 汇总计数）；律开 → 另把 decay 锚点回写事件月卷
// （整卷重写、行序不变、payload_ref 行号不变，仍走 invalidateEventCaches
// 纪律）并对 D 跌破细节线的事件做可逆摘要降级。
// 返回汇总（供调用方落日志/面板）：{total, written, degraded, candidates, emerged, shadow}
export function decayNightlyRecompute(core, opts = {}) {
  const cfgF = (core.cfg && core.cfg.forget) || {};
  const shadowOn = cfgF.shadow_enabled !== false;
  const lawOn = cfgF.law_enabled === true;
  if (!shadowOn && !lawOn) return { skipped: 'forget-off' };
  const now = opts.at ? toDate(opts.at) : core._now();
  const store = core.store;
  const events = store.readAllEvents().filter((e) => e && e.event_id && e.unverified !== true);
  const lastConsolSeq = seqOf(store.state && store.state.last_consolidated_event_id);
  const interfMap = computeInterf(events, cfgF);
  const entries = {};
  let degraded = 0, candidates = 0, emerged = 0;
  const changedByFile = new Map(); // file -> Map(event_id -> mutator)
  for (const ev of events) {
    const ch = decayChannels(ev, now, cfgF, { interf: interfMap.get(ev.event_id) || 0, lastConsolSeq });
    entries[ev.event_id] = { D: ch.D, S: ch.S, E: ch.E, R: ch.R, interf: ch.interf, emergence: ch.emergence, delete_candidate: ch.delete_candidate, emo_proxy: ch.emo_proxy };
    if (ch.delete_candidate) candidates++;
    if (ch.emergence) emerged++;
    if (!lawOn) continue;
    // 律开才回写：decay 锚点 + 摘要降级（可逆）。已降级的不重复降级；
    // R 回升过线不自动恢复摘要（恢复是 A24/人工面的事，自动恢复会抖动）。
    const needDecayWrite = !ev.decay
      || Math.abs((ev.decay.r || 0) - ch.R) >= 0.01
      || Math.abs((ev.decay.interf || 0) - ch.interf) >= 0.01;
    const needDegrade = ch.D < num(cfgF.detail_line, 0.15)
      && ev.pinned !== true && ev.grave !== true
      && typeof ev.summary === 'string' && ev.summary.length > 48 && !ev.summary_degraded;
    if (!needDecayWrite && !needDegrade) continue;
    const file = store.episodicFile(ev.recorded_at);
    if (!changedByFile.has(file)) changedByFile.set(file, new Map());
    changedByFile.get(file).set(ev.event_id, (row) => {
      row.decay = { d: ch.D, s: ch.S, e: ch.E, r: ch.R, interf: ch.interf, at: iso(now) };
      if (needDegrade && typeof row.summary === 'string' && row.summary.length > 48 && !row.summary_degraded) {
        row.summary_full = row.summary;
        row.summary = `${row.summary.slice(0, 40)}…`;
        row.summary_degraded = true;
        degraded++;
      }
    });
  }
  let written = 0;
  if (lawOn) {
    for (const [file, muts] of changedByFile) {
      try {
        const lines = readFileSync(file, 'utf8').split('\n').filter((l) => l.trim());
        const rows = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } });
        let touched = false;
        rows.forEach((row, i) => {
          if (!row || !muts.has(row.event_id)) return;
          muts.get(row.event_id)(row);
          // 行序不变 → 行号不变；仍按纪律同步 payload_ref 后缀（防卷内历史错位）
          if (typeof row.payload_ref === 'string') row.payload_ref = row.payload_ref.replace(/#L\d+$/, `#L${i + 1}`);
          touched = true; written++;
        });
        if (touched) {
          writeFileAtomic(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
          store.invalidateEventCaches(basename(file), file);
        }
      } catch { /* 单卷失败不拦整批：影子文件仍落盘，下晚重试 */ }
    }
  }
  if (shadowOn || lawOn) {
    try {
      writeFileAtomic(store.paths.forgetShadow, JSON.stringify({
        at: iso(now), mode: lawOn ? 'law' : 'shadow', total: events.length,
        delete_candidates: candidates, emerged, degraded, entries,
      }, null, 2));
    } catch { /* 影子落盘失败不反噬巩固主流程 */ }
  }
  return { total: events.length, written, degraded, candidates, emerged, shadow: shadowOn && !lawOn };
}

function seqOf(id) {
  const m = /^ev_(\d+)$/.exec(String(id || ''));
  return m ? Number(m[1]) : 0;
}

// 读影子/律快照（面板与自测用）：无文件返回 null。
export function readForgetShadow(store) {
  try {
    if (!existsSync(store.paths.forgetShadow)) return null;
    return JSON.parse(readFileSync(store.paths.forgetShadow, 'utf8'));
  } catch { return null; }
}
