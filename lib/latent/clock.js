/**
 * V2.3 · 统一物理墙钟清洗与连续回退仲裁原语（零 GPU / 零 LLM / 零 node:*）。
 *
 * 设计约束：
 *   1. 自然日键（toLocalDayKey）与昼夜浮点小时（toLocalHourFloat）始终严格由
 *      经边界校验的原始物理墙钟时间戳派生，绝不使用逻辑计数器修改日历日期；
 *   2. 连续 3 次回退仲裁（rollback quorum）为受单调时钟守卫（Kulkarni et al.,
 *      OPODIS 2014）启发的工程机制：前 2 次偶发回退视为 NTP/乱序抖动并保留原锚点，
 *      连续第 3 次回退则判定旧锚点被异常未来时间污染并执行自愈复位。
 */

export const DAY_MS = 86_400_000
export const MAX_SAFE_MS = 8.64e15
export const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/
export const DEFAULT_ROLLBACK_QUORUM = 3

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v)

/** 校验并归一毫秒时间戳（合法区间 (0, MAX_SAFE_MS]，否则返回 0） */
export function validTsMs(v) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > MAX_SAFE_MS) return 0
  return Math.floor(v)
}

/**
 * 计算给定原始物理墙钟毫秒时间戳的本地浮点小时 [0, 24)。
 * 若传入 tzOffsetMinutes（|tz| <= 14*60，以 UTC+8 = +480 为正），按固定偏移换算；
 * 异常或越界时间戳安全回退 12。
 */
export function toLocalHourFloat(ms, tzOffsetMinutes = undefined) {
  const safeMs = validTsMs(ms)
  if (!safeMs) return 12
  if (isFiniteNum(tzOffsetMinutes) && Math.abs(tzOffsetMinutes) <= 14 * 60) {
    const shiftedMs = safeMs + tzOffsetMinutes * 60_000
    if (!Number.isFinite(shiftedMs) || Math.abs(shiftedMs) > MAX_SAFE_MS) return 12
    const shifted = new Date(shiftedMs)
    return shifted.getUTCHours() + shifted.getUTCMinutes() / 60 + shifted.getUTCSeconds() / 3600
  }
  const dt = new Date(safeMs)
  const hr = dt.getHours()
  if (!Number.isFinite(hr)) return 12
  return hr + dt.getMinutes() / 60 + dt.getSeconds() / 3600
}

/**
 * 计算给定原始物理墙钟毫秒时间戳的本地自然日键 YYYY-MM-DD（年份限制 1970..9999）。
 * 异常或越界时间戳返回空串。
 */
export function toLocalDayKey(ms, tzOffsetMinutes = undefined) {
  const safeMs = validTsMs(ms)
  if (!safeMs) return ''
  if (isFiniteNum(tzOffsetMinutes) && Math.abs(tzOffsetMinutes) <= 14 * 60) {
    const shiftedMs = safeMs + clamp(tzOffsetMinutes, -14 * 60, 14 * 60) * 60_000
    if (!Number.isFinite(shiftedMs) || shiftedMs < 0 || shiftedMs > MAX_SAFE_MS) return ''
    const shifted = new Date(shiftedMs)
    const yr = shifted.getUTCFullYear()
    if (yr < 1970 || yr > 9999) return ''
    return `${yr}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`
  }
  const dt = new Date(safeMs)
  const y = dt.getFullYear()
  if (y < 1970 || y > 9999) return ''
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const d = String(dt.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * 物理墙钟毫秒级单调守卫与连续回退自愈仲裁。
 *
 * @param {number} prevMs
 * @param {number} prevStreak
 * @param {number} nowMs
 * @param {{quorum?: number}} [opts]
 * @returns {{status: 'ok'|'same-ms'|'rollback-wait'|'rollback-healed', rollbackStreak: number}}
 */
export function stepMonotonicWallClock(prevMs, prevStreak, nowMs, opts = {}) {
  const quorum = Number.isInteger(opts?.quorum) && opts.quorum >= 1 ? opts.quorum : DEFAULT_ROLLBACK_QUORUM
  const pMs = validTsMs(prevMs)
  const curMs = validTsMs(nowMs)
  const pStreak = Number.isInteger(prevStreak) && prevStreak >= 0 ? Math.min(prevStreak, 100) : 0
  if (pMs > 0 && curMs > 0 && curMs < pMs) {
    const streak = Math.min(pStreak + 1, 100)
    if (streak < quorum) return { status: 'rollback-wait', rollbackStreak: streak }
    return { status: 'rollback-healed', rollbackStreak: 0 }
  }
  if (pMs > 0 && curMs === pMs) {
    return { status: 'same-ms', rollbackStreak: pStreak }
  }
  return { status: 'ok', rollbackStreak: 0 }
}

/**
 * 本地自然日键（YYYY-MM-DD）单调守卫与连续回退自愈仲裁。
 *
 * @param {string} prevDay
 * @param {number} prevStreak
 * @param {string} dayKey
 * @param {{quorum?: number}} [opts]
 * @returns {{status: 'ok'|'rollback-wait'|'rollback-healed', rollbackStreak: number}}
 */
export function stepMonotonicDayKey(prevDay, prevStreak, dayKey, opts = {}) {
  const quorum = Number.isInteger(opts?.quorum) && opts.quorum >= 1 ? opts.quorum : DEFAULT_ROLLBACK_QUORUM
  const pDay = typeof prevDay === 'string' && DAY_KEY_RE.test(prevDay) ? prevDay : ''
  const cDay = typeof dayKey === 'string' && DAY_KEY_RE.test(dayKey) ? dayKey : ''
  const pStreak = Number.isInteger(prevStreak) && prevStreak >= 0 ? Math.min(prevStreak, 100) : 0
  if (pDay && cDay && cDay < pDay) {
    const streak = Math.min(pStreak + 1, 100)
    if (streak < quorum) return { status: 'rollback-wait', rollbackStreak: streak }
    return { status: 'rollback-healed', rollbackStreak: 0 }
  }
  return { status: 'ok', rollbackStreak: 0 }
}
