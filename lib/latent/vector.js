/**
 * 潜态几何基础（v2.0 · Zero-VRAM）—— 纯 JS 确定性有符号特征哈希与单位球面运算。
 *
 * 设计约束：
 *   - 0 GPU / 0 VRAM / 0 本地权重 / 0 外部依赖；
 *   - 同时支持 CJK 连续字元（2-gram / 3-gram）与 ASCII 词元；
 *   - 全部输出均为有限数值并显式防零除、防溢出与防 NaN 传播。
 */

export const LATENT_DIM = 1024
export const MAX_LATENT_DIM = 4096
const NORM_EPS = 1e-12

export function validDim(dim) {
  return Number.isInteger(dim) && dim > 0 && dim <= MAX_LATENT_DIM ? dim : LATENT_DIM
}

export function isVectorLike(v) {
  return Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView))
}

/** 32-bit FNV-1a 确定性哈希（基于 UTF-16 码元） */
export function fnv1a32(str, seed = 0x811c9dc5) {
  let h = seed >>> 0
  const s = String(str ?? '')
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/** 归一化大小写与空白（保词界空格） */
function cleanFeatureText(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 常见中文虚词/助词集合（保留否定词与方向词防反义坍缩；遇停用字切段避免拼接伪 bigram） */
const STOP_CHARS = new Set('的 了 吗 呢 啊 吧 是 在 有 和 就 都 也 还 要 会 能 这 那 么 一 个 们 他 她 它 呀 哦 嗯 哈 啦 着 过 得 地 很 太 真 对 说 嘛 呗 把 被 让 给 与 或 而 但 如 若 之 其 为 以 于 及'.split(' '))

/**
 * 提取文本的混合颗粒度特征：
 *   - 按标点、空白与中文停用字切段，避免跨句或跨虚词拼出伪 n-gram；
 *   - 保留否定词（不/没/无/别）与方向词（上/下/来/去/好/坏），防止极性反义坍缩；
 *   - 若实词全被清空且无 ASCII 词元，则回退原始分段保底；
 *   - 字符 2-gram（weight 1.0）、3-gram（weight 1.2）、ASCII / 数字词元（weight 1.8）。
 */
function extractFeatures(cleaned) {
  if (!cleaned) return []
  const feats = []

  const words = cleaned.match(/[a-z0-9][a-z0-9_]*(?:[.-][a-z0-9_]+)*/g) ?? []
  for (const w of words) {
    feats.push([`w:${w}`, w.length >= 2 ? 1.8 : 1.0])
    if (w.includes('.') || w.includes('-')) {
      for (const part of w.split(/[.-]+/)) {
        if (part) feats.push([`w:${part}`, 0.5])
      }
    }
  }

  const hanSegs = cleaned.match(/[\u4e00-\u9fff]+/g) ?? []
  let addedHan = 0
  const pushSegGrams = (chars) => {
    for (let i = 0; i < chars.length; i++) {
      if (i + 1 < chars.length) { feats.push([`g2:${chars[i]}${chars[i + 1]}`, 1.0]); addedHan++ }
      if (i + 2 < chars.length) { feats.push([`g3:${chars[i]}${chars[i + 1]}${chars[i + 2]}`, 1.2]); addedHan++ }
    }
    if (chars.length === 1) { feats.push([`g1:${chars[0]}`, 1.0]); addedHan++ }
  }

  for (const seg of hanSegs) {
    let chunk = []
    for (const ch of seg) {
      if (STOP_CHARS.has(ch)) {
        if (chunk.length > 0) { pushSegGrams(chunk); chunk = [] }
      } else {
        chunk.push(ch)
      }
    }
    if (chunk.length > 0) pushSegGrams(chunk)
  }

  // 安全回退：整句全由停用字构成（如“嗯”、“好呀”）且无 ASCII 词元时，保留原分段避免退化成零向量
  if (addedHan === 0 && words.length === 0) {
    if (hanSegs.length > 0) {
      for (const seg of hanSegs) pushSegGrams([...seg])
    } else {
      const compact = cleaned.replace(/\s+/g, '')
      if (compact) pushSegGrams([...compact])
    }
  }
  return feats
}

/** 创建指定维度的零向量（普通 JSON 可序列化数组） */
export function zeroVector(dim = LATENT_DIM) {
  return new Array(validDim(dim)).fill(0)
}

/** 最大绝对分量（仅计有限值） */
function maxAbsComponent(v) {
  let maxAbs = 0
  for (let i = 0; i < v.length; i++) {
    const x = Math.abs(Number(v[i]))
    if (Number.isFinite(x) && x > maxAbs) maxAbs = x
  }
  return maxAbs
}

/** 向量 L2 范数（防 1e200 上溢） */
export function vectorNorm(v) {
  if (!isVectorLike(v) || v.length === 0) return 0
  const maxAbs = maxAbsComponent(v)
  if (maxAbs === 0) return 0
  let sumSq = 0
  for (let i = 0; i < v.length; i++) {
    const x = Number(v[i])
    if (Number.isFinite(x)) {
      const scaled = x / maxAbs
      sumSq += scaled * scaled
    }
  }
  return maxAbs * Math.sqrt(sumSq)
}

/** 是否接近零向量 */
export function isZeroVector(v) {
  return vectorNorm(v) <= NORM_EPS
}

/** L2 归一化（零向量或非有限值输入返回等长零向量，防溢出且绝不产出 NaN） */
export function normalizeVector(v, dimFallback = LATENT_DIM) {
  const len = isVectorLike(v) && v.length > 0 && v.length <= MAX_LATENT_DIM
    ? v.length
    : validDim(dimFallback)
  if (!isVectorLike(v) || v.length === 0 || v.length > MAX_LATENT_DIM) return zeroVector(len)

  const maxAbs = maxAbsComponent(v)
  if (maxAbs === 0) return zeroVector(len)

  const out = new Array(len).fill(0)
  let sumSq = 0
  for (let i = 0; i < len; i++) {
    const x = Number(v[i])
    if (Number.isFinite(x)) {
      const s = x / maxAbs
      out[i] = s
      sumSq += s * s
    }
  }
  const unitNorm = Math.sqrt(sumSq)
  if (!Number.isFinite(unitNorm) || maxAbs * unitNorm <= NORM_EPS) return zeroVector(len)
  for (let i = 0; i < len; i++) out[i] /= unitNorm
  return out
}

/**
 * 将高维单位场 vector 折叠为固定径向频谱包络（仅作可视化形态映射，无评分含义）。
 * 每个分箱取组内 RMS 并经平滑 tanh 压缩到 [0, 1]，空向量或非法输入返回全 0。
 *
 * @param {number[]|ArrayBufferView} field
 * @param {number} [bins=24]
 * @returns {number[]}
 */
export function foldFieldSpectrum(field, bins = 24) {
  const b = Number.isInteger(bins) ? Math.min(64, Math.max(6, bins)) : 24
  if (!isVectorLike(field) || field.length === 0 || field.length > MAX_LATENT_DIM || isZeroVector(field)) {
    return new Array(b).fill(0)
  }
  const n = field.length
  const scale = Math.sqrt(b)
  const out = new Array(b).fill(0)
  for (let i = 0; i < b; i++) {
    const start = Math.floor((i * n) / b)
    const end = Math.max(start + 1, Math.floor(((i + 1) * n) / b))
    let sumSq = 0
    let count = 0
    for (let j = start; j < end && j < n; j++) {
      const x = Number(field[j])
      if (Number.isFinite(x)) {
        sumSq += x * x
        count++
      }
    }
    if (count > 0) {
      const rms = Math.sqrt(sumSq / count)
      const val = Math.round(Math.tanh(rms * scale * 1.15) * 1000) / 1000
      out[i] = val === 0 ? 0 : val
    }
  }
  return out
}

/**
 * 将任意文本无模型投影到 D 维单位超球面。
 * 空文本返回零向量；非空文本返回单位向量（L2 norm ≈ 1）。
 *
 * @param {string} text
 * @param {number} [dim=1024]
 * @returns {number[]}
 */
export function hashTextToUnitVector(text, dim = LATENT_DIM) {
  const d = validDim(dim)
  const cleaned = cleanFeatureText(text)
  if (!cleaned) return zeroVector(d)
  const feats = extractFeatures(cleaned)
  if (!feats.length) return zeroVector(d)

  const acc = new Float64Array(d)
  for (const [token, weight] of feats) {
    const hIdx = fnv1a32(token, 0x811c9dc5)
    const hSign = fnv1a32(token, 0x9e3779b1)
    const idx = hIdx % d
    const sign = (hSign & 1) === 0 ? 1 : -1
    acc[idx] += sign * weight
  }
  return normalizeVector(acc, d)
}

/** 余弦相似度 [-1, 1]（维度不一致、零向量或极值均安全，绝不返回 NaN） */
export function cosineSimilarity(a, b) {
  if (!isVectorLike(a) || !isVectorLike(b)) return 0
  if (a.length !== b.length || a.length === 0) return 0

  const maxA = maxAbsComponent(a)
  const maxB = maxAbsComponent(b)
  if (maxA === 0 || maxB === 0) return 0

  let dot = 0
  let sumA = 0
  let sumB = 0
  for (let i = 0; i < a.length; i++) {
    const rawX = Number(a[i])
    const rawY = Number(b[i])
    const x = Number.isFinite(rawX) ? rawX / maxA : 0
    const y = Number.isFinite(rawY) ? rawY / maxB : 0
    dot += x * y
    sumA += x * x
    sumB += y * y
  }
  const normA = maxA * Math.sqrt(sumA)
  const normB = maxB * Math.sqrt(sumB)
  if (normA <= NORM_EPS || normB <= NORM_EPS) return 0
  const cos = dot / (Math.sqrt(sumA) * Math.sqrt(sumB))
  if (!Number.isFinite(cos)) return 0
  return Math.max(-1, Math.min(1, cos))
}

/**
 * 对一组带权向量做线性叠加并投影回单位超球面。
 * 若显式传入 dim 则强制使用 validDim(dim)；否则从首个有效非零权条目推断维度。
 *
 * @param {Array<{vector: number[]|ArrayBufferView, weight: number}>} entries
 * @param {number} [dim]
 * @returns {number[]}
 */
export function blendUnitVectors(entries, dim = undefined) {
  const list = Array.isArray(entries) ? entries : []
  let targetDim = dim != null ? validDim(dim) : null
  if (targetDim == null) {
    for (const item of list) {
      const vec = item?.vector
      const w = Number(item?.weight)
      if (isVectorLike(vec) && vec.length > 0 && vec.length <= MAX_LATENT_DIM && Number.isFinite(w) && w !== 0) {
        targetDim = vec.length
        break
      }
    }
    if (targetDim == null) targetDim = LATENT_DIM
  }

  const acc = new Float64Array(targetDim)
  for (const item of list) {
    const vec = item?.vector
    const w = Number(item?.weight)
    if (!isVectorLike(vec) || vec.length !== targetDim || !Number.isFinite(w) || w === 0) continue
    for (let i = 0; i < targetDim; i++) {
      const x = Number(vec[i])
      if (Number.isFinite(x)) acc[i] += w * x
    }
  }
  return normalizeVector(acc, targetDim)
}
