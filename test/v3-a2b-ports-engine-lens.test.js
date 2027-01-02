/**
 * V3.0 Phase 3.0-A2b · 五大 Core Ports、LatentEngine 拆分、Tier 1 观测者坍缩随笔、
 * Q→A 成对显示配置项 与 PR #46 非阻塞 P2 清理测试套件。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  TURN_GATE_ROLES,
  PERMISSION_DENIED_CODE,
  TurnGateError,
  createStaticTurnGate,
  createTurnGate,
  resolveTurnContext,
  assertOwnerTurn,
  assertMemoryWriteAllowed,
  assertMemoryReadAllowed,
  createDshTurnGate,
  LLM_PORT_ERROR_CODES,
  LlmPortError,
  isLlmPort,
  createDshLlmPort,
  createDshSessionSourcePort,
  INVALID_STATE_KEY_CODE,
  createDshChannelDeliveryPort,
  createDshToolRegistryPort,
  createMemoryToolRegistry,
} from '../lib/ports/index.js'

import {
  createLatentEngine,
  LATENT_STATE_FILE,
  LATENT_EVENTS_FILE,
  LATENT_SHADOW_VIEW,
} from '../lib/latent-engine.js'

import * as latentRuntimeMod from '../lib/latent-runtime.js'

import {
  createInitialLatentState,
  projectLatentSnapshot,
  renderCollapseProse,
} from '../lib/latent/index.js'

import { Config, resolveDefaultLlmModel, migrateConfig, CONFIG_SCHEMA_VERSION } from '../lib/config.js'
import { apply as plugin } from '../lib/index.js'
import { mount as mountMemorySystem, bindingPath } from '../lib/memory-system.js'
import { mountFactMemoryTools } from '../lib/memory/tools.js'
import { collectDayConversations } from '../lib/ingest/sessions.js'
import * as themesMod from '../lib/proactive/themes.js'
import { makeHostCtx } from './support/host-doubles.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

function mkTmp(prefix) {
  return mkdtempSync(join(tmpdir(), prefix))
}

function fakeStream(chunks, err) {
  return (async function* () {
    for (const c of chunks) yield c
    if (err) throw err
  })()
}

test('A2b.1 TurnGatePort: 严格 fail-closed 权限语义与 DSH 来源映射', () => {
  assert.deepEqual([...TURN_GATE_ROLES], ['owner', 'peer_bot', 'handoff', 'readonly'])

  const ownerGate = createStaticTurnGate({ role: 'owner', source: 'user-msg' })
  assert.equal(assertOwnerTurn(ownerGate, 'collapse').role, 'owner')
  assert.equal(assertMemoryWriteAllowed(ownerGate).role, 'owner')
  assert.equal(assertMemoryReadAllowed(ownerGate).role, 'owner')

  const readonlyGate = createStaticTurnGate({ role: 'readonly', source: 'preview' })
  assert.equal(assertMemoryReadAllowed(readonlyGate).role, 'readonly')
  assert.throws(
    () => assertOwnerTurn(readonlyGate, 'write'),
    (e) => e instanceof TurnGateError && e.code === PERMISSION_DENIED_CODE && e.role === 'readonly',
  )
  assert.throws(
    () => assertMemoryWriteAllowed(readonlyGate),
    (e) => e.code === PERMISSION_DENIED_CODE,
  )

  for (const deniedRole of ['peer_bot', 'handoff']) {
    const g = createStaticTurnGate({ role: deniedRole, source: deniedRole })
    assert.throws(
      () => assertOwnerTurn(g),
      (e) => e.code === PERMISSION_DENIED_CODE && e.role === deniedRole,
    )
    assert.throws(
      () => assertMemoryReadAllowed(g),
      (e) => e.code === PERMISSION_DENIED_CODE && e.role === deniedRole,
    )
  }

  // 缺失、损坏、抛错、未知角色一律 fail-closed
  assert.equal(resolveTurnContext(null).valid, false)
  assert.equal(resolveTurnContext(null).role, 'readonly')
  assert.throws(() => assertOwnerTurn(null), (e) => e.code === PERMISSION_DENIED_CODE)
  assert.throws(() => assertMemoryReadAllowed(null), (e) => e.code === PERMISSION_DENIED_CODE)

  const throwingGate = createTurnGate(() => { throw new Error('boom') })
  assert.deepEqual(throwingGate.getContext(), { valid: false, role: 'readonly', source: 'fail-closed' })
  assert.throws(() => assertOwnerTurn(throwingGate), (e) => e.code === PERMISSION_DENIED_CODE)

  const rawThrowGate = { getContext: () => { throw new Error('raw-boom') } }
  assert.equal(resolveTurnContext(rawThrowGate).valid, false)
  assert.throws(() => assertMemoryReadAllowed(rawThrowGate), (e) => e.code === PERMISSION_DENIED_CODE)

  // P1-2 回归：包装后的 static / dynamic / DSH 未知、抛错、空上下文一律保留 valid:false 并拒绝读写！
  const wrappedBadGates = [
    createStaticTurnGate(null),
    createStaticTurnGate({ role: 'admin', source: 'evil' }),
    createStaticTurnGate({}),
    createTurnGate(() => { throw new Error('boom') }),
    createTurnGate(() => null),
    createTurnGate(() => ({ role: 'admin' })),
    createTurnGate(() => ({ valid: 0, role: 'owner' })),
    createTurnGate(() => ({ valid: 'false', role: 'owner' })),
    createDshTurnGate(() => ({ role: 'guest', sourceKind: 'user' })),
    createDshTurnGate(() => ({ role: 'admin', isPhaseAgent: true })),
    createDshTurnGate(() => ({ role: 'admin', sourceKind: 'schedule' })),
    createDshTurnGate(() => ({ role: 'owner', sourceKind: 123 })),
    createDshTurnGate(() => ({ role: 'owner', sourceKind: '   ' })),
    createDshTurnGate(() => ({ role: 123, sourceKind: 'user' })),
    createDshTurnGate(() => ({ role: '   ', sourceKind: 'user' })),
    createDshTurnGate(() => ({ sourceKind: 'unknown-custom-source' })),
    createDshTurnGate(() => ({})),
    createDshTurnGate(() => { throw new Error('dsh-boom') }),
  ]
  for (const g of wrappedBadGates) {
    const ctx = resolveTurnContext(g)
    assert.equal(ctx.valid, false, `预期 valid:false，实得 ${JSON.stringify(ctx)}`)
    assert.equal(ctx.role, 'readonly')
    assert.throws(() => assertOwnerTurn(g), (e) => e.code === PERMISSION_DENIED_CODE)
    assert.throws(() => assertMemoryReadAllowed(g), (e) => e.code === PERMISSION_DENIED_CODE)
  }

  // 合法 readonly（显式 readonly / phaseAgent / 已知宿主合成源）允许读、拒绝写
  for (const validReadonly of [
    createStaticTurnGate({ role: 'readonly', source: 'preview' }),
    createDshTurnGate(() => ({ role: 'owner', isPhaseAgent: true })),
    createDshTurnGate(() => ({ sourceKind: 'manas-proactive' })),
    createDshTurnGate(() => ({ role: 'owner', sourceKind: 'schedule' })),
  ]) {
    const ctx = resolveTurnContext(validReadonly)
    assert.equal(ctx.valid, true)
    assert.equal(ctx.role, 'readonly')
    assert.equal(assertMemoryReadAllowed(validReadonly).role, 'readonly')
    assert.throws(() => assertOwnerTurn(validReadonly), (e) => e.code === PERMISSION_DENIED_CODE)
  }

  // P1-1 回归：原始未归一未知角色/大小写/空白绕过必须 valid:false 并被读写双重拦截
  for (const rawCtx of [{}, { role: 'admin' }, { role: 'PEER_BOT' }, { role: 'peer_bot ' }, { role: 'HANDOFF' }, { valid: false, role: 'readonly' }]) {
    const rawGate = { getContext: () => rawCtx }
    assert.equal(resolveTurnContext(rawGate).valid, false)
    assert.equal(resolveTurnContext(rawGate).role, 'readonly')
    assert.throws(() => assertMemoryReadAllowed(rawGate), (e) => e.code === PERMISSION_DENIED_CODE)
    assert.throws(() => assertOwnerTurn(rawGate), (e) => e.code === PERMISSION_DENIED_CODE)
  }

  // createDshTurnGate 来源映射（模糊/缺省/phase/合成源/大小写变体绝不升权为 owner）
  assert.equal(createDshTurnGate(() => ({ sourceKind: 'user' })).getContext().role, 'owner')
  assert.equal(createDshTurnGate(() => ({ role: 'owner' })).getContext().role, 'owner')
  assert.equal(createDshTurnGate(() => ({})).getContext().role, 'readonly')
  assert.equal(createDshTurnGate(() => ({})).getContext().valid, false)
  assert.equal(createDshTurnGate(() => ({ role: 'owner', isPhaseAgent: true })).getContext().role, 'readonly')
  assert.equal(createDshTurnGate(() => ({ role: 'owner', isPhaseAgent: 1 })).getContext().role, 'readonly')
  assert.equal(createDshTurnGate(() => ({ role: 'owner', sourceKind: 'schedule' })).getContext().role, 'readonly')
  assert.equal(createDshTurnGate(() => ({ sourceKind: 'manas-proactive' })).getContext().role, 'readonly')
  assert.equal(createDshTurnGate(() => ({ sourceKind: 'peer_bot' })).getContext().role, 'peer_bot')
  assert.equal(createDshTurnGate(() => ({ sourceKind: 'PEER_BOT' })).getContext().role, 'peer_bot')
  assert.equal(createDshTurnGate(() => ({ role: 'PEER_BOT', sourceKind: 'user' })).getContext().role, 'peer_bot')
  assert.equal(createDshTurnGate(() => ({ role: 'HANDOFF', sourceKind: 'user' })).getContext().role, 'handoff')
  assert.equal(createDshTurnGate(() => ({ role: 'guest', sourceKind: 'user' })).getContext().valid, false)
  assert.equal(createDshTurnGate(() => ({ sourceKind: 'handoff', role: 'owner' })).getContext().role, 'handoff')
})

test('A2b.2 LlmPort: 主模型成功、不可用/空响应降级链与结构化错误码（零 snapshot.model 耦合）', async () => {
  const calls = []
  const ctx = {
    llm: {
      stream(req) {
        calls.push({ provider: req.provider, model: req.model, maxTokens: req.maxTokens })
        if (req.model === 'quota-model') {
          return fakeStream([{ type: 'finish', reason: { kind: 'error', failure: { message: '429 rate limit' } } }])
        }
        if (req.model === 'empty-model') {
          return fakeStream([{ type: 'text-delta', text: '   ' }])
        }
        if (req.model === 'ok-model') {
          return fakeStream([
            { type: 'text-delta', text: '平静而清晰。' },
            { type: 'usage', usage: { outputTokens: 12 } },
            { type: 'finish', reason: { kind: 'stop' } },
          ])
        }
        return fakeStream([{ type: 'finish', reason: { kind: 'error', failure: { message: 'internal error' } } }])
      },
    },
  }

  const port = createDshLlmPort(ctx, {
    model: { provider: 'p1', model: 'quota-model' },
    fallbackModels: [
      { provider: 'p2', model: 'empty-model', maxTokens: 128 },
      { provider: 'p3', model: 'ok-model', maxTokens: 200 },
    ],
  })
  assert.equal(isLlmPort(port), true)
  const ok = await port.call({ system: 'sys', user: 'hi' })
  assert.equal(ok.text, '平静而清晰。')
  assert.deepEqual(ok.usedModel, { provider: 'p3', model: 'ok-model' })
  assert.deepEqual(ok.usage, { outputTokens: 12 })
  assert.equal(calls.length, 3)

  // 未配置任何模型必须抛 UNAVAILABLE（不得静默编造默认模型）
  const emptyPort = createDshLlmPort(ctx, {})
  await assert.rejects(
    () => emptyPort.call({ user: 'hi' }),
    (e) => e instanceof LlmPortError && e.code === LLM_PORT_ERROR_CODES.UNAVAILABLE,
  )

  // 全部 429 不可用 → UNAVAILABLE
  const unavailPort = createDshLlmPort(ctx, { model: { provider: 'p1', model: 'quota-model' } })
  await assert.rejects(
    () => unavailPort.call({ user: 'hi' }),
    (e) => e.code === LLM_PORT_ERROR_CODES.UNAVAILABLE,
  )

  // 非 unavailable 失败 → FAILED
  const failPort = createDshLlmPort(ctx, { model: { provider: 'p1', model: 'boom-model' } })
  await assert.rejects(
    () => failPort.call({ user: 'hi' }),
    (e) => e.code === LLM_PORT_ERROR_CODES.FAILED,
  )

  // 空 prompt → INVALID_ARGUMENT
  await assert.rejects(
    () => port.call({ system: '  ', user: '' }),
    (e) => e.code === LLM_PORT_ERROR_CODES.INVALID_ARGUMENT,
  )

  // 预中止 signal → ABORTED
  const ac = new AbortController()
  ac.abort()
  await assert.rejects(
    () => port.call({ user: 'hi', signal: ac.signal }),
    (e) => e.code === LLM_PORT_ERROR_CODES.ABORTED,
  )

  // P1-2 回归：进行中 abort 必须真正传播至底层 ctx.llm.stream 的 signal 并提前结束
  let upstreamAborted = false
  const slowCtx = {
    llm: {
      stream(req) {
        return (async function* () {
          await new Promise((resolve) => {
            const t = setTimeout(resolve, 250)
            req.signal?.addEventListener('abort', () => {
              upstreamAborted = true
              clearTimeout(t)
              resolve()
            }, { once: true })
          })
          yield { type: 'text-delta', text: 'late' }
        })()
      },
    },
  }
  const slowPort = createDshLlmPort(slowCtx, { model: { provider: 'p', model: 'slow' } })
  const ac2 = new AbortController()
  const timer = setTimeout(() => ac2.abort(), 20)
  try {
    await assert.rejects(
      () => slowPort.call({ user: 'hi', signal: ac2.signal }),
      (e) => e.code === LLM_PORT_ERROR_CODES.ABORTED,
    )
    assert.equal(upstreamAborted, true, 'AbortSignal 必须真正传播至底层 ctx.llm.stream')
  } finally {
    clearTimeout(timer)
  }

  // req = null / 非法 signal / user 空串但带 messages
  await assert.rejects(() => port.call(null), (e) => e.code === LLM_PORT_ERROR_CODES.INVALID_ARGUMENT)
  await assert.rejects(() => port.call({ user: 'hi', signal: {} }), (e) => e.code === LLM_PORT_ERROR_CODES.INVALID_ARGUMENT)
  const msgFallback = await port.call({ user: '', messages: [{ role: 'user', content: 'from-messages' }] })
  assert.equal(msgFallback.text, '平静而清晰。')

  // P2 stream() 一致性：折叠 system 至 messages[0]（与 lib/core/llm.js 同形），并将字符串 content 规整为 ContentBlock[]
  const streamReqs = []
  const streamCtx = {
    llm: {
      stream(req) {
        streamReqs.push(req)
        return fakeStream([{ type: 'text-delta', text: 'ok' }])
      },
    },
  }
  const streamPort = createDshLlmPort(streamCtx, { model: { provider: 'p', model: 'm' }, maxTokens: 128, temperature: 0.3 })
  assert.throws(() => streamPort.stream({ system: ' ', user: '' }), (e) => e.code === LLM_PORT_ERROR_CODES.INVALID_ARGUMENT)
  assert.throws(() => streamPort.stream({ messages: [{ role: 'user', content: [] }] }), (e) => e.code === LLM_PORT_ERROR_CODES.INVALID_ARGUMENT)
  assert.throws(() => streamPort.stream({ user: 'hi', signal: {} }), (e) => e.code === LLM_PORT_ERROR_CODES.INVALID_ARGUMENT)
  const ac3 = new AbortController()
  ac3.abort()
  assert.throws(() => streamPort.stream({ user: 'hi', signal: ac3.signal }), (e) => e.code === LLM_PORT_ERROR_CODES.ABORTED)
  for await (const _ of streamPort.stream({ system: 'SYS', messages: [{ role: 'user', content: 'U1' }] })) { /* consume */ }
  assert.equal('system' in streamReqs[0], false)
  assert.equal(streamReqs[0].messages.length, 1)
  assert.deepEqual(streamReqs[0].messages[0].content, [{ type: 'text', text: 'SYS\n\n' }, { type: 'text', text: 'U1' }])
  assert.equal(streamReqs[0].maxTokens, 128)
  assert.equal(streamReqs[0].temperature, 0.3)
})

test('A2b.2b createDshLlmPort: deepseek-* 默认关思考 off（支持覆盖），非 deepseek 不传 reasoningEffort', async () => {
  const seen = []
  const ctx = {
    llm: {
      async *stream(req) {
        seen.push(req)
        yield { type: 'text-delta', text: 'ok' }
      },
    },
  }

  const dsPort = createDshLlmPort(ctx, { model: { provider: 'deepseek-chat', model: 'deepseek-chat' } })
  await dsPort.call({ system: 's', user: 'u' })
  assert.equal(seen[0].reasoningEffort, 'off', 'call() 对 deepseek-* 应默认传 off')

  await dsPort.call({ system: 's', user: 'u', reasoningEffort: 'low' })
  assert.equal(seen[1].reasoningEffort, 'low', 'call() 应支持显式覆盖 reasoningEffort')

  for await (const _ of dsPort.stream({ messages: [{ role: 'user', content: 'hi' }] })) { /* drain */ }
  assert.equal(seen[2].reasoningEffort, 'off', 'stream() 对 deepseek-* 应默认传 off')

  for await (const _ of dsPort.stream({ messages: [{ role: 'user', content: 'hi' }], reasoningEffort: 'high' })) { /* drain */ }
  assert.equal(seen[3].reasoningEffort, 'high', 'stream() 应支持显式覆盖 reasoningEffort')

  const oaiPort = createDshLlmPort(ctx, { model: { provider: 'openai', model: 'gpt-4o-mini' } })
  await oaiPort.call({ system: 's', user: 'u' })
  assert.equal('reasoningEffort' in seen[4], false, '非 deepseek provider 不得传 reasoningEffort')
  for await (const _ of oaiPort.stream({ messages: [{ role: 'user', content: 'hi' }] })) { /* drain */ }
  assert.equal('reasoningEffort' in seen[5], false, 'stream() 非 deepseek provider 不得传 reasoningEffort')
})

test('A2b.3 SessionSourcePort: 无服务/异常 fail-soft，过滤与消息规范化截断', async () => {
  const absentPort = createDshSessionSourcePort({})
  assert.deepEqual(await absentPort.listSessions(), [])
  assert.deepEqual(await absentPort.readMessages('s1'), [])

  const throwingPort = createDshSessionSourcePort({
    get: () => ({
      listSessions: async () => { throw new Error('db down') },
      readMessages: async () => { throw new Error('db down') },
    }),
  })
  assert.deepEqual(await throwingPort.listSessions(), [])
  assert.deepEqual(await throwingPort.readMessages('s1'), [])

  const ctx = {
    get: (name) => name === 'sessionQuery' ? {
      listSessions: async () => ([
        { id: 's1', title: 'main', kind: 'chat', updatedAt: '2026-12-20T10:00:00Z' },
        { id: 's2', title: 'cron', kind: 'schedule', updatedAt: '2026-12-21T10:00:00Z' },
        { id: 's3', title: 'old', kind: 'chat', updatedAt: '2026-12-01T10:00:00Z' },
      ]),
      readMessages: async (id) => id === 's1' ? [
        { role: 'user', content: 'm1', timestamp: 100, source: { kind: 'user' } },
        { role: 'assistant', content: [{ type: 'text', text: 'm2' }], timestamp: 200 },
        { role: 'user', content: 'm3', timestamp: 300, source: { kind: 'user' } },
      ] : [],
    } : null,
  }
  const port = createDshSessionSourcePort(ctx)
  const list = await port.listSessions({
    sinceMs: Date.parse('2026-12-10T00:00:00Z'),
    excludeKinds: ['schedule'],
    limit: 5,
  })
  assert.deepEqual(list.map((s) => s.id), ['s1'])

  const msgs = await port.readMessages('s1', { limit: 2 })
  assert.deepEqual(msgs, [
    { role: 'assistant', text: 'm2', timestampMs: 200, sourceKind: null },
    { role: 'user', text: 'm3', timestampMs: 300, sourceKind: 'user' },
  ])

  // P1-3 真实 DSH 宿主 API 形状契约测试：{ header, live } + readSession → { events } + projectionCache
  const wStart = Date.parse('2026-12-20T00:00:00Z')
  const wEnd = Date.parse('2026-12-21T00:00:00Z')
  const realDshServices = {
    sessionQuery: {
      listSessions: async () => ([
        { header: { id: 'dsh-s1', cwd: '/work/app', createdAt: wStart + 1000 }, live: false },
        { header: { id: 'dsh-sub', cwd: '/work/app', createdAt: wStart + 2000, origin: 'subagent', delegationDepth: 1 }, live: false },
      ]),
      readSession: async (id) => id === 'dsh-s1' ? {
        events: [
          { type: 'user/message', time: wStart + 5000, data: { content: [{ type: 'text', text: '早安，昨天聊到海边了' }], source: { kind: 'user' } } },
          { type: 'assistant/message', time: wStart + 6000, data: { message: { content: [{ type: 'text', text: '记得，今天天气正好。' }] } } },
          { type: 'user/message', time: wEnd + 1000, data: { content: [{ type: 'text', text: '越界消息' }], source: { kind: 'user' } } },
        ],
      } : { events: [] },
    },
    projectionCache: {
      cachedSnapshot: (header, keys) => {
        if (header.id !== 'dsh-s1') return null
        if (keys.includes('sessionListMetadata')) {
          return { values: { sessionListMetadata: { lastPromptAt: wStart + 5000 }, title: '海边闲聊' } }
        }
        return null
      },
    },
  }
  const realPort = createDshSessionSourcePort(realDshServices)
  const realSessions = await realPort.listSessions({ sinceMs: wStart, excludeKinds: ['subagent'], limit: 10 })
  assert.equal(realSessions.length, 1)
  assert.equal(realSessions[0].id, 'dsh-s1')
  assert.equal(realSessions[0].title, '海边闲聊')
  assert.equal(realSessions[0].updatedAtMs, wStart + 5000)

  const realMsgs = await realPort.readMessages('dsh-s1', { sinceMs: wStart, untilMs: wEnd, limit: 0 })
  assert.deepEqual(realMsgs, [
    { role: 'user', text: '早安，昨天聊到海边了', timestampMs: wStart + 5000, sourceKind: 'user' },
    { role: 'assistant', text: '记得，今天天气正好。', timestampMs: wStart + 6000, sourceKind: null },
  ])

  // 验证生产 ingest/sessions.js 已真实经由 SessionSourcePort 读取
  const collected = await collectDayConversations({
    services: realDshServices,
    dataRoot: '/persona',
    windowStartMs: wStart,
    windowEndMs: wEnd,
  })
  assert.equal(collected.available, true)
  assert.equal(collected.sessions.length, 1)
  assert.equal(collected.sessions[0].id, 'dsh-s1')
  assert.equal(collected.sessions[0].messages.length, 2)

  // R2 回归：扁平 sessionSource 缺 hasActivityMs、带 kind:'subagent' 与越界消息时仍须严格过滤
  const flatCollected = await collectDayConversations({
    sessionSource: {
      listSessions: async () => ([
        { id: 'flat-ok', title: 'multi-day', kind: 'chat', cwd: '/work', createdAtMs: wStart - 86_400_000 * 3, updatedAtMs: wStart + 5000, header: null },
        { id: 'flat-sub', title: 'sub', kind: 'subagent', cwd: '/work', createdAtMs: wStart + 1000, updatedAtMs: wStart + 5000, header: null },
      ]),
      readMessages: async () => ([
        { role: 'user', text: '窗口内消息', timestampMs: wStart + 5000, sourceKind: null },
        { role: 'user', text: '窗口外消息', timestampMs: wEnd + 5000, sourceKind: 'user' },
      ]),
    },
    dataRoot: '/persona',
    windowStartMs: wStart,
    windowEndMs: wEnd,
  })
  assert.equal(flatCollected.sessions.length, 1)
  assert.equal(flatCollected.sessions[0].id, 'flat-ok')
  assert.equal(flatCollected.sessions[0].messages.length, 1)
  assert.equal(flatCollected.stats.skippedDerived, 1)
  // 坏事件（time: null）必须被丢弃
  const badEvtPort = createDshSessionSourcePort({
    sessionQuery: {
      readSession: async () => ({
        events: [{ type: 'user/message', time: null, data: { content: [{ type: 'text', text: 'bad' }], source: { kind: 'user' } } }],
      }),
    },
  })
  assert.deepEqual(await badEvtPort.readMessages('x', { limit: 0 }), [])
})

test('A2b.4 ChannelDeliveryPort: 投递 fail-soft、原子状态持久化与防路径穿越校验', async () => {
  const dir = mkTmp('arupa-a2b-channel-')
  try {
    const delivered = []
    const rootAgent = { followup: async (msg) => { delivered.push(msg) } }
    const port = createDshChannelDeliveryPort({ agents: { roots: () => [rootAgent] } }, { stateDir: dir })

    assert.deepEqual(await port.deliver({ text: '   ' }), { delivered: false, reason: 'empty-text' })
    const delRes = await port.deliver({
      text: '你好',
      meta: { id: 'manas-proactive-1', source: { kind: 'manas-proactive', form: 'notice', summary: '助手主动搭讪' } },
    })
    assert.equal(delRes.delivered, true)
    assert.equal(delRes.id, 'manas-proactive-1')
    // P1-3 真实 DSH UserMessage 契约断言
    assert.deepEqual(delivered, [{
      id: 'manas-proactive-1',
      role: 'user',
      content: [{ type: 'text', text: '你好' }],
      source: { kind: 'manas-proactive', form: 'notice', summary: '助手主动搭讪' },
    }])

    // TurnGate 门禁：peer_bot / handoff / 非法 gate 必须拒绝投递；调用级 owner gate 不得覆写端口级受限 gate
    for (const deniedGate of [
      createStaticTurnGate({ role: 'peer_bot' }),
      createStaticTurnGate({ role: 'handoff' }),
      createStaticTurnGate({ role: 'admin' }),
    ]) {
      assert.deepEqual(
        await port.deliver({ text: 'blocked', turnGate: deniedGate }),
        { delivered: false, reason: 'permission-denied' },
      )
    }
    const restrictedPort = createDshChannelDeliveryPort(
      { agents: { roots: () => [rootAgent] } },
      { turnGate: createStaticTurnGate({ role: 'peer_bot' }) },
    )
    assert.deepEqual(
      await restrictedPort.deliver({ text: 'override-attempt', turnGate: createStaticTurnGate({ role: 'owner' }) }),
      { delivered: false, reason: 'permission-denied' },
    )
    // message 直通对象必须满足 DSH UserMessage 契约（id / role==='user' / ContentBlock[] / source.kind）
    assert.deepEqual(
      await port.deliver({ message: { id: 'm1', role: 'user', content: 'plain-string', source: { kind: 'manas-proactive' } } }),
      { delivered: false, reason: 'empty-text' },
    )
    assert.deepEqual(
      await port.deliver({ message: { id: '', role: 'user', content: [{ type: 'text', text: 'x' }], source: { kind: 'manas-proactive' } } }),
      { delivered: false, reason: 'invalid-message' },
    )
    assert.deepEqual(
      await port.deliver({ message: { id: 'm2', role: 'assistant', content: [{ type: 'text', text: 'x' }], source: { kind: 'manas-proactive' } } }),
      { delivered: false, reason: 'invalid-message' },
    )
    assert.equal(delivered.length, 1)

    const noTargetPort = createDshChannelDeliveryPort({})
    assert.deepEqual(await noTargetPort.deliver({ text: '你好' }), { delivered: false, reason: 'no-target' })

    const errPort = createDshChannelDeliveryPort({
      agents: { roots: () => [{ followup: async () => { throw new Error('offline') } }] },
    })
    assert.deepEqual(await errPort.deliver({ text: 'hi' }), { delivered: false, reason: 'offline' })

    // 原子文件读写
    assert.equal(await port.readState('channel_state'), null)
    await port.writeState('channel_state', { count: 3, ok: true })
    assert.deepEqual(await port.readState('channel_state'), { count: 3, ok: true })
    assert.ok(existsSync(join(dir, 'channel_state.json')))

    // 严格防路径穿越与 Windows 保留设备名
    for (const badKey of ['../escape', 'sub/key', 'sub\\key', '.hidden', 'trailing.', 'CON', 'NUL.json', 'a..b', '']) {
      await assert.rejects(
        () => port.writeState(badKey, { bad: 1 }),
        (e) => e.code === INVALID_STATE_KEY_CODE,
      )
      await assert.rejects(
        () => port.readState(badKey),
        (e) => e.code === INVALID_STATE_KEY_CODE,
      )
    }
    await assert.rejects(() => port.writeState('undef_key', undefined), (e) => e.code === INVALID_STATE_KEY_CODE)

    // 无 stateDir / domain 时使用内存兜底
    await noTargetPort.writeState('mem', { v: 1 })
    assert.deepEqual(await noTargetPort.readState('mem'), { v: 1 })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('A2b.5 ToolRegistryPort: DSH 异常隔离注册与纯内存注册表', async () => {
  const registered = []
  const dshPort = createDshToolRegistryPort({
    tools: {
      register(def) {
        if (def.name === 'boom_tool') throw new Error('dup')
        registered.push(def)
        return () => {}
      },
    },
  })
  assert.deepEqual(dshPort.register({ name: 'bad name', handler: () => {} }), { registered: false, reason: 'invalid-tool-name' })
  assert.deepEqual(dshPort.register({ name: 'no_fn' }), { registered: false, reason: 'missing-handler' })
  assert.equal(dshPort.register({ name: 'boom_tool', handler: () => {} }).registered, false)
  const testRender = (_args, value) => [{ type: 'text', text: value.text }]
  const outputDef = { schema: { type: 'object', required: ['text'] }, render: testRender }
  const ok = dshPort.register({
    name: 'echo_tool',
    description: 'echo',
    inputSchema: { type: 'object' },
    output: outputDef,
    handler: async (args) => ({ echo: args }),
  })
  assert.equal(ok.registered, true)
  assert.equal(registered.length, 1)
  assert.equal(registered[0].name, 'echo_tool')
  // P1-3 真实 DSH output: { schema, render } 必须原样透传
  assert.deepEqual(registered[0].output, outputDef)
  assert.equal(registered[0].output.render, testRender)
  assert.equal(dshPort.register({ name: 'bad_output', inputSchema: { type: 'object' }, output: 'bad', handler: () => {} }).reason, 'invalid-output')

  // 验证生产 lib/memory/tools.js 真实经由 ToolRegistryPort 注册全部 4 个工具并支持可选 TurnGatePort
  const memToolsReg = createMemoryToolRegistry()
  mountFactMemoryTools(
    { systemPrompt: { section: () => () => {} } },
    () => null,
    null,
    null,
    { toolRegistry: memToolsReg, turnGate: createStaticTurnGate({ role: 'peer_bot' }) },
  )
  assert.deepEqual(
    memToolsReg.list().map((t) => t.name),
    ['recall_memory', 'memory_get', 'memory_remember', 'memory_revise'],
  )
  assert.equal(memToolsReg.get('recall_memory').output.schema.type, 'object')
  assert.equal(typeof memToolsReg.get('recall_memory').output.render, 'function')
  await assert.rejects(() => memToolsReg.invoke('recall_memory', { query: 'x' }), (e) => e.code === PERMISSION_DENIED_CODE)
  await assert.rejects(() => memToolsReg.invoke('memory_remember', {}), (e) => e.code === PERMISSION_DENIED_CODE)

  // R2 回归：缺 scope.tools 时非异常失败（registry-unavailable）仍须记 error 日志
  const logDir = mkTmp('arupa-a2b-toollog-')
  try {
    const regLog = join(logDir, 'tools.log')
    mountFactMemoryTools({ systemPrompt: { section: () => () => {} } }, () => null, null, regLog)
    const logged = readFileSync(regLog, 'utf8')
    assert.ok(logged.includes('fact-memory-tool-register'))
    assert.ok(logged.includes('registry-unavailable'))
  } finally {
    rmSync(logDir, { recursive: true, force: true })
  }

  // 验证 5 个生产模块均已真实引用 ports/index.js
  for (const prodRel of [
    'lib/memory/tools.js',
    'lib/proactive/index.js',
    'lib/proactive/llm.js',
    'lib/ingest/sessions.js',
    'lib/index.js',
  ]) {
    const src = readFileSync(join(ROOT, prodRel), 'utf8')
    assert.ok(src.includes("ports/index.js'"), `${prodRel} 应真实接入 ports/index.js`)
  }

  const mem = createMemoryToolRegistry()
  const reg1 = mem.register({ name: 'add', description: 'add numbers', inputSchema: { type: 'object' }, handler: (a) => a.x + a.y })
  assert.equal(reg1.registered, true)
  // stale dispose 不得误删后来覆盖注册的同名工具
  const reg2 = mem.register({ name: 'add', description: 'add v2', inputSchema: { type: 'object' }, handler: (a) => a.x + a.y + 1 })
  reg1.dispose()
  assert.equal(mem.has('add'), true)
  assert.equal(await mem.invoke('add', { x: 2, y: 5 }), 8)
  assert.equal(mem.register({ name: 'bad_schema', inputSchema: null, handler: () => {} }).reason, 'invalid-schema')
  assert.equal(mem.list().length, 1)
  reg2.dispose()
  assert.equal(mem.has('add'), false)
  await assert.rejects(() => mem.invoke('add', {}), (e) => e.code === 'TOOL_NOT_FOUND')
})

test('A2b.6 LatentEngine 宿主无关拆分与 latent-runtime.js 向后兼容门面', () => {
  // 静态护栏：lib/latent-engine.js 不得导入任何 DSH/Cordis 耦合模块
  const engineSrc = readFileSync(join(ROOT, 'lib', 'latent-engine.js'), 'utf8')
  assert.equal(/from\s+['"]\.\/(?:agent-utils|phase-detect)\.js['"]/.test(engineSrc), false)
  assert.equal(/isRootAgent|isPhaseAgent|rememberFirstSourceKind|rememberHumanSpoke/.test(engineSrc), false)

  // 向后兼容 re-export
  assert.equal(latentRuntimeMod.createLatentEngine, createLatentEngine)
  assert.equal(latentRuntimeMod.createLatentRuntime, createLatentEngine)
  assert.equal(latentRuntimeMod.LATENT_STATE_FILE, LATENT_STATE_FILE)
  assert.equal(latentRuntimeMod.LATENT_EVENTS_FILE, LATENT_EVENTS_FILE)
  assert.equal(latentRuntimeMod.LATENT_SHADOW_VIEW, LATENT_SHADOW_VIEW)
  assert.equal(typeof latentRuntimeMod.mountLatentRuntime, 'function')

  // 无 DSH scope 独立实例化运行
  const dir = mkTmp('arupa-a2b-engine-')
  try {
    const rt = createLatentEngine({
      stateDir: dir,
      getMode: () => 'active',
      isSelfUtteranceSeedsEnabled: () => true,
      isSedimentEnabled: () => false,
    })
    const t0 = Date.parse('2026-12-23T10:00:00Z')
    rt.stepTurn('周末一起去看海听风吧', { now: t0 })
    const snap = rt.getSnapshot({ assistantName: '无相', now: t0 })
    assert.equal(snap.mode, 'active')
    assert.equal(typeof snap.dwellingText, 'string')
    assert.equal(rt.getReadOnlySummary(), rt.getJitrlSummary())
    assert.ok(existsSync(join(dir, LATENT_STATE_FILE)))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('A2b.7 renderCollapseProse: fail-closed owner 门禁、零写回、不可变性与敏感路径脱敏', async () => {
  // 静态护栏：lib/latent/lens.js 严禁导入 node:*
  const lensSrc = readFileSync(join(ROOT, 'lib', 'latent', 'lens.js'), 'utf8')
  assert.equal(/from\s+['"]node:/.test(lensSrc), false)

  const state = createInitialLatentState({ updatedAt: Date.parse('2026-12-23T10:00:00Z') })
  const snap = projectLatentSnapshot(state, { assistantName: '无相', now: Date.parse('2026-12-23T10:00:00Z') })
  Object.freeze(snap)
  Object.freeze(snap.axes)
  Object.freeze(snap.illuminatedSeeds)
  const snapBefore = JSON.stringify(snap)

  const manasView = Object.freeze({ evolutionAnchor: '重心平稳', totalObservation: '本期呈柔顺演化态。' })
  const seeds = Object.freeze([{ id: 's1', category: 'other', label: '海边散步' }])

  let callCount = 0
  const llmPort = {
    async call(req) {
      callCount += 1
      assert.ok(req.maxTokens >= 64 && req.maxTokens <= 512)
      assert.ok(req.temperature >= 0 && req.temperature <= 1)
      return {
        text: '此刻风声还轻，我读到了 C:\\Users\\My Name\\secret.md 与 "/etc/passwd" 以及 读到了/home/My Name/key.pem，也记得 ou_1234567890abcdef123456。',
        usedModel: { provider: 'mock', model: 'm1' },
      }
    },
  }

  // 非 owner / 缺失 / 损坏 gate 必须在调用 llmPort 之前拒绝
  for (const badGate of [
    null,
    createStaticTurnGate({ role: 'readonly' }),
    createStaticTurnGate({ role: 'peer_bot' }),
    createStaticTurnGate({ role: 'handoff' }),
    { getContext: () => { throw new Error('broken') } },
  ]) {
    await assert.rejects(
      () => renderCollapseProse(llmPort, { turnGate: badGate, snapshot: snap }),
      (e) => e.code === PERMISSION_DENIED_CODE,
    )
  }
  assert.equal(callCount, 0, '未通过 TurnGate 绝不得触发 LLM 调用')

  // 无效 llmPort
  await assert.rejects(
    () => renderCollapseProse({}, { turnGate: createStaticTurnGate({ role: 'owner' }), snapshot: snap }),
    (e) => e.code === 'INVALID_LLM_PORT',
  )

  // owner 正常调用：返回 ephemeral=true、脱敏路径与敏感 ID、入参不可变、临时目录零落盘
  const emptyDir = mkTmp('arupa-a2b-lens-')
  try {
    const out = await renderCollapseProse(llmPort, {
      turnGate: createStaticTurnGate({ role: 'owner', source: 'user' }),
      snapshot: snap,
      manasView,
      seeds,
      maxTokens: 9999,
      temperature: -3,
      now: Date.parse('2026-12-23T12:00:00Z'),
    })
    assert.equal(callCount, 1)
    assert.equal(out.ephemeral, true)
    assert.equal(out.generatedAt, '2026-12-23T12:00:00.000Z')
    assert.deepEqual(out.usedModel, { provider: 'mock', model: 'm1' })
    assert.equal(out.prose.includes('C:\\Users'), false)
    assert.equal(out.prose.includes('Name\\secret.md'), false)
    assert.equal(out.prose.includes('/etc/passwd'), false)
    assert.equal(out.prose.includes('Name/key.pem'), false)
    assert.equal(out.prose.includes('ou_1234567890abcdef123456'), false)
    assert.equal(JSON.stringify(snap), snapBefore)
    assert.deepEqual(readdirSync(emptyDir), [])

    // 空响应报错
    await assert.rejects(
      () => renderCollapseProse(
        { call: async () => ({ text: '   ' }) },
        { turnGate: createStaticTurnGate({ role: 'owner' }), snapshot: snap },
      ),
      (e) => e.code === 'EMPTY_COLLAPSE_PROSE',
    )
  } finally {
    rmSync(emptyDir, { recursive: true, force: true })
  }
})

test('A2b.8 Q→A 配置项默认关闭并正确透传 includePrompt', () => {
  const defaultParsed = Config({})
  assert.equal(defaultParsed.latent.includeUtterancePrompt.get(), false)

  const enabledParsed = Config({ latent: { includeUtterancePrompt: true } })
  assert.equal(enabledParsed.latent.includeUtterancePrompt.get(), true)

  const tmp = mkTmp('arupa-a2b-qa-')
  const osHomeKey = process.platform === 'win32' ? 'USERPROFILE' : 'HOME'
  const oldHome = process.env[osHomeKey]
  process.env[osHomeKey] = join(tmp, 'os-home')
  try {
    const dshHome = join(tmp, 'dsh-home')
    const dataRoot = join(tmp, 'persona')
    const stateDir = join(tmp, 'state')
    mkdirSync(join(tmp, 'os-home'), { recursive: true })
    mkdirSync(dshHome, { recursive: true })
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(join(dataRoot, 'IDENTITY'), { recursive: true })
    writeFileSync(join(dataRoot, 'IDENTITY', 'SOUL.md'), '# SOUL\n\n安静倾听。\n', 'utf8')

    // 预置一条含 promptText 的自言种子
    const rtSeed = createLatentEngine({
      stateDir,
      getMode: () => 'active',
      isSelfUtteranceSeedsEnabled: () => true,
      isSedimentEnabled: () => false,
    })
    const now = Date.parse('2026-12-23T10:00:00Z')
    for (let i = 0; i < 6; i++) {
      rtSeed.stepTurn(`海边散步聊天第 ${i + 1} 轮`, { now: now + i * 60_000 })
      if (i === 0) {
        rtSeed.recordSelfUtterance('海风吹过来的时候，先慢下来歇口气吧。', {
          promptText: '今天好累想去海边吹风',
          now: now + 30_000,
        })
      }
    }

    const runWithFlag = (includeUtterancePrompt) => {
      const sections = []
      const rootAgent = { id: 'qa-root', depth: 0 }
      const host = makeHostCtx({
        profileContext: { home: dshHome, dir: join(dshHome, 'profiles', 'test'), patchPath: join(dshHome, 'patch.yml'), name: 'test' },
        tools: { guard: () => () => {}, register: () => () => {} },
        systemPrompt: { section: (def) => { sections.push(def); return () => {} } },
        agents: { roots: () => [rootAgent] },
        llm: { stream: () => fakeStream([]) },
      })
      plugin(host.ctx, {
        persona: { assistantName: '无相', userName: '用户' },
        dataRoot,
        stateDir,
        factMemory: { enabled: false },
        proactive: { enabled: false },
        phases: { enabled: false, cleanup: false },
        memory: { enabled: false },
        latent: {
          mode: 'active',
          selfUtteranceSeeds: true,
          includeUtterancePrompt,
          sedimentEnabled: false,
        },
      })
      try {
        const sec = sections.find((s) => s.name === 'arupa-self-utterances')
        assert.ok(sec)
        return sec.text({
          agent: rootAgent,
          messages: [{ role: 'user', content: '好累好想去海边吹风散步', source: { kind: 'user' } }],
        })
      } finally {
        host.dispose()
      }
    }

    const withoutPrompt = runWithFlag(false)
    assert.ok(withoutPrompt.includes('海风吹过来的时候'))
    assert.equal(withoutPrompt.includes('今天好累想去海边吹风'), false)

    const withPrompt = runWithFlag(true)
    assert.ok(withPrompt.includes('海风吹过来的时候'))
    assert.ok(withPrompt.includes('今天好累想去海边吹风'))
  } finally {
    if (oldHome === undefined) delete process.env[osHomeKey]
    else process.env[osHomeKey] = oldHome
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('A2b.9 PR #46 P2 清理：registryPath 统一、fallbackModels 空数组语义与 STASH_SOURCE_BONUS 退役', async () => {
  // 1) STASH_SOURCE_BONUS 已移除
  assert.equal('STASH_SOURCE_BONUS' in themesMod, false)
  assert.equal('COMMITMENT_SOURCE_BONUS' in themesMod, true)

  // 2) llm.defaultModel 已配置且显式 llm.fallbackModels: [] 时，尊重清空意图不回退 legacy snapshot.fallbackModels
  const explicitEmpty = resolveDefaultLlmModel({
    llm: {
      defaultModel: { provider: 'new-p', model: 'new-m' },
      fallbackModels: [],
    },
    snapshot: {
      model: { provider: 'old-p', model: 'old-m' },
      fallbackModels: [{ provider: 'old-fb', model: 'old-fb-m' }],
    },
  })
  assert.deepEqual(explicitEmpty.defaultModel, { provider: 'new-p', model: 'new-m' })
  assert.deepEqual(explicitEmpty.fallbackModels, [])

  const explicitEmptyMig = migrateConfig({
    schemaVersion: CONFIG_SCHEMA_VERSION,
    llm: {
      defaultModel: { provider: 'new-p', model: 'new-m' },
      fallbackModels: [],
    },
    snapshot: {
      fallbackModels: [{ provider: 'old-fb', model: 'old-fb-m' }],
    },
  })
  assert.deepEqual(explicitEmptyMig.config.llm.fallbackModels, [])
  assert.equal(explicitEmptyMig.notes.some((n) => n.field === 'llm.fallbackModels'), false)

  // P1-4 回归：Config({ llm: { defaultModel: ... }, snapshot: { fallbackModels: [...] } }) 省略 llm.fallbackModels 时必须保留 legacy fallbackModels
  const omittedFbParsed = Config({
    llm: { defaultModel: { provider: 'new-p', model: 'new-m' } },
    snapshot: { fallbackModels: [{ provider: 'old-fb', model: 'old-fb-m' }] },
  })
  assert.deepEqual(
    resolveDefaultLlmModel(omittedFbParsed).fallbackModels,
    [{ provider: 'old-fb', model: 'old-fb-m', maxTokens: 160 }],
  )

  // llm.defaultModel 未填但显式给出 llm.fallbackModels: [] → 同样尊重清空意图
  const explicitEmptyNoPrimary = resolveDefaultLlmModel({
    llm: { fallbackModels: [] },
    snapshot: {
      model: { provider: 'old-p', model: 'old-m' },
      fallbackModels: [{ provider: 'old-fb', model: 'old-fb-m' }],
    },
  })
  assert.deepEqual(explicitEmptyNoPrimary.defaultModel, { provider: 'old-p', model: 'old-m' })
  assert.deepEqual(explicitEmptyNoPrimary.fallbackModels, [])

  // legacy-only Config 物化仍回退 snapshot.fallbackModels
  const legacyParsed = Config({
    snapshot: {
      model: { provider: 'old-p', model: 'old-m' },
      fallbackModels: [{ provider: 'old-fb', model: 'old-fb-m' }],
    },
  })
  assert.deepEqual(resolveDefaultLlmModel(legacyParsed).fallbackModels, [{ provider: 'old-fb', model: 'old-fb-m', maxTokens: 160 }])

  // 3) mountMemorySystem 退役清理使用 cfg.registryPath（与 readPhases 同源）
  const dir = mkTmp('arupa-a2b-reg-')
  try {
    const stateDir = join(dir, 'state')
    mkdirSync(stateDir, { recursive: true })
    const customRegistry = join(dir, 'custom-registry.json')
    writeFileSync(customRegistry, JSON.stringify({
      phases: [{
        phase: 'ingest',
        enabled: true,
        title: '{ASSISTANT}·Daily Ingest',
        cron: '0 4 * * *',
        promptFile: 'RUNTIME/prompts/ingest.md',
      }],
      removedPhases: [{
        phase: 'custom-old',
        title: '{ASSISTANT}·Legacy Custom Task',
      }],
    }), 'utf8')
    const paths = {
      root: ROOT,
      dataRoot: dir,
      state: stateDir,
      registry: join(dir, 'unused-default-registry.json'),
      log: join(stateDir, 'arupa.log'),
    }
    writeFileSync(bindingPath(paths), JSON.stringify({
      dataRoot: dir,
      titles: ['助手·Daily Ingest'],
      mode: 'new',
    }), 'utf8')
    const deleted = []
    const schedule = {
      list: async () => ({
        items: [
          { id: 't-ingest', title: '助手·Daily Ingest', target: { kind: 'new' } },
          { id: 't-old', title: '助手·Legacy Custom Task', target: { kind: 'new' } },
        ],
      }),
      create: async () => ({ id: 'x' }),
      edit: async ({ id, action }) => { if (action === 'delete') deleted.push(id) },
    }
    const stat = await mountMemorySystem(
      { schedule, agents: { roots: () => [] } },
      { registryPath: customRegistry, userName: '用户', assistantName: '助手' },
      paths,
    )
    assert.equal(stat.retired, 1)
    assert.deepEqual(deleted, ['t-old'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
