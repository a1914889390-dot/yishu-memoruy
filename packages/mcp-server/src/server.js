#!/usr/bin/env node
// 忆枢 MCP 服务（stdio）：把记忆本体的七项能力暴露为 MCP 工具，任何 MCP 客户端可用，
// DSH 用其自带 mcp-client 桥接即可（MCP 先行路线：记忆独立于框架，换框架不丢）。
// 零第三方依赖：手写最小 JSON-RPC 2.0 / MCP 握手（initialize / tools/list / tools/call / ping）。
// 环境变量：YISHU_DATA_DIR（数据目录）、YISHU_CONFIG（config.yaml 路径）。
import { createInterface } from 'node:readline';
import { MemoryCore } from '../../core/src/index.js';

const DATA_DIR = process.env.YISHU_DATA_DIR || './data';
const CONFIG = process.env.YISHU_CONFIG || undefined;
const core = new MemoryCore({ dataDir: DATA_DIR, configPath: CONFIG });

const TOOLS = [
  { name: 'memory_write', description: '写入一条情节事件：自动过秘密扫描（三级分级）与五维门控打分，达标落盘、低分暂存、绝密拒绝并只记指针。调用方明确知道重要程度时用 hints 标注（如主人亲口交代的事给 emphasis/task_relevance 高值），避免平常口吻的正经事被启发式打分低估。',
    inputSchema: { type: 'object', properties: {
      summary: { type: 'string', description: '一句话事件摘要（必填）' },
      hints: { type: 'object', description: '门控五维提示（每维 0–1，覆盖启发式打分的对应维度）：novelty 新颖 / emphasis 强调 / recurrence 复现 / affect 情感 / task_relevance 任务相关。例：主人明确交代要记的事给 {emphasis:1, task_relevance:1}；闲聊碎片可不给。',
        properties: { novelty: { type: 'number' }, emphasis: { type: 'number' }, recurrence: { type: 'number' }, affect: { type: 'number' }, task_relevance: { type: 'number' } } },
      organ: { type: 'string', description: '来源器官：eye/ear/mouth/hand/…，默认 hand' },
      type: { type: 'string', description: 'perception | action | system' },
      actors: { type: 'array', items: { type: 'string' }, description: '参与者，如 ["user","person:laowang"]' },
      affect: { type: 'object', properties: { valence: { type: 'number' }, intensity: { type: 'number' }, label: { type: 'string' } } },
      project: { type: 'string', description: '所属项目名（如 F50）' },
      event_at: { type: 'string', description: '事件发生时间（ISO，带时区）；缺省为现在' },
      timezone: { type: 'string' },
      fact: { type: 'object', description: '结构化事实候选 {subject,predicate,object,kind}，巩固时晋升语义层',
        properties: { subject: { type: 'string' }, predicate: { type: 'string' }, object: { type: 'string' }, kind: { type: 'string' } } },
      context: { type: 'string', description: '来源上下文（命中绝密时写入指针的来源说明）' },
    }, required: ['summary'] } },
  { name: 'memory_recall', description: '检索记忆：关键词 × 时间衰减 × 强度，事实按有效区间做时点过滤。mode=briefing 返回验收口径组装（项目与卡点/人物近况/有效事实带出处）。每次检索写读取审计。',
    inputSchema: { type: 'object', properties: {
      query: { type: 'string' }, mode: { type: 'string', enum: ['query', 'briefing'] },
      at: { type: 'string', description: '时点查询的时间（ISO）；缺省为现在' },
      limit: { type: 'number' },
    } } },
  { name: 'memory_person', description: '人物页与好感度：get 查人物；upsert 建/更新人物档案；affinity 按证据调整好感度（自动过单事件 ±8、单日 ±12 封顶；mode=set 为用户直接改定）。',
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['get', 'upsert', 'affinity'] },
      person_id: { type: 'string' }, name: { type: 'string' }, tier: { type: 'string', enum: ['important', 'known', 'new'] },
      relation: { type: 'string' }, aliases: { type: 'array', items: { type: 'string' } },
      trait: { type: 'string' }, open_loop: { type: 'string' },
      delta: { type: 'number' }, reason: { type: 'string' }, source_event_id: { type: 'string' },
      mode: { type: 'string', enum: ['adjust', 'set'] },
    }, required: ['action'] } },
  { name: 'memory_persona', description: '人格系统：get 返回当前人格（特质当前值/基线/锁定区）与最近变更；for_person 返回某人的关系面 facet 与编译后的人格指令文本；signal 写入一条人格信号进缓冲（夜间深巩固统一结算，单信号/单来源/单日三重封顶；锁定区不在信号可达范围）。',
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['get', 'for_person', 'signal'] },
      person_id: { type: 'string', description: 'for_person 的目标人物 id' },
      source_type: { type: 'string', enum: ['owner_chat', 'person_chat', 'browse', 'master_feedback'], description: 'signal 的来源类型' },
      source_ref: { type: 'string', description: 'signal 的来源：人物 id 或来源域名' },
      trait: { type: 'string', description: 'signal 的目标特质键：openness/conscientiousness/extraversion/agreeableness/stability/humor/verbosity/risk_preference' },
      direction: { type: 'number', enum: [1, -1] },
      strength: { type: 'number', description: 'signal 强度 0–1，默认 0.5' },
    }, required: ['action'] } },
  { name: 'memory_consolidate', description: '巩固：默认 preview 只生成拟变更清单不落盘；apply=true 应用指定预览；light 数组给定事件增量则走轻巩固（抽取→门控→写入，落盘确认后返回）。',
    inputSchema: { type: 'object', properties: {
      apply: { type: 'boolean' }, preview_id: { type: 'string' },
      light: { type: 'array', items: { type: 'object' }, description: '轻巩固的事件增量数组（元素同 memory_write 入参）' },
      at: { type: 'string' },
    } } },
  { name: 'memory_drive', description: '主动性与预期记忆：state 查三驱动值/意图队列/开放环路/预期记忆；tick 检查触发条件并按阈值生成意图（对外类默认 ask，安静时段只排队）；add_loop 登记未了事项；add_prospective 登记未来的意图（time/event/person/topic 触发）；intention_done/intention_dismiss 处理意图。意图内容自动过秘密分级。',
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['state', 'tick', 'add_loop', 'add_prospective', 'intention_done', 'intention_dismiss'] },
      text: { type: 'string', description: 'add_loop 的未了事项内容' },
      content: { type: 'string', description: 'add_prospective 的未来要做的事' },
      trigger: { type: 'object', description: 'add_prospective 的触发条件 {type: time|event|person|topic, spec:{...}}' },
      category: { type: 'string', enum: ['outbound', 'self_organize', 'learn', 'internal'], description: '意图类别，决定授权级别' },
      person_id: { type: 'string' },
      intention_id: { type: 'string' },
      at: { type: 'string' },
    }, required: ['action'] } },
  { name: 'memory_learn', description: '主动学习记账：gap 登记知识缺口（答不上/被纠正/新实体）；queue 查缺口与学习队列与候选；ingest 把宿主/器官学到的材料按来源分级沉淀（owner 1.0 / authoritative 0.8 / community 0.4，分流语义候选/程序候选/世界观候选）；exam 考试回填（答对关缺口、更新能力清单）；query_text 只返回缺口的问题文本（不带任何记忆内容，防学习通道泄露）；promote 把语义候选晋升为正式事实。',
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['gap', 'queue', 'ingest', 'exam', 'query_text', 'promote'] },
      question: { type: 'string', description: 'gap 的问题文本' },
      source: { type: 'string', enum: ['failed_answer', 'corrected', 'new_entity', 'manual'], description: 'gap 来源' },
      topic: { type: 'string' },
      gap_id: { type: 'string' },
      kind: { type: 'string', enum: ['fact', 'procedure', 'belief'], description: 'ingest 的沉淀类别' },
      source_tier: { type: 'string', enum: ['owner', 'authoritative', 'community'], description: 'ingest 的来源分级' },
      fact: { type: 'object', properties: { subject: { type: 'string' }, predicate: { type: 'string' }, object: { type: 'string' } } },
      text: { type: 'string', description: 'ingest 的材料文本（procedure/belief 用）' },
      stance: { type: 'string', enum: ['for', 'against', 'neutral'] },
      passed: { type: 'boolean', description: 'exam 是否答对' },
      note: { type: 'string' },
      cand_id: { type: 'string', description: 'promote 的候选 id' },
    }, required: ['action'] } },
];

function callTool(name, a = {}) {
  switch (name) {
    case 'memory_write':
      return core.writeEvent({ summary: a.summary, organ: a.organ, type: a.type, actors: a.actors, affect: a.affect,
        project: a.project, event_at: a.event_at, timezone: a.timezone, fact: a.fact, context: a.context, hints: a.hints });
    case 'memory_recall':
      if (a.mode === 'briefing') return core.briefing({ at: a.at });
      return { hits: core.recall(String(a.query || ''), { at: a.at, limit: a.limit }) };
    case 'memory_person': {
      if (a.action === 'get') return core.getPerson(a.person_id || a.name) || { error: '人物不存在' };
      if (a.action === 'upsert') return core.upsertPerson({ person_id: a.person_id, name: a.name, tier: a.tier, relation: a.relation,
        aliases: a.aliases, trait: a.trait, open_loop: a.open_loop, source_event_id: a.source_event_id });
      if (a.action === 'affinity') return core.adjustAffinity(a.person_id || a.name, Number(a.delta), { reason: a.reason || '', source_event_id: a.source_event_id, mode: a.mode || 'adjust' });
      return { error: `未知 action：${a.action}` };
    }
    case 'memory_persona': {
      if (a.action === 'get') return { personality: core.getPersonality(), recent_changes: core.personaHistory(10) };
      if (a.action === 'for_person') {
        const facet = core.facetFor(a.person_id || '');
        if (!facet.person_id) return { error: '人物不存在' };
        return { facet, prompt: core.compilePersonaPrompt(a.person_id) };
      }
      if (a.action === 'signal') return core.addPersonaSignal({ source_type: a.source_type, source_ref: a.source_ref, trait: a.trait, direction: a.direction, strength: a.strength });
      return { error: `未知 action：${a.action}` };
    }
    case 'memory_consolidate': {
      if (Array.isArray(a.light)) return core.consolidateLight(a.light, { at: a.at });
      if (a.apply) return core.consolidateApply(String(a.preview_id || ''), { at: a.at });
      const p = core.consolidatePreview({ at: a.at });
      return { preview_id: p.preview_id, events_considered: p.events_considered, held_review_count: p.held_review_count,
        fact_drafts: p.fact_drafts, affinity_drafts: p.affinity_drafts, drift_drafts: p.drift_drafts };
    }
    case 'memory_drive': {
      if (a.action === 'state') return core.driveView();
      if (a.action === 'tick') return core.driveTick({ at: a.at });
      if (a.action === 'add_loop') return core.addLoop({ text: a.text, person_id: a.person_id, source: 'manual' });
      if (a.action === 'add_prospective') return core.addProspective({ content: a.content, trigger: a.trigger, category: a.category, person_id: a.person_id });
      if (a.action === 'intention_done') return core.setIntentionStatus(a.intention_id, 'done');
      if (a.action === 'intention_dismiss') return core.setIntentionStatus(a.intention_id, 'dismissed');
      return { error: `未知 action：${a.action}` };
    }
    case 'memory_learn': {
      if (a.action === 'gap') return core.recordGap({ question: a.question, source: a.source, topic: a.topic });
      if (a.action === 'queue') return core.listLearning();
      if (a.action === 'ingest') return core.ingestLearned({ kind: a.kind, source_tier: a.source_tier, fact: a.fact, text: a.text, topic: a.topic, stance: a.stance, gap_id: a.gap_id });
      if (a.action === 'exam') return core.examResult({ gap_id: a.gap_id, passed: a.passed, note: a.note });
      if (a.action === 'query_text') return core.learnQueryText(a.gap_id);
      if (a.action === 'promote') return core.promoteCandidate(a.cand_id);
      return { error: `未知 action：${a.action}` };
    }
    default:
      throw new Error(`未知工具：${name}`);
  }
}

function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }
function reply(id, result) { send({ jsonrpc: '2.0', id, result }); }
function replyError(id, code, message) { send({ jsonrpc: '2.0', id, error: { code, message } }); }

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const s = line.trim();
  if (!s) return;
  let msg;
  try { msg = JSON.parse(s); } catch { return; }
  const { id, method, params } = msg;
  if (id === undefined || id === null) return; // 通知：无需响应
  try {
    if (method === 'initialize') {
      reply(id, { protocolVersion: (params && params.protocolVersion) || '2025-03-26',
        capabilities: { tools: {} }, serverInfo: { name: 'yishu-memory', version: '0.1.0' } });
    } else if (method === 'ping') reply(id, {});
    else if (method === 'tools/list') reply(id, { tools: TOOLS });
    else if (method === 'tools/call') {
      const result = callTool(params.name, params.arguments || {});
      reply(id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], isError: !!(result && result.error) });
    } else replyError(id, -32601, `Method not found: ${method}`);
  } catch (err) {
    replyError(id, -32603, String((err && err.message) || err));
  }
});
