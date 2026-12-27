/**
 * Core Port · SessionSourcePort（DSH 适配器）。
 *
 * 同时兼容真实 DSH 宿主服务形状：
 *   - `sessionQuery.listSessions()` → `[{ header: { id, cwd, createdAt, ... }, live }]`
 *   - `sessionQuery.readSession(id)` → `{ events: [{ type: 'user/message' | 'assistant/message', time, data }] }`
 *   - `sessionProjectionCache.cachedSnapshot(header, ['sessionListMetadata', 'title' | 'titleInput'])`
 *   - `sessions.get(id)` + `sessionQuery.getListMetadata(session)`
 * 以及通用扁平测试替身（`readMessages` / `getMessages` / `query` / `list`）。
 *
 * 零跨域内部依赖。
 */

function safeGetService(ctx, name, fallbackKey = null) {
  if (!ctx || typeof ctx !== 'object') return null
  try {
    if (typeof ctx.get === 'function') {
      const svc = ctx.get(name, false)
      if (svc) return svc
    }
  } catch { /* Cordis proxy absent service */ }
  try {
    if (ctx[name] != null) return ctx[name]
  } catch { /* ignore */ }
  if (fallbackKey) {
    try {
      if (ctx[fallbackKey] != null) return ctx[fallbackKey]
    } catch { /* ignore */ }
  }
  return null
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

function toNullableMs(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val)
    if (Number.isFinite(parsed)) return parsed
  }
  if (val instanceof Date && Number.isFinite(val.getTime())) return val.getTime()
  return null
}

function withTimeout(promise, ms, label) {
  const budget = Number(ms)
  if (!Number.isFinite(budget) || budget <= 0) return Promise.resolve(promise)
  let timer = null
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timeout（${budget}ms）`)), budget)
  })
  return Promise.race([Promise.resolve(promise), deadline]).finally(() => {
    if (timer) clearTimeout(timer)
  })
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

function normalizeEventMessage(event) {
  if (!event || typeof event !== 'object') return null
  if (typeof event.time !== 'number' || !Number.isFinite(event.time)) return null
  const timeMs = event.time
  if (event.type === 'user/message') {
    const text = extractText(event.data?.content)
    if (!text) return null
    return {
      role: 'user',
      text,
      timestampMs: timeMs,
      sourceKind: event.data?.source?.kind ?? null,
    }
  }
  if (event.type === 'assistant/message') {
    const text = extractText(event.data?.message?.content)
    if (!text) return null
    return {
      role: 'assistant',
      text,
      timestampMs: timeMs,
      sourceKind: null,
    }
  }
  return null
}

function normalizeFlatMessage(raw) {
  if (!raw || typeof raw !== 'object') return null
  const role = typeof raw.role === 'string' ? raw.role : 'unknown'
  const text = extractText(raw.content ?? raw.text)
  const timestampMs = toMs(raw.timestampMs ?? raw.timestamp ?? raw.at ?? raw.createdAt)
  const sourceKind = typeof raw?.source?.kind === 'string' && raw.source.kind
    ? raw.source.kind
    : (typeof raw.sourceKind === 'string' && raw.sourceKind ? raw.sourceKind : null)
  return { role, text, timestampMs, sourceKind }
}

function normalizeSessionRecord(rec, { sessionQuery, sessions, projectionCache }) {
  if (!rec || typeof rec !== 'object') return null
  const hasHeader = Boolean(rec.header && typeof rec.header === 'object')
  const header = hasHeader ? rec.header : rec
  const id = typeof header.id === 'string'
    ? header.id
    : (typeof header.sessionId === 'string' ? header.sessionId : (typeof rec.id === 'string' ? rec.id : ''))
  if (!id) return null

  const live = Boolean(rec.live)
  const cwd = typeof header.cwd === 'string' ? header.cwd : null
  const createdAtRaw = toNullableMs(header.createdAtMs ?? header.createdAt ?? rec.createdAtMs ?? rec.createdAt)
  let title = typeof header.title === 'string'
    ? header.title
    : (typeof rec.title === 'string' ? rec.title : '')
  let titleInputFirst = null
  let activityMs = null

  // 真实 DSH 投影缓存读取（与 ingest/sessions.js 同构）
  if (hasHeader && projectionCache && typeof projectionCache.cachedSnapshot === 'function') {
    try {
      const snap = projectionCache.cachedSnapshot(header, ['sessionListMetadata', 'title'])
      const meta = snap?.values?.sessionListMetadata
      if (meta && typeof meta.lastPromptAt === 'number' && Number.isFinite(meta.lastPromptAt)) {
        activityMs = meta.lastPromptAt
      }
      if (typeof snap?.values?.title === 'string') title = snap.values.title
    } catch { /* ignore cache miss */ }
    try {
      const ti = projectionCache.cachedSnapshot(header, ['titleInput'])
      const firstInput = ti?.values?.titleInput?.first
      if (firstInput && typeof firstInput.text === 'string') titleInputFirst = firstInput.text
    } catch { /* ignore legacy host without titleInput */ }
  }

  // live 会话优先读取内存元数据
  if (live && sessions && typeof sessions.get === 'function') {
    try {
      const session = sessions.get(id)
      if (session && sessionQuery && typeof sessionQuery.getListMetadata === 'function') {
        const meta = sessionQuery.getListMetadata(session)
        if (meta && typeof meta.lastPromptAt === 'number' && Number.isFinite(meta.lastPromptAt)) {
          activityMs = meta.lastPromptAt
        }
      }
    } catch { /* ignore legacy host */ }
    if (activityMs == null) activityMs = createdAtRaw
    else if (createdAtRaw != null) activityMs = Math.max(activityMs, createdAtRaw)
  }

  const hasActivityMs = activityMs != null
  const explicitUpdated = toNullableMs(header.updatedAtMs ?? header.updatedAt ?? rec.updatedAtMs ?? rec.updatedAt ?? header.lastMessageAt)
  const updatedAtMs = activityMs ?? explicitUpdated ?? createdAtRaw ?? 0
  const createdAtMs = createdAtRaw ?? updatedAtMs
  const kind = typeof header.origin === 'string' && header.origin
    ? header.origin
    : (typeof header.kind === 'string' && header.kind
        ? header.kind
        : (typeof rec.kind === 'string' && rec.kind
            ? rec.kind
            : (typeof rec.sourceKind === 'string' ? rec.sourceKind : '')))

  return {
    id,
    title,
    kind,
    cwd,
    live,
    createdAtMs,
    updatedAtMs,
    hasActivityMs,
    titleInputFirst,
    header: hasHeader ? rec.header : null,
  }
}

/**
 * 创建 DSH SessionSourcePort 适配器（同时支持真实 DSH Cordis `ctx` 或 `{ sessionQuery, sessions, projectionCache }`）。
 *
 * @param {object} ctx
 * @param {object} [opts]
 * @param {number} [opts.defaultLimit=50]
 */
export function createDshSessionSourcePort(ctx, opts = {}) {
  const defaultSessionLimit = Number.isInteger(opts.defaultLimit) && opts.defaultLimit > 0
    ? opts.defaultLimit
    : 50

  const resolveServices = () => ({
    sessionQuery: safeGetService(ctx, 'sessionQuery'),
    sessions: safeGetService(ctx, 'sessions'),
    projectionCache: safeGetService(ctx, 'sessionProjectionCache', 'projectionCache'),
  })

  return {
    async listSessions({ sinceMs, untilMs, excludeKinds, limit = defaultSessionLimit, timeoutMs = 0, throwOnError = false, includeAll = false } = {}) {
      const svcs = resolveServices()
      const svc = svcs.sessionQuery ?? svcs.sessions
      if (!svc) return []

      let rawList = []
      try {
        const invoke = () => {
          if (typeof svc.listSessions === 'function') {
            return svc.listSessions()
          }
          if (typeof svc.query === 'function') {
            return svc.query({ sinceMs, untilMs })
          }
          if (typeof svc.list === 'function') {
            return svc.list()
          }
          if (Array.isArray(svc)) return svc
          return []
        }
        rawList = await withTimeout(Promise.resolve().then(invoke), timeoutMs, 'listSessions')
      } catch (err) {
        if (throwOnError) throw err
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
        const meta = normalizeSessionRecord(item, svcs)
        if (!meta) continue
        if (since !== null && meta.updatedAtMs < since) continue
        if (until !== null && meta.updatedAtMs > until) continue
        if (excluded && meta.kind && excluded.has(meta.kind)) continue
        out.push(meta)
        if (!includeAll && out.length >= cap) break
      }
      return out
    },

    async readMessages(sessionId, { limit = 100, sinceMs, untilMs, timeoutMs = 0, throwOnError = false } = {}) {
      if (typeof sessionId !== 'string' || !sessionId.trim()) return []
      const { sessionQuery: sq, sessions: ss } = resolveServices()

      let normalized = []
      try {
        const invoke = async () => {
          if (typeof sq?.readSession === 'function') {
            const snap = await sq.readSession(sessionId)
            const events = Array.isArray(snap?.events) ? snap.events : []
            return events.map(normalizeEventMessage).filter(Boolean)
          }
          if (typeof sq?.readMessages === 'function') {
            const r = await sq.readMessages(sessionId, limit > 0 ? { limit } : {})
            const list = Array.isArray(r) ? r : (Array.isArray(r?.messages) ? r.messages : [])
            return list.map(normalizeFlatMessage).filter(Boolean)
          }
          if (typeof sq?.getMessages === 'function') {
            const r = await sq.getMessages(sessionId, limit > 0 ? { limit } : {})
            const list = Array.isArray(r) ? r : (Array.isArray(r?.messages) ? r.messages : [])
            return list.map(normalizeFlatMessage).filter(Boolean)
          }
          if (typeof ss?.readMessages === 'function') {
            const r = await ss.readMessages(sessionId, limit > 0 ? { limit } : {})
            const list = Array.isArray(r) ? r : (Array.isArray(r?.messages) ? r.messages : [])
            return list.map(normalizeFlatMessage).filter(Boolean)
          }
          if (typeof ss?.getMessages === 'function') {
            const r = await ss.getMessages(sessionId, limit > 0 ? { limit } : {})
            const list = Array.isArray(r) ? r : (Array.isArray(r?.messages) ? r.messages : [])
            return list.map(normalizeFlatMessage).filter(Boolean)
          }
          if (typeof ss?.get === 'function') {
            const handle = await ss.get(sessionId)
            const list = typeof handle?.deriveMessages === 'function'
              ? handle.deriveMessages()
              : (Array.isArray(handle?.messages) ? handle.messages : [])
            return list.map(normalizeFlatMessage).filter(Boolean)
          }
          return []
        }
        normalized = await withTimeout(invoke(), timeoutMs, 'readSession')
      } catch (err) {
        if (throwOnError) throw err
        return []
      }

      const since = typeof sinceMs === 'number' && Number.isFinite(sinceMs) ? sinceMs : null
      const until = typeof untilMs === 'number' && Number.isFinite(untilMs) ? untilMs : null
      if (since !== null || until !== null) {
        normalized = normalized.filter((m) => {
          if (since !== null && !(m.timestampMs >= since)) return false
          if (until !== null && !(m.timestampMs < until)) return false
          return true
        })
      }

      const cap = Number.isInteger(limit) && limit >= 0 ? limit : 100
      if (cap > 0 && normalized.length > cap) {
        return normalized.slice(normalized.length - cap)
      }
      return normalized
    },
  }
}
