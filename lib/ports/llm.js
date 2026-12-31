/**
 * Core Port · LlmPort（DSH 适配器）。
 *
 * 复用 `../core/llm.js` 的 `callLLM` / `modelChainOf` / `isModelUnavailable`，
 * 严格解绑 `snapshot.model`，提供结构化错误码与干净的 AbortSignal 竞争（零监听器泄漏）。
 */

import { acceptsReasoningEffort, callLLM, isModelUnavailable, modelChainOf, resolveReasoningEffort } from '../core/llm.js'

export const LLM_PORT_ERROR_CODES = Object.freeze({
  INVALID_ARGUMENT: 'INVALID_ARGUMENT',
  UNAVAILABLE: 'UNAVAILABLE',
  ABORTED: 'ABORTED',
  FAILED: 'FAILED',
})

const DEFAULT_TIMEOUT_MS = 30_000

export class LlmPortError extends Error {
  constructor(code, message, { usedModel = null, cause = undefined } = {}) {
    super(message, cause !== undefined ? { cause } : undefined)
    this.name = 'LlmPortError'
    this.code = code
    this.usedModel = usedModel
  }
}

export function isLlmPort(obj) {
  return Boolean(obj && typeof obj === 'object' && typeof obj.call === 'function')
}

function normalizeModelRef(ref) {
  if (!ref || typeof ref !== 'object') return null
  const provider = typeof ref.provider === 'string' ? ref.provider.trim() : ''
  const model = typeof ref.model === 'string' ? ref.model.trim() : ''
  if (!provider || !model) return null
  const out = { provider, model }
  if (Number.isInteger(ref.maxTokens) && ref.maxTokens > 0) {
    out.maxTokens = ref.maxTokens
  }
  return out
}

function normalizeFallbackRefs(list) {
  if (!Array.isArray(list)) return []
  const out = []
  for (const item of list) {
    const ref = normalizeModelRef(item)
    if (ref) out.push(ref)
  }
  return out
}

function formatMessagesAsUser(messages) {
  if (!Array.isArray(messages)) return ''
  return messages
    .map((m) => {
      const role = typeof m?.role === 'string' ? m.role : 'user'
      const text = typeof m?.content === 'string'
        ? m.content
        : (Array.isArray(m?.content)
            ? m.content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n')
            : '')
      return text.trim() ? `[${role}]\n${text.trim()}` : ''
    })
    .filter(Boolean)
    .join('\n\n')
}

function isAbortSignalLike(signal) {
  return Boolean(
    signal
    && typeof signal === 'object'
    && typeof signal.aborted === 'boolean'
    && typeof signal.addEventListener === 'function'
    && typeof signal.removeEventListener === 'function',
  )
}

function raceWithSignal(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) {
    promise.catch(() => {})
    return Promise.reject(new LlmPortError(LLM_PORT_ERROR_CODES.ABORTED, 'LLM call aborted'))
  }
  promise.catch(() => {})
  let onAbort = null
  const abortPromise = new Promise((_, reject) => {
    onAbort = () => reject(new LlmPortError(LLM_PORT_ERROR_CODES.ABORTED, 'LLM call aborted'))
    signal.addEventListener('abort', onAbort, { once: true })
  })
  return Promise.race([promise, abortPromise]).finally(() => {
    if (onAbort) signal.removeEventListener('abort', onAbort)
  })
}

/**
 * 创建 DSH LlmPort 适配器（零 `snapshot.model` 耦合）。
 *
 * @param {object} ctx - 含 `ctx.llm.stream` 的宿主上下文
 * @param {object} [defaults]
 * @param {object} [defaults.model]
 * @param {() => object|null} [defaults.getModel]
 * @param {object[]} [defaults.fallbackModels]
 * @param {() => object[]} [defaults.getFallbackModels]
 * @param {number} [defaults.timeoutMs=30000]
 * @param {number} [defaults.maxTokens]
 * @param {number} [defaults.temperature]
 */
export function createDshLlmPort(ctx, defaults = {}) {
  const defaultTimeout = Number.isFinite(defaults.timeoutMs) && defaults.timeoutMs > 0
    ? defaults.timeoutMs
    : DEFAULT_TIMEOUT_MS

  const resolveChain = (req = {}) => {
    const rawPrimary = req.model !== undefined
      ? req.model
      : (typeof defaults.getModel === 'function' ? defaults.getModel() : defaults.model)
    const primary = normalizeModelRef(rawPrimary)

    const rawFallbacks = req.fallbackModels !== undefined
      ? req.fallbackModels
      : (typeof defaults.getFallbackModels === 'function' ? defaults.getFallbackModels() : defaults.fallbackModels)
    const fallbacks = normalizeFallbackRefs(rawFallbacks)

    // 显式拦截空链，避免 modelChainOf 静默回填硬编码默认值
    if (!primary && fallbacks.length === 0) return []
    return modelChainOf({ model: primary, fallbackModels: fallbacks })
  }

  return {
    async call(req = {}) {
      if (!req || typeof req !== 'object') {
        throw new LlmPortError(LLM_PORT_ERROR_CODES.INVALID_ARGUMENT, 'Request object is required')
      }
      if (req.signal !== undefined && req.signal !== null && !isAbortSignalLike(req.signal)) {
        throw new LlmPortError(LLM_PORT_ERROR_CODES.INVALID_ARGUMENT, 'Invalid AbortSignal')
      }
      if (req.signal?.aborted) {
        throw new LlmPortError(LLM_PORT_ERROR_CODES.ABORTED, 'LLM call aborted')
      }
      if (!ctx?.llm || typeof ctx.llm.stream !== 'function') {
        throw new LlmPortError(LLM_PORT_ERROR_CODES.UNAVAILABLE, 'LLM stream service is not available')
      }

      const system = typeof req.system === 'string' ? req.system : ''
      const user = (typeof req.user === 'string' && req.user.trim())
        ? req.user
        : (Array.isArray(req.messages) ? formatMessagesAsUser(req.messages) : (typeof req.user === 'string' ? req.user : ''))
      if (!system.trim() && !user.trim()) {
        throw new LlmPortError(LLM_PORT_ERROR_CODES.INVALID_ARGUMENT, 'Either system, user, or messages must be provided')
      }

      const chain = resolveChain(req)
      if (chain.length === 0) {
        throw new LlmPortError(LLM_PORT_ERROR_CODES.UNAVAILABLE, 'No LLM model configured')
      }

      const timeoutMs = Number.isFinite(req.timeoutMs) && req.timeoutMs > 0
        ? req.timeoutMs
        : defaultTimeout
      const reqMaxTokens = Number.isInteger(req.maxTokens) && req.maxTokens > 0
        ? req.maxTokens
        : (Number.isInteger(defaults.maxTokens) && defaults.maxTokens > 0 ? defaults.maxTokens : undefined)
      const temperature = typeof req.temperature === 'number' && Number.isFinite(req.temperature)
        ? req.temperature
        : (typeof defaults.temperature === 'number' && Number.isFinite(defaults.temperature) ? defaults.temperature : undefined)
      const reqReasoningEffort = req.reasoningEffort !== undefined ? req.reasoningEffort : defaults.reasoningEffort

      let lastErr = null
      let lastModel = null
      let sawNonUnavailableFailure = false

      for (const cand of chain) {
        if (req.signal?.aborted) {
          throw new LlmPortError(LLM_PORT_ERROR_CODES.ABORTED, 'LLM call aborted', { usedModel: lastModel })
        }
        lastModel = { provider: cand.provider, model: cand.model }
        const reasoningEffort = resolveReasoningEffort(cand.provider, reqReasoningEffort, 'off')
        const callCfg = {
          model: lastModel,
          ...(reqMaxTokens !== undefined ? { maxTokens: reqMaxTokens } : (cand.maxTokens ? { maxTokens: cand.maxTokens } : {})),
          ...(temperature !== undefined ? { temperature } : {}),
          ...(reasoningEffort ? { reasoningEffort } : {}),
        }

        let res
        try {
          res = await raceWithSignal(callLLM(ctx, callCfg, system, user, timeoutMs, undefined, req.signal), req.signal)
        } catch (err) {
          if (err instanceof LlmPortError && err.code === LLM_PORT_ERROR_CODES.ABORTED) {
            throw err
          }
          if (req.signal?.aborted) {
            throw new LlmPortError(LLM_PORT_ERROR_CODES.ABORTED, 'LLM call aborted', { usedModel: lastModel, cause: err })
          }
          lastErr = err
          if (!isModelUnavailable(err?.message ?? err)) {
            sawNonUnavailableFailure = true
          }
          continue
        }

        if (req.signal?.aborted) {
          throw new LlmPortError(LLM_PORT_ERROR_CODES.ABORTED, 'LLM call aborted', { usedModel: lastModel })
        }

        if (res && !res.failure && typeof res.text === 'string' && res.text.trim()) {
          return {
            text: res.text,
            usage: res.usage ?? null,
            usedModel: lastModel,
            ms: res.ms ?? 0,
            finishReason: res.finishReason ?? null,
          }
        }

        if (res?.failure) {
          lastErr = new Error(String(res.failure))
          if (!isModelUnavailable(res.failure)) {
            sawNonUnavailableFailure = true
          }
          continue
        }

        // 空响应：尝试下一个 fallback 候选，若全军覆没报 FAILED
        lastErr = new Error('Empty LLM response')
        sawNonUnavailableFailure = true
      }

      const finalCode = sawNonUnavailableFailure
        ? LLM_PORT_ERROR_CODES.FAILED
        : LLM_PORT_ERROR_CODES.UNAVAILABLE
      throw new LlmPortError(
        finalCode,
        lastErr ? String(lastErr.message ?? lastErr) : 'All LLM candidates failed',
        { usedModel: lastModel, cause: lastErr ?? undefined },
      )
    },

    stream(req = {}) {
      if (!req || typeof req !== 'object') {
        throw new LlmPortError(LLM_PORT_ERROR_CODES.INVALID_ARGUMENT, 'Request object is required')
      }
      if (req.signal !== undefined && req.signal !== null && !isAbortSignalLike(req.signal)) {
        throw new LlmPortError(LLM_PORT_ERROR_CODES.INVALID_ARGUMENT, 'Invalid AbortSignal')
      }
      if (req.signal?.aborted) {
        throw new LlmPortError(LLM_PORT_ERROR_CODES.ABORTED, 'LLM stream aborted')
      }
      if (!ctx?.llm || typeof ctx.llm.stream !== 'function') {
        throw new LlmPortError(LLM_PORT_ERROR_CODES.UNAVAILABLE, 'LLM stream service is not available')
      }
      const hasMessages = Array.isArray(req.messages) && req.messages.length > 0
      const sysText = typeof req.system === 'string' ? req.system.trim() : ''
      const combinedText = [req.system, req.user].filter((s) => typeof s === 'string' && s.trim()).join('\n\n')
      let messages
      if (hasMessages) {
        messages = req.messages
          .filter((m) => m && typeof m === 'object')
          .map((m) => ({
            ...m,
            content: typeof m.content === 'string'
              ? [{ type: 'text', text: m.content }]
              : (Array.isArray(m.content) ? m.content : []),
          }))
          .filter((m) => m.content.length > 0)
        // 与 lib/core/llm.js:95 保持同形：不发未验证的顶层 system 字段，折叠进 messages[0]
        if (sysText) {
          if (messages.length > 0 && messages[0].role === 'user') {
            messages[0] = {
              ...messages[0],
              content: [{ type: 'text', text: `${sysText}\n\n` }, ...messages[0].content],
            }
          } else {
            messages = [{ role: 'user', content: [{ type: 'text', text: sysText }] }, ...messages]
          }
        }
      } else {
        messages = combinedText.trim()
          ? [{ role: 'user', content: [{ type: 'text', text: combinedText }] }]
          : []
      }
      if (messages.length === 0) {
        throw new LlmPortError(LLM_PORT_ERROR_CODES.INVALID_ARGUMENT, 'Either system, user, or messages must be provided')
      }
      const chain = resolveChain(req)
      if (chain.length === 0) {
        throw new LlmPortError(LLM_PORT_ERROR_CODES.UNAVAILABLE, 'No LLM model configured')
      }
      const primary = chain[0]
      const maxTokens = Number.isInteger(req.maxTokens) && req.maxTokens > 0
        ? req.maxTokens
        : (Number.isInteger(defaults.maxTokens) && defaults.maxTokens > 0 ? defaults.maxTokens : primary.maxTokens)
      const temperature = typeof req.temperature === 'number' && Number.isFinite(req.temperature)
        ? req.temperature
        : (typeof defaults.temperature === 'number' && Number.isFinite(defaults.temperature) ? defaults.temperature : undefined)
      const reasoningEffort = acceptsReasoningEffort(primary.provider)
        ? resolveReasoningEffort(primary.provider, req.reasoningEffort !== undefined ? req.reasoningEffort : defaults.reasoningEffort, 'off')
        : undefined
      return ctx.llm.stream({
        provider: primary.provider,
        model: primary.model,
        messages,
        ...(maxTokens !== undefined ? { maxTokens } : {}),
        ...(temperature !== undefined ? { temperature } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
        ...(req.signal ? { signal: req.signal } : {}),
      })
    },
  }
}
