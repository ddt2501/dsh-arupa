/**
 * 白盒记忆库（LLM Wiki 只读视图 + 内置阅读器）单元测试与端到端集成测试。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply as plugin } from '../lib/index.js'
import { buildWikiView, computeWikiViewFingerprint, WIKI_VIEW_VERSION } from '../lib/presence.js'
import { DISCOVERY_REL } from '../lib/views.js'
import { makeHostCtx } from './support/host-doubles.js'

test('buildWikiView & computeWikiViewFingerprint：置顶 CORE.md、跳过元数据/符号链接、脱敏、预算截断', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arupa-wiki-view-'))
  const dataRoot = join(dir, 'persona')
  const idDir = join(dataRoot, 'IDENTITY')
  const vault = join(dataRoot, 'VAULT')
  const outsideFile = join(dir, 'secret.md')
  try {
    mkdirSync(idDir, { recursive: true })
    mkdirSync(join(vault, '02-USER'), { recursive: true })
    mkdirSync(join(vault, '03-RELATIONSHIP'), { recursive: true })
    writeFileSync(outsideFile, '# Secret Outside\nNEVER LEAK', 'utf8')
    writeFileSync(join(idDir, 'CORE.md'), '# Core\n- 不叫主人\n- sk-1234567890abcdef', 'utf8')
    writeFileSync(join(vault, '02-USER', '偏好.md'), '# 咖啡偏好\n> 喜欢手冲\n- 路径 C:\\Users\\alice\\secret.txt\n- ID ou_1234567890ab', 'utf8')
    writeFileSync(join(vault, '02-USER', '_meta.md'), '# Ignore Me', 'utf8')
    writeFileSync(join(vault, '03-RELATIONSHIP', '07-INDEX.md'), '# Ignore Index', 'utf8')
    writeFileSync(join(vault, '.hidden.md'), '# Hidden', 'utf8')
    try {
      symlinkSync(outsideFile, join(vault, '02-USER', 'evil-link.md'))
    } catch { /* Windows without symlink privilege */ }

    const paths = { dataRoot, identity: idDir, vault }
    const fp1 = computeWikiViewFingerprint(paths)
    const fp2 = computeWikiViewFingerprint(paths)
    assert.equal(fp1, fp2)

    const view = buildWikiView(paths, { now: Date.parse('2026-12-22T12:00:00Z'), maxBytesPerFile: 12000 })
    assert.equal(view.version, WIKI_VIEW_VERSION)
    assert.equal(view.docCount, 2, '只应收录 CORE.md 与 偏好.md（排除 _meta / 07-INDEX / .hidden / symlink）')
    assert.equal(view.docs[0].path, 'IDENTITY/CORE.md')
    assert.equal(view.docs[0].folder, 'CORE')
    assert.equal(view.docs[0].content.includes('sk-1234567890abcdef'), false, '密钥必须脱敏')
    assert.equal(view.docs[1].title, '咖啡偏好')
    assert.equal(view.docs[1].content.includes('C:\\Users\\alice'), false, '宿主绝对路径必须脱敏')
    assert.equal(view.docs[1].content.includes('ou_1234567890ab'), false, '外部平台 ID 必须脱敏')
    assert.equal(view.docs.some((d) => d.content.includes('NEVER LEAK')), false)

    // 截断线密钥残片与控制字节拆分防绕过测试
    const pad = 'a'.repeat(12240)
    writeFileSync(join(vault, '02-USER', 'edge.md'), `# Edge\n- sk-1234\x00567890abcdef\n${pad}AIzaSyD1234567890abcdefghij`, 'utf8')
    const edgeView = buildWikiView(paths, { maxBytesPerFile: 12288 })
    const edgeDoc = edgeView.docs.find((d) => d.path === '02-USER/edge.md')
    assert.ok(edgeDoc && edgeDoc.truncated)
    assert.equal(edgeDoc.content.includes('AIza'), false, '跨截断线密钥残片不得泄漏')
    assert.equal(edgeDoc.content.includes('sk-1234567890'), false, '控制字节拆散密钥不得绕过脱敏')
    rmSync(join(vault, '02-USER', 'edge.md'))

    // 预算截断 + 恰好 maxFiles 不误报 budgetTruncated
    const tiny = buildWikiView(paths, { maxBytesPerFile: 20, maxTotalChars: 15 })
    assert.equal(tiny.budgetTruncated, true)
    assert.ok(tiny.docs.every((d) => d.truncated))
    const exact = buildWikiView(paths, { maxFiles: 2, maxBytesPerFile: 12000 })
    assert.equal(exact.docCount, 2)
    assert.equal(exact.budgetTruncated, false, '恰好等于 maxFiles 且无文件被截断时不应误报 budgetTruncated')

    // 文件变化 ⇒ 指纹变化
    writeFileSync(join(vault, '02-USER', '偏好.md'), '# 咖啡偏好\n> 改成冷萃了！', 'utf8')
    const fp3 = computeWikiViewFingerprint(paths)
    assert.notEqual(fp3, fp1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('端到端：plugin() 写紧凑 wiki.json → client.js 展开白盒记忆库渲染 Markdown 且 Hook 零漂移', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'arupa-wiki-e2e-'))
  const osHome = join(tmp, 'os-home')
  const dshHome = join(tmp, 'dsh-home')
  const dataRoot = join(tmp, 'persona')
  const stateDir = join(tmp, 'state')
  mkdirSync(osHome, { recursive: true })
  mkdirSync(dshHome, { recursive: true })
  mkdirSync(join(dataRoot, 'IDENTITY'), { recursive: true })
  mkdirSync(join(dataRoot, 'VAULT', '02-USER'), { recursive: true })
  writeFileSync(join(dataRoot, 'IDENTITY', 'CORE.md'), '# 静态核\n- **直说**，不装。', 'utf8')
  writeFileSync(join(dataRoot, 'VAULT', '02-USER', '习惯.md'), '# 晚间习惯\n> 早点睡\n- 喜欢喝 `耶加雪菲`', 'utf8')

  const origHome = process.env.USERPROFILE
  const origHomePosix = process.env.HOME
  process.env.USERPROFILE = osHome
  process.env.HOME = osHome
  const prevWindow = globalThis.window
  const config = {
    dataRoot,
    stateDir,
    persona: { assistantName: '无相', userName: '老丁' },
    factMemory: { enabled: true, dailySafetyNet: false },
    proactive: { enabled: false },
    snapshot: { enabled: false },
    memory: { enabled: false },
    phases: { enabled: false },
  }
  const host = makeHostCtx({
    profileContext: { home: dshHome, dir: join(dshHome, 'profiles', 'test'), patchPath: join(dshHome, 'patch.yml'), name: 'test' },
  })
  try {
    plugin(host.ctx, config)
    const wikiFile = join(stateDir, 'views', 'wiki.json')
    assert.equal(existsSync(wikiFile), true, 'apply() 应写出 <stateDir>/views/wiki.json')
    const rawWiki = readFileSync(wikiFile, 'utf8')
    assert.equal(rawWiki.includes('\n'), false, 'wiki.json 必须是单行紧凑序列化防宿主 400 行截断')
    const idx = JSON.parse(readFileSync(join(osHome, DISCOVERY_REL), 'utf8'))
    assert.equal(idx.entries[dataRoot].views.wiki, wikiFile)

    let factory = null
    globalThis.window = { __ModuleLoader__: { load: (def) => { factory = def.factory } } }
    await import(`../lib/client.js?wiki=${Date.now()}`)
    const states = []
    let hookIdx = 0
    const FakeReact = {
      createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
      useState(init) {
        const i = hookIdx++
        if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
        return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v }]
      },
      useRef: (v) => ({ current: v }),
      useEffect: (fn) => { try { fn() } catch { /* ignore */ } },
    }
    const mod = factory((name) => {
      if (name === 'react') return FakeReact
      throw new Error(`unexpected require: ${name}`)
    })
    const captured = {}
    const fakeForm = {
      getSnapshot: () => ({ status: 'ready', value: config, revision: 1, writable: true }),
      subscribe: () => () => {},
      mutate: async () => true,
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

    const collect = (node, out = { buttons: [], text: '', hasDangerousHtml: false }) => {
      if (typeof node === 'string') { out.text += node; return out }
      if (!node || typeof node !== 'object') return out
      if (Array.isArray(node)) { node.forEach((c) => collect(c, out)); return out }
      if (node.props?.dangerouslySetInnerHTML) out.hasDangerousHtml = true
      if (typeof node.type === 'function') return collect(node.type({ ...(node.props ?? {}), children: node.children }), out)
      if (node.type === 'button') out.buttons.push(node)
      if (Array.isArray(node.children)) node.children.forEach((c) => collect(c, out))
      return out
    }

    hookIdx = 0
    const first = collect(el.type(el.props))
    const totalHooks = hookIdx
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(states[5] === null || Array.isArray(states[5]), true, 'states[5] 不得漂移')
    assert.ok(states[9] && Array.isArray(states[9].facts), 'states[9] factView 不得漂移')
    assert.ok(states[12] && typeof states[12] === 'object', 'states[12] presenceView 不得漂移')

    const wbBtn = first.buttons.find((b) => JSON.stringify(b.children ?? '').includes('白盒记忆库'))
    assert.ok(wbBtn)
    wbBtn.props.onClick()
    await new Promise((r) => setTimeout(r, 40))

    hookIdx = 0
    const opened = collect(el.type(el.props))
    assert.equal(hookIdx, totalHooks, '展开并加载 Wiki 后 Hook 数量必须严格恒等')
    assert.equal(opened.hasDangerousHtml, false, '严禁使用 dangerouslySetInnerHTML')
    assert.ok(opened.text.includes('静态关系核 (CORE)'))
    assert.ok(opened.text.includes('晚间习惯'))
    assert.ok(opened.text.includes('直说'), '行内加粗应渲染出正文')
    assert.equal(opened.text.includes('**直说**'), false, '原始 Markdown 加粗标记不应裸露')

    // 切换左侧到「晚间习惯」
    const docBtn = opened.buttons.find((b) => JSON.stringify(b.children ?? '').includes('晚间习惯'))
    assert.ok(docBtn)
    docBtn.props.onClick()
    hookIdx = 0
    const afterDoc = collect(el.type(el.props))
    assert.equal(hookIdx, totalHooks)
    const readerSlice = afterDoc.text.slice(afterDoc.text.indexOf('复制全文'))
    assert.ok(readerSlice.includes('耶加雪菲'))
    assert.equal(readerSlice.includes('`耶加雪菲`'), false, 'Wiki 阅读器正文不应裸露反引号')

    // 切换到「事实记忆（SQLite）」标签页
    const factsTab = afterDoc.buttons.find((b) => JSON.stringify(b.children ?? '').includes('事实记忆（SQLite）'))
    assert.ok(factsTab)
    factsTab.props.onClick()
    hookIdx = 0
    const afterTab = collect(el.type(el.props))
    assert.equal(hookIdx, totalHooks)
    assert.ok(afterTab.text.includes('当前有效'))
  } finally {
    globalThis.window = prevWindow
    if (origHome === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = origHome
    if (origHomePosix === undefined) delete process.env.HOME
    else process.env.HOME = origHomePosix
    host.dispose()
    rmSync(tmp, { recursive: true, force: true })
  }
})
