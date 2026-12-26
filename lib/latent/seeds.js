/**
 * Wiki 白盒种子流形编译器（v2.0 · Zero-VRAM · 100% Pure JS）：
 *   SQLite（客观事实真相） → LLM Wiki Vault（人类可读白盒种子库） → HDC 单位球面基底（潜态先验）
 *
 * 设计约束：
 *   - 零 `node:*` / 零文件系统 IO / 零外部依赖 / 零 LLM 调用；
 *   - 只接收纯 `{ path, content }` 文档列表并编译为确定性几何基底；
 *   - 对外只吐出定性 `illuminatedSeeds` 标签（{ id, category, label }），绝不暴露分数。
 */

import {
  LATENT_DIM,
  validDim,
  fnv1a32,
  zeroVector,
  isZeroVector,
  isVectorLike,
  hashTextToUnitVector,
  cosineSimilarity,
  blendUnitVectors,
} from './vector.js'

export const SEED_MANIFOLD_VERSION = 1

export const SKIP_VAULT_META_FILES = new Set([
  '00-INDEX.MD',
  '06-SCHEMA.MD',
  '07-INDEX.MD',
  '08-LOGS.MD',
])

const FEISHU_ID_RE = /(?<![A-Za-z0-9-])(cli|ou|oc|om|on|app)_(?:(?=[A-Za-z0-9_-]*[0-9])[A-Za-z0-9_-]{4,}|[A-Za-z0-9_-]{12,})(?:…|\.\.\.)?/gi
const SECRET_TOKEN_RE = /\b(?:sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,})\b/g
const UNC_PATH_RE = /(?<![A-Za-z0-9\\])\\\\[A-Za-z0-9_.-]+(?:\\[^\s\r\n\\/`"'，。；：)\]}>）\]」]+(?:(?: [A-Za-z0-9_.-]+)+(?=(?:\\)|\.[A-Za-z0-9]{1,8}(?:$|[\s`"'，。；：)\]}>）\]」])))?(?:\.[A-Za-z0-9]{1,8})?)+/g
const DRIVE_PATH_RE = /(?<![A-Za-z0-9])[A-Za-z]:(?:(?:\\|\/)[^\s\r\n\\/`"'，。；：)\]}>）\]」]+(?:(?: [A-Za-z0-9_.-]+)+(?=(?:\\|\/)|\.[A-Za-z0-9]{1,8}(?:$|[\s`"'，。；：)\]}>）\]」])))?(?:\.[A-Za-z0-9]{1,8})?)+/g
const POSIX_HOST_PATH_RE = /(?<![A-Za-z0-9:])\/(?:Users|home|root|var|etc|tmp|opt|private|mnt)(?:\/[^\s\r\n\\/`"'，。；：)\]}>）\]」]+(?:(?: [A-Za-z0-9_.-]+)+(?=\/|\.[A-Za-z0-9]{1,8}(?:$|[\s`"'，。；：)\]}>）\]」])))?(?:\.[A-Za-z0-9]{1,8})?)+/g

/**
 * 脱敏平台标识（cli_/ou_/oc_/om_ 与常见令牌）及宿主机绝对路径（含带空格目录、UNC 与 POSIX 系统路径），
 * 防止 Wiki 原文、共在视图或无声联想里的敏感标识外泄（Issue #7）。
 *
 * @param {string} text
 * @returns {string}
 */
export function redactSensitiveIdentifiers(text) {
  return String(text ?? '')
    .replace(FEISHU_ID_RE, '$1_***')
    .replace(SECRET_TOKEN_RE, '***')
    .replace(UNC_PATH_RE, '[path]')
    .replace(DRIVE_PATH_RE, '[path]')
    .replace(POSIX_HOST_PATH_RE, '[path]')
}

export const SEED_CATEGORIES = Object.freeze([
  'identity',
  'user',
  'relationship',
  'insights',
  'projects',
  'other',
])

const CORE_SEED_CATEGORIES = Object.freeze([
  'identity',
  'relationship',
  'insights',
  'user',
  'other',
])

const PRIOR_CATEGORY_WEIGHTS = Object.freeze({
  identity: 1.0,
  relationship: 1.0,
  insights: 0.8,
  user: 0.6,
  other: 0.4,
})

const MAX_SEEDS_PER_DOC = 32
const DEFAULT_MAX_SEEDS = 256
const MAX_LABEL_LEN = 120

function stripControl(s) {
  return String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim()
}

function unquote(s) {
  const t = stripControl(s)
  if (t.startsWith('"') && t.endsWith('"') && t.length >= 2) {
    try {
      const parsed = JSON.parse(t)
      if (typeof parsed === 'string') return parsed.trim()
    } catch { /* fall through */ }
    return t.slice(1, -1).trim()
  }
  if (t.startsWith("'") && t.endsWith("'") && t.length >= 2) {
    return t.slice(1, -1).trim()
  }
  return t
}

function compactText(s, maxLen = MAX_LABEL_LEN) {
  const clean = stripControl(s).replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean
}

function normalizeDocPath(relPath) {
  return String(relPath ?? '')
    .replaceAll('\\', '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '')
    .trim()
}

/**
 * 将 Vault 相对路径归类到 6 个白盒语义域。
 * @param {string} relPath
 * @returns {'identity'|'user'|'relationship'|'insights'|'projects'|'other'}
 */
export function classifyVaultPath(relPath) {
  const norm = normalizeDocPath(relPath)
  const upper = norm.toUpperCase()
  // V3.0 Pharos 3 域（01-SELF / 02-BOND / 03-INSIGHTS）
  if (upper.startsWith('01-SELF/') || upper === '01-SELF.MD') return 'identity'
  if (upper.startsWith('02-BOND/') || upper === '02-BOND.MD') return 'relationship'
  if (upper.startsWith('03-INSIGHTS/') || upper === '03-INSIGHTS.MD') return 'insights'
  // V2 兼容 5 目录
  if (upper.startsWith('01-IDENTITY/') || upper === '01-IDENTITY.MD') return 'identity'
  if (upper.startsWith('02-USER/') || upper === '02-USER.MD') return 'user'
  if (upper.startsWith('03-RELATIONSHIP/') || upper === '03-RELATIONSHIP.MD') return 'relationship'
  if (upper.startsWith('04-INSIGHTS/') || upper === '04-INSIGHTS.MD') return 'insights'
  if (upper.startsWith('05-PROJECTS/') || upper === '05-PROJECTS.MD') return 'projects'
  return 'other'
}

/**
 * 从单篇 LLM Wiki `.md` 文档提取白盒认知种子（frontmatter `断言:` + 关键列表条目）。
 *
 * @param {{path?: string, content?: string}} doc
 * @returns {Array<{id:string, category:string, sourcePage:string, label:string, text:string}>}
 */
export function parseWikiSeedDocument(doc) {
  if (!doc || typeof doc !== 'object') return []
  const relPath = normalizeDocPath(doc.path ?? '')
  const baseName = relPath.split('/').pop() ?? ''
  const upperBase = baseName.toUpperCase()
  if (!relPath || SKIP_VAULT_META_FILES.has(upperBase) || upperBase.startsWith('_')) return []

  const content = typeof doc.content === 'string' ? doc.content : ''
  if (!content.trim()) return []

  const category = classifyVaultPath(relPath)
  const sourcePage = baseName.replace(/\.md$/i, '') || 'page'
  const rawSeeds = []
  const seen = new Set()

  const pushSeed = (raw) => {
    if (rawSeeds.length >= MAX_SEEDS_PER_DOC) return
    let text = unquote(raw)
      .replace(/^\*\*([^*]+)\*\*\s*[:：]?\s*/, '$1: ')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim()
    if (!text || text.length < 3) return
    // 跳过 markdown 表格分隔符、纯链接与未填充的模板占位符
    if (/^[-|: ]+$/.test(text) || /^https?:\/\/\S+$/i.test(text)) return
    if (/\[YYYY-MM-DD|<phase>|<文件列表>|<操作>/i.test(text)) return
    const key = text.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    const label = compactText(redactSensitiveIdentifiers(text), MAX_LABEL_LEN)
    const hash = fnv1a32(`${category}:${sourcePage}:${text}`).toString(36)
    rawSeeds.push({
      id: `seed-${category}-${hash}`,
      category,
      sourcePage,
      label,
      text,
    })
  }

  // 1. 解析 YAML frontmatter 中的 `断言:` 列表
  let body = content
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (fmMatch) {
    body = content.slice(fmMatch[0].length)
    const fm = fmMatch[1]
    const assertIdx = fm.search(/^断言\s*:/m)
    if (assertIdx >= 0) {
      const restLines = fm.slice(assertIdx).split(/\r?\n/).slice(1)
      let started = false
      for (const line of restLines) {
        if (/^\s*-\s+/.test(line)) {
          started = true
          pushSeed(line.replace(/^\s*-\s+/, ''))
        } else if (started || (/^[A-Za-z0-9_\-\u4e00-\u9fff]+\s*:/.test(line))) {
          break
        }
      }
    }
  }

  // 2. 解析正文 ## / ### 二三级标题下的关键条目（含 梗.md / 模式发现.md 等）
  let currentHeading = ''
  for (const line of body.split(/\r?\n/)) {
    const hMatch = line.match(/^#{2,3}\s+(.+)$/)
    if (hMatch) {
      currentHeading = compactText(hMatch[1], 40)
      continue
    }
    const bMatch = line.match(/^\s*[-*]\s+(.+)$/)
    if (bMatch) {
      const item = unquote(bMatch[1])
      if (!item || item.length < 3) continue
      const enriched = currentHeading && !item.startsWith(currentHeading)
        ? `${currentHeading} · ${item}`
        : item
      pushSeed(enriched)
    }
  }

  return rawSeeds
}

/**
 * 将一组 LLM Wiki 文档编译为确定性 D 维白盒种子流形基底（0 GPU / 0 外部依赖）。
 *
 * @param {Array<{path:string, content:string}>} documents
 * @param {object} [opts]
 * @param {number} [opts.dim=1024]
 * @param {number} [opts.maxSeeds=256]
 * @returns {object}
 */
export function compileSeedManifold(documents, opts = {}) {
  const dim = validDim(opts.dim ?? LATENT_DIM)
  const maxSeeds = Number.isInteger(opts.maxSeeds) && opts.maxSeeds > 0
    ? Math.min(1024, opts.maxSeeds)
    : DEFAULT_MAX_SEEDS
  const docs = Array.isArray(documents) ? documents : []

  const candidatesByCat = Object.fromEntries(SEED_CATEGORIES.map((c) => [c, []]))
  for (const doc of docs) {
    const docCat = classifyVaultPath(doc?.path ?? '')
    const docBucket = Object.hasOwn(candidatesByCat, docCat) ? docCat : 'other'
    if (candidatesByCat[docBucket].length >= maxSeeds) continue
    const parsed = parseWikiSeedDocument(doc)
    for (const s of parsed) {
      const bucket = Object.hasOwn(candidatesByCat, s.category) ? s.category : 'other'
      if (candidatesByCat[bucket].length >= maxSeeds) break
      const vector = hashTextToUnitVector(`${s.sourcePage} ${s.text}`, dim)
      if (isZeroVector(vector)) continue
      candidatesByCat[bucket].push({
        id: s.id,
        category: bucket,
        sourcePage: s.sourcePage,
        label: s.label,
        vector,
      })
    }
  }

  // 双层配额分配：
  // 1) 核心域（identity / relationship / insights / user / other）公平轮转，防单一大目录饿死核心锚点；
  // 2) projects 仅保留受限对比槽位（核心存在时最多 max(16, floor(maxSeeds / 8))），纯项目库全额兜底。
  const compiledSeeds = []
  const byCategory = Object.fromEntries(SEED_CATEGORIES.map((c) => [c, []]))
  const counts = Object.fromEntries(SEED_CATEGORIES.map((c) => [c, 0]))
  const cursors = Object.fromEntries(CORE_SEED_CATEGORIES.map((c) => [c, 0]))

  while (compiledSeeds.length < maxSeeds) {
    let picked = false
    for (const cat of CORE_SEED_CATEGORIES) {
      if (compiledSeeds.length >= maxSeeds) break
      const idx = cursors[cat]
      const list = candidatesByCat[cat]
      if (idx < list.length) {
        const item = list[idx]
        cursors[cat] = idx + 1
        compiledSeeds.push(item)
        byCategory[item.category].push({ vector: item.vector, weight: 1 })
        counts[item.category]++
        picked = true
      }
    }
    if (!picked) break
  }

  const remaining = maxSeeds - compiledSeeds.length
  const projectCandidates = candidatesByCat.projects
  if (remaining > 0 && projectCandidates.length > 0) {
    const projectCap = compiledSeeds.length > 0
      ? Math.min(remaining, Math.max(16, Math.floor(maxSeeds / 8)))
      : remaining
    for (let i = 0; i < projectCandidates.length && i < projectCap; i++) {
      const item = projectCandidates[i]
      compiledSeeds.push(item)
      byCategory.projects.push({ vector: item.vector, weight: 1 })
      counts.projects++
    }
  }

  const categoryCentroids = {}
  for (const cat of SEED_CATEGORIES) {
    const entries = byCategory[cat]
    categoryCentroids[cat] = entries.length ? blendUnitVectors(entries, dim) : zeroVector(dim)
  }

  // priorField 按核心类别质心加权，避免条数失衡与 projects 流水账拉偏静息人格先验
  const priorEntries = []
  for (const cat of CORE_SEED_CATEGORIES) {
    const centroid = categoryCentroids[cat]
    if (centroid && !isZeroVector(centroid)) {
      priorEntries.push({ vector: centroid, weight: PRIOR_CATEGORY_WEIGHTS[cat] ?? 0.4 })
    }
  }
  const priorField = priorEntries.length
    ? blendUnitVectors(priorEntries, dim)
    : (!isZeroVector(categoryCentroids.projects)
      ? blendUnitVectors([{ vector: categoryCentroids.projects, weight: 1 }], dim)
      : zeroVector(dim))

  return {
    version: SEED_MANIFOLD_VERSION,
    dim,
    seedCount: compiledSeeds.length,
    priorField,
    categoryCentroids,
    counts,
    seeds: compiledSeeds,
  }
}

/**
 * 将当轮语义场 / 输入向量投影到已编译的 Wiki 种子流形上，
 * 计算各类别几何对齐度，并点亮最契合的定性白盒种子（绝不向外暴露分数）。
 *
 * @param {number[]|ArrayBufferView} textVector
 * @param {object|null|undefined} seedManifold
 * @param {object} [opts]
 * @param {number} [opts.topK=4]
 * @param {number} [opts.minCos=0.06]
 * @returns {{
 *   hasManifold: boolean,
 *   priorAlignment: number,
 *   categoryAlignments: Record<string, number>,
 *   illuminatedSeeds: Array<{id:string, category:string, label:string}>,
 * }}
 */
export function projectTurnOntoSeeds(textVector, seedManifold, opts = {}) {
  const emptyAlignments = Object.fromEntries(SEED_CATEGORIES.map((c) => [c, 0]))
  if (
    !seedManifold ||
    typeof seedManifold !== 'object' ||
    !Number.isInteger(seedManifold.seedCount) ||
    seedManifold.seedCount <= 0 ||
    !Array.isArray(seedManifold.seeds) ||
    seedManifold.seeds.length === 0 ||
    !isVectorLike(textVector) ||
    textVector.length !== seedManifold.dim ||
    isZeroVector(textVector)
  ) {
    return {
      hasManifold: false,
      priorAlignment: 0,
      categoryAlignments: emptyAlignments,
      illuminatedSeeds: [],
    }
  }

  const topK = Number.isInteger(opts.topK) && opts.topK > 0 ? Math.min(8, opts.topK) : 4
  const rawMinCos = opts.minCos
  const minCos = rawMinCos != null && rawMinCos !== '' && typeof rawMinCos !== 'boolean' && Number.isFinite(Number(rawMinCos))
    ? Number(rawMinCos)
    : 0.06

  const priorAlignment = isVectorLike(seedManifold.priorField) && seedManifold.priorField.length === seedManifold.dim
    ? Math.max(-1, Math.min(1, cosineSimilarity(textVector, seedManifold.priorField)))
    : 0

  const categoryAlignments = {}
  for (const cat of SEED_CATEGORIES) {
    const cVec = seedManifold.categoryCentroids?.[cat]
    categoryAlignments[cat] = isVectorLike(cVec) && cVec.length === seedManifold.dim
      ? Math.max(-1, Math.min(1, cosineSimilarity(textVector, cVec)))
      : 0
  }

  const matches = []
  const seeds = seedManifold.seeds
  for (const s of seeds) {
    if (!s || typeof s !== 'object' || typeof s.label !== 'string' || !s.label.trim()) continue
    if (!isVectorLike(s.vector) || s.vector.length !== seedManifold.dim) continue
    const sim = cosineSimilarity(textVector, s.vector)
    if (sim >= minCos) matches.push({ seed: s, sim })
  }
  matches.sort((a, b) => b.sim - a.sim)

  const illuminatedSeeds = matches.slice(0, topK).map(({ seed }) => ({
    id: typeof seed.id === 'string' ? seed.id : '',
    category: typeof seed.category === 'string' && seed.category ? seed.category : 'other',
    label: seed.label.trim(),
  }))

  return {
    hasManifold: true,
    priorAlignment,
    categoryAlignments,
    illuminatedSeeds,
  }
}
