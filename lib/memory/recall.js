/**
 * 事实记忆召回编排器 —— 独立于住相的记忆检索通道（服务日常会话）。
 *
 * ⚠️ 层次定位（2026-11-22 澄清）：住相是人格映射（抽象 WIKI 再抽象），**不是记忆检索**。
 *    本模块是**独立的记忆召回**，经 recall_memory 工具按需服务主对话，不进住相。
 *
 * ## 编排管线（各段可替换）
 *   温度池（core/active/archival）→ Retriever（相关性）→ 排序（0.2·sim + 0.8·R）
 *   → 过滤 → 预算装填 + 实体聚合 → 命中强化。
 *
 * ## token 效率
 *   只回 gist（三元组），同 subject 聚合成实体卡（不重复主语），按预算贪心装填。
 *   出处/原话不进召回 payload —— 要核对走 memory_get(id)。
 *
 * ## 排序基底
 *   R = 衰减后的强度 = 先验。与主题召回（JitRL recall-credit）同形：0.2·字面 + 0.8·先验。
 */

import { retrievability } from './dynamics.js'
import { defaultRetriever, factDesc } from './retrieval.js'
import { fuseM3AndPragmaticScores } from '../ports/core.js'
import { computeBm25Scores } from '../latent/index.js'

export { factDesc } from './retrieval.js'
export const FACT_WEIGHTS = { sim: 0.2, prior: 0.8 }
export const DUAL_TOWER_WEIGHTS = { sim: 0.65, prior: 0.35 }
export const MIN_MEANINGFUL_LEX = 0.25
/** R 高于此即使字面不命中也召回（高重要度事实，仅旧 recallFacts / recallMemories 兼容保留） */
export const R_THRESHOLD = 0.5
export const DEFAULT_DUAL_TOWER_POOL_SIZE = 64
export const DEFAULT_MIN_PRAGMATIC_COS = 0.25
export const DEFAULT_MIN_SEMANTIC_COS_CTR = 0.35

const RECALL_STOP_CHARS = new Set('的了呢啊吧是在有和就都也还会能这那么呀哦嗯哈啦着过得地很太真好对说吗哪谁几多我你个们'.split(''))

function trimAsciiPunct(raw) {
  let end = raw.length
  while (end > 0) {
    const ch = raw[end - 1]
    if (ch === '.' || ch === '_' || ch === '-') end--
    else break
  }
  return raw.slice(0, end)
}

/**
 * 计算去除空白、标点与虚词停用字后的查询覆盖率（0–1），避免空格/标点/长描述稀释导致误过闸或漏召回。
 * @param {string} query
 * @param {string} targetText
 * @returns {number}
 */
export function computeMeaningfulLexicalSim(query, targetText) {
  const qRaw = String(query ?? '').toLowerCase()
  const tRaw = String(targetText ?? '').toLowerCase()
  if (!qRaw.trim() || !tRaw.trim()) return 0

  const strippedLen = qRaw.replace(/[\s\p{P}\p{S}]+/gu, '').length
  const qAscii = new Set()
  const qBigrams = new Set()
  const qSingleCjk = new Set()

  for (const m of qRaw.matchAll(/[a-z0-9][a-z0-9_.-]*/g)) {
    const tok = trimAsciiPunct(m[0])
    if (tok.length >= 2 || (tok.length === 1 && strippedLen === 1)) qAscii.add(tok)
  }

  let run = ''
  const flush = () => {
    if (run.length >= 2) {
      for (let i = 0; i < run.length - 1; i++) qBigrams.add(run.slice(i, i + 2))
    } else if (run.length === 1) {
      qSingleCjk.add(run)
    }
    run = ''
  }
  for (const ch of qRaw) {
    if (ch >= '\u4e00' && ch <= '\u9fff' && !RECALL_STOP_CHARS.has(ch)) run += ch
    else flush()
  }
  flush()

  const qUnits = []
  for (const tok of qAscii) qUnits.push({ kind: 'ascii', val: tok })
  for (const bg of qBigrams) qUnits.push({ kind: 'bg', val: bg })
  if (qUnits.length === 0 || strippedLen <= 2) {
    for (const ch of qSingleCjk) qUnits.push({ kind: 'ch', val: ch })
  }

  let matched = 0
  let total = qUnits.length
  const tAscii = new Set()
  for (const m of tRaw.matchAll(/[a-z0-9][a-z0-9_.-]*/g)) {
    const tok = trimAsciiPunct(m[0])
    if (tok) tAscii.add(tok)
  }
  let tCleanCjk = ''
  for (const ch of tRaw) {
    if (ch >= '\u4e00' && ch <= '\u9fff' && !RECALL_STOP_CHARS.has(ch)) tCleanCjk += ch
  }

  for (const u of qUnits) {
    if (u.kind === 'ascii') {
      if (tAscii.has(u.val)) matched++
    } else if (u.kind === 'bg') {
      if (tRaw.includes(u.val) || tCleanCjk.includes(u.val)) matched++
    } else if (tRaw.includes(u.val)) {
      matched++
    }
  }

  // 长查询中孤立单字仅在 ≥2 个不同实词单字同时命中目标时计分，避免单字巧合放行
  if (qUnits.length > 0 && strippedLen > 2 && qSingleCjk.size >= 2) {
    let hitSingles = 0
    for (const ch of qSingleCjk) if (tRaw.includes(ch)) hitSingles++
    if (hitSingles >= 2) {
      total += qSingleCjk.size
      matched += hitSingles
    }
  }

  if (total === 0) return 0
  return matched / total
}

/** 粗截断（token ≈ 字符/1.5） */
function cap(text, maxTokens) {
  if (!text) return ''
  const limit = Math.floor(maxTokens * 1.5)
  return text.length <= limit ? text : `${text.slice(0, limit)}…`
}
const estTokens = (text) => Math.ceil(String(text).length / 1.5)

/**
 * 温度池选择：默认 core(pinned) ∪ active；deep 才纳入 dormant/archival。
 * 这是 token 效率的第一道闸——默认不碰沉底记忆。
 */
export function selectPool(gists, { deep = false } = {}) {
  const current = (gists ?? []).filter((g) => g.valid_to == null)
  if (deep) return current
  return current.filter((g) => g.pinned === 1 || g.status === 'active')
}

/** 混合排序（不修改输入）：sim 来自 retriever，R 来自动力学。兼容旧调用。 */
export function rankFacts(facts, message, now = Date.now(), weights = FACT_WEIGHTS, retriever = defaultRetriever) {
  const scored = retriever.retrieve(message, facts)
  return scored
    .map((m) => {
      const r = retrievability(m, now)
      return { ...m, desc: factDesc(m), r, score: weights.sim * (m.sim ?? 0) + weights.prior * r }
    })
    .sort((a, b) => b.score - a.score)
}

/**
 * 实体聚合 + 预算装填：同 subject 归一张卡（"subject › pred=obj · pred=obj"），
 * 贪心装到 maxTokens。返回 {text, usedFactCount, packed, more}。
 * `packed` = **实际装进卡里的事实**（按卡序）——强化必须用它，不能用
 * candidates.slice(0, usedFactCount)（聚合会重排，按排名截前 N 个会强化错 id，修 P5）。
 */
export function packGists(ranked, maxTokens = 200) {
  const groups = new Map()   // subject → [facts]（保持排序序）
  for (const f of ranked) {
    if (!groups.has(f.subject)) groups.set(f.subject, [])
    groups.get(f.subject).push(f)
  }
  const lines = []
  const packed = []
  let budget = maxTokens
  for (const [subject, facts] of groups) {
    const card = `${subject} › ${facts.map((f) => (f.due_at ? `${f.predicate}=${f.object} (${f.due_at})` : `${f.predicate}=${f.object}`)).join(' · ')}`
    const cost = estTokens(card) + 1
    if (cost > budget && lines.length) break   // 至少给一张卡；装不下就停
    lines.push(card)
    budget -= cost
    packed.push(...facts)
  }
  return { text: lines.join('\n'), usedFactCount: packed.length, packed, more: Math.max(0, ranked.length - packed.length) }
}

/**
 * 命中强化 + 计数日志（2026-11-28 · P2-F3）。
 * 成功/失败都记 `fact-reinforced {id, recall_count, ok}`——固化闸门靠 recall_count，
 * 强化静默失败会让"闸门为何恒 0"无从排查。强化失败绝不影响召回本身。
 */
function reinforceWithLog(store, id, now, log) {
  try {
    const row = store.reinforceById(id, now)
    log?.('fact-reinforced', { id, recall_count: row?.recall_count ?? null, ok: row != null })
    return row
  } catch (err) {
    log?.('fact-reinforced', { id, recall_count: null, ok: false, error: String(err?.message ?? err) })
    return null
  }
}

/**
 * 结构化召回（recall_memory 工具用）。
 * @returns {{hits:Array, text:string, more:number}}
 */
export function recallMemories(store, query, opts = {}) {
  const {
    maxTokens = 200, topK = 8, deep = false, now = Date.now(),
    weights = FACT_WEIGHTS, reinforceHits = true, retriever = defaultRetriever,
    // 可选日志回调 (event, data)：强化成功/失败都记 fact-reinforced（P2-F3 计数可见性）
    log = null,
    // 可选池回调 (pool)：复用已读出的活跃事实池（如构建情境复现 IDF），避免重复查库
    onPool = null,
    // 可选候选回调 (candidates, totalRanked)：供上层在预算装填前重排并保持 hits/text/more 一致
    onCandidates = null,
  } = opts
  const empty = { hits: [], text: '', more: 0 }
  if (!store) return empty
  let gists
  try { gists = store.listGists() } catch { return empty }
  const pool = selectPool(gists, { deep })
  if (typeof onPool === 'function') {
    try { onPool(pool) } catch { /* ignore */ }
  }
  if (!pool.length) return empty
  const ranked = rankFacts(pool, query, now, weights, retriever)
    .filter((f) => (f.sim ?? 0) > 0 || f.r >= R_THRESHOLD)
  if (!ranked.length) return empty
  const candidates = ranked.slice(0, topK)
  if (typeof onCandidates === 'function') {
    try { onCandidates(candidates, ranked.length) } catch { /* ignore */ }
  }
  const { text, packed, more } = packGists(candidates, maxTokens)
  // hits = 实际装填的事实（修 P5：聚合按 subject 重排，按排名截前 N 个会强化错 id）。
  const hits = packed
  if (reinforceHits) {
    for (const f of hits) reinforceWithLog(store, f.id, now, log)
  }
  return { hits, text, more: more + (ranked.length - candidates.length) }
}

export async function recallMemoriesDualTower(store, query, opts = {}) {
  const {
    maxTokens = 200, topK = 8, dualTowerPoolSize = DEFAULT_DUAL_TOWER_POOL_SIZE,
    minPragmaticCos = DEFAULT_MIN_PRAGMATIC_COS,
    minSemanticCosCtr = DEFAULT_MIN_SEMANTIC_COS_CTR,
    maxSyncBackfill = 16,
    deep = false, now = Date.now(),
    weights = FACT_WEIGHTS, reinforceHits = false, retriever = defaultRetriever,
    pragmaticEncoder = null, onJepaReady = null, log = null, onPool = null, onCandidates = null,
    onBackfillSemVecs = null,
  } = opts
  let pool = null
  const useDefaultLex = retriever === defaultRetriever
  const baseRes = recallMemories(store, query, {
    maxTokens, topK, deep, now, weights, reinforceHits: false, retriever, log,
    onPool: (p) => { pool = p; if (typeof onPool === 'function') { try { onPool(p) } catch {} } },
    onCandidates,
  })
  let semanticMode = 'lexical-fallback'
  let semanticDegraded = true
  const backfillSemVecs = []
  let out = baseRes

  const cleanLexById = new Map()
  const poolBm25ById = new Map()
  if (useDefaultLex && Array.isArray(pool) && pool.length > 0) {
    const descs = pool.map((g) => factDesc(g))
    const bm25All = computeBm25Scores(query, descs)
    for (let i = 0; i < pool.length; i++) {
      const g = pool[i]
      cleanLexById.set(g.id, computeMeaningfulLexicalSim(query, descs[i]))
      poolBm25ById.set(g.id, Number.isFinite(bm25All[i]) ? bm25All[i] : 0)
    }
    // 严格降级字面门控：移除 r >= R_THRESHOLD 的零相关性硬放行，按 0.65·sim + 0.35·prior 排序
    const lexCandidates = []
    for (let i = 0; i < pool.length; i++) {
      const g = pool[i]
      const cleanLex = cleanLexById.get(g.id) ?? 0
      const bm25Raw = poolBm25ById.get(g.id) ?? 0
      const bm25Sat = bm25Raw > 0 ? bm25Raw / (bm25Raw + 3.0) : 0
      const hasLexHit = cleanLex >= MIN_MEANINGFUL_LEX || (cleanLex > 0 && bm25Sat >= 0.20)
      if (!hasLexHit) continue
      const r = retrievability(g, now)
      const effLex = bm25Sat > 0 ? Math.min(1, Math.max(cleanLex, 0.45 * bm25Sat + 0.55 * cleanLex)) : cleanLex
      const score = DUAL_TOWER_WEIGHTS.sim * effLex + DUAL_TOWER_WEIGHTS.prior * r
      lexCandidates.push({ ...g, desc: descs[i], sim: cleanLex, r, score })
    }
    if (lexCandidates.length === 0) {
      out = { hits: [], text: '', more: 0 }
    } else {
      lexCandidates.sort((a, b) => b.score - a.score)
      const topCand = lexCandidates.slice(0, topK)
      const repacked = packGists(topCand, maxTokens)
      out = { hits: repacked.packed, text: repacked.text, more: repacked.more + Math.max(0, lexCandidates.length - topCand.length) }
    }
  }

  if (pragmaticEncoder && Array.isArray(pool) && pool.length > 0 && pragmaticEncoder.status?.().enabled) {
    try {
      const wasReady = pragmaticEncoder.status?.().ready === true
      await pragmaticEncoder.ready?.()
      if (pragmaticEncoder.status?.().ready === true) {
        if (!wasReady && typeof onJepaReady === 'function') { try { onJepaReady() } catch {} }
        const allRanked = rankFacts(pool, query, now, weights, retriever)
        const rankedById = new Map(allRanked.map((item) => [item.id, item]))
        const limit = Math.max(topK, Number.isInteger(dualTowerPoolSize) && dualTowerPoolSize > 0 ? dualTowerPoolSize : DEFAULT_DUAL_TOWER_POOL_SIZE)
        const seenIds = new Set()
        const widePool = []
        const pushUnique = (item) => {
          if (!item || seenIds.has(item.id)) return
          seenIds.add(item.id)
          widePool.push(item)
        }
        // 保底并入有意义字面命中候选，防止 >64 条新鲜/钉住非命中事实把已衰落的旧 episode / 精确命中挤出双塔池
        if (useDefaultLex) {
          const lexSorted = pool
            .map((g) => ({ id: g.id, lex: cleanLexById.get(g.id) ?? 0 }))
            .filter((x) => x.lex > 0)
            .sort((a, b) => b.lex - a.lex)
            .slice(0, Math.max(topK * 2, 16))
          for (const x of lexSorted) {
            const item = rankedById.get(x.id)
            if (item) pushUnique(item)
          }
        }
        for (const h of Array.isArray(baseRes.hits) ? baseRes.hits : []) pushUnique(h)
        let lexAdded = 0
        for (const h of allRanked) {
          if ((h.sim ?? 0) > 0) {
            pushUnique(h)
            lexAdded++
            if (lexAdded >= topK) break
          }
        }
        for (const h of allRanked) {
          if (widePool.length >= limit) break
          pushUnique(h)
        }

        // 纯事实 BM25 仅作辅助字面信号（零潜态/性格权重），仅当未传自定义 retriever 时计算
        const bm25Scores = useDefaultLex
          ? computeBm25Scores(query, widePool.map((h) => factDesc(h)))
          : null

        // V4 Contract 1：优先走 JEPA-v2.1 物理隔离 z_sem (384D) 通道（query: / passage: + mu_sem 中心化 + cos_ctr >= 0.35）
        const hasV4Sem = typeof pragmaticEncoder.encodeSemanticQuery === 'function'
        const querySemVec = hasV4Sem ? await pragmaticEncoder.encodeSemanticQuery(query) : null

        if (querySemVec && querySemVec.length > 0) {
          const cachedSem = typeof store?.getSemanticVecs === 'function'
            ? store.getSemanticVecs(widePool.map((h) => h.id))
            : new Map()
          const scored = []
          let anyCos = false
          let syncEncoded = 0
          for (let idx = 0; idx < widePool.length; idx++) {
            const h = widePool[idx]
            const target = factDesc(h)
            let targetVec = cachedSem.get(h.id) ?? null
            if (!targetVec && typeof pragmaticEncoder.encodeSemanticPassage === 'function' && syncEncoded < maxSyncBackfill) {
              targetVec = await pragmaticEncoder.encodeSemanticPassage(target)
              syncEncoded++
              if (targetVec && targetVec.length === querySemVec.length && h.status !== 'archived') {
                backfillSemVecs.push({ id: h.id, vec: targetVec })
              }
            }
            let cos = null
            if (targetVec && targetVec.length === querySemVec.length) {
              let dot = 0
              for (let i = 0; i < querySemVec.length; i++) dot += querySemVec[i] * targetVec[i]
              cos = dot
            }
            if (typeof cos === 'number' && Number.isFinite(cos)) anyCos = true
            const cleanLex = useDefaultLex ? (cleanLexById.get(h.id) ?? 0) : (h.sim ?? 0)
            const bm25Raw = bm25Scores ? bm25Scores[idx] : 0
            const bm25Sat = bm25Raw > 0 ? bm25Raw / (bm25Raw + 3.0) : 0
            const effLex = bm25Sat > 0 ? Math.min(1, Math.max(cleanLex, 0.45 * bm25Sat + 0.55 * cleanLex)) : cleanLex
            const hasLexHit = useDefaultLex
              ? (cleanLex >= MIN_MEANINGFUL_LEX || (cleanLex > 0 && bm25Sat >= 0.20))
              : (effLex > 0)
            const hasSemHit = typeof cos === 'number' && Number.isFinite(cos) && cos >= minSemanticCosCtr
            if (!hasLexHit && !hasSemHit) continue
            const baseScore = DUAL_TOWER_WEIGHTS.sim * effLex + DUAL_TOWER_WEIGHTS.prior * (Number.isFinite(h.r) ? h.r : 0)
            scored.push({ hit: h, score: fuseM3AndPragmaticScores(baseScore, cos) })
          }
          if (anyCos) {
            semanticMode = 'jepa-v4-zsem'
            semanticDegraded = false
            if (scored.length === 0) {
              out = { hits: [], text: '', more: 0 }
            } else {
              scored.sort((a, b) => b.score - a.score)
              const topHits = scored.slice(0, topK).map((s) => s.hit)
              const repacked = packGists(topHits, maxTokens)
              if (repacked.packed.length > 0) {
                out = { hits: repacked.packed, text: repacked.text, more: Math.max(0, scored.length - repacked.packed.length) }
              }
            }
          }
        } else if (pragmaticEncoder.status?.()?.arch !== 'v4-multihead') {
          // 兼容旧 e52 单头编码器与单测 mock 桩（V4 编码器缺失 z_sem 时严禁回落 z_prag）
          const hasSplit = typeof pragmaticEncoder.encodeContext === 'function' && typeof pragmaticEncoder.encodeTarget === 'function'
          const queryVec = hasSplit ? await pragmaticEncoder.encodeContext([], query) : null
          const scored = []
          let anyCos = false
          for (let idx = 0; idx < widePool.length; idx++) {
            const h = widePool[idx]
            const target = factDesc(h)
            let cos = null
            if (hasSplit && queryVec) {
              const targetVec = await pragmaticEncoder.encodeTarget(target)
              if (targetVec && targetVec.length === queryVec.length) {
                let dot = 0
                for (let i = 0; i < queryVec.length; i++) dot += queryVec[i] * targetVec[i]
                cos = dot
              }
            } else if (typeof pragmaticEncoder.cosineScore === 'function') {
              cos = await pragmaticEncoder.cosineScore(query, target)
            }
            if (typeof cos === 'number' && Number.isFinite(cos)) anyCos = true
            const cleanLex = useDefaultLex ? (cleanLexById.get(h.id) ?? 0) : (h.sim ?? 0)
            const bm25Raw = bm25Scores ? bm25Scores[idx] : 0
            const bm25Sat = bm25Raw > 0 ? bm25Raw / (bm25Raw + 3.0) : 0
            const effLex = bm25Sat > 0 ? Math.min(1, Math.max(cleanLex, 0.45 * bm25Sat + 0.55 * cleanLex)) : cleanLex
            const hasLexHit = useDefaultLex
              ? (cleanLex >= MIN_MEANINGFUL_LEX || (cleanLex > 0 && bm25Sat >= 0.20))
              : (effLex > 0)
            const hasSemHit = typeof cos === 'number' && Number.isFinite(cos) && cos >= minPragmaticCos
            if (!hasLexHit && !hasSemHit) continue
            const baseScore = DUAL_TOWER_WEIGHTS.sim * effLex + DUAL_TOWER_WEIGHTS.prior * (Number.isFinite(h.r) ? h.r : 0)
            scored.push({ hit: h, score: fuseM3AndPragmaticScores(baseScore, cos) })
          }
          if (anyCos) {
            semanticMode = 'jepa-legacy-dual-tower'
            semanticDegraded = false
            if (scored.length === 0) {
              out = { hits: [], text: '', more: 0 }
            } else {
              scored.sort((a, b) => b.score - a.score)
              const topHits = scored.slice(0, topK).map((s) => s.hit)
              const repacked = packGists(topHits, maxTokens)
              if (repacked.packed.length > 0) {
                out = { hits: repacked.packed, text: repacked.text, more: Math.max(0, scored.length - repacked.packed.length) }
              }
            }
          }
        }
      }
    } catch {}
  }

  if (backfillSemVecs.length > 0 && typeof onBackfillSemVecs === 'function') {
    try { await onBackfillSemVecs(backfillSemVecs) } catch { /* best-effort */ }
  }
  if (reinforceHits && store && Array.isArray(out.hits)) {
    for (const f of out.hits) reinforceWithLog(store, f.id, now, log)
  }
  return {
    ...out,
    semanticMode,
    semantic_degraded: semanticDegraded,
    ...(backfillSemVecs.length > 0 ? { backfillSemVecs } : {}),
  }
}

/**
 * 兼容包装：返回 top-k 描述串（旧 recallFacts 语义，供历史调用/测试）。
 * 新代码请用 recallMemories（结构化 + 实体聚合 + 预算）。
 */
export function recallFacts(store, message, opts = {}) {
  const { topK = 3, maxTokens = 120, now = Date.now(), weights = FACT_WEIGHTS, reinforceHits = true, log = null } = opts
  if (!store) return null
  let facts
  try { facts = store.list({ status: 'active' }) } catch { return null }
  if (!facts.length) return null
  const picked = rankFacts(facts, message, now, weights)
    .filter((f) => (f.sim ?? 0) > 0 || f.r >= R_THRESHOLD)
    .slice(0, topK)
  if (!picked.length) return null
  if (reinforceHits) {
    for (const f of picked) reinforceWithLog(store, f.id, now, log)
  }
  return cap(picked.map((f) => f.desc).join('；'), maxTokens)
}