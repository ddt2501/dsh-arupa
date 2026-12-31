/**
 * 一句话起念（Persona Genesis · V2.1 Step 2）：
 *   单向因果链：用户输入一句话 →（可选一次性轻量 LLM / 零 LLM 规则兜底）→
 *     1) 写入极简客观关系核 `IDENTITY/CORE.md`（≤ 200 字，零情绪散文）；
 *     2) 写入 2–4 条人类可读白盒 Wiki 种子（`VAULT/<category>/seed-<slug>.md`，带 YAML `断言:`）；
 *     3) 由调用方触发 `compileSeedManifold()` 确定性编译 1024D 先验向量并初始化星云环。
 *
 * 安全护栏（复用 persona-generate.js 三条原则）：
 *   - 绝不静默覆盖无 GENERATED_MARK 的手写文件（仅在 force=true 时先留 .bak-<ts> 备份）；
 *   - 存量 foreign 人格默认跳过，不打扰老用户；
 *   - 文件名严格净化，禁止路径穿越（`..` / `/` / `\`）；
 *   - 所有落盘断言经 redactSensitiveIdentifiers 脱敏，并剔除情绪/意识状态描述散文。
 */

import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync, realpathSync, rmSync, unlinkSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { GENERATED_MARK, isGeneratedFileContent } from './persona-generate.js'
import { redactSensitiveIdentifiers, deriveTemperamentPrior, rollTemperamentSeed } from './latent/index.js'
import { writeFileAtomicSync } from './statefile.js'

export const ALLOWED_GENESIS_CATEGORIES = Object.freeze([
  '01-IDENTITY',
  '02-USER',
  '03-RELATIONSHIP',
  '04-INSIGHTS',
  '05-PROJECTS',
])

const ALLOWED_CAT_SET = new Set(ALLOWED_GENESIS_CATEGORIES)
const MAX_CORE_RELATION_CHARS = 80
const MAX_CORE_BOUNDARIES = 2
const MAX_CORE_BOUNDARY_CHARS = 60
const MAX_CORE_BODY_CHARS = 200
const MAX_WIKI_SEEDS = 4
const MAX_ASSERTIONS_PER_SEED = 4
const MAX_ASSERTION_CHARS = 100
const DEFAULT_LLM_TIMEOUT_MS = 15_000

// 严格剔除意识/心境/情绪散文与评分词汇，保持 CORE 与种子纯客观
const MOOD_PROSE_RE = /(?:你此刻|你内心|感到温柔|感到孤单|渴望陪伴|温柔体贴|温柔又|克制又|情绪值|好感度|评分|得分|\d+\s*分(?!钟))/g

function cleanText(raw, maxLen) {
  if (typeof raw !== 'string') return ''
  const s = redactSensitiveIdentifiers(raw)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(MOOD_PROSE_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!s) return ''
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s
}

function slugifyTitle(title, fallbackIndex) {
  const raw = String(title ?? '')
    .toLowerCase()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\.+/g, '-')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '')
  return raw || `item-${fallbackIndex}`
}

function isManagedFile(filePath) {
  try {
    if (!existsSync(filePath)) return true
    return isGeneratedFileContent(readFileSync(filePath, 'utf8'))
  } catch {
    return false
  }
}

function backupFile(filePath, nowMs) {
  const stamp = new Date(nowMs).toISOString().replace(/[:.]/g, '-').slice(0, 23)
  const bak = `${filePath}.bak-${stamp}`
  copyFileSync(filePath, bak)
  return bak
}

function safeWriteManaged(filePath, content, { rootDir, force, nowMs, generated, backups, protectedFiles }) {
  const absRoot = resolve(rootDir)
  const absFile = resolve(filePath)
  if (!absFile.startsWith(absRoot + sep)) return false
  try {
    const realRoot = existsSync(absRoot) ? realpathSync(absRoot) : absRoot
    const statOf = (p) => { try { return lstatSync(p, { throwIfNoEntry: false }) } catch { return null } }
    // 检查目标本身是否为符号链接（含悬空软链：existsSync 会误判为 false 而穿透写出）
    const targetStat = statOf(absFile)
    if (targetStat?.isSymbolicLink()) return false
    // 沿祖先向上检查每一级是否存在悬空或越界符号链接
    let ancestor = dirname(absFile)
    while (true) {
      const aStat = statOf(ancestor)
      if (aStat) {
        if (aStat.isSymbolicLink()) {
          const realAncestor = existsSync(ancestor) ? realpathSync(ancestor) : null
          if (!realAncestor || (realAncestor !== realRoot && !realAncestor.startsWith(realRoot + sep))) return false
        } else {
          const realAncestor = realpathSync(ancestor)
          if (realAncestor !== realRoot && !realAncestor.startsWith(realRoot + sep)) return false
          break
        }
      }
      const next = dirname(ancestor)
      if (next === ancestor) break
      ancestor = next
    }
    if (targetStat) {
      const realFile = realpathSync(absFile)
      if (!realFile.startsWith(realRoot + sep)) return false
    }
  } catch {
    return false
  }
  const rel = relative(absRoot, absFile).replaceAll('\\', '/')

  const existed = existsSync(absFile)
  if (existed) {
    const managed = isManagedFile(absFile)
    if (!managed && !force) {
      protectedFiles.push(rel)
      return false
    }
    if (!managed && force) {
      backups.push(relative(absRoot, backupFile(absFile, nowMs)).replaceAll('\\', '/'))
    }
  }
  mkdirSync(dirname(absFile), { recursive: true })
  writeFileSync(absFile, content, 'utf8')
  generated.push(rel)
  return true
}

function normalizePayload(raw, fallbackPersona = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const assistantName = cleanText(raw.core?.assistantName ?? fallbackPersona.assistantName ?? '助手', 32) || '助手'
  const userName = cleanText(raw.core?.userName ?? fallbackPersona.userName ?? '用户', 32) || '用户'
  const relationAnchor = cleanText(raw.core?.relationAnchor ?? '', MAX_CORE_RELATION_CHARS)

  const hardBoundaries = []
  if (Array.isArray(raw.core?.hardBoundaries)) {
    for (const item of raw.core.hardBoundaries) {
      const t = cleanText(item, MAX_CORE_BOUNDARY_CHARS)
      if (t && !hardBoundaries.includes(t)) hardBoundaries.push(t)
      if (hardBoundaries.length >= MAX_CORE_BOUNDARIES) break
    }
  }

  const wikiSeeds = []
  if (Array.isArray(raw.wikiSeeds)) {
    for (let i = 0; i < raw.wikiSeeds.length; i++) {
      const s = raw.wikiSeeds[i]
      if (!s || typeof s !== 'object' || Array.isArray(s)) continue
      const category = typeof s.category === 'string' && ALLOWED_CAT_SET.has(s.category.trim().toUpperCase())
        ? s.category.trim().toUpperCase()
        : null
      if (!category) continue
      const title = cleanText(s.title ?? '', 40)
      const assertions = []
      if (Array.isArray(s.assertions)) {
        for (const a of s.assertions) {
          const ca = cleanText(a, MAX_ASSERTION_CHARS)
          if (ca && !assertions.includes(ca)) assertions.push(ca)
          if (assertions.length >= MAX_ASSERTIONS_PER_SEED) break
        }
      }
      if (!assertions.length) continue
      wikiSeeds.push({
        category,
        title: title || `seed-${i + 1}`,
        assertions,
      })
      if (wikiSeeds.length >= MAX_WIKI_SEEDS) break
    }
  }

  if (!relationAnchor && !hardBoundaries.length && !wikiSeeds.length) return null
  return {
    core: { assistantName, userName, relationAnchor, hardBoundaries },
    wikiSeeds,
  }
}

/** 构造给一次性轻量 LLM 使用的严格 JSON 拆解提示词 */
export function buildGenesisPrompt(persona = {}) {
  const assistantName = cleanText(persona.assistantName ?? '助手', 32) || '助手'
  const userName = cleanText(persona.userName ?? '用户', 32) || '用户'
  const seedLine = cleanText(persona.selfDescription ?? '', 300)
  const tone = cleanText(persona.tone ?? '', 120)
  const traits = Array.isArray(persona.coreTraits) ? persona.coreTraits.map((x) => cleanText(x, 60)).filter(Boolean) : []
  const taboos = Array.isArray(persona.taboos) ? persona.taboos.map((x) => cleanText(x, 60)).filter(Boolean) : []
  return [
    '请把下面这段人格初始化描述拆解为严格 JSON（不要输出任何解释或代码块以外的文字）。',
    '规则：只写客观身份、称呼、关系定位、可验证硬边界与事实断言；禁止写情绪/心境/意识状态散文或打分。',
    '输出 Schema：',
    '{"core":{"assistantName":"...","userName":"...","relationAnchor":"<=80字客观定位","hardBoundaries":["<=60字硬边界，最多2条"]},"wikiSeeds":[{"category":"01-IDENTITY|02-USER|03-RELATIONSHIP|04-INSIGHTS|05-PROJECTS","title":"短标题","assertions":["客观断言，1-4条"]}]}',
    `assistantName: ${assistantName}`,
    `userName: ${userName}`,
    seedLine ? `selfDescription: ${seedLine}` : '',
    tone ? `tone: ${tone}` : '',
    traits.length ? `coreTraits: ${traits.join('、')}` : '',
    taboos.length ? `taboos: ${taboos.join('、')}` : '',
  ].filter(Boolean).join('\n')
}

/** 解析并净化 LLM 返回的 JSON（支持去除 ```json 围栏；非法则返回 null） */
export function parseGenesisResponse(rawText, fallbackPersona = {}) {
  if (typeof rawText !== 'string' || !rawText.trim()) return null
  const stripped = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  let parsed = null
  try {
    parsed = JSON.parse(stripped)
  } catch {
    const start = stripped.indexOf('{')
    const end = stripped.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    try { parsed = JSON.parse(stripped.slice(start, end + 1)) } catch { return null }
  }
  return normalizePayload(parsed, fallbackPersona)
}

/** 零 LLM 规则兜底生成器（断网、未配置模型或超时时使用） */
export function buildGenesisFallback(persona = {}) {
  const assistantName = cleanText(persona.assistantName ?? '助手', 32) || '助手'
  const userName = cleanText(persona.userName ?? '用户', 32) || '用户'
  const selfDesc = cleanText(persona.selfDescription ?? '', MAX_CORE_RELATION_CHARS)
  const tone = cleanText(persona.tone ?? '', MAX_ASSERTION_CHARS)
  const traits = Array.isArray(persona.coreTraits)
    ? persona.coreTraits.map((x) => cleanText(x, 60)).filter(Boolean).slice(0, MAX_ASSERTIONS_PER_SEED)
    : []
  const taboos = Array.isArray(persona.taboos)
    ? persona.taboos.map((x) => cleanText(x, MAX_CORE_BOUNDARY_CHARS)).filter(Boolean).slice(0, MAX_CORE_BOUNDARIES)
    : []

  const relationAnchor = selfDesc || `与${userName}长期协作的伙伴${assistantName}`
  const wikiSeeds = []

  const identityAssertions = [
    ...(tone ? [`表达风格：${tone}`] : []),
    ...traits.map((t) => `行为特征：${t}`),
  ].slice(0, MAX_ASSERTIONS_PER_SEED)
  if (identityAssertions.length) {
    wikiSeeds.push({
      category: '01-IDENTITY',
      title: '表达与协作方式',
      assertions: identityAssertions,
    })
  }

  const relAssertions = [
    `对用户的固定称呼为${userName}`,
    ...(selfDesc ? [selfDesc] : []),
  ].slice(0, MAX_ASSERTIONS_PER_SEED)
  wikiSeeds.push({
    category: '03-RELATIONSHIP',
    title: '关系定位与共识',
    assertions: relAssertions,
  })

  return {
    core: {
      assistantName,
      userName,
      relationAnchor,
      hardBoundaries: taboos,
    },
    wikiSeeds: wikiSeeds.slice(0, MAX_WIKI_SEEDS),
  }
}

function renderCoreMarkdown(core) {
  const bodyLines = []
  if (core.relationAnchor) bodyLines.push(`关系定位：${core.relationAnchor}。`)
  for (const b of core.hardBoundaries) bodyLines.push(`硬边界：${b}。`)
  const body = bodyLines.join('\n').trim().slice(0, MAX_CORE_BODY_CHARS)
  return `${GENERATED_MARK}\n# CORE\n\n${body}\n`
}

function renderWikiSeedMarkdown(seed) {
  const yamlAssertions = seed.assertions
    .map((a) => `  - ${JSON.stringify(a)}`)
    .join('\n')
  const bullets = seed.assertions.map((a) => `- ${a}`).join('\n')
  // YAML frontmatter 必须严格位于文件首行 `---`，GENERATED_MARK 放正文区以便 parseWikiSeedDocument 正确解析
  return `---\n标题: ${JSON.stringify(seed.title)}\n类别: ${seed.category}\n断言:\n${yamlAssertions}\n---\n\n${GENERATED_MARK}\n\n# ${seed.title}\n\n${bullets}\n`
}

/**
 * 将已净化的 genesis payload 安全写入 `IDENTITY/CORE.md` 与 `VAULT/<category>/seed-*.md`。
 */
export function applyGenesisToWorkspace(paths, persona = {}, payload = null, opts = {}) {
  const generated = []
  const backups = []
  const protectedFiles = []
  const kind = opts.kind ?? 'new'
  const force = opts.force === true
  const nowMs = Number.isFinite(opts.now) ? opts.now : Date.now()

  if (kind === 'foreign' && !force) {
    return { skipped: 'foreign-persona', generated, backups, protectedFiles, coreWritten: false, wikiSeedCount: 0 }
  }
  const dataRoot = paths?.dataRoot
  if (!dataRoot) {
    return { skipped: 'missing-data-root', generated, backups, protectedFiles, coreWritten: false, wikiSeedCount: 0 }
  }

  const normalized = normalizePayload(payload ?? buildGenesisFallback(persona), persona)
  if (!normalized) {
    return { skipped: 'empty-payload', generated, backups, protectedFiles, coreWritten: false, wikiSeedCount: 0 }
  }

  const idDir = paths.identity ?? join(dataRoot, 'IDENTITY')
  const vaultDir = paths.vault ?? join(dataRoot, 'VAULT')

  const coreWritten = (normalized.core.relationAnchor || normalized.core.hardBoundaries.length)
    ? safeWriteManaged(
        join(idDir, 'CORE.md'),
        renderCoreMarkdown(normalized.core),
        { rootDir: dataRoot, force, nowMs, generated, backups, protectedFiles },
      )
    : false

  let wikiSeedCount = 0
  const usedNames = new Set()
  for (let i = 0; i < normalized.wikiSeeds.length; i++) {
    const seed = normalized.wikiSeeds[i]
    let slug = slugifyTitle(seed.title, i + 1)
    let fileKey = `${seed.category}/${slug}`
    if (usedNames.has(fileKey)) {
      slug = `${slug}-${i + 1}`
      fileKey = `${seed.category}/${slug}`
    }
    usedNames.add(fileKey)
    const ok = safeWriteManaged(
      join(vaultDir, seed.category, `seed-${slug}.md`),
      renderWikiSeedMarkdown(seed),
      { rootDir: dataRoot, force, nowMs, generated, backups, protectedFiles },
    )
    if (ok) wikiSeedCount++
  }

  const ok = (coreWritten || wikiSeedCount > 0)
  if (ok && paths?.state) {
    try {
      lockPersonaRoll(paths, { reason: 'genesis-applied', nowMs })
    } catch { /* non-fatal lock marker */ }
  }
  return { generated, backups, protectedFiles, coreWritten, wikiSeedCount, payload: normalized }
}

/**
 * 异步「一句话起念」入口：优先尝试一次性轻量 LLM 拆解，失败/超时/无模型自动降级零 LLM 规则兜底。
 */
export async function runPersonaGenesis(paths, persona = {}, opts = {}) {
  let payload = null
  let source = 'fallback'
  if (typeof opts.callLlm === 'function') {
    const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_LLM_TIMEOUT_MS
    const prompt = buildGenesisPrompt(persona)
    let timer = null
    try {
      const raw = await Promise.race([
        Promise.resolve(opts.callLlm(prompt)),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('genesis-llm-timeout')), timeoutMs)
          timer.unref?.()
        }),
      ])
      const parsed = parseGenesisResponse(typeof raw === 'string' ? raw : String(raw?.text ?? ''), persona)
      if (parsed) {
        payload = parsed
        source = 'llm'
      }
    } catch {
      payload = null
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
  if (!payload) payload = buildGenesisFallback(persona)
  const result = applyGenesisToWorkspace(paths, persona, payload, opts)
  if (!result.skipped && result.wikiSeedCount > 0) {
    try { opts.onVaultUpdated?.(result) } catch { /* ignore */ }
  }
  return { ...result, source }
}

/**
 * V2.2：从初始人设锚点确定性编译热力学先验（T0 与 gamma0，0 LLM / 0 GPU）。
 */
export function deriveGenesisTemperament(persona = {}) {
  return deriveTemperamentPrior(persona)
}

export const PERSONA_ROLL_LOCK_FILE = 'persona-roll-lock.json'
export const FACTORY_RESET_CHALLENGE_FILE = 'factory-reset-challenge.json'
const FACTORY_RESET_TTL_MS = 120_000

const V3_WIKI_DIRS_LOCAL = ['01-SELF', '02-BOND', '03-INSIGHTS']
const V2_VAULT_DIRS_LOCAL = ['01-IDENTITY', '02-USER', '03-RELATIONSHIP', '04-INSIGHTS', '05-PROJECTS']

function lstatSafe(p) {
  try {
    return lstatSync(p, { throwIfNoEntry: false }) ?? null
  } catch {
    return null
  }
}

function isInsideDir(rootDir, targetPath) {
  const rel = relative(resolve(rootDir), resolve(targetPath))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel))
}

function verifyNoSymlinkEscape(rootDir, targetPath, { allowMissingLeaf = true } = {}) {
  if (!rootDir || !targetPath) return false
  const absRoot = resolve(rootDir)
  const absTarget = resolve(targetPath)
  if (!isInsideDir(absRoot, absTarget)) return false
  let realRoot
  try {
    realRoot = existsSync(absRoot) ? realpathSync(absRoot) : absRoot
  } catch {
    return false
  }
  const targetStat = lstatSafe(absTarget)
  if (targetStat?.isSymbolicLink()) return false
  if (!targetStat && !allowMissingLeaf) return false

  let cur = dirname(absTarget)
  while (true) {
    const st = lstatSafe(cur)
    if (st) {
      if (st.isSymbolicLink()) return false
      try {
        const realCur = realpathSync(cur)
        if (!isInsideDir(realRoot, realCur)) return false
      } catch {
        return false
      }
      if (resolve(cur) === absRoot) break
    }
    const parent = dirname(cur)
    if (parent === cur) break
    if (!isInsideDir(absRoot, parent)) break
    cur = parent
  }
  if (targetStat) {
    try {
      const realTarget = realpathSync(absTarget)
      if (!isInsideDir(realRoot, realTarget)) return false
    } catch {
      return false
    }
  }
  return true
}

function hasRealNonEmptyFile(rootDir, filePath) {
  if (!rootDir || !filePath) return false
  if (!verifyNoSymlinkEscape(rootDir, filePath, { allowMissingLeaf: false })) return false
  const st = lstatSafe(filePath)
  if (!st || !st.isFile() || st.isSymbolicLink()) return false
  try {
    return readFileSync(filePath, 'utf8').trim().length > 0
  } catch {
    return false
  }
}

function listMarkdownFilesInTree(rootDir, baseDir, subdirs = []) {
  const out = []
  const seen = new Set()
  if (!rootDir || !baseDir) return out
  if (!verifyNoSymlinkEscape(rootDir, baseDir, { allowMissingLeaf: false })) return out
  const scanDir = (dirPath, depth = 0) => {
    if (depth > 4) return
    const st = lstatSafe(dirPath)
    if (!st || !st.isDirectory() || st.isSymbolicLink()) return
    let entries = []
    try { entries = readdirSync(dirPath, { withFileTypes: true }) } catch { return }
    for (const ent of entries) {
      if (ent.name.startsWith('.') || ent.name.toUpperCase() === 'SNAPSHOTS') continue
      const full = join(dirPath, ent.name)
      const fst = lstatSafe(full)
      if (!fst || fst.isSymbolicLink()) continue
      if (fst.isDirectory()) {
        if (verifyNoSymlinkEscape(rootDir, full, { allowMissingLeaf: false })) {
          scanDir(full, depth + 1)
        }
      } else if (fst.isFile() && ent.name.toLowerCase().endsWith('.md')) {
        if (verifyNoSymlinkEscape(rootDir, full, { allowMissingLeaf: false })) {
          const absFull = resolve(full)
          if (!seen.has(absFull)) {
            seen.add(absFull)
            out.push(full)
          }
        }
      }
    }
  }
  scanDir(baseDir, 0)
  for (const sub of subdirs) {
    scanDir(join(baseDir, sub), 0)
  }
  return out
}

/**
 * V4 Contract 4：判断工作区是否已进入「ROLL 锁定」态（存在任意有效人设或显式保存锁定标记）。
 */
export function isPersonaRollLocked(paths = {}) {
  const dataRoot = paths?.dataRoot
  if (!dataRoot) return { locked: false, reason: null }
  const stateDir = paths?.state ?? join(dataRoot, 'RUNTIME', 'state')
  const lockPath = join(stateDir, PERSONA_ROLL_LOCK_FILE)
  if (verifyNoSymlinkEscape(dataRoot, lockPath, { allowMissingLeaf: false })) {
    const st = lstatSafe(lockPath)
    if (st && st.isFile() && !st.isSymbolicLink()) {
      try {
        const parsed = JSON.parse(readFileSync(lockPath, 'utf8'))
        if (parsed && parsed.locked === true) {
          return { locked: true, reason: typeof parsed.reason === 'string' ? parsed.reason : 'persona-roll-locked' }
        }
      } catch { /* ignore malformed lock marker */ }
    }
  }
  const idDir = paths?.identity ?? join(dataRoot, 'IDENTITY')
  for (const fname of ['CORE.md', 'SOUL.md', 'USER.md']) {
    if (hasRealNonEmptyFile(dataRoot, join(idDir, fname))) {
      return { locked: true, reason: `existing:${fname}` }
    }
  }
  const wikiDir = paths?.wiki ?? join(dataRoot, 'WIKI')
  const wikiDocs = listMarkdownFilesInTree(dataRoot, wikiDir, V3_WIKI_DIRS_LOCAL)
  if (wikiDocs.length > 0) return { locked: true, reason: 'existing:WIKI' }
  const vaultDir = paths?.vault ?? join(dataRoot, 'VAULT')
  const vaultDocs = listMarkdownFilesInTree(dataRoot, vaultDir, V2_VAULT_DIRS_LOCAL)
  if (vaultDocs.length > 0) return { locked: true, reason: 'existing:VAULT' }
  return { locked: false, reason: null }
}

/**
 * 写入人设 ROLL 锁定标记（原子写盘 + symlink 拒绝）。
 */
export function lockPersonaRoll(paths = {}, { reason = 'persona-saved', archetypeId = null, seedHex = null, T0 = null, gamma0 = null, nowMs = Date.now() } = {}) {
  const dataRoot = paths?.dataRoot
  if (!dataRoot) return { locked: false, reason: 'missing-data-root' }
  const stateDir = paths?.state ?? join(dataRoot, 'RUNTIME', 'state')
  const lockPath = join(stateDir, PERSONA_ROLL_LOCK_FILE)
  if (!verifyNoSymlinkEscape(dataRoot, lockPath, { allowMissingLeaf: true })) {
    return { locked: false, code: 'SYMLINK_REJECTED', reason: 'symlink-escape' }
  }
  const record = {
    version: 1,
    locked: true,
    reason: String(reason || 'persona-saved').slice(0, 64),
    ...(archetypeId ? { archetypeId: String(archetypeId).slice(0, 64) } : {}),
    ...(seedHex ? { seedHex: String(seedHex).slice(0, 16) } : {}),
    ...(Number.isFinite(T0) ? { T0 } : {}),
    ...(Number.isFinite(gamma0) ? { gamma0 } : {}),
    lockedAt: new Date(Number.isFinite(nowMs) ? nowMs : Date.now()).toISOString(),
  }
  writeFileAtomicSync(lockPath, JSON.stringify(record, null, 2) + '\n')
  return { locked: true, path: lockPath, record }
}

/**
 * V4 Contract 4：随机底色种子 ROLL（预览或应用；已有生效人设或锁定后硬拒绝）。
 */
export function rollPersonaSeedForWorkspace(paths = {}, {
  seed,
  apply = false,
  assistantName = '无相',
  userName = '用户',
  nowMs = Date.now(),
} = {}) {
  const lock = isPersonaRollLocked(paths)
  if (lock.locked) {
    return {
      ok: false,
      locked: true,
      code: 'PERSONA_ROLL_LOCKED',
      reason: lock.reason,
      error: '当前已存在生效人设或已保存锁定；如需重新 ROLL，请先在系统与诊断执行二次确认的“恢复出厂人设”。',
    }
  }
  const resolvedSeed = seed !== undefined && seed !== null && String(seed).trim() !== ''
    ? seed
    : randomBytes(4).readUInt32LE(0)
  const rolled = rollTemperamentSeed(resolvedSeed)
  if (apply !== true) {
    return { ok: true, applied: false, locked: false, rolled }
  }
  if (!paths?.dataRoot) {
    return { ok: false, code: 'INVALID_ARGS', error: '缺少工作区 dataRoot，无法写入人设' }
  }
  const aName = cleanText(assistantName, 24) || '无相'
  const uName = cleanText(userName, 24) || '用户'
  const personaInput = {
    assistantName: aName,
    userName: uName,
    relationAnchor: `${aName}以「${rolled.title}」底色与${uName}自然对话协作`,
    tone: rolled.suggestedTone,
    traits: rolled.suggestedTraits,
    selfDescription: rolled.previewDescription,
  }
  const genesis = applyGenesisToWorkspace(paths, personaInput, null, { force: false, now: nowMs })
  if (genesis.skipped) {
    return { ok: false, applied: false, code: 'INVALID_ARGS', error: `应用随机底色失败: ${genesis.skipped}`, genesis }
  }
  const lockRes = lockPersonaRoll(paths, {
    reason: 'roll-applied',
    archetypeId: rolled.archetypeId,
    seedHex: rolled.seedHex,
    T0: rolled.T0,
    gamma0: rolled.gamma0,
    nowMs,
  })
  if (!lockRes.locked) {
    return { ok: false, applied: false, code: lockRes.code || 'INTERNAL_ERROR', error: '写入 ROLL 锁定状态失败' }
  }
  return { ok: true, applied: true, locked: true, rolled, genesis }
}

/**
 * V4 Contract 4：二次确认「恢复出厂人设」。
 *   - Phase 1（无 confirmToken）：在 <paths.state>/factory-reset-challenge.json 写入 SHA-256 挑战（120s TTL），返回 confirmToken。
 *   - Phase 2（带 confirmToken）：单次消耗校验（timingSafeEqual），备份人设与潜态文件至 IDENTITY/SNAPSHOTS/factory-reset-<stamp>/ 后清空活跃底色与潜态轨迹；绝不删除 memory.db。
 */
export function resetFactoryPersona(paths = {}, { confirmToken = '', nowMs = Date.now() } = {}) {
  const dataRoot = paths?.dataRoot
  if (!dataRoot) {
    return { ok: false, code: 'INVALID_ARGS', error: '缺少工作区 dataRoot' }
  }
  const stateDir = paths?.state ?? join(dataRoot, 'RUNTIME', 'state')
  const challengePath = join(stateDir, FACTORY_RESET_CHALLENGE_FILE)
  if (!verifyNoSymlinkEscape(dataRoot, stateDir, { allowMissingLeaf: true })
      || !verifyNoSymlinkEscape(dataRoot, challengePath, { allowMissingLeaf: true })) {
    return { ok: false, code: 'SYMLINK_REJECTED', error: '路径包含非法符号链接或越界，已拒绝恢复出厂人设。' }
  }

  const ts = Number.isFinite(nowMs) ? nowMs : Date.now()
  const tokenStr = typeof confirmToken === 'string' ? confirmToken.trim() : ''
  if (!tokenStr) {
    const rawToken = randomBytes(16).toString('hex')
    const tokenSha256 = createHash('sha256').update(rawToken, 'utf8').digest('hex')
    const expiresAt = ts + FACTORY_RESET_TTL_MS
    writeFileAtomicSync(challengePath, JSON.stringify({
      version: 1,
      tokenSha256,
      issuedAt: ts,
      expiresAt,
    }, null, 2) + '\n')
    return {
      ok: false,
      step: 'confirm_required',
      code: 'CONFIRMATION_REQUIRED',
      confirmToken: rawToken,
      expiresAt,
      warning: '将备份并清空当前人设（IDENTITY/WIKI/VAULT）与潜态养成轨迹，恢复可重新 ROLL 的出厂空白底色；SQLite 事实记忆库 memory.db 不会删除。请在 120 秒内携带 confirmToken 二次确认。',
    }
  }

  const challengeStat = lstatSafe(challengePath)
  if (!challengeStat || !challengeStat.isFile() || challengeStat.isSymbolicLink()) {
    return { ok: false, code: 'CONFIRMATION_INVALID', error: '未找到有效的二次确认挑战令牌，请重新发起恢复出厂人设。' }
  }
  let challenge = null
  try {
    challenge = JSON.parse(readFileSync(challengePath, 'utf8'))
  } catch {
    challenge = null
  } finally {
    try { unlinkSync(challengePath) } catch { /* single-use consume */ }
  }
  if (!challenge || typeof challenge.tokenSha256 !== 'string' || !Number.isFinite(challenge.expiresAt)) {
    return { ok: false, code: 'CONFIRMATION_INVALID', error: '二次确认挑战已损坏，请重新发起恢复出厂人设。' }
  }
  if (ts > challenge.expiresAt) {
    return { ok: false, code: 'CONFIRMATION_EXPIRED', error: '二次确认令牌已过期（超过 120 秒），请重新发起。' }
  }
  const incomingBuf = Buffer.from(createHash('sha256').update(tokenStr, 'utf8').digest('hex'), 'utf8')
  const expectedBuf = Buffer.from(challenge.tokenSha256, 'utf8')
  if (incomingBuf.length !== expectedBuf.length || !timingSafeEqual(incomingBuf, expectedBuf)) {
    return { ok: false, code: 'CONFIRMATION_INVALID', error: '二次确认令牌不匹配，请重新发起恢复出厂人设。' }
  }

  const idDir = paths?.identity ?? join(dataRoot, 'IDENTITY')
  const wikiDir = paths?.wiki ?? join(dataRoot, 'WIKI')
  const vaultDir = paths?.vault ?? join(dataRoot, 'VAULT')
  const snapLatest = paths?.snapshotLatest ?? join(dataRoot, 'SNAPSHOT_LATEST.md')
  const stamp = `${new Date(ts).toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${randomBytes(3).toString('hex')}`
  const backupDir = join(idDir, 'SNAPSHOTS', `factory-reset-${stamp}`)

  const targets = [
    join(idDir, 'CORE.md'),
    join(idDir, 'SOUL.md'),
    join(idDir, 'USER.md'),
    join(idDir, '.arupa-origin.json'),
    ...listMarkdownFilesInTree(dataRoot, wikiDir, V3_WIKI_DIRS_LOCAL),
    ...listMarkdownFilesInTree(dataRoot, vaultDir, V2_VAULT_DIRS_LOCAL),
    snapLatest,
    join(stateDir, 'latent-state.json'),
    join(stateDir, 'latent-state.json.v1.bak'),
    join(stateDir, 'latent-cycle-samples.json'),
    join(stateDir, 'latent-events.ndjson'),
    join(stateDir, 'latent-obsession.json'),
    join(stateDir, 'latent-self-utterances.json'),
    join(stateDir, 'latent-v4-disposition.json'),
    join(stateDir, 'latent-metric.json'),
    join(stateDir, 'latent-bridge.json'),
    join(stateDir, 'views', 'latent-shadow.json'),
    join(stateDir, PERSONA_ROLL_LOCK_FILE),
  ]

  const snapshotsRoot = resolve(join(idDir, 'SNAPSHOTS'))
  const existingTargets = []
  for (const tp of targets) {
    const absTp = resolve(tp)
    if (isInsideDir(snapshotsRoot, absTp)) continue
    const st = lstatSafe(absTp)
    if (!st) continue
    if (st.isSymbolicLink() || !verifyNoSymlinkEscape(dataRoot, absTp, { allowMissingLeaf: false })) {
      return { ok: false, code: 'SYMLINK_REJECTED', error: '目标文件存在非法符号链接或越界，已中止恢复出厂人设。' }
    }
    if (st.isFile()) existingTargets.push(absTp)
  }

  if (existingTargets.length > 0) {
    if (!verifyNoSymlinkEscape(dataRoot, backupDir, { allowMissingLeaf: true })) {
      return { ok: false, code: 'SYMLINK_REJECTED', error: '备份目录存在非法符号链接，已中止。' }
    }
    for (const srcFile of existingTargets) {
      const rel = relative(resolve(dataRoot), srcFile)
      if (!rel || rel.startsWith('..') || isAbsolute(rel)) continue
      const dstFile = join(backupDir, rel)
      mkdirSync(dirname(dstFile), { recursive: true })
      copyFileSync(srcFile, dstFile)
    }
  }

  let clearedCount = 0
  for (const srcFile of existingTargets) {
    try {
      rmSync(srcFile, { force: true })
      clearedCount += 1
    } catch { /* ignore individual unlink errors */ }
  }

  return {
    ok: true,
    reset: true,
    backupDir: existingTargets.length > 0 ? backupDir : null,
    clearedCount,
    rollLocked: false,
  }
}
