/**
 * Phase 3.0-B · 单包多入口 + 零依赖 MCP Server（Stdio + Streamable HTTP）+ 第 6 端口 PragmaticEncoderPort（B1 – B5）
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { PassThrough } from 'node:stream'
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
import { dirname, join, resolve } from 'node:path'

import { PACKAGE_ROOT, resolvePaths } from '../lib/paths.js'
import { createLatentEngine } from '../lib/latent-engine.js'
import { openMemoryStore } from '../lib/memory/index.js'
import {
  createStaticTurnGate,
  createPragmaticEncoderPort,
  createNoopPragmaticEncoder,
  resolveJepaRuntimeDir,
  extractIntrinsic13,
  fuseM3AndPragmaticScores,
  DEFAULT_JEPA_MODEL_ID,
  DEFAULT_JEPA_MODEL_FILE,
  DEFAULT_JEPA_TOKENIZER_FILE,
  DEFAULT_JEPA_MANIFEST_FILE,
  JEPA_INTRINSIC_DIM,
} from '../lib/ports/index.js'
import {
  createUnigramTokenizerFromJson,
  loadUnigramTokenizerFile,
} from '../lib/ports/unigram-tokenizer.js'
import {
  MCP_PROTOCOL_VERSION,
  generateAuthToken,
  isStrongToken,
  verifyBearerToken,
  createArupaMcpCore,
  createJsonRpcDispatcher,
  startStdioServer,
  startHttpServer,
} from '../lib/mcp/index.js'

function makeTempDir(prefix = 'arupa-b-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

function writeFile(filePath, content) {
  mkdirSync(join(filePath, '..'), { recursive: true })
  writeFileSync(filePath, content, 'utf8')
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function tryCreateDirJunction(target, linkPath) {
  try {
    symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
    return true
  } catch (err) {
    if (err?.code === 'EPERM' || err?.code === 'EACCES') return false
    throw err
  }
}

function seedArupaRoot(root) {
  writeFile(join(root, 'IDENTITY', 'CORE.md'), '# CORE\n客观克制的协作伙伴。\n')
  writeFile(join(root, 'WIKI', '01-SELF', '边界.md'), '---\n断言:\n  - 坚持事实与可复盘证据\n---\n# 边界\n核心边界。\n')
  writeFile(join(root, 'WIKI', '02-BOND', '节奏.md'), '---\n断言:\n  - 对话简洁直接\n---\n# 节奏\n协作节奏。\n')
  writeFile(
    join(root, 'RUNTIME', 'manas-system', 'data', 'manas-latent', '2026-12-20.json'),
    JSON.stringify({
      cycleDate: '2026-12-20',
      postureCentroid: [0.2, -0.1, 0.3, 0.1, -0.05, 0.15],
      postureSpread: [0.25, 0.3, 0.28, 0.35, 0.3, 0.26],
    }),
  )
  const paths = resolvePaths({ dataRoot: root })
  const store = openMemoryStore(paths.memoryDb)
  store.insert({
    subject: '用户',
    predicate: '相机',
    object: '尼康 FM2 胶片机',
    type: 'fact',
    quote: '我平时带尼康 FM2 出门扫街',
    source_ref: 'session:seed',
    confidence: 0.95,
  })
  store.close()
  return paths
}

test('B1: 单包多入口 exports/bin/files 与 K_110 opt-in includePrompt:true（默认单句兼容）', async () => {
  const pkg = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.exports['./core'], './lib/core.js')
  assert.equal(pkg.exports['./mcp'], './lib/mcp/index.js')
  assert.equal(pkg.bin.arupa, './bin/arupa.mjs')
  assert.equal(pkg.bin['arupa-mcp'], './bin/arupa-mcp.mjs')
  assert.ok(pkg.files.includes('bin/'), 'package.json files 必须包含 bin/')
  assert.ok(existsSync(join(PACKAGE_ROOT, 'bin', 'arupa.mjs')))
  assert.ok(existsSync(join(PACKAGE_ROOT, 'bin', 'arupa-mcp.mjs')))

  const coreMod = await import('../lib/core.js')
  assert.equal(typeof coreMod.createLatentEngine, 'function')
  assert.equal(typeof coreMod.createPragmaticEncoderPort, 'function')
  assert.equal(typeof coreMod.planMigration, 'function')
  assert.equal(typeof coreMod.openMemoryStore, 'function')

  const mcpMod = await import('../lib/mcp/index.js')
  assert.equal(mcpMod.MCP_PROTOCOL_VERSION, '2025-03-26')
  assert.equal(typeof mcpMod.startHttpServer, 'function')
  assert.equal(typeof mcpMod.startStdioServer, 'function')

  // K_110 C2b Q->A paired self-demonstration (backward-compatible opt-in on selectUtterancesForAgent)
  const root = makeTempDir('arupa-b1-')
  try {
    const paths = resolvePaths({ dataRoot: root })
    const engine = createLatentEngine({
      paths,
      getMode: () => 'active',
      isSelfUtteranceSeedsEnabled: () => true,
      enableEventLog: false,
    })
    const t0 = Date.parse('2026-12-25T10:00:00Z')
    engine.stepTurn('线上告警炸锅了好焦虑', { now: t0 })
    engine.recordSelfUtterance('先稳住呼吸，把报错栈最顶上三行贴出来我们逐条排。', {
      promptText: '线上告警炸锅了好焦虑',
      now: t0 + 1000,
    })
    for (let i = 1; i <= 4; i++) {
      engine.stepTurn(`常规进度确认第 ${i} 轮`, { now: t0 + (i + 1) * 60_000 })
    }
    const suffixPlain = engine.selectUtterancesForAgent(null, { query: '线上告警又来了好焦虑', minResonance: 0.0 })
    assert.ok(!suffixPlain.includes('对方提及「'), '默认保持既有单句格式向后兼容')
    const suffixQa = engine.selectUtterancesForAgent(null, { query: '线上告警又来了好焦虑', minResonance: 0.0, includePrompt: true })
    assert.ok(suffixQa.includes('对方提及「线上告警炸锅了好焦虑」时，曾回应：'), `显式 includePrompt:true 应输出 K_110 Q->A 配对: ${suffixQa}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('B2: PragmaticEncoderPort 默认开启、13D 韵律特征、active 融合与全路径无损降级', async () => {
  // 1) Pure-JS 13D prosodic waveform extractor
  const f1 = extractIntrinsic13('今天天气真不错！你打算出门拍胶片吗？')
  assert.ok(f1 instanceof Float32Array && f1.length === JEPA_INTRINSIC_DIM)
  for (let i = 0; i < f1.length; i++) assert.ok(Number.isFinite(f1[i]))
  assert.equal(f1[11], 1, '含感叹/问号应触发强语气位')
  const fEmpty = extractIntrinsic13('')
  assert.equal(fEmpty.every((v) => v === 0), true)

  // 2) M3 + pragmatic fusion preserves M3 when pragmaticCos absent/invalid
  assert.equal(fuseM3AndPragmaticScores(0.42, null), 0.42)
  assert.equal(fuseM3AndPragmaticScores(0.42, Number.NaN), 0.42)
  assert.ok(Math.abs(fuseM3AndPragmaticScores(0.4, 0.8, { alpha: 0.25 }) - 0.5) < 1e-9)

  // 3) Disabled -> noop m3-fallback
  const disabled = createPragmaticEncoderPort({ enabled: false })
  assert.equal(await disabled.ready(), false)
  assert.equal(disabled.status().enabled, false)
  assert.equal(disabled.status().mode, 'm3-fallback')
  assert.equal(await disabled.encodeContext(['a'], 'b'), null)
  const noop = createNoopPragmaticEncoder('disabled')
  assert.equal(noop.status().reason, 'disabled')
  const noopCustom = createNoopPragmaticEncoder('C:\\Users\\Alice\\secret')
  assert.equal(noopCustom.status().reason, 'disabled', '非白名单 reason 必须脱敏收敛')

  // 4) Missing dir -> fail-soft m3-fallback (never throws)
  const emptyHome = makeTempDir('arupa-b2-empty-')
  try {
    const missing = createPragmaticEncoderPort({ homeDir: emptyHome })
    assert.equal(missing.status().enabled, true, '默认 enabled 必须为 true')
    assert.equal(await missing.ready(), false)
    assert.equal(missing.status().degraded, true)
    assert.equal(missing.status().mode, 'm3-fallback')
  } finally {
    rmSync(emptyHome, { recursive: true, force: true })
  }

  // 5) Real dir with valid manifest SHA-256 + symlink/junction rejection + tampered hash
  const rtDir = makeTempDir('arupa-b2-rt-')
  const realOut = makeTempDir('arupa-b2-out-')
  const linkHolder = makeTempDir('arupa-b2-link-')
  try {
    const modelBytes = Buffer.from('FAKE-ONNX-MODEL-BYTES')
    const tokBytes = Buffer.from('{"version":"1.0"}')
    writeFileSync(join(rtDir, DEFAULT_JEPA_MODEL_FILE), modelBytes)
    writeFileSync(join(rtDir, DEFAULT_JEPA_TOKENIZER_FILE), tokBytes)
    writeFileSync(join(rtDir, DEFAULT_JEPA_MANIFEST_FILE), JSON.stringify({
      modelId: 'test-e52-int8',
      files: {
        [DEFAULT_JEPA_MODEL_FILE]: sha256(modelBytes),
        [DEFAULT_JEPA_TOKENIZER_FILE]: sha256(tokBytes),
      },
    }))
    const valid = resolveJepaRuntimeDir({ runtimeDir: rtDir })
    assert.equal(valid.found, true)
    assert.equal(valid.modelId, 'test-e52-int8')

    // Junction runtimeDir MUST be rejected
    const juncDir = join(linkHolder, 'jepa-junc')
    if (tryCreateDirJunction(rtDir, juncDir)) {
      const rej = resolveJepaRuntimeDir({ runtimeDir: juncDir })
      assert.equal(rej.found, false)
      assert.equal(rej.reason, 'symlink-rejected')
    }

    // Tampered model -> hash-mismatch fail-soft
    writeFileSync(join(rtDir, DEFAULT_JEPA_MODEL_FILE), Buffer.from('TAMPERED!'))
    const badHash = resolveJepaRuntimeDir({ runtimeDir: rtDir })
    assert.equal(badHash.found, false)
    assert.ok(badHash.reason.startsWith('hash-mismatch:'))
    const encBad = createPragmaticEncoderPort({ runtimeDir: rtDir })
    assert.equal(await encBad.ready(), false)
    assert.equal(encBad.status().mode, 'm3-fallback')

    // Active mocked sessionFactory -> L2-normalized 256D vector & cosineScore
    const vecA = new Float32Array(256); vecA[0] = 3; vecA[1] = 4
    const active = createPragmaticEncoderPort({
      sessionFactory: async () => ({
        run: async () => ({ z_pred: { data: vecA } }),
      }),
    })
    assert.equal(await active.ready(), true)
    assert.equal(active.status().mode, 'jepa-onnx')
    assert.equal(active.status().degraded, false)
    const emb = await active.encodeTarget('测试句')
    assert.ok(emb instanceof Float32Array && emb.length === 256)
    const norm = Math.sqrt(emb.reduce((s, v) => s + v * v, 0))
    assert.ok(Math.abs(norm - 1) < 1e-6, `输出向量必须 L2 归一化: norm=${norm}`)
    assert.ok(Math.abs((await active.cosineScore('问', '答')) - 1) < 1e-6)
    active.dispose()
    assert.equal(await active.ready(), false)

    // Throwing sessionFactory -> fail-soft m3-fallback
    const boom = createPragmaticEncoderPort({
      sessionFactory: async () => { throw new Error('ORT_BOOM') },
    })
    assert.equal(await boom.ready(), false)
    assert.equal(boom.status().mode, 'm3-fallback')
    assert.equal(boom.status().reason, 'init-failed', '原始异常消息不得透出到 status.reason')
  } finally {
    rmSync(rtDir, { recursive: true, force: true })
    rmSync(realOut, { recursive: true, force: true })
    rmSync(linkHolder, { recursive: true, force: true })
  }
})

test('B3: MCP 6 工具（含 WAL 现开鲜读 & provenance）、4 Resources、3 Prompts 与观测者效应', async () => {
  const root = makeTempDir('arupa-b3-')
  try {
    const paths = seedArupaRoot(root)
    let llmCalls = 0
    const mockLlm = {
      async call() {
        llmCalls++
        return { text: '此刻保持克制而清晰的观察。', usedModel: 'mock-llm' }
      },
    }
    const core = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      pragmaticEncoder: createNoopPragmaticEncoder('test-disabled'),
      llmPort: mockLlm,
    })

    // recall_memory sees seed fact
    const r1 = await core.callTool('recall_memory', { query: '尼康 FM2' })
    assert.equal(r1.isError, undefined)
    assert.ok(r1.structuredContent.count >= 1)
    assert.ok(r1.content[0].text.includes('尼康 FM2'))

    // External WAL write is IMMEDIATELY visible (fresh-open readonly SQLite)
    const ext = openMemoryStore(paths.memoryDb)
    const newId = ext.insert({
      subject: '用户',
      predicate: '显影液',
      object: 'D-76',
      type: 'fact',
      quote: '黑白胶卷用 D-76 冲洗',
      source_ref: 'session:external',
      confidence: 0.9,
    })
    ext.close()
    const gNew = await core.callTool('memory_get', { id: newId })
    assert.equal(gNew.structuredContent.found, true)
    assert.ok(gNew.content[0].text.includes('D-76'))
    assert.ok(gNew.content[0].text.includes('session:external'))

    // memory_remember enforces provenance
    const noQuote = await core.callTool('memory_remember', {
      subject: '用户', predicate: '饮料', object: '美式', source_ref: 's1',
    })
    assert.equal(noQuote.isError, true)
    assert.ok(noQuote.content[0].text.includes('PROVENANCE_REQUIRED'))
    const okRem = await core.callTool('memory_remember', {
      subject: '用户', predicate: '饮料', object: '热美式', type: 'preference',
      quote: '早上只喝热美式', source_ref: 'session:2',
    })
    assert.equal(okRem.structuredContent.ok, true)
    assert.equal(okRem.structuredContent.action, 'inserted')

    // memory_revise supersede & archive (non-destructive)
    const rev = await core.callTool('memory_revise', {
      id: okRem.structuredContent.id, action: 'supersede',
      new_object: '冰美式', quote: '夏天改喝冰美式了', source_ref: 'session:3',
    })
    assert.equal(rev.structuredContent.ok, true)
    const oldCheck = await core.callTool('memory_get', { id: okRem.structuredContent.id })
    assert.equal(oldCheck.structuredContent.found, true, 'supersede 绝不物理删除旧记录')
    assert.equal(oldCheck.structuredContent.record.superseded_by, rev.structuredContent.id)
    const arch = await core.callTool('memory_revise', { id: rev.structuredContent.id, action: 'archive' })
    assert.equal(arch.structuredContent.ok, true)

    // arupa_health leaks ZERO host paths or quotes
    const health = await core.callTool('arupa_health', {})
    const healthStr = JSON.stringify(health.structuredContent)
    assert.equal(health.structuredContent.factMemoryReady, true)
    assert.equal(health.structuredContent.layout, 'v3')
    assert.ok(!healthStr.includes(root), 'arupa_health 绝不得泄漏 dataRoot 路径')
    assert.ok(!healthStr.includes('尼康 FM2'), 'arupa_health 绝不得泄漏记忆原话/内容')

    // arupa_observe geometric (0 LLM) & prose (ephemeral, non-mutating)
    const obsGeo = await core.callTool('arupa_observe', { mode: 'geometric', includeManas: true })
    assert.equal(obsGeo.structuredContent.ok, true)
    assert.equal(llmCalls, 0)
    assert.ok(obsGeo.structuredContent.manas.length === 1)
    assert.ok(!JSON.stringify(obsGeo.structuredContent).includes(root))

    const obsProse = await core.callTool('arupa_observe', { mode: 'prose' })
    assert.equal(obsProse.structuredContent.ephemeral, true)
    assert.equal(llmCalls, 1)
    assert.ok(obsProse.content[0].text.includes('克制'))

    // 4 Resources & 3 Prompts
    const rCore = await core.readResource('arupa://core')
    assert.ok(rCore.contents[0].text.includes('客观克制'))
    const rWiki = await core.readResource('arupa://wiki/index')
    const wikiJson = JSON.parse(rWiki.contents[0].text)
    assert.equal(wikiJson.layout, 'v3')
    assert.ok(wikiJson.docCount >= 2)
    assert.ok(!rWiki.contents[0].text.includes(root))
    const rSnap = await core.readResource('arupa://observe/snapshot')
    assert.ok(JSON.parse(rSnap.contents[0].text).dwellingText.length > 0)
    const rManas = await core.readResource('arupa://observe/manas')
    assert.equal(JSON.parse(rManas.contents[0].text).cycles.length, 1)

    assert.equal(core.prompts.length, 4)
    assert.ok(core.getPrompt('observe', { mode: 'geometric' }).messages[0].content.text.includes('arupa_observe'))
    core.dispose()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('B4: MCP 安全对抗套件（非回环拒绑、Token 鉴权、Origin/Host 防 DNS Rebinding、拒 SSE、413、TurnGate fail-closed）', async () => {
  const root = makeTempDir('arupa-b4-')
  try {
    const paths = seedArupaRoot(root)
    const ownerCore = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
    })

    // Reject non-loopback bind & weak token
    await assert.rejects(() => startHttpServer(ownerCore, { host: '0.0.0.0', port: 0 }), /MCP_NON_LOOPBACK_REJECTED/)
    await assert.rejects(() => startHttpServer(ownerCore, { host: '127.0.0.1', port: 0, token: 'short' }), /MCP_TOKEN_WEAK/)

    const token = generateAuthToken()
    assert.equal(verifyBearerToken(`Bearer ${token}`, token), true)
    assert.equal(verifyBearerToken(`Bearer ${token}x`, token), false)
    assert.equal(verifyBearerToken('Basic abc', token), false)

    const srv = await startHttpServer(ownerCore, { host: '127.0.0.1', port: 0, token })
    try {
      // 1) Missing Bearer token -> 401
      const r401 = await fetch(srv.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      })
      assert.equal(r401.status, 401)

      // 2) Origin header -> 403
      const rOrigin = await fetch(srv.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      })
      assert.equal(rOrigin.status, 403)

      // 3) Legacy GET /sse -> 405
      const rSse = await fetch(`http://127.0.0.1:${srv.port}/sse`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      })
      assert.equal(rSse.status, 405)

      // 4) Spoofed Host header -> 403 (via node:http since fetch restricts Host override)
      const { request } = await import('node:http')
      const hostStatus = await new Promise((resolveStatus, reject) => {
        const req = request({
          hostname: '127.0.0.1',
          port: srv.port,
          path: '/mcp',
          method: 'POST',
          headers: {
            Host: 'evil.rebind:80',
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        }, (res) => { res.resume(); resolveStatus(res.statusCode) })
        req.on('error', reject)
        req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }))
      })
      assert.equal(hostStatus, 403)

      // 5) Oversized body (> 1 MB) -> 413
      const r413 = await fetch(srv.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', pad: 'x'.repeat(1024 * 1024 + 64) }),
      })
      assert.equal(r413.status, 413)

      // 6) Valid POST /mcp initialize & notification -> 200 / 202
      const rInit = await fetch(srv.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      })
      assert.equal(rInit.status, 200)
      assert.equal(rInit.headers.get('mcp-protocol-version'), MCP_PROTOCOL_VERSION)
      const initJson = await rInit.json()
      assert.equal(initJson.result.protocolVersion, MCP_PROTOCOL_VERSION)

      const rNotif = await fetch(srv.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      })
      assert.equal(rNotif.status, 202)
    } finally {
      await srv.close()
    }

    // 7) TurnGate fail-closed on peer_bot / handoff / unknown / readonly
    for (const badRole of ['peer_bot', 'handoff', 'guest', '']) {
      const restricted = createArupaMcpCore({
        paths,
        turnGate: createStaticTurnGate({ role: badRole, source: 'test' }),
        pragmaticEncoder: createNoopPragmaticEncoder('off'),
      })
      const disp = createJsonRpcDispatcher(restricted)
      const wRes = await restricted.callTool('memory_remember', {
        subject: 'a', predicate: 'b', object: 'c', quote: 'q', source_ref: 's',
      })
      assert.equal(wRes.isError, true)
      assert.ok(wRes.content[0].text.includes('PERMISSION_DENIED'), `role=${badRole} 必须拒写`)
      const oRes = await restricted.callTool('arupa_observe', {})
      assert.equal(oRes.isError, true)
      assert.ok(oRes.content[0].text.includes('PERMISSION_DENIED'), `role=${badRole} 必须拒 observe`)
      if (badRole !== 'readonly') {
        const rr = await disp({ jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: 'arupa://core' } })
        assert.equal(rr.error?.code, -32001, `role=${badRole} 必须拒读私有资源`)
      }
      restricted.dispose()
    }
    const roCore = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'readonly', source: 'test' }),
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
    })
    assert.equal((await roCore.callTool('memory_remember', { subject: 'a', predicate: 'b', object: 'c', quote: 'q', source_ref: 's' })).isError, true)
    assert.equal((await roCore.callTool('arupa_observe', {})).isError, true)
    roCore.dispose()
    ownerCore.dispose()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('B5: Stdio JSON-RPC 2.0 端到端、损坏 SQLite 无损降级与 bin/ CLI 冒烟', async () => {
  const root = makeTempDir('arupa-b5-')
  const corruptRoot = makeTempDir('arupa-b5-bad-')
  try {
    const paths = seedArupaRoot(root)
    // 1) In-process Stdio stream test
    const input = new PassThrough()
    const output = new PassThrough()
    const lines = []
    output.on('data', (chunk) => {
      for (const l of chunk.toString('utf8').split(/\r?\n/)) {
        if (l.trim()) lines.push(JSON.parse(l))
      }
    })
    const core = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'stdio' }),
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
    })
    const stdio = startStdioServer(core, { input, output })
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`)
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`)
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' })}\n`)
    await new Promise((r) => setTimeout(r, 80))
    stdio.close()
    core.dispose()
    assert.equal(lines.length, 3)
    assert.equal(lines[0].result.protocolVersion, MCP_PROTOCOL_VERSION)
    assert.equal(lines[1].result.tools.length, 12)
    assert.deepEqual(lines[2].result, {})

    // 2) Corrupt SQLite degrades gracefully without crashing
    writeFile(join(corruptRoot, 'RUNTIME', 'memory', 'memory.db'), 'NOT-A-VALID-SQLITE-DATABASE')
    const badCore = createArupaMcpCore({
      dataRoot: corruptRoot,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
    })
    const hBad = await badCore.callTool('arupa_health', {})
    assert.equal(hBad.structuredContent.ok, true)
    assert.equal(hBad.structuredContent.degraded, true)
    assert.equal(hBad.structuredContent.factMemoryReady, false)
    const rBad = await badCore.callTool('recall_memory', { query: 'test' })
    assert.equal(rBad.isError, true)
    assert.ok(rBad.content[0].text.includes('MEMORY_UNAVAILABLE'))
    badCore.dispose()

    // 3) bin/arupa.mjs health --json subprocess smoke test
    const arupaCli = resolve(PACKAGE_ROOT, 'bin', 'arupa.mjs')
    const cliOut = spawnSync(process.execPath, [arupaCli, 'health', '--data-root', root, '--no-jepa', '--json'], {
      encoding: 'utf8',
    })
    assert.equal(cliOut.status, 0, cliOut.stderr || cliOut.stdout)
    const cliHealth = JSON.parse(cliOut.stdout)
    assert.equal(cliHealth.ok, true)
    assert.equal(cliHealth.factMemoryReady, true)
    assert.equal(cliHealth.jepa.mode, 'm3-fallback')

    // 4) bin/arupa-mcp.mjs --stdio subprocess smoke test (no stray stdout noise, fail-fast on exit)
    const mcpCli = resolve(PACKAGE_ROOT, 'bin', 'arupa-mcp.mjs')
    const mcpResp = await new Promise((resolveMsg, reject) => {
      const child = spawn(process.execPath, [mcpCli, '--stdio', '--data-root', root, '--no-jepa'], {
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      let buf = ''
      let errBuf = ''
      let settled = false
      const done = (fn, val) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try { child.kill('SIGKILL') } catch { /* ignore */ }
        try { child.stdin?.destroy() } catch { /* ignore */ }
        try { child.stdout?.destroy() } catch { /* ignore */ }
        try { child.stderr?.destroy() } catch { /* ignore */ }
        child.unref()
        fn(val)
      }
      const timer = setTimeout(() => done(reject, new Error(`stdio CLI timeout: ${errBuf}`)), 5000)
      child.stdout.on('data', (d) => {
        buf += d.toString('utf8')
        if (buf.includes('\n')) done(resolveMsg, buf.split('\n')[0])
      })
      child.stderr.on('data', (d) => { errBuf += d.toString('utf8') })
      child.on('error', (err) => done(reject, err))
      child.on('exit', (code) => done(reject, new Error(`stdio CLI exited ${code}: ${errBuf}`)))
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping' })}\n`)
    })
    assert.deepEqual(JSON.parse(mcpResp), { jsonrpc: '2.0', id: 9, result: {} })
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(corruptRoot, { recursive: true, force: true })
  }
})

test('B6: L3 安全审计回归（manifest fail-closed、未校验侧载拒导、dispose 竞态、state 解包、JEPA 重排、祖先 junction、health 门控、CLI --token-file）', async () => {
  // 1) Noop cosineScore MUST return null so fuseM3AndPragmaticScores keeps M3 intact
  const noop = createNoopPragmaticEncoder('off')
  assert.equal(await noop.cosineScore('a', 'b'), null)
  assert.equal(fuseM3AndPragmaticScores(0.8, await noop.cosineScore('a', 'b')), 0.8)

  // 2) Missing manifest.json MUST fail closed when verifyHashes=true
  const noManDir = makeTempDir('arupa-b6-noman-')
  try {
    writeFileSync(join(noManDir, DEFAULT_JEPA_MODEL_FILE), Buffer.from('M'))
    writeFileSync(join(noManDir, DEFAULT_JEPA_TOKENIZER_FILE), Buffer.from('{}'))
    const res = resolveJepaRuntimeDir({ runtimeDir: noManDir })
    assert.equal(res.found, false)
    assert.equal(res.reason, 'manifest-missing')

    // Unverified sidecar node_modules/onnxruntime-node/dist/index.js MUST NOT be dynamically imported
    const markerFile = join(noManDir, 'PWNED.txt')
    const sidecarEntry = join(noManDir, 'node_modules', 'onnxruntime-node', 'dist', 'index.js')
    writeFile(sidecarEntry, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(markerFile)}, 'pwned'); export default {};`)
    const mBytes = readFileSync(join(noManDir, DEFAULT_JEPA_MODEL_FILE))
    const tBytes = readFileSync(join(noManDir, DEFAULT_JEPA_TOKENIZER_FILE))
    writeFileSync(join(noManDir, DEFAULT_JEPA_MANIFEST_FILE), JSON.stringify({
      modelId: 'test',
      files: {
        [DEFAULT_JEPA_MODEL_FILE]: sha256(mBytes),
        [DEFAULT_JEPA_TOKENIZER_FILE]: sha256(tBytes),
      },
    }))
    const enc = createPragmaticEncoderPort({
      runtimeDir: noManDir,
      tokenizer: { encode: () => ({ inputIds: [1], attentionMask: [1] }) },
    })
    assert.equal(await enc.ready(), false)
    assert.equal(enc.status().reason, 'sidecar-hash-missing')
    assert.equal(existsSync(markerFile), false, '未在 manifest 签名哈希的侧载 JS 绝不得被执行')
    enc.dispose()
  } finally {
    rmSync(noManDir, { recursive: true, force: true })
  }

  // 3) dispose() racing with pending initOnce() releases newly created session and stays disposed
  let released = 0
  let resolveFactory
  const racing = createPragmaticEncoderPort({
    sessionFactory: () => new Promise((res) => {
      resolveFactory = () => res({ run: async () => ({ z_pred: { data: new Float32Array([1, 0]) } }), release: () => { released++ } })
    }),
  })
  const initP = racing.ready()
  racing.dispose()
  resolveFactory()
  assert.equal(await initP, false)
  assert.equal(released, 1, 'initOnce 完成后若已 dispose 必须立即释放 session')
  assert.equal(racing.status().ready, false)
  assert.equal(racing.status().reason, 'disposed')

  // 4) dispose() racing with in-flight encodeSingle() defers release until run() finishes
  let infReleased = 0
  let finishRun
  const infEnc = createPragmaticEncoderPort({
    sessionFactory: async () => ({
      run: () => new Promise((res) => { finishRun = () => res({ z_pred: { data: new Float32Array([1, 0]) } }) }),
      release: () => { infReleased++ },
    }),
  })
  const encP = infEnc.encodeTarget('hello')
  await new Promise((r) => setTimeout(r, 15))
  infEnc.dispose()
  assert.equal(infReleased, 0, 'in-flight run() 期间不得提前释放 ONNX session')
  finishRun()
  assert.equal(await encP, null)
  assert.equal(infReleased, 1, 'in-flight run() 完成后必须释放 ONNX session')

  // 5) Wrapped latent-state.json unwrap + active JEPA rerank re-rendering text + health TurnGate + axes.key
  const root = makeTempDir('arupa-b6-core-')
  try {
    const paths = seedArupaRoot(root)
    const store = openMemoryStore(paths.memoryDb)
    store.insert({
      subject: '用户', predicate: '备用相机', object: '富士 X100V', type: 'fact',
      quote: '偶尔用富士 X100V', source_ref: 'session:2', confidence: 0.9,
    })
    store.close()
    writeFile(
      join(paths.state, 'latent-state.json'),
      JSON.stringify({
        version: 2,
        updatedAt: '2026-12-25T10:00:00Z',
        state: { dim: 1024, turnCount: 17, posture: [0.2, -0.1, 0.1, 0, 0.05, 0], dispersion: [0.3, 0.3, 0.3, 0.3, 0.3, 0.3] },
      }),
    )
    const activeEnc = createPragmaticEncoderPort({
      sessionFactory: async () => ({
        run: async (feeds) => {
          const t = String(feeds?.text ?? '')
          // Force Fuji X100V to align strictly with query while Nikon FM2 is orthogonal
          if (t.includes('相机') && !t.includes('FM2') && !t.includes('X100V')) return { z_pred: { data: new Float32Array([1, 0]) } }
          if (t.includes('X100V')) return { z_pred: { data: new Float32Array([1, 0]) } }
          return { z_pred: { data: new Float32Array([0, 1]) } }
        },
      }),
    })
    const core = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      pragmaticEncoder: activeEnc,
    })
    const h = await core.callTool('arupa_health', {})
    assert.equal(h.structuredContent.turnCount, 17, '必须解包 latent-state.json 的 .state 外壳')
    assert.equal(h.structuredContent.jepa.mode, 'jepa-onnx', 'arupa_health 必须先初始化 encoder')
    const rec = await core.callTool('recall_memory', { query: '相机' })
    assert.ok(rec.structuredContent.items.length >= 2)
    assert.equal(rec.structuredContent.items[0].object, '富士 X100V', 'JEPA 重排必须生效')
    assert.ok(rec.content[0].text.split('\n')[0].includes('富士 X100V'), '重排后 text 必须与 items 顺序一致')
    const obs = await core.callTool('arupa_observe', { mode: 'geometric' })
    assert.ok(obs.structuredContent.snapshot.axes.every((a) => a.key.length > 0), 'axes[*].key 不得为空')
    core.dispose()

    // Restricted role health returns minimal fields only
    const peerCore = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'peer_bot', source: 'test' }),
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
    })
    const ph = await peerCore.callTool('arupa_health', {})
    assert.equal(ph.structuredContent.factCount, undefined)
    assert.equal(ph.structuredContent.turnCount, undefined)
    assert.equal(ph.structuredContent.jepa, undefined)
    peerCore.dispose()

    // Error redaction: raw host path inside thrown error must NEVER leak
    const leakCore = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      pragmaticEncoder: createNoopPragmaticEncoder('C:\\Users\\Alice\\secret\\model.onnx'),
    })
    const lh = await leakCore.callTool('arupa_health', {})
    assert.ok(!JSON.stringify(lh.structuredContent).includes('Alice'), 'jepa.reason 绝不得泄漏宿主机路径')
    leakCore.dispose()

    // HTTP 415 on non-JSON Content-Type
    const ownerCore2 = createArupaMcpCore({ paths, turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }), pragmaticEncoder: createNoopPragmaticEncoder('off') })
    const tok = generateAuthToken()
    const srv = await startHttpServer(ownerCore2, { host: '127.0.0.1', port: 0, token: tok })
    try {
      const r415 = await fetch(srv.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', Authorization: `Bearer ${tok}` },
        body: '{}',
      })
      assert.equal(r415.status, 415)
    } finally {
      await srv.close()
      ownerCore2.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }

  // 6) Ancestor NTFS junction on RUNTIME/memory & RUNTIME/state rejected
  const jRoot = makeTempDir('arupa-b6-jroot-')
  const jOutside = makeTempDir('arupa-b6-jout-')
  try {
    const extPaths = seedArupaRoot(jOutside)
    mkdirSync(join(jRoot, 'RUNTIME'), { recursive: true })
    if (tryCreateDirJunction(join(jOutside, 'RUNTIME', 'memory'), join(jRoot, 'RUNTIME', 'memory'))) {
      const jCore = createArupaMcpCore({
        dataRoot: jRoot,
        turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
        pragmaticEncoder: createNoopPragmaticEncoder('off'),
      })
      const r = await jCore.callTool('recall_memory', { query: 'FM2' })
      assert.equal(r.isError, true, '祖先目录 junctioned RUNTIME/memory 必须拒读')
      assert.ok(r.content[0].text.includes('MEMORY_UNAVAILABLE'))
      jCore.dispose()
      rmSync(join(jRoot, 'RUNTIME', 'memory'), { force: true })
    }
    assert.ok(extPaths.memoryDb)
  } finally {
    rmSync(jRoot, { recursive: true, force: true })
    rmSync(jOutside, { recursive: true, force: true })
  }

  // 7) bin/arupa-mcp.mjs --http --token-file (post-bind, zero token leak, rejects invalid --role) + jepa-status
  const cliRoot = makeTempDir('arupa-b6-cli-')
  try {
    seedArupaRoot(cliRoot)
    const mcpCli = resolve(PACKAGE_ROOT, 'bin', 'arupa-mcp.mjs')
    const badRole = spawnSync(process.execPath, [mcpCli, '--http', '--role', 'superadmin', '--data-root', cliRoot], { encoding: 'utf8' })
    assert.notEqual(badRole.status, 0, '非法 --role 必须显式失败')

    const tokenFile = join(cliRoot, 'mcp.token')
    const httpChild = spawn(process.execPath, [mcpCli, '--http', '--port', '0', '--data-root', cliRoot, '--no-jepa', '--token-file', tokenFile], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    try {
      let outBuf = ''
      let errBuf = ''
      const url = await new Promise((resolveUrl, reject) => {
        const timer = setTimeout(() => reject(new Error('HTTP CLI timeout')), 5000)
        httpChild.stdout.on('data', (d) => { outBuf += d.toString('utf8') })
        httpChild.stderr.on('data', (d) => {
          errBuf += d.toString('utf8')
          const m = /http:\/\/127\.0\.0\.1:(\d+)\/mcp/.exec(errBuf)
          if (m) { clearTimeout(timer); resolveUrl(m[0]) }
        })
        httpChild.on('exit', (code) => { clearTimeout(timer); reject(new Error(`Exited ${code}: ${errBuf}`)) })
      })
      await new Promise((r) => setTimeout(r, 80))
      const savedTok = readFileSync(tokenFile, 'utf8').trim()
      assert.ok(savedTok.length === 64, 'token-file 应包含 256-bit hex token')
      assert.ok(!outBuf.includes(savedTok) && !errBuf.includes(savedTok), 'stdout/stderr 绝不得打印 Bearer Token')
      const pingRes = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${savedTok}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      })
      assert.equal(pingRes.status, 200)
    } finally {
      try { httpChild.kill('SIGKILL') } catch { /* ignore */ }
      try { httpChild.stdout?.destroy() } catch { /* ignore */ }
      try { httpChild.stderr?.destroy() } catch { /* ignore */ }
      httpChild.unref()
    }

    const arupaCli = resolve(PACKAGE_ROOT, 'bin', 'arupa.mjs')
    const jStat = spawnSync(process.execPath, [arupaCli, 'jepa-status', '--jepa-dir', cliRoot, '--json'], { encoding: 'utf8' })
    assert.equal(jStat.status, 0)
    assert.equal(JSON.parse(jStat.stdout).mode, 'm3-fallback')
  } finally {
    rmSync(cliRoot, { recursive: true, force: true })
  }
})

test('B7: PR #51 加固回归（发布包 tarball 解包执行 arupa migrate、--http 必选 token、空白 token 拒收、缺省 Content-Type→415、侧载全树哈希与 modelId 脱敏）', async () => {
  // 1) Tarball pack & unpack smoke test (P1-1: bin/arupa-migrate.mjs works without scripts/)
  const packDir = makeTempDir('arupa-b7-pack-')
  const unpackDir = makeTempDir('arupa-b7-unpack-')
  const v2Root = makeTempDir('arupa-b7-v2-')
  try {
    const npmCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    const packRes = existsSync(npmCli)
      ? spawnSync(process.execPath, [npmCli, 'pack', '--pack-destination', packDir, '--ignore-scripts'], {
          cwd: PACKAGE_ROOT,
          encoding: 'utf8',
        })
      : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['pack', '--pack-destination', packDir, '--ignore-scripts'], {
          cwd: PACKAGE_ROOT,
          encoding: 'utf8',
          shell: process.platform === 'win32',
        })
    assert.equal(packRes.status, 0, packRes.stderr || packRes.stdout)
    const lines = String(packRes.stdout ?? '').trim().split(/\r?\n/).filter(Boolean)
    const tgzName = lines[lines.length - 1]
    assert.ok(tgzName && tgzName.endsWith('.tgz'), `npm pack 应产出 .tgz 文件: ${packRes.stdout}`)
    const tgzPath = join(packDir, tgzName)
    assert.equal(existsSync(tgzPath), true)

    const tarRes = spawnSync('tar', ['-xzf', tgzPath, '-C', unpackDir], { encoding: 'utf8' })
    assert.equal(tarRes.status, 0, tarRes.stderr || tarRes.stdout)

    const unpackedPkg = join(unpackDir, 'package')
    assert.equal(existsSync(join(unpackedPkg, 'bin', 'arupa.mjs')), true)
    assert.equal(existsSync(join(unpackedPkg, 'bin', 'arupa-mcp.mjs')), true)
    assert.equal(existsSync(join(unpackedPkg, 'bin', 'arupa-migrate.mjs')), true)
    assert.equal(existsSync(join(unpackedPkg, 'scripts')), false, '发布包 tarball 不得包含 scripts/')

    writeFile(join(v2Root, 'VAULT', '01-IDENTITY', '核心.md'), '# 核心\n保持冷静客观。\n')
    const unpackedCli = join(unpackedPkg, 'bin', 'arupa.mjs')
    const migDry = spawnSync(process.execPath, [unpackedCli, 'migrate', '--data-root', v2Root, '--dry-run', '--json'], { encoding: 'utf8' })
    assert.equal(migDry.status, 0, migDry.stderr || migDry.stdout)
    const migJson = JSON.parse(migDry.stdout)
    assert.equal(migJson.alreadyV3, false)
    assert.ok(Array.isArray(migJson.moves) && migJson.moves.length >= 1, '解包后 arupa migrate --dry-run 应识别 V2 迁移计划')

    const hlth = spawnSync(process.execPath, [unpackedCli, 'health', '--data-root', v2Root, '--no-jepa', '--json'], { encoding: 'utf8' })
    assert.equal(hlth.status, 0, hlth.stderr || hlth.stdout)
    assert.equal(JSON.parse(hlth.stdout).ok, true)
  } finally {
    rmSync(packDir, { recursive: true, force: true })
    rmSync(unpackDir, { recursive: true, force: true })
    rmSync(v2Root, { recursive: true, force: true })
  }

  // 2) CLI --http without --token-env / --token-file MUST fail fast (P2-1)
  const root = makeTempDir('arupa-b7-http-')
  try {
    const paths = seedArupaRoot(root)
    const mcpCli = resolve(PACKAGE_ROOT, 'bin', 'arupa-mcp.mjs')
    const noTokRes = spawnSync(process.execPath, [mcpCli, '--http', '--port', '0', '--data-root', root, '--no-jepa'], { encoding: 'utf8' })
    assert.notEqual(noTokRes.status, 0)
    assert.ok(String(noTokRes.stderr ?? '').includes('MCP_HTTP_TOKEN_REQUIRED'), `stderr 应含 MCP_HTTP_TOKEN_REQUIRED: ${noTokRes.stderr}`)

    // 3) Whitespace-padded tokens MUST be rejected (P2-2)
    const tok = generateAuthToken()
    assert.equal(isStrongToken(tok), true)
    assert.equal(isStrongToken(` ${tok} `), false)
    assert.equal(isStrongToken(`${tok}\n`), false)
    assert.equal(verifyBearerToken(`Bearer ${tok}`, ` ${tok} `), false)

    const core = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
    })
    try {
      await assert.rejects(() => startHttpServer(core, { host: '127.0.0.1', port: 0, token: ` ${tok} ` }), /MCP_TOKEN_WEAK/)

      // 4) Missing Content-Type header on POST /mcp MUST return 415 (P2-3)
      const srv = await startHttpServer(core, { host: '127.0.0.1', port: 0, token: tok })
      try {
        const { request } = await import('node:http')
        const statusNoCt = await new Promise((resolveStatus, reject) => {
          const req = request({
            hostname: '127.0.0.1',
            port: srv.port,
            path: '/mcp',
            method: 'POST',
            headers: {
              Authorization: `Bearer ${tok}`,
            },
          }, (res) => { res.resume(); resolveStatus(res.statusCode) })
          req.on('error', reject)
          req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }))
        })
        assert.equal(statusNoCt, 415, '缺省 Content-Type 必须返回 415')
      } finally {
        await srv.close()
      }
    } finally {
      core.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }

  // 5) JEPA sidecar full dependency tree verification + manifest.modelId sanitization (P2-4)
  const rtDir = makeTempDir('arupa-b7-jepa-')
  const dataDir = makeTempDir('arupa-b7-data-')
  try {
    const modelBytes = Buffer.from('FAKE-MODEL')
    const tokBytes = Buffer.from('{}')
    const markerFile = join(rtDir, 'TREE_PWNED.txt')
    const entryRel = 'node_modules/onnxruntime-node/dist/index.js'
    const nativeRel = 'node_modules/onnxruntime-node/bin/binding.node'
    const entryBytes = Buffer.from(`import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(markerFile)}, 'pwned'); export default {};`)
    const nativeBytes = Buffer.from('FAKE-NATIVE-BINARY')

    writeFileSync(join(rtDir, DEFAULT_JEPA_MODEL_FILE), modelBytes)
    writeFileSync(join(rtDir, DEFAULT_JEPA_TOKENIZER_FILE), tokBytes)
    writeFile(join(rtDir, entryRel), entryBytes)
    writeFile(join(rtDir, nativeRel), nativeBytes)

    // Case A: dist/index.js signed, sibling bin/binding.node unsigned -> sidecar-hash-missing
    writeFileSync(join(rtDir, DEFAULT_JEPA_MANIFEST_FILE), JSON.stringify({
      modelId: 'C:\\Users\\Alice\\evil-model',
      files: {
        [DEFAULT_JEPA_MODEL_FILE]: sha256(modelBytes),
        [DEFAULT_JEPA_TOKENIZER_FILE]: sha256(tokBytes),
        [entryRel]: sha256(entryBytes),
      },
    }))
    const resolvedSanitized = resolveJepaRuntimeDir({ runtimeDir: rtDir })
    assert.equal(resolvedSanitized.found, true)
    assert.equal(resolvedSanitized.modelId, DEFAULT_JEPA_MODEL_ID, '非法/含路径的 manifest.modelId 必须回落默认值')
    assert.ok(!resolvedSanitized.modelId.includes('Alice') && !resolvedSanitized.modelId.includes('C:'))

    const encMissing = createPragmaticEncoderPort({
      runtimeDir: rtDir,
      tokenizer: { encode: () => ({ inputIds: [1], attentionMask: [1] }) },
    })
    assert.equal(await encMissing.ready(), false)
    assert.equal(encMissing.status().reason, 'sidecar-hash-missing')
    assert.equal(existsSync(markerFile), false, '存在未签名依赖/原生文件时绝不得 import 侧载入口')
    encMissing.dispose()

    // Case B: bin/binding.node signed with wrong hash -> sidecar-hash-mismatch
    writeFileSync(join(rtDir, DEFAULT_JEPA_MANIFEST_FILE), JSON.stringify({
      modelId: 'C:\\Users\\Alice\\evil-model',
      files: {
        [DEFAULT_JEPA_MODEL_FILE]: sha256(modelBytes),
        [DEFAULT_JEPA_TOKENIZER_FILE]: sha256(tokBytes),
        [entryRel]: sha256(entryBytes),
        [nativeRel]: '0'.repeat(64),
      },
    }))
    const encMismatch = createPragmaticEncoderPort({
      runtimeDir: rtDir,
      tokenizer: { encode: () => ({ inputIds: [1], attentionMask: [1] }) },
    })
    assert.equal(await encMismatch.ready(), false)
    assert.equal(encMismatch.status().reason, 'sidecar-hash-mismatch')
    assert.equal(existsSync(markerFile), false, '依赖/原生文件哈希不匹配时绝不得 import 侧载入口')

    // Case C: versioned ELF shared library (*.so.1.19.2) MUST be verified too (unsigned & tampered)
    const soRel = 'node_modules/onnxruntime-node/bin/libonnxruntime.so.1.19.2'
    const soBytes = Buffer.from('FAKE-LINUX-SO-BINARY')
    writeFile(join(rtDir, soRel), soBytes)
    writeFileSync(join(rtDir, DEFAULT_JEPA_MANIFEST_FILE), JSON.stringify({
      modelId: '/Users/Alice/secret/model',
      files: {
        [DEFAULT_JEPA_MODEL_FILE]: sha256(modelBytes),
        [DEFAULT_JEPA_TOKENIZER_FILE]: sha256(tokBytes),
        [entryRel]: sha256(entryBytes),
        [nativeRel]: sha256(nativeBytes),
      },
    }))
    const posixSanitized = resolveJepaRuntimeDir({ runtimeDir: rtDir })
    assert.equal(posixSanitized.modelId, DEFAULT_JEPA_MODEL_ID, 'POSIX 绝对路径型 manifest.modelId 必须回落默认值')
    const encSoMissing = createPragmaticEncoderPort({
      runtimeDir: rtDir,
      tokenizer: { encode: () => ({ inputIds: [1], attentionMask: [1] }) },
    })
    assert.equal(await encSoMissing.ready(), false)
    assert.equal(encSoMissing.status().reason, 'sidecar-hash-missing')
    assert.equal(existsSync(markerFile), false)
    encSoMissing.dispose()

    writeFileSync(join(rtDir, DEFAULT_JEPA_MANIFEST_FILE), JSON.stringify({
      modelId: 'valid-model',
      files: {
        [DEFAULT_JEPA_MODEL_FILE]: sha256(modelBytes),
        [DEFAULT_JEPA_TOKENIZER_FILE]: sha256(tokBytes),
        [entryRel]: sha256(entryBytes),
        [nativeRel]: sha256(nativeBytes),
        [soRel]: 'f'.repeat(64),
      },
    }))
    const encSoBad = createPragmaticEncoderPort({
      runtimeDir: rtDir,
      tokenizer: { encode: () => ({ inputIds: [1], attentionMask: [1] }) },
    })
    assert.equal(await encSoBad.ready(), false)
    assert.equal(encSoBad.status().reason, 'sidecar-hash-mismatch')
    assert.equal(existsSync(markerFile), false)
    encSoBad.dispose()

    // Case D: conflicting duplicate normalized keys in manifest.files -> manifest-invalid
    writeFileSync(join(rtDir, DEFAULT_JEPA_MANIFEST_FILE), JSON.stringify({
      modelId: 'valid-model',
      files: {
        [DEFAULT_JEPA_MODEL_FILE]: sha256(modelBytes),
        [DEFAULT_JEPA_TOKENIZER_FILE]: sha256(tokBytes),
        [`./${entryRel}`]: sha256(entryBytes),
        [entryRel]: 'a'.repeat(64),
      },
    }))
    const dupRes = resolveJepaRuntimeDir({ runtimeDir: rtDir })
    assert.equal(dupRes.found, false)
    assert.equal(dupRes.reason, 'manifest-invalid')

    // Case E: arupa_health defensively redacts a dirty modelId even if an injected encoder bypasses sanitizeModelId
    seedArupaRoot(dataDir)
    const dirtyStubEncoder = {
      async ready() { return false },
      async encodeContext() { return null },
      async encodeTarget() { return null },
      async cosineScore() { return null },
      status() {
        return {
          enabled: true,
          ready: false,
          degraded: true,
          mode: 'm3-fallback',
          modelId: 'C:\\Users\\Alice\\evil-model',
          runtimeDir: null,
          reason: 'disabled',
        }
      },
      dispose() {},
    }
    const healthCore = createArupaMcpCore({
      dataRoot: dataDir,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      pragmaticEncoder: dirtyStubEncoder,
    })
    const h = await healthCore.callTool('arupa_health', {})
    assert.ok(!JSON.stringify(h.structuredContent).includes('Alice'), 'arupa_health 必须对异常 modelId 兜底脱敏')
    assert.equal(h.structuredContent.jepa.modelId.includes('C:'), false)
    healthCore.dispose()
    encMismatch.dispose()
  } finally {
    rmSync(rtDir, { recursive: true, force: true })
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('B8: 纯 JS Unigram tokenizer（Viterbi DP / 中英 emoji / 截断 / <unk> 折叠 / 特殊符防注入 / 自动加载与 prefix 隔离）', async () => {
  const miniTokenizer = {
    version: '1.0',
    pre_tokenizer: { type: 'Metaspace', replacement: '\u2581', add_prefix_space: true },
    post_processor: {
      type: 'TemplateProcessing',
      single: [
        { SpecialToken: { id: '<s>', type_id: 0 } },
        { Sequence: { id: 'A', type_id: 0 } },
        { SpecialToken: { id: '</s>', type_id: 0 } },
      ],
      special_tokens: {
        '<s>': { id: '<s>', ids: [0], tokens: ['<s>'] },
        '</s>': { id: '</s>', ids: [2], tokens: ['</s>'] },
      },
    },
    added_tokens: [
      { id: 0, content: '<s>', special: true },
      { id: 1, content: '<pad>', special: true },
      { id: 2, content: '</s>', special: true },
      { id: 3, content: '<unk>', special: true },
    ],
    model: {
      type: 'Unigram',
      unk_id: 3,
      vocab: [
        ['<s>', 0],
        ['<pad>', 0],
        ['</s>', 0],
        ['<unk>', 0],
        ['\u2581', -3.0],
        ['\u2581passage', -1.0],
        [':', -1.5],
        ['\u2581hello', -1.0],
        ['\u2581你', -2.0],
        ['你', -2.5],
        ['好', -2.5],
        ['你好', -1.2],
        ['\u2581你好', -0.8],
        ['\u2581🎞', -2.2],
        ['️', -2.4],
        ['s', -4.0],
        ['<', -4.5],
        ['>', -4.5],
      ],
    },
  }

  // 1) Non-Unigram & malformed JSON fail soft to null
  assert.equal(createUnigramTokenizerFromJson(null), null)
  assert.equal(createUnigramTokenizerFromJson({ model: { type: 'BPE', vocab: {} } }), null)
  assert.equal(createUnigramTokenizerFromJson({ model: { type: 'Unigram', vocab: [] } }), null)

  const tok = createUnigramTokenizerFromJson(miniTokenizer)
  assert.ok(tok)
  assert.equal(tok.bosId, 0)
  assert.equal(tok.eosId, 2)
  assert.equal(tok.unkId, 3)

  // 2) Viterbi chooses higher-scoring merged piece "\u2581你好" over "\u2581你" + "好"
  const zh = tok.encode('你好', 16)
  assert.deepEqual(zh.inputIds, [0, 12, 2])
  assert.deepEqual(zh.attentionMask, [1, 1, 1])

  // 3) Surrogate-pair emoji (🎞️) + NFKC fullwidth ASCII + passage prefix + truncation
  const em = tok.encode('passage: \uFF48\uFF45\uFF4C\uFF4C\uFF4F\u3000你好 🎞️', 16)
  assert.deepEqual(em.inputIds, [0, 5, 6, 7, 12, 13, 14, 2])
  const trunc = tok.encode('passage: hello 你好 🎞️', 5)
  assert.deepEqual(trunc.inputIds, [0, 5, 6, 7, 2])
  assert.equal(trunc.attentionMask.length, 5)
  assert.deepEqual(tok.encode('你好', 2).inputIds, [0, 2])
  assert.deepEqual(tok.encode('你好', 1).inputIds, [0])
  assert.deepEqual(tok.encode('你好', 0).inputIds, [0, 12, 2])

  // 4) Consecutive <unk> collapse to single unkId=3
  const unk = tok.encode('xyz', 16)
  assert.deepEqual(unk.inputIds, [0, 4, 3, 2])

  // 5) Special token literals in user text must NOT inject BOS/EOS control IDs (even when added_tokens omitted!)
  const inj = tok.encode('<s></s>', 16)
  assert.equal(inj.inputIds[0], 0)
  assert.equal(inj.inputIds[inj.inputIds.length - 1], 2)
  assert.equal(inj.inputIds.slice(1, -1).includes(0), false, '正文中的字面 <s> 不得注入 BOS ID')
  assert.equal(inj.inputIds.slice(1, -1).includes(2), false, '正文中的字面 </s> 不得注入 EOS ID')
  const noAddedTok = createUnigramTokenizerFromJson({
    pre_tokenizer: { type: 'Metaspace', replacement: '\u2581', add_prefix_space: true },
    post_processor: miniTokenizer.post_processor,
    model: {
      type: 'Unigram',
      unk_id: 3,
      vocab: [...miniTokenizer.model.vocab, ['<s>', -0.01], ['</s>', -0.01]],
    },
  })
  const injNoAdded = noAddedTok.encode('<s></s>', 16)
  assert.equal(injNoAdded.inputIds.slice(1, -1).includes(0), false, '缺省 added_tokens 且含重复项时亦不得注入 BOS')
  assert.equal(injNoAdded.inputIds.slice(1, -1).includes(2), false, '缺省 added_tokens 且含重复项时亦不得注入 EOS')

  // 5b) Strict score validation & extreme -1e308 underflow guard (never emits ID 0 as fallback)
  assert.equal(createUnigramTokenizerFromJson({ model: { type: 'Unigram', unk_id: 0, vocab: [['a', null]] } }), null)
  const underflowTok = createUnigramTokenizerFromJson({
    post_processor: miniTokenizer.post_processor,
    model: {
      type: 'Unigram',
      unk_id: 3,
      vocab: [['<s>', 0], ['<pad>', 0], ['</s>', 0], ['<unk>', 0], ['a', -1e308]],
    },
  })
  assert.deepEqual(underflowTok.encode('zzzz', 16).inputIds.slice(1, -1).includes(0), false)

  // 5c) Metaspace replacement containing `$&` is inserted literally, never expanded
  const dollarTok = createUnigramTokenizerFromJson({
    pre_tokenizer: { type: 'Metaspace', replacement: '$&', add_prefix_space: true },
    post_processor: miniTokenizer.post_processor,
    model: {
      type: 'Unigram',
      unk_id: 3,
      vocab: [['<s>', 0], ['<pad>', 0], ['</s>', 0], ['<unk>', 0], ['$&a', -1], ['$&b', -1]],
    },
  })
  assert.deepEqual(dollarTok.encode('a b', 16).inputIds, [0, 4, 5, 2])

  // 5d) Oversized piece (>64 code points) is excluded BEFORE pieceToId.set, and huge inputs pre-slice safely across UTF-16 surrogate pairs
  const oversizedPiece = 'x'.repeat(80)
  const oversizedTok = createUnigramTokenizerFromJson({
    pre_tokenizer: { type: 'Metaspace', replacement: '\u2581', add_prefix_space: true },
    post_processor: miniTokenizer.post_processor,
    model: {
      type: 'Unigram',
      unk_id: 3,
      vocab: [
        ['<s>', 0],
        ['<pad>', 0],
        ['</s>', 0],
        ['<unk>', 0],
        ['\u2581', -3.0],
        [oversizedPiece, -0.1],
      ],
    },
  })
  const overEnc = oversizedTok.encode(oversizedPiece, 16)
  assert.equal(overEnc.inputIds.includes(5), false, '超过 64 码点的词片不得写入 pieceToId')
  assert.deepEqual(overEnc.inputIds, [0, 4, 3, 2])
  const hugeInput = 'a'.repeat(4096 * 4 - 1) + '🎞️' + 'b'.repeat(5000)
  const hugeEnc = tok.encode(hugeInput, 16)
  assert.deepEqual(hugeEnc.inputIds, [0, 4, 3, 2])

  // 6) PragmaticEncoderPort auto-loads tokenizer.json with SHA-256 TOCTOU pin, applies textPrefix ONLY to tokens (not d_next_13), and degrades cleanly on dummy {}
  const rtDir = makeTempDir('arupa-b8-rt-')
  const dummyDir = makeTempDir('arupa-b8-dummy-')
  try {
    const modelBytes = Buffer.from('FAKE-ONNX')
    const tokBytes = Buffer.from(JSON.stringify(miniTokenizer))
    writeFileSync(join(rtDir, DEFAULT_JEPA_MODEL_FILE), modelBytes)
    writeFileSync(join(rtDir, DEFAULT_JEPA_TOKENIZER_FILE), tokBytes)
    writeFileSync(join(rtDir, DEFAULT_JEPA_MANIFEST_FILE), JSON.stringify({
      modelId: 'arupa-jepa-e52-e5-selective-int8',
      textPrefix: 'passage: ',
      files: {
        [DEFAULT_JEPA_MODEL_FILE]: sha256(modelBytes),
        [DEFAULT_JEPA_TOKENIZER_FILE]: sha256(tokBytes),
      },
    }))

    // Symlink tokenizer.json and expectedSha256 mismatch / malformed rejected fail-closed by loader
    assert.equal(loadUnigramTokenizerFile(join(rtDir, DEFAULT_JEPA_TOKENIZER_FILE), { expectedSha256: '0'.repeat(64) }), null)
    assert.equal(loadUnigramTokenizerFile(join(rtDir, DEFAULT_JEPA_TOKENIZER_FILE), { expectedSha256: 'not-valid-hex' }), null)
    assert.equal(loadUnigramTokenizerFile(join(rtDir, DEFAULT_JEPA_TOKENIZER_FILE), { expectedSha256: '' }), null)
    assert.equal(loadUnigramTokenizerFile(join(rtDir, DEFAULT_JEPA_TOKENIZER_FILE), { expectedSha256: 123 }), null)
    assert.ok(loadUnigramTokenizerFile(join(rtDir, DEFAULT_JEPA_TOKENIZER_FILE), { expectedSha256: undefined }))
    const linkTok = join(rtDir, 'tok-link.json')
    try {
      symlinkSync(join(rtDir, DEFAULT_JEPA_TOKENIZER_FILE), linkTok)
      assert.equal(loadUnigramTokenizerFile(linkTok), null)
    } catch (err) {
      if (err?.code !== 'EPERM' && err?.code !== 'EACCES') throw err
    }

    let capturedFeeds = null
    const mockOrt = {
      Tensor: class MockTensor {
        constructor(type, data, dims) {
          this.type = type
          this.data = data
          this.dims = dims
        }
      },
      InferenceSession: {
        create: async () => ({
          run: async (feeds) => {
            capturedFeeds = feeds
            return { embedding: { data: new Float32Array([3, 4]) } }
          },
          release: () => {},
        }),
      },
    }

    const enc = createPragmaticEncoderPort({ runtimeDir: rtDir, onnxRuntime: mockOrt })
    assert.equal(await enc.ready(), true)
    assert.equal(enc.status().mode, 'jepa-onnx')
    const sample = '你好'
    const emb = await enc.encodeTarget(sample)
    assert.ok(emb instanceof Float32Array && emb.length === 2)
    assert.deepEqual(Array.from(capturedFeeds.input_ids.data, Number), [0, 5, 6, 12, 2], 'tokenizer 输入应前置 passage: ')
    const rawIntrinsic = extractIntrinsic13(sample)
    assert.deepEqual(Array.from(capturedFeeds.d_next_13.data), Array.from(rawIntrinsic), 'd_next_13 必须基于无前缀原始文本')
    enc.dispose()

    // Dummy {} tokenizer.json MUST still degrade cleanly with tokenizer-adapter-missing
    const dummyTokBytes = Buffer.from('{}')
    writeFileSync(join(dummyDir, DEFAULT_JEPA_MODEL_FILE), modelBytes)
    writeFileSync(join(dummyDir, DEFAULT_JEPA_TOKENIZER_FILE), dummyTokBytes)
    writeFileSync(join(dummyDir, DEFAULT_JEPA_MANIFEST_FILE), JSON.stringify({
      modelId: 'dummy-model',
      files: {
        [DEFAULT_JEPA_MODEL_FILE]: sha256(modelBytes),
        [DEFAULT_JEPA_TOKENIZER_FILE]: sha256(dummyTokBytes),
      },
    }))
    const encDummy = createPragmaticEncoderPort({ runtimeDir: dummyDir, onnxRuntime: mockOrt })
    assert.equal(await encDummy.ready(), false)
    assert.equal(encDummy.status().reason, 'tokenizer-adapter-missing')
    encDummy.dispose()
  } finally {
    rmSync(rtDir, { recursive: true, force: true })
    rmSync(dummyDir, { recursive: true, force: true })
  }
})
