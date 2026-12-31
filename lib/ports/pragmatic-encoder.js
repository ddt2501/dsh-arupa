/**
 * Core Port · PragmaticEncoderPort（第 6 端口 · 端侧去话题语用预测编码器）。
 *
 * 架构红线（Locked Spec v1.5）：
 *   1. 本模块保持 100% 零外部依赖（仅用 `node:fs` / `node:os` / `node:path` / `node:crypto` / `node:url`）；
 *   2. 默认 `enabled: true`（`jepa.enabled: true`）；优先探测共享侧载运行包：
 *        - `opts.runtimeDir || opts.modelDir`
 *        - `process.env.ARUPA_JEPA_DIR`
 *        - `~/.arupa/runtime/jepa-win-x64`
 *        - `~/.arupa/models/jepa-e52-int8`
 *   3. 严格安全校验：
 *        - 逐段 `lstatSync` 拒绝 symlink/junction + `realpathSync` 包含校验；
 *        - `verifyHashes !== false`（默认）时强制要求 `manifest.json`（≤256KB）存在且为
 *          `modelFile`、`tokenizerFile` 及任何动态 import 的侧载入口提供有效 64 位 SHA-256 哈希（fail-closed）；
 *        - 大文件流式分块哈希，避免 147 MB ONNX 堆内存尖峰。
 *   4. 任何缺失、关闭、校验失败、缺 `onnxruntime-node` 或推理异常一律 **fail-soft** 降级为
 *      `mode: 'm3-fallback'`（返回 `null`，绝不抛错阻断宿主启动；reason 严格脱敏，绝不泄漏宿主机路径）。
 *   5. 并发与生命周期安全：`initOnce` 在每次 `await` 后重检 `disposed`；`inFlightRuns` 引用计数延迟释放 ONNX 会话。
 */

import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expandHomePath } from '../paths.js'
import {
  centerNormSem384,
  evaluateM3AntiSycophancy,
  whitenPred32,
  whitenStyle64,
} from '../latent/index.js'
import { loadUnigramTokenizerFile } from './unigram-tokenizer.js'

export const DEFAULT_JEPA_MODEL_ID = 'arupa-jepa-e52-e5-selective-int8'
export const DEFAULT_JEPA_MODEL_FILE = 'arupa_jepa_e52_e5_selective_int8.onnx'
export const JEPA_V4_MODEL_ID = 'arupa-jepa-v4-multihead-int8'
export const JEPA_V4_ENCODER_FILE = 'arupa_jepa_v4_multihead_int8.onnx'
export const JEPA_V4_PREDICTOR_FILE = 'arupa_jepa_v4_predictor.onnx'
export const DEFAULT_JEPA_TOKENIZER_FILE = 'tokenizer.json'
export const DEFAULT_JEPA_MANIFEST_FILE = 'manifest.json'
export const JEPA_INTRINSIC_DIM = 13

const DEFAULT_FUSION_ALPHA = 0.35
const DEFAULT_MAX_SEQ_LEN = 128
const DEFAULT_INTRA_THREADS = 4
const MAX_MANIFEST_BYTES = 256 * 1024
const MAX_TEXT_PREFIX_LEN = 32
const HASH_CHUNK_BYTES = 64 * 1024
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i
const MODEL_ID_RE = /^[A-Za-z0-9._:@/-]{1,80}$/
const SIDECAR_ORT_REL = 'node_modules/onnxruntime-node/dist/index.js'
const SIDECAR_VERIFIED_EXTS = new Set(['.js', '.cjs', '.mjs', '.node', '.dll', '.so', '.dylib', '.wasm', '.json'])
const VERSIONED_SO_RE = /\.so(?:\.\d+)+$/i
const MAX_SIDECAR_DEPTH = 12
const MAX_SIDECAR_ENTRIES = 1024

const SAFE_REASON_CODES = new Set([
  'disabled',
  'disposed',
  'runtime-not-found',
  'missing',
  'not-directory',
  'symlink-rejected',
  'path-escape',
  'model-missing',
  'model-not-file',
  'predictor-missing',
  'predictor-not-file',
  'tokenizer-missing',
  'tokenizer-not-file',
  'manifest-missing',
  'manifest-invalid',
  'manifest-hash-missing',
  'sidecar-hash-missing',
  'sidecar-hash-mismatch',
  'sidecar-too-large',
  'tokenizer-adapter-missing',
  'tokenizer-encode-failed',
  'invalid-session',
  'not-initialized',
  'ort-unavailable',
  'init-failed',
  'inference-failed',
])

function lstatOrNull(targetPath) {
  try {
    return lstatSync(targetPath)
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return null
    throw err
  }
}

function isStrictlyInside(parentDir, childPath) {
  const rel = relative(resolve(parentDir), resolve(childPath))
  return Boolean(rel && rel !== '.' && rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel))
}

function sanitizeEncoderReason(errOrReason, fallback = 'init-failed') {
  if (typeof errOrReason === 'string') {
    const s = errOrReason.trim()
    if (SAFE_REASON_CODES.has(s) || /^hash-mismatch:[A-Za-z0-9._-]+$/.test(s)) return s
    return fallback
  }
  const code = typeof errOrReason?.code === 'string' ? errOrReason.code.trim() : ''
  if (SAFE_REASON_CODES.has(code)) return code
  if (/^[A-Z0-9_]{3,32}$/.test(code)) return `err:${code}`
  return fallback
}

function sanitizeModelId(raw, fallback = DEFAULT_JEPA_MODEL_ID) {
  if (typeof raw !== 'string') return fallback
  const s = raw.trim()
  if (!s || !MODEL_ID_RE.test(s)) return fallback
  if (
    s.startsWith('/')
    || s.includes('//')
    || s.includes('..')
    || s.includes('\\')
    || /^[A-Za-z]:/.test(s)
    || /(?:^|\/)[A-Za-z]:/.test(s)
    || /(?:^|\/)(?:Users|home|etc|var|opt|root)\//i.test(s)
    || /^(?:sk-|ou_|cli_|oc_)/i.test(s)
  ) return fallback
  return s
}

function sanitizeTextPrefix(raw, fallback = '') {
  if (typeof raw !== 'string') return fallback
  if (raw.length > MAX_TEXT_PREFIX_LEN || /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/.test(raw)) return fallback
  return raw
}

function defaultTextPrefixForModel(modelId) {
  return /(?:^|[-_])e5(?:[-_]|$)/i.test(String(modelId ?? '')) ? 'passage: ' : ''
}

function assertNoSymlinkAncestors(absDir) {
  const parsed = parsePath(absDir)
  const rest = absDir.slice(parsed.root.length).split(/[\\/]+/).filter(Boolean)
  let cur = parsed.root
  for (const seg of rest) {
    cur = join(cur, seg)
    const st = lstatOrNull(cur)
    if (!st) return { ok: false, reason: 'missing' }
    if (st.isSymbolicLink()) return { ok: false, reason: 'symlink-rejected' }
  }
  const leaf = lstatOrNull(absDir)
  if (!leaf) return { ok: false, reason: 'missing' }
  if (!leaf.isDirectory()) return { ok: false, reason: 'not-directory' }
  return { ok: true, stat: leaf }
}

function assertContainedRegularFile(rootDir, relPosix) {
  const segs = String(relPosix ?? '').split('/').filter(Boolean)
  if (!segs.length || segs.some((s) => s === '.' || s === '..' || s.includes('\\') || s.includes(':'))) {
    return { ok: false, reason: 'path-escape', path: null }
  }
  let cur = rootDir
  for (let i = 0; i < segs.length; i++) {
    cur = join(cur, segs[i])
    const st = lstatOrNull(cur)
    if (!st) return { ok: false, reason: 'missing', path: cur }
    if (st.isSymbolicLink()) return { ok: false, reason: 'symlink-rejected', path: cur }
    if (i < segs.length - 1 && !st.isDirectory()) return { ok: false, reason: 'not-file', path: cur }
    if (i === segs.length - 1 && !st.isFile()) return { ok: false, reason: 'not-file', path: cur }
  }
  const realRoot = realpathSync(rootDir)
  const realFile = realpathSync(cur)
  if (!isStrictlyInside(realRoot, realFile)) {
    return { ok: false, reason: 'path-escape', path: cur }
  }
  return { ok: true, path: cur }
}

/** 分块流式计算 SHA-256（O_NOFOLLOW + O_NONBLOCK + fstatSync inode 复核，避免 147 MB ONNX 堆内存尖峰） */
function sha256File(filePath) {
  const lst = lstatSync(filePath)
  if (lst.isSymbolicLink() || !lst.isFile()) {
    throw makeCodeError('symlink-rejected', 'Hash target must be a regular non-symlink file')
  }
  const flags = constants.O_RDONLY
    | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
    | (typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0)
  const fd = openSync(filePath, flags)
  try {
    const fst = fstatSync(fd)
    if (!fst.isFile()) throw makeCodeError('symlink-rejected', 'Hash target is not a regular file')
    if (lst.ino && fst.ino && (fst.dev !== lst.dev || fst.ino !== lst.ino)) {
      throw makeCodeError('symlink-rejected', 'Hash target changed during open')
    }
    const hash = createHash('sha256')
    const buf = Buffer.allocUnsafe(HASH_CHUNK_BYTES)
    let pos = 0
    while (true) {
      const n = readSync(fd, buf, 0, buf.length, pos)
      if (n <= 0) break
      hash.update(buf.subarray(0, n))
      pos += n
    }
    return hash.digest('hex')
  } finally {
    closeSync(fd)
  }
}

/** O_NOFOLLOW + fstatSync inode 复核的有界 UTF-8 文件读取 */
function readFileBoundedNoFollow(filePath, maxBytes) {
  const lst = lstatSync(filePath)
  if (lst.isSymbolicLink() || !lst.isFile() || lst.size <= 0 || lst.size > maxBytes) {
    return null
  }
  const flags = constants.O_RDONLY
    | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
    | (typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0)
  const fd = openSync(filePath, flags)
  try {
    const fst = fstatSync(fd)
    if (!fst.isFile() || fst.size <= 0 || fst.size > maxBytes) return null
    if (lst.ino && fst.ino && (fst.dev !== lst.dev || fst.ino !== lst.ino)) return null
    const buf = Buffer.allocUnsafe(fst.size)
    let off = 0
    while (off < fst.size) {
      const n = readSync(fd, buf, off, fst.size - off, off)
      if (n <= 0) break
      off += n
    }
    return buf.subarray(0, off).toString('utf8')
  } finally {
    closeSync(fd)
  }
}

function buildManifestFileHashMap(manifestFiles) {
  const map = new Map()
  if (!manifestFiles || typeof manifestFiles !== 'object' || Array.isArray(manifestFiles)) {
    return map
  }
  for (const key of Object.keys(manifestFiles)) {
    const hex = readDeclaredHash(manifestFiles, key)
    if (hex) {
      const normKey = key.replace(/\\/g, '/').replace(/^\.\//, '')
      if (map.has(normKey) && map.get(normKey) !== hex) {
        throw makeCodeError('manifest-invalid', 'Conflicting duplicate normalized manifest key')
      }
      map.set(normKey, hex)
    }
  }
  return map
}

function isSidecarVerifiedFilename(name) {
  if (VERSIONED_SO_RE.test(name)) return true
  const dot = name.lastIndexOf('.')
  const ext = dot >= 0 ? name.slice(dot).toLowerCase() : ''
  return SIDECAR_VERIFIED_EXTS.has(ext)
}

function makeCodeError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

function verifySidecarTree(runtimeDir, verifiedManifestFiles) {
  const nmDir = join(runtimeDir, 'node_modules')
  const nmStat = lstatOrNull(nmDir)
  if (!nmStat) return
  if (nmStat.isSymbolicLink()) throw makeCodeError('symlink-rejected', 'Sidecar node_modules must not be a symlink')
  if (!nmStat.isDirectory()) throw makeCodeError('sidecar-hash-missing', 'Sidecar node_modules is not a directory')
  const realRoot = realpathSync(runtimeDir)
  if (!isStrictlyInside(realRoot, realpathSync(nmDir))) {
    throw makeCodeError('path-escape', 'Sidecar node_modules escapes runtimeDir')
  }
  let seenEntries = 0
  const walk = (absDir, relPrefix, depth) => {
    if (depth > MAX_SIDECAR_DEPTH) {
      throw makeCodeError('sidecar-too-large', 'Sidecar dependency tree exceeds max depth')
    }
    const entries = readdirSync(absDir)
    for (const name of entries) {
      seenEntries++
      if (seenEntries > MAX_SIDECAR_ENTRIES) {
        throw makeCodeError('sidecar-too-large', 'Sidecar dependency tree exceeds max entry count')
      }
      const childAbs = join(absDir, name)
      const childRel = `${relPrefix}/${name}`
      const st = lstatSync(childAbs)
      if (st.isSymbolicLink()) {
        throw makeCodeError('symlink-rejected', 'Sidecar entry must not be a symlink')
      }
      const realChild = realpathSync(childAbs)
      if (!isStrictlyInside(realRoot, realChild)) {
        throw makeCodeError('path-escape', 'Sidecar entry escapes runtimeDir')
      }
      if (st.isDirectory()) {
        walk(childAbs, childRel, depth + 1)
        continue
      }
      if (!st.isFile()) {
        throw makeCodeError('sidecar-hash-missing', 'Sidecar entry must be a regular file or directory')
      }
      const expectedHex = verifiedManifestFiles instanceof Map ? verifiedManifestFiles.get(childRel) : undefined
      if (!expectedHex && !isSidecarVerifiedFilename(name)) continue
      if (!expectedHex) {
        throw makeCodeError('sidecar-hash-missing', 'Sidecar dependency file lacks manifest SHA-256')
      }
      const actualHex = sha256File(childAbs).toLowerCase()
      if (actualHex !== expectedHex) {
        throw makeCodeError('sidecar-hash-mismatch', 'Sidecar dependency file SHA-256 mismatch')
      }
    }
  }
  walk(nmDir, 'node_modules', 0)
}

function readDeclaredHash(manifestFiles, key) {
  if (!manifestFiles || typeof manifestFiles !== 'object' || !Object.hasOwn(manifestFiles, key)) {
    return ''
  }
  const entry = manifestFiles[key]
  const raw = typeof entry === 'string'
    ? entry.trim()
    : (typeof entry?.sha256 === 'string' ? entry.sha256.trim() : '')
  return SHA256_HEX_RE.test(raw) ? raw.toLowerCase() : ''
}

function clamp(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x))
}

function l2NormalizeFloat32(vec) {
  const len = vec.length
  const out = new Float32Array(len)
  let sumSq = 0
  for (let i = 0; i < len; i++) {
    const v = Number(vec[i])
    if (!Number.isFinite(v)) return null
    out[i] = v
    sumSq += v * v
  }
  if (sumSq <= 1e-12) return null
  const inv = 1 / Math.sqrt(sumSq)
  for (let i = 0; i < len; i++) out[i] *= inv
  return out
}

function cosineUnit(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    const va = a[i]
    const vb = b[i]
    dot += va * vb
    na += va * va
    nb += vb * vb
  }
  if (na <= 1e-12 || nb <= 1e-12) return 0
  const cos = dot / Math.sqrt(na * nb)
  return Number.isFinite(cos) ? clamp(cos, -1, 1) : 0
}

/**
 * 纯 JS 确定性 13 维单句韵律波形特征提取（对齐 E5.2 `d_next_13` 输入张量）。
 * 零外部依赖，返回严格有限值的 Float32Array(13)。
 */
export function extractIntrinsic13(text) {
  const out = new Float32Array(JEPA_INTRINSIC_DIM)
  const raw = typeof text === 'string' ? text : ''
  const trimmed = raw.trim()
  if (!trimmed) return out

  const chars = Array.from(trimmed)
  const n = Math.max(1, chars.length)
  let cjk = 0
  let asciiAlpha = 0
  let upper = 0
  let digits = 0
  let qMarks = 0
  let exMarks = 0
  let commas = 0
  let periods = 0
  let newlines = 0
  let ellipsis = 0

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]
    const code = ch.codePointAt(0)
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) cjk++
    else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
      asciiAlpha++
      if (code >= 0x41 && code <= 0x5a) upper++
    } else if (code >= 0x30 && code <= 0x39) digits++
    else if (ch === '\n' || ch === '\r') newlines++
    if (ch === '?' || ch === '？') qMarks++
    else if (ch === '!' || ch === '！') exMarks++
    else if (ch === ',' || ch === '，' || ch === '、' || ch === ';') commas++
    else if (ch === '.' || ch === '。') periods++
    else if (ch === '…') ellipsis++
  }
  const dots3 = (trimmed.match(/\.{3,}/g) ?? []).length
  const totalEllipsis = ellipsis + dots3
  const clauses = Math.max(1, trimmed.split(/[。！？!?；;\n]+/).filter((s) => s.trim().length > 0).length)
  const tokens = trimmed.toLowerCase().split(/[\s，。！？、；：“”‘’()（）[\]{}"'`,.:;!?]+/).filter(Boolean)
  const uniqRatio = tokens.length > 0 ? new Set(tokens).size / tokens.length : 1

  out[0] = Math.min(1, Math.log1p(n) / Math.log1p(400))
  out[1] = Math.min(1, (qMarks / n) * 4)
  out[2] = Math.min(1, (exMarks / n) * 4)
  out[3] = Math.min(1, (commas / n) * 4)
  out[4] = Math.min(1, ((periods + totalEllipsis) / n) * 4)
  out[5] = cjk / n
  out[6] = digits / n
  out[7] = asciiAlpha / n
  out[8] = asciiAlpha > 0 ? upper / asciiAlpha : 0
  out[9] = Math.min(1, newlines / Math.max(1, n / 24))
  out[10] = Math.min(1, (n / clauses) / 60)
  out[11] = qMarks > 0 || exMarks > 0 ? 1 : 0
  out[12] = clamp(1 - uniqRatio, 0, 1)
  for (let i = 0; i < JEPA_INTRINSIC_DIM; i++) {
    if (!Number.isFinite(out[i])) out[i] = 0
  }
  return out
}

const V4_CODE_SYNTAX_RE = /```|`[^`\n]+`|=>|->|::|\b(?:def|class|function|const|let|var|import|export|return)\s+[A-Za-z_]|\bSELECT\b.+\bFROM\b|\bTraceback\b|\w+\(\)/gi
const V4_PUNCT_SET = new Set('，。！？；：、,.!?;:~…—-()（）[]【】"\'“”‘’'.split(''))

/**
 * JEPA-v2.1 训练同口径 13 维单句韵律波形特征提取（严格对齐 Python `compute_intrinsic_13`）。
 * 零外部依赖，返回 Float32Array(13)。
 */
export function extractIntrinsic13V4(text, speakerChanged = 1.0) {
  const out = new Float32Array(JEPA_INTRINSIC_DIM)
  const s = typeof text === 'string' ? text.trim() : ''
  if (!s) return out
  const n = Math.max(s.length, 1)
  const charLenNorm = Math.log1p(s.length) / 6.0
  const sentParts = s.split(/[。！？.!?；;]+/)
  let sentCount = 0
  for (const p of sentParts) {
    if (p.trim()) sentCount++
  }
  const sentNorm = Math.log1p(sentCount) / 3.0

  let qCnt = 0
  let eCnt = 0
  let cCnt = 0
  let pCnt = 0
  let qtCnt = 0
  let digitCnt = 0
  let latinCnt = 0
  let cjkCnt = 0
  let punctCnt = 0

  for (const ch of s) {
    const cp = ch.codePointAt(0)
    if (ch === '?' || ch === '？') qCnt++
    else if (ch === '!' || ch === '！') eCnt++
    else if (ch === ',' || ch === '，') cCnt++
    else if (ch === '.' || ch === '。') pCnt++
    if (ch === '"' || ch === '“' || ch === '”' || ch === '「' || ch === '」') qtCnt++
    if (cp >= 0x30 && cp <= 0x39) digitCnt++
    else if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a)) latinCnt++
    else if (cp >= 0x4e00 && cp <= 0x9fff) cjkCnt++
    if (V4_PUNCT_SET.has(ch)) punctCnt++
  }

  const ellMatches = s.match(/\.\.\.|…+|。。。/g)
  const ellCnt = ellMatches ? ellMatches.length : 0
  V4_CODE_SYNTAX_RE.lastIndex = 0
  const codeHits = (s.match(V4_CODE_SYNTAX_RE) ?? []).length
  const codeDensity = Math.min(1.0, codeHits / Math.max(1.0, Math.sqrt(n / 12.0)))
  const hasFence = s.includes('```') ? 1.0 : 0.0
  const spk = Number.isFinite(speakerChanged) ? speakerChanged : 1.0
  const cadence = spk * 0.5 + Math.min(punctCnt / n, 0.5) * 0.5 + hasFence * 0.25

  const r4 = (v) => (Number.isFinite(v) ? Math.round(v * 10000) / 10000 : 0)
  out[0] = r4(charLenNorm)
  out[1] = r4(sentNorm)
  out[2] = r4((qCnt / n) * 10.0)
  out[3] = r4((eCnt / n) * 10.0)
  out[4] = r4((cCnt / n) * 10.0)
  out[5] = r4((pCnt / n) * 10.0)
  out[6] = r4(ellCnt / Math.max(1, sentCount))
  out[7] = r4((qtCnt / n) * 10.0)
  out[8] = r4(digitCnt / n)
  out[9] = r4(latinCnt / n)
  out[10] = r4(cjkCnt / n)
  out[11] = r4(codeDensity)
  out[12] = r4(cadence)
  return out
}

/**
 * 在纯代数 M3 分数上做有界语用余弦融合；pragmaticCos 缺失或非有限时原样返回 m3Score。
 */
export function fuseM3AndPragmaticScores(m3Score, pragmaticCos, opts = {}) {
  const base = Number.isFinite(m3Score) ? m3Score : 0
  if (pragmaticCos === null || pragmaticCos === undefined || typeof pragmaticCos !== 'number' || !Number.isFinite(pragmaticCos)) {
    return base
  }
  const alpha = Number.isFinite(opts?.alpha) ? clamp(opts.alpha, 0, 1) : DEFAULT_FUSION_ALPHA
  const posCos = clamp(pragmaticCos, 0, 1)
  return (1 - alpha) * base + alpha * posCos
}

/**
 * 探测并严格校验共享 JEPA 运行包目录（逐段拒 symlink/junction、`verifyHashes: true` 时强制 manifest 哈希）。
 */
export function resolveJepaRuntimeDir(opts = {}) {
  const explicitModelFile = typeof opts.modelFile === 'string' && opts.modelFile ? opts.modelFile : ''
  const explicitPredictorFile = typeof opts.predictorFile === 'string' && opts.predictorFile ? opts.predictorFile : ''
  const tokenizerFile = typeof opts.tokenizerFile === 'string' && opts.tokenizerFile ? opts.tokenizerFile : DEFAULT_JEPA_TOKENIZER_FILE
  const manifestFile = typeof opts.manifestFile === 'string' && opts.manifestFile ? opts.manifestFile : DEFAULT_JEPA_MANIFEST_FILE
  const modelId = sanitizeModelId(opts.modelId, DEFAULT_JEPA_MODEL_ID)
  const verifyHashes = opts.verifyHashes !== false

  const explicitDir = (typeof opts.runtimeDir === 'string' && opts.runtimeDir.trim())
    ? opts.runtimeDir.trim()
    : ((typeof opts.modelDir === 'string' && opts.modelDir.trim()) ? opts.modelDir.trim() : '')

  const envDir = typeof process.env.ARUPA_JEPA_DIR === 'string' ? process.env.ARUPA_JEPA_DIR.trim() : ''
  const home = typeof opts.homeDir === 'string' && opts.homeDir ? opts.homeDir : homedir()
  const candidates = explicitDir
    ? [resolve(expandHomePath(explicitDir, home))]
    : [
        ...(envDir ? [resolve(expandHomePath(envDir, home))] : []),
        join(home, '.arupa', 'runtime', 'jepa-win-x64'),
        join(home, '.arupa', 'models', 'jepa-e52-int8'),
      ]

  const fail = (reason, extra = {}) => ({
    found: false,
    arch: null,
    runtimeDir: null,
    modelPath: null,
    predictorPath: null,
    tokenizerPath: null,
    manifestPath: null,
    sidecarEntryHash: null,
    tokenizerEntryHash: null,
    verifiedManifestFiles: null,
    modelId,
    textPrefix: null,
    reason,
    ...extra,
  })

  let firstFailureReason = 'runtime-not-found'
  for (const dir of candidates) {
    const dirCheck = assertNoSymlinkAncestors(dir)
    if (!dirCheck.ok) {
      if (dirCheck.reason === 'symlink-rejected') return fail('symlink-rejected')
      if (explicitDir) firstFailureReason = dirCheck.reason
      continue
    }

    let arch = 'e52-single'
    let selectedModelFile = explicitModelFile || DEFAULT_JEPA_MODEL_FILE
    let selectedPredictorFile = explicitPredictorFile || ''
    let modelCheck = null
    let predictorCheck = null

    if (!explicitModelFile) {
      const v4EncCheck = assertContainedRegularFile(dir, JEPA_V4_ENCODER_FILE)
      if (v4EncCheck.reason === 'symlink-rejected' || v4EncCheck.reason === 'path-escape') return fail(v4EncCheck.reason)
      const v4PredCheck = assertContainedRegularFile(dir, JEPA_V4_PREDICTOR_FILE)
      if (v4PredCheck.reason === 'symlink-rejected' || v4PredCheck.reason === 'path-escape') return fail(v4PredCheck.reason)
      if (v4EncCheck.ok && v4PredCheck.ok) {
        arch = 'v4-multihead'
        selectedModelFile = JEPA_V4_ENCODER_FILE
        selectedPredictorFile = JEPA_V4_PREDICTOR_FILE
        modelCheck = v4EncCheck
        predictorCheck = v4PredCheck
      } else {
        const e52Check = assertContainedRegularFile(dir, DEFAULT_JEPA_MODEL_FILE)
        if (e52Check.reason === 'symlink-rejected' || e52Check.reason === 'path-escape') return fail(e52Check.reason)
        if (e52Check.ok) {
          arch = 'e52-single'
          selectedModelFile = DEFAULT_JEPA_MODEL_FILE
          modelCheck = e52Check
        } else if (v4EncCheck.ok && !v4PredCheck.ok) {
          firstFailureReason = `predictor-${v4PredCheck.reason}`
          continue
        } else {
          firstFailureReason = `model-${e52Check.reason}`
          continue
        }
      }
    } else {
      modelCheck = assertContainedRegularFile(dir, selectedModelFile)
      if (!modelCheck.ok) {
        if (modelCheck.reason === 'symlink-rejected' || modelCheck.reason === 'path-escape') return fail(modelCheck.reason)
        firstFailureReason = `model-${modelCheck.reason}`
        continue
      }
      if (selectedModelFile === JEPA_V4_ENCODER_FILE || selectedPredictorFile) {
        arch = 'v4-multihead'
        selectedPredictorFile = selectedPredictorFile || JEPA_V4_PREDICTOR_FILE
        predictorCheck = assertContainedRegularFile(dir, selectedPredictorFile)
        if (!predictorCheck.ok) {
          if (predictorCheck.reason === 'symlink-rejected' || predictorCheck.reason === 'path-escape') return fail(predictorCheck.reason)
          firstFailureReason = `predictor-${predictorCheck.reason}`
          continue
        }
      }
    }

    const tokCheck = assertContainedRegularFile(dir, tokenizerFile)
    if (!tokCheck.ok) {
      if (tokCheck.reason === 'symlink-rejected' || tokCheck.reason === 'path-escape') return fail(tokCheck.reason)
      firstFailureReason = `tokenizer-${tokCheck.reason}`
      continue
    }
    const manifestCheck = assertContainedRegularFile(dir, manifestFile)
    if (!manifestCheck.ok) {
      if (manifestCheck.reason === 'symlink-rejected' || manifestCheck.reason === 'path-escape') return fail(manifestCheck.reason)
      if (verifyHashes) return fail('manifest-missing')
    }

    let resolvedModelId = opts.modelId
      ? modelId
      : (arch === 'v4-multihead' ? JEPA_V4_MODEL_ID : modelId)
    let resolvedTextPrefix = defaultTextPrefixForModel(resolvedModelId)
    let sidecarEntryHash = null
    let tokenizerEntryHash = null
    let verifiedManifestFiles = null
    if (manifestCheck.ok) {
      try {
        const rawManifest = readFileBoundedNoFollow(manifestCheck.path, MAX_MANIFEST_BYTES)
        if (!rawManifest) return fail('manifest-invalid')
        const manifest = JSON.parse(rawManifest.replace(/^\uFEFF/, ''))
        if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return fail('manifest-invalid')
        if (typeof manifest.modelId === 'string' && manifest.modelId.trim()) {
          resolvedModelId = sanitizeModelId(manifest.modelId, resolvedModelId)
        }
        resolvedTextPrefix = Object.hasOwn(manifest, 'textPrefix')
          ? sanitizeTextPrefix(manifest.textPrefix, '')
          : defaultTextPrefixForModel(resolvedModelId)
        if (verifyHashes) {
          if (!manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) {
            return fail('manifest-hash-missing', { modelId: resolvedModelId })
          }
          const requiredFiles = [
            [selectedModelFile, modelCheck],
            ...(predictorCheck ? [[selectedPredictorFile, predictorCheck]] : []),
            [tokenizerFile, tokCheck],
          ]
          for (const [fName, check] of requiredFiles) {
            const expectedHex = readDeclaredHash(manifest.files, fName)
            if (!expectedHex) {
              return fail('manifest-hash-missing', { modelId: resolvedModelId })
            }
            const actualHex = sha256File(check.path).toLowerCase()
            if (actualHex !== expectedHex) {
              return fail(`hash-mismatch:${fName}`, { modelId: resolvedModelId })
            }
            if (fName === tokenizerFile) tokenizerEntryHash = expectedHex
          }
          verifiedManifestFiles = buildManifestFileHashMap(manifest.files)
          const declaredSidecar = verifiedManifestFiles.get(SIDECAR_ORT_REL)
          if (declaredSidecar) sidecarEntryHash = declaredSidecar
        }
      } catch {
        return fail('manifest-invalid', { modelId: resolvedModelId })
      }
    }
    return {
      found: true,
      arch,
      runtimeDir: dir,
      modelPath: modelCheck.path,
      predictorPath: predictorCheck?.ok ? predictorCheck.path : null,
      tokenizerPath: tokCheck.path,
      manifestPath: manifestCheck.ok ? manifestCheck.path : null,
      sidecarEntryHash,
      tokenizerEntryHash,
      verifiedManifestFiles,
      modelId: resolvedModelId,
      textPrefix: resolvedTextPrefix,
      reason: null,
    }
  }
  return fail(firstFailureReason)
}

/**
 * 严格校验侧载 JEPA 运行包完整性（manifest SHA-256 + 可选 node_modules 全树 + Unigram tokenizer）。
 * 仅供安装器/诊断命令使用；返回值严格脱敏，不包含宿主机绝对路径。
 */
export function verifyJepaRuntimeBundle(runtimeDir, opts = {}) {
  const res = resolveJepaRuntimeDir({ ...opts, runtimeDir, verifyHashes: true })
  if (!res.found) {
    return {
      ok: false,
      reason: sanitizeEncoderReason(res.reason, 'manifest-invalid'),
      modelId: res.modelId,
      textPrefix: null,
      hasSidecarOrt: false,
    }
  }
  const nmStat = lstatOrNull(join(res.runtimeDir, 'node_modules'))
  const sidecarCheck = assertContainedRegularFile(res.runtimeDir, SIDECAR_ORT_REL)
  let hasSidecarOrt = false
  if (nmStat || sidecarCheck.ok) {
    if (nmStat && nmStat.isSymbolicLink()) {
      return { ok: false, reason: 'symlink-rejected', modelId: res.modelId, textPrefix: null, hasSidecarOrt: false }
    }
    if (sidecarCheck.ok) {
      if (!res.sidecarEntryHash) {
        return { ok: false, reason: 'sidecar-hash-missing', modelId: res.modelId, textPrefix: null, hasSidecarOrt: false }
      }
      try {
        const actualHex = sha256File(sidecarCheck.path).toLowerCase()
        if (actualHex !== res.sidecarEntryHash) {
          return { ok: false, reason: 'sidecar-hash-mismatch', modelId: res.modelId, textPrefix: null, hasSidecarOrt: false }
        }
        hasSidecarOrt = true
      } catch (err) {
        return { ok: false, reason: sanitizeEncoderReason(err, 'sidecar-hash-mismatch'), modelId: res.modelId, textPrefix: null, hasSidecarOrt: false }
      }
    }
    try {
      verifySidecarTree(res.runtimeDir, res.verifiedManifestFiles)
    } catch (err) {
      return { ok: false, reason: sanitizeEncoderReason(err, 'sidecar-hash-mismatch'), modelId: res.modelId, textPrefix: null, hasSidecarOrt: false }
    }
  }
  if (opts.allowDummyTokenizer !== true) {
    const loadedTok = loadUnigramTokenizerFile(res.tokenizerPath, {
      ...(res.tokenizerEntryHash ? { expectedSha256: res.tokenizerEntryHash } : {}),
    })
    if (!loadedTok) {
      return { ok: false, reason: 'tokenizer-adapter-missing', modelId: res.modelId, textPrefix: null, hasSidecarOrt }
    }
  }
  return {
    ok: true,
    reason: null,
    arch: res.arch,
    modelId: res.modelId,
    textPrefix: res.textPrefix,
    hasSidecarOrt,
  }
}

/** 创建无损回退的空语用编码器（零开销、永不抛错；cosineScore 返回 null 以保留 M3 分数） */
export function createNoopPragmaticEncoder(reason = 'disabled', opts = {}) {
  const modelId = sanitizeModelId(opts.modelId, DEFAULT_JEPA_MODEL_ID)
  const enabled = opts.enabled === true
  const state = Object.freeze({
    installed: Boolean(opts.installed),
    enabled,
    ready: false,
    degraded: true,
    mode: 'm3-fallback',
    arch: null,
    modelId,
    runtimeDir: null,
    reason: sanitizeEncoderReason(reason, 'disabled'),
  })
  return {
    async ready() { return false },
    async encodeContext() { return null },
    async encodeTarget() { return null },
    async encodeSemanticQuery() { return null },
    async encodeSemanticPassage() { return null },
    async encodeStyle() { return null },
    async predictPragmatic() { return null },
    async cosineScore() { return null },
    setEnabled() { return enabled },
    status() { return { ...state } },
    dispose() {},
  }
}

async function loadOnnxRuntimeModule(resolved, injectedOrt) {
  if (injectedOrt && typeof injectedOrt.InferenceSession?.create === 'function') {
    return injectedOrt
  }
  // Only dynamically import sidecar JS if ALL path segments are non-symlink AND full dependency tree SHA-256 matches manifest
  if (resolved?.runtimeDir) {
    const sidecarCheck = assertContainedRegularFile(resolved.runtimeDir, SIDECAR_ORT_REL)
    if (sidecarCheck.ok) {
      if (!resolved.sidecarEntryHash) {
        throw makeCodeError('sidecar-hash-missing', 'Sidecar onnxruntime-node entrypoint lacks manifest SHA-256')
      }
      const actualHex = sha256File(sidecarCheck.path).toLowerCase()
      if (actualHex !== resolved.sidecarEntryHash) {
        throw makeCodeError('sidecar-hash-mismatch', 'Sidecar onnxruntime-node entrypoint SHA-256 mismatch')
      }
      verifySidecarTree(resolved.runtimeDir, resolved.verifiedManifestFiles)
      const mod = await import(pathToFileURL(sidecarCheck.path).href)
      const ort = mod?.default ?? mod
      if (ort && typeof ort.InferenceSession?.create === 'function') return ort
    }
  }
  // Fallback to host/package-resolved onnxruntime-node
  try {
    const mod = await import('onnxruntime-node')
    const ort = mod?.default ?? mod
    if (!ort || typeof ort.InferenceSession?.create !== 'function') {
      throw makeCodeError('ort-unavailable', 'onnxruntime-node unavailable')
    }
    return ort
  } catch {
    throw makeCodeError('ort-unavailable', 'onnxruntime-node unavailable')
  }
}

function defaultEncodeWithTokenizer(tokenizer, text, maxSeqLen) {
  if (tokenizer && typeof tokenizer.encode === 'function') {
    const enc = tokenizer.encode(text, maxSeqLen)
    if (
      enc?.inputIds
      && enc?.attentionMask
      && enc.inputIds.length > 0
      && enc.inputIds.length === enc.attentionMask.length
    ) {
      return {
        inputIds: BigInt64Array.from(enc.inputIds, (v) => BigInt(v)),
        attentionMask: BigInt64Array.from(enc.attentionMask, (v) => BigInt(v)),
      }
    }
  }
  return null
}

/**
 * 创建 PragmaticEncoderPort（默认 `enabled: true`，任何异常自动无损回退 `m3-fallback`）。
 */
export function createPragmaticEncoderPort(opts = {}) {
  const enabled = opts.enabled !== false
  const modelIdInit = sanitizeModelId(opts.modelId, DEFAULT_JEPA_MODEL_ID)
  if (!enabled) {
    return createNoopPragmaticEncoder('disabled', { enabled: false, modelId: modelIdInit })
  }

  const maxSeqLen = Number.isInteger(opts.maxSeqLen) && opts.maxSeqLen > 0 ? opts.maxSeqLen : DEFAULT_MAX_SEQ_LEN
  const intraOpNumThreads = Number.isInteger(opts.intraOpNumThreads) && opts.intraOpNumThreads > 0 ? opts.intraOpNumThreads : DEFAULT_INTRA_THREADS
  const MAX_MULTIHEAD_CACHE = 32
  let resolved = null
  let session = null
  let predictorSession = null
  let ortMod = null
  let tokenizer = opts.tokenizer ?? null
  let autoLoadedTokenizer = false
  let initPromise = null
  let initAttempted = false
  let initInFlight = false
  let manualEnabled = true
  let disposed = false
  let readyFlag = false
  let degradedReason = 'not-initialized'
  let inFlightRuns = 0
  let pendingReleaseSessions = []
  const multiheadCache = new Map()

  function checkEnabled() {
    if (disposed) return false
    if (typeof opts.isEnabled === 'function') {
      try {
        if (opts.isEnabled() === false) return false
      } catch {
        return false
      }
    }
    return manualEnabled
  }

  function probeInstalledSync() {
    if (disposed) return false
    if (readyFlag) return true
    if (typeof opts.sessionFactory === 'function' && !(opts.runtimeDir || opts.modelDir)) {
      return !initAttempted || readyFlag
    }
    if (initAttempted && !readyFlag) {
      if (degradedReason === 'runtime-not-found' || degradedReason === 'missing') {
        return Boolean(resolveJepaRuntimeDir({ ...opts, verifyHashes: false }).found)
      }
      return false
    }
    return Boolean(resolveJepaRuntimeDir({ ...opts, verifyHashes: false }).found)
  }

  function clearAutoLoadedTokenizer() {
    if (autoLoadedTokenizer) {
      tokenizer = null
      autoLoadedTokenizer = false
    }
  }

  function safeRelease(sess) {
    try { sess?.release?.() } catch { /* ignore */ }
  }

  function finishPendingReleaseIfIdle() {
    if (inFlightRuns === 0 && pendingReleaseSessions.length > 0) {
      const batch = pendingReleaseSessions.splice(0)
      for (const s of batch) safeRelease(s)
    }
  }

  function makeTensor(dtype, data, dims) {
    if (ortMod && typeof ortMod.Tensor === 'function') {
      return new ortMod.Tensor(dtype, data, dims)
    }
    return { type: dtype, data, dims }
  }

  async function initOnce() {
    if (disposed) {
      readyFlag = false
      degradedReason = 'disposed'
      return false
    }
    try {
      multiheadCache.clear()
      if (typeof opts.sessionFactory === 'function') {
        const hasV4PredFactory = typeof opts.predictorSessionFactory === 'function'
        const inferredArch = opts.arch || (hasV4PredFactory ? 'v4-multihead' : 'e52-single')
        resolved = (opts.runtimeDir || opts.modelDir)
          ? resolveJepaRuntimeDir(opts)
          : {
              found: true,
              arch: inferredArch,
              runtimeDir: null,
              modelPath: null,
              predictorPath: null,
              tokenizerPath: null,
              manifestPath: null,
              sidecarEntryHash: null,
              modelId: modelIdInit,
              reason: null,
            }
        if (!resolved.found) {
          if (!disposed) {
            readyFlag = false
            degradedReason = sanitizeEncoderReason(resolved.reason, 'runtime-not-found')
          }
          return false
        }
        const created = await opts.sessionFactory({ ...resolved, maxSeqLen, intraOpNumThreads })
        if (disposed) {
          safeRelease(created)
          return false
        }
        if (!created || typeof created.run !== 'function') {
          readyFlag = false
          degradedReason = 'invalid-session'
          return false
        }
        let createdPred = null
        if (hasV4PredFactory) {
          try {
            createdPred = await opts.predictorSessionFactory({ ...resolved, maxSeqLen, intraOpNumThreads })
          } catch (predErr) {
            safeRelease(created)
            throw predErr
          }
          if (disposed) {
            safeRelease(created)
            safeRelease(createdPred)
            return false
          }
          if (!createdPred || typeof createdPred.run !== 'function') {
            safeRelease(created)
            readyFlag = false
            degradedReason = 'invalid-session'
            return false
          }
        }
        session = created
        predictorSession = createdPred
        readyFlag = true
        degradedReason = null
        return true
      }

      resolved = resolveJepaRuntimeDir(opts)
      if (!resolved.found) {
        if (!disposed) {
          readyFlag = false
          degradedReason = sanitizeEncoderReason(resolved.reason, 'runtime-not-found')
        }
        return false
      }
      if (!tokenizer || typeof tokenizer.encode !== 'function') {
        const loadedTok = loadUnigramTokenizerFile(resolved.tokenizerPath, {
          ...(resolved.tokenizerEntryHash ? { expectedSha256: resolved.tokenizerEntryHash } : {}),
        })
        if (disposed) return false
        if (!loadedTok) {
          readyFlag = false
          degradedReason = 'tokenizer-adapter-missing'
          return false
        }
        tokenizer = loadedTok
        autoLoadedTokenizer = true
      }
      const loadedOrt = await loadOnnxRuntimeModule(resolved, opts.onnxRuntime)
      if (disposed) {
        clearAutoLoadedTokenizer()
        return false
      }
      ortMod = loadedOrt
      const created = await ortMod.InferenceSession.create(resolved.modelPath, {
        executionProviders: ['cpu'],
        intraOpNumThreads,
      })
      if (disposed) {
        clearAutoLoadedTokenizer()
        safeRelease(created)
        return false
      }
      if (!created || typeof created.run !== 'function') {
        clearAutoLoadedTokenizer()
        readyFlag = false
        degradedReason = 'invalid-session'
        return false
      }
      let createdPred = null
      if (resolved.arch === 'v4-multihead' && resolved.predictorPath) {
        try {
          createdPred = await ortMod.InferenceSession.create(resolved.predictorPath, {
            executionProviders: ['cpu'],
            intraOpNumThreads,
          })
        } catch (predErr) {
          safeRelease(created)
          throw predErr
        }
        if (disposed) {
          clearAutoLoadedTokenizer()
          safeRelease(created)
          safeRelease(createdPred)
          return false
        }
        if (!createdPred || typeof createdPred.run !== 'function') {
          clearAutoLoadedTokenizer()
          safeRelease(created)
          readyFlag = false
          degradedReason = 'invalid-session'
          return false
        }
      }
      session = created
      predictorSession = createdPred
      readyFlag = true
      degradedReason = null
      return true
    } catch (err) {
      if (!disposed) {
        clearAutoLoadedTokenizer()
        readyFlag = false
        degradedReason = sanitizeEncoderReason(err, 'init-failed')
        session = null
        predictorSession = null
      }
      return false
    }
  }

  async function ensureReady() {
    if (disposed || !checkEnabled()) return false
    if (!initInFlight && !readyFlag && initAttempted && (degradedReason === 'runtime-not-found' || degradedReason === 'missing') && probeInstalledSync()) {
      initAttempted = false
      initPromise = null
      degradedReason = 'not-initialized'
    }
    if (!initPromise) {
      initAttempted = true
      initInFlight = true
      initPromise = initOnce().finally(() => {
        initInFlight = false
      })
    }
    return initPromise
  }

  function buildEncoderFeeds(clean, tokText, intrinsic) {
    const tokEnc = defaultEncodeWithTokenizer(tokenizer, tokText, maxSeqLen)
    if (!tokEnc && typeof opts.sessionFactory !== 'function') {
      if (!disposed) degradedReason = 'tokenizer-encode-failed'
      return null
    }
    const seqLen = tokEnc ? tokEnc.inputIds.length : 1
    if (ortMod && typeof ortMod.Tensor === 'function' && tokEnc) {
      return {
        input_ids: new ortMod.Tensor('int64', tokEnc.inputIds, [1, seqLen]),
        attention_mask: new ortMod.Tensor('int64', tokEnc.attentionMask, [1, seqLen]),
        d_next_13: new ortMod.Tensor('float32', intrinsic, [1, JEPA_INTRINSIC_DIM]),
      }
    }
    return {
      text: clean,
      tokText,
      input_ids: tokEnc?.inputIds ?? BigInt64Array.from([0n]),
      attention_mask: tokEnc?.attentionMask ?? BigInt64Array.from([1n]),
      d_next_13: intrinsic,
    }
  }

  async function runMultiHeadCached(text, prefixRole = 'passage') {
    const clean = typeof text === 'string' ? text.trim() : ''
    if (!clean || disposed || !checkEnabled()) return null
    const ok = await ensureReady()
    if (!ok || disposed || !session || !checkEnabled()) return null
    const isV4Multihead = resolved?.arch === 'v4-multihead' || Boolean(predictorSession)
    if (!isV4Multihead) return null

    const cloneMultiheadEntry = (ent) => ({
      zPrag: ent.zPrag ? ent.zPrag.slice() : null,
      zStyleRaw: ent.zStyleRaw ? ent.zStyleRaw.slice() : null,
      zStyleWhitened: ent.zStyleWhitened ? ent.zStyleWhitened.slice() : null,
      zSemCentered: ent.zSemCentered ? ent.zSemCentered.slice() : null,
      cleanedExits: ent.cleanedExits ? ent.cleanedExits.slice() : null,
      d13: ent.d13 ? ent.d13.slice() : null,
    })

    const prefix = prefixRole === 'query' ? 'query: ' : 'passage: '
    const cacheKey = `${prefix}\0${clean}`
    if (multiheadCache.has(cacheKey)) {
      const hit = multiheadCache.get(cacheKey)
      multiheadCache.delete(cacheKey)
      multiheadCache.set(cacheKey, hit)
      return cloneMultiheadEntry(hit)
    }

    const activeSession = session
    inFlightRuns++
    try {
      const d13 = extractIntrinsic13V4(clean, 1.0)
      const feeds = buildEncoderFeeds(clean, `${prefix}${clean}`, d13)
      if (!feeds) return null
      const outputs = await activeSession.run(feeds)
      if (disposed || !outputs || typeof outputs !== 'object') return null
      const readOut = (key) => {
        const raw = outputs[key]?.data ?? outputs[key]
        return raw && typeof raw.length === 'number' && raw.length > 0 ? Float32Array.from(raw) : null
      }
      const zPrag = l2NormalizeFloat32(readOut('z_prag') ?? [])
      const zStyleRaw = readOut('z_style')
      const zStyleWhitened = zStyleRaw ? whitenStyle64(zStyleRaw) : null
      const zSemRaw = readOut('z_sem')
      const zSemCentered = zSemRaw ? centerNormSem384(zSemRaw) : null
      const cleanedExits = readOut('cleaned_exits')
      const entry = { zPrag, zStyleRaw, zStyleWhitened, zSemCentered, cleanedExits, d13 }
      multiheadCache.set(cacheKey, entry)
      while (multiheadCache.size > MAX_MULTIHEAD_CACHE) {
        const oldest = multiheadCache.keys().next().value
        if (oldest === undefined) break
        multiheadCache.delete(oldest)
      }
      return cloneMultiheadEntry(entry)
    } catch (err) {
      if (!disposed) degradedReason = sanitizeEncoderReason(err, 'inference-failed')
      return null
    } finally {
      inFlightRuns--
      finishPendingReleaseIfIdle()
    }
  }

  async function encodeSingle(text) {
    const clean = typeof text === 'string' ? text.trim() : ''
    if (!clean || disposed || !checkEnabled()) return null
    const ok = await ensureReady()
    if (!ok || disposed || !session || !checkEnabled()) return null
    if (resolved?.arch === 'v4-multihead' || predictorSession) return null
    const activeSession = session
    inFlightRuns++
    try {
      const intrinsic = extractIntrinsic13(clean)
      const textPrefix = opts.textPrefix !== undefined
        ? sanitizeTextPrefix(opts.textPrefix, '')
        : (typeof resolved?.textPrefix === 'string' ? resolved.textPrefix : '')
      const tokText = textPrefix ? `${textPrefix}${clean}` : clean
      const feeds = buildEncoderFeeds(clean, tokText, intrinsic)
      if (!feeds) return null
      const outputs = await activeSession.run(feeds)
      if (disposed || !outputs || typeof outputs !== 'object') return null
      const firstKey = Object.keys(outputs)[0]
      const tensor = outputs.embedding ?? outputs.z_pred ?? outputs.output ?? (firstKey ? outputs[firstKey] : null)
      const rawData = tensor?.data ?? tensor
      if (!rawData || typeof rawData.length !== 'number' || rawData.length === 0) return null
      return l2NormalizeFloat32(rawData)
    } catch (err) {
      if (!disposed) degradedReason = sanitizeEncoderReason(err, 'inference-failed')
      return null
    } finally {
      inFlightRuns--
      finishPendingReleaseIfIdle()
    }
  }

  return {
    ready: ensureReady,
    async encodeContext(history, query) {
      const histParts = Array.isArray(history)
        ? history.slice(-4).map((h) => (typeof h === 'string' ? h : (h?.text ?? ''))).filter(Boolean)
        : []
      const q = typeof query === 'string' ? query.trim() : ''
      const combined = [...histParts, q].filter(Boolean).join('\n')
      return encodeSingle(combined)
    },
    async encodeTarget(text) {
      return encodeSingle(text)
    },
    async encodeSemanticQuery(text) {
      const res = await runMultiHeadCached(text, 'query')
      return res?.zSemCentered ?? null
    },
    async encodeSemanticPassage(text) {
      const res = await runMultiHeadCached(text, 'passage')
      return res?.zSemCentered ?? null
    },
    async encodeStyle(text) {
      const res = await runMultiHeadCached(text, 'passage')
      if (!res?.zStyleWhitened) return null
      return {
        zStyleRaw: res.zStyleRaw,
        zStyleWhitened: res.zStyleWhitened,
        m3: evaluateM3AntiSycophancy(res.zStyleWhitened),
      }
    },
    async predictPragmatic(historyTexts = [], queryText = '') {
      const cleanQ = typeof queryText === 'string' ? queryText.trim() : ''
      if (!cleanQ || disposed || !checkEnabled()) return null
      const qEnc = await runMultiHeadCached(cleanQ, 'passage')
      if (!qEnc?.cleanedExits || qEnc.cleanedExits.length !== 4 * 384) return null
      const activePred = predictorSession
      if (!activePred || disposed || !checkEnabled()) return null

      const histList = Array.isArray(historyTexts)
        ? historyTexts.map((h) => (typeof h === 'string' ? h.trim() : String(h?.text ?? '').trim())).filter(Boolean).slice(-4)
        : []

      let hExits = null
      let dynSeq = new Float32Array(4 * JEPA_INTRINSIC_DIM)
      if (histList.length > 0) {
        const encodedHist = []
        for (const ht of histList) {
          const he = await runMultiHeadCached(ht, 'passage')
          if (he?.cleanedExits && he.cleanedExits.length === 4 * 384) {
            encodedHist.push(he)
          }
        }
        if (encodedHist.length > 0) {
          // App Micro-Lock #1: average cleaned_exits across recent K turns THEN re-L2-normalize per exit!
          const avgEx = new Float32Array(4 * 384)
          for (const he of encodedHist) {
            for (let i = 0; i < 4 * 384; i++) avgEx[i] += he.cleanedExits[i]
          }
          for (let e = 0; e < 4; e++) {
            const slice = avgEx.subarray(e * 384, (e + 1) * 384)
            let sumSq = 0
            for (let j = 0; j < 384; j++) sumSq += slice[j] * slice[j]
            const inv = sumSq > 1e-24 ? 1 / Math.sqrt(sumSq) : 0
            for (let j = 0; j < 384; j++) slice[j] *= inv
          }
          hExits = avgEx
          const padCount = 4 - encodedHist.length
          for (let t = 0; t < 4; t++) {
            const srcIdx = t < padCount ? 0 : t - padCount
            dynSeq.set(encodedHist[srcIdx].d13, t * JEPA_INTRINSIC_DIM)
          }
        }
      }
      if (!hExits) {
        hExits = Float32Array.from(qEnc.cleanedExits)
        for (let t = 0; t < 4; t++) dynSeq.set(qEnc.d13, t * JEPA_INTRINSIC_DIM)
      }

      inFlightRuns++
      try {
        const predFeeds = {
          h_cleaned_exits: makeTensor('float32', hExits, [1, 4, 384]),
          q_cleaned_exits: makeTensor('float32', qEnc.cleanedExits, [1, 4, 384]),
          dyn_seq_13: makeTensor('float32', dynSeq, [1, 4, JEPA_INTRINSIC_DIM]),
          d_q_13: makeTensor('float32', qEnc.d13, [1, JEPA_INTRINSIC_DIM]),
        }
        const outputs = await activePred.run(predFeeds)
        if (disposed || !outputs || typeof outputs !== 'object') return null
        const zPredTensor = outputs.z_pred ?? outputs[Object.keys(outputs)[0]]
        const zPredRaw = l2NormalizeFloat32(zPredTensor?.data ?? zPredTensor)
        if (!zPredRaw || zPredRaw.length !== 32) return null
        const zPredWhitened = whitenPred32(zPredRaw)
        return { zPredRaw, zPredWhitened }
      } catch (err) {
        if (!disposed) degradedReason = sanitizeEncoderReason(err, 'inference-failed')
        return null
      } finally {
        inFlightRuns--
        finishPendingReleaseIfIdle()
      }
    },
    async cosineScore(contextText, targetText) {
      const [c, t] = await Promise.all([encodeSingle(contextText), encodeSingle(targetText)])
      if (!c || !t) return null
      return cosineUnit(c, t)
    },
    setEnabled(val) {
      manualEnabled = val !== false
      if (
        manualEnabled
        && !initInFlight
        && !readyFlag
        && !disposed
        && (degradedReason === 'runtime-not-found' || degradedReason === 'missing')
      ) {
        initAttempted = false
        initPromise = null
      }
      return checkEnabled()
    },
    status() {
      const isEn = checkEnabled()
      const installed = probeInstalledSync()
      const activeReady = Boolean(isEn && readyFlag && !disposed)
      let reason
      if (disposed) reason = 'disposed'
      else if (!isEn) reason = 'disabled'
      else if (readyFlag) reason = null
      else reason = degradedReason ?? 'not-initialized'
      return {
        installed,
        enabled: isEn,
        ready: activeReady,
        degraded: !activeReady,
        mode: activeReady ? 'jepa-onnx' : 'm3-fallback',
        arch: resolved?.arch ?? null,
        modelId: resolved?.modelId ?? modelIdInit,
        runtimeDir: resolved?.runtimeDir ?? null,
        reason,
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      readyFlag = false
      degradedReason = 'disposed'
      multiheadCache.clear()
      clearAutoLoadedTokenizer()
      const oldEnc = session
      const oldPred = predictorSession
      session = null
      predictorSession = null
      const pending = [oldEnc, oldPred].filter(Boolean)
      if (pending.length) {
        if (inFlightRuns > 0) {
          pendingReleaseSessions.push(...pending)
        } else {
          for (const s of pending) safeRelease(s)
        }
      }
    },
  }
}
