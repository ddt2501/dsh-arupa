# 无相 · Arupa 2.0 Beta 总手册（星环 / Nebula）

> **适用版本**：`dsh-doubao-memory` `v2.0.0-beta.3`
> **核心定位**：近零上下文人格显影引擎 · 0 GPU / 0 VRAM / 0 本地模型权重 / 0 原生依赖
> **合并说明**：本文统一收口原分散的 V2 设计规范、实现文档与上线检测指南（历史版本仍保留供溯源）。

---

## 1. 核心跃迁：近零上下文的人格显影

传统方案把人格写成数千字提示词塞进每轮上下文；Arupa 2.0 改为**「一线三层」解耦架构**：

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

## 3. 关键配置速查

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

---

## 4. 新安装「一句话起念」与存量升级/回滚

### 4.1 新安装 / 新建人格
1. 设置页展开「人格详细设定」，填写 `你的称呼`、`我的名字` 与 `一句话自我定位` 并保存；
2. `lib/persona-genesis.js` 自动写入 `IDENTITY/CORE.md`（带 `GENERATED_MARK`）与 `VAULT/<category>/seed-*.md`（标准首行 YAML `---`），并立即编译 1024D 先验流形点亮星环；
3. 支持可选一次性轻量 LLM JSON 拆解与超时零 LLM 规则兜底，内建脱敏、去情绪词、`realpathSync` 祖先软链逃逸防护。

### 4.2 存量老用户升级前冷备
- 备份 `<dataRoot>/RUNTIME/state/`（含 `latent-state.json`、`latent-cycle-samples.json`、`latent-self-utterances.json`、`views/`）与 `<dataRoot>/RUNTIME/memory/memory.db*`。
- 所有无 `GENERATED_MARK` 的手写 `SOUL.md` / `IDENTITY.md` / `CORE.md` 默认受保护，绝不静默覆盖（仅显式 `force: true` 时先生成毫秒级 `.bak-<ts>` 备份再写入）。

### 4.3 回滚方式
- 热回滚（无需重启）：设置页将 `latent.mode` 切回 `shadow`、`suppressProseSnapshot` 取消勾选、`persona.promptMode` 切回 `full`；
- 文件回滚：停 DSH 后用冷备恢复 `RUNTIME/state/` 与 `RUNTIME/memory/`。

---

## 5. 只读诊断与验证命令

```bash
# 查看潜态几何与控制面摘要（严格只读、零路径泄露）
node RUNTIME/scripts/inspect-latent.mjs --state-dir <STATE_DIR>

# 导出纯净 Markdown「共在手记」（相层不打分）
node RUNTIME/scripts/export-presence-journal.mjs --data-root <DATA_ROOT>

# 插件工程门禁
npm run test:baseline
node RUNTIME/scripts/test-client-page.mjs
npm pack --dry-run --ignore-scripts
```

---

## 6. 历史文档索引（保留溯源）

- [RFC-V2-latent-dwelling.md](RFC-V2-latent-dwelling.md) — Beta 1 时期无模型潜态住相 RFC
- [V2-IMPLEMENTATION.md](V2-IMPLEMENTATION.md) — Beta 1 时期实现方法笔记
- [V2-ROLLOUT-TEST-GUIDE.md](V2-ROLLOUT-TEST-GUIDE.md) — Beta 1 时期部署检测步骤
- [PHILOSOPHY.md](../PHILOSOPHY.md) — 项目设计哲学与科学边界声明
