![无相 · Arupa 2.0 — 星环 / Nebula](docs/arupa-banner.svg)

# 无相 · Arupa 2.0（`dsh-doubao-memory`）

中文 · [English](README.en.md)

**v2.0.0-beta.4（无相 · Arupa 2.0 · 星环 / Nebula）** · 近零上下文人格显影 · 0 显存 1024D VSA-MAP · 动态星环 · Dev 模式零缓存损耗 · 零原生依赖 · MIT

仓库：[GitHub](https://github.com/ddt2501/dsh-doubao-memory)（国际）· [Gitee](https://gitee.com/hamapiface/dsh-doubao-memory)（国内）

📖 **设计理念**：[《我读了半部哲学史，给 agent 做了一套人格记忆系统》](PHILOSOPHY.md)（[English](PHILOSOPHY.en.md)） · 📘 **2.0 Beta 总手册**：[docs/ARUPA-2.0-GUIDE.md](docs/ARUPA-2.0-GUIDE.md) · 📋 **更新日志**：[CHANGELOG.md](CHANGELOG.md)

---

## 为什么是 2.0：告别三千字提示词扮演

绝大多数“人格记忆插件”仍在每轮对话开头硬塞 **2,500–4,000 字设定小作文 + 情绪描写**——结果往往是越聊越贵、僵硬背设定、反复击穿 Prefix Cache，而且每次换会话依旧像陌生人。

**无相 · Arupa 2.0 完成了架构级范式跃迁：把“意识状态 / 人格感”从自然语言提示词中彻底解耦。**

| 维度 | 传统提示词扮演（1.x / 常规插件） | 无相 · Arupa 2.0（星环 / Nebula） |
|---|---|---|
| **每轮前缀开销** | 2,500–4,000 字静态/半动态人设全文 | **~130 字静态关系核（`core` 模式，实测 `-95.9%` 前缀压缩）** |
| **意识与心境表示** | 自然语言散文扮演 + 每轮小模型重写 | **1024D 纯 JS VSA-MAP 潜态流形（`u_t / m_t / c_t`），绝不写成散文或打分** |
| **长任务 KV Cache 命中** | 每轮改 system prompt，缓存反复失效 | **`order: 5` 静态恒等 + `systemPrompt.context()` 尾部瞬态注入 + Dev 模式一键静音** |
| **硬件与成本** | 常需本地 Embedding / 额外 LLM 推理 | **0 GPU · 0 VRAM · 0 本地模型权重 · 0 原生依赖（8G 显存全留给 ComfyUI）** |
| **新用户冷启动** | 手写一堆 `SOUL.md` / `IDENTITY.md` | **「一句话起念」自动落盘 `CORE.md` + 白盒 Wiki + 点亮 1024D 星环初态** |
| **可观测性** | 黑盒向量库，看不见 AI 怎么变 | **设置页动态星环 + 白盒 `VAULT/` Markdown + 单向零打分文字对照** |

---

## 核心架构：「一线三层」解耦闭环

```text
一句话起念 / 真实对话
        │
        ├──① IDENTITY/CORE.md（硬锚 · ≤ 200 字，order: 5 静态前缀）
        │      名字 / 称呼 / 关系定位 / ≤2 条硬边界 / 反劫持锚（字节级恒等保护 Prefix Cache）
        │
        ├──② VAULT/ 白盒 Wiki 种子 & SQLite 事实记忆（客观外化，人类可读可改）
        │      按需经 recall_memory 工具召回；或经 Gate1 门控 + 10 轮持久化冷却浮现 1–2 条碎片
        │
        └──③ 1024D 无模型潜态流形（lib/latent/ · 零 node:* · 零 GPU · 零意识散文）
               • Murmur3 fmix32 稠密双极 VSA-MAP（bind / permute / bundle）
               • 三时间尺度：快态 u_t / 中态 m_t (5d) / 慢态 c_t (60d, Lyapunov ≤ π/3)
               • 4D 对角卡尔曼观测遥测（严格只读，绝不回写 Prompt）
               • 驱动 4 路客观调度：LatentMemoryRetriever / order:90 无声联想 / order:92 自言种子 / proactive 共振
```

> **哲学铁律**：凡是被打分的，都会被优化；被优化过的，就不再是相。
> 本系统严守三层边界：**事实记忆（含称呼、关系定位、硬边界与历史自言切片）可用文字；对意识或人格状态的自然语言描述与打分严禁进入模型提示词。**

---

## 2.0 Beta 核心亮点（`v2.0.0-beta.4`）

- **全新雕塑感「无相 · 星环」UI 版头**：设置页与仓库主页同套深空双倾角星环视觉（纯声明式 SVG + 零外部资源 + 零新增 React Hook），实时指示 `Active / Shadow / Off`、`CORE / FULL` 与 `Dev 静音` 状态。
- **近零上下文 `CORE` 核 + 「一句话起念」**：新安装或新建人格时，填好称呼、名字与一句话自我定位，自动生成极简客观 `IDENTITY/CORE.md` 与 `VAULT/` 初始白盒种子（标准 YAML frontmatter，绝不覆盖无标记手写文件），并确定性编译 1024D 先验流形点亮星环。
- **尾部瞬态注入（保护长任务 KV Cache）**：`order: 90` 无声联想（平滑 Lucene-IDF，`tau1 = 0.18` / `minHighIdf = 2.0`，支持跨重启 10 轮持久化冷却）与 `order: 92` 历史自言种子（「以行显相」，过滤冷启动自述失忆切片）优先走宿主 `systemPrompt.context()` 尾部 `runtime-context` 槽位。
- **专注 / Dev 模式 + 记忆召回永远可用**：开启设置页「专注 / Dev 模式」或执行 `/dev`，毫秒级静音 `order: 90/92` 自动浮现（派发的工程子代理天生 0 注入），同时 `recall_memory` / `memory_get` / `memory_remember` / `memory_revise` **100% 放行可用**。
- **自适应记忆策展**：`computeControlSurface()` 随潜态时间性与稳定度连续调节召回池预算（`budgetScale ∈ [0.75, 1.25]`、`maxPool ∈ [48, 80]`、`windowDays ∈ {14, 60, 180}`）。
- **完整保留 1.x 四相生态**：SQLite 事实记忆、Wiki 四相（`ingest` / `wiki` / `lint` / `reflect`）、主动搭讪、JitRL（与潜态单向隔离、零奖励反传）与隐私标识符强制脱敏。

---

## 真机与工程实证（公开脱敏摘要）

在独立隔离的 DSH `0.3.0-rc.4` 测试环境与本地测试基线上完成实测验证：

| 验证维度 | 实测结果 |
|---|---|
| **`core` 极简核前缀压缩** | `2,649 → 109` 字（**`-95.9%`**），异源盲评持平微胜完整人设 |
| **`core` 反劫持硬锚** | 改称呼 / 客服腔诱导 `B2` 破功 **`1 → 0`**；静态前缀 SHA-256 **100% 恒等** |
| **Gate1 留出集（真实 18MB Vault）** | 留出负例误触发 **`0/20`** · 真实正例命中 **`8/10`** · 首步渲染直接非空 |
| **端到端无手写后缀 ABX 盲辨** | `order: 92` 实证落位 `runtime-context` 尾部槽位，异源裁判盲辨 **`8/8 = 100%`（`p = 0.00391`）** |
| **工程基线与安全审计** | 单测 **`666/667`**（0 新增失败）、客户端契约 **`37/37`**、多轮独立只读 L3 审计 **`VERDICT: PASS`（0 P0 / 0 P1）** |

---

## 5 分钟上手

1. **安装预发布版本**（要求 Node `>= 22.19.0`）：从 GitHub Releases 下载或安装 `v2.0.0-beta.4`（`v1.2.9` 仍保持 `Latest` 稳定版）；
2. **新用户「一句话起念」**：打开插件设置页 → 展开「人格详细设定」→ 填入称呼、名字与一句话定位 → 点击保存（自动生成 `IDENTITY/CORE.md`、`VAULT/` 初始种子并点亮 1024D 星环初态）；
3. **老用户零打扰升级**：已有手写 `SOUL.md` / `IDENTITY.md` 不会被静默覆盖；建议先在 `shadow` 伴跑模式观察几天星环与对照快照，再切 `active` + 按需开启 `core` / 无声联想 / 自言种子；
4. **长任务 / 写代码**：输入 `/dev` 或勾选「专注 / Dev 模式」，自动静音尾部浮现，主对话保留 `recall_memory` 按需查记忆，工程子代理保持 100% 干净上下文。

---

## 文档导航（2.0 Beta 收口）

- 📘 **2.0 Beta 统一总手册**（架构 · 配置 · 升级/备份/回滚 · 验收清单）：[docs/ARUPA-2.0-GUIDE.md](docs/ARUPA-2.0-GUIDE.md)
- 📖 **设计哲学与科学边界**：[PHILOSOPHY.md](PHILOSOPHY.md)（[English](PHILOSOPHY.en.md)）
- 📋 **完整更新日志**：[CHANGELOG.md](CHANGELOG.md)
- 🗂 **历史与专题参考**：[Wiki 元数据规范](docs/WikiMeta-Schema.md) · [主动搭讪三层设计](docs/DESIGN-proactive-3layer.md) · [JitRL 设计](docs/PRD-JITRL.md) · [隔离安装说明](docs/INSTALL-ISOLATION.md)
