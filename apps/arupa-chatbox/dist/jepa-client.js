import {
  JEPA_V4_PRED_DIM,
  JEPA_V4_SEM_DIM,
  JEPA_V4_STYLE_DIM,
  centerNormSem384,
  encodeFloat16Blob,
  decodeFloat16Blob,
  l2NormFloat32,
  whitenPred32,
  whitenStyle64,
} from './v4/v4-constants.js'
import { evaluateM3AntiSycophancy } from './v4/v4-disposition.js'
import { createUnigramTokenizerFromJson, extractIntrinsic13V4 } from './v4/unigram-dp.js'

let tokenizer = null
let nativeInitPromise = null
const mhCache = new Map()

function nativeBridge() {
  return typeof window !== 'undefined' && window.ArupaJepaNative ? window.ArupaJepaNative : null
}

function safeParseJson(raw, fallback = null) {
  if (typeof raw !== 'string' || !raw) return fallback
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function runNativeWorkerJob(startCall, timeoutMs = 30_000) {
  const nb = nativeBridge()
  if (!nb) return null
  if (typeof nb.pollJobResultJson !== 'function') {
    return startCall(false)
  }
  const startRaw = startCall(true)
  const startObj = safeParseJson(startRaw, null)
  if (!startObj?.ok || !startObj.jobId) return null
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await sleepMs(12)
    const pollObj = safeParseJson(nb.pollJobResultJson(startObj.jobId), null)
    if (!pollObj) continue
    if (pollObj.done) {
      if (pollObj.missing) return null
      return typeof pollObj.payload === 'string' ? pollObj.payload : null
    }
  }
  return null
}

function b64FromBytes(bytes) {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

function bytesFromB64(b64) {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function getJepaStatus() {
  const nb = nativeBridge()
  if (!nb || typeof nb.getStatusJson !== 'function') {
    return { platform: 'desktop-or-stub', hasBundledAssets: false, ready: false, modelSizeMb: 0, lastLatencyMs: 0 }
  }
  return safeParseJson(nb.getStatusJson(), {
    platform: 'android',
    hasBundledAssets: false,
    ready: false,
    modelSizeMb: 0,
    lastLatencyMs: 0,
  })
}

export async function ensureNativeJepaReady() {
  const nb = nativeBridge()
  if (!nb) return { ready: false, reason: 'no-android-bridge' }
  if (nativeInitPromise) return nativeInitPromise
  let myPromise = null
  myPromise = (async () => {
    try {
      let ok = null
      if (typeof nb.startInitJepaJson === 'function') {
        ok = safeParseJson(nb.startInitJepaJson(), null)
        if (ok && !ok.ready && ok.initializing) {
          const deadline = Date.now() + 60_000
          while (Date.now() < deadline) {
            await sleepMs(150)
            const st = getJepaStatus()
            if (st.ready || !st.initializing) {
              ok = st
              break
            }
          }
        }
      } else if (typeof nb.initJepa === 'function') {
        ok = safeParseJson(nb.initJepa(), null)
      }
      if (ok?.ready && !tokenizer) {
        let tokRaw = ''
        if (typeof nb.startPrepareTokenizerJson === 'function' && typeof nb.readTokenizerSlice === 'function') {
          try {
            const prep = safeParseJson(await runNativeWorkerJob(() => nb.startPrepareTokenizerJson(), 30_000), null)
            if (prep?.ok && Number.isInteger(prep.length) && prep.length > 0) {
              const SLICE = 1_500_000
              const chunks = []
              for (let off = 0, idx = 0; off < prep.length; off += SLICE, idx++) {
                chunks.push(nb.readTokenizerSlice(off, Math.min(prep.length, off + SLICE)))
                if (idx % 2 === 1) await sleepMs(0)
              }
              tokRaw = chunks.join('')
            }
          } finally {
            try { nb.releaseTokenizerCache?.() } catch {}
          }
        } else if (typeof nb.startGetTokenizerJson === 'function') {
          tokRaw = await runNativeWorkerJob(() => nb.startGetTokenizerJson(), 30_000)
        } else if (typeof nb.getTokenizerJson === 'function') {
          tokRaw = nb.getTokenizerJson()
        }
        const tokObj = safeParseJson(tokRaw, null)
        if (tokObj) {
          tokenizer = createUnigramTokenizerFromJson(tokObj)
        }
      }
      if (!ok?.ready || !tokenizer) {
        return { ...(ok || {}), ready: false, reason: ok?.reason || 'tokenizer-unavailable' }
      }
      return ok
    } catch (e) {
      return { ready: false, reason: String(e?.message ?? e) }
    } finally {
      if (!tokenizer && nativeInitPromise === myPromise) nativeInitPromise = null
    }
  })()
  nativeInitPromise = myPromise
  return myPromise
}

export async function downloadJepaModelsOnAndroid(encUrlOrParts, predUrl, tokUrl, onProgress = null) {
  const nb = nativeBridge()
  const isMulti = Array.isArray(encUrlOrParts)
  if (!nb) return { ok: false, error: '当前端不支持在线拉取模型' }
  if (isMulti && typeof nb.startDownloadModelsMultiPartJson !== 'function') {
    return { ok: false, error: '当前安装包版本不支持分片拉取' }
  }
  if (!isMulti && typeof nb.startDownloadModelsJson !== 'function' && typeof nb.downloadModelsFromUrlJson !== 'function') {
    return { ok: false, error: '当前端不支持在线拉取模型' }
  }
  try {
    let res = null
    const useAsync = isMulti || typeof nb.startDownloadModelsJson === 'function'
    if (useAsync) {
      const startRaw = isMulti
        ? nb.startDownloadModelsMultiPartJson(JSON.stringify(encUrlOrParts), String(predUrl), String(tokUrl))
        : nb.startDownloadModelsJson(String(encUrlOrParts), String(predUrl), String(tokUrl))
      res = safeParseJson(startRaw, null)
      if (!res?.ok) return { ok: false, error: res?.error || '启动下载失败' }
      if (res.downloading) {
        const deadline = Date.now() + 10 * 60_000
        while (Date.now() < deadline) {
          await sleepMs(400)
          const st = getJepaStatus()
          if (typeof onProgress === 'function') {
            try { onProgress(st) } catch {}
          }
          if (!st.downloading) {
            if (st.downloadError) return { ok: false, error: st.downloadError }
            if (!st.hasCachedModels) return { ok: false, error: '模型缓存校验未完成' }
            res = { ok: true, status: st }
            break
          }
        }
        if (getJepaStatus().downloading) {
          return { ok: false, error: '下载超时，请检查网络后重试' }
        }
      }
    } else {
      res = safeParseJson(nb.downloadModelsFromUrlJson(String(encUrlOrParts), String(predUrl), String(tokUrl)), null)
    }
    if (res?.ok) {
      nativeInitPromise = null
      tokenizer = null
      const initRes = await ensureNativeJepaReady()
      if (!initRes?.ready) {
        return { ok: false, error: initRes?.reason || '模型加载失败' }
      }
    }
    return res || { ok: false, error: '模型下载返回异常' }
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) }
  }
}

async function runMultiHead(text, role = 'passage') {
  const clean = String(text ?? '').trim()
  if (!clean) return null
  const st = await ensureNativeJepaReady()
  const nb = nativeBridge()
  if (!st?.ready || !nb || !tokenizer) return null
  const prefixed = `${role === 'query' ? 'query: ' : 'passage: '}${clean}`
  const key = prefixed
  if (mhCache.has(key)) return mhCache.get(key)
  const encTok = tokenizer.encode(prefixed, 128)
  if (!encTok) return null
  const d13 = extractIntrinsic13V4(clean, 1.0)
  const idsJson = JSON.stringify(encTok.inputIds)
  const maskJson = JSON.stringify(encTok.attentionMask)
  const d13Json = JSON.stringify(Array.from(d13))

  const rawJson = typeof nb.startEncodeMultiHeadJson === 'function'
    ? await runNativeWorkerJob(() => nb.startEncodeMultiHeadJson(idsJson, maskJson, d13Json), 30_000)
    : (typeof nb.encodeMultiHeadJson === 'function' ? nb.encodeMultiHeadJson(idsJson, maskJson, d13Json) : null)

  const parsed = safeParseJson(rawJson, null)
  if (!parsed || !parsed.ok) return null
  const zSemCentered = Array.isArray(parsed.zSem) && parsed.zSem.length === JEPA_V4_SEM_DIM
    ? centerNormSem384(Float32Array.from(parsed.zSem))
    : null
  const zStyleWhitened = Array.isArray(parsed.zStyle) && parsed.zStyle.length === JEPA_V4_STYLE_DIM
    ? whitenStyle64(Float32Array.from(parsed.zStyle))
    : null
  const entry = {
    zSemCentered,
    zStyleWhitened,
    cleanedExits: Array.isArray(parsed.cleanedExits) && parsed.cleanedExits.length === 4 * 384
      ? Float32Array.from(parsed.cleanedExits)
      : null,
    d13,
    latencyMs: Number(parsed.latencyMs) || 0,
  }
  mhCache.set(key, entry)
  if (mhCache.size > 32) mhCache.delete(mhCache.keys().next().value)
  return entry
}

export async function encodeSemQueryB64(text) {
  const res = await runMultiHead(text, 'query')
  return res?.zSemCentered ?? null
}

export async function encodeSemPassageBlobB64(text) {
  const res = await runMultiHead(text, 'passage')
  if (!res?.zSemCentered) return null
  return b64FromBytes(encodeFloat16Blob(res.zSemCentered))
}

export function decodeSemBlobB64(b64) {
  if (typeof b64 !== 'string' || !b64) return null
  try {
    return decodeFloat16Blob(bytesFromB64(b64))
  } catch {
    return null
  }
}

export async function encodeStyleV4(text) {
  const res = await runMultiHead(text, 'passage')
  if (!res?.zStyleWhitened) return null
  return {
    zStyleWhitened: Array.from(res.zStyleWhitened),
    m3: evaluateM3AntiSycophancy(res.zStyleWhitened),
    latencyMs: res.latencyMs,
  }
}

export async function predictPragmaticV4(historyTexts = [], queryText = '') {
  const qClean = String(queryText ?? '').trim()
  if (!qClean) return null
  const qEnc = await runMultiHead(qClean, 'passage')
  const nb = nativeBridge()
  if (!qEnc?.cleanedExits || !nb) return null
  if (typeof nb.startPredictPragmaticJson !== 'function' && typeof nb.predictPragmaticJson !== 'function') return null

  const hist = (Array.isArray(historyTexts) ? historyTexts : []).slice(-4)
  const encH = []
  for (const ht of hist) {
    const e = await runMultiHead(ht, 'passage')
    if (e?.cleanedExits) encH.push(e)
  }
  let hExits = new Float32Array(4 * 384)
  const dynSeq = new Float32Array(4 * 13)
  if (encH.length > 0) {
    for (const he of encH) {
      for (let i = 0; i < 4 * 384; i++) hExits[i] += he.cleanedExits[i]
    }
    // Micro-Lock #1: per-exit L2 re-normalization after averaging K turns
    for (let e = 0; e < 4; e++) {
      const sl = hExits.subarray(e * 384, (e + 1) * 384)
      let ss = 0
      for (let j = 0; j < 384; j++) ss += sl[j] * sl[j]
      const inv = ss > 1e-24 ? 1 / Math.sqrt(ss) : 0
      for (let j = 0; j < 384; j++) sl[j] *= inv
    }
    const pad = 4 - encH.length
    for (let t = 0; t < 4; t++) dynSeq.set(encH[t < pad ? 0 : t - pad].d13, t * 13)
  } else {
    hExits = Float32Array.from(qEnc.cleanedExits)
    for (let t = 0; t < 4; t++) dynSeq.set(qEnc.d13, t * 13)
  }

  const hJson = JSON.stringify(Array.from(hExits))
  const qJson = JSON.stringify(Array.from(qEnc.cleanedExits))
  const dynJson = JSON.stringify(Array.from(dynSeq))
  const dqJson = JSON.stringify(Array.from(qEnc.d13))

  const predRaw = typeof nb.startPredictPragmaticJson === 'function'
    ? await runNativeWorkerJob(() => nb.startPredictPragmaticJson(hJson, qJson, dynJson, dqJson), 30_000)
    : nb.predictPragmaticJson(hJson, qJson, dynJson, dqJson)

  const predJson = safeParseJson(predRaw, null)
  if (!predJson || !predJson.ok || !Array.isArray(predJson.zPred) || predJson.zPred.length !== JEPA_V4_PRED_DIM) {
    return null
  }
  const zPredNorm = l2NormFloat32(Float32Array.from(predJson.zPred))
  if (!zPredNorm) return null
  const zPredW = whitenPred32(zPredNorm)
  if (!zPredW) return null
  return {
    zPredWhitened: Array.from(zPredW),
    latencyMs: (qEnc.latencyMs || 0) + (Number(predJson.latencyMs) || 0),
  }
}

export function cosineUnit(a, b) {
  if (!a || !b || a.length !== b.length) return 0
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return Number.isFinite(s) ? s : 0
}
