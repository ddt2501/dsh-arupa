/**
 * V2.3 M4 · 尖点突变双势阱滞后动力学内核（Cusp Catastrophe Double-Well · 零 GPU / 零 LLM / 零 node:*）。
 *
 * 对照 docs/RESEARCH-V2.3-PULSAR.md §3.4, §3.6(4), §4.4, §4.6(L1)：
 *   V(χ; a, b) = (1/4) χ^4 + (1/2) a χ^2 - b χ
 *   τ_χ dχ/dt = -χ^3 - a χ + b
 *
 * 关键不变量：
 *   1. 反刷屏跨日时空供能：分岔参量 a 仅在非事务深聊（codeDensity <= 0.25, epDepth >= 3, 非退缩）
 *      且跨足至少 5 个自然日后才向双稳态（a < 0）推进，彻底阻断同日高频短问伪造相变；
 *   2. 连续墙钟半隐式 Euler 积分（1 + α χ^2 >= 1，无条件不发散），30 天静默保持高滞后记忆；
 *   3. 持续负向退缩冲击（b < -b_c）可触发可控逆向退相变，绝不永久锁定；
 *   4. 序参量 χ 仅做内部有界连续调制（余温阻尼、时间视域），绝不进入自然语言提示词。
 */

import {
  DAY_MS,
  DAY_KEY_RE,
  validTsMs,
  toLocalDayKey,
  stepMonotonicWallClock,
} from './clock.js'

export const DOUBLE_WELL_VERSION = 1
export const DW_CHI_LIMIT = 2.0
export const DW_A_MIN = -1.2
export const DW_A_MAX = 0.8
export const DW_A_INIT = 0.6
export const DW_B_LIMIT = 1.2
export const DW_TAU_CHI_DAYS = 3.0
export const DW_TAU_A_DAYS = 15.0
export const DW_TAU_B_DAYS = 7.0
export const DW_MIN_QUALIFIED_DAYS = 5
export const DW_MIN_EPISODE_DEPTH = 3
export const DW_MAX_CODE_DENSITY = 0.25
export const DW_WITHDRAW_GATE_Z = 1.2
export const DW_MAX_SUBSTEP_DAYS = 0.15

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const strictFinite = (v) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return NaN
  return v
}
const numOr = (v, fb) => {
  const n = strictFinite(v)
  return Number.isFinite(n) ? n : fb
}
const round4 = (x) => {
  if (!Number.isFinite(x)) return 0
  const r = Math.round(x * 10000) / 10000
  return r === 0 ? 0 : r
}
const round6 = (x) => {
  if (!Number.isFinite(x)) return 0
  const r = Math.round(x * 1_000_000) / 1_000_000
  return r === 0 ? 0 : r
}

/** 创建干净的初始双势阱状态（单稳态起步 a = +0.6, chi = 0, b = 0） */
export function createInitialDoubleWellState() {
  return {
    version: DOUBLE_WELL_VERSION,
    chi: 0,
    a: DW_A_INIT,
    b: 0,
    lastUpdateMs: 0,
    lastFuelDayKey: '',
    lastWithdrawDayKey: '',
    qualifiedDays: 0,
    rollbackStreak: 0,
  }
}

/** 安全清洗双势阱状态（兼容 v2.2 / v2.3-beta.7 旧状态无损升级） */
export function sanitizeDoubleWellState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createInitialDoubleWellState()
  }
  const dayKey = typeof raw.lastFuelDayKey === 'string' && DAY_KEY_RE.test(raw.lastFuelDayKey)
    ? raw.lastFuelDayKey
    : ''
  const withdrawDayKey = typeof raw.lastWithdrawDayKey === 'string' && DAY_KEY_RE.test(raw.lastWithdrawDayKey)
    ? raw.lastWithdrawDayKey
    : ''
  const rawQDays = Number.isInteger(raw.qualifiedDays) && raw.qualifiedDays >= 0
    ? Math.min(raw.qualifiedDays, 1_000_000)
    : 0
  const rawStreak = Number.isInteger(raw.rollbackStreak) && raw.rollbackStreak >= 0
    ? Math.min(raw.rollbackStreak, 100)
    : 0
  return {
    version: DOUBLE_WELL_VERSION,
    chi: round4(clamp(numOr(raw.chi, 0), -DW_CHI_LIMIT, DW_CHI_LIMIT)),
    a: round4(clamp(numOr(raw.a, DW_A_INIT), DW_A_MIN, DW_A_MAX)),
    b: round4(clamp(numOr(raw.b, 0), -DW_B_LIMIT, DW_B_LIMIT)),
    lastUpdateMs: validTsMs(raw.lastUpdateMs),
    lastFuelDayKey: dayKey,
    lastWithdrawDayKey: withdrawDayKey,
    qualifiedDays: rawQDays === 0 ? 0 : rawQDays,
    rollbackStreak: rawStreak === 0 ? 0 : rawStreak,
  }
}

/** 尖点突变势函数 V(χ; a, b) = (1/4) χ^4 + (1/2) a χ^2 - b χ */
export function doubleWellPotential(chi, a, b) {
  const x = clamp(numOr(chi, 0), -DW_CHI_LIMIT * 2, DW_CHI_LIMIT * 2)
  const pa = clamp(numOr(a, DW_A_INIT), DW_A_MIN, DW_A_MAX)
  const pb = clamp(numOr(b, 0), -DW_B_LIMIT, DW_B_LIMIT)
  return 0.25 * x * x * x * x + 0.5 * pa * x * x - pb * x
}

/** 双稳态临界跃迁阈值 b_c = (2/3) * sqrt((-a)^3 / 3)（单稳态 a >= 0 时返回 0） */
export function criticalBiasThreshold(a) {
  const pa = strictFinite(a)
  if (!Number.isFinite(pa) || pa >= 0) return 0
  return round6((2 / 3) * Math.sqrt(((-pa) ** 3) / 3))
}

/**
 * 子步半隐式 Euler 积分 τ_χ dχ/dt = -χ^3 - a χ + b。
 * 因分母 1 + α χ^2 >= 1，对任意步长与初值无条件稳定不发散。
 */
export function integrateDoubleWell(chi0, a, b, dtDays, opts = {}) {
  let chi = clamp(numOr(chi0, 0), -DW_CHI_LIMIT, DW_CHI_LIMIT)
  const pa = clamp(numOr(a, DW_A_INIT), DW_A_MIN, DW_A_MAX)
  const pb = clamp(numOr(b, 0), -DW_B_LIMIT, DW_B_LIMIT)
  const dt = clamp(numOr(dtDays, 0), 0, 365)
  if (dt <= 0) return round4(chi)

  const tauChi = clamp(numOr(opts.tauChiDays, DW_TAU_CHI_DAYS), 0.1, 90)
  // 限制子步 α = h / τ_χ <= 0.45，保证在 a = -1.2 双稳态下亦单调收敛无周期 2 振荡（P2-3）
  const maxStepDt = Math.min(DW_MAX_SUBSTEP_DAYS, tauChi * 0.45)
  const steps = Math.min(8200, Math.max(1, Math.ceil(dt / maxStepDt)))
  const h = dt / steps
  const alpha = h / tauChi

  for (let i = 0; i < steps; i++) {
    const next = (chi + alpha * (pb - pa * chi)) / (1 + alpha * chi * chi)
    chi = Number.isFinite(next) ? clamp(next, -DW_CHI_LIMIT, DW_CHI_LIMIT) : 0
  }
  return round4(chi)
}

/**
 * 步进反刷屏时空供能双势阱（不可变、支持连续 3 次回退自愈）。
 *
 * @param {object} prevRaw
 * @param {object} [obs]
 * @returns {object}
 */
export function stepDoubleWell(prevRaw, obs = {}) {
  const prev = sanitizeDoubleWellState(prevRaw)
  const ms = validTsMs(obs?.nowMs)
  if (!ms) return prev

  let base = prev
  const dayKey = toLocalDayKey(ms, obs?.tzOffsetMinutes)
  // 连续 3 次时钟回退自愈被污染的未来锚点，同步重置 lastFuelDayKey 防虚增合格日（P2-2）
  const clk = stepMonotonicWallClock(prev.lastUpdateMs, prev.rollbackStreak, ms)
  if (clk.status === 'rollback-wait') {
    return { ...prev, rollbackStreak: clk.rollbackStreak }
  }
  if (clk.status === 'same-ms') {
    return prev
  }
  if (clk.status === 'rollback-healed') {
    base = { ...prev, lastUpdateMs: ms, lastFuelDayKey: dayKey, lastWithdrawDayKey: dayKey, rollbackStreak: 0 }
  }

  const dtDays = base.lastUpdateMs > 0
    ? clamp((ms - base.lastUpdateMs) / DAY_MS, 0, 365)
    : 0

  const rawCode = obs?.codeDensity
  const codeDensity = rawCode === undefined
    ? 0
    : (typeof rawCode === 'number' && Number.isFinite(rawCode) ? clamp(rawCode, 0, 1) : 1)
  const epDepth = Number.isInteger(obs?.epDepth) && obs.epDepth >= 0 ? obs.epDepth : 0
  const distinctEpDays = Number.isInteger(obs?.distinctEpDays) && obs.distinctEpDays >= 0 ? obs.distinctEpDays : 0
  const initiationEma = clamp(numOr(obs?.initiationEma, 0), -1, 1)
  const zWithdraw = clamp(numOr(obs?.zWithdraw, 0), -8, 8)
  const zOpen = clamp(numOr(obs?.zOpen, 0), -8, 8)
  const welfordReady = obs?.welfordReady === true
  const silenceOnly = obs?.silenceOnly === true

  const nonTransactional = codeDensity <= DW_MAX_CODE_DENSITY
  const withdrawGated = welfordReady && zWithdraw > DW_WITHDRAW_GATE_Z
  const isQualifiedTurn = !silenceOnly && nonTransactional && !withdrawGated && epDepth >= DW_MIN_EPISODE_DEPTH

  let qualifiedDays = base.qualifiedDays
  let lastFuelDayKey = base.lastFuelDayKey
  let lastWithdrawDayKey = base.lastWithdrawDayKey
  const isNewDay = Boolean(dayKey && dayKey !== base.lastFuelDayKey)
  const isNewWithdrawDay = Boolean(dayKey && dayKey !== base.lastWithdrawDayKey)
  if (isQualifiedTurn && isNewDay) {
    qualifiedDays = Math.min(base.qualifiedDays + 1, 1_000_000)
    lastFuelDayKey = dayKey
  }

  // 分岔参量 a（跨日门控未达 5 天严格维持单稳态 +0.6，彻底阻断同日刷屏误分岔）
  const explicitA = strictFinite(obs?.explicitA)
  let nextA
  if (Number.isFinite(explicitA)) {
    nextA = clamp(explicitA, DW_A_MIN, DW_A_MAX)
  } else {
    const aTarget = qualifiedDays < DW_MIN_QUALIFIED_DAYS
      ? DW_A_INIT
      : clamp(DW_A_INIT - 1.8 * ((qualifiedDays - (DW_MIN_QUALIFIED_DAYS - 1)) / 40), DW_A_MIN, DW_A_INIT)
    const decayA = dtDays > 0 ? Math.exp(-dtDays / DW_TAU_A_DAYS) : 1
    nextA = clamp(aTarget + (base.a - aTarget) * decayA, DW_A_MIN, DW_A_MAX)
  }

  // 偏置参量 b（静默期按 τ_b = 7d 弛豫至 0；正负均按自然日对称节流 + 语义重标定）
  const explicitB = strictFinite(obs?.explicitB)
  const bRelaxed = base.b * Math.exp(-dtDays / DW_TAU_B_DAYS)
  let nextB = bRelaxed
  if (Number.isFinite(explicitB)) {
    nextB = clamp(explicitB, -DW_B_LIMIT, DW_B_LIMIT)
  } else if (!silenceOnly) {
    if (withdrawGated && isNewWithdrawDay) {
      // 深聊轮次内的温和短句仅施半倍冲击，防止把简短附和误判成持续冷淡
      const shockScale = (epDepth >= DW_MIN_EPISODE_DEPTH && zWithdraw < 2.0) ? 0.5 : 1.0
      const negShock = clamp((zWithdraw - 1.0) * 0.65 * shockScale, 0, DW_B_LIMIT)
      nextB = clamp(bRelaxed + 0.25 * (-negShock - bRelaxed), -DW_B_LIMIT, DW_B_LIMIT)
      lastWithdrawDayKey = dayKey
    } else if (isQualifiedTurn && isNewDay && (qualifiedDays >= 2 || distinctEpDays >= 2)) {
      const posDrive = clamp(
        0.35 + 0.35 * clamp(zOpen / 2, 0, 1) + 0.30 * clamp((initiationEma + 1) / 2, 0, 1),
        0,
        1.0,
      )
      // 仅在跨新合格自然日推进正向偏置 b，防止同日刷屏推过双稳态势垒（P2-2）
      nextB = clamp(bRelaxed + 0.22 * (posDrive - bRelaxed), -DW_B_LIMIT, DW_B_LIMIT)
    }
  }

  const effDtDays = dtDays > 0 ? dtDays : (base.lastUpdateMs === 0 ? 0.05 : 0)
  const nextChi = integrateDoubleWell(base.chi, nextA, nextB, effDtDays, obs)

  return {
    version: DOUBLE_WELL_VERSION,
    chi: round4(nextChi),
    a: round4(nextA),
    b: round4(nextB),
    lastUpdateMs: ms,
    lastFuelDayKey,
    lastWithdrawDayKey,
    qualifiedDays,
    rollbackStreak: 0,
  }
}

/**
 * 将双势阱序参量 χ 映射为有界连续内部调制系数（绝不进入自然语言提示词）。
 */
export function computeDoubleWellModulation(rawState) {
  const st = sanitizeDoubleWellState(rawState)
  const chiEff = clamp(st.chi, -1.5, 1.5)
  return {
    chi: st.chi,
    afterglowDampingScale: round4(clamp(1 - 0.22 * chiEff, 0.65, 1.35)),
    temporalHorizonBias: round4(clamp(0.10 * chiEff, -0.15, 0.15)),
  }
}

/** 严格脱敏的纯数值/布尔双势阱遥测摘要（零原文、零评分、零 -0） */
export function getDoubleWellTelemetry(rawState, flags = {}) {
  const st = sanitizeDoubleWellState(rawState)
  const critB = criticalBiasThreshold(st.a)
  return {
    enabled: Boolean(flags?.enabled),
    active: Boolean(flags?.active),
    chi: st.chi === 0 ? 0 : st.chi,
    a: st.a === 0 ? 0 : st.a,
    b: st.b === 0 ? 0 : st.b,
    criticalB: critB === 0 ? 0 : critB,
    bistable: st.a < 0,
    qualifiedDays: st.qualifiedDays === 0 ? 0 : st.qualifiedDays,
    lastUpdateAt: st.lastUpdateMs > 0 ? new Date(st.lastUpdateMs).toISOString() : null,
  }
}
