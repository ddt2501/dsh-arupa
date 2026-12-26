/**
 * V2.1 四维正交对角卡尔曼滤波器（严格定位：外置只读观测遥测仪器）。
 *
 * 哲学与安全红线：
 *   - 绝不向 LLM 系统提示词注入任何本模块数值或文字解释；
 *   - 全部 4 轴均为对称双极现象学观测量（无好/坏/优/劣打分语义）；
 *   - 输出真实后验方差 P_t 与标准差 σ_t = sqrt(P_t)，替代旧版启发式 dispersion。
 *   - 零 node:* / 零外部依赖。
 */

export const OBSERVER_LIMIT = 0.95
export const OBSERVER_VAR_MIN = 1e-4
export const OBSERVER_VAR_MAX = 1.0
export const DEFAULT_OBSERVER_VAR = 0.25

/** 4 维正交只读遥测轴（替代高度共线的 6 轴线性组合） */
export const OBSERVER_AXES = Object.freeze([
  { id: 'engagement', label: '在场活跃', negPole: '静默低频', posPole: '高频贴近' },
  { id: 'warmth', label: '对话质地', negPole: '冷峻务实', posPole: '温润共情' },
  { id: 'horizon', label: '时间视域', negPole: '聚焦当下', posPole: '纵深回望' },
  { id: 'verbosity', label: '表达密度', negPole: '短促直达', posPole: '充分展开' },
])

const N = OBSERVER_AXES.length
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const round4 = (x) => {
  const r = Math.round(x * 10000) / 10000
  return r === 0 ? 0 : r
}
const finiteOr = (v, fb) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : fb
}

export function createInitialObserverState() {
  return {
    mean: new Array(N).fill(0),
    variance: new Array(N).fill(DEFAULT_OBSERVER_VAR),
    sigma: new Array(N).fill(round4(Math.sqrt(DEFAULT_OBSERVER_VAR))),
    baseline: new Array(N).fill(0),
  }
}

export function sanitizeObserverState(raw) {
  const mean = new Array(N).fill(0)
  const variance = new Array(N).fill(DEFAULT_OBSERVER_VAR)
  const sigma = new Array(N).fill(round4(Math.sqrt(DEFAULT_OBSERVER_VAR)))
  const baseline = new Array(N).fill(0)
  for (let i = 0; i < N; i++) {
    mean[i] = round4(clamp(finiteOr(raw?.mean?.[i], 0), -OBSERVER_LIMIT, OBSERVER_LIMIT))
    const v = clamp(finiteOr(raw?.variance?.[i], DEFAULT_OBSERVER_VAR), OBSERVER_VAR_MIN, OBSERVER_VAR_MAX)
    variance[i] = round4(v)
    sigma[i] = round4(Math.sqrt(v))
    baseline[i] = round4(clamp(finiteOr(raw?.baseline?.[i], 0), -OBSERVER_LIMIT, OBSERVER_LIMIT))
  }
  return { mean, variance, sigma, baseline }
}

/** 从当轮观测信号构造 4 维正交观测值 y_t ∈ [-1, 1]^4（无文本原话留存） */
export function extractObserverMeasurements(signals = {}) {
  const qDens = clamp(finiteOr(signals.questionDensity, 0), 0, 1)
  const silH = clamp(finiteOr(signals.silenceHours, 0), 0, 720)
  const silenceNorm = clamp(Math.log1p(silH) / Math.log1p(48), 0, 1)
  const rel = clamp(finiteOr(signals.relationalCue, 0), 0, 1)
  const code = clamp(finiteOr(signals.codeDensity, 0), 0, 1)
  const longi = clamp(finiteOr(signals.longitudinalCue, 0), 0, 1)
  const lenRatio = clamp(finiteOr(signals.lengthRatio, 0), 0, 2)

  return [
    round4(clamp(0.75 * qDens - 0.85 * silenceNorm + 0.25 * (lenRatio > 0.2 ? 0.5 : -0.5), -1, 1)),
    round4(clamp(1.2 * rel - 1.1 * code, -1, 1)),
    round4(clamp(1.2 * longi + 0.35 * silenceNorm - 0.55, -1, 1)),
    round4(clamp(lenRatio - 0.85, -1, 1)),
  ]
}

/**
 * 一步连续时间 OU 先验预测 + 对角卡尔曼更新。
 * 沉默时长 Δh 越大，先验方差 P_{t|t-1} 按过程噪声自然张开，均值向慢基线回归。
 */
export function stepKalmanObserver(prevRaw, obs, dtHours = 0, opts = {}) {
  const prev = sanitizeObserverState(prevRaw)
  const dt = clamp(finiteOr(dtHours, 0), 0, 720)
  const kappa = clamp(finiteOr(opts.reversionRate, 0.015), 0, 0.5)
  const qRate = clamp(finiteOr(opts.processNoisePerHour, 0.008), 0.0005, 0.2)
  const baseQ = clamp(finiteOr(opts.baseProcessNoise, 0.015), 0.001, 0.3)
  const rVar = clamp(finiteOr(opts.measurementNoise, 0.18), 0.01, 1.5)
  const baselineAlpha = clamp(finiteOr(opts.baselineAlpha, 0.02), 0, 0.2)

  const decay = Math.exp(-kappa * dt)
  const decaySq = decay * decay
  const Q = baseQ + qRate * Math.min(dt, 72)

  const mean = new Array(N)
  const variance = new Array(N)
  const sigma = new Array(N)
  const baseline = new Array(N)

  for (let i = 0; i < N; i++) {
    const pBase = prev.baseline[i]
    const pPred = pBase + decay * (prev.mean[i] - pBase)
    const vPred = clamp(decaySq * prev.variance[i] + Q, OBSERVER_VAR_MIN, OBSERVER_VAR_MAX)

    const rawObs = obs ? obs[i] : undefined
    const y = (typeof rawObs === 'number' && Number.isFinite(rawObs)) ? clamp(rawObs, -1, 1) : NaN
    if (Number.isFinite(y)) {
      const K = vPred / (vPred + rVar)
      const pPost = clamp(pPred + K * (y - pPred), -OBSERVER_LIMIT, OBSERVER_LIMIT)
      const vPost = clamp((1 - K) * vPred, OBSERVER_VAR_MIN, OBSERVER_VAR_MAX)
      mean[i] = round4(pPost)
      variance[i] = round4(vPost)
      sigma[i] = round4(Math.sqrt(vPost))
      baseline[i] = round4(clamp((1 - baselineAlpha) * pBase + baselineAlpha * pPost, -OBSERVER_LIMIT, OBSERVER_LIMIT))
    } else {
      mean[i] = round4(clamp(pPred, -OBSERVER_LIMIT, OBSERVER_LIMIT))
      variance[i] = round4(vPred)
      sigma[i] = round4(Math.sqrt(vPred))
      baseline[i] = round4(pBase)
    }
  }

  return { mean, variance, sigma, baseline }
}
