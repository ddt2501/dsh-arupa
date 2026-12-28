![无相 · Arupa V3.2 — 星炬 / Pharos](docs/arupa-banner.svg)

# 无相 · Arupa

中文 · [English](README.en.md) · [Latest Release](https://github.com/ddt2501/dsh-arupa/releases/latest) · MIT · [GitHub](https://github.com/ddt2501/dsh-arupa) · [Gitee](https://gitee.com/hamapiface/dsh-arupa)

> 「凡有所相，皆为虚妄。」——《瑜伽师地论》：一切法离言自性。  
> 用 **1024 维潜态流形（0 显存）** 与 **一核多壳跨生态架构** 替代三千字提示词扮演，让同一人格在 DSH、AGY 与任意 MCP 宿主间凭真实记忆自然显影。

---

## 安装与多生态接入

> **完整图文步骤与日常使用**：[全平台安装与接入说明](docs/INSTALL-GUIDE.md) · [用户使用说明（3D 星图 / 记忆库 / 诊断开关）](docs/USER-GUIDE.md) · [升级清单](docs/UPDATE.md)

### 1. DSH 插件端（Desktop / Web 通用）

复制给你的 Agent（推荐）：

> 帮我把 https://github.com/ddt2501/dsh-arupa 装到我正在用的 DSH。先检查是否已有旧版 `dsh-doubao-memory` 或 `dsh-arupa`：**如为旧版 `dsh-doubao-memory`，请先提示我卸载/禁用旧插件（绝对不要碰我的 `dataRoot` / 人格目录与手写文件），再安装 `dsh-arupa` 并把 `dataRoot` 指回原人格目录（100% 保留历史记忆）**；如为 `dsh-arupa` 则原地升级。装好后告诉我实际版本与 profile，重启由我自己操作。

或一行命令安装（CLI `web` / `tui` profile，要求 Node >= 22.19.0 且 pnpm 在 PATH 中）：

```powershell
dsh plugin --profile web add github:ddt2501/dsh-arupa
```

### 获取 `arupa` CLI

以下 AGY / MCP / 迁移命令提供三种等价调用方式（要求 Node >= 22.19.0）：
1. **解压 Release 包或克隆仓库后直跑**：`node <arupa目录>/bin/arupa.mjs <子命令> ...`
2. **注册全局 `arupa` 到 PATH**：在包目录执行 `npm link`，或安装 Release tarball：`npm install -g <arupa-tarball>.tgz`
3. **已有 DSH 插件 profile**：可直接调用 `node <profile>/node_modules/dsh-arupa/bin/arupa.mjs <子命令> ...`

> 路径说明：PowerShell 示例统一使用 `"$HOME/.arupa/..."`（PowerShell 不会为原生可执行文件参数展开 `~`）；Arupa CLI 本身亦会在跨平台入口自动展开前导 `~/`。

### 2. AGY Desktop + CLI 原生插件（共享外置人格库）

```powershell
# 一键部署到 $HOME/.gemini/config/plugins/arupa/（Desktop 与 CLI 共用插件，读写同一外置 dataRoot）
arupa deploy --target agy --scope global --data-root "$HOME/.arupa/personas/default"

# 可选：从既有 DSH 人格库无损克隆一份独立 AGY 人格库（绝不修改原 DSH 目录）
arupa migrate --from-dsh <dshDataRoot> --to "$HOME/.arupa/personas/default" --apply
```

### 3. 任意支持 MCP 的宿主（零外部依赖）

```powershell
# Stdio 模式（默认读取 ARUPA_TURN_ROLE / ARUPA_DISABLED 权限闸门）
arupa mcp --stdio --data-root "$HOME/.arupa/personas/default"

# Streamable HTTP (2025-03-26) 回环模式（--token-file 要求父目录已存在）
New-Item -ItemType Directory -Force "$HOME/.arupa" | Out-Null
arupa mcp --http --port 3847 --data-root "$HOME/.arupa/personas/default" --token-file "$HOME/.arupa/mcp.token"
```

### 4. 跨 Agent 统一控制台（MCP App / 本地 Web UI）、CLI 交互菜单 & JEPA 安装

```powershell
arupa                                         # 交互式终端启动 7 项标准 CLI 菜单（亦可用 arupa menu）
arupa ui --open                               # 启动 127.0.0.1 回环图形控制台（同 AGY 原生界面模板）
arupa jepa-install --from <dir-or-archive>    # 预审归档防 Zip-Slip + 全树 SHA-256 校验后原子安装 JEPA 运行包
```

> AGY Desktop 重载后，可在左侧边栏或右侧 `+` 副面板直接打开 **无相 · Arupa** 原生 MCP App 控制台（`ui://arupa/dashboard.html`）。

### 5. V2 → V3 零损迁移 & 检查更新

```powershell
arupa migrate --data-root <path> --dry-run    # 只读预览
arupa migrate --data-root <path> --apply      # 整包备份 + 原子切换 WIKI/ 三域
arupa migrate --data-root <path> --rollback <archiveName>
node RUNTIME/scripts/check-update.mjs --json  # 通用只读更新检查
```

完整升级清单见 [docs/UPDATE.md](docs/UPDATE.md)。

---

## 核心原理

![无相 · Arupa V3.2 架构全景图](docs/arupa-architecture.png)

| 维度 | 传统提示词扮演 | 无相 · Arupa V3.2（星炬 / Pharos） |
|---|---|---|
| **架构形态** | 绑定单一聊天框架 | **单包多入口（`.` / `./client` / `./core` / `./mcp` / `./agy` / `./ui`）+ 6 端口契约** |
| **前缀开销** | 2,500–4,000 字设定小作文 | **静态前缀字节恒等稳住缓存（兼容任意长度中英人设），核心身份落 `IDENTITY/CORE.md`** |
| **白盒布局** | 散落多目录易冲突 | **1 核 3 域 `WIKI/{01-SELF,02-BOND,03-INSIGHTS}` + SQLite v4 单真源 + 零损迁移** |
| **潜态与显影** | 每轮重写情绪散文 | **1024D Predict–Update 流形 + 5 天几何沉淀 + 观测者效应透镜（0 VRAM）** |
| **尾部增强** | 无依据塞入大量摘要 | **Study II `K_110 (C1 + C2b)` 实证减法：客观碎片 + `Q→A` 成对自示范** |
| **语用表征** | 强依赖重型向量服务 | **可选 `PragmaticEncoderPort`（JEPA INT8 侧载 6.76ms），缺模无损回退 `M3`** |
| **安全边界** | 黑盒打分 / 越权读取 | **跨进程单写者锁 + `ARUPA_TURN_ROLE` fail-closed + 回环 Bearer MCP** |

架构详解、迁移教程与回滚指南 → [`docs/ARUPA-2.0-GUIDE.md`](docs/ARUPA-2.0-GUIDE.md)

---

## 研究专论（Empirical Research & Monographs）

> Arupa 的核心机制并非凭感觉堆砌 Prompt，而是建立在对照实验、跨家族盲评、精确 Shapley 归因与负结果公开墓碑之上。

| 专论 / 报告 | 核心结论与关键指标 |
| --- | --- |
| **[V3.0 实证基石专论（核心定稿）](docs/RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md)** | `5,800` 次跨家族盲评 Shapley 归因锁定 **`K_110 (C1 + C2b)`**（OOC **`-62.3%`**）+ **Arupa-JEPA** 纯 CPU 闭式去话题斜投影 `SPLINCE`（零词面重叠 `Hit@10` 翻倍至 **`36.0%`**，`147.19 MB` INT8 `P50 6.76 ms`，余弦保真 `99.13%`） |
| **[实证验证论文一（校准版）](docs/RESEARCH-V3.0-PAPER1-EMPIRICAL-VALIDATION.md)** | `LongMemEval` 479 题双种子实测、双路融合、消息拆分不变性、`codeDensity v2` 与 `Q→A` `Hit@2` |
| **[Study II 预注册协议](docs/PROPOSAL-STUDY2-NON-PROMPT-ATTRIBUTION.md) · [跨家族试点报告](docs/RESEARCH-V3.0-STUDY2-PILOT.md)** | 无提示词改写下的条件分布偏移与方差归因预注册协议，以及 `416 / 416` 洁净跨家族试点 |
| **[哲学与数学内核深研](docs/RESEARCH-V3.0-PHILOSOPHY-AND-MATH.md)** | 1024D **Predict–Update** 动力学修正、Karcher 均值、双势阱节流与反过度数学化边界 |
| **[先行研究](docs/RESEARCH-V3.0-PHAROS-PRELIMINARY.md) · [星炬架构蓝图](docs/PLAN-V3.0-PHAROS-ARCHITECTURE.md)** | 外部竞品对照、六端口契约与七条核心不变量（Locked Spec v1.5） |
| **[实验总账与负结果墓碑](docs/EXPERIMENTS-LEDGER.md) · [V2.3 脉冲星报告](docs/RESEARCH-V2.3-PULSAR.md)** | 全量消融台账、10 项被淘汰负结果（`C4` 滚动漂移 / `C2c` 粉红大象 / 朴素 INT8 漂移尸检）与 V2.3 脉冲星学术报告 |

---

## 文档

- **文档总目录**：[docs/INDEX.md](docs/INDEX.md)
- **V3.2 安装与使用指南**：[全平台安装与接入说明](docs/INSTALL-GUIDE.md) · [用户使用说明（星炬 / Pharos）](docs/USER-GUIDE.md) · [跨端统一 UI 标准规范](docs/SPEC-CANONICAL-UI.md)
- **设计哲学（涂抹书写版）**：[PHILOSOPHY.md](PHILOSOPHY.md)（[English](PHILOSOPHY.en.md)）
- **V3.2 架构与技术总手册（星炬 / Pharos）**：[docs/ARUPA-2.0-GUIDE.md](docs/ARUPA-2.0-GUIDE.md)
- **演化编年史**：[docs/CHRONICLE.md](docs/CHRONICLE.md)
- **更新日志**：[CHANGELOG.md](CHANGELOG.md)
- **专题参考**：[隔离安装说明](docs/INSTALL-ISOLATION.md) · [更新与升级清单](docs/UPDATE.md)
