/**
 * Core Port · SessionSourcePort（DSH 适配器）。
 *
 * 严格 fail-soft 包装 `sessionQuery` / `sessions` 服务；无服务或异常时返回空数组，
 * 零跨域内部依赖。
 */

function safeGetService(ctx, name) {
  if (!ctx || typeof ctx !== 'object') return null
  try {
    if (typeof ctx.get === 'function') {
      const svc = ctx.get(name, false)
      if (svc) return svc
    }
  } catch { /* Cordis proxy absent service */ }
  try {
    return ctx[name] ?? null
  } catch {
    return null
  }
}

function toMs(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val)
    if (Number.isFinite(parsed)) return parsed
  }
  if (val instanceof Date && Number.isFinite(val.getTime())) return val.getTime()
  return 0
}

function extractText(content) {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .filter((b) => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n')
    .trim()
}

function normalizeSessionMeta(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = typeof raw.id === 'string'
    ? raw.id
    : (typeof raw.sessionId === 'string' ? raw.sessionId : '')
  if (!id) return null
  const title = typeof raw.title === 'string' ? raw.title : ''
  const kind = typeof raw.kind === 'string'
    ? raw.kind
    : (typeof raw.sourceKind === 'string' ? raw.sourceKind : (typeof raw.origin === 'string' ? raw.origin : ''))
  const updatedAtMs = toMs(raw.updatedAtMs ?? raw.updatedAt ?? raw.lastMessageAt ?? raw.createdAtMs ?? raw.createdAt)
  const createdAtMs = toMs(raw.createdAtMs ?? raw.createdAt ?? updatedAtMs)
  return { id, title, kind, updatedAtMs, createdAtMs }
}

function normalizeMessage(raw) {
  if (!raw || typeof raw !== 'object') return null
  const role = typeof raw.role === 'string' ? raw.role : 'unknown'
  const text = extractText(raw.content ?? raw.text)
  const timestampMs = toMs(raw.timestampMs ?? raw.timestamp ?? raw.at ?? raw.createdAt)
  const sourceKind = typeof raw?.source?.kind === 'string'
    ? raw.source.kind
    : (typeof raw.sourceKind === 'string' ? raw.sourceKind : '')
  return { role, text, timestampMs, sourceKind }
}

/**
 * 创建 DSH SessionSourcePort 适配器（fail-soft）。
 *
 * @param {object} ctx
 * @param {object} [opts]
 * @param {number} [opts.defaultLimit=50]
 */
export function createDshSessionSourcePort(ctx, opts = {}) {
  const defaultSessionLimit = Number.isInteger(opts.defaultLimit) && opts.defaultLimit > 0
    ? opts.defaultLimit
    : 50

  return {
    async listSessions({ sinceMs, untilMs, excludeKinds, limit = defaultSessionLimit } = {}) {
      const sq = safeGetService(ctx, 'sessionQuery')
      const ss = safeGetService(ctx, 'sessions')
      const svc = sq ?? ss
      if (!svc) return []

      let rawList = []
      try {
        if (typeof svc.listSessions === 'function') {
          rawList = await svc.listSessions({ sinceMs, untilMs, limit })
        } else if (typeof svc.query === 'function') {
          rawList = await svc.query({ sinceMs, untilMs, limit })
        } else if (typeof svc.list === 'function') {
          rawList = await svc.list({ limit })
        } else if (Array.isArray(svc)) {
          rawList = svc
        }
      } catch {
        return []
      }

      const items = Array.isArray(rawList)
        ? rawList
        : (Array.isArray(rawList?.items) ? rawList.items : [])

      const excluded = excludeKinds instanceof Set
        ? excludeKinds
        : (Array.isArray(excludeKinds) ? new Set(excludeKinds) : null)
      const since = typeof sinceMs === 'number' && Number.isFinite(sinceMs) ? sinceMs : null
      const until = typeof untilMs === 'number' && Number.isFinite(untilMs) ? untilMs : null
      const cap = Number.isInteger(limit) && limit > 0 ? limit : defaultSessionLimit

      const out = []
      for (const item of items) {
        const meta = normalizeSessionMeta(item)
        if (!meta) continue
        if (since !== null && meta.updatedAtMs < since) continue
        if (until !== null && meta.updatedAtMs > until) continue
        if (excluded && meta.kind && excluded.has(meta.kind)) continue
        out.push(meta)
        if (out.length >= cap) break
      }
      return out
    },

    async readMessages(sessionId, { limit = 100 } = {}) {
      if (typeof sessionId !== 'string' || !sessionId.trim()) return []
      const sq = safeGetService(ctx, 'sessionQuery')
      const ss = safeGetService(ctx, 'sessions')

      let rawMsgs = null
      try {
        if (typeof sq?.readMessages === 'function') {
          rawMsgs = await sq.readMessages(sessionId, { limit })
        } else if (typeof sq?.getMessages === 'function') {
          rawMsgs = await sq.getMessages(sessionId, { limit })
        } else if (typeof ss?.readMessages === 'function') {
          rawMsgs = await ss.readMessages(sessionId, { limit })
        } else if (typeof ss?.getMessages === 'function') {
          rawMsgs = await ss.getMessages(sessionId, { limit })
        } else if (typeof ss?.get === 'function') {
          const handle = await ss.get(sessionId)
          if (typeof handle?.deriveMessages === 'function') {
            rawMsgs = handle.deriveMessages()
          } else if (Array.isArray(handle?.messages)) {
            rawMsgs = handle.messages
          }
        }
      } catch {
        return []
      }

      const list = Array.isArray(rawMsgs)
        ? rawMsgs
        : (Array.isArray(rawMsgs?.messages) ? rawMsgs.messages : [])
      const normalized = list.map(normalizeMessage).filter(Boolean)
      const cap = Number.isInteger(limit) && limit > 0 ? limit : 100
      return normalized.length > cap ? normalized.slice(normalized.length - cap) : normalized
    },
  }
}
