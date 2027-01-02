/**
 * Arupa 3.0 宿主无关主动脉搏、执念闭环、7 天记忆衰减与休眠整理内核（`lib/proactive/core.js`）。
 *
 * 严格约束：
 *   - 零 DSH / Cordis / `zod` / `schemastery` / 第三方依赖；
 *   - 零特定 IM 绑定：只产出渠道无关的标准 Heartbeat / CloudEvents JSON 信封与 `NO_REPLY` 静默契约；
 *   - 逐段 `lstatSync` 拒绝 symlink/junction + `O_NOFOLLOW | O_NONBLOCK` + bigint inode 校验 + 有界读写；
 *   - `proactive.json` 跨进程单写者锁下运行、`lastUserMessageAt` 单调不回退、解析损坏保守 `paused: true`；
 *   - 严禁向模型/外部泄漏 ψ、原始向量或内部打分。
 */

import { randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  copyFileSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs'
import { isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path'
import { createLatentEngine } from '../latent-engine.js'
import { redactSensitiveIdentifiers } from '../latent/index.js'
import { openMemoryStore } from '../memory/core.js'
import { resolveActiveWikiLayout } from '../paths.js'
import { writeFileAtomicSync } from '../statefile.js'
import { withArupaWriterLockSync } from '../writer-lock.js'
import { decide, inQuietHours, localDate } from './decide.js'
import { listVaultAssertionFiles } from './material.js'
import { buildObsessionPrepInstruction, sanitizeObsessionClue } from './obsession-prep.js'
import { buildPrompt, validate } from './prompt-rules.js'

export const HEARTBEAT_TURN_MARKER = '[ARUPA_HEARTBEAT'
export const PROACTIVE_STATE_FILE = 'proactive.json'
export const WIKI_NOTE_MARK = '<!-- generated-by: dsh-arupa:wiki-note -->'
const PROTECTED_PERSONA_NOTES = new Set([
  '01-SELF/风格与边界.md',
  '01-SELF/风格与双档表达.md',
  '02-BOND/关系定位.md',
  '02-BOND/关系定位与互动偏好.md',
])
export const SLEEP_BUFFER_FILE = 'sleep-buffer.json'
export const LINT_STATE_FILE = 'lint-state.json'
export const DECAY_INTERVAL_MS = 7 * 86_400_000
export const CONSOLIDATE_IDLE_MS = 30 * 60_000
export const CONSOLIDATE_COOLDOWN_MS = 6 * 3_600_000
export const TURN_GRACE_MS = 60_000
export const BUSY_LEASE_MS = 15 * 60_000
export const TRIGGER_LEASE_MS = 15 * 60_000
export const DEFAULT_POLL_MS = 600_000

const MAX_STATE_BYTES = 64 * 1024
const MAX_SLEEP_BYTES = 96 * 1024
const MAX_SLEEP_ENTRIES = 48
const SALIENT_SLEEP_RE = /(?:记住|别忘了|约定|承诺|意义|真相|活着|人生|哲学|价值|眼泪|哭|破防|感动|信任|关系|底线|原则|写一封信|朝闻道)/u
const CODE_SYMBOL_RE = /[{}[\];<>\\|`=]/g
const MAX_WIKI_MD_BYTES = 16 * 1024
const MAX_SEED_FILE_BYTES = 24 * 1024
const MAX_ASSERTION_SEEDS = 24
const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g
const DEFLECT_RE = /(?:别提|不想聊|别说这|别问了|算了不聊|烦死了|闭嘴|少提这个)/u
const ALLOWED_WIKI_DOMAINS = new Set(['01-SELF', '02-BOND', '03-INSIGHTS'])
const WIN_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const SQLITE_SIDECARS = ['-wal', '-shm', '-journal']

const DEFAULT_CROSS_HOST = Object.freeze({
  nhppClock: Object.freeze({ lastEvalMs: 0, rollbackStreak: 0 }),
  activeTrigger: null,
  lastDecayAtMs: 0,
  lastConsolidateAtMs: 0,
  lastTurnStartMs: 0,
  lastTurnStopMs: 0,
  activeConversationId: null,
})

function defaultProactiveState() {
  return {
    energy: null,
    energyDate: null,
    todayCount: 0,
    lastUserMessageAt: null,
    unansweredCount: 0,
    paused: false,
    pausedReason: null,
    quietHours: { start: '23:00', end: '08:00' },
    maxPerDay: null,
    maxUnanswered: 2,
    minGapMs: 90 * 60_000,
    nextEligibleAt: null,
    lastProactiveAt: null,
    recentProactive: [],
    moodLow: null,
    pending: [],
    gatherDue: false,
    lastGatherAt: null,
    crossHost: {
      nhppClock: { lastEvalMs: 0, rollbackStreak: 0 },
      activeTrigger: null,
      lastDecayAtMs: 0,
      lastConsolidateAtMs: 0,
      lastTurnStartMs: 0,
      lastTurnStopMs: 0,
      activeConversationId: null,
    },
  }
}

export function laterIso(a, b) {
  const isEmpty = (v) => v === null || v === undefined || v === ''
  if (isEmpty(a) && isEmpty(b)) return null
  if (isEmpty(a)) return b
  if (isEmpty(b)) return a
  const ta = Date.parse(a)
  const tb = Date.parse(b)
  if (!Number.isFinite(ta)) return Number.isFinite(tb) ? b : a
  if (!Number.isFinite(tb)) return a
  return tb > ta ? b : a
}

function readEffectiveTodayCount(state, nowMs) {
  const today = localDate(new Date(Number.isFinite(nowMs) ? nowMs : Date.now()))
  if (state?.energyDate && state.energyDate !== today) return 0
  return Number(state?.todayCount) || 0
}

function subtractQuietHoursFromDtHours(prevEvalMs, nowMs, rawDtHours, quietHours) {
  const prev = Number(prevEvalMs) || 0
  const ts = Number(nowMs) || 0
  if (!(prev > 0 && ts > prev && Number.isFinite(rawDtHours) && rawDtHours > 0) || !quietHours) return rawDtHours
  const spanMs = Math.min(ts - prev, 24 * 3_600_000)
  const startMs = ts - spanMs
  const stepMs = 60_000
  if (spanMs < stepMs) return inQuietHours(new Date(ts), quietHours) ? 0 : rawDtHours
  let activeMs = 0
  for (let cur = startMs + stepMs; cur <= ts; cur += stepMs) {
    if (!inQuietHours(new Date(cur), quietHours)) activeMs += stepMs
  }
  const tail = (ts - startMs) % stepMs
  if (tail > 0 && !inQuietHours(new Date(ts), quietHours)) activeMs += tail
  return Math.min(rawDtHours, Math.max(0, activeMs / 3_600_000))
}

export function computeElapsedNhppDtHours(clock, nowMs, fallbackPollMs = DEFAULT_POLL_MS) {
  const clampH = (x) => Math.min(24, Math.max(0, x))
  const YEAR_MS = 365 * 86_400_000
  const fallbackHours = clampH(
    Number.isFinite(Number(fallbackPollMs)) && Number(fallbackPollMs) > 0
      ? Number(fallbackPollMs) / 3_600_000
      : 1.0,
  )
  const ts = Number(nowMs)
  if (!Number.isFinite(ts) || ts <= 0) {
    return {
      dtPollHours: 0,
      nextLastEvalMs: Number(clock?.lastEvalMs) || 0,
      nextRollbackStreak: Number(clock?.rollbackStreak) || 0,
    }
  }
  const prev = Number(clock?.lastEvalMs) || 0
  if (prev <= 0) {
    return { dtPollHours: fallbackHours, nextLastEvalMs: ts, nextRollbackStreak: 0 }
  }
  if (ts < prev) {
    const streak = (Number(clock?.rollbackStreak) || 0) + 1
    if (streak >= 3 || (prev - ts) > YEAR_MS) {
      return { dtPollHours: 0, nextLastEvalMs: ts, nextRollbackStreak: 0 }
    }
    return { dtPollHours: 0, nextLastEvalMs: prev, nextRollbackStreak: streak }
  }
  if (ts === prev) {
    return { dtPollHours: 0, nextLastEvalMs: prev, nextRollbackStreak: Number(clock?.rollbackStreak) || 0 }
  }
  return { dtPollHours: clampH((ts - prev) / 3_600_000), nextLastEvalMs: ts, nextRollbackStreak: 0 }
}

function lstatOrNull(p, opts) {
  try {
    return opts ? lstatSync(p, opts) : lstatSync(p)
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return null
    throw err
  }
}

function isEqualOrInside(parentDir, childPath) {
  const rel = relative(resolve(parentDir), resolve(childPath))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel))
}

function makeCodeError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

function assertNoSymlinkChain(rootDir, targetPath, { allowMissingLeaf = true, expectDir = false } = {}) {
  if (!rootDir || !targetPath) return { ok: false, exists: false, reason: 'PATH_ESCAPE', stat: null }
  const absRoot = resolve(rootDir)
  const absTarget = resolve(targetPath)
  if (!isEqualOrInside(absRoot, absTarget)) return { ok: false, exists: false, reason: 'PATH_ESCAPE', stat: null }

  const parsedRoot = parsePath(absRoot)
  const rootSegs = absRoot.slice(parsedRoot.root.length).split(/[\\/]+/).filter(Boolean)
  let curRoot = parsedRoot.root
  for (const seg of rootSegs) {
    curRoot = join(curRoot, seg)
    const rst = lstatOrNull(curRoot)
    if (!rst) return { ok: allowMissingLeaf, exists: false, reason: allowMissingLeaf ? null : 'ENOENT', stat: null }
    if (rst.isSymbolicLink()) return { ok: false, exists: false, reason: 'SYMLINK_REJECTED', stat: null }
  }
  const realRoot = realpathSync(absRoot)
  const rel = relative(absRoot, absTarget)
  if (!rel) return { ok: true, exists: true, reason: null, stat: lstatOrNull(absRoot) }

  const segs = rel.split(/[\\/]+/).filter(Boolean)
  let cur = absRoot
  for (let i = 0; i < segs.length; i++) {
    const isLeaf = i === segs.length - 1
    cur = join(cur, segs[i])
    const st = lstatOrNull(cur)
    if (!st) return { ok: allowMissingLeaf, exists: false, reason: allowMissingLeaf ? null : 'ENOENT', stat: null }
    if (st.isSymbolicLink()) return { ok: false, exists: false, reason: 'SYMLINK_REJECTED', stat: null }
    if (!isLeaf && !st.isDirectory()) return { ok: false, exists: false, reason: 'PATH_ESCAPE', stat: null }
    if (isLeaf && expectDir && !st.isDirectory()) return { ok: false, exists: false, reason: 'PATH_ESCAPE', stat: null }
    if (isLeaf && !expectDir && !st.isFile()) return { ok: false, exists: false, reason: 'PATH_ESCAPE', stat: null }
    const realCur = realpathSync(cur)
    if (!isEqualOrInside(realRoot, realCur)) return { ok: false, exists: false, reason: 'PATH_ESCAPE', stat: null }
  }
  return { ok: true, exists: true, reason: null, stat: lstatOrNull(absTarget) }
}

function readUtf8NoFollowBounded(rootDir, filePath, maxBytes) {
  const check = assertNoSymlinkChain(rootDir, filePath, { allowMissingLeaf: false, expectDir: false })
  if (!check.ok || !check.exists) {
    if (check.reason === 'SYMLINK_REJECTED' || check.reason === 'PATH_ESCAPE') {
      throw makeCodeError(check.reason, check.reason)
    }
    return null
  }
  const lst = lstatOrNull(filePath, { bigint: true })
  if (!lst || !lst.isFile() || lst.isSymbolicLink()) return null
  if (lst.size === 0n) return { text: '', mtimeMs: Number(lst.mtimeMs) }
  if (lst.size > BigInt(maxBytes)) return { text: null, truncated: true, mtimeMs: Number(lst.mtimeMs) }
  const flags = constants.O_RDONLY
    | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
    | (typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0)
  const fd = openSync(filePath, flags)
  try {
    const fst = fstatSync(fd, { bigint: true })
    if (!fst.isFile()) return null
    if (lst.ino && fst.ino && (fst.dev !== lst.dev || fst.ino !== lst.ino)) {
      throw makeCodeError('SYMLINK_REJECTED', 'File changed during open')
    }
    const len = Number(fst.size)
    if (len > maxBytes) return { text: null, truncated: true, mtimeMs: Number(fst.mtimeMs) }
    const buf = Buffer.allocUnsafe(len)
    let off = 0
    while (off < len) {
      const n = readSync(fd, buf, off, len - off, off)
      if (n <= 0) break
      off += n
    }
    return {
      text: buf.subarray(0, off).toString('utf8').replace(/^\uFEFF/, ''),
      truncated: false,
      mtimeMs: Number(fst.mtimeMs),
    }
  } finally {
    closeSync(fd)
  }
}

function checkSqliteSidecars(dbPath) {
  for (const ext of SQLITE_SIDECARS) {
    const st = lstatOrNull(`${dbPath}${ext}`)
    if (!st) continue
    if (st.isSymbolicLink() || !st.isFile()) return false
  }
  return true
}

function ensureSafeStateDir(paths) {
  if (!paths?.dataRoot || !paths?.state) return false
  const check = assertNoSymlinkChain(paths.dataRoot, paths.state, { allowMissingLeaf: true, expectDir: true })
  if (!check.ok) throw makeCodeError(check.reason || 'PATH_ESCAPE', check.reason || 'Unsafe state dir')
  mkdirSync(paths.state, { recursive: true })
  const recheck = assertNoSymlinkChain(paths.dataRoot, paths.state, { allowMissingLeaf: false, expectDir: true })
  if (!recheck.ok) throw makeCodeError(recheck.reason || 'PATH_ESCAPE', check.reason || 'Unsafe state dir')
  return true
}

function sanitizeText(raw, maxLen = 500) {
  const cleaned = redactSensitiveIdentifiers(String(raw ?? '').replace(CONTROL_CHARS_RE, '')).trim()
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned
}

function sanitizeSingleLine(raw, maxLen = 160) {
  return sanitizeText(raw, maxLen).replace(/\s*\r?\n+\s*/g, ' ').trim()
}

function normalizeCrossHost(raw) {
  const c = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const clk = c.nhppClock && typeof c.nhppClock === 'object' ? c.nhppClock : {}
  const tr = c.activeTrigger && typeof c.activeTrigger === 'object' && typeof c.activeTrigger.id === 'string'
    ? {
        id: String(c.activeTrigger.id).slice(0, 64),
        action: String(c.activeTrigger.action ?? 'proactive_speak').slice(0, 40),
        createdAtMs: Number.isFinite(Number(c.activeTrigger.createdAtMs)) ? Number(c.activeTrigger.createdAtMs) : 0,
        hasMaterial: Boolean(c.activeTrigger.hasMaterial),
        isObsessionBurst: Boolean(c.activeTrigger.isObsessionBurst),
        motive: String(c.activeTrigger.motive ?? 'spontaneous').slice(0, 40),
        topic: sanitizeSingleLine(c.activeTrigger.topic ?? '', 100),
      }
    : null
  return {
    nhppClock: {
      lastEvalMs: Number.isFinite(Number(clk.lastEvalMs)) ? Number(clk.lastEvalMs) : 0,
      rollbackStreak: Number.isInteger(clk.rollbackStreak) && clk.rollbackStreak >= 0 ? clk.rollbackStreak : 0,
    },
    activeTrigger: tr,
    lastDecayAtMs: Number.isFinite(Number(c.lastDecayAtMs)) ? Number(c.lastDecayAtMs) : 0,
    lastConsolidateAtMs: Number.isFinite(Number(c.lastConsolidateAtMs)) ? Number(c.lastConsolidateAtMs) : 0,
    lastTurnStartMs: Number.isFinite(Number(c.lastTurnStartMs)) ? Number(c.lastTurnStartMs) : 0,
    lastTurnStopMs: Number.isFinite(Number(c.lastTurnStopMs)) ? Number(c.lastTurnStopMs) : 0,
    activeConversationId: typeof c.activeConversationId === 'string' && c.activeConversationId.trim()
      ? c.activeConversationId.trim().slice(0, 128)
      : null,
  }
}

export function readProactiveState(paths) {
  const base = defaultProactiveState()
  if (!paths?.dataRoot || !paths?.state) return base
  const filePath = join(paths.state, PROACTIVE_STATE_FILE)
  const read = readUtf8NoFollowBounded(paths.dataRoot, filePath, MAX_STATE_BYTES)
  if (!read) return base
  if (read.truncated || !read.text) {
    return { ...base, paused: true, pausedReason: 'corrupt-state' }
  }
  try {
    const parsed = JSON.parse(read.text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...base, paused: true, pausedReason: 'corrupt-state' }
    }
    return {
      ...base,
      ...parsed,
      recentProactive: Array.isArray(parsed.recentProactive) ? parsed.recentProactive.slice(0, 20) : [],
      pending: Array.isArray(parsed.pending) ? parsed.pending.slice(0, 12) : [],
      quietHours: (parsed.quietHours && typeof parsed.quietHours === 'object' && parsed.quietHours.start && parsed.quietHours.end)
        ? { start: String(parsed.quietHours.start), end: String(parsed.quietHours.end) }
        : base.quietHours,
      crossHost: normalizeCrossHost(parsed.crossHost ?? DEFAULT_CROSS_HOST),
    }
  } catch {
    return { ...base, paused: true, pausedReason: 'corrupt-state' }
  }
}

export function writeProactiveState(paths, nextState) {
  if (!paths?.dataRoot || !paths?.state) return false
  ensureSafeStateDir(paths)
  const filePath = join(paths.state, PROACTIVE_STATE_FILE)
  const check = assertNoSymlinkChain(paths.dataRoot, filePath, { allowMissingLeaf: true, expectDir: false })
  if (!check.ok) throw makeCodeError(check.reason || 'PATH_ESCAPE', check.reason || 'Unsafe proactive state path')
  return withArupaWriterLockSync(paths.state, () => {
    const recheck = assertNoSymlinkChain(paths.dataRoot, filePath, { allowMissingLeaf: true, expectDir: false })
    if (!recheck.ok) throw makeCodeError(recheck.reason || 'PATH_ESCAPE', recheck.reason || 'Unsafe proactive state path')
    let prev = null
    try {
      prev = readProactiveState(paths)
    } catch {
      prev = null
    }
    const merged = {
      ...defaultProactiveState(),
      ...(nextState && typeof nextState === 'object' ? nextState : {}),
      lastUserMessageAt: laterIso(prev?.lastUserMessageAt, nextState?.lastUserMessageAt),
      crossHost: normalizeCrossHost(nextState?.crossHost ?? prev?.crossHost),
    }
    writeFileAtomicSync(filePath, JSON.stringify(merged, null, 2) + '\n')
    return true
  })
}

export function readSleepBuffer(paths) {
  if (!paths?.dataRoot || !paths?.state) return []
  const filePath = join(paths.state, SLEEP_BUFFER_FILE)
  const read = readUtf8NoFollowBounded(paths.dataRoot, filePath, MAX_SLEEP_BYTES)
  if (!read || read.truncated || !read.text) return []
  try {
    const parsed = JSON.parse(read.text)
    const items = Array.isArray(parsed?.entries) ? parsed.entries : (Array.isArray(parsed) ? parsed : [])
    return items
      .filter((x) => x && typeof x === 'object' && typeof x.id === 'string' && typeof x.userText === 'string')
      .slice(-MAX_SLEEP_ENTRIES)
  } catch {
    return []
  }
}

export function isHighSalienceSleepEntry(entry) {
  const userText = String(entry?.userText ?? '').trim()
  if (userText.length < 18) return false
  if (userText.includes('```') || /^\s*[\[{]/.test(userText)) return false
  if (SALIENT_SLEEP_RE.test(userText)) return true
  if (userText.length >= 60) {
    const symCount = (userText.match(CODE_SYMBOL_RE) ?? []).length
    if (symCount / userText.length < 0.12) return true
  }
  return false
}

export function trimSleepBufferEntries(entries, {
  maxEntries = MAX_SLEEP_ENTRIES,
  maxBytes = MAX_SLEEP_BYTES,
} = {}) {
  const list = Array.isArray(entries) ? entries.slice() : []
  const maxProtected = Math.max(4, Math.floor(maxEntries / 3))
  const computeProtected = (arr) => {
    const prot = new Set()
    for (let i = arr.length - 1; i >= 0 && prot.size < maxProtected; i--) {
      const e = arr[i]
      if (e && (e.salient === true || isHighSalienceSleepEntry(e))) prot.add(i)
    }
    return prot
  }
  const dropOne = (arr) => {
    const prot = computeProtected(arr)
    for (let i = 0; i < arr.length; i++) {
      if (!prot.has(i)) {
        arr.splice(i, 1)
        return
      }
    }
    if (arr.length > 0) arr.shift()
  }
  while (list.length > maxEntries) dropOne(list)
  let payload = JSON.stringify({ version: 1, entries: list })
  while (Buffer.byteLength(payload, 'utf8') > maxBytes - 1024 && list.length > 1) {
    dropOne(list)
    payload = JSON.stringify({ version: 1, entries: list })
  }
  return { entries: list, payload }
}

function writeSleepBuffer(paths, entries) {
  ensureSafeStateDir(paths)
  const filePath = join(paths.state, SLEEP_BUFFER_FILE)
  const check = assertNoSymlinkChain(paths.dataRoot, filePath, { allowMissingLeaf: true, expectDir: false })
  if (!check.ok) throw makeCodeError(check.reason || 'PATH_ESCAPE', check.reason || 'Unsafe sleep buffer path')
  withArupaWriterLockSync(paths.state, () => {
    const recheck = assertNoSymlinkChain(paths.dataRoot, filePath, { allowMissingLeaf: true, expectDir: false })
    if (!recheck.ok) throw makeCodeError(recheck.reason || 'PATH_ESCAPE', recheck.reason || 'Unsafe sleep buffer path')
    const { payload } = trimSleepBufferEntries(entries)
    writeFileAtomicSync(filePath, payload)
  })
}

export function isHeartbeatSyntheticInput(text, env = process.env) {
  if (env && env.ARUPA_HEARTBEAT_TURN === '1') return true
  const s = String(text ?? '').trimStart()
  return s.startsWith(HEARTBEAT_TURN_MARKER)
}

function readExternalLintLastRunMs(paths) {
  if (!paths?.dataRoot || !paths?.state) return 0
  try {
    const lintPath = join(paths.state, LINT_STATE_FILE)
    const read = readUtf8NoFollowBounded(paths.dataRoot, lintPath, 16 * 1024)
    if (!read || read.truncated) return 0
    let best = 0
    if (read.text) {
      const parsed = JSON.parse(read.text)
      for (const k of ['lastRunAt', 'lastRun', 'updatedAt']) {
        const ms = typeof parsed?.[k] === 'string' ? Date.parse(parsed[k]) : Number(parsed?.[k])
        if (Number.isFinite(ms) && ms > best) best = ms
      }
    }
    return best
  } catch {
    return 0
  }
}

function readDbLastDecayMs(paths) {
  if (!paths?.dataRoot || !paths?.memoryDb) return 0
  let store = null
  try {
    const dbCheck = assertNoSymlinkChain(paths.dataRoot, paths.memoryDb, { allowMissingLeaf: false, expectDir: false })
    if (!dbCheck.ok || !dbCheck.exists || !checkSqliteSidecars(paths.memoryDb)) return 0
    store = openMemoryStore(paths.memoryDb, { readonly: true })
    if (!store?.db || typeof store.db.prepare !== 'function') return 0
    const row = store.db.prepare('PRAGMA application_id').get()
    const appId = Number(row?.application_id ?? 0)
    return (Number.isInteger(appId) && appId >= 20_000_000 && appId <= 200_000_000)
      ? appId * 60_000
      : 0
  } catch {
    return 0
  } finally {
    try { store?.close?.() } catch { /* ignore */ }
  }
}

const MAX_IN_PROCESS_DECAY_ROOTS = 64
const inProcessLastDecayByRoot = new Map()

function rememberInProcessDecayMs(dataRoot, ts) {
  if (!dataRoot || !Number.isFinite(ts) || ts <= 0) return
  const key = resolve(dataRoot)
  const prev = inProcessLastDecayByRoot.get(key) ?? 0
  if (ts > prev) {
    if (inProcessLastDecayByRoot.size >= MAX_IN_PROCESS_DECAY_ROOTS && !inProcessLastDecayByRoot.has(key)) {
      const oldestKey = inProcessLastDecayByRoot.keys().next().value
      if (oldestKey !== undefined) inProcessLastDecayByRoot.delete(oldestKey)
    }
    inProcessLastDecayByRoot.set(key, ts)
  }
}

function readInProcessDecayMs(dataRoot) {
  if (!dataRoot) return 0
  return inProcessLastDecayByRoot.get(resolve(dataRoot)) ?? 0
}

function stampDbLastDecayMs(paths, ts, openStore = openMemoryStore) {
  if (!paths?.dataRoot || !paths?.memoryDb || !Number.isFinite(ts)) return false
  const epochMin = Math.max(1, Math.floor(ts / 60_000))
  if (epochMin < 20_000_000 || epochMin > 200_000_000) return false
  const dbCheck = assertNoSymlinkChain(paths.dataRoot, paths.memoryDb, { allowMissingLeaf: false, expectDir: false })
  if (!dbCheck.ok || !dbCheck.exists || !checkSqliteSidecars(paths.memoryDb)) return false
  let store = null
  try {
    store = openStore(paths.memoryDb)
    if (store?.db && typeof store.db.exec === 'function') {
      store.db.exec(`PRAGMA application_id = ${epochMin}`)
      return true
    }
    return false
  } finally {
    try { store?.close?.() } catch { /* ignore */ }
  }
}

/**
 * 7 天幂等 SQLite 遗忘衰减 + FTS5 完整性自愈（与 DSH `lint-state.json`、`PRAGMA application_id` 及进程内游标协同防双倍折半）。
 */
export function runPeriodicMemoryDecay(paths, { nowMs = Date.now(), force = false, openStore = openMemoryStore } = {}) {
  const ts = Number.isFinite(nowMs) ? nowMs : Date.now()
  if (!paths?.dataRoot || !paths?.state || !paths?.memoryDb) {
    return { ran: false, reason: 'missing-paths', processed: 0, count: 0, ftsRebuilt: false }
  }
  const state = readProactiveState(paths)
  const extLintMs = readExternalLintLastRunMs(paths)
  const dbDecayMs = readDbLastDecayMs(paths)
  const inProcMs = readInProcessDecayMs(paths.dataRoot)
  const lastDecayMs = Math.max(state.crossHost.lastDecayAtMs || 0, extLintMs, dbDecayMs, inProcMs)

  if (!force && lastDecayMs > 0 && ts - lastDecayMs < DECAY_INTERVAL_MS) {
    if (lastDecayMs > (state.crossHost.lastDecayAtMs || 0)) {
      state.crossHost.lastDecayAtMs = lastDecayMs
      try { writeProactiveState(paths, state) } catch { /* ignore */ }
    }
    const targetEpochMin = Math.floor(lastDecayMs / 60_000)
    if (
      targetEpochMin >= 20_000_000 &&
      targetEpochMin <= 200_000_000 &&
      Math.floor(dbDecayMs / 60_000) < targetEpochMin
    ) {
      try { stampDbLastDecayMs(paths, lastDecayMs, openStore) } catch { /* ignore */ }
    }
    return { ran: false, reason: 'not-due', lastDecayAtMs: lastDecayMs, processed: 0, count: 0, ftsRebuilt: false }
  }

  const dbCheck = assertNoSymlinkChain(paths.dataRoot, paths.memoryDb, { allowMissingLeaf: false, expectDir: false })
  if (!dbCheck.ok || !dbCheck.exists || !checkSqliteSidecars(paths.memoryDb)) {
    return { ran: false, reason: dbCheck.exists ? 'unsafe-db' : 'no-db', processed: 0, count: 0, ftsRebuilt: false }
  }

  let store = null
  let processed = 0
  try {
    try {
      store = openStore(paths.memoryDb)
      processed = store.decayBatch(ts)
    } catch {
      return { ran: false, reason: 'decay-error', processed: 0, count: 0, ftsRebuilt: false }
    }

    // decayBatch 已提交：立刻落进程内游标并隔离全部后置步骤，防止任意后置异常触发二次折半
    rememberInProcessDecayMs(paths.dataRoot, ts)

    let dbStampFailed = false
    try {
      if (store.db && typeof store.db.exec === 'function') {
        const epochMin = Math.max(1, Math.floor(ts / 60_000))
        if (epochMin >= 20_000_000 && epochMin <= 200_000_000) {
          store.db.exec(`PRAGMA application_id = ${epochMin}`)
        }
      }
    } catch {
      dbStampFailed = true
    }

    let statePersistFailed = false
    try {
      state.crossHost.lastDecayAtMs = ts
      writeProactiveState(paths, state)
    } catch {
      statePersistFailed = true
    }

    let ftsRebuilt = false
    try {
      if (store.db && typeof store.db.prepare === 'function') {
        try {
          store.db.prepare("INSERT INTO memory_fts(memory_fts) VALUES('integrity-check')").run()
        } catch {
          try {
            store.db.prepare("INSERT INTO memory_fts(memory_fts) VALUES('rebuild')").run()
            ftsRebuilt = true
          } catch { /* best-effort */ }
        }
      }
    } catch { /* best-effort */ }

    let count = 0
    let countFailed = false
    try {
      count = typeof store.count === 'function' ? store.count() : 0
    } catch {
      countFailed = true
    }

    return {
      ran: true,
      reason: 'executed',
      lastDecayAtMs: ts,
      processed,
      count,
      ftsRebuilt,
      ...(dbStampFailed ? { dbStampFailed: true } : {}),
      ...(statePersistFailed ? { statePersistFailed: true } : {}),
      ...(countFailed ? { countFailed: true } : {}),
    }
  } finally {
    try { store?.close?.() } catch { /* ignore */ }
  }
}

function hasAnchorOverlap(anchorCue, userText) {
  const cue = String(anchorCue ?? '').trim().toLowerCase()
  const text = String(userText ?? '').trim().toLowerCase()
  if (!cue || !text) return false
  const wordTokens = cue.match(/[a-z0-9]{2,}/g) ?? []
  for (const tok of wordTokens) {
    if (text.includes(tok)) return true
  }
  const cjk = cue.replace(/[^\u4e00-\u9fff]/g, '')
  if (cjk.length >= 2) {
    for (let i = 0; i <= cjk.length - 2; i++) {
      if (text.includes(cjk.slice(i, i + 2))) return true
    }
  }
  return false
}

export function recordProactiveHumanTurn(paths, { userText = '', conversationId = null, nowMs = Date.now(), engine = null } = {}) {
  if (!paths?.dataRoot || !paths?.state) return { unansweredCount: 0 }
  return withCoreStateLock(paths, () => {
    const ts = Number.isFinite(nowMs) ? nowMs : Date.now()
    const state = readProactiveState(paths)
    state.lastUserMessageAt = laterIso(state.lastUserMessageAt, new Date(ts).toISOString())
    state.unansweredCount = 0
    if (state.nextEligibleAt) {
      const nextMs = Date.parse(state.nextEligibleAt)
      if (!Number.isFinite(nextMs) || nextMs <= ts) state.nextEligibleAt = null
    }
    if (state.paused && state.pausedReason === 'unanswered-cap') {
      state.paused = false
      state.pausedReason = null
    }
    state.crossHost.lastTurnStartMs = ts
    if (conversationId && typeof conversationId === 'string') {
      state.crossHost.activeConversationId = conversationId.trim().slice(0, 128) || null
    }
    if (state.crossHost.activeTrigger && ts - state.crossHost.activeTrigger.createdAtMs >= TRIGGER_LEASE_MS) {
      state.crossHost.activeTrigger = null
    }

    let echoApplied = null
    if (engine && typeof engine.getObsession === 'function' && typeof engine.applyObsessionEcho === 'function') {
      try {
        const obs = engine.getObsession({ nowMs: ts })
        if (obs && obs.state !== 'dormant') {
          if (DEFLECT_RE.test(userText)) {
            engine.applyObsessionEcho('deflected', { unansweredCount: 0, nowMs: ts })
            echoApplied = 'deflected'
          } else if (obs.anchorCue && hasAnchorOverlap(obs.anchorCue, userText)) {
            engine.applyObsessionEcho('fulfilled', { unansweredCount: 0, nowMs: ts })
            echoApplied = 'fulfilled'
          }
        }
      } catch { /* ignore */ }
    }
    writeProactiveState(paths, state)
    return { unansweredCount: 0, echoApplied }
  })
}

export function recordProactiveTurnStop(paths, {
  conversationId = '_default',
  userText = '',
  assistantText = '',
  normalTermination = true,
  nowMs = Date.now(),
} = {}) {
  if (!paths?.dataRoot || !paths?.state) return { buffered: false }
  return withCoreStateLock(paths, () => {
    const ts = Number.isFinite(nowMs) ? nowMs : Date.now()
    const state = readProactiveState(paths)
    state.crossHost.lastTurnStopMs = ts
    writeProactiveState(paths, state)

    if (!normalTermination) return { buffered: false }
    const safeUser = sanitizeText(userText, 500)
    if (!safeUser || isHeartbeatSyntheticInput(safeUser)) return { buffered: false }
    const safeAssistant = sanitizeText(assistantText, 600)
    const entries = readSleepBuffer(paths)
    const id = `sb-${ts}-${randomBytes(3).toString('hex')}`
    const salient = isHighSalienceSleepEntry({ userText: safeUser, assistantText: safeAssistant })
    entries.push({
      id,
      at: new Date(ts).toISOString(),
      convId: String(conversationId || '_default').slice(0, 64),
      userText: safeUser,
      assistantText: safeAssistant,
      ...(salient ? { salient: true } : {}),
    })
    writeSleepBuffer(paths, entries)
    return { buffered: true, id, salient }
  })
}

function parseFrontmatterAssertions(mdText, fallbackTitle) {
  const out = []
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(mdText)
  if (fmMatch) {
    const fm = fmMatch[1]
    const lines = fm.split(/\r?\n/)
    let inAssertions = false
    for (const line of lines) {
      if (/^(?:断言|assertions?)\s*:\s*(.*)$/i.test(line)) {
        const inline = line.replace(/^(?:断言|assertions?)\s*:\s*/i, '').trim()
        if (inline && !inline.startsWith('[')) {
          out.push(inline.replace(/^["']|["']$/g, ''))
          inAssertions = false
        } else {
          inAssertions = true
        }
        continue
      }
      if (inAssertions) {
        const item = /^\s*-\s+(.+)$/.exec(line)
        if (item) {
          out.push(item[1].trim().replace(/^["']|["']$/g, ''))
        } else if (/^\S/.test(line)) {
          inAssertions = false
        }
      }
    }
  }
  if (!out.length && fallbackTitle) {
    out.push(fallbackTitle)
  }
  return out.filter(Boolean).slice(0, 4)
}

export function collectCrossHostSeeds(paths, nowMs = Date.now()) {
  const seeds = []
  if (!paths?.dataRoot) return seeds

  try {
    const active = resolveActiveWikiLayout(paths)
    const rootDir = active.rootDir
    if (rootDir) {
      const subDirs = active.layout === 'v3' ? ['02-BOND'] : ['02-USER', '03-RELATIONSHIP']
      for (const sub of subDirs) {
        const files = listVaultAssertionFiles(rootDir, sub, [], { maxFiles: 16 })
        for (const f of files) {
          if (seeds.length >= MAX_ASSERTION_SEEDS) break
          const read = readUtf8NoFollowBounded(paths.dataRoot, f.path, MAX_SEED_FILE_BYTES)
          if (!read || read.truncated || !read.text) continue
          const title = f.name.replace(/\.md$/i, '')
          const assertions = parseFrontmatterAssertions(read.text, title)
          for (let i = 0; i < assertions.length; i++) {
            const detail = sanitizeSingleLine(assertions[i], 140)
            if (!detail) continue
            seeds.push({
              id: `bond:${sub}:${title}:${i}`,
              seed: title,
              detail,
              axis: 'preference',
              source: `${sub}/${f.name}`,
              date: new Date(read.mtimeMs || nowMs).toISOString().slice(0, 10),
              saidTimes: 0,
            })
            if (seeds.length >= MAX_ASSERTION_SEEDS) break
          }
        }
      }
    }
  } catch { /* fail-soft */ }

  if (paths.memoryDb) {
    const dbCheck = assertNoSymlinkChain(paths.dataRoot, paths.memoryDb, { allowMissingLeaf: false, expectDir: false })
    if (dbCheck.ok && dbCheck.exists && checkSqliteSidecars(paths.memoryDb)) {
      let store = null
      try {
        store = openMemoryStore(paths.memoryDb, { readonly: true })
        const due = typeof store.listDueCommitments === 'function' ? store.listDueCommitments(nowMs) : []
        for (const item of due.slice(0, 6)) {
          const text = sanitizeSingleLine(item?.gist ?? item?.object ?? '', 120)
          if (!text) continue
          seeds.push({
            id: `commit:${item.id ?? seeds.length}`,
            seed: sanitizeSingleLine(item?.subject ?? '约定', 40),
            detail: text,
            axis: 'relation',
            source: 'memory:commitment',
            date: item?.due_at ? String(item.due_at).slice(0, 10) : null,
            saidTimes: 0,
          })
        }
        const gists = typeof store.listGists === 'function' ? store.listGists() : []
        const relFacts = gists
          .filter((g) => g && g.status !== 'archived' && (g.type === 'relation' || g.type === 'preference'))
          .slice(0, 12)
        for (const f of relFacts) {
          const text = sanitizeSingleLine(f?.gist ?? f?.object ?? '', 120)
          if (!text) continue
          seeds.push({
            id: `fact:${f.id}`,
            seed: sanitizeSingleLine(f?.subject ?? f.type, 40),
            detail: text,
            axis: f.type === 'relation' ? 'relation' : 'preference',
            source: `memory:${f.type}`,
            date: f?.created_at ? String(f.created_at).slice(0, 10) : null,
            saidTimes: 0,
          })
        }
      } catch { /* fail-soft */ } finally {
        try { store?.close?.() } catch { /* ignore */ }
      }
    }
  }
  return seeds
}

function buildEngineForCore(paths, uiCfg = {}) {
  const latentCfg = uiCfg?.latent && typeof uiCfg.latent === 'object' ? uiCfg.latent : {}
  return createLatentEngine({
    paths,
    getMode: () => (typeof latentCfg.mode === 'string' ? latentCfg.mode : 'active'),
    isAssociativePrimingEnabled: () => latentCfg.associativePriming !== false,
    isSelfUtteranceSeedsEnabled: () => latentCfg.selfUtteranceSeeds !== false,
    isSedimentEnabled: () => latentCfg.sedimentEnabled !== false,
    isContextReinstatementEnabled: () => latentCfg.contextReinstatement !== false,
    isSemanticBridgeEnabled: () => latentCfg.semanticBridge !== false,
    isNonlinearDynamicsEnabled: () => latentCfg.nonlinearDynamics !== false,
    isObsessionEnabled: () => latentCfg.obsessionEnabled !== false,
  })
}

function makeTriggerId(nowMs) {
  return `hb-${nowMs}-${randomBytes(4).toString('hex')}`
}

function toCloudEventEnvelope(base) {
  return {
    specversion: '1.0',
    source: 'arupa:heartbeat',
    type: base.triggered ? `arupa.heartbeat.${base.action}` : 'arupa.heartbeat.noop',
    time: new Date(base.nowMs ?? Date.now()).toISOString(),
    ...base,
  }
}

function withCoreStateLock(paths, fn) {
  if (!paths?.dataRoot || !paths?.state) return fn()
  return withArupaWriterLockSync(paths.state, fn)
}

/**
 * 零外部绑定、跨进程 `dt` 守恒的 Heartbeat 确定性前置门控。
 * 优先级：`proactive_speak`（执念爆发 / NHPP 点火）> `silent_prep`（执念筹备）> `silent_consolidate`（休眠整理）。
 */
export function evaluateHeartbeatTick(paths, opts = {}) {
  return withCoreStateLock(paths, () => {
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now()
  const force = opts.force === true
  const forceAction = typeof opts.forceAction === 'string' ? opts.forceAction : ''
  const uiCfg = opts.uiConfig ?? {}
  const latentMode = uiCfg?.latent?.mode ?? 'active'
  const proactiveEnabled = uiCfg?.proactive?.enabled !== false
  const obsessionEnabled = uiCfg?.latent?.obsessionEnabled !== false
  const quietHours = uiCfg?.proactive?.quietHours ?? null
  const maxPerDay = Number.isInteger(uiCfg?.proactive?.maxPerDay) ? uiCfg.proactive.maxPerDay : 2
  const maxUnanswered = Number.isInteger(uiCfg?.proactive?.maxUnanswered) ? uiCfg.proactive.maxUnanswered : 2

  const maintenance = runPeriodicMemoryDecay(paths, { nowMs })
  const state = readProactiveState(paths)
  const effectiveQuiet = quietHours ?? state.quietHours ?? { start: '23:00', end: '08:00' }

  if (latentMode === 'off' || (!proactiveEnabled && !force)) {
    return toCloudEventEnvelope({ triggered: false, action: 'noop', notify: false, noReplyToken: 'NO_REPLY', reason: 'disabled', nowMs, maintenance })
  }

  const lastStart = state.crossHost.lastTurnStartMs || 0
  const lastStop = state.crossHost.lastTurnStopMs || 0
  const lastActivity = Math.max(lastStart, lastStop)
  const isBusyFromHooks = lastStart > lastStop && nowMs - lastStart < BUSY_LEASE_MS
  if (opts.sessionIdle === false || (!force && isBusyFromHooks)) {
    return toCloudEventEnvelope({ triggered: false, action: 'noop', notify: false, noReplyToken: 'NO_REPLY', reason: 'session-busy', nowMs, maintenance })
  }
  if (!force && lastActivity > 0 && nowMs - lastActivity < TURN_GRACE_MS) {
    return toCloudEventEnvelope({ triggered: false, action: 'noop', notify: false, noReplyToken: 'NO_REPLY', reason: 'recent-turn-grace', nowMs, maintenance })
  }
  if (!force && state.crossHost.activeTrigger && Number.isFinite(state.crossHost.activeTrigger.createdAtMs) && nowMs >= state.crossHost.activeTrigger.createdAtMs && nowMs - state.crossHost.activeTrigger.createdAtMs < TRIGGER_LEASE_MS) {
    return toCloudEventEnvelope({ triggered: false, action: 'noop', notify: false, noReplyToken: 'NO_REPLY', reason: 'trigger-in-flight', nowMs, maintenance })
  }
  if (!force && state.paused) {
    return toCloudEventEnvelope({ triggered: false, action: 'noop', notify: false, noReplyToken: 'NO_REPLY', reason: 'paused', nowMs, maintenance })
  }
  if (!force && inQuietHours(new Date(nowMs), effectiveQuiet)) {
    const prevQuietEval = Number(state.crossHost?.nhppClock?.lastEvalMs) || 0
    const prevQuietStreak = Number(state.crossHost?.nhppClock?.rollbackStreak) || 0
    const quietStep = computeElapsedNhppDtHours(state.crossHost.nhppClock, nowMs, DEFAULT_POLL_MS)
    if (quietStep.nextLastEvalMs !== prevQuietEval || quietStep.nextRollbackStreak !== prevQuietStreak) {
      state.crossHost.nhppClock = {
        lastEvalMs: quietStep.nextLastEvalMs,
        rollbackStreak: quietStep.nextRollbackStreak,
      }
      writeProactiveState(paths, state)
    }
    return toCloudEventEnvelope({ triggered: false, action: 'noop', notify: false, noReplyToken: 'NO_REPLY', reason: 'quiet-hours', nowMs, maintenance })
  }

  const engine = buildEngineForCore(paths, uiCfg)
  const prevEvalBeforeStep = Number(state.crossHost?.nhppClock?.lastEvalMs) || 0
  const rawNhppStep = computeElapsedNhppDtHours(state.crossHost.nhppClock, nowMs, DEFAULT_POLL_MS)
  const nhppStep = {
    ...rawNhppStep,
    dtPollHours: prevEvalBeforeStep > 0
      ? subtractQuietHoursFromDtHours(prevEvalBeforeStep, nowMs, rawNhppStep.dtPollHours, effectiveQuiet)
      : rawNhppStep.dtPollHours,
  }
  state.crossHost.nhppClock = {
    lastEvalMs: nhppStep.nextLastEvalMs,
    rollbackStreak: nhppStep.nextRollbackStreak,
  }

  const seeds = collectCrossHostSeeds(paths, nowMs)
  const lastInterMs = state.lastUserMessageAt ? Date.parse(state.lastUserMessageAt) : NaN
  const lastProMs = state.lastProactiveAt ? Date.parse(state.lastProactiveAt) : NaN

  let impulseEval = null
  try {
    impulseEval = engine.evaluateImpulse(seeds, {
      nowMs,
      lastInteractionMs: Number.isFinite(lastInterMs) ? lastInterMs : (Number.isFinite(lastProMs) ? lastProMs : undefined),
      lastProactiveMs: Number.isFinite(lastProMs) ? lastProMs : undefined,
      dtPollHours: nhppStep.dtPollHours,
      quietHours: effectiveQuiet,
      includeNhpp: true,
    })
  } catch {
    impulseEval = null
  }

  const activeObs = obsessionEnabled ? engine.getObsession({ nowMs }) : null
  const hasObsessionBurst = Boolean(
    obsessionEnabled &&
    activeObs?.state === 'burst' &&
    activeObs.anchorCue &&
    (activeObs.expiresAt == null || nowMs < activeObs.expiresAt),
  )

  const pickedSeed = !hasObsessionBurst
    ? (impulseEval?.bestCandidate ?? seeds[0] ?? null)
    : null

  const obsessionBrief = hasObsessionBurst
    ? [
        `线索：${sanitizeSingleLine(activeObs.anchorCue, 100)}`,
        ...(Array.isArray(activeObs.notes)
          ? activeObs.notes.map((n) => `- ${sanitizeSingleLine(typeof n === 'string' ? n : n?.text ?? '', 140)}`).filter((x) => x.length > 2)
          : []),
      ].join('\n')
    : ''
  const themeBrief = hasObsessionBurst
    ? obsessionBrief
    : (pickedSeed ? `${sanitizeSingleLine(pickedSeed.seed, 40)}：${sanitizeSingleLine(pickedSeed.detail, 140)}` : '')

  const decideCfg = {
    pipeline: 'three-layer',
    quietHours: effectiveQuiet,
    maxPerDay,
    maxUnanswered,
    minGapMs: state.minGapMs ?? 90 * 60_000,
  }
  const nhppImpulseView = impulseEval?.nhpp
    ? {
        ...impulseEval,
        ignited: impulseEval.nhpp.ignited,
        cueMode: impulseEval.nhpp.cueMode,
        pFire: impulseEval.nhpp.pFire,
        lambda: impulseEval.nhpp.lambda,
        circDelta: impulseEval.nhpp.circDelta,
        withdrawGated: impulseEval.nhpp.withdrawGated,
      }
    : impulseEval

  const forceSpeak = force && forceAction === 'proactive_speak'
  let verdict = null
  if (!forceAction || forceSpeak) {
    verdict = decide(state, decideCfg, new Date(nowMs), Boolean(themeBrief), {
      pipeline: 'three-layer',
      materialNeed: Math.min(1, seeds.length / 3),
      freshSeedCount: seeds.length,
      impulseEngine: 'active',
      impulse: forceSpeak ? { ignited: true, cueMode: 'spontaneous', bestCandidate: pickedSeed } : nhppImpulseView,
      obsessionBurst: hasObsessionBurst,
    })
    if (forceSpeak) {
      verdict = {
        ...verdict,
        shouldSpeak: true,
        motive: hasObsessionBurst ? 'obsession-burst' : (verdict?.motive ?? 'spontaneous'),
      }
    }
  }

  // Priority 1: proactive_speak
  const underDailyCap = force || readEffectiveTodayCount(state, nowMs) < maxPerDay
  if (verdict?.shouldSpeak && underDailyCap && (!force || !forceAction || forceSpeak)) {
    const triggerId = makeTriggerId(nowMs)
    const motive = hasObsessionBurst ? 'obsession-burst' : (verdict.motive ?? 'spontaneous')
    const topic = hasObsessionBurst
      ? sanitizeSingleLine(activeObs.anchorCue, 80)
      : sanitizeSingleLine(pickedSeed?.seed ?? motive, 80)
    const hasMaterial = Boolean(themeBrief)
    state.crossHost.activeTrigger = {
      id: triggerId,
      action: 'proactive_speak',
      createdAtMs: nowMs,
      hasMaterial,
      isObsessionBurst: hasObsessionBurst,
      motive,
      topic,
    }
    writeProactiveState(paths, state)
    const innerPrompt = buildPrompt(state, { ...verdict, motive }, new Date(nowMs), hasMaterial ? { brief: themeBrief } : null, hasMaterial ? { brief: themeBrief, saidTimes: 0 } : null)
    const prompt = [
      `${HEARTBEAT_TURN_MARKER}:proactive_speak] (triggerId=${triggerId})`,
      '【后台主动开口评估】请先构思 1–2 句自然的开场话术；如果觉得此刻不适合打扰，直接输出 NO_REPLY。',
      '如果可用 MCP 工具 `arupa_heartbeat`，请先调用 `arupa_heartbeat({ action: "commit_speak", triggerId: "' + triggerId + '", draftText: "<你的话术>" })`：',
      '- 若返回 `approved: true`，只原样输出 `finalText`（不要解释、不要引号、不要前缀）；',
      '- 若返回 `approved: false`，只输出 `NO_REPLY`。',
      '',
      innerPrompt,
    ].join('\n')
    return toCloudEventEnvelope({
      triggered: true,
      action: 'proactive_speak',
      notify: true,
      noReplyToken: 'NO_REPLY',
      routing: 'last_active',
      triggerId,
      hasMaterial,
      motive,
      prompt,
      nowMs,
      maintenance,
    })
  }

  const allowSilent = opts.allowSilent !== false
  const hasActiveSilentLease = (act) => {
    const cur = state.crossHost?.activeTrigger
    return Boolean(
      cur
      && cur.action === act
      && Number.isFinite(cur.createdAtMs)
      && nowMs >= cur.createdAtMs
      && (nowMs - cur.createdAtMs) < TRIGGER_LEASE_MS,
    )
  }

  // Priority 2: silent_prep (F-04: transactional lease; prepCount increments upon recordObsessionClue)
  if (allowSilent && obsessionEnabled && (!forceAction || forceAction === 'silent_prep')) {
    const prepLeaseFree = forceAction === 'silent_prep' || !hasActiveSilentLease('silent_prep')
    const prep = !prepLeaseFree
      ? { shouldPrepare: false, anchorCue: '' }
      : (forceAction === 'silent_prep'
          ? { shouldPrepare: true, anchorCue: activeObs?.anchorCue ?? '' }
          : engine.shouldPrepareObsession({ nowMs, unansweredCount: state.unansweredCount ?? 0 }))
    if (prep?.shouldPrepare) {
      const triggerId = makeTriggerId(nowMs)
      state.lastGatherAt = new Date(nowMs).toISOString()
      state.crossHost.activeTrigger = {
        id: triggerId,
        action: 'silent_prep',
        createdAtMs: nowMs,
        hasMaterial: true,
        isObsessionBurst: false,
        motive: 'silent-prep',
        topic: sanitizeSingleLine(prep.anchorCue || '', 100),
      }
      writeProactiveState(paths, state)
      const prepInstr = buildObsessionPrepInstruction({ anchorCue: prep.anchorCue || '' })
        .replace(/`prep_clue`/g, '`arupa_prep_clue`')
      const prompt = [
        `${HEARTBEAT_TURN_MARKER}:silent_prep] (triggerId=${triggerId})`,
        prepInstr,
        '完成后只输出 `NO_REPLY`。',
      ].join('\n')
      return toCloudEventEnvelope({
        triggered: true,
        action: 'silent_prep',
        notify: false,
        noReplyToken: 'NO_REPLY',
        routing: 'silent',
        triggerId,
        prompt,
        nowMs,
        maintenance,
      })
    }
  }

  // Priority 3: silent_consolidate (F-04: transactional lease; 6h lastConsolidateAtMs commits upon ackSleepConsolidation)
  if (allowSilent && opts.allowConsolidate !== false && (!forceAction || forceAction === 'silent_consolidate')) {
    const buffer = readSleepBuffer(paths)
    const idleEnough = forceAction === 'silent_consolidate' || lastActivity === 0 || (nowMs - lastActivity >= CONSOLIDATE_IDLE_MS)
    const cooledDown = forceAction === 'silent_consolidate' || (nowMs - (state.crossHost.lastConsolidateAtMs || 0) >= CONSOLIDATE_COOLDOWN_MS)
    const consolidateLeaseFree = forceAction === 'silent_consolidate' || !hasActiveSilentLease('silent_consolidate')
    const enoughEntries = forceAction === 'silent_consolidate' ? buffer.length >= 1 : buffer.length >= 3
    if (enoughEntries && idleEnough && cooledDown && consolidateLeaseFree) {
      const batch = buffer.slice(0, 16)
      const upToId = batch[batch.length - 1].id
      const triggerId = makeTriggerId(nowMs)
      state.crossHost.activeTrigger = {
        id: triggerId,
        action: 'silent_consolidate',
        createdAtMs: nowMs,
        hasMaterial: true,
        isObsessionBurst: false,
        motive: 'silent-consolidate',
        topic: String(upToId).slice(0, 100),
      }
      writeProactiveState(paths, state)
      const transcript = batch
        .map((item, idx) => `${idx + 1}. [${item.at.slice(0, 10)} conv:${item.convId}] 用户: ${item.userText}${item.assistantText ? `\n   助手: ${item.assistantText}` : ''}`)
        .join('\n')
      let sleepDispLines = []
      try {
        const roEngine = createLatentEngine({
          paths,
          stateDir: paths.state,
          manasDataDir: paths.manasData,
          canWrite: () => false,
          getMode: () => (typeof uiConfig?.latent?.mode === 'string' ? uiConfig.latent.mode : 'active'),
          isSelfUtteranceSeedsEnabled: () => uiConfig?.latent?.selfUtteranceSeeds !== false,
        })
        const packet = roEngine.prepareSleepDispositionPacket?.()
        if (packet?.ready) {
          sleepDispLines = [
            '4. 【V4 性格寄存器与高张力姿态蒸馏】结合下面 Coreset-128 样本归纳：',
            `   - \`voiceRegister\`（≤32字，纯第一人称口语语气与接茬习惯，禁止端架子/辩证总结/客服反问）：参考指令 → ${packet.autoAdjPrompt.replace(/\n+/g, ' ')}`,
            ...(packet.deltaTasks.length > 0
              ? packet.deltaTasks.map((t) => `   - \`postureDeltas\` 项 \`{ clusterId: ${t.clusterId}, text }\`（≤18字单句姿态微调，严禁「当…时，先…，再…」两步公式与具体经历/委屈剧情词）：参考指令 → ${t.prompt.replace(/\n+/g, ' ')}`)
              : ['   - 若无高张力簇，可传 `postureDeltas: []`。']),
          ]
        }
      } catch { /* non-fatal sleep disposition prompt extension */ }
      const ackStepNum = sleepDispLines.length > 0 ? 5 : 4
      const endStepNum = ackStepNum + 1
      const ackArgsHint = sleepDispLines.length > 0
        ? `action: "ack_consolidate", triggerId: "${triggerId}", upToId: "${upToId}", voiceRegister, postureDeltas`
        : `action: "ack_consolidate", triggerId: "${triggerId}", upToId: "${upToId}"`
      const prompt = [
        `${HEARTBEAT_TURN_MARKER}:silent_consolidate] (triggerId=${triggerId}, upToId=${upToId})`,
        '【休眠期静默记忆整理 · Sleep-Time Compute】这是后台任务，不要向用户发消息、不要寒暄。',
        '请通读下面尚未整理的近期对话切片：',
        '1. 先用 `recall_memory` 核查是否已存过相关事实，避免重复；',
        '2. 提炼长期客观事实/偏好/约定（`type: "fact" | "preference" | "commitment"`），以及**高显著共同经历、强烈情感转折、严肃价值观/人生哲学共鸣或关系里程碑**（`type: "episode" | "relation"`，里程碑设 `importance: 0.95` 免衰减）；跳过纯工具/跑单测/代码流水账。调用 `memory_remember`（必须使用原话 `quote` 与 `source_ref: "conv:<convId>"`）；',
        '3. 若跨多轮出现值得沉淀的关系默契、自我边界或深层洞察，可调用 `arupa_wiki_note` 写入 V3 `WIKI/{01-SELF,02-BOND,03-INSIGHTS}`（选用独立新主题 slug，切勿修改 `CORE.md` 或对既有手写/人格文件传 `allowOverwrite`）；',
        ...sleepDispLines,
        `${ackStepNum}. 全部完成后调用 \`arupa_heartbeat({ ${ackArgsHint} })\` 推进游标；`,
        `${endStepNum}. 最终只输出 \`NO_REPLY\`。`,
        '',
        transcript,
      ].join('\n')
      return toCloudEventEnvelope({
        triggered: true,
        action: 'silent_consolidate',
        notify: false,
        noReplyToken: 'NO_REPLY',
        routing: 'silent',
        triggerId,
        upToId,
        entryCount: batch.length,
        prompt,
        nowMs,
        maintenance,
      })
    }
  }

  writeProactiveState(paths, state)
  return toCloudEventEnvelope({
    triggered: false,
    action: 'noop',
    notify: false,
    noReplyToken: 'NO_REPLY',
    reason: verdict?.reason ?? 'idle-no-trigger',
    nowMs,
    maintenance,
  })
  })
}

export function commitProactiveSpeak(paths, { triggerId = '', draftText = '', nowMs = Date.now(), uiConfig = {} } = {}) {
  return withCoreStateLock(paths, () => {
  const ts = Number.isFinite(nowMs) ? nowMs : Date.now()
  const reqId = typeof triggerId === 'string' ? triggerId.trim() : ''
  if (!reqId) {
    return { ok: true, approved: false, reason: 'missing-trigger-id', finalText: 'NO_REPLY' }
  }
  const raw = String(draftText ?? '').replace(CONTROL_CHARS_RE, '').trim()
  const state = readProactiveState(paths)
  const active = state.crossHost.activeTrigger
  if (!active || active.action !== 'proactive_speak') {
    return { ok: true, approved: false, reason: 'no-active-trigger', finalText: 'NO_REPLY' }
  }
  if (active.id !== reqId) {
    return { ok: true, approved: false, reason: 'trigger-mismatch', finalText: 'NO_REPLY' }
  }
  if (!Number.isFinite(active.createdAtMs) || ts < active.createdAtMs || (ts - active.createdAtMs) >= TRIGGER_LEASE_MS) {
    state.crossHost.activeTrigger = null
    writeProactiveState(paths, state)
    return { ok: true, approved: false, reason: 'trigger-expired', finalText: 'NO_REPLY' }
  }

  const clearAndReject = (reason) => {
    state.crossHost.activeTrigger = null
    writeProactiveState(paths, state)
    return { ok: true, approved: false, reason, finalText: 'NO_REPLY' }
  }

  const latentMode = uiConfig?.latent?.mode ?? 'active'
  const proactiveEnabled = uiConfig?.proactive?.enabled !== false
  if (latentMode === 'off' || !proactiveEnabled || state.paused) {
    return clearAndReject('paused')
  }
  const effectiveQuiet = uiConfig?.proactive?.quietHours ?? state.quietHours ?? { start: '23:00', end: '08:00' }
  if (inQuietHours(new Date(ts), effectiveQuiet)) {
    return clearAndReject('quiet-hours')
  }
  const todayKey = localDate(new Date(ts))
  if (state.energyDate && state.energyDate !== todayKey) {
    state.todayCount = 0
    state.energyDate = todayKey
  }
  const maxPerDay = Number.isInteger(uiConfig?.proactive?.maxPerDay) ? uiConfig.proactive.maxPerDay : 2
  if (readEffectiveTodayCount(state, ts) >= maxPerDay) {
    return clearAndReject('daily-cap')
  }
  const maxUnanswered = Number.isInteger(uiConfig?.proactive?.maxUnanswered) ? uiConfig.proactive.maxUnanswered : 2
  if ((Number(state.unansweredCount) || 0) >= maxUnanswered) {
    return clearAndReject('unanswered-cap')
  }

  const matched = active
  if (!raw || raw === 'NO_REPLY' || /^NO_REPLY\b/i.test(raw)) {
    return clearAndReject('no-reply')
  }

  const hasMaterial = Boolean(matched.hasMaterial)
  if (!validate(raw, { hasMaterial })) {
    return clearAndReject('validate-failed')
  }

  const finalText = redactSensitiveIdentifiers(raw)
  const iso = new Date(ts).toISOString()
  state.energyDate = todayKey
  state.todayCount = readEffectiveTodayCount(state, ts) + 1
  state.unansweredCount = (Number(state.unansweredCount) || 0) + 1
  state.lastProactiveAt = iso
  state.nextEligibleAt = null
  const motive = matched?.motive ?? 'spontaneous'
  const topic = matched?.topic ?? sanitizeSingleLine(finalText, 60)
  state.recentProactive = [{ at: iso, motive, topic }, ...(Array.isArray(state.recentProactive) ? state.recentProactive : [])].slice(0, 10)
  state.crossHost.activeTrigger = null
  writeProactiveState(paths, state)

  if (matched?.isObsessionBurst) {
    try {
      const engine = buildEngineForCore(paths, uiConfig)
      engine.consumeObsessionBurst({ nowMs: ts })
    } catch { /* ignore */ }
  }
  return { ok: true, approved: true, reason: 'committed', finalText }
  })
}

export function ackSleepConsolidation(paths, {
  upToId = '',
  triggerId = '',
  voiceRegister = '',
  postureDeltas = [],
  nowMs = Date.now(),
} = {}) {
  return withCoreStateLock(paths, () => {
  const ts = Number.isFinite(nowMs) ? nowMs : Date.now()
  const reqTriggerId = typeof triggerId === 'string' ? triggerId.trim() : ''
  const entries = readSleepBuffer(paths)
  const commitV4Disposition = () => {
    const hasVoice = typeof voiceRegister === 'string' && voiceRegister.trim().length > 0
    const hasDeltas = Array.isArray(postureDeltas) && postureDeltas.length > 0
    if (!hasVoice && !hasDeltas) return null
    if (!paths?.state || !paths?.dataRoot) return null
    try {
      const wEngine = createLatentEngine({
        paths,
        stateDir: paths.state,
        manasDataDir: paths.manasData,
        canWrite: () => true,
        getMode: () => 'active',
        isSelfUtteranceSeedsEnabled: () => true,
      })
      const pkt = wEngine.prepareSleepDispositionPacket?.()
      return wEngine.commitSleepDisposition({
        voiceRegister,
        postureDeltas,
        allCentroids32: pkt?.ready ? pkt.allCentroids32 : null,
        retainedClusters: pkt?.ready ? pkt.retainedClusters : null,
        nowMs: ts,
      })
    } catch {
      return null
    }
  }
  if (!upToId) {
    const disp = commitV4Disposition()
    return { ok: true, cleared: 0, remaining: entries.length, ...(disp ? { dispositionCommitted: disp } : {}) }
  }
  const finalizeConsolidateCommit = (clearedCount) => {
    try {
      const state = readProactiveState(paths)
      const cur = state.crossHost?.activeTrigger
      const matchingLease = Boolean(
        cur
        && cur.action === 'silent_consolidate'
        && (!reqTriggerId || cur.id === reqTriggerId),
      )
      let touched = false
      if (clearedCount > 0 || matchingLease) {
        state.crossHost.lastConsolidateAtMs = ts
        touched = true
      }
      if (matchingLease) {
        state.crossHost.activeTrigger = null
        touched = true
      }
      if (touched) writeProactiveState(paths, state)
    } catch { /* best-effort */ }
  }
  if (upToId === '*') {
    writeSleepBuffer(paths, [])
    finalizeConsolidateCommit(entries.length)
    const disp = commitV4Disposition()
    return { ok: true, cleared: entries.length, remaining: 0, ...(disp ? { dispositionCommitted: disp } : {}) }
  }
  const idx = entries.findIndex((e) => e.id === upToId)
  if (idx < 0) {
    finalizeConsolidateCommit(0)
    const disp = commitV4Disposition()
    return { ok: true, cleared: 0, remaining: entries.length, ...(disp ? { dispositionCommitted: disp } : {}) }
  }
  const remaining = entries.slice(idx + 1)
  writeSleepBuffer(paths, remaining)
  finalizeConsolidateCommit(idx + 1)
  const disp = commitV4Disposition()
  return { ok: true, cleared: idx + 1, remaining: remaining.length, ...(disp ? { dispositionCommitted: disp } : {}) }
  })
}

export function rollbackHeartbeatTrigger(paths, { triggerId = '' } = {}) {
  return withCoreStateLock(paths, () => {
  const reqId = typeof triggerId === 'string' ? triggerId.trim() : ''
  if (!reqId) return { ok: false, rolledBack: false, reason: 'missing-trigger-id' }
  const state = readProactiveState(paths)
  const active = state.crossHost?.activeTrigger
  if (!active) return { ok: true, rolledBack: false, reason: 'no-active-trigger' }
  if (active.id !== reqId) return { ok: false, rolledBack: false, reason: 'trigger-mismatch' }
  const prevAction = active.action
  state.crossHost.activeTrigger = null
  writeProactiveState(paths, state)
  return { ok: true, rolledBack: true, reason: 'rolled-back', action: prevAction }
  })
}

export function getProactiveStatusView(paths, { nowMs = Date.now(), uiConfig = {} } = {}) {
  const state = readProactiveState(paths)
  const sleepEntries = readSleepBuffer(paths)
  const engine = buildEngineForCore(paths, uiConfig)
  const obsView = engine.getObsessionView({ nowMs, readOnly: true })
  const lastDecayMs = Math.max(state.crossHost.lastDecayAtMs || 0, readExternalLintLastRunMs(paths), readDbLastDecayMs(paths))
  return {
    enabled: uiConfig?.proactive?.enabled !== false,
    obsessionEnabled: uiConfig?.latent?.obsessionEnabled !== false,
    paused: Boolean(state.paused),
    todayCount: readEffectiveTodayCount(state, nowMs),
    maxPerDay: Number.isInteger(uiConfig?.proactive?.maxPerDay) ? uiConfig.proactive.maxPerDay : 2,
    unansweredCount: Number(state.unansweredCount) || 0,
    maxUnanswered: Number.isInteger(uiConfig?.proactive?.maxUnanswered) ? uiConfig.proactive.maxUnanswered : 2,
    lastDecayDate: lastDecayMs > 0 ? new Date(lastDecayMs).toISOString().slice(0, 10) : null,
    sleepBufferCount: sleepEntries.length,
    obsession: obsView,
  }
}

export function sanitizeWikiSlug(raw) {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..') || trimmed.includes(':') || trimmed.includes('\0')) {
    return ''
  }
  const s = trimmed
    .replace(/\.md$/i, '')
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, '-')
    .replace(/^[-.\s_]+|[-.\s]+$/g, '')
    .slice(0, 64)
  if (!s || s === '.' || s === '..' || WIN_RESERVED_RE.test(s)) return ''
  return s
}

export function recordObsessionClue(paths, { clue, source = 'prep:clue', triggerId = '', nowMs = Date.now(), uiConfig = {} } = {}) {
  return withCoreStateLock(paths, () => {
  const safeClue = sanitizeObsessionClue(clue)
  if (!safeClue) return { ok: false, recorded: false, reason: 'empty-clue' }
  const reqTriggerId = typeof triggerId === 'string' ? triggerId.trim() : ''
  const ts = Number.isFinite(nowMs) ? nowMs : Date.now()
  const engine = buildEngineForCore(paths, uiConfig)
  const res = engine.recordObsessionNote({
    text: redactSensitiveIdentifiers(safeClue),
    source: source === 'prep:clue' ? 'prep:clue' : 'prep:clue',
    countAttempt: true,
    nowMs: ts,
  })
  const ok = !(res && typeof res === 'object' && (res.appended === false || res.recorded === false))
  if (ok) {
    try {
      const state = readProactiveState(paths)
      const cur = state.crossHost?.activeTrigger
      if (cur && cur.action === 'silent_prep' && (!reqTriggerId || cur.id === reqTriggerId)) {
        state.crossHost.activeTrigger = null
        writeProactiveState(paths, state)
      }
    } catch { /* best-effort */ }
  }
  return { ok, recorded: ok, reason: ok ? 'recorded' : String(res?.reason ?? 'rejected') }
  })
}

/**
 * 安全写入 V3 `WIKI/{01-SELF,02-BOND,03-INSIGHTS}` 白盒笔记（拒绝 V2 未迁移库、绝不碰 `CORE.md`）。
 */
export function writeSafeWikiNote(paths, {
  domain,
  slug,
  topic,
  assertions = [],
  provenance = '',
  body = '',
  allowOverwrite = false,
  nowMs = Date.now(),
} = {}) {
  if (!paths?.dataRoot || !paths?.wiki) throw makeCodeError('INVALID_PATHS', 'Missing dataRoot or wiki path')
  if (!ALLOWED_WIKI_DOMAINS.has(domain)) throw makeCodeError('INVALID_DOMAIN', 'domain must be 01-SELF, 02-BOND, or 03-INSIGHTS')
  const safeSlug = sanitizeWikiSlug(slug)
  if (!safeSlug) throw makeCodeError('INVALID_SLUG', 'Invalid wiki note slug')

  const active = resolveActiveWikiLayout(paths)
  if (active.layout === 'v2') {
    throw makeCodeError('V2_VAULT_NEEDS_MIGRATION', 'Active layout is v2 VAULT; migrate to v3 WIKI first')
  }

  const domainDir = join(paths.wiki, domain)
  const dirCheck = assertNoSymlinkChain(paths.dataRoot, domainDir, { allowMissingLeaf: true, expectDir: true })
  if (!dirCheck.ok) throw makeCodeError(dirCheck.reason || 'PATH_ESCAPE', dirCheck.reason || 'Unsafe wiki domain dir')
  mkdirSync(domainDir, { recursive: true })
  const recheck = assertNoSymlinkChain(paths.dataRoot, domainDir, { allowMissingLeaf: false, expectDir: true })
  if (!recheck.ok) throw makeCodeError(recheck.reason || 'PATH_ESCAPE', recheck.reason || 'Unsafe wiki domain dir')

  const relWikiPath = `${domain}/${safeSlug}.md`
  const filePath = join(domainDir, `${safeSlug}.md`)
  const fileCheck = assertNoSymlinkChain(paths.dataRoot, filePath, { allowMissingLeaf: true, expectDir: false })
  if (!fileCheck.ok) throw makeCodeError(fileCheck.reason || 'PATH_ESCAPE', fileCheck.reason || 'Unsafe wiki note path')

  const ts = Number.isFinite(nowMs) ? nowMs : Date.now()
  let backupRelPath = null
  if (fileCheck.exists) {
    const existing = readUtf8NoFollowBounded(paths.dataRoot, filePath, MAX_WIKI_MD_BYTES * 2)
    const isProtectedPersonaDoc = PROTECTED_PERSONA_NOTES.has(relWikiPath)
    const isAutoWikiNote = Boolean(
      !isProtectedPersonaDoc
      && existing
      && !existing.truncated
      && typeof existing.text === 'string'
      && existing.text.includes(WIKI_NOTE_MARK),
    )
    if (!isAutoWikiNote && allowOverwrite !== true) {
      throw makeCodeError(
        'HANDWRITTEN_PROTECTED',
        `Refusing to overwrite handwritten or persona WIKI file (${relWikiPath}); choose a distinct slug or pass allowOverwrite: true to backup first`,
      )
    }
    if (!isAutoWikiNote && allowOverwrite === true) {
      const backupDir = join(paths.dataRoot, 'ARCHIVE', 'wiki-notes')
      const bDirCheck = assertNoSymlinkChain(paths.dataRoot, backupDir, { allowMissingLeaf: true, expectDir: true })
      if (!bDirCheck.ok) throw makeCodeError(bDirCheck.reason || 'PATH_ESCAPE', bDirCheck.reason || 'Unsafe wiki backup dir')
      mkdirSync(backupDir, { recursive: true })
      const bDirRecheck = assertNoSymlinkChain(paths.dataRoot, backupDir, { allowMissingLeaf: false, expectDir: true })
      if (!bDirRecheck.ok) throw makeCodeError(bDirRecheck.reason || 'PATH_ESCAPE', bDirRecheck.reason || 'Unsafe wiki backup dir')
      const stamp = `${new Date(ts).toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${randomBytes(3).toString('hex')}`
      const backupName = `${stamp}-${domain}-${safeSlug}.md`
      const backupAbs = join(backupDir, backupName)
      const bFileCheck = assertNoSymlinkChain(paths.dataRoot, backupAbs, { allowMissingLeaf: true, expectDir: false })
      if (!bFileCheck.ok) throw makeCodeError(bFileCheck.reason || 'PATH_ESCAPE', bFileCheck.reason || 'Unsafe wiki backup file')
      copyFileSync(filePath, backupAbs)
      backupRelPath = `ARCHIVE/wiki-notes/${backupName}`
    }
  }

  const today = new Date(ts).toISOString().slice(0, 10)
  const safeTopic = sanitizeSingleLine(topic || safeSlug, 100)
  const safeProv = sanitizeSingleLine(provenance || 'sleep-consolidate', 160)
  const safeAssertions = (Array.isArray(assertions) ? assertions : [])
    .map((a) => sanitizeSingleLine(a, 160))
    .filter(Boolean)
    .slice(0, 8)
  const safeBody = sanitizeText(body, 12_000)

  const yamlQuote = (s) => '"' + String(s).replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"'
  const fmLines = [
    '---',
    `主题: ${yamlQuote(safeTopic)}`,
    `更新: ${today}`,
    `出处: ${yamlQuote(safeProv)}`,
    ...(safeAssertions.length
      ? ['断言:', ...safeAssertions.map((a) => `  - ${yamlQuote(a)}`)]
      : []),
    '---',
    WIKI_NOTE_MARK,
    '',
    `# ${safeTopic}`,
    '',
    safeBody,
    '',
  ]
  const content = fmLines.join('\n')
  if (Buffer.byteLength(content, 'utf8') > MAX_WIKI_MD_BYTES) {
    throw makeCodeError('NOTE_TOO_LARGE', 'Wiki note exceeds 16 KB limit')
  }
  writeFileAtomicSync(filePath, content)
  return {
    ok: true,
    domain,
    path: relWikiPath,
    bytes: Buffer.byteLength(content, 'utf8'),
    ...(backupRelPath ? { backupPath: backupRelPath } : {}),
  }
}
