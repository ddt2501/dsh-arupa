![无相 · Arupa V2.3 — 脉冲星 / Pulsar](docs/arupa-banner.svg)

# 无相 · Arupa

中文 · [English](README.en.md) · [Latest Release](https://github.com/ddt2501/dsh-arupa/releases/latest) · MIT · [GitHub](https://github.com/ddt2501/dsh-arupa) · [Gitee](https://gitee.com/hamapiface/dsh-arupa)

> 「凡有所相，皆为虚妄。」——《瑜伽师地论》：一切法离言自性。  
> 用 **1024 维无模型潜态流形（0 显存）** 替代三千字提示词扮演，让 AI 人格凭真实记忆自然显影。

---

## 安装

### 方式一：复制给你的 Agent（推荐，Desktop / Web 通用）

> 帮我把 https://github.com/ddt2501/dsh-arupa 装到我正在用的 DSH。先检查是否已有旧版 `dsh-doubao-memory`（如有，保留现有人格目录与手写文件原地升级）；装好后告诉我实际版本与 profile，重启由我自己操作。

### 方式二：一行命令安装（CLI `web` / `tui` profile）

```powershell
# 要求 Node >= 22.19.0 且 pnpm 在 PATH 中
dsh plugin --profile web add github:ddt2501/dsh-arupa
```

> **Desktop 桌面版**：独立 `dsh` CLI 不直接管理 Electron `desktop` profile。请在桌面端「插件 → 添加插件」填入仓库地址，或直接把上方提示词发给本机 Agent。

### 检查更新（通用只读，任意 Agent 适用）

```powershell
node RUNTIME/scripts/check-update.mjs --json
```

默认优先查询 GitHub Releases，失败或超时自动回退 Gitee；零外部依赖、纯只读、不改动人格记忆文件。完整升级清单与可复制的 Agent 升级提示词见 [docs/UPDATE.md](docs/UPDATE.md)。

### 装完 30 秒上手

1. 在 DSH 插件页启用 `doubao-memory/arupa`（兼容老版本 ID，零迁移成本）；
2. 打开设置页 → 展开「人格详细设定」→ 填称呼、名字、一句话定位并保存（自动生成 `IDENTITY/CORE.md`、`VAULT/` 初始种子并点亮 1024D 星环）；
3. 已有手写人格文件**不会被覆盖**；默认 `shadow` 伴跑，随时可热切 `active`。

---

## 核心原理

![无相 · Arupa V2.3 架构全景图](docs/arupa-architecture.png)

<p align="center">
  <img src="docs/arupa-v23-pulsar-card.png" alt="无相 · Arupa V2.3 脉冲星理念卡片" width="680"/>
</p>

| 维度 | 传统提示词扮演 | 无相 · Arupa V2.3（脉冲星 / Pulsar） |
|---|---|---|
| **前缀开销** | 2,500–4,000 字设定小作文 | **~130 字 `CORE.md` 静态核（`-95.9%`）** |
| **心境表示** | 每轮重写情绪散文 | **1024D 无模型流形 + 双势阱滞后 + Log-Euclidean Rank-8 度规（0 VRAM）** |
| **记忆关联** | 平面关键词 / 外挂向量库 | **SQLite v4 128B 1-bit TCM 情境复现 + 纯内存 `IDF²` Term-RI 语义桥（删改即忘）** |
| **主动开口** | 定时掷骰 / 盲目后台囤料 | **轮询无关 NHPP Cox + 双核 Hawkes + 衰减有效质量圆谐波 + 执念四态势阱** |
| **隐私与边界** | 黑盒打分 | **本地 SQLite + 白盒 Markdown，相层永不打分，`/dev` 一键静音** |

架构详解、实测数据与回滚指南 → [`docs/ARUPA-2.0-GUIDE.md`](docs/ARUPA-2.0-GUIDE.md)

---

## 文档

- **文档总目录**：[docs/INDEX.md](docs/INDEX.md)
- **设计哲学（涂抹书写版）**：[PHILOSOPHY.md](PHILOSOPHY.md)（[English](PHILOSOPHY.en.md)）
- **V2.2 总手册（星环 + 新星）**：[docs/ARUPA-2.0-GUIDE.md](docs/ARUPA-2.0-GUIDE.md)
- **V2.3 研究报告（脉冲星 / Pulsar · 含参考文献）**：[docs/RESEARCH-V2.3-PULSAR.md](docs/RESEARCH-V2.3-PULSAR.md)
- **V3.0 架构与先行研究（星炬 / Pharos）**：[架构蓝图](docs/PLAN-V3.0-PHAROS-ARCHITECTURE.md) · [先行研究](docs/RESEARCH-V3.0-PHAROS-PRELIMINARY.md) · [哲学与数学深研](docs/RESEARCH-V3.0-PHILOSOPHY-AND-MATH.md)
- **演化编年史与实验总账**：[编年史](docs/CHRONICLE.md) · [实验总账与负结果墓碑](docs/EXPERIMENTS-LEDGER.md)
- **更新日志**：[CHANGELOG.md](CHANGELOG.md)
- **专题参考**：[Wiki 元数据规范](docs/WikiMeta-Schema.md) · [隔离安装说明](docs/INSTALL-ISOLATION.md)
