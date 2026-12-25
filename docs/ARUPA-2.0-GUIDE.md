# 无相 · Arupa V3.0 使用手册（星炬 / Pharos）

> **适用版本**：`v3.0.0`（正式版 · 星炬 / Pharos）  
> **核心定位**：跨生态近零上下文人格记忆引擎 · 0 GPU / 0 VRAM 必选 · 单包多入口 · 零外部依赖 MCP  
> **说明**：为兼容已有书签与外部链接，保留 `ARUPA-2.0-GUIDE.md` 文件名；内容已完整升级至 V3.0 星炬正式版。

---

## 1. 架构全景：一核多壳，六端口解耦

![无相 · Arupa V3.0 架构全景图](arupa-architecture.png)

无相 · Arupa 3.0 将「人格记忆内核」与具体聊天宿主彻底解耦为**单包多入口**与**六大端口契约**：

- **导出入口（`package.json` `exports`）**：
  - `.` / `./client`：DSH 原生插件与设置页（包名已正式迁为 `dsh-arupa` / 条目 ID `arupa`，保持既有控件索引与零新增 React Hook）；
  - `./core`：宿主无关纯内核（潜态引擎、1 核 3 域布局、零损迁移、SQLite v4、六端口）；
  - `./mcp`：零外部依赖 MCP Server（Stdio + Streamable HTTP `2025-03-26`，7 工具 / 4 Resources / 3 Prompts）；
  - `./agy`：AGY Desktop + CLI 原生接入域（跨进程单写者锁、`ARUPA_TURN_ROLE` 闸门、Lifecycle Hooks 与插件部署器）。
- **统一 CLI（`bin/`）**：`arupa migrate`、`arupa mcp`、`arupa deploy`、`arupa turn-step`、`arupa health`、`arupa jepa-status`。
  - **获取与调用方式**：解压 Release 包或克隆仓库后可直接运行 `node <arupa目录>/bin/arupa.mjs <子命令> ...`；也可在包目录执行 `npm link` 或 `npm install -g <arupa-tarball>.tgz` 将 `arupa` 加入 PATH（DSH profile 内安装时位于 `<profile>/node_modules/dsh-arupa/bin/arupa.mjs`）。
  - **路径说明**：下文 PowerShell 示例统一使用 `"$HOME/.arupa/..."`（PowerShell 不会为原生命令参数展开 `~`）；Arupa CLI 内部入口也会自动展开前导 `~/`。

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
    ├── state/                     # latent-state.json / latent-events.ndjson / 单写者锁 / 游标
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

> 若在已有非空 V2 `VAULT/` 的目录上直接运行 `arupa deploy`，系统会主动拦截并提示 `V2_VAULT_NEEDS_MIGRATION`（绝不创建空 `WIKI/` 覆盖 V2 读取优先级）；确需保留 V2 只读回退可显式加 `--no-init`。

---

## 3. 潜态引擎、Study II `K_110` 与观测者效应透镜

- **1024D Predict–Update 流形**：拆分退相干预测与观测更新，采用 `warmup30` 锚点、`α_m = 0.05` 与双势阱对称退缩节流，根治长沉默误放大增益与单句覆写；连续 `codeDensity` 软调制替代三档台阶。
- **零原文事件溯源与快速重放**：`latent-events.ndjson` 以 `128B` 1-bit 指纹 + 预分配 `Float64Array` 缓冲记录脱敏行为事件（`7,472` 轮重放 `298 ms`）。
- **Study II `K_110 (C1 + C2b)` 尾部增强**：经 `5,800` 次跨家族盲评确认，尾部瞬态槽仅保留「客观碎片 + `Q→A` 成对自示范」，剔除高开销的 `C4` / `C2c` / `C6`，零伤前方 KV Prefix Cache。
- **观测者效应双档透镜**：旧 `lib/reflect/`、`lib/snapshot/`、`lib/jitrl/` 与 V1 囤料已彻底退役；后台管线收敛为纯净 **3 相（Ingest / Wiki / Lint）**。查看状态时经 `arupa_observe`（Tier 0 几何 0 LLM，Tier 1 随笔阅后即散）或 AGY `metadata.user_markdown`（用户可见、模型 0 token）按需投影。

---

## 4. 第 6 端口：可选 `PragmaticEncoderPort`（JEPA 侧载）

- 默认探测共享只读目录 `~/.arupa/runtime/jepa-win-x64/` 或 `~/.arupa/models/jepa-e52-int8/`（可通过 `ARUPA_JEPA_DIR` 或 `--jepa-dir` 显式指定）。
- 动态 `import()` 前强制校验 `manifest.json`（`O_NOFOLLOW` + inode 复核）及 `node_modules/` 全依赖树 SHA-256（含 `.js/.cjs/.mjs/.node/.dll/.so/.so.<ver>/.dylib/.wasm/.json`）。
- **缺模型、缺依赖、哈希不符或推理异常时一律无损回退纯代数 `M3`**（零崩溃、零阻塞）。

---

## 5. 零依赖 MCP Server（`arupa mcp`）

```powershell
# Stdio（推荐本地宿主直连；未传 --role 时自动读取 ARUPA_TURN_ROLE / ARUPA_DISABLED）
arupa mcp --stdio --data-root "$HOME/.arupa/personas/default"

# Streamable HTTP (2025-03-26)，仅限回环地址，强制 --token-env 或 --token-file（父目录须已存在；退出时自动清理）
New-Item -ItemType Directory -Force "$HOME/.arupa" | Out-Null
arupa mcp --http --port 3847 --data-root "$HOME/.arupa/personas/default" --token-file "$HOME/.arupa/mcp.token"
```

- **7 个工具**：`recall_memory`（每次现开只读 SQLite 防 WAL stale）、`memory_get`、`memory_remember`（强制非空原话 `quote` 与 `source_ref`）、`memory_revise`（`supersede` 强制 `quote`/`source_ref`，`archive`/`pin`/`unpin` 非破坏操作）、`arupa_observe`、`arupa_health`、`arupa_turn_step`。
- **4 个 Resources**：`arupa://core`、`arupa://wiki/index`、`arupa://observe/snapshot`、`arupa://observe/manas`。
- **3 个 Prompts**：`observe`、`remember`、`dev-focus`。
- **安全红线**：拒非回环绑定、256-bit Bearer 恒时校验、拒 `Origin` / 伪造 `Host`、拒旧版 `GET /sse`（`405`）、强制 `Content-Type: application/json`（`415`）、1 MB 请求体上限（`413`）。

---

## 6. AGY Desktop + CLI 原生接入（`arupa deploy`）

```powershell
# 全局安装（AGY Desktop 与 CLI 自动共用 $HOME/.gemini/config/plugins/arupa/）
arupa deploy --target agy --scope global --data-root "$HOME/.arupa/personas/default"

# 或仅安装到某个项目工作区
arupa deploy --target agy --scope workspace --workspace <projectDir> --data-root "$HOME/.arupa/personas/default"
```

- **为何外置 `dataRoot`**：AGY Desktop（`~/.gemini/antigravity/plugin_data/`）与 CLI（`~/.gemini/antigravity-cli/plugin_data/`）物理分离；Arupa 绝不使用 `$PLUGIN_DATA`，确保双端共享同一份 `memory.db` 与潜态状态。
- **跨进程互斥与幂等**：`.arupa-writer.lock`（死 PID 回收、绝不按墙钟抢占活进程）+ `agy-hook-cursor.json` 去重游标。
- **严格权限闸门**：`ARUPA_TURN_ROLE=owner|peer_bot|handoff|readonly`（非法/空值 fail-closed）、`ARUPA_DISABLED=1`。`PreInvocation` 正向严格门控 `invocationNum === 0/'0'`，`Stop` 仅接受允许目录内的 `.jsonl` 并异步拉起 detached worker 收尾。

---

## 7. 延伸阅读

- [实证基石专论（Study II + Arupa-JEPA）](RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md)
- [实证验证论文一（独立复现校准版）](RESEARCH-V3.0-PAPER1-EMPIRICAL-VALIDATION.md)
- [V3.0 架构蓝图](PLAN-V3.0-PHAROS-ARCHITECTURE.md) · [文档总目录](INDEX.md) · [更新日志](../CHANGELOG.md)
- [升级检查与安全清单](UPDATE.md) · [安装隔离规范](INSTALL-ISOLATION.md)
