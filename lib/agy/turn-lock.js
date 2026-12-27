/**
 * Arupa 3.0 AGY 跨进程单写者锁（委托根级 `../writer-lock.js`）与幂等 Hook 游标（零外部依赖）。
 */

import { join } from 'node:path'
import { writeFileAtomicSync } from '../statefile.js'
import {
  WRITER_LOCK_FILE,
  ensureSafeDir,
  isHoldingArupaWriterLock,
  isPidAliveStrict,
  lstatOrNull,
  makeLockError,
  readJsonNoFollowBounded,
  withArupaWriterLock,
  withArupaWriterLockSync,
} from '../writer-lock.js'

export {
  WRITER_LOCK_FILE,
  ensureSafeDir,
  isHoldingArupaWriterLock,
  isPidAliveStrict,
  withArupaWriterLock,
  withArupaWriterLockSync,
}

export const HOOK_CURSOR_FILE = 'agy-hook-cursor.json'

const MAX_CURSOR_BYTES = 256 * 1024
const MAX_RECENT_KEYS = 256
const MAX_CONVERSATIONS = 128
const MAX_KEY_LEN = 160
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function clampKey(raw) {
  if (typeof raw !== 'string') return ''
  const s = raw.trim()
  if (!s) return ''
  return s.length > MAX_KEY_LEN ? s.slice(0, MAX_KEY_LEN) : s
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
