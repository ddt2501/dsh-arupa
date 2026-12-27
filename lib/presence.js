/**
 * 共在显影视图（PR-B）—— 将「此刻住相 · 5 天末那识演化 · 记忆温度带」
 * 整理为只读视图 `<stateDir>/views/presence.json` 与可分享的 Markdown「共在手记」。
 *
 * ## 哲学铁律（PHILOSOPHY.md）
 *   1. 相层不打分：住相与末那识六问只做存在映射与演化显影，绝不出现任何数值评分、好感度或 KPI。
 *   2. 记忆无删：温度带只呈现“核心钉住 / 鲜活活跃 / 正在淡出 / 已归档数量”，不露出内部原话隐私或绝对路径。
 *   3. 零工作区污染：视图只落 `<stateDir>/views/presence.json`，导出手记由用户主动触发。
 */

import {
  constants,
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  readFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { readSnapshotDigest } from './core/snapshot-digest.js'
import { SKIP_VAULT_META_FILES, redactSensitiveIdentifiers, projectManasSediment } from './latent/index.js'
import { resolveActiveWikiLayout } from './paths.js'

export const PRESENCE_VIEW_VERSION = 1
export const WIKI_VIEW_VERSION = 1
export const DEFAULT_MAX_CYCLES = 12

const WIKI_FOLDER_LABELS = Object.freeze({
  CORE: '静态核',
  '01-SELF': '自我',
  '02-BOND': '关系',
  '03-INSIGHTS': '洞察',
  '01-IDENTITY': '身份',
  '02-USER': '关于你',
  '03-RELATIONSHIP': '关系',
  '04-INSIGHTS': '洞察',
  '05-PROJECTS': '项目',
  ROOT: '概览',
})

/** 末那识六问固定序（对齐 lib/reflect/schema.js） */
export const MANAS_QUESTIONS = [
  { key: 'q1_本体', short: 'Q1', label: '本体' },
  { key: 'q2_此在', short: 'Q2', label: '此在' },
  { key: 'q3_共在', short: 'Q3', label: '共在' },
  { key: 'q4_时间性', short: 'Q4', label: '时间性' },
  { key: 'q5_边界', short: 'Q5', label: '边界' },
  { key: 'q6_意义', short: 'Q6', label: '意义' },
]

const DATE_JSON_RE = /^(\d{4}-\d{2}-\d{2})\.json$/
const V3_WIKI_SEED_DIRS = ['01-SELF', '02-BOND', '03-INSIGHTS']
const VAULT_SEED_DIRS = ['01-IDENTITY', '02-USER', '03-RELATIONSHIP', '04-INSIGHTS', '05-PROJECTS']
const ALL_SEED_DIRS = [...V3_WIKI_SEED_DIRS, ...VAULT_SEED_DIRS]

function trimTrailingIncompleteUtf8(buf) {
  let len = buf.length
  if (len === 0) return buf
  // 找到最后一个 UTF-8 字符起始字节并确认其完整；若不完整则丢弃尾部残字节
  let i = len - 1
  while (i >= 0 && i >= len - 4 && (buf[i] & 0xc0) === 0x80) i--
  if (i >= 0) {
    const lead = buf[i]
    let seqLen = 1
    if ((lead & 0x80) === 0) seqLen = 1
    else if ((lead & 0xe0) === 0xc0) seqLen = 2
    else if ((lead & 0xf0) === 0xe0) seqLen = 3
    else if ((lead & 0xf8) === 0xf0) seqLen = 4
    else return buf.subarray(0, i)
    if (i + seqLen > len) return buf.subarray(0, i)
  }
  return buf
}

function readUtf8Bounded(filePath, maxBytes) {
  const lst = lstatSync(filePath)
  if (!lst.isFile() || lst.isSymbolicLink() || lst.size <= 0 || lst.size > maxBytes * 4) {
    return ''
  }
  const flags = constants.O_RDONLY | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
  const fd = openSync(filePath, flags)
  try {
    const fst = fstatSync(fd)
    if (!fst.isFile() || fst.size <= 0 || fst.size > maxBytes * 4) return ''
    const cap = Math.min(fst.size, maxBytes)
    const buf = Buffer.allocUnsafe(cap)
    let offset = 0
    while (offset < cap) {
      const n = readSync(fd, buf, offset, cap - offset, offset)
      if (n <= 0) break
      offset += n
    }
    const truncated = offset >= maxBytes && fst.size > maxBytes
    const slice = truncated ? trimTrailingIncompleteUtf8(buf.subarray(0, offset)) : buf.subarray(0, offset)
    return stripBom(slice.toString('utf8'))
  } finally {
    closeSync(fd)
  }
}

/**
 * 只读扫描 LLM Wiki Vault（仅返回相对路径与有界文本，绝不跟随符号链接或泄露宿主路径）。
 *
 * @param {string|null|undefined} vaultDir
 * @param {object} [opts]
 * @param {number} [opts.maxFiles=48]
 * @param {number} [opts.maxBytesPerFile=32768]
 * @returns {Array<{path:string, content:string}>}
 */
/**
 * 计算 Vault 种子目录的轻量元数据指纹（仅 lstat/readdir，不读文件内容）。
 * 严格与 readVaultSeedDocs 的目录、后缀、跳过文件与符号链接规则对齐，
 * 供 refreshVault() 判断是否需要重读文件与重编 1024 维种子流形。
 */
export function computeVaultFingerprint(vaultDir, opts = {}) {
  const maxFiles = Number.isInteger(opts.maxFiles) && opts.maxFiles > 0 ? Math.min(128, opts.maxFiles) : 48
  if (!vaultDir || typeof vaultDir !== 'string' || !existsSync(vaultDir)) return 'missing'
  try {
    const rootStat = lstatSync(vaultDir)
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return 'invalid'
    const parts = []
    let count = 0
    const recordFile = (absPath, relPosix) => {
      if (count >= maxFiles) return
      if (!relPosix.toLowerCase().endsWith('.md')) return
      const upperBase = relPosix.split('/').pop()?.toUpperCase() ?? ''
      if (SKIP_VAULT_META_FILES.has(upperBase) || upperBase.startsWith('_')) return
      try {
        const st = lstatSync(absPath, { bigint: true })
        if (!st.isFile() || st.isSymbolicLink() || st.size === 0n) return
        parts.push(`${relPosix}\0${st.mtimeNs}\0${st.size}`)
        count++
      } catch { /* skip unreadable seed file */ }
    }
    const topEntries = readdirSync(vaultDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of topEntries) {
      if (count >= maxFiles) break
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      if (entry.isFile()) recordFile(join(vaultDir, entry.name), entry.name)
    }
    for (const sub of ALL_SEED_DIRS) {
      if (count >= maxFiles) break
      const subDir = join(vaultDir, sub)
      if (!existsSync(subDir)) continue
      const st = lstatSync(subDir)
      if (!st.isDirectory() || st.isSymbolicLink()) continue
      const files = readdirSync(subDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
      for (const f of files) {
        if (count >= maxFiles) break
        if (f.name.startsWith('.') || f.isSymbolicLink() || !f.isFile()) continue
        recordFile(join(subDir, f.name), `${sub}/${f.name}`)
      }
    }
    return parts.join('\n') || 'empty'
  } catch {
    return 'error'
  }
}

export function readVaultSeedDocs(vaultDir, opts = {}) {
  const maxFiles = Number.isInteger(opts.maxFiles) && opts.maxFiles > 0 ? Math.min(128, opts.maxFiles) : 48
  const maxBytes = Number.isInteger(opts.maxBytesPerFile) && opts.maxBytesPerFile > 0
    ? Math.min(131072, opts.maxBytesPerFile)
    : 32768
  if (!vaultDir || typeof vaultDir !== 'string' || !existsSync(vaultDir)) return []

  const docs = []
  try {
    const rootStat = lstatSync(vaultDir)
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return []

    const collectFile = (absPath, relPosix) => {
      if (docs.length >= maxFiles) return
      if (!relPosix.toLowerCase().endsWith('.md')) return
      const upperBase = relPosix.split('/').pop()?.toUpperCase() ?? ''
      if (SKIP_VAULT_META_FILES.has(upperBase) || upperBase.startsWith('_')) return
      try {
        const content = readUtf8Bounded(absPath, maxBytes)
        if (content.trim()) docs.push({ path: relPosix, content })
      } catch { /* skip unreadable seed file */ }
    }

    const topEntries = readdirSync(vaultDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of topEntries) {
      if (docs.length >= maxFiles) break
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      if (entry.isFile()) collectFile(join(vaultDir, entry.name), entry.name)
    }
    for (const sub of ALL_SEED_DIRS) {
      if (docs.length >= maxFiles) break
      const subDir = join(vaultDir, sub)
      if (!existsSync(subDir)) continue
      const st = lstatSync(subDir)
      if (!st.isDirectory() || st.isSymbolicLink()) continue
      const files = readdirSync(subDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
      for (const f of files) {
        if (docs.length >= maxFiles) break
        if (f.name.startsWith('.') || f.isSymbolicLink() || !f.isFile()) continue
        collectFile(join(subDir, f.name), `${sub}/${f.name}`)
      }
    }
  } catch {
    return docs
  }
  return docs
}

function resolveCoreMdPath(paths = {}) {
  if (typeof paths?.coreMd === 'string' && paths.coreMd) return paths.coreMd
  if (typeof paths?.identity === 'string' && paths.identity) return join(paths.identity, 'CORE.md')
  if (typeof paths?.dataRoot === 'string' && paths.dataRoot) return join(paths.dataRoot, 'IDENTITY', 'CORE.md')
  return ''
}

function wikiFolderMeta(relPosix) {
  if (relPosix === 'IDENTITY/CORE.md') return { folder: 'CORE', folderLabel: WIKI_FOLDER_LABELS.CORE }
  const slash = relPosix.indexOf('/')
  const folder = slash > 0 ? relPosix.slice(0, slash) : 'ROOT'
  return { folder, folderLabel: WIKI_FOLDER_LABELS[folder] ?? folder }
}

function extractWikiTitle(content, relPosix) {
  if (relPosix === 'IDENTITY/CORE.md') return '静态关系核 (CORE)'
  const lines = String(content ?? '').split(/\r?\n/)
  for (const line of lines) {
    const m = /^\s*#\s+(.+?)\s*$/.exec(line)
    if (m && m[1]) return oneLine(m[1], 80)
  }
  const base = relPosix.split('/').pop() ?? relPosix
  return oneLine(base.replace(/\.md$/i, ''), 80) || base
}

function extractWikiExcerpt(content) {
  const lines = String(content ?? '').split(/\r?\n/)
  for (const raw of lines) {
    const s = raw.trim()
    if (!s || /^#+\s/.test(s) || /^---+$/.test(s) || /^```/.test(s)) continue
    return oneLine(s.replace(/^[>*\-+]\s+/, '').replace(/`/g, ''), 120)
  }
  return ''
}

const TRAILING_PARTIAL_SECRET_RE = /(?:sk-|ghp_|github_pat_|xox[baprs]-|AKIA|AIza|(?:cli|ou|oc|om|on|app)_)[A-Za-z0-9_-]*$/i

function isRegularNonSymlinkDir(dirPath) {
  try {
    if (!dirPath || !existsSync(dirPath)) return false
    const st = lstatSync(dirPath)
    return st.isDirectory() && !st.isSymbolicLink()
  } catch {
    return false
  }
}

function trimUtf16Safe(str, maxChars) {
  if (str.length <= maxChars) return str
  let end = maxChars
  if (end > 0) {
    const code = str.charCodeAt(end - 1)
    if (code >= 0xd800 && code <= 0xdbff) end -= 1
  }
  return str.slice(0, end)
}

function readWikiDocBounded(absPath, maxBytes) {
  const lst = lstatSync(absPath)
  if (!lst.isFile() || lst.isSymbolicLink() || lst.size <= 0) return null
  const flags = constants.O_RDONLY
    | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
    | (typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0)
  const fd = openSync(absPath, flags)
  try {
    const fst = fstatSync(fd)
    if (!fst.isFile() || fst.size <= 0) return null
    if (lst.ino && fst.ino && (fst.dev !== lst.dev || fst.ino !== lst.ino)) return null
    // 预读 256B 安全窗口：防止密钥/平台 ID 恰好跨在 maxBytes 截断线上被截短后绕过脱敏正则
    const lookahead = fst.size > maxBytes ? 256 : 0
    const cap = Math.min(fst.size, maxBytes + lookahead)
    const buf = Buffer.allocUnsafe(cap)
    let offset = 0
    while (offset < cap) {
      const n = readSync(fd, buf, offset, cap - offset, offset)
      if (n <= 0) break
      offset += n
    }
    const truncated = fst.size > maxBytes
    const slice = offset < fst.size ? trimTrailingIncompleteUtf8(buf.subarray(0, offset)) : buf.subarray(0, offset)
    // 先剥控制字符再脱敏，防止嵌入 \x00 等控制字节拆散密钥/路径绕过正则
    let cleaned = stripBom(slice.toString('utf8'))
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    cleaned = redactSensitiveIdentifiers(cleaned)
    if (truncated) {
      cleaned = cleaned.replace(TRAILING_PARTIAL_SECRET_RE, '')
      // 截回到 maxBytes UTF-8 安全字符预算
      while (Buffer.byteLength(cleaned, 'utf8') > maxBytes && cleaned.length > 0) {
        cleaned = trimUtf16Safe(cleaned, Math.max(0, cleaned.length - 1))
      }
      cleaned = cleaned.replace(TRAILING_PARTIAL_SECRET_RE, '')
    }
    cleaned = cleaned.trim()
    if (!cleaned) return null
    return {
      content: cleaned,
      truncated,
      updatedAt: fst.mtime instanceof Date && Number.isFinite(fst.mtime.getTime())
        ? fst.mtime.toISOString()
        : null,
    }
  } finally {
    closeSync(fd)
  }
}

/**
 * 计算白盒 Wiki 浏览视图指纹（CORE.md + VAULT 元数据，零内容读取、跳过符号链接及其父目录符号链接）。
 *
 * @param {object} [paths]
 * @returns {string}
 */
export function computeWikiViewFingerprint(paths = {}) {
  const layout = resolveActiveWikiLayout(paths)
  const vaultFp = computeVaultFingerprint(layout.rootDir)
  const corePath = resolveCoreMdPath(paths)
  let coreFp = 'missing'
  if (corePath && isRegularNonSymlinkDir(dirname(corePath)) && existsSync(corePath)) {
    try {
      const st = lstatSync(corePath, { bigint: true })
      if (st.isFile() && !st.isSymbolicLink() && st.size > 0n) {
        coreFp = `${st.mtimeNs}\0${st.size}`
      } else if (st.isSymbolicLink()) {
        coreFp = 'symlink'
      }
    } catch {
      coreFp = 'error'
    }
  }
  return `${layout.layout}\n${coreFp}\n---\n${vaultFp}`
}

/**
 * 构建白盒 Wiki 只读浏览视图（写往 `<stateDir>/views/wiki.json`）。
 * 严格防符号链接穿越（含父目录）、先去控制符后脱敏并防截断线密钥残片泄漏、严格预算截断、零评分。
 *
 * @param {object} [paths]
 * @param {object} [opts]
 * @param {number} [opts.now]
 * @param {number} [opts.maxFiles=48]
 * @param {number} [opts.maxBytesPerFile=12288]
 * @param {number} [opts.maxTotalChars=256000]
 * @returns {object}
 */
export function buildWikiView(paths = {}, opts = {}) {
  const now = opts.now ?? Date.now()
  const maxFiles = Number.isInteger(opts.maxFiles) && opts.maxFiles > 0 ? Math.min(64, opts.maxFiles) : 48
  const maxBytesPerFile = Number.isInteger(opts.maxBytesPerFile) && opts.maxBytesPerFile > 0
    ? Math.min(32768, opts.maxBytesPerFile)
    : 12288
  const maxTotalChars = Number.isInteger(opts.maxTotalChars) && opts.maxTotalChars > 0
    ? Math.min(512000, opts.maxTotalChars)
    : 256000

  const docs = []
  let totalChars = 0
  let budgetTruncated = false

  const tryPushDoc = (absPath, relPosix) => {
    if (docs.length >= maxFiles || totalChars >= maxTotalChars) {
      budgetTruncated = true
      return
    }
    try {
      const read = readWikiDocBounded(absPath, maxBytesPerFile)
      if (!read) return
      let content = read.content
      let truncated = read.truncated
      if (truncated) budgetTruncated = true
      const remaining = maxTotalChars - totalChars
      if (content.length > remaining) {
        content = trimUtf16Safe(content, remaining)
        truncated = true
        budgetTruncated = true
      }
      totalChars += content.length
      const { folder, folderLabel } = wikiFolderMeta(relPosix)
      docs.push({
        path: relPosix,
        folder,
        folderLabel,
        title: extractWikiTitle(content, relPosix),
        updatedAt: read.updatedAt,
        excerpt: extractWikiExcerpt(content),
        content,
        truncated,
      })
    } catch { /* skip unreadable wiki file */ }
  }

  // 1) 静态关系核（IDENTITY/CORE.md）置顶，严检父目录非符号链接
  const corePath = resolveCoreMdPath(paths)
  if (corePath && isRegularNonSymlinkDir(dirname(corePath)) && existsSync(corePath)) {
    tryPushDoc(corePath, 'IDENTITY/CORE.md')
  }

  // 2) 白盒知识库（V3 WIKI/ 三域优先，缺失时回退 V2 VAULT/ 五类目录），跳过符号链接、点文件、索引/元数据
  const activeLayout = resolveActiveWikiLayout(paths)
  const vaultDir = activeLayout.rootDir
  if (vaultDir && typeof vaultDir === 'string' && isRegularNonSymlinkDir(vaultDir)) {
    try {
      const shouldInclude = (name) => {
        if (!name || name.startsWith('.') || !name.toLowerCase().endsWith('.md')) return false
        const upper = name.toUpperCase()
        return !SKIP_VAULT_META_FILES.has(upper) && !upper.startsWith('_')
      }
      const topEntries = readdirSync(vaultDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
      for (const entry of topEntries) {
        if (entry.isSymbolicLink() || !entry.isFile() || !shouldInclude(entry.name)) continue
        tryPushDoc(join(vaultDir, entry.name), entry.name)
      }
      for (const sub of activeLayout.dirs) {
        const subDir = join(vaultDir, sub)
        if (!isRegularNonSymlinkDir(subDir)) continue
        const files = readdirSync(subDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
        for (const f of files) {
          if (f.isSymbolicLink() || !f.isFile() || !shouldInclude(f.name)) continue
          tryPushDoc(join(subDir, f.name), `${sub}/${f.name}`)
        }
      }
    } catch { /* ignore unreadable vault */ }
  }

  const folderOrder = ['CORE', ...activeLayout.dirs, 'ROOT']
  const counts = new Map()
  for (const d of docs) counts.set(d.folder, (counts.get(d.folder) ?? 0) + 1)
  const folders = []
  for (const id of folderOrder) {
    if (counts.has(id)) {
      folders.push({ id, label: WIKI_FOLDER_LABELS[id] ?? id, count: counts.get(id) })
      counts.delete(id)
    }
  }
  for (const [id, count] of counts) {
    folders.push({ id, label: WIKI_FOLDER_LABELS[id] ?? id, count })
  }

  return {
    version: WIKI_VIEW_VERSION,
    layout: activeLayout.layout,
    generatedAt: new Date(now).toISOString(),
    docCount: docs.length,
    totalChars,
    budgetTruncated,
    folders,
    docs,
  }
}

function stripBom(s) {
  return s && s.charCodeAt(0) === 0xfeff ? s.slice(1) : s
}

function cleanText(raw, maxLen = 600) {
  const s = typeof raw === 'string'
    ? redactSensitiveIdentifiers(raw).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim()
    : ''
  if (!s) return ''
  return s.length > maxLen ? `${s.slice(0, maxLen)}…` : s
}

function sanitizeMemoryTemperature(mt) {
  if (!mt || typeof mt !== 'object' || Array.isArray(mt)) return null
  const mapBand = (arr) => (Array.isArray(arr) ? arr : []).map((item) => {
    if (!item || typeof item !== 'object') return item
    return {
      ...item,
      subject: oneLine(item.subject ?? '', 120),
      predicate: oneLine(item.predicate ?? '', 120),
      object: oneLine(item.object ?? '', 240),
    }
  })
  return {
    ...mt,
    bands: mt.bands && typeof mt.bands === 'object'
      ? {
          pinned: mapBand(mt.bands.pinned),
          active: mapBand(mt.bands.active),
          fading: mapBand(mt.bands.fading),
        }
      : mt.bands,
  }
}

function oneLine(raw, maxLen = 240) {
  return cleanText(raw, maxLen).replace(/\s*\r?\n+\s*/g, ' ').trim()
}

/**
 * 读取并整理最近 N 份 5-day Manas 周期 JSON（新→旧排序）。
 * 不依赖文件完整、不因单份损坏抛错，也不附带任何评分字段。
 *
 * @param {string|null|undefined} manasDir
 * @param {object} [opts]
 * @param {number} [opts.maxCycles=12]
 * @returns {Array<{date:string, evolutionAnchor:string, totalObservation:string, questions:Array<{key:string, short:string, label:string, text:string}>}>}
 */
export function readManasCycles(manasDir, opts = {}) {
  const maxCycles = Number.isInteger(opts.maxCycles) && opts.maxCycles > 0 ? opts.maxCycles : DEFAULT_MAX_CYCLES
  if (!manasDir || typeof manasDir !== 'string' || !existsSync(manasDir)) return []

  let names = []
  try {
    names = readdirSync(manasDir)
      .filter((f) => DATE_JSON_RE.test(f))
      .sort()
      .reverse()
  } catch {
    return []
  }

  const cycles = []
  for (const name of names) {
    if (cycles.length >= maxCycles) break
    const date = name.slice(0, 10)
    try {
      const parsed = JSON.parse(stripBom(readFileSync(join(manasDir, name), 'utf8')))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue
      const nested = parsed['六问'] && typeof parsed['六问'] === 'object'
        ? parsed['六问']
        : (parsed.questions && typeof parsed.questions === 'object' ? parsed.questions : {})
      const questions = []
      for (const q of MANAS_QUESTIONS) {
        const text = cleanText(nested[q.key] ?? parsed[q.key], 600)
        if (text) questions.push({ key: q.key, short: q.short, label: q.label, text })
      }
      const evolutionAnchor = oneLine(parsed.evolution_anchor ?? parsed.evolutionAnchor ?? '', 300)
      const totalObservation = cleanText(parsed.total_observation ?? parsed.totalObservation ?? '', 320)
      if (!questions.length && !evolutionAnchor && !totalObservation) continue
      cycles.push({
        date,
        evolutionAnchor,
        totalObservation,
        questions,
      })
    } catch {
      // 坏 JSON 静默跳过，不中断其余周期显影
    }
  }
  return cycles
}

const MAX_LATENT_CYCLE_BYTES = 256 * 1024

function readJsonFileStrictBounded(filePath, maxBytes = MAX_LATENT_CYCLE_BYTES) {
  const lst = lstatSync(filePath)
  if (!lst.isFile() || lst.isSymbolicLink() || lst.size <= 0 || lst.size > maxBytes) {
    return null
  }
  const flags = constants.O_RDONLY | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
  const fd = openSync(filePath, flags)
  try {
    const fst = fstatSync(fd)
    if (!fst.isFile() || fst.size <= 0 || fst.size > maxBytes) return null
    const buf = Buffer.allocUnsafe(fst.size)
    let offset = 0
    while (offset < fst.size) {
      const n = readSync(fd, buf, offset, fst.size - offset, offset)
      if (n <= 0) break
      offset += n
    }
    if (offset !== fst.size) return null
    const parsed = JSON.parse(stripBom(buf.subarray(0, offset).toString('utf8')))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } finally {
    closeSync(fd)
  }
}

/**
 * 读取并单向投影最近 N 份 5-day 无相几何沉淀 JSON（manas-latent/YYYY-MM-DD.json，新→旧排序）。
 * 严格只读、防符号链接/超限文件、坏记录不污染前序比较、零 LLM、零打分、零向量、零路径。
 *
 * @param {string|null|undefined} manasLatentDir
 * @param {object} [opts]
 * @param {number} [opts.maxCycles=12]
 * @returns {Array<{date:string, source:'latent', evolutionAnchor:string, totalObservation:string, questions:Array<{key:string, short:string, label:string, text:string}>}>}
 */
export function readLatentManasCycles(manasLatentDir, opts = {}) {
  const maxCycles = Number.isInteger(opts.maxCycles) && opts.maxCycles > 0 ? opts.maxCycles : DEFAULT_MAX_CYCLES
  if (!manasLatentDir || typeof manasLatentDir !== 'string') return []
  try {
    const dirStat = lstatSync(manasLatentDir)
    if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) return []
  } catch {
    return []
  }

  let names = []
  try {
    names = readdirSync(manasLatentDir)
      .filter((f) => DATE_JSON_RE.test(f))
      .sort()
      .reverse()
  } catch {
    return []
  }

  // 先严格验证并去重（保留有效记录），避免坏记录污染 prevSedimentRecord 或挤占 maxCycles
  const byDate = new Map()
  for (const name of names) {
    if (byDate.size >= maxCycles + 1) break
    const fileDate = name.slice(0, 10)
    try {
      const parsed = readJsonFileStrictBounded(join(manasLatentDir, name))
      if (!parsed) continue
      const declaredDate = typeof parsed.cycleDate === 'string' ? parsed.cycleDate.trim() : ''
      if (declaredDate && declaredDate !== fileDate) continue
      const candidate = { ...parsed, cycleDate: fileDate }
      // 先通过 projectManasSediment 校验（日期合法性 + 6 维数值姿态向量完整），坏记录不入队
      if (!projectManasSediment(candidate)) continue
      if (!byDate.has(fileDate)) byDate.set(fileDate, candidate)
    } catch {
      // 坏 JSON / 符号链接 / 权限问题静默跳过
    }
  }

  const parsedList = [...byDate.values()].sort((a, b) => String(b.cycleDate).localeCompare(String(a.cycleDate)))
  const cycles = []
  for (let i = 0; i < parsedList.length && cycles.length < maxCycles; i++) {
    const projected = projectManasSediment(parsedList[i], parsedList[i + 1] ?? null)
    if (projected) cycles.push(projected)
  }
  return cycles
}

/**
 * 构建共在显影只读视图对象（写往 `<stateDir>/views/presence.json`）。
 * 视图内容全脱敏，不包含任何磁盘路径或内部数值评分；
 * 记忆温度带由装配层/脚本经 `memory` facade 传入（避免域依赖回环）。
 * V3.0 A1a：优先读 `manas-latent/`（经 0-LLM 几何透镜单向反推），并只读合并历史 `manas/`（同日以 `manas-latent` 为准）。
 *
 * @param {object} [paths]
 * @param {object} [opts]
 * @returns {object}
 */
export function buildPresenceView(paths = {}, opts = {}) {
  const now = opts.now ?? Date.now()
  const assistantName = oneLine(opts.assistantName ?? '助手', 60) || '助手'
  const userName = oneLine(opts.userName ?? '用户', 60) || '用户'
  const maxCycles = Number.isInteger(opts.maxCycles) && opts.maxCycles > 0 ? opts.maxCycles : DEFAULT_MAX_CYCLES

  const manasLatentDir = opts.manasLatentDir
    ?? (paths?.manasData ? join(paths.manasData, 'manas-latent') : '')
  const latentCycles = readLatentManasCycles(manasLatentDir, { maxCycles })

  const latent = opts.latent && typeof opts.latent === 'object' ? opts.latent : null
  const suppressLegacyCurrent = opts.includeLegacyCurrent === false || Boolean(latent) || latentCycles.length > 0
  const digest = !suppressLegacyCurrent && paths?.snapshotLatest ? readSnapshotDigest(paths.snapshotLatest) : null
  const current = digest
    ? {
        dwelling: cleanText(digest.dwelling ?? '', 1000),
        anchor: oneLine(digest.anchor ?? '', 300),
        questions: Array.isArray(digest.questions)
          ? digest.questions.map((q) => ({
              key: String(q.key ?? ''),
              label: String(q.label ?? ''),
              text: cleanText(q.text ?? '', 600),
            }))
          : [],
      }
    : null

  const manasDir = opts.manasDir
    ?? (paths?.manasData ? join(paths.manasData, 'manas') : '')
  const legacyCycles = readManasCycles(manasDir, { maxCycles })

  // 合并双源：按 date 去重降序，同日期 manas-latent 优先且同源重复保留首条
  const byDate = new Map()
  for (const c of latentCycles) {
    if (c?.date && !byDate.has(c.date)) byDate.set(c.date, c)
  }
  for (const c of legacyCycles) {
    if (c?.date && !byDate.has(c.date)) byDate.set(c.date, c)
  }
  const cycles = [...byDate.values()]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, maxCycles)

  const memoryTemperature = opts.factMemoryEnabled === false
    ? null
    : sanitizeMemoryTemperature(opts.memoryTemperature ?? null)

  return {
    version: PRESENCE_VIEW_VERSION,
    generatedAt: new Date(now).toISOString(),
    assistantName,
    userName,
    current,
    cycles,
    memoryTemperature,
    latent,
  }
}

function formatBandLine(item) {
  const due = item.dueAt ? `（节点 ${oneLine(item.dueAt, 64)}）` : ''
  const stage = item.forgetStage > 0 ? ` · 淡出阶段 S${item.forgetStage}` : ''
  return `- ${oneLine(item.subject, 80)} · ${oneLine(item.predicate, 80)} = ${oneLine(item.object, 160)}${due} [${oneLine(item.type, 32)}${stage}]`
}

/**
 * 把共在显影视图渲染为纯净、可分享的 Markdown「共在手记」。
 *
 * @param {object} view - buildPresenceView 的输出
 * @returns {string}
 */
export function renderPresenceJournalMarkdown(view) {
  const v = view && typeof view === 'object' ? view : {}
  const assistant = oneLine(v.assistantName || '助手', 60) || '助手'
  const user = oneLine(v.userName || '用户', 60) || '用户'
  const dateTag = String(v.generatedAt ?? '').slice(0, 10) || 'unknown-date'

  const lines = [
    `# ${assistant} × ${user} · 共在手记`,
    '',
    `> 生成于 ${dateTag} · 仅记录存在显影与共同时间线索（相层不打分，不含私密对话原话与本机路径）`,
    '',
    '## 此刻住相',
    '',
  ]

  if (v.current && (v.current.dwelling || v.current.anchor || (v.current.questions?.length ?? 0) > 0)) {
    if (v.current.dwelling) {
      for (const l of cleanText(v.current.dwelling, 1000).split(/\r?\n/)) lines.push(`> ${l}`)
      lines.push('')
    }
    if (v.current.anchor) lines.push(`- 演化锚点：${oneLine(v.current.anchor, 300)}`)
    for (const q of v.current.questions ?? []) {
      lines.push(`- **${oneLine(q.key, 16)} ${oneLine(q.label, 32)}**：${oneLine(q.text, 600)}`)
    }
  } else if (v.latent && typeof v.latent === 'object' && v.latent.dwellingText) {
    if (v.latent.orientationSummary) lines.push(`> ${oneLine(v.latent.orientationSummary, 240)}`, '')
    lines.push(`> ${oneLine(v.latent.dwellingText, 600)}`)
    const seeds = Array.isArray(v.latent.illuminatedSeeds) ? v.latent.illuminatedSeeds : []
    if (seeds.length) {
      lines.push(`- 点亮种子：${seeds.map((s) => oneLine(s?.label, 120)).filter(Boolean).join(' / ')}`)
    }
  } else {
    lines.push('（尚未沉淀首个末那识周期总结，等待首个 reflect 周期完成后显影。）')
  }

  lines.push('', '## 末那识演化时间轴', '')
  const cycles = Array.isArray(v.cycles) ? v.cycles : []
  if (cycles.length) {
    for (const c of cycles) {
      if (c.date) lines.push(`### ${oneLine(c.date, 32)}`)
      if (c.evolutionAnchor) lines.push(`- 演化轨迹：${oneLine(c.evolutionAnchor, 300)}`)
      if (c.totalObservation) lines.push(`- 周期观察：${oneLine(c.totalObservation, 320)}`)
      for (const q of c.questions ?? []) {
        lines.push(`- **${oneLine(q.short, 16)} ${oneLine(q.label, 32)}**：${oneLine(q.text, 600)}`)
      }
      lines.push('')
    }
  } else {
    lines.push('（暂无已归档的 5 天周期记录。）', '')
  }

  lines.push('## 记忆温度带', '')
  const mt = v.memoryTemperature
  if (mt && mt.counts) {
    lines.push(
      `当前共有 ${mt.totalCurrent} 条非作废记忆：核心钉住 ${mt.counts.pinned} · 鲜活活跃 ${mt.counts.active} · 正在淡出 ${mt.counts.fading} · 已归档 ${mt.counts.archived}。`,
      '',
    )
    const sections = [
      ['核心钉住（长期锚点）', mt.bands?.pinned ?? []],
      ['鲜活活跃（近期常被想起）', mt.bands?.active ?? []],
      ['正在淡出（临近休眠）', mt.bands?.fading ?? []],
    ]
    for (const [title, items] of sections) {
      if (!items.length) continue
      lines.push(`### ${title}`)
      for (const item of items) lines.push(formatBandLine(item))
      lines.push('')
    }
  } else {
    lines.push('（未连接事实记忆库或尚未启用 SQLite 事实记忆。）', '')
  }

  return lines.join('\n').trimEnd() + '\n'
}
