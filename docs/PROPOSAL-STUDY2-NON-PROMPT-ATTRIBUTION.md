# 研究二（Study II）预登记实验方案：无提示词改写下的条件分布偏移与方差归因

- **英文标题**：*Causal Attribution and Effect-Size Decomposition of Prompt-Invariant Conditioning Mechanisms and Geometric State Constructions on Black-Box LLM Response Distributions*
- **Status**：Pre-registered Protocol v1.2（**Stage II-1 试点已完成**，实测报告见 [RESEARCH-V3.0-STUDY2-PILOT.md](RESEARCH-V3.0-STUDY2-PILOT.md)；本版扩展新方法矩阵与「3.0-A2 ↔ Stage II-2」交替推进路线，零涉及 `lib/` 运行时改动）
- **Date**：`2026-12-24`
- **Public Repository**：`https://github.com/ddt2501/dsh-arupa`
- **Companion Docs**：[INDEX.md](INDEX.md) · [RESEARCH-V3.0-PAPER1-EMPIRICAL-VALIDATION.md](RESEARCH-V3.0-PAPER1-EMPIRICAL-VALIDATION.md) · [EXPERIMENTS-LEDGER.md](EXPERIMENTS-LEDGER.md) · [PLAN-V3.0-PHAROS-ARCHITECTURE.md](PLAN-V3.0-PHAROS-ARCHITECTURE.md)

---

## 摘要

在闭源云端大语言模型（Black-Box LLM）的推理接口约束下，激活引导（Activation Steering / RepE）等白盒内生干预方法无法直接部署。工程实践通常只能依赖**不改写静态系统提示词（Prompt-Invariant）的外生条件化机制**及其上游数学表征构造，来调控模型的长期人格一致性、语境共鸣与回复分布。然而，现有系统普遍缺乏严谨的**效应量量化与边际方差归因**——难以区分某项设计究竟产生了独立显著的分布偏移，抑或仅是其他通道的冗余投影。

本研究方案确立一套**三层对照矩阵（黑盒通用主赛道 × 数学构造消融 × 灰/白盒天花板参照系）+ 反事实 ABX 可辨识度 + 异源跨家族盲评 + Shapley 方差分解**的预登记实验协议，在严格锁定静态前缀字节恒等（`uniquePrefixSha256 = 1`）的前提下，系统测量黑盒非提示词显影通道（`C0–C6`）、上游数学构造（`M0–M7`）以及可选灰/白盒参照干预（`G1 / W1`）对端到端 LLM 回复分布的**显著度（Statistical Significance）、效应量（Effect Size）与边际贡献度（Shapley Marginal Contribution）**。

> **v1.2 核心修订（相对 v1.1）**：
> 1. 吸收 Stage II-1 试点结论：将硬压短篇幅的 `C3` 修订为软上限语境触发的 `C3-soft`（硬中位数版 `C3-hard` 已在试点中被证伪，`-0.656`, `p = 0.013`）。
> 2. 扩展黑盒非提示词前沿方法：新增对比自示范/客观反例锚定 **`C2c`**、潜态引导测试时重排 **`C6`**（Best-of-N / MBR），并为 **`C4`** 补入注意力衰减机制依据、为 **`C5`** 补入思考模型采样参数分层。
> 3. 吸收 *Res-JEPA*（`arXiv:2612.30832`）与预测编码思想：在 Paper I `v1.1` 证伪「直接切空间残差坐标替换」后，将残差重定位为 **`M7` 惊奇度门控**。
> 4. 新增 **§3.3 Layer C 灰/白盒天花板参照系**（`G1` `logit_bias` 与 `W1` `Split-Softmax` / `Activation Steering`），严格隔离于 `@arupa/core` 通用必选依赖之外，仅用于标定黑盒几何机制相对内部干预的理论上限比例。
> 5. 锁定 **「工程基座 ↔ 研究实证」交替推进路线**（先落 Phase 3.0-A2 取得 1:1 生产同构实验台，再运行 Stage II-2 全量实验）。

---

## 1. 研究问题（Research Questions）

- **RQ1（边际显著度）**：在静态关系核前缀字节恒等、零情绪散文注入条件下，各非提示词条件化通道（`C1–C5`）分别能诱发多大幅度的条件输出分布偏移与人类/裁判可辨识度？
- **RQ2（通道交互与冗余性）**：不同非提示词通道之间存在协同增益（Super-additive Synergy）还是信息冗余（Sub-additive Redundancy）？最小充分通道子集是什么？
- **RQ3（上游数学构造传导效率）**：在纯离线检索指标上取得优势的数学构造（如 `IDF²` 一跳 Term-RI、VSA-MAP 绑定、Predict–Update 三层球面流形、Rank-8 对数欧氏黎曼度规与禁忌避让），在经过 LLM 解码器非线性映射后，能否转化为端到端回复分布中统计显著的正向增益？
- **RQ4（渠道无关输出节律的独立效应）**：在不依赖任何即时通讯气泡机制的前提下，仅通过抽象篇幅/留白节拍包络（Channel-Agnostic Cadence Envelope）施加条件化，是否能独立于语义内容提升对话自然度与角色风格贴合度？
- **RQ5（残差惊奇度门控与测试时重排）**：将预测误差残差从「状态坐标直接替换」重定位为**惊奇度门控（`M7`）**，并在低频高价值回合引入 0-GPU 流形/度规驱动的 **Best-of-N 测试时重排（`C6`）**，能否在不增加日常延迟与破坏前缀恒等的前提下进一步显著压低 OOC 与僵硬感？
- **RQ6（黑盒几何相对灰/白盒干预的上限比例）**：在支持采样偏置的端点（`G1` `logit_bias`）或本地开源权重模型（`W1` `Split-Softmax` / `Activation Steering`）上标定参照线后，纯黑盒、零显存的几何非提示词机制（Layer A + Layer B）能达到内部/灰盒干预效果的百分之多少？

---

## 2. 实验硬性控制不变量（Hard Control Invariants）

为避免常见提示词工程对比中的混杂变量（Confounding Variables），所有实验组强制遵守以下四条控制不变量：

1. **前缀字节恒等不变量（Prefix Byte Identity）**：同一角色/会话内的所有对照条件共享逐字节相同的静态系统提示前缀（`CORE.md`），每次推理前断言 `uniquePrefixSha256 === 1`（既隔离 KV Cache 干扰，也排除前缀重写混杂）。
2. **零情绪标签散文不变量（Zero Affective Meta-Prose）**：动态尾部槽位严禁出现「你此刻感到温暖/疲惫」「请表现得更简洁」等导演式形容词指令，仅允许注入客观记录、自示范原句对或结构化低维包络参数。
3. **渠道无关不变量（Channel-Agnostic Presentation）**：所有评估样本以纯文本回合格式统一呈现，不依赖飞书或任何特定社交软件的多气泡发送特性。
4. **解码随机性配对控制（Paired Decoding Control）**：在支持 `seed` 参数的推理端点上使用配对随机种子；在不支持严格确定性的云端端点上，对每组条件执行多次重复采样（`K ≥ 2`）并将采样方差计入混合效应模型随机项。

---

## 3. 三层正交实验因子矩阵（Three-Tier Factorial & Reference Design）

### 3.1 Layer A：黑盒非提示词显影通道（Channel Attribution，通用云 API 100% 可用）

| 因子编号 | 通道名称（专业术语） | 干预形式（严守零情绪散文） | 检验假设 |
| --- | --- | --- | --- |
| **`C0`** | 静态核基线（Static Core Baseline） | 仅保留 `IDENTITY/CORE.md` 字节恒等前缀 | 零动态干预参照组 |
| **`C1`** | 尾部客观记忆碎片注入（Passive Episodic Tail Recall, `order:90`） | 紧贴用户提问前放置 ≤2 条客观历史事实碎片 | 检验 Recency 槽位注意力条件化效应 |
| **`C2a`** | 单句自言切片（Answer-Only Self-Exemplar, `order:92`） | 仅按历史回答 `A_hist` 检索并置入 ≤2 条历史自言 | 现行 V2.3 基线对照 |
| **`C2b`** | 上下文配对自示范（Paired `Q→A` In-Context Exemplar） | 按混合键 `0.65·Q_hist + 0.35·A_hist` 检索并置入 `(Q, A)` 短对 | 检验 Wave 1/2 离线 `+MRR` 与试点正增益（`+0.188`）的跨语料稳健性 |
| **`C2c`** | 对比自示范 / 客观反例锚定（Contrastive ICL / Anti-Exemplars） | 在尾部置入 1 条正向 `(Q, A)` 历史对 + 1 条客观标注的已淘汰/出戏答法反例（零说教形容词） | 检验正负对比边界对压制 OOC 与模板化客服腔的额外锐度 |
| **`C3-soft`** | 软上限与语境触发的渠道无关节拍包络（Soft Channel-Agnostic Cadence Envelope） | 仅在适合短应答语境施加温和篇幅软上限与留白门控（替代试点证伪的硬中位数版 **`C3-hard`**：`-0.656`, `p = 0.013`） | 检验「保完整度 + 去冗长」的独立分布效应与协同增益 |
| **`C4`** | 滚动历史漂移修剪（Sliding-Window History Drift Curation） | 基于 Li et al. (2024) 揭示的 ≥8 轮注意力衰减与自回归漂移机制，在窗口滑动时优先折叠高事务噪声/偏移回合、保留高共鸣锚点轮 | 检验长对话中「做减法」阻断 Self-Drift 的独立贡献度 |
| **`C5`** | 潜态离散度耦合采样调制（Dispersion-Coupled Decoding Modulation） | 将无相流形离散度 `σ_t` 映射为有界解码温度/核采样微调（如 `ΔT ∈ [-0.15, +0.15]`）；**须按端点能力分层**（标记忽略采样参数的思考/推理模型） | 检验纯粹非文本解码参数干预的可辨识度与适用边界 |
| **`C6`** | 潜态引导测试时重排（Latent-Guided Best-of-N / MBR Reranking） | 针对低频高价值回合（主动问候、久别重逢、关系拐点）并行采 `K = 3` 候选，用 0-GPU 1024D 流形 + Rank-8 黎曼度规（`<1 ms`）选择最贴近流形且远离禁忌子空间的一条 | 检验可控低频输出开销换取的高一致性/低 OOC 净增益 |

> **注**：保留 `C3` 原始编号映射自 Stage II-1 试点记录（[RESEARCH-V3.0-STUDY2-PILOT.md](RESEARCH-V3.0-STUDY2-PILOT.md)），Stage II-2 正式实验一律采用修订后的 **`C3-soft`**。

**部分析因设计（Fractional Factorial Design）**：全面覆盖 `C0`、核心单因子消融、关键二阶交互项及最小充分组合（如 `C1 + C2b`、`C1 + C2c + C3-soft`、`C1 + C2b + C6`），避免全析因组合膨胀同时保证主效应与关键交互项可辨识（Resolution IV/V 设计）。

### 3.2 Layer B：上游数学构造端到端传导消融（Mathematical Construction Ablation）

固定 Layer A 最优尾部槽位形态（如 `C1 + C2b` 或 `C1 + C2c`），仅替换上游索引/演化算子以测量数学构造方法对最终 LLM 回复质量的实际传导效率：

| 因子编号 | 上游数学构造 | 对照意图 |
| --- | --- | --- |
| **`M0`** | 均匀随机/近邻时间基线（Random / Recency-Only） | 排除「只要往尾部塞点东西就有效」的安慰剂效应（Placebo Control） |
| **`M1`** | 纯字面稀疏检索（BM25 Lexical Baseline） | 经典信息检索强基线 |
| **`M2`** | 稠密确定性哈希投影（`hashTextToUnitVector`, 1024D） | 检验无共现几何基线 |
| **`M3`** | `IDF²` 加权一跳随机索引（1-hop Term-RI Semantic Bridge） | 检验纯内存共现桥及融合排序（`Hyb50 / RRF55`）对端到端回答关联度的净增益 |
| **`M4`** | VSA-MAP 结构化角色-填充绑定（`role ⊗ filler + permute`） | 检验极性/施受事绑定是否降低角色与归属混淆 |
| **`M5`** | Predict–Update 三层球面流形（`decohereField` + `warmup30` + `charNormCap`） | 检验时间语义解耦与拆泡不变性修正后在长沉默重逢场景下的平滑度增益 |
| **`M6`** | Rank-8 对数欧氏黎曼度规 + 负曲率禁忌避让（Log-Euclidean SPD + Taboo） | 检验非事务过滤与禁忌抑制是否显著降低 OOC / 僵硬台词率 |
| **`M7`** | 预测编码惊奇度门控（Predictive-Coding Surprise Gate） | **受 *Res-JEPA* 与 Rao & Ballard 启发但避开 Paper I `v1.1` 负结果**：不直接用切空间残差替换状态坐标，而是以预测误差模长 `e_t = 1 - cos(x_t, u_{t\|t-1})` 动态门控状态更新步长与尾部联想唤醒灵敏度（日常寒暄低扰动、语境拐点高响应） |

### 3.3 Layer C：灰盒与白盒天花板参照系（Optional Reference Tracks — 不进入 `@arupa/core` 通用必选依赖）

> **定位声明**：Layer C 的作用是科学标尺，**绝不绑架跨生态通用基座**。所有跨厂商必选路径严格限定于 Layer A + Layer B。

| 因子编号 | 参照干预 | 适用边界与技术现实 | 对照科学问题 |
| --- | --- | --- | --- |
| **`G1`** | 灰盒 `logit_bias` 禁忌词负偏置（`-3 ~ -8`） | **跨厂商支持严重割裂**：Anthropic Claude API 与 Google Gemini / Vertex AI **均不支持 `logit_bias`**；DeepSeek 官方 API 已弃用 `frequency_penalty` / `presence_penalty`，且思考模式明确忽略采样参数；仅 OpenAI Chat Completions 与本地推理引擎（vLLM / llama.cpp / Ollama）完整支持。另受限于模型专属 `token_id` 词表绑定与中文 byte-level BPE 子词碎片化风险。仅在支持的端点上作为可选对照。 | 「词表级硬压制（零 KV Cache 破坏、零额外延迟）」vs「尾部 `C2b / C2c` 语境软牵引」，谁压制 AI 腔更有效且更不伤自然度？ |
| **`W1`** | 白盒内部干预天花板：`Split-Softmax` 注意力加权 + `Activation Steering`（Persona Vectors） | 仅适用于本地开源权重模型（如 7B–14B 开源中文模型），闭源云 API 不可触及。作为独立可选参照实验轨运行。 | 回答 RQ6：纯黑盒、零显存的几何非提示词系统（无相 3.0）到底能追上白盒内部干预的百分之多少？ |

---

## 4. 多维响应变量与因果归因统计框架

### 4.1 三层测量指标（客观优先、主观交叉去偏）

1. **第一层 · 零裁判客观分布偏移指标（Model-Free Distributional Shift）**：
   - 回复长度分布差异（Wasserstein-1 距离 / 字符数分位差）；
   - 词汇与功能词分布散度（Jensen–Shannon Divergence, `D_JS`）；
   - 句向量/n-gram 风格中心余弦位移（`Δcos`）与重复率（Self-BLEU / Distinct-2）；
   - 系统提示前缀缓存恒等校验（`uniquePrefixSha256 = 1`）。
2. **第二层 · 反事实 ABX 可辨识度（Counterfactual ABX Discriminability）**：
   - 在完全相同的用户提问 `Q` 下，仅反转单一非提示词条件生成 `(A, B)` 并将二者随机乱序呈现给盲评裁判，判断「哪一条来自目标条件 `X`」；
   - 采用**精确双侧二项检验（Exact Binomial Test）**及 **Wilson 95% 置信区间**，原假设 `H0: p = 0.50`。
3. **第三层 · 异源跨家族偏好盲评（Cross-Family Blind Preference）**：
   - 严格实行 **2×2 生成–裁判异源交叉矩阵**（生成模型与裁判模型不得属于同一模型家族，避免自偏好偏差 Self-Preference Bias）；
   - 所有成对比较强制执行 **AB / BA 位置互换双判（Position-Swap Debiasing）**，仅将两次裁定一致的样本计入净胜负，不一致样本记为平局（Tie）；
   - 汇总 **Bradley–Terry / Elo 潜变量实力分**，并用 **Cohen's κ** 报告跨家族裁判一致性与 **OOC（失忆/破人设）/ 背设定僵硬感 / 自然度 / 边界坚守** 四维评分。

### 4.2 效应量与贡献度分解（Effect-Size & Shapley Decomposition）

1. **单因子与交互项显著度**：对连续响应指标建立线性混合效应模型（以对话/角色为随机截距），报告 **ANOVA 偏 η²（`η_p²`）**、参数效应量 **Cohen's `d`**（非正态指标同步报告 **Cliff's `δ`**）及 **Benjamini–Hochberg FDR 校正后 `q` 值**（显著性阈值 `α = 0.05`）。
2. **Shapley 值边际方差贡献分解**：将「可辨识度 / 偏好胜率 / 目标分布偏移 `R²`」视为联盟值函数 `v(S)`，计算核心黑盒通道集合 `i ∈ {C1, C2a, C2b, C2c, C3-soft, C4, C5, C6}` 在联盟子集排列上的平均边际贡献：
   `φ_i = Σ_{S ⊆ N\{i}} [ |S|! · (|N| - |S| - 1)! / |N|! ] · [ v(S ∪ {i}) - v(S) ]`
   确保 `Σ φ_i = v(N) - v(∅)`，彻底避免「先放进去的模块虚高、后放进去的模块归零」的顺序偏差。若因子总数造成联盟数过大（`2⁸ = 256`），采用**语义分组 Shapley（`C2 = {C2a, C2b, C2c}` 与独立单因子）**或置换采样 Monte Carlo Shapley（报告 bootstrap 95% CI），并在正文显式注明估算方差。

---

## 5. 数据集选择与统计功效分析（Power Analysis）

全部实验语料均采用已校验落盘的公开开源基准（零隐私风险、可完全复现）：

| 基准集合 | 选用目的 | 计划抽样规模 | 对应研究问题 |
| --- | --- | --- | --- |
| **`CharacterEval`**（中文剧本多角色） | 检验中文角色风格维持、`Q→A` 示范（`C2b`）与漂移修剪（`C4`） | `20` 角色 × `15` 场景 = `300` 探针组 | RQ1 / RQ2 / RQ4 |
| **`CPED`**（中文个性化情感对话） | 验证高情感张力跨角色泛化与节拍包络（`C3`） | `200` 探针组（按大五人格/情绪分层） | RQ1 / RQ4 |
| **`LoCoMo` & `LongMemEval oracle`** | 检验上游数学构造（`M0–M6`）在多跳、时序、知识更新与对抗拒答上的传导效率 | `200` 题分层抽样（覆盖 IE / MR / KU / TR / ABS） | RQ3 |

**最小可检出效应量（MDE）功效估算**（双侧 `α = 0.05`、检验功效 `1 - β = 0.80`）：
- 在 ABX 精确二项检验下：`n = 120` 配对可检出 `p ≥ 0.63`（相对随机 `0.50` 偏移 `+13pp`）；`n = 200` 配对可检出 `p ≥ 0.60`（偏移 `+10pp`）。
- 在配对连续指标检验下：`n = 200` 组可检出中小效应量 **Cohen's `d ≈ 0.20`**。

---

## 6. 预登记淘汰与证伪红线（Pre-Registered Falsification Criteria）

实验启动前锁定以下不可事后修改的裁定规则：

1. **淘汰线（归入负结果墓碑）**：任意非提示词通道或数学构造若满足以下任一条件，一律判定为「工程性价比不足，不进入默认主干」：
   - 对照 `M0`（随机安慰剂）或 `C0`（静态核基线）的 ABX 可辨识度 `≤ 55%`（`q_FDR ≥ 0.05`）；
   - 在目标任务综合指标上的 Shapley 边际贡献占比 `< 3.0%`（且无显著交互增益）。
2. **红线否决**：任意机制若破坏 `uniquePrefixSha256 === 1` 前缀恒等、或导致边界坚守率较 `C0` 显著下降（单侧 `p < 0.05`），直接淘汰。
3. **诚实报告义务**：凡出现负效应、零效应或跨模型家族不一致结果，必须原样入档 [EXPERIMENTS-LEDGER.md](EXPERIMENTS-LEDGER.md)，禁止选择性汇报。

---

## 7. 执行阶段划分与「施工 ↔ 研究」交替推进路线

采用**半成品架构反哺实验**的交替咬合节奏，避免在脱离主仓的玩具脚本里闭门造车：

- **Stage II-0（已完成）**：构建双层正交实验 harness、自动 `uniquePrefixSha256` 校验器、AB/BA 位置互换盲评封装与统计脚本。
- **Stage II-1（试点已完成）**：小规模跨家族盲评试点（`416/416` 洁净调用，见 [RESEARCH-V3.0-STUDY2-PILOT.md](RESEARCH-V3.0-STUDY2-PILOT.md)），已实证 `C2b` 增益、`C3-hard` 证伪及 `M3` 传导效率。
- **工程交替节点 · Phase 3.0-A2（待启动）**：在原仓落地 5 个 Core Ports（`LlmPort` / `StoragePort` / `ClockPort` / `ToolRegistryPort` / `TurnGatePort`）与 `latent-events.ndjson` 确定性回放，同步合入 Paper I `v1.1` 已证实的纯数学/检索修复（P0 时间增益解耦、`charNormCap` 拆泡不变性、`Hyb50` 融合检索、`codeDensity v2`）。完成后即获得与真实线上引擎 **1:1 同构的实验台**。
- **Stage II-2（正式析因实测，挂载于 3.0-A2 核心引擎）**：按第 5 节样本量直接驱动 3.0-A2 引擎跑完扩展矩阵（Layer A `C0–C6` + Layer B `M0–M7` + 可选 Layer C `G1 / W1` 参照轨），输出完整 Study II 实证报告与负结果墓碑。
- **Stage II-3（架构回填 → Phase 3.0-B/C）**：仅将通过第 6 节预登记淘汰线的新通道与数学构造（如 `C2c`、`C4`、`C6`、`M7`）纳入 V3.0 默认主干；未达标者原样归档 [EXPERIMENTS-LEDGER.md](EXPERIMENTS-LEDGER.md)。

---

## 8. 参考文献（Selected References）

1. Li, K., Liu, T., Bashkansky, N., Bau, D., Viégas, F., Pfister, H., & Wattenberg, M. (2024). *Measuring and Controlling Instruction (Especially Persona) Drift in Language Models*. Harvard University / arXiv:2402.10962.
2. Chen, R., Arditi, A., Sleight, H., Evans, O., & Lindsey, J. (2025). *Persona Vectors: Monitoring and Controlling Character Traits in Language Models*. Anthropic.
3. Rao, R. P. N., & Ballard, D. H. (1999). *Predictive coding in the visual cortex: a functional interpretation of some extra-classical receptive-field effects*. Nature Neuroscience, 2(1), 79–87.
4. *Res-JEPA: Residual Latent State Modeling for World Models* (2026). NTU & SUSTech, arXiv:2612.30832.
5. Wu, D., Wang, H., Yu, W., Zhang, Y., Chang, K.-W., & Yu, D. (2025). *LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory*. ICLR 2025.
6. Tu, Q., Fan, S., Tian, Z., Shen, T., Shang, S., Gao, X., & Yan, R. (2024). *CharacterEval: A Chinese Benchmark for Role-Playing Conversational Agent Evaluation*. ACL 2024.
7. Chen, Y., Fan, W., Xing, X., Pang, J., Huang, M., Han, W., Tie, Q., & Xu, X. (2022). *CPED: A Large-Scale Chinese Personalized and Emotional Dialogue Dataset for Conversational AI*. arXiv:2205.14727.
