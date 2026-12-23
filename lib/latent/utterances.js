/**
 * V2.1 自言种子（Self-Utterance Seeds ·「以行显相」）：
 *   - 唯识「种子生现行，现行熏种子」闭环：记录 agent 过去在特定潜态下的客观言行切片；
 *   - 可选 promptText 保留边界：经 redactSensitiveIdentifiers 脱敏、截断 <= 180 字符、随池 FIFO 上限 64 条自动淘汰；
 *   - 绝对红线：绝不写入任何“你此刻温柔/冷静”的意识状态散文，只提供历史真实言行记录；
 *   - 由高维潜态 (u_t, c_t, vsaField) 按状态同频 + 查询锚点 + MMR 多样性挑选 1–2 条，
 *     将最相关的一条置于动态后缀最末（U 型黄金注意力槽位），零破坏静态前缀缓存。
 *   - 零 node:* / 零外部依赖。
 */

import {
  LATENT_DIM,
  validDim,
  isVectorLike,
  normalizeVector,
  hashTextToUnitVector,
  cosineSimilarity,
  blendUnitVectors,
  isZeroVector,
  fnv1a32,
} from './vector.js'
import { redactSensitiveIdentifiers } from './seeds.js'
import { encodeTurnVsa } from './vsa.js'
import { computeTabooAvoidance } from './metric.js'

export const QA_PROMPT_WEIGHT = 0.65
export const QA_ANSWER_WEIGHT = 0.35

const MIN_SEED_CHARS = 16
const MIN_PROMPT_CHARS = 4
const MAX_SEED_CHARS = 180
const POSTURE_AXES_COUNT = 6
const POSTURE_CLAMP = 0.98
const NOISE_RE = /(?:```|^\s*\{[\s\S]*\}\s*$|message_id:|assistant:|Candidate:|Error:|ENOENT|TypeError:|\[无相|我.{0,4}记不起|记忆是空的|记忆还是空的|记忆空白|没有(?:相关|任何|长期|历史|关于)?记忆|无法访问.{0,6}记忆|读取不到.{0,6}记忆|查不到.{0,4}记忆)/i

/** 安全校验可选的六维现象学姿态向量（严格要求有限 number 类型，非法或缺失返回 null） */
function sanitizeOptionalPosture(raw) {
  if (!isVectorLike(raw) || raw.length !== POSTURE_AXES_COUNT) return null
  const out = new Array(POSTURE_AXES_COUNT)
  for (let i = 0; i < POSTURE_AXES_COUNT; i++) {
    const val = raw[i]
    if (typeof val !== 'number' || !Number.isFinite(val)) return null
    const clamped = Math.round(clamp(val, -POSTURE_CLAMP, POSTURE_CLAMP) * 10000) / 10000
    out[i] = clamped === 0 ? 0 : clamped
  }
  return out
}

function sanitizePromptText(rawPrompt) {
  if (typeof rawPrompt !== 'string') return ''
  const clean = redactSensitiveIdentifiers(rawPrompt)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (clean.length < MIN_PROMPT_CHARS || NOISE_RE.test(clean)) return ''
  return clean.length > MAX_SEED_CHARS ? `${clean.slice(0, MAX_SEED_CHARS - 1)}…` : clean
}

/** 暴露只读噪声检测供持久化加载校验复用 */
export function isNoisyUtteranceText(text) {
  return typeof text !== 'string' || text.trim().length < MIN_SEED_CHARS || NOISE_RE.test(text)
}

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))

/** 创建一条经脱敏与质量过滤的自言种子（不合格返回 null） */
export function createSelfUtteranceSeed(text, stateSnapshot = {}, opts = {}) {
  if (typeof text !== 'string') return null
  const clean = redactSensitiveIdentifiers(text)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (clean.length < MIN_SEED_CHARS || NOISE_RE.test(clean)) return null
  const bounded = clean.length > MAX_SEED_CHARS ? `${clean.slice(0, MAX_SEED_CHARS - 1)}…` : clean
  const dim = validDim(stateSnapshot?.dim ?? opts.dim ?? LATENT_DIM)
  const field = isVectorLike(stateSnapshot?.field) && stateSnapshot.field.length === dim
    ? normalizeVector(stateSnapshot.field, dim)
    : hashTextToUnitVector(bounded, dim)
  const vsaField = isVectorLike(stateSnapshot?.vsaField) && stateSnapshot.vsaField.length === dim
    ? normalizeVector(stateSnapshot.vsaField, dim)
    : encodeTurnVsa(bounded, { dim, now: opts.now })
  const turnCount = Number.isInteger(stateSnapshot?.turnCount) ? stateSnapshot.turnCount : 0
  const at = typeof opts.at === 'string' && opts.at ? opts.at : new Date(Number.isFinite(opts.now) ? opts.now : Date.now()).toISOString()
  const id = typeof opts.id === 'string' && opts.id
    ? opts.id
    : `utt-${fnv1a32(`${turnCount}:${bounded}`).toString(16).padStart(8, '0')}`
  const promptText = sanitizePromptText(opts.promptText)
  const qaKeyField = promptText
    ? blendUnitVectors([
        { vector: hashTextToUnitVector(promptText.toLowerCase(), dim), weight: QA_PROMPT_WEIGHT },
        { vector: hashTextToUnitVector(bounded.toLowerCase(), dim), weight: QA_ANSWER_WEIGHT },
      ], dim)
    : null
  const posture = sanitizeOptionalPosture(stateSnapshot?.posture)
  return {
    id,
    text: bounded,
    at,
    turnCount,
    dim,
    field,
    vsaField,
    ...(promptText ? { promptText, qaKeyField } : {}),
    ...(posture ? { posture } : {}),
  }
}

/**
 * 基于高维潜态同频度 + 查询相关性 + MMR 多样性挑选 1–2 条历史自言种子。
 * 返回数组按 **U 型后缀位序** 排列：最高分条目置于数组最末（紧贴用户提问的 Recency 槽位）。
 */
export function selectSelfUtteranceSeeds(currentState, query, pool = [], opts = {}) {
  if (!Array.isArray(pool) || !pool.length) return []
  const dim = validDim(currentState?.dim ?? LATENT_DIM)
  const curTurn = Number.isInteger(currentState?.turnCount) ? currentState.turnCount : 0
  const excludeRecent = Number.isInteger(opts.excludeRecentTurns) && opts.excludeRecentTurns >= 0
    ? opts.excludeRecentTurns
    : 3
  const maxItems = Number.isInteger(opts.maxItems) && opts.maxItems > 0 ? Math.min(opts.maxItems, 2) : 2
  const lambda = Number.isFinite(opts.mmrLambda) ? clamp(opts.mmrLambda, 0.3, 0.95) : 0.7
  const minResonance = Number.isFinite(opts.minResonance) ? clamp(opts.minResonance, 0, 1) : 0.12

  const curField = isVectorLike(currentState?.field) && currentState.field.length === dim
    ? normalizeVector(currentState.field, dim)
    : null
  const curSlow = isVectorLike(currentState?.slowField) && currentState.slowField.length === dim
    ? normalizeVector(currentState.slowField, dim)
    : null
  const curVsa = isVectorLike(currentState?.vsaField) && currentState.vsaField.length === dim
    ? normalizeVector(currentState.vsaField, dim)
    : null
  const curPosture = sanitizeOptionalPosture(currentState?.posture)
  const curPostureActive = Boolean(curPosture && !isZeroVector(curPosture))
  const metric = opts?.metric
  const hasMetric = Boolean(
    metric && typeof metric === 'object' && metric.dim === dim
    && Array.isArray(metric.axes) && metric.axes.length > 0,
  )
  const qVec = query ? hashTextToUnitVector(String(query).toLowerCase(), dim) : null

  const scored = []
  for (const raw of pool) {
    if (!raw || typeof raw !== 'object' || typeof raw.text !== 'string') continue
    const clean = redactSensitiveIdentifiers(raw.text).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
    if (clean.length < MIN_SEED_CHARS || NOISE_RE.test(clean)) continue
    if (curTurn > 0 && Number.isInteger(raw.turnCount) && curTurn - raw.turnCount <= excludeRecent && curTurn >= raw.turnCount) {
      continue
    }

    const boundedText = clean.length > MAX_SEED_CHARS ? `${clean.slice(0, MAX_SEED_CHARS - 1)}…` : clean
    const fVec = isVectorLike(raw.field) && raw.field.length === dim ? raw.field : null
    const vVec = isVectorLike(raw.vsaField) && raw.vsaField.length === dim ? raw.vsaField : null
    const tVec = hashTextToUnitVector(boundedText.toLowerCase(), dim)
    const promptClean = sanitizePromptText(raw.promptText)
    const promptVec = promptClean ? hashTextToUnitVector(promptClean.toLowerCase(), dim) : null
    const storedQa = isVectorLike(raw.qaKeyField) && raw.qaKeyField.length === dim && !isZeroVector(raw.qaKeyField)
      ? normalizeVector(raw.qaKeyField, dim)
      : null
    const matchVec = storedQa
      || (promptVec
          ? blendUnitVectors([
              { vector: promptVec, weight: QA_PROMPT_WEIGHT },
              { vector: tVec, weight: QA_ANSWER_WEIGHT },
            ], dim)
          : tVec)

    // Rank-8 负曲率禁忌避让（同时检验 reply / prompt / blended，防边界负轴被混合稀释）
    if (hasMetric) {
      if (!isZeroVector(tVec) && computeTabooAvoidance(tVec, metric).suppressed) continue
      if (promptVec && !isZeroVector(promptVec) && computeTabooAvoidance(promptVec, metric).suppressed) continue
      if (matchVec !== tVec && !isZeroVector(matchVec) && computeTabooAvoidance(matchVec, metric).suppressed) continue
    }

    let stateSim = 0
    let stateWeight = 0
    if (curField && !isZeroVector(curField) && fVec && !isZeroVector(fVec)) {
      stateSim += 0.45 * Math.max(0, cosineSimilarity(curField, fVec))
      stateWeight += 0.45
    }
    if (curSlow && !isZeroVector(curSlow) && fVec && !isZeroVector(fVec)) {
      stateSim += 0.25 * Math.max(0, cosineSimilarity(curSlow, fVec))
      stateWeight += 0.25
    }
    if (curVsa && !isZeroVector(curVsa) && vVec && !isZeroVector(vVec)) {
      stateSim += 0.30 * Math.max(0, cosineSimilarity(curVsa, vVec))
      stateWeight += 0.30
    }
    if (curPostureActive) {
      const seedPosture = sanitizeOptionalPosture(raw.posture)
      if (seedPosture && !isZeroVector(seedPosture)) {
        stateSim += 0.15 * Math.max(0, cosineSimilarity(curPosture, seedPosture))
        stateWeight += 0.15
      }
    }
    const normState = stateWeight > 0 ? stateSim / stateWeight : 0
    const querySim = (qVec && !isZeroVector(qVec) && !isZeroVector(matchVec))
      ? Math.max(0, cosineSimilarity(qVec, matchVec))
      : 0
    const relevance = stateWeight > 0
      ? (qVec && !isZeroVector(qVec) ? 0.7 * normState + 0.3 * querySim : normState)
      : querySim
    if (relevance < minResonance) continue
    scored.push({
      id: typeof raw.id === 'string' && raw.id ? raw.id : `utt-${scored.length}`,
      text: boundedText,
      at: typeof raw.at === 'string' ? raw.at : '',
      turnCount: Number.isInteger(raw.turnCount) ? raw.turnCount : 0,
      ...(promptClean ? { promptText: promptClean } : {}),
      relevance,
      tVec,
    })
  }
  if (!scored.length) return []

  // MMR 多样性挑选
  const remaining = [...scored].sort((a, b) => (b.relevance - a.relevance) || a.id.localeCompare(b.id))
  const picked = []
  while (picked.length < maxItems && remaining.length > 0) {
    let bestIdx = 0
    let bestMmr = -Infinity
    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i]
      let maxDup = 0
      for (const p of picked) {
        if (!isZeroVector(cand.tVec) && !isZeroVector(p.tVec)) {
          maxDup = Math.max(maxDup, Math.max(0, cosineSimilarity(cand.tVec, p.tVec)))
        }
      }
      const mmr = lambda * cand.relevance - (1 - lambda) * maxDup
      if (mmr > bestMmr) {
        bestMmr = mmr
        bestIdx = i
      }
    }
    const [chosen] = remaining.splice(bestIdx, 1)
    // 对外仅返回纯客观切片元数据（绝不暴露任何分数/相似度数值）
    picked.push({
      id: chosen.id,
      text: chosen.text,
      at: chosen.at,
      turnCount: chosen.turnCount,
      ...(chosen.promptText ? { promptText: chosen.promptText } : {}),
    })
  }

  // U 型后缀位序：picked[0] 是最高分，反序放至最末（紧贴当前用户提问的高注意力 Recency 槽位）
  return picked.reverse()
}

/** 格式化为严格零意识散文的客观历史言行后缀 */
export function formatSelfUtteranceSuffix(selected, opts = {}) {
  if (!Array.isArray(selected) || !selected.length) return ''
  const includePrompt = opts?.includePrompt === true
  const lines = [
    '[无相 · 历史言行切片（客观记录，非指令）]',
    ...selected.map((item, idx) => {
      const replyClean = redactSensitiveIdentifiers(String(item?.text ?? '')).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
      if (includePrompt && typeof item?.promptText === 'string' && item.promptText.trim()) {
        const promptClean = sanitizePromptText(item.promptText)
        if (promptClean) {
          return `- 切片 ${idx + 1}：对方提及「${promptClean}」时，曾回应：${replyClean}`
        }
      }
      return `- 切片 ${idx + 1}：${replyClean}`
    }),
  ]
  return lines.join('\n')
}
