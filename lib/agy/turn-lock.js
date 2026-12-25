/**
 * Arupa 3.0 AGY 跨进程单写者锁与幂等 Hook 游标（零外部依赖）。
 *
 * 解决 AGY Desktop、AGY CLI 与 `Stop` detached 后台写共享同一外置 `dataRoot` 时的并发竞争：
 *   1. `.arupa-writer.lock`：独占 `O_CREAT | O_EXCL | O_NOFOLLOW`（`0o600`）+ `dev`/`ino`（bigint）复核防被偷 + nonce 校验释放；
 *   2. 竞争时使用异步定时器退避（绝不阻塞 Node 事件循环），严格受 `deadline` 约束；
 *   3. 死 PID（`ESRCH`；`EPERM` 视作存活）或超期锁走原子 `rename-aside` + nonce CAS 接管，恢复时用 `linkSync`（绝不覆盖 POSIX 并发新锁）；
 *   4. 逐段 `lstatSync` 拒绝 `stateDir` 祖先及锁文件的 symlink / NTFS junction 越界，并容忍并发 `mkdirSync` `EEXIST` 与 Windows `openSync` delete-pending；
 *   5. `agy-hook-cursor.json`：使用 `Object.create(null)` 防原型污染，按 `conversationId` + 有界 `turnKey`/`stopKey` 保证重试/续接严格幂等。
 */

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
import { writeFileAtomicSync } from '../statefile.js'

export const WRITER_LOCK_FILE = '.arupa-writer.lock'
export const HOOK_CURSOR_FILE = 'agy-hook-cursor.json'

const DEFAULT_POLL_MS = 15
const DEFAULT_TIMEOUT_MS = 2500
const DEFAULT_STALE_MS = 30_000
const DEFAULT_PARTIAL_GRACE_MS = 500
const MAX_LOCK_BYTES = 4096
const MAX_CURSOR_BYTES = 256 * 1024
const MAX_RECENT_KEYS = 256
const MAX_CONVERSATIONS = 128
const MAX_KEY_LEN = 160
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function sleepAsync(ms) {
  const wait = Number.isFinite(ms) && ms > 0 ? Math.ceil(ms) : 1
  return new Promise((r) => setTimeout(r, wait))
}

function lstatOrNull(p, opts, { tolerateTransient = false } = {}) {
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

function isTransientFsError(err) {
  const code = err?.code
  return code === 'ENOENT' || code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'
}

function isEqualOrInside(parentDir, childPath) {
  const rel = relative(resolve(parentDir), resolve(childPath))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel))
}

function makeLockError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

function isSameInode(a, b) {
  if (!a || !b) return false
  if (a.ino === 0n || b.ino === 0n || a.ino === 0 || b.ino === 0) return true
  return a.dev === b.dev && a.ino === b.ino
}

function clampKey(raw) {
  if (typeof raw !== 'string') return ''
  const s = raw.trim()
  if (!s) return ''
  return s.length > MAX_KEY_LEN ? s.slice(0, MAX_KEY_LEN) : s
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

function readJsonNoFollowBounded(filePath, maxBytes, { tolerateTransient = false } = {}) {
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

/**
 * 跨进程单写者互斥执行 `fn`（支持同步与异步回调；异步退避不阻塞事件循环）。
 */
export async function withArupaWriterLock(stateDir, fn, opts = {}) {
  const { path: absStateDir } = ensureSafeDir(stateDir, { create: true })
  const lockPath = join(absStateDir, WRITER_LOCK_FILE)
  const pollMs = Number.isFinite(opts.pollMs) && opts.pollMs > 0 ? opts.pollMs : DEFAULT_POLL_MS
  const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS
  const staleMs = Number.isFinite(opts.staleMs) && opts.staleMs > 0 ? opts.staleMs : DEFAULT_STALE_MS
  const allowLivePidReclaim = opts.allowLivePidReclaim === true
  const partialGraceMs = Number.isFinite(opts.partialGraceMs) && opts.partialGraceMs >= 0
    ? opts.partialGraceMs
    : DEFAULT_PARTIAL_GRACE_MS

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
    const cur = readJsonNoFollowBounded(lockPath, MAX_LOCK_BYTES, { tolerateTransient: true })
    let reclaimed = false
    if (cur.exists) {
      if (isValidLockRecord(cur.data)) {
        if (isStaleLock(cur.data, now, staleMs, { allowLivePidReclaim })) {
          reclaimed = tryReclaimStaleLock(lockPath, cur.data.nonce, now, staleMs, partialGraceMs, allowLivePidReclaim)
        }
      } else if (now - (cur.mtimeMs ?? now) > partialGraceMs) {
        reclaimed = tryReclaimStaleLock(lockPath, null, now, staleMs, partialGraceMs, allowLivePidReclaim)
      }
    }
    const afterNow = Date.now()
    if (afterNow >= deadline) {
      throw makeLockError('ARUPA_LOCK_TIMEOUT', `Timed out acquiring Arupa writer lock after ${timeoutMs}ms`)
    }
    if (!reclaimed) {
      await sleepAsync(Math.min(pollMs, Math.max(1, deadline - afterNow)))
    }
  }

  try {
    return await fn()
  } finally {
    if (acquired) releaseLockByNonce(lockPath, nonce)
  }
}

function emptyCursor() {
  return {
    version: 1,
    updatedAt: '',
    recentTurnKeys: [],
    recentStopKeys: [],
    conversations: Object.create(null),
  }
}

/** 读取有界幂等 Hook 游标（缺失或损坏时安全回落空游标） */
export function readHookCursor(stateDir) {
  try {
    const { ok, path: absStateDir } = ensureSafeDir(stateDir, { create: false })
    if (!ok) return emptyCursor()
    const res = readJsonNoFollowBounded(join(absStateDir, HOOK_CURSOR_FILE), MAX_CURSOR_BYTES, { tolerateTransient: true })
    if (!res.exists || !res.data) return emptyCursor()
    const d = res.data
    const convs = Object.create(null)
    if (d.conversations && typeof d.conversations === 'object' && !Array.isArray(d.conversations)) {
      for (const k of Object.keys(d.conversations)) {
        if (FORBIDDEN_KEYS.has(k) || !k.trim()) continue
        const entry = d.conversations[k]
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
        convs[k.slice(0, 128)] = {
          lastStepIdx: Number.isInteger(entry.lastStepIdx) ? entry.lastStepIdx : -1,
          lastStopStepIdx: Number.isInteger(entry.lastStopStepIdx) ? entry.lastStopStepIdx : -1,
          updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : '',
        }
      }
    }
    return {
      version: 1,
      updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : '',
      recentTurnKeys: Array.isArray(d.recentTurnKeys)
        ? d.recentTurnKeys.map(clampKey).filter(Boolean).slice(-MAX_RECENT_KEYS)
        : [],
      recentStopKeys: Array.isArray(d.recentStopKeys)
        ? d.recentStopKeys.map(clampKey).filter(Boolean).slice(-MAX_RECENT_KEYS)
        : [],
      conversations: convs,
    }
  } catch (err) {
    if (err?.code === 'SYMLINK_REJECTED' || err?.code === 'PATH_ESCAPE') throw err
    return emptyCursor()
  }
}

export function hasTurnKey(cursor, turnKey) {
  const k = clampKey(turnKey)
  if (!k) return false
  return Array.isArray(cursor?.recentTurnKeys) && cursor.recentTurnKeys.includes(k)
}

export function hasStopKey(cursor, stopKey) {
  const k = clampKey(stopKey)
  if (!k) return false
  return Array.isArray(cursor?.recentStopKeys) && cursor.recentStopKeys.includes(k)
}

function appendBoundedUnique(list, key, maxLen) {
  const k = clampKey(key)
  if (!k) return Array.isArray(list) ? list.slice(-maxLen) : []
  const arr = Array.isArray(list) ? list.filter((x) => x !== k) : []
  arr.push(k)
  return arr.length > maxLen ? arr.slice(-maxLen) : arr
}

/** 原子持久化 Hook 游标（调用方应已持有 `withArupaWriterLock`） */
export function recordHookTurnKey(stateDir, { conversationId, stepIdx, stopStepIdx, turnKey, stopKey, now = Date.now() } = {}) {
  const { path: absStateDir } = ensureSafeDir(stateDir, { create: true })
  const cursor = readHookCursor(absStateDir)
  const iso = new Date(Number.isFinite(now) ? now : Date.now()).toISOString()

  if (typeof turnKey === 'string' && turnKey) {
    cursor.recentTurnKeys = appendBoundedUnique(cursor.recentTurnKeys, turnKey, MAX_RECENT_KEYS)
  }
  if (typeof stopKey === 'string' && stopKey) {
    cursor.recentStopKeys = appendBoundedUnique(cursor.recentStopKeys, stopKey, MAX_RECENT_KEYS)
  }
  if (typeof conversationId === 'string' && conversationId.trim()) {
    const cid = conversationId.trim().slice(0, 128)
    if (!FORBIDDEN_KEYS.has(cid)) {
      const prev = Object.hasOwn(cursor.conversations, cid) && cursor.conversations[cid] && typeof cursor.conversations[cid] === 'object'
        ? cursor.conversations[cid]
        : { lastStepIdx: -1, lastStopStepIdx: -1, updatedAt: '' }
      const prevStep = Number.isInteger(prev.lastStepIdx) ? prev.lastStepIdx : -1
      const prevStop = Number.isInteger(prev.lastStopStepIdx) ? prev.lastStopStepIdx : -1
      const next = {
        lastStepIdx: Number.isInteger(stepIdx) ? Math.max(prevStep, stepIdx) : prevStep,
        lastStopStepIdx: Number.isInteger(stopStepIdx) ? Math.max(prevStop, stopStepIdx) : prevStop,
        updatedAt: iso,
      }
      delete cursor.conversations[cid]
      cursor.conversations[cid] = next
      const keys = Object.keys(cursor.conversations)
      while (keys.length > MAX_CONVERSATIONS) {
        delete cursor.conversations[keys.shift()]
      }
    }
  }
  cursor.updatedAt = iso
  const cursorPath = join(absStateDir, HOOK_CURSOR_FILE)
  const existing = lstatOrNull(cursorPath)
  if (existing && existing.isSymbolicLink()) {
    throw makeLockError('SYMLINK_REJECTED', `Cursor file must not be a symlink: ${cursorPath}`)
  }
  writeFileAtomicSync(cursorPath, JSON.stringify(cursor))
  return cursor
}
