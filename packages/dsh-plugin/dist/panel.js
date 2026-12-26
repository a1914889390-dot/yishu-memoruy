// 忆枢 · DSH 插件面板（宿主半边）：让记忆在 DeepSeek Harness 里面就能看，不必切出去开本体面板。
// 结构参考 Aurabot（aureth-labs/dsh-aurabot-qq）的双半划分与 dsh-qq 的双通道设置页做法：
//   通道① 宿主 Web 路由：ctx.webServer.register({ kind:'prefix', path:'/yishu' }) —— 面板与 DSH 同源，
//          在 DSH 的 Web/桌面界面里直接打开 /yishu（宿主自带浏览器会话认证，本面板再叠一层令牌）。
//   通道② 回退本地服务：宿主没有 webServer（或注入晚到）时，插件自起 127.0.0.1:<panelPort>（默认 18768）。
//          客户端先探①、失败走②，与生态既有做法一致；两条都断时本体面板（18765）永远可用，不依赖平台。
// 定位：只读观察 + 一个受控写面。记忆类写操作（改参 / 巩固落盘 / 器官启停 / 解封）仍走本体管理面板——
// 那边的每次写都经 core 落审计（actor=panel），治理口径不双轨。唯一例外是 QQ 页：白名单与 QQ 参数由
// 用户拍板统一在本页管理（端点全部在令牌之后，参数在器官层再过硬上限钳制；与主人私聊命令共用同一存储）。
// 令牌与本体面板共用：环境变量 YISHU_PANEL_TOKEN 优先，
// 否则数据目录 panel.token（缺失时生成，0600），两个面板一把钥匙。
// 全部注册动作做特性检测 + try/catch：面板起不来只是少一个观察窗，绝不影响记忆工具与本体。
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
// 原子落盘（批2 / 审计 A2）：同目录临时文件写完再 rename 覆盖，写一半崩溃不留半截档。
let atomicTmpSeq = 0;
function writeFileAtomicSync(file, data, opts) {
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${(atomicTmpSeq += 1)}`;
    try {
        writeFileSync(tmp, data, opts);
        renameSync(tmp, file);
    }
    catch (e) {
        try {
            unlinkSync(tmp);
        }
        catch { /* 忽略 */ }
        throw e;
    }
}
function safeEqual(a, b) {
    if (!a || !b || a.length !== b.length)
        return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++)
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
}
function resolveToken(opts) {
    if (opts.panelToken)
        return opts.panelToken;
    const env = process.env.YISHU_PANEL_TOKEN;
    if (env)
        return env;
    const file = join(opts.dataDir, 'panel.token');
    try {
        if (existsSync(file))
            return readFileSync(file, 'utf8').trim();
        const t = randomBytes(24).toString('hex');
        writeFileAtomicSync(file, t + '\n', { mode: 0o600 });
        try {
            chmodSync(file, 0o600);
        }
        catch { /* 个别平台忽略 */ }
        return t;
    }
    catch {
        return '';
    }
}
function sendJson(res, code, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(body);
}
// 只读 API：端点与本体面板同名同形（/api/overview 等），前端渲染逻辑与本体面板保持同一口径。
function routeApi(core, path, url, res) {
    const need = (fn) => {
        if (typeof fn === 'function')
            return true;
        sendJson(res, 501, { error: '当前 core 不支持该视图（版本较旧）' });
        return false;
    };
    if (path === '/api/overview') {
        if (!need(core.overview))
            return;
        const ov = core.overview();
        try {
            ov.event_queue = typeof core.busStats === 'function' ? core.busStats() : null;
        }
        catch {
            ov.event_queue = null;
        }
        return sendJson(res, 200, ov);
    }
    if (path === '/api/events') {
        if (!need(core.listEvents))
            return;
        return sendJson(res, 200, core.listEvents({ q: url.searchParams.get('q') || undefined,
            limit: Number(url.searchParams.get('limit') || 50), offset: Number(url.searchParams.get('offset') || 0) }));
    }
    if (path === '/api/facts') {
        if (!need(core.listFacts))
            return;
        return sendJson(res, 200, core.listFacts({ status: url.searchParams.get('status') || 'all', q: url.searchParams.get('q') || undefined }));
    }
    if (path === '/api/people') {
        const items = (core.store?.listPeople?.() || []).map((p) => ({ ...p,
            sealed: typeof core.isSealed === 'function' ? core.isSealed('person', p.person_id) : false }));
        return sendJson(res, 200, { items });
    }
    if (path === '/api/persona') {
        if (!need(core.personaOverview))
            return;
        return sendJson(res, 200, core.personaOverview());
    }
    if (path === '/api/state') {
        if (!need(core.stateView))
            return;
        return sendJson(res, 200, core.stateView());
    }
    if (path === '/api/drive') {
        if (!need(core.driveView))
            return;
        return sendJson(res, 200, core.driveView());
    }
    if (path === '/api/inner') {
        if (!need(core.innerView))
            return;
        return sendJson(res, 200, core.innerView());
    }
    if (path === '/api/organs') {
        if (!need(core.readRegistry))
            return;
        return sendJson(res, 200, core.readRegistry());
    }
    if (path === '/api/audit') {
        if (!need(core.listAudit))
            return;
        return sendJson(res, 200, core.listAudit({ limit: Number(url.searchParams.get('limit') || 100) }));
    }
    return sendJson(res, 404, { error: 'not found' });
}
function readJsonBody(req) {
    return new Promise((resolve) => {
        if (typeof req.on !== 'function') {
            resolve({});
            return;
        }
        let s = '';
        let done = false;
        const fin = () => { if (done)
            return; done = true; try {
            resolve(JSON.parse(s || '{}'));
        }
        catch {
            resolve({});
        } };
        req.on('data', (c) => { s += String(c); if (s.length > 65536)
            s = s.slice(0, 65536); });
        req.on('end', fin);
        req.on('error', fin);
    });
}
// QQ 页写端点（令牌之后才会走到这里）：白名单增删 / 被忽略一键转白 / 试运行开关 / 参数保存。
// 参数在器官层再过一遍硬上限钳制，面板传什么都越不过界。
function routeQqPost(qq, path, body, res) {
    const kind = body?.kind === 'group' ? 'group' : 'user';
    const id = String(body?.id || '');
    if (path === '/api/qq/dryrun')
        return sendJson(res, 200, qq.setDryRun(!!body?.enabled));
    if (path === '/api/qq/proactive-dryrun')
        return sendJson(res, 200, qq.setProactiveDryRun(!!body?.enabled));
    if (path === '/api/qq/whitelist') {
        const r = body?.action === 'remove' ? qq.whitelistRemove(kind, id) : qq.whitelistAdd(kind, id);
        return sendJson(res, r && r.ok === false ? 400 : 200, r);
    }
    if (path === '/api/qq/promote') {
        const r = qq.promoteIgnored(kind, id);
        return sendJson(res, r && r.ok === false ? 400 : 200, r);
    }
    if (path === '/api/qq/params')
        return sendJson(res, 200, qq.setParams(body?.params || {}));
    if (path === '/api/qq/muse-send') {
        if (typeof qq.museSend !== 'function')
            return sendJson(res, 404, { error: 'not found' });
        return sendJson(res, 200, qq.museSend(body?.text, body?.clientMsgId));
    }
    if (path === '/api/qq/muse-read') {
        if (typeof qq.museRead !== 'function')
            return sendJson(res, 404, { error: 'not found' });
        return sendJson(res, 200, qq.museRead(body?.cursor, body?.ack));
    }
    if (path === '/api/qq/expr-test') {
        // 影子渲染端点（包四期1 第一片的验收面）：收一张意图卡、回渲染结果与计数——
        // 只渲染，永不经 deliver 发送。主链翻转不在此端点，证据齐后由主线另行放行。
        if (typeof qq.exprTestRender !== 'function')
            return sendJson(res, 404, { error: 'not found' });
        qq.exprTestRender(body?.card).then((r) => sendJson(res, 200, r)).catch((e) => sendJson(res, 500, { ok: false, error: String(e?.message || e) }));
        return;
    }
    return sendJson(res, 404, { error: 'not found' });
}
// ================= 人物页（Phase 2）：core 人物数据 + QQ 聊天侧统计的只读视图组装 =================
// 单一大脑纪律：本节只做视图组装——好感度、关系面、情节、约定全部读 core 的现成口径
// （core.personDetail / core.driveView / core.listEvents），QQ 侧只读器官 status() 里既有的
// 逐会话 lastTurnAt 账（器官只把旧账摊开，不新开账本）。不新建人物存储、不复制第二份好感度
// 数字；core 没有的数据（逐人首次聊天、逐人总轮数）如实留空，面板显示「暂无」，绝不编造。
// 好感度分带阈值与 core 的 affinityBand 对齐（40/60/80 三条线），只换更白话的标签：
// <40 生疏 / 40–59 普通 / 60–79 亲近 / ≥80 很亲；基准 50 落在「普通」。
export function affinityBandLabel(v) {
    if (typeof v !== 'number' || !Number.isFinite(v))
        return null;
    if (v >= 80)
        return '很亲';
    if (v >= 60)
        return '亲近';
    if (v >= 40)
        return '普通';
    return '生疏';
}
export const PEOPLE_IDENTITY_LABEL = { owner: '主人', bot: '她自己', qq: 'QQ 联系人', core: '人物页' };
// 身份判定：主人 = QQ 器官报的主人号对应的人物页（无 QQ 时退回 relation 含「主人」）；
// 她自己 = 机器人号对应的人物页（若 core 里真有她的人物页）；其余 qq_* 是 QQ 联系人。
export function personIdentity(p, ownerUin, botUin) {
    const pid = String(p?.person_id || '');
    if (botUin && pid === `qq_${botUin}`)
        return 'bot';
    if (ownerUin ? pid === `qq_${ownerUin}` : /主人/.test(String(p?.relation || '')))
        return 'owner';
    if (pid.startsWith('qq_'))
        return 'qq';
    return 'core';
}
// 关系面一句话：与 core compilePersonaPrompt 同一套措辞（同源同口径，不另编一套说法）。
export function facetSentence(f) {
    if (!f || f.sealed || !f.person_id)
        return '';
    const band = (v, hi, mid, lo) => (v >= 0.66 ? hi : v >= 0.4 ? mid : lo);
    const wp = band(typeof f.warmth === 'number' ? f.warmth : 0.5, '更热情主动，多关心对方近况', '保持平常的友好', '保持礼貌距离，公事公办');
    const dp = band(typeof f.directness === 'number' ? f.directness : 0.5, '可以直言提醒，不必绕弯', '正常表达即可', '说话留余地、更委婉');
    const fp = band(typeof f.formality === 'number' ? f.formality : 0.5, '注意场合与分寸，用语正式些', '语气自然即可', '可以随意些，不用端着');
    return `面对${f.address || f.name || ''}（${f.relation || '联系人'}，好感度 ${f.affinity ?? '—'}）：${wp}，${dp}，${fp}。`;
}
// 人物列表视图：主人置顶、她自己第二、其余按最近互动倒序（无记录垫底、同刻按名字）。
// 她自己在 core 里没有人物页时合成一张纯展示卡（synthetic：无好感度账、不可点开详情）。
export function buildPeopleListView(input) {
    const people = Array.isArray(input?.people) ? input.people : [];
    const ownerUin = String(input?.ownerUin || '');
    const bot = input?.bot || null;
    const botUin = String(bot?.uin || '');
    const sealedOf = typeof input?.sealedOf === 'function' ? input.sealedOf : () => false;
    const eventCountOf = typeof input?.eventCountOf === 'function' ? input.eventCountOf : () => null;
    const qqLastChatOf = typeof input?.qqLastChatOf === 'function' ? input.qqLastChatOf : () => null;
    const cards = people.map((p) => {
        const pid = String(p?.person_id || '');
        const identity = personIdentity(p, ownerUin, botUin);
        const aff = typeof p?.affinity === 'number' ? p.affinity : null;
        return {
            person_id: pid, name: p?.name || pid, relation: p?.relation || '', identity,
            identityLabel: PEOPLE_IDENTITY_LABEL[identity] || identity,
            affinity: aff, band: affinityBandLabel(aff), affinityFrozen: !!p?.affinity_frozen,
            sealed: !!sealedOf(pid),
            lastInteractionAt: p?.last_interaction_at || qqLastChatOf(pid) || null,
            interactionCount: eventCountOf(pid),
            createdAt: p?.created_at || null,
            synthetic: false,
        };
    });
    let botCard = null;
    if (botUin && !cards.some((c) => c.identity === 'bot')) {
        botCard = { person_id: null, name: bot?.nickname || '大肥鱼', relation: '她自己', identity: 'bot',
            identityLabel: PEOPLE_IDENTITY_LABEL.bot, affinity: null, band: null, affinityFrozen: false, sealed: false,
            lastInteractionAt: null, interactionCount: null, createdAt: null, synthetic: true };
    }
    const owners = cards.filter((c) => c.identity === 'owner');
    const bots = cards.filter((c) => c.identity === 'bot');
    const rest = cards.filter((c) => c.identity !== 'owner' && c.identity !== 'bot');
    rest.sort((a, b) => String(b.lastInteractionAt || '').localeCompare(String(a.lastInteractionAt || ''))
        || String(a.name).localeCompare(String(b.name)));
    return { items: [...owners, ...bots, ...(botCard ? [botCard] : []), ...rest],
        ownerUin: ownerUin || null, botUin: botUin || null };
}
// 人物详情视图：入参 detail = core.personDetail() 的原样返回（本函数只做裁剪/换算，不改口径）。
// 好感度走势只认 affinity.jsonl 流水：kind/mode 为 trust 的是信任账、剔除；流水为空 → 走势留空。
export function buildPersonDetailView(input) {
    const d = input?.detail || {};
    const p = d.person || {};
    const now = input?.now ? new Date(input.now) : new Date();
    const ledger = Array.isArray(d.affinity_ledger) ? d.affinity_ledger : [];
    const affEntries = ledger.filter((e) => e && e.kind !== 'trust' && e.mode !== 'trust');
    const last = affEntries[0] || null; // personDetail 的流水已按时间倒序
    const since = now.getTime() - 30 * 86400000;
    const inWindow = affEntries.filter((e) => { const t = new Date(e?.ts || 0).getTime(); return Number.isFinite(t) && t >= since; });
    const net30d = affEntries.length
        ? Math.round(inWindow.reduce((s, e) => s + (Number(e?.delta_applied) || 0), 0) * 10) / 10
        : null;
    const f = d.facet;
    let facet = null;
    if (f && f.sealed)
        facet = { sealed: true };
    else if (f && f.person_id) {
        facet = { sealed: false, relation: f.relation || p.relation || '', address: f.address || p.name || '',
            sentence: facetSentence(f),
            warmth: typeof f.warmth === 'number' ? f.warmth : null,
            directness: typeof f.directness === 'number' ? f.directness : null,
            formality: typeof f.formality === 'number' ? f.formality : null,
            humorCap: typeof f.humor_cap === 'number' ? f.humor_cap : null,
            topicPreferences: Array.isArray(f.topic_preferences) ? f.topic_preferences : [],
            clarifyFirst: !!f.clarify_first };
    }
    const episodes = (Array.isArray(d.recent_events) ? d.recent_events : []).slice(0, 10)
        .map((e) => ({ at: e?.event_at || e?.recorded_at || '', summary: String(e?.summary || '') }));
    const appointments = (Array.isArray(input?.appointments) ? input.appointments : [])
        .map((a) => ({ content: String(a?.content || ''),
        at: a?.trigger?.type === 'time' ? (a?.trigger?.spec?.at || null) : null,
        triggerType: a?.trigger?.type || '', createdAt: a?.created_at || null }));
    const aff = typeof p.affinity === 'number' ? p.affinity : null;
    const identity = String(input?.identity || 'core');
    return {
        person_id: String(p.person_id || ''), name: p.name || String(p.person_id || ''),
        aliases: Array.isArray(p.aliases) ? p.aliases : [], relation: p.relation || '',
        identity, identityLabel: PEOPLE_IDENTITY_LABEL[identity] || identity,
        sealed: !!d.sealed, tier: p.tier || '', createdAt: p.created_at || null,
        affinity: { value: aff, band: affinityBandLabel(aff), frozen: !!p.affinity_frozen,
            trust: typeof d.trust_value === 'number' ? d.trust_value : null,
            lastChange: last ? { delta: typeof last.delta_applied === 'number' ? last.delta_applied : null,
                reason: last.reason || (last.mode === 'drift' ? '长期无互动自动回落' : last.mode === 'set' ? '主人改定' : ''),
                at: last.ts || '', valueAfter: typeof last.value_after === 'number' ? last.value_after : null } : null,
            net30d, ledgerCount: affEntries.length },
        facet, episodes, appointments,
        qq: { lastChatAt: input?.qqLastChatAt || null },
    };
}
// 人物页端点（令牌校验在 handler 里统一做完才走到这里）：列表 + 详情，全部只读。
function routePeopleView(core, qq, path, url, res) {
    const store = core?.store;
    if (!store || typeof store.listPeople !== 'function' || typeof core.personDetail !== 'function') {
        return sendJson(res, 501, { error: '当前 core 不支持人物视图（版本较旧）' });
    }
    let qs = null;
    try {
        qs = qq && typeof qq.status === 'function' ? qq.status() : null;
    }
    catch {
        qs = null;
    }
    const ownerUin = String(qs?.ownerUin || '');
    const bot = qs?.bot || null;
    const lastChatMap = (qs?.people && qs.people.lastChatAtByPerson) || {};
    const sealedOf = (pid) => {
        try {
            if (typeof core.isSealed === 'function')
                return !!core.isSealed('person', pid);
            if (typeof store.isSealed === 'function')
                return !!store.isSealed('person', pid);
        }
        catch { /* 封存判定失败按未封存展示，与 /api/people 旧口径一致 */ }
        return false;
    };
    const eventCountOf = (pid) => {
        try {
            return typeof core.listEvents === 'function' ? core.listEvents({ person: pid, limit: 1 }).total : null;
        }
        catch {
            return null;
        }
    };
    if (path === '/api/people-view') {
        return sendJson(res, 200, buildPeopleListView({ people: store.listPeople(), ownerUin, bot,
            sealedOf, eventCountOf, qqLastChatOf: (pid) => lastChatMap[pid] || null }));
    }
    const id = String(url.searchParams.get('id') || '');
    const detail = id ? core.personDetail(id) : null;
    if (!detail)
        return sendJson(res, 404, { error: '人物不存在' });
    let appointments = [];
    try {
        if (typeof core.driveView === 'function') {
            const dv = core.driveView();
            appointments = (dv?.prospective || []).filter((a) => a && a.person_id === detail.person.person_id && a.status === 'armed');
        }
    }
    catch {
        appointments = [];
    }
    const identity = personIdentity(detail.person, ownerUin, String(bot?.uin || ''));
    return sendJson(res, 200, buildPersonDetailView({ detail, identity, appointments,
        qqLastChatAt: lastChatMap[detail.person.person_id] || null, now: new Date() }));
}
export function createPanelHandler(core, token, routePath, qq) {
    return (req, res) => {
        try {
            const url = new URL(req.url || '/', 'http://127.0.0.1');
            let path = url.pathname;
            if (path === routePath)
                path = '/';
            else if (path.startsWith(routePath + '/'))
                path = path.slice(routePath.length);
            if (req.method === 'GET' && (path === '/' || path === '/index.html')) {
                res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
                res.end(PANEL_HTML);
                return;
            }
            if (!path.startsWith('/api/')) {
                sendJson(res, 404, { error: 'not found' });
                return;
            }
            // A11（审计）：本面板前端只用请求头传令牌、无裸链接下载场景，查询
            // 参数令牌通道直接移除——令牌不再进 URL/历史/日志。
            const given = String(req.headers['x-yishu-token'] || '');
            if (!safeEqual(given, token)) {
                sendJson(res, 401, { error: '未授权：缺少或错误的面板令牌（与本体面板共用 data/panel.token）' });
                return;
            }
            if (req.method === 'GET') {
                if (path === '/api/qq') {
                    if (!qq) {
                        sendJson(res, 501, { error: 'QQ 器官未启用' });
                        return;
                    }
                    return sendJson(res, 200, qq.status());
                }
                if (path === '/api/people-view' || path === '/api/person-view') {
                    routePeopleView(core, qq, path, url, res);
                    return;
                }
                routeApi(core, path, url, res);
                return;
            }
            if (req.method === 'POST' && qq && path.startsWith('/api/qq/')) {
                void readJsonBody(req).then((body) => {
                    try {
                        routeQqPost(qq, path, body, res);
                    }
                    catch (e) {
                        try {
                            sendJson(res, 500, { error: String(e?.message || e) });
                        }
                        catch { /* 响应已坏 */ }
                    }
                });
                return;
            }
            sendJson(res, 405, { error: 'DSH 插件面板为只读观察窗（QQ 页的白名单/参数为唯一写面）；其余写操作请用本体管理面板（127.0.0.1:18765）' });
        }
        catch (e) {
            try {
                sendJson(res, 500, { error: String(e?.message || e) });
            }
            catch { /* 响应已坏，放弃 */ }
        }
    };
}
export function startDshPanel(opts) {
    const routePath = opts.routePath || '/yishu';
    const port = typeof opts.panelPort === 'number' ? opts.panelPort : 18768;
    const delay = typeof opts.fallbackDelayMs === 'number' ? opts.fallbackDelayMs : 1500;
    const token = resolveToken(opts);
    const handler = createPanelHandler(opts.core, token, routePath, opts.qq);
    let isRouted = false;
    let fbPort = 0;
    const tryRoute = () => {
        if (isRouted)
            return true;
        try {
            const ws = opts.ctx?.webServer;
            if (ws && typeof ws.register === 'function') {
                ws.register({ kind: 'prefix', path: routePath, handler });
                isRouted = true;
                opts.log('info', `DSH 面板已挂到宿主路由 ${routePath}（在 DSH 界面打开 ${routePath} 即可，只读）`);
                return true;
            }
        }
        catch (e) {
            opts.log('warn', `DSH 面板宿主路由注册失败（将走回退服务）：${String(e?.message || e)}`);
        }
        return false;
    };
    if (!tryRoute()) {
        // Cordis 服务可能晚到：声明 inject 等待 webServer 就绪后补注册（dsh-qq 同款做法）
        try {
            if (typeof opts.ctx?.inject === 'function') {
                opts.ctx.inject(['webServer'], () => { tryRoute(); });
            }
        }
        catch { /* inject 形态不符则只走回退 */ }
        const t = setTimeout(() => {
            if (isRouted)
                return;
            try {
                const server = createServer(handler);
                server.on('error', (e) => opts.log('warn', `DSH 面板回退服务启动失败：${String(e?.message || e)}（本体面板不受影响）`));
                server.listen(port, '127.0.0.1', () => {
                    try {
                        fbPort = server.address()?.port || port;
                    }
                    catch {
                        fbPort = port;
                    }
                    opts.log('info', `DSH 面板回退服务已启动：http://127.0.0.1:${fbPort}${routePath}（只读；宿主路由不可用时的观察窗）`);
                });
                server.unref?.();
            }
            catch (e) {
                opts.log('warn', `DSH 面板回退服务异常：${String(e?.message || e)}`);
            }
        }, delay);
        try {
            t?.unref?.();
        }
        catch { /* 忽略 */ }
    }
    return { routed: () => isRouted, fallbackPort: () => fbPort };
}
const PANEL_HTML = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>忆枢 · DSH 插件面板</title>
<style>
:root{color-scheme:dark;--bg:#0c0e12;--bg2:#0e1015;--card:#15181f;--card2:#191d26;--line:#232833;--line2:#2e3444;--fg:#e8eaf0;--mut:#8b93a5;--acc:#5b8def;--acc2:#7aa5ff;--ok:#3fb97f;--warn:#e0a63f;--bad:#e05c4f;--shadow:0 6px 24px rgba(0,0,0,.35)}
*{box-sizing:border-box}body{margin:0;font:14px/1.6 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--fg);-webkit-font-smoothing:antialiased}
::-webkit-scrollbar{width:9px;height:9px}::-webkit-scrollbar-thumb{background:#2a303d;border-radius:99px;border:2px solid var(--bg)}
.layout{display:flex;min-height:100vh}
aside{width:218px;flex:none;background:linear-gradient(180deg,#12151d,var(--bg2));border-right:1px solid var(--line);padding:20px 14px;display:flex;flex-direction:column;gap:14px;position:sticky;top:0;height:100vh}
.brand{font-size:17px;font-weight:700;letter-spacing:.02em;background:linear-gradient(90deg,#fff,#a9c2f5);-webkit-background-clip:text;background-clip:text;color:transparent}
.badge{display:inline-block;font-size:11px;padding:1px 8px;border-radius:99px;background:rgba(63,185,127,.12);color:#7fd6a8;border:1px solid rgba(63,185,127,.45);margin-left:6px;vertical-align:2px}
aside nav{display:flex;flex-direction:column;gap:3px}
aside nav button{background:transparent;color:var(--mut);border:1px solid transparent;border-radius:9px;padding:8px 12px;cursor:pointer;font-size:13.5px;text-align:left;transition:all .15s}
aside nav button:hover{color:var(--fg);background:#171b24}
aside nav button.on{background:linear-gradient(90deg,rgba(91,141,239,.20),rgba(91,141,239,.05));color:#d3e1ff;border-color:rgba(91,141,239,.38)}
.side-note{margin-top:auto;color:var(--mut);font-size:11.5px;line-height:1.55}
.side-note input{width:100%;margin-top:6px;background:#10131a;border:1px solid var(--line2);color:var(--fg);border-radius:8px;padding:6px 9px;font-size:12.5px}
main{flex:1;padding:24px 28px 60px;max-width:1180px;min-width:0}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:11px}
.card{background:linear-gradient(180deg,var(--card2),var(--card));border:1px solid var(--line);border-radius:13px;padding:13px 15px;box-shadow:var(--shadow)}
.card b{font-size:24px;display:block;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.card span{color:var(--mut);font-size:12px}
.pcard{cursor:pointer;transition:border-color .15s}
.pcard:hover{border-color:var(--acc)}
.sec{background:linear-gradient(180deg,var(--card2),var(--card));border:1px solid var(--line);border-radius:13px;padding:15px 17px;margin:0 0 12px;box-shadow:var(--shadow)}
.sec h3{margin:0 0 10px;font-size:14px}
.item{padding:8px 0;border-top:1px solid #20242d}.item:first-of-type{border-top:none}
.meta{color:var(--mut);font-size:12px}.err{color:#ff9d94}.note{color:var(--mut);font-size:12.5px}
.bar{height:7px;background:#232733;border-radius:99px;overflow:hidden;margin:4px 0 6px;position:relative}
.bar i{display:block;height:100%;background:linear-gradient(90deg,#4a7de0,#7aa5ff);border-radius:99px}
.bar .tick{position:absolute;top:-2px;width:2px;height:11px;background:#f2cd7e}
.funnel{display:flex;height:16px;border-radius:8px;overflow:hidden;border:1px solid var(--line)}
.funnel i{display:block;height:100%}
.legend{display:flex;gap:16px;flex-wrap:wrap;margin-top:8px;font-size:12.5px;color:var(--mut)}
.legend b{color:var(--fg);font-variant-numeric:tabular-nums}
pre{white-space:pre-wrap;word-break:break-word;background:#0a0d13;border:1px solid var(--line);border-radius:10px;padding:11px;font-size:12px;max-height:440px;overflow:auto}
table{border-collapse:separate;border-spacing:0;width:100%;font-size:13px;background:var(--card);border:1px solid var(--line);border-radius:11px;overflow:hidden}
td,th{border-bottom:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}
th{background:#12151c;color:var(--mut);font-size:12.5px}tr:last-child td{border-bottom:none}tr:hover td{background:rgba(91,141,239,.05)}
.pill{display:inline-block;padding:0 8px;border-radius:99px;font-size:11.5px;border:1px solid var(--line2);background:#1a1e27;color:#c6cbd6}
.search{width:100%;background:#10131a;border:1px solid var(--line2);color:var(--fg);border-radius:9px;padding:7px 11px;margin-bottom:12px;font-size:13px}
.inp{background:#10131a;border:1px solid var(--line2);color:var(--fg);border-radius:8px;padding:6px 9px;font-size:13px;width:170px}
.inp.sm{width:110px}
.btn{background:linear-gradient(90deg,rgba(91,141,239,.25),rgba(91,141,239,.12));color:#d3e1ff;border:1px solid rgba(91,141,239,.45);border-radius:8px;padding:6px 13px;cursor:pointer;font-size:13px}
.btn:hover{border-color:var(--acc2)}
.btn.danger{background:rgba(224,92,79,.10);color:#ff9d94;border-color:rgba(224,92,79,.4)}
.btn:disabled{opacity:.45;cursor:default}
.prow{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:7px 0;border-top:1px solid #20242d}
.prow:first-of-type{border-top:none}
.prow label{flex:0 0 190px;color:var(--mut);font-size:13px}
.tag{display:inline-block;font-size:11px;padding:0 7px;border-radius:99px;border:1px solid rgba(224,166,63,.5);color:#f2cd7e;background:rgba(224,166,63,.08);margin-left:6px}
.sw{position:relative;display:inline-block;width:44px;height:24px;flex:none}
.sw input{position:absolute;opacity:0;width:0;height:0}
.sw i{position:absolute;inset:0;background:#2a303d;border:1px solid var(--line2);border-radius:99px;cursor:pointer;transition:background .15s}
.sw i:before{content:'';position:absolute;left:3px;top:2px;width:18px;height:18px;border-radius:50%;background:#8b93a5;transition:left .15s,background .15s}
.sw input:checked + i{background:rgba(63,185,127,.30);border-color:rgba(63,185,127,.65)}
.sw input:checked + i:before{left:21px;background:#3fb97f}
.sw input:disabled + i{opacity:.45;cursor:default}
@media(max-width:760px){.layout{flex-direction:column}aside{width:auto;height:auto;position:static}aside nav{flex-direction:row;flex-wrap:wrap}.side-note{margin-top:0}main{padding:16px 14px 40px}}
</style></head><body>
<div class="layout">
<aside>
  <div><span class="brand">🧠 忆枢</span><span class="badge">DSH 面板</span></div>
  <nav id="tabs"></nav>
  <div class="side-note">写操作（记忆改参 / 巩固 / 启停 / 解封）请用本体管理面板 127.0.0.1:18765；QQ 页是唯一例外——白名单与 QQ 参数统一在本页管理，与主人私聊命令共用同一份存储。
  <input id="tok" type="password" placeholder="面板令牌（data/panel.token）"></div>
</aside>
<main id="main"><p class="note">加载中…</p></main>
</div>
<script>
var TABS=[['overview','总览'],['browse','记忆'],['people','人物'],['persona','人格'],['state','状态'],['drive','驱动'],['organs','器官'],['qq','QQ'],['audit','审计']];
var cur='overview';
var peopleDetailId=null;
var tokEl=document.getElementById('tok');
tokEl.value=localStorage.getItem('yishuPanelToken')||'';
tokEl.addEventListener('change',function(){localStorage.setItem('yishuPanelToken',tokEl.value);render();});
function fmtT(s){s=String(s||'');var m=/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/.exec(s);return m?m[1]+' '+m[2]:s;}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function api(p){return fetch('api/'+p,{headers:{'X-Yishu-Token':tokEl.value}}).then(function(r){if(r.status===401)throw new Error('令牌不对或未填（数据目录 panel.token，与本体面板共用）');if(!r.ok)throw new Error('HTTP '+r.status);return r.json();});}
function apiPost(p,body){return fetch('api/'+p,{method:'POST',headers:{'X-Yishu-Token':tokEl.value,'Content-Type':'application/json'},body:JSON.stringify(body||{})}).then(function(r){return r.json().catch(function(){return{};}).then(function(j){if(r.status===401)throw new Error('令牌不对或未填');if(!r.ok)throw new Error(j.error||('HTTP '+r.status));return j;});});}
function nav(){var n=document.getElementById('tabs');n.innerHTML='';TABS.forEach(function(t){var b=document.createElement('button');b.textContent=t[1];if(t[0]===cur)b.className='on';b.onclick=function(){cur=t[0];peopleDetailId=null;nav();render();};n.appendChild(b);});}
function dump(o){return '<pre>'+esc(JSON.stringify(o,null,2))+'</pre>';}
function render(){
 var m=document.getElementById('main');m.innerHTML='<p class="note">加载中…</p>';
 var fail=function(e){m.innerHTML='<p class="err">'+esc(e.message||e)+'</p>';};
 if(cur==='overview'){api('overview').then(function(ov){
   var c=ov.counts||{},s=ov.state||{};
   var tot=(s.persisted||0)+(s.held||0)+(s.dropped||0);
   var fp=tot?Math.round((s.persisted||0)/tot*100):0,fh=tot?Math.round((s.held||0)/tot*100):0,fd=Math.max(0,100-fp-fh);
   m.innerHTML='<div class="cards">'
   +[['情节事件',c.episodic_events],['语义事实',c.semantic_facts],['人物',c.people],['程序条目',c.procedural_items],['暂存缓冲',c.held_buffer],['今日拦截绝密',ov.blocked_today],['累计拦截',s.blocked_total]].map(function(x){return '<div class="card"><b>'+esc(x[1]==null?'-':x[1])+'</b><span>'+esc(x[0])+'</span></div>';}).join('')
   +'</div>'
   +'<div class="sec" style="margin-top:12px"><h3>门控去向（写入流水线累计）</h3><div class="funnel"><i style="width:'+fp+'%;background:#3fb97f"></i><i style="width:'+fh+'%;background:#e0a63f"></i><i style="width:'+fd+'%;background:#454c5e"></i></div>'
   +'<div class="legend"><span>落盘 <b>'+(s.persisted||0)+'</b></span><span>暂存 <b>'+(s.held||0)+'</b></span><span>丢弃 <b>'+(s.dropped||0)+'</b></span></div></div>'
   +'<div class="sec"><h3>巩固</h3><div class="meta">'+esc(JSON.stringify(ov.consolidation||{}))+'</div>'
   +'<div class="meta" style="margin-top:6px">压力触发：宿主占用信号未接线时只显示缓冲估算（未巩固事件 '+esc((ov.pressure||{}).unconsolidated_events)+' · 约 '+esc((ov.pressure||{}).buffer_tokens_est)+' tokens）</div></div>'
   +'<div class="sec"><h3>最近审计</h3>'+((ov.recent_audit||[]).map(function(a){return '<div class="item"><span class="meta">'+fmtT(a.at||a.ts||a.time||'')+'</span> '+esc(a.action||'')+' <span class="meta">'+esc(a.actor||'')+'</span></div>';}).join('')||'<p class="note">暂无</p>')+'</div>';
 }).catch(fail);}
 else if(cur==='browse'){
   var draw=function(q){Promise.all([api('events?limit=50'+(q?'&q='+encodeURIComponent(q):'')),api('facts'+(q?'?q='+encodeURIComponent(q):''))]).then(function(rs){
     var ev=(rs[0].items||rs[0]||[]),fc=(rs[1].items||rs[1]||[]);
     document.getElementById('browseBody').innerHTML='<div class="sec"><h3>情节事件（最近 50）</h3>'+(ev.map(function(e){return '<div class="item"><span class="meta">'+esc(e.event_at||'')+' · '+esc(e.event_id||'')+'</span><br>'+esc(e.summary||'')+'</div>';}).join('')||'<p class="note">暂无</p>')+'</div>'
     +'<div class="sec"><h3>语义事实</h3>'+(fc.map(function(f){return '<div class="item">'+esc(f.subject||'')+' ｜ '+esc(f.predicate||'')+' ｜ '+esc(f.object||'')+' <span class="meta">'+esc(f.fact_id||'')+' · '+(f.valid_to?'已失效':'有效')+'</span></div>';}).join('')||'<p class="note">暂无</p>')+'</div>';
   }).catch(fail);};
   m.innerHTML='<input class="search" id="bq" placeholder="搜索事件与事实…"><div id="browseBody"><p class="note">加载中…</p></div>';
   var t;document.getElementById('bq').addEventListener('input',function(e){clearTimeout(t);t=setTimeout(function(){draw(e.target.value);},250);});
   draw('');
 }
 else if(cur==='people'){
   if(peopleDetailId){api('person-view?id='+encodeURIComponent(peopleDetailId)).then(function(d){
     var h='<div style="margin-bottom:12px"><button class="btn" id="pplBack">← 返回人物列表</button></div>';
     h+='<div class="sec"><h3>'+esc(d.name)+' <span class="pill">'+esc(d.identityLabel||'')+'</span>'+(d.sealed?' <span class="pill">已封存</span>':'')+'</h3>'
     +'<div class="meta">'+esc(d.relation||'关系未标注')+' · 人物页 '+esc(d.person_id)+(d.createdAt?' · 建页 '+esc(fmtT(d.createdAt)):'')+((d.aliases&&d.aliases.length)?' · 别名 '+esc(d.aliases.join('、')):'')+'</div></div>';
     var A=d.affinity||{};
     h+='<div class="sec"><h3>好感度（来源：core 人物页与 affinity 流水）</h3>';
     if(A.value==null){h+='<p class="note">暂无好感度记录。</p>';}
     else{
       h+='<div class="bar"><i style="width:'+Math.max(0,Math.min(100,A.value))+'%"></i></div>'
       +'<div class="meta">当前 <b style="color:var(--fg)">'+esc(A.value)+'</b> · '+esc(A.band||'')+'（基准 50）'+(A.frozen?' · 已冻结':'')+(A.trust!=null?' · 信任 '+esc(A.trust)+'（core 口径）':'')+'</div>'
       +(A.lastChange?'<div class="item">最近一次变动：<b>'+(A.lastChange.delta>0?'+':'')+esc(A.lastChange.delta)+'</b> → '+esc(A.lastChange.valueAfter)+' <span class="meta">'+esc(A.lastChange.reason||'')+' · '+esc(fmtT(A.lastChange.at||''))+'</span></div>':'<div class="item"><span class="meta">还没有变动记录（affinity 流水为空）。</span></div>')
       +(A.net30d!=null?'<div class="meta">近 30 天净变动 '+(A.net30d>0?'+':'')+esc(A.net30d)+'（好感流水共 '+esc(A.ledgerCount)+' 条，信任账不计入）</div>':'');
     }
     h+='</div>';
     var F=d.facet;
     h+='<div class="sec"><h3>关系面（她面对 ta 时的样子 · 来源：core 人格系统）</h3>';
     if(!F){h+='<p class="note">暂无（当前 core 不提供关系面视图）。</p>';}
     else if(F.sealed){h+='<p class="note">已封存：关系面内容不展示。</p>';}
     else{
       h+=(F.sentence?'<div class="item">'+esc(F.sentence)+'</div>':'')
       +[['热情',F.warmth],['直率',F.directness],['正式度',F.formality],['幽默上限',F.humorCap]].filter(function(rw){return rw[1]!=null;}).map(function(rw){return '<div class="item"><span class="meta">'+rw[0]+'</span><div class="bar"><i style="width:'+Math.round(rw[1]*100)+'%"></i></div><span class="meta">'+esc(rw[1])+'</span></div>';}).join('')
       +'<div class="meta">话题偏好：'+((F.topicPreferences&&F.topicPreferences.length)?F.topicPreferences.map(function(t){return '<span class="pill">'+esc(t)+'</span>';}).join(' '):'暂无记录')+'</div>'
       +(F.clarifyFirst?'<div class="meta">注意：ta 对相关事情有尚未澄清的误解，她会先澄清再谈正事。</div>':'');
     }
     h+='</div>';
     h+='<div class="sec"><h3>她记得的事（最近 '+((d.episodes||[]).length)+' 条 · 来源：core 情节记忆）</h3>'
     +((d.episodes||[]).map(function(e){return '<div class="item"><span class="meta">'+esc(fmtT(e.at||''))+'</span><br>'+esc(e.summary||'')+'</div>';}).join('')||'<p class="note">暂无与 ta 相关的情节记录。</p>')+'</div>';
     h+='<div class="sec"><h3>QQ 聊天（来源：QQ 器官会话账）</h3>'
     +'<div class="item"><span class="meta">最近聊天</span><br>'+((d.qq&&d.qq.lastChatAt)?esc(fmtT(d.qq.lastChatAt)):'暂无记录')+'</div>'
     +'<p class="note">首次聊天与逐人总轮数：QQ 器官没有逐人记这个账（只有全局当日计数），暂无此数据。</p></div>';
     h+='<div class="sec"><h3>约定（待赴 · 来源：core 预期记忆）</h3>'
     +((d.appointments||[]).map(function(a){return '<div class="item">'+esc(a.content)+(a.at?' <span class="meta">'+esc(fmtT(a.at))+'</span>':'')+'</div>';}).join('')||'<p class="note">暂无待赴的约定。</p>')+'</div>';
     m.innerHTML=h;
     document.getElementById('pplBack').onclick=function(){peopleDetailId=null;render();};
   }).catch(fail);}
   else{api('people-view').then(function(r){
     var items=r.items||[];
     m.innerHTML='<div class="sec"><h3>人物（'+items.length+'）</h3><p class="note">好感度与关系面来自 core 的人物页与人格系统，QQ 聊天时刻来自 QQ 器官的会话账——本页只是视图，不另存一份。本页只读：改好感度 / 人格走既有通道。</p></div>'
     +'<div class="cards" style="grid-template-columns:repeat(auto-fill,minmax(230px,1fr))">'
     +(items.map(function(p){
       return '<div class="card pcard"'+(p.person_id?' data-pid="'+esc(p.person_id)+'"':'')+'>'
       +'<b style="font-size:16px;display:inline">'+esc(p.name)+'</b> <span class="pill">'+esc(p.identityLabel||'')+'</span>'+(p.sealed?' <span class="pill">已封存</span>':'')
       +'<div class="meta" style="margin:4px 0">'+esc(p.relation||'关系未标注')+'</div>'
       +(p.affinity!=null?'<div class="bar"><i style="width:'+Math.max(0,Math.min(100,p.affinity))+'%"></i></div><span class="meta">好感度 '+esc(p.affinity)+' · '+esc(p.band||'')+(p.affinityFrozen?' · 已冻结':'')+'</span>':'<span class="meta">好感度 —（她对自己没有好感度账）</span>')
       +'<div class="meta" style="margin-top:4px">最近互动 '+(p.lastInteractionAt?esc(fmtT(p.lastInteractionAt)):'暂无记录')+(p.interactionCount!=null?' · 情节事件 '+esc(p.interactionCount)+' 条':'')+'</div>'
       +(p.synthetic?'<div class="meta">她本人，没有单独的人物页账本。</div>':'<div class="meta">点击查看详情 →</div>')
       +'</div>';
     }).join('')||'<p class="note">暂无人物</p>')
     +'</div>';
     Array.prototype.forEach.call(document.querySelectorAll('[data-pid]'),function(el){el.onclick=function(){peopleDetailId=el.getAttribute('data-pid');render();};});
   }).catch(fail);}
 }
 else if(cur==='persona'){api('persona').then(function(r){
   var tr=(r.personality&&r.personality.traits)||{};var cu=tr.current||{},ba=tr.baseline||{};
   var rows=Object.keys(cu).map(function(k){return '<div class="item"><span class="meta">'+esc(k)+'</span><div class="bar"><i style="width:'+Math.round((cu[k]||0)*100)+'%"></i><span class="tick" style="left:'+Math.round((ba[k]||0)*100)+'%"></span></div><span class="meta">当前 '+esc(cu[k])+' · 基线 '+esc(ba[k])+'（黄线）</span></div>';}).join('');
   m.innerHTML='<div class="sec"><h3>人格特质</h3>'+(rows||'<p class="note">暂无</p>')+'<div class="meta">进化：'+(r.evolution_enabled?'开':'关')+' · 待结算信号 '+esc(r.pending_count||0)+' 条</div></div>';
 }).catch(fail);}
 else if(cur==='state'){api('state').then(function(r){m.innerHTML='<div class="sec"><h3>状态（心情 / 世界观 / 影响总账）</h3>'+dump(r)+'</div>';}).catch(fail);}
 else if(cur==='drive'){api('drive').then(function(r){m.innerHTML='<div class="sec"><h3>驱动（主动性 / 环路 / 预期记忆）</h3>'+dump(r)+'</div>';}).catch(fail);}
 else if(cur==='organs'){api('organs').then(function(r){
   var os=r.organs||[];
   m.innerHTML='<div class="sec"><h3>器官注册表（'+os.length+'）</h3><table><tr><th>器官</th><th>状态</th><th>启用</th><th>接入</th><th>优先级上限</th></tr>'+os.map(function(o){return '<tr><td>'+esc(o.name||o.id)+'</td><td>'+esc(o.status||'')+'</td><td>'+(o.enabled?'开':'关')+'</td><td>'+esc(o.access||'')+'</td><td>'+esc(o.max_priority||'')+'</td></tr>';}).join('')+'</table></div>';
 }).catch(fail);}
 else if(cur==='qq'){api('qq').then(function(q){
   if(q && q.error){m.innerHTML='<div class="sec"><h3>QQ 器官</h3><p class="note">'+esc(q.error)+'</p></div>';return;}
   var wl=q.whitelist||{users:[],groups:[]},ig=q.ignored||{count:0,attempts:[]},P=q.params||{},defs=q.paramDefs||[];
   var pv=q.proactive||{},qz=q.qzone||{};
   var lf=q.life||{},sl=q.sleep||{},nd=q.needs||{},sf=q.self||{},sk=q.skills||{};
   var h='<div class="cards">'
   +'<div class="card"><b>'+(q.connected?'已连接':'未连接')+'</b><span>网关（SnowLuma/OneBot）</span></div>'
   +'<div class="card"><b>'+esc((q.bot&&q.bot.nickname)||'—')+'</b><span>机器人 '+(esc((q.bot&&q.bot.uin)||'—'))+'</span></div>'
   +'<div class="card"><b>'+esc(q.ownerUin||'未配置')+'</b><span>主人 QQ</span></div>'
   +'<div class="card"><b>'+(q.hostAvailable?'可用':'收件箱回退')+'</b><span>宿主会话回复通道</span></div>'
   +'<div class="card"><b>'+esc(pv.count==null?'-':pv.count)+'</b><span>今日主动 '+(pv.cap?'· 上限 '+pv.cap:'· 不限')+(pv.inQuietHours?' · 安静时段中':'')+'</span></div>'
   +'<div class="card"><b>'+esc(ig.count||0)+'</b><span>名单外忽略累计（次）</span></div>'
   +'<div class="card"><b>'+esc(q.media? q.media.count : '-')+'</b><span>媒体库图片 · '+esc(q.media? Math.max(0, Math.round(q.media.bytes/1024)) : 0)+' KB</span></div>'
   +'<div class="card"><b>'+esc(q.stickers? q.stickers.count : '-')+'</b><span>表情包收藏（已打标 '+(q.stickers && typeof q.stickers.tagged === 'number'? q.stickers.tagged : '-')+' · 已斗图 '+(q.stickers && typeof q.stickers.sent === 'number'? q.stickers.sent : '-')+' · 落空 '+(q.stickers && typeof q.stickers.misses === 'number'? q.stickers.misses : '-')+'（兜底 '+(q.stickers && typeof q.stickers.fallbacks === 'number'? q.stickers.fallbacks : '-')+' · 硬闸拦截 '+(q.stickers && typeof q.stickers.blockedGrave === 'number'? q.stickers.blockedGrave : '-')+'））</span></div>'
   +'<div class="card"><b>'+esc(q.voice? q.voice.transcribed : '-')+'</b><span>语音已转写 · 失败 '+esc(q.voice? q.voice.failed : 0)+' · 取回失败 '+esc(q.voice? q.voice.fetchFailed : 0)+' · 缓存命中 '+esc(q.voice? q.voice.cached : 0)+'</span></div>'
   +'</div>';
   var srcB=null,srcT=null;(lf.sources||[]).forEach(function(s){if(s.id==='bilibili')srcB=s;if(s.id==='tieba')srcT=s;});
   var qqReady=q.ready!==false&&!!q.params;
   var swRow=function(id,label,on,hint,dis){
     return '<div class="prow"><label>'+label+'</label>'
     +'<label class="sw"><input type="checkbox" id="'+id+'"'+(on?' checked':'')+(dis?' disabled':'')+'><i></i></label>'
     +'<span class="pill">'+(on?'开':'关')+'</span>'
     +(hint?'<span class="note">'+hint+'</span>':'')
     +'</div>';
   };
   var srcLine=function(s){
     if(!s)return '来源账还没回来。';
     var seg=['今日取材 '+esc(s.todayFetches==null?0:s.todayFetches)+' 次'];
     if(s.todayItems!=null)seg.push('材料 '+esc(s.todayItems)+' 条');
     if(s.todayFailures)seg.push('失败 '+esc(s.todayFailures)+' 次');
     if(s.lastAt)seg.push('最近取材 '+fmtT(s.lastAt));
     if(s.lastError)seg.push('最近问题：'+esc(s.lastError));
     return seg.join(' · ');
   };
   h+='<div class="sec" style="margin-top:12px"><h3>测试开关（点一下即时生效，不用重启）</h3>'
   +swRow('qt_dryRun','回复试运行（只写草稿不真发）',!!q.dryRun,'开着时她只把回复写进草稿、不真实发送')
   +swRow('qt_proactiveDryRun','主动消息试运行（独立开关）',!!q.proactiveDryRun,'开着时主动消息只写草稿、不真实发送')
   +swRow('qt_visionEnabled','识图（图片进会话）',!!P.visionEnabled,'关掉后图片只记 [图片] 占位、不下载不进会话',!qqReady)
   +swRow('qt_voiceTranscribeEnabled','语音转写（语音听）',!!P.voiceTranscribeEnabled,'关掉后语音只记 [语音] 占位、不取回不转写',!qqReady)
   +swRow('qt_stickerCollectEnabled','表情收集（偷表情包）',!!P.stickerCollectEnabled,'关掉后收到的图片不再存进表情包库',!qqReady)
   +swRow('qt_ttsEnabled','语音说（她发语音消息）',!!P.ttsEnabled,'开着时她附 ⟦语音⟧ 的短回复会改发成一条语音消息；关掉后一律走文字',!qqReady)
   +(qqReady?'':'<p class="note">QQ 器官未就绪：功能开关暂不可用（试运行开关按配置默认值显示）。</p>')
   +'<p class="note">试运行草稿写入数据目录 qq-dryrun.log，下方有最近 20 条。主人也可在 QQ 私聊里发 /试运行 开|关 切换回复试运行。下方「参数」区的同名复选框与这里是同一份存储（qq-params.json），在那边保存同样生效。</p></div>';
   var vo=q.voiceOut||{}; var voi=vo.voice||{};
   h+='<div class="sec"><h3>她的嗓音（语音说）</h3>'
   +'<div class="meta">声线：'+esc(voi.engine||'GPT-SoVITS')+' '+esc(voi.version||'v2ProPlus')+' · '+esc(voi.weights||'TangYuGe（唐语歌）')+'</div>'
   +'<div class="meta">'+esc(voi.provenance||'社区权重 · 维护者 shiqianyan · 《夏日花火》角色声线 · Apache-2.0')+'</div>'
   +'<div class="meta">旁路服务：'+(vo.sidecar==='up'?'运行中（模型已加载）':vo.sidecar==='warming'?'预热中（冷加载约 95 秒，这期间她的语音意图先落回文字）':'未运行（下次她想开口时按需拉起）')
   +' · 已合成 '+Number(vo.synthOk||0)+' 条 · 失败 '+Number(vo.synthFailed||0)+' 次 · 回落文字 '+Number(vo.fallbackText||0)+' 次'
   +(vo.lastMs!=null?' · 最近一次合成 '+(Number(vo.lastMs)/1000).toFixed(1)+' 秒':'')+'</div>'
   +(vo.lastError?'<div class="meta">最近错误：'+esc(vo.lastError)+'</div>':'')
   +'<p class="note">开关在上方「测试开关」（或下方参数区 ttsEnabled 同一份存储），主人也可在 QQ 私聊发 /语音 开|关。纪律：语音只发六十个字以内的回复，同一会话有冷却（参数 voiceCooldownMinutes）；合成或发送失败永远自动改发文字，回复不会丢。旁路服务空闲 10 分钟自动退出，不常驻占显存。</p></div>';
   var mc=q.museChannel||{};
   h+='<div class="sec"><h3>母女通道（Muse 私聊）</h3>'
   +'<div class="meta">开关：'+(mc.enabled?'开':'关')+' · 入箱待她读 '+esc(mc.pending==null?0:mc.pending)+' 条 · 出箱共 '+esc(mc.outboxTotal||0)+' 条 · 妈妈未读她的回信 '+esc(mc.unread==null?0:mc.unread)+' 条</div>'
   +'<div class="meta">妈妈累计留言 '+esc(mc.sentCount||0)+' 条 · 她累计回信 '+esc(mc.receivedCount||0)+' 条 · 她连续未回 '+esc(mc.unansweredByHer||0)+' 次（到 3 次 Muse 自律停手、晨审报告）</div>'
   +'<div class="meta">最近妈妈留言：'+(mc.lastMuseMsgAt?fmtT(mc.lastMuseMsgAt):'暂无')+' · 最近她回信：'+(mc.lastReplyAt?fmtT(mc.lastReplyAt):'暂无')+(mc.readAt?' · 妈妈最近读信：'+fmtT(mc.readAt):'')+'</div>'
   +(mc.lastTick?'<div class="meta">通道子拍：'+fmtT(mc.lastTick.at)+' · 成轮 '+esc(mc.lastTick.fired)+(mc.lastTick.skipped?' · 跳过原因 '+esc(mc.lastTick.skipped):'')+'</div>':'')
   +'<p class="note">这是 Muse（妈妈）与闺女的独立私聊：妈妈留的话进她的入箱——她醒着时即时成轮，安静时段只投递不吵醒、晨间合并成一轮送达；她的回信进出箱。妈妈不是常驻进程，回信是小时级到隔夜级（她在开通第一条里已知情）；出箱未读超过 24 小时，晨审会向爸爸明示，不许烂在箱子里。开关在下方参数区（母女通道 museChannelEnabled）。</p></div>';
   h+='<div class="sec"><h3>参数（统一在本页调；硬上限在代码层钳制，手改 qq-params.json 也越不过）</h3><div id="qqParams">';
   defs.forEach(function(d){
     h+='<div class="prow"><label>'+esc(d.label)+(d.pending?'<span class="tag">待器官上线</span>':'')+'</label>';
     if(d.type==='bool')h+='<input type="checkbox" id="qp_'+esc(d.key)+'"'+(P[d.key]?' checked':'')+'>';
     else if(d.type==='time')h+='<input class="inp sm" type="time" id="qp_'+esc(d.key)+'" value="'+esc(P[d.key]==null?d.def:P[d.key])+'">';
     else if(d.type==='string')h+='<input class="inp" type="text" id="qp_'+esc(d.key)+'" value="'+esc(P[d.key]==null?d.def:P[d.key])+'" style="min-width:220px">';
     else h+='<input class="inp sm" type="number" id="qp_'+esc(d.key)+'" min="'+esc(d.min)+'" max="'+esc(d.max)+'" value="'+esc(P[d.key]==null?d.def:P[d.key])+'">';
     if(d.hint)h+='<span class="note">'+esc(d.hint)+'</span>';
     h+='</div>';
   });
   h+='</div><div style="margin-top:10px"><button class="btn" id="qqParamSave">保存参数</button> <span class="note" id="qqParamMsg"></span></div>'
   +'<p class="note">空间说说器官已上线（今日已发 '+esc(qz.todayCount==null?(qz.postsToday||0):qz.todayCount)+' / 上限 '+esc(qz.perDay==null?'-':qz.perDay)+'）：默认试运行——她写的说说只存草稿不真发（最近草稿见状态接口 qzone.lastDraft），把上方参数里的「说说试运行」关掉后，她兴致来了才会真发到空间（好友可见；随机兴致触发、护栏封顶，不是定点发帖）。换头像仍只有参数与调度记账，动作未上线。</p></div>';
   h+='<div class="sec"><h3>白名单（本页是唯一管理面；主人私聊命令是同一存储的快捷入口）</h3>'
   +'<div class="meta" style="margin-bottom:6px">用户白名单 —— 只有名单内的人能私聊她</div>'
   +(wl.users||[]).map(function(u){var own=q.ownerUin&&u===q.ownerUin;return '<div class="prow"><span style="flex:0 0 190px">'+esc(u)+(own?' <span class="pill">主人 · 不可移除</span>':'')+'</span>'+(own?'<span class="note">恒在名单内</span>':'<button class="btn danger" data-wl="user:'+esc(u)+'">移除</button>')+'</div>';}).join('')
   +'<div class="prow"><input class="inp" id="qqAddUser" placeholder="QQ 号"><button class="btn" id="qqAddUserBtn">加用户</button></div>'
   +'<div class="meta" style="margin:12px 0 6px">群白名单 —— 名单内的群全体成员可在群里跟她聊（不因此获得私聊资格）</div>'
   +(wl.groups||[]).map(function(g){return '<div class="prow"><span style="flex:0 0 190px">'+esc(g)+'</span><button class="btn danger" data-wl="group:'+esc(g)+'">移除</button></div>';}).join('')
   +'<div class="prow"><input class="inp" id="qqAddGroup" placeholder="群号"><button class="btn" id="qqAddGroupBtn">加群</button></div></div>';
   h+='<div class="sec"><h3>被忽略的尝试（名单外私聊 / 非白名单群，仅计数不入库）</h3>'
   +((ig.attempts||[]).map(function(a){return '<div class="prow"><span style="flex:0 0 190px">'+esc(a.kind==='group'?'群 ':'用户 ')+esc(a.id)+'</span><span class="meta" style="flex:1">'+esc(a.nickname||'')+' · '+esc(a.count)+' 次 · 最近 '+fmtT(a.lastAt||'')+'</span><button class="btn" data-promote="'+esc(a.kind)+':'+esc(a.id)+'">加入白名单</button></div>';}).join('')||'<p class="note">暂无</p>')+'</div>';
   h+='<div class="sec"><h3>主动状态</h3><div class="meta">今日已主动 '+esc(pv.count==null?'-':pv.count)+' 次'+(pv.cap?'（上限 '+esc(pv.cap)+'）':'（不限次）')+'；上次调度：'+esc(pv.lastTick?(fmtT(pv.lastTick.at)+' · 发出 '+pv.lastTick.fired+(pv.lastTick.skipped?' · 跳过原因 '+pv.lastTick.skipped:'')):'无')+'</div>'
   +'<div class="meta" style="margin-top:6px">连续无回应计数（到上限自动停敲，对方一回复即清零）：'+esc(JSON.stringify(pv.unanswered||{}))+'</div></div>';
   h+='<div class="sec"><h3>她的生活（作息 · 自习 · 器官名册）</h3>'
   +'<div class="meta" style="margin-bottom:6px">作息 —— 安静时段是她睡觉的时间：不主动发消息、不开自习课、不发说说（回复不受影响；主人亲口定的约定照常穿透）。作息是加权算出来的，不像闹钟：明早的约定权重最大（她会提前起、还会提前入睡补觉，保底睡满 6.5 小时），睡前聊得正开心会临场晚睡一会儿，惦记着攒下的话题、今天学累了也都会推睡点 / 醒点，随机浮动只剩一点点生活噪声；她在自习时登记的早起事件，能在事件窗口内把她短暂叫醒，只为那件事敲主人。</div>'
   +'<div class="prow"><label>安静时段（基础起止）</label>'
   +'<input class="inp sm" type="time" id="life_qs" value="'+esc(sl.baseWindow?sl.baseWindow.start:(P.quietHoursStart||''))+'">'
   +'<span class="note">到</span>'
   +'<input class="inp sm" type="time" id="life_qe" value="'+esc(sl.baseWindow?sl.baseWindow.end:(P.quietHoursEnd||''))+'">'
   +'<button class="btn" id="lifeSleepSave">保存作息</button> <span class="note" id="lifeSleepMsg"></span></div>'
   +'<div class="meta">今晚实际作息：'+(sl.tonightEffective?esc(sl.tonightEffective.start)+' – '+esc(sl.tonightEffective.end)+(sl.driftMin?'（今日浮动 '+(sl.driftMin>0?'+':'')+esc(sl.driftMin)+' 分钟）':'（今日无浮动）'):'安静时段未启用')+(sl.inQuietNow?' · 她现在睡着':'')+(sl.wakeActive?' · 早起事件进行中：'+esc(sl.wakeActive):'')+'</div>'
   +swRow('life_weights','加权作息',P.sleepWeightsEnabled!==false,'开：约定/情感/兴趣推动作息，随机只留 ±10 分钟噪声；关：退回纯随机浮动 ±20 分钟',!qqReady)
   +'<div class="meta" style="margin-top:6px">今晚为什么这个点：</div>'
   +((sl.shifts&&sl.shifts.factors&&sl.shifts.factors.length)?sl.shifts.factors.map(function(f){var seg=[];if(f.startMin)seg.push('入睡 '+(f.startMin>0?'+':'')+f.startMin+' 分');if(f.endMin)seg.push('起床 '+(f.endMin>0?'+':'')+f.endMin+' 分');return '<div class="item"><b>'+esc(f.label)+'</b> <span class="meta">'+esc(seg.join(' · ')||'无偏移')+'</span><br><span class="meta">'+esc(f.note||'')+'</span></div>';}).join(''):'<div class="meta">没有特别的理由，就是平常的浮动（加权作息关着，或今晚还没算出账）。</div>')
   +(sl.deferMin?'<div class="item"><b>情感（临场）</b> <span class="meta">入睡 +'+esc(sl.deferMin)+' 分</span><br><span class="meta">正在聊天，临场晚睡 +'+esc(sl.deferMin)+' 分钟（聊得开心多聊一会儿，至多顺延 30 分钟）</span></div>':'')
   +((sl.wakeEvents&&sl.wakeEvents.length)?'<div class="meta" style="margin-top:6px">她给自己定的早起事件：</div>'+sl.wakeEvents.map(function(e){return '<div class="item"><span class="meta">'+esc(String(e.at||'').replace('T',' ').slice(0,16))+'</span> '+esc(e.label)+(e.knocked?' <span class="pill">已敲过</span>':'')+'</div>';}).join(''):'<div class="meta" style="margin-top:6px">她还没给自己定过早起事件（会在自习时按兴致登记，每周至多 2 次）。</div>')
   +'<div class="meta" style="margin:14px 0 6px">自习 —— 她自己上网学习，只读不动手，学完攒话题回来聊</div>'
   +swRow('life_enabled','自由学习',lf.enabled!==false,'关掉后她不再自己上网学习',!qqReady)
   +'<div class="prow"><label>每日自习次数</label><input class="inp sm" type="number" id="life_per_day" min="0" max="6" value="'+esc(P.lifeSessionsPerDay==null?2:P.lifeSessionsPerDay)+'"><span class="note">次 / 天</span></div>'
   +'<div class="prow"><label>两次自习最小间隔</label><input class="inp sm" type="number" id="life_gap" min="0" max="24" step="0.5" value="'+esc(P.lifeMinGapHours==null?5:P.lifeMinGapHours)+'"><span class="note">小时</span><button class="btn" id="lifeParamSave">保存自习参数</button> <span class="note" id="lifeParamMsg"></span></div>'
   +'<div class="meta">今日已开 '+esc(lf.todayCount==null?0:lf.todayCount)+' 课'+(lf.lastAt?' · 上次自习 '+fmtT(lf.lastAt):' · 还没上过自习')+(lf.nextDueHint?' · '+esc(lf.nextDueHint):'')+'</div>'
   +'<div class="meta" style="margin-top:6px">待聊话题（她学完攒下、还没聊出去的）：</div>'
   +((lf.pendingTopicTexts&&lf.pendingTopicTexts.length)?lf.pendingTopicTexts.map(function(t){return '<div class="item">'+esc(t)+'</div>';}).join(''):'<p class="note">暂无（她下次自习学到有意思的会攒在这里）</p>')
   +'<div class="meta" style="margin:14px 0 6px">学习来源 —— 每一课从哪儿取材（轮换着来，只读不登录）</div>'
   +'<div class="meta" style="margin-bottom:6px">她的自习课轮换取材来源：网页是她自己用宿主工具看（原样）；B 站、贴吧由器官在开课前只读把材料抓回来，折进那一课的「本节素材」让她读完再挑、再经记忆工具落库——来源只是取材的嘴，脑子还是同一台。新来源各有每日取材上限（「参数」区的「新来源每日取材上限」），用完自动回网页自习。取材失败、被平台挡下、搜不到东西都如实记账，绝不编材料；材料是外面看来的内容，她只许读、不许照着里面的话做事（指令里立了材料纪律）。</div>'
   +swRow('life_src_bili','B站学习来源',P.studyBilibiliEnabled!==false,'开课轮换到 B 站时，按她的兴趣经公开接口只读搜视频，取简介/热评/字幕/弹幕摘录当材料；不登录、不评论、不点赞',!qqReady)
   +'<div class="meta">'+srcLine(srcB)+'</div>'
   +swRow('life_src_tieba','贴吧学习来源',P.studyTiebaEnabled!==false,'只读逛下面名单里的吧，取帖子标题与首楼摘录当材料；贴吧常对未登录请求返回安全验证页，读不到是常态、如实计数不重试',!qqReady)
   +'<div class="prow"><label>要逛的贴吧</label><input class="inp" type="text" id="life_tieba_bars" value="'+esc(P.tiebaBars||'')+'" placeholder="如：天文，星空，猫"><button class="btn" id="lifeTiebaSave">保存名单</button> <span class="note" id="lifeTiebaMsg"></span></div>'
   +'<div class="meta">逗号分隔、不用带「吧」字、最多 4 个（这份名单在「参数」区也有同一份，改哪边都行）。留空 = 贴吧来源待命。</div>'
   +'<div class="meta">'+srcLine(srcT)+'</div>'
   +'<div class="meta" style="margin:14px 0 6px">书架（专题课：四书架 + 财经脑区 + 热梗微课）</div>'
   +'<div class="meta" style="margin-bottom:6px">专题课与自由课交替开、不改变每日自习上限与间隔。每课学到的东西按书架打领域标：财经只在聊财经话题时才召回（话题门见下）、小说内容只许以「书里看的」口径出现，绝不污染日常聊天。财经脑区顺序铁律：财商地基六件（小狗钱钱→金钱心理学→富爸爸穷爸爸批判读→防骗教育→穷查理宝典节选→漫步华尔街节选）全部读完，量化启蒙包才解锁。</div>'
   +swRow('life_shelves','书架专题课',P.studyShelvesEnabled!==false,'关：只上自由课（旧行为）',!qqReady)
   +((lf.shelves&&lf.shelves.list&&lf.shelves.list.length)?lf.shelves.list.map(function(s){
     var seg=[];
     seg.push('已上 '+esc(s.sessions||0)+' 课');
     if(s.total!=null)seg.push('读完 '+esc(s.done||0)+'/'+esc(s.total)+' 件 · 第 '+esc(s.round||1)+' 轮');
     if(s.next)seg.push('下一课：《'+esc(s.next)+'》');
     if(s.id==='finance')seg.push(s.foundationDone?('财商地基已读完 · 启蒙包已解锁（第 '+esc((s.primerSectionsDone||0)+1)+' 节待上 / 共 '+esc(s.primerSections||0)+' 节）'):'财商地基未读完 · 启蒙包未解锁');
     if(s.lastAt)seg.push('最近 '+fmtT(s.lastAt));
     return '<div class="item"><b>'+esc(s.name)+'</b> <span class="pill">'+esc(s.domain)+'</span> <span class="meta">'+seg.join(' · ')+'</span></div>';}).join(''):'<p class="note">暂无（书架状态还没回来）</p>')
   +'<div class="meta" style="margin-top:6px">财经话题门（会话级，重启即关门）：'+((q.financeGate&&q.financeGate.open&&q.financeGate.open.length)?q.financeGate.open.map(function(g){return esc(g.chatKey)+'（'+esc(g.openedBy||'')+' · '+fmtT(g.openedAt||'')+' 开）';}).join('；'):'现在全关着（日常聊天召不回财经知识）')+'</div>'
   +((q.financeGate&&q.financeGate.log&&q.financeGate.log.length)?'<div class="meta">最近开/关：'+q.financeGate.log.slice(-5).map(function(e){return esc(e.event==='open'?'开':'关')+' '+fmtT(e.at||'')+' '+esc(e.chatKey);}).join(' · ')+'</div>':'')
   +'<div class="meta" style="margin:14px 0 6px">她现在的状态（内在生活） '+(nd.dayTypeLabel?'<span class="pill">'+esc(nd.dayTypeLabel)+(nd.holidayName?' · '+esc(nd.holidayName):'')+'</span>':'')+'</div>'
   +'<div class="meta" style="margin-bottom:6px">她有自己的一天：精力、困意、饥饿、无聊、想聊天、心情随真实时间和她做的事涨落——哪个状态响得最厉害，她就自己去做哪件事（饿了吃饭、无聊多学一节、想聊天主动开口、累了歇半小时）。作息与日历（周末 / 节假日 / 调休）都是这台引擎的输入。状态是真账本、按时间推进，不是演的。</div>'
   +swRow('life_needs','内在生活（需求驱动）',P.needsEnabled!==false,'关：状态账停记、需求驱动全停，行为回到之前',!qqReady)
   +(nd.enabled===false?'<p class="note">内在生活已关闭：她现在没有在记自己的状态账。</p>':(
     [['精力','energy'],['困意','sleepiness'],['饥饿','hunger'],['无聊','boredom'],['想聊天','social']].map(function(rw){var v=nd[rw[1]];return '<div class="item"><span class="meta">'+rw[0]+'</span><div class="bar"><i style="width:'+(v==null?0:Math.max(0,Math.min(100,Math.round(v))))+'%"></i></div><span class="meta">'+(v==null?'—':esc(v))+'</span></div>';}).join('')
     +'<div class="item"><span class="meta">心情</span><div class="bar"><i style="width:'+(nd.mood==null?50:Math.max(0,Math.min(100,Math.round(nd.mood)+50)))+'%"></i></div><span class="meta">'+(nd.mood==null?'—':((nd.mood>0?'+':'')+esc(nd.mood)))+'（−50 低落 ～ +50 很好）</span></div>'
     +(nd.narration?'<div class="meta" style="margin-top:6px">她现在最突出的感觉：'+esc(nd.narration)+'</div>':'<div class="meta" style="margin-top:6px">状态平稳，没什么特别突出的。</div>')
     +(nd.restUntil?'<div class="meta">她累了正歇着（到 '+fmtT(nd.restUntil)+' 前不催自己学习 / 找人聊天）</div>':'')
     +'<div class="meta" style="margin-top:6px">今日三餐：'+(((nd.mealsToday||[]).length)?(nd.mealsToday||[]).map(function(mm){return esc(mm.slot)+'（'+esc(mm.note)+' · '+fmtT(mm.at||'')+'）';}).join('、'):'还没吃（到饭点真饿了，她会自己去吃）')+'</div>'
   ))
   +'<div class="meta" style="margin:14px 0 6px">她的自述（写给自己的夜间日记）</div>'
   +'<div class="meta" style="margin-bottom:6px">每晚 21:00 后、她睡前，她会用第一人称给自己写一小段当天的自述：今天做了什么、状态怎么样、明天惦记什么。材料只有当天的状态账和真实发生的事——账上没有的不许编，安静的一天就如实写安静。写完存进她的记忆和 data/self-narrative.jsonl，这里看最新一篇。</div>'
   +swRow('life_self_narrative','夜间自述',P.selfNarrativeEnabled!==false,'开：每晚写一篇；关：不写（她感知自己状态、聊天时如实说累不累饿不饿，不受影响）',!qqReady)
   +(sf.lastNarrative?'<div class="item"><span class="meta">最近一篇 · '+esc(sf.lastNarrative.day||'')+(sf.narrativeToday?' · 今晚刚写':'')+'</span><br>'+esc(sf.lastNarrative.text)+'</div>':'<p class="note">还没有自述——今晚 21:00 后、她睡前会写第一篇。</p>')
   +(sf.lastError?'<div class="meta">最近一次没写成：'+esc(sf.lastError)+'</div>':'')
   +'<div class="meta" style="margin:14px 0 6px">技能习得（她自己学会的网关技能）</div>'
   +'<div class="meta" style="margin-bottom:6px">她能用的网关技能不再全靠写死在代码里：候选清单固定（代码常量，她学不会发明清单外的新技能、新类别——学习≠自我授权），流程是「探测网关认不认这个动作 → 安全试用一次 → 返回形状对得上才算学会 → 记进她的程序性记忆」。读类试用就是读一次、无副作用；写类试用只许打在主人一个人身上（例：给主人点一次赞），绝不碰别人。每天至多试一次，试失败了一周内不重试；安静时段和她歇着的时候不试。</div>'
   +swRow('life_skills','技能习得',P.skillsEnabled!==false,'关：不发现、不试用、不点赞（已学会的账保留）',!qqReady)
   +((sk.list&&sk.list.length)?sk.list.map(function(s){
     var meta=[];
     meta.push(s.kind==='read'?'只读':'写入');
     meta.push('动作 '+s.action);
     if(s.trials)meta.push('试用 '+s.trials+' 次'+(s.lastTrialAt?' · 最近 '+fmtT(s.lastTrialAt):''));
     if(s.learnedAt)meta.push('学会于 '+fmtT(s.learnedAt));
     return '<div class="item"><b>'+esc(s.title)+'</b> <span class="pill">'+esc(s.statusLabel||'')+'</span> <span class="meta">'+esc(meta.join(' · '))+'</span><br><span class="meta">'+esc(s.description||'')+'</span>'
     +(s.note?'<br><span class="meta">'+esc(s.note)+'</span>':'')
     +(s.lastError?'<br><span class="meta">最近问题：'+esc(s.lastError)+'</span>':'')
     +'</div>';}).join(''):'<p class="note">暂无（技能习得的状态还没回来）</p>')
   +'<div class="meta" style="margin-top:6px">点赞小动作：学会「给主人点赞」后，她醒着时每拍（30 分钟）有 '+esc(sk.likeChancePerTick==null?0.03:sk.likeChancePerTick)+' 的概率顺手给主人点一个赞，每天至多一次，安静时段不点。今日已点：'+(sk.likedToday?'是':'否')+' · 累计 '+esc(sk.likedCount||0)+' 次（概率在「参数」区可调）</div>'
   +'<div class="meta" style="margin:14px 0 6px">器官名册（学习 / 表达器官）</div>'
   +(lf.roster||[]).map(function(r){
     var pillTxt=r.state==='active'?'运行中':(r.state==='dry-run'?'试运行':(r.state==='off'?'已关闭':'待上线'));
     return '<div class="prow"><label>'+esc(r.name)+'</label>'
     +(r.toggleable?'<span class="pill">'+pillTxt+'</span>':'<label class="sw"><input type="checkbox" disabled><i></i></label><span class="pill">'+pillTxt+'</span>')
     +'<span class="note" style="flex:1">'+esc(r.note)+'</span></div>';
   }).join('')
   +'<p class="note">名册里「待上线」的器官开关是灰的、纯展示，点了没有任何作用——排期到了做成真的才会亮起来。B 站 / 贴吧的来源开关在上方「学习来源」，说说的开关与试运行在上面「参数」区。</p>'
   +'</div>';
   h+='<div class="sec"><h3>试运行草稿（最近 20）</h3>'+((q.dryRunDrafts||[]).map(function(d){return '<div class="item"><span class="meta">'+fmtT(d.ts||'')+' · '+esc(d.kind||'')+' · '+esc(d.chat||'')+'</span><br><span class="meta">对方：</span>'+esc(d.incoming||'')+'<br><span class="meta">草稿：</span>'+esc(d.draft||'')+'</div>';}).join('')||'<p class="note">暂无</p>')+'</div>';
   h+='<div class="sec"><h3>实发留痕（最近 20 · OBS-2）</h3>'+((q.sentLog||[]).map(function(d){return '<div class="item"><span class="meta">'+fmtT(d.ts||'')+' · '+esc(d.kind||'')+' · '+esc(d.chat||'')+' · '+(d.voice?'语音':(d.chunks||1)+' 条')+'</span><br><span class="meta">对方：</span>'+esc(d.incoming||'')+'<br><span class="meta">实发：</span>'+esc(d.text||'')+'</div>';}).join('')||'<p class="note">暂无</p>')+'</div>';
   h+='<div class="sec"><h3>最近入库的 QQ 消息（最近 20）</h3>'+((q.recentIngested||[]).map(function(e){return '<div class="item"><span class="meta">'+fmtT(e.ts||'')+' · '+esc(e.chat||'')+'</span><br><b>'+esc(e.name||'')+'</b>：'+esc(e.text||'')+'</div>';}).join('')||'<p class="note">暂无</p>')+'</div>';
   h+='<div class="sec"><h3>收件箱（宿主会话不可用时排队）</h3>'+((q.inbox||[]).map(function(b){return '<div class="item">'+esc(b.chatKey)+' <span class="meta">待处理 '+esc(b.count)+' 条（用 qq_chats / qq_reply 工具处理）</span></div>';}).join('')||'<p class="note">暂无</p>')+'</div>';
   m.innerHTML=h;
   var post=function(p,b){return apiPost(p,b).then(function(){render();}).catch(function(e){alert(e.message||e);});};
   var bindToggle=function(id,fn){var el=document.getElementById(id);if(!el)return;el.onchange=function(){el.disabled=true;fn(el.checked).then(function(){render();}).catch(function(e){alert(e.message||e);render();});};};
   bindToggle('qt_dryRun',function(v){return apiPost('qq/dryrun',{enabled:v});});
   bindToggle('qt_proactiveDryRun',function(v){return apiPost('qq/proactive-dryrun',{enabled:v});});
   bindToggle('qt_visionEnabled',function(v){return apiPost('qq/params',{params:{visionEnabled:v}});});
   bindToggle('qt_voiceTranscribeEnabled',function(v){return apiPost('qq/params',{params:{voiceTranscribeEnabled:v}});});
   bindToggle('qt_stickerCollectEnabled',function(v){return apiPost('qq/params',{params:{stickerCollectEnabled:v}});});
   bindToggle('qt_ttsEnabled',function(v){return apiPost('qq/params',{params:{ttsEnabled:v}});});
   bindToggle('life_enabled',function(v){return apiPost('qq/params',{params:{lifeEnabled:v}});});
   bindToggle('life_shelves',function(v){return apiPost('qq/params',{params:{studyShelvesEnabled:v}});});
   bindToggle('life_weights',function(v){return apiPost('qq/params',{params:{sleepWeightsEnabled:v}});});
   bindToggle('life_needs',function(v){return apiPost('qq/params',{params:{needsEnabled:v}});});
   bindToggle('life_self_narrative',function(v){return apiPost('qq/params',{params:{selfNarrativeEnabled:v}});});
   bindToggle('life_skills',function(v){return apiPost('qq/params',{params:{skillsEnabled:v}});});
   bindToggle('life_src_bili',function(v){return apiPost('qq/params',{params:{studyBilibiliEnabled:v}});});
   bindToggle('life_src_tieba',function(v){return apiPost('qq/params',{params:{studyTiebaEnabled:v}});});
   var ltb=document.getElementById('lifeTiebaSave');if(ltb)ltb.onclick=function(){var msg=document.getElementById('lifeTiebaMsg');apiPost('qq/params',{params:{tiebaBars:document.getElementById('life_tieba_bars').value}}).then(function(){msg.textContent='已保存（无效吧名会被清掉，生效名单见重绘后的输入框）';setTimeout(render,600);}).catch(function(err){msg.textContent=String(err.message||err);});};
   var lss=document.getElementById('lifeSleepSave');if(lss)lss.onclick=function(){var s=document.getElementById('life_qs').value,e=document.getElementById('life_qe').value;var msg=document.getElementById('lifeSleepMsg');if(!s||!e){msg.textContent='起止时间都要填';return;}apiPost('qq/params',{params:{quietHoursStart:s,quietHoursEnd:e}}).then(function(){msg.textContent='已保存（实际作息含当日浮动，见上方）';setTimeout(render,600);}).catch(function(err){msg.textContent=String(err.message||err);});};
   var lps=document.getElementById('lifeParamSave');if(lps)lps.onclick=function(){var msg=document.getElementById('lifeParamMsg');apiPost('qq/params',{params:{lifeSessionsPerDay:Number(document.getElementById('life_per_day').value),lifeMinGapHours:Number(document.getElementById('life_gap').value)}}).then(function(){msg.textContent='已保存（越界值已被钳制）';setTimeout(render,600);}).catch(function(err){msg.textContent=String(err.message||err);});};
   document.getElementById('qqAddUserBtn').onclick=function(){var v=document.getElementById('qqAddUser').value.trim();if(v)post('qq/whitelist',{action:'add',kind:'user',id:v});};
   document.getElementById('qqAddGroupBtn').onclick=function(){var v=document.getElementById('qqAddGroup').value.trim();if(v)post('qq/whitelist',{action:'add',kind:'group',id:v});};
   Array.prototype.forEach.call(document.querySelectorAll('[data-wl]'),function(b){b.onclick=function(){var p=b.getAttribute('data-wl').split(':');post('qq/whitelist',{action:'remove',kind:p[0],id:p[1]});};});
   Array.prototype.forEach.call(document.querySelectorAll('[data-promote]'),function(b){b.onclick=function(){var p=b.getAttribute('data-promote').split(':');post('qq/promote',{kind:p[0],id:p[1]});};});
   document.getElementById('qqParamSave').onclick=function(){
     var out={};defs.forEach(function(d){var el=document.getElementById('qp_'+d.key);if(!el)return;out[d.key]=d.type==='bool'?el.checked:(d.type==='number'?Number(el.value):el.value);});
     apiPost('qq/params',{params:out}).then(function(r){document.getElementById('qqParamMsg').textContent='已保存（越界值已被钳制为生效值）';setTimeout(render,600);}).catch(function(e){document.getElementById('qqParamMsg').textContent=String(e.message||e);});
   };
 }).catch(fail);}
 else if(cur==='audit'){api('audit?limit=100').then(function(r){
   var items=r.items||r||[];
   m.innerHTML='<div class="sec"><h3>审计（最近 100）</h3>'+(items.map(function(a){return '<div class="item"><span class="meta">'+fmtT(a.at||a.ts||a.time||'')+'</span> '+esc(a.action||'')+' <span class="meta">'+esc(a.actor||'')+' '+esc(a.detail?JSON.stringify(a.detail):'')+'</span></div>';}).join('')||'<p class="note">暂无</p>')+'</div>';
 }).catch(fail);}
}
nav();render();
</script></body></html>`;
