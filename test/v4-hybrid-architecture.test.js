import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  JEPA_V4_PRAG_DIM,
  JEPA_V4_STYLE_DIM,
  JEPA_V4_SEM_DIM,
  JEPA_V4_PRED_DIM,
  SEM_VEC_FLOAT16_BYTES,
  encodeFloat16Blob,
  decodeFloat16Blob,
  l2NormFloat32,
  whitenStyle64,
  whitenPred32,
  V_SYC_64,
  V_REL_TECH_64,
  stripCodeFencesForMixedTurn,
  classifyTpnVsDmnTurn,
  evaluateM3AntiSycophancy,
  createInitialCPersonaState,
  stepCPersona64,
  insertDmnCoreset128,
  selectDmnSlicesV4,
  clusterHighTensionSituations,
  sanitizeAutoAdjV2,
  sanitizePostureMicroShift,
  evaluateHighTensionGate,
  composeV4DynamicC2Tail,
  rollTemperamentSeed,
  deterministicSliceId,
} from '../lib/latent/index.js'

import {
  SCHEMA_VERSION,
  openMemoryStore,
  recallMemoriesDualTower,
} from '../lib/memory/core.js'

import {
  resolvePaths,
  createLatentEngine,
  isPersonaRollLocked,
  rollPersonaSeedForWorkspace,
  resetFactoryPersona,
} from '../lib/core.js'
import { buildDashboardViewModel, buildOwnerCosmosFromPaths, buildPureLatentCosmos, buildStarfieldScene } from '../lib/ui/index.js'

import {
  resolveJepaRuntimeDir,
  createPragmaticEncoderPort,
  createStaticTurnGate,
  JEPA_V4_ENCODER_FILE,
} from '../lib/ports/core.js'

import { createArupaMcpCore } from '../lib/mcp/index.js'
import { handleUiAction } from '../lib/ui/index.js'
import { ackSleepConsolidation, evaluateHeartbeatTick } from '../lib/proactive/core.js'
import { extractRecentHistoryFromTranscript, handleStop } from '../lib/agy/index.js'
import { mountFactMemoryTools } from '../lib/memory/index.js'
import { createCliMenuState, stepCliMenuKey, renderCliMenuFrame } from '../lib/ui/cli-menu.js'
import { renderDashboardHtml } from '../lib/ui/dashboard-html.js'

function unitVec(dim, axisWeights = []) {
  const arr = new Float32Array(dim)
  for (const [idx, val] of axisWeights) {
    if (idx >= 0 && idx < dim) arr[idx] = val
  }
  return Array.from(l2NormFloat32(arr))
}

function makeTempWorkspace(prefix = 'arupa-v4-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  const paths = resolvePaths({ dataRoot: dir, assistantName: '无相' })
  mkdirSync(paths.state, { recursive: true })
  mkdirSync(paths.memoryDir, { recursive: true })
  mkdirSync(paths.identity, { recursive: true })
  return { dir, paths }
}

test('V4 Contract 1A: 冻结常量维度与 Float16 往返精度', () => {
  assert.equal(JEPA_V4_PRAG_DIM, 32)
  assert.equal(JEPA_V4_STYLE_DIM, 64)
  assert.equal(JEPA_V4_SEM_DIM, 384)
  assert.equal(JEPA_V4_PRED_DIM, 32)
  assert.equal(SEM_VEC_FLOAT16_BYTES, 768)

  const src = new Float32Array(JEPA_V4_SEM_DIM)
  for (let i = 0; i < JEPA_V4_SEM_DIM; i++) {
    src[i] = ((i % 19) - 9) * 0.03125
  }
  const normSrc = l2NormFloat32(src)
  const blob = encodeFloat16Blob(normSrc)
  assert.ok(blob instanceof Uint8Array)
  assert.equal(blob.byteLength, 768)

  const decoded = decodeFloat16Blob(blob, JEPA_V4_SEM_DIM)
  assert.equal(decoded.length, JEPA_V4_SEM_DIM)
  let maxErr = 0
  for (let i = 0; i < JEPA_V4_SEM_DIM; i++) {
    const err = Math.abs(normSrc[i] - decoded[i])
    if (err > maxErr) maxErr = err
  }
  assert.ok(maxErr < 1e-3, `Float16 往返最大误差过大: ${maxErr}`)
})

test('V4 Contract 1B: SQLite v5 memory_semantic(768B) + recall_memory 物理隔离 + cos_ctr>=0.35 + CORE 字节锁', async (t) => {
  const { dir, paths } = makeTempWorkspace('arupa-v4-c1-')
  let store = null
  t.after(() => {
    try { store?.close() } catch {}
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  })

  assert.equal(SCHEMA_VERSION, 5)
  writeFileSync(paths.coreMd, '# CORE\n- 静态人格内核：冷静克制、只说事实。\n', 'utf8')
  const coreShaBefore = createHash('sha256').update(readFileSync(paths.coreMd)).digest('hex')

  store = openMemoryStore(paths.memoryDb)
  assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 5)

  // 插入 2 条低重要度(r<0.5)、与 query 毫无词面重叠的记忆
  const idMatch = store.insert({
    subject: '咖啡机',
    predicate: '维护周期',
    object: '每两周除垢一次',
    type: 'preference',
    confidence: 0.3,
    quote: '咖啡机每两周需要除垢一次',
    source_ref: 'conv:c1',
  })
  const idLowSim = store.insert({
    subject: '羽毛球拍',
    predicate: '磅数',
    object: '拉线二十六磅',
    type: 'preference',
    confidence: 0.3,
    quote: '拍子通常拉二十六磅',
    source_ref: 'conv:c1',
  })
  store.db.prepare('UPDATE memory_gist SET importance = 0.1, stability = 0.1 WHERE id IN (?, ?)').run(idMatch, idLowSim)

  // 伪造对称 384D 语义编码器（不依赖本地模型下载）：query="饮料机器保养" 对 idMatch 高度同向(0.85)，对 idLowSim 几乎正交(0.10)
  const qVec = unitVec(384, [[0, 1]])
  const vecMatch = unitVec(384, [[0, 0.85], [1, Math.sqrt(1 - 0.85 * 0.85)]])
  const vecLow = unitVec(384, [[0, 0.10], [2, Math.sqrt(1 - 0.10 * 0.10)]])
  const fakeEncoder = {
    status: () => ({ enabled: true, ready: true }),
    ready: async () => {},
    encodeSemanticQuery: async (q) => (q.includes('饮料') ? qVec : qVec),
    encodeSemanticPassage: async (p) => (p.includes('咖啡机') ? vecMatch : vecLow),
  }

  const recalled = await recallMemoriesDualTower(store, '饮料机器保养', {
    pragmaticEncoder: fakeEncoder,
    topK: 5,
    maxTokens: 400,
    minSemanticCosCtr: 0.35,
  })
  assert.equal(recalled.semanticMode, 'jepa-v4-zsem')
  assert.equal(recalled.semantic_degraded, false)
  assert.equal(recalled.hits.length, 1, 'lex===0 且 cos_ctr<0.35 必须被硬门槛拒之门外')
  assert.equal(recalled.hits[0].id, idMatch)
  assert.equal(recalled.backfillSemVecs.length, 2)
  for (const bf of recalled.backfillSemVecs) store.setSemanticVec(bf.id, bf.vec)
  const savedBlob = store.getSemanticVec(idMatch)
  assert.ok(savedBlob instanceof Uint8Array && savedBlob.byteLength === 768)

  // 验证降级信号 semantic_degraded=true
  const degraded = await recallMemoriesDualTower(store, '饮料机器保养', {
    pragmaticEncoder: { status: () => ({ enabled: false, ready: false }) },
    topK: 5,
  })
  assert.equal(degraded.semantic_degraded, true)

  // 通过 MCP Core 校验：即使写入完全对立的 V4 性格/状态，recall_memory 排序与命中结果 0 偏移
  const coreA = createArupaMcpCore({
    paths,
    turnGate: createStaticTurnGate({ role: 'owner' }),
    pragmaticEncoder: fakeEncoder,
  })
  const mcpRes1 = await coreA.callTool('recall_memory', { query: '饮料机器保养', limit: 5 })
  const hits1 = mcpRes1.structuredContent?.text ?? ''

  // 修改潜态与 V4 性格慢向量后再查一次 recall_memory，输出与排序必须严格一致
  const eng = createLatentEngine({
    paths,
    stateDir: paths.state,
    manasDataDir: paths.manasData,
    canWrite: () => true,
    getMode: () => 'active',
  })
  eng.stepTurn('今天心情有点糟糕，聊聊羽毛球拍', { agentId: 'conv-iso' })
  eng.commitSleepDisposition({
    voiceRegister: '说话极简冷淡，爱调侃两句',
    postureDeltas: [],
    allCentroids32: [unitVec(32, [[0, 1]]), unitVec(32, [[1, 1]]), unitVec(32, [[2, 1]])],
  })
  const mcpRes2 = await coreA.callTool('recall_memory', { query: '饮料机器保养', limit: 5 })
  assert.equal(mcpRes2.structuredContent?.text, hits1)
  assert.equal(mcpRes2.structuredContent?.semantic_degraded, false)

  // 验证 CORE.md 100% 字节锁死
  const coreShaAfter = createHash('sha256').update(readFileSync(paths.coreMd)).digest('hex')
  assert.equal(coreShaAfter, coreShaBefore)
})

test('V4 Contract 2: TPN/DMN 去代码分流 + M3 正交反谄媚 + Coreset-128 + b35/MMR + 常驻 Auto-Adj v2', () => {
  // 1) TPN/DMN 混合情绪带代码块剥离 vs 纯硬代码拒收
  const mixed = stripCodeFencesForMixedTurn(
    '忙到凌晨终于修通这个连接池死锁了，气死我了\n```js\nconst pool = createPool({ max: 10 })\n```',
  )
  assert.equal(typeof mixed, 'string')
  assert.ok(mixed.includes('气死我了'))
  assert.ok(!mixed.includes('createPool'))

  const dmnMixed = classifyTpnVsDmnTurn({
    promptText: '怎么又报错了',
    replyText: '忙到凌晨终于修通了，好气又好笑，快去喝口水歇会儿\n```ts\nthrow new Error("x")\n```',
  })
  assert.equal(dmnMixed.route, 'dmn')

  const pureCode = classifyTpnVsDmnTurn({
    promptText: '看下日志',
    replyText: '```js\nexport async function run(a, b) {\n  return await fetch(a, b)\n}\n```',
  })
  assert.equal(pureCode.route, 'tpn')

  // 用 64D 线性技术轴模拟“无代码框纯技术文档回复”被拦截
  const techAxisVec = Array.from(V_REL_TECH_64, (v) => -v)
  const techPole = classifyTpnVsDmnTurn({
    promptText: '说说数据库',
    replyText: '建议先把事务隔离级别改好然后再压测一段时间看情况再说',
    zStyleWhitened: techAxisVec,
  })
  assert.equal(techPole.route, 'tpn')
  assert.equal(techPole.reason, 'linear-tech-axis')

  // 2) M3 Cone∩Half-Space + 0.90 正交剥离 + γ=0.99 64D c_persona
  const highSyc = evaluateM3AntiSycophancy(Array.from(V_SYC_64))
  assert.equal(highSyc.admitted, false)

  // 构造位于谄媚阈值下方、或温和有主见带微弱礼貌成分的白化风格向量，应被准入且沿 v_syc 被剥离压低
  const mildSycVec = new Float32Array(JEPA_V4_STYLE_DIM)
  for (let idx = 0; idx < JEPA_V4_STYLE_DIM; idx++) {
    const ortho = idx === 0 ? 0.95 : 0
    mildSycVec[idx] = 0.25 * V_SYC_64[idx] + ortho
  }
  const normMild = Array.from(l2NormFloat32(mildSycVec))
  const m3Mild = evaluateM3AntiSycophancy(normMild)
  assert.equal(m3Mild.admitted, true)
  const dotBefore = V_SYC_64.reduce((s, v, i) => s + v * normMild[i], 0)
  const dotAfter = V_SYC_64.reduce((s, v, i) => s + v * m3Mild.zClean[i], 0)
  assert.ok(dotAfter < dotBefore, `0.90 正交剥离必须显著压低讨好投影: before=${dotBefore}, after=${dotAfter}`)

  let cState = createInitialCPersonaState()
  cState = stepCPersona64(cState, m3Mild.zClean, m3Mild.weight)
  assert.equal(cState.count, 1)
  assert.equal(cState.cPersona64.length, 64)

  // 3) Coreset-128 最大余弦冗余淘汰（cap=4 压力验证淘汰重复样本、保留稀缺样本）
  const pool = []
  const dupBase = unitVec(64, [[0, 1]])
  const dupNear1 = unitVec(64, [[0, 0.99], [1, Math.sqrt(1 - 0.99 * 0.99)]])
  const dupNear2 = unitVec(64, [[0, 0.98], [2, Math.sqrt(1 - 0.98 * 0.98)]])
  const rare = unitVec(64, [[10, 1]])
  insertDmnCoreset128(pool, { id: 'dup0', text: '零号重复句', zaStyleW: dupBase, zPredW: unitVec(32, [[0, 1]]), turnCount: 1 }, 3)
  insertDmnCoreset128(pool, { id: 'dup1', text: '一号重复句', zaStyleW: dupNear1, zPredW: unitVec(32, [[1, 1]]), turnCount: 2 }, 3)
  insertDmnCoreset128(pool, { id: 'rare', text: '稀缺孤本句', zaStyleW: rare, zPredW: unitVec(32, [[5, 1]]), turnCount: 3 }, 3)
  const ins = insertDmnCoreset128(pool, { id: 'dup2', text: '二号重复句', zaStyleW: dupNear2, zPredW: unitVec(32, [[2, 1]]), turnCount: 4 }, 3)
  assert.equal(ins.inserted, true)
  assert.ok(pool.some((x) => x.id === 'rare'), '高冗余淘汰不得误杀稀缺样本')
  assert.ok(ins.evictedId === 'dup0' || ins.evictedId === 'dup1', '应淘汰高冗余样本之一')

  // 4) b35 + MMR=0.72 + usedCounts 频次冷却
  const pickPool = [
    { id: 's1', text: '第一句接话很贴合', zaStyleW: dupBase, zPredW: unitVec(32, [[0, 1]]), turnCount: 1 },
    { id: 's2', text: '第二句接话太像第一句', zaStyleW: dupNear1, zPredW: unitVec(32, [[0, 0.95], [1, Math.sqrt(1 - 0.95 * 0.95)]]), turnCount: 2 },
    { id: 's3', text: '第三句换了个鲜活说法', zaStyleW: rare, zPredW: unitVec(32, [[0, 0.90], [2, Math.sqrt(1 - 0.90 * 0.90)]]), turnCount: 3 },
  ]
  const usedCounts = Object.create(null)
  const picked = selectDmnSlicesV4({
    zPredQueryW: unitVec(32, [[0, 1]]),
    cPersona64: null,
    pool: pickPool,
    usedCounts,
    curTurn: 10,
    maxItems: 2,
  })
  assert.equal(picked.length, 2)
  assert.ok(picked.some((p) => p.id === 's1') && picked.some((p) => p.id === 's3'), 'MMR=0.72 应抑制 s2 冗余复读')
  assert.equal(usedCounts.s1, 1)

  // 5) 常驻 Auto-Adj v2 护栏与绝不置空尾
  assert.equal(sanitizeAutoAdjV2('说话直接鲜活，喜欢先接情绪再反问调侃两句。'), '说话直接鲜活，喜欢先接情绪再反问调侃两句。')
  const truncatedVoice = sanitizeAutoAdjV2('这是一段远远超过三十二个字的冗长描述文本肯定会被自动拒绝或者直接截断到三十二字以内')
  assert.ok(typeof truncatedVoice === 'string' && truncatedVoice.length <= 32)
  assert.equal(sanitizeAutoAdjV2('太短'), null)
  const tail = composeV4DynamicC2Tail({
    slicesSuffix: '',
    voiceRegisterBaseline: '说话直接鲜活，带点自嘲吐槽，不说客套话',
    firedPostureDelta: '',
  })
  assert.ok(tail.includes('说话语感基底') && tail.includes('说话直接鲜活，带点自嘲吐槽，不说客套话'), '无切片触发时 C2 仍必须挂载常驻 Auto-Adj v2')
})

test('V4 Contract 3: 高张力 1-2 簇筛选 + 单句姿态微调护栏 + τ_high 门控与 2 轮冷却', async () => {
  // 1) K=3 聚类只留 1–2 个高张力簇
  const items = [
    // Cluster A: 高张力 (4/4 抱怨/质疑)
    { id: 'a1', text: '别急我看看怎么回事', promptText: '我真是搞不懂你为什么老是反问我，烦死了', zPredW: unitVec(32, [[0, 1], [1, 0.05]]) },
    { id: 'a2', text: '你先喘口气别炸了', promptText: '加班背锅崩溃了，太难受根本选不出来怎么办', zPredW: unitVec(32, [[0, 0.99], [1, -0.05]]) },
    { id: 'a3', text: '讲真换我也顶不住', promptText: '今天委屈死了，到底行不行给个痛快话', zPredW: unitVec(32, [[0, 0.98], [2, 0.08]]) },
    // Cluster B: 纯闲聊 (0/4 高张力)
    { id: 'b1', text: '我也爱吃这家生煎', promptText: '中午去楼下买了盒生煎还不错', zPredW: unitVec(32, [[8, 1], [9, 0.04]]) },
    { id: 'b2', text: '天气确实一下子冷了', promptText: '今天降温记得多加件外套呀', zPredW: unitVec(32, [[8, 0.99], [9, -0.05]]) },
    { id: 'b3', text: '周末睡懒觉最舒服了', promptText: '周六打算去公园散步晒太阳', zPredW: unitVec(32, [[8, 0.98], [10, 0.06]]) },
    // Cluster C: 混合偏高张力 (3/3)
    { id: 'c1', text: '先挑最不肉疼的切', promptText: '好纠结要不要离职，还是算了太犹豫', zPredW: unitVec(32, [[16, 1], [17, 0.04]]) },
    { id: 'c2', text: '说到底你不想吃亏', promptText: '这方案根本说不通吧，凭啥这样改', zPredW: unitVec(32, [[16, 0.99], [17, -0.06]]) },
    { id: 'c3', text: '先顺手改一处看效果', promptText: '熬夜卡住烦死了还是搞不定', zPredW: unitVec(32, [[16, 0.98], [18, 0.06]]) },
  ]
  const cls = clusterHighTensionSituations(items, { k: 3, seed: 42 })
  assert.equal(cls.ok, true)
  assert.equal(cls.allCentroids32.length, 3)
  assert.ok(cls.retainedClusters.length >= 1 && cls.retainedClusters.length <= 2)
  for (const rc of cls.retainedClusters) {
    assert.ok(rc.highTensionRatio > cls.baselineRate, '普通闲聊簇必须被丢弃')
  }

  // 2) sanitizePostureMicroShift 拒绝“先…再…”、具体剧情词与超长句
  assert.equal(sanitizePostureMicroShift('当对方抱怨时，先共情安抚，再给建议'), null)
  assert.equal(sanitizePostureMicroShift('遇吐槽先安抚再给建议'), null)
  assert.equal(sanitizePostureMicroShift('遇吐槽时，先安抚再给建议'), null)
  assert.equal(sanitizePostureMicroShift('遇到质疑先自嘲再转述自身委屈'), null)
  assert.equal(sanitizePostureMicroShift('听完先顺势附和再补充自身经历'), null)
  assert.equal(sanitizePostureMicroShift('遇吐槽先用短句自嘲接茬不讲道理'), '遇吐槽先用短句自嘲接茬不讲道理')
  assert.ok(sanitizePostureMicroShift('遇吐槽先用短句自嘲接茬不讲道理').length <= 18)

  // 3) τ_high 门控 + margin>=0.06 + 2 轮冷却
  const c0 = unitVec(32, [[0, 1]])
  const c1 = unitVec(32, [[8, 1]])
  const c2 = unitVec(32, [[16, 1]])
  const disp = {
    allCentroids32: [c0, c1, c2],
    highTensionClusters: [
      { clusterId: 0, highTensionRatio: 1.0, centroid32: c0, postureDelta: '遇吐槽先短句自嘲接茬' },
    ],
    gateStateByConv: Object.create(null),
  }

  // 低相似度不触发
  const lowGate = evaluateHighTensionGate(unitVec(32, [[20, 1]]), disp, { convId: 'conv-1', turnCount: 5 })
  assert.equal(lowGate.fired, false)

  // margin 不足（与 c1 夹角过近）不触发
  const tieVec = l2NormFloat32(Float32Array.from(c0.map((v, i) => 0.72 * v + 0.69 * c1[i])))
  const tieGate = evaluateHighTensionGate(Array.from(tieVec), disp, { convId: 'conv-1', turnCount: 5 })
  assert.equal(tieGate.fired, false)

  // 高张力精确命中（top1 >= 0.40 且 margin >= 0.06）触发
  const fire1 = evaluateHighTensionGate(c0, disp, { convId: 'conv-1', turnCount: 5 })
  assert.equal(fire1.fired, true)
  assert.equal(fire1.text, '遇吐槽先短句自嘲接茬')
  disp.gateStateByConv['conv-1'] = { lastFiredTurn: 5 }

  // 2 轮冷却内禁止连发（turn 6, 7 被冷落；turn 8 可再发）
  const cool6 = evaluateHighTensionGate(c0, disp, { convId: 'conv-1', turnCount: 6 })
  assert.equal(cool6.fired, false)
  assert.equal(cool6.reason, 'session-cooldown')
  const fire8 = evaluateHighTensionGate(c0, disp, { convId: 'conv-1', turnCount: 8 })
  assert.equal(fire8.fired, true)
})

test('V4 Contract 4: ROLL 随机种子、保存后锁定与两步二次确认「恢复出厂人设」（含 memory.db 保全）', async (t) => {
  const { dir, paths } = makeTempWorkspace('arupa-v4-c4-')
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })

  // 初始化 SQLite 事实记忆，验证恢复出厂人设绝不删库
  const store = openMemoryStore(paths.memoryDb)
  const factId = store.insert({
    subject: '用户',
    predicate: '常驻城市',
    object: '杭州',
    type: 'fact',
    confidence: 0.99,
    quote: '我一直在杭州工作',
    source_ref: 'conv:seed',
  })
  store.close()

  // 1) 空白底色下可自由 ROLL 预览且不锁死
  assert.equal(isPersonaRollLocked(paths).locked, false)
  const p1 = rollPersonaSeedForWorkspace(paths, { seed: 'seed-alpha', apply: false })
  const p2 = rollPersonaSeedForWorkspace(paths, { seed: 'seed-alpha', apply: false })
  assert.equal(p1.ok, true)
  assert.equal(p1.applied, false)
  assert.equal(p1.rolled.archetypeId, p2.rolled.archetypeId)
  assert.equal(isPersonaRollLocked(paths).locked, false)

  // 2) 应用 ROLL 后立即锁定，再次 ROLL 硬拒绝
  const applied = rollPersonaSeedForWorkspace(paths, { seed: 'seed-alpha', apply: true, assistantName: '小无相', userName: '老王' })
  assert.equal(applied.ok, true)
  assert.equal(applied.applied, true)
  assert.equal(applied.locked, true)
  assert.ok(existsSync(paths.coreMd))
  assert.equal(isPersonaRollLocked(paths).locked, true)

  const blocked = rollPersonaSeedForWorkspace(paths, { seed: 'seed-beta', apply: false })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.code, 'PERSONA_ROLL_LOCKED')

  // 写入多类运行期潜态文件、嵌套 WIKI 以及应保全的 arupa-ui-config.json 验证清理与保留边界
  mkdirSync(join(paths.state, 'views'), { recursive: true })
  mkdirSync(join(paths.wikiDomains.self, 'nested'), { recursive: true })
  writeFileSync(join(paths.wikiDomains.self, 'nested', 'deep.md'), '# nested\n- test\n', 'utf8')
  writeFileSync(join(paths.state, 'latent-state.json'), '{"version":1,"state":{"turnCount":3}}', 'utf8')
  writeFileSync(join(paths.state, 'latent-events.ndjson'), '{"ts":1}\n', 'utf8')
  writeFileSync(join(paths.state, 'latent-cycle-samples.json'), '{"samples":[]}', 'utf8')
  writeFileSync(join(paths.state, 'latent-obsession.json'), '{"state":"dormant"}', 'utf8')
  writeFileSync(join(paths.state, 'views', 'latent-shadow.json'), '{"mode":"active"}', 'utf8')
  writeFileSync(join(paths.state, 'latent-v4-disposition.json'), '{"version":1}', 'utf8')
  writeFileSync(join(paths.state, 'arupa-ui-config.json'), '{"version":1,"assistantName":"保底配置"}', 'utf8')

  // 3) Phase 1：无 token 发起恢复出厂人设 → 返回 CONFIRMATION_REQUIRED（不清空文件）
  const step1 = resetFactoryPersona(paths, { nowMs: 1_000_000 })
  assert.equal(step1.ok, false)
  assert.equal(step1.code, 'CONFIRMATION_REQUIRED')
  assert.ok(typeof step1.confirmToken === 'string' && step1.confirmToken.length === 32)
  assert.ok(existsSync(paths.coreMd))

  // 错误 token 被拒并消耗单次挑战（防重放/暴力试探）
  const bad = resetFactoryPersona(paths, { confirmToken: 'deadbeef', nowMs: 1_001_000 })
  assert.equal(bad.ok, false)
  assert.equal(bad.code, 'CONFIRMATION_INVALID')

  // 过期 token 被拒
  const step1b = resetFactoryPersona(paths, { nowMs: 2_000_000 })
  const expired = resetFactoryPersona(paths, { confirmToken: step1b.confirmToken, nowMs: 2_000_000 + 180_000 })
  assert.equal(expired.ok, false)
  assert.equal(expired.code, 'CONFIRMATION_EXPIRED')

  // Phase 2：合法 token 成功执行，无损备份至 IDENTITY/SNAPSHOTS/factory-reset-*，解除 ROLL 锁，保留 memory.db
  const step1c = resetFactoryPersona(paths, { nowMs: 3_000_000 })
  const okReset = resetFactoryPersona(paths, { confirmToken: step1c.confirmToken, nowMs: 3_010_000 })
  assert.equal(okReset.ok, true)
  assert.equal(okReset.rollLocked, false)
  assert.ok(okReset.backupDir && existsSync(join(okReset.backupDir, 'IDENTITY', 'CORE.md')))
  assert.equal(existsSync(paths.coreMd), false)
  assert.equal(existsSync(join(paths.wikiDomains.self, 'nested', 'deep.md')), false)
  assert.equal(existsSync(join(paths.state, 'latent-events.ndjson')), false)
  assert.equal(existsSync(join(paths.state, 'latent-cycle-samples.json')), false)
  assert.equal(existsSync(join(paths.state, 'latent-obsession.json')), false)
  assert.equal(existsSync(join(paths.state, 'views', 'latent-shadow.json')), false)
  assert.equal(existsSync(join(paths.state, 'latent-v4-disposition.json')), false)
  assert.ok(existsSync(join(paths.state, 'arupa-ui-config.json')), 'arupa-ui-config.json 必须保留')
  assert.equal(isPersonaRollLocked(paths).locked, false)

  // 再次用同一 token 重放必须失败
  const replay = resetFactoryPersona(paths, { confirmToken: step1c.confirmToken, nowMs: 3_015_000 })
  assert.equal(replay.ok, false)
  assert.equal(replay.code, 'CONFIRMATION_INVALID')

  // 校验 SQLite memory.db 事实数据完好无损
  const storeAfter = openMemoryStore(paths.memoryDb, { readonly: true })
  const kept = storeAfter.get(factId)
  storeAfter.close()
  assert.equal(kept?.object, '杭州')

  // 通过 UI view-model & MCP Core 再验证一遍 roll_persona_seed + reset_factory_persona 链路
  const ownerGate = createStaticTurnGate({ role: 'owner' })
  const previewUi = await handleUiAction({
    action: 'roll_persona_seed',
    params: { seed: 'ui-seed-1', apply: false },
    paths,
    turnGate: ownerGate,
    withLock: (fn) => fn(),
  })
  assert.equal(previewUi.ok, true)
  assert.equal(previewUi.applied, false)
  assert.ok(previewUi.rolled?.title)

  const mcpCore = createArupaMcpCore({ paths, turnGate: ownerGate })
  const mcpApply = await mcpCore.callTool('arupa_ui_action', {
    action: 'roll_persona_seed',
    seed: 'ui-seed-2',
    apply: true,
  })
  assert.equal(mcpApply.isError, undefined)
  assert.equal(mcpApply.structuredContent?.applied, true)
  assert.equal(mcpApply.structuredContent?.locked, true)

  // 休眠期 V4 Auto-Adj v2 + τ_high 增量经 ackSleepConsolidation 落盘
  const eng = createLatentEngine({
    paths,
    stateDir: paths.state,
    manasDataDir: paths.manasData,
    canWrite: () => true,
    getMode: () => 'active',
  })
  const c0 = unitVec(32, [[0, 1]])
  const c1 = unitVec(32, [[8, 1]])
  const c2 = unitVec(32, [[16, 1]])
  const seeded = [
    ...Array.from({ length: 4 }, (_, i) => ({
      text: `吐槽安抚第${i}句：哎这破事放谁身上都烦，歇会儿再切`,
      prompt: '这事真的崩溃烦死了',
      zaStyleW: unitVec(64, [[0, 1]]),
      zPredW: i === 0 ? c0 : unitVec(32, [[0, 0.99], [i + 1, 0.1]]),
    })),
    ...Array.from({ length: 4 }, (_, i) => ({
      text: `闲聊第${i}句：我也挺喜欢吃这家生煎包的`,
      prompt: '中午去吃什么好',
      zaStyleW: unitVec(64, [[2, 1]]),
      zPredW: i === 0 ? c1 : unitVec(32, [[8, 0.99], [i + 9, 0.1]]),
    })),
    ...Array.from({ length: 4 }, (_, i) => ({
      text: `纠结第${i}句：要不先试最小那一步看反馈`,
      prompt: '好犹豫纠结选哪个啊',
      zaStyleW: unitVec(64, [[4, 1]]),
      zPredW: i === 0 ? c2 : unitVec(32, [[16, 0.99], [i + 17, 0.1]]),
    })),
  ]
  for (const s of seeded) {
    eng.recordSelfUtterance(s.text, { promptText: s.prompt, zaStyleW: s.zaStyleW, zPredW: s.zPredW })
  }
  const sleepEntries = Array.from({ length: 4 }, (_, i) => ({
    id: `slp-${i + 1}`,
    at: '2026-12-29T10:00:00.000Z',
    convId: 'conv-sleep',
    userText: '烦死了又卡住',
    assistantText: '别急先歇口气',
  }))
  writeFileSync(join(paths.state, 'sleep-buffer.json'), JSON.stringify({ version: 1, entries: sleepEntries }), 'utf8')
  const pkt = eng.prepareSleepDispositionPacket()
  assert.equal(pkt.ready, true)
  const retainedIds = new Set(pkt.retainedClusters.map((c) => c.clusterId))
  const firstRetainedId = pkt.retainedClusters[0].clusterId
  const nonRetainedId = [0, 1, 2].find((id) => !retainedIds.has(id))
  assert.ok(Number.isInteger(nonRetainedId), '必须存在至少一个普通闲聊非保留簇')

  const hb = evaluateHeartbeatTick(paths, { nowMs: Date.now() + 10_000, force: true })
  assert.equal(hb.action, 'silent_consolidate')
  assert.ok(hb.prompt.includes('voiceRegister'))

  const ackRes = ackSleepConsolidation(paths, {
    upToId: 'slp-4',
    triggerId: hb.triggerId,
    voiceRegister: '说话直白自然，带点老友自嘲，不说空话',
    postureDeltas: [
      { clusterId: firstRetainedId, text: '遇烦躁吐槽先用短句自嘲接住' },
      { clusterId: nonRetainedId, text: '说话轻快直接点' }, // 非保留闲聊簇，即使句式合法也必须被 P1-4 拦截！
      ...(pkt.retainedClusters[1]
        ? [{ clusterId: pkt.retainedClusters[1].clusterId, text: '当对方问午饭时，先共情，再补一句经历' }] // 应被护栏拦截
        : []),
    ],
  })
  assert.equal(ackRes.cleared, 4)
  assert.equal(ackRes.dispositionCommitted?.committed, true)
  assert.equal(ackRes.dispositionCommitted?.voiceRegisterBaseline, '说话直白自然，带点老友自嘲，不说空话')
  assert.equal(ackRes.dispositionCommitted?.committedDeltas?.length, 1)
  assert.equal(ackRes.dispositionCommitted?.committedDeltas?.[0]?.clusterId, firstRetainedId)
  assert.equal(ackRes.dispositionCommitted?.committedDeltas?.[0]?.postureDelta, '遇烦躁吐槽先用短句自嘲接住')
})

test('V4 Audit P1 闭环回归：V4 降级禁回落 z_prag / ORT 句柄释放 / readonly 禁回填 / Stop 排除当轮答案 / 越权门禁', async (t) => {
  const { dir, paths } = makeTempWorkspace('arupa-v4-p1-reg-')
  let store = null
  t.after(() => {
    try { store?.close() } catch {}
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  })

  // P1-1：arch=v4-multihead 下 encodeSemanticQuery 返回 null 时，绝不回退调用 encodeContext/z_prag
  store = openMemoryStore(paths.memoryDb)
  const factId = store.insert({
    subject: '老王',
    predicate: '饮品',
    object: '冰美式不加糖',
    type: 'fact',
    confidence: 0.9,
    quote: '老王平时喝冰美式不加糖',
    source_ref: 'conv:reg',
  })
  let legacyContextCalled = false
  const v4NullEncoder = {
    status: () => ({ enabled: true, ready: true, arch: 'v4-multihead' }),
    ready: async () => {},
    encodeSemanticQuery: async () => null,
    encodeContext: async () => { legacyContextCalled = true; return unitVec(32, [[0, 1]]) },
    encodeTarget: async () => unitVec(32, [[0, 1]]),
  }
  const isoRes = await recallMemoriesDualTower(store, '不存在的查询词xyz', {
    pragmaticEncoder: v4NullEncoder,
    minPragmaticCos: -1,
    topK: 5,
  })
  assert.equal(legacyContextCalled, false, 'V4 编码器缺失 z_sem 时禁止回退 encodeContext/z_prag')
  assert.equal(isoRes.semantic_degraded, true)
  assert.equal(isoRes.semanticMode, 'lexical-fallback')

  // P1-2：predictorSessionFactory 抛错时必须释放已创建的 encoder session
  let encDisposed = 0
  const leakyPort = createPragmaticEncoderPort({
    isEnabled: () => true,
    tokenizer: { encode: () => ({ inputIds: [1], attentionMask: [1] }) },
    sessionFactory: async () => ({ run: async () => ({}), release: async () => { encDisposed++ } }),
    predictorSessionFactory: async () => { throw new Error('boom-pred') },
  })
  const okInit = await leakyPort.ready()
  assert.equal(okInit, false)
  assert.equal(encDisposed, 1, 'predictor 构造失败必须释放 encoder native session')

  // P1-6：handleStop 抽取 historyTexts 时必须排除当轮新产生的 assistant 回复，避免目标答案泄漏进 predictor
  const trRoot = mkdtempSync(join(tmpdir(), 'arupa-v4-tr-'))
  t.after(() => { rmSync(trRoot, { recursive: true, force: true }) })
  const trPath = join(trRoot, 'conv.jsonl')
  writeFileSync(trPath, [
    JSON.stringify({ role: 'user', step_index: 1, text: '前轮问题一' }),
    JSON.stringify({ role: 'assistant', step_index: 2, text: '前轮回答一' }),
    JSON.stringify({ role: 'user', step_index: 3, text: '当前这轮用户输入' }),
    JSON.stringify({ role: 'assistant', step_index: 4, text: '当轮刚刚生成的新答案不能泄漏进历史' }),
  ].join('\n') + '\n', 'utf8')
  const cleanHist = extractRecentHistoryFromTranscript(trPath, {
    allowedTranscriptRoots: [trRoot],
    beforeStepIndex: 4,
    excludeReplyText: '当轮刚刚生成的新答案不能泄漏进历史',
    excludePromptText: '当前这轮用户输入',
  }, 3)
  assert.deepEqual(cleanHist, ['前轮问题一', '前轮回答一'])

  let capturedHistForPred = null
  const stopStyleF32 = Float32Array.from(unitVec(64, [[0, 1]]))
  const stopPredF32 = Float32Array.from(unitVec(32, [[0, 1]]))
  const stopCaptureEnc = {
    status: () => ({ enabled: true, ready: true, arch: 'v4-multihead' }),
    ready: async () => {},
    encodeStyle: async () => ({ zStyleRaw: stopStyleF32, zStyleWhitened: stopStyleF32, m3: { admitted: true, cAbs: 0.1, pRel: -0.1, weight: 1, zClean: stopStyleF32 } }),
    predictPragmatic: async (hist) => { capturedHistForPred = hist; return { zPredWhitened: stopPredF32 } },
  }
  await handleStop({
    conversationId: 'conv-stop-iso',
    transcriptPath: trPath,
    lastUserInput: '当前这轮用户输入',
  }, {
    paths,
    allowedTranscriptRoots: [trRoot],
    envGate: { disabled: false, turnGate: createStaticTurnGate({ role: 'owner' }) },
    pragmaticEncoder: stopCaptureEnc,
  })
  assert.ok(Array.isArray(capturedHistForPred))
  assert.equal(capturedHistForPred.some((s) => s.includes('新答案不能泄漏')), false)
  // P1-R2-1 闭环断言：真实 Float32Array 经 handleStop 预计算传入 recordSelfUtteranceV4 后，必须真实落盘 64D c_persona 与 zaStyleW/zPredW
  const stopDisp = JSON.parse(readFileSync(join(paths.state, 'latent-v4-disposition.json'), 'utf8'))
  assert.ok(stopDisp.cPersonaState?.count >= 1, 'Float32Array precomputedZaStyleW 必须推进 64D c_persona')
  const stopUtt = JSON.parse(readFileSync(join(paths.state, 'latent-self-utterances.json'), 'utf8'))
  assert.ok(stopUtt.items?.some((it) => Array.isArray(it.zaStyleW) && it.zaStyleW.length === 64 && Array.isArray(it.zPredW) && it.zPredW.length === 32), 'Float32Array 必须落盘 Coreset 64D/32D 双键')

  // P1-7：DSH recall_memory 在 readonly 回合允许读但禁止回填 memory_semantic 与 reinforce，且返回 semantic_degraded
  const regTools = new Map()
  const roEnc = {
    status: () => ({ enabled: true, ready: true, arch: 'v4-multihead' }),
    ready: async () => {},
    encodeSemanticQuery: async () => unitVec(384, [[0, 1]]),
    encodeSemanticPassage: async () => unitVec(384, [[0, 0.9], [1, 0.435]]),
  }
  mountFactMemoryTools(
    { tools: { register: (def) => { regTools.set(def.name, def); return () => {} } } },
    () => store,
    paths.memoryDb,
    null,
    { pragmaticEncoder: roEnc, turnGate: createStaticTurnGate({ role: 'readonly' }) },
  )
  const dshRecall = regTools.get('recall_memory')
  const roOut = await dshRecall.execute({ query: '完全无词面饮品测试', max_tokens: 200 })
  assert.equal(roOut.semantic_degraded, false)
  assert.equal(store.getSemanticVec(factId), null, 'readonly recall_memory 严禁回填 memory_semantic')
  assert.equal(store.get(factId).recall_count, 0, 'readonly recall_memory 严禁递增 recall_count')

  // TurnGate 越权：peer_bot 调用 roll_persona_seed / reset_factory_persona 必须 fail-closed 拒绝
  const peerGate = createStaticTurnGate({ role: 'peer_bot' })
  const peerUi = await handleUiAction({
    action: 'roll_persona_seed',
    params: { seed: 'x', apply: false },
    paths,
    turnGate: peerGate,
    withLock: (fn) => fn(),
  })
  assert.equal(peerUi.ok, false)
  assert.equal(peerUi.code, 'PERMISSION_DENIED')
})

test('V4 Live Dual-ONNX Runtime Smoke Test（若本机已安装 v4-multihead 运行时则实跑三头推理）', async (t) => {
  const resolved = resolveJepaRuntimeDir()
  if (!resolved.found || resolved.arch !== 'v4-multihead' || !existsSync(join(resolved.runtimeDir, JEPA_V4_ENCODER_FILE))) {
    t.skip('未检测到本机 arupa_jepa_v4_multihead_int8.onnx，跳过实机 ONNX 冒烟')
    return
  }
  const encoder = createPragmaticEncoderPort({
    runtimeDir: resolved.runtimeDir,
    isEnabled: () => true,
  })
  t.after(async () => {
    await encoder.dispose()
  })

  await encoder.ready()
  const st = encoder.status()
  assert.equal(st.ready, true, `V4 ONNX 初始化失败: ${st.lastError}`)
  assert.equal(st.arch, 'v4-multihead')

  const qSem = await encoder.encodeSemanticQuery('咖啡机多久清洗一次')
  const pSem = await encoder.encodeSemanticPassage('咖啡机 维护周期 每两周除垢一次')
  const pUnrelated = await encoder.encodeSemanticPassage('太阳系八大行星轨道倾角')
  assert.equal(qSem?.length, 384)
  assert.equal(pSem?.length, 384)
  assert.equal(pUnrelated?.length, 384)
  const dotRel = qSem.reduce((s, v, i) => s + v * pSem[i], 0)
  const dotUnrel = qSem.reduce((s, v, i) => s + v * pUnrelated[i], 0)
  assert.ok(dotRel > dotUnrel, `真实 z_sem 语义相关性错序: rel=${dotRel}, unrel=${dotUnrel}`)

  const sty = await encoder.encodeStyle('你别说，这活还真有点意思')
  assert.equal(sty?.zStyleWhitened?.length, 64)
  assert.ok(sty.m3 && typeof sty.m3.cAbs === 'number')

  const pred = await encoder.predictPragmatic(
    ['今天项目上线前一直报错', '现在稍微好点了吗'],
    '还是有点虚，怕半夜炸了',
  )
  assert.equal(pred?.zPredWhitened?.length, 32)
})

test('V4 UI/CLI 收口：ROLL/恢复出厂交互状态机 + readonly v4Disposition 脱敏 + dashboard 零内联泄露', async (t) => {
  const { dir, paths } = makeTempWorkspace('arupa-v4-ui-close-')
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })

  writeFileSync(join(paths.state, 'latent-v4-disposition.json'), JSON.stringify({
    version: 1,
    cPersonaState: { count: 7, dim: 64, mVec64: new Array(64).fill(0), cPersona64: new Array(64).fill(0) },
    voiceRegisterBaseline: '直率带点冷幽默，不废话不端着',
    highTensionClusters: [{ clusterId: 0, highTensionRatio: 0.75, postureDelta: '遇抱怨先短句自嘲接住' }],
    updatedAt: '2026-12-30T02:00:00.000Z',
  }), 'utf8')

  const ownerGate = createStaticTurnGate({ role: 'owner' })
  const roGate = createStaticTurnGate({ role: 'readonly' })
  const ownerLoad = await handleUiAction({ action: 'load_state', paths, turnGate: ownerGate })
  const roLoad = await handleUiAction({ action: 'load_state', paths, turnGate: roGate })
  assert.equal(ownerLoad.view.persona.v4Disposition.cPersonaCount, 7)
  assert.equal(ownerLoad.view.persona.v4Disposition.voiceRegisterBaseline, '直率带点冷幽默，不废话不端着')
  assert.equal(roLoad.view.persona.v4Disposition.cPersonaCount, 0)
  assert.equal(roLoad.view.persona.v4Disposition.voiceRegisterBaseline, '', 'readonly 严禁读取 v4Disposition 语感文本')

  let menu = createCliMenuState(ownerLoad.view)
  menu = stepCliMenuKey(menu, { str: '4' }).state
  const frame = renderCliMenuFrame(menu)
  assert.ok(frame.includes('直率带点冷幽默'))
  const rStep = stepCliMenuKey(menu, { str: 'r' })
  assert.deepEqual(rStep.effect, { type: 'roll_persona_seed', apply: false })
  const xStep1 = stepCliMenuKey(menu, { str: 'x' })
  assert.deepEqual(xStep1.effect, { type: 'reset_factory_persona', confirmToken: '' })
  xStep1.state.pendingResetToken = 'tok-123'
  const xStep2 = stepCliMenuKey(xStep1.state, { str: 'x' })
  assert.deepEqual(xStep2.effect, { type: 'reset_factory_persona', confirmToken: 'tok-123' })

  const html = renderDashboardHtml({ localMode: true, version: '3.2.0' })
  assert.ok(html.includes('roll_persona_seed') && html.includes('reset_factory_persona'))
})

test('Chatbox Android 前端全量 ESM 模块图完整且无 node:* 依赖，DOM 引导与按钮点击闭环就绪', async (t) => {
  const libLatentRoot = resolve('lib/latent')
  const v4MirrorRoot = resolve('apps/arupa-chatbox/dist/v4')
  for (const ent of readdirSync(libLatentRoot, { withFileTypes: true })) {
    if (!ent.isFile() || !ent.name.endsWith('.js')) continue
    const mirrored = join(v4MirrorRoot, ent.name)
    assert.ok(existsSync(mirrored), `apps/arupa-chatbox/dist/v4/${ent.name} 缺失（请运行 node scripts/sync-chatbox-v4.mjs）`)
    assert.equal(
      readFileSync(mirrored, 'utf8'),
      readFileSync(join(libLatentRoot, ent.name), 'utf8'),
      `apps/arupa-chatbox/dist/v4/${ent.name} 与 lib/latent/${ent.name} 发生漂移（请运行 node scripts/sync-chatbox-v4.mjs）`,
    )
  }

  const distRoot = resolve('apps/arupa-chatbox/dist')
  const jsFiles = []
  const walk = (d) => {
    for (const ent of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, ent.name)
      if (ent.isDirectory()) walk(p)
      else if (ent.isFile() && ent.name.endsWith('.js')) jsFiles.push(p)
    }
  }
  walk(distRoot)
  assert.ok(jsFiles.length >= 24)

  for (const f of jsFiles) {
    const src = readFileSync(f, 'utf8')
    assert.ok(!/from\s+['"]node:/.test(src), `禁止引入 node: 依赖: ${f}`)
    assert.ok(!/\bBuffer\./.test(src), `禁止在浏览器模块调用 Buffer API: ${f}`)
    const re = /\b(?:import|export)\b[^;]*?\bfrom\s+['"](\.[^'"]+)['"]/g
    let m
    while ((m = re.exec(src)) !== null) {
      const depPath = resolve(dirname(f), m[1])
      assert.ok(existsSync(depPath), `缺失 ESM 依赖 ${m[1]} (引自 ${f})`)
    }
  }

  for (const modPath of [
    ...jsFiles.filter((p) => p.includes('v4')),
    join(distRoot, 'jepa-client.js'),
    join(distRoot, 'starfield.js'),
  ]) {
    const mod = await import(pathToFileURL(modPath).href)
    assert.ok(mod && typeof mod === 'object')
  }

  // Minimal DOM + Tauri stub to boot dist/app.js end-to-end
  const prevWin = globalThis.window
  const prevDoc = globalThis.document
  const prevSetTimeout = globalThis.setTimeout
  const testTimers = new Set()
  globalThis.setTimeout = (fn, ms, ...rest) => {
    const id = prevSetTimeout(() => {
      testTimers.delete(id)
      fn(...rest)
    }, ms)
    testTimers.add(id)
    return id
  }
  t.after(() => {
    for (const id of testTimers) clearTimeout(id)
    testTimers.clear()
    globalThis.setTimeout = prevSetTimeout
    if (prevWin === undefined) delete globalThis.window
    else globalThis.window = prevWin
    if (prevDoc === undefined) delete globalThis.document
    else globalThis.document = prevDoc
  })

  const ids = new Map()
  const makeNode = (tagName, id = '') => {
    const cls = new Set(id?.startsWith('sheet-') ? ['sheet', 'hidden'] : [])
    if (id === 'star-tooltip' || id === 'toast') cls.add('hidden')
    const listeners = new Map()
    const attrs = new Map()
    const node = {
      tagName: String(tagName).toUpperCase(),
      id,
      value: '',
      textContent: '',
      checked: false,
      disabled: false,
      style: { setProperty() {} },
      children: [],
      firstChild: null,
      scrollTop: 0,
      scrollHeight: 100,
      classList: {
        add(c) { cls.add(c) },
        remove(c) { cls.delete(c) },
        contains(c) { return cls.has(c) },
      },
      set className(v) {
        cls.clear()
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => cls.add(c))
      },
      get className() { return [...cls].join(' ') },
      appendChild(c) {
        this.children.push(c)
        this.firstChild = this.children[0] || null
        return c
      },
      removeChild(c) {
        const i = this.children.indexOf(c)
        if (i >= 0) this.children.splice(i, 1)
        this.firstChild = this.children[0] || null
        return c
      },
      setAttribute(k, v) { attrs.set(k, String(v)) },
      getAttribute(k) { return attrs.get(k) ?? null },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, [])
        listeners.get(ev).push(fn)
      },
      dispatch(ev, evObj = {}) {
        for (const fn of listeners.get(ev) || []) fn(evObj)
      },
      getContext() {
        return {
          setTransform() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {},
          stroke() {}, moveTo() {}, lineTo() {}, closePath() {},
          lineCap: 'butt',
          createLinearGradient: () => ({ addColorStop() {} }),
          createRadialGradient: () => ({ addColorStop() {} }),
        }
      },
    }
    if (id) ids.set(id, node)
    return node
  }

  for (const id of [
    'cosmos', 'jepa-dot', 'jepa-badge', 'brand-title', 'star-tooltip',
    'chat-feed', 'chat-input', 'btn-send', 'btn-core-inspect', 'btn-facts',
    'btn-settings', 'btn-quick-model', 'quick-model-label', 'btn-thinking-level',
    'thinking-label', 'btn-new-chat', 'btn-scroll-bottom',
    'sheet-observatory', 'obs-body', 'sheet-facts', 'facts-body',
    'sheet-settings', 'settings-body', 'sheet-quick-model', 'quick-model-body',
    'sheet-onboarding', 'onboarding-body', 'toast',
  ]) {
    makeNode(id === 'cosmos' ? 'canvas' : id.startsWith('btn') ? 'button' : 'div', id)
  }

  globalThis.document = {
    hidden: false,
    documentElement: { style: { setProperty() {} } },
    getElementById: (id) => ids.get(id) ?? null,
    createElement: (tag) => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
    createTextNode: (txt) => ({ nodeType: 3, textContent: String(txt) }),
    querySelectorAll: () => [],
    addEventListener() {},
  }
  globalThis.window = {
    innerWidth: 412,
    innerHeight: 915,
    devicePixelRatio: 2,
    requestAnimationFrame: () => 1,
    addEventListener() {},
    __TAURI__: {
      core: {
        invoke: async (cmd) => {
          if (cmd === 'read_bootstrap_state') {
            return {
              coreMd: '',
              rollLock: null,
              dispositionV4: null,
              selfUtterances: null,
              latentState: null,
              chatHistory: [],
              byok: {
                baseUrl: 'https://api.deepseek.com/v1',
                model: 'deepseek-chat',
                assistantName: '无相',
                userName: '你',
                sterileMode: true,
                temperature: 0.7,
                hasApiKey: false,
                apiKeyMasked: '',
              },
            }
          }
          if (cmd === 'sqlite_list_facts') return []
          return true
        },
      },
      event: { listen: async () => () => {} },
    },
  }

  await import(pathToFileURL(join(distRoot, 'app.js')).href)
  await new Promise((r) => setTimeout(r, 40))

  assert.equal(ids.get('sheet-onboarding').classList.contains('hidden'), false, '空白底色首启应自动弹出初见引导')
  assert.ok(ids.get('onboarding-body').children.length > 0)

  ids.get('btn-settings').dispatch('click')
  assert.equal(ids.get('sheet-settings').classList.contains('hidden'), false)
  assert.ok(ids.get('settings-body').children.length > 0)

  ids.get('btn-facts').dispatch('click')
  assert.equal(ids.get('sheet-facts').classList.contains('hidden'), false)
  assert.ok(ids.get('facts-body').children.length > 0)

  ids.get('btn-core-inspect').dispatch('click')
  assert.equal(ids.get('sheet-observatory').classList.contains('hidden'), false)
  assert.ok(ids.get('obs-body').children.length > 0)

  // Verify Kotlin bridge byte caps exceed real asset sizes (preventing tokenizer > 16MB rejection)
  const ktSrc = readFileSync(
    resolve('apps/arupa-chatbox/src-tauri/gen/android/app/src/main/java/com/ddt2501/arupa/chatbox/ArupaJepaBridge.kt'),
    'utf8',
  )
  const tokCap = /MAX_TOK_BYTES\s*=\s*(\d+)L\s*\*\s*1024L\s*\*\s*1024L/.exec(ktSrc)
  const encCap = /MAX_ENC_BYTES\s*=\s*(\d+)L\s*\*\s*1024L\s*\*\s*1024L/.exec(ktSrc)
  const predCap = /MAX_PRED_BYTES\s*=\s*(\d+)L\s*\*\s*1024L\s*\*\s*1024L/.exec(ktSrc)
  assert.ok(tokCap && Number(tokCap[1]) >= 24, 'MAX_TOK_BYTES 必须大于 16.29 MiB 真实 tokenizer.json 体积')
  assert.ok(encCap && Number(encCap[1]) >= 190, 'MAX_ENC_BYTES 必须留足余量')
  assert.ok(predCap && Number(predCap[1]) >= 16, 'MAX_PRED_BYTES 必须大于 3.33 MiB')

  // Verify chunked tokenizer transfer in jepa-client.js
  const jepaMod = await import(pathToFileURL(join(distRoot, 'jepa-client.js')).href)
  const miniTokJson = JSON.stringify({
    model: { type: 'Unigram', unk_id: 0, vocab: [['<unk>', -10], ['\u2581a', -1]] },
    added_tokens: [{ id: 0, content: '<unk>', special: true }],
  })
  let sliceReleased = false
  globalThis.window.ArupaJepaNative = {
    getStatusJson: () => JSON.stringify({ ready: true, initializing: false }),
    startInitJepaJson: () => JSON.stringify({ ready: true, initializing: false }),
    startPrepareTokenizerJson: () => JSON.stringify({ ok: true, jobId: 'j1' }),
    pollJobResultJson: () => JSON.stringify({ done: true, payload: JSON.stringify({ ok: true, length: miniTokJson.length }) }),
    readTokenizerSlice: (s, e) => miniTokJson.slice(s, e),
    releaseTokenizerCache: () => { sliceReleased = true },
  }
  const initSt = await jepaMod.ensureNativeJepaReady()
  assert.equal(initSt.ready, true)
  assert.equal(sliceReleased, true)
})

test('Alpha.4 Starfield 3D 深度分层：近半球星体在黑洞之后绘制、远半球在前，且无硬边梯形探测光柱', async (t) => {
  const prevWin = globalThis.window
  const prevDoc = globalThis.document
  const prevSetTimeout = globalThis.setTimeout
  const testTimers = new Set()
  globalThis.setTimeout = (fn, ms, ...rest) => {
    const id = prevSetTimeout(() => {
      testTimers.delete(id)
      fn(...rest)
    }, ms)
    testTimers.add(id)
    return id
  }
  t.after(() => {
    for (const id of testTimers) clearTimeout(id)
    testTimers.clear()
    globalThis.setTimeout = prevSetTimeout
    if (prevWin === undefined) delete globalThis.window
    else globalThis.window = prevWin
    if (prevDoc === undefined) delete globalThis.document
    else globalThis.document = prevDoc
  })

  const rafQueue = []
  const drawOps = []
  let curFill = ''
  let curStroke = ''
  let curPath = []
  const ctx = {
    setTransform() {},
    set fillStyle(v) { curFill = v },
    get fillStyle() { return curFill },
    set strokeStyle(v) { curStroke = v },
    get strokeStyle() { return curStroke },
    lineWidth: 1,
    lineCap: 'butt',
    fillRect() {},
    beginPath() { curPath = [] },
    moveTo(x, y) { curPath.push(['M', x, y]) },
    lineTo(x, y) { curPath.push(['L', x, y]) },
    arc(x, y, r, a0, a1) { curPath.push(['A', x, y, r, a0, a1]) },
    closePath() { curPath.push(['Z']) },
    fill() { drawOps.push({ op: 'fill', fill: curFill, path: curPath }) },
    stroke() { drawOps.push({ op: 'stroke', stroke: curStroke, path: curPath }) },
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  }

  globalThis.window = {
    innerWidth: 412,
    innerHeight: 915,
    devicePixelRatio: 1,
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length },
    addEventListener() {},
  }
  globalThis.document = { hidden: false, addEventListener() {} }

  const canvas = { width: 412, height: 915, style: {}, getContext: () => ctx, addEventListener() {} }
  const { createCosmicStarfield } = await import(pathToFileURL(resolve('apps/arupa-chatbox/dist/starfield.js')).href + `?depth=${Date.now()}`)
  const ctrl = createCosmicStarfield(canvas)
  // Place 12 memory nodes across sphere so both z < 0 and z >= 0 hemispheres are populated
  const memNodes = Array.from({ length: 12 }, (_, idx) => ({
    id: idx + 1,
    subject: '用户',
    predicate: `记忆${idx + 1}`,
    pinned: idx < 4,
  }))
  ctrl.setState({
    posture: [0.1, -0.2, 0.3, -0.1, 0.25, 0.15],
    memNodes,
    illuminatedIds: [1, 2],
    collapse: 0.6,
  })

  let tNow = 1000
  for (let i = 0; i < 40; i++) {
    drawOps.length = 0
    const fns = rafQueue.splice(0, rafQueue.length)
    tNow += 16.67
    for (const fn of fns) fn(tNow)
  }

  // Zero searchlight closePath trapezoid fills
  const closedFills = drawOps.filter((d) => d.op === 'fill' && d.path.some((p) => p[0] === 'Z'))
  assert.equal(closedFills.length, 0, '禁止绘制硬边 closePath 梯形光柱')

  // Locate central black hole #020306 event horizon disc
  const bhIdx = drawOps.findIndex((d) => d.op === 'fill' && d.fill === '#020306')
  assert.ok(bhIdx > 0, '必须绘制 #020306 黑洞事件视界圆盘')

  // Far-hemisphere stars/planets appear before #020306 and near-hemisphere planets appear after #020306
  const farTraitOrMem = drawOps.slice(0, bhIdx).filter((d) => d.op === 'fill' && typeof d.fill === 'string' && (d.fill.startsWith('rgba(212, 175, 106, 0.88') || d.fill.startsWith('rgba(92, 225, 230, 0.94')))
  const nearTraitOrMem = drawOps.slice(bhIdx + 1).filter((d) => d.op === 'fill' && typeof d.fill === 'string' && (d.fill.startsWith('rgba(212, 175, 106, 0.88') || d.fill.startsWith('rgba(92, 225, 230, 0.94')))
  assert.ok(farTraitOrMem.length >= 1, '远半球星体应在黑洞事件视界之前绘制以被遮挡')
  assert.ok(nearTraitOrMem.length >= 1, '近半球星体应在黑洞事件视界之后绘制以清晰掠过黑洞前方')
})

test('Alpha.4 提示词渠道物理隔离：系统记忆/语感基底与用户原话严禁混装同一 role=user', async (t) => {
  const prevWin = globalThis.window
  const prevDoc = globalThis.document
  const prevSetTimeout = globalThis.setTimeout
  const testTimers = new Set()
  globalThis.setTimeout = (fn, ms, ...rest) => {
    const id = prevSetTimeout(() => {
      testTimers.delete(id)
      fn(...rest)
    }, ms)
    testTimers.add(id)
    return id
  }
  t.after(() => {
    for (const id of testTimers) clearTimeout(id)
    testTimers.clear()
    globalThis.setTimeout = prevSetTimeout
    if (prevWin === undefined) delete globalThis.window
    else globalThis.window = prevWin
    if (prevDoc === undefined) delete globalThis.document
    else globalThis.document = prevDoc
  })

  const ids = new Map()
  const makeNode = (tagName, id = '') => {
    const cls = new Set(id?.startsWith('sheet-') ? ['sheet', 'hidden'] : [])
    if (id === 'star-tooltip' || id === 'toast') cls.add('hidden')
    const listeners = new Map()
    const node = {
      tagName: String(tagName).toUpperCase(),
      id,
      value: '',
      textContent: '',
      checked: false,
      disabled: false,
      style: { setProperty() {} },
      children: [],
      firstChild: null,
      scrollTop: 0,
      scrollHeight: 100,
      classList: { add(c) { cls.add(c) }, remove(c) { cls.delete(c) }, contains(c) { return cls.has(c) } },
      set className(v) { cls.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => cls.add(c)) },
      get className() { return [...cls].join(' ') },
      appendChild(c) { this.children.push(c); this.firstChild = this.children[0] || null; return c },
      removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); this.firstChild = this.children[0] || null; return c },
      setAttribute() {},
      getAttribute: () => null,
      addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn) },
      dispatch(ev, evObj = {}) { return Promise.all((listeners.get(ev) || []).map((fn) => fn(evObj))) },
      getContext() {
        return {
          setTransform() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {},
          stroke() {}, moveTo() {}, lineTo() {}, closePath() {}, lineCap: 'butt',
          createLinearGradient: () => ({ addColorStop() {} }),
          createRadialGradient: () => ({ addColorStop() {} }),
        }
      },
    }
    if (id) ids.set(id, node)
    return node
  }
  for (const id of [
    'cosmos', 'jepa-dot', 'jepa-badge', 'brand-title', 'star-tooltip',
    'chat-feed', 'chat-input', 'btn-send', 'btn-core-inspect', 'btn-facts',
    'btn-settings', 'btn-quick-model', 'quick-model-label', 'btn-thinking-level',
    'thinking-label', 'btn-new-chat', 'btn-scroll-bottom',
    'sheet-observatory', 'obs-body', 'sheet-facts', 'facts-body',
    'sheet-settings', 'settings-body', 'sheet-quick-model', 'quick-model-body',
    'sheet-onboarding', 'onboarding-body', 'toast',
  ]) {
    makeNode(id === 'cosmos' ? 'canvas' : id.startsWith('btn') ? 'button' : 'div', id)
  }

  let capturedStreamArgs = null
  globalThis.document = {
    hidden: false,
    documentElement: { style: { setProperty() {} } },
    getElementById: (id) => ids.get(id) ?? null,
    createElement: (tag) => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
    createTextNode: (txt) => ({ nodeType: 3, textContent: String(txt) }),
    querySelectorAll: () => [],
    addEventListener() {},
  }
  globalThis.window = {
    innerWidth: 412,
    innerHeight: 915,
    devicePixelRatio: 2,
    requestAnimationFrame: () => 1,
    addEventListener() {},
    __TAURI__: {
      core: {
        invoke: async (cmd, args) => {
          if (cmd === 'read_bootstrap_state') {
            return {
              coreMd: '# CORE\n保持自然口语风格。',
              rollLock: { locked: true },
              dispositionV4: {
                version: 1,
                cPersonaState: { count: 2, dim: 64, mVec64: new Array(64).fill(0), cPersona64: new Array(64).fill(0) },
                voiceRegisterBaseline: '直率接茬，带点轻快调侃',
                allCentroids32: [],
                highTensionClusters: [],
                usedCounts: {},
                gateStateByConv: {},
              },
              selfUtterances: { version: 2, items: [] },
              latentState: null,
              chatHistory: [
                { role: 'user', text: '之前聊过咖啡' },
                { role: 'assistant', text: '[请求未完成] 网络超时' },
                { role: 'assistant', text: '记得，冰美式嘛' },
              ],
              byok: {
                baseUrl: 'https://api.deepseek.com/v1',
                model: 'deepseek-chat',
                assistantName: '好妹妹',
                userName: '你',
                sterileMode: true,
                temperature: 0.7,
                hasApiKey: true,
                apiKeyMasked: '****1234',
              },
            }
          }
          if (cmd === 'sqlite_list_facts') {
            return [{ id: 1, subject: '用户', predicate: '常喝咖啡', object: '冰美式不加糖', pinned: true, quote: '用户常喝咖啡' }]
          }
          if (cmd === 'stream_llm_chat') {
            capturedStreamArgs = args
            return '没问题，就按你手打的意思聊。'
          }
          return true
        },
      },
      event: { listen: async () => () => {} },
    },
  }

  const appMod = await import(pathToFileURL(resolve('apps/arupa-chatbox/dist/app.js')).href + `?iso=${Date.now()}`)
  await new Promise((r) => setTimeout(r, 40))

  const rawQuery = '我没贴'
  ids.get('chat-input').value = rawQuery
  await ids.get('btn-send').dispatch('click')
  await new Promise((r) => setTimeout(r, 60))

  assert.ok(capturedStreamArgs && Array.isArray(capturedStreamArgs.messages), '应调用 stream_llm_chat 发送消息')
  const msgs = capturedStreamArgs.messages
  const lastMsg = msgs[msgs.length - 1]
  const prevMsg = msgs[msgs.length - 2]
  assert.deepEqual(lastMsg, { role: 'user', content: rawQuery }, '末条 role=user 必须只含用户纯手打原话')
  assert.equal(prevMsg.role, 'system', '动态记忆与语感上下文必须隔离在独立 role=system 消息中')
  assert.ok(prevMsg.content.includes('[记忆参考（纯事实）]') && prevMsg.content.includes('[无相 · 说话语感基底（常驻寄存器）]'))
  assert.ok(!msgs.some((m) => String(m.content).includes('[请求未完成]')), '历史列表应过滤失败占位符')

  // Also test pure helper buildChatMessagesForTurn directly
  const built = appMod.buildChatMessagesForTurn({
    coreMd: 'CORE',
    priorHistory: [{ role: 'user', text: 'a' }, { role: 'user', text: 'b' }],
    query: 'c',
    factCard: '[记忆参考（纯事实）]\n- X',
    c2Tail: '',
  })
  assert.equal(built[0].role, 'system')
  assert.equal(built[1].content, 'a\nb')
  assert.equal(built[2].role, 'system')
  assert.deepEqual(built[3], { role: 'user', content: 'c' })

  // When dynamicBlocks is empty and last assistant failed, avoid consecutive user roles
  const builtNoDyn = appMod.buildChatMessagesForTurn({
    coreMd: 'CORE',
    priorHistory: [{ role: 'user', text: 'first' }, { role: 'assistant', text: '[请求未完成] err' }],
    query: 'retry',
    factCard: '',
    c2Tail: '',
  })
  assert.equal(builtNoDyn.length, 2)
  assert.deepEqual(builtNoDyn[1], { role: 'user', content: 'first\nretry' })
})

test('Alpha.5 交互全链路与引力星图：多供应商模型切换、思考自动识别、流式取消/Token/Markdown、重力拉拽与开普勒加速', async (t) => {
  const prevWin = globalThis.window
  const prevDoc = globalThis.document
  const prevSetTimeout = globalThis.setTimeout
  const testTimers = new Set()
  globalThis.setTimeout = (fn, ms, ...rest) => {
    const id = prevSetTimeout(() => {
      testTimers.delete(id)
      fn(...rest)
    }, ms)
    testTimers.add(id)
    return id
  }
  t.after(() => {
    for (const id of testTimers) clearTimeout(id)
    testTimers.clear()
    globalThis.setTimeout = prevSetTimeout
    if (prevWin === undefined) delete globalThis.window
    else globalThis.window = prevWin
    if (prevDoc === undefined) delete globalThis.document
    else globalThis.document = prevDoc
  })

  const ids = new Map()
  const makeNode = (tagName, id = '') => {
    const cls = new Set(id?.startsWith('sheet-') ? ['sheet', 'hidden'] : [])
    if (id === 'star-tooltip' || id === 'toast' || id === 'btn-scroll-bottom') cls.add('hidden')
    const listeners = new Map()
    const node = {
      tagName: String(tagName).toUpperCase(),
      id,
      value: '',
      textContent: '',
      checked: false,
      disabled: false,
      open: false,
      scrollTop: 0,
      scrollHeight: 100,
      clientHeight: 100,
      style: { setProperty() {} },
      children: [],
      firstChild: null,
      classList: { add(c) { cls.add(c) }, remove(c) { cls.delete(c) }, contains(c) { return cls.has(c) } },
      set className(v) { cls.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => cls.add(c)) },
      get className() { return [...cls].join(' ') },
      appendChild(c) { this.children.push(c); this.firstChild = this.children[0] || null; return c },
      removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); this.firstChild = this.children[0] || null; return c },
      replaceChild(newN, oldN) { const i = this.children.indexOf(oldN); if (i >= 0) this.children[i] = newN; this.firstChild = this.children[0] || null; return oldN },
      setAttribute() {},
      getAttribute: () => null,
      addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn) },
      dispatch(ev, evObj = {}) { return Promise.all((listeners.get(ev) || []).map((fn) => fn(evObj))) },
      getContext() {
        return {
          setTransform() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {},
          stroke() {}, moveTo() {}, lineTo() {}, closePath() {}, lineCap: 'butt',
          createLinearGradient: () => ({ addColorStop() {} }),
          createRadialGradient: () => ({ addColorStop() {} }),
        }
      },
    }
    if (id) ids.set(id, node)
    return node
  }
  for (const id of [
    'cosmos', 'jepa-dot', 'jepa-badge', 'brand-title', 'star-tooltip',
    'chat-feed', 'chat-input', 'btn-send', 'btn-core-inspect', 'btn-facts',
    'btn-settings', 'btn-quick-model', 'quick-model-label', 'btn-thinking-level',
    'thinking-label', 'btn-new-chat', 'btn-scroll-bottom',
    'sheet-observatory', 'obs-body', 'sheet-facts', 'facts-body',
    'sheet-settings', 'settings-body', 'sheet-quick-model', 'quick-model-body',
    'sheet-onboarding', 'onboarding-body', 'toast',
  ]) {
    makeNode(id === 'cosmos' ? 'canvas' : id.startsWith('btn') ? 'button' : 'div', id)
  }

  let selectedArgs = null
  let cancelledReqId = ''
  let streamResolver = null
  const mockFacts = [{ id: 9, subject: '用户', predicate: '常喝', object: '美式咖啡', pinned: true, recallCount: 0 }]
  let failNextReinforce = false
  let reinforceGate = null
  const streamCalls = []

  globalThis.document = {
    hidden: false,
    documentElement: { style: { setProperty() {} } },
    getElementById: (id) => ids.get(id) ?? null,
    createElement: (tag) => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
    createTextNode: (txt) => ({ nodeType: 3, textContent: String(txt) }),
    querySelectorAll: () => [],
    addEventListener() {},
  }
  globalThis.window = {
    innerWidth: 412,
    innerHeight: 915,
    devicePixelRatio: 2,
    requestAnimationFrame: () => 1,
    addEventListener() {},
    __TAURI__: {
      core: {
        invoke: async (cmd, args) => {
          if (cmd === 'read_bootstrap_state') {
            return {
              coreMd: '# CORE',
              rollLock: { locked: true },
              dispositionV4: null,
              selfUtterances: { version: 2, items: [] },
              latentState: null,
              chatHistory: [],
              byok: {
                baseUrl: 'https://api.deepseek.com/v1',
                model: 'deepseek-chat',
                assistantName: '好妹妹',
                userName: '你',
                sterileMode: true,
                temperature: 0.7,
                reasoningEffort: 'off',
                activeProviderId: 'deepseek',
                providers: [
                  {
                    id: 'deepseek',
                    name: 'DeepSeek',
                    baseUrl: 'https://api.deepseek.com/v1',
                    model: 'deepseek-chat',
                    cachedModels: ['deepseek-chat', 'deepseek-reasoner'],
                    reasoningEffort: 'off',
                    unsupportedReasoningModels: [],
                    hasApiKey: true,
                    apiKeyMasked: '****1234',
                  },
                ],
                hasApiKey: true,
                apiKeyMasked: '****1234',
              },
            }
          }
          if (cmd === 'sqlite_list_facts') return mockFacts
          if (cmd === 'sqlite_reinforce_facts') {
            if (failNextReinforce) {
              failNextReinforce = false
              throw new Error('sqlite busy')
            }
            if (reinforceGate) await reinforceGate
            return true
          }
          if (cmd === 'select_provider_profile') {
            selectedArgs = args
            return {
              baseUrl: 'https://api.deepseek.com/v1',
              model: args.model || 'deepseek-chat',
              reasoningEffort: args.reasoningEffort || 'off',
              activeProviderId: args.profileId,
              providers: [
                {
                  id: 'deepseek',
                  name: 'DeepSeek',
                  baseUrl: 'https://api.deepseek.com/v1',
                  model: args.model || 'deepseek-chat',
                  cachedModels: ['deepseek-chat', 'deepseek-reasoner'],
                  reasoningEffort: args.reasoningEffort || 'off',
                  unsupportedReasoningModels: [],
                  hasApiKey: true,
                  apiKeyMasked: '****1234',
                },
              ],
            }
          }
          if (cmd === 'cancel_llm_stream') {
            cancelledReqId = args.requestId
            streamResolver?.({ content: '部分输出', reasoning: '想了一半', usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30, cachedTokens: 0 }, aborted: true })
            return true
          }
          if (cmd === 'stream_llm_chat') {
            streamCalls.push(args)
            return await new Promise((res) => { streamResolver = res })
          }
          return true
        },
      },
      event: { listen: async () => () => {} },
    },
  }

  const appMod = await import(pathToFileURL(resolve('apps/arupa-chatbox/dist/app.js')).href + `?a5=${Date.now()}`)
  await new Promise((r) => setTimeout(r, 40))

  const waitUntil = async (pred, timeoutMs = 1500) => {
    const t0 = Date.now()
    while (!pred()) {
      if (Date.now() - t0 > timeoutMs) throw new Error('waitUntil timeout')
      await new Promise((r) => setTimeout(r, 10))
    }
  }

  // 1) Pure helpers verification
  const dsCap = appMod.detectThinkingCapability({ baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' })
  assert.equal(dsCap.kind, 'effort')
  assert.deepEqual(dsCap.options, ['off', 'low', 'high'])
  assert.equal(appMod.detectThinkingCapability({ baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash' }).kind, 'effort')
  assert.equal(appMod.detectThinkingCapability({ model: 'gpt-4o', provider: { unsupportedReasoningModels: ['gpt-4o'] } }).kind, 'unsupported')
  assert.deepEqual(appMod.extractThinkTags('<think>先思考</think>正式回复'), { reasoning: '先思考', content: '正式回复' })
  assert.deepEqual(appMod.extractThinkTags('<thought>内心独白</thought>正式回复'), { reasoning: '内心独白', content: '正式回复' })
  assert.deepEqual(
    appMod.extractThinkTags('示例：\n```xml\n<think>保留示例</think>\n```\n正文'),
    { reasoning: '', content: '示例：\n```xml\n<think>保留示例</think>\n```\n正文' },
  )
  assert.deepEqual(appMod.parseQuickFactText('我的猫叫煤球'), { subject: '用户', predicate: '猫', object: '煤球' })
  const mdTree = appMod.renderSafeMarkdownDom('你好 **世界** 和 *微动作* `x=1`')
  assert.equal(mdTree.children[0].tagName, 'P')
  const xssTree = appMod.renderSafeMarkdownDom('<img src=x onerror=alert(1)>')
  const collectTags = (n) => (n ? [n.tagName, ...((n.children || []).flatMap(collectTags))] : [])
  assert.equal(collectTags(xssTree).includes('IMG'), false, 'Markdown 渲染不得输出 raw IMG/HTML 节点')

  // 2) Quick model sheet opens cleanly & thinking pill cycles DeepSeek effort directly on deepseek-chat
  ids.get('btn-quick-model').dispatch('click')
  assert.equal(ids.get('sheet-quick-model').classList.contains('hidden'), false)
  assert.ok(ids.get('quick-model-body').children.length >= 2)

  await ids.get('btn-thinking-level').dispatch('click')
  assert.equal(selectedArgs?.reasoningEffort, 'low')
  assert.equal(ids.get('quick-model-label').textContent, 'DeepSeek · deepseek-chat')

  // 3) 3-state send/stop button & real cancel invocation
  ids.get('chat-input').value = '在吗'
  ids.get('chat-input').dispatch('input')
  assert.ok(ids.get('btn-send').className.includes('is-ready'))

  const sendPromise = ids.get('btn-send').dispatch('click')
  await waitUntil(() => streamCalls.length === 1)
  assert.ok(streamCalls[0].maxTokens >= 4096, '单轮默认输出上限应 >= 4096 防思维链饿死正文')
  assert.ok(ids.get('btn-send').className.includes('is-streaming'), '流式期间发送按钮应切换为停止态')
  assert.equal(ids.get('btn-send').textContent, '■')
  await ids.get('btn-send').dispatch('click')
  await sendPromise
  assert.ok(cancelledReqId.startsWith('req-'), '点击停止按钮必须调用 cancel_llm_stream')
  assert.equal(streamCalls.length, 1)

  // 3b) Regenerate must not duplicate the user prompt in messages
  const nodeText = (n) => {
    if (!n) return ''
    if (n.textContent) return n.textContent
    return (n.children || []).map(nodeText).join('')
  }
  const findButtonsByText = (node, label, out = []) => {
    if (!node) return out
    if (node.tagName === 'BUTTON' && nodeText(node) === label) out.push(node)
    for (const c of (node.children || [])) findButtonsByText(c, label, out)
    return out
  }
  const regenBtns = findButtonsByText(ids.get('chat-feed'), '重写')
  assert.ok(regenBtns.length >= 1, 'AI 消息底栏应包含重写按钮')
  const regenPromise = regenBtns[0].dispatch('click')
  await waitUntil(() => streamCalls.length === 2)
  streamResolver?.({ content: '<think>内联草稿</think>重写后正式回复', reasoning: '', usage: null, aborted: false })
  await regenPromise
  assert.equal(streamCalls.length, 2)
  const regenUserMsgs = streamCalls[1].messages.filter((m) => m.role === 'user')
  assert.equal(regenUserMsgs.length, 1)
  assert.equal(regenUserMsgs[0].content, '在吗', '重写同一轮时不得把当前提问拼进 priorHistory 导致双倍重复')

  // 3c) Pre-stream sqlite_reinforce_facts failure recovers busy state cleanly (no deadlock)
  failNextReinforce = true
  ids.get('chat-input').value = '来杯美式咖啡'
  ids.get('chat-input').dispatch('input')
  await ids.get('btn-send').dispatch('click')
  assert.equal(ids.get('btn-send').className.includes('is-streaming'), false, '前置 sqlite 异常后 busy 必须复位')
  assert.equal(streamCalls.length, 2, '前置 sqlite 异常不应调用 stream_llm_chat')

  // 3d) Pressing Stop during pre-stream encoding/recall aborts before stream_llm_chat starts
  let releaseGate = null
  reinforceGate = new Promise((r) => { releaseGate = r })
  ids.get('chat-input').value = '再聊美式咖啡'
  ids.get('chat-input').dispatch('input')
  const preCancelSend = ids.get('btn-send').dispatch('click')
  await new Promise((r) => setTimeout(r, 15))
  assert.ok(ids.get('btn-send').className.includes('is-streaming'))
  await ids.get('btn-send').dispatch('click')
  releaseGate?.()
  await preCancelSend
  reinforceGate = null
  assert.equal(streamCalls.length, 2, '前置阶段点停止应直接中止且不触发 stream_llm_chat')
  assert.equal(ids.get('btn-send').className.includes('is-streaming'), false)

  // 3e) Subsequent turn must strip inline CoT from priorHistory
  ids.get('chat-input').value = '下一轮验证'
  ids.get('chat-input').dispatch('input')
  const nextTurnPromise = ids.get('btn-send').dispatch('click')
  await waitUntil(() => streamCalls.length === 3)
  streamResolver?.({ content: '收到', reasoning: '', usage: null, aborted: false })
  await nextTurnPromise
  const asstHist = streamCalls[2].messages.filter((m) => m.role === 'assistant')
  assert.ok(asstHist.some((m) => m.content === '重写后正式回复'))
  assert.equal(asstHist.some((m) => m.content.includes('内联草稿') || m.content.includes('<think>')), false)

  // 4) Gravitational starfield: resonating star pulls closer (rRes < rIdle) & core in upper stage
  const rafQ = []
  const sfOps = []
  globalThis.window.requestAnimationFrame = (fn) => { rafQ.push(fn); return rafQ.length }
  const { createCosmicStarfield } = await import(pathToFileURL(resolve('apps/arupa-chatbox/dist/starfield.js')).href + `?grav=${Date.now()}`)
  let curF = ''
  const sfCanvas = {
    width: 412, height: 915, style: {}, addEventListener() {},
    getContext: () => ({
      setTransform() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
      arc(x, y, r) { sfOps.push({ x, y, r, fill: curF }) },
      fill() {}, stroke() {},
      set fillStyle(v) { curF = v }, get fillStyle() { return curF },
      set strokeStyle(_) {}, set lineWidth(_) {}, set lineCap(_) {},
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    }),
  }
  const ctrl = createCosmicStarfield(sfCanvas)
  const vA = Float32Array.from({ length: 384 }, (_, i) => Math.cos(i * 0.2))
  ctrl.setState({
    memNodes: [
      { id: 1, subject: '高共振', predicate: '咖啡', pinned: true, recallCount: 5, semVec384: vA },
      { id: 2, subject: '低共振', predicate: '路过', pinned: false, recallCount: 0, semVec384: vA },
    ],
    illuminatedIds: [1],
    recallScores: { 1: 0.95, 2: 0.0 },
    collapse: 0.65,
    tokenPulse: 0.8,
  })
  let tMs = 1000
  let rIdle = null
  let rRes = null
  let bhCenter = null
  for (let i = 0; i < 60; i++) {
    sfOps.length = 0
    const fns = rafQ.splice(0, rafQ.length)
    tMs += 16.67
    for (const fn of fns) fn(tMs)
    const curBh = sfOps.find((o) => o.fill === '#020306')
    const litStar = sfOps.find((o) => o.fill === 'rgba(92, 225, 230, 0.94)')
    if (curBh) bhCenter = curBh
    if (curBh && litStar) {
      const dist = Math.hypot(litStar.x - curBh.x, litStar.y - curBh.y)
      if (rIdle === null) rIdle = dist
      rRes = dist
    }
  }
  assert.ok(bhCenter && bhCenter.y < 915 * 0.34, `黑洞核心应位于上方舞台区 (<34%), 实际 y=${bhCenter?.y}`)
  assert.ok(rIdle !== null && rRes !== null && rRes < rIdle, `高共振星尘应被中心引力显著拉近: rRes=${rRes}, rIdle=${rIdle}`)
})

test('Alpha.6 Pure-Latent Cosmos: 5 层不可逆投影、0 伪装饰星点与非本人隐私门禁', async () => {
  const cosmos = buildPureLatentCosmos({
    state: {
      field: Array.from({ length: 1024 }, (_, i) => Math.sin(i * 0.13) * 0.05),
      manasField: Array.from({ length: 1024 }, (_, i) => Math.cos(i * 0.07) * 0.04),
      slowField: Array.from({ length: 1024 }, (_, i) => Math.sin(i * 0.05) * 0.06),
    },
    cPersona64: Array.from({ length: 64 }, (_, i) => Math.cos(i * 0.3)),
    selfUtterances: [
      { text: '先把手头这事落稳再说', weight: 0.9, highTension: true, zStyleW: Array.from({ length: 64 }, (_, i) => Math.sin(i * 0.4)) },
      { text: '中午去楼下买杯美式', weight: 0.6, highTension: false },
    ],
    facts: [
      { id: 1, subject: '用户', predicate: '日常饮品', object: '冰美式不加糖 sk-proj-secretsecret', pinned: true },
      { id: 2, subject: '用户', predicate: '常用饮品', object: '冰美式去冰 /Users/alice/private.txt', pinned: false },
    ],
    illuminatedIds: [1],
  })
  assert.equal(cosmos.sky128.length, 128)
  assert.equal(cosmos.disk64.length, 64)
  assert.equal(cosmos.echoes.length, 2)
  assert.equal(cosmos.memories.length, 2)
  assert.equal(cosmos.memories[0].lit, true)
  assert.equal(cosmos.memories[1].hiddenByDefault, true)
  assert.ok(!JSON.stringify(cosmos).includes('sk-proj-') && !JSON.stringify(cosmos).includes('alice'), '必须严格脱敏密钥与路径')

  const scene = buildStarfieldScene({ turnCount: 5, settledness: 'adapting', cosmos }, '# 锚点\n温和笃定。')
  assert.equal(scene.bgStars.length, 0, '零纯装饰伪星点')
  assert.equal(scene.shellParticles.length, 128)
  assert.equal(scene.coreParticles.length, 64)
  assert.equal(scene.echoParticles.length, 2)
  assert.equal(scene.memoryStars.length, 2)

  // 非本人 readonly 视角严禁暴露 observatory.snapshot / cosmos；TypedArray / NaN 容错 + factEnabled=false 门控
  const typedCosmos = buildPureLatentCosmos({
    state: {
      field: new Float32Array(1024).fill(NaN),
      manasField: Float32Array.from({ length: 1024 }, (_, i) => Math.cos(i * 0.1)),
      slowField: Float32Array.from({ length: 1024 }, (_, i) => Math.sin(i * 0.1)),
    },
    facts: [{ id: 1, subject: 'a', predicate: 'b', object: 'c', quote: 'secret quote', pinned: true }],
  })
  assert.equal(typedCosmos.sky128.length, 128)
  assert.ok(typedCosmos.sky128.every((n) => Number.isFinite(n.bx) && Number.isFinite(n.energy)))
  assert.notEqual(typedCosmos.memories[0].detail, 'secret quote', 'cosmos detail 不得退回泄漏 raw quote')

  const root = mkdtempSync(join(tmpdir(), 'arupa-a6-priv-'))
  try {
    mkdirSync(join(root, 'IDENTITY'), { recursive: true })
    mkdirSync(join(root, 'RUNTIME', 'state'), { recursive: true })
    writeFileSync(join(root, 'IDENTITY', 'CORE.md'), '# 核心\n沉静。', 'utf8')
    const paths = resolvePaths({ dataRoot: root })
    const noFactCos = buildOwnerCosmosFromPaths(paths, {
      store: { list: () => [{ id: 1, subject: 'u', predicate: 'p', object: 'o' }] },
      factEnabled: false,
    })
    assert.equal(noFactCos.memories.length, 0, 'factEnabled=false 严禁导出 SQLite 事实星座')
    const roVm = await buildDashboardViewModel({
      paths,
      turnGate: createStaticTurnGate({ valid: true, role: 'readonly' }),
    })
    assert.equal(roVm.observatory.restricted, true)
    assert.equal(roVm.observatory.snapshot, null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Alpha.6 WO-3/WO-4/WO-5 闭环: 联网开关默认关且按需传参、智能空闲记事原话校验与版本 4.0.0-alpha.6', async () => {
  const conf = JSON.parse(readFileSync(resolve('apps/arupa-chatbox/src-tauri/tauri.conf.json'), 'utf8'))
  const pkgApp = JSON.parse(readFileSync(resolve('apps/arupa-chatbox/package.json'), 'utf8'))
  const gradleKts = readFileSync(resolve('apps/arupa-chatbox/src-tauri/gen/android/app/build.gradle.kts'), 'utf8')
  const manifestXml = readFileSync(resolve('apps/arupa-chatbox/src-tauri/gen/android/app/src/main/AndroidManifest.xml'), 'utf8')
  const filePathsXml = readFileSync(resolve('apps/arupa-chatbox/src-tauri/gen/android/app/src/main/res/xml/file_paths.xml'), 'utf8')
  assert.equal(conf.version, '4.0.0-alpha.6')
  assert.equal(pkgApp.version, '4.0.0-alpha.6')
  assert.ok(gradleKts.includes('4000001') && gradleKts.includes('4.0.0-alpha.6'))
  assert.ok(manifestXml.includes('REQUEST_INSTALL_PACKAGES'))
  assert.ok(filePathsXml.includes('<cache-path') && filePathsXml.includes('updates/'), 'FileProvider 必须覆盖 cacheDir/updates/')

  const prevWin = globalThis.window
  const prevDoc = globalThis.document
  const ids = new Map()
  const makeEl = (tag, id = '') => {
    const attrs = new Map()
    const listeners = new Map()
    const node = {
      tagName: tag.toUpperCase(),
      id,
      className: '',
      textContent: '',
      value: '',
      disabled: false,
      children: [],
      dataset: {},
      style: { setProperty() {} },
      classList: {
        _set: new Set(['hidden']),
        add(c) { this._set.add(c) },
        remove(c) { this._set.delete(c) },
        contains(c) { return this._set.has(c) },
      },
      setAttribute(k, v) { attrs.set(String(k), String(v)) },
      getAttribute(k) { return attrs.get(String(k)) ?? null },
      appendChild(c) { this.children.push(c); return c },
      removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c },
      addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn) },
      dispatch(t, ev = {}) { for (const fn of (listeners.get(t) || [])) return fn(ev) },
      focus() {},
      scrollHeight: 24,
      scrollTop: 0,
    }
    if (id) ids.set(id, node)
    return node
  }
  const fakeCanvas = {
    width: 400, height: 800, style: {}, addEventListener() {},
    getContext: () => ({
      setTransform() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
      arc() {}, fill() {}, stroke() {}, createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
    }),
  }
  for (const id of [
    'star-tooltip', 'chat-overlay', 'chat-feed', 'btn-scroll-bottom', 'btn-quick-model', 'quick-model-label',
    'btn-thinking-level', 'thinking-label', 'btn-web-search', 'web-search-label', 'btn-new-chat',
    'chat-input', 'btn-send', 'sheet-observatory', 'obs-body', 'sheet-facts', 'facts-body',
    'sheet-settings', 'settings-body', 'sheet-quick-model', 'quick-model-body', 'sheet-onboarding',
    'onboarding-body', 'toast', 'brand-title', 'jepa-dot', 'jepa-badge', 'btn-core-inspect', 'btn-facts', 'btn-settings',
  ]) makeEl('div', id)
  ids.set('cosmos', fakeCanvas)

  const streamPayloads = []
  const upsertedFacts = []
  try {
    globalThis.document = {
      hidden: false,
      documentElement: { style: { setProperty() {} } },
      createElement: (t) => makeEl(t),
      createElementNS: (_ns, t) => makeEl(t),
      createTextNode: (t) => ({ nodeType: 3, textContent: String(t ?? '') }),
      getElementById: (id) => ids.get(id) ?? null,
      querySelectorAll: () => [],
      addEventListener() {},
    }
    globalThis.window = {
      innerWidth: 400, innerHeight: 800, devicePixelRatio: 1,
      requestAnimationFrame: () => 1,
      addEventListener() {},
      history: { pushState() {} },
      __TAURI__: {
        event: { listen: async () => () => {} },
        core: {
          invoke: async (cmd, args) => {
            if (cmd === 'read_bootstrap_state') {
              return {
                coreMd: '# 测试\n冷静直接。',
                rollLock: { locked: true },
                dispositionV4: { bgTokensUsed: 12 },
                selfUtterances: { items: [] },
                chatHistory: [],
                byok: {
                  baseUrl: 'https://api.deepseek.com/v1',
                  model: 'deepseek-chat',
                  sterileMode: false,
                  autoMemoryMode: 'smart',
                  hasApiKey: true,
                  activeProviderId: 'deepseek',
                  providers: [{ id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', hasApiKey: true }],
                },
              }
            }
            if (cmd === 'sqlite_list_facts') return []
            if (cmd === 'sqlite_upsert_fact') { upsertedFacts.push(args); return upsertedFacts.length }
            if (cmd === 'write_workspace_file') return true
            if (cmd === 'stream_llm_chat') {
              streamPayloads.push(args)
              return { content: '收到，查到了结果。', reasoning: '', webSearchUsed: Boolean(args.webSearch), aborted: false }
            }
            if (cmd === 'call_llm_once') {
              return {
                content: JSON.stringify([
                  { subject: '用户', predicate: '日常喝', object: '乌龙茶', quote: '我平时爱喝乌龙茶', importance: 0.8 },
                  { subject: '用户', predicate: '伪造', object: '虚构养猫', quote: '我家有三只布偶猫', importance: 0.9 },
                ]),
                totalTokens: 85,
              }
            }
            return null
          },
        },
      },
    }

    const appMod = await import(pathToFileURL(resolve('apps/arupa-chatbox/dist/app.js')).href + `?wo345=${Date.now()}`)
    await new Promise((r) => setTimeout(r, 80))
    assert.equal(ids.get('btn-web-search').getAttribute('aria-pressed'), 'false', '联网按钮默认关闭以保护 Prefix Cache')

    // Turn 1: web search OFF by default
    ids.get('chat-input').value = '我平时爱喝乌龙茶'
    await ids.get('btn-send').dispatch('click')
    assert.equal(streamPayloads[0].webSearch, false)

    // Toggle web search ON -> Turn 2 sends webSearch: true
    ids.get('btn-web-search').dispatch('click')
    assert.equal(ids.get('btn-web-search').getAttribute('aria-pressed'), 'true')
    ids.get('chat-input').value = '今天有什么新闻'
    await ids.get('btn-send').dispatch('click')
    assert.equal(streamPayloads[1].webSearch, true)

    // Smart idle extraction: verifies verbatim quote guard drops hallucinated fact and accumulates bgTokensUsed
    const saved = await appMod.flushSmartFactIdleExtract()
    assert.equal(saved, 1, '仅原话匹配的真实事实可入库，编造 quote 必须丢弃')
    assert.equal(upsertedFacts[0].object, '乌龙茶')
    await ids.get('btn-core-inspect').dispatch('click')
    const obsText = JSON.stringify(ids.get('obs-body').children.map((c) => c.textContent || JSON.stringify(c)))
    assert.ok(obsText.includes('自动从对话记忆事实') && obsText.includes('97 tok'), '观星台应显示正向开关及累计后台消耗 12+85=97 tok')
  } finally {
    globalThis.window = prevWin
    globalThis.document = prevDoc
  }
})

test('V4.0 全端黑洞视界统一与双入口点击能量激发态开关（mountStarfieldCanvas + dashboard-html）', async () => {
  const { mountStarfieldCanvas } = await import('../lib/ui/shared-presenter.js')
  const { renderDashboardHtml } = await import('../lib/ui/dashboard-html.js')

  const html = renderDashboardHtml({ localMode: true, version: '4.0.0' })
  assert.ok(html.includes('视界 / Event Horizon') && html.includes('黑洞视界核'), '控制台 HTML 必须切换至视界黑洞核心')
  assert.ok(!html.includes('恒星内核') && !html.includes('暖金恒星核'), '控制台不得残留旧版暖金恒星核文案')

  const prevDoc = globalThis.document
  const prevWin = globalThis.window
  const ops = []
  const listeners = new Map()
  let curStroke = ''
  let curFill = ''
  const mkCtx = () => ({
    setTransform() {},
    fillRect() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() { ops.push({ kind: 'lineTo', stroke: curStroke }) },
    quadraticCurveTo() {},
    arc(x, y, r) { ops.push({ kind: 'arc', x, y, r, fill: curFill, stroke: curStroke }) },
    fill() { ops.push({ kind: 'fill', fill: curFill }) },
    stroke() { ops.push({ kind: 'stroke', stroke: curStroke }) },
    fillText() {},
    measureText: (s) => ({ width: String(s).length * 7 }),
    setLineDash() {},
    drawImage() {},
    createRadialGradient: () => ({ addColorStop() {} }),
    createLinearGradient: () => ({ addColorStop() {} }),
    set fillStyle(v) { curFill = v },
    get fillStyle() { return curFill },
    set strokeStyle(v) { curStroke = v },
    get strokeStyle() { return curStroke },
    set lineWidth(_) {},
    set lineCap(_) {},
    set globalAlpha(_) {},
    set globalCompositeOperation(_) {},
    set font(_) {},
  })
  const makeMockCanvas = () => ({
    width: 640,
    height: 332,
    style: {},
    parentElement: { clientWidth: 640 },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 332 }),
    getContext: () => mkCtx(),
    addEventListener: (t, fn) => listeners.set(t, fn),
    removeEventListener: (t) => listeners.delete(t),
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture: () => false,
  })
  try {
    globalThis.document = {
      hidden: false,
      createElement: () => makeMockCanvas(),
      addEventListener() {},
      removeEventListener() {},
    }
    globalThis.window = {
      devicePixelRatio: 1,
      matchMedia: () => ({ matches: true }), // reducedMotion=true 保证单步即时切换激发态可确定性断言
      addEventListener() {},
      removeEventListener() {},
    }
    const canvas = makeMockCanvas()
    const hud = { textContent: '' }
    const cosmos = buildPureLatentCosmos({
      state: { field: Array.from({ length: 1024 }, (_, i) => Math.sin(i * 0.1) * 0.05) },
      facts: [{ id: 1, subject: '测试', predicate: '黑洞', object: '视界', pinned: true }],
    })
    const ctrl = mountStarfieldCanvas(canvas, () => hud, { turnCount: 5, settledness: 'adapting', cosmos }, '# CORE\n冷静笃定。', () => true)

    // 1) 静息态绘制纯黑事件视界 #020306，无磁偶极回弯拱弧（仅在 exc > 0.04 绘制）
    assert.ok(ops.some((o) => o.kind === 'fill' && o.fill === '#020306'), '黑洞视界必须渲染 #020306 核心')
    const idleCoronaStrokes = ops.filter((o) => o.kind === 'stroke' && String(o.stroke).startsWith('rgba(122, 232, 240')).length
    assert.equal(idleCoronaStrokes, 0, '静息态不应释放磁偶极青色回弯拱弧')

    // 2) 入口 B：展开坍缩快照面板触发 setExcited(true) -> 释放磁星双极日冕拱弧
    ops.length = 0
    ctrl.setExcited(true)
    const excitedCoronaStrokes = ops.filter((o) => o.kind === 'stroke' && String(o.stroke).startsWith('rgba(122, 232, 240')).length
    assert.ok(excitedCoronaStrokes > 0, '点击激发后必须绘制磁星双极与磁偶极日冕拱弧')

    ctrl.setExcited(false)
    ops.length = 0
    // 3) 入口 A：点击画布中央黑洞 (320, 152) 固定查看并持续激发；再点一次熄灭
    listeners.get('pointermove')?.({ clientX: 320, clientY: 152 })
    listeners.get('pointerdown')?.({ clientX: 320, clientY: 152, pointerId: 1 })
    listeners.get('pointerup')?.({ clientX: 320, clientY: 152, pointerId: 1 })
    assert.ok(hud.textContent.includes('能量激发中'), `点击黑洞视界核后 HUD 应提示能量激发中，实际: ${hud.textContent}`)

    listeners.get('pointermove')?.({ clientX: 320, clientY: 152 })
    listeners.get('pointerdown')?.({ clientX: 320, clientY: 152, pointerId: 1 })
    listeners.get('pointerup')?.({ clientX: 320, clientY: 152, pointerId: 1 })
    assert.ok(hud.textContent.includes('点击激发日冕并固定'), `再次点击黑洞应解除激发固定，实际: ${hud.textContent}`)
    ops.length = 0
    listeners.get('pointerleave')?.({ pointerId: 1 })
    const clearedCoronaStrokes = ops.filter((o) => o.kind === 'stroke' && String(o.stroke).startsWith('rgba(122, 232, 240')).length
    assert.equal(clearedCoronaStrokes, 0, '再次点击解除固定后应停止绘制日冕拱弧')

    ctrl.cleanup()
    assert.equal(listeners.size, 0, 'cleanup 必须清空全部指针监听器')
  } finally {
    globalThis.document = prevDoc
    globalThis.window = prevWin
  }
})
