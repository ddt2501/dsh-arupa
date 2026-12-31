/**
 * DSH 宿主侧潜态住相薄壳与向后兼容门面（V3.0 A2b）。
 *
 * 核心步进引擎已下沉至宿主无关的 `./latent-engine.js`（`createLatentEngine`）；
 * 本文件仅保留 Cordis/DSH 会话生命周期挂钩（`mountLatentRuntime`）并原名 re-export 全部公开符号。
 */

import { createHash } from 'node:crypto'
import { isRootAgent } from './agent-utils.js'
import { isPhaseAgent, rememberFirstSourceKind, rememberHumanSpoke } from './phase-detect.js'
import { log } from './log.js'
import { extractUserMessageText } from './latent-engine.js'

export {
  LATENT_RUNTIME_VERSION,
  LATENT_STATE_FILE,
  LATENT_CYCLE_SAMPLES_FILE,
  LATENT_SELF_UTTERANCES_FILE,
  LATENT_EVENTS_FILE,
  LATENT_OBSESSION_FILE,
  LATENT_METRIC_FILE,
  LATENT_SHADOW_VIEW,
  SEDIMENT_INTERVAL_DAYS,
  extractUserMessageText,
  createLatentEngine,
  createLatentEngine as createLatentRuntime,
} from './latent-engine.js'

function shortHash(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex').slice(0, 16)
}

/**
 * 挂接宿主会话生命周期：在 step 1 记下本轮真人文本，在 agent 转 idle 时纯 CPU 步进潜态。
 * 已下线方案 A 的 agent/request 温度钩子（真机 0% 生效）。
 *
 * @param {object} scope - 已注入 `agents` 的 Cordis scope
 * @param {object} runtime - createLatentRuntime 返回值
 * @param {object} [opts]
 */
export function mountLatentRuntime(scope, runtime, opts = {}) {
  if (!scope || !runtime) return
  const logPath = opts.logPath ?? null
  const getEncoder = typeof opts.getPragmaticEncoder === 'function'
    ? opts.getPragmaticEncoder
    : () => opts.pragmaticEncoder ?? null
  const recentHistoryTexts = (msgs, curPrompt = '', curReply = '') => {
    const conv = (Array.isArray(msgs) ? msgs : [])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
      .map((m) => ({ role: m.role, text: extractUserMessageText(m) }))
      .filter((x) => Boolean(x.text))
    if (curReply && conv.length && conv[conv.length - 1].role === 'assistant' && conv[conv.length - 1].text === curReply) {
      conv.pop()
    }
    if (curPrompt && conv.length && conv[conv.length - 1].role === 'user' && conv[conv.length - 1].text === curPrompt) {
      conv.pop()
    }
    return conv.slice(-3).map((x) => x.text)
  }
  const pendingByAgent = new Map()
  const arrivalByAgent = new Map()
  const assistantWatermarkByAgent = new Map()
  const lastAssistantHashByAgent = new Map()
  const MAX_ASSISTANT_AGENTS = 32
  const setBoundedWatermark = (aid, wm) => {
    assistantWatermarkByAgent.delete(aid)
    assistantWatermarkByAgent.set(aid, wm)
    while (assistantWatermarkByAgent.size > MAX_ASSISTANT_AGENTS) {
      const oldest = assistantWatermarkByAgent.keys().next().value
      if (oldest === undefined) break
      assistantWatermarkByAgent.delete(oldest)
    }
  }
  const ASSISTANT_MEDIA_TYPES = new Set(['image', 'audio', 'file', 'video'])
  const assistantMsgKey = (m, t) => `${typeof m?.id === 'string' ? m.id : ''}:${t ? shortHash(t) : (Array.isArray(m?.content) ? m.content.map((b) => b?.type ?? '').join(',') : '')}`
  const readLastAssistantWatermark = (agent) => {
    let history = null
    try { history = agent?.session?.deriveMessages?.() } catch { history = null }
    if (!Array.isArray(history)) return { ok: false, len: 0, lastAssistantKey: '' }
    let lastAssistantKey = ''
    for (let i = history.length - 1; i >= 0; i--) {
      const m = history[i]
      if (m?.role !== 'assistant') continue
      const t = extractUserMessageText(m)
      const hasMedia = Array.isArray(m?.content) && m.content.some((b) => b && ASSISTANT_MEDIA_TYPES.has(b.type))
      if (t || hasMedia) {
        lastAssistantKey = assistantMsgKey(m, t)
        break
      }
    }
    return { ok: true, len: history.length, lastAssistantKey }
  }
  const setBoundedArrival = (aid, tsMs) => {
    arrivalByAgent.delete(aid)
    arrivalByAgent.set(aid, tsMs)
    while (arrivalByAgent.size > MAX_ASSISTANT_AGENTS) {
      const oldest = arrivalByAgent.keys().next().value
      if (oldest === undefined) break
      arrivalByAgent.delete(oldest)
    }
  }
  const isEligible = (agent) => Boolean(agent) && isRootAgent(agent, scope) && !isPhaseAgent(agent, scope)
  const isOwnerMessage = typeof opts.isOwnerMessage === 'function'
    ? opts.isOwnerMessage
    : (m) => !m?.source?.kind || m.source.kind === 'user'

  const safeLog = (event, data) => {
    if (!logPath) return
    try { log(logPath, event, data) } catch { /* ignore */ }
  }

  scope.effect(() => {
    const offs = []
    // V2.1.1：在真实 DSH 宿主中，agent/inbox/claimed 严格早于 systemPrompt.assemble，
    // 提前登记本轮人类 query 以根治 order:90/92 首步渲染为空的问题。
    offs.push(scope.on('agent/inbox/claimed', (payload) => {
      let aid = '_default'
      let hasAgent = false
      try {
        const agent = payload?.agent
        if (!agent) return
        hasAgent = true
        aid = agent?.id || '_default'
        if (runtime.getMode() === 'off' || !isEligible(agent)) {
          runtime.setTurnQueryForAgent?.(aid, '')
          return
        }
        const claimed = Array.isArray(payload?.messages)
          ? payload.messages
          : (payload?.message ? [payload.message] : [])
        const users = claimed.filter((m) => m?.role === 'user')
        if (!users.length) return
        const humanUsers = users.filter((m) => isOwnerMessage(m, agent))
        if (humanUsers.length) {
          const txt = extractUserMessageText(humanUsers[humanUsers.length - 1])
          runtime.setTurnQueryForAgent?.(aid, txt)
          setBoundedArrival(aid, Date.now())
        }
        // DSH 按单条逐个 emit agent/inbox/claimed：遇同轮尾随合成消息（humanUsers 为空）时不清空已登记的人类 query；
        // 若整轮全为合成消息，agent/pre-step(step===1) 与 idle 会负责清空。
      } catch (err) {
        if (hasAgent) runtime.setTurnQueryForAgent?.(aid, '')
        safeLog('error', { where: 'latent-inbox-claimed', message: String(err?.message ?? err) })
      }
    }))

    offs.push(scope.on('agent/pre-step', async (payload, next) => {
      let humanText = ''
      let eligible = false
      let agent = null
      let aid = '_default'
      try {
        agent = payload?.agent
        if (agent) {
          aid = agent?.id || '_default'
          const messages = Array.isArray(payload?.messages) ? payload.messages : []
          const allUsers = messages.filter((m) => m?.role === 'user')
          if (allUsers[0]?.source?.kind) rememberFirstSourceKind(agent, allUsers[0].source.kind)
          if (allUsers.some((m) => m?.source?.kind === 'user')) rememberHumanSpoke(agent, true)

          eligible = isEligible(agent)
          if (payload?.step === 1) {
            if (runtime.getMode() !== 'off' && eligible) {
              // 严格剔除 time-context / runtime-context / manas-proactive 等宿主合成 user 注入
              const humanUsers = allUsers.filter((m) => isOwnerMessage(m, agent))
              if (humanUsers.length) {
                humanText = extractUserMessageText(humanUsers[humanUsers.length - 1])
              }
            }
            // 同 query 时保留 inbox/claimed 后写入的当轮 priming 缓存；空/合成/关闭轮立即清空防残留（P1-4）
            runtime.setTurnQueryForAgent?.(aid, humanText)
            if (humanText && runtime.getMode() === 'active' && runtime.isSelfUtteranceSeedsEnabled?.()) {
              const enc = getEncoder()
              if (enc?.status?.()?.ready === true && typeof runtime.prefetchV4TailForAgent === 'function') {
                await runtime.prefetchV4TailForAgent(aid, {
                  query: humanText,
                  historyTexts: recentHistoryTexts(messages, humanText, ''),
                  pragmaticEncoder: enc,
                })
              }
            }
          } else if (runtime.getMode() === 'off' || !eligible) {
            runtime.setTurnQueryForAgent?.(aid, '')
          }
        }
      } catch (err) {
        if (agent) runtime.setTurnQueryForAgent?.(aid, '')
        safeLog('error', { where: 'latent-pre-step-read', message: String(err?.message ?? err) })
      }
      let decision
      try {
        decision = await next()
      } catch (err) {
        if (agent) runtime.setTurnQueryForAgent?.(aid, '')
        throw err
      }
      try {
        if (agent && runtime.getMode() !== 'off' && eligible && payload?.step === 1 && humanText) {
          pendingByAgent.set(aid, humanText)
          if (!arrivalByAgent.has(aid)) setBoundedArrival(aid, Date.now())
          if (!assistantWatermarkByAgent.has(aid)) setBoundedWatermark(aid, readLastAssistantWatermark(agent))
        } else if (agent && payload?.step === 1) {
          arrivalByAgent.delete(aid)
          assistantWatermarkByAgent.delete(aid)
        }
      } catch (err) {
        safeLog('error', { where: 'latent-pre-step', message: String(err?.message ?? err) })
      }
      return decision
    }, { prepend: true }))

    offs.push(scope.on('agent/status', (payload) => {
      try {
        if (payload?.status !== 'idle') return
        const agent = payload?.agent
        const id = agent?.id || '_default'
        runtime.setTurnQueryForAgent?.(id, '')
        if (!isEligible(agent)) return
        const pending = pendingByAgent.get(id)
        const hadPendingHuman = Boolean(pending)
        const arrivalMs = arrivalByAgent.get(id)
        const preTurnWm = assistantWatermarkByAgent.get(id) ?? null
        arrivalByAgent.delete(id)
        assistantWatermarkByAgent.delete(id)
        if (pending) {
          pendingByAgent.delete(id)
          const stepNow = Date.now()
          runtime.stepTurn(pending, { agentId: id, now: stepNow, arrivalMs: arrivalMs ?? stepNow })
        }
        // 仅在真实真人回合结束且确实产生了新的助手回复时推进助手收尾时刻（防失败/中止/陈旧历史/工具块/合成/重复 idle 污染 τ_reply 与 exTerm）
        if (hadPendingHuman && runtime.getMode() !== 'off') {
          let history = null
          try {
            history = agent?.session?.deriveMessages?.()
          } catch {
            history = null
          }
          let hasNewAssistantReply = false
          let aText = ''
          if (Array.isArray(history) && history.length > 0) {
            // 严格仅匹配真实人类用户消息（不回退到合成 user 消息）
            let lastUserIdx = -1
            for (let i = history.length - 1; i >= 0; i--) {
              const m = history[i]
              if (m?.role === 'user' && (!m?.source?.kind || m.source.kind === 'user')) {
                lastUserIdx = i
                break
              }
            }
            if (lastUserIdx >= 0) {
              for (let i = history.length - 1; i > lastUserIdx; i--) {
                const m = history[i]
                if (m?.role !== 'assistant') continue
                const t = extractUserMessageText(m)
                const hasMedia = Array.isArray(m?.content) && m.content.some((b) => b && ASSISTANT_MEDIA_TYPES.has(b.type))
                if (!t && !hasMedia) continue
                const key = assistantMsgKey(m, t)
                const isFresh = preTurnWm
                  ? (preTurnWm.ok && (i >= preTurnWm.len || key !== preTurnWm.lastAssistantKey))
                  : true
                if (!isFresh) break
                hasNewAssistantReply = true
                if (!aText && t) {
                  aText = t
                  break
                }
              }
            }
          }
          if (hasNewAssistantReply) {
            runtime.markAssistantIdle?.(Date.now())
          }
          // V2.1.1：仅在真实真人回合结束且产生了新助手文本回复时写入自言种子池（绑定当轮推进后的潜态与 turnCount）。
          if (runtime.isSelfUtteranceSeedsEnabled?.() && aText) {
            const ah = shortHash(aText)
            if (lastAssistantHashByAgent.get(id) !== ah) {
              lastAssistantHashByAgent.delete(id)
              lastAssistantHashByAgent.set(id, ah)
              while (lastAssistantHashByAgent.size > MAX_ASSISTANT_AGENTS) {
                const oldest = lastAssistantHashByAgent.keys().next().value
                if (oldest === undefined) break
                lastAssistantHashByAgent.delete(oldest)
              }
              const enc = getEncoder()
              const promptStr = typeof pending === 'string' ? pending : ''
              const v4Hist = recentHistoryTexts(history, promptStr, aText)
              if (enc?.status?.()?.ready === true && typeof runtime.recordSelfUtteranceV4 === 'function') {
                Promise.resolve(runtime.recordSelfUtteranceV4(aText, {
                  now: Date.now(),
                  promptText: typeof pending === 'string' ? pending : '',
                  historyTexts: v4Hist,
                  pragmaticEncoder: enc,
                })).catch((err) => safeLog('warn', { where: 'latent-v4-utterance', message: String(err?.message ?? err) }))
              } else {
                runtime.recordSelfUtterance?.(aText, { now: Date.now(), promptText: typeof pending === 'string' ? pending : '' })
              }
            }
          }
        }
      } catch (err) {
        safeLog('error', { where: 'latent-idle-step', message: String(err?.message ?? err) })
      }
    }))

    offs.push(scope.on('agent/disposed', (payload) => {
      const id = payload?.agent?.id || '_default'
      pendingByAgent.delete(id)
      arrivalByAgent.delete(id)
      assistantWatermarkByAgent.delete(id)
      lastAssistantHashByAgent.delete(id)
      runtime.forgetAgent?.(id)
    }))

    return () => {
      for (const off of offs) {
        try { if (typeof off === 'function') off() } catch { /* ignore */ }
      }
      for (const id of pendingByAgent.keys()) runtime.setTurnQueryForAgent?.(id, '')
      pendingByAgent.clear()
      arrivalByAgent.clear()
      assistantWatermarkByAgent.clear()
      lastAssistantHashByAgent.clear()
    }
  })
}
