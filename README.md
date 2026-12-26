# 忆枢 · 类人记忆系统

> **源码快照（2026-12-26 更新）**：本仓是忆枢现行大脑的源码快照，含 core 记忆本体、QQ 器官插件、世界 sidecar、管理面板与 MCP 服务。**运行时数据不在仓内**：记忆、人格、聊天日志、世界存档与任何令牌/凭据均未上传，`data/` 只有空目录骨架。自测脚本与人格种子文件因含样本数据亦未纳入本次快照。

按《类人记忆系统设计方案》v1.3 第 12 章「第 1 步 MVP」落地的一套可运行代码：**框架无关的记忆本体 + MCP 服务 + DeepSeek Harness（DSH）原生插件 + 本机管理面板**。设计文档定的参数（五维权重、好感度封顶、巩固 03:00 预览模式……）在 `config.yaml` 里集中可调，也可以在管理面板里可视化改参。其中门控参数已于 2026-11-05 按真机实测分布完成一轮校准（0.475/0.325 与新权重），取代附录 D 出厂默认，方法与取舍见 `CALIBRATION.md`，校准工具在 `tools/calibrate/`。

环境要求：Node.js ≥ 18（开发与自测在 Node v24 / Linux 上完成）。**零第三方依赖**，不需要 `npm install`。

---

## 1. 架构与目录

```
yishu-phase1/
├─ config.yaml                 # 全部参数（附录 D），改参只改这里（或用管理面板）
├─ organs/registry.yaml        # 器官注册表（第 10.3 节）：12 个器官各一张卡，可启停
├─ SELFTEST.md                 # 自测报告（真实运行输出）
├─ data/                       # 记忆数据目录模板（运行时数据，可 git 管理）
│  ├─ episodic/                # 情节流 JSONL，按月分卷，只追加
│  ├─ buffer/                  # 门控暂存区（0.35–0.60 的事件，等巩固复议）
│  ├─ semantic/facts.jsonl     # 语义事实（双时间轴：valid_from / valid_to）
│  ├─ people/                  # 人物页：一人一对 .json（为准）+ .md（渲染视图）
│  ├─ procedural/              # 程序记忆（候选区 candidates/ 与正式区分开）
│  ├─ summaries/               # 巩固小结（自传摘要的 MVP 版）
│  ├─ consolidation/previews/  # 巩固预览清单（.md 给人看，.json 给 apply 用）
│  ├─ vault/                   # 受控级加密原文（AES-256-GCM）；密钥不在此目录
│  ├─ affinity.jsonl           # 好感度变更流水（带来源事件，可查可改可回滚）
│  ├─ personality.json         # 人格状态：五维特质+风格（baseline/current 两套）+ 锁定区
│  ├─ personality.jsonl        # 人格变更流水（进化结算/回归/主人定版/回滚，可审计可回滚）
│  ├─ persona_signals.jsonl    # 人格信号缓冲（环境信号先攒着，夜间结算才生效）
│  ├─ audit.jsonl              # 读取与拦截审计（只记元数据，不记内容）
│  ├─ secrets_ref.jsonl        # 绝密指针（只记类别与来源，不记值）
│  └─ state.json               # 序号与巩固点（运行时生成）
├─ packages/
│  ├─ core/                    # 记忆本体（框架无关，DSH 之外也能独立用）
│  │  └─ src/                  # config / scanner（秘密扫描）/ gate（门控）/ store（存储+vault）
│  │                           # affinity（好感度）/ retrieval（检索）/ consolidate（巩固）/ persona（人格）/ core / cli
│  ├─ mcp-server/              # stdio MCP 服务：memory_write / memory_recall / memory_person / memory_persona / memory_consolidate
│  ├─ panel/                   # 本机 Web 管理面板（零依赖，属本体不属 DSH）：总览/浏览/参数/巩固/器官/人格/审计
│  └─ dsh-plugin/              # DSH 的 Cordis 插件（TypeScript 薄桥）+ cordis.yml.example + 类型垫片
└─ tools/
   ├─ selftest/run.mjs         # 自测（五项必测 + 五项附加，含面板冒烟与人格组）
   └─ init-data-git.sh         # 把数据目录初始化为 git 仓库
```

设计要点在本实现中的对应：

- **写入流水线**：秘密扫描 → 三级分级 → 五维门控打分 → 路由落盘。绝密在门控之前就被拦下（分数再高也不破例）。
- **双时间轴**：事件有 `event_at`（发生时）与 `recorded_at`（知晓时）与 `timezone`；事实有 `valid_from / valid_to`，旧事实关区间 + `superseded_by` 指向新事实，不删除——所以能回答"当时以为怎样"。
- **单一写入者**：外部只能经 core 的 `writeEvent / addFact / adjustAffinity` 进入；好感度数值只认情节证据，禁止凭感觉改数（用户直接改定走 `mode=set` 并留痕）。
- **巩固先预览**：深巩固生成"拟变更清单"，`--apply` 才落盘；轻巩固已实现为函数（处理给定增量：抽取→门控→写入，失败原文进 `consolidation/quarantine.jsonl` 不丢弃），供日后压力触发接线。

## 2. 先独立跑起来（不依赖 DSH）

```bash
cd yishu-phase1
# 写入一条事件（自动过扫描与门控）
node packages/core/src/cli.js --data-dir ./data write --summary "决定：F50 改走 root 加 OpenWrt 双启动，务必记住" --project F50
# 建人物页 / 调好感度
node packages/core/src/cli.js --data-dir ./data person upsert --id laowang --name 老王 --tier important
node packages/core/src/cli.js --data-dir ./data person affinity --id laowang --delta -6 --reason "账目争执"
# 检索与简报（第 12 章验收口径的组装：项目与卡点 / 人物近况 / 有效事实带出处）
node packages/core/src/cli.js --data-dir ./data recall --query "F50 卡点"
node packages/core/src/cli.js --data-dir ./data brief
# 巩固：先预览，再落盘
node packages/core/src/cli.js --data-dir ./data consolidate preview
node packages/core/src/cli.js --data-dir ./data consolidate apply <preview_id>
# 数据目录纳入 git（回滚与审计）
bash tools/init-data-git.sh ./data
```

环境变量：`YISHU_DATA_DIR`（数据目录）、`YISHU_CONFIG`（config.yaml 路径）、`YISHU_VAULT_KEY`（可选，base64 的 32 字节 vault 密钥；不给则自动生成到 `~/.yishu/vault.key`，权限 0600——**密钥永远不在记忆目录内**，这是第 0 章的要求）。

### 管理面板（本体自带，不依赖 DSH）

面板是本体的本机管理台，有意做成独立 Web 工具而不是 DSH 的 UI 插件——DSH 的 UI API 还在预览期变动，面板不陪它折腾；任何时候（哪怕 DSH 没开）都能管记忆。

```bash
node packages/panel/src/server.js        # 或 npm run panel
# 浏览器打开 http://127.0.0.1:18765/（端口在 config.yaml 的 panel.port 改）
```

- **令牌**：API 全部要令牌（请求头 `X-Yishu-Token`）。令牌在数据目录的 `panel.token`（首次启动自动生成，0600；已在 data/.gitignore 排除），或用环境变量 `YISHU_PANEL_TOKEN` 指定。页面首次打开会弹窗让你粘贴令牌，存在浏览器 localStorage。服务**只绑定 127.0.0.1**，不对局域网开放。
- **页面**：总览（四类计数、情节流体积、最近巩固、今日拦截、双触发状态、最近审计）／记忆浏览（情节事件可按人物与关键词过滤、语义事实含有效区间与状态、人物详情含好感度流水、程序记忆）／参数（分组编辑，每个参数带默认值与附录 D 范围，超范围拒绝保存；保守/均衡/激进三档预设一键切换）／巩固中心（生成深巩固预览、看报告、批准落盘；轻巩固粘贴增量事件即时处理）／插件（器官注册表：状态、发布订阅、隐私等级、契约自检、启停）／人格（雷达图、进化曲线、信号来源构成、关系面列表、进化冻结开关、手动定版、回滚；锁定区只读）／审计与安全（审计日志、拦截记录、数据导出 zip）。
- **安全纪律**：面板的所有写操作（改参、预设、启停、巩固、解封、导出）都经 core 写 audit.jsonl 且 actor 记为 `panel`；受控级默认显示落盘脱敏形态，点「显示原文」才经主人通道解封且该次查看留审计；绝密级根本不在库里，面板任何页面都不可能出现它的值。导出包不含 panel.token，受控级保持加密形态。

### 器官（插件）加装三步

后期加任何新器官（第 13 个也一样），不需要改内核：

1. **注册表加一条**：在 `organs/registry.yaml` 里按现有格式加一张卡（id、名称、类别、发布/订阅事件、隐私等级、接入方式、说明），status 先置 `installed`（适配器就位前也可先置 `not_installed` 占位展示）。
2. **放好适配器**：按卡上 `access` 字段实现——`mcp`（独立 MCP 服务，事件经 memory_write 进情节流）、`plugin`（DSH 侧 Cordis 插件，发布事件名与卡上一致；dsh-plugin 启动时会读注册表、列出已启用器官，并订阅已启用器官的发布事件名）、`module`（本体侧 Node 模块，直接调 core API）。
3. **面板里启用**：「插件」页打开开关，状态写回注册表（enabled=true / status=active）；停用同理。待接入（not_installed）的条目在面板只展示、不可启停——先完成第 2 步把 status 改成 installed 才能启用。

DSH 插件读不到注册表时（旧部署）行为与引入注册表之前完全一致，整段跳过只打一条日志。

## 3. 安装路径 A：MCP 接入 DSH（推荐先走这条）

记忆本体独立运行，DSH 用自带的 MCP 客户端桥接，零版本绑定：

1. 在 DSH 的设置里找到 MCP 服务器管理，新增一台服务器（本地 stdio）：
   - 命令：`node`
   - 参数：`/你的路径/yishu-phase1/packages/mcp-server/src/server.js`
   - 环境变量：`YISHU_DATA_DIR=/你的路径/yishu-phase1/data`，`YISHU_CONFIG=/你的路径/yishu-phase1/config.yaml`
2. 重启/刷新后，模型侧会出现七个工具：`mcp__<服务器名>__memory_write` 等（DSH 的命名规则）。
3. 验证：让 DSH 里的模型调用一次 `memory_recall` 的 briefing 模式，能返回项目/人物/事实组装即通。
4. `memory_write` 支持 `hints` 参数：调用方明确知道重要程度时可传五维提示（`novelty / emphasis / recurrence / affect / task_relevance`，各 0–1）覆盖启发式打分的对应维度。平常口吻、无强调词的句子可能只剩新颖性得分而被门控丢弃（设计行为）；主人明确交代要记的事，模型应带 `{emphasis: 1, task_relevance: 1}` 写入。

> DSH 的 MCP 配置界面与字段名以你安装的版本为准（开发者预览迭代较快）；本服务是标准 MCP over stdio，任何 MCP 客户端（不止 DSH）都能接。

## 4. 安装路径 B：原生插件（源码版 DSH）

1. 准备源码版 DSH（`git clone` 官方仓库后 `pnpm install && pnpm run build`，以官方教程为准）。
2. 复制 `packages/dsh-plugin/cordis.yml.example` 为 DSH 仓库根目录的 `cordis.yml`，把两处绝对路径改成你机器上的真实路径。
3. `pnpm dsh web --patch ./cordis.yml` 启动。日志应出现 `[yishu] 记忆本体已加载`、`[yishu] 工具注册完成：4/4`。

插件是**薄桥 + 全钩子降级**：工具注册、`systemPrompt` 注入（探测 provide/register/add/push 多种形态）、会话事件订阅（`session/event` 等，未知事件名无副作用）、夜间巩固（优先 `jobs.schedule`，否则 ctx/全局定时器，每日 03:00 **只生成预览、从不自动落盘**）。任一钩子在你的版本上形态不同，只会跳过该项能力并在日志里写明，不会让插件崩溃。排查时对照 `[yishu]` 开头的日志逐项核对即可。

### DSH 插件面板（只读观察窗）

参考 Aurabot（aureth-labs/dsh-aurabot-qq）的宿主/网页双半结构与 dsh-qq 的双通道做法，插件自带一个面板，装上插件就能在 DSH 里看记忆，不必切出去：

- **通道① 宿主路由**：插件经 `ctx.webServer.register` 把面板挂到 `/yishu` 前缀（`ctx.inject(['webServer'])` 迟到补注册），在 DSH 的 Web/桌面界面里同源打开；网页半边 `client/client.js`（经 package.json 的 `dsh.client` 声明随挂载自动加载）在侧栏放一个「🧠 忆枢」入口（锚点探测不到时退化为悬浮按钮；该半边为 best-effort，未真机验证，入口不出现时直接访问面板地址即可）。
- **通道② 回退服务**：宿主没有 webServer 时，插件自起 `127.0.0.1:18768`（`panelPort` 可改），不依赖平台 UI 机制。
- **只读**：页面含总览 / 记忆 / 人物 / 人格 / 状态 / 驱动 / 器官 / 审计八个标签，只提供 GET 接口（POST 返回 405）。写操作仍走**本体管理面板**（`127.0.0.1:18765`，本轮保留不动）——两个面板看同一份数据、共用同一把令牌（`data/panel.token`），治理与审计口径不双轨。`panel: false` 可关。

类型检查（可选）：`npx -p typescript tsc --noEmit -p packages/dsh-plugin/tsconfig.json`。类型来自 `types/` 下的本地最小垫片（拿不到官方 `@deepseek-ai/cordis` 类型包时的替代），运行时行为不依赖它。

## 5. 一期实现了什么（对第 12 章 MVP 清单）

| MVP 交付物 | 状态 | 在哪 |
|---|---|---|
| 事件信封 + 情节流 | ✅ | core.writeEvent；双时态 + organ/actors/affect/payload_ref |
| 人物页 + 好感度基础记账 | ✅ | people/*.json+md；affinity.jsonl；单事件 ±8、单日 ±12、每周回落 1 分 |
| 门控打分 | ✅ | 五维启发式打分（词库+相似度+结构化信号），模型可经 hints 覆盖任一维 |
| 每晚巩固（预览模式） | ✅ | consolidate preview/apply；冲突关旧区间、自传小结、巩固点幂等 |
| 轻巩固函数 | ✅ | consolidateLight（CLI `consolidate light --file events.json`、MCP `light` 参数） |
| git 版本管理 | ✅ | tools/init-data-git.sh + data/.gitignore（vault 密钥防误提交） |
| 第零原则三件套 | ✅ | 三级分级、秘密扫描（模式库+正则两层）、读取审计 audit.jsonl |
| 参数集中可调 | ✅ | config.yaml（附录 D 全量一期参数） |
| MCP 工具 | ✅ | mcp-server（零依赖手写 JSON-RPC；七个工具：write/recall/person/persona/consolidate/drive/learn） |
| DSH 插件 | ✅ | dsh-plugin（tsc 通过；mock ctx 冒烟通过；2026-11-05 真机首装发现桌面版 web boot 不转译 TS、指向 src 入口会 import failed 并拒绝启动，已改编译交付 dist 纯 JS 并通过无转译导入冒烟，待真机复验）；systemPrompt 注入含人格编译文本；自带 DSH 内面板（宿主路由 /yishu + 回退 18768，只读观察；网页半边入口 best-effort） |
| 管理面板 | ✅ | panel（总览/浏览/参数/巩固/器官/人格/状态/驱动/内心/审计十页；令牌鉴权；冒烟自测 D/E 组通过） |
| 人格系统 | ✅ | core/persona（五维特质+风格、锁定区、信号进化结算、关系面 facet、编译出口）；见第 10 节 |
| 认知系统全家桶 | ✅ | 心情/世界观（core/state）、心智理论/群体/信任非对称/封存（core/social）、主动性/预期记忆/主动学习（core/drive）、元认知/注意力/直觉/梦境/叙事/联想（core/meta）；见第 11 节 |
| 器官注册表与启停 | ✅ | organs/registry.yaml（12 器官预置，手已 active）；面板可启停，DSH 插件启动读表 |

**明确不在一期**（二期/三期）：向量与图扩散检索（当前为关键词×时间衰减×强度）、时间河/关系图谱可视化、程序记忆晋升、12 器官的适配器逐个实现（注册表与启停已就位，当前只有"手"以键盘形态接入）、压力触发的宿主占用信号接线（轻巩固函数已备好，差宿主侧信号；面板总览因此只显示缓冲 token 估算，不显示占用率）、秘密扫描的模型复核层（已留流水线位置，当前两层）。

## 6. 参数说明（节选，全部在 config.yaml）

| 参数 | 默认 | 说明 |
|---|---|---|
| gate.write_threshold / hold_threshold | 0.60 / 0.35 | ≥写入线进长期记忆；中间只留情节流等巩固复议；以下丢弃 |
| gate.weights | .25/.25/.20/.15/.15 | 新颖/强调/复现/情感/任务相关，五维和须为 1 |
| decay.stability_days | 14/45/120/180/90 | 情节/巩固后情节/语义/程序/社交的稳定性 S（天） |
| decay.archive_below_strength | 0.20 | 强度跌破归档（不删，时点查询仍可达） |
| consolidation.schedule / mode | 0 3 * * * / preview | 每日 03:00；一期固定 preview，先预览后落盘 |
| consolidation.pressure_threshold / rearm | 0.90 / 0.70 | 双触发参数（信号接线在后续阶段） |
| affinity.baseline / initial | 50 / {60,50,40} | 中性基准；重要/熟人/新人初始值 |
| affinity.event_cap / daily_cap / drift | ±8 / ±12 / 每周 1 | 好感度三条封顶规则 |
| retrieval.context_budget_ratio | 0.15 | 注入预算（简报截断参考） |
| panel.port | 18765 | 管理面板端口（只绑定 127.0.0.1；面板参数页可改，重启面板生效） |
| persona.evolution_enabled | true | 人格进化总开关；关=冻结（信号只攒不结算） |
| persona.evolution_rate / 单信号上限 | 0.05 / 0.02 | 位移 = 方向 × 强度 × 来源权重 × 速率，再过单信号钳制 |
| persona.daily_shift_cap / 单来源日封顶 | 0.01 / 0.006 | 单特质单日总位移封顶；单一来源（主人通道除外）单日贡献封顶 |
| persona.source_weights | 1.0 / 1.0 / 0.5 / 0.25 / 0.1 | 主人对话 / 主人反馈 / 高好感人物 / 普通人物 / 浏览内容 |
| persona.regression_step / facet_max_modulation | 0.002 / 0.25 | 无信号特质每次结算向基线回归步长；关系面最大调制幅度 |
| guardian.* | — | **红线，不是参数**：绝密清单、只记指针、受控加密、主人通道，不可调、不可破例 |
| 人格锁定区 | — | **红线，不是参数**：核心价值观、安全底线、身份认同只存 personality.json 的 locked 段，任何接口拒绝代改 |

本项目的 YAML 解析器是零依赖子集实现（缩进映射、标量、行内 `{}`/`[]`、注释），只保证解析随包的这份 config.yaml 形态；写复杂 YAML 前请先跑一次自测 A 组验证。

## 7. 验收方法

```bash
node tools/selftest/run.mjs   # 结果写 SELFTEST.md，退出码 0 = 全过
```

自测五项必测：①含假密码/假 API key/假卡号/假证件号的事件被拦截且全库 grep 不到原文（另测受控级手机号脱敏 + vault 取回）；②门控对高/低价值事件的打分与去向；③巩固预览生成报告且未 apply 时事实与好感度纹丝不动（apply 后才生效）；④用时间偏移样本模拟"隔一周"，简报能答出项目卡点、三位人物近况、两条有效事实且带出处，过期与被取代的事实不出现；⑤好感度单事件/单日封顶与三周回落。附加六项：配置默认值核对、MCP 往返（七工具，含 memory_persona / memory_drive / memory_learn）、插件 mock 加载与降级、管理面板冒烟（无令牌 401、总览计数与种子一致、注册表 12 条、启停写回文件、超范围参数被拒、事件 API 只见掩码、解封与导出留审计、新三页签与封存接口）、人格组（信号权重、结算封顶、锁定区拒绝、冻结、基线回归、关系面差异、面板人格页微调与回滚）、认知系统组 F（心情回归速率受 stability 调制、偏置只排序不过滤、世界观候选与张力、tom inferred 校验与 clarify_first、信任 1.5 倍非对称、封存三处隔离与解封恢复、环路张力与安静时段、预期记忆触发、学习分级置信与查询词隔离、预演不入检索不入事实、叙事出处标记、直觉准确率、影响总账双层记录）。共 11 组。

第 12 章的人工验收同理：真实用一周后开新会话跑 `brief`（或让模型调 briefing），对照"项目与卡点 / 三位重要人物近况 / 两条有效事实带出处"逐项核对。

## 8. 已知限制（如实）

- **未在用户真机 DSH 上联调**：插件按 v0.2.x 公开文档编写，钩子（tools.register 的确切签名、systemPrompt 形态、session 事件名与载荷、jobs 形态）在你的版本上可能不同——已全部做特性检测与降级，差异时对照 `[yishu]` 日志调整对应分支即可；MCP 路线不依赖这些钩子，建议先走 A 路线。
- **门控是启发式**：词库 + 相似度，没有语义理解；模型经 hints 给分可显著改善。后续可把打分整体换成小模型，流水线不动。
- **检索是关键词级**：中文按 bigram 切分，同义改写召回有限；向量召回是二期。
- **秘密扫描是模式库 + 正则两层**：能拦住常见形态（赋值式密码、主流 key 形态、Luhn 卡号、18 位证件号、JWT、私钥块），拦不住"把密码拆开说"这类语义型泄露；模型复核层是后续加固项。受控级识别（地址/账号/订单号）靠标签词，精度优先、可能漏检。
- **单机单写入者假设**：JSONL 追加写没有跨进程锁；同一数据目录不要让两个进程同时写。
- **好感度日封顶口径**：同向累计封顶（当日同方向增减之和不超过 ±12），反向修正不占同向额度；与设计"单日累计"的字面若有出入，以此实现口径为准，可在 config 调整数值。
- **管理面板是本机单人工具**：只绑定 127.0.0.1 + 单令牌，无多用户、无权限分级，不要用任何方式把它暴露到局域网或公网；令牌丢了删掉 `data/panel.token` 重启即重新生成。面板改参会整文件重写 config.yaml（键序固定、头部注释保留，正文行内注释不保留）——config.yaml 已纳入 git 的话改前先提交，方便回滚。
- **器官启停只写注册表开关**：面板启停改的是 registry.yaml 的 enabled/status，不负责安装或卸载适配器本身；status 为 installed/active 的条目假定适配器已按加装三步就位。DSH 插件按已启用器官的发布事件名订阅，宿主不认识的事件名静默无副作用。
- **删除与级联**：一键遗忘的级联删除沿用 core 现有实现程度——语义事实以关区间（valid_to + superseded_by）代替物理删除，情节原文的删除仍是手工操作并需同步检查 summaries 与 previews 中的引用（见第 9 节）；面板暂不提供删除入口，避免半截子删除。
- **人格信号靠主动上报**：进化信号目前由宿主/器官经 MCP `memory_persona` 的 signal 动作（或 core 接口）主动写入；浏览网页、贴吧、短视频时的自动感知与信号提取，要等对应器官（眼/耳）接入之后才有，当前不会自动采集主人的浏览行为。
- **新认知系统的"智能"部分不在本体**：心智理论的自动推断、主动学习的上网抓取与理解、联想卡片的语义质量，都依赖宿主模型/器官执行——本体侧只做记账、规则与隔离（队列、置信分级、inferred 强制标注、候选不晋升、预演不入事实）。没有宿主配合时，这些系统是"有账本没动作"的状态，不要把面板里有数据等同于它会自己上网学。
- **心情偏置的效价来源有限**：事实本身不带效价，偏置经事实的来源事件继承效价；没有来源事件的事实（如手工 addFact）效价为 0、不受偏置影响。事件 affect 也靠写入方提供，宿主不给就没有心情输入（面板可手动打信号）。
- **关系面是启发式公式**：facet 由好感度/信任度/亲近度/关系类型按固定权重调制，是工程近似而非心理学模型；人物页的 trust/closeness 未评时按中性 0.5 计，人物页里预留的 address/topic_preferences 字段填了才生效。
- DSH 仍是开发者预览，API 可能随版本变化；锁版本、看 changelog 再升级。

## 9. 数据安全备注

- 数据目录就是全部资产：纯文件 + JSONL，可整体导出、迁移、销毁，不依赖任何服务。
- 删除一条记忆时请连带清掉它的向量/图谱派生（一期暂无向量索引；语义事实用关区间代替删除，情节原文删除请同步检查 summaries 与 previews 中的引用）。
- `audit.jsonl` 只记元数据：谁、何时、读了哪几条、拦截了什么类别——永不记内容本身。查询文本进审计前同样先过脱敏。

## 10. 人格系统（本轮新增）

大脑和感情都有了，还得有"脾气秉性"才像人。人格在忆枢里是一层**慢变量特质**加一组**对每个人的关系面**，坐在四类记忆之上，所有出口（DSH 注入、MCP、面板）共用同一个人格。

**人格内核**（`data/personality.json`）：五维特质 openness / conscientiousness / extraversion / agreeableness / stability（各 0–1）加风格参数 humor（幽默感）、verbosity（句长偏好）、risk_preference（风险偏好）、catchphrases（口头禅数组）。每个数值都有 baseline（基线）与 current（当前值）两套。出厂值是中性偏暖的一套：开放 .6 / 尽责 .7 / 外向 .55 / 宜人 .75 / 稳定 .7 / 幽默 .5——这是出厂默认，用户可改（面板定版或直接改文件）。

**锁定区**（同在 personality.json 的 `locked` 段）：核心价值观、安全与保密底线、身份认同。任何程序接口（core 方法、MCP、面板）尝试修改都会被拒绝并写审计（`persona_locked_reject`）；只能由主人直接编辑文件。环境影响再大，也漂移不到锁定区——这是"人格可以进化但不能学坏"的保险丝。

**进化机制**：与人聊天、浏览网页/贴吧/社区/短视频、主人显式反馈，都会产生人格信号先进缓冲（`data/persona_signals.jsonl`，字段：source_type / source_ref / trait / direction / strength / at），白天只攒不生效；夜间深巩固时统一**结算**（挂在巩固的预览/落盘流程里：预览只出人格结算拟变更，批准落盘才生效）：

- 信号权重按来源分级：主人对话 1.0、主人显式反馈 1.0、高好感人物（好感度 ≥ 70）聊天 0.5、普通人物 0.25、浏览内容 0.1；
- 位移 = 方向 × 强度 × 权重 × evolution_rate(0.05)，依次过单信号上限 0.02、单一来源单日封顶 0.006（主人通道除外）、单特质单日总封顶 0.01——人格变得很慢，靠长期反复信号成形，防一夜变性、防单一来源塑形、防算法投喂带偏；
- 某特质长期没信号时，每次结算向基线回归一小步（0.002，留痕不全退——回不到原点的部分就是"成长痕迹"）；
- 每次结算的变更写 `data/personality.jsonl`（特质、旧值、新值、信号来源摘要），可审计；总开关 `persona.evolution_enabled` 可冻结进化（信号只攒不结算）。

**对每个人不一样（关系面 facet）**：全局人格是底色；对每个人再由其好感度、信任度、亲近度与关系类型算出调制——warmth（主动热情）、directness（直言程度）、humor_cap（玩笑尺度上限）、formality（正式程度），外加称呼与话题偏好（人物页有 address / topic_preferences 字段则用）。调制幅度受 `persona.facet_max_modulation`（0.25）钳制，算完钳制在 [0,1]，突破不了锁定区：对好感再低的人，也不泄露主人秘密、不破礼貌底线。

**编译出口**：`compilePersonaPrompt(personId?)` 把数值编译成 2–5 句自然语言风格指令（含口头禅提示、面对此人的态度句）。DSH 插件的 systemPrompt 注入会自动拼上全局人格指令（core 无此方法时自动跳过，行为与从前一致）；MCP 工具 `memory_persona`：`action=get` 看人格与最近变更，`action=for_person` 取某人的 facet 与编译指令，`action=signal` 写入一条人格信号。

**面板人格页**：五维雷达图（当前 vs 基线）、各特质进化曲线（读 personality.jsonl）、信号来源构成（谁在影响我）、全员关系面列表；主人控制有进化冻结/解冻开关、逐特质手动定版（当前值与基线一起定版，否则回归会把修改磨回去）、按旧值链回滚到任意时刻——全部写操作经 core 落审计（actor=panel）。

**已知限制**：信号目前靠宿主/器官主动上报（见第 8 节）；facet 公式是启发式；口头禅不经信号进化（直接改 personality.json）；人格参数可在面板「参数」页的"人格"分组里调，锁定区不在参数之列。

## 11. 认知系统全家桶（本轮新增）

人格之上再补齐"像人"的其余部件，按层组织在四个文件里：状态层 `core/src/state.js`（心情+世界观）、社交扩展 `core/src/social.js`（心智理论/群体/信任/封存）、驱动层 `core/src/drive.js`（主动性/预期记忆/主动学习）、加工监控层 `core/src/meta.js`（元认知/注意力/直觉/梦境/叙事/联想）。三时间尺度分工：**人格是慢变量（气候）、心情是快变量（天气）、注意力是瞬时变量（此刻看哪）**，注入时按 人格基线 → 心情偏移 → 当前对象关系面 的顺序合并编译。

### 11.1 心情 mood（状态层）

`data/mood.json` 存 {valence 效价 −1..1, energy 精力 0..1} 双轴 + 象限标签（明朗活跃/平静满足/焦躁紧绷/低落疲惫/平稳）。输入两条：情节事件带 affect 写入时自动汇入（core.writeEvent 挂钩）、手动信号（面板/API `moodSignal`）。随时间按半衰期向基线回归，**有效半衰期 = 配置半衰期 ÷ (0.5 + 人格 stability)**——情绪稳定性高的人回得快，这是人格对状态层的调制点；变化记 `data/mood.jsonl`（面板状态页画曲线）。`compileMoodLine()` 输出一句心情调制语，拼在人格编译文本之后。检索偏置：`recall(query, { mood_bias: true })` 时，同效价命中排序微调（默认强度 `mood.bias_strength` 0.05），被调整的命中带 `biased` 标记并计数入元认知——**只调排序，绝不过滤**（裁决规则，代码里没有因偏置 drop 命中的路径）。

### 11.2 世界观 worldview（状态层）

信念与事实物理分开存放（`data/semantic/beliefs.jsonl`），字段：proposition / topic / stance（for/against/neutral）/ confidence / evidence（事件或事实 id 数组）/ status（active/tension/candidate/retired）/ source_type。规则：学习与巩固提炼来的信念**只能进 candidate**（哪怕调用方要求 active）；同主题反向立场自动把双方标 tension（不覆盖、不删除，攒证据或主人裁决）；夜间结算时证据数 ≥ `worldview.candidate_min_evidence`（默认 2）且 `auto_promote` 开着才自动晋升；核心主题（core_values / safety_baseline / identity）与人格锁定区共享引用，世界观通道写核心信念会被拒——与"改锁定区"同罪。`compileWorldviewSummary()` 输出立场摘要供注入。参数组 `worldview.*`。

### 11.3 心智理论 tom + 群体 groups + 信任非对称（社交扩展）

人物页新增 `tom` 段：{knows[], wants[], misconceptions[], believes_about_owner}，**每条强制带 inferred:true 与 confidence——store 层校验，无标记直接拒写**（心智模型记的是推断，不是事实）。最小版支持手动录入与面板编辑；自动推断留接口，靠宿主模型产出条目再写入。facetFor 读 tom：对方有 misconception 时 facet 多出 `clarify_first` 标志，人格编译注入会加一句"先澄清他的误解再谈正事"。群体感情 `data/groups.json`：群体名/类型/主人在其中的位置 role/态度 attitude（−100..100）/近况，最小 CRUD，面板在记忆浏览页「群体」页签。信任非对称：人物 trust（0–100，未评按 50）增减时**负向变更乘 `social.trust_loss_multiplier`（默认 1.5）**——信任攒得慢、崩得快；变更写进该人物的 affinity 流水（kind=trust，与好感度同一本账可审计）。

### 11.4 封存 sealed（社交扩展，横切全管线）

事件/事实/人物可打封存标记（`data/sealed.json` 索引），语义是"锁起来，不是删掉"。**封存 = 全管线隔离**：queries 列表、retrieval 检索与简报、consolidate 回放抽取、persona 信号汇入与 facet、drive 亲和驱动、learning 沉淀来源、meta 的直觉取样/叙事/联想，全部经统一过滤点 `store.isSealed()` 跳过；人物封存连带冻结其好感度（`social.seal_freeze_affinity` 默认 true），解封恢复。面板：浏览页行内封存、人物详情封存开关、审计页封存清单与解封——全部写审计。

### 11.5 主动性 + 预期记忆（驱动层）

开放环路 loops（`data/loops.json`）：未了事项，来源为手动登记、情节事件的 commitment 标记（writeEvent 自动登记）、预期记忆转化；每条带 tension = 0.2 + 天数 × `drive.loop_tension_per_day`（0.15），逾期再 +0.2。三驱动值由 `driveTick()`/面板计算：responsibility = 最大环路张力；curiosity = 开放学习缺口数 × 0.2（封顶 1）；affinity = 对好感度 ≥ 70 且 ≥ 14 天没联系的人惦记（封存的人跳过）。驱动过 `drive.intention_threshold`（0.6）生成意图 intentions（`data/intentions.jsonl`，带原因链 why），按类别查授权矩阵 `drive.authz`：outbound 对外发送**默认 ask**、self_organize 本机整理 report、learn report、internal direct；意图文本先过秘密分级——绝密拒绝生成、受控级脱敏后才入队。打扰预算：`drive.quiet_hours`（默认 23:00–08:00）内与注意力专注（attention.busy）时非紧急意图只排队（status=queued 并记 suppressed_reason），每日 ask 类不超过 `drive.daily_interrupt_cap`（5）。预期记忆 prospective（`data/prospective.json`）：{content, trigger{type: time/event/person/topic, spec}}，tick 时命中即转高优先级意图（time 按时刻、event/person 按上下文参数、topic 按关键词）。MCP 工具 `memory_drive` 暴露 state/tick/add_loop/add_prospective/处理意图。

### 11.6 主动学习 learning（驱动层）

缺口 gaps（来源：答不上 failed_answer / 被纠正 corrected / 新实体 new_entity / 手动 manual）即"不知道清单"，每条缺口自动进学习队列 learn_queue。**本体只负责队列、沉淀、验收记账与分级，真正的上网抓取与理解由宿主/器官执行**——学到的材料经 `ingestLearned(material, sourceTier)` 沉淀：按来源定初始置信（owner 1.0 / authoritative 0.8 / community 0.4），分流到语义候选（`data/semantic/candidates.jsonl`）/ 程序候选（`data/procedural/candidates/`）/ 世界观 candidate；候选不晋升不算数（面板或 API 手动晋升，权威级以上且过巩固的事实候选可在夜间结算自动晋升）。考试记账 examResult：拿原缺口问题回验，答对关缺口并把技能写进 `data/capabilities.json`。隐私硬规则：对外查询词生成 `learnQueryText()` **只返回问题文本本身，绝不拼接任何记忆内容**（代码注释 + 自测 F 组断言查询串不含人物名/事实内容）；学习材料同样过秘密扫描，绝密材料直接拦下；每日沉淀有 `learning.daily_budget` 预算。MCP 工具 `memory_learn` 暴露 gap/queue/ingest/exam/query_text/promote。

### 11.7 元认知 / 注意力 / 直觉 / 梦境 / 叙事 / 联想（加工监控层）

- **元认知 metacog**：`metacogHealth()` 汇成健康报告——同主语同谓语多对象的事实冲突数、世界观 tension 数、低置信生效信念、直觉准确率与权重建议、未关缺口（不知道清单）、能力清单、心情偏置已用次数、影响总账头部来源。面板「内心」页展示。它是"它知道自己不知道什么、哪里自相矛盾"的仪表盘。
- **注意力 attention**：`data/focus.json` {topic, stack[], busy} + `data/focus.jsonl` 意识流日志（setFocus/push/pop/setBusy 全留痕）；busy（专注模式）被驱动层读取，非紧急意图只排队。面板可查看与设定。
- **直觉 intuition**：`fastEval(主题/人物)` 按情节相似案例（关键词 Jaccard）计数给 {verdict, confidence, basis} 并固定标注"直觉未经论证"；判断与事后结果都记 `data/intuition.jsonl`，历史准确率由元认知按样本量给权重建议（样本 < `meta.intuition_min_samples` 只说"仅供参考"）。
- **梦境/预演 dreams**：夜间从预期记忆与开放环路挑 1–2 件生成推演，写 `data/simulations.jsonl` 独立命名空间，`unverified=true` 为永久字段。硬规则（代码过滤 + 自测断言）：retrieval 默认排除 simulations；consolidate 抽取显式跳过 unverified，**预演永远变不成事实**；出路只有转成预案——写入预期记忆或程序候选。
- **自我叙事 narrative**：巩固末步按模板更新 `data/narrative.md` 五段（我是谁 / 我在做的事 / 重要的人 / 最近的转折 / 此刻的状态），每段附出处事件 id，**没有出处的内容显式标「叙事加工」**，不许把编的写成真的。
- **联想 ideation**：巩固时抽两条语义距离远的事实组合成 idea 卡片进 `data/ideas.jsonl`，标注 `generated_by=template`（本体版只是模板拼接，质量有限；宿主模型增强留接口——卡片可带 model_text 字段覆盖）。面板「内心」页灵感箱可收藏/删除。

### 11.8 冲突裁决规则（已全部落实进代码）

| 冲突 | 裁决 | 落点 |
|---|---|---|
| facet 话术 vs 世界观立场 | facet 只调表达层（热情/直言/玩笑尺度），**结构上不含立场/事实字段** | persona.facetFor 返回结构 + F 组断言 |
| 心情偏置 vs 事实完整 | 偏置只调排序、带 biased 标记，绝不过滤 | retrieval.search 偏置段 |
| 人格进化 + 世界观 + 学习三路环境影响 | 共用一本**影响总账** `data/influence.jsonl`（人格结算与信念新增都记 layer+来源），面板状态页合并展示，防多层同源叠加漂移 | state/persona/drive 记账点 |
| 梦境 vs 真实记忆 | 预演物理隔离 + unverified 永久字段 + 管线反向隔离（检索排除、巩固禁提炼） | meta.runDreams / retrieval / consolidate |
| 主动性 vs 第零原则 | 对外意图默认 ask；意图内容先过 scanner 分级（绝密拒、受控脱敏） | drive.makeIntention |
| 封存 vs 好感度/巩固/人格进化 | 封存 = 全管线隔离 + 好感度冻结 | store.isSealed 统一过滤点 |
| 信念/心智模型 vs 事实层 | 各自独立存储、全条目标 inferred/候选纪律，永不自动晋升为事实 | beliefs.jsonl / tom 校验 |
| 夜间流水线顺序 | 固定：深巩固（含人格结算）→ 世界观结算 → 学习沉淀 → 梦境预演 → 叙事更新 → 联想；`consolidation.night_pipeline` 可关后段单步 | consolidate.applyPreview |

**已知限制（如实）**：tom 自动推断、学习自动抓取、联想质量都依赖宿主模型，本体侧是记账与规则层（见第 8 节）；心情输入靠事件 affect 或手动信号，宿主不给 affect 就没有自动心情；驱动 tick 目前靠宿主/面板/MCP 主动调用（core 不自带定时器，与巩固的调度口径一致）；预期记忆的 event/topic 触发靠 tick 时传入上下文参数判定，宿主不传就只有 time 触发会响。

## 12. 事件优先级（本轮新增，设计 10.5 节）

事件在总线上有四级优先级，决定"下一个处理谁"。**一期口径：只排序，不抢占**——真抢占（检查点切换、被打断任务压注意力栈）属三期；本期落的是定级、钳制、排序与防饿死。

- **信封字段**：每条情节事件落盘带 `priority`（P0–P3），被钳制过的另带 `priority_clamped: true`。缺省定级按来源：主人消息（hand 通道的 message/user_message，或显式 `owner_message`）P1、普通器官事件 P2、浏览与人格信号类 P3、内部安全类 P0。
- **注册表上限钳制**：`organs/registry.yaml` 每条器官带 `max_priority`（逐条理由写在条目注释里）：眼/耳/鼻/皮肤 P1（报警类感知），舌/前庭与全部表达行动类 P2，浏览来源恒 P3。调用方/器官**声称**的等级超过上限即被钳到上限并打标。注意钳制管的是"声称"：主人消息的 P1 是信封层按来源做的分类（主人经手的通道本身就是主人通道），不算手的自抬——手的 P2 上限管的是它替自己声称的等级。
- **P0 红线（不是参数）**：P0 只许内部安全白名单类型（`security` / `security.*` / `guardian.alert` / `system.security`，core 内部产生）使用；外部声称 P0 一律钳到其来源上限。任何器官的 `max_priority` 也不可配成 P0（注册表自检会报错）。
- **优先队列**（`core/src/bus.js`）：`core.bus` 在事件落盘后入队，宿主/core 按 `dequeue()` 的顺序取件；驱动层 `driveTick` 新生成的意图也改走同一套排序（预期命中=high→P1、其余→P2）。排序键 = （有效等级， 入队时间）。
- **老化防饿死**：低优事件（P2/P3）每等待 `aging_hours_per_level`（默认 24h）有效等级上浮一级，封顶 P1、**永不自动变 P0**；P0/P1 不参与老化。
- **P0 去重**：同来源同类的 P0 在 `p0_dedupe_window_min`（默认 10 分钟）内合并为一条并累计 `dedupe_count`，防告警风暴刷屏。
- **通胀警告**：入队流水中 P0+P1 占比（滚动 7 天）超过 `high_ratio_alert`（默认 20%）时，总览与 `core.busStats()` 给出 `inflation_warning`——什么都标高优等于没有高优。
- **与既有机制正交（重要）**：优先级**只管处理顺序**——不管门控分数（低分事件标 P1 也不会被写进长期记忆）、不管保密分级（声称 P0 的绝密内容照样被秘密扫描拦截落不了盘）、不绕授权与安静时段（P1 级对外意图在 quiet hours 照样 queued）。插队 ≠ 免检，自测 G 组逐项验过。
- **参数**（config.yaml `event_priority` 分组，面板参数页可调）：`enabled`（关 = 队列退化 FIFO）、`aging_hours_per_level`、`p0_dedupe_window_min`、`high_ratio_alert`。
- **面板**：总览页有「事件队列」块——各级待处理数、最高待处理等级、近 7 天高优占比与通胀警告徽标，数据走总览 API 的 `event_queue` 字段。
- **MCP 不新增工具**：优先级是总线层机制，经信封 `priority` 字段与 core API（`core.bus` / `core.busStats()`）体现，MCP 的七个工具签名不变；DSH 插件未改动，宿主侧后续按队列顺序取件即可。
- **已知限制（如实）**：队列与通胀统计是**进程内**的——待处理队列不落盘，进程重启后队列清空、7 天窗口重新计数（口径近似：一期事件本体已落盘在情节流里，队列只是处理顺序的实时视图，重启后可按情节流重建，本期未做重建）；老化按入队时间计算，进程离线期间的时间也计入（事件等得久了本来就该升）；driveTick 当前的生成顺序（预期命中先于驱动意图）恰好与优先级同序，排序层主要保证后续新增意图生成器不乱序。

## 13. QQ 器官（本轮新增，一期 b）

忆枢接上 QQ：机器人用一个独立小号住在 QQ 里聊天，**脑子仍只有忆枢 core 一个**——记忆、心情、好感度、人格演化全部只在 core；QQ 侧（`packages/dsh-plugin/src/qq.ts`）是纯器官：SnowLuma/OneBot 只是传输管道，回复由 DSH 宿主 agent 生成（人格与简报由 core 编译供给，QQ 人格种子 `persona/qq-persona.seed.json` 只提供大肥鱼的身份与语气覆盖层（她是主人的 AI 女儿，管主人叫「爸爸」），冲突以 core 为准）。不装 Aurabot、不并行第二套记忆/人格。

- **接入**：插件启动时在 SnowLuma 配置目录（`qqSnowlumaConfigDir`，默认 `D:\SnowLuma\config`）发现 `onebot_<uin>.json`，解析出 WS（默认 3001，`access_token` 查询参数鉴权，断线 5s→60s 退避重连）与 HTTP 动作端点（默认 3000）。插件配置只需填主人号 `qqOwnerUin`（主号）；机器人号运行时发现，不用手填。网关没起来时器官如实显示未连接，不影响其余能力。
- **回复机制**：一个聊天 = 一个 DSH 会话（工作区找/建 → `sessionController.create` → `agent.followup` 注入 → 订阅 `session/event` 收 `assistant/message` + `turn/end`）。人格/简报经 `agent.ctx.systemPrompt.context` 挂到每个会话的 agent 上（挂不上则折叠进首轮正文）。宿主会话服务不可用时**自动降级收件箱**：消息排进 `data/qq-inbox/`，用插件工具 `qq_chats` 查看、`qq_reply` 回复——不伪造集成。连发消息先沉降（静默 2.5s、最长等 8s）合并成一轮；群聊只在被 @ 或被叫「大肥鱼/肥鱼」时回（`qqGroupPolicy: mention-only`；小名「鱼」太泛，不作触发词）。
- **入库**：白名单内的每条消息都经与 DSH 会话捕获同一条 core 写入路径（`organ: 'qq'`，秘密扫描 → 五维门控 → 人物簿记），人物按 `qq_<uin>` 建页、别名 `qq:<uin>`。注意门控照常裁决：纯闲聊短句可能被判 dropped，这是门控的设计行为，不是器官故障。机器人自己发的消息不入库；她发出的回复也不回灌记忆。
- **白名单（硬规则）**：只有名单内能跟她聊。用户白名单只管私聊资格；群白名单只管该群内的参与资格——**群成员不因此获得私聊资格**，私下找她按陌生人处理。名单外一律不理、不入库，只记被忽略台账（次数/最近时间）。主人恒在用户白名单内、不可移除。存储只有一份 `data/qq-whitelist.json`，**DSH 面板 QQ 页是唯一管理面**（两本名单增删、主人行锁定、被忽略名单一键转白）；主人私聊命令（`/白名单 加|删|列表`、`/白名单群 …`）是同一存储的快捷入口，不会分叉。
- **主人命令**（仅主人私聊）：`/状态`、`/试运行 开|关`、`/记住 <内容>`（强提示写入 core）、白名单系列。命令走控制面：不入库、不受试运行约束。
- **试运行**：回复与主动各有独立开关（默认都开）。开着时回复只写草稿到 `data/qq-dryrun.log` 并在面板 QQ 页展示，不真发；关掉才经 OneBot 真发。
- **主动聊天**：调度器（启动后 60s 首跑、每 30 分钟一轮）读 core 的 `driveView`（主动意图 / 开放环路 / 到期预期记忆），只向**主人与用户白名单成员**发起（群成员身份不算），草稿同样经宿主会话生成。参数全在 `data/qq-params.json`、面板 QQ 页统一调，**硬上限在代码层钳制**（钳制会写日志与 core 审计，手改文件同样越不过）：每日主动上限默认 **0 = 不限**（想聊就聊；填数字才是上限）、每人冷却默认 0 = 关、安静时段默认 23:00–08:00 可关（只管主动、回复不受影响）。唯一保留的人情护栏：**连续主动开口无回应上限**（默认 3 次）——对同一个人连敲 N 次没回应就不再主动，直到对方下次回复自动清零；有来有回的对话永不节流（只有真发出去的主动才计数，试运行草稿不计）。
- **待器官上线（只落参数与记账，不假装能做）**：空间说说（`qzonePostsPerDay` 默认 1、硬上限 5；`qzoneMinIntervalHours` 默认 12）与换头像间隔（`avatarChangeIntervalDays` 默认 30，0 = 从不）——面板标注「待器官上线」，实际发送动作等表达器官期验证网关扩展 API 后再接。语音通话做不了（OneBot 无通话 API）；表情包偷取/匹配、语音、生图按分期在后续器官包。
- **面板 QQ 页**（DSH 插件面板新增页签，本面板唯一的写面，端点全在令牌之后）：连接状态、机器人身份、主人号、双试运行开关、参数表单（数字带 min/max 提示）、白名单管理、被忽略台账、主动状态、最近草稿与入库消息、收件箱概览。
- **自测**：C 组新增 40+ 条断言（假传输 + 假宿主）：归一化、自消息过滤、白名单语义全套（名单外私聊/群不进管线、群成员私聊被拒、主人不可移除、命令增删落盘）、试运行草稿与真发切换、SnowLuma 配置发现、收件箱回退与 `replyInbox`、参数钳制与默认值、主动护栏全套（不限次默认、连续无回应停敲与回复复位、有来有回不节流、群成员不收主动、数字上限/冷却/安静时段）。
