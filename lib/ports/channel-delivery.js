/**
 * Core Port · ChannelDeliveryPort（DSH 适配器）。
 *
 * 对齐真实 DSH `agent.followup(messageObject)` 契约：
 *   `{ id, role: 'user', content: [{ type: 'text', text }], source: { kind, form: 'notice', summary } }`
 * 并支持可选 `TurnGatePort` 校验（peer_bot / handoff / 非法 gate 一律拒绝投递）与
 * 小体量持久化 KV 状态（domain / 原子文件 / 内存兜底）。
 */

import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../statefile.js'
import { resolveTurnContext } from './turn-gate.js'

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

function hasTextContent(content) {
  if (typeof content === 'string') return content.trim().length > 0
  if (!Array.isArray(content)) return false
  return content.some((b) => b?.type === 'text' && typeof b.text === 'string' && b.text.trim().length > 0)
}

function buildFollowupMessage(text, meta) {
  const sourceKind = typeof meta?.source?.kind === 'string' && meta.source.kind.trim()
    ? meta.source.kind.trim()
    : (typeof meta?.kind === 'string' && meta.kind.trim() ? meta.kind.trim() : 'arupa-delivery')
  return {
    id: typeof meta?.id === 'string' && meta.id.trim() ? meta.id.trim() : `${sourceKind}-${randomUUID()}`,
    role: 'user',
    content: [{ type: 'text', text }],
    source: {
      kind: sourceKind,
      form: typeof meta?.source?.form === 'string' && meta.source.form.trim()
        ? meta.source.form.trim()
        : (typeof meta?.form === 'string' && meta.form.trim() ? meta.form.trim() : 'notice'),
      summary: typeof meta?.source?.summary === 'string' && meta.source.summary.trim()
        ? meta.source.summary.trim()
        : (typeof meta?.summary === 'string' && meta.summary.trim() ? meta.summary.trim() : '助手通道投递：不是用户消息'),
    },
  }
}

/**
 * 创建 DSH ChannelDeliveryPort 适配器。
 *
 * @param {object} scope
 * @param {object} [opts]
 * @param {(targetScope: unknown) => object|null} [opts.resolveTargetAgent]
 * @param {{get: Function, put: Function}} [opts.domain]
 * @param {string} [opts.stateDir]
 * @param {{getContext: Function}} [opts.turnGate]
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
    async deliver({ targetScope, text, meta, message, turnGate } = {}) {
      // 同时校验端口级 opts.turnGate 与调用级 turnGate：任一拒绝即 fail-closed（防调用方覆写宽松 gate 提权）
      for (const gate of [opts.turnGate, turnGate]) {
        if (gate !== undefined) {
          const ctx = resolveTurnContext(gate)
          if (!ctx.valid || ctx.role === 'peer_bot' || ctx.role === 'handoff') {
            return { delivered: false, reason: 'permission-denied' }
          }
        }
      }

      let msgObj = null
      if (message && typeof message === 'object') {
        const hasValidId = typeof message.id === 'string' && message.id.trim().length > 0
        const hasValidRole = message.role === 'user'
        const hasValidBlocks = Array.isArray(message.content) && hasTextContent(message.content)
        const hasValidSource = typeof message.source?.kind === 'string' && message.source.kind.trim().length > 0
        if (!hasValidBlocks) {
          return { delivered: false, reason: 'empty-text' }
        }
        if (!hasValidId || !hasValidRole || !hasValidSource) {
          return { delivered: false, reason: 'invalid-message' }
        }
        msgObj = message
      } else {
        const body = typeof text === 'string' ? text.trim() : ''
        if (!body) return { delivered: false, reason: 'empty-text' }
        msgObj = buildFollowupMessage(body, meta)
      }

      let target = null
      try {
        target = resolveTarget(targetScope)
      } catch (err) {
        return { delivered: false, reason: String(err?.message ?? err) }
      }
      if (!target) return { delivered: false, reason: 'no-target' }

      try {
        await target.followup(msgObj)
        return { delivered: true, id: msgObj.id ?? null }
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
