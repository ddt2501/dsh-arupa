/**
 * 主动搭讪群聊/私聊边界、通用排除规则与旧配置平滑迁移测试套件（纯开源设计）：
 *   1. 纯策略：标准 header.chatType/chat_type/isGroup（含冲突信号）、冻结 agent 运行期标准标记、
 *      通用 excludeSessions（会话 ID/前缀、agentPreset、标题关键词），零私有协议或外部 IM 文件耦合；
 *   2. mountProactive 集成：默认 allowGroupChat=false 拦截 header 群聊与运行期 source.chatType='group' 群聊及排除规则、
 *      放行普通会话走 agent.followup；allowGroupChat=true 允许群聊但后台 manas-gather 仍跳过群聊/排除会话；
 *      LLM 生成期间热切换 allowGroupChat: true → false 立即中止投递；
 *   3. 旧 proactive.feishu 配置平滑迁移：Schemastery 不抛错、enabled=true 时仅记一次 deprecated-config-ignored
 *      且不泄露 appId/appSecret、零 fetch 调用、正常经 agent.followup 投递；enabled=false 时静默忽略；
 *   4. Config schema + client.js Tier 2「主动搭讪 · 边界与静音」：零新增 Hook、Tier 1 索引 0..7 保全、
 *      dirty.proactive 防外部覆盖、精确保存 3 项 ops。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Config } from '../lib/config.js'
import { apply as plugin } from '../lib/index.js'
import { DEFAULT_STATE, saveState } from '../lib/proactive/state.js'
import {
  observeStandardGroupSignals,
  hasObservedGroupSignal,
  resetObservedGroupSignals,
  normalizeExcludePatterns,
  matchesExcludeRule,
  isGroupChatSession,
  evaluateProactiveBoundary,
} from '../lib/proactive/group-policy.js'
import { makeHostCtx } from './support/host-doubles.js'

function localToday() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function readLog(logPath) {
  if (!existsSync(logPath)) return []
  return readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
}

function unwrap(v) {
  if (v && typeof v === 'object') {
    if (typeof v.get === 'function') return v.get()
    if ('value' in v) return v.value
  }
  return v
}

function makeFixture({ energy = 0.8 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'proactive-group-policy-'))
  mkdirSync(join(dir, 'VAULT', '02-USER'), { recursive: true })
  writeFileSync(join(dir, 'VAULT', '02-USER', '梗.md'), [
    '# 梗', '', '## 当前已知的梗', '',
    '## 2026-11-20 - 测试梗甲', '第一条测试梗的正文。', '',
  ].join('\n'), 'utf8')
  const statePath = join(dir, 'proactive.json')
  const logPath = join(dir, 'proactive.log')
  const mainLogPath = join(dir, 'doubao-memory.log')
  saveState(statePath, {
    ...DEFAULT_STATE,
    energy,
    energyDate: localToday(),
    quietHours: { start: '12:00', end: '12:00' },
    nextEligibleAt: '2026-01-01T00:00:00+08:00',
    minGapMs: 0,
    lastUserMessageAt: '2026-11-30T10:00:00+08:00',
    lastProactiveAt: null,
  })
  return { dir, statePath, logPath, mainLogPath }
}

function makeMockLlm() {
  const calls = []
  const llm = {
    stream(opts) {
      calls.push(opts)
      return (async function* () {
        yield { type: 'block-end', block: { type: 'text', text: '今天忙完记得早点歇会儿。' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  return { llm, calls }
}

function makeAgent(id, headerExtra = {}) {
  const followups = []
  return {
    id,
    status: 'idle',
    session: { id, header: { id, ...headerExtra } },
    runMaintenance: async (fn) => fn(),
    followup(msg) { followups.push(msg) },
    followups,
  }
}

test('group-policy 纯策略：标准群信号 / 冲突优先 / 冻结 agent / 通用排除规则', () => {
  resetObservedGroupSignals()

  assert.deepEqual(normalizeExcludePatterns(['  Foo  ', '', 'foo', 'bar-prefix']), ['foo', 'bar-prefix'])

  const stdGroup = { id: 'g1', session: { id: 's-g1', header: { chatType: 'group' } } }
  const snakeGroup = { id: 'g2', session: { id: 's-g2', header: { chat_type: 'GROUP' } } }
  const boolGroup = { id: 'g3', session: { id: 's-g3', header: { isGroup: true } } }
  const plainAgent = { id: 'p1', session: { id: 'desk-1', header: { id: 'desk-1' } } }
  const customPreset = { id: 'c1', session: { id: 's-c1', header: { agentPreset: 'readonly-relay' } } }
  const titledRoom = { id: 't1', session: { id: 's-t1', header: { title: 'Weekend Club Chat' } } }
  const frozenStdGroup = Object.freeze({ id: 'fg', session: Object.freeze({ id: 's-fg', header: Object.freeze({ id: 's-fg' }) }) })

  assert.equal(isGroupChatSession(stdGroup), true)
  assert.equal(isGroupChatSession(snakeGroup), true)
  assert.equal(isGroupChatSession(boolGroup), true)
  assert.equal(isGroupChatSession(plainAgent), false)
  // 冲突信号：chatType 与 chat_type 不一致时群信号优先
  assert.equal(isGroupChatSession({ id: 'cf', session: { id: 'cf', header: { chatType: 'p2p', chat_type: 'group' } } }), true)

  // 运行期标准群标记（冻结对象零突变）
  assert.doesNotThrow(() => observeStandardGroupSignals(frozenStdGroup, [
    { role: 'user', source: { kind: 'im', chatType: 'group' }, content: [{ type: 'text', text: 'hello' }] },
  ]))
  assert.equal(hasObservedGroupSignal(frozenStdGroup), true)
  assert.equal(isGroupChatSession(frozenStdGroup), true)

  // 不再依赖私有文本前缀猜测
  const textOnlyAgent = { id: 'tx', session: { id: 's-tx', header: { id: 's-tx' } } }
  observeStandardGroupSignals(textOnlyAgent, [
    { role: 'user', content: [{ type: 'text', text: '[群聊消息] cited text' }] },
  ])
  assert.equal(hasObservedGroupSignal(textOnlyAgent), false)

  // 通用排除规则：ID / 前缀 / preset / 标题关键词
  assert.equal(matchesExcludeRule(customPreset, {}, ['readonly-relay']).matched, true)
  assert.equal(matchesExcludeRule(plainAgent, {}, ['desk-']).matched, true)
  assert.equal(matchesExcludeRule(titledRoom, {}, ['weekend club']).matched, true)
  assert.equal(matchesExcludeRule(plainAgent, {}, ['unrelated']).matched, false)

  // 未注入 chatType/isGroup 的旧版 IM 网关：共享 agentPreset='im-group' 时不硬编码误杀 DM，
  // 而是经 excludeSessions 按会话 ID / 前缀 / 标题精确屏蔽群聊；网关注入标准 chatType 后零配置自动区分
  const unmarkedGrp = { id: 'dsh-im-session-grp-1', session: { id: 'dsh-im-session-grp-1', header: { agentPreset: 'im-group', title: 'Ops Group' } } }
  const unmarkedDm = { id: 'dsh-im-session-dm-1', session: { id: 'dsh-im-session-dm-1', header: { agentPreset: 'im-group', title: 'Private DM' } } }
  assert.deepEqual(evaluateProactiveBoundary(unmarkedGrp, { allowGroupChat: false, excludeSessions: ['dsh-im-session-grp-'] }), {
    allowed: false, reason: 'session-excluded', isGroup: false,
  })
  assert.deepEqual(evaluateProactiveBoundary(unmarkedDm, { allowGroupChat: false, excludeSessions: ['dsh-im-session-grp-'] }), {
    allowed: true, reason: null, isGroup: false,
  })
  const taggedGrp = { id: 'dsh-im-session-grp-2', session: { id: 'dsh-im-session-grp-2', header: { agentPreset: 'im-group', chatType: 'group' } } }
  const taggedDm = { id: 'dsh-im-session-dm-2', session: { id: 'dsh-im-session-dm-2', header: { agentPreset: 'im-group', chatType: 'dm' } } }
  assert.deepEqual(evaluateProactiveBoundary(taggedGrp, { allowGroupChat: false }), {
    allowed: false, reason: 'group-chat-blocked', isGroup: true,
  })
  assert.deepEqual(evaluateProactiveBoundary(taggedDm, { allowGroupChat: false }), {
    allowed: true, reason: null, isGroup: false,
  })

  assert.deepEqual(evaluateProactiveBoundary(stdGroup, { allowGroupChat: false }), {
    allowed: false, reason: 'group-chat-blocked', isGroup: true,
  })
  assert.deepEqual(evaluateProactiveBoundary(stdGroup, { allowGroupChat: true }), {
    allowed: true, reason: null, isGroup: true,
  })
  assert.deepEqual(evaluateProactiveBoundary(customPreset, { allowGroupChat: true, excludeSessions: ['readonly-relay'] }), {
    allowed: false, reason: 'session-excluded', isGroup: false,
  })

  resetObservedGroupSignals()
  assert.equal(hasObservedGroupSignal(frozenStdGroup), false)
})

test('mountProactive 集成：默认拦 header/运行期群聊与排除规则 + 热切换竞态 + 囤料禁入群/排除会话', async () => {
  const { dir, logPath } = makeFixture()
  const { llm } = makeMockLlm()
  const host = makeHostCtx({ agents: { roots: () => [], list: () => [] }, llm })
  try {
    plugin(host.ctx, {
      dataRoot: dir,
      stateDir: dir,
      proactive: {
        enabled: true,
        pollIntervalMs: 60_000,
        idleGraceMs: { min: 0, max: 0 },
        allowGroupChat: false,
        excludeSessions: ['custom-readonly'],
      },
      snapshot: { enabled: false },
      memory: { enabled: false },
      factMemory: { enabled: false },
    })
    const headerGroup = makeAgent('sess-grp-header', { chatType: 'group' })
    const runtimeGroup = makeAgent('sess-grp-runtime', { agentPreset: 'shared' })
    const excludedAgent = makeAgent('sess-excl', { agentPreset: 'custom-readonly' })
    const privateAgent = makeAgent('sess-dm', { agentPreset: 'shared' })

    await host.emit('agent/created', { agent: headerGroup })
    await host.emit('agent/created', { agent: runtimeGroup })
    await host.emit('agent/created', { agent: excludedAgent })
    await host.emit('agent/created', { agent: privateAgent })

    // 运行期通过 pre-step 观测到标准群信号 source.chatType='group'
    await host.emit('agent/pre-step', {
      agent: runtimeGroup,
      messages: [{ role: 'user', source: { kind: 'im', chatType: 'group' }, content: [{ type: 'text', text: 'hi' }] }],
      step: 1,
    }, () => Promise.resolve('next'))

    await host.emit('agent/status', { agent: headerGroup, status: 'idle' })
    await host.emit('agent/status', { agent: runtimeGroup, status: 'idle' })
    await host.emit('agent/status', { agent: excludedAgent, status: 'idle' })
    await new Promise((r) => setTimeout(r, 40))

    assert.equal(headerGroup.followups.length, 0, 'header.chatType=group 默认须拦截')
    assert.equal(runtimeGroup.followups.length, 0, '运行期 source.chatType=group 默认须拦截')
    assert.equal(excludedAgent.followups.length, 0, '命中 excludeSessions 须拦截')

    const logs = readLog(logPath)
    assert.ok(logs.some((e) => e.event === 'skip' && e.reason === 'group-chat-blocked' && e.agent === 'sess-grp-header'))
    assert.ok(logs.some((e) => e.event === 'skip' && e.reason === 'group-chat-blocked' && e.agent === 'sess-grp-runtime'))
    assert.ok(logs.some((e) => e.event === 'skip' && e.reason === 'session-excluded' && e.agent === 'sess-excl'))

    // 普通私聊会话放行，经 agent.followup 投递
    await host.emit('agent/status', { agent: privateAgent, status: 'idle' })
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(privateAgent.followups.length, 1)
    assert.equal(privateAgent.followups[0].source.kind, 'manas-proactive')
  } finally {
    await host.dispose()
    rmSync(dir, { recursive: true, force: true })
  }

  // 2) allowGroupChat=true 时群聊允许主动搭讪
  const aFix = makeFixture({ energy: 0.8 })
  const aHost = makeHostCtx({ agents: { roots: () => [], list: () => [] }, llm: makeMockLlm().llm })
  try {
    plugin(aHost.ctx, {
      dataRoot: aFix.dir,
      stateDir: aFix.dir,
      proactive: { enabled: true, pollIntervalMs: 60_000, idleGraceMs: { min: 0, max: 0 }, allowGroupChat: true },
      snapshot: { enabled: false },
      memory: { enabled: false },
      factMemory: { enabled: false },
    })
    const grpAllowed = makeAgent('sess-grp-allowed', { chatType: 'group' })
    await aHost.emit('agent/created', { agent: grpAllowed })
    await aHost.emit('agent/status', { agent: grpAllowed, status: 'idle' })
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(grpAllowed.followups.length, 1)
    assert.equal(grpAllowed.followups[0].source.kind, 'manas-proactive')
  } finally {
    await aHost.dispose()
    rmSync(aFix.dir, { recursive: true, force: true })
  }

  // 3) LLM 生成期间热切换 allowGroupChat: true → false 必须立即中止投递
  const rFix = makeFixture({ energy: 0.8 })
  let raceAllow = true
  const raceLlm = {
    stream() {
      raceAllow = false
      return (async function* () {
        yield { type: 'block-end', block: { type: 'text', text: '正在生成的消息。' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const rHost = makeHostCtx({ agents: { roots: () => [], list: () => [] }, llm: raceLlm })
  const rCfg = {
    dataRoot: rFix.dir,
    stateDir: rFix.dir,
    proactive: { enabled: true, pollIntervalMs: 60_000, idleGraceMs: { min: 0, max: 0 }, allowGroupChat: true },
    snapshot: { enabled: false },
    memory: { enabled: false },
    factMemory: { enabled: false },
  }
  Object.defineProperty(rCfg.proactive, 'allowGroupChat', { enumerable: true, get: () => raceAllow })
  try {
    plugin(rHost.ctx, rCfg)
    const grpRace = makeAgent('sess-grp-race', { chatType: 'group' })
    await rHost.emit('agent/created', { agent: grpRace })
    await rHost.emit('agent/status', { agent: grpRace, status: 'idle' })
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(grpRace.followups.length, 0, 'LLM 生成期间关闭 allowGroupChat 后不得投递进群聊')
  } finally {
    await rHost.dispose()
    rmSync(rFix.dir, { recursive: true, force: true })
  }

  // 4) allowGroupChat=true 且低能量：后台 manas-gather 囤料指令仍始终跳过群聊与被排除会话
  const gFix = makeFixture({ energy: 0.1 })
  const gHost = makeHostCtx({ agents: { roots: () => [], list: () => [] }, llm: makeMockLlm().llm })
  try {
    plugin(gHost.ctx, {
      dataRoot: gFix.dir,
      stateDir: gFix.dir,
      proactive: {
        enabled: true,
        pipeline: 'three-layer',
        allowGroupChat: true,
        excludeSessions: ['skip-gather'],
        pollIntervalMs: 60_000,
        idleGraceMs: { min: 0, max: 0 },
        gather: { enabled: true, lowEnergyMax: 0.5, cooldownHours: 0 },
      },
      snapshot: { enabled: false },
      memory: { enabled: false },
      factMemory: { enabled: false },
    })
    const grp = makeAgent('sess-grp-gather', { chatType: 'group' })
    const excl = makeAgent('sess-excl-gather', { agentPreset: 'skip-gather' })
    await gHost.emit('agent/created', { agent: grp })
    await gHost.emit('agent/created', { agent: excl })
    await gHost.emit('agent/status', { agent: grp, status: 'idle' })
    await gHost.emit('agent/status', { agent: excl, status: 'idle' })
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(grp.followups.some((m) => m?.source?.kind === 'manas-gather'), false, '群聊严禁收到后台囤料指令')
    assert.equal(excl.followups.some((m) => m?.source?.kind === 'manas-gather'), false, '排除会话严禁收到后台囤料指令')
  } finally {
    await gHost.dispose()
    rmSync(gFix.dir, { recursive: true, force: true })
  }
})

test('旧 proactive.feishu 配置平滑迁移：Schemastery 容忍、enabled=true 记单次脱敏弃用提示、零 fetch 且走宿主投递', async () => {
  const origFetch = globalThis.fetch
  let fetchCalls = 0
  globalThis.fetch = async () => { fetchCalls++; throw new Error('must not call fetch') }
  try {
    // 1) Schemastery 解析旧配置不抛错，并保留未知键直通 plugin()
    const parsedLegacy = Config({
      proactive: {
        enabled: true,
        pollIntervalMs: 60_000,
        idleGraceMs: { min: 0, max: 0 },
        feishu: { enabled: true, appId: 'cli_legacy', appSecret: 'secret-val', chatId: 'oc_1', dshHome: '/old' },
      },
    })

    // 2) enabled=true：将真实 Config(...) 输出传入 plugin()，记一次 deprecated-config-ignored（不含 appId/appSecret），零 fetch，正常走 agent.followup
    const fixOn = makeFixture({ energy: 0.8 })
    const hostOn = makeHostCtx({ agents: { roots: () => [], list: () => [] }, llm: makeMockLlm().llm })
    try {
      plugin(hostOn.ctx, {
        dataRoot: fixOn.dir,
        stateDir: fixOn.dir,
        proactive: parsedLegacy.proactive,
        snapshot: { enabled: false },
        memory: { enabled: false },
        factMemory: { enabled: false },
      })
      const mainLogs = readLog(fixOn.mainLogPath)
      const depLogs = mainLogs.filter((e) => e.event === 'deprecated-config-ignored' && e.key === 'proactive.feishu')
      assert.equal(depLogs.length, 1, '旧 feishu.enabled=true 应记一次 deprecated-config-ignored')
      const rawLogText = readFileSync(fixOn.mainLogPath, 'utf8')
      assert.equal(rawLogText.includes('cli_legacy'), false, '弃用日志不得包含 appId')
      assert.equal(rawLogText.includes('secret-val'), false, '弃用日志不得包含 appSecret')

      const dm = makeAgent('sess-legacy-ok')
      await hostOn.emit('agent/created', { agent: dm })
      await hostOn.emit('agent/status', { agent: dm, status: 'idle' })
      await new Promise((r) => setTimeout(r, 60))
      assert.equal(dm.followups.length, 1)
      assert.equal(dm.followups[0].source.kind, 'manas-proactive')
      if (existsSync(fixOn.logPath)) {
        const proactiveLogText = readFileSync(fixOn.logPath, 'utf8')
        assert.equal(proactiveLogText.includes('cli_legacy'), false, 'proactive.log 不得包含 appId')
        assert.equal(proactiveLogText.includes('secret-val'), false, 'proactive.log 不得包含 appSecret')
      }
      assert.equal(fetchCalls, 0)
    } finally {
      await hostOn.dispose()
      rmSync(fixOn.dir, { recursive: true, force: true })
    }

    // 3) enabled=false：静默忽略，不记 deprecated-config-ignored
    const fixOff = makeFixture({ energy: 0.8 })
    const hostOff = makeHostCtx({ agents: { roots: () => [], list: () => [] }, llm: makeMockLlm().llm })
    try {
      plugin(hostOff.ctx, {
        dataRoot: fixOff.dir,
        stateDir: fixOff.dir,
        proactive: {
          enabled: true,
          pollIntervalMs: 60_000,
          idleGraceMs: { min: 0, max: 0 },
          feishu: { enabled: false },
        },
        snapshot: { enabled: false },
        memory: { enabled: false },
        factMemory: { enabled: false },
      })
      const mainLogs = readLog(fixOff.mainLogPath)
      assert.equal(mainLogs.some((e) => e.event === 'deprecated-config-ignored'), false, '旧 feishu.enabled=false 应静默忽略')
    } finally {
      await hostOff.dispose()
      rmSync(fixOff.dir, { recursive: true, force: true })
    }
  } finally {
    globalThis.fetch = origFetch
  }
})

test('Config schema + client.js Tier 2「主动搭讪 · 边界与静音」：零新增 Hook、Tier 1 索引 0..7 保全与精确保存 ops', async () => {
  const parsed = Config({})
  assert.equal(unwrap(parsed.proactive.allowGroupChat), false)
  assert.deepEqual(unwrap(parsed.proactive.excludeSessions), [])
  assert.equal(unwrap(Config({ proactive: { allowGroupChat: true, excludeSessions: ['r1'] } }).proactive.allowGroupChat), true)
  assert.throws(() => Config({ proactive: { allowGroupChat: 'yes' } }))
  assert.doesNotThrow(() => Config({ proactive: { feishu: { enabled: true } } }))

  const states = []
  let hookIdx = 0
  const FakeReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (init) => {
      const i = hookIdx++
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
      return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v }]
    },
    useEffect: (fn) => { try { fn() } catch { /* ignore */ } },
    useRef: (init) => ({ current: init }),
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
  }
  let factory = null
  const prevWindow = globalThis.window
  globalThis.window = { __ModuleLoader__: { load: (def) => { factory = def.factory } } }
  try {
    await import(`../lib/client.js?gp=${Date.now()}`)
    assert.ok(factory)
    const mod = factory((name) => {
      if (name === 'react') return FakeReact
      throw new Error(`unexpected require: ${name}`)
    })
    const mutations = []
    const captured = {}
    let onFormChange = null
    const fakeForm = {
      getSnapshot: () => ({
        status: 'ready',
        revision: 1,
        writable: true,
        value: {
          persona: { assistantName: '无相', userName: '老丁', promptMode: 'full' },
          proactive: { allowGroupChat: false, paused: false, excludeSessions: [] },
          latent: {
            mode: 'shadow',
            suppressProseSnapshot: false,
            associativePriming: false,
            selfUtteranceSeeds: false,
            contextReinstatement: false,
            semanticBridge: false,
            nonlinearDynamics: false,
            devMode: false,
            sedimentEnabled: true,
          },
        },
      }),
      subscribe: (cb) => { onFormChange = cb; return () => { onFormChange = null } },
      mutate: async (ops) => { mutations.push(ops); return true },
    }
    const clientCtx = {
      remote: {
        $host: { home: tmpdir(), isLoopback: true },
        session: { list: async () => ({ value: [] }), modelCatalog: async () => ({ value: { groups: [] } }) },
        workspaceFiles: { read: async () => ({ ok: false }) },
      },
      configForms: { get: () => fakeForm },
      slots: {
        inject: (_n, cb) => cb(),
        register: (opts, Comp) => { captured[opts.name] = Comp; return () => {} },
      },
    }
    mod.apply(clientCtx)
    const Entry = captured['plugins.bundle.config']
    const el = Entry({ view: 'page', form: fakeForm, ctx: clientCtx })
    const renderTree = () => {
      hookIdx = 0
      return el.type(el.props)
    }
    const collect = (root) => {
      const checkboxes = []
      const textareas = []
      const buttons = []
      const options = []
      let text = ''
      const walk = (n) => {
        if (typeof n === 'string') { text += n; return }
        if (!n || typeof n !== 'object') return
        if (Array.isArray(n)) { n.forEach(walk); return }
        if (typeof n.type === 'function') { walk(n.type({ ...(n.props ?? {}), children: n.children })); return }
        if (n.type === 'input' && n.props?.type === 'checkbox') checkboxes.push(n)
        if (n.type === 'textarea') textareas.push(n)
        if (n.type === 'button') buttons.push(n)
        if (n.type === 'option') options.push(n)
        if (Array.isArray(n.children)) n.children.forEach(walk)
      }
      walk(root)
      return { checkboxes, textareas, buttons, options, text }
    }

    const first = collect(renderTree())
    await new Promise((r) => setTimeout(r, 20))
    const totalHooks = hookIdx
    assert.equal(states[5] === null || Array.isArray(states[5]), true, 'states[5] 不得漂移')
    assert.equal(first.checkboxes.length, 3, '精简后首屏应仅保留 3 个高频开关（专注/Dev + 群聊开关 + 静音）')
    assert.equal(first.checkboxes[0].props.checked, false)
    assert.equal(first.checkboxes[1].props.checked, false)
    assert.equal(first.checkboxes[2].props.checked, false)
    assert.equal(first.text.includes('保存 JitRL 设置'), false, 'JitRL 独立设置块已移除')
    assert.equal(first.text.includes('事实记忆（SQLite）'), false, '事实记忆看板默认应收折进高级设置')

    // Tier 2 新增两项：allowGroupChat（index 1）、paused（index 2）+ excludeSessions textarea
    const allowGroupBox = first.checkboxes[1]
    const pauseBox = first.checkboxes[2]
    const exclArea = first.textareas[first.textareas.length - 1]
    assert.ok(allowGroupBox && pauseBox && exclArea)
    allowGroupBox.props.onChange({ target: { checked: true } })
    pauseBox.props.onChange({ target: { checked: true } })
    exclArea.props.onChange({ target: { value: 'custom-preset\nsess-prefix-' } })

    const second = collect(renderTree())
    assert.equal(hookIdx, totalHooks, '重渲染 Hook 数量必须严格恒等')
    if (typeof onFormChange === 'function') onFormChange()
    const afterExternal = collect(renderTree())
    assert.equal(afterExternal.checkboxes[1].props.checked, true, 'dirty.proactive 须保护未保存草稿')
    const saveBtn = afterExternal.buttons.find((b) => Array.isArray(b.children) && b.children.includes('保存搭讪边界设置'))
    assert.ok(saveBtn)
    await saveBtn.props.onClick()
    assert.equal(mutations.length, 1)
    assert.deepEqual(mutations[0], [
      { op: 'set', path: ['proactive', 'allowGroupChat'], value: true },
      { op: 'set', path: ['proactive', 'paused'], value: true },
      { op: 'set', path: ['proactive', 'excludeSessions'], value: ['custom-preset', 'sess-prefix-'] },
    ])

    // 展开高级设置：确认无 JitRL 设置按钮、事实记忆看板可见、无原始键名、默认隐藏 semantic 与引力子项
    const advBtn = afterExternal.buttons.find((b) => JSON.stringify(b.children ?? '').includes('高级配置与运维'))
    assert.ok(advBtn)
    advBtn.props.onClick()
    const advTree = collect(renderTree())
    assert.equal(hookIdx, totalHooks, '展开高级配置后 Hook 数量必须严格恒等')
    assert.equal(advTree.text.includes('保存 JitRL 设置'), false)
    assert.equal(advTree.text.includes('事实记忆（SQLite）'), false, '事实记忆看板已升格至白盒记忆库，不应再留在高级设置')
    assert.equal(advTree.text.includes('启用 SQLite 事实记忆'), false, '事实记忆启停开关已移除（默认常开基石）')
    assert.equal(advTree.text.includes('proactive.impulseEngine'), false, '不应暴露原始配置键名')
    assert.equal(advTree.text.includes('时间脉冲节律'), false, 'legacy 模式下应隐藏引力引擎子项')
    assert.equal(advTree.options.some((o) => o.props?.value === 'semantic'), false, '未实装的 semantic 选项默认不应出现')

    // 展开白盒记忆库：验证零 Hook 漂移
    const wbBtn = advTree.buttons.find((b) => JSON.stringify(b.children ?? '').includes('白盒记忆库'))
    assert.ok(wbBtn, '首屏应渲染默认折叠的白盒记忆库入口')
    wbBtn.props.onClick()
    const wbTree = collect(renderTree())
    assert.equal(hookIdx, totalHooks, '展开白盒记忆库后 Hook 数量必须严格恒等')
    assert.equal(wbTree.text.includes('LLM Wiki 白盒档案'), true)
    assert.equal(wbTree.text.includes('事实记忆（SQLite）'), true)

    // 切换搭讪触发方式为引力引擎接管（active）：条件展开时间脉冲节律与执念势阱
    const findSelects = (node, out = []) => {
      if (!node || typeof node !== 'object') return out
      if (Array.isArray(node)) { node.forEach((c) => findSelects(c, out)); return out }
      if (typeof node.type === 'function') { return findSelects(node.type({ ...(node.props ?? {}), children: node.children }), out) }
      if (node.type === 'select') out.push(node)
      if (Array.isArray(node.children)) node.children.forEach((c) => findSelects(c, out))
      return out
    }
    const impulseSelect = findSelects(renderTree()).find((s) =>
      Array.isArray(s.children) && s.children.some((o) => String(o?.children?.[0] ?? '').includes('引力引擎接管')),
    )
    assert.ok(impulseSelect, '高级设置中应存在搭讪触发方式下拉')
    impulseSelect.props.onChange({ target: { value: 'active' } })
    const advActiveTree = collect(renderTree())
    assert.equal(hookIdx, totalHooks, '展开引力子项后 Hook 数量必须严格恒等')
    assert.equal(advActiveTree.text.includes('时间脉冲节律'), true, '非 legacy 模式应展开时间脉冲节律')
    assert.equal(advActiveTree.text.includes('启用执念势阱'), true, '非 legacy 模式应展开执念势阱开关')
  } finally {
    globalThis.window = prevWindow
  }
})
