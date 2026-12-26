# 无相 · Arupa V3.1 架构与技术总手册（星炬 / Pharos）

> **适用版本**：`v3.1.2`（星炬 / Pharos）  
> **核心定位**：跨生态近零上下文人格记忆引擎 · 0 GPU / 0 VRAM 必选 · 单包多入口 · 零外部依赖 MCP & 统一 UI 域  
> **快速上手导航**：  
> - **首次安装与跨平台接入** → [《无相 · Arupa V3.1 全平台安装与接入说明》](INSTALL-GUIDE.md)  
> - **日常界面与 3D 星图使用** → [《无相 · Arupa V3.1 用户使用说明》](USER-GUIDE.md)  
> - **说明**：为兼容已有书签与外部链接，保留 `ARUPA-2.0-GUIDE.md` 文件名；内容已完整升级至 V3.1。

---

## 1. 架构全景：一核多壳，六端口解耦

![无相 · Arupa V3.1 架构全景图](arupa-architecture.png)

无相 · Arupa 3.1 将「人格记忆内核」与具体聊天宿主彻底解耦为**单包多入口**与**六大端口契约**：

- **导出入口（`package.json` `exports`）**：
  - `.` / `./client`：DSH 原生插件与设置页（包名 `dsh-arupa` / 条目 ID `arupa`，保持既有控件索引与零新增 React Hook）；
  - `./core`：宿主无关纯内核（潜态引擎、1 核 3 域布局、零损迁移、SQLite v4、六端口）；
  - `./mcp`：零外部依赖 MCP Server（Stdio + Streamable HTTP `2025-03-26`，**9 工具 / 5 Resources / 3 Prompts** + MCP App）；
  - `./agy`：AGY Desktop + CLI 原生接入域（跨进程单写者锁、`ARUPA_TURN_ROLE` 闸门、Lifecycle Hooks 与插件部署器）；
  - `./ui`：跨 Agent 统一 UI 域（ViewModel、运行时配置、JEPA 校验安装器、3D 深空球面 HTML 模板、回环 HTTP 服务器与 7 项标准 CLI 交互菜单）。
- **统一 CLI（`bin/`）**：`arupa [menu]`、`arupa ui`、`arupa jepa-install`、`arupa migrate`、`arupa mcp`、`arupa deploy`、`arupa turn-step`、`arupa health`、`arupa jepa-status`。
  - **获取与调用方式**：见 [INSTALL-GUIDE.md §2](INSTALL-GUIDE.md#2-获取-arupa-命令行工具3-选-1)。
  - **路径说明**：PowerShell 示例统一使用 `"$HOME/.arupa/..."`；Arupa CLI 内部入口会自动展开前导 `~/`。

---

## 2. 数据布局：1 核 3 域 + SQLite 单真源

```text
<dataRoot>/
├── IDENTITY/CORE.md               # ~130 字静态关系核与硬边界（Prefix Cache 恒等）
├── WIKI/
│   ├── 01-SELF/                   # 人格边界与稳定风格
│   ├── 02-BOND/                   # 关系偏好与共同语境
│   └── 03-INSIGHTS/               # 跨周期洞察与模式
└── RUNTIME/
    ├── memory/memory.db           # SQLite v4 事实库（128B TCM + 日期戳 + WAL 现开只读）
    ├── state/                     # latent-state.json / latent-events.ndjson / arupa-ui-config.json / 单写者锁 / 游标
    └── manas-system/data/         # 5 天 0 LLM 几何沉淀 manas-latent/*.json
```

### 零损迁移与回滚（`arupa migrate`）

```powershell
# 1. 只读预览（0 写入）
arupa migrate --data-root <path> --dry-run --json

# 2. 原地升级（先整包 SHA-256 备份至 ARCHIVE/，再原子切换 WIKI/）
arupa migrate --data-root <path> --apply

# 3. 一键回滚
arupa migrate --data-root <path> --rollback <archiveName>

# 4. 跨端无损克隆（例如从 DSH 人格库克隆一份独立 AGY 人格库，原库 100% 零改动）
arupa migrate --from-dsh <dshDataRoot> --to "$HOME/.arupa/personas/default" --apply
```

> 若在已有非空 V2 `VAULT/` 的目录上直接运行 `arupa deploy` 或调用 `genesis_persona`，系统会主动拦截并返回 `V2_VAULT_NEEDS_MIGRATION`（绝不创建空 `WIKI/` 遮蔽旧版 `VAULT/` 读取优先级）；确需保留 V2 只读回退可显式加 `--no-init`。迁移统计口径（`plannedMoves` / `archivedCount` / `conflicts` 与执行结果 `migratedCount` / `archivedCount`）已与 `lib/migrate.js` 完全对齐。

---

## 3. 潜态引擎、Study II `K_110` 与观测者效应透镜

- **1024D Predict–Update 流形**：拆分退相干预测与观测更新，采用 `warmup30` 锚点、`α_m = 0.05` 与双势阱对称退缩节流，根治长沉默误放大增益与单句覆写；连续 `codeDensity` 软调制替代三档台阶。
- **零原文事件溯源与快速重放**：`latent-events.ndjson` 以 `128B` 1-bit 指纹 + 预分配 `Float64Array` 缓冲记录脱敏行为事件（`7,472` 轮重放 `298 ms`）。
- **Study II `K_110 (C1 + C2b)` 尾部增强**：经 `5,800` 次跨家族盲评确认，尾部瞬态槽仅保留「客观碎片 + `Q→A` 成对自示范」，剔除高开销的 `C4` / `C2c` / `C6`，零伤前方 KV Prefix Cache。
- **观测者效应双档透镜 & 起念分离**：
  - 后台管线收敛为纯净 **3 相（Ingest / Wiki / Lint）**。
  - **状态观测（`observe_collapse` / `arupa_observe`）**：Tier 0 几何 0 LLM，一键坍缩此刻状态，阅后即散。
  - **主动起念（`readObsessionPeek`）**：独立的目标驱动搭讪机制，仅从 `latent-obsession.json` 读取脱敏预览（不暴露 `psi`/`vObs`），界面默认防剧透折叠。

---

## 4. 第 6 端口：可选 `PragmaticEncoderPort`（JEPA 侧载 + 纯 JS 分词器）

- 默认探测共享只读目录 `~/.arupa/runtime/jepa-win-x64/` 或 `~/.arupa/models/jepa-e52-int8/`（可通过 `ARUPA_JEPA_DIR` 或 `--jepa-dir` 显式指定）。
- **纯 JS SentencePiece Unigram 分词器（`lib/ports/unigram-tokenizer.js`）**：自研零外部依赖 Viterbi 分词器，彻底摆脱 Python 与原生分词器绑定。
- **一键校验安装器（`arupa jepa-install --from <path>`）**：预审压缩包防止 Zip-Slip 路径穿越、双向拒绝源/目标目录互相包含（`canonicalizeMaybeMissing`）、校验 `manifest.json`（`O_NOFOLLOW` + inode 复核）与 `node_modules/` 全依赖树 SHA-256，核验全绿后原子替换落盘。
- **缺模型、缺依赖、哈希不符或推理异常时一律无损回退纯代数 `M3`**（零崩溃、零阻塞）。
- **免重启开关与胶囊 UI 同步**：`PragmaticEncoderPort` 暴露 `installed` 与 `setEnabled(bool)` / `isEnabled` 回调，偏好持久化于 `RUNTIME/state/arupa-ui-config.json`（`jepa.enabled`，默认 `true`）。未安装时版头静态显示 `M3`；已安装时可在星炬版头 **`JEPA` 胶囊开关**、「运行与诊断」页或 CLI 菜单第 `6` 项（`t` 键）一键开启/关闭，关闭后实时旁路 ONNX 并回退 `M3`（`recall_memory` / `arupa_health` / `arupa ui` 跨进程同步）。

---

## 5. 零依赖 MCP Server & MCP App（`arupa mcp`）

```powershell
# Stdio（推荐本地宿主直连；未传 --role 时自动读取 ARUPA_TURN_ROLE / ARUPA_DISABLED）
arupa mcp --stdio --data-root "$HOME/.arupa/personas/default"

# Streamable HTTP (2025-03-26)，仅限回环地址，强制 --token-env 或 --token-file（父目录须已存在；退出时自动清理）
New-Item -ItemType Directory -Force "$HOME/.arupa" | Out-Null
arupa mcp --http --port 3847 --data-root "$HOME/.arupa/personas/default" --token-file "$HOME/.arupa/mcp.token"
```

- **9 个工具**：
  - 核心记忆与状态（7 个）：`recall_memory`（每次现开只读 SQLite 防 WAL stale）、`memory_get`、`memory_remember`（强制非空原话 `quote` 与 `source_ref`）、`memory_revise`（`supersede` 强制 `quote`/`source_ref`，`archive`/`pin`/`unpin` 非破坏操作）、`arupa_observe`、`arupa_health`、`arupa_turn_step`。
  - MCP App 交互（2 个）：`arupa_dashboard`（返回脱敏视图并绑定 `ui://arupa/dashboard.html`）、`arupa_ui_action`（声明 `visibility: ["app"]`，承接面板读写、坍缩、记忆钉住/归档、设置保存与迁移触发）。
- **5 个 Resources**：`arupa://core`、`arupa://wiki/index`、`arupa://observe/snapshot`、`arupa://observe/manas`、`ui://arupa/dashboard.html`（`text/html;profile=mcp-app`，声明 `_meta.ui.permissions: { clipboardWrite: {} }`）。
- **3 个 Prompts**：`observe`、`remember`、`dev-focus`。
- **安全红线**：拒非回环绑定、256-bit Bearer 恒时校验、拒 `Origin` / 伪造 `Host`、拒旧版 `GET /sse`（`405`）、强制 `Content-Type: application/json`（`415`）、1 MB 请求体上限（`413`）。

---

## 6. AGY Desktop + CLI 原生接入与统一 UI 域（`arupa deploy` / `./ui`）

```powershell
# 全局安装（AGY Desktop 与 CLI 自动共用 $HOME/.gemini/config/plugins/arupa/）
arupa deploy --target agy --scope global --data-root "$HOME/.arupa/personas/default"

# 或仅安装到某个项目工作区
arupa deploy --target agy --scope workspace --workspace <projectDir> --data-root "$HOME/.arupa/personas/default"
```

- **为何外置 `dataRoot`**：AGY Desktop（`~/.gemini/antigravity/plugin_data/`）与 CLI（`~/.gemini/antigravity-cli/plugin_data/`）物理分离；Arupa 绝不使用 `$PLUGIN_DATA`，确保双端共享同一份 `memory.db` 与潜态状态。
- **跨进程互斥与幂等**：`.arupa-writer.lock`（死 PID 回收、绝不按墙钟抢占活进程）+ `agy-hook-cursor.json` 去重游标。
- **静默 Hook 注入与诊断开关（`RUNTIME/state/arupa-ui-config.json`）**：
  - `diagnostics.showHookInjection` 默认为 **`false`**：`PreInvocation` 以 `ephemeralMessage` 静默注入身份与记忆线索（保留完整人格与 `ARUPA_TURN_ROLE` 隔离，但思维链干净无出戏提示）；
  - 置为 **`true`**（可在图形控制台「运行与诊断」页或 CLI 菜单第 `3` 项一键切换）：改为可见 `systemMessage`，便于排查验证注入内容。
  - `jepa.enabled` 默认为 **`true`**：已安装 JEPA 时可经顶部 `JEPA` 胶囊开关实时切换（关闭即无损回退 `M3`）。
- **3D 深空高维球面控制台（`lib/ui/dashboard-html.js`）**：
  - 预烘焙 5 张离屏 PSF 星点/内核贴图与静态银河微尘底图（`dpr <= 1.75`、低配友好）；
  - 中心交互式暖金恒星内核（前景星经过中心视窗自动透明退让 `alpha *= 0.45`）+ 6 颗蓝青姿态信标 + 外圈动态 WIKI 亮金十字星；
  - 拖拽 360° 轨道旋转 + 磁吸悬停迟滞锁定 + 自转平滑刹停 + 单击固定；支持 `prefers-reduced-motion` 与隐藏页暂停。
- **严格权限闸门**：未设置 `ARUPA_TURN_ROLE` 时默认本地直连 `owner`；一旦显式设置，任何空串/空白/非法值一律 **fail-closed**（多 Bot 桥接非主人回合必须显式设置 `peer_bot`/`handoff`/`readonly` 或 `ARUPA_DISABLED=1`）。`PreInvocation` 正向严格门控 `invocationNum === 0/'0'`，`Stop` 仅接受允许目录内的 `.jsonl` 并异步拉起 detached worker 收尾。

---

## 7. 延伸阅读

- [全平台安装与接入说明](INSTALL-GUIDE.md) · [用户使用说明](USER-GUIDE.md)
- [实证基石专论（Study II + Arupa-JEPA）](RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md)
- [实证验证论文一（独立复现校准版）](RESEARCH-V3.0-PAPER1-EMPIRICAL-VALIDATION.md)
- [V3.0 架构蓝图](PLAN-V3.0-PHAROS-ARCHITECTURE.md) · [文档总目录](INDEX.md) · [更新日志](../CHANGELOG.md)
- [升级检查与安全清单](UPDATE.md) · [安装隔离规范](INSTALL-ISOLATION.md)
