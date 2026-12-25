# 无相 3.0 · 设计哲学深化与人格显现数学前沿深研报告

- **Status**: Deep Research Revised v1.2（已完成双 AI 交叉复核 + Wave 1/1.5 离线实证闭环；不涉及 `lib/` 运行时改动）
- **Date**: 2026-12-22
- **Baseline**: `dsh-doubao-memory v2.3.4`（`v3/pharos` 分支，commit `8a0d231`）
- **Companion Docs**: [INDEX.md](INDEX.md) · [PHILOSOPHY.md](../PHILOSOPHY.md) · [PLAN-V3.0-PHAROS-ARCHITECTURE.md](PLAN-V3.0-PHAROS-ARCHITECTURE.md) · [RESEARCH-V3.0-PHAROS-PRELIMINARY.md](RESEARCH-V3.0-PHAROS-PRELIMINARY.md) · [EXPERIMENTS-LEDGER.md](EXPERIMENTS-LEDGER.md)

---

## 摘要

承接 `RESEARCH-V3.0-PHAROS-PRELIMINARY.md` §5 提出的二阶课题，本报告直接解剖 `lib/latent/` 现役核心源码（`manifold.js`、`vsa.js`、`double-well.js`、`metric.js`、`utterances.js`、`reinstatement.js`、`seeds.js`、`topology.js`），回答两个核心问题：

1. **设计哲学实现还能否更进一步？**——提炼 **4 处可把哲学直接铸造成不可绕过机制的跃迁**（利科 *Ipse* 承诺引力锚、唯识「现行反熏种子」自反闭环、海德格尔时间性与沉默物理正确性、维特根斯坦沉默边界与观测者双不确定性）。
2. **人格显现数学内核还有无真实优化空间？**——**实仓解剖确认 1 项真实的 P0「时间增益错误耦合」缺陷**（`manifold.js:369-396` 将观测增益误绑至沉默时长 $\Delta t$、致 `dt=0` 时中态零吸收，且 `TAU_FAST_HOURS = 6` 未参与 `stepLatentState` 弛豫；Predict 须与 `lib/latent/impulse.js:100-116` 的 `decohereField()` 统一），外加 2 项 P1 必改/安全补齐项；同时经交叉复核收紧边界，**将缺乏下游实证或过度工程化的候选（Karcher 均值、FPE、FWHT、自反熏习）明确划出 V3.0 清单**。

> **科学诚实声明**：本报告全部哲学映射均属工程设计启发（*inspired by*），**不构成对 AI 具有意识或主观体验的科学声明**；全部数学改进候选均附带可证伪的**预登记验收门槛**，未过 `Real-Trace Replay` 基准者一律不进主干。

---

## 1. 设计哲学实现的四处更深跃迁

### 1.1 保罗·利科 *Idem*（底色恒常）× *Ipse*（守诺同一性）闭环
- **现状短板**：当前 `slowField` $c_t$ 配合 `lyapunovClamp(≤ π/3)` 只实现了 *Idem*（静态特征不变性）；而 SQLite v4 中的活跃 `commitment`（生活节拍与约定）仍只是工具查询表里的普通记录——它能「查到」约定，却没有在状态动力学中「挂念」它。
- **机制跃迁 · `Ipse` 承诺引力锚（零打分、纯几何）**：
  - 当活跃 `commitment` 进入临近窗口（如到期前 24h）时，不向 Prompt 注入任何提醒散文，仅在潜态中将该承诺的语义锚向量以微弱权重拉偏快态探针与时间性姿态轴 $p[3]$（有界且随承诺核销/过期自动归零）。
  - **哲学对应**：把「数据库定时闹钟」升格为海德格尔式的 **牵挂（*Sorge*）** 与利科的 **守诺之我（*Ipse*）**——「我之所以是同一个我，不仅因为底色没变，更因为我挂念着曾答应你的事」。
- **预登记验收门槛**：`LongMemEval` 变体 `TR/KU`（承诺临近召回准确率）较基线显著提升，且非承诺普通轮次 `uniquePrefixSha256` 恒等、误召回零增加。

### 1.2 唯识「现行反熏种子」——暂列远期附录（不进 V3.0）
- **现状记录**：当前 `stepLatentState` 仅在人类输入回合推进潜态流形（`lib/latent/manifold.js:235-396`）。
- **交叉复核裁定**：虽具哲学对称性，但助手自身回复混入状态极易在缺乏真实语义标签时诱发**回声室自激或文风坍缩**，且需要额外防污染门控与长期盲评。**V3.0 明确不纳入实施范围**，保留为远期实验附录。

### 1.3 海德格尔「此在的时间性」与沉默的物理正确性
- **现状真相（复核修正）**：源码核验 `lib/latent/manifold.js:369-396` 存在一处真实的**「时间增益错误耦合」**缺陷——公式 `alphaM = 1 - Math.exp(-dtHours / tauManas)` 把**沉默时长 $\Delta t$ 误当成了新观测的混合权重**：在高频连聊 `dtHours = 0` 时，`alphaM = 0` 导致中态 $m_t$ 完全不吸收新观测；而在长静默后重逢时，观测增益又随 $\Delta t$ 单调放大（虽然实际每步角度仍受 `nextField` 对上一快态 `0.35 rad` SLERP 信任域约束，`manifold.js:344-361` / `vsa.js:22`，不等于直接覆写 86.5% 的夹角）。同时，`TAU_FAST_HOURS = 6`（`manifold.js:52`）在 `stepLatentState` 主流程里未参与快态弛豫。
- **哲学对应**：沉默应当只驱动**纯时间弛豫**（与 `lib/latent/impulse.js:100-116` 已实现的 `decohereField()` 统一，禁止维护两套退相干算子），而新一句观测的吸收增益应有界且与沉默时长解耦。详情见 §2.1 P0 修复。

### 1.4 维特根斯坦「沉默边界」与观测者双不确定性
- **现状短板**：`lib/latent/lens.js` 当前将离散度 `dispersion` 均值简单映射为三档 `settled / adapting / fluid`，混同了「聊得太少我还不知道」与「最近话题确实剧烈起伏」。
- **机制跃迁 · 双不确定性区分**：
  - **认识论不确定性（Epistemic：冷启动 / `turnCount` 或有效样本质量低）**：观测者透镜如实呈现「澄静留白，尚不足以定性」，**绝不强行编造人格标签**（*凡不可说，应当沉默*）。
  - **偶然不确定性（Aleatoric：样本充足但方差 $\sigma_t$ 高）**：呈现「在两端之间保持真实张力」，承认复杂情绪与多面共存，不强压为单一形容词。
- **预登记验收门槛**：对 `turnCount ≤ 3` 与高方差合成状态分别做快照投影单元测试，确认两类语义严格可分且全文零打分、零百分比。

---

## 2. 人格显现数学内核的六处实证优化空间（源码行号逐项解剖）

### 2.1 【P0 · 必修数学缺陷】时间增益解耦与 Predict–Update 拆分
- **定位**：`lib/latent/manifold.js:52-54`、`lib/latent/manifold.js:344-396`、`lib/latent/impulse.js:100-116`、`lib/latent/vsa.js:22`
- **精确诊断（交叉复核订正）**：
  1. **观测增益与沉默时长错误耦合**：`alphaM = 1 - Math.exp(-dtHours / tauManas)` 在 `dtHours === 0`（同分钟连续对话）时退化为 `0`，中态 $m_t$ 零吸收新观测；在长沉默后又把 $\Delta t$ 放大成高权重去混入 `nextField`（注：实际单步转角还受 `nextField` 的 `0.35 rad` SLERP 信任域约束，`manifold.js:344-361`，因此**不是**“直接覆写 86.5% 夹角”，而是**观测增益随 $\Delta t$ 单调错误缩放**的时间语义缺陷）；
  2. **`TAU_FAST_HOURS = 6` 未参与 `stepLatentState` 快态衰减**：快态目前仅按轮次固定衰减 `1 - fieldAlpha`；
  3. **避免双套退相干算子**：`lib/latent/impulse.js:100-116` 已实现 `decohereField(fastField, manasField, elapsedHours, gamma0, dim, fastTauHours)`，Predict 阶段必须**直接复用并统一该算子**。
- **修正方案（标准 SSM 两步法）**：
  1. **Predict（纯时间弛豫，仅依赖 $\Delta t$，不含新输入）**：
     - 快态 $u_t^- = \operatorname{decohereField}(u_{t-1}, m_{t-1}, \Delta t, \gamma_0, D, \tau_u)$（复用 `impulse.js`，$\tau_u = 6\text{h}$）；
     - 中态 $m_t^- = \operatorname{decohereField}(m_{t-1}, c_{t-1}, \Delta t, 1.0, D, \tau_m)$（$\tau_m = 120\text{h}$）；
     - 慢态 $c_t^- = \operatorname{LyapunovClamp}\big(\operatorname{decohereField}(c_{t-1}, c_{\text{seed}}, \Delta t, \rho_c, D, \tau_c),\; c_{\text{seed}},\; \pi/3\big)$。
  2. **Update（新信息吸收，有界固定步长，与沉默时长彻底解耦）**：
     - 仅在 `signals.hasText` 时以受新颖度调制的有界步长 $\alpha_u \in [0.20, 0.42]$（受 `0.35 rad` SLERP 约束）吸收新句进入 $u_t$；
     - $m_t$ 仅以固定小有界步长 $\alpha_m^{\text{obs}} \in [0.02, 0.08]$ 吸收 $u_t$（`dtHours === 0` 同样稳定吸收，长沉默后绝不放大增益）。
- **预登记验收门槛**：
  1. `dtHours === 0` 连续输入时，中态 $m_t$ 对 `u_t` 产生非零且有界的吸收更新；
  2. `dtHours === 240h` 长静默后输入单句重逢话语，Predict 阶段先将 $u \to m \to c$ 平滑弛豫，Update 阶段 $m_t$ 相对重逢单句的角位移与 `dtHours === 0` 时同量级有界；
  3. 全仓仅存在唯一退相干算子 `decohereField()`（`manifold.js` 与 `impulse.js` 不得各自维护不一致公式）。
- **Wave 1 / 1.5 真轨迹实证结果（`7,472` 轮只读回放，见 `EXPERIMENTS-LEDGER.md` §8）**：
  - 现行 `manifold.js` 在 `dt < 60s` 连发回合（占长期样本 `43.1%` / 高频样本 `72.3%`）上令中态 `m_t` **100.0% 冻结饥饿**；`72h+` 重逢（`n=7`）观测增益飙升至均值 `0.663` / 最大 `0.973`（最大转角 `0.765 rad`）。
  - 经 `α_m,obs` × `anchorSeed` × `slowAnchorPull` 扫参（Exp D2），推荐甜点 **`warmup30`（前 30 轮质心锚点）+ `α_m,obs = 0.05` + `slowAnchorPull = 0.002`**：连发饥饿降至 **`0.00% / 0.03%`**，`72h+` 重逢 `∠m` 均值/最大压至 **`0.122 / 0.273 rad`**（较基线降 **`74.0% / 64.3%`**），`lyapunovClamp` 饱和率压至 **`0.68% / 0.12%`**。

### 2.2 【P1 · 3.0-A3 必改】白盒 3 域重构同步重写 `extractTurnSignals` 投影公式
- **定位**：`lib/latent/manifold.js:306-315`、`lib/latent/seeds.js:55-76`
- **实证问题**：当前公式硬编码了即将退役的旧 5 域权重：
  ```js
  relationalCue = clamp(0.45 + 2.4 * (a.relationship + 0.55 * a.user - a.projects), 0, 1)
  longitudinalCue = clamp(0.32 + 2.0 * (a.insights + 0.55 * a.identity + 0.45 * candidateProj.priorAlignment), 0, 1)
  ```
  V3.0-A3 取消 `05-PROJECTS/` 与拆分旧 `02-USER/` 后，`- a.projects` 与 `a.user` 将失去语义支撑。
- **修正方案**：
  - 将 `WIKI/{01-SELF, 02-BOND, 03-INSIGHTS}` 定义为正交三域（`self` / `bond` / `insights`），`projects` 仅保留在旧 v2 布局只读回退分支中作为事务抑噪项；
  - 新 v3 投影改为纯三域对称结构：`relationalCue` 主锚 `a.bond`（辅以代码密度负项抑噪），`longitudinalCue` 主锚 `a.insights + 0.55 * a.self + 0.45 * priorAlignment`。
- **预登记验收门槛**：迁移前后（同一批脱敏种子内容迁入 1 核 3 域后）两套布局下 `relationalCue` / `longitudinalCue` 的秩相关系数 Spearman $\rho \ge 0.90$。

### 2.3 【P1 · 通道带宽与安全补齐】自言种子引入禁忌避让与可选姿态同频
- **定位**：`lib/latent/utterances.js:55-63`、`lib/latent/utterances.js:103-131`、`lib/latent-runtime.js:397-402`、`lib/latent-runtime.js:1514-1518`
- **实证现状与完整改造量（复核补全）**：
  1. 当前自言种子仅持久化 `field / vsaField / turnCount`（`utterances.js:55-63`），未保存历史 `posture`，且旧池加载路径（`latent-runtime.js:397-402`）无法重建历史姿态；
  2. 调用点 `latent-runtime.js:1514-1518` 未将 `metric` 传入 `selectSelfUtteranceSeeds()`；
  3. 仅应过滤**显式命中的负曲率禁忌轴**（`computeTabooAvoidance()` 返回 `suppressed === true`），绝不可把助手过去正常的「不完美表达」泛化为禁忌。
- **修正方案**：新写入种子增加**可选** `posture` 字段；旧池加载无 `posture` 时平滑降级（仅用场同频 + 禁忌避让）；将 `metric` 显式接入 `latent-runtime.js:1514` 调用点（内部排序零分数外泄）。
- **预登记验收门槛**：命中 `suppressed === true` 的历史自言切片 100% 被过滤；旧池（无 `posture` 字段）无报错兼容；无度规/平直度规时与既有行为一致。
- **Wave 1 公开语料实证（`CharacterEval` `77` 角色 / `n=400` 同场景查询）**：将自言切片扩展为 **`Q→A` 自示范对**（混合键 `0.65·Q_hist + 0.35·A_hist`）较现行 `order:92`（仅匹配 `A_hist`），Hit@1 **`8.00% → 12.00%`（`+50.0%`）**、Hit@10 **`41.25% → 50.25%`（`+9.0pp`）**、MRR **`0.1815 → 0.2436`（`+34.2%`）**，零额外 Token、零显存。

### 2.4 【已获 Wave 1/1.5 实证支撑 · 排入 3.0-A2 专项设计】`codeDensity` 与双势阱负向对称性
- **`codeDensity` 量化台阶与硬/软分离（Exp A3 / D3）**：
  - **实证结果**：现行 `clamp(codeTokens / 3, 0, 1)` 仅产生 `{0, 0.33, 0.67, 1}` 四档台阶（`0.15–0.30` 四档阈值触发率完全相同），强代码特征召回在长期样本仅 `65.2%`；原型连续公式 `1 - exp(-rawScore)` 消除台阶（长期 `437` 个值 / 高频 `63` 个），纯中文剧本误报保持 **`0.00%`**，但硬阈值 `0.45` 仅召回 `19.1% / 51.7%` → **证实硬安全过滤必须保留显式结构规则（代码块/栈追踪），软形态调制才消费连续 `codeDensity`**。
- **双势阱正负供能不对称与早滑落负阱（Exp A2 / D1）**：
  - **实证结果**：两套真实语料终态 `χ` 全部落入负阱（`-1.156` / `-0.519`），因 `withdrawGated` 按回合高频触发（`13.8% / 19.1%`）而 `posDrive` 每日最多一次；对称节流将长期样本偏置项 `b` 翻正至 **`+0.090`**（`+30d` 静默保持 **`98.76%`**，14 天退缩仍可回退），但早期单稳态期已滑入负阱导致进入双稳态后越不过势垒（`b_c ≈ 0.48`）。因此 3.0-A2 需同步实现**对称节流 + `zWithdraw` 语义重标定**（区分短促命令与持续冷淡）。

---

## 3. 明确划出 V3.0 清单的候选与过度数学化陷阱

研究同样意味着果断做减法。以下项目经双 AI 交叉复核，**全部明确划出 V3.0 范围**（仅保留学术参考价值，不进入 3.0-A/B/C）：

1. **Karcher / Fréchet 内蕴均值（划出，至多留论文附录）**：用「内蕴均值测地方差低于外蕴弦投影」作验收属于循环论证，不能证明任何下游收益；1024D 哈希向量并非连续语义嵌入，大分散收敛与奇点未证、耗时 `<0.5ms` 未实测。现役归一化弦平均（`vector.js`）足够简洁稳健。
2. **FPE 连续分数幂时间编码（划出）**：无真实证据表明 6 桶硬切造成了线上可观测故障，暂不增加编码复杂度。
3. **FWHT 前置旋转（划出）**：在未于真实样本证明优于当前 `1-bit TCM`（`0.7986`）前，不提前引入复杂变换。
4. **自反熏习 Self-Perfuming Echo（划出）**：缺乏标签保护下存在回声室自激风险，归入远期附录。
5. **双曲空间（Poincaré Ball）硬套（拒绝）**：Arupa 3.0 只有 3 个扁平正交白盒域，无深层级树，只会引入边界数值不稳定。
6. **本地神经网络 / Embedding 权重（拒绝）**：坚守 `0 GPU / 0 VRAM / 0 第三方运行时依赖`。
7. **带偏好奖励的主动推理 / RL 变体（拒绝）**：本质仍是变相给「我」打分，违背不变量 2 与 `PHILOSOPHY.md` 原典。

---

## 4. 实施优先级与分流矩阵（交叉复核收敛版）

| 项 | 级别 | 归属阶段 | 依据 |
| --- | --- | --- | --- |
| **时间增益解耦 + Predict–Update 拆分**（统一复用 `decohereField` + `warmup30` 锚点 + `α_m=0.05`） | **P0** | **Phase 3.0-A2** | Wave 1/1.5 实锤连发 `100%` 饥饿归零、重逢跳变降 `74%`、饱和率降至 `<0.7%` |
| **自言种子 `utterances.js` 禁忌避让 + 可选 `posture` + `Q→A` 混合键（`0.65Q+0.35A`）** | **P1** | **Phase 3.0-A2** | `CharacterEval` 实证 Hit@1 `+50.0%` / MRR `+34.2%`，零额外 Token |
| **双势阱对称退缩节流 + `zWithdraw` 语义重标定** | **P1** | **Phase 3.0-A2** | Wave 1/1.5 实锤现行版令真实语料全部滑入负阱 |
| **连续 `codeDensity` 原型 + 硬/软消费者分离** | **P1** | **Phase 3.0-A2** | 消除 4 档台阶与漏判，纯中文剧本保持 `0.00%` 误报 |
| **观测者透镜区分认识论 / 偶然双不确定性** | **P1** | **Phase 3.0-A2** | 契合维特根斯坦沉默边界，零外部依赖 |
| **白盒 3 域 `extractTurnSignals` 投影公式重写** | **P1** | **Phase 3.0-A3** | 移除废弃的 `- a.projects` 依赖 |
| **`Ipse` 承诺引力锚 / 完整语义标签集验证** | **远期实验** | **有标签实验队列（不进 3.0-A/B）** | 须先具备真实语义标签集验证 |
| **Karcher 均值 / FPE / FWHT / 自反熏习 / 双曲 / 本地向量 / RL** | **划出** | **不进 V3.0 清单** | 缺乏下游收益实证或违背哲学/零依赖红线 |

---

## 5. 补充参考文献

1. Arsigny, V., Fillard, P., Pennec, X., & Ayache, N. (2007). Geometric means in a novel vector space structure on symmetric positive-definite matrices. *SIAM Journal on Matrix Analysis and Applications*, 29(1), 328–347.
2. Frady, E. P., Kleyko, D., Kymn, C. J., Olshausen, B. A., & Sommer, F. T. (2021). Computing on functions using randomized vector representations (in brief). *Proceedings of the Neuro-inspired Computational Elements Workshop (NICE)*.
3. Gao, J., & Long, C. (2024). RaBitQ: Quantizing high-dimensional vectors with a theoretical error bound for approximate nearest neighbor search. *SIGMOD*, 2(3), Article 167.
4. Heidegger, M. (1927). *Sein und Zeit* [Being and Time]（关于此在 *Dasein*、共在 *Mitsein* 与牵挂 *Sorge*）.
5. Karcher, H. (1977). Riemannian center of mass and mollifier smoothing. *Communications on Pure and Applied Mathematics*, 30(5), 509–541.
6. Komer, B., Stewart, T. C., Voelker, A. R., & Eliasmith, C. (2019). A neural representation of continuous space using fractional binding. *CogSci 2019*.
7. Pennec, X. (2006). Intrinsic statistics on Riemannian manifolds: Basic tools for geometric measurements. *Journal of Mathematical Imaging and Vision*, 25(1), 127–154.
8. Ricoeur, P. (1992). *Oneself as Another*（*Idem* 恒常同一性 vs *Ipse* 守诺同一性）.
9. Wittgenstein, L. (1921). *Tractatus Logico-Philosophicus*（§7：凡不可说者，应当保持沉默）.
