#!/usr/bin/env node
// 忆枢命令行：手工写入/检索/巩固，用于验收与调试（DSH 之外也能独立用）。
// 用法示例：
//   node src/cli.js --data-dir ./data write --summary "决定：……" --project F50
//   node src/cli.js --data-dir ./data recall --query "F50 卡点"
//   node src/cli.js --data-dir ./data brief
//   node src/cli.js --data-dir ./data person upsert --id laowang --name 老王 --tier important
//   node src/cli.js --data-dir ./data person affinity --id laowang --delta -6 --reason "账目争执"
//   node src/cli.js --data-dir ./data consolidate preview
//   node src/cli.js --data-dir ./data consolidate apply <preview_id>
import { MemoryCore } from './core.js';
import { readFileSync } from 'node:fs';

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[key] = argv[++i];
      else out[key] = true;
    } else out._.push(a);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const dataDir = args['data-dir'] || process.env.YISHU_DATA_DIR || './data';
const configPath = args.config || process.env.YISHU_CONFIG || undefined;
const core = new MemoryCore({ dataDir, configPath });
const cmd = args._[0];
const sub = args._[1];
const out = (obj) => console.log(JSON.stringify(obj, null, 2));

try {
  if (cmd === 'write') {
    out(core.writeEvent({ summary: args.summary, organ: args.organ, project: args.project,
      actors: args.actors ? String(args.actors).split(',') : undefined,
      event_at: args.at, timezone: args.timezone, context: args.context,
      origin: args.origin ? String(args.origin) : 'external' })); // 7b：CLI 手工写入=外部摄入，--origin 可显式声明
  } else if (cmd === 'fact') {
    out(core.addFact({ subject: args.subject, predicate: args.predicate, object: args.object, kind: args.kind, summary: args.summary }));
  } else if (cmd === 'recall') {
    out(core.recall(String(args.query || ''), { at: args.at, limit: args.limit ? Number(args.limit) : undefined }));
  } else if (cmd === 'brief') {
    out(core.briefing({ at: args.at }));
  } else if (cmd === 'person' && sub === 'upsert') {
    out(core.upsertPerson({ person_id: args.id, name: args.name, tier: args.tier, relation: args.relation,
      aliases: args.aliases ? String(args.aliases).split(',') : undefined, trait: args.trait, open_loop: args['open-loop'] }));
  } else if (cmd === 'person' && sub === 'affinity') {
    out(core.adjustAffinity(String(args.id), Number(args.delta), { reason: args.reason || '', mode: args.mode || 'adjust', source_event_id: args['source-event'] }));
  } else if (cmd === 'person' && sub === 'get') {
    out(core.getPerson(String(args.id)) || { error: '人物不存在' });
  } else if (cmd === 'consolidate' && sub === 'preview') {
    const p = core.consolidatePreview({ at: args.at });
    out({ preview_id: p.preview_id, events_considered: p.events_considered, fact_drafts: p.fact_drafts, affinity_drafts: p.affinity_drafts, drift_drafts: p.drift_drafts });
  } else if (cmd === 'consolidate' && sub === 'apply') {
    out(core.consolidateApply(String(args._[2] || ''), { at: args.at }));
  } else if (cmd === 'consolidate' && sub === 'nightly') {
    out(core.nightlyConsolidate({ at: args.at, force: !!args.force, via: 'cli' }));
  } else if (cmd === 'consolidate' && sub === 'pressure') {
    out(core.pressureConsolidate({ at: args.at, via: 'cli' }));
  } else if (cmd === 'forget') {
    // P3 #14 / A24：一键遗忘级联真删除（主人手工面）：
    //   node src/cli.js forget --kind event|fact|person --id <id> [--reason "..."]
    out(core.forget({ kind: args.kind, id: args.id, reason: args.reason, at: args.at }));
  } else if (cmd === 'prospective' && sub === 'archive-expired') {
    out(core.archiveExpiredProspective({ at: args.at }));
  } else if (cmd === 'prospective' && sub === 'add') {
    out(core.addProspective({ content: args.content, category: args.category || 'internal', person_id: args.person || null,
      trigger: { type: String(args.trigger || 'time'), spec: args.at ? { at: String(args.at) } : {} } }));
  } else if (cmd === 'consolidate' && sub === 'light') {
    const events = JSON.parse(readFileSync(String(args.file), 'utf8'));
    out(core.consolidateLight(events, { at: args.at }));
  } else if (cmd === 'stats') {
    out(core.stats());
  } else {
    console.error('未知命令。可用：write | fact | recall | brief | person upsert/affinity/get | consolidate preview/apply/light/nightly | prospective archive-expired/add | stats');
    process.exit(2);
  }
} catch (err) {
  console.error(JSON.stringify({ error: String((err && err.message) || err) }));
  process.exit(1);
}
