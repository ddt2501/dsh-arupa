/**
 * V2.3 M2 情境重现内核（TCM / CMR · 128B 1-bit 符号量化 · 零 GPU / 零 LLM / 零 node:*）。
 *
 * 依据 Charikar (2002) 随机超平面符号量化与 Howard & Kahana (2002) 时间情境模型：
 *   - 编码：将写入时刻的快态 u ∈ S^(D-1) 逐维量化为 1024-bit（128 字节）符号指纹 s = sign(u)；
 *     在高斯近似下重建余弦 E[cos(u, u_hat)] = sqrt(2/π) ≈ 0.7979；
 *   - 重现：仅当召回历史事实同时满足相关度门限（sim ≥ 0.55）、最小龄期（≥ 48h）
 *     与冷却期（2 轮），才以 slerpClamp 沿测地线向重建情境微调快态 u_t（θ_max = 0.12 rad），
 *     绝不改动中态 m_t、慢态 c_t 或向 LLM 注入任何分数/标签。
 */

import {
  LATENT_DIM,
  validDim,
  isVectorLike,
  fnv1a32,
  isZeroVector,
  normalizeVector,
  cosineSimilarity,
} from './vector.js'
import { slerpClamp } from './vsa.js'

export const CONTEXT_SIG_BITS = LATENT_DIM
export const CONTEXT_SIG_BYTES = LATENT_DIM >>> 3
export const REINSTATEMENT_MIN_SIM = 0.55
export const REINSTATEMENT_MIN_AGE_HOURS = 48
export const REINSTATEMENT_MAX_RAD = 0.12
export const REINSTATEMENT_COOLDOWN_TURNS = 2

const HOUR_MS = 3_600_000
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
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

// 256 项字节汉明权重查找表（零循环位统计）
const POPCOUNT = new Uint8Array(256)
for (let i = 1; i < 256; i++) {
  POPCOUNT[i] = POPCOUNT[i >> 1] + (i & 1)
}

function strictFinite(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function resolveExactDim(dim) {
  if (!Number.isInteger(dim) || dim <= 0 || dim > 4096 || (dim & 7) !== 0) return 0
  return validDim(dim)
}

function asExactByteView(rawBytes, expectedBytes) {
  if (!(rawBytes instanceof Uint8Array)) return null
  if (rawBytes.byteLength !== expectedBytes) return null
  return new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength)
}

function parseCreatedMs(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : NaN
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : NaN
  }
  return NaN
}

/**
 * 将 D 维单位快态场逐维量化为 D/8 字节（默认 128B）1-bit 符号指纹。
 * 对精确为 0 的分量用确定性哈希奇偶打破平局，避免稀疏零分量系统性偏置。
 *
 * @param {number[]|ArrayBufferView} field
 * @param {number} [dim=1024]
 * @returns {Uint8Array|null}
 */
export function quantizeField1Bit(field, dim = LATENT_DIM) {
  const d = resolveExactDim(dim)
  if (!d) return null
  if (!isVectorLike(field) || field.length !== d || isZeroVector(field)) return null
  const bytes = new Uint8Array(d >>> 3)
  for (let i = 0; i < d; i++) {
    const v = Number(field[i])
    const bit = Number.isFinite(v) && (v > 0 || (v === 0 && (fnv1a32(String(i)) & 1) === 1))
    if (bit) bytes[i >>> 3] |= (1 << (i & 7))
  }
  return bytes
}

/**
 * 将 D/8 字节 1-bit 符号指纹反量化为严格单位 L2 范数的 D 维向量（±1/√D）。
 *
 * @param {ArrayBufferView} rawBytes
 * @param {number} [dim=1024]
 * @returns {number[]|null}
 */
export function dequantizeField1Bit(rawBytes, dim = LATENT_DIM) {
  const d = resolveExactDim(dim)
  if (!d) return null
  const u8 = asExactByteView(rawBytes, d >>> 3)
  if (!u8) return null
  const scale = 1 / Math.sqrt(d)
  const out = new Array(d)
  for (let i = 0; i < d; i++) {
    out[i] = ((u8[i >>> 3] >> (i & 7)) & 1) ? scale : -scale
  }
  return out
}

/**
 * 基于汉明距离计算两枚 1-bit 情境指纹的精确余弦相似度 1 - 2·d_H/D ∈ [-1, +1]。
 *
 * @param {ArrayBufferView} sigA
 * @param {ArrayBufferView} sigB
 * @param {number} [dim=1024]
 * @returns {number|null}
 */
export function hammingCosine1Bit(sigA, sigB, dim = LATENT_DIM) {
  const d = resolveExactDim(dim)
  if (!d) return null
  const expected = d >>> 3
  const a = asExactByteView(sigA, expected)
  const b = asExactByteView(sigB, expected)
  if (!a || !b) return null
  let diffBits = 0
  for (let i = 0; i < expected; i++) {
    diffBits += POPCOUNT[a[i] ^ b[i]]
  }
  return round6(1 - (2 * diffBits) / d)
}

/**
 * 计算一次有界 TCM 情境重现步进（纯函数、不可变）。
 *
 * @param {number[]|ArrayBufferView} currentField - 当前快态 u_t
 * @param {Array<{id:number, sim:number, created_at?:string|number, createdAt?:string|number, ctxSig:ArrayBufferView}>} candidates
 * @param {object} [opts]
 * @returns {{
 *   applied: boolean,
 *   nextField: number[]|ArrayBufferView,
 *   triggeredIds: number[],
 *   angularShiftRad: number,
 *   maxSim: number,
 *   targetCos: number
 * }}
 */
export function computeReinstatementStep(currentField, candidates, opts = {}) {
  const rawDim = opts.dim !== undefined
    ? opts.dim
    : (isVectorLike(currentField) && currentField.length > 0 ? currentField.length : LATENT_DIM)
  const d = resolveExactDim(rawDim)
  const diagnostics = {
    blockedBySim: 0,
    blockedByAge: 0,
    blockedByCooldown: 0,
    blockedByInvalidSig: 0,
    eligible: 0,
  }
  const noOp = (field) => ({
    applied: false,
    nextField: field,
    triggeredIds: [],
    angularShiftRad: 0,
    maxSim: 0,
    targetCos: 0,
    diagnostics,
  })
  if (!d || !isVectorLike(currentField) || currentField.length !== d || isZeroVector(currentField)) {
    return noOp(currentField)
  }

  const uCurr = normalizeVector(currentField, d)
  if (!Array.isArray(candidates) || candidates.length === 0) return noOp(uCurr)

  const minSim = clamp(strictFinite(opts.minSim, REINSTATEMENT_MIN_SIM), 0, 1)
  const rawMinAge = strictFinite(opts.minAgeHours, REINSTATEMENT_MIN_AGE_HOURS)
  const minAgeHours = rawMinAge >= 0 ? rawMinAge : REINSTATEMENT_MIN_AGE_HOURS
  const rawMaxRad = strictFinite(opts.maxRad, REINSTATEMENT_MAX_RAD)
  const maxRad = rawMaxRad >= 0 ? clamp(rawMaxRad, 0, Math.PI / 4) : REINSTATEMENT_MAX_RAD
  const cooldownTurns = Number.isInteger(opts.cooldownTurns) && opts.cooldownTurns >= 0
    ? opts.cooldownTurns
    : REINSTATEMENT_COOLDOWN_TURNS
  const rawNowMs = strictFinite(opts.nowMs, NaN)
  const nowMs = rawNowMs > 0 ? rawNowMs : Date.now()
  const turnCount = Number.isInteger(opts.turnCount) && opts.turnCount >= 0 ? opts.turnCount : 0
  const cooldownMap = opts.cooldownMap ?? null

  const acc = new Float64Array(d)
  const triggeredIds = []
  const seenIds = new Set()
  let maxSim = 0

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]
    const id = c?.id
    if (!Number.isInteger(id) || id <= 0 || seenIds.has(id)) continue
    const sim = strictFinite(c?.sim, NaN)
    if (!Number.isFinite(sim) || sim < minSim) {
      diagnostics.blockedBySim++
      continue
    }
    const createdMs = parseCreatedMs(c?.created_at ?? c?.createdAt)
    if (!Number.isFinite(createdMs) || nowMs < createdMs) {
      diagnostics.blockedByAge++
      continue
    }
    const ageHours = (nowMs - createdMs) / HOUR_MS
    if (ageHours < minAgeHours) {
      diagnostics.blockedByAge++
      continue
    }

    if (cooldownMap) {
      const lastTurn = cooldownMap instanceof Map ? cooldownMap.get(id) : cooldownMap[id]
      if (Number.isInteger(lastTurn) && (turnCount - lastTurn) <= cooldownTurns) {
        diagnostics.blockedByCooldown++
        continue
      }
    }

    const uHat = dequantizeField1Bit(c?.ctxSig, d)
    if (!uHat) {
      diagnostics.blockedByInvalidSig++
      continue
    }

    seenIds.add(id)
    diagnostics.eligible++
    const w = Math.max(0.01, sim)
    for (let j = 0; j < d; j++) acc[j] += w * uHat[j]
    triggeredIds.push(id)
    if (sim > maxSim) maxSim = sim
  }

  if (triggeredIds.length === 0) return noOp(uCurr)

  const target = normalizeVector(acc, d)
  if (isZeroVector(target)) return noOp(uCurr)

  const nextField = slerpClamp(uCurr, target, maxRad)
  const angularShiftRad = Math.acos(clamp(cosineSimilarity(uCurr, nextField), -1, 1))
  if (!Number.isFinite(angularShiftRad) || angularShiftRad < 1e-9) return noOp(uCurr)
  const targetCos = cosineSimilarity(uCurr, target)

  return {
    applied: true,
    nextField,
    triggeredIds,
    angularShiftRad: round6(angularShiftRad),
    maxSim: round4(maxSim),
    targetCos: round4(targetCos),
    diagnostics,
  }
}
