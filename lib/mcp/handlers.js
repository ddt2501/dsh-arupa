/**
 * Arupa 3.0 MCP 共享处理器（Tools / Resources / Prompts）。
 *
 * 原则：
 *   1. 零外部依赖、零 DSH/Cordis/`agent-utils.js` 依赖（仅消费 `memory/core.js` 与 `ports/core.js`）；
 *   2. 全链路逐段 `lstatSync` + `realpathSync` 包含校验与 `O_NOFOLLOW` + inode 匹配，阻断祖先 symlink/NTFS junction 与 WAL 边车穿透；
 *   3. 事实读每次现开只读 SQLite 连接（天然免疫 WAL stale），用完即关；
 *   4. `memory_remember` / `memory_revise` 强制非空原话 `quote` 与 `source_ref` provenance，绝不物理删除；
 *   5. `TurnGatePort` 默认 fail-closed：非授权角色硬拒私人读、`arupa_observe`、敏感 health 字段与一切写入；
 *   6. `arupa_observe` 严格单向只读（Tier 0 几何 0 LLM；Tier 1 随笔阅后即散，绝不落盘修改状态机）；
 *   7. 所有返回与错误严格脱敏，绝不泄漏宿主机路径、原话、原始向量或内部打分；
 *   8. SQLite 损坏或缺失时无损降级为 `degraded: true`，绝不炸毁宿主进程。
 */

import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path'
import { resolvePaths, resolveActiveWikiLayout } from '../paths.js'
import { buildWikiView, readLatentManasCycles, readVaultSeedDocs } from '../presence.js'
import {
  LATENT_DIM,
  isZeroVector,
  LatentMemoryRetriever,
  MAX_BRIDGE_DOCS,
  compileTermRiBridge,
  quantizeField1Bit,
  compileSeedManifold,
  createInitialLatentState,
  sanitizeLatentState,
  projectLatentSnapshot,
  projectManasSediment,
  renderCollapseProse,
  redactSensitiveIdentifiers,
} from '../latent/index.js'
import {
  openMemoryStore,
  recallMemoriesDualTower,
  FACT_TYPES,
  normalizeDueAt,
} from '../memory/core.js'
import {
  createTurnGate,
  resolveTurnContext,
  assertOwnerTurn,
  assertMemoryReadAllowed,
  assertMemoryWriteAllowed,
  createPragmaticEncoderPort,
} from '../ports/core.js'
import { arupaTurnStep, withArupaWriterLock } from '../agy/index.js'
import {
  ackSleepConsolidation,
  rollbackHeartbeatTrigger,
  commitProactiveSpeak,
  evaluateHeartbeatTick,
  getProactiveStatusView,
  recordObsessionClue,
  writeSafeWikiNote,
} from '../proactive/core.js'
import {
  DASHBOARD_RESOURCE_URI,
  DASHBOARD_MIME_TYPE,
  renderDashboardHtml,
  buildDashboardViewModel,
  handleUiAction,
  readRuntimeUiConfig,
} from '../ui/index.js'
import { MCP_PROTOCOL_VERSION } from './security.js'

const MAX_CORE_BYTES = 4096
const MAX_STATE_BYTES = 512 * 1024
const READ_LOOKAHEAD_BYTES = 256
const MAX_FACT_TEXT_CHARS = 2000
const VALID_REVISE_ACTIONS = new Set(['supersede', 'archive', 'pin', 'unpin'])
const SQLITE_SIDECARS = ['-wal', '-shm', '-journal']
const DASHBOARD_RESOURCE_META = {
  ui: {
    prefersBorder: false,
    permissions: {
      clipboardWrite: {},
    },
  },
}

const SAFE_ERROR_CODES = new Set([
  'PERMISSION_DENIED',
  'PROVENANCE_REQUIRED',
  'INVALID_ARGS',
  'MEMORY_UNAVAILABLE',
  'NOT_FOUND',
  'ALREADY_SUPERSEDED',
  'HANDWRITTEN_PROTECTED',
  'V2_VAULT_NEEDS_MIGRATION',
  'LLM_UNAVAILABLE',
  'TOOL_NOT_FOUND',
  'RESOURCE_NOT_FOUND',
  'PROMPT_NOT_FOUND',
  'SYMLINK_REJECTED',
  'PATH_ESCAPE',
  'ARUPA_LOCK_TIMEOUT',
  'CONFIRMATION_REQUIRED',
  'CONFIRMATION_INVALID',
  'CONFIRMATION_EXPIRED',
  'PERSONA_ROLL_LOCKED',
])

function lstatOrNull(p) {
  try {
    return lstatSync(p)
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return null
    throw err
  }
}

function isStrictlyInside(parentDir, childPath) {
  const rel = relative(resolve(parentDir), resolve(childPath))
  return Boolean(rel && rel !== '.' && rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel))
}

function isEqualOrInside(parentDir, childPath) {
  const rel = relative(resolve(parentDir), resolve(childPath))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel))
}

/**
 * 检查 `rootDir` 本身（若存在）及从 `rootDir` 到 `targetPath` 的每一个中间目录和叶子节点：
 * 严禁任何符号链接 / NTFS junction 与 `realpathSync` 越界逃逸。
 */
function assertNoSymlinkChainAndContained(rootDir, targetPath, { allowMissingLeaf = false, expectDir = false } = {}) {
  if (!rootDir || !targetPath) return { ok: false, reason: 'missing-path', stat: null }
  const absRoot = resolve(rootDir)
  const absTarget = resolve(targetPath)
  if (!isEqualOrInside(absRoot, absTarget)) return { ok: false, reason: 'PATH_ESCAPE', stat: null }

  // Walk rootDir ancestors too (catches symlinked dataRoot)
  const parsedRoot = parsePath(absRoot)
  const rootSegs = absRoot.slice(parsedRoot.root.length).split(/[\\/]+/).filter(Boolean)
  let curRoot = parsedRoot.root
  for (const seg of rootSegs) {
    curRoot = join(curRoot, seg)
    const rst = lstatOrNull(curRoot)
    if (!rst) return { ok: false, reason: 'missing', stat: null }
    if (rst.isSymbolicLink()) return { ok: false, reason: 'SYMLINK_REJECTED', stat: null }
  }
  const realRoot = realpathSync(absRoot)

  const rel = relative(absRoot, absTarget)
  if (!rel) {
    const st = lstatOrNull(absRoot)
    return st && st.isDirectory() ? { ok: true, stat: st } : { ok: false, reason: 'missing', stat: null }
  }
  const segs = rel.split(/[\\/]+/).filter(Boolean)
  let cur = absRoot
  for (let i = 0; i < segs.length; i++) {
    const isLeaf = i === segs.length - 1
    cur = join(cur, segs[i])
    const st = lstatOrNull(cur)
    if (!st) {
      if (isLeaf && allowMissingLeaf) return { ok: true, stat: null, missingLeaf: true }
      if (allowMissingLeaf && !isLeaf) return { ok: true, stat: null, missingLeaf: true }
      return { ok: false, reason: 'missing', stat: null }
    }
    if (st.isSymbolicLink()) return { ok: false, reason: 'SYMLINK_REJECTED', stat: null }
    if (!isLeaf && !st.isDirectory()) return { ok: false, reason: 'not-directory', stat: null }
    if (isLeaf && expectDir && !st.isDirectory()) return { ok: false, reason: 'not-directory', stat: null }
    if (isLeaf && !expectDir && !st.isFile()) return { ok: false, reason: 'not-file', stat: null }
    const realCur = realpathSync(cur)
    if (!isStrictlyInside(realRoot, realCur)) return { ok: false, reason: 'PATH_ESCAPE', stat: null }
  }
  return { ok: true, stat: lstatOrNull(absTarget) }
}

function checkSqliteSidecars(dbPath) {
  for (const ext of SQLITE_SIDECARS) {
    const sidePath = `${dbPath}${ext}`
    const st = lstatOrNull(sidePath)
    if (!st) continue
    if (st.isSymbolicLink() || !st.isFile()) return false
  }
  return true
}

function hasAnySqliteSidecar(dbPath) {
  for (const ext of SQLITE_SIDECARS) {
    if (lstatOrNull(`${dbPath}${ext}`)) return true
  }
  return false
}

function inspectReadonlyMemoryStore(dbPath, dataRoot) {
  if (!dbPath || !dataRoot) return { status: 'unavailable', store: null }
  const check = assertNoSymlinkChainAndContained(dataRoot, dbPath, { allowMissingLeaf: true, expectDir: false })
  if (!check.ok) return { status: 'unavailable', store: null }
  if (!checkSqliteSidecars(dbPath)) return { status: 'unavailable', store: null }
  if (check.missingLeaf) {
    if (hasAnySqliteSidecar(dbPath)) return { status: 'unavailable', store: null }
    return { status: 'empty-clean', store: null }
  }
  if (!check.stat) return { status: 'unavailable', store: null }
  try {
    const store = openMemoryStore(dbPath, { readonly: true })
    return store ? { status: 'open', store } : { status: 'unavailable', store: null }
  } catch {
    return { status: 'unavailable', store: null }
  }
}

function openFreshReadonly(dbPath, dataRoot) {
  const res = inspectReadonlyMemoryStore(dbPath, dataRoot)
  return res.status === 'open' ? res.store : null
}

function openWritableStore(dbPath, dataRoot) {
  if (!dbPath || !dataRoot) return null
  const check = assertNoSymlinkChainAndContained(dataRoot, dbPath, { allowMissingLeaf: true, expectDir: false })
  if (!check.ok) return null
  if (!checkSqliteSidecars(dbPath)) return null
  try {
    return openMemoryStore(dbPath)
  } catch {
    return null
  }
}

function closeQuietly(store) {
  if (!store) return
  try { store.close() } catch { /* ignore */ }
}

function readUtf8NoFollowBounded(rootDir, filePath, maxBytes) {
  const check = assertNoSymlinkChainAndContained(rootDir, filePath, { allowMissingLeaf: false, expectDir: false })
  if (!check.ok) {
    if (check.reason === 'SYMLINK_REJECTED' || check.reason === 'PATH_ESCAPE') {
      const err = new Error(check.reason)
      err.code = check.reason
      throw err
    }
    return null
  }
  const lst = check.stat
  if (!lst || lst.size <= 0) return null
  const flags = constants.O_RDONLY
    | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
    | (typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0)
  const fd = openSync(filePath, flags)
  try {
    const fst = fstatSync(fd)
    if (!fst.isFile() || fst.size <= 0) return null
    if (lst.ino && fst.ino && (fst.dev !== lst.dev || fst.ino !== lst.ino)) return null
    const readCap = Math.min(fst.size, maxBytes + READ_LOOKAHEAD_BYTES)
    const buf = Buffer.allocUnsafe(readCap)
    let offset = 0
    while (offset < readCap) {
      const n = readSync(fd, buf, offset, readCap - offset, offset)
      if (n <= 0) break
      offset += n
    }
    return { text: buf.subarray(0, offset).toString('utf8'), truncated: fst.size > maxBytes }
  } finally {
    closeSync(fd)
  }
}

function readSafeCoreMarkdown(paths) {
  const corePath = paths?.coreMd || (paths?.identity ? join(paths.identity, 'CORE.md') : '')
  if (!corePath || !paths?.dataRoot) return ''
  const res = readUtf8NoFollowBounded(paths.dataRoot, corePath, MAX_CORE_BYTES)
  if (!res) return ''
  const redacted = redactSensitiveIdentifiers(res.text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')).trim()
  return res.truncated && redacted.length > MAX_CORE_BYTES
    ? `${redacted.slice(0, MAX_CORE_BYTES)}…`
    : redacted
}

function readLatentStateReadonly(paths) {
  const stateFile = paths?.state ? join(paths.state, 'latent-state.json') : ''
  if (!stateFile || !paths?.dataRoot) return createInitialLatentState()
  try {
    const res = readUtf8NoFollowBounded(paths.dataRoot, stateFile, MAX_STATE_BYTES)
    if (!res || res.truncated) return createInitialLatentState()
    const raw = JSON.parse(res.text.replace(/^\uFEFF/, ''))
    // LatentEngine persists envelope `{ version, updatedAt, state: { ... }, prevPosture }`
    const inner = (raw && typeof raw === 'object' && !Array.isArray(raw) && raw.state && typeof raw.state === 'object' && !Array.isArray(raw.state))
      ? raw.state
      : raw
    return sanitizeLatentState(inner)
  } catch (err) {
    if (err?.code === 'SYMLINK_REJECTED' || err?.code === 'PATH_ESCAPE') throw err
    return createInitialLatentState()
  }
}

function safeWikiRoot(paths) {
  if (!paths?.dataRoot) return ''
  const active = resolveActiveWikiLayout(paths)
  if (!active.rootDir) return ''
  const check = assertNoSymlinkChainAndContained(paths.dataRoot, active.rootDir, { allowMissingLeaf: false, expectDir: true })
  return check.ok ? active.rootDir : ''
}

function safeManasLatentDir(paths) {
  if (!paths?.dataRoot || !paths?.manasData) return null
  const dir = join(paths.manasData, 'manas-latent')
  const check = assertNoSymlinkChainAndContained(paths.dataRoot, dir, { allowMissingLeaf: false, expectDir: true })
  return check.ok ? dir : null
}

function loadSeedManifoldReadonly(paths) {
  const rootDir = safeWikiRoot(paths)
  if (!rootDir) return compileSeedManifold([])
  try {
    return compileSeedManifold(readVaultSeedDocs(rootDir))
  } catch {
    return compileSeedManifold([])
  }
}

function buildReadonlyM3Retriever(paths, store) {
  try {
    const uiCfg = readRuntimeUiConfig(paths)
    if ((uiCfg?.latent?.mode ?? 'active') !== 'active') return undefined
    const latentState = readLatentStateReadonly(paths)
    let bridge = null
    if (uiCfg?.latent?.semanticBridge !== false) {
      const seedManifold = loadSeedManifoldReadonly(paths)
      const seedDocs = Array.isArray(seedManifold?.seeds) ? seedManifold.seeds.map((s) => s?.label).filter(Boolean) : []
      const factDocs = store && typeof store.listActiveGistTexts === 'function' ? store.listActiveGistTexts() : []
      const docs = [...seedDocs, ...factDocs].slice(0, MAX_BRIDGE_DOCS)
      if (docs.length > 0) bridge = compileTermRiBridge(docs)
    }
    return new LatentMemoryRetriever(() => latentState, { getBridge: () => bridge })
  } catch { return undefined }
}

function readLiveContextSigReadonly(paths) {
  try {
    const uiCfg = readRuntimeUiConfig(paths)
    if ((uiCfg?.latent?.mode ?? 'active') === 'off') return null
    const st = readLatentStateReadonly(paths)
    if (!st || st.turnCount <= 0 || isZeroVector(st.field)) return null
    return quantizeField1Bit(st.field, LATENT_DIM)
  } catch { return null }
}

function sanitizeManasCycles(cycles) {
  return (Array.isArray(cycles) ? cycles : []).map((c) => ({
    date: String(c?.date ?? ''),
    source: String(c?.source ?? 'latent'),
    evolutionAnchor: redactSensitiveIdentifiers(String(c?.evolutionAnchor ?? '')),
    totalObservation: redactSensitiveIdentifiers(String(c?.totalObservation ?? '')),
    questions: (Array.isArray(c?.questions) ? c.questions : []).map((q) => ({
      key: String(q?.key ?? ''),
      short: String(q?.short ?? ''),
      label: String(q?.label ?? ''),
      text: redactSensitiveIdentifiers(String(q?.text ?? '')),
    })),
  }))
}

function formatFullFact(m) {
  return [
    `#${m.id} ${m.subject} · ${m.predicate} = ${m.object}`,
    `类型 ${m.type}${m.due_at ? ` · 节点 ${m.due_at}` : ''} · 强度 ${Number(m.importance).toFixed(2)} · 命中 ${m.recall_count}${m.pinned ? ' · 钉住' : ''} · ${m.status}`,
    `原话：${m.quote}`,
    `出处：${m.source_ref}`,
  ].join('\n')
}

function buildToolError(code, message) {
  const safeCode = SAFE_ERROR_CODES.has(code) ? code : 'INTERNAL_ERROR'
  const safeMsg = safeCode === 'INTERNAL_ERROR'
    ? 'Internal error'
    : redactSensitiveIdentifiers(String(message ?? '')).slice(0, 240)
  return {
    isError: true,
    content: [{ type: 'text', text: `${safeCode}: ${safeMsg}` }],
    structuredContent: { ok: false, code: safeCode, error: safeMsg },
  }
}

function buildToolOk(text, structuredContent) {
  return {
    content: [{ type: 'text', text }],
    structuredContent,
  }
}

function readPackageVersion(fallback = '3.0.0-dev') {
  try {
    const pkgUrl = new URL('../../package.json', import.meta.url)
    const pkg = JSON.parse(readFileSyncNoFollow(pkgUrl))
    return typeof pkg?.version === 'string' ? pkg.version : fallback
  } catch {
    return fallback
  }
}

function readFileSyncNoFollow(fileUrl) {
  const fd = openSync(fileUrl, constants.O_RDONLY | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0))
  try {
    const st = fstatSync(fd)
    const cap = Math.min(st.size, 64 * 1024)
    const buf = Buffer.allocUnsafe(cap)
    let off = 0
    while (off < cap) {
      const n = readSync(fd, buf, off, cap - off, off)
      if (n <= 0) break
      off += n
    }
    return buf.subarray(0, off).toString('utf8')
  } finally {
    closeSync(fd)
  }
}

function sanitizePromptArg(raw, maxChars = 120) {
  return redactSensitiveIdentifiers(String(raw ?? ''))
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars)
}

export function createArupaMcpCore(opts = {}) {
  const assistantName = typeof opts.assistantName === 'string' && opts.assistantName.trim()
    ? opts.assistantName.trim()
    : '助手'
  const userName = typeof opts.userName === 'string' && opts.userName.trim()
    ? opts.userName.trim()
    : '用户'
  const version = typeof opts.version === 'string' && opts.version.trim()
    ? opts.version.trim()
    : readPackageVersion()
  const paths = opts.paths && typeof opts.paths === 'object'
    ? opts.paths
    : resolvePaths({ dataRoot: opts.dataRoot, assistantName })
  const turnGate = (opts.turnGate && typeof opts.turnGate.getContext === 'function')
    ? opts.turnGate
    : createTurnGate(opts.turnGate)
  const jepaOpts = opts.jepa && typeof opts.jepa === 'object' ? opts.jepa : {}
  const pragmaticEncoder = opts.pragmaticEncoder && typeof opts.pragmaticEncoder.status === 'function'
    ? opts.pragmaticEncoder
    : createPragmaticEncoderPort({
        ...jepaOpts,
        ...(jepaOpts.enabled === false || typeof jepaOpts.isEnabled === 'function'
          ? {}
          : {
              isEnabled: () => {
                try {
                  return readRuntimeUiConfig(paths, { userName, assistantName }).jepa.enabled !== false
                } catch {
                  return false
                }
              },
            }),
      })
  const llmPort = opts.llmPort ?? null

  function syncJepaPreference() {
    try {
      const wantEnabled = readRuntimeUiConfig(paths, { userName, assistantName }).jepa.enabled !== false
      pragmaticEncoder?.setEnabled?.(wantEnabled)
    } catch {
      pragmaticEncoder?.setEnabled?.(false)
    }
  }

  const toolDefinitions = [
    {
      name: 'recall_memory',
      description: '召回与当前问题相关的长期事实记忆（每次只读现开 SQLite，WAL 零 stale）。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['query'],
        properties: {
          query: { type: 'string', description: '要召回的主题或问题。' },
          max_tokens: { type: 'number', description: '返回事实卡 token 预算（默认 200）。' },
          deep: { type: 'boolean', description: '是否同时检索 dormant/archived 记忆。' },
        },
      },
    },
    {
      name: 'memory_get',
      description: '按 #id 取回一条事实记忆的完整原话 quote 与出处 source_ref。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['id'],
        properties: {
          id: { type: 'number', description: '事实记忆 id。' },
        },
      },
    },
    {
      name: 'memory_remember',
      description: '写入长期事实或带日期节点的生活约定（commitment）；强制非空原话 quote 与 source_ref。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['subject', 'predicate', 'object', 'quote', 'source_ref'],
        properties: {
          subject: { type: 'string' },
          predicate: { type: 'string' },
          object: { type: 'string' },
          type: { type: 'string', enum: [...FACT_TYPES] },
          quote: { type: 'string', description: '支撑该事实的对话原话（必填）。' },
          source_ref: { type: 'string', description: '出处引用（必填）。' },
          importance: { type: 'number', description: '可选重要度 0–1。' },
          due_at: { type: 'string', description: '可选 ISO 日期/时间；type=commitment 必填。' },
          pinned: { type: 'boolean' },
        },
      },
    },
    {
      name: 'memory_revise',
      description: '非物理删除地修订已有记忆：supersede / archive / pin / unpin。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'action'],
        properties: {
          id: { type: 'number' },
          action: { type: 'string', enum: ['supersede', 'archive', 'pin', 'unpin'] },
          new_object: { type: 'string' },
          quote: { type: 'string' },
          source_ref: { type: 'string' },
          due_at: { type: 'string' },
        },
      },
    },
    {
      name: 'arupa_observe',
      description: '只读观测者效应透镜（仅 owner）：默认 mode=geometric（0 LLM，无向量无打分）；mode=prose 需显式触发且阅后即散。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: { type: 'string', enum: ['geometric', 'prose'] },
          includeManas: { type: 'boolean' },
        },
      },
    },
    {
      name: 'arupa_health',
      description: '返回脱敏健康遥测状态（零宿主机路径、零原话、零内部打分；非授权回合仅回最小状态）。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
    },
    {
      name: 'arupa_turn_step',
      description: '单轮潜态步进并返回脱敏瞬态尾部客观碎片/自示范（仅 owner；零原始向量、零打分、零宿主路径）。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['text'],
        properties: {
          text: { type: 'string', description: '当前回合用户输入文本。' },
          conversation_id: { type: 'string', description: '可选会话 ID（用于幂等去重与记忆隔离）。' },
          step_idx: { type: 'number', description: '可选步骤索引（与 conversation_id 组成幂等键）。' },
          turn_key: { type: 'string', description: '可选显式幂等键。' },
        },
      },
    },
    {
      name: 'arupa_dashboard',
      title: '无相 · Arupa',
      description: '打开无相 · Arupa 星炬观星台、白盒记忆库（WIKI / SQLite 事实记忆）、人格与运行状态面板。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          section: { type: 'string', enum: ['overview', 'whitebox', 'persona', 'runtime'], description: '可选初始页签。' },
        },
      },
      _meta: {
        'ui/resourceUri': DASHBOARD_RESOURCE_URI,
        ui: {
          resourceUri: DASHBOARD_RESOURCE_URI,
          visibility: ['model', 'app'],
          entrypoints: [
            { type: 'aux_pane', title: '无相 · Arupa' },
            { type: 'global', title: '无相 · Arupa' },
          ],
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: '无相 · Arupa' },
            { type: 'global', title: '无相 · Arupa' },
          ],
        },
      },
    },
    {
      name: 'arupa_ui_action',
      description: 'Arupa UI 面板内部读写动作（仅 app 可见，不对模型暴露）。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['action'],
        properties: {
          action: { type: 'string' },
          path: { type: 'string' },
          query: { type: 'string' },
          band: { type: 'string' },
          deep: { type: 'boolean' },
          id: { type: 'number' },
          pinned: { type: 'boolean' },
          settings: { type: 'object' },
          genesis: { type: 'object' },
          overwriteWithBackup: { type: 'boolean' },
          seed: { type: ['string', 'number'] },
          apply: { type: 'boolean' },
          confirmToken: { type: 'string' },
        },
      },
      _meta: {
        ui: { visibility: ['app'] },
      },
    },
    {
      name: 'arupa_heartbeat',
      description: '跨端主动脉搏、执念爆发提交与休眠整理游标推进（仅 owner；零 IM 绑定，遵循 NO_REPLY 静默契约）。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['action'],
        properties: {
          action: { type: 'string', enum: ['poll', 'commit_speak', 'ack_consolidate', 'rollback_trigger', 'status'] },
          triggerId: { type: 'string' },
          draftText: { type: 'string' },
          upToId: { type: 'string' },
          force: { type: 'boolean' },
          voiceRegister: { type: 'string' },
          postureDeltas: { type: 'array', items: { type: 'object' } },
        },
      },
    },
    {
      name: 'arupa_prep_clue',
      description: '后台线索整理专用：记下一条简短客观线索（≤120 字，不含情绪词）到活跃执念槽（仅 owner）。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['clue'],
        properties: {
          clue: { type: 'string', description: '简短客观线索（≤120 字，不含情绪词）。' },
          source: { type: 'string', enum: ['prep:clue'] },
          triggerId: { type: 'string' },
        },
      },
    },
    {
      name: 'arupa_wiki_note',
      description: '休眠期整理或关系沉淀写入 V3 白盒 WIKI/{01-SELF,02-BOND,03-INSIGHTS}（仅 owner，严禁修改 CORE.md，拒绝未迁移 V2 VAULT）。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['domain', 'slug', 'topic', 'body'],
        properties: {
          domain: { type: 'string', enum: ['01-SELF', '02-BOND', '03-INSIGHTS'] },
          slug: { type: 'string', description: '纯文件名 slug（不含路径分隔符或 ..）。' },
          topic: { type: 'string' },
          assertions: { type: 'array', items: { type: 'string' } },
          provenance: { type: 'string' },
          body: { type: 'string' },
          allowOverwrite: { type: 'boolean', description: '默认 false（保护既有手写与人格锚点文档）；仅在明确需先备份至 ARCHIVE/wiki-notes/ 再覆盖时传 true。' },
        },
      },
    },
  ]

  const resourceDefinitions = [
    { uri: 'arupa://core', name: 'CORE Identity', description: '静态关系核 IDENTITY/CORE.md（脱敏只读）', mimeType: 'text/markdown' },
    { uri: 'arupa://wiki/index', name: 'Wiki Index', description: 'L1 白盒知识域目录与摘要（零宿主路径）', mimeType: 'application/json' },
    { uri: 'arupa://observe/snapshot', name: 'Geometric Snapshot', description: 'Tier 0 几何住相瞬时投影（零向量/零打分）', mimeType: 'application/json' },
    { uri: 'arupa://observe/manas', name: 'Geometric Manas Cycles', description: 'Tier 0 五天几何沉淀周期投影（零路径）', mimeType: 'application/json' },
    {
      uri: DASHBOARD_RESOURCE_URI,
      name: 'Arupa Dashboard UI',
      description: '无相 · Arupa 跨 Agent 交互式面板（星炬观星台 / 白盒记忆库 / 人格档案 / 运行与诊断）',
      mimeType: DASHBOARD_MIME_TYPE,
      _meta: DASHBOARD_RESOURCE_META,
    },
  ]

  const promptDefinitions = [
    {
      name: 'observe',
      description: '触发观测者效应透镜查看此刻住相与周期演化（只读、阅后即散）',
      arguments: [{ name: 'mode', description: 'geometric 或 prose', required: false }],
    },
    {
      name: 'remember',
      description: '带原话 provenance 记录一条长期事实或约定',
      arguments: [{ name: 'topic', description: '待记录的主题或约定', required: true }],
    },
    {
      name: 'dev-focus',
      description: '切换静音专注模式，仅保留客观事实检索',
      arguments: [],
    },
    {
      name: 'heartbeat',
      description: '跨端 Heartbeat 巡检（OpenClaw 等自带定时轮询的宿主直接调用，静默回 NO_REPLY）',
      arguments: [],
    },
  ]

  function buildGeometricSnapshot() {
    const state = readLatentStateReadonly(paths)
    const seedManifold = loadSeedManifoldReadonly(paths)
    const snap = projectLatentSnapshot(state, { assistantName, seedManifold, now: Date.now() })
    return {
      turnCount: state.turnCount,
      dim: LATENT_DIM,
      orientationSummary: redactSensitiveIdentifiers(String(snap?.orientationSummary ?? '')),
      dwellingText: redactSensitiveIdentifiers(String(snap?.dwellingText ?? '')),
      uncertaintyNote: redactSensitiveIdentifiers(String(snap?.uncertaintyNote ?? '')),
      trajectoryNote: redactSensitiveIdentifiers(String(snap?.trajectoryNote ?? '')),
      axes: Array.isArray(snap?.axes) ? snap.axes.map((a) => ({
        key: String(a?.id ?? a?.manasKey ?? a?.key ?? ''),
        label: String(a?.label ?? ''),
        qualitative: redactSensitiveIdentifiers(String(a?.qualitative ?? '')),
      })) : [],
      illuminatedSeeds: Array.isArray(snap?.illuminatedSeeds)
        ? snap.illuminatedSeeds.slice(0, 6).map((s) => ({
            label: redactSensitiveIdentifiers(String(s?.label ?? s ?? '')),
          }))
        : [],
    }
  }

  function buildHealth({ minimal = false } = {}) {
    syncJepaPreference()
    const jepaStatus = pragmaticEncoder.status()
    let factMemoryReady = false
    let factCount = 0
    const mem = inspectReadonlyMemoryStore(paths.memoryDb, paths.dataRoot)
    if (mem.status === 'empty-clean') {
      factMemoryReady = true
      factCount = 0
    } else if (mem.status === 'open' && mem.store) {
      const store = mem.store
      try {
        const rows = typeof store.listGists === 'function' ? store.listGists() : []
        factCount = Array.isArray(rows) ? rows.length : 0
        factMemoryReady = true
      } catch {
        factMemoryReady = false
      } finally {
        closeQuietly(store)
      }
    }
    const degraded = !factMemoryReady || Boolean(jepaStatus?.degraded)
    if (minimal) {
      return { ok: true, degraded, protocolVersion: MCP_PROTOCOL_VERSION, version }
    }
    let turnCount = 0
    try { turnCount = readLatentStateReadonly(paths).turnCount } catch { turnCount = 0 }
    const active = resolveActiveWikiLayout(paths)
    return {
      ok: true,
      degraded,
      layout: active.layout,
      factMemoryReady,
      factCount,
      jepa: {
        installed: Boolean(jepaStatus?.installed),
        enabled: Boolean(jepaStatus?.enabled),
        ready: Boolean(jepaStatus?.ready),
        degraded: Boolean(jepaStatus?.degraded),
        mode: String(jepaStatus?.mode ?? 'm3-fallback'),
        modelId: redactSensitiveIdentifiers(String(jepaStatus?.modelId ?? '')).slice(0, 80),
        reason: jepaStatus?.reason ? redactSensitiveIdentifiers(String(jepaStatus.reason)).slice(0, 64) : null,
      },
      turnCount,
      protocolVersion: MCP_PROTOCOL_VERSION,
      version,
    }
  }

  async function ready() {
    try {
      await pragmaticEncoder.ready?.()
    } catch { /* fail-soft */ }
  }

  async function callTool(name, args = {}) {
    const params = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    try {
      if (name === 'recall_memory') {
        assertMemoryReadAllowed(turnGate, 'recall_memory')
        const query = typeof params.query === 'string' ? params.query.trim() : ''
        if (!query || query.length > MAX_FACT_TEXT_CHARS) {
          return buildToolError('INVALID_ARGS', 'query 必须为非空字符串（≤2000 字符）')
        }
        const maxTokens = Number.isFinite(params.max_tokens) && params.max_tokens > 0
          ? Math.min(2000, Math.floor(params.max_tokens))
          : 200
        const deep = params.deep === true
        const mem = inspectReadonlyMemoryStore(paths.memoryDb, paths.dataRoot)
        if (mem.status === 'empty-clean') {
          return buildToolOk('未召回相关事实记忆。', {
            ok: true,
            text: '未召回相关事实记忆。',
            count: 0,
            more: false,
            semantic_degraded: false,
            items: [],
          })
        }
        if (mem.status !== 'open' || !mem.store) {
          return buildToolError('MEMORY_UNAVAILABLE', '事实记忆库当前不可用或已损坏（degraded）')
        }
        const store = mem.store
        let res = null
        let hits = []
        try {
          syncJepaPreference()
          // V4 Contract 1：MCP recall_memory 严禁接入 LatentMemoryRetriever（彻底隔离性格/潜态场）
          res = await recallMemoriesDualTower(store, query, {
            maxTokens, deep, reinforceHits: false,
            pragmaticEncoder,
          })
          hits = Array.isArray(res?.hits) ? res.hits : []
        } finally {
          closeQuietly(store)
        }
        const gateCtx = resolveTurnContext(turnGate)
        const backfillVecs = Array.isArray(res?.backfillSemVecs) ? res.backfillSemVecs : []
        if ((hits.length > 0 || backfillVecs.length > 0) && gateCtx.valid && gateCtx.role === 'owner' && paths?.state) {
          try {
            await withArupaWriterLock(paths.state, async () => {
              const wStore = openWritableStore(paths.memoryDb, paths.dataRoot)
              if (!wStore) return
              try {
                if (backfillVecs.length > 0 && typeof wStore.setSemanticVec === 'function') {
                  for (const b of backfillVecs) {
                    if (Number.isInteger(b?.id) && b?.vec) {
                      try { wStore.setSemanticVec(b.id, b.vec) } catch {}
                    }
                  }
                }
                for (const h of hits) {
                  if (Number.isInteger(h?.id) && h.id > 0) {
                    try { wStore.reinforceById(h.id) } catch {}
                  }
                }
              } finally { closeQuietly(wStore) }
            })
          } catch {}
        }
        const items = hits.map((h) => ({
          id: h.id, subject: h.subject, predicate: h.predicate, object: h.object,
          type: h.type, due_at: h.due_at ?? null, pinned: Boolean(h.pinned),
        }))
        const text = String(res?.text ?? '') || (items.length ? items.map((h) => `#${h.id} ${h.subject} › ${h.predicate}=${h.object}`).join('\n') : '未召回相关事实记忆。')
        return buildToolOk(text, {
          ok: true,
          text,
          count: items.length,
          more: Number(res?.more ?? 0) > 0,
          semantic_degraded: Boolean(res?.semantic_degraded),
          items,
        })
      }

      if (name === 'memory_get') {
        assertMemoryReadAllowed(turnGate, 'memory_get')
        if (!Number.isInteger(params.id) || params.id <= 0) {
          return buildToolError('INVALID_ARGS', 'id 必须为正整数')
        }
        const mem = inspectReadonlyMemoryStore(paths.memoryDb, paths.dataRoot)
        if (mem.status === 'empty-clean') {
          return buildToolOk(`未找到记忆 #${params.id}`, { ok: true, found: false, text: `未找到记忆 #${params.id}` })
        }
        if (mem.status !== 'open' || !mem.store) {
          return buildToolError('MEMORY_UNAVAILABLE', '事实记忆库当前不可用或已损坏（degraded）')
        }
        const store = mem.store
        try {
          const m = store.get(params.id)
          if (!m) return buildToolOk(`未找到记忆 #${params.id}`, { ok: true, found: false, text: `未找到记忆 #${params.id}` })
          const text = formatFullFact(m)
          return buildToolOk(text, {
            ok: true,
            found: true,
            text,
            record: {
              id: m.id,
              subject: m.subject,
              predicate: m.predicate,
              object: m.object,
              type: m.type,
              quote: m.quote,
              source_ref: m.source_ref,
              due_at: m.due_at ?? null,
              pinned: Boolean(m.pinned),
              status: m.status,
              valid_to: m.valid_to ?? null,
              superseded_by: m.superseded_by ?? null,
            },
          })
        } finally {
          closeQuietly(store)
        }
      }

      if (name === 'memory_remember') {
        assertMemoryWriteAllowed(turnGate, 'memory_remember')
        for (const k of ['subject', 'predicate', 'object', 'quote', 'source_ref']) {
          if (typeof params[k] !== 'string' || !params[k].trim()) {
            const code = (k === 'quote' || k === 'source_ref') ? 'PROVENANCE_REQUIRED' : 'INVALID_ARGS'
            return buildToolError(code, `缺少必填非空字符串字段 ${k}`)
          }
          if (params[k].length > MAX_FACT_TEXT_CHARS) {
            return buildToolError('INVALID_ARGS', `字段 ${k} 超过长度上限（${MAX_FACT_TEXT_CHARS}）`)
          }
        }
        const type = typeof params.type === 'string' && params.type.trim() ? params.type.trim() : 'fact'
        if (!FACT_TYPES.has(type)) {
          return buildToolError('INVALID_ARGS', `非法记忆类型 type: ${type}`)
        }
        const dueAt = normalizeDueAt(params.due_at)
        if (dueAt === undefined) {
          return buildToolError('INVALID_ARGS', 'due_at 格式非法（须为 ISO 日期或时间）')
        }
        if (type === 'commitment' && !dueAt) {
          return buildToolError('INVALID_ARGS', 'commitment 类型必须提供合法 ISO due_at')
        }
        let confidence = 0.9
        let explicitImportance = undefined
        if (params.importance !== undefined) {
          if (typeof params.importance !== 'number' || !Number.isFinite(params.importance)) {
            return buildToolError('INVALID_ARGS', 'importance 必须为 0–1 有限数值')
          }
          explicitImportance = Math.min(1, Math.max(0, params.importance))
          confidence = explicitImportance
        }
        const subject = params.subject.trim()
        const predicate = params.predicate.trim()
        const object = params.object.trim()
        const quote = params.quote.trim()
        const sourceRef = params.source_ref.trim()
        let semVec = null
        syncJepaPreference()
        if (pragmaticEncoder?.status?.().enabled && typeof pragmaticEncoder.encodeSemanticPassage === 'function') {
          try {
            const sv = await pragmaticEncoder.encodeSemanticPassage(`${subject} ${predicate} ${object}`.trim())
            if (sv && sv.length === 384) semVec = sv
          } catch {}
        }
        const runRemember = () => {
          const store = openWritableStore(paths.memoryDb, paths.dataRoot)
          if (!store) return buildToolError('MEMORY_UNAVAILABLE', '事实记忆库当前不可写（degraded）')
          try {
            const ctxSig = readLiveContextSigReadonly(paths)
            const existing = store.findCurrent(subject, predicate)
            if (existing && existing.status === 'active' && existing.type === type && String(existing.object).trim() === object && (existing.due_at ?? null) === (dueAt ?? null)) {
              if (ctxSig && typeof store.getContextSig === 'function' && typeof store.setContextSig === 'function' && !store.getContextSig(existing.id)) {
                try { store.setContextSig(existing.id, ctxSig) } catch {}
              }
              if (semVec && typeof store.getSemanticVec === 'function' && typeof store.setSemanticVec === 'function' && !store.getSemanticVec(existing.id)) {
                try { store.setSemanticVec(existing.id, semVec) } catch {}
              }
              const updatedParts = []
              if (typeof params.pinned === 'boolean' && (existing.pinned === 1) !== params.pinned) {
                store.setPinnedById(existing.id, params.pinned)
                updatedParts.push(`钉住状态=${params.pinned}`)
              }
              const targetImp = explicitImportance !== undefined ? Math.max(0.05, explicitImportance) : undefined
              if (
                targetImp !== undefined &&
                typeof store.setImportanceById === 'function' &&
                targetImp > Number(existing.importance ?? 0) + 1e-6
              ) {
                const okImp = store.setImportanceById(existing.id, targetImp)
                if (okImp) updatedParts.push(`重要度=${targetImp}`)
              }
              if (updatedParts.length > 0) {
                return buildToolOk(`已更新记忆 #${existing.id}（${updatedParts.join('，')}）`, { ok: true, action: 'updated', id: existing.id })
              }
              return buildToolOk(`已有相同有效记忆 #${existing.id}`, { ok: true, action: 'skipped', id: existing.id })
            }
            const payload = {
              subject, predicate, object, type, quote, source_ref: sourceRef, confidence,
              ...(explicitImportance !== undefined ? { importance: explicitImportance } : {}),
              ...(dueAt != null ? { due_at: dueAt } : {}),
              ...(typeof params.pinned === 'boolean' ? { pinned: params.pinned } : existing ? { pinned: existing.pinned === 1 } : {}),
              ...(ctxSig ? { ctx_sig: ctxSig } : {}),
              ...(semVec ? { sem_vec: semVec } : {}),
            }
            const action = existing ? 'superseded' : 'inserted'
            const id = existing ? store.supersede(existing.id, payload) : store.insert(payload)
            const text = action === 'superseded'
              ? `已更新记忆为 #${id}（取代 #${existing.id}）：${subject} · ${predicate}=${object}`
              : `已记住 #${id}：${subject} · ${predicate}=${object}`
            return buildToolOk(text, { ok: true, action, id })
          } finally { closeQuietly(store) }
        }
        return paths?.state ? await withArupaWriterLock(paths.state, async () => runRemember()) : runRemember()
      }

      if (name === 'memory_revise') {
        assertMemoryWriteAllowed(turnGate, 'memory_revise')
        if (!Number.isInteger(params.id) || params.id <= 0) {
          return buildToolError('INVALID_ARGS', 'id 必须为正整数')
        }
        const action = typeof params.action === 'string' ? params.action.trim() : ''
        if (!VALID_REVISE_ACTIONS.has(action)) {
          return buildToolError('INVALID_ARGS', `不支持的修订动作: ${action}`)
        }
        let preSupSemVec = null
        let preSupSubject = ''
        let preSupPredicate = ''
        const newObjCandidate = typeof params.new_object === 'string' ? params.new_object.trim() : ''
        if (action === 'supersede' && newObjCandidate) {
          syncJepaPreference()
          if (pragmaticEncoder?.status?.().enabled && typeof pragmaticEncoder.encodeSemanticPassage === 'function') {
            const roStore = openFreshReadonly(paths.memoryDb, paths.dataRoot)
            const roEx = roStore ? roStore.get(params.id) : null
            closeQuietly(roStore)
            if (roEx && roEx.valid_to == null) {
              preSupSubject = String(roEx.subject ?? '')
              preSupPredicate = String(roEx.predicate ?? '')
              try {
                const sv = await pragmaticEncoder.encodeSemanticPassage(`${preSupSubject} ${preSupPredicate} ${newObjCandidate}`.trim())
                if (sv && sv.length === 384) preSupSemVec = sv
              } catch {}
            }
          }
        }
        const runRevise = () => {
          const store = openWritableStore(paths.memoryDb, paths.dataRoot)
          if (!store) return buildToolError('MEMORY_UNAVAILABLE', '事实记忆库当前不可写（degraded）')
          try {
            const existing = store.get(params.id)
            if (!existing) return buildToolError('NOT_FOUND', `未找到记忆 #${params.id}`)
            if (existing.valid_to != null) {
              return buildToolError('ALREADY_SUPERSEDED', `记忆 #${params.id} 已被 #${existing.superseded_by ?? '?'} 取代`)
            }
            if (action === 'archive') {
              store.archiveById(params.id)
              return buildToolOk(`已归档记忆 #${params.id}（历史原话保留）`, { ok: true, action, id: params.id })
            }
            if (action === 'pin' || action === 'unpin') {
              const pinned = action === 'pin'
              store.setPinnedById(params.id, pinned)
              return buildToolOk(pinned ? `已钉住记忆 #${params.id}` : `已取消钉住记忆 #${params.id}`, { ok: true, action, id: params.id, pinned })
            }
            if (typeof params.new_object !== 'string' || !params.new_object.trim() || params.new_object.length > MAX_FACT_TEXT_CHARS) {
              return buildToolError('INVALID_ARGS', 'supersede 必须提供非空 new_object（≤2000 字符）')
            }
            if (typeof params.quote !== 'string' || !params.quote.trim() || params.quote.length > MAX_FACT_TEXT_CHARS) {
              return buildToolError('PROVENANCE_REQUIRED', 'supersede 必须提供非空 quote')
            }
            if (typeof params.source_ref !== 'string' || !params.source_ref.trim() || params.source_ref.length > MAX_FACT_TEXT_CHARS) {
              return buildToolError('PROVENANCE_REQUIRED', 'supersede 必须提供非空 source_ref')
            }
            let resolvedDueAt = existing.due_at ?? null
            if (params.due_at !== undefined) {
              const parsed = normalizeDueAt(params.due_at)
              if (parsed === undefined) return buildToolError('INVALID_ARGS', 'due_at 格式非法')
              resolvedDueAt = parsed
            }
            if (existing.type === 'commitment' && !resolvedDueAt) {
              return buildToolError('INVALID_ARGS', 'commitment 取代必须保留合法 ISO due_at')
            }
            const ctxSig = readLiveContextSigReadonly(paths)
            const semVecForSup = (preSupSemVec && existing.subject === preSupSubject && existing.predicate === preSupPredicate) ? preSupSemVec : null
            const newId = store.supersede(params.id, {
              subject: existing.subject, predicate: existing.predicate, object: params.new_object.trim(),
              type: existing.type, quote: params.quote.trim(), source_ref: params.source_ref.trim(),
              confidence: 0.95, pinned: existing.pinned === 1,
              ...(resolvedDueAt != null ? { due_at: resolvedDueAt } : {}),
              ...(ctxSig ? { ctx_sig: ctxSig } : {}),
              ...(semVecForSup ? { sem_vec: semVecForSup } : {}),
            })
            return buildToolOk(`已修订记忆：#${newId} 取代 #${params.id}`, { ok: true, action, oldId: params.id, id: newId })
          } finally { closeQuietly(store) }
        }
        return paths?.state ? await withArupaWriterLock(paths.state, async () => runRevise()) : runRevise()
      }

      if (name === 'arupa_observe') {
        assertOwnerTurn(turnGate, 'arupa_observe')
        const mode = typeof params.mode === 'string' && params.mode.trim() ? params.mode.trim() : 'geometric'
        if (mode !== 'geometric' && mode !== 'prose') {
          return buildToolError('INVALID_ARGS', `不支持的观测模式: ${mode}`)
        }
        const includeManas = params.includeManas !== false
        const snapshot = buildGeometricSnapshot()
        const safeManasDir = includeManas ? safeManasLatentDir(paths) : null
        const manas = safeManasDir ? sanitizeManasCycles(readLatentManasCycles(safeManasDir, { maxCycles: 4 })) : []
        if (mode === 'geometric') {
          const payload = { ok: true, mode: 'geometric', snapshot, manas }
          return buildToolOk(JSON.stringify(payload, null, 2), payload)
        }
        if (!llmPort || typeof llmPort.call !== 'function') {
          return buildToolError('LLM_UNAVAILABLE', '观测随笔显影（mode=prose）需要配置 LlmPort，请改用 mode=geometric')
        }
        const collapsed = await renderCollapseProse(llmPort, {
          turnGate,
          snapshot,
          manasView: manas[0] ?? null,
          seeds: snapshot.illuminatedSeeds,
          assistantName,
        })
        const text = redactSensitiveIdentifiers(String(collapsed?.prose ?? collapsed?.text ?? collapsed ?? '')).trim()
        const payload = { ok: true, mode: 'prose', ephemeral: true, text, snapshot, manas }
        return buildToolOk(text, payload)
      }

      if (name === 'arupa_health') {
        const ctx = resolveTurnContext(turnGate)
        const authorized = ctx.valid && (ctx.role === 'owner' || ctx.role === 'readonly')
        syncJepaPreference()
        if (authorized && pragmaticEncoder.status().enabled) {
          await ready()
        }
        const health = buildHealth({ minimal: !authorized })
        return buildToolOk(JSON.stringify(health, null, 2), health)
      }

      if (name === 'arupa_turn_step') {
        assertOwnerTurn(turnGate, 'arupa_turn_step')
        const text = typeof params.text === 'string' ? params.text.trim() : ''
        if (!text || text.length > MAX_FACT_TEXT_CHARS) {
          return buildToolError('INVALID_ARGS', 'text 必须为非空字符串（≤2000 字符）')
        }
        const stepIdx = Number.isInteger(params.step_idx) ? params.step_idx : undefined
        const conversationId = typeof params.conversation_id === 'string' ? params.conversation_id.trim().slice(0, 128) : undefined
        const turnKey = typeof params.turn_key === 'string' ? params.turn_key.trim().slice(0, 160) : undefined
        syncJepaPreference()
        const stepRes = await arupaTurnStep({
          paths,
          turnGate,
          userText: text,
          conversationId,
          stepIdx,
          turnKey,
          pragmaticEncoder,
        })
        const payload = {
          ok: true,
          skipped: Boolean(stepRes.skipped),
          turnCount: stepRes.turnCount,
          suffix: String(stepRes.suffix ?? ''),
          hasFragments: Boolean(stepRes.hasFragments),
          hasUtterances: Boolean(stepRes.hasUtterances),
        }
        return buildToolOk(payload.suffix || `[arupa_turn_step] turnCount=${payload.turnCount}${payload.skipped ? ' (skipped)' : ''}`, payload)
      }

      if (name === 'arupa_dashboard') {
        assertMemoryReadAllowed(turnGate, 'arupa_dashboard')
        const ctx = resolveTurnContext(turnGate)
        syncJepaPreference()
        if (ctx.valid && (ctx.role === 'owner' || ctx.role === 'readonly') && pragmaticEncoder.status().enabled) {
          await ready()
        }
        const section = ['overview', 'whitebox', 'persona', 'runtime'].includes(params.section)
          ? params.section
          : 'overview'
        const view = await buildDashboardViewModel({
          paths,
          turnGate,
          pragmaticEncoder,
          version,
          hostSurface: 'mcp-app',
          assistantName,
          userName,
        })
        const summary = [
          `无相 · Arupa v${view.header.version}（${view.header.layout.toUpperCase()}）`,
          `潜态: ${view.header.latentMode} · 轮次: ${view.header.turnCount} · 记忆: ${view.header.factCount} · JEPA: ${view.header.jepa.mode}`,
          `白盒文档: ${view.whitebox.wiki.docCount} 篇（初始页签: ${section}）`,
        ].join('\n')
        return buildToolOk(summary, { ok: true, section, view })
      }

      if (name === 'arupa_ui_action') {
        const res = await handleUiAction({
          action: params.action,
          params,
          paths,
          turnGate,
          pragmaticEncoder,
          version,
          hostSurface: 'mcp-app',
          assistantName,
          userName,
          withLock: (fn) => withArupaWriterLock(paths.state, fn),
        })
        if (!res.ok) {
          if (res.code === 'CONFIRMATION_REQUIRED') {
            return buildToolOk(res.warning || '需要二次确认', res)
          }
          return buildToolError(res.code || 'INTERNAL_ERROR', res.error || '操作失败')
        }
        return buildToolOk(`arupa_ui_action:${params.action} ok`, res)
      }

      if (name === 'arupa_heartbeat') {
        assertOwnerTurn(turnGate, 'arupa_heartbeat')
        const action = String(params.action ?? '')
        const uiCfg = readRuntimeUiConfig(paths)
        if (action === 'status') {
          assertMemoryReadAllowed(turnGate, 'arupa_heartbeat:status')
          const status = getProactiveStatusView(paths, { uiConfig: uiCfg })
          return buildToolOk(`[arupa_heartbeat:status] enabled=${status.enabled} obsession=${status.obsession.state} sleepBuffer=${status.sleepBufferCount}`, status)
        }
        assertMemoryWriteAllowed(turnGate, `arupa_heartbeat:${action}`)
        if (action === 'poll') {
          const tick = await withArupaWriterLock(paths.state, async () => evaluateHeartbeatTick(paths, {
            uiConfig: uiCfg,
            force: params.force === true,
          }))
          return buildToolOk(tick.triggered ? tick.prompt : 'NO_REPLY', tick)
        }
        if (action === 'commit_speak') {
          if (typeof params.triggerId !== 'string' || !params.triggerId.trim()) {
            return buildToolError('INVALID_ARGS', 'commit_speak requires non-empty triggerId')
          }
          const res = await withArupaWriterLock(paths.state, async () => commitProactiveSpeak(paths, {
            triggerId: params.triggerId.trim(),
            draftText: String(params.draftText ?? ''),
            uiConfig: uiCfg,
          }))
          return buildToolOk(res.approved ? res.finalText : 'NO_REPLY', res)
        }
        if (action === 'ack_consolidate') {
          const res = await withArupaWriterLock(paths.state, async () => ackSleepConsolidation(paths, {
            upToId: String(params.upToId ?? ''),
            triggerId: typeof params.triggerId === 'string' ? params.triggerId.trim() : '',
            voiceRegister: typeof params.voiceRegister === 'string' ? params.voiceRegister : '',
            postureDeltas: Array.isArray(params.postureDeltas) ? params.postureDeltas : [],
          }))
          return buildToolOk(`[arupa_heartbeat:ack_consolidate] cleared=${res.cleared} remaining=${res.remaining}`, res)
        }
        if (action === 'rollback_trigger') {
          if (typeof params.triggerId !== 'string' || !params.triggerId.trim()) {
            return buildToolError('INVALID_ARGS', 'rollback_trigger requires non-empty triggerId')
          }
          const res = await withArupaWriterLock(paths.state, async () => rollbackHeartbeatTrigger(paths, {
            triggerId: params.triggerId.trim(),
          }))
          return buildToolOk(`[arupa_heartbeat:rollback_trigger] rolledBack=${res.rolledBack} reason=${res.reason}`, res)
        }
        return buildToolError('INVALID_ARGS', `未知 heartbeat action: ${action}`)
      }

      if (name === 'arupa_prep_clue') {
        assertOwnerTurn(turnGate, 'arupa_prep_clue')
        assertMemoryWriteAllowed(turnGate, 'arupa_prep_clue')
        const uiCfg = readRuntimeUiConfig(paths)
        const res = await withArupaWriterLock(paths.state, async () => recordObsessionClue(paths, {
          clue: params.clue,
          source: params.source ?? 'prep:clue',
          triggerId: typeof params.triggerId === 'string' ? params.triggerId.trim() : '',
          uiConfig: uiCfg,
        }))
        return buildToolOk(res.ok ? '已记录客观线索。' : `未记录（${res.reason}）。`, res)
      }

      if (name === 'arupa_wiki_note') {
        assertOwnerTurn(turnGate, 'arupa_wiki_note')
        assertMemoryWriteAllowed(turnGate, 'arupa_wiki_note')
        const res = await withArupaWriterLock(paths.state, async () => writeSafeWikiNote(paths, {
          domain: params.domain,
          slug: params.slug,
          topic: params.topic,
          assertions: params.assertions,
          provenance: params.provenance,
          body: params.body,
          allowOverwrite: params.allowOverwrite === true,
        }))
        return buildToolOk(`已写入 WIKI 笔记: ${res.path}`, res)
      }

      return buildToolError('TOOL_NOT_FOUND', `未知工具: ${String(name)}`)
    } catch (err) {
      return buildToolError(err?.code || 'INTERNAL_ERROR', err?.message)
    }
  }

  async function readResource(uri) {
    assertMemoryReadAllowed(turnGate, `resource:${uri}`)
    if (uri === DASHBOARD_RESOURCE_URI) {
      return {
        contents: [{
          uri: DASHBOARD_RESOURCE_URI,
          mimeType: DASHBOARD_MIME_TYPE,
          text: renderDashboardHtml({ localMode: false, version }),
          _meta: DASHBOARD_RESOURCE_META,
        }],
      }
    }
    if (uri === 'arupa://core') {
      const text = readSafeCoreMarkdown(paths)
      return { contents: [{ uri, mimeType: 'text/markdown', text }] }
    }
    if (uri === 'arupa://wiki/index') {
      const rootDir = safeWikiRoot(paths)
      const view = rootDir ? buildWikiView(paths) : { layout: 'v2', docs: [] }
      const safeDocs = (Array.isArray(view?.docs) ? view.docs : []).map((d) => ({
        path: redactSensitiveIdentifiers(String(d?.path ?? '')),
        folder: String(d?.folder ?? ''),
        folderLabel: String(d?.folderLabel ?? ''),
        title: redactSensitiveIdentifiers(String(d?.title ?? '')),
        excerpt: redactSensitiveIdentifiers(String(d?.excerpt ?? '')),
      }))
      return {
        contents: [{
          uri,
          mimeType: 'application/json',
          text: JSON.stringify({ layout: view?.layout ?? 'v2', docCount: safeDocs.length, docs: safeDocs }, null, 2),
        }],
      }
    }
    if (uri === 'arupa://observe/snapshot') {
      assertOwnerTurn(turnGate, 'resource:arupa://observe/snapshot')
      return {
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(buildGeometricSnapshot(), null, 2) }],
      }
    }
    if (uri === 'arupa://observe/manas') {
      assertOwnerTurn(turnGate, 'resource:arupa://observe/manas')
      const safeManasDir = safeManasLatentDir(paths)
      const cycles = safeManasDir ? sanitizeManasCycles(readLatentManasCycles(safeManasDir, { maxCycles: 8 })) : []
      return {
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify({ cycles }, null, 2) }],
      }
    }
    const err = new Error(`Resource not found: ${uri}`)
    err.code = 'RESOURCE_NOT_FOUND'
    throw err
  }

  function getPrompt(name, args = {}) {
    assertMemoryReadAllowed(turnGate, `prompt:${name}`)
    if (name === 'observe') {
      assertOwnerTurn(turnGate, 'prompt:observe')
      const mode = args?.mode === 'prose' ? 'prose' : 'geometric'
      return {
        description: '只读观测者效应透镜',
        messages: [{
          role: 'user',
          content: { type: 'text', text: `请调用 arupa_observe({ mode: "${mode}", includeManas: true })，仅作只读显影，不要写入记忆库。` },
        }],
      }
    }
    if (name === 'remember') {
      const topic = sanitizePromptArg(args?.topic) || '指定事实'
      return {
        description: '带原话 provenance 记录事实',
        messages: [{
          role: 'user',
          content: { type: 'text', text: `请围绕「${topic}」核对原话 quote 与出处 source_ref 后，再调用 memory_remember 入库。` },
        }],
      }
    }
    if (name === 'dev-focus') {
      return {
        description: '静音专注模式',
        messages: [{
          role: 'user',
          content: { type: 'text', text: '进入静音专注模式：暂停主动叙事与观测随笔，仅按需调用 recall_memory / memory_get 检索客观事实。' },
        }],
      }
    }
    if (name === 'heartbeat') {
      assertOwnerTurn(turnGate, 'prompt:heartbeat')
      return {
        description: '跨端 Heartbeat 巡检（静默回 NO_REPLY）',
        messages: [{
          role: 'user',
          content: {
            type: 'text',
            text: '调用 arupa_heartbeat({ action: "poll" })。若返回 NO_REPLY 或 triggered=false，请只输出 NO_REPLY；若返回 proactive_speak / silent_prep / silent_consolidate，请严格按返回指令完成并遵守 NO_REPLY 静默契约。',
          },
        }],
      }
    }
    const err = new Error(`Prompt not found: ${name}`)
    err.code = 'PROMPT_NOT_FOUND'
    throw err
  }

  return {
    version,
    protocolVersion: MCP_PROTOCOL_VERSION,
    assistantName,
    userName,
    tools: toolDefinitions,
    resources: resourceDefinitions,
    prompts: promptDefinitions,
    ready,
    callTool,
    readResource,
    getPrompt,
    buildHealth,
    dispose() {
      try { pragmaticEncoder.dispose?.() } catch { /* ignore */ }
    },
  }
}

export { projectManasSediment }
