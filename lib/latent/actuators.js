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
import { redactSensitiveIdentifiers } from './seeds.js'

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
 *   sampler: { pacing: 'concise'|'balanced'|'expansive' }
 * }}
 */
export function computeControlSurface(rawState) {
  const st = sanitizeLatentState(rawState)
  const [, pPresence, pMitsein, pTemporal, , pMeaning] = st.posture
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
const MAX_RETRIEVER_VEC_CACHE = 1024

export class LatentMemoryRetriever {
  /**
   * @param {object|(()=>object)} stateOrGetter
   * @param {object} [opts]
   * @param {number} [opts.fieldWeight] - 显式覆盖场权重（0..0.95）
   * @param {number} [opts.lexicalWeight=0.45] - 字面保底权重
   * @param {number} [opts.maxCacheSize=1024] - 有界向量缓存上限
   */
  constructor(stateOrGetter, opts = {}) {
    this.getState = typeof stateOrGetter === 'function' ? stateOrGetter : () => stateOrGetter
    this.opts = opts
    this._vecCache = new Map()
    this._maxCacheSize = Number.isInteger(opts.maxCacheSize) && opts.maxCacheSize > 0
      ? opts.maxCacheSize
      : MAX_RETRIEVER_VEC_CACHE
    this._cacheHits = 0
    this._cacheMisses = 0
  }

  _getDocVector(descLower, dim) {
    if (descLower.length > 512) {
      this._cacheMisses++
      return hashTextToUnitVector(descLower, dim)
    }
    const key = `${dim}:${descLower}`
    if (this._vecCache.has(key)) {
      this._cacheHits++
      const hit = this._vecCache.get(key)
      // LRU：刷新插入顺序
      this._vecCache.delete(key)
      this._vecCache.set(key, hit)
      return hit
    }
    this._cacheMisses++
    const vec = hashTextToUnitVector(descLower, dim)
    if (this._vecCache.size >= this._maxCacheSize) {
      const oldest = this._vecCache.keys().next().value
      if (oldest !== undefined) this._vecCache.delete(oldest)
    }
    this._vecCache.set(key, vec)
    return vec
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
        const gv = this._getDocVector(descLower, st.dim)
        if (!isZeroVector(gv)) {
          // 修复 P0-2：禁止 (cos + 1) / 2 平移，避免正交无关事实自带 0.275 虚假底分
          vecSim = clamp(Math.max(0, cosineSimilarity(probe, gv)), 0, 1)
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

/**
 * 查询归一化字符重合（分母取 query 字符数，避免候选记忆越长越被压低）。
 */
function queryCharCoverage(query, candidate) {
  const sq = new Set(String(query ?? ''))
  const sc = new Set(String(candidate ?? ''))
  if (!sq.size || !sc.size) return 0
  let inter = 0
  for (const ch of sq) if (sc.has(ch)) inter++
  return inter / sq.size
}

/**
 * 方案 B · 闲聊无声联想浮现（Passive Associative Priming，零散文 / 零额外 LLM）：
 * 在完全关闭每轮文字住相的前提下，当且仅当候选记忆既与本轮对话存在锚点关联（querySignal >= minQueryAnchor），
 * 又与「当前话题 + 潜态引力场 u_t」共振超过阈值时，静默浮现 1-2 条纯客观记忆碎片；非共振闲聊返回空数组。
 *
 * @param {object} rawState
 * @param {string} query
 * @param {Array<{id?:string, kind?:'fact'|'seed', text:string, createdAt?:any, importance?:number, pinned?:number|boolean}>} candidates
 * @param {object} [opts]
 * @param {number} [opts.threshold=0.14]
 * @param {number} [opts.minQueryAnchor=0.1]
 * @param {number} [opts.maxItems=2]
 * @param {number} [opts.maxItemChars=140]
 * @param {number|string|Date} [opts.now]
 * @returns {Array<{id:string, kind:'fact'|'seed', text:string}>}
 */
export function selectAssociativePriming(rawState, query, candidates = [], opts = {}) {
  const st = sanitizeLatentState(rawState)
  const surface = computeControlSurface(st)
  const qText = String(query ?? '').trim()
  const qLower = qText.toLowerCase()
  const qVec = hashTextToUnitVector(qLower, st.dim)
  const hasField = !isZeroVector(st.field)
  const hasQ = !isZeroVector(qVec)
  if (qText && !hasQ) return []
  if (!hasField && !hasQ) return []

  const threshold = Number.isFinite(opts.threshold) ? clamp(opts.threshold, 0, 1) : 0.14
  const minQueryAnchor = Number.isFinite(opts.minQueryAnchor) ? clamp(opts.minQueryAnchor, 0, 1) : 0.1
  const maxItems = Number.isInteger(opts.maxItems) && opts.maxItems > 0 ? Math.min(opts.maxItems, 5) : 2
  const maxItemChars = Number.isInteger(opts.maxItemChars) && opts.maxItemChars >= 24 ? opts.maxItemChars : 140
  const parsedNow = parseTsMs(opts.now)
  const nowMs = Number.isFinite(parsedNow) ? parsedNow : Date.now()
  const tGain = surface.memory.temporalGain

  const wField = hasField ? (hasQ ? clamp(surface.memory.fieldWeight, 0.15, 0.42) : 1) : 0
  const probe = blendUnitVectors([
    ...(hasQ ? [{ vector: qVec, weight: 1 - wField }] : []),
    ...(hasField ? [{ vector: st.field, weight: wField }] : []),
  ], st.dim)
  if (isZeroVector(probe)) return []

  const scored = []
  for (const raw of (Array.isArray(candidates) ? candidates : [])) {
    if (!raw || typeof raw !== 'object') continue
    const clean = redactSensitiveIdentifiers(String(raw.text ?? ''))
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (!clean) continue
    const bounded = clean.length > maxItemChars ? `${clean.slice(0, maxItemChars - 1)}…` : clean
    const lower = bounded.toLowerCase()
    const lexQ = hasQ ? queryCharCoverage(qLower, lower) : 0
    const cv = hashTextToUnitVector(lower, st.dim)
    const cosQ = (hasQ && !isZeroVector(cv)) ? Math.max(0, cosineSimilarity(qVec, cv)) : 0
    // 双门禁：先过 query 锚点门，防止 u_t 单方面把“今天星期几”等无关闲聊推过阈值
    if (hasQ && clamp(cosQ + 0.35 * lexQ, 0, 1) < minQueryAnchor) continue

    const cosProbe = isZeroVector(cv) ? 0 : Math.max(0, cosineSimilarity(probe, cv))
    let temporalAffinity = 0
    if (Math.abs(tGain) > 0.01 && raw.createdAt != null) {
      const bornMs = parseTsMs(raw.createdAt)
      if (Number.isFinite(bornMs)) {
        const ageDays = Math.max(0, (nowMs - bornMs) / DAY_MS)
        const recency = Math.exp(-ageDays / 7)
        temporalAffinity = clamp(tGain * ((1 - recency) - 0.5) * 0.15, -0.06, 0.06)
      }
    }
    const relevance = clamp(cosProbe + 0.35 * lexQ + temporalAffinity, 0, 1)
    if (relevance < threshold) continue
    scored.push({
      id: typeof raw.id === 'string' && raw.id ? raw.id : `item-${scored.length}`,
      kind: raw.kind === 'seed' ? 'seed' : 'fact',
      text: bounded,
      relevance,
      pinned: raw.pinned ? 1 : 0,
      importance: Number.isFinite(Number(raw.importance)) ? Number(raw.importance) : 0,
    })
  }

  scored.sort((a, b) =>
    (b.relevance - a.relevance)
    || (b.pinned - a.pinned)
    || (b.importance - a.importance)
    || a.id.localeCompare(b.id))

  const out = []
  const seen = new Set()
  for (const item of scored) {
    const key = item.text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ id: item.id, kind: item.kind, text: item.text })
    if (out.length >= maxItems) break
  }
  return out
}
