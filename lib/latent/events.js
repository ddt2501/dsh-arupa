/**
 * V3.0-A2a 脱敏行为事件日志与确定性快速重放引擎（latent-events.ndjson · 零原文 / 零 node:* / 零外部依赖）。
 *
 * 隐私铁律：
 *   - 绝不保存任何原始聊天文本、提示词、回复或敏感标签；
 *   - 仅记录标量信号、离散事件元信息、不透明种子 ID 与 128B 1-bit 量化签名（Base64）；
 *   - parseLatentEventLine 显式拒收任何含 text/content/message/prompt/reply 原文字段的记录。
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
  bytesToBase64,
  base64ToBytes,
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
import { quantizeField1Bit } from './reinstatement.js'
import { DEFAULT_SLERP_MAX_RAD, DEFAULT_LYAPUNOV_MAX_RAD, slerpClamp, lyapunovClamp } from './vsa.js'
import { extractObserverMeasurements, stepKalmanObserver } from './kalman.js'

export const LATENT_EVENTS_SCHEMA_VERSION = 1

const AXIS_COUNT = POSTURE_AXES.length
const MAX_SEED_HIT_IDS = 4
const SAFE_SEED_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const ALLOWED_EVENT_KEYS = new Set([
  'v', 'ts', 'role', 'charLen', 'codeDensity', 'novelty', 'questionDensity',
  'relationalCue', 'longitudinalCue', 'epBoundary', 'seedHitIds', 'obsSigB64', 'vsaSigB64',
])
const ALLOWED_ROLES = new Set(['user', 'system'])
const MAX_B64_LEN = 1024

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const round4 = (x) => {
  const r = Math.round(x * 10000) / 10000
  return r === 0 ? 0 : r
}
const round6 = (x) => {
  const r = Math.round(x * 1_000_000) / 1_000_000
  return r === 0 ? 0 : r
}
const finiteOr = (v, fb) => {
  const n = Number(v)
  return typeof v === 'number' && Number.isFinite(n) ? n : fb
}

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

function isValidSigB64(str, expectedBytes) {
  if (str === '') return true
  if (typeof str !== 'string' || str.length > MAX_B64_LEN) return false
  const bytes = base64ToBytes(str)
  return Boolean(bytes && bytes.byteLength === expectedBytes)
}

/**
 * 将单轮潜态步进结果编码为严格零原文的脱敏行为事件对象。
 *
 * @param {object} turnMeta - { ts?, role?, epBoundary? }
 * @param {object} stepResult - stepLatentState 返回值 { state, signals }
 * @param {object} [opts] - { vsaObs?, dim? }
 * @returns {object}
 */
export function createLatentEvent(turnMeta = {}, stepResult = {}, opts = {}) {
  const signals = stepResult?.signals ?? {}
  const st = stepResult?.state ?? {}
  const dim = validDim(opts?.dim ?? st?.dim ?? LATENT_DIM)

  const parsedTs = parseTsMs(turnMeta?.ts ?? st?.updatedAt ?? Date.now())
  const ts = Number.isFinite(parsedTs) ? Math.trunc(parsedTs) : Date.now()
  const role = ALLOWED_ROLES.has(turnMeta?.role) ? turnMeta.role : 'user'
  const charLen = Number.isInteger(signals.textLength) && signals.textLength >= 0
    ? Math.min(signals.textLength, 1_000_000)
    : Math.max(0, Math.min(1_000_000, Math.floor(finiteOr(turnMeta?.charLen, 0))))

  let obsSigB64 = ''
  if (signals.textVector && signals.textVector.length === dim && !isZeroVector(signals.textVector)) {
    const q = quantizeField1Bit(signals.textVector, dim)
    if (q) obsSigB64 = bytesToBase64(q)
  }

  let vsaSigB64 = ''
  const vsaVec = opts?.vsaObs
  if (vsaVec && vsaVec.length === dim && !isZeroVector(vsaVec)) {
    const qv = quantizeField1Bit(vsaVec, dim)
    if (qv) vsaSigB64 = bytesToBase64(qv)
  }

  const seedHitIds = sanitizeSeedHitIds(turnMeta?.seedHitIds ?? signals.illuminatedSeeds)

  return {
    v: LATENT_EVENTS_SCHEMA_VERSION,
    ts,
    role,
    charLen,
    codeDensity: round4(clamp(finiteOr(signals.codeDensity, 0), 0, 1)),
    novelty: round4(clamp(finiteOr(signals.novelty, 0.35), 0, 1)),
    questionDensity: round4(clamp(finiteOr(signals.questionDensity, 0), 0, 1)),
    relationalCue: round4(clamp(finiteOr(signals.relationalCue, 0), 0, 1)),
    longitudinalCue: round4(clamp(finiteOr(signals.longitudinalCue, 0), 0, 1)),
    epBoundary: turnMeta?.epBoundary === true,
    seedHitIds,
    obsSigB64,
    vsaSigB64,
  }
}

/** 序列化单条脱敏事件为单行 NDJSON（不含尾随换行符）。 */
export function serializeLatentEvent(evt) {
  return JSON.stringify(evt)
}

/**
 * 严格解析与校验单行脱敏 NDJSON 事件。
 * 拒绝非法 JSON、错误版本、越界字段、非法 Base64 或任何原文字段。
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
  for (const k of Object.keys(raw)) {
    if (!ALLOWED_EVENT_KEYS.has(k)) return null
  }
  if (typeof raw.ts !== 'number' || !Number.isFinite(raw.ts) || raw.ts < 0 || raw.ts > 8.64e15) return null
  if (!ALLOWED_ROLES.has(raw.role)) return null
  if (!Number.isInteger(raw.charLen) || raw.charLen < 0 || raw.charLen > 1_000_000) return null

  const dim = validDim(opts?.dim ?? LATENT_DIM)
  const expectedBytes = dim >>> 3
  const obsSigB64 = typeof raw.obsSigB64 === 'string' ? raw.obsSigB64 : null
  const vsaSigB64 = typeof raw.vsaSigB64 === 'string' ? raw.vsaSigB64 : null
  if (obsSigB64 === null || !isValidSigB64(obsSigB64, expectedBytes)) return null
  if (vsaSigB64 === null || !isValidSigB64(vsaSigB64, expectedBytes)) return null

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
  if (![codeDensity, novelty, questionDensity, relationalCue, longitudinalCue].every(Number.isFinite)) {
    return null
  }

  return {
    v: LATENT_EVENTS_SCHEMA_VERSION,
    ts: Math.trunc(raw.ts),
    role: raw.role,
    charLen: raw.charLen,
    codeDensity,
    novelty,
    questionDensity,
    relationalCue,
    longitudinalCue,
    epBoundary: raw.epBoundary === true,
    seedHitIds: sanitizeSeedHitIds(raw.seedHitIds),
    obsSigB64,
    vsaSigB64,
  }
}

/**
 * 确定性快速重放脱敏事件流（预分配 Float64Array 缓冲，零原文依赖）。
 *
 * @param {Array<object>|string} events - 事件对象数组、NDJSON 字符串或字符串数组
 * @param {object} [opts]
 * @returns {{state: object, count: number, skipped: number}}
 */
export function replayLatentEvents(events, opts = {}) {
  const dim = validDim(opts?.dim ?? opts?.initialState?.dim ?? LATENT_DIM)
  const expectedBytes = dim >>> 3
  const fieldAlpha = clamp(finiteOr(opts?.fieldAlpha, 0.35), 0.05, 0.9)
  const manasPull = clamp(finiteOr(opts?.manasPull, 0.06), 0, 0.5)
  const postureRate = clamp(finiteOr(opts?.postureRate, 0.22), 0.02, 0.8)
  const alphaMObs = clamp(finiteOr(opts?.alphaMObs, DEFAULT_ALPHA_M_OBS), 0.005, 0.25)
  const burstWindowSec = Math.max(1, finiteOr(opts?.burstWindowSec, DEFAULT_BURST_WINDOW_SEC))
  const burstCharRef = Math.max(10, finiteOr(opts?.burstCharRef, DEFAULT_BURST_CHAR_REF))
  const tauFast = Math.max(0.5, finiteOr(opts?.tauFastHours, TAU_FAST_HOURS))
  const tauManas = Math.max(1, finiteOr(opts?.tauManasHours, TAU_MANAS_HOURS))
  const tauSlow = Math.max(24, finiteOr(opts?.tauSlowHours, TAU_SLOW_HOURS))
  const decohereGamma = clamp(finiteOr(opts?.decohereGamma, DEFAULT_DECOHERE_GAMMA), 0, 2)
  const slowPullBase = clamp(finiteOr(opts?.slowAnchorPull, 0.002), 0, 0.25)
  const slerpMaxRad = finiteOr(opts?.slerpMaxRad, DEFAULT_SLERP_MAX_RAD)
  const lyapMaxRad = finiteOr(opts?.lyapunovMaxRad, DEFAULT_LYAPUNOV_MAX_RAD)
  const seedPriorField = (opts?.seedPriorField && opts.seedPriorField.length === dim && !isZeroVector(opts.seedPriorField))
    ? normalizeVector(opts.seedPriorField, dim)
    : null
  const priorField = (isVectorLike(opts?.manasPrior?.fieldCentroid) && opts.manasPrior.fieldCentroid.length === dim && !isZeroVector(opts.manasPrior.fieldCentroid))
    ? normalizeVector(opts.manasPrior.fieldCentroid, dim)
    : null
  const priorPosture = (isVectorLike(opts?.manasPrior?.postureCentroid) && opts.manasPrior.postureCentroid.length === AXIS_COUNT)
    ? opts.manasPrior.postureCentroid
    : null
  const burstMode = opts?.burstMode === 'fixed' ? 'fixed' : 'charNormCap'

  const state = opts?.initialState
    ? sanitizeLatentState(opts.initialState)
    : createInitialLatentState({ dim, updatedAt: 0 })

  // 预分配复用缓冲区减少重放 GC 压力
  const obsBuf = new Float64Array(dim)
  const blendBuf = new Float64Array(dim)
  const scaleInv = 1 / Math.sqrt(dim)

  const decodeInto = (b64, target) => {
    if (!b64) return false
    const bytes = base64ToBytes(b64)
    if (!bytes || bytes.byteLength !== expectedBytes) return false
    for (let i = 0; i < dim; i++) {
      target[i] = ((bytes[i >>> 3] >> (i & 7)) & 1) ? scaleInv : -scaleInv
    }
    return true
  }

  let items
  if (typeof events === 'string') {
    items = events.split(/\r?\n/).filter((ln) => ln.trim())
  } else if (Array.isArray(events)) {
    items = events
  } else {
    return { state, count: 0, skipped: 0 }
  }

  let cur = state
  let count = 0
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

    const prevMs = parseTsMs(cur.updatedAt)
    const isOutOfOrder = Number.isFinite(prevMs) && prevMs > 0 && evt.ts < prevMs
    const dtHours = Number.isFinite(prevMs) && prevMs > 0 && !isOutOfOrder
      ? round4(clamp((evt.ts - prevMs) / 3_600_000, 0, 720))
      : 0
    const nextUpdatedMs = isOutOfOrder ? prevMs : evt.ts
    const hasObs = decodeInto(evt.obsSigB64, obsBuf)
    const hasText = hasObs && evt.charLen > 0

    // Predict
    const uPred = (!isZeroVector(cur.field) && !isZeroVector(cur.manasField) && dtHours > 0)
      ? decohereField(cur.field, cur.manasField, dtHours, decohereGamma, dim, tauFast)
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
    if (priorField) {
      for (let i = 0; i < dim; i++) blendBuf[i] += manasPull * priorField[i]
    } else if (manasPull > 0 && seedPriorField) {
      const wp = hasText ? 0.06 : 0.12
      for (let i = 0; i < dim; i++) blendBuf[i] += wp * seedPriorField[i]
    }
    const rawNextField = isZeroVector(blendBuf) ? zeroVector(dim) : normalizeVector(blendBuf, dim)
    const nextField = (!uPredZero && !isZeroVector(rawNextField))
      ? normalizeVector(slerpClamp(uPred, rawNextField, slerpMaxRad), dim)
      : normalizeVector(rawNextField, dim)

    // Update vsaField if signature present
    let nextVsaField = cur.vsaField
    if (decodeInto(evt.vsaSigB64, obsBuf)) {
      const vsaEntries = []
      if (!isZeroVector(cur.vsaField)) vsaEntries.push({ vector: cur.vsaField, weight: 1 - fieldAlpha })
      vsaEntries.push({ vector: obsBuf, weight: fieldAlpha })
      const rawVsa = blendUnitVectors(vsaEntries, dim)
      nextVsaField = (!isZeroVector(cur.vsaField) && !isZeroVector(rawVsa))
        ? normalizeVector(slerpClamp(cur.vsaField, rawVsa, slerpMaxRad), dim)
        : normalizeVector(rawVsa, dim)
    }

    // Update m_t with charNormCap (fixed window-start timestamp matching manifold.js)
    const burstExpired = cur.turnCount === 0
      || cur.burstWindowStartMs === 0
      || nextUpdatedMs < cur.burstWindowStartMs
      || (nextUpdatedMs - cur.burstWindowStartMs) >= burstWindowSec * 1000
    const prevBurstUsed = burstExpired ? 0 : cur.burstAlphaUsed
    let nextBurstWindowStartMs = burstExpired ? (nextUpdatedMs > 0 ? Math.trunc(nextUpdatedMs) : 0) : cur.burstWindowStartMs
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

    // Update c_t with warmup30 exact anchor (guarded against overwriting mature legacy slowField)
    const alphaC = dtHours > 0 ? 1 - Math.exp(-dtHours / tauSlow) : 0
    const slowPull = dtHours > 0 ? slowPullBase * Math.min(1, dtHours) : 0
    const nextWarmupCount = cur.warmupCount + (hasText ? 1 : 0)
    let nextWarmupAnchorField = cur.warmupAnchorField ?? null
    let anchorSeed = null
    if (seedPriorField) {
      anchorSeed = seedPriorField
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

    if (!seedPriorField && !nextWarmupAnchorField && nextWarmupCount >= DEFAULT_WARMUP_TURNS && !isZeroVector(rawNextSlow)) {
      nextWarmupAnchorField = normalizeVector(rawNextSlow, dim)
      anchorSeed = nextWarmupAnchorField
    }
    const nextSlowField = !isZeroVector(rawNextSlow)
      ? ((anchorSeed && !isZeroVector(anchorSeed))
          ? normalizeVector(lyapunovClamp(rawNextSlow, anchorSeed, lyapMaxRad), dim)
          : normalizeVector(rawNextSlow, dim))
      : cur.slowField

    // Posture & dispersion (aligned round4 lengthRatio & optional manasPrior)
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
      const targetPrior = priorPosture ? Math.atanh(clamp(Number(priorPosture[i]) || 0, -POSTURE_LIMIT, POSTURE_LIMIT)) : 0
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
      topology: cur.topology,
      doubleWell: cur.doubleWell,
      burstAlphaUsed: nextBurstUsed,
      burstWindowStartMs: nextBurstWindowStartMs,
      warmupCount: nextWarmupCount,
      ...(nextWarmupAnchorField ? { warmupAnchorField: nextWarmupAnchorField } : {}),
    }
    count++
  }

  return { state: cur, count, skipped }
}
