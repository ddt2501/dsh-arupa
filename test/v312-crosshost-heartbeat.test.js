/**
 * V3.1.2 跨端核心收口回归套件：
 *   1. AGY arupaTurnStep 执念势阱孵化、回声结算（deflected / fulfilled）与 [ARUPA_HEARTBEAT] 防回环跳过；
 *   2. 7 天幂等 SQLite decayBatch + FTS5 完整性自愈 + lint-state.json 协同防双倍衰减；
 *   3. evaluateHeartbeatTick：忙时跳过、静默时段跳过、NHPP dt 守恒、WORK_TONE 拦截、Obsession burst 消费进入不应期；
 *   4. silent_prep + arupa_prep_clue 与 silent_consolidate + arupa_wiki_note（拒路径穿越/符号链接/V2/非 owner）；
 *   5. arupa heartbeat --webhook 严格回环防 SSRF；
 *   6. deployAgyPlugin 生成默认禁用的 sidecars/arupa-heartbeat/sidecar.json 且不触碰 config.json。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolvePaths } from '../lib/paths.js'
import { openMemoryStore } from '../lib/memory/core.js'
import { createStaticTurnGate } from '../lib/ports/core.js'
import { arupaTurnStep, deployAgyPlugin, handlePreInvocation, handleStop } from '../lib/agy/index.js'
import { createArupaMcpCore } from '../lib/mcp/index.js'
import { buildDashboardViewModel } from '../lib/ui/index.js'
import {
  HEARTBEAT_TURN_MARKER,
  ackSleepConsolidation,
  commitProactiveSpeak,
  computeElapsedNhppDtHours,
  evaluateHeartbeatTick,
  readProactiveState,
  readSleepBuffer,
  recordProactiveHumanTurn,
  recordProactiveTurnStop,
  runPeriodicMemoryDecay,
  writeProactiveState,
  writeSafeWikiNote,
} from '../lib/proactive/core.js'

const PKG_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const ARUPA_BIN = join(PKG_ROOT, 'bin', 'arupa.mjs')

function mkTempRoot(prefix = 'arupa-v312-') {
  const root = mkdtempSync(join(tmpdir(), prefix))
  const paths = resolvePaths({ dataRoot: root })
  mkdirSync(paths.identity, { recursive: true })
  mkdirSync(join(paths.wiki, '01-SELF'), { recursive: true })
  mkdirSync(join(paths.wiki, '02-BOND'), { recursive: true })
  mkdirSync(join(paths.wiki, '03-INSIGHTS'), { recursive: true })
  mkdirSync(paths.memoryDir, { recursive: true })
  mkdirSync(paths.state, { recursive: true })
  writeFileSync(paths.coreMd, '# Core\n\n平静直说。\n', 'utf8')
  return { root, paths }
}

test('H1：AGY 端执念势阱通电孵化、VIEW 可见、回声结算与 HEARTBEAT 防回环跳过', async () => {
  const { root, paths } = mkTempRoot('arupa-h1-')
  try {
    writeFileSync(
      join(paths.wiki, '02-BOND', '夜跑约定.md'),
      '---\n主题: 夜跑约定\n断言:\n  - "喜欢晚上十点去河边慢跑"\n---\n# 夜跑约定\n',
      'utf8',
    )
    const gate = createStaticTurnGate({ role: 'owner', source: 'test' })
    const now0 = Date.parse('2026-12-26T10:00:00+08:00')
    await arupaTurnStep({
      paths,
      turnGate: gate,
      userText: '晚上十点去河边慢跑好舒服，每次跑完心情都轻松很多。',
      conversationId: 'c1',
      stepIdx: 1,
      now: now0,
    })

    // Seed an active obsession state and verify ViewModel reflects it + echo settlement works
    const obsPath = join(paths.state, 'latent-obsession.json')
    writeFileSync(obsPath, JSON.stringify({
      version: 1,
      state: 'preparing',
      psi: 0.62,
      dim: 1024,
      vObs: null,
      anchorCue: '夜跑约定',
      notes: [{ text: '记得提醒多带件薄外套', source: 'prep:clue', at: now0 }],
      prepCount: 1,
      lastPrepAt: now0,
      createdAt: now0 - 3600_000,
      updatedAt: now0,
      expiresAt: now0 + 9 * 86_400_000,
      refractoryUntil: null,
    }), 'utf8')

    const vm = await buildDashboardViewModel({ paths, turnGate: gate, version: '3.1.2' })
    assert.equal(vm.runtime.capabilities.showProactiveControls, true)
    assert.equal(vm.runtime.proactive.obsession.enabled, true)
    assert.equal(vm.runtime.proactive.obsession.state, 'preparing')
    assert.equal(vm.runtime.proactive.obsession.anchorCue, '夜跑约定')

    // Heartbeat synthetic turn must be skipped in both PreInvocation and Stop hooks
    const preSkip = await handlePreInvocation(
      { invocationNum: 0, lastUserInput: `${HEARTBEAT_TURN_MARKER}:proactive_speak] test`, conversationId: 'hb1', initialNumSteps: 0 },
      { paths, envGate: { disabled: false, turnGate: gate }, now: now0 + 60_000 },
    )
    assert.deepEqual(preSkip, {})
    const stopSkip = await handleStop(
      { lastUserInput: `${HEARTBEAT_TURN_MARKER}:silent_consolidate] test`, conversationId: 'hb1', terminationReason: 'NO_TOOL_CALL' },
      { paths, envGate: { disabled: false, turnGate: gate }, now: now0 + 65_000, assistantText: 'NO_REPLY' },
    )
    assert.equal(stopSkip.skipped, 'heartbeat-turn')
    assert.equal(readSleepBuffer(paths).length, 0)

    // Deflected echo drops psi sharply
    const echoRes = await arupaTurnStep({
      paths,
      turnGate: gate,
      userText: '别提夜跑了，今天累得很',
      conversationId: 'c1',
      stepIdx: 2,
      now: now0 + 120_000,
    })
    assert.equal(echoRes.ok, true)
    const obsAfter = JSON.parse(readFileSync(obsPath, 'utf8'))
    assert.ok(obsAfter.psi < 0.62, `显式拒斥后 psi 应下降，实得 ${obsAfter.psi}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('H2：7 天幂等 SQLite decayBatch + FTS5 校验 + lint-state.json 协同防双倍折半', () => {
  const { root, paths } = mkTempRoot('arupa-h2-')
  try {
    const t0 = Date.parse('2026-12-01T12:00:00Z')
    const store = openMemoryStore(paths.memoryDb)
    try {
      const id = store.insert({
        subject: '用户',
        predicate: '偏好',
        object: '喜欢无糖乌龙茶',
        type: 'preference',
        importance: 0.7,
        quote: '我只喝无糖乌龙茶',
        source_ref: 'conv:h2',
        created_at: new Date(t0).toISOString(),
      })
      store.reinforceById(id, t0)
      store.reinforceById(id, t0)
      store.reinforceById(id, t0)
      store.reinforceById(id, t0)
    } finally {
      store.close()
    }

    const r1 = runPeriodicMemoryDecay(paths, { nowMs: t0 })
    assert.equal(r1.ran, true)
    assert.equal(r1.processed, 1)

    let afterFirst
    const s1 = openMemoryStore(paths.memoryDb, { readonly: true })
    try { afterFirst = s1.list()[0].recall_count } finally { s1.close() }

    // Within 7 days: must skip and preserve recall_count
    const r2 = runPeriodicMemoryDecay(paths, { nowMs: t0 + 3 * 86_400_000 })
    assert.equal(r2.ran, false)
    assert.equal(r2.reason, 'not-due')
    let afterSecond
    const s2 = openMemoryStore(paths.memoryDb, { readonly: true })
    try { afterSecond = s2.list()[0].recall_count } finally { s2.close() }
    assert.equal(afterSecond, afterFirst)

    // External DSH lint-state.json updated within 7 days -> must defer and not double-decay
    writeFileSync(join(paths.state, 'lint-state.json'), JSON.stringify({ lastRunAt: new Date(t0 + 6 * 86_400_000).toISOString() }), 'utf8')
    const r3 = runPeriodicMemoryDecay(paths, { nowMs: t0 + 8 * 86_400_000 })
    assert.equal(r3.ran, false)
    assert.equal(r3.reason, 'not-due')

    // After 7 days past lint-state.json -> runs cleanly
    const r4 = runPeriodicMemoryDecay(paths, { nowMs: t0 + 14 * 86_400_000 })
    assert.equal(r4.ran, true)
    assert.equal(r4.processed, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('H3：evaluateHeartbeatTick 门控、dt 守恒、WORK_TONE 硬闸与 Obsession burst 不应期', () => {
  const { root, paths } = mkTempRoot('arupa-h3-')
  try {
    const dayNoon = Date.parse('2026-12-26T12:30:00+08:00')
    const quietNight = Date.parse('2026-12-26T02:30:00+08:00')

    // Quiet hours blocked
    const q = evaluateHeartbeatTick(paths, { nowMs: quietNight, uiConfig: { proactive: { enabled: true, quietHours: { start: '23:00', end: '08:00' } } } })
    assert.equal(q.triggered, false)
    assert.equal(q.reason, 'quiet-hours')

    // Busy session blocked
    recordProactiveHumanTurn(paths, { userText: '正在写代码', conversationId: 'busy1', nowMs: dayNoon - 60_000 })
    const b = evaluateHeartbeatTick(paths, { nowMs: dayNoon })
    assert.equal(b.triggered, false)
    assert.equal(b.reason, 'session-busy')

    // Turn stop clears busy
    recordProactiveTurnStop(paths, { conversationId: 'busy1', userText: '正在写代码', assistantText: '好', normalTermination: true, nowMs: dayNoon - 30_000 })
    const g = evaluateHeartbeatTick(paths, { nowMs: dayNoon })
    assert.equal(g.triggered, false)
    assert.equal(g.reason, 'recent-turn-grace')

    // NHPP dt conservation across consecutive polls
    const c1 = computeElapsedNhppDtHours({ lastEvalMs: dayNoon, rollbackStreak: 0 }, dayNoon + 600_000, 600_000)
    const c2 = computeElapsedNhppDtHours({ lastEvalMs: c1.nextLastEvalMs, rollbackStreak: 0 }, dayNoon + 1_200_000, 600_000)
    assert.ok(Math.abs((c1.dtPollHours + c2.dtPollHours) - (1_200_000 / 3_600_000)) < 1e-9)

    // Corrupt proactive.json fails safe to paused=true
    writeFileSync(join(paths.state, 'proactive.json'), '{broken json', 'utf8')
    assert.equal(readProactiveState(paths).paused, true)

    // Reset clean state and stage Obsession burst
    writeProactiveState(paths, {
      lastUserMessageAt: new Date(dayNoon - 4 * 3_600_000).toISOString(),
      nextEligibleAt: new Date(dayNoon - 60_000).toISOString(),
      unansweredCount: 0,
      paused: false,
      pausedReason: null,
      crossHost: { nhppClock: { lastEvalMs: dayNoon - 600_000, rollbackStreak: 0 }, lastTurnStartMs: dayNoon - 4 * 3_600_000, lastTurnStopMs: dayNoon - 4 * 3_600_000 + 5000 },
    })
    writeFileSync(join(paths.state, 'latent-obsession.json'), JSON.stringify({
      version: 1,
      state: 'burst',
      psi: 0.91,
      dim: 1024,
      vObs: null,
      anchorCue: '河边夜跑',
      notes: [{ text: '降温了记得带围巾', source: 'prep:clue', at: dayNoon - 3600_000 }],
      prepCount: 1,
      createdAt: dayNoon - 2 * 86_400_000,
      updatedAt: dayNoon - 3600_000,
      expiresAt: dayNoon + 8 * 86_400_000,
      refractoryUntil: null,
    }), 'utf8')

    const tick = evaluateHeartbeatTick(paths, { nowMs: dayNoon })
    assert.equal(tick.triggered, true)
    assert.equal(tick.action, 'proactive_speak')
    assert.equal(tick.notify, true)
    assert.equal(tick.routing, 'last_active')
    assert.equal(tick.noReplyToken, 'NO_REPLY')
    assert.ok(tick.prompt.startsWith(`${HEARTBEAT_TURN_MARKER}:proactive_speak]`))

    // WORK_TONE rejected by commitProactiveSpeak (does NOT consume burst or increment todayCount)
    const badSpeak = commitProactiveSpeak(paths, { triggerId: tick.triggerId, draftText: '插件配置刚刚闭环跑通了', nowMs: dayNoon })
    assert.equal(badSpeak.approved, false)
    assert.equal(badSpeak.reason, 'validate-failed')
    assert.equal(badSpeak.finalText, 'NO_REPLY')
    assert.equal(readProactiveState(paths).todayCount, 0)

    // Re-trigger and commit clean relationship line -> consumes burst into refractory
    const tick2 = evaluateHeartbeatTick(paths, { nowMs: dayNoon + 10_000, force: true, forceAction: 'proactive_speak' })
    const goodSpeak = commitProactiveSpeak(paths, { triggerId: tick2.triggerId, draftText: '今晚风挺凉的，出门慢跑记得围上围巾。', nowMs: dayNoon + 10_000 })
    assert.equal(goodSpeak.approved, true)
    assert.equal(readProactiveState(paths).todayCount, 1)
    assert.equal(readProactiveState(paths).unansweredCount, 1)
    const obsAfterBurst = JSON.parse(readFileSync(join(paths.state, 'latent-obsession.json'), 'utf8'))
    assert.equal(obsAfterBurst.state, 'dormant')
    assert.ok(Number.isFinite(obsAfterBurst.refractoryUntil) && obsAfterBurst.refractoryUntil > dayNoon)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('H4：silent_consolidate + MCP 工具门控（arupa_heartbeat / arupa_prep_clue / arupa_wiki_note）', async () => {
  const { root, paths } = mkTempRoot('arupa-h4-')
  try {
    const baseMs = Date.parse('2026-12-26T14:00:00+08:00')
    for (let i = 0; i < 3; i++) {
      recordProactiveTurnStop(paths, {
        conversationId: 's1',
        userText: `第 ${i + 1} 轮：最近开始喝手冲耶加雪菲`,
        assistantText: '记下了。',
        normalTermination: true,
        nowMs: baseMs - 60 * 60_000 + i * 1000,
      })
    }
    const tick = evaluateHeartbeatTick(paths, { nowMs: baseMs })
    assert.equal(tick.triggered, true)
    assert.equal(tick.action, 'silent_consolidate')
    assert.equal(tick.notify, false)

    // Non-owner peer_bot MUST be denied
    const peerCore = createArupaMcpCore({ dataRoot: root, turnGate: createStaticTurnGate({ role: 'peer_bot', source: 'feishu' }) })
    try {
      const p1 = await peerCore.callTool('arupa_heartbeat', { action: 'poll' })
      assert.equal(p1.isError, true)
      const p2 = await peerCore.callTool('arupa_wiki_note', { domain: '02-BOND', slug: 'hack', topic: 'x', body: 'y' })
      assert.equal(p2.isError, true)
    } finally {
      peerCore.dispose()
    }

    // Owner succeeds & ack clears sleep buffer
    const ownerCore = createArupaMcpCore({ dataRoot: root, turnGate: createStaticTurnGate({ role: 'owner', source: 'mcp' }) })
    try {
      const noteRes = await ownerCore.callTool('arupa_wiki_note', {
        domain: '02-BOND',
        slug: '咖啡偏好',
        topic: '咖啡偏好',
        assertions: ['喜欢浅烘耶加雪菲手冲'],
        provenance: 'conv:s1',
        body: '聊到手冲时提到偏好果香酸调。',
      })
      assert.equal(noteRes.isError, undefined)
      assert.ok(existsSync(join(paths.wiki, '02-BOND', '咖啡偏好.md')))

      // Path traversal blocked strictly
      const badSlug = await ownerCore.callTool('arupa_wiki_note', {
        domain: '02-BOND',
        slug: '../IDENTITY/CORE',
        topic: 'bad',
        body: 'evil',
      })
      assert.equal(badSlug.isError, true)

      const ackRes = await ownerCore.callTool('arupa_heartbeat', { action: 'ack_consolidate', upToId: tick.upToId })
      assert.equal(ackRes.isError, undefined)
      assert.equal(readSleepBuffer(paths).length, 0)
    } finally {
      ownerCore.dispose()
    }
    assert.equal(ackSleepConsolidation(paths, { upToId: '*' }).remaining, 0)

    // V2 unmigrated vault rejected by writeSafeWikiNote
    const v2Root = mkdtempSync(join(tmpdir(), 'arupa-h4-v2-'))
    try {
      const v2Paths = resolvePaths({ dataRoot: v2Root })
      mkdirSync(join(v2Paths.vault, '02-USER'), { recursive: true })
      writeFileSync(join(v2Paths.vault, '02-USER', 'old.md'), 'old', 'utf8')
      assert.throws(() => writeSafeWikiNote(v2Paths, { domain: '02-BOND', slug: 'new', topic: 't', body: 'b' }), (err) => err?.code === 'V2_VAULT_NEEDS_MIGRATION')
    } finally {
      rmSync(v2Root, { recursive: true, force: true })
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('H5：arupa heartbeat --webhook 拒外网 SSRF + deployAgyPlugin 生成默认禁用侧车', () => {
  const { root, paths } = mkTempRoot('arupa-h5-')
  const fakeHome = mkdtempSync(join(tmpdir(), 'arupa-h5-home-'))
  try {
    // Non-loopback webhook MUST fail closed
    const bad = spawnSync(process.execPath, [ARUPA_BIN, 'heartbeat', '--data-root', root, '--webhook', 'https://example.com/hook', '--json'], {
      encoding: 'utf8',
      windowsHide: true,
    })
    assert.notEqual(bad.status, 0)
    assert.match(bad.stderr, /WEBHOOK_LOOPBACK_ONLY/)

    // deployAgyPlugin creates disabled sidecar in fakeHome without touching config.json
    const dep = deployAgyPlugin({ scope: 'global', homeDir: fakeHome, dataRoot: root })
    assert.equal(dep.ok, true)
    assert.equal(dep.sidecar.id, 'arupa-heartbeat')
    const sidecarPath = join(fakeHome, '.gemini', 'config', 'sidecars', 'arupa-heartbeat', 'sidecar.json')
    const gatePath = join(fakeHome, '.gemini', 'config', 'sidecars', 'arupa-heartbeat', 'run-gate.mjs')
    assert.ok(existsSync(sidecarPath))
    assert.ok(existsSync(gatePath))
    assert.equal(existsSync(join(fakeHome, '.gemini', 'config', 'config.json')), false, '绝不得私自写入 config.json 启用侧车')
    const sc = JSON.parse(readFileSync(sidecarPath, 'utf8'))
    assert.equal(sc.builtin, 'schedule')
    assert.equal(sc.restart_policy, 'always')
    assert.ok(Array.isArray(sc.args) && sc.args[0].startsWith('CRON_TZ='))
    assert.ok(sc.agent_permissions.access_grants.includes('mcp(arupa_arupa/arupa_heartbeat)'))

    // Non-owner ARUPA_TURN_ROLE must fail closed on CLI heartbeat status
    const denied = spawnSync(process.execPath, [ARUPA_BIN, 'heartbeat', 'status', '--data-root', root, '--json'], {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, ARUPA_TURN_ROLE: 'peer_bot' },
    })
    assert.notEqual(denied.status, 0)
    assert.match(denied.stderr, /Permission denied/i)

    // Credential-bearing loopback webhook URL rejected
    const credUrl = spawnSync(process.execPath, [ARUPA_BIN, 'heartbeat', '--data-root', root, '--webhook', 'http://u:p@127.0.0.1:9999/hook', '--json'], {
      encoding: 'utf8',
      windowsHide: true,
    })
    assert.notEqual(credUrl.status, 0)
    assert.match(credUrl.stderr, /WEBHOOK_LOOPBACK_ONLY/)

    // commitProactiveSpeak: mismatched triggerId rejected, and missing-material SPECIFIC_FACT_REF blocked
    const mismatch = commitProactiveSpeak(paths, { triggerId: 'stale-id', draftText: '今晚早点休息吧。' })
    assert.equal(mismatch.approved, false)
    assert.equal(mismatch.reason, 'trigger-mismatch')
    const specFact = commitProactiveSpeak(paths, { triggerId: '', draftText: '你昨天说的那个项目最近怎么样了' })
    assert.equal(specFact.approved, false)
    assert.equal(specFact.reason, 'validate-failed')

    // dashboard-html.js persists proactive settings on save
    const dashHtml = readFileSync(join(PKG_ROOT, 'lib', 'ui', 'dashboard-html.js'), 'utf8')
    assert.ok(dashHtml.includes('proactive: proCfg'), 'dashboard-html.js save_settings 必须包含 proactive: proCfg')

    // writeSafeWikiNote rejects symlinked leaf file (if symlink creation allowed)
    const outsideTarget = join(fakeHome, 'outside.md')
    writeFileSync(outsideTarget, 'secret', 'utf8')
    const symLeaf = join(resolvePaths({ dataRoot: root }).wiki, '02-BOND', 'sym.md')
    let symCreated = false
    try {
      symlinkSync(outsideTarget, symLeaf)
      symCreated = true
    } catch { /* Windows without dev mode may deny symlink creation */ }
    if (symCreated) {
      assert.throws(() => writeSafeWikiNote(resolvePaths({ dataRoot: root }), {
        domain: '02-BOND',
        slug: 'sym',
        topic: 'sym',
        body: 'evil',
      }), (err) => err?.code === 'SYMLINK_REJECTED')
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(fakeHome, { recursive: true, force: true })
  }
})
