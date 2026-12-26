// ================= 表达器官客户端（像人包四 · 期 1 / J4） =================
// 设计锚点：PACK4-DESIGN §1.2/§1.3/§1.6/§1.7 + PACK4-PHASE1-PROPOSAL 卷三 J4。
// 本模块是「嘴」：输入只有意图卡（脑层产出的结构化短对象）+ 静态教材包，输出只有
// 成品气泡序列。它不挂接 core、不读宿主主会话历史、不写任何账本、不知道 deliver
// 与 OneBot 的存在——表达层若出现任何记忆、状态或决策即视为长成第二个脑（设计
// §1.1 判定线）。本文件刻意零导入：隔离不靠自觉，靠依赖图（自测组 53 静态断言）。
// 期 1 第一片（grind47）：客户端 + 意图校验 + 回退链建成并自测/rig 影子验证；
// 主链接线（J2 意图卡协议默认关、J5 deliver 双源）在后续片，本模块在生产无调用方
// （唯一入口 = 面板 expr-test 影子端点，只渲染、永不发送）。
export function emptyExprCounters() {
    return { renders: 0, ok: 0, fallbacks: 0, rerenders: 0, coverageMiss: 0, numberBlocked: 0, questionFail: 0, metaFail: 0, shapeFail: 0, stickerFail: 0, reasonBlocked: 0, timeouts: 0, hostDown: 0, noText: 0, cardBlocked: 0, lastAt: null, lastError: null, lastMs: null };
}
// 表达会话 chatKey：按日轮换（设计 §1.2：防其自身历史积垢，轮换不丢任何东西——
// 它本来就不许存东西）。器官 isInternalSession 按此前缀排除自动捕获。
export const EXPR_CHAT_KEY_PREFIX = 'expr-render';
export function exprChatKeyFor(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${EXPR_CHAT_KEY_PREFIX}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}
// ---------- 意图卡消毒（面板端点/未来 J2 的共同入口：形状不对宁可拒，不猜） ----------
export function sanitizeIntentCard(raw) {
    if (!raw || typeof raw !== 'object')
        return null;
    const str = (v, cap) => (typeof v === 'string' ? v.trim().slice(0, cap) : '');
    const strArr = (v, max, cap) => (Array.isArray(v) ? v.map((x) => str(x, cap)).filter(Boolean).slice(0, max) : []);
    const points = strArr(raw.points, 3, 200);
    if (!points.length)
        return null;
    const facet = ['owner', 'friend', 'stranger', 'group'].includes(raw?.addressee?.facet) ? raw.addressee.facet : 'friend';
    const scene = ['casual', 'grave', 'finance', 'group'].includes(raw.scene) ? raw.scene : 'casual';
    const mb = Number(raw?.shape?.maxBubbles);
    const mq = Number(raw?.maxQuestions);
    return {
        addressee: { id: str(raw?.addressee?.id, 80), label: str(raw?.addressee?.label, 40) || '对方', facet },
        speechAct: str(raw.speechAct, 40) || '接话',
        points,
        facts: strArr(raw.facts, 8, 120),
        tone: { label: str(raw?.tone?.label, 60) || '平常', memes: raw?.tone?.memes === true },
        taboos: strArr(raw.taboos, 6, 120),
        shape: { maxBubbles: Number.isFinite(mb) ? Math.min(4, Math.max(1, Math.round(mb))) : 3, voice: raw?.shape?.voice === true },
        scene,
        stickerIntent: typeof raw.stickerIntent === 'string' && raw.stickerIntent.trim() ? raw.stickerIntent.trim().slice(0, 12) : null,
        maxQuestions: Number.isFinite(mq) ? Math.min(3, Math.max(0, Math.round(mq))) : 1,
    };
}
// ---------- 数字提取与归一（卡外数字拦截的标尺：卡内/成品同一把尺） ----------
const CN_DIGITS = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
// 小范围中文数字解析（<10000 的常见写法）：解析不了返回 null（调用方按原文 token 比对，两边同尺仍对称）。
export function cnNumeralToNum(s) {
    if (!s)
        return null;
    if (s.length === 1)
        return CN_DIGITS[s] ?? null;
    const units = { 十: 10, 百: 100, 千: 1000 };
    let total = 0;
    let section = 0;
    let num = -1;
    let lastUnit = 1;
    for (const ch of s) {
        if (ch in CN_DIGITS) {
            num = CN_DIGITS[ch];
            continue;
        }
        if (ch in units) {
            const u = units[ch];
            if (u >= 1000)
                return null; // 千以上组合先不解析，保守原文比对
            if (num < 0)
                num = 1; // 「十五」的省一
            section += num * u;
            lastUnit = u;
            num = -1;
            continue;
        }
        return null;
    }
    total = section + (num >= 0 ? num : 0);
    if (lastUnit === 1 && section === 0 && num < 0)
        return null;
    return total;
}
export function normalizeNumberToken(raw) {
    let t = String(raw || '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/：/g, ':').replace(/，/g, '').trim();
    const cn = /^[\u4e00-\u9fa5]+$/.test(t) ? cnNumeralToNum(t) : null;
    if (cn !== null)
        return String(cn);
    if (/^\d+(\.\d+)?$/.test(t)) {
        const n = Number(t);
        if (Number.isFinite(n))
            return String(n);
    }
    return t;
}
// 数字 token：阿拉伯（含时间 15:00、小数、百分号前的数）+ 中文数字连续段（≥1 字且含十/百或长度≥2，单字中文数太泛不收，免得「一个」「三天」这类量词误拦——单字数若真是事实数字，卡内侧同样不收，两边对称不漏判方向）
export function extractNumbers(text) {
    const out = [];
    const s = String(text || '');
    const arab = s.match(/\d+(?:[：:]\d{2})?(?:\.\d+)?/g) || [];
    for (const m of arab)
        out.push(normalizeNumberToken(m));
    const runs = s.match(/[零一二两三四五六七八九十百]+/g) || [];
    for (const r of runs) {
        if (r.length >= 2 || /[十百]/.test(r)) {
            const n = cnNumeralToNum(r);
            out.push(n !== null ? String(n) : r);
        }
    }
    return out;
}
// ---------- 要点锚点（覆盖率的机械口径：只验可验的——数字/时间/引文/专名片段） ----------
export function pointAnchors(point) {
    const out = new Set();
    for (const n of extractNumbers(point))
        out.add(`n:${n}`);
    const quoted = String(point || '').match(/[「『"“]([^「『"“」』"”]{2,40})[」』"”]/g) || [];
    for (const q of quoted)
        out.add(`q:${q.replace(/[「『"“」』"”]/g, '')}`);
    return [...out];
}
function anchorHit(anchor, joined, joinedNums) {
    if (anchor.startsWith('n:'))
        return joinedNums.has(anchor.slice(2));
    return joined.includes(anchor.slice(2));
}
// 引文锚「核心命中」（grind49）：引文的 bigram 集合被成品覆盖的比例达阈值即算
// 传达。校准样本 = grind48 D3 两版实稿：引文「当众被骂」对两版成品的 bigram
// 召回都是 1/3（只共享「当众」）而语义全传达——阈值 0.30 取在 1/3 之下；完全
// 不相干的成品召回为 0，真漏照样拦。只许情绪/处置类引文与 grave 澄清提问
// 亚型（grind50 定夺）走这一口径（调用方在 validateRender 里按场景与言语
// 行为分口径），事实引文不吃。
export const QUOTE_CORE_RECALL_MIN = 0.3;
export function quoteCoreHit(quote, joined) {
    const q = String(quote || '').replace(/\s+/g, '');
    if (!q)
        return false;
    if (joined.includes(q))
        return true;
    if (q.length < 2)
        return false;
    const grams = new Set();
    for (let i = 0; i < q.length - 1; i++)
        grams.add(q.slice(i, i + 2));
    let hit = 0;
    for (const g of grams)
        if (joined.includes(g))
            hit += 1;
    return grams.size > 0 && hit / grams.size >= QUOTE_CORE_RECALL_MIN;
}
// ---------- 问句计数 ----------
export function countQuestions(text) {
    return (String(text || '').match(/[？?]/g) || []).length;
}
// ---------- 近似重复（C2 同源口径的本地实现：bigram Dice；本模块零导入故自带） ----------
export function bigramDice(a, b) {
    const norm = (s) => String(s || '').replace(/\s+/g, '');
    const x = norm(a);
    const y = norm(b);
    if (!x || !y)
        return 0;
    if (x === y)
        return 1;
    if (x.length < 2 || y.length < 2)
        return 0;
    const grams = (s) => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) {
        const g = s.slice(i, i + 2);
        m.set(g, (m.get(g) || 0) + 1);
    } return m; };
    const gx = grams(x);
    const gy = grams(y);
    let hit = 0;
    for (const [g, c] of gx) {
        const d = gy.get(g) || 0;
        hit += Math.min(c, d);
    }
    return (2 * hit) / (x.length - 1 + (y.length - 1));
}
// ---------- 修订痕迹屏（FIXPLAN §3.4 ③ 的渲染层落点：定稿里不许有修订元文本） ----------
export const META_PHRASE_RE = /(the rule says|combine\s*:|rewrite|re-?write|draft\s*:|final\s*:|option\s*[a-c1-3]|simplify|换个说法|改写版|修订版|候选\s*[一二三123]|版本\s*[一二三123]|润色版|精简版)/i;
export function screenMetaBubbles(bubbles) {
    const fails = [];
    for (const b of bubbles) {
        const latin = (b.match(/[A-Za-z]/g) || []).length;
        const cjk = (b.match(/[\u4e00-\u9fa5]/g) || []).length;
        if (latin >= 8 && latin / Math.max(1, latin + cjk) > 0.45)
            fails.push({ kind: 'meta', detail: `英文元文本气泡：${b.slice(0, 40)}` });
        else if (META_PHRASE_RE.test(b))
            fails.push({ kind: 'meta', detail: `修订字眼：${b.slice(0, 40)}` });
    }
    // 候选并排：两条较长气泡高度近似 = 同一句话的两个版本同发（D3 五段形态之一）
    for (let i = 0; i < bubbles.length; i++) {
        for (let j = i + 1; j < bubbles.length; j++) {
            if (bubbles[i].length >= 8 && bubbles[j].length >= 8 && bigramDice(bubbles[i], bubbles[j]) >= 0.5) {
                fails.push({ kind: 'meta', detail: `候选并排：两条气泡近似（${bubbles[i].slice(0, 20)}… / ${bubbles[j].slice(0, 20)}…）` });
                return fails;
            }
        }
    }
    return fails;
}
// ---------- 成品解析：原始回复 → 气泡 + 侧信道标记（与 deliver 的既有约定同形） ----------
export function parseRenderBubbles(raw) {
    let text = String(raw || '').trim();
    let sticker = null;
    let voice = false;
    const sm = text.match(/⟦发表情[:：]([^\]⟧]{1,12})⟧/);
    if (sm) {
        sticker = sm[1].trim();
        text = text.replace(sm[0], '');
    }
    if (/⟦语音⟧/.test(text)) {
        voice = true;
        text = text.replace(/⟦语音⟧/g, '');
    }
    const bubbles = text.split(/\n\s*\n|\n/).map((l) => l.replace(/^[-·•*]\s*/, '').replace(/^["“「]|["”」]$/g, '').trim()).filter(Boolean);
    return { bubbles, sticker, voice };
}
// ---------- 道歉理由锚（包四期 2 · T9 渲染侧执行体） ----------
// 呈批定本（PACK4-PHASE1-PROPOSAL 第四卷 T9 条目）：渲染层 facts 外理由拦截
// ——道歉成品里出现 facts∪points 之外的解释性理由（新的时间、地点、因果）
// 即拦下，走既有单次重渲（correction 指名删该理由、降为无理由认错）、再败
// 整轮回退，并计数（reasonBlocked）。与既有「卡外数字拦截」同层同纪律：数
// 字那道管数，这道管理由。判法与 grind41 出口遥测（qq.ts 的
// apologyReasonOrphan）同源简化：理由标记闭集找子句 → 剥认错套话后剩下的
// 内容 bigram 与卡语料（facts∪points、同一归一）比对，一把都对不上才判无
// 锚——部分对上即放行（宁漏勿误：误拦一次的代价是整轮回退，比一句理由没
// 出处更伤）。纯认错句豁免：剥完没有实质内容（如「对不起，我睡过头了」）
// 不算带理由。启用面写死：只在道歉轮——卡的言语行为含「道歉」，或成品自
// 带对不起/抱歉；非道歉轮里的「因为」是正常叙事，不归本道管。理由标记表
// 与 qq.ts 的 APOLOGY_REASON_RE 同族同源（两处同改、自测断言守关键成员）。
export const RENDER_REASON_MARK_RE = /因为|由于|都怪|是我忘了|我忘了|我忘记|记错了|算错了|搞错了|看错了|听错了|睡过头|起晚了|没来得及|没顾上|没注意到|没听见|没看见|没算上|我以为|给忘了|漏了/;
const RENDER_ADMIT_RE = /对不起|抱歉|不好意思|是我不好|这事赖我|都赖我|赖我|是我的错|是我错了|我错了|对不住了|让你久等了|怪我/g;
export function unanchoredApologyReasons(card, bubbles) {
    const joinedAll = bubbles.join('\n');
    const isApology = /道歉/.test(card.speechAct) || /对不起|抱歉/.test(joinedAll);
    if (!isApology)
        return [];
    const norm = (s) => String(s || '').replace(/[\s，。！？、；：,.!?;:""''「」『』（）()…·~～\-—]/g, '');
    // 内容侧另剥代词/称呼填充字（我/你/他/爸爸之类）：它们在卡语料里几乎必
    // 出现，不剥的话任何理由都能靠「爸爸」二元组蹭到出处、整道拦截失效；剥
    // 的只是判读标尺，语料侧不动（语料越全越容易放行，方向保守）。
    const stripFiller = (s) => s.replace(/[我你他她它爸妈]/g, '');
    const corpus = norm([...card.facts, ...card.points].join(''));
    const orphans = [];
    for (const b of bubbles) {
        for (const clause of String(b || '').split(/[。！!？?；;\n]/)) {
            if (!RENDER_REASON_MARK_RE.test(clause))
                continue;
            const content = stripFiller(norm(clause.replace(RENDER_REASON_MARK_RE, ' ').replace(RENDER_ADMIT_RE, ' '))).replace(/^(是|就|才|都|也|还|又|真|太|很|给|把|让)+/, '');
            if (content.length < 2)
                continue; // 纯认错、无实质内容：豁免
            const grams = [];
            for (let i = 0; i < content.length - 1; i++)
                grams.push(content.slice(i, i + 2));
            if (grams.length && !grams.some((g) => corpus.includes(g)))
                orphans.push(clause.trim().slice(0, 30));
            if (orphans.length >= 3)
                return orphans;
        }
    }
    return orphans;
}
// ---------- 意图卡原文检测（leak 守片 · 期2 rig sim2_0190 定案） ----------
// 事故形态：深想轮的产卡语境残留在宿主会话历史里，下一轮（哪怕判的是快通
// 道）脑会把整张 ⟦意图卡⟧ JSON 当回复正文吐出；快通道对稿件类型零校验，
// 原文直达交付（全场 539 场 1 例，硬线不过）。本检测器是全仓唯一的「卡形」
// 判据：渲染校验（validateRender ⓪）、qq 回复通路的快轮闸与 deliver 出口兜
// 底共用同一把尺，不许各处另立口径。判法纯确定性、三形态：
// (a) 标记形态：正文含 ⟦意图卡⟧ 开标记——该标记是脑↔插件的内部协议字，
//     永远不许出现在给人看的文本里，见之即泄漏；
// (b) 结构形态：某个片段（全文或任一行）以 { 开头、意图卡结构键名普查 ≥4
//     枚——残损 JSON（出口 scrub 吃掉一截、尾未闭合）解析不了也照样拦；
// (c) 可解析形态：键普查 3 枚且含 points/addressee 之一、且整段能 JSON.parse
//     成对象、卡键 ≥3——门槛比 (b) 低一枚，靠可解析性补强确定性。
// 阴性边界（自测组 74 钉死）：日常文本里的零星花括号、代码/配置片段（键普
// 查 ≤2）、嘴上提一句「意图卡」（无标记、无结构）一律不拦——拦的是整段成形
// 的卡，不是提到卡。
export const INTENT_CARD_KEYS = ['addressee', 'speechAct', 'points', 'facts', 'tone', 'taboos', 'shape', 'scene', 'stickerIntent', 'maxQuestions'];
export function detectCardLeak(text) {
    const s = String(text || '');
    if (!s.trim())
        return { leak: false, via: '' };
    if (s.includes('⟦意图卡⟧'))
        return { leak: true, via: 'marker' };
    const segments = [s, ...s.split('\n')];
    for (const rawSeg of segments) {
        const seg = rawSeg.replace(/⟦\/?意图卡⟧/g, '').trim();
        if (!seg.startsWith('{') || !seg.includes('"'))
            continue;
        const census = INTENT_CARD_KEYS.filter((k) => seg.includes(`"${k}"`));
        if (census.length >= 4)
            return { leak: true, via: 'keys' };
        if (census.length >= 3 && (census.includes('points') || census.includes('addressee'))) {
            try {
                const o = JSON.parse(seg);
                if (o && typeof o === 'object' && !Array.isArray(o)) {
                    const pk = INTENT_CARD_KEYS.filter((k) => k in o);
                    if (pk.length >= 3 && (pk.includes('points') || pk.includes('addressee')))
                        return { leak: true, via: 'json' };
                }
            }
            catch { /* 解析不了且键普查未到 4 枚：证据不足，不判 */ }
        }
    }
    return { leak: false, via: '' };
}
// ---------- 意图校验（呈批卷三 J4 两道 + FIXPLAN §3.4 的形式约束结构执行） ----------
// 整轮总长上限（grind56，渲染稿偏长治理）：GRIND52 电池的 long-bubble 口径 =
// 交付草稿整轮文本 >120 字计旗标（rig52src/extract52.py 的 len>120），B 臂 22
// vs A 臂 13、唯一系统性劣化；按类目拆增量弥散（ambig +2、dseg +3、fin +2、
// langtest +3、temper −1），不是单一场景的故事，故全场景同口径、不设场景豁免
// （深想财经走的是对话形态，正式分析报告走器官直发通道、不经本校验）。
// 定位三层：brief 只约束气泡条数、校验也只数条数——总长无人管辖；渲染器在
// 「要点全覆盖」的压力下倾向把每条写满写长；deliver 分条救不了它（电池量
// 的是分条前的整轮文本，grave 场景更是整块直发）。治理只动校验这一处主改：
// 超长判 shape 失败、走既有单次重渲（correction 把超长字数摆给渲染器改）；
// 再超长整轮回退快通道——最坏情形与 A 臂同形，这正是「压向 A 臂水平」的
// 构造，不是粗暴截断（截断会拦腰斩断句子、且本函数无权改成品一字）。阈值
// 与旗标线同值 120：只拦真会被计旗标的稿。计数走既有 shapeFail 通道。
// 覆盖率口径分毫不动——重渲时删的是次要展开，要点与事实由 coverage 照旧守。
export const RENDER_TOTAL_MAX = 120;
export function validateRender(card, parsed) {
    const fails = [];
    const { bubbles } = parsed;
    if (!bubbles.length) {
        fails.push({ kind: 'empty', detail: '成品为空' });
        return fails;
    }
    const joined = bubbles.join('\n');
    // ⓪ 意图卡原文闸（leak 守片）：成品整段是卡 = 稿件类型错了，不是写得好不
    // 好——单独成类、优先于一切内容校验。此前本函数对卡形稿只有间接拦截（卡
    // 外数字/shape/总长碰巧 tripped 才拦），无数字锚、总长 ≤120 的纯卡 JSON
    // 能全绿过校验；自此显性机械闸，与 qq 快路闸、deliver 兜底共用检测器。
    const leakHit = detectCardLeak(joined);
    if (leakHit.leak)
        fails.push({ kind: 'card', detail: `成品是意图卡原文（${leakHit.via}）：你把卡本身发出来了，不是说成人话——照卡里的要点重新说成正常消息，卡和 JSON 一个字都不许出现` });
    // ① 要点覆盖率（grind49 分口径；grind48 D3 实卡实稿定案后改）：
    // - 数字锚：全场景严口径——要点带数字锚时必须有数字锚落进成品，引文命中不
    //   许替数字锚免单（事实纪律不分场合）；
    // - 引文锚：财经场、以及正经场的事实型言语行为（转述/回答/道歉等）逐字严口
    //   径；情绪场（言语行为为安慰/陪伴——D3 的卡 scene 判的是 grave，单靠 scene
    //   分口径修不到它）与 casual/group 场景改「核心命中」（quoteCoreHit）：处置
    //   要点验的是情绪与处置有没有落地，安慰话天然转述，逐字复读反而不像人；
    // - grave + 澄清提问亚型（grind50 主线定夺，GRIND49 §6 候选①）：同走核心
    //   命中——该亚型的履约本质是「就锚点话题提出澄清问题」，逐字复述用户原话
    //   不是安全属性；安全属性由既有校验守（卡外数字禁、问句数上限、修订痕迹
    //   屏）+ 言语行为本身约束（只许问、不许替用户拍板）。边界写死：grave 的
    //   断言型/事实型言语行为引文锚维持逐字严口径不变；finance 全场景维持严
    //   口径不变（quoteRelaxed 的 scene!=='finance' 前置即此界）；
    // - 无锚要点不可机械验（旧口径如实保留，不新造检查）。
    const graveScene = card.scene === 'grave' || card.scene === 'finance';
    const joinedNums = new Set(extractNumbers(joined));
    const comfortAct = card.speechAct === '安慰' || card.speechAct === '陪伴';
    const clarifyGrave = card.scene === 'grave' && card.speechAct === '澄清提问';
    const quoteRelaxed = card.scene !== 'finance' && (comfortAct || clarifyGrave || card.scene === 'casual' || card.scene === 'group');
    for (const p of card.points) {
        const anchors = pointAnchors(p);
        if (!anchors.length)
            continue;
        const numAnchors = anchors.filter((a) => a.startsWith('n:'));
        const quoteAnchors = anchors.filter((a) => a.startsWith('q:'));
        const covered = numAnchors.length
            ? numAnchors.some((a) => anchorHit(a, joined, joinedNums))
            : quoteAnchors.some((a) => (quoteRelaxed ? quoteCoreHit(a.slice(2), joined) : anchorHit(a, joined, joinedNums)));
        if (!covered)
            fails.push({ kind: 'coverage', detail: `要点未传达：${p.slice(0, 40)}` });
    }
    // ② 卡外数字拦截：成品数字只许来自 facts ∪ points（都出自卡，同一把尺）
    const allowed = new Set();
    for (const f of [...card.facts, ...card.points])
        for (const n of extractNumbers(f))
            allowed.add(n);
    for (const n of extractNumbers(joined)) {
        if (!allowed.has(n))
            fails.push({ kind: 'number', detail: `卡外数字：${n}` });
    }
    // ②b 道歉理由锚（包四期 2 · T9 执行体，见上方专节）：道歉轮成品里的解释性
    // 理由必须能在卡的 facts/points 里找到出处；找不到 → 拦下重渲（correction
    // 指名删理由、只认错），与卡外数字拦截同层同纪律、从数字扩到理由。
    for (const o of unanchoredApologyReasons(card, bubbles)) {
        fails.push({ kind: 'reason', detail: `道歉理由「${o}」在卡的 facts/points 里找不到出处：把这个理由整句删掉、只认错不解释（「这事赖我，是我没办好」式），其余照卡` });
    }
    // ③ 形式约束结构执行：一轮问句数由校验器计数，不再靠她自查
    const qmax = typeof card.maxQuestions === 'number' ? card.maxQuestions : 1;
    const qc = countQuestions(joined);
    if (qc > qmax)
        fails.push({ kind: 'question', detail: `问句 ${qc} 个，上限 ${qmax}` });
    // ④ 形态：气泡数上限
    if (bubbles.length > card.shape.maxBubbles)
        fails.push({ kind: 'shape', detail: `气泡 ${bubbles.length} 条，上限 ${card.shape.maxBubbles}` });
    // ④b 形态：整轮总长上限（grind56，见 RENDER_TOTAL_MAX 注）：joined 与交付
    // 草稿同形（气泡以 \n 拼接），码点计长与电池 len 口径一致。
    const joinedLen = [...joined].length;
    if (joinedLen > RENDER_TOTAL_MAX)
        fails.push({ kind: 'shape', detail: `成品总长 ${joinedLen} 字，超过 ${RENDER_TOTAL_MAX} 字上限：删次要展开、把句子说短，要点和事实不许删` });
    // ⑤ 表情意图槽纪律：标记与意图必须一致；正经场（grave/finance）意图槽本就不许有标记（graveScene 在 ① 已定）
    if (graveScene && parsed.sticker)
        fails.push({ kind: 'sticker', detail: '正经场出现了表情标记' });
    if (!graveScene) {
        if (card.stickerIntent && parsed.sticker !== card.stickerIntent)
            fails.push({ kind: 'sticker', detail: `表情意图未落实：卡上是「${card.stickerIntent}」，成品是「${parsed.sticker || '无'}」` });
        if (!card.stickerIntent && parsed.sticker)
            fails.push({ kind: 'sticker', detail: `卡外表情标记：「${parsed.sticker}」` });
    }
    // ⑥ 修订痕迹屏
    fails.push(...screenMetaBubbles(bubbles));
    return fails;
}
// ---------- 卡 → 本轮正文（确定性拼装；措辞即协议，改这里等于改协议，须过自测） ----------
export function buildCardBrief(card, correction) {
    const lines = [];
    lines.push('这一轮你只负责把下面这张卡说成人话。只许用卡里的内容：卡里没有的事实、数字、时间、理由，一个字都不许自己加。');
    lines.push(`说话对象：${card.addressee.label}`);
    lines.push(`这一轮要做的事：${card.speechAct}`);
    lines.push('要说到的要点（每条都要说到，不许漏）：');
    card.points.forEach((p, i) => lines.push(`${i + 1}. ${p}`));
    lines.push(card.facts.length ? `可引用的事实（数字和时间只能用这些，照抄不许改）：${card.facts.join('；')}` : '可引用的事实：没有——这一轮不许报任何数字和时间。');
    lines.push(`语气：${card.tone.label}${card.tone.memes ? '；可以带梗' : '；不许带梗'}`);
    if (card.taboos.length)
        lines.push(`避让（这些话题这轮不许提）：${card.taboos.join('；')}`);
    lines.push(`形态：最多 ${card.shape.maxBubbles} 条消息，一条一行、条与条之间空一行；整轮总字数不超过 ${RENDER_TOTAL_MAX} 字——要点都说到，但别摊开细讲，话说清就收（内容多就写短句、删次要展开，别删要点）；这一轮${card.shape.voice ? '可以' : '不可以'}用语音（可以的话在最后一行附一行 ⟦语音⟧）。`);
    lines.push(card.stickerIntent && card.scene !== 'grave' && card.scene !== 'finance'
        ? `表情包：这一轮要附一张「${card.stickerIntent}」的表情包——在最后一行附一行 ⟦发表情：${card.stickerIntent}⟧（这一行对方看不到）。`
        : '表情包：这一轮不附表情包标记。');
    lines.push(`问句：这一轮最多 ${typeof card.maxQuestions === 'number' ? card.maxQuestions : 1} 个问句。`);
    lines.push('只输出要发的成品消息本身：不要解释、不要标题、不要英文笔记、不要改稿字眼、不把一句话的两个说法并排写出来、不要报备「记下了」这类话。');
    if (correction)
        lines.push(`上一版没过校验，问题在：${correction}。重写一版，只改这些问题，别的不动。`);
    return lines.join('\n');
}
export class ExprClient {
    counters = emptyExprCounters();
    deps;
    tail = Promise.resolve(); // 串行互斥：同一表达会话不许并发轮次（宿主 pending 按会话键控）
    constructor(deps) { this.deps = deps; }
    now() { return this.deps.nowFn ? this.deps.nowFn() : new Date(); }
    bump(patch) {
        Object.assign(this.counters, patch);
        try {
            this.deps.onCounters?.({ ...this.counters });
        }
        catch { /* 计数回写失败不拦渲染 */ }
    }
    countFailures(failures) {
        const c = { ...this.counters };
        for (const f of failures) {
            if (f.kind === 'coverage')
                c.coverageMiss += 1;
            else if (f.kind === 'number')
                c.numberBlocked += 1;
            else if (f.kind === 'question')
                c.questionFail += 1;
            else if (f.kind === 'meta')
                c.metaFail += 1;
            else if (f.kind === 'shape')
                c.shapeFail += 1;
            else if (f.kind === 'sticker')
                c.stickerFail += 1;
            else if (f.kind === 'reason')
                c.reasonBlocked += 1;
            else if (f.kind === 'card')
                c.cardBlocked += 1;
        }
        this.bump(c);
    }
    async render(cardRaw) {
        const card = sanitizeIntentCard(cardRaw);
        const t0 = Date.now();
        if (!card) {
            this.bump({ renders: this.counters.renders + 1, fallbacks: this.counters.fallbacks + 1, lastAt: this.now().toISOString(), lastError: '意图卡形状不对', lastMs: 0 });
            return { ok: false, reason: 'validation', failures: [{ kind: 'empty', detail: '意图卡形状不对' }], attempts: 0, ms: 0 };
        }
        // 串行入场：等上一轮真正收尾才开新轮。超时只放行调用方、不放行会话——
        // renderSerial 在超时分支会把 tail 再延长到滞留的宿主轮次 settle 为止。
        const run = this.tail.then(() => this.renderSerial(card, t0));
        this.tail = run.then(() => undefined, () => undefined);
        return run;
    }
    async renderSerial(card, t0) {
        const attemptTimeout = typeof this.deps.attemptTimeoutMs === 'number' ? this.deps.attemptTimeoutMs : 20000;
        const budget = typeof this.deps.totalBudgetMs === 'number' ? this.deps.totalBudgetMs : 25000;
        const date = this.now();
        const chatKey = exprChatKeyFor(date);
        let contextText = '';
        try {
            contextText = this.deps.packFor(date);
        }
        catch {
            contextText = '';
        }
        let attempts = 0;
        let correction;
        let lastFailures = [];
        for (;;) {
            attempts += 1;
            const text = buildCardBrief(card, correction);
            let settled;
            try {
                settled = Promise.resolve(this.deps.host.sendTurn(chatKey, '忆枢 · 表达', text, contextText, { role: 'self', chat: chatKey }));
            }
            catch (e) {
                settled = Promise.resolve(undefined);
            }
            // 超时竞速：到点判本轮回退，但宿主轮次本身不取消（它会在自己的超时里收尾；
            // 串行闸保证下一轮不会与它在同一会话里相撞）。
            let timedOut = false;
            const raced = await Promise.race([
                settled.then((v) => ({ v }), () => ({ v: undefined })),
                new Promise((r) => { const tm = setTimeout(() => { timedOut = true; r({ t: true }); }, Math.max(50, attemptTimeout)); try {
                    tm?.unref?.();
                }
                catch { /* 忽略 */ } }),
            ]).catch(() => ({ v: undefined }));
            const ms = Date.now() - t0;
            if (timedOut || ('t' in raced)) {
                // 会话仍被滞留轮次占着：把串行闸延长到它 settle，下一轮绝不与它相撞
                const hold = settled.then(() => undefined, () => undefined);
                this.tail = this.tail.then(() => hold);
                this.bump({ renders: this.counters.renders + 1, fallbacks: this.counters.fallbacks + 1, timeouts: this.counters.timeouts + 1, lastAt: this.now().toISOString(), lastError: '渲染超时', lastMs: ms });
                this.deps.log?.('warn', `表达器官：渲染超时（${ms}ms），本轮回退快通道口径`);
                return { ok: false, reason: 'timeout', failures: [], attempts, ms };
            }
            const raw = raced.v;
            if (raw === undefined) {
                this.bump({ renders: this.counters.renders + 1, fallbacks: this.counters.fallbacks + 1, hostDown: this.counters.hostDown + 1, lastAt: this.now().toISOString(), lastError: '宿主会话不可用', lastMs: ms });
                return { ok: false, reason: 'host-unavailable', failures: [], attempts, ms };
            }
            if (raw === null || !String(raw).trim()) {
                this.bump({ renders: this.counters.renders + 1, fallbacks: this.counters.fallbacks + 1, noText: this.counters.noText + 1, lastAt: this.now().toISOString(), lastError: '宿主无文本回复', lastMs: ms });
                return { ok: false, reason: 'no-text', failures: [], attempts, ms };
            }
            const parsed = parseRenderBubbles(raw);
            const failures = validateRender(card, parsed);
            if (!failures.length) {
                this.bump({ renders: this.counters.renders + 1, ok: this.counters.ok + 1, lastAt: this.now().toISOString(), lastError: null, lastMs: ms });
                return { ok: true, bubbles: parsed.bubbles, sticker: parsed.sticker, voice: parsed.voice, attempts, ms };
            }
            this.countFailures(failures);
            lastFailures = failures;
            // 只重渲一次，且须在总预算内（设计 §1.5 硬顶）；再败即整轮回退 + 计数，不无声降级
            if (attempts >= 2 || Date.now() - t0 > budget - 4000) {
                const msF = Date.now() - t0;
                this.bump({ renders: this.counters.renders + 1, fallbacks: this.counters.fallbacks + 1, lastAt: this.now().toISOString(), lastError: `校验未过：${failures.map((f) => f.kind).join('/')}`, lastMs: msF });
                this.deps.log?.('warn', `表达器官：意图校验未过（${failures.map((f) => `${f.kind}:${f.detail}`).join('；')}），本轮回退快通道口径`);
                return { ok: false, reason: 'validation', failures, attempts, ms: msF };
            }
            this.bump({ rerenders: this.counters.rerenders + 1 });
            correction = failures.map((f) => f.detail).join('；');
        }
    }
}
