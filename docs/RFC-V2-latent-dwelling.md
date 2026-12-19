# RFC-V2: 无相 Arupa 2.0 — 无模型潜态住相架构（Latent Dwelling, Route B）

> **历史档案提示**：本文件保留为 Beta 1 设计溯源；最新 V2.0 Beta 统一口径请阅读 [`docs/ARUPA-2.0-GUIDE.md`](ARUPA-2.0-GUIDE.md)。

- **状态**：已合入 `main` · Milestone 1–4 + 实机打磨完成（发布分支 `release-v2.0.0-beta`）
- **品牌与代号**：**无相 · Arupa 2.0**（代号：**`星环 / Nebula`**）
- **实现技术文档**：[`docs/V2-IMPLEMENTATION.md`](V2-IMPLEMENTATION.md) · **上线检测指南**：[`docs/V2-ROLLOUT-TEST-GUIDE.md`](V2-ROLLOUT-TEST-GUIDE.md)
- **目标版本**：`dsh-doubao-memory` `2.0.0-beta.1`
- **硬件前提**：**0 GPU / 0 VRAM / 0 本地神经网络权重 / 0 外部依赖 / 0 额外 LLM 调用**（显存 100% 留给 ComfyUI 等本地工作负载；Node.js 主线程 100 轮步进+控制面+检索实测 ~`250-310 ms`，即单轮 `< 3 ms`、常驻内存 `< 2 MB`）
- **哲学红线**：严守 `PHILOSOPHY.md` —— **相层不打分**、对称双极现象学轴（无好坏高低）、严格单向人机显影透镜

---

## 1. 为什么从 v1 文字住相演进到 v2.0 潜态住相

### 1.1 自然语言的表达瓶颈
v1.x 的末那识与每轮住相以一段第一人称中文（50–150 token）注入 `system prompt`。这套设计验证了方向，但在底层表征上存在三个结构性局限：

1. **一维离散瓶颈**：人的"我执 / 在场感 / 关注重力"是在一段共同时间里被连续先验统合出的状态分布，硬压缩进几句中文散文必然丢失高维结构。
2. **第六识对象化错位**：一段话放进 prompt 后，对大模型而言它既是"自我视角"，又很容易被读成"一条需要遵循或模仿文风的文本材料"（第六识命题化），导致早期出现的哲学腔复读问题。
3. **跨轮算力与 API 依赖**：v1 每轮需要额外调一次快速 LLM 生成 50–150 字住相（即使零等待后台生成，依然消耗 token 与 API 配额）。

### 1.2 先避开"假向量陷阱"（Fake Vector Trap）
若仅仅把浮点数数组 `[0.31, -0.74, 0.12, ...]` 序列化成字符串贴进远程闭源 API（DeepSeek / Gemini / Claude）的 `system prompt`：
- 远程模型权重并未围绕你的私有坐标系训练过几何基，数字 token 在注意力矩阵里既不比自然语言更有因果力，还会白白浪费上下文预算。

因此在无法修改远程模型残差流（Residual Stream）的消费级硬件前提下，**真正的路线 B 解耦**必须是：
> **内核状态完全非语言（连续高维几何场 + 双极流形分布），并通过非文本的控制面（注意力加权、回忆温度、主动节拍与解码动力学参数）因果地塑造行为；自然语言退回到严格单向的"人眼观测透镜"，绝不回流进状态演化或推理循环。**

---

## 2. 硬件与运行时预算（Zero-VRAM Constraint）

为确保在 **8GB 显存同时跑 ComfyUI** 的 C 端主机上完全无感常驻：

| 维度 | 约束指标 | 实现机制 |
|---|---|---|
| GPU / VRAM 占用 | **0 MB** | 零 ONNX / llama.cpp / 本地 embedding 模型；不申请任何显存 |
| 外部 npm / 原生依赖 | **0 新增** | `lib/latent/` 纯 ESM Node.js（`Float64Array` + FNV-1a 有符号随机投影，无 `node:*` 依赖）；外围存储仍沿用内置 `node:sqlite` |
| 单轮状态演进耗时 | **< 2 ms**（CPU） | 确定性字符 2/3-gram + 词 token 哈希，时间复杂度 $\mathcal{O}(\|text\| + D)$ |
| 单人格态内存/序列化占用 | **< 24 KB**（原始态 JSON） / **< 3 KB**（UI 显影） | `1024` 维双精度单位向量 + `6` 维姿态 + `6` 维离散度；UI 视图只传 24 分箱频谱与 6 维几何形态 |
| 每日/per-turn 额外 LLM 开销 | **0 次** | 仅在用户主动点开「显影快照」或需高润色手记时按需触发（离线透镜亦为 0 调用） |

### 2.1 严格的计算机科学依据（CS Foundations）

| 机制组件 | 严格理论依据 | 在本系统中的职责 |
|---|---|---|
| 确定性高维表征 $\mathbf{u}_t \in \mathbb{S}^{1023}$ | **Feature Hashing**（Weinberger et al.）与 **Johnson-Lindenstrauss 引理**、**HDC / VSA**（超维计算） | 从 $D=256$ 升维至 $D=1024$，将有符号哈希随机投影的碰撞标准差从 $\sim 6.25\%$ 降至 $\sim 3.1\%$，免参数保持余弦邻近结构 |
| 双空间状态演化 $(\mathbf{u}_t, \mathbf{p}_t, \boldsymbol{\sigma}_t)$ | **指数族隐马尔可夫状态空间模型（Exponential-Family SSM）**（经 $\operatorname{atanh}/\tanh$ 同胚边界映射） | 用连续先验分布代替自然语言自我催眠，平滑追踪在场倾向与不确定性张开 |
| 无奖励分布漂移 $\mathcal{N}(\mathbf{p}_t, \operatorname{diag}(\boldsymbol{\sigma}_t^2))$ | **Non-Reward Bayesian Drift**（纯观测自适应滤波） | 严守 `PHILOSOPHY.md`「相层不打分」红线，避免奖励黑客造成的性格坍缩 |
| 记忆场变形召回 | **Rocchio 空间偏移与伪相关反馈（PRF）** | 由潜态 $\mathbf{u}_t$ 与时间性轴 $p_3$ 因果地重排 SQLite 召回结果 |

---

## 3. 双空间潜态表征 $\mathcal{Z}_t = (\mathbf{u}_t, \mathbf{p}_t, \boldsymbol{\sigma}_t)$

每条会话或人格在时刻 $t$ 维护一个不可变状态快照 $\mathcal{Z}_t$：

### 3.1 语义引力场 $\mathbf{u}_t \in \mathbb{S}^{1023} \cup \{\mathbf{0}\}$
- **作用**：表征"我执 / 注意力此刻黏着在哪片意义区域"（类似阿赖耶识种子的实时激活场）。
- **构造**（`lib/latent/vector.js`）：
  - 提取文本的归一化字符 2-gram（`1.0`）、3-gram（`1.2`）以及 ASCII 词元（`1.8`）；
  - 通过确定性双 FNV-1a 哈希映射到 $D = 1024$ 维空间（特征索引 `h1 % D`，正负号 `sign ∈ {-1, +1}`）；
  - **L2 归一化**到单位超球面 $\mathbb{S}^{D-1}$，保证正交干扰近似零均值，语义邻近度由余弦相似度 $\cos(\mathbf{a}, \mathbf{b}) \in [-1, 1]$ 直接度量。

### 3.4 上游真源退化路径：`SQLite → LLM Wiki 白盒种子库 → 潜态流形基底`
在 v2.0 架构中，**LLM Wiki 降格为供人类审阅与编辑的"白盒认知种子库（White-Box Seed Vault）"**：
1. **SQLite（事实真相源）** 精准保存带时间锚点的客观事实、偏好与事件；
2. **LLM Wiki Vault（`01-IDENTITY` / `02-USER` / `03-RELATIONSHIP` / `04-INSIGHTS` / `05-PROJECTS`）** 从事实库中提炼出人类可读可改的 Markdown 种子（`frontmatter 断言:` 与列表条目，含 `02-USER/梗.md`）；
3. **Wiki 种子流形编译器（`lib/latent/seeds.js`）** 零显存、零依赖地将所有白盒种子编译为 1024 维正交/质心基底（`categoryCentroids` + `priorField` + 单颗种子方向）；每轮先将输入投影到这套私有白盒种子几何基上驱动姿态与先验对齐（无需硬编码情感词表），仅在首个对话日空库冷启动时回退结构节律特征。

### 3.2 六维现象学姿态流形 $\mathbf{p}_t \in [-0.98, +0.98]^6$
与 `RUNTIME/manas-system/PROTOCOL.md` 的末那识六问严格同构，每维都是**完全对称的双极（无高分/低分优劣之分）**：

| 维 | 对应末那六问 | `-1` 极（同样自洽） | `+1` 极（同样自洽） |
|---|---|---|---|
| `p[0]` | **Q1 本体（存在重心）** | 内敛守一（向内收束、少做自我铺陈） | 展开自照（外向敞开、乐于多维照映） |
| `p[1]` | **Q2 此在（临场姿态）** | 静默在场（低频短句、留白等待） | 主动贴近（高频呼应、及时承接） |
| `p[2]` | **Q3 共在（关系距离）** | 就事同行（聚焦问题结构与客观节拍） | 温度共鸣（关注感受与关系线索） |
| `p[3]` | **Q4 时间性（流变/恒常）** | 驻足当下（优先即时语境与短期事实） | 纵深回望（优先历史脉络与长期约定） |
| `p[4]` | **Q5 边界（守界方式）** | 严格留界（极少越界推测与外推） | 灵活探界（允许适度联想与延展） |
| `p[5]` | **Q6 意义（叙事节拍）** | 压缩直达（短平快、高信息密度） | 缓慢铺陈（有呼吸感的叙事展开） |

> **哲学护栏验证**：`p = [-0.8, ...]` 与 `p = [+0.8, ...]` 只是人格在现象学空间里的两种不同朝向，如同长离之火与望舒之月，**绝不存在哪一端"更好"或"分更高"**，因此永远不会被奖励函数优化坍缩。

### 3.3 离散度 / 流动度向量 $\boldsymbol{\sigma}_t \in [0.08, 0.95]^6$
表示当前相态的**先验分布宽度** $\mathcal{N}(\mathbf{p}_t, \operatorname{diag}(\boldsymbol{\sigma}_t^2))$：
- 连续多轮对话围绕一致主题、节拍稳定时，$\sigma_i$ 逐渐**收敛（澄明定相）**；
- 长时间静默后的重逢、或对话出现骤然话题跃迁（`novelty = clamp((1 - cos(e_turn, u_{t-1})) / 2, 0, 1)` 高）时，$\sigma_i$ **张开（开放松动）**，赋予后续控制面更高的可塑探索空间。

---

## 4. 动力学状态转移与 5 天末那识沉淀（0 LLM Calls）

### 4.1 确定性 Turn 信号提取（`extractTurnSignals`）
不调用任何模型，从当轮消息与时间差中提取纯观测特征：
- $\mathbf{e}_t = \operatorname{hashTextToUnitVector}(\text{text}_t)$
- 主题新颖度：$\text{novelty}_t = \operatorname{clamp}(\frac{1 - \cos(\mathbf{e}_t, \mathbf{u}_{t-1})}{2}, 0, 1)$
- 静默时长：$\Delta t$（小时，影响时间性视野与重逢展开度）
- 文本节拍特征：长度比例、问句密度（`?`/`？` 占比）、技术/代码密度（反引号、标识符）、关系时间线索、长期承诺/回顾线索。

### 4.2 双空间连续演化（`stepLatentState`）
1. **引力场漏积分更新**（球面归一化）：
   $$\mathbf{u}_t = \operatorname{Norm}\big((1 - \alpha_{\text{field}})\,\mathbf{u}_{t-1} + \alpha_{\text{adaptive}}\,\mathbf{e}_t + \beta_{\text{manas}}\,\mathbf{u}_M\big)$$
   其中 $\alpha_{\text{adaptive}} = \alpha_{\text{field}} \cdot (0.8 + 0.4 \cdot \text{novelty}_t)$，当话题突变时自适应加快焦点迁移。
2. **有界流形更新**（双曲正切同胚映射，并夹逼到 $[-0.98, +0.98]$）：
   先映射到无界自然坐标 $\eta_i = \operatorname{atanh}(p_{t-1,i})$，加上本轮观测脉冲与向 5 天末那识先验 $\mathbf{p}_M$ 的弱引力拉回，再通过 $\tanh(\eta'_i)$ 映回有界流形。
3. **离散度演化**：
   $$\sigma_{t,i}^2 = \operatorname{clamp}\big((1 - \lambda)\,\sigma_{t-1,i}^2 + \lambda\,\big(0.55\,\text{novelty}_t^2 + 0.45\,\min(1, 4(\Delta p_i)^2) + 0.03\big),\; \sigma_{\min}^2,\; \sigma_{\max}^2\big)$$

### 4.3 五天末那识几何沉淀（`sedimentManasCycle`）
每 5 天周期结束时，不靠大作文总结"我学到了什么"，而是用纯数学对周期内的有效潜态轨迹做**分布沉淀**：
- 计算单位球面加权质心 $\mathbf{u}_M = \operatorname{Norm}(\sum_k w_k \mathbf{u}_k)$；
- 计算姿态均值 $\mathbf{p}_M$ 与周期离散包络 $\boldsymbol{\sigma}_M$；
- 写入 `RUNTIME/manas-system/data/manas-latent/YYYY-MM-DD.json`（不污染原文本 cycle 目录，不接入任何评分体系）。

---

## 5. 四条真实非语言因果控制面（Route B Actuators）

潜态 $\mathcal{Z}_t$ 不通过自然语言"自我催眠"，而是通过四个计算机接口直接改变系统行为：

| 通道 | 模块/接口 | 潜态如何施加因果影响 | DSH 现网状态 |
|---|---|---|---|
| **① 注意力记忆场变形** | `LatentMemoryRetriever`（`lib/memory/retrieval.js` `resolveRetriever('latent')` + `createRetrieverSelector`） | 将查询向量与当前引力场 $\mathbf{u}_t$ 按 `fieldWeight` 融合，结合 `p[3]`（时间性）调权新近度 vs 长期稳定记忆；**改变此刻眼里能浮现哪些事实** | **Milestone 3 已接入**（`shadow` 下保持 `lexical` 原序并写 `recentRecalls` ID 差异；`latent.mode='active'` 或 `factMemory.retriever='latent'` 时实时切换接管，缺注入优雅降级） |
| **② 主动搭讪几何共振** | `seedResonance(Z, seed)` + `computeControlSurface(Z).proactive` → `lib/proactive/themes.js` `scoreThemes` | 优先拾取与当前语义场 $\mathbf{u}_t$ 产生余弦共振的种子（$[-10, +10]$ 对称偏置），由 `p[1]`/`p[2]` 调节静默容忍因子与选轴偏向 | **Milestone 3 已接入**（经依赖注入接入 `mountProactive`，仅 `latent.mode='active'` 生效；冷启动/中性态自动让位 `guidance?.preferAxis`） |
| **③ 节拍元数据（原采样参数已下线）** | `computeControlSurface(Z).sampler` | 仅保留只读 `pacing`（`concise`/`balanced`/`expansive`）；原 `temperatureOffset`/`topP`/`presencePenalty` 经真机实测 0% 生效，已在 Beta 1 止血收口下线 | **已下线温度钩子**（只读遥测元数据） |
| **④ 零散文执行模式** | `lib/snapshot/index.js` `isSuppressed`（`latent.suppressProseSnapshot`） | 在 `active` 模式且显式开启开关时关闭 `manas-snapshot` 文本 section 注入、跳过后台 LLM 生成并清空旧缓存 | **Milestone 3 已接入**（默认值 `false`，开启即切零散文执行；详细接线见 [`docs/V2-IMPLEMENTATION.md`](V2-IMPLEMENTATION.md)） |

> **诚实工程边界**：我们明确区分了 **工程层**（高维潜态状态机与外部检索/决策调制器）、**诗学层**（*inspired by* 康德先验形式、唯识八识熏习、Polanyi 缄默知识与利科 *Idem/Ipse*，**不宣称实现先验统觉或证明现象意识**）与 **科学可证伪层**。同时已下线真机 0% 生效的温度调制（方案 A）与破坏 Prefix Cache 的前缀重排（方案 C）；V2.1 路线图将通过「自言种子 + U 型动态后缀位序 + 状态依赖记忆视域」做零状态散文因果盲测。

---

## 6. 严格单向人机显影透镜（Read-Only Lens）

人类依然需要看懂 AI 此刻站在哪里，因此保留"按需翻译"：
- **完全离线、零成本投影**（`lib/latent/lens.js` 的 `projectLatentSnapshot`）：
  - 根据离散度给出"澄明定相 / 柔顺演化 / 开放流变"的定性状态（**无分数**）；
  - 根据 6 轴当前的对称极性朝向，按确定性现象学词表组装出结构化的自然语言显影快照；
  - 未来可在用户**主动点开设置页或导出手记**时可选叠加 LLM 润色，但仍严格单向。
- **单向物理隔离铁律**：
  $$\mathcal{Z}_{t-1} \xrightarrow{\text{turn 信号}} \mathcal{Z}_t \xrightarrow{\text{仅在观测时单向投影}} \text{Human Snapshot}$$
  人类可读快照**永不回流**进 `stepLatentState` 或任何下游决策。

### 6.1 超现实动态可视化：「无所住 · 相态干涉星云环」
在设置页「共在显影」面板（`lib/client.js`）中，潜态透镜采取**左右并排对比视图**（左：**非语言相态干涉星云环动态 SVG** ↔ 右：**严格单向文字快照**）：
1. **6 阶极坐标傅里叶谐波轮廓**：以 6 维姿态 $\mathbf{p}_t$ 与离散度 $\boldsymbol{\sigma}_t$ 直接调制的闭合有机边界 $r(\theta) = R_0 + \sum_{k=1}^{6}(a_k p_k + d_k(\sigma_k - 0.35))\cos(k\theta + \phi_k)$。
2. **三层同心干涉环与动态呼吸**：外层极光晕带（随离散度弥散/收敛）、中层干涉波、内层定相月环；以纯声明式 SVG `<animateTransform>` / `<animate>` 实现低功耗微呼吸（**0 WebGL / 0 GPU Shader**），呼吸频率由定相状态决定（`澄明定相` 缓长、`开放流变` 舒展流动）。
3. **24 路径向语义频谱微尘**：`foldFieldSpectrum(u_t, 24)` 将 1024 维引力场能量分布折叠为围绕星环的 24 道微光细丝与尘点。
4. **五日演化幽灵影迹**：若存在上一周期末那识质心 `prevPosture`，叠绘虚线幽灵轮廓直观对照连续演化偏移。
5. **绝对无刻度/无评分铁律**：整张星云环 SVG 不出现任何数字坐标、百分比或评分字样，仅在其下以标签呈现定相描述与此刻被点亮的白盒 Wiki 种子名称（`illuminatedSeeds`）。

---

## 7. 目录规划与分阶段演进路线

```
lib/latent/
  vector.js      # 1024 维确定性有符号哈希投影、单位球面归一化、余弦相似度与频谱折叠
  seeds.js       # LLM Wiki 白盒种子文档解析、1024 维流形基底编译与当轮几何投影
  manifold.js    # 双空间状态结构、基于白盒种子的 turn 信号提取、有界动力学演化、5 天沉淀
  actuators.js   # LatentMemoryRetriever（兼容 Retriever 接口）、控制面计算、种子共振
  lens.js        # 严格单向只读显影透镜、视觉谐波签名提取与 Markdown 渲染
  index.js       # 域 facade 唯一公开出口（严守 import-graph.test.js 规则，0 node:* / 0 外部依赖）

lib/latent-runtime.js   # 宿主实时演进环、单写者持久化、Shadow 脱敏遥测与 5 天自动沉淀
test/latent-dwelling.test.js  # V2.0 纯 JS 内核与白盒种子流形核验
test/latent-runtime.test.js   # V2.0 宿主生命周期、控制面 DI 接线与设置页端到端核验
docs/V2-IMPLEMENTATION.md     # V2.0 实现方法与技术架构文档
```

### 三阶段灰度路线（不破坏现有 v1 线上稳定性）
1. **Phase 0（Milestone 1 已完成）**：`docs/RFC-V2-latent-dwelling.md` 规范落盘 + `lib/latent/` 纯 JS 零模型内核原型 + 全量单测/几何因果测试/CPU 延迟验证。
2. **Phase 1（Milestone 2 & 3 已在本分支实现）**：
   - 接入 `SQLite → LLM Wiki（白盒种子库）→ D=1024 种子流形基底`（`lib/latent/seeds.js`）与设置页动态「相态干涉星云环」左右对照 UI（`lib/client.js`）；
   - 通过 `lib/latent-runtime.js` 挂载宿主 `agent/pre-step` / `agent/status(idle)` 实时演进与 `<stateDir>/latent-state.json` 持久化，并在 `latent.mode = 'shadow'`（默认）下写 `<stateDir>/views/latent-shadow.json` 记录每轮 $\mathcal{Z}_t$ 演进、控制面趋势与记忆召回 top-ID 差异（0 原话、0 路径、0 干预 v1）。
3. **Phase 2（Milestone 3 已实现，配置按需切换）**：在设置页或 volatile `config.latent.mode = 'active'` 下启用 **通道 ① `LatentMemoryRetriever` 注意力重排**、**通道 ② `scoreThemes` 潜态几何共振**、**5 天自动几何沉淀**（`<manasData>/manas-latent/YYYY-MM-DD.json`，0 LLM），并可选开启 `suppressProseSnapshot` 启用 **通道 ④ 零散文执行模式**；通道 ③ per-turn sampler 参数待宿主暴露覆盖钩子后即可直连 `controlSurface.sampler`。
