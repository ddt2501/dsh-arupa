/**
 * Phase 3 (v3.2.0) 审计收口回归测试套件（F-07 / F-10a / F-10b / P2 并发与 Windows 413 稳定性）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { apply as applyArupaPlugin, Config, resolvePaths } from '../lib/index.js'
import { openMemoryStore } from '../lib/memory/index.js'
import { createStaticTurnGate, createNoopPragmaticEncoder } from '../lib/ports/core.js'
import { createArupaMcpCore, generateAuthToken, startHttpServer } from '../lib/mcp/index.js'
import { recordProactiveHumanTurn, recordProactiveTurnStop } from '../lib/proactive/core.js'
import { withArupaWriterLock } from '../lib/writer-lock.js'
import {
  CANONICAL_UI_CONTRACT,
  DASHBOARD_RESOURCE_URI,
  buildDashboardViewModel,
  handleUiAction,
  createCliMenuState,
  stepCliMenuKey,
  renderCliMenuFrame,
  renderDashboardHtml,
  startLocalUiServer,
  redactDisplayText,
  parseMarkdownBlocks,
  buildStarfieldScene,
  renderSharedPresenterScript,
  extractSharedPresenterRegion,
  writeRuntimeUiConfig,
  readRuntimeUiConfig,
} from '../lib/ui/index.js'

const PKG_ROOT = fileURLToPath(new URL('..', import.meta.url))

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix))
}

function cleanupTempDir(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 })
  } catch { /* ignore Windows SQLite WAL delayed handle release */ }
}

function seedV3Root(root) {
  mkdirSync(join(root, 'IDENTITY'), { recursive: true })
  mkdirSync(join(root, 'WIKI', '01-SELF'), { recursive: true })
  mkdirSync(join(root, 'WIKI', '02-BOND'), { recursive: true })
  mkdirSync(join(root, 'WIKI', '03-INSIGHTS'), { recursive: true })
  mkdirSync(join(root, 'RUNTIME', 'state'), { recursive: true })
  mkdirSync(join(root, 'RUNTIME', 'memory'), { recursive: true })
  writeFileSync(join(root, 'IDENTITY', 'CORE.md'), '# 核心设定\n\n冷静克制、言出有据的长期伙伴。\n', 'utf8')
  writeFileSync(join(root, 'WIKI', '01-SELF', 'traits.md'), '# 自我特质\n\n偏好简洁直给。\n', 'utf8')
  return resolvePaths({ dataRoot: root }, PKG_ROOT)
}

test('F-07a: DSH toggleJepa 消除双次反相 mutate，且跨端失步时单次 syncRev 触发 presence.json 零延迟刷盘', () => {
  const clientSrc = readFileSync(join(PKG_ROOT, 'lib', 'client.js'), 'utf8')
  const toggleStart = clientSrc.indexOf('const toggleJepa = async')
  const toggleSlice = clientSrc.slice(toggleStart, toggleStart + 1400)
  assert.ok(toggleStart > 0, 'client.js 必须包含 toggleJepa')
  assert.equal(/value:\s*!nextOn/.test(toggleSlice), false, 'toggleJepa 严禁残留反相预写 !nextOn hack')
  assert.equal((toggleSlice.match(/form\.mutate\(/g) ?? []).length, 1, 'toggleJepa 必须只调用一次原子 form.mutate')
  assert.ok(toggleSlice.includes("'syncRev'"), '跨端失步时应在同一批 ops 内递增 syncRev')

  const root = makeTempDir('arupa-f07a-')
  try {
    const paths = seedV3Root(root)
    let jepaEnabledBox = true
    let jepaSyncRevBox = 0
    const listeners = new Map()
    const disposers = []

    const liveConfig = Config({
      dataRoot: root,
      stateDir: paths.state,
      phases: { enabled: false },
      proactive: { enabled: false },
    })
    liveConfig.jepa = {
      enabled: { get: () => jepaEnabledBox },
      syncRev: { get: () => jepaSyncRevBox },
    }

    const fakeCtx = {
      on(ev, fn) {
        listeners.set(ev, fn)
        return () => listeners.delete(ev)
      },
      effect(fn) {
        const d = fn()
        if (typeof d === 'function') disposers.push(d)
      },
      inject(_deps, _cb) {},
    }

    applyArupaPlugin(fakeCtx, liveConfig)
    try {
      const presencePath = join(paths.state, 'views', 'presence.json')
      assert.equal(existsSync(presencePath), true, '挂载时应立即写出 presence.json')

      // 模拟外部端（AGY / arupa ui）将 arupa-ui-config.json 的 jepa.enabled 改为 false，
      // 而 DSH 本地的 config.jepa.enabled 仍为默认 true（跨端失步场景）
      writeRuntimeUiConfig(paths, { jepa: { enabled: false } })
      assert.equal(readRuntimeUiConfig(paths).jepa.enabled, false)

      // 用户在 DSH 点击开启 JEPA：单次原子 mutate 保持 enabled=true 并推进 syncRev=1
      jepaEnabledBox = true
      jepaSyncRevBox = 1
      const onSettingsUpdated = listeners.get('settings/document-updated')
      assert.equal(typeof onSettingsUpdated, 'function', '必须注册 settings/document-updated 监听')
      onSettingsUpdated('arupa')

      // 无需等待 5,000ms 防抖，arupa-ui-config.json 与 presence.json 必须已同步刷新为 true
      assert.equal(readRuntimeUiConfig(paths).jepa.enabled, true, 'syncRev 递增应立即把 DSH 开关同步回 arupa-ui-config.json')
      const pv = JSON.parse(readFileSync(presencePath, 'utf8'))
      assert.equal(pv.uiConfig?.jepaEnabled, true, 'presence.json 必须暴露实时 uiConfig 快照')
    } finally {
      for (const d of disposers.reverse()) {
        try { d() } catch { /* ignore */ }
      }
    }
  } finally {
    cleanupTempDir(root)
  }
})

test('F-07b: CLI 交互菜单支持 a 键非破坏性 archive_fact，且 CANONICAL_UI_CONTRACT 固化四端真实能力矩阵', async () => {
  const specDoc = readFileSync(join(PKG_ROOT, CANONICAL_UI_CONTRACT.specDocPath), 'utf8')
  assert.ok(
    specDoc.includes('`' + CANONICAL_UI_CONTRACT.specVersion + '`'),
    `SPEC-CANONICAL-UI.md 规范版本号必须与 CANONICAL_UI_CONTRACT.specVersion (${CANONICAL_UI_CONTRACT.specVersion}) 一致`,
  )
  const stripJsComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  const dashCode = stripJsComments(readFileSync(join(PKG_ROOT, 'lib', 'ui', 'dashboard-html.js'), 'utf8'))
  const cliCode = stripJsComments(readFileSync(join(PKG_ROOT, 'lib', 'ui', 'cli-menu.js'), 'utf8'))
  const clientCode = stripJsComments(readFileSync(join(PKG_ROOT, 'lib', 'client.js'), 'utf8'))

  const matrix = CANONICAL_UI_CONTRACT.hostCapabilityMatrix
  assert.equal(matrix.agyMcpApp.directActions.length, 12)
  assert.deepEqual([...matrix.agyMcpApp.directActions], [...CANONICAL_UI_CONTRACT.uiActions])
  assert.deepEqual([...matrix.localWebConsole.directActions], [...CANONICAL_UI_CONTRACT.uiActions])
  assert.deepEqual(
    [...matrix.cliMenu.directActions],
    ['toggle_pin', 'archive_fact', 'save_settings', 'genesis_persona', 'apply_migration', 'roll_persona_seed', 'reset_factory_persona'],
  )
  assert.deepEqual(
    [...matrix.cliMenu.viewBackedCapabilities],
    ['load_state', 'plan_migration', 'observe_collapse'],
  )
  assert.deepEqual([...matrix.dshSettingsSlot.directActions], [])
  assert.deepEqual(
    [...matrix.dshSettingsSlot.viewBackedCapabilities],
    ['load_state', 'read_wiki_doc', 'search_facts', 'observe_collapse', 'save_settings', 'genesis_persona'],
  )

  const boundDashActions = new Set([...dashCode.matchAll(/\bcallUiAction\(\s*'([a-z_]+)'/g)].map((m) => m[1]))
  assert.deepEqual(
    [...boundDashActions].sort(),
    [...matrix.agyMcpApp.directActions].sort(),
    'dashboard-html.js 真实 callUiAction 派发集合必须与契约 10 项动作逐一相等',
  )
  const boundCliActions = new Set([...cliCode.matchAll(/\bhandleUiAction\(\s*\{\s*action:\s*'([a-z_]+)'/g)].map((m) => m[1]))
  assert.deepEqual(
    [...boundCliActions].sort(),
    [...matrix.cliMenu.directActions].sort(),
    'cli-menu.js 真实 handleUiAction 派发集合必须与 cliMenu.directActions 逐一相等',
  )
  assert.ok(/\bbuildDashboardViewModel\s*\(/.test(cliCode), 'cliMenu viewBackedCapabilities 必须经 buildDashboardViewModel 承载')
  for (const fnName of ['loadPresenceView', 'loadWikiView', 'loadFactView', 'loadPersonaOptions']) {
    assert.ok(new RegExp(`\\bfunction\\s+${fnName}\\b`).test(clientCode), `client.js 必须实现视图读取器 ${fnName}`)
  }
  assert.ok(/\bworkspaceFiles\??\.read(?:\?\.)?\s*\(/.test(clientCode) && /\bform\.mutate\s*\(/.test(clientCode))
  assert.equal(matrix.cliMenu.keybindings.archive_fact, 'a')

  const root = makeTempDir('arupa-f07b-')
  try {
    const paths = seedV3Root(root)
    const store = openMemoryStore(paths.memoryDb)
    const rawIns = store.insert({
      type: 'preference',
      subject: '用户',
      predicate: '偏好饮品',
      object: '手冲浅烘咖啡',
      quote: '我平时喝手冲浅烘比较多',
      source_ref: 'session:f07b',
      confidence: 0.9,
    })
    store.close()
    const factId = typeof rawIns === 'number' ? rawIns : rawIns?.id
    assert.ok(factId > 0)

    const gate = createStaticTurnGate({ role: 'owner', source: 'test' })
    const enc = createNoopPragmaticEncoder('off')
    const view1 = await buildDashboardViewModel({ paths, turnGate: gate, pragmaticEncoder: enc, version: '3.2.0' })
    let menu = createCliMenuState(view1)

    // 进入 [2] 白盒记忆库
    menu = stepCliMenuKey(menu, { str: '2' }).state
    assert.equal(menu.screen, 'whitebox')
    const frame1 = renderCliMenuFrame(menu)
    assert.ok(frame1.includes('a 归档当前记忆'), 'whitebox 页脚提示必须包含 a 归档键说明')

    // 移动光标到第一条 SQLite 事实并按 a 键归档
    const docsLen = Math.min(8, view1.whitebox.wiki.docs.length)
    for (let i = 0; i < docsLen; i++) {
      menu = stepCliMenuKey(menu, { name: 'down' }).state
    }
    const stepArch = stepCliMenuKey(menu, { str: 'a' })
    assert.deepEqual(stepArch.effect, { type: 'archive_fact', id: factId })

    const res = await handleUiAction({
      action: 'archive_fact',
      params: { id: factId },
      paths,
      turnGate: gate,
      pragmaticEncoder: enc,
      version: '3.2.0',
    })
    assert.equal(res.ok, true)

    // 切换到 archived 温度带验证已归档条目再次按 a 不会重复派发写操作
    const loadArchRes = await handleUiAction({
      action: 'load_state',
      params: { band: 'archived' },
      paths,
      turnGate: gate,
      pragmaticEncoder: enc,
      version: '3.2.0',
    })
    assert.equal(loadArchRes.ok, true)
    const archivedView = loadArchRes.view
    assert.equal(archivedView.whitebox.facts.items.length, 1)
    assert.equal(archivedView.whitebox.facts.items[0].status, 'archived')
    let archMenu = createCliMenuState(archivedView)
    archMenu = stepCliMenuKey(archMenu, { str: '2' }).state
    for (let i = 0; i < docsLen; i++) {
      archMenu = stepCliMenuKey(archMenu, { name: 'down' }).state
    }
    const repeatArch = stepCliMenuKey(archMenu, { str: 'a' })
    assert.equal(repeatArch.effect, null, '已归档条目按 a 应幂等提示而不重复触发写动作')
    assert.ok(String(repeatArch.state.statusMsg).includes('已处于归档状态'))

    // 验证 plan_migration 在 owner 与 readonly 角色、无 VAULT (V3) 与有 VAULT (V2) 下均返回真实 sourceCount/toWriteCount/conflictCount
    const roGate = createStaticTurnGate({ role: 'readonly', source: 'test' })
    const roLoad = await handleUiAction({ action: 'load_state', paths, turnGate: roGate, pragmaticEncoder: enc })
    assert.equal(roLoad.ok, true)
    assert.equal(roLoad.view?.persona?.v4Disposition?.voiceRegisterBaseline, '', 'readonly 视角必须脱敏清空 v4Disposition')
    const v3PlanRo = await handleUiAction({ action: 'plan_migration', paths, turnGate: roGate, pragmaticEncoder: enc })
    assert.equal(v3PlanRo.ok, true)
    assert.equal(v3PlanRo.migration.hasVault, false)
    assert.equal(v3PlanRo.migration.sourceCount, 0)
    assert.equal(v3PlanRo.migration.toWriteCount, 0)

    const v2Root = makeTempDir('arupa-f07b-v2-')
    try {
      mkdirSync(join(v2Root, 'VAULT', '01-IDENTITY'), { recursive: true })
      mkdirSync(join(v2Root, 'VAULT', '02-USER'), { recursive: true })
      writeFileSync(join(v2Root, 'VAULT', '01-IDENTITY', 'self.md'), '# 自我\n\n稳定偏好。\n', 'utf8')
      writeFileSync(join(v2Root, 'VAULT', '02-USER', 'habit.md'), '# 习惯\n\n早起喝茶。\n', 'utf8')
      const v2Paths = resolvePaths({ dataRoot: v2Root }, PKG_ROOT)
      for (const g of [gate, roGate]) {
        const v2Plan = await handleUiAction({ action: 'plan_migration', paths: v2Paths, turnGate: g, pragmaticEncoder: enc })
        assert.equal(v2Plan.ok, true)
        assert.equal(v2Plan.migration.hasVault, true)
        assert.equal(v2Plan.migration.sourceCount, 2, 'V2 VAULT 预检必须统计真实源文档篇数')
        assert.ok(v2Plan.migration.toWriteCount >= 2)
        assert.equal(v2Plan.migration.conflictCount, 0)
      }
    } finally {
      cleanupTempDir(v2Root)
    }
  } finally {
    cleanupTempDir(root)
  }
})

test('F-10a: shared-presenter 单一真源逐字节同步、双端 vm.Script 编译门禁与脱敏/Markdown/3D 星图行为一致', () => {
  const clientSrc = readFileSync(join(PKG_ROOT, 'lib', 'client.js'), 'utf8')
  const embeddedRegion = extractSharedPresenterRegion(clientSrc)
  const expectedRegion = renderSharedPresenterScript({ indent: '    ' })
  assert.ok(embeddedRegion, 'lib/client.js 必须包含 SHARED_PRESENTER 同步区段')
  assert.equal(embeddedRegion, expectedRegion, 'lib/client.js 内嵌展示内核必须与 lib/ui/shared-presenter.js 逐字节一致')
  assert.equal(/^\s*import\s+/m.test(clientSrc), false, 'lib/client.js 在无打包器浏览器直载下严禁包含裸 ES import')

  // vm.Script 编译门禁与 P1-1 </script> 闭合注入防御
  assert.doesNotThrow(() => new vm.Script(clientSrc, { filename: 'lib/client.js' }))
  const adversarialVersion = '</script><img src=x onerror=alert(1)>\u2028\u2029&3.2.0'
  for (const localMode of [false, true]) {
    const html = renderDashboardHtml({ localMode, version: '3.2.0' })
    assert.ok(html.includes('$1_***'), 'dashboard-html.js 替换注入不得吞掉正则中的 $1_***')
    assert.ok(html.includes('"3.2.0"'), 'dashboard-html.js 应注入动态版本号而非硬编码旧版本')
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    assert.equal(scripts.length, localMode ? 2 : 1)
    scripts.forEach((m, idx) => {
      assert.doesNotThrow(
        () => new vm.Script(m[1], { filename: `dashboard-html(${localMode})#${idx}.js` }),
        `dashboard-html.js script#${idx} 编译失败`,
      )
    })

    const evilHtml = renderDashboardHtml({ localMode, version: adversarialVersion })
    assert.equal(evilHtml.includes('</script><img'), false, '恶意 version 字符串严禁提前闭合 inline <script>')
    assert.ok(evilHtml.includes('\\u003c/script\\u003e'), 'inline script 序列化必须转义 < 与 >')
    const evilScripts = [...evilHtml.matchAll(/<script>([\s\S]*?)<\/script>/gi)]
    assert.equal(evilScripts.length, localMode ? 2 : 1, '恶意 version 不得改变 HTML 中 <script> 块数量')
    evilScripts.forEach((m, idx) => {
      assert.doesNotThrow(
        () => new vm.Script(m[1], { filename: `dashboard-html-evil(${localMode})#${idx}.js` }),
        `恶意 version 转义后 script#${idx} 仍须合法可编译`,
      )
    })
  }

  // 核心纯函数行为核验
  const dirty = '密钥 sk-proj-1234567890abcdef 与飞书 ou_9a8b7c6d5e4f 及路径 C:\\Users\\alice\\notes.md 和 /Users/bob/secret.txt'
  const clean = redactDisplayText(dirty)
  assert.ok(!clean.includes('sk-proj-') && clean.includes('***'))
  assert.ok(clean.includes('ou_***'))
  assert.ok(!clean.includes('alice') && !clean.includes('bob') && clean.includes('[path]'))

  const mdAst = parseMarkdownBlocks('# 标题 **重点**\n\n> 引用 `C:\\Users\\alice\\a.js`\n\n1. 第一项\n2. 第二项\n\n---\n```js\nconst p = "/home/alice/.env"\n```')
  assert.deepEqual(mdAst.map((b) => b.type), ['heading', 'blockquote', 'ol', 'hr', 'pre'])
  assert.ok(!JSON.stringify(mdAst).includes('alice'), 'Markdown AST 解析期必须已完成路径脱敏')

  const scene = buildStarfieldScene({
    turnCount: 12,
    settledness: 'settled',
    visual: { posture: [0.3, -0.2, 0.1, 0, 0.4, -0.1], dispersion: [0.3, 0.3, 0.4, 0.35, 0.3, 0.4], spectrum: [0.5, 0.3] },
    axes: [{ id: 'essence', qualitative: '收放自如 C:\\Users\\alice\\x.md' }],
    illuminatedSeeds: [{ label: '记忆星 /Users/bob/memo.md' }],
  }, '# 核心锚点\n长期温和而坚定。')
  assert.equal(scene.bgStars.length, 0)
  assert.equal(scene.shellParticles.length, 128)
  assert.equal(scene.coreParticles.length, 64)
  assert.equal(scene.beacons.length, 6)
  assert.equal(scene.memoryStars.length, 1)
  assert.ok(!JSON.stringify(scene.allTargets).includes('alice') && !JSON.stringify(scene.allTargets).includes('bob'))
})

test('F-10b: V1 退役 manas-system 资产已归档且从发布白名单剔除，仅保留现役 REGISTRY.json', () => {
  const pkg = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8'))
  assert.ok(pkg.files.includes('RUNTIME/manas-system/REGISTRY.json'), 'package.json files 必须精确保留 REGISTRY.json')
  assert.equal(pkg.files.includes('RUNTIME/manas-system/'), false, 'package.json files 不得再整目录打包 V1 manas-system/')

  const activeEntries = readdirSync(join(PKG_ROOT, 'RUNTIME', 'manas-system'))
  assert.deepEqual(activeEntries, ['REGISTRY.json'], 'RUNTIME/manas-system/ 下应仅存现役 REGISTRY.json')
  assert.equal(existsSync(join(PKG_ROOT, 'archive', 'manas-system-v1', 'PROTOCOL.md')), true, '退役 V1 文档应完整归档于 archive/manas-system-v1/')
})

test('P2 Hygiene: proactive 回合钩子遵守写锁互斥、连续 413 大包零 ECONNRESET 且活跃源码零历史本机盘符残留', async () => {
  const root = makeTempDir('arupa-p2-hygiene-')
  try {
    const paths = seedV3Root(root)

    // 1) 同进程另一异步纤程（非同一 ALS 租约）持锁期间，recordProactiveHumanTurn / recordProactiveTurnStop 必须被 withCoreStateLock 拦截而非裸写覆写
    let releaseHold = null
    let markAcquired = null
    const acquired = new Promise((resolve) => { markAcquired = resolve })
    const holdTask = withArupaWriterLock(paths.state, async () => {
      markAcquired()
      await new Promise((resolve) => { releaseHold = resolve })
    })
    await acquired
    try {
      assert.throws(
        () => recordProactiveHumanTurn(paths, { userText: '测试并发互斥' }),
        (err) => err?.code === 'ARUPA_LOCK_SYNC_CONTENTION',
      )
      assert.throws(
        () => recordProactiveTurnStop(paths, { userText: '测试并发互斥', assistantText: '回复' }),
        (err) => err?.code === 'ARUPA_LOCK_SYNC_CONTENTION',
      )
    } finally {
      releaseHold?.()
      await holdTask
    }

    // 锁释放后正常写入
    const turnStartRes = recordProactiveHumanTurn(paths, { userText: '你好' })
    assert.equal(turnStartRes.unansweredCount, 0)
    const turnStopRes = recordProactiveTurnStop(paths, { userText: '你好', assistantText: '我在' })
    assert.equal(turnStopRes.buffered, true)

    // 2) Windows 回环 HTTP 413 连续高压测试（MCP HTTP + Local UI Server 均不得抛 read ECONNRESET）
    const ownerCore = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
    })
    const token = generateAuthToken()
    const mcpSrv = await startHttpServer(ownerCore, { host: '127.0.0.1', port: 0, token, maxBodyBytes: 64 * 1024 })
    try {
      const bigBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', pad: 'x'.repeat(512 * 1024) })
      for (let i = 0; i < 8; i++) {
        const resp = await fetch(mcpSrv.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: bigBody,
        })
        assert.equal(resp.status, 413, `第 ${i + 1} 次超大请求必须稳定返回 413 而非 ECONNRESET`)
        const errJson = await resp.json()
        assert.equal(errJson.error.code, 413)
      }
      const okResp = await fetch(mcpSrv.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
      })
      assert.equal(okResp.status, 200)
      const pkgVer = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8')).version
      const mcpDash = await ownerCore.readResource(DASHBOARD_RESOURCE_URI)
      assert.ok(
        mcpDash.contents[0].text.includes(`version: ${JSON.stringify(pkgVer)}`),
        'MCP App Dashboard 资源握手版本号必须与 package.json version 动态对齐',
      )
    } finally {
      await mcpSrv.close()
      ownerCore.dispose()
    }

    const pkgVersion = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8')).version
    assert.ok(
      renderDashboardHtml().includes(`version: ${JSON.stringify(pkgVersion)}`),
      'renderDashboardHtml 默认版本号必须动态对齐 package.json',
    )
    const uiSrv = await startLocalUiServer({
      paths,
      host: '127.0.0.1',
      port: 0,
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
    })
    try {
      const indexHtml = await (await fetch(`http://127.0.0.1:${uiSrv.port}/`)).text()
      assert.ok(
        indexHtml.includes(`version: ${JSON.stringify(pkgVersion)}`),
        'startLocalUiServer 首页握手版本号必须透传并与 package.json 一致',
      )
      const uiToken = new URL(uiSrv.launchUrl).hash.replace(/^#token=/, '')
      const hugeUiPayload = JSON.stringify({ action: 'load_state', params: { pad: 'y'.repeat(400 * 1024) } })
      for (let i = 0; i < 5; i++) {
        const r = await fetch(`http://127.0.0.1:${uiSrv.port}/api/rpc`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Arupa-UI-Token': uiToken },
          body: hugeUiPayload,
        })
        assert.equal(r.status, 413)
        await r.json()
      }
    } finally {
      await uiSrv.close()
    }

    // 3) 静态扫描：活跃源码/文档/测试目录（含本测试文件自身）不得残留本机工作区盘符路径或全部 8 项私密昵称
    const legacyWorkspaceRe = new RegExp('\\bD:[\\\\/]+' + String.fromCodePoint(0x64, 0x73, 0x68) + '\\b', 'i')
    const privateNickTokens = [
      [0x74, 0x62, 0x75, 0x67],       // 开发者账号私名
      [0x57fa, 0x7c73, 0x5948],       // 私密角色昵称 1
      [0x5948, 0x5948],               // 私密角色昵称 2
      [0x5927, 0x80a5, 0x9c7c],       // 私密角色昵称 3
      [0x7262, 0x5927],               // 私密用户昵称
      [0x8c46, 0x5305],               // V2 历史人格私名
      [0x671b, 0x8212],               // 历史测试人格私名 1
      [0x957f, 0x79bb],               // 历史测试人格私名 2
    ].map((cps) => String.fromCodePoint(...cps))
    assert.equal(privateNickTokens.length, 8)
    const privateNickRe = new RegExp('(' + privateNickTokens.join('|') + ')')
    for (const tok of privateNickTokens) {
      assert.equal(privateNickRe.test(tok), true)
    }
    const hits = []
    const nickHits = []
    const scanDirs = ['lib', 'bin', 'RUNTIME', 'scripts', 'test', 'docs']
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name !== 'node_modules') walk(full)
        } else if (/\.(?:js|mjs|cjs|ps1|json|md|txt)$/i.test(entry.name)) {
          const txt = readFileSync(full, 'utf8')
          if (legacyWorkspaceRe.test(txt)) {
            hits.push(relative(PKG_ROOT, full))
          }
          if (privateNickRe.test(txt)) {
            nickHits.push(relative(PKG_ROOT, full))
          }
        }
      }
    }
    for (const sub of scanDirs) {
      const abs = join(PKG_ROOT, sub)
      if (existsSync(abs)) walk(abs)
    }
    assert.deepEqual(hits, [], `活跃源码/测试不得残留本机硬编码路径: ${hits.join(', ')}`)
    assert.deepEqual(nickHits, [], `活跃源码/测试/文档不得残留私密昵称: ${nickHits.join(', ')}`)
  } finally {
    cleanupTempDir(root)
  }
})
