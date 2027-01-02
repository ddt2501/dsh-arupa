# 无相 · Arupa V4 Cosmic Chatbox (`apps/arupa-chatbox`)

> **定位**：无厚 Coding Harness 污染的轻量化 V4 独立端（Tauri 2.0 + Rust + 原生 SQLite + 端侧 JEPA-v2.1 ONNX）。  
> **现状（`4.0.0-alpha.5`）**：已完成 Android `arm64-v8a` 真机闭环（147 MB 双 ONNX 模型本地跑通），并补齐多供应商 `/models` 拉取、DeepSeek/Flash 默认 `thinking: disabled` + 思考等级与实流停止控制、CoT 防刷屏折叠与防污染、Markdown 渲染、Token 统计及引力 3D 黑洞星图；Windows 桌面版与本地 Rust `ort` 推理绑定为下一阶段扩展目标。

---

## 目录结构

| 路径 | 职责 |
| --- | --- |
| `dist/index.html` · `dist/styles.css` | 极简深空黑洞星图主壳层与 4 个抽屉面板（星核暗门 / 事实星尘 / 终端设定 / 初见 ROLL） |
| `dist/starfield.js` | Scheme B 3D 深度分层星图与磁星磁场日冕粒子流引擎（`z < 0` 遮挡、`z >= 0` 前景凌日、`collapse ∈ [0, 1]` 弹簧物理） |
| `dist/app.js` | 无菌对话主循环、Tauri IPC 调度、BYOK 流式聊天（`buildChatMessagesForTurn` 物理隔离 `system` 与 `user` 渠道）、休眠蒸馏与 A/B 平行分叉对照 |
| `dist/jepa-client.js` | 浏览器 ↔ Android Kotlin JNI / 桌面端推理桥接（`tokenizer.json` 32 MiB 切片直传、三头白化与 M3 反谄媚剥离） |
| `dist/v4/*.js` | 包含 21 个与主仓 `../../lib/latent/*.js` 严格 1:1 镜像同步的纯浏览器 ES 模块，及终端专用纯 JS 分词与 13D 韵律模块 `unigram-dp.js`（均禁止引入 `node:*` 或 `Buffer`） |
| `src-tauri/src/lib.rs` | Rust 后端：`0o600` 隔离存储 BYOK Key、HTTPS + 禁重定向校验、`SQLite v5` 记忆与 `384D Float16 z_sem` 向量库、`stream_llm_chat` SSE 解析与 HTTP 400 中置 `system` 自动合并回退 |
| `src-tauri/gen/android/.../ArupaJepaBridge.kt` | Android 原生 JEPA-v2.1 运行时（`onnxruntime-android 1.20.0`、`arm64` CPU 4 线程、Gitee 分卷拉取与流式 SHA-256 原子校验落盘） |

---

## 引擎模块同步（防双写漂移）

改动主仓 `lib/latent/*.js` 后，**必须**同步更新 `dist/v4/` 并校验：

```powershell
# 从主仓 root 执行同步与只读检查
node scripts/sync-chatbox-v4.mjs
node scripts/sync-chatbox-v4.mjs --check
```

`npm run test:baseline` 中的 [v4-hybrid-architecture.test.js](../../test/v4-hybrid-architecture.test.js) 会逐字节校验 `lib/latent/` 与 `apps/arupa-chatbox/dist/v4/` 一致性，同时静态遍历全部 ESM `import` 图并在虚拟 DOM 上实跑首屏启动、抽屉交互与提示词渠道隔离测试。

---

## 构建与运行

### 1. Rust 单元测试（在 `apps/arupa-chatbox/src-tauri/` 下）

```powershell
cargo test
```

### 2. Android `arm64-v8a` 双形态 Release 打包（需 JDK 17 + Android SDK 36 + NDK 26）

- **Full Offline 版（~163 MB）**：将 `arupa_jepa_v4_multihead_int8.onnx`、`arupa_jepa_v4_predictor.onnx` 与 `tokenizer.json` 放入 `src-tauri/gen/android/app/src/main/assets/jepa/`（已 `.gitignore`），执行：
  ```powershell
  npx tauri android build --apk --target aarch64
  ```
- **Lite Companion / 增量升级版（~15.7 MB）**：移除 `assets/jepa/*.onnx`（保留 `tokenizer.json` 以免冗余拉取）后再次构建。已拉取过 147 MB 模型或已安装 Full 版的手机，直接用同签名 Lite APK 覆盖安装即可保留全部权重、记忆库与人设轨迹。

### 3. Windows 桌面版（待补齐清单）

当前 `dist/` 与 `src-tauri/src/lib.rs` 均已兼容桌面 Tauri；正式发布 Windows 版前需补充 `src-tauri` 下的桌面端 `ort` 本地 `JEPA-v2.1` 命令实现及可选既有 `dataRoot` 挂载逻辑。

---

## 安全与工程红线

1. **凭据隔离**：BYOK `apiKey` 仅写本机私有目录 `0o600` 配置文件，`read_bootstrap_state` 仅向前端回传掩码（如 `****1234`）；Android `AndroidManifest.xml` 强制 `allowBackup="false"` 与 `usesCleartextTraffic="false"`。
2. **渠道隔离**：`CORE.md`、`[记忆参考（纯事实）]`、`[无相 · 说话语感基底]` 全部通过 `role: "system"` 投递，`role: "user"` 仅保留用户原话；Rust 端仅在遇到不支持中置 `system` 的网关返回 HTTP 400 时将 `system` 块合并至首条重发一次。
3. **权重不进 Git**：`.onnx`、`.apk`、`tokenizer.json`、签名库与 `dist-apk/` 均已在根目录 `.gitignore` 严格拦截。

---

## 路线图与 UI 精修规范

已拍板的 `alpha.5` UI/全真潜空间星图升级细节、Windows 桌面端及后续四轨推进计划见 [PLAN-V4-WINDOWS-COSMIC-CHATBOX.md](../../archive/docs/PLAN-V4-WINDOWS-COSMIC-CHATBOX.md)。
