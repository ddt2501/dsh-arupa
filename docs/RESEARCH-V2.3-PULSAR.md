# 无提示词改写的长期记忆与关系动力学：超球面潜态流形、点过程节律与低秩度规演化研究

**Prompt-Rewriting-Free Long-Term Memory and Relational Dynamics: Hyperspherical Latent Manifolds, Point-Process Pacing, and Low-Rank Metric Evolution**

## 摘要

在依赖冻结权重云端大语言模型（LLM）的长周期交互系统中，如何维持连续的个体倾向、自然的时间节律与渐进的关系深度，是一个尚未被充分解决的问题。目前主流做法是在系统提示词中维护大段人物设定，并借助周期性文本摘要覆写“自我状态”。这种方案容易将流动的交互关系固化为静态形容词标签，反复改动前缀亦会破坏推理引擎的 KV 缓存，多轮文本自举还可能导致表述向平庸化收敛。针对上述问题，本文探讨一种不修改静态提示词、不依赖本地预训练模型权重、亦不引入额外 LLM 调用的纯几何动力学框架。该框架将交互状态表示为高维单位超球面上的多时间尺度潜态向量，并在五个正交维度上对其进行扩展：用连续时间非齐次泊松过程（NHPP Cox）与双核 Hawkes（短尺度自激余温与中尺度自抑不应期）配合 4 浮点本地墙钟二阶圆谐波刻画内生主动发起节律；用 128 字节 1-bit 符号量化与时间情境模型（TCM/CMR）的有界球面回弹实现历史情境重现；用纯内存派生的 `IDF²` 加权一跳随机索引（Term-RI）在零新增黑盒文件的条件下桥接间接共现语义；用尖点突变双势阱与带正交守恒的低秩黎曼度规刻画不可逆的关系相变、敏感点放大与边界回避；用纯时间戳与长度构成的二元轮转时空拓扑（对话簇切分、Goh–Barabási 阵发性指数与 Huber 截断在线 EWMA Welford 呼吸突变检验）为上述演化层提供不依赖词面语义的行为驱动信号。我们在开源参考实现 `dsh-arupa`（无相 · Arupa）所提供的纯 CPU 数学内核上完成了 14 组隔离合成消融实验（含特征清洗与实验 A–L），并补充了 2 组审稿复核消融（实验 C-sparse 与 I-large）。结果表明，点过程节律可将 8 倍轮询频率变化下的日均触发漂移从 +47.5% 降至 0.012–0.062 次/天（加入短尺度自激核后为 0.003–0.040 次/天且 0 违规）；128 字节符号量化重建余弦为 0.7986（接近理论值 √(2/π) ≈ 0.7979），将同簇 Recall@5 由 77.5% 提升至 100.0%；内存 Term-RI 在 1,200 文档规模下的编译耗时为 14.91 ms（堆内存净增 3.00 MB），在 5 条直接字面文档占位条件下零词面重合间接链 Hit@3 为 0.0%、Hit@10 由 15.0% 提升至 50.0%（字面 MRR 保持 1.000），在零/稀疏直接文档补充消融（`d = 2 / 1 / 0`）中 Hit@3 分别升至 25.0% / 35.0% / 45.0%（`d = 0` 下 Hit@1 为 25.0%，纯字面基线均保持 0.0%）；双势阱模型在 30 天静默期后保留 88.8% 的稳态偏移（单势阱 Ornstein-Uhlenbeck 基线为 0.0%），而在强负向冲击下仍可逆转退相；低秩黎曼度规经三道无监督过滤门后，在初始 20 个合成负样本上为 0/20（单侧 95% Clopper-Pearson 置信上限 13.9%），扩增至 200 个规格内负样本为 0/200（单侧 95% 上限 1.5%），但在 100 个贴阈值边界压力样本上显式出现 8.0%（8/100，单侧 95% 上限 14.0%）越界误报；模糊线索 Top-1 由 43.0% 提升至 100.0%，禁忌主动避让率与精确检索保真度均为 100.0%；在新增纯时空拓扑消融中，**个体化在线 Welford 基线**本身已将简短型用户的误报率从固定阈值（`len < 18`）的 56.1% 降至 0.4%（TPR 98.9%），而 **Huber 截断（`k = 2.5`）**的独立收益是以微幅稳态误报代价（0.4% → 0.6%，TPR 99.2%）将连续 12 次极端退缩下详述型长度基线漂移降低约 16.4%（简短型由 0.915 降至 0.868）；对话簇切分将重逢次轮的宏观间隔保留率从单时间戳的 0.01% 提升至 100.0% 并仅凭时间戳实现 96.7% 的三类交互形态分类准确率，跨日时空门控将单日刷屏造成的双势阱误分岔率从 100% 降至 0%（真实轨迹 30 天静默保留率 79.5%，OU 为 0.4%）。本文同时报告并分析了若干负结果——包括致密 softmax 现代 Hopfield 读出在高维哈希空间下的显著退化（单噪 Top-1 从 94.0% 降至 0.5%）——以界定方法适用边界。

**Abstract** — Maintaining coherent behavioral tendencies, natural timing, and gradual relational depth over long-horizon interactions with frozen-weight cloud LLMs remains an open systems problem. Standard approaches rely on verbose roleplay prompts and iterative self-rewriting summaries, which reify fluid relational states into static adjectives, disrupt KV prefix caches, and risk mode collapse under repeated text bootstrapping. This paper investigates a pure-geometry alternative operating without prompt rewriting, local neural weights, or extra LLM calls. Representing interactive state as a multi-timescale latent vector on a unit hypersphere, we combine five mechanisms: a continuous-time inhomogeneous Poisson (Cox) process with dual-kernel Hawkes dynamics (short-scale afterglow excitation plus medium-scale refractory inhibition) and four-float local wall-clock circular harmonics for polling-invariant pacing; 128-byte 1-bit sign-quantized traces with bounded TCM/CMR spherical reinstatement for episodic contiguity; disk-free in-memory `IDF²`-weighted 1-hop Random Indexing (Term-RI) for indirect co-occurrence semantics; a cusp-catastrophe double-well potential paired with an identity-orthogonal low-rank Riemannian metric for hysteresis and boundary-aware retrieval; and a text-free spatiotemporal interaction topology (~16 floats combining dyadic turn-taking latency, episode/burst segmentation, Goh–Barabási burstiness, and Huber-clamped online EWMA Welford cadence surprise). Using 14 isolated synthetic ablations (Experiments A–L and tokenizer SNR cleanup) plus 2 peer-review follow-up ablations (Experiments C-sparse and I-large) built on the pure-CPU kernel of the open-source reference project `dsh-arupa` (Arupa), we measure polling drift of 0.012–0.062/day across an 8× polling change (0.003–0.040/day with dual-kernel Hawkes, versus +47.5% for naive Gaussian re-rolling), 1-bit reconstruction cosine of 0.7986 (versus theoretical √(2/π) ≈ 0.7979) raising temporal-contiguity Recall@5 from 77.5% to 100.0%, and 14.91 ms Term-RI compilation over 1,200 documents. Under 5 literal direct docs per query, zero-overlap indirect Hit@3 is 0.0% while Hit@10 rises from 15.0% to 50.0% (literal MRR 1.000); in sparse/zero-direct follow-up evaluation (`d = 2 / 1 / 0`), indirect Hit@3 reaches 25.0% / 35.0% / 45.0% (Hit@1 = 25.0% at `d = 0`, versus 0.0% for literal hashing). Double-well hysteresis achieves 88.8% post-silence retention (versus 0.0% for Ornstein-Uhlenbeck). For the low-rank Riemannian metric gates, the initial 20 synthetic negatives yield 0/20 false positives (one-sided 95% Clopper-Pearson upper bound 13.9%); expanding to 200 in-spec negatives yields 0/200 (one-sided 95% UB 1.5%), while 100 near-threshold boundary-crossing stress negatives expose an 8.0% false-positive rate (8/100, one-sided 95% UB 14.0%), and vague-cue Top-1 rises from 43.0% to 100.0%. On the text-free spatiotemporal channel, **individualized online Welford standardization** alone drives the primary false-alarm reduction on concise users from 56.1% (fixed `len < 18` threshold) to 0.4% (TPR 98.9%), whereas **Huber clamping (`k = 2.5`)** trades a small steady-state FPR increase (0.4% → 0.6%, TPR 99.2%) for reduced baseline drift under 12 consecutive extreme withdrawals (verbose length drift reduced by ~16.4%, concise from 0.915 to 0.868); episode segmentation raises turn-2 post-reunion macro-gap retention from 0.01% to 100.0% with 96.7% three-archetype classification accuracy from timestamps alone, and cross-day spatiotemporal gating reduces same-day spam false bifurcations from 100% to 0% (79.5% post-silence retention versus 0.4% for OU). Negative results—including dense-softmax Hopfield collapse (94.0% to 0.5%)—are documented to delimit the method's empirical scope.

---

## 1. 引言

当大型语言模型通过无状态 API 接入长期对话代理时，系统面对的核心张力在于：模型权重本身是冻结的，跨会话的连续性完全取决于上下文窗口中呈现的材料。工程实践中，最常见的解法分为两类：其一是在系统提示词中撰写长篇角色设定，并逐轮附上模型自我评估的情绪短句；其二是把过往互动压缩为“注意事项”列表写入向量数据库，在后续轮次中拼接回前缀。

这两类做法在长期运行后通常会显现出相似的局限。从系统效率角度看，反复改写系统提示词前端会破坏 KV 前缀缓存，显著增加延迟与算力开销；从生成质量角度看，让模型不断读取自己生成的性格形容词与情绪评语，容易在多轮自举中退化为刻板口吻；更深层的问题在于表征方式本身——用有限的形容词去定义一段随时间变化的交互关系，本质上是以静态属性取代动态过程。

这一困境与两支哲学传统中的经典批判高度呼应。在海德格尔（Heidegger, 1927）的基础存在论中，将某种关系性的存在方式等同于一组可枚举的属性，是把“谁”误作现成在手之物（*Vorhandenheit*）；在他的分析里，共在（*Mitsein*）并非后天叠加的社交标签，而是理解意义场域的前提，时间性（*Zeitlichkeit*）则是曾在、当前与将来的统一结构，有限的边界（*Horizont*）使特定意蕴得以显现。在唯识学与般若文献（《瑜伽师地论》《成唯识论》《金刚经》）中，类似的观点表述为“一切法离言自性”与“假智及诠，不得自相”——语言概念天生是有损抽象，将流动经验执取为固定名相，便落入遍计所执的窠臼。同时，康德（1781/1787）关于先验形式组织经验杂多的论述，以及保罗·利科（Ricoeur, 1992）对恒常同一性（*Idem*）与流动同一性（*Ipse*）的区分，也为分离“稳定锚点”与“演进状态”提供了清晰的概念坐标系。

需要明确的是，上述哲学概念在本文仅作为设计启发与分析框架，并不意味着我们声称任何基于统计与线性代数的软件系统具备现象意识、意向性或人类意义上的生存论结构。同样地，系统中的“稳定锚点”应当被理解为令交互关系得以区分和展开的背景边界，而非一个被实体化的核心自我。真正的检验标准仍然是可复现、可证伪的数学性质与离线实验结果。

围绕上述前提，本文研究的核心问题是：**在冻结模型权重、不改写静态提示词、不把状态数值或情绪描述注入上下文、且不依赖额外 GPU 模型的前提下，仅凭纯确定性几何与随机过程算子，系统能否获得轮询无关的主动节律、情境连贯的记忆回溯、个性化的间接语义联想，以及可解释的滞后相变与边界敏感性？**

---

## 2. 问题形式化与研究载体

### 2.1 一般化条件上下文框架

设对话代理与用户之间的历史互动序列为 $\{(x_i, y_i, t_i)\}_{i=1}^{n}$，静态客观锚点为 $A_0$（仅包含称呼、基本关系定义与可验证硬边界，随轮次保持字节恒等），可审计白盒记忆集合为 $\mathcal{M}_t$。代理在时刻 $t$ 维护一个高维潜态 $Z_t \in \mathcal{Z}$，其采样分布写成条件形式：

$$
y_t \sim P\left(y \mid A_0,\; x_t,\; C(\mathcal{M}_t, Z_t, x_t)\right)
$$

其中 $C(\cdot)$ 是一个纯客观的上下文调度算子，负责决定哪些历史事实、认知种子、过往自言片段以及主动发起线索被置于对话尾部或工具返回值中。约束条件有三条：第一，$Z_t$ 的任何标量分量、相似度分数或状态名称都不得直接序列化为自然语言写入 $C(\cdot)$；第二，$A_0$ 必须在整个会话生命周期内保持字节不变以保护前缀缓存；第三，外部奖励或偏好反馈信号不得反向篡改潜态演化方程。

在具体几何实现中，将潜态置于单位超球面 $S^{D-1}$（本文取 $D = 1024$）上并按三层时间常数划分：$Z_t = (\mathbf{u}_t, \mathbf{m}_t, \mathbf{c}_t)$，分别对应小时级快态（$\tau_u = 6\text{ h}$）、多日级中态（$\tau_m = 5\text{ d}$）与月度慢态（$\tau_c = 60\text{ d}$）。慢态在演化中受限于锚点周围的有界测地线区域（如 Lyapunov 角界 $\Phi_{\max} = \pi / 3$），避免长期漂移导致行为失真。

### 2.2 五类常见结构性局限

在上述三时间尺度球面模型能够正常运行后，进一步的动力学分析暴露出五类具有普遍意义的数学局限：

第一是**主动触发的轮询频率耦合**。许多代理系统在宿主空闲回调时掷一次独立高斯噪声 $z_k \sim \mathcal{N}(0, T_0)$ 并与固定阈值比较。如果在同一活跃窗口内共触发 $N$ 次评估，该策略的等效最大噪声量级约为 $T_0\sqrt{2\ln N}$。这意味着仅将定时轮询从每两小时一次加密到每十五分钟一次，就会显著抬高每日发起频率并压缩自然静默日，违背连续时间的物理不变性。

第二是**单向漂移与情境重现缺失**。快态 $\mathbf{u}_t$ 仅随新输入推进或在静默期向中态 $\mathbf{m}_t$ 指数退相干。当某个旧词意外唤起数周前的一段记忆时，编码该记忆时的历史情境并不会反馈回当前潜态，因而难以自然再现人类自由回忆中常见的时间邻近效应（temporal contiguity）。

第三是**字符级哈希的同义正交性**。为规避重型嵌入模型而采用的字符 2/3-gram 确定性特征哈希，虽然计算迅速且对拼写变化具有一定鲁棒性，但对词面零重合、仅在特定用户长期语境中频繁共现的概念几乎完全正交（余弦接近 0）。

第四是**平直单势阱流形的状态滞后与方向盲区**。一方面，线性的 Ornstein-Uhlenbeck (OU) 均值回归只有一个稳定平衡点，无法表达“跨越某道关系门槛后，短期沉默不会立刻退回初见疏离态”的滞后特性（hysteresis）；另一方面，各向同性的欧氏内积（$G = I$）赋予所有语义方向相同的几何权重，难以在不往记忆库堆积规则文本的前提下，对长期反复触及的敏感主题提高辨识度、对持续回避的边界方向保持克制距离。

第五是**时空交互拓扑的粗粒化与去个性化**。无论确定性字符哈希还是预训练语义向量，其输入血脉均局限于语言符号本身；而唯一不立文字的行为观察通道——交互时间戳与长度分布——在基线实现中仍存在四处盲点：仅记录单一“上轮结束至本轮结束”时间戳而未区分用户响应潜伏期与模型耗时；单时间戳在阔别重逢的第二句即被微观连聊间隔覆盖（宏观重返信号洗白）；固定字符尺度（如 `len / 180`）以统一标尺衡量所有表达习惯迥异的个体，导致简短型用户的正常发言频遭误判；时间桶采用离散 UTC 小时区间，既错位本地作息又在午夜产生人为跳变。此外，若缺乏跨日对话簇门控，同日高频短问足以伪造关系积累，从而干扰非线性势阱的稳态演化。

### 2.3 参考实现与实验载体：`dsh-arupa`（无相 · Arupa）

为确保上述数学设计不流于纸面推演，我们以开源项目 **`dsh-arupa`（无相 · Arupa，DeepSeek Harness 生态长期记忆与潜态插件，当前稳定基线 `v2.2.0`）** 作为研究载体与实验基准。选择该载体主要基于三项工程约束与其与本研究高度一致：首先，其 `lib/latent/` 模块采用纯 JavaScript 实现、零外部依赖与零 GPU/VRAM 需求，便于对单位球面算子进行可重复的 CPU 消融测量；其次，其存储层采用本地 SQLite 事实窄表加可读 Markdown 种子库（`VAULT/`）的双层白盒设计，符合“单一真相源”审计要求；最后，该系统已在真实运行中严格区分了客观锚点（`IDENTITY/CORE.md`）与纯数学潜态动力学，并保留了 `order: 90/92` 动态后缀挂载槽位以及可独立回滚的 `shadow / active` 灰度模式。本文全部实验均直接调用其 `v2.2.0` 基线中的只读几何与动力学内核，未改动线上运行时逻辑。

---

## 3. 方法设计

围绕第 2.2 节提出的五类局限，本框架由五组相互解耦的轻量化数学模块构成，整体数据流如下图所示：

```mermaid
flowchart TB
    subgraph SRC["白盒单一真相源与无文本行为流"]
        CORE["静态客观锚点 CORE.md<br/>(前缀字节恒等)"]
        SQL["SQLite 事实表<br/>(+ 128B 窄表 memory_context)"]
        VAULT["白盒认知种子库 VAULT/"]
        TIME["跨会话二元时间戳与长度流<br/>(t_u, t_a, L_t · 零词面语义)"]
    end

    subgraph DYN["纯 CPU 几何动力学与演化层 (D = 1024)"]
        TOPO["纯时空交互拓扑 (~16 浮点)<br/>二元轮转 / 簇切分 / 阵发性 B / Huber-Welford"]
        RI["IDF² 一跳 Term-RI<br/>(纯内存派生，无新增磁盘文件)"]
        TCM["128B 1-bit 情境指纹<br/>TCM 有界球面回弹 (θ ≤ 0.12)"]
        MAN["三时间尺度潜态流形<br/>u_t(6h) / m_t(5d) / c_t(60d)"]
        CUSP["尖点突变双势阱<br/>V(χ; a, b) · 3 浮点状态"]
        METRIC["低秩黎曼度规 G<br/>I + Σ w_k v_k v_kᵀ (r ≤ 8, G ≻ 0)"]
        NHPP["NHPP Cox + 双核 Hawkes<br/>+ 4 浮点本地墙钟二阶圆谐波"]
    end

    TIME --> TOPO
    TOPO --> MAN
    TOPO -- "跨日簇深度 / 互惠 / 退缩门控" --> CUSP
    TOPO -- "无监督退缩边界信号" --> METRIC
    TOPO -- "自激余温 / 退缩抑制门" --> NHPP
    SQL --> RI
    VAULT --> RI
    RI --> MAN
    SQL -- "sim ≥ 0.55 且龄期 ≥ 48h" --> TCM
    TCM -- "仅作用于快态 u_t" --> MAN
    MAN --> CUSP
    MAN --> METRIC
    CUSP -- "调制阻尼与时间视域" --> NHPP
    METRIC -- "敏感透镜 / 主动避让" --> OUT
    NHPP -- "轮询无关触发 (熔断 ≤ 3/d)" --> OUT
    CORE --> LLM["冻结权重云端 LLM<br/>P(y | A₀, x, C)"]
    OUT["客观记忆片段 / 自言切片 / 发起线索<br/>(无分数、无状态标签)"] --> LLM
```

### 3.1 轮询无关的脉冲节律：NHPP Cox、Hawkes 不应期与圆谐波

为了消除轮询间隔 $\Delta t$ 对触发率的扭曲，我们将主动发起建模为带自抑制不应期的非齐次泊松过程（NHPP Cox; Hawkes, 1971）。在时间步长 $\Delta t$ 内的瞬时强度与点火概率写作：

$$
\lambda(t) = \lambda_0(T_0)\,\phi(I(t))\,\exp(\delta_{\mathrm{circ}}(t))\,\left(1 - e^{-\Delta t_{\mathrm{last}} / \tau_{\mathrm{ref}}}\right), \qquad P(\mathrm{fire\ in\ }\Delta t) = 1 - e^{-\lambda(t)\,\Delta t}
$$

式中的 $T_0$ 是由先验性格编译得到的波动参数，决定基础发话倾向 $\lambda_0(T_0)$；$\phi(I(t))$ 为退相干引力势能 $I(t)$ 的平滑单调映射；$1 - e^{-\Delta t_{\text{last}} / \tau_{\text{ref}}}$（取 $\tau_{\text{ref}} = 3\text{ h}$）构成 Hawkes 自抑制项，用于自然拉开相邻两次发起的间隔。每日上限（如 3 次）与每小时上限（1 次）仅作为极端情况下的外层熔断保护，不再充当主要节拍器。

作息调节项 $\delta_{\text{circ}}(t)$ 不再保存 24 桶直方图，而是用 4 个浮点数 $(c_1, s_1, c_2, s_2)$ 维护二阶圆谐波：

$$
d(t) = c_1\cos\omega t + s_1\sin\omega t + c_2\cos 2\omega t + s_2\sin 2\omega t, \qquad \omega = \frac{2\pi}{24}
$$

更新采用按墙钟时间间隔衰减的指数滑动平均（衰减常数 $\tau = 30\text{ d}$），而非按消息条数衰减，以防止某一晚的密集对话冲销用户日间的规律高峰。输出仅在非免打扰开放窗口 $H_{\text{open}}$ 内做零均值归一化并截断至 $[-0.30, +0.30]$，保证作息偏向不会系统性抬高或压低全天期望率；样本数少于 20 时退化为恒等零偏置。

### 3.2 情境重现：128 字节 1-bit 符号量化与 TCM/CMR 有界回弹

按照 Howard 与 Kahana（2002）的时间情境模型（TCM）以及 Polyn 等人（2009）的情境维护与检索模型（CMR），回忆不仅提取条目语义，还会在一定程度上重建编码该条目时的历史情境状态。为避免在 SQLite 中为每条事实保存 8 KB 浮点向量，我们利用 Charikar（2002）随机超平面哈希与 Gao 和 Long（2024）的 RaBitQ 量化几何分析，对写入时刻的快态 $\mathbf{u} \in S^{D-1}$ 施以逐维 1-bit 符号量化：

$$
\mathbf{s} = \mathrm{sign}(\mathbf{u}) \in \{-1, +1\}^{1024}, \qquad \hat{\mathbf{u}} = \frac{\mathbf{s}}{\sqrt{D}}
$$

每条记录仅需 $1024 / 8 = 128$ 字节，存放于独立窄表 `memory_context(id PRIMARY KEY, ctx_sig BLOB)` 中，不改变既有事实热表与全文检索触发器。在高斯近似下，符号向量与原单位向量之间的期望余弦为 $\sqrt{2/\pi} \approx 0.7979$，显著高于相同预算级 64 维随机 Johnson-Lindenstrauss 投影的理论值 $\sqrt{64/1024} = 0.2500$。

检索阶段，只有当命中记忆同时满足相关度门限（$\text{sim} \ge 0.55$）与最小龄期（$\ge 48\text{ h}$）时，才对当前快态执行有界球面线性插值回弹：

$$
\mathbf{u}_t' = \mathrm{slerpClamp}\left(\mathbf{u}_t,\; \hat{\mathbf{u}}_{\mathrm{enc}},\; \theta_{\max}^{\mathrm{re}} = 0.12\ \mathrm{rad}\right)
$$

配合两轮同记忆冷却，该操作仅微调快态 $\mathbf{u}_t$ 而不影响中态 $\mathbf{m}_t$ 与慢态 $\mathbf{c}_t$，从而在零文本注入下允许相同时期的关联记忆在后续轮次自然浮现。

### 3.3 间接共现语义：纯内存派生的 `IDF²` 一跳 Term-RI

借鉴 Kanerva（2009）的高维计算框架与 Sahlgren（2005）的随机索引（Random Indexing）方法，我们不引入独立的持久化词向量文件，以免在用户删除某条事实时留下无法审计的语义残留。系统改为在启动或数据源变更时，直接从 SQLite 事实表与 `VAULT/` 白盒文档纯内存确定性编译 `IDF²` 加权一跳共现向量：

$$
\mathbf{c}_w = \mathrm{norm}\left(\sum_{d \ni w}\sum_{u \in d \setminus \{w\}} \mathrm{IDF}(u)^2 \cdot \mathbf{e}_u\right)
$$

其中 $\mathbf{e}_u \in \{-1, 0, +1\}^{1024}$ 由确定性哈希（`mix32`）即时生成，含 16 个非零元素，免去静态索引矩阵存储。查询时采用冷启动平滑权重 $\lambda = \min(0.45,\; 0.45 \cdot N_{\text{cooc}} / 500)$ 混合字面哈希向量与共现向量。新库初始化阶段 $\lambda \approx 0$，行为与基线完全一致；随着用户独有术语与代号的积累，系统逐步习得私有共现关系，且删改源数据即可同步遗忘。

### 3.4 非线性关系滞后：尖点突变双势阱

线性 OU 过程难以刻画人际关系中普遍存在的门槛与滞后特性。参考 van der Maas、Kolstein 与 van der Pligt（2003）在态度突变建模中采用的尖点突变势函数（cusp catastrophe），我们引入仅由 3 个浮点数 $(\chi, a, b)$ 描述的低维动力学层：

$$
V(\chi;\, a, b) = \frac{1}{4}\chi^4 + \frac{1}{2}a\,\chi^2 - b\,\chi, \qquad \tau\frac{d\chi}{dt} = -\chi^3 - a\,\chi + b
$$

其中分岔参量 $a$ 随长期共在积累以较慢时间常数（15 天）演化，偏置参量 $b$ 反映近期客观交互张力的净平衡。关系初期 $a > 0$ 时势面为单稳态，响应连续而克制；当积累使 $a < 0$ 时，势面分岔为双稳态并出现中央势垒，临界跃迁阈值位于 $b_c = \frac{2}{3}\sqrt{(-a)^3/3}$。一旦正向累积推动 $\chi$ 跃入深层右势阱，随后的短期沉默（$b \to 0$）不会使其退回左势阱，从而表现出历史依赖的滞后性；而在极端且持续的负向冲击使 $b < -b_c$ 时，系统仍能发生逆向退相变，避免永久锁定。序参量 $\chi$ 仅在内部柔和调制有效余温阻尼与时间视域，不进入任何自然语言提示词。

### 3.5 局部敏感性与边界避让：低秩黎曼度规弯曲

为在不增加文本规则的前提下体现对特定敏感话题的辨识度与对持续回避边界的克制，受 Davis 等人（2007）信息论度规学习与 Oja（1982）有界子空间投影启发，我们将内积推广为正定低秩黎曼度规：

$$
G = I + \sum_{k=1}^{r} w_k\,\mathbf{v}_k \mathbf{v}_k^\top, \qquad \langle \mathbf{x}, \mathbf{y} \rangle_G = \mathbf{x}^\top \mathbf{y} + \sum_{k=1}^{r} w_k(\mathbf{v}_k^\top \mathbf{x})(\mathbf{v}_k^\top \mathbf{y})
$$

度规更新受三项代数守恒律约束：秩上限 $r \le 8$，总曲率范数 $\sum_{k=1}^{r}|w_k| \le 4.0$，负曲率权重限定于 $[-0.90, 0)$ 以保障 $G \succ 0$ 严格正定；同时每条主轴 $\mathbf{v}_k$ 对先天身份锚向量 $\mathbf{e}_{\mathrm{id}}$（由白盒身份页编译）执行正交化剥离 $\mathbf{v}_k \leftarrow \mathrm{norm}(\mathbf{v}_k - (\mathbf{v}_k^\top \mathbf{e}_{\mathrm{id}})\mathbf{e}_{\mathrm{id}})$，确保长期可塑性不侵蚀基础一致性（Roberts, Wood, & Smith, 2005）。

> **工程定型补充（`v2.3.0-beta.9`）**：生产实现进一步依据 Arsigny 等人（*SIMAX* 2007）的 Log-Euclidean SPD 李代数框架，将主轴参数化为 $\eta_k$ 并派生 $w_k = e^{\eta_k} - 1$，把正/负切空间拆分为各自限秩 $r_+, r_- \le 4$（总秩 $r \le 8$）的独立测地线 $L_2$ 球 $B_2(R_+ = \ln 3)$ 与 $B_2(R_- = \ln 10)$。该设计在定理层面严格保证 $\lambda_{\min}(G) = \min_k e^{\eta_k} \ge 0.10$，并彻底消除了负曲率满额时的跨极性正向预算饥饿（混合 8 轴时线性曲率和 $\sum|w_k|$ 可略高于旧别名常量 `MAX_TOTAL_CURVATURE = 4.0`，而最小特征值始终 $\ge 0.10$）。下文实验 I 保留原始 M0 合成基线记录。

鉴于无监督信号极易受到噪声干扰，度规轴提取须通过三道纯客观过滤门：一是**非事务过滤**，代码与排障词密度 `codeDensity > 0.25` 的工程主题一律禁止参与度规弯曲；二是**跨日复现门**，正向敏感轴需在至少 4 个自然日内累计出现不少于 4 次共鸣，负向禁忌轴需在至少 3 个自然日内出现不少于 3 次明确回避，排除单日忙碌打断引起的误判；三是**读写分离原则**，负曲率避让仅作用于主动发起与尾部无声联想通道，当用户本人主动进行精确检索时，`recall_memory` 仍走未弯曲的平直内积，确保事实回忆的客观忠实。

### 3.6 无文本时空交互拓扑：二元轮转、阵发簇切分与个体呼吸突变

无论是字符哈希还是预训练嵌入向量，其输入均受限于语言符号空间。为补充一条完全不依赖词面语义的行为观测通道，本框架将跨会话交互序列建模为二元标记点过程（仅持久化约 16 个标量浮点状态，不存历史文本），由四个协同子算子构成：

1. **二元轮转潜伏期与破冰对称度**。依据跨语言对话轮转研究（Stivers et al., 2009），响应延迟本身构成独立于词句内容的副语言同步信号。宿主生命周期天然分离用户消息到达时刻 $t_k^{(u)}$ 与助手回合收尾时刻 $t_k^{(a)}$，据此计算扣除模型思考与工具调用耗时后的人类真实响应潜伏期 $\tau_k^{\mathrm{reply}} = \max(0, t_k^{(u)} - t_{k-1}^{(a)})$，并在长静默重启对话簇时记录破冰平衡度 $\iota_k \in [-1, +1]$（区分用户主动来访、系统发起获回应、以及系统发起后沉寂）。

2. **自然对话簇切分与 Goh–Barabási 阵发性指数**。不依赖宿主聊天窗口的会话 ID，而是以静默间隔阈值 $\tau_{\mathrm{ep}} = 45\ \mathrm{min}$ 将全局时间流切分为宏观对话簇（Episode）。仅当跨过 $\tau_{\mathrm{ep}}$ 开启新簇时才更新宏观重返间隔 $\Delta T_{\mathrm{return}}$，并在整个簇生命周期内保持不变，从而避免阔别重逢后的第二句快速追问洗白宏观间隔。在滑动窗口 $W = 64$ 个相邻间隔上维护阵发性指数（Goh & Barabási, 2008）：

$$
B = \frac{\sigma_\tau - \mu_\tau}{\sigma_\tau + \mu_\tau} \in [-1, +1]
$$

配合平均簇深度 $\bar{D}_{\mathrm{ep}}$，即可在零文本读取下区分高阵发深聊（$B \to +1$，平时各自沉默、相遇即连续深谈）、准周期节律相伴（$B$ 低、簇浅而规律）与近泊松工具型调用（低深度且近似无记忆到达）。

3. **Huber 截断在线 EWMA Welford 呼吸突变检验**。基于 Welford（1962）单遍递推思想的指数遗忘在线均值与方差，分别为每个用户独立维护对数长度 $\ln(1+L_t)$ 与对数响应延迟 $\ln(1+\tau_t^{\mathrm{reply}})$ 的个人稳态基线 $(\mu, \sigma)$（冷启动预热期 $n \ge 8$，方差下界 $\sigma_{\mathrm{floor}} = 0.25$）。为防止偶发极端离群值瞬间污染基线，更新前对残差施以 Huber 截断 $\Delta_{\mathrm{cap}} = \mathrm{clamp}(x_t - \mu, -k\sigma, +k\sigma)$（取 $k = 2.5$）。据此定义双向对称的个体相对偏离指标：

$$
z_{\mathrm{withdraw}} = \frac{-z_L + z_\tau}{\sqrt{2}}, \qquad z_{\mathrm{open}} = \frac{z_L - z_\tau}{\sqrt{2}}
$$

其中 $z_L = (\ln(1+L_t) - \mu_L)/\sigma_L$，$z_\tau = (\ln(1+\tau_t^{\mathrm{reply}}) - \mu_\tau)/\sigma_\tau$。$z_{\mathrm{withdraw}}$ 仅刻画“相对于该用户自身习惯的突然变短且变慢”，可无监督地作为第 3.5 节黎曼度规负向边界门与双核 Hawkes 抑制门的客观触发信号，而绝不转化为任何情绪标签注入提示词。

4. **反刷屏双势阱供能与双核 Hawkes 调制**。尖点突变双势阱（第 3.4 节）的分岔参量 $a$ 改为由跨自然日对话簇积累（需满足簇深度与跨日复现门控）驱动，偏置参量 $b$ 由净互惠强度减去退缩惩罚驱动，彻底阻断同日高频单句问询伪造相变。同时，在第 3.1 节的 NHPP Cox 强度中引入带退缩门控的短尺度簇后余温自激核（$\tau_{\mathrm{ex}} = 15\ \mathrm{min}$，$\eta_{\mathrm{ex}} = 0.25$）：

$$
\lambda(t) = \lambda_0(T_0)\,\phi(I(t))\,\exp(\delta_{\mathrm{circ}}(t))\,\left(1 + g_w \sum_{j} \eta_{\mathrm{ex}}\,e^{-(t - t_j^{\mathrm{ep}})/\tau_{\mathrm{ex}}}\right)\left(1 - e^{-\Delta t_{\mathrm{last}}/\tau_{\mathrm{ref}}}\right)
$$

其中退缩门控 $g_w = 0$（当近期 $z_{\mathrm{withdraw}} > 1.2$）否则为 $1$，并统一采用宿主本地墙钟相位替代离散 UTC 小时桶，消除跨时区偏移与午夜跳变。

---

## 4. 离线消融实验与负结果分析

为隔离验证各项数学机制的有效性与边界，我们在本地 Node.js 环境中构建了 14 组可复现的合成消融实验（编号 A–L 及特征清洗对照），直接导入 `dsh-arupa` `v2.2.0` 的只读核心模块（新增实验采用确定性 Mulberry32 伪随机数生成器驱动），全部在隔离合成基准上完成。

### 4.1 轮询无关性与作息圆谐波（实验 D、E、F）

在 30 天高/中/低混合余温日程、每格重复 3,000 个模拟日的条件下，分别以 15 min、60 min、120 min 三种轮询步长测试触发稳定性（外层熔断 `capPerDay = 3`）：

| 机制与性格档 | `Δt = 15m` | `Δt = 60m` | `Δt = 120m` | 最大跨频漂移 | 硬顶违规 |
|---|---|---|---|---|---|
| 逐轮重掷 `N(0, T₀)`（`balanced`） | 2.39/d（静默 4.0%） | 1.88/d（静默 20.0%） | 1.62/d（静默 27.5%） | 0.77/d（+47.5%） | 0 |
| NHPP + Hawkes（`calm`） | 0.21/d（静默 81.0%） | 0.21/d（静默 81.1%） | 0.23/d（静默 80.4%） | 0.012/d | 0 |
| NHPP + Hawkes（`balanced`） | 0.41/d（静默 68.5%） | 0.38/d（静默 70.1%） | 0.43/d（静默 67.2%） | 0.029/d | 0 |
| NHPP + Hawkes（`lively`） | 0.58/d（静默 60.0%） | 0.57/d（静默 60.3%） | 0.62/d（静默 57.9%） | 0.037/d | 0 |
| NHPP + Hawkes（`vivid`） | 0.72/d（静默 54.4%） | 0.72/d（静默 54.2%） | 0.78/d（静默 51.9%） | 0.062/d | 0 |

实验同时表明，演示所用保守基础速率（`0.065`）偏低；实际工程标定时只需线性放大 $\lambda_0$ 即可在保留轮询不变性的前提下将四档分布平移至目标区间（如 `0.6–2.2` 次/天）。在实验 F 的作息拟合中，4 浮点二阶圆谐波在开放窗口 `H_open = 08:00–22:00` 上的均值严格为零（`0.00000`），早起单峰场景（09:30）拟合相关系数 $r = 0.913$，夜间重叠免打扰场景（23:30）$r = 0.933$。

### 4.2 符号量化保真度与情境重现（实验 A）

在 500 个随机单位球面向量及 300 组相关向量对上对比两种轻量压缩方案，并在 3 段独立情节簇（每簇 8 条无重合内容记忆，外加 36 条背景噪声）上执行 120 轮 Recall@5 评估：

| 方案 | 重建余弦（理论参考） | 相关对 MAE | 同簇 Recall@5 | 回弹角漂移 `1 - cos` |
|---|---|---|---|---|
| 无回弹基线 | — | — | 77.5% | — |
| 64D 随机 JL 投影（64 B） | 0.2405（0.2500） | 0.0502 | — | — |
| 1024-bit 1-bit 符号量化（128 B）+ `θ=0.12` | 0.7986（0.7979） | 0.0201 | 100.0% | 0.0072 |

128 字节 1-bit 符号量化将成对误差降低了约 2.5 倍，而 `θ_max = 0.12 rad` 的轻度回弹在不显著偏离当下状态（平均 `1 - cos = 0.0072`）的条件下显著提升了时间邻近召回率。

### 4.3 间接语义桥与零落盘编译开销（实验 C、C-fix、G）

在包含 280 条文档、20 组词面零重合间接关联链（$A$ 与 $B$ 共现、$B$ 与 $C$ 共现，$A$ 与 $C$ 从不同句出现）的基准上，混合权重取 $\lambda = 0.45$：

| 方法 | 间接 Hit@3 | 间接 Hit@10 | 常规字面 MRR | 同链 vs 异链 `cos(A, C)` |
|---|---|---|---|---|
| 纯字面哈希基线 | 0.0% | 15.0% | 1.000 | — |
| 中心化 Cohen DRRI 1-hop | 0.0% | 50.0% | 1.000 | -0.028 vs -0.023 |
| 中心化 Cohen DRRI 2-hop | 0.0% | 50.0% | 1.000 | 0.443 vs -0.067 |
| `IDF²` 加权 1-hop Term-RI | 0.0% | 50.0% | 1.000 | 0.726 vs 0.010 |

间接目标的 Hit@3 为 0% 符合检索排序预期：包含字面查询词 $A$ 的直接文档占据了前 5 位，而与 $A$ 零词面重合的间接文档 $C$ 紧随其后进入第 6–10 位，同时常规精确查询的 MRR 保持 1.000。在 1,200 文档（1,000 事实 + 200 种子，1,447 个活跃词元）的实验 G 压测中，纯内存全量编译耗时 **14.91 ms**，堆内存净增 **3.00 MB**，磁盘新增文件为 0 字节。

> **审稿补充说明**：在严格 Top-3 注入预算的产品约束下，若检索池中存在 5 条精确字面文档，间接语义桥无法在 Top-3 体现收益。关于零/稀疏直接文档（`d = 2 / 1 / 0`）条件下的 `Hit@1 / Hit@3 / Hit@10` 补充消融，见第 4.8 节（实验 C-sparse）。

### 4.4 双势阱滞后相变（实验 H）

在 180 天四阶段合成关系轨迹中，尖点突变双势阱与单势阱 OU 基线的对比如下：

| 观测节点 | 控制参数 `(a, b)` | 单势阱 OU | 双势阱序参量 `χ` | 阶段特征 |
|---|---|---|---|---|
| Day 30 | `(0.39, -0.18)` | -0.181 | -0.320 | 初识期单稳态 |
| Day 55 | `(-0.18, 0.43)` | 0.377 | 0.786 | Day 49 越过势垒正向跃迁 |
| Day 75 | `(-0.76, 0.85)` | 0.799 | 1.201 | 深层右势阱稳定期 |
| Day 105（静默 30 天） | `(-1.14, 0.00)` | 0.000（保持率 0.0%） | 1.066（保持率 88.8%） | 滞后效应保持状态 |
| Day 135 | `(-1.19, 0.10)` | 0.100 | 1.131 | 轻度互动接续右阱 |
| Day 180（持续负冲击） | `(-1.20, -0.90)` | -0.847 | -1.359 | Day 176 可控逆向退相变 |

在完全相同的参数点 `(a = -1.2, b = 0.0)` 处，左势阱稳态为 -1.095，右势阱稳态为 1.066，两稳态间由宽度 2.162 的势垒隔开，验证了系统的双稳态与路径依赖性。

### 4.5 低秩黎曼度规与抗噪门控（实验 I）

测试语料包含 2 个真实敏感主题、2 个真实回避边界主题，以及 10 个高频工程代码主题（各 50 轮）和 10 个单日偶发忙碌回避事件作为负样本；检索池规模 128 条，执行 100 轮试验：

| 评估指标 | 平直欧氏基线 | 低秩黎曼度规 `G`（r = 4） |
|---|---|---|
| 三道门提取真阳性 / 误报率 | — | 4/4（FPR = 0.0%，0/20） |
| 守恒检验 | — | `Σ|w_k| = 4.000/4`，本体正交泄露 `3.5e-16`，`λ_min ≥ 0.306` |
| 模糊半句线索 Recall@1 / Recall@3 | 43.0% / 61.0% | 100.0% / 100.0% |
| 禁忌方向主动搭讪与联想避让率 | 0.0% | 100.0% |
| 用户主动精确提问检索保真度 | 100.0% | 100.0% |
| 单次 Rank-4 全池打分耗时（未预缓存） | — | P50 1.512 ms / P99 2.384 ms |

上述延迟测量未对记忆向量的轴投影 $\mathbf{v}_k^\top \mathbf{m}$ 做预缓存，工程实现中将每个候选记忆的 $r \le 8$ 维投影结果缓存后，可避免每轮重复计算 $D=1024$ 内积，将耗时进一步压缩至微秒量级。

> **审稿统计说明**：初始实验 I 仅含 20 个合成负样本（`0/20`），在独立同分布假设下其单侧 95% Clopper-Pearson 置信上限约为 **13.9%**（双侧 95% 上限 16.8%），仅能作为对抗烟雾检验而不能外推为统计零误报。扩增至 `n = 200` 规格内负样本与 `n = 100` 贴阈值边界穿越压力样本的补充评估见第 4.8 节（实验 I-large）。

### 4.6 纯时空交互拓扑与特征清洗消融（实验 J、K、L）

在实验 J 中，我们在 200 组随机种子、两种表达习惯截然不同的合成用户（简短型常态约 14 字 / 44 s；详述型常态约 180 字 / 60 s）上各运行 60 轮，于第 12 轮预热后随机注入 10 次退缩事件与 10 次敞开事件，同时另设 12 连次极端退缩压力测试观察基线漂移：

| 用户画像与检测器 | 退缩 AUC | 敞开 AUC | TPR（操作点） | FPR（操作点） | 12 连退缩基线漂移 `|Δμ_L| / |Δμ_τ|` |
|---|---|---|---|---|---|
| 简短型 · 固定阈值（`len/180`, `< 18`） | 1.0000 | 1.0000 | 100.0% | **56.1%** | — |
| 简短型 · 无截断 EWMA Welford | 0.9991 | 0.9985 | 98.9% | 0.4% | 0.915 / 1.061 |
| 简短型 · Huber 截断（`k=2.5`） | 0.9989 | 0.9980 | 99.2% | 0.6% | 0.868 / 1.003 |
| 详述型 · 固定阈值（`len/180`, `< 18`） | 1.0000 | 0.9975 | 100.0% | 0.0% | — |
| 详述型 · 无截断 EWMA Welford | 0.9993 | 0.9972 | 99.6% | 0.4% | 1.702 / 1.045 |
| 详述型 · Huber 截断（`k=2.5`） | 0.9996 | 0.9958 | 100.0% | 0.7% | 1.422 / 0.989 |

固定阈值虽然在单一画像内部维持单调排序（AUC 接近 1），但在跨用户部署时彻底失效：简短型用户的正常发言有 **56.1%** 被误判为退缩。**归因拆分（回应对照组批评）**：误报率由 **56.1% 降至 0.4%** 的主要收益完全来自**个体化在线 Welford 标准化基线**本身；在此之上引入 Huber 截断（`k = 2.5`）的独立作用并非降低稳态误报（稳态 FPR 反而小幅从 `0.4%` 升至 `0.6%` / `0.7%`，简短型 TPR 由 `98.9%` 升至 `99.2%`，详述型由 `99.6%` 升至 `100.0%`），而是在连续 12 次极端退缩压力下缓解长度基线漂移（详述型由 1.702 降至 1.422，降低约 16.4%；简短型由 0.915 降至 0.868）。

在实验 K 中（100 次试验 × 30 天，`τ_ep = 45 min`，滑动窗口 `W = 64`），仅凭时间戳验证宏观间隔保持与三类交互形态区分能力：
- **阔别重逢次轮保留率**（36 h 静默后第 2 句仅隔 15 s）：单时间戳 `silenceHours` 从 `36.00h` 骤降至 `0.0042h`（保留率 **0.01%**）；对话簇宏观间隔 $\Delta T_{\mathrm{return}}$ 完整保持 `36.00h`（保留率 **100.0%**）。
- **三类纯时间戳形态统计与 50/50 划分最近质心分类**（测试集 `n = 150`）：高阵发深聊型 `B = 0.618 ± 0.022, D_ep = 15.98 ± 0.54`；准周期规律型 `B = 0.104 ± 0.016, D_ep = 2.50 ± 0.07`；无记忆泊松型 `B = 0.182 ± 0.049, D_ep = 1.62 ± 0.12`。仅使用 `B` 的分类准确率为 **141/150（94.0%）**，联合 `(B, D_ep)` 达到 **145/150（96.7%）**（高阵发与准周期均 50/50 零混淆，泊松型 45/50）。

在实验 L1 的反刷屏双势阱门控测试中，面对同日 2 小时内高频单句问询攻击（100 次随机试验，60–120 轮）：按轮次累加的朴素燃料误分岔率为 **100/100（100%）**（典型终态 `a = -1.200, b = 1.200, χ = 1.257`），而引入跨日簇深度门控的时空燃料误分岔率为 **0/100（0%）**（`a = 0.600, b = 0.000, χ = -0.340`）。在 180 天真实模拟轨迹上（75 天深聊 → 30 天静默 → 30 天温和重返 → 45 天持续退缩破裂）：

| 观测节点 | 控制参数 `(a, b)` | 单势阱 OU | 时空供能双势阱 `χ` |
|---|---|---|---|
| Day 30 | `(-0.66, 0.99)` | 0.991 | 1.213 |
| Day 55 | `(-1.10, 0.99)` | 0.995 | 1.354 |
| Day 75 | `(-1.17, 0.99)` | 0.995 | 1.377 |
| Day 105（静默 30 天） | `(-1.20, 0.00)` | 0.004（保留率 0.4%） | 1.095（保留率 **79.5%**） |
| Day 135 | `(-1.20, 0.25)` | 0.273 | 1.191 |
| Day 180（持续退缩） | `(-1.03, -1.20)` | -1.200 | -1.379（Day 145 逆向退相） |

在实验 L2 的双核 Hawkes 轮询不变性检验中（3,000 模拟日/格，`τ_ref = 3h, τ_ex = 15min, η_ex = 0.25, capPerDay = 3`），加入短尺度自激余温后依然严格保持跨 8 倍轮询稳定（所有档位 `0` 次硬顶违规）：

| 性格档 | `Δt = 15m` | `Δt = 60m` | `Δt = 120m` | 最大跨频漂移 | 硬顶违规 |
|---|---|---|---|---|---|
| `calm` | 0.417/d（静默 64.5%） | 0.434/d（静默 63.5%） | 0.442/d（静默 63.0%） | 0.025/d | 0 |
| `balanced` | 0.710/d（静默 45.2%） | 0.726/d（静默 45.1%） | 0.686/d（静默 47.1%） | 0.040/d | 0 |
| `lively` | 0.968/d（静默 33.1%） | 0.970/d（静默 32.2%） | 0.967/d（静默 32.1%） | 0.003/d | 0 |
| `vivid` | 1.137/d（静默 26.7%） | 1.157/d（静默 25.8%） | 1.143/d（静默 25.5%） | 0.020/d | 0 |

簇后 +6 min 时，无退缩状态下的自激增量准确为 `+16.8%`，退缩门控触发时精确归零（`+0.0%`）。此外，在配套的特征提取清洗对照实验（20 正样本对 vs 40 高骨架噪声负样本对）中，仅补齐标点切段与虚词过滤即可将负样本底噪由 `0.128` 降至 `0.019`（降幅约 85%），区分 AUC 由 `0.9413` 提升至 `0.9838`（硬删停用字策略，避免仅由虚词构成的短句经 L2 归一化后被放大为噪声峰）。

### 4.7 负结果与被剔除设计

完整记录被否决的候选方案同样有助于明确方法边界：

第一，**致密 softmax 现代 Hopfield 读出退化（实验 B）**。受 Ramsauer 等人（2021）启发，我们在 $P = 128, D = 1024$ 哈希记忆库上测试了致密 softmax 固定点更新（$\beta = 4$ 与 $\beta = 8$）。由于 127 条近正交背景记忆会稀释 softmax 概率质量并将输出拉向数据集质心，单噪 Top-1 准确率从线性基线的 **94.0% 下降至 0.5%**，且纯随机噪声输入经两步迭代后会收敛出余弦 0.871–0.876 的虚假高分。改用 `sparsemax` 配合 $2.5/\sqrt{D}$ 噪声门控虽可拦截 91.5% 的纯噪输入（P99 0.67 ms），但单跳 Top-1 相对线性基线仅提高 0.5 个百分点（94.0% 对 94.5%）。综合复杂度收益，本框架决定不将其纳入默认检索主链路。

第二，**64 维随机 JL 投影精度不足（实验 A）**。重建余弦仅 0.2405，在相同量级的存储开销下远逊于 128 字节 1-bit 符号量化（0.7986），故不再采用。

第三，**未中心化二跳 Reflective Random Indexing 坍缩（实验 C）**。在不执行全局均值中心化与 `IDF²` 加权的情况下，直接做文档级均值反射会导致各向异性中心偏移，使间接链 Hit@10 降至 **0.0%**。尽管中心化二跳 Cohen DRRI（2010）可恢复至 50.0%，但其信噪比低于更简单的一跳 `IDF²` Term-RI（0.443 vs 0.726）。

第四，**按消息条数衰减的圆谐波 EMA（实验 F）**。在实验 F 的双峰顺序压力测试中，180 条连续晚间样本以 $\alpha = 0.025$ 覆盖了此前的 140 条午间样本，使相关性降至 0.330。这一现象直接确定了正式实现必须采用墙钟连续时间衰减（$\tau = 30\text{ d}$）。

第五，**单一时间戳与固定字符尺度的时空失效（实验 J、K、L1）**。单时间戳会在重逢第 2 句将宏观间隔洗白至 0.01%；固定长度阈值在简短型用户上产生 56.1% 误报；无跨日门控的轮次累加燃料在同日高频短问下出现 100% 误分岔。此外，在实验 J 的连续 12 次极端退缩压力测试中，Huber 截断虽降低了基线漂移（详述型降低约 16.4%），但仍存在渐进适应（1.422）；若业务上要求在长期风格切换时保留敏感度，需结合慢时间常数基线与人工重置边界权衡。

---

### 4.8 同行审稿补充消融（实验 C-sparse 与实验 I-large）

针对外部评审提出的三项方法学意见，我们在 `v2.3.2` 基线（独立隔离脚本 `archive/benchmarks/bench_v23_review_followup.mjs`，确定性 Mulberry32 种子）上补充了两项可复现消融（第三项 Huber/Welford 归因拆分已在摘要与第 4.6 节订正）。

#### （1）实验 C-sparse：零/稀疏直接文档下的间接 `Hit@1 / Hit@3 / Hit@10`

在完整历史 280 文档语料上确定性编译 `IDF²` 加权 1-hop Term-RI（`λ = 0.45`）后，查询时分别保留当前链路 `d ∈ {5, 2, 1, 0}` 条直接字面文档（模拟直接提及被归档或稀疏分布，仅剩间接文档 `p{i}_bc_*` 在池中）：

| 活跃直接文档数 `d` | 检索方法 | 间接 `Hit@1` | 间接 `Hit@3` | 间接 `Hit@10` |
| --- | --- | ---: | ---: | ---: |
| `d = 5` | 纯字面 Hash | 0.0% | 0.0% | 0.0% |
| `d = 5` | `IDF² Term-RI (λ = 0.45)` | 0.0% | 0.0% | **50.0%** |
| `d = 2` | 纯字面 Hash | 0.0% | 0.0% | 25.0% |
| `d = 2` | `IDF² Term-RI (λ = 0.45)` | 0.0% | **25.0%** | **50.0%** |
| `d = 1` | 纯字面 Hash | 0.0% | 0.0% | 25.0% |
| `d = 1` | `IDF² Term-RI (λ = 0.45)` | 0.0% | **35.0%** | **50.0%** |
| `d = 0` | 纯字面 Hash | 0.0% | 0.0% | 25.0% |
| `d = 0` | `IDF² Term-RI (λ = 0.45)` | **25.0%** | **45.0%** | **50.0%** |

常规字面精确查询保真度（40 条 `bg_n`）：Hash `MRR = 1.000`，`IDF² Term-RI` `MRR = 1.000`。

> **版本复现注记**：本补充实验运行于已完成特征清洗修复的 `v2.3.2` `lib/latent/vector.js` 上，因此 `d = 5` 时纯字面 Hash 的 `Hit@10` 为 `0.0%`（原始 `v2.2.0` 第 4.3 节基线记录为 `15.0%`）；`IDF² Term-RI` 在全部 `d` 档位下 `Hit@10` 均稳定保持 `50.0%`。数据表明：当直接字面文档 ≥ 3 条时，精确字面命中仍占满 Top-3；而一旦进入低 Token 预算且直接提及稀疏/缺席的场景（`d ≤ 2`），间接语义桥开始产生真实的 `Hit@3` 增益（`25.0% → 45.0%`）。

#### （2）实验 I-large：扩增负样本池与 Clopper-Pearson 95% 置信上限

为消除 `n = 20` 样本量不足带来的统计盲区，我们在 **`MAX_RANK = 8` 截断之前**直接检验三道无监督门（`codeDensity > 0.25`、`resonant ≥ 4 天 & ≥ 4 次`、`deflected ≥ 3 天 & ≥ 3 次`），防止秩上限掩盖真实误报，并分为规格内两层与贴阈值压力层：

| 样本分层 | `FP / n` | 实测 FPR | 单侧 95% 上限 | 双侧 95% 上限 |
| --- | ---: | ---: | ---: | ---: |
| 原始基线（M0 烟雾样本） | `0 / 20` | 0.0% | 13.9% | 16.8% |
| Stratum A（事务代码，`codeDensity ∈ (0.26, 0.85]`） | `0 / 100` | 0.0% | 3.0% | 3.6% |
| Stratum B（短时忙碌，`1–2` 天、`1–3` 次） | `0 / 100` | 0.0% | 3.0% | 3.6% |
| **规格内扩增池（A + B 合计）** | **`0 / 200`** | **0.0%** | **1.5%** | **1.8%** |
| **Stratum C（贴阈值边界压力，`codeDensity ~ N(0.28, 0.07)`、`1–5` 天、`2–8` 次）** | **`8 / 100`** | **8.0%** | **14.0%** | **15.2%** |

在 Stratum C 压力样本中，有 `25/100` 条混杂工程主题的 `codeDensity ≤ 0.25` 穿透门 1，最终 `8/100`（`resonant = 4, deflected = 4`）同时跨过跨日与频次门成为真实误报。这一负结果直接量化了静态 `codeDensity = 0.25` 硬阈值的边界漏放风险，印证了第 5 节关于「真实对话须经 `shadow` 伴跑采样标定混合语料阈值」的必要前提。

---

## 5. 局限性、开放问题与后续实现路线

本文全部结论当前仍建立在**离线合成语料**之上，距离长期真实人机共在的全面验证还有三项关键局限需要正视。首先，真实对话中主题切换更为模糊，事务性代码讨论与个人情绪倾诉常交织在同一轮次内，实验 I 中设定的 `codeDensity` 门限在实际使用中的误报/漏报平衡仍需通过 `shadow` 伴跑采样进一步标定。其次，尖点突变模型中的偏置参量 $b$ 与分岔参量 $a$ 在真实场景下需要仅依赖客观行为指标（如互动持续性、主动回应率与静默间隔分布）进行构造，必须严格防范将短期繁忙误读为负向撕裂。最后，虽然本文避免在提示词中描述内部状态，但云端 LLM 自身对客观记忆碎片措辞的敏感度仍受限于不同基座模型的指令跟随差异，后续需要开展跨模型盲测。

基于上述发现，面向 `dsh-arupa` 的后续工程验证将按四个可独立回滚的小步里程碑推进：第一阶段（M1）同步落地 NHPP Cox / 双核 Hawkes 点过程、4 浮点本地墙钟圆谐波、约 16 浮点无文本时空交互拓扑模块（`lib/latent/topology.js`），并修复特征切标点停用字清洗与 `vsa.js` 本地时区计算；第二阶段（M2）引入 128 字节 `memory_context` 窄表与 TCM 有界回弹（默认 `shadow` 观测）；第三阶段（M3）接入纯内存 `IDF²` Term-RI 语义桥；第四阶段（M4）上线带预缓存投影的尖点突变双势阱与 Rank-8 黎曼度规演化模块。更远期，若项目扩展至多代理或双流形耦合场景（如跨实例共享记忆桥），可在本文单流形几何框架上进一步研究耦合吸引子动力学。

---

## 6. 参考文献

### 哲学与思想史文献
1. Heidegger, M. (1927). *Sein und Zeit* [Being and Time]. Max Niemeyer Verlag.
2. Kant, I. (1781/1787). *Kritik der reinen Vernunft* [Critique of Pure Reason].
3. Ricoeur, P. (1992). *Oneself as Another*. University of Chicago Press.
4. 玄奘（译）(唐). 《瑜伽师地论·真实义品》；《成唯识论》卷二。
5. 鸠摩罗什（译）(后秦). 《金刚般若波罗蜜经》。

### 计算认知、随机过程与信息几何文献
6. Charikar, M. S. (2002). Similarity estimation techniques from rounding algorithms. *Proceedings of the 34th Annual ACM Symposium on Theory of Computing (STOC)*, 380–388.
7. Cohen, T., Schvaneveldt, R., & Widdows, D. (2010). Reflective Random Indexing and indirect inference: A scalable method for discovery of implicit connections. *Journal of Biomedical Informatics*, 43(2), 240–256.
8. Davis, J. V., Kulis, B., Jain, P., Sra, S., & Dhillon, I. S. (2007). Information-theoretic metric learning. *Proceedings of the 24th International Conference on Machine Learning (ICML)*, 209–216.
9. Gao, J., & Long, C. (2024). RaBitQ: Quantizing high-dimensional vectors with a theoretical error bound for approximate nearest neighbor search. *Proceedings of the ACM on Management of Data (SIGMOD)*, 2(3), Article 167, 1–27. DOI: `10.1145/3654970`.
10. Hawkes, A. G. (1971). Spectra of some self-exciting and mutually exciting point processes. *Biometrika*, 58(1), 83–90.
11. Howard, M. W., & Kahana, M. J. (2002). A distributed representation of temporal context. *Journal of Mathematical Psychology*, 46(3), 269–299.
12. Kanerva, P. (2009). Hyperdimensional computing: An introduction to computing in distributed representation with high-dimensional random vectors. *Cognitive Computation*, 1(2), 139–159. DOI: `10.1007/s12559-009-9009-8`.
13. Oja, E. (1982). Simplified neuron model as a principal component analyzer. *Journal of Mathematical Biology*, 15(3), 267–273.
14. Polyn, S. M., Norman, K. A., & Kahana, M. J. (2009). A context maintenance and retrieval model of organizational processes in free recall. *Psychological Review*, 116(1), 129–156.
15. Ramsauer, H., Schäfl, B., Lehner, J., Seidl, P., Widrich, M., et al. (2021). Hopfield networks is all you need. *International Conference on Learning Representations (ICLR 2021)*.
16. Roberts, B. W., Wood, D., & Smith, J. L. (2005). Evaluating five-factor theory and social investment perspectives on personality trait development. *Journal of Research in Personality*, 39(1), 166–184.
17. Sahlgren, M. (2005). An introduction to random indexing. *Methods and Applications of Semantic Indexing Workshop at TKE 2005*, Copenhagen, Denmark.
18. van der Maas, H. L. J., Kolstein, R., & van der Pligt, J. (2003). Sudden transitions in attitudes. *Sociological Methods & Research*, 32(2), 125–152. DOI: `10.1177/0049124103253773`.
19. Goh, K.-I., & Barabási, A.-L. (2008). Burstiness and memory in complex systems. *EPL (Europhysics Letters)*, 81(4), 48002. DOI: `10.1209/0295-5075/81/48002`.
20. Stivers, T., Enfield, N. J., Brown, P., Englert, C., Hayashi, M., et al. (2009). Universals and cultural variation in turn-taking in conversation. *Proceedings of the National Academy of Sciences (PNAS)*, 106(26), 10587–10592. DOI: `10.1073/pnas.0903616106`.
21. Welford, B. P. (1962). Note on a method for calculating corrected sums of squares and products. *Technometrics*, 4(3), 419–420. DOI: `10.1080/00401706.1962.10490022`.
