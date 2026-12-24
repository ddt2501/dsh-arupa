# 研究二（Study II）预登记实验方案：无提示词改写下的条件分布偏移与方差归因

- **英文标题**：*Causal Attribution and Effect-Size Decomposition of Prompt-Invariant Conditioning Mechanisms and Geometric State Constructions on Black-Box LLM Response Distributions*
- **Status**：Pre-registered Protocol v1.2.1（**Stage II-1 试点已完成**，实测报告见 [RESEARCH-V3.0-STUDY2-PILOT.md](RESEARCH-V3.0-STUDY2-PILOT.md)；经 PR #47 对抗审计修订并冻结开跑前 4 项 P2 清单，明确拆分 **Confirmatory 验证性主轨** 与 **Exploratory 探索性扩展轨**；零涉及 `lib/` 运行时改动）
- **Date**：`2026-12-24`
- **Public Repository**：`https://github.com/ddt2501/dsh-arupa`
- **Companion Docs**：[INDEX.md](INDEX.md) · [RESEARCH-V3.0-PAPER1-EMPIRICAL-VALIDATION.md](RESEARCH-V3.0-PAPER1-EMPIRICAL-VALIDATION.md) · [EXPERIMENTS-LEDGER.md](EXPERIMENTS-LEDGER.md) · [PLAN-V3.0-PHAROS-ARCHITECTURE.md](PLAN-V3.0-PHAROS-ARCHITECTURE.md)

---

## 摘要

在闭源云端大语言模型（Black-Box LLM）的推理接口约束下，激活引导（Activation Steering）等白盒内生干预方法无法直接部署。工程实践通常依赖**不改写静态系统提示词（Prompt-Invariant）的外生条件化机制**及其上游数学表征构造，来调控模型的长期人格一致性、语境共鸣与回复分布。然而，现有系统普遍缺乏严谨的**效应量量化与边际方差归因**——难以区分某项设计究竟产生了独立显著的分布偏移，抑或仅是其他通道的冗余投影。

本研究方案确立一套**严格区分「验证性主轨（Confirmatory）」与「探索性扩展轨（Exploratory）」的预登记实验协议**，在锁定静态前缀字节恒等（`uniquePrefixSha256 = 1`）的前提下，结合反事实 ABX 可辨识度、2×2 异源跨家族 AB/BA 盲评与 **精确 `2⁴ = 16` 联盟 Shapley 分解**：
1. 在 **Confirmatory 验证性主轨**上检验 4 个互斥核心黑盒通道组（`C1 / C2b / C3-soft / C4`，另设 `C2a vs C2b` 独立配对对比）与 6 级上游数学构造（`M0 / M1 / M2 / M3 / M5 / M6`），唯一适用 §6 预登记淘汰红线；
2. 在 **Exploratory 探索性扩展轨**上评估新候选方法（`C2c`、`C5`、`C6`、`M4`、`M7`）以及同模型/同端点/同前缀条件下的**外部参照干预对比轨**（`G1` `logit_bias`、`W1a` `Split-Softmax`、`W1b` `Activation Steering`），仅作后续独立验证线索与效应参照，不构成任何「上界」或预支结论。

> **v1.2 修订纪要（相对 v1.1 与 PR #47 审计收口）**：
> 1. **如实修正 `C3-hard` 试点结论**：Stage II-1 中 `C3` 相对 `C0` 的配对胜率为 `2:12`（双侧 `p = 0.0129`，`q_FDR = 0.0774`，小样本未达 `q_FDR < 0.05` 显著线），综合得分差值为 `-0.656`（与胜率检验属不同统计量）。因此将其记为「方向不利的试点信号（未达 FDR 显著线）」，修订后的 **`C3-soft`** 必须作为新假设在剔除试点样本的 Stage II-2 新鲜切分上验证。
> 2. **消除所有开放分析分岔**：锁定 Confirmatory Layer A 为精确 **`2⁴ = 16` 联盟 Shapley**（`B = 2,000` 探针级 cluster bootstrap，`seed = 20261224`）；将尚未达大样本功效或属新构想的 `C2c / C5 / C6 / M4 / M7` 与外部参照轨明确划入 Exploratory，并给出全部新因子的可执行公式、阈值与预算。
> 3. **重写 RQ6 与 Layer C 统计量**：删除「天花板 / 上限比例」表述，改为同模型、同前缀、同解码、同探针集、单一主终点下的 **external reference comparator** 配对差值 `Δ_diff`（条件比值仅在参照效应 95% CI 严格排除 `0` 且 `> 0` 时作为探索性指标附报）。
> 4. **更新引文与端点时效标注**：修正 Li et al. (2024) 与 *Res-JEPA* (`arXiv:2612.30832`) 正式标题及各自归属，并为 `logit_bias` / DeepSeek 参数矩阵标注核查日期（`2026-12-23`）。
> 5. **锁定「工程基座 ↔ 研究实证」交替路线**：先落 Phase 3.0-A2 获得 1:1 生产同构实验台，再执行 Stage II-2。

---

## 1. 研究问题（Research Questions）

- **RQ1（边际显著度 · Confirmatory / Exploratory 分层）**：在静态关系核前缀字节恒等、零情绪散文注入条件下，各非提示词条件化通道（`C1–C6`）分别能诱发多大幅度的条件输出分布偏移与盲评可辨识度？
- **RQ2（通道交互与冗余性 · Confirmatory）**：4 个互斥核心通道组（`G_mem = C1`、`G_ex = C2b`、`G_pace = C3-soft`、`G_cur = C4`）之间存在协同增益（Super-additive Synergy）还是信息冗余（Sub-additive Redundancy）？精确 `2⁴` 联盟下的最小充分子集是什么？
- **RQ3（上游数学构造传导效率 · Confirmatory）**：在纯离线检索指标上取得优势的数学构造（如 `Hyb50` 融合检索、Predict–Update 时间语义解耦与 `charNormCap`、Rank-8 黎曼度规与禁忌避让），在经过 LLM 解码器非线性映射后，能否转化为端到端回复分布中统计显著的正向增益？
- **RQ4（渠道无关软节律的独立效应 · Confirmatory）**：在剔除 Stage II-1 试点数据的新鲜切分上，仅在短句非技术语境触发软上限的 **`C3-soft`** 能否在不伤角色丰满度的前提下独立降低冗长感与僵硬率？
- **RQ5（残差惊奇度门控与 Best-of-N 测试时重排 · Exploratory）**：将预测误差残差重定位为惊奇度门控（`M7`），并在低频高价值回合引入 0-GPU 流形/度规驱动的 Best-of-N（`K = 3`）输出重排（`C6`），相对同预算基线是否带来额外一致性增益且无模式坍缩？
- **RQ6（与外部参照干预的同条件对比 · Exploratory）**：在**同一模型权重、同一静态前缀、同一解码配置、同一探针集及单一主终点**约束下，无相 3.0 黑盒几何机制（`A+B`）与外部参照干预（`G1` `logit_bias`、`W1a` `Split-Softmax`、`W1b` `Activation Steering`）各自的主效应差值 `Δ_diff = θ_arupa - θ_ref`（及 95% cluster bootstrap CI）是多少？

---

## 2. 实验硬性控制不变量（Hard Control Invariants）

所有实验组强制遵守以下四条控制不变量：

1. **前缀字节恒等不变量（Prefix Byte Identity）**：同一角色/会话内的所有对照条件共享逐字节相同的静态系统提示前缀（`CORE.md`），每次推理前断言 `uniquePrefixSha256 === 1`。
2. **零情绪标签散文不变量（Zero Affective Meta-Prose）**：动态尾部槽位严禁出现「你此刻感到温暖/疲惫」「请表现得更简洁」等导演式形容词指令，仅允许注入客观记录、自示范原句对或结构化低维参数。
3. **渠道无关不变量（Channel-Agnostic Presentation）**：所有评估样本以纯文本回合格式统一呈现，不依赖飞书或任何特定即时通讯软件的多气泡发送特性。
4. **解码随机性配对控制与新鲜数据隔离**：支持 `seed` 的端点强制使用配对种子；不支持严格确定性的端点执行重复采样（`K ≥ 2`）并将采样方差纳入混合效应模型随机项。**所有 Stage II-2 验证性评估严格剔除 Stage II-1 试点已使用的 16 条 `CharacterEval` 与 16 条 `LoCoMo` 探针 ID。**

---

## 3. 三层实验因子矩阵（Confirmatory vs Exploratory vs External Reference）

### 3.1 Layer A：黑盒非提示词显影通道

> **接口可用性说明**：文本尾部注入与流形/历史策展通道（`C1 / C2a / C2b / C2c / C3-soft / C4`）适用于标准聊天补全 API；**受端点采样能力或额外生成预算限制的通道（`C5` 采样参数、`C6` `K=3` 多样本重排）已单列于 Exploratory**，不纳入通用最小依赖假设。

| 因子编号 | 轨道 | 通道名称（专业术语） | 可执行操作定义（严守零情绪散文） |
| --- | :---: | --- | --- |
| **`C0`** | Confirmatory | 静态核基线（Static Core Baseline） | 仅保留 `IDENTITY/CORE.md` 字节恒等前缀，零动态尾部干预。 |
| **`C1`** | Confirmatory | 尾部客观记忆碎片注入（`G_mem`, `order:90`） | 紧贴用户提问前放置 ≤2 条客观历史事实碎片（按当前上游检索器选出，单条 ≤120 字）。 |
| **`C2a`** | 独立配对对照 | 单句自言切片（Answer-Only, `order:92`） | 仅按历史回答 `A_hist` 相似度检索并置入 ≤2 条历史自言（用于单独的 `C2a vs C2b` 配对对比，不与 `C2b` 同进 Shapley 联盟避免共线性双计）。 |
| **`C2b`** | Confirmatory | 上下文配对自示范（`G_ex`, `order:92`） | 按混合键 `0.65·Q_hist + 0.35·A_hist` 检索并置入 ≤2 组 `(Q, A)` 短对，每组总长 ≤180 字。 |
| **`C3-soft`** | Confirmatory | 语境触发软节拍包络（`G_pace`） | **仅当用户消息 ≤30 字且 `codeDensity v2 < 0.20` 时触发**：API 层设 `max_tokens = clamp(P75_char_tok, 80, 220)`（固定换算 `P75_char_tok = Math.ceil(P75_chars * 0.75)`），强制记录 `finish_reason === 'length'` / 截断率；**不加硬性短句指令**，不支持 `max_tokens` 的 CLI 后端诚实标为 `endpoint-unsupported`（绝不以文本指令替代）。替代试点旧名 **`C3-hard` (pilot 旧名)** 的不利方向信号（`2:12`, `p = 0.0129`, `q_FDR = 0.0774`; 综合得分差 `-0.656`）。 |
| **`C4`** | Confirmatory | 滚动历史漂移修剪（`G_cur`） | **仅当对话轮数 ≥8 时触发**（依据 Li et al., 2024 揭示的多轮注意力衰减与指令不稳定性）：原样保留 `CORE.md` 前缀与最近 3 轮；对第 `1..(t-4)` 轮按 `score_i = cos(enc(turn_i), u_t) - 0.5 · codeDensity_v2(turn_i)` 排序，将得分最低的 `30%` 轮通过**确定性抽取算子（0 LLM 成本）**折叠为单行客观事实摘要（≤40 字/轮），最多完整保留 6 个高共鸣锚点轮；**同步设同长度随机折叠对照 `C4-rand`（`seed = 20261224`）**以分离「策展收益」与「上下文更短效应」。 |
| **`C2c`** | Exploratory | 对比自示范 / 客观反例锚定（Contrastive ICL） | 在尾部按探针索引奇偶**AB/BA 平衡正负顺序**置入：1 组正向 `(Q, A)` 历史对 + 1 条来自其他角色最低余弦且长度偏差 **`≤ 20%`** 的确定性出戏反例（标注中性标签 `[已废弃边界参照]`，零说教词）。 |
| **`C5`** | Exploratory | 潜态离散度耦合采样调制 | 将无相流形离散度 `σ_t` 映射为有界温度微调 `T_eff = clamp(T_0 + 0.30 · (σ_t - 0.50), T_0 - 0.15, T_0 + 0.15)`；**按端点能力分层报告**，跳过不支持或忽略 `temperature` 的思考/推理模型。 |
| **`C6`** | Exploratory | 潜态引导 Best-of-N 输出重排（`K = 3`） | **仅限低频高价值回合**（冻结规则：`silenceHours > 48 \|\| isReunion \|\| isProactive`）：以 `T = 0.7` 并行独立采样 `K = 3` 条候选（显式记录 `×3` 输出 token 成本与 P50/P95 延迟）；按确定性纯数学打分 **`J(y_k) = cos(enc(y_k), u_t) - 1.0 · max_{v ∈ T} max(0, cos(enc(y_k), v) - 0.35)`** 选最高者（并列取最小索引 `k`；**冻结 8 句禁忌锚集 `T`**：`作为AI语言模型` / `很高兴为您服务` / `综上所述` / `首先…其次…最后` / `希望对您有帮助` / `如果您还有其他问题` / `作为一个人工智能` / `随时为您效劳`）。**红线声明**：`J(y_k)` 仅作输出端一次性筛选，**绝不写回潜态 `u_t`、绝不向用户或模型暴露任何分数**；同步对比同预算 `Random-1-of-3` 与 `K=3` Self-Consistency / LLM 自评分基线，并监测 Distinct-2 / Self-BLEU 防模式坍缩。因未定义候选间效用矩阵，本方法准确命名为 **Best-of-N Reranking**（不称 MBR）。 |

**精确联盟设计（消除分岔）**：
- **Confirmatory Layer A** 固定对 4 个互斥核心通道组 `{G_mem, G_ex, G_pace, G_cur}` 执行**完整 `2⁴ = 16` 联盟**评测（每联盟复用完全相同的探针集与字节恒等前缀），从而无近似误差地算出精确 Shapley 值 `φ_k`。
- `C2a vs C2b` 单独作为 1 组配对对比；`C2c`、`C5`、`C6` 仅走 Exploratory 独立配对对比。

### 3.2 Layer B：上游数学构造端到端传导消融

固定 Layer A 槽位形态（`C1 + C2b`），仅替换上游索引/演化算子以测量数学构造向最终 LLM 回答准确率的传导效率：

| 因子编号 | 轨道 | 上游数学构造 | 对照意图 |
| --- | :---: | --- | --- |
| **`M0`** | Confirmatory | 均匀随机/近邻时间基线（Random / Recency-Only） | 排除「只要往尾部塞点东西就有效」的安慰剂效应（Placebo Control） |
| **`M1`** | Confirmatory | 纯字面稀疏检索（BM25 Lexical Baseline） | 经典信息检索强基线 |
| **`M2`** | Confirmatory | 稠密确定性哈希投影（`hashTextToUnitVector`, 1024D） | 检验无共现几何基线 |
| **`M3`** | Confirmatory | 融合检索（`Hyb50`: `BM25 + IDF² Term-RI` + 会话日期） | 检验 Paper I `v1.1` 双种子全量 479 题显著领先的融合排序能否端到端传导 |
| **`M5`** | Confirmatory | Predict–Update 三层球面流形（`decohereField` + `warmup30` + `charNormCap`） | 检验时间增益解耦与拆泡不变性修正后在长沉默重逢场景下的平滑度增益 |
| **`M6`** | Confirmatory | Rank-8 对数欧氏黎曼度规 + 负曲率禁忌避让 | 检验非事务过滤与禁忌抑制是否显著降低 OOC / 僵硬台词率 |
| **`M4`** | Exploratory | VSA-MAP 结构化角色-填充绑定（`role ⊗ filler + permute`） | 检验极性/施受事绑定是否降低角色与归属混淆 |
| **`M7`** | Exploratory | 预测编码惊奇度门控（Surprise Gate） | **受预测编码（Rao & Ballard, 1999）与残差潜态思想启发（不宣称 *Res-JEPA* 为 LLM 直接证据）**：避开 Paper I `v1.1` 已证伪的切空间残差坐标直接替换，计算 `e_t = 1 - cos(x_t, u_{t\|t-1}) ∈ [0, 2]`（`u_{t\|t-1}` 为 `decohereField` 预测态），按 **`α_eff = α_0 · clamp(0.4 + 1.2 · sigmoid((e_t - 0.75) / 0.15), 0.4, 1.6)`** 门控状态更新步长，按 **`Δτ_priming = -min(0.05, 0.05 · max(0, e_t - 0.75))`** 微调尾部联想唤醒阈值（日常寒暄低扰动、语境拐点高响应）。 |

### 3.3 Layer C：外部参照干预对比轨（External Reference Comparators — 非上界假设）

> **定位声明**：Layer C 均为 **Exploratory** 独立对照臂，**不进入 `@arupa/core` 通用必选依赖**，也**不预设任何一臂是理论「上界 / 天花板」**。所有比较严格锁定：**同一模型权重 + 同一静态前缀 + 同一解码配置 + 同一探针集 + 单一主终点**。

| 因子编号 | 参照干预（分臂独立归属） | 端点支持边界与技术事实（核查日期：`2026-12-23`） | 对比焦点 |
| --- | --- | --- | --- |
| **`G1`** | 灰盒 `logit_bias` 禁忌词负偏置（`-3 ~ -8`） | 依据 `2026-12-23` 各家公开 API 文档：Anthropic Claude 与 Google Gemini / Vertex AI 官方 API 当前未提供 `logit_bias` 参数；DeepSeek 官方文档标注 `frequency_penalty` / `presence_penalty` 已弃用（传入不生效），且思考模式对 `temperature` / `presence_penalty` / `frequency_penalty` 无效（`top_p` 依模型）；OpenAI Chat Completions 及常见本地引擎（vLLM / llama.cpp / Ollama）支持 `logit_bias`。另受限于模型专属 `token_id` 词表与中文 byte-level BPE 子词碎片化风险。 | 同一支持端点上，词表级硬压制 vs 尾部 `C2b / C2c` 语境软牵引在 AI 腔抑制与自然度上的配对差值 |
| **`W1a`** | 白盒 `Split-Softmax` 注意力重加权（Li et al., 2024） | 仅适用于本地开源权重模型（如 7B–14B 开源中文模型），闭源云 API 不可触及。 | 长对话（≥8 轮）抗注意力衰减稳定性对比：`C4`（黑盒减法）vs `Split-Softmax`（内部注意力重加权） |
| **`W1b`** | 白盒 `Activation Steering / Persona Vectors`（Chen et al., 2025） | 仅适用于本地开源权重模型（需提取并向残差流注入层间人格方向向量）。 | 同一开源模型权重下，残差流方向注入 vs 无相 3.0 黑盒 `A+B` 的保真度/自然度/OOC 配对差值 |

---

## 4. 多维响应变量与因果归因统计框架

### 4.1 三层测量指标

1. **第一层 · 零裁判客观分布偏移（Model-Free Distributional Shift）**：长度 Wasserstein-1 距离与分位差、双字 Jensen–Shannon 散度（`D_JS`）、句向量/n-gram 中心余弦位移（`Δcos`）、Distinct-2 / Self-BLEU、`uniquePrefixSha256 = 1` 校验。
2. **第二层 · 反事实 ABX 可辨识度**：同一提问 `Q` 下反转单一条件生成 `(A, B)` 乱序交盲评裁判判断来源；采用**精确双侧二项检验**与 **Wilson 95% 置信区间**（`H0: p = 0.50`）。
3. **第三层 · 异源跨家族 AB/BA 盲评**：生成与裁判分属不同模型家族；强制 AB / BA 位置互换双判（不一致保守计平局）；输出 **Bradley–Terry 胜率差**、**Cohen's `κ`** 以及 **保真度 / 自然度 / 僵硬率 / OOC 率 / 边界坚守率**。主综合终点固定为 **`Y = 0.5 · Fidelity + 0.5 · Naturalness`**（范围 `[1, 5]` 归一），与配对二项胜率检验分开独立报告，绝不混写。

### 4.2 效应量、精确 Shapley 与 RQ6 可识别估计量

1. **Confirmatory 多重比较校正**：对主轨全部预登记假设族（**固定 `m = 10`**：4 个 Layer A 核心组主效应 + `C2a vs C2b` + 5 个 Layer B 非基线臂相对 `M0`/`M1` 预登记对比）统一执行 **Benjamini–Hochberg FDR** 校正（`α = 0.05`），同时报告 ANOVA 偏 `η_p²` 与 Cohen's `d`（非正态指标附 Cliff's `δ`）。
2. **精确 `2⁴ = 16` 联盟 Shapley 值（无近似分岔）**：针对 Confirmatory 4 组 `N = {G_mem, G_ex, G_pace, G_cur}` 实测全部 16 个子集 `S ⊆ N` 的联盟值 `v(S)`（主终点 `Y` 相对 `C0` 均值差），精确计算：
   `φ_k = Σ_{S ⊆ N\{k}} [ |S|! · (|N| - |S| - 1)! / |N|! ] · [ v(S ∪ {k}) - v(S) ]`
   确保 `Σ φ_k = v(N) - v(∅)`。不确定性统一采用**固定随机种子 `20261224`、`B = 2,000` 次探针级 cluster bootstrap** 给出百分位 95% CI（不允许事后切换分组或估算器）。
3. **RQ6 外部参照对比估计量（可识别且无未定义比值）**：
   - **主估计量**：同模型、同前缀、同解码、同探针集下 `Δ_diff = θ_arupa - θ_ref` 及 95% cluster bootstrap CI（`θ` 为主综合终点 `Y` 相对 `C0` 增益）。
   - **次级条件比值（仅 Exploratory 附报）**：`ρ = θ_arupa / θ_ref` **仅当 `θ_ref` 的 95% bootstrap CI 严格排除 `0` 且下界 `> 0` 时计算并附百分位 95% CI**；否则显式记录 `ratio: undefined`，只报告 `Δ_diff`。

---

## 5. 数据集、新鲜切分与统计功效分析（Power Analysis）

全部采用已校验落盘的公开开源基准，并**严格剔除 Stage II-1 试点已用的 `16 + 16` 条探针 ID**：

| 基准集合 | 轨道与样本规模 | 对应研究问题 |
| --- | --- | --- |
| **`CharacterEval`**（中文剧本多角色） | **Confirmatory**：`20` 角色 × `10` 新鲜场景 = **`n = 200`**（用于精确 `2⁴` 联盟主轨）；**Exploratory**（`C2c / C5 / C6`）：独立分层 **`n = 100`** | RQ1 / RQ2 / RQ4 / RQ5 |
| **`CPED`**（中文个性化情感对话） | **Confirmatory**：按大五人格/情绪分层抽取 **`n = 200`**（与 `CharacterEval` 合并得 **`n = 400`** 跨语料主检验集） | RQ1 / RQ2 / RQ4 |
| **`LoCoMo` & `LongMemEval`（`N = 600` 高干扰池）** | **Confirmatory Layer B**：分层抽样 **`n = 200`** 题（覆盖 IE / MR / KU / TR / ABS）；**Exploratory**（`M4 / M7`）：`n = 100` | RQ3 / RQ5 |
| **Layer C（`G1 / W1a / W1b` 参照轨）** | **Exploratory**：在对应支持端点/开源模型上复用 `CharacterEval` 独立子集 **`n = 100`** | RQ6 |

**更新后的最小可检出效应量（MDE）精确功效仿真**（脚本 `study2_power_sim.mjs`，`seed = 20261224`，双侧功效 `1 - β = 0.80`，计入 Confirmatory `m = 10` 族保守等效 `α' = 0.005`）：
- **精确双侧二项 ABX / 非平局胜率**：`n = 200`（单数据集）达成 `≥ 80%` 功效需 **`p ≥ 0.632`**（实测 `80.69%`；原 `0.625` 精确功效为 `74.56%`）；`n = 400`（合并集）需 **`p ≥ 0.592`**（实测 `80.10%`；原 `0.590` 精确功效为 `77.75%`）。
- **配对连续指标（Cohen's `d`）**：`n = 200` 可检出 `d ≈ 0.258`；`n = 400` 可检出 **`d ≈ 0.182`**。
- **精确 `2⁴ = 16` 联盟 Shapley 95% CI 半宽**（`B = 2,000` cluster bootstrap，试点校准 `σ_within = 0.9892`，联盟间相关 `ρ = 0.40`）：`n = 200` 时单组 `φ_k` 半宽 **`±0.058–0.060`**（4 分量程的 `±1.45%–1.49%`）；`n = 400` 合并时收敛至 **`±0.041–0.042`**（4 分量程的 `±1.03%–1.06%`）。
- **Exploratory 轨道（`n = 80–100`）**：仅用于方向估计、效应量区间与下一轮 Confirmatory 样本量定标（`d ≥ 0.30`），不单独宣称验证性淘汰或晋级结论。

---

## 6. 预登记淘汰与证伪红线（仅适用于 Confirmatory 主轨）

1. **淘汰线（归入负结果墓碑）**：Confirmatory 主轨中任意通道组或数学构造若满足以下任一条件，判定为「不进入 V3.0 默认主干」：
   - 对照 `C0` 或 `M0` 的 ABX / 主终点检验在 `m = 10` BH-FDR 校正后 `q_FDR ≥ 0.05` 且效应点估计 `≤ 0`（或 ABX `≤ 55%`）；
   - 在 `2⁴` 精确 Shapley 分解中点估计与 95% CI 上界均显示边际贡献占比 `< 3.0%`。
2. **红线否决**：任意机制若破坏 `uniquePrefixSha256 === 1` 前缀恒等、或导致边界坚守率较 `C0` 显著下降（单侧 `p < 0.05`），直接淘汰。
3. **诚实报告义务**：所有零效应、负效应、跨模型家族不一致结果及 `Exploratory` 探索曲线必须完整归档至 [EXPERIMENTS-LEDGER.md](EXPERIMENTS-LEDGER.md)，禁止选择性汇报。

---

## 7. 执行阶段划分与「施工 ↔ 研究」交替推进路线

- **Stage II-0（已完成）**：双层正交实验 harness、`uniquePrefixSha256` 校验器、AB/BA 位置互换盲评封装与统计脚本。
- **Stage II-1（试点已完成）**：小规模跨家族盲评试点（`416/416` 洁净调用，见 [RESEARCH-V3.0-STUDY2-PILOT.md](RESEARCH-V3.0-STUDY2-PILOT.md)），产出 `C2a / C2b` 正向线索、`C3-hard` (pilot 旧名) 不利方向信号（未过 FDR）与 `M3` 传导效率基线。
- **工程交替节点 · Phase 3.0-A2（已完成 · PR #48/#49）**：已在 `v3-pharos` 落地 5 个 Core Ports、宿主无关 `LatentEngine`、`latent-events.ndjson` 确定性回放，并合入 Paper I `v1.1` 纯数学/检索修复（P0 时间增益解耦、`charNormCap`、`Hyb50`、`codeDensity v2`、`Q→A` 开关），构建与真实线上引擎 **1:1 同构的实验台**。
- **Stage II-2（正式析因实测，挂载于 3.0-A2 核心引擎）**：严格在试点剔除后的新鲜切分上跑完 Confirmatory（`2⁴ = 16` 联盟 + `M0/M1/M2/M3/M5/M6`），并视资源独立跑 Exploratory（`C2c / C5 / C6 / M4 / M7` 及可选 `G1 / W1a / W1b`）。
- **Stage II-3（架构回填 → Phase 3.0-B/C）**：仅将通过 §6 预登记淘汰线的 Confirmatory 赢家合入 V3.0 默认主干；Exploratory 阳性线索须经独立二次验证后方可入主干。

---

## 8. 参考文献（Selected References）

1. Li, K., Liu, T., Bashkansky, N., Bau, D., Viégas, F., Pfister, H., & Wattenberg, M. (2024). *Measuring and Controlling Instruction (In)Stability in Language Model Dialogs*. [arXiv:2402.10962](https://arxiv.org/abs/2402.10962).（`Split-Softmax` 来源）
2. Chen, R., Arditi, A., Sleight, H., Evans, O., & Lindsey, J. (2025). *Persona Vectors: Monitoring and Controlling Character Traits in Language Models*. Anthropic.（`Activation Steering / Persona Vectors` 来源）
3. Rao, R. P. N., & Ballard, D. H. (1999). *Predictive coding in the visual cortex: a functional interpretation of some extra-classical receptive-field effects*. Nature Neuroscience, 2(1), 79–87.
4. *Res-JEPA: Residual Prediction for Latent World Modeling* (2026). [arXiv:2612.30832](https://arxiv.org/abs/2612.30832).（机器人视觉世界模型动作条件残差建模；本文仅取其「关注变化残差而非重建静态背景」的概念启发，不作为 LLM 惊奇度门控的直接证据）
5. Wu, D., Wang, H., Yu, W., Zhang, Y., Chang, K.-W., & Yu, D. (2025). *LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory*. ICLR 2025.
6. Tu, Q., Fan, S., Tian, Z., Shen, T., Shang, S., Gao, X., & Yan, R. (2024). *CharacterEval: A Chinese Benchmark for Role-Playing Conversational Agent Evaluation*. ACL 2024.
7. Chen, Y., Fan, W., Xing, X., Pang, J., Huang, M., Han, W., Tie, Q., & Xu, X. (2022). *CPED: A Large-Scale Chinese Personalized and Emotional Dialogue Dataset for Conversational AI*. arXiv:2205.14727.
