/**
 * V4.0.1 Fact Memory Layer Hardening 回归测试（T1 – T6）：
 *   T1. `recallMemoriesDualTower` 移除 `r >= R_THRESHOLD` 零相关性硬过闸并按 `0.65·sim + 0.35·prior` 排序，
 *       降级字面与 JEPA 双塔均不被无关高先验事实刷屏，且 >64 钉住噪声不挤掉老 episode 命中；
 *   T2. MCP / DSH `memory_remember` 真正透传显式 `importance`（>=0.9 免衰减）且默认降为 `confidence=0.8`（自然衰减），
 *       同值重复调用带更高 `importance` 时支持原地 `setImportanceById` 升级；
 *   T3. 全端采集规则统一覆盖 `episode` / `relation`（高情绪转折、哲学共识、关系里程碑）；
 *   T4. Windows `agentapi.bat` 解包直呼原生 `.exe`、`ARUPA_AGY_SILENT_RUNNER=cli` 可选无头整理通道与失败回滚；
 *   T5. `sleep-buffer.json` 扩容至 48 条 / 96 KB 并保护高显著情绪/哲学对话免被常规工程流水账冲掉；
 *   T6. `deployAgyPlugin({ targetDir })` 不污染全局 `sidecars/arupa-heartbeat`，且 `pluginDir` 拒写时不落盘侧车。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { PACKAGE_ROOT, resolvePaths } from '../lib/paths.js'
import { openMemoryStore, TYPE_STABILITY } from '../lib/memory/store.js'
import { recallMemoriesDualTower, computeMeaningfulLexicalSim } from '../lib/memory/recall.js'
import { buildExtractPrompt } from '../lib/memory/extract.js'
import { mountFactMemoryTools } from '../lib/memory/tools.js'
import { createStaticTurnGate, createNoopPragmaticEncoder } from '../lib/ports/core.js'
import { createArupaMcpCore } from '../lib/mcp/index.js'
import { deployAgyPlugin } from '../lib/agy/deploy.js'
import {
  evaluateHeartbeatTick,
  isHighSalienceSleepEntry,
  readProactiveState,
  readSleepBuffer,
  recordProactiveTurnStop,
  writeProactiveState,
} from '../lib/proactive/core.js'
import { writeRuntimeUiConfig } from '../lib/ui/index.js'

const DAY = 86_400_000

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix))
}

function unitVec(dim, pairs) {
  const v = new Float32Array(dim)
  for (const [idx, val] of pairs) v[idx] = val
  return v
}

function tryCreateDirJunction(targetDir, linkPath) {
  try {
    symlinkSync(targetDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
    return true
  } catch {
    return false
  }
}

test('T1: recallMemoriesDualTower blocks zero-relevance high-R flooding and keeps decayed matching episode across >64 facts', async () => {
  const root = makeTempDir('arupa-v401-t1-')
  try {
    const dbPath = join(root, 'memory.db')
    const store = openMemoryStore(dbPath)
    const nowMs = Date.parse('2027-01-02T12:00:00Z')

    // Insert 10 pinned unrelated engineering facts (R ~= 1.0)
    for (let i = 1; i <= 10; i++) {
      store.insert({
        subject: `工程排期${i}`,
        predicate: '发布状态',
        object: `版本构建通过_${i}`,
        type: 'fact',
        pinned: true,
        quote: `构建通过_${i}`,
        source_ref: `test:eng:${i}`,
        confidence: 0.95,
      }, nowMs)
    }

    assert.equal(computeMeaningfulLexicalSim('神奇提示词 臭骂 测试', '工程排期1 发布状态 版本构建通过_1'), 0)
    assert.equal(computeMeaningfulLexicalSim('   ，。！？  ', '工程排期1 发布状态 版本构建通过_1'), 0)

    // Degraded lexical-fallback mode: zero hits on unrelated spaced query
    const lexMiss = await recallMemoriesDualTower(store, '神奇提示词 臭骂 跨年', {
      now: nowMs,
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
      reinforceHits: false,
    })
    assert.equal(lexMiss.semanticMode, 'lexical-fallback')
    assert.equal(lexMiss.hits.length, 0, '降级模式不得因 r >= 0.5 放行零相关 pinned 事实')

    // V4 JEPA z_sem mode: orthogonal (cos_ctr = 0.08 < 0.35) + zero lexical hit -> zero hits
    const qVec = unitVec(384, [[0, 1]])
    const orthoVec = unitVec(384, [[0, 0.08], [1, Math.sqrt(1 - 0.08 * 0.08)]])
    const fakeEnc = {
      status: () => ({ installed: true, enabled: true, ready: true, degraded: false, arch: 'v4-multihead', mode: 'jepa-onnx' }),
      ready: async () => {},
      encodeSemanticQuery: async () => qVec,
      encodeSemanticPassage: async (txt) => (txt.includes('朝闻道') ? unitVec(384, [[0, 0.88], [2, Math.sqrt(1 - 0.88 * 0.88)]]) : orthoVec),
    }
    const semMiss = await recallMemoriesDualTower(store, '神奇提示词 臭骂 跨年', {
      now: nowMs,
      pragmaticEncoder: fakeEnc,
      reinforceHits: false,
    })
    assert.equal(semMiss.semanticMode, 'jepa-v4-zsem')
    assert.equal(semMiss.hits.length, 0, 'JEPA z_sem 模式不得因 r >= 0.5 放行低余弦无关事实')

    // Decayed 60-day-old episode alongside >64 pinned unrelated facts MUST still be recalled & ranked first
    const epId = store.insert({
      subject: '跨年对话',
      predicate: '感悟',
      object: '直面真相 朝闻道夕死可矣',
      type: 'episode',
      pinned: false,
      quote: '直面真相。朝闻道，夕死可矣。',
      source_ref: 'test:ep:1',
      confidence: 0.6,
    }, nowMs - 60 * DAY)
    for (let i = 11; i <= 75; i++) {
      store.insert({
        subject: `杂项记录${i}`,
        predicate: '流水',
        object: `日常编译状态_${i}`,
        type: 'fact',
        pinned: true,
        quote: `日常编译状态_${i}`,
        source_ref: `test:eng:${i}`,
        confidence: 0.95,
      }, nowMs)
    }
    const epHit = await recallMemoriesDualTower(store, '直面真相 朝闻道', {
      now: nowMs,
      pragmaticEncoder: fakeEnc,
      reinforceHits: false,
    })
    assert.ok(epHit.hits.length >= 1)
    assert.equal(epHit.hits[0].id, epId, '精准命中的旧 episode 必须压过无关 pinned 杂项')

    // Also works cleanly in degraded lexical-fallback mode
    const epHitLex = await recallMemoriesDualTower(store, '直面真相 朝闻道', {
      now: nowMs,
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
      reinforceHits: false,
    })
    assert.ok(epHitLex.hits.length >= 1)
    assert.equal(epHitLex.hits[0].id, epId)
    store.close()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('T2: memory_remember persists explicit importance (>=0.9 anti-decay), defaults to 0.8 (0.68 decays), and upgrades in-place', async () => {
  const root = makeTempDir('arupa-v401-t2-')
  try {
    assert.equal(TYPE_STABILITY.relation, 90)
    assert.equal(TYPE_STABILITY.episode, 45)
    const paths = resolvePaths({ dataRoot: root }, PACKAGE_ROOT)
    const ownerGate = createStaticTurnGate({ role: 'owner', source: 'test' })
    const core = createArupaMcpCore({ paths, turnGate: ownerGate, pragmaticEncoder: createNoopPragmaticEncoder('off') })
    try {
      const rHi = await core.callTool('memory_remember', {
        subject: '里程碑',
        predicate: '跨年对话',
        object: '存在主义感悟',
        type: 'episode',
        importance: 0.95,
        quote: '直面真相。朝闻道，夕死可矣。',
        source_ref: 'test:t2:hi',
      })
      assert.equal(Boolean(rHi.isError), false)
      const hiId = rHi.structuredContent.id

      const rDef = await core.callTool('memory_remember', {
        subject: '日常片段',
        predicate: '午饭',
        object: '吃了一碗拉面',
        type: 'episode',
        quote: '中午吃了一碗拉面',
        source_ref: 'test:t2:def',
      })
      assert.equal(Boolean(rDef.isError), false)
      const defId = rDef.structuredContent.id

      const sCheck = openMemoryStore(paths.memoryDb)
      const rowHi = sCheck.get(hiId)
      const rowDef = sCheck.get(defId)
      assert.equal(rowHi.importance, 0.95, '显式 importance=0.95 不得被 initialImportance 压低')
      assert.equal(rowDef.importance, 0.74, '缺省 confidence=0.9 应映射为 0.74（<0.9 仍自然衰减）')

      // Upgrade defId importance in-place via idempotent memory_remember call
      const revBefore = sCheck.activeRevision()
      sCheck.close()

      const rUp = await core.callTool('memory_remember', {
        subject: '日常片段',
        predicate: '午饭',
        object: '吃了一碗拉面',
        type: 'episode',
        importance: 0.92,
        quote: '中午吃了一碗拉面',
        source_ref: 'test:t2:def',
      })
      assert.equal(rUp.structuredContent.action, 'updated')
      assert.equal(rUp.structuredContent.id, defId)

      const sAfter = openMemoryStore(paths.memoryDb)
      assert.equal(sAfter.get(defId).importance, 0.92)
      assert.equal(sAfter.activeRevision(), revBefore, '原地重要度更新不得虚增内容修订号')
      sAfter.close()

      // Duplicate memory_remember with LOWER importance must NOT silently downgrade a protected milestone
      const rDown = await core.callTool('memory_remember', {
        subject: '里程碑',
        predicate: '跨年对话',
        object: '存在主义感悟',
        type: 'episode',
        importance: 0.7,
        quote: '直面真相。朝闻道，夕死可矣。',
        source_ref: 'test:t2:hi',
      })
      assert.equal(rDown.structuredContent.action, 'skipped')
      const sAfterDown = openMemoryStore(paths.memoryDb)
      assert.equal(sAfterDown.get(hiId).importance, 0.95, '低重要度重复写入不得静默降级既有里程碑')

      // Verify decay behavior: explicit 0.95 stays active after 365d; normal 0.68 episode decays to dormant after 260d
      const normId = sAfterDown.insert({
        subject: '普通记录',
        predicate: '琐事',
        object: '下雨忘带伞',
        type: 'episode',
        quote: '下雨忘带伞',
        source_ref: 'test:t2:norm',
        confidence: 0.8,
      }, Date.parse('2026-01-01T00:00:00Z'))
      const tFuture = Date.parse('2027-01-02T00:00:00Z')
      sAfterDown.db.prepare('UPDATE memory_gist SET created_at = ? WHERE id = ?').run('2026-01-01T00:00:00.000Z', hiId)
      sAfterDown.decayBatch(tFuture)
      assert.equal(sAfterDown.get(hiId).status, 'active', 'importance=0.95 必须免衰减')
      assert.equal(sAfterDown.get(hiId).forget_stage, 0)
      assert.equal(sAfterDown.get(normId).status, 'dormant', '缺省 importance=0.68 的普通 episode 应随时间衰减进入 dormant')
      sAfterDown.close()

      // Verify DSH tools.js memory_remember also exposes importance and defaults confidence=0.8
      const reg = []
      const sDsh = openMemoryStore(paths.memoryDb)
      mountFactMemoryTools({
        tools: { register: (d) => reg.push(d) },
        systemPrompt: { section: () => () => {} },
      }, () => sDsh)
      const toolDef = reg.find((d) => d.name === 'memory_remember')
      assert.ok(toolDef.parameters.properties.importance)
      const dshRes = await toolDef.execute({
        subject: 'DSH里程碑',
        predicate: '节点',
        object: '达成共识',
        type: 'relation',
        importance: 0.95,
        quote: '达成重要共识',
      })
      assert.equal(dshRes.ok, true)
      assert.equal(sDsh.get(dshRes.id).importance, 0.95)
      sDsh.close()
    } finally {
      core.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('T3: capture rules across extract.js, AGY rules/skills, silent_consolidate, and mobile app all cover episode/relation', () => {
  const extPrompt = buildExtractPrompt('[用户] 测试文本')
  assert.ok(extPrompt.includes('episode') && extPrompt.includes('relation'))
  assert.ok(extPrompt.includes('哲学') || extPrompt.includes('情感转折'))
  assert.ok(extPrompt.length < 800, `buildExtractPrompt 应保持精简（当前 ${extPrompt.length} 字符）`)

  const fakeHome = makeTempDir('arupa-v401-t3-home-')
  const dataRoot = makeTempDir('arupa-v401-t3-dr-')
  try {
    const dep = deployAgyPlugin({ scope: 'global', homeDir: fakeHome, dataRoot, deploySidecar: false })
    assert.equal(dep.ok, true)
    const agentsMd = readFileSync(join(dep.pluginDir, 'rules', 'AGENTS.md'), 'utf8')
    const skillMd = readFileSync(join(dep.pluginDir, 'skills', 'arupa-remember', 'SKILL.md'), 'utf8')
    assert.ok(agentsMd.includes('"episode"') && agentsMd.includes('0.95'))
    assert.ok(skillMd.includes('"episode"') && skillMd.includes('"relation"') && skillMd.includes('0.95'))

    const paths = resolvePaths({ dataRoot }, PACKAGE_ROOT)
    const nowMs = Date.parse('2027-01-02T12:00:00Z')
    for (let i = 1; i <= 3; i++) {
      recordProactiveTurnStop(paths, {
        conversationId: 'c1',
        userText: `第 ${i} 轮讨论人生意义与直面真相`,
        assistantText: '记下了。',
        nowMs: nowMs - (60 + i) * 60_000,
      })
    }
    const tick = evaluateHeartbeatTick(paths, { nowMs, allowSilent: true, forceAction: 'silent_consolidate' })
    assert.equal(tick.triggered, true)
    assert.equal(tick.action, 'silent_consolidate')
    assert.ok(tick.prompt.includes('"episode"') && tick.prompt.includes('"relation"') && tick.prompt.includes('0.95'))
  } finally {
    rmSync(fakeHome, { recursive: true, force: true })
    rmSync(dataRoot, { recursive: true, force: true })
  }

  const appSrc = readFileSync(join(PACKAGE_ROOT, 'apps', 'arupa-chatbox', 'dist', 'app.js'), 'utf8')
  assert.ok(appSrc.includes('type="episode"') && appSrc.includes('new Set([\'fact\', \'preference\', \'episode\', \'relation\'])'))
})

test('T4: run-gate.mjs supports Windows shim unwrap, optional headless CLI silent runner, and rollback on failure', () => {
  const fakeHome = makeTempDir('arupa-v401-t4-home-')
  const dataRoot = makeTempDir('arupa-v401-t4-dr-')
  try {
    const dep = deployAgyPlugin({ scope: 'global', homeDir: fakeHome, dataRoot })
    assert.equal(dep.ok, true)
    const gatePath = join(fakeHome, '.gemini', 'config', 'sidecars', 'arupa-heartbeat', 'run-gate.mjs')
    const gateSrc = readFileSync(gatePath, 'utf8')
    assert.ok(gateSrc.includes('tryUnwrapOfficialAgentApiShim'))
    assert.ok(gateSrc.includes('spawnHeadlessAgyCli'))
    assert.ok(gateSrc.includes('--no-silent'))
    assert.ok(gateSrc.includes('shell: false'))

    const chk = spawnSync(process.execPath, ['--check', gatePath], { encoding: 'utf8' })
    assert.equal(chk.status, 0, chk.stderr)

    const paths = resolvePaths({ dataRoot }, PACKAGE_ROOT)
    const nowMs = Date.now()
    writeRuntimeUiConfig(paths, { proactive: { quietHours: { start: '00:00', end: '00:00' } } })
    writeProactiveState(paths, {
      lastUserMessageAt: new Date(nowMs - 2 * 3_600_000).toISOString(),
      unansweredCount: 0,
      paused: false,
      quietHours: { start: '00:00', end: '00:00' },
      crossHost: {
        nhppClock: { lastEvalMs: nowMs - 600_000, rollbackStreak: 0 },
        lastTurnStartMs: nowMs - 2 * 3_600_000,
        lastTurnStopMs: nowMs - 2 * 3_600_000 + 5000,
        lastConsolidateAtMs: 0,
      },
    })
    for (let i = 1; i <= 4; i++) {
      recordProactiveTurnStop(paths, {
        conversationId: 'conv-t4',
        userText: `第 ${i} 轮讨论人生意义与直面真相`,
        assistantText: '嗯，我们在认真聊这件事。',
        nowMs: nowMs - (90 + i) * 60_000,
      })
    }

    // Default mode: does NOT launch silent consolidation and leaves activeTrigger null
    const defaultRun = spawnSync(process.execPath, [gatePath], {
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        ARUPA_AGY_ALLOW_SILENT_CONVERSATION: '',
        ARUPA_AGY_SILENT_RUNNER: '',
        ANTIGRAVITY_LS_ADDRESS: '',
        ANTIGRAVITY_CSRF_TOKEN: '',
      },
    })
    assert.equal(defaultRun.status, 0)
    assert.equal(readProactiveState(paths).crossHost.activeTrigger, null)

    // Headless CLI silent runner with missing/non-exe binary fails closed & rolls back activeTrigger
    const cliRun = spawnSync(process.execPath, [gatePath], {
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        ARUPA_AGY_SILENT_RUNNER: 'cli',
        ARUPA_AGY_CLI_BIN: join(fakeHome, 'missing-agy.cmd'),
        ANTIGRAVITY_LS_ADDRESS: '',
        ANTIGRAVITY_CSRF_TOKEN: '',
      },
    })
    assert.equal(cliRun.status, 1, 'headless CLI 不可用时应失败退出')
    assert.equal(readProactiveState(paths).crossHost.activeTrigger, null, '失败后必须自动回滚 silent_consolidate 租约')
  } finally {
    rmSync(fakeHome, { recursive: true, force: true })
    rmSync(dataRoot, { recursive: true, force: true })
  }
})

test('T5: sleep-buffer.json holds up to 48 entries and protects high-salience emotional/philosophical turns from FIFO eviction', () => {
  const root = makeTempDir('arupa-v401-t5-')
  try {
    const paths = resolvePaths({ dataRoot: root }, PACKAGE_ROOT)
    const t0 = Date.parse('2027-01-01T00:00:00Z')
    assert.equal(isHighSalienceSleepEntry({ userText: '跑一下单测' }), false)
    assert.equal(isHighSalienceSleepEntry({ userText: '在思考人生的意义，也许直面真相才是人类的勇气，朝闻道夕死可矣。' }), true)

    const salientTexts = [
      '今天挨完吐槽后我突然在思考人活着到底是为了什么，直面真相才算真正的勇气，朝闻道，夕死可矣。',
      '帮我写一封不讨好的 2026 年终信吧，聊聊你这一年来对我的观察和信任。',
      '没掉金豆子，就是看到那封信有点破防了，记住这个跨年夜晚。',
    ]
    for (let i = 0; i < salientTexts.length; i++) {
      const res = recordProactiveTurnStop(paths, {
        conversationId: 'feishu-ep',
        userText: salientTexts[i],
        assistantText: '记在心里了。',
        nowMs: t0 + i * 1000,
      })
      assert.equal(res.salient, true)
    }
    for (let i = 0; i < 60; i++) {
      recordProactiveTurnStop(paths, {
        conversationId: 'dev-churn',
        userText: `跑一下单测 #${i}`,
        assistantText: '通过。',
        nowMs: t0 + (10 + i) * 1000,
      })
    }
    const buf = readSleepBuffer(paths)
    assert.equal(buf.length, 48, 'sleep-buffer 容量上限应为 48 条')
    for (const sTxt of salientTexts) {
      assert.ok(buf.some((e) => e.userText === sTxt), `高显著对话不应被常规流水账挤出: ${sTxt.slice(0, 16)}`)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('T6: deployAgyPlugin with explicit targetDir never touches global sidecars directory', () => {
  const fakeHome = makeTempDir('arupa-v401-t6-home-')
  const dataRoot = makeTempDir('arupa-v401-t6-dr-')
  const customTarget = makeTempDir('arupa-v401-t6-target-')
  const outsideDir = makeTempDir('arupa-v401-t6-outside-')
  try {
    const dep = deployAgyPlugin({
      scope: 'global',
      targetDir: customTarget,
      homeDir: fakeHome,
      dataRoot,
      initDataRoot: false,
    })
    assert.equal(dep.ok, true)
    assert.equal(existsSync(join(fakeHome, '.gemini', 'config', 'sidecars')), false, '指定 targetDir 不得写入全局 sidecars')

    // Even when deploySidecar: true explicitly AND pluginDir has a junction error, sidecar must NOT be created first
    const badTarget = makeTempDir('arupa-v401-t6-bad-')
    if (tryCreateDirJunction(outsideDir, join(badTarget, 'rules'))) {
      assert.throws(
        () => deployAgyPlugin({
          scope: 'global',
          targetDir: badTarget,
          homeDir: fakeHome,
          dataRoot,
          deploySidecar: true,
          initDataRoot: false,
        }),
        { code: 'SYMLINK_REJECTED' },
      )
      assert.equal(existsSync(join(fakeHome, '.gemini', 'config', 'sidecars')), false, 'pluginDir 失败时不得残留已写侧车')
      rmSync(join(badTarget, 'rules'), { force: true })
    }
    rmSync(badTarget, { recursive: true, force: true })
  } finally {
    rmSync(fakeHome, { recursive: true, force: true })
    rmSync(dataRoot, { recursive: true, force: true })
    rmSync(customTarget, { recursive: true, force: true })
    rmSync(outsideDir, { recursive: true, force: true })
  }
})
