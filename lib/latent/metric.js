/**
 * V2.3 M4 · 低秩正定黎曼度规弯曲内核（Rank-8 Riemannian Metric · 零 GPU / 零 LLM / 零 node:*）。
 *
 * 对照 docs/RESEARCH-V2.3-PULSAR.md §3.5 & §4.5：
 *   G = I + Σ_{k=1}^{r} w_k v_k v_k^T
 *   ⟨x, y⟩_G = x^T y + Σ_{k=1}^{r} w_k (v_k^T x)(v_k^T y)
 *
 * 关键代数守恒律（经双遍 Modified Gram-Schmidt 严格保证）：
 *   1. 秩上限 r <= 8，总曲率范数 Σ|w_k| <= 4.0（重缩放优先保护负曲率禁忌轴不被正向强化稀释）；
 *   2. 负曲率权重限定 [-0.90, -0.05]，保证严格正定 λ_min(G) >= 0.10 > 0；
 *   3. 每条主轴 v_k 与先天身份锚 e_id 正交（|v_k · e_id| < 1e-14）且互为标准正交基。
 *
 * 三道客观过滤门：
 *   1. 非事务过滤：codeDensity > 0.25 工程主题严禁参与度规弯曲；
 *   2. 跨日复现门：正向敏感轴 >= 4 自然日 & >= 4 次；负向回避轴 >= 3 自然日 & >= 3 次；
 *   3. 读写分离：负曲率避让仅作用于主动搭讪与尾部无声联想；recall_memory 仅允许正曲率模糊增强，
 *      精确字面查询走未弯曲平直内积。
 */

import {
  LATENT_DIM,
  validDim,
  isVectorLike,
  normalizeVector,
  isZeroVector,
  cosineSimilarity,
} from './vector.js'

export const METRIC_VERSION = 1
export const MAX_METRIC_RANK = 8
export const MAX_TOTAL_CURVATURE = 4.0
export const MIN_NEG_WEIGHT = -0.90
export const MAX_POS_WEIGHT = 2.0
export const MAX_METRIC_CANDIDATES = 16
export const METRIC_POS_MIN_DAYS = 4
export const METRIC_POS_MIN_COUNT = 4
export const METRIC_NEG_MIN_DAYS = 3
export const METRIC_NEG_MIN_COUNT = 3
export const METRIC_MAX_CODE_DENSITY = 0.25
export const METRIC_CANDIDATE_MATCH_COS = 0.35
export const METRIC_AXIS_MATCH_COS = 0.45
export const METRIC_AVOIDANCE_THRESHOLD = 0.30

const MAX_SAFE_MS = 8.64e15
const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/
const EPS = 1e-12

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const strictFinite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN)
const round4 = (x) => {
  if (!Number.isFinite(x)) return 0
  const r = Math.round(x * 10000) / 10000
  return r === 0 ? 0 : r
}

function localDayKey(ms, tzOffsetMinutes) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0 || ms > MAX_SAFE_MS) return ''
  const useTz = typeof tzOffsetMinutes === 'number' && Number.isFinite(tzOffsetMinutes)
    ? clamp(tzOffsetMinutes, -14 * 60, 14 * 60)
    : -new Date(ms).getTimezoneOffset()
  const shifted = ms + useTz * 60_000
  if (shifted < 0 || shifted > MAX_SAFE_MS) return ''
  const d = new Date(shifted)
  const y = d.getUTCFullYear()
  if (y < 1970 || y > 9999) return ''
  return `${y}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

function dotRaw(a, b, len) {
  let s = 0
  for (let i = 0; i < len; i++) {
    const x = a[i]
    const y = b[i]
    if (Number.isFinite(x) && Number.isFinite(y)) s += x * y
  }
  return s
}

/** 对向量执行双遍 Modified Gram-Schmidt 正交剥离并归一化（防浮点误差残留） */
function stripAndNormalize(vec, basisList, dim) {
  const work = new Float64Array(dim)
  for (let i = 0; i < dim; i++) {
    const v = Number(vec[i])
    work[i] = Number.isFinite(v) ? v : 0
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let b = 0; b < basisList.length; b++) {
      const u = basisList[b]
      const proj = dotRaw(work, u, dim)
      if (proj === 0) continue
      for (let i = 0; i < dim; i++) work[i] -= proj * u[i]
    }
  }
  let maxAbs = 0
  for (let i = 0; i < dim; i++) {
    const a = Math.abs(work[i])
    if (a > maxAbs) maxAbs = a
  }
  if (maxAbs <= EPS) return null
  let sumSq = 0
  for (let i = 0; i < dim; i++) {
    const s = work[i] / maxAbs
    work[i] = s
    sumSq += s * s
  }
  const norm = Math.sqrt(sumSq)
  if (!Number.isFinite(norm) || maxAbs * norm <= EPS) return null
  const out = new Array(dim)
  for (let i = 0; i < dim; i++) {
    const val = work[i] / norm
    out[i] = val === 0 ? 0 : val
  }
  return out
}

/**
 * 强制三项代数守恒律：rank <= 8, 互为标准正交基, 与 e_id 正交, w_k ∈ [-0.90, 2.0], Σ|w_k| <= 4.0。
 */
function orthogonalizeAxes(rawAxes, identityAnchor, dim) {
  const basisForOrth = []
  if (isVectorLike(identityAnchor) && identityAnchor.length === dim && !isZeroVector(identityAnchor)) {
    basisForOrth.push(normalizeVector(identityAnchor, dim))
  }
  const kept = []
  const list = Array.isArray(rawAxes) ? rawAxes : []
  for (let i = 0; i < list.length && kept.length < MAX_METRIC_RANK; i++) {
    const ax = list[i]
    if (!ax || typeof ax !== 'object') continue
    if (!isVectorLike(ax.vec) || ax.vec.length !== dim) continue
    const rawW = strictFinite(ax.w)
    if (!Number.isFinite(rawW) || Math.abs(rawW) < 1e-4) continue
    const w = rawW < 0
      ? clamp(rawW, MIN_NEG_WEIGHT, -0.05)
      : clamp(rawW, 0.01, MAX_POS_WEIGHT)
    const orth = stripAndNormalize(ax.vec, basisForOrth, dim)
    if (!orth) continue
    basisForOrth.push(orth)
    kept.push({
      w,
      vec: orth,
      lastDay: typeof ax.lastDay === 'string' && DAY_KEY_RE.test(ax.lastDay) ? ax.lastDay : '',
    })
  }

  // 曲率预算守恒（Σ|w_k| <= 4.0）：优先全额保护负曲率禁忌边界轴，仅对正向轴按剩余预算缩放（P1-1）
  let sumNeg = 0
  let sumPos = 0
  for (let i = 0; i < kept.length; i++) {
    if (kept[i].w < 0) sumNeg += -kept[i].w
    else sumPos += kept[i].w
  }
  if (sumNeg > MAX_TOTAL_CURVATURE) {
    const negScale = MAX_TOTAL_CURVATURE / sumNeg
    for (let i = 0; i < kept.length; i++) {
      kept[i].w = kept[i].w < 0 ? Math.max(MIN_NEG_WEIGHT, kept[i].w * negScale) : 0
    }
    return kept.filter((ax) => Math.abs(ax.w) >= 1e-4)
  }
  const remPosBudget = Math.max(0, MAX_TOTAL_CURVATURE - sumNeg)
  if (sumPos > remPosBudget && sumPos > 0) {
    const posScale = remPosBudget / sumPos
    for (let i = 0; i < kept.length; i++) {
      if (kept[i].w > 0) kept[i].w *= posScale
    }
  }
  return kept.filter((ax) => Math.abs(ax.w) >= 1e-4)
}

function isFiniteProj(p, len) {
  if (!p || typeof p.length !== 'number' || p.length !== len) return false
  for (let i = 0; i < len; i++) {
    if (typeof p[i] !== 'number' || !Number.isFinite(p[i])) return false
  }
  return true
}

/** 创建干净的初始平直欧氏度规（G = I） */
export function createInitialMetricState(opts = {}) {
  return {
    version: METRIC_VERSION,
    dim: validDim(opts?.dim ?? LATENT_DIM),
    revision: 0,
    lastDay: '',
    axes: [],
    candidates: [],
  }
}

/** 安全清洗并重正交化度规状态（严格不含任何原始文本或路径） */
export function sanitizeMetricState(raw, opts = {}) {
  const dim = validDim(opts?.dim ?? raw?.dim ?? LATENT_DIM)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || (raw.dim != null && raw.dim !== dim)) {
    return createInitialMetricState({ dim })
  }
  const revision = Number.isInteger(raw.revision) && raw.revision >= 0
    ? Math.min(raw.revision, 1_000_000_000)
    : 0
  const lastDay = typeof raw.lastDay === 'string' && DAY_KEY_RE.test(raw.lastDay) ? raw.lastDay : ''
  const axes = orthogonalizeAxes(raw.axes, opts?.identityAnchor, dim)
  const candidates = []
  const rawCands = Array.isArray(raw.candidates) ? raw.candidates : []
  for (let i = 0; i < rawCands.length && candidates.length < MAX_METRIC_CANDIDATES; i++) {
    const c = rawCands[i]
    if (!c || typeof c !== 'object') continue
    if (c.polarity !== 'pos' && c.polarity !== 'neg') continue
    if (!isVectorLike(c.vec) || c.vec.length !== dim || isZeroVector(c.vec)) continue
    const count = Number.isInteger(c.count) && c.count >= 1 ? Math.min(c.count, 10_000) : 1
    const days = []
    if (Array.isArray(c.days)) {
      const seen = new Set()
      for (const dk of c.days) {
        if (typeof dk === 'string' && DAY_KEY_RE.test(dk) && !seen.has(dk)) {
          seen.add(dk)
          days.push(dk)
          if (days.length >= 8) break
        }
      }
    }
    candidates.push({
      polarity: c.polarity,
      vec: normalizeVector(c.vec, dim),
      count,
      days,
    })
  }
  return { version: METRIC_VERSION, dim, revision: revision === 0 ? 0 : revision, lastDay, axes, candidates }
}

/** 计算正定度规最小特征值 λ_min(G) = min(1, min_k (1 + w_k)) */
export function computeMinEigenvalue(metric) {
  const axes = Array.isArray(metric?.axes) ? metric.axes : []
  if (!axes.length) return 1
  let minEig = 1
  for (let i = 0; i < axes.length; i++) {
    const w = strictFinite(axes[i]?.w)
    if (Number.isFinite(w) && 1 + w < minEig) minEig = 1 + w
  }
  return round4(minEig)
}

/** 将向量投影到当前 r <= 8 条主轴上，返回紧凑 Float32Array(r) */
export function projectOntoMetricAxes(vec, metric) {
  const axes = Array.isArray(metric?.axes) ? metric.axes : []
  const dim = metric?.dim
  if (!axes.length || !isVectorLike(vec) || vec.length !== dim) {
    return new Float32Array(0)
  }
  const out = new Float32Array(axes.length)
  for (let k = 0; k < axes.length; k++) {
    const axVec = axes[k]?.vec
    if (!isVectorLike(axVec) || axVec.length !== dim) continue
    const d = dotRaw(axVec, vec, dim)
    out[k] = Number.isFinite(d) ? d : 0
  }
  return out
}

/**
 * 计算低秩黎曼内积 ⟨x, y⟩_G = x^T y + Σ_k w_k (v_k^T x)(v_k^T y)。
 * 支持预缓存投影 opts.projX / opts.projY，以及读写分离选项 positiveOnly / negativeOnly。
 */
export function riemannianInnerProduct(x, y, metric, opts = {}) {
  if (!isVectorLike(x) || !isVectorLike(y) || x.length === 0 || x.length !== y.length) return 0
  const base = cosineSimilarity(x, y)
  const axes = Array.isArray(metric?.axes) ? metric.axes : []
  if (!axes.length || metric?.dim !== x.length) return base

  const positiveOnly = opts?.positiveOnly === true
  const negativeOnly = opts?.negativeOnly === true
  const nx = isFiniteProj(opts?.projX, axes.length) ? null : normalizeVector(x, x.length)
  const ny = isFiniteProj(opts?.projY, axes.length) ? null : normalizeVector(y, y.length)
  const px = nx ? projectOntoMetricAxes(nx, metric) : opts.projX
  const py = ny ? projectOntoMetricAxes(ny, metric) : opts.projY

  let delta = 0
  for (let k = 0; k < axes.length; k++) {
    const w = strictFinite(axes[k]?.w)
    if (!Number.isFinite(w)) continue
    if (positiveOnly && w <= 0) continue
    if (negativeOnly && w >= 0) continue
    delta += w * px[k] * py[k]
  }
  const out = base + delta
  return Number.isFinite(out) ? out : base
}

/**
 * 计算候选向量对负曲率回避边界轴的对齐度与压制比例。
 */
export function computeTabooAvoidance(vec, metric, opts = {}) {
  const axes = Array.isArray(metric?.axes) ? metric.axes : []
  if (!axes.length || !isVectorLike(vec) || metric?.dim !== vec.length) {
    return { suppressed: false, alignment: 0, scale: 1 }
  }
  const threshold = Number.isFinite(opts?.threshold) ? clamp(opts.threshold, 0.05, 1) : METRIC_AVOIDANCE_THRESHOLD
  const proj = isFiniteProj(opts?.proj, axes.length)
    ? opts.proj
    : projectOntoMetricAxes(normalizeVector(vec, vec.length), metric)

  let maxAlignSq = 0
  for (let k = 0; k < axes.length; k++) {
    const w = strictFinite(axes[k]?.w)
    if (!Number.isFinite(w) || w >= 0) continue
    const alignSq = Math.abs(w) * proj[k] * proj[k]
    if (Number.isFinite(alignSq) && alignSq > maxAlignSq) maxAlignSq = alignSq
  }
  const suppressed = maxAlignSq >= threshold
  const scale = suppressed ? 0 : round4(clamp(1 - maxAlignSq / 0.45, 0, 1))
  return {
    suppressed,
    alignment: round4(maxAlignSq),
    scale,
  }
}

/**
 * 有界 Rank-8 主轴投影 LRU 缓存：metric 对象引用或 revision 变化自动清空（P1-5）。
 */
export function createMetricProjectionCache(maxSize = 1024) {
  const cap = Number.isInteger(maxSize) && maxSize > 0 ? Math.min(4096, maxSize) : 1024
  const map = new Map()
  let lastRev = -1
  let lastMetricRef = null
  let hits = 0
  let misses = 0

  return {
    getProjection(metric, key, vec) {
      const rev = Number.isInteger(metric?.revision) ? metric.revision : -1
      if (metric !== lastMetricRef || rev !== lastRev) {
        map.clear()
        lastMetricRef = metric
        lastRev = rev
      }
      const k = String(key ?? '')
      if (k && k.length <= 512 && map.has(k)) {
        hits++
        const cached = map.get(k)
        map.delete(k)
        map.set(k, cached)
        return cached
      }
      misses++
      const proj = projectOntoMetricAxes(vec, metric)
      if (k && k.length <= 512) {
        if (map.size >= cap) {
          const oldest = map.keys().next().value
          if (oldest !== undefined) map.delete(oldest)
        }
        map.set(k, proj)
      }
      return proj
    },
    clear() {
      map.clear()
      lastMetricRef = null
      lastRev = -1
    },
    stats() {
      return { size: map.size, hits, misses, revision: lastRev }
    },
  }
}

/**
 * 基于三道客观过滤门演进低秩正定黎曼度规（不可变、零文本保留）。
 *
 * @param {object} prevRaw
 * @param {object} [obs]
 * @returns {{metric: object, changed: boolean, promoted: boolean, reason: string}}
 */
export function stepMetricOnTurn(prevRaw, obs = {}) {
  const dim = validDim(obs?.dim ?? prevRaw?.dim ?? LATENT_DIM)
  const prev = sanitizeMetricState(prevRaw, { dim, identityAnchor: obs?.identityAnchor })

  // 门 1：非事务过滤（工程代码/排障主题一律禁止参与度规弯曲；显式传入非有限数值时 fail-closed）
  const rawCode = obs?.codeDensity
  const codeDensity = rawCode === undefined
    ? 0
    : (typeof rawCode === 'number' && Number.isFinite(rawCode) ? clamp(rawCode, 0, 1) : 1)
  if (codeDensity > METRIC_MAX_CODE_DENSITY) {
    return { metric: prev, changed: false, promoted: false, reason: 'transactional-filtered' }
  }
  const rawVec = obs?.turnVector
  if (!isVectorLike(rawVec) || rawVec.length !== dim || isZeroVector(rawVec)) {
    return { metric: prev, changed: false, promoted: false, reason: 'empty-vector' }
  }

  const welfordReady = obs?.welfordReady === true
  const zWithdraw = Number.isFinite(strictFinite(obs?.zWithdraw)) ? obs.zWithdraw : 0
  const zOpen = Number.isFinite(strictFinite(obs?.zOpen)) ? obs.zOpen : 0
  const epDepth = Number.isInteger(obs?.epDepth) && obs.epDepth >= 0 ? obs.epDepth : 0

  let polarity = null
  if (obs?.polarityOverride === 'pos' || obs?.polarityOverride === 'neg') {
    polarity = obs.polarityOverride
  } else if (welfordReady && zWithdraw > 1.2) {
    polarity = 'neg'
  } else if (epDepth >= 3 && (zOpen > 0.6 || (!welfordReady && epDepth >= 4))) {
    polarity = 'pos'
  }
  if (!polarity) {
    return { metric: prev, changed: false, promoted: false, reason: 'neutral' }
  }

  const dayKey = localDayKey(obs?.nowMs, obs?.tzOffsetMinutes)
  if (!dayKey) {
    return { metric: prev, changed: false, promoted: false, reason: 'invalid-time' }
  }
  // 单调自然日防回退守卫（阻止 NTP/跨日期线交替伪造跨日计数 / P1-6）
  if (prev.lastDay && dayKey < prev.lastDay) {
    return { metric: prev, changed: false, promoted: false, reason: 'clock-rollback' }
  }

  // 先剥离先天身份锚分量再进入匹配与累积，防止长期可塑性侵蚀本体一致性
  const idBasis = (isVectorLike(obs?.identityAnchor) && obs.identityAnchor.length === dim && !isZeroVector(obs.identityAnchor))
    ? [normalizeVector(obs.identityAnchor, dim)]
    : []
  const cleanVec = stripAndNormalize(rawVec, idBasis, dim)
  if (!cleanVec) {
    return { metric: prev, changed: false, promoted: false, reason: 'identity-aligned' }
  }

  // 若已命中同极性主轴且跨自然日，轻度强化权重并重正交化
  for (let i = 0; i < prev.axes.length; i++) {
    const ax = prev.axes[i]
    const axPolarity = ax.w < 0 ? 'neg' : 'pos'
    if (axPolarity !== polarity) continue
    if (Math.abs(dotRaw(ax.vec, cleanVec, dim)) < METRIC_AXIS_MATCH_COS) continue
    if (ax.lastDay && dayKey <= ax.lastDay) {
      return { metric: prev, changed: false, promoted: false, reason: 'same-day-axis' }
    }
    const nextAxes = prev.axes.map((item, idx) => (idx === i
      ? {
          ...item,
          w: polarity === 'pos'
            ? clamp(item.w + 0.15, 0.05, MAX_POS_WEIGHT)
            : clamp(item.w - 0.10, MIN_NEG_WEIGHT, -0.05),
          lastDay: dayKey,
        }
      : { ...item }))
    const orthAxes = orthogonalizeAxes(nextAxes, obs?.identityAnchor, dim)
    return {
      metric: { ...prev, revision: prev.revision + 1, lastDay: dayKey, axes: orthAxes },
      changed: true,
      promoted: false,
      reason: 'axis-reinforced',
    }
  }

  // 更新候选池（零文本，仅单位球面质心 + 计数 + 唯一自然日）
  const nextCands = prev.candidates.map((c) => ({ ...c, days: [...c.days] }))
  let matchIdx = -1
  let bestCos = -1
  for (let i = 0; i < nextCands.length; i++) {
    const c = nextCands[i]
    if (c.polarity !== polarity) continue
    const sim = cosineSimilarity(c.vec, cleanVec)
    if (sim >= METRIC_CANDIDATE_MATCH_COS && sim > bestCos) {
      bestCos = sim
      matchIdx = i
    }
  }

  if (matchIdx === -1) {
    if (nextCands.length >= MAX_METRIC_CANDIDATES) {
      // 优先淘汰出现天数与次数最少的旧候选
      let dropIdx = 0
      for (let i = 1; i < nextCands.length; i++) {
        const a = nextCands[i]
        const b = nextCands[dropIdx]
        if (a.days.length < b.days.length || (a.days.length === b.days.length && a.count < b.count)) {
          dropIdx = i
        }
      }
      nextCands.splice(dropIdx, 1)
    }
    nextCands.push({ polarity, vec: cleanVec, count: 1, days: [dayKey] })
    return {
      metric: { ...prev, lastDay: dayKey, candidates: nextCands },
      changed: true,
      promoted: false,
      reason: 'candidate-created',
    }
  }

  const cand = nextCands[matchIdx]
  // 同自然日重复命中不漂移质心、不触发高频同步写盘（P2-1）
  if (cand.days.includes(dayKey)) {
    return {
      metric: prev,
      changed: false,
      promoted: false,
      reason: 'same-day-candidate',
    }
  }
  const blended = new Float64Array(dim)
  for (let i = 0; i < dim; i++) blended[i] = 0.75 * cand.vec[i] + 0.25 * cleanVec[i]
  const nextVec = stripAndNormalize(blended, idBasis, dim) ?? cand.vec
  cand.vec = nextVec
  cand.count = Math.min(cand.count + 1, 10_000)
  cand.days.push(dayKey)
  if (cand.days.length > 8) cand.days.shift()

  // 门 2：跨自然日复现晋升（正向 >=4 日且>=4 次；负向 >=3 日且>=3 次）
  const minDays = polarity === 'pos' ? METRIC_POS_MIN_DAYS : METRIC_NEG_MIN_DAYS
  const minCount = polarity === 'pos' ? METRIC_POS_MIN_COUNT : METRIC_NEG_MIN_COUNT
  if (cand.days.length < minDays || cand.count < minCount) {
    return {
      metric: { ...prev, lastDay: dayKey, candidates: nextCands },
      changed: true,
      promoted: false,
      reason: 'candidate-updated',
    }
  }

  // 先检验是否与身份锚 + 既有全部主轴线性无关，防止先驱逐有效主轴或虚报 promoted: true（P1-3）
  nextCands.splice(matchIdx, 1)
  const fullBasis = [...idBasis, ...prev.axes.map((a) => a.vec)]
  const indepVec = stripAndNormalize(cand.vec, fullBasis, dim)
  if (!indepVec) {
    return {
      metric: { ...prev, lastDay: dayKey, candidates: nextCands },
      changed: true,
      promoted: false,
      reason: 'span-dependent-dropped',
    }
  }

  const initWeight = polarity === 'pos' ? 0.65 : -0.75
  const nextAxes = prev.axes.map((a) => ({ ...a }))
  if (nextAxes.length >= MAX_METRIC_RANK) {
    // 淘汰绝对权重最小的同级弱轴（保护负曲率禁忌边界不被正向轴顶掉）
    let weakIdx = -1
    for (let i = 0; i < nextAxes.length; i++) {
      if (polarity === 'pos' && nextAxes[i].w < 0) continue
      if (weakIdx === -1 || Math.abs(nextAxes[i].w) < Math.abs(nextAxes[weakIdx].w)) weakIdx = i
    }
    if (weakIdx === -1 || Math.abs(initWeight) < Math.abs(nextAxes[weakIdx].w)) {
      return {
        metric: { ...prev, lastDay: dayKey, candidates: nextCands },
        changed: true,
        promoted: false,
        reason: 'rank-full-dropped',
      }
    }
    nextAxes.splice(weakIdx, 1)
  }
  nextAxes.push({ w: initWeight, vec: indepVec, lastDay: dayKey })
  const orthAxes = orthogonalizeAxes(nextAxes, obs?.identityAnchor, dim)

  return {
    metric: {
      ...prev,
      revision: prev.revision + 1,
      lastDay: dayKey,
      axes: orthAxes,
      candidates: nextCands,
    },
    changed: true,
    promoted: true,
    reason: 'axis-promoted',
  }
}

/** 严格脱敏的纯数值/布尔黎曼度规遥测摘要（零向量、零原文、零评分、零 -0） */
export function getMetricTelemetry(rawMetric, flags = {}) {
  const axes = Array.isArray(rawMetric?.axes) ? rawMetric.axes : []
  const cands = Array.isArray(rawMetric?.candidates) ? rawMetric.candidates : []
  let posAxes = 0
  let negAxes = 0
  let totalCurvature = 0
  for (let i = 0; i < axes.length; i++) {
    const w = strictFinite(axes[i]?.w)
    if (!Number.isFinite(w)) continue
    if (w < 0) negAxes++
    else if (w > 0) posAxes++
    totalCurvature += Math.abs(w)
  }
  const minEig = computeMinEigenvalue(rawMetric)
  const tc = round4(totalCurvature)
  return {
    enabled: Boolean(flags?.enabled),
    active: Boolean(flags?.active),
    rank: axes.length,
    posAxes,
    negAxes,
    totalCurvature: tc === 0 ? 0 : tc,
    minEigenvalue: minEig === 0 ? 0 : minEig,
    candidateCount: cands.length,
  }
}
