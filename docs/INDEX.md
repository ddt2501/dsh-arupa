# 无相 · Arupa 文档与资产总目录

> **唯一导航入口**。无论是首次接触项目的开发者、排查历史决策的维护者，还是协助施工的 AI Agent，都请从这里出发。

---

## 第一层：门面与哲学（对外读物）

| 文档 | 说明 |
| --- | --- |
| [README.md](../README.md) · [README.en.md](../README.en.md) | 仓库首页、快速安装与核心对比 |
| [PHILOSOPHY.md](../PHILOSOPHY.md) · [PHILOSOPHY.en.md](../PHILOSOPHY.en.md) | **设计哲学原典（涂抹书写 *sous rature* 版）**——保留推倒重来的四道删改线 |
| [CHANGELOG.md](../CHANGELOG.md) | 自 `v1.0.0` 起的逐版本精确变更日志 |
| [LICENSE](../LICENSE) | MIT 开源协议 |

---

## 第二层：V3.0 星炬（Pharos）架构与现役文档

| 文档 | 状态 | 说明 |
| --- | --- | --- |
| [PLAN-V3.0-PHAROS-ARCHITECTURE.md](PLAN-V3.0-PHAROS-ARCHITECTURE.md) | **现役蓝图（Locked Spec v1.3）** | 一核多壳（`@arupa/core` / `dsh` / `mcp` / `agy`）、七条不变量（含观测者效应与渠道无关节律）、5 端口契约、1 核 3 域零损迁移、旧资产清算台账与 A1–D 实施路线 |
| [RESEARCH-V3.0-PHAROS-PRELIMINARY.md](RESEARCH-V3.0-PHAROS-PRELIMINARY.md) | **现役研究（v1.2）** | 3.0 开工前先行研究：工程深化、真轨迹实验法、字节 OpenViking 等竞品对照、AGY 原生插件 6 大硬坑与 MCP 生态对齐 |
| [RESEARCH-V3.0-PHILOSOPHY-AND-MATH.md](RESEARCH-V3.0-PHILOSOPHY-AND-MATH.md) | **深度研究（v1.2）** | 哲学四处深化与数学内核六处实证优化（含 `manifold.js` P0 Predict–Update 缺陷解剖、Karcher 均值、FPE 连续时间与拒绝过度数学化边界） |
| [RESEARCH-V3.0-PAPER1-EMPIRICAL-VALIDATION.md](RESEARCH-V3.0-PAPER1-EMPIRICAL-VALIDATION.md) | **论文一存档（v1.1）** | **实证验证论文一（独立复现校准版）**：全量 479 题双种子 `LongMemEval` + 双路融合、消息拆分不变性、`codeDensity v2` 联合召回误报审计、`Q→A` `Hit@2` |
| [PROPOSAL-STUDY2-NON-PROMPT-ATTRIBUTION.md](PROPOSAL-STUDY2-NON-PROMPT-ATTRIBUTION.md) | **研究二方案（Pre-registered v1.2）** | **无提示词改写下的条件分布偏移与方差归因**：Confirmatory 精确 `2⁴` Shapley（`C1/C2b/C3-soft/C4` × `M0–M3/M5/M6`）+ Exploratory 扩展轨（`C2c/C5/C6/M4/M7`）+ 外部参照对比轨（`G1/W1a/W1b`）与「`3.0-A2 ↔ Stage II-2`」交替路线 |
| [RESEARCH-V3.0-STUDY2-PILOT.md](RESEARCH-V3.0-STUDY2-PILOT.md) | **研究二试点报告（Stage II-1）** | **跨家族黑盒 LLM 试点实测**：`Gemini Carbon → Claude Sonnet 5.5`（`416/416` 洁净调用、`uniquePrefixSha256 = 1`），Layer A 通道归因协同与 Layer B `1.21×–1.43×` 端到端传导效率 |
| [RESEARCH-V2.3-PULSAR.md](RESEARCH-V2.3-PULSAR.md) | **学术报告** | V2.3 脉冲星数学推导、合成消融实验、负结果与文献引用 |
| [ARUPA-2.0-GUIDE.md](ARUPA-2.0-GUIDE.md) | 待 3.0-D 升级 | 现役用户使用手册（V2.2/V2.3 基线） |
| [UPDATE.md](UPDATE.md) | 现役运维 | 通用只读更新检查脚本与 Agent 安全升级清单 |
| [INSTALL-ISOLATION.md](INSTALL-ISOLATION.md) | 现役运维 | 开发仓与 DSH 安装目录隔离规范 |
| [DETAIL.zh.md](DETAIL.zh.md) · [DETAIL.md](DETAIL.md) | 商店契约 | DSH 插件商店详情页（由 `test/docs-contract.test.js` 校验） |
| `arupa-banner.svg` · `arupa-architecture.png` · `arupa-v23-pulsar-card.png` | 视觉资产 | 现役品牌版头、架构全景图与理念卡片（3.0-D 按 7 面同步规范重渲染） |
| **`ARUPA-3.0-USER-GUIDE.pdf`** | **规划中（3.0-D 发版后）** | **带实机截图与原理图解的 V3.0 详细 PDF 用户指南**（待正式版界面与 CLI 定型后撰写） |

### 暂留的 V1 历史兼容参考（受 `RUNTIME/prompts/` 与单测强绑定）

> 以下 3 份文档已加「V1 历史兼容参考」横幅，待 **Phase 3.0-A3 / 3.0-B** 完成 1 核 3 域与新 prompt 迁移后统一移入 `archive/docs/`：

- [LLM_WIKI_DSH.md](LLM_WIKI_DSH.md)
- [PLAN-P1-P2-P3-IMPLEMENTATION.md](PLAN-P1-P2-P3-IMPLEMENTATION.md)
- [WikiMeta-Schema.md](WikiMeta-Schema.md)

---

## 第三层：编年史与实验总账（可溯源复盘）

| 文档 | 说明 |
| --- | --- |
| [CHRONICLE.md](CHRONICLE.md) | **演化编年史（V1.0 → V3.0 星炬）**：七个纪元的真实转折、决策变迁与资产更迭生卒谱系表 |
| [EXPERIMENTS-LEDGER.md](EXPERIMENTS-LEDGER.md) | **全史实验总账与负结果墓碑**：Phase 0 双端盲评、V2.3 脉冲星 A–L/审稿补测、真实会话只读校准摘要、6 项负结果墓碑与 V3.0 预登记待测队列 |

---

## 第四层：本地历史档案（`archive/`，不进发布包）

| 目录 | 数量 | 内容 |
| --- | ---: | --- |
| `archive/docs/` | 19 文件 | 历代退役设计稿、施工单与内部研发复盘（含 `REFERENCE-V2.3-PULSAR-EXPERIMENTS-AND-LESSONS.md`、`PLAN-V2.2-IMPULSE-AND-OBSESSION.md`、`PRD-JITRL.md`、`plugin-phases.md` 等） |
| `archive/benchmarks/` | 8 文件 | V2.2 / V2.3 全部离线可复现合成消融基准脚本（索引见 [EXPERIMENTS-LEDGER.md](EXPERIMENTS-LEDGER.md) §6） |
| `archive/legacy-scripts/` | 17 文件 | 自 `RUNTIME/scripts/` 迁出的早期独立手工测试脚本（保留冒烟覆盖，不随生产包发布） |
| `archive/python-legacy/` | 14 文件 | 最早期 Python 住相 / 末那识原型 |
