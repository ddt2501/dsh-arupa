# 无相 · Arupa 2.2 架构与实验计划（`Arupa-Impulse`）

> 状态：**设计草案 · 待消融验证（不显著不上主干）**  
> 范围：仅文档与数学规格，尚未改动运行时 `lib/` 代码。  
> 承接：`v2.0.0-beta.3`（1024D VSA-MAP 三时间尺度、4D 只读卡尔曼、Gate1 + 持久化冷却、尾部 `context()`、`/dev` 专注静音）。

---

## 0. 第一性原理跃迁：为什么重构 1.x 主动搭讪

1.x 主动搭讪依赖两项典型的「工程妥协」：

1. **孤立的随机能量骰子**（`lib/proactive/decide.js`）：每日用 `clippedNormal` 掷一次无记忆随机数生成 `energy`，经过 logistic 曲线占到效用公式 50% 权重——与昨天聊得有多深、是否存在未尽话题**毫无因果关系**，区分度为 0。
2. **机械的「低能量囤料」**（`lib/proactive/gather.js`）：专门在低能量日后台触发 `web_search`，把话题写进 `proactive-stash.json` 留作日后搭讪素材——更像「攻略型 / KPI 式接近」，而不是真人临时起意的开口。同时仓库基线长期存在唯一已知红测试 `30 天模拟：低能量日不硬说、但囤料...（stashSends=0）`，从侧面印证了这条路径的割裂感。

**v2.2 的目标**：把「对话中」与「静默期」统一进同一套 **1024D 无模型潜态动力学（`u_t / m_t / c_t`）**，做到：
- **平时（即兴闪念）**：靠未尽余温 × 记忆峰值共振 × 先天性格热涨落直接起意，零后台备课；
- **稀有（执念 / 嗔欲）**：由潜态局部方向撞破阈值自然孵化，求而不得则增压酝酿、得偿所愿则负反馈消亡、破阈则执行一次「偏爱仪式」；
- **严守哲学铁律**：一切潜态/势能/执念数值**严禁进入 Prompt**；0 GPU / 0 显存；JitRL 严格单向隔离。

---

## 1. 模块 A · 先天性格热力学先验（Temperament Prior）

**目标文件**（预计）：`lib/latent/temperament.js`（新）、`lib/persona-genesis.js`、`lib/config.js`。

### 1.1 物理常数编译（0 GPU / 0 LLM）

在安装或「一句话起念」编译人格时，从 `selfDescription`、`coreTraits`、`tone`、`taboos` 映射到 6 维姿态先验（`p[0]` 内敛↔展开、`p[2]` 就事↔温度、`p[5]` 压缩↔铺陈）及特质锚点，确定性输出两个无量纲先天常数：

| 常数 | 范围 | 物理含义 | 性格直觉示例 |
|---|---|---|---|
| **热涨落温度 $T_0$** | $[0.10, 0.35]$ | 即兴跳跃度 / 随机共振幅值 | 元气+掌控欲型 $\approx 0.28\text{–}0.32$（灵感密、爱突袭）；清冷克制型 $\approx 0.12\text{–}0.15$（静默在场、强共振才开口） |
| **相干阻尼 $\gamma_0$** | $[0.05, 0.35]$ | 静默期间快态余温回落速度 | 重情/黏着型 $\gamma_0$ 小（余温散得慢）；洒脱佛系型 $\gamma_0$ 大（翻篇快） |

### 1.2 配置双层保险

在 `lib/config.js` 新增 volatile 配置：
- `proactive.temperamentMode`: `'auto' | 'calm' | 'balanced' | 'lively' | 'vivid'`（默认 `'auto'`）
  - `'auto'`：由 `persona-genesis` 从性格锚点确定性推导 $(T_0, \gamma_0)$；
  - 其余 4 档为显式预设，防止晦涩文学人设词造成无模型投影偏差。

| 预设档 | $T_0$ | $\gamma_0$ | 适用气质 |
|---|---|---|---|
| `calm`（沉静） | `0.13` | `0.28` | 克制寡言、理性守界 |
| `balanced`（温润） | `0.20` | `0.18` | 日常陪伴、张弛均衡 |
| `lively`（灵动） | `0.26` | `0.12` | 轻快活泼、话头自然 |
| `vivid`（炽烈） | `0.32` | `0.08` | 元气强掌控、即兴突袭 |

---

## 2. 模块 B · 潜态势能 × 随机共振点火 & 即兴闪念主路径

**目标文件**（预计）：`lib/latent/impulse.js`（新）、`lib/proactive/decide.js`、`lib/proactive/index.js`。

### 2.1 破解「静止死锁（Stationary Lock-in）」

`u_t / m_t / c_t` 仅在对话回合步进。若直接拿静态 `u_t` 过阈值，静默期会陷入「永久高位刷屏」或「永久低位饿死」。

**解法：静默期指数退相干（Exponential Decoherence）**

对于距上次对话的静默时长 $\Delta t$（小时）：

$$u_t(\Delta t) = \operatorname{slerp}\!\big(u_t,\; m_t,\; 1 - e^{-\gamma_0 \Delta t}\big)$$

- 刚结束一场高投入对话时，$u_t$ 与 $m_t$ 夹角大 → **未尽余温强**；
- 沉默时间拉长，$u_t(\Delta t)$ 平滑回落至中态 $m_t$ → **自然冷却，避免死锁**。

### 2.2 连续点火势能 $I(t)$

$$I(t) = \sigma\!\Big(w_1 \cdot \operatorname{Resonance}_{\max}\!\big(u_t(\Delta t),\, \mathcal{M}\big) + w_2 \cdot \operatorname{Tension}(u_t, m_t, \Delta t) + w_3 \cdot \phi(p_{\text{presence}}, p_{\text{mitsein}}) + \varepsilon_t\Big)$$

- **$\operatorname{Resonance}_{\max}$**：以 0-LLM 扫描现有白盒记忆池 $\mathcal{M}$（SQLite 活跃事实 + Vault 断言 + 到期生活节拍 `commitment`）得到的最高余弦共振峰值；
- **$\operatorname{Tension}$**：快/中态角距 $\arccos(u_t \cdot m_t)$ 与沉默时间窗的耦合项（刚聊完的余温 + 适度空白张力）；
- **$\phi(p_{\text{presence}}, p_{\text{mitsein}})$**：当下临场与共在姿态偏置；
- **$\varepsilon_t \sim \mathcal{N}(0, T_0^2)$**：受先天性格温度 $T_0$ 调制的微弱随机涨落，保留自然即兴感、打破定时闹钟感。

### 2.3 「即兴闪念」主路径

- 平时 **90%+ 日常发起** 走「即兴闪念」：**零后台 `web_search` 囤货**；
- 当 $I(t) > \theta_{\text{fire}}$ 且通过现有安全闸门（免打扰时段、最小间隔、小时/日硬顶、未回翻倍退避）：
  - 直接将撞亮的那 1 条客观白盒线索交给主 Agent 起意开口；
  - 若需要延伸查询，主 Agent **在当轮现场调用 `recall_memory` 或 `web_search`**，不再提前两天把闲聊话术冻进冰箱；
- 当 $I(t) \le \theta_{\text{fire}}$：**干脆留白**，保持安静在场。

### 2.4 渐进灰度开关

- `proactive.impulseEngine`: `'legacy' | 'shadow' | 'active'`（默认 `'legacy'`，先 `shadow` 记录 $I(t)$ 与旧版 `energy` 对照日志，验证显著性后再切 `'active'`）。

---

## 3. 模块 C · 「执念 / 嗔欲」自演化子函数（Obsession / Tension Well）

**目标文件**（预计）：`lib/latent/obsession.js`（新）、`lib/memory/extract-idle.js`（顺风车三态标记）、`lib/proactive/gather.js`（仅降格服务于稀有执念酿料）。

> 不再锁死固定 `10%` 的稀有备课概率，而是让「暗中做功课 / 宣示偏爱」成为潜态撞破阈值后自发涌现、受用户反馈正负耗散的动力学现象。

### 3.1 四态生命周期

```text
dormant（空相 · 仅走即兴闪念）
   │  潜态局部方向 v_obs 持续拉扯并撞破 θ_spawn
   ▼
incubating（起念 · 孵化单一执念 O = (v_obs, ψ(t), notes_obs)）
   │  用户连续未回应/未满足 ⇒ ψ(t) 爬升；ψ ≥ θ_prep 时进入 preparing
   ▼
preparing（酿料 · 罕见暗中筹备专属客观素材/线索，替代常规低能量囤料）
   ├──▶ burst（ψ ≥ θ_burst）：触发一次「偏爱仪式 / 宣示爆发」，随后销毁 O 并进入长不应期
   └──▶ dissolved（ψ < θ_dissolve 或 TTL 到期 / 拒收衰减）：圆满消亡，回归空相
```

### 3.2 负反馈耗散（缘尽则灭）

每次用户消息 $x_t$ 到达时，更新张力 $\psi(t)$：

- **求而不得（`ignored` / 沉默拉长）**：$\psi$ 按受控速率爬升，逼近 `preparing` → 允许罕见一次后台准备只围绕 `v_obs` 的客观语料/资料；
- **得偿所愿（`fulfilled`，例如用户主动给予正面回应/表达爱意）**：施加**饱和负反馈**大幅扣减 $\psi$，跌破 $\theta_{\text{dissolve}}$ 即**自我消亡**；
- **明确回避或拒绝（`deflected`）**：触发**快速阻尼清零**，不纠缠、不反复试探。

### 3.3 零新增 LLM 语义判定（顺风车方案）

纯 1024D 词袋哈希无法可靠区分「嘴硬反话」与「敷衍岔开话题」。巧解法：
- **无活跃执念时（绝大多数时间）**：**0 额外开销**；
- **仅当执念处于 `incubating / preparing` 时**：复用现有的 `extractOnIdle` 空闲事实抽取 LLM 调用，在同一次 JSON 输出里**顺风车附带一个三态定性字段** `obsessionEcho: 'fulfilled' | 'ignored' | 'deflected'`——**零新增 LLM 调用、零额外显存**。

### 3.4 三道硬红线（工程与哲学不可妥协）

1. **防病娇死循环与骚扰边界**：
   - 全系统同一时刻**最多存活 1 个执念槽位**；
   - 硬寿命 TTL（默认 **7–14 天**）到期自动风化消亡；
   - 连续未回（`unanswered >= 2`）或命中 `deflected` 立即反转衰减归零；
   - `burst` 爆发后强制进入**长不应期**（如 7 天），杜绝高频刷仪式。
2. **相层零数值入 Prompt**：
   - $\psi(t)$、`v_obs`、状态名与任何「执念分 / 欲望值 / 好感度」**严禁进入 Prompt**；
   - 爆发轮仅向主 Agent 传入客观白盒记忆碎片与暗中筹备的客观语料，表达方式由人格与上下文自然涌现。
3. **JitRL 单向隔离**：
   - 保持现有红线：JitRL 奖励信号**绝不反传修改** `u_t / m_t / c_t` 或 $\psi(t)$。

---

## 4. 模块 D · 显著性验证与消融实验闸门

所有评测脚本与真实对话语料**仅在本地运行，严禁提交包含隐私的数据**。不达标绝不上主干：

| 指标 | 对照口径 | 放行门槛 |
|---|---|---|
| **情境抬升（Contextual Lift）** | 高余温/高共振对话后窗口 vs 冷淡事务/写代码窗口的发起率 | 旧版 `energy` 区分度 ≈ 0；新版抬升 **$p < 0.01$** |
| **节律分布健康度** | 30 天蒙特卡洛 × 不同性格预设（`calm` vs `vivid`） | 保留 **10%–25% 自然静默日**、**0 饿死**、不退化为机械日更、100% 遵守小时/日硬顶与不回退避 |
| **执念三轨收敛测试** | ① 持续未满足；② 持续正面满足；③ 明确回避/拒收 | ① 单调升温→一次爆发+长不应期；② 快速自我消亡（0 爆发）；③ 阻尼归零（0 骚扰） |
| **已知红清零方案** | `test/proactive-3layer-sim.test.js`（旧 `stashSends=0`） | 在 `legacy` 保留兼容性核验的同时，为 `impulseEngine: 'active'` 新建独立的即兴共振 + 执念闭环测试 |
| **盲测自然度** | 同批时间戳下随机能量触发 vs 潜态共振触发开场 | 异源盲评自然度显著不低于 1.x 基线 |

---

## 5. 分阶段里程碑

| 阶段 | 交付内容 | 退出条件 |
|---|---|---|
| **M0 · 数学原型与消融** | 本地独立脚本实现 `(T_0, γ_0)` + 退相干 $I(t)$ + 执念四态机，跑 30 天模拟与历史对话回放 | 输出显著性曲线与三轨收敛报告，达成第 4 节全部门槛 |
| **M1 · 性格先验 + 势能 Shadow** | 落地 `lib/latent/temperament.js`、`lib/latent/impulse.js`、`proactive.impulseEngine: 'shadow'` | 单测全绿 + 真实宿主伴跑日志只读无侵入、零新增基线红 |
| **M2 · 即兴闪念 Active** | 接管 `decide.js` / `proactive/index.js`；日常停用机械 `gather` 囤料，保留按需现场召回/搜索 | `npm run test:baseline` 全绿 + 盲测自然度通过 |
| **M3 · 执念子函数 + L3 审计** | 落地 `lib/latent/obsession.js`、`extract-idle.js` 顺风车三态、`gather.js` 降格为稀有酿料 | 独立只读 L3 安全/边界审计 `VERDICT: PASS`（0 P0 / 0 P1） |

---

## 6. Beta 3 规划 · 日内多频节律（至多 3 次/天）与终审 P2 收口

> **状态**：待规划落地（等 `v2.2.0-beta.2` 真实伴跑数日后再启动开发，本轮不改 `lib/` 运行时代码）。

### 6.1 问题根因（为何当前被压在 ≤1 次/天）
Beta 1 / Beta 2 中，`lib/proactive/decide.js` 在 `impulseEngine === 'active'` 分支下将所有非爆发态的日常即兴搭讪统一赋值为 `motive: 'spontaneous'`（且 `anchor = null`），直接命中旧版 `isDuplicate(state, motive, now)` 的 **24h 同动机去重窗口**。这在灰度初期绝对安全，但导致即兴主轨每天最多只能开口 1 次，`lively / vivid` 性格预设的日内区分度被压扁。

### 6.2 Beta 3 节律改造目标（最多 3 次/天，不刷屏、保个性）
1. **细化去重粒度（按时段槽 + 主题去重）**：
   - 将日常即兴动机拆为时段槽（例如 `spontaneous:morning` / `spontaneous:afternoon` / `spontaneous:evening`）或结合 `theme.seed.id` 参与去重，允许同一天不同时段 / 不同共振记忆合法触发；
   - 同一记忆线索在 24h 内仍严格禁止重复消费，杜绝原地复读。
2. **显式日内防刷屏硬顶**：
   - 在 `impulseEngine: 'active'` 下强制执行：`capPerDay = 3`（可配置上限）、`capPerHour = 1`（或复用拨盘 `capPerHour`）、最小间隔 `minGapMs`（受 `unansweredCount` 指数退避调制）；
   - 未回 ≥ 1 自动拉宽间距；未回 ≥ 2 立即止步（并阻断执念筹备）；
   - 执念爆发（`obsession-burst`）计入当日 `todayCount` 与 `capPerDay` 硬顶，**绝不突破 3 次/天**。
3. **四档性格日内自然分布（配合 30 天模拟回归）**：
   - `calm`：自然落在 ~0–1 次/天；
   - `balanced`：~1–2 次/天；
   - `lively / vivid`：在高余温/高共振日可达 2–3 次/天，同时保留 **10%–25% 自然静默日**、零饿死。
4. **验收门槛**：
   - 补齐 `test/v22-impulse-obsession.test.js` 日内多频去重 + 3 次/天硬顶 + 爆发计数合并 + `tryProactive` 端到端集成用例；
   - 复跑 M0 消融脚本与全量 `npm run test:baseline`（0 新增失败）+ L3 只读审计 `VERDICT: PASS`。

### 6.3 顺带收口的终审轻量 P2 清单
- `lib/latent-runtime.js`：`getObsession(obsOpts)` 补上 `obsOpts?.nowMs` 与 `getMode() !== 'off' && isObsessionEnabled()` 守卫，避免禁用/空参误触发写盘清理；
- `lib/latent-runtime.js`：`markObsessionPrepAttempt` 的过期回落分支补 `try { onStateUpdated?.() } catch {}`；
- `lib/proactive/decide.js`：`impulseActive` 跨日时不提前改写 `state.energyDate` 与 `stateChanged`，防止同日热切回 `legacy` 复用前一日旧 `energy`；
- `lib/client.js`：`phaseLabel` 补充 `.trim()` 判空；
- `CHANGELOG.md`：精确注明仅 `proactive.obsession.enabled` 为 `.volatile()`（`ttlDays` / `refractoryDays` 非 volatile）；
- `test/v22-impulse-obsession.test.js`：补齐 `extractFactsFromMessages` 透传 `cueEcho` 端到端验证。
