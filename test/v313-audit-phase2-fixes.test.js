/**
 * V3.1.3 Phase 2 全量审计收口回归测试（F-04 / F-05 / F-06 / F-09）：
 *   1. F-04：Heartbeat 静默筹备/整理事务化租约与失败回滚、`--no-silent` 零弹窗侧车、跨平台无注入 agentapi 解析；
 *   2. F-05：跨宿主 `.arupa-writer.lock` 同步/异步重入互斥 + 长驻 LatentEngine 磁盘指纹（dev:ino:mtimeNs:size）热重载防脏覆写；
 *   3. F-06：11 项共享开关全量双向同步、纯 V3 `IDENTITY/CORE.md` 在 `'full'` 模式下实心渲染、Proactive 免重启热挂载；
 *   4. F-09：MCP Stdio 流式单行上限（防无换行大帧 OOM + UTF-8 跨块拼接）、`http-console.js` 精确 `Host:port` / 超时 / 顶层 500 兜底、公开仓路径卫生。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { spawnSync } from 'node:child_process'
import { request as httpRequest } from 'node:http'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolvePaths } from '../lib/paths.js'
import { createLatentEngine } from '../lib/latent-engine.js'
import { loadPersonaIdentity, renderPersonaSection } from '../lib/persona-prompt.js'
import { apply as applyDshPlugin, Config as DshConfig } from '../lib/index.js'
import { createNoopPragmaticEncoder, createStaticTurnGate } from '../lib/ports/core.js'
import { createArupaMcpCore, startStdioServer } from '../lib/mcp/index.js'
import {
  arupaTurnStep,
  deployAgyPlugin,
  isHoldingArupaWriterLock,
  withArupaWriterLock,
  withArupaWriterLockSync,
} from '../lib/agy/index.js'
import {
  inspectRuntimeUiConfig,
  readRuntimeUiConfig,
  startLocalUiServer,
  writeRuntimeUiConfig,
} from '../lib/ui/index.js'
import {
  ackSleepConsolidation,
  evaluateHeartbeatTick,
  readProactiveState,
  recordObsessionClue,
  recordProactiveTurnStop,
  rollbackHeartbeatTrigger,
  writeProactiveState,
} from '../lib/proactive/core.js'

const PKG_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const ARUPA_BIN = join(PKG_ROOT, 'bin', 'arupa.mjs')

function mkV3Root(prefix = 'arupa-p2-') {
  const root = mkdtempSync(join(tmpdir(), prefix))
  const paths = resolvePaths({ dataRoot: root })
  mkdirSync(paths.identity, { recursive: true })
  mkdirSync(join(paths.wiki, '01-SELF'), { recursive: true })
  mkdirSync(join(paths.wiki, '02-BOND'), { recursive: true })
  mkdirSync(join(paths.wiki, '03-INSIGHTS'), { recursive: true })
  mkdirSync(paths.memoryDir, { recursive: true })
  mkdirSync(paths.state, { recursive: true })
  writeFileSync(paths.coreMd, '# CORE\n平静坦诚、有一说一的长期伙伴。\n', 'utf8')
  writeFileSync(
    join(paths.wiki, '02-BOND', '夜谈默契.md'),
    '---\n主题: 夜谈默契\n断言:\n  - "喜欢深夜听雨声聊胶片摄影"\n---\n# 夜谈默契\n',
    'utf8',
  )
  return { root, paths }
}

test('v3.1.3 F-04: Heartbeat 静默动作事务化租约与失败回滚、`--no-silent` 零弹窗侧车与防注入调用', async () => {
  const { root, paths } = mkV3Root('arupa-f04-')
  const fakeHome = mkdtempSync(join(tmpdir(), 'arupa-f04-home-'))
  try {
    const baseMs = Date.parse('2026-12-26T14:00:00+08:00')
    for (let i = 0; i < 3; i++) {
      recordProactiveTurnStop(paths, {
        conversationId: 'conv-f04',
        userText: `第 ${i + 1} 轮：周末想冲洗一卷黑白胶卷`,
        assistantText: '记下了。',
        normalTermination: true,
        nowMs: baseMs - 60 * 60_000 + i * 1000,
      })
    }

    // 1) `--no-silent` (`allowSilent: false`) skips silent_consolidate without burning lease or cooldown
    const skipSilent = evaluateHeartbeatTick(paths, { nowMs: baseMs, allowSilent: false })
    assert.equal(skipSilent.triggered, false)
    assert.equal(readProactiveState(paths).crossHost.lastConsolidateAtMs, 0)
    assert.equal(readProactiveState(paths).crossHost.activeTrigger, null)

    // 2) Full poll triggers silent_consolidate with a 15m lease, NOT committing 6h lastConsolidateAtMs yet
    const tick1 = evaluateHeartbeatTick(paths, { nowMs: baseMs })
    assert.equal(tick1.triggered, true)
    assert.equal(tick1.action, 'silent_consolidate')
    assert.equal(readProactiveState(paths).crossHost.lastConsolidateAtMs, 0, '未 ack 前不得预扣 6 小时冷却')
    assert.equal(readProactiveState(paths).crossHost.activeTrigger?.id, tick1.triggerId)

    // Duplicate poll within 15m lease is blocked
    const dupDuringLease = evaluateHeartbeatTick(paths, { nowMs: baseMs + 60_000 })
    assert.equal(dupDuringLease.triggered, false)

    // Simulated external spawn failure -> rollback releases lease immediately so retry succeeds!
    const rb = rollbackHeartbeatTrigger(paths, { triggerId: tick1.triggerId })
    assert.equal(rb.ok, true)
    assert.equal(rb.rolledBack, true)
    assert.equal(readProactiveState(paths).crossHost.activeTrigger, null)

    const tickRetry = evaluateHeartbeatTick(paths, { nowMs: baseMs + 90_000 })
    assert.equal(tickRetry.triggered, true)
    assert.equal(tickRetry.action, 'silent_consolidate')

    // Ack commits 6h lastConsolidateAtMs and clears activeTrigger
    const ack = ackSleepConsolidation(paths, { upToId: tickRetry.upToId, nowMs: baseMs + 100_000 })
    assert.equal(ack.cleared, 3)
    assert.equal(readProactiveState(paths).crossHost.lastConsolidateAtMs, baseMs + 100_000)
    assert.equal(readProactiveState(paths).crossHost.activeTrigger, null)

    // 3) silent_prep does NOT burn prepCount before recordObsessionClue; rollback preserves prepCount=0
    const obsPath = join(paths.state, 'latent-obsession.json')
    writeFileSync(obsPath, JSON.stringify({
      version: 1,
      state: 'preparing',
      psi: 0.62,
      dim: 1024,
      vObs: null,
      anchorCue: '黑白胶卷冲洗',
      notes: [],
      prepCount: 0,
      createdAt: baseMs - 7200_000,
      updatedAt: baseMs - 3600_000,
      expiresAt: baseMs + 7 * 86_400_000,
      refractoryUntil: null,
    }), 'utf8')

    const prepTick = evaluateHeartbeatTick(paths, { nowMs: baseMs + 120_000 })
    assert.equal(prepTick.triggered, true)
    assert.equal(prepTick.action, 'silent_prep')
    assert.equal(JSON.parse(readFileSync(obsPath, 'utf8')).prepCount, 0, '派发阶段不得提前扣减永久 prepCount')

    // MCP rollback_trigger works and allows immediate re-dispatch
    const ownerCore = createArupaMcpCore({ dataRoot: root, turnGate: createStaticTurnGate({ role: 'owner', source: 'mcp' }) })
    try {
      const mcpRb = await ownerCore.callTool('arupa_heartbeat', { action: 'rollback_trigger', triggerId: prepTick.triggerId })
      assert.equal(mcpRb.isError, undefined)
      assert.equal(mcpRb.structuredContent.rolledBack, true)
    } finally {
      ownerCore.dispose()
    }

    const prepTick2 = evaluateHeartbeatTick(paths, { nowMs: baseMs + 130_000 })
    assert.equal(prepTick2.triggered, true)
    assert.equal(prepTick2.action, 'silent_prep')
    const clueRes = recordObsessionClue(paths, { clue: '冲洗 D-76 显影液标准温度 20°C', nowMs: baseMs + 135_000 })
    assert.equal(clueRes.recorded, true)
    assert.equal(JSON.parse(readFileSync(obsPath, 'utf8')).prepCount, 1, '线索落盘成功后才递增 prepCount')
    assert.equal(readProactiveState(paths).crossHost.activeTrigger, null)

    // 4) Sidecar run-gate.mjs: skips silent popup by default, and rolls back when agentapi fails on proactive_speak
    const dep = deployAgyPlugin({ scope: 'global', homeDir: fakeHome, dataRoot: root })
    const gateScript = join(fakeHome, '.gemini', 'config', 'sidecars', 'arupa-heartbeat', 'run-gate.mjs')
    assert.equal(dep.ok, true)
    const gateSrc = readFileSync(gateScript, 'utf8')
    assert.ok(gateSrc.includes('pageSize: 50'))
    assert.ok(gateSrc.includes('--no-silent'))
    assert.ok(gateSrc.includes('shell: false'))

    // Stage an obsession burst so proactive_speak triggers, and point ARUPA_AGENTAPI_BIN to a failing stub
    const failBin = join(fakeHome, process.platform === 'win32' ? 'fail-agentapi.cmd' : 'fail-agentapi.sh')
    if (process.platform === 'win32') {
      writeFileSync(failBin, '@echo off\r\nexit /b 2\r\n', 'utf8')
    } else {
      writeFileSync(failBin, '#!/bin/sh\nexit 2\n', 'utf8')
      chmodSync(failBin, 0o755)
    }
    const speakNow = Date.now()
    writeProactiveState(paths, {
      lastUserMessageAt: new Date(speakNow - 5 * 3_600_000).toISOString(),
      nextEligibleAt: new Date(speakNow - 60_000).toISOString(),
      unansweredCount: 0,
      paused: false,
      crossHost: {
        nhppClock: { lastEvalMs: speakNow - 600_000, rollbackStreak: 0 },
        lastTurnStartMs: speakNow - 5 * 3_600_000,
        lastTurnStopMs: speakNow - 5 * 3_600_000 + 5000,
      },
    })
    writeFileSync(obsPath, JSON.stringify({
      version: 1,
      state: 'burst',
      psi: 0.92,
      dim: 1024,
      vObs: null,
      anchorCue: '黑白胶卷冲洗',
      notes: [{ text: 'D-76 标准温度 20°C', source: 'prep:clue', at: speakNow - 3600_000 }],
      prepCount: 1,
      createdAt: speakNow - 86_400_000,
      updatedAt: speakNow - 3600_000,
      expiresAt: speakNow + 5 * 86_400_000,
      refractoryUntil: null,
    }), 'utf8')

    const gateRun = spawnSync(process.execPath, [gateScript], {
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        ARUPA_AGENTAPI_BIN: failBin,
        ANTIGRAVITY_LS_ADDRESS: '',
        ANTIGRAVITY_CSRF_TOKEN: '',
      },
    })
    assert.equal(gateRun.status, 1, 'agentapi 失败时 run-gate.mjs 应返回非零退出码')
    assert.equal(readProactiveState(paths).crossHost.activeTrigger, null, 'agentapi 失败后 run-gate.mjs 必须自动回滚 activeTrigger')
    assert.equal(JSON.parse(readFileSync(obsPath, 'utf8')).state, 'burst', '未成功投递时不得消费 burst 执念槽')
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(fakeHome, { recursive: true, force: true })
  }
})

test('v3.1.3 F-05: 跨宿主 `.arupa-writer.lock` 同步/异步重入互斥 + 长驻 LatentEngine 磁盘热重载防脏覆写', async () => {
  const { root, paths } = mkV3Root('arupa-f05-')
  try {
    // 1) Reentrant AsyncLocalStorage lock coordination (async -> sync -> async without self-deadlock)
    let innerHeld = false
    const lockResult = await withArupaWriterLock(paths.state, async () => {
      assert.equal(isHoldingArupaWriterLock(paths.state), true)
      return withArupaWriterLockSync(paths.state, () => {
        innerHeld = isHoldingArupaWriterLock(paths.state)
        return 'ok-reentrant'
      })
    })
    assert.equal(lockResult, 'ok-reentrant')
    assert.equal(innerHeld, true)
    assert.equal(isHoldingArupaWriterLock(paths.state), false)

    // 2) Long-lived DSH engine + external AGY turn-step / obsession / utterance / reset hot-reload
    const dshEngine = createLatentEngine({
      paths,
      getMode: () => 'active',
      isAssociativePrimingEnabled: () => true,
      isSelfUtteranceSeedsEnabled: () => true,
      isObsessionEnabled: () => true,
    })
    const t0 = Date.parse('2026-12-26T18:00:00+08:00')
    const r1 = dshEngine.stepTurn('深夜听着窗外的雨声洗黑白胶片真安静', { agentId: 'dsh-main', now: t0 })
    assert.equal(r1.stepped, true)
    assert.equal(dshEngine.getState().turnCount, 1)

    // External AGY process steps turn 2 on the shared dataRoot
    const gate = createStaticTurnGate({ role: 'owner', source: 'agy-test' })
    const agyRes = await arupaTurnStep({
      paths,
      turnGate: gate,
      userText: '这卷伊尔福 HP5 的颗粒感特别舒服',
      conversationId: 'agy-conv-1',
      stepIdx: 1,
      now: t0 + 10_000,
    })
    assert.equal(agyRes.ok, true)
    assert.equal(agyRes.turnCount, 2)

    // External process also writes an obsession note & an utterance seed
    const extEngine = createLatentEngine({
      paths,
      getMode: () => 'active',
      isSelfUtteranceSeedsEnabled: () => true,
      isObsessionEnabled: () => true,
    })
    extEngine.recordSelfUtterance('HP5 推冲到 1600 的暗部层次确实耐看。', {
      promptText: '这卷伊尔福 HP5 的颗粒感特别舒服',
      now: t0 + 11_000,
    })
    writeFileSync(join(paths.state, 'latent-obsession.json'), JSON.stringify({
      version: 1,
      state: 'preparing',
      psi: 0.64,
      dim: 1024,
      vObs: null,
      anchorCue: '夜谈默契',
      notes: [{ text: '外部进程写入的筹备线索', source: 'prep:clue', at: t0 + 12_000 }],
      prepCount: 1,
      createdAt: t0,
      updatedAt: t0 + 12_000,
      expiresAt: t0 + 5 * 86_400_000,
      refractoryUntil: null,
    }), 'utf8')

    // Long-lived DSH engine MUST immediately observe external turnCount=2, utterances=1, obsession='preparing'
    assert.equal(dshEngine.getState().turnCount, 2, '长驻引擎读状态前必须热重载外部 AGY 步进')
    assert.equal(dshEngine.getSelfUtteranceCount(), 1, '长驻引擎必须热重载外部新增自言种子')
    assert.equal(dshEngine.getObsession({ nowMs: t0 + 15_000 }).state, 'preparing', '长驻引擎必须热重载外部执念更新')

    // Next DSH turn MUST advance from 2 -> 3 (never overwriting disk back to 2!) and preserve external obsession!
    const r3 = dshEngine.stepTurn('下次试试罗顿司得显影液', { agentId: 'dsh-main', now: t0 + 20_000 })
    assert.equal(r3.stepped, true)
    assert.equal(r3.state.turnCount, 3)
    const persistedOnDisk = JSON.parse(readFileSync(join(paths.state, 'latent-state.json'), 'utf8'))
    assert.equal(persistedOnDisk.state.turnCount, 3)
    assert.equal(dshEngine.getObsession({ nowMs: t0 + 20_000 }).notes.length, 1, 'DSH 下一轮步进不得抹除外部执念笔记')

    // External UI reset deletes latent-state.json -> long-lived DSH engine resets cleanly to turnCount=0
    rmSync(join(paths.state, 'latent-state.json'), { force: true })
    rmSync(join(paths.state, 'latent-cycle-samples.json'), { force: true })
    assert.equal(dshEngine.getState().turnCount, 0, '外部重置删除 latent-state.json 后长驻引擎应同步归零')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('v3.1.3 F-06: 纯 V3 CORE.md 默认 full 模式实心渲染、11 项开关双向同步与 Proactive 免重启热挂载', () => {
  const { root, paths } = mkV3Root('arupa-f06-')
  try {
    // 1) Pure V3 persona (only IDENTITY/CORE.md, no legacy SOUL.md / IDENTITY.md) in default 'full' mode
    const ident = loadPersonaIdentity(paths, { assistantName: '星炬', userName: '旅人' }, { includeSnapshot: false })
    assert.equal(ident.loaded, true)
    assert.equal(ident.soul, '')
    assert.equal(ident.identity, '')
    assert.ok(ident.core.includes('平静坦诚'))
    const fullSection = renderPersonaSection(ident, paths.dataRoot, { promptMode: 'full' })
    assert.ok(fullSection.includes('## 核心锚点（CORE.md）'), '纯 V3 人格在默认 full 模式下必须渲染 CORE.md 正文')
    assert.ok(fullSection.includes('平静坦诚、有一说一的长期伙伴'), '必须包含 CORE.md 实际内容而非空壳导语')
    assert.ok(!fullSection.includes('SOUL.md'), '纯 V3 人格导语不应误导模型去读取不存在的 SOUL.md')

    // 2) DSH mount on V3 layout: boot with proactive.enabled=false (0 boot mountProactive calls), V3 K_110 defaults active
    const handlers = {}
    const disposers = []
    const dynamicSections = {}
    let proactiveMountCount = 0
    const fakeCtx = {
      effect: (fn) => {
        const d = fn?.()
        if (typeof d === 'function') disposers.push(d)
      },
      on: (ev, fn) => { handlers[ev] = fn; return () => {} },
      inject: (deps, fn) => {
        const arr = Array.isArray(deps) ? deps : []
        if (arr.includes('systemPrompt')) {
          fn({
            systemPrompt: {
              section: (def) => { dynamicSections[def.name] = def; return () => {} },
              context: (def) => { dynamicSections[def.name] = def; return () => {} },
            },
          })
        } else if (arr.includes('agents') && arr.includes('llm') && String(fn).includes('mountProactive')) {
          proactiveMountCount++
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
      dataRoot: root,
      stateDir: paths.state,
      persona: { assistantName: '星炬', userName: '旅人' },
      proactive: { enabled: false, paused: false },
      factMemory: { enabled: false },
      memory: { enabled: false },
      phases: { enabled: false },
    }
    applyDshPlugin(fakeCtx, dshCfg)
    try {
      assert.equal(proactiveMountCount, 0, '初始关闭 proactive 时启动阶段零挂载开销')
      const uiCfg1 = readRuntimeUiConfig(paths)
      assert.equal(uiCfg1.latent.mode, 'active', '纯 V3 布局未显式覆写时应默认启用 active 模式')
      assert.equal(uiCfg1.latent.associativePriming, true, '纯 V3 布局应默认对齐 K_110 C1')
      assert.equal(uiCfg1.latent.selfUtteranceSeeds, true, '纯 V3 布局应默认对齐 K_110 C2')
      assert.equal(uiCfg1.latent.includeUtterancePrompt, true, '纯 V3 布局应默认对齐 K_110 C2b (Q->A)')
      assert.equal(uiCfg1.latent.semanticBridge, true, '纯 V3 布局应默认启用 M3 Term-RI')
      assert.equal(uiCfg1.latent.nonlinearDynamics, true, '纯 V3 布局应默认启用 M4')

      // External `arupa ui` toggles proactive.enabled=true and latent.associativePriming=false
      writeRuntimeUiConfig(paths, {
        proactive: { enabled: true },
        latent: { associativePriming: false },
      })
      const inspected = inspectRuntimeUiConfig(paths)
      assert.equal(inspected.hasAssociativePriming, true)
      assert.equal(inspected.hasIncludeUtterancePrompt, true)

      // Trigger settings refresh / dynamic tail evaluation without restarting DSH -> proactive hot-mounts once!
      dynamicSections['arupa-latent-priming']?.text?.({ messages: [{ role: 'user', content: '你好' }] })
      assert.equal(proactiveMountCount, 1, '运行时通过共享配置开启 proactive 后应免重启热挂载且仅挂载一次')

      // Unrelated DSH setting change must NOT clobber external associativePriming=false or proactive.enabled=true
      dshCfg.devMode = { enabled: true }
      handlers['settings/document-updated']?.('arupa')
      assert.equal(readRuntimeUiConfig(paths).latent.associativePriming, false)
      assert.equal(readRuntimeUiConfig(paths).proactive.enabled, true)

      // Explicit DSH latent switch mutation syncs cleanly into arupa-ui-config.json
      dshCfg.latent = { semanticBridge: false, includeUtterancePrompt: false }
      handlers['settings/document-updated']?.('arupa')
      const afterDshMut = readRuntimeUiConfig(paths)
      assert.equal(afterDshMut.latent.semanticBridge, false, 'DSH 修改 semanticBridge 必须同步至共享配置')
      assert.equal(afterDshMut.latent.includeUtterancePrompt, false, 'DSH 修改 includeUtterancePrompt 必须同步至共享配置')
      assert.equal(afterDshMut.latent.associativePriming, false, '未变动的外部开关必须保持原值')

      // 3) Real Schemastery Config({ dataRoot }) mount on a fresh V3 WIKI/ persona must ALSO activate Pharos K_110 (not V2 shadow!)
      const { root: realRoot, paths: realPaths } = mkV3Root('arupa-f06-realcfg-')
      const realDisposers = []
      try {
        const realParsedCfg = DshConfig({
          dataRoot: realRoot,
          stateDir: realPaths.state,
          proactive: { enabled: false },
          factMemory: { enabled: false },
          memory: { enabled: false },
          phases: { enabled: false },
        })
        applyDshPlugin({
          effect: (fn) => { const d = fn?.(); if (typeof d === 'function') realDisposers.push(d) },
          on: () => () => {},
          inject: () => {},
          get: () => null,
        }, realParsedCfg)
        const realPresence = JSON.parse(readFileSync(join(realPaths.state, 'views', 'presence.json'), 'utf8'))
        assert.equal(realPresence.layout, 'v3')
        const realUiCfg = readRuntimeUiConfig(realPaths)
        assert.equal(realUiCfg.latent.mode, 'active', '真实 Config() 挂载 V3 WIKI/ 人格时必须激活 active 模式而非 V2 shadow')
        assert.equal(realUiCfg.latent.associativePriming, true)
        assert.equal(realUiCfg.latent.selfUtteranceSeeds, true)
        assert.equal(realUiCfg.latent.includeUtterancePrompt, true)
      } finally {
        for (const d of realDisposers) { try { d() } catch { /* ignore */ } }
        rmSync(realRoot, { recursive: true, force: true })
      }
    } finally {
      for (const d of disposers) { try { d() } catch { /* ignore */ } }
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('v3.1.3 F-09: MCP Stdio 单行长度上限 + UTF-8 跨块拼接、`http-console` 精确端口/顶层 500 兜底与源码路径卫生', async () => {
  const { root, paths } = mkV3Root('arupa-f09-')
  try {
    // 1) MCP Stdio bounded line reader: rejects >1 KB single line without OOM and recovers on next valid JSON-RPC line
    const core = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'stdio-test' }),
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
    })
    const input = new PassThrough()
    const output = new PassThrough()
    let rawOut = ''
    output.setEncoding('utf8')
    output.on('data', (chunk) => { rawOut += chunk })

    const stdio = startStdioServer(core, { input, output, maxLineBytes: 1024 })
    try {
      // Overlong line without newline across multiple chunks, followed by \n
      input.write(Buffer.alloc(700, 0x61))
      input.write(Buffer.alloc(700, 0x62))
      input.write('\n')

      // Valid request containing multi-byte UTF-8 CJK split mid-character across two Buffer chunks
      const validReq = JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'ping', params: { note: '星炬无相' } }) + '\n'
      const validBuf = Buffer.from(validReq, 'utf8')
      const cjkIdx = validBuf.indexOf(Buffer.from('星', 'utf8'))
      assert.ok(cjkIdx > 0)
      input.write(validBuf.subarray(0, cjkIdx + 1)) // split inside 3-byte UTF-8 '星'
      input.write(validBuf.subarray(cjkIdx + 1))
      input.end()

      await stdio.drain()
      const responses = rawOut.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
      assert.equal(responses.length, 2)
      assert.equal(responses[0].error?.code, -32700)
      assert.match(responses[0].error?.message ?? '', /Line too large/)
      assert.equal(responses[1].id, 42)
      assert.deepEqual(responses[1].result, {})
    } finally {
      stdio.close()
      core.dispose()
    }

    // 2) http-console.js: exact Host:port check, server timeouts, and top-level 500 catch boundary
    let injectUnhandledThrow = false
    const srv = await startLocalUiServer({
      paths,
      host: '127.0.0.1',
      port: 0,
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
      actionHandler: async (args) => {
        if (injectUnhandledThrow) throw new Error('simulated-unhandled-rpc-crash')
        const { handleUiAction } = await import('../lib/ui/index.js')
        return handleUiAction(args)
      },
    })
    try {
      const token = /#token=([0-9a-f]+)/.exec(srv.launchUrl)[1]

      const sendRawHost = (hostHeader) => new Promise((resolveStatus, reject) => {
        const req = httpRequest({
          hostname: '127.0.0.1',
          port: srv.port,
          path: '/',
          method: 'GET',
          headers: { Host: hostHeader },
        }, (res) => { res.resume(); resolveStatus(res.statusCode) })
        req.on('error', reject)
        req.end()
      })

      assert.equal(await sendRawHost(`127.0.0.1:${srv.port}`), 200)
      assert.equal(await sendRawHost(`localhost:${srv.port}`), 200)
      assert.equal(await sendRawHost(`127.0.0.1:${srv.port === 65535 ? 65534 : srv.port + 1}`), 403, '错误端口的 Host 头必须 403 拒绝')
      assert.equal(await sendRawHost('127.0.0.1'), 403, '非 80 绑定端口缺失端口号的 Host 头必须 403 拒绝')

      // Trigger unserializable BigInt in RPC response -> top-level catch boundary prevents UnhandledRejection crash & returns 500 JSON
      injectUnhandledThrow = true
      const r500 = await fetch(`${srv.baseUrl}/api/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Arupa-UI-Token': token },
        body: JSON.stringify({ action: 'load_state' }),
      })
      assert.equal(r500.status, 500)
      const errBody = await r500.json()
      assert.equal(errBody.ok, false)
      assert.equal(errBody.code, 'INTERNAL_ERROR')

      // Server remains alive after 500
      injectUnhandledThrow = false
      const rAlive = await fetch(`${srv.baseUrl}/`)
      assert.equal(rAlive.status, 200)
    } finally {
      await srv.close()
    }

    // 3) Source tree path hygiene: zero hardcoded local developer home path in lib/, bin/, scripts/, test/
    const walkFiles = (dir, acc = []) => {
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, ent.name)
        if (ent.isDirectory()) walkFiles(p, acc)
        else if (/\.(?:m?js|ps1|json|yml)$/i.test(ent.name)) acc.push(p)
      }
      return acc
    }
    const leaked = []
    const forbiddenPrefix = ['C:', 'Users', 'ddt'].join('\\')
    for (const sub of ['lib', 'bin', 'scripts', 'test']) {
      for (const f of walkFiles(join(PKG_ROOT, sub))) {
        const content = readFileSync(f, 'utf8')
        if (content.includes(forbiddenPrefix)) leaked.push(f)
      }
    }
    assert.deepEqual(leaked, [], `源码树不得残留开发者本机用户路径: ${leaked.join(', ')}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
