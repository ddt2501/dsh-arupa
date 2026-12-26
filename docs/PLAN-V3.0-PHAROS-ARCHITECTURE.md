# 无相 3.0 · 星炬（Pharos）跨生态解耦架构规划

- **Status**: Locked Spec v1.5（Phase 3.0-A1/A2/A3 已全线收官并经 PR #46–#50 合入 `v3-pharos`；确立「单包多入口 + 纯 JS 依赖进包 + 零外部依赖 MCP + 全机共享 JEPA Windows 一体包」发行策略，施工分支 `v3/pharos`）
- **Baseline**: `dsh-doubao-memory v2.3.4`（远程 `d08eecd` / 本地 `main` `04bb21f` / 阶段一 `03b45be`，Node `>=22.19.0`，SQLite `SCHEMA_VERSION = 4`，测试基线 `728 tests / 727 pass / 1 已知红`）
- **Scope**: V3.0 星炬完整架构、哲学不变量、端口契约、观测者效应双档透镜、渠道无关通用节律原则、旧资产清算台账与 A1–D 可执行实施蓝图
- **Companion Docs**: [文档总目录 INDEX.md](INDEX.md) · [先行研究报告 RESEARCH-V3.0-PHAROS-PRELIMINARY.md](RESEARCH-V3.0-PHAROS-PRELIMINARY.md) · [演化编年史 CHRONICLE.md](CHRONICLE.md) · [实验总账 EXPERIMENTS-LEDGER.md](EXPERIMENTS-LEDGER.md)

---

## 1. 文档元信息与命名体系（无相 3.0 · 星炬 / Pharos）

### 1.1 演化链与代号
- **2.0 星云（Nebula）**：记忆初聚、潜态流形奠基
- **2.2 新星（Nova）**：双层显影、冲动与执念机制成型
- **2.3 脉冲星（Pulsar）**：致密定频、时空拓扑 NHPP 与 128B 1-bit TCM 情境复现
- **3.0 星炬（Pharos）**：脱壳去宿主化，从单一 DSH 插件跃迁为「唯一致密核心信标 + 经由 MCP 标准航道直连核心的跨生态接入」

### 1.2 品牌与单包多入口结构（Single Package · Multi-Entry）
去宿主前缀后独立正名为 **`Arupa（无相）`**。为兼顾 DSH 插件市场根目录规范与离线零 `npm install` 分享体验，**不再做 `packages/*` 物理 Monorepo 拆分**，而采用**逻辑分域 + 单包多入口 + 纯 JS 依赖进包**（由 `test/import-graph.test.js` 静态锁死「核心与 MCP 零 DSH/Cordis 依赖」）：
- **`.` / `./client`**（DSH 适配器壳）：Cordis 生命周期、设置页 UI、商店清单、vendored 纯 JS 依赖（`schemastery`、`zod`），零破坏兼容老版本安装路径；
- **`./core`**（`lib/core.js` 纯内核出口）：零 DSH / 飞书 / AGY 依赖，零第三方运行时依赖，冷启动 `<30ms`；
- **`./mcp`**（`lib/mcp/index.js` 零外部依赖 MCP 出口）：仅用 Node 22 原生 `node:http` / `node:readline` / `node:crypto` 实现 Stdio + 无状态 Streamable HTTP `2025-03-26`，含 Tools / Resources / Prompts；
- **`bin/arupa.mjs` & `bin/arupa-mcp.mjs`**（统一 CLI）：面向 AGY 桌面端/CLI、Claude Code、Codex CLI、Cursor、OpenClaw 等跨生态宿主开箱即用；
- **两件式极简发行物**：① 唯一主程序包（纯 JS 依赖随仓自带，零 `npm install`）；② 可选共享 **`arupa-jepa-win-x64.zip`**（约 `165 MB`：INT8 ONNX + tokenizer + 预编译 `onnxruntime-node`，全机只装一份 `~/.arupa/runtime/jepa-win-x64/` 供多端只读复用，缺包自动无损回退 `M3`）。

### 1.3 英文代号说明
`Pharos` 取自古希腊亚历山大灯塔（世界七大奇迹之一），属公有历史名词，零商标/版权风险，自然承接 `Nebula → Nova → Pulsar` 的古典词根韵律，同时精确表达「核心信标（`core`）+ 标准航道（`MCP`）直连」的架构意象。

---

## 2. 核心原则与七条架构不变量

### 核心原则：一核多壳，禁止异构平行重写
严禁在 Python 等外部语言重写第二套遗忘动力学、SQLite 迁移或 1024 维潜态数学内核。统一维护单一 Node.js 内核 `@arupa/core`，不同宿主环境仅通过薄适配器壳接入。

### 七条不变量
1. **显影与检索彻底分流**：1024 维潜态住相（显影层）与 SQLite v4 事实记忆（检索层）各司其职，不互相污染。
2. **潜态不入字、前缀字节恒等与 `K_110` 减法契约**：潜态流形分量、相似度与任何状态数值绝不序列化为自然语言形容词或打分注入上下文；静态锚点前缀保持字节恒等以保护 KV Cache。经 Study II Stage II-2 精确 `2³ = 8` Shapley 实证锁定，上下文装配仅走极简双核 **`K_110`（`C1` 跨会话事实片段 + `C2b` 动态 `Q→A` 纯正例语用示范）**，**永久禁止**恢复 `C4`（滚动历史折叠上下文注入）、`C2c`（负向反例提示）与 `C6`（解码期 Best-of-N 表面向量重排）。
3. **原话 Provenance 与非破坏性演进**：事实写入强制非空原话 `quote` 与 `source_ref` 出处校验；修正或遗忘只走 `superseded` / `archive`，永不物理删除历史记录。
4. **纯 CPU 端侧优先（0 GPU / 0 VRAM）+ JEPA 一等默认开启与无损降级**：`@arupa/core` 保持 100% 纯 JS / 零第三方运行时依赖 / `<30ms` 冷启动；**Arupa-JEPA Selective-INT8**（`147.19 MB`，4 线程纯 CPU `P50 6.76 ms`，余弦保真 `99.13%`）作为核心区分度能力**经第 6 端口 `PragmaticEncoderPort` 默认开启（`jepa.enabled: true`，支持一键开关降级）**，权重侧载于共享缓存 `~/.arupa/models/jepa-e52-int8/`（绝不提交进 Git / npm），缺模或关闭时无损回退至纯内存 `M3 (BM25 + IDF² Term-RI) + 1024D`，绝不阻断宿主启动。
5. **多 Agent 物理分库（Persona Isolation）**：不同人格或宿主必须各自维护独立的 `dataRoot` 与 `memory.db`（如 DSH 侧与 AGY 侧彻底分库）；若需跨 Agent 共享项目事实，仅允许额外挂载独立的**只读共享空间**，严禁混写私人库。
6. **观测者效应 / 惰性单向显影（Observer-Effect Projection）**：
   - **不观测时**：系统仅维持沉默的 1024D 无相流形 $(u_t, m_t, c_t, p_t, \sigma_t)$ 与 5 天几何沉淀 `manas-latent/*.json`（0 LLM、0 定时散文、0 前缀缓存破坏）；
   - **观测瞬间**：仅在用户主动查看时，才从状态机单向反推人类可读的「此刻住相 + 本期末那识」（CQRS 惰性读投影）；默认走 0 LLM 确定性几何透镜，可选手动点击触发单次只读文学显影（阅后即散，严禁回写状态机、严禁回流主对话 Prompt）。
7. **渠道无关通用节律原则（Channel-Agnostic Cadence）**：
   - 说话节律 / 输出节奏是面向桌面端、网页端、CLI 与 IM 的通用基座能力。`@arupa/core` 仅发出抽象节拍与示范信号（篇幅包络建议、留白克制标记、`Q→A` 自示范对），**绝不假设或绑定飞书或任何社交软件消息气泡**；IM 多气泡分包延时投递仅属可选外部适配层实现。

---

## 3. v2.3.4 源码耦合边界实证审计

对 `lib/` 的静态扫描结果（共 **106 个 JS 文件 / 37,656 LOC**，触碰 Cordis、`@deepseek-ai/*`、`ctx.llm`、`ctx.tool`、`dsh-storage-domain` 或 `schemastery` 等宿主接口的文件共 **32 个**）：

| 目录 | 文件数 | LOC | DSH 耦合文件数 | 耦合明细与 V3.0 归属 |
| --- | ---: | ---: | ---: | --- |
| `lib/latent/` | 18 | 6,521 | **0** | 零耦合，整体迁入 `@arupa/core`（含 `lens.js` 升格为一等公民） |
| `lib/jitrl/` | 8 | 695 | **0** | **Phase 3.0-A1 退役归档**（清零 7 个 `lib/` 与 7 个 `test/` 关联触点） |
| `lib/snapshot/` | 5 | 1,303 | **1** | **Phase 3.0-A1 退役归档**（不再留孤立散文住相；由 `lens.js` 替代） |
| `lib/reflect/` | 3 | 887 | **1** | **Phase 3.0-A1 退役归档**（不再留定时 LLM 文本末那识；由 `sedimentManasCycle` + `projectManasSediment` 替代） |
| `lib/persona/` | 1 | 23 | **0** | 零耦合，迁入 `@arupa/core` |
| `lib/core/` | 6 | 477 | **1** | 仅 `core/llm.js` 调 `ctx.llm.stream`（抽象为 `LlmPort`） |
| `lib/memory/` | 13 | 3,508 | **5** | 核心 8 模块零耦合（`schema.js` v4 / `store.js` / `dynamics.js` / `recall.js` / `retrieval.js` / `upsert.js` / `export.js` / `index.js`）；仅 `extract.js`、`idle-extract.js`、`llm-call.js`、`safety-net.js`、`tools.js` 经端口解耦 |
| `lib/wiki/` | 4 | 1,898 | **2** | `wiki/pipeline.js`、`wiki/schema.js`（切 `LlmPort` + 1 核 3 域） |
| `lib/lint/` | 5 | 1,283 | **3** | `lint/frontmatter.js`、`lint/pipeline.js`、`lint/schema.js`（切 `LlmPort` + 1 核 3 域） |
| `lib/ingest/` | 4 | 1,266 | **2** | `ingest/pipeline.js`、`ingest/sessions.js`（切 `LlmPort` + `SessionSourcePort`） |
| `lib/phases/` | 5 | 1,869 | **1** | `phases/service.js`（收敛为 `ingest / wiki / lint` 纯净 3 相） |
| `lib/proactive/` | 13 | 6,215 | **5** | `feishu.js` 已在 v2.3.3 移除；`gather.js`、`stash.js` **Phase 3.0-A1 退役归档**；其余 `index.js`、`llm.js`、`state.js`、`storage.js` 经 `ChannelDeliveryPort` / `LlmPort` 解耦 |
| `lib/` 根目录 | 21 | 11,711 | **11** | `latent-runtime.js` 拆分为纯 `LatentEngine`（core）+ DSH 事件薄壳（dsh）；其余 `agent-utils.js`、`client.js`、`config.js`、`index.js`、`memory-system.js`、`paths.js`、`persona-prompt.js`、`phase-detect.js`、`phase-quiet.js`、`views.js` 留 `@arupa/dsh` |
| **合计** | **106** | **37,656** | **32** | 耦合高度收敛于 5 道标准窄端口 |

> 注：以上数字通过 `lib/**/*.js` 正则扫描实测得出（v2.3.4 基线），Phase 3.0-A2 动工时以 `test/import-graph.test.js` AST/import 扫描护栏精确锁死。

---

## 4. Pharos 3.0 三层六边形架构（端口与观测者透镜）

```mermaid
flowchart TB
    subgraph HOSTS["外部宿主生态"]
        DSH_HOST["DSH 宿主"]
        AGY_HOST["AGY / feishu-agy-bridge"]
        CLI_HOST["本地终端 CLI / 其它 MCP 客户端"]
    end

    subgraph ADAPTERS["热插拔适配器壳"]
        AD_DSH["@arupa/dsh (Cordis 壳 / client.js / schemastery / dsh-storage-domain)"]
        AD_AGY["@arupa/agy (原生插件: plugin.json + 根目录 hooks.json + mcp_config.json)"]
        AD_MCP["@arupa/mcp (Stdio + Streamable HTTP POST /mcp + Resources/Prompts)"]
    end

    subgraph CORE["@arupa/core (唯一内核，零宿主与第三方依赖)"]
        STORE["SQLite v4 单真源 (L0 gist / L2 detail / memory_context / memory_fts)"]
        LATENT["1024D 无相流形 + 5 天几何沉淀 + 事件溯源 (latent-events.ndjson)"]
        LENS["观测者效应单向只读透镜 (lens.js: Tier 0 几何 / Tier 1 坍缩随笔)"]
        PIPE["纯净三相机 (ingest / wiki / lint -> L1 WIKI 3 域)"]
        PORTS["6 个热插拔端口 (Llm / SessionSource / ChannelDelivery / ToolRegistry / TurnGate / PragmaticEncoder)"]
    end
    JEPA["~/.arupa/models/jepa-e52-int8/ (Selective-INT8 147MB · 共享只读缓存)"]

    DSH_HOST --> AD_DSH
    AGY_HOST --> AD_AGY
    AGY_HOST --> AD_MCP
    CLI_HOST --> AD_MCP
    AD_AGY --> AD_MCP
    AD_DSH --> PORTS
    AD_MCP --> PORTS
    PORTS --> STORE
    PORTS --> LATENT
    PORTS --> PIPE
    PORTS -.->|"默认开启 / 缺模降级 M3"| JEPA
    LATENT -.->|"仅观测瞬间单向流出"| LENS
    LENS -.->|"只读投影（绝不回流）"| AD_DSH
    LENS -.->|"只读投影（绝不回流）"| AD_MCP
```

### 4.1 六个核心热插拔端口契约（Core Ports）

| 端口 | 最小接口形状 | 职责与失败语义 |
| --- | --- | --- |
| **`LlmPort`** | `{ call({ system, user, model?, fallbackModels?, maxTokens?, temperature?, timeoutMs?, signal? }): Promise<{ text, usage?, usedModel? }>, stream?(...): AsyncIterable<string> }` | 抽象模型调用与超时/降级链，替换 `lib/core/llm.js` 中的 `ctx.llm.stream`；引入顶层配置 `llm.defaultModel / fallbackModels`，**彻底斩断对 `snapshot.model` 的隐式依赖**。超时或全链失败抛出带 `code` 的结构化错误，由调用方优雅降级。 |
| **`SessionSourcePort`** | `{ listSessions({ sinceMs, untilMs, excludeKinds }): Promise<SessionMeta[]>, readMessages(sessionId, { limit? }): Promise<Message[]> }` | 抽象跨会话历史读取，替换 `lib/ingest/sessions.js` 对 DSH `ctx.sessionQuery` 的直连。读取失败时 fail-soft 返回空并记告警，不写假日报。 |
| **`ChannelDeliveryPort`** | `{ deliver({ targetScope, text, meta }): Promise<{ delivered, reason? }>, readState(key): Promise<unknown>, writeState(key, val): Promise<void> }` | 抽象主动触发消息投递与持久化状态存储，替代对 DSH `agent.followup` 与 `dsh-storage-domain` 的直连。投递前必须尊重 `targetScope` 与单写者约束，失败不丢弃待重试状态。 |
| **`ToolRegistryPort`** | `{ register(toolSpec: { name, description, inputSchema, handler }): void }` | 将 `lib/memory/tools.js` 中 4 个记忆工具逻辑抽离为纯处理器；`@arupa/dsh` 负责挂接 `ctx.tools.register`，`@arupa/mcp` 负责暴露为标准 MCP Tool。 |
| **`TurnGatePort`** | `{ getContext(): { role: 'owner' \| 'peer_bot' \| 'handoff' \| 'readonly', source?: string } }` | 携带当前回合角色供各适配器执行权限门控；**默认 fail-closed**（未知或缺失角色一律按最低只读权限处理，硬拒绝隐私读与一切写入，抛出 `PERMISSION_DENIED`）。 |
| **`PragmaticEncoderPort`** | `{ ready(): Promise<boolean>, encodeContext(history, query): Promise<Float32Array \| null>, encodeTarget(text): Promise<Float32Array \| null>, status(): { enabled, degraded, modelId, reason? } }` | 抽象端侧去话题语用预测编码器（第 6 端口），保持 `@arupa/core` 零外部依赖；侧载适配器 `JepaOnnxEncoder`（`onnxruntime-node` + 共享缓存 `~/.arupa/models/jepa-e52-int8/`），**默认 `jepa.enabled: true`**（单次前向共享 `256D` 检索头与 `48D/80D` 情绪策略头）；关闭、缺依赖或模型校验失败时一律 fail-soft 回退纯内存 `M3 (BM25 + IDF² Term-RI) + 1024D` 并上报 `degraded`。 |

### 4.2 观测者效应双档透镜规范（`@arupa/core/lens`）

彻底终结 V1「后台无人观看仍强行调 LLM 写独白」的反哲学冗余，将「住相」与「末那识」统一重构为**单向惰性投影**：

- **默认档 · 瞬时几何透镜（Tier 0，0 LLM / 毫秒级）**
  - **此刻住相**：沿用并升格 `projectLatentSnapshot(state, { seedManifold, assistantName, now })` —— 从当前 $(u_t, p_t, \sigma_t)$、频谱与点亮的 Wiki 种子即时翻译为六维现象学定性文字与星环数据，零打分、零磁盘路径。
  - **本期 5 天末那识（Phase 3.0-A2 新增）**：`projectManasSediment(sedimentRecord, prevSedimentRecord, opts)` —— 将 `manas-latent/YYYY-MM-DD.json` 的 `fieldCentroid / postureCentroid / postureSpread` 及与上周期的球面漂移，瞬时反推为定性周期演化摘要。
- **仪式档 · 观测坍缩独白（Tier 1，仅显式用户点击触发单次只读 `LlmPort`）**
  - 类似「剧透封印」克制交互，藏于 UI 手动按钮或 MCP `arupa_observe({ mode: 'prose' })` 之后；
  - 调用 `renderCollapseProse(llmPort, { snapshot, manasView, seeds, assistantName })`，仅把 Tier 0 定性投影 + 当下点亮的 2–3 条白盒种子交给 LLM 当场显影为一段第一人称随笔；
  - **铁律**：阅后即散、**绝不落盘修改状态机、绝不写入 `memory.db`、绝不回流下一轮主对话 Prompt**；`TurnGate` 非 `owner` 角色直接拒绝。

---

## 5. `@arupa/mcp` 星炬通道、白盒重构与旧资产清算规范

### 5.1 双传输模式
- **Stdio 模式**（`arupa-mcp --stdio --data-root <path>`）：面向本地 `agy`、终端 CLI 或其它桌面 MCP 客户端，零常驻守护进程，依托 SQLite WAL 并发安全读取。
- **Streamable HTTP 模式**（MCP Spec `2025-03-26`，`POST http://127.0.0.1:<port>/mcp`）：面向 `feishu-agy-bridge` 等常驻桥接服务。**明确不支持**旧版 HTTP+SSE（`2024-11-05`）。

### 5.2 标准化工具与桥接契约
- **事实记忆 4 工具（对齐 `lib/memory/tools.js`）**：
  - `recall_memory(query, max_tokens?, deep?)`：精简事实卡召回；**每次只读现开 `readonly` SQLite 连接**，天然穿透长寿命缓存并免疫 WAL stale 读问题；
  - `memory_get(id)`：按 `#id` 取回完整原话 `quote` 与出处 `source_ref`；
  - `memory_remember(...)`：主动写入长期事实或 `commitment`（强制非空原话 `quote` 与 `source_ref`，否则拒绝）；
  - `memory_revise(...)`：非物理删除的 `supersede` / `archive` / `pin` / `unpin`。
- **潜态事件溯源与时间旅行（`latent-events.ndjson`）**：
  - 旁路只追加脱敏行为元数据（`{ v, ts, role, charLen, codeDensity, epBoundary, seedHitIds }`，**零原文、零隐私**），支持纯 CPU `<50ms`–`<200ms` 确定性历史重放与参数消融，详情见 [RESEARCH-V3.0-PHAROS-PRELIMINARY.md](RESEARCH-V3.0-PHAROS-PRELIMINARY.md) §1.1。
- **零向量库 L0 / L1 / L2 渐进披露**：
  - **L0**：SQLite v4 `memory_gist`（`recall_memory`）；**L1**：`WIKI` 三域 + `memory.kind` 目录导航（`arupa://wiki/index`）；**L2**：SQLite v4 `memory_detail` 原话+出处（`memory_get(id)`）。
- **MCP Resources 与 Prompts（对齐 2026 成熟 MCP 生态）**：
  - **Resources（只读 URI，可缓存）**：`arupa://core`、`arupa://wiki/index`、`arupa://observe/snapshot`、`arupa://observe/manas`；
  - **Prompts（用户手动控制模板）**：`/observe`（观测者坍缩）、`/remember`（原话入库）、`/dev-focus`（静音专注切换）；
  - **AGY 原生插件壳护栏（`@arupa/agy` · 桌面端与 CLI 双端统一部署）**：
    - **双端统一发现路径**：AGY Desktop 与 AGY CLI 共同自动发现全局插件目录 **`~/.gemini/config/plugins/arupa/`**（工作区级覆盖走 `.agents/plugins/arupa/`），统一由 `config.json`（`plugins.arupa.enabled`）与 `agy plugin enable|disable arupa` 控制；
    - **单一原生插件包（`plugins/arupa/`）**：`plugin.json` + 根目录 `hooks.json`（`SessionStart` 注入 `CORE.md`、`PreInvocation` 严格门控 `invocationNum === 0` 且 `<50ms` 同步、`Stop` 在 `NO_TOOL_CALL && fullyIdle` 时 detached 异步抽取）+ `mcp_config.json`（`@arupa/mcp` Stdio）+ `rules/AGENTS.md` + `skills/arupa-observe/SKILL.md`；stdout 严格 camelCase protojson，观测者卡片走 `metadata.user_markdown`（仅用户可见、模型不可见）；
    - **同人格双端共享 + 跨生态物理隔离**：AGY 桌面端与 AGY CLI 默认共享同一 AGY 侧人格 `dataRoot`（`~/.arupa/personas/agy-default/` 或 `${PLUGIN_DATA}`），由 SQLite WAL + 单写者文件锁保证切换无竞态；与 DSH 侧人格库严格物理隔离（不变量 5），共享只读模型缓存 `~/.arupa/models/jepa-e52-int8/`（零多份拷贝）。
- **潜态住相与观测者桥接能力（Phase 3.0-C 接入）**：
  - `arupa_turn_step`（**输入契约已锁定，同宿主本地信任边界**）：
    - **全语义模式（默认）**：接收 `{ nowMs, role, text }`，在**内存内**经 `redactSensitiveIdentifiers()` 剥离密钥/平台 ID/宿主机路径后保留语义词元驱动确定性 1024D 投影（**`text` 严禁落盘、严禁入日志**）；仅返回合规尾部瞬态联想后缀（零原始向量、零内部打分）。
    - **纯拓扑模式（`topologyOnly: true`，省略 `text`）**：明确仅推进时空交互拓扑（`topology.js`），**不宣称等价于完整 `stepLatentState`**。
  - `arupa_observe(mode?: 'geometric' | 'prose', includeManas?: boolean)`：严格只读的观测者效应透镜接口（默认 `mode='geometric'`，0 LLM；`mode='prose'` 仅 `owner` 显式调用时触发单次坍缩随笔且阅后即散），绝不修改状态、绝不返回原始向量或内部打分；
  - `arupa_health`：只返回脱敏遥测状态（零路径、零原文、零分数）。

### 5.3 安全与无损降级红线
1. **严格回环绑定**：HTTP 服务强制监听 `127.0.0.1`，严禁监听 `0.0.0.0` 或局域网网卡。
2. **动态高熵鉴权**：每次启动生成 256-bit 随机 Bearer Token，校验使用 `crypto.timingSafeEqual`，严禁写入日志或版本库。
3. **防 DNS Rebinding**：严格校验 `Host` 头白名单，凡携带 `Origin` 头的浏览器跨站请求直接拒绝（`403 Forbidden`）。
4. **Turn-Level Gate（回合权限门控）**：群聊 Peer Bot 接力回合（`force_read_only`）与 `handoff` 摘要回合硬拒绝读取私人记忆库、拒绝 `arupa_observe` 与一切写入操作（`PERMISSION_DENIED`），防止跨 Bot 间接提示词注入窃取隐私或污染记忆库。
5. **无损降级**：若 SQLite 损坏、IO 异常或 MCP 通道不可用，宿主主聊天服务必须正常启动与响应，仅将记忆子系统标记为 `degraded` 并在诊断日志与状态面板中明示。

### 5.4 白盒目录结构重构与零损安全迁移规范

#### 目标正交布局（「1 核 + 3 域 + SQLite 单真源」）
彻底消除 V1 纯 Obsidian 时代遗留的目录重叠、元文件混杂与双老化机制：
- **`IDENTITY/CORE.md`**：唯一极简静态关系核（≤200 字、客观、字节稳定，守护 KV Cache）；逐步退场 `SOUL.md` / `IDENTITY.md` / `USER.md` / `PERSONA.md` / `PROPOSALS/` 等 V1 模板壳（未迁移老库保留只读兼容）。
- **`memory.db`（SQLite v4 单真源）**：统一维护全部原子事实、离散偏好、项目进展与生活节拍（`commitment`），不再向 `05-PROJECTS/` 或碎片化 `02-USER/` 双写翻抄。
- **白盒叙事与流形种子（仅 3 个纯净目录）**：
  - **`WIKI/01-SELF/`**（收敛原 `IDENTITY/` 长文档 + `01-IDENTITY/`）：人格演化与硬边界，唯一锚定 1024D 正交保护轴 `e_id`；
  - **`WIKI/02-BOND/`**（合并原 `03-RELATIONSHIP/` + `02-USER/` 高阶默契/梗/相处模式）：仅放 SQLite 三元组装不下的关系弧线与默契；
  - **`WIKI/03-INSIGHTS/`**（保留原 `04-INSIGHTS/`）：跨多周提炼出的深层认知与价值观洞察。
- **退役与迁出项**：
  - 取消 `05-PROJECTS/`（回归 SQLite 单真源）；
  - 取消 `00-INDEX.md` / `07-INDEX.md` 双索引；
  - `06-SCHEMA.md` 移出用户数据目录，迁回插件仓库 `docs/`；
  - `08-LOGS.md` 收归 `RUNTIME/state/`，不污染白盒记忆域；
  - 收敛 `lint` Markdown TTL 与 SQLite `decayBatch` 双老化机制，不再平行维护两套遗忘状态机；
  - 主动搭讪层彻底杜绝硬编码私人文件名，统一按 `WIKI/02-BOND/` 通扫 frontmatter `断言:` + 直读 SQLite 关系/约定事实。

#### 五条 Expand → Migrate → Contract 零损安全迁移铁律
1. **显式预览与强制整包备份（绝不静默原地删除）**：提供 `arupa migrate --dry-run`（纯只读输出变更与冲突清单）和 `--apply`（写盘前先整包归档备份旧 `IDENTITY/` 与 `VAULT/` 至 `ARCHIVE/v2-pre-pharos-<timestamp>/`，原文件永不物理销毁）。
2. **前缀保留合并与出处逐字节保真**：原 `02-USER/*.md` 与 `03-RELATIONSHIP/*.md` 迁入 `WIKI/02-BOND/` 时自动保留来源前缀（防重名覆盖），YAML frontmatter 中的 `断言:` / `出处:` 逐字节保留；`05-PROJECTS/` 移入归档并产出差异报告供确认。
3. **启动期双布局只读兼容**：`@arupa/core` 启动与扫描遵循「v3 布局优先、v2 布局只读回退」，未执行迁移的老库升级至 3.0 仍可正常启动与检索，绝不报错或失忆。
4. **SQLite 与潜态动力学状态无损继承**：`memory.db`（v4）、`latent-field.json`、`topology.json`、`double-well.json`、`manas-latent/*.json` 全部原地继承（已积累的 `qualifiedDays`、滞后态与墙钟谐波零丢失）；迁移完成后仅触发一次确定性 `refreshVault({ force: true })`，用纯净的 `WIKI/01-SELF/` 自动重正交化 Rank-8 度规主轴。
5. **一键可逆回滚**：若迁移后观测异常，只需将 `ARCHIVE/v2-pre-pharos-<timestamp>/` 还原并切回旧版本即可 100% 复原。

#### 统一部署与无损克隆迁移 CLI（`arupa setup / deploy / migrate`）
- **`arupa setup --with-jepa`**：从官方 Release 资产拉取 `arupa_jepa_e52_e5_selective_int8.onnx`（`147.19 MB`）+ tokenizer + SHA-256 校验清单至共享缓存 `~/.arupa/models/jepa-e52-int8/`（供 DSH / AGY 桌面端 / AGY CLI 统一只读复用）；跳过或下载失败不阻断安装，自动回退 `M3` 纯代数模式。
  - **分发打包备忘（核心开发完成后执行）**：面向 Windows 分享场景规划独立自包含离线包 `arupa-jepa-win-x64.zip`（含 Selective-INT8 ONNX 模型、tokenizer 与预编译 `win-x64` `onnxruntime-node`，无需 Python/PyTorch/GPU；macOS/Linux 后续逐步适配）。待主程序开发与测试收口后再推进打包、安装器与多端 UI 打磨。
- **`arupa deploy --target agy --scope global|workspace`**：一键安装或升级 `~/.gemini/config/plugins/arupa/`（同步生效于 AGY Desktop 与 AGY CLI），自动绑定共享 JEPA 模型路径并执行启动健康检查。
- **`arupa migrate --dry-run / --apply / --rollback`**：原地执行 v2→v3「1 核 + 3 域」白盒布局升级（带整包备份与一键回滚）。
- **`arupa migrate --from-dsh <dshDataRoot> --to <agyDataRoot> --dry-run / --apply`**：**无损克隆转换**（不碰原 DSH 人格库），将既有 DSH 人格转换为 AGY 侧独立 `dataRoot`（1 核 3 域 + SQLite v4 + 潜态/`manas-latent` 状态），确保 DSH 原库 100% 零改动。

### 5.5 V3.0 旧资产清算台账（Retirement Ledger）

以下触点数为 `v2.3.4`（`03b45be`）实仓扫描实证；所有退役遵循「不破坏老用户启动、不物理删除老用户数据文件」原则：

| 退役项 | 体量与实测触点 | 阶段 | 3.0 替代方案 | 老配置 / 老数据兼容策略 |
| --- | --- | --- | --- | --- |
| **`lib/jitrl/`** | 8 文件 / 695 LOC；`7` 个 `lib/` 文件 + `7` 个 `test/` 文件 | **3.0-A1** | 彻底剥离归档（UI 入口已于 v2.3.4 下线） | 旧 `config.jitrl` 由 schema 静默容忍忽略 |
| **`lib/snapshot/`** | 5 文件 / 1,303 LOC；`9` 个 `lib/` 文件 + `13` 个 `test/` 文件 | **3.0-A1** | `@arupa/core/lens` 观测者效应双档透镜（Tier 0 几何 / Tier 1 按需坍缩） | 旧 `config.snapshot` 静默容忍；仅对 `snapshot.model` / `fallbackModels` 做一次性只读迁移回退提示，不再作为全局隐式依赖 |
| **`lib/reflect/`** | 3 文件 / 887 LOC + `RUNTIME/prompts/reflect.md` + `REGISTRY.json` reflect 项；`5` 个 `lib/` 文件 + `2` 个 `test/` 文件 | **3.0-A1** | 0 LLM 5 天几何沉淀 `sedimentManasCycle()` + `projectManasSediment()`；后台管线收敛为纯净 3 相（`ingest / wiki / lint`） | 用户目录既有 `SNAPSHOT_LATEST.md` 与 `data/manas/*.json` 只读保留，绝不物理删除 |
| **V1 机械低能量囤料（`proactive/gather.js` + `stash.js`）** | 2 文件；`4` 个 `lib/` 文件 + `6` 个 `test/` 文件（含已知红 `proactive-3layer-sim.test.js` `stashSends=0`） | **3.0-A1** | V2.2/V2.3 即兴脉冲 + NHPP 时空拓扑统一承接 | 旧 `proactive-stash.json` 只读保留不销毁；**基线清零已知红，实现 100% 全绿** |
| **V1 Obsidian 目录蔓延** | `05-PROJECTS/`、`00-INDEX.md`、`07-INDEX.md`、`06-SCHEMA.md`、`08-LOGS.md`、多文件 `IDENTITY/*` 模板 | **3.0-A3** | §5.4「1 核 + 3 域 + SQLite 单真源」 | 启动期 v3 优先、v2 只读回退；显式 `arupa migrate --dry-run / --apply` 整包备份且一键可逆 |

---

## 6. 分阶段实施路线图与验收闸门

### Stage 1（已完成 · `v3/pharos` commit `03b45be`）
- 卸载旧 worktree `D:/tmp/arupa-beta`，删除陈旧远端分支 `github/pr/docs-v23-review-and-v3-pharos`，切出 `v3/pharos` 施工分支；
- 归档 3 份无强绑定历史文档至 `archive/docs/`，3 份受 prompt/单测引用 V1 文档加兼容横幅暂留，同步 `README*.md` 与 `ARUPA-2.0-GUIDE.md`；
- `RUNTIME/scripts/` 由 28 文件瘦身至 **7 个生产运维脚本**（3 个活跃开发脚本迁至 `scripts/`、1 个夹具迁至 `test/support/`、17 个历史手工脚本归档至 `archive/legacy-scripts/`），并在 `test/release-scope.test.js` 锁死防回流；
- 实测：`test-client-page.mjs` **37/37 PASS**，定向契约单测 **23/23 PASS**，`npm run test:baseline` **728 tests / 727 pass / 1 已知红**（exit 0）。

### Phase 3.0-A（原仓瘦身、五端口抽离、观测者透镜与零损迁移）

拆分为 3 个独立可提交、可验收的子里程碑：

- **3.0-A1a · 解绑与无损迁移前置（删除前必过，消除 5 处实测暗雷）**
  1. **模型路由自动迁移**：新增顶层 `llm.defaultModel / llm.fallbackModels`，保留只读自动回退 `llm.defaultModel ?? snapshot.model`（老 `cordis.patch.yml` 零断链升级）；同步更新 `lib/client.js`（严守 0 新增 React Hook 与既有控件索引）及 `scripts/test-client-page.mjs:317`；
  2. **`presence.js` 周期读迁移与旧消费停用**：将 `lib/presence.js:573-575` 从只读 `manas` 升级为优先读 `manas-latent`（经 `lens.js` 投影）+ 旧 `manas` 只读历史回退（防退役 `reflect` 后新周期在时间轴消失）；停用旧 `SNAPSHOT_LATEST.md` 在主对话与 `proactive/themes.js` 中的活跃消费；
  3. **`reflect` 四处硬耦合收口**：同步更新 `lib/lint/pipeline.js:70`（`EXPECTED_PHASES` 改为 3 相）、`lib/phases/service.js:94`（`IN_HOST_PHASE_HOOKS`）、`lib/index.js:1671-1674`、`RUNTIME/manas-system/REGISTRY.json:82` 与相关契约测试；
  4. **V2.2 执念备课与 `proactive` 硬接线解耦**：将 `buildObsessionPrepInstruction` 从 `lib/proactive/gather.js:131` 独立迁出（保住 `test/v22-impulse-obsession.test.js` 全绿）；解开 `lib/proactive/index.js:41-51` 对 `jitrl` / `gather` / `stash` 的调用点（`settleOnSend` / `settleOnReply` / 囤料派发）。

- **3.0-A1b · 物理退役归档与 100% 全绿基线**
  - 在 A1a 验证全绿后，按 §5.5 清算台账物理退役归档 `lib/jitrl/`、`lib/snapshot/`、`lib/reflect/` 与 V1 `proactive/{gather,stash}.js`（及对应退役测试，含已知红 `proactive-3layer-sim.test.js` `stashSends=0`）；
  - 更新 `test/import-graph.test.js` 与 `package.json.testBaseline`，达成 **0 已知红（100% PASS）**；
  - UI 护栏：`node scripts/test-client-page.mjs` 保持 0 新增 React Hook 与原控件索引全绿。

- **3.0-A2 · 五端口抽离 + `latent-runtime` 拆核 + P0 数学修正 + 观测者透镜升级**
  - 原仓新增 `lib/ports/`，落地 `LlmPort` / `SessionSourcePort` / `ChannelDeliveryPort` / `ToolRegistryPort` / `TurnGatePort` 契约与 DSH 适配器；
  - 将 `lib/latent-runtime.js` 拆分为纯引擎 `LatentEngine`（未来进 `@arupa/core`）与 DSH 事件挂钩薄壳（留 `@arupa/dsh`）；
  - 修复 `lib/latent/manifold.js` **P0 时间增益错误耦合缺陷**（Predict–Update 拆分并统一复用 `impulse.js` 的 `decohereField()`；按 Wave 1.5 Exp D2 标定采用 **`warmup30` 锚点 + `α_m,obs = 0.05` + `slowAnchorPull = 0.002`**）；
  - 修复 `lib/latent/double-well.js` 正负供能不对称与早期负阱滑落问题（Wave 1/1.5 Exp A2/D1 实证：同步实现**对称退缩节流 + `zWithdraw` 语义重标定**）；
  - 重构 `codeDensity` 为连续特征并拆分「显式结构规则硬安全门」与「连续 `codeDensity` 软形态调制」（Wave 1/1.5 Exp A3/D3 实证）；
  - `lib/latent/utterances.js` 与 `latent-runtime.js:397,1514` 补齐禁忌避让过滤、可选 `posture` 字段与 **`Q→A` 自示范混合键（`0.65·Q_hist + 0.35·A_hist`）**（`CharacterEval` 实证 Hit@1 `+50.0%` / MRR `+34.2%`，旧池平滑降级）；
  - 脱敏事件溯源重放采用 `128B` 1-bit 指纹 + 预分配 `Float64Array` 缓冲池（Wave 1.5 Exp D5 实证 `7,472` 轮 **`298.01 ms` / `1.03 MB`** / SHA-256 100% 一致）；
  - 升级 `lib/latent/lens.js`：补齐 5 天几何末那识反推投影 `projectManasSediment()`、认识论/偶然双不确定性区分与单次只读 `renderCollapseProse(llmPort, ...)`（严格阅后即散、不改状态、不回流 Prompt）；
  - 验收：新增端口契约、P0 时间语义与观测者效应单测 + `test/import-graph.test.js` 全绿 + **L3 独立只读 Diff 审计（0 P0/P1）**。

- **3.0-A3 · 1 核 3 域双布局兼容 + 检索日期戳 + `arupa migrate` 零损迁移引擎**
  - 检索索引默认拼入规范化会话日期戳 `[YYYY-MM-DD]`（`LoCoMo` 实证整体 MRR `+0.029`、`temporal` `+0.039`），并确认对抗拒答（ABS）仅在读出后校验层处理、绝不依赖相似度阈值；
  - 落地 `WIKI/{01-SELF, 02-BOND, 03-INSIGHTS}` 优先、v2 `VAULT/*` 只读回退的双布局扫描器；
  - 实现 `arupa migrate --dry-run / --apply`（整包备份至 `ARCHIVE/v2-pre-pharos-<ts>/`、前缀保留防冲突、frontmatter 逐字节保真、SQLite 与潜态/几何沉淀原地继承 + 确定性 `refreshVault({ force: true })`、一键回滚校验）；
  - 解绑并归档 `docs/` 下最后 3 份暂留 V1 兼容参考文档（`LLM_WIKI_DSH.md`、`PLAN-P1-P2-P3-IMPLEMENTATION.md`、`WikiMeta-Schema.md`）；
  - 锁定 Study II **`K_110 (C1 + C2b)`** 减法契约（零 `C4` / `C2c` / `C6` 回流）并稳定化 `M4.4` / `hardware budget` 并行 CPU 耗时断言；
  - 验收：全量迁移/冲突/幂等/回滚单测 + 全量基线 100% 全绿 + **L3 独立只读 Diff 审计（0 P0/P1）**。

### Phase 3.0-B（单包多入口 + 零依赖 `@arupa/mcp` 首版 + JEPA 第 6 端口）
- **单包多入口**：在根 `package.json` 增开 `./core`（`lib/core.js`）、`./mcp`（`lib/mcp/index.js`）exports 与 `bin/arupa.mjs`、`bin/arupa-mcp.mjs`（纳入 `files` 白名单），保持根目录 DSH 兼容性与纯 JS 依赖随包自带，并用 `test/import-graph.test.js` 锁死核心与 MCP 零 DSH/Cordis/`@deepseek-ai/*` 依赖；
- 落地第 6 端口 **`PragmaticEncoderPort`**（`lib/ports/pragmatic-encoder.js`：默认 `jepa.enabled: true`，自动探测 `~/.arupa/runtime/jepa-win-x64/` 或 `~/.arupa/models/jepa-e52-int8/`，强制校验 `manifest.json` SHA-256 并逐段防 symlink/junction，缺模/缺依赖/报错一律无损回退 `M3`）；`LatentEngine` 保留 `selectUtterancesForAgent` 默认单句向后兼容并支持 `includePrompt: true` 启用 `K_110 (C1 + C2b)` 配对示范；
- 交付**零外部依赖 MCP Server**（`lib/mcp/`：Stdio + Streamable HTTP `2025-03-26` `POST /mcp`）与事实记忆 4 工具（每次只读现开 `readonly` 连接防 WAL stale）、`arupa_observe`、`arupa_health`、4 个只读 Resources 与 3 个 Prompts；
- 落地 §5.3 全部安全红线（`127.0.0.1`、256-bit Bearer Token + SHA-256 `timingSafeEqual`、`Host`/`Origin` 防 DNS Rebinding、拒旧版 `GET /sse`、`1 MB` 请求体上限、`TurnGate` fail-closed、`degraded` 无损降级）；
- 验收：安全对抗回归套件 + JEPA 降级/开关契约测试 + **L3 独立只读安全审计（0 P0/P1）**。

### Phase 3.0-C（`@arupa/agy` 桌面/CLI 双端统一部署迁移 + `feishu-agy-bridge` 实机对接）
- 交付 **`@arupa/agy` 原生插件包（`plugins/arupa/`）** 与 **`arupa deploy --target agy --scope global|workspace`**、`arupa migrate --from-dsh <src> --to <dst>`，实测 AGY Desktop 与 AGY CLI 共享 `~/.gemini/config/plugins/arupa/` 与单一 AGY 人格库（WAL + 单写者锁）脱离飞书桥原生运行（`SessionStart` 注入 `CORE.md`、`PreInvocation` `<50ms` 门控 `invocationNum === 0`、`Stop` detached 异步抽取、`metadata.user_markdown` 观测者卡片）；
- 实测 `agy --settings` 会话级隔离能力与 DSH / AGY 物理分库（共享只读 `~/.arupa/models/jepa-e52-int8/`）；
- 在 `feishu-agy-bridge` 接入 `TurnGate`（Peer Bot 接力/群聊只读硬拒隐私读、`arupa_observe` 与任何写入）；
- 接入 `arupa_turn_step`（仅输出合规尾部瞬态后缀，0 原始向量/0 分数）、`arupa_observe`、`arupa_health` 及 MCP Resources / Prompts；
- 验收：AGY 桌面端 + CLI 双端部署与 `--from-dsh` 无损克隆迁移 **真机 contract test**（锁定 6 条 Hook 契约 + 双端切换/单写者锁/幂等竞态验收）+ 端到端回归 + Peer Bot 间接提示词注入攻防实测。

### Phase 3.0-D（正式发版 7 面同步 + PDF 详细用户指南）
- 逐项同步以下 7 类视觉与元数据面为 **`无相 3.0 · 星炬（Pharos）`**，重写 `docs/ARUPA-2.0-GUIDE.md` 为 3.0 总手册，适配 Monorepo 发布脚本并通过 `test/docs-contract.test.js` 与图片视觉复检：
  1. `assets/icon.svg`
  2. `docs/arupa-banner.svg`
  3. `docs/arupa-architecture.png`（重渲染并肉眼视觉复检，零裁切/零重叠/零旧版本号残留）
  4. `locale/*.json`
  5. `docs/DETAIL*.md`、`README*.md`
  6. `lib/client.js`（严守零新增 React Hook 与既有控件索引）
  7. `package.json`、`CHANGELOG.md`
- **第 8 项发版后配套交付（规划锁定）**：在 `v3.0.0` 正式发版且界面/CLI 定型后，制作**带实机截图与图解的详细 PDF 用户指南（`docs/ARUPA-3.0-USER-GUIDE.pdf`）**。
- 三端 SHA 一致性校验后正式发布 `v3.0.0`。

---

## 7. 非目标、向后兼容承诺与工程红线

- **非目标**：不做多 Agent 共享写库（规避人格串味与跨进程写锁争抢）；不保留两套平行运行的住相/末那识系统。
- **数据兼容**：SQLite `SCHEMA_VERSION = 4`（`memory_gist` / `memory_detail` / `memory_context` / `memory_fts`）及 `manas-latent/*.json`、`topology.json`、`double-well.json` 向后无缝兼容，从 v2.3.x 升级至 3.0 零数据迁移损失。
- **界面兼容**：Phase 3.0-A/B 严守 DSH 设置页既有控件索引与零新增 React Hook；旧配置键静默容忍不炸启动。
- **工程验证红线**：所有 L3 高危改动（端口解耦、迁移引擎、MCP 安全边界、拆包发布）必经**零人设只读 Diff 审计且 0 P0/P1 阻塞项闭环**；未实跑通过的代码严禁宣称已通过。
- **发布隔离**：在 V3.0 验收完成前保持 `main` 与线上 `v2.3.4` 正式线不受影响，全部施工在 `v3/pharos` 推进。
