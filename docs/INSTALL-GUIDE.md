# 无相 · Arupa V3.1 全平台安装与接入说明（星炬 / Pharos）

> **适用版本**：`v3.1.2`（星炬 / Pharos）  
> **阅读对象**：所有首次安装或从 V2 / 旧版 DSH 升级的用户  
> **日常使用手册**：装好后请看 [《无相 · Arupa V3.1 用户使用说明》](USER-GUIDE.md)  
> **技术架构参考**：[《无相 · Arupa V3.1 架构与技术总手册》](ARUPA-2.0-GUIDE.md)

---

## 1. 环境要求与数据隔离铁律

在动手安装前，先确认以下 3 件事：

1. **运行环境**：`Node.js >= 22.19.0`（使用 Node 内置 `node:sqlite`，**不需要**额外装 Python、数据库服务或 CUDA）。
2. **硬件要求**：**0 GPU / 0 显存必选**，纯 CPU 即可流畅运行。
3. **外置 `dataRoot` 数据隔离铁律**：
   - 你的全部记忆（SQLite 事实库、`WIKI/` 文档、1024D 潜态状态与手写 `IDENTITY/CORE.md`）**只保存在你指定的外置 `dataRoot` 目录**（推荐 `"$HOME/.arupa/personas/default"`，Windows 下即 `C:\Users\<用户名>\.arupa\personas\default`）。
   - 插件包与安装目录里**不含任何记忆**；后续升级、重装、换宿主（DSH ↔ AGY ↔ Claude/Cursor/Codex），只要指向同一个 `dataRoot`，记忆与性格底色 100% 原样继承。

> **Windows PowerShell 路径提示**：PowerShell 不会为原生命令参数展开裸 `~`，示例命令统一使用 `"$HOME/.arupa/..."` 或完整绝对路径（Arupa CLI 内部亦会自动展开引号内的 `"~/..."`）。

---

## 2. 获取 `arupa` 命令行工具（3 选 1）

### 方式 A：安装 Release `.tgz` 包（推荐）

从 [GitHub Releases](https://github.com/ddt2501/dsh-arupa/releases/latest) 下载 `dsh-arupa-3.1.2.tgz`，全局安装：

```powershell
npm install -g ./dsh-arupa-3.1.2.tgz
arupa --version
# 预期输出：3.1.2
```

### 方式 B：克隆源码并注册全局命令

```powershell
git clone https://github.com/ddt2501/dsh-arupa.git
cd dsh-arupa
npm install
npm link
arupa --version
```

> 若不想全局 `npm link`，也可以随时直接用 `node <arupa目录>/bin/arupa.mjs <子命令> ...` 替代下文所有 `arupa <子命令>`。

### 方式 C：复用已有 DSH 插件目录

如果你已经在 DSH profile 里装好了 `dsh-arupa`，无需重复安装，直接调用：

```powershell
node <DSH-profile>/node_modules/dsh-arupa/bin/arupa.mjs --version
```

---

## 3. AGY Desktop & AGY CLI 原生插件安装

Arupa 会把原生插件安装到用户级共享目录 `$HOME/.gemini/config/plugins/arupa/`，同时把桌面端与 CLI 统一绑定到同一外置 `dataRoot`（避开 AGY Desktop 与 CLI 各自隔离的 `$PLUGIN_DATA`）。

### 3.1 全局一键部署（Desktop + CLI 共用同一人格记忆库）

```powershell
arupa deploy --target agy --scope global --data-root "$HOME/.arupa/personas/default"
```

可选：先演练预览写入清单，确认无误再去掉 `--dry-run`：

```powershell
arupa deploy --target agy --scope global --data-root "$HOME/.arupa/personas/default" --dry-run --json
```

### 3.2 工作区级独立部署（给某个项目单独配一个角色）

```powershell
arupa deploy --target agy --scope workspace --workspace <项目绝对路径> --data-root "$HOME/.arupa/personas/<角色名>"
```

### 3.3 启用插件、打开星炬控制台与可选定时脉搏

1. 部署或升级完成后，**重载一次 AGY Desktop 窗口**（CLI 只需新开会话）。
2. 在 AGY Desktop **左侧边栏** 或聊天窗口右上角 **`+` 副面板** 中打开 **「无相 · Arupa」**，即可使用原生 MCP App 控制台（`ui://arupa/dashboard.html`）。
3. **可选：开启 AGY 原生定时脉搏（执念主动搭讪 + 休眠期静默整理）**  
   全局部署会同步在 `$HOME/.gemini/config/sidecars/arupa-heartbeat/` 生成默认**禁用**的条件门控定时侧车 **`Arupa Heartbeat (Obsession & Sleep-Time)`**。它每 15 分钟先检查是否有活跃会话正在运行以及本地纯 CPU 数学门控，未命中立即 `exit 0`（0 Token）。如需启用，请自行在 AGY Desktop 左侧栏 **Scheduled Tasks** 面板点击 **Enable**。

> **跨端开关真源说明**：`<dataRoot>/RUNTIME/state/arupa-ui-config.json` 是 `jepa.enabled`、`latent.obsessionEnabled` 与 `proactive.enabled` 的跨端共享真源（DSH / AGY / `arupa ui` / CLI 共用；在 DSH 保存无关设置不会覆盖外部刚刚切换的状态）。

> **旧版 V2 `VAULT/` 防覆盖保护**：如果目标 `dataRoot` 中已存在旧版 V2 `VAULT/` 目录，部署器会主动拦截并返回 `V2_VAULT_NEEDS_MIGRATION`（拒绝创建空 `WIKI/` 遮蔽旧数据）。请先按 [第 7 节](#7-v2--v3-零损升级与跨端克隆arupa-migrate) 执行 `arupa migrate --apply` 零损升级；如确需以 V2 只读回退方式挂载，可显式追加 `--no-init`。

---

## 4. 通用 MCP 宿主接入（Claude / Cursor / Windsurf / Codex 等）

Arupa 的 MCP 服务端（`arupa mcp`）**零外部依赖**，支持 Stdio 与 Streamable HTTP (`2025-03-26`) 两种协议。

### 4.1 Stdio 直连模式（推荐本地桌面端 / CLI 宿主）

在你的宿主 MCP 配置文件（如 `claude_desktop_config.json`、`mcp.json`）中加入以下条目（请把 `<绝对路径>` 替换为真实路径，Windows JSON 中路径分隔符请用 `/` 或双反斜杠 `\\`）：

```json
{
  "mcpServers": {
    "arupa": {
      "command": "arupa",
      "args": [
        "mcp",
        "--stdio",
        "--data-root",
        "<绝对路径>/.arupa/personas/default"
      ],
      "env": {
        "ARUPA_TURN_ROLE": "owner"
      }
    }
  }
}
```

> 若宿主找不到全局 `arupa` 命令，把 `"command"` 改成 `"node"`，并在 `"args"` 最前面加上 `"<arupa目录>/bin/arupa.mjs"`。

### 4.2 Streamable HTTP 本地回环模式（`2025-03-26`）

适合支持 HTTP MCP 的编辑器、容器桥接或本地多进程复用（**仅允许回环地址 `127.0.0.1` / `localhost` / `::1`**，强制 256-bit Bearer Token，`--token-file` 的父目录必须已存在）：

```powershell
New-Item -ItemType Directory -Force "$HOME/.arupa" | Out-Null
arupa mcp --http --port 3847 --data-root "$HOME/.arupa/personas/default" --token-file "$HOME/.arupa/mcp.token"
```

安全边界说明：拒非回环绑定、恒定时间 Bearer 校验、拒绝异常 `Origin` / 伪造 `Host`、拒绝旧版 `GET /sse`（`405`）、强制 `Content-Type: application/json`（`415`）、请求体上限 `1 MB`（`413`）。进程退出时自动清理临时 token 文件。

### 4.3 不支持原生面板的宿主怎么用图形界面？

在 Claude Code、Cursor、Codex 或纯终端环境下，随时新开一个命令行即可打开与 AGY 同款的图形控制台或终端菜单（与后台 MCP 服务共享跨进程单写者锁，并发安全）：

```powershell
arupa ui --open   # 打开本地浏览器图形控制台（仅监听 127.0.0.1）
arupa             # 启动 7 项标准终端交互菜单（别名：arupa menu）
```

---

## 5. DSH（DeepSeek Harness）插件端安装与升级

### 5.1 全新安装（推荐直接交给 Agent）

将下面这段话复制给你的 DSH Agent：

> 帮我把 https://github.com/ddt2501/dsh-arupa 装到我正在用的 DSH。先检查是否已有旧版 `dsh-doubao-memory` 或 `dsh-arupa`：**如为旧版 `dsh-doubao-memory`，请先提示我卸载/禁用旧插件（绝对不要碰我的 `dataRoot` / 人格目录与手写文件），再安装 `dsh-arupa` 并把 `dataRoot` 指回原人格目录（100% 保留历史记忆）**；如为 `dsh-arupa` 则原地升级。装好后告诉我实际版本与 profile，重启由我自己操作。

或使用一行命令安装（CLI `web` / `tui` profile，要求 Node >= 22.19.0 且 `pnpm` 在 `PATH` 中）：

```powershell
dsh plugin --profile web add github:ddt2501/dsh-arupa
```

### 5.2 从旧包 `dsh-doubao-memory` 平滑迁移至 `dsh-arupa`

1. **先备份放心**：确认你的记忆位于外置 `dataRoot` 目录，**不要删除该目录**。
2. 在 DSH 插件管理中禁用或卸载旧版 `dsh-doubao-memory`。
3. 安装新版 `dsh-arupa`，并在插件设置里把 `dataRoot` 指回同一个原人格目录。
4. 重启 DSH；若原目录为旧版 V2 `VAULT/` 布局，可按第 7 节先执行 `arupa migrate --dry-run` 预检再升级。

---

## 6. 可选：安装端侧 JEPA 语用编码器（`jepa-win-x64`）

### 装还是不装？

| 方案 | 是否需要额外下载 | GPU / Python 依赖 | 效果说明 |
| --- | --- | --- | --- |
| **不安装（默认）** | 否（开箱即用） | 无 / 无 | 自动无损运行在纯代数 **`M3` 双塔模式**，功能 100% 完整 |
| **安装 JEPA 侧载包** | 是（约 `147 MB`） | 无 / 无（纯 CPU + 内置纯 JS Unigram 分词器） | 单轮 CPU 约 `6.8 ms`，解锁去话题深层语用共鸣识别（`jepa-onnx`） |

### 一键预检与校验安装

拿到 `jepa-win-x64` 压缩包或已解压目录后，执行：

```powershell
# 1. 只读预检（检查压缩包结构、防 Zip-Slip 路径穿越、校验 manifest.json 与全依赖树 SHA-256）
arupa jepa-install --from <压缩包或目录路径> --dry-run --json

# 2. 确认无误后原子安装至 $HOME/.arupa/runtime/jepa-win-x64
arupa jepa-install --from <压缩包或目录路径>
```

> 安装器会自动拒绝异常路径（如 `..` 穿越、源/目标目录互相包含），只有在 `manifest.json` 和 `node_modules/` 全树 SHA-256 全部核验通过后才会原子落盘。

### 验证是否成功启用

```powershell
arupa jepa-status --json
arupa health --data-root "$HOME/.arupa/personas/default" --json
```

看到 `"jepa": { "mode": "jepa-onnx" }` 即代表已成功加载。**如果 AGY Desktop 之前已经开着，请重载一次窗口**，让常驻的 MCP 子进程切换至 `jepa-onnx`。

> **随时免重启开关 JEPA**：安装完成后，顶部星炬版头会自动出现可点击的 **`JEPA` 胶囊开关**（终端菜单第 `6` 项也可按 **`t`** 键切换）。随时可以关闭并自动无损回退到 `M3`，无需卸载运行包或重启宿主；未安装 JEPA 时版头只静态显示 `M3`。

---

## 7. V2 → V3 零损升级与跨端克隆（`arupa migrate`）

### 7.1 原地零损升级（V2 `VAULT/` → V3 `WIKI/` 三域）

```powershell
# 1. 只读预览（零写入，查看将迁入/归档/合成的文件数与冲突检查）
arupa migrate --data-root "$HOME/.arupa/personas/default" --dry-run --json

# 2. 执行升级（自动先将原数据整包 SHA-256 备份至 ARCHIVE/，再原子切换 WIKI/ 与 IDENTITY/CORE.md）
arupa migrate --data-root "$HOME/.arupa/personas/default" --apply

# 3. 如需反悔，随时按备份名一键回滚
arupa migrate --data-root "$HOME/.arupa/personas/default" --rollback <archiveName>
```

> 也可以在图形控制台「运行与诊断」页或 `arupa` 终端菜单（第 `7` 项）里可视化完成预检与一键迁移。

### 7.2 从既有 DSH 人格库无损克隆一份独立副本

想让 AGY / 外部 MCP 宿主先独立体验，又不触碰正在运行中的 DSH 生产库？用 `--from-dsh`：

```powershell
arupa migrate --from-dsh "<DSH原dataRoot路径>" --to "$HOME/.arupa/personas/default" --apply
```

原 DSH 目录 **100% 零改动**，目标目录得到一份完整的 V3 `WIKI/` + `IDENTITY/CORE.md` + SQLite 记忆副本。

---

## 8. 安装后验收体检与常见问题（FAQ）

### 8.1 一键健康体检

```powershell
arupa health --data-root "$HOME/.arupa/personas/default" --json
```

健康返回的关键字段示例：

```json
{
  "ok": true,
  "degraded": false,
  "layout": "v3",
  "factMemoryReady": true,
  "jepa": { "mode": "jepa-onnx" }
}
```

- 未安装 JEPA 包时 `"jepa.mode"` 为 `"m3-fallback"`（`installed: false`），版头静态显示 `M3`，仍属于健康可用状态（并非故障）；已安装但手动关闭时 `installed: true, enabled: false, mode: "m3-fallback"`。

### 8.2 常见问题

1. **升级或重新 `arupa deploy` 后，AGY 左侧面板还是旧界面或显示空白怎么办？**  
   请彻底**重载一次 AGY Desktop 窗口**（让旧 MCP 进程和面板缓存刷新），然后再打开「无相 · Arupa」。
2. **`arupa deploy` 报 `V2_VAULT_NEEDS_MIGRATION` 怎么办？**  
   说明你的目标目录里已有旧版 V2 `VAULT/`，这是防遮蔽安全护栏。先运行 `arupa migrate --data-root <路径> --dry-run` 确认并 `--apply` 升级，或在确定要保持 V2 只读挂载时加 `--no-init`。
3. **如何在多 Bot / 群聊桥接（如飞书桥）场景下隔离私人记忆？**  
   通过环境变量控制 `ARUPA_TURN_ROLE`：
   - **未设置 `ARUPA_TURN_ROLE`（环境变量不存在）**：默认视为本机单用户直连 **`owner`**（开箱即用，拥有完整读写权限）；
   - `owner`：主人私聊，完整读写权限；
   - `peer_bot` / `handoff` / `readonly`：非主人回合，自动收紧私人记忆写入/潜态观测边界；
   - **显式设置为空串、空白或未知值**时一律 **fail-closed**（`valid: false`，拒绝一切读写、注入与观察）；
   - **多 Bot / 群聊桥接安全红线**：非主人回合**必须显式注入** `ARUPA_TURN_ROLE=peer_bot`（或 `handoff` / `readonly`），或直接设 `ARUPA_DISABLED=1`——**切勿漏设该变量**，否则会按本地直连默认回落为 `owner`！
4. **如何检查是否有新版本发布？**  
   运行只读检查脚本（详见 [docs/UPDATE.md](UPDATE.md)）：
   ```powershell
   node RUNTIME/scripts/check-update.mjs --json
   ```
5. **想确认某个目录为什么找不到 `arupa`？**  
   确认 `npm prefix -g` 已在系统 `PATH` 中，或直接使用 `node <arupa目录>/bin/arupa.mjs <子命令>`。
