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
import { buildDashboardViewModel, inspectRuntimeUiConfig, writeRuntimeUiConfig } from '../lib/ui/index.js'
import { apply as applyDshPlugin } from '../lib/index.js'
import {
  HEARTBEAT_TURN_MARKER,
  WIKI_NOTE_MARK,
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

    // commitProactiveSpeak: missing/no-active triggerId fail-closed, and missing-material SPECIFIC_FACT_REF blocked
    const mismatch = commitProactiveSpeak(paths, { triggerId: 'stale-id', draftText: '今晚早点休息吧。' })
    assert.equal(mismatch.approved, false)
    assert.equal(mismatch.reason, 'no-active-trigger')
    const missingId = commitProactiveSpeak(paths, { triggerId: '', draftText: '你昨天说的那个项目最近怎么样了' })
    assert.equal(missingId.approved, false)
    assert.equal(missingId.reason, 'missing-trigger-id')
    const noMatNow = Date.parse('2026-12-26T12:30:00+08:00')
    writeProactiveState(paths, {
      paused: false,
      todayCount: 0,
      unansweredCount: 0,
      crossHost: { activeTrigger: { id: 'hb-nomat', action: 'proactive_speak', createdAtMs: noMatNow, hasMaterial: false, isObsessionBurst: false, motive: 'spontaneous', topic: 'idle' } },
    })
    const specFact = commitProactiveSpeak(paths, { triggerId: 'hb-nomat', draftText: '你昨天说的那个项目最近怎么样了', nowMs: noMatNow })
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

test('H6：PR #60 审计回归（P1-1 严格 triggerId+提交闸门 / P1-2 手写保护+备份 / P2-1 DSH 共享配置读取 / P2-2 DB 内置衰减游标）', async () => {
  const { root, paths } = mkTempRoot('arupa-h6-')
  try {
    // ── P1-1: empty/omitted/mismatched/expired/paused/daily-cap on commitProactiveSpeak + MCP + CLI ──
    const t0 = Date.parse('2026-12-26T12:00:00+08:00')
    writeProactiveState(paths, {
      paused: false,
      todayCount: 0,
      unansweredCount: 0,
      crossHost: {
        activeTrigger: { id: 'hb-valid-1', action: 'proactive_speak', createdAtMs: t0, hasMaterial: true, isObsessionBurst: false, motive: 'spontaneous', topic: '午休' },
      },
    })
    assert.equal(commitProactiveSpeak(paths, { triggerId: '', draftText: '今天辛苦了，歇会儿吧。', nowMs: t0 }).reason, 'missing-trigger-id')
    assert.equal(commitProactiveSpeak(paths, { draftText: '今天辛苦了，歇会儿吧。', nowMs: t0 }).reason, 'missing-trigger-id')
    assert.equal(commitProactiveSpeak(paths, { triggerId: 'wrong-id', draftText: '今天辛苦了，歇会儿吧。', nowMs: t0 }).reason, 'trigger-mismatch')
    assert.equal(commitProactiveSpeak(paths, { triggerId: 'hb-valid-1', draftText: '今天辛苦了，歇会儿吧。', nowMs: t0 + 16 * 60_000 }).reason, 'trigger-expired')

    // Re-arm and test paused / daily-cap re-check at commit time
    writeProactiveState(paths, {
      paused: true,
      todayCount: 0,
      unansweredCount: 0,
      crossHost: { activeTrigger: { id: 'hb-paused', action: 'proactive_speak', createdAtMs: t0, hasMaterial: true, isObsessionBurst: false, motive: 'spontaneous', topic: '午休' } },
    })
    assert.equal(commitProactiveSpeak(paths, { triggerId: 'hb-paused', draftText: '今天辛苦了，歇会儿吧。', nowMs: t0 }).reason, 'paused')

    writeProactiveState(paths, {
      paused: false,
      todayCount: 2,
      unansweredCount: 0,
      crossHost: { activeTrigger: { id: 'hb-cap', action: 'proactive_speak', createdAtMs: t0, hasMaterial: true, isObsessionBurst: false, motive: 'spontaneous', topic: '午休' } },
    })
    assert.equal(commitProactiveSpeak(paths, { triggerId: 'hb-cap', draftText: '今天辛苦了，歇会儿吧。', nowMs: t0, uiConfig: { proactive: { maxPerDay: 2 } } }).reason, 'daily-cap')

    // MCP & CLI require non-empty triggerId
    const ownerCore = createArupaMcpCore({ dataRoot: root, turnGate: createStaticTurnGate({ role: 'owner', source: 'mcp' }) })
    try {
      const mcpNoId = await ownerCore.callTool('arupa_heartbeat', { action: 'commit_speak', draftText: '今天辛苦了，歇会儿吧。' })
      assert.equal(mcpNoId.isError, true)
    } finally {
      ownerCore.dispose()
    }
    const cliNoId = spawnSync(process.execPath, [ARUPA_BIN, 'heartbeat', 'ack', '--data-root', root, '--text', '今天辛苦了，歇会儿吧。'], {
      encoding: 'utf8',
      windowsHide: true,
    })
    assert.notEqual(cliNoId.status, 0)
    assert.match(cliNoId.stderr, /--trigger-id/)

    // ── P1-2: handwritten & protected persona docs refuse overwrite without allowOverwrite + backup when forced ──
    const stylePath = join(paths.wiki, '01-SELF', '风格与边界.md')
    writeFileSync(stylePath, '# 手写风格\n永远不要覆盖我。\n', 'utf8')
    assert.throws(
      () => writeSafeWikiNote(paths, { domain: '01-SELF', slug: '风格与边界', topic: '自动整理', body: '覆盖内容', nowMs: t0 }),
      (err) => err?.code === 'HANDWRITTEN_PROTECTED',
    )
    assert.ok(readFileSync(stylePath, 'utf8').includes('永远不要覆盖我。'))

    const bondPath = join(paths.wiki, '02-BOND', '手写默契.md')
    writeFileSync(bondPath, '# 手写默契\n原始珍贵记录。\n', 'utf8')
    assert.throws(
      () => writeSafeWikiNote(paths, { domain: '02-BOND', slug: '手写默契', topic: '自动整理', body: '覆盖内容', nowMs: t0 }),
      (err) => err?.code === 'HANDWRITTEN_PROTECTED',
    )
    const forced = writeSafeWikiNote(paths, { domain: '02-BOND', slug: '手写默契', topic: '自动整理', body: '新内容', allowOverwrite: true, nowMs: t0 })
    assert.equal(forced.ok, true)
    assert.ok(forced.backupPath && forced.backupPath.startsWith('ARCHIVE/wiki-notes/'))
    assert.ok(readFileSync(join(root, ...forced.backupPath.split('/')), 'utf8').includes('原始珍贵记录。'))

    // Auto-created note (with WIKI_NOTE_MARK) can be updated smoothly without allowOverwrite
    const auto1 = writeSafeWikiNote(paths, { domain: '03-INSIGHTS', slug: '动态观察', topic: '动态观察', body: 'v1', nowMs: t0 })
    assert.equal(auto1.ok, true)
    assert.ok(readFileSync(join(paths.wiki, '03-INSIGHTS', '动态观察.md'), 'utf8').includes(WIKI_NOTE_MARK))
    const auto2 = writeSafeWikiNote(paths, { domain: '03-INSIGHTS', slug: '动态观察', topic: '动态观察', body: 'v2', nowMs: t0 + 1000 })
    assert.equal(auto2.ok, true)
    assert.equal(auto2.backupPath, undefined)
    assert.ok(readFileSync(join(paths.wiki, '03-INSIGHTS', '动态观察.md'), 'utf8').includes('v2'))

    // ── P2-1: DSH reads shared arupa-ui-config.json for proactive.enabled & obsessionEnabled ──
    const dshRoot = join(root, 'dsh-inst')
    const dshPaths = resolvePaths({ dataRoot: dshRoot })
    mkdirSync(dshPaths.state, { recursive: true })
    mkdirSync(dshPaths.identity, { recursive: true })
    mkdirSync(join(dshPaths.wiki, '01-SELF'), { recursive: true })
    writeFileSync(dshPaths.coreMd, '# Core\n直说。\n', 'utf8')
    const handlers = {}
    const disposers = []
    let capturedGetPaused = null
    const fakeCtx = {
      effect: (fn) => {
        const d = fn?.()
        if (typeof d === 'function') disposers.push(d)
      },
      on: (ev, fn) => { handlers[ev] = fn; return () => {} },
      inject: (deps, fn) => {
        const arr = Array.isArray(deps) ? deps : []
        if (arr.includes('agents') && arr.includes('llm')) {
          fn({
            effect: () => () => {},
            on: () => () => {},
            agents: { roots: () => [] },
            llm: { stream: async function* () {} },
            get: () => null,
            tools: { register: () => () => {} },
          })
        }
      },
      get: () => null,
    }
    const dshCfg = {
      dataRoot: dshRoot,
      stateDir: dshPaths.state,
      proactive: { enabled: true, paused: false, impulseEngine: 'active', obsession: { enabled: true } },
      latent: { mode: 'active' },
      jepa: { enabled: false },
    }
    writeRuntimeUiConfig(dshPaths, { proactive: { enabled: false }, latent: { obsessionEnabled: false } })
    applyDshPlugin(fakeCtx, dshCfg)
    try {
      const obsFile = join(dshPaths.state, 'latent-obsession.json')
      assert.equal(existsSync(obsFile), false, '共享配置关闭执念后 DSH 不得孵化 latent-obsession.json')
      // Trigger unrelated DSH settings update -> shared false must NOT be overwritten
      dshCfg.devMode = { enabled: true }
      handlers['settings/document-updated']?.('arupa')
      const sharedAfter = JSON.parse(readFileSync(join(dshPaths.state, 'arupa-ui-config.json'), 'utf8'))
      assert.equal(sharedAfter.proactive.enabled, false)
      assert.equal(sharedAfter.latent.obsessionEnabled, false)
      void capturedGetPaused
    } finally {
      for (const d of disposers) { try { d() } catch { /* ignore */ } }
    }

    // ── P2-2: runPeriodicMemoryDecay stores epoch-min stamp in memory.db PRAGMA application_id ──
    const decayRoot = join(root, 'decay-p2')
    const decayPaths = resolvePaths({ dataRoot: decayRoot })
    mkdirSync(decayPaths.memoryDir, { recursive: true })
    mkdirSync(decayPaths.state, { recursive: true })
    const tDecay = Date.parse('2026-12-20T12:00:00Z')
    const ds = openMemoryStore(decayPaths.memoryDb)
    let factId
    try {
      factId = ds.insert({
        subject: '用户',
        predicate: '习惯',
        object: '晚上十一点关机',
        type: 'preference',
        importance: 0.7,
        quote: '我晚上十一点关机',
        source_ref: 'conv:h6',
        created_at: new Date(tDecay).toISOString(),
      })
      for (let i = 0; i < 4; i++) ds.reinforceById(factId, tDecay)
    } finally {
      ds.close()
    }
    const first = runPeriodicMemoryDecay(decayPaths, { nowMs: tDecay })
    assert.equal(first.ran, true)
    const sAfter1 = openMemoryStore(decayPaths.memoryDb, { readonly: true })
    let rc1
    let appId
    try {
      rc1 = sAfter1.get(factId).recall_count
      appId = Number(sAfter1.db.prepare('PRAGMA application_id').get()?.application_id ?? 0)
    } finally { sAfter1.close() }
    assert.equal(rc1, 2)
    assert.equal(appId, Math.floor(tDecay / 60_000), 'memory.db header PRAGMA application_id 必须记录衰减分钟戳')

    // Simulate proactive.json write loss / reset -> DB PRAGMA application_id MUST prevent double-decay and self-heal proactive.json!
    writeFileSync(join(decayPaths.state, 'proactive.json'), JSON.stringify({ paused: false, crossHost: { lastDecayAtMs: 0 } }), 'utf8')
    const second = runPeriodicMemoryDecay(decayPaths, { nowMs: tDecay + 3_600_000 })
    assert.equal(second.ran, false)
    assert.equal(second.reason, 'not-due')
    const sAfter2 = openMemoryStore(decayPaths.memoryDb, { readonly: true })
    let rc2
    try { rc2 = sAfter2.get(factId).recall_count } finally { sAfter2.close() }
    assert.equal(rc2, 2, 'proactive.json 丢失/重置后 1 小时重试不得二次折半 recall_count')
    assert.equal(readProactiveState(decayPaths).crossHost.lastDecayAtMs, appId * 60_000, '应从 memory.db PRAGMA application_id 自愈回填 lastDecayAtMs')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('H7：PR #60 Round 2 回归（旧版 arupa-ui-config.json 缺字段升级不误开 DSH 已关搭讪/执念 + decayBatch 后置异常隔离防双倍折半）', () => {
  const { root, paths } = mkTempRoot('arupa-h7-')
  try {
    // ── P1-1: Legacy PR #57/#58 arupa-ui-config.json upgrade without proactive/obsessionEnabled ──
    const dshRoot = join(root, 'dsh-legacy')
    const dshPaths = resolvePaths({ dataRoot: dshRoot })
    mkdirSync(dshPaths.state, { recursive: true })
    mkdirSync(dshPaths.identity, { recursive: true })
    mkdirSync(join(dshPaths.wiki, '01-SELF'), { recursive: true })
    writeFileSync(dshPaths.coreMd, '# Core\n直说。\n', 'utf8')
    const legacyRaw = JSON.stringify({
      version: 1,
      latent: { mode: 'active', associativePriming: false },
      diagnostics: { showHookInjection: true },
      jepa: { enabled: true },
    }, null, 2)
    const uiCfgPath = join(dshPaths.state, 'arupa-ui-config.json')
    writeFileSync(uiCfgPath, `${legacyRaw}\n`, 'utf8')

    const inspectedBefore = inspectRuntimeUiConfig(dshPaths)
    assert.equal(inspectedBefore.exists, true)
    assert.equal(inspectedBefore.hasJepaEnabled, true)
    assert.equal(inspectedBefore.hasProactiveEnabled, false)
    assert.equal(inspectedBefore.hasObsessionEnabled, false)

    const dshCfg = {
      dataRoot: dshRoot,
      stateDir: dshPaths.state,
      proactive: { enabled: false, paused: false, impulseEngine: 'active', obsession: { enabled: false } },
      factMemory: { enabled: false },
      memory: { enabled: false },
      phases: { enabled: false },
      latent: { mode: 'active' },
      jepa: { enabled: true },
    }
    const makeHost = () => {
      const disposers = []
      let proactiveInjectCount = 0
      const fakeCtx = {
        effect: (fn) => {
          const d = fn?.()
          if (typeof d === 'function') disposers.push(d)
        },
        on: () => () => {},
        inject: (deps, fn) => {
          const arr = Array.isArray(deps) ? deps : []
          if (arr.includes('agents') && arr.includes('llm') && String(fn).includes('mountProactive')) {
            proactiveInjectCount++
            fn({
              effect: () => () => {},
              on: () => () => {},
              agents: { roots: () => [] },
              llm: { stream: async function* () {} },
              get: () => null,
              tools: { register: () => () => {} },
            })
          }
        },
        get: () => null,
      }
      return {
        fakeCtx,
        getProactiveInjectCount: () => proactiveInjectCount,
        dispose: () => {
          for (const d of disposers) { try { d() } catch { /* ignore */ } }
        },
      }
    }

    // First mount passive (lockless) DSH instance if a distinct live parent PID is available
    const ownerFile = join(dshPaths.state, 'plugin.owner.json')
    if (process.ppid > 0 && process.ppid !== process.pid) {
      writeFileSync(ownerFile, JSON.stringify({
        pid: process.ppid,
        nonce: 'other-live-holder',
        startedAt: new Date().toISOString(),
        heartbeat: new Date().toISOString(),
        host: process.platform,
      }), 'utf8')
      const passiveHost = makeHost()
      applyDshPlugin(passiveHost.fakeCtx, dshCfg)
      try {
        assert.equal(passiveHost.getProactiveInjectCount(), 0, '只读/无锁实例遇旧共享配置缺字段时也不得误挂 native proactive')
        assert.equal(existsSync(join(dshPaths.state, 'latent-obsession.json')), false, '只读/无锁实例不得孵化 latent-obsession.json')
        assert.equal(readFileSync(uiCfgPath, 'utf8'), `${legacyRaw}\n`, '只读/无锁实例不得改写共享配置文件')
      } finally {
        passiveHost.dispose()
        rmSync(ownerFile, { force: true })
      }
    }

    // Mount active (lock-owning) DSH instance -> migrates missing fields without re-enabling disabled proactive/obsession
    const activeHost = makeHost()
    applyDshPlugin(activeHost.fakeCtx, dshCfg)
    try {
      assert.equal(activeHost.getProactiveInjectCount(), 0, '升级后旧共享配置缺字段不得误开 DSH 已关闭的 proactive')
      assert.equal(existsSync(join(dshPaths.state, 'latent-obsession.json')), false, '升级后旧共享配置缺字段不得误开 DSH 已关闭的 obsession')
      const migrated = JSON.parse(readFileSync(uiCfgPath, 'utf8'))
      assert.equal(migrated.proactive.enabled, false, '应回填 DSH 的 proactive.enabled=false')
      assert.equal(migrated.latent.obsessionEnabled, false, '应回填 DSH 的 obsessionEnabled=false')
      assert.equal(migrated.jepa.enabled, true, '必须保留原有 jepa.enabled=true')
      assert.equal(migrated.latent.associativePriming, false, '必须保留原有 latent.associativePriming=false')
      assert.equal(migrated.diagnostics.showHookInjection, true, '必须保留原有 diagnostics.showHookInjection=true')
    } finally {
      activeHost.dispose()
    }

    // ── P2-1: post-decayBatch failures (PRAGMA / FTS / count) must NOT trigger double-decay ──
    const tDecay = Date.parse('2026-12-20T12:00:00Z')
    const decayRoot = join(root, 'decay-post-fault')
    const decayPaths = resolvePaths({ dataRoot: decayRoot })
    mkdirSync(decayPaths.memoryDir, { recursive: true })
    mkdirSync(decayPaths.state, { recursive: true })
    const ds1 = openMemoryStore(decayPaths.memoryDb)
    let factId1
    try {
      factId1 = ds1.insert({
        subject: '用户',
        predicate: '习惯',
        object: '早起喝温水',
        type: 'preference',
        importance: 0.7,
        quote: '我早起喝温水',
        source_ref: 'conv:h7',
        created_at: new Date(tDecay).toISOString(),
      })
      for (let i = 0; i < 4; i++) ds1.reinforceById(factId1, tDecay)
    } finally {
      ds1.close()
    }
    const res1 = runPeriodicMemoryDecay(decayPaths, {
      nowMs: tDecay,
      openStore: (dbPath) => {
        const real = openMemoryStore(dbPath)
        return {
          ...real,
          db: {
            ...real.db,
            exec: () => { throw new Error('simulated-pragma-busy') },
            prepare: () => { throw new Error('simulated-fts-err') },
          },
          count: () => { throw new Error('simulated-count-err') },
          close: () => real.close(),
        }
      },
    })
    assert.equal(res1.ran, true)
    assert.equal(res1.dbStampFailed, true)
    assert.equal(res1.countFailed, true)
    assert.equal(readProactiveState(decayPaths).crossHost.lastDecayAtMs, tDecay)

    const res2 = runPeriodicMemoryDecay(decayPaths, { nowMs: tDecay + 3_600_000 })
    assert.equal(res2.ran, false)
    assert.equal(res2.reason, 'not-due')
    const sCheck1 = openMemoryStore(decayPaths.memoryDb, { readonly: true })
    try {
      assert.equal(sCheck1.get(factId1).recall_count, 2, '后置 PRAGMA/FTS/count 异常不得导致二次折半')
      assert.equal(Number(sCheck1.db.prepare('PRAGMA application_id').get()?.application_id ?? 0), Math.floor(tDecay / 60_000), '重试时应自愈回填 PRAGMA application_id')
    } finally {
      sCheck1.close()
    }

    // Simultaneous failure of BOTH PRAGMA application_id AND writeProactiveState -> in-process guard prevents double-decay and self-heals both
    const bothRoot = join(root, 'decay-both-fault')
    const bothPaths = resolvePaths({ dataRoot: bothRoot })
    mkdirSync(bothPaths.memoryDir, { recursive: true })
    mkdirSync(bothPaths.state, { recursive: true })
    const ds2 = openMemoryStore(bothPaths.memoryDb)
    let factId2
    try {
      factId2 = ds2.insert({
        subject: '用户',
        predicate: '偏好',
        object: '安静写作',
        type: 'preference',
        importance: 0.7,
        quote: '我喜欢安静写作',
        source_ref: 'conv:h7b',
        created_at: new Date(tDecay).toISOString(),
      })
      for (let i = 0; i < 4; i++) ds2.reinforceById(factId2, tDecay)
    } finally {
      ds2.close()
    }
    const proactiveObstacle = join(bothPaths.state, 'proactive.json')
    const resBoth = runPeriodicMemoryDecay(bothPaths, {
      nowMs: tDecay,
      openStore: (dbPath) => {
        const real = openMemoryStore(dbPath)
        return {
          ...real,
          decayBatch: (ts) => {
            const n = real.decayBatch(ts)
            mkdirSync(proactiveObstacle, { recursive: true })
            return n
          },
          db: {
            ...real.db,
            exec: () => { throw new Error('simulated-pragma-busy') },
          },
          close: () => real.close(),
        }
      },
    })
    assert.equal(resBoth.ran, true)
    assert.equal(resBoth.dbStampFailed, true)
    assert.equal(resBoth.statePersistFailed, true)
    rmSync(proactiveObstacle, { recursive: true, force: true })

    const resHeal = runPeriodicMemoryDecay(bothPaths, { nowMs: tDecay + 60_000 })
    assert.equal(resHeal.ran, false)
    assert.equal(resHeal.reason, 'not-due')
    assert.equal(readProactiveState(bothPaths).crossHost.lastDecayAtMs, tDecay, '重试时应自愈回填 proactive.json')
    const sCheck2 = openMemoryStore(bothPaths.memoryDb, { readonly: true })
    try {
      assert.equal(sCheck2.get(factId2).recall_count, 2, '双写失败后进程内游标仍须阻止二次折半')
      assert.equal(Number(sCheck2.db.prepare('PRAGMA application_id').get()?.application_id ?? 0), Math.floor(tDecay / 60_000), '重试时应自愈回填 memory.db PRAGMA application_id')
    } finally {
      sCheck2.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
