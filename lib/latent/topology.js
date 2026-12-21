/**
 * V2.3 M1 无文本时空交互拓扑内核（Pulsar · 零 GPU / 零 LLM / 零 node:*）。
 *
 * 将跨会话交互流建模为二元标记点过程（仅保留约 16 个标量浮点与有界 64 间隔环形窗，
 * 绝不保存原始对话文本，绝不向 LLM 系统提示词输出任何打分或情绪标签）：
 *   1. 二元轮转潜伏期 τ_reply 与破冰对称度 ι ∈ [-1, +1]；
 *   2. 自然对话簇切分（τ_ep = 45 min），保持宏观重返间隔 ΔT_return 不被次句洗白；
 *   3. Goh–Barabási 阵发性指数 B = (σ - μ) / (σ + μ) ∈ [-1, +1]；
 *   4. Huber 截断在线 EWMA Welford 个体呼吸突变（z_L, z_τ, z_withdraw, z_open）；
 *   5. 4 浮点本地墙钟二阶圆谐波（连续时间 τ = 30d 衰减，开放窗零均值截断）。
 */

export const EPISODE_GAP_MS = 45 * 60_000
export const BURST_WINDOW_MAX = 64
export const WELFORD_ALPHA = 0.08
export const WELFORD_SIGMA_FLOOR = 0.25
export const WELFORD_HUBER_K = 2.5
export const WELFORD_WARMUP = 8
export const CIRCADIAN_TAU_DAYS = 30
export const CIRCADIAN_MIN_SAMPLES = 20
export const CIRCADIAN_MIN_SPAN_DAYS = 3
export const CIRCADIAN_CLAMP = 0.30
export const PROACTIVE_REPLY_WINDOW_MS = 24 * 3_600_000

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const TWO_PI_OVER_24 = (2 * Math.PI) / 24
const MAX_SAFE_MS = 8.64e15
const MAX_INTERVAL_SEC = 30 * 86_400 // 30 天封顶防异常时钟跳变
const MAX_TEXT_LENGTH = 100_000
const DEFAULT_OPEN_START = 8
const DEFAULT_OPEN_END = 22

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v)
const numOr = (v, fb) => (isFiniteNum(v) ? v : fb)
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

function validTsMs(v) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > MAX_SAFE_MS) return 0
  return Math.floor(v)
}

function sanitizeWelfordSlot(raw) {
  const n = Number.isInteger(raw?.n) && raw.n >= 0 ? Math.min(raw.n, 1_000_000_000) : 0
  const mu = clamp(numOr(raw?.mu, 0), -20, 20)
  const floorVar = WELFORD_SIGMA_FLOOR * WELFORD_SIGMA_FLOOR
  const variance = clamp(numOr(raw?.var, floorVar), floorVar * 0.25, 25)
  return { n, mu: round4(mu), var: round4(variance) }
}

function sanitizeHarmonic(raw) {
  const src = Array.isArray(raw?.coeffs) ? raw.coeffs : []
  const coeffs = [0, 0, 0, 0]
  for (let i = 0; i < 4; i++) {
    coeffs[i] = round6(clamp(numOr(src[i], 0), -1.5, 1.5))
  }
  const n = Number.isInteger(raw?.n) && raw.n >= 0 ? Math.min(raw.n, 1_000_000_000) : 0
  const lastMs = validTsMs(raw?.lastMs)
  const rawFirst = validTsMs(raw?.firstMs)
  const firstMs = rawFirst > 0
    ? (lastMs > 0 ? Math.min(rawFirst, lastMs) : rawFirst)
    : (n > 0 && lastMs > 0 ? lastMs : 0)
  return { coeffs, n, firstMs, lastMs }
}

function sanitizeBurstWindow(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  const start = Math.max(0, raw.length - BURST_WINDOW_MAX)
  for (let i = start; i < raw.length; i++) {
    const v = raw[i]
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      out.push(round4(Math.min(v, MAX_INTERVAL_SEC)))
    }
  }
  return out
}

/** 创建干净的初始时空交互拓扑状态（零文本、零打分） */
export function createInitialTopologyState() {
  const floorVar = round4(WELFORD_SIGMA_FLOOR * WELFORD_SIGMA_FLOOR)
  return {
    lastUserMs: 0,
    lastAssistantMs: 0,
    pendingProactiveMs: 0,
    rollbackStreak: 0,
    epStartMs: 0,
    epCount: 0,
    epDepth: 0,
    epAvgDepth: 0,
    distinctEpDays: 0,
    lastEpDayKey: '',
    macroReturnHours: 0,
    initiationEma: 0,
    burstWindow: [],
    welfordLogL: { n: 0, mu: 0, var: floorVar },
    welfordLogTau: { n: 0, mu: 0, var: floorVar },
    lastWithdrawZ: 0,
    lastOpenZ: 0,
    harmonic: { coeffs: [0, 0, 0, 0], n: 0, firstMs: 0, lastMs: 0 },
  }
}

/** 深拷贝并安全清洗时空拓扑状态（兼容 v2.2.0 缺失 topology 的平滑升级） */
export function sanitizeTopologyState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createInitialTopologyState()
  }
  const dayKey = typeof raw.lastEpDayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.lastEpDayKey)
    ? raw.lastEpDayKey
    : ''
  return {
    lastUserMs: validTsMs(raw.lastUserMs),
    lastAssistantMs: validTsMs(raw.lastAssistantMs),
    pendingProactiveMs: validTsMs(raw.pendingProactiveMs),
    rollbackStreak: Number.isInteger(raw.rollbackStreak) && raw.rollbackStreak >= 0
      ? Math.min(raw.rollbackStreak, 100)
      : 0,
    epStartMs: validTsMs(raw.epStartMs),
    epCount: Number.isInteger(raw.epCount) && raw.epCount >= 0 ? Math.min(raw.epCount, 1_000_000_000) : 0,
    epDepth: Number.isInteger(raw.epDepth) && raw.epDepth >= 0 ? Math.min(raw.epDepth, 1_000_000) : 0,
    epAvgDepth: round4(clamp(numOr(raw.epAvgDepth, 0), 0, 10_000)),
    distinctEpDays: Number.isInteger(raw.distinctEpDays) && raw.distinctEpDays >= 0
      ? Math.min(raw.distinctEpDays, 1_000_000)
      : 0,
    lastEpDayKey: dayKey,
    macroReturnHours: round4(clamp(numOr(raw.macroReturnHours, 0), 0, 8760)),
    initiationEma: round4(clamp(numOr(raw.initiationEma, 0), -1, 1)),
    burstWindow: sanitizeBurstWindow(raw.burstWindow),
    welfordLogL: sanitizeWelfordSlot(raw.welfordLogL),
    welfordLogTau: sanitizeWelfordSlot(raw.welfordLogTau),
    lastWithdrawZ: round4(clamp(numOr(raw.lastWithdrawZ, 0), -8, 8)),
    lastOpenZ: round4(clamp(numOr(raw.lastOpenZ, 0), -8, 8)),
    harmonic: sanitizeHarmonic(raw.harmonic),
  }
}

/**
 * Goh–Barabási 阵发性指数：
 *   B = (σ - μ) / (σ + μ) ∈ [-1, +1]
 *   - 样本少于 2 返回 0（中性）。
 */
export function computeBurstiness(intervalsSec) {
  if (!Array.isArray(intervalsSec) || intervalsSec.length < 2) return 0
  let sum = 0
  let count = 0
  for (let i = 0; i < intervalsSec.length; i++) {
    const v = intervalsSec[i]
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      sum += v
      count++
    }
  }
  if (count < 2) return 0
  const mu = sum / count
  let sq = 0
  for (let i = 0; i < intervalsSec.length; i++) {
    const v = intervalsSec[i]
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      const d = v - mu
      sq += d * d
    }
  }
  const sigma = Math.sqrt(sq / count)
  const denom = sigma + mu
  if (!Number.isFinite(denom) || denom <= 0) return 0
  return round4(clamp((sigma - mu) / denom, -1, 1))
}

/** 计算给定毫秒时间戳的本地墙钟浮点小时 [0, 24)（tzOffsetMinutes 以 UTC+8 = +480 为正） */
export function getLocalHourFloat(ms, tzOffsetMinutes = undefined) {
  const safeMs = validTsMs(ms)
  if (!safeMs) return 12
  if (isFiniteNum(tzOffsetMinutes) && Math.abs(tzOffsetMinutes) <= 14 * 60) {
    const shiftedMs = safeMs + tzOffsetMinutes * 60_000
    if (!Number.isFinite(shiftedMs) || Math.abs(shiftedMs) > MAX_SAFE_MS) return 12
    const shifted = new Date(shiftedMs)
    return shifted.getUTCHours() + shifted.getUTCMinutes() / 60 + shifted.getUTCSeconds() / 3600
  }
  const dt = new Date(safeMs)
  return dt.getHours() + dt.getMinutes() / 60 + dt.getSeconds() / 3600
}

function localDayKey(ms, tzOffsetMinutes = undefined) {
  const safeMs = validTsMs(ms)
  if (!safeMs) return ''
  if (isFiniteNum(tzOffsetMinutes) && Math.abs(tzOffsetMinutes) <= 14 * 60) {
    const shiftedMs = safeMs + tzOffsetMinutes * 60_000
    if (!Number.isFinite(shiftedMs) || Math.abs(shiftedMs) > MAX_SAFE_MS) return ''
    const yr = new Date(shiftedMs).getUTCFullYear()
    if (yr < 1970 || yr > 9999) return ''
    return new Date(shiftedMs).toISOString().slice(0, 10)
  }
  const dt = new Date(safeMs)
  const y = dt.getFullYear()
  if (y < 1970 || y > 9999) return ''
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const d = String(dt.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function stepWelfordHuber(slot, x) {
  const s = sanitizeWelfordSlot(slot)
  const floorVar = WELFORD_SIGMA_FLOOR * WELFORD_SIGMA_FLOOR
  if (s.n === 0) {
    return { slot: { n: 1, mu: round4(x), var: round4(floorVar) }, z: 0 }
  }
  const sig = Math.max(WELFORD_SIGMA_FLOOR, Math.sqrt(Math.max(0, s.var)))
  const z = s.n >= WELFORD_WARMUP ? clamp((x - s.mu) / sig, -8, 8) : 0
  let rawDelta = x - s.mu
  if (s.n >= WELFORD_WARMUP) {
    const cap = WELFORD_HUBER_K * sig
    rawDelta = clamp(rawDelta, -cap, cap)
  }
  const effAlpha = s.n < WELFORD_WARMUP ? Math.max(WELFORD_ALPHA, 1 / (s.n + 1)) : WELFORD_ALPHA
  const nextMu = clamp(s.mu + effAlpha * rawDelta, -20, 20)
  let residual = x - nextMu
  if (s.n >= WELFORD_WARMUP) {
    const cap = WELFORD_HUBER_K * sig
    residual = clamp(residual, -cap, cap)
  }
  const nextVar = clamp((1 - effAlpha) * s.var + effAlpha * residual * residual, floorVar * 0.25, 25)
  return {
    slot: { n: s.n + 1, mu: round4(nextMu), var: round4(nextVar) },
    z: round4(z),
  }
}

function parseClockHour(hhmm, fallback) {
  if (typeof hhmm !== 'string') return fallback
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!m) return fallback
  const h = Number(m[1])
  const min = Number(m[2])
  if (h === 24 && min === 0) return 24
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) return fallback
  return h + min / 60
}

function isInQuietHour(hr, start, end, enabled) {
  if (enabled === false || start === end) return false
  if (start > end) return hr >= start || hr < end
  return hr >= start && hr < end
}

function evalHarmonicRaw(coeffs, hourFloat) {
  const c1 = coeffs[0] ?? 0
  const s1 = coeffs[1] ?? 0
  const c2 = coeffs[2] ?? 0
  const s2 = coeffs[3] ?? 0
  const a1 = TWO_PI_OVER_24 * hourFloat
  const a2 = 2 * a1
  return c1 * Math.cos(a1) + s1 * Math.sin(a1) + c2 * Math.cos(a2) + s2 * Math.sin(a2)
}

function isHarmonicMature(h) {
  return (
    h.n >= CIRCADIAN_MIN_SAMPLES &&
    h.firstMs > 0 &&
    h.lastMs >= h.firstMs &&
    (h.lastMs - h.firstMs) >= CIRCADIAN_MIN_SPAN_DAYS * DAY_MS
  )
}

function updateHarmonic(prevH, nowMs, tzOffsetMinutes = undefined) {
  const h = sanitizeHarmonic(prevH)
  if (!Number.isFinite(nowMs) || Math.abs(nowMs) > MAX_SAFE_MS) {
    return h
  }
  if (isFiniteNum(tzOffsetMinutes) && Math.abs(tzOffsetMinutes) <= 14 * 60) {
    const shiftedMs = nowMs + tzOffsetMinutes * 60_000
    if (!Number.isFinite(shiftedMs) || Math.abs(shiftedMs) > MAX_SAFE_MS) {
      return h
    }
  }
  const hr = getLocalHourFloat(nowMs, tzOffsetMinutes)
  const a1 = TWO_PI_OVER_24 * hr
  const a2 = 2 * a1
  const obs = [Math.cos(a1), Math.sin(a1), Math.cos(a2), Math.sin(a2)]

  if (h.n === 0 || !h.lastMs) {
    return { coeffs: obs.map(round6), n: 1, firstMs: nowMs, lastMs: nowMs }
  }
  const firstMs = h.firstMs > 0 ? Math.min(h.firstMs, nowMs) : h.lastMs
  const dtDays = nowMs >= h.lastMs ? (nowMs - h.lastMs) / DAY_MS : 0
  const spanDays = nowMs >= firstMs ? (nowMs - firstMs) / DAY_MS : 0
  // 无偏有限时域连续时间 EWMA 权重：移除 0.25 封顶以精确保持 τ=30d 衰减，并天然免疫短时突发连发
  const num = 1 - Math.exp(-Math.max(0, dtDays) / CIRCADIAN_TAU_DAYS)
  const den = 1 - Math.exp(-(1 + Math.max(0, spanDays)) / CIRCADIAN_TAU_DAYS)
  const alpha = den > 0 ? clamp(num / den, 0, 1) : 0
  const nextCoeffs = [0, 0, 0, 0]
  for (let i = 0; i < 4; i++) {
    nextCoeffs[i] = round6(clamp(h.coeffs[i] + alpha * (obs[i] - h.coeffs[i]), -1.5, 1.5))
  }
  return {
    coeffs: nextCoeffs,
    n: h.n + 1,
    firstMs,
    lastMs: nowMs >= h.lastMs ? nowMs : h.lastMs,
  }
}

/**
 * 评估本地墙钟二阶圆谐波在给定时刻的零均值对数强度偏置 δ_circ ∈ [-0.30, +0.30]。
 * 样本不足（n < 20 或跨度不足 3 天）时严格退化为 0；通过单调二分保证截断后开放窗均值为 0。
 */
export function evaluateCircadianDelta(harmonicRaw, nowMs, opts = {}) {
  const h = sanitizeHarmonic(harmonicRaw)
  if (!isHarmonicMature(h)) return 0
  const safeMs = validTsMs(nowMs)
  if (!safeMs) return 0

  const quietEnabled = opts.quietHours?.enabled !== false
  const quietStart = parseClockHour(opts.quietHours?.start, 23)
  const quietEnd = parseClockHour(opts.quietHours?.end, 8)

  // 在完整 [0, 24) 周期均匀采样，仅对开放窗口（免打扰时段之外）求零均值，
  // 统一正确处理跨夜 (start > end)、日内 (start < end)、全开放 (start === end 或 disabled)。
  const samples = 96
  const openVals = []
  let minVal = Infinity
  let maxVal = -Infinity
  for (let i = 0; i < samples; i++) {
    const hr = (24 * (i + 0.5)) / samples
    if (isInQuietHour(hr, quietStart, quietEnd, quietEnabled)) continue
    const v = evalHarmonicRaw(h.coeffs, hr)
    openVals.push(v)
    if (v < minVal) minVal = v
    if (v > maxVal) maxVal = v
  }
  if (openVals.length === 0) return 0

  // 24 步单调二分求解 shift，使 sum(clamp(v - shift, -CIRCADIAN_CLAMP, CIRCADIAN_CLAMP)) = 0
  let lo = minVal - CIRCADIAN_CLAMP
  let hi = maxVal + CIRCADIAN_CLAMP
  for (let iter = 0; iter < 24; iter++) {
    const mid = 0.5 * (lo + hi)
    let sum = 0
    for (let i = 0; i < openVals.length; i++) {
      sum += clamp(openVals[i] - mid, -CIRCADIAN_CLAMP, CIRCADIAN_CLAMP)
    }
    if (sum > 0) lo = mid
    else hi = mid
  }
  const shift = 0.5 * (lo + hi)
  const curHr = getLocalHourFloat(safeMs, opts.tzOffsetMinutes)
  return round4(clamp(evalHarmonicRaw(h.coeffs, curHr) - shift, -CIRCADIAN_CLAMP, CIRCADIAN_CLAMP))
}

/**
 * 标记助手回合收尾时刻 t_k^(a)（单调递增，不可变）。
 */
export function markTopologyAssistantIdle(prevRaw, nowMs) {
  const prev = sanitizeTopologyState(prevRaw)
  const ms = validTsMs(nowMs)
  if (!ms) return prev
  // 若旧值被异常未来时间戳污染（领先超过 365 天），允许自愈回落到当前有效时刻
  if (ms < prev.lastAssistantMs && (prev.lastAssistantMs - ms) <= 365 * DAY_MS) return prev
  return { ...prev, lastAssistantMs: ms }
}

/**
 * 标记系统主动发起成功时刻（同步推进 lastAssistantMs 并挂起一次 24h 内的回复归因标记）。
 */
export function markTopologyProactiveSent(prevRaw, nowMs) {
  const prev = sanitizeTopologyState(prevRaw)
  const ms = validTsMs(nowMs)
  if (!ms) return prev
  const poisonedAssistant = prev.lastAssistantMs > ms && (prev.lastAssistantMs - ms) > 365 * DAY_MS
  const poisonedPending = prev.pendingProactiveMs > ms && (prev.pendingProactiveMs - ms) > 365 * DAY_MS
  return {
    ...prev,
    lastAssistantMs: poisonedAssistant ? ms : Math.max(prev.lastAssistantMs, ms),
    pendingProactiveMs: poisonedPending ? ms : Math.max(prev.pendingProactiveMs, ms),
  }
}

/**
 * 在真人回合到达/落盘时步进纯时空交互拓扑（不可变、防时钟回退且支持连续回退自愈、防连续多条用户输入污染 τ_reply）。
 *
 * @param {object} prevRaw
 * @param {object} opts
 * @param {number} opts.nowMs - 真人消息到达时间戳
 * @param {number} [opts.textLength=0] - 清洗后消息字符数（不保留原话）
 * @param {boolean} [opts.isProactiveReply=false] - 本轮是否紧跟系统主动发起
 * @param {number} [opts.tzOffsetMinutes] - 可选显式时区偏移（分钟）
 * @returns {object}
 */
export function stepTopologyOnUserTurn(prevRaw, opts = {}) {
  const prev = sanitizeTopologyState(prevRaw)
  const ms = validTsMs(opts.nowMs)
  if (!ms) return prev

  const len = clamp(Math.floor(numOr(opts.textLength, 0)), 0, MAX_TEXT_LENGTH)
  const tz = opts.tzOffsetMinutes

  let base = prev
  // 防非单调时钟回退：前 2 次忽略防 NTP/乱序抖动；连续 3 次回退自愈被污染的未来锚点
  if (prev.lastUserMs > 0 && ms < prev.lastUserMs) {
    const streak = (prev.rollbackStreak ?? 0) + 1
    if (streak < 3) {
      return { ...prev, rollbackStreak: streak }
    }
    base = {
      ...prev,
      lastUserMs: 0,
      lastAssistantMs: prev.lastAssistantMs > ms ? 0 : prev.lastAssistantMs,
      epStartMs: ms,
      pendingProactiveMs: 0,
      rollbackStreak: 0,
      harmonic: {
        ...prev.harmonic,
        firstMs: prev.harmonic.firstMs > ms ? ms : prev.harmonic.firstMs,
        lastMs: prev.harmonic.lastMs > ms ? ms : prev.harmonic.lastMs,
      },
    }
  }
  // 同一毫秒重放防重复计入
  if (base.lastUserMs > 0 && ms === base.lastUserMs) {
    return prev
  }

  const inferredProactiveReply = (
    base.pendingProactiveMs > 0 &&
    ms >= base.pendingProactiveMs &&
    (ms - base.pendingProactiveMs) <= PROACTIVE_REPLY_WINDOW_MS
  )
  const isProactiveReply = opts.isProactiveReply === true || inferredProactiveReply

  let epStartMs = base.epStartMs || ms
  let epCount = base.epCount
  let epDepth = base.epDepth
  let epAvgDepth = base.epAvgDepth
  let distinctEpDays = base.distinctEpDays
  let lastEpDayKey = base.lastEpDayKey
  let macroReturnHours = base.macroReturnHours
  let initiationEma = base.initiationEma
  const burstWindow = [...base.burstWindow]

  let replyLatencySec = null
  const dayKey = localDayKey(ms, tz)

  if (base.lastAssistantMs > ms && (base.lastAssistantMs - ms) > 365 * DAY_MS) {
    base = { ...base, lastAssistantMs: 0 }
  }

  if (base.lastUserMs === 0) {
    epStartMs = ms
    epCount = base.epCount > 0 ? base.epCount : 1
    epDepth = base.epCount > 0 ? Math.max(1, base.epDepth) : 1
    epAvgDepth = base.epCount > 0 ? base.epAvgDepth : 1
    if (dayKey && !base.lastEpDayKey) {
      distinctEpDays = base.distinctEpDays > 0 ? base.distinctEpDays : 1
      lastEpDayKey = dayKey
    }
    initiationEma = base.epCount > 0
      ? (isProactiveReply ? round4(clamp(0.8 * base.initiationEma + 0.2 * (-0.5), -1, 1)) : base.initiationEma)
      : (isProactiveReply ? -0.35 : 0.35)
  } else {
    const gapMs = Math.max(0, ms - base.lastUserMs)
    const gapSec = Math.min(gapMs / 1000, MAX_INTERVAL_SEC)
    burstWindow.push(round4(gapSec))
    while (burstWindow.length > BURST_WINDOW_MAX) burstWindow.shift()

    if (gapMs >= EPISODE_GAP_MS) {
      // 开启新对话簇：结算上一簇平均深度，锁定本簇宏观重返间隔 ΔT_return
      if (epCount > 0) {
        const closedDepth = Math.max(1, base.epDepth)
        epAvgDepth = epCount === 1
          ? closedDepth
          : round4(0.8 * base.epAvgDepth + 0.2 * closedDepth)
      }
      epStartMs = ms
      epCount = base.epCount + 1
      epDepth = 1
      macroReturnHours = round4(clamp(gapMs / HOUR_MS, 0, 8760))
      if (dayKey && dayKey !== base.lastEpDayKey) {
        distinctEpDays = base.distinctEpDays + 1
        lastEpDayKey = dayKey
      }
      const initObs = isProactiveReply ? -0.5 : 1.0
      initiationEma = round4(clamp(0.8 * base.initiationEma + 0.2 * initObs, -1, 1))
    } else {
      epDepth = base.epDepth + 1
      if (isProactiveReply) {
        initiationEma = round4(clamp(0.8 * base.initiationEma + 0.2 * (-0.5), -1, 1))
      }
      // 仅当助手已在上一轮用户发言后收尾、且不晚于当前用户到达时刻时，才计算真实响应潜伏期
      if (base.lastAssistantMs >= base.lastUserMs && ms >= base.lastAssistantMs) {
        replyLatencySec = Math.min(Math.max(0, (ms - base.lastAssistantMs) / 1000), EPISODE_GAP_MS / 1000)
      }
    }
  }

  const lenStep = stepWelfordHuber(base.welfordLogL, Math.log1p(len))
  // 极短习惯型用户（常态 1–4 字）阻尼负向字数 z，避免正常“嗯/好”波动误触发退缩门
  const baselineChars = base.welfordLogL.n >= WELFORD_WARMUP ? Math.expm1(Math.max(0, base.welfordLogL.mu)) : 12
  const shortLenDamp = lenStep.z < 0 ? clamp((baselineChars - 4) / 8, 0, 1) : 1
  const withdrawLenZ = lenStep.z * shortLenDamp

  let tauSlot = base.welfordLogTau
  let zWithdraw
  let zOpen
  if (replyLatencySec !== null) {
    const tauWasReady = base.welfordLogTau.n >= WELFORD_WARMUP
    const tauStep = stepWelfordHuber(base.welfordLogTau, Math.log1p(replyLatencySec))
    tauSlot = tauStep.slot
    if (tauWasReady) {
      zWithdraw = (-withdrawLenZ + tauStep.z) / Math.SQRT2
      zOpen = (lenStep.z - tauStep.z) / Math.SQRT2
    } else {
      // τ 预热未完成时避免对 z_L 做 0.707× 无谓衰减
      zWithdraw = -withdrawLenZ
      zOpen = lenStep.z
    }
  } else {
    zWithdraw = -withdrawLenZ
    zOpen = lenStep.z
  }

  const harmonic = updateHarmonic(base.harmonic, ms, tz)

  return {
    lastUserMs: ms,
    lastAssistantMs: base.lastAssistantMs,
    pendingProactiveMs: 0,
    rollbackStreak: 0,
    epStartMs,
    epCount,
    epDepth,
    epAvgDepth,
    distinctEpDays,
    lastEpDayKey,
    macroReturnHours,
    initiationEma,
    burstWindow,
    welfordLogL: lenStep.slot,
    welfordLogTau: tauSlot,
    lastWithdrawZ: round4(clamp(zWithdraw, -8, 8)),
    lastOpenZ: round4(clamp(zOpen, -8, 8)),
    harmonic,
  }
}

/** 导出纯数值只读拓扑摘要（绝不含原始文本、绝对路径或提示词文案） */
export function getTopologySignals(raw) {
  const s = sanitizeTopologyState(raw)
  return {
    burstiness: computeBurstiness(s.burstWindow),
    burstSampleCount: s.burstWindow.length,
    epCount: s.epCount,
    epDepth: s.epDepth,
    epAvgDepth: s.epAvgDepth,
    distinctEpDays: s.distinctEpDays,
    macroReturnHours: s.macroReturnHours,
    initiationEma: s.initiationEma,
    zWithdraw: s.lastWithdrawZ,
    zOpen: s.lastOpenZ,
    welfordReady: s.welfordLogL.n >= WELFORD_WARMUP,
    tauWelfordReady: s.welfordLogTau.n >= WELFORD_WARMUP,
    harmonicReady: isHarmonicMature(s.harmonic),
    harmonicSamples: s.harmonic.n,
    lastUserMs: s.lastUserMs,
    lastAssistantMs: s.lastAssistantMs,
  }
}
