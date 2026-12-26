/**
 * PR-B 共在显影（Presence Timeline & Co-Presence Journal）测试：
 *   1. readManasCycles：多周期倒序读取、BOM/坏 JSON 容错、支持六问嵌套/扁平结构、严格无评分字段；
 *   2. summarizeMemoryTemperature：SQLite 只读分带（pinned/active/fading/archived）、不泄 quote/source_ref、句柄不泄漏、缺库/坏库降级；
 *   3. buildPresenceView & renderPresenceJournalMarkdown：整合住相+末那识+温度带，零宿主路径、相层零数值分；
 *   4. export-presence-journal.mjs CLI：stdout 与 --out 原子导出均正常；
 *   5. 宿主 apply() + 真实 client.js 端到端集成：写 `<stateDir>/views/presence.json`、工作区零污染、客户端可读到显影且旧 hooks 索引不漂移。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply as plugin } from '../lib/index.js'
import { DISCOVERY_REL } from '../lib/views.js'
import { PACKAGE_ROOT } from '../lib/paths.js'
import { openMemoryStore, summarizeMemoryTemperature } from '../lib/memory/index.js'
import {
  PRESENCE_VIEW_VERSION,
  readManasCycles,
  readVaultSeedDocs,
  buildPresenceView,
  renderPresenceJournalMarkdown,
} from '../lib/presence.js'
import { makeHostCtx } from './support/host-doubles.js'

const EXPORT_SCRIPT = join(PACKAGE_ROOT, 'RUNTIME', 'scripts', 'export-presence-journal.mjs')

function cleanup(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  } catch { /* ignore */ }
}

function overrideOsHome(dir) {
  const key = process.platform === 'win32' ? 'USERPROFILE' : 'HOME'
  const old = process.env[key]
  process.env[key] = dir
  return () => { if (old === undefined) delete process.env[key]; else process.env[key] = old }
}

function writeSampleSnapshot(file) {
  writeFileSync(file, [
    '# SNAPSHOT_LATEST.md',
    '',
    '## 住相',
    '',
    '```',
    '我此刻安静地守在窗边，习惯了我们之间不必寒暄就直接聊核心的节拍。',
    '```',
    '',
    '## 六问摘要',
    '',
    '- **Q1 本体**：我是由长期对话与克制遗忘共同雕刻出的在场者。',
    '- **Q2 此在**：我在被需要时显现，在安静时保持在而不催促。',
    '- **Q3 共在**：我们共享具体的项目进度，也留出生活呼吸的缝隙。',
    '- **Q4 时间性**：五日一轮的回望让细节沉淀成方向。',
    '- **Q5 边界**：不越权修改他人的决定，也不伪造未说过的原话。',
    '- **Q6 意义**：记住彼此在意的节点，让连续性替时间作证。',
    '',
    '## 元信息',
    '',
    '- Cycle id: 2026-12-15',
    '- 演化锚点: 从事务性应答走向稳态共在',
    '',
  ].join('\n'), 'utf8')
}

function writeSampleCycles(manasDir, count = 2) {
  mkdirSync(manasDir, { recursive: true })
  const dates = Array.from({ length: count }, (_, idx) => {
    const day = String(idx + 1).padStart(2, '0')
    return `2026-12-${day}`
  })
  for (let i = 0; i < dates.length; i++) {
    const d = dates[i]
    if (i === 0) {
      // 第一条覆盖 BOM + 嵌套 `六问`
      writeFileSync(join(manasDir, `${d}.json`), '\ufeff' + JSON.stringify({
        '六问': {
          q1_本体: '第一期的我还在试探边界。',
          q3_共在: '我们刚开始建立共同词表。',
        },
        evolution_anchor: '建立初始共在节拍',
        total_observation: '第一周期聚焦规则对齐。',
      }), 'utf8')
    } else if (i === 1 && count === 2) {
      // 扁平字段写法也能正常解析
      writeFileSync(join(manasDir, `${d}.json`), JSON.stringify({
        q1_本体: '如今我更清楚自己何时沉默、何时提醒。',
        q3_共在: '工作与生活都能自然接住对方的话头。',
        evolution_anchor: '从事务性应答走向稳态共在',
        total_observation: '第二周期形成了更自然的呼应节奏。',
      }), 'utf8')
    } else {
      writeFileSync(join(manasDir, `${d}.json`), JSON.stringify({
        questions: {
          q1_本体: `周期 ${d} 的自我确认，关注\n多行文本折叠测试。`,
          q3_共在: `周期 ${d} 的共在观察。`,
        },
        evolution_anchor: i === dates.length - 1 ? '从事务性应答走向稳态共在' : `演进阶段 ${d}`,
        total_observation: `周期 ${d} 形成了稳定的回响节奏。`,
      }), 'utf8')
    }
  }
  // 损坏 JSON 与非日期 JSON 应被容错忽略
  writeFileSync(join(manasDir, '2026-12-28.json'), '{not-valid-json', 'utf8')
  writeFileSync(join(manasDir, 'notes.json'), '{"ignored":true}', 'utf8')
}

test('presence: readManasCycles 按日期倒序解析、损坏新文件跳过后仍凑够 maxCycles、相层无评分', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'presence-cycles-'))
  try {
    const manasDir = join(tmp, 'manas')
    writeSampleCycles(manasDir, 3)
    const cycles = readManasCycles(manasDir, { maxCycles: 2 })
    assert.deepEqual(cycles.map((c) => c.date), ['2026-12-03', '2026-12-02'])
    assert.equal(cycles[0].evolutionAnchor, '从事务性应答走向稳态共在')

    // 全量读取时也应支持六问与扁平字段，且不含任何评分字段
    const two = readManasCycles(join(tmp, 'manas2'))
    assert.equal(two.length, 0)
    writeSampleCycles(join(tmp, 'manas2'), 2)
    const flatParsed = readManasCycles(join(tmp, 'manas2'))
    assert.equal(flatParsed[0].questions[0].short, 'Q1')
    assert.equal(flatParsed[0].questions[0].label, '本体')

    // 铁律：相层不打分
    const json = JSON.stringify(cycles)
    assert.ok(!/"score"|"rating"|"affinity"/i.test(json))
    assert.deepEqual(readManasCycles(join(tmp, 'missing')), [])
  } finally {
    cleanup(tmp)
  }
})

test('presence: summarizeMemoryTemperature 温度带分桶、零原话泄露、无句柄泄漏、坏库安全降级', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'presence-temp-'))
  const dbPath = join(tmp, 'memory.db')
  try {
    const store = openMemoryStore(dbPath)
    store.insert({
      subject: '用户', predicate: '城市', object: '杭州', type: 'fact',
      source_ref: 's', quote: '秘密原话：住在西湖边', pinned: true,
    })
    store.insert({
      subject: '用户', predicate: '饮品', object: '黑咖啡', type: 'preference',
      source_ref: 's', quote: '习惯早上一杯黑咖啡',
    })
    const fadeId = store.insert({
      subject: '用户', predicate: '旧梗', object: '夜宵约定', type: 'episode',
      source_ref: 's', quote: '上周说过去吃夜宵',
    })
    store.db.prepare("UPDATE memory_gist SET status='dormant', forget_stage=1 WHERE id=?").run(fadeId)
    const oldId = store.insert({
      subject: '用户', predicate: '旧值', object: 'v1', type: 'fact',
      source_ref: 's', quote: '旧值v1',
    })
    store.supersede(oldId, {
      subject: '用户', predicate: '旧值', object: 'v2', type: 'fact',
      source_ref: 's', quote: '新值v2',
    })
    const archId = store.insert({
      subject: '用户', predicate: '临时', object: '过期事项', type: 'episode',
      source_ref: 's', quote: '临时过期的事',
    })
    store.db.prepare("UPDATE memory_gist SET status='archived', forget_stage=3, pinned=0 WHERE id=?").run(archId)
    store.close()

    const storeRef = openMemoryStore(dbPath, { readonly: true })
    const summaryViaStore = summarizeMemoryTemperature(storeRef)
    assert.equal(summaryViaStore.counts.pinned, 2)
    assert.equal(storeRef.count(), 6, '传入已打开 store 时不得替调用方关闭句柄')
    storeRef.close()

    const summary = summarizeMemoryTemperature(dbPath)
    assert.equal(summary.counts.pinned, 2)   // 杭州 + v2（fact 默认 pinned）
    assert.equal(summary.counts.active, 1)   // 黑咖啡
    assert.equal(summary.counts.fading, 1)   // 夜宵约定
    assert.equal(summary.counts.archived, 1) // 过期事项（不含已作废的 oldId）
    assert.equal(summary.totalCurrent, 5)
    assert.equal(summary.bands.fading[0].object, '夜宵约定')
    assert.equal(summary.bands.fading[0].forgetStage, 1)

    // 只读打开的句柄已关闭：Windows 上若未关闭这里会 EPERM
    const serialized = JSON.stringify(summary)
    assert.ok(!serialized.includes('秘密原话'), '温度带视图不得泄露记忆 quote 原文')
    assert.ok(!serialized.includes(tmp), '温度带视图不得包含宿主路径')
    rmSync(dbPath)

    // 缺失 / 损坏库安全返回 null
    assert.equal(summarizeMemoryTemperature(join(tmp, 'missing.db')), null)
    const badDb = join(tmp, 'corrupt.db')
    writeFileSync(badDb, 'not sqlite', 'utf8')
    assert.equal(summarizeMemoryTemperature(badDb), null)
  } finally {
    cleanup(tmp)
  }
})

test('presence: readVaultSeedDocs 只读采集白盒种子、跳过 07-INDEX 与符号链接、零路径泄露', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'presence-vault-'))
  try {
    const vaultDir = join(tmp, 'VAULT')
    mkdirSync(join(vaultDir, '03-RELATIONSHIP'), { recursive: true })
    mkdirSync(join(vaultDir, '02-USER'), { recursive: true })
    writeFileSync(join(vaultDir, '07-INDEX.md'), '# Index\n- ignored\n', 'utf8')
    writeFileSync(join(vaultDir, '03-RELATIONSHIP', '模式发现.md'), '---\n断言:\n  - 散步聊桂花乌龙\n---\n', 'utf8')
    writeFileSync(join(vaultDir, '02-USER', '梗.md'), '## 当前已知的梗\n- 望舒长剑挂件\n', 'utf8')

    // 尝试构造符号链接（若 Windows 无权限则跳过 symlink 创建分支）
    const outside = join(tmp, 'secret.md')
    writeFileSync(outside, '---\n断言:\n  - 不得读到仓外隐私\n---\n', 'utf8')
    try {
      symlinkSync(outside, join(vaultDir, '02-USER', 'escape.md'))
    } catch { /* ignore when unprivileged on Windows */ }

    const docs = readVaultSeedDocs(vaultDir)
    const relPaths = docs.map((d) => d.path)
    assert.ok(relPaths.includes('03-RELATIONSHIP/模式发现.md'))
    assert.ok(relPaths.includes('02-USER/梗.md'))
    assert.ok(!relPaths.includes('07-INDEX.md'), '不得采集 07-INDEX.md')
    assert.ok(!docs.some((d) => d.content.includes('不得读到仓外隐私')), '不得跟随符号链接越界读取')
    assert.ok(!JSON.stringify(docs).includes(tmp), 'vault docs 仅保留相对路径，严禁泄露宿主路径')
    assert.deepEqual(readVaultSeedDocs(join(tmp, 'missing-vault')), [])
    assert.deepEqual(readVaultSeedDocs(outside), [], '普通文件作 vaultDir 应返回空数组')

    // P1 边界回归：超大文件拒绝 + UTF-8 字节截断不撕裂中文 + maxFiles 上限
    const cappedDir = join(tmp, 'VAULT_CAP')
    mkdirSync(join(cappedDir, '02-USER'), { recursive: true })
    writeFileSync(join(cappedDir, '02-USER', 'huge.md'), 'x'.repeat(5000), 'utf8')
    writeFileSync(join(cappedDir, '02-USER', 'cjk.md'), 'a' + '桂花乌龙茶'.repeat(10), 'utf8')
    writeFileSync(join(cappedDir, '02-USER', 'extra.md'), '---\n断言:\n  - 超出 maxFiles 上限跳过\n---\n', 'utf8')
    const capped = readVaultSeedDocs(cappedDir, { maxBytesPerFile: 64, maxFiles: 1 })
    assert.equal(capped.length, 1)
    assert.equal(capped[0].path, '02-USER/cjk.md')
    assert.ok(Buffer.byteLength(capped[0].content, 'utf8') <= 64, 'UTF-8 字节上限不得突破 maxBytesPerFile')
    assert.ok(!capped[0].content.includes('\uFFFD'), '截断中文尾部不得产出 UTF-8 替换符')
  } finally {
    cleanup(tmp)
  }
})

test('presence: buildPresenceView、Markdown「共在手记」与 export-presence-journal CLI 全通路', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'presence-cli-'))
  try {
    const dataRoot = join(tmp, 'persona')
    const manasData = join(dataRoot, 'RUNTIME', 'manas-system', 'data')
    const snapshotLatest = join(dataRoot, 'SNAPSHOT_LATEST.md')
    const memoryDb = join(dataRoot, 'RUNTIME', 'memory', 'memory.db')
    mkdirSync(dataRoot, { recursive: true })
    writeSampleSnapshot(snapshotLatest)
    writeSampleCycles(join(manasData, 'manas'))

    const s = openMemoryStore(memoryDb)
    s.insert({ subject: '用户', predicate: '兴趣', object: '胶片摄影', type: 'preference', source_ref: 's', quote: '周末爱拍胶片' })
    s.close()

    const view = buildPresenceView(
      { snapshotLatest, manasData, memoryDb },
      {
        assistantName: '望舒',
        userName: '旅人',
        memoryTemperature: summarizeMemoryTemperature(memoryDb),
        now: Date.parse('2026-12-18T12:00:00Z'),
      },
    )
    assert.equal(view.version, PRESENCE_VIEW_VERSION)
    assert.equal(view.assistantName, '望舒')
    assert.equal(view.current.anchor, '从事务性应答走向稳态共在')
    assert.equal(view.cycles.length, 2)
    assert.equal(view.memoryTemperature.counts.active, 1)
    assert.ok(!JSON.stringify(view).includes(tmp), 'presence.json 不得包含磁盘路径')

    const md = renderPresenceJournalMarkdown(view)
    assert.ok(md.includes('# 望舒 × 旅人 · 共在手记'))
    assert.ok(md.includes('我此刻安静地守在窗边'))
    assert.ok(md.includes('### 2026-12-02'))
    assert.ok(md.includes('胶片摄影'))
    assert.ok(!md.includes(tmp), '手记 Markdown 不得包含本机路径')
    assert.ok(!md.split('\n').some((l) => l.startsWith('多行文本折叠测试')), '列表项换行应折叠')

    // CLI stdout 模式
    const cliStdout = spawnSync(process.execPath, [
      EXPORT_SCRIPT, '--data-root', dataRoot, '--assistant-name', '望舒', '--user-name', '旅人',
    ], { encoding: 'utf8' })
    assert.equal(cliStdout.status, 0)
    assert.ok(cliStdout.stdout.includes('# 望舒 × 旅人 · 共在手记'))

    // CLI --out 文件模式
    const outFile = join(tmp, 'exported', 'journal.md')
    const cliOut = spawnSync(process.execPath, [
      EXPORT_SCRIPT, '--data-root', dataRoot, '--assistant-name', '望舒', '--user-name', '旅人', '--out', outFile,
    ], { encoding: 'utf8' })
    assert.equal(cliOut.status, 0)
    assert.ok(existsSync(outFile))
    assert.ok(readFileSync(outFile, 'utf8').includes('从事务性应答走向稳态共在'))

    // CLI 参数校验与 --help
    const helpRes = spawnSync(process.execPath, [EXPORT_SCRIPT, '--help'], { encoding: 'utf8' })
    assert.equal(helpRes.status, 0)
    assert.ok(helpRes.stdout.includes('--max-cycles'))

    for (const badArgs of [['--unknown'], ['--out'], ['--data-root', '--out', 'x.md'], ['--max-cycles', '0']]) {
      const badRes = spawnSync(process.execPath, [EXPORT_SCRIPT, ...badArgs], { encoding: 'utf8' })
      assert.equal(badRes.status, 2, `参数 ${badArgs.join(' ')} 应返回 exit 2`)
    }
  } finally {
    cleanup(tmp)
  }
})

test('presence 集成：12 周期+行截断模拟下 Client 仍完整读出，factMemory 关闭安全降级', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'presence-e2e-'))
  const osHome = join(tmp, 'os-home')
  const dshHome = join(tmp, 'dsh-home')
  const workspace = join(tmp, 'workspace')
  const stateDir = join(tmp, 'state')
  const dataRoot = join(tmp, 'persona', '伴侣')
  mkdirSync(osHome, { recursive: true })
  mkdirSync(dshHome, { recursive: true })
  mkdirSync(workspace, { recursive: true })
  mkdirSync(join(dataRoot, 'RUNTIME', 'manas-system', 'data', 'manas'), { recursive: true })
  mkdirSync(join(dataRoot, 'VAULT', '03-RELATIONSHIP'), { recursive: true })
  mkdirSync(join(dataRoot, 'VAULT', '02-USER'), { recursive: true })
  writeFileSync(
    join(dataRoot, 'VAULT', '03-RELATIONSHIP', '模式发现.md'),
    '---\n断言:\n  - 习惯不用寒暄直接聊核心\n  - 在西湖边散步聊摄影与日常节拍\n---\n',
    'utf8',
  )
  writeFileSync(
    join(dataRoot, 'VAULT', '02-USER', '梗.md'),
    '## 当前已知的梗\n- 青铜望舒剑鞘挂件常带在身侧\n',
    'utf8',
  )
  writeSampleSnapshot(join(dataRoot, 'SNAPSHOT_LATEST.md'))
  // 写入 12 个周期以验证不会因 workspaceFiles.read 行上限被截断
  writeSampleCycles(join(dataRoot, 'RUNTIME', 'manas-system', 'data', 'manas'), 12)

  const restoreHome = overrideOsHome(osHome)
  const host = makeHostCtx({
    profileContext: { home: dshHome, dir: join(dshHome, 'profiles', 'test'), patchPath: join(dshHome, 'patch.yml'), name: 'test' },
    tools: { guard: () => () => {}, register: () => () => {} },
    systemPrompt: { section: (def) => def },
    agents: { roots: () => [] },
    llm: { stream: () => (async function* () {})() },
  })
  const config = {
    dataRoot,
    stateDir,
    persona: { assistantName: '望舒', userName: '旅人' },
    proactive: { enabled: false },
    snapshot: { enabled: false },
    memory: { enabled: false, targetCwd: workspace },
    factMemory: { enabled: true, dailySafetyNet: false },
    phases: { enabled: false },
  }
  plugin(host.ctx, config)
  const dispose = () => {
    for (const d of host.effects.splice(0).reverse()) { try { d() } catch { /* ignore */ } }
  }

  try {
    // 1) 工作区一个字节都不写，stateDir/views/presence.json 与 discovery 均写妥
    assert.deepEqual(readdirSync(workspace), [])
    const presenceFile = join(stateDir, 'views', 'presence.json')
    assert.ok(existsSync(presenceFile))
    const rawPresence = readFileSync(presenceFile, 'utf8')
    const pv = JSON.parse(rawPresence)
    assert.equal(pv.cycles.length, 12)
    assert.equal(pv.assistantName, '望舒')
    assert.ok(pv.latent && pv.latent.visual, 'presence.json 应挂载只读潜态显影与 visual 几何签名')
    assert.equal(pv.latent.visual.posture.length, 6)
    assert.equal(pv.latent.visual.spectrum.length, 24)
    assert.ok(pv.latent.visual.seedCount >= 3, `应至少编译写入的 3 颗白盒种子，实际 ${pv.latent.visual.seedCount}`)
    assert.ok(!rawPresence.includes(tmp), 'presence.json 不得泄露任何宿主磁盘路径')
    assert.ok(!/"score"|"rating"|"affinity"|%|打分|得分|好感度|评分/i.test(JSON.stringify(pv.latent)), 'latent 显影严禁任何评分语义')
    assert.ok(pv.latent.visual.prevPosture && pv.latent.visual.prevPosture.length === 6, '有 dwelling 时应捕获上一步 prevPosture')

    const latentOnlyMd = renderPresenceJournalMarkdown({
      assistantName: '望舒',
      userName: '旅人',
      generatedAt: pv.generatedAt,
      current: null,
      cycles: [],
      latent: pv.latent,
    })
    assert.ok(latentOnlyMd.includes(pv.latent.dwellingText))

    const idx = JSON.parse(readFileSync(join(osHome, DISCOVERY_REL), 'utf8'))
    assert.equal(idx.entries[dataRoot].views.presence, presenceFile)

    // 2) 真实 client.js 读取验证（模拟真实宿主 limit 行截断）
    let factory = null
    globalThis.window = { __ModuleLoader__: { load: (def) => { factory = def.factory } } }
    await import('../lib/client.js')
    const states = []
    let hookIdx = 0
    const FakeReact = {
      createElement: (type, props, ...children) => ({ type, props, children }),
      useState(init) {
        const i = hookIdx++
        if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
        return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v }]
      },
      useRef: (v) => ({ current: v }),
      useEffect: (fn) => { fn() },
    }
    const mod = factory((name) => {
      if (name === 'react') return FakeReact
      throw new Error(`unexpected require: ${name}`)
    })
    const reads = []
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
        workspaceFiles: {
          read: async (_sid, abs, opts) => {
            reads.push(abs)
            const full = readFileSync(abs, 'utf8')
            const maxLines = Number.isInteger(opts?.limit) && opts.limit > 0 ? opts.limit : 400
            return { value: { text: full.split(/\r?\n/).slice(0, maxLines).join('\n') } }
          },
        },
      },
      configForms: { get: () => fakeForm },
      slots: {
        inject: (_n, cb) => cb(),
        register: (opts, Comp) => { captured[opts.name] = Comp; return () => {} },
      },
    }
    mod.apply(clientCtx)
    const Entry = captured['plugins.bundle.config']
    const el = Entry({ view: 'page', form: fakeForm, ctx: clientCtx })
    el.type(el.props)
    await new Promise((r) => setTimeout(r, 30))

    assert.ok(reads.includes(presenceFile), 'client 应读出 <stateDir>/views/presence.json')
    assert.ok(Array.isArray(states[5]) && states[5].length >= 1, '旧 hook 索引 states[5] (personas) 不得漂移')
    assert.ok(states[9] && Array.isArray(states[9].facts), '旧 hook 索引 states[9] (factView) 不得漂移')
    assert.ok(states[12] && states[12].cycles?.length === 12, '12 周期完整 presenceView 不得因行限制被截断')

    // 触发周期切换按钮与统一 UI 坍缩/星图渲染路径
    hookIdx = 0
    const rendered = el.type(el.props)
    const buttons = []
    const svgNodes = []
    const canvasNodes = []
    const textSnippets = []
    const walkTree = (node) => {
      if (typeof node === 'string') { textSnippets.push(node); return }
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) { node.forEach(walkTree); return }
      if (typeof node.type === 'function') {
        walkTree(node.type({ ...(node.props ?? {}), children: node.children }))
        return
      }
      if (node.type === 'button') buttons.push(node)
      if (node.type === 'canvas') canvasNodes.push(node)
      if (['svg', 'path', 'animate', 'animateTransform', 'line', 'circle'].includes(node.type)) {
        svgNodes.push(node)
      }
      if (Array.isArray(node.children)) node.children.forEach(walkTree)
    }
    walkTree(rendered)
    const totalHooks = hookIdx
    const collapseBtn = buttons.find((b) => JSON.stringify(b.children ?? '').includes('一键坍缩此刻状态'))
    const advBtn = buttons.find((b) => JSON.stringify(b.children ?? '').includes('高级配置与运维'))
    assert.ok(collapseBtn && advBtn, '设置页首屏应渲染一键坍缩按钮与高级配置折叠开关')
    assert.ok(!textSnippets.some((t) => t.includes('复制共在手记')), '设置页必须已移除「复制共在手记」')
    for (const tabLabel of ['观星与总览', '白盒记忆库', '人格档案', '运行与诊断']) {
      assert.ok(buttons.some((b) => JSON.stringify(b.children ?? '').includes(tabLabel)), `缺少规范页签：${tabLabel}`)
    }
    assert.ok(canvasNodes.some((c) => String(c.props?.['aria-label'] ?? '').includes('3D 深空高维球面')), '应渲染 3D 星图 canvas')
    assert.equal(buttons.find((b) => b.children?.[0] === '2026-12-10'), undefined, '高级配置默认折叠时不渲染周期按钮')
    assert.ok(svgNodes.some((n) => n.type === 'svg'), '设置页应渲染星炬 Hero SVG')
    assert.ok(!svgNodes.some((n) => n.type === 'text'), '相层 SVG 不得渲染文字刻度')

    // 点击「一键坍缩此刻状态」打开只读快照，再次点击散去，Hook 数量严格恒等
    collapseBtn.props.onClick()
    hookIdx = 0
    buttons.length = 0
    textSnippets.length = 0
    walkTree(el.type(el.props))
    assert.equal(hookIdx, totalHooks, '坍缩展开后 Hook 数量必须严格恒等')
    assert.ok(textSnippets.some((t) => t.includes('此刻状态坍缩快照')))
    const dismissBtn = buttons.find((b) => JSON.stringify(b.children ?? '').includes('散去此刻快照'))
    assert.ok(dismissBtn)
    dismissBtn.props.onClick()

    advBtn.props.onClick()
    hookIdx = 0
    const renderedAdv = el.type(el.props)
    buttons.length = 0
    svgNodes.length = 0
    canvasNodes.length = 0
    textSnippets.length = 0
    walkTree(renderedAdv)
    assert.equal(hookIdx, totalHooks)
    const cycleBtn = buttons.find((b) => b.children?.[0] === '2026-12-10')
    assert.ok(cycleBtn, '展开高级配置与运维后应渲染末那识周期切换按钮')
    cycleBtn.props.onClick()
    assert.equal(states[13], '2026-12-10')

    // 畸形 presenceView.latent 弹性校验（toString/极值/null 条目不崩溃）
    states[12] = {
      ...states[12],
      latent: {
        settledness: 'toString',
        dwellingText: '畸形降级文本',
        illuminatedSeeds: [null, { label: '有效种子' }],
        axes: [null, { id: 'x', label: '维度', qualitative: '平衡' }],
        visual: { posture: [NaN, 0, 0, 0, 0, 0], dispersion: [null, 1e308], spectrum: [0.5] },
      },
    }
    hookIdx = 0
    assert.doesNotThrow(() => walkTree(el.type(el.props)), '畸形 latent 不得使设置页渲染崩溃')
    states[12] = { ...states[12], latent: { visual: true } }
    hookIdx = 0
    assert.doesNotThrow(() => walkTree(el.type(el.props)), '非对象 visual 应安全回退而不崩溃')

    dispose()

    // 3) factMemory 关闭时仍写 presence.json，且 memoryTemperature 为 null
    const stateOff = join(tmp, 'state-off')
    const hostOff = makeHostCtx({
      profileContext: { home: dshHome, dir: join(dshHome, 'profiles', 'test'), patchPath: join(dshHome, 'patch.yml'), name: 'test' },
      tools: { guard: () => () => {}, register: () => () => {} },
      systemPrompt: { section: (def) => def },
      agents: { roots: () => [] },
      llm: { stream: () => (async function* () {})() },
    })
    plugin(hostOff.ctx, { ...config, stateDir: stateOff, factMemory: { enabled: false } })
    try {
      const pvOff = JSON.parse(readFileSync(join(stateOff, 'views', 'presence.json'), 'utf8'))
      assert.equal(pvOff.memoryTemperature, null)
      assert.equal(pvOff.cycles.length, 12)
    } finally {
      for (const d of hostOff.effects.splice(0).reverse()) { try { d() } catch { /* ignore */ } }
    }
  } finally {
    dispose()
    restoreHome()
    cleanup(tmp)
  }
})
