// 忆枢 · DeepSeek Harness（DSH）原生插件（Cordis）
// 定位：薄桥。记忆本体在 @yishu/core（框架无关），本插件只做四件事：
// 1) 把 core 的四项能力注册为工具（ctx.tools.register）
// 2) 订阅会话事件，把对话轮次追加进情节流（特性检测，未知事件名静默无副作用）
// 3) 会话侧经 ctx.systemPrompt 扩展点注入检索要点（缓存简报，探测多种形态）
// 4) 尝试注册夜间 03:00 巩固（jobs.schedule → ctx 定时器 → 全局定时器，逐级降级）
// 全部钩子均做特性检测 + try/catch 隔离：某个钩子在用户版本上不存在时，插件降级运行而不是崩溃。
// DSH 仍是开发者预览（按 v0.2.x 文档编写）；钩子差异时对照控制台 [yishu] 日志调整。
import type { Context, ToolDefinition} from '@deepseek-ai/cordis';
import { appendFileSync, existsSync } from 'node:fs';
import { join as joinPath } from 'node:path';

export const name = 'yishu-memory';
export const inject = ['tools'];

export interface YishuPluginConfig {
dataDir?: string; // 记忆数据目录；默认取环境变量 YISHU_DATA_DIR 或./data
configPath?: string; // config.yaml 路径；默认取环境变量 YISHU_CONFIG
corePath?: string; // 记忆本体入口；默认相对本文件../../core/src/index.js
registryPath?: string; // 器官注册表路径；默认取环境变量 YISHU_REGISTRY 或相对本文件../../../organs/registry.yaml
injectBriefing?: boolean; // 是否经 systemPrompt 注入简报，默认 true
nightlyPreview?: boolean; // 是否注册夜间巩固预览，默认 true
panel?: boolean; // 是否启用 DSH 插件面板（只读观察窗），默认 true
panelPort?: number; // 面板回退服务端口（宿主路由不可用时），默认 18768
panelRoute?: string; // 面板宿主路由前缀，默认 /yishu
panelFallbackDelayMs?: number; // 等宿主路由的宽限期（毫秒），默认 1500
qqEnabled?: boolean; // 是否启用 QQ 器官，默认 true
qqOwnerUin?: string; // 主人 QQ 号（主号）；名单与命令的权限锚点，可为 'FILL_ME' 占位（部署时填真号）
qqSnowlumaConfigDir?: string; // SnowLuma 配置目录，默认 'D:\\SnowLuma\\config'
qqDryRun?: boolean; // QQ 回复试运行（只写草稿不真发），默认 true
qqProactiveDryRun?: boolean; // QQ 主动消息试运行（独立开关），默认 true
qqGroupPolicy?: string; // 群策略：'mention-only'（默认，被 @ 或被叫名字才回）
qqWorkspaceDir?: string; // QQ 会话工作区目录，默认 <dataDir>/qq-workspace
qqAgentPreset?: string; // 建 QQ 会话时传给 sessionController.create 的预设名（可选）
qqVisionMode?: string; // QQ 识图模式：'session-blocks'（默认，图片经宿主附件准入进会话）| 'off'
qqWhisperBin?: string; // QQ 语音听：whisper-cli 路径；缺省 <忆枢根>/tools/whisper/whisper-cli.exe
qqWhisperModel?: string; // QQ 语音听：ggml 模型路径；缺省 <忆枢根>/tools/whisper/ggml-small.bin
qqFfmpegBin?: string; // QQ 语音听：ffmpeg 路径；缺省 <忆枢根>/tools/ffmpeg/ffmpeg.exe
qqSilkDecodeScript?: string; // QQ 语音听：SILK_V3 解码脚本（node + silk-wasm）；缺省 <忆枢根>/tools/silk/decode-silk.cjs
qqNodeBin?: string; // QQ 语音工具脚本（silk 解码/标注/声纹）的真 node 路径；缺省自动解析（绝不用宿主 Electron 的 execPath 跑 .cjs）
qqTagScript?: string; // QQ 听觉二期：声音事件标注脚本（node + sherpa-onnx AudioTagging）；缺省 <忆枢根>/tools/tagging/tag-cli.cjs
qqSpeakerScript?: string; // QQ 听觉二期：声纹向量脚本（node + sherpa-onnx CAM++）；缺省 <忆枢根>/tools/speaker/speaker-cli.cjs
}

interface CoreLike {
writeEvent: (a: any) => any;
recall: (q: string, o?: any) => any;
briefing: (o?: any) => any;
getPerson: (id: string) => any;
upsertPerson: (a: any) => any;
adjustAffinity: (id: string, d: number, o?: any) => any;
consolidatePreview: (o?: any) => any;
consolidateApply: (id: string, o?: any) => any;
consolidateLight: (e: any[], o?: any) => any;
readRegistry?: (p?: any) => any; // 器官注册表读取（旧版 core 无此方法时跳过，行为与从前一致）
compilePersonaPrompt?: (personId?: string) => any; // 人格编译出口（旧版 core 无此方法时跳过，注入内容与从前一致）
}

const errMsg = (e: unknown): string => String((e as any)?.message || e);
const asText = (v: unknown): string => {
try { return typeof v === 'string'? v: JSON.stringify(v, null, 2);} catch { return String(v);}
};

let cachedBriefing = '';
let lastSessionText = '';

export function apply(ctx: Context, config: YishuPluginConfig = {}): void {
const log = (level: 'info' | 'warn' | 'error', msg: string): void => {
const line = `[yishu] ${msg}`;
try {
const fn = (ctx as any)?.logger?.[level];
if (typeof fn === 'function') { fn.call((ctx as any).logger, line); return;}
} catch { /* 忽略日志失败 */}
if (level === 'error') console.error(line); else if (level === 'warn') console.warn(line); else console.log(line);
};

// ---------- 加载记忆本体（失败则降级：工具注册但返回未就绪） ----------
const coreReady: Promise<CoreLike | null> = (async (): Promise<CoreLike | null> => {
try {
const corePath = config.corePath || new URL('../../core/src/index.js', import.meta.url).href;
const mod: any = await import(corePath);
const core = new mod.MemoryCore({
dataDir: config.dataDir || process.env.YISHU_DATA_DIR || 'data',
configPath: config.configPath || process.env.YISHU_CONFIG,
registryPath: config.registryPath || process.env.YISHU_REGISTRY || new URL('../../../organs/registry.yaml', import.meta.url).href,
}) as CoreLike;
refreshBriefing(core);
log('info', '记忆本体已加载');
return core;
} catch (e) {
log('warn', `记忆本体加载失败，插件降级运行：${errMsg(e)}`);
return null;
}
})();

function refreshBriefing(core: CoreLike | null): void {
if (!core) return;
try {
const b: any = core.briefing({});
const lines: string[] = [''];
// 人格指令：core 提供 compilePersonaPrompt 时把全局人格编译文本拼进注入（特性检测，旧版 core 跳过）
try {
if (typeof core.compilePersonaPrompt === 'function') {
const pp: any = core.compilePersonaPrompt();
if (typeof pp === 'string' && pp.trim()) lines.push(`人格：${pp.trim()}`);
}
} catch { /* 人格拼接口失败不影响简报注入 */}
for (const p of b.projects || []) lines.push(`项目 ${p.name}：${p.status || '进行中'}${(p.blockers || []).length? `；卡点：${p.blockers.join('；')}`: ''}（出处：${(p.sources || []).join(',')}）`);
for (const p of (b.people || []).slice(0, 5)) lines.push(`人物 ${p.name}：好感度 ${p.affinity}，最近互动 ${p.last_interaction_at || '无'}${p.recent? `，近况：${p.recent.summary}`: ''}`);
for (const f of (b.facts || []).slice(0, 5)) lines.push(`事实：${f.subject}｜${f.predicate}｜${f.object}（出处：${(f.sources || []).join(',') || f.fact_id}）`);
cachedBriefing = lines.length > 1? lines.join('\n'): '';
} catch (e) {
log('warn', `简报刷新失败：${errMsg(e)}`);
}
}

const withCore = async (fn: (core: CoreLike) => unknown): Promise<string> => {
const core = await coreReady;
if (!core) return JSON.stringify({ error: '忆枢本体未就绪（core 加载失败），请检查 dataDir/corePath 配置'});
try { return asText(await fn(core));} catch (e) { return JSON.stringify({ error: errMsg(e)});}
};

// QQ 器官句柄（第 6 节在 core 就绪后异步填充；工具与面板钩子都经它转发，未就绪时如实报错/显示未就绪）
const qqRef: { organ: any } = { organ: null };
const withQq = async (fn: (q: any) => unknown): Promise<string> => {
const q = qqRef.organ;
if (!q) return JSON.stringify({ error: 'QQ 器官未就绪或未启用（检查 qqEnabled 与插件日志）'});
try { return asText(await fn(q));} catch (e) { return JSON.stringify({ error: errMsg(e)});}
};

// ---------- 1) 工具注册 ----------
const toolDefs: ToolDefinition[] = [
{ name: 'memory_write', description: '写入一条情节事件（先过秘密扫描与门控打分；绝密拒绝落盘只记指针）',
inputSchema: { type: 'object', properties: { summary: { type: 'string'}, organ: { type: 'string'}, actors: { type: 'array', items: { type: 'string'}}, project: { type: 'string'}, event_at: { type: 'string'}, hints: { type: 'object'}}, required: ['summary']},
parameters: { type: 'object', properties: { summary: { type: 'string'}}, required: ['summary']},
execute: (a: any) => withCore((c) => c.writeEvent({ summary: a?.summary, organ: a?.organ || 'hand', type: 'perception', actors: a?.actors, project: a?.project, event_at: a?.event_at, hints: a?.hints, context: 'dsh-tool'}))},
{ name: 'memory_recall', description: '检索长期记忆（关键词×时间衰减；mode=briefing 返回项目/人物/事实组装，均带出处）',
inputSchema: { type: 'object', properties: { query: { type: 'string'}, mode: { type: 'string'}, limit: { type: 'number'}}},
parameters: { type: 'object', properties: { query: { type: 'string'}}},
execute: (a: any) => withCore((c) => (a?.mode === 'briefing'? c.briefing({}): { hits: c.recall(String(a?.query || ''), { limit: a?.limit})}))},
{ name: 'memory_person', description: '人物页与好感度（get/upsert/affinity；affinity 自动过封顶）',
inputSchema: { type: 'object', properties: { action: { type: 'string'}, person_id: { type: 'string'}, name: { type: 'string'}, tier: { type: 'string'}, delta: { type: 'number'}, reason: { type: 'string'}}, required: ['action']},
parameters: { type: 'object', properties: { action: { type: 'string'}}, required: ['action']},
execute: (a: any) => withCore((c) => {
if (a?.action === 'get') return c.getPerson(a?.person_id || a?.name) || { error: '人物不存在'};
if (a?.action === 'upsert') return c.upsertPerson({ person_id: a?.person_id, name: a?.name, tier: a?.tier});
if (a?.action === 'affinity') return c.adjustAffinity(a?.person_id || a?.name, Number(a?.delta), { reason: a?.reason || '', mode: 'adjust'});
return { error: `未知 action：${a?.action}`};
})},
{ name: 'memory_consolidate', description: '触发巩固：默认生成预览（不落盘）；apply=true 且给 preview_id 才落盘',
inputSchema: { type: 'object', properties: { apply: { type: 'boolean'}, preview_id: { type: 'string'}}},
parameters: { type: 'object', properties: {}},
execute: (a: any) => withCore((c) => (a?.apply? c.consolidateApply(String(a?.preview_id || ''), {}): c.consolidatePreview({})))},
{ name: 'qq_chats', description: 'QQ 收件箱：宿主会话不可用时排队的 QQ 聊天（按会话分组，含待处理消息）',
inputSchema: { type: 'object', properties: {}},
parameters: { type: 'object', properties: {}},
execute: () => withQq((q) => ({ chats: q.listInbox()}))},
{ name: 'qq_reply', description: '向收件箱里某个 QQ 会话发送回复（chat_key 如 private:12345 / group:67890；受回复试运行开关约束，试运行时只写草稿）',
inputSchema: { type: 'object', properties: { chat_key: { type: 'string'}, text: { type: 'string'}}, required: ['chat_key', 'text']},
parameters: { type: 'object', properties: { chat_key: { type: 'string'}, text: { type: 'string'}}, required: ['chat_key', 'text']},
execute: (a: any) => withQq((q) => q.replyInbox(String(a?.chat_key || ''), String(a?.text || '')))},
];

let toolsRegistered = 0;
try {
const reg: any = (ctx as any)?.tools?.register;
if (typeof reg === 'function') {
for (const def of toolDefs) {
try { reg.call((ctx as any).tools, def); toolsRegistered++;}
catch {
try { reg.call((ctx as any).tools, def.name, def); toolsRegistered++;}
catch (e) { log('warn', `工具 ${def.name} 注册失败：${errMsg(e)}`);}
}
}
} else {
log('warn', 'ctx.tools.register 不存在，工具未注册（可改走 MCP 路线）');
}
} catch (e) { log('warn', `工具注册异常：${errMsg(e)}`);}
log('info', `工具注册完成：${toolsRegistered}/${toolDefs.length}`);

// ---------- 2) systemPrompt 注入（探测多种形态） ----------
if (config.injectBriefing!== false) {
try {
const sp: any = (ctx as any)?.systemPrompt;
const provider = (): string => cachedBriefing;
let via = '';
if (sp) {
for (const m of ['provide', 'register', 'add', 'use']) {
if (typeof sp[m] === 'function') { try { sp[m](provider); via = m; break;} catch { /* 试下一个 */}}
}
if (!via && typeof sp.push === 'function') { try { sp.push(provider); via = 'push';} catch { /* 降级 */}}
}
log(via? 'info': 'warn', via? `systemPrompt 注入已挂接（${via}）`: '未找到可用的 systemPrompt 扩展点，跳过注入（工具路线不受影响）');
} catch (e) { log('warn', `systemPrompt 挂接异常：${errMsg(e)}`);}
}

// ---------- 3) 会话事件 → 情节流 ----------
// 真机契约（DSH 0.2.0-rc.2，从宿主代码核实）：ctx.on('session/event', (session, event) => …)，
// event = { type, seq, time, data }；type ∈ SessionEventMap（turn/start、turn/end、step/*、
// user/message、assistant/message、tool/call …）。user/message 的 data 是 UserMessage：
// content 为内容块数组，文本块形如 { type: 'text', text }。旧实现把第一个参数（session 对象）
// 当成事件本体找文本，永远找不到——这是真机自动捕获为 0 的根因，本节按真实契约重写。
const textFromContent = (content: any): string => {
if (typeof content === 'string') return content;
if (Array.isArray(content)) return content.filter((b: any) => b && b.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('\n');
return '';
};
const extractText = (event: any): string | null => {
const d = event?.data;
if (!d || typeof d !== 'object') return null;
const cands = [textFromContent(d.content), typeof d.text === 'string'? d.text: '', textFromContent(d.message?.content), typeof d.message?.text === 'string'? d.message.text: ''];
for (const c of cands) if (c && c.trim().length >= 2) return c.trim();
return null;
};
const seenEventKeys = new Set<string>();
let probeCount = 0;
let probeDataDir = 'data';
probeDataDir = config.dataDir || process.env.YISHU_DATA_DIR || 'data';
const probeEvent = (event: any, extra: string): void => {
if (probeCount >= 50) return;
probeCount++;
try {
appendFileSync(joinPath(probeDataDir, 'event-probe.log'), `${new Date().toISOString()} ${String(event?.type)} keys=${Object.keys(event?.data || {}).join(',')} ${extra}\n`);
} catch { /* 探针失败绝不影响宿主 */ }
};
const onSessionEvent = (a: any, b?: any): void => {
try {
// 双路归一：(session, event) 为真实形态；单参数且自带 type 的按事件本体处理（mock/旧形态兼容）
const event = (b && typeof b === 'object' && typeof b.type === 'string')? b: a;
const session = (event === b)? a: undefined;
if (!event || typeof event.type !== 'string') return;
if (event.type === 'turn/end') { // 轮次结束：只刷新简报缓存，不落盘
probeEvent(event, 'briefing-refresh');
void coreReady.then((core) => { if (core) refreshBriefing(core);});
return;
}
if (event.type!== 'user/message') { probeEvent(event, 'ignored'); return;}
const text = extractText(event);
probeEvent(event, `user-text-len=${text? text.length: 0}`);
if (!text || text === lastSessionText) return;
const sid = String(session?.header?.id || session?.id || 'unknown');
// 内部会话排除（有自己的生活）：QQ 器官的自由学习会话里注入的是给她自己的学习
// 指令，不是任何人说的话——按会话 id 跳过捕获，免得自己的指令以耳闻面貌落进情节记忆。
try { const qqOrgan: any = (qqRef as any).organ; if (qqOrgan && typeof qqOrgan.isInternalSession === 'function' && qqOrgan.isInternalSession(sid)) { probeEvent(event, 'internal-session'); return; } } catch { /* 判定失败按普通会话处理 */ }
if (event.seq != null) {
const key = `${sid}:${event.seq}`;
if (seenEventKeys.has(key)) return;
seenEventKeys.add(key);
if (seenEventKeys.size > 500) seenEventKeys.clear();
}
lastSessionText = text;
void coreReady.then((core) => {
if (!core) return;
try { core.writeEvent({ summary: text, organ: 'ear', type: 'perception', context: 'dsh-session'}); refreshBriefing(core);}
catch (e) { log('warn', `会话事件落盘失败：${errMsg(e)}`);}
});
} catch { /* 事件处理绝不反噬宿主 */ }
};
try {
if (typeof (ctx as any)?.on === 'function') {
for (const evName of ['session/event', 'session/created', 'session/settled', 'session/turn']) {
try { (ctx as any).on(evName, onSessionEvent);} catch { /* 未知事件名无副作用 */}
}
log('info', '会话事件订阅已尝试（session/event 等）');
} else log('warn', 'ctx.on 不存在，跳过会话事件捕获（可用 memory_write 工具手动写入）');
} catch (e) { log('warn', `会话事件订阅异常：${errMsg(e)}`);}

// ---------- 3.5) 器官注册表：列出已启用器官，并按启用状态订阅其发布事件 ----------
// 注册表读不到（旧部署没有 organs/registry.yaml）时整段跳过，行为与未引入注册表时完全一致。
void coreReady.then((core) => {
if (!core || typeof core.readRegistry !== 'function') return;
try {
const reg: any = core.readRegistry();
const organs: any[] = (reg && reg.organs) || [];
if (!organs.length) return;
const enabled = organs.filter((o) => o && o.enabled && o.status !== 'not_installed');
log('info', `器官注册表：共 ${organs.length} 个，已启用 ${enabled.length} 个${enabled.length? `：${enabled.map((o) => o.name || o.id).join('、')}`: ''}`);
if (typeof (ctx as any)?.on === 'function') {
for (const o of enabled) {
for (const evName of o.publishes || []) {
try { (ctx as any).on(String(evName), onSessionEvent);} catch { /* 未知事件名无副作用 */}
}
}
}
} catch (e) { log('warn', `器官注册表读取失败（忽略）：${errMsg(e)}`);}
});

// ---------- 4) 夜间巩固预览（03:00，只生成预览不自动落盘） ----------
if (config.nightlyPreview!== false) {
const runNightly = (): void => {
void coreReady.then((core) => {
if (!core) return;
try { const p: any = core.consolidatePreview({}); log('info', `夜间巩固预览已生成：${p?.preview_id || '?'}`);}
catch (e) { log('warn', `夜间巩固预览失败：${errMsg(e)}`);}
});
};
let scheduled = '';
try {
const jobs: any = (ctx as any)?.jobs;
if (jobs && typeof jobs.schedule === 'function') { jobs.schedule('0 3 * * *', runNightly); scheduled = 'jobs.schedule';}
} catch { /* 降级到定时器 */}
if (!scheduled) {
try {
const setT: any = typeof (ctx as any)?.setTimeout === 'function'? (ctx as any).setTimeout.bind(ctx): setTimeout;
const setI: any = typeof (ctx as any)?.setInterval === 'function'? (ctx as any).setInterval.bind(ctx): setInterval;
const next = new Date(); next.setHours(3, 0, 0, 0);
if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
setT(() => { runNightly(); setI(runNightly, 24 * 3600 * 1000);}, next.getTime() - Date.now());
scheduled = 'timer';
} catch (e) { log('warn', `夜间巩固注册失败：${errMsg(e)}`);}
}
log(scheduled? 'info': 'warn', scheduled? `夜间巩固预览已注册（${scheduled}，每日 03:00）`: '夜间巩固未能注册，可用宿主 cron 调 core CLI 替代');
}

// ---------- 5.0) 面板 QQ 页钩子（器官就绪前返回未就绪状态；就绪后直通器官的同一份存储） ----------
const qqHooks = config.qqEnabled === false? undefined: {
status: (): any => (qqRef.organ? qqRef.organ.status(): { ready: false, enabled: true, connected: false, hostAvailable: false,
bot: { uin: '', nickname: ''}, ownerUin: (config.qqOwnerUin && config.qqOwnerUin!== 'FILL_ME')? config.qqOwnerUin: '',
dryRun: config.qqDryRun!== false, proactiveDryRun: config.qqProactiveDryRun!== false, groupPolicy: config.qqGroupPolicy || 'mention-only',
whitelist: { ownerUin: '', users: [], groups: []}, ignored: { count: 0, distinct: 0, lastUin: '', lastAt: '', attempts: []},
params: null, paramDefs: [], proactive: null, qzone: null, avatar: null, media: null, stickers: null, vision: null, voice: null, dryRunDrafts: [], recentIngested: [], inbox: []}),
setDryRun: (v: boolean): any => (qqRef.organ? qqRef.organ.setDryRun(v): { ok: false, error: 'QQ 器官未就绪'}),
setProactiveDryRun: (v: boolean): any => (qqRef.organ? qqRef.organ.setProactiveDryRun(v): { ok: false, error: 'QQ 器官未就绪'}),
whitelistAdd: (kind: string, id: string): any => (qqRef.organ? (kind === 'group'? qqRef.organ.whitelist.addGroup(id): qqRef.organ.whitelist.addUser(id)): { ok: false, error: 'QQ 器官未就绪'}),
whitelistRemove: (kind: string, id: string): any => (qqRef.organ? (kind === 'group'? qqRef.organ.whitelist.removeGroup(id): qqRef.organ.whitelist.removeUser(id)): { ok: false, error: 'QQ 器官未就绪'}),
promoteIgnored: (kind: string, id: string): any => (qqRef.organ? qqRef.organ.whitelist.promote(kind === 'group'? 'group': 'user', id): { ok: false, error: 'QQ 器官未就绪'}),
setParams: (p: any): any => (qqRef.organ? { ok: true, params: qqRef.organ.params.set(p || {})}: { ok: false, error: 'QQ 器官未就绪'}),
};

// ---------- 5) DSH 插件面板（只读观察窗；参考 Aurabot 双半结构 + dsh-qq 双通道） ----------
// 宿主路由 /yishu 优先，拿不到 webServer 时回退自起 127.0.0.1:panelPort；本体面板（18765）始终保留，
// 三个入口看同一份记忆。面板模块动态加载：加载失败只少一个观察窗，工具与注入不受影响。
if (config.panel!== false) {
void coreReady.then(async (core) => {
if (!core) return;
try {
// 编译形态（dist/*.js）优先：DSH 桌面版的 web boot 不转译 TS，插件必须以纯 JS 交付；
// 源码形态（自测 / 源码版 DSH）下 dist 不存在，自动回退同目录的 panel.ts。
const panelUrl = existsSync(new URL('./panel.js', import.meta.url) as any)
? new URL('./panel.js', import.meta.url).href
: new URL('./panel.ts', import.meta.url).href;
const mod: any = await import(panelUrl);
mod.startDshPanel({ core, ctx, dataDir: config.dataDir || process.env.YISHU_DATA_DIR || 'data', log,
panelPort: config.panelPort, routePath: config.panelRoute, fallbackDelayMs: config.panelFallbackDelayMs, qq: qqHooks });
} catch (e) { log('warn', `DSH 面板启动失败（忽略，工具不受影响）：${errMsg(e)}`);}
});
}

// ---------- 6) QQ 器官（纯传输 + 策略；记忆/人格/心情只在 core，见 src/qq.ts 头注） ----------
// SnowLuma/OneBot 是管道，宿主 agent 是嘴，core 是唯一的脑。器官启动失败只少一条通道，
// 记忆工具、面板、MCP 均不受影响。回复机制与回退见 qq.ts 的 HostSessionAdapter 说明。
if (config.qqEnabled!== false) {
void coreReady.then(async (core) => {
if (!core) return;
try {
const qqUrl = existsSync(new URL('./qq.js', import.meta.url) as any)
? new URL('./qq.js', import.meta.url).href
: new URL('./qq.ts', import.meta.url).href;
const mod: any = await import(qqUrl);
qqRef.organ = mod.startQqOrgan({ core, ctx, dataDir: config.dataDir || process.env.YISHU_DATA_DIR || 'data', log,
config: { ownerUin: config.qqOwnerUin, snowlumaConfigDir: config.qqSnowlumaConfigDir, dryRun: config.qqDryRun,
proactiveDryRun: config.qqProactiveDryRun, groupPolicy: config.qqGroupPolicy, workspaceDir: config.qqWorkspaceDir,
agentPreset: config.qqAgentPreset, visionMode: config.qqVisionMode,
whisperBin: config.qqWhisperBin, whisperModel: config.qqWhisperModel, ffmpegBin: config.qqFfmpegBin,
silkDecodeScript: config.qqSilkDecodeScript,
tagScript: config.qqTagScript, speakerScript: config.qqSpeakerScript, nodeBin: config.qqNodeBin }});
} catch (e) { log('warn', `QQ 器官启动失败（忽略，其余能力不受影响）：${errMsg(e)}`);}
});
}

log('info', '忆枢插件已加载（降级策略：任一钩子缺失只跳过该能力）');
}
