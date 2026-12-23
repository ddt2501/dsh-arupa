/**
 * Route B 非语言因果控制面（Actuators，v2.0）：
 * 将潜态 Z_t = (u_t, p_t, sigma_t) 映射到可执行的非文本控制参数与注意力检索场：
 *   1. computeControlSurface(state) —— 记忆/搭讪/采样连续控制包络；
 *   2. seedResonance(state, seedText) —— 主动搭讪种子的几何共振度；
 *   3. LatentMemoryRetriever —— 实现 lib/memory/retrieval.js 的 Retriever 接口，
 *      在不注入任何自然语言的前提下，真实改变 recall 排名的“注意力视野”。
 */

import {
  validDim,
  hashTextToUnitVector,
  cosineSimilarity,
  blendUnitVectors,
  isZeroVector,
} from './vector.js'
import { sanitizeLatentState, parseTsMs } from './manifold.js'
import { redactSensitiveIdentifiers } from './seeds.js'
import { encodeWithBridge } from './semantic-bridge.js'
import { computeDoubleWellModulation } from './double-well.js'
import {
  createMetricProjectionCache,
  projectOntoMetricAxes,
  riemannianInnerProduct,
  computeTabooAvoidance,
} from './metric.js'

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const round3 = (x) => {
  const r = Math.round(x * 1000) / 1000
  return r === 0 ? 0 : r
}
const DAY_MS = 86_400_000

/**
 * 归一化会话/事实日期标签（YYYY-MM-DD；非法或 <= 0 返回空串）。
 * @param {string|number|Date|null|undefined} createdAt
 * @returns {string}
 */
export function formatIsoDateTag(createdAt) {
  if (createdAt == null || createdAt === '') return ''
  const ms = parseTsMs(createdAt)
  if (!Number.isFinite(ms) || ms <= 0) return ''
  return new Date(ms).toISOString().slice(0, 10)
}

/**
 * 双语 BM25 词元提取（ASCII 词元保真 + 中文 bigram / 单字回退，零 node:*）。
 */
function tokenizeForBm25(text) {
  const s = String(text ?? '').toLowerCase()
  const tokens = []
  for (const m of s.matchAll(/[a-z0-9][a-z0-9_.-]*/g)) {
    const tok = m[0].replace(/[._-]+$/, '')
    if (tok) tokens.push(tok)
  }
  for (const seg of s.matchAll(/[\u4e00-\u9fff]+/g)) {
    const run = seg[0]
    if (run.length === 1) {
      tokens.push(run)
    } else {
      for (let i = 0; i + 1 < run.length; i++) {
        tokens.push(run.slice(i, i + 2))
      }
    }
  }
  return tokens
}

/**
 * 全文 Okapi BM25 批评分（k1=1.2, b=0.75，零 node:* / 零外部依赖）。
 * @param {string} query
 * @param {string[]} texts
 * @param {{k1?:number, b?:number}} [opts]
 * @returns {Float64Array}
 */
export function computeBm25Scores(query, texts, opts = {}) {
  const list = Array.isArray(texts) ? texts : []
  const n = list.length
  const out = new Float64Array(n)
  if (n === 0) return out
  const qKeys = new Set(tokenizeForBm25(query))
  if (qKeys.size === 0) return out

  const k1 = Number.isFinite(opts?.k1) && opts.k1 > 0 ? opts.k1 : 1.2
  const b = Number.isFinite(opts?.b) && opts.b >= 0 && opts.b <= 1 ? opts.b : 0.75
  const df = new Map()
  const reps = new Array(n)
  let totalLen = 0
  for (let i = 0; i < n; i++) {
    const toks = tokenizeForBm25(list[i])
    totalLen += toks.length
    const tf = new Map()
    for (let j = 0; j < toks.length; j++) {
      const w = toks[j]
      if (qKeys.has(w)) tf.set(w, (tf.get(w) || 0) + 1)
    }
    for (const w of tf.keys()) df.set(w, (df.get(w) || 0) + 1)
    reps[i] = [tf, toks.length]
  }
  const avgdl = totalLen > 0 ? totalLen / n : 1
  for (let i = 0; i < n; i++) {
    const [tf, len] = reps[i]
    if (tf.size === 0) continue
    let s = 0
    for (const [w, f] of tf) {
      const idf = Math.log((n + 1) / ((df.get(w) || 0) + 0.5))
      s += idf * ((f * (1 + k1)) / (f + k1 * (1 - b + b * (len / avgdl))))
    }
    out[i] = s > 0 ? s : 0
  }
  return out
}

/**
 * Paper I v1.1 校准 Hyb50（BM25 + IDF² Term-RI 融合 + 归一化日期前缀 [YYYY-MM-DD]）。
 * @param {string} query
 * @param {Array<string|{text?:string, subject?:string, predicate?:string, object?:string, created_at?:any, createdAt?:any}>} docs
 * @param {{bridge?:object|null, dim?:number, alpha?:number, includeDateTag?:boolean}} [opts]
 * @returns {number[]} 对应 docs 顺序的 [0, 1] 融合分数
 */
export function scoreHybridBm25TermRi(query, docs, opts = {}) {
  const list = Array.isArray(docs) ? docs : []
  const n = list.length
  if (n === 0) return []
  const candidateBridge = opts?.bridge && typeof opts.bridge === 'object' && opts.bridge._terms instanceof Map && opts.bridge._idf instanceof Map && opts.bridge._terms.size > 0
    ? opts.bridge
    : null
  const dim = Number.isInteger(opts?.dim) && opts.dim > 0 && opts.dim <= 4096
    ? opts.dim
    : validDim(candidateBridge?.dim)
  const bridge = candidateBridge && candidateBridge.dim === dim ? candidateBridge : null
  const alpha = Number.isFinite(opts?.alpha) ? clamp(opts.alpha, 0, 1) : 0.5
  const includeDateTag = opts?.includeDateTag !== false

  const lexTexts = new Array(n)
  for (let i = 0; i < n; i++) {
    const d = list[i]
    const rawText = typeof d === 'string'
      ? d
      : (typeof d?.text === 'string' && d.text.trim()
          ? d.text.trim()
          : `${d?.subject ?? ''} ${d?.predicate ?? ''} ${d?.object ?? ''}`.trim())
    const dateTag = includeDateTag && d && typeof d === 'object'
      ? formatIsoDateTag(d.created_at ?? d.createdAt)
      : ''
    lexTexts[i] = dateTag ? `[${dateTag}] ${rawText}` : rawText
  }

  const bm25 = computeBm25Scores(query, lexTexts)
  let maxBm25 = 0
  for (let i = 0; i < n; i++) if (bm25[i] > maxBm25) maxBm25 = bm25[i]

  const qLower = String(query ?? '').toLowerCase()
  const qVec = bridge ? encodeWithBridge(bridge, qLower, { dim }) : hashTextToUnitVector(qLower, dim)
  const qZero = isZeroVector(qVec)

  const riScores = new Float64Array(n)
  let maxRi = 0
  if (!qZero) {
    for (let i = 0; i < n; i++) {
      const dLower = lexTexts[i].toLowerCase()
      const dVec = bridge ? encodeWithBridge(bridge, dLower, { dim }) : hashTextToUnitVector(dLower, dim)
      if (!isZeroVector(dVec)) {
        const s = Math.max(0, cosineSimilarity(qVec, dVec))
        riScores[i] = s
        if (s > maxRi) maxRi = s
      }
    }
  }

  const out = new Array(n)
  for (let i = 0; i < n; i++) {
    const bNorm = maxBm25 > 0 ? bm25[i] / maxBm25 : 0
    const rNorm = maxRi > 0 ? riScores[i] / maxRi : 0
    out[i] = round3(clamp(alpha * bNorm + (1 - alpha) * rNorm, 0, 1))
  }
  return out
}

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
export function computeControlSurface(rawState, opts = {}) {
  const st = sanitizeLatentState(rawState)
  const [, pPresence, pMitsein, pTemporal, , pMeaning] = st.posture
  const avgSigma = st.dispersion.reduce((a, b) => a + b, 0) / st.dispersion.length
  const settledness = clamp(1 - avgSigma, 0, 1)

  const useDw = opts?.useDoubleWell === true
  const dwMod = useDw ? computeDoubleWellModulation(st.doubleWell) : null
  const effTemporalBias = dwMod ? dwMod.temporalHorizonBias : 0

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

  // V2.1 Step 2 · 自适应记忆策展参数（纯连续映射、零 LLM）
  const budgetScale = round3(clamp(1 + 0.2 * pTemporal - 0.12 * (1 - settledness), 0.75, 1.25))
  const maxPool = Math.round(64 * budgetScale)
  const baseWindowDays = pTemporal >= 0.25 ? 180 : (pTemporal <= -0.25 ? 14 : 60)
  const windowDays = useDw
    ? Math.round(clamp(baseWindowDays * (1 + effTemporalBias * 1.2), 10, 210))
    : baseWindowDays
  const temporalGain = useDw
    ? round3(clamp(0.18 * pTemporal + effTemporalBias * 0.25, -0.22, 0.22))
    : round3(clamp(0.18 * pTemporal, -0.18, 0.18))

  return {
    settledness: round3(settledness),
    memory: {
      fieldWeight,
      deepBias: pTemporal >= 0.4,
      temporalHorizon,
      temporalGain,
      budgetScale,
      maxPool,
      windowDays,
    },
    proactive: {
      silenceFactor,
      resonanceWeight,
      preferAxis,
    },
    sampler: {
      pacing,
    },
    ...(useDw ? { afterglowDampingScale: dwMod.afterglowDampingScale } : {}),
  }
}

/**
 * 计算一条主动搭讪种子与当前潜态引力场 u_t 的余弦共振度 [0, 1]。
 *
 * @param {object} rawState
 * @param {string} seedText
 * @param {object} [opts]
 * @returns {number} 0.5 表示中性（场为空或文本为空）
 */
export function seedResonance(rawState, seedText, opts = {}) {
  const st = sanitizeLatentState(rawState)
  if (isZeroVector(st.field)) return 0.5
  const sv = hashTextToUnitVector(seedText, st.dim)
  if (isZeroVector(sv)) return 0.5
  const metric = opts?.metric
  if (metric && metric.dim === st.dim && Array.isArray(metric.axes) && metric.axes.length > 0) {
    const av = computeTabooAvoidance(sv, metric)
    if (av.suppressed) return 0
    // 负曲率轴仅负责衰减/避让，绝不在反号投影下反向抬升近禁忌候选（P1-2）
    const ip = riemannianInnerProduct(st.field, sv, metric, { positiveOnly: true })
    return round3(clamp(((ip + 1) / 2) * av.scale, 0, 1))
  }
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
   * @param {()=>object|null} [opts.getBridge] - 可选纯内存 Term-RI 语义桥 getter（默认 null）
   * @param {()=>object|null} [opts.getMetric] - 可选低秩黎曼度规 getter（默认 null）
   * @param {()=>boolean} [opts.useDoubleWell] - 可选双势阱控制面调制开关 getter
   */
  constructor(stateOrGetter, opts = {}) {
    this.getState = typeof stateOrGetter === 'function' ? stateOrGetter : () => stateOrGetter
    this.opts = opts
    this._getBridge = typeof opts.getBridge === 'function' ? opts.getBridge : null
    this._getMetric = typeof opts.getMetric === 'function' ? opts.getMetric : null
    this._useDoubleWell = typeof opts.useDoubleWell === 'function' ? opts.useDoubleWell : null
    this._lastBridgeRef = null
    this._vecCache = new Map()
    this._maxCacheSize = Number.isInteger(opts.maxCacheSize) && opts.maxCacheSize > 0
      ? opts.maxCacheSize
      : MAX_RETRIEVER_VEC_CACHE
    this._projCache = createMetricProjectionCache(this._maxCacheSize)
    this._cacheHits = 0
    this._cacheMisses = 0
  }

  _resolveMetric(dim) {
    if (!this._getMetric) return null
    try {
      const m = this._getMetric()
      if (m && typeof m === 'object' && m.dim === dim && Array.isArray(m.axes) && m.axes.length > 0) {
        return m
      }
      return null
    } catch {
      return null
    }
  }

  _resolveBridge(dim) {
    let resolved = null
    if (this._getBridge) {
      try {
        const b = this._getBridge()
        if (
          b &&
          typeof b === 'object' &&
          b.dim === dim &&
          Number.isFinite(b.lambda) &&
          b.lambda > 0 &&
          b._terms instanceof Map &&
          b._idf instanceof Map &&
          b._terms.size > 0
        ) {
          resolved = b
        }
      } catch {
        resolved = null
      }
    }
    if (resolved !== this._lastBridgeRef) {
      this._vecCache.clear()
      this._projCache.clear()
      this._lastBridgeRef = resolved
    }
    return resolved
  }

  /** 主动释放语义桥引用与派生向量/投影缓存（供热关闭 semanticBridge 或切换 off 时立即回收内存）。 */
  releaseCaches() {
    this._vecCache.clear()
    this._projCache.clear()
    this._lastBridgeRef = null
  }

  _encode(textLower, dim, bridge) {
    if (bridge) return encodeWithBridge(bridge, textLower, { dim })
    return hashTextToUnitVector(textLower, dim)
  }

  _getDocVector(descLower, dim, bridge = null) {
    if (descLower.length > 512) {
      this._cacheMisses++
      return this._encode(descLower, dim, bridge)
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
    const vec = this._encode(descLower, dim, bridge)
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
    let useDw = false
    if (this._useDoubleWell) {
      try { useDw = this._useDoubleWell() === true } catch { useDw = false }
    }
    const surface = computeControlSurface(st, { useDoubleWell: useDw })
    const bridge = this._resolveBridge(st.dim)
    const metric = this._resolveMetric(st.dim)
    const qText = String(query ?? '')
    const qLower = qText.toLowerCase()
    const qVec = this._encode(qLower, st.dim, bridge)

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
    const hasPositiveAxis = Boolean(metric && metric.axes.some((ax) => ax && ax.w > 0))
    const projVague = (hasPositiveAxis && probeVague) ? projectOntoMetricAxes(probeVague, metric) : null

    const parsedNow = parseTsMs(opts.now)
    const nowMs = Number.isFinite(parsedNow) ? parsedNow : Date.now()
    const tGain = surface.memory.temporalGain

    const list = gists ?? []
    const descsLower = new Array(list.length)
    const lexTexts = new Array(list.length)
    for (let i = 0; i < list.length; i++) {
      const g = list[i]
      const desc = `${g?.subject ?? ''} ${g?.predicate ?? ''} ${g?.object ?? ''}`.trim()
      const descLower = desc.toLowerCase()
      const dateTag = formatIsoDateTag(g?.created_at ?? g?.createdAt)
      descsLower[i] = descLower
      lexTexts[i] = dateTag ? `[${dateTag}] ${descLower}` : descLower
    }
    const bm25Scores = computeBm25Scores(qLower, lexTexts)

    return list.map((g, i) => {
      const descLower = descsLower[i]
      const charLex = charOverlapFallback(qLower, descLower)
      // 饱和归一化 + 严格不退化于字面 charLex（精确字面 1.0 绝不被拉低）
      const bm25Raw = bm25Scores[i]
      const bm25Sat = bm25Raw > 0 ? bm25Raw / (bm25Raw + 3.0) : 0
      const lex = bm25Sat > 0 ? Math.min(1, Math.max(charLex, 0.35 * bm25Sat + 0.65 * charLex)) : charLex
      const probe = lex === 0 ? probeVague : probeExact

      let vecSim = lex
      if (probe) {
        const gv = this._getDocVector(descLower, st.dim, bridge)
        if (!isZeroVector(gv)) {
          // 读写分离 red line：精确字面查询（lex > 0）严守平直欧氏内积；
          // 模糊查询（lex === 0）仅允许正曲率敏感轴增强，负曲率避让绝不压制 recall_memory。
          const ip = (lex === 0 && hasPositiveAxis && projVague)
            ? riemannianInnerProduct(probe, gv, metric, {
                projX: projVague,
                projY: this._projCache.getProjection(metric, `${st.dim}:${descLower}`, gv),
                positiveOnly: true,
              })
            : cosineSimilarity(probe, gv)
          // 修复 P0-2：禁止 (cos + 1) / 2 平移，避免正交无关事实自带 0.275 虚假底分
          vecSim = clamp(Math.max(0, ip), 0, 1)
        }
      }

      // 时间性偏置（支持 ISO 字符串与毫秒时间戳）：p[3] > 0 偏长期事实；p[3] < 0 偏近期发生事实
      let horizonBias = 0
      if (Math.abs(tGain) > 0.01) {
        const parsedBorn = parseTsMs(g?.created_at ?? g?.createdAt)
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
    const hasMetric = Boolean(
      opts?.metric &&
      opts.metric.dim === st.dim &&
      Array.isArray(opts.metric.axes) &&
      opts.metric.axes.length > 0 &&
      !isZeroVector(cv),
    )
    let tabooScale = 1
    if (hasMetric) {
      const av = computeTabooAvoidance(cv, opts.metric)
      if (av.suppressed) continue
      tabooScale = av.scale
    }
    const cosQ = (hasQ && !isZeroVector(cv)) ? Math.max(0, cosineSimilarity(qVec, cv)) : 0
    // 双门禁：先过 query 锚点门，防止 u_t 单方面把“今天星期几”等无关闲聊推过阈值
    if (hasQ && clamp(cosQ + 0.35 * lexQ, 0, 1) < minQueryAnchor) continue

    // 启用黎曼度规时与 v2/seedResonance/computeImpulsePotential 对齐：正向曲率增强 + 负向禁忌压制；
    // 未启用时严格保持与 v2.2 平直欧氏余弦逐位一致。
    const cosProbe = isZeroVector(cv)
      ? 0
      : (hasMetric
          ? Math.max(0, riemannianInnerProduct(probe, cv, opts.metric, { positiveOnly: true })) * tabooScale
          : Math.max(0, cosineSimilarity(probe, cv)))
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

const PRIMING_STOP_CHARS = new Set(
  '的 了 你 我 吗 呢 啊 吧 是 在 有 和 就 都 也 还 不 没 要 会 能 这 那 么 呀 哦 嗯 哈 啦 着 过 得 地 很 太 真 好 对 说 去 来 上 下 中 里 嘛 呗 个 们 他 她 它'.split(' '),
)
const PRIMING_STOP_BIGRAMS = new Set(
  '可以 什么 怎么 一下 一个 我们 你们 他们 觉得 知道 现在 应该 时候 如果 因为 所以 但是 不过 然后 还是 或者 这个 那个 这样 那样 这里 那里 起来 出来 进去 过来 就是 不是 没有 已经 可能 需要 一些 一点'.split(' '),
)
const MAX_COOLDOWN_ENTRIES = 256
const GENERIC_QUERY_RE = /^(?:今天星期几|你好|在吗|继续|嗯+|哈+|谢谢|好的?|晚安|早安?|早上好|晚上好|辛苦了|明白|收到|你在干嘛|吃了吗|吃午饭了吗|晚上吃什么|ok|test|明天天气怎么样|今天天气不错|我有点困|困了|帮我想想|这个怎么做|讲个笑话|好?无聊啊?|睡不着|明天见|你先忙吧?|随便聊聊|随便吧|然后呢|今天好累|在干嘛呢)$/i
const DIRTY_CANDIDATE_RE = /(?:message_id:|assistant:|Candidate:|```|# Session|\|\s*---|\[无相)/i

function tokenizeForGate1(text) {
  const s = String(text ?? '').toLowerCase()
    .replace(/\[message_id:[^\]]+\]/g, '')
    .replace(/@_user_\d+/g, '')
  const out = new Set()
  for (const m of s.matchAll(/[a-z0-9][a-z0-9_\-.]*/g)) {
    const tok = m[0].replace(/[._-]+$/, '')
    if (tok.length >= 2) out.add(tok)
  }
  const han = s.replace(/[^\u4e00-\u9fff]+/g, ' ').split(' ')
  for (const seg of han) {
    for (let i = 0; i < seg.length - 1; i++) {
      const bg = seg.slice(i, i + 2)
      if (PRIMING_STOP_BIGRAMS.has(bg)) continue
      if (PRIMING_STOP_CHARS.has(bg[0]) && PRIMING_STOP_CHARS.has(bg[1])) continue
      out.add(bg)
    }
  }
  return out
}

/**
 * V2.1 无声联想门控（selectAssociativePrimingV2）：
 *   1. 候选清洗（脱敏 + 剔除日志/代码块/assistant 模板）；
 *   2. 短句与泛问句熔断；
 *   3. Gate 1（AND 硬门）：BM25-IDF 加权覆盖率 ≥ tau1 且至少命中 1 个高区分度词（IDF ≥ minHighIdf）；
 *   4. Gate 2：仅对幸存候选，结合 u_t / c_t 共振精排（max(0, cos)）；
 *   5. 跨轮冷却（cooldownTurns = 10 内同 ID 不复发）；
 *   6. U 型后缀位序：将最高分条目置于返回数组末尾（紧贴当前提问的 Recency 槽位）。
 */
export function selectAssociativePrimingV2(rawState, query, candidates = [], opts = {}) {
  const st = sanitizeLatentState(rawState)
  const qRaw = String(query ?? '').replace(/\[message_id:[^\]]+\]/g, '').replace(/@_user_\d+/g, '').trim()
  const qCompact = qRaw.replace(/[\s\p{P}]+/gu, '')
  if (!qCompact) return []
  const hasEngNum = /[a-z0-9]/i.test(qCompact)
  if ((qCompact.length <= 3 && !hasEngNum) || GENERIC_QUERY_RE.test(qCompact)) return []

  const qt = tokenizeForGate1(qRaw)
  if (!qt.size) return []

  const maxItems = Number.isInteger(opts.maxItems) && opts.maxItems > 0 ? Math.min(opts.maxItems, 2) : 1
  const maxItemChars = Number.isInteger(opts.maxItemChars) && opts.maxItemChars >= 24 ? opts.maxItemChars : 140
  const tau1 = Number.isFinite(opts.tau1) ? clamp(opts.tau1, 0.1, 0.95) : 0.18
  const minHighIdf = Number.isFinite(opts.minHighIdf) ? Math.max(0.5, opts.minHighIdf) : 2.0
  const cooldownTurns = Number.isInteger(opts.cooldownTurns) && opts.cooldownTurns >= 0 ? opts.cooldownTurns : 10
  const cooldownMap = opts.cooldownMap instanceof Map ? opts.cooldownMap : null
  const turnCount = Number.isInteger(opts.turnCount) ? opts.turnCount : st.turnCount

  // 1) 候选清洗 + 建 IDF 表
  const cleaned = []
  const df = new Map()
  for (let i = 0; i < (Array.isArray(candidates) ? candidates.length : 0); i++) {
    const raw = candidates[i]
    if (!raw || typeof raw !== 'object') continue
    const rawText = String(raw.text ?? '')
    if (!rawText.trim() || DIRTY_CANDIDATE_RE.test(rawText)) continue
    const text = redactSensitiveIdentifiers(rawText).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
    if (text.length < 6) continue
    const bounded = text.length > maxItemChars ? `${text.slice(0, maxItemChars - 1)}…` : text
    const toks = tokenizeForGate1(bounded)
    if (!toks.size) continue
    const id = typeof raw.id === 'string' && raw.id ? raw.id : `item-${i}`
    cleaned.push({ id, kind: raw.kind === 'seed' ? 'seed' : 'fact', text: bounded, toks })
    for (const t of toks) df.set(t, (df.get(t) || 0) + 1)
  }
  const N = cleaned.length
  if (!N) return []
  // Smooth Lucene-style IDF：将 OOV 词（nt=0）权重封顶于稀词（nt=1），避免小样本下未命中词反超命中词 5 倍
  const rareTokenIdf = Math.log((N + 1) / 2 + 1)
  const idfOf = (t) => {
    const nt = df.get(t) || 0
    if (nt <= 0) return rareTokenIdf
    return Math.log((N + 1) / (nt + 1) + 1)
  }
  // 小样本 Vault（N < 14）按稀词（nt=1）IDF 缩放，避免冷启动永久静音；大库保持 minHighIdf 原值
  const effectiveMinHighIdf = Math.min(minHighIdf, Math.max(0.5, rareTokenIdf * 0.95))

  // 2) 构建 Gate 2 潜态探针（u_t + c_t + query）
  const qVec = hashTextToUnitVector(qRaw.toLowerCase(), st.dim)
  const probeEntries = []
  if (!isZeroVector(qVec)) probeEntries.push({ vector: qVec, weight: 0.68 })
  if (!isZeroVector(st.field)) probeEntries.push({ vector: st.field, weight: 0.22 })
  if (!isZeroVector(st.slowField)) probeEntries.push({ vector: st.slowField, weight: 0.10 })
  const probe = probeEntries.length ? blendUnitVectors(probeEntries, st.dim) : null

  // 清理过期冷却记录并做有界容量裁剪
  if (cooldownMap && cooldownTurns > 0) {
    for (const [k, last] of cooldownMap.entries()) {
      if (!Number.isFinite(last) || turnCount < last || turnCount - last >= cooldownTurns) {
        cooldownMap.delete(k)
      }
    }
  }

  // 3) Gate 1 AND 硬门 + 冷却 + Gate 2 共振精排
  const survivors = []
  for (const cand of cleaned) {
    if (cooldownMap && cooldownTurns > 0) {
      const last = cooldownMap.get(cand.id)
      if (Number.isFinite(last) && turnCount - last < cooldownTurns && turnCount >= last) continue
    }
    let den = 0
    let num = 0
    let hasHighIdfHit = false
    for (const t of qt) {
      const w = /[a-z0-9]/.test(t) ? 2.0 : 1.0
      const idf = idfOf(t)
      den += idf * w
      if (cand.toks.has(t)) {
        num += idf * w
        if (idf >= effectiveMinHighIdf) hasHighIdfHit = true
      }
    }
    const gate1 = den > 0 ? num / den : 0
    if (gate1 < tau1 || !hasHighIdfHit) continue

    let gate2 = 0
    const metric = opts?.metric
    const hasMetric = Boolean(metric && metric.dim === st.dim && Array.isArray(metric.axes) && metric.axes.length > 0)
    if (hasMetric || (probe && !isZeroVector(probe))) {
      const cv = hashTextToUnitVector(cand.text.toLowerCase(), st.dim)
      if (!isZeroVector(cv)) {
        let tabooScale = 1
        if (hasMetric) {
          const av = computeTabooAvoidance(cv, metric)
          if (av.suppressed) continue
          tabooScale = av.scale
        }
        if (probe && !isZeroVector(probe)) {
          gate2 = Math.max(
            0,
            hasMetric ? riemannianInnerProduct(probe, cv, metric, { positiveOnly: true }) : cosineSimilarity(probe, cv),
          ) * tabooScale
        }
      }
    }
    survivors.push({ id: cand.id, kind: cand.kind, text: cand.text, score: 0.6 * gate1 + 0.4 * gate2 })
  }
  if (!survivors.length) return []

  survivors.sort((a, b) => (b.score - a.score) || a.id.localeCompare(b.id))
  const seen = new Set()
  const top = []
  for (const item of survivors) {
    const k = item.text.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    top.push({ id: item.id, kind: item.kind, text: item.text })
    if (cooldownMap && cooldownTurns > 0) {
      cooldownMap.delete(item.id)
      cooldownMap.set(item.id, turnCount)
      while (cooldownMap.size > MAX_COOLDOWN_ENTRIES) {
        const oldest = cooldownMap.keys().next().value
        if (oldest === undefined) break
        cooldownMap.delete(oldest)
      }
    }
    if (top.length >= maxItems) break
  }

  // U 型后缀位序：最高分放最末（紧贴用户提问）
  return top.reverse()
}
