/**
 * V3.0-A2a 自包含零原文行为事件溯源与忠实重放引擎（latent-events.ndjson · 零 node:* / 零外部依赖）。
 *
 * 隐私与忠实度铁律（威胁模型说明）：
 *   - 绝不保存任何原始聊天文本、提示词、回复或敏感标签；
 *   - 注意：紧凑哈希单位向量属不可直接阅读的语义草图，但在字典探测威胁模型下不等同于“零隐私”，
 *     因此事件日志仅存于私有 stateDir（mode: 0o600、拒 symlink / 悬空 symlink、2 卷滚动上限 ≤ 4 MB）；
 *   - parseLatentEventLine 对全部事件类型（turn / checkpoint / assistant-idle / proactive-sent /
 *     context-reinstatement）采用严格字段白名单，拒绝任何未知字段（含 text / content / message / prompt / reply 等）；
 *   - 观测向量采用紧凑无损/近无损编码（稀疏 Int16 cos>=0.999999 / 稠密 Int8 cos>=0.9999），
 *     配合自包含 genesis/checkpoint 记录与全生命周期迁移事件，支持有界滚动窗口内的忠实全向量重放与参数消融。
 */

import {
  LATENT_DIM,
  validDim,
  isVectorLike,
  zeroVector,
  normalizeVector,
  isZeroVector,
  blendUnitVectors,
  decohereField,
  DEFAULT_DECOHERE_TAU_HOURS,
  encodeCompactUnitVector,
  decodeCompactUnitVector,
} from './vector.js'
import {
  LATENT_SCHEMA_VERSION,
  POSTURE_AXES,
  POSTURE_LIMIT,
  SIGMA_MIN,
  SIGMA_MAX,
  DEFAULT_SIGMA,
  TAU_FAST_HOURS,
  TAU_MANAS_HOURS,
  TAU_SLOW_HOURS,
  DEFAULT_ALPHA_M_OBS,
  DEFAULT_BURST_WINDOW_SEC,
  DEFAULT_BURST_CHAR_REF,
  DEFAULT_WARMUP_TURNS,
  DEFAULT_DECOHERE_GAMMA,
  sanitizeLatentState,
  createInitialLatentState,
  parseTsMs,
  toIsoTimestamp,
} from './manifold.js'
import { DEFAULT_SLERP_MAX_RAD, DEFAULT_LYAPUNOV_MAX_RAD, slerpClamp, lyapunovClamp } from './vsa.js'
import { extractObserverMeasurements, stepKalmanObserver } from './kalman.js'
import {
  stepTopologyOnUserTurn,
  markTopologyAssistantIdle,
  markTopologyProactiveSent,
} from './topology.js'
import { stepDoubleWell } from './double-well.js'

export const LATENT_EVENTS_SCHEMA_VERSION = 1

const AXIS_COUNT = POSTURE_AXES.length
const MAX_SEED_HIT_IDS = 4
const SAFE_SEED_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const ALLOWED_TURN_KEYS = new Set([
  'v', 'kind', 'ts', 'arrivalMs', 'tzOffsetMinutes', 'isProactiveReply', 'nonlinearEnabled',
  'decohereGamma', 'role', 'charLen', 'codeDensity', 'novelty', 'questionDensity',
  'relationalCue', 'longitudinalCue', 'epBoundary', 'seedHitIds', 'obsVecB64', 'vsaVecB64',
])
const ALLOWED_CHECKPOINT_KEYS = new Set([
  'v', 'kind', 'ts', 'dim', 'decohereGamma', 'state', 'seedPriorB64', 'manasPrior',
])
const ALLOWED_ASSISTANT_IDLE_KEYS = new Set(['v', 'kind', 'ts'])
const ALLOWED_PROACTIVE_SENT_KEYS = new Set(['v', 'kind', 'ts'])
const ALLOWED_REINSTATEMENT_KEYS = new Set(['v', 'kind', 'ts', 'nextFieldB64'])
const ALLOWED_ROLES = new Set(['user', 'system'])
// Support dense Int8 encoding up to MAX_LATENT_DIM = 4096 (1 + 4096 = 4097 bytes -> 5464 Base64 chars)
const MAX_VEC_B64_LEN = Math.ceil((1 + 4096) / 3) * 4

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const round4 = (x) => {
  const r = Math.round(x * 10000) / 10000
  return r === 0 ? 0 : r
}
const round6 = (x) => {
  const r = Math.round(x * 1_000_000) / 1_000_000
  return r === 0 ? 0 : r
}
const finiteOr = (v, fb) => (typeof v === 'number' && Number.isFinite(v) ? v : fb)
const roundVec4 = (vec) => (isVectorLike(vec)
  ? Array.from(vec, (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : 0))
  : vec)

function sanitizeSeedHitIds(rawList) {
  if (!Array.isArray(rawList)) return []
  const out = []
  for (const item of rawList) {
    const id = typeof item === 'string'
      ? item.trim()
      : (item && typeof item === 'object' && typeof item.id === 'string' ? item.id.trim() : '')
    if (!id || !SAFE_SEED_ID_RE.test(id)) continue
    if (!out.includes(id)) out.push(id)
    if (out.length >= MAX_SEED_HIT_IDS) break
  }
  return out
}

function isValidCompactVecB64(str, dim) {
  if (str === '') return true
  if (typeof str !== 'string' || str.length > MAX_VEC_B64_LEN) return false
  return decodeCompactUnitVector(str, dim) !== null
}

/**
 * 编码单轮自包含脱敏行为事件（严格零原文，使用紧凑无损观测向量编码）。
 *
 * @param {object} turnMeta - { ts?, arrivalMs?, tzOffsetMinutes?, isProactiveReply?, nonlinearEnabled?, decohereGamma?, role?, epBoundary?, seedHitIds? }
 * @param {object} stepResult - stepLatentState 返回值 { state, signals, vsaObs? }
 * @param {object} [opts] - { vsaObs?, dim?, decohereGamma? }
 * @returns {object}
 */
export function createLatentEvent(turnMeta = {}, stepResult = {}, opts = {}) {
  const signals = stepResult?.signals ?? {}
  const st = stepResult?.state ?? {}
  const dim = validDim(opts?.dim ?? st?.dim ?? LATENT_DIM)

  const parsedTs = parseTsMs(turnMeta?.ts ?? st?.updatedAt ?? Date.now())
  const ts = Number.isFinite(parsedTs) && parsedTs >= 0 ? Math.trunc(parsedTs) : Math.max(0, Math.trunc(Date.now()))
  const parsedArr = parseTsMs(turnMeta?.arrivalMs ?? ts)
  const arrivalMs = Number.isFinite(parsedArr) && parsedArr >= 0 ? Math.trunc(parsedArr) : ts
  const tzOffsetMinutes = (typeof turnMeta?.tzOffsetMinutes === 'number' && Number.isFinite(turnMeta.tzOffsetMinutes))
    ? Math.trunc(clamp(turnMeta.tzOffsetMinutes, -840, 840))
    : null
  const role = ALLOWED_ROLES.has(turnMeta?.role) ? turnMeta.role : 'user'
  const charLen = Number.isInteger(signals.textLength) && signals.textLength >= 0
    ? Math.min(signals.textLength, 1_000_000)
    : Math.max(0, Math.min(1_000_000, Math.floor(finiteOr(turnMeta?.charLen, 0))))
  const decohereGamma = round4(clamp(finiteOr(opts?.decohereGamma ?? turnMeta?.decohereGamma, DEFAULT_DECOHERE_GAMMA), 0, 2))

  const obsVecB64 = (signals.textVector && signals.textVector.length === dim && !isZeroVector(signals.textVector))
    ? encodeCompactUnitVector(signals.textVector, dim)
    : ''
  const vsaVec = opts?.vsaObs ?? stepResult?.vsaObs
  const vsaVecB64 = (vsaVec && vsaVec.length === dim && !isZeroVector(vsaVec))
    ? encodeCompactUnitVector(vsaVec, dim)
    : ''

  return {
    v: LATENT_EVENTS_SCHEMA_VERSION,
    kind: 'turn',
    ts,
    arrivalMs,
    tzOffsetMinutes,
    isProactiveReply: turnMeta?.isProactiveReply === true,
    nonlinearEnabled: turnMeta?.nonlinearEnabled === true,
    decohereGamma,
    role,
    charLen,
    codeDensity: round4(clamp(finiteOr(signals.codeDensity, 0), 0, 1)),
    novelty: round4(clamp(finiteOr(signals.novelty, 0.35), 0, 1)),
    questionDensity: round4(clamp(finiteOr(signals.questionDensity, 0), 0, 1)),
    relationalCue: round4(clamp(finiteOr(signals.relationalCue, 0), 0, 1)),
    longitudinalCue: round4(clamp(finiteOr(signals.longitudinalCue, 0), 0, 1)),
    epBoundary: turnMeta?.epBoundary === true,
    seedHitIds: sanitizeSeedHitIds(turnMeta?.seedHitIds ?? signals.illuminatedSeeds),
    obsVecB64,
    vsaVecB64,
  }
}

/**
 * 编码自包含 genesis/checkpoint 记录（严格零原文，使每卷滚动日志可独立忠实重放）。
 *
 * @param {object} stateSnapshot
 * @param {object} [opts] - { ts?, dim?, decohereGamma?, seedPriorField?, manasPrior? }
 * @returns {object}
 */
export function createLatentCheckpoint(stateSnapshot, opts = {}) {
  const safe = sanitizeLatentState(stateSnapshot)
  const dim = validDim(opts?.dim ?? safe.dim)
  const parsedTs = parseTsMs(opts?.ts ?? safe.updatedAt ?? Date.now())
  const ts = Number.isFinite(parsedTs) && parsedTs >= 0 ? Math.trunc(parsedTs) : Math.max(0, Math.trunc(Date.now()))
  const decohereGamma = round4(clamp(finiteOr(opts?.decohereGamma, DEFAULT_DECOHERE_GAMMA), 0, 2))
  const seedPriorB64 = (isVectorLike(opts?.seedPriorField) && opts.seedPriorField.length === dim && !isZeroVector(opts.seedPriorField))
    ? encodeCompactUnitVector(opts.seedPriorField, dim)
    : ''

  let manasPrior = null
  if (opts?.manasPrior && typeof opts.manasPrior === 'object') {
    const fieldB64 = (isVectorLike(opts.manasPrior.fieldCentroid) && opts.manasPrior.fieldCentroid.length === dim && !isZeroVector(opts.manasPrior.fieldCentroid))
      ? encodeCompactUnitVector(opts.manasPrior.fieldCentroid, dim)
      : ''
    const postureCentroid = (isVectorLike(opts.manasPrior.postureCentroid) && opts.manasPrior.postureCentroid.length === AXIS_COUNT)
      ? Array.from({ length: AXIS_COUNT }, (_, i) => round4(clamp(finiteOr(opts.manasPrior.postureCentroid[i], 0), -POSTURE_LIMIT, POSTURE_LIMIT)))
      : null
    if (fieldB64 || postureCentroid) {
      manasPrior = { fieldB64, postureCentroid }
    }
  }

  return {
    v: LATENT_EVENTS_SCHEMA_VERSION,
    kind: 'checkpoint',
    ts,
    dim,
    decohereGamma,
    state: {
      ...safe,
      field: roundVec4(safe.field),
      manasField: roundVec4(safe.manasField),
      slowField: roundVec4(safe.slowField),
      vsaField: roundVec4(safe.vsaField),
      ...(safe.warmupAnchorField ? { warmupAnchorField: roundVec4(safe.warmupAnchorField) } : {}),
    },
    seedPriorB64,
    manasPrior,
  }
}

/**
 * 编码单轮以外的运行时状态迁移事件（严格零原文，保证真实运行日志完整可重放）。
 * 支持 kind: 'assistant-idle' | 'proactive-sent' | 'context-reinstatement'。
 *
 * @param {'assistant-idle'|'proactive-sent'|'context-reinstatement'} kind
 * @param {object} [payload] - { ts?, nextField? }
 * @param {object} [opts] - { dim? }
 * @returns {object|null}
 */
export function createLatentLifecycleEvent(kind, payload = {}, opts = {}) {
  const parsedTs = parseTsMs(payload?.ts ?? Date.now())
  const ts = Number.isFinite(parsedTs) && parsedTs >= 0 ? Math.trunc(parsedTs) : Math.max(0, Math.trunc(Date.now()))
  if (kind === 'assistant-idle' || kind === 'proactive-sent') {
    return { v: LATENT_EVENTS_SCHEMA_VERSION, kind, ts }
  }
  if (kind === 'context-reinstatement') {
    const dim = validDim(opts?.dim ?? LATENT_DIM)
    const nextFieldB64 = (payload?.nextField && payload.nextField.length === dim && !isZeroVector(payload.nextField))
      ? encodeCompactUnitVector(payload.nextField, dim)
      : ''
    if (!nextFieldB64) return null
    return { v: LATENT_EVENTS_SCHEMA_VERSION, kind, ts, nextFieldB64 }
  }
  return null
}

/** 序列化单条事件/检查点为单行 NDJSON（不含尾随换行符）。 */
export function serializeLatentEvent(evt) {
  return JSON.stringify(evt)
}

/**
 * 严格解析与校验单行 NDJSON（支持 kind='turn' 与 kind='checkpoint' 白名单）。
 * 拒绝非法 JSON、错误版本、未知/原文字段、越界数值与非法向量编码。
 *
 * @param {string} line
 * @param {{dim?:number}} [opts]
 * @returns {object|null}
 */
export function parseLatentEventLine(line, opts = {}) {
  if (typeof line !== 'string') return null
  const trimmed = line.trim()
  if (!trimmed) return null
  let raw
  try {
    raw = JSON.parse(trimmed)
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  if (raw.v !== LATENT_EVENTS_SCHEMA_VERSION) return null

  const kind = raw.kind
  if (kind === 'checkpoint') {
    for (const k of Object.keys(raw)) {
      if (!ALLOWED_CHECKPOINT_KEYS.has(k)) return null
    }
    if (typeof raw.ts !== 'number' || !Number.isFinite(raw.ts) || raw.ts < 0 || raw.ts > 8.64e15) return null
    if (!Number.isInteger(raw.dim) || raw.dim <= 0 || raw.dim > 4096) return null
    const dim = raw.dim
    if (opts?.dim != null && opts.dim !== dim) return null
    if (!raw.state || typeof raw.state !== 'object' || Array.isArray(raw.state)) return null
    const decohereGamma = raw.decohereGamma === undefined
      ? DEFAULT_DECOHERE_GAMMA
      : (typeof raw.decohereGamma === 'number' && Number.isFinite(raw.decohereGamma) ? round4(clamp(raw.decohereGamma, 0, 2)) : NaN)
    if (!Number.isFinite(decohereGamma)) return null
    const seedPriorB64 = typeof raw.seedPriorB64 === 'string' ? raw.seedPriorB64 : null
    if (seedPriorB64 === null || !isValidCompactVecB64(seedPriorB64, dim)) return null

    let manasPrior = null
    if (raw.manasPrior !== null && raw.manasPrior !== undefined) {
      if (typeof raw.manasPrior !== 'object' || Array.isArray(raw.manasPrior)) return null
      const fB64 = typeof raw.manasPrior.fieldB64 === 'string' ? raw.manasPrior.fieldB64 : null
      if (fB64 === null || !isValidCompactVecB64(fB64, dim)) return null
      let pCent = null
      if (raw.manasPrior.postureCentroid !== null && raw.manasPrior.postureCentroid !== undefined) {
        if (!Array.isArray(raw.manasPrior.postureCentroid) || raw.manasPrior.postureCentroid.length !== AXIS_COUNT) return null
        pCent = []
        for (let i = 0; i < AXIS_COUNT; i++) {
          const val = raw.manasPrior.postureCentroid[i]
          if (typeof val !== 'number' || !Number.isFinite(val)) return null
          pCent.push(round4(clamp(val, -POSTURE_LIMIT, POSTURE_LIMIT)))
        }
      }
      manasPrior = { fieldB64: fB64, postureCentroid: pCent }
    }

    return {
      v: LATENT_EVENTS_SCHEMA_VERSION,
      kind: 'checkpoint',
      ts: Math.trunc(raw.ts),
      dim,
      decohereGamma,
      state: sanitizeLatentState({ ...raw.state, dim }),
      seedPriorB64,
      manasPrior,
    }
  }

  if (kind === 'assistant-idle' || kind === 'proactive-sent') {
    const allow = kind === 'assistant-idle' ? ALLOWED_ASSISTANT_IDLE_KEYS : ALLOWED_PROACTIVE_SENT_KEYS
    for (const k of Object.keys(raw)) {
      if (!allow.has(k)) return null
    }
    if (typeof raw.ts !== 'number' || !Number.isFinite(raw.ts) || raw.ts < 0 || raw.ts > 8.64e15) return null
    return { v: LATENT_EVENTS_SCHEMA_VERSION, kind, ts: Math.trunc(raw.ts) }
  }

  if (kind === 'context-reinstatement') {
    for (const k of Object.keys(raw)) {
      if (!ALLOWED_REINSTATEMENT_KEYS.has(k)) return null
    }
    if (typeof raw.ts !== 'number' || !Number.isFinite(raw.ts) || raw.ts < 0 || raw.ts > 8.64e15) return null
    const dim = validDim(opts?.dim ?? LATENT_DIM)
    const nextFieldB64 = typeof raw.nextFieldB64 === 'string' ? raw.nextFieldB64 : ''
    if (!nextFieldB64 || !isValidCompactVecB64(nextFieldB64, dim)) return null
    return { v: LATENT_EVENTS_SCHEMA_VERSION, kind, ts: Math.trunc(raw.ts), nextFieldB64 }
  }

  if (kind !== 'turn') return null
  for (const k of Object.keys(raw)) {
    if (!ALLOWED_TURN_KEYS.has(k)) return null
  }
  if (typeof raw.ts !== 'number' || !Number.isFinite(raw.ts) || raw.ts < 0 || raw.ts > 8.64e15) return null
  if (!ALLOWED_ROLES.has(raw.role)) return null
  if (!Number.isInteger(raw.charLen) || raw.charLen < 0 || raw.charLen > 1_000_000) return null

  const dim = validDim(opts?.dim ?? LATENT_DIM)
  const obsVecB64 = typeof raw.obsVecB64 === 'string' ? raw.obsVecB64 : null
  const vsaVecB64 = typeof raw.vsaVecB64 === 'string' ? raw.vsaVecB64 : null
  if (obsVecB64 === null || !isValidCompactVecB64(obsVecB64, dim)) return null
  if (vsaVecB64 === null || !isValidCompactVecB64(vsaVecB64, dim)) return null

  const arrivalMs = raw.arrivalMs === undefined
    ? Math.trunc(raw.ts)
    : (typeof raw.arrivalMs === 'number' && Number.isFinite(raw.arrivalMs) && raw.arrivalMs >= 0 && raw.arrivalMs <= 8.64e15
        ? Math.trunc(raw.arrivalMs)
        : NaN)
  if (!Number.isFinite(arrivalMs)) return null

  let tzOffsetMinutes = null
  if (raw.tzOffsetMinutes !== undefined && raw.tzOffsetMinutes !== null) {
    if (typeof raw.tzOffsetMinutes !== 'number' || !Number.isFinite(raw.tzOffsetMinutes)) return null
    tzOffsetMinutes = Math.trunc(clamp(raw.tzOffsetMinutes, -840, 840))
  }

  const numField = (key, lo, hi, fb) => {
    const val = raw[key]
    if (val === undefined) return fb
    if (typeof val !== 'number' || !Number.isFinite(val)) return NaN
    return round4(clamp(val, lo, hi))
  }
  const codeDensity = numField('codeDensity', 0, 1, 0)
  const novelty = numField('novelty', 0, 1, 0.35)
  const questionDensity = numField('questionDensity', 0, 1, 0)
  const relationalCue = numField('relationalCue', 0, 1, 0)
  const longitudinalCue = numField('longitudinalCue', 0, 1, 0)
  const decohereGamma = numField('decohereGamma', 0, 2, DEFAULT_DECOHERE_GAMMA)
  if (![codeDensity, novelty, questionDensity, relationalCue, longitudinalCue, decohereGamma].every(Number.isFinite)) {
    return null
  }

  return {
    v: LATENT_EVENTS_SCHEMA_VERSION,
    kind: 'turn',
    ts: Math.trunc(raw.ts),
    arrivalMs,
    tzOffsetMinutes,
    isProactiveReply: raw.isProactiveReply === true,
    nonlinearEnabled: raw.nonlinearEnabled === true,
    decohereGamma,
    role: raw.role,
    charLen: raw.charLen,
    codeDensity,
    novelty,
    questionDensity,
    relationalCue,
    longitudinalCue,
    epBoundary: raw.epBoundary === true,
    seedHitIds: sanitizeSeedHitIds(raw.seedHitIds),
    obsVecB64,
    vsaVecB64,
  }
}

/**
 * 忠实确定性快速重放自包含脱敏事件流（预分配 Float64Array 缓冲，零原文依赖）。
 * 支持 checkpoint 水合 + 显式参数覆盖消融 + 完整流形/拓扑/双势阱推进。
 *
 * @param {Array<object>|string} events - 事件/检查点对象数组、NDJSON 字符串或字符串数组
 * @param {object} [opts]
 * @returns {{state: object, count: number, checkpoints: number, skipped: number}}
 */
export function replayLatentEvents(events, opts = {}) {
  const dim = validDim(opts?.dim ?? opts?.initialState?.dim ?? LATENT_DIM)
  const fieldAlpha = clamp(finiteOr(opts?.fieldAlpha, 0.35), 0.05, 0.9)
  const manasPull = clamp(finiteOr(opts?.manasPull, 0.06), 0, 0.5)
  const postureRate = clamp(finiteOr(opts?.postureRate, 0.22), 0.02, 0.8)
  const alphaMObs = clamp(finiteOr(opts?.alphaMObs, DEFAULT_ALPHA_M_OBS), 0.005, 0.25)
  const burstWindowSec = Math.max(1, finiteOr(opts?.burstWindowSec, DEFAULT_BURST_WINDOW_SEC))
  const burstCharRef = Math.max(10, finiteOr(opts?.burstCharRef, DEFAULT_BURST_CHAR_REF))
  const tauFast = Math.max(0.5, finiteOr(opts?.tauFastHours, TAU_FAST_HOURS))
  const tauManas = Math.max(1, finiteOr(opts?.tauManasHours, TAU_MANAS_HOURS))
  const tauSlow = Math.max(24, finiteOr(opts?.tauSlowHours, TAU_SLOW_HOURS))
  const slowPullBase = clamp(finiteOr(opts?.slowAnchorPull, 0.002), 0, 0.25)
  const slerpMaxRad = finiteOr(opts?.slerpMaxRad, DEFAULT_SLERP_MAX_RAD)
  const lyapMaxRad = finiteOr(opts?.lyapunovMaxRad, DEFAULT_LYAPUNOV_MAX_RAD)
  const burstMode = opts?.burstMode === 'fixed' ? 'fixed' : 'charNormCap'
  const ignoreCheckpoints = opts?.ignoreCheckpoints === true
  const hasGammaOverride = typeof opts?.decohereGamma === 'number' && Number.isFinite(opts.decohereGamma)
  const gammaOverride = hasGammaOverride ? clamp(opts.decohereGamma, 0, 2) : DEFAULT_DECOHERE_GAMMA
  const hasSeedOverride = opts?.seedPriorField !== undefined
  const seedOverride = (isVectorLike(opts?.seedPriorField) && opts.seedPriorField.length === dim && !isZeroVector(opts.seedPriorField))
    ? normalizeVector(opts.seedPriorField, dim)
    : null
  const hasManasOverride = opts?.manasPrior !== undefined
  const parseManasObj = (mp) => {
    if (!mp || typeof mp !== 'object') return { field: null, posture: null }
    const field = (isVectorLike(mp.fieldCentroid) && mp.fieldCentroid.length === dim && !isZeroVector(mp.fieldCentroid))
      ? normalizeVector(mp.fieldCentroid, dim)
      : null
    const posture = (isVectorLike(mp.postureCentroid) && mp.postureCentroid.length === AXIS_COUNT)
      ? mp.postureCentroid
      : null
    return { field, posture }
  }

  let cur = opts?.initialState
    ? sanitizeLatentState(opts.initialState)
    : createInitialLatentState({ dim, updatedAt: 0 })
  let activeSeedPrior = hasSeedOverride ? seedOverride : null
  let activeManas = hasManasOverride ? parseManasObj(opts.manasPrior) : { field: null, posture: null }

  // 预分配复用缓冲区减少重放 GC 压力
  const obsBuf = new Float64Array(dim)
  const vsaBuf = new Float64Array(dim)
  const blendBuf = new Float64Array(dim)

  let items
  if (typeof events === 'string') {
    items = events.split(/\r?\n/).filter((ln) => ln.trim())
  } else if (Array.isArray(events)) {
    items = events
  } else {
    return { state: cur, count: 0, checkpoints: 0, skipped: 0 }
  }

  let count = 0
  let checkpoints = 0
  let skipped = 0

  for (let idx = 0; idx < items.length; idx++) {
    const raw = items[idx]
    let line = null
    if (typeof raw === 'string') {
      line = raw
    } else {
      try { line = serializeLatentEvent(raw) } catch { line = null }
    }
    const evt = line !== null ? parseLatentEventLine(line, { dim }) : null
    if (!evt) {
      skipped++
      continue
    }

    if (evt.kind === 'checkpoint') {
      if (!ignoreCheckpoints) {
        cur = sanitizeLatentState(evt.state)
        if (!hasSeedOverride) {
          activeSeedPrior = evt.seedPriorB64
            ? normalizeVector(decodeCompactUnitVector(evt.seedPriorB64, dim), dim)
            : null
        }
        if (!hasManasOverride) {
          const field = evt.manasPrior?.fieldB64
            ? normalizeVector(decodeCompactUnitVector(evt.manasPrior.fieldB64, dim), dim)
            : null
          const posture = evt.manasPrior?.postureCentroid ?? null
          activeManas = { field, posture }
        }
      }
      checkpoints++
      continue
    }

    if (evt.kind === 'assistant-idle') {
      cur = { ...cur, topology: markTopologyAssistantIdle(cur.topology, evt.ts) }
      count++
      continue
    }

    if (evt.kind === 'proactive-sent') {
      cur = { ...cur, topology: markTopologyProactiveSent(cur.topology, evt.ts) }
      count++
      continue
    }

    if (evt.kind === 'context-reinstatement') {
      const dec = decodeCompactUnitVector(evt.nextFieldB64, dim, obsBuf)
      if (!dec) {
        skipped++
        continue
      }
      cur = { ...cur, field: normalizeVector(dec, dim) }
      count++
      continue
    }

    const prevMs = parseTsMs(cur.updatedAt)
    const isOutOfOrder = cur.turnCount > 0 && Number.isFinite(prevMs) && prevMs > 0 && evt.ts < prevMs
    const dtHours = Number.isFinite(prevMs) && prevMs > 0 && !isOutOfOrder
      ? round4(clamp((evt.ts - prevMs) / 3_600_000, 0, 720))
      : 0
    const nextUpdatedMs = isOutOfOrder ? prevMs : evt.ts
    const hasObs = evt.obsVecB64 ? decodeCompactUnitVector(evt.obsVecB64, dim, obsBuf) !== null : false
    const hasText = hasObs && evt.charLen > 0
    const effGamma = hasGammaOverride ? gammaOverride : evt.decohereGamma

    // Predict（与 stepLatentState 同源 decohereField + 同源 gamma0）
    const uPred = (!isZeroVector(cur.field) && !isZeroVector(cur.manasField) && dtHours > 0)
      ? decohereField(cur.field, cur.manasField, dtHours, effGamma, dim, tauFast || DEFAULT_DECOHERE_TAU_HOURS)
      : cur.field
    const mPred = (!isZeroVector(cur.manasField) && !isZeroVector(cur.slowField) && dtHours > 0)
      ? decohereField(cur.manasField, cur.slowField, dtHours, 1.0, dim, tauManas)
      : cur.manasField

    // Update u_t using preallocated blendBuf
    blendBuf.fill(0)
    const uPredZero = isZeroVector(uPred)
    if (!uPredZero) {
      const wu = hasText ? 1 - fieldAlpha : 0.95
      for (let i = 0; i < dim; i++) blendBuf[i] += wu * uPred[i]
    }
    if (hasText) {
      const adaptiveAlpha = fieldAlpha * (0.8 + 0.4 * evt.novelty)
      for (let i = 0; i < dim; i++) blendBuf[i] += adaptiveAlpha * obsBuf[i]
    }
    if (activeManas.field) {
      for (let i = 0; i < dim; i++) blendBuf[i] += manasPull * activeManas.field[i]
    } else if (manasPull > 0 && activeSeedPrior) {
      const wp = hasText ? 0.06 : 0.12
      for (let i = 0; i < dim; i++) blendBuf[i] += wp * activeSeedPrior[i]
    }
    const rawNextField = isZeroVector(blendBuf) ? zeroVector(dim) : normalizeVector(blendBuf, dim)
    const nextField = (!uPredZero && !isZeroVector(rawNextField))
      ? normalizeVector(slerpClamp(uPred, rawNextField, slerpMaxRad), dim)
      : normalizeVector(rawNextField, dim)

    // Update vsaField using compact lossless vsaVecB64
    let nextVsaField = cur.vsaField
    if (evt.vsaVecB64 && decodeCompactUnitVector(evt.vsaVecB64, dim, vsaBuf) !== null) {
      const vsaEntries = []
      if (!isZeroVector(cur.vsaField)) vsaEntries.push({ vector: cur.vsaField, weight: 1 - fieldAlpha })
      vsaEntries.push({ vector: vsaBuf, weight: fieldAlpha })
      const rawVsa = blendUnitVectors(vsaEntries, dim)
      nextVsaField = (!isZeroVector(cur.vsaField) && !isZeroVector(rawVsa))
        ? normalizeVector(slerpClamp(cur.vsaField, rawVsa, slerpMaxRad), dim)
        : normalizeVector(rawVsa, dim)
    } else if (!isZeroVector(cur.vsaField)) {
      nextVsaField = normalizeVector(cur.vsaField, dim)
    }

    // Update m_t with charNormCap (fixed window-start timestamp matching manifold.js)
    const burstExpired = cur.turnCount === 0
      || cur.burstWindowStartMs === 0
      || evt.ts < cur.burstWindowStartMs
      || (evt.ts - cur.burstWindowStartMs) >= burstWindowSec * 1000
    const prevBurstUsed = burstExpired ? 0 : cur.burstAlphaUsed
    let nextBurstWindowStartMs = burstExpired ? (evt.ts > 0 ? Math.trunc(evt.ts) : 0) : cur.burstWindowStartMs
    let effAlphaM = 0
    let nextBurstUsed = prevBurstUsed
    let nextManasField = mPred
    if (hasText && !isZeroVector(nextField)) {
      if (burstMode === 'fixed') {
        effAlphaM = alphaMObs
        nextBurstUsed = 0
        nextBurstWindowStartMs = 0
      } else {
        const remain = Math.max(0, alphaMObs - prevBurstUsed)
        const sub = 1 - Math.pow(1 - alphaMObs, clamp(evt.charLen / burstCharRef, 0.15, 1.0))
        effAlphaM = Math.min(remain, sub)
        nextBurstUsed = round6(prevBurstUsed + effAlphaM)
      }
      nextManasField = isZeroVector(mPred)
        ? nextField
        : (effAlphaM > 0
            ? normalizeVector(blendUnitVectors([
                { vector: mPred, weight: 1 - effAlphaM },
                { vector: nextField, weight: effAlphaM },
              ], dim), dim)
            : mPred)
    }

    // Update c_t with warmup30 exact anchor
    const alphaC = dtHours > 0 ? 1 - Math.exp(-dtHours / tauSlow) : 0
    const slowPull = dtHours > 0 ? slowPullBase * Math.min(1, dtHours) : 0
    const nextWarmupCount = cur.warmupCount + (hasText ? 1 : 0)
    let nextWarmupAnchorField = cur.warmupAnchorField ?? null
    let anchorSeed = null
    if (activeSeedPrior) {
      anchorSeed = activeSeedPrior
    } else if (nextWarmupAnchorField && !isZeroVector(nextWarmupAnchorField)) {
      anchorSeed = nextWarmupAnchorField
    }

    let rawNextSlow = cur.slowField
    if (isZeroVector(cur.slowField)) {
      rawNextSlow = nextManasField
    } else if (!anchorSeed && cur.turnCount < DEFAULT_WARMUP_TURNS && nextWarmupCount <= DEFAULT_WARMUP_TURNS && hasText && !isZeroVector(nextManasField)) {
      const wNew = Math.max(alphaC, 1 / nextWarmupCount)
      rawNextSlow = blendUnitVectors([
        { vector: cur.slowField, weight: Math.max(0, 1 - wNew) },
        { vector: nextManasField, weight: wNew },
      ], dim)
    } else {
      const slowEntries = []
      if (!isZeroVector(cur.slowField)) slowEntries.push({ vector: cur.slowField, weight: Math.max(0, 1 - alphaC - slowPull) })
      if (!isZeroVector(nextManasField)) slowEntries.push({ vector: nextManasField, weight: alphaC })
      if (anchorSeed && !isZeroVector(anchorSeed) && slowPull > 0) slowEntries.push({ vector: anchorSeed, weight: slowPull })
      rawNextSlow = slowEntries.length ? blendUnitVectors(slowEntries, dim) : cur.slowField
    }

    if (!activeSeedPrior && !nextWarmupAnchorField && nextWarmupCount >= DEFAULT_WARMUP_TURNS && !isZeroVector(rawNextSlow)) {
      nextWarmupAnchorField = normalizeVector(rawNextSlow, dim)
      anchorSeed = nextWarmupAnchorField
    }
    const nextSlowField = !isZeroVector(rawNextSlow)
      ? ((anchorSeed && !isZeroVector(anchorSeed))
          ? normalizeVector(lyapunovClamp(rawNextSlow, anchorSeed, lyapMaxRad), dim)
          : normalizeVector(rawNextSlow, dim))
      : cur.slowField

    // Posture & dispersion（严守 finiteOr 防 Infinity 泄漏）
    const lengthRatio = round4(clamp(evt.charLen / 180, 0, 2))
    const silenceFactor = clamp(Math.log1p(dtHours) / Math.log1p(48), 0, 1)
    const impulses = [
      0.5 * (lengthRatio - 0.65) + 0.55 * evt.relationalCue - 0.45 * evt.codeDensity,
      0.65 * evt.questionDensity + 0.35 * (lengthRatio > 0.3 ? 0.3 : -0.3) - 0.65 * silenceFactor,
      0.85 * evt.relationalCue - 0.75 * evt.codeDensity,
      0.8 * evt.longitudinalCue + 0.35 * silenceFactor - 0.35 * evt.questionDensity,
      0.45 * (0.4 - evt.novelty) + 0.25 * evt.relationalCue - 0.3 * evt.codeDensity,
      0.65 * (lengthRatio - 0.75) + 0.3 * evt.relationalCue - 0.4 * evt.codeDensity,
    ]
    const nextPosture = new Array(AXIS_COUNT)
    const nextDispersion = new Array(AXIS_COUNT).fill(DEFAULT_SIGMA)
    const lambda = 0.28
    for (let i = 0; i < AXIS_COUNT; i++) {
      const pOld = clamp(cur.posture[i], -POSTURE_LIMIT, POSTURE_LIMIT)
      const eta = Math.atanh(pOld)
      const targetPrior = activeManas.posture
        ? Math.atanh(clamp(finiteOr(activeManas.posture[i], 0), -POSTURE_LIMIT, POSTURE_LIMIT))
        : 0
      const etaNext = 0.94 * eta + postureRate * impulses[i] + manasPull * (targetPrior - eta)
      const pNew = round4(clamp(Math.tanh(clamp(etaNext, -6, 6)), -POSTURE_LIMIT, POSTURE_LIMIT))
      nextPosture[i] = pNew
      const dp = pNew - pOld
      const sOld = cur.dispersion[i]
      const instantSpread = Math.sqrt(0.55 * evt.novelty * evt.novelty + 0.45 * Math.min(1, dp * dp * 4) + 0.03)
      const sNewSq = (1 - lambda) * sOld * sOld + lambda * instantSpread * instantSpread
      nextDispersion[i] = round4(clamp(Math.sqrt(Math.max(0, sNewSq)), SIGMA_MIN, SIGMA_MAX))
    }

    const obsMeasurements = extractObserverMeasurements({
      relationalCue: evt.relationalCue,
      codeDensity: evt.codeDensity,
      lengthRatio,
      questionDensity: evt.questionDensity,
      longitudinalCue: evt.longitudinalCue,
      silenceHours: dtHours,
    })
    const nextObserver = stepKalmanObserver(cur.observer, obsMeasurements, dtHours)

    // Topology & Double-Well 忠实重放
    const nextTopology = stepTopologyOnUserTurn(cur.topology, {
      nowMs: evt.arrivalMs,
      textLength: evt.charLen,
      isProactiveReply: evt.isProactiveReply,
      tzOffsetMinutes: evt.tzOffsetMinutes ?? undefined,
    })
    let nextDoubleWell = cur.doubleWell
    const runNonlinear = typeof opts?.replayNonlinear === 'boolean'
      ? opts.replayNonlinear
      : evt.nonlinearEnabled
    if (runNonlinear) {
      const welfordReady = nextTopology.welfordLogL.n >= 8
      nextDoubleWell = stepDoubleWell(cur.doubleWell, {
        nowMs: evt.arrivalMs,
        tzOffsetMinutes: evt.tzOffsetMinutes ?? undefined,
        epDepth: nextTopology.epDepth,
        distinctEpDays: nextTopology.distinctEpDays,
        initiationEma: nextTopology.initiationEma,
        zWithdraw: nextTopology.lastWithdrawZ,
        zOpen: nextTopology.lastOpenZ,
        welfordReady,
        codeDensity: evt.codeDensity,
      })
    }

    cur = {
      version: LATENT_SCHEMA_VERSION,
      dim,
      turnCount: cur.turnCount + 1,
      updatedAt: toIsoTimestamp(nextUpdatedMs),
      field: nextField,
      manasField: nextManasField,
      slowField: nextSlowField,
      vsaField: nextVsaField,
      posture: nextPosture,
      dispersion: nextDispersion,
      observer: nextObserver,
      topology: nextTopology,
      doubleWell: nextDoubleWell,
      burstAlphaUsed: nextBurstUsed,
      burstWindowStartMs: nextBurstWindowStartMs,
      warmupCount: nextWarmupCount,
      ...(nextWarmupAnchorField ? { warmupAnchorField: nextWarmupAnchorField } : {}),
    }
    count++
  }

  return { state: cur, count, checkpoints, skipped }
}
