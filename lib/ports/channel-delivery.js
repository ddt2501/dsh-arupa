/**
 * Core Port · ChannelDeliveryPort（DSH 适配器）。
 *
 * 抽象主动消息投递（`target.followup`）与小体量持久化 KV 状态（domain / 原子文件 / 内存兜底）。
 * 严格校验 state key，防路径穿越（`..`、`/`、`\`、前导 `.` 一律抛 `INVALID_STATE_KEY`）。
 */

import { lstatSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../statefile.js'

export const SAFE_STATE_KEY_RE = /^[a-zA-Z0-9._-]{1,64}$/
const WIN_RESERVED_KEY_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
export const INVALID_STATE_KEY_CODE = 'INVALID_STATE_KEY'

function assertSafeStateKey(key) {
  if (
    typeof key !== 'string'
    || !SAFE_STATE_KEY_RE.test(key)
    || key.includes('..')
    || key.startsWith('.')
    || key.endsWith('.')
    || WIN_RESERVED_KEY_RE.test(key)
  ) {
    const err = new Error(`Invalid state key: ${String(key)}`)
    err.code = INVALID_STATE_KEY_CODE
    throw err
  }
  return key
}

function cloneJsonValue(val) {
  if (val === undefined) return undefined
  if (val === null || typeof val !== 'object') return val
  return JSON.parse(JSON.stringify(val))
}

function stripBom(s) {
  return s && s.charCodeAt(0) === 0xfeff ? s.slice(1) : s
}

/**
 * 创建 DSH ChannelDeliveryPort 适配器。
 *
 * @param {object} scope
 * @param {object} [opts]
 * @param {(targetScope: unknown) => object|null} [opts.resolveTargetAgent]
 * @param {{get: Function, put: Function}} [opts.domain]
 * @param {string} [opts.stateDir]
 */
export function createDshChannelDeliveryPort(scope, opts = {}) {
  const memoryStore = new Map()

  const resolveTarget = (targetScope) => {
    if (targetScope && typeof targetScope.followup === 'function') return targetScope
    if (typeof opts.resolveTargetAgent === 'function') {
      const resolved = opts.resolveTargetAgent(targetScope)
      if (resolved && typeof resolved.followup === 'function') return resolved
    }
    const roots = scope?.agents?.roots?.()
    if (Array.isArray(roots)) {
      const found = roots.find((a) => a && typeof a.followup === 'function')
      if (found) return found
    }
    return null
  }

  return {
    async deliver({ targetScope, text, meta } = {}) {
      const body = typeof text === 'string' ? text.trim() : ''
      if (!body) return { delivered: false, reason: 'empty-text' }

      let target = null
      try {
        target = resolveTarget(targetScope)
      } catch (err) {
        return { delivered: false, reason: String(err?.message ?? err) }
      }
      if (!target) return { delivered: false, reason: 'no-target' }

      try {
        await target.followup(body, meta)
        return { delivered: true }
      } catch (err) {
        return { delivered: false, reason: String(err?.message ?? err) }
      }
    },

    async readState(key) {
      const safeKey = assertSafeStateKey(key)
      if (opts.domain && typeof opts.domain.get === 'function') {
        const val = await opts.domain.get(safeKey)
        return val === undefined ? null : val
      }
      if (opts.stateDir) {
        const file = join(opts.stateDir, `${safeKey}.json`)
        try {
          const st = lstatSync(file)
          if (st.isSymbolicLink() || !st.isFile()) return null
          return JSON.parse(stripBom(readFileSync(file, 'utf8')))
        } catch {
          return null
        }
      }
      return memoryStore.has(safeKey) ? cloneJsonValue(memoryStore.get(safeKey)) : null
    },

    async writeState(key, val) {
      const safeKey = assertSafeStateKey(key)
      if (val === undefined) {
        const err = new TypeError('State value cannot be undefined')
        err.code = INVALID_STATE_KEY_CODE
        throw err
      }
      if (opts.domain && typeof opts.domain.put === 'function') {
        await opts.domain.put(safeKey, val)
        return
      }
      if (opts.stateDir) {
        mkdirSync(opts.stateDir, { recursive: true })
        const file = join(opts.stateDir, `${safeKey}.json`)
        writeFileAtomicSync(file, JSON.stringify(val, null, 2))
        return
      }
      memoryStore.set(safeKey, cloneJsonValue(val))
    },
  }
}
