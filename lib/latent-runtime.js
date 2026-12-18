/**
 * 宿主侧 V2.0 潜态住相实时运行时（Live Runtime, Shadow Telemetry & 5-Day Geometric Sedimentation）。
 *
 * 设计约束：
 *   - 0 GPU / 0 VRAM / 0 本地神经网络权重 / 0 额外 LLM 调用；
 *   - 只依赖 root 基础设施与 `./latent/index.js` facade，严守 `import-graph` 单向无环规范；
 *   - 所有落盘文件（latent-state.json / views/latent-shadow.json / manas-latent/YYYY-MM-DD.json）
 *     严格去路径、去原始对话文本、去任何评分字段。
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from './statefile.js'
import { readVaultSeedDocs } from './presence.js'
import { isRootAgent } from './agent-utils.js'
import { isPhaseAgent, rememberFirstSourceKind, rememberHumanSpoke } from './phase-detect.js'
import { log } from './log.js'
import {
  LATENT_DIM,
  POSTURE_LIMIT,
  compileSeedManifold,
  createInitialLatentState,
  sanitizeLatentState,
  stepLatentState,
  sedimentManasCycle,
  computeControlSurface,
  projectLatentSnapshot,
  LatentMemoryRetriever,
  seedResonance,
} from './latent/index.js'

export const LATENT_RUNTIME_VERSION = 1
export const LATENT_STATE_FILE = 'latent-state.json'
export const LATENT_SHADOW_VIEW = 'latent-shadow.json'
export const SEDIMENT_INTERVAL_DAYS = 5

const MAX_SHADOW_TURNS = 20
const MAX_SHADOW_RECALLS = 20
const MAX_CYCLE_SAMPLES = 16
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
export function createLatentRuntime(opts = {}) {
  const paths = opts.paths && typeof opts.paths === 'object' ? opts.paths : {}
  const stateDir = typeof opts.stateDir === 'string' && opts.stateDir
    ? opts.stateDir
    : (typeof paths.state === 'string' ? paths.state : '')
  const vaultDir = typeof opts.vaultDir === 'string' && opts.vaultDir
    ? opts.vaultDir
    : (typeof paths.vault === 'string' ? paths.vault : '')
  const manasDataDir = typeof opts.manasDataDir === 'string' && opts.manasDataDir
    ? opts.manasDataDir
    : (typeof paths.manasData === 'string' ? paths.manasData : '')
  const logPath = opts.logPath ?? (stateDir ? join(stateDir, 'doubao-memory.log') : null)
  const canWrite = typeof opts.canWrite === 'function' ? opts.canWrite : () => true
  const getModeRaw = typeof opts.getMode === 'function' ? opts.getMode : () => 'shadow'
  const isSedimentEnabled = typeof opts.isSedimentEnabled === 'function' ? opts.isSedimentEnabled : () => true
  const onStateUpdated = typeof opts.onStateUpdated === 'function' ? opts.onStateUpdated : null

  const statePath = stateDir ? join(stateDir, LATENT_STATE_FILE) : ''
  const shadowPath = stateDir ? join(stateDir, 'views', LATENT_SHADOW_VIEW) : ''
  const sedimentDir = manasDataDir ? join(manasDataDir, 'manas-latent') : ''

  let seedManifold = compileSeedManifold(vaultDir ? readVaultSeedDocs(vaultDir) : [])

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

  const cycleSamples = []
  if (hasMatchingPersisted && Array.isArray(persisted?.cycleSamples)) {
    for (const s of persisted.cycleSamples) {
      if (s && typeof s === 'object' && !Array.isArray(s) && s.dim === LATENT_DIM && Array.isArray(s.field) && s.field.length === LATENT_DIM) {
        cycleSamples.push(sanitizeLatentState(s))
        if (cycleSamples.length >= MAX_CYCLE_SAMPLES) break
      }
    }
  }
  const recentTurns = []
  const recentRecalls = []
  const lastHashByAgent = new Map()

  const getMode = () => {
    try { return normalizeMode(getModeRaw()) } catch { return 'shadow' }
  }

  const logSafe = (event, data) => {
    if (!logPath) return
    try { log(logPath, event, data) } catch { /* ignore */ }
  }

  const persistState = (nowMs = Date.now()) => {
    if (!statePath || !canWrite()) return false
    try {
      writeFileAtomicSync(statePath, JSON.stringify({
        version: LATENT_RUNTIME_VERSION,
        updatedAt: toIsoSafe(nowMs),
        state,
        prevPosture,
        lastSedimentDate,
        cycleStartDate,
        cycleSamples,
        manasPrior,
      }))
      return true
    } catch (err) {
      logSafe('error', { where: 'latent-persist', message: String(err?.message ?? err) })
      return false
    }
  }

  const writeShadowView = (nowMs = Date.now()) => {
    if (!shadowPath || !canWrite()) return false
    try {
      const surface = computeControlSurface(state)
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
        recentTurns: [...recentTurns],
        recentRecalls: [...recentRecalls],
      }))
      return true
    } catch (err) {
      logSafe('error', { where: 'latent-shadow-view', message: String(err?.message ?? err) })
      return false
    }
  }

  const refreshVault = () => {
    try {
      seedManifold = compileSeedManifold(vaultDir ? readVaultSeedDocs(vaultDir) : [])
      return seedManifold
    } catch {
      return seedManifold
    }
  }

  const sedimentNow = (nowMs = Date.now()) => {
    if (!canWrite()) return null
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
    prevPosture = [...sed.postureCentroid]
    lastSedimentDate = sed.cycleDate
    cycleStartDate = sed.cycleDate
    cycleSamples.length = 0

    persistState(nowMs)
    logSafe('latent-sediment', { cycleDate: sed.cycleDate, sampleCount: sed.sampleCount })
    return sed
  }

  const stepTurn = (text, stepOpts = {}) => {
    if (!canWrite()) {
      return { stepped: false, reason: 'lock-not-owner', state: sanitizeLatentState(state) }
    }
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
      if (lastHashByAgent.get(agentKey) === h) {
        return { stepped: false, reason: 'duplicate-input', state: sanitizeLatentState(state) }
      }
      lastHashByAgent.set(agentKey, h)
    }

    const res = stepLatentState(state, { text: trimmed, now: nowMs }, {
      seedManifold,
      manasPrior,
    })
    state = res.state
    pushBoundedCycleSample(cycleSamples, state)

    const todayIso = toIsoSafe(nowMs).slice(0, 10)
    if (!cycleStartDate) cycleStartDate = todayIso
    const baseDate = lastSedimentDate ?? cycleStartDate

    let sedimented = null
    if (isSedimentEnabled() && cycleSamples.length >= 1 && daysBetweenIso(baseDate, todayIso) >= SEDIMENT_INTERVAL_DAYS) {
      sedimented = sedimentNow(nowMs)
    }

    const surface = computeControlSurface(state)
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
    if (typeof agentId === 'string' && agentId) lastHashByAgent.delete(agentId)
    else lastHashByAgent.delete('_default')
  }

  return {
    getMode,
    getState: () => sanitizeLatentState(state),
    getSeedManifold: () => seedManifold,
    refreshVault,
    getSnapshot: (snapOpts = {}) => ({
      ...projectLatentSnapshot(state, {
        assistantName: snapOpts.assistantName,
        seedManifold,
        prevPosture,
        now: snapOpts.now ?? Date.now(),
      }),
      mode: getMode(),
    }),
    persistState,
    writeShadowView,
    sedimentNow,
    stepTurn,
    recordShadowRecallDiff,
    forgetAgent,
    createRetriever: () => new LatentMemoryRetriever(() => state),
    resonateSeed: (seed) => {
      const seedText = typeof seed === 'string'
        ? seed
        : (seed && typeof seed === 'object'
            ? [seed.seed, seed.detail].filter((x) => typeof x === 'string' && x.trim()).join(' ')
            : '')
      return seedResonance(state, seedText)
    },
  }
}

/**
 * 挂接宿主会话生命周期：在 step 1 记下本轮真人文本，在 agent 转 idle 时纯 CPU 步进潜态。
 *
 * @param {object} scope - 已注入 `agents` 的 Cordis scope
 * @param {object} runtime - createLatentRuntime 返回值
 * @param {object} [opts]
 */
export function mountLatentRuntime(scope, runtime, opts = {}) {
  if (!scope || !runtime) return
  const logPath = opts.logPath ?? null
  const pendingByAgent = new Map()
  const isEligible = (agent) => Boolean(agent) && isRootAgent(agent, scope) && !isPhaseAgent(agent, scope)

  const safeLog = (event, data) => {
    if (!logPath) return
    try { log(logPath, event, data) } catch { /* ignore */ }
  }

  scope.effect(() => {
    const offs = []
    offs.push(scope.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      try {
        const agent = payload?.agent
        if (!agent) return decision
        const messages = Array.isArray(payload?.messages) ? payload.messages : []
        const allUsers = messages.filter((m) => m?.role === 'user')
        if (allUsers[0]?.source?.kind) rememberFirstSourceKind(agent, allUsers[0].source.kind)
        if (allUsers.some((m) => m?.source?.kind === 'user')) rememberHumanSpoke(agent, true)

        if (runtime.getMode() === 'off') return decision
        if (!isEligible(agent) || payload?.step !== 1) return decision
        // 严格剔除 time-context / runtime-context / manas-proactive 等宿主合成 user 注入
        const humanUsers = allUsers.filter((m) => !m?.source?.kind || m.source.kind === 'user')
        if (!humanUsers.length) return decision
        const text = extractUserMessageText(humanUsers[humanUsers.length - 1])
        if (text) pendingByAgent.set(agent.id ?? 'unknown', text)
      } catch (err) {
        safeLog('error', { where: 'latent-pre-step', message: String(err?.message ?? err) })
      }
      return decision
    }, { prepend: true }))

    offs.push(scope.on('agent/status', (payload) => {
      try {
        if (payload?.status !== 'idle') return
        const agent = payload?.agent
        if (!isEligible(agent)) return
        const id = agent.id ?? 'unknown'
        const pending = pendingByAgent.get(id)
        if (!pending) return
        pendingByAgent.delete(id)
        runtime.stepTurn(pending, { agentId: id, now: Date.now() })
      } catch (err) {
        safeLog('error', { where: 'latent-idle-step', message: String(err?.message ?? err) })
      }
    }))

    offs.push(scope.on('agent/disposed', (payload) => {
      const id = payload?.agent?.id ?? 'unknown'
      pendingByAgent.delete(id)
      runtime.forgetAgent?.(id)
    }))

    return () => {
      for (const off of offs) {
        try { if (typeof off === 'function') off() } catch { /* ignore */ }
      }
      pendingByAgent.clear()
    }
  })
}
