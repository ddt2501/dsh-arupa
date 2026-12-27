/**
 * V2.2 「执念 / 嗔欲」自演化子函数（Obsession Well · 零 GPU / 零 node:*）。
 *
 * 四态生命周期（全局最多同时存在 1 个活跃槽）：
 *   dormant → incubating（局部张力撞破 θ_spawn）
 *           → preparing（ψ ≥ θ_prep：解锁稀有私下筹备）
 *           → burst（ψ ≥ θ_burst：单次偏爱仪式后即刻销毁 + 进入长不应期）
 *           → dormant（ψ < θ_dissolve：被正向满足、显式拒斥、unanswered≥2 或 TTL 到期消亡）
 *
 * 铁律红线：
 *   - 全局单槽（maxActive = 1）；
 *   - 硬 TTL（默认 10 天，7–14 天区间）；
 *   - 显式拒斥（deflected）或连续未回（unansweredCount >= 2）强制衰减消亡；
 *   - 爆发后强制进入不应期（refractoryDays，默认 7 天）；
 *   - 对外投递接口（consumeObsessionBurst）仅返回客观线索，绝不暴露 ψ、状态名或任何打分。
 */

import {
  LATENT_DIM,
  validDim,
  isVectorLike,
  normalizeVector,
  cosineSimilarity,
  isZeroVector,
} from './vector.js'
import { parseTsMs } from './manifold.js'

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const MAX_ANCHOR_CHARS = 80
const MAX_NOTE_CHARS = 140

export const OBSESSION_STATES = Object.freeze({
  DORMANT: 'dormant',
  INCUBATING: 'incubating',
  PREPARING: 'preparing',
  BURST: 'burst',
})

export const DEFAULT_OBSESSION_CONFIG = Object.freeze({
  thetaSpawn: 0.44,
  thetaPrep: 0.52,
  thetaBurst: 0.85,
  thetaDissolve: 0.15,
  spawnPsi: 0.30,
  gainIgnored: 0.14,
  gainTimePerDay: 0.08,
  dropFulfilled: 0.32,
  dropDeflected: 0.40,
  ttlDays: 10,
  refractoryDays: 7,
  maxPrepCount: 2,
  maxNotes: 3,
  prepCooldownHours: 24,
})

const VALID_STATE_SET = new Set(Object.values(OBSESSION_STATES))
const VALID_ECHO_SET = new Set(['fulfilled', 'ignored', 'deflected'])

const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v)
const numOr = (v, fb) => (isFiniteNum(v) ? v : fb)
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const clamp01 = (x) => clamp(x, 0, 1)
const round4 = (x) => {
  const r = Math.round(x * 10000) / 10000
  return r === 0 ? 0 : r
}

function mergeObsessionConfig(raw) {
  const c = raw && typeof raw === 'object' ? raw : {}
  const num = numOr
  return {
    thetaSpawn: clamp01(num(c.thetaSpawn, DEFAULT_OBSESSION_CONFIG.thetaSpawn)),
    thetaPrep: clamp01(num(c.thetaPrep, DEFAULT_OBSESSION_CONFIG.thetaPrep)),
    thetaBurst: clamp01(num(c.thetaBurst, DEFAULT_OBSESSION_CONFIG.thetaBurst)),
    thetaDissolve: clamp01(num(c.thetaDissolve, DEFAULT_OBSESSION_CONFIG.thetaDissolve)),
    spawnPsi: clamp01(num(c.spawnPsi, DEFAULT_OBSESSION_CONFIG.spawnPsi)),
    gainIgnored: clamp01(num(c.gainIgnored, DEFAULT_OBSESSION_CONFIG.gainIgnored)),
    gainTimePerDay: clamp(num(c.gainTimePerDay, DEFAULT_OBSESSION_CONFIG.gainTimePerDay), 0, 0.5),
    dropFulfilled: clamp01(num(c.dropFulfilled, DEFAULT_OBSESSION_CONFIG.dropFulfilled)),
    dropDeflected: clamp01(num(c.dropDeflected, DEFAULT_OBSESSION_CONFIG.dropDeflected)),
    ttlDays: clamp(num(c.ttlDays, DEFAULT_OBSESSION_CONFIG.ttlDays), 3, 21),
    refractoryDays: clamp(num(c.refractoryDays, DEFAULT_OBSESSION_CONFIG.refractoryDays), 1, 30),
    maxPrepCount: Math.max(0, Math.min(5, Math.floor(num(c.maxPrepCount, DEFAULT_OBSESSION_CONFIG.maxPrepCount)))),
    maxNotes: Math.max(1, Math.min(5, Math.floor(num(c.maxNotes, DEFAULT_OBSESSION_CONFIG.maxNotes)))),
    prepCooldownHours: Math.max(1, num(c.prepCooldownHours, DEFAULT_OBSESSION_CONFIG.prepCooldownHours)),
  }
}

function cleanShortText(raw, maxLen) {
  if (typeof raw !== 'string') return ''
  const s = raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[\[\]【】<>「」]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!s) return ''
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s
}

function phaseFromPsi(psi, cfg) {
  if (psi < cfg.thetaDissolve) return OBSESSION_STATES.DORMANT
  if (psi >= cfg.thetaBurst) return OBSESSION_STATES.BURST
  if (psi >= cfg.thetaPrep) return OBSESSION_STATES.PREPARING
  return OBSESSION_STATES.INCUBATING
}

function normalizeNowMs(raw) {
  const ms = parseTsMs(raw)
  return Number.isFinite(ms) ? ms : Date.now()
}

/**
 * 创建休眠态执念槽（可携带爆发后的不应期截止时间戳）。
 */
export function createDormantObsession({ refractoryUntil = null, nowMs = Date.now() } = {}) {
  const rMs = refractoryUntil != null ? parseTsMs(refractoryUntil) : NaN
  const nMs = normalizeNowMs(nowMs)
  return {
    version: 1,
    state: OBSESSION_STATES.DORMANT,
    psi: 0,
    dim: LATENT_DIM,
    vObs: null,
    anchorCue: '',
    notes: [],
    prepCount: 0,
    lastPrepAt: null,
    lastPrepAttemptAt: null,
    createdAt: null,
    updatedAt: nMs,
    expiresAt: null,
    refractoryUntil: Number.isFinite(rMs) ? rMs : null,
  }
}

/**
 * 清洗并验证从磁盘读取的执念状态（防原型污染、防非法数值、防超界字符串）。
 */
export function sanitizeObsessionState(raw, { dim = LATENT_DIM, config = null } = {}) {
  const d = validDim(dim)
  const cfg = mergeObsessionConfig(config)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createDormantObsession()
  }
  const nowMs = normalizeNowMs(raw.updatedAt)
  const rMs = raw.refractoryUntil != null ? parseTsMs(raw.refractoryUntil) : NaN
  const refractoryUntil = Number.isFinite(rMs) ? rMs : null

  const stateName = typeof raw.state === 'string' && VALID_STATE_SET.has(raw.state)
    ? raw.state
    : OBSESSION_STATES.DORMANT

  if (stateName === OBSESSION_STATES.DORMANT) {
    return createDormantObsession({ refractoryUntil, nowMs })
  }

  const psiNum = Number(raw.psi)
  const psi = Number.isFinite(psiNum) ? round4(clamp01(psiNum)) : 0
  const anchorCue = cleanShortText(raw.anchorCue, MAX_ANCHOR_CHARS)
  if (!anchorCue || psi < cfg.thetaDissolve) {
    return createDormantObsession({ refractoryUntil, nowMs })
  }

  const vObs = isVectorLike(raw.vObs) && raw.vObs.length === d && !isZeroVector(raw.vObs)
    ? normalizeVector(raw.vObs, d)
    : null

  const notes = []
  if (Array.isArray(raw.notes)) {
    for (const item of raw.notes) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const text = cleanShortText(item.text, MAX_NOTE_CHARS)
      if (!text) continue
      const source = cleanShortText(item.source, 64) || 'prep'
      const atMs = parseTsMs(item.at)
      notes.push({ text, source, at: Number.isFinite(atMs) ? atMs : nowMs })
      if (notes.length >= cfg.maxNotes) break
    }
  }

  const createdMs = parseTsMs(raw.createdAt)
  const createdAt = Number.isFinite(createdMs) ? createdMs : nowMs
  const maxExpiresAt = createdAt + cfg.ttlDays * DAY_MS
  const expMs = parseTsMs(raw.expiresAt)
  // 防篡改：expiresAt 绝不允许超过 createdAt + ttlDays
  const expiresAt = Number.isFinite(expMs) ? Math.min(expMs, maxExpiresAt) : maxExpiresAt
  const lastPrepMs = parseTsMs(raw.lastPrepAt)
  const lastPrepAttemptMs = parseTsMs(raw.lastPrepAttemptAt)
  const prepCountRaw = Number(raw.prepCount)
  const prepCount = Number.isInteger(prepCountRaw) && prepCountRaw >= 0
    ? Math.min(cfg.maxPrepCount, prepCountRaw)
    : 0

  return {
    version: 1,
    state: phaseFromPsi(psi, cfg),
    psi,
    dim: d,
    vObs,
    anchorCue,
    notes,
    prepCount,
    lastPrepAt: Number.isFinite(lastPrepMs) ? lastPrepMs : null,
    lastPrepAttemptAt: Number.isFinite(lastPrepAttemptMs) ? lastPrepAttemptMs : null,
    createdAt,
    updatedAt: nowMs,
    expiresAt,
    refractoryUntil,
  }
}

/**
 * 对话回合推进执念状态机（含 TTL / unanswered≥2 硬护栏与单槽生成逻辑）。
 */
export function stepObsessionOnTurn(obs, {
  latentState = null,
  turnVector = null,
  tensionSignal = null,
  anchorCue = '',
  unansweredCount = 0,
  nowMs = Date.now(),
  config = null,
} = {}) {
  const cfg = mergeObsessionConfig(config)
  const now = normalizeNowMs(nowMs)
  const cur = sanitizeObsessionState(obs, { dim: latentState?.dim ?? LATENT_DIM, config: cfg })
  const cue = cleanShortText(anchorCue, MAX_ANCHOR_CHARS)
  const unanswered = Math.max(0, Math.floor(Number(unansweredCount) || 0))

  // 硬护栏 1：TTL 硬到期 ⇒ 强制消亡
  if (cur.state !== OBSESSION_STATES.DORMANT && cur.expiresAt != null && now >= cur.expiresAt) {
    return {
      obsession: createDormantObsession({ refractoryUntil: cur.refractoryUntil, nowMs: now }),
      transition: 'dissolved-ttl',
      changed: true,
    }
  }

  // 硬护栏 2：连续未回 >= 2 ⇒ 强制阻尼衰减，绝不骚扰
  if (cur.state !== OBSESSION_STATES.DORMANT && unanswered >= 2) {
    const nextPsi = round4(cur.psi * 0.45)
    if (nextPsi < cfg.thetaDissolve) {
      return {
        obsession: createDormantObsession({ refractoryUntil: cur.refractoryUntil, nowMs: now }),
        transition: 'dissolved-unanswered',
        changed: true,
      }
    }
    return {
      obsession: {
        ...cur,
        psi: nextPsi,
        state: phaseFromPsi(nextPsi, cfg),
        updatedAt: now,
      },
      transition: 'damped-unanswered',
      changed: true,
    }
  }

  // 休眠态：检查不应期与单槽生成条件
  if (cur.state === OBSESSION_STATES.DORMANT) {
    if (cur.refractoryUntil != null && now < cur.refractoryUntil) {
      return { obsession: cur, transition: 'refractory', changed: false }
    }
    if (unanswered >= 2 || !cue) {
      return { obsession: cur, transition: 'none', changed: false }
    }
    let sig = isFiniteNum(tensionSignal) ? tensionSignal : NaN
    if (!Number.isFinite(sig) && latentState && isVectorLike(latentState.field) && isVectorLike(latentState.manasField)) {
      if (!isZeroVector(latentState.field) && !isZeroVector(latentState.manasField)) {
        const cos = clamp(cosineSimilarity(latentState.field, latentState.manasField), -1, 1)
        const angleNorm = Math.acos(cos) / Math.PI
        sig = clamp01(angleNorm * 2.2)
      } else {
        sig = 0
      }
    }
    if (!Number.isFinite(sig) || sig < cfg.thetaSpawn) {
      return { obsession: cur, transition: 'none', changed: false }
    }
    const vObs = isVectorLike(turnVector) && turnVector.length === cur.dim && !isZeroVector(turnVector)
      ? normalizeVector(turnVector, cur.dim)
      : (isVectorLike(latentState?.field) && latentState.field.length === cur.dim && !isZeroVector(latentState.field)
          ? normalizeVector(latentState.field, cur.dim)
          : null)
    const psi = round4(clamp01(Math.max(cfg.spawnPsi, cfg.thetaDissolve + 0.05)))
    return {
      obsession: {
        version: 1,
        state: phaseFromPsi(psi, cfg),
        psi,
        dim: cur.dim,
        vObs,
        anchorCue: cue,
        notes: [],
        prepCount: 0,
        lastPrepAt: null,
        lastPrepAttemptAt: null,
        createdAt: now,
        updatedAt: now,
        expiresAt: now + cfg.ttlDays * DAY_MS,
        refractoryUntil: null,
      },
      transition: 'spawned',
      changed: true,
    }
  }

  // 活跃态：按静默时间漂移与向量贴合度小幅演化（向量自增强至少间隔 1 小时，防快速连发刷爆）
  const elapsedHours = Math.max(0, (now - cur.updatedAt) / HOUR_MS)
  const elapsedDays = elapsedHours / 24
  let delta = elapsedDays * cfg.gainTimePerDay
  if (elapsedHours >= 1 && cur.vObs && isVectorLike(turnVector) && turnVector.length === cur.dim && !isZeroVector(turnVector)) {
    const align = cosineSimilarity(cur.vObs, turnVector)
    if (Number.isFinite(align) && align > 0.15) {
      delta += clamp(align * 0.08, 0, 0.06)
    }
  }
  const nextPsi = round4(clamp01(cur.psi + delta))
  const nextState = phaseFromPsi(nextPsi, cfg)
  const changed = nextPsi !== cur.psi || nextState !== cur.state
  return {
    obsession: {
      ...cur,
      psi: nextPsi,
      state: nextState,
      updatedAt: now,
    },
    transition: nextState !== cur.state ? `state:${nextState}` : (changed ? 'evolved' : 'none'),
    changed,
  }
}

/**
 * 施加零额外 LLM 成本的三态回响反馈（来自 idle-extract 搭车解析）。
 *
 * @param {object} obs
 * @param {'fulfilled'|'ignored'|'deflected'} echo
 * @param {object} [opts]
 */
export function applyObsessionEcho(obs, echo, {
  unansweredCount = 0,
  expectedCue = null,
  nowMs = Date.now(),
  config = null,
} = {}) {
  const cfg = mergeObsessionConfig(config)
  const now = normalizeNowMs(nowMs)
  const cur = sanitizeObsessionState(obs, { dim: obs?.dim ?? LATENT_DIM, config: cfg })
  const e = typeof echo === 'string' ? echo.trim().toLowerCase() : ''

  if (cur.state === OBSESSION_STATES.DORMANT || !VALID_ECHO_SET.has(e)) {
    return { obsession: cur, transition: 'none', changed: false }
  }
  if (typeof expectedCue === 'string' && expectedCue.trim()) {
    const normExpected = cleanShortText(expectedCue, MAX_ANCHOR_CHARS)
    if (normExpected && cur.anchorCue !== normExpected) {
      return { obsession: cur, transition: 'stale-cue', changed: false }
    }
  }
  if (cur.expiresAt != null && now >= cur.expiresAt) {
    return {
      obsession: createDormantObsession({ refractoryUntil: cur.refractoryUntil, nowMs: now }),
      transition: 'dissolved-ttl',
      changed: true,
    }
  }

  const unanswered = Math.max(0, Math.floor(Number(unansweredCount) || 0))
  let nextPsi = cur.psi
  let transition = 'none'

  if (e === 'fulfilled') {
    nextPsi = round4(clamp01(cur.psi - cfg.dropFulfilled))
    transition = nextPsi < cfg.thetaDissolve ? 'dissolved-fulfilled' : 'damped-fulfilled'
  } else if (e === 'deflected') {
    nextPsi = round4(clamp01(cur.psi - cfg.dropDeflected))
    transition = nextPsi < cfg.thetaDissolve ? 'dissolved-deflected' : 'damped-deflected'
  } else if (e === 'ignored') {
    if (unanswered >= 2) {
      nextPsi = round4(clamp01(cur.psi * 0.45))
      transition = nextPsi < cfg.thetaDissolve ? 'dissolved-unanswered' : 'damped-unanswered'
    } else {
      nextPsi = round4(clamp01(cur.psi + cfg.gainIgnored))
      transition = 'incubated-ignored'
    }
  }

  if (nextPsi < cfg.thetaDissolve) {
    return {
      obsession: createDormantObsession({ refractoryUntil: cur.refractoryUntil, nowMs: now }),
      transition,
      changed: true,
    }
  }

  const nextState = phaseFromPsi(nextPsi, cfg)
  return {
    obsession: {
      ...cur,
      psi: nextPsi,
      state: nextState,
      updatedAt: now,
    },
    transition: nextState !== cur.state ? `${transition}->${nextState}` : transition,
    changed: nextPsi !== cur.psi || nextState !== cur.state,
  }
}

/**
 * 判定当前是否解锁稀有私下筹备（仅 preparing 态 + 未过期 + 未超上限 + 过冷却）。
 */
export function shouldPrepareObsession(obs, { nowMs = Date.now(), unansweredCount = 0, config = null } = {}) {
  const cfg = mergeObsessionConfig(config)
  const now = normalizeNowMs(nowMs)
  const cur = sanitizeObsessionState(obs, { dim: obs?.dim ?? LATENT_DIM, config: cfg })
  const unanswered = Math.max(0, Math.floor(Number(unansweredCount) || 0))

  if (unanswered >= 2) return { shouldPrepare: false, reason: 'unanswered-cap', anchorCue: '' }
  if (cur.state !== OBSESSION_STATES.PREPARING) return { shouldPrepare: false, reason: 'not-preparing', anchorCue: '' }
  if (cur.expiresAt != null && now >= cur.expiresAt) return { shouldPrepare: false, reason: 'expired', anchorCue: '' }
  if (cur.prepCount >= cfg.maxPrepCount) return { shouldPrepare: false, reason: 'max-prep-reached', anchorCue: '' }
  if (cur.notes.length >= cfg.maxNotes) return { shouldPrepare: false, reason: 'notes-full', anchorCue: '' }
  const lastTouch = Math.max(cur.lastPrepAt ?? -Infinity, cur.lastPrepAttemptAt ?? -Infinity)
  if (Number.isFinite(lastTouch) && now - lastTouch < cfg.prepCooldownHours * HOUR_MS) {
    return { shouldPrepare: false, reason: 'prep-cooldown', anchorCue: '' }
  }
  return { shouldPrepare: true, reason: 'ok', anchorCue: cur.anchorCue }
}

/**
 * 在派发后台筹备指令前立即记录尝试时间并递增计数（防失败/拒收引发无限重派循环）。
 */
export function markObsessionPrepAttempt(obs, { nowMs = Date.now(), config = null } = {}) {
  const cfg = mergeObsessionConfig(config)
  const now = normalizeNowMs(nowMs)
  const cur = sanitizeObsessionState(obs, { dim: obs?.dim ?? LATENT_DIM, config: cfg })
  if (cur.state !== OBSESSION_STATES.PREPARING) return { marked: false, obsession: cur }
  if (cur.expiresAt != null && now >= cur.expiresAt) {
    return { marked: false, obsession: createDormantObsession({ refractoryUntil: cur.refractoryUntil, nowMs: now }) }
  }
  if (cur.prepCount >= cfg.maxPrepCount) return { marked: false, obsession: cur }
  return {
    marked: true,
    obsession: {
      ...cur,
      prepCount: Math.min(cfg.maxPrepCount, cur.prepCount + 1),
      lastPrepAttemptAt: now,
      updatedAt: now,
    },
  }
}

/**
 * 追加一条客观私下筹备线索笔记（严格要求处于 preparing 态且未过期）。
 * 若调用前已通过 markObsessionPrepAttempt 记数，传 countAttempt: false 避免双计数。
 */
export function appendObsessionNote(obs, { text, source = 'prep:clue', nowMs = Date.now(), countAttempt = true, config = null } = {}) {
  const cfg = mergeObsessionConfig(config)
  const now = normalizeNowMs(nowMs)
  const cur = sanitizeObsessionState(obs, { dim: obs?.dim ?? LATENT_DIM, config: cfg })
  if (cur.state !== OBSESSION_STATES.PREPARING) return { obsession: cur, appended: false }
  if (cur.expiresAt != null && now >= cur.expiresAt) {
    return { obsession: createDormantObsession({ refractoryUntil: cur.refractoryUntil, nowMs: now }), appended: false }
  }
  if (countAttempt && cur.prepCount >= cfg.maxPrepCount) return { obsession: cur, appended: false }
  const cleaned = cleanShortText(text, MAX_NOTE_CHARS)
  if (!cleaned) return { obsession: cur, appended: false }
  if (cur.notes.length >= cfg.maxNotes) return { obsession: cur, appended: false }
  if (cur.notes.some((n) => n.text === cleaned)) return { obsession: cur, appended: false }

  return {
    obsession: {
      ...cur,
      notes: [...cur.notes, { text: cleaned, source: cleanShortText(source, 64) || 'prep:clue', at: now }],
      prepCount: countAttempt ? Math.min(cfg.maxPrepCount, cur.prepCount + 1) : cur.prepCount,
      lastPrepAt: now,
      updatedAt: now,
    },
    appended: true,
  }
}

/**
 * 消费一次爆发态执念（「偏爱仪式」单次释放）：
 *   - 严格校验硬 TTL（超期则强制消亡且不触发爆发、不加不应期）；
 *   - 严格只返回纯客观线索 `{ anchorCue, notes }`（零 ψ、零状态名、零分数）；
 *   - 立即销毁执念槽并进入 refractoryDays 长不应期。
 */
export function consumeObsessionBurst(obs, { nowMs = Date.now(), config = null } = {}) {
  const cfg = mergeObsessionConfig(config)
  const now = normalizeNowMs(nowMs)
  const cur = sanitizeObsessionState(obs, { dim: obs?.dim ?? LATENT_DIM, config: cfg })
  if (cur.state !== OBSESSION_STATES.BURST) {
    return { consumed: false, payload: null, obsession: cur }
  }
  if (cur.expiresAt != null && now >= cur.expiresAt) {
    return {
      consumed: false,
      expired: true,
      payload: null,
      obsession: createDormantObsession({ refractoryUntil: cur.refractoryUntil, nowMs: now }),
    }
  }
  const payload = {
    anchorCue: cur.anchorCue,
    notes: cur.notes.map((n) => n.text),
  }
  const next = createDormantObsession({
    refractoryUntil: now + cfg.refractoryDays * DAY_MS,
    nowMs: now,
  })
  return { consumed: true, payload, obsession: next }
}
