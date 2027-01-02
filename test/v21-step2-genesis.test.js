/**
 * V2.1 Step 2 回归测试套件：
 *   - 跨进程/重启 priming 冷却持久化（10 轮窗 + 到期释放）；
 *   - 自言种子冷启动自述失忆过滤（同时保留正常情绪词语如“心情”）；
 *   - agent/inbox/claimed 单条逐个 emit 场景（人类后尾随合成消息不清空 query）；
 *   - 自适应记忆策展参数（budgetScale / maxPool / windowDays 有界）；
 *   - IDENTITY/CORE.md 加载与 renderPersonaSection('core')（有/无 CORE.md 逐字节兼容）；
 *   - persona-genesis（parse/fallback/apply/run/保护手写文件/force 备份/seedFromVaultIfInitial）；
 *   - client UI 零新增 Hook（states[5]/states[12] 不漂移）与新增设置项保存 ops。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  LATENT_DIM,
  vectorNorm,
  isZeroVector,
  computeControlSurface,
  createInitialLatentState,
  createSelfUtteranceSeed,
  isNoisyUtteranceText,
  parseWikiSeedDocument,
} from '../lib/latent/index.js'
import { createLatentRuntime, LATENT_STATE_FILE } from '../lib/latent-runtime.js'
import { loadPersonaIdentity, renderPersonaSection, mountPersonaPrompt } from '../lib/persona-prompt.js'
import { GENERATED_MARK } from '../lib/persona-generate.js'
import {
  buildGenesisFallback,
  parseGenesisResponse,
  buildGenesisPrompt,
  applyGenesisToWorkspace,
  runPersonaGenesis,
} from '../lib/persona/index.js'
import { apply as plugin } from '../lib/index.js'
import { makeHostCtx } from './support/host-doubles.js'

const cleanup = (dir) => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }) } catch { /* ignore */ } }

test('Step 2.1: 跨重启 priming 冷却持久化与 10 轮到期释放', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'arupa-step2-cd-'))
  try {
    const stateDir = join(tmp, 'state')
    mkdirSync(stateDir, { recursive: true })
    const pool = [
      { id: 'opt', kind: 'fact', text: '激光光学精密干涉仪校准参数需要保留完整冷备日志' },
      { id: 'oth', kind: 'fact', text: '周六早晨去青芝坞喝桂花乌龙茶散步看日出' },
    ]
    const agent = { id: 'a-restart-1', parent: null, depth: 0 }

    const rt1 = createLatentRuntime({
      stateDir,
      getMode: () => 'active',
      isAssociativePrimingEnabled: () => true,
    })
    rt1.stepTurn('激光光学精密干涉仪校准参数', { agentId: agent.id, now: Date.parse('2026-12-19T10:00:00Z') })
    rt1.setTurnQueryForAgent(agent.id, '激光光学精密干涉仪校准参数')
    const hit1 = rt1.primeForAgent(agent, pool, { now: Date.parse('2026-12-19T10:01:00Z') })
    assert.ok(hit1.includes('干涉仪'), '首次调用应命中干涉仪')
    const saved = JSON.parse(readFileSync(join(stateDir, LATENT_STATE_FILE), 'utf8'))
    assert.ok(saved.primingCooldown && typeof saved.primingCooldown['fact-opt'] === 'number', '冷却记录应持久化到 latent-state.json')

    // 模拟全新 headless 进程重启：新 runtime 实例应继续抑制 10 轮内同一事实
    const rt2 = createLatentRuntime({
      stateDir,
      getMode: () => 'active',
      isAssociativePrimingEnabled: () => true,
    })
    rt2.stepTurn('换个无关话题聊聊天', { agentId: agent.id, now: Date.parse('2026-12-19T10:05:00Z') })
    rt2.setTurnQueryForAgent(agent.id, '激光光学精密干涉仪校准参数')
    const hit2 = rt2.primeForAgent(agent, pool, { now: Date.parse('2026-12-19T10:06:00Z') })
    assert.equal(hit2, '', '重启后在 10 轮冷却窗内必须保持抑制')

    // 推进 10 轮跨越冷却窗后恢复命中
    for (let i = 0; i < 10; i++) {
      rt2.stepTurn(`推进常规对话第 ${i + 1} 轮`, { agentId: agent.id, now: Date.parse('2026-12-19T11:00:00Z') + i * 60_000 })
    }
    rt2.setTurnQueryForAgent(agent.id, '激光光学精密干涉仪校准参数')
    const hit3 = rt2.primeForAgent(agent, pool, { now: Date.parse('2026-12-19T12:00:00Z') })
    assert.ok(hit3.includes('干涉仪'), '超过 10 轮冷却窗后应恢复浮现')
  } finally {
    cleanup(tmp)
  }
})

test('Step 2.2: 自言种子过滤冷启动自述失忆，且保留正常对话切片', () => {
  const amnesiaSamples = [
    '我这会儿的记忆是空的，记不起那两把剑叫什么名字了。',
    '抱歉，我目前记忆还是空的，没有相关记忆可以查阅。',
    '这里无法访问长期记忆，读取不到历史记忆记录。',
  ]
  for (const txt of amnesiaSamples) {
    assert.equal(isNoisyUtteranceText(txt), true, `应识别为自述失忆噪声: ${txt}`)
    assert.equal(createSelfUtteranceSeed(txt, createInitialLatentState()), null)
  }
  const okReply = '先看清楚复现路径和日志，那晚是什么心情我们以后慢慢聊。'
  assert.equal(isNoisyUtteranceText(okReply), false)
  assert.ok(createSelfUtteranceSeed(okReply, createInitialLatentState()))
  const techReply = '这段查询没有使用缓存记忆机制，需要补一层有界 LRU。'
  assert.equal(isNoisyUtteranceText(techReply), false, '技术语境不得被自述失忆规则误杀')
})

test('Step 2.3: agent/inbox/claimed 逐条 emit（先人类后合成）不清空 query + 自适应记忆策展参数', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'arupa-step2-claimed-'))
  try {
    const stateDir = join(tmp, 'state')
    const vaultDir = join(tmp, 'persona', 'VAULT', '03-RELATIONSHIP')
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(vaultDir, { recursive: true })
    writeFileSync(
      join(vaultDir, '光学实验.md'),
      '---\n断言:\n  - 激光光学精密干涉仪校准参数需要保留完整冷备日志\n---\n',
      'utf8',
    )
    const contexts = []
    const rootAgent = { id: 'root-single-emit', parent: null, depth: 0 }
    const host = makeHostCtx({
      agents: { roots: () => [rootAgent] },
      systemPrompt: {
        section: () => () => {},
        context: (c) => { contexts.push(c); return () => {} },
      },
    })
    plugin(host.ctx, {
      dataRoot: join(tmp, 'persona'),
      stateDir,
      factMemory: { enabled: false },
      proactive: { enabled: false },
      phases: { enabled: false, cleanup: false },
      snapshot: { enabled: false },
      latent: { mode: 'active', associativePriming: true, selfUtteranceSeeds: false, sedimentEnabled: false },
    })
    // 先把 turnCount 推进到 1
    const warmup = { role: 'user', content: [{ type: 'text', text: '准备测试' }], source: { kind: 'user' } }
    await Promise.all(host.emit('agent/pre-step', { agent: rootAgent, step: 1, messages: [warmup] }, async () => ({})))
    host.emit('agent/status', { agent: rootAgent, status: 'idle' })

    // 真实 DSH 逐条 emit：先人类消息，再紧跟一条合成消息
    const humanMsg = { role: 'user', content: [{ type: 'text', text: '激光光学精密干涉仪校准参数怎么查' }], source: { kind: 'user' } }
    const synMsg = { role: 'user', content: [{ type: 'text', text: 'synthetic time context' }], source: { kind: 'time-context' } }
    host.emit('agent/inbox/claimed', { agent: rootAgent, message: humanMsg })
    host.emit('agent/inbox/claimed', { agent: rootAgent, message: synMsg })

    const prmCtx = contexts.find((c) => c.name === 'arupa-latent-priming')
    assert.ok(prmCtx.text({ agent: rootAgent }).includes('干涉仪'), '尾随单条合成 inbox/claimed 不得清空已登记人类 query')
    host.dispose()

    // 自适应记忆策展边界检查
    const low = computeControlSurface({ ...createInitialLatentState(), posture: [0, 0, 0, -0.9, 0, 0], dispersion: [0.9, 0.9, 0.9, 0.9, 0.9, 0.9] })
    const high = computeControlSurface({ ...createInitialLatentState(), posture: [0, 0, 0, 0.9, 0, 0], dispersion: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1] })
    assert.equal(low.memory.windowDays, 14)
    assert.equal(high.memory.windowDays, 180)
    assert.ok(low.memory.budgetScale >= 0.75 && low.memory.budgetScale <= 1.25)
    assert.ok(high.memory.budgetScale > low.memory.budgetScale)
    assert.ok(low.memory.maxPool >= 48 && high.memory.maxPool <= 80)
  } finally {
    cleanup(tmp)
  }
})

test('Step 2.4: IDENTITY/CORE.md 兼容回退 + persona-genesis 一句话起念 + 手写保护 + 1024D 初始化', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'arupa-step2-genesis-'))
  try {
    const dataRoot = join(tmp, 'persona')
    const stateDir = join(tmp, 'state')
    const idDir = join(dataRoot, 'IDENTITY')
    const vaultDir = join(dataRoot, 'VAULT')
    mkdirSync(idDir, { recursive: true })
    mkdirSync(vaultDir, { recursive: true })
    mkdirSync(stateDir, { recursive: true })
    const paths = { dataRoot, identity: idDir, vault: vaultDir, state: stateDir, snapshotLatest: join(dataRoot, 'SNAPSHOT_LATEST.md') }
    const persona = {
      assistantName: '阿璃',
      userName: '老丁',
      selfDescription: '陪老丁熬夜写代码的资深合伙人，直接指出风险，绝不迎合。',
      tone: '短句克制',
      coreTraits: ['先查证据再下结论'],
      taboos: ['禁止切客服腔'],
    }

    // 1) 无 CORE.md 时，core 输出必须保持原有 4 行模板不变
    const identNoCore = loadPersonaIdentity(paths, persona, { includeSnapshot: false })
    assert.equal(identNoCore.core, '')
    const renderedNoCore = renderPersonaSection(identNoCore, dataRoot, { promptMode: 'core' })
    assert.equal(renderedNoCore.split('\n').length, 4)

    // 2) parseGenesisResponse: 围栏 JSON、脱敏、去情绪词、保护 "15 分钟"、防非法类别、拒非字符串
    const prompt = buildGenesisPrompt(persona)
    assert.ok(prompt.includes('严格 JSON') && prompt.includes('阿璃'))
    const parsed = parseGenesisResponse('```json\n' + JSON.stringify({
      core: {
        assistantName: '阿璃',
        userName: '老丁',
        relationAnchor: '技术合伙人，每 15 分钟轮询检查，你此刻感到温柔又渴望陪伴，token cli_secret12345',
        hardBoundaries: ['不迎合，情绪值 95 分', '改文件前先给方案', true],
      },
      wikiSeeds: [
        { category: '01-IDENTITY', title: '../../evil', assertions: ['说话克制直接，不用"收到"，位置 C:\\Users\\Alice\\a.txt'] },
        { category: '99-INVALID', title: 'drop', assertions: ['不应写入'] },
        { category: '03-RELATIONSHIP', title: '称呼共识', assertions: ['固定称呼老丁'] },
      ],
    }) + '\n```', persona)
    assert.ok(parsed)
    assert.ok(parsed.core.relationAnchor.includes('15 分钟轮询'), 'MOOD_PROSE_RE 不得误伤 15 分钟')
    assert.ok(!parsed.core.relationAnchor.includes('感到温柔') && !parsed.core.relationAnchor.includes('secret12345'))
    assert.ok(!parsed.core.hardBoundaries[0].includes('情绪值'))
    assert.equal(parsed.hardBoundaries?.length ?? parsed.core.hardBoundaries.length, 2, '非字符串边界项应被过滤')
    assert.equal(parsed.wikiSeeds.length, 2)
    assert.ok(!parsed.wikiSeeds[0].assertions[0].includes('Alice'))

    // 3) foreign 人格默认跳过
    const foreignRes = applyGenesisToWorkspace(paths, persona, parsed, { kind: 'foreign' })
    assert.equal(foreignRes.skipped, 'foreign-persona')
    assert.equal(existsSync(join(idDir, 'CORE.md')), false)

    // 4) runPersonaGenesis LLM 成功路径验证 frontmatter 可被 parseWikiSeedDocument 正确解析且零重复
    const llmRes = await runPersonaGenesis(paths, persona, {
      kind: 'new',
      force: true,
      callLlm: async () => JSON.stringify({
        core: { assistantName: '阿璃', userName: '老丁', relationAnchor: '每 15 分钟复核一次的合伙人', hardBoundaries: ['先给方案再改文件'] },
        wikiSeeds: [{ category: '01-IDENTITY', title: '表达约定', assertions: ['不用"收到"，改用"记住了"'] }],
      }),
    })
    assert.equal(llmRes.source, 'llm')
    const seedRel = llmRes.generated.find((f) => f.startsWith('VAULT/01-IDENTITY/seed-'))
    assert.ok(seedRel)
    const seedRaw = readFileSync(join(dataRoot, seedRel), 'utf8')
    assert.ok(seedRaw.startsWith('---\n'), 'YAML frontmatter 必须从第 1 行 --- 开始')
    const parsedSeeds = parseWikiSeedDocument({ path: seedRel.slice('VAULT/'.length), content: seedRaw })
    assert.equal(parsedSeeds.length, 1, 'frontmatter 与正文必须成功去重，不得出现重复/转义残影')
    assert.ok(parsedSeeds[0].label.includes('不用"收到"'), `应正确反转义引号，实际: ${parsedSeeds[0].label}`)

    // 4b) mountPersonaPrompt 在 promptMode='core' 下真实读取并注入 CORE.md（P1-1 回归）
    const mountedSections = []
    const rootCore = { id: 'root-core', parent: null, depth: 0 }
    const disposeMounted = mountPersonaPrompt(
      {
        agents: { roots: () => [rootCore] },
        systemPrompt: { section: (def) => { mountedSections.push(def); return () => {} } },
      },
      paths,
      persona,
      null,
      null,
      { getPromptMode: () => 'core' },
    )
    const coreRenderedByMount = mountedSections[0].text({ agent: rootCore })
    assert.ok(coreRenderedByMount.includes('每 15 分钟复核一次的合伙人'), `mountPersonaPrompt 必须在 core 模式下注入 CORE.md，实际: ${coreRenderedByMount}`)
    disposeMounted()

    // 4c) runPersonaGenesis 超时降级 fallback + 写入 CORE.md 与 VAULT 白盒种子 + 无路径穿越
    let vaultUpdatedCalled = 0
    const res = await runPersonaGenesis(paths, persona, {
      kind: 'new',
      force: true,
      timeoutMs: 30,
      callLlm: () => new Promise((resolve) => setTimeout(() => resolve('late'), 200)),
      onVaultUpdated: () => { vaultUpdatedCalled++ },
    })
    assert.equal(res.source, 'fallback')
    assert.equal(res.coreWritten, true)
    assert.ok(res.wikiSeedCount >= 1)
    assert.equal(vaultUpdatedCalled, 1)
    const identWithCore = loadPersonaIdentity(paths, persona, { includeSnapshot: false })
    assert.ok(identWithCore.core.includes('关系定位'))
    const renderedWithCore = renderPersonaSection(identWithCore, dataRoot, { promptMode: 'core' })
    assert.ok(renderedWithCore.includes('关系定位') && renderedWithCore.includes('保留你的名字与既有称呼'))

    // 5) 手写 CORE.md（无 GENERATED_MARK）默认受保护不被覆盖；force=true 才先备份再写
    writeFileSync(join(idDir, 'CORE.md'), '# 手写核心\n绝对不能静默覆盖\n', 'utf8')
    const protRes = applyGenesisToWorkspace(paths, persona, buildGenesisFallback(persona), { kind: 'new', force: false })
    assert.equal(protRes.coreWritten, false)
    assert.ok(protRes.protectedFiles.includes('IDENTITY/CORE.md'))
    assert.ok(readFileSync(join(idDir, 'CORE.md'), 'utf8').includes('绝对不能静默覆盖'))

    const forceRes = applyGenesisToWorkspace(paths, persona, buildGenesisFallback(persona), { kind: 'new', force: true })
    assert.equal(forceRes.coreWritten, true)
    assert.ok(forceRes.backups.some((b) => b.startsWith('IDENTITY/CORE.md.bak-')))
    assert.ok(readFileSync(join(idDir, 'CORE.md'), 'utf8').includes(GENERATED_MARK))

    // 6) persistedCooldown 拒绝非数字 JSON 类型与全部原型键（含 __proto__/constructor/prototype），且 seedFromVaultIfInitial 编译点亮 1024D 先验
    const rawStateJson = JSON.stringify({
      version: 2,
      updatedAt: '2026-12-19T14:00:00.000Z',
      state: { ...createInitialLatentState(), turnCount: 0 },
      primingCooldown: { badNull: null, badBool: false, badStr: '5' },
    }).replace('"badStr":"5"', '"badStr":"5","__proto__":0,"constructor":1,"prototype":2')
    writeFileSync(join(stateDir, LATENT_STATE_FILE), rawStateJson)

    // 7) 悬空符号链接拒绝穿透写入（P1-1 回归；Windows 非提权若报 EPERM 则跳过）
    const linkDir = join(dataRoot, 'IDENTITY-LINK-TEST')
    mkdirSync(linkDir, { recursive: true })
    const outsideTarget = join(tmp, 'outside-nonexistent.md')
    const linkPath = join(linkDir, 'CORE.md')
    let linkCreated = false
    try { symlinkSync(outsideTarget, linkPath, 'file'); linkCreated = true } catch { /* Windows EPERM */ }
    if (linkCreated) {
      const linkRes = applyGenesisToWorkspace(
        { ...paths, identity: linkDir },
        persona,
        { core: { assistantName: '阿璃', userName: '老丁', relationAnchor: 'test', hardBoundaries: [] }, wikiSeeds: [] },
        { kind: 'new', force: true },
      )
      assert.equal(linkRes.coreWritten, false, '悬空 CORE.md 软链必须被 safeWriteManaged 拒绝')
      assert.equal(existsSync(outsideTarget), false, '悬空软链目标绝不得被穿透创建')
      rmSync(linkPath, { force: true })
    }
    const rt = createLatentRuntime({ stateDir, vaultDir, getMode: () => 'shadow' })
    const seeded = rt.seedFromVaultIfInitial(Date.parse('2026-12-19T15:00:00Z'))
    assert.equal(seeded.seeded, true)
    assert.ok(seeded.seedCount >= 1)
    const persistedAfter = JSON.parse(readFileSync(join(stateDir, LATENT_STATE_FILE), 'utf8'))
    assert.equal(Object.keys(persistedAfter.primingCooldown).length, 0, '非法类型的持久化冷却条目必须被丢弃')
    const stAfter = rt.getState()
    assert.ok(!isZeroVector(stAfter.field) && Math.abs(vectorNorm(stAfter.field) - 1) < 1e-9)
    assert.equal(stAfter.field.length, LATENT_DIM)
  } finally {
    cleanup(tmp)
  }
})

test('Step 2.5: client UI 零新增 Hook 且支持保存 promptMode / selfUtteranceSeeds / devMode', async () => {
  const states = []
  let hookIdx = 0
  const FakeReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (init) => {
      const i = hookIdx++
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
      return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v }]
    },
    useEffect: (fn) => { try { fn() } catch { /* ignore */ } },
    useRef: (init) => ({ current: init }),
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
  }
  let factory = null
  const prevWindow = globalThis.window
  globalThis.window = { __ModuleLoader__: { load: (def) => { factory = def.factory } } }
  try {
    await import(`../lib/client.js?step2=${Date.now()}`)
    assert.ok(factory, 'client.js module factory should be captured')
    const mod = factory((name) => {
      if (name === 'react') return FakeReact
      throw new Error(`unexpected require: ${name}`)
    })
    const mutations = []
    const captured = {}
    const fakeForm = {
      getSnapshot: () => ({
        status: 'ready',
        revision: 1,
        writable: true,
        value: {
          persona: { assistantName: '无相', userName: '老丁', promptMode: 'full' },
          latent: { mode: 'shadow', suppressProseSnapshot: false, associativePriming: false, selfUtteranceSeeds: false, devMode: false, sedimentEnabled: true },
        },
      }),
      subscribe: () => () => {},
      mutate: async (ops) => { mutations.push(ops); return true },
    }
    const clientCtx = {
      remote: {
        $host: { home: tmpdir(), isLoopback: true },
        session: { list: async () => ({ value: [] }), modelCatalog: async () => ({ value: { groups: [] } }) },
        workspaceFiles: { read: async () => ({ ok: false }) },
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
    hookIdx = 0
    const tree = el.type(el.props)
    await new Promise((r) => setTimeout(r, 20))
    const totalHooks = hookIdx
    assert.ok(totalHooks > 12, '应保持原有 Hook 数量')
    assert.equal(states[5] === null || Array.isArray(states[5]), true, 'states[5] personas 槽位不得漂移')

    const selects = []
    const checkboxes = []
    const buttons = []
    const svgs = []
    let heroText = ''
    const walk = (n) => {
      if (!n) return
      if (typeof n === 'string') { heroText += n; return }
      if (typeof n !== 'object') return
      if (Array.isArray(n)) { n.forEach(walk); return }
      if (typeof n.type === 'function') { walk(n.type({ ...(n.props ?? {}), children: n.children })); return }
      if (n.type === 'svg') svgs.push(n)
      if (n.type === 'select') selects.push(n)
      if (n.type === 'input' && n.props?.type === 'checkbox') checkboxes.push(n)
      if (n.type === 'button') buttons.push(n)
      if (Array.isArray(n.children)) n.children.forEach(walk)
    }
    walk(tree)
    assert.ok(heroText.includes('无相 · Arupa'), '设置页顶部应渲染无版本号的 Arupa Hero 版头')
    assert.ok(heroText.includes('视界 / Event Horizon'), 'Hero 版头应保留天体发行代号（视界 / Event Horizon）')
    assert.ok(!heroText.includes('4.0') && !heroText.includes('3.2') && !heroText.includes('3.0') && !heroText.includes('2.3'), 'Hero 版头不应硬编码版本号')
    assert.ok(svgs.some((s) => String(s.props?.['aria-label'] ?? '').includes('视界')), 'Hero 版头应包含视界黑洞 SVG')
    assert.ok(states[12] === null || typeof states[12] === 'object', 'states[12] presenceView 槽位不得漂移')

    const modeSelect = selects.find((s) => s.props?.value === 'full')
    assert.ok(modeSelect, '首屏运行控制区应渲染 persona.promptMode 下拉')
    modeSelect.props.onChange({ target: { value: 'core' } })
    assert.equal(checkboxes.length, 3, '首屏应精简为 3 个高频开关（专注/Dev + 群聊开关 + 静音）')
    checkboxes[0].props.onChange({ target: { checked: true } })

    const advBtnInit = buttons.find((b) => JSON.stringify(b.children ?? '').includes('高级配置与运维'))
    assert.ok(advBtnInit, '应有高级配置与运维折叠开关')
    advBtnInit.props.onClick()

    hookIdx = 0
    const treeAdv = el.type(el.props)
    assert.equal(hookIdx, totalHooks, '展开高级配置后 Hook 数量仍须严格恒等')
    const labels = []
    const walkAdv = (n) => {
      if (!n || typeof n !== 'object') return
      if (Array.isArray(n)) { n.forEach(walkAdv); return }
      if (typeof n.type === 'function') { walkAdv(n.type({ ...(n.props ?? {}), children: n.children })); return }
      if (n.type === 'label') labels.push(n)
      if (Array.isArray(n.children)) n.children.forEach(walkAdv)
    }
    buttons.length = 0
    walk(treeAdv)
    walkAdv(treeAdv)
    const labelText = (node) => {
      let s = ''
      const rec = (x) => {
        if (typeof x === 'string') { s += x; return }
        if (!x || typeof x !== 'object') return
        if (Array.isArray(x)) { x.forEach(rec); return }
        if (Array.isArray(x.children)) x.children.forEach(rec)
      }
      rec(node)
      return s
    }
    const seedLabel = labels.find((l) => labelText(l).includes('历史自言种子'))
    assert.ok(seedLabel, '高级配置中应包含「历史自言种子」开关')
    const seedBox = seedLabel.children.find((c) => c?.type === 'input' && c.props?.type === 'checkbox')
    assert.ok(seedBox)
    seedBox.props.onChange({ target: { checked: true } })

    hookIdx = 0
    const tree2 = el.type(el.props)
    assert.equal(hookIdx, totalHooks, '重渲染 Hook 数量必须严格恒等')
    buttons.length = 0
    walk(tree2)
    await buttons.find((b) => b.children?.[0] === '保存潜态设置').props.onClick()
    assert.equal(mutations.length, 1)
    assert.deepEqual(mutations[0][0], { op: 'set', path: ['latent', 'mode'], value: 'shadow' })
    assert.deepEqual(mutations[0].find((o) => o.path?.[0] === 'persona' && o.path?.[1] === 'promptMode'), { op: 'set', path: ['persona', 'promptMode'], value: 'core' })
    assert.deepEqual(mutations[0].find((o) => o.path?.[1] === 'selfUtteranceSeeds'), { op: 'set', path: ['latent', 'selfUtteranceSeeds'], value: true })
    assert.deepEqual(mutations[0].find((o) => o.path?.[1] === 'devMode'), { op: 'set', path: ['latent', 'devMode'], value: true })
    assert.deepEqual(mutations[0].find((o) => o.path?.[0] === 'devMode' && o.path?.[1] === 'enabled'), { op: 'set', path: ['devMode', 'enabled'], value: true })
    assert.equal(buttons.find((b) => b.children?.[0] === '保存 dev 协调模式'), undefined, '高级配置中不得再存在重复的 dev 协调模式开关')
  } finally {
    if (prevWindow === undefined) delete globalThis.window
    else globalThis.window = prevWindow
  }
})
