// 忆枢 · QQ 器官（纯传输 + 策略层；单一大脑原则）
// 架构纪律（用户 2026-11-05 拍板）：记忆 / 心情 / 好感度 / 人格只存在于忆枢 core 一处。
// 本模块只是「器官」：SnowLuma/OneBot 是传输管道；DSH 宿主 agent 是唯一的嘴（借宿主的脑子说话，
// 但人格、记忆、简报全部由 core 编译供给）；本模块自身不存第二套记忆/人格/心情。
// 职责：网关发现与连接、白名单闸门、消息归一化与 core 入库、片段沉降、宿主会话回复调度、
//      主人命令、主动聊天调度（参数化 + 代码层钳制）、面板状态供给。
// 全部外部钩子做特性检测 + try/catch：宿主会话服务不可用时自动降级为「收件箱 + qq_chats/qq_reply 工具」，
// 绝不伪造集成、绝不反噬插件其余能力。零第三方依赖（Node 24 内置 WebSocket/fetch）。
// 识图（Phase 1c-1）：宿主模型 deepseek-flash 原生支持图片输入，路线 = 图片块进会话，不另调视觉 API。
// 白名单内的图片下载落盘（media/ 内容寻址）→ 情节事件带媒体引用 → 回合时经宿主附件服务
// （ctx.get('attachments')）准入成文档形状的图片块随 followup 发出；准入/发送任一步失败都降级纯文本。
// 每张下载图同时进表情包收藏（stickers/）；收藏的发送（斗图）见文件后部「斗图」一节。
// 识图二轮（Vision Round 2）：A) 图意入记忆——带图轮次附存档要求，她在回复末尾写 ⟦图意：…⟧，
// 插件交付前剥离并存进媒体记录 + annotation 情节事件（原感知事件 append-only 不改）；
// B) 动图抽帧——多帧 GIF 经 ffmpeg 抽至多 4 帧按序进会话（原图仍是媒体库唯一存储项），
// 失败/无 ffmpeg 一律回落一轮的单图行为。两项各有参数开关（visionCaptionEnabled / visionGifFramesEnabled）。
// 语音听（Phase 1c-2a）：白名单语音经 OneBot get_record 取回本地文件（网关与插件同机）→
// 与图片同一媒体库内容寻址落盘 → whisper.cpp 子进程转写（非 wav 先经 ffmpeg 转 16kHz 单声道）→
// 转写文本替换正文里的 [语音] 占位进会话与记忆；同 sha 转写只做一次（voice/transcripts.json 缓存）。
// 转写栈是部署时在笔记本上单独下载的自包含二进制（插件只按可配置路径调子进程）：
// 本机没有 ffmpeg/python 也没关系；二进制缺失/转写失败一律降级回 [语音] 占位，绝不拦回复通道。
// 像人包一（2026-11-06，表达层 + 时间层）：① 时间感——每轮正文折进当前时间（日期/星期/时刻），
// 与上轮间隔 ≥2h 追加间隔注记（同日说小时、隔日点明「隔了一夜」、多日说天数），间隔账存
// qq-state.json 的 lastTurnAt；② 约定落账——上下文里明规：带时间的托付（叫我/提醒我+时间）
// 必须当场用 memory_drive 登记预期记忆（content 以「约定：」打头、time 触发、person_id=提出者），
// 调度器认标记豁免安静时段（赴约不是打扰；但主动试运行仍是总闸，见 proactiveTick 注释）；
// ③ 图片语境（识图三轮行为层）——带图轮次追加语境引导：先判对方为什么发、接言外之意，
// 不复述画面（图意存档是另一回事，照旧）；④ 真表情——回复里的 [表情:N] 在交付时转成
// OneBot face 段发送（无标记仍走纯文本旧路径；试运行草稿保留标记原文，可读可查）。
// 听觉二期（Phase 1c-2b 前置，2026-11-06）：语音归一到 16k wav 后多跑两条旁路（与转写同一套
// 可注入子进程缝，脚本是部署时拷到 tools/ 的参考实现，非仓库依赖）：
//   · 声音事件标注（zipformer-small AudioSet 分类，tag-cli.cjs）——SenseVoice 分不清环境音
//     还会硬编文本（咳嗽样本实测输出 "."/"Good."）：策划集里的非语音事件（咳嗽/清嗓/笑/哭/
//     喷嚏/叹气/喘气/鼾声/咀嚼…）概率 ≥0.35 且（无转写 或 Speech 概率 <0.5）→ 整段按声音
//     事件处理，正文变「（语音里是<事件>）」、丢弃幻听转写；真说话带强笑/哭事件（≥0.4）→
//     转写后附一句色彩注记（如「（说话时在笑）」）。判定逻辑是纯函数 decideVoiceEvent。
//   · 声纹记账（CAM++ 192 维向量，speaker-cli.cjs）——只记不用：仅主人、仅「确为说话且
//     转写可信」的语音才更新主人声纹画像（运行均值，voiceprint/owner.json）并把与画像的
//     余弦相似度记进 voiceprint/log.jsonl 供日后校准；画像样本 <2 时不算相似度。
//     短语音的声纹相似度只作弱信号，本轮绝不据此拦截/改回复（spike 实测同人短句仅 0.217）。
// 两条旁路任何失败（脚本/模型缺失、超时、坏输出）一律静默回今天的行为，计数只增不拦。
// 有自己的生活（2026-11-06）：她不只是等消息的应答器——调度器（与主动聊天同一节拍）会给她
// 开一段「自由学习时间」：在她自己的 DSH 会话（life-study，与聊天会话分开）里注入一段自习
// 指令，她可用宿主的网页/搜索工具看看新闻与自己感兴趣的话题，学到的东西由她本人经会话里
// 的忆枢记忆工具过门控落库（插件绝不代写记忆、不采信她的自述计数）。插件侧唯一落库的是
// 确定性解析出的「话题：」行 → life-topics.json 待聊话题库；主人私聊时把最老的一条折进轮次
// 上下文，她回复真交付后才转「已聊」。自习全程静默（不给任何人发消息），安静时段不开课；
// 指令里立死规矩：只读不互动、学不到就直说且一条不许存（诚实闸，防编新闻）。自习会话是
// 内部活动：其注入文本不是任何人说的话，插件的会话自动捕获按会话 id 排除（见 isInternalSession）。
// 发说说（空间表达器官，2026-11-06）：她不只是学、也表达——但人不是按课表发动态的，
// 所以这里没有「到点必发」：调度器同一节拍（无新定时器）里，醒着的每一拍她都掷一次
// 兴致骰（qzoneChancePerTick，默认 0.06/拍；今天学过新东西或攒着待聊话题时 ×3——有
// 新鲜素材的人更想说话），掷中了才开一段「写说说时间」（内部会话 qzone-post，同
// life-study 一样排除自动捕获），在自己的会话里就今天的见闻/话题/心情写一条短说说，
// 插件经 OneBot send_qzone_msg 发到空间（ugc_right=4 好友可见，绝不更宽）。原先的
// 每日上限/最小间隔只是护栏（天花板与地板，不是日程）：满额、间隔未到、安静时段、
// 宿主不可用时连骰都不掷；安静时段绝不发（她也要睡觉，没有豁免）。
// 空间是公开面，第 0 章按最严口径：指令里立死隐私规矩（主人的姓名/号码/行程/健康/原话一律
// 不许出现，只写她自己的感受与公开无妨的小事）；掷中了但没真东西可说，照样回「跳过」
// 一条不发（诚实闸是最后一道，概率管不到它，防鸡汤凑数）。默认试运行（qzoneDryRun=
// true）：只把草稿存进 state 供复核，不真发、也不占每日发帖名额；真发成功才计数、记
// tid，并经 core 写入路径补一条她自己的情节事件。
// 斗图（2026-11-06）：收藏了一柜子表情包只收不发不像人——现在她会回发了。打标是确定性
// 的、零模型调用：标签源是她看图时自述的图意（media-captions.json，与收藏同 sha），对
// 图意文本做关键词匹配得十二种情绪标签，落 stickers/tags.json 懒构建；没图意、或图意
// 里没命中任何关键词的表情包就是没有标签、发不出去（不瞎猜画面情绪）。发送意图走侧
// 信道：她在回复末尾写 ⟦发表情：情绪⟧，交付前剥离（对方永远看不到），正文（分条）全
// 部发完后紧跟着补发一条 OneBot image 段（收藏原图 file://，GIF 也是原文件）；一轮
// 至多一张、同情绪里挑最久没发过的、挑不到绝不拿别的情绪顶替；每会话有冷却防刷屏。
// v1 只跟回复走——主动开场白不带图（上来就甩图更像机器人）。
// 弹性作息 + 生活面板（2026-11-06）：安静时段不再是闹钟式的固定窗口——① 每日浮动：
// 有效窗口按「窗口起始日」确定性漂移 ±20 分钟（纯函数 sleepDriftMinutes，同一天恒同值），
// 睡点醒点像人一样天天略有不同；② 自定早起事件：她在自习里看到值得早起的事（明早的
// 金星伴月），可写「早起：YYYY-MM-DD HH:MM 标签」行登记（parseWakeEventLines 确定性
// 解析，形状闸只放行晨间窗 [04:00,10:00] 与熬夜延长窗 [20:00,次日01:00]，深夜窗拒绝；
// 每滚动 7 天至多 2 次），事件窗 [at−15m, at+45m] 内安静时段对「就这件事敲主人」与
// 自习短暂失效——她会自己醒来，不必主人再定闹钟；约定（主人亲口托付）的豁免维持
// 绝对优先、与浮动无关。发说说不吃早起豁免（公开面动作不半夜干）。状态接口新增
// sleep 块（基础窗/今晚实际窗/浮动量/早起事件）与 life 扩展（待聊话题原文/下课提示/
// 器官名册），供面板「她的生活」一节统一展示与控制（写面仍只有参数端点一条路）。
// 自我感觉（2026-11-06，自知层）：内在生活引擎给了她真实的状态账，本包让她「知道并
// 能说出」——① 状态轨迹：每次状态推进后把当前值按小时桶记进当日轨迹（needsDay），
// 是夜间自述的事实底座；② 自知行：每轮聊天语境在状态行之后再跟一句把「此刻感受」
// 与「今天过得怎么样」合在一起的自知提示，上下文立死规矩——被问「你怎么样」先按
// 状态账如实答，不讨好、不呻吟、不报数字；③ 夜间自述：每晚 21:00 后、入睡前，她在
// 内部会话（self-narrative，同 life-study 排除自动捕获）里用第一人称给自己写一小段
// 当日自述，只许用当日事实稿与状态轨迹里的真事，没发生的不许编；成品双写 core 记忆
// （context=self-narrative）与 data/self-narrative.jsonl，面板「她的生活」可见最新一篇。
// 口径纪律：自述是她基于真账本的自我报告，代码与文案只说「她的自述 / 状态账」。
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
const errMsg = (e) => String(e?.message || e);
const nowIso = () => new Date().toISOString();
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const idArg = (id) => { const n = Number(id); return Number.isSafeInteger(n) && String(n) === id ? n : id; };
// 在 SnowLuma 配置目录里找 onebot_<uin>.json，宽容递归解析出 ws/http 端点（不同版本字段名有出入，
// 按路径关键词归类：路径含 ws → WS 端点，含 http → HTTP 端点；enable=false / disabled=true 的跳过）。
export function discoverSnowluma(configDir) {
    let files = [];
    try {
        files = readdirSync(configDir);
    }
    catch {
        return null;
    }
    const cands = files.filter((f) => /^onebot_\d+\.json$/i.test(f)).sort();
    for (const f of cands) {
        try {
            const raw = JSON.parse(readFileSync(join(configDir, f), 'utf8'));
            const m = /onebot_(\d+)\.json/i.exec(f);
            if (!m)
                continue;
            let ws = null;
            let http = null;
            const walk = (node, path) => {
                if (!node || typeof node !== 'object')
                    return;
                if (typeof node.port === 'number' && node.enable !== false && node.disabled !== true) {
                    const token = String(node.accessToken || node.token || '');
                    const p = path.toLowerCase();
                    if (!ws && (p.includes('ws') || p.includes('websocket')))
                        ws = { port: node.port, token };
                    else if (!http && p.includes('http'))
                        http = { port: node.port, token };
                }
                for (const [k, v] of Object.entries(node))
                    walk(v, `${path}/${k}`);
            };
            walk(raw, '');
            if (ws || http)
                return { botUin: m[1], ws, http, file: f };
        }
        catch { /* 坏文件试下一个 */ }
    }
    return null;
}
class SnowlumaTransport {
    disc;
    log;
    ws = null;
    handler = null;
    backoff = 5000;
    timer = null;
    disposed = false;
    connectedFlag = false;
    constructor(disc, log) { this.disc = disc; this.log = log; }
    botUin() { return this.disc?.botUin ?? null; }
    isConnected() { return this.connectedFlag; }
    start(onEvent) {
        this.handler = onEvent;
        if (!this.disc) {
            this.log('warn', 'QQ 网关：未在 SnowLuma 配置目录发现 onebot_*.json，网关未连接（检查 qqSnowlumaConfigDir）');
            return;
        }
        this.log('info', `QQ 网关：已发现机器人账号 ${this.disc.botUin}（${this.disc.file}，ws=${this.disc.ws?.port ?? '无'} http=${this.disc.http?.port ?? '无'}）`);
        this.connect();
    }
    scheduleRetry() {
        if (this.disposed)
            return;
        const wait = this.backoff;
        this.backoff = Math.min(60000, this.backoff * 2);
        this.timer = setTimeout(() => this.connect(), wait);
        try {
            this.timer?.unref?.();
        }
        catch { /* 忽略 */ }
    }
    connect() {
        if (this.disposed)
            return;
        if (!this.disc?.ws) {
            this.log('warn', 'QQ 网关：onebot 配置里没有 WS 端点，无法接收消息（HTTP 动作仍可用）');
            return;
        }
        const { port, token } = this.disc.ws;
        const url = `ws://127.0.0.1:${port}${token ? `?access_token=${encodeURIComponent(token)}` : ''}`;
        try {
            const WS = globalThis.WebSocket;
            if (typeof WS !== 'function') {
                this.log('error', 'QQ 网关：当前 Node 无全局 WebSocket，无法连接');
                return;
            }
            const ws = new WS(url);
            this.ws = ws;
            ws.onopen = () => { this.connectedFlag = true; this.backoff = 5000; this.log('info', `QQ 网关 WS 已连接（127.0.0.1:${port}）`); };
            ws.onmessage = (m) => {
                try {
                    const ev = JSON.parse(String(m?.data ?? m));
                    if (ev && typeof ev === 'object')
                        this.handler?.(ev);
                }
                catch { /* 坏帧忽略 */ }
            };
            ws.onclose = () => { this.connectedFlag = false; this.scheduleRetry(); };
            ws.onerror = () => { try {
                ws.close();
            }
            catch { /* onclose 里统一重连 */ } };
        }
        catch (e) {
            this.log('warn', `QQ 网关 WS 连接异常：${errMsg(e)}`);
            this.scheduleRetry();
        }
    }
    async call(action, params = {}) {
        if (!this.disc?.http)
            throw new Error('SnowLuma HTTP 未配置（onebot 配置里没有 httpServers 端点）');
        const { port, token } = this.disc.http;
        const res = await globalThis.fetch(`http://127.0.0.1:${port}/${action}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
            body: JSON.stringify(params),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok)
            throw new Error(`OneBot ${action} HTTP ${res.status}`);
        if (data && typeof data === 'object' && 'data' in data)
            return data.data;
        return data;
    }
    dispose() {
        this.disposed = true;
        if (this.timer) {
            try {
                clearTimeout(this.timer);
            }
            catch { /* 忽略 */ }
        }
        try {
            this.ws?.close();
        }
        catch { /* 忽略 */ }
    }
}
const SEG_PLACEHOLDER = {
    image: '[图片]', face: '[表情]', record: '[语音]', video: '[视频]', file: '[文件]',
    json: '[卡片消息]', xml: '[卡片消息]', share: '[分享]', poke: '[戳一戳]', forward: '[合并转发]',
};
const cqUnescape = (s) => s.replace(/&#44;/g, ',').replace(/&#91;/g, '[').replace(/&#93;/g, ']').replace(/&amp;/g, '&');
export function normalizeMessage(ev, botUin, botNames = ['大肥鱼', '肥鱼']) {
    if (!ev || ev.post_type !== 'message')
        return null;
    const kind = ev.message_type === 'group' ? 'group' : ev.message_type === 'private' ? 'private' : null;
    if (!kind)
        return null;
    const uin = String(ev.user_id ?? '');
    if (!uin)
        return null;
    const selfId = String(ev.self_id ?? botUin ?? '');
    const isSelf = !!selfId && uin === selfId;
    let text = '';
    let mentioned = false;
    const attachments = [];
    // CQ 串形态里的图片/语音段：提取附件元数据并换成占位（其余 CQ 码保持旧行为）
    const cqParam = (params, k) => { const mm = new RegExp(`(?:^|,)${k}=([^,]*)`).exec(params); return mm ? cqUnescape(mm[1]) : ''; };
    const pushCqImage = (params) => {
        attachments.push({ kind: 'image', url: cqParam(params, 'url'), file: cqParam(params, 'file') });
        return '[图片]';
    };
    const pushCqRecord = (params) => {
        attachments.push({ kind: 'audio', file: cqParam(params, 'file') });
        return '[语音]';
    };
    if (Array.isArray(ev.message)) {
        for (const s of ev.message) {
            const t = String(s?.type || '');
            const d = s?.data || {};
            if (t === 'text')
                text += String(d.text ?? '');
            else if (t === 'at') {
                const q = String(d.qq ?? '');
                if (q === selfId || q === 'all')
                    mentioned = true;
                text += `@${String(d.name || q)}`;
            }
            else if (t === 'reply') { /* 引用段不拼正文 */ }
            else if (t === 'image' || t === 'mface') {
                text += '[图片]';
                attachments.push({ kind: 'image', url: String(d.url || ''), file: String(d.file || '') });
            }
            else if (t === 'record') {
                text += '[语音]';
                attachments.push({ kind: 'audio', file: String(d.file || '') });
            }
            else if (SEG_PLACEHOLDER[t])
                text += SEG_PLACEHOLDER[t];
        }
    }
    else if (typeof ev.message === 'string') {
        text = ev.message.replace(/\[CQ:image,([^\]]*)\]/g, (_m, p) => pushCqImage(p))
            .replace(/\[CQ:record,([^\]]*)\]/g, (_m, p) => pushCqRecord(p));
        const atM = /\[CQ:at,qq=([^\],]+)/.exec(ev.message);
        if (atM && (atM[1] === 'all' || atM[1] === selfId))
            mentioned = true;
    }
    if (!text.trim() && typeof ev.raw_message === 'string') {
        text = ev.raw_message.replace(/\[CQ:image,([^\]]*)\]/g, (_m, p) => pushCqImage(p))
            .replace(/\[CQ:record,([^\]]*)\]/g, (_m, p) => pushCqRecord(p)).replace(/\[CQ:[^\]]*\]/g, '');
    }
    text = text.trim();
    if (!mentioned && botNames.some((n) => n && text.includes(n)))
        mentioned = true;
    const name = String(ev.sender?.card || ev.sender?.nickname || uin);
    const groupId = kind === 'group' ? String(ev.group_id ?? '') : null;
    return { kind, chatKey: kind === 'group' ? `group:${groupId}` : `private:${uin}`, uin, groupId, name, text, mentioned, isSelf,
        at: typeof ev.time === 'number' ? ev.time * 1000 : Date.now(), attachments };
}
export class WhitelistStore {
    file;
    ignoredFile;
    ownerUin;
    log;
    users = new Set();
    groups = new Set();
    ignoredMap = new Map();
    constructor(file, ignoredFile, ownerUin, log) {
        this.file = file;
        this.ignoredFile = ignoredFile;
        this.ownerUin = ownerUin;
        this.log = log;
        try {
            if (existsSync(file)) {
                const raw = JSON.parse(readFileSync(file, 'utf8'));
                for (const u of raw?.users || [])
                    this.users.add(String(u));
                for (const g of raw?.groups || [])
                    this.groups.add(String(g));
            }
        }
        catch (e) {
            this.log('warn', `QQ 白名单读取失败（按空名单起步）：${errMsg(e)}`);
        }
        if (ownerUin)
            this.users.add(ownerUin);
        try {
            if (existsSync(ignoredFile)) {
                const raw = JSON.parse(readFileSync(ignoredFile, 'utf8'));
                for (const it of raw?.items || []) {
                    if (it && (it.kind === 'user' || it.kind === 'group') && it.id) {
                        this.ignoredMap.set(`${it.kind}:${it.id}`, { kind: it.kind, id: String(it.id), nickname: String(it.nickname || ''), count: Number(it.count) || 0, lastAt: String(it.lastAt || '') });
                    }
                }
            }
        }
        catch { /* 台账坏了不拦主流程 */ }
    }
    save() {
        try {
            writeFileSync(this.file, JSON.stringify({ users: [...this.users], groups: [...this.groups] }, null, 2) + '\n');
        }
        catch (e) {
            this.log('warn', `QQ 白名单落盘失败：${errMsg(e)}`);
        }
    }
    saveIgnored() {
        try {
            writeFileSync(this.ignoredFile, JSON.stringify({ items: [...this.ignoredMap.values()] }, null, 2) + '\n');
        }
        catch { /* 忽略 */ }
    }
    isUserAllowed(uin) { return (!!this.ownerUin && uin === this.ownerUin) || this.users.has(uin); }
    isGroupAllowed(gid) { return !!gid && this.groups.has(gid); }
    addUser(uin) {
        if (!/^\d{5,12}$/.test(uin))
            return { ok: false, error: 'QQ 号格式不对（应为 5–12 位数字）' };
        this.users.add(uin);
        this.ignoredMap.delete(`user:${uin}`);
        this.save();
        this.saveIgnored();
        return { ok: true };
    }
    removeUser(uin) {
        if (this.ownerUin && uin === this.ownerUin)
            return { ok: false, error: '主人不可移除' };
        if (!this.users.delete(uin))
            return { ok: false, error: '该号码不在用户白名单里' };
        this.save();
        return { ok: true };
    }
    addGroup(gid) {
        if (!/^\d{5,12}$/.test(gid))
            return { ok: false, error: '群号格式不对（应为 5–12 位数字）' };
        this.groups.add(gid);
        this.ignoredMap.delete(`group:${gid}`);
        this.save();
        this.saveIgnored();
        return { ok: true };
    }
    removeGroup(gid) {
        if (!this.groups.delete(gid))
            return { ok: false, error: '该群不在群白名单里' };
        this.save();
        return { ok: true };
    }
    promote(kind, id) {
        return kind === 'user' ? this.addUser(id) : this.addGroup(id);
    }
    recordIgnored(kind, id, nickname) {
        if (!id)
            return;
        const key = `${kind}:${id}`;
        const cur = this.ignoredMap.get(key) || { kind, id, nickname: '', count: 0, lastAt: '' };
        cur.count += 1;
        cur.lastAt = nowIso();
        if (nickname && nickname !== id)
            cur.nickname = nickname;
        this.ignoredMap.set(key, cur);
        this.saveIgnored();
    }
    ignoredList() {
        return [...this.ignoredMap.values()].sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
    }
    ignoredStats() {
        const list = this.ignoredList();
        return { count: list.reduce((s, i) => s + i.count, 0), distinct: list.length, lastUin: list[0]?.id || '', lastAt: list[0]?.lastAt || '' };
    }
    lists() {
        const users = [...this.users].sort((a, b) => (a === this.ownerUin ? -1 : b === this.ownerUin ? 1 : 0));
        return { users, groups: [...this.groups] };
    }
}
export const QQ_PARAM_DEFS = [
    { key: 'proactiveChatPerDay', label: '每日主动聊天上限', type: 'number', def: 0, min: 0, max: 10000, hint: '0 = 不限（想聊就聊）；填数字才是上限，10000 仅为防呆界' },
    { key: 'proactivePerPersonCooldownHours', label: '每人主动冷却（小时）', type: 'number', def: 0, min: 0, max: 168, hint: '0 = 关闭（默认，像人一样不设冷却）' },
    { key: 'proactiveUnansweredLimit', label: '连续无回应上限（次）', type: 'number', def: 3, min: 0, max: 100, hint: '对同一个人连续主动开口 N 次都没回应，就不再主动敲他，直到对方下次回复；0 = 关闭' },
    { key: 'quietHoursEnabled', label: '安静时段', type: 'bool', def: true, hint: '她睡觉的时段：不主动发消息、不开自习课、不发说说（回复不受影响）。实际作息由加权作息推（见下方「加权作息」开关）：约定最重、情感与兴趣次之、随机浮动只作生活噪声；加权关掉时退回按天 ±20 分钟自然浮动。面板「她的生活」可见今晚实际作息与逐项原因；她在自习时登记的早起事件（每周至多 2 次）能在事件窗口内把她短暂叫醒去敲主人' },
    { key: 'quietHoursStart', label: '安静开始', type: 'time', def: '23:00' },
    { key: 'quietHoursEnd', label: '安静结束', type: 'time', def: '08:00' },
    { key: 'qzonePostsPerDay', label: '空间说说每日上限', type: 'number', def: 1, min: 0, max: 5, hint: '硬上限 5；只有真发成功才计数，试运行草稿不占名额；0 = 一条都不发' },
    { key: 'qzoneMinIntervalHours', label: '说说最小间隔（小时）', type: 'number', def: 12, min: 0, max: 720, hint: '护栏地板：按上次产出（真发或试运行草稿）起算；跳过/没掷中不算产出、不起算' },
    { key: 'qzoneEnabled', label: '发说说（空间动态）', type: 'bool', def: true, hint: '开：调度器每天在上限与间隔内给她一段写说说的时间——内容来自她今天的见闻、攒下的话题和心情，只写她自己的感受，绝不涉及主人的私事（姓名/号码/行程/健康/聊天原话一律不许出现）；今天没真东西可说她就跳过、不发凑数。安静时段永不发（她也要睡觉，没有约定式豁免；弹性作息的每日浮动同样适用，但她登记的早起事件不豁免发说说）。关：完全不写不发' },
    { key: 'qzoneDryRun', label: '说说试运行（只攒草稿不真发）', type: 'bool', def: true, hint: '开（默认）：她写的说说只存成草稿（状态接口 qzone.lastDraft 可见）供你复核，不真发、也不占每日名额；确认她写得像样后关掉，才会经网关真发到空间（好友可见）。与回复/主动的试运行是各自独立的开关' },
    { key: 'qzoneChancePerTick', label: '发说说兴致概率（每拍）', type: 'number', def: 0.06, min: 0, max: 1, float: true, hint: '发说是随机兴致、不是日程：护栏（上限/间隔/安静时段）放行后，每拍（30 分钟）按这个概率掷骰，掷中才开写。0.06 ≈ 醒着时平均大半天冒一次念头；今天学过新东西或攒着待聊话题时概率 ×3。掷中了没真东西她照样跳过。0 = 永不发；每日上限仍是硬顶' },
    { key: 'avatarChangeIntervalDays', label: '换头像间隔（天）', type: 'number', def: 30, min: 0, max: 3650, hint: '0 = 从不换', pending: true },
    { key: 'visionEnabled', label: '识图（图片进会话）', type: 'bool', def: true, hint: '开：白名单图片下载入库，并经宿主附件准入进会话让她看图；关：会话里退回 [图片] 占位（与表情收藏同关时完全不下载）' },
    { key: 'visionCaptionEnabled', label: '图意入记忆（看图后自述存档）', type: 'bool', def: true, hint: '开：带图轮次让她在回复末尾附一行图意概括（⟦图意：…⟧），插件剥离后存进媒体记录与情节标注，日后她能想起图里是什么；对方永远看不到这一行。关：不注入概括要求（万一出现标记仍会剥离，不外发）' },
    { key: 'visionGifFramesEnabled', label: '动图抽帧（GIF 多帧进会话）', type: 'bool', def: true, hint: '开：多帧 GIF 经 ffmpeg 抽最多 4 帧按顺序进会话，她能看懂动图在演什么；关或无 ffmpeg：按静态图处理（只第一帧效果）。ffmpeg 在 tools/ 下，缺失时自动降级' },
    { key: 'stickerCollectEnabled', label: '偷表情包（图片收藏）', type: 'bool', def: true, hint: '收到的图片自动存一份进表情包库 stickers/；收藏按图意打情绪标签，供斗图发送' },
    { key: 'stickerSendEnabled', label: '斗图（她回发表情包）', type: 'bool', def: true, hint: '开：上下文教她在接梗、回敬玩笑、情绪到位时在回复末尾附 ⟦发表情：情绪⟧（十二种情绪），系统从她收藏的表情包里按图意标签挑一张同情绪的，在正文发完后紧跟着发出去；一轮至多一张，挑不到就不发、绝不乱配。关：不教、不发' },
    { key: 'stickerCooldownMinutes', label: '斗图冷却（分钟/会话）', type: 'number', def: 10, min: 0, max: 1440, hint: '同一个会话里连着发两张表情包的最小间隔；0 = 不设冷却' },
    { key: 'voiceTranscribeEnabled', label: '语音听（语音转文字）', type: 'bool', def: true, hint: '开：白名单语音经 get_record 取回、whisper 转写成文字进会话与记忆；关：退回 [语音] 占位，完全不取语音文件。转写二进制在 tools/ 下，未部署时失败自动降级并在上方计数' },
    { key: 'voiceEventTagEnabled', label: '声音事件标注（咳嗽/笑声等）', type: 'bool', def: true, hint: '开：语音归一后多跑一遍声音分类（zipformer AudioSet，tools/tagging/）。纯声音（咳嗽/清嗓/喷嚏…）会被当成声音事件进会话——「（语音里是咳嗽声）」，同时丢弃转写模型的幻听文本；说话时带明显笑声/哭腔会附一句注记。脚本/模型未部署时自动退回只转写的旧行为' },
    { key: 'voiceprintEnabled', label: '声纹记账（仅主人，只记录）', type: 'bool', def: true, hint: '开：主人的说话语音顺手提取声纹向量（CAM++，tools/speaker/），维护主人声纹画像并把每条与画像的相似度记进 voiceprint/log.jsonl 供校准。本轮只记录——不拦截、不改变任何回复。脚本/模型未部署时自动跳过' },
    { key: 'timeSenseEnabled', label: '时间感（每轮注入当前时间）', type: 'bool', def: true, hint: '开：每轮对话正文开头带上当前日期/星期/时刻，隔太久（≥2 小时）还标注间隔——隔夜会点明「隔了一夜、现在是第二天早上」；她据此自然地有时间观念，不再把早上当晚上。关：不带时间头，退回旧行为' },
    { key: 'faceEnabled', label: '真表情（QQ 原生表情）', type: 'bool', def: true, hint: '开：上下文教她用 [表情:编号] 标记，发送时转成 QQ 原生表情段（替代 [哼] 这类文字表情）；关：不教标记，回复按纯文本原样发送' },
    { key: 'replyChunkingEnabled', label: '回复分条发送（像真人连发短消息）', type: 'bool', def: true, hint: '开：她的回复在发送口按换行/句意拆成至多 4 条短消息，带一点打字间隔连着发，不再一整块砸过来；拆分不切断 [表情:编号]、链接与代码片段。关：整段一条发送（旧行为）' },
    { key: 'lifeEnabled', label: '自由学习（她自己的生活）', type: 'bool', def: true, hint: '开：没人找她聊天时，调度器每天给她开至多 lifeSessionsPerDay 次「自由学习时间」——在她自己的会话里上网看新闻、学她感兴趣的东西，学到的由她经记忆工具自己落库；她想聊的话题会攒下来，之后跟主人聊天时自然带出来。全程静默，不给任何人发消息，安静时段不开课（她自己登记的早起事件窗口除外——那时她本来就醒着）' },
    { key: 'lifeSessionsPerDay', label: '每日自习次数上限', type: 'number', def: 2, min: 0, max: 6, hint: '0 = 不学；硬上限 6' },
    { key: 'lifeMinGapHours', label: '自习最小间隔（小时）', type: 'number', def: 5, min: 0, max: 168, hint: '两次自习至少隔这么久，像人一样留空档' },
    { key: 'sleepWeightsEnabled', label: '加权作息（约定/情感/兴趣推动作息）', type: 'bool', def: true, hint: '开：她几点睡、几点起像人一样被事情推着走——明早的约定权重最大（为约定提前起，还会提前入睡补时长、保底睡满 6.5 小时）；睡前正聊得开心会临场晚睡一会儿（至多顺延 30 分钟，情感因子只认「睡前还在聊天」这个可观测事实）；惦记着攒下的话题会晚点睡、今天自习学满了会早点睡；随机浮动只留 ±10 分钟当生活噪声。关：退回纯随机漂移 ±20 分钟（旧行为）。逐项原因在「她的生活」作息卡里看' },
    { key: 'needsEnabled', label: '内在生活（需求驱动的一天）', type: 'bool', def: true, hint: '开：她有自己的内在状态——精力、困意、饥饿、无聊、想找人聊天、心情，按真实时间和她做的事涨落（睡一觉回精力、上一节课耗精力、闲久了无聊涨、独处久了想找人说话）。哪个状态响得最厉害，她就自己去做哪件事：饿了（且在饭点）吃饭、太无聊去多学一节、想聊天了主动开口、累了歇半小时；吃饭是她生活里的一件事（记得吃了什么、进面板账），不给任何人发消息。状态会进她每轮聊天的语境（她知道自己饿没饿、困不困），面板「她的生活」能看她现在的状态和今日三餐。需求只决定想不想做，能不能做仍归白名单/安静时段/无回应上限等既有护栏。关：全部短路，行为与之前完全一致' },
    { key: 'selfNarrativeEnabled', label: '夜间自述（她写给自己的日记）', type: 'bool', def: true, hint: '开：每晚 21:00 后、她入睡前，她会用第一人称给自己写一小段当天的自述——今天做了什么、状态怎么样、明天惦记什么；只用当天真实发生的事和真实的状态账，没发生的不许编，安静的一天就如实写安静。写完双写存档：进她的记忆（夜间巩固会当作她自己的情节处理）+ data/self-narrative.jsonl，面板「她的生活 · 她的自述」能看最新一篇。关：不写自述。她对自己状态的感知（聊天时如实说自己累不累、饿不饿）是内在生活那边的事，不受这个开关影响' },
    { key: 'skillsEnabled', label: '技能习得（她自己学网关技能）', type: 'bool', def: true, hint: '开：她会自己把网关（OneBot）的一项项能力学起来——候选清单写死在代码里（发说说=已随器官上线的引导项、看好友列表、看群列表、给主人点赞），流程是「探测网关认不认这个动作 → 安全试用一次 → 返回形状对得上才算学会 → 记进她的程序性记忆」。纪律（第 0 章边界）：学习≠自我授权，清单外的新技能/新类别她永远不会自己发明；读类试用就是读一次、无副作用；写类试用只许打在主人一个人身上（例：给主人点一次赞），绝不碰别人；每天至多试一次，试失败了一周内不重试；安静时段和她歇着的时候不试。关：不发现、不试用、不点赞（已学会的账保留，面板「她的生活 · 技能习得」能看清单和进度）' },
    { key: 'skillLikeChancePerTick', label: '点赞小动作概率（每拍）', type: 'number', def: 0.03, min: 0, max: 1, float: true, hint: '「给主人点赞」学会之后才生效：她醒着时每个调度拍（30 分钟）按这个概率顺手给主人点一个赞——小动作，不是消息，不打扰。每天至多一次，安静时段不点。0 = 从不点' },
];
export function clampQqParams(input, onClamp) {
    const out = {};
    for (const d of QQ_PARAM_DEFS) {
        let v = input && typeof input === 'object' ? input[d.key] : undefined;
        if (v === undefined || v === null)
            v = d.def;
        if (d.type === 'number') {
            const n = Number(v);
            if (!Number.isFinite(n)) {
                onClamp?.(d.key, v, d.def);
                v = d.def;
            }
            else {
                const c = d.float
                    ? Math.round(Math.min(d.max, Math.max(d.min, n)) * 10000) / 10000
                    : Math.min(d.max, Math.max(d.min, Math.round(n)));
                if (c !== n)
                    onClamp?.(d.key, n, c);
                v = c;
            }
        }
        else if (d.type === 'bool') {
            v = !!v;
        }
        else if (d.type === 'time') {
            v = String(v);
            if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) {
                onClamp?.(d.key, v, d.def);
                v = d.def;
            }
        }
        out[d.key] = v;
    }
    return out;
}
export class QqParamsStore {
    file;
    onClamp;
    params;
    constructor(file, onClamp) {
        this.file = file;
        this.onClamp = onClamp;
        let raw = {};
        try {
            if (existsSync(file))
                raw = JSON.parse(readFileSync(file, 'utf8'));
        }
        catch {
            raw = {};
        }
        this.params = clampQqParams(raw, onClamp);
    }
    set(partial) {
        this.params = clampQqParams({ ...this.params, ...(partial || {}) }, this.onClamp);
        try {
            writeFileSync(this.file, JSON.stringify(this.params, null, 2) + '\n');
        }
        catch { /* 落盘失败不拦调参 */ }
        return this.params;
    }
}
// ================= 弹性作息：每日浮动 + 自定早起事件（纯函数层） =================
// 固定窗口像闹钟不像人：她的睡点/醒点按天漂移 ±20 分钟（按「窗口起始日」取漂移，
// 同一晚恒定），且她能为值得的事给自己定「早起事件」把自己短暂叫醒。
// 判定纪律：inQuietHours 只回答「按弹性作息，此刻算不算她睡着」——漂移在此一处
// 收口，主动/自习/说说三处判定共用；早起事件的「叫醒」是另一层（activeWakeEvent），
// 只豁免「就这件事敲主人」与自习，绝不豁免发说说（公开面动作不半夜干，见各 tick）。
//
// 加权作息（房主 2026-11-06 晚改定）：漂移只是底噪，作息主要被「事情」推着走——
// ① 静态层（computeSleepShifts，按窗口起始日算一次、落盘、一夜不抖）：约定权重最大
//    （明早有约定 → 提前起 + 提前入睡补时长，保底睡满 6.5 小时）；兴趣（惦记着攒下
//    的话题晚点睡）与疲劳（今天学满了早点睡）次之；随机噪声缩到 ±10 分钟垫底。
// ② 动态层（nextSleepDefer，调度 tick 临场维护）：睡前正聊得开心（入睡点前后窗口内
//    还有会话在动）→ 入睡点临场顺延，至多 +30 分钟/晚——情感因子只认这个可观测
//    代理，不假装读心情值。醒点永不被顺延（聊得再晚，明早该起还得起）。
// 两层都只经 SleepCtx 注入窗口合成；没有 ctx（旧调用方/自测纯函数面）或加权开关
// 关 → 窗口退回纯漂移整窗平移，与 group 19 行为逐字一致。shifts 计算抛错 → 器官层
// catch 后回退纯漂移（ensureSleepShifts），绝不让作息算错把她卡在睡/醒的错误侧。
const p2 = (n) => String(n).padStart(2, '0');
const hmToMin = (s) => { const [h, m] = String(s || '').split(':').map(Number); return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0); };
export const fmtLocalDateTime = (d) => `${dayKey(d)} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
// 每日漂移（纯函数）：日期字符串（窗口起始日 dayKey）→ [−20, +20] 分钟。
// djb2 变体哈希取模——同一天恒同值（今晚说好几点睡就是几点，不随调用时刻变），
// 相邻日期大概率不同值；无随机、无 IO，自测可直测。
export function sleepDriftMinutes(dateStr) {
    let h = 5381;
    const s = String(dateStr || '');
    for (let i = 0; i < s.length; i++)
        h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return (h % 41) - 20;
}
export const SLEEP_MIN_DURATION_MIN = 390; // 睡眠保底 6.5 小时：为约定早起也不能把觉睡没了
export const SLEEP_START_MIN = -75; // 入睡点总钳下限（相对基础起点的分钟偏移）
export const SLEEP_START_MAX = 40; // 入睡点总钳上限（静态层；动态顺延另有 +30 的口子）
export const SLEEP_END_MIN = -240; // 醒点总钳下限（约定 03:00 起也要够得着：05:20 的金星场景需要 −160，−120 的钳会让验收场景不可达——故按场景定 −240）
export const SLEEP_END_MAX = 30; // 醒点总钳上限（本轮无正向来源，仅接口完整性）
export const SLEEP_WAKE_BUFFER_MIN = 10; // 约定时刻前 10 分钟起（留洗漱缓冲）
export const SLEEP_MORNING_FROM_MIN = 180; // 「明早」窗口下限 03:00（再早不算早起算通宵）
export const SLEEP_MAKEUP_CAP_MIN = 50; // 补时长只按早起量的前 50 分钟算（×0.6），免得为 5 点的约定 21 点就睡
export const SLEEP_INTEREST_TOPICS = 3; // 待聊话题攒到这个数 = 她惦记着，晚点睡
export const SLEEP_INTEREST_MIN = 10;
export const SLEEP_FATIGUE_MIN = 10;
const fmtMinOfDay = (min) => { const m = ((Math.round(min) % 1440) + 1440) % 1440; return `${p2(Math.floor(m / 60))}:${p2(m % 60)}`; };
const clampTo = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// 加权开时的生活噪声：由当日漂移确定性折半（±20 → ±10）——同一个哈希源、同一天恒同
// 值，不另引入随机。加权关时不走这里（整窗按原漂移平移）。
export function sleepNoiseFromDrift(driftMin) {
    const d = Number.isFinite(driftMin) ? driftMin : 0;
    return clampTo(Math.trunc(d / 2), -10, 10);
}
// 静态加权偏移（纯函数）：算某个窗口起始日这一晚的睡点/醒点偏移（相对基础窗的分钟数，
// 负 = 提前）。因子按权重顺序构造：约定 → 补时长（含保底拉锯）→ 兴趣 → 疲劳 → 噪声垫底；
// 每一步只往总钳剩余空间里填，实际生效值入账 → totals 恒等于因子之和、恒在钳内。
// weightsEnabled=false → 返回整窗平移的纯漂移 {drift, drift, []}，与 group 19 逐字等价。
export function computeSleepShifts(input) {
    const drift = Number.isFinite(input.driftMin) ? input.driftMin : 0;
    if (!input.weightsEnabled)
        return { startMin: drift, endMin: drift, factors: [] };
    const sMin = hmToMin(input.quietStart);
    const eMin = hmToMin(input.quietEnd);
    const baseDur = ((sMin < eMin ? 0 : 1) * 1440 + eMin) - sMin; // 基础窗时长（跨午夜按次日算）
    const factors = [];
    const cands = [
        ...(input.morningAppts || []).map((x) => ({ atMin: x.atMin, label: String(x.label || ''), src: 'appt' })),
        ...(input.morningWakeEvents || []).map((x) => ({ atMin: x.atMin, label: String(x.label || ''), src: 'wake' })),
    ].filter((c) => Number.isFinite(c.atMin) && c.atMin >= SLEEP_MORNING_FROM_MIN && c.atMin <= eMin + 60)
        .sort((a, b) => a.atMin - b.atMin);
    let apptEnd = 0;
    if (cands.length) {
        const t0 = cands[0].atMin;
        const group = cands.filter((c) => c.atMin - t0 < 45);
        const pref = group.find((c) => c.src === 'appt') || group[0];
        const target = t0 - SLEEP_WAKE_BUFFER_MIN;
        const raw = target - eMin;
        if (raw < 0) { // 约定已晚于基础醒点 → 不用提前，零贡献不记因子
            apptEnd = clampTo(raw, SLEEP_END_MIN, 0);
            const isAppt = pref.src === 'appt';
            factors.push({
                key: isAppt ? 'appointment' : 'wake-event',
                label: isAppt ? '约定' : '她定的早起事件',
                startMin: 0,
                endMin: apptEnd,
                note: `明早 ${fmtMinOfDay(t0)} ${isAppt ? '有约定' : '她给自己定了早起事件'}「${pref.label || (isAppt ? '约定' : '早起事件')}」，${fmtMinOfDay(target)} 起`,
            });
            // ② 补时长：早起多少、入睡补回六成（只按前 50 分钟算）；补完仍不足保底 6.5 小时
            // 就继续把入睡往前拉（拉到总钳 −75 为止——钳优先于保底，极端日宁可少睡）。
            let makeup = -Math.round(Math.min(Math.abs(apptEnd), SLEEP_MAKEUP_CAP_MIN) * 0.6);
            let pull = 0;
            const durAfter = baseDur + apptEnd - makeup;
            if (durAfter < SLEEP_MIN_DURATION_MIN)
                pull = Math.min(SLEEP_MIN_DURATION_MIN - durAfter, makeup - SLEEP_START_MIN);
            if (makeup - pull !== 0) {
                factors.push({
                    key: 'makeup', label: '补觉', startMin: makeup - pull, endMin: 0,
                    note: pull > 0 ? '早起提前，提前入睡补时长（保底睡满 6.5 小时）' : '早起提前，提前入睡补回一点时长',
                });
            }
        }
    }
    // ③ 兴趣 / 疲劳（次级权重，各 ±10，在入睡总钳剩余空间内实际生效多少记多少）
    let startSoFar = factors.reduce((s, f) => s + f.startMin, 0);
    const applyStart = (want) => {
        const applied = want < 0 ? Math.max(want, SLEEP_START_MIN - startSoFar) : Math.min(want, SLEEP_START_MAX - startSoFar);
        startSoFar += applied;
        return applied;
    };
    if ((input.pendingTopicsCount || 0) >= SLEEP_INTEREST_TOPICS) {
        const applied = applyStart(SLEEP_INTEREST_MIN);
        if (applied !== 0)
            factors.push({ key: 'interest', label: '兴趣', startMin: applied, endMin: 0, note: '惦记着攒下的话题，想多聊一会儿再睡' });
    }
    if ((input.studyPerDay || 0) > 0 && (input.studyTodayCount || 0) >= (input.studyPerDay || 0)) {
        const applied = applyStart(-SLEEP_FATIGUE_MIN);
        if (applied !== 0)
            factors.push({ key: 'fatigue', label: '疲劳', startMin: applied, endMin: 0, note: '今天自习学满了，累了，早点睡' });
    }
    // ④ 生活噪声（最小权重，垫底）：起止各填剩余空间——通常同值（整窗挪一点点），
    // 被前面的因子挤到钳边时允许起止不同，如实入账。
    const noise = sleepNoiseFromDrift(drift);
    const nStart = clampTo(noise, SLEEP_START_MIN - startSoFar, SLEEP_START_MAX - startSoFar);
    const nEnd = clampTo(noise, SLEEP_END_MIN - apptEnd, SLEEP_END_MAX - apptEnd);
    if (nStart !== 0 || nEnd !== 0)
        factors.push({ key: 'noise', label: '生活噪声', startMin: nStart, endMin: nEnd, note: '每天都有一点点不一样' });
    return {
        startMin: factors.reduce((s, f) => s + f.startMin, 0),
        endMin: factors.reduce((s, f) => s + f.endMin, 0),
        factors,
    };
}
// 明早承诺提取（纯函数）：把 prospectiveCache 的原始条目与早起事件，按「窗口起始日 +
// 结束日偏移」定位到目标清晨那一天，换算成 atMin 列表喂 computeSleepShifts。
// 解析不出时间 / 不是那天的 → 静默忽略（缓存里混着别的日子的约定很正常）。
export function extractMorningCommitments(input) {
    const target = new Date(input.startDay.getFullYear(), input.startDay.getMonth(), input.startDay.getDate() + (input.endDayOffset ? 1 : 0));
    const tk = dayKey(target);
    const pick = (iso) => {
        const d = new Date(iso || '');
        if (Number.isNaN(d.getTime()) || dayKey(d) !== tk)
            return null;
        return d.getHours() * 60 + d.getMinutes();
    };
    const appointments = [];
    for (const it of input.prospective || []) {
        const m = pick(it?.atISO);
        if (m === null)
            continue;
        const label = String(it?.content || '').replace(/^约定\s*[:：]\s*/, '').trim().slice(0, 40) || '约定';
        appointments.push({ atMin: m, label });
    }
    const wakeEvents = [];
    for (const ev of input.wakeEvents || []) {
        const m = pick(ev?.at);
        if (m === null)
            continue;
        wakeEvents.push({ atMin: m, label: String(ev?.label || '早起事件').slice(0, 40) });
    }
    return { appointments, wakeEvents };
}
export const SLEEP_DEFER_STEP_MIN = 15;
export const SLEEP_DEFER_CAP_MIN = 30;
export const SLEEP_DEFER_ZONE_BEFORE_MIN = 30;
export const SLEEP_DEFER_ZONE_AFTER_MIN = 45;
export const SLEEP_DEFER_RECENT_TURN_MS = 12 * 60000;
export function nextSleepDefer(input) {
    if (!input.weightsEnabled)
        return { dayKey: input.startDayKey, minutes: 0 };
    let minutes = input.current && input.current.dayKey === input.startDayKey
        ? clampTo(Math.round(input.current.minutes || 0), 0, SLEEP_DEFER_CAP_MIN)
        : 0;
    const startMs = input.windowStartAt.getTime();
    const nowMs = input.now.getTime();
    const inZone = nowMs >= startMs - SLEEP_DEFER_ZONE_BEFORE_MIN * 60000 && nowMs <= startMs + SLEEP_DEFER_ZONE_AFTER_MIN * 60000;
    const lt = input.lastTurnAtMs;
    const recent = typeof lt === 'number' && Number.isFinite(lt) && nowMs - lt >= 0 && nowMs - lt <= SLEEP_DEFER_RECENT_TURN_MS;
    if (inZone && recent && minutes < SLEEP_DEFER_CAP_MIN)
        minutes = Math.min(SLEEP_DEFER_CAP_MIN, minutes + SLEEP_DEFER_STEP_MIN);
    return { dayKey: input.startDayKey, minutes };
}
// 以「起始日」day 起算的一个安静窗实例：[day@start+偏移, (start<end ? day : day+1)@end+偏移)。
// 偏移来源：ctx 给出该起始日的 shifts → 用加权偏移（入睡侧再叠 defer）；没有 → 纯漂移
// 整窗平移（group 19 行为）。shiftsFor 抛错/形状不对 → 静默回退漂移（降级纪律）。
// Date 构造器自带分钟溢出归一（00:00−20 分 = 前一天 23:40），边界不用手算。
function quietInstanceStartingOn(params, day, ctx) {
    const startDayKey = dayKey(day);
    const sMin = hmToMin(params.quietHoursStart);
    const eMin = hmToMin(params.quietHoursEnd);
    let shifts = null;
    if (ctx?.shiftsFor) {
        try {
            const s = ctx.shiftsFor(startDayKey);
            if (s && Number.isFinite(s.startMin) && Number.isFinite(s.endMin) && Array.isArray(s.factors))
                shifts = s;
        }
        catch {
            shifts = null;
        }
    }
    let startOff;
    let endOff;
    let driftMin;
    let deferMin = 0;
    if (shifts) {
        startOff = shifts.startMin;
        endOff = shifts.endMin;
        driftMin = shifts.factors.find((f) => f.key === 'noise')?.startMin ?? 0;
        if (ctx?.deferFor) {
            try {
                deferMin = clampTo(Math.round(ctx.deferFor(startDayKey) || 0), 0, SLEEP_DEFER_CAP_MIN);
            }
            catch {
                deferMin = 0;
            }
        }
    }
    else {
        const d = sleepDriftMinutes(startDayKey);
        startOff = d;
        endOff = d;
        driftMin = d;
    }
    const startAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, sMin + startOff + deferMin);
    const endAt = new Date(day.getFullYear(), day.getMonth(), day.getDate() + (sMin < eMin ? 0 : 1), 0, eMin + endOff);
    return { startAt, endAt, driftMin, startDayKey, startShiftMin: startOff + deferMin, endShiftMin: endOff, deferMin };
}
// 「今晚」的安静窗（纯函数）：now 正落在窗内 → 返回该窗（active）；否则返回下一个
// 即将开始的窗（面板展示「今晚几点睡到几点」用）。开关关 / 起止相同（旧语义=不设窗）→ null。
export function effectiveQuietWindow(params, now, ctx) {
    if (!params.quietHoursEnabled)
        return null;
    if (hmToMin(params.quietHoursStart) === hmToMin(params.quietHoursEnd))
        return null;
    const insts = [-1, 0, 1].map((off) => quietInstanceStartingOn(params, new Date(now.getFullYear(), now.getMonth(), now.getDate() + off), ctx));
    const pack = (i, active) => ({ start: fmtLocalDateTime(i.startAt), end: fmtLocalDateTime(i.endAt), startAt: i.startAt, endAt: i.endAt, driftMin: i.driftMin, startDayKey: i.startDayKey, startShiftMin: i.startShiftMin, endShiftMin: i.endShiftMin, deferMin: i.deferMin, active });
    for (const inst of insts)
        if (now >= inst.startAt && now < inst.endAt)
            return pack(inst, true);
    const next = insts.find((i) => i.startAt > now);
    return next ? pack(next, false) : null;
}
// 安静时段判定（弹性版）：now 落在任一窗实例内即算睡着。窗实例按起始日 ±1 天枚举
// （偏移最多把窗沿推出一天边界，前后各留一天足够）。不传 ctx = 纯漂移旧语义；
// 传 ctx = 加权作息（静态 shifts + 动态 defer 都在合成里收口，三处判定共用同一口径）。
export function inQuietHours(params, date, ctx) {
    const w = effectiveQuietWindow(params, date, ctx);
    return !!w && w.active;
}
export const WAKE_EVENT_WEEKLY_CAP = 2; // 每滚动 7 天至多登记 2 次（按 createdAt 数，过期也算——防刷）
export const WAKE_WINDOW_BEFORE_MS = 15 * 60000; // 事件前 15 分钟起她算醒着（留洗漱的量）
export const WAKE_WINDOW_AFTER_MS = 45 * 60000; // 事件后 45 分钟还醒着（看完金星伴月再磨蹭一会儿）
export const WAKE_EVENT_MAX_AHEAD_MS = 7 * 86400000; // 只许登记 7 天内的事（太远的惦记不作数）
export function wakeEventWindow(ev) {
    const at = new Date(ev?.at || '');
    if (Number.isNaN(at.getTime()))
        return null;
    return { start: new Date(at.getTime() - WAKE_WINDOW_BEFORE_MS), end: new Date(at.getTime() + WAKE_WINDOW_AFTER_MS) };
}
// 窗口形状闸（纯函数）：唤醒窗 [at−15m, at+45m] 只许两种形状——
// ① 晨间窗：完整落在当天 [04:00, 10:00]（早起看日出/金星伴月这类）；
// ② 熬夜延长窗：起点在当天 20:00 之后（或昨晚 20:00 后延续进来）、终点不晚于次日 01:00。
// 其余一律拒：深夜 01:00–04:00 的窗（人不会为闲事定这种点）、正午的「早起」（无意义）。
// 以 at 当天零点为原点的分钟轴判定，跨午夜不绕晕。
export function wakeTimeShapeOk(at) {
    const t = at.getHours() * 60 + at.getMinutes();
    const startMin = t - WAKE_WINDOW_BEFORE_MS / 60000;
    const endMin = t + WAKE_WINDOW_AFTER_MS / 60000;
    if (startMin >= 240 && endMin <= 600)
        return true; // 晨间
    if (startMin >= 1200 && endMin - 1440 <= 60)
        return true; // 熬夜延长（起点在今晚 20:00 后、终点 ≤ 次日 01:00）
    if (startMin < 0 && endMin <= 60)
        return true; // 熬夜延长的跨午夜尾巴（at 在 00:00–00:15）
    return false;
}
// 早起行解析（纯函数）：只认整行「早起：…」；分量回验挡溢出假日期（2026-13-40 25:99）；
// 已过 / 超过 7 天 / 形状闸不过 / 本周（滚动 7 天）名额已满 / 与已有同刻同标签重复 →
// 静默丢弃（她写错一行不值得任何报错，与话题行同一纪律）。返回本次新登记的事件。
export function parseWakeEventLines(reply, now, existing = []) {
    const out = [];
    const have = [...(existing || [])];
    const weekAgo = now.getTime() - 7 * 86400000;
    let recentCount = have.filter((e) => { const c = new Date(e?.createdAt || '').getTime(); return Number.isFinite(c) && c >= weekAgo && c <= now.getTime(); }).length;
    for (const line of String(reply || '').split(/\r?\n/)) {
        const m = /^\s*早起\s*[:：]\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{2})[:：](\d{2})\s*(.*)$/.exec(line);
        if (!m)
            continue;
        const y = Number(m[1]);
        const mo = Number(m[2]);
        const d = Number(m[3]);
        const hh = Number(m[4]);
        const mi = Number(m[5]);
        const at = new Date(y, mo - 1, d, hh, mi);
        if (at.getFullYear() !== y || at.getMonth() !== mo - 1 || at.getDate() !== d || at.getHours() !== hh || at.getMinutes() !== mi)
            continue; // 溢出归一的假日期
        if (at.getTime() <= now.getTime())
            continue; // 已过
        if (at.getTime() - now.getTime() > WAKE_EVENT_MAX_AHEAD_MS)
            continue; // 太远
        if (!wakeTimeShapeOk(at))
            continue; // 深夜窗等形状不许
        if (recentCount >= WAKE_EVENT_WEEKLY_CAP)
            continue; // 本周名额满
        const label = String(m[6] || '').replace(/\s+/g, ' ').trim().slice(0, 40) || '早起事件';
        if ([...have, ...out].some((e) => e.at === at.toISOString() && e.label === label))
            continue; // 同刻同标签去重
        out.push({ at: at.toISOString(), label, createdAt: now.toISOString(), knockedAt: null });
        recentCount++;
    }
    return out;
}
// 当前正处于唤醒窗内的事件（纯函数）：多个重叠时取最早的那个（先到先办）。
export function activeWakeEvent(events, now) {
    let best = null;
    for (const ev of events || []) {
        const w = wakeEventWindow(ev);
        if (!w)
            continue;
        if (now >= w.start && now < w.end && (!best || String(ev.at) < String(best.at)))
            best = ev;
    }
    return best;
}
// 过期清理（纯函数）：唤醒窗已完全过去的事件不再留（敲没敲过都算翻篇）。
export function pruneWakeEvents(events, now) {
    return (events || []).filter((ev) => { const w = wakeEventWindow(ev); return !!w && w.end.getTime() > now.getTime(); });
}
export const DAY_TYPE_LABEL = { workday: '工作日', weekend: '周末', holiday: '节假日', 'makeup-workday': '调休上班日' };
// ---- 社会时钟：2026 年中国法定节假日 + 调休表 ----
// 数据来源：国务院办公厅《关于 2026 年部分节假日安排的通知》（国办发明电
// 〔2025〕7 号，2025-11-04 公布），落码前经 gov.cn 通知原文及多家官媒日历
// 交叉核对（放假 33 天 / 调休上班 6 天）。2027 年安排公布后需更新本表；
// 表外年份（2027+）自动回退到「周六日 = 周末」的朴素规则，结构留好扩展位：
// 往 HOLIDAY_RANGES / MAKEUP_WORKDAYS 里按年追加即可（dayTypeOf 先查表后看星期）。
export const HOLIDAY_RANGES_2026 = [
    { from: '2026-01-01', to: '2026-01-03', name: '元旦' },
    { from: '2026-02-15', to: '2026-02-23', name: '春节' },
    { from: '2026-04-04', to: '2026-04-06', name: '清明节' },
    { from: '2026-05-01', to: '2026-05-05', name: '劳动节' },
    { from: '2026-06-19', to: '2026-06-21', name: '端午节' },
    { from: '2026-09-25', to: '2026-09-27', name: '中秋节' },
    { from: '2026-10-01', to: '2026-10-07', name: '国庆节' },
];
export const MAKEUP_WORKDAYS_2026 = ['2026-01-04', '2026-02-14', '2026-02-28', '2026-05-09', '2026-09-20', '2026-10-10'];
export function holidayNameOf(dateStr) {
    const d = String(dateStr || '');
    for (const r of HOLIDAY_RANGES_2026)
        if (d >= r.from && d <= r.to)
            return r.name;
    return null;
}
// 日型判定（纯函数）：调休上班（周末但要上班）> 节假日 > 周末 > 工作日。
// 她认调休：补班的周六在她日子里就是工作日，不是休息日。
export function dayTypeOf(dateStr) {
    const d = String(dateStr || '');
    if (MAKEUP_WORKDAYS_2026.includes(d))
        return 'makeup-workday';
    if (holidayNameOf(d))
        return 'holiday';
    const [y, mo, dd] = d.split('-').map(Number);
    const dow = new Date(y || 1970, (mo || 1) - 1, dd || 1).getDay();
    return dow === 0 || dow === 6 ? 'weekend' : 'workday';
}
const isRestDayType = (t) => t === 'weekend' || t === 'holiday';
export const NEEDS_STEP_MS = 15 * 60000; // 推进步长：15 分钟一步，速率切换的边界误差 ≤ 一步
export const NEEDS_SHORT_SLEEP_FULL_MIN = 390; // 睡满这个分钟数（6.5h）醒来满格；不足按比例发懵
export const NEEDS_WAKE_ENERGY_FLOOR = 70; // 完全没睡够时醒来精力的上限（再按比例往 100 放）
export const NEEDS_WAKE_SLEEPINESS_MAX = 25; // 完全没睡够时醒来困意的下限（同上比例）
const clampNeeds = (n) => ({
    energy: clampTo(n.energy, 0, 100),
    sleepiness: clampTo(n.sleepiness, 0, 100),
    hunger: clampTo(n.hunger, 0, 100),
    boredom: clampTo(n.boredom, 0, 100),
    social: clampTo(n.social, 0, 100),
    mood: clampTo(n.mood, -50, 50),
    updatedAt: n.updatedAt,
});
// 首次种子（纯函数）：没有账本时（新装 / 账本丢失）按当前时段给一版合理初值——
// 只是起步估值，落盘后立刻由真实推进接管，不会长期停在种子上装样子。
export function seedNeeds(now, dayType) {
    const h = now.getHours();
    const base = h < 6 ? { energy: 35, sleepiness: 75, hunger: 30, boredom: 10, social: 20, mood: 0 }
        : h < 9 ? { energy: 85, sleepiness: 12, hunger: 45, boredom: 15, social: 30, mood: 5 }
            : h < 11 ? { energy: 80, sleepiness: 18, hunger: 65, boredom: 30, social: 40, mood: 5 }
                : h < 14 ? { energy: 65, sleepiness: 30, hunger: 40, boredom: 35, social: 45, mood: 5 }
                    : h < 17 ? { energy: 60, sleepiness: 35, hunger: 55, boredom: 45, social: 50, mood: 0 }
                        : h < 20 ? { energy: 55, sleepiness: 40, hunger: 45, boredom: 40, social: 55, mood: 5 }
                            : h < 23 ? { energy: 45, sleepiness: 55, hunger: 35, boredom: 45, social: 50, mood: 5 }
                                : { energy: 35, sleepiness: 70, hunger: 30, boredom: 30, social: 40, mood: 0 };
    void dayType;
    return { ...base, updatedAt: now.toISOString() };
}
// 三餐时窗（「相位小时」口径：休息日整体右移 1 小时在调用方换算，见 advanceNeeds）：
// [早餐 7–9 / 午餐 11–13.5 / 晚餐 17–20]；餐前一小时 = 每个时窗起点前 1 小时。
const MEAL_WINDOWS_PHASE = [
    { start: 7, end: 9 }, { start: 11, end: 13.5 }, { start: 17, end: 20 },
];
// 需求推进（纯函数）：把 needs 从 fromTs 按真实流逝推进到 toTs，15 分钟一步。
// 速率口径（每小时，代码常量——用户只要权重可视，不要参数海）：
// 睡眠中：困意 −14、精力 +11、饥饿 +3、无聊/社交冻结；清醒：困意 +5.5（傍晚
// 18 点后 +8、深夜 0–5 点还醒着 +10）；精力 −4（午后 13–15 点低谷 −7）；饥饿
// 基础 +9（餐前一小时 +14，朝三餐节律涨）；无聊闲置 +7（休息日 ×1.2，休息日
// 更容易无聊想玩）；社交独处 +5；心情恒向 0 缓归 2/小时（睡与醒都归）。
// 休息日（周末/节假日）相位右移 1 小时：饭点、低谷、傍晚困意爬坡都晚 1 小时
// 发生（懒觉形态在作息层已有 defer/shift 承接，这里只动速率相位与措辞）。
// 短觉惩罚：某步从睡眠跨到清醒（醒了）时，按刚结束那一窗的实际时长结算——
// < 390 分钟按比例：精力上限 = 70 + 30×(时长/390)、困意下限 = 25×(1 − 时长/390)，
// 390 分钟起满格（不罚）。今晚线上那个 6h50 的约定夜（410 分钟）不触发。
export function advanceNeeds(needs, fromTs, toTs, ctx) {
    const out = { ...needs };
    if (!Number.isFinite(fromTs) || !Number.isFinite(toTs) || toTs <= fromTs) {
        out.updatedAt = new Date(Number.isFinite(toTs) ? toTs : Date.now()).toISOString();
        return clampNeeds(out);
    }
    let cur = fromTs;
    let prevWin = ctx.sleepingAt(new Date(cur));
    while (cur < toTs) {
        const stepEnd = Math.min(cur + NEEDS_STEP_MS, toTs);
        const hours = (stepEnd - cur) / 3600000;
        const d = new Date(cur);
        const win = ctx.sleepingAt(d);
        // 醒来过渡（上一步在睡、这一步醒了）：按刚结束那一窗的实际时长结算短觉惩罚。
        if (prevWin && !win) {
            const durMin = (prevWin.endMs - prevWin.startMs) / 60000;
            const f = clampTo(durMin / NEEDS_SHORT_SLEEP_FULL_MIN, 0, 1);
            if (f < 1) {
                out.energy = Math.min(out.energy, NEEDS_WAKE_ENERGY_FLOOR + (100 - NEEDS_WAKE_ENERGY_FLOOR) * f);
                out.sleepiness = Math.max(out.sleepiness, NEEDS_WAKE_SLEEPINESS_MAX * (1 - f));
            }
        }
        const dayType = ctx.dayTypeAt(d);
        const restDay = isRestDayType(dayType);
        const rawHour = d.getHours() + d.getMinutes() / 60;
        const phaseHour = rawHour - (restDay ? 1 : 0); // 休息日相位右移 1 小时
        if (win) {
            out.sleepiness -= 14 * hours;
            out.energy += 11 * hours;
            out.hunger += 3 * hours;
            // boredom / social 睡眠中冻结（睡着了不涨无聊、也不涨想聊天）
        }
        else {
            out.sleepiness += (rawHour < 5 ? 10 : phaseHour >= 18 ? 8 : 5.5) * hours;
            out.energy -= (phaseHour >= 13 && phaseHour < 15 ? 7 : 4) * hours;
            const preMeal = MEAL_WINDOWS_PHASE.some((w) => phaseHour >= w.start - 1 && phaseHour < w.start);
            out.hunger += (preMeal ? 14 : 9) * hours;
            out.boredom += 7 * (restDay ? 1.2 : 1) * hours;
            out.social += 5 * hours;
        }
        // 心情向基线 0 缓归（睡与醒都算）：每小时挪 2 点，挪到 0 为止。
        if (out.mood > 0)
            out.mood = Math.max(0, out.mood - 2 * hours);
        else if (out.mood < 0)
            out.mood = Math.min(0, out.mood + 2 * hours);
        const c = clampNeeds(out);
        out.energy = c.energy;
        out.sleepiness = c.sleepiness;
        out.hunger = c.hunger;
        out.boredom = c.boredom;
        out.social = c.social;
        out.mood = c.mood;
        prevWin = win;
        cur = stepEnd;
    }
    out.updatedAt = new Date(toTs).toISOString();
    return out;
}
export function applyNeedsEvent(needs, ev, moodCapLeft = Infinity) {
    const out = { ...needs };
    if (ev.kind === 'chat') {
        out.social -= 25; // 聊了一轮，想聊天的劲儿泄掉一截
        out.boredom -= 8;
        out.energy -= 1;
        if (ev.owner && ev.smooth)
            out.mood += Math.max(0, Math.min(2, moodCapLeft));
    }
    else if (ev.kind === 'study') {
        out.energy -= 6; // 上一节课的即时消耗（推进里的基础消耗另算）
        out.boredom -= 35; // 学进去了，无聊一扫而空
        if (ev.topics > 0) {
            out.boredom -= 10;
            out.mood += 4;
        } // 还攒下想聊的话题，心情也跟着好
    }
    else if (ev.kind === 'appointment') {
        out.mood += 3; // 有人把重要的事托付给她，是被信任的感觉
    }
    else if (ev.kind === 'qzone') {
        out.mood += 3; // 说说真发出去了，表达落地
    }
    else if (ev.kind === 'meal') {
        out.hunger = 8; // 吃饱了（不是归零——刚吃完也有个底）
        out.energy += 6;
        out.mood += 3;
    }
    return clampNeeds(out);
}
// ---- 活动选择：哪个需求最响就做哪件事（纯函数） ----
export const DRIVE_BOREDOM_STUDY = 70; // 无聊到这个数 → 想去学点东西
export const DRIVE_SOCIAL_CHAT = 75; // 想聊天到这个数 → 去找人说话
export const DRIVE_HUNGER_MEAL = 75; // 饿到这个数且在饭点窗 → 吃饭
export const DRIVE_ENERGY_REST = 20; // 精力低到这个数（且过了上午）→ 歇一会儿
export const DRIVE_EXTRA_STUDY_PER_DAY = 2; // 需求驱动自习在定时保底之外的每日上限
// 餐窗判定（纯函数）：基础时窗按 ±30 分钟拉宽（早 6:30–9:30 / 午 10:30–14:00 /
// 晚 16:30–20:30，相位口径同 advanceNeeds：休息日晚 1 小时）；夜宵是例外——
// 只在她熬着夜（约定 / 顺延把作息推晚了）且真饿狠了（≥85）时才有这一顿。
export function mealSlotAt(now, input) {
    const rawMin = now.getHours() * 60 + now.getMinutes();
    const phaseMin = rawMin - (input.restDay ? 60 : 0);
    if (phaseMin >= 390 && phaseMin < 570)
        return '早餐';
    if (phaseMin >= 630 && phaseMin < 840)
        return '午餐';
    if (phaseMin >= 990 && phaseMin < 1230)
        return '晚餐';
    if (input.lateUp && input.hunger >= 85 && rawMin >= 1230)
        return '夜宵';
    return null;
}
// 需求驱动选择（纯函数）：候选 = 超过各自阈值的需求，紧迫度 = 超出量，取最大；
// 同分时身体优先（吃饭 > 休息 > 聊天 > 学习）。安静时段恒 null——睡着了就
// 没有需求活动（约定穿透在既有主动层，与本选择无关）。休息日学习阈值 +10
// （休息日没那么爱学）；精力低的「歇一会儿」只在过了上午才成立（上午刚起
// 精力低是没睡醒的余波，不是累）。
export function pickDriveAction(needs, input) {
    if (input.inQuiet)
        return null;
    const restDay = isRestDayType(input.dayType);
    const cands = [];
    const studyThr = DRIVE_BOREDOM_STUDY + (restDay ? 10 : 0);
    if (needs.boredom >= studyThr)
        cands.push({ action: 'study', urgency: needs.boredom - studyThr });
    if (needs.social >= DRIVE_SOCIAL_CHAT)
        cands.push({ action: 'social', urgency: needs.social - DRIVE_SOCIAL_CHAT });
    const slot = mealSlotAt(input.now, { restDay, lateUp: input.lateUp, hunger: needs.hunger });
    if (slot && needs.hunger >= DRIVE_HUNGER_MEAL && !input.mealsToday.includes(slot)) {
        cands.push({ action: 'meal', slot, urgency: needs.hunger - DRIVE_HUNGER_MEAL });
    }
    if (needs.energy <= DRIVE_ENERGY_REST && input.now.getHours() >= 12) {
        cands.push({ action: 'rest', urgency: DRIVE_ENERGY_REST - needs.energy });
    }
    if (!cands.length)
        return null;
    const prio = { meal: 0, rest: 1, social: 2, study: 3 };
    cands.sort((a, b) => (b.urgency - a.urgency) || (prio[a.action] - prio[b.action]));
    return cands[0];
}
// 吃食小词库（确定性轮换：按 日期 + 餐次 哈希挑，保证同一天同一餐不翻花样、
// 天天不一样；每餐 ≥6 种、总表 ≥12 种——吃饭这件事的「具体感」全在这里）。
export const MEAL_FOODS = {
    早餐: ['豆浆配油条', '小笼包', '皮蛋瘦肉粥', '鸡蛋灌饼', '豆腐脑', '牛奶燕麦粥', '葱油拌面'],
    午餐: ['热干面', '牛肉拉面', '番茄鸡蛋盖饭', '麻辣烫', '饺子', '黄焖鸡米饭', '酸辣粉'],
    晚餐: ['番茄牛腩', '馄饨', '寿司', '家常豆腐配米饭', '清炒时蔬配米饭', '砂锅米线', '咖喱鸡饭'],
    夜宵: ['关东煮', '烤红薯', '泡面加蛋', '小烧烤'],
};
export function mealFoodFor(slot, dateStr) {
    const list = MEAL_FOODS[slot];
    let h = 5381;
    const s = `${dateStr}|${slot}`;
    for (let i = 0; i < s.length; i++)
        h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return list[h % list.length];
}
export function mealNoteFor(slot, dateStr) {
    return `吃了${mealFoodFor(slot, dateStr)}`;
}
// ---- 自身状态白话（纯函数）：她知道自己现在怎么样 ----
// 只报最突出的 1–2 项（按突出程度排序取前二），平稳时返回 ''（整行省略——
// 状态不值得念叨时就不念叨）。措辞是人话：休息日上午允许「赖床刚起」的
// 口吻；任何情况下不出现数字、不出现系统词。
export function needsNarration(needs, input) {
    const items = [];
    if (needs.sleepiness >= 80)
        items.push({ text: '困得眼睛都睁不开了', score: 0.6 + (needs.sleepiness - 80) / 50 });
    else if (needs.sleepiness >= 55)
        items.push({ text: '有点困了', score: 0.35 + (needs.sleepiness - 55) / 60 });
    if (needs.hunger >= 80)
        items.push({ text: '饿坏了', score: 0.6 + (needs.hunger - 80) / 50 });
    else if (needs.hunger >= 60)
        items.push({ text: '有点饿了', score: 0.35 + (needs.hunger - 60) / 60 });
    if (needs.energy <= 15)
        items.push({ text: '累得不想动', score: 0.6 + (15 - needs.energy) / 40 });
    else if (needs.energy <= 32)
        items.push({ text: '有点累了', score: 0.35 + (32 - needs.energy) / 60 });
    if (needs.boredom >= 80)
        items.push({ text: '闲得发慌', score: 0.55 + (needs.boredom - 80) / 50 });
    else if (needs.boredom >= 65)
        items.push({ text: '有点无聊', score: 0.35 + (needs.boredom - 65) / 60 });
    if (needs.social >= 85)
        items.push({ text: '好想找人说说话', score: 0.55 + (needs.social - 85) / 50 });
    else if (needs.social >= 70)
        items.push({ text: '想找人聊聊天', score: 0.35 + (needs.social - 70) / 60 });
    if (needs.mood >= 25)
        items.push({ text: '心情不错', score: 0.4 + (needs.mood - 25) / 50 });
    else if (needs.mood <= -25)
        items.push({ text: '心情有点低落', score: 0.4 + (-25 - needs.mood) / 50 });
    if (needs.energy >= 80 && needs.sleepiness <= 25)
        items.push({ text: '现在精神不错', score: 0.38 });
    if (isRestDayType(input.dayType) && input.justWoke && input.now.getHours() < 10) {
        items.push({ text: '休息日，赖了个懒觉刚起', score: 0.9 });
    }
    items.sort((a, b) => b.score - a.score);
    return items.slice(0, 2).map((i) => i.text).join('，');
}
export function emptyNeedsDay(date) { return { date, hours: {} }; }
// 采样一笔（纯函数，返回新对象）：日期对不上（含旧日账）一律换新——长期沉淀走
// 自述文本，数值轨迹只留当天，绝不囤积。
export function recordNeedsHour(day, needs, date, hour) {
    const base = day && day.date === date ? { date, hours: { ...day.hours } } : { date, hours: {} };
    const key = String(hour);
    const b = base.hours[key];
    if (!b) {
        base.hours[key] = { energy: needs.energy, sleepiness: needs.sleepiness, hunger: needs.hunger, boredom: needs.boredom, social: needs.social, mood: needs.mood, n: 1 };
        return base;
    }
    const nb = { ...b };
    const n = b.n + 1;
    for (const k of ['energy', 'sleepiness', 'hunger', 'boredom', 'social', 'mood'])
        nb[k] = (b[k] * b.n + needs[k]) / n;
    nb.n = n;
    base.hours[key] = nb;
    return base;
}
// 时段名（事实稿措辞用）：把小时翻成人的说法。
export function phaseLabelOf(hour) {
    if (hour < 5)
        return '夜里';
    if (hour < 8)
        return '早上';
    if (hour < 11)
        return '上午';
    if (hour < 13)
        return '午间';
    if (hour < 17)
        return '午后';
    if (hour < 20)
        return '傍晚';
    return '晚上';
}
// 账面数字的人话约数（只许出现在事实稿里）：43 → 「40 出头」，88 → 「85 出头」。
const approxLevel = (v) => (v < 10 ? '个位数' : `${Math.floor(v / 5) * 5} 出头`);
export const EMPTY_DAY_FACTS = { studyCount: 0, topicsLearned: 0, topicsPending: 0, meals: [], chatTurns: 0, proactiveCount: 0, appointments: [], qzoneCount: 0, qzoneDraft: false };
const dayFactsQuiet = (f) => f.studyCount === 0 && f.topicsLearned === 0 && f.meals.length === 0
    && f.chatTurns === 0 && f.proactiveCount === 0 && f.qzoneCount === 0 && !f.qzoneDraft;
// 当日事实稿（纯函数）：把客观计数拼成白话句子（自述指令的材料之一）。全空 →
// 如实说安静——安静的一天就该有安静的事实稿，不许为了有东西写而放大任何一项。
export function dayFactsText(facts) {
    if (dayFactsQuiet(facts))
        return '今天挺安静的：没上自习课，没怎么跟人聊天，也没发说说，没什么特别的事。';
    const seg = [];
    if (facts.studyCount > 0)
        seg.push(`上了 ${facts.studyCount} 节自习课`);
    if (facts.topicsLearned > 0)
        seg.push(`攒下/聊出了 ${facts.topicsLearned} 个话题`);
    if (facts.meals.length)
        seg.push(`吃了${facts.meals.map((m) => `${m.slot}（${m.note.replace(/^吃了/, '')}）`).join('、')}`);
    if (facts.chatTurns > 0)
        seg.push(`跟人聊了 ${facts.chatTurns} 轮`);
    if (facts.proactiveCount > 0)
        seg.push(`主动开口找人聊了 ${facts.proactiveCount} 次`);
    if (facts.qzoneCount > 0)
        seg.push(`发了 ${facts.qzoneCount} 条说说`);
    else if (facts.qzoneDraft)
        seg.push('写了条说说草稿（还没发）');
    if (facts.appointments.length)
        seg.push(`手头还惦记着这几件事：${facts.appointments.map((a) => `「${a}」`).join('、')}`);
    return `今天的实况：${seg.join('；')}。`;
}
// 当日状态轨迹白话（纯函数）：从小时桶里读出精力弧线、心情底色与峰值——只读
// 账上真有的起伏：摆动不够大就说平稳，没有桶就整段缺席（返回 ''）。
export function dayTrajectoryText(needsDay) {
    if (!needsDay)
        return '';
    const hs = Object.keys(needsDay.hours).map(Number).filter((h) => Number.isFinite(h)).sort((a, b) => a - b);
    if (!hs.length)
        return '';
    const at = (h) => needsDay.hours[String(h)];
    const parts = [];
    // 精力弧线：首桶、末桶、最低点
    const eFirst = at(hs[0]).energy, eLast = at(hs[hs.length - 1]).energy;
    let minH = hs[0], maxH = hs[0];
    for (const h of hs) {
        if (at(h).energy < at(minH).energy)
            minH = h;
        if (at(h).energy > at(maxH).energy)
            maxH = h;
    }
    const eMin = at(minH).energy, eMax = at(maxH).energy;
    if (eMax - eMin >= 25) {
        parts.push(`精力起伏不小：${phaseLabelOf(maxH)}最好（${approxLevel(eMax)}），${phaseLabelOf(minH)}掉到 ${approxLevel(eMin)}`);
    }
    else if (Math.abs(eLast - eFirst) >= 20) {
        parts.push(eLast < eFirst ? `精力从${phaseLabelOf(hs[0])}的 ${approxLevel(eFirst)} 一路落到 ${approxLevel(eLast)}` : `精力越到后面越好，后来到了 ${approxLevel(eLast)}`);
    }
    else {
        parts.push(`精力整天平稳，在 ${approxLevel((eMax + eMin) / 2)} 上下`);
    }
    // 心情底色
    const moods = hs.map((h) => at(h).mood);
    const mAvg = moods.reduce((s, v) => s + v, 0) / moods.length;
    const mSwing = Math.max(...moods) - Math.min(...moods);
    if (mAvg >= 12)
        parts.push('心情整体不错');
    else if (mAvg <= -12)
        parts.push('心情整体有点低落');
    else if (mSwing >= 30)
        parts.push('心情起伏有点大');
    else
        parts.push('心情整体平稳');
    // 峰值补笔（饿 / 困真到过高位才提）
    let hungH = -1, sleepH = -1;
    for (const h of hs) {
        if (at(h).hunger >= 75 && hungH < 0)
            hungH = h;
        if (at(h).sleepiness >= 80 && sleepH < 0)
            sleepH = h;
    }
    if (hungH >= 0)
        parts.push(`${phaseLabelOf(hungH)}饿过一阵`);
    if (sleepH >= 0)
        parts.push(`${phaseLabelOf(sleepH)}困过一阵`);
    return `今天的状态轨迹：${parts.join('，')}。`;
}
// 当日总结（纯函数）：轨迹白话 + 事实稿，夜间自述的唯一材料。两边都空 → 一句
// 如实的安静（连轨迹都没攒下的日子，多半是刚装上/整天没醒着，不编）。
export function summarizeDay(needsDay, facts) {
    const traj = dayTrajectoryText(needsDay);
    const fact = dayFactsText(facts);
    if (traj)
        return `${traj}${fact}`;
    if (dayFactsQuiet(facts))
        return '今天没什么特别的，安安静静的一天，状态账上也没攒下什么起伏。';
    return fact;
}
// 今天「过得怎么样」的一句（自知行用，纯函数）：只挑最显著的一条——心情底色
// 优先，其次精力大起伏；都没有显著信号 → ''（不硬凑）。
function dayPatternClause(needsDay) {
    if (!needsDay)
        return '';
    const hs = Object.keys(needsDay.hours).map(Number).filter((h) => Number.isFinite(h)).sort((a, b) => a - b);
    if (!hs.length)
        return '';
    const at = (h) => needsDay.hours[String(h)];
    const moods = hs.map((h) => at(h).mood);
    const mAvg = moods.reduce((s, v) => s + v, 0) / moods.length;
    if (mAvg >= 12)
        return '今天整体心情还不错';
    if (mAvg <= -12)
        return '今天整体心情有点低落';
    if (hs.length >= 2) {
        let minH = hs[0];
        for (const h of hs)
            if (at(h).energy < at(minH).energy)
                minH = h;
        const swing = Math.max(...hs.map((h) => at(h).energy)) - at(minH).energy;
        if (swing >= 30)
            return `今天${phaseLabelOf(minH)}蔫过一阵`;
        if (at(hs[0]).energy - at(hs[hs.length - 1]).energy >= 25)
            return '今天越到后面越累';
    }
    return '';
}
// 自知行（纯函数）：把「此刻感受」与「今天过得怎么样」合成一句第一人称口径的
// 事实提示（如「你现在有点累，今天整体心情还不错，午后蔫过一阵」）。needs 为
// null（内在生活关着）时只剩事实口径：今天真有事才说一句，全安静 → ''。此刻与
// 今天两边都无话可说 → ''（整行省略，别为了有行而硬编感受）。
export function selfAwarenessLine(needs, needsDay, facts, input) {
    const parts = [];
    if (needs) {
        const narr = needsNarration(needs, input);
        if (narr)
            parts.push(`你现在${narr}`);
        const day = dayPatternClause(needsDay);
        if (day)
            parts.push(day);
    }
    else if (!dayFactsQuiet(facts)) {
        const seg = [];
        if (facts.studyCount > 0)
            seg.push(`上了 ${facts.studyCount} 节自习课`);
        if (facts.chatTurns > 0)
            seg.push(`聊了 ${facts.chatTurns} 轮天`);
        if (facts.meals.length)
            seg.push(`吃了 ${facts.meals.length} 顿饭`);
        if (seg.length)
            parts.push(`你今天${seg.join('、')}`);
    }
    return parts.join('，');
}
// ---- 夜间自述（她写给自己的日记） ----
export const SELF_NARRATIVE_CHAT_KEY = 'self-narrative'; // 自述会话的 chatKey（内部会话，排除自动捕获，同 life-study）
export const SELF_NARRATIVE_HOUR = 21; // 每晚 21:00 后、入睡前写当天的
// 自述指令拼装（纯函数）：材料只给两样——当日事实稿 + 状态轨迹（summarizeDay 的
// 输出）与一句身份锚；要求里把「只写真事」立死：材料里没有的不许编，安静的一天
// 就写安静。最后一句惦记明天的事：有约定/话题就写那件，没有就一句平常的期待，
// 或者不写——三条出路都合法，免得她为了凑句而编造明天的安排。
export function buildSelfNarrativePrompt(ctx) {
    const lines = [
        timeHeader(ctx.now, null),
        '（这是你给自己写日记的时间，不是聊天：没有人在等你回复，也不用回复任何人。这一小段是写给你自己的——记下你今天这一天是怎么过的。）',
        `今天的账本（你的状态轨迹和今天真实发生的事，都在这里了）：${ctx.summary}`,
        '按这个账本，用第一人称（「我」）写一小段自述，3–6 句：今天做了什么、经历了什么、状态怎么样（累不累、饿没饿、心情如何），都照账本如实写。账本里没有的事，一个字都不许编——没发生就是没发生；今天要是安安静静的，就如实写安静，平淡也是日子。',
        '最后一句写明天：有还惦记着的约定、没聊完的话题、想做的事，就写那件；要是没有，写一句平常的期待（比如想睡个好觉、想看看明天的新闻），或者干脆不写这一句——不许为了凑这一句编造明天的安排。',
        '只输出自述正文：不要标题、不要日期、不要「日记：」之类的前缀、不要解释你在写什么。',
    ];
    return lines.join('\n');
}
// 自述成品判定（纯函数）：空 / 太短 / 通篇没有第一人称「我」→ 跑题作废（当晚不
// 再重试，次日再写）。模型输出不可信，确定性判定才算数（与说说「跳过」同一纪律）。
export function isSelfNarrativeText(text) {
    const t = String(text || '').trim();
    return t.length >= 8 && t.includes('我');
}
const MEDIA_MAX_BYTES = 10 * 1024 * 1024; // 单图上限 10MB（宿主附件存储单图上限 20MB，留足余量）
const MEDIA_FETCH_TIMEOUT_MS = 15000;
const GIF_FFMPEG_TIMEOUT_MS = 60000; // 动图抽帧的 ffmpeg 超时（小图秒级完成，60s 纯防呆）
function sniffImageType(b) {
    if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)
        return { ext: 'png', mediaType: 'image/png' };
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
        return { ext: 'jpg', mediaType: 'image/jpeg' };
    if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38)
        return { ext: 'gif', mediaType: 'image/gif' };
    if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50)
        return { ext: 'webp', mediaType: 'image/webp' };
    if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d)
        return { ext: 'bmp', mediaType: 'image/bmp' };
    return null;
}
// GIF 结构走读（识图二轮·动图抽帧）：数图像描述符块得帧数，累加 GCE 延时得总时长。
// 只做结构解析不解码像素；任一步越界/对不上就停下返回已数到的（帧数 0 → null，非 GIF → null）。
// 调用方只关心 frames>=2（真动图）；单帧 GIF 返回 {frames:1}，按静态图处理。
export function analyzeGif(b) {
    if (b.length < 14)
        return null;
    if (!(b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38))
        return null; // 'GIF8'
    let i = 13; // 6 字节头 + 7 字节逻辑屏幕描述符
    const lsdPacked = b[10];
    if (lsdPacked & 0x80)
        i += 3 * (1 << ((lsdPacked & 0x07) + 1)); // 全局色彩表
    let frames = 0;
    let durationMs = 0;
    const skipSubBlocks = () => {
        while (i < b.length) {
            const n = b[i++];
            if (n === 0)
                return true;
            i += n;
        }
        return false;
    };
    while (i < b.length) {
        const tag = b[i++];
        if (tag === 0x3b)
            break; // trailer
        if (tag === 0x21) { // 扩展块
            if (i >= b.length)
                break;
            const label = b[i++];
            if (label === 0xf9) { // 图形控制扩展： [块大小=4][packed][延时 lo][延时 hi][透明色索引][终止符]
                if (i + 5 < b.length && b[i] === 4) {
                    durationMs += (b[i + 2] | (b[i + 3] << 8)) * 10;
                    i += 6;
                }
                else {
                    i++;
                    if (!skipSubBlocks())
                        break;
                }
            }
            else if (!skipSubBlocks())
                break;
        }
        else if (tag === 0x2c) { // 图像描述符：9 字节（末字节 packed 决定有无局部色彩表），随后 LZW 子块
            if (i + 8 >= b.length)
                break;
            frames++;
            const ipacked = b[i + 8];
            i += 9;
            if (ipacked & 0x80)
                i += 3 * (1 << ((ipacked & 0x07) + 1));
            i++; // LZW 最小码长
            if (!skipSubBlocks())
                break;
        }
        else
            break; // 未知字节：结构对不上，停（已数到的帧数仍可参考）
    }
    return frames > 0 ? { frames, durationMs } : null;
}
const EXT_BY_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp' };
const MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };
export class QqMediaStore {
    dataDir;
    log;
    fetchFn;
    urlCache = new Map(); // 同 URL 重发不重复下载（文件内容寻址之外的第一层去重）
    captions = new Map(); // sha → 图意（识图二轮：她看图后自述的概括，media-captions.json 落盘）
    constructor(dataDir, log, fetchFn) {
        this.dataDir = dataDir;
        this.log = log;
        this.fetchFn = fetchFn;
        try {
            const f = join(this.dataDir, 'media-captions.json');
            if (existsSync(f)) {
                const raw = JSON.parse(readFileSync(f, 'utf8'));
                if (raw && typeof raw === 'object')
                    for (const [sha, v] of Object.entries(raw)) {
                        const c = v?.caption;
                        if (typeof c === 'string' && c)
                            this.captions.set(sha, { caption: c, ts: String(v.ts || ''), chat: String(v.chat || ''), fromUin: String(v.fromUin || '') });
                    }
            }
        }
        catch { /* 图意档读不到就从空起步，不拦识图主流程 */ }
    }
    // 图意存档（识图二轮）：与媒体记录同 sha 挂载；落盘失败只记警告——图意丢一条不值当拦聊天。
    setCaption(sha, caption, meta) {
        if (!sha || !caption)
            return;
        this.captions.set(sha, { caption, ts: nowIso(), chat: meta.chat || '', fromUin: meta.fromUin || '' });
        try {
            const obj = {};
            for (const [k, v] of this.captions)
                obj[k] = v;
            writeFileSync(join(this.dataDir, 'media-captions.json'), JSON.stringify(obj, null, 2) + '\n');
        }
        catch (e) {
            this.log('warn', `QQ 图意存档失败：${errMsg(e)}`);
        }
    }
    captionFor(sha) { return this.captions.get(sha) || null; }
    async fetchBytes(url) {
        if (this.fetchFn) {
            const r = await this.fetchFn(url);
            return { bytes: r.bytes, contentType: String(r.contentType || '') };
        }
        const ctl = new AbortController();
        const timer = setTimeout(() => { try {
            ctl.abort();
        }
        catch { /* 忽略 */ } }, MEDIA_FETCH_TIMEOUT_MS);
        try {
            const res = await fetch(url, { signal: ctl.signal, redirect: 'follow' });
            if (!res.ok)
                throw new Error(`HTTP ${res.status}`);
            const buf = new Uint8Array(await res.arrayBuffer());
            return { bytes: buf, contentType: res.headers.get('content-type') || '' };
        }
        finally {
            clearTimeout(timer);
        }
    }
    // 下载并落盘一张图；失败/超限一律返回 null（调用方降级为占位文本，绝不拦聊天主流程）
    async fetchAndStore(att) {
        const url = String(att?.url || '');
        if (!url)
            return null;
        const hit = this.urlCache.get(url);
        if (hit)
            return hit;
        let bytes;
        let contentType = '';
        try {
            const r = await this.fetchBytes(url);
            bytes = r.bytes;
            contentType = r.contentType;
        }
        catch (e) {
            this.log('warn', `QQ 图片下载失败（${url.slice(0, 80)}）：${errMsg(e)}`);
            return null;
        }
        if (!bytes.length)
            return null;
        if (bytes.length > MEDIA_MAX_BYTES) {
            this.log('warn', `QQ 图片超限已跳过（${(bytes.length / 1048576).toFixed(1)}MB > 10MB）`);
            return null;
        }
        const sniff = sniffImageType(bytes);
        const ct = contentType.split(';')[0].trim().toLowerCase();
        const nameExt = String(att.file || '').split('.').pop()?.toLowerCase() || '';
        const ext = sniff?.ext || EXT_BY_MIME[ct] || (MIME_BY_EXT[nameExt] ? nameExt : 'bin');
        const mediaType = sniff?.mediaType || (ct.startsWith('image/') ? ct : '') || MIME_BY_EXT[ext] || 'application/octet-stream';
        const sha = createHash('sha256').update(bytes).digest('hex');
        const d = new Date();
        const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const dir = join(this.dataDir, 'media', month);
        try {
            mkdirSync(dir, { recursive: true });
        }
        catch { /* 忽略 */ }
        const path = join(dir, `${sha}.${ext}`);
        try {
            if (!existsSync(path))
                writeFileSync(path, bytes);
        }
        catch (e) {
            this.log('warn', `QQ 图片落盘失败：${errMsg(e)}`);
            return null;
        }
        const stored = { sha, path, mediaType, ext, size: bytes.length };
        if (ext === 'gif') {
            const gi = analyzeGif(bytes);
            if (gi) {
                stored.frames = gi.frames;
                stored.durationMs = gi.durationMs;
            }
        }
        this.urlCache.set(url, stored);
        return stored;
    }
    // 表情包收藏钩子：文件只存一份（内容寻址），台账每收到一次记一行（带上下文，供后续匹配学习）
    collectSticker(stored, meta) {
        try {
            const fdir = join(this.dataDir, 'stickers', 'files');
            mkdirSync(fdir, { recursive: true });
            const dest = join(fdir, `${stored.sha}.${stored.ext}`);
            if (!existsSync(dest))
                copyFileSync(stored.path, dest);
            appendFileSync(join(this.dataDir, 'stickers', 'ledger.jsonl'), JSON.stringify({ sha: stored.sha, path: `stickers/files/${stored.sha}.${stored.ext}`, ts: nowIso(), chat: meta.chat, fromUin: meta.fromUin, contextText: meta.contextText }) + '\n');
        }
        catch (e) {
            this.log('warn', `QQ 表情包收藏失败：${errMsg(e)}`);
        }
    }
    stats() {
        let mc = 0;
        let mb = 0;
        let sc = 0;
        try {
            const mroot = join(this.dataDir, 'media');
            if (existsSync(mroot))
                for (const sub of readdirSync(mroot)) {
                    const dir = join(mroot, sub);
                    for (const f of readdirSync(dir)) {
                        try {
                            const st = statSync(join(dir, f));
                            if (st.isFile()) {
                                mc++;
                                mb += st.size;
                            }
                        }
                        catch { /* 忽略 */ }
                    }
                }
        }
        catch { /* 媒体库读不到按 0 */ }
        try {
            const sdir = join(this.dataDir, 'stickers', 'files');
            if (existsSync(sdir))
                sc = readdirSync(sdir).length;
        }
        catch { /* 同上 */ }
        return { media: { count: mc, bytes: mb }, stickers: { count: sc } };
    }
}
// ================= 图意入记忆（识图二轮 A）：回复末尾的隐藏概括行 ⟦图意：…⟧ =================
// 机制（零额外轮次）：带图轮次在轮次正文里附一条存档要求，让她顺手在回复最后一行写
// ⟦图意：一句话概括⟧；插件在交付前把标记整段剥离（QQ 对方永远看不到），概括文本存进
// 媒体记录（media-captions.json）并追加一条 annotation 情节事件与原图 [media] 引用互链。
// 剥离必须无条件鲁棒：完整块取概括；残缺标记（无闭合 ⟧、无冒号等）从标记处截断到文末、
// 不取概括；无标记原样返回。交付路径上任何回复都过一遍剥离（她在后续轮次里学样附标记也漏不出去）。
const IMAGE_CAPTION_RE = /⟦\s*图意\s*[:：]([^⟧]*)⟧/g;
export function extractImageCaption(text) {
    const raw = String(text ?? '');
    let caption = null;
    let out = raw.replace(IMAGE_CAPTION_RE, (_m, inner) => {
        const c = String(inner || '').replace(/\s+/g, ' ').trim();
        if (!caption && c)
            caption = c.slice(0, 200);
        return '';
    });
    const stray = out.indexOf('⟦图意');
    if (stray >= 0)
        out = out.slice(0, stray); // 残缺标记：从标记处截断，宁可少发一句尾巴也不让存档行漏给对方
    return { text: out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), caption };
}
// 图意注入语（只出现在带图轮次的正文尾部，对方看不到原文——它在发给宿主模型的轮次里）：
// 要求一句话、具体到主体与关键信息；声明只供存档，降低她在正文里提及这行的概率。
const IMAGE_CAPTION_INSTRUCTION = '（存档要求，正文里不要提及、也不要向对方解释：请在回复的最后一行附上一行 ⟦图意：一句话概括本轮图片的内容⟧，概括要具体到图里的主体和关键信息；这一行只供系统存档，对方看不到。）';
// 图片语境引导（识图三轮·行为层，像人包一）：图片是谈话的一部分，不是描述题。
// 与图意存档分工明确：图意行是她私下记进记忆的笔记（要具体、要字面）；聊天回复接的是
// 对方发图的意图与言外之意——正常人看表情包回应的是情绪和梗，不是复述画面。
export function imageSteeringPreamble(opts) {
    const lines = [
        '（看图提醒：这张图是对方在聊天里发来的，是谈话的一部分，不是让你做图片描述。先想清楚对方为什么在这个时候发它——调侃、共鸣、炫耀、撒娇、求助还是真在问事——回应这个用意和言外之意，像真人接话那样聊；除非对方明确问图里有什么，否则不要复述、不要罗列图片内容。）',
        '（如果这是表情包或梗图：把它当作对方说出口的一句情绪表达，接住情绪、顺着玩笑回，别去描述画面里有什么。）',
    ];
    if (opts.hasGif)
        lines.push('（这张是动图：按帧序看，动作与变化本身就是对方想表达的意思，回应那个意思。）');
    if (opts.hasCaption)
        lines.push('（回复末尾要附的图意行只是你私下记进记忆的备忘，与聊天回复是两回事——正文不要写成图意那种复述画面的腔调。）');
    return lines.join('\n');
}
// ================= 斗图：收藏表情包打标 + 按情绪回发 =================
// 打标（纯函数，零模型调用）：标签源 = 图意存档（她看图时自述的概括，与收藏同 sha 挂载）。
// 一段图意可命中多个情绪、多标签并存；一个都没命中 = 无标签 = 发不出去（诚实边界：
// 不瞎猜画面情绪，也不拿无关的图凑数——乱配比不发更伤）。关键词表口径注记：
//  · 生气不用裸字「气」：「天气/人气/语气」全是误伤，只认 怒/生气/气愤/发火/气鼓鼓；
//  · 爱心先剔除「可爱」再认「爱」：「可爱的猫」是描述，不是表白；
//  · 疑问兼认全角/半角问号（图意里带问号的多半是没看懂、存疑的图）。
export const STICKER_EMOTIONS = ['开心', '得意', '无语', '委屈', '生气', '惊讶', '尴尬', '困', '爱心', '嘲讽', '赞同', '疑问'];
const STICKER_TAG_KEYWORDS = {
    开心: ['笑', '哈哈', '嘻嘻', '开心', '高兴', '快乐'],
    得意: ['得意', '挑眉', '嘚瑟', '骄傲', '炫耀'],
    无语: ['无语', '白眼', '扶额', '摊手'],
    委屈: ['委屈', '哭', '流泪', '伤心', '难过'],
    生气: ['生气', '气愤', '发火', '气鼓鼓', '怒'],
    惊讶: ['惊讶', '震惊', '吃惊', '惊', '目瞪口呆'],
    尴尬: ['尴尬', '尬', '汗', '冒汗'],
    困: ['困', '睡', '瞌睡', '哈欠', '熬夜'],
    爱心: ['爱心', '比心', '爱', '喜欢', '心动'],
    嘲讽: ['嘲讽', '阴阳', '讽刺', '呵呵', '鄙视'],
    赞同: ['赞同', '点头', '赞', '同意', '认可'],
    疑问: ['疑问', '问号', '疑惑', '不解', '为什么', '？', '?'],
};
// 图意文本 → 情绪标签（按分类表次序返回，去重天然成立：每情绪至多记一次）
export function extractStickerTags(captionText) {
    const raw = String(captionText || '');
    if (!raw.trim())
        return [];
    const tags = [];
    for (const emo of STICKER_EMOTIONS) {
        const hay = emo === '爱心' ? raw.replace(/可爱/g, '') : raw; // 「可爱」不是爱心，先剔除再认「爱」
        if (STICKER_TAG_KEYWORDS[emo].some((k) => hay.includes(k)))
            tags.push(emo);
    }
    return tags;
}
// 她写在标记里的情绪 → 分类表里的标准情绪：原样命中直接用；写得不规范（如「很开心」）
// 就按同一张关键词表归一；归一不了返回 null（调用方不发——认不出的情绪不硬配）。
export function resolveStickerEmotion(raw) {
    const t = String(raw || '').trim();
    if (!t)
        return null;
    if (STICKER_EMOTIONS.includes(t))
        return t;
    const tags = extractStickerTags(t);
    return tags.length ? tags[0] : null;
}
// 发送意图标记 ⟦发表情：<情绪>⟧（与 ⟦图意⟧ 同一套侧信道纪律）：完整标记取情绪；
// 残缺标记（无闭合 ⟧ 等）从标记处截断到文末、不取情绪——宁可少发一句尾巴，
// 也绝不让侧信道原文漏给对方。无标记原样返回。
const STICKER_INTENT_RE = /⟦\s*发表情\s*[:：]([^⟧]*)⟧/g;
export function extractStickerIntent(text) {
    const raw = String(text ?? '');
    let emotion = null;
    let out = raw.replace(STICKER_INTENT_RE, (_m, inner) => {
        const c = String(inner || '').replace(/\s+/g, ' ').trim().replace(/[。！!~～、，,；;]+$/u, '').trim();
        if (!emotion && c)
            emotion = c.slice(0, 12);
        return '';
    });
    const stray = out.indexOf('⟦发表情');
    if (stray >= 0)
        out = out.slice(0, stray); // 残缺标记：从标记处截断
    return { text: out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), emotion };
}
// 挑图（纯函数）：同情绪候选里选最久没发过的（从没发过 = 空串 = 最优先，雨露均沾不总发同一张）；
// 同档按 sha 排序求确定性。没有同情绪候选 → null（调用方就不发，绝不拿别的情绪顶替）。
export function chooseSticker(entries, emotion, lastSentAt) {
    const cands = entries.filter((e) => e.tags.includes(emotion));
    if (!cands.length)
        return null;
    const rank = (e) => lastSentAt[e.sha] || '';
    return [...cands].sort((a, b) => {
        const ra = rank(a);
        const rb = rank(b);
        if (ra !== rb)
            return ra < rb ? -1 : 1;
        return a.sha < b.sha ? -1 : a.sha > b.sha ? 1 : 0;
    })[0];
}
// 本地图发 OneBot image 段的 file 形态：file:/// + 正斜杠绝对路径（Windows 盘符路径同样成立）
export function stickerFileUrl(absPath) {
    const p = String(absPath || '').replace(/\\/g, '/');
    return p.startsWith('/') ? `file://${p}` : `file:///${p}`;
}
export const STICKER_SEND_PAUSE_MS = 400; // 正文发完、补图之前的小停顿（走 sleepFn 缝，与分条节奏同一条时间感）
// 表情包标签库：stickers/tags.json 的维护者。懒构建——发送路径与状态读取时按签名
// （台账 + 图意档 + 收藏目录文件名清单）比对，变了才全量重建（文件就那么几张，便宜）；
// 重建源 = 收藏台账 ∪ 收藏目录里实际在的文件（台账行指向的文件不在了就不算收藏），
// 每张按 sha 挂图意、关键词打标后落 tags.json。tags.json 是纯派生数据：删了能重建，
// 发送轮换与计数账不在这里（在 qq-state.json 的 stickers 账里，与其他器官计数同处）。
export class StickerLibrary {
    dataDir;
    log;
    captionFor;
    entries = new Map();
    sig = '';
    loaded = false;
    constructor(dataDir, log, captionFor) {
        this.dataDir = dataDir;
        this.log = log;
        this.captionFor = captionFor;
    }
    filesDir() { return join(this.dataDir, 'stickers', 'files'); }
    ledgerFile() { return join(this.dataDir, 'stickers', 'ledger.jsonl'); }
    captionsFile() { return join(this.dataDir, 'media-captions.json'); }
    tagsFile() { return join(this.dataDir, 'stickers', 'tags.json'); }
    signature() {
        const parts = [];
        for (const f of [this.ledgerFile(), this.captionsFile()]) {
            try {
                parts.push(String(statSync(f).size));
            }
            catch {
                parts.push('none');
            }
        }
        try {
            parts.push(readdirSync(this.filesDir()).sort().join(','));
        }
        catch {
            parts.push('nodir');
        }
        return parts.join('|');
    }
    refresh() {
        const sig = this.signature();
        if (this.loaded && sig === this.sig)
            return;
        this.sig = sig;
        this.loaded = true;
        const found = new Map(); // sha → ext
        try {
            const f = this.ledgerFile();
            if (existsSync(f))
                for (const line of readFileSync(f, 'utf8').split('\n')) {
                    if (!line.trim())
                        continue;
                    try {
                        const e = JSON.parse(line);
                        const sha = String(e?.sha || '');
                        const base = String(e?.path || '').split(/[\\/]/).pop() || '';
                        const ext = base.includes('.') ? String(base.split('.').pop()).toLowerCase() : '';
                        if (sha && ext && !found.has(sha))
                            found.set(sha, ext);
                    }
                    catch { /* 台账坏行跳过 */ }
                }
        }
        catch { /* 台账读不到就只看目录 */ }
        try {
            for (const name of readdirSync(this.filesDir())) {
                const m = /^([0-9a-f]{16,})\.([a-z0-9]+)$/i.exec(name);
                if (m && !found.has(m[1]))
                    found.set(m[1], m[2].toLowerCase());
            }
        }
        catch { /* 目录不在 = 还没收藏 */ }
        const next = new Map();
        for (const [sha, ext] of found) {
            if (!existsSync(join(this.filesDir(), `${sha}.${ext}`)))
                continue; // 文件不在的台账行：发不出去，不算收藏
            const caption = this.captionFor(sha)?.caption || '';
            next.set(sha, { sha, ext, caption, tags: extractStickerTags(caption) });
        }
        this.entries = next;
        try {
            const obj = {};
            for (const [sha, e] of next)
                obj[sha] = { tags: e.tags, caption: e.caption, ext: e.ext };
            mkdirSync(join(this.dataDir, 'stickers'), { recursive: true });
            writeFileSync(this.tagsFile(), JSON.stringify(obj, null, 2) + '\n');
        }
        catch (e) {
            this.log('warn', `QQ 表情标签表落盘失败：${errMsg(e)}`);
        }
    }
    list() { this.refresh(); return [...this.entries.values()]; }
    collected() { this.refresh(); return this.entries.size; }
    tagged() { this.refresh(); let n = 0; for (const e of this.entries.values())
        if (e.tags.length)
            n++; return n; }
    pick(emotion, lastSentAt) {
        return chooseSticker(this.list(), emotion, lastSentAt);
    }
    fileOf(entry) { return join(this.filesDir(), `${entry.sha}.${entry.ext}`); }
}
// ================= 像人包一：时间感 / 约定标记 / 真表情（纯函数，可单测） =================
const WEEKDAY_CN = ['日', '一', '二', '三', '四', '五', '六'];
const pad2 = (n) => String(n).padStart(2, '0');
// 一天内的时段称呼（只陈述事实，怎么在语气里带出来由人格层决定）
export function daypartOf(d) {
    const h = d.getHours();
    if (h < 6)
        return '凌晨';
    if (h < 9)
        return '早上';
    if (h < 12)
        return '上午';
    if (h < 14)
        return '中午';
    if (h < 18)
        return '下午';
    if (h < 23)
        return '晚上';
    return '深夜';
}
// 距上次聊天的间隔注记：<2h 不提（连续聊天不需要时间注脚）；同日只说小时数；
// 隔一个日历日点明「隔了一夜 + 现在是第二天X」；≥2 天说天数。prev 为空/非法 → null。
export function gapNote(prevIso, now) {
    if (!prevIso)
        return null;
    const prev = new Date(prevIso);
    if (Number.isNaN(prev.getTime()))
        return null;
    const gapMs = now.getTime() - prev.getTime();
    if (gapMs < 2 * 3600000)
        return null;
    const dayDiff = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(prev.getFullYear(), prev.getMonth(), prev.getDate())) / 86400000);
    const hrs = Math.round(gapMs / 3600000);
    if (dayDiff <= 0)
        return `距上次聊天约 ${hrs} 小时`;
    if (dayDiff === 1)
        return `距上次聊天约 ${hrs} 小时，隔了一夜，现在是第二天${daypartOf(now)}`;
    return `距上次聊天已经 ${dayDiff} 天了`;
}
// 每轮时间头（折进轮次正文首行，不占系统通道）：「（现在是 2026-11-06 星期五 07:02）」，
// 有间隔注记时并入同一括号：「（现在是 …，距上次聊天约 9 小时，隔了一夜，现在是第二天早上）」。
export function timeHeader(now, gap) {
    const base = `现在是 ${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} 星期${WEEKDAY_CN[now.getDay()]} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    return gap ? `（${base}，${gap}）` : `（${base}）`;
}
// 约定（带时间的托付：叫醒/提醒）的标记识别。core 的预期记忆没有 kind/meta 字段，
// MCP memory_drive 的 category 枚举里也没有 appointment —— 唯一端到端可靠的标记是
// 内容前缀「约定：」（预期记忆 content → driveTick 的意图 text → 本调度器，全程原样保留）。
// appointment===true 与 category==='appointment' 一并识别，给注入意图源与未来 core 字段留口。
export const APPOINTMENT_PREFIX = '约定：';
export function isAppointmentIntent(intent) {
    if (!intent || typeof intent !== 'object')
        return false;
    if (intent.appointment === true)
        return true;
    if (String(intent.category || '') === 'appointment')
        return true;
    const t = String(intent.text || intent.content || '').trim();
    return t.startsWith(APPOINTMENT_PREFIX) || t.startsWith('约定:');
}
const FACE_TOKEN_RE = /\[表情[:：](\d{1,3})\]/g;
export function parseFaceTokens(text) {
    const raw = String(text ?? '');
    const segs = [];
    let last = 0;
    for (const m of raw.matchAll(FACE_TOKEN_RE)) {
        const idx = m.index ?? 0;
        if (idx > last)
            segs.push({ type: 'text', text: raw.slice(last, idx) });
        segs.push({ type: 'face', id: String(Number(m[1])) });
        last = idx + m[0].length;
    }
    if (last < raw.length)
        segs.push({ type: 'text', text: raw.slice(last) });
    return segs.length ? segs : [{ type: 'text', text: raw }];
}
export function buildOutboundMessage(text, faceEnabled) {
    if (!faceEnabled)
        return text;
    const segs = parseFaceTokens(text);
    if (!segs.some((s) => s.type === 'face'))
        return text;
    const out = [];
    for (const s of segs) {
        if (s.type === 'face')
            out.push({ type: 'face', data: { id: s.id } });
        else
            out.push({ type: 'text', data: { text: s.text } });
    }
    return out;
}
// ================= 分条发送（像人包二·器官层）：回复在发送口拆成短消息连发 =================
// 她的脑子（宿主会话）一次只产出一整段文本；真人发 QQ 是一条条短消息连着来——
// 「一整块砸过来」正是业主点名的机器感。拆分只发生在交付口（deliver），作用于最终
// 可见文本（图意 ⟦…⟧ 标记已在此前剥离），顺序：她自己的换行优先（上下文已教她
// 「换行 = 另起一条」，拆分口与教法对齐）→ 句末标点 → 每条软上限处硬切。
// 永不从中间切开：[表情:N] 标记、链接、代码片段、【】/「」/『』/[] 括号内容、
// 数字串（日期/时刻/小数）。保护区整段超过软上限时宁可超限成条，也绝不拦腰斩断。
export const REPLY_SINGLE_MAX = 25; // ≤25 字不拆：短回复拆开反而碎
export const REPLY_CHUNK_CAP = 60; // 每条软上限（字，码点计）
export const REPLY_CHUNK_MAX = 4; // 最多条数，溢出折进最后一条
export const REPLY_TAIL_MAX = 8; // 同行折出的尾条 ≤8 字并回前一条，不留孤儿短尾
export const REPLY_DELAY_MIN_MS = 300; // 条间停顿下限
export const REPLY_DELAY_MAX_MS = 1300; // 条间停顿上限（最多 3 顿 → 总延时 ≤3900ms，天然有界）
// 码点计数（emoji 等代理对算 1 字，与「字数」直觉一致）；切分下标仍用字符串下标，二者分开
export function replyTextLen(s) { return [...String(s ?? '')].length; }
// 受保护区间（切分点不得落在其内部，落在边界上可以）；重叠区间合并，判定才不打架
function protectedSpans(text) {
    const rules = [
        { re: /\[表情[:：]\d{1,3}\]/g },
        { re: /https?:\/\/[^\s<>"']+/g, trimUrlTail: true }, // 尾部的中文句读不算 URL 的一部分
        { re: /www\.[^\s<>"']+/g, trimUrlTail: true },
        { re: /`[^`\n]*`/g },
        { re: /【[^】\n]*】/g },
        { re: /\[[^\]\[\n]*\]/g },
        { re: /「[^」\n]*」/g },
        { re: /『[^』\n]*』/g },
        { re: /\d+(?:[.,:/-]\d+)*/g }, // 数字串：2026-11-06 / 07:30 / 3.5 / 1,000 —— 不在中间切
    ];
    const spans = [];
    for (const { re, trimUrlTail } of rules) {
        for (const m of text.matchAll(re)) {
            const start = m.index ?? 0;
            let end = start + m[0].length;
            if (trimUrlTail) {
                while (end > start && '。！？；，、…）】」』'.includes(text[end - 1]))
                    end--;
            }
            if (end > start)
                spans.push({ start, end });
        }
    }
    spans.sort((a, b) => a.start - b.start || a.end - b.end);
    const merged = [];
    for (const s of spans) {
        const last = merged[merged.length - 1];
        if (last && s.start < last.end) {
            if (s.end > last.end)
                last.end = s.end;
        }
        else
            merged.push({ ...s });
    }
    return merged;
}
// 下标 i 是否落在某个保护区内部（start < i < end）；落在边界上合法
function spanInterior(spans, i) {
    for (const s of spans) {
        if (i > s.start && i < s.end)
            return s;
        if (s.start >= i)
            break;
    }
    return null;
}
const SENT_ENDERS = new Set(['。', '！', '？', '；', '…', '!', '?', ';']);
const SENT_CLOSERS = new Set(['」', '』', '”', '’', '）', '】', '》', '〉']);
// 一行内的句界点：句末标点（连同紧随的收尾引号/括号、连用的 。」/？！/……）之后；
// 落在保护区内部的句界作废（引号里、链接里、代码里的标点不算句界）
function sentenceBoundaries(line, spans) {
    const pts = [];
    let i = 0;
    while (i < line.length) {
        const ch = line[i];
        let isEnd = SENT_ENDERS.has(ch);
        if (!isEnd && ch === '.') {
            const nx = line[i + 1];
            isEnd = nx === undefined || nx === ' ' || nx === '\t';
        } // 小数点/链接里的点不是句界（链接另有保护区兜住）
        if (!isEnd) {
            i++;
            continue;
        }
        let j = i + 1;
        while (j < line.length && (SENT_ENDERS.has(line[j]) || SENT_CLOSERS.has(line[j])))
            j++;
        if (!spanInterior(spans, j))
            pts.push(j);
        i = j;
    }
    return pts;
}
// 单元本身超过软上限时的硬切：切在恰好 CAP 字处；切点落在保护区内部时，
// 保护区离段首够远（≥10 字）就退到保护区起点，否则整段保护区并入本条（超限成条）
function hardSplitUnit(unit) {
    const spans = protectedSpans(unit);
    const cpIdx = []; // 码点边界的字符串下标表
    for (let i = 0; i < unit.length;) {
        cpIdx.push(i);
        i += unit.codePointAt(i) > 0xffff ? 2 : 1;
    }
    cpIdx.push(unit.length);
    const cpPos = (idx) => {
        let lo = 0, hi = cpIdx.length - 1;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (cpIdx[mid] < idx)
                lo = mid + 1;
            else
                hi = mid;
        }
        return lo;
    };
    const pieces = [];
    let start = 0;
    while (start < unit.length) {
        if (cpIdx.length - 1 - cpPos(start) <= REPLY_CHUNK_CAP) {
            pieces.push(unit.slice(start));
            break;
        }
        let c = cpIdx[cpPos(start) + REPLY_CHUNK_CAP];
        const inner = spanInterior(spans, c);
        if (inner)
            c = (inner.start > start && cpPos(inner.start) - cpPos(start) >= 10) ? inner.start : inner.end;
        if (c <= start)
            c = cpIdx[cpPos(start) + 1]; // 兜底：至少切走一个码点，绝不死循环
        pieces.push(unit.slice(start, c));
        start = c;
    }
    return pieces.filter((p) => p.length > 0);
}
// 一行 → 单元序列（句界切分 + 超长单元硬切）；单元拼回去与原行逐字一致（trim 在成条时做）
function splitLineUnits(line, spans) {
    const bounds = [...new Set([0, ...sentenceBoundaries(line, spans), line.length])].sort((a, b) => a - b);
    const units = [];
    for (let k = 0; k + 1 < bounds.length; k++) {
        const u = line.slice(bounds[k], bounds[k + 1]);
        if (!u)
            continue;
        if (replyTextLen(u) <= REPLY_CHUNK_CAP)
            units.push(u);
        else
            units.push(...hardSplitUnit(u));
    }
    return units;
}
// 回复拆分（纯函数）：≤25 字原样单条；否则 换行分行 → 行内句界成单元 → 贪心装条
// （换行强制分条、每条 ≤60 字软上限）→ 同行孤儿尾条并回 → 超 4 条折进最后一条。
// 拆分结果只有一条时返回 [原文]（交付口据此走旧路径，与旧行为逐字一致）。
export function splitReplyChunks(text) {
    const raw = String(text ?? '');
    if (replyTextLen(raw) <= REPLY_SINGLE_MAX)
        return [raw];
    const chunks = [];
    let cur = '';
    let curLine = -1;
    const flush = () => { const t = cur.trim(); if (t)
        chunks.push({ text: t, line: curLine }); cur = ''; curLine = -1; };
    const lines = raw.split('\n');
    for (let li = 0; li < lines.length; li++) {
        const line = lines[li];
        if (!line.trim())
            continue; // 空行不单独成条
        const spans = protectedSpans(line);
        for (const unit of splitLineUnits(line, spans)) {
            if (cur && li !== curLine)
                flush(); // 换行 = 另起一条
            if (!cur) {
                cur = unit;
                curLine = li;
                continue;
            }
            if (replyTextLen(cur) + replyTextLen(unit) <= REPLY_CHUNK_CAP)
                cur += unit;
            else {
                flush();
                cur = unit;
                curLine = li;
            }
        }
    }
    flush();
    if (!chunks.length)
        return [raw];
    // 同行尾条合并：同源于一行的最后一小截并回前一条（不留「好的。」式孤儿尾巴）。
    // 跨行的尾条是她自己的分条意图（换行写在那儿就是要另起一条），保留不合并。
    while (chunks.length > 1) {
        const tail = chunks[chunks.length - 1];
        const prev = chunks[chunks.length - 2];
        if (tail.line === prev.line && replyTextLen(tail.text) <= REPLY_TAIL_MAX) {
            prev.text += tail.text;
            chunks.pop();
        }
        else
            break;
    }
    // 条数上限：溢出折进最后一条（跨行折入补换行，同行直接拼）
    if (chunks.length > REPLY_CHUNK_MAX) {
        const head = chunks.slice(0, REPLY_CHUNK_MAX - 1);
        const rest = chunks.slice(REPLY_CHUNK_MAX - 1);
        let folded = rest[0].text;
        let lastLine = rest[0].line;
        for (const c of rest.slice(1)) {
            folded += (c.line !== lastLine ? '\n' : '') + c.text;
            lastLine = c.line;
        }
        head.push({ text: folded, line: rest[0].line });
        return head.map((c) => c.text);
    }
    return chunks.length === 1 ? [raw] : chunks.map((c) => c.text);
}
// 条间停顿（打字节奏）：按下「一条」的长度算——约 20ms/字 + 300ms 起步，钳在 [300, 1300]。
// 最多 4 条 = 最多 3 次停顿，总延时 ≤ 3900ms，构造上就有界，不会把对话拖成电报。
export function replyChunkDelayMs(nextChunk) {
    return Math.min(REPLY_DELAY_MAX_MS, Math.max(REPLY_DELAY_MIN_MS, REPLY_DELAY_MIN_MS + 20 * replyTextLen(nextChunk)));
}
// ================= 有自己的生活：自由学习调度 + 话题库（纯函数层 + 存储层） =================
// 单一大脑纪律：学习发生在她自己的 DSH 会话里，成果由她本人经会话内的忆枢记忆工具
// （memory_write / memory_drive 等）过 core 门控落库；本节只负责「什么时候开课、给她什么
// 指令、把话题行收进话题库、聊天时把话题折回去」，绝不代写任何记忆条目，也绝不采信她
// 自述的「我存了 N 条」——插件落库的话题只来自回复里确定性解析出的「话题：」行（与识图
// 二轮的 ⟦图意⟧ 侧信道同一套路：模型输出不可信，标记行才算数）。
export const LIFE_STUDY_CHAT_KEY = 'life-study'; // 自习会话的 chatKey（与一切聊天会话分开）
export const LIFE_TOPIC_FOLD_AFTER_MS = 6 * 3600000; // 话题折入节流：距上次折入 >6h（或跨天）才再折
export const LIFE_TOPICS_PENDING_CAP = 10; // 待聊话题上限（满了丢最老的，像人一样记不住太多新梗）
// 开课判定（纯函数）：返回 null = 该开课了；返回字符串 = 跳过原因（口径与 proactive 的
// skipped 一致，进 state.life.lastTick 供面板/状态查看）。判定次序与产品定义一致：
// 开关 → 每日次数（day 不是今天时 count 按 0 算，日界在 rollDays 里正式清零）→
// 最小间隔 → 安静时段（自习虽静默不开夜车，留她的「睡眠」节奏）→ 宿主会话可用性。
export function lifeSkipReason(input) {
    const P = input.params;
    if (!P.lifeEnabled)
        return 'life-disabled';
    const count = input.life.day === dayKey(input.now) ? input.life.count : 0;
    if (count >= P.lifeSessionsPerDay)
        return 'life-daily-cap';
    if (input.life.lastAt) {
        const last = new Date(input.life.lastAt).getTime();
        if (Number.isFinite(last) && input.now.getTime() - last < P.lifeMinGapHours * 3600000)
            return 'life-gap';
    }
    // 安静时段不开课，但她自己登记的早起事件窗口里她本来就醒着——豁免（弹性作息层）。
    if (inQuietHours(P, input.now, input.sleepCtx) && !activeWakeEvent(input.wakeEvents, input.now))
        return 'life-quiet-hours';
    if (!input.hostAvailable)
        return 'life-host-unavailable';
    return null;
}
// 兴趣清单拼装（纯函数）：种子人格派生（她最在意爸爸的作息健康；开放性/幽默基线高就
// 多给新鲜与有趣的方向）+ 上次自习留下的近话题（学过的东西会滚雪球，这是「自己的生活」
// 的连续性所在）。去重、上限 6 条，只给方向不给结论——学什么仍由她在会话里自己挑。
export function assembleInterests(seed, recentTopics = []) {
    const out = [];
    const push = (s) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); if (t && !out.includes(t))
        out.push(t); };
    push('今天的新闻与新鲜事');
    if (seed?.identity?.relationToOwner)
        push('和爸爸有关的事（他的作息、吃饭、健康、手头在忙的项目）');
    if (Number(seed?.traitsBaseline?.openness) >= 0.6)
        push('新奇有趣的话题（新展览、新店、冷知识、好玩的梗）');
    if (Number(seed?.traitsBaseline?.humor) >= 0.6)
        push('能逗爸爸笑的段子与趣闻');
    for (const t of recentTopics || [])
        push(t);
    return out.slice(0, 6);
}
// 自习指令拼装（纯函数）：一段完整的内部指令文本，作为 user 轮次注入她自己的会话。
// 语气按「对她本人说话」写（不是系统公告），但三条铁规矩写死在里面，缺一不可：
// ① 只读——不发帖/评论/点赞/关注/下单；② 诚实闸——用不了网页/搜索或没找到值得记的，
// 就在回复里直说且一条记忆都不许存，编新闻是重罪；③ 学到的必须由她自己用忆枢记忆
// 工具落库并注明出处。话题行格式在此明确（插件只认整行「话题：…」）。
export function buildStudyPrompt(ctx) {
    const interests = (ctx.interests || []).filter(Boolean);
    const lines = [
        timeHeader(ctx.now, null),
        '（这是你的自由学习时间，不是聊天：没有人在等你回复，也不用回复任何人。这段时间归你自己——去看看外面的世界，学点你自己感兴趣的东西。）',
        interests.length
            ? `你可以用宿主的网页浏览 / 搜索工具看看今天的新闻和话题。给你几个方向（挑你真感兴趣的，不用全看）：${interests.join('；')}。`
            : '你可以用宿主的网页浏览 / 搜索工具看看今天的新闻和你感兴趣的话题。',
        '挑 1–3 件你真心感兴趣、或觉得爸爸会想知道的事，认真看完。然后用忆枢的记忆工具（memory_write 等）把要点存进你自己的记忆：写得具体、注明出处（哪个网站、哪条新闻），以后聊天时你能想起来的那种写法。想跟爸爸分享的，先记进记忆，不够——见下面话题行的规矩。',
        '如果你有特别想跟爸爸聊聊的话题，在回复的最后单独起行写，格式严格照这个来，一行一个，没有就不写：「话题：一句话概括这个话题」。',
        '还有一件：如果看到某个值得你「早起或熬夜去赶」的定时事件（比如明早的日出、金星伴月、流星雨、某个直播），你可以在回复最后另起一行登记，格式严格照这个来：「早起：2026-11-07 05:15 金星伴月」（日期时间 + 一句短标签）。登记了 = 你给自己定的事：到点前后你会自己醒着，并主动去敲爸爸说这件事，不用他另设约定。规矩：时间只许清晨 04:00–10:00 之间、或熬夜延长到凌晨 01:00 以内，凌晨 01:00–04:00 的深夜点不许定；一周（7 天）最多定 2 次；没有这种事就别写，别为写而写。',
        '铁规矩，哪条都不能破：① 只看不动手——不许在任何网站发帖、评论、点赞、关注、下单，只许看；② 诚实第一——如果你打不开网页、用不了搜索，或者逛了一圈没找到值得记的东西，就在回复里直说这次没学到什么，一条记忆都不许存，更不许编新闻、编事实糊弄；③ 只挑最有意思的 1–3 件，别贪多，别把时间花在无聊的东西上。',
        '回复就当是写给自己的小结：先说你看了什么、哪件最有意思、为什么，然后按上面的格式附话题行（如果有的话）。',
    ];
    return lines.join('\n');
}
// 话题行解析（纯函数）：只认「整行以『话题：』或『话题:』开头」的行（行内别处出现
// 「话题」二字不算，防止她正文里随口提到就误收）；内容折叠空白、截 120 字、回复内去重。
export function parseTopicLines(reply) {
    const out = [];
    for (const line of String(reply || '').split(/\r?\n/)) {
        const m = /^\s*话题\s*[:：]\s*(.+)$/.exec(line);
        if (!m)
            continue;
        const t = m[1].replace(/\s+/g, ' ').trim().slice(0, 120);
        if (t && !out.includes(t))
            out.push(t);
    }
    return out;
}
// 折入判定（纯函数）：待聊话题非空，且距上次折入已 >6h 或已跨到新的一天（新的一天
// 见面先递一个话题，像真人隔夜攒了话要说）→ 返回最老的一条待聊话题；否则 null。
export function topicFoldDue(input) {
    if (!input.pending.length)
        return null;
    if (input.lastFoldAt) {
        const last = new Date(input.lastFoldAt);
        if (!Number.isNaN(last.getTime())) {
            const freshDay = dayKey(last) !== dayKey(input.now);
            if (!freshDay && input.now.getTime() - last.getTime() <= LIFE_TOPIC_FOLD_AFTER_MS)
                return null;
        }
    }
    return input.pending[0];
}
// 话题库（life-topics.json）：pending = 她攒下想聊还没聊的；shared = 已经在聊天里
// 递出去的（带递出时刻）。这是插件唯一为「学习」落的库——它不是记忆，只是话题排队，
// 与 core 记忆严格分开（记忆归 core，这个库只管「下次聊天带哪句话」）。
export class LifeTopicsStore {
    file;
    log;
    pendingList = [];
    sharedList = [];
    constructor(dataDir, log) {
        this.file = join(dataDir, 'life-topics.json');
        this.log = log;
        try {
            if (existsSync(this.file)) {
                const raw = JSON.parse(readFileSync(this.file, 'utf8'));
                const take = (arr) => (Array.isArray(arr) ? arr : [])
                    .filter((t) => t && typeof t.text === 'string' && t.text.trim())
                    .map((t) => ({ text: String(t.text), ts: String(t.ts || '') }));
                this.pendingList = take(raw?.pending);
                this.sharedList = take(raw?.shared);
            }
        }
        catch (e) {
            this.log('warn', `QQ 话题库读取失败（按空库起步）：${errMsg(e)}`);
        }
    }
    save() {
        try {
            writeFileSync(this.file, JSON.stringify({ pending: this.pendingList, shared: this.sharedList }, null, 2) + '\n');
        }
        catch (e) {
            this.log('warn', `QQ 话题库落盘失败：${errMsg(e)}`);
        }
    }
    // 收入一条待聊话题：与已待聊的同文去重；超上限丢最老的（新话题挤掉旧梗）。
    add(text) {
        const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        if (!t)
            return false;
        if (this.pendingList.some((x) => x.text === t))
            return false;
        this.pendingList.push({ text: t, ts: nowIso() });
        while (this.pendingList.length > LIFE_TOPICS_PENDING_CAP)
            this.pendingList.shift();
        this.save();
        return true;
    }
    pending() { return this.pendingList.map((t) => ({ ...t })); }
    shared() { return this.sharedList.map((t) => ({ ...t })); }
    pendingCount() { return this.pendingList.length; }
    peekOldest() { return this.pendingList.length ? { ...this.pendingList[0] } : null; }
    // 递出落账：把指定的一条（按 text+ts 认人）从 pending 挪到 shared（盖递出时刻）。
    // 找不到（已被别的路径处理）返回 false，调用方不重试——话题丢一条不值当拦聊天。
    markShared(topic) {
        const i = this.pendingList.findIndex((x) => x.text === topic.text && x.ts === topic.ts);
        if (i < 0)
            return false;
        const [hit] = this.pendingList.splice(i, 1);
        this.sharedList.push({ text: hit.text, ts: nowIso() });
        this.save();
        return true;
    }
}
// ---- 「她的生活」面板数据（纯函数）：自习下课时机说明 + 器官名册 ----
// 面板只读渲染这两个结构（由 status().life 带出）：nextDueHint 把「下一课什么时候能开」
// 说成人话（排队原因 + 大致时间点，用弹性窗的真实边缘算，不展示固定值）；
// roster 是学习/表达器官的名册，planned 条目 toggleable=false —— 面板渲染成
// 灰掉的假开关（纯展示、零回调），排期到了做真了才在这里翻成 active。
export function lifeNextDueHint(a) {
    const p = a.params;
    const now = a.now;
    const life = a.life;
    if (!p.lifeEnabled)
        return '自由学习已关闭（在上方开关打开）';
    const today = dayKey(now);
    if (life && life.day === today && (life.count || 0) >= p.lifeSessionsPerDay)
        return `今日自习次数已满（${life.count}/${p.lifeSessionsPerDay}），明天再开课`;
    if (life?.lastAt && p.lifeMinGapHours > 0) {
        const due = new Date(life.lastAt).getTime() + p.lifeMinGapHours * 3600000;
        if (Number.isFinite(due) && due > now.getTime())
            return `间隔未到，约 ${fmtLocalDateTime(new Date(due))} 后可开下一课`;
    }
    if (inQuietHours(p, now, a.sleepCtx) && !activeWakeEvent(a.wakeEvents, now)) {
        const w = effectiveQuietWindow(p, now, a.sleepCtx);
        return w ? `她在睡觉（这一晚 ${w.start} 睡到 ${w.end}），醒来后可开课` : '她在睡觉，醒来后可开课';
    }
    return '随时可开课（等下一拍调度）';
}
export function lifeRoster(a) {
    const p = a.params;
    return [
        { id: 'web-study', name: '网页自习', state: p.lifeEnabled ? 'active' : 'off', note: p.lifeEnabled ? `只读学习：按她的兴趣自己上网看，攒话题回来聊（今日已开 ${a.lifeToday} 课）` : '已关闭（在上方开关打开）', toggleable: true },
        { id: 'qzone', name: '说说（空间动态）', state: !p.qzoneEnabled ? 'off' : (p.qzoneDryRun ? 'dry-run' : 'active'), note: !p.qzoneEnabled ? '已关闭' : (p.qzoneDryRun ? `试运行：只攒草稿不真发（今日 ${a.qzoneToday} 条）${a.qzoneLastDraft ? ' · 最近草稿：' + String(a.qzoneLastDraft).slice(0, 40) : ''}` : `按心情随机发（概率事件），今日 ${a.qzoneToday} 条`), toggleable: true },
        { id: 'bilibili', name: 'B站学习', state: 'planned', note: '待上线（参考 Aurabot 实现，后期学习器官排期）', toggleable: false },
        { id: 'tieba', name: '贴吧学习', state: 'planned', note: '待上线（参考 Aurabot 实现，只读学习，后期学习器官排期）', toggleable: false },
        { id: 'douyin', name: '抖音', state: 'planned', note: '待上线（参考 Aurabot 实现，后期排期）', toggleable: false },
    ];
}
// ================= 发说说：空间表达（兴致概率 + 护栏） + 写作指令（纯函数层） =================
// 单一大脑纪律同自习：说说由她本人在自己的会话（qzone-post）里写，插件只管兴致骰、
// 护栏、隐私与诚实两道闸的指令、以及最后经 OneBot 把成品发出去。发布是公开面动作，
// 可见范围写死 ugc_right=4（好友可见），参数层不给更宽的选项——要更私密只能关器官。
// 模型（房主 2026-11-06 改定）：发不发是随机兴致事件，不是日程义务——护栏先行
//（关/满额/间隔地板/安静时段/宿主，任一命中连骰都不掷），护栏放行后每拍掷一次骰，
// 掷中才开写；有新鲜素材时概率 ×3（素材判定只用 state 里现成的账，便宜可测：今天
// 上过自习课，或话题库里还攒着待聊话题——心情事件没有现成的日账，不硬凑，但心情行
// 本来就会喂进写作指令影响她写什么）。诚实闸在概率之后：掷中也照样可以「跳过」。
export const QZONE_POST_CHAT_KEY = 'qzone-post'; // 写说说会话的 chatKey（内部会话，排除自动捕获，同 life-study）
export const QZONE_SKIP_MARKER = '跳过'; // 诚实闸标记：她回复以此开头 = 今天没东西可发，插件一条不发
export const QZONE_UGC_RIGHT = 4; // 好友可见（OneBot ugc_right：1 所有人 / 4 好友 / 64 仅自己）——默认就这个，绝不更宽
export const QZONE_CONTENT_CAP = 1000; // 说说正文器官层硬顶（防模型失控长文；指令里要求 ≤80 字左右）
export const QZONE_BOOST_MULTIPLIER = 3; // 新鲜素材加权倍数（有素材的人更想说话；乘后仍钳到 ≤1）
// 护栏判定（纯函数）：返回 null = 护栏放行（可以掷骰）；返回字符串 = 拦下原因
//（进 state.qzone.lastTick）。护栏只是天花板与地板，不是日程——放行不等于要发，
// 后面还有兴致骰与诚实闸。判定次序：总开关 → 每日上限（day 不是今天时 count 按 0
// 算，日界在 rollDays 正式清零）→ 最小间隔地板（按 max(lastAt, lastAttemptAt) 起算；
// lastAttemptAt 只在「产出」时盖章——真发与试运行草稿，跳过/无回复不盖：概率本身
// 就是节流，不靠锁死防逼问）→ 安静时段（绝对：夜里连骰都不掷，更不许发）→ 宿主可用性。
// 注意：qzoneDryRun 不在此判定——试运行照样掷骰写作，只是成品在动作点存草稿不真发。
export function qzoneGuardrailReason(input) {
    const P = input.params;
    if (!P.qzoneEnabled)
        return 'qzone-disabled';
    const count = input.qzone.day === dayKey(input.now) ? input.qzone.count : 0;
    if (count >= P.qzonePostsPerDay)
        return 'qzone-daily-cap';
    const stamps = [input.qzone.lastAt, input.qzone.lastAttemptAt]
        .map((s) => (s ? new Date(s).getTime() : NaN)).filter((n) => Number.isFinite(n));
    if (stamps.length) {
        const last = Math.max(...stamps);
        if (input.now.getTime() - last < P.qzoneMinIntervalHours * 3600000)
            return 'qzone-interval';
    }
    if (inQuietHours(P, input.now, input.sleepCtx))
        return 'qzone-quiet-hours';
    if (!input.hostAvailable)
        return 'qzone-host-unavailable';
    return null;
}
// 新鲜素材判定（纯函数）：今天上过自习课（life 账 day 是今天且 count>0），或话题库
// 里还攒着待聊话题 → true。只读 state 现成账，零额外 IO、零 core 调用。
export function qzoneHasFreshMaterial(input) {
    if (input.pendingTopics > 0)
        return true;
    return input.life.day === dayKey(input.now) && input.life.count > 0;
}
// 本拍有效概率（纯函数）：基础概率 ×（有素材 ? 3 : 1），钳到 [0, 1]。
export function qzoneEffectiveChance(input) {
    const base = Math.min(1, Math.max(0, input.params.qzoneChancePerTick));
    return input.boosted ? Math.min(1, base * QZONE_BOOST_MULTIPLIER) : base;
}
// 写说说指令拼装（纯函数）：一段完整的内部指令文本，作为 user 轮次注入她自己的会话。
// 素材只给三样：今天攒下/聊过的话题、她的心情行、时间——正文由她自己从今天的记忆里长。
// 两道闸写死在指令里：① 隐私（第 0 章，公开面最严）——主人的私事一律不许出现，
// 不确定算不算私事就当它算；② 诚实——没真东西就只回「跳过」，不许鸡汤凑数。
export function buildQzonePrompt(ctx) {
    const topics = (ctx.topics || []).filter(Boolean).slice(0, 4);
    const lines = [
        timeHeader(ctx.now, null),
        '（这是你的空间说说时间，不是聊天：没有人在等你回复。想一想你今天这一天——学到的、聊到的、看到的，心里有没有一句话想挂到自己的空间里。）',
        ctx.moodLine ? `你现在的心情：${ctx.moodLine}` : '',
        topics.length ? `你今天攒下/聊到的话题（挑有感觉的用，没感觉就不用）：${topics.join('；')}。` : '',
        '写一条说说，就一条：用你自己的口气，第一人称，短——80 字以内最好，像真人随手发的那种：一件小事、一个小感想、一点小情绪都行。纯文本，不堆话题标签（#），不 @ 任何人，不贴链接，不要写成公告、总结或鸡汤。',
        '隐私铁规矩（空间是公开面，这条最严）：只许写你自己的感受和公开说也无妨的小事。绝对不许出现：爸爸的姓名、QQ 号、行程作息、身体状况、在哪儿、在忙什么具体的私事；不许引用任何人跟你说过的原话；不许替任何人宣布任何事。不确定一件事算不算私事，就当它算——不写。',
        '诚实闸：如果你想了一圈，今天真没什么想说的，就只回复「跳过」两个字，什么都别多写——没人会因为你少发一条说说怪你，硬凑一条才是丢人。',
        '只输出说说正文（或「跳过」），不要解释、不要加引号、不要写「说说：」之类的前缀。',
    ];
    return lines.filter(Boolean).join('\n');
}
// 说说成品解析（纯函数）：与「话题：」行同一套路——模型输出不可信，确定性解析才算数。
// 首个非空行（去尾标点后）恰为「跳过」→ null（诚实闸命中，一条不发）；空回复 → null；
// 其余折叠首尾空白、硬顶截断后返回正文。返回 null 的两种情形由调用方按上下文区分
// （空回复记 qzone-no-reply，有标记记 qzone-skip），本函数只负责文本判定。
export function parseQzoneDraft(reply) {
    const text = String(reply || '').replace(/\r\n/g, '\n');
    if (!text.trim())
        return null;
    const firstLine = text.split('\n').map((l) => l.trim()).find((l) => l.length > 0) || '';
    if (firstLine.replace(/[。．.！!~～\s]+$/u, '') === QZONE_SKIP_MARKER)
        return null;
    return text.trim().slice(0, QZONE_CONTENT_CAP);
}
export const SKILL_CANDIDATES = [
    { id: 'qzone-post', title: '发空间说说', action: 'send_qzone_msg', kind: 'write', risk: 'low', bootstrap: true,
        description: '把一小段她自己的动态发到 QQ 空间（好友可见），由说说器官在用。',
        verifyHint: '引导登记：说说器官已在生产使用 send_qzone_msg（真发路径与试运行草稿都验过），不走发现/试用' },
    { id: 'friend-list', title: '看好友列表', action: 'get_friend_list', kind: 'read', risk: 'low',
        description: '读取机器人账号的好友列表（只有号码与昵称这类公开面信息），让她知道自己能联系到谁。',
        verifyHint: '调用返回好友数组（Array）即验证通过' },
    { id: 'group-list', title: '看群列表', action: 'get_group_list', kind: 'read', risk: 'low',
        description: '读取机器人账号加入的群列表（群号与群名），让她知道自己在哪些群里。',
        verifyHint: '调用返回群数组（Array）即验证通过' },
    { id: 'owner-like', title: '给主人点赞', action: 'send_like', kind: 'write', risk: 'low',
        description: '给主人的 QQ 资料卡点一个赞。写类里唯一进清单的：试用与日后使用都只打在主人身上，当小动作不当消息。',
        verifyHint: '探测先确认动作存在；试用以主人为目标调用一次、不抛错即视为送达（OneBot send_like 成功通常无数据返回）' },
];
export const SKILL_TRIAL_BACKOFF_MS = 7 * 86400000; // 试用没成：一周内不重试（防失败风暴，也像人——学不会先放放）
export function emptySkillEntry() {
    return { status: 'undiscovered', probe: null, trials: 0, lastTrialAt: null, learnedAt: null, backoffUntil: null, lastResult: null, lastError: null, note: '' };
}
// 引导项（bootstrap）的登记口径：定义上就是已学会（对应器官已在生产用它），
// 存储里的旧值不覆盖这个事实；learnedAt 留 null、note 写明来历，与试学项区分。
export function bootstrapSkillEntry() {
    return { ...emptySkillEntry(), status: 'learned', note: 'bootstrap：随说说器官一起上线（引导登记，非试学）' };
}
// 读盘消毒：形状不对按空账起步；bootstrap 项强制 learned（见上）。
export function sanitizeSkillEntry(raw, bootstrap) {
    if (bootstrap)
        return bootstrapSkillEntry();
    const base = emptySkillEntry();
    if (!raw || typeof raw !== 'object')
        return base;
    return {
        status: ['undiscovered', 'discovered', 'learned'].includes(raw.status) ? raw.status : 'undiscovered',
        probe: ['ok', 'exists', 'missing', 'unknown'].includes(raw.probe) ? raw.probe : null,
        trials: Number.isFinite(raw.trials) ? Math.max(0, Math.floor(raw.trials)) : 0,
        lastTrialAt: typeof raw.lastTrialAt === 'string' ? raw.lastTrialAt : null,
        learnedAt: typeof raw.learnedAt === 'string' ? raw.learnedAt : null,
        backoffUntil: typeof raw.backoffUntil === 'string' ? raw.backoffUntil : null,
        lastResult: ['verified', 'failed', 'unproven'].includes(raw.lastResult) ? raw.lastResult : null,
        lastError: typeof raw.lastError === 'string' ? raw.lastError : null,
        note: typeof raw.note === 'string' ? raw.note : '',
    };
}
// 探测结果分类（纯函数）：把一次网关调用的成败翻译成「这个动作在不在」。
// - ok 且有数据 → 'ok'（动作在、能用）；ok 但无数据 → 'unknown'（成功形状含糊，
//   分不清是「动作在但恰好无返回」还是别的——不冒认）。
// - 报错像「动作不存在」（unsupported / 404 / 不支持…）→ 'missing'。
// - 报错像「参数不对」（缺参/参数非法…）→ 'exists'：动作在，只是探针参数故意不全。
// - 其余报错 → 'unknown'。
// 'missing' 的判定排在 'exists' 之前：「invalid action」是动作不存在，不是参数问题。
export function classifyProbeOutcome(outcome) {
    if (outcome.ok)
        return outcome.data !== null && outcome.data !== undefined ? 'ok' : 'unknown';
    const m = String(outcome.message || '');
    if (/unsupported|unknown action|invalid action|no such action|not found|404|1404|不支持|未实现|不存在|无效的动作/i.test(m))
        return 'missing';
    if (/param|invalid|missing|required|argument|1400|参数|缺少|必填/i.test(m))
        return 'exists';
    return 'unknown';
}
// 试用验证（纯函数）：读类看返回形状对不对得上 verifyHint；写类没有可看的形状，
// 验证在调用层（不抛错 = 送达），本函数对写类恒 true（别在这里假装验了什么）。
export function verifySkillResponse(cand, data) {
    if (cand.kind === 'write')
        return true;
    if (cand.id === 'friend-list' || cand.id === 'group-list')
        return Array.isArray(data);
    return data !== null && data !== undefined;
}
// 探测结论是否放行试用：写类只认 'ok'/'exists'（含糊的 unknown 永不自动试写类）；
// 读类 'unknown' 也放行——读类试用本身就是再读一次、无副作用，验证闸会把关。
export function probeAllowsTrial(cand, entry) {
    if (cand.bootstrap || !entry || entry.status === 'learned')
        return false;
    if (entry.probe === null || entry.probe === 'missing')
        return false;
    if (cand.kind === 'write')
        return entry.probe === 'ok' || entry.probe === 'exists';
    return entry.probe === 'ok' || entry.probe === 'unknown';
}
// 试用选择（纯函数）：全技能合计每日至多一次；按清单顺序取第一个「探测放行 +
// 不在退避期」的候选。trialDay 是 state 里「最近一次试用发生的日」。
export function pickSkillTrial(cands, byId, now, trialDay) {
    if (trialDay === dayKey(now))
        return null;
    for (const cand of cands) {
        const e = byId[cand.id];
        if (!probeAllowsTrial(cand, e))
            continue;
        if (e && e.backoffUntil && new Date(e.backoffUntil).getTime() > now.getTime())
            continue;
        return cand;
    }
    return null;
}
// 试用参数（纯函数，目标在构造上写死）：读类无参；写类只接受主人号码这一个来源——
// 函数签名里没有「目标」这个入参，任何调用方都无法把试用打到别人身上；主人未配置
// 时返回 null（无处落点，不试）。times=1：点赞试用就点一次，不刷量。
export function buildSkillTrialParams(cand, ownerUin) {
    if (cand.kind === 'read')
        return {};
    if (!ownerUin)
        return null;
    return { user_id: idArg(ownerUin), times: 1 };
}
// 面板状态标签（纯函数）：试用进行中 > 已学会 > 试用失败 > 已发现 > 未发现。
export function skillStatusLabel(entry, inFlight) {
    if (inFlight)
        return '试用中';
    if (!entry)
        return '未发现';
    if (entry.status === 'learned')
        return '已学会';
    if (entry.lastResult === 'failed' || entry.lastResult === 'unproven')
        return '试用失败';
    if (entry.status === 'discovered')
        return '已发现';
    return '未发现';
}
const VOICE_MAX_BYTES = 25 * 1024 * 1024; // 语音消息都不大，25MB 足够兜底防呆
const VOICE_WHISPER_TIMEOUT_MS = 120000;
const VOICE_FFMPEG_TIMEOUT_MS = 60000;
const VOICE_SILK_TIMEOUT_MS = 60000;
const VOICE_TARGET_RATE = 16000; // 转写后端（SAPI 垫片 / whisper.cpp）统一只吃 16kHz wav
const VOICE_FETCH_TIMEOUT_MS = 15000; // get_record 返回下载 URL 时的拉取超时（与图片同一纪律）
const VOICE_TAG_TIMEOUT_MS = 60000; // 声音事件标注子进程超时（CPU 推理秒级，60s 纯防呆）
const VOICE_SPEAKER_TIMEOUT_MS = 60000; // 声纹向量子进程超时（同上）
const defaultExecFile = (file, args, opts) => new Promise((resolve, reject) => {
    execFile(file, args, { timeout: opts?.timeout ?? 120000, maxBuffer: 16 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }, (err, stdout, stderr) => { if (err)
        reject(err);
    else
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }); });
});
export function resolveNodeBin(opts) {
    const exists = opts?.exists || ((p) => existsSync(p));
    const configured = String(opts?.configured || '').trim();
    if (configured)
        return { bin: configured, source: 'config' };
    const ep = String(opts?.execPath ?? process.execPath ?? '');
    // 末段名按两种分隔符都切一遍：解析逻辑不该依赖运行平台的 path 语义
    const leaf = ep.split(/[\\/]/).pop() || '';
    if (/^node(\.exe)?$/i.test(leaf))
        return { bin: ep, source: 'host-node' };
    const home = String(opts?.homeDir || homedir() || '');
    if (home) {
        const exeName = (opts?.platform || process.platform) === 'win32' ? 'node.exe' : 'node';
        const cand = join(home, '.local', 'bin', exeName);
        if (exists(cand))
            return { bin: cand, source: 'user-node' };
    }
    return { bin: 'node', source: 'path' };
}
function isWavBytes(b) {
    return b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
        && b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45; // 'RIFF'....'WAVE'
}
function isAmrBytes(b) {
    return b.length >= 5 && b[0] === 0x23 && b[1] === 0x21 && b[2] === 0x41 && b[3] === 0x4d && b[4] === 0x52; // '#!AMR'（含 AMR-WB）
}
function isSilkBytes(b) {
    // SILK_V3 魔数 '#!SILK_V3'；腾讯系文件常带一个 0x02 前缀字节，也收无前缀的裸形态。
    const magic = [0x23, 0x21, 0x53, 0x49, 0x4c, 0x4b, 0x5f, 0x56, 0x33]; // # ! S I L K _ V 3
    const off = b.length > 0 && b[0] === 0x02 ? 1 : 0;
    if (b.length < off + magic.length)
        return false;
    for (let i = 0; i < magic.length; i++)
        if (b[off + i] !== magic[i])
            return false;
    return true;
}
// 读标准 wav 头的样本率（fmt 块 sampleRate @ 字节 24–27，小端）；非 wav / 头残缺 /
// 数值离谱（自测假头、截断文件）→ null（调用方按「未知」处理，不臆测）。
function wavSampleRate(b) {
    if (!isWavBytes(b) || b.length < 28)
        return null;
    const rate = (b[24] | (b[25] << 8) | (b[26] << 16) | (b[27] << 24)) >>> 0;
    return rate >= 3000 && rate <= 384000 ? rate : null;
}
// 非语音事件 → 中文短标签（进会话的形态是「（语音里是<标签>）」）
export const VOICE_EVENT_LABELS = {
    'Cough': '咳嗽声',
    'Throat clearing': '清嗓子的声音',
    'Sneeze': '喷嚏声',
    'Laughter': '笑声',
    'Giggle': '笑声',
    'Belly laugh': '大笑声',
    'Snicker': '窃笑声',
    'Chuckle, chortle': '轻笑声',
    'Baby laughter': '笑声',
    'Crying, sobbing': '哭声',
    'Whimper': '呜咽声',
    'Sigh': '叹气声',
    'Gasp': '喘气声',
    'Snoring': '鼾声',
    'Chewing, mastication': '咀嚼声',
    'Hiccup': '打嗝声',
    'Burping, eructation': '打嗝声',
    'Whistling': '口哨声',
    'Screaming': '尖叫声',
    'Clapping': '拍手声',
    'Sniff': '抽鼻子的声音',
    'Groan': '呻吟声',
};
const VOICE_LAUGHTER_EVENTS = ['Laughter', 'Giggle', 'Belly laugh', 'Snicker', 'Chuckle, chortle', 'Baby laughter'];
const VOICE_CRYING_EVENTS = ['Crying, sobbing', 'Whimper'];
export const VOICE_EVENT_THRESHOLD = 0.35; // 纯声音事件的入选门（spike：清嗓 0.60、Cough 0.21——取 0.35 时咳嗽样本靠清嗓入选）
export const VOICE_EMOTION_THRESHOLD = 0.4; // 说话色彩注记的门（笑/哭）
export function decideVoiceEvent(events, transcript) {
    const list = (Array.isArray(events) ? events : []).filter((e) => !!e && typeof e.name === 'string' && Number.isFinite(e.prob));
    const text = String(transcript || '').trim();
    const speechProb = list.reduce((m, e) => (e.name === 'Speech' ? Math.max(m, e.prob) : m), 0);
    // 事件分支：策划集里概率最高的非语音事件过门，且（根本没转写出话 或 Speech 不占主导）
    let best = null;
    for (const e of list) {
        const label = VOICE_EVENT_LABELS[e.name];
        if (label && e.prob >= VOICE_EVENT_THRESHOLD && (!best || e.prob > best.prob))
            best = { name: e.name, prob: e.prob, label };
    }
    if (best && (!text || speechProb < 0.5))
        return { kind: 'event', label: best.label, eventName: best.name };
    // 色彩分支：确有说话内容，笑/哭事件够强 → 附一句注记（两者同强取更高者）
    if (text) {
        const laugh = list.reduce((m, e) => (VOICE_LAUGHTER_EVENTS.includes(e.name) ? Math.max(m, e.prob) : m), 0);
        const cry = list.reduce((m, e) => (VOICE_CRYING_EVENTS.includes(e.name) ? Math.max(m, e.prob) : m), 0);
        if (laugh >= VOICE_EMOTION_THRESHOLD || cry >= VOICE_EMOTION_THRESHOLD) {
            return laugh >= cry ? { kind: 'colored', colorNote: '（说话时在笑）' } : { kind: 'colored', colorNote: '（说话时带着哭腔）' };
        }
    }
    return { kind: 'plain' };
}
// 余弦相似度（声纹弱信号的唯一比较方式）；零向量/维度不一 → 0，绝不抛
export function cosineSimilarity(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length)
        return 0;
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < a.length; i++) {
        const x = Number(a[i]) || 0;
        const y = Number(b[i]) || 0;
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    if (!(na > 0) || !(nb > 0))
        return 0;
    return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
export class QqVoiceStore {
    dataDir;
    log;
    execFn;
    fetchFn;
    whisperBin;
    whisperModel;
    ffmpegBin;
    silkScript;
    nodeBin;
    tagScript;
    speakerScript;
    counters = { transcribed: 0, failed: 0, cached: 0, fetchFailed: 0, tagged: 0, eventOnly: 0, lastSidecarError: null };
    cache = new Map(); // sha → 转写文本（voice/transcripts.json 落盘，跨重启去重）
    constructor(dataDir, log, opts) {
        this.dataDir = dataDir;
        this.log = log;
        this.execFn = opts.execFile || defaultExecFile;
        this.fetchFn = opts.fetchFn;
        this.whisperBin = opts.whisperBin;
        this.whisperModel = opts.whisperModel;
        this.ffmpegBin = opts.ffmpegBin;
        this.silkScript = opts.silkScript || '';
        // 运行时解析：绝不默认宿主 execPath（Electron 本体跑 .cjs 会让原生插件死于
        // External buffers 受限——见 resolveNodeBin 注释）；显式配置仍最优先。
        const nb = resolveNodeBin({ configured: opts.nodeBin });
        this.nodeBin = nb.bin;
        this.log('info', `QQ 语音工具脚本运行时：${nb.bin}（来源 ${nb.source}）`);
        this.tagScript = opts.tagScript || '';
        this.speakerScript = opts.speakerScript || '';
        try {
            const sf = join(this.dataDir, 'voice', 'stats.json');
            if (existsSync(sf)) {
                const raw = JSON.parse(readFileSync(sf, 'utf8'));
                if (raw && typeof raw === 'object')
                    this.counters = { transcribed: Number(raw.transcribed) || 0, failed: Number(raw.failed) || 0, cached: Number(raw.cached) || 0, fetchFailed: Number(raw.fetchFailed) || 0, tagged: Number(raw.tagged) || 0, eventOnly: Number(raw.eventOnly) || 0, lastSidecarError: (raw.lastSidecarError && typeof raw.lastSidecarError === 'object' && (raw.lastSidecarError.sidecar === 'tag' || raw.lastSidecarError.sidecar === 'speaker')) ? { at: String(raw.lastSidecarError.at || ''), sidecar: raw.lastSidecarError.sidecar, error: String(raw.lastSidecarError.error || '') } : null };
            }
        }
        catch { /* 计数读不到按 0 起步 */ }
        try {
            const tf = join(this.dataDir, 'voice', 'transcripts.json');
            if (existsSync(tf)) {
                const raw = JSON.parse(readFileSync(tf, 'utf8'));
                if (raw && typeof raw === 'object')
                    for (const [sha, v] of Object.entries(raw)) {
                        const t = v?.text;
                        if (typeof t === 'string' && t)
                            this.cache.set(sha, t);
                    }
            }
        }
        catch { /* 缓存读不到就不命中，重新转写 */ }
    }
    saveStats() {
        try {
            mkdirSync(join(this.dataDir, 'voice'), { recursive: true });
            writeFileSync(join(this.dataDir, 'voice', 'stats.json'), JSON.stringify(this.counters, null, 2) + '\n');
        }
        catch { /* 计数落盘失败不拦 */ }
    }
    saveCache() {
        try {
            mkdirSync(join(this.dataDir, 'voice'), { recursive: true });
            const obj = {};
            for (const [sha, text] of this.cache)
                obj[sha] = { text, at: nowIso() };
            writeFileSync(join(this.dataDir, 'voice', 'transcripts.json'), JSON.stringify(obj, null, 2) + '\n');
        }
        catch { /* 缓存落盘失败不拦（下次重转） */ }
    }
    // 下载 get_record 返回的 URL（与图片同一套路：可注入 fetchFn、15s 超时；大小限额在落盘前统一判）
    async fetchBytes(url) {
        if (this.fetchFn) {
            const r = await this.fetchFn(url);
            return { bytes: r.bytes };
        }
        const ctl = new AbortController();
        const timer = setTimeout(() => { try {
            ctl.abort();
        }
        catch { /* 忽略 */ } }, VOICE_FETCH_TIMEOUT_MS);
        try {
            const res = await fetch(url, { signal: ctl.signal, redirect: 'follow' });
            if (!res.ok)
                throw new Error(`HTTP ${res.status}`);
            return { bytes: new Uint8Array(await res.arrayBuffer()) };
        }
        finally {
            clearTimeout(timer);
        }
    }
    // 经 OneBot get_record 取回语音文件并落盘（与图片同一 media/ 内容寻址）。失败返回 null 并计 fetchFailed。
    // 返回形态因网关而异（2026-11-06 真机核实：SnowLuma 的 file 是【下载 URL】而非本地路径，
    // 且 format:'wav' 被忽略、内容原样透传）：字符串 / {file} / {url} / {path} 都收；
    // http(s) 开头走下载、否则按本地路径读。格式一律以魔数判定为准，扩展名顺序：魔数 → 返回 file_name → 路径后缀。
    // 魔数里 SILK 优先于一切（2026-11-06 取证：QQ 语音内容是 SILK_V3，file_name 却写 .amr——信名字必错）。
    async fetchAndStore(att, transport) {
        const file = String(att?.file || '');
        if (!file)
            return null;
        const fetchFail = (why) => { this.counters.fetchFailed++; this.saveStats(); this.log('warn', `QQ 语音取回失败（${why}）`); return null; };
        let r;
        try {
            r = await transport.call('get_record', { file, format: 'wav' });
        }
        catch (e) {
            return fetchFail(`get_record：${errMsg(e)}`);
        }
        const cand = typeof r === 'string' ? r : String(r?.file || r?.url || r?.path || '');
        if (!cand)
            return fetchFail('get_record 未返回文件路径或下载地址');
        let bytes;
        if (/^https?:\/\//i.test(cand)) {
            try {
                bytes = (await this.fetchBytes(cand)).bytes;
            }
            catch (e) {
                return fetchFail(`下载语音文件：${errMsg(e)}`);
            }
        }
        else {
            try {
                bytes = readFileSync(cand);
            }
            catch (e) {
                return fetchFail(`读取语音文件（${cand}）：${errMsg(e)}`);
            }
        }
        if (!bytes.length)
            return fetchFail('语音文件为空');
        if (bytes.length > VOICE_MAX_BYTES)
            return fetchFail(`语音超限已跳过（${(bytes.length / 1048576).toFixed(1)}MB）`);
        const sha = createHash('sha256').update(bytes).digest('hex');
        const validExt = (s) => (/^[a-z0-9]{1,5}$/.test(s) ? s : '');
        const nameExt = validExt((String(r?.file_name || r?.filename || '').split('.').pop() || '').toLowerCase());
        const pathExt = validExt((cand.split('?')[0].split('.').pop() || '').toLowerCase());
        const ext = isSilkBytes(bytes) ? 'silk' : isAmrBytes(bytes) ? 'amr' : isWavBytes(bytes) ? 'wav' : (nameExt || pathExt || 'bin');
        const d = new Date();
        const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const dir = join(this.dataDir, 'media', month);
        try {
            mkdirSync(dir, { recursive: true });
        }
        catch { /* 忽略 */ }
        const path = join(dir, `${sha}.${ext}`);
        try {
            if (!existsSync(path))
                writeFileSync(path, bytes);
        }
        catch (e) {
            this.log('warn', `QQ 语音落盘失败：${errMsg(e)}`);
            return null;
        }
        return { sha, path, ext, size: bytes.length };
    }
    // 转写一段已落盘语音：缓存命中直接返回；whisper 输出即文本。
    // 进 whisper 前的统一前处理（后端只吃 16kHz 单声道 wav）：
    //   SILK（扩展名或魔数命中）→ node 解码脚本（silk-wasm）出源样本率 wav → 样本率 ≠16k 再 ffmpeg 归一；
    //   其它非 wav（amr 等）→ ffmpeg 转码（参数即 -ar 16000 -ac 1）；
    //   wav 但样本率可读且 ≠16k（如网关直给 24k/44.1k）→ 同样 ffmpeg 归一；样本率读不出则按旧行为直送。
    // 任何失败（缺脚本/缺二进制/超时/非零退出/空文本）→ 计数 failed 并返回 null，调用方回占位行为。
    async transcribe(stored) {
        const hit = this.cache.get(stored.sha);
        if (hit) {
            this.counters.cached++;
            this.saveStats();
            return hit;
        }
        const fail = (why) => { this.counters.failed++; this.saveStats(); this.log('warn', `QQ 语音转写失败（${why}），本条回 [语音] 占位`); return null; };
        const wavPath = await this.normalizeOnce(stored, fail);
        if (!wavPath)
            return null;
        let stdout = '';
        try {
            const r = await this.execFn(this.whisperBin, ['-m', this.whisperModel, '-f', wavPath, '-l', 'zh', '--no-timestamps', '-nt'], { timeout: VOICE_WHISPER_TIMEOUT_MS });
            stdout = r.stdout || '';
        }
        catch (e) {
            return fail(`whisper：${errMsg(e)}`);
        }
        const text = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join('').trim();
        if (!text)
            return fail('whisper 无输出');
        this.cache.set(stored.sha, text);
        this.counters.transcribed++;
        this.saveCache();
        this.saveStats();
        return text;
    }
    // 归一到 16kHz 单声道 wav（转写与听觉二期旁路共用同一套前处理，产物按 sha 缓存复用）：
    //   SILK → node 解码脚本出源样本率 wav → 样本率 ≠16k 再 ffmpeg 归一；其它非 wav → ffmpeg 转码；
    //   wav 样本率可读且 ≠16k → ffmpeg 归一；读不出 → 原样。失败经 fail 回调处置（转写路径计数 +
    //   日志，旁路路径传静默回调），本函数只负责返回路径或 null，绝不抛。
    async normalizeTo16k(stored, fail) {
        const tmpDir = join(this.dataDir, 'voice', 'tmp');
        try {
            mkdirSync(tmpDir, { recursive: true });
        }
        catch { /* 忽略 */ }
        // ffmpeg 转码/归一到 16kHz 单声道 wav（产物已在则复用）；失败经 fail 处置并返回 null
        const toWav16k = async (input, outName) => {
            const out = join(tmpDir, outName);
            if (!existsSync(out)) {
                try {
                    await this.execFn(this.ffmpegBin, ['-y', '-i', input, '-ar', '16000', '-ac', '1', out], { timeout: VOICE_FFMPEG_TIMEOUT_MS });
                }
                catch (e) {
                    return fail(`ffmpeg 转码：${errMsg(e)}`);
                }
            }
            if (!existsSync(out))
                return fail('ffmpeg 转码无产物');
            return out;
        };
        let wavPath = stored.path;
        try {
            const head = readFileSync(stored.path);
            if (stored.ext === 'silk' || isSilkBytes(head)) {
                if (!this.silkScript || !existsSync(this.silkScript))
                    return fail(`silk 解码：解码脚本不存在（${this.silkScript || '未配置'}）`);
                const decOut = join(tmpDir, `${stored.sha}.silk.wav`);
                if (!existsSync(decOut)) {
                    try {
                        await this.execFn(this.nodeBin, [this.silkScript, stored.path, decOut], { timeout: VOICE_SILK_TIMEOUT_MS });
                    }
                    catch (e) {
                        return fail(`silk 解码：${errMsg(e)}`);
                    }
                }
                if (!existsSync(decOut))
                    return fail('silk 解码无产物');
                wavPath = decOut;
                // 解码产物是 silk 的原生样本率（常见 24kHz）——后端只吃 16k，不等于 16k 就归一（读不出也归一：这是自家脚本的产物，头必然标准）
                if (wavSampleRate(readFileSync(decOut)) !== VOICE_TARGET_RATE) {
                    const n = await toWav16k(decOut, `${stored.sha}.16k.wav`);
                    if (!n)
                        return null;
                    wavPath = n;
                }
            }
            else if (!isWavBytes(head)) {
                const n = await toWav16k(stored.path, `${stored.sha}.wav`);
                if (!n)
                    return null;
                wavPath = n;
            }
            else {
                const rate = wavSampleRate(head);
                if (rate !== null && rate !== VOICE_TARGET_RATE) {
                    const n = await toWav16k(stored.path, `${stored.sha}.16k.wav`);
                    if (!n)
                        return null;
                    wavPath = n;
                }
            }
        }
        catch (e) {
            return fail(`读取语音文件：${errMsg(e)}`);
        }
        return wavPath;
    }
    // 归一结果按 sha 缓存（成功与失败都记）：同一段语音在一个进程内只真正归一一次——
    // 转写先跑、旁路随后取用；失败也不重试（工具坏着就是坏着，别让每条语音都白撞一次子进程；
    // 工具修好通常伴随重启，缓存随进程消亡）。fail 只在真正计算的那一次被调用（计数不重复）。
    normCache = new Map();
    async normalizeOnce(stored, fail) {
        if (this.normCache.has(stored.sha))
            return this.normCache.get(stored.sha) ?? null;
        const r = await this.normalizeTo16k(stored, fail);
        this.normCache.set(stored.sha, r);
        return r;
    }
    // 静默版归一（声音事件标注 / 声纹旁路专用）：与转写同一套前处理，但失败不计数、不写日志、返回 null。
    async wav16k(stored) {
        try {
            return await this.normalizeOnce(stored, () => null);
        }
        catch {
            return null;
        }
    }
    // 旁路失败留痕（2026-11-06 教训：旧版把失败全吞成 null，听觉二期在真机上死了
    // 一整天都没人看得见）：最近一次失败记进计数器（status().voice.lastSidecarError，
    // 落盘跨重启可见），同一错误只在变化时打一条 warn；成功后清掉本旁路的旧痕。
    // 降级契约不变：调用方拿到的仍是 null，聊天主流程零感知。
    noteSidecar(sidecar, error) {
        if (error) {
            const prev = this.counters.lastSidecarError;
            const rec = { at: nowIso(), sidecar, error: error.slice(0, 300) };
            this.counters.lastSidecarError = rec;
            this.saveStats();
            if (!prev || prev.sidecar !== sidecar || prev.error !== rec.error) {
                this.log('warn', `QQ 听觉二期旁路失败（${sidecar === 'tag' ? '声音标注' : '声纹'}，已降级不影响聊天）：${rec.error}`);
            }
        }
        else if (this.counters.lastSidecarError && this.counters.lastSidecarError.sidecar === sidecar) {
            this.counters.lastSidecarError = null;
            this.saveStats();
        }
    }
    sidecarErr(e) {
        const se = String(e?.stderr || '').trim();
        return se ? `${errMsg(e)} | stderr: ${se.slice(-200)}` : errMsg(e);
    }
    // 声音事件标注旁路（tag-cli.cjs：stdout 一行 JSON {"events":[{name,prob}…]}）。
    // 脚本缺失/超时/非零退出/坏 JSON → null（调用方按「没标注」处理，行为与从前一致），
    // 但失败原因记进 lastSidecarError（见 noteSidecar），不再无声无息。
    async tagEvents(wavPath) {
        if (!this.tagScript || !existsSync(this.tagScript)) {
            this.noteSidecar('tag', `标注脚本不存在（${this.tagScript || '未配置'}）`);
            return null;
        }
        try {
            const r = await this.execFn(this.nodeBin, [this.tagScript, '-f', wavPath], { timeout: VOICE_TAG_TIMEOUT_MS });
            const parsed = JSON.parse(String(r.stdout || '').trim());
            if (!parsed || !Array.isArray(parsed.events)) {
                this.noteSidecar('tag', '标注脚本输出不是预期的 events JSON');
                return null;
            }
            const out = [];
            for (const e of parsed.events) {
                const name = String(e?.name || '');
                const prob = Number(e?.prob);
                if (name && Number.isFinite(prob))
                    out.push({ name, prob });
            }
            this.noteSidecar('tag', null);
            return out;
        }
        catch (e) {
            this.noteSidecar('tag', this.sidecarErr(e));
            return null;
        }
    }
    // 声纹向量旁路（speaker-cli.cjs：stdout 一行 JSON {"embedding":[192 个浮点]}）。
    // 维度不对/含非数/脚本问题 → null（同 tagEvents：降级不变，失败留痕）。
    // 维度写死 192 = CAM++ 的输出维度，换模型须同步改这里。
    async speakerEmbedding(wavPath) {
        if (!this.speakerScript || !existsSync(this.speakerScript)) {
            this.noteSidecar('speaker', `声纹脚本不存在（${this.speakerScript || '未配置'}）`);
            return null;
        }
        try {
            const r = await this.execFn(this.nodeBin, [this.speakerScript, '-f', wavPath], { timeout: VOICE_SPEAKER_TIMEOUT_MS });
            const parsed = JSON.parse(String(r.stdout || '').trim());
            const emb = parsed?.embedding;
            if (!Array.isArray(emb) || emb.length !== 192) {
                this.noteSidecar('speaker', '声纹脚本输出不是预期的 192 维 embedding');
                return null;
            }
            const out = emb.map((x) => Number(x));
            if (out.some((x) => !Number.isFinite(x))) {
                this.noteSidecar('speaker', '声纹向量含非数值');
                return null;
            }
            this.noteSidecar('speaker', null);
            return out;
        }
        catch (e) {
            this.noteSidecar('speaker', this.sidecarErr(e));
            return null;
        }
    }
    noteTagged() { this.counters.tagged++; this.saveStats(); }
    noteEventOnly() { this.counters.eventOnly++; this.saveStats(); }
    stats() { return { ...this.counters }; }
}
export class QqVoiceprintStore {
    dir;
    profileCache = null;
    loaded = false;
    lastCosValue = null;
    constructor(dataDir) {
        this.dir = join(dataDir, 'voiceprint');
        // lastCos 从台账尾部恢复（文件只增不改，读最后一行即可）；读不到就 null（还没记过）
        try {
            const lf = join(this.dir, 'log.jsonl');
            if (existsSync(lf)) {
                const lines = readFileSync(lf, 'utf8').split('\n').filter((l) => l.trim());
                for (let i = lines.length - 1; i >= 0; i--) {
                    try {
                        const j = JSON.parse(lines[i]);
                        if (typeof j?.cos === 'number' && Number.isFinite(j.cos)) {
                            this.lastCosValue = j.cos;
                            break;
                        }
                    }
                    catch { /* 坏行往前找 */ }
                }
            }
        }
        catch { /* 台账读不到不拦 */ }
    }
    profile() {
        if (!this.loaded) {
            this.loaded = true;
            try {
                const f = join(this.dir, 'owner.json');
                if (existsSync(f)) {
                    const raw = JSON.parse(readFileSync(f, 'utf8'));
                    if (raw && Array.isArray(raw.mean) && raw.mean.length && raw.mean.every((x) => Number.isFinite(Number(x)))) {
                        this.profileCache = { mean: raw.mean.map((x) => Number(x)), count: Math.max(0, Math.floor(Number(raw.count) || 0)), updatedAt: String(raw.updatedAt || '') };
                    }
                }
            }
            catch {
                this.profileCache = null;
            }
        }
        return this.profileCache;
    }
    // 运行均值更新：新均值 = (旧均值 × n + 新向量) / (n + 1)；维度与画像不一（换了模型）→ 以新向量重置画像
    enroll(emb) {
        const cur = this.profile();
        let next;
        if (!cur || cur.mean.length !== emb.length || cur.count === 0) {
            next = { mean: emb.slice(), count: 1, updatedAt: nowIso() };
        }
        else {
            const n = cur.count;
            next = { mean: cur.mean.map((m, i) => (m * n + emb[i]) / (n + 1)), count: n + 1, updatedAt: nowIso() };
        }
        this.profileCache = next;
        this.loaded = true;
        try {
            mkdirSync(this.dir, { recursive: true });
            writeFileSync(join(this.dir, 'owner.json'), JSON.stringify(next, null, 2) + '\n');
        }
        catch { /* 画像落盘失败不拦（内存里已更新） */ }
        return next;
    }
    logResult(cos, durSec) {
        this.lastCosValue = cos;
        try {
            mkdirSync(this.dir, { recursive: true });
            appendFileSync(join(this.dir, 'log.jsonl'), JSON.stringify({ ts: nowIso(), cos: Math.round(cos * 10000) / 10000, dur: Math.round(durSec * 10) / 10 }) + '\n');
        }
        catch { /* 台账落盘失败不拦 */ }
    }
    stats() {
        return { enrolled: this.profile()?.count || 0, lastCos: this.lastCosValue };
    }
}
// ================= QQ 人格覆盖层（身份/语气 only；core 人格编译为权威，冲突以 core 为准） =================
export function loadPersonaSeed(configPath) {
    const cands = [];
    if (configPath)
        cands.push(configPath);
    try {
        cands.push(fileURLToPath(new URL('../persona/qq-persona.seed.json', import.meta.url)));
    }
    catch { /* 忽略 */ }
    try {
        cands.push(fileURLToPath(new URL('./persona/qq-persona.seed.json', import.meta.url)));
    }
    catch { /* 忽略 */ }
    for (const p of cands) {
        try {
            if (p && existsSync(p))
                return JSON.parse(readFileSync(p, 'utf8'));
        }
        catch { /* 试下一个 */ }
    }
    return null;
}
export function compilePersonaOverlay(seed, facet) {
    if (!seed || typeof seed !== 'object')
        return '';
    const idn = seed.identity || {};
    const st = seed.style || {};
    const lines = [
        '',
        `你在 QQ 上的公开身份：${idn.name || '大肥鱼'}。${idn.displayIntro || ''}`,
        Array.isArray(idn.nicknames) && idn.nicknames.length ? `小名：${idn.nicknames.join('、')}（其中「鱼」是最亲近的叫法，主要是爸爸这么叫你）` : '',
        idn.agePresentation ? `外在设定：${idn.agePresentation}；与主人的关系：${idn.relationToOwner || ''}` : '',
        st.summary ? `风格总纲：${st.summary}` : '',
        ...(st.rules || []).map((r) => `- ${r}`),
        Array.isArray(st.catchphrases) && st.catchphrases.length ? `口头禅（低频点缀，别滥用）：${st.catchphrases.join('、')}` : '',
        st.emojiHabit ? `表情习惯：${st.emojiHabit}` : '',
        seed.facets?.[facet] ? `对当前这位对话对象，你是这一面：${seed.facets[facet]}` : '',
        ...(seed.neverDo || []).map((r) => `铁律：${r}`),
        '说明：记忆、心情、人格演化以忆枢 core 为唯一权威；本层只管 QQ 上的身份与语气，与 core 编译的人格冲突时以 core 为准。',
    ];
    return lines.filter(Boolean).join('\n');
}
// ================= 宿主会话适配（回复机制） =================
// 机制（对照 Aurabot 源码与宿主文档核实，机制借鉴、代码自写）：
//   · 服务经 ctx.get(name) / ctx 属性取：sessionController、workspaceRegistry、agents、sessions。
//   · 一个聊天 = 一个 DSH 会话：workspaceRegistry 里找/建 QQ 工作区 → sessionController.create → rename。
//   · 注入：agent.followup({ id, role:'user', content:[文本块], source:{ kind:'yishu-qq', speaker } }) —— 唤醒并跑一轮。
//   · 收回复：订阅 session/event，按会话 id 路由；assistant/message 取最后一块纯文本（含工具调用块的整条不算回复），
//     本模块发起的轮次 turn/end（turn 对得上）即交付——reason 实测多为 'briefing-refresh'（宿主轮后刷新简报），
//     不只 'completed'；仅错误/中止类 reason 丢弃。详见 onEvent 内注释。
//   · 人格/简报上下文：agent.ctx.systemPrompt.context 挂每-agent 动态上下文；挂不上则把上下文折叠进首轮正文。
// 任一步不可用 → sendTurn 返回 undefined，器官层转走收件箱回退（qq-inbox/ + qq_chats/qq_reply 工具），不伪造。
// 宿主图片块的文档形状（DeepSeek Harness 官方文档 LLM Streaming 参考 / llm 包 ContentBlockMap 实查）：
//   ImageBlock = { type: 'image', attachment: ImageAttachmentRef }
//   ImageAttachmentRef 至少含 attachmentId（'sha256:<hex>' 内容寻址）与 mediaType；
//   provider 适配层在请求时把引用解析成内联 base64 data URL（png/jpeg/webp/gif，存储单图上限 20MB）。
// 引用只能由宿主附件服务铸造：ctx.get('attachments') 的 saveImage（生态插件 dsh-show-image 在用，
// 入参签名未公开 → 逐签名尝试）或 admitPromptContent（官方文档的提示内容准入入口）。
// 宿主契约明确：durable 会话事件不接受浏览器路径、provider URL、本地路径与 base64——插件绝不
// 把本地文件路径或 base64 直接塞进 followup 内容；两条准入路都不可用 → 本轮降级纯文本，不伪造引用。
export function normalizeAttachmentRef(r, mediaType) {
    if (typeof r === 'string' && r)
        return { attachmentId: r, mediaType };
    if (r && typeof r === 'object') {
        if (typeof r.attachmentId === 'string' && r.attachmentId)
            return { ...r, mediaType: String(r.mediaType || mediaType) };
        if (typeof r.id === 'string' && r.id)
            return { ...r, attachmentId: r.id, mediaType: String(r.mediaType || mediaType) };
    }
    return null;
}
export class HostSessionAdapter {
    ctx;
    log;
    opts;
    sessions = new Map();
    pending = new Map();
    constructor(ctx, log, opts) {
        this.ctx = ctx;
        this.log = log;
        this.opts = opts;
        try {
            if (ctx && typeof ctx.on === 'function')
                ctx.on('session/event', (s, e) => this.onEvent(s, e));
        }
        catch { /* 订阅失败则 sendTurn 永远超时/不可用，走回退 */ }
    }
    safeGet(name) {
        try {
            if (this.ctx && typeof this.ctx.get === 'function')
                return this.ctx.get(name);
        }
        catch { /* 落到属性 */ }
        try {
            return this.ctx?.[name];
        }
        catch {
            return undefined;
        }
    }
    controller() { return this.safeGet('sessionController'); }
    available() { const sc = this.controller(); return !!(sc && typeof sc.create === 'function'); }
    // 图片准入：把字节交给宿主附件服务换成引用，再组 {type:'image', attachment} 块。
    // 全程特性检测 + 逐签名尝试；任一图准入失败 → 整轮降级纯文本（返回 null），绝不伪造引用。
    async admitImages(images) {
        if (!images.length)
            return [];
        const svc = this.safeGet('attachments');
        if (!svc) {
            this.log('warn', 'QQ 识图：宿主无 attachments 附件服务，图片仅入库，本轮不进会话（她看不到图）');
            return null;
        }
        if (typeof svc.saveImage === 'function') {
            const blocks = [];
            let ok = true;
            for (const im of images) {
                const ref = await this.trySaveImage(svc, im);
                if (!ref) {
                    ok = false;
                    break;
                }
                blocks.push({ type: 'image', attachment: ref });
            }
            if (ok && blocks.length === images.length)
                return blocks;
        }
        if (typeof svc.admitPromptContent === 'function') {
            try {
                const items = images.map((im) => ({ type: 'image', data: Buffer.from(im.data).toString('base64'), mediaType: im.mediaType }));
                const out = await svc.admitPromptContent(items);
                const arr = Array.isArray(out) ? out : (out && Array.isArray(out.content) ? out.content : null);
                if (arr) {
                    const imgs = arr.filter((b) => b && b.type === 'image');
                    if (imgs.length === images.length)
                        return imgs;
                }
            }
            catch { /* 继续降级 */ }
        }
        this.log('warn', 'QQ 识图：图片准入失败（saveImage / admitPromptContent 均不可用），本轮降级纯文本');
        return null;
    }
    async trySaveImage(svc, im) {
        const b64 = Buffer.from(im.data).toString('base64');
        const attempts = [
            () => svc.saveImage(im.data, im.mediaType),
            () => svc.saveImage(im.data),
            () => svc.saveImage({ data: b64, mediaType: im.mediaType }),
            () => svc.saveImage({ bytes: im.data, mediaType: im.mediaType }),
            () => svc.saveImage(b64, im.mediaType),
        ];
        for (const fn of attempts) {
            try {
                const ref = normalizeAttachmentRef(await fn(), im.mediaType);
                if (ref)
                    return ref;
            }
            catch { /* 下一种签名 */ }
        }
        return null;
    }
    onEvent(session, event) {
        try {
            const ev = event && typeof event.type === 'string' ? event : session;
            const sess = ev === event ? session : undefined;
            if (!ev || typeof ev.type !== 'string' || !this.pending.size)
                return;
            const sid = String(sess?.header?.id || sess?.id || '');
            if (!sid)
                return;
            const bare = sid.replace(/^session-/, '');
            let key = '';
            let p;
            for (const k of [sid, bare, `session-${bare}`]) {
                if (k && this.pending.has(k)) {
                    key = k;
                    p = this.pending.get(k);
                    break;
                }
            }
            if (!p)
                return;
            if (ev.type === 'assistant/message') {
                const d = ev.data || {};
                if (d.interrupted)
                    return;
                // 真机契约（2026-11-06 活测 event-probe 实测）：assistant/message 的 data 是
                // {turn, step, message, stream, usage}，内容块在 data.message.content；
                // data.content 是 user/message 的形状——早期版本读错位置，p.text 恒为 null、回复全丢。
                const msg = d.message && typeof d.message === 'object' ? d.message : d;
                if (msg.interrupted)
                    return;
                const blocks = Array.isArray(msg.content) ? msg.content : (Array.isArray(d.content) ? d.content : []);
                if (blocks.some((b) => b && (b.type === 'tool-call' || b.type === 'tool_use'))) {
                    p.text = null;
                    return;
                }
                const t = blocks.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n').trim();
                if (t) {
                    p.text = t;
                    if (d.turn != null)
                        p.turn = d.turn;
                }
            }
            else if (ev.type === 'turn/end') {
                const d = ev.data || {};
                if (p.turn != null && d.turn != null && String(p.turn) !== String(d.turn))
                    return;
                this.pending.delete(key);
                try {
                    clearTimeout(p.timer);
                }
                catch { /* 忽略 */ }
                // 交付条件：本模块发起的轮次一结束就交付已捕获的回复文本，不看来路 reason。
                // 实测（2026-11-06 活测 event-probe.log）：宿主在本轮跑完后要刷新简报，turn/end 的
                // reason 是 'briefing-refresh'（字符串或 {kind} 对象两形都有），回复文本其实已生成；
                // 旧逻辑只认 reason.kind==='completed'，把这类轮次的回复全静默丢了。
                // 只有 reason 明确属错误/中止类才丢弃；completed / briefing-refresh / 无 reason 一律交付
                // （无捕获文本时 p.text 为 null，resolve(null) 与旧行为一致）。
                const rk = typeof d?.reason === 'string' ? d.reason : d?.reason?.kind;
                const failed = typeof rk === 'string' && /error|fail|cancel|abort|interrupt/i.test(rk);
                p.resolve(failed ? null : p.text);
            }
        }
        catch { /* 事件处理绝不反噬 */ }
    }
    async resolveAgent(sc, sid) {
        try {
            const ag = this.safeGet('agents');
            const a = (typeof ag?.get === 'function') && (ag.get(sid) || ag.get(`session-${sid.replace(/^session-/, '')}`));
            if (a)
                return a;
        }
        catch { /* 试 resolveAgent */ }
        try {
            if (typeof sc.resolveAgent === 'function') {
                const r = await sc.resolveAgent(sid);
                if (r?.agent)
                    return r.agent;
                if (r && !r.error && (typeof r.followup === 'function' || r.ctx))
                    return r;
            }
        }
        catch { /* 不可用 */ }
        return null;
    }
    async ensureSession(chatKey, title, contextText) {
        const hit = this.sessions.get(chatKey);
        if (hit)
            return hit;
        const sc = this.controller();
        if (!sc || typeof sc.create !== 'function')
            return null;
        let sessionId = String(this.opts.savedSessions()[chatKey] || '');
        let agent = sessionId ? await this.resolveAgent(sc, sessionId) : null;
        if (!agent) {
            // 建会话前先确保工作区目录真实存在：宿主对工作区路径做 realpath，目录不存在会
            // ENOENT 致命崩溃（2026-11-06 活测首条消息实锤）。器官启动时已建一次，这里再兜底。
            try {
                mkdirSync(this.opts.workspaceDir, { recursive: true });
            }
            catch { /* 忽略 */ }
            let workspaceId;
            try {
                const reg = this.safeGet('workspaceRegistry');
                if (reg && typeof reg.list === 'function') {
                    const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
                    const list = reg.list() || [];
                    let ws = list.find((w) => norm(w?.path || w?.dir || w?.root) === norm(this.opts.workspaceDir));
                    if (!ws && typeof reg.create === 'function')
                        ws = reg.create(this.opts.workspaceDir, '忆枢 · QQ');
                    workspaceId = ws?.id;
                }
            }
            catch (e) {
                this.log('warn', `QQ 会话工作区解析失败：${errMsg(e)}`);
            }
            const created = await sc.create({ ...(workspaceId ? { workspaceId } : {}), ...(this.opts.agentPreset ? { agentPreset: this.opts.agentPreset } : {}) });
            sessionId = String(created?.sessionId || created?.id || '');
            if (!sessionId)
                return null;
            try {
                if (typeof sc.rename === 'function')
                    await sc.rename({ sessionId, title });
            }
            catch { /* 改名失败不拦 */ }
            this.opts.onSession(chatKey, sessionId);
            agent = await this.resolveAgent(sc, sessionId);
            if (!agent)
                return null;
        }
        const entry = { sessionId, agent, contextDone: false };
        this.sessions.set(chatKey, entry);
        try {
            const sp = agent?.ctx?.systemPrompt;
            if (sp && typeof sp.context === 'function') {
                sp.context({ name: 'yishu-qq-context', order: 40, text: () => contextText });
                entry.contextDone = true;
            }
        }
        catch (e) {
            this.log('warn', `QQ 会话上下文注册失败（将折叠进首轮正文）：${errMsg(e)}`);
        }
        return entry;
    }
    // 返回 undefined = 宿主会话不可用（器官转收件箱）；null = 轮次结束但无文本/超时；string = 回复正文
    // images（可选）：本轮随消息附带的图片字节（识图）。先经附件服务准入成文档形状的图片块再随
    // followup 发出；followup 若因图片块抛错，立刻以纯文本重试一次——回复通道永远优先于看图。
    async sendTurn(chatKey, title, text, contextText, speaker, images) {
        let entry = null;
        try {
            entry = await this.ensureSession(chatKey, title, contextText);
        }
        catch (e) {
            this.log('warn', `QQ 建会话失败：${errMsg(e)}`);
            return undefined;
        }
        if (!entry || typeof entry.agent?.followup !== 'function')
            return undefined;
        const { sessionId, agent } = entry;
        const body = entry.contextDone ? text : `${contextText}\n\n———\n${text}`;
        entry.contextDone = true; // 折叠只做一次；注册成功时本就为 true
        const textContent = [{ type: 'text', text: body }];
        let content = textContent;
        if (images && images.length) {
            const blocks = await this.admitImages(images);
            if (blocks && blocks.length)
                content = [...textContent, ...blocks];
        }
        const hasImages = content.length > textContent.length;
        const result = new Promise((resolve) => {
            const timer = setTimeout(() => {
                if (this.pending.delete(sessionId)) {
                    this.log('warn', `QQ 会话回复超时（${chatKey}）`);
                    resolve(null);
                }
            }, this.opts.replyTimeoutMs);
            try {
                timer?.unref?.();
            }
            catch { /* 忽略 */ }
            this.pending.set(sessionId, { resolve, text: null, turn: undefined, timer });
        });
        try {
            await agent.followup({ id: randomUUID(), role: 'user', content, source: { kind: 'yishu-qq', speaker } });
        }
        catch (e) {
            if (hasImages) {
                // 带图 followup 被宿主拒（块形状/准入差异）：纯文本重试一次，不丢回复通道
                this.log('warn', `QQ 带图 followup 失败，纯文本重试：${errMsg(e)}`);
                try {
                    await agent.followup({ id: randomUUID(), role: 'user', content: textContent, source: { kind: 'yishu-qq', speaker } });
                }
                catch (e2) {
                    const p = this.pending.get(sessionId);
                    if (p) {
                        try {
                            clearTimeout(p.timer);
                        }
                        catch { /* 忽略 */ }
                        this.pending.delete(sessionId);
                        p.resolve(null);
                    }
                    this.log('warn', `QQ followup 调用失败：${errMsg(e2)}`);
                    return undefined;
                }
            }
            else {
                const p = this.pending.get(sessionId);
                if (p) {
                    try {
                        clearTimeout(p.timer);
                    }
                    catch { /* 忽略 */ }
                    this.pending.delete(sessionId);
                    p.resolve(null);
                }
                this.log('warn', `QQ followup 调用失败：${errMsg(e)}`);
                return undefined;
            }
        }
        try {
            const sessionsSvc = this.safeGet('sessions');
            if (sessionsSvc && typeof sessionsSvc.flush === 'function' && agent.session)
                sessionsSvc.flush(agent.session);
        }
        catch { /* flush 失败不拦 */ }
        return result;
    }
}
const emptyState = () => ({
    sessions: {},
    proactive: { day: '', count: 0, lastByUin: {}, unanswered: {}, lastTick: null },
    qzone: { day: '', count: 0, lastAt: null, lastTid: null, lastAttemptAt: null, lastDraft: null, lastError: null, lastTick: null },
    stickers: { sent: 0, lastByChat: {}, lastSentAt: {} },
    lastTurnAt: {},
    firedPros: {},
    life: { day: '', count: 0, lastAt: null, lastFoldAt: null, lastTick: null },
    lifeWakeEvents: [],
    sleepShifts: {},
    sleepDefer: null,
    prospectiveCache: { day: '', items: [] },
    needs: null,
    needsMeta: { moodDay: '', moodGain: 0, lastWakeAt: null, wasSleeping: false },
    meals: { day: '', list: [] },
    drive: { day: '', studyCount: 0, restUntil: null, lastTick: null },
    needsDay: null,
    selfNarrative: { lastDay: '', lastAt: null, lastText: null, lastError: null },
    chatTurns: { day: '', count: 0 },
    skills: { trialDay: '', likedDay: '', likedCount: 0, lastTick: null, byId: {} },
});
export class QqOrgan {
    whitelist;
    params;
    core;
    dataDir;
    log;
    config;
    transport;
    host;
    media;
    stickersLib; // 表情包标签库（tags.json 派生数据；图意经 media.captionFor 挂载）
    voice;
    voiceprint;
    topics; // 待聊话题库（自由学习的唯一插件侧产物，不是记忆）
    execFn; // 子进程缝（语音转写与动图抽帧共用；自测注入桩）
    ffmpegBin; // ffmpeg 路径（与语音管线同一解析：config.ffmpegBin 或 <根>/tools/ffmpeg/ffmpeg.exe）
    seed;
    state;
    dryRun;
    proactiveDryRun;
    buffers = new Map();
    chains = new Map();
    recentIngested = [];
    botInfo = { uin: '', nickname: '' };
    timers = [];
    intentProvider;
    nowFn;
    sleepFn; // 条间停顿缝（分条发送节奏；自测注入假睡眠）
    rngFn; // 随机缝（发说说兴致骰；自测注入桩，自测外走 Math.random）
    skillTrialId = null; // 技能试用进行中的候选 id（瞬时量不落盘；status 标签「试用中」靠它）
    settleMs;
    maxWaitMs;
    constructor(deps) {
        this.core = deps.core;
        this.dataDir = deps.dataDir;
        this.log = deps.log;
        this.config = deps.config || {};
        this.intentProvider = deps.intentProvider;
        this.nowFn = deps.nowFn || (() => new Date());
        this.sleepFn = deps.sleepFn || ((ms) => new Promise((resolve) => { const t = setTimeout(resolve, ms); try {
            t?.unref?.();
        }
        catch { /* 忽略 */ } }));
        this.rngFn = deps.rngFn || (() => Math.random());
        this.settleMs = typeof this.config.settleMs === 'number' ? this.config.settleMs : 2500;
        this.maxWaitMs = typeof this.config.maxWaitMs === 'number' ? this.config.maxWaitMs : 8000;
        try {
            mkdirSync(this.dataDir, { recursive: true });
        }
        catch { /* 忽略 */ }
        this.state = emptyState();
        try {
            const f = join(this.dataDir, 'qq-state.json');
            if (existsSync(f)) {
                const raw = JSON.parse(readFileSync(f, 'utf8'));
                if (raw && typeof raw === 'object') {
                    this.state = { ...emptyState(), ...raw, proactive: { ...emptyState().proactive, ...(raw.proactive || {}) }, qzone: { ...emptyState().qzone, ...(raw.qzone || {}) }, stickers: { ...emptyState().stickers, ...(raw.stickers || {}) }, life: { ...emptyState().life, ...(raw.life || {}) } };
                    // 早起事件读盘消毒：只留结构完整的（at/label/createdAt 三个字符串齐全），坏条目静默丢
                    this.state.lifeWakeEvents = (Array.isArray(raw.lifeWakeEvents) ? raw.lifeWakeEvents : [])
                        .filter((e) => e && typeof e.at === 'string' && typeof e.label === 'string' && typeof e.createdAt === 'string')
                        .map((e) => ({ at: e.at, label: e.label, createdAt: e.createdAt, knockedAt: typeof e.knockedAt === 'string' ? e.knockedAt : null }));
                    // 加权作息三账读盘消毒：形状不对一律按空账起步（shifts/defer 都是派生账，
                    // 丢了下一拍重算即可，绝不因旧文件坏条目把器官启动卡死）。
                    const shiftsIn = (raw.sleepShifts && typeof raw.sleepShifts === 'object' && !Array.isArray(raw.sleepShifts)) ? raw.sleepShifts : {};
                    this.state.sleepShifts = {};
                    for (const [k, v] of Object.entries(shiftsIn)) {
                        if (v && Number.isFinite(v.startMin) && Number.isFinite(v.endMin) && Array.isArray(v.factors) && typeof v.fingerprint === 'string') {
                            this.state.sleepShifts[k] = { dayKey: typeof v.dayKey === 'string' ? v.dayKey : k, startMin: v.startMin, endMin: v.endMin, factors: v.factors, computedAt: typeof v.computedAt === 'string' ? v.computedAt : '', fingerprint: v.fingerprint };
                        }
                    }
                    this.state.sleepDefer = (raw.sleepDefer && typeof raw.sleepDefer.dayKey === 'string' && Number.isFinite(raw.sleepDefer.minutes))
                        ? { dayKey: raw.sleepDefer.dayKey, minutes: Math.min(SLEEP_DEFER_CAP_MIN, Math.max(0, Math.round(raw.sleepDefer.minutes))) } : null;
                    const pcIn = (raw.prospectiveCache && typeof raw.prospectiveCache === 'object') ? raw.prospectiveCache : {};
                    this.state.prospectiveCache = {
                        day: typeof pcIn.day === 'string' ? pcIn.day : '',
                        items: (Array.isArray(pcIn.items) ? pcIn.items : []).filter((i) => i && typeof i.atISO === 'string' && typeof i.content === 'string'),
                    };
                    // 内在生活四账读盘消毒：形状不对按空账/未播种起步（都是可重建的状态账，
                    // 坏了就重播种子，绝不因旧文件坏条目卡死启动）。
                    const ndIn = (raw.needs && typeof raw.needs === 'object') ? raw.needs : null;
                    const ndNums = ['energy', 'sleepiness', 'hunger', 'boredom', 'social', 'mood'];
                    this.state.needs = (ndIn && typeof ndIn.updatedAt === 'string' && ndNums.every((k) => Number.isFinite(ndIn[k])))
                        ? { energy: ndIn.energy, sleepiness: ndIn.sleepiness, hunger: ndIn.hunger, boredom: ndIn.boredom, social: ndIn.social, mood: ndIn.mood, updatedAt: ndIn.updatedAt }
                        : null;
                    const nmIn = (raw.needsMeta && typeof raw.needsMeta === 'object') ? raw.needsMeta : {};
                    this.state.needsMeta = {
                        moodDay: typeof nmIn.moodDay === 'string' ? nmIn.moodDay : '',
                        moodGain: Number.isFinite(nmIn.moodGain) ? nmIn.moodGain : 0,
                        lastWakeAt: typeof nmIn.lastWakeAt === 'string' ? nmIn.lastWakeAt : null,
                        wasSleeping: !!nmIn.wasSleeping,
                    };
                    const mlIn = (raw.meals && typeof raw.meals === 'object') ? raw.meals : {};
                    this.state.meals = {
                        day: typeof mlIn.day === 'string' ? mlIn.day : '',
                        list: (Array.isArray(mlIn.list) ? mlIn.list : []).filter((m) => m && typeof m.at === 'string' && typeof m.slot === 'string' && typeof m.note === 'string'),
                    };
                    const drIn = (raw.drive && typeof raw.drive === 'object') ? raw.drive : {};
                    this.state.drive = {
                        day: typeof drIn.day === 'string' ? drIn.day : '',
                        studyCount: Number.isFinite(drIn.studyCount) ? drIn.studyCount : 0,
                        restUntil: typeof drIn.restUntil === 'string' ? drIn.restUntil : null,
                        lastTick: (drIn.lastTick && typeof drIn.lastTick.at === 'string') ? drIn.lastTick : null,
                    };
                    // 自我感觉三账读盘消毒：轨迹桶逐个验数值，坏桶丢弃；自述账/轮数计数形状不对按空账起步。
                    const ndayIn = (raw.needsDay && typeof raw.needsDay === 'object' && typeof raw.needsDay.date === 'string' && raw.needsDay.hours && typeof raw.needsDay.hours === 'object') ? raw.needsDay : null;
                    if (ndayIn) {
                        const hours = {};
                        for (const [hk, hv] of Object.entries(ndayIn.hours)) {
                            if (hv && ['energy', 'sleepiness', 'hunger', 'boredom', 'social', 'mood', 'n'].every((k) => Number.isFinite(hv[k]))) {
                                hours[hk] = { energy: hv.energy, sleepiness: hv.sleepiness, hunger: hv.hunger, boredom: hv.boredom, social: hv.social, mood: hv.mood, n: hv.n };
                            }
                        }
                        this.state.needsDay = { date: ndayIn.date, hours };
                    }
                    else
                        this.state.needsDay = null;
                    const snIn = (raw.selfNarrative && typeof raw.selfNarrative === 'object') ? raw.selfNarrative : {};
                    this.state.selfNarrative = {
                        lastDay: typeof snIn.lastDay === 'string' ? snIn.lastDay : '',
                        lastAt: typeof snIn.lastAt === 'string' ? snIn.lastAt : null,
                        lastText: typeof snIn.lastText === 'string' ? snIn.lastText : null,
                        lastError: typeof snIn.lastError === 'string' ? snIn.lastError : null,
                    };
                    const ctIn = (raw.chatTurns && typeof raw.chatTurns === 'object') ? raw.chatTurns : {};
                    this.state.chatTurns = {
                        day: typeof ctIn.day === 'string' ? ctIn.day : '',
                        count: Number.isFinite(ctIn.count) ? ctIn.count : 0,
                    };
                }
            }
        }
        catch (e) {
            this.log('warn', `QQ 状态读取失败（按新状态起步）：${errMsg(e)}`);
        }
        // 技能习得账对齐（与状态文件在不在无关，恒执行）：逐技能 sanitize（bootstrap 项
        // 强制 learned），清单外的旧 id 不带进来（清单是代码常量，账只跟清单对齐）；
        // 计数形状不对按 0 起。新装首启也由此把引导项登记好。
        {
            const skIn = (this.state.skills && typeof this.state.skills === 'object') ? this.state.skills : {};
            const skByIn = (skIn.byId && typeof skIn.byId === 'object' && !Array.isArray(skIn.byId)) ? skIn.byId : {};
            const skBy = {};
            for (const cand of SKILL_CANDIDATES)
                skBy[cand.id] = sanitizeSkillEntry(skByIn[cand.id], !!cand.bootstrap);
            this.state.skills = {
                trialDay: typeof skIn.trialDay === 'string' ? skIn.trialDay : '',
                likedDay: typeof skIn.likedDay === 'string' ? skIn.likedDay : '',
                likedCount: Number.isFinite(skIn.likedCount) ? Math.max(0, Math.floor(skIn.likedCount)) : 0,
                lastTick: (skIn.lastTick && typeof skIn.lastTick.at === 'string') ? skIn.lastTick : null,
                byId: skBy,
            };
        }
        this.dryRun = typeof this.state.dryRun === 'boolean' ? this.state.dryRun : this.config.dryRun !== false;
        this.proactiveDryRun = typeof this.state.proactiveDryRun === 'boolean' ? this.state.proactiveDryRun : this.config.proactiveDryRun !== false;
        this.whitelist = new WhitelistStore(join(this.dataDir, 'qq-whitelist.json'), join(this.dataDir, 'qq-ignored.json'), this.ownerUin(), this.log);
        this.params = new QqParamsStore(join(this.dataDir, 'qq-params.json'), (key, from, to) => {
            this.log('warn', `QQ 参数越界已钳制：${key} ${JSON.stringify(from)} → ${JSON.stringify(to)}（硬上限在代码层，手改文件同样生效）`);
            try {
                this.core?.audit?.('qq_params_clamped', { key, from, to });
            }
            catch { /* 审计失败不拦 */ }
        });
        this.seed = loadPersonaSeed(this.config.personaSeedPath);
        if (!this.seed)
            this.log('warn', 'QQ 人格种子未找到（persona/qq-persona.seed.json），QQ 回复将只用 core 人格');
        this.topics = new LifeTopicsStore(this.dataDir, this.log);
        this.media = new QqMediaStore(this.dataDir, this.log, deps.fetchImage);
        this.stickersLib = new StickerLibrary(this.dataDir, this.log, (sha) => this.media.captionFor(sha));
        // 语音转写二进制：显式配置优先；缺省按忆枢根目录（dataDir 的上一级）的 tools/ 布局解析——
        // 部署时把 whisper.cpp 与 ffmpeg 的自包含二进制放进 <忆枢根>/tools/ 即可，路径不在面板上暴露。
        const toolPath = (v, ...def) => { const p = String(v || '').trim(); return p || join(this.dataDir, '..', ...def); };
        this.execFn = deps.execFile || defaultExecFile;
        this.ffmpegBin = toolPath(this.config.ffmpegBin, 'tools', 'ffmpeg', 'ffmpeg.exe');
        this.voiceprint = new QqVoiceprintStore(this.dataDir);
        this.voice = new QqVoiceStore(this.dataDir, this.log, {
            execFile: deps.execFile,
            fetchFn: deps.fetchVoice,
            whisperBin: toolPath(this.config.whisperBin, 'tools', 'whisper', 'whisper-cli.exe'),
            whisperModel: toolPath(this.config.whisperModel, 'tools', 'whisper', 'ggml-small.bin'),
            ffmpegBin: this.ffmpegBin,
            silkScript: toolPath(this.config.silkDecodeScript, 'tools', 'silk', 'decode-silk.cjs'),
            nodeBin: this.config.nodeBin,
            tagScript: toolPath(this.config.tagScript, 'tools', 'tagging', 'tag-cli.cjs'),
            speakerScript: toolPath(this.config.speakerScript, 'tools', 'speaker', 'speaker-cli.cjs'),
        });
        // 工作区目录必须在器官启动时就建好：宿主 realpath 一个不存在的目录会直接崩
        // （2026-11-06 活测：首条 QQ 消息触发 ENOENT realpath '…\qq-workspace' 宿主致命退出）。
        const workspaceDir = this.config.workspaceDir || join(this.dataDir, 'qq-workspace');
        try {
            mkdirSync(workspaceDir, { recursive: true });
        }
        catch { /* 忽略 */ }
        this.host = new HostSessionAdapter(deps.ctx, this.log, {
            workspaceDir,
            agentPreset: this.config.agentPreset,
            replyTimeoutMs: typeof this.config.replyTimeoutMs === 'number' ? this.config.replyTimeoutMs : 120000,
            savedSessions: () => this.state.sessions,
            onSession: (chatKey, sessionId) => { this.state.sessions[chatKey] = sessionId; this.saveState(); },
        });
        if (deps.transport)
            this.transport = deps.transport;
        else {
            const disc = discoverSnowluma(this.config.snowlumaConfigDir || 'D:\\SnowLuma\\config');
            this.transport = new SnowlumaTransport(disc, this.log);
        }
        this.botInfo.uin = this.transport.botUin() || '';
    }
    ownerUin() {
        const v = String(this.config.ownerUin || '').trim();
        return v && v !== 'FILL_ME' ? v : '';
    }
    visionMode() { return String(this.config.visionMode || 'session-blocks'); }
    visionOn() { return this.params.params.visionEnabled && this.visionMode() === 'session-blocks'; }
    isDryRun() { return this.dryRun; }
    isProactiveDryRun() { return this.proactiveDryRun; }
    setDryRun(v) { this.dryRun = !!v; this.state.dryRun = this.dryRun; this.saveState(); return { ok: true, dryRun: this.dryRun }; }
    setProactiveDryRun(v) { this.proactiveDryRun = !!v; this.state.proactiveDryRun = this.proactiveDryRun; this.saveState(); return { ok: true, proactiveDryRun: this.proactiveDryRun }; }
    saveState() {
        try {
            writeFileSync(join(this.dataDir, 'qq-state.json'), JSON.stringify(this.state, null, 2) + '\n');
        }
        catch { /* 状态落盘失败不拦主流程 */ }
    }
    start() {
        this.transport.start((ev) => { void this.handleEvent(ev).catch((e) => this.log('warn', `QQ 事件处理异常：${errMsg(e)}`)); });
        const t = setTimeout(() => { void this.refreshBotInfo(); }, 800);
        try {
            t?.unref?.();
        }
        catch { /* 忽略 */ }
        this.timers.push(t);
        this.startProactiveScheduler();
        this.log('info', `QQ 器官已启动（主人 ${this.ownerUin() || '未配置'}；回复试运行 ${this.dryRun ? '开' : '关'}；主动试运行 ${this.proactiveDryRun ? '开' : '关'}；宿主会话 ${this.host.available() ? '可用' : '不可用→收件箱回退'}）`);
    }
    dispose() {
        for (const t of this.timers) {
            try {
                clearTimeout(t);
            }
            catch { /* 忽略 */ }
            try {
                clearInterval(t);
            }
            catch { /* 忽略 */ }
        }
        for (const b of this.buffers.values()) {
            if (b.timer) {
                try {
                    clearTimeout(b.timer);
                }
                catch { /* 忽略 */ }
            }
        }
        try {
            this.transport.dispose();
        }
        catch { /* 忽略 */ }
    }
    async refreshBotInfo() {
        try {
            const d = await this.transport.call('get_login_info');
            if (d && (d.user_id || d.nickname)) {
                this.botInfo = { uin: String(d.user_id || this.botInfo.uin || ''), nickname: String(d.nickname || '') };
            }
        }
        catch { /* 网关没起来时静默，status 里如实显示未连接 */ }
    }
    botNames() {
        // 名字触发从种子读：全名 + 小名。「鱼」太泛（群里随口提到鱼也会命中），不作触发词，只留在人格文本里当亲昵小名。
        const n = String(this.seed?.identity?.name || '大肥鱼');
        const nicks = Array.isArray(this.seed?.identity?.nicknames) ? this.seed.identity.nicknames.map((x) => String(x)) : ['肥鱼'];
        return [...new Set([n, ...nicks])].filter((x) => x && x !== '鱼');
    }
    // ---------- 入口：一条 OneBot 事件 ----------
    async handleEvent(ev) {
        const msg = normalizeMessage(ev, this.transport.botUin() || this.botInfo.uin || null, this.botNames());
        if (!msg || msg.isSelf || !msg.text)
            return;
        // 白名单闸门：先于入库与回复缓冲。名单外只记台账，不进记忆、不回复。
        if (msg.kind === 'private') {
            if (!this.whitelist.isUserAllowed(msg.uin)) {
                this.whitelist.recordIgnored('user', msg.uin, msg.name);
                return;
            }
        }
        else if (!this.whitelist.isGroupAllowed(msg.groupId || '')) {
            this.whitelist.recordIgnored('group', msg.groupId || '', msg.name);
            return;
        }
        const isOwner = !!this.ownerUin() && msg.uin === this.ownerUin();
        // 主人私聊命令是控制面：不入库、不进聊天缓冲，回复走命令通道（不受试运行约束）
        if (msg.kind === 'private' && isOwner && msg.text.startsWith('/')) {
            await this.handleCommand(msg);
            return;
        }
        // 对方回话了 → 连续无回应计数清零（主动社交护栏的复位点）
        if (msg.kind === 'private')
            this.noteReplyFrom(msg.uin);
        // 识图管线（白名单闸门之后才走到这里——名单外图片永不下载）：下载落盘 + 表情收藏；
        // 媒体引用随 ingest 写进情节事件，字节在 doFlush 时经宿主附件准入进会话。
        await this.processMedia(msg);
        // 语音管线（同在闸门之后——名单外语音永不调 get_record）：取回落盘 + whisper 转写，
        // 转写文本就地跟在 [语音] 占位之后（ingest 与会话看到的都是转写后的正文）。
        await this.processVoice(msg);
        this.ingest(msg);
        // 群聊只在被 @ / 被叫名字时才回（mention-only）；私聊恒回
        if (msg.kind === 'group' && (this.config.groupPolicy || 'mention-only') === 'mention-only' && !msg.mentioned)
            return;
        this.bufferMessage(msg);
    }
    noteReplyFrom(uin) {
        if (this.state.proactive.unanswered[uin]) {
            this.state.proactive.unanswered[uin] = 0;
            this.saveState();
        }
    }
    ensurePerson(msg) {
        const pid = `qq_${msg.uin}`;
        try {
            if (this.core.getPerson(pid))
                return;
        }
        catch { /* 落到 upsert */ }
        try {
            const isOwner = !!this.ownerUin() && msg.uin === this.ownerUin();
            this.core.upsertPerson({ person_id: pid, name: msg.name, aliases: [`qq:${msg.uin}`],
                tier: isOwner ? 'important' : 'new', relation: isOwner ? '主人（QQ）' : msg.kind === 'group' ? 'QQ 群友' : 'QQ 好友' });
        }
        catch (e) {
            this.log('warn', `QQ 人物建页失败：${errMsg(e)}`);
        }
    }
    // 识图管线：下载白名单消息里的图片（去重落盘）+ 表情包收藏，结果回填 msg.media。
    // 识图与收藏都关时完全退回旧行为（不下载、只有 [图片] 占位）；单步失败只跳过该图。
    async processMedia(msg) {
        const atts = (msg.attachments || []).filter((a) => !!a && a.kind === 'image' && !!a.url);
        if (!atts.length)
            return;
        const P = this.params.params;
        if (!P.visionEnabled && !P.stickerCollectEnabled)
            return;
        const stored = [];
        for (const att of atts.slice(0, 6)) {
            const s = await this.media.fetchAndStore(att);
            if (!s)
                continue;
            stored.push(s);
            if (P.stickerCollectEnabled)
                this.media.collectSticker(s, { chat: msg.chatKey, fromUin: msg.uin, contextText: msg.text });
        }
        if (stored.length)
            msg.media = stored;
    }
    // 语音管线：取回白名单消息里的语音（与图片同一媒体库落盘）+ whisper 转写。
    // 转写成功 → 正文里对应的 [语音] 占位变为「[语音] <转写文本>」（标记在位、内容可读可检索）；
    // 失败/未部署二进制 → 占位原样保留（旧行为）。开关关时完全不取语音文件。
    // 每段转写后顺手跑听觉二期旁路（voiceEnrich：声音事件标注 + 主人声纹记账），旁路只改
    // 「这段语音在正文里的呈现」，任何失败都静默回转写后的现状。
    async processVoice(msg) {
        const atts = (msg.attachments || []).filter((a) => !!a && a.kind === 'audio' && !!a.file);
        if (!atts.length)
            return;
        if (!this.params.params.voiceTranscribeEnabled)
            return;
        const stored = [];
        for (const att of atts.slice(0, 3)) {
            const s = await this.voice.fetchAndStore(att, this.transport);
            if (!s)
                continue;
            stored.push(s);
            const t = await this.voice.transcribe(s);
            let kept = false;
            if (t) {
                msg.text = msg.text.replace('[语音]', `[语音] ${t}`);
                kept = true;
            }
            const discarded = await this.voiceEnrich(msg, s, t);
            if (discarded)
                kept = false; // 被判成纯声音事件：转写是幻听，正文已换成事件描述
            if (kept)
                msg.voiceTranscribed = true;
        }
        if (stored.length)
            msg.audio = stored;
    }
    // 听觉二期旁路（单段语音）：归一到 16k wav 后——
    //   ① 声音事件标注（voiceEventTagEnabled）：decideVoiceEvent 判事件 → 本段正文换成
    //      「（语音里是<事件>）」并返回 true（转写作废）；判色彩 → 转写后附注记。
    //   ② 声纹记账（voiceprintEnabled 且发送者是主人 且 本段确为说话、转写留存）：对旧画像
    //      （样本 ≥2）算余弦记台账，再把本段向量 enroll 进画像。只记录，绝不改回复。
    // 全程 try/catch 兜底 + 每个子进程缝内部吞失败：旁路异常永远不许冒进聊天主流程。
    async voiceEnrich(msg, s, transcript) {
        const P = this.params.params;
        const wantTag = !!P.voiceEventTagEnabled;
        const isOwner = !!this.ownerUin() && msg.uin === this.ownerUin();
        const wantPrint = !!P.voiceprintEnabled && isOwner;
        if (!wantTag && !wantPrint)
            return false;
        let discarded = false;
        try {
            const wav = await this.voice.wav16k(s);
            if (!wav)
                return false;
            let isSpeech = !!transcript;
            if (wantTag) {
                const events = await this.voice.tagEvents(wav);
                if (events) {
                    this.voice.noteTagged();
                    const d = decideVoiceEvent(events, transcript || '');
                    if (d.kind === 'event' && d.label) {
                        const evText = `（语音里是${d.label}）`;
                        if (transcript)
                            msg.text = msg.text.replace(`[语音] ${transcript}`, () => evText);
                        else
                            msg.text = msg.text.replace('[语音]', () => evText);
                        this.voice.noteEventOnly();
                        discarded = true;
                        isSpeech = false;
                    }
                    else if (d.kind === 'colored' && d.colorNote && transcript) {
                        msg.text = msg.text.replace(`[语音] ${transcript}`, () => `[语音] ${transcript}${d.colorNote}`);
                    }
                }
            }
            if (wantPrint && isSpeech && transcript) {
                const emb = await this.voice.speakerEmbedding(wav);
                if (emb) {
                    const prof = this.voiceprint.profile();
                    if (prof && prof.count >= 2) {
                        let dur = 0;
                        try {
                            dur = Math.max(0, (statSync(wav).size - 44) / (VOICE_TARGET_RATE * 2));
                        }
                        catch { /* 时长算不出记 0 */ }
                        this.voiceprint.logResult(cosineSimilarity(prof.mean, emb), dur);
                    }
                    this.voiceprint.enroll(emb);
                }
            }
        }
        catch (e) {
            this.log('warn', `QQ 听觉二期旁路异常（已忽略）：${errMsg(e)}`);
        }
        return discarded;
    }
    // 媒体文件在 dataDir 下的相对路径（正斜杠形态）：情节事件 payload_text 里的 [media] 引用用它
    mediaRelPath(p) {
        return p.startsWith(this.dataDir) ? p.slice(this.dataDir.length).replace(/^[\\/]+/, '').replace(/\\/g, '/') : p;
    }
    // 入库与 DSH 会话捕获走同一条 core 写入路径：秘密扫描 → 门控 → 人物簿记全部一致（organ='qq'）
    ingest(msg) {
        try {
            this.ensurePerson(msg);
            const summary = msg.kind === 'group' ? `${msg.name}（群 ${msg.groupId}）：${msg.text}` : msg.text;
            // 媒体引用：core 的事件信封是封闭字段集（payload_ref 恒为 null、未知字段不落盘），
            // 引用走 payload_text 随事件落盘（与 summary 一起过秘密扫描；门控只看 summary，不受影响）。
            const mediaRef = [
                ...(msg.media || []).map((s) => `[media] ${this.mediaRelPath(s.path)} sha256:${s.sha} ${s.mediaType}`),
                ...(msg.audio || []).map((s) => `[audio] ${this.mediaRelPath(s.path)} sha256:${s.sha} ${s.ext}`),
            ].join('\n');
            this.core.writeEvent({ summary, organ: 'qq', type: 'perception', actors: [`qq:${msg.uin}`], context: 'qq',
                ...(mediaRef ? { payload_text: mediaRef } : {}) });
            this.recentIngested.unshift({ ts: nowIso(), chat: msg.chatKey, kind: msg.kind, uin: msg.uin, name: msg.name, text: msg.text });
            if (this.recentIngested.length > 40)
                this.recentIngested.length = 40;
        }
        catch (e) {
            this.log('warn', `QQ 入库失败：${errMsg(e)}`);
        }
    }
    // ---------- 片段沉降：一串连发消息合并成一轮 ----------
    bufferMessage(msg) {
        let buf = this.buffers.get(msg.chatKey);
        if (!buf) {
            buf = { chat: { kind: msg.kind, chatKey: msg.chatKey, uin: msg.kind === 'private' ? msg.uin : '', groupId: msg.groupId || '',
                    title: msg.kind === 'group' ? `QQ 群 ${msg.groupId}` : `QQ 私聊 ${msg.name}(${msg.uin})` },
                msgs: [], firstAt: Date.now(), timer: null };
            this.buffers.set(msg.chatKey, buf);
        }
        buf.msgs.push({ uin: msg.uin, name: msg.name, text: msg.text, media: msg.media, voice: !!msg.voiceTranscribed });
        if (buf.timer) {
            try {
                clearTimeout(buf.timer);
            }
            catch { /* 忽略 */ }
            buf.timer = null;
        }
        if (Date.now() - buf.firstAt >= this.maxWaitMs) {
            void this.flushBuffer(msg.chatKey);
            return;
        }
        buf.timer = setTimeout(() => { void this.flushBuffer(msg.chatKey); }, this.settleMs);
        try {
            buf.timer?.unref?.();
        }
        catch { /* 忽略 */ }
    }
    flushBuffer(chatKey) {
        const prev = this.chains.get(chatKey) || Promise.resolve();
        const next = prev.then(() => this.doFlush(chatKey)).catch((e) => this.log('warn', `QQ 轮次处理异常：${errMsg(e)}`));
        this.chains.set(chatKey, next);
        return next;
    }
    facetFor(chat, lastUin) {
        return !!this.ownerUin() && lastUin === this.ownerUin() ? 'owner' : 'friend';
    }
    buildContext(facet) {
        const parts = [];
        try {
            if (typeof this.core.compilePersonaPrompt === 'function') {
                const pp = this.core.compilePersonaPrompt();
                if (typeof pp === 'string' && pp.trim())
                    parts.push(`\n${pp.trim()}`);
            }
        }
        catch { /* 人格拼接口失败不拦回复 */ }
        const overlay = compilePersonaOverlay(this.seed, facet);
        if (overlay)
            parts.push(overlay);
        try {
            const b = this.core.briefing ? this.core.briefing({}) : null;
            if (b) {
                const lines = [];
                for (const p of b.projects || [])
                    lines.push(`项目 ${p.name}：${p.status || '进行中'}`);
                for (const p of (b.people || []).slice(0, 5))
                    lines.push(`人物 ${p.name}：好感度 ${p.affinity}`);
                for (const f of (b.facts || []).slice(0, 5))
                    lines.push(`事实：${f.subject}｜${f.predicate}｜${f.object}`);
                if (lines.length)
                    parts.push(`\n${lines.join('\n')}`);
            }
        }
        catch { /* 简报失败不拦回复 */ }
        const rules = ['你正在 QQ 上聊天。只输出要发送给对方的回复正文，简短自然、口语化，像真人发消息；不要输出解释、标题、系统说明；被认真问起时大方承认是 AI。'];
        const P = this.params.params;
        if (P.timeSenseEnabled)
            rules.push('时间感：每轮消息正文开头括号里标着当前时间（隔太久没聊还会标注间隔）。心里要有数，像真人一样自然地觉出「都这么晚了」「一大早的」「好久没聊了」，语气里带出来就行——不要把时间戳原样念出来当开场白，也不要每句都报时。');
        if (P.needsEnabled)
            rules.push('自身状态：时间头后面可能跟一行你现在的状态（比如「有点饿了」「闲得发慌」）——那是你自己此刻的真实状态（系统按你的作息和你做过的事在记账，不是让你演的）。可以自然地让它影响你的说话和选择：饿了提一嘴吃的、困了带点倦意打个哈欠、无聊就主动找话头、累了话就短一点。但三条规矩：不许报数字、不许每轮都念叨状态、更不许拿状态当借口推掉正经事——约定、求助、钱和安全的事照常认真办。');
        if (P.needsEnabled)
            rules.push('自知：你清楚自己此刻和今天的状态（语境里那行自知提示就是你的账本口径）。被问「你怎么样 / 累不累 / 饿不饿 / 心情好吗」时，先按状态账如实答——账上是什么样就说什么样：累了就说累，饿了就说饿，心情低落也别硬装没事；不许为了讨好对方报喜不报忧，也不许没事呻吟卖惨。状态只是你的底色，不是每句话的主题，更不是推脱正经事的借口。讲感受用人话：不报数字、不说「系统显示 / 状态显示」这类出戏的话。');
        // 技能边界（技能习得环，第 0 章）：她会用什么网关技能以技能账为准。只有真学
        // 会了（试用验证通过）才有资格在话里认领；清单写死在代码里，她不能给自己发明
        // 技能。还没学会任何新技能时本行不注入（语境与旧行为逐字一致）。
        if (P.skillsEnabled) {
            const learnedSkills = SKILL_CANDIDATES.filter((c) => !c.bootstrap && this.state.skills.byId[c.id]?.status === 'learned').map((c) => c.title);
            if (learnedSkills.length)
                rules.push(`技能边界：你已经学会的网关技能只有这些：${learnedSkills.join('、')}——只有这些是你真会用的。没学会的动作不要假装会用、不要满口答应去做；技能清单是写死在代码里的，你不能给自己发明新技能、新类别，想要新能力只能等主人那边给你更新。`);
        }
        // 说话节奏（像人包二·脑子层）：短句 texting；换行即分条，与发送口的拆分对齐——
        // 她写下的换行就是气泡边界，所以节奏教法必须和器官层拆分同生共死（分条关时不提气泡）。
        rules.push('说话节奏：像真人发 QQ 一样，多数回复就一到三句短话，别写小作文、别一大段到底；想说好几层意思时用换行分开，一层意思一行，别把几句话挤成一坨。');
        if (P.replyChunkingEnabled)
            rules.push('分条：系统会按你的换行把回复拆成几条消息连着发——换行就是另起一条，所以把换行当成你的停顿和分条来用；一句话没说完别乱换行，长句中间也别硬断。');
        // 约定落账（像人包一）：带时间的托付不能只靠脑子记——必须落成 core 的预期记忆，
        // 到点由主动调度按「约定：」标记认出并豁免安静时段来敲门；只口头答应 = 必然放鸽子。
        rules.push('【约定必须落账】对方让你在某个时间做某事（叫我 / 叫醒我 / 提醒我 / 到点喊我，并给了具体时间）时，必须在回复前先用 memory_drive 工具登记一条预期记忆：action=add_prospective，content 以「约定：」开头写清到点要做的事（例：「约定：早上七点叫醒爸爸起床」），trigger 填 {type:"time", spec:{at:"<那个时间点的 ISO 时间，按本轮标注的当前时间推算>"}，person_id 填提出约定的人的人物页 id（就是对方的 qq_<QQ号>，本轮消息头里有）。登记成功后再用你的话自然确认一句（例：「行，明早七点我叫你，睡你的去吧」）；登记没成功就如实说没记上，绝不假装记下了。');
        // 追问（像人包二·脑子层）：只答不问是问答机，有来有回才是聊天。追问是她的一轮内
        // 主动性，频率与禁区都写死在规矩里——「常常问」但不审讯、正经事不打岔、已知的别装不知道。
        rules.push('有来有回：对方跟你分享他的事（打算做什么、遇到了什么、心情怎么样）时，别只顾着回应——常常在最后顺嘴追问一句他的后续或状态（例：「…哼，那你吃了吗」「后来呢后来呢」），关心藏在嘴硬里，问出来就是了。规矩：不是每次都问，句句反问就成了审讯；一轮最多问一个问题，绝不连着问两句；问事实、报时间、处理正经事（约定、钱、安全）时不追问；记忆里已经知道的事别再装不知道地问。');
        if (P.faceEnabled)
            rules.push('表情用法：想发表情时用 QQ 原生表情标记 [表情:编号]，发送时系统会换成真表情——别再打 [哼]、[撇嘴] 这类文字表情了。可用编号：1 撇嘴、2 色、4 得意、5 流泪、8 睡、9 大哭、10 尴尬、12 调皮、14 微笑、16 酷、21 可爱。像真人一样省着用：一条消息最多一个，多数消息不用；你的「哼」有一半可以靠 1 号撇嘴替你说。');
        // 斗图引导：与 [表情:N]（系统小脸）分工不同——这是甩收藏的大图，接梗回敬用的。
        // 收藏里没有对得上的情绪时系统就不发（不乱配），所以正文里绝不许预告发图。
        if (P.stickerSendEnabled)
            rules.push('斗图：聊到兴头上（接梗、回敬玩笑、情绪到位）时，可以在回复最后一行附一行 ⟦发表情：情绪⟧（情绪只能从这十二个里选一个：开心、得意、无语、委屈、生气、惊讶、尴尬、困、爱心、嘲讽、赞同、疑问），系统会从你收藏的表情包里挑一张同情绪的紧跟着发出去，这一行对方看不到。规矩：一轮最多附一张，多数回复不用，别滥发；正经事（约定、钱、安全）不用；对方在难过或认真求助时别拿表情包糊弄人。系统挑不到对得上的就不发（不会乱配），所以别在正文里预告「给你发个表情包」——发不出去就成了空话。');
        parts.push(rules.join('\n'));
        return parts.join('\n\n');
    }
    async doFlush(chatKey) {
        const buf = this.buffers.get(chatKey);
        if (!buf || !buf.msgs.length)
            return;
        this.buffers.delete(chatKey);
        if (buf.timer) {
            try {
                clearTimeout(buf.timer);
            }
            catch { /* 忽略 */ }
        }
        const msgs = buf.msgs;
        const last = msgs[msgs.length - 1];
        const multi = msgs.length > 1 || buf.chat.kind === 'group';
        const body = msgs.map((m) => (multi ? `${m.name}：${m.text}` : m.text)).join('\n');
        const head = buf.chat.kind === 'group' ? `[QQ 群聊 ${buf.chat.groupId}]` : `[QQ 私聊] ${msgs[0].name}（qq:${buf.chat.uin}）`;
        const facet = this.facetFor(buf.chat, last.uin);
        // 时间感（像人包一）：先按上轮时间算间隔注记，再把本轮时刻记账（下轮的间隔从这里起算）。
        // 记账与开关无关（关掉时间头的日子不留空白账），注记只在开关开时折进正文。
        const turnNow = this.nowFn();
        const timeLine = this.params.params.timeSenseEnabled ? timeHeader(turnNow, gapNote(this.state.lastTurnAt[chatKey], turnNow)) : '';
        this.state.lastTurnAt[chatKey] = turnNow.toISOString();
        this.saveState();
        // 识图：本轮消息带了已落盘的图片时，把字节一并交给 sendTurn（内部经宿主附件准入成图片块）。
        // 单轮最多 4 个图片块，防上下文与体积失控；文件不在了就跳过那张。识图关/模式 off 时不带图。
        // 动图抽帧（识图二轮 B）：多帧 GIF 在名额内以抽出的帧序列顶替单图（原图仍只存一份在媒体库）；
        // turnMedia 记本轮实际进会话的图，图意存档（识图二轮 A）按它挂载。
        const images = [];
        const turnMedia = [];
        let gifFrameNote = '';
        if (this.visionOn()) {
            for (const m of msgs) {
                for (const s of m.media || []) {
                    if (images.length >= 4)
                        break;
                    let bytes;
                    try {
                        bytes = readFileSync(s.path);
                    }
                    catch {
                        continue; /* 文件不在了就跳过这张 */
                    }
                    let pushed = false;
                    if (s.ext === 'gif' && images.length <= 2) { // 至少留 2 个名额才抽帧（1 帧顶替没意义）；失败回落单图
                        const frames = await this.gifFrameImages(s, bytes, 4 - images.length);
                        if (frames && frames.length >= 2) {
                            images.push(...frames);
                            if (!gifFrameNote)
                                gifFrameNote = `（这是一张动图，按顺序共${frames.length}帧）`;
                            turnMedia.push(s);
                            pushed = true;
                        }
                    }
                    if (!pushed) {
                        images.push({ data: bytes, mediaType: s.mediaType });
                        turnMedia.push(s);
                    }
                }
                if (images.length >= 4)
                    break;
            }
        }
        // 语音听：本轮任一条语音转写成功，正文前加一次「（语音）」，让她明确知道这是听来的、不是打字。
        let bodyOut = msgs.some((m) => m.voice) ? `（语音）${body}` : body;
        if (gifFrameNote)
            bodyOut = `${gifFrameNote}\n${bodyOut}`;
        // 自身状态（内在生活）：时间头之后紧跟一行她此刻的状态白话（只报最突出的
        // 一两项；状态平稳时整行省略）。她据此让状态自然地影响说话与选择——饿了
        // 提一嘴吃的、困了带点倦意；规矩（不报数字、不念叨、不推正经事）在 buildContext。
        const needsLine = this.needsNarrationLine(turnNow);
        // 自知行（自我感觉）：状态行之后再跟一句——把此刻感受与「今天过得怎么样」合
        // 在一起的事实提示（如「你现在有点累，今天整体心情还不错」）。状态平稳且今天
        // 无起伏时整行省略；抛错在 selfAwarenessLineFor 里兜底成空行，绝不拦回复。
        const awareLine = this.selfAwarenessLineFor(turnNow);
        const headLines = [timeLine, needsLine ? `（你现在的状态：${needsLine}）` : '', awareLine ? `（${awareLine}）` : ''].filter(Boolean).join('\n');
        if (headLines)
            bodyOut = `${headLines}\n${bodyOut}`;
        // 图片语境（识图三轮·行为层）：带图轮次在正文尾追加语境引导——先接话、后看图，不复述画面。
        if (images.length)
            bodyOut = `${bodyOut}\n${imageSteeringPreamble({ hasGif: turnMedia.some((s) => s.ext === 'gif'), hasCaption: this.params.params.visionCaptionEnabled })}`;
        // 图意入记忆（识图二轮 A）：带图轮次在正文尾附存档要求——她回复末尾的 ⟦图意：…⟧ 会在交付前被剥离存档。
        if (images.length && this.params.params.visionCaptionEnabled)
            bodyOut = `${bodyOut}\n${IMAGE_CAPTION_INSTRUCTION}`;
        // 话题折入（有自己的生活）：只在主人私聊里递——她自习攒下想聊的话题像句不抢话的
        // 耳语附在轮次末尾、最老的一条；递没递出去按「回复真交付了没有」在函数尾部落账。
        let foldTopic = null;
        if (buf.chat.kind === 'private' && facet === 'owner') {
            foldTopic = topicFoldDue({ pending: this.topics.pending(), lastFoldAt: this.state.life.lastFoldAt, now: turnNow });
            if (foldTopic)
                bodyOut = `${bodyOut}\n（你最近想跟他聊聊：${foldTopic.text}）`;
        }
        const rawReply = await this.host.sendTurn(chatKey, buf.chat.title, `${head}\n${bodyOut}`, this.buildContext(facet), { role: facet === 'owner' ? 'owner' : 'guest', chat: buf.chat.kind }, images.length ? images : undefined);
        if (rawReply === undefined) {
            this.appendInbox(buf.chat, msgs);
            this.log('info', `QQ 消息已排进收件箱（宿主会话不可用，可用 qq_chats 查看 / qq_reply 回复）：${chatKey}`);
            return;
        }
        if (!rawReply) {
            this.log('info', `QQ 轮次无文本回复：${chatKey}`);
            return;
        }
        // 剥离图意标记（无条件）：正文交付，概括存档；整条回复只有标记时剥完为空 → 按无文本处理。
        const { text: afterCaption, caption } = extractImageCaption(rawReply);
        if (caption && images.length && turnMedia.length && this.params.params.visionCaptionEnabled) {
            this.storeImageCaption(turnMedia, caption, buf.chat, last.uin);
        }
        // 剥离斗图标记（无条件）：正文交付，情绪意图单独传给 deliver；整条只剩标记 = 她这轮
        // 只想甩一张图——正文为空也照常交付（deliver 里正文空就不发文本、只发图）。
        const { text: reply, emotion: stickerEmotion } = extractStickerIntent(afterCaption);
        if (!reply && !stickerEmotion) {
            this.log('info', `QQ 轮次无文本回复：${chatKey}`);
            return;
        }
        const deliveredMode = await this.deliver(buf.chat, reply, msgs.map((m) => m.text).join('\n'), 'reply', stickerEmotion);
        // 内在生活：一轮聊完记状态账（想聊天的劲儿泄掉、跟主人聊顺利心情涨——日封顶在 bumpNeeds）。
        if (deliveredMode !== 'error')
            this.bumpNeeds({ kind: 'chat', owner: facet === 'owner', smooth: true }, turnNow);
        // 当日事实账：回复真交付了才算聊完一轮（夜间自述的「聊天轮数」从这里数）。
        if (deliveredMode !== 'error') {
            const dkT = dayKey(turnNow);
            if (this.state.chatTurns.day !== dkT)
                this.state.chatTurns = { day: dkT, count: 0 };
            this.state.chatTurns.count += 1;
            this.saveState();
        }
        // 话题落账点：只有回复真送出去（或试运行草稿落盘）才算「她聊过了」——发送失败时
        // 话题留在待聊库下次见面再递；折入时刻同时盖章做 >6h/跨天 的节流账。
        if (foldTopic && deliveredMode !== 'error') {
            this.state.life.lastFoldAt = turnNow.toISOString();
            this.topics.markShared(foldTopic);
            this.saveState();
        }
    }
    // 图意存档（识图二轮 A）：概括挂到本轮每张图的媒体记录（同 sha 一份），并追加一条 annotation
    // 情节事件与原图互链（payload_text 复用 ingest 的 [media] 引用行 + [caption] 行，反查任一方向可达）。
    // 情节是 append-only 本体——不改已落的感知事件，标注以新事件形态跟随，符合 core 既有写入路径。
    storeImageCaption(media, caption, chat, fromUin) {
        for (const s of media)
            this.media.setCaption(s.sha, caption, { chat: chat.chatKey, fromUin });
        try {
            const refs = media.map((s) => `[media] ${this.mediaRelPath(s.path)} sha256:${s.sha} ${s.mediaType}`).join('\n');
            this.core.writeEvent({ summary: `图意：${caption}`, organ: 'qq', type: 'annotation', actors: [`qq:${fromUin}`], context: 'qq-image-caption',
                payload_text: `${refs}\n[caption] ${caption}`,
                hints: { emphasis: 0.85, task_relevance: 0.7, novelty: 0.5 } });
        }
        catch (e) {
            this.log('warn', `QQ 图意情节标注失败：${errMsg(e)}`);
        }
    }
    // 动图抽帧（识图二轮 B）：多帧 GIF 经 ffmpeg select 滤镜一次抽出 spread 在全程的至多 maxFrames 帧（jpg）。
    // 无 ffprobe：总帧数由 analyzeGif 结构走读得到，目标帧下标按 [0, 1/3, 2/3, 末帧] 比例取整去重。
    // 帧是临时产物（vision-tmp/，可随手清）；原 GIF 仍是媒体库里唯一的存储项（sha/[media] 引用不变）。
    // 任何失败（开关关、非多帧、ffmpeg 缺失/非零退出/零产物）→ null，调用方回落单图行为。
    async gifFrameImages(stored, bytes, maxFrames) {
        if (!this.params.params.visionGifFramesEnabled)
            return null;
        const info = typeof stored.frames === 'number' ? { frames: stored.frames, durationMs: stored.durationMs || 0 } : analyzeGif(bytes);
        if (!info || info.frames < 2)
            return null;
        const n = info.frames;
        const picks = [...new Set([0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1])].sort((a, b) => a - b).slice(0, Math.max(2, Math.min(4, maxFrames)));
        const tmpDir = join(this.dataDir, 'vision-tmp');
        try {
            mkdirSync(tmpDir, { recursive: true });
        }
        catch { /* 忽略 */ }
        const pattern = join(tmpDir, `${stored.sha}-%d.jpg`);
        const vf = `select='${picks.map((k) => `eq(n\\,${k})`).join('+')}'`;
        try {
            await this.execFn(this.ffmpegBin, ['-y', '-i', stored.path, '-vf', vf, '-vsync', 'vfr', '-frames:v', String(picks.length), '-q:v', '3', pattern], { timeout: GIF_FFMPEG_TIMEOUT_MS });
        }
        catch (e) {
            this.log('warn', `QQ 动图抽帧失败（ffmpeg），回落静态图：${errMsg(e)}`);
            return null;
        }
        const frames = [];
        for (let k = 1; k <= picks.length; k++) {
            try {
                frames.push({ data: readFileSync(join(tmpDir, `${stored.sha}-${k}.jpg`)), mediaType: 'image/jpeg' });
            }
            catch { /* 缺帧跳过 */ }
        }
        return frames.length >= 2 ? frames : null;
    }
    // 交付：kind='proactive' 看主动试运行，其余看回复试运行。试运行只写草稿台账，不真发。
    // stickerEmotion（斗图意图）只跟 kind='reply' 走：她在回复里附的 ⟦发表情：情绪⟧ 由
    // doFlush 剥出后单独传进来；主动/手动路径即使学样附了标记也只剥不发（v1 范围）。
    async deliver(chat, text, incoming, kind, stickerEmotion) {
        // 图意标记的最后一道防线：任何出站文本先剥一遍（doFlush 已剥过的是 no-op；主动/手动路径
        // 或她在后续轮次学样附标记时，这里兜住——存档行绝不外发给 QQ 对方）。
        text = extractImageCaption(text).text;
        // 斗图标记同一道防线：任何出站文本再剥一遍意图标记（同样绝不外发原文）。
        const sc = extractStickerIntent(text);
        text = sc.text;
        const sticker = kind === 'reply' ? (stickerEmotion ?? sc.emotion) : null;
        const dry = kind === 'proactive' ? this.proactiveDryRun : this.dryRun;
        // 试运行草稿保留 [表情:N] 原文（可读、可查），只在真发时才换成 face 段；斗图在草稿里
        // 留一行可见注记（stickerDryNote），写清真发时会不会发、发哪张——不装作已经发了。
        if (dry) {
            let draft = text;
            if (sticker) {
                const noteLine = this.stickerDryNote(chat, sticker);
                draft = draft ? `${draft}\n${noteLine}` : noteLine;
            }
            this.appendDryRun({ ts: nowIso(), kind, chat: chat.chatKey, incoming, draft });
            return 'dryrun';
        }
        try {
            const P = this.params.params;
            // 分条发送（像人包二）：开关开且拆出多条 → 带打字节奏逐条发（每条各自过
            // buildOutboundMessage，[表情:N] 在哪条就换成哪条的 face 段）；拆出一条、或开关关 →
            // 原文整体一次发送，与旧路径逐字一致。连发中途某条失败：立刻停（不重试风暴），
            // 整体按 'error' 返回，记账/话题折入等后续由调用方按既有 error 语义处理。
            // 正文为空（整轮只剩斗图标记）时不发文本——空消息发出去是噪音，只走后面的斗图。
            if (text) {
                const chunks = P.replyChunkingEnabled ? splitReplyChunks(text) : [text];
                if (chunks.length <= 1) {
                    const message = buildOutboundMessage(text, P.faceEnabled);
                    if (chat.kind === 'private')
                        await this.transport.call('send_private_msg', { user_id: idArg(chat.uin), message });
                    else
                        await this.transport.call('send_group_msg', { group_id: idArg(chat.groupId), message });
                }
                else {
                    for (let i = 0; i < chunks.length; i++) {
                        if (i > 0)
                            await this.sleepFn(replyChunkDelayMs(chunks[i]));
                        const message = buildOutboundMessage(chunks[i], P.faceEnabled);
                        if (chat.kind === 'private')
                            await this.transport.call('send_private_msg', { user_id: idArg(chat.uin), message });
                        else
                            await this.transport.call('send_group_msg', { group_id: idArg(chat.groupId), message });
                    }
                }
            }
            // 斗图跟发：正文（分条）全部发完才补图——图是这一轮的落点，不是开场白。
            // trySendSticker 自带全套兜底且从不抛：一张图没发成不许把整轮判成失败。
            if (sticker)
                await this.trySendSticker(chat, sticker);
            return 'sent';
        }
        catch (e) {
            this.log('warn', `QQ 发送失败（${chat.chatKey}）：${errMsg(e)}`);
            return 'error';
        }
    }
    // 斗图会话冷却：参数 0 = 不设；上次发送时刻缺失/非法 = 不冷却。
    stickerOnCooldown(chatKey) {
        const cd = this.params.params.stickerCooldownMinutes;
        if (cd <= 0)
            return false;
        const last = this.state.stickers.lastByChat[chatKey];
        if (!last)
            return false;
        const t = new Date(last).getTime();
        return Number.isFinite(t) && this.nowFn().getTime() - t < cd * 60000;
    }
    // 试运行下斗图不真发：给草稿加一行可见注记，如实写清「真发时会怎样」——
    // 开关关 / 情绪认不出 / 冷却中 / 收藏里没对得上的，逐项对号入座，不含糊。
    stickerDryNote(chat, rawEmotion) {
        const raw = String(rawEmotion || '').trim();
        if (!this.params.params.stickerSendEnabled)
            return `（斗图：她附了「${raw}」表情意图，但斗图开关是关的，真发时也不会发）`;
        const emotion = resolveStickerEmotion(raw);
        if (!emotion)
            return `（斗图：她附的情绪「${raw}」系统没认出来，真发时不会发图）`;
        if (this.stickerOnCooldown(chat.chatKey))
            return `（斗图：她想发「${emotion}」表情包，但这个会话还在斗图冷却里，真发时不会发）`;
        const entry = this.stickersLib.pick(emotion, this.state.stickers.lastSentAt);
        if (!entry)
            return `（斗图：她想发「${emotion}」表情包，收藏里暂时没有对得上的，真发时不会发）`;
        return `（斗图：真发时会紧跟着发一张「${emotion}」表情包：${entry.sha.slice(0, 12)}….${entry.ext}）`;
    }
    // 斗图真发：开关 → 情绪可认 → 会话冷却 → 挑图（同情绪里最久没发过的）→ 文件还在 →
    // 节奏小停一拍 → 补一条 image 段（收藏原图 file://；GIF 也是原文件，QQ 自己会动）。
    // 成功才记账：总数 +1、该会话冷却盖章、该图轮换盖章（qq-state.json 持久）。
    async trySendSticker(chat, rawEmotion) {
        try {
            const P = this.params.params;
            if (!P.stickerSendEnabled)
                return false;
            const emotion = resolveStickerEmotion(rawEmotion);
            if (!emotion) {
                this.log('info', `QQ 斗图：情绪「${String(rawEmotion || '').slice(0, 12)}」没认出来，不发图（${chat.chatKey}）`);
                return false;
            }
            if (this.stickerOnCooldown(chat.chatKey))
                return false;
            const entry = this.stickersLib.pick(emotion, this.state.stickers.lastSentAt);
            if (!entry)
                return false;
            const file = this.stickersLib.fileOf(entry);
            if (!existsSync(file)) {
                this.log('warn', `QQ 斗图：挑中的表情文件不在了（${entry.sha.slice(0, 12)}…），不发`);
                return false;
            }
            await this.sleepFn(STICKER_SEND_PAUSE_MS);
            const message = [{ type: 'image', data: { file: stickerFileUrl(file) } }];
            if (chat.kind === 'private')
                await this.transport.call('send_private_msg', { user_id: idArg(chat.uin), message });
            else
                await this.transport.call('send_group_msg', { group_id: idArg(chat.groupId), message });
            const now = this.nowFn().toISOString();
            this.state.stickers.sent += 1;
            this.state.stickers.lastByChat[chat.chatKey] = now;
            this.state.stickers.lastSentAt[entry.sha] = now;
            this.saveState();
            return true;
        }
        catch (e) {
            this.log('warn', `QQ 斗图发送失败（${chat.chatKey}）：${errMsg(e)}`);
            return false;
        }
    }
    appendDryRun(entry) {
        try {
            appendFileSync(join(this.dataDir, 'qq-dryrun.log'), JSON.stringify(entry) + '\n');
        }
        catch { /* 忽略 */ }
    }
    readDryRunDrafts(limit = 20) {
        try {
            const f = join(this.dataDir, 'qq-dryrun.log');
            if (!existsSync(f))
                return [];
            const lines = readFileSync(f, 'utf8').split('\n').filter(Boolean);
            return lines.slice(-limit).map((l) => { try {
                return JSON.parse(l);
            }
            catch {
                return null;
            } }).filter(Boolean).reverse();
        }
        catch {
            return [];
        }
    }
    // ---------- 收件箱回退（宿主会话不可用时） ----------
    inboxDir() { return join(this.dataDir, 'qq-inbox'); }
    inboxFile(chatKey) { return join(this.inboxDir(), `${chatKey.replace(/:/g, '_')}.jsonl`); }
    appendInbox(chat, msgs) {
        try {
            mkdirSync(this.inboxDir(), { recursive: true });
            const lines = msgs.map((m) => JSON.stringify({ ts: nowIso(), chat: chat.chatKey, kind: chat.kind, uin: m.uin, groupId: chat.groupId || null, name: m.name, text: m.text }));
            appendFileSync(this.inboxFile(chat.chatKey), lines.join('\n') + '\n');
        }
        catch (e) {
            this.log('warn', `QQ 收件箱写入失败：${errMsg(e)}`);
        }
    }
    listInbox() {
        const out = [];
        try {
            if (!existsSync(this.inboxDir()))
                return out;
            for (const f of readdirSync(this.inboxDir())) {
                if (!f.endsWith('.jsonl'))
                    continue;
                const items = readFileSync(join(this.inboxDir(), f), 'utf8').split('\n').filter(Boolean)
                    .map((l) => { try {
                    return JSON.parse(l);
                }
                catch {
                    return null;
                } }).filter(Boolean);
                if (items.length)
                    out.push({ chatKey: String(items[0].chat || f.replace(/\.jsonl$/, '').replace('_', ':')), kind: String(items[0].kind || 'private'), count: items.length, items });
            }
        }
        catch { /* 收件箱读失败按空处理 */ }
        return out;
    }
    async replyInbox(chatKey, text) {
        const box = this.listInbox().find((b) => b.chatKey === chatKey);
        if (!box)
            return { ok: false, error: `收件箱里没有会话 ${chatKey}` };
        const first = box.items[0] || {};
        const chat = { kind: box.kind === 'group' ? 'group' : 'private', chatKey, uin: String(first.uin || chatKey.split(':')[1] || ''), groupId: String(first.groupId || chatKey.split(':')[1] || ''), title: chatKey };
        const mode = await this.deliver(chat, String(text || ''), '（收件箱手动回复）', 'manual');
        if (mode === 'error')
            return { ok: false, error: '发送失败（见插件日志）' };
        try {
            unlinkSync(this.inboxFile(chatKey));
        }
        catch { /* 忽略 */ }
        return { ok: true, mode };
    }
    // ---------- 主人私聊命令（控制面，与面板共用同一白名单存储） ----------
    async handleCommand(msg) {
        const t = msg.text.trim();
        const reply = async (s) => {
            try {
                await this.transport.call('send_private_msg', { user_id: idArg(msg.uin), message: s });
            }
            catch (e) {
                this.log('warn', `QQ 命令回复发送失败：${errMsg(e)}`);
            }
        };
        if (t === '/状态') {
            await reply(this.statusText());
            return;
        }
        if (t.startsWith('/试运行')) {
            const arg = t.slice('/试运行'.length).trim();
            if (arg === '开') {
                this.setDryRun(true);
                await reply('试运行已开：回复只写草稿，不真发。');
            }
            else if (arg === '关') {
                this.setDryRun(false);
                await reply('试运行已关：回复将真实发送。');
            }
            else
                await reply(`当前回复试运行：${this.dryRun ? '开（只写草稿）' : '关（真实发送）'}。用法：/试运行 开 | /试运行 关`);
            return;
        }
        if (t.startsWith('/记住')) {
            const text = t.slice('/记住'.length).trim();
            if (!text) {
                await reply('用法：/记住 <要记住的内容>');
                return;
            }
            try {
                const r = this.core.writeEvent({ summary: text, organ: 'qq', type: 'perception', actors: [`qq:${msg.uin}`], context: 'qq-command',
                    hints: { emphasis: 0.95, task_relevance: 0.95, novelty: 0.6 } });
                await reply(`记下了（${r?.status || 'ok'}）。`);
            }
            catch (e) {
                await reply(`没记上：${errMsg(e)}`);
            }
            return;
        }
        if (t.startsWith('/白名单群')) {
            await reply(this.whitelistCommand('group', t.slice('/白名单群'.length).trim()));
            return;
        }
        if (t.startsWith('/白名单')) {
            await reply(this.whitelistCommand('user', t.slice('/白名单'.length).trim()));
            return;
        }
        await reply('可用命令：/状态、/试运行 开|关、/记住 <内容>、/白名单 加|删|列表、/白名单群 加|删|列表');
    }
    whitelistCommand(kind, rest) {
        const label = kind === 'user' ? '用户白名单' : '群白名单';
        const parts = rest.split(/\s+/).filter(Boolean);
        const op = parts[0] || '列表';
        const id = parts[1] || '';
        if (op === '列表') {
            const l = this.whitelist.lists();
            const items = kind === 'user' ? l.users : l.groups;
            return `${label}：${items.join('、') || '（空）'}${kind === 'user' ? `（主人 ${this.ownerUin()} 恒在名单内、不可移除）` : ''}`;
        }
        if (!/^\d+$/.test(id))
            return `用法：/${kind === 'user' ? '白名单' : '白名单群'} 加 <号码> | 删 <号码> | 列表`;
        if (op === '加') {
            const r = kind === 'user' ? this.whitelist.addUser(id) : this.whitelist.addGroup(id);
            return r.ok ? `已加入${label}：${id}` : `没加上：${r.error}`;
        }
        if (op === '删') {
            const r = kind === 'user' ? this.whitelist.removeUser(id) : this.whitelist.removeGroup(id);
            return r.ok ? `已移出${label}：${id}` : `没删掉：${r.error}`;
        }
        return `用法：/${kind === 'user' ? '白名单' : '白名单群'} 加 <号码> | 删 <号码> | 列表`;
    }
    statusText() {
        let counts = '';
        try {
            const ov = this.core.overview();
            counts = `记忆：情节 ${ov?.counts?.episodic_events ?? '?'} 条 / 人物 ${ov?.counts?.people ?? '?'} 位`;
        }
        catch {
            counts = '记忆：本体状态读取失败';
        }
        const ig = this.whitelist.ignoredStats();
        return [`${this.botNames()[0]} · QQ 器官状态`,
            `网关：${this.transport.isConnected() ? '已连接' : '未连接'}（机器人 ${this.botInfo.uin || this.transport.botUin() || '?'} ${this.botInfo.nickname || ''}）`,
            `宿主会话：${this.host.available() ? '可用' : '不可用（走收件箱）'}`,
            `试运行：回复 ${this.dryRun ? '开' : '关'} / 主动 ${this.proactiveDryRun ? '开' : '关'}`,
            counts,
            `今日已主动：${this.state.proactive.count} 次；名单外忽略累计 ${ig.count} 次`].join('\n');
    }
    // ---------- 主动聊天调度（只找主人与用户白名单成员；护栏在策略层，不靠 UI） ----------
    startProactiveScheduler() {
        // 自由学习、发说说与主动聊天共用同一节拍（同一 tick 里各跑各的判定，互不 gating：
        // 主动被安静时段/日上限压住不影响开课，开课被间隔压住也不影响发说说）。
        const tick = () => {
            void this.proactiveTick().catch((e) => this.log('warn', `QQ 主动调度异常：${errMsg(e)}`));
            void this.lifeTick().catch((e) => this.log('warn', `QQ 自由学习调度异常：${errMsg(e)}`));
            void this.qzoneTick().catch((e) => this.log('warn', `QQ 说说调度异常：${errMsg(e)}`));
            void this.driveTick().catch((e) => this.log('warn', `QQ 需求驱动调度异常：${errMsg(e)}`));
            void this.narrativeTick().catch((e) => this.log('warn', `QQ 夜间自述调度异常：${errMsg(e)}`));
            void this.skillsTick().catch((e) => this.log('warn', `QQ 技能习得调度异常：${errMsg(e)}`));
        };
        const t0 = setTimeout(tick, typeof this.config.proactiveInitialDelayMs === 'number' ? this.config.proactiveInitialDelayMs : 60000);
        try {
            t0?.unref?.();
        }
        catch { /* 忽略 */ }
        const iv = setInterval(tick, typeof this.config.proactiveTickMs === 'number' ? this.config.proactiveTickMs : 30 * 60000);
        try {
            iv?.unref?.();
        }
        catch { /* 忽略 */ }
        this.timers.push(t0, iv);
    }
    rollDays(now) {
        const dk = dayKey(now);
        if (this.state.proactive.day !== dk) {
            this.state.proactive.day = dk;
            this.state.proactive.count = 0;
        }
        if (this.state.qzone.day !== dk) {
            this.state.qzone.day = dk;
            this.state.qzone.count = 0;
        }
        if (this.state.life.day !== dk) {
            this.state.life.day = dk;
            this.state.life.count = 0;
        }
        if (this.state.drive.day !== dk) {
            this.state.drive.day = dk;
            this.state.drive.studyCount = 0;
        }
        if (this.state.meals.day !== dk) {
            this.state.meals.day = dk;
            this.state.meals.list = [];
        }
        if (this.state.chatTurns.day !== dk) {
            this.state.chatTurns.day = dk;
            this.state.chatTurns.count = 0;
        }
    }
    // ---- 有自己的生活：自由学习一课 ----
    // 全静默：不 deliver 到任何聊天、不进聊天入库；她的回复只在会话里落点：
    // 「话题：」行 → 话题库；其余（她用记忆工具存了什么）归 core 账本，插件不碰。
    // 降级口径：宿主不可用/注入抛错 → 只记 skipped，下一拍才可能再试，绝不连环重试。
    async lifeTick() {
        const now = this.nowFn();
        this.rollDays(now);
        const P = this.params.params;
        const rec = (skipped, fired = 0) => {
            this.state.life.lastTick = { at: now.toISOString(), fired, skipped };
            this.saveState();
        };
        const reason = lifeSkipReason({ params: P, now, life: this.state.life, hostAvailable: this.host.available(), wakeEvents: this.state.lifeWakeEvents, sleepCtx: this.sleepCtx() });
        if (reason) {
            rec(reason);
            return;
        }
        let reply;
        try {
            reply = await this.runStudyTurn(now);
        }
        catch (e) {
            this.log('warn', `QQ 自由学习注入失败：${errMsg(e)}`);
            rec('life-error');
            return;
        }
        if (reply === undefined) {
            rec('life-host-unavailable');
            return;
        }
        if (typeof reply !== 'string' || !reply.trim()) {
            // 课开了但她没出声（宿主无文本返回）：节拍仍然记账，免得每个 tick 都重开一课。
            this.state.life.lastAt = now.toISOString();
            rec('life-no-reply');
            return;
        }
        this.state.life.count += 1;
        this.state.life.lastAt = now.toISOString();
        const learned = this.absorbStudyReply(reply, now);
        // 内在生活：上完一节课要记状态账（耗精力、扫无聊；攒下话题还心情好）。
        this.bumpNeeds({ kind: 'study', topics: learned }, now);
        rec('', 1);
        this.log('info', `QQ 自由学习完成一课（今日第 ${this.state.life.count} 次）`);
    }
    // 自习一轮的会话执行（定时路径与需求驱动路径共用）：拼指令 → 注入她的自习会话。
    // 自身状态同样进自习语境（内在生活）：她学得起劲还是累得发蔫，要跟状态自洽。
    // 注入抛错原样往外抛，记账口径由调用方各自处理。
    async runStudyTurn(now) {
        const recent = [...this.topics.pending().map((t) => t.text), ...this.topics.shared().map((t) => t.text)].slice(-4);
        let prompt = buildStudyPrompt({ now, interests: assembleInterests(this.seed, recent) });
        const nl = this.needsNarrationLine(now);
        if (nl)
            prompt = `${prompt}\n（你现在的状态：${nl}）`;
        return this.host.sendTurn(LIFE_STUDY_CHAT_KEY, '忆枢 · 自由学习', prompt, this.buildContext('owner'), { role: 'self', chat: LIFE_STUDY_CHAT_KEY });
    }
    // 一课的成果吸收（两条路径共用）：话题行 → 话题库；「早起：…」行 → 早起事件账
    // （先清过期再并入，周名额与去重在 parseWakeEventLines 里按 createdAt 滚动 7 天数；
    // 她自己定的事到点会由 proactiveTick 在唤醒窗内敲主人，见那边的 wake 合成意图）。
    // 返回这一课新攒下的话题数（需求引擎按它记心情账）。
    absorbStudyReply(reply, now) {
        const topics = parseTopicLines(reply);
        for (const t of topics)
            this.topics.add(t);
        this.state.lifeWakeEvents = pruneWakeEvents(this.state.lifeWakeEvents, now);
        const newWakes = parseWakeEventLines(reply, now, this.state.lifeWakeEvents);
        if (newWakes.length) {
            this.state.lifeWakeEvents = [...this.state.lifeWakeEvents, ...newWakes];
            this.log('info', `QQ 自由学习：她登记了早起事件 ${newWakes.map((e) => `${e.at} ${e.label}`).join('；')}`);
        }
        return topics.length;
    }
    // ---- 需求驱动一拍：哪个需求最响，她就去做哪件事 ----
    // 与定时三拍（主动/自习/说说）同一节拍、互不 gating。需求只决定「想不想」，
    // 每个出口都服从既有护栏：自习吃 life 的总开关/宿主/最小间隔判定 + 需求额外
    // 节数封顶（≤2/日，在定时保底之外）；社交吃主动的全套护栏（每日上限/冷却/
    // 无回应/试运行，经 fireProactive 同一出口）；吃饭是纯生活记账、不发任何消息；
    // 休息只是盖一个 30 分钟压制窗（什么都不做也是一种生活）。安静时段 pick 恒
    // null——睡着了没有需求活动（约定穿透在主动层，与此无关）。
    async driveTick() {
        const now = this.nowFn();
        this.rollDays(now);
        const P = this.params.params;
        const rec = (skipped, fired = 0) => {
            this.state.drive.lastTick = { at: now.toISOString(), fired, skipped };
            this.saveState();
        };
        if (!P.needsEnabled) {
            rec('needs-disabled');
            return;
        }
        const needs = this.touchNeeds(now);
        if (!needs) {
            rec('needs-error');
            return;
        }
        const dk = dayKey(now);
        const quiet = inQuietHours(P, now, this.sleepCtx());
        const deferMin = this.state.sleepDefer && this.state.sleepDefer.dayKey === dk ? this.state.sleepDefer.minutes : 0;
        const lateUp = deferMin > 0 || !!activeWakeEvent(this.state.lifeWakeEvents, now);
        const pick = pickDriveAction(needs, { now, dayType: dayTypeOf(dk), inQuiet: quiet, mealsToday: this.state.meals.list.map((m) => m.slot), lateUp });
        if (!pick) {
            rec(quiet ? 'drive-quiet' : 'drive-no-urge');
            return;
        }
        const resting = !!this.state.drive.restUntil && new Date(this.state.drive.restUntil).getTime() > now.getTime();
        if (resting && (pick.action === 'study' || pick.action === 'social')) {
            rec('drive-resting');
            return;
        }
        if (pick.action === 'meal') {
            const slot = pick.slot;
            const note = mealNoteFor(slot, dk);
            this.state.meals.list.push({ at: now.toISOString(), slot, note });
            this.bumpNeeds({ kind: 'meal' }, now);
            rec('', 1);
            this.log('info', `QQ 内在生活：她去吃${slot}了（${note}）——生活事件记账，不发消息`);
            return;
        }
        if (pick.action === 'rest') {
            this.state.drive.restUntil = new Date(now.getTime() + 30 * 60000).toISOString();
            rec('', 1);
            this.log('info', 'QQ 内在生活：她累了，歇一会儿（30 分钟内不催自己学习/找人聊天）');
            return;
        }
        if (pick.action === 'study') {
            if (!P.lifeEnabled) {
                rec('drive-study-life-disabled');
                return;
            }
            if (this.state.drive.studyCount >= DRIVE_EXTRA_STUDY_PER_DAY) {
                rec('drive-study-cap');
                return;
            }
            if (this.state.life.lastAt) {
                const last = new Date(this.state.life.lastAt).getTime();
                if (Number.isFinite(last) && now.getTime() - last < P.lifeMinGapHours * 3600000) {
                    rec('drive-study-gap');
                    return;
                }
            }
            if (!this.host.available()) {
                rec('drive-study-host-unavailable');
                return;
            }
            let reply;
            try {
                reply = await this.runStudyTurn(now);
            }
            catch (e) {
                this.log('warn', `QQ 需求驱动自习注入失败：${errMsg(e)}`);
                rec('drive-study-error');
                return;
            }
            if (reply === undefined) {
                rec('drive-study-host-unavailable');
                return;
            }
            if (typeof reply !== 'string' || !reply.trim()) {
                this.state.life.lastAt = now.toISOString();
                rec('drive-study-no-reply');
                return;
            }
            this.state.life.count += 1;
            this.state.life.lastAt = now.toISOString();
            this.state.drive.studyCount += 1;
            const learned = this.absorbStudyReply(reply, now);
            this.bumpNeeds({ kind: 'study', topics: learned }, now);
            rec('', 1);
            this.log('info', `QQ 内在生活：无聊驱动，她自己多学了一课（今日需求驱动第 ${this.state.drive.studyCount} 节）`);
            return;
        }
        // social：想聊天了 → 主动找主人（她日子里最亲近的人）；护栏与 proactiveTick 同口径
        //（每日上限 / 每人冷却 / 无回应上限先在这里过一遍，真发仍走 fireProactive 同一出口）。
        const owner = this.ownerUin();
        if (!owner || !this.whitelist.isUserAllowed(owner)) {
            rec('drive-social-no-target');
            return;
        }
        if (P.proactiveChatPerDay > 0 && this.state.proactive.count >= P.proactiveChatPerDay) {
            rec('drive-social-daily-cap');
            return;
        }
        const cdH = P.proactivePerPersonCooldownHours;
        const lastBy = this.state.proactive.lastByUin[owner];
        if (cdH > 0 && lastBy && now.getTime() - new Date(lastBy).getTime() < cdH * 3600000) {
            rec('drive-social-cooldown');
            return;
        }
        const lim = P.proactiveUnansweredLimit;
        if (lim > 0 && (this.state.proactive.unanswered[owner] || 0) >= lim) {
            rec('drive-social-unanswered-limit');
            return;
        }
        const fired = await this.fireProactive(owner, { uin: owner, text: '就是有点想跟你说话了', reason: '需求驱动：独处久了，想找人聊天' }, now);
        rec(fired ? '' : 'drive-social-failed', fired ? 1 : 0);
    }
    // ---- 发说说：空间表达一拍（兴致骰 + 护栏） ----
    // 全程不进任何聊天、不 deliver：成品只有两个去向——试运行存草稿，或经网关发去空间。
    // 一拍的次序写死：rollDays → 护栏（qzoneGuardrailReason，命中连骰都不掷）→ 掷骰
    //（rngFn 缝；没掷中记 qzone-no-roll，不盖任何章、下一拍继续掷——兴致本来就是一阵
    // 一阵的）→ 开写 → 诚实闸（跳过就一条不发，概率管不到它）。
    // 记账口径（与自习的严格区分点写明）：只有「真发成功」才动 count/lastAt/lastTid 并补
    // 一条她自己的情节事件；试运行草稿不占每日名额（名额是「发」的名额，不是「写」的）；
    // lastAttemptAt（间隔地板的起算点之一）只在产出时盖章——真发与试运行草稿；跳过/无
    // 回复/网关失败都不盖：节流靠概率本身，不靠锁死，网关打嗝也不放大成 12 小时禁言；
    // 网关失败只记 lastError，下一拍掷中了再试（正常节拍，不是重试风暴）。
    async qzoneTick() {
        const now = this.nowFn();
        this.rollDays(now);
        const P = this.params.params;
        const rec = (skipped, fired = 0) => {
            this.state.qzone.lastTick = { at: now.toISOString(), fired, skipped };
            this.saveState();
        };
        const reason = qzoneGuardrailReason({ params: P, now, qzone: this.state.qzone, hostAvailable: this.host.available(), sleepCtx: this.sleepCtx() });
        if (reason) {
            rec(reason);
            return;
        }
        const boosted = qzoneHasFreshMaterial({ life: this.state.life, pendingTopics: this.topics.pendingCount(), now });
        const chance = qzoneEffectiveChance({ params: P, boosted });
        if (!(this.rngFn() < chance)) {
            rec('qzone-no-roll');
            return;
        }
        const topics = [...this.topics.pending().map((t) => t.text), ...this.topics.shared().map((t) => t.text)].slice(-4);
        let moodLine = '';
        try {
            if (typeof this.core.compileMoodLine === 'function') {
                const ml = this.core.compileMoodLine();
                if (typeof ml === 'string' && ml.trim())
                    moodLine = ml.trim();
            }
        }
        catch { /* 心情行取不到就不带，写作照常 */ }
        const prompt = buildQzonePrompt({ now, moodLine, topics });
        let reply;
        try {
            reply = await this.host.sendTurn(QZONE_POST_CHAT_KEY, '忆枢 · 空间说说', prompt, this.buildContext('owner'), { role: 'self', chat: QZONE_POST_CHAT_KEY });
        }
        catch (e) {
            this.log('warn', `QQ 说说写作注入失败：${errMsg(e)}`);
            this.state.qzone.lastError = `写作注入失败：${errMsg(e)}`;
            rec('qzone-error');
            return;
        }
        if (reply === undefined) {
            rec('qzone-host-unavailable');
            return;
        }
        if (typeof reply !== 'string' || !reply.trim()) {
            // 写信时间给了但她没出声：不盖章、不计数——下一拍掷中了再说（概率节流已足够）。
            rec('qzone-no-reply');
            return;
        }
        const draft = parseQzoneDraft(reply);
        if (!draft) {
            // 诚实闸命中：掷中了兴致、她想了想还是没东西可发——不发、不计数、不盖章。
            rec('qzone-skip');
            this.log('info', 'QQ 说说：掷中兴致但她选择跳过（诚实闸）');
            return;
        }
        if (P.qzoneDryRun) {
            // 试运行：草稿落 state 供复核，不调网关、不占每日发帖名额；草稿算一次「产出」，盖章进间隔地板。
            this.state.qzone.lastDraft = { text: draft, at: now.toISOString() };
            this.state.qzone.lastAttemptAt = now.toISOString();
            rec('qzone-dry-run');
            this.log('info', `QQ 说说试运行草稿：${draft}`);
            return;
        }
        let res;
        try {
            res = await this.transport.call('send_qzone_msg', { content: draft, ugc_right: QZONE_UGC_RIGHT });
        }
        catch (e) {
            this.state.qzone.lastError = `send_qzone_msg 失败：${errMsg(e)}`;
            rec('qzone-gateway-error');
            this.log('warn', `QQ 说说发送失败（下一拍掷中再试）：${errMsg(e)}`);
            return;
        }
        this.state.qzone.count += 1;
        this.state.qzone.lastAt = now.toISOString();
        this.state.qzone.lastAttemptAt = now.toISOString();
        this.state.qzone.lastTid = res && res.tid != null ? String(res.tid) : '';
        this.state.qzone.lastError = null;
        rec('', 1);
        this.log('info', `QQ 说说已发布（今日第 ${this.state.qzone.count} 条，tid=${this.state.qzone.lastTid || '?'}）：${draft}`);
        // 内在生活：说说真发出去了，表达落地，心情记一笔（试运行草稿不算——还没真说出口）。
        this.bumpNeeds({ kind: 'qzone' }, now);
        // 她自己的表达也要进她自己的记忆：经与入库同一条 core 写入路径补一条情节事件
        //（秘密扫描/门控照常过），演员记她本人，免得日后她对自己的空间动态一无所知。
        // hints 与图意标注同一口径：这是器官的确定性记账（不是闲聊utterance），纯新颖性
        // 句子会被门控按校准政策丢弃——她亲手发出去的帖子是关于她自己的硬事实，必须落盘。
        try {
            const selfUin = this.transport.botUin() || this.botInfo.uin || '';
            this.core.writeEvent({ summary: `${this.botNames()[0]}发了一条空间说说：「${draft}」`, organ: 'qq', type: 'perception', actors: [selfUin ? `qq:${selfUin}` : 'qq:self'], context: 'qq-qzone',
                hints: { emphasis: 0.85, task_relevance: 0.7, novelty: 0.5 } });
        }
        catch (e) {
            this.log('warn', `QQ 说说发布后记忆落账失败（帖子已发出）：${errMsg(e)}`);
        }
    }
    // ---- 夜间自述：她写给自己的日记（自我感觉） ----
    // 与调度器同一节拍（无新定时器），每晚一次：21:00 后、还没进安静时段、当天没
    // 尝试过、宿主可用——四条全过才开写。材料只有当日事实稿 + 状态轨迹（summarizeDay），
    // 指令里立死「账本里没有的不许编」。产出经 isSelfNarrativeText 确定性判定：空 /
    // 跑题（无第一人称）→ 当晚作废、记 lastError、绝不重试轰炸（次日再写）；宿主不可
    // 用（回复 undefined）不算尝试，下一拍再看。成品双写互不牵连：core 记忆（与夜间
    // 巩固同一条写入路径，巩固照常把它当她自己的情节处理）+ self-narrative.jsonl
    // （面板读它），任一写失败不炸另一写、也不反噬调度。
    async narrativeTick() {
        const now = this.nowFn();
        const P = this.params.params;
        const dk = dayKey(now);
        if (!P.selfNarrativeEnabled)
            return;
        if (this.state.selfNarrative.lastDay === dk)
            return; // 一日一篇（含作废）：尝试过就不轰炸第二次
        if (now.getHours() < SELF_NARRATIVE_HOUR)
            return; // 21:00 前不写
        if (inQuietHours(P, now, this.sleepCtx()))
            return; // 入睡了就不写了（她的夜属于睡眠）
        if (!this.host.available())
            return; // 宿主不在：不算尝试，下一拍再看
        const summary = summarizeDay(this.state.needsDay && this.state.needsDay.date === dk ? this.state.needsDay : null, this.todayFacts(now));
        const prompt = buildSelfNarrativePrompt({ now, summary });
        let reply;
        try {
            reply = await this.host.sendTurn(SELF_NARRATIVE_CHAT_KEY, '忆枢 · 夜间自述', prompt, this.buildContext('owner'), { role: 'self', chat: SELF_NARRATIVE_CHAT_KEY });
        }
        catch (e) {
            this.state.selfNarrative.lastError = `自述注入失败：${errMsg(e)}`;
            this.saveState();
            this.log('warn', `QQ 夜间自述注入失败（下一拍再看）：${errMsg(e)}`);
            return;
        }
        if (reply === undefined)
            return; // 宿主会话不可用：同自习口径，不算尝试
        const text = typeof reply === 'string' ? reply.trim() : '';
        this.state.selfNarrative.lastDay = dk; // 无论成败，今晚到此为止
        if (!isSelfNarrativeText(text)) {
            this.state.selfNarrative.lastError = text ? '自述产出跑题（通篇没有第一人称），今晚作废' : '自述产出为空，今晚作废';
            this.saveState();
            this.log('info', `QQ 夜间自述作废：${this.state.selfNarrative.lastError}`);
            return;
        }
        this.state.selfNarrative.lastError = null;
        this.state.selfNarrative.lastText = text;
        this.state.selfNarrative.lastAt = now.toISOString();
        this.saveState();
        try {
            appendFileSync(join(this.dataDir, 'self-narrative.jsonl'), JSON.stringify({ day: dk, at: now.toISOString(), text }) + '\n');
        }
        catch (e) {
            this.log('warn', `QQ 夜间自述本地落盘失败（记忆那份照常写）：${errMsg(e)}`);
        }
        try {
            const selfUin = this.transport.botUin() || this.botInfo.uin || '';
            this.core.writeEvent({ summary: `${this.botNames()[0]}的夜间自述（${dk}）`, organ: 'qq', type: 'perception', actors: [selfUin ? `qq:${selfUin}` : 'qq:self'], context: 'self-narrative',
                payload_text: text,
                hints: { emphasis: 0.85, task_relevance: 0.7, novelty: 0.5 } });
        }
        catch (e) {
            this.log('warn', `QQ 夜间自述记忆落账失败（本地那份已落盘）：${errMsg(e)}`);
        }
        this.log('info', `QQ 夜间自述完成（${dk}）：${text.slice(0, 60)}`);
    }
    // ---- 技能习得环（Phase 1d）：发现 → 安全试用 → 验证 → 程序性沉淀 ----
    // 与调度器同一节拍（无新定时器）、零模型调用：探测与试用都是插件直调网关的确定性
    // 动作，不经她的会话。次序写死：开关 → 网关在线 → 发现（未探测的候选逐个探，探测
    // 不占试用名额）→ 试用（每日至多一次；安静时段/休息中不试）→ 点赞小动作（学会后
    // 才有资格，掷骰在护栏之后）。第 0 章边界见纯函数层节头：清单是代码常量、写类
    // 试用目标由 buildSkillTrialParams 在构造上写死主人、探测含糊的写类永不自动试。
    async callSkillGateway(action, params) {
        try {
            const data = await this.transport.call(action, params);
            return { ok: true, data };
        }
        catch (e) {
            return { ok: false, message: errMsg(e) };
        }
    }
    async skillsTick() {
        const now = this.nowFn();
        this.rollDays(now);
        const P = this.params.params;
        const rec = (skipped, fired = 0) => {
            this.state.skills.lastTick = { at: now.toISOString(), fired, skipped };
            this.saveState();
        };
        if (!P.skillsEnabled) {
            rec('skills-disabled');
            return;
        }
        if (!this.transport.isConnected()) {
            rec('skills-gateway-offline');
            return;
        }
        // 发现：未探测的候选逐个探。读类探测就是真调用一次（无副作用）；写类探测故意
        // 不带目标参数——要的是「参数报错」式的存在性回应，绝不在探测阶段碰任何人。
        let probedAny = false;
        for (const cand of SKILL_CANDIDATES) {
            if (cand.bootstrap)
                continue;
            const e = this.state.skills.byId[cand.id];
            if (!e || e.probe !== null)
                continue;
            const out = await this.callSkillGateway(cand.action, {});
            e.probe = classifyProbeOutcome(out);
            if (e.probe === 'ok' || e.probe === 'exists') {
                if (e.status === 'undiscovered')
                    e.status = 'discovered';
            }
            if (e.probe === 'missing' && !e.lastError)
                e.lastError = '网关不支持这个动作';
            probedAny = true;
        }
        if (probedAny)
            this.saveState();
        // 试用：安静时段（她睡着）与休息窗（她累了在歇）都不试——学技能不急这一晚。
        const quiet = inQuietHours(P, now, this.sleepCtx());
        const resting = !!this.state.drive.restUntil && new Date(this.state.drive.restUntil).getTime() > now.getTime();
        let fired = 0;
        if (!quiet && !resting) {
            const cand = pickSkillTrial(SKILL_CANDIDATES, this.state.skills.byId, now, this.state.skills.trialDay);
            if (cand)
                fired = (await this.runSkillTrial(cand, now)) ? 1 : 0;
        }
        // 点赞小动作：学会后才有的资格；安静时段不点（护栏先行，掷骰在后）。
        if (!quiet && (await this.maybeSkillLike(now)))
            fired += 1;
        rec(quiet ? 'skills-quiet-hours' : (resting ? 'skills-resting' : ''), fired);
    }
    // 一次试用：记账（trialDay 全局盖章、trials+1）→ 调网关 → 验证 → 学会则先落本地
    // 账、再经 core 同一条写入路径沉淀一条程序性记忆（hints 同说说/自述口径：这是器
    // 官的确定性记账，不是闲聊 utterance，必须落盘）。失败/未证实一律 +7 天退避，
    // 绝不连环重试。写类参数只经 buildSkillTrialParams（目标写死主人）。
    async runSkillTrial(cand, now) {
        const e = this.state.skills.byId[cand.id];
        if (!e)
            return false;
        const params = buildSkillTrialParams(cand, this.ownerUin());
        if (params === null) { // 写类但主人未配置：无处落点。只记原因，不盖 trialDay 章（配置改好随时可试）
            e.lastError = '未配置主人，写类试用无处落点';
            this.saveState();
            return false;
        }
        this.state.skills.trialDay = dayKey(now);
        e.trials += 1;
        e.lastTrialAt = now.toISOString();
        this.skillTrialId = cand.id;
        this.saveState();
        try {
            const out = await this.callSkillGateway(cand.action, params);
            if (!out.ok)
                throw new Error(out.message);
            if (!verifySkillResponse(cand, out.data)) {
                e.lastResult = 'unproven';
                e.lastError = '试用返回的形状对不上验证口径，暂不算学会';
                e.backoffUntil = new Date(now.getTime() + SKILL_TRIAL_BACKOFF_MS).toISOString();
                this.saveState();
                this.log('warn', `QQ 技能习得：${cand.title} 试用未证实（返回形状不符），一周后可再试`);
                return false;
            }
            e.status = 'learned';
            e.learnedAt = now.toISOString();
            e.lastResult = 'verified';
            e.lastError = null;
            e.backoffUntil = null;
            this.saveState();
            this.log('info', `QQ 技能习得：学会了「${cand.title}」（动作 ${cand.action}，第 ${e.trials} 次试用验证通过）`);
            try {
                const selfUin = this.transport.botUin() || this.botInfo.uin || '';
                this.core.writeEvent({ summary: `${this.botNames()[0]}学会了新技能：${cand.title}`, organ: 'qq', type: 'perception', actors: [selfUin ? `qq:${selfUin}` : 'qq:self'], context: 'skill-learned',
                    payload_text: `技能：${cand.title}（OneBot 动作 ${cand.action}，${cand.kind === 'read' ? '只读' : '写入'}）。${cand.description} 试用验证口径：${cand.verifyHint}`,
                    hints: { emphasis: 0.85, task_relevance: 0.7, novelty: 0.5 } });
            }
            catch (err) {
                this.log('warn', `QQ 技能习得：${cand.title} 已学会但记忆沉淀失败（本地账已落）：${errMsg(err)}`);
            }
            return true;
        }
        catch (err) {
            e.lastResult = 'failed';
            e.lastError = errMsg(err);
            e.backoffUntil = new Date(now.getTime() + SKILL_TRIAL_BACKOFF_MS).toISOString();
            this.saveState();
            this.log('warn', `QQ 技能习得：${cand.title} 试用失败（${e.lastError}），一周后可再试`);
            return false;
        }
        finally {
            this.skillTrialId = null;
        }
    }
    // 点赞小动作（已学会「给主人点赞」之后的唯一消费方）：每拍掷一次骰（skillLikeChancePerTick），
    // 护栏写死：只打主人、每天至多一次（likedDay 闸；安静时段在 skillsTick 已拦）。
    // 这是网关层的小动作、不经过任何聊天、不占用主动消息的任何名额与计数。
    async maybeSkillLike(now) {
        const P = this.params.params;
        const cand = SKILL_CANDIDATES.find((c) => c.id === 'owner-like');
        const e = cand ? this.state.skills.byId[cand.id] : undefined;
        if (!cand || !e || e.status !== 'learned')
            return false;
        if (this.state.skills.likedDay === dayKey(now))
            return false;
        const owner = this.ownerUin();
        if (!owner)
            return false;
        if (!(this.rngFn() < P.skillLikeChancePerTick))
            return false;
        const out = await this.callSkillGateway(cand.action, { user_id: idArg(owner), times: 1 });
        if (!out.ok) {
            e.lastError = `点赞没点出去：${out.message}`;
            this.saveState();
            return false;
        }
        this.state.skills.likedDay = dayKey(now);
        this.state.skills.likedCount += 1;
        this.saveState();
        this.log('info', `QQ 技能习得：顺手给主人点了个赞（累计 ${this.state.skills.likedCount} 次）`);
        return true;
    }
    // 内部会话判定（插件层自动捕获的排除线）：自习/写说说会话里注入的指令文本不是
    // 任何人说的话，不该以「谁跟她说了什么」的面貌落进情节记忆。按 state.sessions 里
    // 登记的内部会话 id 认（宿主返回的 id 可能带 session- 前缀，两边统一剥掉再比）。
    isInternalSession(sessionId) {
        const sid = String(sessionId || '');
        if (!sid)
            return false;
        const bare = (s) => s.replace(/^session-/, '');
        const study = this.state.sessions[LIFE_STUDY_CHAT_KEY];
        const qzone = this.state.sessions[QZONE_POST_CHAT_KEY];
        const narrative = this.state.sessions[SELF_NARRATIVE_CHAT_KEY];
        return (!!study && bare(study) === bare(sid)) || (!!qzone && bare(qzone) === bare(sid)) || (!!narrative && bare(narrative) === bare(sid));
    }
    async defaultIntents() {
        const out = [];
        const seen = new Set();
        const push = (personId, text, reason, extra) => {
            const txt = String(text || '').trim();
            if (!txt || !personId)
                return;
            let uin = '';
            try {
                const p = this.core.getPerson(String(personId));
                const alias = (p?.aliases || []).map((a) => String(a)).find((a) => a.startsWith('qq:'));
                if (alias)
                    uin = alias.slice(3);
            }
            catch { /* 解析不到就跳过这条意图 */ }
            if (!uin || seen.has(uin))
                return;
            seen.add(uin);
            out.push({ uin, text: txt, reason, ...(extra?.appointment ? { appointment: true } : {}), ...(extra?.category ? { category: extra.category } : {}), ...(extra?.prosId ? { prosId: extra.prosId } : {}) });
        };
        try {
            const dv = typeof this.core.driveView === 'function' ? this.core.driveView() : null;
            if (dv) {
                const prosById = new Map((dv.prospective || []).map((p) => [String(p?.pros_id || ''), p]));
                // ① 到期约定/预期记忆优先（时间点最硬，先占每人每 tick 的一个名额）：读 core 预期记忆的
                // 真实形状 {pros_id, content, trigger:{type:'time', spec:{at}}, category, person_id, status}。
                // 只接 time 触发（event/person/topic 的命中判定在 core driveTick）；本器官交付过的记
                // firedPros 防重（driveTick 未跑时 status 还停在 armed）；已被 driveTick 领走的（status
                // 变 fired）走下面意图分支按 ref 回连，不在这里重复。
                for (const pr of dv.prospective || []) {
                    if (!pr || (pr.status && pr.status !== 'armed'))
                        continue;
                    if (pr.trigger?.type !== 'time')
                        continue;
                    const at = pr.trigger?.spec?.at;
                    if (!at || Number.isNaN(new Date(at).getTime()) || new Date(at).getTime() > this.nowFn().getTime())
                        continue;
                    if (pr.pros_id && this.state.firedPros[String(pr.pros_id)])
                        continue;
                    const appt = isAppointmentIntent({ text: pr.content, category: pr.category });
                    push(pr.person_id, pr.content, appt ? '约定到期' : '预期记忆到期', { appointment: appt, category: pr.category ? String(pr.category) : undefined, prosId: pr.pros_id ? String(pr.pros_id) : undefined });
                }
                // ② core 意图：person_id 缺失时按 ref（pros_id）回连预期记忆找人；本器官已交付过的约定不再重发。
                for (const it of dv.intentions || []) {
                    if (it?.status && !['open', 'pending', 'active'].includes(String(it.status)))
                        continue;
                    let personId = it?.person_id || it?.person;
                    const fromPros = !personId && it?.ref ? prosById.get(String(it.ref)) : null;
                    if (fromPros)
                        personId = fromPros.person_id;
                    if (it?.ref && this.state.firedPros[String(it.ref)])
                        continue;
                    const appt = isAppointmentIntent(it) || (fromPros ? isAppointmentIntent({ text: fromPros.content, category: fromPros.category }) : false);
                    push(personId, it?.text || it?.summary || it?.title, '核心主动意图', { appointment: appt, category: it?.category ? String(it.category) : undefined, prosId: it?.ref ? String(it.ref) : undefined });
                }
                // ③ 开放环路跟进。
                for (const l of dv.loops || []) {
                    if (!l?.done)
                        push(l?.person_id, l?.text, '开放环路跟进');
                }
            }
        }
        catch (e) {
            this.log('warn', `QQ 主动意图读取失败：${errMsg(e)}`);
        }
        return out;
    }
    // ---------- 加权作息：器官侧账本（缓存 / 静态 shifts / 动态 defer / 合成注入面） ----------
    // 数据流（不新增任何定时器与拉取通道，全部寄生在既有调度 tick 与 status 上）：
    // proactiveTick 每拍 → refreshProspectiveCache（从 core driveView 顺手抄一份 armed
    // 时间型预期记忆）→ maintainSleepDefer（临场顺延）→ 各判定经 sleepCtx() 读账合成窗口。
    // shifts 按窗口起始日惰性算（ensureSleepShifts，指纹不变不重算、落盘、一夜不抖），
    // status() 也会触发同一路径，保证面板打开就看到今晚的作息与原因。
    sleepCtx(includeDefer = true) {
        return {
            shiftsFor: (k) => this.ensureSleepShifts(k),
            ...(includeDefer ? { deferFor: (k) => (this.state.sleepDefer && this.state.sleepDefer.dayKey === k ? this.state.sleepDefer.minutes : 0) } : {}),
        };
    }
    // 约定缓存刷新：只抄 armed + time 触发 + 时间可解析的条目（其余对作息无意义）；
    // driveView 取不到/抛错 → 保留旧缓存按旧账算（降级纪律），绝不因 core 打嗝清空。
    refreshProspectiveCache(now) {
        try {
            const dv = typeof this.core?.driveView === 'function' ? this.core.driveView() : null;
            if (!dv || !Array.isArray(dv.prospective))
                return;
            const items = [];
            for (const pr of dv.prospective) {
                if (!pr || (pr.status && pr.status !== 'armed'))
                    continue;
                if (pr.trigger?.type !== 'time')
                    continue;
                const at = pr.trigger?.spec?.at;
                if (!at || Number.isNaN(new Date(at).getTime()))
                    continue;
                items.push({ atISO: new Date(at).toISOString(), content: String(pr.content || '') });
            }
            const day = dayKey(now);
            // 内在生活的心情数据源：同一天的账上冒出新条目 = 刚有人把约定托付给她。
            // 只认同日新增（跨日首刷整表换新是日常对账，不算新托付，免得存量约定一起灌进来）。
            const ikey = (i) => `${i.atISO}|${i.content}`;
            const added = this.state.prospectiveCache.day === day
                ? items.filter((i) => !this.state.prospectiveCache.items.some((o) => ikey(o) === ikey(i)))
                : [];
            if (this.state.prospectiveCache.day !== day || JSON.stringify(this.state.prospectiveCache.items) !== JSON.stringify(items)) {
                this.state.prospectiveCache = { day, items };
                this.saveState();
            }
            for (let i = 0; i < added.length; i++)
                this.bumpNeeds({ kind: 'appointment' }, now);
        }
        catch { /* 保留旧缓存 */ }
    }
    // 静态 shifts 惰性计算：指纹 = 基础窗 + 当日清晨的约定/早起集合 + 兴趣/疲劳的
    // 「阈值状态」（攒满 3 条话题、学满当日课数——用布尔而非原始计数，指纹才不会被
    // 计数爬坡反复打翻；阈值翻转才重算，这也是「约定集合变化」的同族口径）。
    // 兴趣/疲劳只对「起始日就是今天」的窗口有意义（明天的课还没上、话题还没攒）。
    // 任何异常 → 返回 null，窗口合成自动回退纯漂移（降级纪律）。
    ensureSleepShifts(startDayKey) {
        const P = this.params.params;
        if (!P.sleepWeightsEnabled || !P.quietHoursEnabled)
            return null;
        try {
            const [y, mo, d] = startDayKey.split('-').map(Number);
            const startDay = new Date(y || 1970, (mo || 1) - 1, d || 1);
            const endOff = hmToMin(P.quietHoursStart) < hmToMin(P.quietHoursEnd) ? 0 : 1;
            const morning = extractMorningCommitments({ startDay, endDayOffset: endOff, prospective: this.state.prospectiveCache.items, wakeEvents: this.state.lifeWakeEvents });
            const isToday = startDayKey === dayKey(this.nowFn());
            const pending = isToday ? this.topics.pendingCount() : 0;
            const studyToday = isToday && this.state.life.day === startDayKey ? this.state.life.count : 0;
            const fingerprint = JSON.stringify({ s: P.quietHoursStart, e: P.quietHoursEnd, a: morning.appointments, w: morning.wakeEvents, i: pending >= SLEEP_INTEREST_TOPICS, f: P.lifeSessionsPerDay > 0 && studyToday >= P.lifeSessionsPerDay });
            const hit = this.state.sleepShifts[startDayKey];
            if (hit && hit.fingerprint === fingerprint)
                return hit;
            const shifts = computeSleepShifts({ dayKey: startDayKey, quietStart: P.quietHoursStart, quietEnd: P.quietHoursEnd, driftMin: sleepDriftMinutes(startDayKey), weightsEnabled: true, morningAppts: morning.appointments, morningWakeEvents: morning.wakeEvents, pendingTopicsCount: pending, studyTodayCount: studyToday, studyPerDay: P.lifeSessionsPerDay });
            const entry = { dayKey: startDayKey, startMin: shifts.startMin, endMin: shifts.endMin, factors: shifts.factors, computedAt: this.nowFn().toISOString(), fingerprint };
            const keep = new Set([-2, -1, 0, 1, 2].map((off) => dayKey(new Date(startDay.getTime() + off * 86400000)))); // 留 ±2 天：窗口合成一次枚举起始日 −1/0/+1 三天，留窄了相邻日会互相把缓存挤掉、反复重算写盘
            const next = {};
            for (const [k, v] of Object.entries(this.state.sleepShifts))
                if (keep.has(k))
                    next[k] = v;
            next[startDayKey] = entry;
            this.state.sleepShifts = next;
            this.saveState();
            return entry;
        }
        catch (e) {
            this.log('warn', `QQ 加权作息计算失败（回退纯浮动）：${errMsg(e)}`);
            return null;
        }
    }
    // 动态顺延维护（每拍）：窗口取「含 shifts、不含 defer」的版本算入睡点（防自喂）；
    // 最近一轮取全部会话 lastTurnAt 的最大值（谁在跟她说话都算「聊着呢」）。
    maintainSleepDefer(now) {
        const P = this.params.params;
        if (!P.sleepWeightsEnabled || !P.quietHoursEnabled) {
            if (this.state.sleepDefer) {
                this.state.sleepDefer = null;
                this.saveState();
            }
            return;
        }
        const w = effectiveQuietWindow(P, now, this.sleepCtx(false));
        if (!w) {
            if (this.state.sleepDefer) {
                this.state.sleepDefer = null;
                this.saveState();
            }
            return;
        }
        let lastTurnMs = null;
        for (const v of Object.values(this.state.lastTurnAt)) {
            const t = new Date(v).getTime();
            if (Number.isFinite(t) && (lastTurnMs === null || t > lastTurnMs))
                lastTurnMs = t;
        }
        const next = nextSleepDefer({ current: this.state.sleepDefer, startDayKey: w.startDayKey, windowStartAt: w.startAt, now, lastTurnAtMs: lastTurnMs, weightsEnabled: true });
        if (JSON.stringify(next) !== JSON.stringify(this.state.sleepDefer)) {
            this.state.sleepDefer = next;
            this.saveState();
        }
    }
    // ---------- 内在生活引擎：器官侧账本（推进 / 事件打点 / 状态白话） ----------
    // 数据流（不新增任何定时器与拉取通道）：proactiveTick 每拍 touchNeeds 按真实
    // 时间差补算；status() 与每轮聊天注入前同样先 touch——她开口之前先知道自己
    // 现在怎么样。needsCtx 的睡眠判定与作息共用同一个 sleepCtx，「她睡没睡」
    // 全器官一个口径。失败一律降级：推进/记账抛错 → 当作没这回事跳过本拍，
    // 绝不让内在状态算错拦住聊天与调度（与 ensureSleepShifts 同一纪律）。
    needsCtx() {
        const P = this.params.params;
        return {
            sleepingAt: (d) => {
                const w = effectiveQuietWindow(P, d, this.sleepCtx());
                return w && w.active ? { startMs: w.startAt.getTime(), endMs: w.endAt.getTime() } : null;
            },
            dayTypeAt: (d) => dayTypeOf(dayKey(d)),
        };
    }
    // 推进她的内在状态到 now（惰性结算）：未播种 → 按时段给种子初值落盘；已播种 →
    // advanceNeeds 按流逝补算（睡眠段由睡眠窗结算；进程重启跨夜醒来一次结清）。
    // 顺手维护醒来边账（最近醒来时刻，供 narration 的「赖床刚起」措辞判定）。
    // 开关关 → null（全短路）；任何异常 → null（本拍跳过）。
    touchNeeds(now) {
        if (!this.params.params.needsEnabled)
            return null;
        try {
            if (!this.state.needs) {
                this.state.needs = seedNeeds(now, dayTypeOf(dayKey(now)));
                this.state.needsMeta.wasSleeping = inQuietHours(this.params.params, now, this.sleepCtx());
                this.recordNeedsSample(now);
                this.saveState();
                return this.state.needs;
            }
            const from = new Date(this.state.needs.updatedAt).getTime();
            if (Number.isFinite(from) && now.getTime() > from) {
                const wasSleeping = inQuietHours(this.params.params, new Date(from), this.sleepCtx());
                this.state.needs = advanceNeeds(this.state.needs, from, now.getTime(), this.needsCtx());
                const sleepingNow = inQuietHours(this.params.params, now, this.sleepCtx());
                if (wasSleeping && !sleepingNow) {
                    const w = effectiveQuietWindow(this.params.params, new Date(from), this.sleepCtx());
                    this.state.needsMeta.lastWakeAt = w ? w.endAt.toISOString() : now.toISOString();
                }
                this.state.needsMeta.wasSleeping = sleepingNow;
                this.recordNeedsSample(now);
                this.saveState();
            }
            return this.state.needs;
        }
        catch (e) {
            this.log('warn', `QQ 内在状态推进失败（本拍跳过）：${errMsg(e)}`);
            return null;
        }
    }
    // 状态轨迹采样（自我感觉）：把推进后的当前值记进当日小时桶（跨日自动换新）。
    // 采样寄生在 touchNeeds 的落盘点上，不单独写盘、不新增任何节拍；采样本身抛错
    // 由 touchNeeds 的外层 try 兜住（本拍跳过），绝不反噬状态推进。
    recordNeedsSample(now) {
        if (!this.state.needs)
            return;
        this.state.needsDay = recordNeedsHour(this.state.needsDay, this.state.needs, dayKey(now), now.getHours());
    }
    // 活动事件打点：先推进到 now（事件记在推进后的状态上），再即时修正落盘。
    // 「跟主人聊得顺利」的心情增益有日封顶（needsMeta 记账，跨日自动换新计数）。
    bumpNeeds(ev, now) {
        if (!this.params.params.needsEnabled)
            return;
        try {
            const cur = this.touchNeeds(now);
            if (!cur)
                return;
            const dk = dayKey(now);
            let capLeft = Infinity;
            if (ev.kind === 'chat' && ev.owner && ev.smooth) {
                if (this.state.needsMeta.moodDay !== dk) {
                    this.state.needsMeta.moodDay = dk;
                    this.state.needsMeta.moodGain = 0;
                }
                capLeft = Math.max(0, 10 - this.state.needsMeta.moodGain);
            }
            const before = cur.mood;
            this.state.needs = applyNeedsEvent(cur, ev, capLeft);
            if (ev.kind === 'chat' && ev.owner && ev.smooth)
                this.state.needsMeta.moodGain += Math.max(0, this.state.needs.mood - before);
            this.saveState();
        }
        catch (e) {
            this.log('warn', `QQ 内在状态记账失败（跳过）：${errMsg(e)}`);
        }
    }
    // 她此刻的自身状态白话（进每轮语境的那一行）：touch 之后按突出项拼；
    // 状态平稳 / 开关关 / 推进失败 → ''（整行省略）。
    needsNarrationLine(now) {
        const n = this.touchNeeds(now);
        if (!n)
            return '';
        const lastWake = this.state.needsMeta.lastWakeAt ? new Date(this.state.needsMeta.lastWakeAt).getTime() : NaN;
        const justWoke = Number.isFinite(lastWake) && now.getTime() - lastWake >= 0 && now.getTime() - lastWake < 3600000;
        try {
            return needsNarration(n, { now, dayType: dayTypeOf(dayKey(now)), justWoke });
        }
        catch {
            return '';
        }
    }
    // 自知行（自我感觉）：此刻感受 + 今天过得怎么样，合成一句事实提示进语境。
    // 数据全从真账本拼：当前状态（touchNeeds）、当日轨迹（needsDay）、当日事实
    // （todayFacts）。needs 关着时 touchNeeds 给 null → 只剩事实口径；任何异常 →
    // ''（整行省略，降级纪律：自知行抛错绝不拦聊天）。
    selfAwarenessLineFor(now) {
        try {
            const n = this.touchNeeds(now);
            const dk = dayKey(now);
            const nd = this.state.needsDay && this.state.needsDay.date === dk ? this.state.needsDay : null;
            const lastWake = this.state.needsMeta.lastWakeAt ? new Date(this.state.needsMeta.lastWakeAt).getTime() : NaN;
            const justWoke = Number.isFinite(lastWake) && now.getTime() - lastWake >= 0 && now.getTime() - lastWake < 3600000;
            return selfAwarenessLine(n, nd, this.todayFacts(now), { now, dayType: dayTypeOf(dk), justWoke });
        }
        catch {
            return '';
        }
    }
    // 当日事实拼装（自我感觉）：夜间自述与自知行共用的客观账，全部取自既有 state
    // 计数与话题库（不新开账本；聊天轮数取 chatTurns 计数——lastTurnAt 只存最后一轮
    // 时刻、数不出轮数）。约定取 prospectiveCache 的 armed 内容（手头惦记的事）。
    todayFacts(now) {
        const dk = dayKey(now);
        const topicsToday = [...this.topics.pending(), ...this.topics.shared()]
            .filter((t) => { const ts = new Date(t.ts).getTime(); return Number.isFinite(ts) && dayKey(new Date(ts)) === dk; }).length;
        return {
            studyCount: this.state.life.day === dk ? this.state.life.count : 0,
            topicsLearned: topicsToday,
            topicsPending: this.topics.pendingCount(),
            meals: this.state.meals.day === dk ? this.state.meals.list.map((m) => ({ slot: m.slot, note: m.note })) : [],
            chatTurns: this.state.chatTurns.day === dk ? this.state.chatTurns.count : 0,
            proactiveCount: this.state.proactive.day === dk ? this.state.proactive.count : 0,
            appointments: this.state.prospectiveCache.items.map((i) => String(i.content || '').trim()).filter(Boolean).slice(0, 3),
            qzoneCount: this.state.qzone.day === dk ? this.state.qzone.count : 0,
            qzoneDraft: !!this.state.qzone.lastDraft && dayKey(new Date(this.state.qzone.lastDraft.at)) === dk,
        };
    }
    async proactiveTick() {
        const now = this.nowFn();
        this.rollDays(now);
        // 加权作息每拍记账：先刷新约定缓存（今晚 shifts 的数据源），再维护临场顺延。
        this.refreshProspectiveCache(now);
        this.maintainSleepDefer(now);
        // 内在生活每拍记账：把她的状态按真实流逝推进到此刻（睡了一夜就在这一拍结清）。
        this.touchNeeds(now);
        const rec = (skipped, fired = 0) => {
            this.state.proactive.lastTick = { at: now.toISOString(), fired, skipped };
            this.saveState();
            return { fired, skipped };
        };
        const P = this.params.params;
        let intents = [];
        try {
            intents = this.intentProvider ? await this.intentProvider() : await this.defaultIntents();
        }
        catch {
            return rec('intent-error');
        }
        // 自定早起事件（弹性作息）：先清过期事件；正处唤醒窗内、还没敲过的事件 → 合成一条
        // 「就这件事」的主人意图排到最前。事件只敲主人（她定的事是惦记着跟他分享/提醒，不是
        // 群发）；敲过盖 knockedAt 章，窗内后续 tick 不重敲（与约定 firedPros 同一防重纪律）。
        this.state.lifeWakeEvents = pruneWakeEvents(this.state.lifeWakeEvents, now);
        const owner = this.ownerUin();
        const wakeNow = activeWakeEvent(this.state.lifeWakeEvents, now);
        if (wakeNow && !wakeNow.knockedAt && owner) {
            intents = [{ uin: owner, text: `你自己定的早起事件到了：${wakeNow.label}`, reason: '自定早起事件', wake: true, wakeAt: wakeNow.at }, ...intents];
        }
        // 安静时段（像人包一）：普通主动整体压住；唯「约定」豁免——时间点是对方亲口定的，
        // 到点敲门是赴约不是打扰（defaultIntents 里约定的目标按 person_id 解析，收信人即提出者）。
        // 注意：豁免的只是安静时段这一道闸；主动试运行（proactiveDryRun）仍开着时约定也只落
        // 草稿不真发——端到端叫醒还需主人关掉主动试运行，那是运维开关，不在本包默认里动。
        const quiet = inQuietHours(P, now, this.sleepCtx());
        if (quiet && !intents.some((it) => isAppointmentIntent(it) || it.wake))
            return rec('quiet-hours');
        if (P.proactiveChatPerDay > 0 && this.state.proactive.count >= P.proactiveChatPerDay)
            return rec('daily-cap');
        let fired = 0;
        let quietSkipped = false;
        for (const it of intents) {
            if (P.proactiveChatPerDay > 0 && this.state.proactive.count >= P.proactiveChatPerDay)
                break;
            const uin = String(it?.uin || '');
            if (!uin || !this.whitelist.isUserAllowed(uin))
                continue; // 只找主人与用户白名单成员；群成员身份不算
            if (quiet && !isAppointmentIntent(it) && !it.wake) {
                quietSkipped = true;
                continue;
            } // 安静时段内普通意图本 tick 跳过（不算失败，下 tick 非安静时段再议）；早起事件意图只在自己的唤醒窗内存在，窗即豁免边界
            // 冷却与连续无回应护栏是「防唠叨」的，只管自发主动；约定是对方亲口托付的正事，同安静时段一样豁免——
            // 否则连着三个早上没在 QQ 里回话，第四天的叫醒就会被自己的护栏拦下（叫醒恰恰是最不该被拦的约定）。
            const appt = isAppointmentIntent(it) || !!it.wake; // 早起事件同约定：冷却/无回应护栏一并豁免（她为这事专门醒着，护栏拦下就白定了）
            const cdH = P.proactivePerPersonCooldownHours;
            const last = this.state.proactive.lastByUin[uin];
            if (!appt && cdH > 0 && last && now.getTime() - new Date(last).getTime() < cdH * 3600000)
                continue;
            const lim = P.proactiveUnansweredLimit;
            if (!appt && lim > 0 && (this.state.proactive.unanswered[uin] || 0) >= lim)
                continue; // 连续无回应护栏
            if (await this.fireProactive(uin, it, now)) {
                fired++;
                if (it.prosId) {
                    this.state.firedPros[it.prosId] = now.toISOString();
                    this.saveState();
                } // 约定/预期交付落账，防下 tick 重复敲门
                if (it.wake && it.wakeAt) {
                    const ev = this.state.lifeWakeEvents.find((e) => e.at === it.wakeAt);
                    if (ev) {
                        ev.knockedAt = now.toISOString();
                        this.saveState();
                    }
                } // 早起事件敲过落账：窗内不再重敲
            }
        }
        return rec(fired ? '' : quietSkipped ? 'quiet-hours' : 'no-eligible-intent', fired);
    }
    async fireProactive(uin, intent, now) {
        const chat = { kind: 'private', chatKey: `private:${uin}`, uin, groupId: '', title: `QQ 私聊 ${uin}` };
        const facet = this.facetFor(chat, uin);
        // 主动轮次同样带时间头：赴约时她得知道现在就是约定时刻，而不是半夜三更去叫人起床。
        const timeLine = this.params.params.timeSenseEnabled ? `${timeHeader(now, gapNote(this.state.lastTurnAt[chat.chatKey], now))}\n` : '';
        // 主动轮次同样带自身状态（内在生活）：她为什么这会儿想开口，多半和状态有关，别让她说出违和的话。
        const needsLine = this.needsNarrationLine(now);
        const awareLine = this.selfAwarenessLineFor(now);
        const ask = `${timeLine}${needsLine ? `（你现在的状态：${needsLine}）\n` : ''}${awareLine ? `（${awareLine}）\n` : ''}（这条是你主动发起的对话，对方没有先说话）缘由：${intent.reason || '想起对方了'}——${intent.text}\n请以${this.botNames()[0]}的身份，自然地给对方发一条 QQ 消息开头。只输出要发送的消息正文，简短、像真人，不要解释你在做什么。`;
        const draft = await this.host.sendTurn(chat.chatKey, chat.title, ask, this.buildContext(facet), { role: facet === 'owner' ? 'owner' : 'guest', chat: 'private' });
        if (draft === undefined) {
            this.log('info', 'QQ 主动消息跳过：宿主会话不可用');
            return false;
        }
        if (!draft)
            return false;
        const mode = await this.deliver(chat, draft, `（主动）${intent.text}`, 'proactive');
        if (mode === 'error')
            return false;
        // 内在生活：主动开口也是一轮聊天——想聊天的劲儿照样泄、跟主人聊顺利心情照样记。
        this.bumpNeeds({ kind: 'chat', owner: facet === 'owner', smooth: true }, now);
        this.state.proactive.count += 1;
        this.state.proactive.lastByUin[uin] = now.toISOString();
        this.state.lastTurnAt[chat.chatKey] = now.toISOString(); // 主动开口也算这个会话的上一轮（下轮间隔注记从这里起算）
        // 只有真发出去才计「无回应」；约定是对方托付的正事，不计入唠叨账（见 proactiveTick 的护栏豁免）
        if (mode === 'sent' && !isAppointmentIntent(intent) && !intent.wake)
            this.state.proactive.unanswered[uin] = (this.state.proactive.unanswered[uin] || 0) + 1;
        this.saveState();
        return true;
    }
    // 主动发送钩子（供后续 core 主动性调用）：同样过白名单与主动试运行，计数与护栏记账一致
    async sendProactiveTo(uin, text) {
        const target = String(uin || '');
        if (!target || !this.whitelist.isUserAllowed(target))
            return 'blocked';
        const now = this.nowFn();
        this.rollDays(now);
        const chat = { kind: 'private', chatKey: `private:${target}`, uin: target, groupId: '', title: `QQ 私聊 ${target}` };
        const mode = await this.deliver(chat, String(text || ''), '（主动钩子）', 'proactive');
        if (mode !== 'error') {
            this.state.proactive.count += 1;
            this.state.proactive.lastByUin[target] = now.toISOString();
            if (mode === 'sent')
                this.state.proactive.unanswered[target] = (this.state.proactive.unanswered[target] || 0) + 1;
            this.saveState();
        }
        return mode;
    }
    // ---------- 面板状态 ----------
    status() {
        const now = this.nowFn();
        this.rollDays(now);
        this.refreshProspectiveCache(now); // 面板打开就能看到今晚作息：约定缓存顺手刷新（与调度 tick 同一路径）
        const P = this.params.params;
        const sctx = this.sleepCtx();
        const ig = this.whitelist.ignoredStats();
        const lists = this.whitelist.lists();
        const mstats = this.media.stats();
        return {
            ready: true, enabled: true,
            connected: this.transport.isConnected(),
            hostAvailable: this.host.available(),
            bot: { uin: this.transport.botUin() || this.botInfo.uin || '', nickname: this.botInfo.nickname || '' },
            ownerUin: this.ownerUin(),
            dryRun: this.dryRun, proactiveDryRun: this.proactiveDryRun,
            groupPolicy: this.config.groupPolicy || 'mention-only',
            whitelist: { ownerUin: this.ownerUin(), users: lists.users, groups: lists.groups },
            ignored: { count: ig.count, distinct: ig.distinct, lastUin: ig.lastUin, lastAt: ig.lastAt, attempts: this.whitelist.ignoredList().slice(0, 50) },
            params: P, paramDefs: QQ_PARAM_DEFS,
            proactive: { day: this.state.proactive.day, count: this.state.proactive.count, cap: P.proactiveChatPerDay,
                unanswered: this.state.proactive.unanswered, lastTick: this.state.proactive.lastTick, inQuietHours: inQuietHours(P, now, sctx) },
            qzone: { enabled: P.qzoneEnabled, dryRun: P.qzoneDryRun, chance: qzoneEffectiveChance({ params: P, boosted: qzoneHasFreshMaterial({ life: this.state.life, pendingTopics: this.topics.pendingCount(), now }) }), boosted: qzoneHasFreshMaterial({ life: this.state.life, pendingTopics: this.topics.pendingCount(), now }), todayCount: this.state.qzone.count, lastAt: this.state.qzone.lastAt, lastTid: this.state.qzone.lastTid,
                ...(this.state.qzone.lastDraft ? { lastDraft: this.state.qzone.lastDraft.text, lastDraftAt: this.state.qzone.lastDraft.at } : {}),
                lastError: this.state.qzone.lastError, lastTick: this.state.qzone.lastTick,
                postsToday: this.state.qzone.count, perDay: P.qzonePostsPerDay, minIntervalHours: P.qzoneMinIntervalHours },
            avatar: { intervalDays: P.avatarChangeIntervalDays, pendingOrgan: true },
            media: mstats.media, stickers: { count: mstats.stickers.count, collected: this.stickersLib.collected(), tagged: this.stickersLib.tagged(), sent: this.state.stickers.sent, sendEnabled: P.stickerSendEnabled, cooldownMinutes: P.stickerCooldownMinutes },
            vision: { enabled: P.visionEnabled, mode: this.visionMode(), stickerCollect: P.stickerCollectEnabled, caption: P.visionCaptionEnabled, gifFrames: P.visionGifFramesEnabled },
            voice: { ...this.voice.stats(), enabled: P.voiceTranscribeEnabled, eventTag: P.voiceEventTagEnabled, voiceprintEnabled: P.voiceprintEnabled, voiceprint: this.voiceprint.stats() },
            human: { timeSense: P.timeSenseEnabled, faces: P.faceEnabled, chunking: P.replyChunkingEnabled },
            life: { enabled: P.lifeEnabled, todayCount: this.state.life.count, lastAt: this.state.life.lastAt, pendingTopics: this.topics.pendingCount(),
                pendingTopicTexts: this.topics.pending().map((t) => t.text),
                nextDueHint: lifeNextDueHint({ params: P, now, life: this.state.life, wakeEvents: this.state.lifeWakeEvents, sleepCtx: sctx }),
                roster: lifeRoster({ params: P, qzoneToday: this.state.qzone.count, qzoneLastDraft: this.state.qzone.lastDraft?.text ?? null, lifeToday: this.state.life.count }) },
            sleep: (() => {
                const w = effectiveQuietWindow(P, now, sctx);
                const upcoming = pruneWakeEvents(this.state.lifeWakeEvents, now);
                const entry = w ? (this.state.sleepShifts[w.startDayKey] ?? null) : null;
                return {
                    enabled: P.quietHoursEnabled,
                    baseWindow: { start: P.quietHoursStart, end: P.quietHoursEnd },
                    tonightEffective: w ? { start: w.start, end: w.end } : null,
                    driftMin: w ? w.driftMin : 0,
                    inQuietNow: inQuietHours(P, now, sctx),
                    // 加权作息（静态层）：今晚这一窗的偏移账与逐项原因；加权关/暂无账 → null（面板回退只显示浮动）。
                    shifts: entry && P.sleepWeightsEnabled ? { startMin: entry.startMin, endMin: entry.endMin, factors: entry.factors.map((f) => ({ key: f.key, label: f.label, startMin: f.startMin, endMin: f.endMin, note: f.note })) } : null,
                    // 加权作息（动态层）：今晚已临场顺延的分钟数（属于今晚这一窗才报，别窗的账不串）。
                    deferMin: this.state.sleepDefer && w && this.state.sleepDefer.dayKey === w.startDayKey ? this.state.sleepDefer.minutes : 0,
                    wakeActive: activeWakeEvent(this.state.lifeWakeEvents, now)?.label ?? null,
                    wakeEvents: upcoming.map((e) => ({ at: e.at, label: e.label, knocked: !!e.knockedAt })),
                };
            })(),
            // 内在生活引擎：她现在的状态（面板「她现在的状态」卡的数据源）。打开面板先
            // touch 一次，数字永远是此刻的；开关关 → enabled=false、数值 null（旧账不展示）。
            needs: (() => {
                const n = this.touchNeeds(now);
                const ndk = dayKey(now);
                const ndt = dayTypeOf(ndk);
                const lastWake = this.state.needsMeta.lastWakeAt ? new Date(this.state.needsMeta.lastWakeAt).getTime() : NaN;
                const justWoke = Number.isFinite(lastWake) && now.getTime() - lastWake >= 0 && now.getTime() - lastWake < 3600000;
                return {
                    enabled: P.needsEnabled,
                    energy: n ? Math.round(n.energy) : null,
                    sleepiness: n ? Math.round(n.sleepiness) : null,
                    hunger: n ? Math.round(n.hunger) : null,
                    boredom: n ? Math.round(n.boredom) : null,
                    social: n ? Math.round(n.social) : null,
                    mood: n ? Math.round(n.mood) : null,
                    dayType: ndt,
                    dayTypeLabel: DAY_TYPE_LABEL[ndt],
                    holidayName: holidayNameOf(ndk),
                    narration: n ? needsNarration(n, { now, dayType: ndt, justWoke }) : '',
                    mealsToday: this.state.meals.day === ndk ? this.state.meals.list.map((m) => ({ at: m.at, slot: m.slot, note: m.note })) : [],
                    restUntil: this.state.drive.restUntil && new Date(this.state.drive.restUntil).getTime() > now.getTime() ? this.state.drive.restUntil : null,
                    driveStudyToday: this.state.drive.day === ndk ? this.state.drive.studyCount : 0,
                    lastTick: this.state.drive.lastTick,
                };
            })(),
            // 自我感觉：自知行（与聊天语境里注入的是同一句）+ 自述账（今晚写没写、最近一篇、最近一次没写成的原因）。
            self: (() => {
                const sn = this.state.selfNarrative;
                const dkN = dayKey(now);
                return {
                    narrationLine: this.selfAwarenessLineFor(now),
                    narrativeToday: !!sn.lastAt && dayKey(new Date(sn.lastAt)) === dkN,
                    lastNarrative: sn.lastText ? { day: sn.lastAt ? dayKey(new Date(sn.lastAt)) : '', text: sn.lastText } : null,
                    lastError: sn.lastError,
                };
            })(),
            // 技能习得环：清单（代码常量）逐项带进度账；面板「她的生活 · 技能习得」卡的数据源。
            skills: (() => {
                const sk = this.state.skills;
                const dkS = dayKey(now);
                return {
                    enabled: P.skillsEnabled,
                    likeChancePerTick: P.skillLikeChancePerTick,
                    likedToday: sk.likedDay === dkS,
                    likedCount: sk.likedCount,
                    lastTick: sk.lastTick,
                    list: SKILL_CANDIDATES.map((c) => {
                        const e = sk.byId[c.id];
                        return {
                            id: c.id, title: c.title, action: c.action, kind: c.kind, description: c.description,
                            status: e ? e.status : 'undiscovered',
                            statusLabel: skillStatusLabel(e, this.skillTrialId === c.id),
                            probe: e ? e.probe : null,
                            trials: e ? e.trials : 0,
                            learnedAt: e ? e.learnedAt : null,
                            lastTrialAt: e ? e.lastTrialAt : null,
                            backoffUntil: e ? e.backoffUntil : null,
                            lastError: e ? e.lastError : null,
                            note: e ? e.note : '',
                        };
                    }),
                };
            })(),
            dryRunDrafts: this.readDryRunDrafts(20),
            recentIngested: this.recentIngested.slice(0, 20),
            inbox: this.listInbox().map((b) => ({ chatKey: b.chatKey, kind: b.kind, count: b.count })),
        };
    }
}
export function startQqOrgan(deps) {
    const organ = new QqOrgan(deps);
    organ.start();
    return organ;
}
