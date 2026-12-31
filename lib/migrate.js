/**
 * Arupa v3.0 (Pharos) 零损安全迁移引擎（Expand → Migrate → Contract）。
 *
 * 目标布局（「1 核 + 3 域 + SQLite 单真源」）：
 *   - `IDENTITY/CORE.md`         ← 静态关系核（≤200 字，已有原样保留，缺失时确定性合成）
 *   - `WIKI/01-SELF/<name>`      ← `VAULT/01-IDENTITY/<name>`
 *   - `WIKI/02-BOND/user__<name>`← `VAULT/02-USER/<name>`（保留来源前缀防重名覆盖）
 *   - `WIKI/02-BOND/rel__<name>` ← `VAULT/03-RELATIONSHIP/<name>`
 *   - `WIKI/03-INSIGHTS/<name>`  ← `VAULT/04-INSIGHTS/<name>`
 *   - `ARCHIVE/v2-pre-pharos-<stamp>/` ← 完整整包备份 + `05-PROJECTS/` + `00/06/07/08` 元文件
 *   - `RUNTIME/state/legacy-08-logs.md` ← 原 `VAULT/08-LOGS.md` 留档副本
 *   - `RUNTIME/memory/memory.db*` / `RUNTIME/state/*`（排除易失 `.tmp/.lock/.log`）/ `manas-latent/*` / `manas/*` / `RAW/*` / `MEMORY.md` / `SNAPSHOT_LATEST.md` 无损继承
 *
 * 安全与完整性铁律：
 *   1. 全链路 `lstatSync`（直调捕获 ENOENT，拒绝悬空符号链接与 NTFS junction）+ 逐段祖先防穿越 + `realpathSync` 包含校验；
 *   2. `planMigration()` 严格只读（0 写入）；
 *   3. `applyMigration()` 原地模式先整包备份 + 从已校验备份写入 `WIKI/`（原子临时文件 + rename）+ 同一回滚守卫覆盖 manifest 落盘；
 *   4. `applyMigration(src, { cloneTo })` 无损克隆模式（`--from-dsh`）对源目录严格只读，realpath 级防重叠，物理拷贝全部 `plan.archived` 文件至目标 `ARCHIVE/cloned-from-dsh-<stamp>/VAULT-archived/`，SQLite 拷贝前后哈希稳定性校验；
 *   5. `rollbackMigration()` 改写活目录前全量校验备份 SHA-256（含 `force` 迁移前的 `WIKI-pre-migrate`），先写入 staging 目录再原子互换（失败 LIFO 还原），现行 `WIKI/` 转入 `ARCHIVE/` 留存。
 */

import { createHash } from 'node:crypto'
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { expandHomePath, resolveActiveWikiLayout } from './paths.js'
import { writeFileAtomicSync } from './statefile.js'

export const MIGRATION_MANIFEST_VERSION = 1

const LEGACY_META_FILES = new Set(['00-INDEX.MD', '06-SCHEMA.MD', '07-INDEX.MD', '08-LOGS.MD'])
const CORE_MAX_CHARS = 200
const ARCHIVE_REF_RE = /^[A-Za-z0-9._-]+$/
const SQLITE_COPY_FILES = new Set(['memory.db', 'memory.db-wal', 'memory.db-journal'])
const EPHEMERAL_STATE_RE = /\.(?:tmp|lock|log)$/i
const ROOT_PERSONA_FILES = ['MEMORY.md', 'SNAPSHOT_LATEST.md']
let tmpSeq = 0

const DOMAIN_MAP = Object.freeze([
  { from: '01-IDENTITY', to: '01-SELF', prefix: '' },
  { from: '02-USER', to: '02-BOND', prefix: 'user__' },
  { from: '03-RELATIONSHIP', to: '02-BOND', prefix: 'rel__' },
  { from: '04-INSIGHTS', to: '03-INSIGHTS', prefix: '' },
])

function makeStamp(now = Date.now()) {
  const d = now instanceof Date ? now : new Date(Number(now) || Date.now())
  const p = (n, w = 2) => String(n).padStart(w, '0')
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`
}

function makeStageName(prefix, stamp) {
  return `${prefix}.${stamp}-${process.pid}-${++tmpSeq}`
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function lstatOrNull(targetPath) {
  try {
    return lstatSync(targetPath)
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return null
    throw err
  }
}

/**
 * 直接使用 lstatSync 检查路径（含悬空符号链接与 NTFS junction），绝不使用 existsSync 预判。
 */
function assertNotSymlinkIfExists(targetPath, label = targetPath) {
  const st = lstatOrNull(targetPath)
  if (!st) return null
  if (st.isSymbolicLink()) {
    throw new Error(`MIGRATION_SYMLINK_REJECTED: ${label} is a symbolic link or junction`)
  }
  return st
}

function assertRealDir(dirPath, label = dirPath) {
  const st = assertNotSymlinkIfExists(dirPath, label)
  if (!st || !st.isDirectory()) {
    throw new Error(`MIGRATION_DIR_INVALID: ${label} is missing or not a directory`)
  }
  return st
}

function isStrictlyInside(parentDir, childPath) {
  const rel = relative(resolve(parentDir), resolve(childPath))
  return Boolean(rel && rel !== '.' && rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel))
}

function isEqualOrInside(parentDir, childPath) {
  const rel = relative(resolve(parentDir), resolve(childPath))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel))
}

function assertContainedReal(rootDir, targetPath, label, allowEqual = false) {
  const realRoot = realpathSync(rootDir)
  const realTarget = realpathSync(targetPath)
  const ok = allowEqual ? isEqualOrInside(realRoot, realTarget) : isStrictlyInside(realRoot, realTarget)
  if (!ok) {
    throw new Error(`MIGRATION_PATH_ESCAPE: ${label}`)
  }
}

/**
 * 规范化可能尚未完全存在的目标路径：逐级向上找到最近已存在祖先并 realpathSync，
 * 同时拒绝目标路径本身或其待创建层级下已存在的符号链接/junction。
 */
function canonicalizeMaybeMissing(targetPath) {
  const abs = resolve(String(targetPath ?? ''))
  const missingSegments = []
  let cur = abs
  while (true) {
    const st = lstatOrNull(cur)
    if (st) {
      if (st.isSymbolicLink()) {
        throw new Error(`MIGRATION_SYMLINK_REJECTED: ${cur} is a symbolic link or junction`)
      }
      const realBase = realpathSync(cur)
      return missingSegments.length ? resolve(realBase, ...missingSegments.reverse()) : realBase
    }
    const parent = dirname(cur)
    if (parent === cur) return abs
    missingSegments.push(basename(cur))
    cur = parent
  }
}

/**
 * 从 rootDir 逐段向下检查每个中间目录非符号链接且位于 realpath(rootDir) 内；
 * `create=true` 时按段安全创建目录。
 */
function walkAndEnsureRealDir(rootDir, targetDir, create = false) {
  const absRoot = resolve(rootDir)
  const absTarget = resolve(targetDir)
  if (!isEqualOrInside(absRoot, absTarget)) {
    throw new Error(`MIGRATION_PATH_ESCAPE: ${targetDir}`)
  }
  const rel = relative(absRoot, absTarget)
  if (!rel) return absRoot
  const segments = rel.split(/[\\/]+/).filter(Boolean)
  let cur = absRoot
  for (const seg of segments) {
    if (seg === '..' || seg === '.') {
      throw new Error(`MIGRATION_PATH_ESCAPE: ${targetDir}`)
    }
    cur = join(cur, seg)
    const st = assertNotSymlinkIfExists(cur, cur)
    if (!st) {
      if (!create) return null
      mkdirSync(cur)
      assertNotSymlinkIfExists(cur, cur)
    } else if (!st.isDirectory()) {
      throw new Error(`MIGRATION_DIR_INVALID: ${cur} is not a directory`)
    }
    assertContainedReal(absRoot, cur, cur)
  }
  return cur
}

function ensureRealSubdir(rootDir, relPosix) {
  const segments = String(relPosix ?? '').split('/').filter(Boolean)
  if (!segments.length || segments.some((s) => s === '..' || s === '.' || s.includes('\\') || s.includes(':'))) {
    throw new Error(`MIGRATION_PATH_ESCAPE: ${relPosix}`)
  }
  const target = resolve(rootDir, ...segments)
  if (!isStrictlyInside(rootDir, target)) {
    throw new Error(`MIGRATION_PATH_ESCAPE: ${relPosix}`)
  }
  return walkAndEnsureRealDir(rootDir, target, true)
}

function validateManifestRel(rel, label = 'manifest rel') {
  if (typeof rel !== 'string' || !rel.trim()) {
    throw new Error(`ROLLBACK_MANIFEST_PATH_INVALID: empty or non-string ${label}`)
  }
  if (rel.includes('\\') || rel.includes(':') || /[\x00-\x1f]/.test(rel) || isAbsolute(rel) || rel.startsWith('/') || rel.endsWith('/')) {
    throw new Error(`ROLLBACK_MANIFEST_PATH_INVALID: ${rel}`)
  }
  const segs = rel.split('/')
  if (segs.some((s) => !s || s === '.' || s === '..')) {
    throw new Error(`ROLLBACK_MANIFEST_PATH_INVALID: ${rel}`)
  }
  return segs
}

function listDirFilesSafe(dirPath, rootForCheck) {
  const out = []
  const st = assertNotSymlinkIfExists(dirPath, dirPath)
  if (!st) return out
  assertRealDir(dirPath, dirPath)
  assertContainedReal(rootForCheck, dirPath, dirPath)
  const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    const full = join(dirPath, entry.name)
    const est = assertNotSymlinkIfExists(full, full)
    if (!est) continue
    if (est.isFile()) {
      assertContainedReal(rootForCheck, full, full)
      out.push({ name: entry.name, path: full })
    }
  }
  return out
}

function listTreeFilesSafe(dirPath, rootForCheck, baseRel = '') {
  const out = []
  const st = assertNotSymlinkIfExists(dirPath, dirPath)
  if (!st) return out
  assertRealDir(dirPath, dirPath)
  assertContainedReal(rootForCheck, dirPath, dirPath)
  const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    const full = join(dirPath, entry.name)
    const rel = baseRel ? `${baseRel}/${entry.name}` : entry.name
    const est = assertNotSymlinkIfExists(full, full)
    if (!est) continue
    if (est.isDirectory()) {
      out.push(...listTreeFilesSafe(full, rootForCheck, rel))
    } else if (est.isFile()) {
      assertContainedReal(rootForCheck, full, full)
      out.push({ rel, path: full })
    }
  }
  return out
}

/**
 * 原子且全校验的文件复制：
 *   - 源/目标逐段防 symlink/junction 并校验 realpath 包含关系；
 *   - 写入同目录唯一临时文件 → 校验 SHA-256（含 optional expectedHash）→ rename 落位；
 *   - 任何错误/哈希不符立即删除临时文件，不留半写入脏目标。
 */
function copyFileVerified(srcPath, dstPath, { srcRoot, dstRoot, expectedHash = null } = {}) {
  const srcStat = assertNotSymlinkIfExists(srcPath, srcPath)
  if (!srcStat || !srcStat.isFile()) {
    throw new Error(`MIGRATION_SRC_INVALID: ${srcPath}`)
  }
  if (srcRoot) assertContainedReal(srcRoot, srcPath, srcPath)

  const parentDir = dirname(resolve(dstPath))
  if (dstRoot) {
    if (!isStrictlyInside(dstRoot, dstPath)) {
      throw new Error(`MIGRATION_PATH_ESCAPE: ${dstPath}`)
    }
    walkAndEnsureRealDir(dstRoot, parentDir, true)
    assertContainedReal(dstRoot, parentDir, parentDir, true)
  } else {
    mkdirSync(parentDir, { recursive: true })
  }
  const existingDst = assertNotSymlinkIfExists(dstPath, dstPath)
  if (existingDst && existingDst.isDirectory()) {
    throw new Error(`MIGRATION_DST_IS_DIR: ${dstPath}`)
  }

  const srcHash = sha256File(srcPath)
  if (expectedHash && srcHash !== expectedHash) {
    throw new Error(`MIGRATION_HASH_MISMATCH: source ${srcPath}`)
  }
  const tmpPath = `${dstPath}.arupa-tmp-${process.pid}-${++tmpSeq}`
  try {
    copyFileSync(srcPath, tmpPath)
    const dstHash = sha256File(tmpPath)
    if (dstHash !== srcHash) {
      throw new Error(`MIGRATION_HASH_MISMATCH: ${dstPath}`)
    }
    renameSync(tmpPath, dstPath)
    return dstHash
  } catch (err) {
    try { rmSync(tmpPath, { force: true }) } catch { /* ignore */ }
    throw err
  }
}

function stripFrontmatterAndMd(text) {
  return String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/^>\s*/gm, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function sliceCodePoints(str, maxLen) {
  const cps = Array.from(String(str ?? ''))
  return cps.length <= maxLen ? cps.join('') : cps.slice(0, maxLen).join('')
}

function synthesizeCoreMd(identityDir, rootForCheck) {
  const st = assertNotSymlinkIfExists(identityDir, identityDir)
  if (!st) return null
  assertRealDir(identityDir, identityDir)
  assertContainedReal(rootForCheck, identityDir, identityDir)
  const pieces = []
  for (const fname of ['IDENTITY.md', 'SOUL.md']) {
    const f = join(identityDir, fname)
    const fst = assertNotSymlinkIfExists(f, f)
    if (!fst || !fst.isFile()) continue
    assertContainedReal(rootForCheck, f, f)
    const txt = stripFrontmatterAndMd(readFileSync(f, 'utf8'))
    if (txt) pieces.push(txt)
  }
  if (!pieces.length) return null
  const prefix = '# CORE\n\n'
  const budget = CORE_MAX_CHARS - Array.from(prefix).length - 2
  const combined = sliceCodePoints(pieces.join(' '), budget).trim()
  const body = `${prefix}${combined}\n`
  return Array.from(body).length <= CORE_MAX_CHARS
    ? body
    : `${sliceCodePoints(body, CORE_MAX_CHARS - 2).trim()}…\n`
}

function isEphemeralStateFile(relPath) {
  const name = basename(relPath)
  return EPHEMERAL_STATE_RE.test(name) || name.includes('.arupa-tmp-')
}

function collectRuntimePreservePlan(dataRoot) {
  const preserve = []
  const runtimeDir = walkAndEnsureRealDir(dataRoot, join(dataRoot, 'RUNTIME'), false)
  if (runtimeDir) {
    const memDir = walkAndEnsureRealDir(dataRoot, join(runtimeDir, 'memory'), false)
    if (memDir) {
      // 拷贝 memory.db / -wal / -journal；跳过易失共享内存索引 memory.db-shm（SQLite 会自动重建）
      for (const f of listDirFilesSafe(memDir, dataRoot)) {
        if (SQLITE_COPY_FILES.has(f.name)) {
          preserve.push({ rel: `RUNTIME/memory/${f.name}`, path: f.path, isSqlite: true })
        }
      }
    }
    const stateDir = walkAndEnsureRealDir(dataRoot, join(runtimeDir, 'state'), false)
    if (stateDir) {
      // 保留全部非易失运行态文件（proactive.json / proactive-themes.json / phase-runs.json / last-*.json / latent-* / fact-memory.* / views 等）
      for (const f of listTreeFilesSafe(stateDir, dataRoot, 'RUNTIME/state')) {
        if (isEphemeralStateFile(f.rel)) continue
        preserve.push({ rel: f.rel, path: f.path, isSqlite: false })
      }
    }
    const manasDataDir = walkAndEnsureRealDir(dataRoot, join(runtimeDir, 'manas-system', 'data'), false)
    if (manasDataDir) {
      for (const sub of ['manas-latent', 'manas']) {
        const manasSubDir = walkAndEnsureRealDir(dataRoot, join(manasDataDir, sub), false)
        if (manasSubDir) {
          for (const f of listTreeFilesSafe(manasSubDir, dataRoot, `RUNTIME/manas-system/data/${sub}`)) {
            preserve.push({ rel: f.rel, path: f.path, isSqlite: false })
          }
        }
      }
    }
  }
  const rawDir = join(dataRoot, 'RAW')
  if (assertNotSymlinkIfExists(rawDir, 'RAW')) {
    for (const f of listTreeFilesSafe(rawDir, dataRoot, 'RAW')) {
      preserve.push({ rel: f.rel, path: f.path, isSqlite: false })
    }
  }
  for (const rootFile of ROOT_PERSONA_FILES) {
    const abs = join(dataRoot, rootFile)
    const st = assertNotSymlinkIfExists(abs, rootFile)
    if (st && st.isFile()) {
      assertContainedReal(dataRoot, abs, rootFile)
      preserve.push({ rel: rootFile, path: abs, isSqlite: false })
    }
  }
  return preserve
}

/**
 * 纯只读规划 v2 → v3「1 核 + 3 域」迁移（零磁盘写入）。
 *
 * @param {string} dataRoot
 * @param {object} [opts]
 * @returns {object} 完整迁移计划、冲突与归档清单
 */
export function planMigration(dataRoot, opts = {}) {
  const root = resolve(expandHomePath(String(dataRoot ?? '')))
  if (!root || !lstatOrNull(root)) {
    throw new Error(`MIGRATION_ROOT_MISSING: ${dataRoot}`)
  }
  assertRealDir(root, 'dataRoot')

  const vaultDir = join(root, 'VAULT')
  const wikiDir = join(root, 'WIKI')
  const identityDir = join(root, 'IDENTITY')
  const archiveDir = join(root, 'ARCHIVE')
  const vaultStat = assertNotSymlinkIfExists(vaultDir, 'VAULT')
  const wikiStat = assertNotSymlinkIfExists(wikiDir, 'WIKI')
  const idStat = assertNotSymlinkIfExists(identityDir, 'IDENTITY')
  assertNotSymlinkIfExists(archiveDir, 'ARCHIVE')

  const active = resolveActiveWikiLayout(root)
  const hasVault = Boolean(vaultStat && vaultStat.isDirectory())
  const hasWiki = Boolean(wikiStat && wikiStat.isDirectory() && active.layout === 'v3')
  const alreadyV3 = hasWiki && !hasVault

  const moves = []
  const archived = []
  const conflicts = []
  const legacyLogs = []
  const seenTargets = new Set()

  if (hasVault) {
    assertRealDir(vaultDir, 'VAULT')
    assertContainedReal(root, vaultDir, 'VAULT')

    for (const rule of DOMAIN_MAP) {
      const srcDir = join(vaultDir, rule.from)
      const srcStat = assertNotSymlinkIfExists(srcDir, `VAULT/${rule.from}`)
      if (!srcStat) continue
      for (const f of listDirFilesSafe(srcDir, root)) {
        if (!f.name.toLowerCase().endsWith('.md')) {
          archived.push({ fromRel: `VAULT/${rule.from}/${f.name}`, reason: 'non-md-asset', sha256: sha256File(f.path) })
          continue
        }
        const targetName = `${rule.prefix}${f.name}`
        const toRel = `WIKI/${rule.to}/${targetName}`
        if (seenTargets.has(toRel)) {
          conflicts.push({ toRel, fromRel: `VAULT/${rule.from}/${f.name}`, reason: 'duplicate-target' })
          continue
        }
        seenTargets.add(toRel)
        moves.push({
          fromRel: `VAULT/${rule.from}/${f.name}`,
          toRel,
          domain: rule.to,
          sha256: sha256File(f.path),
        })
      }
      const subEntries = readdirSync(srcDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of subEntries) {
        const subFull = join(srcDir, entry.name)
        const subStat = assertNotSymlinkIfExists(subFull, subFull)
        if (subStat && subStat.isDirectory()) {
          for (const nf of listTreeFilesSafe(subFull, root, `VAULT/${rule.from}/${entry.name}`)) {
            archived.push({ fromRel: nf.rel, reason: 'nested-subdir-archived', sha256: sha256File(nf.path) })
          }
        }
      }
    }

    const projectsDir = join(vaultDir, '05-PROJECTS')
    if (assertNotSymlinkIfExists(projectsDir, 'VAULT/05-PROJECTS')) {
      for (const f of listTreeFilesSafe(projectsDir, root, 'VAULT/05-PROJECTS')) {
        archived.push({ fromRel: f.rel, reason: 'retired-05-projects', sha256: sha256File(f.path) })
      }
    }

    const topEntries = readdirSync(vaultDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    const mappedDirs = new Set([...DOMAIN_MAP.map((r) => r.from), '05-PROJECTS'])
    for (const entry of topEntries) {
      const full = join(vaultDir, entry.name)
      const est = assertNotSymlinkIfExists(full, full)
      if (!est) continue
      if (est.isFile()) {
        assertContainedReal(root, full, full)
        const upper = entry.name.toUpperCase()
        const fileHash = sha256File(full)
        if (upper === '08-LOGS.MD') {
          legacyLogs.push({ fromRel: `VAULT/${entry.name}`, toRel: 'RUNTIME/state/legacy-08-logs.md', sha256: fileHash })
          archived.push({ fromRel: `VAULT/${entry.name}`, reason: 'moved-to-runtime-state', sha256: fileHash })
        } else if (LEGACY_META_FILES.has(upper)) {
          archived.push({ fromRel: `VAULT/${entry.name}`, reason: 'retired-vault-meta', sha256: fileHash })
        } else {
          archived.push({ fromRel: `VAULT/${entry.name}`, reason: 'vault-top-level-archived', sha256: fileHash })
        }
      } else if (est.isDirectory() && !mappedDirs.has(entry.name)) {
        for (const f of listTreeFilesSafe(full, root, `VAULT/${entry.name}`)) {
          archived.push({ fromRel: f.rel, reason: 'unmapped-vault-dir-archived', sha256: sha256File(f.path) })
        }
      }
    }
  }

  const corePath = join(identityDir, 'CORE.md')
  let coreAction = 'none'
  let synthesizedCore = null
  const coreStat = idStat ? assertNotSymlinkIfExists(corePath, 'IDENTITY/CORE.md') : null
  if (coreStat && coreStat.isFile()) {
    assertContainedReal(root, corePath, 'IDENTITY/CORE.md')
    coreAction = 'preserve'
  } else if (idStat && idStat.isDirectory()) {
    synthesizedCore = synthesizeCoreMd(identityDir, root)
    if (synthesizedCore) coreAction = 'synthesize'
  }

  const identityFiles = idStat && idStat.isDirectory()
    ? listTreeFilesSafe(identityDir, root, 'IDENTITY').map((f) => ({ rel: f.rel, sha256: sha256File(f.path) }))
    : []

  const preservedRuntime = collectRuntimePreservePlan(root).map((f) => ({
    rel: f.rel,
    isSqlite: f.isSqlite,
    sha256: sha256File(f.path),
  }))

  return {
    version: MIGRATION_MANIFEST_VERSION,
    dataRoot: root,
    detectedLayout: active.layout,
    alreadyV3,
    hasVault,
    hasWiki,
    coreAction,
    synthesizedCorePreview: opts.includeCorePreview ? synthesizedCore : undefined,
    moves,
    legacyLogs,
    archived,
    conflicts,
    identityFiles,
    preservedRuntime,
    cloneTo: opts.cloneTo ? resolve(expandHomePath(String(opts.cloneTo))) : null,
  }
}

function uniqueArchiveDir(archiveRoot, prefix, stamp) {
  let candidate = join(archiveRoot, `${prefix}-${stamp}`)
  let n = 1
  while (lstatOrNull(candidate)) {
    candidate = join(archiveRoot, `${prefix}-${stamp}-${n++}`)
  }
  return candidate
}

/**
 * 执行迁移：
 *   - 默认原地模式（`!opts.cloneTo`）：整包备份 → 从已校验备份写 `WIKI/` → 归档 `VAULT/` → 写 manifest（全程同守卫回滚）；
 *   - 无损克隆模式（`opts.cloneTo`）：源目录 100% 只读，realpath 级防重叠，物理归档全部 `plan.archived` 文件与运行态，SQLite 拷贝稳定性校验。
 *
 * @param {string} dataRoot
 * @param {object} [opts]
 * @returns {object}
 */
export function applyMigration(dataRoot, opts = {}) {
  const root = resolve(expandHomePath(String(dataRoot ?? '')))
  const plan = planMigration(root, { includeCorePreview: true, cloneTo: opts.cloneTo })
  if (plan.conflicts.length > 0) {
    throw new Error(`MIGRATION_CONFLICT: ${plan.conflicts.map((c) => c.toRel).join(', ')}`)
  }
  const stamp = makeStamp(opts.now)

  // ── 分支 A：无损克隆转换（--from-dsh <src> --to <dst>）──
  if (opts.cloneTo) {
    const rawDst = resolve(expandHomePath(String(opts.cloneTo)))
    const realSrc = realpathSync(root)
    const realDst = canonicalizeMaybeMissing(rawDst)
    if (isEqualOrInside(realSrc, realDst) || isEqualOrInside(realDst, realSrc)) {
      throw new Error('MIGRATION_CLONE_OVERLAP: cloneTo must be disjoint from source dataRoot')
    }
    // Check mixed VAULT + ANY non-empty WIKI (independent of active.layout) before touching target directory
    let sourceWikiFiles = []
    if (plan.hasVault) {
      const srcWikiStat = assertNotSymlinkIfExists(join(root, 'WIKI'), 'WIKI')
      if (srcWikiStat) {
        assertRealDir(join(root, 'WIKI'), 'WIKI')
        sourceWikiFiles = listTreeFilesSafe(join(root, 'WIKI'), root, 'WIKI')
        if (sourceWikiFiles.length > 0 && !opts.force) {
          throw new Error('MIGRATION_MIXED_SOURCE: source contains both VAULT/ and non-empty WIKI/')
        }
      }
    }

    const existingDstStat = lstatOrNull(rawDst)
    if (existingDstStat) {
      assertRealDir(rawDst, 'cloneTo')
      const existing = readdirSync(rawDst)
      if (existing.length > 0 && !opts.allowNonEmpty) {
        throw new Error(`MIGRATION_CLONE_NON_EMPTY: ${rawDst}`)
      }
    } else {
      mkdirSync(rawDst, { recursive: true })
    }
    assertRealDir(rawDst, 'cloneTo')
    const dst = realpathSync(rawDst)

    const archiveRoot = ensureRealSubdir(dst, 'ARCHIVE')
    const cloneMetaDir = uniqueArchiveDir(archiveRoot, 'cloned-from-dsh', stamp)
    mkdirSync(cloneMetaDir)
    assertRealDir(cloneMetaDir, 'cloneMetaDir')

    // Snapshot SQLite files before copy to catch concurrent writes (live DSH process)
    const sqlitePre = []
    for (const rf of plan.preservedRuntime) {
      if (!rf.isSqlite) continue
      const src = resolve(root, ...rf.rel.split('/'))
      const st = statSync(src)
      sqlitePre.push({ rel: rf.rel, src, size: st.size, mtimeMs: st.mtimeMs, sha256: rf.sha256 })
    }

    const copiedFiles = []
    const archivedCopies = []
    const sourceWikiBackupEntries = []

    // 1) Copy IDENTITY/ verbatim + optional synthesized CORE.md
    for (const idf of plan.identityFiles) {
      const src = resolve(root, ...idf.rel.split('/'))
      const out = resolve(dst, ...idf.rel.split('/'))
      const h = copyFileVerified(src, out, { srcRoot: root, dstRoot: dst, expectedHash: idf.sha256 })
      copiedFiles.push({ fromRel: idf.rel, toRel: idf.rel, sha256: h })
    }
    let coreSynthesized = false
    if (plan.coreAction === 'synthesize' && plan.synthesizedCorePreview) {
      ensureRealSubdir(dst, 'IDENTITY')
      const coreOut = join(dst, 'IDENTITY', 'CORE.md')
      assertNotSymlinkIfExists(coreOut, 'cloneTo/IDENTITY/CORE.md')
      writeFileAtomicSync(coreOut, plan.synthesizedCorePreview)
      coreSynthesized = true
    }

    // 2) Mixed source forced backup of pre-existing source WIKI/
    if (sourceWikiFiles.length > 0 && opts.force) {
      const wikiSrcBackupDir = ensureRealSubdir(cloneMetaDir, 'WIKI-source-backup')
      for (const wf of sourceWikiFiles) {
        const relInside = wf.rel.slice('WIKI/'.length)
        const out = resolve(wikiSrcBackupDir, ...relInside.split('/'))
        const h = copyFileVerified(wf.path, out, { srcRoot: root, dstRoot: wikiSrcBackupDir })
        sourceWikiBackupEntries.push({ rel: relInside, sha256: h })
        copiedFiles.push({ fromRel: wf.rel, toRel: `ARCHIVE/${basename(cloneMetaDir)}/WIKI-source-backup/${relInside}`, sha256: h })
      }
    }

    // 3) Build V3 WIKI/ (either convert from VAULT/ or copy existing WIKI/)
    ensureRealSubdir(dst, 'WIKI/01-SELF')
    ensureRealSubdir(dst, 'WIKI/02-BOND')
    ensureRealSubdir(dst, 'WIKI/03-INSIGHTS')
    if (plan.hasVault) {
      for (const mv of plan.moves) {
        const src = resolve(root, ...mv.fromRel.split('/'))
        const out = resolve(dst, ...mv.toRel.split('/'))
        const h = copyFileVerified(src, out, { srcRoot: root, dstRoot: dst, expectedHash: mv.sha256 })
        copiedFiles.push({ fromRel: mv.fromRel, toRel: mv.toRel, sha256: h })
      }
    } else if (plan.hasWiki) {
      for (const wf of listTreeFilesSafe(join(root, 'WIKI'), root, 'WIKI')) {
        const out = resolve(dst, ...wf.rel.split('/'))
        const h = copyFileVerified(wf.path, out, { srcRoot: root, dstRoot: dst })
        copiedFiles.push({ fromRel: wf.rel, toRel: wf.rel, sha256: h })
      }
    }

    // 4) Physically copy ALL archived VAULT files (05-PROJECTS, 00/06/07/08, nested subdirs, non-md assets)
    if (plan.archived.length > 0) {
      const vaultArchivedDir = ensureRealSubdir(cloneMetaDir, 'VAULT-archived')
      for (const item of plan.archived) {
        if (!item.fromRel.startsWith('VAULT/')) {
          throw new Error(`MIGRATION_PATH_ESCAPE: unexpected archived path ${item.fromRel}`)
        }
        const relInsideVault = item.fromRel.slice('VAULT/'.length)
        const src = resolve(root, ...item.fromRel.split('/'))
        const out = resolve(vaultArchivedDir, ...relInsideVault.split('/'))
        const h = copyFileVerified(src, out, { srcRoot: root, dstRoot: vaultArchivedDir, expectedHash: item.sha256 })
        const toRel = `ARCHIVE/${basename(cloneMetaDir)}/VAULT-archived/${relInsideVault}`
        archivedCopies.push({ fromRel: item.fromRel, toRel, reason: item.reason, sha256: h })
        copiedFiles.push({ fromRel: item.fromRel, toRel, sha256: h })
      }
    }

    // 5a) Backup ANY pre-existing dst/RUNTIME/state/legacy-08-logs.md BEFORE Step 5 overwrites it
    const legacyLogDstPath = join(dst, 'RUNTIME', 'state', 'legacy-08-logs.md')
    let legacyLogPrevBackedUp = false
    if (plan.legacyLogs.length > 0) {
      const dstStateDir = walkAndEnsureRealDir(dst, join(dst, 'RUNTIME', 'state'), false)
      if (dstStateDir) {
        const preTargetLog = assertNotSymlinkIfExists(legacyLogDstPath, legacyLogDstPath)
        if (preTargetLog && preTargetLog.isFile()) {
          assertContainedReal(dst, legacyLogDstPath, legacyLogDstPath)
          const prevBackup = join(cloneMetaDir, 'legacy-08-logs.prev.md')
          copyFileVerified(legacyLogDstPath, prevBackup, { srcRoot: dst, dstRoot: cloneMetaDir })
          legacyLogPrevBackedUp = true
        }
      }
    }

    // 5) Copy runtime state, SQLite, manas-latent, manas, RAW, MEMORY.md, SNAPSHOT_LATEST.md
    for (const rf of plan.preservedRuntime) {
      const src = resolve(root, ...rf.rel.split('/'))
      const out = resolve(dst, ...rf.rel.split('/'))
      const h = copyFileVerified(src, out, { srcRoot: root, dstRoot: dst, expectedHash: rf.isSqlite ? rf.sha256 : null })
      copiedFiles.push({ fromRel: rf.rel, toRel: rf.rel, sha256: h })
    }

    // 6) Copy legacy 08-LOGS.md into target RUNTIME/state/ (target pre-existing file already backed up in 5a)
    for (const lf of plan.legacyLogs) {
      const src = resolve(root, ...lf.fromRel.split('/'))
      const out = resolve(dst, ...lf.toRel.split('/'))
      const h = copyFileVerified(src, out, { srcRoot: root, dstRoot: dst, expectedHash: lf.sha256 })
      copiedFiles.push({ fromRel: lf.fromRel, toRel: lf.toRel, sha256: h })
    }

    // Post-copy SQLite stability check: abort if source mutated while cloning
    for (const s of sqlitePre) {
      const postStat = statSync(s.src)
      const postHash = sha256File(s.src)
      if (postStat.size !== s.size || postStat.mtimeMs !== s.mtimeMs || postHash !== s.sha256) {
        throw new Error(`MIGRATION_SOURCE_MUTATED: ${s.rel} changed during clone (stop DSH and retry)`)
      }
    }

    const manifest = {
      version: MIGRATION_MANIFEST_VERSION,
      mode: 'clone',
      createdAt: new Date(Number(opts.now) || Date.now()).toISOString(),
      sourceRoot: root,
      targetRoot: dst,
      coreSynthesized,
      legacyLogPrevBackedUp,
      copiedCount: copiedFiles.length,
      copiedFiles,
      archivedCopies,
      archivedFromSource: plan.archived,
      sourceWikiBackupEntries,
    }
    const manifestPath = join(cloneMetaDir, 'MIGRATION-MANIFEST.json')
    writeFileAtomicSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
    opts.onMigrated?.({ mode: 'clone', dataRoot: dst, archiveDir: cloneMetaDir, manifestPath })
    return {
      status: 'cloned',
      mode: 'clone',
      sourceRoot: root,
      targetRoot: dst,
      archiveDir: cloneMetaDir,
      manifestPath,
      migratedCount: plan.moves.length,
      copiedCount: copiedFiles.length,
      coreSynthesized,
      archivedCount: plan.archived.length,
      archivedCopiedCount: archivedCopies.length,
    }
  }

  // ── 分支 B：原地零损迁移（--apply）──
  if (plan.alreadyV3 && !opts.force) {
    return {
      status: 'already-v3',
      mode: 'in-place',
      noop: true,
      dataRoot: root,
      migratedCount: 0,
      archivedCount: 0,
    }
  }
  if (!plan.hasVault) {
    return {
      status: 'no-vault',
      mode: 'in-place',
      noop: true,
      dataRoot: root,
      migratedCount: 0,
      archivedCount: 0,
    }
  }
  const wikiDir = join(root, 'WIKI')
  const preWikiStat = assertNotSymlinkIfExists(wikiDir, 'WIKI')
  let preForceWikiEntries = []
  if (preWikiStat) {
    assertRealDir(wikiDir, 'WIKI')
    const wikiFiles = listTreeFilesSafe(wikiDir, root, 'WIKI')
    if (wikiFiles.length > 0 && !opts.force) {
      throw new Error(`MIGRATION_WIKI_EXISTS: ${wikiDir} already contains ${wikiFiles.length} file(s)`)
    }
    if (wikiFiles.length > 0 && opts.force) {
      preForceWikiEntries = wikiFiles.map((wf) => ({
        rel: wf.rel.slice('WIKI/'.length),
        sha256: sha256File(wf.path),
      }))
    }
  }

  const archiveRoot = ensureRealSubdir(root, 'ARCHIVE')
  const archiveDir = uniqueArchiveDir(archiveRoot, 'v2-pre-pharos', stamp)
  const vaultBackupDir = join(archiveDir, 'VAULT-backup')
  const idBackupDir = join(archiveDir, 'IDENTITY-backup')
  mkdirSync(vaultBackupDir, { recursive: true })
  mkdirSync(idBackupDir, { recursive: true })

  // 1) Full pre-migration backup with atomic verified copies
  const vaultTree = listTreeFilesSafe(join(root, 'VAULT'), root, 'VAULT')
  const vaultBackupEntries = []
  const vaultBackupHashMap = new Map()
  for (const vf of vaultTree) {
    const relInside = vf.rel.slice('VAULT/'.length)
    const dst = resolve(vaultBackupDir, ...relInside.split('/'))
    const h = copyFileVerified(vf.path, dst, { srcRoot: root, dstRoot: archiveDir })
    vaultBackupEntries.push({ rel: relInside, sha256: h })
    vaultBackupHashMap.set(vf.rel, h)
  }
  const idBackupEntries = []
  for (const idf of plan.identityFiles) {
    const relInside = idf.rel.slice('IDENTITY/'.length)
    const dst = resolve(idBackupDir, ...relInside.split('/'))
    const h = copyFileVerified(resolve(root, ...idf.rel.split('/')), dst, { srcRoot: root, dstRoot: archiveDir, expectedHash: idf.sha256 })
    idBackupEntries.push({ rel: relInside, sha256: h })
  }

  // Backup any pre-existing RUNTIME/state/legacy-08-logs.md before overwriting
  const legacyLogTarget = join(root, 'RUNTIME', 'state', 'legacy-08-logs.md')
  const preLegacyLogStat = plan.legacyLogs.length ? assertNotSymlinkIfExists(legacyLogTarget, legacyLogTarget) : null
  let legacyLogBackupPath = null
  if (preLegacyLogStat && preLegacyLogStat.isFile()) {
    legacyLogBackupPath = join(archiveDir, 'legacy-08-logs.prev.md')
    copyFileVerified(legacyLogTarget, legacyLogBackupPath, { srcRoot: root, dstRoot: archiveDir })
  }

  // Backup existing WIKI/ if opts.force overwrites a non-empty WIKI/
  const wikiStageDir = join(root, makeStageName('WIKI.__migrate_stage__', stamp))
  let wikiPreForceBackup = null
  const retiredVaultDir = join(archiveDir, 'VAULT-retired')
  const manifestPath = join(archiveDir, 'MIGRATION-MANIFEST.json')
  let coreSynthesized = false
  let coreWasCreated = false
  let vaultRetired = false
  let wikiSwappedIn = false
  let legacyLogWritten = false
  const migratedEntries = []

  try {
    // 2) Populate staging WIKI from VERIFIED VAULT-backup/ (eliminates backup/live race divergence)
    walkAndEnsureRealDir(root, wikiStageDir, true)
    ensureRealSubdir(wikiStageDir, '01-SELF')
    ensureRealSubdir(wikiStageDir, '02-BOND')
    ensureRealSubdir(wikiStageDir, '03-INSIGHTS')
    for (const mv of plan.moves) {
      const relInside = mv.fromRel.slice('VAULT/'.length)
      const srcFromBackup = resolve(vaultBackupDir, ...relInside.split('/'))
      const expected = vaultBackupHashMap.get(mv.fromRel)
      const out = resolve(wikiStageDir, ...mv.toRel.slice('WIKI/'.length).split('/'))
      const h = copyFileVerified(srcFromBackup, out, { srcRoot: vaultBackupDir, dstRoot: wikiStageDir, expectedHash: expected })
      migratedEntries.push({ fromRel: mv.fromRel, toRel: mv.toRel, sha256: h })
    }
    for (const lf of plan.legacyLogs) {
      const relInside = lf.fromRel.slice('VAULT/'.length)
      const srcFromBackup = resolve(vaultBackupDir, ...relInside.split('/'))
      const expected = vaultBackupHashMap.get(lf.fromRel)
      copyFileVerified(srcFromBackup, legacyLogTarget, { srcRoot: vaultBackupDir, dstRoot: root, expectedHash: expected })
      legacyLogWritten = true
    }
    if (plan.coreAction === 'synthesize' && plan.synthesizedCorePreview) {
      ensureRealSubdir(root, 'IDENTITY')
      const coreOut = join(root, 'IDENTITY', 'CORE.md')
      if (!assertNotSymlinkIfExists(coreOut, 'IDENTITY/CORE.md')) {
        writeFileAtomicSync(coreOut, plan.synthesizedCorePreview)
        coreSynthesized = true
        coreWasCreated = true
      }
    }

    // 3) Swap staged WIKI into place (saving & re-hashing any pre-existing WIKI for rollback)
    if (preWikiStat) {
      wikiPreForceBackup = join(archiveDir, 'WIKI-pre-migrate')
      renameSync(wikiDir, wikiPreForceBackup)
      preForceWikiEntries = listTreeFilesSafe(wikiPreForceBackup, archiveDir, 'WIKI-pre-migrate').map((wf) => ({
        rel: wf.rel.slice('WIKI-pre-migrate/'.length),
        sha256: sha256File(wf.path),
      }))
    }
    renameSync(wikiStageDir, wikiDir)
    wikiSwappedIn = true

    // 4) Retire VAULT/ into ARCHIVE (never delete!)
    renameSync(join(root, 'VAULT'), retiredVaultDir)
    vaultRetired = true

    // 5) Write manifest INSIDE same rollback guard
    const manifest = {
      version: MIGRATION_MANIFEST_VERSION,
      mode: 'in-place',
      createdAt: new Date(Number(opts.now) || Date.now()).toISOString(),
      dataRoot: root,
      archiveName: basename(archiveDir),
      coreSynthesized,
      vaultBackupEntries,
      idBackupEntries,
      ...(preForceWikiEntries.length ? { preForceWikiEntries } : {}),
      migratedEntries,
      legacyLogs: plan.legacyLogs,
      archived: plan.archived,
      preservedRuntime: plan.preservedRuntime,
    }
    writeFileAtomicSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  } catch (err) {
    if (vaultRetired) {
      try { renameSync(retiredVaultDir, join(root, 'VAULT')) } catch { /* best-effort */ }
    }
    if (wikiSwappedIn) {
      try { rmSync(wikiDir, { recursive: true, force: true }) } catch { /* best-effort */ }
      if (wikiPreForceBackup && lstatOrNull(wikiPreForceBackup)) {
        try { renameSync(wikiPreForceBackup, wikiDir) } catch { /* best-effort */ }
      }
    } else {
      if (wikiPreForceBackup && lstatOrNull(wikiPreForceBackup) && !lstatOrNull(wikiDir)) {
        try { renameSync(wikiPreForceBackup, wikiDir) } catch { /* best-effort */ }
      }
      if (lstatOrNull(wikiStageDir)) {
        try { rmSync(wikiStageDir, { recursive: true, force: true }) } catch { /* best-effort */ }
      }
    }
    if (legacyLogWritten) {
      try {
        if (legacyLogBackupPath && lstatOrNull(legacyLogBackupPath)) {
          copyFileVerified(legacyLogBackupPath, legacyLogTarget, { srcRoot: archiveDir, dstRoot: root })
        } else {
          rmSync(legacyLogTarget, { force: true })
        }
      } catch { /* best-effort */ }
    }
    if (coreWasCreated) {
      try { rmSync(join(root, 'IDENTITY', 'CORE.md'), { force: true }) } catch { /* best-effort */ }
    }
    throw err
  }

  opts.onMigrated?.({ mode: 'in-place', dataRoot: root, archiveDir, manifestPath })
  return {
    status: 'migrated',
    mode: 'in-place',
    dataRoot: root,
    archiveDir,
    archiveName: basename(archiveDir),
    manifestPath,
    migratedCount: migratedEntries.length,
    archivedCount: plan.archived.length,
    coreSynthesized,
  }
}

/**
 * 一键可逆回滚：
 *   1. 全量校验备份 SHA-256 与 manifest 路径白名单（含 `force` 迁移前的 `WIKI-pre-migrate`）；
 *   2. 先恢复至 staging 目录并再次校验；
 *   3. 在 LIFO 恢复 `try/catch` 内完成目录互换；现行 `WIKI/` 移入 `ARCHIVE/` 不销毁。
 *
 * @param {string} dataRoot
 * @param {string} archiveRef - `ARCHIVE/` 下的备份目录名（严禁穿越）
 * @param {object} [opts]
 * @returns {object}
 */
export function rollbackMigration(dataRoot, archiveRef, opts = {}) {
  const root = resolve(expandHomePath(String(dataRoot ?? '')))
  assertRealDir(root, 'dataRoot')
  const archiveRoot = join(root, 'ARCHIVE')
  assertRealDir(archiveRoot, 'ARCHIVE')
  assertContainedReal(root, archiveRoot, 'ARCHIVE')

  const rawRef = String(archiveRef ?? '').trim()
  if (!rawRef || rawRef === '.' || rawRef === '..' || !ARCHIVE_REF_RE.test(rawRef)) {
    throw new Error(`ROLLBACK_INVALID_ARCHIVE_REF: ${archiveRef}`)
  }
  const archiveDir = join(archiveRoot, rawRef)
  assertRealDir(archiveDir, archiveDir)
  assertContainedReal(archiveRoot, archiveDir, archiveDir)

  const manifestPath = join(archiveDir, 'MIGRATION-MANIFEST.json')
  const manifestStat = assertNotSymlinkIfExists(manifestPath, 'MIGRATION-MANIFEST.json')
  if (!manifestStat || !manifestStat.isFile()) {
    throw new Error(`ROLLBACK_MANIFEST_MISSING: ${manifestPath}`)
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (manifest.mode !== 'in-place') {
    throw new Error(`ROLLBACK_UNSUPPORTED_MODE: ${manifest.mode}`)
  }

  const vaultBackupDir = join(archiveDir, 'VAULT-backup')
  const idBackupDir = join(archiveDir, 'IDENTITY-backup')
  assertRealDir(vaultBackupDir, 'VAULT-backup')
  assertRealDir(idBackupDir, 'IDENTITY-backup')
  assertContainedReal(archiveDir, vaultBackupDir, 'VAULT-backup')
  assertContainedReal(archiveDir, idBackupDir, 'IDENTITY-backup')

  // Validate live destination directories BEFORE any mutation (blocks symlinked IDENTITY/VAULT/WIKI/CORE.md)
  const wikiDir = join(root, 'WIKI')
  const vaultDir = join(root, 'VAULT')
  const idDir = join(root, 'IDENTITY')
  const wikiStat = assertNotSymlinkIfExists(wikiDir, 'WIKI')
  const vaultStat = assertNotSymlinkIfExists(vaultDir, 'VAULT')
  const idStat = assertNotSymlinkIfExists(idDir, 'IDENTITY')
  if (wikiStat) { assertRealDir(wikiDir, 'WIKI'); assertContainedReal(root, wikiDir, 'WIKI') }
  if (vaultStat) { assertRealDir(vaultDir, 'VAULT'); assertContainedReal(root, vaultDir, 'VAULT') }
  if (idStat) {
    assertRealDir(idDir, 'IDENTITY')
    assertContainedReal(root, idDir, 'IDENTITY')
    assertNotSymlinkIfExists(join(idDir, 'CORE.md'), 'IDENTITY/CORE.md')
  }

  // 1) Fail-closed validation of EVERY manifest array, path & backup SHA-256 BEFORE modifying live directories
  if (!Array.isArray(manifest.vaultBackupEntries) || !Array.isArray(manifest.idBackupEntries)) {
    throw new Error('ROLLBACK_MANIFEST_INVALID: vaultBackupEntries and idBackupEntries must be arrays')
  }
  if (manifest.preForceWikiEntries !== undefined && !Array.isArray(manifest.preForceWikiEntries)) {
    throw new Error('ROLLBACK_MANIFEST_INVALID: preForceWikiEntries must be an array when present')
  }
  const vaultEntries = []
  for (const entry of manifest.vaultBackupEntries) {
    const segs = validateManifestRel(entry?.rel, 'vaultBackupEntries.rel')
    const p = resolve(vaultBackupDir, ...segs)
    const pst = assertNotSymlinkIfExists(p, p)
    if (!pst || !pst.isFile()) throw new Error(`ROLLBACK_BACKUP_MISSING: VAULT-backup/${entry.rel}`)
    assertContainedReal(vaultBackupDir, p, p)
    if (sha256File(p) !== entry.sha256) {
      throw new Error(`ROLLBACK_BACKUP_TAMPERED: VAULT-backup/${entry.rel}`)
    }
    vaultEntries.push({ rel: entry.rel, segs, src: p, sha256: entry.sha256 })
  }
  const idEntries = []
  for (const entry of manifest.idBackupEntries) {
    const segs = validateManifestRel(entry?.rel, 'idBackupEntries.rel')
    const p = resolve(idBackupDir, ...segs)
    const pst = assertNotSymlinkIfExists(p, p)
    if (!pst || !pst.isFile()) throw new Error(`ROLLBACK_BACKUP_MISSING: IDENTITY-backup/${entry.rel}`)
    assertContainedReal(idBackupDir, p, p)
    if (sha256File(p) !== entry.sha256) {
      throw new Error(`ROLLBACK_BACKUP_TAMPERED: IDENTITY-backup/${entry.rel}`)
    }
    idEntries.push({ rel: entry.rel, segs, src: p, sha256: entry.sha256 })
  }

  const rawPreForceWikiEntries = manifest.preForceWikiEntries ?? []
  const preForceWikiEntries = []
  const preForceWikiDir = join(archiveDir, 'WIKI-pre-migrate')
  if (rawPreForceWikiEntries.length > 0) {
    assertRealDir(preForceWikiDir, 'WIKI-pre-migrate')
    assertContainedReal(archiveDir, preForceWikiDir, 'WIKI-pre-migrate')
    for (const entry of rawPreForceWikiEntries) {
      const segs = validateManifestRel(entry?.rel, 'preForceWikiEntries.rel')
      const p = resolve(preForceWikiDir, ...segs)
      const pst = assertNotSymlinkIfExists(p, p)
      if (!pst || !pst.isFile()) throw new Error(`ROLLBACK_BACKUP_MISSING: WIKI-pre-migrate/${entry.rel}`)
      assertContainedReal(preForceWikiDir, p, p)
      if (sha256File(p) !== entry.sha256) {
        throw new Error(`ROLLBACK_BACKUP_TAMPERED: WIKI-pre-migrate/${entry.rel}`)
      }
      preForceWikiEntries.push({ rel: entry.rel, segs, src: p, sha256: entry.sha256 })
    }
  }

  // 2) Populate verified staging directories first (leaves live dirs untouched on I/O failure)
  const stamp = makeStamp(opts.now)
  const rollbackSaveDir = uniqueArchiveDir(archiveRoot, 'v3-rolled-back', stamp)
  const vaultStageDir = join(root, makeStageName('VAULT.__restore__', stamp))
  const idStageDir = join(root, makeStageName('IDENTITY.__restore__', stamp))
  const preForceWikiStageDir = preForceWikiEntries.length > 0
    ? join(root, makeStageName('WIKI.__restore__', stamp))
    : null
  const hadCoreInBackup = idEntries.some((e) => e.rel.toUpperCase() === 'CORE.MD')
  let wikiSavedTo = null
  let vaultSavedTo = null
  let idSavedTo = null
  let vaultSwapped = false
  let idSwapped = false
  let preForceWikiSwapped = false

  try {
    walkAndEnsureRealDir(root, vaultStageDir, true)
    for (const entry of vaultEntries) {
      const dst = resolve(vaultStageDir, ...entry.segs)
      if (!isStrictlyInside(vaultStageDir, dst)) throw new Error(`ROLLBACK_MANIFEST_PATH_INVALID: ${entry.rel}`)
      copyFileVerified(entry.src, dst, { srcRoot: vaultBackupDir, dstRoot: vaultStageDir, expectedHash: entry.sha256 })
    }

    walkAndEnsureRealDir(root, idStageDir, true)
    // Preserve any post-migration non-backup files inside IDENTITY/, except synthesized CORE.md
    if (idStat) {
      for (const existing of listTreeFilesSafe(idDir, root, 'IDENTITY')) {
        const relInside = existing.rel.slice('IDENTITY/'.length)
        if (manifest.coreSynthesized && !hadCoreInBackup && relInside.toUpperCase() === 'CORE.MD') continue
        const dst = resolve(idStageDir, ...relInside.split('/'))
        copyFileVerified(existing.path, dst, { srcRoot: idDir, dstRoot: idStageDir })
      }
    }
    for (const entry of idEntries) {
      const dst = resolve(idStageDir, ...entry.segs)
      if (!isStrictlyInside(idStageDir, dst)) throw new Error(`ROLLBACK_MANIFEST_PATH_INVALID: ${entry.rel}`)
      copyFileVerified(entry.src, dst, { srcRoot: idBackupDir, dstRoot: idStageDir, expectedHash: entry.sha256 })
    }

    if (preForceWikiStageDir) {
      walkAndEnsureRealDir(root, preForceWikiStageDir, true)
      for (const entry of preForceWikiEntries) {
        const dst = resolve(preForceWikiStageDir, ...entry.segs)
        if (!isStrictlyInside(preForceWikiStageDir, dst)) throw new Error(`ROLLBACK_MANIFEST_PATH_INVALID: ${entry.rel}`)
        copyFileVerified(entry.src, dst, { srcRoot: preForceWikiDir, dstRoot: preForceWikiStageDir, expectedHash: entry.sha256 })
      }
    }

    // 3) Atomic swaps with LIFO recovery
    mkdirSync(rollbackSaveDir, { recursive: true })
    if (wikiStat) {
      wikiSavedTo = join(rollbackSaveDir, 'WIKI-rolled-back')
      renameSync(wikiDir, wikiSavedTo)
    }
    if (preForceWikiStageDir) {
      renameSync(preForceWikiStageDir, wikiDir)
      preForceWikiSwapped = true
    }
    if (vaultStat) {
      vaultSavedTo = join(rollbackSaveDir, 'VAULT-pre-rollback')
      renameSync(vaultDir, vaultSavedTo)
    }
    renameSync(vaultStageDir, vaultDir)
    vaultSwapped = true

    if (idStat) {
      idSavedTo = join(rollbackSaveDir, 'IDENTITY-pre-rollback')
      renameSync(idDir, idSavedTo)
    }
    renameSync(idStageDir, idDir)
    idSwapped = true
  } catch (err) {
    // LIFO restore on any swap or staging failure
    if (idSwapped) {
      try { rmSync(idDir, { recursive: true, force: true }) } catch { /* best-effort */ }
      if (idSavedTo && lstatOrNull(idSavedTo)) {
        try { renameSync(idSavedTo, idDir) } catch { /* best-effort */ }
      }
    } else if (idSavedTo && lstatOrNull(idSavedTo)) {
      try { renameSync(idSavedTo, idDir) } catch { /* best-effort */ }
    }
    if (vaultSwapped) {
      try { rmSync(vaultDir, { recursive: true, force: true }) } catch { /* best-effort */ }
      if (vaultSavedTo && lstatOrNull(vaultSavedTo)) {
        try { renameSync(vaultSavedTo, vaultDir) } catch { /* best-effort */ }
      }
    } else if (vaultSavedTo && lstatOrNull(vaultSavedTo)) {
      try { renameSync(vaultSavedTo, vaultDir) } catch { /* best-effort */ }
    }
    if (preForceWikiSwapped) {
      try { rmSync(wikiDir, { recursive: true, force: true }) } catch { /* best-effort */ }
    }
    if (wikiSavedTo && lstatOrNull(wikiSavedTo)) {
      try { renameSync(wikiSavedTo, wikiDir) } catch { /* best-effort */ }
    }
    for (const sDir of [vaultStageDir, idStageDir, preForceWikiStageDir]) {
      if (sDir && lstatOrNull(sDir)) {
        try { rmSync(sDir, { recursive: true, force: true }) } catch { /* best-effort */ }
      }
    }
    throw err
  }

  opts.onRolledBack?.({ dataRoot: root, archiveDir, rollbackSaveDir })
  return {
    status: 'rolled-back',
    dataRoot: root,
    restoredFrom: rawRef,
    vaultRestoredCount: vaultEntries.length,
    identityRestoredCount: idEntries.length,
    preForceWikiRestoredCount: preForceWikiEntries.length,
    wikiSavedTo,
  }
}
