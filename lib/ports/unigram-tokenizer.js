/**
 * Pure-JS, zero-dependency SentencePiece Unigram tokenizer loader & encoder.
 *
 * Security & boundaries:
 *   - Uses ONLY `node:crypto` & `node:fs` (zero external dependencies, zero DSH/Cordis coupling).
 *   - Bounded `O_NOFOLLOW | O_NONBLOCK` + `fstatSync` (`bigint: true` `(dev, ino)`) reader (<= 32 MB)
 *     with optional `expectedSha256` verified on the exact `Buffer` read from `fd` (no TOCTOU).
 *   - Fail-soft: malformed, truncated, symlinked, hash-mismatched, or non-Unigram `tokenizer.json` returns `null`.
 *   - Excludes special/control tokens (by ID AND piece string, including post-processor BOS/EOS) from
 *     Viterbi DP matching so literal markers like `<s>` or `</s>` in user text cannot inject control IDs.
 *   - Caps DP code-point span & max piece length to prevent CPU/memory exhaustion on huge/malicious inputs.
 */

import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'

export const MAX_TOKENIZER_BYTES = 32 * 1024 * 1024
const DEFAULT_MAX_SEQ_LEN = 128
const MAX_DP_CODEPOINTS_FLOOR = 4096
const MAX_DP_CODEPOINTS_CEIL = 16384
const MAX_PIECE_CODEPOINTS = 64
const UNK_PENALTY = 10.0
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i

function readBufferBoundedNoFollow(filePath, maxBytes = MAX_TOKENIZER_BYTES) {
  if (typeof filePath !== 'string' || !filePath) return null
  try {
    const lst = lstatSync(filePath, { bigint: true })
    if (lst.isSymbolicLink() || !lst.isFile() || lst.size <= 0n || lst.size > BigInt(maxBytes)) {
      return null
    }
    const flags = constants.O_RDONLY
      | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
      | (typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0)
    const fd = openSync(filePath, flags)
    try {
      const fst = fstatSync(fd, { bigint: true })
      if (!fst.isFile() || fst.size <= 0n || fst.size > BigInt(maxBytes)) return null
      if (lst.ino && fst.ino && (fst.dev !== lst.dev || fst.ino !== lst.ino)) return null
      const size = Number(fst.size)
      const buf = Buffer.allocUnsafe(size)
      let off = 0
      while (off < size) {
        const n = readSync(fd, buf, off, size - off, off)
        if (n <= 0) break
        off += n
      }
      if (off !== size) return null
      return buf.subarray(0, off)
    } finally {
      closeSync(fd)
    }
  } catch {
    return null
  }
}

function findMetaspaceConfig(preTokenizer) {
  if (!preTokenizer || typeof preTokenizer !== 'object') {
    return { replacement: '\u2581', addPrefixSpace: true }
  }
  if (preTokenizer.type === 'Metaspace') {
    return {
      replacement: typeof preTokenizer.replacement === 'string' && preTokenizer.replacement
        ? preTokenizer.replacement
        : '\u2581',
      addPrefixSpace: preTokenizer.add_prefix_space !== false && preTokenizer.prepend_scheme !== 'never',
    }
  }
  if (preTokenizer.type === 'Sequence' && Array.isArray(preTokenizer.pretokenizers)) {
    for (const sub of preTokenizer.pretokenizers) {
      if (sub && typeof sub === 'object' && sub.type === 'Metaspace') {
        return findMetaspaceConfig(sub)
      }
    }
  }
  return { replacement: '\u2581', addPrefixSpace: true }
}

function resolveAddedTokenId(addedTokens, name) {
  if (!Array.isArray(addedTokens)) return null
  for (const tok of addedTokens) {
    if (tok && typeof tok === 'object' && tok.content === name && Number.isInteger(tok.id) && tok.id >= 0) {
      return tok.id
    }
  }
  return null
}

function resolvePostProcessorTokenIds(postProcessor, addedTokens, vocabMap) {
  let bosId = null
  let eosId = null

  const lookupSpecial = (name) => {
    const stMap = postProcessor?.special_tokens
    const spec = (stMap && typeof stMap === 'object' && Object.hasOwn(stMap, name))
      ? stMap[name]
      : null
    if (spec && Array.isArray(spec.ids) && Number.isInteger(spec.ids[0]) && spec.ids[0] >= 0) {
      return spec.ids[0]
    }
    const added = resolveAddedTokenId(addedTokens, name)
    if (added !== null) return added
    const fromVocab = vocabMap.get(name)
    return fromVocab !== undefined ? fromVocab : null
  }

  if (postProcessor?.type === 'TemplateProcessing' && Array.isArray(postProcessor.single)) {
    const single = postProcessor.single
    const seqIdx = single.findIndex((item) => item && typeof item === 'object' && item.Sequence)
    if (seqIdx > 0 && single[0]?.SpecialToken?.id) {
      bosId = lookupSpecial(single[0].SpecialToken.id)
    }
    if (seqIdx >= 0 && seqIdx < single.length - 1 && single[single.length - 1]?.SpecialToken?.id) {
      eosId = lookupSpecial(single[single.length - 1].SpecialToken.id)
    }
  } else {
    bosId = lookupSpecial('<s>')
    eosId = lookupSpecial('</s>')
  }

  return { bosId, eosId }
}

function normalizeAndMetaspace(text, metaspace) {
  // Align with SentencePiece nmt_nfkc + Replace(" {2,}" -> " ") + Metaspace pre-tokenizer.
  const nfkc = text
    .normalize('NFKC')
    // Map ASCII/Unicode whitespace controls (tab/CR/LF/NEL/NBSP/ideographic space) to single ASCII space.
    .replace(/[\t\n\r\f\v\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+/g, ' ')
    // Remove NMT/control characters that SentencePiece nmt_nfkc drops (except space).
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()

  if (!nfkc) return ''
  const rep = metaspace.replacement
  let out = nfkc.replace(/ /g, () => rep)
  if (metaspace.addPrefixSpace && !out.startsWith(rep)) {
    out = `${rep}${out}`
  }
  return out
}

/**
 * Create a pure-JS SentencePiece Unigram tokenizer from a parsed HuggingFace `tokenizer.json` object.
 * Returns `null` if the object is not a valid Unigram tokenizer definition.
 */
export function createUnigramTokenizerFromJson(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const model = json.model
  if (!model || typeof model !== 'object' || model.type !== 'Unigram') return null
  const vocab = model.vocab
  if (!Array.isArray(vocab) || vocab.length === 0) return null

  const addedTokens = Array.isArray(json.added_tokens) ? json.added_tokens : []
  const specialIds = new Set()
  const specialStrings = new Set()
  for (const tok of addedTokens) {
    if (tok && typeof tok === 'object' && tok.special === true) {
      if (Number.isInteger(tok.id) && tok.id >= 0) specialIds.add(tok.id)
      if (typeof tok.content === 'string' && tok.content) specialStrings.add(tok.content)
    }
  }

  let unkId = Number.isInteger(model.unk_id) && model.unk_id >= 0 && model.unk_id < vocab.length
    ? model.unk_id
    : null
  const rawVocabMap = new Map()
  const pieceToId = new Map()
  const firstCharMaxLen = new Map()
  const scores = new Float64Array(vocab.length)
  let minScore = Infinity

  for (let id = 0; id < vocab.length; id++) {
    const entry = vocab[id]
    if (!Array.isArray(entry) || typeof entry[0] !== 'string' || typeof entry[1] !== 'number' || !Number.isFinite(entry[1])) {
      return null
    }
    const piece = entry[0]
    const score = entry[1]
    scores[id] = score
    if (!rawVocabMap.has(piece)) rawVocabMap.set(piece, id)
    if (score < minScore) minScore = score
  }

  if (unkId === null) {
    unkId = resolveAddedTokenId(addedTokens, '<unk>') ?? rawVocabMap.get('<unk>') ?? null
  }
  if (unkId === null || !Number.isInteger(unkId) || unkId < 0 || unkId >= vocab.length) return null

  const metaspace = findMetaspaceConfig(json.pre_tokenizer)
  const { bosId, eosId } = resolvePostProcessorTokenIds(json.post_processor, addedTokens, rawVocabMap)

  // Block BOS/EOS/UNK both by ID and by piece string before populating Viterbi DP map.
  for (const sid of [unkId, bosId, eosId]) {
    if (Number.isInteger(sid) && sid >= 0) {
      specialIds.add(sid)
      if (sid < vocab.length && vocab[sid][0]) specialStrings.add(vocab[sid][0])
    }
  }

  for (let id = 0; id < vocab.length; id++) {
    if (specialIds.has(id)) continue
    const piece = vocab[id][0]
    if (!piece || specialStrings.has(piece)) continue
    const cpLen = Array.from(piece).length
    if (cpLen > MAX_PIECE_CODEPOINTS) continue
    const existing = pieceToId.get(piece)
    if (existing !== undefined && scores[existing] >= scores[id]) continue
    pieceToId.set(piece, id)
    const firstCp = String.fromCodePoint(piece.codePointAt(0))
    const prevMax = firstCharMaxLen.get(firstCp) ?? 0
    if (cpLen > prevMax) firstCharMaxLen.set(firstCp, cpLen)
  }

  const rawUnkScore = Number.isFinite(minScore) ? minScore - UNK_PENALTY : -UNK_PENALTY
  const unkScore = Number.isFinite(rawUnkScore) ? rawUnkScore : minScore
  const vocabSize = vocab.length

  function encode(text, maxSeqLen = DEFAULT_MAX_SEQ_LEN) {
    if (typeof text !== 'string') return null
    const limit = Number.isInteger(maxSeqLen) && maxSeqLen > 0 ? maxSeqLen : DEFAULT_MAX_SEQ_LEN
    const maxDpCodePoints = Math.min(MAX_DP_CODEPOINTS_CEIL, Math.max(MAX_DP_CODEPOINTS_FLOOR, limit * 32))
    const maxRawUnits = maxDpCodePoints * 4
    let boundedText = text
    if (boundedText.length > maxRawUnits) {
      boundedText = boundedText.slice(0, maxRawUnits)
      const lastCode = boundedText.charCodeAt(boundedText.length - 1)
      if (lastCode >= 0xD800 && lastCode <= 0xDBFF) {
        boundedText = boundedText.slice(0, -1)
      }
    }
    const normalized = normalizeAndMetaspace(boundedText, metaspace)

    const contentIds = []
    if (normalized) {
      const fullChars = Array.from(normalized)
      const chars = fullChars.length > maxDpCodePoints ? fullChars.slice(0, maxDpCodePoints) : fullChars
      const n = chars.length
      const bestScore = new Float64Array(n + 1)
      const bestBack = new Int32Array(n + 1)
      const bestId = new Int32Array(n + 1)
      bestScore.fill(-Infinity)
      bestBack.fill(-1)
      bestId.fill(unkId)
      bestScore[0] = 0

      for (let i = 0; i < n; i++) {
        const curScore = bestScore[i]
        if (!Number.isFinite(curScore)) continue

        // Single code-point unknown fallback (guards against -Infinity underflow on extreme scores)
        const nextUnk = curScore + unkScore
        if (bestBack[i + 1] === -1 || (Number.isFinite(nextUnk) && nextUnk > bestScore[i + 1])) {
          bestScore[i + 1] = Number.isFinite(nextUnk) ? nextUnk : curScore
          bestBack[i + 1] = i
          bestId[i + 1] = unkId
        }

        const maxLenAtChar = Math.min(MAX_PIECE_CODEPOINTS, firstCharMaxLen.get(chars[i]) ?? 0)
        if (maxLenAtChar === 0) continue
        const endLimit = Math.min(maxLenAtChar, n - i)
        let sub = ''
        for (let len = 1; len <= endLimit; len++) {
          sub += chars[i + len - 1]
          const pid = pieceToId.get(sub)
          if (pid === undefined) continue
          const cand = curScore + scores[pid]
          if (Number.isFinite(cand) && cand > bestScore[i + len]) {
            bestScore[i + len] = cand
            bestBack[i + len] = i
            bestId[i + len] = pid
          }
        }
      }

      const rev = []
      let pos = n
      while (pos > 0) {
        const prev = bestBack[pos]
        if (prev < 0 || prev >= pos) {
          rev.push(unkId)
          pos--
          continue
        }
        rev.push(bestId[pos])
        pos = prev
      }
      // Collapse consecutive <unk> tokens to match SentencePiece / HF Unigram output.
      let prevWasUnk = false
      for (let k = rev.length - 1; k >= 0; k--) {
        const id = rev[k]
        if (id === unkId) {
          if (prevWasUnk) continue
          prevWasUnk = true
        } else {
          prevWasUnk = false
        }
        contentIds.push(id)
      }
    }

    const hasBos = bosId !== null
    const hasEos = eosId !== null
    const wrapCount = (hasBos ? 1 : 0) + (hasEos ? 1 : 0)
    const maxContent = Math.max(0, limit - wrapCount)
    const truncated = contentIds.length > maxContent ? contentIds.slice(0, maxContent) : contentIds

    const inputIds = []
    if (hasBos) inputIds.push(bosId)
    for (let i = 0; i < truncated.length; i++) inputIds.push(truncated[i])
    if (hasEos) inputIds.push(eosId)

    const finalIds = inputIds.length > limit ? inputIds.slice(0, limit) : inputIds
    const attentionMask = new Array(finalIds.length).fill(1)
    return { inputIds: finalIds, attentionMask }
  }

  return {
    encode,
    vocabSize,
    bosId,
    eosId,
    unkId,
  }
}

/**
 * Load and parse a HuggingFace Unigram `tokenizer.json` file with bounded no-follow I/O.
 * When `opts.expectedSha256` is supplied, verifies SHA-256 on the exact bytes read from `fd`
 * before decoding/parsing to prevent TOCTOU swaps.
 * Returns `null` on missing, symlinked, oversized, hash-mismatched, malformed, or non-Unigram files.
 */
export function loadUnigramTokenizerFile(filePath, opts = {}) {
  const maxBytes = Number.isInteger(opts?.maxBytes) && opts.maxBytes > 0
    ? Math.min(opts.maxBytes, MAX_TOKENIZER_BYTES)
    : MAX_TOKENIZER_BYTES
  let expectedSha256 = null
  if (opts?.expectedSha256 !== undefined && opts?.expectedSha256 !== null) {
    if (typeof opts.expectedSha256 !== 'string' || !SHA256_HEX_RE.test(opts.expectedSha256.trim())) {
      return null
    }
    expectedSha256 = opts.expectedSha256.trim().toLowerCase()
  }
  const buf = readBufferBoundedNoFollow(filePath, maxBytes)
  if (!buf) return null
  if (expectedSha256) {
    const actualSha256 = createHash('sha256').update(buf).digest('hex').toLowerCase()
    if (actualSha256 !== expectedSha256) return null
  }
  try {
    const raw = buf.toString('utf8')
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''))
    return createUnigramTokenizerFromJson(parsed)
  } catch {
    return null
  }
}
