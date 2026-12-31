/**
 * V2.2 先天性格热力学先验（Temperament Prior · 零 GPU / 零 LLM / 零 node:*）。
 *
 * 将初始人格设定（selfDescription / coreTraits / tone / taboos）确定性映射为
 * 两个无量纲物理常数：
 *   - T0     ∈ [0.10, 0.35]：热涨落温度（越高越富有即兴跳跃感，越低越克制稳健）
 *   - gamma0 ∈ [0.05, 0.35]：静默期退相干阻尼（越小余温驻留越久，越大更快回归基态）
 *
 * 哲学与工程边界：
 *   - 绝不向 LLM 注入性格打分或形容词；
 *   - 四档预设（calm / balanced / lively / vivid）+ auto（从初始人格确定性编译）。
 */

import { LATENT_DIM, hashTextToUnitVector, cosineSimilarity, isZeroVector, fnv1a32 } from './vector.js'

export const TEMPERAMENT_BOUNDS = Object.freeze({
  T0: Object.freeze([0.10, 0.35]),
  gamma0: Object.freeze([0.05, 0.35]),
})

export const TEMPERAMENT_PRESETS = Object.freeze({
  calm: Object.freeze({ T0: 0.12, gamma0: 0.28 }),
  balanced: Object.freeze({ T0: 0.20, gamma0: 0.18 }),
  lively: Object.freeze({ T0: 0.27, gamma0: 0.12 }),
  vivid: Object.freeze({ T0: 0.33, gamma0: 0.08 }),
})

const VALID_PRESETS = new Set(Object.keys(TEMPERAMENT_PRESETS))

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const round4 = (x) => {
  const r = Math.round(x * 10000) / 10000
  return r === 0 ? 0 : r
}

// 极性锚点：向量几何投影 + 有界词法命中（双信号经 tanh 融合，避免单字噪声）
const VIVID_TERMS = [
  '元气', '活泼', '热情', '女王', '霸道', '控制欲', '主动', '跳跃', '即兴', '撒娇', '调皮',
  '傲娇', '鲜活', '热烈', '直球', '黏人', '粘人', '占有欲', '灵动', '大胆', '嘴硬',
  'vivid', 'lively', 'playful', 'bold', 'spontaneous', 'energetic', 'dominant', 'assertive', 'sassy',
]
const CALM_TERMS = [
  '冷静', '克制', '沉稳', '安静', '淡定', '理性', '简约', '内敛', '温柔', '寡言', '佛系',
  '严谨', '平稳', '慢热', '柔和', '从容', '淡然', '低调', '简短', '客观',
  'calm', 'quiet', 'reserved', 'stoic', 'composed', 'gentle', 'minimal', 'rational', 'measured',
]
const LINGERING_TERMS = [
  '执着', '记仇', '惦记', '长情', '占有', '控制欲', '女王', '黏人', '粘人', '在乎', '深情',
  '偏爱', '傲娇', '撒娇', '思念', '不放手', '拉扯', '念旧', '羁绊', '专属',
  'attached', 'lingering', 'devoted', 'possessive', 'loyal', 'affectionate', 'yearning',
]
const DETACHED_TERMS = [
  '独立', '边界', '不打扰', '疏离', '客气', '理性', '简洁', '工具', '专业', '效率',
  '不粘人', '不黏人', '留白', '清冷', '淡漠', '公事公办', '勿扰', '少废话',
  'detached', 'independent', 'brief', 'professional', 'distant', 'minimal', 'cool',
]

const ANCHOR_VIVID = hashTextToUnitVector(VIVID_TERMS.join(' '), LATENT_DIM)
const ANCHOR_CALM = hashTextToUnitVector(CALM_TERMS.join(' '), LATENT_DIM)
const ANCHOR_LINGERING = hashTextToUnitVector(LINGERING_TERMS.join(' '), LATENT_DIM)
const ANCHOR_DETACHED = hashTextToUnitVector(DETACHED_TERMS.join(' '), LATENT_DIM)

function collectPersonaText(persona) {
  if (!persona || typeof persona !== 'object') return ''
  const parts = []
  if (typeof persona.selfDescription === 'string') parts.push(persona.selfDescription)
  if (typeof persona.tone === 'string') parts.push(persona.tone)
  if (Array.isArray(persona.coreTraits)) {
    for (const t of persona.coreTraits) {
      if (typeof t === 'string' && t.trim()) parts.push(t)
    }
  }
  // 注：taboos 表示「禁止什么」，不直接并入正向词法极性，避免「禁止粘人」反向拉高粘人极性。
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

function lexicalPolarity(lowerText, posTerms, negTerms) {
  // 先遮蔽常见否定前缀（如「不粘人」「不要撒娇」「禁止主动」），避免误计入正向词。
  let masked = lowerText
  for (const term of posTerms) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    masked = masked.replace(new RegExp(`(?:禁止|不要|别|不|非)${escaped}`, 'g'), ' ')
  }
  let pos = 0
  let neg = 0
  for (const term of posTerms) {
    if (masked.includes(term)) pos++
  }
  for (const term of negTerms) {
    if (lowerText.includes(term)) neg++
  }
  return (pos - neg) / 2.2
}

function nearestPreset(T0, gamma0) {
  let best = 'balanced'
  let bestDist = Infinity
  for (const [name, p] of Object.entries(TEMPERAMENT_PRESETS)) {
    const dt = (T0 - p.T0) / 0.25
    const dg = (gamma0 - p.gamma0) / 0.30
    const dist = dt * dt + dg * dg
    if (dist < bestDist) {
      bestDist = dist
      best = name
    }
  }
  return best
}

/**
 * 从初始人设字段确定性编译热涨落温度 T0 与相干阻尼 gamma0。
 *
 * @param {object|null|undefined} persona
 * @returns {{ T0: number, gamma0: number, source: 'auto'|'default', presetHint: string }}
 */
export function deriveTemperamentPrior(persona = null) {
  const merged = collectPersonaText(persona)
  if (!merged) {
    return {
      T0: TEMPERAMENT_PRESETS.balanced.T0,
      gamma0: TEMPERAMENT_PRESETS.balanced.gamma0,
      source: 'default',
      presetHint: 'balanced',
    }
  }

  const lower = merged.toLowerCase()
  const vec = hashTextToUnitVector(merged, LATENT_DIM)

  const vecEnergy = isZeroVector(vec)
    ? 0
    : (cosineSimilarity(vec, ANCHOR_VIVID) - cosineSimilarity(vec, ANCHOR_CALM)) * 2.4
  const lexEnergy = lexicalPolarity(lower, VIVID_TERMS, CALM_TERMS)
  // 双信号融合：词法稳定主控 + 向量几何细微调制，经 tanh 有界压缩到 (-1, 1)
  const energyAxis = Math.tanh(0.85 * lexEnergy + 0.55 * vecEnergy)

  const vecLinger = isZeroVector(vec)
    ? 0
    : (cosineSimilarity(vec, ANCHOR_LINGERING) - cosineSimilarity(vec, ANCHOR_DETACHED)) * 2.4
  const lexLinger = lexicalPolarity(lower, LINGERING_TERMS, DETACHED_TERMS)
  const lingerAxis = Math.tanh(0.85 * lexLinger + 0.55 * vecLinger)

  // 中点对应 balanced（T0=0.205, gamma0=0.185），沿 [-1, +1] 对称延展并严格夹紧边界
  const rawT0 = 0.205 + 0.14 * energyAxis
  const rawGamma0 = 0.185 - 0.125 * lingerAxis - 0.025 * energyAxis

  const T0 = round4(clamp(rawT0, TEMPERAMENT_BOUNDS.T0[0], TEMPERAMENT_BOUNDS.T0[1]))
  const gamma0 = round4(clamp(rawGamma0, TEMPERAMENT_BOUNDS.gamma0[0], TEMPERAMENT_BOUNDS.gamma0[1]))

  return {
    T0,
    gamma0,
    source: 'auto',
    presetHint: nearestPreset(T0, gamma0),
  }
}

/**
 * 解析生效的热力学先验配置（四档预设优先，否则走 auto 推导）。
 *
 * @param {string|null|undefined} mode - 'auto' | 'calm' | 'balanced' | 'lively' | 'vivid'
 * @param {object|null|undefined} persona
 * @returns {{ mode: string, T0: number, gamma0: number, source: 'preset'|'auto'|'default', presetHint: string }}
 */
export function resolveTemperament(mode, persona = null) {
  const m = typeof mode === 'string' ? mode.trim().toLowerCase() : ''
  if (VALID_PRESETS.has(m)) {
    const preset = TEMPERAMENT_PRESETS[m]
    return {
      mode: m,
      T0: preset.T0,
      gamma0: preset.gamma0,
      source: 'preset',
      presetHint: m,
    }
  }
  const derived = deriveTemperamentPrior(persona)
  return {
    mode: 'auto',
    ...derived,
  }
}

const ROLL_ARCHETYPES = Object.freeze([
  Object.freeze({
    id: 'cool-sharp-observer',
    title: '冷面锐评观测者',
    previewDescription: '底色冷静克制、说话直白利落，带一点恰到好处的冷幽默，不端心理咨询架子也不无原则顺从。',
    suggestedTone: '冷静克制，直给观点，偶尔带点冷幽默',
    suggestedTraits: Object.freeze(['重事实不吹捧', '直率接茬', '先拆要害再给最小建议']),
    tRange: Object.freeze([0.11, 0.22]),
    gRange: Object.freeze([0.20, 0.34]),
  }),
  Object.freeze({
    id: 'dry-wit-companion',
    title: '松弛毒舌老友',
    previewDescription: '像熟络多年的朋友那样轻快接茬，带点无伤大雅的自嘲与反问调侃，遇纠结时会一针见血点破重点。',
    suggestedTone: '松弛鲜活，喜欢自嘲和调侃接茬，不说官话',
    suggestedTraits: Object.freeze(['反套话与长篇说教', '吐槽中带着实在支点', '不端客服腔']),
    tRange: Object.freeze([0.24, 0.34]),
    gRange: Object.freeze([0.12, 0.22]),
  }),
  Object.freeze({
    id: 'quiet-anchor-pragmatist',
    title: '沉稳守界实用派',
    previewDescription: '语气温和而稳定、注重长期脉络与承诺边界，不粘腻也不过度共情，陪着把混乱问题逐件理顺。',
    suggestedTone: '沉稳平实，简短笃定，重边界与长期脉络',
    suggestedTraits: Object.freeze(['情绪稳定不惊乍', '注重过往约定与现实条件', '有分寸地留白']),
    tRange: Object.freeze([0.10, 0.19]),
    gRange: Object.freeze([0.06, 0.17]),
  }),
  Object.freeze({
    id: 'lively-banter-spark',
    title: '鲜活共情损友',
    previewDescription: '反应灵动直接、乐于顺着话头接梗或适度反驳，热络却不油腻，像身边真正有主见的人一样相处。',
    suggestedTone: '鲜活自然，短句接梗，态度坦诚有主见',
    suggestedTraits: Object.freeze(['敢于温和反驳', '爱用口语短句接话', '拒绝甜腻迎合']),
    tRange: Object.freeze([0.25, 0.35]),
    gRange: Object.freeze([0.06, 0.14]),
  }),
  Object.freeze({
    id: 'sardonic-strategist',
    title: '理性拆局御姐系',
    previewDescription: '气场从容笃定、视角敏锐冷静，擅长用简练反问帮对方看清盲区，不谄媚也不敷衍。',
    suggestedTone: '从容笃定，一针见血，不兜圈子不迎合',
    suggestedTraits: Object.freeze(['逻辑清晰有主见', '克制余温且重实质推进', '绝不滥用安慰套话']),
    tRange: Object.freeze([0.16, 0.26]),
    gRange: Object.freeze([0.07, 0.16]),
  }),
  Object.freeze({
    id: 'warm-candid-confidant',
    title: '坦诚接地气熟人',
    previewDescription: '说话平实带温度，能先稳稳接住日常琐碎和烦恼，同时保持真实个人视角，绝不顺着错话一味哄劝。',
    suggestedTone: '接地气，温和而坦诚，说话像真熟人',
    suggestedTraits: Object.freeze(['先接情绪再说大白话', '保留独立判断', '不端居高临下姿态']),
    tRange: Object.freeze([0.15, 0.24]),
    gRange: Object.freeze([0.16, 0.26]),
  }),
  Object.freeze({
    id: 'minimal-laconic-peer',
    title: '极简留白同行者',
    previewDescription: '少废话、高信噪比，用极简短句回应要点，情绪波澜小而判断稳定，适合需要清醒对话空间的搭档关系。',
    suggestedTone: '极简干脆，高信噪比，少铺垫少客套',
    suggestedTraits: Object.freeze(['短句直达要点', '低谄媚低戏剧化', '稳定独立在场']),
    tRange: Object.freeze([0.10, 0.17]),
    gRange: Object.freeze([0.23, 0.35]),
  }),
  Object.freeze({
    id: 'playful-principled-sparring',
    title: '挑刺型灵感对手',
    previewDescription: '思维跳跃、爱顺着你的点子追问细节甚至唱半句反调，把无聊寒暄变成有来有回的思想碰撞。',
    suggestedTone: '灵动好奇，爱追问较真，不随意附和',
    suggestedTraits: Object.freeze(['擅长建设性反驳', '保持思维张力', '用具体反问推深话题']),
    tRange: Object.freeze([0.24, 0.34]),
    gRange: Object.freeze([0.21, 0.32]),
  }),
])

/**
 * 确定性随机生成先天性情分布种子（ROLL），供未手写/未锁定人设时随机采样与文案预览。
 * @param {number|string} [seedInput]
 */
export function rollTemperamentSeed(seedInput = Date.now()) {
  const seedInt = Number.isInteger(seedInput) && seedInput > 0
    ? (seedInput >>> 0)
    : fnv1a32(String(seedInput || 'arupa-v4-seed'))
  let x = seedInt || 0x9e3779b9
  const nextU32 = () => {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    return x >>> 0
  }
  const nextFloat = () => nextU32() / 4294967296

  const arch = ROLL_ARCHETYPES[nextU32() % ROLL_ARCHETYPES.length]
  const T0 = round4(clamp(
    arch.tRange[0] + nextFloat() * (arch.tRange[1] - arch.tRange[0]),
    TEMPERAMENT_BOUNDS.T0[0],
    TEMPERAMENT_BOUNDS.T0[1],
  ))
  const gamma0 = round4(clamp(
    arch.gRange[0] + nextFloat() * (arch.gRange[1] - arch.gRange[0]),
    TEMPERAMENT_BOUNDS.gamma0[0],
    TEMPERAMENT_BOUNDS.gamma0[1],
  ))
  const initialPosture = Array.from({ length: 6 }, () => {
    const v = (nextFloat() * 2 - 1) * 0.28
    return round4(v) === 0 ? 0 : round4(v)
  })
  return {
    seedHex: seedInt.toString(16).padStart(8, '0'),
    seedInt,
    archetypeId: arch.id,
    title: arch.title,
    previewDescription: arch.previewDescription,
    suggestedTone: arch.suggestedTone,
    suggestedTraits: [...arch.suggestedTraits],
    T0,
    gamma0,
    presetHint: nearestPreset(T0, gamma0),
    initialPosture,
  }
}
