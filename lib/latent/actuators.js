/**
 * Route B 非语言因果控制面（Actuators，v2.0）：
 * 将潜态 Z_t = (u_t, p_t, sigma_t) 映射到可执行的非文本控制参数与注意力检索场：
 *   1. computeControlSurface(state) —— 记忆/搭讪/采样连续控制包络；
 *   2. seedResonance(state, seedText) —— 主动搭讪种子的几何共振度；
 *   3. LatentMemoryRetriever —— 实现 lib/memory/retrieval.js 的 Retriever 接口，
 *      在不注入任何自然语言的前提下，真实改变 recall 排名的“注意力视野”。
 */

import {
  hashTextToUnitVector,
  cosineSimilarity,
  blendUnitVectors,
  isZeroVector,
} from './vector.js'
import { sanitizeLatentState, parseTsMs } from './manifold.js'

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const round3 = (x) => {
  const r = Math.round(x * 1000) / 1000
  return r === 0 ? 0 : r
}
const DAY_MS = 86_400_000

/**
 * 字符重合度（与 lib/core/text.js 的 charOverlap 同口径，避免跨域耦合）。
 */
function charOverlapFallback(a, b) {
  const sa = new Set(String(a ?? ''))
  const sb = new Set(String(b ?? ''))
  if (!sa.size || !sb.size) return 0
  let inter = 0
  for (const ch of sb) if (sa.has(ch)) inter++
  return inter / sb.size
}

/**
 * 将潜态 Z_t 确定性映射为 Route B 三路非语言控制面。
 * 全参数有界、有限，零模型调用，零散文注入。
 *
 * @param {object|null|undefined} rawState
 * @returns {{
 *   settledness: number,
 *   memory: { fieldWeight: number, deepBias: boolean, temporalHorizon: 'immediate'|'balanced'|'longitudinal', temporalGain: number },
 *   proactive: { silenceFactor: number, resonanceWeight: number, preferAxis: 'relation'|'current' },
 *   sampler: { temperatureOffset: number, topP: number, presencePenalty: number, pacing: 'concise'|'balanced'|'expansive' }
 * }}
 */
export function computeControlSurface(rawState) {
  const st = sanitizeLatentState(rawState)
  const [pEssence, pPresence, pMitsein, pTemporal, pBoundary, pMeaning] = st.posture
  const avgSigma = st.dispersion.reduce((a, b) => a + b, 0) / st.dispersion.length
  const settledness = clamp(1 - avgSigma, 0, 1)

  const fieldWeight = isZeroVector(st.field)
    ? 0
    : round3(clamp(0.18 + 0.22 * settledness + 0.08 * Math.max(0, pTemporal), 0.1, 0.48))
  const temporalHorizon = pTemporal >= 0.25
    ? 'longitudinal'
    : (pTemporal <= -0.25 ? 'immediate' : 'balanced')

  const silenceFactor = round3(clamp(1.0 - 0.28 * pPresence - 0.15 * pMitsein, 0.55, 1.5))
  const resonanceWeight = isZeroVector(st.field)
    ? 0
    : round3(clamp(0.25 + 0.25 * settledness, 0.15, 0.55))
  const preferAxis = pMitsein >= 0 ? 'relation' : 'current'

  const temperatureOffset = round3(clamp(0.08 * pBoundary + 0.06 * (avgSigma - 0.45) + 0.04 * pEssence, -0.15, 0.15))
  const topP = round3(clamp(0.9 + 0.06 * pBoundary - 0.04 * (1 - avgSigma), 0.82, 0.98))
  const presencePenalty = round3(clamp(0.12 + 0.12 * pEssence + 0.08 * (1 - avgSigma), 0, 0.35))
  const pacing = pMeaning >= 0.25
    ? 'expansive'
    : (pMeaning <= -0.25 ? 'concise' : 'balanced')

  return {
    settledness: round3(settledness),
    memory: {
      fieldWeight,
      deepBias: pTemporal >= 0.4,
      temporalHorizon,
      temporalGain: round3(clamp(0.18 * pTemporal, -0.18, 0.18)),
    },
    proactive: {
      silenceFactor,
      resonanceWeight,
      preferAxis,
    },
    sampler: {
      temperatureOffset,
      topP,
      presencePenalty,
      pacing,
    },
  }
}

/**
 * 计算一条主动搭讪种子与当前潜态引力场 u_t 的余弦共振度 [0, 1]。
 *
 * @param {object} rawState
 * @param {string} seedText
 * @returns {number} 0.5 表示中性（场为空或文本为空）
 */
export function seedResonance(rawState, seedText) {
  const st = sanitizeLatentState(rawState)
  if (isZeroVector(st.field)) return 0.5
  const sv = hashTextToUnitVector(seedText, st.dim)
  if (isZeroVector(sv)) return 0.5
  return round3(clamp((cosineSimilarity(st.field, sv) + 1) / 2, 0, 1))
}

/**
 * 兼容 lib/memory/retrieval.js 的 Retriever 接口：
 *   retrieve(query, gists, opts) → gists 附 sim（[0, 1]）。
 *
 * 因果机制：
 *   - 当潜态引力场 u_t 非空时，检索探针向量 probe = norm((1 - wField) * qVec + wField * u_t)；
 *   - 同时按 temporalGain（p[3] 时间性轴）基于 created_at 龄期微调新近 vs 长期事实的注意力偏置；
 *   - 相同 query、相同事实库下，改变 u_t 会直接改变谁浮出到上下文前排，零 LLM 调用、零文案注入。
 */
export class LatentMemoryRetriever {
  /**
   * @param {object|(()=>object)} stateOrGetter
   * @param {object} [opts]
   * @param {number} [opts.fieldWeight] - 显式覆盖场权重（0..0.95）
   * @param {number} [opts.lexicalWeight=0.45] - 字面保底权重
   */
  constructor(stateOrGetter, opts = {}) {
    this.getState = typeof stateOrGetter === 'function' ? stateOrGetter : () => stateOrGetter
    this.opts = opts
  }

  retrieve(query, gists, opts = {}) {
    const rawState = this.getState?.()
    const st = sanitizeLatentState(rawState)
    const surface = computeControlSurface(st)
    const qText = String(query ?? '')
    const qLower = qText.toLowerCase()
    const qVec = hashTextToUnitVector(qLower, st.dim)

    const wField = Number.isFinite(this.opts.fieldWeight)
      ? clamp(this.opts.fieldWeight, 0, 0.95)
      : surface.memory.fieldWeight
    const lexWeight = Number.isFinite(this.opts.lexicalWeight)
      ? clamp(this.opts.lexicalWeight, 0, 1)
      : 0.45

    const hasField = !isZeroVector(st.field)
    const hasQ = !isZeroVector(qVec)
    const buildProbe = (fieldW) => {
      if (!hasQ && !hasField) return null
      const fw = hasField ? (hasQ ? clamp(fieldW, 0, 0.95) : 1) : 0
      const p = blendUnitVectors([
        ...(hasQ ? [{ vector: qVec, weight: 1 - fw }] : []),
        ...(hasField ? [{ vector: st.field, weight: fw }] : []),
      ], st.dim)
      return isZeroVector(p) ? null : p
    }
    // 精确字面查询保留 query 主导；模糊查询（lex === 0）增强潜态引力场 u_t 的注意力加权
    const probeExact = buildProbe(wField)
    const probeVague = buildProbe(wField + 0.3)

    const parsedNow = parseTsMs(opts.now)
    const nowMs = Number.isFinite(parsedNow) ? parsedNow : Date.now()
    const tGain = surface.memory.temporalGain

    return (gists ?? []).map((g) => {
      const desc = `${g?.subject ?? ''} ${g?.predicate ?? ''} ${g?.object ?? ''}`.trim()
      const descLower = desc.toLowerCase()
      const lex = charOverlapFallback(qLower, descLower)
      const probe = lex === 0 ? probeVague : probeExact

      let vecSim = lex
      if (probe) {
        const gv = hashTextToUnitVector(descLower, st.dim)
        if (!isZeroVector(gv)) {
          vecSim = clamp((cosineSimilarity(probe, gv) + 1) / 2, 0, 1)
        }
      }

      // 时间性偏置（支持 ISO 字符串与毫秒时间戳）：p[3] > 0 偏长期事实；p[3] < 0 偏近期发生事实
      let horizonBias = 0
      if (Math.abs(tGain) > 0.01) {
        const parsedBorn = parseTsMs(g?.created_at)
        const ageDays = Number.isFinite(parsedBorn) ? Math.max(0, (nowMs - parsedBorn) / DAY_MS) : 0
        const recency = Math.exp(-ageDays / 7)
        horizonBias = tGain * ((1 - recency) - 0.5) * 0.25
      }

      const combined = clamp(lexWeight * lex + (1 - lexWeight) * vecSim + horizonBias, 0, 1)
      return {
        ...g,
        sim: round3(combined),
      }
    })
  }
}
