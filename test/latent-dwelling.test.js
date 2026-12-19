/**
 * v2.0 无模型潜态住相（Route B）核验套件：
 *   1. 向量空间：确定性、单位球面归一化、中英文语义邻近度、大数溢出/极小值/TypedArray/NaN 安全；
 *   2. 流形动力学：有界 [-0.98, 0.98]、silenceHours 透传、话题跃迁张开离散度、不可变性及 5 天几何沉淀；
 *   3. 非语言因果性（关键证明）：同一 query、同一事实库，使用默认控制面权重仅切换潜态引力场 u_t 即可改变 recallMemories 命中；
 *   4. 控制面 & 共振度：参数严格有界、种子共振区分与中性回落、numeric/ISO created_at 时间偏置；
 *   5. 严格单向零打分显影透镜：零分数/百分比/等级词、非法时间容错、对称极性排序、序列化 < 8KB；
 *   6. 硬件/算力预算验证：0 GPU/0 显存/0 外部依赖下 100 轮完整演化+控制面+检索快速完成。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  LATENT_DIM,
  LATENT_SCHEMA_VERSION,
  SEED_MANIFOLD_VERSION,
  SEED_CATEGORIES,
  POSTURE_LIMIT,
  SIGMA_MIN,
  SIGMA_MAX,
  POSTURE_AXES,
  zeroVector,
  vectorNorm,
  isZeroVector,
  normalizeVector,
  foldFieldSpectrum,
  hashTextToUnitVector,
  cosineSimilarity,
  blendUnitVectors,
  classifyVaultPath,
  redactSensitiveIdentifiers,
  parseWikiSeedDocument,
  compileSeedManifold,
  projectTurnOntoSeeds,
  toIsoTimestamp,
  sanitizeLatentState,
  createInitialLatentState,
  extractTurnSignals,
  stepLatentState,
  sedimentManasCycle,
  computeControlSurface,
  seedResonance,
  LatentMemoryRetriever,
  selectAssociativePriming,
  projectLatentSnapshot,
  renderLatentSnapshotMarkdown,
} from '../lib/latent/index.js'
import { openMemoryStore, recallMemories } from '../lib/memory/index.js'

const LATENT_DIR = fileURLToPath(new URL('../lib/latent', import.meta.url))

function cleanup(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  } catch { /* ignore */ }
}

test('vector: 单位球面归一化、确定性、中英文语义邻近度、大数溢出/极小值/TypedArray 安全', () => {
  assert.equal(LATENT_DIM, 1024, 'M2 潜态默认维度应升级至 1024')
  const empty = hashTextToUnitVector('   ')
  assert.equal(empty.length, LATENT_DIM)
  assert.equal(vectorNorm(empty), 0)
  assert.deepEqual(foldFieldSpectrum(empty, 24), new Array(24).fill(0))

  const v1 = hashTextToUnitVector('周末去拍胶片摄影和冲洗照片')
  const v2 = hashTextToUnitVector('这周末继续玩胶片摄影拍照')
  const v3 = hashTextToUnitVector('PostgreSQL WAL checkpoint latency tuning')

  assert.ok(Math.abs(vectorNorm(v1) - 1) < 1e-9, '非空向量须严格 L2 归一到单位球面')
  assert.deepEqual(v1, hashTextToUnitVector('周末去拍胶片摄影和冲洗照片'), '同文本哈希完全确定')
  assert.ok(cosineSimilarity(v1, v2) > cosineSimilarity(v1, v3), '相近中文语义余弦相似度应显著高于无关文本')

  // P1 回归：大数 1e200 不得上溢成 NaN；极小向量 5e-7 与 isZeroVector 一致
  assert.ok(Math.abs(cosineSimilarity([1e200, 1e200], [1e200, 1e200]) - 1) < 1e-12)
  const bigNormed = normalizeVector([1e200, 1e200], 2)
  assert.ok(Math.abs(bigNormed[0] - Math.SQRT1_2) < 1e-9)

  const tiny = [5e-7, 0]
  assert.equal(isZeroVector(tiny), false)
  assert.ok(Math.abs(cosineSimilarity(tiny, tiny) - 1) < 1e-9)

  // P1 回归：TypedArray 支持、0 权条目不影响推断维度
  const f64 = new Float64Array([3, 4])
  const blended = blendUnitVectors([
    { vector: [1], weight: 0 },
    { vector: f64, weight: 2 },
  ])
  assert.equal(blended.length, 2)
  assert.ok(Math.abs(blended[0] - 0.6) < 1e-9)
  assert.ok(Math.abs(blended[1] - 0.8) < 1e-9)

  const nanNormalized = normalizeVector([NaN, Infinity, 3, 4], 4)
  assert.ok(Math.abs(nanNormalized[2] - 0.6) < 1e-9)
  assert.ok(Math.abs(nanNormalized[3] - 0.8) < 1e-9)
  assert.equal(cosineSimilarity(v1, [1, 2]), 0)
  assert.equal(vectorNorm(blendUnitVectors([{ vector: zeroVector(4), weight: 1 }], 4)), 0)
})

test('manifold: 有界演化、opts.now 静默时间透传、离散度跃迁张开、不可变性及 5 天几何沉淀', () => {
  const t0 = Date.parse('2026-12-10T10:00:00Z')
  const s0 = createInitialLatentState({ updatedAt: t0 })
  assert.equal(s0.version, LATENT_SCHEMA_VERSION)
  assert.equal(s0.posture.length, POSTURE_AXES.length)
  assert.equal(s0.turnCount, 0)

  Object.freeze(s0)
  Object.freeze(s0.field)
  Object.freeze(s0.posture)
  Object.freeze(s0.dispersion)

  let cur = s0
  const trajectory = []
  for (let i = 1; i <= 4; i++) {
    const res = stepLatentState(cur, {
      text: '我们一起记住这个长期约定，以后周末继续拍胶片摄影，感觉这样的陪伴和故事真好呀。',
      now: t0 + i * 15 * 60_000,
    })
    cur = res.state
    trajectory.push(cur)
    for (const p of cur.posture) {
      assert.ok(p >= -POSTURE_LIMIT && p <= POSTURE_LIMIT, `posture 必须严格有界 (${p})`)
    }
    for (const sig of cur.dispersion) {
      assert.ok(sig >= SIGMA_MIN && sig <= SIGMA_MAX, `dispersion 必须严格有界 (${sig})`)
    }
    assert.ok(Math.abs(vectorNorm(cur.field) - 1) < 1e-9)
  }
  assert.ok(cur.posture[2] > 0, '关系向对话应让 q3 共在朝温度共鸣极区偏转')
  assert.ok(cur.posture[3] > 0, '长期约定对话应让 q4 时间性朝纵深回望极区偏转')

  // P1 回归：字符串 turn + opts.now 必须正确计算出 silenceHours（48h）
  const avgSigmaBeforeJump = cur.dispersion.reduce((a, b) => a + b, 0) / cur.dispersion.length
  const jumped = stepLatentState(
    cur,
    '```js\nSELECT * FROM memory WHERE id = ?\n``` why fail?',
    { now: t0 + 49 * 3_600_000 },
  )
  const avgSigmaAfterJump = jumped.state.dispersion.reduce((a, b) => a + b, 0) / jumped.state.dispersion.length
  assert.ok(jumped.signals.silenceHours > 40, `字符串 turn 经 opts.now 应算出静默时长，实际 ${jumped.signals.silenceHours}`)
  assert.ok(jumped.signals.novelty > 0.35, '跨主题跃迁应检出高 novelty')
  assert.ok(jumped.state.posture[2] < cur.posture[2], '纯技术问题应将 q3 向就事同行极拉动')
  assert.ok(avgSigmaAfterJump > avgSigmaBeforeJump, '突然跃迁应严格张开离散度')

  // 5 天末那识几何沉淀（含 null/混合维度/单样本/空数组边界）
  const manas = sedimentManasCycle([null, ...trajectory, { dim: 64, field: new Float64Array(64).fill(1) }], {
    cycleDate: '2026-12-15',
  })
  assert.equal(manas.cycleDate, '2026-12-15')
  assert.equal(manas.sampleCount, 5) // 跳过了 null，但含 valid object；mixed dim 不会崩
  assert.equal(manas.fieldCentroid.length, LATENT_DIM)
  assert.ok(Math.abs(vectorNorm(manas.fieldCentroid) - 1) < 1e-9)

  const emptyCycle = sedimentManasCycle([])
  assert.equal(emptyCycle.sampleCount, 0)
  assert.equal(vectorNorm(emptyCycle.fieldCentroid), 0)

  const singleCycle = sedimentManasCycle([cur])
  assert.equal(singleCycle.sampleCount, 1)

  // 用末那识先验微弱拉回部分占比（非零旧场）
  const shiftedPrev = stepLatentState(createInitialLatentState({ updatedAt: t0 }), {
    text: '讨论 Rust 异步执行器调度细节',
    now: t0 + 1000,
  }).state
  const pulled = stepLatentState(shiftedPrev, { text: '', now: t0 + 2000 }, {
    manasPrior: manas,
    manasPull: 0.3,
  })
  assert.ok(
    cosineSimilarity(pulled.state.field, manas.fieldCentroid) > cosineSimilarity(shiftedPrev.field, manas.fieldCentroid),
    'manasPrior 应把部分失焦的旧场温和拉向周期质心',
  )

  // 非法时间与超大 dim 容错（绝不抛 RangeError / OOM）
  assert.doesNotThrow(() => toIsoTimestamp(1e20))
  assert.doesNotThrow(() => toIsoTimestamp('bad-date'))
  assert.equal(sanitizeLatentState({ dim: 1e9 }).dim, LATENT_DIM)
})

test('causal steering: 同一 query 与同一事实库，默认控制面权重仅切换潜态 u_t 即可改变 recallMemories 命中', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'latent-recall-'))
  const dbPath = join(tmp, 'memory.db')
  try {
    const store = openMemoryStore(dbPath)
    const now = Date.parse('2026-12-18T12:00:00Z')
    // 使用不同 subject 形成两张独立实体卡，使 maxTokens 预算真正按排序淘汰另一张
    store.insert({
      subject: '胶片兴趣',
      predicate: '暗房冲洗',
      object: '周末常玩胶片摄影和手工洗胶卷',
      type: 'preference',
      source_ref: 's',
      quote: '周末爱拍胶片和洗胶卷',
      confidence: 0.8,
    }, now - 2 * 86_400_000)
    store.insert({
      subject: '图形工作流',
      predicate: '本地出图',
      object: '晚间在 ComfyUI 里调试 Flux 工作流与显存管理',
      type: 'preference',
      source_ref: 's',
      quote: '晚上用 ComfyUI 跑 Flux 工作流',
      confidence: 0.8,
    }, now - 2 * 86_400_000)

    // 场景 1：潜态围绕 "胶片摄影" 演化（使用默认控制面权重，不手动覆盖）
    const filmState = stepLatentState(createInitialLatentState({ updatedAt: now }), {
      text: '今天又买了几卷胶片准备周末去摄影扫街',
      now: now + 1000,
    }).state
    const rFilm = recallMemories(store, '最近安排', {
      now: now + 2000,
      retriever: new LatentMemoryRetriever(filmState),
      reinforceHits: false,
      maxTokens: 15, // 只装第一张卡
    })
    assert.equal(rFilm.hits.length, 1)
    assert.equal(rFilm.hits[0].subject, '胶片兴趣', '潜态聚焦摄影时 recallMemories 第一张卡应为胶片兴趣')

    // 场景 2：同一查询 "最近安排" + 同一库，仅把潜态换成 "ComfyUI / Flux / 显存"
    const comfyState = stepLatentState(createInitialLatentState({ updatedAt: now }), {
      text: 'ComfyUI 跑 Flux 模型时要注意显存占用和工作流优化',
      now: now + 1000,
    }).state
    const rComfy = recallMemories(store, '最近安排', {
      now: now + 2000,
      retriever: new LatentMemoryRetriever(comfyState),
      reinforceHits: false,
      maxTokens: 15,
    })
    assert.equal(rComfy.hits.length, 1)
    assert.equal(rComfy.hits[0].subject, '图形工作流', '潜态聚焦 ComfyUI 时 recallMemories 第一张卡应切换为图形工作流')

    // P1 回归：数值型 epoch 毫秒时间戳 created_at 必须真实影响时间性偏置（longitudinal vs immediate）
    const longState = createInitialLatentState({
      initialPosture: [0, 0, 0, 0.8, 0, 0],
      updatedAt: now,
    })
    const shortState = createInitialLatentState({
      initialPosture: [0, 0, 0, -0.8, 0, 0],
      updatedAt: now,
    })
    const timedGists = [
      { id: 1, subject: '近期事件', predicate: '记录', object: '同一内容样本', created_at: now - 3600_000 },
      { id: 2, subject: '久远事件', predicate: '记录', object: '同一内容样本', created_at: now - 60 * 86_400_000 },
    ]
    const rankLong = new LatentMemoryRetriever(longState).retrieve('样本', timedGists, { now })
    const rankShort = new LatentMemoryRetriever(shortState).retrieve('样本', timedGists, { now })
    assert.ok(rankLong[1].sim > rankLong[0].sim, '纵深回望姿态应对数字 epoch 的久远记忆给更高权重')
    assert.ok(rankShort[0].sim > rankShort[1].sim, '驻足当下姿态应对数字 epoch 的近期记忆给更高权重')

    store.close()
  } finally {
    cleanup(tmp)
  }
})

test('actuators & lens: 控制面参数有界、共振区分与中性回落、显影透镜严格单向且零打分', () => {
  const t0 = Date.parse('2026-12-18T10:00:00Z')
  const fresh = createInitialLatentState({ updatedAt: t0 })
  assert.equal(seedResonance(fresh, '任意种子'), 0.5)
  assert.equal(computeControlSurface(fresh).proactive.preferAxis, 'relation')

  let st = fresh
  st = stepLatentState(st, { text: '我们在杭州西湖边散步聊摄影，想起上次的约定。', now: t0 + 5000 }).state
  st = stepLatentState(st, { text: '下次带胶片机再去湖边拍日落吧。', now: t0 + 10000 }).state

  const surface = computeControlSurface(st)
  assert.ok(surface.memory.fieldWeight >= 0 && surface.memory.fieldWeight <= 0.48)
  assert.ok(surface.proactive.silenceFactor >= 0.55 && surface.proactive.silenceFactor <= 1.5)
  assert.ok(['concise', 'balanced', 'expansive'].includes(surface.sampler.pacing))
  assert.equal('temperatureOffset' in surface.sampler, false, '方案 A 已下线，sampler 不再暴露 temperatureOffset')
  assert.equal('topP' in surface.sampler, false, 'sampler 不再暴露 topP')
  assert.equal('presencePenalty' in surface.sampler, false, 'sampler 不再暴露 presencePenalty')

  // 序列化体积预算（V2.1 含 u_t/m_t/c_t/vsaField 4 个 1024 维球面场 + 4 维只读卡尔曼，JSON < 48 KB；UI 投影 < 4 KB）
  const serializedBytes = Buffer.byteLength(JSON.stringify(st), 'utf8')
  assert.ok(serializedBytes < 49152, `单人格 V2.1 潜态 JSON 应 < 48KB，实际 ${serializedBytes}B`)

  // 种子共振区分
  const rMatch = seedResonance(st, '去西湖边带胶片机拍日落的约定')
  const rUnrelated = seedResonance(st, 'kubernetes pod restart backoff limit troubleshooting')
  assert.ok(rMatch > rUnrelated, `相关种子共振度 (${rMatch}) 应高于无关种子 (${rUnrelated})`)

  // 严格单向只读透镜：对称 ±0.98 极性与非法时间容错、零评分语义
  Object.freeze(st)
  Object.freeze(st.field)
  Object.freeze(st.posture)
  Object.freeze(st.dispersion)
  const snap = projectLatentSnapshot(st, { assistantName: '望舒', now: 'not-a-date' })
  assert.equal(snap.axes.length, 6)
  assert.ok(snap.dwellingText.length > 10)
  assert.equal(snap.visual.posture.length, 6)
  assert.equal(snap.visual.dispersion.length, 6)
  assert.equal(snap.visual.spectrum.length, 24)
  assert.ok(Buffer.byteLength(JSON.stringify(snap), 'utf8') < 4096)
  const md = renderLatentSnapshotMarkdown(snap)
  assert.ok(md.includes('望舒 · 潜态住相显影（只读透镜）'))
  assert.ok(!/"score"|"rating"|"affinity"|%|打分|得分|好感度|评分/i.test(JSON.stringify(snap) + md), '相层显影绝不允许出现任何评分语义')

  // 空对象 {} / null 渲染安全，且主极按偏转幅值挑选
  assert.ok(renderLatentSnapshotMarkdown({}).includes('六维现象学姿态'))
  assert.ok(renderLatentSnapshotMarkdown(null).includes('六维现象学姿态'))
  const q6Max = projectLatentSnapshot(createInitialLatentState({ initialPosture: [0.1, 0.1, 0.1, 0.1, 0.1, -0.95] }))
  assert.ok(q6Max.orientationSummary.includes('压缩直达'), '应按偏转幅值而非固定索引选重心极性')

  const emptySig = extractTurnSignals(null, null)
  assert.equal(emptySig.hasText, false)
  assert.equal(emptySig.signalSource, 'cold-start-structural')
})

test('wiki seed manifold: 白盒 Wiki 种子编译为 D=1024 基底并几何驱动潜态偏移，零硬编码词表', () => {
  assert.equal(classifyVaultPath('03-RELATIONSHIP/模式发现.md'), 'relationship')
  assert.equal(classifyVaultPath('05-PROJECTS\\编译器重构.md'), 'projects')
  assert.equal(classifyVaultPath('02-USER/梗.md'), 'user')

  const docs = [
    { path: '07-INDEX.md', content: '---\n断言:\n  - 索引文件不得进入种子流形\n---\n- 忽略条目\n' },
    {
      path: '03-RELATIONSHIP/模式发现.md',
      content: [
        '---',
        '断言:',
        '  - 周五傍晚常在青芝坞老茶馆散步喝桂花乌龙',
        '  - 面对面坐着发呆也很自在',
        '---',
        '## 互动节拍',
        '- 不需要提前寒暄，直接从上次聊一半的茶馆小猫继续',
      ].join('\n'),
    },
    {
      path: '02-USER/梗.md',
      content: '## 当前已知的梗\n- 青铜望舒剑鞘挂件常带在双肩包侧袋\n',
    },
    {
      path: '05-PROJECTS/工程蓝图.md',
      content: [
        '---',
        '断言:',
        '  - 正在重构词法分析器有限状态机与 AST 访问器',
        '  - 关注编译吞吐率与单测覆盖',
        '---',
      ].join('\n'),
    },
  ]

  const parsedIndex = parseWikiSeedDocument(docs[0])
  assert.equal(parsedIndex.length, 0, '07-INDEX.md 必须跳过')

  const manifold = compileSeedManifold(docs)
  assert.equal(manifold.version, SEED_MANIFOLD_VERSION)
  assert.equal(manifold.dim, LATENT_DIM)
  assert.equal(manifold.counts.relationship, 3)
  assert.equal(manifold.counts.user, 1)
  assert.equal(manifold.counts.projects, 2)
  assert.equal(manifold.seedCount, 6)
  assert.ok(Math.abs(vectorNorm(manifold.priorField) - 1) < 1e-9)
  for (const cat of SEED_CATEGORIES) {
    assert.equal(manifold.categoryCentroids[cat].length, LATENT_DIM)
  }

  // 两条输入完全避开冷启动硬编码词表，纯靠 Wiki 种子流形几何投影产生分化
  const t0 = Date.parse('2026-12-19T10:00:00Z')
  const relText = '青芝坞老茶馆傍晚散步，桂花乌龙茶香气真好，还看到那只茶馆小猫。'
  const projText = '重名词法分析器有限状态机与 AST 访问器以提升编译吞吐率。'

  const base0 = createInitialLatentState({ updatedAt: t0 })
  const relSig = extractTurnSignals({ text: relText, now: t0 + 10_000 }, base0, { seedManifold: manifold })
  const projSig = extractTurnSignals({ text: projText, now: t0 + 10_000 }, base0, { seedManifold: manifold })
  assert.equal(relSig.signalSource, 'wiki-seed-manifold')
  assert.equal(projSig.signalSource, 'wiki-seed-manifold')
  assert.ok(relSig.relationalCue > projSig.relationalCue, '关系种子对话应通过几何投影给出更高的 relationalCue')
  assert.equal(relSig.illuminatedSeeds[0]?.category, 'relationship', '应点亮 03-RELATIONSHIP 白盒种子')

  const relStep = stepLatentState(base0, { text: relText, now: t0 + 10_000 }, { seedManifold: manifold })
  const projStep = stepLatentState(base0, { text: projText, now: t0 + 10_000 }, { seedManifold: manifold })
  assert.ok(relStep.state.posture[2] > projStep.state.posture[2], '关系种子向输入应让 q3_共在 比工程项目向输入更靠温度共鸣一侧')

  const projSnap = projectLatentSnapshot(relStep.state, {
    assistantName: '望舒',
    seedManifold: manifold,
    prevState: projStep.state,
    now: t0 + 20_000,
  })
  assert.ok(projSnap.illuminatedSeeds.length >= 1)
  for (const s of projSnap.illuminatedSeeds) {
    assert.deepEqual(Object.keys(s).sort(), ['category', 'id', 'label'], '对外种子不得包含任何打分字段')
  }
  assert.equal(projSnap.visual.prevPosture.length, 6)
  assert.equal(projSnap.visual.spectrum.length, 24)
  assert.ok(projSnap.visual.spectrum.some((x) => x > 0), '非零引力场应折叠出非零频谱包络')
  assert.ok(renderLatentSnapshotMarkdown(projSnap).includes('本刻点亮的 Wiki 种子'))

  // P2 边界回归：空 `断言:` + 带连字符 YAML 键不串读、空心/非法流形与频谱越界容错
  assert.deepEqual(parseWikiSeedDocument(null), [])
  const hyphenFm = parseWikiSeedDocument({
    path: '02-USER/空断言.md',
    content: '---\n断言:\nlast-updated: 2026-12-19\ntags:\n  - yamlTagNotAssertion\n---\n',
  })
  assert.equal(hyphenFm.length, 0, '空 断言 后接带连字符键及后续 YAML 列表不得误收为种子')
  assert.equal(foldFieldSpectrum(new Float64Array(5000).fill(1), 24).every((x) => x === 0), true)
  const safeSpec = foldFieldSpectrum([NaN, Infinity, 1e200, -1], 24)
  assert.equal(safeSpec.every((x) => Number.isFinite(x) && x >= 0 && x <= 1), true)
  assert.equal(projectTurnOntoSeeds(relStep.state.field, { seedCount: -3, dim: LATENT_DIM, seeds: [] }).hasManifold, false)
  assert.equal(projectTurnOntoSeeds(relStep.state.field, manifold, { minCos: null }).hasManifold, true)
  const noPull = stepLatentState(base0, { text: '', now: t0 + 10_000 }, { seedManifold: manifold, manasPull: 0 })
  assert.equal(isZeroVector(noPull.state.field), true, 'manasPull=0 且本轮空文本时不应拉入 seedPriorField')
})

test('hardware budget: lib/latent 零外部与 node:* 依赖，100 轮演进+检索纯 CPU 快速完成', () => {
  for (const name of readdirSync(LATENT_DIR)) {
    if (!name.endsWith('.js')) continue
    const src = readFileSync(join(LATENT_DIR, name), 'utf8')
    assert.ok(!/from\s+['"]node:/.test(src), `${name} 应保持纯 JS 无 node:* 依赖`)
    assert.ok(!/from\s+['"][^.]/.test(src), `${name} 不得依赖外部 npm 包`)
  }

  const t0 = Date.parse('2026-12-18T00:00:00Z')
  let st = createInitialLatentState({ updatedAt: t0 })
  const retriever = new LatentMemoryRetriever(() => st)
  const gists = Array.from({ length: 30 }, (_, i) => ({
    id: i + 1,
    subject: '用户',
    predicate: `条目${i}`,
    object: `第${i}个生活片段，包含胶片摄影、代码调试或日常散步记录`,
    created_at: new Date(t0 - i * 86_400_000).toISOString(),
  }))

  const started = performance.now()
  for (let i = 0; i < 100; i++) {
    st = stepLatentState(st, {
      text: `第 ${i} 轮对话：一起聊聊今天的项目进展与晚上去拍照片的想法？`,
      now: t0 + i * 60_000,
    }).state
    computeControlSurface(st)
    retriever.retrieve('最近关心的事情', gists, { now: t0 + i * 60_000 })
  }
  const elapsedMs = performance.now() - started
  assert.ok(elapsedMs < 2000, `100 轮纯 CPU 潜态步进+控制面+检索应在宽松预算 < 2000ms 内，实际 ${elapsedMs.toFixed(1)}ms`)
})

test('Issue #7 & B+C: 标识符强脱敏 + 无声联想阈值筛选 + 零新增视野重排', () => {
  // 1. Issue #7：截断/前缀粘连平台 ID、令牌、含空格盘符/UNC/POSIX路径与右括号保留；不误伤 on_change/cli_mode
  const rawWiki = '---\n断言:\n  - 飞书应用 cli_testapp01… 下用户 feishu_ou_testuser01 与群 oc_testchat01（位置（C:\\Users\\Alice Smith\\secret.txt）与 \\\\srv01\\share\\data file.db，/home/bob/app，/var/log/bot.log，ghp_1234567890abcdef）\n---\n'
  const seeds = parseWikiSeedDocument({ path: '03-RELATIONSHIP/飞书接入.md', content: rawWiki })
  assert.equal(seeds.length, 1)
  assert.ok(!/testapp01|testuser01|testchat01|Alice Smith|srv01|\/home\/bob|\/var\/log|ghp_1234/.test(seeds[0].label), `label 不得保留原始 ID 或路径: ${seeds[0].label}`)
  assert.ok(seeds[0].label.includes('cli_***') && seeds[0].label.includes('ou_***') && seeds[0].label.includes('oc_***'))
  assert.equal(redactSensitiveIdentifiers('on_change cli_mode app_name ON_ERROR'), 'on_change cli_mode app_name ON_ERROR', '普通代码标识符不得误杀')
  assert.equal(redactSensitiveIdentifiers('on_99887766 cli_1234_secret56 app_a1b2c3d4'), 'on_*** cli_*** app_***')
  assert.equal(redactSensitiveIdentifiers('看（file:///Users/testuser/secret.txt）与（C:\\Users\\Alice Smith\\My Secret Dir\\My Notes.txt）结束'), '看（file://[path]）与（[path]）结束', 'file:/// URI、多空格目录、扩展名与右括号必须精确处理')
  assert.equal(redactSensitiveIdentifiers('http://example.com/Users/public/doc'), 'http://example.com/Users/public/doc', '普通 HTTPS URL 的 /Users 路径不得误伤')
  assert.equal(redactSensitiveIdentifiers('key=sk-1234567890abcdef tok=ghp_1234567890abcdef'), 'key=*** tok=***')

  // 元文件与模板占位符必须被剔除
  for (const metaPath of ['00-INDEX.md', '06-SCHEMA.md', '07-INDEX.md', '08-LOGS.md', '03-RELATIONSHIP/_模板.md']) {
    assert.deepEqual(parseWikiSeedDocument({ path: metaPath, content: '- 有效条目示例\n- [YYYY-MM-DD HH:MM] <phase> · 写入: <文件列表>\n' }), [])
  }
  assert.deepEqual(parseWikiSeedDocument({ path: '03-RELATIONSHIP/实记.md', content: '- [YYYY-MM-DD HH:MM] <phase> · 写入: <文件列表>\n- <操作> 记录\n' }), [])

  const snapLeakGuard = projectLatentSnapshot(createInitialLatentState(), {
    illuminatedSeeds: [{ id: 's1', category: 'other', label: '群聊 om_testmsg999 在 /Users/testuser/secret 出现' }],
  })
  assert.ok(!/testmsg999|\/Users\/testuser/.test(snapLeakGuard.illuminatedSeeds[0].label))

  // 2. 方案 B：严格使用生产默认 threshold（0.14）检验——无关闲聊返回空数组，共振时返回纯客观碎片且随潜态转向
  const t0 = Date.parse('2026-12-19T02:00:00Z')
  const stPhoto = stepLatentState(createInitialLatentState({ updatedAt: t0 }), {
    text: '周末一起去西湖边拍胶片照片，喝桂花乌龙茶散步。',
    now: t0,
  }).state
  const stCode = stepLatentState(createInitialLatentState({ updatedAt: t0 }), {
    text: '优化状态机词法分析器与异步数据库连接池锁竞争。',
    now: t0,
  }).state

  const candidates = [
    { id: 'f1', kind: 'fact', text: '去年秋天在青芝坞茶馆买过桂花乌龙茶饼并拍了胶卷', importance: 0.7 },
    { id: 'f2', kind: 'fact', text: '异步连接池采用单写者互斥锁避免 WAL 文件竞争', importance: 0.7 },
    { id: 'f3', kind: 'seed', text: '飞书测试应用 cli_secret123 曾记录旧端口', importance: 0.4 },
  ]
  const quietHits = selectAssociativePriming(stPhoto, '今天星期几', candidates)
  assert.deepEqual(quietHits, [], '生产默认 threshold 下，完全无关闲聊必须静默零注入')
  assert.deepEqual(selectAssociativePriming(stPhoto, '？', candidates), [], '纯标点 query 不得绕过门禁触发纯场注入')

  const photoHits = selectAssociativePriming(stPhoto, '待会儿去哪喝茶拍照', candidates, { maxItems: 2 })
  assert.ok(photoHits.length >= 1, '生产默认 threshold 下共振话题应浮现记忆碎片')
  assert.equal(photoHits[0].id, 'f1', '摄影茶馆潜态应优先共振出 f1 记忆碎片')
  for (const h of photoHits) {
    assert.deepEqual(Object.keys(h).sort(), ['id', 'kind', 'text'], '无声联想不得附带任何打分字段')
    assert.ok(!/cli_secret123/.test(h.text))
  }

  const codeHits = selectAssociativePriming(stCode, '看看连接池锁问题', candidates, { maxItems: 2 })
  assert.equal(codeHits[0]?.id, 'f2', '工程潜态应转向共振出 f2 工程碎片')
})

test('P0-2 & 缓存: LatentMemoryRetriever 消除正交 0.275 虚底分并复用有界向量缓存', () => {
  const zeroState = createInitialLatentState()
  const retriever = new LatentMemoryRetriever(() => zeroState, { lexicalWeight: 0.45 })
  const gists = [
    { id: 1, subject: 'aaa', predicate: 'bbb', object: 'ccc' },
    { id: 2, subject: 'xxx', predicate: 'yyy', object: 'zzz' },
  ]
  const res1 = retriever.retrieve('qqqwww', gists)
  assert.equal(res1[0].sim, 0, '零向量场下正交无关事实不得因 (cos+1)/2 产生 0.275 虚底分')
  assert.equal(res1[1].sim, 0)
  assert.equal(retriever._cacheMisses, 2)
  assert.equal(retriever._cacheHits, 0)

  const res2 = retriever.retrieve('qqqwww', gists)
  assert.equal(res2[0].sim, 0)
  assert.equal(retriever._cacheHits, 2, '重复检索同批事实应命中向量缓存')
  assert.equal(retriever._cacheMisses, 2)

  // 有界缓存真 LRU 淘汰验证（maxCacheSize: 2 显式区分 LRU 与 FIFO）
  const g3 = { id: 3, subject: 'mmm', predicate: 'nnn', object: 'ooo' }
  const lru = new LatentMemoryRetriever(() => zeroState, { maxCacheSize: 2 })
  lru.retrieve('aaa', [gists[0], gists[1]]) // 缓存顺序: [0, 1], misses=2
  assert.equal(lru._vecCache.size, 2)
  lru.retrieve('aaa', [gists[0]]) // 命中 0 → 刷新顺序为 [1, 0], hits=1
  lru.retrieve('aaa', [g3]) // 淘汰最久未用的 1，保留 [0, 3], misses=3
  assert.equal(lru._cacheMisses, 3)
  lru.retrieve('aaa', [gists[0]]) // 若为 LRU 则仍命中 0（hits=2）；若为 FIFO 则 miss
  assert.equal(lru._cacheHits, 2, 'LRU 必须保留近期命中的 gists[0] 而淘汰 gists[1]')
})
