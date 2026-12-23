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
export const DEFAULT_DECOHERE_TAU_HOURS = 6
const NORM_EPS = 1e-12
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_LOOKUP = new Int8Array(128).fill(-1)
for (let i = 0; i < B64_ALPHABET.length; i++) B64_LOOKUP[B64_ALPHABET.charCodeAt(i)] = i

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

/**
 * 球面测地线插值（SLERP），夹角极小或反极点时平滑退化至归一化线性混合。
 * 零 node:* / 零外部依赖，作为 lib/latent/ 唯一退相干与测地插值原语。
 */
export function slerpUnit(uFrom, uTo, t, dim = LATENT_DIM) {
  const d = validDim(dim)
  const f = isVectorLike(uFrom) && uFrom.length === d && !isZeroVector(uFrom)
    ? normalizeVector(uFrom, d)
    : zeroVector(d)
  const g = isVectorLike(uTo) && uTo.length === d && !isZeroVector(uTo)
    ? normalizeVector(uTo, d)
    : zeroVector(d)
  const rawT = Number(t)
  const w = Math.min(1, Math.max(0, Number.isFinite(rawT) ? rawT : 0))

  const fZero = isZeroVector(f)
  const gZero = isZeroVector(g)
  if (fZero && gZero) return zeroVector(d)
  if (fZero) return g
  if (gZero) return f
  if (w <= 0) return f
  if (w >= 1) return g

  const cosTheta = Math.min(1, Math.max(-1, cosineSimilarity(f, g)))
  const theta = Math.acos(cosTheta)
  const sinTheta = Math.sin(theta)
  if (!Number.isFinite(theta) || theta < 1e-6) {
    const lin = new Float64Array(d)
    for (let i = 0; i < d; i++) lin[i] = (1 - w) * f[i] + w * g[i]
    return normalizeVector(lin, d)
  }
  if (Math.abs(sinTheta) < 1e-6) {
    // Exact antipodal fallback: construct unit vector orthogonal to f (prevents zero-vector collapse at t=0.5)
    let minIdx = 0
    let minAbs = Infinity
    for (let i = 0; i < d; i++) {
      const a = Math.abs(f[i])
      if (a < minAbs) { minAbs = a; minIdx = i }
    }
    const ortho = new Float64Array(d)
    ortho[minIdx] = 1
    const proj = f[minIdx]
    for (let i = 0; i < d; i++) ortho[i] -= proj * f[i]
    const u = normalizeVector(ortho, d)
    if (isZeroVector(u)) return w < 0.5 ? f : g
    const angle = w * Math.PI
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    const out = new Float64Array(d)
    for (let i = 0; i < d; i++) out[i] = c * f[i] + s * u[i]
    return normalizeVector(out, d)
  }

  const wf = Math.sin((1 - w) * theta) / sinTheta
  const wg = Math.sin(w * theta) / sinTheta
  const out = new Float64Array(d)
  for (let i = 0; i < d; i++) out[i] = wf * f[i] + wg * g[i]
  return normalizeVector(out, d)
}

/**
 * 静默期连续时间指数退相干（全仓唯一规范实现）：
 *   u_t(Δt) = slerp(u_t, m_t, 1 - exp(-gamma0 * Δt / fastTauHours))
 *
 * @param {Float64Array|number[]} fastField - 快态向量 u_t
 * @param {Float64Array|number[]} manasField - 中态/末那锚向量 m_t
 * @param {number} elapsedHours - 静默时长（小时，负值夹至 0）
 * @param {number} [gamma0=0.18] - 退相干阻尼
 * @param {number} [dim=LATENT_DIM]
 * @param {number} [fastTauHours=6]
 * @returns {number[]} 归一化退相干向量
 */
export function decohereField(
  fastField,
  manasField,
  elapsedHours,
  gamma0 = 0.18,
  dim = LATENT_DIM,
  fastTauHours = DEFAULT_DECOHERE_TAU_HOURS,
) {
  const dt = typeof elapsedHours === 'number' && Number.isFinite(elapsedHours) ? Math.max(0, elapsedHours) : 0
  const g = typeof gamma0 === 'number' && Number.isFinite(gamma0) ? Math.max(0, gamma0) : 0.18
  const tau = typeof fastTauHours === 'number' && Number.isFinite(fastTauHours) && fastTauHours > 0
    ? fastTauHours
    : DEFAULT_DECOHERE_TAU_HOURS
  const w = 1 - Math.exp(-(g * dt) / tau)
  return slerpUnit(fastField, manasField, w, dim)
}

/**
 * 纯 JS RFC 4648 标准 Base64 编码（零 Buffer / 零 node:*）。
 * @param {Uint8Array|null|undefined} bytes
 * @returns {string}
 */
export function bytesToBase64(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) return ''
  let out = ''
  const len = bytes.byteLength
  let i = 0
  for (; i + 2 < len; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
    out += B64_ALPHABET[(n >> 18) & 63]
      + B64_ALPHABET[(n >> 12) & 63]
      + B64_ALPHABET[(n >> 6) & 63]
      + B64_ALPHABET[n & 63]
  }
  const rem = len - i
  if (rem === 1) {
    const n = bytes[i] << 16
    out += B64_ALPHABET[(n >> 18) & 63] + B64_ALPHABET[(n >> 12) & 63] + '=='
  } else if (rem === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8)
    out += B64_ALPHABET[(n >> 18) & 63] + B64_ALPHABET[(n >> 12) & 63] + B64_ALPHABET[(n >> 6) & 63] + '='
  }
  return out
}

/**
 * 纯 JS RFC 4648 标准 Base64 严格解码（非法字符、非规范填充或非预期长度返回 null）。
 * @param {string} str
 * @returns {Uint8Array|null}
 */
export function base64ToBytes(str) {
  if (typeof str !== 'string') return null
  if (str.length === 0) return new Uint8Array(0)
  if ((str.length & 3) !== 0) return null
  let pad = 0
  if (str.endsWith('==')) pad = 2
  else if (str.endsWith('=')) pad = 1
  const outLen = (str.length * 3) / 4 - pad
  const out = new Uint8Array(outLen)
  let outPos = 0
  for (let i = 0; i < str.length; i += 4) {
    const c0 = str.charCodeAt(i)
    const c1 = str.charCodeAt(i + 1)
    const c2 = str.charCodeAt(i + 2)
    const c3 = str.charCodeAt(i + 3)
    const isLast = i + 4 === str.length
    const v0 = c0 < 128 ? B64_LOOKUP[c0] : -1
    const v1 = c1 < 128 ? B64_LOOKUP[c1] : -1
    if (v0 < 0 || v1 < 0) return null
    let v2 = 0
    let v3 = 0
    if (isLast && pad === 2) {
      if (c2 !== 61 || c3 !== 61) return null
      // reject non-zero trailing pad bits
      if ((v1 & 0x0f) !== 0) return null
    } else if (isLast && pad === 1) {
      v2 = c2 < 128 ? B64_LOOKUP[c2] : -1
      if (v2 < 0 || c3 !== 61) return null
      if ((v2 & 0x03) !== 0) return null
    } else {
      v2 = c2 < 128 ? B64_LOOKUP[c2] : -1
      v3 = c3 < 128 ? B64_LOOKUP[c3] : -1
      if (v2 < 0 || v3 < 0) return null
    }
    const n = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3
    if (outPos < outLen) out[outPos++] = (n >> 16) & 0xff
    if (outPos < outLen) out[outPos++] = (n >> 8) & 0xff
    if (outPos < outLen) out[outPos++] = n & 0xff
  }
  return out
}

const COMPACT_VEC_TAG_SPARSE_I16 = 0x01
const COMPACT_VEC_TAG_DENSE_I8 = 0x02

/**
 * 紧凑无损/近无损单位向量编码（纯 JS、零 node:*，供事件溯源 faithful replay）：
 *   - 稀疏向量（nnz <= min(256, dim/4)）：Tag 0x01 + uint16 nnz + (uint16 idx, int16 q) * nnz，重建 cos >= 0.999999；
 *   - 稠密向量：Tag 0x02 + int8[dim]，重建 cos >= 0.9999。
 * @param {number[]|ArrayBufferView|null|undefined} vec
 * @param {number} [dim=LATENT_DIM]
 * @returns {string} 标准 Base64；零/非法向量返回 ''
 */
export function encodeCompactUnitVector(vec, dim = LATENT_DIM) {
  const d = validDim(dim)
  if (!isVectorLike(vec) || vec.length !== d || isZeroVector(vec)) return ''
  const u = normalizeVector(vec, d)
  let maxAbs = 0
  let nnz = 0
  for (let i = 0; i < d; i++) {
    const a = Math.abs(u[i])
    if (a > 1e-12) {
      nnz++
      if (a > maxAbs) maxAbs = a
    }
  }
  if (nnz === 0 || maxAbs <= 1e-12) return ''

  const sparseCap = Math.min(256, d >>> 2)
  if (nnz <= sparseCap) {
    const bytes = new Uint8Array(3 + nnz * 4)
    bytes[0] = COMPACT_VEC_TAG_SPARSE_I16
    bytes[1] = nnz & 0xff
    bytes[2] = (nnz >>> 8) & 0xff
    let pos = 3
    for (let i = 0; i < d; i++) {
      if (Math.abs(u[i]) <= 1e-12) continue
      const q = Math.max(-32767, Math.min(32767, Math.round((u[i] / maxAbs) * 32767)))
      const qU16 = q < 0 ? q + 0x10000 : q
      bytes[pos++] = i & 0xff
      bytes[pos++] = (i >>> 8) & 0xff
      bytes[pos++] = qU16 & 0xff
      bytes[pos++] = (qU16 >>> 8) & 0xff
    }
    return bytesToBase64(bytes)
  }

  const bytes = new Uint8Array(1 + d)
  bytes[0] = COMPACT_VEC_TAG_DENSE_I8
  for (let i = 0; i < d; i++) {
    const q = Math.max(-127, Math.min(127, Math.round((u[i] / maxAbs) * 127)))
    bytes[1 + i] = q < 0 ? q + 256 : q
  }
  return bytesToBase64(bytes)
}

/**
 * 严格解码 encodeCompactUnitVector() 产出的 Base64 单位向量。
 * 拒绝非法 Base64、未知 tag、截断/冗余字节、越界或重复稀疏索引及零向量。
 * @param {string} b64
 * @param {number} [dim=LATENT_DIM]
 * @param {Float64Array|null} [targetBuf=null]
 * @returns {Float64Array|number[]|null}
 */
export function decodeCompactUnitVector(b64, dim = LATENT_DIM, targetBuf = null) {
  const d = validDim(dim)
  if (typeof b64 !== 'string' || b64.length === 0) return null
  const bytes = base64ToBytes(b64)
  if (!bytes || bytes.byteLength < 2) return null

  const out = (targetBuf instanceof Float64Array && targetBuf.length === d)
    ? targetBuf
    : new Float64Array(d)
  out.fill(0)

  const tag = bytes[0]
  if (tag === COMPACT_VEC_TAG_SPARSE_I16) {
    if (bytes.byteLength < 3) return null
    const nnz = bytes[1] | (bytes[2] << 8)
    const sparseCap = Math.min(256, d >>> 2)
    if (nnz === 0 || nnz > sparseCap || bytes.byteLength !== 3 + nnz * 4) return null
    let prevIdx = -1
    let sumSq = 0
    for (let k = 0; k < nnz; k++) {
      const p = 3 + k * 4
      const idx = bytes[p] | (bytes[p + 1] << 8)
      if (idx <= prevIdx || idx >= d) return null
      prevIdx = idx
      const qU16 = bytes[p + 2] | (bytes[p + 3] << 8)
      const q = qU16 >= 0x8000 ? qU16 - 0x10000 : qU16
      if (q < -32767 || q > 32767) return null
      out[idx] = q
      sumSq += q * q
    }
    if (sumSq <= 0) return null
    const inv = 1 / Math.sqrt(sumSq)
    for (let i = 0; i < d; i++) {
      if (out[i] !== 0) out[i] *= inv
    }
    return out
  }

  if (tag === COMPACT_VEC_TAG_DENSE_I8) {
    if (bytes.byteLength !== 1 + d) return null
    let sumSq = 0
    for (let i = 0; i < d; i++) {
      const u8 = bytes[1 + i]
      const q = u8 >= 128 ? u8 - 256 : u8
      if (q < -127 || q > 127) return null
      out[i] = q
      sumSq += q * q
    }
    if (sumSq <= 0) return null
    const inv = 1 / Math.sqrt(sumSq)
    for (let i = 0; i < d; i++) out[i] *= inv
    return out
  }

  return null
}
