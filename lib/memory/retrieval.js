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

const GENERIC_SUBJECTS = new Set(['用户', '助手', 'user', 'assistant', '我', '你', '他', '她', '它'])
const GENERIC_LEAD_SUBJ = /^(?:用户的|助手的|用户|助手|user|assistant)(?=[\u4e00-\u9fff\s])/i
const STOP_PHRASES = /(?:记不记得|怎么样|是什么|告诉我|能不能|有没有|为什么|请问|关于|什么|怎么|上次|之前|最近|现在|一下(?!午)|这个|那个|一些|一点|事实|信息|资料|情况|结果)/g
const STOP_CHARS = new Set('的了呢啊吧是在有和就都也还不没要会能这那么呀哦嗯哈啦着过得地很太真好对说吗哪谁几多我你他她它个们'.split(''))
const MAX_REINSTATEMENT_TEXT_LEN = 512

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

function cleanReinstatementQuery(raw, isGenericSubj) {
  if (typeof raw !== 'string') return ''
  let s = raw.slice(0, MAX_REINSTATEMENT_TEXT_LEN).toLowerCase().trim()
  if (!s) return ''
  s = s.replace(STOP_PHRASES, ' ').replace(/\s+/g, ' ').trim()
  // 仅当目标事实主语本身是泛指（用户/助手等）时剥离前导泛指主语，且前瞻仅限汉字/空白以保护 username/user01 等复合词
  if (isGenericSubj) {
    const strippedLead = s.replace(GENERIC_LEAD_SUBJ, '').trim()
    if (strippedLead.length >= 2) s = strippedLead
  } else {
    s = s.replace(/(?:用户的|助手的)/g, (m) => m.slice(0, -1))
  }
  const strippedMem = s.replace(/(?:^|\s)记忆(?=\s|$)|记忆$/g, ' ').replace(/\s+/g, ' ').trim()
  if (strippedMem.length >= 2) s = strippedMem
  if (!s || s === '记忆' || GENERIC_SUBJECTS.has(s)) return ''
  return s
}

function extractReinstatementTokens(text, { splitSubTokens = false } = {}) {
  const s = typeof text === 'string' ? text.slice(0, MAX_REINSTATEMENT_TEXT_LEN).toLowerCase() : ''
  const ascii = new Set()
  const cjkChars = new Set()
  const cjkBigrams = new Set()

  for (const m of s.matchAll(/[a-z0-9][a-z0-9_.-]*/g)) {
    const tok = normalizeAsciiToken(m[0])
    if (tok.length >= 2) ascii.add(tok)
    // 仅在无小数点时拆分 -/_ 子词，防止 v2.3.0 与 v2.3.0-beta.4 / v2.4.0 混淆
    if (splitSubTokens && !tok.includes('.')) {
      for (const part of tok.split(/[-_]+/)) {
        if (part.length >= 3) ascii.add(part)
      }
    }
  }

  let run = ''
  const flush = () => {
    if (!run) return
    for (const ch of run) cjkChars.add(ch)
    for (let i = 0; i < run.length - 1; i++) {
      cjkBigrams.add(run.slice(i, i + 2))
    }
    run = ''
  }
  for (const ch of s) {
    if (ch >= '\u4e00' && ch <= '\u9fff' && !STOP_CHARS.has(ch)) {
      run += ch
    } else {
      flush()
    }
  }
  flush()

  return { ascii, cjkChars, cjkBigrams }
}

/**
 * 检索器无关的查询-事实相关性评分（专供 V2.3 M2 TCM 情境复现门控，不改变召回排序）。
 *
 * 解决默认 LexicalRetriever（charOverlap 分母为 |Set(S+P+O)|）在真实问句下普遍低于 0.55 的量纲错配：
 *   - 要求连续锚点（ASCII 整词/子词或 >=2 字连续中文 bigram）匹配，防止散字与跨主体误触发；
 *   - 不按单字剥离「用/户/助/手」，完整保留「手冲/手机/户外/帮助」等真实词汇；
 *   - 对未来显式传入 opts.preferRaw === true 的语义检索器直接透传 rawSim，否则取 max(rawSim, structural)。
 *
 * @param {string} query
 * @param {{subject?:string, predicate?:string, object?:string}} fact
 * @param {number} [rawSim=0]
 * @param {{preferRaw?:boolean}} [opts]
 * @returns {number} [0, 1]
 */
export function computeFactReinstatementSim(query, fact, rawSim = 0, opts = {}) {
  const base = (typeof rawSim === 'number' && Number.isFinite(rawSim))
    ? Math.max(0, Math.min(1, rawSim))
    : 0
  if (opts?.preferRaw === true) return floor4(base)

  const subjRaw = typeof fact?.subject === 'string' ? fact.subject.slice(0, MAX_REINSTATEMENT_TEXT_LEN).trim() : ''
  const subjLower = subjRaw.toLowerCase()
  const isGenericSubj = !subjLower || GENERIC_SUBJECTS.has(subjLower)

  const qClean = cleanReinstatementQuery(query, isGenericSubj)
  if (!qClean) return floor4(base)

  const qTok = extractReinstatementTokens(qClean, { splitSubTokens: false })

  const sTok = isGenericSubj
    ? { ascii: new Set(), cjkChars: new Set(), cjkBigrams: new Set() }
    : extractReinstatementTokens(subjRaw, { splitSubTokens: true })
  const pTok = extractReinstatementTokens(fact?.predicate, { splitSubTokens: true })
  const oTok = extractReinstatementTokens(fact?.object, { splitSubTokens: true })

  const qAllCompact = qClean.replace(/\s+/g, '')
  const pClean = (typeof fact?.predicate === 'string' ? fact.predicate.slice(0, MAX_REINSTATEMENT_TEXT_LEN).toLowerCase() : '').trim()
  const oClean = (typeof fact?.object === 'string' ? fact.object.slice(0, MAX_REINSTATEMENT_TEXT_LEN).toLowerCase() : '').trim()
  const sClean = isGenericSubj ? '' : subjLower
  const poText = `${pClean} ${oClean}`

  // 纯实体精确查询（如「关于团子的记忆」）
  if (sClean && qAllCompact === sClean && sClean.length >= 2) {
    return floor4(Math.max(base, 0.7))
  }

  let qWeight = 0
  let matchedWeight = 0
  let matchedPoWeight = 0
  let matchedSubj = false
  let hasContiguousPoAnchor = false

  for (const tok of qTok.ascii) {
    const w = 2
    qWeight += w
    if (pTok.ascii.has(tok) || oTok.ascii.has(tok)) {
      matchedWeight += w
      matchedPoWeight += w
      hasContiguousPoAnchor = true
    } else if (sTok.ascii.has(tok)) {
      matchedWeight += w
      matchedSubj = true
    }
  }

  const matchedCjkChars = new Set()
  const matchedPoCjkChars = new Set()
  for (const bg of qTok.cjkBigrams) {
    if (poText.includes(bg)) {
      hasContiguousPoAnchor = true
      matchedPoCjkChars.add(bg[0])
      matchedPoCjkChars.add(bg[1])
      matchedCjkChars.add(bg[0])
      matchedCjkChars.add(bg[1])
    } else if (sClean && sClean.includes(bg)) {
      matchedSubj = true
      matchedCjkChars.add(bg[0])
      matchedCjkChars.add(bg[1])
    }
  }

  for (const ch of qTok.cjkChars) {
    qWeight += 1
    if (matchedCjkChars.has(ch)) {
      matchedWeight += 1
      if (matchedPoCjkChars.has(ch)) matchedPoWeight += 1
    }
  }

  if (sClean && qAllCompact.includes(sClean) && qWeight > 0) {
    matchedSubj = true
  }
  const hasSpecificExactPred = pClean.length >= 2 && qAllCompact.includes(pClean) && qWeight > 0

  if (qWeight === 0 || matchedWeight < 2) return floor4(base)

  const coverage = matchedWeight / qWeight

  // 纯主体命中不得携带无关尾词（如「小明日记」vs 小明/生日）
  if (!hasContiguousPoAnchor) {
    if (matchedSubj && coverage === 1) return floor4(Math.max(base, 0.7))
    return floor4(base)
  }

  let score = 0
  if (coverage >= 0.75) {
    score = coverage * 0.9
  } else if (hasSpecificExactPred && coverage >= 0.65 && (qWeight - matchedWeight) <= 1) {
    score = coverage * 0.9
  } else if (matchedPoWeight >= 2 && coverage >= 0.65 && (qWeight - matchedWeight) <= 1) {
    score = coverage * 0.9
  }

  return floor4(Math.max(base, Math.min(1, score)))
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