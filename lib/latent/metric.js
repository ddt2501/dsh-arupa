/**
 * V2.3 M4 · 低秩正定黎曼度规弯曲内核（Rank-8 Riemannian Metric · 零 GPU / 零 LLM / 零 node:*）。
 *
 * 对照 docs/RESEARCH-V2.3-PULSAR.md §3.5 & §4.5：
 *   G = I + Σ_{k=1}^{r} w_k v_k v_k^T
 *   ⟨x, y⟩_G = x^T y + Σ_{k=1}^{r} w_k (v_k^T x)(v_k^T y)
 *
 * 关键代数守恒律（Log-Euclidean SPD 李代数参数化 + 双遍 Modified Gram-Schmidt）：
 *   1. 正/负切空间各自限秩 r_+, r_- <= 4（总秩 r <= 8），以 η_k 参数化并派生 w_k = expm1(η_k)；
 *   2. 正/负切空间分别投影至独立测地线 L2 球 B_2(R_+ = ln 3) 与 B_2(R_- = ln 10)，
 *      严格保证 λ_min(G) = min_k exp(η_k) >= 0.10 > 0 且正负轴永不争抢预算或互相稀释
 *      （MAX_TOTAL_CURVATURE = 4.0 保留为旧版兼容导出别名）；
 *   3. 每条主轴 v_k 与先天身份锚 e_id 正交（|v_k · e_id| < 1e-12）且互为标准正交基。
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

import {
  DAY_KEY_RE,
  toLocalDayKey,
  stepMonotonicDayKey,
} from './clock.js'

export const METRIC_VERSION = 1
export const MAX_METRIC_RANK = 8
export const METRIC_MAX_POS_RANK = 4
export const METRIC_MAX_NEG_RANK = 4
export const METRIC_POS_RADIUS = Math.log(3)   // ~1.0986 => max w_k <= 2.0, λ_max(G) <= 3.0
export const METRIC_NEG_RADIUS = Math.log(10)  // ~2.3026 => λ_min(G) = min exp(η_k) >= 0.10, w_k >= -0.90
export const MAX_TOTAL_CURVATURE = 4.0         // 旧版兼容别名导出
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

const EPS = 1e-12

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const strictFinite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN)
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

/** 统一从 Log-Euclidean 李代数参数 η 派生线性权重 w = expm1(η)；兼容仅含 w 的旧轴。 */
function axisWeight(ax) {
  const eta = strictFinite(ax?.eta)
  if (Number.isFinite(eta)) {
    return clamp(Math.expm1(eta), MIN_NEG_WEIGHT, MAX_POS_WEIGHT)
  }
  const w = strictFinite(ax?.w)
  if (Number.isFinite(w)) {
    return clamp(w, MIN_NEG_WEIGHT, MAX_POS_WEIGHT)
  }
  return NaN
}

/** 从轴对象提取 η（旧版仅有 w 时按 η = ln(max(0.10, 1 + w)) 转换）。 */
function axisEta(ax) {
  const eta = strictFinite(ax?.eta)
  if (Number.isFinite(eta)) return eta
  const w = strictFinite(ax?.w)
  if (Number.isFinite(w) && Math.abs(w) >= 1e-4) {
    return Math.log(Math.max(0.10, 1 + w))
  }
  return NaN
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
 * Log-Euclidean SPD 李代数参数化与正/负切空间独立测地线球投影（Arsigny et al., SIMAX 2007）：
 *   1. 正/负子空间分别限制秩 <= 4（总秩 r <= 8）；
 *   2. 旧版迁移：若同符号轴数 > 4，按 |η| 降序确定性保留前 4 条（稳定保序）并丢弃最弱多余轴；
 *   3. 负向禁忌轴先于正向轴执行双遍 MGS 正交剥离（与 e_id 正交且互为标准正交基）；
 *   4. 正/负子空间分别投影至 L2 测地线球 B_2(R_+) = ln 3、B_2(R_-) = ln 10，
 *      严格保证 λ_min(G) = min_k exp(η_k) >= 0.10 且正负轴永不争抢预算或互相稀释；
 *   5. 返回 promotedSurvived，确保新晋升轴在正交化与球投影后真实存活才递增 revision。
 */
function orthogonalizeAxesDetailed(rawAxes, identityAnchor, dim) {
  const negPool = []
  const posPool = []
  const list = Array.isArray(rawAxes) ? rawAxes : []
  for (let i = 0; i < list.length; i++) {
    const ax = list[i]
    if (!ax || typeof ax !== 'object') continue
    if (!isVectorLike(ax.vec) || ax.vec.length !== dim) continue
    const rawEta = axisEta(ax)
    if (!Number.isFinite(rawEta) || Math.abs(rawEta) < 1e-4) continue
    const eta = clamp(rawEta, -METRIC_NEG_RADIUS, METRIC_POS_RADIUS)
    const entry = {
      _idx: i,
      _promotedTag: ax._promotedTag === true,
      eta,
      vec: ax.vec,
      lastDay: typeof ax.lastDay === 'string' && DAY_KEY_RE.test(ax.lastDay) ? ax.lastDay : '',
    }
    if (eta < 0) negPool.push(entry)
    else posPool.push(entry)
  }

  // 显式确定性有损迁移：同符号超过 4 轴时按 |η| 降序取前 4（同值按原始索引稳定保序），再恢复原相对次序
  const trimPool = (pool, cap) => {
    if (pool.length <= cap) return pool
    const top = [...pool]
      .sort((a, b) => (Math.abs(b.eta) - Math.abs(a.eta)) || (a._idx - b._idx))
      .slice(0, cap)
    top.sort((a, b) => a._idx - b._idx)
    return top
  }
  const ordered = [
    ...trimPool(negPool, METRIC_MAX_NEG_RANK),
    ...trimPool(posPool, METRIC_MAX_POS_RANK),
  ]

  const basisForOrth = []
  if (isVectorLike(identityAnchor) && identityAnchor.length === dim && !isZeroVector(identityAnchor)) {
    basisForOrth.push(normalizeVector(identityAnchor, dim))
  }
  const kept = []
  for (let i = 0; i < ordered.length && kept.length < MAX_METRIC_RANK; i++) {
    const item = ordered[i]
    const orth = stripAndNormalize(item.vec, basisForOrth, dim)
    if (!orth) continue
    basisForOrth.push(orth)
    kept.push({
      _promotedTag: item._promotedTag,
      eta: item.eta,
      vec: orth,
      lastDay: item.lastDay,
    })
  }

  // 正/负切空间独立 L2 测地线球投影
  let posSq = 0
  let negSq = 0
  for (let i = 0; i < kept.length; i++) {
    const e = kept[i].eta
    if (e < 0) negSq += e * e
    else posSq += e * e
  }
  const negNorm = Math.sqrt(negSq)
  const posNorm = Math.sqrt(posSq)
  const negScale = negNorm > METRIC_NEG_RADIUS ? METRIC_NEG_RADIUS / negNorm : 1
  const posScale = posNorm > METRIC_POS_RADIUS ? METRIC_POS_RADIUS / posNorm : 1

  let promotedSurvived = false
  const axes = []
  for (let i = 0; i < kept.length; i++) {
    const item = kept[i]
    const rawScaledEta = item.eta < 0 ? item.eta * negScale : item.eta * posScale
    const eta = round6(clamp(rawScaledEta, -METRIC_NEG_RADIUS, METRIC_POS_RADIUS))
    const w = round6(clamp(Math.expm1(eta), MIN_NEG_WEIGHT, MAX_POS_WEIGHT))
    if (Math.abs(eta) < 1e-4 || Math.abs(w) < 1e-4) continue
    if (item._promotedTag) promotedSurvived = true
    axes.push({ eta, w, vec: item.vec, lastDay: item.lastDay })
  }
  return { axes, promotedSurvived }
}

function orthogonalizeAxes(rawAxes, identityAnchor, dim) {
  return orthogonalizeAxesDetailed(rawAxes, identityAnchor, dim).axes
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
    rollbackStreak: 0,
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
  const rollbackStreak = Number.isInteger(raw.rollbackStreak) && raw.rollbackStreak >= 0
    ? Math.min(raw.rollbackStreak, 100)
    : 0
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
  return {
    version: METRIC_VERSION,
    dim,
    revision: revision === 0 ? 0 : revision,
    lastDay,
    rollbackStreak: rollbackStreak === 0 ? 0 : rollbackStreak,
    axes,
    candidates,
  }
}

/** 计算正定度规最小特征值 λ_min(G) = min(1, min_k (1 + w_k))，其中 w_k = expm1(η_k) */
export function computeMinEigenvalue(metric) {
  const axes = Array.isArray(metric?.axes) ? metric.axes : []
  if (!axes.length) return 1
  let minEig = 1
  for (let i = 0; i < axes.length; i++) {
    const w = axisWeight(axes[i])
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
    const w = axisWeight(axes[k])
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
    const w = axisWeight(axes[k])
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

  const dayKey = toLocalDayKey(obs?.nowMs, obs?.tzOffsetMinutes)
  if (!dayKey) {
    return { metric: prev, changed: false, promoted: false, reason: 'invalid-time' }
  }
  // 单调自然日防回退守卫 + 连续 3 次回退自愈（清理被污染的未来 lastDay 与 candidate days）
  let base = prev
  const dayStep = stepMonotonicDayKey(prev.lastDay, prev.rollbackStreak, dayKey)
  if (dayStep.status === 'rollback-wait') {
    return {
      metric: { ...prev, rollbackStreak: dayStep.rollbackStreak },
      changed: false,
      promoted: false,
      reason: 'clock-rollback',
    }
  }
  if (dayStep.status === 'rollback-healed') {
    base = {
      ...prev,
      lastDay: dayKey,
      rollbackStreak: 0,
      axes: prev.axes.map((a) => ({
        ...a,
        lastDay: a.lastDay && a.lastDay > dayKey ? '' : a.lastDay,
      })),
      candidates: prev.candidates.map((c) => {
        const filteredDays = c.days.filter((dk) => dk <= dayKey)
        return {
          ...c,
          days: filteredDays,
          count: Math.min(c.count, Math.max(filteredDays.length, 1)),
        }
      }),
    }
  } else if (prev.rollbackStreak > 0) {
    base = { ...prev, rollbackStreak: 0 }
  }

  // 先剥离先天身份锚分量再进入匹配与累积，防止长期可塑性侵蚀本体一致性
  const idBasis = (isVectorLike(obs?.identityAnchor) && obs.identityAnchor.length === dim && !isZeroVector(obs.identityAnchor))
    ? [normalizeVector(obs.identityAnchor, dim)]
    : []
  const cleanVec = stripAndNormalize(rawVec, idBasis, dim)
  if (!cleanVec) {
    return { metric: base, changed: false, promoted: false, reason: 'identity-aligned' }
  }

  // 若已命中同极性主轴且跨自然日，沿切空间 η 轻量强化并重新执行正/负测地线球投影
  for (let i = 0; i < base.axes.length; i++) {
    const ax = base.axes[i]
    const axPolarity = ax.eta < 0 ? 'neg' : 'pos'
    if (axPolarity !== polarity) continue
    if (Math.abs(dotRaw(ax.vec, cleanVec, dim)) < METRIC_AXIS_MATCH_COS) continue
    if (ax.lastDay && dayKey <= ax.lastDay) {
      return { metric: base, changed: false, promoted: false, reason: 'same-day-axis' }
    }
    const nextAxes = base.axes.map((item, idx) => {
      if (idx !== i) return { ...item }
      const nextEta = polarity === 'pos'
        ? Math.min(METRIC_POS_RADIUS, item.eta + 0.12)
        : Math.max(-METRIC_NEG_RADIUS, item.eta - 0.20)
      return {
        ...item,
        eta: nextEta,
        w: Math.expm1(nextEta),
        lastDay: dayKey,
      }
    })
    const orthAxes = orthogonalizeAxes(nextAxes, obs?.identityAnchor, dim)
    return {
      metric: { ...base, revision: base.revision + 1, lastDay: dayKey, rollbackStreak: 0, axes: orthAxes },
      changed: true,
      promoted: false,
      reason: 'axis-reinforced',
    }
  }

  // 更新候选池（零文本，仅单位球面质心 + 计数 + 唯一自然日）
  const nextCands = base.candidates.map((c) => ({ ...c, days: [...c.days] }))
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
      metric: { ...base, lastDay: dayKey, rollbackStreak: 0, candidates: nextCands },
      changed: true,
      promoted: false,
      reason: 'candidate-created',
    }
  }

  const cand = nextCands[matchIdx]
  // 同自然日重复命中不漂移质心、不触发高频同步写盘（P2-1）
  if (cand.days.includes(dayKey)) {
    return {
      metric: base,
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
      metric: { ...base, lastDay: dayKey, rollbackStreak: 0, candidates: nextCands },
      changed: true,
      promoted: false,
      reason: 'candidate-updated',
    }
  }

  // 先检验是否与身份锚 + 既有全部主轴线性无关，防止先驱逐有效主轴或虚报 promoted: true
  nextCands.splice(matchIdx, 1)
  const fullBasis = [...idBasis, ...base.axes.map((a) => a.vec)]
  const indepVec = stripAndNormalize(cand.vec, fullBasis, dim)
  if (!indepVec) {
    return {
      metric: { ...base, lastDay: dayKey, rollbackStreak: 0, candidates: nextCands },
      changed: true,
      promoted: false,
      reason: 'span-dependent-dropped',
    }
  }

  const initEta = polarity === 'pos' ? Math.log(1 + 0.65) : Math.log(1 - 0.75)
  const subCap = polarity === 'pos' ? METRIC_MAX_POS_RANK : METRIC_MAX_NEG_RANK
  const nextAxes = base.axes.map((a) => ({ ...a }))
  let samePolCount = 0
  let weakIdx = -1
  for (let i = 0; i < nextAxes.length; i++) {
    const isSame = polarity === 'pos' ? nextAxes[i].eta > 0 : nextAxes[i].eta < 0
    if (!isSame) continue
    samePolCount++
    if (weakIdx === -1 || Math.abs(nextAxes[i].eta) < Math.abs(nextAxes[weakIdx].eta)) {
      weakIdx = i
    }
  }
  if (samePolCount >= subCap) {
    if (weakIdx === -1 || Math.abs(initEta) < Math.abs(nextAxes[weakIdx].eta)) {
      return {
        metric: { ...base, lastDay: dayKey, rollbackStreak: 0, candidates: nextCands },
        changed: true,
        promoted: false,
        reason: 'rank-full-dropped',
      }
    }
    nextAxes.splice(weakIdx, 1)
  }
  nextAxes.push({
    eta: initEta,
    w: Math.expm1(initEta),
    vec: indepVec,
    lastDay: dayKey,
    _promotedTag: true,
  })
  const { axes: orthAxes, promotedSurvived } = orthogonalizeAxesDetailed(nextAxes, obs?.identityAnchor, dim)
  if (!promotedSurvived) {
    return {
      metric: { ...base, lastDay: dayKey, rollbackStreak: 0, candidates: nextCands },
      changed: true,
      promoted: false,
      reason: 'projection-dropped',
    }
  }

  return {
    metric: {
      ...base,
      revision: base.revision + 1,
      lastDay: dayKey,
      rollbackStreak: 0,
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
  let posSq = 0
  let negSq = 0
  for (let i = 0; i < axes.length; i++) {
    const w = axisWeight(axes[i])
    const e = axisEta(axes[i])
    if (!Number.isFinite(w)) continue
    if (w < 0) {
      negAxes++
      if (Number.isFinite(e)) negSq += e * e
    } else if (w > 0) {
      posAxes++
      if (Number.isFinite(e)) posSq += e * e
    }
    totalCurvature += Math.abs(w)
  }
  const minEig = computeMinEigenvalue(rawMetric)
  const tc = round4(totalCurvature)
  const posGeoNorm = round4(Math.sqrt(posSq))
  const negGeoNorm = round4(Math.sqrt(negSq))
  return {
    enabled: Boolean(flags?.enabled),
    active: Boolean(flags?.active),
    revision: Number.isInteger(rawMetric?.revision) && rawMetric.revision >= 0 ? rawMetric.revision : 0,
    lastDay: typeof rawMetric?.lastDay === 'string' && DAY_KEY_RE.test(rawMetric.lastDay) ? rawMetric.lastDay : '',
    persisted: Boolean(flags?.persisted),
    rank: axes.length,
    posAxes,
    negAxes,
    totalCurvature: tc === 0 ? 0 : tc,
    minEigenvalue: minEig === 0 ? 0 : minEig,
    posGeoNorm: posGeoNorm === 0 ? 0 : posGeoNorm,
    negGeoNorm: negGeoNorm === 0 ? 0 : negGeoNorm,
    candidateCount: cands.length,
  }
}
