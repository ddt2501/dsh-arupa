/**
 * 检索策略（Retriever）—— 召回的"相关性"来源，可插拔。
 *
 * ## 接口（冗余扩展点）
 *   Retriever.retrieve(query, gists, opts) → gists 附 `sim`（0-1 相关性）。
 *   召回编排器（recall.js）只依赖这个接口，不关心相关性怎么算。于是：
 *     - 现在：LexicalRetriever（字面 charOverlap，零依赖、零调用）。
 *     - 未来：SemanticRetriever（embedding 余弦）、HybridRetriever（字面+语义加权）、
 *       GraphRetriever（实体关系多跳）——都实现同一接口，配置切换，不改编排器。
 *
 * ## 为什么先字面
 *   事实按实体/关键词查时字面足够；零依赖零成本。语义检索要 embedding（依赖/调用），
 *   是后续项。接口先留好，届时插入即可。
 */

import { charOverlap } from '../core/text.js'

/** 事实的自然语言描述（相关性计算与展示用） */
export function factDesc(m) {
  return `${m.subject} ${m.predicate} ${m.object}`.trim()
}

/**
 * 字面检索器：charOverlap（字符集重合），大小写归一（gitee ↔ Gitee）。
 * 对传入的候选池逐条算 sim（池已由温度层收窄，量级可控）。
 */
export class LexicalRetriever {
  constructor(opts = {}) { this.opts = opts }
  /** @returns {Array} gists 附 sim（不修改输入） */
  retrieve(query, gists /* , opts */) {
    const q = String(query ?? '').toLowerCase()
    return (gists ?? []).map((g) => ({
      ...g,
      sim: charOverlap(q, factDesc(g).toLowerCase()),
    }))
  }
}

/** 默认检索器（编排器未显式指定时用）。未来可经配置换成 semantic/hybrid。 */
export const defaultRetriever = new LexicalRetriever()

const GENERIC_SUBJECTS = new Set(['用户', '助手', 'user', 'assistant', '我', '你'])
const STOP_PHRASES = /(?:记不记得|怎么样|是什么|是多少|来着|告诉我|能不能|有没有|为什么|请问|关于|什么|怎么|上次|之前|最近|现在|一下(?!午)|这个|那个|一些|一点|事实|信息|资料|情况|结果)/g
const STOP_CHARS = new Set('的了呢啊吧是在有和就都也还会能这那么呀哦嗯哈啦着过得地很太真好对说吗哪谁几多我你个们'.split(''))
const LOW_INFO_BIGRAMS = new Set([
  '今年', '去年', '明年', '今天', '明天', '昨天', '早上', '上午', '中午', '下午', '晚上', '今晚', '昨晚', '深夜', '凌晨',
  '每天', '每次', '平时', '经常', '习惯', '一般', '通常', '以前', '以后', '时候', '时间',
  '喜欢', '讨厌', '觉得', '知道', '感觉', '可以', '应该', '需要', '开始', '结束', '继续',
  '工作', '生活', '事情', '问题', '地方', '东西', '方式', '状态', '天气', '吃饭', '睡觉', '记忆',
])
const MAX_REINSTATEMENT_TEXT_LEN = 512
const MAX_IDF_DOCS = 2000
const BM25_B = 0.40
const DEFAULT_AVG_FACT_TOKENS = 8

function floor4(x) {
  return Math.floor(x * 10000 + 1e-12) / 10000
}

function normalizeAsciiToken(raw) {
  let end = raw.length
  while (end > 0) {
    const ch = raw[end - 1]
    if (ch === '.' || ch === '_' || ch === '-') end--
    else break
  }
  return raw.slice(0, end)
}

function addTokensToSet(text, out, { splitSubTokens = false } = {}) {
  if (typeof text !== 'string' || !text) return
  const s = text.slice(0, MAX_REINSTATEMENT_TEXT_LEN).toLowerCase()
  for (const m of s.matchAll(/[a-z0-9][a-z0-9_.-]*/g)) {
    const tok = normalizeAsciiToken(m[0])
    if (tok.length >= 2) out.add(`a:${tok}`)
    // 仅在无小数点时拆分 -/_ 子词，防止 v2.3.0 与 v2.3.0-beta.4 / v2.4.0 混淆
    if (splitSubTokens && !tok.includes('.')) {
      for (const part of tok.split(/[-_]+/)) {
        if (part.length >= 3) out.add(`a:${part}`)
      }
    }
  }
  let run = ''
  const flush = () => {
    if (run.length >= 2) {
      for (let i = 0; i < run.length - 1; i++) out.add(`b:${run.slice(i, i + 2)}`)
    }
    run = ''
  }
  for (const ch of s) {
    if (ch >= '\u4e00' && ch <= '\u9fff' && !STOP_CHARS.has(ch)) run += ch
    else flush()
  }
  flush()
}

/**
 * 纯内存构建情境复现门控用的尺度不变平滑 IDF 词频表与平均文档长度（零落盘、取最近 2000 条）。
 *
 * @param {Array<{subject?:string, predicate?:string, object?:string}>} pool
 * @returns {{N:number, df:Map<string, number>, avgdl:number}}
 */
export function buildReinstatementIdf(pool) {
  const df = new Map()
  let N = 0
  let totalTokens = 0
  const list = Array.isArray(pool) ? pool : []
  const start = list.length > MAX_IDF_DOCS ? list.length - MAX_IDF_DOCS : 0
  const seen = new Set()
  for (let i = start; i < list.length; i++) {
    const g = list[i]
    if (!g || typeof g !== 'object') continue
    N++
    seen.clear()
    const sRaw = typeof g.subject === 'string' ? g.subject.slice(0, MAX_REINSTATEMENT_TEXT_LEN).trim().toLowerCase() : ''
    if (sRaw && !GENERIC_SUBJECTS.has(sRaw)) addTokensToSet(sRaw, seen, { splitSubTokens: true })
    addTokensToSet(g.predicate, seen, { splitSubTokens: true })
    addTokensToSet(g.object, seen, { splitSubTokens: true })
    totalTokens += seen.size
    for (const k of seen) df.set(k, (df.get(k) || 0) + 1)
  }
  const avgdl = N > 0 ? Math.max(4, totalTokens / N) : DEFAULT_AVG_FACT_TOKENS
  return { N, df, avgdl }
}

function tokenWeight(key, idfTable) {
  const isAscii = key.startsWith('a:')
  const raw = key.slice(2)
  // 纯数字 token（如 '16'/'2026'/'10'）降权至 0.5，避免时间/编号误锚定无关事实
  let w = isAscii ? (/^\d+$/.test(raw) ? 0.5 : 1.6) : 1.0
  if (!isAscii && LOW_INFO_BIGRAMS.has(raw)) w *= 0.25
  if (idfTable && Number.isInteger(idfTable.N) && idfTable.N >= 4 && idfTable.df instanceof Map) {
    const N = idfTable.N
    const rawFreq = idfTable.df.get(key)
    const freq = (typeof rawFreq === 'number' && Number.isFinite(rawFreq) && rawFreq >= 1) ? rawFreq : 1
    // 尺度不变平滑 IDF：在 500–2000 规模下绝不硬归零核心实体
    w *= Math.log(1 + (N + 1) / (freq + 1))
    // 仅对真正泛滥的库内高频词（DF 占比 > 35%）施加线性阻尼
    if (N >= 10 && freq / N > 0.35) w *= 0.35
  }
  return w
}

/** 标准精确 IDF 加权余弦相似度（无枢轴扭曲，严格单调于文档范数）。 */
function idfCosine(setA, setB, idfTable) {
  if (!setA.size || !setB.size) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (const k of setA) {
    const w = tokenWeight(k, idfTable)
    const w2 = w * w
    normA += w2
    if (setB.has(k)) dot += w2
  }
  if (dot <= 0) return 0
  for (const k of setB) {
    const w = tokenWeight(k, idfTable)
    normB += w * w
  }
  return (normA > 0 && normB > 0) ? Math.min(1, dot / Math.sqrt(normA * normB)) : 0
}

/**
 * 严格单调的 BM25 长度归一化 IDF 查询覆盖度：
 *   R_idf(Q, F) * 1 / (1 + b * max(0, |F|/avgdl - 1))
 * 仅当查询高度对齐目标事实（qRecall >= 0.72）时激活；向事实追加任意无关词（含低权重词）必然不增分。
 */
function bm25QueryCoverage(qSet, fullSet, idfTable) {
  if (!qSet.size || !fullSet.size) return 0
  let qSum = 0
  let matchSum = 0
  for (const k of qSet) {
    const w = tokenWeight(k, idfTable)
    qSum += w
    if (fullSet.has(k)) matchSum += w
  }
  if (qSum <= 0 || matchSum <= 0) return 0
  const qRecall = matchSum / qSum
  if (qRecall < 0.72) return 0
  const rawAvgdl = idfTable?.avgdl
  const avgdl = (typeof rawAvgdl === 'number' && Number.isFinite(rawAvgdl) && rawAvgdl >= 4)
    ? rawAvgdl
    : DEFAULT_AVG_FACT_TOKENS
  const lenFactor = 1 / (1 + BM25_B * Math.max(0, fullSet.size / avgdl - 1))
  return qRecall * lenFactor
}

/**
 * 检索器无关的查询-事实相关性评分（专供 V2.3 M2 TCM 情境复现门控，不改变召回排序）。
 *
 * 纯数学尺度不变 IDF 加权余弦相似度（零 LLM、零寒暄黑名单、零属格正则猜测、零 O(N^0.45) 硬截断）：
 *   1. 保留否定词（不/没/要）与第三人称代词（他/她/它），避免否定句与跨人称误坍缩；
 *   2. 连续锚点（ASCII 词元或 >=2 字连续中文 bigram）+ 纯数字与低信息时间/泛词降权；
 *   3. 严格领域一致精确 IDF 余弦（Key = S ∪ P，Full = S ∪ P ∪ O，Obj = O 多词/非纯数字 ASCII）
 *      搭配严格单调的 BM25 长度归一化 IDF 查询覆盖度（qRecall >= 0.72, BM25_B = 0.40, 语料 avgdl），
 *      防止长宾语范数压死「手冲/血脂/手冲黑咖啡」等短关键词正例，同时保证追加任意无关词必然不增分；
 *   4. 已知纯字面边界：深层句法指代/所有格消解与语义改写归属 M3 Term-RI 或未来语义检索器（opts.preferRaw: true）；
 *   5. floor4 防止 IEEE-754 浮点误差与四舍五入跨阈。
 *
 * @param {string} query
 * @param {{subject?:string, predicate?:string, object?:string}} fact
 * @param {number} [rawSim=0]
 * @param {{preferRaw?:boolean, idfTable?:{N:number, df:Map<string, number>}|null}} [opts]
 * @returns {number} [0, 1]
 */
export function computeFactReinstatementSim(query, fact, rawSim = 0, opts = {}) {
  const base = (typeof rawSim === 'number' && Number.isFinite(rawSim))
    ? Math.max(0, Math.min(1, rawSim))
    : 0
  if (opts?.preferRaw === true) return floor4(base)
  if (typeof query !== 'string') return floor4(base)

  const qTrim = query.slice(0, MAX_REINSTATEMENT_TEXT_LEN).trim()
  if (!qTrim) return floor4(base)

  const subjRaw = typeof fact?.subject === 'string' ? fact.subject.slice(0, MAX_REINSTATEMENT_TEXT_LEN).trim() : ''
  const subjLower = subjRaw.toLowerCase()
  const isGenericSubj = !subjLower || GENERIC_SUBJECTS.has(subjLower)

  // 问句清洗（仅在事实为泛指主语时剥离泛指前导/属格，保护 username/user01 与「用户的open_id」）
  let qClean = qTrim.toLowerCase().replace(STOP_PHRASES, ' ').replace(/\s+/g, ' ').trim()
  if (isGenericSubj) {
    const s1 = qClean.replace(/^(?:用户的|助手的|user的|assistant的)(?=[\u4e00-\u9fff\sa-z0-9])/i, '').trim()
    if (s1.length >= 2) qClean = s1
    const s2 = qClean.replace(/^(?:用户|助手|user|assistant)(?=[\u4e00-\u9fff\s])/i, '').trim()
    if (s2.length >= 2) qClean = s2
  } else {
    qClean = qClean.replace(/(?:用户的|助手的)/g, (m) => `${m.slice(0, -1)} `)
  }
  const strippedMem = qClean.replace(/(?:^|\s)记忆(?=\s|$)|记忆$/g, ' ').replace(/\s+/g, ' ').trim()
  if (strippedMem.length >= 2) qClean = strippedMem
  if (!qClean || qClean === '记忆' || GENERIC_SUBJECTS.has(qClean)) return floor4(base)

  const idfTable = opts?.idfTable ?? null
  const qSet = new Set()
  addTokensToSet(qClean, qSet, { splitSubTokens: false })
  if (!qSet.size) return floor4(base)

  const sSet = new Set()
  if (!isGenericSubj) addTokensToSet(subjRaw, sSet, { splitSubTokens: true })
  const pSet = new Set()
  addTokensToSet(fact?.predicate, pSet, { splitSubTokens: true })
  const oSet = new Set()
  addTokensToSet(fact?.object, oSet, { splitSubTokens: true })

  // 纯实体精确查询（如「关于团子的记忆」「user01」）
  const qCompact = qClean.replace(/\s+/g, '')
  if (!isGenericSubj && subjLower.length >= 2 && qCompact === subjLower) {
    return floor4(Math.max(base, 0.72))
  }

  let hasRealPoAnchor = false
  let hasRealSubjAnchor = false
  let matchedKeyCount = 0
  let matchedFullCount = 0
  let unmatchedCount = 0
  for (const k of qSet) {
    const isAscii = k.startsWith('a:')
    const raw = k.slice(2)
    const isStrong = isAscii ? !/^\d+$/.test(raw) : !LOW_INFO_BIGRAMS.has(raw)
    const inS = sSet.has(k)
    const inP = pSet.has(k)
    const inO = oSet.has(k)
    if (inS || inP) matchedKeyCount++
    if (inS || inP || inO) matchedFullCount++
    else unmatchedCount++
    if (isStrong) {
      if (inP || inO) hasRealPoAnchor = true
      if (inS) hasRealSubjAnchor = true
    }
  }
  if (!isGenericSubj && subjLower.length >= 1 && qCompact.includes(subjLower)) {
    hasRealSubjAnchor = true
  }

  if (!hasRealPoAnchor) {
    if (hasRealSubjAnchor && unmatchedCount === 0 && !isGenericSubj && subjLower.length >= 2 && qCompact.includes(subjLower)) {
      return floor4(Math.max(base, 0.72))
    }
    return floor4(base)
  }

  const crossEntityFactor = (!isGenericSubj && !hasRealSubjAnchor && unmatchedCount > 0) ? 0.6 : 1.0
  const singleMismatchFactor = (matchedFullCount === 1 && unmatchedCount >= 1) ? 0.75 : 1.0

  const keySet = new Set(sSet)
  for (const k of pSet) keySet.add(k)
  const fullSet = new Set(keySet)
  for (const k of oSet) fullSet.add(k)

  const factor = crossEntityFactor * singleMismatchFactor
  const cosKey = matchedKeyCount > 0 ? idfCosine(qSet, keySet, idfTable) * factor : 0
  const cosFull = idfCosine(qSet, fullSet, idfTable) * factor
  const cosObj = (qSet.size >= 2 || [...qSet].some((k) => k.startsWith('a:') && !/^\d+$/.test(k.slice(2))))
    ? idfCosine(qSet, oSet, idfTable) * factor
    : 0
  const bm25Cov = bm25QueryCoverage(qSet, fullSet, idfTable) * factor

  const best = Math.max(cosKey, cosFull, cosObj, bm25Cov)
  return floor4(Math.max(base, Math.min(1, best)))
}

/**
 * 语义检索器占位（接口冗余，尚未实装）。
 * 实装时：embed(query) 与 gist 向量余弦 → sim；向量存 memory_vector（schema 追加迁移）。
 * 保留此类是为了让"换检索策略"的扩展点显式可见，而非散落注释。
 */
export class SemanticRetriever {
  constructor(/* embedder, vectorStore */) {
    throw new Error('SemanticRetriever 尚未实装（规划中：embedding + memory_vector）')
  }
}

/**
 * 按配置名选一个 Retriever 实例（2026-11-28 · P2.5 扩展点接线）。
 *
 * 编排器（recall.js）只依赖 Retriever 接口；本函数是"配置 → 实现"的唯一选择点：
 *  - 'lexical'（默认）⇒ LexicalRetriever（现成，零依赖）。
 *  - 'latent' ⇒ 若注入 `getLatentRetriever()` 则返回之；缺席 ⇒ 优雅降级 lexical + 记日志。
 *  - 'semantic' ⇒ 试 new SemanticRetriever()；**尚未实装（构造即抛）⇒ 优雅降级回
 *    LexicalRetriever + 记一条 retriever-degraded 日志，绝不把异常抛给召回管线**。
 *  - 未知值 ⇒ 回落 lexical（记 retriever-unknown），不抛。
 *
 * @param {string} [name] - 'lexical' | 'latent' | 'semantic'（大小写/空白容忍）
 * @param {object} [opts]
 * @param {(event:string, data:object)=>void} [opts.log] - 降级/未知值留痕（可选）
 * @param {() => {retrieve: Function}} [opts.getLatentRetriever] - 可选潜态检索器构造回调（DI）
 * @returns {{retrieve: Function}} Retriever 实例
 */
export function resolveRetriever(name, opts = {}) {
  const log = typeof opts.log === 'function' ? opts.log : null
  const want = String(name ?? 'lexical').trim().toLowerCase()
  if (want === 'latent') {
    try {
      const cand = typeof opts.getLatentRetriever === 'function' ? opts.getLatentRetriever() : null
      if (cand && typeof cand.retrieve === 'function') return cand
      log?.('retriever-degraded', {
        requested: 'latent', using: 'lexical',
        reason: 'latent-retriever-unavailable',
      })
    } catch (err) {
      log?.('retriever-degraded', {
        requested: 'latent', using: 'lexical',
        reason: String(err?.message ?? err),
      })
    }
    return new LexicalRetriever()
  }
  if (want === 'semantic') {
    try {
      return new SemanticRetriever()
    } catch (err) {
      log?.('retriever-degraded', {
        requested: 'semantic', using: 'lexical',
        reason: String(err?.message ?? err),
      })
      return new LexicalRetriever()
    }
  }
  if (want !== 'lexical') {
    log?.('retriever-unknown', { requested: want, using: 'lexical' })
  }
  return new LexicalRetriever()
}

/**
 * 造一个"现读配置名 → Retriever 实例"的选择器（volatile 配置每次召回现读）。
 *
 * 支持 V2.0 Shadow 伴跑观测（不改变 lexical 返回排序）与 Active 接管：
 *  - 当 `opts.preferLatent?.()` 为 true 时，即使配置仍为 lexical 也切到 latent；
 *  - 当处于 lexical 且配置了 `opts.shadowObserve` 时，包装一层不改结果只记差异的观测代理。
 *
 * @param {() => string} getName - 现读配置名（wiring 传 () => unwrap(config.factMemory.retriever)）
 * @param {(event:string, data:object)=>void} [log]
 * @param {object} [opts]
 * @param {() => {retrieve: Function}} [opts.getLatentRetriever]
 * @param {() => boolean} [opts.preferLatent]
 * @param {(query:string, gists:Array, lexicalOut:Array, retrieveOpts?:object) => void} [opts.shadowObserve]
 * @returns {() => {retrieve: Function}}
 */
export function createRetrieverSelector(getName, log, opts = {}) {
  const getLatentRetriever = typeof opts.getLatentRetriever === 'function' ? opts.getLatentRetriever : null
  const preferLatent = typeof opts.preferLatent === 'function' ? opts.preferLatent : null
  const shadowObserve = typeof opts.shadowObserve === 'function' ? opts.shadowObserve : null

  let lastKey
  let instance
  return () => {
    const rawName = String(typeof getName === 'function' ? getName() : 'lexical').trim().toLowerCase()
    const forceLatent = Boolean(preferLatent?.())
    const effectiveName = forceLatent ? 'latent' : rawName
    const shadowActive = effectiveName !== 'latent' && Boolean(shadowObserve)
    const cacheKey = `${effectiveName}|${shadowActive ? 's' : '0'}`
    if (instance && cacheKey === lastKey) return instance
    lastKey = cacheKey
    const base = resolveRetriever(effectiveName, { log, getLatentRetriever })
    if (!shadowActive) {
      instance = base
      return instance
    }
    instance = {
      retrieve(query, gists, retrieveOpts) {
        const res = base.retrieve(query, gists, retrieveOpts)
        try { shadowObserve(query, gists, res, retrieveOpts) } catch { /* 观测失败绝不干扰召回 */ }
        return res
      },
    }
    return instance
  }
}