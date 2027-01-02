/**
 * V4.0.1 回归测试：
 *   1. 新建空 vault（无 memory.db）零死循环：只读健康/召回/查询/UI 均不写盘、不报 degraded/MEMORY_UNAVAILABLE；
 *      同时对损坏库、0 字节库、孤儿 sidecar、NTFS junction/symlink 严格 fail-closed；
 *   2. deployAgyPlugin 与 UI genesis_persona 立即建好空 SQLite v4 WAL+FTS5 库，重跑部署不覆盖既有事实；
 *   3. Android Cosmic Chatbox `checkForAppUpdate` 状态机：检查中即刻禁用、finally 先置 updateBusy=false 再重绘、
 *      支持连续重复检查、并在 hasUpdate=false 或 sha256 变更时清理过期 updateReadyToInstall。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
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
import { openMemoryStore } from '../lib/memory/core.js'
import { createNoopPragmaticEncoder, createStaticTurnGate } from '../lib/ports/core.js'
import { createArupaMcpCore } from '../lib/mcp/index.js'
import { deployAgyPlugin } from '../lib/agy/deploy.js'
import { arupaTurnStep } from '../lib/agy/index.js'
import { handleUiAction } from '../lib/ui/index.js'

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix))
}

function tryCreateDirJunction(targetDir, linkPath) {
  try {
    symlinkSync(targetDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
    return true
  } catch {
    return false
  }
}

function extractBraceFunction(src, marker) {
  const start = src.indexOf(marker)
  assert.ok(start >= 0, `未找到函数声明: ${marker}`)
  const openParen = src.indexOf('(', start)
  assert.ok(openParen >= 0, `未找到参数列表左括号: ${marker}`)
  let parenDepth = 0
  let closeParen = -1
  for (let i = openParen; i < src.length; i++) {
    if (src[i] === '(') parenDepth++
    else if (src[i] === ')') {
      parenDepth--
      if (parenDepth === 0) { closeParen = i; break }
    }
  }
  assert.ok(closeParen >= 0, `参数列表括号未闭合: ${marker}`)
  const braceStart = src.indexOf('{', closeParen)
  assert.ok(braceStart >= 0, `未找到函数体左花括号: ${marker}`)
  let depth = 0
  let inSingle = false
  let inDouble = false
  let inTemplate = false
  let inLineComment = false
  let inBlockComment = false
  let esc = false
  for (let i = braceStart; i < src.length; i++) {
    const ch = src[i]
    const next = src[i + 1]
    if (inLineComment) {
      if (ch === '\n') inLineComment = false
      continue
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') { inBlockComment = false; i++ }
      continue
    }
    if (inSingle) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '\'') inSingle = false
      continue
    }
    if (inDouble) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inDouble = false
      continue
    }
    if (inTemplate) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '`') inTemplate = false
      continue
    }
    if (ch === '/' && next === '/') { inLineComment = true; i++; continue }
    if (ch === '/' && next === '*') { inBlockComment = true; i++; continue }
    if (ch === '\'') { inSingle = true; continue }
    if (ch === '"') { inDouble = true; continue }
    if (ch === '`') { inTemplate = true; continue }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return src.slice(start, i + 1)
    }
  }
  throw new Error(`函数花括号未闭合: ${marker}`)
}

test('v401 fresh vault: read-only tools & UI stay healthy without writing memory.db, then remember->recall succeeds', async () => {
  const root = makeTempDir('arupa-v401-fresh-')
  try {
    mkdirSync(join(root, 'WIKI', '01-SELF'), { recursive: true })
    mkdirSync(join(root, 'IDENTITY'), { recursive: true })
    const paths = resolvePaths({ dataRoot: root }, PACKAGE_ROOT)
    assert.equal(existsSync(paths.memoryDb), false)

    const ownerGate = createStaticTurnGate({ role: 'owner', source: 'test' })
    const enc = {
      status: () => ({
        installed: true,
        enabled: true,
        ready: true,
        degraded: false,
        mode: 'jepa-onnx',
        modelId: 'test-healthy',
        reason: null,
      }),
      ready: async () => {},
      encodeSemanticPassage: async () => null,
    }
    const core = createArupaMcpCore({ paths, turnGate: ownerGate, pragmaticEncoder: enc })
    try {
      const h0 = await core.callTool('arupa_health', {})
      assert.equal(h0.isError, undefined)
      assert.equal(h0.structuredContent.ok, true)
      assert.equal(h0.structuredContent.degraded, false)
      assert.equal(h0.structuredContent.factMemoryReady, true)
      assert.equal(h0.structuredContent.factCount, 0)
      assert.equal(existsSync(paths.memoryDb), false, 'arupa_health 只读检查不得创建 memory.db')

      // Even with noop fallback encoder, factMemoryReady stays true (degraded is solely from JEPA)
      const noopCore = createArupaMcpCore({ paths, turnGate: ownerGate, pragmaticEncoder: createNoopPragmaticEncoder('off') })
      try {
        const hn = await noopCore.callTool('arupa_health', {})
        assert.equal(hn.structuredContent.factMemoryReady, true)
        assert.equal(hn.structuredContent.factCount, 0)
        assert.equal(hn.structuredContent.degraded, true)
      } finally {
        noopCore.dispose()
      }

      const r0 = await core.callTool('recall_memory', { query: '偏好' })
      assert.equal(Boolean(r0.isError), false, '新建空库 recall_memory 不得返回 MEMORY_UNAVAILABLE')
      assert.equal(r0.structuredContent.ok, true)
      assert.equal(r0.structuredContent.count, 0)
      assert.deepEqual(r0.structuredContent.items, [])
      assert.equal(r0.structuredContent.text, '未召回相关事实记忆。')
      assert.equal(existsSync(paths.memoryDb), false, 'recall_memory 空库路径不得落盘')

      const g0 = await core.callTool('memory_get', { id: 1 })
      assert.equal(Boolean(g0.isError), false)
      assert.equal(g0.structuredContent.ok, true)
      assert.equal(g0.structuredContent.found, false)
      assert.equal(existsSync(paths.memoryDb), false, 'memory_get 空库路径不得落盘')

      const ui0 = await handleUiAction({ action: 'load_state', paths, turnGate: ownerGate, pragmaticEncoder: enc })
      assert.equal(ui0.ok, true)
      assert.equal(ui0.view.whitebox.facts.available, true)
      assert.equal(ui0.view.whitebox.facts.totalCurrent, 0)
      assert.equal(ui0.view.whitebox.facts.totalAll, 0)
      assert.deepEqual(ui0.view.whitebox.facts.items, [])
      assert.equal(existsSync(paths.memoryDb), false, 'UI load_state 空库路径不得落盘')

      const rem = await core.callTool('memory_remember', {
        subject: '用户',
        predicate: '饮品偏好',
        object: '乌龙茶',
        type: 'fact',
        quote: '平时爱喝乌龙茶',
        source_ref: 'test:v401:1',
      })
      assert.equal(Boolean(rem.isError), false)
      assert.equal(rem.structuredContent.ok, true)
      assert.equal(rem.structuredContent.id, 1)
      assert.equal(existsSync(paths.memoryDb), true, '首次写入必须创建 memory.db')

      const r1 = await core.callTool('recall_memory', { query: '乌龙茶' })
      assert.equal(Boolean(r1.isError), false)
      assert.equal(r1.structuredContent.count, 1)
      assert.equal(r1.structuredContent.items[0].object, '乌龙茶')

      await arupaTurnStep({
        dataRoot: root,
        turnGate: ownerGate,
        userText: '聊聊乌龙茶偏好',
        conversationId: 'conv-v401',
        stepIdx: 1,
      })
      const shadowPath = join(paths.state, 'views', 'latent-shadow.json')
      assert.equal(existsSync(shadowPath), true, 'arupaTurnStep 应写出 latent-shadow.json')
      const shadow1 = JSON.parse(readFileSync(shadowPath, 'utf8'))
      assert.equal(shadow1.reinstatement.activeFactCount, 1, 'buildEngineForAgy 必须接通 getContextSigStats 报告真实 activeFactCount')

      const rem2 = await core.callTool('memory_remember', {
        subject: '用户',
        predicate: '作息偏好',
        object: '早睡',
        type: 'fact',
        quote: '最近习惯早睡',
        source_ref: 'test:v401:2',
      })
      assert.equal(Boolean(rem2.isError), false)
      await arupaTurnStep({
        dataRoot: root,
        turnGate: ownerGate,
        userText: '今晚早睡了',
        conversationId: 'conv-v401',
        stepIdx: 2,
      })
      const shadow2 = JSON.parse(readFileSync(shadowPath, 'utf8'))
      assert.equal(shadow2.reinstatement.activeFactCount, 2)
      assert.ok(shadow2.reinstatement.contextSigCount >= 1, 'latent-state.json 就绪后写入的事实应计入 contextSigCount')
    } finally {
      core.dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('v401 fail-closed: corrupt DB, 0-byte DB, orphan WAL sidecar, and junctioned RUNTIME/memory stay unavailable', async () => {
  const ownerGate = createStaticTurnGate({ role: 'owner', source: 'test' })
  const enc = createNoopPragmaticEncoder('off')

  const cases = [
    {
      name: 'corrupt-db',
      setup: (paths) => {
        mkdirSync(paths.memoryDir, { recursive: true })
        writeFileSync(paths.memoryDb, 'NOT-A-SQLITE-DB', 'utf8')
      },
    },
    {
      name: 'zero-byte-db',
      setup: (paths) => {
        mkdirSync(paths.memoryDir, { recursive: true })
        writeFileSync(paths.memoryDb, Buffer.alloc(0))
      },
    },
    {
      name: 'orphan-wal-sidecar',
      setup: (paths) => {
        mkdirSync(paths.memoryDir, { recursive: true })
        writeFileSync(`${paths.memoryDb}-wal`, 'orphan-wal-data', 'utf8')
      },
    },
  ]

  for (const c of cases) {
    const root = makeTempDir(`arupa-v401-${c.name}-`)
    try {
      const paths = resolvePaths({ dataRoot: root }, PACKAGE_ROOT)
      c.setup(paths)
      const core = createArupaMcpCore({ paths, turnGate: ownerGate, pragmaticEncoder: enc })
      try {
        const h = await core.callTool('arupa_health', {})
        assert.equal(h.structuredContent.factMemoryReady, false, `${c.name}: factMemoryReady 必须为 false`)
        assert.equal(h.structuredContent.degraded, true, `${c.name}: degraded 必须为 true`)
        const r = await core.callTool('recall_memory', { query: 'test' })
        assert.equal(r.isError, true, `${c.name}: recall_memory 必须报错`)
        assert.ok(r.content[0].text.includes('MEMORY_UNAVAILABLE'), `${c.name}: 应返回 MEMORY_UNAVAILABLE`)
        const g = await core.callTool('memory_get', { id: 1 })
        assert.equal(g.isError, true, `${c.name}: memory_get 必须报错`)
        const ui = await handleUiAction({ action: 'load_state', paths, turnGate: ownerGate, pragmaticEncoder: enc })
        assert.equal(ui.view.whitebox.facts.available, false, `${c.name}: UI facts.available 必须为 false`)
      } finally {
        core.dispose()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  // Junctioned empty RUNTIME/memory must still fail closed even when memory.db does not exist
  const jRoot = makeTempDir('arupa-v401-jroot-')
  const jOutside = makeTempDir('arupa-v401-jout-')
  try {
    mkdirSync(join(jRoot, 'RUNTIME'), { recursive: true })
    if (tryCreateDirJunction(jOutside, join(jRoot, 'RUNTIME', 'memory'))) {
      const paths = resolvePaths({ dataRoot: jRoot }, PACKAGE_ROOT)
      const core = createArupaMcpCore({ paths, turnGate: ownerGate, pragmaticEncoder: enc })
      try {
        const h = await core.callTool('arupa_health', {})
        assert.equal(h.structuredContent.factMemoryReady, false)
        assert.equal(h.structuredContent.degraded, true)
        const r = await core.callTool('recall_memory', { query: 'test' })
        assert.equal(r.isError, true)
        assert.ok(r.content[0].text.includes('MEMORY_UNAVAILABLE'))
        const ui = await handleUiAction({ action: 'load_state', paths, turnGate: ownerGate, pragmaticEncoder: enc })
        assert.equal(ui.view.whitebox.facts.available, false)
      } finally {
        core.dispose()
        rmSync(join(jRoot, 'RUNTIME', 'memory'), { force: true })
      }
    }
  } finally {
    rmSync(jRoot, { recursive: true, force: true })
    rmSync(jOutside, { recursive: true, force: true })
  }
})

test('v401 eager provisioning: deployAgyPlugin and genesis_persona initialize memory.db without clobbering existing data', async () => {
  const home = makeTempDir('arupa-v401-home-')
  const dataRoot = makeTempDir('arupa-v401-deploy-')
  const genRoot = makeTempDir('arupa-v401-genesis-')
  try {
    // 1) deployAgyPlugin eagerly creates migrated empty memory.db
    const dep1 = deployAgyPlugin({
      scope: 'global',
      homeDir: home,
      dataRoot,
      deploySidecar: false,
      initDataRoot: true,
    })
    assert.equal(dep1.ok, true)
    const depPaths = resolvePaths({ dataRoot }, PACKAGE_ROOT)
    assert.equal(existsSync(depPaths.memoryDb), true, 'deployAgyPlugin 必须立即初始化 memory.db')

    const s1 = openMemoryStore(depPaths.memoryDb)
    s1.insert({
      subject: '项目',
      predicate: '状态',
      object: '保留测试',
      type: 'fact',
      quote: '必须保留这条记录',
      source_ref: 'test:v401:deploy',
      confidence: 0.95,
    })
    s1.close()

    // Re-running deployAgyPlugin must preserve existing rows
    const dep2 = deployAgyPlugin({
      scope: 'global',
      homeDir: home,
      dataRoot,
      deploySidecar: false,
      initDataRoot: true,
    })
    assert.equal(dep2.ok, true)
    const s2 = openMemoryStore(depPaths.memoryDb, { readonly: true })
    assert.equal(s2.count(), 1)
    assert.equal(s2.findCurrent('项目', '状态')?.object, '保留测试')
    s2.close()

    // 2) genesis_persona eagerly creates migrated empty memory.db
    const genPaths = resolvePaths({ dataRoot: genRoot }, PACKAGE_ROOT)
    const ownerGate = createStaticTurnGate({ role: 'owner', source: 'test' })
    const enc = createNoopPragmaticEncoder('off')
    const genRes = await handleUiAction({
      action: 'genesis_persona',
      params: {
        userName: '测试者',
        assistantName: '无相测试',
        selfDescription: '冷静克制的长期工程协作伙伴，重视事实准确与边界清晰。',
        coreTraits: ['冷静', '克制'],
        tone: '简洁',
      },
      paths: genPaths,
      turnGate: ownerGate,
      pragmaticEncoder: enc,
    })
    assert.equal(genRes.ok, true)
    assert.equal(existsSync(genPaths.memoryDb), true, 'genesis_persona 必须立即初始化 memory.db')
    assert.equal(genRes.view.whitebox.facts.available, true)
    assert.equal(genRes.view.whitebox.facts.totalAll, 0)
  } finally {
    rmSync(home, { recursive: true, force: true })
    rmSync(dataRoot, { recursive: true, force: true })
    rmSync(genRoot, { recursive: true, force: true })
  }
})

test('v401 mobile checkForAppUpdate: renders busy immediately, clears updateBusy before final render, allows retries, reconciles ready flag', async () => {
  const appSrc = readFileSync(join(PACKAGE_ROOT, 'apps', 'arupa-chatbox', 'dist', 'app.js'), 'utf8')
  const readVerSrc = extractBraceFunction(appSrc, 'function readAndroidVersionInfo()')
  const checkFnSrc = extractBraceFunction(appSrc, 'async function checkForAppUpdate(')

  const renderSnapshots = []
  const toasts = []
  let invokeCount = 0
  let invokeHandler = async () => ({ ok: true, hasUpdate: false, latestVersionName: '4.0.0-alpha.6', latestVersionCode: 4000001 })
  let apkStatus = { readyToInstall: false, sha256: null }
  let settingsHidden = false

  const sandbox = {
    appState: {
      currentAppVersionName: '4.0.0-alpha.6',
      currentAppVersionCode: 4000001,
      updateBusy: false,
      updateInfo: null,
      updateStatusText: '',
      updateReadyToInstall: false,
    },
    window: {
      ArupaJepaNative: {
        getAppVersionJson: () => JSON.stringify({ platform: 'android', versionName: '4.0.0-alpha.6', versionCode: 4000001 }),
        getApkUpdateStatusJson: () => JSON.stringify(apkStatus),
      },
    },
    document: {
      getElementById: (id) => (id === 'sheet-settings' ? { classList: { contains: () => settingsHidden } } : null),
    },
    invoke: async (cmd, args) => {
      assert.equal(cmd, 'check_app_update')
      invokeCount++
      return invokeHandler(args)
    },
    showToast: (msg) => { toasts.push(msg) },
    renderSettingsSheet: () => {
      renderSnapshots.push({
        busy: sandbox.appState.updateBusy,
        status: sandbox.appState.updateStatusText,
        ready: sandbox.appState.updateReadyToInstall,
        label: sandbox.appState.updateBusy ? '正在检查…' : '检查更新',
        disabled: Boolean(sandbox.appState.updateBusy),
      })
    },
  }

  vm.createContext(sandbox)
  vm.runInContext(`${readVerSrc}\n${checkFnSrc}`, sandbox, { filename: 'app.js:checkForAppUpdate' })

  // Case 1: hasUpdate: false clears stale updateReadyToInstall and final render has busy=false
  sandbox.appState.updateReadyToInstall = true
  let resolveCall
  invokeHandler = () => new Promise((r) => { resolveCall = r })
  const p1 = sandbox.checkForAppUpdate({ silent: false })
  assert.equal(renderSnapshots.length, 1, '发起检查应立即重绘按钮为禁用态')
  assert.equal(renderSnapshots[0].busy, true)
  assert.equal(renderSnapshots[0].disabled, true)
  assert.equal(renderSnapshots[0].label, '正在检查…')
  assert.equal(renderSnapshots[0].status, '正在检查更新…')

  resolveCall({ ok: true, hasUpdate: false, latestVersionName: '4.0.0-alpha.6', latestVersionCode: 4000001 })
  await p1
  assert.equal(renderSnapshots.length, 2, '结束时必须通过 finally 再重绘一次')
  assert.equal(renderSnapshots[1].busy, false)
  assert.equal(renderSnapshots[1].disabled, false)
  assert.equal(renderSnapshots[1].label, '检查更新')
  assert.equal(renderSnapshots[1].ready, false)

  // Case 2: network error still resets busy=false before final render so 2nd click works immediately
  invokeHandler = async () => { throw new Error('HTTP 502') }
  const r2 = await sandbox.checkForAppUpdate({ silent: false })
  assert.equal(r2, null)
  assert.equal(renderSnapshots[renderSnapshots.length - 1].busy, false)
  assert.equal(renderSnapshots[renderSnapshots.length - 1].disabled, false)
  assert.ok(renderSnapshots[renderSnapshots.length - 1].status.includes('HTTP 502'))

  // Case 3: consecutive retry finds update; matching sha preserves readyToInstall, mismatched sha clears it
  const shaA = 'a'.repeat(64)
  const shaB = 'b'.repeat(64)
  apkStatus = { readyToInstall: true, sha256: shaA }
  invokeHandler = async () => ({
    ok: true,
    hasUpdate: true,
    latestVersionName: '4.0.1',
    latestVersionCode: 4000002,
    liteSha256: shaA,
    liteBytes: 16 * 1024 * 1024,
  })
  await sandbox.checkForAppUpdate({ silent: false })
  assert.equal(sandbox.appState.updateReadyToInstall, true)
  assert.equal(renderSnapshots[renderSnapshots.length - 1].busy, false)

  invokeHandler = async () => ({
    ok: true,
    hasUpdate: true,
    latestVersionName: '4.0.2',
    latestVersionCode: 4000003,
    liteSha256: shaB,
    liteBytes: 16 * 1024 * 1024,
  })
  await sandbox.checkForAppUpdate({ silent: false })
  assert.equal(sandbox.appState.updateReadyToInstall, false)
  assert.equal(renderSnapshots[renderSnapshots.length - 1].busy, false)
  assert.equal(invokeCount, 4)

  // Case 4: silent check still resets busy=false when settings sheet is closed
  settingsHidden = true
  const beforeLen = renderSnapshots.length
  await sandbox.checkForAppUpdate({ silent: true })
  assert.equal(sandbox.appState.updateBusy, false)
  assert.equal(renderSnapshots.length, beforeLen)
  assert.ok(toasts.some((t) => t.includes('4.0.2')))
})
