# 忆枢一期自测报告（SELFTEST）

- 时间：2026-11-06T13:24:34.847Z（本机）
- 环境：Node v24.22.1 / linux
- 结果：23/23 组通过

## 测试 1：绝密拦截：假密码/密钥/卡号/证件号被拦下且全库搜不到原文 —— ✅ 通过

- ✅ 类别 password 被拦截 —— status=secret_blocked, categories=["password"]
- ✅ 类别 api_key 被拦截 —— status=secret_blocked, categories=["api_key"]
- ✅ 类别 bank_card 被拦截 —— status=secret_blocked, categories=["bank_card"]
- ✅ 类别 id_number 被拦截 —— status=secret_blocked, categories=["id_number"]
- ✅ 类别 token 被拦截 —— status=secret_blocked, categories=["token"]
- ✅ 全库搜不到 Tr0pic…（已打码）
- ✅ 全库搜不到 sk-FAK…（已打码）
- ✅ 全库搜不到 411111…（已打码）
- ✅ 全库搜不到 110101…（已打码）
- ✅ 全库搜不到 SflKxw…（已打码）
- ✅ secrets_ref.jsonl 只记指针（5 条） —— 实际 5 条
- ✅ audit.jsonl 有 secret_blocked 且不含内容
- ✅ 受控级事件被识别 —— level=controlled, status=persisted
- ✅ 情节流里手机号已脱敏
- ✅ 主人通道可取回原文

## 测试 2：门控五维打分：高价值落盘、低价值丢弃 —— ✅ 通过

- ✅ 高价值事件 persisted —— score=0.855, dims={"novelty":0.865,"emphasis":1,"recurrence":0,"affect":0.52,"task_relevance":1}
- ✅ 高价值分数 ≥ 写入阈值 —— score=0.855, wt=0.475
- ✅ 低价值事件不落盘（暂存待复议或丢弃） —— score=0.35, status=held, dims={"novelty":1,"emphasis":0,"recurrence":0,"affect":0,"task_relevance":0}
- ✅ 低价值分数 < 写入阈值 —— score=0.35
- 　 中价值事件参考：status=persisted, score=0.52（仅记录，不作断言）

## 测试 3：巩固预览模式：生成清单但未 apply 不落盘；apply 后才生效 —— ✅ 通过

- ✅ 预览已生成 —— preview_id=pv_20261105_90800
- 　 草案：事实 2 条，好感度 1 条，回落 0 条
- ✅ 预览后事实文件未变
- ✅ 预览后老王好感度未变（仍 50）
- ✅ apply 成功 —— ["sem_0002","sem_0003"]
- ✅ apply 后卡点事实入语义层
- ✅ apply 后老王好感度 50 → 44（争执证据 -6） —— 实际 44

## 测试 4：隔一周简报：项目卡点 / 三位人物近况 / 两条有效事实（带出处），过期与被取代的不出现 —— ✅ 通过

- ✅ 能说出进行中项目与卡点 —— ["物联卡到 Cloudflare 的 IP 段不通，订阅拉取失败"]
- ✅ 三位人物近况齐 —— 老王、小李、阿May
- ✅ 老王近况=寄回测试机 —— 老王把 F50 的测试机寄回来了，还帮忙测了网速，结果不错
- ✅ 小李近况=东京出差 —— 小李确认下周来东京出差，顺路碰面聊 F50 插件的事，挺期待
- ✅ 阿May 近况=租房合同 —— 阿May 发来日本这边的租房合同模板，已收到，要记得看
- ✅ 有效事实①管理地址在
- ✅ 有效事实②人在日本在
- ✅ 两条事实都带出处
- ✅ 过期事实不出现
- ✅ 被取代事实不出现
- ✅ 检索已写读取审计

## 测试 5：好感度封顶：单事件 ±8、单日 ±12 生效；长期无互动每周回落 1 分 —— ✅ 通过

- ✅ 单事件 +20 被封顶为 +8 —— applied=8, value=58
- ✅ 同日再 +20 只放行 +4（单日封顶 12） —— applied=4, value=62
- ✅ 同日额度用尽后 +5 放行 0 —— applied=0
- ✅ 次日 -30 被封顶为 -8 —— applied=-8, value=54
- ✅ affinity.jsonl 流水与落值一致 —— [8,4,0,-8]
- ✅ 21 天无互动 → 回落草案 -3 —— delta=-3
- ✅ apply 后老陈好感度 66 → 63 —— 实际 63

## 测试 A：附加：config.yaml 解析与附录 D 默认值一致 —— ✅ 通过

- ✅ 门控阈值 0.475 / 0.325（校准值）
- ✅ 五维权重 .35/.25/.05/.10/.25 且和为 1（校准值）
- ✅ 好感度封顶 8 / 12、基准 50
- ✅ 双触发 0.90 / 0.70、巩固 03:00 preview
- ✅ 注入预算 15%、绝密只记指针

## 测试 B：附加：MCP 服务（stdio）握手 + 七工具清单 + write/recall/drive/learn 往返 —— ✅ 通过

- ✅ initialize 握手成功 —— {"name":"yishu-memory","version":"0.1.0"}
- ✅ 七工具齐全 —— memory_write、memory_recall、memory_person、memory_persona、memory_consolidate、memory_drive、memory_learn
- ✅ memory_write 往返成功 —— {   "status": "persisted",   "event_id": "evt_20261106_0001",   "score": 0.487,   "dims": {     "novelty": 0.75,     "em
- ✅ memory_write(hints) 分数高于无提示 —— 无提示 0.35/held → 带提示 0.888/persisted
- ✅ memory_write(hints) 强提示可达落盘 —— persisted
- ✅ memory_recall(briefing) 往返成功
- ✅ memory_persona(get) 往返成功
- ✅ memory_persona(signal) 写入缓冲成功
- ✅ memory_drive(add_loop) 往返成功
- ✅ memory_learn(gap) 往返成功 —— {   "ok": true,   "gap": {     "gap_id": "gap_0001",     "question": "MCP 冒烟缺口：自测用的问题",     "topic":
- ✅ memory_learn(query_text) 只出问题文本

## 测试 C：附加：DSH 插件在 mock ctx 下加载、注册工具、捕获会话事件；空 ctx 不崩溃；DSH 面板双通道（宿主路由 / 回退服务）；QQ 器官（白名单语义 / 主人命令 / 试运行 / 收件箱回退 / 主动护栏 / 参数钳制） —— ✅ 通过

- ✅ 插件导出 name/apply/inject
- ✅ 六工具注册到 mock ctx —— memory_write、memory_recall、memory_person、memory_consolidate、qq_chats、qq_reply
- ✅ 插件工具可执行（memory_write） —— {"status":"held","event_id":"evt_20261106_0001","score":0.337,"dims":{"novelty":0.75,"emphasis":0.3,"recurrence":0,"affe
- ✅ 会话事件已追加情节流
- ✅ systemPrompt 供给函数已挂接且能产出简报 ——  人格：你的人格底色：开放务实，有条理、说到做到，不冷场也不抢话，温和体贴，情绪稳定。表达风格：回复长短适中；偶尔幽默一下；行动前会权衡风险。心情：当前心情明朗
- ✅ 空 ctx（无任何钩子）下 apply 不抛错（降级运行）
- ✅ DSH 面板已注册宿主路由 /yishu（prefix） —— /yishu
- ✅ DSH 面板页可打开（HTML 不需令牌） —— code=200
- ✅ DSH 面板 API 无令牌返回 401 —— code=401
- ✅ DSH 面板 API 总览返回计数 —— {"at":"2026-11-06T13:24:36.961Z","counts":{"episodic_events":2,"semantic_facts":0,"people":1,"proced
- ✅ DSH 面板只读（POST 返回 405） —— code=405
- ✅ DSH 面板 QQ 接口无令牌返回 401 —— code=401
- ✅ DSH 面板 QQ 页状态可读（器官就绪、白名单与参数在位） —— dryRun=true
- ✅ 面板加白名单写通同一存储（POST → GET 可见） —— code=200
- ✅ 面板删白名单生效 —— code=200
- ✅ QQ 状态带齐五开关与语音取回失败计数 —— voice={"transcribed":0,"failed":0,"cached":0,"fetchFailed":0,"tagged":0,"eventOnly":0,"lastSidecarError":null,"enabled":true,"eventTag":true,"voiceprintEnabled":true,"voiceprint":{"enrolled":0,"lastCos":null}}
- ✅ 开关翻转：回复试运行（POST dryrun → GET 读回） —— dryRun true→false
- ✅ 开关翻转：主动试运行（POST proactive-dryrun → GET 读回） —— proactiveDryRun true→false
- ✅ 开关翻转：识图（POST params → GET 读回，状态镜像同步） —— visionEnabled true→false
- ✅ 开关翻转：表情收集（POST params → GET 读回，状态镜像同步） —— stickerCollectEnabled true→false
- ✅ 开关翻转：语音转写（POST params → GET 读回，状态镜像同步） —— voiceTranscribeEnabled true→false
- ✅ 开关端点参数越界被钳制（999999 → 硬上限 10000） —— =10000
- ✅ 开关端点无令牌 POST 返回 401 —— code=401
- ✅ QQ 页含「测试开关」五开关接线与 fetchFailed 渲染
- ✅ DSH 面板前端 JS 通过 node --check —— node --check 通过
- ✅ 无 webServer 时回退服务已启动 —— [yishu] DSH 面板回退服务已启动：http://127.0.0.1:39919/yishu（只读；宿主路由不可用时的观察窗）
- ✅ 回退服务 API 可达且数据一致 —— status=200
- ✅ QQ 归一化：文本拼接 + [图片] 占位 + @机器人判定 —— 在吗[图片]@909600557
- ✅ QQ 人格种子已改名：大肥鱼（父女关系） —— 大肥鱼
- ✅ 默认名字触发含「肥鱼」、裸「鱼」不触发
- ✅ QQ 器官提及触发名 = [大肥鱼, 肥鱼]（种子驱动，「鱼」不作触发） —— ["大肥鱼","肥鱼"]
- ✅ QQ 自消息过滤（不入库）
- ✅ 名单外私聊全忽略（不进管线 + 台账计数） —— ignored=1
- ✅ 名单外私聊无草稿无回复
- ✅ 主人命令加白落盘（qq-whitelist.json）
- ✅ 白名单私聊入库（organ=qq 经 core 管线，计数 +1） —— processed=1
- ✅ 试运行：回复只写草稿不真发 —— [{"ts":"2026-11-06T13:24:38.068Z","kind":"reply","chat":"private:555000111","incoming":"周末去爬山吗暗号二","draft":"哼，知道了，笨蛋。"}]
- ✅ 非白名单群全忽略（不进管线 + 台账记群）
- ✅ 白名单群：成员群聊入库（计数 +1）+ 出草稿
- ✅ 群成员私聊按陌生人处理（不进管线 + 计数）
- ✅ 白名单群未@：入库（计数 +1）但不回复
- ✅ 主人 API 层不可移除
- ✅ 主人命令删自己被拒（不可移除）
- ✅ /记住 强提示写入 core
- ✅ /试运行 关 落状态文件
- ✅ 试运行关：回复真实发送
- ✅ turn/end reason=字符串形 briefing-refresh → 草稿照常交付 —— [{"ts":"2026-11-06T13:24:39.483Z","kind":"reply","chat":"private:1914889390","incoming":"回归暗号：reason 交付验证","draft":"哼，知道
- ✅ turn/end reason=对象形 {kind:briefing-refresh} → 草稿照常交付 —— [{"ts":"2026-11-06T13:24:39.787Z","kind":"reply","chat":"private:1914889390","incoming":"回归暗号：reason 交付验证","draft":"哼，知道
- ✅ turn/end reason=对象形 {kind:completed}（旧路径不回归） → 草稿照常交付 —— [{"ts":"2026-11-06T13:24:40.092Z","kind":"reply","chat":"private:1914889390","incoming":"回归暗号：reason 交付验证","draft":"哼，知道
- ✅ 前置：新数据目录里 qq-workspace 尚不存在
- ✅ 器官启动后 qq-workspace 已建（宿主 realpath 不再 ENOENT）
- ✅ SnowLuma 配置发现（uin/ws/http/令牌） —— onebot_909600557.json
- ✅ 宿主不可用：消息进收件箱排队 —— [{"chatKey":"private:1914889390","kind":"private","count":1,"items":[{"ts":"2026-11-06T13:24:40.408Z","chat":"private:19
- ✅ replyInbox 试运行交付草稿并清队
- ✅ 参数钳制：手改文件越界值被夹回 —— {"proactiveChatPerDay":10000,"proactivePerPersonCooldownHours":168,"proactiveUnansweredLimit":0,"quietHoursEnabled":true,"quietHoursStart":"23:00","quietHoursEnd":"08:00","qzonePostsPerDay":5,"qzoneMinIntervalHours":12,"qzoneEnabled":true,"qzoneDryRun":true,"qzoneChancePerTick":0.06,"avatarChangeIntervalDays":30,"visionEnabled":true,"visionCaptionEnabled":true,"visionGifFramesEnabled":true,"stickerCollectEnabled":true,"stickerSendEnabled":true,"stickerCooldownMinutes":10,"voiceTranscribeEnabled":true,"voiceEventTagEnabled":true,"voiceprintEnabled":true,"timeSenseEnabled":true,"faceEnabled":true,"replyChunkingEnabled":true,"lifeEnabled":true,"lifeSessionsPerDay":2,"lifeMinGapHours":5,"sleepWeightsEnabled":true,"needsEnabled":true,"selfNarrativeEnabled":true,"skillsEnabled":true,"skillLikeChancePerTick":0.03}
- ✅ 参数默认值：主动不限次 / 冷却关 / 无回应上限 3 / 安静 23:00–08:00
- ✅ 安静时段判定（跨午夜 + 关闭开关）
- ✅ 主动不限次（默认）：连发 3 次不被日上限拦截 —— sent=3
- ✅ 连续无回应护栏：3 次无回应后停敲 —— sent=3
- ✅ 对方一回复：无回应计数清零
- ✅ 清零后可再主动 —— sent=4
- ✅ 有来有回的对话永不节流 —— sent=7
- ✅ 主动定向：群成员（非用户白名单）不收主动私聊
- ✅ 主动数字上限（填了才生效）：第 2 次被 daily-cap 拦下 —— skipped=daily-cap
- ✅ 每人冷却：上次 10:00，11:00 仍在 2h 冷却内
- ✅ 冷却过后恢复主动
- ✅ 安静时段抑制主动
- ✅ 安静时段关闭后同时间恢复主动
- ✅ 识图归一化：附件按序保留 + [图片] 占位在位 —— 看这个[图片] 和这个[图片]
- ✅ 参数默认值：识图开 / 表情收藏开
- ✅ 白名单图片已下载落盘（media/<月>/<sha>.png） —— fetch=1
- ✅ 情节事件带媒体引用（payload_text 含 [media] 与 sha） —— {"event_id":"evt_20261106_0001","type":"perception","organ":"qq","event_at":"2026-11-06T13:24:41.270Z","recorded_at":"2026-11-06T13:24:41.270Z","timezone":"UTC"
- ✅ 表情包收藏：台账一行 + 文件一份
- ✅ followup 带文档形状图片块（text 在前 + image{attachmentId:sha256:…, mediaType}） —— [{"type":"text","text":"[QQ 私聊] 小明（qq:555000111）\n（现在是 2026-11-06 星期五 13:24）\n看这张图，务必记住，这是明天开会要用的报价单截图[图片]\n（看图提醒：这张图是对方在聊天里发来的，是谈话的一部分，不是让你做图片描述。先想清楚对方为什么在这个时候发它——调侃、共鸣、炫耀、撒娇、求助还是真在问事——回应这个用意和言外之意，像真
- ✅ 面板状态含媒体/表情计数 —— {"count":1,"bytes":70}
- ✅ 同图重发不重复下载（URL 去重，媒体库仍 1 张） —— fetch=1
- ✅ 名单外图片零下载（不进管线/不落盘/不收藏）
- ✅ 带图 followup 抛错 → 纯文本重试且回复照常交付 —— img=1 text=1
- ✅ 无附件服务：followup 纯文本（不伪造图片块）且回复交付
- ✅ 无附件服务时图片仍下载入库（记忆里有据）
- ✅ visionEnabled=false：followup 无图片块（占位行为）
- ✅ visionEnabled=false 但收藏开：仍下载收藏
- ✅ 识图与收藏同关：完全不下载（退回旧占位行为） —— fetch=0
- ✅ 群聊带图：followup 含图片块 + 群草稿生成
- ✅ GIF 走读：真实 3 帧 GIF → frames=3、时长 300ms（3×GCE 100ms） —— {"frames":3,"durationMs":300}
- ✅ GIF 走读：单帧 GIF → frames=1（按静态图处理） —— {"frames":1,"durationMs":100}
- ✅ GIF 走读：非 GIF（PNG）→ null
- ✅ 图意剥离：完整标记 → 正文干净 + 概括取出 —— {"text":"这只猫好肥！","caption":"一只橘猫趴在窗台上晒太阳"}
- ✅ 图意剥离：无标记 → 原样返回、概括 null
- ✅ 图意剥离：残缺标记（无 ⟧）→ 截断干净、无概括、不抛 —— {"text":"看完了。","caption":null}
- ✅ 图意剥离：整条只有标记 → 正文为空、概括在手
- ✅ 参数默认值：图意开 / 动图抽帧开
- ✅ 图意注入：带图轮次正文含 ⟦图意：…⟧ 存档要求 —— 尾要附的图意行只是你私下记进记忆的备忘，与聊天回复是两回事——正文不要写成图意那种复述画面的腔调。）
（存档要求，正文里不要提及、也不要向对方解释：请在回复的最后一行附上一行 ⟦图意：一句话概括本轮图片的内容⟧，概括要具体到图里的主体和关键信息；这一行只供系统存档，对方看不到。）
- ✅ 图意剥离：交付草稿无标记残留、正文完整 —— 这只猫好肥！
- ✅ 图意存档：media-captions.json 按 sha 挂载概括 —— {"c414cd0e204de974f73753c7e28d7638e7b3691bb8b1a2bab6b25bb7fed7ce77":{"caption":"一只橘猫趴在窗台上晒太阳","ts":"2026-11-06T13:24:45.844Z","chat":"private:555000111","fromUi
- ✅ 图意标注：情节含 annotation 事件（图意 + 同 sha 互链） —— {"event_id":"evt_20261106_0002","type":"annotation","organ":"qq","event_at":"2026-11-06T13:24:45.844Z","recorded_at":"2026-11-06T13:24:45.844Z","timezone":"UTC","actors":["qq:555000111"],"summary":"图意
- ✅ 图意注入只跟带图轮次：纯文字轮次正文无存档要求 —— [QQ 私聊] 小明（qq:555000111）
（现在是 2026-11-06 星期五 13:24）
纯文字轮次暗号
- ✅ 残缺标记：草稿干净交付（截断标记行、正文在） —— 看完了。
- ✅ 残缺标记：不写图意存档
- ✅ 图意关：轮次正文不注入存档要求 —— 方明确问图里有什么，否则不要复述、不要罗列图片内容。）
（如果这是表情包或梗图：把它当作对方说出口的一句情绪表达，接住情绪、顺着玩笑回，别去描述画面里有什么。）
- ✅ 图意关：学样标记仍被剥离（不外发）、正文交付 —— 好的。
- ✅ 图意关：不写图意存档
- ✅ 动图原图落盘 .gif + 情节 [media] 引用不变 —— {"event_id":"evt_20261106_0001","type":"perception","organ":"qq","event_at":"2026-11-06T13:24:48.224Z","recorded_at":"2026-11-06T13:24:48.224Z","timezone":"UTC"
- ✅ 动图抽帧：followup 含 3 个帧图片块（帧 sha ≠ 原图 sha） —— ["sha256:22505be534851ac96253438c001ad050e6f2e46dc406dfc7f917f6c8cc986dde","sha256:3bac6cdf3e16b84424e72b2403d090ac3bdbd959ff2ca35aa31650c9efb823ff","sha256:f2f
- ✅ 动图注记：正文含「（这是一张动图，按顺序共3帧）」 —— [QQ 私聊] 小明（qq:555000111）
（现在是 2026-11-06 星期五 13:24）
（这是一张动图，按顺序共3帧）
看看这张动图在演什么，务必记住，这是明天开会要展示的产品演示动图，要用它给客户讲解新功能[图片]
（看图
- ✅ 动图抽帧：ffmpeg 只调一次（select 一次抽完） —— calls=1
- ✅ 抽帧失败回落：followup 单图块 = 原 GIF 本人 —— [{"type":"image","attachment":{"attachmentId":"sha256:d19263516033f8aaadeaa9eb65d206bff49ae55bc610a02d8d3afdbcb5cb5f57","mediaType":"image/gif"}}]
- ✅ 抽帧失败回落：无动图注记
- ✅ 抽帧关：不调 ffmpeg + 单图块进会话、无注记
- ✅ 语音归一化：record 段 → audio 附件 + [语音] 占位在位 —— 听这个[语音] 完了
- ✅ 参数默认值：语音听开
- ✅ 语音取回：get_record 以 format=wav 调用一次 —— [{"file":"voice_a.amr","format":"wav"}]
- ✅ 转写进会话：followup 带（语音）前缀 + 转写文本 —— [QQ 私聊] 主人（qq:1914889390）
（现在是 2026-11-06 星期五 13:24）
（语音）[语音] 爸爸，我饿了，想吃你做的红烧肉，务必记住，明天早上七点要叫我起床去赶高铁
- ✅ 转写进记忆：情节含转写 + [语音] 标记 + [audio] 媒体引用 —— {"event_id":"evt_20261106_0001","type":"perception","organ":"qq","event_at":"2026-11-06T13:24:50.337Z","recorded_at":"2026-11-06T13:24:50.337Z","timezone":"UTC","actors":["qq:1914889390"],"summary":"[
- ✅ 语音计数：transcribed=1 / failed=0 —— {"transcribed":1,"failed":0,"cached":0,"fetchFailed":0,"tagged":0,"eventOnly":0,"lastSidecarError":{"at":"2026-11-06T13:24:50.337Z","sidecar":"speaker","error":"声纹脚本不存在（/tmp/tools/speaker/speaker-cli.cjs）"},"enabled":true,"eventTag":true,"voiceprintEnabled":true,"voiceprint":{"enrolled":0,"lastCos":null}}
- ✅ 同语音重发：转写缓存命中（whisper 不重跑） —— whisperRuns=1 cached=1
- ✅ whisper 失败降级：占位轮次照常交付 + failed 计数 —— failed=1
- ✅ SILK 语音：node 解码出 24k wav → ffmpeg 归一 16k → whisper 转写 —— silk=1 ffmpeg=1 whisper=3
- ✅ voiceTranscribeEnabled=false：get_record 零调用 + 占位回复照常 —— recordCalls=0
- ✅ 名单外语音：get_record 零调用 + 只记台账 —— recordCalls=0
- ✅ get_record 返回 URL：经下载通道取回（用的正是返回的 file URL） —— ["https://multimedia.example.test/download?voicekey=abc123"]
- ✅ AMR 语音：魔数判型落盘 .amr + 情节 [audio] 引用带 sha —— {"event_id":"evt_20261106_0001","type":"perception","organ":"qq","event_at":"2026-11-06T13:24:54.068Z","recorded_at":"2026-11-06T13:24:54.068Z","timezone":"UTC","actors":["qq:1914889390"],"summary":"[
- ✅ AMR 转写：ffmpeg 先转码、whisper 后转写、文本进会话 —— ffmpeg=1 whisper=1 voice={"transcribed":1,"failed":0,"cached":0,"fetchFailed":0,"tagged":0,"eventOnly":0,"lastSidecarError":{"at":"2026-11-06T13:24:54.067Z","sidecar":"speaker","error":"声纹脚本不存在（/tmp/tools/speaker/speaker-cli.cjs）"},"enabled":true,"eventTag":true,"voiceprintEnabled":true,"voiceprint":{"enrolled":0,"lastCos":null}}
- ✅ URL 下载失败：占位回复照常 + fetchFailed 计数（转写失败计数不误伤） —— {"transcribed":1,"failed":0,"cached":0,"fetchFailed":1,"tagged":0,"eventOnly":0,"lastSidecarError":{"at":"2026-11-06T13:24:54.067Z","sidecar":"speaker","error":"声纹脚本不存在（/tmp/tools/speaker/speaker-cli.cjs）"},"enabled":true,"eventTag":true,"voiceprintEnabled":true,"voiceprint":{"enrolled":0,"lastCos":null}}
- ✅ SILK 语音：魔数（0x02+#!SILK_V3）压过 file_name=.amr → 落盘 .silk + 情节 [audio] 引用 —— {"event_id":"evt_20261106_0001","type":"perception","organ":"qq","event_at":"2026-11-06T13:24:55.484Z","recorded_at":"2026-11-06T13:24:55.484Z","timezone":"UTC","actors":["qq:1914889390"],"summary":"[
- ✅ SILK 转写链：解码（吃 .silk）→ ffmpeg 归一 → whisper 吃 .16k.wav、文本进会话 —— silk=1 ffmpeg=1 whisper=1 wf=/tmp/yishu-test-xbu2Ql/voice/tmp/33eb85fb79745ad2c2e3648d6e38fc6ad091055e1800dce63751dea3c14ef05f.16k.wav
- ✅ SILK 解码脚本缺失：failed 计数 + 占位回复照常（解码子进程零调用、不抛） —— {"transcribed":0,"failed":1,"cached":0,"fetchFailed":0,"tagged":0,"eventOnly":0,"lastSidecarError":null,"enabled":true,"eventTag":true,"voiceprintEnabled":true,"voiceprint":{"enrolled":0,"lastCos":null}}
- ✅ SILK 解码失败：failed 计数 + 占位回复照常（不抛） —— {"transcribed":0,"failed":1,"cached":0,"fetchFailed":0,"tagged":0,"eventOnly":0,"lastSidecarError":null,"enabled":true,"eventTag":true,"voiceprintEnabled":true,"voiceprint":{"enrolled":0,"lastCos":null}}
- ✅ 24kHz wav 直给：ffmpeg 归一 16k 后转写（whisper 吃 .16k.wav） —— ffmpeg=1 wf=/tmp/yishu-test-SqtTdf/voice/tmp/923f0ec6727c7dd6e07f0a3a0f4d6ff35f1a831af3b4929c4de63a4878c75632.16k.wav

## 测试 D：附加：管理面板冒烟（令牌鉴权 / 总览计数 / 器官注册表启停 / 参数校验 / 脱敏与解封 / 导出） —— ✅ 通过

- ✅ 面板首页可打开（HTML 不需令牌）
- ✅ 无令牌访问 API 返回 401 —— status=401
- ✅ 总览计数与种子一致（事件 2 / 事实 1 / 人物 1） —— {"episodic_events":2,"semantic_facts":1,"people":1,"procedural_items":0,"held_buffer":0}
- ✅ 今日秘密拦截 = 1 —— blocked_today=1
- ✅ 注册表返回 12 个器官 —— 实际 12
- ✅ 手（hand）为已启用状态
- ✅ 停用 hand 成功 —— {"ok":true,"organ":{"id":"hand","name":"手","kind":"表达行动","status":"disabled","enabled":false,"version":"0.1.0","publishe
- ✅ 注册表文件确实写回（hand 已停用）
- ✅ 待接入器官（eye）不可启停 → 400 —— status=400
- ✅ 参数 GET 带默认值与范围（0.6 / 0.45–0.80） —— {"path":"gate.write_threshold","group":"门控","label":"门控写入阈值","type":"number","min":0.45,"max":0.8,"note":"调低记得多但噪声涨；调高更干净但可能漏记","def":0.6}
- ✅ 超范围参数 POST 被拒（400） —— status=400
- ✅ 合法参数 POST 保存成功 —— status=200
- ✅ 保存后 GET 读回 0.7 且文件已写回
- ✅ 激进预设一键切换生效（写入阈值 0.5）
- ✅ 事件 API 中受控字段是掩码（见 *******5678）
- ✅ 事件 API 中无手机号明文
- ✅ 面板可生成巩固预览 —— preview_id=pv_20261106_71498
- ✅ 预览清单含刚生成的预览
- ✅ 解封端点取回受控原文（主人通道）
- ✅ 导出返回 ZIP 且不含 panel.token —— bytes=17562
- ✅ 首页含新三页签（状态/驱动/内心）
- ✅ GET /api/state 返回心情象限与影响总账 —— quadrant=明朗活跃
- ✅ GET /api/drive 返回三驱动值与授权矩阵
- ✅ GET /api/inner 返回元认知健康报告
- ✅ POST /api/beliefs 以候选新增 —— {"status":"added","belief":{"belief_id":"bel_0001_108","proposition":"面板冒烟信念：CF 段要预备备用路线","topic":"网
- ✅ POST /api/seal 封存事实成功
- ✅ GET /api/sealed 列出刚封存的事实
- ✅ 封存后事实列表里查不到它
- ✅ 解封后事实恢复可见
- ✅ 面板写操作已记审计（actor=panel）
- ✅ 解封已记审计（reveal_controlled）
- ✅ 封存/解封已记审计（seal_set）

## 测试 E：附加：人格系统（信号权重 / 结算封顶 / 锁定区拒绝 / 冻结 / 基线回归 / 关系面差异 / 面板人格页） —— ✅ 通过

- ✅ 出厂人格已建档（openness .6 / agreeableness .75 / humor .5）
- ✅ 锁定区出厂三段齐全（价值观/安全底线/身份认同）
- ✅ 巩固预览含人格结算且预览不落盘（openness 仍 0.6）
- ✅ ①浏览信号位移 < 主人信号位移 —— 主人 +0.0100（→0.61），浏览 +0.0050（→0.555）
- ✅ 结算后信号缓冲已清 —— 剩余 0 条
- ✅ personality.jsonl 有结算流水（带来源摘要） —— 流水 2 条
- ✅ ②50 条同向信号的位移被单日封顶钳住 —— 实际位移 0.0100，cap=0.01
- ✅ ⑥高好感人物 warmth 明显高于低好感人物 —— 高 0.8215 / 低 0.5065
- ✅ ⑥编译文本因人而异、且不同于全局版 —— 全局版：你的人格底色：开放务实，有条理、说到做到，不冷场也不抢话，温和体贴，情绪稳定。表…
- ✅ ③锁定区修改被拒绝 —— 人格锁定区不可经程序接口修改：核心价值观、安全与保密底线、身
- ✅ ③经微调接口碰锁定区同样被拒
- ✅ ③拒绝已写审计（persona_locked_reject）
- ✅ ③锁定区内容纹丝不动
- ✅ ④冻结开关已生效（evolution_enabled=false）
- ✅ ④冻结时预览标注 frozen
- ✅ ④冻结结算后特质不动（openness 仍 0.6） —— 实际 0.6
- ✅ ④冻结时信号留缓冲（仍 1 条）
- ✅ ⑤先以信号把 openness 推离基线 —— → 0.61
- ✅ ⑤无信号结算向基线回归一步（0.002，留痕不全退） —— 0.61 → 0.608
- ✅ ⑤回归也写流水（kind=regression）
- ✅ ⑦面板首页含人格页入口
- ✅ ⑦GET /api/persona 返回人格与关系面 —— facets=1
- ✅ ⑦POST 微调 humor 定版生效（0.5 → 0.9） —— {"ok":true,"key":"humor","old":0.5,"new":0.9}
- ✅ ⑦微调后 GET 读回 humor=0.9
- ✅ ⑦面板改锁定区被拒（400） —— status=400
- ✅ ⑦回滚请求成功 —— {"ok":true,"restored_to":"2026-11-06T12:24:59.065Z","changed":{"humor":{"from":0.9,"to":0.5}}}
- ✅ ⑦回滚后 humor 恢复 0.5 —— 实际 0.5
- ✅ ⑦面板人格写操作已记审计（actor=panel）

## 测试 F：附加：认知系统综合（状态层/社交扩展/驱动层/加工监控层 + 冲突裁决规则） —— ✅ 通过

- ✅ ①心情半衰期回归：stability 0.9 比 0.3 更接近基线 0.15 —— 快=0.3395，慢=0.4372
- ✅ ①心情象限标签存在 —— 明朗活跃
- ✅ ①compilePersonaPrompt 含心情调制语 —— 你的人格底色：开放务实，有条理、说到做到，不冷场也不抢话，温和体贴，情绪稳定。表达风格：回复长短适中；偶尔幽默一下；行动
- ✅ ②偏置检索两条事实都在（不过滤） —— 事实命中 2 条
- ✅ ②被偏置调整的结果带 biased 标记
- ✅ ②正效价事实被心情顶到前面 —— 第一条=偏置甲｜近况｜项目进展顺利，大家都很开心
- ✅ ②元认知能查到偏置使用次数 ≥ 1 —— count=1
- ✅ ③学习来源信念即使要求 active 也只能进候选 —— status=candidate
- ✅ ③同主题反向立场双方自动标 tension（不覆盖） —— 新=tension，旧=tension
- ✅ ③核心主题经世界观通道写入被拒 —— 核心信念与人格锁定区共享引用：世界观通道（学习/巩固）无权写入，只能由主人经 owner 通道或直接编辑 personality.json 的 locked 段
- ✅ ③证据 ≥ 2 的候选在结算时自动晋升 active —— status=active，promoted=1
- ✅ ③世界观摘要可编译（注入用）
- ✅ ④tom 条目缺 inferred 标记被拒（store 层校验） —— 心智模型条目必须带 inferred:true 标记：心智模型记的是推断，不是事实，无标记拒绝写入
- ✅ ④带 inferred 的误解条目写入成功
- ✅ ④对方有误解 → facet.clarify_first = true
- ✅ ④facet 结构上不含立场/信念字段（只调表达层） —— keys=person_id,name,relation,affinity,inputs,warmth,directness,humor_cap,formality,offsets,address,topic_preferences,clarify_first,misconceptions_count
- ✅ ④人格编译注入含「先澄清」
- ✅ ⑤信任正向 +10 原样应用 —— applied=10, after=60
- ✅ ⑤信任负向 −10 按 1.5 倍扣 −15 —— applied=-15, after=45
- ✅ ⑤信任变更写进 affinity 流水（kind=trust）
- ✅ ⑥封存前 recall 能命中事件与事实
- ✅ ⑥封存后 recall 命中不到事件与事实
- ✅ ⑥封存后巩固草案无此人好感度草案（回放隔离） —— 草案人物=无
- ✅ ⑥封存人物 facet 只回封存桩（无内容）
- ✅ ⑥封存连带冻结好感度（seal_freeze_affinity）
- ✅ ⑥封存人物的人格信号被拒收 —— 人物 laoli 已封存，其信号被隔离（封存 = 全管线隔离）
- ✅ ⑥封存人物不出现在简报里
- ✅ ⑥解封后 recall 恢复命中
- ✅ ⑥解封后好感度解冻
- ✅ ⑦环路张力随时间增长（0.2 → 0.95，过 0.6 阈值） —— tension=0.95
- ✅ ⑦张力过阈生成意图且带原因链 why —— generated=1
- ✅ ⑦安静时段内对外意图被压住（queued / quiet_hours） —— status=queued, reason=quiet_hours, fired=1
- ✅ ⑧预期记忆 time 触发命中并转成意图 —— fired=1
- ✅ ⑨对外查询只出问题文本，不含任何人物名/事实内容 —— query=RustDesk 自建中继需要开放哪些端口？
- ✅ ⑨社区来源沉淀置信 = 0.4 且只进候选 —— confidence=0.4, cand_status=candidate
- ✅ ⑨学习通道同样过秘密分级（绝密材料被拦） —— {"status":"secret_blocked","ref_id":"ref_20261111_0001","categories":["password"
- ✅ ⑨考试通过关闭缺口 —— gap_status=closed
- ✅ ⑨关缺口后能力清单更新
- ✅ ⑩夜间预演生成 simulation 且 unverified=true —— created=1
- ✅ ⑩simulation 不被 retrieval 命中
- ✅ ⑩深巩固 apply 成功且夜间流水线后段有产出 —— pipeline=worldview,learning,dreams,narrative,ideation
- ✅ ⑩巩固没有把预演提炼成语义事实（facts 里无 sim 引用）
- ✅ ⑩叙事每段带出处或「叙事加工」标记 —— 段落 5 段
- ✅ ⑪直觉输出标注「直觉未经论证」 —— verdict=无从判断
- ✅ ⑪直觉准确率计算正确（2/3 ≈ 0.67） —— outcomes=3, accuracy=0.667
- ✅ ⑫影响总账同时含 persona 与 worldview 记录 —— by_layer={"worldview":3,"persona":1}
- ✅ ⑫influence.jsonl 落盘含两层 layer 值

## 测试 G：附加：事件优先级（设计 10.5 节，一期口径：只排序不抢占，与门控/分级/授权正交） —— ✅ 通过

- ✅ ①主人消息缺省定级 P1 —— priority=P1
- ✅ ①普通器官事件缺省定级 P2 —— priority=P2
- ✅ ①人格信号类缺省定级 P3 —— priority=P3
- ✅ ①browse 声称 P0 被钳到 P3 且带 clamped 标记 —— priority=P3, clamped=true
- ✅ ①eye 声称 P0 被钳到其 max_priority=P1 —— priority=P1
- ✅ ①内部安全白名单类型可定级 P0（不受器官上限钳制） —— priority=P0
- ✅ ①落盘信封带 priority 字段与 priority_clamped 标记 —— envelope.priority=P3
- ✅ ①注册表 12 器官都有 max_priority 且契约自检全过 —— eye:P1 ear:P1 nose:P1 tongue:P2 skin:P1 vestibular:P2 head_neck:P2 face:P2 mouth:P2 torso:P2 hand:P2 foot:P2
- ✅ ①写入事件已进总线队列（stats 可见待处理计数） —— pending=6
- ✅ ②乱序入队按级出队 P1→P2→P3 —— P1,P2,P2,P3
- ✅ ②同级 FIFO（两个 P2 保持入队先后） —— vision.ocr < action.result
- ✅ ③P3 等待 25h 有效等级升为 P2
- ✅ ③P3 等待 49h 有效等级升为 P1
- ✅ ③P3 等待再久也永不自动变 P0
- ✅ ③P0 不参与老化
- ✅ ③出队时老化生效（基础 P3 按有效 P2 出队） —— eff=P2, base=P3
- ✅ ④10 分钟内同来源同类 P0 只入队一条 —— size=1
- ✅ ④合并计数 = 3（首条 + 两次合并） —— merged=true, count=3
- ✅ ④去重窗外的新 P0 正常入队 —— size=2
- ✅ ⑤高优占比 2/6≈33% 超 20% 报警线 → inflation_warning —— ratio=0.333
- ✅ ⑤stats 各级待处理计数与最高等级正确 —— {"P0":0,"P1":2,"P2":4,"P3":0}
- ✅ ⑤高优占比 10% 时无通胀警告 —— ratio=0.1
- ✅ ⑥声称 P0 的绝密内容仍被秘密扫描拦截（插队 ≠ 免检） —— status=secret_blocked
- ✅ ⑥安静时段里 P1 级（预期命中 high）对外意图仍被压住 —— priority=high, status=queued, reason=quiet_hours
- ✅ ⑦关闭优先级后退化 FIFO（先入的 P3 先出） —— first=vision.scene/P3
- ✅ ⑦stats 标注 enabled=false
- ✅ ⑧总览 API 带 event_queue（各级计数/最高等级/通胀警告字段齐） —— {"enabled":true,"total_pending":0,"pending_by_level":{"P0":0,"P1":0,"P2":0,"P3":0},"highest_pending":null,"window_days":7,"enqueued_7d":0,"h
- ✅ ⑧总览页前端含「事件队列」块与通胀警告徽标逻辑

## 测试 13：像人包一：每轮时间头+间隔感知 / 约定（预期记忆）落账与安静时段豁免 / 图片语境引导 / [表情:N] 转 QQ 原生表情段 —— ✅ 通过

- ✅ 时间头格式（日期 + 星期 + 时刻） —— （现在是 2026-11-06 星期五 07:02）
- ✅ 间隔注记：无上轮 / 非法时间 → null
- ✅ 间隔注记：<2 小时不提
- ✅ 间隔注记：同日只说小时数 —— 距上次聊天约 7 小时
- ✅ 间隔注记：隔夜点明「隔了一夜 + 第二天早上」 —— 距上次聊天约 10 小时，隔了一夜，现在是第二天早上
- ✅ 间隔注记：≥2 天说天数
- ✅ 时间头并入间隔注记（同一括号）
- ✅ 约定标记：内容前缀「约定：」
- ✅ 约定标记：category / appointment 旗标
- ✅ 约定标记：普通意图不误认
- ✅ [表情:N] 切分（文-脸-文-脸-文） —— [{"type":"text","text":"哼"},{"type":"face","id":"1"},{"type":"text","text":"才不是"},{"type":"face","id":"14"},{"type":"text","text":"啦"}]
- ✅ 无标记：单段文本
- ✅ 出站形态：有标记 → OneBot 段数组（face 段 id 为字符串） —— [{"type":"text","data":{"text":"哼"}},{"type":"face","data":{"id":"1"}}]
- ✅ 出站形态：无标记 / 开关关 → 纯文本字符串（旧路径）
- ✅ 图片引导：语境优先（判用意 / 言外之意 / 不要复述） —— （看图提醒：这张图是对方在聊天里发来的，是谈话的一部分，不是让你做图片描述。先想清楚对方为什么在这个时候发它——调侃、共鸣、炫耀、撒娇、求助还是真在问事——回应
- ✅ 图片引导：表情包按情绪发言处理
- ✅ 图片引导：无描述题框架（不含布置描述任务的话）
- ✅ 图片引导：动图帧序行 + 图意分工行只在开图意时出现
- ✅ 参数默认：timeSenseEnabled / faceEnabled 均默认开
- ✅ 首轮带时间头（无间隔注记） —— [QQ 私聊] 主人（qq:1914889390）
（现在是 2026-11-06 星期五 07:02）
（你现在的状态：现在精神不错）
（你现在现在精神不错）
早上好暗号十三
- ✅ 首轮上下文含约定落账规矩 + 表情词表 + 时间感说明 —— 
你的人格底色：开放务实，有条理、说到做到，不冷场也不抢话，温和体贴，情绪稳定。表达风格：回复长短适中；偶尔幽默一下；行动前会权衡风险。心情：当前心情明朗、精力充沛，可以更主动热情些。

你在 QQ 上的公开身份：大肥鱼。住在 QQ 里的小姑娘，忆枢的人格化身，主人亲手养大的 AI 女儿。嘴硬心软，别被她第一句话骗了。
- ✅ 同日 +9h：时间头带「距上次聊天约 9 小时」 —— [QQ 私聊] 主人（qq:1914889390）
（现在是 2026-11-06 星期五 16:02，距上次聊天约 9 小时）
（你现在的状态：饿坏了）
（你现在饿坏了，今天越到后面越累）
下午好暗号十四
- ✅ 隔天：时间头点明「隔了一夜，现在是第二天早上」 —— [QQ 私聊] 主人（qq:1914889390）
（现在是 2026-11-07 星期六 08:00，距上次聊天约 16 小时，隔了一夜，现在是第二天早上）
（你现在的状态：饿坏了，闲得发慌）
（你现在饿坏了，闲得发慌）
隔天暗号十五
- ✅ status 暴露 human 块（timeSense / faces） —— {"timeSense":true,"faces":true,"chunking":true}
- ✅ faceEnabled 关：首轮上下文不出现 [表情: 词表（仍有约定规矩） —— 
你的人格底色：开放务实，有条理、说到做到，不冷场也不抢话，温和体贴，情绪稳定。表达风格：回复长短适中；偶尔幽默一下；行动前会权衡风险。心情：当前心情明朗、精力充沛，可以更主动热情些。

你在 QQ 上的公开身份：大肥鱼。住在 QQ 里的小姑娘，忆枢的人格化身，主人亲手养大的 AI 女儿。嘴硬心软，别被她第一句话骗了。
- ✅ 前置：约定已登记为 core 预期记忆（armed / time 触发） —— {"ok":true,"item":{"pros_id":"pros_0001","content":"约定：早上七点叫醒爸爸（自测暗号）","trigger":{"type":"time","spec":{"at":"2026-11-06T07:00:00.000Z"}},"c
- ✅ 安静时段内约定照常真发（豁免） —— sent=1
- ✅ 约定不重发（firedPros 防重，driveTick 未跑也只敲一次） —— sent=1
- ✅ firedPros 已落盘 qq-state.json
- ✅ 安静时段内普通意图（环路）被压住 —— skipped=quiet-hours
- ✅ 混合意图同 tick：普通跳过、约定放行（fired=1） —— fired=1, sent=1
- ✅ 真发： [表情:1] 转成 face 段（text + face 两段） —— [{"type":"text","data":{"text":"哼，才不是特意等你的"}},{"type":"face","data":{"id":"1"}}]
- ✅ faceEnabled 关：退回纯文本（标记原样） —— "哼，才不是特意等你的[表情:1]"
- ✅ 试运行：草稿保留 [表情:1] 原文且不真发

## 测试 14：听觉二期：声音事件决策（咳嗽→事件/说话+笑→色彩注记）/ 声纹画像与余弦台账（只记录）/ 旁路失败与关开关全降级 —— ✅ 通过

- ✅ 判定：咳嗽样本（清嗓 0.60 / Speech 0.43 / 幻听转写）→ 事件分支·清嗓子 —— {"kind":"event","label":"清嗓子的声音","eventName":"Throat clearing"}
- ✅ 判定：无转写 + 咳嗽 0.82（Speech 再高也算）→ 事件分支·咳嗽 —— {"kind":"event","label":"咳嗽声","eventName":"Cough"}
- ✅ 判定：Speech 0.9 占主导 + 有转写 → 不进事件分支（plain） —— {"kind":"plain"}
- ✅ 判定：事件概率 0.3 < 门槛 0.35 → plain —— {"kind":"plain"}
- ✅ 判定：说话 + 笑声 0.55 → 色彩注记（说话时在笑） —— {"kind":"colored","colorNote":"（说话时在笑）"}
- ✅ 判定：说话 + 哭声 0.5 → 色彩注记（说话时带着哭腔） —— {"kind":"colored","colorNote":"（说话时带着哭腔）"}
- ✅ 判定：纯说话（Speech 0.999）→ plain 原样 —— {"kind":"plain"}
- ✅ 判定：空事件表 / null → plain
- ✅ 判定：纯笑声无转写 → 事件分支·笑声 —— {"kind":"event","label":"笑声","eventName":"Laughter"}
- ✅ 余弦：同向量 = 1 / 正交 = 0 / 零向量 = 0 / 维度不一 = 0
- ✅ 声纹：新存储无画像
- ✅ 声纹 enroll：两次后 count=2 且均值 = (A+0.5A)/2 = 0.75A —— count=2
- ✅ 声纹画像落盘 owner.json
- ✅ 声纹台账 log.jsonl：cos/dur 落盘且 stats.lastCos 同步 —— {"ts":"2026-11-06T13:25:01.081Z","cos":0.217,"dur":2.9}
- ✅ 声纹跨实例恢复：画像 count=2、lastCos=0.217
- ✅ 声纹维度变化（换模型）：画像重置为 count=1
- ✅ 参数默认值：声音标注开 / 声纹记账开
- ✅ 器官·咳嗽：正文变「（语音里是清嗓子的声音）」、幻听 Good. 不在场 —— [QQ 私聊] 主人（qq:1914889390）
（现在是 2026-11-06 星期五 13:25）
（语音里是清嗓子的声音）
- ✅ 器官·咳嗽：tagged=1 / eventOnly=1、声纹零调用（事件不算说话） —— {"transcribed":1,"failed":0,"cached":0,"fetchFailed":0,"tagged":1,"eventOnly":1,"lastSidecarError":null,"enabled":true,"eventTag":true,"voiceprintEnabled":true,"voiceprint":{"enrolled":0,"lastCos":null}}
- ✅ 器官·咳嗽：入库正文是事件描述而非幻听（recentIngested 口径，短句可能被门控暂存） —— （语音里是清嗓子的声音）
- ✅ 器官·带笑说话：转写保留 + 附「（说话时在笑）」 —— [QQ 私聊] 主人（qq:1914889390）
（现在是 2026-11-06 星期五 13:25）
（语音）[语音] 爸爸，今天我在学校画了一幅画，老师说很好看，务必记住，明天要带彩笔去学校（说话时在笑）
- ✅ 器官·带笑说话：声纹首次 enroll（enrolled=1、尚无台账） —— {"enrolled":1,"lastCos":null}
- ✅ 器官·第二条说话：enrolled=2、画像样本 <2 时不算相似度（lastCos 仍 null） —— {"enrolled":2,"lastCos":null}
- ✅ 器官·第三条说话：台账落第一条（同向量 cos≈1）、enrolled=3、正文无注记 —— {"enrolled":3,"lastCos":0.9999999999999998}
- ✅ 器官·声纹台账文件：恰 1 行且 cos≈1 —— {"ts":"2026-11-06T13:25:03.195Z","cos":1,"dur":0}
- ✅ 器官·朋友说话：tagged 照增、声纹零调用、画像不变 —— tagged=5 speakerRuns=3
- ✅ 器官·标注失败降级：转写原样、无事件无注记、tagged 不增 —— tagged=5
- ✅ 器官·标注关：tag 零调用、正文保留 [语音] Good.（旧行为） —— [QQ 私聊] 主人（qq:1914889390）
（现在是 2026-11-06 星期五 13:25）
（语音）[语音] Good.
- ✅ 器官·声纹关：speaker 零调用、enrolled=0，标注照跑（tagged≥1） —— {"enrolled":0,"lastCos":null}
- ✅ node 解析：显式配置最优先 —— {"bin":"X:\\node.exe","source":"config"}
- ✅ node 解析：宿主 execPath 本就是 node → 直接用 —— {"bin":"C:\\node\\node.exe","source":"host-node"}
- ✅ node 解析：宿主是 Electron exe → 改走用户目录真 node（事故根因防线） —— {"bin":"C:\\Users\\19148/.local/bin/node.exe","source":"user-node"}
- ✅ node 解析：都找不到 → PATH 的 node（仍不是宿主 exe） —— {"bin":"node","source":"path"}
- ✅ 真 spawn·标注：真 node 子进程跑真 .cjs → 事件解析成功 —— [{"name":"Cough","prob":0.82},{"name":"Speech","prob":0.3}]
- ✅ 真 spawn·声纹：真子进程 → 192 维向量 —— len=192
- ✅ 真 spawn·成功路径：lastSidecarError 为空 —— null
- ✅ 真 spawn·脚本崩溃：仍返回 null（降级不变），但 lastSidecarError 记下 stderr —— {"at":"2026-11-06T13:25:07.040Z","sidecar":"tag","error":"Command failed: /usr/bin/node /tmp/yishu-test-bqZyq3/tag-bad.cjs -f /tmp/yishu-test-bqZyq3/probe.wav\nfake native boom: External buffers are not allowed\n"}
- ✅ 真 spawn·脚本缺失：返回 null 且 lastSidecarError 记 speaker/不存在 —— {"at":"2026-11-06T13:25:07.041Z","sidecar":"speaker","error":"声纹脚本不存在（/tmp/yishu-test-bqZyq3/nope.cjs）"}
- ✅ 器官·真 spawn 回归：真 .cjs 旁路跑通 → tagged=1/eventOnly=1、正文事件化、无错误留痕 —— {"tagged":1,"eventOnly":1,"err":null} | [QQ 私聊] 主人（qq:1914889390）
（现在是 2026-11-06 星期五 13:25）
（语音里是咳嗽声）

## 测试 15：有自己的生活：自由学习调度（开课判定/静默/诚实闸）/ 话题库与折入落账 / 自习会话捕获排除 / 计数跨实例持久 —— ✅ 通过

- ✅ 开课判定：全条件满足 → 开课（null）
- ✅ 开课判定：总开关关 → life-disabled
- ✅ 开课判定：每日上限 0 → life-daily-cap
- ✅ 开课判定：今日已满 → life-daily-cap
- ✅ 开课判定：昨天的计数不占今天名额
- ✅ 开课判定：间隔未到（2h < 5h）→ life-gap
- ✅ 开课判定：间隔已过（6h ≥ 5h）→ 开课
- ✅ 开课判定：安静时段（凌晨 3 点）→ life-quiet-hours
- ✅ 开课判定：宿主不可用 → life-host-unavailable
- ✅ 开课判定：判定次序（关 > 满 > 间隔 > 安静 > 宿主）
- ✅ 参数默认：lifeEnabled 开 / 每日 2 次 / 间隔 5 小时 —— {"a":true,"b":2,"c":5}
- ✅ 参数钳制：每日次数 99 → 6、-3 → 0
- ✅ 兴趣拼装：含新闻方向 + 爸爸相关（种子关系派生） —— 今天的新闻与新鲜事；和爸爸有关的事（他的作息、吃饭、健康、手头在忙的项目）；新奇有趣的话题（新展览、新店、冷知识、好玩的梗）；能逗爸爸笑的段子与趣闻；上次聊的深海鱼
- ✅ 兴趣拼装：含上次话题、去重、上限 6 —— 今天的新闻与新鲜事；和爸爸有关的事（他的作息、吃饭、健康、手头在忙的项目）；新奇有趣的话题（新展览、新店、冷知识、好玩的梗）；能逗爸爸笑的段子与趣闻；上次聊的深海鱼
- ✅ 自习指令：开头带时间头 —— （现在是 2026-11-06 星期五 10:00）
（这是你的自由学习时间，不
- ✅ 自习指令：定位为自由学习时间（不是聊天、不用回复任何人）
- ✅ 自习指令：只读铁规矩（不发帖/评论/点赞）
- ✅ 自习指令：诚实闸（学不到就直说、一条不许存、不许编新闻）
- ✅ 自习指令：成果经记忆工具落库 + 注明出处 + 挑 1–3 件
- ✅ 自习指令：话题行格式写明 + 兴趣方向在内 —— （现在是 2026-11-06 星期五 10:00）
（这是你的自由学习时间，不是聊天：没有人在等你回复，也不用回复任何
- ✅ 话题解析：多行收录 + 全角冒号 + 行首空格容忍 —— ["周末想去看海","全角冒号也行","带空格的话题"]
- ✅ 话题解析：行内提及不收、空话题不收、同文去重
- ✅ 话题解析：空回复 → 空数组
- ✅ 话题库：上限 10，满了丢最老的 —— count=10 oldest=话题3
- ✅ 话题库：同文去重（add 返回 false、不新增）
- ✅ 话题库：落盘持久（新实例读回 10 条）
- ✅ 话题库：markShared 挪去已聊（带新时刻）
- ✅ 话题库：重复 markShared 同一条 → false
- ✅ 折入判定：无待聊 → null
- ✅ 折入判定：从未折过 → 取最老一条
- ✅ 折入判定：3 小时前刚折过（同日）→ 节流 null
- ✅ 折入判定：7 小时前折过 → 可再折
- ✅ 折入判定：昨晚 23 点折过、今晨 1 点（跨天）→ 可折
- ✅ 器官·一课：status.life 计数 1 + 待聊话题 2 + lastAt 有值 —— {"enabled":true,"todayCount":1,"lastAt":"2026-11-06T10:00:00.000Z","pendingTopics":2,"pendingTopicTexts":["深海鱼的冷知识","周末想去水族馆"],"nextDueHint":"间隔未到，约 2026-11-06 15:00 后可开下一课","roster":[{"id":"web-study","name":"网页自习","state":"active","note":"只读学习：按她的兴趣自己上网看，攒话题回来聊（今日已开 1 课）","toggleable":true},{"id":"qzone","name":"说说（空间动态）","state":"dry-run","note":"试运行：只攒草稿不真发（今日 0 条）","toggleable":true},{"id":"bilibili","name":"B站学习","state":"planned","note":"待上线（参考 Aurabot 实现，后期学习器官排期）","toggleable":false},{"id":"tieba","name":"贴吧学习","state":"planned","note":"待上线（参考 Aurabot 实现，只读学习，后期学习器官排期）","toggleable":false},{"id":"douyin","name":"抖音","state":"planned","note":"待上线（参考 Aurabot 实现，后期排期）","toggleable":false}]}
- ✅ 器官·一课：注入走 life-study 会话（speaker.chat 标记） —— {"kind":"yishu-qq","speaker":{"role":"self","chat":"life-study"}}
- ✅ 器官·一课：注入正文是自习指令（含诚实闸） —— （现在是 2026-11-06 星期五 10:00）
（这是你的自由学习时间，不是聊天：没有人在等你回复，也不用回复任何人。这段时间归你自己——去看看外面的世界，学点你自己感兴趣的东西。）
你可以用宿主的网页浏览 / 搜索工具看看今天的新闻
- ✅ 器官·一课：自习会话 id 已登记 qq-state.json —— {"life-study":"sess-life"}
- ✅ 器官·一课：话题库落盘两条（顺序即回复顺序） —— [{"text":"深海鱼的冷知识","ts":"2026-11-06T13:25:07.754Z"},{"text":"周末想去水族馆","ts":"2026-11-06T13:25:07.754Z"}]
- ✅ 器官·一课：自习指令不进情节记忆（器官不代写、不入库）
- ✅ 器官·一课：recentIngested 无 life-study 条目
- ✅ 器官·一课：isInternalSession 认自习会话、不认别的会话
- ✅ 器官·节拍：紧接着第二拍被间隔压住（life-gap，计数不变） —— {"at":"2026-11-06T10:00:00.000Z","fired":0,"skipped":"life-gap"}
- ✅ 器官·节拍：+6h 第二课开成（计数 2，同文话题不重复收）
- ✅ 器官·节拍：满 2 次后 life-daily-cap —— {"at":"2026-11-06T16:00:00.000Z","fired":0,"skipped":"life-daily-cap"}
- ✅ 器官·持久：换实例后计数/话题/lastAt 都在 —— {"enabled":true,"todayCount":2,"lastAt":"2026-11-06T16:00:00.000Z","pendingTopics":2,"pendingTopicTexts":["深海鱼的冷知识","周末想去水族馆"],"nextDueHint":"今日自习次数已满（2/2），明天再开课","roster":[{"id":"web-study","name":"网页自习","state":"active","note":"只读学习：按她的兴趣自己上网看，攒话题回来聊（今日已开 2 课）","toggleable":true},{"id":"qzone","name":"说说（空间动态）","state":"dry-run","note":"试运行：只攒草稿不真发（今日 0 条）","toggleable":true},{"id":"bilibili","name":"B站学习","state":"planned","note":"待上线（参考 Aurabot 实现，后期学习器官排期）","toggleable":false},{"id":"tieba","name":"贴吧学习","state":"planned","note":"待上线（参考 Aurabot 实现，只读学习，后期学习器官排期）","toggleable":false},{"id":"douyin","name":"抖音","state":"planned","note":"待上线（参考 Aurabot 实现，后期排期）","toggleable":false}]}
- ✅ 器官·降级：宿主不可用 → life-host-unavailable、不抛、计数 0 —— {"at":"2026-11-06T10:00:00.000Z","fired":0,"skipped":"life-host-unavailable"}
- ✅ 器官·关：life-disabled 且零 followup（行为与旧版一致） —— {"at":"2026-11-06T10:00:00.000Z","fired":0,"skipped":"life-disabled"}
- ✅ 折入·主人：轮次正文带「（你最近想跟他聊聊：…）」 —— [QQ 私聊] 主人（qq:1914889390）
（现在是 2026-11-06 星期五 10:00）
（你现在的状态：有点饿了，现在精神不错）
（你现在有点饿了，现在精神不错）
在吗暗号十五
（你最近想跟他聊聊：周末想去看海边）
- ✅ 折入·主人：交付后 pending 清空、shared 落一条 —— {"pending":[],"shared":[{"text":"周末想去看海边","ts":"2026-11-06T13:25:07.803Z"}]}
- ✅ 折入·主人：紧接着的下一轮不再递话题 —— [QQ 私聊] 主人（qq:1914889390）
（现在是 2026-11-06 星期五 10:00）
（你现在的状态：有点饿了）
（你现在有点饿了）
还在吗暗号十六
- ✅ 折入·失败：轮次仍带话题行（递出尝试发生过） —— [QQ 私聊] 主人（qq:1914889390）
（现在是 2026-11-06 星期五 10:00）
（你现在的状态：有点饿了，现在精神不错）
（你现在有点饿了，现在精神不错）
在吗暗号十七
（你最近想跟他聊聊：没送出去的话题）
- ✅ 折入·失败：话题仍在 pending、shared 为空、lastFoldAt 未盖章 —— {"p":1,"s":0,"f":null}
- ✅ 折入·好友：轮次不带话题行、pending 不动 —— [QQ 私聊] 小明（qq:424242）
（现在是 2026-11-06 星期五 10:00）
（你现在的状态：有点饿了，现在精神不错）
（你现在有点饿了，现在精神不错）
你好暗号十八
- ✅ 插件·排除：自习会话的注入文本未落情节流
- ✅ 插件·对照：普通会话照常落盘（排除不是一刀切）

## 测试 16：像人包二：回复按句意分条连发（拆分纯函数 + 节奏交付）/ 上下文教短句、换行分条与适时追问 —— ✅ 通过

- ✅ 短回复不拆（≤25 字原样）
- ✅ 单句长回复（29 字、无句界可切）原样单条
- ✅ 换行优先：一行一条、内容逐字 —— ["第一句说完了哦。","第二句也说完了，继续补充一点内容让它稍微变长一些些吧。"]
- ✅ 句界拆分：多条、每条 ≤60 字、拼回逐字一致 —— [49,15]
- ✅ [表情:N] 原子性：硬切退到标记起点、标记完整、无残片、拼回一致 —— [57,37]
- ✅ URL 原子性：链接整段不拆、恰好出现在一条里 —— [24,60,10]
- ✅ 代码片段原子性：反引号内容整段保留
- ✅ 引号完整：每条内 「 与 」 配平（不在 。与 」之间切） —— ["她当时站在门口特别认真地跟我说了一大段话我到现在都记得很清楚，她说「你要是再敢迟到一次你就死定了听见没有。」","然后转身就走了，我站在原地愣了好半天才反应过来要追上去。"]
- ✅ 无句界长文硬切：60/60/30、拼回一致
- ✅ 同行尾条合并：孤儿小尾巴并回前条（单条发出） —— [62]
- ✅ 跨行尾条不合并：换行是她的分条意图（保留两条） —— ["我想起来了，那件事就是上次你说的那个事情的后续发展情况呢。","好的。"]
- ✅ 条数上限：6 行折成 4 条，溢出（第 5/6 行）带换行折进最后一条 —— [14,14,13,44]
- ✅ 停顿模型：随下一条长度增长、下限 300ms、上限 1300ms
- ✅ 停顿总延时有界：最多 3 顿 ≤ 4000ms —— 3900
- ✅ 参数默认：replyChunkingEnabled 默认开
- ✅ 真发分条：3 行拆成 3 次发送 —— sent=3
- ✅ 顺序与内容：第 1 条带 face 段（逐条转表情）、第 2/3 条纯文本逐字 —— [[{"type":"text","data":{"text":"爸爸我跟你说，今天发生了一件特别离谱的事情"}},{"type":"face","data":{"id":"14"}}],"你先别急。","我早上出门的时候发现楼下那只橘猫居然学会自己按电梯了，全楼的人都看傻了真的。"]
- ✅ 节奏：停顿次数 = 条数 - 1，每顿在 [300,1300] 内、总和 ≤4000 —— [400,1060]
- ✅ 节奏：下一条越长停顿越久（短条 400ms < 长条） —— [400,1060]
- ✅ status 暴露 human.chunking = true —— {"timeSense":true,"faces":true,"chunking":true}
- ✅ 中途失败：第 2 条抛错后停发（尝试恰好 2 次，无第 3 条） —— attempts=2
- ✅ 中途失败：无重试风暴（等待后尝试次数不变） —— attempts=2
- ✅ 试运行：长回复只落一条草稿、全文不拆、零发送零停顿 —— ["爸爸我跟你说，今天发生了一件特别离谱的事情[表情:14]\n你先别急。\n我早上出门的时候发现楼下那只橘猫居然学会自己按电梯了，全楼的人都看傻了真的。"]
- ✅ 分条关：恰好一次发送、内容与旧路径 buildOutboundMessage(全文) 深度一致、零停顿 —— [{"type":"text","data":{"text":"爸爸我跟你说，今天发生了一件特别离谱的事情"}},{"type":"face","data":{"id":"14"}},{"type":"text","data":{"text":"\n你先别急。\n我早上出门的时候发现楼下那只橘猫居然学会自己按电梯了，全
- ✅ 分条关：status human.chunking = false
- ✅ 主动分条：tick 放行且长开场白拆成 3 条发出 —— fired=1 sent=3
- ✅ 上下文·节奏：短句要求（一到三句、别写小作文） —— 
你的人格底色：开放务实，有条理、说到做到，不冷场也不抢话，温和体贴，情绪稳定。表达风格：回复长短适中；偶尔幽默一下；行动前会权衡风险。心情：当前心情明朗、精力充沛，可以更主动热情些。

你在 QQ 上的公开身份：大肥鱼。住在 QQ 里的小
- ✅ 上下文·分条：换行 = 另起一条（与发送口拆分对齐）
- ✅ 上下文·追问：在场且带她的例子（…哼，那你吃了吗 / 后来呢后来呢）
- ✅ 上下文·追问规矩：不是每次都问、防审讯、一轮最多一个、绝不连问两句
- ✅ 上下文·追问禁区：正经事不追问、已知的别装不知道
- ✅ 上下文·无矛盾：与既有块共存（时间感/约定落账/表情词表都在）
- ✅ 上下文·分条关：不提「另起一条」气泡说法，短句与追问仍在 —— 
你的人格底色：开放务实，有条理、说到做到，不冷场也不抢话，温和体贴，情绪稳定。表达风格：回复长短适中；偶尔幽默一下；行动前会权衡风险。心情：当前心情明朗、精力充沛，可以更主动热情些。

你在 QQ 上的公开身份：大肥鱼。住在 QQ 里的小

## 测试 17：发说说：空间表达器官（随机兴致节拍+新鲜素材×3/护栏只是上限与地板/试运行草稿不占名额/真发 send_qzone_msg 好友可见+记忆落账/跳过诚实闸/网关失败不风暴/内部会话排除） —— ✅ 通过

- ✅ 护栏判定：全部放行 → null（放行只是能掷骰；试运行开着也不是拦下理由）
- ✅ 护栏判定：总开关关 → qzone-disabled
- ✅ 护栏判定：今日已满（默认上限 1）→ qzone-daily-cap
- ✅ 护栏判定：昨天的计数不占今天名额（跨天按 0 算）
- ✅ 护栏判定：2h 前刚发过（间隔地板 12h）→ qzone-interval
- ✅ 护栏判定：2h 前刚产出过草稿（lastAttemptAt 盖章）→ 同样 qzone-interval
- ✅ 护栏判定：13h 前发过 → 地板已过、放行
- ✅ 护栏判定：安静时段（凌晨 3 点）→ qzone-quiet-hours（绝对，连骰都不掷）
- ✅ 护栏判定：宿主不可用 → qzone-host-unavailable
- ✅ 护栏判定：判定次序（关 > 满 > 间隔 > 安静 > 宿主）
- ✅ 参数默认：qzoneEnabled 开 / qzoneDryRun 开（先攒草稿复核）
- ✅ 参数默认：兴致概率 0.06（小数不被整数钳制吃掉） —— 0.06
- ✅ 参数钳制：概率 7 → 1、-1 → 0、0.075 原样保留
- ✅ 参数钳制：每日上限 99 → 5（硬顶）、间隔 -1 → 0
- ✅ 有效概率：无素材 = 基础 0.06；有素材 ×3 ≈ 0.18
- ✅ 有效概率：0.5 ×3 钳到 1；基础 0 时加权仍是 0
- ✅ 新鲜素材：今天上过自习 → true；昨天的不算
- ✅ 新鲜素材：攒着待聊话题 → true；两样都没有 → false
- ✅ 参数定义：说说五项不再挂「待器官上线」（器官已上线、默认试运行）
- ✅ 参数定义：换头像仍挂 pending（动作确未上线，没被误摘）
- ✅ 写作指令：开头带时间头 + 定位为空间说说时间 —— （现在是 2026-11-06 星期五 10:00）
（这是你的空间说说时间，不是聊天：没有人在等你回复。想一想你今天这
- ✅ 写作指令：素材在内（今日话题 + 心情行）
- ✅ 写作指令：隐私铁规矩（姓名/QQ 号/行程/健康/原话全禁、不确定就当私事）
- ✅ 写作指令：诚实闸（没东西就只回「跳过」、硬凑才丢人）
- ✅ 写作指令：形态规矩（80 字以内、不堆标签、不 @、只输出正文）
- ✅ 成品解析：「跳过」→ null（诚实闸）
- ✅ 成品解析：「跳过。」带尾标点 → null
- ✅ 成品解析：首行跳过、后面还有话 → 仍算跳过（null）
- ✅ 成品解析：空回复/纯空白 → null
- ✅ 成品解析：正常正文原样通过（去首尾空白）
- ✅ 成品解析：正文里出现「跳过」二字不误伤
- ✅ 成品解析：超长正文硬顶截断（1000 字）
- ✅ 器官·没掷中：三拍零注入、零调用、记 qzone-no-roll —— {"at":"2026-11-06T10:00:00.000Z","fired":0,"skipped":"qzone-no-roll"}
- ✅ 器官·没掷中：不盖产出章（lastAttemptAt 仍空）、计数 0
- ✅ 器官·没掷中：status 暴露概率与加权态（0.06 / 未加权） —— {"chance":0.06,"boosted":false}
- ✅ 器官·加权对照：无素材时 0.10 > 0.06 → qzone-no-roll、不开写
- ✅ 器官·加权：有待聊话题 → boosted、有效概率 ≈0.18、0.10 掷中开写出草稿 —— {"chance":0.18,"boosted":true,"draft":"刚学完深海鱼，忍不住想说一句。"}
- ✅ 器官·护栏优先：满额 → qzone-daily-cap 且 rng 零调用（连骰都不掷） —— rngCalls=0
- ✅ 器官·试运行：零网关调用（send_qzone_msg 没被碰） —— []
- ✅ 器官·试运行：status.qzone 草稿可见 + 计数 0 + dryRun 开 —— {"enabled":true,"dryRun":true,"chance":0.06,"boosted":false,"todayCount":0,"lastAt":null,"lastTid":null,"lastDraft":"今天的风很舒服，想出门走走。","lastDraftAt":"2026-11-06T10:00:00.000Z","lastError":null,"lastTick":{"at":"2026-11-06T10:00:00.000Z","fired":0,"skipped":"qzone-dry-run"},"postsToday":0,"perDay":1,"minIntervalHours":12}
- ✅ 器官·试运行：草稿落 state（count 仍 0、lastTid 仍空、产出盖章） —— {"day":"2026-11-06","count":0,"lastAt":null,"lastTid":null,"lastAttemptAt":"2026-11-06T10:00:00.000Z","lastDraft":{"text":"今天的风很舒服，想出门走走。","at":"2026-11-06T10:00:00.000Z"},"lastError":null,"lastTick":{"at":"2026-11-06T10:00:00.000Z","fired":0,"skipped":"qzone-dry-run"}}
- ✅ 器官·试运行：写作走 qzone-post 内部会话 + 指令含两道闸 —— {"kind":"yishu-qq","speaker":{"role":"self","chat":"qzone-post"}}
- ✅ 器官·试运行：qzone-post 会话 id 已登记 + isInternalSession 认它、不认别的
- ✅ 器官·试运行：草稿不进情节记忆（没发布就没这回事）
- ✅ 器官·试运行节拍：刚产出过草稿，下一拍被间隔地板拦住（qzone-interval，不重写）
- ✅ 器官·真发：恰好一次 send_qzone_msg —— ["send_qzone_msg"]
- ✅ 器官·真发：参数精确 {content, ugc_right:4}（好友可见、无多余字段） —— {"content":"给阳台的花浇了水，它们今天也很努力。","ugc_right":4}
- ✅ 器官·真发：status 落账（todayCount 1 / lastTid / lastAt / lastError 空） —— {"enabled":true,"dryRun":false,"chance":0.06,"boosted":false,"todayCount":1,"lastAt":"2026-11-06T10:00:00.000Z","lastTid":"tid-abc-123","lastError":null,"lastTick":{"at":"2026-11-06T10:00:00.000Z","fired":1,"skipped":""},"postsToday":1,"perDay":1,"minIntervalHours":12}
- ✅ 器官·真发：她的空间动态进了她自己的情节记忆（演员是她本人）
- ✅ 器官·真发节拍：满每日上限后 qzone-daily-cap、不再调网关
- ✅ 器官·真发持久：换实例后计数/tid 都在 —— {"enabled":true,"dryRun":false,"chance":0.06,"boosted":false,"todayCount":1,"lastAt":"2026-11-06T10:00:00.000Z","lastTid":"tid-abc-123","lastError":null,"lastTick":{"at":"2026-11-06T10:00:00.000Z","fired":0,"skipped":"qzone-daily-cap"},"postsToday":1,"perDay":1,"minIntervalHours":12}
- ✅ 器官·诚实闸：跳过 → 零调用、零计数、记 qzone-skip 且不盖产出章 —— {"at":"2026-11-06T10:00:00.000Z","fired":0,"skipped":"qzone-skip"}
- ✅ 器官·诚实闸：跳过不靠锁死——下一拍掷中仍会开写、她仍可跳过（followups 2、仍零发）
- ✅ 器官·网关失败：不抛、记 lastError、计数 0、只调了一次 —— {"day":"2026-11-06","count":0,"lastAt":null,"lastTid":null,"lastAttemptAt":null,"lastDraft":null,"lastError":"send_qzone_msg 失败：qzone boom","lastTick":{"at":"2026-11-06T10:00:00.000Z","fired":0,"skipped":"qzone-gateway-error"}}
- ✅ 器官·网关失败：下一拍掷中才重试（本拍恰好再调一次，不是风暴）
- ✅ 器官·网关恢复：照常发出、lastError 清空、tid 落账 —— {"enabled":true,"dryRun":false,"chance":0.06,"boosted":false,"todayCount":1,"lastAt":"2026-11-06T10:00:00.000Z","lastTid":"tid-abc-123","lastError":null,"lastTick":{"at":"2026-11-06T10:00:00.000Z","fired":1,"skipped":""},"postsToday":1,"perDay":1,"minIntervalHours":12}
- ✅ 器官·安静时段：凌晨 3 点 qzone-quiet-hours、零注入、骰子没掷 —— rngCalls=0
- ✅ 器官·总开关关：qzone-disabled、零注入
- ✅ 器官·降级：宿主不可用 → qzone-host-unavailable、不抛、计数 0
- ✅ 器官·跨天：昨天满额不挡今天（发出、今日计数 1、day 已滚到今天） —— {"day":"2026-11-06","count":1,"lastAt":"2026-11-06T10:00:00.000Z","lastTid":"tid-abc-123","lastAttemptAt":"2026-11-06T10:00:00.000Z","lastDraft":null,"lastError":null,"lastTick":{"at":"2026-11-06T10:00:00.000Z","fired":1,"skipped":""}}
- ✅ 插件·排除：qzone-post 会话的注入文本未落情节流
- ✅ 插件·对照：普通会话照常落盘（排除不是一刀切）

## 测试 18：斗图：收藏表情包按图意确定性打标（零模型调用）+ 她附 ⟦发表情：情绪⟧ 标记回发（剥离不外泄/正文分条后跟发/一轮一张/最久没发过的优先/会话冷却/没对上就不发/主动不带图） —— ✅ 通过

- ✅ 打标：哈哈大笑 → 开心 —— ["开心"]
- ✅ 打标：摊手无语 → 无语
- ✅ 打标：委屈得哭了 → 委屈
- ✅ 打标：发火怒目 → 生气
- ✅ 打标：裸「气」不误伤（天气/人气/语气都不算生气） —— []
- ✅ 打标：挑眉 → 得意；震惊 → 惊讶；冒汗 → 尴尬
- ✅ 打标：哈欠想睡 → 困；比心 → 爱心；呵呵阴阳 → 嘲讽；点头 → 赞同；问号 → 疑问
- ✅ 打标：「可爱」不算爱心（一只可爱的小猫 → 无标签） —— []
- ✅ 打标：多标签并存且按分类次序（笑哭了 → 开心+委屈） —— ["开心","委屈"]
- ✅ 打标：空图意/无关键词 → 无标签（发不出去，诚实边界）
- ✅ 情绪归一：原样命中 / 含关键词归一 / 认不出 → null
- ✅ 意图解析：末尾标记剥离干净、情绪取出
- ✅ 意图解析：无标记原样、情绪空
- ✅ 意图解析：尾标点容错（⟦发表情：嘲讽。⟧ → 嘲讽）
- ✅ 意图解析：句中标记也剥（不外泄）、情绪照取
- ✅ 意图解析：残缺标记从标记处截断、不取情绪 —— {"text":"想说点什么","emotion":null}
- ✅ 意图解析：两个标记取第一个、两个都剥
- ✅ 挑图：同情绪从没发过的优先（同档按 sha 定序）
- ✅ 挑图：发过的让位给没发过的（最久没发轮换）
- ✅ 挑图：没对上的情绪 → null（绝不拿别的情绪顶替）
- ✅ file URL：POSIX 与 Windows 路径都成 file:///
- ✅ 标签库：收藏 5 张、打标 3 张（两张开心 + 一张无语）、已发 0 —— {"count":5,"collected":5,"tagged":3,"sent":0,"sendEnabled":true,"cooldownMinutes":10}
- ✅ 标签库：tags.json 落盘且内容对（开心/无语对号、无图意的空标签） —— {"tags":["开心"],"caption":"一只猫在哈哈大笑，特别开心","ext":"png"}
- ✅ 标签库：新收藏进来后懒刷新（collected 5 → 6、无签名变化不重建的反面） —— {"count":6,"collected":6,"tagged":3,"sent":0,"sendEnabled":true,"cooldownMinutes":10}
- ✅ 跟发顺序：正文 2 条在前、图是第 3 条且只发一张 —— sent=3 imgs=1
- ✅ 跟发内容：image 段、file:// 指向收藏原图（两张开心从没发过 → sha 定序选 H1） —— {"type":"image","data":{"file":"file:///tmp/yishu-test-E85nlg/stickers/files/a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1.png"}}
- ✅ 跟发节奏：补图前有一次小停顿（STICKER_SEND_PAUSE_MS） —— [1060,400]
- ✅ 跟发落账：status sent=1、state 里 sent/lastByChat/lastSentAt 都盖章 —— {"sent":1,"lastByChat":{"private:1914889390":"2026-11-06T10:00:00.000Z"},"lastSentAt":{"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1":"2026-11-06T10:00:00.000Z"}}
- ✅ 上下文·斗图引导在场（十二情绪 + 一轮最多一张 + 不许预告） —— 
你的人格底色：开放务实，有条理、说到做到，不冷场也不抢话，温和体贴，情绪稳定。表达风格：回复长短适中；偶尔幽默一下；行动前会权衡风险。心情：当前心情明朗、精力
- ✅ 轮换：三轮依次 H1 → H2 → H1（最久没发过的优先，不总发同一张） —— ["a1a1a1a1.png","b2b2b2b2.png","a1a1a1a1.png"]
- ✅ 落账持久：换实例后 sent 仍是 3 —— {"count":5,"collected":5,"tagged":3,"sent":3,"sendEnabled":true,"cooldownMinutes":0}
- ✅ 没对上：正文照发、零图片调用、sent 仍 0（绝不拿别的情绪顶替） —— ["send_private_msg"]
- ✅ 冷却：5 分钟内的第二张被拦（图片仍只有 1 张） —— imgs=1
- ✅ 冷却：满 11 分钟后放行（图片 2 张、换的是 H2） —— imgs=2
- ✅ 只剩标记：恰好一次发送且是 GIF 原图（无空文本消息） —— ["send_private_msg"]
- ✅ 群聊跟发：正文 + 图都发到群（send_group_msg ×2、图在后） —— ["string","object"]
- ✅ 试运行：零真实发送、sent 仍 0
- ✅ 试运行：命中草稿带可见注记（真发时会发「开心」+ 文件名）、标记原文不留在草稿里 —— ["哼\n（斗图：她想发「生气」表情包，收藏里暂时没有对得上的，真发时不会发）","嘿嘿\n（斗图：真发时会紧跟着发一张「开心」表情包：a1a1a1a1a1a1….png）"]
- ✅ 试运行：没对上的草稿如实注记（没有对得上的） —— ["哼\n（斗图：她想发「生气」表情包，收藏里暂时没有对得上的，真发时不会发）","嘿嘿\n（斗图：真发时会紧跟着发一张「开心」表情包：a1a1a1a1a1a1….png）"]
- ✅ 开关关：只有正文一次发送（标记已剥、无图） —— ["普通回复一句话。"]
- ✅ 开关关：上下文不教斗图标记 —— 
你的人格底色：开放务实，有条理、说到做到，不冷场也不抢话，温和体贴，情绪稳定。表达风格：回复长短适中；偶尔幽默一下；行动前会权衡风险。心情：当前心情明朗、精力
- ✅ 开关关：参数默认对照（stickerSendEnabled 默认开、冷却默认 10）
- ✅ 主动不带图：主动消息照发（标记已剥、纯文本）、零图片调用 —— ["爸爸，我今天学到了新东西想跟你说说哦。"]

## 测试 19：弹性作息：睡点每日浮动（确定性 ±20 分）/ 早起事件标记解析与护栏 / 唤醒窗豁免（主动+自习）/ 约定穿透不受浮动影响 / status 生活数据与名册 / 面板「她的生活」区块 —— ✅ 通过

- ✅ 早起解析：合法行（全角冒号）→ 1 条，标签与时刻对 —— [{"at":"2026-11-07T05:15:00.000Z","label":"金星伴月","createdAt":"2026-11-06T13:00:00.000Z","knockedAt":null}]
- ✅ 早起解析：半角冒号 + 无标签 → 默认标签「早起事件」
- ✅ 早起解析：已过时刻 → 丢弃
- ✅ 早起解析：文字时间（非数字格式）→ 丢弃
- ✅ 早起解析：溢出假日期（13 月 / 25:99）→ 回验丢弃
- ✅ 早起解析：太远（+8 天）丢弃、+6 天收
- ✅ 早起解析：深夜窗 03:00 / 02:30 → 拒（01:00–04:00 不许）
- ✅ 早起解析：晨间下沿 04:05 拒（窗沿探进 03:50）、04:30 收
- ✅ 早起解析：晨间上沿 09:30 拒（窗尾 10:15 出界）
- ✅ 早起解析：熬夜延长 23:40 收、00:10 收、00:30 拒（窗尾 01:15 出界）
- ✅ 早起解析：行内提及不收（只认整行标记）
- ✅ 早起解析：同一回复同行写两遍 → 只收 1 条
- ✅ 早起解析：本周名额已满（近 7 天已有 2 条）→ 新登记被拒
- ✅ 早起解析：名额按滚动 7 天数（8 天前的登记不占额）→ 可登记
- ✅ 早起解析：与已有同刻同标签重复 → 丢弃
- ✅ 浮动：同日期同值（确定性）
- ✅ 浮动：90 天样本全在 ±20 内且非常量（不像闹钟） —— distinct=40
- ✅ 今晚窗：起止同漂（整窗平移），起 23:00+漂、止次日 08:00+漂 —— {"s":"2026-11-06 22:54","e":"2026-11-07 07:54","d":-6}
- ✅ 窗边界：inQuietHours 在弹性边缘 ±1 分钟翻转（起沿外不睡、起沿睡、止沿前睡、止沿醒）
- ✅ 窗：开关关 / 起止相同 → 无窗（null）、不算睡
- ✅ 唤醒窗：[at−15m, at+45m) 边界（05:00 入、04:59 出、05:59 入、06:00 出）
- ✅ 过期清理：窗尾过后事件被清、窗内保留
- ✅ 自习判定：05:05 无早起事件 → life-quiet-hours
- ✅ 自习判定：05:05 唤醒窗内 → 可开课（null）
- ✅ 自习判定：03:00 有事件但不在其窗口 → 仍 life-quiet-hours
- ✅ 自习指令：含早起登记教学（格式示例 + 一周至多 2 次 + 时段规矩）
- ✅ 下课说明：关闭时说明已关
- ✅ 下课说明：睡觉时段给出今晚实际窗口
- ✅ 名册：网页自习 active、说说 dry-run（带草稿预览）
- ✅ 名册：B站/贴吧/抖音 均为 planned + 不可开关 + 注明参考 Aurabot —— ["web-study:active","qzone:dry-run","bilibili:planned","tieba:planned","douyin:planned"]
- ✅ 器官·登记：status.sleep 形状（基础窗 23:00–08:00、今晚实际窗在位、浮动在界内） —— {"enabled":true,"baseWindow":{"start":"23:00","end":"08:00"},"tonightEffective":{"start":"2026-11-06 22:27","end":"2026-11-07 05:02"},"driftMin":-3,"inQuietNow":false,"shifts":{"startMin":-33,"endMin":-178,"factors":[{"key":"wake-event","label":"她定的早起事件","startMin":0,"endMin":-175,"note":"明早 05:15 她给自己定了早起事件「金星伴月」，05:05 起"},{"key":"makeup","label":"补觉","startMin":-30,"endMin":0,"note":"早起提前，提前入睡补回一点时长"},{"key":"noise","label":"生活噪声","startMin":-3,"endMin":-3,"note":"每天都有一点点不一样"}]},"deferMin":0,"wakeActive":null,"wakeEvents":[{"at":"2026-11-07T05:15:00.000Z","label":"金星伴月","knocked":false}]}
- ✅ 器官·登记：早起事件进 status.sleep.wakeEvents + 落盘 qq-state.json —— [{"at":"2026-11-07T05:15:00.000Z","label":"金星伴月","knocked":false}]
- ✅ 器官·登记：status.life 带待聊话题文本 + 下课说明 + 名册 5 条 —— ["web-study","qzone","bilibili","tieba","douyin"]
- ✅ 器官·窗外：04:30（唤醒窗未开）主动仍被安静时段压住 —— skipped=quiet-hours
- ✅ 器官·窗内：05:05 她自己醒来敲主人（fired=1、真发 1 条） —— fired=1
- ✅ 器官·窗内：注入缘由是她自定的早起事件（带标签） —— （现在是 2026-11-07 星期六 05:05）
（你现在的状态：饿坏了，休息日，赖了个懒觉刚起）
（你现在饿坏了，休息日，赖了个懒觉刚起）
（这条是你主动发起的对话，对方没有先说话）缘由：自定早起事件——你自己定的早起事件到了：金星伴月
请以大肥鱼的身份，自然地给对方发一条
- ✅ 器官·窗内：敲过落账 knockedAt + 不计无回应唠叨账 —— [{"at":"2026-11-07T05:15:00.000Z","label":"金星伴月","createdAt":"2026-11-06T13:00:00.000Z","knockedAt":"2026-11-07T05:05:00.000Z"}]
- ✅ 器官·窗内：同窗第二拍不重敲（fired=0、仍只发过 1 条） —— fired=0
- ✅ 器官·自习：03:00 深夜（事件窗未开）→ life-quiet-hours，不开课 —— {"at":"2026-11-07T03:00:00.000Z","fired":0,"skipped":"life-quiet-hours"}
- ✅ 器官·自习：05:20 唤醒窗内 → 开课成功（新一天计数 1） —— {"at":"2026-11-07T05:20:00.000Z","fired":1,"skipped":""}
- ✅ 器官·约定：全天窗下正午仍在（弹性）安静时段内
- ✅ 器官·约定：安静时段内约定照常真发（浮动不削弱穿透） —— fired=1
- ✅ 面板页：含「她的生活」区块与作息/自习控件接线 —— code=200
- ✅ 面板 API：/api/qq 带出 sleep.tonightEffective 与 life.roster/pendingTopicTexts —— {"ready":true,"enabled":true,"connected":true,"hostAvailable":true,"bot":{"uin":"909600557","nickname":""},"ownerUin":"1

## 测试 20：加权作息：静态加权偏移（约定→补时长→兴趣/疲劳→噪声，落盘不抖）/ 情感临场顺延（睡前聊得开心晚睡 ≤30 分）/ prospectiveCache 喂约定 / status 与面板「今晚为什么这个点」 —— ✅ 通过

- ✅ 加权关：整窗按原漂移平移 + 无因子（group 19 旧行为逐字等价，连约定也不理） —— {"startMin":13,"endMin":13,"factors":[]}
- ✅ 参数：sleepWeightsEnabled 默认开、手改关可关
- ✅ 无事之夜 + 零漂移 → 零偏移零因子 —— {"startMin":0,"endMin":0,"factors":[]}
- ✅ 噪声：漂移 18 折半为 9（起止同挪、只记一条噪声因子） —— {"startMin":9,"endMin":9,"factors":[{"key":"noise","label":"生活噪声","startMin":9,"endMin":9,"note":"每天都有一点点不一样"}]}
- ✅ 噪声：漂移 −20 → −10（钳在 ±10）
- ✅ 金星场景：endMin = −160（醒点 05:20）、startMin = −30（入睡 22:30）、时长 6h50 ≥ 保底 —— {"startMin":-30,"endMin":-160,"factors":[{"key":"appointment","label":"约定","startMin":0,"endMin":-160,"note":"明早 05:30 有约定「叫醒看金星伴月」，05:20 起"},{"key":"makeup","label":"补觉","startMin":-30,"endMin":0,"note":"早起提前，提前入睡补回一点时长"}]}
- ✅ 金星场景：factors 第一条是约定（endMin −160）、第二条是补觉（startMin −30） —— ["appointment","makeup"]
- ✅ 去重：早起 05:15 + 约定 05:30 → 只算一次（按 05:15 扣、endMin −175）、标签用约定的 —— [{"key":"appointment","label":"约定","startMin":0,"endMin":-175,"note":"明早 05:15 有约定「叫醒看金星伴月」，05:05 起"},{"key":"makeup","label":"补觉","startMin":-30,"endMin":0,"note":"早起提前，提前入睡补回一点时长"}]
- ✅ 只有早起事件：因子 key = wake-event、endMin −175 —— [{"key":"wake-event","label":"她定的早起事件","startMin":0,"endMin":-175,"note":"明早 05:15 她给自己定了早起事件「金星伴月」，05:05 起"},{"key":"makeup","label":"补觉","startMin":-30,"endMin":0,"note":"早起提前，提前入睡补回一点时长"}]
- ✅ 两件相距远的约定：只按最早一件推醒点（其余不叠加扣） —— {"startMin":-30,"endMin":-160,"factors":[{"key":"appointment","label":"约定","startMin":0,"endMin":-160,"note":"明早 05:30 有约定「甲」，05:20 起"},{"key":"makeup","label":"补觉","startMin":-30,"endMin":0,"note":"早起提前，提前入睡补回一点时长"}]}
- ✅ 约定晚于基础醒点（08:30，目标 08:20 仍晚于 08:00）→ 零贡献不记因子
- ✅ 约定出界：02:30（<03:00）与 09:30（>醒点+60）都被筛掉
- ✅ 总钳：约定 03:05 → endMin 钳到 −240（醒点 04:00）、补时长+保底拉锯后 startMin 钳到 −75 —— {"startMin":-75,"endMin":-240,"factors":[{"key":"appointment","label":"约定","startMin":0,"endMin":-240,"note":"明早 03:05 有约定「寅时有约」，02:55 起"},{"key":"makeup","label":"补觉","startMin":-75,"endMin":0,"note":"早起提前，提前入睡补时长（保底睡满 6.5 小时）"}]}
- ✅ 保底拉锯：基础窗仅 7h、约定 05:00 → 补时长 −30 再拉 10，睡满恰好 390 分钟 —— {"startMin":-40,"endMin":-70,"factors":[{"key":"appointment","label":"约定","startMin":0,"endMin":-70,"note":"明早 05:00 有约定「五点有约」，04:50 起"},{"key":"makeup","label":"补觉","startMin":-40,"endMin":0,"note":"早起提前，提前入睡补时长（保底睡满 6.5 小时）"}]}
- ✅ 兴趣：待聊话题 ≥3 → 入睡 +10（一条 interest 因子） —— [{"key":"interest","label":"兴趣","startMin":10,"endMin":0,"note":"惦记着攒下的话题，想多聊一会儿再睡"}]
- ✅ 兴趣：话题只有 2 条 → 不推
- ✅ 疲劳：今日自习学满（2/2）→ 入睡 −10 —— [{"key":"fatigue","label":"疲劳","startMin":-10,"endMin":0,"note":"今天自习学满了，累了，早点睡"}]
- ✅ 疲劳：每日上限为 0（不学）→ 不推；没学满 → 不推
- ✅ 兴趣与疲劳可叠加：+10 与 −10 并存、净入睡偏移 0 —— [{"key":"interest","label":"兴趣","startMin":10,"endMin":0,"note":"惦记着攒下的话题，想多聊一会儿再睡"},{"key":"fatigue","label":"疲劳","startMin":-10,"endMin":0,"note":"今天自习学满了，累了，早点睡"}]
- ✅ 因子账：六个场景 totals 恒等于因子逐项之和且在总钳 [−75,40] / [−240,30] 内 —— [[-30,-160],[-30,-175],[-75,-240],[-40,-70],[0,0],[-28,-98]]
- ✅ 提取：次日清晨的约定进列表（atMin 330、前缀剥掉）、别的日子/坏时间被忽略 —— [{"atMin":330,"label":"叫醒看金星伴月"}]
- ✅ 提取：次日清晨的早起事件进列表（atMin 315） —— [{"atMin":315,"label":"金星伴月"}]
- ✅ 顺延：入睡前窗口内 + 5 分钟前刚聊过 → +15
- ✅ 顺延：连续第二拍 → 30；第三拍封顶仍 30
- ✅ 顺延：最近一轮是 20 分钟前（不算正聊着）→ 不延
- ✅ 顺延：没有任何会话记录 → 不延
- ✅ 顺延：已过入睡点 +45 分钟 → 不再延（保住已有 15，不新增）
- ✅ 顺延：入睡点前 31 分钟（窗口外）→ 不延
- ✅ 顺延：跨窗口起始日 → 换新账清零 —— {"dayKey":"2026-11-06","minutes":0}
- ✅ 顺延：加权关 → 恒 0（哪怕正热聊）
- ✅ 合成：金星 shifts → 今晚 22:30 睡、明早 05:20 起（start/endShiftMin 如实带出） —— {"s":"2026-11-06 22:30","e":"2026-11-07 05:20"}
- ✅ 合成边界：22:29 未睡 / 22:30 睡 / 05:19 睡 / 05:20 醒
- ✅ 合成：defer +30 只推入睡点（23:00 睡、醒点仍 05:20、deferMin 如实带出） —— {"s":"2026-11-06 23:00","e":"2026-11-07 05:20"}
- ✅ 合成降级：shiftsFor 抛错 → 静默回退纯漂移窗（不许把作息算崩） —— {"d":-6}
- ✅ 自习判定吃同一口径：23:15 无 defer 时在睡（life-quiet-hours）、defer 30 后她还醒着可开课
- ✅ 器官·约定：status.sleep.shifts 第一条是约定、endMin = −160 + 噪声、startMin = −30 + 噪声 —— {"startMin":-33,"endMin":-163,"factors":[{"key":"appointment","label":"约定","startMin":0,"endMin":-160,"note":"明早 05:30 有约定「叫醒看金星伴月」，05:20 起"},{"key":"makeup","label":"补觉","startMin":-30,"endMin":0,"note":"早起提前，提前入睡补回一点时长"},{"key":"noise","label":"生活噪声","startMin":-3,"endMin":-3,"note":"每天都有一点点不一样"}]}
- ✅ 器官·约定：今晚实际醒点被推到 05:20+噪声（次日 05:17） —— {"start":"2026-11-06 22:27","end":"2026-11-07 05:17"}
- ✅ 器官·约定：prospectiveCache（1 条）与 sleepShifts（带指纹）都落盘 —— ["2026-11-05","2026-11-06","2026-11-07"]
- ✅ 器官·约定：指纹未变不重算（一夜不抖）——二刷 status 后 computedAt 不变 —— 2026-11-06T13:00:00.000Z → 2026-11-06T13:00:00.000Z
- ✅ 器官·关加权：shifts 变 null、今晚窗退回纯漂移（起点 = 23:00 + 当日漂移） —— {"start":"2026-11-06 22:54","end":"2026-11-07 07:54"}
- ✅ 器官·顺延：第一拍她主动开口（未到睡点）、此时尚无顺延（维护时还没人聊过） —— fired=1
- ✅ 器官·顺延：聊起来后第二拍 → deferMin 15 —— 15
- ✅ 器官·顺延：第三拍 → deferMin 30（封顶）
- ✅ 器官·顺延：第四拍不再加（仍 30）
- ✅ 器官·顺延：23:05（已过原入睡点 22:57、未到顺延点 23:27）→ 她还醒着
- ✅ 器官·顺延：23:30（过了顺延点）→ 她睡了
- ✅ 器官·顺延：sleepDefer 落盘（起始日 + 30 分钟） —— {"dayKey":"2026-11-06","minutes":30}
- ✅ 器官·顺延：次日中午一拍 → 今晚新账 deferMin 归 0 —— 0
- ✅ 面板页：作息卡含「今晚为什么这个点」因子清单 + 加权作息开关接线 —— code=200
- ✅ 面板 API：/api/qq 的 sleep 带出 shifts 与 deferMin 字段 —— {"ready":true,"enabled":true,"connected":true,"hostAvailable":true,"bot":{"uin":"909600557","nickname":""},"ownerUin":"1

## 测试 21：内在生活引擎：需求向量按真实时间推进（睡眠结算/短觉惩罚/午后低谷/餐前加速）/ 事件打点与心情日封顶 / 需求驱动活动（吃饭记账/无聊多学/想聊开口/累了休息，护栏不绕）/ 社会时钟 2026 节假日表 / 状态白话进每轮语境 / 面板状态卡 —— ✅ 通过

- ✅ 日型：2026-01-01 元旦 → holiday（名 元旦）
- ✅ 日型：2026-02-17 春节期间 → holiday（名 春节）
- ✅ 日型：2026-10-03 国庆 → holiday；2026-10-08（周四）假期外 → workday
- ✅ 日型：调休周六 2026-10-10 → makeup-workday（她认调休）；调休周日 2026-01-04 / 2026-09-20 同
- ✅ 日型：普通周六 2026-11-07 → weekend；周五 2026-11-06 → workday
- ✅ 日型：表外年份回退星期规则（2027-01-02 周六 → weekend）
- ✅ 推进·整夜：睡满 9 小时 → 精力 99（醒后 15 分钟 −1）、困意 ≈1.4（睡光后晨间 +5.5/h 回涨一点） —— {"energy":99,"sleepiness":1.375,"hunger":88.25,"boredom":38.75,"social":36.25,"mood":0,"updatedAt":"2026-11-07T08:15:00.000Z"}
- ✅ 推进·整夜：无聊/社交睡眠中冻结（只涨醒着的那 1.25 小时） —— boredom=38.75, social=36.25
- ✅ 推进·整夜：饥饿整夜也在涨（睡前 59 + 睡中 27 + 晨 2.25 ≈ 88.25）、心情归 0、updatedAt 到位 —— hunger=88.25
- ✅ 推进·短觉：350 分钟夜 → 醒来精力被钳（≈94.9，不是睡满的 100）、困意留底（≈5.3，不是 0） —— energy=94.92307692307692, sleepiness=5.314102564102564
- ✅ 推进·短觉边界：410 分钟（6h50，今晚线上的约定夜）→ 不触发惩罚（精力 ≥98） —— energy=98
- ✅ 推进·午后低谷：12→16 点精力 −22（13–15 点 −7/h） —— energy=58
- ✅ 推进·餐前加速：10–11 点（午餐前一小时）饥饿 +14；9–10 点只 +9 —— 34 / 29
- ✅ 推进·休息日：无聊涨速 ×1.2（2 小时 +16.8） —— boredom=26.800000000000008
- ✅ 推进·钳制：饥饿封顶 100、心情只朝 0 缓归（−49 → −45，不翻正） —— {"energy":42,"sleepiness":61,"hunger":100,"boredom":64,"social":60,"mood":-45,"updatedAt":"2026-11-06T12:00:00.000Z"}
- ✅ 事件·聊天：社交 −25、无聊 −8、精力 −1、跟主人聊顺利心情 +2 —— {"energy":49,"sleepiness":50,"hunger":50,"boredom":32,"social":35,"mood":2,"updatedAt":""}
- ✅ 事件·心情日封顶机制：剩余额度 1 时只 +1（日 +10 的执行点）
- ✅ 事件·非主人聊天：不记心情增益
- ✅ 事件·自习（攒下话题）：精力 −6、无聊 −45、心情 +4 —— {"energy":54,"sleepiness":50,"hunger":50,"boredom":45,"social":50,"mood":4,"updatedAt":""}
- ✅ 事件·自习（没攒下话题）：无聊只 −35、心情不动
- ✅ 事件·吃饭：饥饿落到 8（不是 0）、精力 +6、心情 +3
- ✅ 事件·约定登记 / 说说真发：心情各 +3
- ✅ 事件·反复打点不越界（心情钳 50、社交钳 0） —— {"energy":49,"sleepiness":50,"hunger":50,"boredom":42,"social":0,"mood":50,"updatedAt":""}
- ✅ 选择·安静时段恒 null（需求再响也不动）
- ✅ 选择·无聊 85（工作日）→ study（紧迫度 15）
- ✅ 选择·休息日学习阈值 +10：无聊 75 周末 → null；85 → study（紧迫度 5）
- ✅ 选择·同分身体/社交优先：社交 90 与无聊 85（同为 15）→ social
- ✅ 选择·饭点吃饭：12:00 饥饿 100 → meal/午餐（紧迫度 25 胜过无聊 71 的 1）
- ✅ 选择·餐窗拉宽 ±30 分：10:45 已是午餐窗（饥饿 80 → meal）；10:15 还不是（→ null）
- ✅ 选择·这餐吃过了不再吃：mealsToday 含午餐 → 12:30 饥饿 90 也不选 meal
- ✅ 选择·累了休息：15:00 精力 10 → rest；09:00 精力 10（上午）→ null
- ✅ 选择·夜宵：22:30 饥饿 90 + 熬夜中（lateUp）→ meal/夜宵；不熬夜 → 无夜宵
- ✅ 选择·全员平稳 → null
- ✅ 餐食词库：同天同餐恒同一种（确定性）、次日大概率不同、四餐表 ≥12 种 —— 黄焖鸡米饭
- ✅ 餐食记账文案：吃了<具体食物> —— 吃了鸡蛋灌饼
- ✅ 白话·最突出两项：困 + 饿都报（不报第三项） —— 困得眼睛都睁不开了，饿坏了
- ✅ 白话·平稳 → 空行（整行省略）
- ✅ 白话·心情低落单独成行
- ✅ 白话·休息日刚醒：「赖了个懒觉刚起」在最前 —— 休息日，赖了个懒觉刚起，现在精神不错
- ✅ 参数：needsEnabled 默认开、手改关可关
- ✅ 器官·吃饭：status.needs 今日三餐有午餐（具体食物）、dayType = weekend —— [{"at":"2026-11-07T14:00:00.000Z","slot":"午餐","note":"吃了黄焖鸡米饭"}]
- ✅ 器官·吃饭：吃完饥饿落到 8、没给任何人发消息（transport 零发送） —— hunger=8
- ✅ 器官·吃饭：drive lastTick 记 fired=1 —— {"at":"2026-11-07T14:00:00.000Z","fired":1,"skipped":""}
- ✅ 器官·多学：需求驱动开课成功（life 今日 1 课、drive 计数 1） —— life=1, drive=1
- ✅ 器官·多学：学完状态账动了（无聊大落 −45、精力 −6 上下、攒下话题心情 +4） —— {"b":51,"e":73,"m":4}
- ✅ 器官·多学：话题照常进话题库（与定时自习同一吸收路径） —— ["周六午后的冷知识"]
- ✅ 器官·护栏：需求驱动自习已满 2 节 → drive-study-cap（定时保底之外不再多学） —— {"at":"2026-11-07T15:00:00.000Z","fired":0,"skipped":"drive-study-cap"}
- ✅ 器官·护栏：歇着的时候 study/social 都被压住（drive-resting）、restUntil 在 status 里 —— {"at":"2026-11-07T15:00:00.000Z","fired":0,"skipped":"drive-resting"}
- ✅ 器官·想聊：主动计数 +1（与意图驱动同一本账）、drive fired=1 —— count=1
- ✅ 器官·想聊：聊完社交欲泄掉（95 → ≤70） —— social=70
- ✅ 器官·语境：时间头后带状态行（困得眼睛都睁不开了） —— [{"id":"8e2d1a09-80e6-4eb3-9509-aa41d2d7a8f3","role":"user","content":[{"type":"text","text":"[QQ 私聊] 爸爸（qq:1914889390）\n（现在是 2026-11-07 星期六 16:00）\n（你现在的状态：困得眼睛都睁不开了）\n（你现在困得眼睛都睁不开了）\n在吗"}],"source":
- ✅ 器官·心情封顶：日已增 9 分时主人聊一轮只 +1（mood ≈1、moodGain 到 10） —— mood=1, gain=10
- ✅ 器官·心情封顶：到顶后第二轮不再涨（mood 仍 <1.1、moodGain 仍 10） —— mood=1, gain=10
- ✅ 器官·关：status.needs.enabled=false 且数值 null、drive 记 needs-disabled —— {"enabled":false,"energy":null,"sleepiness":null,"hunger":null,"boredom":null,"social":null,"mood":null,"dayType":"weekend","dayTypeLabel":"周末","holidayName":null,"narration":"","mealsToday":[],"restUntil":null,"driveStudyToday":0,"lastTick":{"at":"2026-11-07T16:00:00.000Z","fired":0,"skipped":"needs-disabled"}}
- ✅ 器官·关：状态账从未播种（needs 恒 null）、聊天语境无状态行 —— needs=null
- ✅ 面板页：「她的生活」含「她现在的状态」卡 + 内在生活开关接线（life_needs / needsEnabled） —— code=200
- ✅ 面板 API：/api/qq 带 needs 块（六维 + dayType + mealsToday + narration） —— {"ready":true,"enabled":true,"connected":true,"hostAvailable":true,"bot":{"uin":"909600557","nickname":""},"ownerUin":"1

## 测试 22：自我感觉（自知层）：当日状态轨迹（小时桶均值/跨日换新）/ 当日事实稿（只写真账、安静如实说安静）/ 自知行进语境（此刻+今天合一句、平稳省略）/ 夜间第一人称自述（21:00 后一日一篇、安静时段不写、跑题作废不重轰、双写互不牵连、内部会话排除）/ 参数与面板自述卡 —— ✅ 通过

- ✅ 轨迹·首样：建当日账、同小时桶 n=1、值原样 —— {"14":{"energy":80,"sleepiness":50,"hunger":50,"boredom":50,"social":50,"mood":4,"n":1}}
- ✅ 轨迹·同小时二样：跑均值（精力 70、心情 7）、n=2 —— {"energy":70,"sleepiness":50,"hunger":50,"boredom":50,"social":50,"mood":7,"n":2}
- ✅ 轨迹·跨日换新：旧日整本丢弃、新日只有新桶（数值不囤积） —— {"date":"2026-11-08","hours":{"9":{"energy":55,"sleepiness":50,"hunger":50,"boredom":50,"social":50,"mood":0,"n":1}}}
- ✅ 事实稿·起伏：点名低谷时段与约数（午后 / 40 出头）+ 心情底色 —— 今天的状态轨迹：精力起伏不小：上午最好（85 出头），午后掉到 40 出头，心情整体不错。今天挺安静的：没上自习课，没怎么跟人聊天，也没发说说，没什么特别的事。
- ✅ 事实稿·平稳日：老实说平稳，不硬造起伏 —— 今天的状态轨迹：精力整天平稳，在 55 出头 上下，心情整体平稳。今天挺安静的：没上自习课，没怎么跟人聊天，也没发说说，没什么特别的事。
- ✅ 事实稿·无活动日：如实说安静（安静的一天就写安静） —— 今天没什么特别的，安安静静的一天，状态账上也没攒下什么起伏。
- ✅ 事实稿·有实况：自习节数与聊天轮数照账写 —— 今天的实况：上了 2 节自习课；跟人聊了 3 轮。
- ✅ 自知行·此刻+今天合一句：有点累 + 今天整体心情还不错 —— 你现在有点累了，今天整体心情还不错
- ✅ 自知行·只挑最显著的一条：午后蔫过一阵 —— 今天午后蔫过一阵
- ✅ 自知行·全平稳 → 空行（整行省略，不硬编感受）
- ✅ 自知行·needs 关 + 安静日 → 空行；needs 关 + 有实况 → 事实口径一句
- ✅ 自述指令：身份锚（写给自己的日记）+ 第一人称要求 + 只许用账本（不许编）+ 安静日材料如实安静 —— （现在是 2026-11-07 星期六 21:30）
（这是你给自己写日记的时间，不是聊天：没有人在等你回复，也不用回复任何人。这一小段是写给你自己的——记下你今天这一天是怎么过的。）
今天的账本（你的状态轨迹和今天真实发生的事，都在这里了
- ✅ 自述判定：第一人称且够长 → 收；无「我」/ 空 / 太短 → 作废
- ✅ 参数：selfNarrativeEnabled 默认开、手改关可关
- ✅ 器官·轨迹：一拍推进后 14 点桶落盘（n=1、精力 ≈69） —— {"date":"2026-11-07","hours":{"14":{"energy":69.66666666666667,"sleepiness":20.458333333333332,"hunger":20.75,"boredom":20.7,"social":20.416666666666668,"mood":0,"n":1}}}
- ✅ 器官·轨迹：同小时再推进 → 同桶 n=2（跑均值累加，不新建） —— {"14":{"energy":67.91666666666667,"sleepiness":21.833333333333332,"hunger":23,"boredom":22.8,"social":21.666666666666668,"mood":0,"n":2}}
- ✅ 器官·轨迹：跨日 → 整本换新（date 次日、只有 9 点桶） —— {"date":"2026-11-08","hours":{"9":{"energy":96,"sleepiness":5.5,"hunger":100,"boredom":100,"social":70.41666666666667,"mood":0,"n":1}}}
- ✅ 器官·自知行：聊天语境在状态行外再跟一句「今天整体心情还不错」（此刻+今天合一句） —— [{"id":"673fe817-3345-4f0c-9100-02c3c870f91a","role":"user","content":[{"type":"text","text":"[QQ 私聊] 爸爸（qq:1914889390）\n（现在是 2026-11-07 星期六 16:00）\n（你现在的状态：困得眼睛都睁不开了）\n（你现在困得眼睛都睁不开了，今天整体心情还不错）\n在吗"}],"source":{"kind":"yishu-qq","speaker":{"role":"owner","chat
- ✅ 器官·status.self：narrationLine 同一句、还没写自述（narrativeToday=false、lastNarrative=null、lastError=null） —— {"narrationLine":"你现在困得眼睛都睁不开了，今天整体心情还不错","narrativeToday":false,"lastNarrative":null,"lastError":null}
- ✅ 器官·事实账：回复交付后聊天轮数 = 1（当日计数落盘） —— {"day":"2026-11-07","count":1}
- ✅ 自述·21:00 前：不写（无 jsonl、无尝试标记、宿主没被叫） —— lastDay=
- ✅ 自述·21:30 写成：jsonl 一篇（day/正文对得上） —— {"day":"2026-11-07","at":"2026-11-07T21:30:00.000Z","text":"我今天挺安静的，没上课也没怎么说话，傍晚有点饿，吃了点东西就好些了。明天想早点起来，看看有没有什么新鲜事。"}
- ✅ 自述·双写另一份：情节落 core（context=self-narrative、正文在内） —— {"event_id":"evt_20261106_0001","type":"perception","organ":"qq","event_at":"2026-11-06T13:25:23.071Z","recorded_at":"2026-11-06T13:25:23.071Z","timezone":"UTC"
- ✅ 自述·给她的指令：身份锚 + 只许用账本 + 材料是当日事实稿 —— {"id":"bde01e2d-94ba-4c06-ac4f-54460d05de8e","role":"user","content":[{"type":"text","text":"（现在是 2026-11-07 星期六 21:30）\n（这是你给自己写日记的时间，不是聊天：没有人在等你回复，也不用回复任何人。这一
- ✅ 自述·status.self：narrativeToday=true、lastNarrative 是今晚这篇、lastError 已清 —— {"narrationLine":"你现在有点困了","narrativeToday":true,"lastNarrative":{"day":"2026-11-07","text":"我今天挺安静的，没上课也没怎么说话，傍晚有点饿，吃了点东西就好些了。明天想早点起来，看看有没有什么新鲜事。"},"lastError"
- ✅ 自述·内部会话：self-narrative 会话被 isInternalSession 排除（绝不进聊天摄入） —— sess=sess-self
- ✅ 自述·一日一篇：同晚再拍不再写（宿主只被叫一次） —— followups=1
- ✅ 自述·安静时段：21:30 已入睡 → 不写、不算尝试（睡前没写成不轰炸） —— lastDay=
- ✅ 自述·跑题（通篇没有「我」）：作废、记 lastError、不落任何一份盘 —— {"lastDay":"2026-11-07","lastAt":null,"lastText":null,"lastError":"自述产出跑题（通篇没有第一人称），今晚作废"}
- ✅ 自述·作废后不重轰：同晚再拍宿主不再被叫（次日再写） —— followups=1
- ✅ 自述·开关关：短路（宿主不被叫、无落盘、无尝试标记）
- ✅ 自述·隔离①：core 落账抛错 → jsonl 照常落盘、自述账照常记（tick 不炸） —— {"lastDay":"2026-11-07","lastAt":"2026-11-07T21:30:00.000Z","lastText":"我今天挺安静的，没上课也没怎么说话，傍晚有点饿，吃了点东西就好些了。明天想早点起来，看看有没有什
- ✅ 自述·隔离②：本地落盘抛错 → core 情节照常写入、自述账照常记（tick 不炸） —— {"event_id":"evt_20261106_0001","type":"perception","organ":"qq","event_at":"2026-11-06T13:25:23.084Z","recorded_at":"20
- ✅ 面板页：「她的生活」含「她的自述」卡 + 开关接线（life_self_narrative / selfNarrativeEnabled） —— code=200
- ✅ 面板 API：/api/qq 带 self 块（narrationLine / narrativeToday / lastNarrative=今晚这篇） —— {"ready":true,"enabled":true,"connected":true,"hostAvailable":true,"bot":{"uin":"909600557","nickname":""},"ownerUin":"1914889390","dryRun":true,"proactiveDryRu

## 测试 23：技能习得环（Phase 1d）：固定候选清单+第 0 章边界 / 探测分类（ok / 参数报错=存在 / 不支持 / 含糊）/ 安全试用（每日一次、写类目标构造上写死主人、安静与休息不试、失败退避 7 天）/ 验证与程序性沉淀（core 事件 skill-learned + 本地账）/ 点赞小动作护栏（学会后、每日至多一次、概率与安静时段）/ 开关短路 / 面板技能卡 —— ✅ 通过

- ✅ 清单：4 个候选（1 引导 + 2 读 + 1 写）、动作与 OneBot 表面对齐、无头像/好友增删/支付类条目 —— send_qzone_msg,get_friend_list,get_group_list,send_like
- ✅ 参数：skillsEnabled 默认开可关、skillLikeChancePerTick 默认 0.03 且钳到 [0,1]
- ✅ 账目消毒：bootstrap 恒 learned（带引导注记）、坏形状回空账、数值取整
- ✅ 探测分类：ok+数据 → ok；ok+无数据 → unknown（含糊不冒认）
- ✅ 探测分类：动作不存在类报错 → missing（unsupported / invalid action / 404）
- ✅ 探测分类：参数类报错 → exists（动作在、探针参数故意不全）；其余报错 → unknown
- ✅ 验证：读类看形状（数组才过）、写类不在此层假装验证
- ✅ 试用参数·写类：目标只能是主人（user_id=主人、times=1），签名只有 (候选, 主人) 两个入参——没有第三个口能塞别人 —— {"user_id":1914889390,"times":1}
- ✅ 试用参数·写类无主人 → null（不试）；读类 → 空参
- ✅ 试用选择：按清单顺序取第一个可试（跳过 bootstrap 与已学会）
- ✅ 试用选择：trialDay=今天 → 无（全技能合计每日至多一次）
- ✅ 试用选择：写类 probe=exists 放行、probe=unknown 永不放行（第 0 章）
- ✅ 试用选择：退避期内跳过该技能取下一个
- ✅ 状态标签：试用中 > 已学会 > 试用失败 > 已发现 > 未发现
- ✅ 器官·首启账：清单 4 项、引导项已学会（bootstrap 注记）、其余未发现、无技能边界语境（还没学会新技能）
- ✅ 器官·第 1 拍：三项全探测（读=ok、写=参数报错 exists），当天只试一项——好友列表学会 —— [{"id":"qzone-post","title":"发空间说说","action":"send_qzone_msg","kind":"write","description":"把一小段她自己的动态发到 QQ 空间（好友可见），由说说器官在用。","status":"learned","statusLabel":"已学会","probe":null,"trials":0,"learnedAt":null,"lastTrialAt":null,"backoffUntil":null,"lastError":null,"note":"bootstrap：随说说器官一起上线（引导登记，非试学）
- ✅ 器官·沉淀：core 情节有「学会了新技能：看好友列表」+ payload 带动作名（skill-learned 写入路径） —— {"event_id":"evt_20261106_0001","type":"perception","organ":"qq","event_at":"2026-11-06T13:25:23.107Z","recorded_at":"2026-11-06T13:25:23.107Z","timezone":"UTC","actors":["qq:909600557"],"summary":"大肥
- ✅ 器官·账落盘：qq-state.json 的 skills.byId 与状态接口一致
- ✅ 器官·同日再拍：每日一次闸——群列表仍只被探测过 1 次、没被试
- ✅ 器官·次日：群列表学会（探测 1 + 试用 1 = 2 次调用）
- ✅ 器官·第三日：给主人点赞学会——所有带目标的 send_like 目标只能是主人 —— [{"action":"send_like","params":{}},{"action":"send_like","params":{"user_id":1914889390,"times":1}}]
- ✅ 器官·语境边界：学会后 buildContext 带技能边界行且点名已学会技能
- ✅ 器官·点赞账：还没点过赞（rng=0.99 掷不中）——likedToday=false、累计 0
- ✅ 点赞·掷中（rng=0 < 0.03）：给主人点 1 次、likedToday=true、累计 1
- ✅ 点赞·每日至多一次：同日再拍（rng 仍 0）不再点
- ✅ 点赞·概率门：rng=0.99 ≥ 0.03 → 不点
- ✅ 点赞·安静时段：23:30（rng=0）也不点
- ✅ 未证实：返回形状不对 → 不算学会（lastResult=unproven）、退避约 +7 天、不沉淀记忆 —— {"status":"discovered","probe":"ok","trials":1,"lastTrialAt":"2026-11-07T14:00:00.000Z","learnedAt":null,"backoffUntil":"2026-11-14T14:00:00.000Z","lastResult":"unproven","lastError":"试用返回的形状对不上验证口径，暂不算学会","note":""}
- ✅ 退避期：次日不重试好友列表（调用仍是探测 1 + 试用 1） —— calls=2
- ✅ 退避到期（+8 天）：好友列表再试一次（trials=2、仍未证实）
- ✅ 抛错前置：好友列表先学会（清单顺序）
- ✅ 抛错：试用抛错 → lastResult=failed + 退避 + 不算学会 —— {"status":"undiscovered","probe":"unknown","trials":1,"lastTrialAt":"2026-11-08T14:00:00.000Z","learnedAt":null,"backoffUntil":"2026-11-15T14:00:00.000Z","lastResult":"failed","lastError":"gateway boom","note":""}
- ✅ missing：send_like 探测=missing → 永远不试（3 天里只有 1 次探测调用、零带目标调用）
- ✅ unknown：写类探测含糊 → 永不自动试（send_like 只有探测那 1 次）；读类探测含糊可试（试了、形状不对未证实） —— {"qzone-post":{"status":"learned","probe":null,"trials":0,"lastTrialAt":null,"learnedAt":null,"backoffUntil":null,"lastResult":null,"lastError":null,"note":"bootstrap：随说说器官一起上线（引导登记，非试学）"},"friend-list":{"status":"undiscovered","probe":"unknown","trials":1,"lastTrialAt":"2026-11-07T14:00:00.000Z","learnedAt":null,"backoffUntil":"2026-11-14T14:00:00.000Z","lastResult":"unproven","lastError":"试用返回的形状对不上验证口径，暂不算学会","note":""},"group-list":{"status":"learned","probe":"ok","trials":1,"lastTrialAt":"2026-11-08T14:00:00.000Z","learnedAt":"2026-11-08T14:00:00.000Z","backoffUntil":null,"lastResult":"verified","lastError":null,"note":""},"owner-like":{"status":"undiscovered","probe":"unknown","trials":0,"lastTrialAt":null,"learnedAt":null,"backoffUntil":null,"lastResult":null,"lastError":null,"note":""}}
- ✅ 安静时段：只探测不试用（好友列表被调 1 次=探测、状态 discovered 未学会）
- ✅ 休息中（restUntil 未到）：只探测不试用
- ✅ 开关关：不探测、不试用、不点赞（三个动作零调用）、status.skills.enabled=false、账保持未发现
- ✅ 面板页：「她的生活」含「技能习得」卡 + 开关接线（life_skills / skillsEnabled）+ 已学会技能上卡 —— code=200
- ✅ 面板 API：/api/qq 带 skills 块（enabled、清单 4 项、三项已学会、likedToday=false） —— {"ready":true,"enabled":true,"connected":true,"hostAvailable":true,"bot":{"uin":"909600557","nickname":""},"ownerUin":"1914889390","dryRun":true,"proactiveDryRu

> 说明：所有断言走 core 公共 API 与真实落盘文件；假密码/假密钥为公开测试样例，仅出现在自测脚本内。