/**
 * V2.0 Milestone 3 宿主运行时与因果控制面集成核验套件：
 *   1. createLatentRuntime & mountLatentRuntime：实时 pre-step/idle 演进、同输入去重、原子持久化与重启恢复、损坏恢复；
 *   2. 5 天自动几何沉淀（<manasData>/manas-latent/YYYY-MM-DD.json，0 LLM 调用）并推进 prevPosture；
 *   3. Shadow 伴跑遥测（views/latent-shadow.json）：仅存 hash 与 top-ID 差异，零原话、零宿主路径、零评分；
 *   4. 通道 ①②④ 按需生效：Shadow 不改变 lexical 排序，Active 接管召回与搭讪共振，suppressProseSnapshot 拦截 v1 住相注入与 LLM 调用；
 *   5. 完整 plugin(apply) + 真实 client.js 设置页渲染：实时刷新 presence.json，潜态模式开关表单写入正常且旧 hooks 索引不漂移。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply as plugin, Config } from '../lib/index.js'
import { PACKAGE_ROOT } from '../lib/paths.js'
import { createLatentRuntime, mountLatentRuntime, LATENT_SHADOW_VIEW, LATENT_STATE_FILE } from '../lib/latent-runtime.js'
import { createRetrieverSelector } from '../lib/memory/retrieval.js'
import { scoreThemes } from '../lib/proactive/themes.js'
import { mount as mountSnapshot } from '../lib/snapshot/index.js'
import { makeHostCtx } from './support/host-doubles.js'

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

test('runtime lifecycle: pre-step/idle 实时演进、去重、持久恢复与 5 天零 LLM 几何沉淀', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'latent-rt-'))
  try {
    const stateDir = join(tmp, 'state')
    const vaultDir = join(tmp, 'VAULT')
    const manasDataDir = join(tmp, 'manas-data')
    mkdirSync(join(vaultDir, '03-RELATIONSHIP'), { recursive: true })
    writeFileSync(
      join(vaultDir, '03-RELATIONSHIP', '共处.md'),
      '---\n断言:\n  - 晚间散步聊胶片摄影和日常节拍\n---\n',
      'utf8',
    )

    let mode = 'shadow'
    const rt = createLatentRuntime({
      stateDir,
      vaultDir,
      manasDataDir,
      getMode: () => mode,
      isSedimentEnabled: () => true,
    })

    const rootAgent = { id: 'root-1', depth: 0 }
    const subAgent = { id: 'sub-1', parent: rootAgent }
    const host = makeHostCtx({ agents: { roots: () => [rootAgent] } })
    mountLatentRuntime(host.ctx, rt)

    const preStep = host.handlers['agent/pre-step']
    const status = host.handlers['agent/status']
    assert.ok(typeof preStep === 'function' && typeof status === 'function')

    // 1) 子代理（非 root）不触发潜态步进
    await preStep({
      agent: subAgent,
      step: 1,
      messages: [{ role: 'user', content: [{ type: 'text', text: '子代理内部任务消息' }] }],
    }, async () => ({}))
    status({ agent: subAgent, status: 'idle' })
    assert.equal(rt.getState().turnCount, 0)

    // 2) root 代理经 pre-step(step=1) + idle 步进 1 轮，过滤合成 user 注入，且重复输入被去重
    const secretUserText = '绝密原话：今晚去西湖边洗胶卷和吃夜宵'
    await preStep({
      agent: rootAgent,
      step: 1,
      messages: [
        { role: 'user', content: [{ type: 'text', text: secretUserText }], source: { kind: 'user' } },
        { role: 'user', content: [{ type: 'text', text: '合成时间注入：2026-12-19' }], source: { kind: 'time-context' } },
        { role: 'user', content: [{ type: 'text', text: '主动搭讪触发指令' }], source: { kind: 'manas-proactive' } },
      ],
    }, async () => ({}))
    status({ agent: rootAgent, status: 'idle' })
    assert.equal(rt.getState().turnCount, 1)

    // 纯合成 user 消息不应入场
    await preStep({
      agent: rootAgent,
      step: 1,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'schedule prompt' }], source: { kind: 'schedule' } }],
    }, async () => ({}))
    status({ agent: rootAgent, status: 'idle' })
    assert.equal(rt.getState().turnCount, 1, '非真人 source.kind 的 user 消息不得触发潜态步进')

    const dup = rt.stepTurn(secretUserText, { agentId: rootAgent.id })
    assert.equal(dup.stepped, false)
    assert.equal(dup.reason, 'duplicate-input')

    // disposed 后清理 lastHashByAgent，再次发同一文本视为新会话输入
    host.handlers['agent/disposed']({ agent: rootAgent })
    const afterDispose = rt.stepTurn(secretUserText, { agentId: rootAgent.id, now: Date.parse('2026-12-19T13:00:00Z') })
    assert.equal(afterDispose.stepped, true)

    // 3) 持久化与全产物隐私检查（state / shadow / manas-latent）
    const stateFile = join(stateDir, LATENT_STATE_FILE)
    const shadowFile = join(stateDir, 'views', LATENT_SHADOW_VIEW)
    assert.ok(existsSync(stateFile) && existsSync(shadowFile))
    const rawState = readFileSync(stateFile, 'utf8')
    const rawShadow = readFileSync(shadowFile, 'utf8')
    assert.ok(!rawState.includes('绝密原话') && !rawState.includes(tmp) && !/"score"|"rating"|"affinity"/i.test(rawState))
    assert.ok(!rawShadow.includes('绝密原话') && !rawShadow.includes(tmp) && !/"score"|"rating"|"affinity"|打分|好感度/i.test(rawShadow))

    const rtReloaded = createLatentRuntime({ stateDir, vaultDir, manasDataDir, getMode: () => mode })
    assert.equal(rtReloaded.getState().turnCount, 2)

    // 3b) 损坏 JSON / 数组 state / 错维度恢复
    const badDir = join(tmp, 'state-bad')
    mkdirSync(badDir, { recursive: true })
    writeFileSync(join(badDir, LATENT_STATE_FILE), '{corrupt', 'utf8')
    assert.equal(createLatentRuntime({ stateDir: badDir, vaultDir, manasDataDir }).getState().turnCount, 0)
    writeFileSync(join(badDir, LATENT_STATE_FILE), JSON.stringify({ state: { dim: 64, turnCount: 99, field: [] }, lastSedimentDate: '2026-12-01' }), 'utf8')
    assert.equal(createLatentRuntime({ stateDir: badDir, vaultDir, manasDataDir }).getState().turnCount, 0)

    // 3c) 单写者锁门禁：canWrite=false 禁止步进与写入
    const lockedRt = createLatentRuntime({ stateDir: join(tmp, 'state-locked'), vaultDir, manasDataDir, canWrite: () => false })
    assert.equal(lockedRt.stepTurn('无锁写入拦截').reason, 'lock-not-owner')
    assert.equal(lockedRt.sedimentNow(), null)

    // 4) 第 5 天跨越 + 重启 + >20 轮高频对话仍自动触发 0-LLM 几何沉淀；写入失败保留样本不推进
    const tDay0 = Date.parse('2026-12-01T10:00:00Z')
    const tDay5 = Date.parse('2026-12-06T12:00:00Z')
    const sedStateDir = join(tmp, 'state-sed')
    let sedOn = true
    const rtSedA = createLatentRuntime({ stateDir: sedStateDir, vaultDir, manasDataDir, isSedimentEnabled: () => sedOn })
    for (let i = 0; i < 18; i++) {
      rtSedA.stepTurn(`第${i}轮摄影与生活聊天`, { now: tDay0 + i * 3600_000 })
    }
    // 模拟重启后再在第 6 天来一轮，且 isSedimentEnabled=false 先跳过，再切 true 触发
    sedOn = false
    const rtSedB = createLatentRuntime({ stateDir: sedStateDir, vaultDir, manasDataDir, isSedimentEnabled: () => sedOn })
    assert.equal(rtSedB.stepTurn('开关关闭时暂不沉淀', { now: tDay5 - 1000 }).sedimented, null)
    sedOn = true
    const s2 = rtSedB.stepTurn('第六天回看约定，记得去取胶卷', { now: tDay5 })
    assert.ok(s2.sedimented, '跨重启+高频后第 5 天应准确触发几何沉淀')
    const sedFile = join(manasDataDir, 'manas-latent', '2026-12-06.json')
    assert.ok(existsSync(sedFile))
    assert.ok(!readFileSync(sedFile, 'utf8').includes(tmp))
    assert.equal(rtSedB.getSnapshot({ assistantName: '望舒', now: tDay5 }).visual.prevPosture.length, 6)

    // 写入失败不吞样本
    const blockerFile = join(tmp, 'file-not-dir')
    writeFileSync(blockerFile, 'not a dir', 'utf8')
    const rtFailWrite = createLatentRuntime({ stateDir: join(tmp, 'state-fail-sed'), vaultDir, manasDataDir: blockerFile })
    rtFailWrite.stepTurn('样本保留测试', { now: tDay0 })
    assert.equal(rtFailWrite.sedimentNow(tDay5), null)

    // 5) mode === 'off' 冻结步进
    mode = 'off'
    const offRes = rt.stepTurn('关闭模式后不应步进', { agentId: rootAgent.id })
    assert.equal(offRes.stepped, false)
    assert.equal(offRes.reason, 'mode-off')
  } finally {
    cleanup(tmp)
  }
})

test('causal actuators: 通道①②④ 在 shadow 零干预、在 active 真实接管与抑制', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'latent-act-'))
  try {
    const rt = createLatentRuntime({
      stateDir: join(tmp, 'state'),
      vaultDir: join(tmp, 'missing-vault'),
      manasDataDir: join(tmp, 'manas'),
    })
    rt.stepTurn('晚上继续用 ComfyUI 调试 Flux 工作流与显存管理', { now: Date.parse('2026-12-19T12:00:00Z') })
    rt.stepTurn('Flux 工作流节点与 ComfyUI 显存优化真重要', { now: Date.parse('2026-12-19T12:05:00Z') })

    // 通道 ①：createRetrieverSelector 在 shadow 保持 lexical 原序 + 记 diff；在 active 切去 latent 重排
    let mode = 'shadow'
    const selector = createRetrieverSelector(
      () => 'lexical',
      null,
      {
        getLatentRetriever: () => rt.createRetriever(),
        preferLatent: () => mode === 'active',
        shadowObserve: (q, g, lexOut) => rt.recordShadowRecallDiff(q, lexOut, rt.createRetriever().retrieve(q, g)),
      },
    )
    const gists = [
      { id: 1, subject: '生活', predicate: '计划', object: '去花店买束洋桔梗和绿植摆在客厅窗台', created_at: '2026-12-18T10:00:00Z' },
      { id: 2, subject: '图形', predicate: '夜里', object: '在 ComfyUI 里跑 Flux 工作流与显存优化', created_at: '2026-12-18T10:00:00Z' },
    ]
    const lexHits = selector().retrieve('今天有什么有趣的计划和打算', gists)
    assert.ok(lexHits[0].sim > lexHits[1].sim, 'shadow 模式下应严格维持 lexical 原始排序')
    const shadow = JSON.parse(readFileSync(join(tmp, 'state', 'views', LATENT_SHADOW_VIEW), 'utf8'))
    assert.equal(shadow.recentRecalls.length, 1)
    assert.equal(shadow.recentRecalls[0].reordered, true)
    assert.ok(!JSON.stringify(shadow.recentRecalls).includes('洋桔梗'), 'shadow recall 不得泄露记忆文本')

    mode = 'active'
    const actHits = selector().retrieve('今天有什么有趣的计划和打算', gists)
    assert.ok(actHits[1].sim > actHits[0].sim, 'active 模式下潜态引力场应把 ComfyUI/Flux 条目推前')

    // 缺注入时 'latent' 优雅降级回 lexical
    const degradedLogs = []
    const degraded = createRetrieverSelector(() => 'latent', (ev, d) => degradedLogs.push({ ev, d }))()
    assert.ok(degraded.retrieve('今天有什么有趣的计划和打算', gists)[0].sim >= 0)
    assert.equal(degradedLogs[0]?.ev, 'retriever-degraded')

    // 通道 ②：scoreThemes 支持可选 latentResonance 共振偏置（并对 null/boolean 防护）
    const seeds = [
      { id: 's-comfy', seed: '今晚继续调 ComfyUI Flux 显存参数', axis: 'relation' },
      { id: 's-k8s', seed: 'kubernetes pod restart backoff limit', axis: 'relation' },
    ]
    const scoredWithLatent = scoreThemes(seeds, {}, { latentResonance: (s) => rt.resonateSeed(s) })
    assert.ok(scoredWithLatent[0].score > scoredWithLatent[1].score, '潜态共振应抬升匹配主题先验分')
    const scoredNullRes = scoreThemes(seeds, {}, { latentResonance: () => null })
    const scoredPlain = scoreThemes(seeds, {})
    assert.deepEqual(scoredNullRes.map((x) => x.score), scoredPlain.map((x) => x.score), 'null 共振返回不得施加惩罚')

    // 通道 ④：mountSnapshot 收到 isSuppressed: () => true 时零 section 注入且 0 LLM 调用
    let llmCalls = 0
    let suppressed = false
    const rootAgent = { id: 'r1', depth: 0 }
    let registeredSection = null
    const snapHost = makeHostCtx({
      agents: { roots: () => [rootAgent] },
      llm: { stream: () => { llmCalls++; return (async function* () {})() } },
      systemPrompt: { section: (def) => { registeredSection = def; return def } },
    })
    const metricsDir = join(tmp, 'metrics')
    const snapLog = join(tmp, 'snap.log')
    mkdirSync(metricsDir, { recursive: true })
    mountSnapshot(snapHost.ctx, {
      metricsDir,
      logPath: snapLog,
      rawDir: join(tmp, 'raw'),
      isSuppressed: () => suppressed,
    }, { vault: join(tmp, 'VAULT'), metrics: metricsDir, log: snapLog, raw: join(tmp, 'raw'), dataRoot: tmp })

    // 通道 ④：先在非抑制态缓存住相，再切 suppressed=true 后确认清空且回退 false 时不重放陈旧文案
    suppressed = false
    await snapHost.handlers['agent/pre-step']({
      agent: rootAgent,
      step: 1,
      messages: [{ role: 'user', content: [{ type: 'text', text: '旧住相预热消息' }] }],
    }, async () => ({}))
    snapHost.handlers['agent/status']({ agent: rootAgent, status: 'idle' })
    await new Promise((r) => setTimeout(r, 25))
    suppressed = true
    await snapHost.handlers['agent/pre-step']({
      agent: rootAgent,
      step: 1,
      messages: [{ role: 'user', content: [{ type: 'text', text: '测试零散文抑制' }] }],
    }, async () => ({}))
    const llmCallsBeforeSuppressed = llmCalls
    snapHost.handlers['agent/status']({ agent: rootAgent, status: 'idle' })
    assert.equal(llmCalls, llmCallsBeforeSuppressed, '零散文模式开启时绝不得发起住相 LLM 调用')
    assert.equal(registeredSection.text({ agent: rootAgent }), '', '零散文模式开启时 section 必须返回空串')
    suppressed = false
    assert.equal(registeredSection.text({ agent: rootAgent }), '', '解除零散文后在下次生成前不得回放抑制前旧住相')
    assert.ok(readFileSync(snapLog, 'utf8').includes('latent-zero-prose'))
  } finally {
    cleanup(tmp)
  }
})

test('plugin + client 端到端：apply 实时刷新 presence/shadow，设置页潜态表单完整保存且旧 hooks 索引不变', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'latent-e2e-'))
  const osHome = join(tmp, 'os-home')
  const dshHome = join(tmp, 'dsh-home')
  const workspace = join(tmp, 'workspace')
  const stateDir = join(tmp, 'state')
  const dataRoot = join(tmp, 'persona', '伴侣')
  mkdirSync(osHome, { recursive: true })
  mkdirSync(dshHome, { recursive: true })
  mkdirSync(workspace, { recursive: true })
  mkdirSync(join(dataRoot, 'VAULT', '03-RELATIONSHIP'), { recursive: true })
  writeFileSync(join(dataRoot, 'VAULT', '03-RELATIONSHIP', '日常.md'), '---\n断言:\n  - 晚上喜欢一边煮红茶一边听爵士\n---\n', 'utf8')

  const restoreHome = overrideOsHome(osHome)
  const rootAgent = { id: 'main-agent', depth: 0 }
  const host = makeHostCtx({
    profileContext: { home: dshHome, dir: join(dshHome, 'profiles', 'test'), patchPath: join(dshHome, 'patch.yml'), name: 'test' },
    tools: { guard: () => () => {}, register: () => () => {} },
    systemPrompt: { section: (def) => def },
    agents: { roots: () => [rootAgent] },
    llm: { stream: () => (async function* () {})() },
  })
  let liveLatentMode = 'shadow'
  const config = {
    dataRoot,
    stateDir,
    persona: { assistantName: '望舒', userName: '旅人' },
    proactive: { enabled: false },
    snapshot: { enabled: false },
    memory: { enabled: false, targetCwd: workspace },
    factMemory: { enabled: false },
    phases: { enabled: false },
    latent: { mode: { get: () => liveLatentMode }, suppressProseSnapshot: false, sedimentEnabled: true },
  }
  const clientConfigSnapshot = { ...config, latent: { mode: 'shadow', suppressProseSnapshot: false, sedimentEnabled: true } }
  // 校验 Config schema 接受新增的 latent 配置与 factMemory.retriever='latent'
  assert.doesNotThrow(() => new Config({
    latent: { mode: 'active', suppressProseSnapshot: true, sedimentEnabled: true },
    factMemory: { retriever: 'latent' },
  }))

  plugin(host.ctx, config)
  const dispose = () => {
    for (const d of host.effects.splice(0).reverse()) { try { d() } catch { /* ignore */ } }
  }

  try {
    await host.handlers['agent/pre-step']({
      agent: rootAgent,
      step: 1,
      messages: [{ role: 'user', content: [{ type: 'text', text: '煮好红茶啦，今晚爵士电台播什么好？' }] }],
    }, async () => ({}))
    host.handlers['agent/status']({ agent: rootAgent, status: 'idle' })

    const pvRaw = readFileSync(join(stateDir, 'views', 'presence.json'), 'utf8')
    const pv = JSON.parse(pvRaw)
    assert.equal(pv.latent.mode, 'shadow')
    assert.ok(pv.latent.trajectoryNote.includes('已历经 1 轮交互'))
    assert.ok(!pvRaw.includes(tmp) && !/"score"|"rating"|"affinity"|打分|好感度/i.test(pvRaw))
    assert.ok(existsSync(join(stateDir, 'views', LATENT_SHADOW_VIEW)))

    // volatile 切换 mode='active' 应立即在下一轮无需重启生效
    liveLatentMode = 'active'
    await host.handlers['agent/pre-step']({
      agent: rootAgent,
      step: 1,
      messages: [{ role: 'user', content: [{ type: 'text', text: '切换 active 后再来一轮对话' }], source: { kind: 'user' } }],
    }, async () => ({}))
    host.handlers['agent/status']({ agent: rootAgent, status: 'idle' })
    const pvActive = JSON.parse(readFileSync(join(stateDir, 'views', 'presence.json'), 'utf8'))
    assert.equal(pvActive.latent.mode, 'active', 'volatile latent.mode 切换后应立即在视图生效')
    assert.equal(pvActive.latent.visual.posture.length, 6)

    const prevWindow = globalThis.window
    try {
      // client.js 渲染与表单操作（确保 states[5..14] 无漂移）
      let factory = null
      globalThis.window = { __ModuleLoader__: { load: (def) => { factory = def.factory } } }
      await import('../lib/client.js')
      assert.ok(factory, 'client.js module factory should be captured')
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

      const mutations = []
      const captured = {}
      const fakeForm = {
        getSnapshot: () => ({ status: 'ready', value: clientConfigSnapshot, revision: 1, writable: true }),
        subscribe: () => () => {},
        mutate: async (ops) => { mutations.push(ops); return true },
      }
      const clientCtx = {
        remote: {
          $host: { home: osHome, isLoopback: true },
          session: { list: async () => ({ value: [{ id: 's1' }] }), modelCatalog: async () => ({ value: { groups: [] } }) },
          workspaceFiles: {
            read: async (_sid, abs) => ({ value: { text: readFileSync(abs, 'utf8') } }),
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

      assert.ok(Array.isArray(states[5]), 'states[5] personas 不得漂移')
      assert.ok(states[12]?.latent?.mode === 'active', 'states[12] presenceView 应读到实时潜态')

      hookIdx = 0
      const rendered = el.type(el.props)
      const selects = []
      const buttons = []
      const walk = (n) => {
        if (!n || typeof n !== 'object') return
        if (Array.isArray(n)) { n.forEach(walk); return }
        if (typeof n.type === 'function') { walk(n.type({ ...(n.props ?? {}), children: n.children })); return }
        if (n.type === 'select') selects.push(n)
        if (n.type === 'button') buttons.push(n)
        if (Array.isArray(n.children)) n.children.forEach(walk)
      }
      walk(rendered)

      const latentSelect = selects.find((s) => s.props?.value === 'shadow')
      const saveLatentBtn = buttons.find((b) => b.children?.[0] === '保存潜态设置')
      assert.ok(latentSelect && saveLatentBtn, '设置页应渲染潜态模式选择与保存按钮')

      latentSelect.props.onChange({ target: { value: 'active' } })
      hookIdx = 0
      const rendered2 = el.type(el.props)
      buttons.length = 0
      walk(rendered2)
      await buttons.find((b) => b.children?.[0] === '保存潜态设置').props.onClick()
      assert.equal(mutations.length, 1)
      assert.deepEqual(mutations[0][0], { op: 'set', path: ['latent', 'mode'], value: 'active' })
    } finally {
      if (prevWindow === undefined) delete globalThis.window
      else globalThis.window = prevWindow
    }
  } finally {
    dispose()
    restoreHome()
    cleanup(tmp)
  }
})

test('CLI inspect-latent.mjs：严格只读、参数校验、零磁盘写入、零路径与评分泄露', () => {
  const script = join(PACKAGE_ROOT, 'RUNTIME', 'scripts', 'inspect-latent.mjs')
  const helpRes = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' })
  assert.equal(helpRes.status, 0)
  assert.ok(helpRes.stdout.includes('--json'))

  for (const bad of [['--unknown'], ['--data-root'], ['--json', '--markdown']]) {
    const r = spawnSync(process.execPath, [script, ...bad], { encoding: 'utf8' })
    assert.equal(r.status, 2, `参数 ${bad.join(' ')} 应返回 exit 2`)
  }

  const tmp = mkdtempSync(join(tmpdir(), 'inspect-latent-'))
  try {
    const dataRoot = join(tmp, 'persona')
    const stateDir = join(dataRoot, 'RUNTIME', 'state')
    const vaultDir = join(dataRoot, 'VAULT')
    const manasDataDir = join(dataRoot, 'RUNTIME', 'manas-system', 'data')
    mkdirSync(join(vaultDir, '03-RELATIONSHIP'), { recursive: true })
    writeFileSync(join(vaultDir, '03-RELATIONSHIP', '模式发现.md'), '---\n断言:\n  - 晚间散步聊摄影与热茶\n---\n', 'utf8')

    // 1) 未初始化过的 stateDir 巡检不得新建任何文件或目录
    const missingState = join(tmp, 'never-created-state')
    const dryRes = spawnSync(process.execPath, [
      script, '--data-root', dataRoot, '--state-dir', missingState, '--json',
    ], { encoding: 'utf8' })
    assert.equal(dryRes.status, 0)
    assert.equal(existsSync(missingState), false, '只读诊断绝不得创建缺失的 stateDir')
    const dryReport = JSON.parse(dryRes.stdout)
    assert.equal(dryReport.readOnly, true)
    assert.equal(dryReport.runtime.persistedStateFound, false)

    // 2) 造出完整运行时与沉淀产物后核验报告、Markdown 输出与隐私红线
    const rt = createLatentRuntime({ stateDir, vaultDir, manasDataDir })
    rt.stepTurn('秘密私密对话：晚上在西湖边散步聊摄影和红茶', { now: Date.parse('2026-12-01T10:00:00Z') })
    rt.stepTurn('第六天再来回看热茶与相机胶卷', { now: Date.parse('2026-12-06T12:00:00Z') })

    const escapedTmp = JSON.stringify(tmp).slice(1, -1)
    const jsonRes = spawnSync(process.execPath, [
      script, '--data-root', dataRoot, '--assistant-name', '望舒', '--json',
    ], { encoding: 'utf8' })
    assert.equal(jsonRes.status, 0)
    assert.ok(!jsonRes.stdout.includes(tmp) && !jsonRes.stdout.includes(escapedTmp), 'CLI JSON 不得泄露宿主机路径（含转义）')
    assert.ok(!jsonRes.stdout.includes('秘密私密对话'), 'CLI JSON 不得泄露对话原话')
    assert.ok(!/"score"|"rating"|"affinity"|打分|得分|评分|好感度/i.test(jsonRes.stdout), 'CLI 输出严禁出现评分语义')

    const parsed = JSON.parse(jsonRes.stdout)
    assert.equal(parsed.vault.seedCount, 1)
    assert.equal(parsed.runtime.persistedStateFound, true)
    assert.equal(parsed.runtime.turnCount, 2)
    assert.equal(parsed.runtime.hasPrevPosture, true)
    assert.equal(parsed.sediments.count, 1)
    assert.equal(parsed.sediments.latestDate, '2026-12-06')
    assert.equal(parsed.shadow.mode, 'shadow')

    const mdRes = spawnSync(process.execPath, [
      script, '--data-root', dataRoot, '--assistant-name', '望舒', '--markdown',
    ], { encoding: 'utf8' })
    assert.equal(mdRes.status, 0)
    assert.ok(mdRes.stdout.includes('望舒 · 潜态住相显影（只读透镜）'))
    assert.ok(!mdRes.stdout.includes(tmp) && !mdRes.stdout.includes(escapedTmp))
    assert.ok(!mdRes.stdout.includes('秘密私密对话'))
    assert.ok(!/"score"|"rating"|"affinity"|打分|得分|评分|好感度/i.test(mdRes.stdout))

    // 3) 恶意/损坏 shadow JSON 与错维度 state 不得透传 score 或虚假已落盘
    writeFileSync(join(stateDir, LATENT_STATE_FILE), JSON.stringify({ state: { dim: 64, field: [] } }), 'utf8')
    writeFileSync(join(stateDir, 'views', LATENT_SHADOW_VIEW), JSON.stringify({
      mode: 'evil\nmode',
      controlSurface: { settledness: 0.5, score: 99, leak: 'secret-text' },
    }), 'utf8')
    const badRes = spawnSync(process.execPath, [script, '--data-root', dataRoot, '--json'], { encoding: 'utf8' })
    assert.equal(badRes.status, 0)
    const badParsed = JSON.parse(badRes.stdout)
    assert.equal(badParsed.runtime.persistedStateFound, false)
    assert.equal(badParsed.shadow.mode, 'unknown')
    assert.equal(badParsed.shadow.controlSurface.score, undefined)
    assert.equal(badParsed.shadow.controlSurface.leak, undefined)
  } finally {
    cleanup(tmp)
  }
})
