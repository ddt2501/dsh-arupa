import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { resolvePaths } from '../lib/paths.js'
import { createLatentEngine } from '../lib/latent-engine.js'
import { dedupeAssertions } from '../lib/phases/normalize.js'
import { openMemoryStore, recallMemoriesDualTower } from '../lib/memory/core.js'
import { createArupaMcpCore } from '../lib/mcp/index.js'
import { createStaticTurnGate } from '../lib/ports/core.js'
import { writeRuntimeUiConfig } from '../lib/ui/index.js'
import { decide } from '../lib/proactive/decide.js'
import {
  commitProactiveSpeak,
  evaluateHeartbeatTick,
  getProactiveStatusView,
  writeProactiveState,
  readProactiveState,
} from '../lib/proactive/core.js'
import { arupaTurnStep } from '../lib/agy/index.js'

function cleanDirSafe(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch { /* Windows SQLite WAL handle release race */ }
}

function makeTempPersona(prefix = 'arupa-v313-') {
  const root = mkdtempSync(join(tmpdir(), prefix))
  mkdirSync(join(root, 'IDENTITY'), { recursive: true })
  mkdirSync(join(root, 'WIKI', '01-SELF'), { recursive: true })
  mkdirSync(join(root, 'WIKI', '02-BOND'), { recursive: true })
  mkdirSync(join(root, 'WIKI', '03-INSIGHTS'), { recursive: true })
  mkdirSync(join(root, 'RUNTIME', 'state'), { recursive: true })
  mkdirSync(join(root, 'RUNTIME', 'memory'), { recursive: true })
  writeFileSync(join(root, 'IDENTITY', 'CORE.md'), '# 核心设定\n沉静克制，客观记事。\n', 'utf8')
  const paths = resolvePaths({ dataRoot: root })
  return { root, paths }
}

test('v3.1.3 F-01: V3 WIKI/ 布局下潜态种子流形、执念孵化与断言去重不再因缺失 VAULT/ 失明', () => {
  const { root, paths } = makeTempPersona('arupa-v313-f01-')
  try {
    const bondFile = join(root, 'WIKI', '02-BOND', '海边慢跑约定.md')
    writeFileSync(bondFile, [
      '---',
      '主题: 海边慢跑与热美式约定',
      '断言:',
      '  - 周末清晨去海边栈道慢跑五公里并带热美式',
      '  - 周末清晨去海边栈道慢跑五公里并带热美式',
      '  - 降温时记得提醒围上灰色羊绒围巾',
      '---',
      '',
      '每次聊到海边栈道慢跑和灰色羊绒围巾都会多留意天气。',
    ].join('\n'), 'utf8')

    // 1) normalize.dedupeAssertions 兼容 V3 WIKI/ 三域
    const normRes = dedupeAssertions(paths)
    assert.equal(normRes.scanned, 1)
    assert.equal(normRes.removed, 1)

    // 2) 即便旧调用方误传不存在的 paths.vault，createLatentEngine 仍正确解析到 V3 WIKI/
    const engine = createLatentEngine({
      paths,
      vaultDir: paths.vault,
      getMode: () => 'active',
      isObsessionEnabled: () => true,
      enableEventLog: false,
    })
    assert.ok(engine.getSeedManifold().seedCount >= 2, 'V3 WIKI/ 下 seedCount 必须 > 0')

    writeFileSync(join(root, 'WIKI', '01-SELF', '技术格调.md'), [
      '---',
      '主题: 编译器与系统工程格调',
      '断言:',
      '  - 偏好零外部依赖确定性矩阵分解与环形缓冲区实现',
      '  - 拒绝过度抽象与黑盒魔法配置',
      '---',
      '专注底层系统性能与数学不变量。',
    ].join('\n'), 'utf8')
    engine.refreshVault({ force: true })
    engine.seedFromVaultIfInitial(Date.parse('2026-12-26T09:00:00+08:00'))

    // 3) 连续围绕 WIKI/02-BOND 种子推进快场，拉开与慢场 manasField 夹角触发执念孵化
    const t0 = Date.parse('2026-12-26T10:00:00+08:00')
    const baseTurns = [
      '先排查编译器矩阵分解与分布式锁死锁队列吞吐率',
      '继续压测内存分配器零拷贝环形缓冲区延迟抖动',
      '复核零外部依赖哈希表扩容负载因子与缓存行对齐',
      '把系统工程基准报告的尾延迟百分位曲线整理归档',
      '检查网络套接字背压流控窗口与帧边界状态机吞吐',
      '核验磁盘页缓存预读策略与顺序写吞吐带宽稳定性',
      '对了周末清晨去海边栈道慢跑五公里并带热美式，降温时记得提醒围上灰色羊绒围巾！',
    ]
    baseTurns.forEach((msg, k) => {
      engine.stepTurn(msg, { now: t0 + k * 60_000 })
    })
    assert.ok(engine.getSnapshot({ now: t0 + 7 * 60_000 }).illuminatedSeeds.length >= 1, 'WIKI/ 种子必须被点亮')
    const obs = engine.getObsession({ nowMs: t0 + 7 * 60_000 })
    assert.equal(obs.state, 'incubating', '点亮 WIKI/ 种子并形成快慢场张力后必须从 dormant 孵化进 incubating')
    assert.ok(obs.anchorCue.includes('海边栈道慢跑') || obs.anchorCue.includes('灰色羊绒围巾'))
  } finally {
    cleanDirSafe(root)
  }
})

test('v3.1.3 F-02: MCP recall_memory 真双塔零词面重叠召回、单次 Query 编码、Owner 命中强化与 128B ctx_sig 落盘', async () => {
  const { root, paths } = makeTempPersona('arupa-v313-f02-')
  try {
    await arupaTurnStep({
      paths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      userText: '最近晚上总在折腾新架构',
      conversationId: 'c1',
      stepIdx: 1,
      now: Date.parse('2026-12-26T11:00:00+08:00'),
    })

    const store = openMemoryStore(paths.memoryDb)
    let targetId = 0
    for (let i = 1; i <= 12; i++) {
      const isTarget = i === 11
      const id = store.insert({
        subject: '用户',
        predicate: isTarget ? '夜间作息' : `器材收藏_${i}`,
        object: isTarget ? '凌晨三点仍在改架构稿' : `备用镜头编号_${i}`,
        type: 'fact',
        quote: isTarget ? '经常凌晨三点还在改架构稿' : `镜头编号 ${i}`,
        source_ref: `conv:seed-${i}`,
        confidence: 0.35,
      })
      if (isTarget) targetId = id
    }
    for (let d = 0; d < 6; d++) store.decayBatch()
    store.close()

    let encodeContextCalls = 0
    let encodeTargetCalls = 0
    const mockJepa = {
      ready: async () => true,
      status: () => ({ installed: true, enabled: true, ready: true, degraded: false, mode: 'jepa-onnx', modelId: 'mock-e52' }),
      encodeContext: async (_hist, q) => {
        encodeContextCalls++
        return q.includes('睡不着') ? Float32Array.from([1, 0, 0, 0]) : Float32Array.from([0, 1, 0, 0])
      },
      encodeTarget: async (t) => {
        encodeTargetCalls++
        return t.includes('凌晨三点仍在改架构稿') ? Float32Array.from([0.96, 0.28, 0, 0]) : Float32Array.from([0.05, 0.99, 0, 0])
      },
      setEnabled: () => true,
      dispose: () => {},
    }

    const roCore = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'readonly', source: 'test' }),
      pragmaticEncoder: mockJepa,
    })
    const roRes = await roCore.callTool('recall_memory', { query: '今晚又睡不着心慌' })
    assert.equal(roRes.isError, undefined)
    assert.equal(encodeContextCalls, 1, '单次 recall_memory 只能对 query 执行 1 次 encodeContext')
    assert.ok(encodeTargetCalls >= 11, 'JEPA 必须覆盖 topK=8 之外的宽候选池')
    assert.ok(roRes.structuredContent.items.some((x) => x.id === targetId), '零词面重叠目标事实必须被 JEPA 双塔救回')
    roCore.dispose()

    const checkRoStore = openMemoryStore(paths.memoryDb, { readonly: true })
    assert.equal(checkRoStore.get(targetId).recall_count, 0, 'readonly 回合不得写库强化 recall_count')
    checkRoStore.close()

    const ownerCore = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      pragmaticEncoder: mockJepa,
    })
    const owRes = await ownerCore.callTool('recall_memory', { query: '今晚又睡不着心慌' })
    assert.ok(owRes.structuredContent.items.some((x) => x.id === targetId))

    const remRes = await ownerCore.callTool('memory_remember', {
      subject: '用户',
      predicate: '夜间饮品',
      object: '温牛奶',
      type: 'preference',
      quote: '睡前改喝温牛奶',
      source_ref: 'conv:mcp-1',
    })
    assert.equal(remRes.structuredContent.ok, true)
    const newFactId = remRes.structuredContent.id
    ownerCore.dispose()

    const verifyStore = openMemoryStore(paths.memoryDb, { readonly: true })
    assert.equal(verifyStore.get(targetId).recall_count, 1, 'owner 回合 recall_memory 必须将命中记忆 recall_count +1')
    const sig = verifyStore.getContextSig(newFactId)
    assert.ok(sig instanceof Uint8Array && sig.byteLength === 128, 'MCP memory_remember 在活跃潜态下必须落盘 128B ctx_sig')
    verifyStore.close()
  } finally {
    cleanDirSafe(root)
  }
})

test('v3.1.3 F-03 & F-08: NHPP 静默期时钟扣除、首次点火不吞 threshold-set、跨日 todayCount 归零与 AGY >128 事实检索', async () => {
  const { root, paths } = makeTempPersona('arupa-v313-f03-')
  try {
    const now = new Date('2026-12-26T15:00:00+08:00')
    const verdict = decide(
      {
        energy: 0.5,
        energyDate: '2026-12-26',
        todayCount: 0,
        unansweredCount: 0,
        paused: false,
        quietHours: { start: '23:00', end: '08:00' },
        minGapMs: 90 * 60_000,
        nextEligibleAt: null,
        lastUserMessageAt: '2026-12-26T10:00:00+08:00',
        lastProactiveAt: null,
        recentProactive: [],
      },
      { pipeline: 'three-layer', quietHours: { start: '23:00', end: '08:00' }, minGapMs: 90 * 60_000 },
      now,
      true,
      {
        pipeline: 'three-layer',
        impulseEngine: 'active',
        impulse: { ignited: true, cueMode: 'spontaneous' },
      },
    )
    assert.equal(verdict.shouldSpeak, true, 'NHPP 已点火且 nextEligibleAt 为空时不得被 threshold-set 吞没')

    const nightMs = Date.parse('2026-12-26T02:00:00+08:00')
    const morningMs = Date.parse('2026-12-26T08:10:00+08:00')
    writeProactiveState(paths, {
      energyDate: '2026-12-25',
      todayCount: 2,
      unansweredCount: 0,
      paused: false,
      quietHours: { start: '23:00', end: '08:00' },
      crossHost: {
        nhppClock: { lastEvalMs: Date.parse('2026-12-25T22:50:00+08:00'), rollbackStreak: 0 },
        lastTurnStartMs: Date.parse('2026-12-25T20:00:00+08:00'),
        lastTurnStopMs: Date.parse('2026-12-25T20:01:00+08:00'),
      },
    })

    const statusBefore = getProactiveStatusView(paths, { nowMs: morningMs })
    assert.equal(statusBefore.todayCount, 0, '跨日未触发 decide 前 getProactiveStatusView 也必须将昨日 todayCount 视作 0')

    const qTick = evaluateHeartbeatTick(paths, { nowMs: nightMs })
    assert.equal(qTick.reason, 'quiet-hours')
    assert.equal(readProactiveState(paths).crossHost.nhppClock.lastEvalMs, nightMs, '静默期轮询必须推进 nhppClock.lastEvalMs')

    const forced = evaluateHeartbeatTick(paths, { nowMs: morningMs, force: true, forceAction: 'proactive_speak' })
    const committed = commitProactiveSpeak(paths, {
      triggerId: forced.triggerId,
      draftText: '早安，昨晚睡得还好吗？',
      nowMs: morningMs,
      uiConfig: { proactive: { enabled: true, maxPerDay: 2 } },
    })
    assert.equal(committed.approved, true, '昨日满额 todayCount=2 不得误拦今日首次主动开口')
    assert.equal(readProactiveState(paths).todayCount, 1)

    const store = openMemoryStore(paths.memoryDb)
    for (let i = 1; i <= 140; i++) {
      store.insert({
        subject: '用户',
        predicate: i === 138 ? '专属暗号' : `普通条目_${i}`,
        object: i === 138 ? '星炬北极星胶片' : `普通内容_${i}`,
        type: 'fact',
        quote: i === 138 ? '我们的暗号是星炬北极星胶片' : `条目 ${i}`,
        source_ref: `conv:bulk-${i}`,
        confidence: 0.9,
      })
    }
    store.close()

    const stepRes = await arupaTurnStep({
      paths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      userText: '你还记得星炬北极星胶片这个专属暗号吗',
      conversationId: 'c-bulk',
      stepIdx: 1,
      now: morningMs + 120_000,
    })
    assert.equal(stepRes.ok, true)
    assert.ok(stepRes.turnCount >= 1)
  } finally {
    cleanDirSafe(root)
  }
})

test('v3.1.3 P1/P2 护栏：>64 事实下 JEPA 宽池不驱逐词面精确命中、MCP shadow 模式不启用 M3 改写、quiet-hours 复用墙钟回退保护', async () => {
  const { root, paths } = makeTempPersona('arupa-v313-polish-')
  try {
    // 1) >64 fresh pinned non-matching facts + 1 decayed exact-lexical-match fact
    const store = openMemoryStore(paths.memoryDb)
    const oldMs = Date.parse('2026-01-01T00:00:00Z')
    const nowMs = Date.parse('2026-12-26T12:00:00Z')
    const targetId = store.insert({
      subject: '用户',
      predicate: '秘密口令',
      object: '翡翠灯塔',
      type: 'fact',
      pinned: false,
      quote: '我的秘密口令是翡翠灯塔',
      source_ref: 'conv:old-secret',
      confidence: 0.35,
    }, oldMs)
    for (let d = 0; d < 6; d++) store.decayBatch(oldMs + (d + 1) * 7 * 86_400_000)

    for (let i = 1; i <= 70; i++) {
      store.insert({
        subject: '用户',
        predicate: `常规记录_${i}`,
        object: `日常杂项_${i}`,
        type: 'fact',
        pinned: true,
        quote: `日常记录 ${i}`,
        source_ref: `conv:fresh-${i}`,
        confidence: 0.95,
      }, nowMs)
    }
    const freshLexId = store.insert({
      subject: '用户',
      predicate: '今日备忘',
      object: '白鹤灯塔',
      type: 'fact',
      pinned: true,
      quote: '今天想去白鹤灯塔',
      source_ref: 'conv:fresh-lex',
      confidence: 0.95,
    }, nowMs)

    const mockEnc = {
      ready: async () => true,
      status: () => ({ installed: true, enabled: true, ready: true, degraded: false, mode: 'jepa-onnx' }),
      encodeContext: async () => Float32Array.from([1, 0]),
      encodeTarget: async (t) => (t.includes('翡翠灯塔') ? Float32Array.from([0.9, 0.43]) : Float32Array.from([0.05, 0.99])),
    }
    const res = await recallMemoriesDualTower(store, '翡翠灯塔', {
      dualTowerPoolSize: 64,
      now: nowMs,
      pragmaticEncoder: mockEnc,
      reinforceHits: false,
    })
    store.close()
    assert.ok(res.hits.some((h) => h.id === targetId && h.object === '翡翠灯塔'), '开启 JEPA 双塔后不得因 64 截断丢失已衰落的词面精确命中')

    // 2) MCP recall_memory in shadow mode must not enable M3 retriever mutation
    writeRuntimeUiConfig(paths, { latent: { mode: 'shadow' } })
    const shadowCore = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'readonly', source: 'test' }),
    })
    const shadowRes = await shadowCore.callTool('recall_memory', { query: '白鹤灯塔' })
    assert.equal(shadowRes.isError, undefined)
    assert.ok(shadowRes.structuredContent.items.some((x) => x.id === freshLexId))
    shadowCore.dispose()

    // 3) quiet-hours backwards clock reuses computeElapsedNhppDtHours rollback guard
    const nightEval = Date.parse('2026-12-26T03:00:00+08:00')
    const backMs = Date.parse('2026-12-26T02:00:00+08:00')
    writeProactiveState(paths, {
      paused: false,
      quietHours: { start: '23:00', end: '08:00' },
      crossHost: {
        nhppClock: { lastEvalMs: nightEval, rollbackStreak: 0 },
        lastTurnStartMs: Date.parse('2026-12-25T20:00:00+08:00'),
        lastTurnStopMs: Date.parse('2026-12-25T20:01:00+08:00'),
      },
    })
    const backTick = evaluateHeartbeatTick(paths, { nowMs: backMs })
    assert.equal(backTick.reason, 'quiet-hours')
    const afterClock = readProactiveState(paths).crossHost.nhppClock
    assert.equal(afterClock.lastEvalMs, nightEval, 'quiet-hours 单次时钟回退不得覆盖更大 lastEvalMs')
    assert.equal(afterClock.rollbackStreak, 1, 'quiet-hours 时钟回退应累计 rollbackStreak')
  } finally {
    cleanDirSafe(root)
  }
})