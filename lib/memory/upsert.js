/**
 * 记忆入库逻辑（v1.1.0 · P1）—— 结构化记忆经此写库（事件驱动 idle-extract、
 * 每日 RAW 安全网 safety-net 与手工脚本共用）。
 *
 * 纯函数（store + items → 结果），便于离线自测；CLI 包装见
 * `RUNTIME/scripts/memory-upsert.mjs`。
 *
 * ## 冲突/作废（复用 wiki 的重复/冲突三分类）
 *
 * 对每条候选，按 subject+predicate 找当前有效记忆：
 *   - 无 ⇒ **insert**（新事实）
 *   - 有且 object 相同 ⇒ **skip**（重复，幂等，不重复入库）
 *   - 有但 object 不同 ⇒ **supersede**（冲突，新值作废旧值，保留历史）
 *
 * ## 质量守卫（无人工闸门）
 *
 * 必填字段（subject/predicate/object/type/source_ref/quote）任一缺失 ⇒ **rejected**。
 * 低置信不拒收，由 store 映射成低 importance ⇒ 衰减自清洁。
 * 单条失败不中断整批（逐条 try/catch）。
 */

import { FACT_TYPES, normalizeDueAt } from './dynamics.js'

const REQUIRED = ['subject', 'predicate', 'object', 'type', 'source_ref', 'quote']

/**
 * @param {object} store - openMemoryStore 句柄
 * @param {Array<object>} items - 候选记忆
 * @param {number} [now] - 时间戳（测试可注入）
 * @param {object} [opts]
 * @param {() => Uint8Array|null} [opts.getContextSig] - 可选 128B 情境指纹提供器（每批惰性取一次）
 * @returns {{inserted:number, superseded:number, skipped:number, rejected:Array<{index:number, reason:string}>}}
 */
export function upsertMemories(store, items, now = Date.now(), opts = {}) {
  const result = { inserted: 0, superseded: 0, skipped: 0, rejected: [] }
  const list = Array.isArray(items) ? items : []
  let batchSigLoaded = false
  let batchCtxSig = null
  let backfillAllowedCached
  const allowBackfill = () => {
    if (backfillAllowedCached !== undefined) return backfillAllowedCached
    if (typeof opts?.canBackfillContextSig === 'function') {
      try { backfillAllowedCached = opts.canBackfillContextSig() === true } catch { backfillAllowedCached = false }
    } else if (typeof opts?.canBackfillContextSig === 'boolean') {
      backfillAllowedCached = opts.canBackfillContextSig
    } else {
      backfillAllowedCached = true
    }
    return backfillAllowedCached
  }
  const getBatchCtxSig = () => {
    if (batchSigLoaded) return batchCtxSig
    batchSigLoaded = true
    if (typeof opts?.getContextSig === 'function') {
      try {
        const s = opts.getContextSig()
        if (s instanceof Uint8Array && s.byteLength === 128) {
          batchCtxSig = s
        }
      } catch { batchCtxSig = null }
    }
    return batchCtxSig
  }
  for (let i = 0; i < list.length; i++) {
    const m = list[i] ?? {}
    try {
      for (const k of REQUIRED) {
        if (!String(m[k] ?? '').trim()) throw new Error(`缺少必填字段 ${k}`)
      }
      const type = String(m.type).trim()
      if (!FACT_TYPES.has(type)) throw new Error(`type 非法: ${type}`)
      const dueAt = normalizeDueAt(m.due_at)
      if (dueAt === undefined) {
        throw new Error(`due_at 格式非法（须为 ISO 日期/时间）: ${String(m.due_at)}`)
      }
      if (type === 'commitment' && !dueAt) {
        throw new Error('commitment 缺少必填 ISO due_at')
      }
      const subject = String(m.subject).trim()
      const predicate = String(m.predicate).trim()
      const object = String(m.object).trim()
      const existing = store.findCurrent(subject, predicate)
      if (
        existing &&
        existing.status === 'active' &&
        String(existing.object).trim() === object &&
        (existing.due_at ?? null) === (dueAt ?? null)
      ) {
        // Issue #40: 同值跳过时若旧活跃记忆缺失 128B ctx_sig，惰性补写一次（不改 activeRevision）
        if (allowBackfill() && typeof store.getContextSig === 'function' && typeof store.setContextSig === 'function') {
          try {
            if (!store.getContextSig(existing.id)) {
              const backfillSig = m.ctx_sig == null ? getBatchCtxSig() : m.ctx_sig
              if (backfillSig instanceof Uint8Array && backfillSig.byteLength === 128) {
                store.setContextSig(existing.id, backfillSig)
              }
            }
          } catch { /* best-effort */ }
        }
        result.skipped++
        continue
      }
      const ctxSig = m.ctx_sig == null ? getBatchCtxSig() : m.ctx_sig
      const payload = {
        ...m,
        subject,
        predicate,
        object,
        type,
        ...(m.pinned === undefined && existing ? { pinned: existing.pinned === 1 } : {}),
        ...(dueAt != null ? { due_at: dueAt } : {}),
        ...(ctxSig != null ? { ctx_sig: ctxSig } : {}),
      }
      if (existing) {
        store.supersede(existing.id, payload, now)
        result.superseded++
      } else {
        store.insert(payload, now)
        result.inserted++
      }
    } catch (err) {
      result.rejected.push({ index: i, reason: String(err?.message ?? err) })
    }
  }
  return result
}