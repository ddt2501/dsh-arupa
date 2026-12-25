# 无相 · Arupa V2.2 总手册（新星 / Nova）

> **适用版本**：`v2.2.0`（正式版 · 新星 / Nova）  
> **核心定位**：近零上下文人格显影引擎 · 0 GPU / 0 VRAM / 0 本地模型权重 / 0 原生依赖  
> **说明**：本文为当前架构的统一总手册（为兼容已有链接与书签，保留 `ARUPA-2.0-GUIDE.md` 文件名）；历史 1.x 与 Beta 1 时期文档已归档移出公共主页。

---

## 1. 核心跃迁：近零上下文的人格显影

![无相 · Arupa V2.2 架构全景图](arupa-architecture.png)

传统方案把人格写成数千字提示词塞进每轮上下文；无相 · Arupa 改为**「一线三层」解耦架构**：

1. **硬锚层 · `IDENTITY/CORE.md`（`order: 5`，静态前缀，≤ 200 字）**
   - 只放客观锚点：名字、称呼、关系定位、最多 2 条可验证硬边界、固定反劫持锚与按需查阅路径。
   - 不含情绪散文、不随轮次变动 → **Prefix Cache 100% 恒等**，实测较 2,649 字全文压缩 **`-95.9%`**。
   - 若目录中不存在 `CORE.md`，自动回退至零额外文件的 4 行默认模板（逐字节兼容老用户）。
2. **白盒记忆层 · `VAULT/` Wiki 种子 & SQLite 事实记忆**
   - `VAULT/` 中每篇 `.md` 采用标准首行 YAML frontmatter（`断言:`），人类可读可改；
   - SQLite 事实记忆通过 `recall_memory` / `memory_get` / `memory_remember` / `memory_revise` 工具按需存取；
   - **即使开启 `/dev` 专注模式，上述记忆工具也 100% 放行可用**。
3. **潜态本体层 · 1024D 无模型 VSA-MAP（`lib/latent/`，零 `node:*` / 零外部依赖）**
   - 编码：`mix32`（Murmur3 `fmix32`）稠密双极向量（有界 LRU 4096）+ `bind / permute / bundle`；
   - 三时间尺度：快态 `u_t`、中态 `m_t`（5 天）、慢态 `c_t`（60 天，OU 回归 + `lyapunovClamp ≤ π/3`）；
   - 单步护栏：`slerpClamp` 信任域（`0.35 rad`，正交切向量反极点安全回退）；内存保持精确单位范数，仅落盘 `roundVec4`；
   - 观测遥测：4D 对角卡尔曼 `state.observer`（严格只读，拒绝 `null`/`''`/`bool` 伪观测，绝不进入 Prompt）；
   - 自适应记忆策展：`computeControlSurface().memory` 输出 `budgetScale ∈ [0.75, 1.25]`、`maxPool ∈ [48, 80]`、`windowDays ∈ {14, 60, 180}`。

---

## 2. 潜态调度与 KV Cache 保护

| 通道 | 挂载槽位 | 作用与防噪护栏 |
|---|---|---|
| **记忆召回重排** | `recall_memory`（`retriever='latent'`） | `probe = norm((1-w)*qVec + w*u_t)` + `p[3]` 时间性偏置；工具结果追加消息末尾，零伤缓存 |
| **无声联想 V2** | `order: 90`（`systemPrompt.context()`） | 平滑 Lucene-IDF（`tau1=0.18` / `minHighIdf=2.0`）、停用词过滤、U 型后缀位序、**跨重启 10 轮持久化冷却** |
| **历史自言种子** | `order: 92`（`systemPrompt.context()`） | 仅在 `hadPendingHuman` 的 `idle` 经 `agent.session.deriveMessages()` 采集，过滤冷启动自述失忆切片，MMR 去重 |
| **主动搭讪共振** | `proactive/themes.js` | `seedResonance` 对称偏置 `[-10, +10]`；与 JitRL `baseScore` 拆离记日志，零奖励反传 |

- **真实宿主时序**：监听 `agent/inbox/claimed`（兼容单条 emit 与尾随合成消息）在 `assemble` 之前预写人类 query，根治首步空渲染。
- **Dev / 专注模式静音**：`config.latent.devMode`、`config.devMode.enabled` 或实时 `isDevMode()`（`/dev` 斜杠命令）任一为真，立即静音 `order: 90/92`，主对话保留 `recall_memory`，子代理天生 0 注入。

---

## 3. V2.2（新星 / Nova）：双轨主动开口动力学与执念势阱

在 V2.1「潜态显影」之上，V2.2 引入 **Arupa-Impulse** 主动开口动力学引擎（默认保持 `legacy` 关闭，按需热切换启用），由「一主一副」两条独立轨道协同驱动，彻底告别孤立的随机能量骰子与盲目后台囤料：

1. **性格热力学先验（`lib/latent/temperament.js`）**
   - 从初始人设锚点确定性编译热涨落温度 `T_0 ∈ [0.10, 0.35]` 与相干阻尼 `γ_0 ∈ [0.05, 0.35]`；
   - 支持 `auto`（从人设推导）以及 `calm` / `balanced` / `lively` / `vivid` 四档预设，遮蔽否定前缀防止禁忌词反转。
2. **主轨 · 退相干引力 × 随机共振（`lib/latent/impulse.js`）**
   - 静默期连续时间指数退相干：`u_t(Δt) = slerp(u_t, m_t, 1 - exp(-γ_0 · Δt / fastTauHours))`，破解无对话时的向量静止死锁；
   - 将「记忆峰值共振 + 余温未尽张力 + 临在/共在姿态偏置 + 性格化学势 + `T_0` 有界高斯热涨落」合成点火势能（默认阈值 `thetaImpulse = 0.50`）；
   - `impulseEngine = 'active'` 时停用常规盲目囤料，无共振线索即安静陪伴，不硬凑话题。
3. **副轨 · 执念势阱四态闭环（`lib/latent/obsession.js`）**
   - 状态机：`dormant → incubating → preparing → burst → dormant`（单槽生命周期，求而不得才触发稀有筹备）；
   - 硬护栏齐全：全局单槽、硬 TTL（`ttlDays` 默认 10 天，`3..21` 夹紧）、爆发后不应期（`refractoryDays` 默认 7 天，`1..30` 夹紧）、`unansweredCount >= 2` 强制衰减且阻断筹备；
   - 零额外 LLM 搭车感知：回响线索通过既有后台抽取管道 `cueEcho` 字段回馈，**严禁将 `ψ`、势能分数或“执念”标签注入 Prompt**。
4. **剧透封印 UI**
   - 设置页内置**「窥视当前执念（可能剧透）」**封印按钮，点击前 DOM 中绝不渲染线索文本；
   - 解封后仅展示定性阶段、脱敏客观线索与自然消散窗口，且不混入「共在手记」Markdown 导出。

> **注**：当前 `v2.2.0` 仍保持 `24h` 同动机保守去重；日内多频节律（至多 3 次/天）的历史规划见 [../archive/docs/PLAN-V2.2-IMPULSE-AND-OBSESSION.md](../archive/docs/PLAN-V2.2-IMPULSE-AND-OBSESSION.md)。

---

## 4. 关键配置速查

| 配置键 | 默认值 | 说明 |
|---|---|---|
| `persona.promptMode` | `'full'` | `'full'` 完整节选 / `'core'` 极简关系事实核（优先读 `IDENTITY/CORE.md`）/ `'none'` 对照 |
| `latent.mode` | `'shadow'` | `'off'` / `'shadow'` 伴跑观测 / `'active'` 控制面生效 |
| `latent.suppressProseSnapshot` | `false` | `active` 下关闭每轮文字住相（零散文执行，省每轮小模型调用） |
| `latent.associativePriming` | `false` | `order: 90` 尾部无声联想开关（实验项） |
| `latent.selfUtteranceSeeds` | `false` | `order: 92` 尾部自言种子开关（「以行显相」） |
| `latent.devMode` | `false` | 手动专注静音开关（与 `/dev` 顶层开关实时同步） |
| `latent.sedimentEnabled` | `true` | 每 5 天零 LLM 几何沉淀 |
| `factMemory.retriever` | `'lexical'` | `'lexical'` / `'latent'`（`'semantic'` 为可选静态词向量预留） |
| `proactive.impulseEngine` | `'legacy'` | V2.2 主动点火引擎：`'legacy'` 旧能量曲线 / `'shadow'` 伴跑观测 / `'active'` 潜态引力接管 |
| `proactive.temperamentMode` | `'auto'` | 性格热力学先验：`'auto'` / `'calm'` / `'balanced'` / `'lively'` / `'vivid'` |
| `proactive.obsession.enabled` | `false` | 执念势阱子函数开关（仅 `impulseEngine = 'active'` 时生效） |
| `proactive.obsession.ttlDays` | `10` | 执念硬 TTL（天，`3..21`） |
| `proactive.obsession.refractoryDays` | `7` | 执念爆发后不应期（天，`1..30`） |

---

## 5. 新安装「一句话起念」与存量升级/回滚

### 5.1 新安装 / 新建人格
1. 设置页展开「人格详细设定」，填写 `你的称呼`、`我的名字` 与 `一句话自我定位` 并保存；
2. `lib/persona-genesis.js` 自动写入 `IDENTITY/CORE.md`（带 `GENERATED_MARK`）与 `VAULT/<category>/seed-*.md`（标准首行 YAML `---`），并立即编译 1024D 先验流形点亮星环；
3. 支持可选一次性轻量 LLM JSON 拆解与超时零 LLM 规则兜底，内建脱敏、去情绪词、`realpathSync` 祖先软链逃逸防护。

### 5.2 存量老用户升级前冷备
- 备份 `<dataRoot>/RUNTIME/state/`（含 `latent-state.json`、`latent-cycle-samples.json`、`latent-self-utterances.json`、`latent-obsession.json`、`views/`）与 `<dataRoot>/RUNTIME/memory/memory.db*`。
- 所有无 `GENERATED_MARK` 的手写 `SOUL.md` / `IDENTITY.md` / `CORE.md` 默认受保护，绝不静默覆盖（仅显式 `force: true` 时先生成毫秒级 `.bak-<ts>` 备份再写入）。

### 5.3 回滚方式
- 热回滚（无需重启）：设置页将 `latent.mode` 切回 `shadow`、`suppressProseSnapshot` 取消勾选、`persona.promptMode` 切回 `full`；如已启用 V2.2 动力学，同步将 `proactive.impulseEngine` 切回 `'legacy'` 并关闭 `proactive.obsession.enabled`。
- 文件回滚：停 DSH 后用冷备恢复 `RUNTIME/state/` 与 `RUNTIME/memory/`。

---

## 6. 只读诊断与验证命令

```bash
# 查看潜态几何与控制面摘要（严格只读、零路径泄露）
node RUNTIME/scripts/inspect-latent.mjs --state-dir <STATE_DIR>

# 导出纯净 Markdown「共在手记」（相层不打分，不含未揭封执念线索）
node RUNTIME/scripts/export-presence-journal.mjs --data-root <DATA_ROOT>

# 插件工程门禁
npm run test:baseline
node scripts/test-client-page.mjs
npm pack --dry-run --ignore-scripts
```

---

## 7. 相关文档

- [PLAN-V2.2-IMPULSE-AND-OBSESSION.md](../archive/docs/PLAN-V2.2-IMPULSE-AND-OBSESSION.md)（已归档） — V2.2 动力学设计论证、消融基准与 Beta 3 多频节律规划
- [PHILOSOPHY.md](../PHILOSOPHY.md) — 项目设计哲学与科学边界声明
- [CHANGELOG.md](../CHANGELOG.md) — 完整版本变更记录
- [PLAN-V3.0-PHAROS-ARCHITECTURE.md](PLAN-V3.0-PHAROS-ARCHITECTURE.md) — V3.0 星炬架构蓝图与 1 核 3 域约定（原 V1 `WikiMeta-Schema.md` 已于 3.0-A3 归档）
