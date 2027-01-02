/**
 * Arupa V4 纯宿主无关性格演化与情景调度内核（DMN Coreset-128 + 64D c_persona + M3 + τ_high 门控）。
 *
 * 严格约束（import-graph 红线）：
 *   - 零 node:* / 零 Buffer / 零外部依赖，仅消费 `./vector.js`、`./manifold.js`、`./seeds.js`、`./v4-constants.js`；
 *   - C2 底座 = Auto-Adj v2（≤32 字口语寄存器，永不置空尾）；
 *   - C2 条件增量 = 仅在 `τ_high ∈ [0.38, 0.45]` 且 `margin >= 0.06`（+ 2 轮会话冷却）时触发的 `≤18` 字单句姿态微调；
 *   - 严禁「当…时，先…再…」两步扩写模板及具体剧情词（如「转述自身委屈」「补充自身经历」）。
 */

import { cosineSimilarity, fnv1a32, isZeroVector, normalizeVector } from './vector.js'
import { computeCodeDensity, hasStrongCodeShape } from './manifold.js'
import { redactSensitiveIdentifiers } from './seeds.js'
import {
  JEPA_V4_PRED_DIM,
  JEPA_V4_STYLE_DIM,
  ORTH_STRIP_ALPHA,
  THETA_ABS,
  THETA_REL,
  THETA_REL_TECH,
  V_REL_TECH_64,
  V_SYC_64,
  Z_SYC_AX_64,
  l2NormFloat32,
} from './v4-constants.js'

export const DMN_CORESET_MAX = 128
export const C_PERSONA_GAMMA = 0.99
export const DMN_B35_SIT_WEIGHT = 0.65
export const DMN_B35_STY_WEIGHT = 0.35
export const DMN_SYC_PENALTY = 0.20
export const DMN_COOLDOWN_PENALTY = 0.04
export const DMN_MMR_LAMBDA = 0.72

export const TAU_HIGH_DEFAULT = 0.40
export const TAU_HIGH_BOUNDS = Object.freeze([0.38, 0.45])
export const TAU_HIGH_MARGIN_MIN = 0.06
export const TAU_HIGH_COOLDOWN_TURNS = 2

export const AUTO_ADJ_V2_MAX_CHARS = 32
export const POSTURE_DELTA_MAX_CHARS = 18

const CODE_FENCE_RE = /```[\s\S]*?```/g
const PERSONAL_PRONOUN_RE = /[你我咱]/
const PREACHY_VERB_RE = /(?:教育|点醒|纠正|批评|说教|指责|开导|教导|引导.{0,4}反思)/
const TWO_STEP_FORMULA_RE = /(?:当[^。！？\n]{1,24}时[，,]?\s*)?先[^。！？\n]{1,14}[，,、]?再/
const PLOT_STORY_RE = /(?:转述|诉说|倾诉|讲讲|说说).{0,6}(?:委屈|故事|往事|过往)|(?:补充|分享|提起|聊起).{0,6}(?:自身|自己).{0,6}(?:经历|往事|故事)/
const HIGH_TENSION_QUERY_RE = /(?:烦|累|崩溃|压力|难受|焦虑|熬夜|加班|迟到|放鸽子|郁闷|委屈|头疼|失眠|迷茫|糟糕|气死|倒霉|无语|生气|失望|后悔|纠结|犹豫|怎么办|怎么选|建议|应该|是不是|要不要|值不值得|怎么看|算了|不对|凭什么|为什么总)/

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))

function dotUnit(a, b) {
  if (!a || !b || a.length !== b.length) return 0
  let s = 0
  for (let i = 0; i < a.length; i++) s += Number(a[i]) * Number(b[i])
  return Number.isFinite(s) ? s : 0
}

/** 剥离混合情绪-工程轮中的围栏代码块，保留自然语言主体 */
export function stripCodeFencesForMixedTurn(text) {
  return redactSensitiveIdentifiers(String(text ?? ''))
    .replace(CODE_FENCE_RE, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * TPN vs DMN 双轨洁净门禁（含混合情绪-工程轮剥代码 + 64D 线性关系/技术轴判别）。
 *
 * @param {{promptText?:string, replyText?:string, zStyleWhitened?:ArrayLike<number>|null}} turn
 * @returns {{route:'tpn'|'dmn', reason:string, cleanText:string}}
 */
export function classifyTpnVsDmnTurn({ promptText = '', replyText = '', zStyleWhitened = null } = {}) {
  const cleanText = stripCodeFencesForMixedTurn(replyText)
  if (cleanText.length < 16) {
    return { route: 'tpn', reason: 'too-short-or-code-fence', cleanText: '' }
  }
  const cleanPrompt = stripCodeFencesForMixedTurn(promptText)
  const combined = cleanPrompt ? `${cleanPrompt} ${cleanText}` : cleanText
  if (hasStrongCodeShape(cleanText) || computeCodeDensity(cleanText) >= 0.35) {
    return { route: 'tpn', reason: 'code-or-telemetry', cleanText: '' }
  }
  if (zStyleWhitened && zStyleWhitened.length === JEPA_V4_STYLE_DIM) {
    const relTechProj = dotUnit(zStyleWhitened, V_REL_TECH_64)
    if (relTechProj < THETA_REL_TECH && !PERSONAL_PRONOUN_RE.test(combined)) {
      return { route: 'tpn', reason: 'linear-tech-axis', cleanText: '' }
    }
  }
  return { route: 'dmn', reason: 'conversational', cleanText }
}

/**
 * M3 反谄媚门控：Cone ∩ Half-Space 拦截 + 0.90 正交剥离。
 * 对「礼貌但有原则反驳」（p_rel < 0）给予 1.5x 权重并零误伤。
 */
export function evaluateM3AntiSycophancy(zStyleWhitened) {
  if (!zStyleWhitened || zStyleWhitened.length !== JEPA_V4_STYLE_DIM) {
    return { admitted: false, cAbs: 0, pRel: 0, weight: 0, zClean: null }
  }
  const z = l2NormFloat32(zStyleWhitened)
  if (!z) return { admitted: false, cAbs: 0, pRel: 0, weight: 0, zClean: null }
  const cAbs = dotUnit(z, Z_SYC_AX_64)
  const pRel = dotUnit(z, V_SYC_64)
  if (cAbs > THETA_ABS && pRel > THETA_REL) {
    return { admitted: false, cAbs, pRel, weight: 0, zClean: null }
  }
  const weight = (cAbs > THETA_ABS - 0.06 && pRel > THETA_REL - 0.06)
    ? 0.25
    : (pRel < -0.05 ? 1.5 : 1.0)
  const strip = ORTH_STRIP_ALPHA * Math.max(0, pRel - THETA_REL)
  const stripped = new Float32Array(JEPA_V4_STYLE_DIM)
  for (let i = 0; i < JEPA_V4_STYLE_DIM; i++) {
    stripped[i] = z[i] - strip * V_SYC_64[i]
  }
  const zClean = l2NormFloat32(stripped) ?? z
  return { admitted: true, cAbs, pRel, weight, zClean }
}

/** 初始化 64D 慢性格向光向量 c_persona 状态（256 B float32） */
export function createInitialCPersonaState() {
  return {
    dim: JEPA_V4_STYLE_DIM,
    count: 0,
    mVec64: new Array(JEPA_V4_STYLE_DIM).fill(0),
    cPersona64: new Array(JEPA_V4_STYLE_DIM).fill(0),
  }
}

export function sanitizeCPersonaState(raw) {
  const base = createInitialCPersonaState()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base
  const count = Number.isInteger(raw.count) && raw.count >= 0 ? raw.count : 0
  const mVec64 = Array.isArray(raw.mVec64) && raw.mVec64.length === JEPA_V4_STYLE_DIM
    ? raw.mVec64.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0))
    : base.mVec64
  const normM = l2NormFloat32(mVec64)
  const cPersona64 = normM
    ? Array.from(normM)
    : (Array.isArray(raw.cPersona64) && raw.cPersona64.length === JEPA_V4_STYLE_DIM
        ? Array.from(l2NormFloat32(raw.cPersona64) ?? base.cPersona64)
        : base.cPersona64)
  return { dim: JEPA_V4_STYLE_DIM, count, mVec64, cPersona64 }
}

/** 在线 γ=0.99 指数遗忘更新 64D c_persona（带 ||m_t|| >= 1e-3 护栏防零向量坍缩） */
export function stepCPersona64(prevRaw, zClean, weight = 1.0, { gamma = C_PERSONA_GAMMA } = {}) {
  const prev = sanitizeCPersonaState(prevRaw)
  if (!zClean || zClean.length !== JEPA_V4_STYLE_DIM || !Number.isFinite(weight) || weight <= 0) {
    return prev
  }
  const g = clamp(Number.isFinite(gamma) ? gamma : C_PERSONA_GAMMA, 0.5, 0.999)
  const nextM = new Array(JEPA_V4_STYLE_DIM)
  let sumSq = 0
  for (let i = 0; i < JEPA_V4_STYLE_DIM; i++) {
    const v = g * prev.mVec64[i] + weight * Number(zClean[i])
    nextM[i] = Number.isFinite(v) ? v : 0
    sumSq += nextM[i] * nextM[i]
  }
  const norm = Math.sqrt(sumSq)
  let nextC = prev.cPersona64
  if (norm >= 1e-3) {
    const inv = 1 / norm
    nextC = nextM.map((v) => v * inv)
  } else if (prev.count === 0) {
    nextC = Array.from(l2NormFloat32(zClean) ?? prev.cPersona64)
  }
  return {
    dim: JEPA_V4_STYLE_DIM,
    count: prev.count + 1,
    mVec64: nextM,
    cPersona64: nextC,
  }
}

function similarityForCoreset(a, b) {
  if (Array.isArray(a?.zaStyleW) && Array.isArray(b?.zaStyleW) && a.zaStyleW.length === b.zaStyleW.length) {
    return dotUnit(a.zaStyleW, b.zaStyleW)
  }
  if (Array.isArray(a?.field) && Array.isArray(b?.field) && a.field.length === b.field.length) {
    return cosineSimilarity(a.field, b.field)
  }
  return 0
}

/**
 * M4 Coreset-128 最大余弦冗余淘汰入池（原地修改并返回 { inserted, evictedId }）。
 */
export function insertDmnCoreset128(pool, entry, maxCap = DMN_CORESET_MAX) {
  if (!Array.isArray(pool) || !entry || typeof entry.text !== 'string') {
    return { inserted: false, evictedId: null }
  }
  if (pool.some((x) => x.text === entry.text)) {
    return { inserted: false, evictedId: null }
  }
  const cap = Number.isInteger(maxCap) && maxCap > 1 ? maxCap : DMN_CORESET_MAX
  let evictedId = null
  if (pool.length >= cap) {
    let dropIdx = 0
    let worstMaxSim = -Infinity
    for (let i = 0; i < pool.length; i++) {
      let maxSim = -2
      for (let j = 0; j < pool.length; j++) {
        if (i === j) continue
        const s = similarityForCoreset(pool[i], pool[j])
        if (s > maxSim) maxSim = s
      }
      if (maxSim > worstMaxSim) {
        worstMaxSim = maxSim
        dropIdx = i
      }
    }
    const [removed] = pool.splice(dropIdx, 1)
    evictedId = removed?.id ?? null
  }
  pool.push(entry)
  return { inserted: true, evictedId }
}

/**
 * V4 双键切片精排（b35: 0.65 * sit_sim + 0.35 * sty_sim - 0.20 * max(0, cos_syc) - 0.04 * used + MMR=0.72）。
 * 返回数组按 U 型 Recency 位序（最高分排在最末）。
 */
export function selectDmnSlicesV4({
  zPredQueryW,
  cPersona64 = null,
  pool = [],
  usedCounts = null,
  curTurn = 0,
  excludeRecentTurns = 3,
  maxItems = 2,
  mmrLambda = DMN_MMR_LAMBDA,
} = {}) {
  if (!Array.isArray(pool) || !pool.length || !zPredQueryW || zPredQueryW.length !== JEPA_V4_PRED_DIM) {
    return []
  }
  const qPred = l2NormFloat32(zPredQueryW)
  if (!qPred) return []
  const cPers = cPersona64 && cPersona64.length === JEPA_V4_STYLE_DIM ? l2NormFloat32(cPersona64) : null
  const limit = Number.isInteger(maxItems) && maxItems > 0 ? Math.min(maxItems, 2) : 2
  const lam = clamp(Number.isFinite(mmrLambda) ? mmrLambda : DMN_MMR_LAMBDA, 0.3, 0.95)
  const recencyExclude = Number.isInteger(excludeRecentTurns) && excludeRecentTurns >= 0 ? excludeRecentTurns : 3

  const scored = []
  for (const item of pool) {
    if (!item || typeof item.text !== 'string') continue
    if (curTurn > 0 && Number.isInteger(item.turnCount) && curTurn - item.turnCount <= recencyExclude && curTurn >= item.turnCount) {
      continue
    }
    if (!Array.isArray(item.zPredW) || item.zPredW.length !== JEPA_V4_PRED_DIM) continue
    if (!Array.isArray(item.zaStyleW) || item.zaStyleW.length !== JEPA_V4_STYLE_DIM) continue
    const sitSim = dotUnit(qPred, item.zPredW)
    const stySim = cPers ? dotUnit(cPers, item.zaStyleW) : 0
    const sycPen = DMN_SYC_PENALTY * Math.max(0, dotUnit(item.zaStyleW, V_SYC_64))
    const rawId = String(item.id ?? '')
    const used = (usedCounts && typeof usedCounts.get === 'function')
      ? (usedCounts.get(rawId) ?? 0)
      : (usedCounts && Object.hasOwn(usedCounts, rawId) ? (Number(usedCounts[rawId]) || 0) : 0)
    const coolPen = DMN_COOLDOWN_PENALTY * Math.max(0, used)
    const score = DMN_B35_SIT_WEIGHT * sitSim + DMN_B35_STY_WEIGHT * stySim - sycPen - coolPen
    scored.push({ score, item })
  }
  if (!scored.length) return []

  scored.sort((a, b) => (b.score - a.score) || String(a.item.id).localeCompare(String(b.item.id)))
  const remaining = [...scored]
  const picked = []
  while (picked.length < limit && remaining.length > 0) {
    let bestIdx = 0
    let bestMmr = -Infinity
    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i]
      let maxDup = 0
      for (const prev of picked) {
        const dup = Math.max(0, dotUnit(cand.item.zaStyleW, prev.zaStyleW))
        if (dup > maxDup) maxDup = dup
      }
      const mmr = lam * cand.score - (1 - lam) * maxDup
      if (mmr > bestMmr) {
        bestMmr = mmr
        bestIdx = i
      }
    }
    const [chosen] = remaining.splice(bestIdx, 1)
    picked.push(chosen.item)
  }

  // 记录轮次频次衰减冷却（有界外层持久化，防原型键注入）
  if (usedCounts) {
    for (const p of picked) {
      const pid = String(p?.id ?? '')
      if (!pid || pid === '__proto__' || pid === 'constructor' || pid === 'prototype') continue
      if (typeof usedCounts.set === 'function') usedCounts.set(pid, (usedCounts.get(pid) ?? 0) + 1)
      else usedCounts[pid] = (Number(usedCounts[pid]) || 0) + 1
    }
  }
  return picked.reverse()
}

export function classifyTurnTension(promptText = '', replyText = '') {
  const s = `${String(promptText ?? '')} ${String(replyText ?? '')}`.trim()
  return HIGH_TENSION_QUERY_RE.test(s) ? 'high_tension' : 'casual'
}

/**
 * 确定性 32D z_pred 球面 K=3 聚类，并仅保留高张力显著高于基线的 1–2 个高张力簇。
 */
export function clusterHighTensionSituations(items, { k = 3, seed = 42 } = {}) {
  const valid = (Array.isArray(items) ? items : []).filter(
    (it) => it && Array.isArray(it.zPredW) && it.zPredW.length === JEPA_V4_PRED_DIM,
  )
  if (valid.length < Math.max(k, 6)) {
    return { ok: false, reason: 'insufficient-v4-samples', allCentroids32: [], clusters: [], retainedClusters: [] }
  }
  const vecs = valid.map((it) => l2NormFloat32(it.zPredW)).filter(Boolean)
  if (vecs.length < Math.max(k, 6)) {
    return { ok: false, reason: 'invalid-v4-vectors', allCentroids32: [], clusters: [], retainedClusters: [] }
  }

  let h = (seed >>> 0) || 1
  const nextRand = () => {
    h ^= h << 13
    h ^= h >>> 17
    h ^= h << 5
    return (h >>> 0) / 4294967296
  }

  // Deterministic spherical k-means++
  const centers = [Array.from(vecs[Math.floor(nextRand() * vecs.length)])]
  for (let c = 1; c < k; c++) {
    const weights = new Array(vecs.length)
    let wSum = 0
    for (let i = 0; i < vecs.length; i++) {
      let maxSim = -1
      for (const ctr of centers) {
        const s = dotUnit(vecs[i], ctr)
        if (s > maxSim) maxSim = s
      }
      const d = Math.max(1 - maxSim, 1e-6)
      weights[i] = d
      wSum += d
    }
    let r = nextRand() * wSum
    let pick = vecs.length - 1
    for (let i = 0; i < vecs.length; i++) {
      r -= weights[i]
      if (r <= 0) { pick = i; break }
    }
    centers.push(Array.from(vecs[pick]))
  }

  const labels = new Array(vecs.length).fill(0)
  for (let iter = 0; iter < 30; iter++) {
    let changed = false
    for (let i = 0; i < vecs.length; i++) {
      let bestC = 0
      let bestSim = -Infinity
      for (let c = 0; c < k; c++) {
        const s = dotUnit(vecs[i], centers[c])
        if (s > bestSim) { bestSim = s; bestC = c }
      }
      if (labels[i] !== bestC) { labels[i] = bestC; changed = true }
    }
    if (!changed && iter > 0) break
    for (let c = 0; c < k; c++) {
      const acc = new Float32Array(JEPA_V4_PRED_DIM)
      let cnt = 0
      for (let i = 0; i < vecs.length; i++) {
        if (labels[i] !== c) continue
        cnt++
        for (let d = 0; d < JEPA_V4_PRED_DIM; d++) acc[d] += vecs[i][d]
      }
      if (cnt > 0) {
        const norm = l2NormFloat32(acc)
        if (norm) centers[c] = Array.from(norm)
      }
    }
  }

  let totalHighTension = 0
  const tensionFlags = valid.map((it) => {
    const ht = it.tension === 'high_tension' || classifyTurnTension(it.promptText, it.text) === 'high_tension'
    if (ht) totalHighTension++
    return ht
  })
  const baselineRate = totalHighTension / valid.length

  const clusters = []
  for (let c = 0; c < k; c++) {
    const members = []
    let htCount = 0
    for (let i = 0; i < valid.length; i++) {
      if (labels[i] !== c) continue
      members.push({ item: valid[i], sitSim: dotUnit(vecs[i], centers[c]), isHighTension: tensionFlags[i] })
      if (tensionFlags[i]) htCount++
    }
    const htRatio = members.length ? htCount / members.length : 0
    members.sort((a, b) => b.sitSim - a.sitSim)
    clusters.push({
      clusterId: c,
      count: members.length,
      highTensionCount: htCount,
      highTensionRatio: Math.round(htRatio * 10000) / 10000,
      centroid32: centers[c],
      samples: members.slice(0, 6).map((m) => ({
        q: String(m.item.promptText ?? ''),
        a: String(m.item.text ?? ''),
      })),
    })
  }

  const threshold = Math.max(0.38, baselineRate + 0.08)
  const qualifying = clusters
    .filter((cl) => cl.count >= 2 && cl.highTensionRatio >= threshold)
    .sort((a, b) => b.highTensionRatio - a.highTensionRatio || b.count - a.count)
    .slice(0, 2)

  // Guarantee at least 1 highest-tension cluster when trajectory actually contains high-tension turns
  const retainedClusters = qualifying.length > 0
    ? qualifying
    : (totalHighTension > 0
        ? [clusters.slice().filter((cl) => cl.count >= 2).sort((a, b) => b.highTensionRatio - a.highTensionRatio)[0]].filter(Boolean)
        : [])

  return {
    ok: true,
    baselineRate: Math.round(baselineRate * 10000) / 10000,
    allCentroids32: centers,
    clusters,
    retainedClusters,
  }
}

/** 构造休眠期 Auto-Adj v2 常驻口语寄存器蒸馏提示词（≤32 字 + 反议论文/反客服护栏） */
export function buildAutoAdjV2Prompt(samples = []) {
  const list = (Array.isArray(samples) ? samples : []).slice(0, 12)
  const body = list.map((s, idx) => (
    s?.q ? `${idx + 1}. 问「${s.q}」答「${s.a}」` : `${idx + 1}. 「${s?.a ?? ''}」`
  )).join('\n')
  return [
    '你是客观的对话语感分析师。请根据以下历史回复片段，凝练总结该说话者常驻的口语语气与第一人称互动习惯（Auto-Adj v2）。',
    '',
    '【历史对话片段】',
    body,
    '',
    '【硬性要求】',
    '1. 只描述日常口语节奏、接茬/自嘲或直给习惯，切忌端架子做正反辩证总结或客服式反问要背景；',
    '2. 纯中文 ≤32 字，禁止抽象道德形容词（如“善良正直、值得信赖”），禁止人名/剧名/说教词；',
    '3. 直接输出这 1 句话，不要编号或引号。',
  ].join('\n')
}

/** 校验并清洗 Auto-Adj v2（4–32 字，拒说教词与抽象道德模板，敏感信息脱敏） */
export function sanitizeAutoAdjV2(rawText) {
  if (typeof rawText !== 'string') return null
  const clean = redactSensitiveIdentifiers(rawText)
    .replace(/^【[^】]{1,20}】\s*/g, '')
    .replace(/^[「“"'`\s]+|[」”"'`\s]+$/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (clean.length < 4 || PREACHY_VERB_RE.test(clean) || PLOT_STORY_RE.test(clean)) return null
  if (clean.length <= AUTO_ADJ_V2_MAX_CHARS) return clean
  const cut = clean.slice(0, AUTO_ADJ_V2_MAX_CHARS)
  const brk = Math.max(cut.lastIndexOf('，'), cut.lastIndexOf('、'), cut.lastIndexOf('；'))
  const trimmed = (brk >= 12 ? cut.slice(0, brk) : cut.slice(0, AUTO_ADJ_V2_MAX_CHARS - 1)).replace(/[，、；：]+$/, '')
  return trimmed.length >= 4 ? `${trimmed}。`.slice(0, AUTO_ADJ_V2_MAX_CHARS) : null
}

/** 构造高张力单句姿态微调蒸馏提示词（≤18 字，硬禁“先…再…”与剧情词） */
export function buildHighTensionDeltaPrompt(positives = [], negatives = []) {
  const posTxt = positives.slice(0, 6).map((s, i) => `  + ${i + 1}. 问「${s.q ?? ''}」答「${s.a ?? ''}」`).join('\n')
  const negTxt = negatives.slice(0, 4).map((s, i) => `  - ${i + 1}. 问「${s.q ?? ''}」答「${s.a ?? ''}」`).join('\n')
  return [
    '你是客观的对话姿态分析师。对比高张力情境正例与普通闲聊负例，提炼 1 条极短的单句交互姿态微调。',
    '',
    '【高张力正例】',
    posTxt,
    '',
    '【普通负例】',
    negTxt,
    '',
    '【硬性要求】',
    '1. ≤18 个汉字，单句纯姿态微调（例：遇质疑或吐槽时，用第一人称自嘲接茬，不讲大道理）；',
    '2. 严禁使用「当……时，先……，再……」两步扩写句式；',
    '3. 严禁出现具体剧情/内容动词（「转述自身委屈」「补充自身经历」等）及说教词（「教育/点醒/纠正/批评」）；',
    '4. 直接输出这 1 条，不要前缀或引号。',
  ].join('\n')
}

/** 校验并清洗 τ_high 单句姿态微调（≤18 字，硬拒两步公式、剧情动作词与说教词） */
export function sanitizePostureMicroShift(rawText) {
  if (typeof rawText !== 'string') return null
  const clean = redactSensitiveIdentifiers(rawText)
    .replace(/^【[^】]{1,20}】\s*/g, '')
    .replace(/^[「“"'`\s]+|[」”"'`\s]+$/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (clean.length < 4 || clean.length > POSTURE_DELTA_MAX_CHARS) return null
  if (TWO_STEP_FORMULA_RE.test(clean) || PLOT_STORY_RE.test(clean) || PREACHY_VERB_RE.test(clean)) {
    return null
  }
  return clean
}

/**
 * 在线 `τ_high ∈ [0.38, 0.45]` + `margin >= 0.06` + `2`-turn 会话冷却门控。
 */
export function evaluateHighTensionGate(zPredQueryW, disposition, opts = {}) {
  const convId = typeof opts.convId === 'string' && opts.convId ? opts.convId : '_default'
  const tauHigh = clamp(Number.isFinite(opts.tauHigh) ? opts.tauHigh : TAU_HIGH_DEFAULT, TAU_HIGH_BOUNDS[0], TAU_HIGH_BOUNDS[1])
  const marginMin = Number.isFinite(opts.marginMin) ? opts.marginMin : TAU_HIGH_MARGIN_MIN
  const cooldownTurns = Number.isInteger(opts.cooldownTurns) && opts.cooldownTurns >= 0 ? opts.cooldownTurns : TAU_HIGH_COOLDOWN_TURNS
  const turnCount = Number.isInteger(opts.turnCount) ? opts.turnCount : 0
  const useCooldown = opts.useCooldown !== false

  const allCentroids = Array.isArray(disposition?.allCentroids32) ? disposition.allCentroids32 : []
  const highClusters = Array.isArray(disposition?.highTensionClusters) ? disposition.highTensionClusters : []
  if (!zPredQueryW || zPredQueryW.length !== JEPA_V4_PRED_DIM || allCentroids.length < 2 || highClusters.length === 0) {
    return { fired: false, clusterId: null, text: '', reason: 'no-high-tension-clusters' }
  }
  const qVec = l2NormFloat32(zPredQueryW)
  if (!qVec) return { fired: false, clusterId: null, text: '', reason: 'zero-query-vec' }

  const sims = allCentroids.map((c, idx) => ({
    idx,
    sim: (Array.isArray(c) && c.length === JEPA_V4_PRED_DIM) ? dotUnit(qVec, c) : -2,
  }))
  sims.sort((a, b) => b.sim - a.sim)
  const top1 = sims[0]
  const top2 = sims[1]
  const margin = top1.sim - top2.sim

  const matched = highClusters.find((hc) => hc && hc.clusterId === top1.idx && typeof hc.postureDelta === 'string' && hc.postureDelta.trim())
  if (!matched) {
    return { fired: false, clusterId: null, text: '', top1: top1.sim, margin, reason: 'top1-not-high-tension' }
  }
  if (top1.sim < tauHigh || margin < marginMin) {
    return { fired: false, clusterId: null, text: '', top1: top1.sim, margin, reason: 'below-tau-or-margin' }
  }

  const gateMap = disposition?.gateStateByConv && typeof disposition.gateStateByConv === 'object' ? disposition.gateStateByConv : null
  if (useCooldown && cooldownTurns > 0 && gateMap && Object.hasOwn(gateMap, convId)) {
    const prev = gateMap[convId]
    if (prev && Number.isInteger(prev.lastFiredTurn) && turnCount >= prev.lastFiredTurn && (turnCount - prev.lastFiredTurn) <= cooldownTurns) {
      return { fired: false, clusterId: null, text: '', top1: top1.sim, margin, reason: 'session-cooldown' }
    }
  }

  return {
    fired: true,
    clusterId: matched.clusterId,
    text: matched.postureDelta,
    top1: Math.round(top1.sim * 10000) / 10000,
    margin: Math.round(margin * 10000) / 10000,
    reason: `fired_c${matched.clusterId}`,
  }
}

/**
 * 组装 V4 动态 C2 尾部（严格保底挂载常驻 Auto-Adj v2，绝不置空尾；仅触发时追加 ≤18 字姿态微调）。
 */
export function composeV4DynamicC2Tail({ slicesSuffix = '', voiceRegisterBaseline = '', firedPostureDelta = '' } = {}) {
  const parts = []
  const sliceClean = String(slicesSuffix ?? '').trim()
  if (sliceClean) parts.push(sliceClean)
  const baseClean = sanitizeAutoAdjV2(voiceRegisterBaseline)
  const deltaClean = sanitizePostureMicroShift(firedPostureDelta)
  if (baseClean || deltaClean) {
    const voiceLines = ['[无相 · 说话语感基底（常驻寄存器）]']
    if (baseClean) voiceLines.push(`- ${baseClean}`)
    if (deltaClean) voiceLines.push(`- 此刻互动微调：${deltaClean}`)
    parts.push(voiceLines.join('\n'))
  }
  return parts.join('\n\n')
}

export function deterministicSliceId(text, turnCount = 0) {
  return `utt-${fnv1a32(`${turnCount}:${String(text ?? '')}`).toString(16).padStart(8, '0')}`
}
