/**
 * 潜态住相流形动力学（v2.0 · Route B · Zero-Model）——
 * 维护双空间表征 Z_t = (u_t, p_t, sigma_t) 及 5 天末那识几何沉淀。
 *
 * 哲学红线：
 *   - POSTURE_AXES 全部为对称双极，不存在高分=好、低分=坏的价值优劣；
 *   - 绝不接入任何 reward 函数；所有更新都是纯观测驱动的无模型几何演化；
 *   - 状态严格不可变（stepLatentState 不修改入参对象）。
 */

import {
  LATENT_DIM,
  validDim,
  isVectorLike,
  zeroVector,
  normalizeVector,
  hashTextToUnitVector,
  cosineSimilarity,
  blendUnitVectors,
  isZeroVector,
} from './vector.js'
import { projectTurnOntoSeeds } from './seeds.js'
import {
  DEFAULT_SLERP_MAX_RAD,
  DEFAULT_LYAPUNOV_MAX_RAD,
  encodeTurnVsa,
  slerpClamp,
  lyapunovClamp,
} from './vsa.js'
import {
  createInitialObserverState,
  sanitizeObserverState,
  extractObserverMeasurements,
  stepKalmanObserver,
} from './kalman.js'
import {
  createInitialTopologyState,
  sanitizeTopologyState,
} from './topology.js'
import {
  createInitialDoubleWellState,
  sanitizeDoubleWellState,
} from './double-well.js'

export const LATENT_SCHEMA_VERSION = 2
export const POSTURE_LIMIT = 0.98
export const SIGMA_MIN = 0.08
export const SIGMA_MAX = 0.95
export const DEFAULT_SIGMA = 0.45

/** V2.1 真实时间常数（单位：小时） */
export const TAU_FAST_HOURS = 6
export const TAU_MANAS_HOURS = 5 * 24
export const TAU_SLOW_HOURS = 60 * 24

const MAX_DATE_MS = 8.64e15

/**
 * 六维对称现象学姿态轴（与末那六问一一对应，纯极性朝向，零打分语义）。
 */
export const POSTURE_AXES = Object.freeze([
  { id: 'essence', manasKey: 'q1_本体', label: '本体·姿态', negPole: '内敛守一', posPole: '展开自照' },
  { id: 'presence', manasKey: 'q2_此在', label: '此在·临场', negPole: '静默在场', posPole: '主动贴近' },
  { id: 'mitsein', manasKey: 'q3_共在', label: '共在·距离', negPole: '就事同行', posPole: '温度共鸣' },
  { id: 'temporality', manasKey: 'q4_时间性', label: '时间性·视域', negPole: '驻足当下', posPole: '纵深回望' },
  { id: 'boundary', manasKey: 'q5_边界', label: '边界·守界', negPole: '严格留界', posPole: '灵活探界' },
  { id: 'meaning', manasKey: 'q6_意义', label: '意义·节拍', negPole: '压缩直达', posPole: '缓慢铺陈' },
])

const AXIS_COUNT = POSTURE_AXES.length
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const round4 = (x) => {
  const r = Math.round(x * 10000) / 10000
  return r === 0 ? 0 : r
}

const RELATIONAL_TERMS = [
  '我们', '一起', '感觉', '觉得', '心情', '累了', '开心', '陪', '想起', '谢谢', '记得', '答应',
  '约定', '生活', '朋友', '故事', '今天', '晚安', '早安', 'feel', 'story', 'together', 'remember',
]
const LONGITUDINAL_TERMS = [
  '以前', '上次', '那次', '曾经', '当初', '一直', '以后', '将来', '明天', '下周', '明年', '约定',
  '记得', '那天', '五年', '十年', '长期', '坚持', 'before', 'future', 'remember', 'promise', 'always',
]

function cueRatio(lowerText, terms) {
  if (!lowerText) return 0
  let hits = 0
  for (const term of terms) {
    if (lowerText.includes(term)) hits++
  }
  return clamp(hits / 4, 0, 1)
}

function finiteNumberOr(v, fallback) {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

/** 解析毫秒时间戳（接受有限数字含 0、Date 实例或 ISO 字符串；非法返回 NaN） */
export function parseTsMs(v) {
  if (typeof v === 'number') {
    return Number.isFinite(v) && Math.abs(v) <= MAX_DATE_MS ? v : NaN
  }
  if (v instanceof Date) {
    const t = v.getTime()
    return Number.isFinite(t) && Math.abs(t) <= MAX_DATE_MS ? t : NaN
  }
  if (typeof v === 'string' && v.trim()) {
    const t = Date.parse(v)
    return Number.isFinite(t) && Math.abs(t) <= MAX_DATE_MS ? t : NaN
  }
  return NaN
}

/** 安全转 ISO 时间戳（非法/超界值安全回落 fallback，绝不抛 RangeError） */
export function toIsoTimestamp(now, fallbackMs = Date.now()) {
  const ms = parseTsMs(now)
  if (Number.isFinite(ms)) return new Date(ms).toISOString()
  const fb = parseTsMs(fallbackMs)
  return new Date(Number.isFinite(fb) ? fb : 0).toISOString()
}

/** 将输入态势深拷贝并归一到合法有界范围（向后兼容 v1 无三时间尺度/observer 状态） */
export function sanitizeLatentState(state) {
  const dim = validDim(state?.dim)
  const rawField = isVectorLike(state?.field) && state.field.length === dim ? state.field : null
  const field = rawField ? normalizeVector(rawField, dim) : zeroVector(dim)

  const rawManas = isVectorLike(state?.manasField) && state.manasField.length === dim ? state.manasField : null
  const manasField = rawManas ? normalizeVector(rawManas, dim) : normalizeVector(field, dim)

  const rawSlow = isVectorLike(state?.slowField) && state.slowField.length === dim ? state.slowField : null
  const slowField = rawSlow ? normalizeVector(rawSlow, dim) : normalizeVector(field, dim)

  const rawVsa = isVectorLike(state?.vsaField) && state.vsaField.length === dim ? state.vsaField : null
  const vsaField = rawVsa ? normalizeVector(rawVsa, dim) : zeroVector(dim)

  const posture = new Array(AXIS_COUNT).fill(0)
  for (let i = 0; i < AXIS_COUNT; i++) {
    const v = finiteNumberOr(state?.posture?.[i], 0)
    posture[i] = round4(clamp(v, -POSTURE_LIMIT, POSTURE_LIMIT))
  }

  const dispersion = new Array(AXIS_COUNT).fill(DEFAULT_SIGMA)
  for (let i = 0; i < AXIS_COUNT; i++) {
    const v = finiteNumberOr(state?.dispersion?.[i], DEFAULT_SIGMA)
    dispersion[i] = round4(clamp(v, SIGMA_MIN, SIGMA_MAX))
  }

  const observer = state?.observer
    ? sanitizeObserverState(state.observer)
    : createInitialObserverState()

  const topology = state?.topology
    ? sanitizeTopologyState(state.topology)
    : createInitialTopologyState()

  const doubleWell = state?.doubleWell
    ? sanitizeDoubleWellState(state.doubleWell)
    : createInitialDoubleWellState()

  const parsedUpdated = parseTsMs(state?.updatedAt)

  return {
    version: LATENT_SCHEMA_VERSION,
    dim,
    turnCount: Number.isInteger(state?.turnCount) && state.turnCount >= 0 ? state.turnCount : 0,
    updatedAt: Number.isFinite(parsedUpdated) ? new Date(parsedUpdated).toISOString() : new Date(0).toISOString(),
    field,
    manasField,
    slowField,
    vsaField,
    posture,
    dispersion,
    observer,
    topology,
    doubleWell,
  }
}

/**
 * 5 天沉淀周期同步更新慢态 c_t（向初始先验 seedAnchor 做 OU 回归 + Lyapunov 漂移界 ≤ π/3）。
 */
export function updateSlowFieldOnSediment(prevSlowField, manasCentroid, anchorSeedField, opts = {}) {
  const dim = validDim(opts.dim ?? LATENT_DIM)
  const beta = clamp(finiteNumberOr(opts.beta, 0.1), 0.01, 0.35)
  const pullToAnchor = clamp(finiteNumberOr(opts.anchorPull, 0.04), 0, 0.25)
  const maxRad = finiteNumberOr(opts.maxRad, DEFAULT_LYAPUNOV_MAX_RAD)

  const entries = []
  if (isVectorLike(prevSlowField) && prevSlowField.length === dim && !isZeroVector(prevSlowField)) {
    entries.push({ vector: normalizeVector(prevSlowField, dim), weight: 1 - beta - pullToAnchor })
  }
  if (isVectorLike(manasCentroid) && manasCentroid.length === dim && !isZeroVector(manasCentroid)) {
    entries.push({ vector: normalizeVector(manasCentroid, dim), weight: beta })
  }
  const hasAnchor = isVectorLike(anchorSeedField) && anchorSeedField.length === dim && !isZeroVector(anchorSeedField)
  if (hasAnchor) {
    entries.push({ vector: normalizeVector(anchorSeedField, dim), weight: pullToAnchor > 0 ? pullToAnchor : (entries.length ? 0 : 1) })
  }
  if (!entries.length) return zeroVector(dim)
  const blended = blendUnitVectors(entries, dim)
  return hasAnchor ? normalizeVector(lyapunovClamp(blended, anchorSeedField, maxRad), dim) : blended
}

/**
 * 创建初始潜态（干净、中性、对称中点）。
 * @param {object} [opts]
 * @returns {object}
 */
export function createInitialLatentState(opts = {}) {
  return sanitizeLatentState({
    dim: opts.dim ?? LATENT_DIM,
    turnCount: 0,
    updatedAt: toIsoTimestamp(opts.updatedAt ?? Date.now()),
    field: opts.field,
    manasField: opts.manasField ?? opts.field,
    slowField: opts.slowField ?? opts.field,
    vsaField: opts.vsaField,
    posture: opts.initialPosture,
    dispersion: opts.initialDispersion,
    observer: opts.observer,
    topology: opts.topology,
    doubleWell: opts.doubleWell,
  })
}

/**
 * 无模型、零 GPU 的当轮信号提取（优先经 Wiki 白盒种子流形几何投影，零号启动时回退结构信号）。
 *
 * @param {string|object} turn - 字符串或 { text, now, role }
 * @param {object} [prevState]
 * @param {object} [opts]
 * @param {object|null} [opts.seedManifold] - compileSeedManifold 的输出
 * @returns {object}
 */
export function extractTurnSignals(turn, prevState = null, opts = {}) {
  const safePrev = sanitizeLatentState(prevState)
  const text = typeof turn === 'string'
    ? turn
    : String(turn?.text ?? '')
  const trimmed = text.trim()
  const lower = trimmed.toLowerCase()
  const textVector = hashTextToUnitVector(trimmed, safePrev.dim)

  const prevMs = parseTsMs(safePrev.updatedAt)
  const curMs = parseTsMs(turn && typeof turn === 'object' ? turn.now : undefined)
  const silenceHours = Number.isFinite(prevMs) && Number.isFinite(curMs) && prevMs > 0
    ? clamp((curMs - prevMs) / 3_600_000, 0, 720)
    : 0

  const lengthRatio = clamp(trimmed.length / 180, 0, 2)
  const qMarks = (trimmed.match(/[?？]/g) ?? []).length
  const questionDensity = trimmed ? clamp(qMarks / Math.max(1, trimmed.length / 35), 0, 1) : 0

  const codeTokens = (trimmed.match(/```|`[^`]+`|=>|===|function\b|const\b|SELECT\b|\.[a-z_]+\(/gi) ?? []).length
  const codeDensity = trimmed ? clamp(codeTokens / 3, 0, 1) : 0

  const hasText = !isZeroVector(textVector)
  const hasField = !isZeroVector(safePrev.field)
  const fieldNovelty = hasText && hasField
    ? clamp((1 - cosineSimilarity(textVector, safePrev.field)) / 2, 0, 1)
    : (hasText ? 0.35 : 0.25)

  const sm = opts.seedManifold
  const candidateProj = hasText && sm && typeof sm === 'object' && Number.isInteger(sm.seedCount) && sm.seedCount > 0 && sm.dim === safePrev.dim
    ? projectTurnOntoSeeds(textVector, sm)
    : null

  let relationalCue
  let longitudinalCue
  let novelty = fieldNovelty
  let illuminatedSeeds = []
  let signalSource = 'cold-start-structural'

  if (candidateProj?.hasManifold) {
    const a = candidateProj.categoryAlignments
    // 以编译后的白盒 Wiki 种子质心投影差驱动现象学共在/时间性信号
    relationalCue = clamp(0.45 + 2.4 * (a.relationship + 0.55 * a.user - a.projects), 0, 1)
    longitudinalCue = clamp(0.32 + 2.0 * (a.insights + 0.55 * a.identity + 0.45 * candidateProj.priorAlignment), 0, 1)
    novelty = clamp(0.7 * fieldNovelty + 0.3 * clamp((1 - candidateProj.priorAlignment) / 2, 0, 1), 0, 1)
    illuminatedSeeds = candidateProj.illuminatedSeeds
    signalSource = 'wiki-seed-manifold'
  } else {
    relationalCue = cueRatio(lower, RELATIONAL_TERMS)
    longitudinalCue = cueRatio(lower, LONGITUDINAL_TERMS)
  }

  return {
    hasText,
    textLength: trimmed.length,
    textVector,
    novelty: round4(novelty),
    silenceHours: round4(silenceHours),
    lengthRatio: round4(lengthRatio),
    questionDensity: round4(questionDensity),
    codeDensity: round4(codeDensity),
    relationalCue: round4(relationalCue),
    longitudinalCue: round4(longitudinalCue),
    illuminatedSeeds,
    signalSource,
  }
}

/**
 * 一步潜态转移：Z_{t-1}, turn → Z_t。
 *
 * @param {object} prevState
 * @param {string|object} turn
 * @param {object} [opts]
 * @param {object|null} [opts.manasPrior] - 来自 5 天沉淀的 { fieldCentroid, postureCentroid }
 * @param {object|null} [opts.seedManifold] - 来自 LLM Wiki 白盒种子库的编译基底
 * @param {number} [opts.fieldAlpha=0.35] - 语义场新信息吸收率
 * @param {number} [opts.manasPull=0.06] - 末那识先验回归引力
 * @param {number} [opts.postureRate=0.22] - 姿态流形步长
 * @param {number|string|Date} [opts.now] - turn 未自带 now 时的回退时间
 * @returns {{state: object, signals: object, deltaNorm: number}}
 */
export function stepLatentState(prevState, turn, opts = {}) {
  const prev = sanitizeLatentState(prevState)
  const rawNow = turn && typeof turn === 'object' && turn.now != null ? turn.now : (opts.now ?? Date.now())
  const nowIso = toIsoTimestamp(rawNow)
  const normalizedTurn = typeof turn === 'string'
    ? { text: turn, now: nowIso }
    : { ...(turn && typeof turn === 'object' ? turn : {}), text: String(turn?.text ?? ''), now: nowIso }
  const signals = extractTurnSignals(normalizedTurn, prev, { seedManifold: opts.seedManifold })

  const fieldAlpha = clamp(finiteNumberOr(opts.fieldAlpha, 0.35), 0.05, 0.9)
  const manasPull = clamp(finiteNumberOr(opts.manasPull, 0.06), 0, 0.5)
  const postureRate = clamp(finiteNumberOr(opts.postureRate, 0.22), 0.02, 0.8)

  const priorField = isVectorLike(opts.manasPrior?.fieldCentroid) && opts.manasPrior.fieldCentroid.length === prev.dim
    ? normalizeVector(opts.manasPrior.fieldCentroid, prev.dim)
    : null
  const seedPriorField = isVectorLike(opts.seedManifold?.priorField) && opts.seedManifold.priorField.length === prev.dim
    ? normalizeVector(opts.seedManifold.priorField, prev.dim)
    : null
  const priorPosture = isVectorLike(opts.manasPrior?.postureCentroid) && opts.manasPrior.postureCentroid.length === AXIS_COUNT
    ? opts.manasPrior.postureCentroid
    : null

  // 1. 快态语义引力场球面漏积分 + SLERP 单步最大角速度信任域（θ_max = 0.35 rad）
  const fieldEntries = []
  if (!isZeroVector(prev.field)) {
    fieldEntries.push({ vector: prev.field, weight: signals.hasText ? 1 - fieldAlpha : 0.95 })
  }
  if (signals.hasText) {
    const adaptiveAlpha = fieldAlpha * (0.8 + 0.4 * signals.novelty)
    fieldEntries.push({ vector: signals.textVector, weight: adaptiveAlpha })
  }
  if (priorField && !isZeroVector(priorField)) {
    fieldEntries.push({ vector: priorField, weight: manasPull })
  } else if (manasPull > 0 && seedPriorField && !isZeroVector(seedPriorField)) {
    fieldEntries.push({ vector: seedPriorField, weight: signals.hasText ? 0.06 : 0.12 })
  }
  const rawNextField = fieldEntries.length ? blendUnitVectors(fieldEntries, prev.dim) : zeroVector(prev.dim)
  const slerpMaxRad = finiteNumberOr(opts.slerpMaxRad, DEFAULT_SLERP_MAX_RAD)
  const nextField = (!isZeroVector(prev.field) && !isZeroVector(rawNextField))
    ? normalizeVector(slerpClamp(prev.field, rawNextField, slerpMaxRad), prev.dim)
    : normalizeVector(rawNextField, prev.dim)

  // 1b. 结构化 VSA-MAP 潜态（role ⊗ filler + permute，SLERP 信任域）
  const vsaObs = signals.hasText
    ? encodeTurnVsa(normalizedTurn.text, { dim: prev.dim, now: parseTsMs(nowIso) })
    : zeroVector(prev.dim)
  const vsaEntries = []
  if (!isZeroVector(prev.vsaField)) vsaEntries.push({ vector: prev.vsaField, weight: signals.hasText ? 1 - fieldAlpha : 0.95 })
  if (!isZeroVector(vsaObs)) vsaEntries.push({ vector: vsaObs, weight: fieldAlpha })
  const rawNextVsa = vsaEntries.length ? blendUnitVectors(vsaEntries, prev.dim) : zeroVector(prev.dim)
  const nextVsaField = (!isZeroVector(prev.vsaField) && !isZeroVector(rawNextVsa))
    ? normalizeVector(slerpClamp(prev.vsaField, rawNextVsa, slerpMaxRad), prev.dim)
    : normalizeVector(rawNextVsa, prev.dim)

  // 1c. 真实时间常数三层球面演化：m_t (5d) 与 c_t (60d, OU 回归 + Lyapunov 界 ≤ π/3)
  const dtHours = Math.max(0, signals.silenceHours)
  const tauManas = Math.max(1, finiteNumberOr(opts.tauManasHours, TAU_MANAS_HOURS))
  const tauSlow = Math.max(24, finiteNumberOr(opts.tauSlowHours, TAU_SLOW_HOURS))
  const alphaM = dtHours > 0 ? 1 - Math.exp(-dtHours / tauManas) : 0
  const alphaC = dtHours > 0 ? 1 - Math.exp(-dtHours / tauSlow) : 0
  const nextManasField = !isZeroVector(nextField)
    ? normalizeVector(
        isZeroVector(prev.manasField)
          ? nextField
          : (alphaM > 0
              ? blendUnitVectors([
                  { vector: prev.manasField, weight: 1 - alphaM },
                  { vector: nextField, weight: alphaM },
                ], prev.dim)
              : prev.manasField),
        prev.dim,
      )
    : prev.manasField

  const anchorSeed = seedPriorField && !isZeroVector(seedPriorField)
    ? seedPriorField
    : (isZeroVector(prev.slowField) ? nextField : prev.slowField)
  const slowPullBase = clamp(finiteNumberOr(opts.slowAnchorPull, 0.002), 0, 0.25)
  const slowPull = dtHours > 0 ? slowPullBase * Math.min(1, dtHours) : 0
  const slowEntries = []
  if (!isZeroVector(prev.slowField)) slowEntries.push({ vector: prev.slowField, weight: Math.max(0, 1 - alphaC - slowPull) })
  if (!isZeroVector(nextManasField)) slowEntries.push({ vector: nextManasField, weight: alphaC })
  if (anchorSeed && !isZeroVector(anchorSeed)) slowEntries.push({ vector: anchorSeed, weight: slowPull })
  const rawNextSlow = slowEntries.length ? blendUnitVectors(slowEntries, prev.dim) : prev.slowField
  const lyapMaxRad = finiteNumberOr(opts.lyapunovMaxRad, DEFAULT_LYAPUNOV_MAX_RAD)
  const nextSlowField = !isZeroVector(rawNextSlow)
    ? normalizeVector(lyapunovClamp(rawNextSlow, anchorSeed, lyapMaxRad), prev.dim)
    : prev.slowField

  // 1d. 四维正交只读卡尔曼观测遥测（严格只读，绝不回写提示词）
  const obsMeasurements = extractObserverMeasurements(signals)
  const nextObserver = stepKalmanObserver(prev.observer, obsMeasurements, dtHours)

  // 2. 六维姿态在自然坐标 η = atanh(p) 上演化再映射回 [-0.98, +0.98]
  const silenceFactor = clamp(Math.log1p(signals.silenceHours) / Math.log1p(48), 0, 1)
  const impulses = [
    0.5 * (signals.lengthRatio - 0.65) + 0.55 * signals.relationalCue - 0.45 * signals.codeDensity,
    0.65 * signals.questionDensity + 0.35 * (signals.lengthRatio > 0.3 ? 0.3 : -0.3) - 0.65 * silenceFactor,
    0.85 * signals.relationalCue - 0.75 * signals.codeDensity,
    0.8 * signals.longitudinalCue + 0.35 * silenceFactor - 0.35 * signals.questionDensity,
    0.45 * (0.4 - signals.novelty) + 0.25 * signals.relationalCue - 0.3 * signals.codeDensity,
    0.65 * (signals.lengthRatio - 0.75) + 0.3 * signals.relationalCue - 0.4 * signals.codeDensity,
  ]

  const nextPosture = new Array(AXIS_COUNT).fill(0)
  const nextDispersion = new Array(AXIS_COUNT).fill(DEFAULT_SIGMA)
  const lambda = 0.28
  let postureDeltaSq = 0

  for (let i = 0; i < AXIS_COUNT; i++) {
    const pOld = clamp(prev.posture[i], -POSTURE_LIMIT, POSTURE_LIMIT)
    const eta = Math.atanh(pOld)
    const targetPrior = priorPosture ? Math.atanh(clamp(finiteNumberOr(priorPosture[i], 0), -POSTURE_LIMIT, POSTURE_LIMIT)) : 0
    const etaNext = 0.94 * eta + postureRate * impulses[i] + manasPull * (targetPrior - eta)
    const pNew = round4(clamp(Math.tanh(clamp(etaNext, -6, 6)), -POSTURE_LIMIT, POSTURE_LIMIT))
    nextPosture[i] = pNew

    const dp = pNew - pOld
    postureDeltaSq += dp * dp

    const sOld = prev.dispersion[i]
    const instantSpread = Math.sqrt(0.55 * signals.novelty * signals.novelty + 0.45 * Math.min(1, dp * dp * 4) + 0.03)
    const sNewSq = (1 - lambda) * sOld * sOld + lambda * instantSpread * instantSpread
    nextDispersion[i] = round4(clamp(Math.sqrt(Math.max(0, sNewSq)), SIGMA_MIN, SIGMA_MAX))
  }

  const fieldAngleDelta = (!isZeroVector(prev.field) && !isZeroVector(nextField))
    ? Math.max(0, 1 - cosineSimilarity(prev.field, nextField))
    : 0
  const deltaNorm = round4(Math.sqrt(postureDeltaSq) + fieldAngleDelta)

  return {
    state: {
      version: LATENT_SCHEMA_VERSION,
      dim: prev.dim,
      turnCount: prev.turnCount + 1,
      updatedAt: nowIso,
      field: nextField,
      manasField: nextManasField,
      slowField: nextSlowField,
      vsaField: nextVsaField,
      posture: nextPosture,
      dispersion: nextDispersion,
      observer: nextObserver,
      topology: prev.topology,
      doubleWell: prev.doubleWell,
    },
    signals,
    deltaNorm,
  }
}

/**
 * 5 天末那识几何沉淀（0 LLM 调用）：
 * 对周期内多轮有效潜态轨迹求单位球面质心与姿态分布均值/方差。
 *
 * @param {object[]} states
 * @param {object} [opts]
 * @returns {object}
 */
export function sedimentManasCycle(states, opts = {}) {
  const list = Array.isArray(states)
    ? states.filter((s) => s && typeof s === 'object' && !Array.isArray(s)).map(sanitizeLatentState)
    : []
  const dim = opts.dim != null ? validDim(opts.dim) : (list[0]?.dim ?? LATENT_DIM)
  const cycleDate = typeof opts.cycleDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(opts.cycleDate)
    ? opts.cycleDate
    : toIsoTimestamp(opts.now ?? Date.now()).slice(0, 10)

  if (!list.length) {
    return {
      version: LATENT_SCHEMA_VERSION,
      cycleDate,
      dim,
      sampleCount: 0,
      fieldCentroid: zeroVector(dim),
      postureCentroid: new Array(AXIS_COUNT).fill(0),
      postureSpread: new Array(AXIS_COUNT).fill(DEFAULT_SIGMA),
    }
  }

  const weightedFields = []
  const postureSum = new Array(AXIS_COUNT).fill(0)
  let weightSum = 0

  for (let idx = 0; idx < list.length; idx++) {
    const st = list[idx]
    const w = list.length === 1 ? 1 : 0.5 + 0.5 * (idx / (list.length - 1))
    weightSum += w
    if (st.dim === dim && !isZeroVector(st.field)) {
      weightedFields.push({ vector: st.field, weight: w })
    }
    for (let j = 0; j < AXIS_COUNT; j++) {
      postureSum[j] += w * st.posture[j]
    }
  }

  const fieldCentroid = weightedFields.length ? blendUnitVectors(weightedFields, dim) : zeroVector(dim)
  const postureCentroid = postureSum.map((s) => round4(clamp(s / (weightSum || 1), -POSTURE_LIMIT, POSTURE_LIMIT)))

  const spreadSq = new Array(AXIS_COUNT).fill(0)
  for (let idx = 0; idx < list.length; idx++) {
    const st = list[idx]
    const w = list.length === 1 ? 1 : 0.5 + 0.5 * (idx / (list.length - 1))
    for (let j = 0; j < AXIS_COUNT; j++) {
      const diff = st.posture[j] - postureCentroid[j]
      spreadSq[j] += w * (diff * diff + st.dispersion[j] * st.dispersion[j] * 0.5)
    }
  }
  const postureSpread = spreadSq.map((sq) => round4(clamp(Math.sqrt(sq / (weightSum || 1)), SIGMA_MIN, SIGMA_MAX)))

  return {
    version: LATENT_SCHEMA_VERSION,
    cycleDate,
    dim,
    sampleCount: list.length,
    fieldCentroid,
    postureCentroid,
    postureSpread,
  }
}
