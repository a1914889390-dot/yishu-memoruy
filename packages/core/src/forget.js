// 一键遗忘 · 级联真删除（P3 #14 / A24 + COMPARE P7 定案）
// 第 0 章给「一键遗忘」留了位置，但施工前全仓只有封存（sealed 索引）与边角
// 删除（removeTomEntry/removeGroup/deleteIdea）——事实/事件/人物没有任何
// 硬删除函数，这正是面板一直没有删除按钮的根源：没有可调的删除面。
// 本模块补 core 级联真删除：目标本体删净 + 全部落点连带清理 + 墓碑记账。
// 纪律：
//   - 墓碑只记 id/类别/时刻/原因/级联计数，零内容（第 0 章：删要留账，
//     账不留内容）；审计同口径。
//   - 入口只给主人面（CLI + 两面板 API）：删除是主人的决定，不给她自删
//     记忆的工具面（与 A8「awaiting_owner 不代发」同源的权限意识）。
//   - 全程 store.withLock；整表读-改-写在锁内完成。
// 落点清单（COMPARE P7 + 本片实读增补，逐项在本文件内对应实现）：
//   情节月卷（整卷重写 + 保留行 payload_ref 行号修正）/ vault 密文 /
//   buffer 暂存行 / sealed 索引 / 人物页 tom 引用条目 / prospective 引用
//   条目 / facts.sources 来源摘除 / 预览文件（未应用整份作废、已应用抹除
//   相关草案与派生对账文本、渲染 md 删除）/ affinity 流水 / 人物页本体。
// 明确不在级联内（定案，见 P3-14-REPORT）：beliefs 本体（有自己的生命
// 周期，sources 是 id 引用非内容）、mood 数值流水（无文本无事件引用）、
// 以被删人为主体的事实（须逐条 forget fact 点名，不搞按名字模糊连坐）。
import { existsSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join, basename } from 'node:path';
import { iso, toDate, readJsonl, writeFileAtomic } from './util.js';

const pad4 = (n) => String(n).padStart(4, '0');

// evAnchor：删 event 时被删事件的 summary 前 80 字——derived_conflicts 没有
// 事件 id 字段，其 conflict_anchor 正是「冲突事实首个来源事件 summary 的
// slice(0,80)」原文摘录（extractDrafts 生成口径），故按精确字符串相等匹配，
// 不做模糊文本匹配。
function scrubPreviews(store, kind, id, at, cascade, evAnchor = '') {
  let files = [];
  try { files = readdirSync(store.paths.previews).filter((f) => f.endsWith('.json')); } catch { files = []; }
  for (const f of files) {
    const jf = join(store.paths.previews, f);
    let p;
    try { p = JSON.parse(readFileSync(jf, 'utf8')); } catch { continue; } // 坏档跳过，同 listPreviewFiles 口径
    const drafts = Array.isArray(p.fact_drafts) ? p.fact_drafts : [];
    const dconfs = Array.isArray(p.derived_conflicts) ? p.derived_conflicts : [];
    const anchorHit = (c) => !!(c && evAnchor && c.conflict_anchor && c.conflict_anchor === evAnchor);
    if (!p.applied_at && !p.superseded_at) {
      // 未应用预览：范围/草案引用了被删对象 → 整份作废（打洞的预览不许再被 apply）
      const hit = kind === 'fact'
        ? drafts.some((d) => d && d.conflict_with === id) || dconfs.some((c) => c && c.conflict_fact_id === id)
        : drafts.some((d) => (d.sources || []).includes(id)) || dconfs.some(anchorHit);
      if (hit) {
        p.superseded_at = iso(at);
        p.superseded_reason = 'forget_cascade';
        writeFileAtomic(jf, JSON.stringify(p, null, 2));
        cascade.previews_superseded += 1;
      }
      continue;
    }
    if (p.applied_at) {
      // 已应用预览是巩固档案：只抹与被删对象直接相关的文本，账由墓碑代偿。
      let changed = false;
      if (kind === 'fact') {
        const kept = dconfs.filter((c) => !(c && c.conflict_fact_id === id));
        if (kept.length !== dconfs.length) { p.derived_conflicts = kept; cascade.preview_conflicts_removed += dconfs.length - kept.length; changed = true; }
        const added = (p.apply_result && Array.isArray(p.apply_result.facts_added)) ? p.apply_result.facts_added : null;
        if (added && added.includes(id)) {
          const idx = added.indexOf(id);
          p.apply_result.facts_added = added.filter((x) => x !== id);
          // apply_result.facts_added 与 fact_drafts 按 apply 处理顺序同序（applyDrafts
          // 逐草案顺序 push）——同下标摘草案；下标越界则只摘账面 id。
          if (idx >= 0 && idx < drafts.length) p.fact_drafts = drafts.filter((_, i) => i !== idx);
          cascade.preview_drafts_removed += 1;
          changed = true;
        }
      } else {
        const keptD = drafts.filter((d) => !(d && (d.sources || []).includes(id)));
        if (keptD.length !== drafts.length) { p.fact_drafts = keptD; cascade.preview_drafts_removed += drafts.length - keptD.length; changed = true; }
        const keptC = dconfs.filter((c) => !anchorHit(c));
        if (keptC.length !== dconfs.length) { p.derived_conflicts = keptC; cascade.preview_conflicts_removed += dconfs.length - keptC.length; changed = true; }
      }
      if (changed) {
        writeFileAtomic(jf, JSON.stringify(p, null, 2));
        const md = join(store.paths.previews, f.replace(/\.json$/, '.md'));
        if (existsSync(md)) { try { unlinkSync(md); } catch { /* md 是渲染视图，删不掉不回滚 */ } }
        cascade.previews_scrubbed += 1;
      }
    }
  }
}

function dropSealed(store, kind, id, cascade) {
  const key = kind === 'event' ? 'events' : kind === 'fact' ? 'facts' : 'people';
  const idx = store.readSealedIndex();
  const before = (idx[key] || []).length;
  idx[key] = (idx[key] || []).filter((x) => x !== id);
  if (idx[key].length !== before) { store.writeSealedIndex(idx); cascade.sealed_removed += 1; }
}

function dropProspective(store, pred, cascade) {
  // updateJsonFile 的 mutator 语义：写回的是被原地修改的原对象，返回值只是
  // 业务结果——必须原地删（同 removeGroup 的 splice 先例），返回新数组无效。
  store.updateJsonFile(store.paths.prospective, [], (rows) => {
    const before = rows.length;
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i] && pred(rows[i])) rows.splice(i, 1);
    cascade.prospective_removed += before - rows.length;
    return rows.length;
  });
}

export function forgetEntity(core, input = {}) {
  const store = core.store;
  const kind = String(input.kind || '');
  const id = String(input.id || '');
  const reason = String(input.reason || 'owner_request').slice(0, 120);
  const at = input.at ? toDate(input.at) : core._now();
  if (!['fact', 'event', 'person'].includes(kind)) return { error: `kind 只支持 fact/event/person，收到：${kind || '(空)'}` };
  if (!id) return { error: 'id 必填' };
  return store.withLock(() => {
    const cascade = { facts_removed: 0, events_removed: 0, people_removed: 0, vault_removed: 0,
      buffer_removed: 0, sealed_removed: 0, tom_entries_removed: 0, prospective_removed: 0,
      fact_sources_scrubbed: 0, affinity_removed: 0, previews_superseded: 0, previews_scrubbed: 0,
      preview_drafts_removed: 0, preview_conflicts_removed: 0 };

    if (kind === 'fact') {
      const facts = store.readFacts();
      const target = facts.find((f) => f.fact_id === id);
      if (!target) return { error: `事实不存在：${id}` };
      store.rewriteFacts(facts.filter((f) => f.fact_id !== id));
      cascade.facts_removed = 1;
      // 其他事实的 superseded_by 悬空 id 保留作史（双时态 valid_to 已落，
      // 旧事实不自动复活）；beliefs 本体不在级联内（见文件头定案）。
      scrubPreviews(store, 'fact', id, at, cascade);
      dropSealed(store, 'fact', id, cascade);
    }

    if (kind === 'event') {
      const target = store.readAllEvents().find((e) => e.event_id === id);
      if (!target) return { error: `事件不存在：${id}` };
      // 1) 情节月卷整卷重写：删行 + 保留行 payload_ref 行号同步修正
      //    （#8a 的 verbatim 回溯按 payload_ref 定位原文，行号不许留错位）。
      const file = store.episodicFile(target.recorded_at);
      const rows = readJsonl(file).filter((e) => e.event_id !== id);
      rows.forEach((e, i) => {
        if (typeof e.payload_ref === 'string') e.payload_ref = e.payload_ref.replace(/#L\d+$/, `#L${i + 1}`);
      });
      writeFileAtomic(file, rows.map((e) => JSON.stringify(e)).join('\n') + (rows.length ? '\n' : ''));
      store.invalidateEventCaches(basename(file), file);
      cascade.events_removed = 1;
      // 2) 受控级原文密文
      const vf = join(store.paths.vault, `${id}.json`);
      if (existsSync(vf)) { unlinkSync(vf); cascade.vault_removed = 1; }
      // 3) 暂存区引用行
      const buf = store.readBuffer();
      const bufKept = buf.filter((b) => !(b && b.event_id === id));
      if (bufKept.length !== buf.length) {
        writeFileAtomic(join(store.paths.buffer, 'buffer.jsonl'),
          bufKept.map((b) => JSON.stringify(b)).join('\n') + (bufKept.length ? '\n' : ''));
        cascade.buffer_removed = buf.length - bufKept.length;
      }
      // 4) 封存索引
      dropSealed(store, 'event', id, cascade);
      // 5) 人物页 tom 中回指该事件的推测条目（文本即约定原文，必须摘）
      for (const p of store.listPeople()) {
        if (!p.tom) continue;
        let touched = false;
        for (const k of Object.keys(p.tom)) {
          if (!Array.isArray(p.tom[k])) continue;
          const kept = p.tom[k].filter((e) => !(e && e.source_event_id === id));
          if (kept.length !== p.tom[k].length) { cascade.tom_entries_removed += p.tom[k].length - kept.length; p.tom[k] = kept; touched = true; }
        }
        if (touched) store.writePerson(p);
      }
      // 6) 以该事件为触发源的预期记忆条目（content 可能引述事件，整条删）
      dropProspective(store, (p) => p.trigger && p.trigger.spec && p.trigger.spec.event_id === id, cascade);
      // 7) 事实 sources 摘除该事件 id（账实相符：来源已被遗忘；事实本体保留）
      const facts = store.readFacts();
      let factsTouched = 0;
      for (const f of facts) {
        if (Array.isArray(f.sources) && f.sources.includes(id)) { f.sources = f.sources.filter((s) => s !== id); factsTouched++; }
      }
      if (factsTouched) { store.rewriteFacts(facts); cascade.fact_sources_scrubbed = factsTouched; }
      // 8) 预览文件（草案 sources 含该事件 / 派生对账锚恰为该事件摘录）
      scrubPreviews(store, 'event', id, at, cascade, String(target.summary || '').slice(0, 80));
      // state.last_consolidated_event_id 若恰为被删事件：序号仍可解析，
      // pending 按序号比较不受影响，不动（见报告）。
    }

    if (kind === 'person') {
      const target = store.readPerson(id);
      if (!target) return { error: `人物不存在：${id}` };
      const jf = store.personJsonPath(id);
      const mf = store.personMdPath(id);
      if (existsSync(jf)) unlinkSync(jf);
      if (existsSync(mf)) unlinkSync(mf);
      cascade.people_removed = 1;
      // 好感度流水（reason 文本可能含内容，整人过滤重写）
      const aff = store.readAffinity();
      const affKept = aff.filter((e) => !(e && e.person_id === id));
      if (affKept.length !== aff.length) {
        writeFileAtomic(store.paths.affinity,
          affKept.map((e) => JSON.stringify(e)).join('\n') + (affKept.length ? '\n' : ''));
        cascade.affinity_removed = aff.length - affKept.length;
      }
      dropProspective(store, (p) => p.person_id === id || (p.trigger && p.trigger.spec && p.trigger.spec.person_id === id), cascade);
      dropSealed(store, 'person', id, cascade);
      // 以该人为主体的事实不在自动级联内：逐条 forget fact 点名（见文件头）。
    }

    const tomb = { tomb_id: `tomb_${pad4(store.nextSeq('tomb_seq'))}`, kind, id,
      at: iso(at), reason, cascade };
    store.appendTombstone(tomb);
    core.audit('forget', { tomb_id: tomb.tomb_id, kind, id, reason, cascade });
    return { ok: true, ...tomb };
  });
}
