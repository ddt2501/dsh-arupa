/**
 * 记忆动力学（遗忘 / 强化 / 老化）—— 纯函数模块，无 IO。
 *
 * 从 store.js 抽离，作为独立的"记忆强度模型"层。与存储解耦后：
 *   - 可单测、可替换（未来换遗忘曲线只动这里）；
 *   - 召回/老化/强化共用同一套强度语义，不散落各处。
 *
 * ## Design A（避免复合衰减）
 *   importance 是基底强度，只由强化改变，不随时间改写；
 *   衰减体现在召回时计算的 R = importance × exp(-Δdays / stability)。
 *   周期老化只推进 forget_stage/status + 折半 recall_count。
 *
 * ## 两条铁律
 *   1. 遗忘 = 召回失败，不是擦除（记录与出处永不物理删除）。
 *   2. pinned=1 或 importance≥0.9 免衰减免归档。
 */

export const FACT_TYPES = new Set([
  'fact', 'preference', 'episode', 'correction', 'relation', 'commitment',
])

export const TYPE_STABILITY = {
  fact: 365,        // ID/配置：身份级，默认 pinned
  preference: 90,   // 对齐 02-USER
  relation: 90,     // 对齐 03-RELATIONSHIP（关系演化稳定度抬升）
  episode: 45,      // 对齐 04/05（重要共同经历保留更久）
  correction: 180,  // 纠正长期有效
  commitment: 45,   // 带时间节点的约定/生活节拍（未到期前另由时间窗口触发）
}
export const DEFAULT_STABILITY = 60
export const STABILITY_CAP = 730      // 强化后半衰期上限（天）
export const IMPORTANCE_FLOOR = 0.05  // 衰减地板（lint 同款）
export const ACTIVE_R_THRESHOLD = 0.3 // R 低于此 → dormant 候选
export const PROTECT_IMPORTANCE = 0.9 // importance≥此 → 免删保护

const DAY_MS = 86_400_000
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const ISO_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/

function isValidCalendarDate(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d
}

/**
 * 校验并归一 commitment 的 `due_at`（支持 `YYYY-MM-DD` 或带时区的 ISO datetime）。
 *
 * 返回语义：
 *   - `null`：未提供（null / undefined / 空字符串）
 *   - `string`：合法 ISO 日期或时间
 *   - `undefined`：格式非法或非字符串（调用方必须拒收）
 *
 * @param {unknown} raw
 * @returns {string|null|undefined}
 */
export function normalizeDueAt(raw) {
  if (raw == null) return null
  if (typeof raw !== 'string') return undefined
  const s = raw.trim()
  if (!s) return null

  const dm = DATE_ONLY_RE.exec(s)
  if (dm) {
    return isValidCalendarDate(Number(dm[1]), Number(dm[2]), Number(dm[3])) ? s : undefined
  }

  const dtm = ISO_DATETIME_RE.exec(s)
  if (dtm) {
    const [, ys, ms, ds, hs, mins, secs] = dtm
    if (!isValidCalendarDate(Number(ys), Number(ms), Number(ds))) return undefined
    const h = Number(hs)
    const min = Number(mins)
    const sec = secs != null ? Number(secs) : 0
    if (h > 23 || min > 59 || sec > 59) return undefined
    return Number.isFinite(Date.parse(s)) ? s : undefined
  }

  return undefined
}

/**
 * 把合法 `due_at` 解析为起止 UTC 毫秒区间。
 * @param {string} normDueAt
 * @param {number} [tzOffsetMinutes=0] - 仅对 YYYY-MM-DD 生效的时区偏移（分钟，如东八区 +480）
 * @returns {{startMs: number, endMs: number}|null}
 */
export function commitmentBoundsMs(normDueAt, tzOffsetMinutes = 0) {
  if (!normDueAt) return null
  if (DATE_ONLY_RE.test(normDueAt)) {
    const shift = Number.isFinite(tzOffsetMinutes) ? tzOffsetMinutes * 60_000 : 0
    const startMs = Date.parse(`${normDueAt}T00:00:00Z`) - shift
    const endMs = Date.parse(`${normDueAt}T23:59:59.999Z`) - shift
    return Number.isFinite(startMs) && Number.isFinite(endMs) ? { startMs, endMs } : null
  }
  const ts = Date.parse(normDueAt)
  return Number.isFinite(ts) ? { startMs: ts, endMs: ts } : null
}

/**
 * 判断一条带 `due_at` 的 commitment 在当前时刻处于哪个回响窗口。
 *
 * 默认窗口：到期前 24h（upcoming）→ 当天/准点（today）→ 到期后 72h（followup）。
 * 超出窗口或参数非法返回 null（不触发）。
 *
 * @param {string|null|undefined} dueAt
 * @param {number|string|Date} [now=Date.now()]
 * @param {object} [opts]
 * @param {number} [opts.windowBeforeMs=86400000]
 * @param {number} [opts.windowAfterMs=259200000]
 * @param {number} [opts.tzOffsetMinutes=0]
 * @returns {'upcoming'|'today'|'followup'|null}
 */
export function commitmentWindowPhase(dueAt, now = Date.now(), {
  windowBeforeMs = DAY_MS,
  windowAfterMs = 72 * 3600_000,
  tzOffsetMinutes = 0,
} = {}) {
  const norm = normalizeDueAt(dueAt)
  if (!norm) return null
  if (!Number.isFinite(windowBeforeMs) || windowBeforeMs < 0) return null
  if (!Number.isFinite(windowAfterMs) || windowAfterMs < 0) return null
  const nowMs = now instanceof Date
    ? now.getTime()
    : typeof now === 'number' ? now : Date.parse(now)
  if (!Number.isFinite(nowMs)) return null

  const bounds = commitmentBoundsMs(norm, tzOffsetMinutes)
  if (!bounds) return null
  const { startMs, endMs } = bounds
  if (nowMs < startMs - windowBeforeMs || nowMs > endMs + windowAfterMs) return null
  if (nowMs < startMs) return 'upcoming'
  if (nowMs <= endMs) return 'today'
  return 'followup'
}

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const round3 = (x) => Math.round(x * 1000) / 1000

/** 置信度 → 初始 importance（低置信 → 低重要度 → 衰减快）。 */
export function initialImportance(confidence = 0.8) {
  return round3(0.2 + 0.6 * clamp(Number(confidence) || 0, 0, 1))
}

/** 自最近命中（缺失则自创建）起的天数 */
export function daysSince(mem, now = Date.now()) {
  const anchor = mem?.last_recalled || mem?.created_at
  const t = anchor ? Date.parse(anchor) : now
  if (!Number.isFinite(t)) return 0
  return Math.max(0, (now - t) / DAY_MS)
}

/** 可召回度 R = importance × exp(-Δdays / stability)。这就是遗忘曲线。 */
export function retrievability(mem, now = Date.now()) {
  const importance = Number(mem?.importance ?? 0.5)
  const stability = Number(mem?.stability || DEFAULT_STABILITY)
  return importance * Math.exp(-daysSince(mem, now) / stability)
}

/** 访问强化：抬 importance/stability，重置衰减时钟。返回需写回的字段。 */
export function reinforce(mem, now = Date.now()) {
  return {
    importance: round3(clamp(Number(mem.importance ?? 0.5) + 0.1, 0, 1)),
    stability: round3(clamp(Number(mem.stability || DEFAULT_STABILITY) * 1.5, 1, STABILITY_CAP)),
    recall_count: (mem.recall_count || 0) + 1,
    last_recalled: new Date(now).toISOString(),
  }
}

/** 周期老化（lint §9-10 同款）：折半 recall_count + 推进 status/forget_stage。importance 基底不动。 */
export function ageMemory(mem, now = Date.now()) {
  const recall_count = Math.floor((mem.recall_count || 0) * 0.5)
  const nowMs = now instanceof Date
    ? now.getTime()
    : typeof now === 'number' ? now : Date.parse(now)
  const bounds = mem?.type === 'commitment' && mem.due_at ? commitmentBoundsMs(normalizeDueAt(mem.due_at)) : null
  const beforeDueWindowClose = bounds != null && Number.isFinite(nowMs) && nowMs <= bounds.endMs + 72 * 3600_000
  const protect = mem.pinned === 1 || Number(mem.importance) >= PROTECT_IMPORTANCE || beforeDueWindowClose
  const R = retrievability(mem, now)
  if (protect || R >= ACTIVE_R_THRESHOLD) {
    return { status: 'active', forget_stage: 0, forget_since: null, recall_count }
  }
  const stage = mem.forget_stage || 0
  const since = mem.forget_since ? Date.parse(mem.forget_since) : null
  const elapsed = Number.isFinite(since) ? (now - since) / DAY_MS : 0
  if (stage === 0) {
    return { status: 'dormant', forget_stage: 1, forget_since: new Date(now).toISOString(), recall_count }
  }
  if (stage === 1 && elapsed >= 7) {
    return { status: 'dormant', forget_stage: 2, forget_since: mem.forget_since, recall_count }
  }
  if (stage === 2 && elapsed >= 14) {
    return { status: 'archived', forget_stage: 3, forget_since: mem.forget_since, recall_count }
  }
  return { status: 'dormant', forget_stage: stage, forget_since: mem.forget_since ?? null, recall_count }
}