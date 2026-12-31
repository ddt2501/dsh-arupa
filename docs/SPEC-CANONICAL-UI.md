# 无相 · Arupa 跨端统一 UI 标准设计参照规范（Canonical UI Reference Spec v1.3）

> **规范版本**：`1.3.0`（代号：视界 / Event Horizon）  
> **机读契约**：[lib/ui/canonical-contract.js](../lib/ui/canonical-contract.js)（`CANONICAL_UI_CONTRACT`）  
> **现役基准实现**：[shared-presenter.js](../lib/ui/shared-presenter.js) · [dashboard-html.js](../lib/ui/dashboard-html.js) · [view-model.js](../lib/ui/view-model.js) · [runtime-config.js](../lib/ui/runtime-config.js) · [cli-menu.js](../lib/ui/cli-menu.js)  
> **定位**：以当前已在 AGY Desktop、`arupa ui` 与 Android Cosmic Chatbox 实机定稿的黑洞视界观星台作为**全端唯一标准视觉与交互基准**；DSH（`lib/client.js`）、IDE/Webview 插件与独立桌面壳均在本规范之上统一适配。

---

## 1. 定位与统一架构原则（「90% 同源标准骨架 + 10% 宿主能力插槽」）

1. **单一真相源**：所有图形宿主共享同一套 **Hero 版头 + 3D 潜态星图 + 4 页签信息架构 + ViewModel 数据契约 + 12 项标准动作**，避免不同宿主各自演化出割裂的操作习惯与术语。
2. **面向普通用户去黑话**：用直白汉语表达状态（如「活跃陪伴 / 静默观测 / 已静止」「核心钉住 / 鲜活活跃 / 正在淡出 / 已归档」），不堆砌哲学与数学行话，也不暴露任何内部数值评分、`psi` 或原始 1024D 向量。
3. **安全与脱敏红线**：
   - 零外网请求、零外部 CDN/字体依赖、零 `innerHTML` 写入（DOM 节点一律 `createElement` / `textContent` 安全构造）；
   - ViewModel 体积严格 `< 150 KB`，零宿主机绝对路径泄漏；
   - 严格遵守 `TurnGate` 权限隔离（`owner` 全读写、`readonly` 仅读白盒且禁用潜态观测与一切写入、`peer_bot` / 非法角色 fail-closed）。
4. **宿主专属能力只走插槽**：仅把宿主独有的能力（如 AGY 的 `updateModelContext` 与 `showHookInjection` 诊断开关、DSH 的 `configForms` 三相调度与主动搭讪模型路由）收拢在扩展插槽内，绝不破坏主骨架一致性。

---

## 2. 标准视觉 Token 与布局尺度

### 2.1 双主题 CSS 变量基线与宿主桥接

| 语义角色 | 标准变量 | 深色基准 (`dark`) | 浅色基准 (`light`) | MCP App 变量映射 | DSH 主题变量桥接建议 |
| --- | --- | --- | --- | --- | --- |
| 主背景 | `--bg-primary` | `#0c111a` | `#f7f8fb` | `--color-background-primary` | `--dsw-alias-bg-layer-1` |
| 次级面板 | `--bg-secondary` | `#131a26` | `#ffffff` | `--color-background-secondary` | `--dsw-alias-bg-layer-2` |
| 控件/输入底 | `--bg-tertiary` | `#1a2333` | `#eef2f7` | `--color-background-tertiary` | `--dsw-alias-bg-layer-3` |
| 主文字 | `--fg-primary` | `#e6edf5` | `#111827` | `--color-text-primary` | `--dsw-alias-label-primary` |
| 次文字 | `--fg-secondary` | `#93a4bc` | `#4b5563` | `--color-text-secondary` | `--dsw-alias-label-secondary` |
| 弱提示文字 | `--fg-muted` | `#6d7f98` | `#6b7280` | `--color-text-tertiary` | `--dsw-alias-label-tertiary` |
| 主分割线 | `--line` | `rgba(148,163,184,0.20)` | `rgba(15,23,42,0.14)` | `--color-border-primary` | `--dsw-alias-border-l4` |
| 细分割线 | `--line-subtle` | `rgba(148,163,184,0.12)` | `rgba(15,23,42,0.08)` | `--color-border-secondary` | `--dsw-alias-border-l1` |
| 主题青 | `--accent` | `#5ce1e6` | `#0d9488` | 固定语义色 | 语义强调青 |
| 暖金核 | `--accent-warm` | `#e8b86d` | `#b45309` | 固定语义色 | 语义暖金 |
| 正常/就绪 | `--ok` | `#34d399` | `#059669` | 固定语义色 | 状态绿 |
| 危险/拦截 | `--danger` | `#f87171` | `#dc2626` | 固定语义色 | `--dsw-alias-label-error` |

### 2.2 版心与层级规则
- **主容器**：`max-width: 820px`，居中排版，垂直间距 `15px`；
- **克制卡片感**：以细线分隔（`1px solid var(--line-subtle)`）替代层层套盒；
- **暗色视界 Hero 底板**：无论浅色或深色主题，Hero 版头与 3D 星图舞台均保持深空渐变观感（`#050810 → #081020 → #0c1528`），确保星光与黑洞光子环对比度恒定。

---

## 3. Hero 视界版头与双胶囊标准

顶部 Hero 版头在所有 4 个页签常驻可见，包含：

1. **标题与副题**：`无相 · Arupa` + 代号 `视界 / Event Horizon` + 一句白话定位。
2. **右侧动态黑洞视界 SVG**：`viewBox="0 0 180 128"`（窄屏 `<= 480px` 自动隐藏）。
3. **元信息行（双胶囊 + 计数）**：
   - **潜态运行状态胶囊**：`active`（青点 `活跃陪伴`）、`shadow`（琥珀点 `静默观测`）、`off`（灰点 `已静止`）。
   - **`JEPA / M3` 语义编码胶囊（四态规则）**：
     | 状态键 | 条件 | 表现 | 交互 |
     | --- | --- | --- | --- |
     | `uninstalled-static-m3` | `jepa.installed === false` | 琥珀点 + 静态 `M3`（无开关轨） | 不可点击 |
     | `installed-switch-on` | `installed && enabled && ready`（可写） | 绿点 + `JEPA` + 开关轨 `is-on` | `role="switch"` 点击切关回退 `M3` |
     | `installed-switch-off-m3` | `installed && !enabled`（可写） | 琥珀点 + `JEPA 关 · M3` + 开关轨关 | 点击重新开启 `JEPA` |
     | `installed-degraded-m3` | `installed && enabled && !ready`（可写） | 琥珀点 + `JEPA → M3` + 开关轨开 | 显示降级并允许关闭 |
     *(非 `owner` 只读视角下统一渲染静态徽章，绝不展示可写开关。)*
   - **紧凑摘要**：`<LAYOUT> · 累计 <turnCount> 轮 · 记忆 <factCount> 条`。

---

## 4. 3D 深空高维潜态星图规范（Observatory `<canvas>`）

### 4.1 三层可交互天体（`starLayers: ['core', 'trait', 'memory']`）

| 天体 `kind` | 空间位置与形态 | 驱动数据源 | 交互信息 |
| --- | --- | --- | --- |
| `core`（● 黑洞视界核） | 球心 `(0,0,0)` 纯黑事件视界 `#020306` + 细白金扰动光子环 + 64 丝开普勒多普勒吸积盘；点击固定黑洞或展开「一键坍缩此刻状态」快照期间进入能量激发态，释放磁星双极螺旋喷流与磁偶极日冕拱弧；前景 `z >= 0` 星体与吸积盘从视界前方清晰掠过 | `IDENTITY/CORE.md` 首行摘要 + 60 天慢态锚点 + `64D c_persona` 磁极倾角 | 一行性格底色摘要（`JEPA / M3` 常驻版头，不放进星核弹窗） |
| `trait`（◈ 6 颗姿态信标） | 经度均分 `60°`，纬度 `±0.30 + p_b * 0.22`，半径 `0.99 + |p_b| * 0.08`；配合 `210` 颗球谐调制星云球壳与 `2` 道天球经纬细环 | 1024D `posture[0..5]` 与 `dispersion[0..5]`（每轮双曲惯性演化 + 5 天质心吸引子） | 白话维度名 + 当前定性倾向 |
| `memory`（✦ 外轨记忆星） | 外轨半径 `1.15` 衍射星芒 | `illuminatedSeeds`（当前唤醒的 `WIKI/` 记忆投影，随对话实时变化） | 记忆标题摘要 |

### 4.2 操控手感与低配性能红线
- **目标星零排斥**：指针微尘扰动严禁推开 `core / trait / memory` 任一可点击目标；
- **360° 拖拽轨道旋转 + 阻尼惯性**；
- **平滑刹停与迟滞磁吸锁定**：接近目标星 `52px` 自动平滑减速自转，`30px` 吸附锁定 / `44px` 脱锁迟滞，彻底消除滑溜失手；单击固定详情卡，点空白处解除；
- **预烘焙离屏贴图**：4 张 offscreen PSF 星点贴图（`blue` / `cyan` / `ivory` / `gold`）+ 静态银河离屏底图 + `#020306` 事件视界解析光子环，`DPR <= 1.75`；严格遵守 `prefers-reduced-motion` 与 `document.hidden` 停帧。

---

## 5. 四页签标准信息架构（4-Tab IA）

1. **Tab 1 · `观星与总览` (`overview`)**
   - 全宽 3D 深空高维潜态星图 + 图例与当前阶段徽章；
   - **严格二分的两个主按钮**：
     - **`一键坍缩此刻状态`**（`observe_collapse`）：纯只读几何观测快门，无表单，收起即散，不写长期记忆；
     - **`查看 Agent 当前起念`**（`latent-obsession.json`）：目标驱动的主动搭讪线索，默认防剧透折叠，严禁暴露 `psi` / `vObs`。
2. **Tab 2 · `白盒记忆库` (`whitebox`)**
   - 子切换 1：**`WIKI 白盒档案`**（`01-SELF` / `02-BOND` / `03-INSIGHTS` 分类过滤、Markdown 安全渲染、`复制全文`、`clipboardWrite` 权限 + `<textarea>` 回退；支持 `updateModelContext` 的宿主显示 `附加至对话`）；
   - 子切换 2：**`事实记忆 SQLite`**（五档温度筛选：`all` / `pinned` / `active` / `fading` / `archived`；关键词检索；展示逐字原话 `quote` 引证；`owner` 可一键钉住/取消钉住与非破坏归档）。
3. **Tab 3 · `人格档案` (`persona`)**
   - 展示当前 `IDENTITY/CORE.md` 预览与同级 `personas/` 列表；
   - 手写保护提示（`HANDWRITTEN_PROTECTED`）与旧版 V2 `VAULT/` 防遮蔽告警（`V2_VAULT_NEEDS_MIGRATION`）；
   - 「空白库初始化向导」仅在无 `CORE.md` 且无活跃 V2 `VAULT/` 时默认展开，其余情况默认折叠。
4. **Tab 4 · `运行与诊断` (`runtime`)**
   - 三宫格遥测（`宿主表面` / `端侧语义模型` / `数据布局`）；
   - 诊断与语义开关：`showHookInjection`（仅支持该能力的宿主生效，默认关闭）、`jepa.enabled`（仅 `installed === true` 时渲染，与版头胶囊实时同步）；
   - 潜态运行模式（`active / shadow / off`）+ 6 项白话潜态子开关 + V2 → V3 零损原子迁移按钮（仅在 `mig.canMigrate && writable` 时显示）；
   - **`HostExtensionSlot` 宿主专属能力插槽**：位于本页签底部（详见 §7）。

---

## 6. ViewModel 数据契约与 12 项标准动作

- **ViewModel 顶层域**（`buildDashboardViewModel`）：`header`、`observatory`、`whitebox`、`persona`（含 V4 `rollLocked` 与 `owner`-only `v4Disposition`）、`runtime`。
- **12 项标准动作**（`handleUiAction`）：

| 动作名 | 权限 | 用途 |
| --- | --- | --- |
| `load_state` | `read` | 拉取全量脱敏 ViewModel |
| `read_wiki_doc` | `read` | 按相对路径安全读取单篇白盒文档（防穿越/symlink） |
| `search_facts` | `read` | 按关键词与温度带检索 SQLite 事实记忆 |
| `plan_migration` | `read` | 只读预览 V2 → V3 迁移计划 |
| `observe_collapse` | `owner` | 只读坍缩此刻潜态几何快照与起念脱敏预览 |
| `toggle_pin` | `owner` | 钉住 / 取消钉住单条事实记忆 |
| `archive_fact` | `owner` | 非破坏性归档单条事实记忆（保留原话） |
| `save_settings` | `owner` | 原子保存 `latent`、`diagnostics`、`jepa.enabled` 并实时同步编码器 |
| `genesis_persona` | `owner` | 空白库快速生成模板（手写保护 + V2 `VAULT/` 硬拦截） |
| `apply_migration` | `owner` | 执行整包备份 + V2 → V3 原子迁移 |
| `roll_persona_seed` | `owner` | 未锁定空白底色时预览或应用随机先天底色种子（应用后即锁定） |
| `reset_factory_persona` | `owner` | 两步挑战确认恢复出厂人设（备份清空人设与潜态，保留 `memory.db`） |

---

## 7. 多端统一适配矩阵与后续重构准则

| 宿主端 | 实现载体 | 当前状态 | 适配策略与能力边界 |
| --- | --- | --- | --- |
| **AGY Desktop** | `ui://arupa/dashboard.html`（MCP App） | **✅ 基准参照端** | 完整派发 12/12 `handleUiAction` 标准动作 + `updateModelContext` + `showHookInjection`；共用 `lib/ui/shared-presenter.js` 纯前端展示内核 |
| **本地 Web / 通用 MCP** | `arupa ui`（回环 HTTP 控制台） | **✅ 已对齐** | 复用同一 `renderDashboardHtml({ localMode: true, version })`，完整派发 12/12 `handleUiAction` 标准动作（无 `updateModelContext` 按钮） |
| **纯终端 CLI** | `arupa` / `arupa menu` | **✅ 已对齐** | 7 项菜单直接由 `buildDashboardViewModel` 提供只读状态/坍缩快照/迁移预览（`viewBackedCapabilities: load_state / observe_collapse / plan_migration`），并直接派发 7 项写动作（`[2]` `p`/`a`，`[4]` `g`/`r`/`x`，`[6]` `t`，`[7]` `m`） |
| **DSH Desktop / Web** | `lib/client.js`（Cordis React） | **✅ 宿主边界内对齐** | 同源内嵌 `lib/ui/shared-presenter.js` 展示内核（3D 黑洞星图 + Markdown AST + 脱敏映射），对齐视界 Hero 双胶囊（单次原子 `mutate` 同步 `JEPA / M3`）与 4 页签骨架；不直接派发 `handleUiAction`（`directActions: []`），而是通过 `workspaceFiles.read` 静态视图与 `configForms.mutate` 承载 6 项能力，将 `toggle_pin`/`archive_fact`/`plan_migration`/`apply_migration` 委托同机 `arupa ui` 或 `arupa` 菜单，严守 **3 槽注册**与**零跨视图 React Hook 数量漂移**红线 |
| **未来新宿主** | VS Code / Cursor / 独立壳 | 可直接接入 | 优先直接嵌入 `renderDashboardHtml` 并桥接 `handleUiAction` JSON-RPC |
