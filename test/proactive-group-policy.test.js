/**
 * 主动搭讪群聊/私聊边界与通用排除规则测试套件（纯开源设计）：
 *   1. 纯策略：标准 header.chatType/isGroup、冻结 agent 运行期标准标记、可选外部 sessions.json kind、
 *      通用 excludeSessions（会话 ID/前缀、agentPreset、标题关键词），零私有协议硬编码；
 *   2. mountProactive 集成 + 环境变量污染回归（DSH_HOME / DSH_PROFILE_DIR 指向假目录时显式 dshHome 必须胜出）：
 *      默认 allowGroupChat=false 拦群聊且放行私聊/桌面、excludeSessions 拦截、allowGroupChat=true 时后台囤料仍跳过群聊、
 *      LLM 生成期间热切换 allowGroupChat=true→false 立即中止投递；
 *   3. Feishu 直发旁路：标准无标记 state.json 默认兼容私聊（不误杀普通开源用户）；有 sessions.json 标群时精确跳群取私聊，
 *      拦截群 sessionId / 群 replyTo / 不在 state.json 的群 sessionId（via: 'group-chat-blocked'，零 fetch）；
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
import {
  findChatForSession,
  findImBinding,
  findLatestUserThread,
  clearImSessionsCache,
  trySendToFeishu,
} from '../lib/proactive/feishu.js'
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
  return { dir, statePath, logPath }
}

function writeSessionsJson(dir, table) {
  const imDir = join(dir, 'dsh-im-connect')
  mkdirSync(imDir, { recursive: true })
  writeFileSync(join(imDir, 'sessions.json'), JSON.stringify(table, null, 2), 'utf8')
  clearImSessionsCache()
}

function writeFeishuState(dir, state) {
  const fsDir = join(dir, 'feishu-plugin')
  mkdirSync(fsDir, { recursive: true })
  writeFileSync(join(fsDir, 'state.json'), JSON.stringify(state, null, 2), 'utf8')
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

test('group-policy 纯策略：标准群信号 / 冻结 agent / 可选 sessions.json / 通用排除规则', () => {
  resetObservedGroupSignals()
  clearImSessionsCache()

  assert.deepEqual(normalizeExcludePatterns(['  Foo  ', '', 'foo', 'bar-prefix']), ['foo', 'bar-prefix'])

  const stdGroup = { id: 'g1', session: { id: 's-g1', header: { chatType: 'group' } } }
  const dmAgent = { id: 'd1', session: { id: 's-d1', header: { agentPreset: 'shared-channel-preset' } } }
  const plainAgent = { id: 'p1', session: { id: 'desk-1', header: { id: 'desk-1' } } }
  const customPreset = { id: 'c1', session: { id: 's-c1', header: { agentPreset: 'readonly-relay' } } }
  const titledRoom = { id: 't1', session: { id: 's-t1', header: { title: 'Weekend Club Chat' } } }
  const frozenStdGroup = Object.freeze({ id: 'fg', session: Object.freeze({ id: 's-fg', header: Object.freeze({ id: 's-fg' }) }) })

  assert.equal(isGroupChatSession(stdGroup), true)
  assert.equal(isGroupChatSession(dmAgent, { imBinding: { kind: 'dm' } }), false, '共享 preset 的 DM 不得误判为群聊')
  assert.equal(isGroupChatSession(dmAgent, { imBinding: { kind: 'group' } }), true)
  assert.equal(isGroupChatSession(plainAgent), false)
  // 冲突信号：sessions.json 标 dm 但存在显式群信号，或 chatType/chat_type 冲突时，群信号优先
  assert.equal(isGroupChatSession(dmAgent, { imBinding: { kind: 'dm' }, feishuChat: { isGroup: true } }), true)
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

test('mountProactive 集成：DSH_HOME/DSH_PROFILE_DIR 污染下显式 dshHome 胜出 + 群聊开关与排除规则 + 囤料禁入群', async () => {
  const { dir, logPath } = makeFixture()
  const poisonedHome = mkdtempSync(join(tmpdir(), 'poisoned-dsh-home-'))
  writeSessionsJson(poisonedHome, {
    'feishu_other:dm:oc_wrong': {
      sessionId: 'sess-real-grp', channel: 'feishu_other', kind: 'dm', chatId: 'oc_wrong', updatedAt: 999,
    },
  })
  writeSessionsJson(dir, {
    'feishu_test:group:oc_grp1': {
      sessionId: 'sess-real-grp', channel: 'feishu_test', kind: 'group', chatId: 'oc_grp1', agentPreset: 'shared', updatedAt: 200,
    },
    'feishu_test:dm:oc_dm1': {
      sessionId: 'sess-real-dm', channel: 'feishu_test', kind: 'dm', chatId: 'oc_dm1', agentPreset: 'shared', updatedAt: 100,
    },
  })

  const origDshHome = process.env.DSH_HOME
  const origProfileDir = process.env.DSH_PROFILE_DIR
  process.env.DSH_HOME = poisonedHome
  process.env.DSH_PROFILE_DIR = join(poisonedHome, 'profiles', 'desktop')

  const { llm } = makeMockLlm()
  let allowGroup = false
  let excludeList = ['custom-readonly']
  const host = makeHostCtx({ agents: { roots: () => [], list: () => [] }, llm })
  const cfgObj = {
    dataRoot: dir,
    stateDir: dir,
    proactive: {
      enabled: true,
      dshHome: dir,
      pollIntervalMs: 60_000,
      idleGraceMs: { min: 0, max: 0 },
      allowGroupChat: allowGroup,
      excludeSessions: excludeList,
    },
    snapshot: { enabled: false },
    memory: { enabled: false },
    factMemory: { enabled: false },
  }
  Object.defineProperty(cfgObj.proactive, 'allowGroupChat', { enumerable: true, get: () => allowGroup })
  Object.defineProperty(cfgObj.proactive, 'excludeSessions', { enumerable: true, get: () => excludeList })
  try {
    plugin(host.ctx, cfgObj)
    const groupAgent = makeAgent('sess-real-grp', { agentPreset: 'shared' })
    const dmAgent = makeAgent('sess-real-dm', { agentPreset: 'shared' })
    const excludedAgent = makeAgent('sess-excl', { agentPreset: 'custom-readonly' })

    await host.emit('agent/created', { agent: groupAgent })
    await host.emit('agent/created', { agent: dmAgent })
    await host.emit('agent/created', { agent: excludedAgent })

    // 1) 即使 env 被污染，显式 dshHome 仍须胜出并正确识别 sess-real-grp 为 group
    await host.emit('agent/status', { agent: groupAgent, status: 'idle' })
    await host.emit('agent/status', { agent: excludedAgent, status: 'idle' })
    await new Promise((r) => setTimeout(r, 40))
    assert.equal(groupAgent.followups.length, 0, '环境变量污染下仍应按显式 dshHome 拦下群聊')
    assert.equal(excludedAgent.followups.length, 0, '命中 excludeSessions 应拦截')
    const logs = readLog(logPath)
    assert.ok(logs.some((e) => e.event === 'skip' && e.reason === 'group-chat-blocked' && e.isGroup === true))
    assert.ok(logs.some((e) => e.event === 'skip' && e.reason === 'session-excluded'))

    // 私聊（共享 preset）正常放行
    await host.emit('agent/status', { agent: dmAgent, status: 'idle' })
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(dmAgent.followups.length, 1)
    assert.equal(dmAgent.followups[0].source.kind, 'manas-proactive')
  } finally {
    if (origDshHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = origDshHome
    if (origProfileDir === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = origProfileDir
    clearImSessionsCache()
    await host.dispose()
    rmSync(poisonedHome, { recursive: true, force: true })
    rmSync(dir, { recursive: true, force: true })
  }

  // 2) 开启 allowGroupChat=true 后，群聊允许主动搭讪（独立夹具避开刚说完的冷却/主题消费）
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

  // 4) allowGroupChat=true 且低能量：后台 manas-gather 囤料指令仍始终跳过群聊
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
        pollIntervalMs: 60_000,
        idleGraceMs: { min: 0, max: 0 },
        gather: { enabled: true, lowEnergyMax: 0.5, cooldownHours: 0 },
      },
      snapshot: { enabled: false },
      memory: { enabled: false },
      factMemory: { enabled: false },
    })
    const grp = makeAgent('sess-grp-gather', { chatType: 'group' })
    await gHost.emit('agent/created', { agent: grp })
    await gHost.emit('agent/status', { agent: grp, status: 'idle' })
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(grp.followups.some((m) => m?.source?.kind === 'manas-gather'), false, '群聊严禁收到后台囤料指令')
  } finally {
    await gHost.dispose()
    rmSync(gFix.dir, { recursive: true, force: true })
  }
})

test('feishu.js 旁路：标准无标记私聊开箱即用，识别到群聊时默认拦截且零 fetch', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'feishu-group-policy-'))
  const origFetch = globalThis.fetch
  let fetchCalls = 0
  globalThis.fetch = async () => { fetchCalls++; throw new Error('must not call fetch') }
  try {
    writeFeishuState(dir, {
      roots: { om_dm_1: 'th_dm', om_grp_2: 'th_grp' },
      sessionThreads: { 'sess-dm': ['th_dm'], 'sess-grp': ['th_grp'] },
      threads: {
        th_dm: { sessionId: 'sess-dm', chatId: 'oc_dm', openId: 'ou_1', anchorMessageId: 'om_dm_1', createdAt: 100 },
        th_grp: { sessionId: 'sess-grp', chatId: 'oc_grp', openId: 'ou_2', anchorMessageId: 'om_grp_2', createdAt: 200 },
      },
    })

    // 无 sessions.json 的标准开源用户：无群标记 thread 不被误杀
    clearImSessionsCache()
    assert.equal(findChatForSession(dir, 'sess-dm')?.isGroup, false)
    assert.equal(findLatestUserThread(dir)?.chatId, 'oc_grp')

    // 有 sessions.json 标明群聊时：默认 allowGroupChat=false 精准跳群选私聊，并拦截群 sessionId / 群 replyTo / 缺失于 state.json 的群会话
    writeSessionsJson(dir, {
      'feishu_test:dm:oc_dm': { sessionId: 'sess-dm', channel: 'feishu_test', kind: 'dm', chatId: 'oc_dm', updatedAt: 100 },
      'feishu_test:group:oc_grp': { sessionId: 'sess-grp', channel: 'feishu_test', kind: 'group', chatId: 'oc_grp', updatedAt: 200 },
      'feishu_test:group:oc_grp_missing': { sessionId: 'sess-grp-missing', channel: 'feishu_test', kind: 'group', chatId: 'oc_grp_missing', updatedAt: 250 },
    })
    assert.equal(findImBinding(dir, { sessionId: 'sess-grp' })?.kind, 'group')
    assert.equal(findLatestUserThread(dir)?.chatId, 'oc_dm')
    assert.equal(findLatestUserThread(dir, { allowGroupChat: true })?.chatId, 'oc_grp')

    const grpBlocked = await trySendToFeishu({
      text: 'hi', sessionId: 'sess-grp', appId: 'cli_x', appSecret: 'sec', dshHome: dir,
    })
    assert.equal(grpBlocked.ok, false)
    assert.equal(grpBlocked.via, 'group-chat-blocked')

    const replyBlocked = await trySendToFeishu({
      text: 'hi', replyTo: 'om_grp_2', appId: 'cli_x', appSecret: 'sec', dshHome: dir,
    })
    assert.equal(replyBlocked.ok, false)
    assert.equal(replyBlocked.via, 'group-chat-blocked')

    const missingBlocked = await trySendToFeishu({
      text: 'hi', sessionId: 'sess-grp-missing', appId: 'cli_x', appSecret: 'sec', dshHome: dir,
    })
    assert.equal(missingBlocked.ok, false)
    assert.equal(missingBlocked.via, 'group-chat-blocked')

    // R3 P1-1：replyTo 未收录于 state.json 但携带群 sessionId / chatId 时仍须拦截
    const replyUnlistedSidBlocked = await trySendToFeishu({
      text: 'hi', replyTo: 'om_unlisted', sessionId: 'sess-grp', appId: 'cli_x', appSecret: 'sec', dshHome: dir,
    })
    assert.equal(replyUnlistedSidBlocked.ok, false)
    assert.equal(replyUnlistedSidBlocked.via, 'group-chat-blocked')
    const replyUnlistedCidBlocked = await trySendToFeishu({
      text: 'hi', replyTo: 'om_unlisted', chatId: 'oc_grp', appId: 'cli_x', appSecret: 'sec', dshHome: dir,
    })
    assert.equal(replyUnlistedCidBlocked.ok, false)
    assert.equal(replyUnlistedCidBlocked.via, 'group-chat-blocked')

    // R3 P1-2：sessions.json 同级冲突 / bySessionId vs byChatId / :group: 键冲突均由 group 胜出
    writeSessionsJson(dir, {
      'feishu_test:group:oc_conflict': { sessionId: 'sess-conflict', channel: 'feishu_test', kind: 'dm', chatId: 'oc_conflict', updatedAt: 100 },
      'feishu_test:dm:oc_conflict_2': { sessionId: 'sess-conflict', channel: 'feishu_test', kind: 'dm', chatId: 'oc_conflict_2', updatedAt: 999 },
    })
    assert.equal(findImBinding(dir, { sessionId: 'sess-conflict', chatId: 'oc_conflict' })?.kind, 'group')
    assert.equal(fetchCalls, 0)
  } finally {
    globalThis.fetch = origFetch
    clearImSessionsCache()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Config schema + client.js Tier 2「主动搭讪 · 边界与静音」：零新增 Hook、Tier 1 索引 0..7 保全与精确保存 ops', async () => {
  const parsed = Config({})
  assert.equal(unwrap(parsed.proactive.allowGroupChat), false)
  assert.deepEqual(unwrap(parsed.proactive.excludeSessions), [])
  assert.equal(unwrap(Config({ proactive: { allowGroupChat: true, excludeSessions: ['r1'] } }).proactive.allowGroupChat), true)
  assert.throws(() => Config({ proactive: { allowGroupChat: 'yes' } }))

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
      const walk = (n) => {
        if (!n || typeof n !== 'object') return
        if (Array.isArray(n)) { n.forEach(walk); return }
        if (typeof n.type === 'function') { walk(n.type({ ...(n.props ?? {}), children: n.children })); return }
        if (n.type === 'input' && n.props?.type === 'checkbox') checkboxes.push(n)
        if (n.type === 'textarea') textareas.push(n)
        if (n.type === 'button') buttons.push(n)
        if (Array.isArray(n.children)) n.children.forEach(walk)
      }
      walk(root)
      return { checkboxes, textareas, buttons }
    }

    const first = collect(renderTree())
    await new Promise((r) => setTimeout(r, 20))
    const totalHooks = hookIdx
    assert.equal(states[5] === null || Array.isArray(states[5]), true, 'states[5] 不得漂移')
    assert.equal(first.checkboxes.length >= 11, true)
    assert.equal(first.checkboxes[6].props.checked, false)
    assert.equal(first.checkboxes[7].props.checked, false)

    // Tier 2 新增两项：allowGroupChat（倒数第 2）、paused（最后 1 个）+ excludeSessions textarea
    const allowGroupBox = first.checkboxes[first.checkboxes.length - 2]
    const pauseBox = first.checkboxes[first.checkboxes.length - 1]
    const exclArea = first.textareas[first.textareas.length - 1]
    assert.ok(allowGroupBox && pauseBox && exclArea)
    allowGroupBox.props.onChange({ target: { checked: true } })
    pauseBox.props.onChange({ target: { checked: true } })
    exclArea.props.onChange({ target: { value: 'custom-preset\nsess-prefix-' } })

    const second = collect(renderTree())
    assert.equal(hookIdx, totalHooks, '重渲染 Hook 数量必须严格恒等')
    if (typeof onFormChange === 'function') onFormChange()
    const afterExternal = collect(renderTree())
    assert.equal(afterExternal.checkboxes[afterExternal.checkboxes.length - 2].props.checked, true, 'dirty.proactive 须保护未保存草稿')
    const saveBtn = afterExternal.buttons.find((b) => Array.isArray(b.children) && b.children.includes('保存搭讪边界设置'))
    assert.ok(saveBtn)
    await saveBtn.props.onClick()
    assert.equal(mutations.length, 1)
    assert.deepEqual(mutations[0], [
      { op: 'set', path: ['proactive', 'allowGroupChat'], value: true },
      { op: 'set', path: ['proactive', 'paused'], value: true },
      { op: 'set', path: ['proactive', 'excludeSessions'], value: ['custom-preset', 'sess-prefix-'] },
    ])
  } finally {
    globalThis.window = prevWindow
  }
})
