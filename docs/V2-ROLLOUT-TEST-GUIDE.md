# 无相 · Arupa 2.0（星环 / Nebula）· 上线部署与 DSH 实机检测指南

> **历史档案提示**：本文件保留为 Beta 1 上线记录；最新 V2.0 Beta 统一口径请阅读 [`docs/ARUPA-2.0-GUIDE.md`](ARUPA-2.0-GUIDE.md)。

> **适用版本**：`dsh-doubao-memory` `v2.0.0-beta.1`（**无相 · Arupa 2.0** · 代号 `星环 / Nebula`，纯 JS 潜态内核 `D = 1024`、0 LLM 推理、0 GPU / 0 显存占用）  
> **目标受众**：负责在 DSH 环境执行灰度同步、真机验证与上线放行的部署/测试负责人  
> **前置阅读**：[V2-IMPLEMENTATION.md](V2-IMPLEMENTATION.md) · [RFC-V2-latent-dwelling.md](RFC-V2-latent-dwelling.md)

---

## 0. 安全原则与测试顺序铁律

V2.0 采用「**默认伴跑观测、设置页 `.volatile()` 热切换、单向无损兼容**」设计：
- 默认配置 `latent.mode = 'shadow'`、`latent.suppressProseSnapshot = false`、`factMemory.retriever = 'lexical'`，**首次启用不会改变任何 v1 原有行为**（不接管回忆重排、不接管主动搭讪共振、不屏蔽每轮文字住相）。
- 所有 V2 配置均挂载 `.volatile()`，设置页切换后**免重启立即生效**；随时可在 1 秒内热退回 `shadow` 或 `off`。
- **绝对禁止**未做冷备份和离线预检就直接将线上实例切入 `active` + `suppressProseSnapshot = true`。

请严格按以下六步顺序执行：

```text
Step 0 冷备份 + 仓库基线自检
   ↓
Step 1 同步插件包到 DSH profile（先不切 active）
   ↓
Step 2 阶段 0 · 离线只读预检（inspect-latent，严格 0 写入）
   ↓
Step 3 阶段 A · 默认 shadow 伴跑实测（观测演进、过滤、UI、脱敏与 v1 零退化）
   ↓
Step 4 阶段 B · active 因果控制面 + zero-prose 零散文实测（热切免重启）
   ↓
Step 5 阶段 C · 热退回演练 & 放行门槛（Go / No-Go）
```

---

## Step 0 · 上线前冷备份与仓库基线自检

在同步任何代码或开启插件之前，先确保既有记忆数据可完整回滚，且本地仓库代码处于基线全绿状态。

### 0.1 备份实例运行态与 profile 配置

1. 同步并分别冷备份目标实例的两块数据目录至 `<BACKUP_DIR>\<stamp>\`：
   - **运行态与视图**：`<DATA_ROOT>\RUNTIME\state\`（包含 `views\`、日志、历史 JSON 状态及 `latent-state.json`）
   - **SQLite 事实记忆库**：`<DATA_ROOT>\RUNTIME\memory\`（包含核心数据库 `memory.db`、`memory.db-wal`、`memory.db-shm` —— **Issue #5 修正**：事实库位于 `RUNTIME\memory\`，不在 `RUNTIME\state\`，两者必须一并冷备）

```powershell
# PowerShell 示例（请替换 <DATA_ROOT> 与 <BACKUP_DIR> 占位符）
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$bakRoot = "<BACKUP_DIR>\$stamp"
New-Item -ItemType Directory -Force -Path $bakRoot | Out-Null
Copy-Item -Recurse -Force "<DATA_ROOT>\RUNTIME\state"  "$bakRoot\state"
if (Test-Path "<DATA_ROOT>\RUNTIME\memory") {
  Copy-Item -Recurse -Force "<DATA_ROOT>\RUNTIME\memory" "$bakRoot\memory"
}
# 校验冷备中已包含事实库文件与大小
Get-ChildItem "$bakRoot\memory\memory.db*" -ErrorAction SilentlyContinue | Select-Object Name, Length
```

2. 若当前 DSH profile 已启用其他插件，一并备份对应 profile 目录下的配置/bundle 清单（例如 `<PROFILES_ROOT>\<profile>\package.json` 及相关配置）。

### 0.2 确认仓库处于 `main` 最新提交并跑通过基线门禁

```powershell
cd "<REPO_ROOT>"
git checkout main
git pull
npm run test:baseline
```

**预期断言**：
- `npm run test:baseline` 退出码为 **`0`**；
- `[baseline] 通过：汇总自洽、没有新增失败，已知红与基线一致`（即至少满足 `package.json` `testBaseline` 的全量绿灯数，**0 新增失败**）。

---

## Step 1 · 同步插件到 DSH profile（仅同步代码，先不启用/不切 active）

> **注意**：`node scripts/install.mjs` 会以 `REPO_ROOT` 同步到目标 DSH profile 的 `node_modules/dsh-doubao-memory/`（排除 `.git`、`test`、`archive`、`scripts`、`PROGRESS.md`、`AGENTS.md`，并强制保留 `docs/`）。

### 1.1 先做 `--dry` 空跑核对目标路径与排除规则

```powershell
cd "<REPO_ROOT>"
node scripts/install.mjs --profile desktop --dry
# 若需同步 web / 全部 profile：
# node scripts/install.mjs --profile all --dry
```

核对输出中的目标目录（`<PROFILES_ROOT>\<profile>\node_modules\dsh-doubao-memory`）与待校验清单无误。

### 1.2 执行同步并核验版本契约

```powershell
node scripts/install.mjs --profile desktop
```

**预期断言**：
- 脚本输出 `package.json version` 与源一致；
- `files:` 列表中全部项及 `docs/DETAIL.md`、`docs/DETAIL.zh.md` 均打印 `✓`；
- 确认目标安装目录内已同步存在 V2 新增文件：
  - `lib/latent-runtime.js`
  - `lib/latent/index.js`、`lib/latent/vector.js`、`lib/latent/manifold.js`、`lib/latent/seeds.js`、`lib/latent/actuators.js`、`lib/latent/lens.js`
  - `RUNTIME/scripts/inspect-latent.mjs`

---

## Step 2 · 阶段 0 离线只读预检（不启动插件、严格 0 写入）

在 DSH 尚未启用或未挂载插件前，先用 V2 离线诊断 CLI 检验目标 `<DATA_ROOT>` 的 Wiki 种子库编译与只读投影是否正常。

```powershell
cd "<REPO_ROOT>"

# 1. 参数解析与帮助检查（应 exit 0）
node RUNTIME/scripts/inspect-latent.mjs --help

# 2. 只读 JSON 诊断（请替换 <DATA_ROOT> 与 <ASSISTANT_NAME>）
node RUNTIME/scripts/inspect-latent.mjs --data-root "<DATA_ROOT>" --assistant-name "<ASSISTANT_NAME>" --json

# 3. 只读单向显影 Markdown 快照检查
node RUNTIME/scripts/inspect-latent.mjs --data-root "<DATA_ROOT>" --assistant-name "<ASSISTANT_NAME>" --markdown
```

**可选参数**：
- `--state-dir <DIR>`：若状态目录不在 `<DATA_ROOT>/RUNTIME/state`，显式指定。
- 负例自检：传入非法组合 `--json --markdown` 应明确报错并退出码 `2`。

**阶段 0 验收断言（全过再进阶段 A）**：
1. `--json` 输出包含：
   - `"readOnly": true`
   - `vault.docCount > 0` 与 `vault.seedCount > 0`（确认能从白盒 Wiki 成功提取种子流形）
   - `state.dim === 1024`
2. **零写入铁律验证**：预检执行前后对比 `<DATA_ROOT>/RUNTIME/state/`，确认**不会**新建或修改 `latent-state.json`、`views/latent-shadow.json` 或 `memory.db`。
3. 显存与外部模型占用 = `0`（不发起任何 LLM API 请求）。

---

## Step 3 · 阶段 A：默认 `shadow` 伴跑实测（观测为主，不影响 v1 决策）

### 3.1 启用插件并核对默认设置

在 DSH 插件管理中启用 `dsh-doubao-memory`，进入插件设置页确认以下默认值：

| 配置项 | 阶段 A 预期值 | 说明 |
|---|---|---|
| `latent.mode` | `'shadow'` | 默认静默伴跑、只观测不接管 v1 决策 |
| `latent.suppressProseSnapshot` | `false` | 保留 v1 每轮文字住相注入 |
| `latent.associativePriming` | `false` | 实验项 · 默认关闭；迁至 `order: 90` 动态后缀区（待 V2.1 重写 Gate1/冷却后灰度开放） |
| `latent.sedimentEnabled` | `true` | 允许 5 天末那识几何沉淀（0 LLM 调用） |
| `persona.promptMode` | `'full'` | 默认 `full`；`core` / `none` 仅用于独立测试 profile 对照实验 |
| `factMemory.retriever` | `'lexical'` | 位于「高级配置与运维」折叠面板；`active` 模式下由 `preferLatent` 自动强制走 `latent` |

### 3.2 启动后观测与 5 项必测检查

1. **真实对话步进检查（聊 2–3 轮真人消息）**  
   与实例正常对话 2–3 轮后，检查 `<DATA_ROOT>/RUNTIME/state/` 下应自动生成以下文件，且 `turnCount` 随真实用户轮次递增（单写者锁保护下原子写入）：
   - `<DATA_ROOT>/RUNTIME/state/latent-state.json`
   - `<DATA_ROOT>/RUNTIME/state/views/latent-shadow.json`
   - `<DATA_ROOT>/RUNTIME/state/views/presence.json`（内含 `latent` 只读投影节点）

2. **合成消息过滤验证（防误步进）**  
   当宿主注入非真人消息（例如 `time-context`、`runtime-context`、`manas-proactive` 等 `source.kind !== 'user'` 的系统/主动搭讪消息，或子 agent 调用）时，记录触发前的 `turnCount`，核对触发后 **`turnCount` 不递增**。

3. **脱敏与反评分审计（红线必查，含 Issue #7 标识脱敏）**  
   分别打开 `latent-state.json`、`views/latent-shadow.json`、`views/presence.json` 检查：
   - **禁止出现**任何原始用户对话正文或聊天原文；
   - **禁止出现**宿主机绝对路径（已被 `redactSensitiveIdentifiers` 自动遮蔽为 `[path]`）；
   - **禁止出现**未脱敏的飞书应用/用户/会话/消息 ID（`cli_*` / `ou_*` / `oc_*` / `om_*` 在 `illuminatedSeeds` 与快照中均应脱敏为 `cli_***` / `ou_***` 等）；
   - **禁止出现**任何百分制/量表打分字段（相层永不打分）。

4. **设置页 UI 首屏「无相 · Arupa 2.0」显影对照与三层瘦身检查**  
   打开 DSH 设置页 → `dsh-doubao-memory`：
   - 首屏置顶正常渲染动态 SVG **「相态干涉星云环 · 非语言形态」**（`Shadow 伴跑` 标签、六阶谐波轮廓、径向微尘及虚线上周期影迹）↔ 右侧 **「文字显影对照 · 单向快照」**，0 React Hook 报错；
   - 点击 **「复制共在手记 (Markdown)」** 按钮生成纯净手记，确认无本机路径、无未脱敏 ID、无评分；
   - **「高级配置与运维」** 默认折叠收起，展开后可调 `factMemory.retriever`（Issue #6）、5 天演化时间轴、子模型、JitRL 与 Dev 模式。

5. **v1 零退化与资源检查 + 再次离线对照**  
   - 确认 `recall_memory`、每轮文字住相、主动搭讪、事实抽取均正常工作，无报错；
   - 确认本地 GPU / 显存新增占用为 `0`；
   - 再执行一次离线对照：
     ```powershell
     node RUNTIME/scripts/inspect-latent.mjs --data-root "<DATA_ROOT>" --json
     ```
     预期 `persistedStateFound: true`、`state.turnCount >= 2`、`shadow.mode === "shadow"`。

---

## Step 4 · 阶段 B：`active` 因果控制面与 `zero-prose` 零散文实测

阶段 A 全项稳定后，保持 DSH 运行，利用 `.volatile()` 配置热切换直接进入阶段 B 验证。

### 4.1 开启因果控制面（`latent.mode = 'active'`）

1. 在设置页首屏 Arupa 2.0 控制面板将 `latent.mode` 改为 **`active`**，保存。（说明：**无需手动改 `factMemory.retriever`**，`lib/index.js` 在 `active` 模式下已通过 `preferLatent` 自动强制切换 `LatentMemoryRetriever`；若需在非 `active` 模式下单独测试，可在底部展开「高级配置与运维」调整 `factMemory.retriever`。）
2. 核对 UI「相态干涉星云环」右上角标签即时切换为 **`Active 接管`**。
3. 进行 2 轮触发 `recall_memory` 的自然对话（优先选择与长期主题或 Wiki 种子有关的话题），检查：
   - `recall_memory` 工具正常返回记忆片段，无异常超时或报错；
   - `views/latent-shadow.json` 中的 `mode` 更新为 `"active"`。
4. **无声联想浮现（实验项，`latent.associativePriming` 默认 `false`）**：Beta 1 默认关闭且已从 `order: 8` 迁至 `order: 90` 动态后缀区以保护 Prefix Cache（方案 A 温度微调与方案 C `SOUL.md` 前缀重排均已下线）。待 V2.1 重写 Gate1 与冷却后再开启灰度实测。
5. 若环境触发了主动搭讪候选评估，检查主题共振（通道 ②）不抛错、不阻断搭讪链。

### 4.2 验证零散文模式（`latent.suppressProseSnapshot = true`）

1. 保持 `latent.mode = 'active'`，在设置页勾选 **`latent.suppressProseSnapshot = true`**，保存（免重启即时生效）。
2. 发送 1–2 轮真人对话，检查住相日志（`<DATA_ROOT>/RUNTIME/state/logs/` 下对应住相日志）：
   - 应出现事件 `skip` 且 `reason === "latent-zero-prose"`；
   - v1 每轮文字住相的小模型 LLM 请求不再触发（彻底省掉该小模型推理），同时系统提示词其余部分与主对话正常运转。

### 4.3 重启持久性与离线手记导出验证

1. 正常重启一次 DSH 宿主，发送 1 轮消息后读取 `latent-state.json` 或跑 `inspect-latent.mjs --json`：
   - 验证 `turnCount` **在重启前计数基础上顺延增长，不归零**；
   - 验证重启不破坏 `lastSedimentDate` / `cycleStartDate`。
2. 检验兼容导出 CLI：
   ```powershell
   node RUNTIME/scripts/export-presence-journal.mjs --data-root "<DATA_ROOT>" --assistant-name "<ASSISTANT_NAME>"
   ```
   确认 stdout 输出正常包含「共在手记」及 `latent` 显影部分，无报错、无本机路径泄露。

---

## Step 5 · 阶段 C：一键无痛回退与常见排障

### 5.1 三级回退预案

| 级别 | 适用场景 | 操作步骤 | 是否需重启 |
|---|---|---|---|
| **一级（停用零散文/控制面）** | 仅想恢复 v1 文字住相或字面检索 | 设置页改 `latent.suppressProseSnapshot = false`、`latent.mode = 'shadow'`、`factMemory.retriever = 'lexical'` 并保存 | **免重启**，下一轮立即生效 |
| **二级（彻底静默 V2 步进）** | 怀疑潜态步进本身影响体验 | 设置页改 `latent.mode = 'off'` 并保存 | **免重启**，立即返回 `mode-off` |
| **三级（冷备全量回滚）** | 需回退代码或状态/记忆库 | 1. 在 DSH 关闭 `dsh-doubao-memory`<br>2. 用冷备同时恢复两目录：`<BACKUP_DIR>\<stamp>\state` → `<DATA_ROOT>\RUNTIME\state`，以及 `<BACKUP_DIR>\<stamp>\memory` → `<DATA_ROOT>\RUNTIME\memory`（含 `memory.db*`）<br>3. 切回上一版本 commit 并重跑 `node scripts/install.mjs --profile <p>` | 需重新加载插件 |

### 5.2 常见异常排查速查

- **`inspect-latent.mjs` 返回 `vault.docCount === 0` / `seedCount === 0`**  
  检查 `--data-root` 是否指向实例数据根目录（包含 Wiki 目录），而不是插件源码仓目录。
- **设置页未看到「相态干涉星云环」或模式下拉框**  
  确认已运行 `node scripts/install.mjs --profile <p>` 同步最新代码（不要只 git pull 忘了 sync 安装目录），并刷新/重启 DSH 客户端以加载新 `lib/client.js`。
- **勾选了 `suppressProseSnapshot = true` 但住相日志没出现 `latent-zero-prose`**  
  检查 `latent.mode` 是否已切为 `'active'`；按 `lib/index.js` 设计，`suppressProseSnapshot` 仅在 `latent.mode === 'active'` 时生效，在 `'shadow'` 或 `'off'` 下刻意保持 v1 住相不受影响。
- **开启插件后 `views/presence.json` 暂时提示未读到**  
  插件以只读或异步挂载期尚未落盘时属正常过渡；待宿主获取写锁并完成首次挂载写盘后重新打开设置页即可读取。

---

## Step 6 · 上线放行门槛（Go / No-Go Checklist）

大肥鱼实机检测完成后，全部勾选以下 8 项即可判定通过、正式放行上线：

- [ ] **Step 0**：已完成 `<DATA_ROOT>/RUNTIME/state` **与** `<DATA_ROOT>/RUNTIME/memory`（含 `memory.db*`）双目录冷备份，且仓库 `npm run test:baseline` 退出码为 `0`（0 新增失败）。
- [ ] **Step 1**：`scripts/install.mjs --profile <p>` 同步校验全部通过（版本一致 + `files` 与 `DETAIL` 契约全 `✓`）。
- [ ] **Step 2**：`inspect-latent.mjs --json` 返回 `readOnly: true`、`vault.seedCount > 0`、`state.dim === 1024`，且预检对磁盘严格零写入。
- [ ] **Step 3**：`shadow` 伴跑 2–3 轮对话后 `turnCount` 正常递增；系统/合成 user 消息不误步进；落盘 JSON 无原文、无本机路径、无未脱敏 ID（`cli_`/`ou_`/`oc_`/`om_`）、无评分字段。
- [ ] **Step 3**：设置页首屏左右对照（SVG 星云环 + 单向文字快照）渲染与「复制共在手记」正常，「高级配置与运维」默认折叠且展开含 `factMemory.retriever`，0 前端报错，0 GPU/VRAM 增量，v1 零退化。
- [ ] **Step 4**：热切 `latent.mode = 'active'` 后 `preferLatent` 自动生效且 `recall_memory` 工作正常；开启 `suppressProseSnapshot = true` 后日志实证命中 `reason: 'latent-zero-prose'`，`doubao-persona`（`order: 5`）前缀 100% 静态不变；`associativePriming` 默认关闭（`false`）。
- [ ] **Step 4**：宿主重启后 `latent-state.json` `turnCount` 延续不归零；`export-presence-journal.mjs` 导出正常。
- [ ] **Step 5**：已实测一次热切回 `shadow`（及恢复 `suppressProseSnapshot = false`）立即可逆，回退路径畅通。
