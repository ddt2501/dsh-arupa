# 无相 · Arupa v3.1.2（星炬 / Pharos）全量工程审计报告

* **文档定位**：V3.X 正式发布后首轮全量代码与架构独立审计（覆盖功能实现、架构设计、代码质量、优雅程度四维）

* **审计基线**：`dsh-arupa v3.1.2`（发布快照 `530e6c5` / 开发分支 `v3-pharos @ 9407c3f`）

* **审计日期**：`2026-12-26`

* **审计署名**：`ddt2501 × Agent 助手(DeepSeek & Gemini)`

* **公开远程仓库**：`https://github.com/ddt2501/dsh-arupa`

## 0. 执行摘要与四维评分卡（Executive Scorecard）

`v3.0.0 → v3.1.2`（代号 **星炬 / Pharos**）在极短周期内完成了从「单一 DSH 宿主插件」向「1 核 4 端（DSH / AGY Desktop+CLI / 通用 MCP / 本地 Web+CLI 控制台）+ 端侧 `Selective-INT8` Arupa-JEPA 语用编码器 + 跨端主动脉搏（Heartbeat）与休眠期整理」的跨代跃迁。其在**底层安全原语（`O_NOFOLLOW` + 64 位 `(dev, ino)` 防 TOCTOU）、纯 JS Unigram Viterbi 分词与全树 SHA-256 侧载校验、Log-Euclidean SPD 低秩度量几何、以及 Study II `K_110` 实证减法哲学**上展现出极高的工程水准。

然而，在连续高频热修（`v3.0.1 → v3.1.0 → v3.1.1 → v3.1.2`）的冲刺节奏下，**「V3 纯内核（`lib/core` + `lib/ui` + `lib/agy` + `lib/mcp`）」与「V1/V2 DSH 宿主壳（`lib/index.js` + `lib/config.js` + `lib/client.js` + `lib/proactive/decide.js`）」的缝合带出现了多处静默断路与状态分裂**。最核心的矛盾在于：**研究报告与架构蓝图已定型为 V3 Pharos（`WIKI/` 三域 + `M3 + JEPA` 双塔 + `K_110 (C1 + C2b)` + NHPP `dt` 守恒脉搏），但线上默认路径在 DSH 与 MCP 两侧各自阻断了其中至少一项核心闭环。**

### 四维量化评分总览

| 审计维度 | 评分（10 分制） | 评级 | 一句话核心判词 | 
| ----- | ----- | ----- | ----- | 
| **1. 功能实现（Feature Implementation）** | **6.4 / 10** | `B-` | 算法单点扎实，但跨模块接线存在 **2 项 `P0` 级静默失明**（DSH 在 `WIKI/` 布局下种子与执念归零；MCP `recall_memory` 退化为纯字符重叠并前置截断 JEPA）及 **2 项 `P1` 级契约失真**（NHPP 被 V1 双重门控击穿、AGY 静默任务弹窗）。 | 
| **2. 架构设计（Architecture Design）** | **7.6 / 10** | `B+` | 单包多入口与 6 端口六边形内核方向正确，但跨端共享 `dataRoot` 存在**双锁互不感知（Split-Brain Locks）+ DSH 长驻内存脏覆写**，且跨端配置仅同步了 9 个核心开关中的 3 个。 | 
| **3. 代码质量（Code Quality）** | **8.1 / 10** | `A-` | 文件系统边界防御、SQLite `activeRevision` 与确定性单测质量优异；扣分项集中于 `import-graph` 漏检新门面、MCP Stdio 缺单行长度上限、`http-console` 超时/端口校验不如 MCP 严谨及少量注释路径卫生残留。 | 
| **4. 优雅程度（Elegance & Craft）** | **6.2 / 10** | `C+` | 「修修补补」痕迹集中爆发于衔接层：`client.js`（3,610 行）与 `dashboard-html.js`（2,480 行 `String.raw`）存在逾 600 行复制粘贴、`toggleJepa` 双次反相 `mutate` 补丁、Canonical UI 在 DSH 端只读残缺，以及 V1 `RUNTIME/manas-system/` 退役资产仍随生产包分发。 | 
| **综合工程健康度** | **7.1 / 10** | **`B`** | **地基硬核、主梁稳固，但跨代接线处存在「假通电」与补丁淤积；需一次约 300 行净减法的 `v3.1.3` 收口手术即可跃升至 `8.5+`。** | 

## 1. 全量审计发现分级总表（Severity-Ranked Findings）

> 分级标准：
>
> * **`P0`（阻断 / 核心承诺失效）**：宣称的核心能力在标准 V3 路径下静默失效（无报错但产出为空或退化为旧版基线）。
>
> * **`P1`（严重架构裂缝 / 数学或并发契约破坏）**：多端并发丢数据、默认配置背离实证定型、概率数学不变量被旧状态机击穿、或产生明显宿主界面污染。
>
> * **`P2`（代码质量 / 规范偏离 / 防御缺口）**：UI 动作缺失、边界资源限制缺口、架构测试盲区、测试基线漂移与路径卫生。
>
> * **`P3`（优雅度与历史技术债）**：巨石文件重复代码、退役配置与死资产打包分发。

| 编号 | 级别 | 归属维度 | 核心问题摘要 | 关键代码定位（仓库相对路径） | 
| ----- | ----- | ----- | ----- | ----- | 
| **F-01** | **`P0`** | 功能实现 | DSH 宿主硬编码传入 `vaultDir: paths.vault` 短路 `WIKI/` 解析，导致 V3 布局下潜态种子流形与执念孵化 **100% 失明** | `lib/index.js:857,1313` · `lib/latent-engine.js:198–199,1050–1052` · `lib/phases/normalize.js:38,91,126` | 
| **F-02** | **`P0`** | 功能实现 | MCP / AGY `recall_memory` 未注入 `M3` 检索器且在词面过滤 + `topK=8` + 200-token 打包后才跑 JEPA，**零词面重叠召回与命中强化双双失效** | `lib/mcp/handlers.js:745–778,818,893` · `lib/memory/recall.js:105,123–127` · `lib/memory/tools.js:168–174` | 
| **F-03** | **`P1`** | 功能实现 | Heartbeat 静默期冻结 `nhppClock` 致早间 `9h` 脉冲堆积，且串联 V1 `decide()` 的 `threshold-set` 吞掉首次点火，破坏 NHPP `dt` 守恒；`todayCount` 跨日未归零 | `lib/proactive/core.js:598,849–854,924,1114,1134,1137,1177` · `lib/proactive/decide.js:747–758` · `lib/latent/impulse.js:335` | 
| **F-04** | **`P1`** | 功能实现 | AGY Heartbeat Sidecar 对静默整理/预备同样拉起可见新会话（污染会话列表），且先落盘扣冷却无失败回滚、Windows `.cmd` 调用脆弱 | `lib/agy/deploy.js:222–268` · `lib/proactive/core.js:992,1032` | 
| **F-05** | **`P1`** | 架构设计 | 跨端共享 `dataRoot` 存在「双锁脑裂」（`plugin.owner.json` vs `.arupa-writer.lock`）+ DSH 进程级内存状态不重读磁盘，并发修改会被静默覆写 | `lib/index.js:395` · `lib/instance-lock.js` · `lib/agy/turn-lock.js:30` · `lib/latent-engine.js:244–275` | 
| **F-06** | **`P1`** | 架构设计 | 「纸面 V3 Pharos，DSH 实跑 V2 影子散文」：跨端配置仅同步 3/9 开关，默认值两极分裂；纯 V3 `CORE.md` 在默认 `'full'` 模式下被渲染为空壳导语 | `lib/index.js:449–529,779–803,1047` · `lib/config.js:73,659–680` · `lib/ui/runtime-config.js:24–32` · `lib/persona-prompt.js:142,161–201,245` | 
| **F-07** | **`P1`** | 优雅程度 / 架构 | `SPEC-CANONICAL-UI` 在 DSH 端仅实现只读快照子集（缺失事实钉住/归档与一键迁移），`toggleJepa` 采用双次反相 `mutate` 补丁并撞上 `5s` 防抖读旧值 | `lib/client.js:1510,2049–2068` · `lib/index.js:1438–1453` · `docs/SPEC-CANONICAL-UI.md` | 
| **F-08** | **`P2`** | 架构设计 / 质量 | `import-graph.test.js` 漏检 `ui/index.js` 与 `proactive/core.js` 无宿主闭包；AGY `hooks.js` 盲截前 128 条事实且未向引擎注入 `getActiveFactDocs` | `test/import-graph.test.js:178–191,228` · `lib/agy/hooks.js:256–257,267–285` | 
| **F-09** | **`P2`** | 代码质量 | MCP Stdio 缺单行长度上限；`http-console.js` 缺异步顶层兜底/超时参数/端口精确 `Host` 校验；`testBaseline` 684 vs 685 漂移；源码注释残留宿主机用户路径 | `lib/mcp/server.js:40` · `lib/ui/http-console.js:36,128` · `package.json:60` · `lib/index.js:581–582` · `lib/views.js:33` | 
| **F-10** | **`P3`** | 优雅程度 | 双端 UI 逾 600 行 3D 星图/Markdown/脱敏逻辑复制粘贴、`2,480` 行 `String.raw` HTML 缺乏编译期语法校验，以及 V1 `RUNTIME/manas-system/` 等退役资产随包分发 | `lib/client.js` (3,610L) · `lib/ui/dashboard-html.js` (2,480L) · `package.json:85` · `lib/config.js:149,541,662` | 

## 2. 维度一：功能实现深潜审计（Feature Implementation）

本节对照 `docs/RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md` 与 `CHANGELOG.md`（`v3.0.0 – v3.1.2`）交付承诺，逐条追踪真实代码执行路径。

### 2.1 `[F-01 · P0]` DSH 宿主在 V3 `WIKI/` 三域布局下潜态流形与执念孵化 100% 失明

* **现象与影响**：当用户在 V3 下新建人格（仅生成 `IDENTITY/CORE.md` + `WIKI/`）或执行 `arupa migrate` 完成 V2 → V3 零损迁移（原 `VAULT/` 归档迁出，`WIKI/` 成为唯一激活白盒目录）后，在 DSH 宿主内：

  1. 潜态引擎 `seedManifold.seedCount` 恒为 **`0`**，`priorField` 退化为零向量；

  2. 3D 星炬观星台外环记忆星点恒为 **`0`**，`C1` 潜态无声联想（`illuminatedSeeds`）恒为空；

  3. `M3` 检索器的 Wiki 桥接语料（`seedDocs`）恒为空；

  4. **跨端四态执念（Obsession）在 DSH 端永远无法孵化**——因为 `lib/latent-engine.js:1050–1052` 中 `stepObsessionOnTurn` 的 `anchorCue` 取自 `res.signals.illuminatedSeeds[0]?.label`，种子流形为空时 `anchorCue` 恒为空串，状态机永久锁死在 `dormant`。

* **精确根因链路**：

  1. `lib/paths.js` 中 `paths.vault` 始终返回字符串 `<dataRoot>/VAULT`（即便该目录在 V3 下并不存在）；

  2. `lib/latent-engine.js:198–199` 为兼容测试注入写了：

     ```
     const explicitVaultDir = typeof opts.vaultDir === 'string' && opts.vaultDir ? opts.vaultDir : ''
     const getSeedRootDir = () => (explicitVaultDir || resolveActiveWikiLayout(paths).rootDir || '')
     
     ```

  3. 而 DSH 入口 `lib/index.js:857` 在创建 `createLatentRuntime` 时无条件显式传入了 `vaultDir: paths.vault`！非空字符串 `explicitVaultDir` 直接短路了 `resolveActiveWikiLayout(paths)`，导致引擎死盯不存在的 `<dataRoot>/VAULT`；

  4. 同样的 V2 硬编码还残留在 `lib/index.js:1313`（`readVaultSeedDocs(paths.vault)` 构建 `M3` 检索器种子）以及 `lib/phases/normalize.js:38,90–91,126`（后台 `normalize` 阶段仍写死遍历 `paths.vault` 下的 `01-IDENTITY..05-PROJECTS` 与 `08-LOGS.md`，对 V3 `WIKI/` 完全空转）。

* **最小修复方案**：

  * 在 `lib/index.js:857` 移除 `vaultDir: paths.vault`（交由 `createLatentEngine` 内部 `resolveActiveWikiLayout(paths)` 动态解析 `WIKI/` → `VAULT/` 回退）；

  * 在 `lib/index.js:1313` 改为 `readVaultSeedDocs(resolveActiveWikiLayout(paths).rootDir)`；

  * 在 `lib/latent-engine.js:198–199` 增加防御：仅当 `opts.vaultDir` 显式传入且非默认失效路径（或 `existsSync(explicitVaultDir)` 为真，抑或 `paths` 未提供）时才覆盖 `resolveActiveWikiLayout(paths)`；

  * 将 `lib/phases/normalize.js` 升级为感知 `resolveActiveWikiLayout(paths)` 的 V3/V2 双兼容目录映射。

### 2.2 `[F-02 · P0]` MCP / AGY 端 `recall_memory` 的 `M3 + JEPA` 双塔与命中强化失效

* **现象与影响**：架构规范宣称全端统一采用 Study II 胜出的 **`M3 (BM25 + IDF² Term-RI) + Arupa-JEPA Selective-INT8` 双塔混合召回**，核心卖点是在词面零重叠场景（如 `NaturalConv` 语用接话，`Hit@10 = 0.3600`）精准召回记忆。但实际审计 `lib/mcp/handlers.js:745–778` 与 `lib/memory/recall.js:105–131` 发现五重断路：

  1. **`M3` 完全缺席 MCP `recall_memory`**：`lib/mcp/handlers.js:745` 调用 `recallMemories(store, query, { maxTokens, deep, reinforceHits: false })` 时**未传入 `retriever`**，`lib/memory/recall.js:105` 默认回退到 `new LexicalRetriever()`（纯字符 bigram / 字面重叠 `charOverlap`），既无 BM25 也无 Term-RI；

  2. **前置词面硬过滤直接杀死零重叠候选**：`lib/memory/recall.js:123–125` 在返回前先执行 `.filter((f) => (f.sim ?? 0) > 0 || f.r >= R_THRESHOLD)`（`R_THRESHOLD = 0.5`）、按词面分排序 `.slice(0, topK)`（`topK = 8`），再经 `packGists` 截断到 `maxTokens = 200`（通常仅剩 3–5 条）。`handlers.js:750–763` 居然只对这 **3–5 条已经通过词面筛选的残余 `res.hits`** 做 JEPA 余弦重排！任何词面零重叠（`sim === 0`）且历经一次衰减（`r < 0.5`）的真实相关记忆在进入 JEPA 前已被 100% 淘汰。即便在 DSH 端（`lib/memory/tools.js:168–174`），`onCandidates` 拿到的也是 `recall.js:123–125` 词面过滤 + `topK = 8` 截断后的窄池，同样压制了 JEPA 的跨话题召回半径；

  3. **循环内重复编码 `query`（`2N` 次 ONNX 前向）**：`handlers.js:756` 在 `for (const h of res.hits)` 内逐条调用 `pragmaticEncoder.cosineScore(query, target)`，每次都重新跑一遍分词 + ONNX 编码 `query`，违背单次 `encodeQuery(query)` 向量复用的 `6.76 ms` 延迟预算；

  4. **MCP 端 `recall_count` 永久为 `0`**：`handlers.js:745` 传了 `reinforceHits: false`，随后整段函数结束都**漏掉了 `store.reinforceById(hitIds)`**（对比 DSH `lib/memory/tools.js` 在重排后显式写库强化），导致纯 AGY / MCP 用户的记忆永远得不到召回强化，7 天半衰期定时衰减会无差别把高频使用记忆一并淡出；

  5. **MCP 写路径未加写锁且未生成 `ctx_sig`**：`handlers.js:818`（`memory_remember`）与 `handlers.js:893`（`memory_revise`）既未包裹 `withArupaWriterLock(paths.state, ...)`，也从未编码写入 128B INT8 `ctx_sig`（`M4` 上下文重现签名列在 MCP 写入的记忆上恒为 `NULL`），且 `handlers.js:775` 手写拼接覆盖了 `packGists` 原本的实体标签与 `due_at` 格式化。

* **最小修复方案**：

  * 下沉统一的 `recallMemoriesDualTower(store, query, { paths, pragmaticEncoder, latentEngine, maxTokens, deep, reinforce })` 至 `lib/memory/` 纯核心层：先用 `M3` 对全量活跃事实打分，同时若 `pragmaticEncoder` 就绪则仅执行 **1 次** `encodeQuery(query)`，在完整活跃事实池（或 `M3 top-64 ∪ recency/pinned` 宽池，彻底移除前置 `sim > 0` 硬门槛对双塔路径的截断）上完成 `BM25/Term-RI + JEPA` 双塔融合，再统一走 `packGists` 预算装箱与**加锁 `store.reinforceById`**；DSH `tools.js` 与 MCP `handlers.js` 共用同一函数。

### 2.3 `[F-03 · P1]` Heartbeat 的 NHPP `dt` 采样守恒被双重破坏，且 `todayCount` 跨日失真

* **数学契约回顾**：非齐次泊松过程（NHPP）的核心优势是**轮询间隔无关性（`dt` Poll-Rate Invariance）**——无论宿主每 5 分钟还是每 30 分钟唤醒一次，`pFire = 1 - exp(-λ(t) · dt)` 在积分意义下保持恒定点火概率。

* **两处反向失真**：

  1. **夜间静默期冻结时钟 → 早间 `9h` 积分爆炸**：`lib/proactive/core.js:849` 在 `inQuietHours`（默认 `23:00–08:00`）时直接 `return`，**未推进 `state.crossHost.nhppClock.lastEvalMs`**。次日 `08:01` 首次心跳执行 `computeElapsedNhppDtHours`（`core.js:854`，上限 `MAX_DT_HOURS = 12`）时，会将整晚 `~9.0h` 的静默期长度作为单步 `dtPollHours` 代入 `1 - exp(-λ(08:01) · 9.0)`（`lib/latent/impulse.js:335`）。数学上，静默期 $\lambda(t) \equiv 0$，积分 $\int_{23:00}^{08:01} \lambda(u)\,du$ 只应累计 `08:00–08:01` 的 `1 min`，绝不应把早间瞬时强度乘上夜间 9 小时！

  2. **串联 V1 `decide()` `threshold-set` 门控 → 首次 NHPP 点火必被吞没**：当 NHPP 真实点火（`nhpp.ignited === true`）后，`core.js:924` 又调用了 V1 遗留的 `decide()`（`lib/proactive/decide.js:747–758`）。在 `decide.js` 中，只要 `state.nextEligibleAt == null`（初始状态，以及每次 `commitProactiveSpeak` `core.js:1137` 将 `state.nextEligibleAt = null` 重置之后），`decide()` **即便发现沉默时长早已远超阈值，也会无条件先写入 `nextEligibleAt` 并返回 `{ shouldSpeak: false, reason: 'threshold-set' }`**！这意味着每次发言重置后，NHPP 的第一次合法点火 100% 被丢弃；同时 `recordProactiveHumanTurn`（`core.js:598`）未清理过期的 `nextEligibleAt`。

  3. **`todayCount` 跨零点未校验日期**：`commitProactiveSpeak`（`core.js:1114,1134`）与 `getProactiveStatusView`（`core.js:1177`）直接读取/累加 `state.todayCount`，未校验 `state.energyDate === localDate(nowMs)`。若当日尚未跑过 `decide()` 内的跨日重置分支，UI 状态栏与提交上限检查会沿用昨日甚至前日的 `todayCount`。

### 2.4 `[F-04 · P1]` AGY Heartbeat Sidecar 静默任务弹窗、无回滚扣冷却与 Windows 脆弱性

* `lib/agy/deploy.js:264` 生成的 `run-gate.mjs` 对所有 `tick.triggered` 动作一律执行：

  ```
  spawnSync('agentapi', ['new-conversation', '--model=flash', '--', payload.prompt], ...)
  
  ```

  当动作是 `silent_prep`（执念后台预备）或 `silent_consolidate`（休眠期静默整理，契约要求 `notify: false, routing: 'silent'`）时，`new-conversation` 仍会在用户的 AGY Desktop 左侧会话栏创建一条真实可见、最终只回复 `"NO_REPLY"` 的新对话线程，直接违背「零打扰休眠整理」体验。

* `lib/proactive/core.js:992,1032` 在 `evaluateHeartbeatTick` 内部（即 `agentapi` 尚未启动前）就已将 `markObsessionPrepAttempt` 与 `lastConsolidateAtMs = nowMs`（`6h` 冷却）写入磁盘。一旦 `agentapi` 调用失败（例如 Windows 下 `spawnSync('agentapi', ...)` 未设 `shell` 解析 `.cmd` shim 抛 `ENOENT`，或网络超时），冷却与预备额度即被永久吞没且无回滚（尽管 `ackSleepConsolidation` 已存在，冷却却在 `eval` 阶段提前扣除了）。

* `isAnyConversationRunning`（`deploy.js:222–250`）硬编码 `http://` 且仅取 `pageSize: 10`，网络或 TLS 异常时 `catch { return false }`（fail-open），在用户活跃长会话排在第 10 条之外或 HTTPS 端点下可能误闯入并发触发。

## 3. 维度二：架构设计深潜审计（Architecture Design）

### 3.1 架构演进肯定：单包多入口与六边形端口抽离

`package.json` 通过 `.`（DSH 插件入口）、`./client`（DSH 前端面板）、`./core`（零宿主纯内核）、`./mcp`（零外部依赖 Stdio/HTTP MCP 服务）与 `bin/arupa.mjs` 实现了**单包四态分发**；`lib/ports/` 抽离的 `PragmaticEncoderPort`、`TurnGatePort` 等接口让 `147.19 MB` ONNX 侧载包成为纯可选增强（缺失或手动关闭时毫秒级无损回退 `M3`），资源节俭度（Zero-VRAM、4T CPU `P50 = 6.76 ms`、主包无原生 C++ 编译依赖）完全契合端侧伴随定位。

### 3.2 `[F-05 · P1]` 跨宿主共享 `dataRoot` 的「双锁脑裂」与长驻内存覆写

V3 的核心架构卖点之一是「同一人格 `dataRoot` 可同时或交替接入 DSH、AGY、MCP 客户端与 `arupa ui` 本地控制台」。但当前并发控制层存在两套彼此失联的锁协议与两种截然相反的状态生命周期：

| 维度 | DSH 宿主（`lib/index.js`） | AGY / MCP / `arupa ui` / CLI（`lib/agy/` · `lib/ui/`） | 并发后果 | 
| ----- | ----- | ----- | ----- | 
| **互斥锁文件** | `<stateDir>/plugin.owner.json`（`lib/instance-lock.js`） | `<stateDir>/.arupa-writer.lock`（`lib/agy/turn-lock.js:30`） | **两套锁互不检查**，双端可同时进入临界区写盘 | 
| **潜态/执念状态模型** | 启动时读盘一次，**全生命周期驻留进程内存**，每轮对话直接把内存对象序列化覆盖写盘 | 短生命周期按轮 `stat(mtime)` / 读盘 → 演化 → 原子重命名落盘 | 用户在 AGY 对话或在 `arupa ui` 点击「一键起念 / 重置潜态」后，DSH 下一轮对话**直接用旧内存覆盖磁盘**，外部变更人间蒸发 | 
| **主动脉搏真源** | 优先读写宿主 `storageDomain`，本地文件仅作镜像 | 唯一读写 `<stateDir>/proactive.json` | 跨端冷却与 `todayCount` 账本分叉 | 

* **根因诊断**：这是典型的「长驻进程模型（V1/V2 DSH）」向「多进程共享文件模型（V3 Cross-Host）」演进未走完的半程状态。

* **架构收敛建议**：

  1. 废弃双锁并立，统一收敛至 `turn-lock.js` 的 `.arupa-writer.lock`（`plugin.owner.json` 仅保留同宿主防双开租约语义，所有磁盘状态写操作必须经过 `withArupaWriterLock`）；

  2. 在 `lib/latent-engine.js` 的写前与读前加入轻量级磁盘 `(mtimeMs, size)` 或单调 `generation` 戳比对：若检测到外部进程更新了 `latent-state.json` / `latent-obsession.json` / `latent-utterances.json`，立即热重载合并后再步进，消除长驻进程脏写。

### 3.3 `[F-06 · P1]` 「纸面 V3 Pharos `K_110`，DSH 实跑 V2 影子散文」——跨端配置与人格注入分裂

对比 `lib/ui/runtime-config.js`（AGY / MCP / `arupa ui` / CLI 真源）与 `lib/config.js` + `lib/index.js`（DSH 真源），同一套代码库在两个宿主上跑出了**完全相反的默认架构**：

| 核心运行参数 | AGY / MCP / `arupa ui` 默认值 | DSH 默认值（`lib/config.js`） | `arupa-ui-config.json` 是否双向同步？ | 
| ----- | ----- | ----- | ----- | 
| `latent.mode` | `'active'`（`runtime-config.js:24`） | **`'shadow'`**（`config.js:660`，仅算不注入！） | **否（未同步！）** | 
| `C1` `associativePriming` | `true` | **`false`** | **否（未同步！）** | 
| `C2` `selfUtteranceSeeds` | `true` | **`false`** | **否（未同步！）** | 
| `C2b` `includeUtterancePrompt` (`Q→A`) | 硬编码 `true`（`agy/hooks.js:374`） | **`false`**（`config.js:668`，跑的是已被淘汰的 `C2a` 纯答句！） | **否（`runtime-config` 甚至无此字段）** | 
| `M3` `semanticBridge` (`Term-RI`) | `true` | **`false`** | **否（未同步！）** | 
| `M4` `contextReinstatement` | `true` | **`false`** | **否（未同步！）** | 
| `nonlinearDynamics` / `sedimentEnabled` | `true` / `true` | `false` / `false` | **否（未同步！）** | 
| `latent.obsessionEnabled` | `true` | `true` | 是（`lib/index.js:474–529` 仅同步此 3 项） | 
| `proactive.enabled` / `jepa.enabled` | `true` / `true` | `false` / `true` | 是 | 
| 人格提示词模式 `promptMode` | 仅读 `IDENTITY/CORE.md`（\~130 字） | **`'full'`**（`config.js:73`，注入 \~2,400 字 V1 `SOUL/IDENTITY` 散文） | 否 | 

更隐蔽的连锁缺陷位于 **`lib/persona-prompt.js:142,161–201,245`**：

* 当一个纯正的 V3 人格目录（例如通过 `genesis_persona` 初始化，只有 `IDENTITY/CORE.md`，没有任何 V1 的 `SOUL.md` / `IDENTITY.md`）在 DSH 默认 `promptMode = 'full'` 下运行时：

  1. `loadPersonaFiles` 因 `ident.core` 非空判定 `loaded = true`；

  2. 但 `renderPersonaSection` 的 `'full'` 分支（`lines 185–201`）只拼接 `ident.soul`、`ident.identity`、`ident.user`、`ident.relationship`，**唯独漏掉了 `ident.core` 回退**！

  3. 结果系统提示词被塞入了一段指向不存在文件的空壳文本（声称人格定义在 `SOUL.md / PERSONA.md` 中，下方内容却为空），真正的 `IDENTITY/CORE.md` 反而一字未进！

* 此外，`lib/index.js:1047` 用启动期一次性 `if (readEffectiveProactiveEnabled())` 包裹了整个主动脉搏模块的挂载：只要 DSH 启动瞬间 `proactive.enabled` 为 `false`（而 DSH 默认恰为 `false`！），即便用户随后在 `arupa ui` 或 DSH 设置页将其打开，在重启宿主前主动脉搏永远不会工作。

### 3.4 `[F-08 · P2]` 架构依赖护栏盲区与 AGY 语义桥饥饿

1. **`test/import-graph.test.js` 漏检 V3.1 核心新模块**：`entryRoots`（`line 228`）校验「传递闭包零 DSH SDK 依赖」时未纳入 `ui/index.js` 与 `proactive/core.js`，门面检查（`lines 178–191`）也未覆盖这两个 V3.1 新增子系统。一旦后续有人在 `lib/ui/` 或 `lib/proactive/core.js` 误引宿主模块，现有架构单测不会报警。

2. **AGY Hook 的 Term-RI 事实词表饥饿**：`lib/agy/hooks.js:256–257` 中 `loadReadonlyFactCandidates` 在没有任何 query 参与的情况下直接 `store.listGists().slice(0, 128)`，当事实库超过 128 条时较早的重要事实直接被盲裁；同时 `buildEngineForAgy`（`line 267`）未传入 `getActiveFactDocs`（对比 DSH `lib/index.js:858` 传入了 `store.listActiveGistTexts`），导致 AGY 端潜态引擎构建 `Term-RI` 共现矩阵时完全丢失了 SQLite 事实库的词汇桥接能力。

## 4. 维度三：代码质量深潜审计（Code Quality）

### 4.1 值得肯定的高水准工程亮点（Engineering Highlights）

审计不能只挑刺不识货。`v3.1.2` 在以下四个底层模块的工程实现干净、克制且极具参考价值：

1. **零依赖系统级防 TOCTOU 与符号链接防御（`lib/mcp/security.js` · `lib/agy/turn-lock.js`）**：
   同时使用 `O_NOFOLLOW` 打开文件描述符，并对路径与已打开 `fd` 执行 `bigint: true` 的 64 位 `(dev, ino)` 恒等复核；锁释放采用随机 `nonce` 校验，彻底消除了跨进程抢锁误删与软硬链接越界读取风险。

2. **纯 JS SentencePiece Unigram Viterbi + 全树 SHA-256 原子侧载（`lib/ports/unigram-tokenizer.js` · `lib/ui/jepa-installer.js`）**：
   仅用 `360` 行零依赖 JS 复现了与 Python `sentencepiece` 严格对齐的 Viterbi 最优切分，且分词器加载时在同一 `fd` 上核验 SHA-256；`jepa-installer.js` 先在同级临时 staging 目录完成全文件树哈希与分词器自检，通过后才原子切换目录，杜绝半残模型包污染运行态。

3. **SQLite FTS5 触发器变更计数精确补偿（`lib/memory/store.js:474`）**：
   `activeRevision()` 通过 `${getDataVersion()}:${contentRevision}:${getTotalChanges() - nonContentDelta}` 巧妙剥离了 FTS5 影子表写入与纯 `recall_count` 更新带来的伪缓存失效，结合强制 `quote + source_ref` 原话溯源与软修订链，数据层可靠性极高。

4. **潜态流形的数学守恒与单向只读显影透镜（`lib/latent/metric.js` · `lib/latent/lens.js`）**：
   Rank-8 度量采用 Arsigny Log-Euclidean SPD 李代数参数化 `w = expm1(η)` 与双遍 Modified Gram-Schmidt 正交化，数值稳定性极佳；`lens.js` 严格区分认识论不确定性（`turnCount <= 3` 样本不足留白）与偶然不确定性（高张力流变），坚守「单向给人看、零分数回流 LLM」的哲学红线。

### 4.2 `[F-09 · P2]` 协议边界防御缺口、测试基线漂移与公开仓路径卫生

1. **MCP Stdio 缺少单行输入字节上限（`lib/mcp/server.js:40`）**：
   HTTP 传输层严谨地设置了 `MAX_BODY_BYTES = 1 MiB` 与 `headersTimeout = 10_000`（`server.js:155`），但 Stdio 传输层直接使用 `readline.createInterface({ input, crlfDelay: Infinity })`，在收到换行符前会无上限缓冲单行流，异常客户端发送无换行超大负载可触发 V8 OOM。建议手写带 `MAX_STDIO_LINE_BYTES`（如 `2 MiB`）的分块换行扫描器替代裸 `readline`。

2. **本地 Web 控制台 HTTP 加固弱于 MCP HTTP（`lib/ui/http-console.js:36–43,128`）**：

   * `createServer(async (req, res) => { ... })`（`line 128`）回调顶层无 `try / catch`，若未来任一分支抛出未捕获异常会导致挂起或进程未处理拒绝；

   * 未像 `lib/mcp/server.js:155` 那样设置 `headersTimeout`、`requestTimeout` 与 `maxConnections`；

   * `extractHostName`（`line 36`）直接剥离端口只校验主机名属于 `127.0.0.1 / ::1 / localhost`，未像 `mcp/server.js` 那样精确锁定 `host:${boundPort}`（同机其他端口上的页面在特定浏览器策略下构造请求时少一层端口级绑定校验）。

3. **测试基线计数漂移（`package.json:60` vs `scripts/check-baseline.mjs`）**：
   `package.json` 中 `"testBaseline": { "tests": 684, "pass": 684 }` 已落后于真实测试数 **`685`**；因 `check-baseline.mjs` 采用 `>=` 比较，新增单测后未同步更新 `package.json`，导致若有 1 条旧测试被意外静默跳过（退回 `684`），门禁仍会误判绿灯通过。应改为严格相等 `===`（或显式扣除已知平台 skip 项）。

4. **公开源码注释与辅助脚本残留宿主机绝对路径**：
   全仓扫描发现以下公开跟踪文件在注释或开发脚本中硬编码了开发者本机 Windows 用户目录 `C:\Users\<local-user>\...`：

   * `lib/index.js:581–582`（随 npm 发布包分发）

   * `lib/views.js:33`（随 npm 发布包分发）

   * `scripts/vendor-deps.ps1:47`

   * `test/views-home-alignment.test.js:4–5`

   * `archive/legacy-scripts/test-domain-service-access.mjs:24–97`（存在于 `v3-pharos` 分支）
     虽不构成凭据泄漏，但作为公开发布的通用基础设施包，应统一替换为 `C:\Users\<user>\...` 或 `$HOME/...`。

## 5. 维度四：优雅程度深潜审计（Elegance & Craft —— 解剖「修修补补」的补丁疤痕）

Arupa 的灵魂是**涂抹书写（*sous rature*）与 `K_110` 实证减法**——凡不能在盲评中证明正边际贡献的复杂度一律砍除。但审视 `v3.0.1 → v3.1.2` 的代码形态，核心算法层虽然极简，**外围宿主适配与 UI 层却堆叠了明显的应急补丁与历史包袱**。

### 5.1 `[F-07 · P1]` Canonical UI Spec v1.0 的名实落差与「双次反相 `mutate`」补丁疤痕

1. **规范声称全端对齐，DSH 端实为「只读快照残缺版」**：
   `docs/SPEC-CANONICAL-UI.md` 将 **4 页签 + 10 项标准动作**定为跨端唯一 UI 契约。AGY MCP App 与 `arupa ui` 通过 `lib/ui/view-model.js` 完整实现了全部 10 项动作；但 DSH `lib/client.js`（`3,610` 行）受限于只读静态 JSON 视图文件（`views/{facts,presence,wiki,personas}.json`，每 10 分钟或防抖刷新），**直接缺失了 Tab 2 SQLite 事实的交互式钉住/取消钉住（`toggle_pin`）与归档（`archive_fact`）按钮，以及 Tab 4 的 V2→V3 迁移预检与执行动作（`plan_migration` / `apply_migration`）**。此外，CLI 菜单 `lib/ui/cli-menu.js:132–147` 虽支持 `p` 键 `toggle_pin`，也遗漏了 `archive_fact` 键位绑定。

2. **`toggleJepa` 的双次反相 `mutate` 补丁与 `5,000 ms` 防抖竞态（`lib/client.js:2049–2068`）**：
   为了强制触发宿主配置变更监听，`client.js:2058–2060` 写出了极具「深夜抢修」特征的连敲两次反相写入：

   ```
   await form.mutate([{ op: 'set', path: ['jepa', 'enabled'], value: !nextOn }], form.getSnapshot().revision)
   const ok = await form.mutate([{ op: 'set', path: ['jepa', 'enabled'], value: Boolean(nextOn) }], form.getSnapshot().revision)
   
   ```

   不仅每次点击触发两轮宿主配置回调与磁盘 I/O，紧接着第 `2064` 行立刻调用 `const pvNext = await loadPresenceView(props.ctx)` 试图刷新胶囊状态——殊不知后端 `lib/index.js:1438–1453` 的 `schedulePresenceView` 挂着 **`5,000 ms` 的防抖定时器**！`2064` 行读到的 100% 是 5 秒前未更新的旧 `presence.json`，只能靠前端本地 `draft` 状态硬撑假象，一旦页面重挂载在 5 秒窗口内就会闪回旧状态。

### 5.2 `[F-10 · P3]` 千行巨石文件、双端前端复制粘贴与退役僵尸资产

1. **逾 600 行前端核心逻辑双份拷贝**：
   `lib/client.js`（`3,610` 行，`178.6 KB`）与 `lib/ui/dashboard-html.js`（`2,480` 行，`109.7 KB`）各自独立维护了一套 3D Canvas 潜态星图投影与粒子渲染器、一套轻量 Markdown AST 渲染器、以及逐字重复的 `redactDisplayText` 隐私脱敏正则与中文化轴标签映射表。任何视觉微调或脱敏规则增补都必须人工改两遍，极易再次撕裂。

2. **`2,480` 行裸 `String.raw` 内联 HTML/CSS/JS 模板的脆弱性**：
   `lib/ui/dashboard-html.js:21` 用单个 `String.raw` 字符串包裹整套内联 `<script>`，既无独立 `.js` 模块语法高亮/静态检查，又容易在反斜杠、正则字面量或 `</script>` 闭合序列上踩坑（`v3.1.1` 已真实发生过一次因正则转义导致的面板白屏事故）。哪怕保持零构建依赖，也完全可以将纯前端渲染脚本独立为静态 `.js` 资源文件，在单测中用 `new vm.Script(clientJsSource)` 做毫秒级编译期语法门禁。

3. **巨石文件群（Monolith Sprawl）**：
   全仓前 7 大文件合计超过 **`14,000` 行**（`lib/client.js` 3,610L、`lib/ui/dashboard-html.js` 2,480L、`lib/index.js` 2,025L、`lib/latent-engine.js` 1,799L、`lib/proactive/index.js` \~1,600L、`lib/proactive/core.js` 1,326L、`lib/mcp/handlers.js` 1,261L）。其中 `lib/index.js` 同时承担配置 schema 桥接、双配置同步、实例锁、潜态组装、视图快照写出、工具挂载与生命周期清理七重职责。

4. **违背减法哲学的退役僵尸资产随包分发**：

   * `package.json:85` 的 `files` 发布白名单依然包含整个 **`RUNTIME/manas-system/`** 目录（15 个 V1 时代快照 SOP、末那识六问提示词与 `prompts/snapshot.txt` 遗产文件），白白打进每一个用户的 npm 安装包；

   * `lib/config.js` 仍保留了已在 V3 退役或被实证证伪的 `jitrlEnabled`（`line 149`）、`memory.recallCredit`（`line 541`）、`latent.suppressProseSnapshot`（`line 662`）等开关及 `lib/core/recall-credit.js`、`lib/core/snapshot-digest.js`，让新阅读源码的贡献者难以分辨哪些机制仍在生效、哪些早已断电。

## 6. 分阶段整改路线图（Prioritized Remediation Roadmap）

建议按「先止血通电（`v3.1.3`）→ 再统一锁与配置契约（`v3.1.4`）→ 最后瘦身去重（`v3.2.0`）」三步推进，每一步均可独立发版并由回归单测锁定：

### Phase 1 · `v3.1.3` 核心断路止血包（预计改动 \~180 行，全部集中于 `P0` + 高危 `P1`）

1. **打通 DSH `WIKI/` 潜态种子与执念闭环（修复 `F-01`）**：

   * 删除 `lib/index.js:857` 的 `vaultDir: paths.vault`，并将 `lib/index.js:1313` 切换为 `resolveActiveWikiLayout(paths).rootDir`；

   * `lib/latent-engine.js:198–199` 仅在显式注入目录真实存在或无 `paths` 时才优先于 `resolveActiveWikiLayout(paths)`；

   * `lib/phases/normalize.js` 适配 V3 `WIKI/` 目录结构；补齐「V2→V3 迁移后 DSH `seedCount > 0` 且执念可正常从 `dormant` 步进至 `incubating`」集成单测。

2. **下沉 `M3 + JEPA` 真双塔召回并恢复 MCP 命中强化（修复 `F-02`）**：

   * 在 `lib/memory/recall.js`（或新增 `lib/memory/dual-tower.js`）统一实现：`M3` 宽池检索 + 单次 `encodeQuery` 的 JEPA 全池/宽池融合（取消双塔路径上的前置 `sim > 0` 词面淘汰）+ `packGists` 标准装箱 + `withArupaWriterLock` 保护下的 `store.reinforceById`；

   * MCP `memory_remember` / `memory_revise` 补齐 `withArupaWriterLock` 与可选 `ctx_sig` 编码落盘；

   * AGY `lib/agy/hooks.js` 接入 `store.listActiveGistTexts` 赋能 Term-RI，并用查询相关检索替代 `.slice(0, 128)` 盲截（修复 `F-08`）。

3. **修复 NHPP 时钟与双重门控冲突 + 跨日 `todayCount`（修复 `F-03`）**：

   * `quietHours` 提前返回前同步推进 `nhppClock.lastEvalMs = nowMs`（静默期 $\lambda = 0$ 不攒时长）；

   * NHPP 点火路径不再被 `decide()` 的首次 `nextEligibleAt == null -> threshold-set` 空挡吞没；提取纯函数 `readEffectiveTodayCount(state, nowMs)` 统一在 `getProactiveStatusView` 与 `commitProactiveSpeak` 跨日归零。

### Phase 2 · `v3.1.4` 跨端一致性与静默脉搏收口（修复 `F-04`、`F-05`、`F-06`、`F-09`）

1. **统一跨端写锁与潜态 `mtime` 热重载（修复 `F-05`）**：

   * DSH 写状态统一走 `.arupa-writer.lock`，`latent-engine` 在步进前校验磁盘文件 `mtimeMs` / `generation`，消除共享 `dataRoot` 内存脏覆写。

2. **全量 9 项开关双向同步与 V3 默认值对齐（修复 `F-06`）**：

   * 将 `arupa-ui-config.json` 升级为全部潜态/诊断/脉搏开关（含 `latent.mode`、`C1`、`C2b includeUtterancePrompt: true`、`M3`、`M4`）的唯一跨端真源；

   * 修复 `lib/persona-prompt.js` 在纯 V3 `IDENTITY/CORE.md` 下 `'full'` 模式漏渲染 `ident.core` 的空壳 bug，并将 V3 布局默认对齐到 `CORE.md` + `active` + `K_110`；

   * `lib/index.js:1047` 改为无条件挂载主动脉搏控制器、由运行时 `getPaused()` 动态门控，支持免重启热开关。

3. **AGY 静默整理零弹窗与事务回滚 + 安全护栏补齐（修复 `F-04`、`F-08`、`F-09`）**：

   * `silent_prep` 与 `silent_consolidate` 改为进程内无 LLM 确定性整理或仅在下次用户真实会话空闲钩子捎带，不再调用 `agentapi new-conversation` 制造可见 `"NO_REPLY"` 会话；外部触发改为执行成功后再 `ack` 扣减冷却，并修复 Windows `agentapi.cmd` 解析；

   * `test/import-graph.test.js` 补入 `ui/index.js` 与 `proactive/core.js`；`mcp/server.js` 补齐 Stdio 单行 `2 MiB` 上限；`http-console.js` 补齐 `try/catch`、超时与 `host:port` 精确校验；同步 `package.json` `testBaseline` 为 `685` 并改为严格相等校验；清理 4 处源码/脚本注释中的本机用户名路径。

### Phase 3 · `v3.2.0` UI 契约真统一与减法瘦身（修复 `F-07`、`F-10`）

1. **抽取共享纯前端内核 `lib/ui/shared-presenter.js`**：

   * 将 3D Canvas 星图算法、Markdown 轻量解析器、脱敏与轴文案映射抽为单一无依赖 ES 模块：Node / DSH `client.js` 直接 `import`，`http-console` / MCP App 通过编译期拼接或独立 `<script>` 注入，并在测试套件中用 `new vm.Script()` 做静态语法校验，一次性砍掉 \~600 行重复代码与 `String.raw` 盲写白屏隐患。

2. **补齐 DSH Canonical UI 交互闭环并消除双次 `mutate`**：

   * 开关变更时在 `lib/index.js` 立即同步 flush `presence.json`（跳过 `5,000 ms` 常规轮次防抖），删除 `client.js:2058` 的反相预写 hack；通过轻量配置指令通道或宿主 action 桥补齐 DSH 端事实钉住/归档与 V2→V3 迁移触发（或如实更新 `SPEC-CANONICAL-UI.md` 标注宿主受限能力矩阵）。

3. **彻底清退 V1 退役资产**：

   * 从 `package.json` `files` 移除 `RUNTIME/manas-system/` 并归档至开发仓 `archive/`，清理 `lib/config.js` 与 `lib/core/` 中不再参与 V3 数据流的 `jitrl` / `snapshot` / `recallCredit` 遗产代码，让代码库与 `PHILOSOPHY.md` 的四道删改线真正知行合一。

## 附录：审计核验环境与方法说明

* **静态全量走查**：覆盖 `package.json`、`bin/`（2 个 CLI/Hook 入口）、`lib/`（全部核心域：`core`、`index`、`client`、`config`、`paths`、`latent-engine`、`latent/*`、`memory/*`、`proactive/*`、`mcp/*`、`agy/*`、`ui/*`、`ports/*`、`wiki/*`、`lint/*`、`phases/*`、`migrate`、`persona-prompt`、`presence`、`views`）及 `test/` 契约护栏套件。

* **动态测试核验**：

  * `node scripts/test-client-page.mjs`：**`37 / 37 PASS`**（DSH 客户端组件树渲染与契约校验全绿）；

  * 全量单测基线核对：实际注册测试用例 **`685`** 条（较 `package.json` `testBaseline = 684` 多 1 条向上漂移）。

* **一致性交叉核验**：逐项比对 `docs/RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md`、`docs/PLAN-V3.0-PHAROS-ARCHITECTURE.md`、`docs/SPEC-CANONICAL-UI.md`、`CHANGELOG.md` 的公开技术声明与运行时真实分支走向。