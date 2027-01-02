# Changelog

本文件记录 `dsh-arupa`（V2 旧包名 `dsh-doubao-memory`）的版本变更。格式参考 [Keep a Changelog](https://keepachangelog.com/)，版本号遵循 [SemVer](https://semver.org/)。

## [4.0.0] - 2026-12-31 · 视界（Event Horizon）：JEPA-v2.1 三头物理分治、Study III 无标签性格涌现、全端黑洞星穹统一与混合 C2 架构定型

### 研究闭环与三头物理分治底座（Study III & JEPA-v2.1）
- **JEPA-v2.1 三头物理硬隔离（`lib/ports/pragmatic-encoder.js`、`lib/memory/recall.js`、`lib/latent-engine.js`）**：
  - 将语用预测（`32D z_pred`）、文风与反谄媚（`64D z_style`）和事实语义检索（`384D z_sem`）彻底物理分治（`144.05 MB` Selective-INT8 编码器 + `3.33 MB` FP32 预测器，4 线程纯 CPU 单轮总延迟 `p95 < 5.9 ms`）；
  - `recall_memory` 彻底剥离 `z_prag / z_style / c_persona / st.field / tGain` 干扰，写入 SQLite 时预编码 Float16 中心化 `z_sem`（区分 `"query: "` 与 `"passage: "` 前缀，`lex == 0` 硬门槛 `cos_ctr >= 0.35`），`onRecallHits` 仅保留排序后单向只读通知，保证客观事实记忆零情绪污染。
- **Study III 无人工标签性格涌现与混合 C2 动态尾部（`n=100` / `400` 跨家族盲评确证）**：
  - `S3-1` 跨轨归因一致率 **`70.13%`**（`q_FDR = 0.000539`，双触发 **`91.67%`**）；`S3-2` 严格证伪未触发置空尾与两步「先……再……」扩写说教公式；
  - 确立 **TPN/DMN 去代码分流 + M3 Cone∩Half-Space 正交反谄媚剥离 + `Coreset-128` 冗余淘汰 + 常驻 `Auto-Adj v2` 口语寄存器基底（≤32 字，永不置空尾）+ 严苛门控 `τ_high ∈ [0.38, 0.45]` 单句姿态微调（≤18 字）** 混合定型架构，保持 `IDENTITY/CORE.md` 100% 字节锁死。

### 全端 5 层纯潜态黑洞星穹与多端一体体验（V4.0 视觉统一直出）
- **非独立 Chatbox 端（AGY MCP App / `arupa ui` / DSH 设置页）全面统一黑洞视界核心（`lib/ui/shared-presenter.js`、`lib/ui/dashboard-html.js`、`lib/client.js`、`lib/ui/cosmos-projector.js`）**：
  - 移除全部装饰性静态星点，统一呈现 **`#020306` 纯黑事件视界 + 多阶谐波白金光子环 + 64 丝开普勒相对论多普勒吸积盘 + Coreset-128 语感回声带 + 384D 隐藏记忆星座**；
  - 严格 `z < 0` / `z = 0` / `z >= 0` 三层深度渲染（近半球星体与吸积盘从黑洞正前方清晰掠过不遮挡），并新增**双入口「点击查看」持续激发开关**：点击画布黑洞视界核固定查看或点击「一键坍缩此刻状态」展开快照期间触发磁星双极螺旋喷流与磁偶极回弯日冕拱弧（`r = L sin²θ`），收起即平滑阻尼熄灭。
- **7 类视觉与商店元数据全面换代至「视界 / Event Horizon」**：同步更新 `assets/icon.svg`、`docs/arupa-banner.svg`、`docs/arupa-architecture.png`、`locale/*.json`、`docs/DETAIL*.md`、`README*.md`、`lib/client.js` / `dashboard-html.js` Hero 矢量徽标与 `CANONICAL_UI_CONTRACT` `1.3.0`。
- **DSH + Chatbox 生态升级（Android `4.0.0-alpha.6` 收口合入）**：修复 `deepseek-*` 路由省略 `reasoningEffort` 默认触发隐性大思考的问题（默认显式 `'off'`）；独立 Cosmic Chatbox 新增三档正向「自动从对话记忆事实」选择器与后台 Token 透明表、默认关闭护缓存的按需「🌐 联网」胶囊以及可信 CDN 白名单 + 流式 SHA-256 应用内覆盖升级。

## [3.2.0] - 2026-12-28 · Canonical UI 1.1 四端契约闭环、共享展示内核去重、退役 V1 资产瘦身与回环稳定性加固

### Canonical UI `1.1.0` 四端契约闭环与零延迟同步（PR #64 · `F-07`）
- **消除 DSH 双次反相 `form.mutate` 绕行（`lib/client.js`、`lib/config.js`、`lib/index.js`）**：
  - 移除 `toggleJepa` 中的 `!nextOn` 预写 hack，改为单次原子 `form.mutate`；仅当 DSH 本地表单快照与外部 `arupa-ui-config.json` 跨宿主失步时在同一批 ops 中递增 volatile `jepa.syncRev`；
  - `settings/document-updated` 同步执行 `writePresenceView()` 时立即清理 `5,000 ms` `presenceDebounceTimer`，并在 `presence.json` 暴露实时 `uiConfig` 快照（仅在 DSH 表单未显式固定字段时回填草稿，绝不覆盖用户未保存编辑）。
- **CLI 非破坏归档与四端能力矩阵固化（`lib/ui/cli-menu.js`、`lib/ui/canonical-contract.js`、`docs/SPEC-CANONICAL-UI.md`、`lib/ui/dashboard-html.js`、`lib/ui/view-model.js`）**：
  - `arupa menu` 白盒记忆库页新增 `a` 键非破坏性 `archive_fact`（已归档条目幂等提示）与 `[已归档]` 标签；
  - `CANONICAL_UI_CONTRACT` 升级至 `1.1.0` 并固化 `hostCapabilityMatrix`，Web / MCP App 补齐 `plan_migration`（含真实 `sourceCount / toWriteCount / toArchiveCount / conflictCount`）实现 10/10 动作前端全绑定，CLI 与 DSH 精确区分直派动作与视图承载能力。

### 零依赖共享前端展示内核与内联脚本注入防护（PR #64 · `F-10a`）
- **单一真相源展示内核（`lib/ui/shared-presenter.js`、`lib/ui/dashboard-html.js`、`lib/client.js`）**：
  - 抽出零外部依赖纯前端内核（路径/密钥强脱敏 `redactDisplayText`、GFM Markdown AST 解析器、3D 深空 PSF 星图投影与磁吸交互 `mountStarfieldCanvas`、直白文案表），消除 `dashboard-html.js` 与 `lib/client.js` 约 1,800 行重复代码；
  - `lib/client.js` 严守零裸 ES `import` 与零 React Hook 索引漂移（`37/37` 客户端契约通过），双端纳入 `vm.Script` 编译门禁；
  - `dashboard-html.js` / `startLocalUiServer` / MCP App 资源全链路动态透传 `package.json` 版本号，并通过 `serializeForInlineScript` 转义 `< > & \u2028 \u2029` 彻底阻断 `</script>` 提前闭合注入。

### 退役 V1 资产瘦身与 P2 并发/回环 `413` 稳定性加固（PR #64 · `F-10b` & P2）
- **发布包瘦身（`archive/manas-system-v1/`、`RUNTIME/manas-system/REGISTRY.json`、`package.json`、`lib/config.js`）**：
  - 将 `RUNTIME/manas-system/` 下 18 份退役 V1 SOP/提示词文档归档至 `archive/manas-system-v1/`，发布白名单 `files` 精确收窄至现役 `RUNTIME/manas-system/REGISTRY.json`（保留 `templates/` 下 `ALAYA.md` 播种链路无损），并将遗留兼容配置字段标注 `@deprecated`。
- **并发锁闭合、Windows `413` 防 `ECONNRESET` 与全树卫生（`lib/proactive/core.js`、`lib/mcp/server.js`、`lib/ui/http-console.js`、`scripts/check-baseline.mjs`）**：
  - `recordProactiveHumanTurn` 与 `recordProactiveTurnStop` 统一纳入 `withCoreStateLock`；
  - MCP HTTP 与 `arupa ui` 在返回 HTTP `413` 时写出精确 `Content-Length` 并执行有界零缓冲请求排空（`<= 8 MiB` / `500 ms`），消除 Windows 回环 `fetch` 偶发 `read ECONNRESET`；
  - `check-baseline.mjs` 在 `win32` 默认 `--test-concurrency=4`（可通过 `ARUPA_TEST_CONCURRENCY` 覆盖），全树测试基线升至 `700 / 700`（0 已知红）。

## [3.1.3] - 2026-12-27 · DSH 0.4.x 跨代兼容、跨宿主写锁与热重载、L3 全量审计加固

### DSH `0.4.x` 跨代宿主兼容（PR #63）
- **版本范围拓宽与双协议无损回退（`package.json`、`lib/client.js`、`lib/agent-utils.js`、`test/dsh-040-compat.test.js`）**：
  - `engines.dsh` 拓宽至 `>=0.2.0-rc.2 <0.5.0-0`，正式放行 DSH `0.4.0-rc.1` 等 `0.4.x` 版本；
  - `lib/client.js` 适配 `0.4.0+` 的 `workspaceFiles.read(sid, { path }, { limit })` 对象入参与 `ctx.get('remote:models', false)?.catalog()`，同时保留 `0.2/0.3` 字符串路径与 `remote.session.modelCatalog()` 无损回退（严守零新增 React Hook）；
  - `lib/agent-utils.js` 新增 `listRootAgents(scope)` 适配 `0.4.0+` 移除 `AgentRegistry.roots()`。

### Phase 1 & Phase 2 全量审计收口（PR #62、PR #63）
- **跨宿主单写者互斥与长驻引擎热重载（`lib/writer-lock.js`、`lib/latent-engine.js`）**：
  - 抽出宿主无关根级写锁 `.arupa-writer.lock`（同步/异步 `AsyncLocalStorage` 可重入 + `O_CREAT|O_EXCL|O_NOFOLLOW` + nonce CAS）；
  - `LatentEngine` 基于 5 份状态文件 `(dev, ino, mtimeNs, size)` 磁盘指纹自动热重载外部进程步进、执念笔记、自言种子与 reset 归零。
- **Heartbeat 静默动作事务化租约与 `--no-silent` 零弹窗侧车（`lib/proactive/core.js`、`lib/agy/deploy.js`、`bin/arupa.mjs`）**：
  - `silent_prep` / `silent_consolidate` 启用 15 分钟事务租约与 `rollbackHeartbeatTrigger` 失败回滚，未完成前不预扣永久 `prepCount` 与 6 小时整理冷却；
  - `run-gate.mjs` 默认附带 `--no-silent`，并修复 Windows 无 shell `agentapi` 解析与失败自动回滚。
- **11 项共享开关双向同步、纯 V3 `CORE.md` 实心渲染与免重启热挂载（`lib/ui/runtime-config.js`、`lib/index.js`、`lib/persona-prompt.js`）**：
  - `arupa-ui-config.json` 补齐 `includeUtterancePrompt`（`C2b`）等 11 项开关全双向同步，纯 V3 `WIKI/` 布局默认对齐 Pharos `K_110`；
  - 纯 V3 `'full'` 模式补齐 `IDENTITY/CORE.md` 正文渲染；运行时开启 `proactive.enabled` 支持 `ensureProactiveMounted()` 免重启懒挂载。
- **边界防护与基线收紧（`lib/mcp/server.js`、`lib/ui/http-console.js`、`lib/memory/recall.js`、`lib/mcp/handlers.js`、`scripts/check-baseline.mjs`）**：
  - MCP Stdio 增加 `2 MiB` 分块行扫描器与跨块 UTF-8 拼接，防止无换行超大帧 OOM；
  - `http-console.js` 收紧精确 `Host:port` 校验、超时与顶层 `500` 脱敏兜底；
  - 收紧 `widePool` 词面命中保护、`shadow` 模式隔离及静默时段 `dt` 推进复用；`check-baseline.mjs` 升级为严格 `===` 对齐校验（`v3-pharos` 上 `695/695`）。

### L3 对抗审计 8 项 P1 加固（PR #63 复审 0 P0 / 0 P1 通过）
- **写锁安全（`lib/writer-lock.js`）**：`AsyncLocalStorage` 改为按次可变租约并在 `finally` 立即失活，阻断逃逸定时回调绕过互斥；新增同进程异步持锁计数，同步抢锁快速抛 `ARUPA_LOCK_SYNC_CONTENTION` 防止事件循环死锁。
- **热重载可靠性（`lib/latent-engine.js`）**：`fileDiskStamp` 仅将 `ENOENT`/`ENOTDIR` 判为 `'missing'`（瞬时 FS 错误返回 `'error'` 不抹态）；仅在有效解析且复核指纹一致时推进 `last*DiskStamp` 防止坏 JSON 导致缓存中毒；`expireObsessionIfNeeded` 全链路加锁复核后再落盘。
- **配置同步隔离与释放安全（`lib/index.js`）**：V3 初始未改动 Schemastery 配置改为逐键快照检测，避免单键修改将其他未动键翻回 V2 默认；补齐 `isDisposed` 释放守卫与写入失败可重试机制。
- **Windows 侧车安全与事务锁闭合（`lib/agy/deploy.js`、`lib/proactive/core.js`、`lib/mcp/handlers.js`）**：Windows `.cmd`/`.bat` 拒绝多行及 shell 元字符 prompt 传参（防换行截断与 BatBadBut 风险）、使用绝对路径 `powershell.exe`、修正 `PATH` 扩展名优先级并限制 LS 探针仅访问回环地址；导出 RMW 事务统一包入 `withCoreStateLock`，`ackSleepConsolidation` / `recordObsessionClue` 支持 `triggerId` 防误清，并在 `upToId` 已淘汰（`idx < 0`）时安全释放匹配租约。

## [3.1.2] - 2026-12-26 · 跨端执念闭环、标准 Heartbeat 脉搏、7 天自动衰减、3D 观星台与全端统一 UI

### 跨端 3.0 核心欠账一次性收口（零 IM 绑定、零造轮子、严格遵循 `NO_REPLY` 静默契约）
- **跨端执念势阱全线通电与回声结算（`lib/agy/hooks.js`、`lib/ui/runtime-config.js`、`lib/proactive/core.js`）**：修齐 AGY Desktop / CLI 漏接 `isObsessionEnabled` 导致 `latent-obsession.json` 从未孵化的问题（默认开启 `latent.obsessionEnabled: true`）；每轮真实用户消息自动结算回声（`fulfilled` / `deflected`）与未回计数归零，`[ARUPA_HEARTBEAT:...]` 合成回合自动防回环跳过。
- **零 IM 绑定标准 Heartbeat 脉搏与三层前置门控（`lib/proactive/core.js`、`lib/proactive/prompt-rules.js`、`lib/mcp/handlers.js`、`lib/agy/deploy.js`、`bin/arupa.mjs`）**：
  - 复用跨进程 `dt` 守恒的 NHPP 时空节律与关系腔硬闸（`WORK_TONE` 事务词表 + 无素材防编造具体事实），抽出宿主无关零依赖内核 `lib/proactive/core.js`；
  - 新增标准 MCP 工具 `arupa_heartbeat`（`poll / commit_speak / ack_consolidate / status`）、`arupa_prep_clue`、`arupa_wiki_note`（严禁改 `CORE.md`，拒绝未迁移 V2 `VAULT/`，阻断路径穿越与符号链接）与 `heartbeat` Prompt；
  - 新增 CLI `arupa heartbeat [--gate] [--webhook http://127.0.0.1:...]`（严格回环防 SSRF，未命中 `exit 0` 零 Token）；
  - `arupa deploy --target agy --scope global` 自动生成默认**禁用**的 AGY 原生条件门控定时侧车 `sidecars/arupa-heartbeat/sidecar.json`（先查 `RUN_STATE_RUNNING` 忙时不打扰，由用户在 Scheduled Tasks 面板按需启用）。
- **7 天幂等 SQLite 遗忘衰减 + FTS5 完整性自愈（`lib/proactive/core.js`、`lib/agy/hooks.js`）**：跨端回合与 Heartbeat 共用 7 天幂等周期（与 DSH `lint-state.json` 协同防双倍折半 `recall_count`），自动校验并必要时重建 `memory_fts`。
- **Letta 式休眠期静默记忆整理（Sleep-Time Compute）**：`Stop` Hook 落盘有界脱敏 `sleep-buffer.json`；空闲满 30 分钟且积攒 ≥3 轮后由 Heartbeat 下发 `silent_consolidate`，经宿主模型查重、`memory_remember` 与 `arupa_wiki_note` 静默沉淀至 SQLite 与 V3 `WIKI/{01-SELF,02-BOND,03-INSIGHTS}` 后推进游标并回 `NO_REPLY`。
- **UI 与 CLI 菜单同步（`lib/ui/view-model.js`、`lib/ui/dashboard-html.js`、`lib/ui/cli-menu.js`）**：Tab 4 遥测新增主动脉搏/今日计数、休眠待整理切片与最近衰减日期，补充执念势阱与 Heartbeat 开关（CLI `[3]` 同步可见）。

### 观星台重构、JEPA 胶囊开关、默认静默注入与全端文档/UI 基准固化
- **DSH 前端统一对齐 Canonical UI Spec v1.0（`lib/client.js`、`lib/index.js`、`lib/config.js`、`lib/memory/tools.js`、`lib/memory/export.js`）**：将 DSH Cordis React 设置页统一到星炬 Hero 双胶囊（含四态 `JEPA / M3` 胶囊开关与实时回退）、3D 深空 PSF 高维潜态星图 `<canvas>`（含可交互暖金恒星内核、6 颗姿态信标、外轨记忆星、360° 拖拽、52px 平滑制动与前景核心退让）、4 页签信息架构（「一键坍缩此刻状态」/「查看 Agent 当前起念」/ 5 档事实温度筛选含脱敏原话 `quote` / 只读 `CORE.md` 预览 / Tab 4 遥测三宫格 + `HostExtensionSlot` 折叠区），并打通 DSH Host 端 `PragmaticEncoderPort` 与 `jepa.enabled` 跨端同步（严守零新增 React Hook 与 `37/37` 客户端契约）。
- **顶部 `JEPA / M3` 实时胶囊开关与跨进程无损回退（`lib/ports/pragmatic-encoder.js`、`lib/ui/runtime-config.js`、`lib/mcp/handlers.js`、`lib/ui/view-model.js`、`lib/ui/dashboard-html.js`、`lib/ui/cli-menu.js`、`bin/arupa*.mjs`）**：持久化 `jepa.enabled`（默认 `true`），未安装时静态显示 `M3`，已安装时提供三端同步开关（Hero 胶囊 / Tab 4 勾选框 / CLI `[6]` `t` 键）与 `initInFlight` 冷启动单飞守卫（`initOnce` 继续强制全树 SHA-256 校验），关闭即免重启旁路 ONNX 无损回退 `M3`。
- **全平台安装/使用手册与跨端统一 UI 标准参照固化（`docs/INSTALL-GUIDE.md`、`docs/USER-GUIDE.md`、`docs/SPEC-CANONICAL-UI.md`、`docs/ARUPA-2.0-GUIDE.md`、`lib/ui/canonical-contract.js`）**：补齐 V3.1 全平台安装说明与去黑话用户手册，并将现役星炬控制台固化为机读契约 `CANONICAL_UI_CONTRACT` 与标准设计规范 `v1.0`。
- **默认隐藏对话思维链中的 Hook 注入（`lib/ui/runtime-config.js`、`lib/agy/hooks.js`）**：新增 `diagnostics.showHookInjection` 开关（默认 `false`），在 AGY Desktop / CLI 默认下改用 `ephemeralMessage`（官方契约转换为隐藏系统消息）保持人格与历史记忆正常生效且不破坏聊天沉浸感；在「运行与诊断」及 CLI 菜单 `[3]` 中开启后切回明文 `systemMessage` 便于测试排查。
- **3D 深空高维球面、可交互暖金恒星内核与低功耗渲染（`lib/ui/dashboard-html.js`、`lib/ui/view-model.js`）**：移除「复制共在手记」，升级为预烘焙 PSF 星点纹理 + 离屏深空银河底图（DPR 上限 `1.75`、低配电脑丝滑运行）、210 颗星云球面/赤道星带粒子与 2 道极细天球经纬环；让中心**暖金恒星内核（`☉ 恒星内核`）**始终清晰透出并支持悬停制动与点击固定（显示 `CORE.md` 一行底色摘要）；性格信标与记忆星改为天文衍射星芒并消除卡通土星环/菱形。
- **PR #56 对抗审计修复（`lib/ui/view-model.js`、`lib/mcp/handlers.js`、`lib/ui/jepa-installer.js`）**：
  - `P1-1`：`genesis_persona` 在写 `WIKI/` 前拦截非空旧版 V2 `VAULT/`（返回 `V2_VAULT_NEEDS_MIGRATION`），防止新建目录遮蔽旧记忆，并同步在 `detectHandwrittenFiles` 扫描 V2 `VAULT/` 与 `IDENTITY/`。
  - `P2-1`：修复 `buildMigrationSummary` / `apply_migration` 与 `lib/migrate.js` 真实返回字段的对齐（`moves`/`legacyLogs`/`coreAction`/`archived`/`status`/`migratedCount`/`archivedCount`）。
  - `P2-2`：`installJepaRuntime` 对称拒绝 `target inside source` 目录重叠。
- **概念理顺与直白文案（`lib/ui/view-model.js`、`lib/ui/dashboard-html.js`、`lib/ui/cli-menu.js`）**：
  - 将「一键坍缩此刻状态」（只读观测 `observe_collapse`）与剧透封印的「查看 Agent 当前起念」（目标驱动主动搭讪线索 `latent-obsession.json`，严格脱敏零 `psi`/零向量）清晰分开；
  - 将第 3 页签重命名为「人格档案」，已有 `CORE.md` 时默认折叠空白库初始化向导。
- **修复 MCP App 剪贴板写入（`lib/mcp/handlers.js`、`lib/ui/dashboard-html.js`）**：在 `ui://arupa/dashboard.html` 的 `_meta.ui.permissions` 补齐 `{ clipboardWrite: {} }`，并为「复制全文」增加 `<textarea>` + `document.execCommand('copy')` 回退逻辑。

## [3.1.1] - 2026-12-26 · 修复 MCP App / Web 控制台内联脚本模板转义导致的渲染空白

### 修复跨端控制台内联脚本正则转义缺陷并补齐语法编译护栏
- **根因修复（`lib/ui/dashboard-html.js`）**：`renderDashboardHtml()` 改用 `String.raw` 模板并替换内联反引号为 `\x60`，彻底修复普通模板字符串吞掉正则反斜杠导致客户端报 `SyntaxError: Invalid regular expression`、iframe 白屏的问题。
- **永久回归护栏（`test/v31-multi-agent-ui.test.js`）**：在 `U1` 中新增对 MCP App 与本地 Web 控制台两种模式下全部 `<script>` 块的 `new Function()` 语法编译断言，杜绝同类转义缺陷复发。

## [3.1.0] - 2026-12-26 · 跨 Agent 统一星炬控制台（MCP App + Web UI）与 CLI 交互菜单

### 跨生态统一 UI 布局模板（MCP App 原生面板 + 本地 Web 控制台）、CLI 交互菜单与端侧 JEPA 安装器
- **统一跨端 UI 域（`./ui` → `lib/ui/`，零外部依赖、DAG 无环）**：
  - `view-model.js`：复用 `WIKI/`、`SQLite v4`、`1024D` 潜态投影与 5 天沉淀，输出 `< 150 KB` 全脱敏 ViewModel（零宿主机路径、零原始向量、零评分），完整支持 `load_state` / `read_wiki_doc` / `search_facts` / `toggle_pin` / `archive_fact` / `save_settings` / `genesis_persona`（手写文件保护 + 备份覆写）/ `plan_migration` / `apply_migration`。
  - `dashboard-html.js`：忠实复刻 DSH 星炬 Hero 版头与 280×280 相态干涉星云环 SVG（6 阶傅里叶谐波、36 方位刻度、32 束反向星冕、遵循 `prefers-reduced-motion`），四页签极简底线导航（观星与总览 / 白盒记忆库 / 人格与起念 / 运行与诊断），零外网请求、零 `innerHTML` 写入。
  - `runtime-config.js`：`<state>/arupa-ui-config.json` 有界无符号链接持久化，已接入 `lib/agy/hooks.js`（`latent.mode = "off"` 时真实静音 `arupaTurnStep`）。
- **AGY Desktop 原生 MCP App（`lib/mcp/handlers.js`）**：注册第 8 工具 `arupa_dashboard`（支持 `aux_pane` 右侧副面板与 `global` 侧栏入口）、第 9 工具 `arupa_ui_action`（`visibility: ["app"]`，不对模型暴露）及第 5 资源 `ui://arupa/dashboard.html`（`text/html;profile=mcp-app`，严格走 `TurnGate` `assertMemoryReadAllowed` 门控）。
- **本地回环 Web 控制台（`arupa ui` / `lib/ui/http-console.js`）**：复用同一份 HTML 模板，强制回环绑定（拒 `0.0.0.0`）、256-bit 随机 Token（`#token=` 首帧擦除）、`timingSafeEqual`、严格 `Host`/`Origin`/CSP/`415` 防护与无 shell 浏览器拉起。
- **零依赖标准 CLI 交互菜单（`arupa` 无参 TTY / `arupa menu` / `lib/ui/cli-menu.js`）**：7 项纯终端菜单支持键盘/数字导航与实时设置切换，非 TTY/CI 环境零阻塞打印命令行速览；`finally` 必恢复终端状态。
- **端侧 JEPA 安装器（`arupa jepa-install` / `lib/ui/jepa-installer.js`）**：解压前 `tar -tf / -tvf` 预检阻断 Zip-Slip / 盘符冒号 / 符号链接与硬链接，经 `verifyJepaRuntimeBundle`（全树 SHA-256 + Unigram 分词器）校验通过后原子替换，失败无损回滚。
- **测试基线**：新增 `test/v31-multi-agent-ui.test.js`（`U1–U5`），更新 MCP 工具计数断言（`7 → 9`），基线升至 `677 / 677 PASS`，`test-client-page.mjs` `37 / 37 PASS`。

## [3.0.1] - 2026-12-26 · 零依赖 Unigram 分词器与端侧 JEPA 闭环

### 零依赖纯 JS SentencePiece Unigram 分词器与端侧 JEPA 推理闭环
- **纯 JS Unigram 分词器（`lib/ports/unigram-tokenizer.js`）**：100% 零外部依赖（仅 `node:crypto` + `node:fs`），支持有界 `O_NOFOLLOW | O_NONBLOCK` + `bigint` `(dev, ino)` 防符号链接读取与 `fd` 级 SHA-256 防 TOCTOU 校验（非法 `expectedSha256` 严格 fail-closed）、超长输入 UTF-16 代理对安全预切片、Unicode 码点级 Viterbi DP、连续 `<unk>` 折叠、特殊控制符 ID + 字面串双封禁防注入，以及 `<= 64` 码点词片入表上限。
- **`PragmaticEncoderPort` 自动分词接线（`lib/ports/pragmatic-encoder.js`）**：自动加载侧载运行包中的 `tokenizer.json`，按 `manifest.textPrefix`（`e5` 系列默认 `'passage: '`）仅对分词器输入加前缀，确保 13 维语用韵律特征 `extractIntrinsic13` 严格基于无前缀原始文本；空占位 `{}` 仍无损回退 `tokenizer-adapter-missing`。
- **回归测试（`test/v3-b-mcp-jepa.test.js`）**：新增 `B8` 分词器精确解码、抗注入、超长预切片与 `expectedSha256` fail-closed 回归覆盖（全量基线 `672 / 672 PASS`）。

## [3.0.0] - 2026-12-25 · 无相 · Arupa 3.0（星炬 / Pharos）

### 破坏性变更与升级指引（Breaking Major）
- **包名与 DSH 插件 ID 正式去历史债**：`package.json.name` 由 `dsh-doubao-memory` 迁为 `dsh-arupa`，`cordis.patch.yml` 条目 ID 由 `doubao-memory` 迁为 `arupa`（客户端槽位 `dsh-arupa#arupa`、`arupa-devmode-chip`、视图索引 `~/.dsh-arupa/views.json` 与日志 `arupa.log`）；`persona-generate` / `persona-registry` 继续向后兼容识别 V2 `<!-- generated-by: dsh-doubao-memory -->` 标记，避免把旧生成文件误判为手写/外来文件。
  - **DSH V2 老用户升级路径**：先卸载/禁用旧 `dsh-doubao-memory` 插件，再安装 `dsh-arupa`，并将 `dataRoot` 指回原人格目录（外置人格数据与记忆 100% 保留；可选运行 `arupa migrate --data-root <path> --apply` 升级至 V3 `WIKI/` 三域）。AGY / MCP 新端原生使用 `arupa`，无历史包名包袱。

### 里程碑总览（跨生态一核多壳 · 六端口解耦 · 零外部依赖 MCP · AGY 原生接入）
- **Phase 3.0-A1 · 历史资产物理退役与基线清零（PR #46）**：
  - 解绑并物理退役 `lib/jitrl/`、`lib/snapshot/`、`lib/reflect/` 与 V1 囤料 `proactive/{gather,stash}.js`（及旧定时 Reflect 任务自动清理），后台管线收敛为纯净 **3 相（Ingest / Wiki / Lint）**；
  - 清除唯一已知红（`stashSends=0`），实现全量测试基线 **100% PASS**；新增顶层 `llm.defaultModel / fallbackModels` 自动回退旧 `snapshot.model`。
- **Phase 3.0-A2 · 五端口抽离、P0 Predict–Update 修正与观测者效应透镜（PR #48 / #49）**：
  - 落地 `lib/ports/`（`LlmPort` / `SessionSourcePort` / `ChannelDeliveryPort` / `ToolRegistryPort` / `TurnGatePort` fail-closed 读写拦截），拆分宿主无关 `LatentEngine`；
  - 修复 `manifold.js` P0 时间增益错误耦合缺陷（Predict–Update 拆分、`warmup30` 锚点 + `α_m=0.05`）、双势阱对称退缩节流、连续 `codeDensity` 软调制；
  - 补齐 128B 零原文事件溯源与预分配缓冲快速重放、5 天 0 LLM 几何末那识沉淀、双不确定性观测透镜与阅后即散 `renderCollapseProse()`。
- **Phase 3.0-A3 · 1 核 3 域双布局与零损迁移引擎（PR #50）**：
  - 落地 `WIKI/{01-SELF,02-BOND,03-INSIGHTS}` 优先、V2 `VAULT/` 只读回退的双布局扫描与会话日期戳 `[YYYY-MM-DD]`；
  - 新增 `lib/migrate.js` / `bin/arupa-migrate.mjs`（原地升级整包 SHA-256 备份 + 一键回滚 + `--from-dsh` 无损克隆源库零改动 + 混合源保护），归档最后 3 份 V1 参考文档至本地 `archive/docs/`。
- **Phase 3.0-B · 单包多入口、零依赖 MCP 与第 6 端口 JEPA（PR #51）**：
  - 根 `package.json` 增开 `./core`、`./mcp` 出口与 `bin` 入口（`arupa` / `arupa-mcp`），并随 `bin/` 分发 `bin/arupa-migrate.mjs`（由 `arupa migrate` 调用）；全链路 BFS 传递闭包锁死零 DSH / Cordis 依赖；
  - 新增第 6 端口 `PragmaticEncoderPort`（默认探测共享侧载 `Selective-INT8 JEPA`，`O_NOFOLLOW` + 全依赖树 SHA-256 校验含 `*.so.<ver>` 与 `.wasm`，缺模/异常自动无损回退纯代数 `M3`）；
  - 交付零外部依赖 MCP Server（Stdio + Streamable HTTP `2025-03-26`，回环绑定、256-bit Bearer 恒时校验、拒 `Origin`/伪造 `Host`/旧版 `GET /sse`、强制 `Content-Type: application/json`、`1 MB` 上限、现开只读 SQLite 防 WAL stale）。
- **Phase 3.0-C1 · AGY Desktop + CLI 原生插件与跨进程单写者锁（PR #52）**：
  - 新增 `./agy` 出口（`lib/agy/` + `bin/arupa-agy-hook.mjs`），交付 `arupa deploy --target agy --scope global|workspace` 与 `arupa turn-step`，通过真实 `agy plugin validate --strict --json`；
  - 外置共享 `dataRoot`（明确绝不使用分离的 `$PLUGIN_DATA`）、`.arupa-writer.lock` 跨进程单写者互斥锁（活 PID 绝不按墙钟抢占）+ 幂等游标、`ARUPA_TURN_ROLE` / `ARUPA_DISABLED` fail-closed 闸门、`PreInvocation` 严格 `invocationNum === 0/'0'` 门控、`Stop` 异步 detached worker + 允许根目录 `.jsonl` 限制，以及第 7 个 MCP 工具 `arupa_turn_step`。
- **Phase 3.0-D · 7 面视觉与元数据同步（星炬 / Pharos）**：
  - 同步升级 `assets/icon.svg`、`docs/arupa-banner.svg`、`docs/arupa-architecture.png`（3200×2080 重渲染并目视复检）、`locale/*.json`、`docs/DETAIL*.md`、`README*.md`、`docs/ARUPA-2.0-GUIDE.md`、`docs/INDEX.md`、`lib/client.js` Hero 版头（零新增 React Hook、零控件索引变动）、`package.json` 与 `CHANGELOG.md`；
  - `test/docs-contract.test.js` 新增常青品牌面无旧代号/旧版本号残留及 `CHANGELOG.md` 顶标题与 `package.json.version` 精确一致断言。

### 实证基石
- **Study II 全量盲评 Shapley 归因 + Arupa-JEPA 去话题语用表征**：`5,800` 次跨家族盲评锁定 `K_110 (C1 + C2b)` 最优尾部减法组合（砍除 `C4 / C2c / C6`）；`E5.1` 零重叠 `Hit@10 = 0.3600`，`E5.2` 冻结 `147.19 MB` `Selective-INT8 ONNX`（`P50 6.76 ms`、保真 `99.13%`），详见 `docs/RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md`。

## [2.3.4] - 2026-12-22 · 脉冲星版头回归、设置页去重收折与通用更新检查

### 新增与优化
- **保留独立天体代号版头（不含版本号）**：`lib/client.js` Hero 版头与 `docs/arupa-banner.svg` 恢复「**脉冲星 / Pulsar**」定制视觉标注，同时继续保持不硬编码 `2.3` 版本号；`README.md` / `README.en.md` 顶栏改为动态 `Latest Release` 链接。
- **消除双重 `shadow / active` 混淆与首屏进一步精简（`lib/client.js`，零新增 React Hook）**：
  - 完整将「事实记忆（SQLite）」看板（温度分桶、淡出摘要与最近 15 条记忆）收折进 Tier 3「高级配置与运维」并与启停开关、检索策略合并；首屏仅留版头、共在显影与运行控制、人格选择、主动搭讪边界与静音。
  - Tier 3「搭讪触发方式」改用清晰中文选项（`传统能量曲线` / `引力伴跑对照` / `引力引擎接管`），不再复用易混的 `shadow / active` 字样，也移除 `proactive.*` / `factMemory.*` 原始配置键标签；处于默认「传统能量曲线」时自动隐藏 `时间脉冲节律`、`性格热力学先验`、`启用执念势阱` 三项子控件。
  - 区分保存按钮文案（首屏 `保存潜态设置` vs 进阶 `保存进阶潜态设置`），清理未使用的 `saveJitrl` / `saveDevMode` / `setJitrl` 死代码。
- **内置「白盒记忆库」（无需 Obsidian）并移除冗余事实记忆启停开关**：
  - Host 新增只读、防符号链接穿越、自动脱敏与严格预算截断的白盒视图 `<stateDir>/views/wiki.json`（`IDENTITY/CORE.md` + `VAULT/` Markdown，按元数据指纹增量刷新）；
  - `lib/client.js` 在首屏下方新增默认折叠的「**白盒记忆库（LLM Wiki · 事实记忆）**」双标签页（极简底线 tab + 双栏编辑感 Markdown 阅读器 + 分类筛选 + 复制全文 + 统一收容 SQLite 事实记忆温度带与近期记忆，仅追加 1 个末尾 Hook，保持 `states[0..15]` 严格无漂移，纯 `React.createElement` 渲染零 HTML 注入）；
  - 事实记忆作为系统基石不再暴露 UI 关闭开关（`lib/config.js` 保持向后兼容默认 `true`），Tier 3 仅留「非 Active 时的检索回退策略」。
- **通用只读更新检查方案（`RUNTIME/scripts/check-update.mjs` + `docs/UPDATE.md`）**：
  - 零外部依赖、纯只读、GitHub Releases → Gitee Releases 自动回退，输出 Agent 友好的 `--json` 结构化结果与可选 `--exit-code`（`10` 表示有新版本），不硬编码本地代理、不修改任何用户数据。
  - `package.json` 新增 `npm run check:update`，`README.md` / `README.en.md` 补充检查更新说明并链接至 `docs/UPDATE.md`。
- **V2.3 实测期只读止血（零磁盘目录变更，向后完全兼容）**：
  - `lib/latent/seeds.js`：`compileSeedManifold` 改为双层配额分配（核心域 `identity / relationship / insights / user / other` 公平轮转防大目录饥饿；`projects` 仅保留受限对比槽位，核心存在时最多 `max(16, floor(maxSeeds/8))`），并将 `priorField` 改为核心类质心加权（`identity:1.0, relationship:1.0, insights:0.8, user:0.6, other:0.4`），彻底排除 `05-PROJECTS` 对静息人格先验的拉偏（仅纯项目库兜底）。
  - `lib/latent-runtime.js`：`getSemanticBridge()` 编译 Term-RI 语义桥时跳过 `projects` 种子，避免与 SQLite `memory_gist` 双倍虚增共现计数及扭曲 IDF / `N_cooc`。
  - `lib/proactive/material.js` / `themes.js`：移除私人硬编码文件名，新增防符号链接的 `listVaultAssertionFiles` 动态通扫 `02-USER/`（排除 `梗.md`）与 `03-RELATIONSHIP/`，保留 `02-USER/梗.md` 兼容读取。

## [2.3.3] - 2026-12-22 · 主动搭讪群聊/私聊边界与移除内置飞书直发（开源解耦）

### 新增与优化
- **纯开源群聊/私聊边界 (`proactive.allowGroupChat` & `proactive.excludeSessions`, volatile)**：
  - 新增纯策略模块 `lib/proactive/group-policy.js`（零私有接力/桥接协议硬编码、零外部 IM 插件文件读取，不介入宿主机或 IM 渠道选择）：
    - `allowGroupChat`（默认 `false`）：仅控制是否允许在群聊中主动搭讪；仅认标准字段（`header.chatType/chat_type/isGroup`）与运行期标准标记（`source.chatType/chat_type/isGroup`，`WeakSet` 记录，兼容冻结 agent 对象）；
    - `excludeSessions`（默认 `[]`）：通用排除规则列表，支持会话 ID/前缀、`agentPreset` 或标题关键词。
  - `lib/proactive/index.js` 在宽限期前、拿锁后、`maybeGather` 内与 LLM 生成后投递前四处重判边界；后台囤料与执念筹备 notice 始终跳过群聊与被排除会话；主动搭讪投递统一只走宿主会话（`agent.followup`），由所属 IM 渠道插件自行转发。
- **UI 设置页精简与常青去版本号 (`lib/client.js`, `locale/*.json`, `assets/icon.svg`, `docs/arupa-banner.svg`, `docs/DETAIL*.md`)**：
  - 移除 UI 版头、插件摘要、商店标题、图标/横幅与 `DETAIL*.md` 中的硬编码版本号与发行代号，统一为常青品牌 **无相 · Arupa**（版本号由宿主读取 `package.json` 展示，便于后续发版维护）。
  - 首屏精简（零新增 React Hook）：Tier 1 仅保留运行模式、人格注入模式与 `专注 / Dev 协调模式`；原 7 项低频技术开关折叠至「高级配置与运维」并与「潜态引力搭讪」合并保存；事实记忆启停开关与检索策略合并收折（默认隐藏未实装的 `semantic` 选项，仅保留兼容）；移除默认开启的 JitRL 独立设置块（后端配置与默认值保持不变）。
  - 在 Tier 2「事实记忆」下方新增轻量区块「主动搭讪 · 边界与静音」，包含 `允许在群聊中主动搭讪`、`暂时静音主动搭讪`（复用既有 `proactive.paused`）与 `排除会话 / 预设（可选）` 多行规则框及独立保存按钮；`dirty.proactive` 纳入 `anyDirty` 防外部刷新覆盖。

### 移除与平滑迁移
- **移除历史飞书直发旁路与外部 IM 插件耦合**：
  - 删除 `lib/proactive/feishu.js`、`test/feishu-token-cache.test.js`、`RUNTIME/scripts/test-proactive-feishu-route.mjs` 与 `RUNTIME/scripts/test-proactive-feishu.mjs`；
  - 移除 `proactive.feishu` 配置段、`resolveFeishuCredentials`、`readAppSecret`、`tokenCache`、`feishu-selftest.flag`、`credential-fingerprint` 及对外部 `feishu-plugin/state.json` / `dsh-im-connect/sessions.json` 的读取；
  - **旧配置平滑迁移**：Schemastery 默认静默容忍旧 `cordis.patch.yml` 中的未知 `proactive.feishu` 字段；运行期若检测到 `proactive.feishu.enabled === true`，仅记录一次不含敏感信息的 `deprecated-config-ignored` 提示日志并继续经宿主会话 `agent.followup` 投递，`enabled === false` 静默忽略。
- **元数据 (`package.json`)**：版本升至 `2.3.3`，`testBaseline` 更新为 `714 / 713`。

## [2.3.2] - 2026-12-22 · 修复 #39 / #40 / #41 与设置页旧版本号清理

### 修复与增强
- **Issue #39（`fact-memory-tools` 全部静默未注册）**：修复 `lib/memory/tools.js` 中 `memory_remember` 与 `memory_revise` 输出 schema 的 `id: { type: ['number', 'null'] }`（DSH `0.3` 强校验 JSON Schema 子集拒绝 `type` 数组，抛出的 `JsonSchemaError` 令整个 Cordis fiber 退出并连带丢失 `recall_memory` / `memory_get`），改为标准 `oneOf: [{ type: 'number' }, { type: 'null' }]`；为每个工具注册与引导段挂载增加独立 `try/catch` 隔离与 `fact-memory-tools-mounted` 审计日志，并在 `lib/index.js` 的 `fact-memory-tools` 异步注入回调内补齐异常捕获。
- **Issue #40（M2 存量事实缺失 `ctx_sig`）**：`store.js` 新增 `getContextSigStats()`（零 Schema 变更，v3 无表安全返回 `0`）；`recall_memory`（按「记忆再巩固」语义，当轮不误回弹、跳过 `archived` 行且仅在 `setContextSig(...) === true` 时计数）、`memory_remember` 同值跳过/改钉分支以及 `upsertMemories` 同值跳过分支对缺失指纹的存量活跃记忆惰性补写 128B `ctx_sig`（`setContextSig` 保持 `activeRevision()` 严格不变）；三条惰性回填入口统一受 `canBackfillContextSig` 门控（`contextReinstatement=false` 时，`shadow` 与 `active` 模式均零 DB 补写副作用）。
- **Issue #41（M2 / M3 / M4 遥测可观测性）**：纯数值/布尔字段（零原话、零评分）：
  - `semanticBridge` 新增 `built`、`dirty`、`lastCompiledAt`（ISO 时间校验）；
  - `reinstatement` 新增 `{ enabled, active, calls, hitsObserved, eligible, applied, blockedByNoSig, blockedBySim, blockedByAge, blockedByCooldown, blockedByInvalidSig, backfilledSigs, activeFactCount, contextSigCount }`（`computeReinstatementStep` 返回 `diagnostics` 计数）；
  - `doubleWell` 新增 `lastUpdateAt`；`metric` 新增 `revision`、`lastDay`（`DAY_KEY_RE` 校验）、`persisted`（仅真实解析成功才为 `true`）。
- **UI 文案清理 (`lib/client.js`)**：清理设置页残留的 `2.1` / `2.2` / `v2.3 M2..M4` 旧版本标签与注释（零新增 React Hook、零控件索引变动）。
- **元数据 (`package.json`)**：版本升至 `2.3.2`。

## [2.3.1] - 2026-12-22 · 视觉资产与元数据同步（Pulsar 图标 / 架构图 / Locale / 契约护栏）

### 变更
- **插件图标 (`assets/icon.svg`)**：升级为 V2.3 Pulsar 脉冲星造型（黑曜石圆角底 + `-24°` 双倾角灯塔光束 + 24 刻度天体钟环与活跃窗青弧 + 黄铜磁偶极环 + 中子星内核，`aria-label` 更新至 `Arupa 2.3 脉冲星 Pulsar`）。
- **架构全景图 (`docs/arupa-architecture.png`)**：重渲染为 V2.3 Pulsar 全景图（`PULSAR` 徽章、`SQLite v4` 128B TCM 与 O(1) 修订指纹、时空交互拓扑、NHPP Cox × 双核 Hawkes × 圆谐波、Term-RI 与 Log-Euclidean Rank-8 度规）。
- **插件商店多语言元数据 (`locale/zh.json` / `locale/en.json`)**：标题与简介同步至 **Arupa 2.3（脉冲星 / Pulsar）**。
- **前端设置页 (`lib/client.js`)**：Hero 内联 SVG 同步为脉冲星造型，保存提示文案由 `2.1 / 2.2` 更新为 `2.3`（零新增 React Hook、零控件索引变动）。
- **自动化防漏护栏（本地契约测试 `test/docs-contract.test.js`）**：新增主次版本号在 `assets/icon.svg`、`docs/arupa-banner.svg`、`locale/*.json`、`docs/DETAIL*.md`、`README*.md` 的一致性断言。
- **元数据 (`package.json`)**：版本升至 `2.3.1`。

## [2.3.0] - 2026-12-22 · 无相 · Arupa V2.3（脉冲星 / Pulsar）

### 里程碑总览（双轨交叉审计 `0 P0 / 0 P1` 收口 · 默认开关维持关闭 · 零 GPU / 零额外 LLM）
- **M1 · 时空交互拓扑 + 轮询无关 NHPP Cox / 双核 Hawkes + 衰减有效质量圆谐波**（`beta.1`–`beta.2` + `beta.9`）：`topology.js` / `impulse.js` / `clock.js`。
- **M2 · SQLite v4 `memory_context` 128B 1-bit TCM 情境复现 + 严格单调 BM25 + 精确 IDF 余弦**（`beta.3`–`beta.6`）：`reinstatement.js` / `schema.js` / `retrieval.js`。
- **M3 · 纯内存派生 `IDF²` 一跳 Term-RI 语义桥 + O(1) 抗 FTS5 触发器 `activeRevision()` + Water-Filling + 2s 单调读租约**（`beta.7` + `beta.9`）：`semantic-bridge.js` / `store.js`。
- **M4 · 尖点突变双势阱滞后 + Log-Euclidean SPD 正/负独立测地线球 Rank-8 黎曼度规**（`beta.8` + `beta.9`）：`double-well.js` / `metric.js`。

### PR #36 交叉审计 P2 收口
- **P2-1（检索器缓存即时释放）**：`LatentMemoryRetriever` 新增 `releaseCaches()`，`latent-runtime.js` 通过 `WeakRef` 追踪已创建检索器并在 `syncConfigState()` / 关闭分支同步清理 `_lastBridgeRef` / `_vecCache` / `_projCache`。
- **P2-2（回滚安全修订签名）**：`store.js` 将 `contentRevision++` 严格延迟至最外层 `tx()` 的 `COMMIT` 成功后，并在 `ROLLBACK` 路径补偿 SQLite 不回退的 `total_changes()` 增量，消除失败事务假阳性重建。
- **P2-3 & P2-8（读租约与精确时间边界）**：`refreshVault()` 改为扫描完成后打单调租约戳（含错误路径退避与非负 `elapsed >= 0` 防护）；`updateHarmonic()` 收紧精确边界 `nowMs >= 8.64e15`。
- **P2-4（`same-ms` 回退计数一致）**：`clock.js` `stepMonotonicWallClock` 在 `same-ms` 重放时保留 `rollbackStreak`，`double-well.js` 与 `topology.js` 语义对齐。
- **文档与品牌同步（P2-5 / P2-6 / P2-7 / P2-9）**：更新 `metric.js` 头注释、`RESEARCH-V2.3-PULSAR.md` §3.5（补充 Log-Euclidean SPD 独立测地线球说明，`MAX_TOTAL_CURVATURE=4.0` 保留为旧别名）、`DETAIL*.md` / `README*.md` / `lib/client.js` Hero Banner 至 **Arupa 2.3（脉冲星 / Pulsar）**，刷新 `package.json` `testBaseline`。
- **迁移与突发说明**：旧版缺少 `harmonic.mass` 的状态按跨度与样本数近似推算（随 `τ=30d` 指数收敛至原生有效质量）；Eckner 30 分钟槽下 24.5 分钟突发（49 条 / 30s）约增 `0.82` 有效质量（相对 `W ≈ 19.3` 约 `4%`，分量漂移 `< 0.10`）。

## [2.3.0-beta.9] - 2026-12-22 · 无相 · Arupa V2.3 Beta 9（文献驱动 6 项结构性收口）

### 优化与加固（预发行版，默认开关维持关闭，零 SQLite Schema 变更）
- **M4 Log-Euclidean SPD 李代数度规与正/负独立测地线球 (`lib/latent/metric.js` / `lib/latent-runtime.js` / `lib/latent/index.js`)**：依据 Arsigny et al. (*SIMAX* 2007)，以切空间对数参数 `η_k` 参数化主轴并派生 `w_k = expm1(η_k)`（主轴与 `latent-metric.json` 同步存储 `{ eta, w, lastDay, vec }` 及 `rollbackStreak`）。正/负切空间各自限秩 `<= 4`（总秩 `<= 8`），独立投影至测地线 L2 球 `B_2(R_+ = ln 3 ≈ 1.0986)` 与 `B_2(R_- = ln 10 ≈ 2.3026)`，从定理上保证 `λ_min(G) >= 0.10` 且彻底消除跨极性预算饥饿（4 条满额禁忌轴存在时正向轴仍可正常晋升）；**显式旧版有损迁移**：同符号轴数 `> 4` 时按 `|η|` 降序（稳定保序）保留前 4 条并丢弃多余弱轴，再经双遍 MGS 与测地线球投影；**晋升后验核验**：仅当新晋升轴真实通过正交化与球投影存活才递增 `revision` 并返回 `promoted: true`；遥测追加 `posGeoNorm` / `negGeoNorm`；保留 `MAX_TOTAL_CURVATURE` 为旧版兼容别名。
- **M3 O(1) 抗 FTS5 触发器 `activeRevision()` (`lib/memory/store.js`)**：以 `PRAGMA data_version`（跨连接/跨进程写入）+ 显式 `contentRevision`（`insert` / `supersede` / 活跃态→归档 `archiveById` / 归档→活跃 `setPinnedById` / 产生归档跃迁的 `decayBatch`）+ `total_changes() - nonContentDelta`（绕过 store 的原生 SQL 写入）取代全表 SHA-256 扫描。`reinforceById` / 活跃行 `setPinnedById` / 0 归档 `decayBatch` / `setContextSig` / `deleteContextSig` 通过实测 `total_changes()` 差值精确抵消 SQLite FTS5 `AFTER UPDATE` 触发器放大写入（实测 `+9` / `+1`），重复召回签名严格不变；对齐 `listActiveGistTexts()` 的 `COALESCE(status, 'active') != 'archived'`。
- **统一物理墙钟清洗与 3 次回退仲裁 (`lib/latent/clock.js` / `topology.js` / `double-well.js` / `metric.js`)**：零 `node:*`。自然日键与昼夜浮点小时始终由原始物理墙钟派生（绝不由逻辑计数器修改日期）；受单调时钟守卫（Kulkarni et al., *OPODIS* 2014）启发的连续 3 次回退仲裁统一接入 `topology.js`、`double-well.js` 与 `metric.js`（`metric.lastDay` 连续 3 次回退自愈并清理异常未来 `axis.lastDay` 与 `candidate.days`）。
- **M1 衰减有效质量圆谐波核 (`lib/latent/topology.js` / `lib/latent/index.js`)**：依据 Eckner (2017) 与 Mardia & Jupp (2000)，引入有效质量 `mass`、`CIRCADIAN_SLOT_MS = 30 min`、`CIRCADIAN_MIN_MASS = 1.5` 与 `α = m_add / W_next`。20 秒连发 20 条仍保持未成熟（`mass < 1.5`）；14 天白天历史后单小时 180 条凌晨刷屏新增质量 `<= 2.0` 且不翻转白天峰；30 天静默单条冲击权重严格随既有 `W` 缩放（重度成熟 `W ≈ 75` 约 `3.5%`、稳态每天 1 条 `W ≈ 17` 约 `13–16%`、稀疏 2 天 `W ≈ 2` 约 `> 50%`）。**显式旧版迁移**：缺失 `mass` 的旧状态按跨度与样本数确定性推算。
- **M3 Max-Min Fair Water-Filling 词元预算与去 `sourcePage` (`lib/latent/semantic-bridge.js`)**：依据 Bertsekas & Gallager (1992)，按清洗去重后的实际入队汉字 bigram 数 `|H|` 动态让渡空闲槽位（纯英文 `48/48`、纯中文 `48/48`、50 英文 + 单停用汉字仍 `48/48`、双侧充足 `24 + 24`）；移除 `normalizeDocInput` 对 `sourcePage` 的拼接避免无关文档虚连。
- **M3 Vault 2 秒单调读租约、设置即时释放与 M4 v1 联想对齐 (`lib/latent-runtime.js` / `lib/index.js` / `lib/latent/actuators.js`)**：`refreshVault()` 基于 `performance.now()` 实施 2 秒单调读租约（`force: true` 可绕过）；新增 `syncConfigState()` 并接入 `settings/document-updated`（切 `off` 或关闭 `semanticBridge` 时先失效元数据再立即释放内存，并在 `getSemanticBridge` 编译返回前复核防在途竞态）；`selectAssociativePriming` (v1) 启用度规时对齐 `positiveOnly: true` + `av.scale`，未启用时与 v2.2 平直余弦逐位一致。
- **元数据 (`package.json`)**：版本升至 `2.3.0-beta.9`。

### 验证
- 定向与契约测试（9 文件）：`57/57 PASS`；全量基线 `npm run test:baseline`：`EXIT 0`（`tests=712, pass=711, fail=1` 已知红，0 新增失败）；
- `npm pack --dry-run`：`2.3.0-beta.9 / 198 files / 1.3 MB`（已含 `lib/latent/clock.js`，零 `archive/` 或 `scripts/`），隐私扫描 `PRIVACY_HITS=0`；
- 内部零人设只读 L3 Diff 审计（`arupa_v23_beta9_auditor`）：`PASS (0 P0 / 0 P1)`。

## [2.3.0-beta.8] - 2026-12-22 · 无相 · Arupa V2.3 Beta 8（M4 尖点突变双势阱滞后与 Rank-8 正定黎曼度规）

### 新增与加固（默认关闭 `latent.nonlinearDynamics: false`，零 GPU、零 LLM、零 SQLite Schema 变更）
- **尖点突变双势阱滞后内核 (`lib/latent/double-well.js` / `lib/latent/manifold.js` / `lib/latent/index.js`)**：零 `node:*`。实现 `V(χ; a, b) = (1/4)χ⁴ + (1/2)aχ² - bχ` 与阻尼子步半隐式 Euler 积分（`α <= 0.45`，最小 `tauChiDays` 亦单调收敛无振荡），启用跨自然日反刷屏供能门控（非事务 `codeDensity <= 0.25`、显式 `NaN` fail-closed、`epDepth >= 3`、非退缩、跨足 `>= 5` 个自然日才向 `a < 0` 双稳态推进且仅在新合格自然日推进 `b`），支持 30 天静默高滞后保持、持续退缩可控逆向退相，以及连续 3 次时钟回退自愈（同步重置 `lastFuelDayKey`）；`latent-state.json` 缺失 `doubleWell` 时无损升级。
- **低秩正定黎曼度规内核 (`lib/latent/metric.js` / `lib/latent/index.js`)**：经双遍 Modified Gram-Schmidt 严格保障代数守恒律（`rank <= 8`、`Σ|w_k| <= 4.0` 且重缩放优先保护负曲率禁忌轴不被正向强化稀释、保证 `λ_min(G) >= 0.10 > 0`、与先天身份锚 `e_id` 正交 `|v_k · e_id| < 1e-12`），晋升前先校验线性无关防误驱逐有效轴或虚报 `promoted: true`，单调自然日守卫防时钟回退，内积归一化与逐元素有限值防护确保非单位向量严格 SPD，内置按对象引用与 `revision` 双重失效的 Rank-8 投影 LRU 缓存。
- **读写分离与运行时接线 (`lib/latent/actuators.js` / `lib/latent/impulse.js` / `lib/latent-runtime.js` / `lib/config.js` / `lib/index.js` / `lib/client.js`)**：
  - 负曲率避让仅作用于主动搭讪（`seedResonance` / `computeImpulsePotential`）与尾部无声联想（`selectAssociativePriming` / `selectAssociativePrimingV2`，统一 `positiveOnly` + 软缩放 `av.scale`）；`recall_memory` 精确字面查询严守平直欧氏内积，模糊查询仅允许正曲率增强，绝不压制客观回忆；`refreshVault()` 同步重正交化既有主轴；
  - 新增 `latent-metric.json`（零原话、零路径、零打分），仅在 `nonlinearDynamics: true` 且变更时持久化；`views/latent-shadow.json` 仅追加纯数值/布尔遥测 `{ doubleWell, metric }`；
  - 新增 `latent.nonlinearDynamics` 配置（默认 `false`、`.volatile()`）及设置页第 8 个复选框（零新增 React Hook、既有索引 `0..6` 完整保留）。
- **元数据 (`package.json`)**：版本升至 `2.3.0-beta.8`。

### 验证
- `test/v23-m4-double-well-metric.test.js`：6/6 通过（180 天四阶段滞后相变与逆向退相、100 次同日刷屏与 20 天代码流 0% 误分岔、禁忌轴反稀释保护、子空间线性相关防误驱逐、非单位向量 SPD 与 `NaN` 投影防护、时钟回退拒收、v1/v2 无声联想避让与反号不抬升、`refreshVault` 重正交化、同 `revision` 缓存失效、重启主轴恢复、Config/UI 零新增 Hook 与索引 `0..6` 保全）。

## [2.3.0-beta.7] - 2026-12-22 · 无相 · Arupa V2.3 Beta 7（M3 纯内存 IDF² 一跳 Term-RI 间接共现语义桥）

### 新增与加固（默认关闭 `latent.semanticBridge: false`，零落盘、零 GPU、零 LLM、零 SQLite Schema 变更）
- **纯内存 IDF² 一跳 Term-RI 语义桥内核 (`lib/latent/semantic-bridge.js` / `lib/latent/index.js`)**：零 `node:*`、零文件系统 IO、零静态索引矩阵驻留。从活跃 SQLite 事实与 VAULT 白盒种子正文 `label` 确定性编译共现向量（强制偶数非零位经 Murmur3 `fmix32` 即时生成、严格零均值），保留复合版本号/型号（`v2.3.0` / `gpt-4` / `gpt-5` / `llama-3` / `deepseek-r1`，禁用连字符子词拆分防前缀塌缩），为混合中英文保留 CJK 配额，内置高频枢轴词抑制（`N >= 10` 且 `DF/N > 0.5`）与冷启动平滑混合 `λ = min(0.45, 0.45 * N_cooc / 500)`（`coocCount` 为拥有非零共现向量的活跃词元数，与 `vocabSize` 同值）。
- **检索器与运行时零残留遗忘接线 (`lib/latent/actuators.js` / `lib/latent-runtime.js` / `lib/memory/store.js` / `lib/memory/idle-extract.js` / `lib/memory/safety-net.js` / `lib/index.js`)**：
  - `LatentMemoryRetriever` 支持可选 `getBridge`（校验 `_terms` / `_idf` 均合法），语义桥引用切换时自动清空 `_vecCache`；默认 `null` 时行为逐位不变；
  - `store.activeRevision()` 基于全部活跃行 `(id, subject, predicate, object)` 计算轻量 SHA-256 修订指纹（覆盖原地 `UPDATE`、`DELETE+INSERT` 复用 `id`、平衡 `archive/unarchive` 交换与跨进程写入），配合 `listActiveGistTexts()` 与 `onWrite` → `markSemanticBridgeDirty()` 联动；关闭开关或切至 `off` 立即释放内存引用；
  - `views/latent-shadow.json` 采用纯只读遥测 `{ enabled, active, docCount, vocabSize, coocCount, lambda }`（绝不在 `writeShadowView` 中同步触发重编），零词元、零原文、零分数。
- **配置与 UI (`lib/config.js` / `lib/client.js`)**：新增 `latent.semanticBridge`（默认 `false`、`.volatile()`），设置页在 `contextReinstatement` 之后追加第 7 个复选框（零新增 React Hook、既有索引 `0..5` 完整保留）。
- **元数据 (`package.json`)**：版本升至 `2.3.0-beta.7`。

### 验证
- `test/v23-m3-semantic-bridge.test.js`：7/7 通过（含 280 文档 / 20 条零词面重合间接链基准、型号前缀防塌缩、混合 ASCII+CJK 配额、高频枢轴词 `N=9/10` 边界、奇数 `nonZeros` 零均值、Real SQLite 原地 `UPDATE` / `DELETE+INSERT` 复用 `id` / 平衡交换 / `archive` / `supersede` / `vaultDir` 变更零残留遗忘、`writeShadowView` 非阻塞遥测、1,200 文档编译耗时护栏、Config/UI 零新增 Hook 与完整插件装配 E2E）。

## [2.3.0-beta.6] - 2026-12-22 · 无相 · Arupa V2.3 Beta 6（M2 严格单调 BM25 长度归一化恢复短关键词召回）

### 修复（响应只读交叉审计 `2e4dbcd` / PR #32）
- **P1 · 严格单调 BM25 长度归一化 IDF 查询覆盖度 (`lib/memory/retrieval.js`)**：在维持标准精确无扭曲 `idfCosine`（保留 `cosObj` 多词/非纯数字 ASCII 守卫）的前提下，叠加严格单调的 `bm25QueryCoverage`（`qRecall >= 0.72`、`BM25_B = 0.40`、长度枢轴 `avgdl` 来自 `buildReinstatementIdf` 语料统计）。向事实追加任意无关词（含低权重词）必然不增分，长文噪音事实自然衰减，同时在 `N=22`、`N=2000` 成熟库与冷启动 `null` 三档全量恢复 `血脂 / 手冲 / 手冲黑咖啡 / 后端开发工作 / 团子是什么猫`。
- **召回/精确率契约说明**：全部寒暄/泛词负例（`下午好 / 早上好 / 工作 / 喜欢 / 今天天气怎么样 / 今天做了什么 / 晚上吃什么 / 晚上`）、否定句（`我今天不体检 / 我明天要体检 / 明天要生日`）、时间对抗 `昨天公园日记`、纯数字（含纯数字宾语）与跨主体负例维持零误放行；当 LLM 主动调用 `recall_memory` 查询非停用实体单名词（如 `散步 / 跑步 / 公司 / 电影`）或 `喜欢看什么` 时，命中常规长度事实属预期行为，不再设黑名单拦截。
- **元数据 (`package.json`)**：版本升至 `2.3.0-beta.6`。

### 验证
- `test/v23-m2-reinstatement.test.js`：`62 × 3 = 186` 项对抗断言（含 `团子是什么猫` 无豁免全三档与 `昨天公园日记` 恢复）全绿，新增严格单调性、60 字长文噪音衰减、纯数字宾语 `0`、`avgdl >= 4` 单测，以及默认 `LexicalRetriever` E2E（过去相对时间戳推进 3 轮跨冷却后 `recall_memory({ query: '血脂' })` 触发重现）。

## [2.3.0-beta.5] - 2026-12-22 · 无相 · Arupa V2.3 Beta 5（M2 情境复现尺度不变纯 IDF 余弦校准）

### 修复（响应只读交叉审计 `811f754` / PR #31）
- **P1 · 尺度不变纯数学 IDF 加权余弦 (`lib/memory/retrieval.js` / `lib/memory/index.js` / `lib/memory/recall.js` / `lib/memory/tools.js`)**：彻底移除单侧覆盖率、`O(N^0.45)` 硬截断、寒暄黑名单、属格正则猜测与子集挑选（`keyEffSet`），改为纯数学尺度不变 `IDF-weighted Cosine`（不改 `LexicalRetriever` 排序）：
  - **尺度不变平滑 IDF**：`buildReinstatementIdf(pool)` 复用单次 `Set`、取最近 `2000` 条活跃事实（匹配 `store.listGists()` `ORDER BY id`）；`w *= log(1 + (N+1)/(freq+1))`，仅对 `DF/N > 0.35`（`N >= 10`）施加线性阻尼，避免 `N=500..2000` 误杀核心实体；
  - **保留否定词与第三人称**：从 `STOP_CHARS` 移除「不/没/要/他/她/它」，从 `GENERIC_SUBJECTS` 移除「他/她/它」，保护「我今天不体检 / 我明天要体检 / 明天要生日」及紧邻称谓形式（如「他生日」）；
  - **纯数字与低信息时间/泛词降权**：纯数字 ASCII（`16` / `2026` / `10`）降权至 `0.5`，`LOW_INFO_BIGRAMS`（含「今年/去年/明年/今天/明天/昨天」等）降权至 `0.25`；
  - **严格领域一致三通道余弦**：`cosKey`（`S ∪ P`）、`cosFull`（`S ∪ P ∪ O`）、`cosObj`（多词/非纯数字 ASCII 宾语）；显式界定纯字面边界（深层句法指代/所有格消解与语义改写归属 M3 Term-RI 或未来语义检索器 `opts.preferRaw: true`）；
  - **零额外 SQLite 查询**：`recallMemories` 新增可选 `onPool` 回调，`recall_memory` 直接复用已读取的活跃池构建 `idfTable`（`listGists()` 仅调用 1 次）。
- **元数据 (`package.json`)**：版本升至 `2.3.0-beta.5`。

### 验证
- `test/v23-m2-reinstatement.test.js` 覆盖 `N=22` / `N=2000` 成熟库 / 冷启动 `null` 三档对抗集（含全部二审假阳性、修饰语「的」正例、否定句/纯数字/跨主体负例）、`DF/N > 0.35` 与 `N < 4` 直测、`buildReinstatementIdf` 单测（空/坏输入/去重/尾切片 2050/异常 `df` 防 `NaN`），以及默认 `LexicalRetriever` E2E（实证 `listGists()` 仅调 1 次且「晚上吃什么 / 下午好 / 用户生日」零误触发）。

## [2.3.0-beta.4] - 2026-12-22 · 无相 · Arupa V2.3 Beta 4（M2 交叉审计 P1 修复与 P2 收口）

### 修复与加固（响应只读交叉审计 `b056a38` / PR #30）
- **P1 · 检索器无关的查询-事实相关性评分 (`lib/memory/retrieval.js` / `lib/memory/index.js` / `lib/memory/tools.js`)**：新增纯函数 `computeFactReinstatementSim(query, fact, rawSim, opts)` 专供 TCM 情境复现门控（不改 `LexicalRetriever` 排序与召回结果），要求连续锚点（ASCII 词元或 >=2 字连续中文 bigram）匹配与覆盖率门控，完整保留「手冲/手机/户外」等词汇、防止跨主体/散字误触发及 `v2.3.0`/`v2.3.0-beta.4` 混淆，并支持 `opts.preferRaw` 透传未来语义检索器低分。
- **P2 · SQLite 指纹读取守卫 (`lib/latent-runtime.js` / `lib/memory/tools.js` / `lib/index.js`)**：新增 `canObserveReinstatement()`（单次读取 `mode`）与 `mountFactMemoryTools` 可选守卫 `canReinstatementObserve`（`try/catch` best-effort 降级），在 `!canWrite()` / `mode === 'off'` / `turnCount <= 0` / `active` 默认关闭时跳过 `store.getContextSigs` 查询。
- **P2 · 拓扑时钟边界加固 (`lib/latent/topology.js`)**：`updateHarmonic` 在 `tzOffsetMinutes === undefined` 时同样校验 `MAX_SAFE_MS`；`stepTopologyOnUserTurn` 将 `> 365d` 异常未来 `lastAssistantMs` 自愈移至冷启动分支之前。
- **元数据 (`package.json`)**：版本升至 `2.3.0-beta.4`，同步更新 `description` 至 `Arupa 2.3（代号 脉冲星 / Pulsar）`。

### 验证
- 扩充 `test/v23-m2-reinstatement.test.js` 覆盖 `computeFactReinstatementSim` 正负对抗集、默认 `LexicalRetriever` 端到端 `recall_memory -> applyContextReinstatement` 回环、`canReinstatementObserve: () => false` 零查库断言及拓扑冷启动/无时区极限自愈。

## [2.3.0-beta.3] - 2026-12-21 · 无相 · Arupa V2.3 Beta 3（M2 128B 1-bit TCM 情境重现）

### 新增（默认关闭 `latent.contextReinstatement: false`，兼容 v3 旧库平滑升级与只读降级）
- **128B 1-bit 符号量化情境重现内核 (`lib/latent/reinstatement.js` / `lib/latent/index.js`)**：零 `node:*`、零 GPU、零 LLM。提供 `quantizeField1Bit`、`dequantizeField1Bit`（精确单位范数 `±1/√D`）、`hammingCosine1Bit` 与 `computeReinstatementStep`；仅当 `sim >= 0.55`、记忆龄期 `>= 48h` 且距上次触发 `> 2` 轮时，以 `slerpClamp(θ_max = 0.12 rad)` 微调快态 `u_t`，绝不污染中态 `m_t`、慢态 `c_t`、姿态、离散度或拓扑。
- **SQLite Schema v4 `memory_context` 窄表 (`lib/memory/schema.js` / `lib/memory/store.js`)**：`SCHEMA_VERSION` 升至 `4`，新增 `memory_context(id PRIMARY KEY REFERENCES memory_gist(id) ON DELETE CASCADE, ctx_sig BLOB NOT NULL CHECK(length(ctx_sig) = 128))`；不改热表与 FTS 触发器；只读打开未迁移 v3 旧库时自动优雅降级，不抛异常。
- **写入与召回端到端依赖注入 (`lib/memory/upsert.js` / `lib/memory/idle-extract.js` / `lib/memory/tools.js` / `lib/latent-runtime.js` / `lib/config.js` / `lib/index.js` / `lib/client.js`)**：`upsertMemories` 惰性批取一次指纹；`memory_remember` / `memory_revise(supersede)` 自动落盘 `ctx_sig`；`recall_memory` 在只读连接关闭前批量读 `getContextSigs` 并回调 `applyContextReinstatement`；`shadow` 仅记录零原话 `lastReinstatement` 观测；新增 `latent.contextReinstatement` 配置（默认 `false`、`.volatile()`）及设置页零新增 React Hook 复选框。
- **M1 P2-B 收尾加固 (`lib/latent/topology.js` / `lib/proactive/index.js`)**：`localDayKey` 拒绝超出 `1970..9999` 的异常年份以保护 `distinctEpDays`；`markTopologyAssistantIdle` / `markTopologyProactiveSent` / `stepTopologyOnUserTurn` 与 `computeElapsedNhppDtHours` 支持极端未来锚点（`> 365d` 或连续 3 次回退）自愈。

### 验证
- 新增 `test/v23-m2-reinstatement.test.js`（覆盖量化理论余弦、门槛与冷却、SQLite v4 约束/级联/v3 只读降级、shadow/active/隔离 E2E、工具链回环与 M1 P2-B 自愈）；同步更新 `test/memory-commitments.test.js` 与 `test/memory-v2.test.js` 的 `SCHEMA_VERSION = 4` 断言。

## [2.3.0-beta.2] - 2026-12-21 · 无相 · Arupa V2.3 Beta 2（交叉审计首轮 6×P1 + 3×P2 修复）

### 修复（响应只读交叉审计 `419ce7e`，全数闭环并补回归测试）
- **P1-1 · 共享人格级 NHPP 评估时钟 (`lib/proactive/index.js` / `lib/latent/impulse.js`)**：新增 `computeElapsedNhppDtHours`，以人格级 `cfg._nhppClock` 记录真实流逝 `dtPollHours` 并透传 `effectivePollMs`，杜绝多空闲顶层会话与 `idle` 事件重复进入 `tryProactive` 时按固定步长重掷 Bernoulli；`evaluateNhppIgnition` 允许 `dtPollHours = 0`（返回 `pFire = 0, ignited = false`）。
- **P1-2 · `proactive.impulsePacing` 完整打通 (`lib/config.js` / `lib/index.js` / `lib/client.js` / `lib/proactive/index.js`)**：在 Schemastery schema 中新增 `impulsePacing: 'legacy' | 'nhpp'`（默认 `'legacy'`、`.volatile()`），接线 `getImpulsePacing` 并在设置页增加零新增 React Hook 的选择器。
- **P1-3 · 真实助手回复门控 (`lib/latent-runtime.js`)**：`mountLatentRuntime` 在 `agent/status (idle)` 检查 `agent.session.deriveMessages()` 中最后一个用户消息之后是否确实产生了新的助手回复（带文本或非文本内容块），防止失败/中止/空历史/抛错回合误推进 `lastAssistantMs`。
- **P1-4 · 主动发起归因与 `isProactiveReply` (`lib/latent/topology.js` / `lib/latent/index.js` / `lib/latent-runtime.js` / `lib/index.js` / `lib/proactive/index.js`)**：新增 `markTopologyProactiveSent`、`PROACTIVE_REPLY_WINDOW_MS`（24h）与 `runtime.markProactiveSent`；主动投递成功后同步推进 `lastAssistantMs` 并挂起一次性 `pendingProactiveMs`，下一次 24h 内真人回复自动按 `isProactiveReply = true` 计入 `initiationEma` 并消费标记。
- **P1-5 · 圆谐波精确 `τ = 30d` 衰减与墙钟成熟度 (`lib/latent/topology.js` / `lib/latent/index.js`)**：移除 `0.25` 封顶改用无偏有限时域连续时间 EWMA 权重 `(1 - exp(-dt/τ)) / (1 - exp(-(1+span)/τ))`；新增 `firstMs` 与 `CIRCADIAN_MIN_SPAN_DAYS = 3`，样本 `n >= 20` 且墙钟跨度 `>= 3` 天才解锁 `harmonicReady` / `evaluateCircadianDelta`。
- **P1-6 · 混合分词保留版本/型号/单字符标签 (`lib/latent/vector.js`)**：将 ASCII/数字词元提取升级为 `/[a-z0-9][a-z0-9_]*(?:[.-][a-z0-9_]+)*/g`（并附加子段弱特征），正确区分 `v2.3.0 / v2.4.0`、`GPT-4 / GPT-5`、`A方案 / B方案`、`1号 / 2号`、`维生素C / 维生素D`，避免余弦坍缩为 `1.0`。
- **P2-A / P2-B / P2-C 同步加固 (`lib/latent/topology.js`)**：`evaluateCircadianDelta` 改用 24 步单调二分确保截断后开放窗均值严格归零；`stepTopologyOnUserTurn` 在连续 3 次时间回退时自愈被未来异常时间戳污染的锚点（单次/两次仍防御 NTP 抖动）；对常态 1–4 字极短用户阻尼负向字数 `z`，抑制日常短回误触发退缩门。

### 验证
- 扩充 `test/v23-m1-topology-nhpp.test.js` 覆盖上述全部 6 项 P1 与 3 项 P2 回归场景。

## [2.3.0-beta.1] - 2026-12-21 · 无相 · Arupa V2.3 Beta 1（代号 脉冲星 / Pulsar · M1）

### 新增与优化（默认保守、`shadow` 优先，兼容 `v2.2.0` 状态无损升级）
- **无文本时空交互拓扑 (`lib/latent/topology.js`)**：以约 16 个标量浮点与有界 64 间隔环形窗将跨会话交互流建模为二元标记点过程（零原话落盘、零 `node:*`、零打分进 Prompt）：分离人类响应潜伏期与助手收尾时刻、45 min 自然对话簇切分（宏观重返间隔不被重逢次句洗白）、Goh–Barabási 阵发性指数 `B`、Huber 截断在线 EWMA Welford 个体呼吸突变（含 `tauWelfordReady`），以及 4 浮点本地墙钟二阶圆谐波（严格连续时间 `τ = 30d` 衰减、6 位小数精度，全周期开放窗零均值支持跨夜/日内/禁用/`24:00`）。
- **轮询无关 NHPP Cox + 双核 Hawkes 点过程 (`lib/latent/impulse.js`)**：保留 V2.2 `evaluateSpontaneousIgnition` 不变，新增 `DEFAULT_NHPP_CONFIG` 与 `evaluateNhppIgnition`（`dtPollHours` 下界降至 `1/3600` 即 1 秒，时钟回退 fail-safe 锁入硬不应期，退缩门 `zWithdraw > 1.2` 关闭簇后余温自激，遥测 `pFire / dtPollHours` 采用 6 位小数精度）。
- **分词底噪清洗与本地时区修复 (`lib/latent/vector.js` / `lib/latent/vsa.js`)**：按标点与高频虚词切段消除跨句/跨虚词伪 bigram，同时保留否定词与方向词（避免极性反义坍缩）并对纯虚词短句回退非零保底；`extractStructuredSlots` 改用本地墙钟小时（支持 `tzOffsetMinutes`，严校验 `typeof === 'number'` 与 `±8.64e15` 溢出）。
- **向后兼容接线 (`lib/latent/manifold.js` / `lib/latent/index.js` / `lib/latent-runtime.js` / `lib/proactive/index.js`)**：维持 `LATENT_SCHEMA_VERSION = 2`，缺少 `topology` 的老版 `latent-state.json` 自动无损迁移；`arrivalByAgent` 有界 32 条且 `idle` 必清，`markAssistantIdle` 严格门控于真人回合；`evaluateImpulse` 对 NHPP 默认 opt-in（不改变既有 `rng` 调用次数）；`impulseEngine: 'shadow'` 采集 `nhppIgnited / pFire / lambda / circDelta / withdrawGated / burstiness / zWithdraw`，`active` 需显式 `impulsePacing === 'nhpp'` 才切换。
- **离线回放校准摘要**：在独立脱敏长期对话样本上验证——连续追发过滤有效隔离非回复间隔，Huber-Welford 将简短型对话长度误报从 `47.5%` 降至 `5.0%`（另一组 `10.5% → 3.9%`），85.7 天真实时间线 8 倍轮询频率漂移仅 `0.054 次/天`（`0` 硬顶违规）。

### 验证与审计
- 新增 `test/v23-m1-topology-nhpp.test.js`（含磁盘持久化回环、v2.2 迁移、生命周期防污染、亚分钟轮询与否定词保护）；双轮独立零人设只读 L3 审计终结论 **`0 P0 / 0 P1`**（剩余非阻塞 P2 留待交叉审计与 M2 跟进）。

## [2.2.0] - 2026-12-20 · 无相 · Arupa V2.2 正式发布（新星 / Nova）

### 里程碑汇总（合并 Beta 1–2 全部已验证能力，晋升 Latest 正式版）
- **先天性格热力学先验 (`lib/latent/temperament.js`)**：从初始人设确定性编译热涨落温度 $T_0 \in [0.10, 0.35]$ 与静默退相干阻尼 $\gamma_0 \in [0.05, 0.35]$（支持 `auto` 与 `calm / balanced / lively / vivid` 四档预设，遮蔽否定前缀防禁忌词反转）。
- **退相干引力势能 × 随机共振 (`lib/latent/impulse.js`)**：以连续时间球面指数退相干 `decohereField` 破解静止死锁，融合记忆峰值共振、余温未尽张力、临在/共在姿态偏置与 $T_0$ 有界高斯热涨落，在 `impulseEngine: 'active'` 下替代孤立随机能量骰子并停用日常例行囤料（离线消融 Contextual Lift **`78.67x`** vs Legacy `0.97x`）。
- **「执念 / 嗔欲」四态自演化子函数 (`lib/latent/obsession.js`)**：`dormant → incubating → preparing → burst / dissolved` 全局单槽生命周期，具备硬 TTL（`ttlDays` 默认 10 天，`3..21` 夹紧）、7 天不应期、未回阻尼与 `cueEcho` 零额外 LLM 搭车感知（严禁分数或内部标签进 Prompt）。
- **剧透封印 UI 与主页/文档大扫除**：设置页新增「窥视当前执念（可能剧透）」默认封印按钮（零新增 React Hook）；发布 `docs/arupa-architecture.png` 架构全景图、升级 `docs/ARUPA-2.0-GUIDE.md` 至 V2.2 Nova，并将 8 份 1.x / Beta 1 旧文档移出公共主页。
- **默认保守与后续排期**：保持 `proactive.impulseEngine: 'legacy'`、`proactive.obsession.enabled: false`（仅 `obsession.enabled` 为 `.volatile()`，`ttlDays` / `refractoryDays` 变更触发常规重载），零破坏升级。日内多频节律（至多 3 次/天）等已纳入下一演进路线。

## [2.2.0-beta.2] - 2026-12-20 · 无相 · Arupa V2.2 Beta 2（代号 新星 / Nova）

### 品牌与界面对齐
- **发布代号升级为「新星 / Nova」**（呼应 V2.1「星环 / Nebula」——星云汇聚沉淀，新星因共振与执念点火爆发）。
- 同步更新设置页 Hero 版头（`lib/client.js` → `无相 · Arupa 2.2` / `新星 / Nova`）、插件列表摘要（`PersonaSummary`）、`locale/zh.json`、`locale/en.json`、`docs/DETAIL.zh.md`、`docs/DETAIL.md`、`package.json`、`README.md` / `README.en.md` 与对应契约断言（零新增 React Hook，功能与默认保守策略同 Beta 1）。

## [2.2.0-beta.1] - 2026-12-20 · 无相 · Arupa V2.2 Beta 1（潜态引力搭讪 · 执念势阱 · 剧透封印 UI）

### 新增（默认保守：`impulseEngine: 'legacy'`、`obsession.enabled: false`，老行为零回归）
- **M1 · 先天性格热力学先验 (`lib/latent/temperament.js`)**：从初始人设确定性编译热涨落温度 $T_0 \in [0.10, 0.35]$ 与静默期退相干阻尼 $\gamma_0 \in [0.05, 0.35]$（支持 `auto` 与 `calm / balanced / lively / vivid` 四档预设，遮蔽否定前缀防禁忌词反转）；`lib/persona-genesis.js` 同步导出 `deriveGenesisTemperament`。
- **M2 · 退相干引力势能 × 随机共振 (`lib/latent/impulse.js`)**：以连续时间球面指数退相干 `decohereField` 破解静止死锁，融合记忆峰值共振、余温未尽张力、临在/共在姿态偏置与 $T_0$ 有界高斯热涨落，在 `impulseEngine: 'active'` 下替代孤立随机能量骰子并停掉日常例行囤料（无共振线索安全降级 `quiet-presence`）。
- **M3 · 「执念 / 嗔欲」四态自演化子函数 (`lib/latent/obsession.js`)**：`dormant → incubating → preparing → burst / dissolved` 全局单槽生命周期，具备硬 TTL（默认 10 天 + `sanitize` 夹紧）、7 天不应期、超期爆发直接消亡、`unansweredCount >= 2` 强制衰减且阻断筹备、派发前落盘 `lastPrepAttemptAt` 冷却及 `turnVector` 1h 节流；独立原子文件 `latent-obsession.json` 持久化（爆发写盘失败自动回滚）。
- **零额外 LLM 回响感知 (`lib/memory/extract.js` / `idle-extract.js`)**：休眠态 Prompt 逐字节不变；活跃态搭车中性字段 `cueEcho`（`fulfilled | ignored | deflected`，带 `expectedCue` 防异步错位），严禁任何 `psi`、打分或内部术语进入 Prompt。
- **UI「窥视当前执念（可能剧透）」封印按钮 (`lib/client.js` / `lib/latent-runtime.js`)**：新增无分数脱敏只读 `getObsessionView()` 并写入 `views/presence.json`；默认封印态 DOM 不渲染任何线索且不混入「共在手记」导出，揭封仅展示定性阶段、脱敏客观线索与消散窗口（零新增 React Hook）。
- **配置与门禁**：`lib/config.js` 新增 volatile `proactive.impulseEngine`、`proactive.temperamentMode`、`proactive.obsession`（双开关联合门控）；`lib/proactive/index.js` 保护到点 `pending` 不被劫持并支持热切换 `active` 惰性补挂 `proactive_stash`。

### 验证与审计
- **M0 本地数学消融门禁（5/5 PASS）**：高余温/高共振 vs 平淡窗口 Contextual Lift **`78.67x`**（`z = 19.43`, `p < 1e-80`；Legacy `0.97x`, `p = 0.676`）；四档性格 30 天节律严格单调（`calm 30 < balanced 30 < lively 47 < vivid 62`，零违规）；执念三轨迹全部收敛。
- **测试与 L3 审计**：新增 `test/v22-impulse-obsession.test.js`，全量基线 `675/676`（0 新增失败，仅保留已知旧红），经多轮独立只读 L3 审计确认 **`0 P0 / 0 P1 · VERDICT: PASS`**。

## [2.1.0] - 2026-12-20 · 无相 · Arupa V2.1 正式发布（近零上下文人格显影引擎）

### 里程碑汇总（合并 Beta 1–4 全部已验证能力，晋升 Latest 正式版）
- **近零上下文架构（「一线三层」解耦）**：以极简客观 `IDENTITY/CORE.md`（`order: 5`，静态前缀实测 `2,649 → 109` 字，**`-95.9%`**）+ 「一句话起念」自动初始化（`lib/persona-genesis.js`，绝不覆盖无标记手写文件）替代三千字提示词扮演。
- **1024D 无模型超维潜态流形（0 GPU / 0 显存）**：Murmur3 `fmix32` 双极 VSA-MAP（`lib/latent/vsa.js`）、`u_t / m_t / c_t` 三时间尺度（`6h / 5d / 60d`）、`slerpClamp` + `lyapunovClamp (≤ π/3)`、4D 只读卡尔曼观测遥测（`lib/latent/kalman.js`）；一切意识描述与打分严禁进入 Prompt。
- **尾部瞬态注入与 KV Cache 保护**：`order: 90` 无声联想（平滑 Lucene-IDF，`tau1=0.18`、10 轮跨重启持久化冷却）与 `order: 92` 历史自言种子（「以行显相」，过滤冷启动自述失忆切片）走宿主 `systemPrompt.context()` 尾部槽位，隔离测试 blind ABX **`8/8 (100%)`**。
- **Anthropic 编辑感 UI、签名星环 Icon 与统一 Dev 开关**：新增 64×64 纯静态青金双环插件图标 `assets/icon.svg`、`docs/arupa-banner.svg` 与精简版 `docs/DETAIL*.md`；升级 `LatentNebulaRing` 深空星盘观测舱（零 `<text>` / 零 GPU / 零新增 React Hook）；合并 `latent.devMode` 与 `devMode.enabled` 为首屏唯一开关并支持 `/dev` `/chat` 毫秒级即时同步（`recall_memory` 始终放行）。
- **下一阶段路线图**：收录 [`docs/PLAN-V2.2-IMPULSE-AND-OBSESSION.md`](docs/PLAN-V2.2-IMPULSE-AND-OBSESSION.md)（先天性格热力学先验 + 退相干势能点火 + 执念四态机草案，待消融验证）。

## [2.0.0-beta.4] - 2026-12-20 · Anthropic 视觉重塑、签名星环 Icon、统一 Dev 开关与 v2.2 规划

### 新增与打磨
- **签名插件图标 (`assets/icon.svg`)**：新增 64×64 纯静态深空双倾角青金星环 SVG 图标（零脚本/零外链），并注册至 `package.json`（`icon`、`exports["./icon"]`、`files`）。
- **精简插件详情页与简介**：重写 `docs/DETAIL.zh.md` / `docs/DETAIL.md`（撤下旧版 `preview.svg` 与冗长 1.x 文案，替换为 `arupa-banner.svg` 与三层核心表），并同步收紧 `locale/zh.json` / `locale/en.json` 的 `meta.description`。
- **合并双 Dev 协调模式开关**：`lib/client.js` 将 `latent.devMode` 与 `devMode.enabled` 合并为首屏唯一开关「专注 / Dev 协调模式」（双写同步）并移除高级面板重复区块；`lib/index.js` 增加 `commandUnmutedLatent` 即时内存同步，确保 `/chat` 立即解除旧 `latent.devMode=true` 静音并条件清零。
- **Anthropic 编辑感 UI 与深空星盘观测舱**：优化设置页排版留白与细线分隔（零新增 Hook），升级 `LatentNebulaRing` 为深空曜石观测舱 SVG（36 方位刻度、倾角透视轨道、32 束反向慢旋青金星冕、6 颗共振星节点与四芒奇点核，`0 <text>` / `0 GPU`）。
- **v2.2 动力学设计草案与契约测试**：新增 [`docs/PLAN-V2.2-IMPULSE-AND-OBSESSION.md`](docs/PLAN-V2.2-IMPULSE-AND-OBSESSION.md)（先天性格热力学先验 + 退相干势能点火 + 执念四态机）；扩展 `test/docs-contract.test.js`、`test/v21-step2-genesis.test.js` 与 `test/v21-vsa-kernel.test.js`。

## [2.0.0-beta.3] - 2026-12-19 · 星环旗舰视觉版头与 2.0 Beta 文档收口

### 新增与打磨
- **全新雕塑感「无相 · 星环」视觉版头**：新增 `docs/arupa-banner.svg`（1200×360 深空双倾角星环 + 零外链），并在设置页顶部新增纯声明式 `ArupaHeroBanner` 组件（零新增 React Hook、零 GPU，实时呈现运行模式 / 人格核 / Dev 静音状态）。
- **2.0 Beta 文档统一收口**：重写 `README.md` / `README.en.md` 旗舰主页，直击「近零上下文人格显影（-95.9% 前缀）」核心范式跃迁；新增统一总手册 [`docs/ARUPA-2.0-GUIDE.md`](docs/ARUPA-2.0-GUIDE.md)，并为 Beta 1 历史文档添加顶部档案跳转提示。
- **工程微调收口**：`isFocusMuted()` 增加实时 `isDevMode()` 毫秒级同步（`/dev` 斜杠命令即刻静音 `order: 90/92`，`recall_memory` 始终放行）；`safeWriteManaged` 增强至最近已存在祖先目录 `realpathSync` 校验；补齐 `persistedCooldown` 原型键过滤与真实 JSON 回归用例。

## [2.0.0-beta.2] - 2026-12-19 · V2.1 VSA-MAP 内核、宿主契约与一句话起念

### 新增与修复
- **结构化 VSA-MAP 与三时间尺度流形**：引入 Murmur3 `fmix32` 稠密双极绑定（`lib/latent/vsa.js`）、`slerpClamp` 正交切向量反极点回退、`lyapunovClamp`（`≤ π/3`）、`u_t / m_t / c_t` 三时间尺度与 4D 只读卡尔曼观测遥测（`lib/latent/kalman.js`）。
- **真实宿主契约修复 & KV Cache 尾部保护**：`order: 90/92` 优先走 `systemPrompt.context()` 尾部 `runtime-context` 槽位；`agent/inbox/claimed` 预写人类 query 根治首步空渲染（兼容逐条 emit）；`agent/status === 'idle'` 仅在 `hadPendingHuman` 时从 `agent.session.deriveMessages()` 采集自言种子并过滤冷启动自述失忆切片；`primingCooldown` 支持跨重启 10 轮持久化；新增双开关 Focus / Dev 模式静音。
- **`IDENTITY/CORE.md` + 「一句话起念」 + 自适应记忆策展**：新增 `lib/persona-genesis.js`（可选 LLM JSON / 零 LLM 兜底、YAML 首行规范、手写文件保护）；`mountPersonaPrompt()` 在 `core` 模式下真实加载 `CORE.md`；`computeControlSurface()` 新增 `budgetScale / maxPool / windowDays`；设置页补齐 `promptMode / selfUtteranceSeeds / devMode` 控件（零新增 React Hook）；Issue #8 JitRL 拆离 `baseScore` 与 `latentResonanceBias`。

## [2.0.0-beta.1] - 2026-12-19 · 无相 Arupa 2.0（星环 / Nebula）

### 变更与止血收口（Beta 1 · 2026-12-19 · 经三方研究与源码审计复核）
- **下线无效与破缓存机制**：移除方案 A（`agent/request` 温度微调钩子，DSH 真机无 `temperature` 且 `reasoningEffort=high` 时 0% 生效）与方案 C（`order: 5` 每轮 `SOUL.md` 重排，100% 破坏 Prompt Prefix Cache）；`computeControlSurface.sampler` 精简为仅保留只读 `pacing` 元数据。
- **修复 3 项实锤 P0 与关键 P1**：
  - `LatentMemoryRetriever` 修复 `(cos+1)/2` 制造 `0.275` 虚底分 Bug（改为 `Math.max(0, cos)`），并增加有界内存向量缓存（1024 条）；
  - `onStateUpdated → writePresenceView` 改为 5 秒防抖调度，`refreshVault` 增加基于 `lstat` 元数据的 Vault 指纹缓存（未变更不重读重编）；
  - `latent.associativePriming` 默认值改为 `false`，挂载位置从 `order: 8` 迁至 `order: 90` 动态后缀区以保护前缀缓存（待 V2.1 重写 Gate1 与冷却后灰度开放）；
  - `cycleSamples` 拆出至 `latent-cycle-samples.json`（兼容旧版内嵌迁移），损坏/维度不匹配重建前先保留 `latent-state.json.v1.bak` 备份；
  - `lastHashByAgent` 改为仅防 3 秒内抖动重复，允许跨轮次合法重复短输入（如连续两轮“继续”/“嗯”）。
- **新增仅测试用开关 `persona.promptMode`**（`'full' | 'core' | 'none'`，默认 `'full'`，`.volatile()`）：用于独立测试 profile 开展「极简关系事实核 vs 全量人设」对照实验。
- **术语三层防火墙与 V2.1 路线图**：明确区分工程层、诗学层（*inspired by* 康德、唯识八识、Polanyi 缄默知识与利科 *Idem/Ipse*）与科学可证伪层；确立“事实记忆（含称呼/关系/边界与历史自言种子）可用文字；意识状态描述与打分严禁成文”的硬边界。

### 新增与升级（无相 · Arupa 2.0 无模型潜态住相 · Milestone 1–4 + 实机打磨）
- **纯 JS 零显存潜态内核**（`lib/latent/`）：**0 GPU / 0 VRAM / 0 本地 weights / 0 `node:*` / 0 外部依赖**，含 `D=1024` 确定性双 FNV-1a 有符号特征哈希单位球面向量（`vector.js`）、双空间流形 $(\mathbf{u}_t, \mathbf{p}_t, \boldsymbol{\sigma}_t)$ 与 5 天几何沉淀（`manifold.js`）、非语言因果控制面与 `LatentMemoryRetriever`（`actuators.js`）、严格单向零打分显影透镜（`lens.js`）。
- **无声联想实验通道**（`lib/latent/actuators.js` + `lib/latent-runtime.js`）：`selectAssociativePriming` 迁至 `order: 90` 动态后缀区且默认关闭（`latent.associativePriming = false`），待 V2.1 升级 Gate1（BM25/IDF + 实体交集）与跨轮冷却后灰度开启。
- **显影层隐私标识符与路径强制脱敏**（Issue #7）：新增 `redactSensitiveIdentifiers`（自动遮蔽 `cli_*`/`ou_*`/`oc_*`/`om_*`/`on_*`/`app_*` 与本机盘符/宿主路径），护航 `illuminatedSeeds`、`views/presence.json`、`export-presence-journal.mjs` 与无声联想碎片。
- **极简三层 UI 与设置闭环**（`lib/client.js`，Issue #6）：重构设置页将「无相 · Arupa 2.0 星云环与核心控制」置顶、中间保留「人格选择与事实记忆温度带」、并将 `factMemory.retriever` 下拉、末那识演化时间轴、子模型路由、JitRL 与 Dev 模式收进默认折叠的「高级配置与运维」，同时严格保持旧 Hook 索引 `0..14` 不漂移。
- **SQLite → LLM Wiki 白盒种子流形上游接通**（`lib/latent/seeds.js` + `lib/presence.js`）：`readVaultSeedDocs`（`O_RDONLY | O_NOFOLLOW` + UTF-8 字节安全截断）采集 `VAULT` 白盒断言与生活梗，编译为 `D=1024` 域质心与先验场，通过几何投影替代硬编码词表驱动姿态偏移与定性 `illuminatedSeeds`。
- **宿主实时演进环与离线诊断工具链**（`lib/latent-runtime.js` + `RUNTIME/scripts/inspect-latent.mjs`）：严格过滤 `source.kind=user` 真人发言，原子写 `latent-state.json` / `views/latent-shadow.json`，自动触发 5 天 0-LLM 沉淀至 `manas-latent/YYYY-MM-DD.json`；同步修正 [`docs/V2-ROLLOUT-TEST-GUIDE.md`](docs/V2-ROLLOUT-TEST-GUIDE.md) Step 0/Step 5.1 双目录冷备（`RUNTIME/state` + `RUNTIME/memory/memory.db*`，Issue #5）。

## [1.2.9] - 2026-12-09

### 变更（dev 协调模式：三角色硬派发 → 按风险分级）
- 修掉「小改动也强制开发/测试/审计三路冷启动」的额度爆炸缺陷：常规改动只派 **1 个开发子代理**实现 + 补单测，主 agent 用 `pwsh` 复跑并至少过一遍 diff；高危改动（核心架构 / 协议安全边界 / 存储迁移 / 跨模块重构）才增派 **1 个独立只读 Diff 审计**；复杂单测或黑盒复现可按需单派测试子代理。
- 默认规则：拿不准级别一律按高危；验收与既定基线比对（已知红单列，不算回归）；协议/安全边界与存储迁移改动至少真实场景实跑一次，输出交审计；派审计附需求与验收标准、不附开发自述。
- 同步设置页说明、`/dev` 命令文案与 README 中英双版，旧「三角色各派一个」契约清零。

## [1.2.8] - 2026-12-07

### 修复（住相层 · PR1 v2.2，五步均过独立验证）
- **称谓双端解耦**：住相 prompt 与校验器改为从配置读取 `assistantName`/`userName`，修掉 11-22 起住相 **100%** 把用户叫成「用户」的硬回归（根因：`3a09e55` 去人格化时把 prompt 写死）。新增 `snapshot.forbiddenNameVariants` 承接人格私有变体（默认空）。
- **第 5 项输入去 credit**：「相关主题」不再接 JitRL 召回信用（原 0.82 权重令 **89.4%** 的轮次拿到同三条主题，与 `VAULT/07-INDEX.md` L43「住相不接 JitRL」相反），改为纯字面相关排序；新增 `test/snapshot-purity.test.js` 把「住相接打分」焊成 CI 不变量（静态 + 行为双层，含直接读文件的绕过路径）。
- **continuity 死代码**：原实现覆写后与自身比较（恒 1.0）⇒ 改为与上轮住相比、剔除兜底/B-reuse 轮，且**只记录不告警**（`continuity_sim` 进 metrics，条件字段）。
- **B-reuse 叠后缀**：不再向住相正文追加 `(轮 N)`；无上轮时返回 `null` 而不是中性占位句。
- **末那识种子接线**：新会话首轮从 `SNAPSHOT_LATEST.md` 的「住相」块（`dwelling`，**不含**演化锚点）注入 init 种子，兑现「以末那识为种子生成初始住相」；`seeded` 状态机保证首轮失败不污染演化种子；`anchorIntervalTurns` 默认 **0**（方向漂移已实测证伪，不预设假想病）。
- **配置指纹重置**：设计后验证为不可达死代码（`state` 与指纹同在 mount 内，改名必走 remount），已删除；保留 `prompt_schema_version` / `persona_fingerprint` 供样本切分。

### 新增（观测，只写不读）
- 空响应诊断：`generated` 日志与 metrics 增加 `usage` / `blockTypes` / `finishReason` / `used_model`，用于定位 17.9% 兜底率中 70% 的 `empty_response` 根因（**不改预算**，先观测）。
- metrics 新增 `relevant_themes_null/count/combo_hash`、`continuity_sim`（条件字段）、`manas_anchored/anchor_reason/seeded`。

### 测试
- **628**（+44，删 1）；已知 5 红不变（4× `RUNTIME/scripts` 写死迁移前路径 + `proactive-3layer-sim` 囤料空转，均非本次引入）。

### 已知问题（未修，单独排期）
- 4 条 `RUNTIME/scripts/*.mjs` 写死迁移前路径 `D:/dsh/packages/...`（4 行修复）。
- `proactive-3layer-sim` 30 天模拟 `stashSends=0`：囤料从未被消费，疑似 frequent 档「低能量囤料」空转（TTL 7 天后作废）。

## [1.2.7] - 2026-12-01

### 新增（搭讪机制重构：锚点发起 + 节奏拨盘）
- **去掉"没料即哑"的硬门**：主题空不再 `no-theme`，改由**锚点保底**——时间锚（早 7-9 / 晚 19-23 / 固定时点）、空白锚（沉默 ≥12h）、情绪锚（energy≥0.5）；素材锚（fresh 种子）优先。
- **节奏拨盘**（对标 Nomi）：`very-frequent ~1h / frequent ~3h / normal ~1d / infrequent ~4d`；本用户默认 **frequent**。**不回则间隔翻倍**（退避），有界静默（`longSilenceDays`，默认 7 天封顶，每 7 天留一句"还在"，不彻底停）。
- **防话痨三重**：`capPerHour`(2) + `capPerDay`(3) + `quietHours`(23-08)；素材过载时滴灌（隔天）。
- **低能量/素材空都囤料**：`proactive_stash` 工具 → 关系向种子入库（`source=search:*`），发言轮不囤料（避免同轮冲突）。
- **无素材禁编造**：空素材轮禁止指涉具体事实，validate 拦截，泛问候不误杀。
- **classic 回退零差异**：`proactive.pipeline: classic` 与旧行为逐字段一致（黄金 18 组 + 随机状态验证）。
- 配置：`proactive.pipeline/cadence{ tier,backoffFactor,capPerHour,capPerDay,longSilenceDays }/needs/gather/relationship`，全可调可关。
- 测试：**584**（串行稳定；并行下既有 `instance-lock` 竞态偶发，非本次引入）。

### 修复（审计发现，已修）
- P2-2 锚点发言与囤料指令同轮冲突（同轮最多 1 条 followup，no-material 文案分开）。
- P2-4 无素材输出编造具体事实的拦截（`validate` + 提示词硬约束）。
- P3-1 `capPerHour` 死闸（3→2 可达）。
- P3-4 `proactive_stash` 工具注册失败不降级（延迟注入 + 不可用则不囤料）。

## [1.2.6] - 2026-11-29

### 新增（2026-11-29 · C2 续做：ingest / reflect 也迁宿主内，彻底不落会话）
- **ingest / reflect 改宿主内管线**（照 lint/wiki 的「判断归 LLM、落盘归代码」模式）：`lib/ingest/{sessions,schema,pipeline,index}.js`、`lib/reflect/{schema,pipeline,index}.js`。宿主内读会话/材料 → 裸 `ctx.llm` → 代码写 `RAW/conversations/<date>.md`、`last-ingest.json`、proactive（经单写者 store）、cycle JSON、`SNAPSHOT_LATEST.md`、`last-reflect.json`。
  - **不再 spawn headless 子进程，因此不再产生会话记录**——修掉「每天 04:00 ingest / 00:00 reflect 在会话列表多出一个窗口」的问题（headless 子进程虽不弹浏览器，仍会持久化一条 DSH 会话；实测 in-host 一次会话数 178→178，headless 对照 +2）。
  - 开关 `phases.ingestInHost` / `phases.reflectInHost`（volatile，缺省跟随 `phases.inHost`）；关/无 sessionQuery ⇒ headless 回退零变化。
- **in-host 看门狗超时**：`startInHostPhase` 到点（`inHostTimeoutMs`/`timeoutMs`，默认 30min）失败退避并释放串行槽，避免卡住的 runner 让四个 phase 全停摆；ingest 会话读取有每会话/整批预算超时。
- **ingest 空语料不写假日报**：有 `sessionQuery` 但 0 会话 ⇒ `empty-corpus` 跳过（不写 RAW、不记 state、下一拍可补）；有会话无真人仍按协议写「无新会话」。
- **phase 会话排除加固**：除 cwd∈dataRoot 外，再加 title/titleInput 首条 `[schedule@…触发` 与首条真人消息兜底，防 `phases.cwd` 配在 dataRoot 外时把协议正文当真人对话写进 RAW。
- **reflect 六问完整性**：某问非空但过短（<8 字）也判整期失败，绝不写出 5 问的半截 `SNAPSHOT_LATEST` 覆盖上期。
- **userName JSON 转义**：ingest/wiki 的 prompt JSON 示例对 userName 做 JSON 字符串转义，名字含 `"`/`\` 时示例仍合法。

### 修复（2026-11-29 · 独立审计发现）
- ingest prompt JSON 示例语法错误（缺逗号、`true|false|null` 非合法 JSON）已修——否则首日 ingest 会因坏 JSON 反复失败、当天 RAW 落空。
- `last-ingest.writesTo` 按实际写者标注（domain 单写者 store / 文件镜像双轨）；`assistantMessages` 计数移到「无真人被丢弃」判定后；`evolution_anchor` 写前折叠单行（F5 消费端不再只取首行）。
- 测试：`test/ingest-inhost.test.js` 24、`test/reflect-inhost.test.js` 13；全量 **493/493**。

## [1.2.5] - 2026-11-29

### 新增（2026-11-29 · C2 宿主内管线：lint + wiki 改「判断归 LLM、落盘归代码」）
- **C2 落地**（设计 `docs/DESIGN-C2-inhost-pipeline.md`）：lint 与 wiki 从「headless 子进程带 shell/文件工具照 prompt 跑」改为**宿主内代码编排 + 裸 `ctx.llm` 结构化判断**——确定性管道（读候选、老化/decay、白名单改写、写 VAULT/07-INDEX/08-LOGS、归一、冲突三分类应用、degraded 限流、5 条/周上限）全由代码落盘；LLM 只产结构化 JSON（受 schema + 出处链 + 防编造校验）。参照 Mem0/Graphiti/Letta/LangMem 的共识模式。
  - 新增 `lib/lint/{frontmatter,aging,schema,pipeline,index}.js`、`lib/wiki/{frontmatter,schema,pipeline,index}.js`。
  - **不弹 session**（裸 `ctx.llm.stream`，非 agent 回合）、**绕开 DSH 沙箱 grant 传播缺陷**（宿主内 `node:fs` 直写）、**token 更省**（无工具循环）。
  - **开关** `phases.inHost`（默认 `false`，volatile 现读）+ 逐 phase 覆盖 `phases.lintInHost`/`phases.wikiInHost`；缺省跟随全局。开⇒到期宿主内跑不 spawn；关/无 runner⇒headless 原路**零变化**。跳过（no-llm/no-candidates/vault-missing/missing-paths/disabled/instance-lock-not-owner/already-running）记 `skipped:true`、不刷 `lastRunAt`、不续拍，补偿可重试。
  - **独立审计问题全修**：lint M1–M4（archived 状态机回退、索引布局失配、别名/锚点误删、跳过记成功）与 wiki W1–W12（形状不对 JSON 静默吞周、基因重复登记、UPDATE 截断历史、重复键、无 fm 存量页、targetAssertion 截断口径、YAML 转义往返、日志刷屏、pid 误判、候选未排序、逐 phase 灰度、frontmatter 漂移）+ L1/L3/L6；均带变异验证的回归测试。
  - 两套 frontmatter 解析/写回下沉共享（lint 导出、wiki 引用），TTL 常量单一来源。
  - 测试：`test/lint-inhost.test.js`、`test/wiki-inhost.test.js` 等；全量 **455/455**。

### 新增（2026-11-29 · C2 续做：ingest + reflect 迁入宿主内，不再落会话记录）
- **背景**：ingest/reflect 仍 spawn `dsh --profile headless`，而 headless 会为每次触发**持久化一条会话记录**（title=协议首行）⇒ 桌面会话列表每天 04:00 / 00:00 各多一个"没人说过话的会话窗口"。迁到宿主内后裸 `ctx.llm` 跑，无 agent 回合 ⇒ 不产生会话记录。
- 新增 `lib/ingest/{sessions,schema,pipeline,index}.js`：宿主内**只读**读会话（`ctx.sessionQuery.listSessions/readSession` + `ctx.sessionProjectionCache` 判「昨天有没有真人 prompt」；排除子代理/phase/无真人会话）→ 裸 LLM 结构化摘要（主题/关键时刻/偏好/纠正/我做的事/风险/`moodLow`）→ **代码**渲染 `RAW/conversations/<date>.md`（空日逐字节写「-（无新会话）」）、`last-ingest.json`、proactive 状态（**经单写者 store**：domain 优先/文件镜像；`lastUserMessageAt` 只前进不回退、计数归零、`paused/energy/recentProactive` 不动）→ 日期级 state + 内容哈希幂等。
- 新增 `lib/reflect/{schema,pipeline,index}.js`：读 5 项周期材料（近 5 天 RAW / 07-INDEX / SOUL / ALAYA / 上期 cycle+SNAPSHOT）→ 裸 LLM 六问 + 住相 + 演化锚点 → **代码**写 cycle JSON + 覆盖 `SNAPSHOT_LATEST.md`（逐字对齐 `core/snapshot-digest` 解析器）+ `last-reflect.json`；5 天节流沿用宿主侧 `duePhases`（`minIntervalDays:5`），管线内再一道防御。
- 路由：`lib/phases/service.js` 的 in-host 路由表化（lint/wiki/ingest/reflect 各自开关/runner）；**in-host ingest 成功同样触发每日 RAW 事实安全网** `onIngestDone`（与 headless `code===0` 同口径，跳过不触发）。config 新增逐 phase 覆盖 `phases.ingestInHost`/`reflectInHost`（volatile，缺省跟随 `phases.inHost`）；`lib/proactive/index.js` 暴露单写者 store 句柄。
- 跳过口径与 lint/wiki 一致（M4）：`already-today` 记成功；`no-session-source`/`session-read-failed`/`no-llm`/`missing-paths`/`missing-materials`/`throttle-5d`/`disabled`/`instance-lock-not-owner`/`already-running` 记 `skipped:true` 且不刷 `lastRunAt`；坏 LLM 输出抛出（服务层退避），不写半截 RAW/cycle。
- 测试：`test/ingest-inhost.test.js`（16）+ `test/reflect-inhost.test.js`（11）；全量 **482/482**。真实隔离宿主跑一次 ingest：headless 对照 +2 条会话记录，in-host **+0**（审计 `inHost:true`、7 会话/9 真人消息、7.1s、无 `phase-spawn`），见 `docs/DESIGN-C2-inhost-pipeline.md` §12。

### 新增 / 修复（2026-11-28 P2.6 · 升级便利性：热重载无泄漏 / 能力探测 / 配置迁移留痕）
- **热重载无泄漏（计划 §3.7 硬指标）**：新增 `test/remount-cycle.test.js`，用真实 cordis 语义的 host doubles 跑**真实 `apply()`**，**连续 mount→dispose 3 次**断言：每次 dispose 后定时器清 / 连接关 / 监听摘 / 模块单例复位，第 3 次重挂状态正确（不残留旧实例）。含「安全网 catch-up 定时器 dispose 后不再烧 LLM」的**活体对照**证明，与「新 apply 先于旧 dispose」的乱序守卫用例。
- **跨挂载模块单例随 dispose 复位**（照 devMode 的 `mountSequence` 守卫模式，旧 dispose 不清新实例状态）：
  - `proactive/index.js` 新增 `resetProactiveRuntime()`：清 `inFlight` / `seenHumanMessageIds` / `deliveryChain`，作废 feishu `tokenCache`，清素材/主题 mtime 缓存；`proactiveRuntimeStats()` 供诊断/测试。
  - `proactive/feishu.js` `tokenCacheSize()`、`proactive/material.js` `clearMaterialCache()`/`materialCacheSize()`、`proactive/themes.js` `clearThemesCache()`/`themesCacheSize()`、`snapshot/inputs.js` `clearInputsCache()`/`inputsCacheSize()`（经 `snapshot/index.js` facade 暴露给 wiring）。
  - `lib/index.js` 挂载清理在守卫下调用上述复位；factMemory 主 store holder 改**身份守卫**复位（`getFactMemoryStore() === store` 才置 null），旧 dispose 不再误清新实例的 holder，自己的连接照常关。
- **phase 服务卸载彻底释放**：`lib/phases/service.js` 登记启动首拍/跑完续拍的一次性定时器，dispose 时清掉并加 `disposed` 标志双保险——修「`release()` 不把 `acquired` 置 false ⇒ 卸载后 stray 定时器仍可能起新 phase」的泄漏。不腰斩在途 phase 的既有语义不变。
- **能力探测注入**：`lib/index.js` 新增 `probeInject(deps, subsystem, cb)`——注入前探测必需服务，缺席记 `capability-degraded` 审计日志（subsystem + missing），再照常 `ctx.inject`（cordis required 语义 ⇒ 缺服务自然不跑回调，优雅降级不抛）。把「缺服务静默不挂载」变得可追溯（configForms 教训的推广）。新增 `test/capability-probe.test.js`（5 例）：极简宿主/缺 commands/缺 storageDomain/缺 agents·llm 均不抛且降级留痕，服务齐全不误报。
- **配置迁移留痕**：`lib/config.js` 新增 `CONFIG_SCHEMA_VERSION` 与纯函数 `migrateConfig(raw)`（只增迁移、产 notes、未知字段保留、用户显式值不静默改写）；`apply()` 见未版本化配置记 `config-migration` 日志，`mount` 日志带 `schemaVersion`。新增 `test/config-migration.test.js`（7 例）。
- **测试双打增强（向后兼容）**：`test/support/host-doubles.js` 的 `on` 改多监听（`handlers[event]` 仍指向最后注册者，旧测试不变），新增 `emit`/`listenerCount`/`dispose`（LIFO effect + 摘除本 ctx 全部监听，模拟 cordis fiber dispose），让「卸载=监听全摘」可断言。
- **冒烟脚本补热重载/卸载断言**：`RUNTIME/scripts/verify-blank-install.ps1` 在隔离 profile 里增加 ⑥：toggle patch `disabled` 触发真实 dispose/apply，断言卸载释放实例锁、重挂 mount 增加+锁回来。不装到用户 profile。
- **测试**：全量 `node --test` 通过（基线 348 + 本轮新增 17 = 365）。

### 修复（2026-11-28 P0 收尾 · F1 任务截断 / F2 路径错指 / 正文落盘 / E1·E2 边界加固）
- **F1 严重 · 四相任务正文只投递了协议的 30%～66%**：`extractPrompt` 原来取「第一个 ``` 围栏对」。四份 prompt 的外层围栏从未闭合、正文里又嵌了输出格式围栏 ⇒ 在第一个内层围栏处就截断：实测仅投递 30%（wiki）/ 27%（lint）/ 66%（ingest）/ 55%（reflect）。被丢掉的是 wiki 的 `08-LOGS` / frontmatter / memory-export、lint 的公式 / 白名单 / 老化、ingest 的「写格式」、reflect 的「输出 B」。改为显式哨兵 `<!--TASK:BEGIN-->` / `<!--TASK:END-->` 划区（哨兵在围栏**外面**），按哨兵取全文后只剥最外层围栏；老 prompt（无哨兵）回退「第一个围栏→EOF」。回归测试用「截断时物理上不可能出现」的尾段断言，不靠长度弱断言。
- **F2 中 · `{PKG}` 机制路径被改写成 `{DATA}`（四相全中）**：`lib/placeholders.js` 旧顺序先展开 `{PKG}`、再把文本里的包根替换成 dataRoot ⇒ 刚展开的 `{PKG}\docs\...` / `RUNTIME\scripts\...` / `RUNTIME\manas-system\PROTOCOL.md` 全指向人格目录下**不存在**的位置。改为先做「写死包根 → dataRoot」的兼容重写、再展开占位符；`{PKG}` 如实展开成包根（协议文件本就在包里，不在人格目录）。
- **新增 · 任务正文落盘（可审计）**：`lib/phases/service.js` 在 spawn 前把**即将投递的原文**写到 `<statePath>/phase-logs/<phase>-<YYYY-MM-DD>.task.txt`；落盘失败只记日志、绝不阻断 phase。这样 F1（截断）/ F2（错指）这类故障事后可逐字复盘，而不是只看退出码和子进程输出。
- **E1 中 · 哨兵必须独立成行**：`extractPrompt` 原用裸 `indexOf(TASK_BEGIN)` 取全文第一次出现 ⇒ 模板前言/正文里提一句 `<!--TASK:BEGIN-->` 就会被当成区段起点（实测返回垃圾）。改为按**行**扫描（`<!--TASK:BEGIN-->` / `<!--TASK:END-->` 必须独立成行，行首尾空白允许）；出现**多于一对**独立成行哨兵、孤立 END、END 在 BEGIN 之前 ⇒ **fail-closed**（抛错；注册路径 catch 后记 `read-prompt` 并跳过该 phase，执行路径报错退出），绝不静默取第一对。仅「恰好一个 BEGIN、没有 END」的半截文件沿用老格式回退（不让坏文件变成空任务）。
- **E2 中 · 缺外层收尾围栏时误删正文内层围栏**：`stripTaskFence` 旧实现只要末尾有一行 ``` 就剥，不校验是否真剥到开围栏 ⇒ 缺最外层收尾围栏时把正文里合法的**内层收尾围栏**删掉、破坏代码块。改为仅在「开围栏确实被剥掉」**且**「剩余围栏计数为奇数、末尾那条与开围栏真配对」时才剥收尾；否则正文原样保留。
- **测试**：`test/phase-task-delivery.test.js` 13 → **19 例**（E1 独立成行 / 前言误取 / 多对 fail-closed，E2 缺收尾 / 缺开围栏 / 正常成对）；全量 `node --test` **221/221 通过**（E1/E2 加固前基线 215）。

### 修复（2026-11-28 高危 · `ctx.effect` 语义写反导致事实抽取主路径不工作）
- **挂载瞬间关闭主 store / 清视图定时器**（独立审计 + 实测确认）：`lib/index.js` 的 factMemory 清理误写成 **body 形式** `ctx.effect(() => { clearInterval(viewTimer); setFactMemoryStore(null); store.close() })`。Cordis 4.1 的 `effect(fn)` 语义是「**立即执行 fn**，把 fn 的**返回值**当 disposer」⇒ 挂载瞬间就清视图定时器、关闭主 store、把 holder 置 null：`getFactMemoryStore()` 恒为 null ⇒ `lib/memory/idle-extract.js` 的事件驱动**主写入路径**每轮记 `fact-extract-skip reason:no-store`（实际不工作）、`.doubao-facts.json` 卡 `count:0`、每 10 分钟的视图刷新从不发生（召回工具走现开只读连接、安全网自开连接，所以平时不暴露）。改为 `ctx.effect(() => () => { …清理… }, 'doubao-fact-memory')`（setup 立即执行、返回清理函数）。同时逐个复核 `ctx.effect(` 用法：其余 3 处（安全网 / phase 服务 / schedule 清理钩子）已是"返回 disposer"形式，无需改。
- **测试双打语义修正（假绿根因）**：`test/support/host-doubles.js` 的 `effect(fn)` 原实现成**相反**的 "disposer 语义"（把 fn push 进数组、等 dispose 再执行 fn），与真实 Cordis 相反 ⇒ 既让"body 形式做清理"的错误写法永远看不到，也让正确写法（立即 setup + 返回清理）永远不执行清理。改为真实语义：`const d = fn(); if (typeof d === 'function') effects.push(d)`。据此修正 `RUNTIME/scripts/test-persona-config.mjs`：假 ctx 收集 disposer 并在块结束前 LIFO 执行，否则修好后 SQLite 句柄不关、Windows 上 `rmSync` 报 EPERM。
- **新增回归测试** `test/memory-store-lifecycle.test.js`（4 例，用真实 effect 语义双打）：mount 后 `getFactMemoryStore()` **非 null** 且 `count()` 可读、可 `insert`、holder 稳定；mount 时写出设置页视图 `.doubao-facts.json`；**dispose 后**才置 null 且 store 已关闭（句柄不可再用）；**端到端**——mount 后模拟 pre-step + idle，事件驱动抽取真的把事实写入主 store（旧 bug 下此处恒 `no-store` 跳过）。
- **P4 冲突 · `max-tokens` 空正文不再提前 break**（中等）：`lib/memory/llm-call.js` 区分「**正文空 + max-tokens**」（推理把输出预算吃光的同形状 ⇒ 与空响应同处理：记 `fact-llm-empty-response` 摘要、**继续降级**）与「**正文已出但被截断**」（JSON 不完整，换模型重试更划算 ⇒ 按偶发失败 break）。旧逻辑 `isModelUnavailable('max-tokens') === false ⇒ break` 会让主模型因预算烧光空正文时整次抽取直接失败、不换 fallback。`callOnce` 新增返回 `bodyEmpty` 供判定；`test/memory-extract-llm.test.js` 覆盖"空正文继续降级 / 有正文截断 break / 全链 max-tokens 空正文抛 empty-response"三种分支。
- **低 · 配置默认值与文档**：`factMemory.model.maxTokens` 默认 `800` 被"抽取预算下限 4000"架空（设置页显示 800、实际生效 4000）⇒ 默认改 `4000` 并注释说明该字段只能**上调**；README.md / README.en.md 配置表补 `factMemory.reasoningEffort`（含"**仅 `deepseek-*` 路由生效**"边界）/`factMemory.timeoutMs`/`factMemory.maxTokens` 三行。
- **测试**：`node --test` **215/215 通过**（旧记录 202/202 已过时；含本轮新增的 store 生命周期 4 例与 max-tokens 分支用例）。

### 新增（2026-11-28）
- **每日 RAW 事实安全网接线**（`lib/memory/safety-net.js` + `lib/phases/service.js` + `lib/index.js`）：事实写入在事件驱动 idle 抽取之外，再补一条**宿主侧确定性兜底**——`ingest` phase 成功退出（`code===0`）后，由 `done()` 的 `onIngestDone` 钩子（`fireIngestDone`，`Promise.resolve()` 非阻塞、失败只记日志）触发：读 `RAW/conversations/<date>.md` → `extractFactsFromText` → `openMemoryStore` + `upsertMemories`（幂等）→ 记 `state/fact-safety-net.json`。插件 mount 时也 catch-up 一次（补 DSH 关机期间漏掉的 RAW），新日期优先、单次最多 10 个文件、单文件失败不中断且下次重试；状态除 `processedDates`/`lastProcessedDate` 外还记内容哈希（ingest "当日覆盖"重写 RAW 时会重抽，不丢新事实）。LLM 走共享 `lib/memory/llm-call.js`（`ctx.llm` + `modelChainOf` 降级链，与 idle-extract 同口径，`callOnce` 从 idle-extract 纯搬移）。新配置 `factMemory.dailySafetyNet`（默认 `true`，volatile）；关掉则安全网完全不跑（不建库、不调 LLM），只剩事件驱动抽取 + 手工 upsert。新增 `test/memory-safety-net.test.js`（10 例）覆盖首次处理/重复跳过/新增日期续处理/覆盖重写重抽/单文件失败重试/开关关闭/mount catch-up/upsert 幂等/触发点语义。

### 修复（独立审计 P1–P5，2026-11-28）
- **P1 严重 · 事件驱动抽取在真实运行时基本不触发**：`idle-extract.js` 原把 `agent/pre-step` 的 `payload.messages` 当"累计历史含助手回复"。对照安装版源码（`dsh-agent-loop/src/agent.ts` preStep→`inbox.claim`、`inbox.ts` claim、`dsh-agent/src/runtime-types.ts`）确认：payload.messages 只是**本 step 新 claim 的 inbox 消息**（无历史、无助手），step 每轮重置 1，step≥2 无 steering 时 claim=空批。旧实现因此被空批刷空 transcript、按批计数漏武装。现改为：**跨 step 累积真人消息**（空批不清空）、**武装判据=本批含真人消息**（`source.kind==='user'`）、idle 时经真实 API **`agent.session.deriveMessages()`**（`dsh-session/src/index.ts`）读最近历史补上助手回复（读不到回退累积消息）。测试改用真实 payload 形状（删假绿 mock），证明多 step 轮仍抽取、连续纯聊天轮每轮抽取、助手回复进抽取输入。
- **P3 中 · `store.js` 事务原子性**：COMMIT 失败路径双重 `txDepth--` ⇒ depth=-1 永不再 BEGIN。现 depth 只在 finally 减一次；COMMIT 失败正确 ROLLBACK 归位（下次 insert 仍有事务、无孤儿 gist）；ROLLBACK 也失败 ⇒ 标记句柄失效，后续写抛错而非脏写。
- **P4 低 · `extract.js`**：非字符串字段不再 `String()` 强转入库（拒收）；`maxChars` 改为硬上限（单条超大消息截断到预算内）。
- **P5 低 · `recall.js`**：`hits` 改为**实际装填的事实**（`packGists` 返回 `packed`），不再 `candidates.slice(0, usedFactCount)`——聚合按 subject 重排会强化错 id。

### 文档
- **P2 中 · 每日安全网**：事件驱动 idle 抽取仍是事实的**主写入路径（自动、及时）**，`ingest` 只产 RAW 日报；每日 RAW 安全网现已接线（见上「新增」），`config.js` 注释、README.md / README.en.md、`extract.js`/`upsert.js`/`idle-extract.js` 注释、`RUNTIME/prompts/ingest.md` 与 `docs/PLAN-memory-timeliness.md` 已同步为「安全网已接线」口径。

## [1.2.4] - 2026-11-25

### 修复
- **`package.json` 带 BOM 导致插件不可用**：v1.2.3 用 PowerShell 写入时附带 UTF-8 BOM，DSH 读取报 `Unexpected token '﻿', "{ "name"... is not valid JSON`，插件显示「包不可用」。已移除 BOM（`package.json` 及两个 README 一并清理），并改用无 BOM 写入。

## [1.2.3] - 2026-11-25

### 文档 / 发布标准化
- **安装标准化**：README 主推**一条命令** `dsh plugin --profile desktop add <repo-url>`——DSH 自动拉取仓库、安装、应用 bundle patch，**不用手动 clone、不用改 yaml**；配置引导到设置页（选人格 / 填称呼 / 按需开子系统）。中英同步。
- **npm 元数据**：`package.json` 的 `repository.url` 改为 `git+https`，补 `homepage` / `bugs`；为 npm 发布做准备。
- 本地目录安装与 `cordis.patch.yml` 手写保留为开发/高级备选。

## [1.2.2] - 2026-11-24

**dev 协调模式 + 人格/指令边界清理。** 让"主 agent 协调、干净子代理开发/测试/审计"成为工具层强制的可靠工作流，并把人格与 DSH 指令的边界划清。

### 新增
- **dev 协调模式（`devMode`）**：主 agent 只对接协调，代码开发 / 测试验证 / 独立审计**各派一个干净上下文子代理，互不污染**。
  - **工具层强制**：主 agent 的代码 `edit`/`write` 被 guard 挡（模型无关，不靠提示词自觉）；写文档(`.md`)与 `pwsh` 保留；子代理不受影响。
  - **协调者 SOP 段**：devMode 时注入，显式规定三角色独立派发——测试不信任开发自述、审计只看代码本身。
  - **UI 开关（设置页）+ 斜杠命令 `/dev` `/chat`**：运行时切换并持久化，开得了也关得掉。
  - 子代理天然**无人格、可用 `recall_memory`**（实测验证）；独立审计能抓出主 agent 自测漏掉的缺陷。
  - 诚实边界：`pwsh` 为安全主动保留给有上下文的主 agent，是已知残留旁路；`edit`/`write` 主路径硬挡。
  - **协调者 SOP 文案外置为 `.md`**：文案维护与代码解耦——改文案=编辑 `.md`（放行），改代码逻辑仍强制派子代理。每次读取、编辑即生效，读失败/空内容优雅兜底并留日志。

### 变更
- **人格/指令边界清理**：插件默认**不再生成工作区根 AGENTS.md**（`personaEntry.enabled` 默认 `false`）。人格走 system section 注入、开发 SOP 走各项目目录 AGENTS.md、记忆走工具——插件不再写 DSH 会自动加载的根文件，避免插件/宿主边界模糊。
- **人格家文件改名 `PERSONA.md`**（原 `IDENTITY/AGENTS.md`）：AGENTS.md 是 DSH 指令约定名，人格内容不占用；PERSONA.md 与 SOUL/IDENTITY/USER 并列，按需读。

### 修复
- **devMode 挂载脱离 factMemory 依赖**：原误嵌在 factMemory 分支 + 建库 try 内，factMemory 关闭或建库失败会令整套强制机制静默失效；改为独立挂载（由独立审计子代理抓出并回归测试锁定）。

## [1.2.1] - 2026-11-23

### 优化
- **人格节选段加 `isRoot` 闸门**：子代理与 phase 会话不再注入 ~1,000 tok 的人格前缀（与住相段、事实引导段的闸门一致）。子代理派发更轻盈，主对话注入不变。无 agent 上下文时保留注入，不误伤主请求。

### 文档
- 哲学长文「前向传导」更正为规范术语「前向传播」（forward propagation）。

## [1.2.0] - 2026-11-22

**记忆系统工程化重构：模块化分层存储 + 工具式按需召回。** 把存储层一次重构为分层、可插拔的模块化架构，并把事实召回做成独立于住相的按需工具。

### 新增
- **工具式召回通道**：`recall_memory(query, max_tokens?, deep?)` 按当前问题召回相关事实（精简事实卡）；`memory_get(id)` 取某条全量 + 出处。对齐 Letta / OpenClaw / Claude / DSH 的工具检索范式，**独立于住相**，服务日常会话、跨会话长期。
- **存储分层（schema v2）**：`memory_gist`（轻：三元组 + 强度/温度）与 `memory_detail`（重：原话 + 出处）物理分层，`memory` 降为兼容视图。召回只回 gist + 同主语实体聚合，出处按需取——约 5× token 节省。
- **温度分层**：默认召回 core(钉住) + active；沉底（dormant/archived）记忆 `deep=true` 才查。
- **可插拔检索接口**（`retrieval.js`）：Retriever 接口 + 字面实现；语义/混合/图检索预留同接口扩展点。
- **版本化迁移**（`schema.js`）：v1 单表自动无损迁移到 v2；未来加列/表追加迁移步骤即可。

### 变更
- **住相恢复纯人格映射**：移除 1.1.0 误接的事实召回输入（住相是抽象人格投影，不是记忆检索）。事实召回改由独立工具承担。
- 记忆模块按职责拆分：`schema` / `dynamics` / `store` / `retrieval` / `recall` / `tools`，公共 API 稳定。
- 原理图与详情页更新为"工具召回"架构。

### 修复
- 嵌套事务（supersede 包 insert）导致回滚异常 → 事务改为可重入。
- `created_at` 误放 detail 层导致衰减年龄回退失效（永不衰减）→ 归位 gist。

### 质量
- 活库 v1→v2 迁移无损验证；真实召回验证；全量测试 100/100。

## [1.1.0] - 2026-11-22

**记忆系统升级：双层记忆。** SQLite 成为事实记忆的权威存储，wiki 从它抽象人格材料——记忆与人格之间建立起单向、可追溯的源流关系。

### 新增
- **SQLite 事实记忆层**（`lib/memory/`）：用 Node 内置 `node:sqlite`（零原生依赖），WAL 跨进程读写，挂载时自动建库 + 迁移。精确存储事实 / 偏好 / 事件 / 纠正，三元组 + 出处 + 有效期。
- **遗忘机制**：可召回度 `R = 重要度 × exp(-Δt/半衰期)`，按类型设半衰期；召回强化（越用越难忘）；三阶段遗忘（dormant → archived）。**遗忘只降召回权重，记录与出处永不物理删除**；身份级事实可钉住免衰减。
- **住相事实召回**：每轮住相新增第 6 项输入 `relevant_facts`，排序 `0.2·字面 + 0.8·强度`（与主题召回同基底），命中即强化；库缺席时无损降级。
- **ingest 广覆盖抽取**：每日摘要之外，把对话抽成带原话与出处的结构化记忆入库（`memory-upsert.mjs`）；冲突自动作废留历史、重复跳过、缺原话拒收。
- **wiki 从记忆抽象**：每周 wiki 从「固化记忆」（重要度≥0.6 ∧ 召回≥2 ∧ 龄≥7 天）抽象人格材料（`memory-export.mjs`），断言带 `memory#<id>` 出处链。
- **lint 衰减批处理**（`memory-decay.mjs`）：周期推进遗忘 + 折半命中计数。
- **设置页事实浏览**：开关 + 按重要度排序的记忆清单（host 写视图文件，client 读取）。
- **开关** `factMemory.enabled`（默认开）：挂载自动建库；关闭则完全不碰 SQLite，抽取/衰减/导出脚本均由状态标志闸门控制。

### 变更
- 住相生成提示词新增「相关事实记忆」段。
- `WikiMeta-Schema` 的 `来源` 字段支持 `memory#<id> · <source_ref>` 出处链。
- 原理图与详情页更新为双层记忆架构。

### 质量
- 防编造结构守卫：每条记忆强制原话 + 出处；低置信 → 低重要度 → 衰减自清洁（遗忘机制即质量过滤器，无人工审核闸门）。
- 离线测试覆盖存储 / 召回 / 入库 / 导出 / 跨进程 WAL / 中文 FTS5 / 遗忘曲线。

## [1.0.5] - 2026-11-22

### 修复
- **主动搭讪判重加 24 小时窗口**：原逻辑只看最近两条记录、无时间窗，导致几天前的旧记录把同一动机连挡数日（表现为"有劲、也没最近说过，就是不开口"）。现在超过 24h 的记录不再参与判重，坏时间戳不锁死发送。

## [1.0.4] - 2026-11-21

### 变更
- 仓库只承载**定性结论**：内部实验数据作为核心资产不随仓库分发，README/文档中的实验数字清理为定性描述。
- 发布整理为单 commit、移除开发历史与真实标识符。

## [1.0.0] - 2026-11

### 新增
- 人格记忆系统首个公开版本：机制与人格数据分离。
- **Wiki 四相**（ingest / wiki / lint / reflect）+ 末那识，headless 子进程静默调度、可审计。
- **主动搭讪**：能量 / 时段 / 动机判定，插件内生成与投递。
- **每轮住相**：第一人称视角注入 system prompt。
- **JitRL**：搭讪主题优势调制 + 记忆召回信用（不训练、零额外调用；内部实验验证）。
- 自定义设置页、桌面版（DSH Desktop）适配、空置人格骨架模板。

[1.2.4]: https://gitee.com/hamapiface/dsh-doubao-memory
[1.2.3]: https://gitee.com/hamapiface/dsh-doubao-memory
[1.2.2]: https://gitee.com/hamapiface/dsh-doubao-memory
[1.2.1]: https://gitee.com/hamapiface/dsh-doubao-memory
[1.2.0]: https://gitee.com/hamapiface/dsh-doubao-memory
[1.1.0]: https://gitee.com/hamapiface/dsh-doubao-memory
[1.0.5]: https://gitee.com/hamapiface/dsh-doubao-memory
[1.0.4]: https://gitee.com/hamapiface/dsh-doubao-memory
[1.0.0]: https://gitee.com/hamapiface/dsh-doubao-memory