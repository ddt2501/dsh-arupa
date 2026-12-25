/**
 * 路径解析 —— 让插件**可复用**的关键。
 *
 * 两层结构：
 *   **包根（PACKAGE_ROOT）** = 本文件的上级目录 = 插件包自己。
 *     装在 profile 里的是**代码与协议**（prompts / manas 协议 / scripts / docs）。
 *     运行时 `import.meta.url` 会穿过 profile 的 node_modules junction 指回**真实路径**
 *     （DSH 依赖这个行为，见 dsh-app-boot 的注释），所以拿到的就是真实的包目录 ✅。
 *
 *   **数据根（dataRoot）** = 人格实例目录 = **每个用户自己的**。
 *     默认 = 包根（= "这份包自带一份人格"）；装了插件之后用配置 `dataRoot` 指到别处
 *     （= "这个包只带机制，带不带记忆由你决定"）。
 *     里面是：IDENTITY（人格）/ VAULT（记忆）/ RAW（每日摘要）/ MEMORY.md /
 *             RUNTIME\state（运行时状态）/ RUNTIME\manas-system\data（末那识 cycle）。
 *
 * 协议文件（prompts / manas 协议 / scripts / docs）一律从**包根**取，
 * 它们的路径在文件里写成 `{PKG}` / `{DATA}` 占位符，由 memory-system.js 在注册
 * schedule 时替换成真实路径 ⇒ 换机器、换目录都不用改协议。
 */

import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/** 包根目录（插件代码与协议所在处） */
export const PACKAGE_ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)))

/**
 * 跨平台展开前导 `~` / `~/` / `~\`（Windows PowerShell 不为 native executable 展开波浪号）。
 * 绝不展开 `~otheruser`。
 */
export function expandHomePath(p, homeDir) {
  if (typeof p !== 'string') return p
  const trimmed = p.trim()
  if (!trimmed) return ''
  if (trimmed === '~' || trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    const home = typeof homeDir === 'string' && homeDir.trim() ? homeDir.trim() : homedir()
    if (trimmed === '~') return home
    const segs = trimmed.slice(2).split(/[\\/]+/).filter(Boolean)
    return segs.length > 0 ? join(home, ...segs) : home
  }
  return trimmed
}

/** V3.0 Pharos「1 核 + 3 域」白盒目录（WIKI/） */
export const V3_WIKI_DIRS = Object.freeze(['01-SELF', '02-BOND', '03-INSIGHTS'])
/** V2 兼容白盒目录（VAULT/） */
export const V2_VAULT_DIRS = Object.freeze(['01-IDENTITY', '02-USER', '03-RELATIONSHIP', '04-INSIGHTS', '05-PROJECTS'])

function isRealNonSymlinkDir(dirPath) {
  try {
    if (!dirPath || !existsSync(dirPath)) return false
    const st = lstatSync(dirPath)
    return st.isDirectory() && !st.isSymbolicLink()
  } catch {
    return false
  }
}

function hasV3WikiContent(wikiDir) {
  if (!isRealNonSymlinkDir(wikiDir)) return false
  try {
    const realWiki = realpathSync(wikiDir)
    const entries = readdirSync(wikiDir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const full = join(wikiDir, entry.name)
      let st
      try {
        st = lstatSync(full)
      } catch {
        continue
      }
      if (st.isSymbolicLink()) continue
      const realChild = realpathSync(full)
      const rel = relative(realWiki, realChild)
      if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith('../') || isAbsolute(rel)) continue
      const upper = entry.name.toUpperCase()
      if (st.isDirectory() && V3_WIKI_DIRS.includes(upper)) return true
      if (st.isFile() && upper.endsWith('.MD')) return true
    }
  } catch {
    return false
  }
  return false
}

/**
 * 解析当前生效的白盒目录布局：**V3 `WIKI/` 优先、V2 `VAULT/` 只读回退**。
 * 严格拒绝符号链接根目录，防跨目录穿透。
 *
 * @param {object|string} pathsOrDataRoot - `resolvePaths()` 返回值或 `dataRoot` 字符串
 * @returns {{layout:'v3'|'v2', rootDir:string, dirs:string[], bondDirs:string[], selfDir:string, insightsDir:string}}
 */
export function resolveActiveWikiLayout(pathsOrDataRoot) {
  const isStr = typeof pathsOrDataRoot === 'string'
  const dataRoot = isStr
    ? resolve(expandHomePath(pathsOrDataRoot))
    : (typeof pathsOrDataRoot?.dataRoot === 'string' && pathsOrDataRoot.dataRoot
      ? resolve(expandHomePath(pathsOrDataRoot.dataRoot))
      : '')
  const wikiDir = (!isStr && typeof pathsOrDataRoot?.wiki === 'string' && pathsOrDataRoot.wiki)
    ? resolve(expandHomePath(pathsOrDataRoot.wiki))
    : (dataRoot ? join(dataRoot, 'WIKI') : '')
  const vaultDir = (!isStr && typeof pathsOrDataRoot?.vault === 'string' && pathsOrDataRoot.vault)
    ? resolve(expandHomePath(pathsOrDataRoot.vault))
    : (dataRoot ? join(dataRoot, 'VAULT') : '')

  if (wikiDir && hasV3WikiContent(wikiDir)) {
    return {
      layout: 'v3',
      rootDir: wikiDir,
      dirs: [...V3_WIKI_DIRS],
      bondDirs: ['02-BOND'],
      selfDir: '01-SELF',
      insightsDir: '03-INSIGHTS',
    }
  }
  return {
    layout: 'v2',
    rootDir: vaultDir,
    dirs: [...V2_VAULT_DIRS],
    bondDirs: ['02-USER', '03-RELATIONSHIP'],
    selfDir: '01-IDENTITY',
    insightsDir: '04-INSIGHTS',
  }
}

/**
 * 解析所有用到的路径。
 * @param {object} cfg - 插件配置
 * @param {string} [cfg.dataRoot] - 人格实例目录（**不配就自己挑一个，但绝不是包根**）
 * @param {string} [cfg.stateDir] - 运行时状态目录（默认 <dataRoot>\RUNTIME\state）
 * @returns {object} 全部路径
 */
export function resolvePaths(cfg = {}) {
  const root = PACKAGE_ROOT
  // 实例目录的默认位置（**绝不能是包根本身** —— 那会把人格写进插件包里）
  //   1) 显式配置的 dataRoot
  //   2) $DSH_HOME/personas/<名字>（DSH 自己的地盘，跟 profile 无关）
  //   3) <包>/instance/（兜底，已 gitignore）
  const fallbackRoot = process.env.DSH_HOME
    ? join(process.env.DSH_HOME, 'personas', (cfg.assistantName || 'default').replace(/\s+/g, '-'))
    : join(root, 'instance')
  const dataRoot = cfg.dataRoot ? resolve(expandHomePath(cfg.dataRoot)) : fallbackRoot
  const state = cfg.stateDir ? resolve(expandHomePath(cfg.stateDir)) : join(dataRoot, 'RUNTIME', 'state')
  return {
    // ── 包（机制）──────────────────────────────────────────
    root,
    prompts: join(root, 'RUNTIME', 'prompts'),
    manasProtocol: join(root, 'RUNTIME', 'manas-system'),
    scripts: join(root, 'RUNTIME', 'scripts'),
    docs: join(root, 'docs'),
    templates: join(root, 'templates'),
    registry: join(root, 'RUNTIME', 'manas-system', 'REGISTRY.json'),

    // ── 实例（人格与记忆）────────────────────────────────────
    dataRoot,
    identity: join(dataRoot, 'IDENTITY'),
    coreMd: join(dataRoot, 'IDENTITY', 'CORE.md'),
    // V3.0 Pharos「1 核 + 3 域」白盒目录（启动优先读取，缺失时回退 V2 VAULT/）
    wiki: join(dataRoot, 'WIKI'),
    wikiDomains: {
      self: join(dataRoot, 'WIKI', '01-SELF'),
      bond: join(dataRoot, 'WIKI', '02-BOND'),
      insights: join(dataRoot, 'WIKI', '03-INSIGHTS'),
    },
    archive: join(dataRoot, 'ARCHIVE'),
    vault: join(dataRoot, 'VAULT'),
    raw: join(dataRoot, 'RAW'),
    // 每日 RAW 日报（ingest 写 `YYYY-MM-DD.md`）——事实安全网/住相/搭讪素材都读这里
    rawConversations: join(dataRoot, 'RAW', 'conversations'),
    memory: join(dataRoot, 'MEMORY'),
    state,
    manasData: join(dataRoot, 'RUNTIME', 'manas-system', 'data'),
    snapshotLatest: join(dataRoot, 'SNAPSHOT_LATEST.md'),
    // SQLite 事实记忆（v1.1.0）：库由插件首次挂载自动迁移创建，落在数据目录而非包内
    memoryDir: join(dataRoot, 'RUNTIME', 'memory'),
    memoryDb: join(dataRoot, 'RUNTIME', 'memory', 'memory.db'),

    // ── 日志与指标 ─────────────────────────────────────────
    log: cfg.logPath ? resolve(expandHomePath(cfg.logPath)) : join(state, 'snapshot-probe.log'),
    metrics: cfg.metricsDir ? resolve(expandHomePath(cfg.metricsDir)) : join(dataRoot, 'RUNTIME', 'manas-system', 'data', 'snapshots', 'metrics'),
    proactiveLog: cfg.proactiveLogPath ? resolve(expandHomePath(cfg.proactiveLogPath)) : join(state, 'proactive.log'),
    proactiveState: cfg.proactiveStatePath ? resolve(expandHomePath(cfg.proactiveStatePath)) : join(state, 'proactive.json'),
    memorySystemLog: join(state, 'memory-system.log'),
    pluginLog: join(state, 'doubao-memory.log'),

    // ── DSH profile 元数据（读取 apiKeyEnvNames 等配置用）───
    //
    // ⚠️ 优先用 `DSH_PROFILE_DIR`（DSH 进程里就有这个环境变量），
    //    退回 `$DSH_HOME/profiles/$DSH_PROFILE`。
    profileDir: process.env.DSH_PROFILE_DIR
      ?? (process.env.DSH_HOME && process.env.DSH_PROFILE
        ? join(process.env.DSH_HOME, 'profiles', process.env.DSH_PROFILE)
        : null),
    profilePatch: process.env.DSH_PROFILE_DIR
      ? join(process.env.DSH_PROFILE_DIR, 'cordis.patch.yml')
      : (process.env.DSH_HOME && process.env.DSH_PROFILE
        ? join(process.env.DSH_HOME, 'profiles', process.env.DSH_PROFILE, 'cordis.patch.yml')
        : null),
  }
}
