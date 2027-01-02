/**
 * Arupa 3.0 AGY 生命周期 Hooks 与单轮潜态步进处理器（零外部依赖、零 MCP 循环依赖）。
 *
 * 严格遵循 AGY `hooks.md` protojson 契约（仅返回 camelCase 合法字段，零未知顶层键）：
 *   - `SessionStart`  ：owner/readonly 注入脱敏 `IDENTITY/CORE.md`；peer_bot/handoff/非法角色返回 `{}`；
 *   - `PreInvocation` ：仅 `invocationNum === 0` 且 owner 回合触发 `arupaTurnStep`，严格幂等，仅回尾部客观碎片/自示范；
 *   - `Stop`          ：检查 `continuationActive` 防死循环，owner 回合从 `transcriptPath` 提取助手回复落入自言池并标记 idle；
 *   - `buildObserveUserMarkdown(core, opts)`：返回 `{ systemMessage: { systemMessage: '', metadata: { user_markdown } } }`（用户可见、模型 0 token）。
 */

import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path'
import { resolvePaths } from '../paths.js'
import { createLatentEngine } from '../latent-engine.js'
import { classifyTpnVsDmnTurn, redactSensitiveIdentifiers } from '../latent/index.js'
import { openMemoryStore, rankFacts } from '../memory/core.js'
import { assertOwnerTurn, resolveTurnContext } from '../ports/core.js'
import { detectClientSurface, resolveAgyDataRoot, resolveAgyTurnGate } from './env-gate.js'
import { hasStopKey, hasTurnKey, readHookCursor, recordHookTurnKey, withArupaWriterLock } from './turn-lock.js'
import { readRuntimeUiConfig } from '../ui/index.js'
import {
  isHeartbeatSyntheticInput,
  recordProactiveHumanTurn,
  recordProactiveTurnStop,
  runPeriodicMemoryDecay,
} from '../proactive/core.js'

const MAX_CORE_BYTES = 4096
const MAX_TRANSCRIPT_TAIL_BYTES = 256 * 1024
const MAX_SUFFIX_CHARS = 1800
const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g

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

function assertNoSymlinkAncestors(absFile) {
  const parsed = parsePath(absFile)
  const segs = absFile.slice(parsed.root.length).split(/[\\/]+/).filter(Boolean)
  let cur = parsed.root
  for (const seg of segs) {
    cur = join(cur, seg)
    const st = lstatOrNull(cur)
    if (!st) return { ok: false, stat: null, reason: 'missing' }
    if (st.isSymbolicLink()) return { ok: false, stat: null, reason: 'symlink-rejected' }
  }
  const leaf = lstatOrNull(absFile)
  if (!leaf || !leaf.isFile()) return { ok: false, stat: null, reason: 'not-file' }
  return { ok: true, stat: leaf, reason: null }
}

function readUtf8NoFollowRange(filePath, { maxBytes, fromTail = false } = {}) {
  const abs = resolve(filePath)
  const check = assertNoSymlinkAncestors(abs)
  if (!check.ok || !check.stat) return null
  const lst = check.stat
  if (lst.size <= 0) return ''
  const flags = constants.O_RDONLY
    | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
    | (typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0)
  const fd = openSync(abs, flags)
  try {
    const fst = fstatSync(fd)
    if (!fst.isFile() || fst.size <= 0) return ''
    if (lst.ino && fst.ino && (fst.dev !== lst.dev || fst.ino !== lst.ino)) return null
    const readLen = Math.min(fst.size, maxBytes)
    const startOffset = fromTail && fst.size > readLen ? fst.size - readLen : 0
    const buf = Buffer.allocUnsafe(readLen)
    let off = 0
    while (off < readLen) {
      const n = readSync(fd, buf, off, readLen - off, startOffset + off)
      if (n <= 0) break
      off += n
    }
    return buf.subarray(0, off).toString('utf8')
  } finally {
    closeSync(fd)
  }
}

function sanitizeText(raw, maxChars = MAX_SUFFIX_CHARS) {
  const stripped = String(raw ?? '').replace(CONTROL_CHARS_RE, '').trim()
  if (!stripped) return ''
  const redacted = redactSensitiveIdentifiers(stripped)
  return redacted.length > maxChars ? `${redacted.slice(0, maxChars)}…` : redacted
}

function shortHash(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex').slice(0, 16)
}

function resolvePathsFromOpts(opts = {}) {
  if (opts.paths && typeof opts.paths === 'object') return opts.paths
  const dataRoot = resolveAgyDataRoot(opts, opts.env)
  return resolvePaths({ dataRoot, assistantName: opts.assistantName })
}

/** 安全读取 `IDENTITY/CORE.md`（逐段拒 symlink、`O_NOFOLLOW` + inode 校验、先剥控制字符再脱敏） */
export function readSafeCoreForSession(paths) {
  const corePath = paths?.coreMd || (paths?.identity ? join(paths.identity, 'CORE.md') : '')
  if (!corePath || !paths?.dataRoot) return ''
  const absRoot = resolve(paths.dataRoot)
  const absCore = resolve(corePath)
  if (!isEqualOrInside(absRoot, absCore)) return ''
  const raw = readUtf8NoFollowRange(absCore, { maxBytes: MAX_CORE_BYTES, fromTail: false })
  if (!raw) return ''
  try {
    if (!isEqualOrInside(realpathSync(absRoot), realpathSync(absCore))) return ''
  } catch {
    return ''
  }
  return sanitizeText(raw, MAX_CORE_BYTES)
}

function extractTextFromTranscriptEntry(entry) {
  if (!entry || typeof entry !== 'object') return ''
  const msg = entry.message && typeof entry.message === 'object' ? entry.message : entry
  const role = String(msg.role ?? entry.role ?? entry.type ?? '').trim().toLowerCase()
  const isAssistant = role === 'assistant' || role === 'model' || role === 'agent' || role === 'planner_response' || role === 'cortex_step_type_planner_response'
  if (!isAssistant) return ''
  if (typeof msg.text === 'string' && msg.text.trim()) return msg.text.trim()
  if (typeof msg.response === 'string' && msg.response.trim()) return msg.response.trim()
  const pr = (msg.plannerResponse && typeof msg.plannerResponse === 'object')
    ? msg.plannerResponse
    : ((entry.plannerResponse && typeof entry.plannerResponse === 'object') ? entry.plannerResponse : null)
  if (pr) {
    if (typeof pr.modifiedResponse === 'string' && pr.modifiedResponse.trim()) return pr.modifiedResponse.trim()
    if (typeof pr.response === 'string' && pr.response.trim()) return pr.response.trim()
  }
  const content = msg.content
  if (typeof content === 'string' && content.trim()) return content.trim()
  if (Array.isArray(content)) {
    const joined = content
      .filter((b) => b && (b.type === 'text' || typeof b.text === 'string'))
      .map((b) => String(b.text ?? ''))
      .join('\n')
      .trim()
    if (joined) return joined
  }
  return ''
}

function resolveAllowedTranscriptRoots(opts = {}) {
  const home = typeof opts.homeDir === 'string' && opts.homeDir.trim() ? opts.homeDir.trim() : homedir()
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env
  const roots = [
    join(home, '.gemini', 'antigravity'),
    join(home, '.gemini', 'antigravity-cli'),
    join(home, '.gemini', 'antigravity-ide'),
  ]
  if (Array.isArray(opts.allowedTranscriptRoots)) {
    for (const r of opts.allowedTranscriptRoots) {
      if (typeof r === 'string' && r.trim()) roots.push(r.trim())
    }
  }
  const fromEnv = typeof env.ARUPA_ALLOWED_TRANSCRIPT_ROOTS === 'string'
    ? env.ARUPA_ALLOWED_TRANSCRIPT_ROOTS.split(delimiter)
    : []
  for (const r of fromEnv) {
    if (r.trim()) roots.push(r.trim())
  }
  return roots
}

function isInsideAllowedTranscriptRoot(absFile, opts = {}) {
  let realFile
  try {
    realFile = realpathSync(absFile)
  } catch {
    return false
  }
  for (const rawRoot of resolveAllowedTranscriptRoots(opts)) {
    try {
      const absRoot = resolve(rawRoot)
      const st = lstatOrNull(absRoot)
      if (!st || st.isSymbolicLink() || !st.isDirectory()) continue
      const realRoot = realpathSync(absRoot)
      if (isEqualOrInside(realRoot, realFile) && realFile !== realRoot) return true
    } catch {
      continue
    }
  }
  return false
}

/** 安全读取 AGY JSONL `transcriptPath` 尾部并提取最新一条助手回复（限定允许目录与 `.jsonl`） */
export function extractLatestAssistantReplyFromTranscript(transcriptPath, opts = {}) {
  if (typeof transcriptPath !== 'string' || !transcriptPath.trim()) return null
  const abs = resolve(transcriptPath)
  if (!abs.toLowerCase().endsWith('.jsonl')) return null
  let raw
  try {
    const check = assertNoSymlinkAncestors(abs)
    if (!check.ok || !check.stat) return null
    if (!isInsideAllowedTranscriptRoot(abs, opts)) return null
    raw = readUtf8NoFollowRange(abs, { maxBytes: MAX_TRANSCRIPT_TAIL_BYTES, fromTail: true })
  } catch {
    return null
  }
  if (!raw) return null
  const lines = raw.split(/\r?\n/)
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim()
    if (!line || !line.startsWith('{')) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    const text = extractTextFromTranscriptEntry(entry)
    if (!text) continue
    const rawStepIdx = entry.step_index ?? entry.stepIdx ?? entry.step_idx
    let stepIndex = null
    if (Number.isSafeInteger(rawStepIdx) && rawStepIdx >= 0) {
      stepIndex = rawStepIdx
    } else if (typeof rawStepIdx === 'string' && /^\d+$/.test(rawStepIdx.trim())) {
      const parsedIdx = Number(rawStepIdx.trim())
      if (Number.isSafeInteger(parsedIdx) && parsedIdx >= 0) stepIndex = parsedIdx
    }
    const rawId = typeof entry.id === 'string' && entry.id.trim()
      ? entry.id.trim()
      : (Number.isSafeInteger(entry.id) && entry.id >= 0 ? String(entry.id) : '')
    const stepKey = (stepIndex !== null ? String(stepIndex) : (rawId || shortHash(text))).slice(0, 64)
    return { text: sanitizeText(text, 1200), stepKey, stepIndex }
  }
  return null
}

/** 安全提取 `transcriptPath` 尾部最近 `maxItems` 条先验对话文本（排除本轮触发回复与步进索引，含符号链接拒绝） */
export function extractRecentHistoryFromTranscript(transcriptPath, opts = {}, maxItems = 3) {
  if (typeof transcriptPath !== 'string' || !transcriptPath.trim()) return []
  const abs = resolve(transcriptPath)
  if (!abs.toLowerCase().endsWith('.jsonl')) return []
  let raw
  try {
    const check = assertNoSymlinkAncestors(abs)
    if (!check.ok || !check.stat) return []
    if (!isInsideAllowedTranscriptRoot(abs, opts)) return []
    raw = readUtf8NoFollowRange(abs, { maxBytes: MAX_TRANSCRIPT_TAIL_BYTES, fromTail: true })
  } catch {
    return []
  }
  if (!raw) return []
  const cap = Number.isInteger(maxItems) && maxItems > 0 ? Math.min(maxItems, 6) : 3
  const beforeStepIdx = Number.isSafeInteger(opts.beforeStepIndex) ? opts.beforeStepIndex : null
  const excludeReplyClean = typeof opts.excludeReplyText === 'string' && opts.excludeReplyText.trim()
    ? sanitizeText(opts.excludeReplyText, 240)
    : ''
  const excludePromptClean = typeof opts.excludePromptText === 'string' && opts.excludePromptText.trim()
    ? sanitizeText(opts.excludePromptText, 240)
    : ''
  const lines = raw.split(/\r?\n/)
  const out = []
  let skippedCurrentReply = !excludeReplyClean
  let skippedCurrentPrompt = !excludePromptClean
  for (let i = lines.length - 1; i >= 0 && out.length < cap; i--) {
    const line = lines[i].trim()
    if (!line || !line.startsWith('{')) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    const rawStepIdx = entry.step_index ?? entry.stepIdx ?? entry.step_idx
    const entryStepIdx = Number.isSafeInteger(rawStepIdx)
      ? rawStepIdx
      : (typeof rawStepIdx === 'string' && /^\d+$/.test(rawStepIdx.trim()) ? Number(rawStepIdx.trim()) : null)
    if (beforeStepIdx !== null && entryStepIdx !== null && entryStepIdx >= beforeStepIdx) {
      continue
    }
    const msg = entry?.message && typeof entry.message === 'object' ? entry.message : entry
    if (!msg || typeof msg !== 'object') continue
    const role = String(msg.role ?? entry.role ?? entry.type ?? '').trim().toLowerCase()
    const isUserRole = role === 'user' || role === 'human'
    const isAssistantRole = role === 'assistant' || role === 'model' || role === 'agent' || role === 'planner_response' || role === 'cortex_step_type_planner_response'
    if (!isUserRole && !isAssistantRole) continue
    let txt = ''
    if (typeof msg.text === 'string' && msg.text.trim()) txt = msg.text.trim()
    else if (typeof msg.response === 'string' && msg.response.trim()) txt = msg.response.trim()
    else if (typeof msg.content === 'string' && msg.content.trim()) txt = msg.content.trim()
    else if (Array.isArray(msg.content)) {
      txt = msg.content.filter((b) => b && (b.type === 'text' || typeof b.text === 'string')).map((b) => String(b.text ?? '')).join('\n').trim()
    }
    if (!txt) {
      const aTxt = extractTextFromTranscriptEntry(entry)
      if (aTxt) txt = aTxt
    }
    if (!txt) continue
    const cleaned = sanitizeText(txt, 240)
    if (!cleaned) continue
    if (!skippedCurrentReply && isAssistantRole && cleaned === excludeReplyClean) {
      skippedCurrentReply = true
      continue
    }
    if (!skippedCurrentPrompt && isUserRole && cleaned === excludePromptClean) {
      skippedCurrentPrompt = true
      continue
    }
    out.push(cleaned)
  }
  return out.reverse()
}

function openSafeReadonlyMemoryStore(paths) {
  if (!paths?.memoryDb || !paths?.dataRoot) return null
  const absDb = resolve(paths.memoryDb)
  const absRoot = resolve(paths.dataRoot)
  if (!isEqualOrInside(absRoot, absDb)) return null
  const dbCheck = assertNoSymlinkAncestors(absDb)
  if (!dbCheck.ok) return null
  for (const ext of ['-wal', '-shm', '-journal']) {
    const st = lstatOrNull(`${absDb}${ext}`)
    if (st && (st.isSymbolicLink() || !st.isFile())) return null
  }
  try { return openMemoryStore(absDb, { readonly: true }) } catch { return null }
}

function loadReadonlyFactCandidates(paths, query = '', now = Date.now()) {
  const store = openSafeReadonlyMemoryStore(paths)
  if (!store) return []
  try {
    const rows = typeof store.listGists === 'function' ? store.listGists() : []
    if (!Array.isArray(rows) || rows.length === 0) return []
    const active = rows.filter((g) => g && g.valid_to == null && g.status !== 'archived')
    if (active.length <= 128 || !query) return active.slice(0, 128)
    return rankFacts(active, query, now).slice(0, 128)
  } catch { return [] } finally { try { store.close() } catch {} }
}

function buildEngineForAgy(paths, opts = {}) {
  const uiCfg = opts.uiConfig ?? readRuntimeUiConfig(paths)
  return createLatentEngine({
    paths,
    getMode: () => uiCfg.latent.mode,
    isAssociativePrimingEnabled: () => uiCfg.latent.associativePriming,
    isSelfUtteranceSeedsEnabled: () => uiCfg.latent.selfUtteranceSeeds,
    isSedimentEnabled: () => uiCfg.latent.sedimentEnabled,
    isContextReinstatementEnabled: () => uiCfg.latent.contextReinstatement,
    isSemanticBridgeEnabled: () => uiCfg.latent.semanticBridge,
    isNonlinearDynamicsEnabled: () => uiCfg.latent.nonlinearDynamics,
    isObsessionEnabled: () => uiCfg.latent.obsessionEnabled !== false,
    enableEventLog: opts.enableEventLog !== false,
    getActiveFactDocs: () => {
      const store = openSafeReadonlyMemoryStore(paths)
      if (!store) return []
      try { return typeof store.listActiveGistTexts === 'function' ? store.listActiveGistTexts() : [] } catch { return [] } finally { try { store.close() } catch {} }
    },
    getActiveFactRevision: () => {
      const store = openSafeReadonlyMemoryStore(paths)
      if (!store) return ''
      try { return typeof store.activeRevision === 'function' ? store.activeRevision() : '' } catch { return '' } finally { try { store.close() } catch {} }
    },
    getContextSigStats: () => {
      const store = openSafeReadonlyMemoryStore(paths)
      if (!store) return null
      try { return typeof store.getContextSigStats === 'function' ? store.getContextSigStats() : null } catch { return null } finally { try { store.close() } catch {} }
    },
  })
}

function buildHookInjectSteps(text, showHookInjection = false) {
  if (!text) return {}
  if (showHookInjection === true) {
    return {
      injectSteps: [
        { systemMessage: { systemMessage: text } },
      ],
    }
  }
  return {
    injectSteps: [
      { ephemeralMessage: text },
    ],
  }
}

/**
 * 宿主无关单轮潜态步进（供 `PreInvocation` Hook 与 MCP `arupa_turn_step` 共用）。
 * - 强制 `owner` 权限；
 * - 跨进程单写者锁 + `turnKey` 幂等去重；
 * - 输出仅含脱敏尾部客观碎片与 `K_110` 自示范（0 原始向量、0 打分、0 宿主路径）。
 */
export async function arupaTurnStep(opts = {}) {
  const paths = resolvePathsFromOpts(opts)
  const envGate = opts.turnGate ? null : resolveAgyTurnGate(opts.env)
  const turnGate = opts.turnGate ?? envGate.turnGate
  assertOwnerTurn(turnGate, 'arupa_turn_step')

  const userText = String(opts.userText ?? opts.text ?? '').replace(CONTROL_CHARS_RE, '').trim()
  if (!userText) {
    return { ok: true, skipped: true, reason: 'empty-text', turnCount: 0, suffix: '', hasFragments: false, hasUtterances: false, showHookInjection: false }
  }
  if (isHeartbeatSyntheticInput(userText, opts.env)) {
    return { ok: true, skipped: true, reason: 'heartbeat-turn', turnCount: 0, suffix: '', hasFragments: false, hasUtterances: false, showHookInjection: false }
  }
  const convId = typeof opts.conversationId === 'string' && opts.conversationId.trim()
    ? opts.conversationId.trim().slice(0, 128)
    : '_default'
  const stepIdx = Number.isInteger(opts.stepIdx) ? opts.stepIdx : null
  const turnKey = typeof opts.turnKey === 'string' && opts.turnKey.trim()
    ? opts.turnKey.trim().slice(0, 160)
    : (stepIdx !== null ? `turn:${convId}:${stepIdx}:${shortHash(userText)}` : '')
  const now = Number.isFinite(opts.now) ? opts.now : Date.now()
  const minResonance = Number.isFinite(opts.minResonance) ? opts.minResonance : undefined
  const historyTexts = Array.isArray(opts.historyTexts)
    ? opts.historyTexts
    : (opts.transcriptPath ? extractRecentHistoryFromTranscript(opts.transcriptPath, opts, 3) : [])
  let precomputedZPredQueryW = null
  const enc = opts.pragmaticEncoder ?? null
  if (enc && enc.status?.()?.enabled && typeof enc.predictPragmatic === 'function') {
    try {
      await enc.ready?.()
      if (enc.status?.()?.ready === true) {
        const pred = await enc.predictPragmatic(historyTexts, userText)
        if (pred?.zPredWhitened) precomputedZPredQueryW = pred.zPredWhitened
      }
    } catch { /* fail-soft */ }
  }

  return withArupaWriterLock(paths.state, async () => {
    const uiCfg = opts.uiConfig ?? readRuntimeUiConfig(paths)
    const showHookInjection = uiCfg?.diagnostics?.showHookInjection === true
    const engine = buildEngineForAgy(paths, { ...opts, uiConfig: uiCfg })
    if (uiCfg.latent.mode === 'off') {
      return {
        ok: true,
        skipped: true,
        reason: 'latent-off',
        turnCount: engine.getState().turnCount,
        suffix: '',
        hasFragments: false,
        hasUtterances: false,
        showHookInjection: false,
      }
    }
    if (turnKey) {
      const cursor = readHookCursor(paths.state)
      if (hasTurnKey(cursor, turnKey)) {
        return {
          ok: true,
          skipped: true,
          reason: 'duplicate-turn',
          turnCount: engine.getState().turnCount,
          suffix: '',
          hasFragments: false,
          hasUtterances: false,
          showHookInjection: false,
        }
      }
    }

    try {
      recordProactiveHumanTurn(paths, { userText, conversationId: convId, nowMs: now, engine })
    } catch { /* fail-soft */ }
    try {
      runPeriodicMemoryDecay(paths, { nowMs: now })
    } catch { /* fail-soft */ }
    const stepOut = engine.stepTurn(userText, { agentId: convId, now, unansweredCount: 0 })
    const parts = []
    const factCandidates = loadReadonlyFactCandidates(paths, userText, now)
    const agentObj = { id: convId }
    const fragText = String(engine.primeForAgent(agentObj, factCandidates, { query: userText }) ?? '').trim()
    if (fragText) parts.push(fragText)
    const v4Tail = await engine.composeV4TailForTurn(agentObj, {
      query: userText,
      conversationId: convId,
      historyTexts,
      zPredQueryW: precomputedZPredQueryW,
      pragmaticEncoder: null,
      includePrompt: uiCfg?.latent?.includeUtterancePrompt !== false,
      ...(minResonance !== undefined ? { minResonance } : {}),
    })
    const uttText = String(v4Tail?.suffix ?? '').trim()
    if (uttText) parts.push(uttText)

    const suffix = sanitizeText(parts.join('\n\n'), MAX_SUFFIX_CHARS)
    const stepped = stepOut?.stepped !== false
    if (turnKey) {
      recordHookTurnKey(paths.state, {
        conversationId: convId !== '_default' ? convId : undefined,
        stepIdx: stepIdx ?? undefined,
        turnKey,
        now,
      })
    }
    return {
      ok: true,
      skipped: !stepped,
      ...(stepped ? {} : { reason: stepOut?.reason ?? 'debounced' }),
      turnCount: engine.getState().turnCount,
      suffix,
      hasFragments: Boolean(fragText),
      hasUtterances: Boolean(v4Tail?.hasSlices || v4Tail?.hasVoiceBaseline || v4Tail?.gateFired),
      showHookInjection,
    }
  }, opts.lockOpts)
}

/** `SessionStart` Hook 处理器 */
export async function handleSessionStart(payload = {}, opts = {}) {
  const envGate = opts.envGate ?? resolveAgyTurnGate(opts.env)
  if (envGate.disabled) return {}
  const ctx = resolveTurnContext(envGate.turnGate)
  if (!ctx.valid || (ctx.role !== 'owner' && ctx.role !== 'readonly')) return {}

  const paths = resolvePathsFromOpts(opts)
  const coreText = readSafeCoreForSession(paths)
  if (!coreText) return {}
  const uiCfg = opts.uiConfig ?? readRuntimeUiConfig(paths)
  return buildHookInjectSteps(coreText, uiCfg?.diagnostics?.showHookInjection === true)
}

/** `PreInvocation` Hook 处理器（严格门控 `invocationNum === 0` 与 `owner`） */
export async function handlePreInvocation(payload = {}, opts = {}) {
  // Fast gate 1: strict positive allowlist — only invocationNum === 0/'0' may step/inject; missing fails closed
  if (payload?.invocationNum !== 0 && payload?.invocationNum !== '0') {
    return {}
  }
  // Fast gate 2: disabled / invalid / non-owner roles fail closed with empty output
  const envGate = opts.envGate ?? resolveAgyTurnGate(opts.env)
  if (envGate.disabled) return {}
  const ctx = resolveTurnContext(envGate.turnGate)
  if (!ctx.valid || ctx.role !== 'owner') return {}

  const userText = String(payload?.lastUserInput ?? '').trim()
  if (!userText) return {}

  const paths = resolvePathsFromOpts(opts)
  const stepIdx = Number.isInteger(payload?.initialNumSteps) ? payload.initialNumSteps : 0
  const res = await arupaTurnStep({
    paths,
    turnGate: envGate.turnGate,
    userText,
    conversationId: payload?.conversationId,
    transcriptPath: payload?.transcriptPath,
    allowedTranscriptRoots: opts.allowedTranscriptRoots,
    env: opts.env,
    homeDir: opts.homeDir,
    pragmaticEncoder: opts.pragmaticEncoder,
    stepIdx,
    now: opts.now,
    lockOpts: opts.lockOpts,
    enableEventLog: opts.enableEventLog,
  })
  if (!res?.suffix) return {}
  return buildHookInjectSteps(res.suffix, res.showHookInjection === true)
}

/** `Stop` Hook 处理器（同步核心，CLI 可由 detached worker 异步调用） */
export async function handleStop(payload = {}, opts = {}) {
  if (payload?.continuationActive === true) return {}
  const envGate = opts.envGate ?? resolveAgyTurnGate(opts.env)
  if (envGate.disabled) return {}
  const ctx = resolveTurnContext(envGate.turnGate)
  if (!ctx.valid || ctx.role !== 'owner') return {}

  const paths = resolvePathsFromOpts(opts)
  const convId = typeof payload?.conversationId === 'string' && payload.conversationId.trim()
    ? payload.conversationId.trim().slice(0, 128)
    : '_default'
  const surface = detectClientSurface(payload?.transcriptPath)
  const rawReason = payload?.terminationReason
  const isNormalTermination = rawReason === undefined
    || rawReason === null
    || (typeof rawReason === 'string' && (rawReason.trim() === '' || rawReason.trim() === 'NO_TOOL_CALL'))
  const explicitReply = isNormalTermination && typeof opts.assistantText === 'string' && opts.assistantText.trim()
    ? { text: sanitizeText(opts.assistantText, 1200), stepKey: `explicit:${shortHash(opts.assistantText)}`, stepIndex: null }
    : null
  const extracted = isNormalTermination
    ? (explicitReply ?? extractLatestAssistantReplyFromTranscript(payload?.transcriptPath, {
        allowedTranscriptRoots: opts.allowedTranscriptRoots,
        env: opts.env,
        homeDir: opts.homeDir,
      }))
    : null
  const lastInput = String(payload?.lastUserInput ?? '').trim()
  if (isHeartbeatSyntheticInput(lastInput, opts.env)) {
    return { surface, skipped: 'heartbeat-turn' }
  }
  const now = Number.isFinite(opts.now) ? opts.now : Date.now()
  const stopKeyPre = `stop:${convId}:${extracted?.stepKey ?? shortHash(lastInput)}`
  let precomputedStop = null
  const encStop = opts.pragmaticEncoder ?? null
  if (isNormalTermination && extracted?.text && encStop && encStop.status?.()?.enabled && !hasStopKey(readHookCursor(paths.state), stopKeyPre)) {
    const preHist = Array.isArray(opts.historyTexts)
      ? opts.historyTexts
      : (payload?.transcriptPath
          ? extractRecentHistoryFromTranscript(payload.transcriptPath, {
              allowedTranscriptRoots: opts.allowedTranscriptRoots,
              env: opts.env,
              homeDir: opts.homeDir,
              beforeStepIndex: extracted?.stepIndex ?? null,
              excludeReplyText: extracted.text,
              excludePromptText: lastInput,
            }, 3)
          : [])
    const stopHygiene = classifyTpnVsDmnTurn({ promptText: lastInput, replyText: extracted.text })
    if (stopHygiene.route !== 'tpn') {
      try {
        await encStop.ready?.()
        if (encStop.status?.()?.ready === true) {
          let sty = null
          if (typeof encStop.encodeStyle === 'function') {
            sty = await encStop.encodeStyle(stopHygiene.cleanText)
          }
          let pred = null
          if (lastInput && typeof encStop.predictPragmatic === 'function') {
            pred = await encStop.predictPragmatic(preHist, lastInput)
          }
          precomputedStop = {
            historyTexts: preHist,
            zaStyleW: sty?.zStyleWhitened ?? null,
            m3: sty?.m3 ?? null,
            zPredW: pred?.zPredWhitened ?? null,
          }
        }
      } catch { /* fail-soft */ }
    }
  }

  await withArupaWriterLock(paths.state, async () => {
    const engine = buildEngineForAgy(paths, opts)
    if (!isNormalTermination) {
      // Non-normal stop (USER_CANCELED / ERROR / MAX_INVOCATIONS): only mark idle, never pair Q->A or advance stop cursor
      engine.markAssistantIdle(now)
      return
    }
    const stopKey = `stop:${convId}:${extracted?.stepKey ?? shortHash(lastInput)}`
    const cursor = readHookCursor(paths.state)
    if (hasStopKey(cursor, stopKey)) return
    const prevConv = convId !== '_default' && Object.hasOwn(cursor.conversations, convId)
      ? cursor.conversations[convId]
      : null
    const prevLastStopStepIdx = Number.isInteger(prevConv?.lastStopStepIdx) ? prevConv.lastStopStepIdx : -1
    const extractedStepIdx = Number.isInteger(opts.stopStepIdx)
      ? opts.stopStepIdx
      : (Number.isInteger(extracted?.stepIndex) ? extracted.stepIndex : null)
    const stepAdvanced = extractedStepIdx === null || extractedStepIdx > prevLastStopStepIdx
    if (extracted?.text && stepAdvanced) {
      await engine.recordSelfUtteranceV4(extracted.text, {
        promptText: lastInput ? sanitizeText(lastInput, 400) : undefined,
        historyTexts: precomputedStop?.historyTexts ?? [],
        ...(precomputedStop?.zaStyleW ? { precomputedZaStyleW: precomputedStop.zaStyleW } : {}),
        ...(precomputedStop?.m3 ? { precomputedM3: precomputedStop.m3 } : {}),
        ...(precomputedStop?.zPredW ? { precomputedZPredW: precomputedStop.zPredW } : {}),
        pragmaticEncoder: null,
        now,
      })
    }
    try {
      recordProactiveTurnStop(paths, {
        conversationId: convId,
        userText: lastInput,
        assistantText: extracted?.text ?? '',
        normalTermination: isNormalTermination && stepAdvanced,
        nowMs: now,
      })
    } catch { /* fail-soft */ }
    engine.markAssistantIdle(now)
    recordHookTurnKey(paths.state, {
      conversationId: convId !== '_default' ? convId : undefined,
      stopKey,
      now,
      ...(extractedStepIdx !== null ? { stopStepIdx: extractedStepIdx } : {}),
    })
  }, opts.lockOpts)

  return { surface }
}

/**
 * 构建用户可见、模型 0 token 的观测者卡片（`metadata.user_markdown` + `systemMessage: ''`）。
 * 通过参数注入 `core` 实例，避免 `lib/agy` 反向依赖 `lib/mcp`。
 */
export async function buildObserveUserMarkdown(core, opts = {}) {
  if (!core || typeof core.callTool !== 'function') {
    throw new Error('core with callTool() is required')
  }
  const res = await core.callTool('arupa_observe', {
    mode: 'geometric',
    includeManas: opts.includeManas !== false,
  })
  if (res?.isError) return null
  const snap = res?.structuredContent?.snapshot ?? {}
  const manas = Array.isArray(res?.structuredContent?.manas) ? res.structuredContent.manas : []
  const lines = [
    `### 无相观测透镜（轮次 ${snap.turnCount ?? 0}）`,
    snap.orientationSummary ? `- 朝向：${sanitizeText(snap.orientationSummary, 240)}` : '',
    snap.dwellingText ? `- 住相：${sanitizeText(snap.dwellingText, 320)}` : '',
    snap.uncertaintyNote ? `- 不确定性：${sanitizeText(snap.uncertaintyNote, 200)}` : '',
    snap.trajectoryNote ? `- 轨迹：${sanitizeText(snap.trajectoryNote, 200)}` : '',
  ].filter(Boolean)
  if (manas.length > 0) {
    // readLatentManasCycles returns cycles sorted newest -> oldest
    const latest = manas[0]
    if (latest?.totalObservation) {
      lines.push(`- 最近沉淀（${sanitizeText(latest.date ?? '', 32)}）：${sanitizeText(latest.totalObservation, 240)}`)
    }
  }
  return {
    systemMessage: {
      systemMessage: '',
      metadata: {
        user_markdown: lines.join('\n'),
      },
    },
  }
}
