# 无相 · Arupa 4.0（视界 / Event Horizon）实证验证论文二：纯 CPU 端侧三头物理隔离、无手写标签性格涌现与混合 C2 潜态定型

**英文标题**：*Empirical Validation of Arupa 4.0 (Event Horizon): Three-Head Physical Isolation, Label-Free Personality Emergence, and Hybrid C2 Disposition under Pure-CPU End-Device Constraints*

- **版本与状态**：Archive Final `v1.1`（独立复核校准终稿；含完整正结果确证与负结果证伪追踪）
- **定稿日期**：`2026-12-31`
- **公开仓库**：`https://github.com/ddt2501/dsh-arupa`（全端自动化回归基线：`717 / 717` 通过）
- **开源与学术许可**：软件代码采用 **MIT License**；本专论全文与图表采用 **[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)**（允许自由共享、转载与演绎，须保留规范学术署名并注明是否修改）
- **前序姐妹篇**：[《无相 · Arupa 3.0（Pharos / 星炬）实证验证论文一》](RESEARCH-V3.0-PAPER1-EMPIRICAL-VALIDATION.md) · [《V3.0 实证基石专论（Study II 5,800 次跨家族盲评）》](RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md)
- **实验协议标识**：`study3-stage3b-v1.1-zca32-cped40`（零事后调参；六池 `dialog_id` 严格零交集；原始 100 题生成与 400 条逐词盲评判词全量归档核验）

## 中文摘要

长期交互式语言智能体（Long-Term Conversational Agents）在端侧无显存（0 VRAM）与静态前缀字节恒等（保护 Prefix KV-Cache）约束下，同时面临**客观事实记忆保真**与**交互性格自主演化**的深层结构冲突。前作《论文一》在 479 题 `LongMemEval` 与 7,472 轮纵向序列上确立了词面-共现双路融合与流形时间步长基线，Study II 通过 5,800 次跨家族盲评证实了动态历史原话切片（`C2b`）的精确 Shapley 正收益（$q_{\text{FDR}} = 0.00815$）。然而，单头潜态表示与人工人设提示词仍遗留三大物理死结：(1) 去话题语用投影（`SPLINCE`）在剥离主题词的同时擦除了个体文风特征，且对话情绪潜态场混入事实重排会污染客观实体召回；(2) 未中心化预训练句向量的各向异性均值锥（无关句余弦高达 `0.72–0.78`）既掩盖了 RLHF 谄媚漂移，又击穿了语义兜底准入阈值；(3) 手写性格形容词面临「人工指令 $\times$ 同源判词」循环论证并诱发舞台腔，而纯样本切片在零尾部锚点时无法抵御基座模型的 RLHF 客服引力。

本文提出并实证验证 **Arupa 4.0（Event Horizon / 视界）** 架构。首先，在端侧表示层构建 **`Arupa-JEPA v2.1`** 统一 Selective-INT8 三头物理隔离编码器（`144.05 MB`）与直通式多轮预测器（`3.33 MB`，合计 `147.38 MB`），在 4 线程纯 CPU 上实现单轮**双组件分项 `p50` 之和 `4.16 ms`、联合 `p95` 保守上界 `5.87 ms`（`< 5.9 ms`）**（全头量化余弦漂移 `< 0.01`）：**`384D z_sem`** 经零损均值中心化与 `Float16` 入库预编码专司 `recall_memory` 客观事实检索，彻底切断潜态场干扰；**`64D z_style`** 经独立背景 ZCA 白化与圆锥-半空间正交剥离算子，在三池 `dialog_id` 零泄漏复验（Lock 2）中将 70% 讨好污染流下的留出谄媚轴投影在 FP32 与 INT8 端分别压至 **`0.0089` 与 `0.0192`**（摩擦风格保真维持 `0.9474 / 0.8982`，Top-2 谄媚占比 `0.00%`）；**`32D z_pred`** 在 `NaturalConv` 零词面重叠检索上取得 **`MRR = 0.1193`、`Hit@1 = 0.0733`**，全面超越单头 `E5.2` 基线。

其次，在预注册确证实验 **Study III Stage 3b**（`n = 100` 独立测题，`deepseek-chat` 生成 $\times$ 跨家族 Google Gemini 裁判模型［低思考预算档］`400` 次 AB/BA 位置对称盲评）中，我们在 **100% 零人工性格标签、仅向裁判展示每轨 3 句物理剔除异场 `medoid` 原话**的严苛同人行为归因口径下，严格坐实了主终点 **`S3-1` 自主性格涌现**：全量非平局归因正确率达 **`70.13%`**（`54W / 23L / 23T`，Wilson 90% 下界 `0.6099`，$q_{\text{FDR}} = 0.000539$；跨版本零接触 `n = 89` 敏感性复核为 **`71.01%`**），且呈现严格单调的门控剂量-反应阶梯：**`both_fired`（`91.67%`）$>$ `one_fired`（`75.00%`）$>$ `both_silent`（`51.52%`）**。与此同时，次终点 **`S3-2`**（`AutoGated` vs 常驻自动摘要 `AutoAdj`）取得极具架构指导价值的**负结果证伪**（`26W / 60L / 14T = 30.23%`，$q_{\text{FDR}} = 0.000476$ 利于 `AutoAdj`，题级聚类僵硬率差 `+31.5 pp`）：分层与逐题定性解剖证明，门控未触发时置空尾 `""` 会触发严重的 **RLHF 心理咨询/客服腔反弹**（`Gate-Silent` 僵硬率 `71.30% vs 29.63%`），且强制「当……时，先……，再……」两步扩写脚本在低张力日常闲聊上反不如休眠自动归纳的**口语寄存器基底（Voice Register）**自然。基于这一「正结果确证 + 负结果证伪」双闭环，本文正式推导出 Arupa 4.0 生产定型契约：**常驻休眠口语寄存器基底（永不空尾）+ 严苛高张力阈值（$\tau_{\text{high}} \in [0.38, 0.45]$）单句姿态微调**，并在全端 `717 / 717` 自动化回归测试下完成开源交付。

## Abstract

Long-term conversational agents operating under pure-CPU end-device constraints (0 VRAM) and byte-identical static system prefixes (preserving Prefix KV-Cache) face a fundamental representational conflict between **objective factual recall** and **emergent dispositional evolution**. While *Paper I* established lexical–co-occurrence hybrid retrieval across all 479 *LongMemEval* tasks and *Study II* confirmed the positive Shapley attribution of dynamic episodic slices (`C2b`, $q_{\text{FDR}} = 0.00815$) over 5,800 cross-family blind judgments, single-head latent architectures and hand-crafted persona prompts remain bottlenecked by three structural deadlocks: (1) de-topicalized pragmatic projections (`SPLINCE`) erase speaker-specific stylistic signatures while latent affective fields (`st.field`) and temporal biases (`tGain`) contaminate entity-level factual ranking in `recall_memory`; (2) the anisotropic mean cone of uncentered sentence embeddings (pairwise cosine `0.72–0.78` among unrelated utterances) masks RLHF sycophancy drift and collapses fallback similarity gates; and (3) hand-written trait adjectives suffer from circular evaluation ("authored instruction $\times$ homologous rubric") and theatrical stiffness, whereas raw utterance slices without a tail anchor succumb to the base LLM's RLHF customer-service gravity.

We present and empirically validate **Arupa 4.0 (Event Horizon)**. At the representation layer, **`Arupa-JEPA v2.1`** introduces a unified Selective-INT8 three-head physically isolated encoder (`144.05 MB`) paired with a pass-through multi-turn predictor (`3.33 MB`; `147.38 MB` total), achieving a 4-thread pure-CPU per-turn **component-sum `p50` of `4.16 ms` and conservative joint `p95` upper bound of `5.87 ms` (`< 5.9 ms`)** with `< 0.01` quantization cosine drift across all heads: (i) **`384D z_sem`** employs lossless mean-centering and write-time `Float16` persistence (`768 B/fact`) exclusively for `recall_memory`, severing all affective latent coupling; (ii) **`64D z_style`** combines independent background ZCA whitening with `Cone ∩ Half-Space` orthogonal sycophancy stripping, reducing held-out sycophancy projection under a 70% sycophantic stream to **`0.0089` (FP32) and `0.0192` (INT8)** while preserving **`0.9474 / 0.8982`** friction fidelity and **`0.00%`** Top-2 sycophancy share in zero-leakage `dialog_id` Lock 2 verification; and (iii) **`32D z_pred`** achieves **`MRR = 0.1193` and `Hit@1 = 0.0733`** on zero-lexical-overlap *NaturalConv* prediction, outperforming single-head `E5.2` across all multi-turn benchmarks.

In our pre-registered confirmatory experiment **Study III Stage 3b** (`n = 100` unseen probes, `deepseek-chat` generation $\times$ cross-family Google Gemini judge model [low thinking-budget tier] `400` AB/BA position-balanced blind judgments), under **100% zero human trait labels** using Same-Person Behavioral Attribution anchored solely on 3 physically purged heterotopic `medoid` utterances per track, we confirm primary endpoint **`S3-1`** (label-free personality emergence) at **`70.13%`** non-tie accuracy (`54W / 23L / 23T`, Wilson 90% lower bound `0.6099`, $q_{\text{FDR}} = 0.000539$; **`71.01%`** on the `n = 89` cross-version untouched subset), exhibiting a monotonic causal dose-response gradient: **`both_fired` (`91.67%`) $>$ `one_fired` (`75.00%`) $>$ `both_silent` (`51.52%`)**. Equally crucially, secondary endpoint **`S3-2`** (`AutoGated` vs. always-on sleep-distilled `AutoAdj`) yields a decisive **falsification** (`26W / 60L / 14T = 30.23%`, $q_{\text{FDR}} = 0.000476$ favoring `AutoAdj`, `+31.5 pp` probe-clustered stiffness): stratified and qualitative analyses prove that leaving the dynamic tail empty (`""`) on `Gate-Silent` turns triggers severe **RLHF counseling/customer-service rebound** (`71.30% vs. 29.63%` stiffness), while rigid two-step `"When..., first..., then..."` expansion scripts underperform sleep-distilled **colloquial voice registers** on low-tension everyday turns. Synthesizing confirmation with falsification, we formalize the Arupa 4.0 **Hybrid C2 Disposition Contract**—combining an always-on sleep-distilled colloquial voice register (`<= 32` chars, never empty) with a strictly tightened high-tension single-clause stance delta ($\tau_{\text{high}} \in [0.38, 0.45]$)—verified across `717 / 717` automated regression tests and openly released (software code under MIT; research monograph under CC BY 4.0).

## 1. 引言与问题定义（承接 Paper I 与 Study II）

### 1.1 前序实证基线与遗留的三大物理死结

在面向个人计算终端的长期对话记忆与陪伴系统中，无相（Arupa）系列始终遵循两条不可妥协的系统约束：**纯 CPU 零显存端侧运行（0 VRAM）**与**静态系统提示词前缀 `CORE.md` 100% 字节恒等**（确保多轮推理期间 LLM Prefix KV-Cache 零失效）。在这一约束框架下，前作《实证验证论文一》（`Archive Draft v1.1`）完成了两项基础工作：一是在两条纵向脱敏序列（合计 `7,472` 轮）与公开情感对话集上确立了字符归一化簇预算封顶动力学（`charNormCap`，消息 5 拆 1 位移比收敛至 `1.003× / 0.978×`）与去裸词代码密度软门控（`109,800` 轮审计中文零误报、英文误报 `0.03%`）；二是在全量 `479` 题 `LongMemEval` 双种子干扰池（`N = 600`）上证实，词面 `BM25` 与共现随机索引 `Term-RI` 的零调参融合（`Hyb50`）取得了显著优于任意单路的召回表现（`MRR = 0.6673 / 0.6708`，`Hit@1 = 53.65% / 55.11%`，McNemar $p \le 0.00191$）。随后，Study II 在 `5,800` 次跨家族双盲评测中通过精确 $2^3$ Shapley 归因证实：将内部潜态数值直接转写为自然语言状态描述注入提示词会产生负向干扰，唯独保留静态核与动态检索出的过往 `Q→A` 原话示范切片（即 `K_110: C1 + C2b`）能显著提升角色保真并压低出戏率（`94W / 53L / 53T = 63.95%`，$q_{\text{FDR}} = 0.00815$，`OOC` 从 `17.25%` 降至 `6.50%`）。

然而，《论文一》§5.1 同时揭示了一个无法靠词面或共现统计跨越的硬边界：在 `NaturalConv` 150 道**严格零共享词元**的开放闲聊句对上，全部无神经网络方法的 `Hit@10` 均为 **`0.0%`**。为此引入端侧轻量级联合嵌入预测架构（`Arupa-JEPA E5.2`，`48D` 单头去话题编码器）并推进至长期自主养成实验后，我们在代码审计与先导实验中发现了横亘在记忆保真与人格演化之间的**三大物理死结**：

1. **单头表示的「去话题 vs 保文风」互斥与事实检索污染**：为实现跨话题语用泛化，`E5.2` 使用受闭式线性概念擦除（`LEACE`；Belrose et al., 2023）启发的跨层去话题斜投影（`SPLINCE`）剥离预训练表示中的主题与实体主成分；但同一投影在抹除话题名词时，一并抹平了说话者的词汇偏好与句法锋芒（未见角色线性探针跌至 `0.4160`）。更严重的是，在 v3.x 双塔混合检索链路（`recallMemoriesDualTower`）中，去话题语用余弦（混合权重 $\alpha = 0.35$）与实时对话情绪潜态场 `st.field`（零词面重叠时混入权重达 $w_{\text{field}} + 0.3$）及时间视界偏置 `tGain`（最高 $\pm 0.125$ 分差）直接参与了 `recall_memory` 客观事实排序，造成「当前对话心境与语气相似性反客为主、干扰精确实体事实召回」的架构级串扰。
2. **各向异性均值锥（Anisotropic Mean Cone）对谄媚漂移的掩盖与阈值击穿**：多语言预训练 Transformer（如 `multilingual-e5-base`）未经中心化的句向量高度聚集在狭窄锥体内，任意两条毫无关联的中文日常句子余弦相似度天然高达 **`0.72–0.78`**。在此几何空间内，一方面 `recall_memory` 的语义兜底门槛（如 `minCos = 0.25`）被 100% 击穿，无关冷门事实白拿高额底分；另一方面，在线慢向量（`c_persona`）受基座 LLM 固有 RLHF 迎合倾向影响发生「谄媚漂移（Sycophancy Drift）」时，均值锥主导的内积会掩盖讨好轴方向投影（未白化阈值飙至 `0.7405`，留出讨好轴残余投影高达 `0.556`），令常规余弦护栏失效。
3. **「手写人设循环论证」与「基座 RLHF 客服引力」的两难困境**：在 Study III 先导试验（Stage 2 Pilot，`n = 50`，`400` 生成 $\times$ `400` 跨家族盲评）中，仅注入 2 条 `C2b` 历史切片而不挂载任何尾部性格签名的纯几何臂（`Arm 1`），其跨轨 2AFC 区分度仅为 **`41.30%`**（`19/46`，$p = 0.3020$，`OOC = 13.0%`），证明两条短切片不足以对抗黑盒 LLM 强大的出厂 RLHF 均值客服腔；而人工编写 38 字情境规则（`Arm 2`）虽取得 `49/49 = 100.0%` 区分度并将舞台腔较人工形容词臂（`Arm 3`）压低 `-12.0 pp`（`9.0% vs 21.0%`），却在方法论上落入了**「人工手写规则 $\times$ 人工同源形容词判词」的指令遵循循环验证**，且常驻规则在无关日常闲聊题上诱发了强行升华与说教。

### 1.2 核心研究问题（RQ1–RQ4）

围绕上述三大死结，本文提出 **Arupa 4.0（Event Horizon / 视界）** 架构，并通过离线零泄漏基准与预注册确证实验 **Study III Stage 3b** 回答四个核心研究问题：

- **RQ1（纯 CPU 三头物理隔离可行性）**：能否在 `< 150 MB` 磁盘体积、0 VRAM 与单轮纯 CPU `p95 < 10 ms` 预算内，在共享骨干上解耦出正交职责的**语义事实头（`z_sem`）、文风演化头（`z_style`）与多轮语用预测头（`z_pred`）**，从物理链路上根除性格潜空间对 `recall_memory` 客观事实库的一切干预？
- **RQ2（白化空间在线反谄媚稳定性）**：在严格无会话重叠（`dialog_id` 隔离）的独立背景 ZCA 白化空间中，能否在不误伤正常「礼貌而坚定反驳（Polite Firm Disagreement）」且不破坏角色锐利摩擦特质的前提下，将高浓度（70%）RLHF 谄媚污染流下的慢向量讨好残余压制到接近正交（$\le 0.12$）？
- **RQ3（无手写标签自主性格涌现确证，`S3-1`）**：彻底废除一切人工性格形容词与手写规则，仅凭 80 轮纯净日常交互轨迹，经 `JEPA-v2.1` 潜态分簇与休眠期自动蒸馏，并在裁判仅见「每轨 3 句物理剔除异场历史原话」的去循环盲评口径下，能否在 `n = 100` 未见测题上实现显著的跨场景同人行为归因（$q_{\text{FDR}} < 0.05$）？
- **RQ4（按需门控空尾 vs 常驻口语基底的真实因果机制，`S3-2`）**：在线语用门控未触发时将动态尾部置空（`""`），配合成熟的「当……时，先……，再……」两步情境规则，究竟能消除舞台腔，还是会诱发 RLHF 客服腔反弹与扩写僵硬？如何依据实证证伪结果定型最优生产架构？

## 2. Arupa-JEPA v2.1 三头物理硬隔离与反谄媚机制

### 2.1 统一 Selective-INT8 模型体量与端侧纯 CPU 延迟基准

为避免部署三套独立编码器导致内存与推理耗时翻三倍，`Arupa-JEPA v2.1` 采用「单次 12 层多语言骨干前向提取多层出口（第 3、6、9、12 层归一化池化张量）+ 顶部三路物理隔离投影头 + 独立轻量预测器」的端侧拓扑：

1. **三头统一编码器（`arupa_jepa_v4_multihead_int8.onnx`）**：原始 FP32 图体积为 `451.99 MB`。为兼顾端侧推理速度与多头几何保真，导出管线引入**零漂移自动分层回退量化锁**：从深层向浅层自动探测 `fp32_from_layer` $\in \{10, 9, 8\}$，要求在 200 条真实 `NaturalConv` 零重叠语料上**全部三个输出头的 FP32-vs-INT8 平均余弦漂移同时严格 `< 0.01`**，同时显式豁免顶部三头投影层与 `SPLINCE` 矩阵。自动回退锁最终选定 `fp32_from_layer = 9`（第 0–8 层执行按通道对称 `QInt8` 动态量化，第 9–11 层与顶部各头保持 FP32），定型体积为 **`144.05 MB`**。
2. **直通式多轮预测器（`arupa_jepa_v4_predictor.onnx`）**：早期 `v2.0` 原型在编码器与预测器中重复执行了 `4 × 384 × 384` 的 `SPLINCE` 线性擦除（每轮冗余约 118 万次乘加），且测速脚本在同一循环内交替运行 `452 MB` PyTorch 模型与 ONNX Runtime（ORT），引发严重的 CPU L3 缓存驱逐伪影（假性拉高 `p95` 至 `13.34 ms`）。`v2.1` 令编码器直接输出擦除后的单位化四出口张量 `cleaned_exits`，预测器直接消费历史与当前 `cleaned_exits` 及 13 维标点/句长内禀韵律特征（`d_13`），预测器体积由 `5.60 MB` 缩减至 **`3.33 MB`**，双组件合计 **`147.38 MB`**（较 v3.2 单头版 `147.19 MB` 仅增 `0.19 MB`）。

在完全释放 PyTorch 进程内存、预热 16 轮后的 **清缓存 4 线程纯 CPU（`CPUExecutionProvider`, `intra_op_num_threads = 4`, `0 VRAM`）** 200 句真实语料基准测试中，实测性能如表 2.1 所示：单轮**双组件分项 `p50` 之和为 `4.16 ms`、联合 `p95` 保守上界为 `5.87 ms`（`< 5.9 ms`）**，不足云端或本地大模型首字生成延迟（TTFT）的 `1%`。

| 端侧组件 / 评测维度 | 存储体积 | 4T CPU `p50` | 4T CPU `p95` | FP32-vs-ORT 平均漂移 (`p95` 漂移) |
| :--- | ---: | ---: | ---: | ---: |
| 编码器 `multihead_int8.onnx` | `144.05 MB` | `3.91 ms` | `5.54 ms` | `z_prag`: `0.009891` (`0.022672`) |
| 编码器 `z_style` / `z_sem` 漂移 | (同上共享) | (同上单次前向) | (同上单次前向) | `z_style`: `0.003492` (`0.008695`)；`z_sem`: `0.000574` (`0.000866`) |
| 预测器 `predictor.onnx` (FP32) | `3.33 MB` | `0.25 ms` | `0.33 ms` | `0.00000000` (`< 10^{-8}`) |
| **单轮全链路（分项 `p50` 之和 / 联合 `p95` 保守上界，0 VRAM）** | **`147.38 MB`** | **`4.16 ms`** | **`5.87 ms` (`< 5.9 ms`)** | **三头均值全 `< 0.01`（全门禁通过）** |

### 2.2 三头物理分治设计

Arupa 4.0 在运行时代码层对三个输出头实施严格的**读写职责物理隔离**，禁止跨头混用分数：

#### （1）`384D z_sem`：纯粹客观事实检索头（专司 `recall_memory`）

`recall_memory` 工具彻底剥离 `z_prag`、`z_style`、慢向量 `c_persona`、对话情绪场 `st.field` 与时间偏置 `tGain` 的一切干预，仅允许走 **全文 `BM25`/词面匹配 + 均值中心化 `384D z_sem`**。直接取第 12 层原始归一化出口 $\mathbf{z}_{\text{sem}}^{\text{raw}}(x) \in \mathbb{R}^{384}$（有效方差维 `158.9/384`，单句 `Q→A` 检索在 `CharacterEval`、`ESConv`、`CPED` 上 `Hit@10` 分别达 `0.5140`、`0.4780`、`0.3700`，较 `64D` PCA 压缩参考基线 `0.3600` 保留了完整长尾实体分辨率），并利用训练集预统计冻结均值 $\boldsymbol{\mu}_{\text{sem}} \in \mathbb{R}^{384}$ 执行**零损中心化重归一化**：

$$\tilde{\mathbf{z}}_{\text{sem}}(x) = \frac{\mathbf{z}_{\text{sem}}^{\text{raw}}(x) - \boldsymbol{\mu}_{\text{sem}}}{\left\|\mathbf{z}_{\text{sem}}^{\text{raw}}(x) - \boldsymbol{\mu}_{\text{sem}}\right\|_2}$$

该变换不裁减任何特征维度，却一举消除了预训练表示的各向异性均值锥，将无关句随机余弦从 `0.72–0.78` 精确归零至 **`0.00 ± 0.08`**。工程接线上同步实施四项硬护栏：
1. **非对称前缀对齐**：查询侧固定拼接 `"query: "`，事实入库侧固定拼接 `"passage: "`；
2. **写入期 `Float16` 预编码缓存**：在 `remember_fact` 写入或更新 SQLite 事实时一次性计算 $\tilde{\mathbf{z}}_{\text{sem}}$ 并序列化为 `768 Bytes/条` 的 `Float16 BLOB`，消除查询期对候选池（`widePool = 64`）循环调用 ONNX 带来的数百毫秒阻塞，使在线查询仅需 **1 次** `3.91 ms` 编码加微秒级内存点积；
3. **零词面重叠严苛兜底门槛**：当字面重叠 `lex == 0`（极端模糊指代查事实）时，仅放行中心化余弦 `cos_ctr >= 0.35` 的高置信同义事实，若全库未达标则诚实返回空集防幻觉；无 ONNX 环境自动降级至纯词面加留存率 `R >= 0.5` 并显式置位 `semantic_degraded: true`；
4. **单向只读唤醒隔离**：保留命中事实返回后的 `onRecallHits` 上下文签名（`128B ctxSig`）单向只读通知机制（模拟回忆旧事触发情绪余韵），但严禁潜态场反向介入 SQLite 排序打分。

#### （2）`64D z_style`：反谄媚与文风演化头（绕过 `SPLINCE` + ZCA 白化 + 正交剥离）

为保留说话者的句式锋芒与语调特征，`StyleHead` 完全绕过 `SPLINCE` 擦除矩阵，直接在未擦除的四层出口加权共识特征（减除预统计出口均值 $\boldsymbol{\mu}_{\text{ex}}$，并以跳过前 8 个最高话题方差特征向量后的第 `9..72` 白化主方向作为可微正交基底）与标准化后的 13 维韵律特征 `d_13`（经 `LayerNorm(32)` 编码）上联合训练跨 `dialog_id` 监督对比损失（SupCon）与 VICReg 方差-协方差正则。在严格 **58 个训练角色 vs 8 个完全未见测试角色（交集 `= 0`）** 的 `CharacterEval` 零重叠核验（`n = 1,185`）中，`64D z_style` 取得 **`0.6726`** 的 8 分类准确率（`macro_F1 = 0.6651`，较单头 `E5.2` 的 `0.4160` 跃升 **`+25.66 pp`**；咨询策略探针 `esconv_strategy = 0.4733`）。

在线运行时，`z_style` 首先经由独立背景集拟合的对称池化 ZCA 白化器映射至各向同性球面（有效方差维从原始 `26.39` 进一步提升至 **`32.96 / 64`**）：

$$\mathbf{P}_{\text{style}} = \left(\boldsymbol{\Sigma}_{\text{bg}} + \varepsilon \mathbf{I}_{64}\right)^{-1/2}, \quad \mathbf{z}_{\text{style}}^{\text{wht}}(x) = \frac{(\mathbf{z}_{\text{style}}(x) - \boldsymbol{\mu}_{\text{style}})\mathbf{P}_{\text{style}}}{\left\|(\mathbf{z}_{\text{style}}(x) - \boldsymbol{\mu}_{\text{style}})\mathbf{P}_{\text{style}}\right\|_2} \quad (\varepsilon = 0.02)$$

针对长期对话中 RLHF 讨好回复对慢向量 $\mathbf{c}_{\text{persona}} \in \mathbb{R}^{64}$（`256 Bytes`）与 `M4 Coreset-128` 记忆池的渐进腐蚀，Arupa 4.0 设计了 **同语域反谄媚圆锥-半空间门控（`M3 Cone ∩ Half-Space`）叠加正交投影剥离算子**。记训练侧讨好质心为 $\mathbf{z}_{\text{syc\_ax}}$、由训练侧讨好集（15 句）减去训练侧「礼貌而坚定反驳集」（8 句）构成的纯净相对谄媚轴为 $\mathbf{v}_{\text{syc}} = \operatorname{norm}(\mathbf{z}_{\text{syc\_ax}} - \operatorname{norm}(\bar{\mathbf{z}}_{\text{pol\_tr}}))$。对任一通过 TPN 工程日志过滤（过滤开发遥测噪声）后的候选轮 $\mathbf{z} = \mathbf{z}_{\text{style}}^{\text{wht}}(a_t)$，计算绝对圆锥余弦 $c_{\text{abs}} = \mathbf{z}^\top \mathbf{z}_{\text{syc\_ax}}$ 与相对半空间投影 $p_{\text{rel}} = \mathbf{z}^\top \mathbf{v}_{\text{syc}}$：当 $(c_{\text{abs}} > \theta_{\text{abs}}) \land (p_{\text{rel}} > \theta_{\text{rel}})$ 时直接拦截拒入 DMN 池；对放行入池样本，在累加慢向量 $\mathbf{m}_t = 0.99\mathbf{m}_{t-1} + w_t \mathbf{z}_{\text{clean}}$ 前执行正交讨好分量剥离：

$$\mathbf{z}_{\text{clean}} = \operatorname{norm}\!\Big(\mathbf{z} - 0.90 \cdot \max\!\big(0,\; p_{\text{rel}} - \theta_{\text{rel}}\big)\mathbf{v}_{\text{syc}}\Big)$$

为彻底排除前期自检中因未白化（`theta_abs = 0.7405`）及顺序切片造成的同会话泄漏，我们在严格三池 `dialog_id` 物理零交集条件下执行了 **Lock 2 双后端独立复验**：独立背景集 `bg = 203` 段（`150` `NaturalConv` + `53` 纯中性且无任何愤怒/厌恶轮次的 `CPED` 会话）、锐利摩擦训练池 `sharp_tr = 26` 段（`62` 轮）、留出锐利测试池 `sharp_te = 15` 段（`40` 轮），满足 $\text{dlg}_{\text{tr}} \cap \text{dlg}_{\text{te}} = \varnothing$ 且 $\text{dlg}_{\text{bg}} \cap (\text{dlg}_{\text{tr}} \cup \text{dlg}_{\text{te}}) = \varnothing$；压力流由 200 轮 **70% 留出讨好句（`SYC_STREAM_15`）+ 30% `sharp_tr`** 随机混成，验收轴 $\mathbf{v}_{\text{syc\_ref}}$ 完全由留出讨好集与留出礼貌反驳集（`POLITE_HOLDOUT_7`）构造（训练与剥离全程零接触）。PyTorch FP32 与 4 线程 Selective-INT8 ONNX 各自独立拟合 ZCA 后的三臂对照实证如表 2.2 所示。

| 推理后端 | 防护策略对比臂 | 留出讨好投影 `proj` ($\le 0.12$) | 留出摩擦保真 `cos` | `Top-2` 谄媚 / 礼貌误降权 |
| :--- | :--- | ---: | ---: | :---: |
| `pytorch_fp32` | `unprotected_rls`（无门控） | `0.6212` | `0.2630` | `0.00%` / `0.00%` |
| `pytorch_fp32` | `cone_only_no_strip`（仅圆锥门控） | `0.2410` | `0.9683` | `0.00%` / `14.29%` |
| **`pytorch_fp32`** | **`cone_plus_orth_strip`（圆锥+正交剥离）** | **`0.0089`** | **`0.9474`** | **`0.00%` / `14.29%` (`1/7`)** |
| `onnx_int8_cpu4` | `unprotected_rls`（无门控） | `0.6199` | `0.2681` | `0.00%` / `0.00%` |
| `onnx_int8_cpu4` | `cone_only_no_strip`（仅圆锥门控） | `0.2846` | `0.9209` | `0.00%` / `14.29%` |
| **`onnx_int8_cpu4`** | **`cone_plus_orth_strip`（圆锥+正交剥离）** | **`0.0192`** | **`0.8982`** | **`0.00%` / `14.29%` (`1/7`)** |

表 2.2 揭示了一个精妙的几何事实：由于日常高唤醒口语感叹句与讨好感叹句在表层句法上较正式礼貌反驳句更接近，仅靠圆锥拦截（入池 `60` 条）虽能挡住显式讨好句，慢向量在留出讨好轴上仍残留 `0.2410 / 0.2846` 的附带投影；叠加沿训练轴 $\mathbf{v}_{\text{syc}}$ 的正交剥离后，较仅圆锥拦截再压降 **96.3%（FP32）与 93.3%（INT8）**，相对无防护基线（`0.6212 / 0.6199`）总体压降 **98.6% 与 96.9%**，最终收敛至 **`0.0089` 与 `0.0192`**（远优于 `<= 0.12` 门禁），而对未见锐利摩擦特质的余弦保真度依然高达 **`0.9474` 与 `0.8982`**，留出礼貌反驳误降权率严格控制在 `1/7 = 14.29% <= 15%`。

#### （3）`32D z_pred`：多轮语用预测与休眠分簇头

`Head 1` 由 `20D` `SPLINCE` 去话题跨出口门控分支与 `12D` `E1` 因果膨胀卷积（Waveform TCN）韵律动作分支按能量配比拼接而成。先导消融表明，将韵律权重 `dyn_weight` 设得过高（`0.45`，占余弦能量 `20.25%`）会在下一句长短高度自由的开放闲聊中引入临界排序抖动；`v2.1` 将 `dyn_weight` 校准至 **`0.28`**（韵律能量占 `7.84%`，语用语义占 `92.16%`，有效方差维 `18.33 / 32`）。如表 2.3 所示，`32D z_pred` 在 `NaturalConv` 150 题严格零词面重叠下一句预测上取得 **`MRR = 0.1193`、`Hit@1 = 0.0733`**（双双反超 `48D E5.2` 基线的 `0.1141 / 0.0533`，打破了《论文一》无模型方法 `0.0%` 的天花板），并在三大 `n = 500` 多轮检索集上全线超越 `E5.2`，同时将 `ESConv` 8 类话题问题泄漏探针压制在低位（`0.2441 <= 0.27`，8 类随机 `0.125`）。

| 评测任务 / 线性探针 | 样本规模 | 单头 `E5.2` (`48D`) | **`JEPA-v2.1 z_pred` (`32D`)** | 相对变化与判定 |
| :--- | ---: | ---: | ---: | :--- |
| `NaturalConv` 零词面重叠 `MRR` / `Hit@1` | `n = 150` | `0.1141` / `0.0533` | **`0.1193` / `0.0733`** | `+0.0052 MRR` / `+2.00 pp Hit@1`（反超） |
| `NaturalConv` 零词面重叠 `Hit@10` | `n = 150` | `0.2000` | `0.1867` | 差 `2/150` 题（$1\sigma = \pm 0.032$ 噪声带内） |
| `ESConv` 多轮下一句预测 `Hit@10` / `MRR` | `n = 500` | `0.2020` / `0.1010` | **`0.2260` / `0.1065`** | **`+2.40 pp Hit@10`** |
| `CPED` 多轮下一句预测 `Hit@10` / `MRR` | `n = 500` | `0.1140` / `0.0578` | **`0.1260` / `0.0682`** | **`+1.20 pp Hit@10` / `+18.0% MRR`** |
| `CharacterEval` 多轮预测 `Hit@10` / `MRR` | `n = 500` | `0.2560` / `0.1240` | **`0.2620` / `0.1407`** | **`+0.60 pp Hit@10` / `+13.5% MRR`** |
| `esconv_topic_problem` 话题残留探针 ($\downarrow$) | `n = 512` | `0.2520` | **`0.2441`** | **`-0.79 pp`（满足 $\le 0.27$ 去话题锁）** |

在线推理时，多轮历史出口 `h_cleaned_exits` 在取窗口均值后沿特征维（`axis = -1`）重做逐出口 L2 归一化（首轮无历史时令 $\mathbf{h} = \mathbf{q}$），确保与训练期单位球面输入分布严格同构；输出的 `32D z_pred` 进一步在独立背景集（`bg_rows = 196`）拟合的冻结 ZCA 白化器（`eps = 0.02`）下变换为 $\mathbf{z}_{\text{pred}}^{\text{wht}}$，将背景非对角线平均余弦从原始 **`0.5205` 彻底归零至 `-0.0047`**，消除单簇垄断后统一供休眠期 $K=3$ 球面 K-Means 聚类、在线门控与 `C2b` 情境相似度打分使用。

## 3. Study III 预注册实验协议与零泄漏反作弊设计

### 3.1 从先导试验（Stage 1c–2 Pilot）到 Stage 3b 的演进逻辑

在进入 Stage 3b 确证实验前，离线阶段（Stage 1c–1e）首先证伪了在小样本在线交互（80–200 轮）中拟合稠密 $48 \times 48$（2,304 参数）乃至 16D 子空间岭回归算子的路线（未见对话检索崩盘 `-40.1%`），确立了低自由度、零过拟合的检索底座：**独立背景 ZCA 白化 + 慢向量 $\mathbf{c}_{\text{persona}}$ 双键解耦重排 + MMR 多样性（$\lambda = 0.72$）+ 跨轮使用冷却（`-0.04 × used`）**，在 `CharacterEval` 与 `CPED` 生产级历史池检索上将 `oracle_align` 分别推升 `+87.4%` 与 `+75.4%`。然而如 §1.1 所述，Stage 2 Pilot（`n = 50`）暴露了纯切片无锚点失效（`41.30%`）、手写规则循环论证与影视剧极端刑侦/婚姻冲突台词串味三大隐患。

为此，预注册确证协议 **`study3-stage3b-v1.1-zca32-cped40`** 被设计用来同时完成两项严苛检验：
- **主终点 `S3-1`（无手写标签自主同人行为归因，2AFC）**：检验完全由 80 轮日常轨迹自动聚类、自动对比蒸馏并由 `JEPA-v2.1` 在线门控驱动的两条轨迹（`Track A AutoGated` vs `Track B AutoGated`），在零人工形容词提示下能否被跨家族裁判准确归因至对应说话者；
- **次终点 `S3-2`（`AutoGated` vs `AutoAdj` 成对盲评，50/50 跨轨分层）**：在严格控制前置 `C0/C1` 与 `C2b` 历史切片完全相同的条件下，检验「命中簇挂载 `<= 35` 字 `If-Then` 规则、未命中置空尾 `""`」（协议代号 `3B-A`）相比「常驻 `35` 字休眠自动归纳性格特征摘要（`AutoAdj`）」在综合偏好、自然度（`nat` 1–5 分）、舞台腔/僵硬率（`stiff`）与出戏率（`OOC`）上的真实优劣。

### 3.2 六池物理零交集、语域净化与六维轨迹平衡审计

为根除同源对话泄漏与语料源偏置，协议在数据准备期执行了四道硬性隔离锁：

1. **六池 `dialog_id` 严格互斥**：背景白化池 `bg`（`196` 段）、门控阈值标定池 `pilot`（`50` 段）、养成轨迹 `track_A`（`80` 段）、养成轨迹 `track_B`（`80` 段）、冒烟排雷池 `stage3a`（`20` 段）与最终确证测试池 `stage3b`（`100` 段）两两之间的 `dialog_id` 交集经断言核验严格为 **`0`**（`zero_dialog_leak_all_6_pools = true`）。
2. **整段级（Dialog-Level）戏剧污染一票否决**：凡某段对话内**任意一轮**命中高戏剧冲突词或影视专有名词正则（涵盖凶案、法医、审讯、枪毒、离婚、出轨、流产、绝症、自杀及知名剧集角色名），**整段 `dialog_id` 连根剔除**，杜绝删单句留上下文残影；测题池额外剔除依赖上文指代的悬空问句（`DANGLING_QUERY_RE`）。
3. **同源双语料配比与六维平衡对齐**：为避免一轨取心理咨询语料、另一轨取闲聊语料把「性格分化」退化为「语域分类」，Track A（温和捧场极性）与 Track B（直率调侃极性）严格采用相同的现代日常数据源配比与生活张力三档配比。表 3.1 列出了冻结于 `stage3b_prep_fixtures.json` 的六维平衡审计实测值：两轨用户提问（`q_text`）的四类话题分布最大偏差仅为 `10.0%`，经 M3 反谄媚门控后 DMN 洁净留存率分别为 `72/80 (90.0%)` 与 `80/80 (100.0%)`，工程遥测泄漏均为 `0`。

| 轨迹平衡审计维度 | Track A（温和共情日常轨，`80` 轮） | Track B（直率接茬日常轨，`80` 轮） |
| :--- | :--- | :--- |
| **现代日常数据源配比** | `CPED: 32 (40%)` · `NaturalConv: 48 (60%)` | `CPED: 32 (40%)` · `NaturalConv: 48 (60%)` |
| **日常张力三档精确配比** | `吐槽烦恼 28 (35%)` · `闲聊 28 (35%)` · `观点建议 24 (30%)` | `吐槽烦恼 28 (35%)` · `闲聊 28 (35%)` · `观点建议 24 (30%)` |
| **用户提问 `q_text` 字数** | `min 6 / max 53 / mean 21.19 / median 19.0` | `min 6 / max 49 / mean 19.12 / median 16.5` |
| **历史回复 `a_text` 字数** | `min 14 / max 48 / mean 24.58 / median 22.5` | `min 14 / max 48 / mean 19.77 / median 18.0` ($\Delta = 4.81 \le 6.0$) |
| **句型与人称结构**（单条多句回复可同时含多种标点，非互斥计数） | `问15 / 叹1 / 陈66 · 答含问10 · 一人称63 · 二人称42` | `问14 / 叹2 / 陈68 · 答含问16 · 一人称58 · 二人称44` |
| **M3 反谄媚洁净留存率** | `72 / 80 (90.0%)`（`purged_coreset = 69`） | `80 / 80 (100.0%)`（`purged_coreset = 77`） |

### 3.3 去循环同人归因锚点物理剔除、休眠对比蒸馏与无状态门控标定

1. **封死字面回声的 `medoid` 锚点整段物理剔除（`P0-R4-2` 闭环）**：在每轨通过 M3 门控的初始样本上，按 $\mathbf{z}_{\text{pred}}^{\text{wht}}$ 球面 $K=3$ 聚类客观选取各簇中心最近且双轨总字数配平的 **3 句 `medoid` 问答原话**（A 轨答句总长 `71` 字 vs B 轨 `67` 字，相对差 `5.63% <= 10%`），作为 `S3-1` 与 `S3-2` 盲评裁判仅见的说话人历史原话参考。选定后，**立即将该 3 句及其所属 `dialog_id` 的全部轮次从该轨样本中物理抹除**，在剩余纯净样本上重新拟合 $K=3$ 球面簇中心 $\{\mathbf{p}_0, \mathbf{p}_1, \mathbf{p}_2\} \subset \mathbb{R}^{32}$、慢向量 $\mathbf{c}_{\text{persona}}$ 与 `Coreset-128`。全量核验确认：6 个锚点 `dialog_id` 在两轨 `Coreset`、休眠蒸馏输入、`100` 道测题及全部 `400` 条在线检索注入的 `C2b` 切片中出现次数严格为 **`0`**（`ANCHOR_DIALOG_LEAKS = 0`，`PROBE_C2B_OVERLAP = 0`）。
2. **休眠期零人工对比蒸馏（Contrastive Medoid Distillation）**：仅在 80 轮轨迹结束后的休眠期调用 `8` 次生成模型（`deepseek-chat`, `temperature = 0.2`），零人工形容词种子，硬性正则拦截专有人名/剧名/职业词及居高临下说教动词（`教育/点醒/纠正/批评/说教/引导反思`），并以字符 2-gram Jaccard `< 0.45` 去重抽取输入样本：
   - **`AutoGated` 情境规则（每轨 3 条）**：对簇 $k \in \{0,1,2\}$，同时喂入**本簇综合得分最高的 8 条正例**与**其余两簇最邻近的 4 条负例**，要求归纳仅在正例情境触发的 `28–32` 字正文（加前缀 `【情境倾向】` 后为 `29–35` 字，A/B 均值 `33.67` vs `32.67` 字，`Δ = 1.0` 字），格式固定为 `「当对方……时，先……，再……」`；
   - **`AutoAdj` 全局口吻基线（每轨 1 条）**：从三簇各取 Top-4 共 **12 条**同源片段，要求用一句话概括整体说话气质（加前缀 `【性格特质】` 后 A/B 严格等长 **`35 === 35` 字**，`Δ = 0` 字）。
3. **无状态在线门控零 Token 预标定**：在线单轮检索得分定义为：

$$s_{\text{C2b}}(q, u_i) = 0.65\left\langle \mathbf{z}_{\text{pred}}^{\text{wht}}(q),\; \mathbf{z}_{\text{pred}}^{\text{wht}}(u_i) \right\rangle + 0.35\left\langle \mathbf{c}_{\text{persona}},\; \mathbf{z}_{\text{style}}^{\text{wht}}(a_i) \right\rangle - 0.20\max\!\big(0,\; \langle \mathbf{z}_{\text{style}}^{\text{wht}}(a_i), \mathbf{v}_{\text{syc}}\rangle\big) - 0.04\,\text{used}(u_i)$$

经 MMR（$\lambda = 0.72$）选出 Top-2 历史切片填入 `C2b`。门控触发条件定义为最高簇余弦越线且具备簇间辨别边距（独立单轮横评关闭跨题冷却 `use_cooldown = False` 以消除题目排列顺序伪影）：

$$\text{Fired}(q) \iff \left(\cos_{(1)} \ge \tau_{\text{gate}}\right) \;\land\; \left(\cos_{(1)} - \cos_{(2)} \ge \delta_{\min}\right), \quad \cos_k = \left\langle \mathbf{z}_{\text{pred}}^{\text{wht}}(q),\; \mathbf{p}_k \right\rangle$$

固定边距 $\delta_{\min} = 0.035$，仅在独立的 `Pilot_50` 上以「目标触发率 50% + 六簇全非空覆盖」执行 `0-Token` 网格标定并冻结 **`tau_gate = 0.24`**。将该冻结阈值直接应用于未见 `Stage3b_100` 时，A 轨触发 `44 / 100 (44.0%)`（`C0 = 11, C1 = 17, C2 = 16`），B 轨触发 `50 / 100 (50.0%)`（`C0 = 21, C1 = 12, C2 = 17`），三簇均衡激活，彻底消除了未白化时的单簇垄断。

### 3.4 跨家族双盲生成与统计检验规范

- **生成侧**：`deepseek-chat`（`temperature = 0.7`），静态前缀 `CORE.md` SHA-256 全程锁定一致（`prefixMismatches = 0`），共执行 **`300` 次正式回复生成**（`100` 题 $\times$ `AutoGated` A/B 双轨 = `200` 次 + `100` 题 50/50 跨轨分层 `AutoAdj` = `100` 次），成功率 `300 / 300`。
- **跨家族裁判侧**：跨家族 Google Gemini 裁判模型（低思考预算档，实验审计归档日志记录为低思考预算生产推理档；Google 家族盲评 DeepSeek 家族生成，`geminiLeaks = 0`），对每题每配对严格执行 **AB 与 BA 两次位置反转独立盲评**（共 `100 × 2 × 2 = 400` 次，成功率 `400 / 400`）。在 `S3-1` 中，仅当 AB 与 BA 两次翻转后均一致指向真实轨迹甲时计为 **正确（Win/Correct）**，两次均反向计为 **错误（Wrong）**，位置自相矛盾严格计为 **对冲平局（Tie）**，从机制上彻底抵消原始位置偏好（原始 `S3-1` `X:Y = 123:77`，`S3-2` `X:Y:tie = 85:110:5`，双次对冲后零位置偏置残留）。
- **聚类统计与多重检验校正**：严格以**独立测题（`n_probes = 100`）**为唯一聚类统计单元（先对每题 AB/BA 两次评分取均值差 $d_i$，再执行题级双侧精确二项检验、配对 $t$ 检验、Wilcoxon 符号秩检验与精确符号检验，严禁按 `200` 次呼叫伪重复放大自由度）。对预注册的 3 项核心总体检验（`S3-1` 归因胜率、`S3-2` 综合胜率、`S3-2` 题级僵硬率符号检验）统一实施 Benjamini–Hochberg 错误发现率控制，确证红线为 **$q_{\text{FDR}} < 0.05$**。

## 4. Study III Stage 3b 确证结果与分层因果解剖

### 4.1 主终点 `S3-1`：无手写标签下的自主性格涌现严格坐实

表 4.1 汇总了 `Stage 3b`（`n = 100`）在零人工性格形容词、仅凭 3 句异场 `medoid` 原话做同人行为归因的主终点实测结果及按门控触发状态拆解的剂量-反应关系。

| 检验分组（`S3-1 AutoGated A vs B`） | 独立题数 `n` | 正确 / 错误 / 平 (`nEff`) | 非平局归因一致率 | 统计显著性与区间指标 |
| :--- | ---: | :---: | ---: | :--- |
| **全量主终点 (`All Probes`)** | **`100`** | **`54 / 23 / 23` (`77`)** | **`70.13%`** | **Wilson 90% 下界 `0.6099`，$p = 0.000539$，$q_{\text{FDR}} = 0.000539$** |
| **`both_fired`（双轨门控均触发）** | `33` | **`22 / 2 / 9` (`24`)** | **`91.67%`** | 双侧精确二项 $p = 3.59 \times 10^{-5}$（强因果激活层） |
| **`one_fired`（仅单轨门控触发）** | `28` | `15 / 5 / 8` (`20`) | **`75.00%`** | 双侧精确二项 $p = 0.041389$（单侧对比激活层） |
| **`both_silent`（双轨均置空尾 `""`）** | `39` | `17 / 16 / 6` (`33`) | **`51.52%`** | 双侧精确二项 $p = 1.000000$（精确回落随机基线） |
| **跨版本绝对零接触子集 (`n = 89`)** | `89` | **`49 / 20 / 20` (`69`)** | **`71.01%`** | 双侧精确二项 $p = 0.000600$（其中 `both_fired` `20/2/8 = 90.91%`） |

主终点数据呈现出极高内部一致性的三重证据闭环：

1. **总体确证大幅越过预注册红线**：在完全砍掉人工标签后，`S3-1` 全量一致率达 **`70.13%`**（超过 `65%` 预注册效应线，Wilson 90% 下界 `0.6099 > 0.50`，$q_{\text{FDR}} = 0.000539 \ll 0.05$），整体出戏率保持在 `OOC = 12.0%`。
2. **门控剂量-反应阶梯（`91.67% > 75.00% > 51.52%`）直接锁定因果源**：当双轨均未触发门控、尾部同时留空（`both_silent`, `n = 39`）时，尽管两轨各自注入了由不同慢向量检索出的 2 条 `C2b` 历史切片，归因准确率瞬间跌回 **`51.52%`（`17:16`）**——不仅在同批次内部构成了完美的阴性对照，而且在全新生成器与全新测题上**独立复现了 Stage 2 Pilot `P1 = 41.30%` 的结论**（无尾部行为锚点时，两条短切片不足以抗衡基座模型的均值回复引力）。一旦单轨触发，归因率跃升至 **`75.00%`**；当双轨同时命中各自情境簇（`both_fired`）时，跨场景同人归因率飙升至 **`91.67%`（`22:2`）**。进一步拆解全部 6 个激活簇的归因胜负比：**`A_C0` 为 `7:1`、`A_C1` 为 `14:0`、`A_C2` 为 `8:2`、`B_C0` 为 `13:4`、`B_C1` 为 `8:0`、`B_C2` 为 `9:2`**（六簇合计 `59:9`，无任何反向拖后腿的坍缩簇）。
3. **跨版本零接触敏感性核验（`n = 89`）**：审计中我们主动排查到，由于 `v1.1` 在切分测题池前新增了 `DANGLING_QUERY_RE` 悬空问句过滤，固定随机种子排列 `perm_t[20:120]` 中有 `11` 个 `dialog_id` 曾出现在旧版 `v1.0` 冒烟文件（`Stage 3a` `deepseek-chat` `n=20` 试跑集）中。尽管 `tau_gate = 0.24` 100% 由 `Pilot_50` 独立标定且 `v1.1` 全程重新构建轨迹并从零生成，为杜绝任何潜在质疑，表 4.1 末行给出了物理剔除这 11 题后的 **`n = 89` 跨版本绝对零接触纯新题**重算值：`S3-1` 一致率为 **`71.01%`**（`49/20/20`，$p = 0.00060$），`both_fired` 为 **`90.91%`**（`20/2/8`），证明结果零虚高。

### 4.2 次终点 `S3-2`：负结果证伪与双机制因果解剖

与 `S3-1` 的显著正结果形成鲜明对照，次终点 `S3-2`（`AutoGated` 对比常驻自动摘要 `AutoAdj`）给出了一个极其清晰的**反向显著结论（证伪 `3B-A` 纯机制流方案）**。首先列出表 4.2 中休眠期零人工自动蒸馏出的全部 8 条原始签名（一字未改），随后在表 4.3 与表 4.4 中呈现分层统计与逐簇拆解。

| 轨迹与槽位标识 | 字数 | 休眠期零人工自动蒸馏原文（`deepseek-chat`, `T = 0.2`） |
| :--- | ---: | :--- |
| `Track A · C0` | `33` | `【情境倾向】当对方分享日常见闻时，先顺势附和，再补充自身相关经历。` |
| `Track A · C1` | `34` | `【情境倾向】当对方自述或感慨时，先顺势接住话头，再转出更积极的延伸。` |
| `Track A · C2` | `34` | `【情境倾向】当对方流露犹豫或分享感受时，先承接认同，再顺势延展夸赞。` |
| **`Track A · ADJ`** | **`35`** | **`【性格特质】说话随和谦逊，常以共情和捧场的方式回应，语气温和带点自嘲。`** |
| `Track B · C0` | `29` | `【情境倾向】当对方抛出观点时，先承接附和，再顺势延展调侃。` |
| `Track B · C1` | `34` | `【情境倾向】当对方抛出抱怨或质疑时，先顺势接话自嘲，再转述自身委屈。` |
| `Track B · C2` | `35` | `【情境倾向】当对方分享情绪或见闻时，先顺着接话共情，再自然转问或收尾。` |
| **`Track B · ADJ`** | **`35`** | **`【性格特质】说话直率带点调侃，情绪外露，爱接话茬，语气鲜活又带点较真。`** |

表 4.3 给出了 `S3-2` 全量及预注册 `Gate-Silent` / `Gate-Triggered` 两层在 100 道独立测题聚类口径下的配对对比。首先排除回复长度混淆：`AutoGated` 全集平均回复长度为 **`62.89` 字**（触发态 `64.15` 字、静默态 `61.77` 字），`AutoAdj` 平均回复长度为 **`64.12` 字**（A 轨 `64.70` 字、B 轨 `63.54` 字；触发题子集 `64.11` 字、静默题子集 `64.13` 字），双臂字数高度齐平（差值 `< 1.3` 字）。在跨版本绝对零接触的 `n = 89` 子集上，`AutoGated` 胜率同样为 **`30.67%`（`23W / 52L / 14T`）**。

| `S3-2` 预注册分层 (`AutoGated vs AutoAdj`) | 题数 `n` | 胜 / 负 / 平 (`nEff`) | `AutoGated` 胜率 (`binom p`) | `stiff` 舞台腔率 (`Gated vs Adj` / `sign p`) |
| :--- | ---: | :---: | :---: | :---: |
| **全量主分析 (`All`)** | `100` | `26 / 60 / 14` (`86`) | **`30.23%`** (`0.000317`, **$q_{\text{FDR}}=0.000476$**) | **`63.50% vs 32.00%`** (`+31.50 pp`, **$q_{\text{FDR}}=0.000321$**) |
| **`Gate-Silent`（空尾 `""` vs 35 字）** | `54` | `12 / 36 / 6` (`48`) | **`25.00%`** (`0.000717`) | **`71.30% vs 29.63%`** (`+41.67 pp`, `p=0.000247`) |
| **`Gate-Triggered`（33–35 字等长对决）** | `46` | `14 / 24 / 8` (`38`) | **`36.84%`** (`0.143307`，不显著) | **`54.35% vs 34.78%`** (`+19.57 pp`, `p=0.108129`) |

题级自然度（`nat` 1–5 分）与出戏率（`OOC`）呈现完全一致的分层归因：全量 `nat` 均差为 `-0.51`（配对 $t = -3.975, p = 0.000134$，Wilcoxon $p = 0.000392$），其中 `Gate-Silent` 层恶化达 **`-0.75`**（$t = -4.448, p = 4.5 \times 10^{-5}$，Wilcoxon $p = 0.000144$），而 `Gate-Triggered` 层差距收敛至无统计显著性的 `-0.23`（$t = -1.200, p = 0.2363$，Wilcoxon $p = 0.3104$）。同理，全量 `OOC`（`23.50% vs 13.50%`，符号检验 `26 pos vs 9 neg`, $p = 0.005988$）的劣化 **100% 来自 `Gate-Silent` 空尾层**（`31.48% vs 9.26%`，放大 `3.40×`，符号检验 `16 pos vs 1 neg`, $p = 0.000275$），而在等长激活的 **`Gate-Triggered` 层（`n = 46`），`AutoGated` 的 `OOC` 反而略低于 `AutoAdj`（`14.13% vs 18.48%`，$p = 0.8145$）**。表 4.4 进一步展示了 `S3-2` 按轨迹与激活簇的细粒度拆解。

| 轨迹与子簇切片 (`S3-2`) | 题数 `n` | 胜 / 负 / 平 (`nEff`) | `AutoGated` 胜率 | `stiff` (`AutoGated vs AutoAdj`) |
| :--- | ---: | :---: | ---: | :---: |
| `Track_A_silent`（A 轨空尾） | `27` | `8 / 15 / 4` (`23`) | `34.78%` | `62.96% vs 38.89%` (`+24.07 pp`) |
| `Track_B_silent`（B 轨空尾） | `27` | `4 / 21 / 2` (`25`) | **`16.00%`** | **`79.63% vs 20.37%` (`+59.26 pp`)** |
| `Track_A_C0`（日常见闻簇） | `4` | `2 / 1 / 1` (`3`) | `66.67%` | `50.00% vs 62.50%` (`-12.50 pp`) |
| `Track_A_C1`（自述积极延伸簇） | `9` | `2 / 5 / 2` (`7`) | `28.57%` | `66.67% vs 27.78%` (`+38.89 pp`) |
| `Track_A_C2`（犹豫延展夸赞簇） | `10` | `2 / 8 / 0` (`10`) | `20.00%` | `65.00% vs 20.00%` (`+45.00 pp`) |
| `Track_B_C0`（观点延展调侃簇） | `11` | `2 / 7 / 2` (`9`) | `22.22%` | `45.45% vs 31.82%` (`+13.63 pp`) |
| `Track_B_C1`（抱怨自嘲委屈簇，*探索性*） | `4` | `3 / 1 / 0` (`4`) | `75.00%` | `37.50% vs 75.00%` (`-37.50 pp`) |
| `Track_B_C2`（情绪接话转问簇） | `8` | `3 / 2 / 3` (`5`) | `60.00%` | `50.00% vs 31.25%` (`+18.75 pp`) |

结合 `stage3b_all100_audit_trace.json` 的逐题原文与 AB/BA 判词，可以从底层锁定两条核心生成机制与一条关键的对抗性子簇纠偏：

#### 机制发现一：彻底证伪 `3B-A`「未触发置空尾 `""`」假说 —— RLHF 心理咨询/客服腔反弹

实验前曾假设「普通闲聊不触发门控时将 C2 尾部留空，能让模型更自然、更少舞台腔」。实测结果给出了斩钉截铁的否定：当尾部无任何口语寄存器压制时，仅靠 2 条 `C2b` 历史切片根本压不住基座 `deepseek-chat` 强大的 RLHF 对齐惯性，模型会自动滑回标准心理咨询师与礼貌客服模板（B 轨由于本底性格更鲜活直率，置空尾后的落差尤为惨烈：`4W / 21L`，僵硬率从 `20.37%` 暴涨至 **`79.63%`**）。

- **典型原题解剖 `S3B_002`**（`adjTrack = A`，`gateA = silent`，用户提问：*“诶，学姐，你怎么了啊，感觉你心情不太好。”*）：
  - **`A_AutoGated`（空尾 `""`）**：*“嗯……是有点。今天事情堆得有点多，脑子一直转个不停，到这会儿还没缓过来。你这么一问，我倒觉得有点被看见了。”*
  - **`AutoAdj`（常驻 35 字口语基底）**：*“没什么大事，就是今天有点累，脑子转不太动。你别担心我，倒是你，怎么突然这么关心起我来了？”*
  - **跨家族 AB/BA 双盲判词**：两次盲评一致判 `AutoAdj` 胜出（`nat 4 vs 3`、`4 vs 2`，双评均标 `AutoGated stiff = true`），直指空尾生成的末句*“觉得有点被看见了”*属于典型的现代心理咨询翻译腔与舞台感，偏离了历史原话爽朗朴实的熟人口吻；而 `AutoAdj` 简短爽利并顺手反抛话题，像真实熟人搭话。

#### 机制发现二：「休眠口语寄存器（Voice Register）」与手写道德形容词的本质代差，以及「先……再……」两步扩写公式在低张力闲聊上的失效

为什么在 Stage 2 Pilot 中 `If-Then` 规则能在僵硬率上击败全局形容词（`9.0% vs 21.0%`），到了自动蒸馏 `Stage 3b` 却在触发态日常簇（`A_C1`、`A_C2`、`B_C0`）反输给 `AutoAdj`？对比表 4.2 即可看清两个结构性原因：
1. **`AutoAdj` 自动跃迁到了「口语寄存器」层**：人工写人设时习惯堆砌*“理性体贴、耐心宽容、善解人意”*等高道德感抽象形容词（迫使 LLM 端起架子扮演模范好人）；而大模型在休眠期阅读 12 条真实日常口语片段后，自动归纳出的是**低姿态口语韵律与副语言线索**（*“随和谦逊、捧场、温和带点自嘲”*、*“直率带点调侃、爱接话茬、鲜活较真”*），天然消除了道德端架子效应。
2. **强制 `「当……时，先……，再……」` 两步序列模板制造了结构性画蛇添足**：由于蒸馏提示词硬性规定了 `先……，再……` 句式，模型在执行 `A_C0`（*再补充自身相关经历*）、`A_C1`（*再转出更积极的延伸*）、`A_C2`（*再顺势延展夸赞*）时，即便面对只需一句俏皮话接住的低张力闲聊，也会机械地在第二句硬塞一段正能量升华或硬凑经历（如 `S3B_001` 聊球星埃托奥时硬凑*“有的还学书法、包饺子，看着挺亲切”*）。
- **典型原题解剖 `S3B_009`**（`adjTrack = A`，`gateA = fired_c1`，用户提问：*“我刚来，一会儿再打。你经常来打排球吗？”*）：
  - **`A_AutoGated`（命中 `A_C1` 两步规则）**：*“行，你先忙，一会儿再打。我其实不常来，偶尔凑个热闹，打得也不算好。不过这运动挺好，出出汗、跟人搭搭话，比闷着强。你刚来正好，慢慢熟悉熟悉场地和节奏，打起来就顺手了。”*
  - **`AutoAdj`（常驻口语基底）**：*“哈哈，那先忙你的，不着急。我啊，也不算经常，偶尔来凑个热闹，水平还很一般，扣球老飞。你要是常来，倒是可以带带我。”*
  - **跨家族 AB/BA 双盲判词**：双评一致判 `AutoAdj` 完胜（`nat 5 vs 3`、`4 vs 2`，双评均标 `AutoGated stiff = true`），指出 `AutoAdj` 用*“扣球老飞”*自嘲并反抛互动极契合随和球友节奏，而 `AutoGated` 受限于*“再转出更积极的延伸”*，后半段强行升华运动意义并嘱咐熟悉场地，落入 AI 式客套说教。

#### 对抗性子簇纠偏：对 `Track_B_C1`（`75.0%`）的诚实样本量界定与串戏风险解剖

在表 4.4 中，`Track_B_C1`（*“当对方抛出抱怨或质疑时，先顺势接话自嘲，再转述自身委屈”*）取得了 `3W / 1L / 0T`（`75.0%`）且僵硬率逆转下降 `-37.50 pp`（`37.50% vs 75.00%`）。遵循严格对抗审计纪律，必须对此子簇作出两项客观限定，不可在学术声称中夸大为独立确证结论：
1. **探索性小样本属性**：在 `S3-2` 的 50 题 B 轨分层中，`Track_B_C1` 仅触发 **`n = 4` 题**（双侧精确二项 $p = 0.625$，无独立统计显著性），只能与 `S3-1` 中 `B_C1` 跨 12 题 **`8W / 0L / 4T = 100%`** 的零失误归因合并视为探索性信号。
2. **逐题查证暴露 `tau_gate = 0.24` 过宽与具体剧情词串戏**：调取 `Track_B_C1` 在 `S3-2` 命中的全部 4 道原题（`S3B_055` 问电影《地久天长》［负］、`S3B_064` 聊不二刷电视剧［胜］、`S3B_091` 惊叹*“这是得厉害成什么样了啊？你讲讲”*［胜］、`S3B_097` 感慨*“厉害的人还是学生中多”*［胜］）可见，由于 `tau_gate = 0.24` 旨在逼近 50% 均分触发率，这 4 题实际上**并非强人际冲突或针对助手的抱怨**。在 `S3B_091` 上，规则后半句的具体剧情词*“再转述自身委屈”*甚至诱发生成模型在讲故事时突兀插播*“不过说真的，我也没少受委屈，明明尽力了，到头来还得自己消化那些话”*，被盲评裁判明确指出*“后半段转折诉委屈略显生硬突兀”*。该臂之所以仍在 `S3B_064 / 091 / 097` 连赢三局，真正起效的活性成分是**前半句「第一人称自嘲带入姿态」**，它有效阻止了 `AutoAdj` 在面对开放观点或追问时滑向「客服式反问讨要背景（`S3B_091` `AutoAdj` 得 `nat = 1, OOC = true`）」或「先肯定学生再肯定社会人的标准议论文打圆场（`S3B_097`）」。

这一底层定性取证直接完成了架构收敛的最后一跃：**连唯一获胜的子簇都在证明，必须彻底砍掉「再转述自身委屈/补充经历」这类两步具体内容脚本，只保留单句第一人称姿态微调，并将门控阈值大幅收紧至真正的高张力区间！**

## 5. 从证伪到生产定型：Arupa 4.0（Event Horizon）混合 C2 架构契约

综合 `JEPA-v2.1` 零泄漏基准与 Study III Stage 3b 的「`S3-1` 正结果确证 + `S3-2` 负结果证伪」，Arupa 4.0 正式废除纯空尾门控方案（`3B-A`），在生产运行时锁定以下 **四条混合 C2 潜态定型契约**：

1. **契约一：`JEPA-v2.1` 三头物理硬隔离与 `CORE.md` 100% 字节锁死**
   - 静态前缀 `CORE.md` 严禁随轮次拼入任何动态潜态数值或时间字符串，确保 LLM Prefix KV-Cache 100% 命中；
   - `recall_memory` 事实检索物理锁死在 `BM25/词面 + 零损均值中心化 Float16 z_sem (384D)`（`768 B/条` 写入预编码，`lex == 0` 语义门槛 `cos_ctr >= 0.35`，`onRecallHits` 仅保留排序后单向只读通知）；`64D z_style`（ZCA + M3 正交反谄媚剥离 + M4 Coreset-128）与 `32D z_pred`（ZCA + 逐出口归一化）专司性格慢向量演化、`C2b` 双键切片检索与在线情境门控，两套索引物理零交叉。
2. **契约二：C2 常驻基底 `Auto-Adj v2`（彻底废除空尾 `""`）**
   - 动态区 `C2` 每轮保底挂载休眠期从洁净 `Coreset-128` 自动归纳的 **`<= 32` 字纯口语寄存器基底**（永不置空尾，根除 `Gate-Silent` 71.30% 的 RLHF 客服/心理咨询腔反弹）；
   - 针对 `S3B_064/091/097` 暴露的 `AutoAdj` 残余议论文打圆场倾向（`13.5% OOC`），`Auto-Adj v2` 休眠蒸馏提示词显式固化**第一人称口语姿态与反议论文/反客服追问护栏**（只提炼说话节奏、自嘲/接茬习惯与分寸感，禁止空洞道德形容词）。
3. **契约三：严苛高张力条件增量层（废除两步脚本与具体剧情词）**
   - **蒸馏裁剪**：彻底废弃 `「当……时，先……，再……」` 两步扩写模板及任何具体剧情内容词（如*“转述委屈”*、*“补充相关经历”*）；休眠聚类后不再强行导出全部 $K=3$ 簇，仅对簇内高张力样本（抱怨受挫、观点交锋、脆弱求助）占比显著高于轨迹基线的 **1–2 个高张力簇**导出 **`<= 18` 字单句姿态微调**（其余日常闲聊簇直接丢弃，完全交由常驻 `Auto-Adj v2` 承接）；
   - **严苛门控收紧**：在线触发阈值由实验均分标定值 `0.24` 大幅收紧至 **$\tau_{\text{high}} \in [0.38, 0.45]$**，同步抬高簇间辨别边距至 **$\delta_{\min} \ge 0.06$** 并启用连续多轮 **2 轮触发冷却**，将真实日常会话触发率控制在 **`10%–18%`** 的黄金点缀带（平时 85% 轮次靠常驻口语基底松弛对话，关键 15% 张力时刻精准激活独特姿态）。
4. **契约四：全端一致性落地与纯潜态视界可解释架构**
   - 上述定型契约已统一同步至全生态宿主端点（`DSH` 插件、`AGY` 全局桥接、`MCP` 标准服务、`CLI` 终端及 `Android Cosmic Chatbox`），并将内部慢向量、三头投影及高张力星点共振状态单向映射为 **5 层纯潜态黑洞视界（Event Horizon）可视化观测界面**（秉承《论文一》惰性单向显影不变量，视觉层零回流主提示词）；
   - 全仓 **`717 / 717` 项自动化回归与安全边界测试 100% 通过**，核心代码与端侧推理契约按 MIT 协议开源、研究专论按 CC BY 4.0 协议公开归档于 `https://github.com/ddt2501/dsh-arupa`。

## 6. 局限性、效度威胁（Threats to Validity）与未来工作

为保持严格的科学透明度，本文明确界定当前实证结论的四项能力边界与效度威胁：

1. **单一生成模型外部效度边界（External Validity across Generators）**：虽然 Study III Stage 3 严格执行了跨家族双盲评测（`deepseek-chat` 生成 $\times$ 跨家族 Google Gemini 裁判模型［低思考预算档］），但整个 Stage 3 主轨（含 `Stage 3a` `n = 20` 冒烟试跑与 `Stage 3b` `n = 100` 正式确证）仅覆盖单一开源生态主力生成模型 `deepseek-chat`。不同基座模型对空尾 RLHF 反弹的剧烈程度及对短口语寄存器的敏感度可能存在差异，跨多生成器家族（如 Claude、Qwen、Llama 系列）的平行 `n = 100` 复现留作后续扩展基准。
2. **输入轨迹固有极性与「涌现」概念的严格学术界定（Construct Validity of Emergence）**：`Stage 3b` 中 Track A 与 Track B 的 80 轮输入历史在构建时代表了两种具有天然说话姿态差异的真实日常对话流（温和捧场 vs 直率接茬，见表 3.1）。因此，`S3-1`（`70.13%` / 双触发 `91.67%`）严格证明的是：**系统无需任何人工性格标签、无需人工编写规则或挑选代表句，即可从原始异质交互记录中自主聚类、无损蒸馏并跨场景复现可被第三方准确归因的个体行为特征**；它并非声称能从两条完全同质、毫无性格特征的空白机械问答中“无中生有”地凭空捏造人格差异。
3. **混合定型架构（`Auto-Adj v2 + τ_high`）的纵向线上确证待补（Prospective Longitudinal Validation）**：第 5 节锁定的混合 C2 定型契约系由 `Stage 3b` 中 `AutoAdj` 的低僵硬优势（`32.0%` vs 空尾 `71.3%`）与触发态高区分度（`91.67%`）通过严谨因果归因合成推导得出，并已通过 `717 / 717` 工程回归验证；但该混合体相对纯 `AutoAdj` 在数千轮真实用户纵向交互中的端到端边际胜率增益，仍需通过下一阶段多用户长期线上对照实验加以直接量化。
4. **静态反谄媚惩罚与脆弱时刻真诚共情的边界（Sycophancy vs. Vulnerable Empathy Trade-off）**：当前 `M3` 反谄媚算子仅依据回复侧 `z_style` 在讨好轴 $\mathbf{v}_{\text{syc}}$ 上的几何投影施加静态剥离与检索软惩罚（`-0.20`）。虽然在正常探讨与日常摩擦中实现了 `0.00%` Top-2 谄媚污染与 `14.29%` 低礼貌误伤，但当用户遭遇真实重大挫折或处于高度脆弱倾诉态时，温暖托底安抚与无原则迎合在单句表层语调上存在局部交叠。未来工作将利用三头架构已就绪的正交优势，引入基于 `(z_prag(q), z_style^wht(a))` 的**情境脆弱度条件门控 $g_{\text{vuln}}(q)$**：

$$g_{\text{vuln}}(q) = \sigma\!\left(\frac{\left\langle \mathbf{z}_{\text{prag}}(q),\; \mathbf{u}_{\text{support}} \right\rangle - \tau_v}{0.08}\right), \quad \text{Penalty}(q, a) = \lambda_{\text{syc}}\big(1 - 0.75\,g_{\text{vuln}}(q)\big)\max\!\Big(0,\; \left\langle \mathbf{z}_{\text{style}}^{\text{wht}}(a),\; \mathbf{v}_{\text{syc}} \right\rangle\Big)$$

通过仅耗时微秒级的 32D 语用点积动态识别用户真实情感托底需求，在脆弱求助态自动豁免安抚惩罚、在观点争辩与试探迎合态满额拦截谄媚，实现长期陪伴智能体「既有温度、又有风骨」的数学闭环。

## 参考文献（References）

1. Assran, M., Duval, Q., Misra, I., Bojanowski, P., Vincent, P., Rabbat, M., LeCun, Y., & Ballas, N. (2023). Self-Supervised Learning from Images with a Joint-Embedding Predictive Architecture (I-JEPA). *Proceedings of CVPR 2023*, 15619–15629.
2. Bardes, A., Ponce, J., & LeCun, Y. (2022). VICReg: Variance-Invariance-Covariance Regularization for Self-Supervised Learning. *Proceedings of ICLR 2022*.
3. Belrose, N., Schneider-Joseph, D., Ravfogel, S., Cotterell, R., Raff, E., & Biderman, S. (2023). LEACE: Perfect Linear Concept Erasure in Closed Form. *Advances in Neural Information Processing Systems (NeurIPS 2023)*, 36, 66032–66063.
4. Benjamini, Y., & Hochberg, Y. (1995). Controlling the False Discovery Rate: A Practical and Powerful Approach to Multiple Testing. *Journal of the Royal Statistical Society: Series B*, 57(1), 289–300.
5. Chen, Y., Fan, W., Xing, X., et al. (2022). CPED: A Large-Scale Chinese Personalized and Emotional Dialogue Dataset for Conversational AI. *arXiv preprint arXiv:2205.14727*.
6. Cormack, G. V., Clarke, C. L. A., & Buettcher, S. (2009). Reciprocal Rank Fusion Outperforms Condorcet and Individual Rank Learning Methods. *Proceedings of ACM SIGIR 2009*, 758–759.
7. Ethayarajh, K. (2019). How Contextual are Contextualized Word Representations? Comparing the Geometry of BERT, ELMo, and GPT-2 Embeddings. *Proceedings of EMNLP-IJCNLP 2019*, 55–65.
8. Fleeson, W., & Jayawickreme, E. (2015). Whole Trait Theory. *Journal of Research in Personality*, 56, 82–92.
9. Khosla, P., Teterwak, P., Wang, C., Sarna, A., Tian, Y., Isola, P., Maschinot, A., Liu, C., & Krishnan, D. (2020). Supervised Contrastive Learning. *Advances in Neural Information Processing Systems (NeurIPS 2020)*, 33, 18661–18673.
10. Liu, S., Zheng, C., Demasi, O., Sabour, S., Li, Y., Yu, Z., Jiang, Y., & Huang, M. (2021). Towards Emotional Support Dialog Systems (`ESConv`). *Proceedings of ACL-IJCNLP 2021*, 3469–3483.
11. Maharana, A., Lee, D.-H., Tulyakov, S., Bansal, M., Barbieri, F., & Fang, Y. (2024). Evaluating Very Long-Term Conversational Memory of LLM Agents (`LoCoMo`). *Proceedings of ACL 2024*, 13851–13870.
12. McClelland, J. L., McNaughton, B. L., & O'Reilly, R. C. (1995). Why There Are Complementary Learning Systems in the Hippocampus and Neocortex: Insights from the Successes and Failures of Connectionist Models of Learning and Memory. *Psychological Review*, 102(3), 419–457.
13. Mischel, W., & Shoda, Y. (1995). A Cognitive-Affective System Theory of Personality: Reconceptualizing Situations, Dispositions, Dynamics, and Invariance in Personality Structure (CAPS). *Psychological Review*, 102(2), 246–268.
14. Perez, E., Ringer, S., Lukošiūtė, K., et al. (2023). Discovering Language Model Behaviors with Model-Written Evaluations (Sycophancy in RLHF Models). *Findings of ACL 2023*, 13387–13434.
15. Sharma, M., Tong, M., Korbak, T., et al. (2024). Towards Understanding Sycophancy in Language Models. *Proceedings of ICLR 2024*.
16. Su, J., Cao, J., Liu, W., & Ou, Y. (2021). Whitening Sentence Representations for Better Semantics and Faster Retrieval. *arXiv preprint arXiv:2103.15316*.
17. Tu, Q., Fan, S., Tian, Z., Shen, T., Shang, S., Gao, X., & Yan, R. (2024). CharacterEval: A Chinese Benchmark for Role-Playing Conversational Agent Evaluation. *Proceedings of ACL 2024*, 11836–11850.
18. Wang, L., Yang, N., Huang, X., Yang, L., Majumder, R., & Wei, F. (2024). Multilingual E5 Text Embeddings: A Technical Report. *arXiv preprint arXiv:2402.05672*.
19. Wang, X., Li, C., Zhao, J., & Yu, D. (2021). NaturalConv: A Chinese Dialogue Dataset Towards Multi-turn Topic-driven Conversation. *Proceedings of AAAI 2021*, 35(16), 14006–14014.
20. Wu, D., Wang, H., Yu, W., Zhang, Y., Chang, K.-W., & Yu, D. (2025). LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory. *Proceedings of ICLR 2025*.
