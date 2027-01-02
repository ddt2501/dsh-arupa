/**
 * Arupa 4.0 跨宿主统一 UI ViewModel 与动作分发器（零外部依赖、零 DSH 依赖）。
 *
 * 复用面：
 *   - MCP App（`arupa_dashboard` + `arupa_ui_action`）
 *   - `arupa ui` 本地回环 Web 控制台
 *   - `arupa menu` / 无参 TTY 交互菜单
 *
 * 安全红线：
 *   - 全链路逐段 `lstatSync` + `realpathSync` 包含校验，阻断 symlink/NTFS junction 与 WAL 边车穿透；
 *   - 读操作经 `assertMemoryReadAllowed`；潜态观测与一切写操作经 `assertOwnerTurn`；
 *   - 返回体严格脱敏：零宿主机绝对路径、零原始 1024D 向量、零数值评分；
 *   - 「一句话起念」严格保护无 `generated-by` 标记的手写文件（除非显式 `overwriteWithBackup: true` 并先备份）。
 */

import { randomBytes } from 'node:crypto'
import { closeSync, constants, copyFileSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path'
import { resolveActiveWikiLayout } from '../paths.js'
import {
  buildWikiView,
  readLatentManasCycles,
  readVaultSeedDocs,
} from '../presence.js'
import {
  LATENT_DIM,
  compileSeedManifold,
  createInitialLatentState,
  projectLatentSnapshot,
  redactSensitiveIdentifiers,
  sanitizeLatentState,
  sanitizeObsessionState,
} from '../latent/index.js'
import { openMemoryStore, recallMemories, summarizeMemoryTemperature } from '../memory/core.js'
import { applyMigration, planMigration } from '../migrate.js'
import { isPersonaRollLocked, lockPersonaRoll, resetFactoryPersona, rollPersonaSeedForWorkspace } from '../persona/core.js'
import { getProactiveStatusView } from '../proactive/core.js'
import {
  assertMemoryReadAllowed,
  assertOwnerTurn,
  resolveTurnContext,
} from '../ports/core.js'
import { writeFileAtomicSync } from '../statefile.js'
import { readRuntimeUiConfig, writeRuntimeUiConfig } from './runtime-config.js'
import { buildPureLatentCosmos } from './cosmos-projector.js'

const MAX_CORE_BYTES = 8 * 1024
const MAX_STATE_BYTES = 512 * 1024
const MAX_OBSESSION_BYTES = 64 * 1024
const MAX_WIKI_DOC_BYTES = 32 * 1024
const MAX_FACT_LIST = 60
const GENERATED_MARKS = ['<!-- generated-by: dsh-arupa -->', '<!-- generated-by: dsh-doubao-memory -->']
const SQLITE_SIDECARS = ['-wal', '-shm', '-journal']
const VALID_FACT_BANDS = new Set(['all', 'pinned', 'active', 'fading', 'archived'])
const SAFE_MODEL_ID_RE = /^[A-Za-z0-9._:@/-]{1,80}$/

const PLAIN_SETTLED_MAP = Object.freeze({
  settled: '性格底色稳定',
  adapting: '自然磨合微调中',
  fluid: '近期话题活跃变化中',
})

const PLAIN_AXIS_MAP = Object.freeze({
  essence: Object.freeze({ plainLabel: '表达收放', negHint: '内敛克制', posHint: '坦诚展开' }),
  presence: Object.freeze({ plainLabel: '回应主动度', negHint: '安静陪伴', posHint: '主动贴近' }),
  mitsein: Object.freeze({ plainLabel: '相处温度', negHint: '干脆办事', posHint: '情感共鸣' }),
  temporality: Object.freeze({ plainLabel: '记忆跨度', negHint: '聚焦眼前', posHint: '串联过往' }),
  boundary: Object.freeze({ plainLabel: '分寸边界', negHint: '严守分寸', posHint: '默契探界' }),
  meaning: Object.freeze({ plainLabel: '说话节奏', negHint: '简练直给', posHint: '从容铺陈' }),
})

const OBSESSION_PLAIN_PHASE_MAP = Object.freeze({
  incubating: '刚起念 · 暗中留意',
  preparing: '正在暗中积累线索',
  burst: '准备找机会主动开口',
})

function lstatOrNull(p) {
  try {
    return lstatSync(p)
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return null
    throw err
  }
}

function isEqualOrInside(parentDir, childPath) {
  const rel = relative(resolve(parentDir), resolve(childPath))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel))
}

function isStrictlyInside(parentDir, childPath) {
  const rel = relative(resolve(parentDir), resolve(childPath))
  return Boolean(rel && rel !== '.' && rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel))
}

function makeCodeError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

function assertNoSymlinkChain(rootDir, targetPath, { allowMissingLeaf = false, expectDir = false } = {}) {
  if (!rootDir || !targetPath) return { ok: false, reason: 'missing-path', stat: null }
  const absRoot = resolve(rootDir)
  const absTarget = resolve(targetPath)
  if (!isEqualOrInside(absRoot, absTarget)) return { ok: false, reason: 'PATH_ESCAPE', stat: null }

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
      if (allowMissingLeaf) return { ok: true, stat: null, missingLeaf: true }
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
    const st = lstatOrNull(`${dbPath}${ext}`)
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

function inspectReadonlyMemoryStore(paths) {
  if (!paths?.memoryDb || !paths?.dataRoot) return { status: 'unavailable', store: null }
  const check = assertNoSymlinkChain(paths.dataRoot, paths.memoryDb, { allowMissingLeaf: true, expectDir: false })
  if (!check.ok) return { status: 'unavailable', store: null }
  if (!checkSqliteSidecars(paths.memoryDb)) return { status: 'unavailable', store: null }
  if (check.missingLeaf) {
    if (hasAnySqliteSidecar(paths.memoryDb)) return { status: 'unavailable', store: null }
    return { status: 'empty-clean', store: null }
  }
  if (!check.stat) return { status: 'unavailable', store: null }
  try {
    const store = openMemoryStore(paths.memoryDb, { readonly: true })
    return store ? { status: 'open', store } : { status: 'unavailable', store: null }
  } catch {
    return { status: 'unavailable', store: null }
  }
}

function openFreshReadonly(paths) {
  const res = inspectReadonlyMemoryStore(paths)
  return res.status === 'open' ? res.store : null
}

function openWritableStore(paths) {
  if (!paths?.memoryDb || !paths?.dataRoot) return null
  const check = assertNoSymlinkChain(paths.dataRoot, paths.memoryDb, { allowMissingLeaf: true, expectDir: false })
  if (!check.ok) return null
  if (!checkSqliteSidecars(paths.memoryDb)) return null
  try {
    return openMemoryStore(paths.memoryDb)
  } catch {
    return null
  }
}

function closeQuietly(store) {
  try { store?.close?.() } catch { /* ignore */ }
}

function readUtf8NoFollow(rootDir, absPath, maxBytes) {
  const check = assertNoSymlinkChain(rootDir, absPath, { allowMissingLeaf: false, expectDir: false })
  if (!check.ok) {
    if (check.reason === 'SYMLINK_REJECTED' || check.reason === 'PATH_ESCAPE') {
      throw makeCodeError(check.reason, check.reason)
    }
    return null
  }
  const lst = check.stat
  if (!lst || lst.size <= 0) return { text: '', truncated: false }
  const flags = constants.O_RDONLY
    | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
    | (typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0)
  const fd = openSync(absPath, flags)
  try {
    const fst = fstatSync(fd, { bigint: true })
    const lstBig = lstatSync(absPath, { bigint: true })
    if (!fst.isFile() || fst.size <= 0n) return { text: '', truncated: false }
    if (lstBig.ino && fst.ino && (fst.dev !== lstBig.dev || fst.ino !== lstBig.ino)) {
      throw makeCodeError('SYMLINK_REJECTED', 'File changed during open')
    }
    const size = Number(fst.size)
    const cap = Math.min(size, maxBytes)
    const buf = Buffer.allocUnsafe(cap)
    let off = 0
    while (off < cap) {
      const n = readSync(fd, buf, off, cap - off, off)
      if (n <= 0) break
      off += n
    }
    return {
      text: buf.subarray(0, off).toString('utf8').replace(/^\uFEFF/, ''),
      truncated: size > maxBytes,
    }
  } finally {
    closeSync(fd)
  }
}

function sanitizeText(raw, maxLen = 4000) {
  const cleaned = redactSensitiveIdentifiers(String(raw ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')).trim()
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned
}

function sanitizeLine(raw, maxLen = 240) {
  return sanitizeText(raw, maxLen).replace(/\s*\r?\n+\s*/g, ' ').trim()
}

function sanitizeJepaStatus(raw, uiJepaEnabled = true) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const modelIdRaw = typeof s.modelId === 'string' ? s.modelId.trim() : ''
  const safeModelId = SAFE_MODEL_ID_RE.test(modelIdRaw) ? redactSensitiveIdentifiers(modelIdRaw) : 'arupa-jepa'
  const installed = Boolean(s.installed)
  const enabled = Boolean(uiJepaEnabled !== false && s.enabled)
  const ready = Boolean(enabled && s.ready)
  const mode = ready
    ? 'jepa-onnx'
    : (enabled && s.mode === 'jepa-ready' ? 'jepa-ready' : 'm3-fallback')
  const reason = !enabled
    ? (installed ? 'disabled' : (s.reason ? sanitizeLine(s.reason, 64) : 'disabled'))
    : (ready ? null : (s.reason ? sanitizeLine(s.reason, 64) : null))
  return {
    installed,
    enabled,
    ready,
    degraded: !ready,
    mode,
    modelId: safeModelId,
    reason,
  }
}

function readV4DispositionSummary(paths) {
  const dispFile = paths?.state ? join(paths.state, 'latent-v4-disposition.json') : ''
  const empty = { cPersonaCount: 0, voiceRegisterBaseline: '', highTensionClusters: [], updatedAt: null }
  if (!dispFile || !paths?.dataRoot) return empty
  try {
    const res = readUtf8NoFollow(paths.dataRoot, dispFile, 64 * 1024)
    if (!res || !res.text || res.truncated) return empty
    const raw = JSON.parse(res.text)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty
    const count = Number.isInteger(raw?.cPersonaState?.count) && raw.cPersonaState.count >= 0
      ? raw.cPersonaState.count
      : 0
    const voice = typeof raw.voiceRegisterBaseline === 'string'
      ? sanitizeLine(raw.voiceRegisterBaseline, 64)
      : ''
    const clusters = Array.isArray(raw.highTensionClusters)
      ? raw.highTensionClusters
          .filter((hc) => hc && Number.isInteger(hc.clusterId) && typeof hc.postureDelta === 'string' && hc.postureDelta.trim())
          .slice(0, 2)
          .map((hc) => ({
            clusterId: hc.clusterId,
            highTensionRatioPct: Number.isFinite(Number(hc.highTensionRatio)) ? Math.round(Number(hc.highTensionRatio) * 100) : 0,
            postureDelta: sanitizeLine(hc.postureDelta, 48),
          }))
      : []
    const updatedAt = typeof raw.updatedAt === 'string' ? sanitizeLine(raw.updatedAt, 40) : null
    return {
      cPersonaCount: count,
      voiceRegisterBaseline: voice,
      highTensionClusters: clusters,
      updatedAt,
    }
  } catch {
    return empty
  }
}

function readLatentStateEnvelope(paths) {
  const stateFile = paths?.state ? join(paths.state, 'latent-state.json') : ''
  if (!stateFile || !paths?.dataRoot) return { state: createInitialLatentState(), prevPosture: null }
  try {
    const res = readUtf8NoFollow(paths.dataRoot, stateFile, MAX_STATE_BYTES)
    if (!res || !res.text || res.truncated) return { state: createInitialLatentState(), prevPosture: null }
    const raw = JSON.parse(res.text)
    const inner = (raw && typeof raw === 'object' && !Array.isArray(raw) && raw.state && typeof raw.state === 'object' && !Array.isArray(raw.state))
      ? raw.state
      : raw
    const prevPosture = Array.isArray(raw?.prevPosture) && raw.prevPosture.length === 6
      ? raw.prevPosture.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0))
      : null
    return { state: sanitizeLatentState(inner), prevPosture }
  } catch (err) {
    if (err?.code === 'SYMLINK_REJECTED' || err?.code === 'PATH_ESCAPE') throw err
    return { state: createInitialLatentState(), prevPosture: null }
  }
}

function safeWikiRoot(paths) {
  if (!paths?.dataRoot) return ''
  const active = resolveActiveWikiLayout(paths)
  if (!active.rootDir) return ''
  const check = assertNoSymlinkChain(paths.dataRoot, active.rootDir, { allowMissingLeaf: false, expectDir: true })
  return check.ok ? active.rootDir : ''
}

function safeManasLatentDir(paths) {
  if (!paths?.dataRoot || !paths?.manasData) return null
  const dir = join(paths.manasData, 'manas-latent')
  const check = assertNoSymlinkChain(paths.dataRoot, dir, { allowMissingLeaf: false, expectDir: true })
  return check.ok ? dir : null
}

function readObsessionPeek(paths, nowMs = Date.now()) {
  const dormant = {
    active: false,
    state: 'dormant',
    phaseLabel: '当前无特殊起念',
    inRefractory: false,
    anchorCue: '',
    notes: [],
    createdDate: null,
    expiresDate: null,
    refractoryUntilDate: null,
  }
  const obsPath = paths?.state ? join(paths.state, 'latent-obsession.json') : ''
  if (!obsPath || !paths?.dataRoot) return dormant
  try {
    const res = readUtf8NoFollow(paths.dataRoot, obsPath, MAX_OBSESSION_BYTES)
    if (!res || !res.text || res.truncated) return dormant
    const obs = sanitizeObsessionState(JSON.parse(res.text))
    const isExpired = obs.state !== 'dormant' && obs.expiresAt != null && nowMs >= obs.expiresAt
    const effState = isExpired ? 'dormant' : obs.state
    const inRefractory = Boolean(effState === 'dormant' && obs.refractoryUntil != null && nowMs < obs.refractoryUntil)
    const active = Boolean(effState !== 'dormant' && obs.anchorCue)
    const phaseLabel = active
      ? (OBSESSION_PLAIN_PHASE_MAP[effState] ?? '当前无特殊起念')
      : (inRefractory ? '刚聊过 · 冷却沉淀中' : '当前无特殊起念')
    const toDateStr = (ms) => {
      if (!Number.isFinite(ms)) return null
      try { return new Date(ms).toISOString().slice(0, 10) } catch { return null }
    }
    return {
      active,
      state: active ? effState : 'dormant',
      phaseLabel,
      inRefractory,
      anchorCue: active ? sanitizeLine(obs.anchorCue, 100) : '',
      notes: active
        ? obs.notes.map((n) => ({
            text: sanitizeLine(n.text, 160),
            date: toDateStr(n.at) ?? '',
          }))
        : [],
      createdDate: active ? toDateStr(obs.createdAt) : null,
      expiresDate: active ? toDateStr(obs.expiresAt) : null,
      refractoryUntilDate: inRefractory ? toDateStr(obs.refractoryUntil) : null,
    }
  } catch (err) {
    if (err?.code === 'SYMLINK_REJECTED' || err?.code === 'PATH_ESCAPE') throw err
    return dormant
  }
}

export function buildOwnerCosmosFromPaths(paths, { state = null, visual = {}, illuminatedSeeds = [], store = null, factEnabled = true } = {}) {
  let cPersona64 = null
  let selfUtterances = []
  if (paths?.state && paths?.dataRoot) {
    try {
      const dispRaw = readUtf8NoFollow(paths.dataRoot, join(paths.state, 'latent-v4-disposition.json'), MAX_STATE_BYTES)
      if (dispRaw?.text && !dispRaw.truncated) {
        const parsedDisp = JSON.parse(dispRaw.text)
        if (Array.isArray(parsedDisp?.cPersonaState?.cPersona64) && parsedDisp.cPersonaState.cPersona64.length === 64) {
          cPersona64 = parsedDisp.cPersonaState.cPersona64
        }
      }
    } catch (err) {
      if (err?.code === 'SYMLINK_REJECTED' || err?.code === 'PATH_ESCAPE') throw err
    }
    try {
      const uttRaw = readUtf8NoFollow(paths.dataRoot, join(paths.state, 'latent-self-utterances.json'), MAX_STATE_BYTES)
      if (uttRaw?.text && !uttRaw.truncated) {
        const parsedUtt = JSON.parse(uttRaw.text)
        if (Array.isArray(parsedUtt?.items)) selfUtterances = parsedUtt.items.slice(0, 48)
      }
    } catch (err) {
      if (err?.code === 'SYMLINK_REJECTED' || err?.code === 'PATH_ESCAPE') throw err
    }
  }
  let cosmosFacts = []
  let semVecMap = null
  if (factEnabled !== false) {
    const owned = store ? null : openFreshReadonly(paths)
    const active = store || owned
    if (active) {
      try {
        const listed = typeof active.list === 'function' ? active.list({}) : []
        cosmosFacts = listed
          .filter((m) => m && m.valid_to == null && m.status !== 'archived')
          .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || Number(b.importance ?? 0) - Number(a.importance ?? 0) || Number(b.id) - Number(a.id))
          .slice(0, 28)
        if (cosmosFacts.length > 0 && typeof active.getSemanticVecsBatch === 'function') {
          semVecMap = active.getSemanticVecsBatch(cosmosFacts.map((m) => m.id))
        }
      } catch {
        cosmosFacts = []
        semVecMap = null
      } finally {
        if (owned) closeQuietly(owned)
      }
    }
  }
  return buildPureLatentCosmos({
    state,
    visual,
    cPersona64,
    selfUtterances,
    facts: cosmosFacts,
    semVecMap,
    illuminatedSeeds: Array.isArray(illuminatedSeeds) ? illuminatedSeeds.slice(0, 6) : [],
  })
}

function buildSanitizedSnapshot(paths, assistantName, stateEnv) {
  const rootDir = safeWikiRoot(paths)
  const seedManifold = compileSeedManifold(rootDir ? readVaultSeedDocs(rootDir) : [])
  const snap = projectLatentSnapshot(stateEnv.state, {
    assistantName,
    seedManifold,
    prevPosture: stateEnv.prevPosture,
    now: Date.now(),
  })
  const visual = snap?.visual && typeof snap.visual === 'object' ? snap.visual : null
  const safeNumArr = (arr, fallback) => (Array.isArray(arr) && arr.length
    ? arr.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0))
    : fallback)
  const settledness = typeof snap?.settledness === 'string' ? snap.settledness : 'adapting'
  return {
    turnCount: stateEnv.state.turnCount,
    dim: LATENT_DIM,
    settledness,
    settledLabel: PLAIN_SETTLED_MAP[settledness] ?? '自然磨合微调中',
    orientationSummary: sanitizeLine(snap?.orientationSummary ?? '', 240),
    dwellingText: sanitizeText(snap?.dwellingText ?? '', 600),
    uncertaintyNote: sanitizeLine(snap?.uncertaintyNote ?? '', 200),
    trajectoryNote: sanitizeLine(snap?.trajectoryNote ?? '', 200),
    axes: Array.isArray(snap?.axes) ? snap.axes.map((a) => {
      const key = String(a?.id ?? a?.manasKey ?? a?.key ?? '')
      const plain = PLAIN_AXIS_MAP[key] ?? { plainLabel: sanitizeLine(a?.label ?? '', 40), negHint: '', posHint: '' }
      return {
        key,
        label: sanitizeLine(a?.label ?? '', 40),
        plainLabel: plain.plainLabel,
        negHint: plain.negHint,
        posHint: plain.posHint,
        qualitative: sanitizeLine(a?.qualitative ?? '', 80),
      }
    }) : [],
    illuminatedSeeds: Array.isArray(snap?.illuminatedSeeds)
      ? snap.illuminatedSeeds.slice(0, 6).map((s) => ({
          id: sanitizeLine(s?.id ?? '', 40),
          label: sanitizeLine(s?.label ?? s ?? '', 80),
        }))
      : [],
    visual: visual ? {
      posture: safeNumArr(visual.posture, [0, 0, 0, 0, 0, 0]).slice(0, 6),
      prevPosture: Array.isArray(visual.prevPosture) && visual.prevPosture.length === 6
        ? safeNumArr(visual.prevPosture, [0, 0, 0, 0, 0, 0])
        : (stateEnv.prevPosture ?? null),
      dispersion: safeNumArr(visual.dispersion, [0.45, 0.45, 0.45, 0.45, 0.45, 0.45]).slice(0, 6),
      spectrum: safeNumArr(visual.spectrum, []).slice(0, 32),
    } : null,
    cosmos: buildOwnerCosmosFromPaths(paths, {
      state: stateEnv?.state ?? null,
      visual: visual ?? {},
      illuminatedSeeds: Array.isArray(snap?.illuminatedSeeds) ? snap.illuminatedSeeds.slice(0, 6) : [],
      factEnabled: true,
    }),
  }
}

function sanitizeManasCycles(cycles) {
  return (Array.isArray(cycles) ? cycles : []).map((c) => ({
    date: sanitizeLine(c?.date ?? '', 32),
    source: sanitizeLine(c?.source ?? 'latent', 24),
    evolutionAnchor: sanitizeLine(c?.evolutionAnchor ?? '', 240),
    totalObservation: sanitizeText(c?.totalObservation ?? '', 320),
    questions: (Array.isArray(c?.questions) ? c.questions : []).map((q) => ({
      key: sanitizeLine(q?.key ?? '', 24),
      short: sanitizeLine(q?.short ?? '', 8),
      label: sanitizeLine(q?.label ?? '', 24),
      text: sanitizeText(q?.text ?? '', 400),
    })),
  }))
}

function mapFactRow(m) {
  return {
    id: Number(m.id),
    subject: sanitizeLine(m.subject ?? '', 100),
    predicate: sanitizeLine(m.predicate ?? '', 100),
    object: sanitizeLine(m.object ?? '', 240),
    type: sanitizeLine(m.type ?? 'fact', 32),
    dueAt: m.due_at ? sanitizeLine(m.due_at, 40) : null,
    status: sanitizeLine(m.status ?? 'active', 24),
    pinned: Boolean(m.pinned === 1 || m.pinned === true),
    forgetStage: Number(m.forget_stage || 0),
    recallCount: Number(m.recall_count || 0),
    createdAt: m.created_at ? sanitizeLine(m.created_at, 40) : null,
    quote: sanitizeText(m.quote ?? '', 300),
    sourceRef: sanitizeLine(m.source_ref ?? '', 120),
  }
}

function buildFactsPayload(paths, { query = '', band = 'all', deep = false, limit = MAX_FACT_LIST } = {}) {
  const safeBand = VALID_FACT_BANDS.has(band) ? band : 'all'
  const safeQuery = typeof query === 'string' ? query.trim().slice(0, 200) : ''
  const mem = inspectReadonlyMemoryStore(paths)
  if (mem.status === 'empty-clean') {
    return {
      available: true,
      totalCurrent: 0,
      totalAll: 0,
      counts: { pinned: 0, active: 0, fading: 0, archived: 0 },
      band: safeBand,
      query: safeQuery,
      items: [],
    }
  }
  if (mem.status !== 'open' || !mem.store) {
    return {
      available: false,
      totalCurrent: 0,
      totalAll: 0,
      counts: { pinned: 0, active: 0, fading: 0, archived: 0 },
      band: safeBand,
      query: safeQuery,
      items: [],
    }
  }
  const store = mem.store
  try {
    const mt = summarizeMemoryTemperature(store, { limit: 6 })
    const totalAll = typeof store.count === 'function' ? Number(store.count()) : (mt?.totalCurrent ?? 0)
    let rawRows = []
    if (safeQuery) {
      const recalled = recallMemories(store, safeQuery, {
        maxTokens: 1200,
        deep: Boolean(deep || safeBand === 'archived'),
        reinforceHits: false,
      })
      const hits = Array.isArray(recalled?.hits) ? recalled.hits : []
      rawRows = hits.map((h) => (typeof store.get === 'function' ? (store.get(h.id) ?? h) : h))
      if (!rawRows.length && typeof store.list === 'function') {
        const qLower = safeQuery.toLowerCase()
        const allList = store.list({ status: safeBand === 'archived' ? 'archived' : undefined })
        rawRows = allList.filter((m) =>
          `${m.subject ?? ''} ${m.predicate ?? ''} ${m.object ?? ''}`.toLowerCase().includes(qLower),
        )
      }
    } else if (typeof store.list === 'function') {
      rawRows = safeBand === 'archived'
        ? store.list({ status: 'archived' })
        : store.list({})
    }

    const filtered = rawRows.filter((m) => {
      if (!m || m.valid_to != null) return false
      if (safeBand === 'all') return m.status !== 'archived'
      if (safeBand === 'archived') return m.status === 'archived'
      if (safeBand === 'pinned') return m.status !== 'archived' && m.pinned === 1
      if (safeBand === 'fading') return m.status !== 'archived' && m.pinned !== 1 && (m.status === 'dormant' || (m.forget_stage || 0) > 0)
      if (safeBand === 'active') return m.status === 'active' && m.pinned !== 1 && (m.forget_stage || 0) === 0
      return true
    })

    filtered.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || Number(b.importance ?? 0) - Number(a.importance ?? 0) || Number(b.id) - Number(a.id))
    return {
      available: true,
      totalCurrent: mt?.totalCurrent ?? 0,
      totalAll,
      counts: mt?.counts ?? { pinned: 0, active: 0, fading: 0, archived: 0 },
      band: safeBand,
      query: safeQuery,
      items: filtered.slice(0, limit).map(mapFactRow),
    }
  } finally {
    closeQuietly(store)
  }
}

function readSingleWikiDoc(paths, reqPath) {
  const cleanRel = String(reqPath ?? '').replace(/\\/g, '/').trim()
  if (!cleanRel || cleanRel.length > 200) throw makeCodeError('INVALID_ARGS', '文档路径非法')
  if (cleanRel.startsWith('/') || cleanRel.includes(':') || cleanRel.split('/').some((s) => !s || s === '.' || s === '..')) {
    throw makeCodeError('PATH_ESCAPE', '文档路径禁止越界')
  }
  if (!cleanRel.toLowerCase().endsWith('.md')) {
    throw makeCodeError('INVALID_ARGS', '仅支持读取 Markdown 文档')
  }

  let absTarget = ''
  let folder = 'ROOT'
  let folderLabel = '概览'
  if (cleanRel === 'IDENTITY/CORE.md') {
    absTarget = paths.coreMd || join(paths.dataRoot, 'IDENTITY', 'CORE.md')
    folder = 'CORE'
    folderLabel = '静态核'
  } else {
    const active = resolveActiveWikiLayout(paths)
    if (!active.rootDir) throw makeCodeError('NOT_FOUND', '未找到知识库目录')
    absTarget = join(active.rootDir, ...cleanRel.split('/'))
    const seg0 = cleanRel.split('/')[0]
    folder = cleanRel.includes('/') ? seg0 : 'ROOT'
    const labelMap = {
      '01-SELF': '自我',
      '02-BOND': '关系',
      '03-INSIGHTS': '洞察',
      '01-IDENTITY': '身份',
      '02-USER': '关于你',
      '03-RELATIONSHIP': '关系',
      '04-INSIGHTS': '洞察',
      '05-PROJECTS': '项目',
      ROOT: '概览',
    }
    folderLabel = labelMap[folder] ?? folder
  }

  const res = readUtf8NoFollow(paths.dataRoot, absTarget, MAX_WIKI_DOC_BYTES)
  if (!res) throw makeCodeError('NOT_FOUND', '未找到指定文档')
  const titleMatch = /^#\s+(.+?)\s*$/m.exec(res.text)
  const title = sanitizeLine(titleMatch ? titleMatch[1] : basename(cleanRel, '.md'), 120)
  return {
    path: cleanRel,
    folder,
    folderLabel,
    title,
    content: sanitizeText(res.text, MAX_WIKI_DOC_BYTES),
    truncated: res.truncated,
  }
}

function isGeneratedContent(text) {
  const s = String(text ?? '')
  return GENERATED_MARKS.some((m) => s.includes(m))
}

function hasActiveV2Vault(paths) {
  if (!paths?.dataRoot || !paths?.vault) return false
  const active = resolveActiveWikiLayout(paths)
  if (active.layout !== 'v2') return false
  const check = assertNoSymlinkChain(paths.dataRoot, paths.vault, { allowMissingLeaf: true, expectDir: true })
  if (!check.ok) {
    if (check.reason === 'SYMLINK_REJECTED' || check.reason === 'PATH_ESCAPE') {
      throw makeCodeError(check.reason, check.reason)
    }
    return false
  }
  if (!check.stat) return false
  const hasEntryRecursive = (dirPath, depth) => {
    if (depth > 4) return false
    const entries = readdirSync(dirPath)
    for (const name of entries) {
      if (name === '.' || name === '..' || name.startsWith('.')) continue
      const full = join(dirPath, name)
      const st = lstatOrNull(full)
      if (!st) continue
      if (st.isSymbolicLink()) throw makeCodeError('SYMLINK_REJECTED', 'SYMLINK_REJECTED')
      if (st.isFile()) return true
      if (st.isDirectory() && hasEntryRecursive(full, depth + 1)) return true
    }
    return false
  }
  return hasEntryRecursive(paths.vault, 0)
}

function detectHandwrittenFiles(paths) {
  const targets = [
    paths.coreMd || join(paths.dataRoot, 'IDENTITY', 'CORE.md'),
    join(paths.dataRoot, 'IDENTITY', 'IDENTITY.md'),
    join(paths.dataRoot, 'IDENTITY', 'SOUL.md'),
    join(paths.dataRoot, 'WIKI', '01-SELF', '风格与边界.md'),
    join(paths.dataRoot, 'WIKI', '02-BOND', '关系定位.md'),
  ]
  for (const abs of targets) {
    const res = readUtf8NoFollow(paths.dataRoot, abs, MAX_WIKI_DOC_BYTES)
    if (res && res.text.trim() && !isGeneratedContent(res.text)) return true
  }
  const active = resolveActiveWikiLayout(paths)
  if (active.rootDir && (active.layout === 'v3' || active.layout === 'v2')) {
    const scanDir = (dirPath) => {
      const check = assertNoSymlinkChain(paths.dataRoot, dirPath, { allowMissingLeaf: true, expectDir: true })
      if (!check.ok || !check.stat) return false
      for (const name of readdirSync(dirPath)) {
        if (!name.toLowerCase().endsWith('.md')) continue
        const res = readUtf8NoFollow(paths.dataRoot, join(dirPath, name), MAX_WIKI_DOC_BYTES)
        if (res && res.text.trim() && !isGeneratedContent(res.text)) return true
      }
      return false
    }
    if (scanDir(active.rootDir)) return true
    for (const sub of active.dirs) {
      if (scanDir(join(active.rootDir, sub))) return true
    }
  }
  return false
}

function listSiblingPersonas(paths) {
  try {
    if (!paths?.dataRoot) return []
    const absRoot = resolve(paths.dataRoot)
    const parent = dirname(absRoot)
    if (basename(parent).toLowerCase() !== 'personas') return []
    const pst = lstatOrNull(parent)
    if (!pst || pst.isSymbolicLink() || !pst.isDirectory()) return []
    const currentBase = basename(absRoot)
    const out = []
    for (const entry of readdirSync(parent, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || !entry.isDirectory() || entry.name.startsWith('.')) continue
      const candidate = join(parent, entry.name)
      const layout = resolveActiveWikiLayout({ dataRoot: candidate }).layout
      out.push({
        id: sanitizeLine(entry.name, 64),
        layout,
        active: entry.name === currentBase,
      })
    }
    return out.sort((a, b) => a.id.localeCompare(b.id)).slice(0, 32)
  } catch {
    return []
  }
}

function buildMigrationSummary(paths) {
  try {
    const active = resolveActiveWikiLayout(paths)
    if (active.layout === 'v3') {
      return { canMigrate: false, alreadyV3: true, hasVault: false, layout: 'v3', sourceCount: 0, conflictCount: 0, toWriteCount: 0, toArchiveCount: 0 }
    }
    const plan = planMigration(paths.dataRoot)
    const conflictCount = Array.isArray(plan?.conflicts) ? plan.conflicts.length : 0
    const movesCount = Array.isArray(plan?.moves) ? plan.moves.length : 0
    const logsCount = Array.isArray(plan?.legacyLogs) ? plan.legacyLogs.length : 0
    const sourceCount = movesCount + logsCount
    if (plan.alreadyV3 || !plan.hasVault) {
      return {
        canMigrate: false,
        alreadyV3: Boolean(plan.alreadyV3 || active.layout === 'v3'),
        hasVault: Boolean(plan.hasVault),
        layout: active.layout,
        sourceCount,
        conflictCount,
        toWriteCount: 0,
        toArchiveCount: 0,
      }
    }
    const coreCount = plan?.coreAction === 'synthesize' ? 1 : 0
    return {
      canMigrate: conflictCount === 0,
      alreadyV3: false,
      hasVault: true,
      layout: active.layout,
      sourceCount,
      conflictCount,
      toWriteCount: movesCount + logsCount + coreCount,
      toArchiveCount: Array.isArray(plan?.archived) ? plan.archived.length : 0,
    }
  } catch {
    return { canMigrate: false, alreadyV3: false, hasVault: false, layout: 'unknown', sourceCount: 0, conflictCount: 0, toWriteCount: 0, toArchiveCount: 0 }
  }
}

function buildGenesisMarkdownFiles(input) {
  const userName = sanitizeLine(input.userName || '用户', 40) || '用户'
  const assistantName = sanitizeLine(input.assistantName || '助手', 40) || '助手'
  const selfDescription = sanitizeLine(input.selfDescription || '', 200)
  const tone = sanitizeLine(input.tone || '', 160)
  const coreTraits = (Array.isArray(input.coreTraits) ? input.coreTraits : [])
    .map((x) => sanitizeLine(x, 80))
    .filter(Boolean)
    .slice(0, 8)
  const taboos = (Array.isArray(input.taboos) ? input.taboos : [])
    .map((x) => sanitizeLine(x, 80))
    .filter(Boolean)
    .slice(0, 8)

  const mark = GENERATED_MARKS[0]
  const coreSummary = [
    selfDescription || `${assistantName}是与${userName}长期协作与共在的伙伴。`,
    coreTraits.length ? `特质：${coreTraits.slice(0, 4).join('、')}。` : '',
    tone ? `风格：${tone}。` : '',
    taboos.length ? `边界：${taboos.slice(0, 3).join('；')}。` : '',
  ].filter(Boolean).join('\n')

  const coreMd = `${mark}\n# ${assistantName}\n\n${coreSummary}\n`
  const selfAssertions = [
    ...(coreTraits.map((t) => `  - ${t}`)),
    ...(tone ? [`  - 表达风格：${tone}`] : []),
    ...(taboos.map((t) => `  - 边界：${t}`)),
  ]
  const selfMd = [
    '---',
    '断言:',
    ...(selfAssertions.length ? selfAssertions : [`  - 保持清醒、真实与连续记忆`]),
    '---',
    mark,
    '# 风格与边界',
    '',
    selfDescription ? `自我定位：${selfDescription}` : '',
    coreTraits.length ? `\n核心特质：\n${coreTraits.map((t) => `- ${t}`).join('\n')}` : '',
    tone ? `\n说话风格：${tone}` : '',
    taboos.length ? `\n禁忌与边界：\n${taboos.map((t) => `- ${t}`).join('\n')}` : '',
    '',
  ].filter((l) => l !== null).join('\n').replace(/\n{3,}/g, '\n\n')

  const bondMd = [
    '---',
    '断言:',
    `  - ${assistantName}与${userName}建立长期连续的协作与信任`,
    ...(selfDescription ? [`  - ${selfDescription}`] : []),
    '---',
    mark,
    '# 关系定位',
    '',
    `- 对方称呼：${userName}`,
    `- 我的名字：${assistantName}`,
    ...(selfDescription ? [`- 共在定位：${selfDescription}`] : []),
    '',
  ].join('\n')

  return { userName, assistantName, coreMd, selfMd, bondMd }
}

/**
 * 构建跨宿主脱敏 Dashboard ViewModel（严格 < 150 KB、零宿主机绝对路径、零打分、零原始向量）。
 */
export async function buildDashboardViewModel({
  paths,
  turnGate,
  pragmaticEncoder,
  version = '3.1.0',
  hostSurface = 'mcp-app',
  assistantName = '助手',
  userName = '用户',
  selectedWikiPath = '',
  factQuery = '',
  factBand = 'all',
  deepFacts = false,
} = {}) {
  assertMemoryReadAllowed(turnGate, 'arupa_dashboard')
  const ctx = resolveTurnContext(turnGate)
  const isOwner = ctx.valid && ctx.role === 'owner'
  const uiCfg = readRuntimeUiConfig(paths, { userName, assistantName })
  const activeLayout = resolveActiveWikiLayout(paths)
  const wantJepa = uiCfg.jepa.enabled !== false
  pragmaticEncoder?.setEnabled?.(wantJepa)
  if ((isOwner || ctx.role === 'readonly') && wantJepa && pragmaticEncoder?.status?.().enabled && !pragmaticEncoder?.status?.().ready) {
    try { await pragmaticEncoder.ready?.() } catch { /* fail-soft */ }
  }
  const jepa = sanitizeJepaStatus(pragmaticEncoder?.status?.(), wantJepa)

  const stateEnv = readLatentStateEnvelope(paths)
  const facts = buildFactsPayload(paths, { query: factQuery, band: factBand, deep: deepFacts })

  let observatory
  if (isOwner) {
    const snapshot = buildSanitizedSnapshot(paths, uiCfg.assistantName, stateEnv)
    const manasDir = safeManasLatentDir(paths)
    const manas = manasDir ? sanitizeManasCycles(readLatentManasCycles(manasDir, { maxCycles: 6 })) : []
    const obsession = readObsessionPeek(paths)
    observatory = { restricted: false, snapshot, manas, obsession }
  } else {
    observatory = {
      restricted: true,
      hint: '当前为只读非本人视角，潜态星图与状态坍缩仅对本人开放。',
      snapshot: null,
      manas: [],
      obsession: null,
    }
  }

  const wikiRaw = buildWikiView(paths, { maxFiles: 48, maxBytesPerFile: 12288, maxTotalChars: 96000 })
  const docsMeta = (Array.isArray(wikiRaw?.docs) ? wikiRaw.docs : []).map((d) => ({
    path: sanitizeLine(d.path, 200),
    folder: sanitizeLine(d.folder, 40),
    folderLabel: sanitizeLine(d.folderLabel, 40),
    title: sanitizeLine(d.title, 120),
    updatedAt: d.updatedAt ? sanitizeLine(d.updatedAt, 32) : null,
    excerpt: sanitizeLine(d.excerpt, 140),
  }))

  let activeDoc = null
  const preferredPath = selectedWikiPath || (docsMeta[0]?.path ?? '')
  if (preferredPath) {
    try {
      activeDoc = readSingleWikiDoc(paths, preferredPath)
    } catch {
      const firstFull = wikiRaw?.docs?.[0]
      if (firstFull) {
        activeDoc = {
          path: sanitizeLine(firstFull.path, 200),
          folder: sanitizeLine(firstFull.folder, 40),
          folderLabel: sanitizeLine(firstFull.folderLabel, 40),
          title: sanitizeLine(firstFull.title, 120),
          content: sanitizeText(firstFull.content, MAX_WIKI_DOC_BYTES),
          truncated: Boolean(firstFull.truncated),
        }
      }
    }
  }

  const coreRes = paths?.dataRoot
    ? readUtf8NoFollow(paths.dataRoot, paths.coreMd || join(paths.dataRoot, 'IDENTITY', 'CORE.md'), MAX_CORE_BYTES)
    : null
  const corePreview = coreRes ? sanitizeText(coreRes.text, MAX_CORE_BYTES) : ''

  return {
    header: {
      title: '无相 · Arupa',
      codename: '视界 / Event Horizon',
      version: sanitizeLine(version, 32),
      hostSurface: sanitizeLine(hostSurface, 32),
      role: ctx.role,
      writable: isOwner,
      layout: activeLayout.layout,
      turnCount: stateEnv.state.turnCount,
      factCount: facts.totalCurrent,
      latentMode: uiCfg.latent.mode,
      jepa,
    },
    observatory,
    whitebox: {
      wiki: {
        layout: wikiRaw?.layout ?? activeLayout.layout,
        docCount: docsMeta.length,
        folders: Array.isArray(wikiRaw?.folders) ? wikiRaw.folders : [],
        docs: docsMeta,
        activeDoc,
      },
      facts,
    },
    persona: {
      config: uiCfg,
      corePreview,
      hasHandwrittenFiles: detectHandwrittenFiles(paths),
      rollLocked: isPersonaRollLocked(paths).locked,
      v4Disposition: isOwner
        ? readV4DispositionSummary(paths)
        : { cPersonaCount: 0, voiceRegisterBaseline: '', highTensionClusters: [], updatedAt: null },
      personas: listSiblingPersonas(paths),
    },
    runtime: {
      jepa,
      proactive: getProactiveStatusView(paths, { uiConfig: uiCfg }),
      migration: buildMigrationSummary(paths),
      capabilities: {
        hostSurface: sanitizeLine(hostSurface, 32),
        writable: isOwner,
        showProactiveControls: true,
      },
    },
  }
}

/**
 * 执行来自 MCP App / `arupa ui` / CLI 菜单的统一动作请求。
 */
export async function handleUiAction({
  action,
  params = {},
  paths,
  turnGate,
  pragmaticEncoder,
  version = '3.1.0',
  hostSurface = 'mcp-app',
  assistantName = '助手',
  userName = '用户',
  withLock = async (fn) => fn(),
} = {}) {
  const act = typeof action === 'string' ? action.trim() : ''
  const p = params && typeof params === 'object' && !Array.isArray(params) ? params : {}

  try {
    if (act === 'load_state') {
      assertMemoryReadAllowed(turnGate, 'ui:load_state')
      const view = await buildDashboardViewModel({
        paths,
        turnGate,
        pragmaticEncoder,
        version,
        hostSurface,
        assistantName,
        userName,
        selectedWikiPath: typeof p.path === 'string' ? p.path : '',
        factQuery: typeof p.query === 'string' ? p.query : '',
        factBand: typeof p.band === 'string' ? p.band : 'all',
        deepFacts: p.deep === true,
      })
      return { ok: true, action: act, view }
    }

    if (act === 'read_wiki_doc') {
      assertMemoryReadAllowed(turnGate, 'ui:read_wiki_doc')
      const doc = readSingleWikiDoc(paths, p.path)
      return { ok: true, action: act, doc }
    }

    if (act === 'search_facts') {
      assertMemoryReadAllowed(turnGate, 'ui:search_facts')
      const facts = buildFactsPayload(paths, {
        query: typeof p.query === 'string' ? p.query : '',
        band: typeof p.band === 'string' ? p.band : 'all',
        deep: p.deep === true,
      })
      return { ok: true, action: act, facts }
    }

    if (act === 'plan_migration') {
      assertMemoryReadAllowed(turnGate, 'ui:plan_migration')
      return { ok: true, action: act, migration: buildMigrationSummary(paths) }
    }

    if (act === 'observe_collapse') {
      assertOwnerTurn(turnGate, 'ui:observe_collapse')
      const uiCfg = readRuntimeUiConfig(paths, { userName, assistantName })
      const stateEnv = readLatentStateEnvelope(paths)
      const snapshot = buildSanitizedSnapshot(paths, uiCfg.assistantName, stateEnv)
      const manasDir = safeManasLatentDir(paths)
      const manas = manasDir ? sanitizeManasCycles(readLatentManasCycles(manasDir, { maxCycles: 6 })) : []
      const obsession = readObsessionPeek(paths)
      return {
        ok: true,
        action: act,
        collapsedAt: new Date().toISOString(),
        snapshot,
        manas,
        obsession,
      }
    }

    if (act === 'toggle_pin') {
      assertOwnerTurn(turnGate, 'ui:toggle_pin')
      if (!Number.isInteger(p.id) || p.id <= 0 || typeof p.pinned !== 'boolean') {
        return { ok: false, code: 'INVALID_ARGS', error: 'id 必须为正整数且 pinned 必须为布尔值' }
      }
      return await withLock(async () => {
        const store = openWritableStore(paths)
        if (!store) return { ok: false, code: 'MEMORY_UNAVAILABLE', error: '事实记忆库不可写' }
        try {
          const existing = store.get(p.id)
          if (!existing) return { ok: false, code: 'NOT_FOUND', error: `未找到记忆 #${p.id}` }
          if (existing.valid_to != null) return { ok: false, code: 'ALREADY_SUPERSEDED', error: `记忆 #${p.id} 已被取代` }
          store.setPinnedById(p.id, p.pinned)
        } finally {
          closeQuietly(store)
        }
        const facts = buildFactsPayload(paths, {
          query: typeof p.query === 'string' ? p.query : '',
          band: typeof p.band === 'string' ? p.band : 'all',
        })
        return { ok: true, action: act, id: p.id, pinned: p.pinned, facts }
      })
    }

    if (act === 'archive_fact') {
      assertOwnerTurn(turnGate, 'ui:archive_fact')
      if (!Number.isInteger(p.id) || p.id <= 0) {
        return { ok: false, code: 'INVALID_ARGS', error: 'id 必须为正整数' }
      }
      return await withLock(async () => {
        const store = openWritableStore(paths)
        if (!store) return { ok: false, code: 'MEMORY_UNAVAILABLE', error: '事实记忆库不可写' }
        try {
          const existing = store.get(p.id)
          if (!existing) return { ok: false, code: 'NOT_FOUND', error: `未找到记忆 #${p.id}` }
          if (existing.valid_to != null) return { ok: false, code: 'ALREADY_SUPERSEDED', error: `记忆 #${p.id} 已被取代` }
          store.archiveById(p.id)
        } finally {
          closeQuietly(store)
        }
        const facts = buildFactsPayload(paths, {
          query: typeof p.query === 'string' ? p.query : '',
          band: typeof p.band === 'string' ? p.band : 'all',
        })
        return { ok: true, action: act, id: p.id, facts }
      })
    }

    if (act === 'save_settings') {
      assertOwnerTurn(turnGate, 'ui:save_settings')
      const patch = p.settings && typeof p.settings === 'object' ? p.settings : p
      const config = await withLock(async () => writeRuntimeUiConfig(paths, patch, { userName, assistantName }))
      const wantJepa = config.jepa.enabled !== false
      pragmaticEncoder?.setEnabled?.(wantJepa)
      if (wantJepa && pragmaticEncoder?.status?.().enabled && !pragmaticEncoder?.status?.().ready) {
        try { await pragmaticEncoder.ready?.() } catch { /* fail-soft */ }
      }
      const jepa = sanitizeJepaStatus(pragmaticEncoder?.status?.(), wantJepa)
      return { ok: true, action: act, config, jepa }
    }

    if (act === 'genesis_persona') {
      assertOwnerTurn(turnGate, 'ui:genesis_persona')
      const g = p.genesis && typeof p.genesis === 'object' ? p.genesis : p
      const selfDescription = typeof g.selfDescription === 'string' ? g.selfDescription.trim() : ''
      const coreTraits = Array.isArray(g.coreTraits)
        ? g.coreTraits.map((x) => String(x ?? '').trim()).filter(Boolean)
        : (typeof g.coreTraits === 'string' ? g.coreTraits.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) : [])
      if (!selfDescription && !coreTraits.length) {
        return { ok: false, code: 'INVALID_ARGS', error: '请至少填写「一句话自我定位」或一条「核心性格特质」' }
      }
      const overwriteWithBackup = Boolean(g.overwriteWithBackup === true || p.overwriteWithBackup === true)

      return await withLock(async () => {
        if (hasActiveV2Vault(paths)) {
          return {
            ok: false,
            code: 'V2_VAULT_NEEDS_MIGRATION',
            error: '检测到旧版 V2 VAULT 记忆目录；为防止新建 WIKI/ 遮蔽既有记忆，请先在「运行与诊断」中执行 V2 → V3 零损迁移。',
          }
        }
        const corePath = paths.coreMd || join(paths.dataRoot, 'IDENTITY', 'CORE.md')
        const selfPath = join(paths.dataRoot, 'WIKI', '01-SELF', '风格与边界.md')
        const bondPath = join(paths.dataRoot, 'WIKI', '02-BOND', '关系定位.md')
        const targetPaths = [corePath, selfPath, bondPath]

        for (const tp of targetPaths) {
          const chk = assertNoSymlinkChain(paths.dataRoot, tp, { allowMissingLeaf: true, expectDir: false })
          if (!chk.ok) throw makeCodeError(chk.reason, '目标路径校验失败')
        }

        const handwritten = []
        for (const tp of targetPaths) {
          const existing = readUtf8NoFollow(paths.dataRoot, tp, MAX_WIKI_DOC_BYTES)
          if (existing && existing.text.trim() && !isGeneratedContent(existing.text)) {
            handwritten.push(basename(tp))
          }
        }
        if (handwritten.length > 0 && !overwriteWithBackup) {
          return {
            ok: false,
            code: 'HANDWRITTEN_PROTECTED',
            error: `检测到手写人格文件（${handwritten.join('、')}），已拒写保护。如确需重新初始化空白人格，请勾选「备份后覆写」。`,
          }
        }

        if (handwritten.length > 0 && overwriteWithBackup) {
          const stamp = `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${randomBytes(3).toString('hex')}`
          const snapDir = join(paths.dataRoot, 'IDENTITY', 'SNAPSHOTS', stamp)
          const snapCheck = assertNoSymlinkChain(paths.dataRoot, snapDir, { allowMissingLeaf: true, expectDir: true })
          if (!snapCheck.ok) throw makeCodeError(snapCheck.reason, '备份路径校验失败')
          mkdirSync(snapDir, { recursive: true })
          for (const tp of targetPaths) {
            const st = lstatOrNull(tp)
            if (st && st.isFile() && !st.isSymbolicLink()) {
              copyFileSync(tp, join(snapDir, basename(tp)))
            }
          }
        }

        const built = buildGenesisMarkdownFiles({
          userName: g.userName ?? userName,
          assistantName: g.assistantName ?? assistantName,
          selfDescription,
          coreTraits,
          tone: g.tone,
          taboos: Array.isArray(g.taboos)
            ? g.taboos
            : (typeof g.taboos === 'string' ? g.taboos.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) : []),
        })

        mkdirSync(dirname(corePath), { recursive: true })
        mkdirSync(dirname(selfPath), { recursive: true })
        mkdirSync(dirname(bondPath), { recursive: true })
        writeFileAtomicSync(corePath, built.coreMd)
        writeFileAtomicSync(selfPath, built.selfMd)
        writeFileAtomicSync(bondPath, built.bondMd)
        writeRuntimeUiConfig(paths, { userName: built.userName, assistantName: built.assistantName }, { userName, assistantName })
        lockPersonaRoll(paths, { reason: 'genesis-ui' })
        if (!lstatOrNull(paths.memoryDb)) {
          const initStore = openWritableStore(paths)
          closeQuietly(initStore)
        }

        const view = await buildDashboardViewModel({
          paths,
          turnGate,
          pragmaticEncoder,
          version,
          hostSurface,
          assistantName: built.assistantName,
          userName: built.userName,
        })
        return { ok: true, action: act, view }
      })
    }

    if (act === 'apply_migration') {
      assertOwnerTurn(turnGate, 'ui:apply_migration')
      const res = await withLock(async () => applyMigration(paths.dataRoot))
      const view = await buildDashboardViewModel({
        paths,
        turnGate,
        pragmaticEncoder,
        version,
        hostSurface,
        assistantName,
        userName,
      })
      const migrated = res?.status === 'migrated'
      const writtenCount = (Number(res?.migratedCount) || 0) + (res?.coreSynthesized ? 1 : 0)
      const archivedCount = Number(res?.archivedCount) || 0
      return {
        ok: true,
        action: act,
        status: typeof res?.status === 'string' ? res.status : 'unknown',
        migrated,
        writtenCount,
        archivedCount,
        view,
      }
    }

    if (act === 'roll_persona_seed') {
      assertOwnerTurn(turnGate, 'ui:roll_persona_seed')
      return await withLock(async () => {
        const res = rollPersonaSeedForWorkspace(paths, {
          seed: p.seed,
          apply: p.apply === true,
          assistantName,
          userName,
        })
        if (!res.ok) return res
        if (res.applied) {
          const view = await buildDashboardViewModel({
            paths,
            turnGate,
            pragmaticEncoder,
            version,
            hostSurface,
            assistantName,
            userName,
          })
          return { ...res, action: act, view }
        }
        return { ...res, action: act }
      })
    }

    if (act === 'reset_factory_persona') {
      assertOwnerTurn(turnGate, 'ui:reset_factory_persona')
      return await withLock(async () => {
        const token = typeof p.confirmToken === 'string' ? p.confirmToken : ''
        const res = resetFactoryPersona(paths, { confirmToken: token })
        if (!res.ok) return res
        const view = await buildDashboardViewModel({
          paths,
          turnGate,
          pragmaticEncoder,
          version,
          hostSurface,
          assistantName,
          userName,
        })
        return { ...res, action: act, view }
      })
    }

    return { ok: false, code: 'INVALID_ARGS', error: `未知 UI 动作: ${sanitizeLine(act, 64)}` }
  } catch (err) {
    const code = typeof err?.code === 'string' && err.code ? err.code : 'INTERNAL_ERROR'
    const safeMsg = code === 'INTERNAL_ERROR'
      ? '操作失败'
      : sanitizeLine(err?.message ?? code, 180)
    return { ok: false, code, error: safeMsg }
  }
}
