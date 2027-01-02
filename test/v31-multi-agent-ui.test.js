/**
 * Stage 2A · Arupa 3.1 跨 Agent 统一 Web UI 模板（MCP App + `arupa ui`）、零依赖 CLI 交互菜单与 JEPA 安装器测试（U1 – U5）
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { request as httpRequest } from 'node:http'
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
import { openMemoryStore } from '../lib/memory/core.js'
import {
  DEFAULT_JEPA_MANIFEST_FILE,
  DEFAULT_JEPA_MODEL_FILE,
  DEFAULT_JEPA_TOKENIZER_FILE,
  createNoopPragmaticEncoder,
  createPragmaticEncoderPort,
  createStaticTurnGate,
} from '../lib/ports/core.js'
import { createArupaMcpCore } from '../lib/mcp/index.js'
import { arupaTurnStep, resolveAgyTurnGate } from '../lib/agy/index.js'
import {
  CANONICAL_UI_CONTRACT,
  DASHBOARD_MIME_TYPE,
  DASHBOARD_RESOURCE_URI,
  MENU_ITEMS,
  UI_CONFIG_FILENAME,
  createCliMenuState,
  installJepaRuntime,
  renderCliMenuFrame,
  renderDashboardHtml,
  readRuntimeUiConfig,
  startLocalUiServer,
  stepCliMenuKey,
  writeRuntimeUiConfig,
} from '../lib/ui/index.js'

function makeTempDir(prefix = 'arupa-u-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

function writeFile(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, content, 'utf8')
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function seedRoot(root) {
  writeFile(join(root, 'IDENTITY', 'CORE.md'), '# CORE\n客观冷静的协作伙伴。\n')
  writeFile(join(root, 'WIKI', '01-SELF', '边界.md'), '---\n断言:\n  - 坚持实证\n---\n# 边界\n只讲真实证据。\n')
  writeFile(join(root, 'WIKI', '02-BOND', '约定.md'), '---\n断言:\n  - 简洁直接\n---\n# 约定\n直奔主题。\n')
  writeFile(
    join(root, 'RUNTIME', 'manas-system', 'data', 'manas-latent', '2026-12-20.json'),
    JSON.stringify({
      cycleDate: '2026-12-20',
      postureCentroid: [0.15, -0.1, 0.25, 0.05, -0.05, 0.1],
      postureSpread: [0.22, 0.28, 0.26, 0.3, 0.28, 0.24],
    }),
  )
  const paths = resolvePaths({ dataRoot: root })
  const store = openMemoryStore(paths.memoryDb)
  store.insert({
    subject: '用户',
    predicate: '常用相机',
    object: '尼康 FM2',
    type: 'fact',
    quote: '平时出门常带尼康 FM2',
    source_ref: 'session:u1',
    confidence: 0.92,
  })
  store.close()
  return paths
}

function makeMiniUnigramJson() {
  return {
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
      vocab: [['<s>', 0], ['<pad>', 0], ['</s>', 0], ['<unk>', 0], ['\u2581hi', -1]],
    },
  }
}

test('U1: MCP App 注册（ui:// 资源、aux_pane/global 入口、app-only 动作、零外链/零 innerHTML/零路径泄漏）', async () => {
  const root = makeTempDir('arupa-u1-')
  try {
    const paths = seedRoot(root)
    const core = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
    })

    const dashTool = core.tools.find((t) => t.name === 'arupa_dashboard')
    assert.ok(dashTool, '必须注册 arupa_dashboard')
    assert.equal(dashTool._meta.ui.resourceUri, DASHBOARD_RESOURCE_URI)
    assert.equal(dashTool._meta['ui/resourceUri'], DASHBOARD_RESOURCE_URI)
    const epTypes = dashTool._meta['com.google.antigravity/ui'].entrypoints.map((e) => e.type)
    assert.ok(epTypes.includes('aux_pane'))
    assert.ok(epTypes.includes('global'))

    const actTool = core.tools.find((t) => t.name === 'arupa_ui_action')
    assert.ok(actTool, '必须注册 arupa_ui_action')
    assert.deepEqual(actTool._meta.ui.visibility, ['app'], 'arupa_ui_action 必须仅对 app 可见')

    const uiResMeta = core.resources.find((r) => r.uri === DASHBOARD_RESOURCE_URI)
    assert.ok(uiResMeta)
    assert.equal(uiResMeta.mimeType, DASHBOARD_MIME_TYPE)
    assert.deepEqual(uiResMeta._meta?.ui?.permissions?.clipboardWrite, {}, 'ui 资源元数据必须声明 clipboardWrite 权限')

    const uiRes = await core.readResource(DASHBOARD_RESOURCE_URI)
    const html = uiRes.contents[0].text
    assert.equal(uiRes.contents[0].mimeType, DASHBOARD_MIME_TYPE)
    assert.deepEqual(uiRes.contents[0]._meta?.ui?.permissions?.clipboardWrite, {}, 'readResource 返回体必须声明 clipboardWrite 权限')
    assert.ok(html.length > 5000 && html.length < 150_000)
    assert.ok(!/https?:\/\//i.test(html.replaceAll('http://www.w3.org/2000/svg', '')), 'MCP App 单文件 HTML 不得包含外部 http(s) URL')
    assert.ok(!html.includes('innerHTML'), 'MCP App HTML 严禁使用 innerHTML')
    assert.ok(!html.includes('复制共在手记'), 'UI HTML 必须已移除「复制共在手记」')
    assert.ok(html.includes('starfield-canvas') && html.includes("'canvas'"), 'UI HTML 必须包含交互式星空点阵 canvas')
    assert.ok(html.includes('黑洞视界核'), '3D 星图必须包含可交互黑洞视界核目标')
    assert.ok(html.includes('人格档案'), 'Tab 3 必须已重命名为「人格档案」')
    assert.ok(html.includes('hero-pill-toggle') && html.includes('pill-switch') && html.includes("'M3'"), 'Hero 必须包含 JEPA 胶囊开关与未安装 M3 静态徽章')
    assert.ok(existsSync(join(PACKAGE_ROOT, CANONICAL_UI_CONTRACT.specDocPath)), 'CANONICAL_UI_CONTRACT.specDocPath 必须指向真实规范文档')
    assert.equal(CANONICAL_UI_CONTRACT.cliMenuCount, MENU_ITEMS.length, 'CLI 菜单项数必须与规范契约一致')
    for (const tab of CANONICAL_UI_CONTRACT.tabs) {
      assert.ok(html.includes(`'${tab.id}'`) && html.includes(`'${tab.label}'`), `HTML 缺少规范页签: ${tab.id}/${tab.label}`)
    }
    for (const actLabel of CANONICAL_UI_CONTRACT.observatory.primaryActions) {
      assert.ok(html.includes(actLabel), `HTML 缺少规范观星按钮: ${actLabel}`)
    }
    for (const layerKind of CANONICAL_UI_CONTRACT.observatory.starLayers) {
      assert.ok(html.includes(`kind: '${layerKind}'`), `HTML 缺少规范天体图层: ${layerKind}`)
    }
    for (const band of CANONICAL_UI_CONTRACT.factTemperatureBands) {
      assert.ok(html.includes(`'${band}'`), `HTML 缺少规范事实温度档: ${band}`)
    }
    // PR #57 P1-1 / P2-1 / P2-2 doc & runtime parity guardrails
    assert.equal(resolveAgyTurnGate({}).role, 'owner')
    assert.equal(resolveAgyTurnGate({}).valid, true)
    assert.equal(resolveAgyTurnGate({ ARUPA_TURN_ROLE: '' }).valid, false)
    const installDoc = readFileSync(join(PACKAGE_ROOT, 'docs', 'INSTALL-GUIDE.md'), 'utf8')
    assert.ok(installDoc.includes('"layout": "v3"'), 'INSTALL-GUIDE 健康示例 layout 必须为 v3')
    assert.ok(!installDoc.includes('v3-wiki'), 'INSTALL-GUIDE 不得残留不存在的 v3-wiki')
    assert.ok(!installDoc.includes('缺失值'), 'INSTALL-GUIDE 不得将未设置 ARUPA_TURN_ROLE 误写为 fail-closed')
    assert.ok(installDoc.includes('未设置') && installDoc.includes('必须显式'), 'INSTALL-GUIDE 必须明确未设置=owner 与多 Bot 必须显式设置')
    const userDoc = readFileSync(join(PACKAGE_ROOT, 'docs', 'USER-GUIDE.md'), 'utf8')
    assert.ok(userDoc.includes('5 档') && userDoc.includes('全部有效'), 'USER-GUIDE 必须与代码 5 个事实温度档一致')
    assert.ok(!userDoc.includes('编辑保存'), 'USER-GUIDE 不得承诺不存在的 CORE.md 在线编辑保存能力')
    assert.ok(!html.includes(root), 'UI HTML 模板不得泄漏宿主机路径')

    const dashCall = await core.callTool('arupa_dashboard', { section: 'overview' })
    assert.ok(!dashCall.isError)
    const serialized = JSON.stringify(dashCall.structuredContent)
    assert.ok(!serialized.includes(root), 'arupa_dashboard 返回体严禁泄漏宿主机绝对路径')
    assert.equal(dashCall.structuredContent.view.observatory.restricted, false)
    assert.equal(dashCall.structuredContent.view.observatory.journalMarkdown, undefined, 'ViewModel 不得再返回 journalMarkdown')
    assert.ok(dashCall.structuredContent.view.observatory.obsession, 'ViewModel 必须返回脱敏 obsession 状态')
    assert.equal('psi' in dashCall.structuredContent.view.observatory.obsession, false, 'obsession 不得暴露数值 psi')
    assert.equal(dashCall.structuredContent.view.whitebox.wiki.docCount, 3)
    assert.equal(dashCall.structuredContent.view.persona.config.diagnostics.showHookInjection, false, 'showHookInjection 默认必须关闭')
    assert.equal(dashCall.structuredContent.view.persona.config.jepa.enabled, true, 'jepa.enabled 默认必须开启')
    assert.equal(dashCall.structuredContent.view.header.jepa.installed, false, '未安装/noop 编码器必须报告 installed: false')
    assert.equal(dashCall.structuredContent.view.header.jepa.mode, 'm3-fallback')
    core.dispose()

    const localHtml = renderDashboardHtml({ localMode: true })
    assert.ok(localHtml.includes('window.__ARUPA_LOCAL__'))

    // Permanent regression guard: every inline <script> block MUST parse cleanly in JS
    for (const docHtml of [html, localHtml]) {
      const scripts = [...docHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)]
      assert.ok(scripts.length >= 1, 'HTML 必须包含内联脚本')
      for (const m of scripts) {
        assert.doesNotThrow(() => new Function(m[1]), '内联脚本存在语法错误（检查 template literal 转义）')
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('U2: arupa_ui_action 全生命周期、TurnGate 隔离、手写保护、设置持久化与 latent.mode=off 生效', async () => {
  const root = makeTempDir('arupa-u2-')
  const cleanRoot = makeTempDir('arupa-u2-gen-')
  try {
    const paths = seedRoot(root)

    // peer_bot fail-closed on read, UI resource read, and write
    const peerCore = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'peer_bot', source: 'test' }),
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
    })
    assert.equal((await peerCore.callTool('arupa_ui_action', { action: 'load_state' })).isError, true)
    assert.equal((await peerCore.callTool('arupa_ui_action', { action: 'observe_collapse' })).isError, true)
    assert.equal((await peerCore.callTool('arupa_ui_action', { action: 'save_settings', settings: { latent: { mode: 'off' } } })).isError, true)
    await assert.rejects(() => peerCore.readResource(DASHBOARD_RESOURCE_URI), { code: 'PERMISSION_DENIED' })
    peerCore.dispose()

    // readonly can read whitebox/facts but observatory is restricted & writes denied
    const roCore = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'readonly', source: 'test' }),
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
    })
    const roLoad = await roCore.callTool('arupa_ui_action', { action: 'load_state' })
    assert.ok(!roLoad.isError)
    assert.equal(roLoad.structuredContent.view.observatory.restricted, true)
    assert.equal((await roCore.callTool('arupa_ui_action', { action: 'observe_collapse' })).isError, true)
    assert.equal((await roCore.callTool('arupa_ui_action', { action: 'toggle_pin', id: 1, pinned: true })).isError, true)
    roCore.dispose()

    // owner full lifecycle (seed obsession file to verify zero-psi redaction)
    const nowMs = Date.now()
    writeFile(join(paths.state, 'latent-obsession.json'), JSON.stringify({
      version: 1,
      state: 'preparing',
      psi: 0.67,
      vObs: [0.1, 0.2, 0.3],
      anchorCue: `记得问问 C:\\Users\\secret\\notes.md 的事`,
      notes: [{ text: '提前查一下 D:\\secret\\plan.txt', source: 'prep', at: nowMs - 3600_000 }],
      prepCount: 1,
      createdAt: nowMs - 86_400_000,
      updatedAt: nowMs - 3600_000,
      expiresAt: nowMs + 5 * 86_400_000,
    }))
    const core = createArupaMcpCore({
      paths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
    })

    // observe_collapse returns plain labels + sanitized obsession with zero psi/vObs/paths
    const collapse = await core.callTool('arupa_ui_action', { action: 'observe_collapse' })
    assert.ok(!collapse.isError)
    assert.ok(collapse.structuredContent.snapshot.settledLabel)
    assert.ok(collapse.structuredContent.snapshot.axes.every((a) => Boolean(a.plainLabel)))
    assert.equal(collapse.structuredContent.obsession.active, true)
    assert.equal(collapse.structuredContent.obsession.phaseLabel, '正在暗中积累线索')
    assert.equal('psi' in collapse.structuredContent.obsession, false)
    assert.equal('vObs' in collapse.structuredContent.obsession, false)
    assert.ok(!JSON.stringify(collapse.structuredContent.obsession).includes('C:\\Users\\secret'))
    assert.ok(!JSON.stringify(collapse.structuredContent.obsession).includes('D:\\secret'))

    // Edge cases for readObsessionPeek: expired, refractory, malformed JSON
    writeFile(join(paths.state, 'latent-obsession.json'), JSON.stringify({
      version: 1,
      state: 'incubating',
      psi: 0.4,
      anchorCue: '过期念头',
      createdAt: nowMs - 15 * 86_400_000,
      updatedAt: nowMs - 10 * 86_400_000,
      expiresAt: nowMs - 1000,
    }))
    const obsExpired = await core.callTool('arupa_ui_action', { action: 'observe_collapse' })
    assert.equal(obsExpired.structuredContent.obsession.active, false)
    assert.equal(obsExpired.structuredContent.obsession.state, 'dormant')

    writeFile(join(paths.state, 'latent-obsession.json'), JSON.stringify({
      version: 1,
      state: 'dormant',
      psi: 0,
      refractoryUntil: nowMs + 3 * 86_400_000,
    }))
    const obsRefractory = await core.callTool('arupa_ui_action', { action: 'observe_collapse' })
    assert.equal(obsRefractory.structuredContent.obsession.active, false)
    assert.equal(obsRefractory.structuredContent.obsession.inRefractory, true)

    writeFile(join(paths.state, 'latent-obsession.json'), '{broken-json')
    const obsMalformed = await core.callTool('arupa_ui_action', { action: 'observe_collapse' })
    assert.equal(obsMalformed.structuredContent.obsession.active, false)
    assert.equal(obsMalformed.structuredContent.obsession.state, 'dormant')

    // Traversal rejected on read_wiki_doc
    const trav = await core.callTool('arupa_ui_action', { action: 'read_wiki_doc', path: '../IDENTITY/CORE.md' })
    assert.equal(trav.isError, true)

    // Valid doc read
    const doc = await core.callTool('arupa_ui_action', { action: 'read_wiki_doc', path: '01-SELF/边界.md' })
    assert.ok(!doc.isError)
    assert.ok(doc.structuredContent.doc.content.includes('只讲真实证据'))

    // search_facts, toggle_pin, archive_fact
    const pin = await core.callTool('arupa_ui_action', { action: 'toggle_pin', id: 1, pinned: true })
    assert.ok(!pin.isError)
    assert.equal(pin.structuredContent.facts.counts.pinned, 1)

    const arch = await core.callTool('arupa_ui_action', { action: 'archive_fact', id: 1 })
    assert.ok(!arch.isError)
    assert.equal(arch.structuredContent.facts.counts.archived, 1)

    // genesis_persona protects handwritten CORE.md, and succeeds with backup when overwriteWithBackup=true
    const blocked = await core.callTool('arupa_ui_action', {
      action: 'genesis_persona',
      genesis: { userName: '老友', assistantName: '星炬', selfDescription: '测试定位' },
    })
    assert.equal(blocked.isError, true)
    assert.ok(blocked.content[0].text.includes('HANDWRITTEN_PROTECTED'))

    const backedUp = await core.callTool('arupa_ui_action', {
      action: 'genesis_persona',
      genesis: { userName: '老友', assistantName: '星炬', selfDescription: '备份覆写定位', overwriteWithBackup: true },
    })
    assert.ok(!backedUp.isError)
    assert.ok(existsSync(join(root, 'IDENTITY', 'SNAPSHOTS')))

    // save_settings persists diagnostics.showHookInjection true -> false
    const saveDiagOn = await core.callTool('arupa_ui_action', {
      action: 'save_settings',
      settings: { diagnostics: { showHookInjection: true } },
    })
    assert.ok(!saveDiagOn.isError)
    assert.equal(saveDiagOn.structuredContent.config.diagnostics.showHookInjection, true)
    const saveDiagOff = await core.callTool('arupa_ui_action', {
      action: 'save_settings',
      settings: { diagnostics: { showHookInjection: false } },
    })
    assert.ok(!saveDiagOff.isError)
    assert.equal(saveDiagOff.structuredContent.config.diagnostics.showHookInjection, false)

    // save_settings persists to arupa-ui-config.json and silences arupaTurnStep when mode === 'off'
    const saveOff = await core.callTool('arupa_ui_action', {
      action: 'save_settings',
      settings: { latent: { mode: 'off' } },
    })
    assert.ok(!saveOff.isError)
    assert.ok(existsSync(join(paths.state, UI_CONFIG_FILENAME)))
    const stepOff = await arupaTurnStep({
      paths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      userText: '测试静止模式',
    })
    assert.equal(stepOff.skipped, true)
    assert.equal(stepOff.reason, 'latent-off')
    assert.equal(stepOff.suffix, '')
    writeRuntimeUiConfig(paths, { latent: { mode: 'active' } })
    core.dispose()

    // JEPA live capsule toggle: installed -> ON reranks via ONNX, OFF skips session & falls back to M3, ON recovers immediately
    const jepaRoot = makeTempDir('arupa-u2-jepa-')
    try {
      const jp = seedRoot(jepaRoot)
      const jStore = openMemoryStore(jp.memoryDb)
      jStore.insert({
        subject: '用户',
        predicate: '备用相机',
        object: '富士 X100V',
        type: 'fact',
        quote: '备用相机是富士 X100V',
        source_ref: 'session:u2-jepa',
        confidence: 0.55,
      })
      jStore.close()
      let runCalls = 0
      const liveEnc = createPragmaticEncoderPort({
        sessionFactory: async () => ({
          run: async (feeds) => {
            runCalls++
            const t = String(feeds?.text ?? '')
            if (t.includes('相机') && !t.includes('FM2') && !t.includes('X100V')) return { z_pred: { data: new Float32Array([1, 0]) } }
            if (t.includes('X100V')) return { z_pred: { data: new Float32Array([1, 0]) } }
            return { z_pred: { data: new Float32Array([0, 1]) } }
          },
        }),
      })
      const jCore = createArupaMcpCore({
        paths: jp,
        turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
        pragmaticEncoder: liveEnc,
      })
      const hOn = await jCore.callTool('arupa_health', {})
      assert.equal(hOn.structuredContent.jepa.installed, true)
      assert.equal(hOn.structuredContent.jepa.enabled, true)
      assert.equal(hOn.structuredContent.jepa.mode, 'jepa-onnx')
      const rOn = await jCore.callTool('recall_memory', { query: '相机' })
      assert.ok(rOn.structuredContent.items.length >= 2)
      assert.equal(rOn.structuredContent.items[0].object, '富士 X100V')
      assert.ok(runCalls > 0)

      const offRes = await jCore.callTool('arupa_ui_action', { action: 'save_settings', settings: { jepa: { enabled: false } } })
      assert.ok(!offRes.isError)
      assert.equal(offRes.structuredContent.jepa.installed, true)
      assert.equal(offRes.structuredContent.jepa.enabled, false)
      assert.equal(offRes.structuredContent.jepa.mode, 'm3-fallback')
      const hOff = await jCore.callTool('arupa_health', {})
      assert.equal(hOff.structuredContent.jepa.installed, true)
      assert.equal(hOff.structuredContent.jepa.enabled, false)
      assert.equal(hOff.structuredContent.jepa.mode, 'm3-fallback')
      const callsBeforeOff = runCalls
      const rOff = await jCore.callTool('recall_memory', { query: '相机' })
      assert.ok(!rOff.isError)
      assert.equal(runCalls, callsBeforeOff, '关闭 JEPA 后 recall_memory 不得再调用 ONNX 推理')

      const onAgain = await jCore.callTool('arupa_ui_action', { action: 'save_settings', settings: { jepa: { enabled: true } } })
      assert.ok(!onAgain.isError)
      assert.equal(onAgain.structuredContent.jepa.installed, true)
      assert.equal(onAgain.structuredContent.jepa.enabled, true)
      assert.equal(onAgain.structuredContent.jepa.mode, 'jepa-onnx')
      const rRecovered = await jCore.callTool('recall_memory', { query: '相机' })
      assert.equal(rRecovered.structuredContent.items[0].object, '富士 X100V')
      assert.ok(runCalls > callsBeforeOff, '重新开启 JEPA 后必须立即恢复 ONNX 推理重排')

      // External cross-process config write (bypassing save_settings) MUST take effect on existing jCore immediately
      writeRuntimeUiConfig(jp, { jepa: { enabled: false } })
      const callsBeforeExtOff = runCalls
      const hExtOff = await jCore.callTool('arupa_health', {})
      assert.equal(hExtOff.structuredContent.jepa.installed, true)
      assert.equal(hExtOff.structuredContent.jepa.enabled, false)
      assert.equal(hExtOff.structuredContent.jepa.mode, 'm3-fallback')
      const rExtOff = await jCore.callTool('recall_memory', { query: '相机' })
      assert.ok(!rExtOff.isError)
      assert.equal(runCalls, callsBeforeExtOff, '外部进程写入 jepa.enabled=false 后不得再触发 ONNX 推理')
      jCore.dispose()

      // P1 regression: concurrent setEnabled(true) during in-flight cold-start initOnce MUST NOT spawn duplicate sessions
      let factoryCalls = 0
      const raceEnc = createPragmaticEncoderPort({
        sessionFactory: async () => {
          factoryCalls++
          await new Promise((r) => setTimeout(r, 30))
          return { run: async () => ({ z_pred: { data: new Float32Array([1, 0]) } }) }
        },
      })
      const p1 = raceEnc.ready()
      raceEnc.setEnabled(true)
      const p2 = raceEnc.ready()
      const [ok1, ok2] = await Promise.all([p1, p2])
      assert.equal(ok1, true)
      assert.equal(ok2, true)
      assert.equal(factoryCalls, 1, '冷启动初始化期间并发 setEnabled(true) 严禁创建第二个 ONNX 会话')
      raceEnc.dispose()
    } finally {
      rmSync(jepaRoot, { recursive: true, force: true })
    }

    // Fresh root allows genesis_persona cleanly and marks files generated-by
    const cleanPaths = resolvePaths({ dataRoot: cleanRoot })
    const genCore = createArupaMcpCore({
      paths: cleanPaths,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
      pragmaticEncoder: createNoopPragmaticEncoder('off'),
    })
    const genOk = await genCore.callTool('arupa_ui_action', {
      action: 'genesis_persona',
      genesis: { userName: '林深', assistantName: '无相', selfDescription: '冷静精准的技术伙伴', coreTraits: ['客观', '直白'] },
    })
    assert.ok(!genOk.isError)
    assert.ok(readFileSync(join(cleanRoot, 'IDENTITY', 'CORE.md'), 'utf8').includes('<!-- generated-by: dsh-arupa -->'))
    assert.ok(existsSync(join(cleanRoot, 'WIKI', '01-SELF', '风格与边界.md')))
    assert.ok(existsSync(join(cleanRoot, 'WIKI', '02-BOND', '关系定位.md')))
    genCore.dispose()

    // PR #56 P1-1 & P2-1 regression: V2 VAULT without CORE.md MUST be protected from genesis_persona and report exact migration counts
    const v2Root = makeTempDir('arupa-u2-v2-')
    try {
      writeFile(join(v2Root, 'VAULT', '02-USER', 'a.md'), '# 旧记忆\n必须保留。\n')
      writeFile(join(v2Root, 'VAULT', '05-PROJECTS', 'old.md'), '# 旧项目\n待归档。\n')
      const v2Paths = resolvePaths({ dataRoot: v2Root })
      const v2Core = createArupaMcpCore({
        paths: v2Paths,
        turnGate: createStaticTurnGate({ role: 'owner', source: 'test' }),
        pragmaticEncoder: createNoopPragmaticEncoder('off'),
      })
      const preLoad = await v2Core.callTool('arupa_ui_action', { action: 'load_state' })
      assert.ok(!preLoad.isError)
      assert.equal(preLoad.structuredContent.view.header.layout, 'v2')
      assert.equal(preLoad.structuredContent.view.persona.hasHandwrittenFiles, true)
      assert.equal(preLoad.structuredContent.view.runtime.migration.canMigrate, true)
      assert.equal(preLoad.structuredContent.view.runtime.migration.hasVault, true)
      assert.equal(preLoad.structuredContent.view.runtime.migration.toWriteCount, 1)
      assert.equal(preLoad.structuredContent.view.runtime.migration.toArchiveCount, 1)

      const genBlocked = await v2Core.callTool('arupa_ui_action', {
        action: 'genesis_persona',
        genesis: { selfDescription: '不得遮蔽旧记忆', overwriteWithBackup: true },
      })
      assert.equal(genBlocked.isError, true)
      assert.ok(genBlocked.content[0].text.includes('V2_VAULT_NEEDS_MIGRATION'))
      assert.equal(existsSync(join(v2Root, 'WIKI')), false, '拦截时绝不得创建 WIKI/')

      const postBlockedLoad = await v2Core.callTool('arupa_ui_action', { action: 'load_state' })
      assert.equal(postBlockedLoad.structuredContent.view.header.layout, 'v2')
      assert.equal(postBlockedLoad.structuredContent.view.whitebox.wiki.docCount, 2)

      const migRes = await v2Core.callTool('arupa_ui_action', { action: 'apply_migration' })
      assert.ok(!migRes.isError)
      assert.equal(migRes.structuredContent.migrated, true)
      assert.equal(migRes.structuredContent.status, 'migrated')
      assert.equal(migRes.structuredContent.writtenCount, 1)
      assert.equal(migRes.structuredContent.archivedCount, 1)
      assert.equal(migRes.structuredContent.view.header.layout, 'v3')
      v2Core.dispose()
    } finally {
      rmSync(v2Root, { recursive: true, force: true })
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(cleanRoot, { recursive: true, force: true })
  }
})

test('U3: arupa ui 本地回环 Web 控制台安全基线（拒 0.0.0.0、GET / 零泄漏、Token/Origin/Host/415 校验）', async () => {
  const root = makeTempDir('arupa-u3-')
  try {
    const paths = seedRoot(root)
    await assert.rejects(
      () => startLocalUiServer({ paths, host: '0.0.0.0', pragmaticEncoder: createNoopPragmaticEncoder('off') }),
      /UI_NON_LOOPBACK_REJECTED/,
    )

    const srv = await startLocalUiServer({ paths, host: '127.0.0.1', port: 0, pragmaticEncoder: createNoopPragmaticEncoder('off') })
    try {
      const tokenMatch = /#token=([0-9a-f]+)/.exec(srv.launchUrl)
      assert.ok(tokenMatch)
      const token = tokenMatch[1]

      const rPage = await fetch(`${srv.baseUrl}/`)
      assert.equal(rPage.status, 200)
      assert.ok(rPage.headers.get('content-security-policy')?.includes("default-src 'none'"))
      const pageText = await rPage.text()
      assert.ok(!pageText.includes(token), 'GET / 严禁将鉴权 token 写进 HTML')
      assert.ok(!pageText.includes('尼康 FM2'), 'GET / 严禁泄漏任何用户记忆')

      const r401 = await fetch(`${srv.baseUrl}/api/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'load_state' }),
      })
      assert.equal(r401.status, 401)

      const r415 = await fetch(`${srv.baseUrl}/api/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'X-Arupa-UI-Token': token },
        body: '{}',
      })
      assert.equal(r415.status, 415)

      const r415Suffix = await fetch(`${srv.baseUrl}/api/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json-evil', 'X-Arupa-UI-Token': token },
        body: '{}',
      })
      assert.equal(r415Suffix.status, 415)

      const r413 = await fetch(`${srv.baseUrl}/api/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Arupa-UI-Token': token },
        body: JSON.stringify({ action: 'load_state', pad: 'x'.repeat(256 * 1024 + 1024) }),
      })
      assert.equal(r413.status, 413)

      const r400 = await fetch(`${srv.baseUrl}/api/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Arupa-UI-Token': token },
        body: '{invalid-json',
      })
      assert.equal(r400.status, 400)

      const r404 = await fetch(`${srv.baseUrl}/nope`)
      assert.equal(r404.status, 404)

      const rOrigin = await fetch(`${srv.baseUrl}/api/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Arupa-UI-Token': token, Origin: 'https://evil.example' },
        body: JSON.stringify({ action: 'load_state' }),
      })
      assert.equal(rOrigin.status, 403)

      const hostStatus = await new Promise((resolveStatus, reject) => {
        const req = httpRequest({
          hostname: '127.0.0.1',
          port: srv.port,
          path: '/api/rpc',
          method: 'POST',
          headers: { Host: 'evil.rebind:80', 'Content-Type': 'application/json', 'X-Arupa-UI-Token': token },
        }, (res) => { res.resume(); resolveStatus(res.statusCode) })
        req.on('error', reject)
        req.end(JSON.stringify({ action: 'load_state' }))
      })
      assert.equal(hostStatus, 403)

      const rOk = await fetch(`${srv.baseUrl}/api/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Arupa-UI-Token': token },
        body: JSON.stringify({ action: 'load_state' }),
      })
      assert.equal(rOk.status, 200)
      const json = await rOk.json()
      assert.equal(json.ok, true)
      assert.equal(json.view.header.hostSurface, 'local-web')
      assert.ok(!JSON.stringify(json).includes(root))
    } finally {
      await srv.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('U4: CLI 交互菜单纯状态机导航/切换与非 TTY 零阻塞直出', () => {
  assert.equal(MENU_ITEMS.length, 7)
  let st = createCliMenuState({
    header: { version: '3.1.2', layout: 'v3', latentMode: 'active', turnCount: 5, factCount: 2, jepa: { mode: 'jepa-onnx' } },
    observatory: {
      restricted: false,
      snapshot: {
        settledness: 'adapting',
        settledLabel: '自然磨合微调中',
        orientationSummary: '温和克制',
        axes: [{ plainLabel: '相处温度', label: '共在', qualitative: '平衡' }],
        illuminatedSeeds: [],
      },
      obsession: { active: false, phaseLabel: '当前无特殊起念' },
      manas: [],
    },
    persona: { corePreview: '# CORE\n', config: { latent: { mode: 'active', associativePriming: true }, diagnostics: { showHookInjection: false }, jepa: { enabled: true } } },
    whitebox: { wiki: { docs: [] }, facts: { counts: {}, items: [] } },
    runtime: { jepa: { installed: true, enabled: true, mode: 'jepa-onnx', ready: true }, migration: { alreadyV3: true } },
  })
  const home = renderCliMenuFrame(st)
  assert.ok(home.includes('无相 · Arupa'))
  assert.ok(home.includes('视界观星与状态坍缩'))
  assert.ok(home.includes('人格档案与空白库初始化'))

  const overviewFrame = renderCliMenuFrame(stepCliMenuKey(st, { str: '1' }).state)
  assert.ok(overviewFrame.includes('自然磨合微调中'))
  assert.ok(overviewFrame.includes('Agent 起念'))
  const personaFrame = renderCliMenuFrame(stepCliMenuKey(st, { str: '4' }).state)
  assert.ok(personaFrame.includes('人格档案与空白库初始化'))

  st = stepCliMenuKey(st, { name: 'down' }).state
  assert.equal(st.cursor, 1)
  const enterSettings = stepCliMenuKey(st, { str: '3' })
  assert.equal(enterSettings.state.screen, 'settings')
  const toggleMode = stepCliMenuKey(enterSettings.state, { name: 'return' })
  assert.deepEqual(toggleMode.effect, { type: 'save_settings', patch: { latent: { mode: 'shadow' } } })
  // Move cursor to diagnostics.showHookInjection (row 9: mode=0, 7 latent toggles=1..7, proactive=8, diagnostics=9)
  let sDiag = enterSettings.state
  for (let i = 0; i < 9; i++) sDiag = stepCliMenuKey(sDiag, { name: 'down' }).state
  assert.equal(sDiag.subCursor, 9)
  const toggleDiag = stepCliMenuKey(sDiag, { name: 'return' })
  assert.deepEqual(toggleDiag.effect, { type: 'save_settings', patch: { diagnostics: { showHookInjection: true } } })
  const settingsFrame = renderCliMenuFrame(sDiag)
  assert.ok(settingsFrame.includes('诊断：思维链显示人格与历史片段注入'))
  const enterJepa = stepCliMenuKey(st, { str: '6' })
  assert.equal(enterJepa.state.screen, 'jepa')
  const jepaFrameOn = renderCliMenuFrame(enterJepa.state)
  assert.ok(jepaFrameOn.includes('切换 JEPA 开关'))
  const toggleJepaOff = stepCliMenuKey(enterJepa.state, { str: 't' })
  assert.deepEqual(toggleJepaOff.effect, { type: 'save_settings', patch: { jepa: { enabled: false } } })
  const uninstalledState = {
    ...enterJepa.state,
    view: {
      ...enterJepa.state.view,
      header: { ...enterJepa.state.view.header, jepa: { installed: false, enabled: false, mode: 'm3-fallback' } },
      runtime: { ...enterJepa.state.view.runtime, jepa: { installed: false, enabled: false, mode: 'm3-fallback', ready: false } },
    },
  }
  assert.equal(stepCliMenuKey(uninstalledState, { str: 't' }).effect, null, '未安装 JEPA 时按 t 不得触发开关')
  assert.ok(!renderCliMenuFrame(uninstalledState).includes('切换 JEPA 开关'))
  assert.ok(renderCliMenuFrame(uninstalledState).includes('M3（未安装 JEPA 运行包）'))
  const back = stepCliMenuKey(toggleMode.state, { str: 'b' }).state
  assert.equal(back.screen, 'home')
  assert.equal(stepCliMenuKey(back, { str: 'q' }).state.shouldQuit, true)

  const arupaCli = resolve(PACKAGE_ROOT, 'bin', 'arupa.mjs')
  const nonTty = spawnSync(process.execPath, [arupaCli, 'menu'], {
    encoding: 'utf8',
    env: { ...process.env, ARUPA_NON_INTERACTIVE: '1' },
    timeout: 5000,
  })
  assert.equal(nonTty.status, 0)
  assert.ok(nonTty.stdout.includes('非交互终端'))
})

test('U5: installJepaRuntime 与 arupa jepa-install（dry-run / 安装 / 篡改拒装 / 既有目录回滚 / symlink 拒绝）', () => {
  const srcDir = makeTempDir('arupa-u5-src-')
  const badDir = makeTempDir('arupa-u5-bad-')
  const targetParent = makeTempDir('arupa-u5-tgt-')
  const targetDir = join(targetParent, 'jepa-win-x64')
  try {
    const modelBytes = Buffer.from('FAKE-ONNX-V1')
    const tokBytes = Buffer.from(JSON.stringify(makeMiniUnigramJson()))
    writeFileSync(join(srcDir, DEFAULT_JEPA_MODEL_FILE), modelBytes)
    writeFileSync(join(srcDir, DEFAULT_JEPA_TOKENIZER_FILE), tokBytes)
    writeFileSync(join(srcDir, DEFAULT_JEPA_MANIFEST_FILE), JSON.stringify({
      modelId: 'test-jepa-v1',
      textPrefix: 'passage: ',
      files: {
        [DEFAULT_JEPA_MODEL_FILE]: sha256(modelBytes),
        [DEFAULT_JEPA_TOKENIZER_FILE]: sha256(tokBytes),
      },
    }))

    // dry-run does not create targetDir
    const dry = installJepaRuntime({ fromPath: srcDir, targetDir, dryRun: true })
    assert.equal(dry.ok, true)
    assert.equal(dry.dryRun, true)
    assert.equal(dry.installed, false)
    assert.equal(existsSync(targetDir), false)

    // real install via CLI subprocess
    const arupaCli = resolve(PACKAGE_ROOT, 'bin', 'arupa.mjs')
    const cliRes = spawnSync(process.execPath, [arupaCli, 'jepa-install', '--from', srcDir, '--target', targetDir, '--json'], {
      encoding: 'utf8',
    })
    assert.equal(cliRes.status, 0, cliRes.stderr || cliRes.stdout)
    const parsed = JSON.parse(cliRes.stdout)
    assert.equal(parsed.ok, true)
    assert.equal(parsed.installed, true)
    assert.ok(existsSync(join(targetDir, DEFAULT_JEPA_MODEL_FILE)))

    // tampered source rejected without overwriting existing valid targetDir
    writeFileSync(join(badDir, DEFAULT_JEPA_MODEL_FILE), Buffer.from('TAMPERED'))
    writeFileSync(join(badDir, DEFAULT_JEPA_TOKENIZER_FILE), tokBytes)
    writeFileSync(join(badDir, DEFAULT_JEPA_MANIFEST_FILE), JSON.stringify({
      modelId: 'test-jepa-bad',
      files: {
        [DEFAULT_JEPA_MODEL_FILE]: sha256(modelBytes),
        [DEFAULT_JEPA_TOKENIZER_FILE]: sha256(tokBytes),
      },
    }))
    const badRes = installJepaRuntime({ fromPath: badDir, targetDir })
    assert.equal(badRes.ok, false)
    assert.ok(String(badRes.reason).startsWith('hash-mismatch:'))
    assert.equal(readFileSync(join(targetDir, DEFAULT_JEPA_MODEL_FILE), 'utf8'), 'FAKE-ONNX-V1', '失败安装不得破坏既有目标目录')

    // real archive (.tar.gz) install succeeds with pre-extraction listing inspection
    const archivePath = join(targetParent, 'jepa-bundle.tar.gz')
    const archiveTargetDir = join(targetParent, 'jepa-from-tar')
    const mkTar = spawnSync('tar', ['-czf', archivePath, '-C', srcDir, '.'], { encoding: 'utf8' })
    assert.equal(mkTar.status, 0, mkTar.stderr || mkTar.stdout)
    const tarInstall = installJepaRuntime({ fromPath: archivePath, targetDir: archiveTargetDir })
    assert.equal(tarInstall.ok, true, `tar.gz install failed: ${tarInstall.reason}`)
    assert.equal(tarInstall.installed, true)
    assert.ok(existsSync(join(archiveTargetDir, DEFAULT_JEPA_MODEL_FILE)))

    // PR #56 P2-2 symmetric overlap regression: target inside source MUST be rejected
    const nestedTarget = join(srcDir, 'runtime', 'jepa')
    const overlapRes = installJepaRuntime({ fromPath: srcDir, targetDir: nestedTarget })
    assert.equal(overlapRes.ok, false)
    assert.equal(overlapRes.reason, 'target-inside-source')
    assert.equal(existsSync(join(srcDir, 'runtime')), false)

    // symlinked source rejected
    const linkSrc = join(targetParent, 'src-link')
    try {
      symlinkSync(srcDir, linkSrc, process.platform === 'win32' ? 'junction' : 'dir')
      const symRes = installJepaRuntime({ fromPath: linkSrc, targetDir: join(targetParent, 'jepa-sym') })
      assert.equal(symRes.ok, false)
      assert.equal(symRes.reason, 'symlink-rejected')
    } catch (err) {
      if (err?.code !== 'EPERM' && err?.code !== 'EACCES') throw err
    }
  } finally {
    rmSync(srcDir, { recursive: true, force: true })
    rmSync(badDir, { recursive: true, force: true })
    rmSync(targetParent, { recursive: true, force: true })
  }
})

test('U6: DSH client.js 统一对齐 CANONICAL_UI_CONTRACT（4 页签、3D 星图 Canvas 生命周期、Hero JEPA 胶囊开关与 5 档事实筛选）', async () => {
  const { apply: dshApply } = await import('../lib/index.js')
  const { DISCOVERY_REL } = await import('../lib/views.js')
  const { makeHostCtx } = await import('./support/host-doubles.js')

  const tmp = makeTempDir('arupa-u6-')
  const osHome = join(tmp, 'os-home')
  const dshHome = join(tmp, 'dsh-home')
  const dataRoot = join(tmp, 'persona')
  const stateDir = join(tmp, 'state')
  mkdirSync(osHome, { recursive: true })
  mkdirSync(dshHome, { recursive: true })
  const paths = seedRoot(dataRoot)
  // Seed one fading (dormant) and one archived fact + one pinned fact with a secret-looking quote
  const s = openMemoryStore(paths.memoryDb)
  const pinId = s.insert({
    subject: '用户', predicate: '约定', object: '周五夜谈', type: 'fact',
    quote: '记住密钥 sk-1234567890abcdef 不能外传', source_ref: 's:u6', pinned: true,
  })
  const fadeId = s.insert({
    subject: '用户', predicate: '旧梗', object: '蓝山咖啡', type: 'episode',
    quote: '上周提到蓝山咖啡', source_ref: 's:u6',
  })
  s.db.prepare("UPDATE memory_gist SET status='dormant', forget_stage=1 WHERE id=?").run(fadeId)
  const archId = s.insert({
    subject: '用户', predicate: '旧事', object: '归档备忘', type: 'episode',
    quote: '这条已归档保留原话', source_ref: 's:u6',
  })
  s.archiveById(archId)
  s.close()
  assert.ok(pinId > 0)

  const origProfile = process.env.USERPROFILE
  const origHome = process.env.HOME
  const origWindow = globalThis.window
  const origDoc = globalThis.document
  process.env.USERPROFILE = osHome
  process.env.HOME = osHome

  const config = {
    dataRoot,
    stateDir,
    persona: { assistantName: '无相', userName: '老友', promptMode: 'full' },
    factMemory: { enabled: true, dailySafetyNet: false },
    proactive: { enabled: false },
    snapshot: { enabled: false },
    memory: { enabled: false },
    phases: { enabled: false },
    latent: { mode: 'active' },
    jepa: { enabled: true },
  }
  const host = makeHostCtx({
    profileContext: { home: dshHome, dir: join(dshHome, 'profiles', 'test'), patchPath: join(dshHome, 'patch.yml'), name: 'test' },
  })
  try {
    dshApply(host.ctx, config)
    const presencePath = join(stateDir, 'views', 'presence.json')
    const factsPath = join(stateDir, 'views', 'facts.json')
    assert.ok(existsSync(presencePath), 'DSH apply() 必须写出 presence.json')
    const pv = JSON.parse(readFileSync(presencePath, 'utf8'))
    assert.equal(pv.layout, 'v3')
    assert.ok(pv.jepa && typeof pv.jepa.installed === 'boolean' && typeof pv.jepa.mode === 'string')
    assert.equal('runtimeDir' in pv.jepa, false, 'presence.json 的 jepa 字段严禁包含宿主机 runtimeDir 路径')
    assert.ok(!JSON.stringify(pv).includes(tmp), 'presence.json 严禁泄漏宿主机路径')
    assert.ok(String(pv.corePreview ?? '').includes('客观冷静'), 'presence.json 应暴露脱敏 CORE.md 预览')

    const fv = JSON.parse(readFileSync(factsPath, 'utf8'))
    assert.ok(Array.isArray(fv.fadingFacts) && fv.fadingFacts.length === 1)
    assert.ok(Array.isArray(fv.archivedFacts) && fv.archivedFacts.length === 1)
    const pinRow = fv.facts.find((f) => f.id === pinId)
    assert.ok(pinRow && pinRow.band === 'pinned')
    assert.ok(!String(pinRow.quote).includes('sk-1234567890abcdef'), 'facts.json quote 必须脱敏密钥')

    // Lightweight DOM/Canvas double for testing attachStarCanvas lifecycle
    const makeCtx2d = () => ({
      setTransform() {},
      fillRect() {},
      createRadialGradient: () => ({ addColorStop() {} }),
      save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
      beginPath() {}, arc() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {},
      setLineDash() {}, quadraticCurveTo() {}, closePath() {}, drawImage() {},
      measureText: (t) => ({ width: String(t).length * 8 }),
      fillText() {},
      globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
    })
    const listeners = new Map()
    const mockCanvas = {
      width: 0, height: 0, style: {},
      parentElement: { clientWidth: 640 },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 332 }),
      getContext: () => makeCtx2d(),
      addEventListener: (ev, fn) => listeners.set(ev, fn),
      removeEventListener: (ev) => listeners.delete(ev),
    }
    const mockHud = { textContent: '' }
    globalThis.document = {
      hidden: false,
      createElement: () => ({ width: 0, height: 0, getContext: () => makeCtx2d() }),
      addEventListener() {},
      removeEventListener() {},
    }

    let factory = null
    globalThis.window = {
      devicePixelRatio: 2,
      matchMedia: () => ({ matches: true }),
      __ModuleLoader__: { load: (def) => { factory = def.factory } },
    }
    await import(`../lib/client.js?u6=${Date.now()}`)
    const states = []
    const refs = []
    let hookIdx = 0
    let refIdx = 0
    const FakeReact = {
      createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
      useState(init) {
        const i = hookIdx++
        if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
        return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v }]
      },
      useRef(v) {
        const i = refIdx++
        if (!(i in refs)) refs[i] = { current: v }
        return refs[i]
      },
      useEffect: (fn) => { try { fn() } catch { /* ignore */ } },
    }
    const mod = factory((id) => {
      if (id === 'react') return FakeReact
      throw new Error(`unexpected require: ${id}`)
    })
    const mutations = []
    const captured = {}
    const fakeForm = {
      getSnapshot: () => ({ status: 'ready', value: config, revision: 1, writable: true }),
      subscribe: () => () => {},
      mutate: async (ops) => { mutations.push(ops); return true },
    }
    const clientCtx = {
      remote: {
        $host: { home: osHome, isLoopback: true },
        session: { list: async () => ({ value: [{ id: 's1' }] }), modelCatalog: async () => ({ value: { groups: [] } }) },
        workspaceFiles: { read: async (_sid, abs) => ({ value: { text: readFileSync(abs, 'utf8') } }) },
      },
      configForms: { get: () => fakeForm },
      slots: { inject: (_n, cb) => cb(), register: (opts, Comp) => { captured[opts.name] = Comp; return () => {} } },
    }
    mod.apply(clientCtx)
    const Entry = captured['plugins.bundle.config']
    const el = Entry({ view: 'page', form: fakeForm, ctx: clientCtx })

    const walkAll = (node, out = { buttons: [], canvases: [], divs: [], text: '' }) => {
      if (typeof node === 'string' || typeof node === 'number') { out.text += String(node); return out }
      if (!node || typeof node !== 'object') return out
      if (Array.isArray(node)) { node.forEach((c) => walkAll(c, out)); return out }
      if (typeof node.type === 'function') return walkAll(node.type({ ...(node.props ?? {}), children: node.children }), out)
      if (node.type === 'button') out.buttons.push(node)
      if (node.type === 'canvas') out.canvases.push(node)
      if (node.type === 'div' && typeof node.props?.ref === 'function') out.divs.push(node)
      if (Array.isArray(node.children)) node.children.forEach((c) => walkAll(c, out))
      return out
    }

    hookIdx = 0; refIdx = 0
    el.type(el.props)
    await new Promise((r) => setTimeout(r, 40))

    // Simulate installed JEPA to verify Hero role="switch" capsule mutation
    states[12] = { ...states[12], jepa: { installed: true, enabled: true, ready: true, degraded: false, mode: 'jepa-onnx', reason: null } }
    hookIdx = 0; refIdx = 0
    const first = walkAll(el.type(el.props))
    const totalHooks = hookIdx
    assert.ok(!first.text.includes('复制共在手记'), 'DSH client.js 必须已移除「复制共在手记」')
    for (const tab of CANONICAL_UI_CONTRACT.tabs) {
      assert.ok(first.buttons.some((b) => JSON.stringify(b.children ?? '').includes(tab.label)), `缺少规范页签：${tab.label}`)
    }
    for (const actLabel of CANONICAL_UI_CONTRACT.observatory.primaryActions) {
      assert.ok(first.buttons.some((b) => JSON.stringify(b.children ?? '').includes(actLabel)), `缺少规范按钮：${actLabel}`)
    }

    // Exercise 3D canvas lifecycle: ref identity stays stable across re-renders, canvas mounts BEFORE hud still updates HUD live
    assert.ok(first.divs.length >= 1 && first.canvases.length >= 1)
    const canvasRefBefore = first.canvases[0].props.ref
    const hudRefBefore = first.divs[0].props.ref
    try {
      canvasRefBefore(mockCanvas)
      hudRefBefore(mockHud)
      assert.ok(listeners.has('pointerdown') && listeners.has('pointermove'), '3D 星图必须绑定指针交互事件')
      listeners.get('pointermove')({ clientX: 320, clientY: 152 })
      listeners.get('pointerdown')({ clientX: 320, clientY: 152, pointerId: 1 })
      listeners.get('pointerup')({ clientX: 320, clientY: 152, pointerId: 1 })
      assert.ok(mockHud.textContent.includes('黑洞视界核'), `canvas 先于 HUD 挂载后悬停内核仍应实时更新 HUD，实际: ${mockHud.textContent}`)

      // Re-render and verify ref identities stay strictly identical (no React teardown/remount churn)
      hookIdx = 0; refIdx = 0
      const rerendered = walkAll(el.type(el.props))
      assert.equal(rerendered.canvases[0].props.ref, canvasRefBefore, 'canvas ref 回调必须在重渲染间保持引用稳定')
      assert.equal(rerendered.divs[0].props.ref, hudRefBefore, 'HUD ref 回调必须在重渲染间保持引用稳定')
    } finally {
      canvasRefBefore?.(null)
    }
    assert.equal(listeners.size, 0, '卸载 3D 星图 canvas 时必须移除全部事件监听')

    // Hero JEPA role="switch" capsule mutates ['jepa', 'enabled']
    const jepaSwitch = first.buttons.find((b) => b.props?.role === 'switch')
    assert.ok(jepaSwitch, '已安装 JEPA 时 Hero 必须渲染 role="switch" 胶囊开关')
    await jepaSwitch.props.onClick()
    assert.deepEqual(mutations[0], [{ op: 'set', path: ['jepa', 'enabled'], value: false }])

    // Switch to Tab 2 -> SQLite 5-band fact filter & quote provenance, 0 hook drift
    const wbTabBtn = first.buttons.find((b) => JSON.stringify(b.children ?? '').includes('白盒记忆库'))
    wbTabBtn.props.onClick()
    await new Promise((r) => setTimeout(r, 30))
    hookIdx = 0; refIdx = 0
    const wbTree = walkAll(el.type(el.props))
    assert.equal(hookIdx, totalHooks)
    const factsBtn = wbTree.buttons.find((b) => JSON.stringify(b.children ?? '').includes('事实记忆（SQLite）'))
    factsBtn.props.onClick()
    hookIdx = 0; refIdx = 0
    const factsAll = walkAll(el.type(el.props))
    assert.equal(hookIdx, totalHooks)
    for (const lbl of ['全部有效', '核心钉住', '鲜活活跃', '正在淡出', '已归档']) {
      assert.ok(factsAll.buttons.some((b) => JSON.stringify(b.children ?? '').includes(lbl)), `缺少事实温度档按钮：${lbl}`)
    }
    assert.ok(factsAll.text.includes('周五夜谈') && !factsAll.text.includes('sk-1234567890abcdef'))

    const fadingBtn = factsAll.buttons.find((b) => JSON.stringify(b.children ?? '').includes('正在淡出'))
    fadingBtn.props.onClick()
    hookIdx = 0; refIdx = 0
    const factsFading = walkAll(el.type(el.props))
    assert.equal(hookIdx, totalHooks)
    assert.ok(factsFading.text.includes('蓝山咖啡'))

    const archBtn = factsFading.buttons.find((b) => JSON.stringify(b.children ?? '').includes('已归档'))
    archBtn.props.onClick()
    hookIdx = 0; refIdx = 0
    const factsArch = walkAll(el.type(el.props))
    assert.equal(hookIdx, totalHooks)
    assert.ok(factsArch.text.includes('归档备忘') && factsArch.text.includes('这条已归档保留原话'))

    const idx = JSON.parse(readFileSync(join(osHome, DISCOVERY_REL), 'utf8'))
    assert.equal(idx.entries[dataRoot].views.presence, presencePath)

    // PR #58 P1-1: external shared config write MUST NOT be clobbered by unrelated DSH settings update,
    // and DSH presence.json MUST follow the shared state
    const sharedCfgPaths = { dataRoot: stateDir, state: stateDir }
    writeRuntimeUiConfig(sharedCfgPaths, { jepa: { enabled: false } })
    config.devMode = { enabled: true }
    host.handlers['settings/document-updated']('arupa')
    assert.equal(readRuntimeUiConfig(sharedCfgPaths).jepa.enabled, false, '保存其他 DSH 设置时不得覆盖外部关闭的 JEPA')
    const pvAfterExtOff = JSON.parse(readFileSync(presencePath, 'utf8'))
    assert.equal(pvAfterExtOff.jepa.enabled, false, '外部关闭 JEPA 后 DSH presence.json 必须同步为 false')
    assert.equal(pvAfterExtOff.jepa.mode, 'm3-fallback')

    // Explicit DSH toggle (false -> true) DOES update shared config & presence.json
    config.jepa.enabled = false
    host.handlers['settings/document-updated']('arupa')
    config.jepa.enabled = true
    host.handlers['settings/document-updated']('arupa')
    assert.equal(readRuntimeUiConfig(sharedCfgPaths).jepa.enabled, true, 'DSH 显式重开 JEPA 应回写共享配置')
    const pvAfterDshOn = JSON.parse(readFileSync(presencePath, 'utf8'))
    assert.equal(pvAfterDshOn.jepa.enabled, true)

    // PR #58 P2-1: tight-budget recall_memory JEPA rerank keeps hits/text/count/more/reinforceById consistent
    const { mountFactMemoryTools } = await import('../lib/memory/index.js')
    const rrDir = join(tmp, 'rerank-mem')
    const rrDb = join(rrDir, 'memory.db')
    mkdirSync(rrDir, { recursive: true })
    const rrStore = openMemoryStore(rrDb)
    try {
      const jia1 = rrStore.insert({
        subject: '甲', predicate: '相机记录甲一', object: '这是一条非常非常长的关于相机设备的详细说明文字',
        type: 'fact', quote: '甲一相机记录', source_ref: 's:rr', confidence: 0.92,
      })
      const jia2 = rrStore.insert({
        subject: '甲', predicate: '相机记录甲二', object: '这是另一条非常非常长的关于相机镜头的详细补充文字',
        type: 'fact', quote: '甲二相机记录', source_ref: 's:rr', confidence: 0.90,
      })
      const yiId = rrStore.insert({
        subject: '乙', predicate: '相机', object: '富士',
        type: 'fact', quote: '乙相机是富士', source_ref: 's:rr', confidence: 0.55,
      })
      const registeredTools = new Map()
      const rrScope = {
        tools: { register: (def) => { registeredTools.set(def.name, def); return () => {} } },
        systemPrompt: { section: () => () => {} },
      }
      const fakeEnc = {
        status: () => ({ installed: true, enabled: true, ready: true, mode: 'jepa-onnx' }),
        ready: async () => true,
        encodeContext: async () => Float32Array.from([1, 0]),
        encodeTarget: async (txt) => (String(txt).includes('富士') ? Float32Array.from([1, 0]) : Float32Array.from([0, 1])),
      }
      mountFactMemoryTools(rrScope, () => rrStore, rrDb, join(rrDir, 'rr.log'), { pragmaticEncoder: fakeEnc })
      const recallTool = registeredTools.get('recall_memory')
      assert.ok(recallTool)
      const out = await recallTool.execute({ query: '相机', max_tokens: 22 })
      assert.equal(out.count, 1, `紧预算重排后应仅展示乙 1 条，实际 count=${out.count}, text=${out.text}`)
      assert.equal(out.more, 2, `未展示的甲 2 条应准确计入 more，实际 more=${out.more}`)
      assert.ok(out.text.includes('乙') && !out.text.includes('甲'), `展示文本与 count 不一致: ${out.text}`)
      assert.equal(rrStore.get(yiId).recall_count, 1, '已展示的乙应被 reinforce 一次')
      assert.equal(rrStore.get(jia1).recall_count, 0, '未展示的甲一不得被 reinforce')
      assert.equal(rrStore.get(jia2).recall_count, 0, '未展示的甲二不得被 reinforce')
    } finally {
      rrStore.close()
    }
  } finally {
    globalThis.window = origWindow
    globalThis.document = origDoc
    if (origProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = origProfile
    if (origHome === undefined) delete process.env.HOME
    else process.env.HOME = origHome
    host.dispose()
    rmSync(tmp, { recursive: true, force: true })
  }
})
