/**
 * V2.2 退相干引力势能 × 随机共振引擎（Arupa-Impulse · 零 GPU / 零 LLM / 零 node:*）。
 *
 * 解决静态潜态向量在静默期的“静止死锁（Stationary Lock-in）”：
 *   1. 静默期连续时间指数退相干：u_t(Δt) = slerp(u_t, m_t, 1 - exp(-gamma0 * Δt / fastTauHours))；
 *   2. 三路纯几何势能合成：记忆峰值共振 × 余温未尽张力 × 临在/共在姿态偏置；
 *   3. 叠加由先天性格热力学常数 T0 缩放的有界高斯热涨落（Stochastic Resonance）；
 *   4. 无高共振线索时自动降级为 quiet-presence（绝不硬编具体话题）。
 */

import {
  LATENT_DIM,
  validDim,
  isVectorLike,
  zeroVector,
  normalizeVector,
  hashTextToUnitVector,
  cosineSimilarity,
  isZeroVector,
} from './vector.js'
import { sanitizeLatentState, parseTsMs } from './manifold.js'
import { resolveTemperament } from './temperament.js'

const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v)
const numOr = (v, fb) => (isFiniteNum(v) ? v : fb)
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const clamp01 = (x) => clamp(x, 0, 1)
const round4 = (x) => {
  const r = Math.round(x * 10000) / 10000
  return r === 0 ? 0 : r
}

export const DEFAULT_IMPULSE_CONFIG = Object.freeze({
  thetaImpulse: 0.50,
  wRes: 0.46,
  wTen: 0.28,
  wPos: 0.26,
  temperamentBiasGain: 0.45,
  minResonanceForClue: 0.08,
  fastTauHours: 6,
  afterglowTauHours: 12,
  maxNoiseSigma: 2.5,
})

/**
 * 球面测地线插值（SLERP），夹角极小或反极点时平滑退化至归一化线性混合。
 */
function slerpUnit(uFrom, uTo, t, dim = LATENT_DIM) {
  const d = validDim(dim)
  const f = isVectorLike(uFrom) && uFrom.length === d && !isZeroVector(uFrom)
    ? normalizeVector(uFrom, d)
    : zeroVector(d)
  const g = isVectorLike(uTo) && uTo.length === d && !isZeroVector(uTo)
    ? normalizeVector(uTo, d)
    : zeroVector(d)
  const w = clamp01(Number.isFinite(Number(t)) ? Number(t) : 0)

  const fZero = isZeroVector(f)
  const gZero = isZeroVector(g)
  if (fZero && gZero) return zeroVector(d)
  if (fZero) return g
  if (gZero) return f
  if (w <= 0) return f
  if (w >= 1) return g

  const cosTheta = clamp(cosineSimilarity(f, g), -1, 1)
  const theta = Math.acos(cosTheta)
  const sinTheta = Math.sin(theta)
  if (!Number.isFinite(theta) || theta < 1e-6 || Math.abs(sinTheta) < 1e-6) {
    const lin = new Float64Array(d)
    for (let i = 0; i < d; i++) lin[i] = (1 - w) * f[i] + w * g[i]
    return normalizeVector(lin, d)
  }

  const wf = Math.sin((1 - w) * theta) / sinTheta
  const wg = Math.sin(w * theta) / sinTheta
  const out = new Float64Array(d)
  for (let i = 0; i < d; i++) out[i] = wf * f[i] + wg * g[i]
  return normalizeVector(out, d)
}

/**
 * 静默期连续时间指数退相干：
 *   u_t(Δt) = slerp(u_t, m_t, 1 - exp(-gamma0 * Δt / fastTauHours))
 *
 * @param {Float64Array|number[]} fastField - 快态向量 u_t
 * @param {Float64Array|number[]} manasField - 中态/末那锚向量 m_t
 * @param {number} elapsedHours - 静默时长（小时，负值夹至 0）
 * @param {number} [gamma0=0.18] - 退相干阻尼
 * @param {number} [dim=LATENT_DIM]
 * @param {number} [fastTauHours=6]
 * @returns {number[]} 归一化退相干向量
 */
export function decohereField(
  fastField,
  manasField,
  elapsedHours,
  gamma0 = 0.18,
  dim = LATENT_DIM,
  fastTauHours = DEFAULT_IMPULSE_CONFIG.fastTauHours,
) {
  const dt = isFiniteNum(elapsedHours) ? Math.max(0, elapsedHours) : 0
  const g = isFiniteNum(gamma0) ? Math.max(0, gamma0) : 0.18
  const tau = isFiniteNum(fastTauHours) && fastTauHours > 0
    ? fastTauHours
    : DEFAULT_IMPULSE_CONFIG.fastTauHours
  const w = 1 - Math.exp(-(g * dt) / tau)
  return slerpUnit(fastField, manasField, w, dim)
}

/** Box-Muller 标准正态采样（避免 log(0)） */
function sampleStandardNormal(rng = Math.random) {
  const r = typeof rng === 'function' ? rng : Math.random
  const u1 = clamp(Number(r()) || 0, 1e-12, 1 - 1e-12)
  const u2 = clamp(Number(r()) || 0, 0, 1)
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

function candidateTextOf(c) {
  if (!c) return ''
  if (typeof c === 'string') return c.trim()
  if (typeof c !== 'object') return ''
  return [c.seed, c.detail, c.text]
    .filter((x) => typeof x === 'string' && x.trim())
    .join(' ')
    .trim()
}

function candidateSaidTimesOf(c) {
  if (!c || typeof c !== 'object') return 0
  const n = Number(c.saidTimes ?? c.state?.saidTimes ?? 0)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

function mergeImpulseConfig(raw) {
  const c = raw && typeof raw === 'object' ? raw : {}
  const num = numOr
  return {
    thetaImpulse: clamp01(num(c.thetaImpulse, DEFAULT_IMPULSE_CONFIG.thetaImpulse)),
    wRes: Math.max(0, num(c.wRes, DEFAULT_IMPULSE_CONFIG.wRes)),
    wTen: Math.max(0, num(c.wTen, DEFAULT_IMPULSE_CONFIG.wTen)),
    wPos: Math.max(0, num(c.wPos, DEFAULT_IMPULSE_CONFIG.wPos)),
    temperamentBiasGain: clamp(num(c.temperamentBiasGain, DEFAULT_IMPULSE_CONFIG.temperamentBiasGain), 0, 1.5),
    minResonanceForClue: clamp01(num(c.minResonanceForClue, DEFAULT_IMPULSE_CONFIG.minResonanceForClue)),
    fastTauHours: Math.max(0.5, num(c.fastTauHours, DEFAULT_IMPULSE_CONFIG.fastTauHours)),
    afterglowTauHours: Math.max(1, num(c.afterglowTauHours, DEFAULT_IMPULSE_CONFIG.afterglowTauHours)),
    maxNoiseSigma: Math.max(0.5, num(c.maxNoiseSigma, DEFAULT_IMPULSE_CONFIG.maxNoiseSigma)),
  }
}

/**
 * 计算确定性潜态引力势能（无随机噪声部分）与峰值共振线索。
 *
 * @param {object} latentState - 潜态 Z_t
 * @param {Array<object|string>} [candidates=[]] - 记忆/种子线索候选池
 * @param {object} [opts]
 * @returns {object}
 */
export function computeImpulsePotential(latentState, candidates = [], opts = {}) {
  const st = sanitizeLatentState(latentState)
  const cfg = mergeImpulseConfig(opts.config)
  const temp = opts.temperament && isFiniteNum(opts.temperament.T0) && isFiniteNum(opts.temperament.gamma0)
    ? {
        mode: typeof opts.temperament.mode === 'string' ? opts.temperament.mode : 'custom',
        T0: clamp(opts.temperament.T0, 0.01, 0.50),
        gamma0: clamp(opts.temperament.gamma0, 0.01, 1.0),
        source: opts.temperament.source ?? 'custom',
      }
    : resolveTemperament(opts.temperamentMode ?? 'auto', opts.persona ?? null)

  const nowMs = parseTsMs(opts.nowMs ?? opts.now)
  const effectiveNowMs = Number.isFinite(nowMs) ? nowMs : Date.now()
  const lastInterMs = parseTsMs(opts.lastInteractionMs ?? st.updatedAt)
  const elapsedHours = Number.isFinite(lastInterMs)
    ? Math.max(0, (effectiveNowMs - lastInterMs) / 3_600_000)
    : 0

  const uDec = decohereField(st.field, st.manasField, elapsedHours, temp.gamma0, st.dim, cfg.fastTauHours)

  // 1) 记忆峰值共振（乘说次数衰减，避免死磕旧梗）
  let peakCos = 0
  let bestCandidate = null
  const uDecActive = !isZeroVector(uDec)
  if (uDecActive && Array.isArray(candidates)) {
    for (const c of candidates) {
      const txt = candidateTextOf(c)
      if (!txt) continue
      const cVec = isVectorLike(c?.vector) && c.vector.length === st.dim
        ? normalizeVector(c.vector, st.dim)
        : hashTextToUnitVector(txt, st.dim)
      if (isZeroVector(cVec)) continue
      const rawCos = cosineSimilarity(uDec, cVec)
      if (!Number.isFinite(rawCos) || rawCos <= 0) continue
      const saidTimes = candidateSaidTimesOf(c)
      const weighted = rawCos / (1 + 0.25 * saidTimes)
      if (weighted > peakCos) {
        peakCos = weighted
        bestCandidate = c
      }
    }
  }
  const resonance = clamp01((peakCos - 0.06) / 0.42)

  // 2) 未尽张力（快态 u_t 与中态 m_t 的球面测地线分离 × 余温指数衰减）
  let rawAngleNorm = 0
  if (!isZeroVector(st.field) && !isZeroVector(st.manasField)) {
    const fmCos = clamp(cosineSimilarity(st.field, st.manasField), -1, 1)
    rawAngleNorm = Math.acos(fmCos) / Math.PI
  }
  const afterglow = Math.exp(-(temp.gamma0 * elapsedHours) / cfg.afterglowTauHours)
  const tension = clamp01(rawAngleNorm * 2.2 * afterglow)

  // 3) 临在/共在姿态偏置（posture[1] = presence, posture[2] = mitsein）
  const pPresence = Number.isFinite(st.posture[1]) ? st.posture[1] : 0
  const pMitsein = Number.isFinite(st.posture[2]) ? st.posture[2] : 0
  const postureBias = clamp01(0.5 + 0.35 * pPresence + 0.35 * pMitsein)

  const wSum = cfg.wRes + cfg.wTen + cfg.wPos
  const normWRes = wSum > 0 ? cfg.wRes / wSum : 0
  const normWTen = wSum > 0 ? cfg.wTen / wSum : 0
  const normWPos = wSum > 0 ? cfg.wPos / wSum : 0

  // 4) 先天性格化学势偏置：T0 高（元气/跳跃）基态起念阈值相对更轻，T0 低（冷静/克制）更沉稳
  const tempBias = (temp.T0 - 0.20) * cfg.temperamentBiasGain

  const basePotential = clamp01(normWRes * resonance + normWTen * tension + normWPos * postureBias + tempBias)

  return {
    basePotential: round4(basePotential),
    resonance: round4(resonance),
    tension: round4(tension),
    postureBias: round4(postureBias),
    peakCos: round4(peakCos),
    afterglow: round4(afterglow),
    elapsedHours: round4(elapsedHours),
    bestCandidate,
    temperament: temp,
    thetaImpulse: cfg.thetaImpulse,
    minResonanceForClue: cfg.minResonanceForClue,
    maxNoiseSigma: cfg.maxNoiseSigma,
    decoheredField: uDec,
  }
}

/**
 * 评估一次即兴闪念点火（含性格温度 T0 缩放的有界高斯热涨落）。
 *
 * @param {object} latentState
 * @param {Array<object|string>} [candidates=[]]
 * @param {object} [opts]
 * @returns {object}
 */
export function evaluateSpontaneousIgnition(latentState, candidates = [], opts = {}) {
  const base = computeImpulsePotential(latentState, candidates, opts)
  const rng = typeof opts.rng === 'function' ? opts.rng : Math.random
  const z = sampleStandardNormal(rng)
  const maxAbs = base.maxNoiseSigma * base.temperament.T0
  const noise = clamp(base.temperament.T0 * z, -maxAbs, maxAbs)
  const potential = clamp01(base.basePotential + noise)
  const ignited = potential >= base.thetaImpulse
  const hasClue = Boolean(base.bestCandidate) && base.peakCos >= base.minResonanceForClue
  const cueMode = ignited && hasClue ? 'spontaneous-clue' : 'quiet-presence'

  return {
    ignited,
    cueMode,
    potential: round4(potential),
    basePotential: base.basePotential,
    noise: round4(noise),
    thetaImpulse: base.thetaImpulse,
    resonance: base.resonance,
    tension: base.tension,
    postureBias: base.postureBias,
    peakCos: base.peakCos,
    afterglow: base.afterglow,
    elapsedHours: base.elapsedHours,
    bestCandidate: hasClue ? base.bestCandidate : null,
    temperament: {
      mode: base.temperament.mode,
      T0: base.temperament.T0,
      gamma0: base.temperament.gamma0,
      source: base.temperament.source,
    },
  }
}
