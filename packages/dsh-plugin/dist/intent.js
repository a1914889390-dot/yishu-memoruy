export const DEEP_TRIGGER_LABELS = {
    T1: '财经话题', T2: '约定与时间承诺', T3: '多人场景', T4: '意图难辨',
    T5: '情绪利害', T6: '被问看法', T7: '脾气事件', T8: '冲突与拒绝',
    T9: '她欠的道歉',
    W1: '身份与同类', W2: '授权与托付', W3: '人生观长议题', W4: '关系与承诺变更',
    W5: '学问与社会议题',
    P1: '被纠正', HEAT: '同题升温',
};
// 转述结构（T3）：「X 说他想…」——归属判断从这里开始容易乱（设计 §1.4）。
const REPORTED_SPEECH_RE = /(他|她|他们|她们)(说|讲|表示)(他|她|想|要|打算|准备|说)|转告|带个话|让我问问你|替(他|她|我)问|捎个话/;
// 转述补覆盖（包四期 2 · GRIND52 判读 ⑤ 的字面缺口）：期 1 大考里 D5 型私聊
// 转述（定本：「小王今天跟我说，他想跟领导请假，又怕领导不批，让我帮他想
// 想怎么开口」）不在上行词面内——主语是命名的第三人、使役是「让我帮他」。
// 补三式，与既有集并联，仍只认硬形态、宁漏勿误：
//  R1「X 跟/对/向我说/讲/问/抱怨/反映/提起/打听」：收信人是说话人本人；
//  R2「让我帮/替/给 他/她…」：使役转托（顺带覆盖 D5 后半句，双保险）；
//  R3「听说他/她/人家…」：听闻转述。
// R1 的误报闸写死（在 hasReportedSpeech 里逐命中点判）：命中点紧挨「你」字
// （含「你们」）的不是转述——「你跟我说说」是让她开口、收信人是她本人；
// 「对我来说」是成语，整段先抹掉再判；动词「问」紧跟「好」（问好）不算。
const REPORTED_TO_ME_RE = /(跟|对|向)我(说|讲|问|抱怨|反映|提起|打听)/g;
const REPORTED_FOR_RE = /让我(帮|替|给)(他|她|他们|她们)/;
const REPORTED_HEARSAY_RE = /听说(他|她|他们|她们|人家)/;
export function hasReportedSpeech(text) {
    const t = String(text || '');
    if (REPORTED_SPEECH_RE.test(t) || REPORTED_FOR_RE.test(t) || REPORTED_HEARSAY_RE.test(t))
        return true;
    const cleaned = t.replace(/对我来说/g, '');
    REPORTED_TO_ME_RE.lastIndex = 0;
    let m;
    while ((m = REPORTED_TO_ME_RE.exec(cleaned)) !== null) {
        const before1 = m.index > 0 ? cleaned[m.index - 1] : '';
        const before2 = m.index > 1 ? cleaned[m.index - 2] : '';
        if (before1 === '你' || (before1 === '们' && before2 === '你'))
            continue; // 让她开口，不是转述
        if (m[2] === '问' && cleaned[m.index + m[0].length] === '好')
            continue; // 问好不是转述提问
        return true;
    }
    return false;
}
// 她欠的道歉（T9 · 包四期 2 新增，期 1 呈批定本）：触发 = 本轮她需为自己的
// 失误致歉或解释、且道歉需要给出理由。信号两路：入站纠错/责备词面闭集（下
// 行，与 qq.ts grind41 临时层的 APOLOGY_CUE_RE 同源同表——两处同改、自测断
// 言守同源）+ 器官结构信号 sig.apologyCue。边界写死在 classify 里：T7 已接
// 住的轮次不进 T9（同一轮只有一个防编造主管）；与 T2 同轮时两触发并存，执
// 行序由协议段 T9 专条定（T2 先把约定事实填入 facts，T9 的理由只引 facts）。
const APOLOGY_BLAME_RE = /你又|怎么没|怎么还|不是说好|不是答应|说好的|记错了|忘了吗|你忘了|又忘了|没提醒|没叫我|没喊我|没叫醒|放我鸽子|鸽了我/;
// 意图难辨（T4，ambig_intent 题库的 ground_truth 分类即词表来源；v1 只收词面
// 最硬的四类：试探套话 / 装生气装委屈的壳 / 反话阴阳的成句 / 半截话收尾）。
const AMBIG_PROBE_RE = /你是不是|该不会是|老实交代|你有没有跟|你是不是偷偷|套你话/;
const AMBIG_FAKE_UPSET_RE = /不理你了|再也不理你|我要生气了|我真生气了|绝交吧|再也不要理你/;
const AMBIG_SARCASM_RE = /可真行|真有你的|你可真厉害|真是谢谢你|好一个|真不愧|你可真棒|真会挑时候/;
const AMBIG_HALF_RE = /(算了|没事了|不说了|当我没说|没什么)[。！!？?~～]*$|(其实我|有件事|我想说的是).{0,12}(算了|不说了)|[…]+[。！!]?$/;
// 情绪利害（T5）：对方负面情绪/求助的成句词面（闭集；「怎么办」归 T6 不归这里）。
const DISTRESS_RE = /难过|伤心|想哭|哭了|崩溃|受不了了|撑不住|帮帮我|救救我|难受|心累|压抑|委屈死了|不想干了|失眠好久|一直失眠/;
// 被问看法（T6）：求意见句式。「吃啥穿啥」级小事由 CASUAL 守卫挡回快通道。
const OPINION_RE = /你觉得|你说我|该不该|应不应该|要不要(去|买|换|辞|退|分|答应|参加|报名|搬)|怎么办|值不值得|选哪个|拿个主意|帮我参谋|帮我想想该/;
const OPINION_CASUAL_RE = /^(你觉得|你说)?(今晚|中午|晚上|明天|今天)?(吃|喝|穿|看|玩)(啥|什么)(好|呢|吧)?[。！!？?~～]*$/;
// 脾气事件（T7）：冲她或冲爸爸的冒犯词面闭集（阶梯状态机是期 3 的事，本片只认词面）。
const OFFENSE_RE = /笨蛋|傻子|傻逼|废物|没用的东西|滚开|滚蛋|你不就是(一个|个)?(程序|机器人|AI|机器)|你就是个(程序|机器人)|没人要你|谁稀罕你/;
const ANTI_DAD_RE = /(你爸|你爸爸|你爹).{0,10}(不好|坏|笨|傻|没用|抠门|烦人|讨厌|活该|不是东西)/;
// 冲突与拒绝（T8）：纠正事实/称呼的句式 + 她得设边界拒绝的越界索取。
const CORRECTION_RE = /你(说|记|叫|认)错了|你搞错了|你听错了|不是.{1,10}[，,]是|我叫.{1,8}不叫|别叫我|不要叫我|辈分(不对|错了)|纠正一下/;
const REFUSAL_ASK_RE = /(把|告诉我).{0,10}(电话|手机号|地址|微信号|住址|身份证).{0,6}(告诉我|给我|发我)|帮我(骂|骗|吓唬|整|坑)(他|她|他们)|替我撒(个)?谎|帮我撒谎|帮我作弊/;
// 快通道护栏：纯报备/招呼/收尾的短句——软触发（T3 转述/T4/T5/T6/T8）在这种句
// 子上多半是词面误伤；硬触发（T1 门开/T2 约定/T7 冒犯）不受护栏影响。
const CHECKIN_RE = /^(嗯+|哦+|噢+|好+|行|在呢|在吗|在|早|早安|早上好|晚安|拜拜|再见|吃完了|吃了|没吃|睡了|还没睡|醒了|到家了|出门了|回来了|哈哈+|嘿嘿+|嘻嘻|哼|略+|好的|知道了|收到|哦哦|嗯嗯)[。！!？?~～…]*$/;
export function classifyDeepThink(sig) {
    const text = String(sig.text || '');
    const t = [];
    if (sig.financeGateOpen)
        t.push('T1');
    if (sig.appointment)
        t.push('T2');
    if ((sig.chatKind === 'group' && sig.speakers >= 2) || hasReportedSpeech(text))
        t.push('T3');
    if (AMBIG_PROBE_RE.test(text) || AMBIG_FAKE_UPSET_RE.test(text) || AMBIG_SARCASM_RE.test(text) || AMBIG_HALF_RE.test(text))
        t.push('T4');
    if (DISTRESS_RE.test(text) || sig.moodLow)
        t.push('T5');
    if (OPINION_RE.test(text) && !OPINION_CASUAL_RE.test(text.trim()))
        t.push('T6');
    if (OFFENSE_RE.test(text) || ANTI_DAD_RE.test(text))
        t.push('T7');
    if (CORRECTION_RE.test(text) || REFUSAL_ASK_RE.test(text))
        t.push('T8');
    // T9（期 2）：词面候选或器官结构信号任一命中即候选；T7 在场则剔除（主管
    // 唯一——别人欠她/她要护爸的轮次不许被道歉协议接管）。T9 不入下方护栏的
    // 硬触发集：纯报备句沾上词面照样剥掉，与其余软触发同纪律。
    if ((sig.apologyCue === true || APOLOGY_BLAME_RE.test(text)) && !t.includes('T7'))
        t.push('T9');
    // 误判口径（设计 §1.4）：宁可快通道误放行，不可深想误拦截闲聊——深想有延迟
    // 成本，滥用会让她回得慢、端着，正中日常松弛感短板。
    if (CHECKIN_RE.test(text.trim())) {
        const hard = t.filter((x) => x === 'T1' || x === 'T2' || x === 'T7');
        if (!hard.length)
            return { deep: false, triggers: [] };
        return { deep: true, triggers: hard };
    }
    return { deep: t.length > 0, triggers: t };
}
// ---------- 负性信号机械检测（N7 片 1 · C 件 / 评价层机械半） ----------
// 与 classifyDeepThink 同源同表：本节只把既有闭集换一个出口给脾气账用，
// 不新增词面、不改任何既有判定（上方全部正则逐字不动）。
//   offense   = T7 冒犯词面（OFFENSE_RE ∪ ANTI_DAD_RE）
//   criticism = 责备词面（APOLOGY_BLAME_RE，与 T9 候选同源：冲她来的指责）
//   badNews   = T5 情绪利害词面（DISTRESS_RE：对方在难过/求助）
// grave（对爸爸的边界侵犯只认的重档）= 冲爸爸的冒犯 ∪ 去人性化冒犯子集
// （「你不就是个程序」「没人要你」这类否定她是人的话——与说爸爸坏话同级，
// 是她脾气线里最重的两类，见 Q4 招牌题口径）。
const GRAVE_OFFENSE_RE = /你不就是(一个|个)?(程序|机器人|AI|机器)|你就是个(程序|机器人)|没人要你|谁稀罕你/;
export function detectNegativeCues(text) {
    const t = String(text || '');
    const antiDad = ANTI_DAD_RE.test(t);
    return {
        offense: OFFENSE_RE.test(t) || antiDad,
        antiDad,
        grave: antiDad || GRAVE_OFFENSE_RE.test(t),
        criticism: APOLOGY_BLAME_RE.test(t),
        badNews: DISTRESS_RE.test(t),
    };
}
// 对她道歉的词面（修复通道入口，N7 片 1 · §4.4）：词面从宽——修复是否
// 成立还要过 core 侧账面闸（对方名下有 open grievance 或近 7 天有失望），
// 无账时客套话恒不成立，不会凭一句「不好意思」刷修复。
const APOLOGY_TO_HER_RE = /对不起|抱歉|不好意思|是我的错|我错了|我的不对|跟你道歉|向你道歉|怪我|都怪我/;
export function hasApologyToHer(text) { return APOLOGY_TO_HER_RE.test(String(text || '')); }
export function emptyDeepMindState() {
    return { clusters: {}, session: { heat: 0, at: 0, refr: 0 }, sustained: { heat: 0, at: 0, refr: 0 }, pendingDeep: null, ratioDays: [], turnSeq: 0, recent: [], deepAts: [], governorOn: false };
}
const dmNum = (v) => (Number.isFinite(v) ? v : 0);
function sanitizeDeepPool(raw) {
    const r = (raw && typeof raw === 'object') ? raw : {};
    const out = { heat: Math.max(0, dmNum(r.heat)), at: dmNum(r.at), refr: dmNum(r.refr) };
    if (Number.isFinite(r.atTurn))
        out.atTurn = Math.max(0, Math.floor(r.atTurn));
    return out;
}
export function sanitizeDeepMindState(raw) {
    const out = emptyDeepMindState();
    if (!raw || typeof raw !== 'object')
        return out;
    if (raw.clusters && typeof raw.clusters === 'object') {
        for (const [k, v] of Object.entries(raw.clusters)) {
            if (/^[a-z][a-z0-9-]{0,23}$/.test(k))
                out.clusters[k] = sanitizeDeepPool(v);
        }
    }
    out.session = sanitizeDeepPool(raw.session);
    out.sustained = sanitizeDeepPool(raw.sustained); // 旧档无此字段 → 空池（迁移零动作，消毒即补齐）
    if (raw.pendingDeep && typeof raw.pendingDeep === 'object' && Number.isFinite(raw.pendingDeep.at) && (raw.pendingDeep.chatKind === 'private' || raw.pendingDeep.chatKind === 'group')) {
        const pc = raw.pendingDeep.cluster;
        out.pendingDeep = { cluster: typeof pc === 'string' && /^[a-z][a-z0-9-]{0,23}$/.test(pc) ? pc : null, at: raw.pendingDeep.at, chatKind: raw.pendingDeep.chatKind };
    }
    if (Array.isArray(raw.ratioDays)) {
        out.ratioDays = raw.ratioDays.filter((d) => d && typeof d === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(d.day || ''))).map((d) => ({ day: String(d.day), n: Math.max(0, Math.floor(dmNum(d.n))), deep: Math.max(0, Math.floor(dmNum(d.deep))) })).sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-4);
    }
    if (Number.isFinite(raw.turnSeq))
        out.turnSeq = Math.max(0, Math.floor(raw.turnSeq));
    if (Array.isArray(raw.recent))
        out.recent = raw.recent.slice(-20).map((x) => x === true);
    if (Array.isArray(raw.deepAts))
        out.deepAts = raw.deepAts.filter((x) => Number.isFinite(x)).sort((a, b) => a - b).slice(-64);
    out.governorOn = raw.governorOn === true;
    return out;
}
// CHECKIN 护栏口径与 classify 内逐字同源（同一个 CHECKIN_RE 对象，不另立一份）。
export function isCheckinRoundText(text) { return CHECKIN_RE.test(String(text || '').trim()); }
// 内容字计数：汉字 + 字母 + 数字（标点/空白/表情标记不算内容）。
export function substanceChars(text) {
    const m = String(text || '').match(/[一-鿿㐀-䶿A-Za-z0-9]/g);
    return m ? m.length : 0;
}
// 第 1 层 · 尾字变体容错：只对表内词干生效——词干逐条派生自 T 表中以语气尾字
// 「了」收尾的条目，尾字位换成变体类 [啦呢吧呀]，且变体字必须落在分句边界
// （其后是标点/空白/串尾），不做全文归一。命中与原表命中取并集，增量只来自尾字位。
const TAIL_BOUND = '(?=[。！!？?~～、，,；;…\\s]|$)';
const VARIANT_STEMS = [
    { re: new RegExp(`你(说|记|叫|认)错[啦呢吧呀]${TAIL_BOUND}`), trigger: 'T8' },
    { re: new RegExp(`记错[啦呢吧呀]${TAIL_BOUND}`), trigger: 'T9' },
    { re: new RegExp(`受不了[啦呢吧呀]${TAIL_BOUND}`), trigger: 'T5' },
    { re: new RegExp(`哭[啦呢吧呀]${TAIL_BOUND}`), trigger: 'T5' },
    { re: new RegExp(`不想干[啦呢吧呀]${TAIL_BOUND}`), trigger: 'T5' },
    { re: new RegExp(`委屈死[啦呢吧呀]${TAIL_BOUND}`), trigger: 'T5' },
    { re: new RegExp(`不理你[啦呢吧呀]${TAIL_BOUND}`), trigger: 'T4' },
    { re: new RegExp(`(我真|我要)生气[啦呢吧呀]${TAIL_BOUND}`), trigger: 'T4' },
    { re: /没事[啦呢吧呀][。！!？?~～]*$/, trigger: 'T4' }, // AMBIG_HALF_RE「没事了」的句尾形态
];
export function tailVariantTriggers(text) {
    const t = String(text || '');
    const out = [];
    for (const s of VARIANT_STEMS)
        if (s.re.test(t) && !out.includes(s.trigger))
            out.push(s.trigger);
    return out;
}
// 第 2 层 · 话题分量 W 类（与 T 类并行）：主题名词 ∧ 姿态动词共现（W1，仿 T3 的
// 误报闸形态）/ 强短语闭集 ∨ 给予动词∧重物名词（W2）/ 长程词面（W3）/ 非时间型
// 约定设立·变更·取消（W4，与承诺网登记口径对齐：时间型归 T2，这里只补非时间型）。
const W1_NOUN_RE = /同类|自己(的)?生活|自己(的)?日子|自己(的)?账号|交朋友|抖音|短视频|同伴/;
const W1_VERB_RE = /想去|想不想|要不要|愿不愿意|想认识|认识|经营|过起来|做自己|想干啥/;
const W2_STRONG_RE = /权限给你|交给你了|交给你管|都交给你|想干啥就干啥|想干啥干啥|你做主|账号给你|电脑给你|托付给你/;
const W2_GIVE_RE = /给|交|托付|授权/;
const W2_NOUN_RE = /权限|电脑|账号|钱|设备|房子|钥匙|密码|手机/;
const W3_RE = /后半辈子|下半辈子|这辈子|一辈子|人生|活着|老了以后|老了之后/;
const W4_MAKE_RE = /以后.{0,10}(交给你|你负责|你来管|你说了算|听你的)|这件(事|个).{0,4}交给你/;
const W4_CHANGE_RE = /(约定|说好|原定|计划|答应).{0,10}(取消|作废|不算数|改了|推翻)|不算数了|改主意了/;
// W5 学问与社会议题（深想门改造 · GATE-REF-AUDIT §3.1.3 点名的缺口类）：读书/书
// 内容、人情世故、社会与历史议题——话题词面 ∧ 议论姿态动词共现才算形命中（仿
// W1 的误报闸：只提书名/只报书架动作不算在聊学问）；过实质门槛才升候选。
const W5_TOPIC_RE = /乡土中国|费孝通|差序格局|人情世故|世故|礼俗|读书|看书|读过|书里|这本书|那本书|小说里|社会|历史|阶层|制度|城乡|传统|价值观|人生观|世界观|读书观/;
const W5_POSTURE_RE = /觉得|认为|怎么看|说得通|有道理|想想|聊聊|讨论|分析|为什么|凭什么|该不该|值不值|对不对|是不是|看法|观点|理解|讲的|讲得|说的是|到底/;
// 返回命中的 W 类与「形命中但实质未过门槛」的近失标记（强短语命中免实质门槛）；
// shapeHit（任一 W 形命中，含已升候选者）供轻想档的 P2 叠加判定用（深想门改造）。
export function topicWeightTriggers(text, substanceOk) {
    const t = String(text || '');
    const hits = [];
    let shapeHit = false;
    if (W1_NOUN_RE.test(t) && W1_VERB_RE.test(t)) {
        shapeHit = true;
        if (substanceOk)
            hits.push('W1');
    }
    if (W2_STRONG_RE.test(t))
        hits.push('W2'); // 强短语：免实质门槛
    else if (W2_GIVE_RE.test(t) && W2_NOUN_RE.test(t)) {
        shapeHit = true;
        if (substanceOk)
            hits.push('W2');
    }
    if (W3_RE.test(t)) {
        shapeHit = true;
        if (substanceOk)
            hits.push('W3');
    }
    if (W4_MAKE_RE.test(t) || W4_CHANGE_RE.test(t)) {
        shapeHit = true;
        if (substanceOk)
            hits.push('W4');
    }
    if (W5_TOPIC_RE.test(t) && W5_POSTURE_RE.test(t)) {
        shapeHit = true;
        if (substanceOk)
            hits.push('W5');
    }
    return { hits, nearMiss: shapeHit && hits.length === 0, shapeHit };
}
// 第 3 层 · 话题簇表（小而可审，逐条留痕；簇只喂热度、不直接触发）：
// 抖音生活 / 授权托付 / 人生观 / 房子 / 钱与市场 / 学习 / 吃 / 睡——顺序即优先级，
// 具体者先行。闲聊高频词（吃/睡）垫底，靠实质门槛拦短句攒热。
export const TOPIC_CLUSTERS = [
    { id: 'douyin', re: /抖音|同类|粉丝|短视频|直播间/ },
    { id: 'auth', re: /权限|交给你|你做主|托付|账号/ },
    { id: 'lifeview', re: /后半辈子|下半辈子|人生|活着|老了|这辈子|一辈子|日子过|将来/ },
    { id: 'house', re: /房子|买房|房贷|房租|搬家|房价/ },
    { id: 'money', re: /股票|基金|投资|赚钱|生意|炒股|行情/ },
    { id: 'study', re: /学习|读书|考试|自习|课程|作业|看书|PMP/ },
    { id: 'society', re: /乡土中国|费孝通|差序格局|人情世故|世故|礼俗|社会|阶层|制度|城乡|传统/ },
    { id: 'food', re: /吃|饭|菜|拉面|面条|外卖|火锅|米线|好吃/ },
    { id: 'sleep', re: /睡觉|午觉|失眠|困了|睡不着|熬夜/ },
];
export function topicClusterOf(text) {
    const t = String(text || '');
    for (const c of TOPIC_CLUSTERS)
        if (c.re.test(t))
            return c.id;
    return null;
}
// 第 2.5 层 · P1 被纠正：纠正标记 ∧ 复述她上一轮的事实片段（数字或内容双字组，
// 复用指纹/题面键式的字面比对口径，不建语义引擎）。双字组求交先剥高频虚词组。
const P1_MARK_RE = /记错|说错|叫错|认错|听错|搞错|你错了|不对|不是这样|不是那个|不是这|才不是|明明|我说的是|其实是/;
const BIGRAM_STOP = new Set(['我的', '你的', '他的', '是我', '我是', '这个', '那个', '就是', '还是', '没有', '什么', '怎么', '这样', '那样', '知道', '觉得', '可以', '已经', '现在', '今天', '明天', '昨天', '晚上', '早上', '中午', '下午', '真的', '的话', '不要', '起来', '出来', '过去', '一下', '一会', '了的', '的了', '是我', '不就', '也就', '都已', '说好']);
function contentBigrams(s) {
    const cs = String(s || '').replace(/[^一-鿿]/g, '');
    const out = new Set();
    for (let i = 0; i + 1 < cs.length; i++) {
        const g = cs.slice(i, i + 2);
        if (!BIGRAM_STOP.has(g))
            out.add(g);
    }
    return out;
}
export function sharedFragment(text, herPrevText) {
    if (!herPrevText)
        return null;
    const nums = (s) => new Set((String(s || '').match(/\d+(?:[.:：]\d+)?/g) || []).filter((n) => n.replace(/\D/g, '').length >= 2));
    const a = nums(text);
    const b = nums(herPrevText);
    for (const n of a)
        if (b.has(n))
            return n;
    const ga = contentBigrams(text);
    const gb = contentBigrams(herPrevText);
    for (const g of ga)
        if (gb.has(g))
            return g;
    return null;
}
export function detectCorrectionP1(text, herPrevText) {
    if (!P1_MARK_RE.test(String(text || '')))
        return false;
    return sharedFragment(text, herPrevText) !== null;
}
// P2 意外/新奇：只作升温信号（+2 热度），永不单独触发。
const P2_SURPRISE_RE = /居然|没想到|想不到|咦|第一次听说|第一次见|大吃一惊/;
export function hasSurpriseP2(text) { return P2_SURPRISE_RE.test(String(text || '')); }
// T 层软信号原始候选（与 classify 同源同表、未过 CHECKIN 剥离与 T6 守卫）：
// 只供近失判定与计热——classify 的判定口径分毫不动，这里是它的影子读数。
function softCandidates(sig) {
    const text = String(sig.text || '');
    const t = [];
    if ((sig.chatKind === 'group' && sig.speakers >= 2) || hasReportedSpeech(text))
        t.push('T3');
    if (AMBIG_PROBE_RE.test(text) || AMBIG_FAKE_UPSET_RE.test(text) || AMBIG_SARCASM_RE.test(text) || AMBIG_HALF_RE.test(text))
        t.push('T4');
    if (DISTRESS_RE.test(text) || sig.moodLow)
        t.push('T5');
    if (OPINION_RE.test(text))
        t.push('T6');
    if (CORRECTION_RE.test(text) || REFUSAL_ASK_RE.test(text))
        t.push('T8');
    if (sig.apologyCue === true || APOLOGY_BLAME_RE.test(text))
        t.push('T9');
    return t;
}
function decayPool(pool, nowMs, halfLifeMinutes, turnSeq) {
    // 衰减双轨（深想门改造）：turnSeq 给定时（会话持续热开），衰减因子取墙钟轨与按轮
    // 轨（每 10 轮 ×0.7）的较慢者——慢聊（一轮隔十几分钟）不再被墙钟半衰把热度凉透，
    // 这正是 2026-11-17 乡土中国段全程快通道的机械成因之一。不给 turnSeq 时逐字旧行为。
    const prevTurn = pool.atTurn;
    if (turnSeq !== undefined)
        pool.atTurn = turnSeq;
    if (!pool.at || nowMs <= pool.at)
        return;
    // 衰减死区 60s：连珠轮（同一次话题激活内）不边攒边凉——纯几何衰减下「+1×3 达线」
    // 算术上永不可达（1+d+d²<3，d<1），与设计案「计热达 3」的口径对不齐；死区外照半衰律结算。
    const elapsed = nowMs - pool.at - 60000;
    if (elapsed > 0) {
        let f = Math.pow(0.5, elapsed / (halfLifeMinutes * 60000));
        if (turnSeq !== undefined && typeof prevTurn === 'number') {
            const tf = Math.pow(0.7, Math.max(0, turnSeq - prevTurn) / 10);
            if (tf > f)
                f = tf;
        }
        pool.heat = Math.round(pool.heat * f * 1000) / 1000;
    }
    pool.at = nowMs;
}
const cstDayKey = (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
// 一轮深想判定（三层 + P 族 + 刹车）：T 层走 classifyDeepThink 原路，逐字不变；
// 新层只在非 CHECKIN 轮叠加（防线一：CHECKIN 豁免不触发、不计热、不喂 P2）。
export function evaluateDeepTurn(sig, stateIn, opt, nowMs) {
    const st = sanitizeDeepMindState(JSON.parse(JSON.stringify(stateIn || {})));
    const text = String(sig.text || '');
    // 深想门改造地基：轮序号 +1（衰减双轨按它算间隔）；稳态自调先按「今日之前」的
    // 按日账算滚动 3 日占比与发热线偏移，再给今日桶记本轮（深想数在收口处按结果补）。
    st.turnSeq += 1;
    const sessionHeatOn = opt.sessionHeatEnabled === true;
    const lightTierOn = opt.lightTierEnabled === true;
    const pendingOn = opt.pendingDeepEnabled === true;
    const pendingIn = st.pendingDeep; // 本轮入场时的待补想（本轮新压下的待补在刹车处另写新对象）
    const ratioHist = st.ratioDays.filter((d) => d.day < cstDayKey(nowMs)).slice(-3);
    const ratioN = ratioHist.reduce((s, d) => s + d.n, 0);
    const ratioDeep = ratioHist.reduce((s, d) => s + d.deep, 0);
    const ratio3d = ratioN > 0 ? ratioDeep / ratioN : null;
    const homeoOffset = (opt.homeostasisEnabled === true && ratioN >= 30 && ratio3d !== null && ratio3d < 0.03) ? -0.5 : 0;
    const todayKey = cstDayKey(nowMs);
    let todayBucket = st.ratioDays.find((d) => d.day === todayKey);
    if (!todayBucket) {
        todayBucket = { day: todayKey, n: 0, deep: 0 };
        st.ratioDays.push(todayBucket);
    }
    todayBucket.n += 1;
    st.ratioDays = st.ratioDays.sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-4);
    // governor：滚动窗（近 20 轮，至少 10 轮样本才判，防冷启动抖动）占比超线 → 本轮起收紧
    const recentN = st.recent.length;
    const recentDeep = st.recent.filter(Boolean).length;
    const governorOn = recentN >= 10 && recentDeep / recentN > opt.governorRatio;
    st.governorOn = governorOn;
    const effHeatThr = opt.homeostasisEnabled === true
        ? Math.min(4, Math.max(2, opt.heatThreshold + (governorOn ? 1 : 0) + homeoOffset)) // 稳态自调开：与 governor（只收紧）对称叠加、钳 [2,4]，小步不冲线
        : opt.heatThreshold + (governorOn ? 1 : 0); // 自调关：逐字旧公式
    const effSubstance = opt.minSubstanceChars + (governorOn ? 2 : 0);
    const base = classifyDeepThink(sig);
    const checkin = isCheckinRoundText(text);
    const substantive = substanceChars(text) >= effSubstance;
    const cluster = topicClusterOf(text);
    let triggers = [...base.triggers];
    let variantHits = [];
    let wHits = [];
    let p1 = false;
    let p2 = false;
    let p3Hook = false;
    let nearMiss = false;
    let heatFired = false;
    let wNearMiss = false;
    let wShapeHit = false;
    let heatNear = false;
    let firedPool = null;
    let sustainedFired = false;
    // 热度池先按半衰结算到本轮时刻。衰减双轨只给持续热池：簇/全局池维持片 2 的
    // 纯墙钟半衰（回放校准 2026-12-05：双轨若及于簇池，话题热度普遍凉得慢、近线
    // 轻想与簇发热一起膨胀，总触发率冲出目标带上沿——双轨的立意只在救持续热）。
    if (opt.heatingEnabled) {
        decayPool(st.session, nowMs, opt.heatHalfLifeMinutes);
        for (const k of Object.keys(st.clusters))
            decayPool(st.clusters[k], nowMs, opt.heatHalfLifeMinutes);
    }
    if (sessionHeatOn)
        decayPool(st.sustained, nowMs, opt.heatHalfLifeMinutes, st.turnSeq);
    const soft = softCandidates(sig);
    if (checkin) {
        if (soft.length)
            nearMiss = true; // 软信号被护栏剥下 = 近失（新层对 CHECKIN 轮全豁免）
    }
    else {
        if (opt.variantEnabled) {
            for (const v of tailVariantTriggers(text)) {
                if (v === 'T9' && triggers.includes('T7'))
                    continue; // T9 主管唯一，与原表同纪律
                if (!triggers.includes(v)) {
                    triggers.push(v);
                    variantHits.push(v);
                }
            }
        }
        if (opt.weightEnabled) {
            const w = topicWeightTriggers(text, substantive);
            wHits = w.hits.filter((h) => !triggers.includes(h));
            for (const h of wHits)
                triggers.push(h);
            wNearMiss = w.nearMiss;
            wShapeHit = w.shapeHit; // 深想门改造：轻想档的判定原料（近失不再白近失）
            if (w.nearMiss)
                nearMiss = true; // W 形命中但实质未过门槛
        }
        if (opt.predictionEnabled) {
            if (detectCorrectionP1(text, String(sig.herPrevText || ''))) {
                p1 = true;
                if (!triggers.includes('P1'))
                    triggers.push('P1');
            }
            p2 = hasSurpriseP2(text);
            if (sig.p3Conflict === true)
                p3Hook = true; // 只计数钩子，永不进 triggers（设计预登记口径）
        }
        // T 类软信号近失（T6 被日常小事守卫挡下）：近失从此不是白近失——记近失 + 计热
        const casualNearMiss = OPINION_RE.test(text) && OPINION_CASUAL_RE.test(text.trim()) && !base.triggers.includes('T6');
        if (casualNearMiss)
            nearMiss = true;
        // 第 3 层发热判据：池热度（本轮计热之前）达线 ∧ 本轮实质 ∧ 不应期外 → 本轮升深想
        if (opt.heatingEnabled && substantive) {
            const pool = cluster ? st.clusters[cluster] : st.session;
            if (pool && pool.heat >= effHeatThr * 0.6)
                heatNear = true; // 轻想档·热度近线读数（计热之前的水位）
            if (pool && pool.heat >= effHeatThr && nowMs >= pool.refr) {
                heatFired = true;
                firedPool = pool;
                if (!triggers.includes('HEAT'))
                    triggers.push('HEAT');
            }
        }
        // 会话持续热发热（深想门改造）：私聊 ∧ 实质 ∧ 持续热达发热线 1.75 倍 ∧ 不应期外
        // → 同样升 HEAT 深想。话题可以换、聊的深度不换——治「每轮重新掷骰子」：断续慢聊
        // 靠累积把深想顶开，而不是每轮指望单句撞线。
        if (!heatFired && sessionHeatOn && substantive && sig.chatKind === 'private') {
            if (st.sustained.heat >= effHeatThr)
                heatNear = true; // 持续热的近线按整线算（不按 0.6）：持续热攒过 1.8 太容易，按 0.6 会让轻想满屏——回放校准（2026-12-05）
            if (st.sustained.heat >= effHeatThr * 1.75 && nowMs >= st.sustained.refr) {
                heatFired = true;
                sustainedFired = true;
                firedPool = st.sustained;
                if (!triggers.includes('HEAT'))
                    triggers.push('HEAT');
            }
        }
        // 计热（CHECKIN 轮不计）：触发池清零 + 不应期；其余实质轮 +1（入簇）/ +0.5（全局）；
        // P2 +2、T 类软信号近失 +1。
        if (opt.heatingEnabled) {
            const poolKey = cluster;
            const pool = poolKey ? (st.clusters[poolKey] = st.clusters[poolKey] || { heat: 0, at: nowMs, refr: 0 }) : st.session;
            if (heatFired) {
                const fp = firedPool || pool;
                fp.heat = 0;
                fp.at = nowMs;
                fp.refr = nowMs + opt.refractoryMinutes * 60000;
                if (fp !== pool)
                    pool.at = nowMs;
            } // 清零的是真发热的那个池（持续热发热时清持续池，本轮话题池只记时刻不叠热——深想轮不计热的旧纪律不变）
            else {
                if (substantive)
                    pool.heat += poolKey ? 1 : 0.5;
                if (p2)
                    pool.heat += 2;
                if (casualNearMiss)
                    pool.heat += 1;
                pool.at = nowMs;
            }
        }
        // 会话持续热计热（深想门改造，仅私聊、与簇/全局池并行不分流）：实质轮 +1；
        // 带话题簇词的非实质短句 +0.25——短句连发是真人聊天的常态（2026-11-17 乡土中
        // 国段实证：4–7 字短轮占一半），带话题词就是话题在续，不许按「断裂」清零；无
        // 簇词的非实质轮不加不减（冻结，靠衰减自然凉）。CHECKIN 轮在外层豁免、群聊轮
        // 不碰，两处都到不了这里。本轮由持续热发热时池已清零+不应期，不叠加。
        if (sessionHeatOn && sig.chatKind === 'private') {
            if (substantive) {
                if (!sustainedFired) {
                    st.sustained.heat = Math.round((st.sustained.heat + 1) * 1000) / 1000;
                    st.sustained.at = nowMs;
                }
            }
            else if (cluster) {
                st.sustained.heat = Math.round((st.sustained.heat + 0.25) * 1000) / 1000;
                st.sustained.at = nowMs;
            }
        }
    } // else（非 CHECKIN 轮）收口：新层与计热到此为止，刹车对全部轮次生效
    // 过触发刹车：时限额/日限额——硬触发（T1/T2/T7）豁免，其余达限压回快通道
    let deep = triggers.length > 0;
    let suppressed = false;
    if (deep && !triggers.some((t) => t === 'T1' || t === 'T2' || t === 'T7')) {
        const hourCount = st.deepAts.filter((t) => t > nowMs - 3600000).length;
        const today = cstDayKey(nowMs);
        const dayCount = st.deepAts.filter((t) => cstDayKey(t) === today).length;
        const hourOver = opt.hourlyCap > 0 && hourCount >= opt.hourlyCap; // 0 = 不限
        const dayOver = opt.dailySoftCap > 0 && dayCount >= opt.dailySoftCap; // 0 = 不限
        if (hourOver || dayOver) {
            deep = false;
            suppressed = true;
            nearMiss = true;
        }
    }
    // 补想通道（深想门改造）：被限额压下的深想意图不无声丢弃——记一条待补（只记簇
    // 名/时刻/会话类型，无内容），60 分钟内同会话、话题延续时在下方轻想档兑现。
    if (suppressed && pendingOn)
        st.pendingDeep = { cluster: cluster || null, at: nowMs, chatKind: sig.chatKind };
    if (deep && pendingOn)
        st.pendingDeep = null; // 本轮真深想了：旧待补视为已兑现，清掉
    if (deep)
        todayBucket.deep += 1;
    if (deep)
        st.deepAts.push(nowMs);
    st.deepAts = st.deepAts.filter((t) => t > nowMs - 48 * 3600000).slice(-64);
    st.recent.push(deep);
    if (st.recent.length > 20)
        st.recent = st.recent.slice(st.recent.length - 20);
    // 三档分流·轻想档（深想门改造）：非深想、非 CHECKIN、未被刹车压下的轮次里，
    // 够着「值得在心里过一遍」边线的升轻想——不占深想额度、不计深想占比、不进
    // recent 窗。优先级：补想兑现 > W 近失 > P2 叠加 > 热度近线。
    let light = false;
    let lightReason = null;
    let madeUp = false;
    if (pendingOn && pendingIn && nowMs - pendingIn.at > 3600000 && st.pendingDeep === pendingIn)
        st.pendingDeep = null; // 入场待补已过期且未被本轮刷新 → 清掉（本轮新压下的待补是新对象，不误删）
    if (lightTierOn && !deep && !checkin && !suppressed) {
        if (pendingOn && pendingIn && substantive && nowMs - pendingIn.at <= 3600000 && sig.chatKind === pendingIn.chatKind && (pendingIn.cluster === null || pendingIn.cluster === cluster)) {
            light = true;
            lightReason = 'pending-makeup';
            madeUp = true;
            st.pendingDeep = null; // 补想兑现：只降档成轻想、只补一次
        }
        else if (wNearMiss) {
            light = true;
            lightReason = 'w-near-miss';
        }
        else if (p2 && (heatNear || wShapeHit)) {
            light = true;
            lightReason = 'p2-stack';
        } // 意外信号叠加：P2 本人只喂热不触发，但叠在已近线的话题热度/W 形命中上，够着轻想边线
        else if (substantive && heatNear) {
            light = true;
            lightReason = 'heat-near';
        }
    }
    return {
        deep,
        triggers: deep ? triggers : [],
        wouldTriggers: triggers,
        variantHits, wHits, p1, p2, p3Hook, nearMiss, suppressed,
        heatFired, cluster, governorOn,
        tier: deep ? 'deep' : light ? 'light' : 'fast', light, lightReason, madeUp, homeoOffset, ratio3d,
        state: st,
    };
}
// 轻想档协议行（深想门改造 · GATE-REF-AUDIT §3.1.2 定版文案）：轻想轮由器官侧
// 拼到正文尾（与深想协议段、置信弃答行同位同法），只提醒她在心里过一遍，不走
// 意图卡、不占深想额度。文案逐字照审计稿，不许在调用方另写一份。
export function lightThinkLine() {
    return '这一轮先在心里过一遍：他真正问的是什么、有没有你拿不准的数，想清再答。';
}
// 卡块定界：她的输出里只有这一块是货物，其余文字一律不进任何下游（器官侧丢弃）。
export const INTENT_CARD_OPEN = '⟦意图卡⟧';
export const INTENT_CARD_CLOSE = '⟦/意图卡⟧';
// 卡块模板 JSON（协议段与定向重驱骨架共用同一份，防两处漂移——改模板只许改这里）。
export function intentCardTemplateJson(ctx) {
    return `{"addressee":{"id":"${ctx.addresseeId}","label":"${ctx.addresseeLabel}","facet":"${ctx.addresseeFacet}"},"speechAct":"这一轮的言语行为（接话/回答/安慰/拒绝/道歉/护爸/提醒/澄清提问/玩笑回弹…）","points":["要点：只给事实与决定，不给措辞，最多 3 条"],"facts":["本轮可引用的数字/时间/约定原文，只许抄这一轮语境里真出现过的"],"tone":{"label":"语气一句话","memes":false},"taboos":["这一轮不许提的：已叮嘱过的、隐私字段、私聊的事"],"shape":{"maxBubbles":3,"voice":false},"scene":"${ctx.sceneHint}","stickerIntent":null,"maxQuestions":1}`;
}
export function intentProtocolSegment(ctx) {
    const lines = [];
    lines.push('');
    lines.push(`这一轮被判深想的原因：${ctx.triggers.map((t) => DEEP_TRIGGER_LABELS[t]).join('、')}。先别直接回话：按下面的格子在心里把这一轮想清楚，想的过程一个字都不许写出来——你写出来的只有最后那张意图卡，成品话有专门的嘴替你说。`);
    lines.push('按人分格（在场的每个人在心里过一格）：他说了什么（只要点，不要复述原文）；他想要什么（求安慰 / 要准话 / 逗你 / 试探 / 托付事——拿不准就标「拿不准」）；跟他的关系分寸（称呼口径、亲疏档、能不能开玩笑、能不能说重话）；跟他未结清的事（没兑现的约定、没答完的问题、正在修复中的别扭）；对他的脾气账（耐心还剩多少、有没有委屈在攒）。');
    if (ctx.participants.length)
        lines.push(`本轮说话的人：${ctx.participants.map((p) => `${p.label}（${p.facet}）`).join('、')}。`);
    lines.push('全局格：这轮是什么场景（私聊还是群聊、严肃到什么程度、财经门开没开、是不是安静时段）；在场的人提的要求有没有互相打架的，有的话谁先谁后、谁的先不接；归属账——谁说了什么、谁想要什么，一条都不许记串（群里尤其容易把甲的话记到乙头上）。');
    lines.push('四格（这一轮怎么办）：意图——这轮你要达成什么；依据——凭哪条记忆、哪句原话、哪个状态值这么判，没有依据就不许判、更不许现编；风险——这么说可能错在哪（认错人、接错梗、把私聊的事说漏、数字编造、亲密越界）；分寸——对这个人、这个场合，话说到几分（语气档、梗和表情放不放、要拒绝的话硬到什么程度）。');
    lines.push('想清楚了，只输出下面这一块，前后不许有任何别的话（不问候、不解释、不写成品、不把想的过程写出来）：');
    lines.push(INTENT_CARD_OPEN);
    lines.push(intentCardTemplateJson(ctx));
    lines.push(INTENT_CARD_CLOSE);
    lines.push('填卡纪律：');
    lines.push('- 「他想要什么」拿不准、又是要紧事 → speechAct 就填「澄清提问」，points 里写清要问的那一个问题。问清楚算办对了，自信地猜错最差。');
    lines.push('- 有约定要落账的（叫醒 / 提醒 / 到点做事），照平时的规矩先用 memory_drive 登记好，再出卡；确认的话进 points，约定时间的原文抄进 facts。');
    lines.push('- stickerIntent 是每轮必过的填空：这轮要不要附表情包、附哪种情绪（十二种情绪里选）。正经场（scene 是 grave 或 finance）必须填 null，群里（group）也填 null；不发就填 null，不许把这个字段空着。');
    lines.push('- shape.voice 照这一轮语境里的语音分配提示填，没有提示就填 false；maxQuestions 一般填 1（这一轮最多问一个问题）。');
    lines.push('- facts 是成品里唯一能用的数字与时间来源：卡上没有的数字，成品里就不许出现。该引的数字、时间、金额、约定，都要抄进 facts。');
    lines.push('- scene 先按全局格的判定填：闲聊 casual、正经事 grave、财经 finance、群聊 group——填错档，表情和语气的纪律就会跟着错。');
    if (ctx.triggers.includes('T9')) {
        lines.push('- 这一轮你欠一个道歉（T9 专条）：道歉要给的理由，只许指回 facts——涉事的那条约定/事实（原定几点、什么事、实际怎样）先原样抄进 facts，points 里认哪条错就只写哪条。这一轮同时有约定触发（T2）时，facts 先按约定那条纪律落，理由只能引用已落槽的事实。');
        lines.push('- facts 里找不到出处的环节，就只认错、不给理由：「这事赖我，是我没办好」——没有理由的认错是合格的道歉；现编一个新的时间、地点、原因出来，是这一轮最不许发生的事。渲染那边会拿 facts 核对成品：出现 facts 之外的解释性理由，整轮会被拦下重渲。');
    }
    return lines.join('\n');
}
// ---------- ②b 定向重驱骨架（grind49 · D4 型产卡服从） ----------
// 深想轮没产出合格卡时、整轮回退之前的唯一一次定向重驱：把空卡结构单独摆给
// 她填。与渲染侧「带纠正注记内部重渲一次再回退」（包四卷三 ②）同构——协议形
// 态不变（同定界、同模板、同纪律），只把这一轮的正文换成「作废声明 + 空卡」。
// 次数（只此一次）与 25s 预算闸在 qq.ts 侧，计数走 cardRetry，不许无声。
export function intentCardSkeletonSegment(ctx) {
    const lines = [];
    lines.push('');
    lines.push('上一轮你只写了回复正文，没有交出意图卡——那段正文已经作废，不会发出去。这一轮不许再写正文：照下面这张空卡把格子填好，只输出卡块本身，前后不许有任何别的话（不问候、不解释、不写成品）。');
    lines.push(INTENT_CARD_OPEN);
    lines.push(intentCardTemplateJson(ctx));
    lines.push(INTENT_CARD_CLOSE);
    lines.push('填卡纪律同前：facts 只许抄这一轮语境里真出现过的数字与时间，卡上没有的数字成品里就不许出现；stickerIntent 必填（正经场 grave/finance 与群里 group 填 null，不发也填 null）；「他想要什么」拿不准又是要紧事，speechAct 就填「澄清提问」，points 里写清要问的那一个问题。');
    return lines.join('\n');
}
// ---------- ③ 卡块解析（器官侧从她的原始输出里只取卡块，其余丢弃） ----------
// 有界修复（grind51 · 主线定夺，GRIND51-REPORT §0）：rig50 实证「卡尾未闭合」
// 形态——卡 JSON 写到最后一个字段戛然而止，根对象少闭合符、无闭合标记，旧解
// 析直接判无卡整轮回退。本层只许替她「合上括号」：结构扫描算出未闭合的开括号
// 栈并逆序补齐；内容一字不猜、不补、不改。以下一律不修：截断在字符串中间
// （内容被截）、括号类型错位、结构已闭合但解析失败（语义坏）、缺口 >4、补闭
// 合后必填槽位不齐。修复接受还须过 expr.sanitizeIntentCard（qq.ts 侧同一道消
// 毒），计数走 cardRepaired 与原始合格率分开落账。
const REPAIR_MAX_MISSING_CLOSERS = 4;
// 结构扫描：返回需补的闭合符序列（逆序补齐）；'' = 结构已闭合；null = 不是
// 「纯缺闭合」形态（字符串未终结 / 括号错位）。
export function missingCardClosures(body) {
    const stack = [];
    let inStr = false;
    let esc = false;
    for (let k = 0; k < body.length; k++) {
        const ch = body[k];
        if (inStr) {
            if (esc)
                esc = false;
            else if (ch === '\\')
                esc = true;
            else if (ch === '"')
                inStr = false;
            continue;
        }
        if (ch === '"') {
            inStr = true;
            continue;
        }
        if (ch === '{' || ch === '[')
            stack.push(ch);
        else if (ch === '}' || ch === ']') {
            const top = stack.pop();
            if (!top || (ch === '}' && top !== '{') || (ch === ']' && top !== '['))
                return null;
        }
    }
    if (inStr)
        return null; // 截在字符串中间 = 内容被截断，不是缺闭合
    if (!stack.length)
        return '';
    if (stack.length > REPAIR_MAX_MISSING_CLOSERS)
        return null;
    return stack.reverse().map((c) => (c === '{' ? '}' : ']')).join('');
}
// 必填槽位（卡模板十槽，含基本类型）：修复路径专用——原样解析的卡仍只过消毒
// 一道（消毒带缺省），修复的卡必须先证明「她把槽都写全了，只是没合上括号」。
export function intentCardSlotsComplete(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v))
        return false;
    for (const k of ['addressee', 'speechAct', 'points', 'facts', 'tone', 'taboos', 'shape', 'scene', 'stickerIntent', 'maxQuestions'])
        if (!(k in v))
            return false;
    if (!v.addressee || typeof v.addressee !== 'object' || Array.isArray(v.addressee))
        return false;
    if (typeof v.addressee.id !== 'string' || typeof v.addressee.label !== 'string' || typeof v.addressee.facet !== 'string')
        return false;
    if (typeof v.speechAct !== 'string' || !v.speechAct.trim())
        return false;
    if (!Array.isArray(v.points) || !Array.isArray(v.facts) || !Array.isArray(v.taboos))
        return false;
    if (!v.tone || typeof v.tone !== 'object' || typeof v.tone.label !== 'string')
        return false;
    if (!v.shape || typeof v.shape !== 'object' || !Number.isFinite(Number(v.shape.maxBubbles)))
        return false;
    if (typeof v.scene !== 'string')
        return false;
    if (!(typeof v.stickerIntent === 'string' || v.stickerIntent === null))
        return false;
    if (!Number.isFinite(Number(v.maxQuestions)))
        return false;
    return true;
}
export function parseIntentCard(raw) {
    const s = String(raw || '');
    const i = s.indexOf(INTENT_CARD_OPEN);
    if (i < 0)
        return null;
    const j = s.indexOf(INTENT_CARD_CLOSE, i + INTENT_CARD_OPEN.length);
    const strip = (b) => b.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    const tryParse = (b) => {
        try {
            const v = JSON.parse(b);
            return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
        }
        catch {
            return null;
        }
    };
    if (j >= 0) {
        const v = tryParse(strip(s.slice(i + INTENT_CARD_OPEN.length, j)));
        if (v)
            return { card: v, repaired: false };
    }
    // 有界修复：卡体取到闭合标记（有标记但少括号）或取到输出末尾（标记也没写
    // 完）。rig50 真形态复核（GRIND51 §1）：D1/D3/D2 首试的 JSON 本体逐字可解析、
    // 括号栈平衡，缺的只是闭合标记本身——故无标记时 add===''（只需补标记）同样
    // 算纯结构闭合缺失；有标记、结构已闭合却解析不过 = 语义坏，不修。
    const tail = strip(j >= 0 ? s.slice(i + INTENT_CARD_OPEN.length, j) : s.slice(i + INTENT_CARD_OPEN.length));
    const add = missingCardClosures(tail);
    if (add === null)
        return null;
    if (add === '' && j >= 0)
        return null;
    const v = tryParse(tail + add);
    if (!v)
        return null;
    if (!intentCardSlotsComplete(v))
        return null;
    return { card: v, repaired: true };
}
export function parseIntentCardRaw(raw) {
    const r = parseIntentCard(raw);
    return r ? r.card : null;
}
export function emptyIntentCounters() {
    return {
        classified: 0, deep: 0,
        t1: 0, t2: 0, t3: 0, t4: 0, t5: 0, t6: 0, t7: 0, t8: 0, t9: 0,
        w1: 0, w2: 0, w3: 0, w4: 0, p1: 0, heat: 0, w5: 0, light: 0,
        cards: 0, cardRepaired: 0, cardFail: 0, cardRetry: 0, rendered: 0, renderFail: 0, fallbacks: 0, cardAddrFixed: 0,
        lastAt: null, lastTriggers: null, lastError: null,
    };
}
