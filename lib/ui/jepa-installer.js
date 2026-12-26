/**
 * Arupa 3.1 零依赖端侧 JEPA 侧载运行包安装器（`arupa jepa-install`）。
 *
 * 安全红线：
 *   - 仅依赖 Node 内置模块与 `../ports/core.js`、`../paths.js`；
 *   - 严禁 shell 拼接：归档解压使用 `spawnSync('tar', ['-xf', ...])` 参数数组；
 *   - 全链路拒 symlink/junction，限制深度 <= 14、条目 <= 2048、总大小 <= 512 MB；
 *   - 先写入 sibling staging 目录并通过 `verifyJepaRuntimeBundle`（全树 SHA-256 + Unigram 分词器）后，
 *     再执行原子替换；任何失败自动回滚既有 targetDir 且清理 staging。
 */

import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path'
import { expandHomePath } from '../paths.js'
import { verifyJepaRuntimeBundle } from '../ports/core.js'

const MAX_INSTALL_DEPTH = 14
const MAX_INSTALL_ENTRIES = 2048
const MAX_INSTALL_BYTES = 512 * 1024 * 1024
const ARCHIVE_RE = /\.(?:tar\.gz|tgz|tar|zip)$/i

function lstatOrNull(p) {
  try {
    return lstatSync(p)
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return null
    throw err
  }
}

function isEqualOrInside(parentDir, childPath) {
  const rel = relative(resolve(parentDir), resolve(childPath))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel))
}

function assertNoSymlinkAncestors(absPath, { allowMissing = false } = {}) {
  const parsed = parsePath(absPath)
  const segs = absPath.slice(parsed.root.length).split(/[\\/]+/).filter(Boolean)
  let cur = parsed.root
  for (const seg of segs) {
    cur = join(cur, seg)
    const st = lstatOrNull(cur)
    if (!st) {
      if (allowMissing) return { exists: false, stat: null }
      return { exists: false, stat: null }
    }
    if (st.isSymbolicLink()) return { exists: false, stat: null, reason: 'symlink-rejected' }
  }
  return { exists: true, stat: lstatOrNull(absPath), reason: null }
}

function scanTreeSafe(rootDir, { copyTo = null } = {}) {
  let entriesCount = 0
  let totalBytes = 0
  const walk = (srcDir, dstDir, depth) => {
    if (depth > MAX_INSTALL_DEPTH) throw Object.assign(new Error('Max depth exceeded'), { code: 'sidecar-too-large' })
    const items = readdirSync(srcDir)
    for (const name of items) {
      if (name === '.' || name === '..') continue
      entriesCount++
      if (entriesCount > MAX_INSTALL_ENTRIES) throw Object.assign(new Error('Too many entries'), { code: 'sidecar-too-large' })
      const srcAbs = join(srcDir, name)
      const st = lstatSync(srcAbs)
      if (st.isSymbolicLink()) throw Object.assign(new Error('Symlink rejected'), { code: 'symlink-rejected' })
      if (!isEqualOrInside(rootDir, srcAbs)) throw Object.assign(new Error('Path escape'), { code: 'path-escape' })
      if (st.isDirectory()) {
        const nextDst = dstDir ? join(dstDir, name) : null
        if (nextDst) mkdirSync(nextDst, { recursive: true })
        walk(srcAbs, nextDst, depth + 1)
        continue
      }
      if (!st.isFile()) throw Object.assign(new Error('Non-regular entry'), { code: 'symlink-rejected' })
      totalBytes += st.size
      if (totalBytes > MAX_INSTALL_BYTES) throw Object.assign(new Error('Bundle too large'), { code: 'sidecar-too-large' })
      if (dstDir) copyFileSync(srcAbs, join(dstDir, name))
    }
  }
  if (copyTo) mkdirSync(copyTo, { recursive: true })
  walk(rootDir, copyTo, 0)
  return { entriesCount, totalBytes }
}

function canonicalizeMaybeMissing(absPath) {
  let cur = resolve(absPath)
  const tail = []
  while (true) {
    const st = lstatOrNull(cur)
    if (st && !st.isSymbolicLink()) {
      const realBase = realpathSync(cur)
      return tail.length ? join(realBase, ...tail.reverse()) : realBase
    }
    const parent = dirname(cur)
    if (parent === cur) return resolve(absPath)
    tail.push(basename(cur))
    cur = parent
  }
}

function safeRm(target) {
  if (!target) return
  try { rmSync(target, { recursive: true, force: true }) } catch { /* ignore */ }
}

export function defaultJepaTargetDir(homeDir = homedir()) {
  return join(homeDir, '.arupa', 'runtime', 'jepa-win-x64')
}

export function installJepaRuntime({
  fromPath,
  targetDir,
  dryRun = false,
  allowDummyTokenizer = false,
  homeDir = homedir(),
} = {}) {
  if (typeof fromPath !== 'string' || !fromPath.trim()) {
    return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'source-missing', modelId: null, hasSidecarOrt: false }
  }
  const absFrom = resolve(expandHomePath(fromPath.trim(), homeDir))
  const absTarget = resolve(expandHomePath(
    (typeof targetDir === 'string' && targetDir.trim()) ? targetDir.trim() : defaultJepaTargetDir(homeDir),
    homeDir,
  ))

  const srcCheck = assertNoSymlinkAncestors(absFrom)
  if (srcCheck.reason === 'symlink-rejected') {
    return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'symlink-rejected', modelId: null, hasSidecarOrt: false }
  }
  if (!srcCheck.exists || !srcCheck.stat) {
    return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'source-missing', modelId: null, hasSidecarOrt: false }
  }

  const targetAnc = assertNoSymlinkAncestors(absTarget, { allowMissing: true })
  if (targetAnc.reason === 'symlink-rejected') {
    return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'symlink-rejected', modelId: null, hasSidecarOrt: false }
  }

  const parentDir = dirname(absTarget)
  const realFrom = canonicalizeMaybeMissing(absFrom)
  const realTarget = canonicalizeMaybeMissing(absTarget)
  const realParent = canonicalizeMaybeMissing(parentDir)
  if (isEqualOrInside(realTarget, realFrom)) {
    return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'source-inside-target', modelId: null, hasSidecarOrt: false }
  }
  if (srcCheck.stat.isDirectory() && (isEqualOrInside(realFrom, realTarget) || isEqualOrInside(realFrom, realParent))) {
    return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'target-inside-source', modelId: null, hasSidecarOrt: false }
  }

  mkdirSync(parentDir, { recursive: true })
  const stageWrap = join(parentDir, `.jepa-stage-${process.pid}-${randomBytes(4).toString('hex')}`)
  const payloadDir = join(stageWrap, 'payload')
  const rawExtractDir = join(stageWrap, 'raw')
  let backupDir = null
  let swapped = false

  try {
    mkdirSync(stageWrap, { recursive: true })
    let candidateDir = payloadDir

    if (srcCheck.stat.isDirectory()) {
      scanTreeSafe(absFrom, { copyTo: payloadDir })
    } else if (srcCheck.stat.isFile() && ARCHIVE_RE.test(basename(absFrom))) {
      // Pre-extraction inspection: block Zip-Slip, drive/ADS colons, excess entries, and symlink/hardlink entries
      const listRes = spawnSync('tar', ['-tf', absFrom], { encoding: 'utf8', windowsHide: true })
      const verboseRes = spawnSync('tar', ['-tvf', absFrom], { encoding: 'utf8', windowsHide: true })
      if (listRes.error || listRes.status !== 0 || verboseRes.error || verboseRes.status !== 0) {
        return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'extract-failed', modelId: null, hasSidecarOrt: false }
      }
      const listEntries = listRes.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
      if (!listEntries.length) {
        return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'extract-failed', modelId: null, hasSidecarOrt: false }
      }
      if (listEntries.length > MAX_INSTALL_ENTRIES) {
        return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'sidecar-too-large', modelId: null, hasSidecarOrt: false }
      }
      for (const entry of listEntries) {
        if (entry.startsWith('/') || entry.startsWith('\\') || entry.includes(':')) {
          return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'path-escape', modelId: null, hasSidecarOrt: false }
        }
        const segs = entry.split(/[\\/]+/)
        if (segs.some((s) => s === '..')) {
          return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'path-escape', modelId: null, hasSidecarOrt: false }
        }
      }
      let declaredBytes = 0
      for (const vLine of verboseRes.stdout.split(/\r?\n/)) {
        const trimmed = vLine.trim()
        if (!trimmed) continue
        const modeMatch = /^([A-Za-z-])[rwxstST-]{9}[@+.]?\s+(.+)$/.exec(trimmed)
        if (!modeMatch) {
          return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'extract-failed', modelId: null, hasSidecarOrt: false }
        }
        if (modeMatch[1] !== '-' && modeMatch[1] !== 'd') {
          return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'symlink-rejected', modelId: null, hasSidecarOrt: false }
        }
        const rest = modeMatch[2]
        // Support both GNU tar (`owner/group SIZE YYYY-MM-DD ...`) and bsdtar (`links owner group SIZE <month> <day> ...`, incl. localized months)
        const sizeMatch = /^\S+\s+(\d+)\s+\d{4}-\d{2}-\d{2}\s+/.exec(rest)
          ?? /^\S+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\d{1,2}\s+/.exec(rest)
        if (!sizeMatch) {
          return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'extract-failed', modelId: null, hasSidecarOrt: false }
        }
        declaredBytes += Number(sizeMatch[1])
        if (!Number.isFinite(declaredBytes) || declaredBytes > MAX_INSTALL_BYTES) {
          return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'sidecar-too-large', modelId: null, hasSidecarOrt: false }
        }
      }

      mkdirSync(rawExtractDir, { recursive: true })
      const tarRes = spawnSync('tar', ['-xf', absFrom, '-C', rawExtractDir], {
        encoding: 'utf8',
        windowsHide: true,
      })
      if (tarRes.error || tarRes.status !== 0) {
        return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'extract-failed', modelId: null, hasSidecarOrt: false }
      }
      // Reject symlinks/oversize inside extracted tree before unwrapping
      scanTreeSafe(rawExtractDir)
      const topEntries = readdirSync(rawExtractDir).filter((n) => n !== '.' && n !== '..')
      if (topEntries.length === 1) {
        const maybeSingle = join(rawExtractDir, topEntries[0])
        const st = lstatSync(maybeSingle)
        candidateDir = st.isDirectory() ? maybeSingle : rawExtractDir
      } else {
        candidateDir = rawExtractDir
      }
    } else {
      return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: 'unsupported-source', modelId: null, hasSidecarOrt: false }
    }

    const ver = verifyJepaRuntimeBundle(candidateDir, { allowDummyTokenizer })
    if (!ver.ok) {
      return {
        ok: false,
        dryRun: Boolean(dryRun),
        installed: false,
        reason: ver.reason,
        modelId: ver.modelId,
        hasSidecarOrt: false,
      }
    }

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        installed: false,
        reason: null,
        modelId: ver.modelId,
        hasSidecarOrt: ver.hasSidecarOrt,
      }
    }

    const existingTarget = lstatOrNull(absTarget)
    if (existingTarget) {
      if (existingTarget.isSymbolicLink() || !existingTarget.isDirectory()) {
        return { ok: false, dryRun: false, installed: false, reason: 'target-invalid', modelId: ver.modelId, hasSidecarOrt: false }
      }
      backupDir = join(parentDir, `.jepa-bak-${process.pid}-${randomBytes(4).toString('hex')}`)
      renameSync(absTarget, backupDir)
    }

    try {
      renameSync(candidateDir, absTarget)
      swapped = true
    } catch {
      if (backupDir && lstatOrNull(backupDir) && !lstatOrNull(absTarget)) {
        try { renameSync(backupDir, absTarget) } catch { /* best-effort rollback */ }
      }
      return { ok: false, dryRun: false, installed: false, reason: 'swap-failed', modelId: ver.modelId, hasSidecarOrt: false }
    }

    if (backupDir) safeRm(backupDir)
    return {
      ok: true,
      dryRun: false,
      installed: true,
      reason: null,
      modelId: ver.modelId,
      hasSidecarOrt: ver.hasSidecarOrt,
    }
  } catch (err) {
    const code = typeof err?.code === 'string' && err.code ? err.code : 'install-failed'
    if (!swapped && backupDir && lstatOrNull(backupDir) && !lstatOrNull(absTarget)) {
      try { renameSync(backupDir, absTarget) } catch { /* best-effort rollback */ }
    }
    return { ok: false, dryRun: Boolean(dryRun), installed: false, reason: code, modelId: null, hasSidecarOrt: false }
  } finally {
    safeRm(stageWrap)
  }
}
