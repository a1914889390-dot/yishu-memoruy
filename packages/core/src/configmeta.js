// 参数元数据（设计附录 D）：每个可调参数的分组、默认值、可调范围与类型。
// 面板参数页与保存校验共用这一份元数据；范围以附录 D 为准，默认值从 config.js 的 DEFAULTS 派生（不另抄一份）。
// guardian 红线（never_store 等）不在元数据内——不是参数，不可调、不可破例（第 0 章）。
import { DEFAULTS, deepMerge } from './config.js';

export function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
}
export function setPath(obj, path, value) {
  const keys = path.split('.');
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) { if (!cur[keys[i]] || typeof cur[keys[i]] !== 'object') cur[keys[i]] = {}; cur = cur[keys[i]]; }
  cur[keys[keys.length - 1]] = value;
  return obj;
}

const N = (path, group, label, min, max, note) => ({ path, group, label, type: 'number', min, max, note: note || '' });
const E = (path, group, label, options, note) => ({ path, group, label, type: 'enum', options, note: note || '' });
const S = (path, group, label, note) => ({ path, group, label, type: 'string', note: note || '' });
const B = (path, group, label, note) => ({ path, group, label, type: 'bool', note: note || '' });

export const PARAM_META = [
  // 门控（附录 D）
  N('gate.write_threshold', '门控', '门控写入阈值', 0.45, 0.80, '调低记得多但噪声涨；调高更干净但可能漏记'),
  N('gate.hold_threshold', '门控', '门控暂存阈值', 0.20, 0.50, '调低则情节流膨胀、巩固变慢；须低于写入阈值'),
  N('gate.weights.novelty', '门控', '五维权重·新颖', 0, 0.40, '五维各项 0–0.40，总和须为 1'),
  N('gate.weights.emphasis', '门控', '五维权重·强调', 0, 0.40, '五维各项 0–0.40，总和须为 1'),
  N('gate.weights.recurrence', '门控', '五维权重·复现', 0, 0.40, '五维各项 0–0.40，总和须为 1'),
  N('gate.weights.affect', '门控', '五维权重·情感', 0, 0.40, '调过高会让情绪化内容挤占事实记忆'),
  N('gate.weights.task_relevance', '门控', '五维权重·任务相关', 0, 0.40, '五维各项 0–0.40，总和须为 1'),
  // 衰减（附录 D）
  N('decay.stability_days.episodic', '衰减', '稳定性 S·情节（天）', 7, 30, '调小忘得快，适合高频琐事场景'),
  N('decay.stability_days.episodic_consolidated', '衰减', '稳定性 S·巩固后情节（天）', 30, 90, ''),
  N('decay.stability_days.semantic', '衰减', '稳定性 S·语义（天）', 60, 365, ''),
  N('decay.stability_days.procedural', '衰减', '稳定性 S·程序（天）', 60, 365, ''),
  N('decay.stability_days.social', '衰减', '稳定性 S·社交（天）', 60, 365, '调太小，久未联系的人会被过早归档'),
  N('decay.archive_below_strength', '衰减', '归档线（强度）', 0.10, 0.35, '调高归档更快、热检索更轻，但时点查询更常扑空'),
  // 巩固（附录 D）
  S('consolidation.schedule', '巩固', '深巩固时间（cron）', '任意 cron；改期前确认宿主在该时段在线'),
  E('consolidation.mode', '巩固', '巩固模式', ['preview', 'auto'], 'auto 前须先在 preview 下跑稳（第 6 章）'),
  E('consolidation.trigger_mode', '巩固', '巩固触发模式', ['dual', 'nightly_only'], '切回 nightly_only 后，长会话被压缩丢细节的风险回归'),
  N('consolidation.pressure_threshold', '巩固', '压力触发阈值', 0.80, 0.95, '调低抢救更早但轻巩固更频繁；超过 95% 不建议'),
  N('consolidation.pressure_rearm_below', '巩固', '压力再布防线', 0.50, 0.80, '须低于触发阈值至少 10 个百分点'),
  N('consolidation.pressure_budget_tokens', '巩固', '压力代理预算（未巩固 token）', 1000, 200000, 'P3 #14 / A23 代理信号的分母：未巩固缓冲估算 token ÷ 本值 = 代理压力；调小触发更早、轻巩固更勤'),
  // 检索（附录 D）
  N('retrieval.context_budget_ratio', '检索', '注入预算（上下文占比）', 0.05, 0.30, '调高 recall 涨，但挤占当前任务上下文'),
  N('retrieval.default_limit', '检索', '默认返回条数', 1, 100, '附录 D 未单列，工程参数'),
  N('retrieval.confidence.solid_min_evidence', '检索', '置信·确信所需证据条数', 1, 10, 'P1 #8a 元记忆置信：事实来源事件去重数达到此值才可能判确信'),
  N('retrieval.confidence.solid_min_strength', '检索', '置信·确信强度线', 0, 1, 'P1 #8a：命中衰减强度达到此线才可能判确信；调高更常说记不清'),
  N('retrieval.confidence.verbatim_min_strength', '检索', '置信·原文确信强度线', 0, 1, 'P1 #8a：原文事件（verbatim）单条判确信所需的强度线'),
  N('retrieval.confidence.gap_jaccard', '检索', '置信·学习缺口命中阈值', 0, 1, 'P1 #8a：查询与未关学习缺口的词面 jaccard 达到此值记 known_gap'),
  // 好感度（附录 D 续）
  N('affinity.baseline', '好感度', '好感度中性基准', 40, 60, '基准即久不联系时的落点，勿轻易动'),
  N('affinity.initial.important', '好感度', '初始值·重要人物', 0, 100, '新人初始过高会让提醒优先级失真'),
  N('affinity.initial.known', '好感度', '初始值·熟人', 0, 100, ''),
  N('affinity.initial.new', '好感度', '初始值·新人', 0, 100, ''),
  N('affinity.event_cap', '好感度', '单事件封顶', 3, 15, '调大则一次争执就能把关系打穿，不像人'),
  N('affinity.daily_cap', '好感度', '单日封顶', 5, 20, '与事件封顶配合，防单日刷分或暴跌'),
  N('affinity.drift_per_week', '好感度', '无互动回落（分/周）', 0, 3, '设 0 则永不回落；过大则老朋友很快变路人'),
  // 好感更新律（N7 片 1 · B 件）：开启后本律是唯一按事件写好感的口（巩固证据草案同步停产）
  B('affinityLaw.enabled', '好感更新律', '更新律总开关', '关=只落影子审计（affinity.jsonl 的 law-shadow 行、数值不动）；开=按事件真写，且巩固证据草案停产（单一写者）'),
  N('affinityLaw.alpha', '好感更新律', 'P 顺利场次系数（α）', 0, 2, '与某人聊完一个顺利场次 +α 点；场次按 20 分钟静默切分（复用社交场次口径）'),
  N('affinityLaw.beta', '好感更新律', 'C 承诺兑现系数（β）', 0, 4, '对方兑现一件对她的承诺 +β 点；重大承诺按 2 件计'),
  N('affinityLaw.gamma', '好感更新律', 'V 失约系数（γ）', 0, 4, '对方失约一件 −γ 点；部分兑现按一半记。谁失约记谁账——她自己失约只落审计、不扣任何人'),
  N('affinityLaw.delta', '好感更新律', 'B 边界侵犯系数（δ）', 0, 4, '边界侵犯一件 −δ 点；只认确定性信号（冒犯词面命中等闭集）。爸爸只认 grave 重档'),
  N('affinityLaw.daily_cap', '好感更新律', '本律日净增量钳制（±点/日）', 0, 10, '与证据路的单日封顶分账；钳制在本律自己的流水上算'),
  N('affinityLaw.floor_below', '好感更新律', '低好感保护线', 0, 40, '对方好感低于此线时，本律的负向增量减半（防把人一棍子打死）'),
  N('affinityLaw.floor_factor', '好感更新律', '低好感保护系数', 0, 1, '保护带内负向增量 ×此系数'),
  N('affinityLaw.partial_ratio', '好感更新律', '部分兑现记账比例', 0, 1, '部分兑现的失约按此比例记 V'),
  // 遗忘律（N7 片 1 · A 件）：影子起步；删除的手仍只有 A24，本律只算值与做可逆的摘要降级
  B('forget.shadow_enabled', '遗忘律', '影子计算开关', '开=每晚把三通道衰减值落 forget-shadow.json 对账（不改记忆）；关=连影子都不算'),
  B('forget.law_enabled', '遗忘律', '遗忘律总开关', '开=衰减值回写事件、混入召回排序、D 跌破细节线做可逆摘要降级；删除仍归 A24，本律永不删除。转正前须影子跑满一个月对账'),
  N('forget.half_detail_days', '遗忘律', '细节半衰期 H_D（天）', 3, 90, '细节先淡：三半衰期结构约束 H_D < H_S < H_E，改值勿破序'),
  N('forget.half_meaning_days', '遗忘律', '意义半衰期 H_S（天）', 30, 365, '意义长存：被巩固/被想起会给它加成'),
  N('forget.half_emotion_days', '遗忘律', '情绪残留半衰期 H_E（天）', 60, 720, '情绪残留最久：细节忘了、当时的感觉还在'),
  N('forget.emo_intensity_min', '遗忘律', '情绪加成强度线', 0, 1, '入账情绪强度达到此线才给半衰期加成'),
  N('forget.emo_boost', '遗忘律', '情绪加成幅度', 0, 1, '情绪越浓记得越久：H ×(1+本值×超线程度)'),
  N('forget.cons_boost', '遗忘律', '巩固加成幅度', 0, 0.5, '每多巩固/被想起一次，意义半衰期 ×(1+本值)，计次封顶见下'),
  N('forget.cons_cap', '遗忘律', '巩固计次封顶', 0, 20, ''),
  N('forget.interf_max', '遗忘律', '干扰折损上限', 0, 0.6, '相似事件扎堆会互相干扰：半衰期最多打折到 (1−本值)；干扰量只许夜间批算'),
  N('forget.interf_neighbor_days', '遗忘律', '干扰近邻窗（天）', 1, 30, '同领域同人物在此窗内扎堆的事件计入干扰密度'),
  N('forget.w_meaning', '遗忘律', 'R 权重·意义', 0, 1, '留存度 R = 意义×wS + 情绪×wE + 细节×wD + 被想起加成'),
  N('forget.w_emotion', '遗忘律', 'R 权重·情绪', 0, 1, ''),
  N('forget.w_detail', '遗忘律', 'R 权重·细节', 0, 1, ''),
  N('forget.cue_boost', '遗忘律', 'R 被想起加成', 0, 0.5, '近期被想起/被提及的记忆 R 直接加此量'),
  N('forget.recall_weight', '遗忘律', 'R 混入召回权重', 0, 0.6, '律开启后召回强度按 (1−本值)×旧强度 + 本值×R 混入；置信档位同源'),
  N('forget.detail_line', '遗忘律', '细节线（摘要降级）', 0, 0.5, 'D 跌破此线 → 摘要降级（可逆，原文留底）；只在律开启时执行'),
  N('forget.meaning_line', '遗忘律', '意义线（删除候选标记）', 0, 0.5, 'S 与 D 双双跌破各自线 → 仅标记为 A24 删除候选，本律不动手'),
  N('forget.emerge_e', '遗忘律', '涌现阈·情绪', 0, 1, '情绪残留 ≥此线且细节 <涌现细节线 → 「说不清细节但感觉还在」的涌现标记'),
  N('forget.emerge_d', '遗忘律', '涌现阈·细节', 0, 0.8, ''),
  // 脾气账（N7 片 1 · C 件）：失望只认有锚期望；顺口约定的锚权重按关系梯度在入账时机械派生
  B('temper.disappoint_enabled', '脾气账', '失望通道总开关', '关=失望只落影子账（disappointments.jsonl）+ grievance 影子累加，不进心情；开=失望按标定真进心情主账'),
  B('temper.avoidance_enabled', '脾气账', '回避驱动总开关', '关=回避档位只算只记（temperStatus 可查）；开=档位才许被行为层读取。对爸爸恒封顶档 2（不真冷战）'),
  B('temper.negative_kinds_enabled', '脾气账', '负性 kind 真行开关', '冒犯/批评/坏消息三类负性心情通道：关=器官只在门账本记影子计数；开=按基值表真进心情（与失望共用负向日封顶）'),
  N('temper.neg_daily_cap', '脾气账', '负向日封顶（Δ效价绝对值）', 0.05, 1, '全部负性 kind 一天合计最多压这么多效价，防一天被连着扎穿'),
  N('temper.disappoint_scale', '脾气账', '失望效价系数', 0, 1.5, '失望心情基值 = −(失望量 × 本系数)'),
  N('temper.grace_minutes', '脾气账', '约定落空宽限（分钟）', 0, 240, '迟到在宽限内不算落空；超宽限按迟到比例计失望（封顶见下）'),
  N('temper.late_pe_cap', '脾气账', '迟到失望封顶', 0, 1, '迟到型落空的期望落差上限（全落空 = 1）'),
  N('temper.pay_im', '脾气账', '付出锚 I_m', 0, 1, '她为约定的事做了投入、对方未到场类期望的锚权重'),
  N('temper.pay_ex', '脾气账', '付出锚 E_x', 0, 1, '付出锚的期望强度（须有 prospective 记录才成立）'),
  N('temper.meet_im', '脾气账', '约见锚 I_m', 0, 1, '口头约见/约聊（无正式条目）的锚权重'),
  N('temper.casual_floor', '脾气账', '顺口锚·好感下限', 0, 60, '顺口约定关系梯度（2026-11-15 用户裁决：顺口约定按关系亲疏判定）：许诺人好感低于此线，顺口话不立锚'),
  N('temper.casual_full', '脾气账', '顺口锚·好感高档线', 20, 100, '许诺人好感达到此线，顺口约定按高端权重立锚'),
  N('temper.casual_low_im', '脾气账', '顺口锚·低端权重', 0, 0.7, '好感恰在下限时顺口约定的 I_m'),
  N('temper.casual_high_im', '脾气账', '顺口锚·高端权重', 0, 1, '好感达到高档线时顺口约定的 I_m（接近明确时点档 0.7）'),
  N('temper.owner_casual_im', '脾气账', '顺口锚·爸爸权重', 0, 1, '爸爸（人物档位 core）顺口约定的 I_m：亲近的人顺口一说也当真，与明确时点档同级（用户裁决口径）'),
  N('temper.grievance_g1', '脾气账', 'grievance·失望系数', 0, 3, '失望量 ×此系数累加进对对方的 grievance 账'),
  N('temper.grievance_g2', '脾气账', 'grievance·冒犯系数', 0, 3, '冒犯命中 ×此系数累加'),
  N('temper.grievance_g3', '脾气账', 'grievance·边界系数', 0, 3, '边界侵犯 ×此系数累加'),
  N('temper.grievance_half_life_days', '脾气账', 'grievance 半衰期（天）', 0.5, 30, 'v1 临时口径：N7 片 2 惯性分化落地后由其正/负不对称半衰期接管'),
  N('temper.avoidance_scale', '脾气账', '回避驱动标尺', 0.5, 10, '回避驱动 A = grievance ÷ 本值（钳 0–1）再乘状态修正'),
  N('temper.tier1', '脾气账', '脾气档1阈（语气变冲）', 0, 1, 'A 达到此值进档 1'),
  N('temper.tier2', '脾气账', '脾气档2阈（明确不高兴）', 0, 1, '须大于档 1'),
  N('temper.tier3', '脾气账', '脾气档3阈（拒绝/冷处理）', 0, 1, '须大于档 2；对爸爸封顶档 2、永不到档 3'),
  N('temper.owner_tier_cap', '脾气账', '对爸爸封顶档', 0, 3, 'Q4 定版：不跟爸爸真冷战——回避再高也只到此档'),
  N('temper.repair_mood_ratio', '脾气账', '修复·心情回补比例', 0, 1, '道歉/补兑现成立时，心情按原失望压幅 ×此比例定向回补（封顶不超原压幅）'),
  N('temper.repair_grievance_strong', '脾气账', '修复·强修复 grievance 消减', 0, 1, '指向具体事件的道歉/补兑现：grievance ×(1−本值)'),
  N('temper.repair_grievance_weak', '脾气账', '修复·弱修复 grievance 消减', 0, 1, '无指向的道歉/解释澄清：grievance ×(1−本值)'),
  N('temper.repair_window_hours', '脾气账', '修复加速窗（小时）', 0, 24, '修复成立后此窗内 grievance 衰减加速（半衰期 ×加速系数）'),
  N('temper.repair_halflife_factor', '脾气账', '修复窗衰减加速系数', 0, 1, ''),
  N('temper.weak_repair_factor', '脾气账', '弱修复效力折扣', 0, 1, '无指向道歉的效力相对强修复的折扣'),
  // 人格进化（本轮新增，人格系统一节；人格锁定区不在此列——同 guardian 红线，不可调）
  B('persona.evolution_enabled', '人格', '进化总开关', '关闭=冻结进化：人格信号只攒进缓冲、不结算，特质不动'),
  N('persona.evolution_rate', '人格', '基础进化速率', 0.01, 0.20, '位移=方向×强度×来源权重×本速率；调大变得快、也更容易被带偏'),
  N('persona.single_signal_cap', '人格', '单信号位移上限', 0.002, 0.05, '单条信号再强也只磨这么多'),
  N('persona.daily_shift_cap', '人格', '单特质单日总位移封顶', 0.002, 0.03, '人格是慢变量：封顶就是防一夜变性'),
  N('persona.source_cap_per_day', '人格', '单一来源单日贡献封顶', 0.001, 0.02, '防单一来源（某个人/某个站）塑形；主人通道不受此限'),
  N('persona.regression_step', '人格', '无信号回归步长（每次结算）', 0, 0.01, '长期没信号的特质向基线挪一小步；留痕不全退，设 0 则不回归'),
  N('persona.high_affinity_threshold', '人格', '高好感人物界定（好感度）', 50, 95, '好感度达到此值的人物，其聊天信号权重按高好感档计'),
  N('persona.facet_max_modulation', '人格', '关系面最大调制幅度', 0.05, 0.40, '对每个人的表现与全局底色的最大偏离；调大更"见人说人话"'),
  N('persona.source_weights.owner_chat', '人格', '信号权重·主人对话', 0.5, 1.0, '主人的话最重，固定为最高档'),
  N('persona.source_weights.master_feedback', '人格', '信号权重·主人显式反馈', 0.5, 1.0, '主人直接纠正/表扬，与主人对话同档'),
  N('persona.source_weights.person_high_affinity', '人格', '信号权重·高好感人物聊天', 0.1, 0.8, ''),
  N('persona.source_weights.person', '人格', '信号权重·普通人物聊天', 0.05, 0.5, ''),
  N('persona.source_weights.browse', '人格', '信号权重·浏览内容', 0.02, 0.3, '网页/贴吧/社区/短视频是最弱信号：算法投喂不等于真实人生'),
  // 晋升与图谱（附录 D）
  N('promotion.recurrence_required', '晋升与图谱', '技能晋升复现次数', 1, 5, '调为 1 会把运气当经验；调太高则技能沉淀太慢（二期机制用）'),
  N('graph.diffusion_hops', '晋升与图谱', '图扩散跳数', 1, 3, '3 跳关联更广，噪声与延迟同步上升（二期机制用）'),
  // 器官（附录 D 续）
  N('organs.heartbeat_missed_limit', '器官', '器官心跳缺失上限（次）', 1, 10, '调小报警更灵敏，也更容易误报'),
  // 事件优先级（设计 10.5 节，一期口径：只排序不抢占；红线——P0 只许内部安全白名单类型、器官上限钳制——不在参数内）
  B('event_priority.enabled', '事件优先级', '优先级总开关', '关闭=优先队列退化为 FIFO 先来后到；优先级只管处理顺序，不管门控分数、保密分级与授权'),
  N('event_priority.aging_hours_per_level', '事件优先级', '老化上浮间隔（小时/级）', 1, 168, '低优事件每等待这么久上浮一级，封顶 P1、永不自动变 P0（防饿死）'),
  N('event_priority.p0_dedupe_window_min', '事件优先级', 'P0 去重窗（分钟）', 1, 120, '同来源同类 P0 在窗内合并计数、不重复入队，防告警风暴刷屏'),
  N('event_priority.high_ratio_alert', '事件优先级', '高优占比报警线（P0+P1，滚动 7 天）', 0.05, 1, '占比超此线总览出通胀警告：什么都标高优等于没有高优'),
  // 面板（本期新增工程参数）
  N('panel.port', '面板', '管理面板端口', 1024, 65535, '面板只绑定 127.0.0.1；改后需重启面板生效'),
  // 守护中可调的两项（附录 D 续标注为可调参数；其余 guardian 项是红线，不在此列）
  N('guardian.controlled_mask_keep_last', '守护（可调项）', '受控级脱敏保留末几位', 0, 8, '默认掩码（末 4 位）；默认明文等于把秘密交给模型'),
  N('guardian.audit_retention_days', '守护（可调项）', '审计保留期（天）', 30, 730, '太短查不到旧账'),
  // 心情（本轮新增，状态层）：快变量，小时级
  N('mood.half_life_hours', '心情', '心情半衰期（小时）', 1, 72, '无新事件时心情向基线衰减一半的时间；实际速率再受人格 stability 调制'),
  N('mood.baseline_valence', '心情', '心情基线效价', -0.5, 0.8, '心情的"出厂天气"，事件推离后向此回归'),
  N('mood.baseline_energy', '心情', '心情基线精力', 0, 1, ''),
  N('mood.event_gain', '心情', '事件情感汇入增益', 0, 1, '调大情绪更易被事件牵动；0 则心情只随时间回归'),
  N('mood.bias_strength', '心情', '检索偏置默认强度', 0, 0.2, '只调排序、绝不过滤，命中带 biased 标记；设 0 即关闭'),
  // 世界观（本轮新增，状态层）
  N('worldview.candidate_min_evidence', '世界观', '候选信念晋升所需证据数', 1, 5, '候选信念先攒证据，达标且无张力才在结算时晋升'),
  B('worldview.auto_promote', '世界观', '结算自动晋升达标候选', '关则候选只报告不晋升，等主人裁决'),
  // 社交扩展（本轮新增）
  N('social.trust_loss_multiplier', '社交', '信任负向扣减倍率', 1, 3, '信任跌得比涨得快：负向变动先乘此倍率；1 则对称'),
  B('social.seal_freeze_affinity', '社交', '封存连带冻结好感度', '人物封存时其好感度同步冻结，解封时恢复封存前状态'),
  // 驱动（本轮新增：主动性/预期记忆）
  N('drive.loop_tension_per_day', '驱动', '开放环路张力日增速', 0.01, 0.5, '没做完的事越拖越惦记；调大主动性更急切'),
  N('drive.intention_threshold', '驱动', '意图生成阈值（驱动值）', 0.3, 0.95, '驱动值过此线才生成意图；调低更主动、也更打扰'),
  N('drive.daily_interrupt_cap', '驱动', '每日打扰上限（意图数）', 0, 20, 'ask/report 类意图每日放行上限，超出只排队'),
  N('drive.quiet_hours.start', '驱动', '安静时段起·兜底（本地时）', 0, 23, '仅无器官进程（面板/MCP）的兜底窗：安静时段内对外意图只排队不放行。QQ 器官在线时以器官的弹性作息为准（她的实际睡点在 QQ 参数里调，P1 #10 统一）'),
  N('drive.quiet_hours.end', '驱动', '安静时段止·兜底（本地时）', 0, 23, '兜底窗终点；起止相同视为不安静时段'),
  E('drive.authz.outbound', '驱动', '授权·对外发送', ['ask', 'report', 'direct'], '对外发消息/联系他人：默认 ask（先问再做），红线倾向不要改 direct'),
  E('drive.authz.self_organize', '驱动', '授权·本机整理', ['ask', 'report', 'direct'], '整理记忆、生成报告等本机事务'),
  E('drive.authz.learn', '驱动', '授权·主动学习', ['ask', 'report', 'direct'], '执行学习队列的意图'),
  E('drive.authz.internal', '驱动', '授权·纯内部', ['ask', 'report', 'direct'], '不产生外部可见动作的内部意图'),
  // 学习（本轮新增）
  N('learning.daily_budget', '学习', '每日学习沉淀预算（条）', 0, 100, '记账口径：当日沉淀条数用尽后拒绝新的 ingest'),
  N('learning.source_confidence.owner', '学习', '来源置信·主人材料', 0.9, 1, '主人给的材料，初始置信最高'),
  N('learning.source_confidence.authoritative', '学习', '来源置信·权威来源', 0.5, 0.95, '权威文档/书籍'),
  N('learning.source_confidence.community', '学习', '来源置信·社区来源', 0.1, 0.6, '社区/贴吧/短视频只作线索，初始置信最低'),
  // 元认知（本轮新增）
  N('meta.intuition_min_samples', '元认知', '直觉建议最小样本数', 1, 20, '校准样本不足时元认知不给直觉权重建议'),
  N('meta.lesson_ttl_days', '元认知', '教训保鲜期（天）', 7, 3650, 'P3 #14 / N11：过期教训不再被召回或注入简报；调短忘得快、调长旧教训更黏'),
  // 夜间流水线后段（本轮新增；顺序固定，开关只决定是否执行）
  B('consolidation.night_pipeline.worldview', '巩固', '夜间流水线·世界观结算', '人格结算之后执行：候选信念晋升判定与张力巡检'),
  B('consolidation.night_pipeline.learning', '巩固', '夜间流水线·学习沉淀', '高置信语义候选晋升为事实（仍过秘密扫描）'),
  B('consolidation.night_pipeline.dreams', '巩固', '夜间流水线·梦境预演', '从预期记忆/开放环路生成预演，独立命名空间、永不入事实'),
  B('consolidation.night_pipeline.narrative', '巩固', '夜间流水线·自我叙事更新', '重写 narrative.md（自传），每段带出处或「叙事加工」标记'),
  B('consolidation.night_pipeline.ideation', '巩固', '夜间流水线·联想产出', '抽两条远距离事实组合成灵感卡进灵感箱'),
].map((m) => ({ ...m, def: getPath(DEFAULTS, m.path) }));

const META_BY_PATH = new Map(PARAM_META.map((m) => [m.path, m]));

// 三档预设：均衡 = 附录 D 默认值（即 DEFAULTS）；保守/激进只动下表所列键，全部落在附录 D 范围内。
export const PRESETS = {
  balanced: null, // 特殊处理：回到 DEFAULTS
  conservative: {
    'gate.write_threshold': 0.70, 'gate.hold_threshold': 0.45,
    'decay.stability_days.episodic': 21, 'decay.stability_days.episodic_consolidated': 60,
    'decay.stability_days.semantic': 180, 'decay.stability_days.procedural': 240, 'decay.stability_days.social': 120,
    'decay.archive_below_strength': 0.15,
    'consolidation.pressure_threshold': 0.85, 'consolidation.pressure_rearm_below': 0.65,
    'retrieval.context_budget_ratio': 0.10,
    'affinity.event_cap': 5, 'affinity.daily_cap': 8,
  },
  aggressive: {
    'gate.write_threshold': 0.50, 'gate.hold_threshold': 0.25,
    'decay.stability_days.episodic': 10, 'decay.stability_days.episodic_consolidated': 30,
    'decay.stability_days.semantic': 90, 'decay.stability_days.procedural': 120, 'decay.stability_days.social': 60,
    'decay.archive_below_strength': 0.30,
    'consolidation.pressure_threshold': 0.95, 'consolidation.pressure_rearm_below': 0.75,
    'retrieval.context_budget_ratio': 0.25,
    'affinity.event_cap': 12, 'affinity.daily_cap': 18, 'affinity.drift_per_week': 2,
  },
};
export const PRESET_LABELS = { balanced: '均衡（文档默认）', conservative: '保守', aggressive: '激进' };

// A6（审计）：用户亲手校准的门控键（CALIBRATION.md 的 K1 精确项：写入/暂存
// 阈值 + 五维权重）不进「均衡」的重置面——旧实现点一次均衡即把 0.475/0.325
// 与 .35/.25/.05/.10/.25 冲回出厂且无声无息，属静默数据丢失。均衡只把其余
// 参数带回附录 D 默认；门控要改只能在参数页逐项改（或用保守/激进两档的
// 声明子集——那两档动门控是明示的档位语义，且 applyPreset 一律先备份）。
export const PRESET_PROTECTED_PATHS = [
  'gate.write_threshold', 'gate.hold_threshold',
  'gate.weights.novelty', 'gate.weights.emphasis', 'gate.weights.recurrence',
  'gate.weights.affect', 'gate.weights.task_relevance',
];

export function presetUpdates(name) {
  if (name === 'balanced') {
    const out = {};
    for (const m of PARAM_META) {
      if (PRESET_PROTECTED_PATHS.includes(m.path)) continue;
      out[m.path] = structuredClone(m.def);
    }
    return out;
  }
  return PRESETS[name] ? { ...PRESETS[name] } : null;
}

// 校验一组 {path: value} 更新（针对合并后的整体做跨字段校验）。返回 {ok, errors:[{path,error}], merged}
export function validateUpdates(currentCfg, updates) {
  const errors = [];
  const merged = structuredClone(currentCfg);
  for (const [path, raw] of Object.entries(updates || {})) {
    const meta = META_BY_PATH.get(path);
    if (!meta) { errors.push({ path, error: '未知或不可调参数（guardian 红线不在可调之列）' }); continue; }
    let v = raw;
    if (meta.type === 'number') {
      v = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(v)) { errors.push({ path, error: `须为数字，收到：${JSON.stringify(raw)}` }); continue; }
      if (v < meta.min || v > meta.max) { errors.push({ path, error: `超出可调范围 ${meta.min}–${meta.max}（附录 D），收到 ${v}` }); continue; }
    } else if (meta.type === 'bool') {
      if (typeof raw === 'boolean') v = raw;
      else if (raw === 'true') v = true;
      else if (raw === 'false') v = false;
      else { errors.push({ path, error: `须为 true/false，收到：${JSON.stringify(raw)}` }); continue; }
    } else if (meta.type === 'enum') {
      if (!meta.options.includes(v)) { errors.push({ path, error: `只能取 ${meta.options.join(' / ')}，收到：${JSON.stringify(raw)}` }); continue; }
    } else if (meta.type === 'string') {
      v = String(raw ?? '').trim();
      if (!v) { errors.push({ path, error: '不能为空' }); continue; }
    }
    setPath(merged, path, v);
  }
  if (!errors.length) {
    // 跨字段：五维权重总和须为 1；暂存阈值须低于写入阈值；再布防线须低于压力阈值至少 0.10
    const w = merged.gate.weights;
    const sum = w.novelty + w.emphasis + w.recurrence + w.affect + w.task_relevance;
    if (Math.abs(sum - 1) > 1e-6) errors.push({ path: 'gate.weights', error: `五维权重总和须为 1，当前 ${Math.round(sum * 1000) / 1000}` });
    if (!(merged.gate.hold_threshold < merged.gate.write_threshold)) errors.push({ path: 'gate.hold_threshold', error: '暂存阈值须低于写入阈值' });
    if (!(merged.consolidation.pressure_rearm_below <= merged.consolidation.pressure_threshold - 0.10 + 1e-9)) {
      errors.push({ path: 'consolidation.pressure_rearm_below', error: '再布防线须低于压力触发阈值至少 10 个百分点' });
    }
  }
  return { ok: errors.length === 0, errors, merged };
}

// 把完整配置序列化回 config.yaml 形态（本项目 YAML 子集：两级映射 + 行内流式集合）。
export function serializeConfig(cfg) {
  const scalar = (v) => {
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    const s = String(v ?? '');
    const needQuote = s === '' || /[:#*\[\]{},']/.test(s) || /^-?\d+(\.\d+)?$/.test(s) || ['true', 'false', 'null', '~'].includes(s);
    return needQuote ? `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : s;
  };
  const flow = (v) => {
    if (Array.isArray(v)) return `[${v.map(scalar).join(', ')}]`;
    if (v && typeof v === 'object') return `{${Object.entries(v).map(([k, x]) => `${k}: ${flow(x)}`).join(', ')}}`;
    return scalar(v);
  };
  const order = ['gate', 'decay', 'consolidation', 'retrieval', 'affinity', 'affinityLaw', 'forget', 'temper', 'persona', 'mood', 'worldview', 'social', 'drive', 'learning', 'meta', 'promotion', 'graph', 'organs', 'event_priority', 'panel', 'guardian'];
  const L = [];
  L.push('# 忆枢 · 类人记忆系统 一期（MVP）配置');
  L.push('# 参数默认值与《类人记忆系统设计方案》附录 C / 附录 D 一致；本文件由 core/管理面板写回（键序固定，注释以本头为准）。');
  L.push('# 第 0 章红线（guardian.never_store 等）不是参数，不可调、不可破例。');
  L.push('');
  for (const g of order) {
    if (!cfg[g]) continue;
    L.push(`${g}:`);
    for (const [k, v] of Object.entries(cfg[g])) {
      if (v && typeof v === 'object' && !Array.isArray(v)) L.push(`  ${k}: ${flow(v)}`);
      else L.push(`  ${k}: ${flow(v)}`);
    }
    L.push('');
  }
  for (const g of Object.keys(cfg)) if (!order.includes(g)) L.push(`${g}: ${flow(cfg[g])}`);
  return L.join('\n');
}

export { deepMerge };
