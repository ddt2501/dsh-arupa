/**
 * V2.1 结构化 VSA-MAP 内核（Multiply-Add-Permute · 零 GPU / 零 node:* / 零外部依赖）。
 *
 * 关键实现保障（经 Phase 0 Track 3 实测验证）：
 *   1. 使用 Murmur3 fmix32 终混，彻底消除 FNV-1a 在同后缀索引下的低位碰撞（role 向量 cos=1 致命坑）；
 *   2. 稠密双极符号向量（{-1, +1}^D）配 LRU 缓存（上限 4096），解绑 AUC 实测 1.000；
 *   3. 球面测地线 SLERP 单步角速度信任域（slerpClamp, θ_max=0.35 rad）防单条噪声打飞；
 *   4. Lyapunov 锚点漂移界（lyapunovClamp, Φ_max=π/3）保证慢态 c_t 不脱离初始先验 c_seed。
 */

import {
  LATENT_DIM,
  validDim,
  isVectorLike,
  zeroVector,
  normalizeVector,
  cosineSimilarity,
  isZeroVector,
  fnv1a32,
} from './vector.js'

export const DEFAULT_SLERP_MAX_RAD = 0.35
export const DEFAULT_LYAPUNOV_MAX_RAD = Math.PI / 3
const MAX_BIPOLAR_CACHE = 4096

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))

/** Murmur3 fmix32 终混（解决 FNV-1a 最低位雪崩不足导致的向量重合） */
export function mix32(h) {
  let x = h >>> 0
  x ^= x >>> 16
  x = Math.imul(x, 0x85ebca6b) >>> 0
  x ^= x >>> 13
  x = Math.imul(x, 0xc2b2ae35) >>> 0
  x ^= x >>> 16
  return x >>> 0
}

const bipolarCache = new Map()

/**
 * 生成确定性稠密双极向量 {-1, +1}^D（带 LRU 上限 4096 缓存）。
 * 注意：返回 Float64Array（供快速绑定运算）；写入持久化 JSON 前经 normalizeVector 转普通数组。
 */
export function denseBipolarVector(token, dim = LATENT_DIM) {
  const d = validDim(dim)
  const key = `${d}:${String(token ?? '')}`
  if (bipolarCache.has(key)) {
    const hit = bipolarCache.get(key)
    bipolarCache.delete(key)
    bipolarCache.set(key, hit)
    return hit
  }
  const out = new Float64Array(d)
  const seed = fnv1a32(String(token ?? ''), 0x9e3779b1)
  for (let i = 0; i < d; i++) {
    const mixed = mix32((seed ^ Math.imul(i + 1, 0x9e3779b9)) >>> 0)
    out[i] = (mixed & 1) === 0 ? 1 : -1
  }
  if (bipolarCache.size >= MAX_BIPOLAR_CACHE) {
    const oldest = bipolarCache.keys().next().value
    if (oldest !== undefined) bipolarCache.delete(oldest)
  }
  bipolarCache.set(key, out)
  return out
}

/** 仅测试/卸载时清理缓存 */
export function clearVsaCache() {
  bipolarCache.clear()
}

/** MAP 绑定算子（逐元素乘，满足自逆性：r ⊙ (r ⊙ v) = v） */
export function bindVectors(a, b) {
  if (!isVectorLike(a) || !isVectorLike(b) || a.length !== b.length || a.length === 0) {
    return new Float64Array(LATENT_DIM)
  }
  const len = a.length
  const out = new Float64Array(len)
  for (let i = 0; i < len; i++) {
    const av = Number(a[i])
    const bv = Number(b[i])
    out[i] = (Number.isFinite(av) && Number.isFinite(bv)) ? av * bv : 0
  }
  return out
}

/** 循环置换算子 ρ^shift（用于编码时段/顺序） */
export function permuteVector(v, shift = 1) {
  if (!isVectorLike(v) || v.length === 0) return zeroVector(LATENT_DIM)
  const len = v.length
  const k = ((Math.trunc(shift) % len) + len) % len
  const out = new Float64Array(len)
  for (let i = 0; i < len; i++) {
    const val = Number(v[i])
    out[(i + k) % len] = Number.isFinite(val) ? val : 0
  }
  return out
}

/** 加权捆绑并归一化到单位超球面 */
export function bundleVectors(entries, dim = LATENT_DIM) {
  const d = validDim(dim)
  const acc = new Float64Array(d)
  let used = false
  for (const entry of (Array.isArray(entries) ? entries : [])) {
    const vec = entry?.vector
    const w = Number(entry?.weight ?? 1)
    if (!isVectorLike(vec) || vec.length !== d || !Number.isFinite(w) || w === 0) continue
    for (let i = 0; i < d; i++) {
      const val = Number(vec[i])
      if (Number.isFinite(val)) acc[i] += val * w
    }
    used = true
  }
  return used ? normalizeVector(acc, d) : zeroVector(d)
}

/**
 * 球面测地线角度夹紧（SLERP trust region）：
 * 若 ∠(uPrev, uTarget) > maxRad，则沿最短测地线弧截断至 maxRad，防单条噪声打飞状态。
 */
export function slerpClamp(uPrev, uTarget, maxRad = DEFAULT_SLERP_MAX_RAD) {
  const d = isVectorLike(uTarget) && uTarget.length > 0 ? validDim(uTarget.length) : LATENT_DIM
  const target = normalizeVector(uTarget, d)
  if (!isVectorLike(uPrev) || uPrev.length !== d || isZeroVector(uPrev)) return target
  if (isZeroVector(target)) return normalizeVector(uPrev, d)

  const prev = normalizeVector(uPrev, d)
  if (maxRad === 0) return prev
  const limit = Number.isFinite(maxRad) && maxRad > 0 ? Math.min(Math.PI, maxRad) : DEFAULT_SLERP_MAX_RAD
  const cosTheta = clamp(cosineSimilarity(prev, target), -1, 1)
  const theta = Math.acos(cosTheta)
  if (!Number.isFinite(theta) || theta <= limit || theta < 1e-9) return target

  // 近共线/反极点（sin(θ) ≈ 0）：用确定性正交切向量沿大圆推进恰好 limit 弧度，避免零向量或越界翻转
  const sinTheta = Math.sin(theta)
  if (Math.abs(sinTheta) < 1e-7) {
    if (cosTheta >= 0) return prev
    if (limit >= Math.PI - 1e-9) return target
    if (d < 2) return prev
    let minIdx = 0
    let minAbs = Math.abs(prev[0])
    for (let i = 1; i < d; i++) {
      const av = Math.abs(prev[i])
      if (av < minAbs) { minAbs = av; minIdx = i }
    }
    const ortho = new Float64Array(d)
    ortho[minIdx] = 1
    const proj = ortho[minIdx] * prev[minIdx]
    for (let i = 0; i < d; i++) ortho[i] -= proj * prev[i]
    const u = normalizeVector(ortho, d)
    if (isZeroVector(u)) return prev
    const c = Math.cos(limit)
    const s = Math.sin(limit)
    const out = new Float64Array(d)
    for (let i = 0; i < d; i++) out[i] = c * prev[i] + s * u[i]
    return normalizeVector(out, d)
  }

  const t = limit / theta
  const wPrev = Math.sin((1 - t) * theta) / sinTheta
  const wTarget = Math.sin(t * theta) / sinTheta
  const out = new Float64Array(d)
  for (let i = 0; i < d; i++) out[i] = wPrev * prev[i] + wTarget * target[i]
  return normalizeVector(out, d)
}

/**
 * Lyapunov 锚点漂移界：确保慢态 cNext 与初始先验锚点 cAnchor 夹角 ≤ maxRad（默认 π/3），
 * 即 ⟨cNext, cAnchor⟩ ≥ cos(maxRad)。若无有效锚点则原样归一化返回。
 */
export function lyapunovClamp(cNext, cAnchor, maxRad = DEFAULT_LYAPUNOV_MAX_RAD) {
  const d = isVectorLike(cNext) && cNext.length > 0 ? validDim(cNext.length) : LATENT_DIM
  if (!isVectorLike(cAnchor) || cAnchor.length !== d || isZeroVector(cAnchor)) {
    return normalizeVector(cNext, d)
  }
  return slerpClamp(cAnchor, cNext, maxRad)
}

const STOP_CHARS = new Set('的 了 吗 呢 啊 吧 是 在 有 和 就 都 也 还 不 没 要 会 能 这 那 么 一 个 们 他 她 它 呀 哦 嗯 哈 啦 着 过 得 地 很 太 真 好 对 说 去 来 上 下 中 里 嘛 呗 把 被 让 给 与 或 而 但 如 若 之 其 为 以 于 及'.split(' '))
const NEGATION_RE = /(?:不要|不能|别|不是|没有|禁止|无需|不用|放弃|忘了|停用|关闭|取消|不会|不可)/
const TECH_INTENT_RE = /(?:代码|bug|sqlite|cron|日志|报错|重构|接口|缓存|测试|审计|部署|网关|进程|端口|函数|参数|性能|编译|branch|commit|pr\b|api\b|git\b)/i
const REL_INTENT_RE = /(?:我们|一起|陪我|累了|开心|难过|心情|记得|约定|晚安|早安|谢谢|想你|发呆|孤单|伴|家人|朋友|老婆|相信)/
const QUESTION_RE = /[?？]|(?:怎么|为什么|如何|哪个|是否|能不能|行不行)/

function extractTopicTokens(text) {
  const s = String(text ?? '').toLowerCase()
  const out = []
  for (const m of s.matchAll(/[a-z0-9][a-z0-9_\-.]{1,}/g)) {
    const tok = m[0].replace(/[._-]+$/, '')
    if (tok.length >= 2) out.push(tok)
    if (out.length >= 24) return out
  }
  const hanSegs = s.replace(/[^\u4e00-\u9fff]+/g, ' ').split(' ')
  for (const seg of hanSegs) {
    const clean = [...seg].filter((ch) => !STOP_CHARS.has(ch)).join('')
    if (clean.length === 1) {
      out.push(clean)
    } else {
      for (let i = 0; i < clean.length - 1; i++) {
        out.push(clean.slice(i, i + 2))
        if (out.length >= 32) return out
      }
    }
  }
  return out
}

/**
 * 轻量确定性槽位抽取（0 LLM 调用）：
 * 识别 actor/target（粗粒度方向词）、polarity、intent、timeSlot（0..5）及去停用字 topicTokens。
 */
export function extractStructuredSlots(text, opts = {}) {
  const raw = String(text ?? '').trim()
  let actor = 'unspecified'
  let target = 'unspecified'
  if (/^我.*(?:帮|给|发|问|提醒|信任|安慰|依赖).*你/.test(raw) || /我(?:来|想|要|帮)/.test(raw)) {
    actor = 'user'
    target = 'assistant'
  } else if (/^你.*(?:帮|给|发|问|提醒|信任|安慰|依赖).*我/.test(raw) || /你(?:来|帮|替|给|记得)/.test(raw)) {
    actor = 'assistant'
    target = 'user'
  }
  const polarity = NEGATION_RE.test(raw) ? 'negate' : 'affirm'
  const intent = TECH_INTENT_RE.test(raw)
    ? 'tech'
    : (REL_INTENT_RE.test(raw) ? 'relation' : (QUESTION_RE.test(raw) ? 'question' : 'casual'))

  let timeSlot = 2
  const hasNumericNow = typeof opts.now === 'number' && Number.isFinite(opts.now) && Math.abs(opts.now) <= 8.64e15
  if (Number.isInteger(opts.timeSlot)) {
    timeSlot = ((opts.timeSlot % 6) + 6) % 6
  } else if (hasNumericNow) {
    // tzOffsetMinutes 约定 UTC+8 = +480（与 Date.getTimezoneOffset() 符号相反）
    let hr = NaN
    if (typeof opts.tzOffsetMinutes === 'number' && Number.isFinite(opts.tzOffsetMinutes) && Math.abs(opts.tzOffsetMinutes) <= 14 * 60) {
      const shiftedMs = opts.now + opts.tzOffsetMinutes * 60_000
      if (Number.isFinite(shiftedMs) && Math.abs(shiftedMs) <= 8.64e15) {
        hr = new Date(shiftedMs).getUTCHours()
      }
    } else {
      hr = new Date(opts.now).getHours()
    }
    if (Number.isFinite(hr)) timeSlot = Math.floor(hr / 4) % 6
  }

  return {
    actor,
    target,
    polarity,
    intent,
    timeSlot,
    topicTokens: extractTopicTokens(raw),
  }
}

/** 结构化 role ⊗ filler 捆绑编码 → 单位超球面 S^{D-1} */
export function encodeStructuredFrame(frame, opts = {}) {
  const d = validDim(opts.dim ?? LATENT_DIM)
  if (!frame || typeof frame !== 'object') return zeroVector(d)

  const entries = []
  const roleBind = (roleName, fillerToken, weight = 1) => {
    if (fillerToken === undefined || fillerToken === null || fillerToken === '') return
    const r = denseBipolarVector(`role:${roleName}`, d)
    const f = denseBipolarVector(`tok:${String(fillerToken)}`, d)
    entries.push({ vector: bindVectors(r, f), weight })
  }

  if (frame.actor) roleBind('actor', frame.actor, 1.0)
  if (frame.target) roleBind('target', frame.target, 1.0)
  if (frame.action) roleBind('action', frame.action, 1.1)
  if (frame.object) roleBind('object', frame.object, 1.0)
  if (frame.polarity) roleBind('polarity', frame.polarity, 1.0)
  if (frame.intent) roleBind('intent', frame.intent, 1.2)
  if (Number.isInteger(frame.timeSlot)) {
    const rTime = denseBipolarVector('role:time', d)
    const vSlot = permuteVector(denseBipolarVector('tok:slot', d), frame.timeSlot * 17 + 1)
    entries.push({ vector: bindVectors(rTime, vSlot), weight: 0.6 })
  }
  if (Array.isArray(frame.topicTokens) && frame.topicTokens.length) {
    const rTopic = denseBipolarVector('role:topic', d)
    const topicAcc = new Float64Array(d)
    const seen = new Set()
    for (const tok of frame.topicTokens) {
      if (!tok || seen.has(tok)) continue
      seen.add(tok)
      const fv = denseBipolarVector(`tok:${tok}`, d)
      for (let i = 0; i < d; i++) topicAcc[i] += fv[i]
    }
    if (!isZeroVector(topicAcc)) {
      const topicUnit = normalizeVector(topicAcc, d)
      entries.push({ vector: bindVectors(rTopic, topicUnit), weight: 1.4 })
    }
  }
  return entries.length ? bundleVectors(entries, d) : zeroVector(d)
}

/** 将自然文本直接编码为 1024 维结构化 VSA-MAP 向量 */
export function encodeTurnVsa(text, opts = {}) {
  const trimmed = String(text ?? '').trim()
  if (!trimmed) return zeroVector(validDim(opts.dim ?? LATENT_DIM))
  const slots = extractStructuredSlots(trimmed, opts)
  return encodeStructuredFrame(slots, opts)
}

/** 角色解绑探针：scene ⊙ role → 近似还原该角色槽位绑定的 filler 向量 */
export function unbindRole(sceneVec, roleName, dim = LATENT_DIM) {
  const d = isVectorLike(sceneVec) && sceneVec.length > 0 ? validDim(sceneVec.length) : validDim(dim)
  if (!isVectorLike(sceneVec) || sceneVec.length !== d || isZeroVector(sceneVec)) return zeroVector(d)
  const r = denseBipolarVector(`role:${String(roleName ?? '')}`, d)
  return normalizeVector(bindVectors(sceneVec, r), d)
}
