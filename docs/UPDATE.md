# 更新检查与安全升级指南（Agent 通用） / Update & Safe Upgrade Guide

本插件自带零依赖、严格只读的版本检查脚本，适用于任何具备终端/文件能力的 AI Agent（DSH、OpenClaw、Hermes、Claude Code、Codex、Cursor 等）与人工维护者。

---

## 一、一键只读检查（中文）

```powershell
# 输出结构化 JSON（推荐给 Agent / 自动化脚本）
node RUNTIME/scripts/check-update.mjs --json

# 可选参数：
#   --source auto|github|gitee   默认 auto（GitHub 失败或超时自动回退 Gitee）
#   --timeout <ms>               单源超时毫秒数（1000..30000 整数，默认 6000）
#   --installed-dir <path>       指定已安装插件目录
#   --exit-code                  有新版本退出 10，无更新退出 0，参数错误退出 2，失败退出 1
#   -h, --help                   显示帮助
```

返回字段说明：
- `ok`: 是否成功取得远端稳定版（忽略 draft / prerelease）；
- `package`: 包名（`dsh-arupa`）；
- `current` / `latest`: 当前与最新稳定 SemVer；
- `updateAvailable`: 是否有新版本可升级；
- `source`: 命中的源（`github` 或 `gitee`）；
- `tag` / `title` / `publishedAt`: 对应 Release 标签、标题与发布时间；
- `releaseUrl`: 对应 Release 页面链接（仅接受 `https://github.com` / `https://gitee.com`）；
- `upgradeGuide`: 升级说明路径（`docs/UPDATE.md`）；
- `errors`: 回退或失败原因列表。

> 本脚本**从不写磁盘、不改动记忆、不硬编码代理、不下载或执行远端代码**。如需通过 `HTTP_PROXY` / `HTTPS_PROXY` 环境变量联网，请在支持的 Node 版本上同时设置 `NODE_USE_ENV_PROXY=1`。

### 复制给任意 Agent 的安全升级提示词

> 请先运行 `node RUNTIME/scripts/check-update.mjs --json` 检查 `dsh-arupa` 是否有新版本。如有更新，先说明版本号与变更摘要；经我确认后，备份当前安装副本。**若当前仍为 V2 旧包名 `dsh-doubao-memory`，请先卸载/禁用旧插件再安装新版 `dsh-arupa`，并将 `dataRoot` 指回原人格目录（100% 继承人格数据与记忆）；如已为 `dsh-arupa` 则按最新稳定 tag 原地升级**。绝对不要修改或覆盖我的 `personas/`、`dataRoot`、SQLite 数据库及任何手写文件。升级完成后校验 `package.json.version`、`package.json.files` 与 `docs/DETAIL*.md` 是否齐全；重启由我自己操作。

### Agent 安全升级清单

1. **只读检查**：运行 `check-update.mjs --json`，仅针对 `updateAvailable === true` 且 `ok === true` 继续；
2. **先备份**：备份旧的插件安装目录（如 `node_modules/dsh-arupa` 或旧版 `node_modules/dsh-doubao-memory`）；
3. **保护数据**：严禁触碰 `personas/`、`dataRoot`、`VAULT/`、`IDENTITY/`、`*.db` 或手写配置文件；
4. **装后校验**：确认 `package.json.version === latest`、`package.json.files` 列出的路径与 `docs/DETAIL.md` / `docs/DETAIL.zh.md` 均存在；
5. **交还重启权**：向用户汇报实际版本、备份位置与变更点，由用户决定重启时机。

---

## 二、English Quick Reference

```bash
node RUNTIME/scripts/check-update.mjs --json
```

- Zero external dependencies, strictly read-only, never modifies persona data or executes remote code.
- Queries GitHub Releases (`ddt2501/dsh-arupa`) first and automatically falls back to Gitee (`hamapiface/dsh-arupa`).
- Pass `--exit-code` for automation (`10` = update available, `0` = up-to-date, `2` = invalid args, `1` = error).

### Copy-paste Prompt for Any AI Agent

> Run `node RUNTIME/scripts/check-update.mjs --json` to check if a newer stable release of `dsh-arupa` is available. If an update exists, report the target version and release notes first. After I confirm, back up the existing plugin install. **If migrating from legacy V2 `dsh-doubao-memory`, uninstall/disable the old plugin first, install `dsh-arupa`, and point `dataRoot` back to the existing persona directory (100% lossless data inheritance); otherwise upgrade `dsh-arupa` in place from the latest stable tag.** Never touch my `personas/`, `dataRoot`, SQLite databases, or hand-authored files. Verify `package.json.version`, `package.json.files`, and `docs/DETAIL*.md`, then report the result so I can restart the host myself.
