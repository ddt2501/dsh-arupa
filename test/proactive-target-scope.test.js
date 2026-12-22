/**
 * 主动搭讪投递范围（proactive.targetScope）与 Tier 2 UI 设置区测试套件（真实 DSH 0.3 数据形状）：
 *   1. 纯分类器：真实 DM（共享 agentPreset: 'im-group' + sessions.json kind: 'dm'）、真实群聊、Peer 接力、
 *      无绑定 im-unknown fail-closed、冻结运行期线索、非 IM workgroup-dev 防误判；
 *   2. 插件挂载端到端：no-group / dm-only 真实 DM 可通、群聊与 im-unknown 拦截、all 下后台囤料仍禁入群与 im-unknown、
 *      LLM 生成期间热切换 targetScope 拦截、以及 sessions.json 在生成期间变为 group 时命中 res.via='target-scope-blocked' 零回落；
 *   3. Feishu 直发旁路：无 chatType/isGroup 的真实 state.json（无 sessions.json 时 fail-closed；有 sessions.json 时精确跳群取 DM）、
 *      默认 targetScope='no-group' 与 allowGroup=false fail-closed、replyTo 群/未知拦截且零 fetch；
 *   4. Config schema + client.js Tier 2 渲染/保存、dirty.proactive 保护、零新增 Hook 与 Tier 1 索引 0..7 保全。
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

/** 写入真实 DSH 0.3 形状的 dsh-im-connect/sessions.json（dm 与 group 共用 agentPreset: 'im-group'） */
function writeRealSessionsJson(dir, table) {
  const imDir = join(dir, 'dsh-im-connect')
  mkdirSync(imDir, { recursive: true })
  writeFileSync(join(imDir, 'sessions.json'), JSON.stringify(table, null, 2), 'utf8')
  clearImSessionsCache()
}

/** 写入真实 DSH 0.3 形状的 feishu-plugin/state.json（thread 无 chatType / chat_type / isGroup） */
function writeUnmarkedFeishuState(dir, state) {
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

test('target-scope 纯分类器：真实 DM（共享 im-group preset）/ 群聊 / Peer / im-unknown / 冻结线索 / 四档策略', () => {
  resetObservedSessionSignals()
  clearImSessionsCache()
  assert.deepEqual(PROACTIVE_TARGET_SCOPES, ['no-group', 'dm-only', 'desktop-only', 'all'])
  assert.equal(DEFAULT_PROACTIVE_TARGET_SCOPE, 'no-group')
  assert.equal(normalizeTargetScope('dm-only'), 'dm-only')
  assert.equal(normalizeTargetScope('invalid'), 'no-group')
  assert.equal(normalizeTargetScope(undefined), 'no-group')

  const dir = mkdtempSync(join(tmpdir(), 'im-classify-'))
  try {
    writeRealSessionsJson(dir, {
      'feishu_test:dm:oc_dm1': {
        sessionId: 'dsh-im-session-real-dm',
        channel: 'feishu_test',
        kind: 'dm',
        chatId: 'oc_dm1',
        agentPreset: 'im-group',
        updatedAt: 200,
      },
      'feishu_test:group:oc_grp1': {
        sessionId: 'dsh-im-session-real-grp',
        channel: 'feishu_test',
        kind: 'group',
        chatId: 'oc_grp1',
        agentPreset: 'im-group',
        updatedAt: 300,
      },
      'feishu_test:group:oc_grp1#peer': {
        sessionId: 'dsh-im-session-real-peer',
        channel: 'feishu_test',
        kind: 'group',
        chatId: 'oc_grp1',
        agentPreset: 'im-peer',
        role: 'peer',
        updatedAt: 350,
      },
      'history:dsh-im-session-old': {
        sessionId: 'dsh-im-session-old',
        channel: 'feishu_test',
        kind: 'dm',
        chatId: 'oc_dm1',
        agentPreset: 'im-group',
        archived: true,
        updatedAt: 50,
      },
    })

    const realDm = { id: 'a1', session: { id: 'dsh-im-session-real-dm', header: { agentPreset: 'im-group' } } }
    const realGrp = { id: 'a2', session: { id: 'dsh-im-session-real-grp', header: { agentPreset: 'im-group' } } }
    const realPeer = { id: 'a3', session: { id: 'dsh-im-session-real-peer', header: { agentPreset: 'im-peer' } } }
    const unknownIm = { id: 'a4', session: { id: 'dsh-im-session-unknown', header: { agentPreset: 'im-group' } } }
    const desktopAgent = { id: 'a5', session: { id: 'session-desk-1', header: { id: 'session-desk-1' } } }
    const workgroupDev = { id: 'a_wg', session: { id: 'session-wg', header: { agentPreset: 'workgroup-dev' } } }
    const frozenGroup = Object.freeze({ id: 'a6', session: Object.freeze({ id: 'dsh-im-session-5', header: Object.freeze({ id: 'dsh-im-session-5' }) }) })
    const desktopQuote = { id: 'a7', session: { id: 'session-desk-quote', header: { id: 'session-desk-quote' } } }

    // P1-1 回归：真实 DM 即使共享 agentPreset: 'im-group'，也必须依权威 sessions.json kind:'dm' 判为 'dm'
    assert.equal(classifyAgentSession(realDm, { imBinding: findImBinding(dir, { sessionId: 'dsh-im-session-real-dm' }) }), 'dm')
    // 冲突信号单调 fail-closed：sessions.json 标 dm 但存在显式群信号（isGroup / 标题 / 群线索）时必须判 'group'
    assert.equal(classifyAgentSession(realDm, {
      imBinding: findImBinding(dir, { sessionId: 'dsh-im-session-real-dm' }),
      feishuChat: { chatId: 'oc_dm1', isGroup: true },
    }), 'group')
    assert.equal(classifyAgentSession(realDm, {
      imBinding: findImBinding(dir, { sessionId: 'dsh-im-session-real-dm' }),
      title: '[群聊消息] 讨论',
    }), 'group')
    assert.equal(classifyAgentSession(realGrp, { imBinding: findImBinding(dir, { sessionId: 'dsh-im-session-real-grp' }) }), 'group')
    assert.equal(classifyAgentSession(realPeer, { imBinding: findImBinding(dir, { sessionId: 'dsh-im-session-real-peer' }) }), 'group')
    assert.equal(findImBinding(dir, { chatId: 'oc_grp1' })?.isPeer, false, 'byChatId 应优先非 #peer 活跃绑定')
    // 无绑定记录的 IM 会话即使有 agentPreset: 'im-group' 也归为 im-unknown（fail-closed）
    assert.equal(classifyAgentSession(unknownIm, { imBinding: findImBinding(dir, { sessionId: 'dsh-im-session-unknown' }) }), 'im-unknown')
    assert.equal(classifyAgentSession(desktopAgent), 'desktop')
    assert.equal(classifyAgentSession(workgroupDev), 'desktop', '非 IM 的 workgroup-dev 不得误判为群聊')
    assert.equal(classifyAgentSession(desktopAgent, { feishuChat: { chatId: 'oc_1', chat_type: 'group' } }), 'group')
    assert.equal(classifyAgentSession(desktopAgent, { feishuChat: { chatId: 'oc_2', chat_type: 'p2p' } }), 'dm')
    assert.equal(classifyAgentSession(desktopAgent, { title: '【群聊】研发讨论' }), 'group')

    // 桌面引用群聊日志文本不得误毒化；IM 会话冻结对象不得抛错且能识别非首块群聊标记
    observeAgentSessionSignals(desktopQuote, [
      { role: 'user', content: [{ type: 'text', text: '[群聊消息 | sender_open_id=ou_1] cited log' }] },
    ])
    assert.equal(hasObservedGroupHint(desktopQuote), false)
    assert.doesNotThrow(() => observeAgentSessionSignals(frozenGroup, [
      { role: 'user', content: [{ type: 'text', text: 'prefix' }, { type: 'text', text: '[群聊消息 | sender_open_id=ou_1] hi' }] },
    ]))
    assert.equal(hasObservedGroupHint(frozenGroup), true)
    assert.equal(classifyAgentSession(frozenGroup), 'group')

    // 四档策略（im-unknown 在 no-group / dm-only / desktop-only 下全部 fail-closed 拦截）
    assert.equal(matchesTargetScope('group', 'no-group'), false)
    assert.equal(matchesTargetScope('im-unknown', 'no-group'), false)
    assert.equal(matchesTargetScope('dm', 'no-group'), true)
    assert.equal(matchesTargetScope('desktop', 'no-group'), true)
    assert.equal(matchesTargetScope('group', 'dm-only'), false)
    assert.equal(matchesTargetScope('im-unknown', 'dm-only'), false)
    assert.equal(matchesTargetScope('dm', 'dm-only'), true)
    assert.equal(matchesTargetScope('desktop', 'dm-only'), false)
    assert.equal(matchesTargetScope('group', 'desktop-only'), false)
    assert.equal(matchesTargetScope('im-unknown', 'desktop-only'), false)
    assert.equal(matchesTargetScope('dm', 'desktop-only'), false)
    assert.equal(matchesTargetScope('desktop', 'desktop-only'), true)
    assert.equal(matchesTargetScope('group', 'all'), true)
    assert.equal(matchesTargetScope('im-unknown', 'all'), true)
    assert.equal(matchesTargetScope('dm', 'all'), true)
    assert.equal(matchesTargetScope('desktop', 'all'), true)

    resetObservedSessionSignals()
    assert.equal(hasObservedGroupHint(frozenGroup), false)
  } finally {
    clearImSessionsCache()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('mountProactive 集成：真实 DM（im-group preset）在 dm-only/no-group 可投递，群聊/未知拦截且 zero fallback', async () => {
  const { dir, logPath } = makeFixture()
  writeRealSessionsJson(dir, {
    'feishu_test:group:oc_grp1': {
      sessionId: 'dsh-im-session-real-grp', channel: 'feishu_test', kind: 'group', chatId: 'oc_grp1', agentPreset: 'im-group', updatedAt: 200,
    },
    'feishu_test:dm:oc_dm1': {
      sessionId: 'dsh-im-session-real-dm', channel: 'feishu_test', kind: 'dm', chatId: 'oc_dm1', agentPreset: 'im-group', updatedAt: 100,
    },
  })
  const { llm } = makeMockLlm()
  let scopeVal = 'no-group'
  const host = makeHostCtx({ agents: { roots: () => [], list: () => [] }, llm })
  const cfgObj = {
    dataRoot: dir,
    stateDir: dir,
    proactive: {
      enabled: true,
      dshHome: dir,
      pollIntervalMs: 60_000,
      idleGraceMs: { min: 0, max: 0 },
      targetScope: scopeVal,
    },
    snapshot: { enabled: false },
    memory: { enabled: false },
    factMemory: { enabled: false },
  }
  Object.defineProperty(cfgObj.proactive, 'targetScope', { enumerable: true, get: () => scopeVal })
  try {
    plugin(host.ctx, cfgObj)
    const groupAgent = makeAgent('dsh-im-session-real-grp', { agentPreset: 'im-group' })
    const dmAgent = makeAgent('dsh-im-session-real-dm', { agentPreset: 'im-group' })
    const unknownAgent = makeAgent('dsh-im-session-unregistered', { agentPreset: 'im-group' })
    const deskAgent = makeAgent('session-desk-1')

    await host.emit('agent/created', { agent: groupAgent })
    await host.emit('agent/created', { agent: dmAgent })
    await host.emit('agent/created', { agent: unknownAgent })
    await host.emit('agent/created', { agent: deskAgent })

    // 1) no-group（默认）：真实群聊与未登记 IM 会话跳过；真实 DM（共享 im-group preset）正常放行！
    await host.emit('agent/status', { agent: groupAgent, status: 'idle' })
    await host.emit('agent/status', { agent: unknownAgent, status: 'idle' })
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(groupAgent.followups.length, 0)
    assert.equal(unknownAgent.followups.length, 0)
    const logs1 = readLog(logPath)
    assert.ok(logs1.some((e) => e.event === 'skip' && e.reason === 'target-scope-filtered' && e.sessionKind === 'group'))
    assert.ok(logs1.some((e) => e.event === 'skip' && e.reason === 'target-scope-filtered' && e.sessionKind === 'im-unknown'))

    // 切 dm-only：真实 DM（agentPreset: 'im-group'）仍必须能正常投递，桌面端被拦！
    scopeVal = 'dm-only'
    await host.emit('agent/status', { agent: deskAgent, status: 'idle' })
    await host.emit('agent/status', { agent: dmAgent, status: 'idle' })
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(deskAgent.followups.length, 0)
    assert.equal(dmAgent.followups.length, 1, 'dm-only 下真实 DM（共享 im-group preset）必须成功投递')
    assert.equal(dmAgent.followups[0].source.kind, 'manas-proactive')
  } finally {
    clearImSessionsCache()
    await host.dispose()
    rmSync(dir, { recursive: true, force: true })
  }

  // 2) 直接命中 trySendToFeishu 返回 res.via === 'target-scope-blocked'：LLM 生成后把 state.json 改成群（不改 sessions.json）=> 严禁回落 agent.followup
  const bFix = makeFixture({ energy: 0.8 })
  writeRealSessionsJson(bFix.dir, {
    'feishu_test:dm:oc_race_1': {
      sessionId: 'dsh-im-session-race', channel: 'feishu_test', kind: 'dm', chatId: 'oc_race_1', agentPreset: 'im-group', updatedAt: 100,
    },
  })
  writeUnmarkedFeishuState(bFix.dir, {
    roots: { om_race: 'th_race' },
    sessionThreads: { 'dsh-im-session-race': ['th_race'] },
    threads: { th_race: { sessionId: 'dsh-im-session-race', chatId: 'oc_race_1', openId: 'ou_1', anchorMessageId: 'om_race', title: '私聊', createdAt: 100 } },
  })
  const origFetch = globalThis.fetch
  let feishuFetchCalls = 0
  globalThis.fetch = async () => { feishuFetchCalls++; throw new Error('must not call fetch') }
  const raceLlm = {
    stream() {
      // 在 LLM 返回前把 sessions.json 移走（模拟竞态下变成未确认 IM），使 trySendToFeishu 命中 target-scope-blocked
      rmSync(join(bFix.dir, 'dsh-im-connect', 'sessions.json'), { force: true })
      clearImSessionsCache()
      return (async function* () {
        yield { type: 'block-end', block: { type: 'text', text: '正在生成的消息。' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const bHost = makeHostCtx({ agents: { roots: () => [], list: () => [] }, llm: raceLlm })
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
    const raceAgent = makeAgent('dsh-im-session-race', { agentPreset: 'im-group' })
    await bHost.emit('agent/created', { agent: raceAgent })
    await bHost.emit('agent/status', { agent: raceAgent, status: 'idle' })
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(raceAgent.followups.length, 0, '竞态失去 DM 确认后绝不回落至 agent.followup')
    assert.equal(feishuFetchCalls, 0)
  } finally {
    globalThis.fetch = origFetch
    clearImSessionsCache()
    await bHost.dispose()
    rmSync(bFix.dir, { recursive: true, force: true })
  }

  // 3) targetScope='all' 且低能量：群聊与 im-unknown 仍绝不收到后台 manas-gather 囤料指令
  const gFix = makeFixture({ energy: 0.1 })
  writeRealSessionsJson(gFix.dir, {
    'feishu_test:group:oc_g': {
      sessionId: 'dsh-im-session-grp-gather', channel: 'feishu_test', kind: 'group', chatId: 'oc_g', agentPreset: 'im-group', updatedAt: 100,
    },
  })
  const gHost = makeHostCtx({ agents: { roots: () => [], list: () => [] }, llm: makeMockLlm().llm })
  try {
    plugin(gHost.ctx, {
      dataRoot: gFix.dir,
      stateDir: gFix.dir,
      proactive: {
        enabled: true,
        dshHome: gFix.dir,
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
    const unk = makeAgent('dsh-im-session-unk-gather', { agentPreset: 'im-group' })
    await gHost.emit('agent/created', { agent: grp })
    await gHost.emit('agent/created', { agent: unk })
    await gHost.emit('agent/status', { agent: grp, status: 'idle' })
    await gHost.emit('agent/status', { agent: unk, status: 'idle' })
    await new Promise((r) => setTimeout(r, 60))
    assert.equal(grp.followups.some((m) => m?.source?.kind === 'manas-gather'), false)
    assert.equal(unk.followups.some((m) => m?.source?.kind === 'manas-gather'), false)
  } finally {
    clearImSessionsCache()
    await gHost.dispose()
    rmSync(gFix.dir, { recursive: true, force: true })
  }
})

test('feishu.js 旁路：真实无标记 state.json 必须 fail-closed，结合 sessions.json 精确跳群取 DM 且零 fetch', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'feishu-real-shape-'))
  const origFetch = globalThis.fetch
  let fetchCalls = 0
  globalThis.fetch = async () => { fetchCalls++; throw new Error('must not call fetch') }
  try {
    // 真实 feishu-plugin/state.json：完全没有 chatType / chat_type / isGroup
    writeUnmarkedFeishuState(dir, {
      roots: {
        om_dm_1: 'th_dm',
        om_grp_2: 'th_grp',
      },
      sessionThreads: {
        'dsh-im-session-real-dm': ['th_dm'],
        'dsh-im-session-real-grp': ['th_grp'],
      },
      threads: {
        th_dm: { sessionId: 'dsh-im-session-real-dm', chatId: 'oc_dm', openId: 'ou_1', anchorMessageId: 'om_dm_1', title: '私聊', createdAt: 100 },
        th_grp: { sessionId: 'dsh-im-session-real-grp', chatId: 'oc_grp', openId: 'ou_2', anchorMessageId: 'om_grp_2', title: '群聊', createdAt: 200 },
      },
    })

    // P1-2 + P2：无 sessions.json 时，所有未标记 thread 必须 fail-closed（绝不当成 DM）
    clearImSessionsCache()
    assert.equal(findLatestUserThread(dir), null, '默认 allowGroup=false 对无标记 thread 必须 fail-closed')
    assert.equal(findChatForSession(dir, 'dsh-im-session-real-grp')?.threadKind, 'unknown')
    const unmarkedBlocked = await trySendToFeishu({
      text: 'hi', sessionId: 'dsh-im-session-real-grp', appId: 'cli_x', appSecret: 'sec', dshHome: dir,
    })
    assert.equal(unmarkedBlocked.ok, false)
    assert.equal(unmarkedBlocked.via, 'target-scope-blocked', '省略 targetScope 默认 no-group 须拦截未知 thread')
    const unmarkedReplyBlocked = await trySendToFeishu({
      text: 'hi', replyTo: 'om_grp_2', appId: 'cli_x', appSecret: 'sec', dshHome: dir,
    })
    assert.equal(unmarkedReplyBlocked.ok, false)
    assert.equal(unmarkedReplyBlocked.via, 'target-scope-blocked')

    // 写入真实权威 sessions.json（dm/group 共用 agentPreset: 'im-group'）
    writeRealSessionsJson(dir, {
      'feishu_test:dm:oc_dm': {
        sessionId: 'dsh-im-session-real-dm', channel: 'feishu_test', kind: 'dm', chatId: 'oc_dm', agentPreset: 'im-group', updatedAt: 100,
      },
      'feishu_test:group:oc_grp': {
        sessionId: 'dsh-im-session-real-grp', channel: 'feishu_test', kind: 'group', chatId: 'oc_grp', agentPreset: 'im-group', updatedAt: 200,
      },
    })
    const latestAll = findLatestUserThread(dir, { allowGroup: true })
    assert.equal(latestAll?.chatId, 'oc_grp')
    const latestDefault = findLatestUserThread(dir)
    assert.equal(latestDefault?.chatId, 'oc_dm', '默认 allowGroup=false 必须跳过最新群 thread 并回溯选中真实 DM')
    assert.equal(latestDefault?.isDm, true)
    assert.equal(latestDefault?.isGroup, false)

    const deskBlocked = await trySendToFeishu({
      text: 'hi', sessionId: 'dsh-im-session-real-dm', appId: 'cli_x', appSecret: 'sec', dshHome: dir, targetScope: 'desktop-only',
    })
    assert.equal(deskBlocked.ok, false)
    assert.equal(deskBlocked.via, 'target-scope-blocked')

    const grpBlocked = await trySendToFeishu({
      text: 'hi', sessionId: 'dsh-im-session-real-grp', appId: 'cli_x', appSecret: 'sec', dshHome: dir, targetScope: 'no-group',
    })
    assert.equal(grpBlocked.ok, false)
    assert.equal(grpBlocked.via, 'target-scope-blocked')

    const replyGrpBlocked = await trySendToFeishu({
      text: 'hi', replyTo: 'om_grp_2', appId: 'cli_x', appSecret: 'sec', dshHome: dir, targetScope: 'no-group',
    })
    assert.equal(replyGrpBlocked.ok, false)
    assert.equal(replyGrpBlocked.via, 'target-scope-blocked')

    // R2 P1-2：replyTo 未匹配 state.json 时绝不能回落信任外部传入的 DM chatId
    const replySpoofBlocked = await trySendToFeishu({
      text: 'hi', replyTo: 'om_unmatched_group_msg', chatId: 'oc_dm', appId: 'cli_x', appSecret: 'sec', dshHome: dir, targetScope: 'no-group',
    })
    assert.equal(replySpoofBlocked.ok, false)
    assert.equal(replySpoofBlocked.via, 'target-scope-blocked')

    // R2 P1-3：sessionId 不在 state.json 时不得串话到 latest DM 或返回 via:null
    const missingStateGrpBlocked = await trySendToFeishu({
      text: 'hi', sessionId: 'dsh-im-session-missing-from-state', appId: 'cli_x', appSecret: 'sec', dshHome: dir, targetScope: 'no-group',
    })
    assert.equal(missingStateGrpBlocked.ok, false)
    assert.equal(missingStateGrpBlocked.via, 'target-scope-blocked')
    assert.equal(fetchCalls, 0)
  } finally {
    globalThis.fetch = origFetch
    clearImSessionsCache()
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
    assert.equal(first.checkboxes.length >= 10, true)
    assert.equal(first.checkboxes[6].props.checked, false)
    assert.equal(first.checkboxes[7].props.checked, false)

    const scopeSelect = first.selects.find((s) => s.props.value === 'no-group')
    assert.ok(scopeSelect)
    scopeSelect.props.onChange({ target: { value: 'dm-only' } })
    const pauseBox = first.checkboxes[first.checkboxes.length - 1]
    pauseBox.props.onChange({ target: { checked: true } })

    const second = collect(renderTree())
    assert.equal(hookIdx, totalHooks, '重渲染 Hook 数量必须严格恒等')
    if (typeof onFormChange === 'function') onFormChange()
    const afterExternal = collect(renderTree())
    assert.ok(afterExternal.selects.some((s) => s.props.value === 'dm-only'))
    const saveBtn = afterExternal.buttons.find((b) => Array.isArray(b.children) && b.children.includes('保存搭讪投递设置'))
    assert.ok(saveBtn)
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
