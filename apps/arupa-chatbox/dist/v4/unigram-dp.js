/**
 * Pure Browser/WebView Unigram DP tokenizer + JEPA-v2.1 13D prosody extractor (zero node:* deps).
 */

const DEFAULT_MAX_SEQ_LEN = 128
const MAX_DP_CODEPOINTS_FLOOR = 4096
const MAX_DP_CODEPOINTS_CEIL = 16384
const MAX_PIECE_CODEPOINTS = 64
const UNK_PENALTY = 10.0
const JEPA_INTRINSIC_DIM = 13
const V4_CODE_SYNTAX_RE = /```|`[^`\n]+`|=>|->|::|\b(?:def|class|function|const|let|var|import|export|return)\s+[A-Za-z_]|\bSELECT\b[^\n]{1,200}\bFROM\b|\bTraceback\b|\w+\(\)/gi
const V4_PUNCT_SET = new Set('，。！？；：、,.!?;:~…—-()（）[]【】"\'“”‘’'.split(''))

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
    if (seqIdx > 0 && single[0]?.SpecialToken?.id) bosId = lookupSpecial(single[0].SpecialToken.id)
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
  const nfkc = text
    .normalize('NFKC')
    .replace(/[\t\n\r\f\v\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+/g, ' ')
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()
  if (!nfkc) return ''
  const rep = metaspace.replacement
  let out = nfkc.replace(/ /g, () => rep)
  if (metaspace.addPrefixSpace && !out.startsWith(rep)) out = `${rep}${out}`
  return out
}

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
  let unkId = Number.isInteger(model.unk_id) && model.unk_id >= 0 && model.unk_id < vocab.length ? model.unk_id : null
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
  if (unkId === null) unkId = resolveAddedTokenId(addedTokens, '<unk>') ?? rawVocabMap.get('<unk>') ?? null
  if (unkId === null || !Number.isInteger(unkId) || unkId < 0 || unkId >= vocab.length) return null

  const metaspace = findMetaspaceConfig(json.pre_tokenizer)
  const { bosId, eosId } = resolvePostProcessorTokenIds(json.post_processor, addedTokens, rawVocabMap)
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

  function encode(text, maxSeqLen = DEFAULT_MAX_SEQ_LEN) {
    if (typeof text !== 'string') return null
    const limit = Number.isInteger(maxSeqLen) && maxSeqLen > 0 ? maxSeqLen : DEFAULT_MAX_SEQ_LEN
    const maxDpCodePoints = Math.min(MAX_DP_CODEPOINTS_CEIL, Math.max(MAX_DP_CODEPOINTS_FLOOR, limit * 32))
    const maxRawUnits = maxDpCodePoints * 4
    let boundedText = text
    if (boundedText.length > maxRawUnits) {
      boundedText = boundedText.slice(0, maxRawUnits)
      const lastCode = boundedText.charCodeAt(boundedText.length - 1)
      if (lastCode >= 0xD800 && lastCode <= 0xDBFF) boundedText = boundedText.slice(0, -1)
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
        if (prev < 0 || prev >= pos) { rev.push(unkId); pos--; continue }
        rev.push(bestId[pos])
        pos = prev
      }
      let prevWasUnk = false
      for (let k = rev.length - 1; k >= 0; k--) {
        const id = rev[k]
        if (id === unkId) { if (prevWasUnk) continue; prevWasUnk = true } else prevWasUnk = false
        contentIds.push(id)
      }
    }
    const wrapCount = (bosId !== null ? 1 : 0) + (eosId !== null ? 1 : 0)
    const maxContent = Math.max(0, limit - wrapCount)
    const truncated = contentIds.length > maxContent ? contentIds.slice(0, maxContent) : contentIds
    const inputIds = []
    if (bosId !== null) inputIds.push(bosId)
    for (let i = 0; i < truncated.length; i++) inputIds.push(truncated[i])
    if (eosId !== null) inputIds.push(eosId)
    const finalIds = inputIds.length > limit ? inputIds.slice(0, limit) : inputIds
    return { inputIds: finalIds, attentionMask: new Array(finalIds.length).fill(1) }
  }

  return { encode, vocabSize: vocab.length, bosId, eosId, unkId }
}

export function extractIntrinsic13V4(text, speakerChanged = 1.0) {
  const out = new Float32Array(JEPA_INTRINSIC_DIM)
  const raw = typeof text === 'string' ? text.trim() : ''
  const s = raw.length > 8192 ? raw.slice(0, 8192) : raw
  if (!s) return out
  const n = Math.max(s.length, 1)
  const charLenNorm = Math.log1p(s.length) / 6.0
  let sentCount = 0
  for (const p of s.split(/[。！？.!?；;]+/)) if (p.trim()) sentCount++
  const sentNorm = Math.log1p(sentCount) / 3.0
  let qCnt = 0, eCnt = 0, cCnt = 0, pCnt = 0, qtCnt = 0, digitCnt = 0, latinCnt = 0, cjkCnt = 0, punctCnt = 0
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
