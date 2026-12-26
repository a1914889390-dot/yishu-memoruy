// 忆枢工具面单一来源（P1 #12 / 审计 A40 收口）。
// 病灶（A40）：core 的能力有两套手写工具面——独立 MCP 服务端全量（7 工具），
// DSH 插件原生面却是缩水版（memory_write 不传 fact/affect/timezone、
// memory_person 字段残缺、persona/drive/learn 三工具缺席），宿主模型实际能用
// 什么取决于它走哪套面，两套从未对账。grind23 的 study 领域覆写也只有 MCP
// 一份实现。本文件是七个 memory_* 工具的定义（name/description/inputSchema）
// 与 handler 的唯一来源：MCP 服务端（mcp-server/src/server.js）与 DSH 插件
// （dsh-plugin/src/yishu-memory.ts）都从这里取，改工具只改这一处。
// 两面仅剩的差异是「调用方身份」缺省、经 createMemoryToolHandler 的 opts
// 注入——那不是能力分叉，是同一参数在不同入口的既有落账口径：
//   · defaultOrigin：DSH 原生面 'self'（她本人在宿主会话里记账，收口前原生
//     面写死 'self'）；MCP 面 'external'（外部客户端摄入，收口前 MCP 写死此
//     缺省）。调用方显式传 origin 时两面同口径校验（utterance/self/external）。
//   · defaultContext：DSH 原生面 'dsh-tool'（收口前原生面写死的来源戳）；
//     MCP 面无缺省（调用方不传即为空）。
// QQ 器官的两件工具（qq_chats / qq_reply）不是记忆面：它们操作的是只存在于
// 插件进程内的器官句柄，MCP 进程结构上不可达，不在本文件的收口范围内。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const MEMORY_DOMAINS = ['life', 'finance', 'fiction', 'world', 'self'];

// 书架领域覆写（grind23 / ISOLATION.md 切口 2）：QQ 器官开课时在数据目录落
// 一张 study-session 标记（{domain, shelf, started_at}），自习期间的 ingest
// 一律按标记的领域落账——领域由器官按开课书架定死，模型自报的 domain 只在
// 没有进行中的自习课时才作数。新鲜窗 150 分钟只是防陈标记的兜底（器官在一
// 课结束即清标记）。A40 收口后这是唯一一份实现，两面共用。
const STUDY_SESSION_MARKER_FILE = 'study-session.json';
const STUDY_SESSION_FRESH_MS = 150 * 60000;
export function studySessionDomain(dataDir) {
  if (!dataDir) return null;
  try {
    const marker = join(dataDir, STUDY_SESSION_MARKER_FILE);
    if (!existsSync(marker)) return null;
    const m = JSON.parse(readFileSync(marker, 'utf8'));
    if (!m || !MEMORY_DOMAINS.includes(m.domain)) return null;
    const t = Date.parse(m.started_at || '');
    if (!Number.isFinite(t) || Date.now() - t > STUDY_SESSION_FRESH_MS || t - Date.now() > 60000) return null;
    return m.domain;
  } catch { return null; }
}

// 置信信号工具面转写（P1 #8b / N1）：core.recall 的 query 级标记（query_tier /
// known_gap / known_gap_ids）挂在返回数组对象上，JSON 转写会丢弃数组附加
// 属性——必须显式转写进 result 对象。人物口径（P1-8A-REPORT §7 定案）：人物
// 命中 tier 恒 fuzzy 只因人物页没有强度信号（缺仪器），那是身份锚、不是记忆
// 可疑——信号照实不改，只在呈现上加 tier_note 防模型据此对身份/关系弃答。
export const PERSON_TIER_NOTE = '人物页是身份锚：这类命中没有强度信号，tier 标 fuzzy 只表示缺信号，不代表对这个人的记忆不可信——不要据此对人物身份、关系弃答或加保留。';
export function recallToolResult(hits) {
  const arr = Array.isArray(hits) ? hits : [];
  return {
    query_tier: hits?.query_tier ?? (arr.length ? 'ok' : 'none'),
    known_gap: !!hits?.known_gap,
    known_gap_ids: hits?.known_gap_ids || [],
    hits: arr.map((h) => (h && h.kind === 'person' && h.tier === 'fuzzy' ? { ...h, tier_note: PERSON_TIER_NOTE } : h)),
  };
}

export const MEMORY_TOOLS = [
  { name: 'memory_write', description: '写入一条情节事件：自动过秘密扫描（三级分级）与五维门控打分，达标落盘、低分暂存、绝密拒绝并只记指针。调用方明确知道重要程度时用 hints 标注（如主人亲口交代的事给 emphasis/task_relevance 高值），避免平常口吻的正经事被启发式打分低估。',
    inputSchema: { type: 'object', properties: {
      summary: { type: 'string', description: '一句话事件摘要（必填）' },
      hints: { type: 'object', description: '门控五维提示（每维 0–1，覆盖启发式打分的对应维度）：novelty 新颖 / emphasis 强调 / recurrence 复现 / affect 情感 / task_relevance 任务相关。例：主人明确交代要记的事给 {emphasis:1, task_relevance:1}；闲聊碎片可不给。',
        properties: { novelty: { type: 'number' }, emphasis: { type: 'number' }, recurrence: { type: 'number' }, affect: { type: 'number' }, task_relevance: { type: 'number' } } },
      organ: { type: 'string', description: '来源器官：eye/ear/mouth/hand/…，默认 hand' },
      type: { type: 'string', description: 'perception | action | system' },
      actors: { type: 'array', items: { type: 'string' }, description: '参与者，如 ["user","person:laowang"]' },
      project: { type: 'string', description: '所属项目名（如 F50）' },
      event_at: { type: 'string', description: '事件发生时间（ISO，带时区）；缺省为现在' },
      timezone: { type: 'string' },
      fact: { type: 'object', description: '结构化事实候选 {subject,predicate,object,kind}，巩固时晋升语义层',
        properties: { subject: { type: 'string' }, predicate: { type: 'string' }, object: { type: 'string' }, kind: { type: 'string' } } },
      context: { type: 'string', description: '来源上下文（命中绝密时写入指针的来源说明）' },
      origin: { type: 'string', enum: ['utterance', 'self', 'external'], description: '来源口径（派生回写对账用）：utterance 亲历对话 / self 她自产 / external 外部摄入；缺省按工具面定（DSH 原生面 self、MCP 面 external）' },
    }, required: ['summary'] } },
  { name: 'memory_recall', description: '检索记忆：关键词 × 时间衰减 × 强度，事实按有效区间做时点过滤。mode=briefing 返回验收口径组装（项目与卡点/人物近况/有效事实带出处）。每次检索写读取审计。读法（置信档位，P1 #8）：query 模式每条命中带 tier——solid 是记得确切、可以直答；fuzzy 是记不太准，引用时要带保留（说「好像」「记不太准」），别当准话斩钉截铁，更别替它补细节。result 带 query_tier 与 known_gap：query_tier=none 表示没有可用记录，known_gap=true 表示明确记着这里有个还没学清的缺口——这两种情况都要直说没记下/不知道，不许编造。人物命中的 tier 恒为 fuzzy 只是因为人物页没有强度信号，那是身份锚、不是记忆可疑，不要据此对人物身份与关系弃答或加保留（人物命中带 tier_note 时同义）。',
    inputSchema: { type: 'object', properties: {
      query: { type: 'string' }, mode: { type: 'string', enum: ['query', 'briefing'] },
      at: { type: 'string', description: '时点查询的时间（ISO）；缺省为现在' },
      limit: { type: 'number' },
    } } },
  { name: 'memory_person', description: '人物页与好感度：get 查人物；upsert 建/更新人物档案；affinity 仅剩人工校正口（mode=set 直接改定、落审计）——按事件增减好感已收归好感更新律单一写者（N7 片 1），本面不再提供 delta 调整。',
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['get', 'upsert', 'affinity'] },
      person_id: { type: 'string' }, name: { type: 'string' }, tier: { type: 'string', enum: ['important', 'known', 'new'] },
      relation: { type: 'string' }, aliases: { type: 'array', items: { type: 'string' } },
      trait: { type: 'string' }, open_loop: { type: 'string' },
      delta: { type: 'number', description: 'affinity 校正口的目标值（mode=set 时必填，语义=改定到的数值，不是增量）' }, reason: { type: 'string' }, source_event_id: { type: 'string' },
      mode: { type: 'string', enum: ['set'], description: 'affinity 只许 set（人工校正）；adjust 已废止（单一写者）' },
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
  { name: 'memory_consolidate', description: '巩固：默认 preview 只生成拟变更清单不落盘；apply=true 应用指定预览；light 数组给定事件增量则走轻巩固（抽取→门控→写入，落盘确认后返回）；pressure=true 手工敲一次压力巩固判定（未巩固积压达到代理压力阈值才真跑轻巩固，否则返回未触发原因）。',
    inputSchema: { type: 'object', properties: {
      apply: { type: 'boolean' }, preview_id: { type: 'string' },
      light: { type: 'array', items: { type: 'object' }, description: '轻巩固的事件增量数组（元素同 memory_write 入参）' },
      pressure: { type: 'boolean', description: 'true 时走压力巩固判定（P3 #14 / A23）' },
      at: { type: 'string' },
    } } },
  { name: 'memory_intuition', description: '直觉与教训账（P3 #14 / N11）：fasteval 对一件事做快思考评估（基于相似旧事给感觉与把握，未经论证、不是结论），返回同时带回与情境相关的旧教训；outcome 给某条评估回填事后对错（校准直觉准不准）；lesson_add 把一条复盘教训以第一人称记进教训账（写「我学到了什么」，不是写事实——事实走 memory_write）；lesson_list 查未过期教训。教训会被简报与 fasteval 召回，引用时带保留：那是旧经验，未必适用于这次。',
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['fasteval', 'outcome', 'lesson_add', 'lesson_list'] },
      query: { type: 'string', description: 'fasteval 的评估对象（一句话描述这件事）' },
      eval_id: { type: 'string', description: 'outcome 回填的评估 id（fasteval 返回的 eval_id）' },
      correct: { type: 'boolean', description: 'outcome：那次直觉后来对没对' },
      text: { type: 'string', description: 'lesson_add 的教训文本（第一人称）' },
      context: { type: 'string', description: 'lesson_add 的情境（这条教训是在什么事上学到的，供日后按情境召回）' },
      source_event_id: { type: 'string' },
      ttl_days: { type: 'number', description: 'lesson_add 的保鲜天数（缺省走配置 meta.lesson_ttl_days）' },
      at: { type: 'string' },
    }, required: ['action'] } },
  { name: 'memory_drive', description: '主动性与预期记忆：state 查三驱动值/意图队列/开放环路/预期记忆；tick 检查触发条件并按阈值生成意图（对外类默认 ask，安静时段只排队）；add_loop 登记未了事项；add_prospective 登记未来的意图（time/event/person/topic 触发）；intention_done/intention_dismiss 处理意图。意图内容自动过秘密分级。',
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['state', 'tick', 'add_loop', 'add_prospective', 'intention_done', 'intention_dismiss'] },
      text: { type: 'string', description: 'add_loop 的未了事项内容' },
      content: { type: 'string', description: 'add_prospective 的未来要做的事' },
      trigger: { type: 'object', description: 'add_prospective 的触发条件 {type: time|event|person|topic, spec:{...}}' },
      category: { type: 'string', enum: ['outbound', 'self_organize', 'learn', 'internal'], description: '意图类别，决定授权级别' },
      person_id: { type: 'string' },
      promiser_id: { type: 'string', description: 'add_prospective 的许诺人（这件事是谁答应下来的）：缺省 = person_id（相关人物即许诺人）；她自己答应别人的事传 "self"。期望锚的权重由系统按与许诺人的关系机械派生，不许自报' },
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
      domain: { type: 'string', enum: ['life', 'finance', 'fiction', 'world', 'self'], description: 'ingest 的记忆领域（grind23 领域隔离）：缺省 life。注意：自习课进行中时领域由器官按开课书架覆写定死，本参数不作数——领域是器官定的，不是自报的' },
      source_tier: { type: 'string', enum: ['owner', 'authoritative', 'community'], description: 'ingest 的来源分级' },
      fact: { type: 'object', properties: { subject: { type: 'string' }, predicate: { type: 'string' }, object: { type: 'string' } } },
      text: { type: 'string', description: 'ingest 的材料文本（procedure/belief 用）' },
      stance: { type: 'string', enum: ['for', 'against', 'neutral'] },
      passed: { type: 'boolean', description: 'exam 是否答对' },
      note: { type: 'string' },
      cand_id: { type: 'string', description: 'promote 的候选 id' },
    }, required: ['action'] } },
];

// 工具 handler 单一实现：入参是工具名与原始参数对象，返回 core 的原始结果
// 对象（转写/序列化由各面自己的通道负责）。opts 见文件头：dataDir（study
// 覆写标记所在目录）、defaultOrigin、defaultContext 均为面级身份缺省。
export function createMemoryToolHandler(core, opts = {}) {
  const dataDir = opts.dataDir;
  const defaultOrigin = opts.defaultOrigin || 'external';
  const defaultContext = opts.defaultContext;
  return function callMemoryTool(name, a = {}) {
    switch (name) {
      case 'memory_write':
        // affect 自报已废止（N7 片 1 · §4.5 定案）：生产 moodLog 实查——工具面
        // 自报 affect 的真实流量近乎为零（hand/mouth 合计 ≤5 条），而自报口与
        // 「评价层只由机械标定产生」的新口径冲突。事件的情绪标定自此只来自
        // 器官通道（core deriveChannelAffect 标定表）；调用方再传 affect 也不透传。
        return core.writeEvent({ summary: a.summary, organ: a.organ, type: a.type, actors: a.actors,
          project: a.project, event_at: a.event_at, timezone: a.timezone, fact: a.fact,
          context: a.context !== undefined && a.context !== null ? a.context : defaultContext, hints: a.hints,
          origin: ['utterance', 'self', 'external'].includes(a.origin) ? a.origin : defaultOrigin });
      case 'memory_recall':
        if (a.mode === 'briefing') return core.briefing({ at: a.at, domains: ['life', 'world', 'self'] }); // grind23：简报恒用默认领域组（财经只经 QQ 话题门）；query 模式是显式查询，经 recallToolResult 显式转写 query 级置信标记（P1 #8b）
        return recallToolResult(core.recall(String(a.query || ''), { at: a.at, limit: a.limit }));
      case 'memory_person': {
        if (a.action === 'get') return core.getPerson(a.person_id || a.name) || { error: '人物不存在' };
        if (a.action === 'upsert') return core.upsertPerson({ person_id: a.person_id, name: a.name, tier: a.tier, relation: a.relation,
          aliases: a.aliases, trait: a.trait, open_loop: a.open_loop, source_event_id: a.source_event_id });
        if (a.action === 'affinity') {
          // 单一写者收口（N7 片 1 · B 件清点裁定 3）：工具面只保留 set 校正口
          //（与面板人工改同口、落审计）；delta/adjust 按事件改好感自此关闭——
          // 好感的事件增减只由好感更新律（core n7.js）按机械信号产生。
          if (a.mode && a.mode !== 'set') return { error: 'affinity 只许 mode=set（人工校正）；按事件调整已收归好感更新律' };
          return core.adjustAffinity(a.person_id || a.name, Number(a.delta), { reason: a.reason || '', source_event_id: a.source_event_id, mode: 'set' });
        }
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
        if (a.pressure) return core.pressureConsolidate({ at: a.at, via: 'tool' });
        if (a.apply) return core.consolidateApply(String(a.preview_id || ''), { at: a.at });
        const p = core.consolidatePreview({ at: a.at });
        return { preview_id: p.preview_id, events_considered: p.events_considered, held_review_count: p.held_review_count,
          fact_drafts: p.fact_drafts, affinity_drafts: p.affinity_drafts, drift_drafts: p.drift_drafts };
      }
      case 'memory_intuition': {
        if (a.action === 'fasteval') return core.fastEval({ query: a.query });
        if (a.action === 'outcome') return core.recordIntuitionOutcome({ eval_id: a.eval_id, correct: a.correct, note: a.note });
        if (a.action === 'lesson_add') return core.recordLesson({ text: a.text, context: a.context, source_event_id: a.source_event_id, ttl_days: a.ttl_days });
        if (a.action === 'lesson_list') return { lessons: core.listLessons({ activeOnly: true, at: a.at }) };
        return { error: `未知 action：${a.action}` };
      }
      case 'memory_drive': {
        if (a.action === 'state') return core.driveView();
        if (a.action === 'tick') return core.driveTick({ at: a.at });
        if (a.action === 'add_loop') return core.addLoop({ text: a.text, person_id: a.person_id, source: 'manual' });
        if (a.action === 'add_prospective') return core.addProspective({ content: a.content, trigger: a.trigger, category: a.category, person_id: a.person_id, promiser_id: a.promiser_id });
        if (a.action === 'intention_done') return core.setIntentionStatus(a.intention_id, 'done');
        if (a.action === 'intention_dismiss') return core.setIntentionStatus(a.intention_id, 'dismissed');
        return { error: `未知 action：${a.action}` };
      }
      case 'memory_learn': {
        if (a.action === 'gap') return core.recordGap({ question: a.question, source: a.source, topic: a.topic });
        if (a.action === 'queue') return core.listLearning();
        if (a.action === 'ingest') return core.ingestLearned({ kind: a.kind, source_tier: a.source_tier, fact: a.fact, text: a.text, topic: a.topic, stance: a.stance, gap_id: a.gap_id, domain: studySessionDomain(dataDir) || a.domain });
        if (a.action === 'exam') return core.examResult({ gap_id: a.gap_id, passed: a.passed, note: a.note });
        if (a.action === 'query_text') return core.learnQueryText(a.gap_id);
        if (a.action === 'promote') return core.promoteCandidate(a.cand_id);
        return { error: `未知 action：${a.action}` };
      }
      default:
        throw new Error(`未知工具：${name}`);
    }
  };
}
