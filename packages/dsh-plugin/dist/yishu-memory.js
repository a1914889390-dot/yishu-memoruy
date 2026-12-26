import { appendFileSync, existsSync, renameSync, statSync } from 'node:fs';
import { join as joinPath } from 'node:path';
// 工具面单一来源（P1 #12 / A40 收口）：七个 memory_* 工具的定义与 handler 只
// 在 core/src/tools.js 一处，MCP 服务端共用同一份。静态相对导入与 corePath 的
// 既有相对几何一致（../../core/src/…），源码/构建/生产 bundle 三种布局同解。
import { MEMORY_TOOLS, createMemoryToolHandler } from '../../core/src/tools.js';
export const name = 'yishu-memory';
export const inject = ['tools'];
const errMsg = (e) => String(e?.message || e);
const asText = (v) => {
    try {
        return typeof v === 'string' ? v : JSON.stringify(v, null, 2);
    }
    catch {
        return String(v);
    }
};
// ---------- 置信信号工具面转写（P1 #8b / N1；P1 #12 起单一来源） ----------
// 转写实现（recallToolResult / PERSON_TIER_NOTE）已随 A40 收口迁入单一来源
// core/src/tools.js（8b 时两面各一份镜像、「改口径两处同改」的纪律就此退休）。
// 这里只做再导出，保住既有引用面（自测与本文件旧调用点）不破。
export { PERSON_TIER_NOTE, recallToolResult } from '../../core/src/tools.js';
// 宿主会话简报的事实行：与 QQ 器官 briefFactText（qq.ts）同一呈现口径——
// fuzzy 事实在出处之前带「（记不太准）」后缀；tier 缺失按无后缀（旧行为）。
export function hostFactLine(f) {
    return `事实：${f.subject}｜${f.predicate}｜${f.object}${f.tier === 'fuzzy' ? '（记不太准）' : ''}（出处：${(f.sources || []).join(',') || f.fact_id}）`;
}
// 宿主简报的人物 ToM 尾句（P1 #11 / N6 简报消费）：core.briefing 的 people
// 条目带 tom 摘要（各类最近条目，老 core 无此字段 → 空串、行为与接线前
// 一致）。措辞纪律：整句挂在「你对他的推测」名下、逐项动词用「想要/知道/
// 可能误会/以为你」——ToM 记的是推断不是事实，呈现层不许洗成准话；单项
// 截 40 字防简报膨胀，无任何内容时整段缺席。
export function hostTomClause(p) {
    const tom = p?.tom;
    if (!tom)
        return '';
    const cut = (s) => { const t = String(s || '').trim(); return t.length > 40 ? `${t.slice(0, 40)}…` : t; };
    const parts = [];
    const w = tom.wants?.[tom.wants.length - 1];
    if (w && cut(w.text))
        parts.push(`他想要「${cut(w.text)}」`);
    const k = tom.knows?.[tom.knows.length - 1];
    if (k && cut(k.text))
        parts.push(`他知道「${cut(k.text)}」`);
    const m = tom.misconceptions?.[tom.misconceptions.length - 1];
    if (m && cut(m.text))
        parts.push(`他可能误会「${cut(m.text)}」`);
    if (tom.believes_about_owner && cut(tom.believes_about_owner.text))
        parts.push(`他以为你「${cut(tom.believes_about_owner.text)}」`);
    return parts.length ? `；你对他的推测（只是推测、未必属实）：${parts.join('；')}` : '';
}
let cachedBriefing = '';
let lastSessionText = '';
// 事件探针白名单（消失轮诊断片）：只记轮级事件，高频事件（step/*、
// agent/inbox/spliced 等）不落盘——判读纯函数，apply 内的探针与自测共用。
const PROBE_KEEP_TYPES = new Set(['turn/start', 'turn/end', 'user/message', 'assistant/message']);
export function probeKeepsType(type) { return PROBE_KEEP_TYPES.has(type); }
export function apply(ctx, config = {}) {
    const log = (level, msg) => {
        const line = `[yishu] ${msg}`;
        try {
            const fn = ctx?.logger?.[level];
            if (typeof fn === 'function') {
                fn.call(ctx.logger, line);
                return;
            }
        }
        catch { /* 忽略日志失败 */ }
        if (level === 'error')
            console.error(line);
        else if (level === 'warn')
            console.warn(line);
        else
            console.log(line);
    };
    // ---------- 加载记忆本体（失败则降级：工具注册但返回未就绪） ----------
    const coreReady = (async () => {
        try {
            const corePath = config.corePath || new URL('../../core/src/index.js', import.meta.url).href;
            const mod = await import(corePath);
            const core = new mod.MemoryCore({
                dataDir: config.dataDir || process.env.YISHU_DATA_DIR || 'data',
                configPath: config.configPath || process.env.YISHU_CONFIG,
                registryPath: config.registryPath || process.env.YISHU_REGISTRY || new URL('../../../organs/registry.yaml', import.meta.url).href,
            });
            refreshBriefing(core);
            log('info', '记忆本体已加载');
            return core;
        }
        catch (e) {
            log('warn', `记忆本体加载失败，插件降级运行：${errMsg(e)}`);
            return null;
        }
    })();
    // ---------- 配置跨进程生效（P1 #10 / A16） ----------
    // 面板改参写 config.yaml 后，本进程每 30 秒对一次 mtime：变了就热重载（core 内
    // 换 cfg 对象，各消费点现读即通），不必等插件重启。重载失败（文件被改坏）时
    // core 保留旧配置并返回 error，这里打 warn 留痕——不静默、也不崩进程。
    coreReady.then((core) => {
        if (!core || typeof core.reloadConfigIfChanged !== 'function')
            return;
        const reloadCfg = core.reloadConfigIfChanged.bind(core);
        const t = setInterval(() => {
            try {
                const r = reloadCfg();
                if (r && r.changed)
                    log('info', '配置已热重载（config.yaml 变更，A16）');
                else if (r && r.error)
                    log('warn', `配置热重载失败，保留旧配置：${r.error}`);
            }
            catch { /* 轮询失败不扰主流程 */ }
        }, 30000);
        try {
            t?.unref?.();
        }
        catch { /* 忽略 */ }
    }).catch(() => { });
    function refreshBriefing(core) {
        if (!core)
            return;
        try {
            const b = core.briefing({ domains: ['life', 'world', 'self'] }); // grind23：宿主会话简报恒用默认领域组——财经只经 QQ 话题门进聊天语境，不从这条通道漏
            const lines = [''];
            // 人格指令：core 提供 compilePersonaPrompt 时把全局人格编译文本拼进注入（特性检测，旧版 core 跳过）
            try {
                if (typeof core.compilePersonaPrompt === 'function') {
                    const pp = core.compilePersonaPrompt();
                    if (typeof pp === 'string' && pp.trim())
                        lines.push(`人格：${pp.trim()}`);
                }
            }
            catch { /* 人格拼接口失败不影响简报注入 */ }
            for (const p of b.projects || [])
                lines.push(`项目 ${p.name}：${p.status || '进行中'}${(p.blockers || []).length ? `；卡点：${p.blockers.join('；')}` : ''}（出处：${(p.sources || []).join(',')}）`);
            for (const p of (b.people || []).slice(0, 5))
                lines.push(`人物 ${p.name}：好感度 ${p.affinity}，最近互动 ${p.last_interaction_at || '无'}${p.recent ? `，近况：${p.recent.summary}` : ''}${hostTomClause(p)}`);
            for (const f of (b.facts || []).slice(0, 5))
                lines.push(hostFactLine(f)); // 置信呈现（P1 #8b）：fuzzy 事实带「（记不太准）」后缀，与 QQ 器官同口径
            // 前瞻段（P1 #9d / grind43）：宿主会话侧也知道她有什么待赴的事；core.briefing 无 armed 时整段缺席，这里自然无行。QQ 器官有自抄缓存，不走这条。
            const prosSeg = b.prospective;
            if (prosSeg && prosSeg.total_armed) {
                const gname = { standing: '长期约定', time: '约定', event: '待触发·事件', person: '待触发·人物', topic: '待触发·话题' };
                for (const g of ['standing', 'time', 'event', 'person', 'topic']) {
                    for (const it of prosSeg[g] || [])
                        lines.push(`待赴事项（${gname[g] || g}）：${it.content}${it.trigger?.at ? `（时间：${String(it.trigger.at).slice(0, 16).replace('T', ' ')}）` : ''}`);
                }
            }
            cachedBriefing = lines.length > 1 ? lines.join('\n') : '';
        }
        catch (e) {
            log('warn', `简报刷新失败：${errMsg(e)}`);
        }
    }
    const withCore = async (fn) => {
        const core = await coreReady;
        if (!core)
            return JSON.stringify({ error: '忆枢本体未就绪（core 加载失败），请检查 dataDir/corePath 配置' });
        try {
            return asText(await fn(core));
        }
        catch (e) {
            return JSON.stringify({ error: errMsg(e) });
        }
    };
    // QQ 器官句柄（第 6 节在 core 就绪后异步填充；工具与面板钩子都经它转发，未就绪时如实报错/显示未就绪）
    const qqRef = { organ: null };
    const withQq = async (fn) => {
        const q = qqRef.organ;
        if (!q)
            return JSON.stringify({ error: 'QQ 器官未就绪或未启用（检查 qqEnabled 与插件日志）' });
        try {
            return asText(await fn(q));
        }
        catch (e) {
            return JSON.stringify({ error: errMsg(e) });
        }
    };
    // ---------- 1) 工具注册 ----------
    // 记忆七工具：定义与 handler 全部来自单一来源（core/src/tools.js），本面只做
    // 两件本地事——把 DSH 的 ToolDefinition 形态拼出来（parameters 与 inputSchema
    // 同给全量 schema：收口前 parameters 只剩残缺子集，若宿主按 parameters 校验
    // 入参，模型连 fact/affect 都传不进来，这正是 A40 缩水面的一部分），以及注入
    // 面级身份缺省（origin 'self'、context 'dsh-tool'，与收口前原生面落账口径
    // 一致）。handler 按 core 实例缓存（WeakMap），execute 仍走 withCore 的未就绪
    // 降级口径。据此本面与 MCP 面的工具清单/参数/描述逐项 diff 为零（自测组 62）。
    const memoryHandlerByCore = new WeakMap();
    const memoryToolCall = (core, name, a) => {
        let h = memoryHandlerByCore.get(core);
        if (!h) {
            h = createMemoryToolHandler(core, { dataDir: config.dataDir || process.env.YISHU_DATA_DIR || 'data', defaultOrigin: 'self', defaultContext: 'dsh-tool' });
            memoryHandlerByCore.set(core, h);
        }
        return h(name, a || {});
    };
    const memoryToolDefs = MEMORY_TOOLS.map((t) => ({
        name: t.name, description: t.description, inputSchema: t.inputSchema, parameters: t.inputSchema,
        execute: (a) => withCore((c) => memoryToolCall(c, t.name, a)),
    }));
    const toolDefs = [
        ...memoryToolDefs,
        { name: 'qq_chats', description: 'QQ 收件箱：宿主会话不可用时排队的 QQ 聊天（按会话分组，含待处理消息）',
            inputSchema: { type: 'object', properties: {} },
            parameters: { type: 'object', properties: {} },
            execute: () => withQq((q) => ({ chats: q.listInbox() })) },
        { name: 'qq_reply', description: '向收件箱里某个 QQ 会话发送回复（chat_key 如 private:12345 / group:67890；受回复试运行开关约束，试运行时只写草稿）',
            inputSchema: { type: 'object', properties: { chat_key: { type: 'string' }, text: { type: 'string' } }, required: ['chat_key', 'text'] },
            parameters: { type: 'object', properties: { chat_key: { type: 'string' }, text: { type: 'string' } }, required: ['chat_key', 'text'] },
            execute: (a) => withQq((q) => q.replyInbox(String(a?.chat_key || ''), String(a?.text || ''))) },
    ];
    let toolsRegistered = 0;
    try {
        const reg = ctx?.tools?.register;
        if (typeof reg === 'function') {
            for (const def of toolDefs) {
                try {
                    reg.call(ctx.tools, def);
                    toolsRegistered++;
                }
                catch {
                    try {
                        reg.call(ctx.tools, def.name, def);
                        toolsRegistered++;
                    }
                    catch (e) {
                        log('warn', `工具 ${def.name} 注册失败：${errMsg(e)}`);
                    }
                }
            }
        }
        else {
            log('warn', 'ctx.tools.register 不存在，工具未注册（可改走 MCP 路线）');
        }
    }
    catch (e) {
        log('warn', `工具注册异常：${errMsg(e)}`);
    }
    log('info', `工具注册完成：${toolsRegistered}/${toolDefs.length}`);
    // ---------- 2) systemPrompt 注入（探测多种形态） ----------
    if (config.injectBriefing !== false) {
        try {
            const sp = ctx?.systemPrompt;
            const provider = () => cachedBriefing;
            let via = '';
            if (sp) {
                for (const m of ['provide', 'register', 'add', 'use']) {
                    if (typeof sp[m] === 'function') {
                        try {
                            sp[m](provider);
                            via = m;
                            break;
                        }
                        catch { /* 试下一个 */ }
                    }
                }
                if (!via && typeof sp.push === 'function') {
                    try {
                        sp.push(provider);
                        via = 'push';
                    }
                    catch { /* 降级 */ }
                }
            }
            log(via ? 'info' : 'warn', via ? `systemPrompt 注入已挂接（${via}）` : '未找到可用的 systemPrompt 扩展点，跳过注入（工具路线不受影响）');
        }
        catch (e) {
            log('warn', `systemPrompt 挂接异常：${errMsg(e)}`);
        }
    }
    // ---------- 3) 会话事件 → 情节流 ----------
    // 真机契约（DSH 0.2.0-rc.2，从宿主代码核实）：ctx.on('session/event', (session, event) => …)，
    // event = { type, seq, time, data }；type ∈ SessionEventMap（turn/start、turn/end、step/*、
    // user/message、assistant/message、tool/call …）。user/message 的 data 是 UserMessage：
    // content 为内容块数组，文本块形如 { type: 'text', text }。旧实现把第一个参数（session 对象）
    // 当成事件本体找文本，永远找不到——这是真机自动捕获为 0 的根因，本节按真实契约重写。
    const textFromContent = (content) => {
        if (typeof content === 'string')
            return content;
        if (Array.isArray(content))
            return content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
        return '';
    };
    const extractText = (event) => {
        const d = event?.data;
        if (!d || typeof d !== 'object')
            return null;
        const cands = [textFromContent(d.content), typeof d.text === 'string' ? d.text : '', textFromContent(d.message?.content), typeof d.message?.text === 'string' ? d.message.text : ''];
        for (const c of cands)
            if (c && c.trim().length >= 2)
                return c.trim();
        return null;
    };
    const seenEventKeys = new Set();
    // 事件探针（消失轮诊断片，2026-11-15 改长效）：原实现是 2026-11-06 活测期的
    // 一次性诊断——进程生命周期内只写前 50 条，且每种事件都计数（step/*、
    // agent/inbox/spliced 等每轮数十条），额度在 2026-11-15 10:44:02 用尽后整日
    // 静默，15:28 消失轮因此无一手日志。改长效：只记轮级事件（turn/start、
    // turn/end、user/message、assistant/message——「成轮→生成→收尾」的骨架跳），
    // 高频事件不落盘；文件 ≥1MB 时轮转一份 .1 旧档，不无限涨。
    const PROBE_MAX_BYTES = 1024 * 1024;
    let probeDataDir = 'data';
    probeDataDir = config.dataDir || process.env.YISHU_DATA_DIR || 'data';
    const probeEvent = (event, extra) => {
        const type = String(event?.type || '');
        if (!probeKeepsType(type))
            return;
        try {
            const file = joinPath(probeDataDir, 'event-probe.log');
            try {
                const st = statSync(file);
                if (st && st.size >= PROBE_MAX_BYTES)
                    renameSync(file, `${file}.1`);
            }
            catch { /* 文件不在/轮转失败照常追加 */ }
            appendFileSync(file, `${new Date().toISOString()} ${type} keys=${Object.keys(event?.data || {}).join(',')} ${extra}\n`);
        }
        catch { /* 探针失败绝不影响宿主 */ }
    };
    const onSessionEvent = (a, b) => {
        try {
            // 双路归一：(session, event) 为真实形态；单参数且自带 type 的按事件本体处理（mock/旧形态兼容）
            const event = (b && typeof b === 'object' && typeof b.type === 'string') ? b : a;
            const session = (event === b) ? a : undefined;
            if (!event || typeof event.type !== 'string')
                return;
            if (event.type === 'turn/end') { // 轮次结束：只刷新简报缓存，不落盘
                probeEvent(event, 'briefing-refresh');
                void coreReady.then((core) => { if (core)
                    refreshBriefing(core); });
                return;
            }
            if (event.type !== 'user/message') {
                probeEvent(event, 'ignored');
                return;
            }
            const text = extractText(event);
            probeEvent(event, `user-text-len=${text ? text.length : 0}`);
            if (!text || text === lastSessionText)
                return;
            const sid = String(session?.header?.id || session?.id || 'unknown');
            // 内部会话排除（有自己的生活）：QQ 器官的自由学习会话里注入的是给她自己的学习
            // 指令，不是任何人说的话——按会话 id 跳过捕获，免得自己的指令以耳闻面貌落进情节记忆。
            try {
                const qqOrgan = qqRef.organ;
                if (qqOrgan && typeof qqOrgan.isInternalSession === 'function' && qqOrgan.isInternalSession(sid)) {
                    probeEvent(event, 'internal-session');
                    return;
                }
            }
            catch { /* 判定失败按普通会话处理 */ }
            if (event.seq != null) {
                const key = `${sid}:${event.seq}`;
                if (seenEventKeys.has(key))
                    return;
                seenEventKeys.add(key);
                if (seenEventKeys.size > 500)
                    seenEventKeys.clear();
            }
            lastSessionText = text;
            void coreReady.then((core) => {
                if (!core)
                    return;
                try {
                    core.writeEvent({ summary: text, organ: 'ear', type: 'perception', context: 'dsh-session', origin: 'utterance' });
                    refreshBriefing(core);
                }
                catch (e) {
                    log('warn', `会话事件落盘失败：${errMsg(e)}`);
                }
            });
        }
        catch { /* 事件处理绝不反噬宿主 */ }
    };
    try {
        if (typeof ctx?.on === 'function') {
            for (const evName of ['session/event', 'session/created', 'session/settled', 'session/turn']) {
                try {
                    ctx.on(evName, onSessionEvent);
                }
                catch { /* 未知事件名无副作用 */ }
            }
            log('info', '会话事件订阅已尝试（session/event 等）');
        }
        else
            log('warn', 'ctx.on 不存在，跳过会话事件捕获（可用 memory_write 工具手动写入）');
    }
    catch (e) {
        log('warn', `会话事件订阅异常：${errMsg(e)}`);
    }
    // ---------- 3.5) 器官注册表：列出已启用器官，并按启用状态订阅其发布事件 ----------
    // 注册表读不到（旧部署没有 organs/registry.yaml）时整段跳过，行为与未引入注册表时完全一致。
    void coreReady.then((core) => {
        if (!core || typeof core.readRegistry !== 'function')
            return;
        try {
            const reg = core.readRegistry();
            const organs = (reg && reg.organs) || [];
            if (!organs.length)
                return;
            const enabled = organs.filter((o) => o && o.enabled && o.status !== 'not_installed');
            log('info', `器官注册表：共 ${organs.length} 个，已启用 ${enabled.length} 个${enabled.length ? `：${enabled.map((o) => o.name || o.id).join('、')}` : ''}`);
            if (typeof ctx?.on === 'function') {
                for (const o of enabled) {
                    for (const evName of o.publishes || []) {
                        try {
                            ctx.on(String(evName), onSessionEvent);
                        }
                        catch { /* 未知事件名无副作用 */ }
                    }
                }
            }
        }
        catch (e) {
            log('warn', `器官注册表读取失败（忽略）：${errMsg(e)}`);
        }
    });
    // ---------- 4) 夜间巩固触发面（批10 / A39 迁出，本插件不再注册） ----------
    // 原实现在此以宿主 jobs.schedule → ctx 定时器逐级降级注册 03:00 预览生成：
    // 生产三夜零触发——两条路都与宿主插件上下文同生死，日志又走宿主内部通道、
    // 文件侧无留痕不可外验（诊断见 BATCH10-A39-REPORT）。触发面已迁到面板独立
    // 进程（18765，不随 DSH 重启、守护巡检保活）的分钟节拍 + 过点追赶，统一走
    // core.nightlyConsolidate（mode/schedule 每次现读 config、mode=auto 同 run
    // 落盘）。本插件不注册任何夜间定时器，避免双触发面。
    // ---------- 5.0) 面板 QQ 页钩子（器官就绪前返回未就绪状态；就绪后直通器官的同一份存储） ----------
    const qqHooks = config.qqEnabled === false ? undefined : {
        status: () => (qqRef.organ ? qqRef.organ.status() : { ready: false, enabled: true, connected: false, hostAvailable: false,
            bot: { uin: '', nickname: '' }, ownerUin: (config.qqOwnerUin && config.qqOwnerUin !== 'FILL_ME') ? config.qqOwnerUin : '',
            dryRun: config.qqDryRun !== false, proactiveDryRun: config.qqProactiveDryRun !== false, groupPolicy: config.qqGroupPolicy || 'mention-only',
            whitelist: { ownerUin: '', users: [], groups: [] }, ignored: { count: 0, distinct: 0, lastUin: '', lastAt: '', attempts: [] },
            people: { lastChatAtByPerson: {} },
            life: { sources: [] },
            params: null, paramDefs: [], proactive: null, qzone: null, avatar: null, media: null, stickers: null, vision: null, voice: null, dryRunDrafts: [], recentIngested: [], inbox: [] }),
        setDryRun: (v) => (qqRef.organ ? qqRef.organ.setDryRun(v) : { ok: false, error: 'QQ 器官未就绪' }),
        setProactiveDryRun: (v) => (qqRef.organ ? qqRef.organ.setProactiveDryRun(v) : { ok: false, error: 'QQ 器官未就绪' }),
        whitelistAdd: (kind, id) => (qqRef.organ ? (kind === 'group' ? qqRef.organ.whitelist.addGroup(id) : qqRef.organ.whitelist.addUser(id)) : { ok: false, error: 'QQ 器官未就绪' }),
        whitelistRemove: (kind, id) => (qqRef.organ ? (kind === 'group' ? qqRef.organ.whitelist.removeGroup(id) : qqRef.organ.whitelist.removeUser(id)) : { ok: false, error: 'QQ 器官未就绪' }),
        promoteIgnored: (kind, id) => (qqRef.organ ? qqRef.organ.whitelist.promote(kind === 'group' ? 'group' : 'user', id) : { ok: false, error: 'QQ 器官未就绪' }),
        setParams: (p) => (qqRef.organ ? { ok: true, params: qqRef.organ.params.set(p || {}) } : { ok: false, error: 'QQ 器官未就绪' }),
        museSend: (text, clientMsgId) => (qqRef.organ ? qqRef.organ.musePost(text, clientMsgId) : { ok: false, error: 'QQ 器官未就绪' }),
        museRead: (cursor, ack) => (qqRef.organ ? qqRef.organ.museRead(cursor, ack) : { ok: false, error: 'QQ 器官未就绪' }),
        exprTestRender: (card) => (qqRef.organ ? qqRef.organ.exprTestRender(card) : Promise.resolve({ ok: false, error: 'QQ 器官未就绪' })),
    };
    // ---------- 5) DSH 插件面板（只读观察窗；参考 Aurabot 双半结构 + dsh-qq 双通道） ----------
    // 宿主路由 /yishu 优先，拿不到 webServer 时回退自起 127.0.0.1:panelPort；本体面板（18765）始终保留，
    // 三个入口看同一份记忆。面板模块动态加载：加载失败只少一个观察窗，工具与注入不受影响。
    if (config.panel !== false) {
        void coreReady.then(async (core) => {
            if (!core)
                return;
            try {
                // 编译形态（dist/*.js）优先：DSH 桌面版的 web boot 不转译 TS，插件必须以纯 JS 交付；
                // 源码形态（自测 / 源码版 DSH）下 dist 不存在，自动回退同目录的 panel.ts。
                const panelUrl = existsSync(new URL('./panel.js', import.meta.url))
                    ? new URL('./panel.js', import.meta.url).href
                    : new URL('./panel.ts', import.meta.url).href;
                const mod = await import(panelUrl);
                mod.startDshPanel({ core, ctx, dataDir: config.dataDir || process.env.YISHU_DATA_DIR || 'data', log,
                    panelPort: config.panelPort, routePath: config.panelRoute, fallbackDelayMs: config.panelFallbackDelayMs, qq: qqHooks });
            }
            catch (e) {
                log('warn', `DSH 面板启动失败（忽略，工具不受影响）：${errMsg(e)}`);
            }
        });
    }
    // ---------- 6) QQ 器官（纯传输 + 策略；记忆/人格/心情只在 core，见 src/qq.ts 头注） ----------
    // SnowLuma/OneBot 是管道，宿主 agent 是嘴，core 是唯一的脑。器官启动失败只少一条通道，
    // 记忆工具、面板、MCP 均不受影响。回复机制与回退见 qq.ts 的 HostSessionAdapter 说明。
    if (config.qqEnabled !== false) {
        void coreReady.then(async (core) => {
            if (!core)
                return;
            try {
                const qqUrl = existsSync(new URL('./qq.js', import.meta.url))
                    ? new URL('./qq.js', import.meta.url).href
                    : new URL('./qq.ts', import.meta.url).href;
                const mod = await import(qqUrl);
                qqRef.organ = mod.startQqOrgan({ core, ctx, dataDir: config.dataDir || process.env.YISHU_DATA_DIR || 'data', log,
                    config: { ownerUin: config.qqOwnerUin, snowlumaConfigDir: config.qqSnowlumaConfigDir, dryRun: config.qqDryRun,
                        proactiveDryRun: config.qqProactiveDryRun, groupPolicy: config.qqGroupPolicy, workspaceDir: config.qqWorkspaceDir,
                        agentPreset: config.qqAgentPreset, visionMode: config.qqVisionMode,
                        whisperBin: config.qqWhisperBin, whisperModel: config.qqWhisperModel, ffmpegBin: config.qqFfmpegBin,
                        silkDecodeScript: config.qqSilkDecodeScript,
                        tagScript: config.qqTagScript, speakerScript: config.qqSpeakerScript, nodeBin: config.qqNodeBin,
                        ttsPython: config.qqTtsPython, ttsSidecarScript: config.qqTtsSidecarScript, ttsPort: config.qqTtsPort } });
            }
            catch (e) {
                log('warn', `QQ 器官启动失败（忽略，其余能力不受影响）：${errMsg(e)}`);
            }
        });
    }
    log('info', '忆枢插件已加载（降级策略：任一钩子缺失只跳过该能力）');
}
