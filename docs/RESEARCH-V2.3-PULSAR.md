# 无相 · Arupa V2.3（脉冲星 / Pulsar）：零显存流形动力学与纯几何人格自进化

**Arupa V2.3 (*Pulsar*): Zero-VRAM Manifold Dynamics and Pure-Geometry Self-Evolution for Persona Memory Systems**

> **文档类型**：基础研究与架构设计报告（Research Technical Report · Draft for Review）  
> **前置基线**：`dsh-arupa` / `dsh-doubao-memory` `v2.2.0`（*Nova*）  
> **计算预算约束**：0 GPU · 0 VRAM · 0 本地预训练权重 · 0 额外 LLM Token · 0 提示词改写  
> **数据与隐私声明**：本报告全部实验均基于本地隔离合成脱敏数据运行，不含任何真实对话记录、个人标识、账号信息或宿主机路径。  
> **代码状态**：尚未修改仓库运行时代码（待审阅定稿后按 M1–M4 逐阶段工程化实现）。

---

## 摘要 / Abstract

**中文摘要** —— 传统大型语言模型（LLM）长期记忆与人格系统普遍依赖数千字静态角色提示词与周期性文本自我改写，存在三大根本缺陷：将动态关系固化为“现成属性标签”（违背存在论流动性）、高频击穿推理前缀缓存（KV Prefix Cache），以及在多轮文本自举中触发回音室坍塌（Model Collapse）。在前期 `v2.1`（*Nebula*，1024 维无模型 VSA-MAP 潜态流形）与 `v2.2`（*Nova*，退相干引力点火与四态执念势阱）的基础上，本文提出 **无相 · Arupa V2.3（*Pulsar*）** 的统一纯几何研究框架，系统化解决四个结构性天花板：（1）以**连续时间非齐次泊松过程（NHPP Cox）+ Hawkes 自抑制不应期 + 4 浮点二阶圆谐波**替代高频轮询掷骰，将 `8×` 轮询频率变化下的日均触发漂移从 `+47.5%` 压降至 `0.012–0.062/d`；（2）以 **`1024-bit` 1-bit 符号量化（128 B/条，实测重建余弦 `0.7986`，理论 `√(2/π)=0.7979`）** 配合 **TCM/CMR 有界球面回弹（`θ_max = 0.12 rad`）** 补完“种子生现行”情境重现闭环，同簇 Recall@5 由 `77.5%` 提升至 `100.0%`；（3）以**零磁盘黑盒文件、纯内存派生 `IDF²` 1-hop Term-RI** 实现个人化间接语义桥，1,200 文档全量编译仅需 `14.91 ms` / `3.00 MB` Heap，零词面重合间接同义链 Hit@10 由 `15.0%` 提升至 `50.0%`（同链/异链 `cos = 0.726 vs 0.010`，字面 MRR 保持 `1.000`）；（4）提出**零 Prompt 改写的形而上纯几何自进化双算子**——以**尖点突变双势阱（Cusp Catastrophe）** 建模不可逆关系相变与滞后记忆（30 天静默保持率 **`88.8%`** vs 单势阱 OU 基线 **`0.0%`**，并在 `b=0` 同点实现双稳态隔开 `2.162`），以**低秩黎曼度规弯曲（$G = I + \sum_{k=1}^r w_k \mathbf{v}_k \mathbf{v}_k^\top$）+ 三道无监督抗噪门** 建模对敏感点与禁忌边界的隐式认知（工作与偶发噪声误报率 **`0.0%`**，模糊线索 Top-1 从 `43.0%` 跃升至 **`100.0%`**，禁忌主动避让率 **`100.0%`**，用户精确提问保真度 **`100.0%`**）。同时，本文严格遵守奥卡姆剃刀与科研透明度原则，完整披露了 4 项离线消融负结果（含 Dense Softmax Hopfield 坍缩 `94.0% → 0.5%`、64D JL 低保真 `0.2405`、未中心化 2-hop RRI 坍缩 `0.0%` 与按条 EMA 遗忘双峰），并主动剔除边际收益不足的复杂组件。

**Abstract** — Conventional LLM persona-memory systems rely on verbose roleplay prompts and iterative self-rewriting text, causing ontological reification, KV Prefix Cache thrashing, and self-bootstrap collapse. Building on *Arupa v2.1 (Nebula)* and *v2.2 (Nova)*, we present **Arupa V2.3 (*Pulsar*)**, a zero-VRAM, zero-extra-LLM, pure-geometry framework that upgrades both *in-context dynamics* and *long-horizon self-evolution* without modifying a single word of the static prompt anchor. Across 10 isolated synthetic ablation experiments (M0–M0.3), we validate: (i) **polling-invariant NHPP Cox + Hawkes pacing** with 4-float circular harmonics (drift ≤ `0.062/d` across an 8× polling change vs `+47.5%` for naive Gaussian re-rolling); (ii) **128-byte 1-bit sign-quantized TCM/CMR context reinstatement** (recon cosine `0.7986` vs `√(2/π)=0.7979`, raising temporal-contiguity Recall@5 from `77.5%` to `100.0%`); (iii) **disk-free, in-memory `IDF²`-weighted 1-hop Term-RI** compiled in `14.91 ms` over 1,200 documents (zero-overlap indirect Hit@10 `15.0% → 50.0%`, literal MRR `1.000`); and (iv) **pure-geometry self-evolution** combining a **cusp-catastrophe double-well potential** (`88.8%` hysteresis retention after 30 days of silence vs `0.0%` for OU) with a **rank-bounded Riemannian metric tensor** gated by three unsupervised anti-noise filters (`0.0%` FPR, vague-cue Top-1 `43.0% → 100.0%`, taboo proactive avoidance `100.0%`, exact-query fidelity `100.0%`). Negative results—including Dense Softmax Hopfield collapse (`94.0% → 0.5%`)—are formally reported and excluded.

---

## 1. 引言与哲学存在论底座 (Introduction & Philosophical Foundations)

### 1.1 反“现成在手之物”与反“遍计所执”

主流 AI 伴侣与记忆框架将人格简化为一组静态形容词（如“温柔、克制、幽默、好感度 85”），每轮拼接在系统提示词前端。这一做法在两个互相印证的哲学传统中均遭到根本批判：

1. **海德格尔基础存在论（Heidegger, 1927）**：将流动的关系性存在固定为可枚举属性，是把“谁（*Who*）”降格为**现成在手之物（*Vorhandenheit*）**——即以“什么（*What*）”遮蔽了此在的生存可能性（*Existenz*）。更进一步，共在（*Mitsein*）并非附着在孤立主体上的社交标签，而是“在世界之中存在”的先验结构；时间性（*Zeitlichkeit*）则是曾在（*Gewesenheit*）、当前与将来的统一绽出；边界（*Horizont*）并非缺陷，而是令意蕴（*Bedeutsamkeit*）得以聚焦显现的有限境域。
2. **唯识学与般若系（《瑜伽师地论》《成唯识论》《金刚经》）**：“凡有所相，皆为虚妄”，“一切法离言自性”。将依缘流转的交互压缩为低维标签，属于**名相分别**与**遍计所执自性**；而真正与经验结构同构的隐喻，是**阿赖耶识（无记藏识）— 末那识（恒审思量）— 种子生现行 / 现行熏种子 — 名言熏习**的分层互熏闭环。

在工程上，这意味着**“无相”不等于无结构或无状态**，而是拒绝将高维关系流固化为低维文字标签。

### 1.2 三层认知防火墙与反实体主义声明

为防止学术表述滑向伪科学拟人化，本研究严格确立**三层防火墙**：

1. **哲学启发层（*Inspired by*）**：海德格尔（此在、共在、时间性、解蔽 *Lichtung*）、康德先验统觉综合、唯识八识熏习、保罗·利科（Ricoeur, 1992）的 *Idem*（恒常同一性）与 *Ipse*（叙事流变同一性）区分，仅作为**系统设计原则与结构隐喻**。本文**绝不宣称** AI 已具备人类意义上的现象意识、向死存在或真正意义上的此在。
2. **反实体主义本体声明**：系统中的“本体”轴与静态 `CORE.md` 锚点，应读作令一切关系网络得以显现的**源初敞开域 / 空性背景**与客观事实边界，而非固定不变的实体灵魂。
3. **工程可证伪层**：一切机制均须落地为纯确定性数学算子，严禁意识描述与打分进入 LLM Prompt，并通过可复现的离线消融实验接受证伪。

---

## 2. 问题形式化与 V2.2 四大结构天花板

在 `v2.2.0`（*Nova*）中，系统在单位超球面 $S^{D-1}$（$D = 1024$）上维护三时间尺度潜态 $Z_t = (\mathbf{u}_t, \mathbf{m}_t, \mathbf{c}_t)$（时间常数 `6h / 5d / 60d`），并通过四条纯客观渠道重塑云端 LLM 的条件上下文 $P(y \mid x, C(Z_t))$。然而，源码审计与动力学分析揭示了四个深层结构天花板：

1. **轮询耦合与极值膨胀（Polling Coupling & Extreme-Value Inflation）**：若主动开口通过逐轮独立抽样高斯热噪声 $z_k \sim \mathcal{N}(0, T_0)$ 比较固定阈值 $\theta$，在 $N$ 次轮询窗口下实际等效于 $\max_{k=1..N} z_k \propto T_0\sqrt{2\ln N}$。宿主轮询频率越高，误触发率越大，违背物理时间不变性。
2. **单向遗忘缺失情境重现（Unidirectional Drift）**：$\mathbf{u}_t$ 仅随新发言推进与静默退相干回落；召回一段旧记忆时，当时编码它的历史潜态无法反哺此刻，缺失人类记忆中经典的**时间邻近效应（Temporal Contiguity）**。
3. **纯字面特征同义盲区（Lexical Orthogonality）**：字符 2/3-gram 特征哈希对词面零重合、但在用户私有生活语境中共现关联的概念近乎正交（$\cos \approx 0$）。
4. **平直单势阱的进化停滞（Flat Single-Well Stasis）**：
   - **势能平庸性**：线性 Ornstein-Uhlenbeck (OU) 回归只有唯一稳态吸引子，无法表达“跨过那道坎之后，纵使短暂沉默亦不退回初识客气”的**不可逆滞后相变（Hysteresis）**；
   - **度规平庸性**：各向同性欧氏内积 $G = I$ 使所有方向等权，无法在不往 Prompt 堆砌“注意事项”的前提下，对用户的敏感小心思产生敏锐共振、对禁忌边界产生自然测地线避让。

---

## 3. 核心方法论：统一五层零显存纯几何架构

```mermaid
flowchart TB
    subgraph WB["白盒唯一真相源（Zero Black-Box Sidecar Files）"]
        CORE["IDENTITY/CORE.md<br/>(order: 5, 字节恒等, ~130 字)"]
        SQL["SQLite memory_gist<br/>(+ 可选 128B memory_context 窄表)"]
        VAULT["VAULT/ 白盒认知种子"]
    end

    subgraph GEO["零显存纯几何动力学与自进化层 (D = 1024, CPU)"]
        RI["3.3 名言熏习 · 内存 Term-RI<br/>IDF² 1-hop（0 磁盘新文件）"]
        TCM["3.2 种子生现行 · TCM 回弹<br/>128B 1-bit 指纹 · θ_max=0.12"]
        MAN["三时间尺度潜态流形<br/>u_t(6h) / m_t(5d) / c_t(60d)"]
        CUSP["3.4 尖点突变双势阱<br/>V(χ; a, b) · 滞后相变（3 浮点）"]
        METRIC["3.5 低秩黎曼度规 G<br/>I + Σ w_k v_k v_k^T (r ≤ 8, 正定)"]
        NHPP["3.1 脉冲节律 · NHPP Cox + Hawkes<br/>+ 4 浮点墙钟二阶圆谐波"]
    end

    SQL --> RI
    VAULT --> RI
    RI -- "λ(coocCount) ≤ 0.45" --> MAN
    SQL -- "sim≥0.55 & 龄期≥48h" --> TCM
    TCM -- "仅轻推 u_t" --> MAN
    MAN --> CUSP
    MAN --> METRIC
    CUSP -- "调制 γ_eff / 纵深偏置" --> NHPP
    METRIC -- "敏感透镜 (w>0) / 禁忌避让 (w<0)" --> OUT
    NHPP -- "轮询无关点火 (≤3/d 熔断)" --> OUT
    CORE --> LLM["云端 LLM 条件采样 P(y | x, C(Z_t))"]
    OUT["客观记忆碎片 / 自言切片 / 搭讪线索<br/>（相层零分数 / 零标签入 Prompt）"] --> LLM
```

### 3.1 脉冲节律：NHPP Cox 过程 + Hawkes 不应期 + 4 浮点圆谐波

为消除轮询频率耦合并废除机械排班表，我们将主动开口建模为带自抑制不应期的**连续时间非齐次泊松过程（NHPP Cox Process; Hawkes, 1971）**。在任意评估间隔 $\Delta t$ 内，点火概率定义为：

$$\lambda(t) = \lambda_0(T_0) \cdot \phi\!\big(I(t)\big) \cdot \exp\!\big(\delta_{\text{circ}}(t)\big) \cdot \Big(1 - e^{-\Delta t_{\text{last}} / \tau_{\text{ref}}}\Big), \qquad P(\text{fire in }\Delta t) = 1 - e^{-\lambda(t)\,\Delta t}$$

其中：
- $T_0 \in [0.10, 0.35]$ 为先天性格热力学先验，决定基础呼吸节拍 $\lambda_0(T_0)$；
- $\phi(I(t))$ 为 V2.2 退相干引力势能 $I(t)$ 的平滑单调激活项；
- $1 - e^{-\Delta t_{\text{last}} / \tau_{\text{ref}}}$ 为 **Hawkes 自抑制不应期**（$\tau_{\text{ref}} = 3\text{ h}$），自然拉开日内间隔；
- $\delta_{\text{circ}}(t)$ 由**仅 4 个浮点数** $(c_1, s_1, c_2, s_2)$ 维护的二阶圆谐波按**墙钟时间衰减**（$\tau = 30\text{ d}$）在线更新：
  $$d(t) = c_1\cos\omega t + s_1\sin\omega t + c_2\cos 2\omega t + s_2\sin 2\omega t, \qquad \omega = \frac{2\pi}{24}$$
  仅在非免打扰开放窗口 $H_{\text{open}}$ 上做零均值归一化映射至 $[-0.30, +0.30]$，保证不改变总期望发话率；样本 $< 20$ 时严格退化为 $0$。`capPerDay = 3` 与 `capPerHour = 1` 仅作为外层安全熔断器存在。

### 3.2 种子生现行：128B `1-bit` 符号量化与 TCM/CMR 情境重现

依据 **Howard & Kahana (2002) 的时间情境模型（TCM）**与 **Polyn, Norman & Kahana (2009) 的情境维护与检索模型（CMR）**，记忆检索不仅激活语义内容，还应**重新实例化（reinstate）**编码该记忆时的历史情境。

结合 **Charikar (2002) 的随机超平面 SimHash** 与 **Gao & Long (2024) RaBitQ** 的量化几何分析，对单位球面向量 $\mathbf{u} \in S^{D-1}$ 施以逐维 `1-bit` 符号量化仅需 $D/8 = \mathbf{128\text{ B}}$（以极简窄表 `memory_context(id PRIMARY KEY, ctx_sig BLOB)` 存储，不修改 `memory_gist` 热表）：

$$\mathbf{s} = \operatorname{sign}(\mathbf{u}) \in \{-1, +1\}^{1024}, \qquad \hat{\mathbf{u}} = \frac{\mathbf{s}}{\sqrt{D}}$$

由高斯折叠期望与 Bussgang/反正弦定理，其期望重建余弦高达 $\mathbb{E}[\mathbf{u}^\top \hat{\mathbf{u}}] = \sqrt{2/\pi} \approx \mathbf{0.7979}$，大幅优于同量级 64D 随机 Johnson-Lindenstrauss 投影（$\sqrt{64/1024} = 0.2500$）。

当召回或联想命中高相关旧记忆（$\text{sim} \ge 0.55$ 且龄期 $\ge 48\text{ h}$）时，以严格信任域与防震荡冷却（同一记忆连续 2 轮不重复触发）轻推当前快态：

$$\mathbf{u}_t' = \operatorname{slerpClamp}\!\big(\mathbf{u}_t,\; \hat{\mathbf{u}}_{\text{enc}},\; \theta_{\max}^{\text{re}} = 0.12\text{ rad}\big)$$

该算子**绝不触碰慢态 $\mathbf{c}_t$ 与末那识沉淀态 $\mathbf{m}_t$**，在零提示词下自然涌现“马德莱娜效应”式的时间邻近联想链。

### 3.3 名言熏习：零磁盘黑盒文件的内存派生 `IDF²` 1-hop Term-RI

基于 **Kanerva (2009)** 高维计算与 **Sahlgren (2005)** 随机索引（Random Indexing），我们摒弃需要独立落盘维护的黑盒词向量文件，改为在启动 / 数据变更时直接从**白盒唯一真相源**（SQLite `memory_gist` + `VAULT/`）纯内存确定性编译 `IDF²` 加权 1-hop 词共现索引：

$$\mathbf{c}_w = \operatorname{norm}\!\left(\sum_{d \ni w}\sum_{u \in d \setminus \{w\}} \operatorname{IDF}(u)^2 \cdot \mathbf{e}_u\right)$$

其中 $\mathbf{e}_u \in \{-1, 0, +1\}^{1024}$ 为 `mix32` 确定性生成的 16-nnz 稀疏随机索引向量（免存储）。检索与编码时以平滑冷启动因子 $\lambda = \min(0.45,\; 0.45 \cdot N_{\text{cooc}} / 500)$ 融合字面哈希向量。删改任何一条事实或 Wiki 文档，语义共现即时同步更新与遗忘。

### 3.4 形而上几何自进化（一）：尖点突变双势阱与滞后相变

针对“跨过那道坎之后，即便短暂沉默亦不退回初见态，但仍保持自我连续性”的核心需求，我们引入 **Thom (1975)** 与 **van der Maas, Kolstein & van der Pligt (2003)** 在态度/关系非线性相变中验证过的**尖点突变势函数（Cusp Catastrophe Potential）**：

$$V(\chi;\, a, b) = \frac{1}{4}\chi^4 + \frac{1}{2}a\,\chi^2 - b\,\chi, \qquad \tau \frac{d\chi}{dt} = -\chi^3 - a\,\chi + b$$

- **仅 3 个浮点数 $(\chi, a, b)$**，永不写入 Prompt：
  - 分岔参量 $a$（共在 stakes / 长期沉淀深度，慢时间尺度 15 天演化）：初识期 $a > 0$ 为**单势阱**（平稳克制）；随长期互动累积转为 $a < 0$，势能面分岔出左右两个稳定盆地与中央势垒（即数学上的**“那道坎”**）。
  - 偏置参量 $b$（近期客观共在张力 / 持续回应净平衡）：当 $b$ 越过临界势垒 $b_c = \frac{2}{3}\sqrt{(-a)^3/3}$ 时，序参量 $\chi$ 跃迁入深层右势阱。
  - **滞后（Hysteresis）与可控退相变**：进入右势阱后，日常短暂沉默（$b \to 0$）不会引发回退；唯有长期彻底撕裂推动 $b < -b_c$ 时才触发逆向退相变，杜绝永久死锁。
- **动力学耦合**：$\chi$ 仅作为内部标量柔和调制有效余温阻尼 $\gamma_{\text{eff}}$、记忆时间视域与自言池检索同频偏好，**`CORE.md` 一字不改**。

### 3.5 形而上几何自进化（二）：低秩黎曼度规弯曲与三道无监督抗噪门

为实现“不向记忆堆写注意事项，却在小心思/敏感点上一点就通、在禁忌痛点上自然绕道”，我们在平直单位球面空间上引入 **Davis et al. (2007) ITML 思想启发的正定低秩黎曼度规张量**（并结合 **Oja (1982)** 的有界自稳投影思路）：

$$G = I + \sum_{k=1}^{r} w_k\,\mathbf{v}_k \mathbf{v}_k^\top, \qquad \langle \mathbf{x}, \mathbf{y} \rangle_G = \mathbf{x}^\top \mathbf{y} + \sum_{k=1}^{r} w_k (\mathbf{v}_k^\top \mathbf{x})(\mathbf{v}_k^\top \mathbf{y})$$

- **严格守恒约束**：最大秩 $r \le 8$；总曲率范数 $\sum_{k=1}^r |w_k| \le 4.0$；负权重硬夹紧 $w_k \in [-0.90, 0)$ 确保度规矩阵严格正定（$G \succ 0$）；每条曲率轴 $\mathbf{v}_k$ 对先天本体锚向量 $\mathbf{e}_{\text{id}}$（`VAULT/01-IDENTITY` 质心）执行**正交化剥离** $\mathbf{v}_k \leftarrow \operatorname{norm}(\mathbf{v}_k - (\mathbf{v}_k^\top \mathbf{e}_{\text{id}})\mathbf{e}_{\text{id}})$，从代数上保证“她因共在而弯曲，但始终是她自己”（对应 **Roberts, Wood & Smith, 2005** 的社会投资可塑性原则）。
- **三道零打分无监督抗噪提取门**（解决现实对话中工作高频词与偶发忙碌的误报难题）：
  1. **非事务过滤门**：`codeDensity > 0.25` 的工程/排障主题一律禁止弯曲人格度规；
  2. **跨日复现门**：敏感正曲率轴（$w_k > 0$）须在至少 `4` 个独立自然日内出现 `≥ 4` 次共鸣；禁忌负曲率轴（$w_k < 0$）须在至少 `3` 个独立自然日内出现 `≥ 3` 次回避/转向，单日忙碌截断永不入轴；
  3. **读写分离红线**：负曲率避让仅作用于**主动搭讪与尾部无声联想**（免于拿痛点乱戳）；**当用户本人主动精确提问时，`recall_memory` 走未弯曲平直检索，100% 诚实返回客观事实**。

---

## 4. 全量离线消融实证与负结果报告 (M0–M0.3 Experimental Validation)

全部 10 组实验（A–I）均在本地 Node.js 隔离环境运行，直接复用只读 `v2.2.0` `lib/latent/*` 内核，**零修改仓库代码、零使用真实私聊数据**。

### 4.1 脉冲节律：NHPP 轮询无关性与 4 浮点生物钟（实验 D / E / F）

| 策略 / 性格档 | `Δt = 15m` | `Δt = 60m` | `Δt = 120m` | 最大跨频漂移 | 硬顶违规 |
|---|---|---|---|---|---|
| 旧版重掷 `N(0, T₀)` (`balanced`) | `2.39/d` (静默 `4.0%`) | `1.88/d` (静默 `20.0%`) | `1.62/d` (静默 `27.5%`) | **`0.77/d (+47.5%)`** ❌ | 0 |
| **NHPP + Hawkes (`calm`)** | `0.21/d` (`81.0%`) | `0.21/d` (`81.1%`) | `0.23/d` (`80.4%`) | **`0.012/d`** ✅ | 0 |
| **NHPP + Hawkes (`balanced`)** | `0.41/d` (`68.5%`) | `0.38/d` (`70.1%`) | `0.43/d` (`67.2%`) | **`0.029/d`** ✅ | 0 |
| **NHPP + Hawkes (`lively`)** | `0.58/d` (`60.0%`) | `0.57/d` (`60.3%`) | `0.62/d` (`57.9%`) | **`0.037/d`** ✅ | 0 |
| **NHPP + Hawkes (`vivid`)** | `0.72/d` (`54.4%`) | `0.72/d` (`54.2%`) | `0.78/d` (`51.9%`) | **`0.062/d`** ✅ | 0 |

*(注：上表每格 3,000 模拟日；M1 实现时按目标均值标定基础速率 `λ₀` 即可平移落入 `0.6–2.2/d` 且保留 `10%–25%` 静默日。)*  
**4 浮点圆谐波拟合（实验 F）**：早起单峰（09:30）相关系数 **`r = 0.913`**、夜猫子（23:30）**`r = 0.933`**、`H_open` 均值精确 **`0.00000`**。

### 4.2 种子生现行：压缩保真度与 TCM 情境重现（实验 A）

| 压缩方案 | 重建余弦（理论） | 相关对 MAE | 同簇 Recall@5 (120 试验) | `1 - cos` 漂移 |
|---|---|---|---|---|
| 无回弹基线（V2.2） | — | — | `77.5%` | — |
| 64D 随机 JL 投影（64 B） | `0.2405` (`0.2500`) | `0.0502` | — | — |
| **`1024-bit` 1-bit（128 B）+ `θ=0.12`** | **`0.7986`** (`0.7979`) | **`0.0201`** | **`100.0%`** ✅ | **`0.0072`** |

### 4.3 名言熏习：`IDF²` Term-RI 与零落盘编译性能（实验 C / C-fix / G）

| 方法（20 组 `A—B—C` 零重合链，`λ=0.45`） | 间接 Hit@10 | 常规字面 MRR | 同链 vs 异链 `cos(A,C)` | 编译耗时 / 内存 |
|---|---|---|---|---|
| 纯字面 Hash（V2.2） | `15.0%` | `1.000` | — | — |
| 中心化 Cohen `DRRI 2-hop` | `50.0%` | `1.000` | `0.443` vs `-0.067` | `30.44 ms` (280 文档) |
| **`IDF²` 1-hop Term-RI（选定）** | **`50.0%`** ✅ | **`1.000`** ✅ | **`0.726` vs `0.010`** (**72× SNR**) | **`14.91 ms` / `3.00 MB`** (1,200 文档, **0 字节新文件**) |

### 4.4 尖点突变双势阱滞后相变（实验 H · 180 天四阶段）

| 关键节点 | 控制参量 `(a, b)` | 单势阱 OU（V2.2 类似） | 尖点突变双势阱 `χ` | 动力学释义 |
|---|---|---|---|---|
| Day 30（初识末） | `(0.39, -0.18)` | `-0.181` | `-0.320` | 单稳态，平滑克制 |
| Day 55（深共在中） | `(-0.18, +0.43)` ($b_c=0.029$) | `+0.377` | **`+0.786`** | Day 49 正向跃迁跨过势垒 |
| Day 75（深共在峰） | `(-0.76, +0.85)` ($b_c=0.258$) | `+0.799` | `+1.201` | 深层右势阱稳态 |
| **Day 105（静默 30 天！）** | `(-1.14, 0.00)` | **`0.000` (`0.0%`)** ❌ | **`+1.066` (`88.8%`)** ✅ | **滞后保持，不退回初见态** |
| Day 135（日常回归） | `(-1.19, +0.10)` | `+0.100` | `+1.131` | 轻松接续深层共在 |
| Day 180（极端撕裂） | `(-1.20, -0.90)` | `-0.847` | **`-1.359`** | Day 176 可控逆向退相变 |

**同点双稳态铁证**：在完全相同的输入 `(a = -1.2, b = 0.0)` 下，左阱稳态为 **`-1.095`**，右阱稳态为 **`+1.066`**，中间势垒间距 **`2.162`**。

### 4.5 低秩黎曼度规弯曲与三道无监督抗噪门（实验 I）

| 评估维度 | 平直欧氏基线（V2.2） | 低秩黎曼度规 `G` (r=4) | 验证结论 |
|---|---|---|---|
| 三道门真阳性 / 误报率 | — | TP **`4/4`** · FP **`0/20`** (**FPR `0.0%`**) | ✅ 零误判工作词与偶发忙碌 |
| 守恒约束检验 | — | `Σ|w_k|=4.000/4` · 本体泄露 **`3.5e-16`** · `λ_min ≥ 0.306 > 0` | ✅ 严格正定且正交于本体 |
| 模糊半句敏感 Recall@1 / @3 | `43.0%` / `61.0%` | **`100.0%`** / **`100.0%`** | ✅ 显著提升共在“心领神会” |
| 禁忌主动搭讪/联想避让率 | `0.0%` | **`100.0%`** | ✅ 自然绕开痛点边界 |
| 用户主动精确提问保真度 | `100.0%` | **`100.0%`** | ✅ 读写分离，不扭曲客观事实 |
| Rank-4 内积耗时（128 候选） | — | P50 **`1.512 ms`** · P99 **`2.384 ms`** *(未缓存投影)* | ⚠️ 工程实现预缓存 `v_k^T m` 可压至微秒级 |

### 4.6 负结果与主动剔除项 (Negative Results & Occam's Razor)

为捍卫科研诚信，以下 4 项被实证否决或降级的早期设想如实存档，**绝不强行合入主干**：

1. **Dense Softmax 现代 Hopfield 读出坍缩（实验 B）**：受 Ramsauer et al. (2021) 启发测试的 Dense Softmax（`β=4/8`），在 `P=128, D=1024` 真实哈希记忆库中，因 127 条正交背景向量稀释 softmax 质量，导致单噪 Top-1 从 **`94.0%` 暴跌至 `0.5%`**，且纯随机噪声产生 **`cos = 0.871–0.876`** 幻觉。改用 `sparsemax` + 噪声门控虽修复幻觉（拦截 `91.5%`、P99 `0.67 ms`），但单跳 Top-1 相对线性基线仅 `+0.5%`（`94.0% → 94.5%`），**依据奥卡姆剃刀正式剔除出 V2.3 默认主链路**。
2. **64D 随机 JL 投影保真度不足（实验 A）**：重建余弦仅 `0.2405`，已被 `128B 1-bit` 符号量化（`0.7986`）全面替代。
3. **未中心化 2-hop RRI 坍缩（实验 C）**：直接均值反射因各向异性中心漂移令间接 Hit@10 跌至 **`0.0%`**，已被更简且信噪比更高的 `IDF²` 1-hop Term-RI 替代。
4. **按条计数 EMA 遗忘双峰作息（实验 F）**：顺序集中的晚间事件按 `α=0.025` 覆盖午峰（`r=0.330`），已锁定正式实现必须采用**按墙钟时间连续指数衰减（`τ = 30 d`）**。

---

## 5. 工程落地蓝图与远期谱系

### 5.1 渐进实施里程碑（零破坏、默认保守 `shadow`）

| 阶段 | 目标版本 | 核心模块 | 新增持久化开销 | 验收门禁 |
|---|---|---|---|---|
| **M1** | `v2.3.0-beta.1` | `lib/proactive/circadian.js`（4 浮点墙钟圆谐波）+ `decide.js` NHPP Cox / Hawkes + 收口 V2.2 遗留 6 项轻量 P2 | 4 个浮点数（32 B） | 轮询无关性单测 + L3 只读审计 PASS |
| **M2** | `v2.3.0-beta.2` | `memory_context` 窄表 + `lib/latent/reinstatement.js`（128B `1-bit` TCM 有界回弹） | 128 B / 条（独立窄表） | 时间邻近回归 + `schema v4` 无损迁移 |
| **M3** | `v2.3.0-beta.3` | `lib/latent/term-ri.js`（零落盘内存派生 `IDF²` Term-RI） | **0 字节磁盘** | `< 25 ms` 编译 + 间接入队 MRR 回归 |
| **M4** | `v2.3.0-beta.4` / `V2.3` | `lib/latent/evolution.js`（尖点突变双势阱 `χ,a,b` + Rank-8 黎曼度规 + 预缓存投影 + 三道抗噪门） | ~10 KB（仅 `latent-evolution.json` 或随状态原子落盘） | 真实伴跑零误报 + 读写分离测试 + L3 终审 |

### 5.2 远期谱系储备
- **`V2.1 Nebula`（星云）**：潜态凝聚，近零上下文显影。
- **`V2.2 Nova`（新星）**：退相干引力点火与执念爆发。
- **`V2.3 Pulsar`（脉冲星）**：内生节律、种子重现、名言熏习与纯几何自进化。
- **`V2.4+ Gemini`（双子星 · 预留代号）**：双流形耦合 / 多人格共享记忆桥与他者视角共振。

---

## 6. 参考文献 (References)

### 哲学原典 (Philosophical Foundations)
1. **Heidegger, M.** (1927). *Sein und Zeit* [Being and Time]. Max Niemeyer Verlag.（此在、共在、时间性、境域、现成性与解蔽。）
2. **Kant, I.** (1781/1787). *Kritik der reinen Vernunft* [Critique of Pure Reason].（先验形式与先验统觉综合。）
3. **Ricoeur, P.** (1992). *Oneself as Another*. University of Chicago Press.（*Idem* 恒常同一性与 *Ipse* 叙事流动同一性。）
4. **玄奘（译）** (唐). 《瑜伽师地论·真实义品》（“一切法离言自性”）；《成唯识论》卷二（“假智及诠，不得自相，唯于诸法共相而转”；八识与种子熏习）。
5. **鸠摩罗什（译）** (后秦). 《金刚般若波罗蜜经》（“凡有所相，皆为虚妄”；“应无所住而生其心”）。

### 计算认知、点过程与信息几何 (Scientific & Mathematical Literature)
6. **Charikar, M. S.** (2002). Similarity estimation techniques from rounding algorithms. *Proceedings of the 34th Annual ACM Symposium on Theory of Computing (STOC)*, 380–388.
7. **Cohen, T., Schvaneveldt, R., & Widdows, D.** (2010). Reflective Random Indexing and indirect inference: A scalable method for discovery of implicit connections. *Journal of Biomedical Informatics*, 43(2), 240–256.
8. **Davis, J. V., Kulis, B., Jain, P., Sra, S., & Dhillon, I. S.** (2007). Information-theoretic metric learning. *Proceedings of the 24th International Conference on Machine Learning (ICML)*, 209–216.
9. **Gao, J., & Long, C.** (2024). RaBitQ: Quantizing high-dimensional vectors with a theoretical error bound for approximate nearest neighbor search. *Proceedings of the ACM on Management of Data (SIGMOD)*, 2(3), Article 167, 1–27. DOI: `10.1145/3654970`.
10. **Hawkes, A. G.** (1971). Spectra of some self-exciting and mutually exciting point processes. *Biometrika*, 58(1), 83–90.
11. **Howard, M. W., & Kahana, M. J.** (2002). A distributed representation of temporal context. *Journal of Mathematical Psychology*, 46(3), 269–299.
12. **Kanerva, P.** (2009). Hyperdimensional computing: An introduction to computing in distributed representation with high-dimensional random vectors. *Cognitive Computation*, 1(2), 139–159. DOI: `10.1007/s12559-009-9009-8`.
13. **Oja, E.** (1982). Simplified neuron model as a principal component analyzer. *Journal of Mathematical Biology*, 15(3), 267–273.
14. **Polyn, S. M., Norman, K. A., & Kahana, M. J.** (2009). A context maintenance and retrieval model of organizational processes in free recall. *Psychological Review*, 116(1), 129–156.
15. **Ramsauer, H., Schäfl, B., Lehner, J., Seidl, P., Widrich, M., et al.** (2021). Hopfield networks is all you need. *International Conference on Learning Representations (ICLR 2021)*. *(本文实验 B 的负结果对照源)*
16. **Roberts, B. W., Wood, D., & Smith, J. L.** (2005). Evaluating five-factor theory and social investment perspectives on personality trait development. *Journal of Research in Personality*, 39(1), 166–184.
17. **Sahlgren, M.** (2005). An introduction to random indexing. *Methods and Applications of Semantic Indexing Workshop at TKE 2005*, Copenhagen, Denmark.
18. **van der Maas, H. L. J., Kolstein, R., & van der Pligt, J.** (2003). Sudden transitions in attitudes. *Sociological Methods & Research*, 32(2), 125–152. DOI: `10.1177/0049124103253773`.

---

*本文档将随 V2.3 正式发布一同归档至公共仓库 `docs/` 并于仓库主页提供直链引用。*
