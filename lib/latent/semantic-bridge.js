/**
 * V2.3 M3 · 纯内存派生 IDF² 一跳 Term-RI 间接共现语义桥（Zero-Disk / Zero-VRAM / 零外部依赖）。
 *
 * 设计约束（对照 docs/RESEARCH-V2.3-PULSAR.md §3.3 & §4.3）：
 *   1. 零 `node:*`、零文件系统 IO、零静态索引矩阵落盘；
 *   2. 仅从活跃 SQLite 事实与 VAULT 白盒种子纯内存确定性编译，源数据删改即同步遗忘；
 *   3. 稀疏元素向量 e_u ∈ {-1, 0, +1}^D（16 个互异非零项，8 个 +1 / 8 个 -1，零均值）
 *      经 Murmur3 fmix32 即时生成，编译结束后立即丢弃临时表；
 *   4. 冷启动平滑混合 λ = min(0.45, 0.45 * N_cooc / 500)，零共现时严格退化为字面哈希基线；
 *   5. 对外遥测仅暴露纯数值/布尔摘要，绝不暴露词元、原文或任何相似度分数。
 */

import {
  LATENT_DIM,
  validDim,
  fnv1a32,
  zeroVector,
  normalizeVector,
  isZeroVector,
  hashTextToUnitVector,
  blendUnitVectors,
} from './vector.js'
import { mix32 } from './vsa.js'

export const SEMANTIC_BRIDGE_VERSION = 1
export const BRIDGE_MAX_LAMBDA = 0.45
export const BRIDGE_COLD_START_NORM = 500
export const BRIDGE_ELEMENTAL_NONZEROS = 16
export const MAX_BRIDGE_DOCS = 2000
export const MAX_BRIDGE_VOCAB = 6000
export const MAX_TOKENS_PER_DOC = 48
export const MAX_BRIDGE_DOC_CHARS = 1024
export const HUB_DF_RATIO = 0.5
export const HUB_MIN_DOCS = 10

const STOP_CHARS = new Set(
  '的 了 吗 呢 啊 吧 是 在 有 和 就 都 也 还 要 会 能 这 那 么 一 个 们 他 她 它 呀 哦 嗯 哈 啦 着 过 得 地 很 太 真 对 说 嘛 呗 把 被 让 给 与 或 而 但 如 若 之 其 为 以 于 及'.split(' '),
)

const EN_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'are', 'was', 'were',
  'is', 'in', 'on', 'of', 'to', 'by', 'at', 'or', 'an', 'be', 'it', 'as',
  'not', 'no', 'null', 'true', 'false', 'http', 'https', 'user', 'assistant',
])

const CONTROL_CHAR_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g
const MESSAGE_ID_RE = /\[message_id:[^\]]+\]/gi
const AT_USER_RE = /@_user_\d+/gi
const URL_RE = /https?:\/\/\S+/gi
const PLATFORM_ID_RE = /(?<![A-Za-z0-9-])(cli|ou|oc|om|on|app)_[A-Za-z0-9_-]{4,}/gi
const ASCII_TOKEN_RE = /[a-z0-9][a-z0-9_]*(?:[.-][a-z0-9_]+)*/g
const HAN_SEG_RE = /[\u4e00-\u9fff]+/g

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const round6 = (x) => {
  const r = Math.round(x * 1e6) / 1e6
  return r === 0 ? 0 : r
}

function strictFinite(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return NaN
  const n = Number(v)
  return Number.isFinite(n) ? n : NaN
}

function normalizeDocInput(doc) {
  if (typeof doc === 'string') return doc
  if (!doc || typeof doc !== 'object') return ''
  if (typeof doc.text === 'string' && doc.text.trim()) {
    return doc.text
  }
  if (typeof doc.label === 'string' && doc.label.trim()) return doc.label
  const parts = []
  if (typeof doc.subject === 'string' && doc.subject.trim()) parts.push(doc.subject.trim())
  if (typeof doc.predicate === 'string' && doc.predicate.trim()) parts.push(doc.predicate.trim())
  if (typeof doc.object === 'string' && doc.object.trim()) parts.push(doc.object.trim())
  return parts.join(' ')
}

/**
 * 提取去重且有界（最多 48 个）的 Term-RI 语义桥词元。
 * 保留版本号/型号（如 v2.3.0 / gpt-5）不做点号拆碎；CJK 停用字切段防伪 bigram。
 *
 * @param {string} rawText
 * @param {number} [maxTokens=MAX_TOKENS_PER_DOC]
 * @returns {string[]}
 */
export function extractBridgeTokens(rawText, maxTokens = MAX_TOKENS_PER_DOC) {
  if (typeof rawText !== 'string' || !rawText) return []
  const cap = Number.isInteger(maxTokens) && maxTokens > 0
    ? Math.min(MAX_TOKENS_PER_DOC, maxTokens)
    : MAX_TOKENS_PER_DOC
  const cleaned = rawText
    .slice(0, MAX_BRIDGE_DOC_CHARS)
    .replace(CONTROL_CHAR_RE, ' ')
    .replace(MESSAGE_ID_RE, ' ')
    .replace(AT_USER_RE, ' ')
    .replace(URL_RE, ' ')
    .replace(PLATFORM_ID_RE, ' ')
    .toLowerCase()
    .trim()
  if (!cleaned) return []

  // Max-Min Fair Water-Filling 词元预算分配（Bertsekas & Gallager 1992）：
  // 分别采集去重后的 ASCII 词元与经停用字切段/去重后的实际入队汉字 bigram |H|，
  // 单侧不足 floor(cap/2) 时自动让渡全部剩余配额给另一侧，零槽位浪费且双侧互不饿死。
  const asciiTokens = []
  const asciiSeen = new Set()
  ASCII_TOKEN_RE.lastIndex = 0
  let m
  while (asciiTokens.length < cap && (m = ASCII_TOKEN_RE.exec(cleaned)) !== null) {
    const tok = m[0].replace(/[._-]+$/, '')
    if (tok.length < 2 || EN_STOP_WORDS.has(tok)) continue
    const key = `a:${tok}`
    if (asciiSeen.has(key)) continue
    asciiSeen.add(key)
    asciiTokens.push(key)
  }

  const hanTokens = []
  const hanSeen = new Set()
  if (/[\u4e00-\u9fff]/.test(cleaned)) {
    HAN_SEG_RE.lastIndex = 0
    let hm
    while (hanTokens.length < cap && (hm = HAN_SEG_RE.exec(cleaned)) !== null) {
      const seg = hm[0]
      let chunk = []
      const flush = () => {
        for (let i = 0; i + 1 < chunk.length && hanTokens.length < cap; i++) {
          const key = `g2:${chunk[i]}${chunk[i + 1]}`
          if (hanSeen.has(key)) continue
          hanSeen.add(key)
          hanTokens.push(key)
        }
        chunk = []
      }
      for (const ch of seg) {
        if (STOP_CHARS.has(ch)) {
          if (chunk.length > 0) flush()
        } else {
          chunk.push(ch)
        }
      }
      if (chunk.length > 0) flush()
    }
  }

  const half = Math.floor(cap / 2)
  const asciiBudget = Math.min(asciiTokens.length, Math.max(half, cap - hanTokens.length))
  const hanBudget = Math.min(hanTokens.length, cap - asciiBudget)
  return [
    ...asciiTokens.slice(0, asciiBudget),
    ...hanTokens.slice(0, hanBudget),
  ]
}

/**
 * 为词元即时生成确定性零均值稀疏元素向量（互异索引，前半 +1、后半 -1）。
 * @returns {{indices: Int32Array, signs: Int8Array}}
 */
function elementalIndices(token, dim, k = BRIDGE_ELEMENTAL_NONZEROS) {
  let effK = Math.min(Math.max(0, k), dim)
  // 强制偶数非零位，严格保持零均值（effK/2 个 +1、effK/2 个 -1）
  effK = effK & ~1
  const indices = new Int32Array(effK)
  const signs = new Int8Array(effK)
  if (effK === 0) return { indices, signs }

  const used = new Set()
  const seed = fnv1a32(String(token ?? ''), 0x9e3779b1)
  const maxProbes = effK * 16 + 64
  let step = 0
  let filled = 0
  const half = Math.floor(effK / 2)

  while (filled < effK && step < maxProbes) {
    const idx = mix32((seed ^ Math.imul(++step, 0x9e3779b9)) >>> 0) % dim
    if (used.has(idx)) continue
    used.add(idx)
    indices[filled] = idx
    signs[filled] = filled < half ? 1 : -1
    filled++
  }
  if (filled < effK) {
    for (let idx = 0; idx < dim && filled < effK; idx++) {
      if (used.has(idx)) continue
      used.add(idx)
      indices[filled] = idx
      signs[filled] = filled < half ? 1 : -1
      filled++
    }
  }
  return { indices, signs }
}

/**
 * 从纯内存文档列表编译确定性 IDF² 加权一跳 Term-RI 语义桥（零落盘、零静态索引矩阵驻留）。
 *
 * @param {Array<string|object>} documents
 * @param {object} [opts]
 * @param {number} [opts.dim=1024]
 * @param {number} [opts.maxDocs=2000]
 * @param {number} [opts.maxVocab=6000]
 * @param {number} [opts.nonZeros=16]
 * @returns {object}
 */
export function compileTermRiBridge(documents, opts = {}) {
  const dim = validDim(opts?.dim ?? LATENT_DIM)
  const rawMaxDocs = opts?.maxDocs
  const maxDocs = Number.isInteger(rawMaxDocs) && rawMaxDocs >= 1
    ? Math.min(2500, rawMaxDocs)
    : MAX_BRIDGE_DOCS
  const rawMaxVocab = opts?.maxVocab
  const maxVocab = Number.isInteger(rawMaxVocab) && rawMaxVocab >= 16
    ? Math.min(8000, rawMaxVocab)
    : MAX_BRIDGE_VOCAB
  const rawNz = opts?.nonZeros
  const nonZeros = Number.isInteger(rawNz) && rawNz >= 2
    ? (Math.min(32, rawNz) & ~1)
    : BRIDGE_ELEMENTAL_NONZEROS

  const inputList = Array.isArray(documents) ? documents : []
  const slice = inputList.length > maxDocs ? inputList.slice(inputList.length - maxDocs) : inputList

  // Pass 1：分词 + 统计 DF
  const parsedDocs = []
  const dfMap = new Map()
  for (let i = 0; i < slice.length; i++) {
    const text = normalizeDocInput(slice[i])
    if (!text) continue
    const tokens = extractBridgeTokens(text)
    if (!tokens.length) continue
    parsedDocs.push(tokens)
    for (let j = 0; j < tokens.length; j++) {
      const t = tokens[j]
      dfMap.set(t, (dfMap.get(t) || 0) + 1)
    }
  }

  const docCount = parsedDocs.length
  const termVectors = new Map()
  const idfMap = new Map()
  if (docCount === 0) {
    return Object.freeze({
      version: SEMANTIC_BRIDGE_VERSION,
      dim,
      docCount: 0,
      vocabSize: 0,
      coocCount: 0,
      lambda: 0,
      _terms: termVectors,
      _idf: idfMap,
    })
  }

  // 计算平滑 IDF 并执行高频枢轴词抑制（HUB_DF_RATIO > 0.5 且 N >= 10）
  const suppressHubs = docCount >= HUB_MIN_DOCS
  for (const [term, df] of dfMap.entries()) {
    if (suppressHubs && (df / docCount) > HUB_DF_RATIO) {
      idfMap.set(term, 0)
    } else {
      idfMap.set(term, Math.log((docCount + 1) / (df + 1) + 1))
    }
  }

  // 按逆近序（最新文档优先）筛选最多 maxVocab 个可积累共现的词元，严格约束堆内存上限
  const allowedVocab = new Set()
  for (let i = parsedDocs.length - 1; i >= 0 && allowedVocab.size < maxVocab; i--) {
    const tokens = parsedDocs[i]
    if (tokens.length < 2) continue
    for (let j = 0; j < tokens.length && allowedVocab.size < maxVocab; j++) {
      const t = tokens[j]
      if ((idfMap.get(t) || 0) > 0) allowedVocab.add(t)
    }
  }

  // Pass 2：稀疏一跳 IDF² 加权累积（临时 elemental 缓存仅存在于函数栈内，返回前即释放）
  const elemCache = new Map()
  const getElem = (tok) => {
    let e = elemCache.get(tok)
    if (!e) {
      e = elementalIndices(tok, dim, nonZeros)
      elemCache.set(tok, e)
    }
    return e
  }

  for (let d = 0; d < parsedDocs.length; d++) {
    const tokens = parsedDocs[d]
    if (tokens.length < 2) continue
    const active = []
    for (let j = 0; j < tokens.length; j++) {
      const t = tokens[j]
      const idf = idfMap.get(t) || 0
      if (idf > 0) active.push({ t, idf2: idf * idf, elem: getElem(t) })
    }
    if (active.length < 2) continue

    for (let i = 0; i < active.length; i++) {
      const target = active[i]
      if (!allowedVocab.has(target.t)) continue
      let acc = termVectors.get(target.t)
      if (!acc) {
        acc = new Float32Array(dim)
        termVectors.set(target.t, acc)
      }
      for (let j = 0; j < active.length; j++) {
        if (i === j) continue
        const nb = active[j]
        const w = nb.idf2
        const { indices, signs } = nb.elem
        for (let p = 0; p < indices.length; p++) {
          acc[indices[p]] += signs[p] * w
        }
      }
    }
  }
  elemCache.clear()

  // Pass 3：原地 L2 归一化并剔除零向量
  for (const [term, vec] of termVectors.entries()) {
    let maxAbs = 0
    for (let i = 0; i < dim; i++) {
      const a = Math.abs(vec[i])
      if (Number.isFinite(a) && a > maxAbs) maxAbs = a
    }
    if (maxAbs <= 1e-12) {
      termVectors.delete(term)
      continue
    }
    let sumSq = 0
    for (let i = 0; i < dim; i++) {
      const v = Number.isFinite(vec[i]) ? vec[i] / maxAbs : 0
      vec[i] = v
      sumSq += v * v
    }
    const norm = Math.sqrt(sumSq)
    if (!Number.isFinite(norm) || maxAbs * norm <= 1e-12) {
      termVectors.delete(term)
      continue
    }
    for (let i = 0; i < dim; i++) vec[i] /= norm
  }

  // 裁剪 _idf 仅保留活跃词元，防止被淘汰词元残留占用内存
  for (const term of idfMap.keys()) {
    if (!termVectors.has(term)) idfMap.delete(term)
  }

  const coocCount = termVectors.size
  const lambda = round6(clamp(BRIDGE_MAX_LAMBDA * (coocCount / BRIDGE_COLD_START_NORM), 0, BRIDGE_MAX_LAMBDA))

  return Object.freeze({
    version: SEMANTIC_BRIDGE_VERSION,
    dim,
    docCount,
    vocabSize: coocCount,
    coocCount,
    lambda,
    _terms: termVectors,
    _idf: idfMap,
  })
}

function isUsableBridge(bridge, dim) {
  return Boolean(
    bridge &&
    typeof bridge === 'object' &&
    bridge.dim === dim &&
    bridge._terms instanceof Map &&
    bridge._idf instanceof Map &&
    bridge._terms.size > 0,
  )
}

/**
 * 将文本映射为 IDF 加权的纯共现上下文单位向量（无命中或桥为空时返回零向量）。
 *
 * @param {object|null|undefined} bridge
 * @param {string} text
 * @returns {number[]}
 */
export function encodeContextVector(bridge, text) {
  const dim = validDim(bridge?.dim ?? LATENT_DIM)
  if (!isUsableBridge(bridge, dim) || typeof text !== 'string' || !text.trim()) {
    return zeroVector(dim)
  }
  const tokens = extractBridgeTokens(text)
  if (!tokens.length) return zeroVector(dim)

  const acc = new Float64Array(dim)
  let matched = 0
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    const vec = bridge._terms.get(t)
    if (!vec || vec.length !== dim) continue
    const idf = bridge._idf.get(t)
    const w = Number.isFinite(idf) && idf > 0 ? idf : 0
    if (w <= 0) continue
    for (let j = 0; j < dim; j++) {
      const val = vec[j]
      if (Number.isFinite(val)) acc[j] += w * val
    }
    matched++
  }
  if (matched === 0) return zeroVector(dim)
  return normalizeVector(acc, dim)
}

/**
 * 将字面哈希向量与 IDF² 共现上下文向量按平滑 λ 融合到单位超球面。
 * 冷启动（λ = 0 或无共现命中）时逐位等价于 hashTextToUnitVector。
 *
 * @param {object|null|undefined} bridge
 * @param {string} text
 * @param {object} [opts]
 * @param {number} [opts.dim]
 * @param {number} [opts.lambda]
 * @returns {number[]}
 */
export function encodeWithBridge(bridge, text, opts = {}) {
  const dim = validDim(opts?.dim ?? bridge?.dim ?? LATENT_DIM)
  const vLit = hashTextToUnitVector(text, dim)
  if (!isUsableBridge(bridge, dim)) return vLit

  const override = strictFinite(opts?.lambda)
  const bridgeLambda = strictFinite(bridge.lambda)
  const effLambda = Number.isFinite(override)
    ? clamp(override, 0, BRIDGE_MAX_LAMBDA)
    : (Number.isFinite(bridgeLambda) ? clamp(bridgeLambda, 0, BRIDGE_MAX_LAMBDA) : 0)
  if (effLambda <= 0) return vLit

  const vCooc = encodeContextVector(bridge, text)
  if (isZeroVector(vCooc)) return vLit
  if (isZeroVector(vLit)) return vCooc

  return blendUnitVectors([
    { vector: vLit, weight: 1 - effLambda },
    { vector: vCooc, weight: effLambda },
  ], dim)
}

/**
 * 返回严格脱敏的语义桥遥测摘要（仅布尔、时间戳与数字，零词元、零原文、零分数）。
 *
 * @param {object|null|undefined} bridge
 * @param {{enabled?:boolean, active?:boolean, dirty?:boolean, lastCompiledAt?:string|null}} [flags]
 * @returns {{enabled:boolean, active:boolean, built:boolean, dirty:boolean, lastCompiledAt:string|null, docCount:number, vocabSize:number, coocCount:number, lambda:number}}
 */
export function getBridgeTelemetry(bridge, flags = {}) {
  const valid = Boolean(bridge && typeof bridge === 'object')
  const count = (v) => {
    if (!Number.isFinite(v) || v <= 0) return 0
    const t = Math.trunc(v)
    return t === 0 ? 0 : t
  }
  const lam = valid && Number.isFinite(bridge.lambda) && bridge.lambda > 0
    ? round6(clamp(bridge.lambda, 0, BRIDGE_MAX_LAMBDA))
    : 0
  const lastCompiledAt = typeof flags?.lastCompiledAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(flags.lastCompiledAt)
    ? flags.lastCompiledAt
    : null
  return {
    enabled: Boolean(flags?.enabled),
    active: Boolean(flags?.active),
    built: valid,
    dirty: Boolean(flags?.dirty),
    lastCompiledAt,
    docCount: valid ? count(bridge.docCount) : 0,
    vocabSize: valid ? count(bridge.vocabSize) : 0,
    coocCount: valid ? count(bridge.coocCount) : 0,
    lambda: lam,
  }
}
