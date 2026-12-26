/**
 * 生成主动搭讪的内容 —— 调一次 LLM。
 *
 * 约束（来自 RUNTIME/prompts/proactive.md v2）：
 * - 1-2 句，短的
 * - 必须有真实依托
 * - 禁："在吗 / 睡了吗 / 还没睡？ / 吃了吗"
 * - 禁：编造近况（"我刚看到…"）
 *
 * ## 2026-11-17 的口径变更（重要）
 *
 * 用户一句"搭讪是你主动找我"，把这件事从"功能"拽回了"关系"。
 * 于是三处同时改：
 * 1. **人格口径**：不是"为用户工作的人格"，是"助手本人在找他"（见 PERSONA）。
 * 2. **素材**：只吃**关于他**的记录，不吃我的工作日志（见 material.js）。
 * 3. **禁止项**：不许工作汇报、不许自我表扬、不许替他做决策（见 WORK_TONE + 提示词）。
 *
 * 外加一道**可执行的硬闸**（`validate()` 里查 WORK_TONE）——
 * 提示词里的"禁止"是请求，词表校验才是保证。
 * 11-17 上午那三条**每一条都含事务词**，现在会被全部拦下。
 */

import { isModelUnavailable, modelChainOf } from '../core/llm.js'
import { createDshLlmPort } from '../ports/index.js'
import {
  ATTRIBUTION_PREFIX,
  TRIGGER_PREFIX,
  buildTriggerMessage,
  buildPrompt,
  validate,
} from './prompt-rules.js'

export {
  ATTRIBUTION_PREFIX,
  TRIGGER_PREFIX,
  buildTriggerMessage,
  buildPrompt,
  validate,
}

export async function generateMessage(ctx, cfg, state, verdict, now = new Date(), material = null, themeCtx = null) {
  const prompt = buildPrompt(state, verdict, now, material, themeCtx)
  // P2-4：本轮到底有没有素材（没有 ⇒ validate 启用具体事实硬闸）
  const hasMaterial = Boolean(themeCtx?.brief || material?.brief)
  // 主模型 + fallback 链（MiniMax 配额用尽时自动降级到 deepseek-chat 之类）
  const chain = modelChainOf({ model: cfg.model ?? { provider: 'minimax-cn', model: 'MiniMax-M3' }, fallbackModels: cfg.fallbackModels ?? [] })

  let lastFailure = null
  const tried = []
  for (const model of chain) {
    tried.push(`${model.provider}/${model.model}`)
    const r = await callOnce(ctx, model, prompt, hasMaterial)
    if (r.text) return { text: r.text, failure: null, model: `${model.provider}/${model.model}`, tried }
    lastFailure = r.failure
    // 只有「模型调不动」才降级；内容不合格/空响应不降级
    if (!isModelUnavailable(r.failure)) break
  }
  return { text: null, failure: lastFailure, model: null, tried }
}

/** 单次调用（一个模型） */
async function callOnce(ctx, model, prompt, hasMaterial = true) {
  const chunks = []
  const blocks = []          // 整段块（适配器可能只给块）
  let failure = null
  try {
    const llmPort = createDshLlmPort(ctx, { model })
    const stream = llmPort.stream({ model, user: prompt })
    for await (const chunk of stream) {
      if (typeof chunk === 'string') { chunks.push(chunk); continue }
      if (chunk?.type === 'block-end') {
        // ⚠️ 本机适配器（minimax-cn / pi-ai）**只发块、不发 delta**：
        //    block-end 的 block.text 是**整段**。块与 delta 分开收、最后块优先，
        //    否则同一段会被收两遍（文本重复）。
        if (chunk?.block?.type === 'text' && typeof chunk.block.text === 'string') {
          blocks.push(chunk.block.text)
        }
        continue
      }
      if (chunk?.type === 'text-delta') { chunks.push(chunk.text ?? ''); continue }
      if (chunk?.type === 'reasoning-delta') continue
      if (chunk?.type === 'finish') {
        if (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted') {
          // 保留真实错误文本（429 / key 失效 / 模型 id 拼错 才分得出来）
          failure = chunk.reason?.failure?.message
            ? `${chunk.reason.kind}: ${chunk.reason.failure.message}`
            : chunk.reason?.kind
        }
        continue
      }
      if (typeof chunk?.text === 'string') chunks.push(chunk.text)
      else if (typeof chunk?.delta?.text === 'string') chunks.push(chunk.delta.text)
    }
  } catch (err) {
    failure = String(err?.message ?? err)
  }

  if (failure) return { text: null, failure }
  const text = (blocks.length ? blocks.join('') : chunks.join('')).trim()
  const ok = validate(text, { hasMaterial })
  // P2-4：内容不合格要**如实报 failure**（旧写法 `failure: text ? null : ...` 在
  // "文本非空但 validate 拒收"时记成 null ⇒ 日志里看不出是拦截还是别的失败）。
  return { text: ok ? text : null, failure: ok ? null : 'validate-failed' }
}
