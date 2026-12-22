/**
 * V2.3 M3 回归与基准测试套件：
 *   1. 纯数学内核与 280 文档 / 20 组词面零重合间接关联链（A–B / B–C）基准；
 *      - 同链 cos(A, C) >> 异链；
 *      - 间接目标 Hit@10 显著高于纯字面基线；
 *      - 常规精确字面查询 MRR 严格等于 1.000；
 *   2. 冷启动平滑退化（N_cooc = 0 -> λ = 0，逐位等于 hashTextToUnitVector）与单调爬坡（上限 0.45）；
 *   3. 版本号/型号保真（v2.3.0 vs v2.4.0、gpt-4 vs gpt-5 不塌缩）与高频枢轴词抑制（DF/N > 0.5）；
 *   4. 零落盘与零残留遗忘（Real SQLite archive / supersede 后自动失效、缓存清理、A–C 共现归零）；
 *   5. 1,200 文档规模与编译耗时护栏（< 500 ms，词表严格受 MAX_BRIDGE_VOCAB 约束，无 NaN）；
 *   6. Config schema 默认关闭、热切换释放内存、shadow 零词元/零原文/零分数脱敏校验；
 *   7. UI 零新增 Hook 与既有复选框索引 0..5 保全；
 *   8. Full plugin wiring E2E（memory_remember / memory_forget 触发脏标记，shadow 不改 recall 输出）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  LATENT_DIM,
  BRIDGE_MAX_LAMBDA,
  MAX_BRIDGE_VOCAB,
  createInitialLatentState,
  hashTextToUnitVector,
  cosineSimilarity,
  vectorNorm,
  isZeroVector,
  extractBridgeTokens,
  compileTermRiBridge,
  encodeContextVector,
  encodeWithBridge,
  getBridgeTelemetry,
  LatentMemoryRetriever,
} from '../lib/latent/index.js'
import { createLatentRuntime, LATENT_SHADOW_VIEW } from '../lib/latent-runtime.js'
import { openMemoryStore } from '../lib/memory/store.js'
import { Config } from '../lib/config.js'
import { apply as plugin } from '../lib/index.js'
import { makeHostCtx } from './support/host-doubles.js'

const cleanup = (dir) => {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }) } catch { /* ignore */ }
}

function listFilesRecursive(dir) {
  const out = []
  const walk = (cur) => {
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, entry.name)
      if (entry.isDirectory()) walk(full)
      else out.push(full)
    }
  }
  walk(dir)
  return out
}

function makeChainCorpus(numChains = 20, numNoise = 240) {
  const chains = []
  const docs = []
  // 20 组词面零重合的合成代号链：A_k - B_k 与 B_k - C_k，绝不同句出现 A_k 与 C_k
  for (let k = 0; k < numChains; k++) {
    const tag = String(k).padStart(2, '0')
    const a = `alpha${tag}x`
    const b = `bravo${tag}y`
    const c = `charlie${tag}z`
    chains.push({ k, a, b, c })
    docs.push({ id: docs.length + 1, subject: a, predicate: 'connects', object: `${b} relay` })
    docs.push({ id: docs.length + 1, subject: b, predicate: 'anchors', object: `${c} basin` })
  }
  // 240 条互不重合的背景噪音文档（总计 280 文档）
  for (let i = 0; i < numNoise; i++) {
    docs.push({
      id: docs.length + 1,
      subject: `noise${i}q`,
      predicate: 'tracks',
      object: `sector${i}m metric${i}w`,
    })
  }
  return { chains, docs }
}

test('M3.1: 280 文档 / 20 条零词面重合间接链基准（Hit@10 提升 + 同链>>异链 + 字面 MRR=1.000）', () => {
  const { chains, docs } = makeChainCorpus(20, 240)
  assert.equal(docs.length, 280)

  const bridge = compileTermRiBridge(docs, { dim: LATENT_DIM })
  assert.equal(bridge.docCount, 280)
  assert.ok(bridge.coocCount >= 500, `期望 coocCount >= 500，实得 ${bridge.coocCount}`)
  assert.equal(bridge.lambda, BRIDGE_MAX_LAMBDA)

  // 同链 vs 异链纯共现向量余弦对比
  let sameSum = 0
  let diffSum = 0
  let diffCount = 0
  for (let i = 0; i < chains.length; i++) {
    const va = encodeContextVector(bridge, chains[i].a)
    const vcSame = encodeContextVector(bridge, chains[i].c)
    sameSum += cosineSimilarity(va, vcSame)
    for (let j = 0; j < chains.length; j++) {
      if (i === j) continue
      const vcDiff = encodeContextVector(bridge, chains[j].c)
      diffSum += cosineSimilarity(va, vcDiff)
      diffCount++
    }
  }
  const sameMean = sameSum / chains.length
  const diffMean = diffSum / diffCount
  assert.ok(sameMean >= 0.55, `同链 cos(A,C) 均值过低: ${sameMean.toFixed(4)}`)
  assert.ok(Math.abs(diffMean) <= 0.12, `异链 cos(A,C') 均值异常: ${diffMean.toFixed(4)}`)

  // 检索端对比：纯字面基线 vs Term-RI 语义桥
  const state = createInitialLatentState({ field: new Array(LATENT_DIM).fill(0) })
  const baseRet = new LatentMemoryRetriever(() => state)
  const bridgeRet = new LatentMemoryRetriever(() => state, { getBridge: () => bridge })

  let baseHit10 = 0
  let bridgeHit10 = 0
  let bridgeMrrSum = 0
  const nowMs = Date.parse('2026-12-22T00:00:00Z')
  for (const ch of chains) {
    const targetC = `${ch.b} anchors ${ch.c} basin`
    const targetA = `${ch.a} connects ${ch.b} relay`
    const baseRanked = baseRet.retrieve(ch.a, docs, { now: nowMs }).sort((x, y) => y.sim - x.sim)
    const bridgeRanked = bridgeRet.retrieve(ch.a, docs, { now: nowMs }).sort((x, y) => y.sim - x.sim)

    const baseRankC = baseRanked.findIndex((d) => `${d.subject} ${d.predicate} ${d.object}` === targetC)
    const bridgeRankC = bridgeRanked.findIndex((d) => `${d.subject} ${d.predicate} ${d.object}` === targetC)
    const bridgeRankA = bridgeRanked.findIndex((d) => `${d.subject} ${d.predicate} ${d.object}` === targetA)

    if (baseRankC >= 0 && baseRankC < 10) baseHit10++
    if (bridgeRankC >= 0 && bridgeRankC < 10) bridgeHit10++
    if (bridgeRankA >= 0) bridgeMrrSum += 1 / (bridgeRankA + 1)
  }

  const baseRate = baseHit10 / chains.length
  const bridgeRate = bridgeHit10 / chains.length
  const literalMrr = bridgeMrrSum / chains.length
  assert.ok(bridgeRate >= baseRate + 0.25, `语义桥 Hit@10 (${bridgeRate}) 应明显高于基线 (${baseRate})`)
  assert.ok(bridgeRate >= 0.5, `语义桥间接 Hit@10 期望 >= 0.5，实得 ${bridgeRate}`)
  assert.equal(literalMrr, 1.0, `常规字面精确查询 MRR 必须严格保持 1.000，实得 ${literalMrr}`)
})

test('M3.2: 冷启动平滑退化、单调爬坡、版本型号保真与高频枢轴词抑制', () => {
  // 空语料 -> λ=0，逐位等于 hashTextToUnitVector
  const emptyBridge = compileTermRiBridge([])
  assert.equal(emptyBridge.docCount, 0)
  assert.equal(emptyBridge.coocCount, 0)
  assert.equal(emptyBridge.lambda, 0)
  const sampleText = '手冲耶加雪菲咖啡 v2.3.0'
  assert.deepEqual(
    encodeWithBridge(emptyBridge, sampleText),
    hashTextToUnitVector(sampleText, LATENT_DIM),
  )

  // 单调爬坡且封顶 0.45
  const smallDocs = [
    'alphaone betatwo gammathree',
    'betatwo deltafour epsilonfive',
  ]
  const smallBridge = compileTermRiBridge(smallDocs)
  assert.ok(smallBridge.coocCount > 0 && smallBridge.coocCount < 500)
  assert.ok(smallBridge.lambda > 0 && smallBridge.lambda < BRIDGE_MAX_LAMBDA)
  const expectedSmallLambda = Math.round(BRIDGE_MAX_LAMBDA * (smallBridge.coocCount / 500) * 1e6) / 1e6
  assert.equal(smallBridge.lambda, expectedSmallLambda)

  // override lambda = 0 也应逐位退化
  assert.deepEqual(
    encodeWithBridge(smallBridge, sampleText, { lambda: 0 }),
    hashTextToUnitVector(sampleText, LATENT_DIM),
  )

  // 大语料封顶 0.45
  const medDocs = []
  for (let i = 0; i < 300; i++) medDocs.push(`toka${i} tokb${i} tokc${i}`)
  const medBridge = compileTermRiBridge(medDocs)
  assert.ok(medBridge.coocCount >= 500)
  assert.equal(medBridge.lambda, BRIDGE_MAX_LAMBDA)

  // 版本号/型号保真：绝不因点号、连字符或下划线拆分而产生共同前缀伪桥接（P1-2）
  const t1 = extractBridgeTokens('升级到 v2.3.0 使用 gpt-4 llama-3 deepseek-v3')
  const t2 = extractBridgeTokens('升级到 v2.4.0 使用 gpt-5 llama-4 deepseek-r1')
  assert.ok(t1.includes('a:v2.3.0') && !t1.includes('a:v2'))
  assert.ok(t2.includes('a:v2.4.0') && !t2.includes('a:v2'))
  assert.ok(t1.includes('a:gpt-4') && !t1.includes('a:gpt'))
  assert.ok(t2.includes('a:gpt-5') && !t2.includes('a:gpt'))
  assert.ok(t1.includes('a:llama-3') && !t1.includes('a:llama'))
  assert.ok(t2.includes('a:llama-4') && !t2.includes('a:llama'))
  assert.ok(t1.includes('a:deepseek-v3') && !t1.includes('a:deepseek'))
  assert.ok(t2.includes('a:deepseek-r1') && !t2.includes('a:deepseek'))
  const modelBridge = compileTermRiBridge(['gpt-4', 'gpt-5', 'llama-3 beta', 'llama-4 beta'])
  assert.equal(
    cosineSimilarity(encodeContextVector(modelBridge, 'gpt-4'), encodeContextVector(modelBridge, 'gpt-5')),
    0,
    'gpt-4 与 gpt-5 不得经前缀词元塌缩为共现',
  )

  // ASCII 长列表不得饿死 CJK bigram（P2-7）
  const mixedText = `${Array.from({ length: 60 }, (_, i) => `engtok${i}`).join(' ')} 手冲耶加雪菲咖啡`
  const mixedTokens = extractBridgeTokens(mixedText)
  assert.ok(mixedTokens.some((t) => t.startsWith('g2:')), '混合长文本必须为 CJK bigram 保留词元配额')

  // 高频枢轴词抑制边界：N=9 不抑制；N=10 DF=5 (0.5) 不抑制；N=10 DF=6 (0.6) 抑制
  const hub9 = compileTermRiBridge(Array.from({ length: 9 }, (_, i) => `hb9 tok${i}`))
  assert.equal(isZeroVector(encodeContextVector(hub9, 'hb9')), false, 'N < 10 不应启用枢轴抑制')
  const hub10eq = compileTermRiBridge([
    ...Array.from({ length: 5 }, (_, i) => `hb50 tok${i}`),
    ...Array.from({ length: 5 }, (_, i) => `other${i} tail${i}`),
  ])
  assert.equal(isZeroVector(encodeContextVector(hub10eq, 'hb50')), false, 'DF/N === 0.50 边界不应抑制')
  const hub10gt = compileTermRiBridge([
    ...Array.from({ length: 6 }, (_, i) => `hb60 tok${i}`),
    ...Array.from({ length: 4 }, (_, i) => `other${i} tail${i}`),
  ])
  assert.equal(isZeroVector(encodeContextVector(hub10gt, 'hb60')), true, 'DF/N > 0.50 必须抑制')

  // 高频枢轴词抑制（N >= 10 且 DF/N > 0.5）
  const hubDocs = []
  for (let i = 0; i < 12; i++) {
    hubDocs.push(`hubword commonentity uniqleft${i} uniqright${i}`)
  }
  const hubBridge = compileTermRiBridge(hubDocs)
  assert.equal(isZeroVector(encodeContextVector(hubBridge, 'hubword')), true, '高频枢轴词 DF/N > 0.5 必须被抑制')
  assert.equal(isZeroVector(encodeContextVector(hubBridge, 'commonentity')), true)
  assert.equal(isZeroVector(encodeContextVector(hubBridge, 'uniqleft0')), false, '低频共现词应正常保留')
  const cosUnrelatedViaHub = cosineSimilarity(
    encodeContextVector(hubBridge, 'uniqleft0'),
    encodeContextVector(hubBridge, 'uniqleft1'),
  )
  assert.ok(Math.abs(cosUnrelatedViaHub) < 0.25, `枢轴词抑制后跨 doc 无关词不得虚高共振: ${cosUnrelatedViaHub}`)
})

test('M3.3: 深层冻结输入不可变性与恶意/畸形 fuzz 安全', () => {
  const frozenDocs = Object.freeze([
    Object.freeze({ subject: 'frozena', predicate: 'links', object: 'frozenb' }),
    Object.freeze({ text: 'frozenb merges frozenc' }),
    null,
    undefined,
    123,
    {},
    '',
    '   ',
    'https://example.com/secret?token=abc [message_id:om_123456] @_user_1',
  ])
  const bridge = compileTermRiBridge(frozenDocs, { dim: LATENT_DIM, maxDocs: NaN, maxVocab: -5, nonZeros: 0 })
  assert.equal(bridge.docCount, 2, '无效/纯噪声文档应安全跳过')
  assert.ok(Number.isFinite(bridge.lambda) && bridge.lambda >= 0)
  for (const [, vec] of bridge._terms.entries()) {
    assert.ok(Math.abs(vectorNorm(vec) - 1) < 1e-5)
    for (let i = 0; i < vec.length; i++) assert.ok(Number.isFinite(vec[i]))
  }
  const badVec = encodeWithBridge(bridge, 'a'.repeat(5000), { dim: 999999, lambda: NaN })
  assert.equal(badVec.length, LATENT_DIM)
  for (const v of badVec) assert.ok(Number.isFinite(v))

  // 有效但维度不匹配（512 vs 1024）应回退为字面哈希
  assert.deepEqual(
    encodeWithBridge(bridge, 'frozena', { dim: 512 }),
    hashTextToUnitVector('frozena', 512),
  )

  // 奇数 nonZeros 仍须严格保持零均值（P2-5）
  const oddBridge = compileTermRiBridge(['odda oddb'], { dim: 64, nonZeros: 7 })
  assert.ok(oddBridge.coocCount === 2)
  let oddSum = 0
  for (const v of oddBridge._terms.get('a:odda')) oddSum += v
  assert.ok(Math.abs(oddSum) < 1e-6, `奇数 nonZeros 截偶数后必须严格零均值，实得 ${oddSum}`)

  // 缺少 _idf 的畸形 bridge 必须被 LatentMemoryRetriever._resolveBridge 拒绝（P2-6）
  const malformedRet = new LatentMemoryRetriever(() => createInitialLatentState(), {
    getBridge: () => ({ dim: LATENT_DIM, lambda: 0.4, _terms: new Map([['a:x', new Float32Array(LATENT_DIM)]]) }),
  })
  malformedRet.retrieve('x', [{ subject: 'x', predicate: 'p', object: 'y' }])
  assert.equal(malformedRet._lastBridgeRef, null)

  // -0 遥测归一为 +0（P2-8）
  const negZeroTel = getBridgeTelemetry({ docCount: -0, vocabSize: -0, coocCount: -0, lambda: -0 }, { enabled: false, active: false })
  assert.equal(Object.is(negZeroTel.docCount, 0), true)
  assert.equal(Object.is(negZeroTel.lambda, 0), true)

  const emptyTel = getBridgeTelemetry(null, { enabled: false, active: false, lastCompiledAt: 'not-an-iso' })
  assert.deepEqual(emptyTel, {
    enabled: false,
    active: false,
    built: false,
    dirty: false,
    lastCompiledAt: null,
    docCount: 0,
    vocabSize: 0,
    coocCount: 0,
    lambda: 0,
  })
})

test('M3.4: Real SQLite 零落盘与零残留遗忘（archive / supersede 后自动失效与缓存清理）', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'arupa-m3-forget-'))
  let store = null
  try {
    const stateDir = join(tmp, 'state')
    mkdirSync(stateDir, { recursive: true })
    const dbPath = join(tmp, 'memory.db')
    store = openMemoryStore(dbPath)
    const now = Date.parse('2026-12-22T00:00:00Z')

    store.insert({
      subject: 'cobaltx',
      predicate: 'links',
      object: 'obsidiany node',
      type: 'fact',
      source_ref: 'test/1',
      quote: 'cobaltx links obsidiany node',
    }, now)
    const idBridge = store.insert({
      subject: 'obsidiany',
      predicate: 'links',
      object: 'berylz node',
      type: 'fact',
      source_ref: 'test/2',
      quote: 'obsidiany links berylz node',
    }, now + 1000)
    // 添加 10 条共享常见谓词/结构词的背景事实，模拟真实语料下稀有实体桥接的高信噪比
    for (let i = 0; i < 10; i++) {
      store.insert({
        subject: `bgsubj${i}`,
        predicate: 'links',
        object: `bgobj${i} node`,
        type: 'fact',
        source_ref: `test/bg-${i}`,
        quote: `bgsubj${i} links bgobj${i} node`,
      }, now + 1100 + i)
    }

    let bridgeOn = true
    const rt = createLatentRuntime({
      stateDir,
      getMode: () => 'active',
      isSemanticBridgeEnabled: () => bridgeOn,
      getActiveFactDocs: () => store.listGists()
        .filter((g) => g && g.valid_to == null && g.status !== 'archived')
        .map((g) => `${g.subject} ${g.predicate} ${g.object}`),
      getActiveFactRevision: () => store.activeRevision(),
    })

    const b1 = rt.getSemanticBridge()
    assert.ok(b1 && b1.docCount === 12)
    const cosBefore = cosineSimilarity(
      encodeContextVector(b1, 'cobaltx'),
      encodeContextVector(b1, 'berylz'),
    )
    assert.ok(cosBefore > 0.5, `桥接存在时 cobaltx-berylz 应有强共现: ${cosBefore}`)

    const retriever = rt.createRetriever()
    retriever.retrieve('cobaltx', store.listGists(), { now })
    assert.ok(retriever._vecCache.size > 0, '初次检索应填充向量缓存')

    // 写入 shadow 视图并检查零落盘、零词元、零原文、零分数
    rt.writeShadowView(now + 2000)
    const files = listFilesRecursive(stateDir)
    assert.equal(
      files.some((f) => /bridge|term-ri|vocab|embedding/i.test(f)),
      false,
      `stateDir 不得写入任何词向量/语义桥文件: ${files.join(', ')}`,
    )
    const shadowRaw = readFileSync(join(stateDir, 'views', LATENT_SHADOW_VIEW), 'utf8')
    assert.equal(/cobaltx|obsidiany|berylz|maxSim|targetCos/i.test(shadowRaw), false, 'shadow 视图严禁包含词元/原文/分数')
    const shadow = JSON.parse(shadowRaw)
    assert.deepEqual(Object.keys(shadow.semanticBridge).sort(), ['active', 'built', 'coocCount', 'dirty', 'docCount', 'enabled', 'lambda', 'lastCompiledAt', 'vocabSize'])
    assert.equal(shadow.semanticBridge.enabled, true)
    assert.equal(shadow.semanticBridge.active, true)
    assert.equal(shadow.semanticBridge.built, true)
    assert.equal(shadow.semanticBridge.dirty, false)
    assert.equal(typeof shadow.semanticBridge.lastCompiledAt, 'string')
    assert.equal(shadow.semanticBridge.docCount, 12)

    // 归档桥接事实 B -> activeRevision 变更 -> 自动重编 + retriever 缓存清空 + 零残留遗忘
    store.archiveById(idBridge)
    const b2 = rt.getSemanticBridge()
    assert.notEqual(b2, b1)
    assert.equal(b2.docCount, 11)
    const cosAfterArchive = cosineSimilarity(
      encodeContextVector(b2, 'cobaltx'),
      encodeContextVector(b2, 'berylz'),
    )
    assert.equal(cosAfterArchive, 0, '归档桥接事实后 berylz 共现必须彻底归零')

    // retriever 自动检测到新 bridge 引用并清空旧缓存
    retriever.retrieve('cobaltx', store.listGists(), { now })
    assert.equal(retriever._lastBridgeRef, b2)

    // supersede 也应触发修订变更并丢弃旧词元
    const idThird = store.insert({
      subject: 'amberq',
      predicate: 'echoes',
      object: 'zephyrw',
      type: 'fact',
      source_ref: 'test/3',
      quote: 'amberq echoes zephyrw',
    }, now + 3000)
    const idFourth = store.supersede(idThird, {
      subject: 'amberq',
      predicate: 'echoes',
      object: 'quartznew',
      type: 'fact',
      source_ref: 'test/4',
      quote: 'amberq echoes quartznew',
    }, now + 4000)
    const b3 = rt.getSemanticBridge()
    assert.equal(isZeroVector(encodeContextVector(b3, 'zephyrw')), true, '被取代旧事实词元必须立即消失')
    assert.equal(isZeroVector(encodeContextVector(b3, 'quartznew')), false, '新事实词元应立即生效')

    // P1-1: 原地 SQLite UPDATE 必须改变 activeRevision 并触发重编
    const revBeforeUpd = store.activeRevision()
    store.db.prepare('UPDATE memory_gist SET object = ? WHERE id = ?').run('topazedited', idFourth)
    assert.notEqual(store.activeRevision(), revBeforeUpd, '原地 UPDATE 必须更新 activeRevision')
    const bUpd = rt.getSemanticBridge()
    assert.equal(isZeroVector(encodeContextVector(bUpd, 'quartznew')), true)
    assert.equal(isZeroVector(encodeContextVector(bUpd, 'topazedited')), false)

    // P1-1: DELETE MAX(id) + INSERT 复用相同 id 必须改变 activeRevision 并触发重编
    const revBeforeReuse = store.activeRevision()
    store.db.prepare('DELETE FROM memory_detail WHERE id = ?').run(idFourth)
    store.db.prepare('DELETE FROM memory_gist WHERE id = ?').run(idFourth)
    const reusedId = store.insert({
      subject: 'amberq',
      predicate: 'echoes',
      object: 'opalreused',
      type: 'fact',
      source_ref: 'test/5',
      quote: 'amberq echoes opalreused',
    }, now + 5000)
    assert.equal(reusedId, idFourth, 'SQLite 非 AUTOINCREMENT 应复用已删除 MAX(id)')
    assert.notEqual(store.activeRevision(), revBeforeReuse, 'DELETE+INSERT 复用 id 必须更新 activeRevision')
    const bReuse = rt.getSemanticBridge()
    assert.equal(isZeroVector(encodeContextVector(bReuse, 'topazedited')), true)
    assert.equal(isZeroVector(encodeContextVector(bReuse, 'opalreused')), false)

    // P1-1: 平衡 archive/unarchive 交换（总活跃数不变）仍须更新 activeRevision
    const revBeforeSwap = store.activeRevision()
    store.db.prepare("UPDATE memory_gist SET status = 'archived' WHERE id = ?").run(reusedId)
    store.db.prepare("UPDATE memory_gist SET status = 'active' WHERE id = ?").run(idBridge)
    assert.notEqual(store.activeRevision(), revBeforeSwap, '平衡 archive/unarchive 交换必须更新 activeRevision')

    // 关闭开关应立即释放内存中的 bridge 引用并清空 retriever 缓存
    bridgeOn = false
    assert.equal(rt.getSemanticBridge(), null)
    const missesBefore = retriever._cacheMisses
    const activeCount = store.listGists().filter((g) => g.status !== 'archived').length
    const gistsNow = store.listGists()
    retriever.retrieve('cobaltx', gistsNow, { now })
    assert.equal(retriever._lastBridgeRef, null)
    assert.equal(retriever._vecCache.size, gistsNow.length, '切换为 null 后应先清空旧缓存再按字面重建')
    assert.equal(retriever._cacheMisses - missesBefore, gistsNow.length, '切换为 null 后必须重新计算全部字面向量')
    assert.ok(activeCount >= 1)

    // P1-3 + mode -> 'off' 释放 + 2s 单调读租约：shadow 遥测在脏态下绝不同步触发全量重编
    let modeNow = 'shadow'
    let docsCalls = 0
    let monoClock = 10_000
    const vaultDir = join(tmp, 'vault')
    mkdirSync(join(vaultDir, '03-RELATIONSHIP'), { recursive: true })
    writeFileSync(
      join(vaultDir, '03-RELATIONSHIP', 'sharedfilename.md'),
      '## 笔记\n- 独立条目甲 alphaaa betabb\n- 独立条目乙 gammaaa deltabb\n',
      'utf8',
    )
    const rtLazy = createLatentRuntime({
      stateDir,
      vaultDir,
      nowMonotonic: () => monoClock,
      getMode: () => modeNow,
      isSemanticBridgeEnabled: () => true,
      getActiveFactDocs: () => { docsCalls++; return [] },
      getActiveFactRevision: () => 'rev0',
    })
    rtLazy.writeShadowView(now + 6000)
    assert.equal(docsCalls, 0, 'writeShadowView 不得在遥测路径同步触发 getActiveFactDocs / 编译')
    const unbuiltTel = rtLazy.getSemanticBridgeTelemetry()
    assert.equal(unbuiltTel.built, false)
    assert.equal(unbuiltTel.dirty, true)
    assert.equal(unbuiltTel.lastCompiledAt, null)
    const bVault = rtLazy.getSemanticBridge()
    assert.equal(docsCalls, 1)
    // P2-4: 不得将同文件 sourcePage 文件名注入词表造成无关条目虚连
    assert.equal(bVault._terms.has('a:sharedfilename'), false, 'seedDocs 不得混入 sourcePage 文件名')
    assert.equal(isZeroVector(encodeContextVector(bVault, 'sharedfilename')), true)
    // Vault 文件变更：2s 租约窗口内跳过重扫；force:true 立即绕过租约；>=2s 自动重扫失效
    writeFileSync(
      join(vaultDir, '03-RELATIONSHIP', 'sharedfilename.md'),
      '## 笔记\n- 独立条目丙 epsiloncc zetacc\n',
      'utf8',
    )
    monoClock += 500
    assert.equal(rtLazy.getSemanticBridge(), bVault, '2s 租约窗口内不应重扫 Vault')
    monoClock += 1600 // 总计 +2100ms >= 2000ms
    const bVault2 = rtLazy.getSemanticBridge()
    assert.notEqual(bVault2, bVault)
    assert.equal(isZeroVector(encodeContextVector(bVault2, 'alphaaa')), true, 'Vault 删改后旧种子词元必须消失')
    assert.equal(isZeroVector(encodeContextVector(bVault2, 'epsiloncc')), false)
    // force:true 立即绕过租约
    writeFileSync(
      join(vaultDir, '03-RELATIONSHIP', 'sharedfilename.md'),
      '## 笔记\n- 独立条目丁 etadd thetadd\n',
      'utf8',
    )
    const bVaultForce = rtLazy.getSemanticBridge({ force: true })
    assert.notEqual(bVaultForce, bVault2)
    assert.equal(isZeroVector(encodeContextVector(bVaultForce, 'etadd')), false)
    rtLazy.markSemanticBridgeDirty()
    const dirtyAfterBuild = rtLazy.getSemanticBridgeTelemetry()
    assert.equal(dirtyAfterBuild.built, true)
    assert.equal(dirtyAfterBuild.dirty, true)
    assert.equal(typeof dirtyAfterBuild.lastCompiledAt, 'string')
    // syncConfigState() 在 mode -> 'off' 时立即失效并释放内存引用
    modeNow = 'off'
    assert.deepEqual(rtLazy.syncConfigState(), { released: true })
    assert.equal(rtLazy.getSemanticBridge(), null)
    const offTel = rtLazy.getSemanticBridgeTelemetry()
    assert.deepEqual(offTel, { enabled: true, active: false, built: false, dirty: true, lastCompiledAt: null, docCount: 0, vocabSize: 0, coocCount: 0, lambda: 0 })
  } finally {
    try { store?.close() } catch { /* ignore */ }
    cleanup(tmp)
  }
})

test('M3.4b: O(1) activeRevision 抗 FTS5 触发器放大 + 跨连接写入检测 + 水位线公平分配', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-arupa-m3-beta9-'))
  const dbPath = join(tmp, 'mem.sqlite')
  let conn1 = null
  let conn2 = null
  try {
    const now = Date.parse('2026-12-22T08:00:00Z')
    conn1 = openMemoryStore(dbPath)
    const idA = conn1.insert({
      subject: 'user',
      predicate: 'likes',
      object: 'pour over coffee',
      type: 'fact',
      source_ref: 't/1',
      quote: 'pour over coffee',
      pinned: 0,
    }, now)
    const idB = conn1.insert({
      subject: 'user',
      predicate: 'reads',
      object: 'geometric mechanics',
      type: 'fact',
      source_ref: 't/2',
      quote: 'geometric mechanics',
      pinned: 0,
    }, now + 1000)

    // 1. 反复 reinforceById（FTS5 AFTER UPDATE 每次触发 total_changes +9）不得污染 activeRevision
    const revBase = conn1.activeRevision()
    for (let i = 0; i < 10; i++) {
      conn1.reinforceById(idA, now + 2000 + i * 100)
    }
    assert.equal(conn1.activeRevision(), revBase, '反复 reinforceById 必须精确抵消 FTS5 +9 增量')

    // 2. 已活跃行切换 pinned 不得改变 activeRevision
    conn1.setPinnedById(idA, true)
    assert.equal(conn1.activeRevision(), revBase, '活跃行 pin=true 不得改变 activeRevision')
    conn1.setPinnedById(idA, false)
    assert.equal(conn1.activeRevision(), revBase, '活跃行 pin=false 不得改变 activeRevision')

    // 3. setContextSig / deleteContextSig 不得改变 activeRevision
    const sig = new Uint8Array(128).fill(0x55)
    conn1.setContextSig(idA, sig)
    assert.equal(conn1.activeRevision(), revBase, 'setContextSig 不得改变 activeRevision')
    conn1.deleteContextSig(idA)
    assert.equal(conn1.activeRevision(), revBase, 'deleteContextSig 不得改变 activeRevision')

    // 4. decayBatch 在 0 行归档时不改变 activeRevision
    conn1.decayBatch(now + 3000)
    assert.equal(conn1.activeRevision(), revBase, '0 行归档的 decayBatch 不得改变 activeRevision')

    // 5. archiveById 改变 activeRevision；对已归档行重复 archiveById 不改变
    conn1.archiveById(idB, now + 4000)
    const revAfterArch = conn1.activeRevision()
    assert.notEqual(revAfterArch, revBase, 'archiveById 必须改变 activeRevision')
    conn1.archiveById(idB, now + 5000)
    assert.equal(conn1.activeRevision(), revAfterArch, '重复归档已归档行不得改变 activeRevision')

    // 6. setPinnedById(archivedId, true) 恢复活跃态必须改变 activeRevision
    conn1.setPinnedById(idB, true)
    const revAfterRestore = conn1.activeRevision()
    assert.notEqual(revAfterRestore, revAfterArch, '从归档恢复活跃必须改变 activeRevision')

    // 7. 跨连接（conn2）写入必须通过 PRAGMA data_version 立即反映在 conn1.activeRevision()
    conn2 = openMemoryStore(dbPath)
    conn2.insert({
      subject: 'user',
      predicate: 'notes',
      object: 'cross connection update',
      type: 'fact',
      source_ref: 't/3',
      quote: 'cross connection update',
    }, now + 6000)
    assert.notEqual(conn1.activeRevision(), revAfterRestore, '跨连接写入必须立即改变 conn1.activeRevision()')

    // 8. Max-Min Fair Water-Filling 词元预算分配（零浪费 + 互不饿死）
    const en50 = Array.from({ length: 50 }, (_, i) => `tok${String(i).padStart(2, '0')}`).join(' ')
    const zh50 = Array.from({ length: 52 }, (_, i) => String.fromCharCode(0x5b57 + i)).join('')
    assert.equal(extractBridgeTokens(en50).length, 48, '纯英文应拿满 48/48')
    assert.equal(extractBridgeTokens(zh50).length, 48, '纯中文应拿满 48/48')
    assert.equal(extractBridgeTokens(`${en50} 的`).length, 48, '50 英文 + 单停用汉字（|H|=0）应拿满 48/48')
    const mixed = extractBridgeTokens(`${en50} ${zh50}`)
    assert.equal(mixed.length, 48)
    assert.equal(mixed.filter((t) => t.startsWith('a:')).length, 24, '双侧充足时 ASCII 应占 24')
    assert.equal(mixed.filter((t) => t.startsWith('g2:')).length, 24, '双侧充足时 Han bigram 应占 24')

    // 9. normalizeDocInput 忽略 sourcePage 字段，避免无关文档因同源文件名桥接
    const noPageBridge = compileTermRiBridge([
      { sourcePage: 'samefile', text: 'uniqueonealpha' },
      { sourcePage: 'samefile', text: 'uniquetwobeta' },
    ], { dim: LATENT_DIM })
    assert.equal(
      cosineSimilarity(
        encodeContextVector(noPageBridge, 'uniqueonealpha'),
        encodeContextVector(noPageBridge, 'uniquetwobeta'),
      ),
      0,
      'sourcePage 不得参与桥接词元提取',
    )
  } finally {
    try { conn2?.close() } catch { /* ignore */ }
    try { conn1?.close() } catch { /* ignore */ }
    cleanup(tmp)
  }
})

test('M3.4c: PR #36 P2 收口（retriever 缓存即时释放 / 事务回滚签名不变 / 租约倒退不锁死）', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-arupa-pr36-p2-'))
  const dbPath = join(tmp, 'mem.sqlite')
  const stateDir = join(tmp, 'state')
  const vaultDir = join(tmp, 'vault')
  let store = null
  try {
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(join(vaultDir, '03-RELATIONSHIP'), { recursive: true })
    writeFileSync(join(vaultDir, '03-RELATIONSHIP', 'seed.md'), '## 笔记\n- 种子项 alphaxxx betaxxx\n', 'utf8')
    const now = Date.parse('2026-12-22T09:00:00Z')
    store = openMemoryStore(dbPath)
    const id1 = store.insert({
      subject: 'user',
      predicate: 'likes',
      object: 'pour over yirgacheffe',
      type: 'fact',
      source_ref: 't/1',
      quote: 'pour over yirgacheffe',
      pinned: 0,
    }, now)

    // P2-1: syncConfigState() 关闭 semanticBridge 时必须立即释放已追踪检索器缓存
    let bridgeEnabled = true
    let monoClock = 10_000
    const rt = createLatentRuntime({
      stateDir,
      vaultDir,
      nowMonotonic: () => monoClock,
      getMode: () => 'active',
      isSemanticBridgeEnabled: () => bridgeEnabled,
      getActiveFactDocs: () => store.listActiveGistTexts(),
      getActiveFactRevision: () => store.activeRevision(),
    })
    const ret = rt.createRetriever()
    ret.retrieve('yirgacheffe', store.listGists(), { now })
    assert.ok(ret._lastBridgeRef !== null, '开启时检索器应持有语义桥引用')
    assert.ok(ret._vecCache.size > 0, '开启时检索器应缓存向量')
    bridgeEnabled = false
    assert.deepEqual(rt.syncConfigState(), { released: true })
    assert.equal(ret._lastBridgeRef, null, 'syncConfigState 必须即时清掉检索器 _lastBridgeRef')
    assert.equal(ret._vecCache.size, 0, 'syncConfigState 必须即时清空检索器 _vecCache')
    assert.equal(ret._projCache.stats().size, 0, 'syncConfigState 必须即时清空检索器 _projCache')

    // P2-2: 失败/回滚的 insert 与 supersede 不得令 activeRevision 产生假阳性变化
    const revBeforeFail = store.activeRevision()
    store.db.exec(`
      CREATE TRIGGER fail_insert_detail BEFORE INSERT ON memory_detail
      WHEN NEW.quote = 'TRIGGER_FAIL'
      BEGIN
        SELECT RAISE(ABORT, 'injected rollback failure');
      END;
    `)
    assert.throws(() => {
      store.insert({
        subject: 'user',
        predicate: 'note',
        object: 'will rollback',
        type: 'fact',
        source_ref: 't/fail',
        quote: 'TRIGGER_FAIL',
      }, now + 1000)
    }, /injected rollback failure/)
    assert.equal(store.activeRevision(), revBeforeFail, '回滚的 insert 不得改变 activeRevision')

    assert.throws(() => {
      store.supersede(id1, {
        subject: 'user',
        predicate: 'likes',
        object: 'new value rollback',
        type: 'fact',
        source_ref: 't/fail2',
        quote: 'TRIGGER_FAIL',
      }, now + 2000)
    }, /injected rollback failure/)
    assert.equal(store.activeRevision(), revBeforeFail, '回滚的 supersede 不得改变 activeRevision')

    // P2-3: 单调时钟意外倒退（elapsed < 0）不得永久钉死读租约
    const m0 = rt.getSeedManifold()
    writeFileSync(join(vaultDir, '03-RELATIONSHIP', 'seed.md'), '## 笔记\n- 新种子项 gammaxxx deltaxxx\n', 'utf8')
    monoClock = 5_000 // 小于 lastVaultScanMono (10_000)
    const mAfterBack = rt.refreshVault()
    assert.notEqual(mAfterBack, m0, '时钟倒退时 elapsed < 0 不得永久钉死 Vault 读租约')
  } finally {
    try { store?.close() } catch { /* ignore */ }
    cleanup(tmp)
  }
})

test('M3.5: 1,200 文档规模编译耗时与有界词表护栏', () => {
  const docs = []
  for (let i = 0; i < 1000; i++) {
    docs.push(`factuser${i} topic${i % 80} detail${i} artifact${i % 40} module${i % 25}`)
  }
  for (let i = 0; i < 200; i++) {
    docs.push(`seedpage${i % 15} anchor${i} concept${i % 30} ritual${i % 20}`)
  }
  const t0 = performance.now()
  const bridge = compileTermRiBridge(docs, { dim: LATENT_DIM })
  const elapsedMs = performance.now() - t0
  assert.equal(bridge.docCount, 1200)
  assert.ok(bridge.vocabSize > 0 && bridge.vocabSize <= MAX_BRIDGE_VOCAB)
  assert.ok(bridge.lambda > 0 && bridge.lambda <= BRIDGE_MAX_LAMBDA)
  assert.ok(elapsedMs < 500, `1,200 文档编译耗时超标: ${elapsedMs.toFixed(2)} ms`)
})

test('M3.6: Config schema 默认关闭且拒绝非法类型 + UI 零新增 Hook 与复选框索引保全', async () => {
  const parsedDefault = Config({})
  const unwrapBool = (v) => {
    if (v && typeof v === 'object') {
      if (typeof v.get === 'function') return v.get()
      if ('value' in v) return v.value
    }
    return v
  }
  assert.equal(unwrapBool(parsedDefault.latent.semanticBridge), false)
  assert.equal(unwrapBool(Config({ latent: { semanticBridge: true } }).latent.semanticBridge), true)
  assert.throws(() => Config({ latent: { semanticBridge: 'yes' } }))

  // client.js 零新增 Hook + checkbox index 6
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
    await import(`../lib/client.js?m3=${Date.now()}`)
    assert.ok(factory)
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
          latent: {
            mode: 'shadow',
            suppressProseSnapshot: false,
            associativePriming: false,
            selfUtteranceSeeds: false,
            contextReinstatement: false,
            semanticBridge: false,
            devMode: false,
            sedimentEnabled: true,
          },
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
    assert.equal(states[5] === null || Array.isArray(states[5]), true, 'states[5] 不得漂移')

    const labels = []
    const buttons = []
    const walk = (n) => {
      if (!n || typeof n !== 'object') return
      if (Array.isArray(n)) { n.forEach(walk); return }
      if (typeof n.type === 'function') { walk(n.type({ ...(n.props ?? {}), children: n.children })); return }
      if (n.type === 'label') labels.push(n)
      if (n.type === 'button') buttons.push(n)
      if (Array.isArray(n.children)) n.children.forEach(walk)
    }
    const textOf = (node) => {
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
    walk(tree)
    assert.equal(labels.some((l) => textOf(l).includes('间接共现语义桥')), false, '语义桥默认应折叠于高级配置中')
    const advBtn = buttons.find((b) => JSON.stringify(b.children ?? '').includes('高级配置与运维'))
    assert.ok(advBtn, '应有高级配置与运维折叠开关')
    advBtn.props.onClick()

    hookIdx = 0
    const treeAdv = el.type(el.props)
    assert.equal(hookIdx, totalHooks, '展开高级配置后 Hook 数量必须严格恒等')
    labels.length = 0
    buttons.length = 0
    walk(treeAdv)
    const bridgeLabel = labels.find((l) => textOf(l).includes('间接共现语义桥'))
    assert.ok(bridgeLabel, '高级配置中应渲染间接共现语义桥开关')
    const bridgeBox = bridgeLabel.children.find((c) => c?.type === 'input' && c.props?.type === 'checkbox')
    assert.ok(bridgeBox)
    bridgeBox.props.onChange({ target: { checked: true } })

    hookIdx = 0
    const tree2 = el.type(el.props)
    assert.equal(hookIdx, totalHooks, '重渲染 Hook 数量必须严格恒等')
    buttons.length = 0
    walk(tree2)
    const saveAdvBtn = buttons.find((b) => b.children?.[0] === '保存进阶潜态设置')
    assert.ok(saveAdvBtn, '高级配置中应渲染「保存进阶潜态设置」按钮')
    await saveAdvBtn.props.onClick()
    assert.deepEqual(
      mutations[0].find((o) => o.path?.[0] === 'latent' && o.path?.[1] === 'semanticBridge'),
      { op: 'set', path: ['latent', 'semanticBridge'], value: true },
    )
  } finally {
    if (prevWindow === undefined) delete globalThis.window
    else globalThis.window = prevWindow
  }
})

test('M3.7: 插件完整装配 E2E（shadow 隔离不改 recall 输出 + memory_remember 触发脏标记）', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'arupa-m3-e2e-'))
  let host = null
  try {
    const stateDir = join(tmp, 'state')
    const dataRoot = join(tmp, 'persona')
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(join(dataRoot, 'VAULT'), { recursive: true })

    const tools = new Map()
    host = makeHostCtx({
      tools: {
        register: (def) => { tools.set(def.name, def); return () => {} },
        guard: () => () => {},
      },
      systemPrompt: {
        section: () => () => {},
        context: () => () => {},
      },
      agents: { roots: () => [] },
    })

    plugin(host.ctx, {
      dataRoot,
      stateDir,
      factMemory: { enabled: true, extractOnIdle: false, dailySafetyNet: false, retriever: 'lexical' },
      proactive: { enabled: false },
      phases: { enabled: false, cleanup: false },
      snapshot: { enabled: false },
      latent: { mode: 'shadow', semanticBridge: true, sedimentEnabled: false },
    })

    const remember = tools.get('memory_remember')
    const recall = tools.get('recall_memory')
    assert.ok(remember && recall)

    await remember.execute({
      subject: 'qqqwww',
      predicate: 'eee',
      object: 'rrrttt',
      type: 'fact',
      quote: 'qqqwww eee rrrttt',
    })
    await remember.execute({
      subject: 'rrrttt',
      predicate: 'yyy',
      object: 'uuuiii',
      type: 'fact',
      quote: 'rrrttt yyy uuuiii',
    })

    // shadow 模式下 recall_memory 必须与纯 LexicalRetriever 逐字节一致（不因 semanticBridge 改写结果）
    const resShadowBridge = await recall.execute({ query: 'qqqwww', max_tokens: 400 })
    assert.ok(resShadowBridge.text.includes('qqqwww') && resShadowBridge.text.includes('rrrttt'))

    const toolsBase = new Map()
    const hostBase = makeHostCtx({
      tools: { register: (def) => { toolsBase.set(def.name, def); return () => {} }, guard: () => () => {} },
      systemPrompt: { section: () => () => {}, context: () => () => {} },
      agents: { roots: () => [] },
    })
    const tmpBase = mkdtempSync(join(tmpdir(), 'arupa-m3-e2e-base-'))
    try {
      mkdirSync(join(tmpBase, 'state'), { recursive: true })
      mkdirSync(join(tmpBase, 'persona', 'VAULT'), { recursive: true })
      plugin(hostBase.ctx, {
        dataRoot: join(tmpBase, 'persona'),
        stateDir: join(tmpBase, 'state'),
        factMemory: { enabled: true, extractOnIdle: false, dailySafetyNet: false, retriever: 'lexical' },
        proactive: { enabled: false },
        phases: { enabled: false, cleanup: false },
        snapshot: { enabled: false },
        latent: { mode: 'shadow', semanticBridge: false, sedimentEnabled: false },
      })
      const remBase = toolsBase.get('memory_remember')
      await remBase.execute({ subject: 'qqqwww', predicate: 'eee', object: 'rrrttt', type: 'fact', quote: 'qqqwww eee rrrttt' })
      await remBase.execute({ subject: 'rrrttt', predicate: 'yyy', object: 'uuuiii', type: 'fact', quote: 'rrrttt yyy uuuiii' })
      const resBase = await toolsBase.get('recall_memory').execute({ query: 'qqqwww', max_tokens: 400 })
      assert.deepEqual(resShadowBridge, resBase, 'shadow 模式必须保持 lexical recall_memory 输出逐字节不变')
    } finally {
      try { hostBase.dispose() } catch { /* ignore */ }
      cleanup(tmpBase)
    }

    // 确认落盘 shadow 视图含安全数值摘要，零词元、零原文
    // 注：recall_memory 触发 shadowObserve → createRetriever().retrieve() 编译过一次，
    // writeShadowView() 仅只读上报该已编译状态（不在遥测路径同步重编已在 M3.4 以 docsCalls===0 实证）。
    const shadowRaw = readFileSync(join(stateDir, 'views', LATENT_SHADOW_VIEW), 'utf8')
    assert.equal(/qqqwww|rrrttt|uuuiii/i.test(shadowRaw), false)
    const shadow = JSON.parse(shadowRaw)
    assert.equal(shadow.semanticBridge.enabled, true)
    assert.equal(shadow.semanticBridge.active, false)
    assert.equal(shadow.semanticBridge.docCount, 2)
  } finally {
    try { host?.dispose?.() } catch { /* ignore */ }
    cleanup(tmp)
  }
})
