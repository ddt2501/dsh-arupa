# 无相 3.0 · 星炬（Pharos）开工前先行研究报告

- **Status**: Research Revised v1.2（已完成双 AI 交叉复核 + Wave 1/1.5 离线实证闭环；不涉及 `lib/` 改动）
- **Date**: 2026-12-22
- **Baseline**: `dsh-doubao-memory v2.3.4`（阶段一收口分支 `v3/pharos`，commit `03b45be`）
- **Companion Docs**: [PLAN-V3.0-PHAROS-ARCHITECTURE.md](PLAN-V3.0-PHAROS-ARCHITECTURE.md) · [CHRONICLE.md](CHRONICLE.md) · [EXPERIMENTS-LEDGER.md](EXPERIMENTS-LEDGER.md) · [INDEX.md](INDEX.md)

---

## 摘要

在启动 V3.0 星炬（Pharos）跨生态拆包与代码重构之前，本报告从四个维度完成研究先行核验：

1. **工程实现深化**：确定潜态事件溯源（`latent-events.ndjson`）、零向量库版 L0/L1/L2 渐进披露、多端并发硬化与 `@arupa/core` 零第三方运行时依赖四项工程标准；
2. **实验方法升级**：制定将既有 **6,129 轮真实旧 Agent 会话轨迹**（OpenClaw 85.7 天 + Hermes 21.0 天）脱敏固化为永久回放基准的方案，并对齐国际一线记忆评测 **LongMemEval** 五维指标；
3. **竞品深度对照**：横评 2026 主流 Agent 记忆体系（重点剖析字节 **OpenViking / VLDB 2026 *VikingMem*** 及 Letta / Mem0 / Zep / Honcho / HippoRAG），锁定 Arupa 不可替代的哲学与技术护城河；
4. **跨生态易用性与防踩坑**：基于 Antigravity 官方插件 / Hook / MCP 规范设计 **`@arupa/agy` 原生插件壳**，提前列出 6 项硬性约束并对齐 2026 成熟 MCP 生态（Streamable HTTP `2025-03-26` + Resources + Prompts）。

---

## 1. 工程实现深化（零显存 / 零外部依赖前提下的四次跃迁）

除已定稿的「一核多壳 + 五端口 + 1 核 3 域 + 观测者效应双档透镜」外，V3.0 工程实现可进一步收紧四项底层能力：

### 1.1 潜态事件溯源与确定性时间旅行（`latent-events.ndjson`）
- **痛点**：当前 `latent-state.json` 仅存最新快照，调整衰减常数、双势阱门限或度规学习率后，无法离线验证「如果换成新参数，三个月前那次交互转折会怎么演化」。
- **方案**：在 `RUNTIME/state/` 旁增加只追加（append-only）的脱敏行为事件流 `latent-events.ndjson`，每行仅记录客观低维元数据：
  ```json
  {"v":1,"ts":1797943589995,"role":"user","charLen":42,"codeDensity":0.0,"epBoundary":false,"seedHitIds":["bond_03"]}
  ```
- **铁律**：**零原文、零情绪标签、零个人路径、零平台 ID**。
- **收益**：在纯 CPU 上，经 Wave 1.5 实测（`7,472` 条脱敏事件、`128B` 1-bit 指纹封装 `144 B/条`共 `1.03 MB`、预分配 `Float64Array` 缓冲池），5 次全量确定性重放 P50 耗时 **`298.01 ms`**（`39.88 µs/条`，较未优化基线提速 **`10.02×`**，SHA-256 100% 一致），既支持参数消融的「时间旅行」，也为 Tier 0 几何透镜提供可审计的轨迹回放。

### 1.5 渠道无关的通用输出节律契约（Channel-Agnostic Cadence）
3.0 是面向桌面端、网页端、CLI 与 IM 的通用基座，**绝不绑定飞书或任何社交软件气泡机制**：
- `@arupa/core` 只向任意宿主提供抽象、零污染的节拍与示范信号（篇幅包络建议、留白/克制标记、`Q→A` 自示范对）；
- IM 多气泡分包延时投递仅属可选外部适配层的锦上添花，绝不作为核心契约假设。

### 1.2 零向量库版 L0 / L1 / L2 渐进披露接口
吸收字节 OpenViking 的分级披露接口形态，但彻底摒弃外挂向量库与后台 LLM 摘要生成流水线：

| 层级 | OpenViking 做法 | Arupa 3.0 零成本实现 | 开销 |
| --- | --- | --- | --- |
| **L0（精简索引）** | 后台 LLM 摘要（~100 tok）+ 向量检索 | SQLite v4 `memory_gist` 精简事实卡（`recall_memory`） | 0 额外 LLM / 0 向量库 |
| **L1（域级导航）** | 后台 LLM 目录概览（~2k tok） | 由 `WIKI/{01-SELF,02-BOND,03-INSIGHTS}` 目录树 + `memory.kind` 分桶统计即时拼装的确定性索引 | <1ms 纯 SQL/FS |
| **L2（原话出处）** | 按需拉取原始文档 | SQLite v4 `memory_detail` 完整原话 `quote` 与 `source_ref`（`memory_get(id)`） | 严格按需单条读取 |

### 1.3 跨进程多端并发硬化
当用户在 AGY 桌面端、AGY CLI 与后台 `ingest` 任务之间并行共享同一人格库时，必须防锁死与脏读：
- **物理分库优先**：DSH 人格库与 AGY 人格库各自独立 `dataRoot`，绝不跨人格混写；
- **同人格多客户端并发**：`@arupa/core` 统一配置 SQLite `WAL` 模式 + `PRAGMA busy_timeout = 5000`；
- **读穿透缓存**：所有只读工具（`recall_memory` / `memory_get`）每次调用**现开 `readonly` 连接并即关**，免疫长寿命进程 WAL stale 读；
- **状态文件原子性**：所有 JSON 状态文件统一经 `temp + fsync + atomic rename` 写入，并辅以单调修订号围栏防止旧进程回写覆盖新状态。

### 1.4 `@arupa/core` 严格零第三方运行时依赖
- 运行基线锁定 Node `>=22.19.0`，仅依赖原生 `node:sqlite`、`node:crypto`、`node:fs`、`node:path`；
- **`dependencies: {}`**（Zero Runtime Dependencies），vendoring 仅留在 `@arupa/dsh` 安装壳中；
- 目标冷启动 **<30ms**，为 AGY 同步生命周期 Hook 的无感响应提供硬底气。

---

## 2. 实验方法学升级：真实会话回放与国际基准对齐

### 2.1 盘活既有真实旧 Agent 会话资产
项目已积累两份跨画像、跨频次的真实历史只读回放样本（详见 [EXPERIMENTS-LEDGER.md](EXPERIMENTS-LEDGER.md) §4）：
- **OpenClaw 长期样本**：`85.7` 天 / `2,752` 轮真人发言（稀疏长程）；
- **Hermes 高频样本**：`21.0` 天 / `3,377` 轮真人发言（密集阵发）；
- 合计 **`106.7` 天、`6,129` 轮真实交互**，叠加 `v2.3.4` 线上封存快照统计（`turnCount=105 / seedCount=256 / activeFactCount=1049`）。

**脱敏固化方案与样本边界（交叉复核诚实说明）**：
- 从原始会话仅抽取 `{ ts, role, charLen, codeDensity, turnGapMs, epBoundary }` 时间与形态序列，**100% 剔除原文与隐私标识**；
- **关键边界**：无标签的 6,129 轮行为序列仅能标定**时间与结构动力学行为**（如 `H-real` 作息滞后与轮转分布），**不足以单独标定语义阈值**（如 `codeDensity` 混合轮次误报或 LongMemEval 召回精度）；凡涉及语义阈值的实验（`I-real`、`M2/M3-real`）**必须配套小规模人工/金标准标注评测集**，不得仅靠无标签回放宣称结论。
- 在离线基准脚本中以固定确定性种子回放，直接攻克 `RESEARCH-V2.3-PULSAR.md` §5 明确承认的三项合成局限：
  1. **实验 I-real（门限标定）**：检验 `codeDensity = 0.25` 在真实「技术讨论夹杂私人情绪」混杂轮次中的真实误报率（此前 Stratum C 边界压力层实测已发现 `8/100` 漏放）；
  2. **实验 H-real（双势阱滞后稳健性）**：验证在 85.7 天长程稀疏与 21.0 天高频阵发两种真实作息下，`qualifiedDays` 能否稳住滞后态且绝不把「连续忙碌三天没聊」误判为关系冷战；
  3. **实验 M2/M3-real（千条级真实结构库对齐 LongMemEval）**：在与线上同量级（~1,000 条结构化事实）的测试夹具上，按 **LongMemEval 五维指标**拆分测评：
     - **IE**（Information Extraction，信息抽取）
     - **MR**（Multi-Session Reasoning，跨会话多跳）
     - **KU**（Knowledge Updates，知识更新与 `superseded` 防陈旧）
     - **TR**（Temporal Reasoning，时序演进推理）
     - **ABS**（Abstention，未知/过期拒答与噪声拦截）

### 2.2 三条实验铁律（制度化固化）
1. **预登记淘汰制（Pre-registered Ablation）**：承袭 `2026-12-13` `AGENTS.md` 消融纪律——任务、指标、淘汰阈值在运行前写死，跑不过基线立刻淘汰，绝不事后挑指标。
2. **100% 异源裁判盲评**：承袭 Phase 0 双端评审纪律——生成模型与裁判模型必须异源，隐藏条件标签，强制附带反事实 ABX 检验与 `uniquePrefixSha256` 缓存恒等校验。
3. **负结果必存档**：被证伪方案（如 Dense Hopfield、64D JL 投影、未中心化 2-hop RRI、按条数 EMA）统一刻入 [EXPERIMENTS-LEDGER.md](EXPERIMENTS-LEDGER.md) 负结果墓碑，防止后人重踩。

### 2.3 Wave 1 / 1.5 公开开源数据集实证基线（详见 `EXPERIMENTS-LEDGER.md` §8）
已完成 4 组国际/中文公开数据集的纯 CPU 零 LLM 基准（零隐私风险、可对外复现）：
- **`NaturalConv`（`1,800` 轮中文自然对话）**：Term-RI 编译 `66.1 ms` / `+6.68 MB`，同/跨对话分离度提升 **`1.58×–2.38×`**；常规 Hit@10 较 Pure Hash `+9.3pp`，同时确认**零词面重叠孤立闲聊句 Hit@10 均为 `0%`**。
- **`CharacterEval`（`77` 角色 / `13,263` 轮中文剧本）**：纯中文 `codeDensity` 误报 **`0.00%`**；`Q→A` 混合键（`0.65·Q_hist + 0.35·A_hist`）较仅匹配 `A_hist` 实现 Hit@1 **`+50.0%`** / MRR **`+34.2%`**。
- **`LoCoMo`（`272` 会话 / `5,882` 轮 / `1,531` 证据题 + `446` 对抗题）**：索引拼入规范化会话日期戳使 `Hybrid+Date` 整体 MRR 达 **`0.3998`**（较 BM25 `+0.029`，`temporal` 类 `+0.039`）；同时证伪「相似度阈值可做对抗拒答」（`cat-5` 不可解题平均 BM25 `12.45` > 可解题 `11.14`）。
- **`LongMemEval oracle`（`479` 题子集基线，平均 `21.9` 轮/题）**：总体 `Hybrid` MRR **`0.7009`**，且纯内存 `IDF²` Term-RI 在 `multi-session`（Hit@1 `51.2%` vs `45.6%`）与 `knowledge-update`（Hit@1 `59.7%` vs `55.6%`，Hit@5 `98.6%`）正面赢过 BM25。

---

## 3. 竞品全景对照与不可替代区分度（2026 格局）

| 系统 | 核心记忆范式 | 核心强项 | 结构性代价 / 盲区 |
| --- | --- | --- | --- |
| **字节 OpenViking**（VLDB 2026 *VikingMem*） | `viking://` 虚拟文件系统 + L0（~100 tok）/ L1（~2k tok）/ L2 三级渐进加载 + 目录递归检索 | 工作区/代码库/文档检索省 input token `80%–91%` | 强依赖外挂向量库 + 后台 LLM 逐层生成摘要；无非语言潜态与关系动力学 |
| **Mem0** | LLM 事实抽取 + 向量/图混合 API | 接入极快，用户偏好记忆生态成熟 | 黑盒抽取、重云端/向量基础设施、无前缀恒等保护与时间节律 |
| **Letta（原 MemGPT）** | 类 OS 分页，Agent 调工具频繁改写 Core Memory 块 | 长程自主编辑能力强 | **频繁改写前缀直接击穿 KV Cache**，token 开销大且易自我漂移 |
| **Zep / Graphiti** | 时序知识图谱（边带起止有效时间窗） | 事实演进时间线精确（防陈旧事实） | 重图数据库基础设施，单机轻量部署成本高 |
| **Honcho** | 多用户心理/意图画像建模 | 社交与陪伴场景意图推理细腻 | 偏黑盒托管推理，缺乏白盒 Markdown 审计与本地主权 |
| **HippoRAG** | 海马体索引 + Personalized PageRank | 大语料多跳逻辑推理强 | 重离线构图，非完整跨宿主陪伴运行时 |
| **无相 · Arupa 3.0（Pharos）** | **1024D 零显存无模型流形 + SQLite v4 原话单真源 + 1 核 3 域白盒 + 观测者效应透镜** | **前缀字节恒等（`-95.89%`）· 0 GPU / 0 向量库 / 0 核心第三方依赖 · 相层永不打分 · 不看则无相，看则单向坍缩** | 不追求海量企业文档库 RAG（明确非目标） |

### 区分度定位：「取 OpenViking 之形，守无相之魂」
- **绝不参战的拥挤红海**：不外挂向量库、不堆离线大模型摘要树、不做企业级文档百科 RAG。
- **别人做不到的三重反直觉护城河**：
  1. **状态表达**：业界普遍用自然语言画像或好感度分数写进 Prompt；Arupa 用纯 CPU 1024D 几何流形让状态「无字显影」。
  2. **缓存与成本**：业界普遍在后台不停调 LLM 摘要重写上下文（击穿 KV Cache）；Arupa 用字节恒等 `CORE.md` + 观测者效应实现「无人观看时零独白、零前缀破坏」。
  3. **渐进披露**：仅借用 OpenViking 优雅的 L0/L1/L2 三级按需加载契约形态，用纯 SQLite v4 + 三域白盒 Markdown 零成本落地。

---

## 4. 跨生态易用性与 AGY / MCP 适配防踩坑指南

### 4.1 关键洞察：仅有 `@arupa/mcp` 不足以获得完整原生体验
若只挂载裸 MCP Server，在 AGY 桌面端 / AGY CLI 中 Agent 只能**被动等待模型自行决定调用 `recall_memory`**——无法在会话开启时自动注入 `CORE.md`，也无法每轮静默推进 1024D 流形。

因此 V3.0 正式规划增补第四个薄壳包：**`@arupa/agy` 原生插件壳（`plugins/arupa/`）**，让你脱离飞书桥即可在 AGY Desktop / AGY CLI 中直接拥有完整记忆与潜态：

```text
plugins/arupa/
├── plugin.json             # 原生启停清单（AGY UI 与 agy plugin enable/disable 一键管理）
├── mcp_config.json         # 挂载 @arupa/mcp（Stdio，天然读取 PLUGIN_DATA 作为独立 dataRoot）
├── hooks.json              # ★ 必须位于插件根目录！原生生命周期接管潜态
├── rules/
│   └── AGENTS.md           # L0/L1/L2 渐进披露记忆规约与边界声明
└── skills/
    └── arupa-observe/
        └── SKILL.md        # 手动触发「观测者坍缩显影」技能
```

**生命周期映射表**：
- `SessionStart` → 一次性注入 `CORE.md` 静态核（保护 KV Cache）；
- `PreInvocation` → 推进 1024D 流形，并在命中 Gate1/Gate2 时仅注入极短尾部瞬态联想；
- `Stop`（`terminationReason === "NO_TOOL_CALL" && fullyIdle`）→ 异步 `detached` 触发自言采集与空闲事实抽取，**0 阻塞回复**；
- `PreToolUse` → 可选挂接 `/dev` 专注静音与 `TurnGate` 只读拦截。

### 4.2 基于本机定制文档的 6 项实现假设（3.0-C 必须以真机 contract test 锁定）
依据当前本机 Antigravity 定制规范（`agy-customizations/docs/{mcp_servers,hooks,plugins}.md`）。**注意**：宿主版本演进可能调整细节，以下条目当前定位为**「待真机 contract test 锁定的实现假设」**：

1. **`PreInvocation` 每轮多次触发陷阱**：它会在**每一次模型调用前**运行（1 轮若调 10 次工具会触发 11 次！）。必须严格门控 `invocationNum === 0` 并按 `conversationId` 状态桶去重，否则潜态流形会被加速推进 11 倍。
2. **原生插件 `hooks.json` 路径红线**：原生插件（含 `plugin.json`）**严格只读取插件根目录 `<plugin_dir>/hooks.json`**；放在 `hooks/hooks.json` 会被静默忽略。
3. **stdout 严格 protojson（camelCase）校验**：多出任何未定义顶层键（如 `additionalContext`）会导致整包解析失败并静默丢弃；`systemMessage` 必须是嵌套对象 `{"systemMessage": {"systemMessage": "..."}}`。
4. **宝藏字段 `metadata.user_markdown`**：在 Hook 输出中填充 `metadata.user_markdown` 而将 `systemMessage` 留空，可在 AGY 界面内联渲染**仅用户可见、模型绝对不可见**的卡片——天生契合「观测者效应」与「剧透封印」UI。
5. **同步阻塞性能红线与并发单写者契约（复核补强）**：AGY Command Hooks 同步阻塞 Agent 主循环，因此 `PreInvocation` 必须控制在 **<50ms 纯本地计算**，耗时抽取一律下放 `Stop` 并以 detached 后台进程执行。**并发关键**：`Stop` 的 detached 异步写与下一轮 `PreInvocation` 的同步读之间，必须落实**单写者锁（或原子 rename + 修订号幂等合并）**，防止丢更新或读到旧状态，并在 3.0-C 通过真机竞态 contract test 验收。
6. **零配置物理隔离变量**：官方会自动向插件 MCP 与 Hooks 注入 `PLUGIN_ROOT` 和 `PLUGIN_DATA` 环境变量，直接将 `PLUGIN_DATA` 作为 AGY 侧默认独立 `dataRoot`，天然与 DSH 人格库物理隔离。

### 4.3 对标 2026 成熟 MCP 生态（不造轮子）
面向 Claude Desktop、Cursor、Windsurf、Zed、OpenCode 等通用 MCP 客户端：
- **双传输标准**：Stdio（本地零守护进程）+ 无状态 **Streamable HTTP**（MCP Spec `2025-03-26`，明确弃用旧版 `2024-11-05` HTTP+SSE）；
- **高质量 Tool Schema**：扁平强类型 JSON Schema、自纠错错误提示、显式声明只读/破坏性语义（`readOnlyHint` / `destructiveHint`），返回结果分页有界；
- **补齐 Resources（应用驱动只读上下文）**：暴露 `arupa://core`、`arupa://observe/snapshot`、`arupa://observe/manas`、`arupa://wiki/index`（L1 域导航），可缓存、零副作用；
- **补齐 Prompts（用户手动控制模板）**：暴露 `/observe`（观测者坍缩）、`/remember`（原话入库）、`/dev-focus`（静音专注切换）；
- **极简入门体验**：提供 `arupa init` CLI 一键生成对应宿主的配置片段，告别手改 JSON 路径。

---

## 5. 延伸阅读：设计哲学与数学内核二阶深研

本报告已完成工程、实验、竞品与生态适配的先行研究；关于「设计哲学实现再进一步（*Ipse* 承诺引力、自反熏习、时间性与沉默双不确定性）」与「人格显现数学内核源码级解剖（含 P0 Predict–Update 缺陷、Karcher 均值、FPE 连续时间编码与过度数学化红线）」的完整专题研究，已独立成篇：

→ **[RESEARCH-V3.0-PHILOSOPHY-AND-MATH.md](RESEARCH-V3.0-PHILOSOPHY-AND-MATH.md)**
