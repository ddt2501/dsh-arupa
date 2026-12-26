# 外部技术参考：孙俊涵团队 JEPA 开源项目 × Arupa 可复用模块对照

- **文档类型**：外部开源竞品调研与模块映射参考；其中上游结果均来自对应仓库或论文，不代表 Arupa 已复现或采用。
- **所在分支**：`v3-pharos`
- **基线快照**：2026-12-25（CST）。表内提交 SHA 为快照时点值；后续以仓库最新状态为准。
- **适用范围**：仅供离线 JEPA 编码器训练、表征坍缩诊断、检索槽位对齐审计与离线产物归档参考。Arupa 运行时人格内核边界不变：纯 CPU、零 GPU、训练权重不进入运行时内核、潜态数值不写入提示词。

---

## 1. 跟踪对象与快照现状

| 来源 | 论文 | 官方仓库 | 快照状态 |
| --- | --- | --- | --- |
| **SADL**：表征坍缩的供需几何 | arXiv:2611.21596 | [zju3dv/SADL](https://github.com/zju3dv/SADL) | 官方 PyTorch 代码与 HF 模型；main 快照 `193a506`（2026-12-18） |
| **INTACT-JEPA**：无搜索世界模型 | arXiv:2607.26056 | [zju3dv/INTACT-JEPA](https://github.com/zju3dv/INTACT-JEPA) | main 快照 `69f8a2e9`；论文权重托管于 HF `INTACT-JEPA/INTACT`，仓库附复现契约文档 |
| **INTACT-Zero**：真机演示仓 | 暂无独立论文 | [RoboParty/INTACT-Zero](https://github.com/RoboParty/INTACT-Zero) | 以 demo 视频与素材为主；完整训练代码与权重尚未公开 |

> 民间复刻 `open_solved_jepa`、`Roll-JEPA` 非官方仓库，不在本参考范围内；若后续出现关键机制实现，再单独评估。

### 一句话结论

对 Arupa 最有借鉴价值的是两处：

1. **SADL 的供需不对称正则与坍缩诊断口径**——作为离线 JEPA 编码器训练的对照正则与审计指标候选；只借数学形式与诊断思路，不引入上游训练权重。
2. **INTACT-JEPA 的复现契约与历史槽位对齐修复**——可套用到 Arupa 离线 JEPA / SPLINCE / INT8 量化产物归档，并辅助审计 `C2b` 原声正例的 Q→A 槽位配对。

动作策略、视觉-动作世界模型本体、PyTorch/GPU 训练流程均不移植；端侧红线不变（纯 CPU、`147.19 MB` Selective-INT8 ONNX、P50 `6.76 ms`、零本地权重进入人格内核）。

---

## 2. SADL（arXiv:2611.21596）——表征坍缩的供需几何

### 2.1 机制（转述自官方仓库与论文）

SADL 不改动架构、不增加可训练参数，仅含一个超参 `λ_S`（默认 `0.01`），在原有目标上叠加一个**单侧 Supply Regularizer**；停梯度使修正只作用于编码器 `H`：

- **需求容量**（从端点 `Z` 读取 detached 的 `q`）：`q = sqrt(q_reg · q_exc)`；`q_reg` 随需求正则满足程度上升，`q_exc` 度量 `Z` 的样本差异。
- **供给容量**（编码器 `H` 侧）：`k = min(k_exc, k_tr)`；`k_exc` 是 `H` 样本差异的能量与离散度，`k_tr` 是这些差异经正则化典型相关到达 `Z` 的比例。
- **惩罚项**：`S = [log(q+ε) − log(k+ε)]²₊`；供给满足需求时惩罚为 0。

关键直觉：投影层输出“看起来被约束”并不代表编码器没有坍缩。BatchNorm 减去均值后，沿共享方向移动 `H` 不会改变 `Z`，需求正则与任务损失在该方向上梯度为零，差异会继续缩小直到坍缩；SADL 只在 `k < q` 时直接纠编码器。

### 2.2 上游报告结果（机器人世界模型域，不可外推到对话表征）

- 十颗随机种子坍缩率 `50% → 0%`；epoch 1 编码器有效秩为基线的 `3.4–6.4×`。
- 已近坍缩的 checkpoint 用 `λ_S = 0.01` 续训一个 epoch，控制成功率 `18.9% → 68.3%`（救援能力）。
- 在 ImageNet-100 上作为标准自监督目标的补充：VICReg `+8.4`、BYOL `+4.9` 个在线线性精度点。
- 快照期合并记录中，与本项目相关的两条修复：有效秩与方差日志补齐（spectral diagnostics）；Direct planner 滚动中每个 latent 配对自己的 action（rollout alignment）。

### 2.3 对 Arupa 的可复用点

| 外部概念 | Arupa 候选对接 | 落地层 | 明确不做 |
| --- | --- | --- | --- |
| 供需不对称编码器正则 | 与现有 `Subspace-SIGReg`（`λ_sig = 0.01`）并排做离线消融对照 | 离线 JEPA 编码器训练 | 不直接替换 SIGReg；不把损失项或训练权重放入运行时内核 |
| 有效秩、多随机种子坍缩率、样本差异能量占比 | 纳入 E5 训练审计表，比单看余弦保真更早发现白化 | 表征诊断与 `EXPERIMENTS-LEDGER` 台账 | 诊断数值只用于离线审计，不序列化为提示词或人格评分 |

**边界**：SADL 服务的是机器人世界模型隐状态（PushT / Cube / Reacher / TwoRoom 等任务），损失目标空间不可照搬；仅借鉴数学形式、正则思路与诊断协议。

---

## 3. INTACT-JEPA（arXiv:2607.26056）——意图到动作 + 复现契约

### 3.1 与语用匹配思路相近的机制要点

- 单一 Predictor 输入语法：`x_t(m_t) = [z_t, m_t, z_t⊙m_t, A(a_{t-1})]`；`m_t` 取 local（`z_{t+1} − z_t`）或 goal（`sg(z_g) − z_t`）两种取值，共享同一个 predictor。
- 不强制 local / goal endpoint 逐点相等，而是在固定状态下按诱导出的专家动作律建立**条件动作等价类**；对小预测误差更鲁棒，减轻闭环 drift。这与 Arupa-JEPA“匹配接话策略与节律、而非词面表层”的语用召回在思想上同构，但动作律本身不可移植。
- 因果续接历史：采样起点 `t` 只输入 `rows[t-5:t]`，仅在 episode 起点做 raw-zero 左填充，之后持续移入控制器实际执行的动作；`row[t]` 与目标动作不作为 actor 输入。快照 `69f8a2e9` 修复了 previous-action 被重复写入历史缓冲的错位问题。

### 3.2 复现契约字段（来源：`docs/REPRODUCIBILITY.md`）

每个上报结果必须登记的身份字段：

- 任务与数据集标识；数据集修订、拆分与 episode 子集哈希。
- 训练目标与全部损失权重；模型架构与参数共享方式。
- 优化器、学习率、batch size、精度、epoch。
- 训练种子与 checkpoint SHA-256。
- 推理接口与 planner 超参；评估器版本、评估种子与 episode 数。
- 软件修订与环境锁文件哈希。

发布门禁要点：目标与梯度路由与论文一致；种子 / episode 数与 manifest 一致；模型哈希与每个结果行对应；不含内部路径、主机、令牌或私有数据 URI；第三方许可允许再分发；干净环境用文档依赖复跑；汇总表可从机读逐 episode 结果重新生成；权重下载器固定版本并校验归档校验和与解压后 checkpoint 哈希。

### 3.3 对 Arupa 的可复用点

| 外部概念 | Arupa 候选对接 | 落地层 | 明确不做 |
| --- | --- | --- | --- |
| 历史槽位 / 动作错位对齐修复 | 离线审计 `C2b` 原声正例召回中，历史语境与示范句是否一一对应，避免错槽配入不相关台词 | E5 语用召回离线评测 | 不在运行时新增硬编码规则或提示词禁令 |
| 复现契约身份字段 | 将数据集哈希、训练种子、checkpoint SHA-256、环境锁、评估器版本、逐 episode 机读结果补进实验台账 | E5.1 / E5.2 训练、SPLINCE 斜投影、Selective-INT8 ONNX 量化产物归档 | 不记录私有路径、主机标识或平台 ID |

**边界**：动作策略、轨迹规划、视觉-动作世界模型本体、PyTorch/GPU 训练流程均不进入 Arupa 对话记忆内核。

---

## 4. INTACT-Zero（RoboParty）

当前为真机演示仓，以 demo 视频与素材为主，完整训练代码与权重尚未公开，暂不纳入机制对照。若后续公开关键实现、权重或评测协议，再按第 2、3 节同样的“可复用点 / 边界”结构补充评估。

---

## 5. 采用纪律

1. **先离线消融，后架构决策**：任何来自上游的正则、诊断或槽位检查，先在离线编码器与检索评测中对照基线，通过预登记指标与负结果记录后再考虑进入生产蓝图。
2. **域隔离**：机器人视觉-动作世界模型与 Arupa 纯文本对话语用表征属于不同任务空间；只迁移数学结构、诊断协议与归档契约，不迁移策略网络、轨迹目标空间或训练权重。
3. **运行时红线不变**：运行时人格内核保持纯 CPU、零 GPU、零第三方运行时依赖；离线训练产物仅作为侧路检索编码器或诊断材料，潜态与表征数值不暴露到 UI、手记或外部模型提示词。
4. **结果归属**：本文件引用的上游指标与结论以原始仓库 / 论文为准；Arupa 侧复现结果另行记入 `EXPERIMENTS-LEDGER.md`，不与上游数字混写。

---

## 6. 来源（检索日期：2026-12-25 CST）

- SADL 仓库：<https://github.com/zju3dv/SADL>（README 与训练代码）
- SADL 论文：<https://arxiv.org/abs/2611.21596>
- INTACT-JEPA 仓库：<https://github.com/zju3dv/INTACT-JEPA>（`README_CN.md`、`docs/REPRODUCIBILITY.md`）
- INTACT 论文：<https://arxiv.org/abs/2607.26056>
- INTACT-Zero 演示仓：<https://github.com/RoboParty/INTACT-Zero>
- Arupa 侧内部参照：[`RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md`](RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md)（`v3-pharos` 分支，E5.1 / E5.2、SPLINCE、Subspace-SIGReg、Selective-INT8 ONNX 等组件口径来源）
