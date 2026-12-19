# 无相 · Arupa 2.0（星环 / Nebula）：实现方法与技术架构文档

> **历史档案提示**：本文件保留为 Beta 1 实现溯源；最新 V2.0 Beta 统一口径请阅读 [`docs/ARUPA-2.0-GUIDE.md`](ARUPA-2.0-GUIDE.md)。

- **适用版本**：`dsh-doubao-memory` `2.0.0-beta.1`（品牌名 **无相 · Arupa 2.0**，代号 **星环 / Nebula**）
- **设计规范**：[`docs/RFC-V2-latent-dwelling.md`](RFC-V2-latent-dwelling.md) · **上线检测指南**：[`docs/V2-ROLLOUT-TEST-GUIDE.md`](V2-ROLLOUT-TEST-GUIDE.md)
- **哲学红线**：[`PHILOSOPHY.md`](../PHILOSOPHY.md)（相层不打分 · 对称极性 · 严格单向人机显影透镜）
- **资源前提**：**0 GPU / 0 VRAM / 0 本地神经网络权重 / 0 新增外部 npm 依赖 / 0 额外每轮 LLM 调用**

---

## 1. 端到端数据流与架构分层

V2.0（Route B）将「自我状态（住相 / 末那识）」彻底从自然语言文案中解耦出来，以确定性几何状态机在纯 CPU 上每轮静默演化，并通过依赖注入把潜态投影成非语言的因果控制面与动态几何显影：

```mermaid
flowchart TD
  SQLITE["SQLite 事实记忆<br/>memory.db"] -->|周期抽象 & 人工编辑| VAULT["LLM Wiki 白盒种子库<br/>VAULT/*.md (断言 / 梗 / 模式)"]
  VAULT -->|readVaultSeedDocs + compileSeedManifold| MANIFOLD["D=1024 白盒种子流形基底<br/>priorField + categoryCentroids + seeds"]
  USER["宿主真实会话输入<br/>agent/pre-step (source.kind=user)"] --> RT["lib/latent-runtime.js<br/>agent/status(idle) 纯 CPU 步进"]
  MANIFOLD --> RT
  RT -->|原子写 · 单写者锁护航| STATE["stateDir/latent-state.json<br/>Z_t + cycleStartDate + cycleSamples"]
  RT -->|脱敏伴跑观测| SHADOW["views/latent-shadow.json<br/>controlSurface + top-ID 差异 (无原话)"]
  RT -->|每 5 天自动沉淀 · 0 LLM| MANAS["manas-latent/YYYY-MM-DD.json<br/>fieldCentroid + postureCentroid"]
  RT -->|单向只读投影| PRESENCE["views/presence.json<br/>latent + visual + illuminatedSeeds"]
  PRESENCE -->|只读渲染 · 0 Hook| UI["设置页「共在显影」左右对照<br/>动态相态干涉星云环 SVG <-> 文字快照"]
  RT -.->|"mode = active (DI 回调)"| CH1["通道 ① LatentMemoryRetriever<br/>注意力记忆场重排"]
  RT -.->|"mode = active (DI 回调)"| CH2["通道 ② scoreThemes<br/>主动搭讪几何共振"]
  RT -.->|"active + suppressProseSnapshot"| CH4["通道 ④ mountSnapshot<br/>清空并跳过 v1 文字住相 LLM 调用"]
```

### 1.1 分层与模块依赖边界（`test/import-graph.test.js` 强约束）

| 层级 | 模块目录 | 允许依赖 | 禁止事项 |
|---|---|---|---|
| **纯数学与表征内核** | `lib/latent/` (`vector.js`, `seeds.js`, `manifold.js`, `actuators.js`, `lens.js`, `index.js`) | 仅本域互相引用 | **0 `node:*` 导入、0 外部 npm 包、0 文件 IO、0 GPU 调用** |
| **宿主运行时与视图采集** | `lib/latent-runtime.js`, `lib/presence.js` (`root` 域) | `node:*` 基础库、`root` 工具模块、`./latent/index.js` facade | 不得反向导入 `lib/index.js` 或其他组件内部文件 |
| **被调制业务域** | `lib/memory/retrieval.js`, `lib/proactive/themes.js`, `lib/proactive/index.js`, `lib/snapshot/index.js` | 保持各自原有依赖，只接收注入函数 | **零导入 `lib/latent*`**（严守有向无环图，不回引 `root`） |
| **装配层（Wiring）** | `lib/index.js` | 各域 facade (`index.js`) 与 `root` | 将 `latentRuntime` 封装成回调注入①②④，不把内部对象泄露到业务域 |
| **客户端设置页** | `lib/client.js` | 仅 `require('react')` 与 DSH `--dsw-alias-*` 主题变量 | **0 外部 UI 库、0 硬编码色值、`PersonaPage` 既有 Hook 索引 `0..14` 严禁漂移** |

---

## 2. 纯 JS 潜态内核实现（`lib/latent/*`）

### 2.1 高维单位超球面与频谱折叠（`lib/latent/vector.js`）

- **空间维度**：`LATENT_DIM = 1024`（`MAX_LATENT_DIM = 4096`），相比早期 `D=256` 原型将 Feature Hashing 的正交干扰标准差由 $\sim 1/\sqrt{256} = 6.25\%$ 降至 $\sim 1/\sqrt{1024} = 3.1\%$，同时保持单轮 CPU 步进与检索 `< 3 ms`。
- **混合粒度有符号哈希投影** (`hashTextToUnitVector(text, dim)`):
  - 对归一化文本提取连续字元 **2-gram**（权重 `1.0`）、**3-gram**（权重 `1.2`，单字回退 `g1:` 权重 `1.0`）以及连续 **ASCII / 数字词元** `[a-z0-9_]{2,}`（权重 `1.8`）。
  - 使用确定性双 32 位 FNV-1a 哈希（种子 `0x811c9dc5` 定桶 `h1 % dim`，`0x9e3779b1` 定符号 `(h2 & 1) === 0 ? +1 : -1`）累加到 `Float64Array(dim)`。
- **防溢出与零除保护** (`vectorNorm`, `normalizeVector`, `cosineSimilarity`, `blendUnitVectors`):
  - 先扫描有限分量的最大绝对值 `maxAbsComponent`，在缩放空间 $[ -1, 1 ]$ 内计算平方和与内积，避免极值（如 `1e200`）上溢为 `Infinity`/`NaN`；零向量或小于 `NORM_EPS = 1e-12` 时安全返回等长零向量。
- **径向频谱折叠** (`foldFieldSpectrum(field, bins = 24)`):
  - 校验 `field.length <= MAX_LATENT_DIM` 且非零后，将 1024 维切片均匀分入 `bins`（默认 `24`，限定 `[6, 64]`）个扇区，按组内 RMS 经 $\tanh(\text{rms} \cdot \sqrt{bins} \cdot 1.15)$ 压缩到 `[0, 1]`（消 `-0`），供星云环径向微尘细丝渲染使用。

### 2.2 LLM Wiki 白盒种子流形编译器（`lib/latent/seeds.js`）

`LLM Wiki` 在 V2.0 中退回为「人类可阅读、可手动修改的白盒先验库」。纯 JS 编译器将文档树编译为无需神经网络推理的语义坐标系：

1. **路径归类** (`classifyVaultPath`):
   - `01-IDENTITY/` → `identity`
   - `02-USER/`（含 `梗.md`） → `user`
   - `03-RELATIONSHIP/` → `relationship`
   - `04-INSIGHTS/` → `insights`
   - `05-PROJECTS/` → `projects`
   - 其余路径 → `other`
2. **白盒种子解析** (`parseWikiSeedDocument`):
   - 自动跳过 `07-INDEX.md`；
   - 解析 YAML frontmatter 中 `断言:` 列表（使用 `/^[A-Za-z0-9_\-\u4e00-\u9fff]+\s*:/` 界定后续键名，防止空 `断言:` 串读后续带连字符 YAML 字段）；
   - 解析正文 `##` / `###` 标题下的列表项 `- ...` / `* ...` 并拼接所属节标题前缀，过滤表格分隔线与纯 URL，生成确定性 ASCII ID `seed-<category>-<fnv1a>`（每篇最多 32 条，去重，单条 label 上限 120 字符）。
3. **流形编译与几何投影** (`compileSeedManifold` & `projectTurnOntoSeeds`):
   - 将所有种子文本投影到 $\mathbb{S}^{D-1}$（默认总上限 256，硬上限 1024），按类别聚合为归一化质心 `categoryCentroids[cat]` 与全局先验场 `priorField`。
   - 对任意输入文本向量，计算与 `priorField` 和 6 个域质心的余弦对齐度（仅内部计算使用），对外仅输出 `topK <= 4` 的定性命中标签数组 `illuminatedSeeds: [{ id, category, label }]`，**严禁对外暴露任何相似度分数**。

### 2.3 双空间流形动力学与 5 天沉淀（`lib/latent/manifold.js`）

每条会话/人格维护不可变状态 $\mathcal{Z}_t = (\mathbf{u}_t, \mathbf{p}_t, \boldsymbol{\sigma}_t)$：

| 状态分量 | 数学空间 | 物理/现象学语义 |
|---|---|---|
| `field` ($\mathbf{u}_t$) | $\mathbb{S}^{D-1} \cup \{\mathbf{0}\}$ (`D=1024`) | 当前注意力语义引力场（类似阿赖耶识种子的当刻现行激活） |
| `posture` ($\mathbf{p}_t$) | $[-0.98, +0.98]^6$ | 六维对称现象学姿态，与末那六问同构；正负两极完全平等、无高低优劣 |
| `dispersion` ($\boldsymbol{\sigma}_t$) | $[0.08, 0.95]^6$ | 各维先验分布宽度 $\mathcal{N}(\mathbf{p}_t, \operatorname{diag}(\boldsymbol{\sigma}_t^2))$，衡量定相收敛 vs 流动探索 |

**六维对称姿态轴**（`POSTURE_AXES`）：
- `p[0]` (`q1_本体`)：`内敛守一` $(-1)$ ↔ `展开自照` $(+1)$
- `p[1]` (`q2_此在`)：`静默在场` $(-1)$ ↔ `主动贴近` $(+1)$
- `p[2]` (`q3_共在`)：`就事同行` $(-1)$ ↔ `温度共鸣` $(+1)$
- `p[3]` (`q4_时间性`)：`驻足当下` $(-1)$ ↔ `纵深回望` $(+1)$
- `p[4]` (`q5_边界`)：`严格留界` $(-1)$ ↔ `灵活探界` $(+1)$
- `p[5]` (`q6_意义`)：`压缩直达` $(-1)$ ↔ `缓慢铺陈` $(+1)$

**转移方程** (`extractTurnSignals` & `stepLatentState`):
1. **当轮信号驱动**：若传入有效 `seedManifold`，将输入向量经 `projectTurnOntoSeeds` 投影，利用 `(relationship + 0.55*user - projects)` 与 `(insights + 0.55*identity + 0.45*priorAlignment)` 等质心投影差值直接构造几何驱动信号（`signalSource = 'wiki-seed-manifold'`），辅以静默时长 `silenceHours`、长度比、问句密度与代码特征密度；空库冷启动时回退至 `cold-start-structural`。
2. **引力场漏积分**：$\mathbf{u}_t = \operatorname{Norm}\big((1 - \alpha)\,\mathbf{u}_{t-1} + \alpha(0.8 + 0.4\,\text{novelty}_t)\,\mathbf{e}_t + \beta_{\text{prior}}\,\mathbf{u}_{\text{prior}}\big)$。
3. **无边界自然坐标映射**：先做 $\eta_i = \operatorname{atanh}(p_{t-1,i})$，加上本轮脉冲与 `manasPrior` 弱回归拉力后经 $\tanh(\eta'_i)$ 映回 $[-0.98, +0.98]$，保证长程演进永不锁死边界也永不发散。
4. **离散度滤波**：话题突变（`novelty` 高）或姿态快速跃迁（$|\Delta p_i|$ 大）时自动张开 $\sigma_{t,i}$，主题连续稳定时缓慢收敛。
5. **5 天末那识几何沉淀** (`sedimentManasCycle`)：对周期样本队列按时间索引线性增权（$0.5 \to 1.0$），计算单位球面质心 `fieldCentroid`、姿态均值 `postureCentroid` 与周期方差包络 `postureSpread`（**0 LLM 调用**）。

### 2.4 非语言因果控制面与只读透镜（`lib/latent/actuators.js`, `lib/latent/lens.js`）

- **控制面映射** (`computeControlSurface`):
  - `memory`: `fieldWeight ∈ [0.10, 0.48]`（零场为 `0`），`temporalHorizon`（`immediate` / `balanced` / `longitudinal`），`temporalGain ∈ [-0.18, +0.18]`。
  - `proactive`: `silenceFactor ∈ [0.55, 1.50]`，`resonanceWeight ∈ [0.15, 0.55]`，`preferAxis`（`'relation'` / `'current'`）。
  - `sampler`: 仅保留只读 `pacing`（`'concise'` / `'balanced'` / `'expansive'`）；原 `temperatureOffset`/`topP`/`presencePenalty` 已在 Beta 1 止血收口中下线。
- **注意力检索器** (`LatentMemoryRetriever`):
  - 对精确字面查询保持 `probeExact` 权重，对低字面重合查询自动提高 $\mathbf{u}_t$ 引力场权重（`probeVague`）；同时依 `temporalGain` 对兼容 ISO / 数字 epoch 毫秒的 `created_at` 施加近期/远期年龄偏置。
- **严格单向只读透镜** (`projectLatentSnapshot`, `renderLatentSnapshotMarkdown`):
  - 不接受或改变状态，不输出 `score`/`rating`/`affinity` 或百分比；返回 `settledness`（`settled` 澄明定相 / `adapting` 柔顺演化 / `fluid` 开放流变）、按偏转幅值降序选出的定性重心、文本快照 `dwellingText`、精简 `illuminatedSeeds` 与 `visual` 几何包。

---

## 3. 宿主实时运行时与落盘隔离（`lib/latent-runtime.js` + `lib/presence.js`）

### 3.1 安全白盒扫描（`lib/presence.js:readVaultSeedDocs`）

- 仅扫描 `vaultDir` 顶层 `.md` 与 `01-IDENTITY` ~ `05-PROJECTS` 五个子目录（忽略隐藏文件与 `07-INDEX.md`）；
- 先校验 `lstatSync` 不为符号链接，再以 `openSync(..., O_RDONLY | O_NOFOLLOW)` + `fstatSync` 二次防 TOCTOU，拒收 `size > maxBytes * 4` 的超大文件（默认 `maxFiles = 48`、`maxBytesPerFile = 32768`）；
- 使用 `readSync` 分块读取并在超长截断时调用 `trimTrailingIncompleteUtf8` 丢弃尾部残缺字节，防止多字节中文撕裂产生 `\uFFFD`；仅返回相对 POSIX 路径，绝不泄露宿主机路径。

### 3.2 实时演进生命周期与边界护栏（`lib/latent-runtime.js`）

- **人类消息严格甄别**（`mountLatentRuntime`）：
  - 在 `agent/pre-step`（`step === 1`）先执行 `await next()`（**零前置阻塞**），并顺手记录 `rememberFirstSourceKind` / `rememberHumanSpoke`（保障即便 `snapshot`/`proactive` 全关也能正确识别 phase 会话）；
  - 仅提取 `role === 'user'` 且 `(!m?.source?.kind || m.source.kind === 'user')` 的真实用户消息，彻底排除 `time-context`、`agent-instructions`、`runtime-context`、`schedule` 与 `manas-proactive` 触发帧，杜绝系统文案或 AI 自己的搭讪反灌进潜态形成自激；
  - 在 `agent/status === 'idle'` 且为 root 非 phase 会话时消费暂存文本并执行 `runtime.stepTurn`；同 `agentId` 连续相同文本经 SHA-256 截断哈希去重，`agent/disposed` 时通过 `forgetAgent` 回收去重缓存。
- **单写者锁与原子事务语义**：
  - `stepTurn`、`sedimentNow`、`persistState`、`writeShadowView`、`recordShadowRecallDiff` 全部校验 `canWrite()`，非锁持有实例不写磁盘、不推进内存状态；
  - `sedimentNow` **先写盘再推游标**：必须先成功原子写入 `<manasDataDir>/manas-latent/YYYY-MM-DD.json`，才更新 `manasPrior`/`prevPosture`/`lastSedimentDate`/`cycleStartDate` 并清空 `cycleSamples`；写盘失败返回 `null` 且完整保留样本等待下次重试。
- **跨重启 / 高频对话不丢 5 天周期**：
  - `latent-state.json` 持久化 `cycleStartDate` 与通过 `pushBoundedCycleSample` 抽稀保锚（上限 `MAX_CYCLE_SAMPLES = 16`、始终保留首条样本与最新轨迹）的 `cycleSamples`，防止宿主机重启或高频对话把早期样本挤出窗口。
  - 加载持久化文件时严格校验 `!Array.isArray(state) && state.dim === LATENT_DIM && field.length === LATENT_DIM`，遇到损坏或维度不匹配立即安全回退初值并重置附带周期游标。

### 3.3 落盘文件契约（全部在实例 `stateDir` / `manasData` 内，零工作区写入）

| 文件路径 | 写入时机 | 隐私与哲学约束 |
|---|---|---|
| `<stateDir>/latent-state.json` | 每次有效 `stepTurn` 或 5 天沉淀 | 仅存数值几何状态与 `cycleStartDate`/`manasPrior`；无对话原话、无路径 |
| `<stateDir>/views/latent-shadow.json` | 挂载初始化、每轮 `stepTurn`、Shadow 检索对照 | 仅含 `controlSurface`、`turnCount`、`deltaNorm` 与检索 top-3 ID 重排差异；**零原话/零路径/零评分** |
| `<manasDataDir>/manas-latent/YYYY-MM-DD.json` | `daysBetween >= 5` 自动沉淀或显式触发 | 纯球面质心与姿态散布包络，0 LLM、0 评分 |
| `<stateDir>/views/presence.json` | 启动、每次 `stepTurn` 刷新、每 10 分钟定时器 | 紧凑单行 JSON，附 `latent`（`mode`/`settledness`/`illuminatedSeeds`/`visual`/`axes`/`dwellingText`） |

---

## 4. 四条因果控制面的按需接线

| 通道 | 接入位置 | `mode = 'shadow'`（默认） | `mode = 'active'` |
|---|---|---|---|
| **① 注意力记忆场重排** | `lib/memory/retrieval.js` (`resolveRetriever`, `createRetrieverSelector`) | 保持 `LexicalRetriever` 原结果原序，旁路运行 `shadowObserve` 记录 `recentRecalls` ID 重排率 | `preferLatent()` 为 `true`，`createRetrieverSelector` 即时切换为 `LatentMemoryRetriever` |
| **② 主动搭讪几何共振** | `lib/proactive/themes.js` (`scoreThemes`), `lib/proactive/index.js` | `getLatentResonance()` 与 `getLatentPreferAxis()` 均返回 `null`，v1 行为零变化 | 对称注入 $[-10, +10]$ 余弦共振偏置；`turnCount === 0` 或 `|p[2]| < 0.05` 时让位给 `guidance?.preferAxis` |
| **③ 采样动力学包络** | `computeControlSurface(Z).sampler` | 算出并写入 `views/latent-shadow.json` 供观测 | 维持只算与观测（DSH 宿主暴露 per-turn sampling 覆盖钩子后可直连，不伪造宿主 API） |
| **④ 零散文执行开关** | `lib/snapshot/index.js` (`isSuppressed`) | 正常维持 v1 每轮文字住相 | 当且仅当 `suppressProseSnapshot === true` 时返回空 section、跳过后台 LLM 生成（记 `latent-zero-prose`），并清空 `st.snapshot` 防解抑后回放旧文案 |

---

## 5. 动态可视化与设置页控制面（`lib/client.js`）

- **左栏「无所住 · 相态干涉星云环」**（`LatentNebulaRing`）：
  1. **6 阶极坐标傅里叶谐波轮廓**：以 `posture[0..5]` 与 `dispersion[0..5]` 经 `buildHarmonicPath` 生成外层柔光晕带、中层干涉波、内层月相丝 3 条闭合有机曲线。
  2. **24 路径向微尘与细丝**：映射 `visual.spectrum[0..23]` 到半径 `85..107` 的微光射线段与浮尘粒子。
  3. **上周期残影**：当 `visual.prevPosture` 存在时叠加虚线幽灵轮廓展示 5 日几何漂移。
  4. **声明式呼吸与旋转**：全 SVG 内使用 `<animate>` / `<animateTransform>`（`澄明定相` `11s`、`柔顺演化` `8s`、`开放流变` `5.5s`），**0 WebGL / 0 GPU Shader / 0 React Hook**；所有配色走 `--dsw-alias-*` 主题变量，渐变与滤镜 ID 通过 FNV-1a 校验和生成防冲突，**零 `<text>` 元素与数字刻度**。
- **右栏「文字显影对照 · 单向快照」**：并排呈现 `orientationSummary`、`dwellingText`、`axes` 与现有 `SNAPSHOT_LATEST.md` 周期住相。
- **设置页开关**：在 Section 8 底部提供 `latent.mode` 下拉（`shadow` / `active` / `off`）、`suppressProseSnapshot` 复选框、`sedimentEnabled` 复选框；全部复用 `PersonaPage` 既有 `draft` / `dirty.latent` / `saveGroup`，保持原有 React Hook 顺序 `states[0..14]` 零偏移。

---

## 6. 灰度启用与实测验证矩阵

### 6.1 配置示例（`.volatile()` 支持免重启即时生效）

```yaml
# 默认（Shadow 伴跑：零干预现网行为，观测 views/latent-shadow.json 与动态星云环）
latent:
  mode: shadow
  suppressProseSnapshot: false
  sedimentEnabled: true

# 实切因果控制面（按需打开零散文模式省掉每轮住相小模型调用）
latent:
  mode: active
  suppressProseSnapshot: true
  sedimentEnabled: true
```

### 6.2 验证命令与实测结果（`v2/latent-dwelling` 分支）

```powershell
node --test `
  test/latent-dwelling.test.js `
  test/latent-runtime.test.js `
  test/presence-timeline.test.js `
  test/views-home-alignment.test.js `
  test/views-state-isolation.test.js `
  test/import-graph.test.js `
  test/test-isolation-policy.test.js `
  test/snapshot-purity.test.js `
  test/memory-commitments.test.js
```

| 核验维度 | 覆盖套件与重点断言 | 实测结论（Milestone 3 @ `086592a`） |
|---|---|---|
| **数学与因果内核** | `test/latent-dwelling.test.js`：D=1024 归一化、溢界/NaN 安全、Wiki 白盒种子驱动信号、因果检索翻转、`100` 轮演化+检索 CPU 预算 | 全通过（100 轮检索+步进约 `303 ms`；`lib/latent/*` 0 `node:*` / 0 外部依赖） |
| **宿主运行时与控制面** | `test/latent-runtime.test.js`：合成 `user` 注入过滤、单写者锁门禁、5 天跨重启沉淀、通道 ①②④ 切换、设置页表单写入 | 全通过（累计联合 `39/39` PASS，`1453.7 ms`） |
| **显影 UI 与 Hook 护栏** | `test/presence-timeline.test.js`, `test/views-home-alignment.test.js`, `test/views-state-isolation.test.js` | 全通过（`<svg>` 含呼吸动效且 0 `<text>`；`states[0..14]` 零偏移；工作区 0 写入） |
| **架构与纯度护栏** | `test/import-graph.test.js`, `test/snapshot-purity.test.js`, `test/test-isolation-policy.test.js` | 全通过（域图无环；`lib/snapshot/**` 0 接触 `recall-credit`；隐私扫描 0 命中） |
| **独立只读审计** | 每阶段独立 L3 零人设只读审计（修复后 R2 复审） | Milestone 1 / 2 / 3 均达 **`VERDICT: PASS`（0 P0 / 0 P1 / 0 P2）** |

### 6.3 上线后一键只读巡检与三步验收清单（Shadow → Active → 一键回退）

上线测试前/中/后可随时执行只读诊断 CLI（**0 写入、0 路径/原话泄露**）：

```powershell
node RUNTIME/scripts/inspect-latent.mjs --data-root <DATA_ROOT> --assistant-name <NAME>
node RUNTIME/scripts/inspect-latent.mjs --data-root <DATA_ROOT> --json
```

1. **阶段 A · Shadow 伴跑验收（默认）**：设置保持 `latent.mode = 'shadow'`，正常聊天 2–3 轮后执行 `inspect-latent.mjs`：
   - 预期 `runtime.turnCount` 递增、`shadow.mode === 'shadow'`、`views/latent-shadow.json` 与 `views/presence.json`（含 `hasLatentVisual: true`）实时生成；
   - 设置页「共在显影」左栏显示动态呼吸星云环、右栏显示单向文字快照；v1 检索/搭讪/住相行为保持 100% 不变。
2. **阶段 B · Active 因果控制面验收**：在设置页将「潜态运行模式」切至 `active` 并保存（免重启生效）：
   - 触发一次 `recall_memory` 查询（观察 `LatentMemoryRetriever` 按当前话题场重排）；
   - 按需勾选 `suppressProseSnapshot` 并保存，确认日志出现 `skip reason='latent-zero-prose'` 且每轮小模型住相调用降为 `0`。
3. **阶段 C · 一键回退**：任意时刻在设置页将模式切回 `shadow` 或 `off` 并取消 `suppressProseSnapshot` 保存，即刻恢复 v1 行为。
