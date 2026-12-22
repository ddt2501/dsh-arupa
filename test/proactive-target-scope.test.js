/**
 * 主动搭讪投递范围（proactive.targetScope）与 Tier 2 UI 设置区测试套件：
 *   1. 纯分类器：im-group / im-peer / 冻结 agent 运行期群聊线索 / 飞书群 chat_type / DM / desktop；
 *   2. 四个策略值（no-group 默认 / dm-only / desktop-only / all）及非法值回落；
 *   3. 插件挂载端到端：默认 no-group 跳过最新群聊并顺延投递桌面/私聊、all 下后台囤料仍跳过群聊、热切换生效；
 *   4. Feishu 直发旁路：allowGroup=false 回溯跳过群 thread、desktop-only 与群会话拦截且零 fetch；
 *   5. Config schema + client.js Tier 2 渲染/保存与零新增 Hook、Tier 1 复选框索引 0..7 保全。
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
  PROACTIVE_TARGET_SCOPES,
  DEFAULT_PROACTIVE_TARGET_SCOPE,
  normalizeTargetScope,
  observeAgentSessionSignals,
  hasObservedGroupHint,
  resetObservedSessionSignals,
  classifyAgentSession,
  matchesTargetScope,
} from '../lib/proactive/target-scope.js'
import { findLatestUserThread, trySendToFeishu } from '../lib/proactive/feishu.js'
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
  const dir = mkdtempSync(join(tmpdir(), 'proactive-target-scope-'))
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

test('target-scope 纯分类器：群聊/接力/冻结运行期线索/飞书群/DM/桌面与四档策略', () => {
  resetObservedSessionSignals()
  assert.deepEqual(PROACTIVE_TARGET_SCOPES, ['no-group', 'dm-only', 'desktop-only', 'all'])
  assert.equal(DEFAULT_PROACTIVE_TARGET_SCOPE, 'no-group')
  assert.equal(normalizeTargetScope('dm-only'), 'dm-only')
  assert.equal(normalizeTargetScope('invalid'), 'no-group')
  assert.equal(normalizeTargetScope(undefined), 'no-group')

  const groupPreset = { id: 'a1', session: { id: 'dsh-im-session-1', header: { agentPreset: 'im-group' } } }
  const peerPreset = { id: 'a2', session: { id: 'dsh-im-session-2', header: { agentPreset: 'im-peer' } } }
  const dmAgent = { id: 'a3', session: { id: 'dsh-im-session-3', header: { agentPreset: 'im-chat' } } }
  const desktopAgent = { id: 'a4', session: { id: 'session-desk-1', header: { id: 'session-desk-1' } } }
  const workgroupDev = { id: 'a_wg', session: { id: 'session-wg', header: { agentPreset: 'workgroup-dev' } } }
  const frozenGroup = Object.freeze({ id: 'a5', session: Object.freeze({ id: 'dsh-im-session-5', header: Object.freeze({ id: 'dsh-im-session-5' }) }) })
  const desktopQuote = { id: 'a6', session: { id: 'session-desk-quote', header: { id: 'session-desk-quote' } } }

  assert.equal(classifyAgentSession(groupPreset), 'group')
  assert.equal(classifyAgentSession(peerPreset), 'group')
  assert.equal(classifyAgentSession(dmAgent), 'dm')
  assert.equal(classifyAgentSession(desktopAgent), 'desktop')
  assert.equal(classifyAgentSession(workgroupDev), 'desktop', '非 IM 的 workgroup-dev 不得误判为群聊')
  assert.equal(classifyAgentSession(desktopAgent, { feishuChat: { chatId: 'oc_1', chat_type: 'group' } }), 'group')
  assert.equal(classifyAgentSession(desktopAgent, { feishuChat: { chatId: 'oc_2', chat_type: 'p2p' } }), 'dm')
  assert.equal(classifyAgentSession(desktopAgent, { title: '【群聊】研发讨论' }), 'group')

  // 桌面引用群聊日志文本不得误毒化为 group；IM 会话冻结对象不得抛错且能识别非首块群聊标记
  observeAgentSessionSignals(desktopQuote, [
    { role: 'user', content: [{ type: 'text', text: '[群聊消息 | sender_open_id=ou_1] cited log' }] },
  ])
  assert.equal(hasObservedGroupHint(desktopQuote), false, '桌面会话引用群聊前缀不应误标为群聊')
  assert.doesNotThrow(() => observeAgentSessionSignals(frozenGroup, [
    { role: 'user', content: [{ type: 'text', text: 'prefix' }, { type: 'text', text: '[群聊消息 | sender_open_id=ou_1] hi' }] },
  ]))
  assert.equal(hasObservedGroupHint(frozenGroup), true)
  assert.equal(classifyAgentSession(frozenGroup), 'group')

  assert.equal(matchesTargetScope('group', 'no-group'), false)
  assert.equal(matchesTargetScope('dm', 'no-group'), true)
  assert.equal(matchesTargetScope('desktop', 'no-group'), true)
  assert.equal(matchesTargetScope('group', 'dm-only'), false)
  assert.equal(matchesTargetScope('dm', 'dm-only'), true)
  assert.equal(matchesTargetScope('desktop', 'dm-only'), false)
  assert.equal(matchesTargetScope('group', 'desktop-only'), false)
  assert.equal(matchesTargetScope('dm', 'desktop-only'), false)
  assert.equal(matchesTargetScope('desktop', 'desktop-only'), true)
  assert.equal(matchesTargetScope('group', 'all'), true)
  assert.equal(matchesTargetScope('dm', 'all'), true)
  assert.equal(matchesTargetScope('desktop', 'all'), true)

  resetObservedSessionSignals()
  assert.equal(hasObservedGroupHint(frozenGroup), false)
})

test('mountProactive 集成：默认 no-group 跳过群聊顺延桌面 + all 下后台囤料仍禁入群 + desktop-only 拦截 DM', async () => {
  const { dir, logPath } = makeFixture()
  const { llm } = makeMockLlm()
  let scopeVal = 'no-group'
  const host = makeHostCtx({ agents: { roots: () => [], list: () => [] }, llm })
  const cfgObj = {
    dataRoot: dir,
    stateDir: dir,
    proactive: {
      enabled: true,
      pollIntervalMs: 60_000,
      idleGraceMs: { min: 0, max: 0 },
      targetScope: scopeVal,
    },
    snapshot: { enabled: false },
    memory: { enabled: false },
    factMemory: { enabled: false },
  }
  Object.defineProperty(cfgObj.proactive, 'targetScope', {
    enumerable: true,
    get: () => scopeVal,
  })
  try {
    plugin(host.ctx, cfgObj)
    const groupAgent = makeAgent('dsh-im-session-group-1', { agentPreset: 'im-group' })
    const dmAgent = makeAgent('dsh-im-session-dm-1', { agentPreset: 'im-chat' })
    const deskAgent = makeAgent('session-desk-1')

    await host.emit('agent/created', { agent: groupAgent })
    await host.emit('agent/created', { agent: dmAgent })
    await host.emit('agent/created', { agent: deskAgent })

    // 1) no-group（默认）：群聊触发 idle 立即跳过，不抢锁不投递；桌面正常接收
    await host.emit('agent/status', { agent: groupAgent, status: 'idle' })
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(groupAgent.followups.length, 0)
    const skipLog = readLog(logPath).find((e) => e.event === 'skip' && e.reason === 'target-scope-filtered')
    assert.ok(skipLog, '应记录 target-scope-filtered 跳过日志')
    assert.equal(skipLog.scope, 'no-group')
    assert.equal(skipLog.sessionKind, 'group')

    await host.emit('agent/status', { agent: deskAgent, status: 'idle' })
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(deskAgent.followups.length, 1)
    assert.equal(deskAgent.followups[0].source.kind, 'manas-proactive')

    // 2) desktop-only：DM 会话被拦下
    scopeVal = 'desktop-only'
    await host.emit('agent/status', { agent: dmAgent, status: 'idle' })
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(dmAgent.followups.length, 0)
    assert.ok(readLog(logPath).some((e) => e.event === 'skip' && e.reason === 'target-scope-filtered' && e.scope === 'desktop-only' && e.sessionKind === 'dm'))
  } finally {
    await host.dispose()
    rmSync(dir, { recursive: true, force: true })
  }

  // 3) P1-2: LLM 生成期间热切换 targetScope（all → desktop-only）不得仍投递群聊
  const rFix = makeFixture({ energy: 0.8 })
  let raceScope = 'all'
  const raceLlm = {
    stream() {
      raceScope = 'desktop-only'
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
    proactive: {
      enabled: true,
      pollIntervalMs: 60_000,
      idleGraceMs: { min: 0, max: 0 },
      targetScope: 'all',
    },
    snapshot: { enabled: false },
    memory: { enabled: false },
    factMemory: { enabled: false },
  }
  Object.defineProperty(rCfg.proactive, 'targetScope', { enumerable: true, get: () => raceScope })
  try {
    plugin(rHost.ctx, rCfg)
    const dmRace = makeAgent('dsh-im-session-dm-race', { agentPreset: 'im-chat' })
    await rHost.emit('agent/created', { agent: dmRace })
    await rHost.emit('agent/status', { agent: dmRace, status: 'idle' })
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(dmRace.followups.length, 0, 'LLM 生成期间切换至 desktop-only 后必须拦截 DM 投递')
    assert.ok(readLog(rFix.logPath).some((e) => e.event === 'skip' && e.reason === 'target-scope-filtered' && e.scope === 'desktop-only'))
  } finally {
    await rHost.dispose()
    rmSync(rFix.dir, { recursive: true, force: true })
  }

  // 4) P1-1: trySendToFeishu 返回 target-scope-blocked 时绝不回落至 agent.followup
  const bFix = makeFixture({ energy: 0.8 })
  mkdirSync(join(bFix.dir, 'feishu-plugin'), { recursive: true })
  writeFileSync(join(bFix.dir, 'feishu-plugin', 'state.json'), JSON.stringify({
    roots: { om_late_grp: 'th_late' },
    sessionThreads: { 'dsh-im-session-late': ['th_late'] },
    threads: {
      th_late: { sessionId: 'dsh-im-session-late', chatId: 'oc_late', chat_type: ' group ', createdAt: 300 },
    },
  }), 'utf8')
  const bHost = makeHostCtx({ agents: { roots: () => [], list: () => [] }, llm: makeMockLlm().llm })
  try {
    plugin(bHost.ctx, {
      dataRoot: bFix.dir,
      stateDir: bFix.dir,
      proactive: {
        enabled: true,
        targetScope: 'no-group',
        pollIntervalMs: 60_000,
        idleGraceMs: { min: 0, max: 0 },
        feishu: { enabled: true, appId: 'cli_x', appSecret: 'sec', dshHome: bFix.dir },
      },
      snapshot: { enabled: false },
      memory: { enabled: false },
      factMemory: { enabled: false },
    })
    const lateGrp = makeAgent('dsh-im-session-late', { agentPreset: 'im-chat' })
    await bHost.emit('agent/created', { agent: lateGrp })
    await bHost.emit('agent/status', { agent: lateGrp, status: 'idle' })
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(lateGrp.followups.length, 0, '含空格 chat_type=" group " 的会话绝不穿透到 agent.followup')
  } finally {
    await bHost.dispose()
    rmSync(bFix.dir, { recursive: true, force: true })
  }

  // 5) targetScope='all' 且低能量（不发搭讪）：群聊仍绝不收到后台 manas-gather 囤料指令
  const gFix = makeFixture({ energy: 0.1 })
  const gHost = makeHostCtx({ agents: { roots: () => [], list: () => [] }, llm: makeMockLlm().llm })
  try {
    plugin(gHost.ctx, {
      dataRoot: gFix.dir,
      stateDir: gFix.dir,
      proactive: {
        enabled: true,
        pipeline: 'three-layer',
        targetScope: 'all',
        pollIntervalMs: 60_000,
        idleGraceMs: { min: 0, max: 0 },
        gather: { enabled: true, lowEnergyMax: 0.5, cooldownHours: 0 },
      },
      snapshot: { enabled: false },
      memory: { enabled: false },
      factMemory: { enabled: false },
    })
    const grp = makeAgent('dsh-im-session-grp-gather', { agentPreset: 'im-group' })
    await gHost.emit('agent/created', { agent: grp })
    await gHost.emit('agent/status', { agent: grp, status: 'idle' })
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(grp.followups.some((m) => m?.source?.kind === 'manas-gather'), false, '群聊会话严禁收到后台囤料指令')
  } finally {
    await gHost.dispose()
    rmSync(gFix.dir, { recursive: true, force: true })
  }
})

test('feishu.js 旁路：allowGroup=false 回溯跳过群聊 thread，desktop-only 与群会话零 fetch 拦截', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'feishu-scope-'))
  const origFetch = globalThis.fetch
  let fetchCalls = 0
  globalThis.fetch = async () => { fetchCalls++; throw new Error('must not call fetch') }
  try {
    mkdirSync(join(dir, 'feishu-plugin'), { recursive: true })
    writeFileSync(join(dir, 'feishu-plugin', 'state.json'), JSON.stringify({
      roots: {
        om_dm_1: 'th_dm',
        om_grp_2: 'th_grp',
      },
      sessionThreads: {
        'dsh-im-session-dm': ['th_dm'],
        'dsh-im-session-grp': ['th_grp'],
      },
      threads: {
        th_dm: { sessionId: 'dsh-im-session-dm', chatId: 'oc_dm', chat_type: 'p2p', createdAt: 100 },
        th_grp: { sessionId: 'dsh-im-session-grp', chatId: 'oc_grp', chat_type: 'group', createdAt: 200 },
      },
    }), 'utf8')

    const latestAll = findLatestUserThread(dir, { allowGroup: true })
    assert.equal(latestAll?.chatId, 'oc_grp')
    const latestDm = findLatestUserThread(dir, { allowGroup: false })
    assert.equal(latestDm?.chatId, 'oc_dm')
    assert.equal(latestDm?.isGroup, false)

    const deskBlocked = await trySendToFeishu({
      text: 'hi', sessionId: 'dsh-im-session-dm', appId: 'cli_x', appSecret: 'sec', dshHome: dir, targetScope: 'desktop-only',
    })
    assert.equal(deskBlocked.ok, false)
    assert.equal(deskBlocked.via, 'target-scope-blocked')

    const grpBlocked = await trySendToFeishu({
      text: 'hi', sessionId: 'dsh-im-session-grp', appId: 'cli_x', appSecret: 'sec', dshHome: dir, targetScope: 'no-group',
    })
    assert.equal(grpBlocked.ok, false)
    assert.equal(grpBlocked.via, 'target-scope-blocked')

    // P1-3: 显式 replyTo 指向群聊消息时同样须被 no-group / dm-only 拦截
    const replyBlocked = await trySendToFeishu({
      text: 'hi', replyTo: 'om_grp_2', appId: 'cli_x', appSecret: 'sec', dshHome: dir, targetScope: 'no-group',
    })
    assert.equal(replyBlocked.ok, false)
    assert.equal(replyBlocked.via, 'target-scope-blocked')
    assert.equal(fetchCalls, 0)
  } finally {
    globalThis.fetch = origFetch
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Config schema + client.js Tier 2 投递与静音设置：零新增 Hook、Tier 1 索引 0..7 保全与精确保存 ops', async () => {
  const parsed = Config({})
  assert.equal(unwrap(parsed.proactive.targetScope), 'no-group')
  for (const s of PROACTIVE_TARGET_SCOPES) {
    assert.equal(unwrap(Config({ proactive: { targetScope: s } }).proactive.targetScope), s)
  }
  assert.throws(() => Config({ proactive: { targetScope: 'public-only' } }))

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
    await import(`../lib/client.js?scope=${Date.now()}`)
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
          proactive: { targetScope: 'no-group', paused: false },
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
      const selects = []
      const buttons = []
      const walk = (n) => {
        if (!n || typeof n !== 'object') return
        if (Array.isArray(n)) { n.forEach(walk); return }
        if (typeof n.type === 'function') { walk(n.type({ ...(n.props ?? {}), children: n.children })); return }
        if (n.type === 'input' && n.props?.type === 'checkbox') checkboxes.push(n)
        if (n.type === 'select') selects.push(n)
        if (n.type === 'button') buttons.push(n)
        if (Array.isArray(n.children)) n.children.forEach(walk)
      }
      walk(root)
      return { checkboxes, selects, buttons }
    }

    const first = collect(renderTree())
    await new Promise((r) => setTimeout(r, 20))
    const totalHooks = hookIdx
    assert.equal(states[5] === null || Array.isArray(states[5]), true, 'states[5] 不得漂移')
    assert.equal(first.checkboxes.length >= 10, true, '应保留 Tier 1 8 个 + 事实记忆 1 个 + 新增静音 1 个')

    // Tier 1 第 7、8 项（索引 6、7）必须保持不变
    assert.equal(first.checkboxes[6].props.checked, false)
    assert.equal(first.checkboxes[7].props.checked, false)

    // 找到 Tier 2「投递范围」下拉（值为 'no-group'）与「暂时静音主动搭讪」复选框（最后一个）
    const scopeSelect = first.selects.find((s) => s.props.value === 'no-group')
    assert.ok(scopeSelect, 'Tier 2 应渲染投递范围下拉')
    scopeSelect.props.onChange({ target: { value: 'dm-only' } })
    const pauseBox = first.checkboxes[first.checkboxes.length - 1]
    pauseBox.props.onChange({ target: { checked: true } })

    const second = collect(renderTree())
    assert.equal(hookIdx, totalHooks, '重渲染 Hook 数量必须严格恒等')
    // P1-4: 外部 form.subscribe 通知到达时，dirty.proactive 必须阻止未保存草稿被覆盖
    if (typeof onFormChange === 'function') onFormChange()
    const afterExternal = collect(renderTree())
    assert.ok(afterExternal.selects.some((s) => s.props.value === 'dm-only'), '外部快照刷新不得覆盖未保存的 proactiveTargetScope')
    const saveBtn = afterExternal.buttons.find((b) => Array.isArray(b.children) && b.children.includes('保存搭讪投递设置'))
    assert.ok(saveBtn, '应渲染保存搭讪投递设置按钮')
    await saveBtn.props.onClick()
    assert.equal(mutations.length, 1)
    assert.deepEqual(mutations[0], [
      { op: 'set', path: ['proactive', 'targetScope'], value: 'dm-only' },
      { op: 'set', path: ['proactive', 'paused'], value: true },
    ])
  } finally {
    globalThis.window = prevWindow
  }
})
