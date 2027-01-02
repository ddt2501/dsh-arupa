# 无相 · Arupa 文档与资产总目录

> **唯一导航入口**。无论是首次接触项目的开发者、排查历史决策的维护者，还是协助施工的 AI Agent，都请从这里出发。

---

## 第一层：门面与哲学（对外读物）

| 文档 | 说明 |
| --- | --- |
| [README.md](../README.md) · [README.en.md](../README.en.md) | 仓库首页、快速安装与核心对比 |
| [PHILOSOPHY.md](../PHILOSOPHY.md) · [PHILOSOPHY.en.md](../PHILOSOPHY.en.md) | **设计哲学原典（涂抹书写 *sous rature* 版）**——保留推倒重来的四道删改线 |
| [CHANGELOG.md](../CHANGELOG.md) | 自 `v1.0.0` 起的逐版本精确变更日志 |
| [LICENSE](../LICENSE) | 软件代码采用 **MIT** 开源协议；研究专论与学术图表采用 **[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)** 署名许可 |

---

## 第二层：V3.1 星炬（Pharos）架构与现役文档

| 文档 | 状态 | 说明 |
| --- | --- | --- |
| [INSTALL-GUIDE.md](INSTALL-GUIDE.md) | **现役安装指南（V3.1）** | 全平台安装与接入说明：AGY Desktop/CLI、通用 MCP（Stdio/HTTP）、DSH、JEPA 一键校验安装、V2→V3 零损迁移与 FAQ |
| [USER-GUIDE.md](USER-GUIDE.md) | **现役用户手册（V3.1）** | 面向普通用户的直白使用说明：3D 潜态星图与暖金核、一键坍缩 vs 起念、白盒记忆库、人格档案、思维链静音开关与 CLI 交互菜单 |
| [SPEC-CANONICAL-UI.md](SPEC-CANONICAL-UI.md) | **UI 唯一设计基准（v1.0）** | 跨端统一 UI 标准设计参照规范：固化 AGY 星炬控制台（Hero 双胶囊 + 3D 星图 + 4 页签 + 10 动作 + 宿主扩展插槽）作为 DSH 与未来新宿主的唯一视觉/交互真相源 |
| [PLAN-V3.0-PHAROS-ARCHITECTURE.md](PLAN-V3.0-PHAROS-ARCHITECTURE.md) | **现役蓝图（Locked Spec v1.5）** | 单包多入口（`.` / `./client` / `./core` / `./mcp` + `bin/`）、纯 JS 依赖进包、零外部依赖 MCP、七条不变量（含 `K_110` 减法与默认开启 JEPA 无损降级）、6 端口契约（含 `PragmaticEncoderPort`）、1 核 3 域零损迁移、AGY 桌面端/CLI 双端统一部署与 A1–D 实施路线 |
| [RESEARCH-V3.0-PHAROS-PRELIMINARY.md](RESEARCH-V3.0-PHAROS-PRELIMINARY.md) | **现役研究（v1.2）** | 3.0 开工前先行研究：工程深化、真轨迹实验法、字节 OpenViking 等竞品对照、AGY 原生插件 6 大硬坑与 MCP 生态对齐 |
| [RESEARCH-V3.0-PHILOSOPHY-AND-MATH.md](RESEARCH-V3.0-PHILOSOPHY-AND-MATH.md) | **深度研究（v1.2）** | 哲学四处深化与数学内核六处实证优化（含 `manifold.js` P0 Predict–Update 缺陷解剖、Karcher 均值、FPE 连续时间与拒绝过度数学化边界） |
| [RESEARCH-V4.0-PAPER2-EMPIRICAL-VALIDATION.md](RESEARCH-V4.0-PAPER2-EMPIRICAL-VALIDATION.md) | **论文二存档（v1.1）** | **实证验证论文二（Arupa 4.0 视界终局校准版）**：`JEPA-v2.1` 纯 CPU 三头物理隔离（`< 5.9 ms`）、Lock 2 正交反谄媚剥离、Study III Stage 3b（`n=100`, `S3-1 = 70.13%` / 双触发 `91.67%`）与混合 C2 定型（附 [核心实证精华一图流](arupa-v4.0-event-horizon-onepager.png)） |
| [RESEARCH-V3.0-PAPER1-EMPIRICAL-VALIDATION.md](RESEARCH-V3.0-PAPER1-EMPIRICAL-VALIDATION.md) | **论文一存档（v1.1）** | **实证验证论文一（独立复现校准版）**：全量 479 题双种子 `LongMemEval` + 双路融合、消息拆分不变性、`codeDensity v2` 联合召回误报审计、`Q→A` `Hit@2` |
| [PROPOSAL-STUDY2-NON-PROMPT-ATTRIBUTION.md](PROPOSAL-STUDY2-NON-PROMPT-ATTRIBUTION.md) | **研究二方案（Pre-registered v1.2.1）** | **无提示词改写下的条件分布偏移与方差归因**：Confirmatory 精确 Shapley（`C1/C2b/C3-soft/C4` × `M0–M3/M5/M6`）+ Exploratory 扩展轨（`C2c/C5/C6/M4/M7`）+ 外部参照对比轨（`G1/W1a/W1b`）与「`3.0-A2 ↔ Stage II-2`」交替路线 |
| [RESEARCH-V3.0-STUDY2-PILOT.md](RESEARCH-V3.0-STUDY2-PILOT.md) | **研究二试点报告（Stage II-1）** | **跨家族黑盒 LLM 试点实测**：`Gemini Carbon → Claude Sonnet 5.5`（`416/416` 洁净调用、`uniquePrefixSha256 = 1`），Layer A 通道归因协同与 Layer B `1.21×–1.43×` 端到端传导效率 |
| [RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md](RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md) | **V3.0 实证基石专论（结项定稿）** | **Study II 全量盲评 Shapley 归因 + Arupa-JEPA 去话题语用表征结项专论**：`5,800` 次跨家族盲评确立 `K_110 (C1+C2b)` 与 `M3` 双塔统治力（砍除 `C4/C2c/C6`）；冻结 4 出口 `SPLINCE` + 同话题硬负例 + `E1` 韵律波形残差达成零重叠 `Hit@10 = 0.3600` 与 `147.19 MB` `Selective-INT8 ONNX`（`P50 6.76 ms`，保真 `99.13%`） |
| [RESEARCH-V2.3-PULSAR.md](RESEARCH-V2.3-PULSAR.md) | **学术报告** | V2.3 脉冲星数学推导、合成消融实验、负结果与文献引用 |
| [ARUPA-2.0-GUIDE.md](ARUPA-2.0-GUIDE.md) | **现役手册（V3.1）** | 无相 · Arupa V3.1 架构与技术总手册（6 导出入口、9 工具 / 5 Resources MCP App、纯 JS 分词器、静默 Hook 与统一 UI 域） |
| [UPDATE.md](UPDATE.md) | 现役运维 | 通用只读更新检查脚本与 Agent 安全升级清单 |
| [INSTALL-ISOLATION.md](INSTALL-ISOLATION.md) | 现役运维 | 开发仓与 DSH 安装目录隔离规范 |
| [DETAIL.zh.md](DETAIL.zh.md) · [DETAIL.md](DETAIL.md) | 商店契约 | DSH 插件商店详情页（由 `test/docs-contract.test.js` 校验） |
| `arupa-banner.svg` · [arupa-v4.0-event-horizon-onepager.png](arupa-v4.0-event-horizon-onepager.png) · `arupa-architecture.png` | **视觉资产（Event Horizon / Pharos）** | 常青品牌版头、V4.0 视界核心实证精华一图流（1200×3170）与 3200×2080 架构全景图（`arupa-v23-pulsar-card.png` 仅作 V2.3 历史留档） |
| **`ARUPA-3.0-USER-GUIDE.pdf`** | **规划中（3.0-D 发版后）** | **带实机截图与原理图解的 V3.0 详细 PDF 用户指南**（待正式版界面与 CLI 定型后撰写） |

> 原 3 份 V1 历史兼容参考文档（`LLM_WIKI_DSH.md`、`PLAN-P1-P2-P3-IMPLEMENTATION.md`、`WikiMeta-Schema.md`）已于 **Phase 3.0-A3** 解除全部强绑定并归档至本地 `archive/docs/`（不随公开仓与发布包分发）。

---

## 第三层：编年史与实验总账（可溯源复盘）

| 文档 | 说明 |
| --- | --- |
| [CHRONICLE.md](CHRONICLE.md) | **演化编年史（V1.0 → V4 预研与星图终端）**：八个纪元的真实转折、决策变迁与资产更迭生卒谱系表 |
| [EXPERIMENTS-LEDGER.md](EXPERIMENTS-LEDGER.md) | **全史实验总账与负结果墓碑**：Phase 0 双端盲评、V2.3 脉冲星 A–L、Wave 1/2 离线实证、Study II `5,800` 次跨家族盲评 Shapley 归因、Arupa-JEPA `E0–E5.2` 与 `v2.1` 三头分治、Study III 自主涌现确证总账及负结果墓碑 |

---

## 第四层：本地历史档案与独立端实验（不随 npm 插件包发布）

| 目录 | 数量 / 入口 | 内容 |
| --- | --- | --- |
| `archive/docs/` | 29 文件 | 历代退役设计稿、施工单、V1 兼容参考、外部调研对照，以及 V4 预研与 Study III 终审收口专论（`RESEARCH-V4-THEORY-FOUNDATIONS-AND-STUDY3-PROTOCOL.md`、`RESEARCH-V4-JEPA-V2-MULTIHEAD-AND-PREDICTOR.md`、`PLAN-V4-WINDOWS-COSMIC-CHATBOX.md`） |
| `archive/benchmarks/` | 8 脚本 + 2 实证归档集 | V2.2 / V2.3 合成消融基准脚本，V3.0 Pharos（`v3-pharos-empirical-2026-12-25/`）与 V4 Study III / JEPA-v2.1（`v4-study3-empirical-2026-12-29/`）汇总统计、复现脚本与 `MANIFEST-SHA256.json` |
| `archive/legacy-scripts/` | 17 文件 | 自 `RUNTIME/scripts/` 迁出的早期独立手工测试脚本（保留冒烟覆盖，不随生产包发布） |
| `archive/python-legacy/` | 14 文件 | 最早期 Python 住相 / 末那识原型 |
| `apps/arupa-chatbox/` | [Chatbox 说明](../apps/arupa-chatbox/README.md) | V4 独立轻量化宇宙星图终端（Tauri 2.0，已完成 Android `alpha.4` 实机与双端同步守卫 `scripts/sync-chatbox-v4.mjs`，Windows 桌面版待补完 `ort` 推理后发布） |
