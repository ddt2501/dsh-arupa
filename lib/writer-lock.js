/**
 * Arupa 3.1 跨宿主统一单写者文件锁（`.arupa-writer.lock`，零外部依赖）。
 *
 * 统一 DSH 长驻宿主、AGY Desktop/CLI Hooks、MCP 服务器、`arupa ui` 与 CLI 对同一 `<stateDir>` 的并发写互斥：
 *   1. 独占 `O_CREAT | O_EXCL | O_NOFOLLOW`（`0o600`）+ `dev`/`ino`（bigint）复核防被偷 + nonce 校验释放；
 *   2. 同时提供异步 `withArupaWriterLock`（事件循环友好定时器退避）与同步 `withArupaWriterLockSync`（`Atomics.wait` 零空转休眠退避）；
 *   3. 基于 `AsyncLocalStorage` 追踪当前调用链已持有的规范化 `stateDir`，支持同调用链嵌套重入而不自锁，同时保持同进程并发协程间的严格互斥；
 *   4. 死 PID（`ESRCH`；`EPERM` 视作存活）或超期锁走原子 `rename-aside` + nonce CAS 接管，误搬移时通过 `linkSync` 无损恢复（绝不覆盖 POSIX 并发新锁）；
 *   5. 逐段 `lstatSync` 拒绝 `stateDir` 祖先及锁文件的 symlink / NTFS junction 越界，并容忍并发 `mkdirSync` `EEXIST` 与 Windows `openSync` delete-pending。
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs'
import { isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path'

export const WRITER_LOCK_FILE = '.arupa-writer.lock'

const DEFAULT_POLL_MS = 15
const DEFAULT_TIMEOUT_MS = 2500
const DEFAULT_STALE_MS = 30_000
const DEFAULT_PARTIAL_GRACE_MS = 500
const MAX_LOCK_BYTES = 4096

const heldLockDirs = new AsyncLocalStorage()
const inProcessAsyncLockOwners = new Map()
const SYNC_SLEEP_ARRAY = typeof SharedArrayBuffer === 'function'
  ? new Int32Array(new SharedArrayBuffer(4))
  : null

function normLockKey(p) {
  return process.platform === 'win32' ? p.toLowerCase() : p
}

function canonicalLockKeys(absStateDir) {
  const abs = resolve(absStateDir)
  const keys = [normLockKey(abs)]
  try {
    const real = normLockKey(realpathSync(abs))
    if (!keys.includes(real)) keys.push(real)
  } catch { /* ignore */ }
  return keys
}

function acquireAsyncOwnerKeys(keys) {
  for (const k of keys) {
    inProcessAsyncLockOwners.set(k, (inProcessAsyncLockOwners.get(k) ?? 0) + 1)
  }
}

function releaseAsyncOwnerKeys(keys) {
  for (const k of keys) {
    const next = (inProcessAsyncLockOwners.get(k) ?? 0) - 1
    if (next <= 0) inProcessAsyncLockOwners.delete(k)
    else inProcessAsyncLockOwners.set(k, next)
  }
}

function hasAsyncOwnerKey(absStateDir) {
  for (const k of canonicalLockKeys(absStateDir)) {
    if ((inProcessAsyncLockOwners.get(k) ?? 0) > 0) return true
  }
  return false
}

function sleepAsync(ms) {
  const wait = Number.isFinite(ms) && ms > 0 ? Math.ceil(ms) : 1
  return new Promise((r) => setTimeout(r, wait))
}

function sleepSyncBounded(ms) {
  const wait = Number.isFinite(ms) && ms > 0 ? Math.min(50, Math.ceil(ms)) : 1
  if (SYNC_SLEEP_ARRAY && typeof Atomics?.wait === 'function') {
    try {
      Atomics.wait(SYNC_SLEEP_ARRAY, 0, 0, wait)
      return
    } catch { /* Worker/main-thread environment without Atomics.wait falls back below */ }
  }
  const end = Date.now() + wait
  while (Date.now() < end) { /* bounded fallback */ }
}

export function lstatOrNull(p, opts, { tolerateTransient = false } = {}) {
  try {
    return opts ? lstatSync(p, opts) : lstatSync(p)
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return null
    if (tolerateTransient && process.platform === 'win32' && (err?.code === 'EPERM' || err?.code === 'EACCES' || err?.code === 'EBUSY')) {
      return null
    }
    throw err
  }
}

export function isTransientFsError(err) {
  const code = err?.code
  return code === 'ENOENT' || code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'
}

function isEqualOrInside(parentDir, childPath) {
  const rel = relative(resolve(parentDir), resolve(childPath))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel))
}

export function makeLockError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

function isSameInode(a, b) {
  if (!a || !b) return false
  if (a.ino === 0n || b.ino === 0n || a.ino === 0 || b.ino === 0) return true
  return a.dev === b.dev && a.ino === b.ino
}

/** 校验 `absDir` 现存每一段祖先均非符号链接 / junction，必要时逐级安全创建（容忍并发 `EEXIST`）。 */
export function ensureSafeDir(dirPath, { create = true } = {}) {
  if (typeof dirPath !== 'string' || !dirPath.trim()) {
    throw makeLockError('INVALID_STATE_DIR', 'stateDir must be a non-empty string')
  }
  const abs = resolve(dirPath)
  const parsed = parsePath(abs)
  const segs = abs.slice(parsed.root.length).split(/[\\/]+/).filter(Boolean)
  let cur = parsed.root
  for (const seg of segs) {
    cur = join(cur, seg)
    let st = lstatOrNull(cur)
    if (!st) {
      if (!create) return { ok: false, path: abs }
      try {
        mkdirSync(cur, { mode: 0o700 })
      } catch (err) {
        if (err?.code !== 'EEXIST') throw err
      }
      st = lstatOrNull(cur)
      if (!st || st.isSymbolicLink() || !st.isDirectory()) {
        throw makeLockError('SYMLINK_REJECTED', `Invalid directory created: ${cur}`)
      }
      continue
    }
    if (st.isSymbolicLink()) {
      throw makeLockError('SYMLINK_REJECTED', `Symlink/junction rejected on path segment: ${cur}`)
    }
    if (!st.isDirectory()) {
      throw makeLockError('NOT_DIRECTORY', `Path segment is not a directory: ${cur}`)
    }
  }
  const realRoot = realpathSync(abs)
  if (!isEqualOrInside(parsed.root, realRoot)) {
    throw makeLockError('PATH_ESCAPE', `Directory escaped root: ${abs}`)
  }
  return { ok: true, path: abs }
}

/** 判别 PID 是否存活：仅 `ESRCH` 判死，`EPERM` 视作存在且存活 */
export function isPidAliveStrict(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) return false
  try {
    process.kill(n, 0)
    return true
  } catch (err) {
    return err?.code === 'EPERM'
  }
}

export function readJsonNoFollowBounded(filePath, maxBytes, { tolerateTransient = false } = {}) {
  const lst = lstatOrNull(filePath, { bigint: true }, { tolerateTransient })
  if (!lst) return { exists: false, data: null, empty: false }
  if (lst.isSymbolicLink()) {
    throw makeLockError('SYMLINK_REJECTED', `Symlink rejected: ${filePath}`)
  }
  if (!lst.isFile()) {
    throw makeLockError('LOCK_INVALID', `Expected regular file: ${filePath}`)
  }
  if (lst.size === 0n) return { exists: true, data: null, empty: true, mtimeMs: Number(lst.mtimeMs) }
  if (lst.size > BigInt(maxBytes)) return { exists: true, data: null, empty: false, mtimeMs: Number(lst.mtimeMs) }
  const flags = constants.O_RDONLY
    | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
    | (typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0)
  let fd
  try {
    fd = openSync(filePath, flags)
  } catch (err) {
    if (tolerateTransient && isTransientFsError(err)) {
      return { exists: false, data: null, empty: false, transient: true }
    }
    throw err
  }
  try {
    const fst = fstatSync(fd, { bigint: true })
    if (!fst.isFile()) throw makeLockError('SYMLINK_REJECTED', `Not a regular file: ${filePath}`)
    if (!isSameInode(lst, fst)) {
      return { exists: true, data: null, empty: true, mtimeMs: Number(lst.mtimeMs) }
    }
    if (fst.size === 0n) return { exists: true, data: null, empty: true, mtimeMs: Number(fst.mtimeMs) }
    const cap = Number(fst.size < BigInt(maxBytes) ? fst.size : BigInt(maxBytes))
    const buf = Buffer.allocUnsafe(cap)
    let off = 0
    while (off < cap) {
      const n = readSync(fd, buf, off, cap - off, off)
      if (n <= 0) break
      off += n
    }
    const raw = buf.subarray(0, off).toString('utf8').replace(/^\uFEFF/, '')
    if (!raw.trim()) return { exists: true, data: null, empty: true, mtimeMs: Number(fst.mtimeMs) }
    try {
      const parsed = JSON.parse(raw)
      return {
        exists: true,
        data: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null,
        empty: false,
        mtimeMs: Number(fst.mtimeMs),
      }
    } catch {
      return { exists: true, data: null, empty: false, mtimeMs: Number(fst.mtimeMs) }
    }
  } finally {
    closeSync(fd)
  }
}

function isValidLockRecord(rec) {
  return Boolean(
    rec
    && typeof rec === 'object'
    && Number.isInteger(rec.pid) && rec.pid > 0
    && typeof rec.nonce === 'string' && rec.nonce.length >= 8
    && Number.isFinite(rec.acquiredAt),
  )
}

function isStaleLock(rec, nowMs, staleMs, { allowLivePidReclaim = false } = {}) {
  if (!isValidLockRecord(rec)) return false
  if (!isPidAliveStrict(rec.pid)) return true
  if (allowLivePidReclaim && rec.pid !== process.pid && nowMs - rec.acquiredAt > staleMs) {
    return true
  }
  return false
}

function tryCreateLockFile(lockPath, record) {
  const flags = constants.O_WRONLY
    | constants.O_CREAT
    | constants.O_EXCL
    | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
  let fd
  try {
    fd = openSync(lockPath, flags, 0o600)
  } catch (err) {
    // On Windows NTFS, opening a lock file in DELETE_PENDING state transiently yields EPERM/EACCES/EBUSY
    if (err?.code === 'EEXIST' || (process.platform === 'win32' && (err?.code === 'EPERM' || err?.code === 'EACCES' || err?.code === 'EBUSY'))) {
      return false
    }
    throw err
  }
  let createdStat
  try {
    const buf = Buffer.from(JSON.stringify(record), 'utf8')
    let off = 0
    while (off < buf.length) {
      off += writeSync(fd, buf, off, buf.length - off)
    }
    createdStat = fstatSync(fd, { bigint: true })
  } catch (err) {
    closeSync(fd)
    try { rmSync(lockPath, { force: true }) } catch { /* ignore */ }
    throw err
  }
  closeSync(fd)
  // Guard against stalled creator whose empty shell was reclaimed while writing
  const after = lstatOrNull(lockPath, { bigint: true })
  if (!after || after.isSymbolicLink() || !after.isFile() || !isSameInode(createdStat, after)) {
    return false
  }
  return true
}

function tryReclaimStaleLock(lockPath, expectedNonce, nowMs, staleMs, partialGraceMs, allowLivePidReclaim = false) {
  const aside = `${lockPath}.stale-${process.pid}-${randomBytes(6).toString('hex')}`
  try {
    renameSync(lockPath, aside)
  } catch (err) {
    if (isTransientFsError(err)) return false
    throw err
  }
  try {
    const moved = readJsonNoFollowBounded(aside, MAX_LOCK_BYTES, { tolerateTransient: true })
    const isEmptyStale = moved.exists && moved.data === null && (nowMs - (moved.mtimeMs ?? nowMs) > partialGraceMs)
    const matchedStale = expectedNonce
      ? (isValidLockRecord(moved.data) && moved.data.nonce === expectedNonce && isStaleLock(moved.data, nowMs, staleMs, { allowLivePidReclaim }))
      : isEmptyStale
    if (matchedStale) {
      return true
    }
    // Moved a newer valid lock by mistake — restore via hardlink so we NEVER overwrite a racing POSIX lock
    try {
      linkSync(aside, lockPath)
    } catch {
      // EEXIST means another process already placed a new lock; never clobber it
    }
    return false
  } finally {
    try { rmSync(aside, { force: true }) } catch { /* ignore */ }
  }
}

function releaseLockByNonce(lockPath, nonce) {
  try {
    const cur = readJsonNoFollowBounded(lockPath, MAX_LOCK_BYTES, { tolerateTransient: true })
    if (cur.exists && cur.data?.nonce === nonce) {
      rmSync(lockPath, { force: true })
    }
  } catch { /* do not delete foreign or symlinked lock on error */ }
}

function resolveLockParams(stateDir, opts = {}) {
  const { path: absStateDir } = ensureSafeDir(stateDir, { create: true })
  const lockPath = join(absStateDir, WRITER_LOCK_FILE)
  const pollMs = Number.isFinite(opts.pollMs) && opts.pollMs > 0 ? opts.pollMs : DEFAULT_POLL_MS
  const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS
  const staleMs = Number.isFinite(opts.staleMs) && opts.staleMs > 0 ? opts.staleMs : DEFAULT_STALE_MS
  const allowLivePidReclaim = opts.allowLivePidReclaim === true
  const partialGraceMs = Number.isFinite(opts.partialGraceMs) && opts.partialGraceMs >= 0
    ? opts.partialGraceMs
    : DEFAULT_PARTIAL_GRACE_MS
  return { absStateDir, lockPath, pollMs, timeoutMs, staleMs, allowLivePidReclaim, partialGraceMs }
}

function inspectAndMaybeReclaimLock(lockPath, now, staleMs, partialGraceMs, allowLivePidReclaim) {
  const cur = readJsonNoFollowBounded(lockPath, MAX_LOCK_BYTES, { tolerateTransient: true })
  if (!cur.exists) return false
  if (isValidLockRecord(cur.data)) {
    if (isStaleLock(cur.data, now, staleMs, { allowLivePidReclaim })) {
      return tryReclaimStaleLock(lockPath, cur.data.nonce, now, staleMs, partialGraceMs, allowLivePidReclaim)
    }
    return false
  }
  if (now - (cur.mtimeMs ?? now) > partialGraceMs) {
    return tryReclaimStaleLock(lockPath, null, now, staleMs, partialGraceMs, allowLivePidReclaim)
  }
  return false
}

/**
 * 判断当前异步/同步调用链是否已持有指定 `stateDir` 的 `.arupa-writer.lock`。
 * 仅匹配仍处于 `active === true` 租约中的条目，防止异步回调逃逸（如 setTimeout）在释放锁后绕过互斥。
 */
export function isHoldingArupaWriterLock(stateDir) {
  if (typeof stateDir !== 'string' || !stateDir.trim()) return false
  const held = heldLockDirs.getStore()
  if (!held) return false
  const keys = canonicalLockKeys(stateDir)
  for (const lease of held) {
    if (!lease || lease.active !== true || !lease.keys) continue
    for (const k of keys) {
      if (lease.keys.has(k)) return true
    }
  }
  return false
}

function buildNextHeldSet(lease) {
  const next = new Set()
  const current = heldLockDirs.getStore()
  if (current) {
    for (const entry of current) {
      if (entry && entry.active === true) next.add(entry)
    }
  }
  next.add(lease)
  return next
}

/**
 * 跨进程单写者异步互斥执行 `fn`（支持同调用链嵌套重入；异步退避不阻塞事件循环）。
 */
export async function withArupaWriterLock(stateDir, fn, opts = {}) {
  const { absStateDir, lockPath, pollMs, timeoutMs, staleMs, allowLivePidReclaim, partialGraceMs } = resolveLockParams(stateDir, opts)
  if (isHoldingArupaWriterLock(absStateDir)) {
    return await fn()
  }

  const nonce = randomBytes(12).toString('hex')
  const deadline = Date.now() + timeoutMs
  let acquired = false

  while (true) {
    const now = Date.now()
    const record = { pid: process.pid, nonce, acquiredAt: now }
    if (tryCreateLockFile(lockPath, record)) {
      acquired = true
      break
    }
    const reclaimed = inspectAndMaybeReclaimLock(lockPath, now, staleMs, partialGraceMs, allowLivePidReclaim)
    const afterNow = Date.now()
    if (afterNow >= deadline) {
      throw makeLockError('ARUPA_LOCK_TIMEOUT', `Timed out acquiring Arupa writer lock after ${timeoutMs}ms`)
    }
    if (!reclaimed) {
      await sleepAsync(Math.min(pollMs, Math.max(1, deadline - afterNow)))
    }
  }

  const ownerKeys = canonicalLockKeys(absStateDir)
  const lease = { keys: new Set(ownerKeys), active: true }
  const nextHeld = buildNextHeldSet(lease)
  acquireAsyncOwnerKeys(ownerKeys)
  try {
    return await heldLockDirs.run(nextHeld, fn)
  } finally {
    lease.active = false
    releaseAsyncOwnerKeys(ownerKeys)
    if (acquired) releaseLockByNonce(lockPath, nonce)
  }
}

/**
 * 跨进程单写者同步互斥执行 `fn`（供 DSH 同步持久化路径与同步状态写盘统一走 `.arupa-writer.lock`）。
 */
export function withArupaWriterLockSync(stateDir, fn, opts = {}) {
  const { absStateDir, lockPath, pollMs, timeoutMs, staleMs, allowLivePidReclaim, partialGraceMs } = resolveLockParams(stateDir, opts)
  if (isHoldingArupaWriterLock(absStateDir)) {
    return fn()
  }
  if (hasAsyncOwnerKey(absStateDir)) {
    throw makeLockError(
      'ARUPA_LOCK_SYNC_CONTENTION',
      'Cannot synchronously acquire Arupa writer lock while an in-process async task holds it',
    )
  }

  const nonce = randomBytes(12).toString('hex')
  const deadline = Date.now() + timeoutMs
  let acquired = false

  while (true) {
    const now = Date.now()
    const record = { pid: process.pid, nonce, acquiredAt: now }
    if (tryCreateLockFile(lockPath, record)) {
      acquired = true
      break
    }
    const reclaimed = inspectAndMaybeReclaimLock(lockPath, now, staleMs, partialGraceMs, allowLivePidReclaim)
    const afterNow = Date.now()
    if (afterNow >= deadline) {
      throw makeLockError('ARUPA_LOCK_TIMEOUT', `Timed out acquiring Arupa writer lock after ${timeoutMs}ms`)
    }
    if (!reclaimed) {
      sleepSyncBounded(Math.min(pollMs, Math.max(1, deadline - afterNow)))
    }
  }

  const ownerKeys = canonicalLockKeys(absStateDir)
  const lease = { keys: new Set(ownerKeys), active: true }
  const nextHeld = buildNextHeldSet(lease)
  try {
    return heldLockDirs.run(nextHeld, fn)
  } finally {
    lease.active = false
    if (acquired) releaseLockByNonce(lockPath, nonce)
  }
}
