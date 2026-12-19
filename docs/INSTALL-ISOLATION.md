# 安装与隔离说明

> 开发仓与安装目录**分离**，避免与其他项目混杂、避免开发改动污染运行中的插件。

## 目录分工
| 角色 | 位置 | 说明 |
|---|---|---|
| **开发仓** | `<DEV_REPO>/dsh-doubao-memory` | 独立 git 仓，开发/提交/发布在这里。含 .git、docs、test、archive 等全部 |
| **安装目录** | `<USER_HOME>/.dsh/profiles/{desktop,web}/node_modules/dsh-doubao-memory` | **真实副本**（非链接），只含运行时文件（lib/RUNTIME/locale/templates/node_modules/package.json/cordis.patch.yml 等） |

- profile 依赖声明已从 `link:` 改为 `file:<DEV_REPO>/dsh-doubao-memory`（pnpm 打包成真实副本，隔离于开发仓）。
- 远程仓库：gitee.com/hamapiface/dsh-doubao-memory · github.com/ddt2501/dsh-doubao-memory

## 发布与安装流程（脚本化，安装仍由用户决定）

1. **开发**：在 `<DEV_REPO>/dsh-doubao-memory` 改代码、跑测试；基线由 `npm run test:baseline` 校验（数值写在 package.json `testBaseline`，不再手抄）。
2. **发布**：bump 版本 + CHANGELOG → dev main 提交 → `node scripts/release.mjs`（默认 dry-run：先做前置检查并打印 10 步；确认后加 `--yes` 才强推双远程 main + 打 tag）。
   发布快照 = `package.json` + `package.json.files` 列出的全部路径 + `node_modules/`（vendored 运行时依赖）；开发工具链（`scripts/` `test/` `archive/` `PROGRESS.md`）**不进**发布物，`release.mjs` 在 commit 前做边界断言、`test/release-scope.test.js` 兜底。
3. **是否安装——由用户决定**：发布后**不自动同步**。由用户说"装"才执行下一步。
4. **安装（用户点头后才做）**：`node scripts/install.mjs --profile all`（可先加 `--dry` 看命令）。脚本用 robocopy `/E /PURGE` 同步，排除 `.git test archive scripts` 目录与 `PROGRESS.md AGENTS.md`，装完自动校验 package.json `files` 每个路径与 `docs/DETAIL*.md`，然后重载/重启 DSH 生效。

> **教训（2026-12-01）**：首次迁移把 `docs/` 也排除了，导致 UI 详情页报"插件声明的详细介绍文件无效"——
> locale 的 `meta.detail` 指向 `docs/DETAIL.md`/`docs/DETAIL.zh.md`，官方规则是**声明的文档必须存在，缺失即报错**（不回退 README）。
> 现在由两层机器护栏兜底：`install.mjs` 装后自检 + `test/docs-contract.test.js` 断言 files / meta.detail / README 链接都指向真实文件。

**纪律**：开发中不碰安装目录；安装目录只在你决定安装时更新一次。测试在开发仓跑，不依赖安装目录。
