/**
 * 宿主无关的 V3.0 潜态住相核心步进引擎（LatentEngine · Shadow Telemetry & 5-Day Geometric Sedimentation）。
 *
 * 设计约束：
 *   - 0 GPU / 0 VRAM / 0 本地神经网络权重 / 0 额外 LLM 调用；
 *   - 零 Cordis / DSH 宿主依赖（无 agent-utils / phase-detect / scope）；
 *   - 只依赖 root 基础设施与 `./latent/index.js` facade，严守 `import-graph` 单向无环规范；
 *   - 所有落盘文件（latent-state.json / views/latent-shadow.json / manas-latent/YYYY-MM-DD.json）
 *     严格去路径、去原始对话文本、去任何评分字段。
 */

import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { writeFileAtomicSync } from './statefile.js'
import { withArupaWriterLockSync } from './writer-lock.js'
import { computeVaultFingerprint, readVaultSeedDocs } from './presence.js'
import { resolveActiveWikiLayout } from './paths.js'
import { log } from './log.js'
import {
  LATENT_DIM,
  POSTURE_LIMIT,
  isZeroVector,
  compileSeedManifold,
  createInitialLatentState,
  sanitizeLatentState,
  stepLatentState,
  sedimentManasCycle,
  updateSlowFieldOnSediment,
  computeControlSurface,
  projectLatentSnapshot,
  LatentMemoryRetriever,
  seedResonance,
  selectAssociativePrimingV2,
  isNoisyUtteranceText,
  createSelfUtteranceSeed,
  selectSelfUtteranceSeeds,
  formatSelfUtteranceSuffix,
  createLatentEvent,
  createLatentLifecycleEvent,
  createLatentCheckpoint,
  serializeLatentEvent,
  resolveTemperament,
  evaluateSpontaneousIgnition,
  evaluateNhppIgnition,
  markTopologyAssistantIdle,
  markTopologyProactiveSent,
  stepTopologyOnUserTurn,
  getTopologySignals as readTopologySignals,
  quantizeField1Bit,
  computeReinstatementStep,
  MAX_BRIDGE_DOCS,
  compileTermRiBridge,
  getBridgeTelemetry,
  stepDoubleWell,
  getDoubleWellTelemetry,
  createInitialMetricState,
  sanitizeMetricState,
  stepMetricOnTurn,
  getMetricTelemetry,
  hashTextToUnitVector,
  createDormantObsession,
  sanitizeObsessionState,
  stepObsessionOnTurn,
  applyObsessionEcho as applyObsessionEchoStep,
  shouldPrepareObsession as checkShouldPrepareObsession,
  markObsessionPrepAttempt as markObsessionPrepAttemptStep,
  appendObsessionNote,
  consumeObsessionBurst as consumeObsessionBurstStep,
  redactSensitiveIdentifiers,
} from './latent/index.js'

export const LATENT_RUNTIME_VERSION = 2
export const LATENT_STATE_FILE = 'latent-state.json'
export const LATENT_CYCLE_SAMPLES_FILE = 'latent-cycle-samples.json'
export const LATENT_SELF_UTTERANCES_FILE = 'latent-self-utterances.json'
export const LATENT_EVENTS_FILE = 'latent-events.ndjson'
export const LATENT_OBSESSION_FILE = 'latent-obsession.json'
export const LATENT_METRIC_FILE = 'latent-metric.json'
export const LATENT_SHADOW_VIEW = 'latent-shadow.json'
export const SEDIMENT_INTERVAL_DAYS = 5

const MAX_SHADOW_TURNS = 20
const MAX_SHADOW_RECALLS = 20
const MAX_CYCLE_SAMPLES = 16
const MAX_SELF_UTTERANCES = 64
const MAX_EVENTS_FILE_BYTES = 2 * 1024 * 1024
const DUPLICATE_DEBOUNCE_MS = 3000
const DAY_MS = 86_400_000
const VALID_MODES = new Set(['off', 'shadow', 'active'])

function finiteStrict(v, fallback = NaN) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return fallback
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

function stripBom(s) {
  return s && s.charCodeAt(0) === 0xfeff ? s.slice(1) : s
}

function shortHash(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex').slice(0, 16)
}

function readJsonSafe(file) {
  try {
    if (!file || !existsSync(file)) return null
    const parsed = JSON.parse(stripBom(readFileSync(file, 'utf8')))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function extractUserMessageText(message) {
  const content = message?.content
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .filter((b) => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n')
    .trim()
}

function normalizeMode(raw) {
  const m = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return VALID_MODES.has(m) ? m : 'shadow'
}

function sanitizePrevPosture(arr) {
  if (!Array.isArray(arr) || arr.length !== 6) return null
  const out = []
  for (let i = 0; i < 6; i++) {
    const n = finiteStrict(arr[i], NaN)
    if (!Number.isFinite(n)) return null
    const rounded = Math.round(Math.min(POSTURE_LIMIT, Math.max(-POSTURE_LIMIT, n)) * 10000) / 10000
    out.push(rounded === 0 ? 0 : rounded)
  }
  return out
}

function sanitizeManasPrior(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  if (!Array.isArray(raw.fieldCentroid) || raw.fieldCentroid.length !== LATENT_DIM) return null
  const postureCentroid = sanitizePrevPosture(raw.postureCentroid)
  if (!postureCentroid) return null
  const fieldCentroid = sanitizeLatentState({ dim: LATENT_DIM, field: raw.fieldCentroid }).field
  return { fieldCentroid, postureCentroid }
}

function parseUtcDayMs(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return NaN
  const ms = Date.parse(`${dateStr}T00:00:00Z`)
  return Number.isFinite(ms) ? ms : NaN
}

function daysBetweenIso(isoA, isoB) {
  const a = parseUtcDayMs(isoA)
  const b = parseUtcDayMs(isoB)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.max(0, (b - a) / DAY_MS)
}

function toIsoSafe(nowMs) {
  const ms = finiteStrict(nowMs, NaN)
  return new Date(Number.isFinite(ms) ? ms : Date.now()).toISOString()
}

function isIsoDay(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
}

/** 抽稀保留周期样本，确保跨多天高频对话后仍保留起点与最新轨迹 */
function pushBoundedCycleSample(samples, nextSample) {
  samples.push(nextSample)
  if (samples.length <= MAX_CYCLE_SAMPLES) return
  // 保留首条、每隔一条降采样中部、保留最新尾部
  const compacted = [samples[0]]
  for (let i = 2; i < samples.length - 1; i += 2) {
    compacted.push(samples[i])
  }
  compacted.push(samples[samples.length - 1])
  samples.splice(0, samples.length, ...compacted.slice(-MAX_CYCLE_SAMPLES))
}

/**
 * 创建宿主侧 V2 潜态实时运行时（单写者锁护航、零工作区写入）。
 *
 * @param {object} [opts]
 * @returns {object}
 */
export function createLatentEngine(opts = {}) {
  const paths = opts.paths && typeof opts.paths === 'object' ? opts.paths : {}
  const stateDir = typeof opts.stateDir === 'string' && opts.stateDir
    ? opts.stateDir
    : (typeof paths.state === 'string' ? paths.state : '')
  const explicitVaultDir = typeof opts.vaultDir === 'string' && opts.vaultDir ? opts.vaultDir : ''
  const getSeedRootDir = () => {
    if (explicitVaultDir) {
      const isDefaultVault = Boolean(paths.vault && resolve(explicitVaultDir) === resolve(paths.vault))
      if (!isDefaultVault || existsSync(explicitVaultDir)) return explicitVaultDir
    }
    return resolveActiveWikiLayout(paths).rootDir || explicitVaultDir || ''
  }
  const manasDataDir = typeof opts.manasDataDir === 'string' && opts.manasDataDir
    ? opts.manasDataDir
    : (typeof paths.manasData === 'string' ? paths.manasData : '')
  const logPath = opts.logPath ?? (stateDir ? join(stateDir, 'arupa.log') : null)
  const canWrite = typeof opts.canWrite === 'function' ? opts.canWrite : () => true
  const getModeRaw = typeof opts.getMode === 'function' ? opts.getMode : () => 'shadow'
  const isSedimentEnabled = typeof opts.isSedimentEnabled === 'function' ? opts.isSedimentEnabled : () => true
  const isAssociativePrimingEnabled = typeof opts.isAssociativePrimingEnabled === 'function'
    ? opts.isAssociativePrimingEnabled
    : () => false
  const isSelfUtteranceSeedsEnabled = typeof opts.isSelfUtteranceSeedsEnabled === 'function'
    ? opts.isSelfUtteranceSeedsEnabled
    : () => false
  const isContextReinstatementEnabled = typeof opts.isContextReinstatementEnabled === 'function'
    ? opts.isContextReinstatementEnabled
    : () => false
  const isSemanticBridgeEnabled = typeof opts.isSemanticBridgeEnabled === 'function'
    ? opts.isSemanticBridgeEnabled
    : () => false
  const isNonlinearDynamicsEnabled = typeof opts.isNonlinearDynamicsEnabled === 'function'
    ? opts.isNonlinearDynamicsEnabled
    : () => false
  const getActiveFactDocs = typeof opts.getActiveFactDocs === 'function' ? opts.getActiveFactDocs : null
  const getActiveFactRevision = typeof opts.getActiveFactRevision === 'function' ? opts.getActiveFactRevision : null
  const getContextSigStats = typeof opts.getContextSigStats === 'function' ? opts.getContextSigStats : null
  let semanticBridge = null
  let semanticBridgeDirty = true
  let lastBridgeFactRev = ''
  let lastBridgeVaultSig = ''
  let lastBridgeCompiledAt = null
  const reinstatementCooldownById = new Map()
  const MAX_REINSTATEMENT_COOLDOWNS = 256
  let lastReinstatement = null
  const reinstatementStats = {
    calls: 0,
    hitsObserved: 0,
    eligible: 0,
    applied: 0,
    blockedByNoSig: 0,
    blockedBySim: 0,
    blockedByAge: 0,
    blockedByCooldown: 0,
    blockedByInvalidSig: 0,
    backfilledSigs: 0,
  }
  const getPersona = typeof opts.getPersona === 'function' ? opts.getPersona : () => null
  const getTemperamentMode = typeof opts.getTemperamentMode === 'function' ? opts.getTemperamentMode : () => 'auto'
  const isObsessionEnabled = typeof opts.isObsessionEnabled === 'function' ? opts.isObsessionEnabled : () => false
  const getObsessionConfig = typeof opts.getObsessionConfig === 'function' ? opts.getObsessionConfig : () => ({})
  const onStateUpdated = typeof opts.onStateUpdated === 'function' ? opts.onStateUpdated : null
  const VAULT_LEASE_MS = 2000
  const monoNow = typeof opts.nowMonotonic === 'function'
    ? opts.nowMonotonic
    : () => (typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now())

  const statePath = stateDir ? join(stateDir, LATENT_STATE_FILE) : ''
  const cycleSamplesPath = stateDir ? join(stateDir, LATENT_CYCLE_SAMPLES_FILE) : ''
  const selfUtterancesPath = stateDir ? join(stateDir, LATENT_SELF_UTTERANCES_FILE) : ''
  const eventsPath = stateDir ? join(stateDir, LATENT_EVENTS_FILE) : ''
  const enableEventLog = opts.enableEventLog !== false
  const obsessionPath = stateDir ? join(stateDir, LATENT_OBSESSION_FILE) : ''
  const metricPath = stateDir ? join(stateDir, LATENT_METRIC_FILE) : ''
  const shadowPath = stateDir ? join(stateDir, 'views', LATENT_SHADOW_VIEW) : ''
  const sedimentDir = manasDataDir ? join(manasDataDir, 'manas-latent') : ''

  const logSafe = (event, data) => {
    if (!logPath) return
    try { log(logPath, event, data) } catch { /* ignore */ }
  }

  const initSeedDir = getSeedRootDir()
  let lastVaultSig = initSeedDir ? `${initSeedDir}\n${computeVaultFingerprint(initSeedDir)}` : 'missing'
  let lastVaultScanMono = initSeedDir ? monoNow() : -Infinity
  let seedManifold = compileSeedManifold(initSeedDir ? readVaultSeedDocs(initSeedDir) : [])

  const stateFileExists = Boolean(statePath && existsSync(statePath))
  const persisted = readJsonSafe(statePath)
  const pState = persisted?.state
  const hasMatchingPersisted = Boolean(
    pState &&
    typeof pState === 'object' &&
    !Array.isArray(pState) &&
    pState.dim === LATENT_DIM &&
    Array.isArray(pState.field) &&
    pState.field.length === LATENT_DIM,
  )
  // 防静默清空保护：若状态文件存在但损坏或维度/结构不匹配，重建前先保留 .v1.bak 备份
  if (stateFileExists && !hasMatchingPersisted && canWrite()) {
    try {
      const bakPath = `${statePath}.v1.bak`
      const rawBytes = readFileSync(statePath)
      writeFileAtomicSync(bakPath, rawBytes)
      logSafe('latent-state-backup-before-reset', {
        reason: persisted ? 'schema-or-dim-mismatch' : 'corrupted-json',
        bytes: rawBytes.length,
      })
    } catch (err) {
      logSafe('error', { where: 'latent-backup-before-reset', message: String(err?.message ?? err) })
    }
  }

  let state = hasMatchingPersisted
    ? sanitizeLatentState(pState)
    : createInitialLatentState({ field: seedManifold.priorField, updatedAt: Date.now() })
  let prevPosture = hasMatchingPersisted ? sanitizePrevPosture(persisted?.prevPosture) : null
  let lastSedimentDate = hasMatchingPersisted && isIsoDay(persisted?.lastSedimentDate)
    ? persisted.lastSedimentDate
    : null
  let cycleStartDate = hasMatchingPersisted && isIsoDay(persisted?.cycleStartDate)
    ? persisted.cycleStartDate
    : null
  let manasPrior = hasMatchingPersisted ? sanitizeManasPrior(persisted?.manasPrior) : null

  // V2.1 Step 2 · 跨进程/重启持久化的无声联想冷却表（有界 64 条）
  const MAX_PERSISTED_COOLDOWN = 64
  const PRIMING_COOLDOWN_TURNS = 10
  const persistedCooldown = new Map()
  if (persisted?.primingCooldown && typeof persisted.primingCooldown === 'object' && !Array.isArray(persisted.primingCooldown)) {
    for (const [k, v] of Object.entries(persisted.primingCooldown)) {
      if (typeof k !== 'string' || !k || k.length > 96 || k === '__proto__' || k === 'constructor' || k === 'prototype') continue
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) continue
      if (v > state.turnCount || state.turnCount - v >= PRIMING_COOLDOWN_TURNS) continue
      persistedCooldown.set(k, v)
      if (persistedCooldown.size >= MAX_PERSISTED_COOLDOWN) break
    }
  }
  const prunePersistedCooldown = (turnCount) => {
    for (const [k, last] of persistedCooldown.entries()) {
      if (!Number.isInteger(last) || last < 0 || last > turnCount || turnCount - last >= PRIMING_COOLDOWN_TURNS) {
        persistedCooldown.delete(k)
      }
    }
    while (persistedCooldown.size > MAX_PERSISTED_COOLDOWN) {
      const oldest = persistedCooldown.keys().next().value
      if (oldest === undefined) break
      persistedCooldown.delete(oldest)
    }
  }

  const cycleSamples = []
  const pushValidSamples = (arr) => {
    if (!Array.isArray(arr)) return
    for (const s of arr) {
      if (s && typeof s === 'object' && !Array.isArray(s) && s.dim === LATENT_DIM && Array.isArray(s.field) && s.field.length === LATENT_DIM) {
        cycleSamples.push(sanitizeLatentState(s))
        if (cycleSamples.length >= MAX_CYCLE_SAMPLES) break
      }
    }
  }
  if (hasMatchingPersisted) {
    // 优先读取拆分后的独立周期样本文件；缺失/损坏先备份；若主文件内嵌样本更新时间更新则优先采纳（Beta 1 审计 P2-1）
    const samplesFileExists = Boolean(cycleSamplesPath && existsSync(cycleSamplesPath))
    const extSamples = readJsonSafe(cycleSamplesPath)
    const hasExt = Array.isArray(extSamples?.cycleSamples)
    const hasInline = Array.isArray(persisted?.cycleSamples)
    const extTs = Date.parse(extSamples?.updatedAt ?? '') || 0
    const inlineTs = Date.parse(persisted?.updatedAt ?? '') || 0
    if (hasInline && (!hasExt || inlineTs > extTs)) {
      pushValidSamples(persisted.cycleSamples)
      if (!hasExt && samplesFileExists && canWrite()) {
        try {
          const rawBytes = readFileSync(cycleSamplesPath)
          writeFileAtomicSync(`${cycleSamplesPath}.bak`, rawBytes)
          logSafe('latent-samples-backup-before-reset', {
            reason: extSamples ? 'schema-mismatch' : 'corrupted-json',
            bytes: rawBytes.length,
          })
        } catch (err) {
          logSafe('error', { where: 'latent-samples-backup', message: String(err?.message ?? err) })
        }
      }
    } else if (hasExt) {
      pushValidSamples(extSamples.cycleSamples)
    } else {
      if (samplesFileExists && canWrite()) {
        try {
          const rawBytes = readFileSync(cycleSamplesPath)
          writeFileAtomicSync(`${cycleSamplesPath}.bak`, rawBytes)
          logSafe('latent-samples-backup-before-reset', {
            reason: extSamples ? 'schema-mismatch' : 'corrupted-json',
            bytes: rawBytes.length,
          })
        } catch (err) {
          logSafe('error', { where: 'latent-samples-backup', message: String(err?.message ?? err) })
        }
      }
    }
  }
  // V2.1 自言种子池（独立文件、有界 64 条、严格字段 + 噪声校验 + 脱敏）
  const selfUtterances = []
  const isValidUtteranceRecord = (item) => Boolean(
    item &&
    typeof item === 'object' &&
    !Array.isArray(item) &&
    typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 64 &&
    typeof item.text === 'string' && !isNoisyUtteranceText(item.text) &&
    item.dim === LATENT_DIM &&
    Array.isArray(item.field) && item.field.length === LATENT_DIM &&
    Array.isArray(item.vsaField) && item.vsaField.length === LATENT_DIM &&
    Number.isInteger(item.turnCount) && item.turnCount >= 0,
  )
  const loadedUtterances = readJsonSafe(selfUtterancesPath)
  if (Array.isArray(loadedUtterances?.items)) {
    for (const item of loadedUtterances.items) {
      if (isValidUtteranceRecord(item)) {
        const sanitized = createSelfUtteranceSeed(item.text, {
          dim: LATENT_DIM,
          turnCount: item.turnCount,
          field: item.field,
          vsaField: item.vsaField,
          posture: Array.isArray(item.posture) ? item.posture : undefined,
        }, {
          id: item.id,
          at: typeof item.at === 'string' ? item.at : undefined,
          promptText: typeof item.promptText === 'string' ? item.promptText : undefined,
        })
        if (sanitized) {
          selfUtterances.push(sanitized)
          if (selfUtterances.length >= MAX_SELF_UTTERANCES) break
        }
      }
    }
  }
  const loadedObsession = readJsonSafe(obsessionPath)
  let obsession = loadedObsession
    ? sanitizeObsessionState(loadedObsession, { dim: LATENT_DIM, config: getObsessionConfig() })
    : createDormantObsession()
  const identityAnchorOf = () => {
    const idVec = seedManifold?.categoryCentroids?.identity
    if (idVec && idVec.length === LATENT_DIM && !isZeroVector(idVec)) return idVec
    return seedManifold?.priorField ?? null
  }
  const loadedMetric = readJsonSafe(metricPath)
  let metricPersisted = Boolean(loadedMetric)
  let metric = loadedMetric
    ? sanitizeMetricState(loadedMetric, { dim: LATENT_DIM, identityAnchor: identityAnchorOf() })
    : createInitialMetricState({ dim: LATENT_DIM })

  // F-05：跨进程单写者锁桥接 + 磁盘文件指纹（dev:ino:mtimeNs:size）外部变更热重载
  const runWithStateLock = (fn) => {
    if (!stateDir) return fn()
    return withArupaWriterLockSync(stateDir, fn)
  }
  const fileDiskStamp = (p) => {
    if (!p) return 'disabled'
    try {
      const st = lstatSync(p, { bigint: true })
      if (st.isSymbolicLink() || !st.isFile()) return 'nonfile'
      return `${st.dev}:${st.ino}:${st.mtimeNs}:${st.size}`
    } catch (err) {
      if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return 'missing'
      return 'error'
    }
  }
  let lastStateDiskStamp = fileDiskStamp(statePath)
  let lastSamplesDiskStamp = fileDiskStamp(cycleSamplesPath)
  let lastUtterancesDiskStamp = fileDiskStamp(selfUtterancesPath)
  let lastObsessionDiskStamp = fileDiskStamp(obsessionPath)
  let lastMetricDiskStamp = fileDiskStamp(metricPath)

  const reloadFromDiskIfChanged = () => {
    if (!stateDir) return false
    let changedAny = false

    const curStateStamp = fileDiskStamp(statePath)
    const curSamplesStamp = fileDiskStamp(cycleSamplesPath)
    const stateStampReadable = curStateStamp !== 'error' && curStateStamp !== 'nonfile'
    const samplesStampReadable = curSamplesStamp !== 'error' && curSamplesStamp !== 'nonfile'
    if (stateStampReadable && (curStateStamp !== lastStateDiskStamp || (samplesStampReadable && curSamplesStamp !== lastSamplesDiskStamp))) {
      if (curStateStamp === 'missing') {
        if (lastStateDiskStamp !== 'missing') {
          state = createInitialLatentState({ field: seedManifold.priorField, updatedAt: Date.now() })
          prevPosture = null
          lastSedimentDate = null
          cycleStartDate = null
          manasPrior = null
          persistedCooldown.clear()
          cycleSamples.length = 0
          lastPrimingByAgent.clear()
          primingCooldownByAgent.clear()
          changedAny = true
        }
        lastStateDiskStamp = 'missing'
        if (curSamplesStamp === 'missing') lastSamplesDiskStamp = 'missing'
      } else {
        const extPersisted = readJsonSafe(statePath)
        const extState = extPersisted?.state
        const validExt = Boolean(
          extState &&
          typeof extState === 'object' &&
          !Array.isArray(extState) &&
          extState.dim === LATENT_DIM &&
          Array.isArray(extState.field) &&
          extState.field.length === LATENT_DIM,
        )
        const extSamples = curSamplesStamp !== 'missing' && samplesStampReadable
          ? readJsonSafe(cycleSamplesPath)
          : null
        const hasExtSamples = Array.isArray(extSamples?.cycleSamples)
        const recheckStateStamp = fileDiskStamp(statePath)
        const recheckSamplesStamp = fileDiskStamp(cycleSamplesPath)
        if (validExt && recheckStateStamp === curStateStamp) {
          state = sanitizeLatentState(extState)
          prevPosture = sanitizePrevPosture(extPersisted?.prevPosture)
          lastSedimentDate = isIsoDay(extPersisted?.lastSedimentDate) ? extPersisted.lastSedimentDate : null
          cycleStartDate = isIsoDay(extPersisted?.cycleStartDate) ? extPersisted.cycleStartDate : null
          manasPrior = sanitizeManasPrior(extPersisted?.manasPrior)
          persistedCooldown.clear()
          if (extPersisted?.primingCooldown && typeof extPersisted.primingCooldown === 'object' && !Array.isArray(extPersisted.primingCooldown)) {
            for (const [k, v] of Object.entries(extPersisted.primingCooldown)) {
              if (typeof k !== 'string' || !k || k.length > 96 || k === '__proto__' || k === 'constructor' || k === 'prototype') continue
              if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) continue
              if (v > state.turnCount || state.turnCount - v >= PRIMING_COOLDOWN_TURNS) continue
              persistedCooldown.set(k, v)
              if (persistedCooldown.size >= MAX_PERSISTED_COOLDOWN) break
            }
          }
          const hasInlineSamples = Array.isArray(extPersisted?.cycleSamples)
          const extTs = Date.parse(extSamples?.updatedAt ?? '') || 0
          const inlineTs = Date.parse(extPersisted?.updatedAt ?? '') || 0
          if (hasInlineSamples && (!hasExtSamples || inlineTs > extTs)) {
            cycleSamples.length = 0
            pushValidSamples(extPersisted.cycleSamples)
          } else if (hasExtSamples && recheckSamplesStamp === curSamplesStamp) {
            cycleSamples.length = 0
            pushValidSamples(extSamples.cycleSamples)
          } else if (curSamplesStamp === 'missing') {
            cycleSamples.length = 0
          }
          lastPrimingByAgent.clear()
          primingCooldownByAgent.clear()
          lastStateDiskStamp = curStateStamp
          if (curSamplesStamp === 'missing' || (hasExtSamples && recheckSamplesStamp === curSamplesStamp)) {
            lastSamplesDiskStamp = curSamplesStamp
          }
          changedAny = true
        }
      }
    }

    const curUttStamp = fileDiskStamp(selfUtterancesPath)
    if (curUttStamp !== 'error' && curUttStamp !== 'nonfile' && curUttStamp !== lastUtterancesDiskStamp) {
      if (curUttStamp === 'missing') {
        if (lastUtterancesDiskStamp !== 'missing') {
          selfUtterances.length = 0
          changedAny = true
        }
        lastUtterancesDiskStamp = 'missing'
      } else {
        const extUtt = readJsonSafe(selfUtterancesPath)
        const recheckUttStamp = fileDiskStamp(selfUtterancesPath)
        if (Array.isArray(extUtt?.items) && recheckUttStamp === curUttStamp) {
          selfUtterances.length = 0
          for (const item of extUtt.items) {
            if (isValidUtteranceRecord(item)) {
              const sanitized = createSelfUtteranceSeed(item.text, {
                dim: LATENT_DIM,
                turnCount: item.turnCount,
                field: item.field,
                vsaField: item.vsaField,
                posture: Array.isArray(item.posture) ? item.posture : undefined,
              }, {
                id: item.id,
                at: typeof item.at === 'string' ? item.at : undefined,
                promptText: typeof item.promptText === 'string' ? item.promptText : undefined,
              })
              if (sanitized) {
                selfUtterances.push(sanitized)
                if (selfUtterances.length >= MAX_SELF_UTTERANCES) break
              }
            }
          }
          lastUtterancesDiskStamp = curUttStamp
          changedAny = true
        }
      }
    }

    const curObsStamp = fileDiskStamp(obsessionPath)
    if (curObsStamp !== 'error' && curObsStamp !== 'nonfile' && curObsStamp !== lastObsessionDiskStamp) {
      if (curObsStamp === 'missing') {
        if (lastObsessionDiskStamp !== 'missing') {
          obsession = createDormantObsession()
          changedAny = true
        }
        lastObsessionDiskStamp = 'missing'
      } else {
        const extObs = readJsonSafe(obsessionPath)
        const recheckObsStamp = fileDiskStamp(obsessionPath)
        if (extObs && typeof extObs === 'object' && !Array.isArray(extObs) && recheckObsStamp === curObsStamp) {
          obsession = sanitizeObsessionState(extObs, { dim: LATENT_DIM, config: getObsessionConfig() })
          lastObsessionDiskStamp = curObsStamp
          changedAny = true
        }
      }
    }

    const curMetricStamp = fileDiskStamp(metricPath)
    if (curMetricStamp !== 'error' && curMetricStamp !== 'nonfile' && curMetricStamp !== lastMetricDiskStamp) {
      if (curMetricStamp === 'missing') {
        if (lastMetricDiskStamp !== 'missing') {
          metric = createInitialMetricState({ dim: LATENT_DIM })
          metricPersisted = false
          changedAny = true
        }
        lastMetricDiskStamp = 'missing'
      } else {
        const extMet = readJsonSafe(metricPath)
        const recheckMetricStamp = fileDiskStamp(metricPath)
        if (extMet && typeof extMet === 'object' && !Array.isArray(extMet) && recheckMetricStamp === curMetricStamp) {
          metric = sanitizeMetricState(extMet, { dim: LATENT_DIM, identityAnchor: identityAnchorOf() })
          metricPersisted = true
          lastMetricDiskStamp = curMetricStamp
          changedAny = true
        }
      }
    }

    return changedAny
  }
  const recentTurns = []
  const recentRecalls = []
  const lastHashByAgent = new Map()
  const latestQueryByAgent = new Map()
  const primingCooldownByAgent = new Map()
  const lastPrimingByAgent = new Map()
  const MAX_QUERY_AGENTS = 32

  const setBoundedMap = (map, key, val) => {
    map.delete(key)
    map.set(key, val)
    while (map.size > MAX_QUERY_AGENTS) {
      const oldest = map.keys().next().value
      if (oldest === undefined) break
      map.delete(oldest)
    }
  }

  const roundVec4 = (vec) => (vec && typeof vec.length === 'number' && typeof vec !== 'string'
    ? Array.from(vec, (v) => (Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : 0))
    : vec)
  const serializeStateForDisk = (st) => ({
    ...st,
    field: roundVec4(st.field),
    manasField: roundVec4(st.manasField),
    slowField: roundVec4(st.slowField),
    vsaField: roundVec4(st.vsaField),
    ...(st.warmupAnchorField ? { warmupAnchorField: roundVec4(st.warmupAnchorField) } : {}),
  })

  const persistSelfUtterances = (nowMs = Date.now()) => {
    if (!selfUtterancesPath || !canWrite()) return false
    try {
      return runWithStateLock(() => {
        writeFileAtomicSync(selfUtterancesPath, JSON.stringify({
          version: LATENT_RUNTIME_VERSION,
          updatedAt: toIsoSafe(nowMs),
          dim: LATENT_DIM,
          items: selfUtterances.map((it) => {
            const { qaKeyField: _omitQaKey, ...rest } = it
            return {
              ...rest,
              field: roundVec4(it.field),
              vsaField: roundVec4(it.vsaField),
            }
          }),
        }))
        lastUtterancesDiskStamp = fileDiskStamp(selfUtterancesPath)
        return true
      })
    } catch (err) {
      logSafe('error', { where: 'latent-persist-utterances', message: String(err?.message ?? err) })
      return false
    }
  }

  const persistObsession = (nowMs = Date.now()) => {
    if (!obsessionPath || !canWrite()) return false
    try {
      return runWithStateLock(() => {
        const payload = {
          ...obsession,
          updatedAt: Number.isFinite(finiteStrict(obsession.updatedAt, NaN)) ? obsession.updatedAt : nowMs,
          ...(obsession.vObs ? { vObs: roundVec4(obsession.vObs) } : { vObs: null }),
        }
        writeFileAtomicSync(obsessionPath, JSON.stringify(payload))
        lastObsessionDiskStamp = fileDiskStamp(obsessionPath)
        return true
      })
    } catch (err) {
      logSafe('error', { where: 'latent-persist-obsession', message: String(err?.message ?? err) })
      return false
    }
  }

  const persistMetric = (nowMs = Date.now()) => {
    if (!metricPath || !canWrite()) return false
    try {
      return runWithStateLock(() => {
        // 严守零原话隐私红线：仅落盘正交轴单位向量/权重、修订号与匿名候选球面质心
        writeFileAtomicSync(metricPath, JSON.stringify({
          version: metric.version,
          dim: metric.dim,
          revision: metric.revision,
          lastDay: metric.lastDay ?? '',
          rollbackStreak: metric.rollbackStreak ?? 0,
          updatedAt: toIsoSafe(nowMs),
          axes: metric.axes.map((a) => ({ eta: a.eta, w: a.w, lastDay: a.lastDay, vec: a.vec })),
          candidates: metric.candidates.map((c) => ({
            polarity: c.polarity,
            count: c.count,
            days: c.days,
            vec: roundVec4(c.vec),
          })),
        }))
        metricPersisted = true
        lastMetricDiskStamp = fileDiskStamp(metricPath)
        return true
      })
    } catch (err) {
      logSafe('error', { where: 'latent-persist-metric', message: String(err?.message ?? err) })
      return false
    }
  }

  const isNonlinearActive = () => getMode() === 'active' && Boolean(isNonlinearDynamicsEnabled())

  const getMode = () => {
    try { return normalizeMode(getModeRaw()) } catch { return 'shadow' }
  }

  const persistCycleSamples = (nowMs = Date.now()) => {
    if (!cycleSamplesPath || !canWrite()) return false
    try {
      return runWithStateLock(() => {
        writeFileAtomicSync(cycleSamplesPath, JSON.stringify({
          version: LATENT_RUNTIME_VERSION,
          updatedAt: toIsoSafe(nowMs),
          dim: LATENT_DIM,
          cycleSamples: cycleSamples.map(serializeStateForDisk),
        }))
        lastSamplesDiskStamp = fileDiskStamp(cycleSamplesPath)
        return true
      })
    } catch (err) {
      logSafe('error', { where: 'latent-persist-samples', message: String(err?.message ?? err) })
      return false
    }
  }

  const persistState = (nowMs = Date.now()) => {
    if (!statePath || !canWrite()) return false
    try {
      return runWithStateLock(() => {
        // P1-1：先落盘独立 cycleSamples 文件；若失败则把 cycleSamples 内联保留在主状态文件中，并向上返回 false
        const samplesOk = persistCycleSamples(nowMs)
        prunePersistedCooldown(state.turnCount)
        const primingCooldownObj = Object.create(null)
        for (const [k, v] of persistedCooldown.entries()) {
          if (k && k.length <= 96 && k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
            primingCooldownObj[k] = v
          }
        }
        const payload = {
          version: LATENT_RUNTIME_VERSION,
          updatedAt: toIsoSafe(nowMs),
          state: serializeStateForDisk(state),
          prevPosture,
          lastSedimentDate,
          cycleStartDate,
          manasPrior,
          primingCooldown: primingCooldownObj,
          ...(samplesOk ? {} : { cycleSamples: cycleSamples.map(serializeStateForDisk) }),
        }
        writeFileAtomicSync(statePath, JSON.stringify(payload))
        lastStateDiskStamp = fileDiskStamp(statePath)
        return samplesOk
      })
    } catch (err) {
      logSafe('error', { where: 'latent-persist', message: String(err?.message ?? err) })
      return false
    }
  }

  const markSemanticBridgeDirty = () => {
    semanticBridgeDirty = true
  }

  const trackedRetrievers = new Set()
  const trackRetriever = (ret) => {
    if (!ret || typeof WeakRef !== 'function') return ret
    for (const ref of trackedRetrievers) {
      if (!ref.deref()) trackedRetrievers.delete(ref)
    }
    trackedRetrievers.add(new WeakRef(ret))
    return ret
  }
  const releaseTrackedRetrievers = () => {
    for (const ref of trackedRetrievers) {
      const ret = ref.deref()
      if (!ret) {
        trackedRetrievers.delete(ref)
        continue
      }
      try { ret.releaseCaches?.() } catch { /* ignore */ }
    }
  }

  /**
   * 同步设置变更：若 latent.mode 切为 off 或 semanticBridge 关闭，先置脏清空元数据再释放桥内存
   * 以及已追踪检索器的缓存引用，避免等待下一次 recall 才回收纯内存派生矩阵。
   */
  const syncConfigState = () => {
    const mode = getMode()
    const enabled = Boolean(isSemanticBridgeEnabled())
    if (mode === 'off' || !enabled) {
      semanticBridgeDirty = true
      lastBridgeFactRev = ''
      lastBridgeVaultSig = ''
      lastBridgeCompiledAt = null
      semanticBridge = null
      releaseTrackedRetrievers()
      return { released: true }
    }
    return { released: false }
  }

  const refreshVault = (refreshOpts = {}) => {
    try {
      const vaultDir = getSeedRootDir()
      if (!vaultDir) return seedManifold
      const mNow = monoNow()
      const elapsed = mNow - lastVaultScanMono
      if (!refreshOpts?.force && lastVaultSig && elapsed >= 0 && elapsed < VAULT_LEASE_MS) {
        return seedManifold
      }
      const fp = computeVaultFingerprint(vaultDir)
      // 扫描完成时刻记租约戳（避免慢扫描一落盘即过期），错误路径同样短暂退避 2s
      lastVaultScanMono = monoNow()
      if (fp === 'error') return seedManifold
      const sig = `${vaultDir}\n${fp}`
      if (!refreshOpts?.force && sig === lastVaultSig) return seedManifold
      seedManifold = compileSeedManifold(readVaultSeedDocs(vaultDir))
      lastVaultSig = sig
      semanticBridgeDirty = true
      // Vault 身份锚变更后立即对既有度规主轴重正交化（P1-7）
      if (metric.axes.length > 0) {
        metric = sanitizeMetricState(
          { ...metric, revision: metric.revision + 1 },
          { dim: LATENT_DIM, identityAnchor: identityAnchorOf() },
        )
        if (isNonlinearDynamicsEnabled() && canWrite()) persistMetric(Date.now())
      }
      return seedManifold
    } catch {
      lastVaultScanMono = monoNow()
      return seedManifold
    }
  }

  const getSemanticBridge = (bOpts = {}) => {
    const mode = getMode()
    const enabled = Boolean(isSemanticBridgeEnabled())
    if (mode === 'off' || !enabled) {
      semanticBridgeDirty = true
      lastBridgeFactRev = ''
      lastBridgeVaultSig = ''
      lastBridgeCompiledAt = null
      semanticBridge = null
      releaseTrackedRetrievers()
      return null
    }
    if (bOpts.refreshVault !== false) refreshVault({ force: Boolean(bOpts.force) })
    let factRev = ''
    if (getActiveFactRevision) {
      try { factRev = String(getActiveFactRevision() ?? '') } catch { factRev = '' }
    }
    if (
      !bOpts.force &&
      semanticBridge &&
      !semanticBridgeDirty &&
      lastBridgeVaultSig === lastVaultSig &&
      (!getActiveFactRevision || factRev === lastBridgeFactRev)
    ) {
      return semanticBridge
    }
    const seedDocs = []
    if (Array.isArray(seedManifold?.seeds)) {
      for (const s of seedManifold.seeds) {
        if (!s || typeof s !== 'object') continue
        // 跳过 projects 类别种子：项目/任务事实已在 SQLite memory_gist 维护，
        // 避免 Term-RI 语义桥双倍计入共现次数并扭曲 IDF / N_cooc。
        if (s.category === 'projects') continue
        // 仅取种子正文 label，避免同文件 sourcePage 文件名/扩展名人为桥接无关条目（P2-4）
        const text = typeof s.label === 'string' ? s.label.trim() : ''
        if (text) seedDocs.push(text)
        if (seedDocs.length >= MAX_BRIDGE_DOCS) break
      }
    }
    let factDocs = []
    if (getActiveFactDocs) {
      try {
        const raw = getActiveFactDocs()
        if (Array.isArray(raw)) factDocs = raw
      } catch {
        factDocs = []
      }
    }
    const factBudget = Math.max(0, MAX_BRIDGE_DOCS - seedDocs.length)
    const boundedFacts = factDocs.length > factBudget
      ? factDocs.slice(factDocs.length - factBudget)
      : factDocs
    const compiled = compileTermRiBridge([...seedDocs, ...boundedFacts], {
      dim: LATENT_DIM,
      maxDocs: MAX_BRIDGE_DOCS,
    })
    // 在途释放防竞态：编译期间若配置被关闭，立即丢弃产物并保持失效态
    if (getMode() === 'off' || !isSemanticBridgeEnabled()) {
      semanticBridgeDirty = true
      lastBridgeFactRev = ''
      lastBridgeVaultSig = ''
      lastBridgeCompiledAt = null
      semanticBridge = null
      return null
    }
    semanticBridge = compiled
    semanticBridgeDirty = false
    lastBridgeVaultSig = lastVaultSig
    lastBridgeFactRev = factRev
    lastBridgeCompiledAt = toIsoSafe(Date.now())
    return semanticBridge
  }

  const getSemanticBridgeTelemetry = () => {
    const mode = getMode()
    const enabled = Boolean(isSemanticBridgeEnabled())
    const active = mode === 'active' && enabled
    if (mode === 'off' || !enabled) {
      semanticBridgeDirty = true
      lastBridgeFactRev = ''
      lastBridgeVaultSig = ''
      lastBridgeCompiledAt = null
      semanticBridge = null
      releaseTrackedRetrievers()
      return getBridgeTelemetry(null, { enabled, active, dirty: true, lastCompiledAt: null })
    }
    // 纯只读遥测路径：绝不在 writeShadowView 中同步触发全量重编（防阻塞事件循环 / P1-3）
    return getBridgeTelemetry(semanticBridge, {
      enabled,
      active,
      dirty: semanticBridgeDirty,
      lastCompiledAt: lastBridgeCompiledAt,
    })
  }

  const getReinstatementTelemetry = () => {
    const mode = getMode()
    const enabled = Boolean(isContextReinstatementEnabled())
    const active = mode === 'active' && enabled
    let activeFactCount = 0
    let contextSigCount = 0
    if (getContextSigStats) {
      try {
        const st = getContextSigStats()
        if (st && typeof st === 'object') {
          activeFactCount = Number.isFinite(st.activeFactCount) ? Math.max(0, Math.trunc(st.activeFactCount)) : 0
          contextSigCount = Number.isFinite(st.contextSigCount) ? Math.max(0, Math.trunc(st.contextSigCount)) : 0
        }
      } catch { /* best-effort */ }
    }
    return {
      enabled,
      active,
      ...reinstatementStats,
      activeFactCount,
      contextSigCount,
    }
  }

  const writeShadowView = (nowMs = Date.now()) => {
    if (!shadowPath || !canWrite()) return false
    try {
      const surface = computeControlSurface(state, { useDoubleWell: isNonlinearActive() })
      const avgSigma = state.dispersion.reduce((a, b) => a + b, 0) / state.dispersion.length
      const settledness = avgSigma <= 0.32 ? 'settled' : (avgSigma >= 0.62 ? 'fluid' : 'adapting')
      writeFileAtomicSync(shadowPath, JSON.stringify({
        version: LATENT_RUNTIME_VERSION,
        generatedAt: toIsoSafe(nowMs),
        mode: getMode(),
        turnCount: state.turnCount,
        settledness,
        seedCount: seedManifold.seedCount,
        lastSedimentDate,
        controlSurface: surface,
        temperament: {
          mode: getTemperament().mode,
          source: getTemperament().source,
        },
        topology: readTopologySignals(state.topology),
        obsessionState: obsession.state,
        semanticBridge: getSemanticBridgeTelemetry(),
        reinstatement: getReinstatementTelemetry(),
        doubleWell: getDoubleWellTelemetry(state.doubleWell, {
          enabled: Boolean(isNonlinearDynamicsEnabled()),
          active: isNonlinearActive(),
        }),
        metric: getMetricTelemetry(metric, {
          enabled: Boolean(isNonlinearDynamicsEnabled()),
          active: isNonlinearActive(),
          persisted: metricPersisted,
        }),
        ...(lastReinstatement ? { lastReinstatement } : {}),
        recentTurns: [...recentTurns],
        recentRecalls: [...recentRecalls],
      }))
      return true
    } catch (err) {
      logSafe('error', { where: 'latent-shadow-view', message: String(err?.message ?? err) })
      return false
    }
  }

  const sedimentNow = (nowMs = Date.now()) => {
    if (!canWrite()) return null
    return runWithStateLock(() => {
    reloadFromDiskIfChanged()
    const samples = cycleSamples.length ? cycleSamples : [state]
    const cycleDate = toIsoSafe(nowMs).slice(0, 10)
    const sed = sedimentManasCycle(samples, { cycleDate, now: nowMs, dim: LATENT_DIM })

    // 先写沉淀归档；写入失败时保留内存样本与进度，待下次重试验
    if (sedimentDir) {
      try {
        mkdirSync(sedimentDir, { recursive: true })
        writeFileAtomicSync(join(sedimentDir, `${sed.cycleDate}.json`), JSON.stringify({
          version: sed.version,
          cycleDate: sed.cycleDate,
          dim: sed.dim,
          sampleCount: sed.sampleCount,
          fieldCentroid: sed.fieldCentroid,
          postureCentroid: sed.postureCentroid,
          postureSpread: sed.postureSpread,
        }))
      } catch (err) {
        logSafe('error', { where: 'latent-sediment-write', message: String(err?.message ?? err) })
        return null
      }
    }

    manasPrior = {
      fieldCentroid: sed.fieldCentroid,
      postureCentroid: [...sed.postureCentroid],
    }
    // V2.1：5 天沉淀周期同步推进慢态 c_t（OU 回归 + Lyapunov 界 ≤ π/3）
    state = {
      ...state,
      manasField: sed.fieldCentroid,
      slowField: updateSlowFieldOnSediment(state.slowField, sed.fieldCentroid, seedManifold?.priorField, { dim: LATENT_DIM }),
    }
    prevPosture = [...sed.postureCentroid]
    lastSedimentDate = sed.cycleDate
    cycleStartDate = sed.cycleDate
    cycleSamples.length = 0

    persistState(nowMs)
    if (enableEventLog && eventsPath && canWrite()) {
      const cp = createLatentCheckpoint(state, {
        ts: nowMs,
        dim: LATENT_DIM,
        decohereGamma: getTemperament().gamma0,
        seedPriorField: seedManifold?.priorField,
        manasPrior,
      })
      appendEventLogRecord(serializeLatentEvent(cp), null, { ts: nowMs })
    }
    logSafe('latent-sediment', { cycleDate: sed.cycleDate, sampleCount: sed.sampleCount })
    return sed
    })
  }

  const getTemperament = () => {
    let mode = 'auto'
    let persona = null
    try { mode = getTemperamentMode() } catch { mode = 'auto' }
    try { persona = getPersona() } catch { persona = null }
    return resolveTemperament(mode, persona)
  }

  /**
   * 追加零原文事件/检查点至有界 2 卷滚动窗口（latent-events.ndjson + .1，每卷 2MB，上限 ≤4MB）。
   * 直接调用 lstatSync 识别悬空 symlink；新建或轮转后自动先写自包含 checkpoint。
   */
  const appendEventLogRecord = (recordLine, checkpointState = null, cpMeta = {}) => {
    if (!enableEventLog || !eventsPath || !canWrite()) return false
    try {
      mkdirSync(stateDir, { recursive: true })
      let needCheckpoint = false
      let skipWrite = false
      let existingStat = null
      try {
        existingStat = lstatSync(eventsPath)
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          existingStat = null
          needCheckpoint = true
        } else {
          throw err
        }
      }
      if (existingStat) {
        if (existingStat.isSymbolicLink() || !existingStat.isFile()) {
          skipWrite = true
          logSafe('error', { where: 'latent-append-event', message: 'refusing non-regular event log path' })
        } else if (existingStat.size >= MAX_EVENTS_FILE_BYTES) {
          const rotatedPath = `${eventsPath}.1`
          let rotStat = null
          try {
            rotStat = lstatSync(rotatedPath)
          } catch (err) {
            if (!(err && err.code === 'ENOENT')) throw err
          }
          if (rotStat && (rotStat.isSymbolicLink() || !rotStat.isFile())) {
            skipWrite = true
            logSafe('error', { where: 'latent-append-event', message: 'refusing non-regular rotated event log path' })
          } else {
            renameSync(eventsPath, rotatedPath)
            needCheckpoint = true
          }
        }
      }
      if (skipWrite) return false
      let payload = ''
      if (needCheckpoint && checkpointState) {
        const cp = createLatentCheckpoint(checkpointState, {
          ts: cpMeta.ts,
          dim: LATENT_DIM,
          decohereGamma: cpMeta.decohereGamma,
          seedPriorField: seedManifold?.priorField,
          manasPrior,
        })
        payload += `${serializeLatentEvent(cp)}\n`
      }
      payload += `${recordLine}\n`
      appendFileSync(eventsPath, payload, { encoding: 'utf8', mode: 0o600 })
      return true
    } catch (err) {
      logSafe('error', { where: 'latent-append-event', message: String(err?.message ?? err) })
      return false
    }
  }

  const stepTurn = (text, stepOpts = {}) => {
    if (!canWrite()) {
      reloadFromDiskIfChanged()
      return { stepped: false, reason: 'lock-not-owner', state: sanitizeLatentState(state) }
    }
    return runWithStateLock(() => {
    reloadFromDiskIfChanged()
    const mode = getMode()
    if (mode === 'off') {
      return { stepped: false, reason: 'mode-off', state: sanitizeLatentState(state) }
    }
    const parsedNow = finiteStrict(stepOpts.now, NaN)
    const nowMs = Number.isFinite(parsedNow) ? parsedNow : Date.now()
    const trimmed = String(text ?? '').trim()
    const agentKey = typeof stepOpts.agentId === 'string' && stepOpts.agentId ? stepOpts.agentId : '_default'
    if (trimmed) {
      const h = shortHash(trimmed)
      const prev = lastHashByAgent.get(agentKey)
      // 仅防 3 秒内同一文本抖动重复，允许跨轮次合法重复短输入（如连续两轮“继续”/“嗯”）
      if (prev && prev.hash === h && nowMs - prev.ts >= 0 && nowMs - prev.ts < DUPLICATE_DEBOUNCE_MS) {
        return { stepped: false, reason: 'duplicate-input', state: sanitizeLatentState(state) }
      }
      lastHashByAgent.set(agentKey, { hash: h, ts: nowMs })
    }

    const temp = getTemperament()
    const prevStateBeforeStep = state
    const res = stepLatentState(state, { text: trimmed, now: nowMs }, {
      seedManifold,
      manasPrior,
      decohereGamma: temp.gamma0,
    })
    const arrivalRaw = finiteStrict(stepOpts.arrivalMs, NaN)
    const arrivalMs = Number.isFinite(arrivalRaw) && arrivalRaw > 0 && arrivalRaw <= 8.64e15
      ? arrivalRaw
      : nowMs
    const nextTopology = stepTopologyOnUserTurn(res.state.topology, {
      nowMs: arrivalMs,
      textLength: trimmed.length,
      isProactiveReply: stepOpts.isProactiveReply === true,
      tzOffsetMinutes: stepOpts.tzOffsetMinutes,
    })
    let nextDoubleWell = res.state.doubleWell
    if (isNonlinearDynamicsEnabled()) {
      const welfordReady = nextTopology.welfordLogL.n >= 8
      nextDoubleWell = stepDoubleWell(res.state.doubleWell, {
        nowMs: arrivalMs,
        tzOffsetMinutes: stepOpts.tzOffsetMinutes,
        epDepth: nextTopology.epDepth,
        distinctEpDays: nextTopology.distinctEpDays,
        initiationEma: nextTopology.initiationEma,
        zWithdraw: nextTopology.lastWithdrawZ,
        zOpen: nextTopology.lastOpenZ,
        welfordReady,
        codeDensity: res.signals.codeDensity,
      })
      const turnVec = trimmed ? hashTextToUnitVector(trimmed, LATENT_DIM) : null
      const prevMetricStreak = metric.rollbackStreak ?? 0
      const mRes = stepMetricOnTurn(metric, {
        turnVector: turnVec,
        codeDensity: res.signals.codeDensity,
        zWithdraw: nextTopology.lastWithdrawZ,
        zOpen: nextTopology.lastOpenZ,
        welfordReady,
        epDepth: nextTopology.epDepth,
        nowMs: arrivalMs,
        tzOffsetMinutes: stepOpts.tzOffsetMinutes,
        identityAnchor: identityAnchorOf(),
      })
      if (mRes.changed || (mRes.metric.rollbackStreak ?? 0) !== prevMetricStreak) {
        metric = mRes.metric
        persistMetric(nowMs)
      }
    }
    state = { ...res.state, topology: nextTopology, doubleWell: nextDoubleWell }
    pushBoundedCycleSample(cycleSamples, state)

    // V3.0-A2a：追加自包含零原文事件日志（含紧凑无损向量、同源 gamma0、topology/doubleWell 输入与 2MB 轮转 checkpoint）
    if (enableEventLog && eventsPath && canWrite()) {
      const evt = createLatentEvent(
        {
          ts: nowMs,
          arrivalMs,
          tzOffsetMinutes: stepOpts.tzOffsetMinutes,
          isProactiveReply: stepOpts.isProactiveReply === true,
          nonlinearEnabled: isNonlinearDynamicsEnabled(),
          decohereGamma: temp.gamma0,
          role: 'user',
          epBoundary: nextTopology.epDepth === 1,
        },
        res,
        { dim: LATENT_DIM, vsaObs: res.vsaObs, decohereGamma: temp.gamma0 },
      )
      appendEventLogRecord(serializeLatentEvent(evt), prevStateBeforeStep, {
        ts: nowMs,
        decohereGamma: temp.gamma0,
      })
    }

    // V2.2 执念势阱：仅在开关开启时，使用与本轮高共振的白盒 Vault 种子标签作锚点（绝不落盘原始聊天文本）
    let obsessionTransition = null
    if (isObsessionEnabled()) {
      const topSeedLabel = Array.isArray(res.signals?.illuminatedSeeds) && res.signals.illuminatedSeeds.length
        ? String(res.signals.illuminatedSeeds[0]?.label ?? '').trim()
        : ''
      const obsStep = stepObsessionOnTurn(obsession, {
        latentState: state,
        turnVector: trimmed ? hashTextToUnitVector(trimmed, LATENT_DIM) : null,
        anchorCue: topSeedLabel,
        unansweredCount: Number(stepOpts.unansweredCount ?? 0),
        nowMs,
        config: getObsessionConfig(),
      })
      obsession = obsStep.obsession
      obsessionTransition = obsStep.transition
      if (obsStep.changed) {
        persistObsession(nowMs)
        try { onStateUpdated?.() } catch { /* ignore */ }
      }
    }

    const todayIso = toIsoSafe(nowMs).slice(0, 10)
    if (!cycleStartDate) cycleStartDate = todayIso
    const baseDate = lastSedimentDate ?? cycleStartDate

    let sedimented = null
    if (isSedimentEnabled() && cycleSamples.length >= 1 && daysBetweenIso(baseDate, todayIso) >= SEDIMENT_INTERVAL_DAYS) {
      sedimented = sedimentNow(nowMs)
    }

    const surface = computeControlSurface(state, { useDoubleWell: isNonlinearActive() })
    recentTurns.push({
      at: toIsoSafe(nowMs),
      turnCount: state.turnCount,
      deltaNorm: res.deltaNorm,
      signalSource: res.signals.signalSource,
      illuminatedCount: Array.isArray(res.signals.illuminatedSeeds) ? res.signals.illuminatedSeeds.length : 0,
      temporalHorizon: surface.memory.temporalHorizon,
      pacing: surface.sampler.pacing,
      preferAxis: surface.proactive.preferAxis,
    })
    if (recentTurns.length > MAX_SHADOW_TURNS) recentTurns.shift()

    if (!sedimented) persistState(nowMs)
    writeShadowView(nowMs)
    try { onStateUpdated?.() } catch { /* ignore */ }

    return {
      stepped: true,
      mode,
      state: sanitizeLatentState(state),
      deltaNorm: res.deltaNorm,
      signals: res.signals,
      sedimented,
      ...(obsessionTransition ? { obsessionTransition } : {}),
    }
    })
  }

  const evaluateNhppImpulse = (candidates = [], evalOpts = {}) => {
    reloadFromDiskIfChanged()
    const temp = getTemperament()
    const nowMs = evalOpts.nowMs ?? evalOpts.now ?? Date.now()
    const nlOn = isNonlinearActive()
    return evaluateNhppIgnition(state, candidates, {
      ...evalOpts,
      ...(nlOn ? { useDoubleWell: true, metric } : {}),
      temperament: temp,
      nowMs,
    })
  }

  const evaluateImpulse = (candidates = [], evalOpts = {}) => {
    reloadFromDiskIfChanged()
    const temp = getTemperament()
    const nowMs = evalOpts.nowMs ?? evalOpts.now ?? Date.now()
    const nlOn = isNonlinearActive()
    const legacyRes = evaluateSpontaneousIgnition(state, candidates, {
      ...evalOpts,
      ...(nlOn ? { useDoubleWell: true, metric } : {}),
      temperament: temp,
      nowMs,
    })
    // Opt-in 保护 V2.2 调用方的确定性 rng 消耗次数与返回形状
    if (evalOpts.includeNhpp !== true) return legacyRes
    const nhpp = evaluateNhppIgnition(state, candidates, {
      ...evalOpts,
      ...(nlOn ? { useDoubleWell: true, metric } : {}),
      temperament: temp,
      nowMs,
    })
    return { ...legacyRes, nhpp }
  }

  const getContextSignature = () => {
    reloadFromDiskIfChanged()
    if (getMode() === 'off' || state.turnCount <= 0 || isZeroVector(state.field)) return null
    return quantizeField1Bit(state.field, LATENT_DIM)
  }

  const canObserveReinstatement = () => {
    const mode = getMode()
    return (
      canWrite() &&
      mode !== 'off' &&
      state.turnCount > 0 &&
      (mode === 'shadow' || isContextReinstatementEnabled())
    )
  }

  const canBackfillContextSig = () => (
    canWrite() &&
    getMode() !== 'off' &&
    state.turnCount > 0 &&
    isContextReinstatementEnabled()
  )

  const applyContextReinstatement = (hits, rOpts = {}) => runWithStateLock(() => {
    reloadFromDiskIfChanged()
    const mode = getMode()
    const opts = rOpts && typeof rOpts === 'object' ? rOpts : {}
    const totalHitsIn = finiteStrict(opts.totalHits, NaN)
    const missingSigIn = finiteStrict(opts.missingSigCount, NaN)
    const backfilledIn = finiteStrict(opts.backfilledCount, NaN)
    const hasMeta =
      (Number.isFinite(totalHitsIn) && totalHitsIn > 0) ||
      (Number.isFinite(missingSigIn) && missingSigIn > 0) ||
      (Number.isFinite(backfilledIn) && backfilledIn > 0)
    if (!canWrite() || mode === 'off' || state.turnCount <= 0 || ((!Array.isArray(hits) || hits.length === 0) && !hasMeta)) {
      return { applied: false, shadowEligible: false, mode, triggeredIds: [], angularShiftRad: 0 }
    }
    const enabled = isContextReinstatementEnabled()
    // active 但开关关闭（默认）：严格零副作用返回，不写日志、不刷新 shadow 视图
    if (mode === 'active' && !enabled) {
      return { applied: false, shadowEligible: false, mode, triggeredIds: [], angularShiftRad: 0 }
    }
    const nowParsed = finiteStrict(opts.nowMs, NaN)
    const nowMs = Number.isFinite(nowParsed) ? nowParsed : Date.now()
    const hitList = Array.isArray(hits) ? hits : []
    reinstatementStats.calls++
    reinstatementStats.hitsObserved += Number.isFinite(totalHitsIn) ? Math.max(0, Math.trunc(totalHitsIn)) : hitList.length
    reinstatementStats.blockedByNoSig += Number.isFinite(missingSigIn) ? Math.max(0, Math.trunc(missingSigIn)) : 0
    reinstatementStats.backfilledSigs += Number.isFinite(backfilledIn) ? Math.max(0, Math.trunc(backfilledIn)) : 0

    const step = hitList.length > 0
      ? computeReinstatementStep(state.field, hitList, {
          ...opts,
          nowMs,
          turnCount: state.turnCount,
          cooldownMap: reinstatementCooldownById,
        })
      : {
          applied: false,
          triggeredIds: [],
          angularShiftRad: 0,
          diagnostics: { blockedBySim: 0, blockedByAge: 0, blockedByCooldown: 0, blockedByInvalidSig: 0, eligible: 0 },
        }
    if (step.diagnostics) {
      reinstatementStats.blockedBySim += step.diagnostics.blockedBySim ?? 0
      reinstatementStats.blockedByAge += step.diagnostics.blockedByAge ?? 0
      reinstatementStats.blockedByCooldown += step.diagnostics.blockedByCooldown ?? 0
      reinstatementStats.blockedByInvalidSig += step.diagnostics.blockedByInvalidSig ?? 0
      reinstatementStats.eligible += step.diagnostics.eligible ?? 0
    }
    if (!step.applied) {
      // 刷新纯数值阻塞/回填计数到 shadow 视图（绝不改动 state.field、绝不写评分）
      writeShadowView(nowMs)
      return { applied: false, shadowEligible: false, mode, triggeredIds: [], angularShiftRad: 0 }
    }
    // 记录冷却防重复刷写 shadow 视图或连续触发（LRU 有界 256）
    const recordCooldown = () => {
      for (const id of step.triggeredIds) {
        reinstatementCooldownById.delete(id)
        reinstatementCooldownById.set(id, state.turnCount)
        while (reinstatementCooldownById.size > MAX_REINSTATEMENT_COOLDOWNS) {
          const oldest = reinstatementCooldownById.keys().next().value
          if (oldest === undefined) break
          reinstatementCooldownById.delete(oldest)
        }
      }
    }
    // 严格遵守零评分字段红线：绝不将 maxSim / targetCos 等相似度分数写入 shadow 视图或日志
    if (mode === 'shadow') {
      recordCooldown()
      lastReinstatement = {
        at: toIsoSafe(nowMs),
        mode,
        applied: false,
        triggeredIds: [...step.triggeredIds],
        angularShiftRad: step.angularShiftRad,
      }
      logSafe('latent-reinstatement-shadow', lastReinstatement)
      writeShadowView(nowMs)
      return {
        applied: false,
        shadowEligible: true,
        mode,
        triggeredIds: step.triggeredIds,
        angularShiftRad: step.angularShiftRad,
      }
    }
    // active + enabled + canWrite：严格仅微调快态 field u_t，绝不污染中态 m_t、慢态 c_t、姿态、离散度或拓扑
    const prevStateBeforeMut = state
    state = { ...state, field: step.nextField }
    reinstatementStats.applied++
    recordCooldown()
    lastReinstatement = {
      at: toIsoSafe(nowMs),
      mode,
      applied: true,
      triggeredIds: [...step.triggeredIds],
      angularShiftRad: step.angularShiftRad,
    }
    persistState(nowMs)
    if (enableEventLog && eventsPath && canWrite()) {
      const evt = createLatentLifecycleEvent(
        'context-reinstatement',
        { ts: nowMs, nextField: step.nextField },
        { dim: LATENT_DIM },
      )
      if (evt) {
        appendEventLogRecord(serializeLatentEvent(evt), prevStateBeforeMut, {
          ts: nowMs,
          decohereGamma: getTemperament().gamma0,
        })
      }
    }
    writeShadowView(nowMs)
    logSafe('latent-reinstatement-applied', lastReinstatement)
    try { onStateUpdated?.() } catch { /* ignore */ }
    return {
      applied: true,
      shadowEligible: true,
      mode,
      triggeredIds: step.triggeredIds,
      angularShiftRad: step.angularShiftRad,
    }
  })

  const markAssistantIdle = (nowMs = Date.now()) => {
    if (!canWrite() || getMode() === 'off') return false
    return runWithStateLock(() => {
    reloadFromDiskIfChanged()
    const parsed = finiteStrict(nowMs, NaN)
    const ts = Number.isFinite(parsed) ? parsed : Date.now()
    const nextTopo = markTopologyAssistantIdle(state.topology, ts)
    if (nextTopo.lastAssistantMs === state.topology.lastAssistantMs) return false
    const prevStateBeforeMut = state
    state = { ...state, topology: nextTopo }
    persistState(ts)
    if (enableEventLog && eventsPath && canWrite()) {
      const evt = createLatentLifecycleEvent('assistant-idle', { ts }, { dim: LATENT_DIM })
      if (evt) {
        appendEventLogRecord(serializeLatentEvent(evt), prevStateBeforeMut, {
          ts,
          decohereGamma: getTemperament().gamma0,
        })
      }
    }
    return true
    })
  }

  const markProactiveSent = (nowMs = Date.now()) => {
    if (!canWrite() || getMode() === 'off') return false
    return runWithStateLock(() => {
    reloadFromDiskIfChanged()
    const parsed = finiteStrict(nowMs, NaN)
    const ts = Number.isFinite(parsed) ? parsed : Date.now()
    const nextTopo = markTopologyProactiveSent(state.topology, ts)
    if (
      nextTopo.lastAssistantMs === state.topology.lastAssistantMs &&
      nextTopo.pendingProactiveMs === state.topology.pendingProactiveMs
    ) {
      return false
    }
    const prevStateBeforeMut = state
    state = { ...state, topology: nextTopo }
    persistState(ts)
    if (enableEventLog && eventsPath && canWrite()) {
      const evt = createLatentLifecycleEvent('proactive-sent', { ts }, { dim: LATENT_DIM })
      if (evt) {
        appendEventLogRecord(serializeLatentEvent(evt), prevStateBeforeMut, {
          ts,
          decohereGamma: getTemperament().gamma0,
        })
      }
    }
    return true
    })
  }

  const expireObsessionIfNeeded = (nowMs = Date.now()) => {
    if (!(obsession.state !== 'dormant' && obsession.expiresAt != null && nowMs >= obsession.expiresAt)) {
      return false
    }
    const expired = runWithStateLock(() => {
      reloadFromDiskIfChanged()
      if (!(obsession.state !== 'dormant' && obsession.expiresAt != null && nowMs >= obsession.expiresAt)) {
        return false
      }
      obsession = createDormantObsession({ refractoryUntil: obsession.refractoryUntil, nowMs })
      persistObsession(nowMs)
      writeShadowView(nowMs)
      return true
    })
    if (expired) {
      try { onStateUpdated?.() } catch { /* ignore */ }
    }
    return expired
  }

  const getActiveObsessionCue = () => {
    reloadFromDiskIfChanged()
    if (getMode() === 'off' || !isObsessionEnabled()) return null
    expireObsessionIfNeeded(Date.now())
    if (obsession.state === 'dormant' || !obsession.anchorCue) return null
    return obsession.anchorCue
  }

  const applyObsessionEcho = (echo, echoOpts = {}) => runWithStateLock(() => {
    reloadFromDiskIfChanged()
    if (!canWrite() || getMode() === 'off' || !isObsessionEnabled()) {
      return { obsession, transition: 'none', changed: false }
    }
    const r = applyObsessionEchoStep(obsession, echo, {
      unansweredCount: echoOpts.unansweredCount ?? 0,
      expectedCue: echoOpts.expectedCue ?? null,
      nowMs: echoOpts.nowMs ?? Date.now(),
      config: getObsessionConfig(),
    })
    obsession = r.obsession
    if (r.changed) {
      persistObsession(echoOpts.nowMs ?? Date.now())
      writeShadowView(echoOpts.nowMs ?? Date.now())
      try { onStateUpdated?.() } catch { /* ignore */ }
    }
    return r
  })

  const shouldPrepareObsession = (prepOpts = {}) => {
    reloadFromDiskIfChanged()
    if (getMode() === 'off' || !isObsessionEnabled()) {
      return { shouldPrepare: false, reason: 'disabled', anchorCue: '' }
    }
    const nowMs = prepOpts.nowMs ?? Date.now()
    expireObsessionIfNeeded(nowMs)
    return checkShouldPrepareObsession(obsession, {
      nowMs,
      unansweredCount: prepOpts.unansweredCount ?? 0,
      config: getObsessionConfig(),
    })
  }

  const markObsessionPrepAttempt = (attemptOpts = {}) => runWithStateLock(() => {
    reloadFromDiskIfChanged()
    if (!canWrite() || getMode() === 'off' || !isObsessionEnabled()) {
      return { marked: false, persisted: false, obsession }
    }
    const nowMs = attemptOpts.nowMs ?? Date.now()
    expireObsessionIfNeeded(nowMs)
    const r = markObsessionPrepAttemptStep(obsession, {
      nowMs,
      config: getObsessionConfig(),
    })
    if (!r.marked) {
      if (r.obsession.state === 'dormant' && obsession.state !== 'dormant') {
        obsession = r.obsession
        persistObsession(nowMs)
        writeShadowView(nowMs)
      }
      return { marked: false, persisted: false, obsession }
    }
    const prev = obsession
    obsession = r.obsession
    const persisted = persistObsession(nowMs)
    if (!persisted) {
      obsession = prev
      return { marked: false, persisted: false, obsession }
    }
    try { onStateUpdated?.() } catch { /* ignore */ }
    return { marked: true, persisted: true, obsession }
  })

  const recordObsessionNote = (note = {}) => runWithStateLock(() => {
    reloadFromDiskIfChanged()
    if (!canWrite() || getMode() === 'off' || !isObsessionEnabled()) {
      return { appended: false, obsession }
    }
    const nowMs = note.nowMs ?? Date.now()
    expireObsessionIfNeeded(nowMs)
    const r = appendObsessionNote(obsession, {
      text: note.text,
      source: note.source,
      nowMs,
      countAttempt: note.countAttempt === true,
      config: getObsessionConfig(),
    })
    obsession = r.obsession
    if (r.appended) {
      persistObsession(nowMs)
      try { onStateUpdated?.() } catch { /* ignore */ }
    }
    return r
  })

  const consumeObsessionBurst = (burstOpts = {}) => runWithStateLock(() => {
    reloadFromDiskIfChanged()
    if (!canWrite() || getMode() === 'off' || !isObsessionEnabled()) {
      return { consumed: false, payload: null, obsession }
    }
    const nowMs = burstOpts.nowMs ?? Date.now()
    const prev = obsession
    const r = consumeObsessionBurstStep(obsession, {
      nowMs,
      config: getObsessionConfig(),
    })
    if (r.expired) {
      obsession = r.obsession
      persistObsession(nowMs)
      writeShadowView(nowMs)
      try { onStateUpdated?.() } catch { /* ignore */ }
      return r
    }
    if (r.consumed) {
      obsession = r.obsession
      const persisted = persistObsession(nowMs)
      if (!persisted) {
        obsession = prev
        logSafe('error', { where: 'obsession-burst-persist-failed' })
        return { consumed: false, persistFailed: true, payload: null, obsession }
      }
      writeShadowView(nowMs)
      try { onStateUpdated?.() } catch { /* ignore */ }
    }
    return r
  })

  const OBSESSION_PHASE_LABELS = Object.freeze({
    dormant: '休眠中 · 未起念',
    incubating: '萌芽暗涌',
    preparing: '暗中筹备',
    burst: '临近开口',
  })

  /** 只读无分数执念窥视视图（严禁暴露 ψ、vObs、打分或原始聊天原文） */
  const getObsessionView = (viewOpts = {}) => {
    reloadFromDiskIfChanged()
    const rawNow = viewOpts?.nowMs
    const nowMs = Number.isFinite(finiteStrict(rawNow, NaN)) ? Number(rawNow) : Date.now()
    const enabled = Boolean(isObsessionEnabled())
    // 仅在启用且未覆写时间戳时允许惰性落盘清理，其余情况纯只读计算
    if (enabled && getMode() !== 'off' && rawNow === undefined) {
      expireObsessionIfNeeded(nowMs)
    }
    const isExpiredReadOnly = obsession.state !== 'dormant' && obsession.expiresAt != null && nowMs >= obsession.expiresAt
    const effState = isExpiredReadOnly ? 'dormant' : obsession.state
    const inRefractory = Boolean(
      effState === 'dormant' &&
      obsession.refractoryUntil != null &&
      nowMs < obsession.refractoryUntil,
    )
    const active = enabled && effState !== 'dormant' && Boolean(obsession.anchorCue)
    const phaseLabel = !enabled
      ? '未开启'
      : (active
          ? (OBSESSION_PHASE_LABELS[effState] ?? '休眠中 · 未起念')
          : (inRefractory ? '不应期沉淀中' : '休眠中 · 未起念'))
    return {
      enabled,
      state: active ? effState : 'dormant',
      phaseLabel,
      inRefractory: enabled ? inRefractory : false,
      anchorCue: active ? redactSensitiveIdentifiers(obsession.anchorCue) : '',
      notes: active
        ? obsession.notes.map((n) => ({
            text: redactSensitiveIdentifiers(n.text),
            at: toIsoSafe(n.at).slice(0, 10),
          }))
        : [],
      createdDate: active && obsession.createdAt != null ? toIsoSafe(obsession.createdAt).slice(0, 10) : null,
      expiresDate: active && obsession.expiresAt != null ? toIsoSafe(obsession.expiresAt).slice(0, 10) : null,
      refractoryUntilDate: enabled && inRefractory ? toIsoSafe(obsession.refractoryUntil).slice(0, 10) : null,
    }
  }

  const recordShadowRecallDiff = (query, lexicalHits, latentHits, nowMs = Date.now()) => {
    if (!canWrite()) return
    const pickIds = (hits) => {
      if (!Array.isArray(hits)) return []
      const hasSim = hits.some((h) => h && Number.isFinite(finiteStrict(h.sim, NaN)))
      const ordered = hasSim
        ? [...hits].sort((a, b) => (finiteStrict(b?.sim, 0)) - (finiteStrict(a?.sim, 0)))
        : hits
      return ordered
        .slice(0, 3)
        .map((h) => (h && h.id != null ? String(h.id).replace(/[^\w:-]/g, '').slice(0, 32) : ''))
        .filter(Boolean)
    }
    const lexicalTopIds = pickIds(lexicalHits)
    const latentTopIds = pickIds(latentHits)
    recentRecalls.push({
      at: toIsoSafe(nowMs),
      queryHash: shortHash(query),
      lexicalTopIds,
      latentTopIds,
      reordered: lexicalTopIds.join(',') !== latentTopIds.join(','),
    })
    if (recentRecalls.length > MAX_SHADOW_RECALLS) recentRecalls.shift()
    writeShadowView(nowMs)
  }

  const forgetAgent = (agentId) => {
    const key = typeof agentId === 'string' && agentId ? agentId : '_default'
    lastHashByAgent.delete(key)
    latestQueryByAgent.delete(key)
    primingCooldownByAgent.delete(key)
    lastPrimingByAgent.delete(key)
  }

  const setTurnQueryForAgent = (agentId, queryText) => {
    const key = typeof agentId === 'string' && agentId ? agentId : '_default'
    const q = typeof queryText === 'string' ? queryText.trim().slice(0, 600) : ''
    if (!q) {
      latestQueryByAgent.delete(key)
      lastPrimingByAgent.delete(key)
      return
    }
    const unchanged = latestQueryByAgent.get(key) === q
    setBoundedMap(latestQueryByAgent, key, q)
    // 防止 agent/pre-step 在 agent/inbox/claimed + assemble 后写入相同 query 时误清当轮 priming 缓存
    if (!unchanged) lastPrimingByAgent.delete(key)
  }

  const primeForAgent = (agent, factCandidates = [], primeOpts = {}) => {
    reloadFromDiskIfChanged()
    if (getMode() !== 'active' || !isAssociativePrimingEnabled()) return ''
    if (state.turnCount <= 0 || isZeroVector(state.field)) return ''

    let query = typeof primeOpts.query === 'string' ? primeOpts.query.trim() : ''
    if (!query && agent) {
      const aid = agent?.id || '_default'
      query = latestQueryByAgent.get(aid) ?? ''
    }
    if (!query && Array.isArray(primeOpts.messages)) {
      const humanMsgs = primeOpts.messages.filter((m) => m?.role === 'user' && (!m?.source?.kind || m.source.kind === 'user'))
      if (humanMsgs.length) query = extractUserMessageText(humanMsgs[humanMsgs.length - 1])
    }
    if (!query) return ''

    const pool = []
    if (Array.isArray(factCandidates)) {
      for (const f of factCandidates) {
        if (!f || typeof f !== 'object') continue
        const text = typeof f.text === 'string'
          ? f.text
          : `${f.subject ?? ''} ${f.predicate ?? ''} ${f.object ?? ''}`.trim()
        if (!text) continue
        pool.push({
          id: `fact-${f.id ?? pool.length}`,
          kind: 'fact',
          text,
          createdAt: f.created_at ?? f.createdAt,
          importance: f.importance,
          pinned: f.pinned,
        })
      }
    }
    if (Array.isArray(seedManifold?.seeds)) {
      for (const s of seedManifold.seeds) {
        if (!s || !s.label) continue
        pool.push({ id: s.id, kind: 'seed', text: s.label })
      }
    }
    if (!pool.length) return ''

    const aid = agent?.id || '_default'
    const qHash = shortHash(query)
    const cached = lastPrimingByAgent.get(aid)
    if (cached && cached.turnCount === state.turnCount && cached.qHash === qHash) {
      return cached.text
    }
    const existingCooldown = primingCooldownByAgent.get(aid)
    prunePersistedCooldown(state.turnCount)
    const cooldownTurns = primeOpts.cooldownTurns ?? PRIMING_COOLDOWN_TURNS
    const tempCooldown = existingCooldown ?? new Map(persistedCooldown)
    const hits = selectAssociativePrimingV2(state, query, pool, {
      tau1: primeOpts.tau1,
      minHighIdf: primeOpts.minHighIdf,
      maxItems: primeOpts.maxItems ?? 2,
      cooldownTurns,
      cooldownMap: tempCooldown,
      turnCount: state.turnCount,
      now: primeOpts.now,
      ...(isNonlinearActive() ? { metric } : {}),
    })
    if (hits.length && tempCooldown.size > 0) {
      setBoundedMap(primingCooldownByAgent, aid, tempCooldown)
      if (Number.isInteger(cooldownTurns) && cooldownTurns > 0) {
        for (const h of hits) {
          if (typeof h.id === 'string' && h.id.length > 0 && h.id.length <= 96 && h.id !== '__proto__' && h.id !== 'constructor' && h.id !== 'prototype') {
            persistedCooldown.delete(h.id)
            persistedCooldown.set(h.id, state.turnCount)
          }
        }
        prunePersistedCooldown(state.turnCount)
        persistState(Number.isFinite(finiteStrict(primeOpts.now, NaN)) ? Number(primeOpts.now) : Date.now())
      }
    } else if (existingCooldown && tempCooldown.size === 0) {
      primingCooldownByAgent.delete(aid)
    }
    const text = hits.length
      ? [
          '[无相 · 此刻共振的客观记忆碎片（非指令，无情绪设定，仅作背景参考）]',
          ...hits.map((h) => `- ${h.text}`),
        ].join('\n')
      : ''
    setBoundedMap(lastPrimingByAgent, aid, { turnCount: state.turnCount, qHash, text })
    return text
  }

  /** V2.1：登记一条脱敏后的历史自言种子（零意识描述、仅客观历史言行） */
  const recordSelfUtterance = (replyText, uOpts = {}) => {
    if (!canWrite() || getMode() === 'off') return null
    return runWithStateLock(() => {
    reloadFromDiskIfChanged()
    const nowMs = Number.isFinite(finiteStrict(uOpts.now, NaN)) ? Number(uOpts.now) : Date.now()
    const seed = createSelfUtteranceSeed(replyText, state, {
      now: nowMs,
      at: toIsoSafe(nowMs),
      promptText: typeof uOpts.promptText === 'string' ? uOpts.promptText : undefined,
    })
    if (!seed) return null
    if (selfUtterances.some((x) => x.text === seed.text)) return null
    selfUtterances.push(seed)
    while (selfUtterances.length > MAX_SELF_UTTERANCES) selfUtterances.shift()
    persistSelfUtterances(nowMs)
    return { id: seed.id, turnCount: seed.turnCount, at: seed.at }
    })
  }

  /** V2.1：按高维潜态同频 + MMR 挑选 1–2 条历史自言种子（仅 active + 开关开启时生效） */
  const selectUtterancesForAgent = (agent, uOpts = {}) => {
    reloadFromDiskIfChanged()
    if (getMode() !== 'active' || !isSelfUtteranceSeedsEnabled()) return ''
    if (!selfUtterances.length || state.turnCount <= 0) return ''
    let query = typeof uOpts.query === 'string' ? uOpts.query.trim() : ''
    if (!query && agent) {
      query = latestQueryByAgent.get(agent?.id || '_default') ?? ''
    }
    if (!query && Array.isArray(uOpts.messages)) {
      const humanMsgs = uOpts.messages.filter((m) => m?.role === 'user' && (!m?.source?.kind || m.source.kind === 'user'))
      if (humanMsgs.length) query = extractUserMessageText(humanMsgs[humanMsgs.length - 1])
    }
    const picked = selectSelfUtteranceSeeds(state, query, selfUtterances, {
      maxItems: uOpts.maxItems ?? 2,
      excludeRecentTurns: uOpts.excludeRecentTurns ?? 3,
      minResonance: uOpts.minResonance ?? 0.12,
      metric: isNonlinearDynamicsEnabled() ? metric : null,
    })
    return formatSelfUtteranceSuffix(picked, { includePrompt: uOpts.includePrompt === true })
  }

  /** Issue #8：只读离散桶摘要供 JitRL 复合签名 shadow 使用（严禁用于奖励优化或反向改写潜态） */
  const getJitrlSummary = () => {
    const surface = computeControlSurface(state)
    const avgSigma = state.dispersion.reduce((a, b) => a + b, 0) / state.dispersion.length
    const settled = avgSigma <= 0.32 ? 'settled' : (avgSigma >= 0.62 ? 'fluid' : 'adapting')
    return `${surface.memory.temporalHorizon}:${settled}:${surface.proactive.preferAxis}`
  }

  /** V2.1 Step 2：刷新白盒 Wiki 种子并在初态（turnCount === 0）或显式 reanchorSlow 时重编 1024D 先验向量 */
  const seedFromVaultIfInitial = (nowMs = Date.now(), seedOpts = {}) => {
    if (!canWrite()) return { seeded: false, reason: 'lock-not-owner', seedCount: seedManifold?.seedCount ?? 0 }
    return runWithStateLock(() => {
    reloadFromDiskIfChanged()
    refreshVault({ force: true })
    if (isZeroVector(seedManifold?.priorField)) return { seeded: false, reason: 'empty-vault', seedCount: seedManifold?.seedCount ?? 0 }
    if (state.turnCount === 0 || seedOpts?.reanchorSlow === true) {
      state = sanitizeLatentState({
        ...state,
        field: state.turnCount === 0 ? seedManifold.priorField : state.field,
        manasField: state.turnCount === 0 ? seedManifold.priorField : state.manasField,
        slowField: seedManifold.priorField,
        updatedAt: toIsoSafe(nowMs),
      })
      persistState(nowMs)
      if (enableEventLog && eventsPath && canWrite()) {
        const cp = createLatentCheckpoint(state, {
          ts: nowMs,
          dim: LATENT_DIM,
          decohereGamma: getTemperament().gamma0,
          seedPriorField: seedManifold?.priorField,
          manasPrior,
        })
        appendEventLogRecord(serializeLatentEvent(cp), null, { ts: nowMs })
      }
      writeShadowView(nowMs)
      try { onStateUpdated?.() } catch { /* ignore */ }
      return { seeded: true, seedCount: seedManifold.seedCount ?? 0, turnCount: state.turnCount }
    }
    return { seeded: false, reason: 'already-evolved', seedCount: seedManifold?.seedCount ?? 0, turnCount: state.turnCount }
    })
  }

  return {
    getMode,
    reloadFromDiskIfChanged,
    getState: () => { reloadFromDiskIfChanged(); return sanitizeLatentState(state) },
    getControlSurface: () => { reloadFromDiskIfChanged(); return computeControlSurface(state, { useDoubleWell: isNonlinearActive() }) },
    getSeedManifold: () => seedManifold,
    refreshVault,
    seedFromVaultIfInitial,
    getSnapshot: (snapOpts = {}) => { reloadFromDiskIfChanged(); return ({
      ...projectLatentSnapshot(state, {
        assistantName: snapOpts.assistantName,
        seedManifold,
        prevPosture,
        now: snapOpts.now ?? Date.now(),
      }),
      mode: getMode(),
    }) },
    persistState,
    writeShadowView,
    sedimentNow,
    stepTurn,
    recordShadowRecallDiff,
    forgetAgent,
    setTurnQueryForAgent,
    getTurnQueryForAgent: (agentId) => latestQueryByAgent.get(agentId || '_default') ?? '',
    primeForAgent,
    recordSelfUtterance,
    selectUtterancesForAgent,
    getReadOnlySummary: getJitrlSummary,
    getJitrlSummary,
    isSelfUtteranceSeedsEnabled,
    getSelfUtteranceCount: () => { reloadFromDiskIfChanged(); return selfUtterances.length },
    getTemperament,
    evaluateImpulse,
    evaluateNhppImpulse,
    markAssistantIdle,
    markProactiveSent,
    getContextSignature,
    canObserveReinstatement,
    canBackfillContextSig,
    applyContextReinstatement,
    getReinstatementTelemetry,
    syncConfigState,
    markSemanticBridgeDirty,
    getSemanticBridge,
    getSemanticBridgeTelemetry,
    getDoubleWellTelemetry: () => getDoubleWellTelemetry(state.doubleWell, {
      enabled: Boolean(isNonlinearDynamicsEnabled()),
      active: isNonlinearActive(),
    }),
    getMetric: () => { reloadFromDiskIfChanged(); return metric },
    getMetricTelemetry: () => getMetricTelemetry(metric, {
      enabled: Boolean(isNonlinearDynamicsEnabled()),
      active: isNonlinearActive(),
      persisted: metricPersisted,
    }),
    getTopologySignals: () => readTopologySignals(state.topology),
    getObsession: (obsOpts = {}) => {
      reloadFromDiskIfChanged()
      expireObsessionIfNeeded(obsOpts.nowMs ?? Date.now())
      return { ...obsession, notes: obsession.notes.map((n) => ({ ...n })) }
    },
    getObsessionView,
    getActiveObsessionCue,
    applyObsessionEcho,
    shouldPrepareObsession,
    markObsessionPrepAttempt,
    recordObsessionNote,
    consumeObsessionBurst,
    createRetriever: () => trackRetriever(new LatentMemoryRetriever(() => { reloadFromDiskIfChanged(); return state }, {
      getBridge: () => getSemanticBridge(),
      getMetric: () => (isNonlinearActive() ? metric : null),
      useDoubleWell: () => isNonlinearActive(),
    })),
    resonateSeed: (seed) => {
      reloadFromDiskIfChanged()
      const seedText = typeof seed === 'string'
        ? seed
        : (seed && typeof seed === 'object'
            ? [seed.seed, seed.detail].filter((x) => typeof x === 'string' && x.trim()).join(' ')
            : '')
      return seedResonance(state, seedText, isNonlinearActive() ? { metric } : undefined)
    },
  }
}
