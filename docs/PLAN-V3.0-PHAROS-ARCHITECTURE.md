# 无相 3.0 · 星炬（Pharos）跨生态解耦架构规划

- **Status**: Draft v0.1（架构规划，待 v2.3.x Pulsar 稳定收敛后启动实施）
- **Baseline**: `dsh-doubao-memory v2.3.2`（commit `1c647ae`，Node `>=22.19.0`，SQLite `SCHEMA_VERSION = 4`）
- **Scope**: 只读架构设计基线，不改动任何 v2.3.x 运行时代码

---

## 1. 文档元信息与命名体系（无相 3.0 · 星炬 / Pharos）

### 1.1 演化链与代号
- **2.0 星云（Nebula）**：记忆初聚、潜态流形奠基
- **2.2 新星（Nova）**：双层显影、冲动与执念机制成型
- **2.3 脉冲星（Pulsar）**：致密定频、时空拓扑 NHPP 与 128B 1-bit TCM 情境复现
- **3.0 星炬（Pharos）**：脱壳去宿主化，从单一 DSH 插件跃迁为「唯一致密核心信标 + 经由 MCP 标准航道直连核心的跨生态接入」

### 1.2 品牌与三包结构
去宿主前缀后独立正名为 **`Arupa（无相）`**，规划采用 Monorepo 三包结构：
- `@arupa/core`：纯内核（零 DSH / 飞书 / AGY 依赖）
- `@arupa/dsh`：DSH 专属适配器壳（Cordis 生命周期、设置页 UI、商店清单）
- `@arupa/mcp`：通用 MCP 标准通道壳（Stdio + Streamable HTTP，服务 AGY / `feishu-agy-bridge` / 其它外部客户端）

### 1.3 英文代号说明
`Pharos` 取自古希腊亚历山大灯塔（世界七大奇迹之一），属公有历史名词，零商标/版权风险，自然承接 `Nebula → Nova → Pulsar` 的古典词根韵律，同时精确表达「核心信标（`core`）+ 标准航道（`MCP`）直连」的架构意象。

---

## 2. 核心原则与五条架构不变量

### 核心原则：一核多壳，禁止异构平行重写
严禁在 Python 等外部语言重写第二套遗忘动力学、SQLite 迁移或 1024 维潜态数学内核。统一维护单一 Node.js 内核 `@arupa/core`，不同宿主环境仅通过薄适配器壳接入。

### 五条不变量
1. **显影与检索彻底分流**：1024 维潜态住相（显影层）与 SQLite v4 事实记忆（检索层）各司其职，不互相污染。
2. **潜态不入字、前缀字节恒等**：潜态流形分量、相似度与任何状态数值绝不序列化为自然语言形容词或打分注入上下文；静态锚点前缀保持字节恒等以保护 KV Cache。
3. **原话 Provenance 与非破坏性演进**：事实写入强制非空原话 `quote` 与 `source_ref` 出处校验；修正或遗忘只走 `superseded` / `archive`，永不物理删除历史记录。
4. **纯 CPU 确定性算子**：0 GPU / 0 VRAM / 0 本地神经网络权重。
5. **多 Agent 物理分库（Persona Isolation）**：不同人格或宿主必须各自维护独立的 `dataRoot` 与 `memory.db`（如 DSH 侧与 AGY 侧彻底分库）；若需跨 Agent 共享项目事实，仅允许额外挂载独立的**只读共享空间**，严禁混写私人库。

---

## 3. v2.3.2 源码耦合边界实证审计

对 `D:\dev\dsh-doubao-memory\lib` 的静态扫描结果（共 **106 个 JS 文件 / 37,335 LOC**，触碰 Cordis、`@deepseek-ai/*`、`ctx.llm`、`ctx.tool`、`dsh-storage-domain` 或 `schemastery` 的文件共 **32 个**）：

| 目录 | 文件数 | LOC | DSH 耦合文件数 | 耦合明细与迁移归属 |
| --- | ---: | ---: | ---: | --- |
| `lib/latent/` | 18 | 6,440 | **0** | 零耦合，直接整体迁入 `@arupa/core` |
| `lib/jitrl/` | 8 | 688 | **0** | 零耦合，直接整体迁入 `@arupa/core` |
| `lib/snapshot/` | 5 | 1,298 | **0** | 零耦合，直接整体迁入 `@arupa/core` |
| `lib/persona/` | 1 | 23 | **0** | 零耦合，直接整体迁入 `@arupa/core` |
| `lib/core/` | 6 | 476 | **1** | 仅 `core/llm.js` 调 `ctx.llm.stream` |
| `lib/memory/` | 13 | 3,506 | **5** | 核心 8 模块零耦合（`schema.js` v4 / `store.js` / `dynamics.js` / `recall.js` / `retrieval.js` / `upsert.js` / `export.js` / `index.js`）；仅 `extract.js`、`idle-extract.js`、`llm-call.js`、`safety-net.js`、`tools.js` 为宿主胶水 |
| `lib/wiki/` | 4 | 1,894 | **2** | `wiki/pipeline.js`、`wiki/schema.js` |
| `lib/lint/` | 5 | 1,283 | **3** | `lint/frontmatter.js`、`lint/pipeline.js`、`lint/schema.js` |
| `lib/reflect/` | 3 | 884 | **1** | `reflect/pipeline.js` |
| `lib/ingest/` | 4 | 1,262 | **2** | `ingest/pipeline.js`、`ingest/sessions.js` |
| `lib/phases/` | 5 | 1,865 | **1** | `phases/service.js` |
| `lib/proactive/` | 13 | 6,679 | **7** | `feishu.js`、`gather.js`、`index.js`、`llm.js`、`state.js`、`storage.js`、`themes.js`；其余节律/决策/队列/囤料模块可纯化复用 |
| `lib/` 根目录 | 21 | 11,037 | **10** | `agent-utils.js`、`client.js`、`config.js`、`index.js`、`latent-runtime.js`、`memory-system.js`、`paths.js`、`phase-detect.js`、`phase-quiet.js`、`views.js` |
| **合计** | **106** | **37,335** | **32** | 耦合高度集中于 4 道窄接缝（LLM 调用、工具注册、会话源、主动投递与存储） |

> 注：以上数字通过 `lib/**/*.js` 正则扫描实测得出，仅作解耦边界盘点；Phase 3.0-A 动工前需辅以 AST/import-graph 精确复核。

---

## 4. Pharos 3.0 三层六边形架构（端口与适配器）

```mermaid
flowchart TB
    subgraph HOSTS["外部宿主生态"]
        DSH_HOST["DSH 宿主"]
        AGY_HOST["AGY / feishu-agy-bridge"]
        CLI_HOST["本地终端 CLI / 其它 MCP 客户端"]
    end

    subgraph ADAPTERS["热插拔适配器壳"]
        AD_DSH["@arupa/dsh (Cordis 壳 / client.js / schemastery / dsh-storage-domain)"]
        AD_MCP["@arupa/mcp (Stdio + Streamable HTTP POST /mcp + 鉴权与回合门控)"]
    end

    subgraph CORE["@arupa/core (唯一内核，零宿主依赖)"]
        STORE["SQLite v4 (memory_gist / memory_detail / memory_context / memory_fts)"]
        LATENT["1024 维潜态流形 (latent / jitrl / snapshot)"]
        PIPE["纯知识引擎 (wiki / lint / reflect / ingest)"]
        PORTS["5 个标准热插拔端口 (Llm / SessionSource / ChannelDelivery / ToolRegistry / TurnGate)"]
    end

    DSH_HOST --> AD_DSH
    AGY_HOST --> AD_MCP
    CLI_HOST --> AD_MCP
    AD_DSH --> PORTS
    AD_MCP --> PORTS
    PORTS --> STORE
    PORTS --> LATENT
    PORTS --> PIPE
```

### 5 个核心热插拔端口契约（Core Ports）
1. **`LlmPort`**：抽象 `stream / complete` 与超时/降级链语义，替换 `lib/core/llm.js` 中硬编码的 `ctx.llm.stream`。
2. **`SessionSourcePort`**：抽象跨会话历史读取，替换 `lib/ingest/sessions.js` 对 DSH `sessionQuery` 的依赖。
3. **`ChannelDeliveryPort`**：抽象主动触发消息投递与凭据读取，替换 `lib/proactive/feishu.js` 及 `dsh-storage-domain` 直连。
4. **`ToolRegistryPort`**：将 `lib/memory/tools.js` 中的 4 个工具逻辑抽离为纯处理器（`recall_memory`、`memory_get`、`memory_remember`、`memory_revise`）；`@arupa/dsh` 负责注册至 `ctx.tools.register`，`@arupa/mcp` 负责暴露为标准 MCP Tool。
5. **`TurnGatePort`**：携带当前回合角色（`owner` / `peer_bot` / `handoff` / `readonly`），供各外壳层执行 fail-closed 权限拦截。

---

## 5. `@arupa/mcp` 星炬通道规范（双传输 × 工具契约 × 安全红线）

### 5.1 双传输模式
- **Stdio 模式**（`arupa-mcp --stdio --data-root <path>`）：面向本地 `agy`、终端 CLI 或其它桌面 MCP 客户端，零常驻守护进程，依托 SQLite WAL 并发安全读取。
- **Streamable HTTP 模式**（MCP Spec `2025-03-26`，`POST http://127.0.0.1:<port>/mcp`）：面向 `feishu-agy-bridge` 等常驻桥接服务。**明确不支持**旧版 HTTP+SSE（`2024-11-05`）。

### 5.2 标准化工具与桥接契约
- **事实记忆 4 工具（对齐 `lib/memory/tools.js`）**：
  - `recall_memory(query, max_tokens?, deep?)`：精简事实卡召回；**每次只读现开 `readonly` SQLite 连接**，天然穿透长寿命缓存并免疫 WAL stale 读问题；
  - `memory_get(id)`：按 `#id` 取回完整原话 `quote` 与出处 `source_ref`；
  - `memory_remember(...)`：主动写入长期事实或 `commitment`（强制非空原话 `quote` 与 `source_ref`，否则拒绝）；
  - `memory_revise(...)`：非物理删除的 `supersede` / `archive` / `pin` / `unpin`。
- **潜态住相桥接能力（Phase 3.0-C 接入）**：
  - `arupa_turn_step`：输入时间戳、消息长度与脱敏摘要，推进 1024 维流形与时空拓扑；仅返回合规的尾部瞬态提示后缀，**严禁回传原始向量分量或内部打分**；
  - `arupa_health`：只返回脱敏遥测状态（零路径、零原文、零分数）。

### 5.3 安全与无损降级红线
1. **严格回环绑定**：HTTP 服务强制监听 `127.0.0.1`，严禁监听 `0.0.0.0` 或局域网网卡。
2. **动态高熵鉴权**：每次启动生成 256-bit 随机 Bearer Token，校验使用 `crypto.timingSafeEqual`，严禁写入日志或版本库。
3. **防 DNS Rebinding**：严格校验 `Host` 头白名单，凡携带 `Origin` 头的浏览器跨站请求直接拒绝（`403 Forbidden`）。
4. **Turn-Level Gate（回合权限门控）**：群聊 Peer Bot 接力回合（`force_read_only`）与 `handoff` 摘要回合硬拒绝读取私人记忆库与一切写入操作（`PERMISSION_DENIED`），防止跨 Bot 间接提示词注入窃取隐私或污染记忆库。
5. **无损降级**：若 SQLite 损坏、IO 异常或 MCP 通道不可用，宿主主聊天服务必须正常启动与响应，仅将记忆子系统标记为 `degraded` 并在诊断日志与状态面板中明示。

---

## 6. 分阶段实施路线图与验收闸门

- **Gate 0（启动门槛）**
  - `v2.3.x` Pulsar 在 DSH 环境中测试收敛稳定；既有测试基线（`package.json.testBaseline`，当前 `714` tests / `713` pass）无新增回归。
- **Phase 3.0-A（原仓内端口抽离，零行为变更）**
  - 在现有目录内先行抽离 `LlmPort` 与纯 `memory/tools` 处理器；DSH 侧既有测试保持全绿，保证现有用户零感知升级。
- **Phase 3.0-B（Monorepo 拆包 + `@arupa/mcp` 首版）**
  - 拆分 `@arupa/core` / `@arupa/dsh` / `@arupa/mcp`；交付事实记忆 4 工具（Stdio + Streamable HTTP）及鉴权 / Origin / Turn-Level Gate 安全回归单测。
- **Phase 3.0-C（`feishu-agy-bridge` 实机对接 + 潜态住相跨宿主接入）**
  - 实测 `agy --settings` 会话级隔离能力；落地 DSH / AGY 物理分库与 Peer Bot 拦截回归验证；按需启用 1024 维潜态尾部瞬态注入。
- **Phase 3.0-D（正式发版 7 面同步）**
  - 同步以下 7 类视觉与元数据面为 **`无相 3.0 · 星炬（Pharos）`** 并通过 `test/docs-contract.test.js` 与视觉复检：
    1. `assets/icon.svg`
    2. `docs/arupa-banner.svg`
    3. `docs/arupa-architecture.png`（重渲染并视觉复检）
    4. `locale/*.json`
    5. `docs/DETAIL*.md`、`README*.md`
    6. `lib/client.js`（严守零新增 React Hook 与既有控件索引）
    7. `package.json`、`CHANGELOG.md`

---

## 7. 非目标与向后兼容承诺

- **非目标**：不做多 Agent 共享写库（规避人格串味与跨进程写锁争抢）。
- **数据兼容**：SQLite `SCHEMA_VERSION = 4`（`memory_gist` / `memory_detail` / `memory_context` / `memory_fts`）向后无缝兼容，从 v2.3.x 升级至 3.0 零数据迁移损失。
- **界面兼容**：Phase 3.0-A/B 不改动 DSH 设置页既有控件索引与配置键名。
- **发布隔离**：在 v2.3.x 稳定期结束前不破坏当前 `main` 分支发布节奏；本文档仅作为后续解耦施工的只读设计基线。
