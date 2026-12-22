import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import {
  LATENT_DIM,
  CONTEXT_SIG_BYTES,
  REINSTATEMENT_MIN_SIM,
  REINSTATEMENT_MAX_RAD,
  hashTextToUnitVector,
  cosineSimilarity,
  vectorNorm,
  quantizeField1Bit,
  dequantizeField1Bit,
  hammingCosine1Bit,
  computeReinstatementStep,
  createInitialTopologyState,
  markTopologyAssistantIdle,
  markTopologyProactiveSent,
  stepTopologyOnUserTurn,
} from '../lib/latent/index.js'
import { buildReinstatementIdf, computeFactReinstatementSim } from '../lib/memory/index.js'
import { openMemoryStore, SCHEMA_VERSION } from '../lib/memory/store.js'
import { upsertMemories } from '../lib/memory/upsert.js'
import { mountFactMemoryTools } from '../lib/memory/tools.js'
import { mountStashTool } from '../lib/proactive/gather.js'
import { createLatentRuntime, LATENT_STATE_FILE, LATENT_SHADOW_VIEW } from '../lib/latent-runtime.js'
import { computeElapsedNhppDtHours } from '../lib/proactive/index.js'
import { Config } from '../lib/config.js'

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomGaussianUnit(rng, dim = LATENT_DIM) {
  const arr = new Array(dim)
  let sumSq = 0
  for (let i = 0; i < dim; i++) {
    const u1 = Math.max(1e-12, rng())
    const u2 = rng()
    const g = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
    arr[i] = g
    sumSq += g * g
  }
  const inv = 1 / Math.sqrt(sumSq)
  for (let i = 0; i < dim; i++) arr[i] *= inv
  return arr
}

test('reinstatement: 128B 1-bit 量化重建余弦符合 sqrt(2/π) 理论值且汉明余弦一致', () => {
  const rng = mulberry32(2302)
  let sumCos = 0
  const trials = 120
  for (let t = 0; t < trials; t++) {
    const u = randomGaussianUnit(rng)
    const sig = quantizeField1Bit(u)
    assert.ok(sig instanceof Uint8Array)
    assert.equal(sig.byteLength, CONTEXT_SIG_BYTES)
    const uHat = dequantizeField1Bit(sig)
    assert.equal(uHat.length, LATENT_DIM)
    assert.ok(Math.abs(vectorNorm(uHat) - 1) < 1e-9)
    sumCos += cosineSimilarity(u, uHat)
  }
  const meanCos = sumCos / trials
  assert.ok(meanCos > 0.77 && meanCos < 0.83, `1-bit 重建余弦应逼近 0.7979: mean=${meanCos}`)

  // 汉明余弦与反量化向量余弦完全等价
  const a = quantizeField1Bit(hashTextToUnitVector('海边吹风的周末'))
  const b = quantizeField1Bit(hashTextToUnitVector('深夜写代码调试'))
  const hCos = hammingCosine1Bit(a, b)
  const vCos = cosineSimilarity(dequantizeField1Bit(a), dequantizeField1Bit(b))
  assert.ok(Math.abs(hCos - vCos) < 1e-5, `hammingCosine=${hCos} vs vecCos=${vCos}`)

  // 零向量与非法输入安全返回 null
  assert.equal(quantizeField1Bit(new Array(LATENT_DIM).fill(0)), null)
  assert.equal(dequantizeField1Bit(new Uint8Array(64)), null)
  assert.equal(hammingCosine1Bit(a, new Uint8Array(10)), null)
})

test('reinstatement: computeReinstatementStep 严守 sim/龄期/冷却/角度界与不可变性', () => {
  const nowMs = Date.parse('2026-12-21T12:00:00Z')
  const oldIso = new Date(nowMs - 72 * 3_600_000).toISOString()
  const youngIso = new Date(nowMs - 12 * 3_600_000).toISOString()
  const futureIso = new Date(nowMs + 3_600_000).toISOString()

  const uNow = hashTextToUnitVector('今天讨论算法架构与测试覆盖')
  const uNowCopy = [...uNow]
  const uOld = hashTextToUnitVector('去年夏天一起在海边看流星雨')
  const sigOld = quantizeField1Bit(uOld)

  // sim 不足、龄期不足、未来时间戳、损坏指纹均不得触发
  const blocked = computeReinstatementStep(uNow, [
    { id: 1, sim: 0.40, created_at: oldIso, ctxSig: sigOld },
    { id: 2, sim: 0.90, created_at: youngIso, ctxSig: sigOld },
    { id: 3, sim: 0.90, created_at: futureIso, ctxSig: sigOld },
    { id: 4, sim: 0.90, created_at: oldIso, ctxSig: new Uint8Array(16) },
  ], { nowMs, turnCount: 10 })
  assert.equal(blocked.applied, false)
  assert.deepEqual(blocked.triggeredIds, [])

  // 满足全部门限 → 有界回弹 ≤ 0.12 rad，且不突变输入向量
  const applied = computeReinstatementStep(uNow, [
    { id: 7, sim: 0.72, created_at: oldIso, ctxSig: sigOld },
  ], { nowMs, turnCount: 10 })
  assert.equal(applied.applied, true)
  assert.deepEqual(applied.triggeredIds, [7])
  assert.ok(applied.angularShiftRad > 0 && applied.angularShiftRad <= REINSTATEMENT_MAX_RAD + 1e-6)
  assert.ok(cosineSimilarity(applied.nextField, uOld) > cosineSimilarity(uNow, uOld))
  assert.deepEqual(uNow, uNowCopy)

  // 2 轮冷却期内不重复触发；超过 2 轮后恢复触发
  const cd = new Map([[7, 9]])
  const cooled = computeReinstatementStep(uNow, [
    { id: 7, sim: 0.72, created_at: oldIso, ctxSig: sigOld },
  ], { nowMs, turnCount: 11, cooldownMap: cd })
  assert.equal(cooled.applied, false)
  const readyAgain = computeReinstatementStep(uNow, [
    { id: 7, sim: 0.72, created_at: oldIso, ctxSig: sigOld },
  ], { nowMs, turnCount: 12, cooldownMap: cd })
  assert.equal(readyAgain.applied, true)

  // L3 审计 P2 回归：严格有限数值校验（null/true 不得绕过门限）、重复 id 去重、零角度不报 applied、非法 dim 与非 Uint8Array 拒收
  const strictCheck = computeReinstatementStep(uNow, [
    { id: 8, sim: 0.40, created_at: oldIso, ctxSig: sigOld },
    { id: 9, sim: true, created_at: oldIso, ctxSig: sigOld },
  ], { nowMs, turnCount: 10, minSim: null, minAgeHours: null })
  assert.equal(strictCheck.applied, false)

  const zeroRad = computeReinstatementStep(uNow, [
    { id: 7, sim: 0.80, created_at: oldIso, ctxSig: sigOld },
  ], { nowMs, turnCount: 10, maxRad: 0 })
  assert.equal(zeroRad.applied, false)
  assert.equal(zeroRad.angularShiftRad, 0)

  const dupStep = computeReinstatementStep(uNow, [
    { id: 7, sim: 0.80, created_at: oldIso, ctxSig: sigOld },
    { id: 7, sim: 0.80, created_at: oldIso, ctxSig: sigOld },
  ], { nowMs, turnCount: 10 })
  assert.deepEqual(dupStep.triggeredIds, [7])

  assert.equal(dequantizeField1Bit(sigOld, 0), null)
  assert.equal(dequantizeField1Bit(new Float32Array(32)), null)
  assert.equal(hammingCosine1Bit(sigOld, sigOld, -8), null)
})

test('sqlite schema v4: memory_context 建表、约束、级联删除、v3 迁移与只读旧库安全降级', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arupa-v23-m2-db-'))
  try {
    const dbPath = join(dir, 'memory.sqlite')
    const store = openMemoryStore(dbPath)
    assert.equal(SCHEMA_VERSION, 4)
    assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 4)

    const sig = quantizeField1Bit(hashTextToUnitVector('海风与灯塔'))
    const id = store.insert({
      subject: '用户', predicate: '喜好', object: '海边散步',
      type: 'preference', source_ref: 'session/t1', quote: '我喜欢海边散步',
      ctx_sig: sig,
    })
    assert.deepEqual(store.getContextSig(id), sig)
    const batch = store.getContextSigs([id, id, 99999, -1])
    assert.equal(batch.size, 1)
    assert.deepEqual(batch.get(id), sig)

    // 非 128B 指纹与非 Uint8Array / SQL 128 字符 TEXT 在应用层与 SQL CHECK 层均拒收
    assert.throws(() => store.insert({
      subject: '用户', predicate: '测试', object: '坏指纹',
      type: 'fact', source_ref: 'session/t1', quote: 'bad',
      ctx_sig: new Uint8Array(64),
    }))
    assert.throws(() => store.setContextSig(id, new Uint8Array(32)))
    assert.throws(() => store.setContextSig(id, new Float32Array(32)))
    assert.throws(
      () => store.db.prepare('INSERT OR REPLACE INTO memory_context (id, ctx_sig) VALUES (?, ?)').run(id, 'a'.repeat(128)),
      /CHECK/i,
    )

    // 删除 memory_gist 级联清除 memory_context（零孤儿残留）
    store.db.prepare('DELETE FROM memory_gist WHERE id = ?').run(id)
    assert.equal(store.getContextSig(id), null)
    assert.equal(store.db.prepare('SELECT count(*) c FROM memory_context').get().c, 0)
    store.close()

    // 构造未迁移的 v3 旧库：readonly 打开绝不抛错且优雅降级
    const v3Path = join(dir, 'v3.sqlite')
    const raw = new DatabaseSync(v3Path)
    raw.exec(`
      CREATE TABLE memory_gist (
        id INTEGER PRIMARY KEY, subject TEXT NOT NULL, predicate TEXT NOT NULL, object TEXT NOT NULL,
        type TEXT NOT NULL, importance REAL DEFAULT 0.5, stability REAL NOT NULL,
        recall_count INTEGER DEFAULT 0, last_recalled TEXT, pinned INTEGER DEFAULT 0,
        status TEXT DEFAULT 'active', forget_stage INTEGER DEFAULT 0, forget_since TEXT,
        valid_to TEXT, due_at TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE memory_detail (
        id INTEGER PRIMARY KEY, quote TEXT NOT NULL, source_ref TEXT NOT NULL,
        confidence REAL DEFAULT 0.8, valid_from TEXT NOT NULL, superseded_by INTEGER
      );
      CREATE VIEW memory AS
        SELECT g.id, g.subject, g.predicate, g.object, g.type,
               d.source_ref, d.quote, d.confidence, d.valid_from,
               g.valid_to, d.superseded_by, g.importance, g.stability,
               g.recall_count, g.last_recalled, g.pinned, g.forget_stage,
               g.forget_since, g.status, g.created_at, g.due_at
        FROM memory_gist g JOIN memory_detail d ON g.id = d.id;
      CREATE VIRTUAL TABLE memory_fts USING fts5(subject, predicate, object, content='memory_gist', content_rowid='id', tokenize='trigram');
      INSERT INTO memory_gist (id, subject, predicate, object, type, importance, stability, pinned, status, created_at)
        VALUES (1, '用户', '城市', '上海', 'fact', 0.8, 365, 1, 'active', '2026-12-01T00:00:00.000Z');
      INSERT INTO memory_detail (id, quote, source_ref, confidence, valid_from)
        VALUES (1, '我在上海', 'session/v3', 0.9, '2026-12-01T00:00:00.000Z');
      PRAGMA user_version = 3;
    `)
    raw.close()

    const ro = openMemoryStore(v3Path, { readonly: true })
    assert.equal(ro.get(1).object, '上海')
    assert.equal(ro.getContextSig(1), null)
    assert.equal(ro.getContextSigs([1]).size, 0)
    ro.close()

    // 读写打开自动平滑升级到 v4，原有数据无损
    const upgraded = openMemoryStore(v3Path)
    assert.equal(upgraded.db.prepare('PRAGMA user_version').get().user_version, 4)
    assert.equal(upgraded.get(1).object, '上海')
    assert.equal(upgraded.setContextSig(1, sig), true)
    assert.deepEqual(upgraded.getContextSig(1), sig)
    upgraded.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('upsertMemories + runtime + tools E2E: shadow 仅观测，active 仅微调快态 u_t 且零原话泄露', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'arupa-v23-m2-e2e-'))
  try {
    const dbPath = join(dir, 'memory.sqlite')
    const store = openMemoryStore(dbPath)
    const sigOld = quantizeField1Bit(hashTextToUnitVector('深秋雨夜咖啡馆旧回忆'))
    let getCalls = 0
    const resUp = upsertMemories(store, [
      { subject: '用户', predicate: '饮料', object: '手冲耶加雪菲', type: 'preference', source_ref: 's/1', quote: '爱喝手冲耶加雪菲' },
      { subject: '用户', predicate: '音乐', object: '后摇', type: 'preference', source_ref: 's/1', quote: '爱听后摇' },
    ], Date.now() - 96 * 3_600_000, { getContextSig: () => { getCalls++; return sigOld } })
    assert.equal(resUp.inserted, 2)
    assert.equal(getCalls, 1, '同批 upsert 应惰性读取一次情境指纹')
    assert.deepEqual(store.getContextSig(1), sigOld)

    // shadow 模式：符合门限也不得改动 state.field
    const rtShadow = createLatentRuntime({
      stateDir: dir,
      getMode: () => 'shadow',
      isContextReinstatementEnabled: () => true,
    })
    rtShadow.stepTurn('聊点别的日常话题', { now: Date.now() })
    const beforeShadow = [...rtShadow.getState().field]
    const shRes = rtShadow.applyContextReinstatement([
      { id: 1, sim: 0.85, created_at: new Date(Date.now() - 96 * 3_600_000).toISOString(), ctxSig: sigOld },
    ])
    assert.equal(shRes.applied, false)
    assert.equal(shRes.shadowEligible, true)
    assert.deepEqual(rtShadow.getState().field, beforeShadow)

    // active + enabled：仅微调 field，绝不触碰 manasField/slowField/posture/dispersion/topology
    let enabled = true
    const rtActive = createLatentRuntime({
      stateDir: dir,
      getMode: () => 'active',
      isContextReinstatementEnabled: () => enabled,
    })
    const stBefore = rtActive.getState()
    const actRes = rtActive.applyContextReinstatement([
      { id: 1, sim: 0.85, created_at: new Date(Date.now() - 96 * 3_600_000).toISOString(), ctxSig: sigOld },
    ])
    assert.equal(actRes.applied, true)
    assert.ok(actRes.angularShiftRad > 0 && actRes.angularShiftRad <= REINSTATEMENT_MAX_RAD + 1e-6)
    const stAfter = rtActive.getState()
    assert.ok(cosineSimilarity(stAfter.field, stBefore.field) < 1)
    assert.deepEqual(stAfter.manasField, stBefore.manasField)
    assert.deepEqual(stAfter.slowField, stBefore.slowField)
    assert.deepEqual(stAfter.posture, stBefore.posture)
    assert.deepEqual(stAfter.dispersion, stBefore.dispersion)
    assert.deepEqual(stAfter.topology, stBefore.topology)

    // 关闭开关时即使 active 也不改动 field 且零日志/零写盘副作用
    enabled = false
    const logPath = join(dir, 'doubao-memory.log')
    const logBefore = readFileSync(logPath, 'utf8')
    const fieldFrozen = [...rtActive.getState().field]
    const offRes = rtActive.applyContextReinstatement([
      { id: 2, sim: 0.85, created_at: new Date(Date.now() - 96 * 3_600_000).toISOString(), ctxSig: sigOld },
    ])
    assert.equal(offRes.applied, false)
    assert.equal(offRes.shadowEligible, false)
    assert.deepEqual(rtActive.getState().field, fieldFrozen)
    assert.equal(readFileSync(logPath, 'utf8'), logBefore, 'active+disabled 必须严格零日志副作用')

    // 非锁持有者 (!canWrite) 与 turnCount === 0 严格早退
    const rtReadonly = createLatentRuntime({
      stateDir: dir,
      getMode: () => 'shadow',
      canWrite: () => false,
    })
    assert.equal(rtReadonly.applyContextReinstatement([
      { id: 2, sim: 0.85, created_at: new Date(Date.now() - 96 * 3_600_000).toISOString(), ctxSig: sigOld },
    ]).shadowEligible, false)

    // shadow 冷却：同轮次重复召回同 id 不重复刷写 shadow 日志
    const shLogBefore = readFileSync(logPath, 'utf8')
    assert.equal(rtShadow.applyContextReinstatement([
      { id: 1, sim: 0.85, created_at: new Date(Date.now() - 96 * 3_600_000).toISOString(), ctxSig: sigOld },
    ]).shadowEligible, false)
    assert.equal(readFileSync(logPath, 'utf8'), shLogBefore)

    // turnCount === 0 绝不改动先验场
    const freshDir = mkdtempSync(join(tmpdir(), 'arupa-v23-m2-t0-'))
    try {
      const rtZero = createLatentRuntime({
        stateDir: freshDir,
        getMode: () => 'active',
        isContextReinstatementEnabled: () => true,
      })
      assert.equal(rtZero.applyContextReinstatement([
        { id: 1, sim: 0.85, created_at: new Date(Date.now() - 96 * 3_600_000).toISOString(), ctxSig: sigOld },
      ]).applied, false)
    } finally {
      rmSync(freshDir, { recursive: true, force: true })
    }

    // 工具端到端：memory_remember/memory_revise 写入 ctx_sig，recall_memory 触发 onRecallHits
    const tools = new Map()
    let callbackHits = []
    mountFactMemoryTools({
      tools: { register: (def) => tools.set(def.name, def) },
      systemPrompt: { section: () => {} },
    }, () => store, dbPath, join(dir, 'tool.log'), {
      getContextSig: () => rtActive.getContextSignature(),
      onRecallHits: (hits) => { callbackHits = hits },
    })
    const rem = await tools.get('memory_remember').execute({
      subject: '用户', predicate: '宠物', object: '橘猫',
      type: 'fact', quote: '我家有只橘猫',
    })
    assert.equal(rem.ok, true)
    assert.ok(store.getContextSig(rem.id)?.byteLength === CONTEXT_SIG_BYTES)

    const rev = await tools.get('memory_revise').execute({
      id: rem.id, action: 'supersede', new_object: '大橘猫', quote: '现在是只大橘猫',
    })
    assert.equal(rev.ok, true)
    assert.ok(store.getContextSig(rev.id)?.byteLength === CONTEXT_SIG_BYTES)

    const rec = await tools.get('recall_memory').execute({ query: '耶加雪菲' })
    assert.ok(rec.count >= 1)
    assert.ok(callbackHits.some((h) => h.id === 1 && h.ctxSig?.byteLength === CONTEXT_SIG_BYTES))

    // Shadow 视图、状态文件与日志严格零原话泄露且零评分字段（maxSim / targetCos）
    const shadowRaw = readFileSync(join(dir, 'views', LATENT_SHADOW_VIEW), 'utf8')
    assert.equal(shadowRaw.includes('手冲耶加雪菲'), false)
    assert.equal(shadowRaw.includes('maxSim'), false, 'shadow 视图严禁包含 maxSim 分数字段')
    assert.equal(shadowRaw.includes('targetCos'), false, 'shadow 视图严禁包含 targetCos 分数字段')
    const stateRaw = readFileSync(join(dir, LATENT_STATE_FILE), 'utf8')
    assert.equal(stateRaw.includes('手冲耶加雪菲'), false)
    const finalLog = readFileSync(logPath, 'utf8')
    assert.equal(finalLog.includes('maxSim'), false, '运行日志严禁包含 maxSim 分数字段')
    assert.equal(finalLog.includes('targetCos'), false, '运行日志严禁包含 targetCos 分数字段')

    // Config schema 默认 false、支持 true（.volatile() 解包）
    const unwrap = (v) => (v && typeof v === 'object' && typeof v.get === 'function' ? v.get() : v)
    assert.equal(unwrap(Config({}).latent.contextReinstatement), false)
    assert.equal(unwrap(Config({ latent: { contextReinstatement: true } }).latent.contextReinstatement), true)

    store.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('M1 P2-B hardening: 未来时间戳自愈保留 distinctEpDays、修复 lastAssistantMs 与 NHPP 回退时钟', () => {
  const t0 = Date.parse('2026-12-10T10:00:00+08:00')
  let topo = createInitialTopologyState()
  topo = stepTopologyOnUserTurn(topo, { nowMs: t0, textLength: 20, tzOffsetMinutes: 480 })
  topo = stepTopologyOnUserTurn(topo, { nowMs: t0 + 86_400_000, textLength: 20, tzOffsetMinutes: 480 })
  assert.equal(topo.distinctEpDays, 2)

  // 注入极端未来时间戳（年份 275760）不破坏 distinctEpDays
  topo = stepTopologyOnUserTurn(topo, { nowMs: 8.64e15, textLength: 20, tzOffsetMinutes: 480 })
  assert.equal(topo.distinctEpDays, 2, '异常年份不得将 distinctEpDays 清零/覆写')

  // 连续 3 次回退自愈后仍保留 distinctEpDays >= 2
  topo = stepTopologyOnUserTurn(topo, { nowMs: t0 + 2 * 86_400_000, textLength: 20, tzOffsetMinutes: 480 })
  topo = stepTopologyOnUserTurn(topo, { nowMs: t0 + 2 * 86_400_000 + 60_000, textLength: 20, tzOffsetMinutes: 480 })
  topo = stepTopologyOnUserTurn(topo, { nowMs: t0 + 2 * 86_400_000 + 120_000, textLength: 20, tzOffsetMinutes: 480 })
  assert.equal(topo.lastUserMs, t0 + 2 * 86_400_000 + 120_000)
  assert.ok(topo.distinctEpDays >= 2)

  // 单独被污染的 lastAssistantMs（> 365 天未来）可被 markTopologyAssistantIdle 与 markTopologyProactiveSent 自愈
  const poisonedA = { ...createInitialTopologyState(), lastAssistantMs: t0 + 500 * 86_400_000 }
  assert.equal(markTopologyAssistantIdle(poisonedA, t0).lastAssistantMs, t0)
  assert.equal(markTopologyProactiveSent(poisonedA, t0).lastAssistantMs, t0)

  // NHPP 共享时钟连续 3 次回退自愈（前 2 次保持防御返回 dt=0）
  const clock = { lastEvalMs: t0 + 10 * 3_600_000, rollbackStreak: 0 }
  const b1 = computeElapsedNhppDtHours(clock, t0, 3_600_000)
  assert.equal(b1.dtPollHours, 0)
  assert.equal(b1.nextLastEvalMs, clock.lastEvalMs)
  clock.lastEvalMs = b1.nextLastEvalMs
  clock.rollbackStreak = b1.nextRollbackStreak
  const b2 = computeElapsedNhppDtHours(clock, t0 + 1000, 3_600_000)
  assert.equal(b2.dtPollHours, 0)
  assert.equal(b2.nextLastEvalMs, clock.lastEvalMs)
  clock.lastEvalMs = b2.nextLastEvalMs
  clock.rollbackStreak = b2.nextRollbackStreak
  const b3 = computeElapsedNhppDtHours(clock, t0 + 2000, 3_600_000)
  assert.equal(b3.dtPollHours, 0)
  assert.equal(b3.nextLastEvalMs, t0 + 2000)
  clock.lastEvalMs = b3.nextLastEvalMs
  clock.rollbackStreak = b3.nextRollbackStreak
  const healed = computeElapsedNhppDtHours(clock, t0 + 2000 + 3_600_000, 3_600_000)
  assert.ok(Math.abs(healed.dtPollHours - 1) < 1e-6)

  // 冷启动（lastUserMs === 0）同样应自愈被 >365d 污染的 lastAssistantMs
  const coldPoisoned = { ...createInitialTopologyState(), lastUserMs: 0, lastAssistantMs: t0 + 500 * 86_400_000 }
  const coldHealed = stepTopologyOnUserTurn(coldPoisoned, { nowMs: t0, textLength: 16, tzOffsetMinutes: 480 })
  assert.equal(coldHealed.lastAssistantMs, 0)

  // updateHarmonic 在 tzOffsetMinutes === undefined 时也应跳过超出 MAX_SAFE_MS 的极端 nowMs
  const harmonicBefore = structuredClone(topo.harmonic)
  const extremeTopo = stepTopologyOnUserTurn(topo, { nowMs: 8.64e15 + 1000, textLength: 10 })
  assert.deepEqual(extremeTopo.harmonic, harmonicBefore)
})

test('V2.3 beta.6 P1: 严格单调 BM25 + 精确 IDF 余弦 62 项对抗集（N=22/N=2000/冷启动）、单调性单测与 onPool E2E', async () => {
  const facts = [
    { id: 1, subject: '用户', predicate: '飞书 open_id', object: 'demo_open_id_42' },
    { id: 2, subject: '用户', predicate: '体检', object: '2026年12月心电图正常、血脂略高、建议少熬夜' },
    { id: 3, subject: '用户', predicate: '咖啡偏好', object: '喜欢深夜喝耶加雪菲手冲黑咖啡不加糖' },
    { id: 4, subject: '项目', predicate: 'Arupa V2.3', object: '脉冲星架构引入NHPP与128B情境指纹' },
    { id: 5, subject: '用户', predicate: '生日', object: '10月15日' },
    { id: 6, subject: '用户', predicate: '猫咪', object: '布偶猫叫团子' },
    { id: 7, subject: '大肥鱼', predicate: '模型配置', object: 'deepseek-flash' },
    { id: 8, subject: '团子', predicate: '品种', object: '布偶猫' },
    { id: 9, subject: '用户', predicate: '日记', object: '今天下午去公园散步' },
    { id: 10, subject: '用户', predicate: '作息', object: '习惯早上六点起床跑步' },
    { id: 11, subject: '用户', predicate: '工作', object: '在软件公司做后端开发' },
    { id: 12, subject: '用户', predicate: '晚间习惯', object: '晚上十点睡觉前喝温牛奶' },
    { id: 13, subject: '用户', predicate: '手机型号', object: 'iPhone 16' },
    { id: 14, subject: '用户', predicate: '喜好', object: '室内运动' },
    { id: 15, subject: '用户', predicate: '晚间活动', object: '晚上喜欢看科幻电影' },
    { id: 16, subject: '用户', predicate: 'username', object: 'alice' },
    { id: 17, subject: 'user01', predicate: 'role', object: 'admin' },
    { id: 18, subject: '大肥鱼', predicate: '生日', object: '5月1日' },
    { id: 19, subject: '大肥鱼', predicate: '体检', object: '心电图正常' },
    { id: 20, subject: '小明', predicate: '生日', object: '10月15日' },
    { id: 21, subject: '版本', predicate: '发布号', object: 'v2.3.0-beta.4' },
    { id: 22, subject: '模型', predicate: '对话引擎', object: 'gpt-5' },
  ]
  const byId = (id) => facts.find((f) => f.id === id)
  const idf22 = buildReinstatementIdf(facts)

  // 模拟 2000 条成熟库（'团子'/'体检' 高频出现 45 次 = 2.25% DF，绝不因 O(N^0.45) 截断误杀）
  const maturePool = [...facts]
  for (let i = 0; i < 44; i++) {
    maturePool.push({ subject: '团子', predicate: `日常${i}`, object: `团子今天吃猫粮和体检记录${i}` })
  }
  while (maturePool.length < 2000) {
    maturePool.push({ subject: '用户', predicate: `记录${maturePool.length}`, object: `普通日常记录内容编号${maturePool.length}` })
  }
  const idf2000 = buildReinstatementIdf(maturePool)

  const cases = [
    // 正例（含恢复的短关键词正例：血脂 / 手冲 / 手冲黑咖啡 / 后端开发工作 / 团子是什么猫，以及修饰语「的」正例与复合 ASCII）
    ['用户的飞书 open_id', 1, true],
    ['用户的open_id', 1, true],
    ['上次体检结果', 2, true],
    ['今年的体检结果', 2, true],
    ['血脂', 2, true],
    ['用户喜欢什么咖啡', 3, true],
    ['我喜欢的咖啡', 3, true],
    ['咖啡偏好是什么来着', 3, true],
    ['手冲', 3, true],
    ['手冲黑咖啡', 3, true],
    ['耶加雪菲手冲黑咖啡', 3, true],
    ['Arupa V2.3 架构', 4, true],
    ['用户生日', 5, true],
    ['团子是什么猫', 6, true],
    ['布偶猫团子', 6, true],
    ['大肥鱼的模型配置', 7, true],
    ['我的大肥鱼模型配置', 7, true],
    ['关于团子的记忆', 8, true],
    ['我的团子品种', 8, true],
    ['deepseek', 7, true],
    ['手机型号', 13, true],
    ['手机', 13, true],
    ['常用的手机型号', 13, true],
    ['后端开发工作', 11, true],
    ['科幻电影', 15, true],
    ['username', 16, true],
    ['user01', 17, true],
    ['user01 role', 17, true],
    // 二审全部寒暄/泛词假阳性（零黑名单正则拦截，纯靠数学权重与领域余弦拒绝）
    ['下午好', 9, false],
    ['早上好', 10, false],
    ['工作', 11, false],
    ['喜欢', 3, false],
    ['今天天气怎么样', 9, false],
    ['今天做了什么', 9, false],
    ['晚上吃什么', 12, false],
    ['晚上吃什么', 15, false],
    ['晚上', 12, false],
    // L3 R2 否定与纯数字对抗用例
    ['我今天不体检', 2, false],
    ['我明天要体检', 2, false],
    ['明天要生日', 5, false],
    ['昨天公园日记', 9, false],
    ['今天16点', 13, false],
    ['2026年12月', 2, false],
    ['今天10点睡觉', 5, false],
    ['16', 13, false],
    ['2026', 2, false],
    // 跨主体与字面边界负例
    ['大肥鱼生日', 5, false],
    ['我妈生日', 5, false],
    ['用户生日', 6, false],
    ['用户生日', 18, false],
    ['用户的体检结果', 19, false],
    ['张三的模型配置', 7, false],
    ['大肥鱼上次体检怎么样', 7, false],
    ['户外运动', 14, false],
    ['今天去体育馆锻炼身体检查一下膝盖', 2, false],
    ['我最近工作压力好大生活暗无天日想辞职', 5, false],
    ['小明日记', 20, false],
    ['v2.3.0', 21, false],
    ['gpt-4', 22, false],
    ['猫', 6, false],
    ['用户', 1, false],
    [{}, 1, false],
  ]

  for (const [label, table] of [['N=22', idf22], ['N=2000', idf2000], ['COLD', null]]) {
    for (const [q, id, expPass] of cases) {
      const score = computeFactReinstatementSim(q, byId(id), 0, { idfTable: table })
      if (expPass) {
        assert.ok(score >= REINSTATEMENT_MIN_SIM, `${label} 正例未达标: q=${JSON.stringify(q)} id=${id} score=${score}`)
      } else {
        assert.ok(score < REINSTATEMENT_MIN_SIM, `${label} 负例误放行: q=${JSON.stringify(q)} id=${id} score=${score}`)
      }
    }
  }

  // 严格单调性：向事实追加低权重无关词绝不得抬高分数；长文噪音衰减；纯数字宾语归零；avgdl >= 4
  assert.ok(Number.isFinite(idf22.avgdl) && idf22.avgdl >= 4)
  assert.ok(Number.isFinite(idf2000.avgdl) && idf2000.avgdl >= 4)
  const baseFact = { subject: '用户', predicate: '备注', object: '血脂偏高' }
  const expandedFact = { subject: '用户', predicate: '备注', object: '血脂偏高今天明天昨天早上晚上工作生活事情问题地方东西' }
  const sBase = computeFactReinstatementSim('血脂', baseFact, 0, { idfTable: idf22 })
  const sExp = computeFactReinstatementSim('血脂', expandedFact, 0, { idfTable: idf22 })
  assert.ok(sExp <= sBase, `单调性违背: base=${sBase} expanded=${sExp}`)
  const hugeFact = { subject: '用户', predicate: '长文', object: '血脂甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥春夏秋冬东西南北风花雪月山水云霞星辰大海森林草原河流湖泊山川田野城市乡村道路桥梁建筑' }
  assert.ok(computeFactReinstatementSim('血脂', hugeFact, 0, { idfTable: idf22 }) < REINSTATEMENT_MIN_SIM)
  assert.equal(computeFactReinstatementSim('2026', { subject: '用户', predicate: '年份', object: '2026 16 10' }, 0, { idfTable: idf22 }), 0)

  // 直接断言 DF/N > 0.35（N >= 10）线性阻尼与 N < 4 冷启动路径
  const tenDocs = Array.from({ length: 10 }, (_, i) => ({
    subject: '用户',
    predicate: i < 6 ? '常见词' : `独有${i}`,
    object: i === 9 ? '罕见锚点' : '常规内容',
  }))
  const idf10 = buildReinstatementIdf(tenDocs)
  const commonVsRare = computeFactReinstatementSim('常见词罕见锚点', { subject: '用户', predicate: '常见词', object: '常规内容' }, 0, { idfTable: idf10 })
  const rareHit = computeFactReinstatementSim('常见词罕见锚点', { subject: '用户', predicate: '罕见锚点', object: '常规内容' }, 0, { idfTable: idf10 })
  assert.ok(rareHit > commonVsRare, `预期高频词受 DF/N>0.35 阻尼后低于罕见词: common=${commonVsRare} rare=${rareHit}`)
  const idf3 = buildReinstatementIdf(tenDocs.slice(0, 3))
  assert.equal(idf3.N, 3)
  assert.equal(
    computeFactReinstatementSim('常见词', { subject: '用户', predicate: '常见词', object: '常规内容' }, 0, { idfTable: idf3 }),
    computeFactReinstatementSim('常见词', { subject: '用户', predicate: '常见词', object: '常规内容' }, 0),
    'N < 4 时应退化为与无 idfTable 完全一致',
  )

  // buildReinstatementIdf 直接单测：空/非数组/畸形行、文档内去重、泛指主语排除、最近 2000 条尾切片
  assert.equal(buildReinstatementIdf(null).N, 0)
  assert.equal(buildReinstatementIdf([]).N, 0)
  const dedup = buildReinstatementIdf([
    null,
    'bad',
    { subject: '用户', predicate: '体检 体检', object: '体检心电图心电图' },
  ])
  assert.equal(dedup.N, 1)
  assert.equal(dedup.df.get('b:体检'), 1)
  assert.equal(dedup.df.get('b:用户'), undefined)

  const overCap = []
  for (let i = 0; i < 2050; i++) {
    overCap.push({
      subject: '用户',
      predicate: i === 0 ? '早期令牌' : `条目${i}`,
      object: i === 2049 ? '最新尾切片令牌' : '填充内容',
    })
  }
  const tailIdf = buildReinstatementIdf(overCap)
  assert.equal(tailIdf.N, 2000)
  assert.equal(tailIdf.df.get('b:最新'), 1)
  assert.equal(tailIdf.df.get('b:早期'), undefined)

  // 畸形 idfTable（NaN / 负 freq）不得输出 NaN 或越界值
  const poisonedDf = new Map([['b:体检', NaN], ['a:open_id', -5]])
  const safe1 = computeFactReinstatementSim('上次体检结果', byId(2), 0, { idfTable: { N: 10, df: poisonedDf } })
  const safe2 = computeFactReinstatementSim('用户的open_id', byId(1), 0, { idfTable: { N: 10, df: poisonedDf } })
  assert.ok(Number.isFinite(safe1) && safe1 >= 0 && safe1 <= 1)
  assert.ok(Number.isFinite(safe2) && safe2 >= 0 && safe2 <= 1)

  // 未来语义检索器显式 preferRaw 时保留低分与精确小数；不因四舍五入跨阈
  assert.equal(computeFactReinstatementSim('上次体检结果', byId(2), 0.12, { preferRaw: true }), 0.12)
  assert.equal(computeFactReinstatementSim('无关词', byId(2), 0.57, { preferRaw: true }), 0.57)
  assert.equal(computeFactReinstatementSim('无关词', byId(2), 0.72), 0.72)
  assert.equal(computeFactReinstatementSim('无关词', byId(2), 0.54999), 0.5499)

  // 端到端：默认 LexicalRetriever 下 recall_memory -> applyContextReinstatement
  const dir = mkdtempSync(join(tmpdir(), 'arupa-v23-b4-e2e-'))
  let store = null
  try {
    const dbPath = join(dir, 'memory.db')
    store = openMemoryStore(dbPath)
    const oldVec = hashTextToUnitVector('医院体检心电图与作息复盘', LATENT_DIM)
    const sigOld = quantizeField1Bit(oldVec, LATENT_DIM)
    const agedMs = Date.now() - 96 * 3_600_000

    const idHealth = store.insert({
      subject: '用户',
      predicate: '体检',
      object: '2026年12月心电图正常、血脂略高、建议少熬夜',
      type: 'fact',
      quote: '体检显示心电图正常血脂略高',
      source_ref: 'test:b4',
      confidence: 0.95,
      importance: 0.9,
      pinned: true,
      ctx_sig: sigOld,
    }, agedMs)
    const idCat = store.insert({
      subject: '用户',
      predicate: '猫咪',
      object: '布偶猫叫团子',
      type: 'fact',
      quote: '我养了只布偶猫叫团子',
      source_ref: 'test:b4',
      confidence: 0.9,
      importance: 0.9,
      pinned: true,
      ctx_sig: sigOld,
    }, agedMs)
    const idNight1 = store.insert({
      subject: '用户',
      predicate: '晚间习惯',
      object: '晚上十点睡觉前喝温牛奶',
      type: 'fact',
      quote: '晚上睡前喝温牛奶',
      source_ref: 'test:b5',
      confidence: 0.9,
      importance: 0.9,
      pinned: true,
      ctx_sig: sigOld,
    }, agedMs)
    const idNight2 = store.insert({
      subject: '用户',
      predicate: '晚间活动',
      object: '晚上喜欢看科幻电影',
      type: 'fact',
      quote: '晚上看科幻电影',
      source_ref: 'test:b5',
      confidence: 0.9,
      importance: 0.9,
      pinned: true,
      ctx_sig: sigOld,
    }, agedMs)
    const idAfternoon = store.insert({
      subject: '用户',
      predicate: '日记',
      object: '今天下午去公园散步',
      type: 'fact',
      quote: '今天下午去公园散步',
      source_ref: 'test:b5',
      confidence: 0.9,
      importance: 0.9,
      pinned: true,
      ctx_sig: sigOld,
    }, agedMs)
    assert.ok(idHealth > 0 && idCat > 0 && idNight1 > 0 && idNight2 > 0 && idAfternoon > 0)

    const rtActive = createLatentRuntime({
      stateDir: dir,
      getMode: () => 'active',
      isContextReinstatementEnabled: () => true,
    })
    const stepBase = Date.now() - 10_000
    rtActive.stepTurn('聊点完全不同的日常话题', { now: stepBase })
    assert.equal(rtActive.canObserveReinstatement(), true)

    // 校验已预热状态下 disabled / off / readonly 守卫返回 false（绝非 turnCount === 0 掩盖）
    const rtDisabled = createLatentRuntime({
      stateDir: dir,
      getMode: () => 'active',
      isContextReinstatementEnabled: () => false,
    })
    assert.ok(rtDisabled.getState().turnCount > 0)
    assert.equal(rtDisabled.canObserveReinstatement(), false)

    const rtOff = createLatentRuntime({
      stateDir: dir,
      getMode: () => 'off',
      isContextReinstatementEnabled: () => true,
    })
    assert.ok(rtOff.getState().turnCount > 0)
    assert.equal(rtOff.canObserveReinstatement(), false)

    const rtShadow = createLatentRuntime({
      stateDir: dir,
      getMode: () => 'shadow',
      isContextReinstatementEnabled: () => false,
    })
    assert.ok(rtShadow.getState().turnCount > 0)
    assert.equal(rtShadow.canObserveReinstatement(), true)

    const rtReadonly = createLatentRuntime({
      stateDir: dir,
      getMode: () => 'shadow',
      canWrite: () => false,
    })
    assert.ok(rtReadonly.getState().turnCount > 0)
    assert.equal(rtReadonly.canObserveReinstatement(), false)

    let lastStepResult = null
    const tools = new Map()
    mountFactMemoryTools({
      tools: { register: (def) => tools.set(def.name, def) },
      systemPrompt: { section: () => {} },
    }, () => store, dbPath, join(dir, 'tool.log'), {
      canReinstatementObserve: () => rtActive.canObserveReinstatement(),
      onRecallHits: (hits) => { lastStepResult = rtActive.applyContextReinstatement(hits) },
    })

    // 1) 相关问句（默认 LexicalRetriever 下原始 charOverlap 仅 ~0.077）：应通过门控并推进快态
    const posRes = await tools.get('recall_memory').execute({ query: '上次体检结果' })
    assert.ok(posRes.count >= 1)
    assert.ok(lastStepResult?.applied === true, `预期默认检索下触发重现，实际: ${JSON.stringify(lastStepResult)}`)
    assert.ok(lastStepResult.angularShiftRad > 0 && lastStepResult.angularShiftRad <= REINSTATEMENT_MAX_RAD + 1e-6)
    assert.deepEqual(lastStepResult.triggeredIds, [idHealth])

    // 1b) 短关键词正例 E2E：用过去相对时间戳推进 3 轮跨过冷却期后，单关键词「血脂」应命中长文本体检事实并触发重现
    rtActive.stepTurn('过场对话一', { now: stepBase + 1000 })
    rtActive.stepTurn('过场对话二', { now: stepBase + 2000 })
    rtActive.stepTurn('过场对话三', { now: stepBase + 3000 })
    lastStepResult = null
    const shortPosRes = await tools.get('recall_memory').execute({ query: '血脂' })
    assert.ok(shortPosRes.count >= 1)
    assert.ok(lastStepResult?.applied === true, `预期短关键词「血脂」触发重现，实际: ${JSON.stringify(lastStepResult)}`)
    assert.deepEqual(lastStepResult.triggeredIds, [idHealth])

    // 2) 无关问句与日常寒暄：即使 pinned 事实被召回，也绝不误触发重现
    for (const q of ['用户生日', '晚上吃什么', '下午好']) {
      lastStepResult = null
      const negRes = await tools.get('recall_memory').execute({ query: q })
      assert.ok(negRes.count >= 1, `预期召回 pinned 事实以实证过滤非空: q=${q}`)
      assert.equal(lastStepResult?.applied ?? false, false, `寒暄/无关问句误触发重现: q=${q}`)
    }

    // 3) 实证 onPool 复用：listGists() 在单次 recall_memory 中仅被调用 1 次（绝不重复全表读）
    let listGistsCalls = 0
    let sigReadCalls = 0
    const spyStore = {
      ...store,
      listGists(opts) {
        listGistsCalls++
        return store.listGists(opts)
      },
      getContextSigs(ids) {
        sigReadCalls++
        return store.getContextSigs(ids)
      },
    }
    const reuseTools = new Map()
    mountFactMemoryTools({
      tools: { register: (def) => reuseTools.set(def.name, def) },
      systemPrompt: { section: () => {} },
    }, () => spyStore, null, join(dir, 'tool-reuse.log'), {
      canReinstatementObserve: () => true,
      onRecallHits: () => {},
    })
    const reuseRes = await reuseTools.get('recall_memory').execute({ query: '上次体检结果' })
    assert.ok(reuseRes.count >= 1)
    assert.equal(listGistsCalls, 1, '预期复用 onPool 池，listGists() 仅调用 1 次')
    assert.equal(sigReadCalls, 1)

    // 4) canReinstatementObserve: () => false 守卫：断言 hits 非空且禁止查 SQLite memory_context
    sigReadCalls = 0
    const guardedTools = new Map()
    mountFactMemoryTools({
      tools: { register: (def) => guardedTools.set(def.name, def) },
      systemPrompt: { section: () => {} },
    }, () => spyStore, null, join(dir, 'tool-guarded.log'), {
      canReinstatementObserve: () => false,
      onRecallHits: () => { throw new Error('guarded callback must not run') },
    })
    const guardedRes = await guardedTools.get('recall_memory').execute({ query: '上次体检结果' })
    assert.ok(guardedRes.count >= 1, '预期命中 >= 1 才能实证守卫非空通过')
    assert.equal(sigReadCalls, 0)

    // 4) throwing canReinstatementObserve best-effort 降级，不中断 recall_memory 且不触发查库
    sigReadCalls = 0
    const throwTools = new Map()
    mountFactMemoryTools({
      tools: { register: (def) => throwTools.set(def.name, def) },
      systemPrompt: { section: () => {} },
    }, () => spyStore, null, join(dir, 'tool-throw.log'), {
      canReinstatementObserve: () => { throw new Error('boom') },
      onRecallHits: () => { throw new Error('must not run after guard throw') },
    })
    const throwRes = await throwTools.get('recall_memory').execute({ query: '上次体检结果' })
    assert.ok(throwRes.count >= 1)
    assert.equal(sigReadCalls, 0)
  } finally {
    try { store?.close?.() } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Issues #39 / #40 / #41: DSH JSON Schema 严格合规 + 单工具故障隔离 + 旧事实惰性回填 + 遥测可观测性', async () => {
  const ALLOWED_SCHEMA_KEYS = new Set(['type', 'oneOf', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'description', 'title', 'default', 'examples'])
  const SCALAR_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])
  const assertDshSchemaSubset = (node, path) => {
    assert.ok(node && typeof node === 'object' && !Array.isArray(node), `${path} 必须为 schema 对象`)
    for (const key of Object.keys(node)) {
      assert.ok(ALLOWED_SCHEMA_KEYS.has(key), `${path}.${key} 不在 DSH JSON Schema 子集内`)
    }
    if ('type' in node) {
      assert.equal(typeof node.type, 'string', `${path}.type 必须为单字符串（禁止 type 数组）`)
      assert.ok(SCALAR_TYPES.has(node.type), `${path}.type 非法: ${node.type}`)
    }
    if ('oneOf' in node) {
      assert.ok(Array.isArray(node.oneOf) && node.oneOf.length >= 2, `${path}.oneOf 至少需 2 个分支`)
      node.oneOf.forEach((b, i) => assertDshSchemaSubset(b, `${path}.oneOf[${i}]`))
    }
    if ('properties' in node) {
      for (const [k, v] of Object.entries(node.properties)) assertDshSchemaSubset(v, `${path}.properties.${k}`)
    }
    if ('required' in node) {
      assert.ok(Array.isArray(node.required), `${path}.required 必须为数组`)
      for (const reqKey of node.required) {
        assert.ok(Object.hasOwn(node.properties ?? {}, reqKey), `${path}.required 缺失属性 ${reqKey}`)
      }
    }
    if ('additionalProperties' in node) {
      assert.equal(typeof node.additionalProperties, 'boolean', `${path}.additionalProperties 必须为布尔`)
    }
    if ('items' in node) assertDshSchemaSubset(node.items, `${path}.items`)
  }

  const dir = mkdtempSync(join(tmpdir(), 'dsh-arupa-issues39-41-'))
  let store = null
  try {
    // Issue #39: 全部 4 个事实记忆工具与 proactive_stash 均须严格满足 DSH JSON Schema 子集
    const registered = new Map()
    const toolLog = join(dir, 'mount.log')
    const stateDir = join(dir, 'state')
    const dbPath = join(dir, 'memory.db')
    const t0 = Date.parse('2026-12-20T09:00:00Z')
    const tLater = t0 + 72 * 3600_000
    store = openMemoryStore(dbPath)
    const legacyId = store.insert({
      subject: '用户',
      predicate: '咖啡偏好',
      object: '手冲耶加雪菲',
      type: 'fact',
      source_ref: 'legacy/1',
      quote: '我喜欢手冲耶加雪菲',
    }, t0)
    assert.deepEqual(store.getContextSigStats(), { activeFactCount: 1, contextSigCount: 0 })

    // 单工具注册抛错不得拖垮其他工具
    const isolated = new Map()
    mountFactMemoryTools({
      tools: {
        register: (def) => {
          if (def.name === 'memory_revise') throw new Error('simulated register fail')
          isolated.set(def.name, def)
        },
      },
      systemPrompt: { section: () => {} },
    }, () => store, dbPath, join(dir, 'iso.log'))
    assert.deepEqual([...isolated.keys()].sort(), ['memory_get', 'memory_remember', 'recall_memory'])

    const rt = createLatentRuntime({
      stateDir,
      getMode: () => 'active',
      isContextReinstatementEnabled: () => true,
      isSemanticBridgeEnabled: () => true,
      isNonlinearDynamicsEnabled: () => true,
      getContextSigStats: () => store.getContextSigStats(),
    })
    rt.stepTurn('聊了会儿手冲咖啡与浅烘豆风味', { now: tLater - 60_000 })

    mountFactMemoryTools({
      tools: { register: (def) => registered.set(def.name, def) },
      systemPrompt: { section: () => {} },
    }, () => store, dbPath, toolLog, {
      getContextSig: () => rt.getContextSignature(),
      canReinstatementObserve: () => rt.canObserveReinstatement(),
      canBackfillContextSig: () => rt.canBackfillContextSig(),
      onRecallHits: (hits, meta) => rt.applyContextReinstatement(hits, { ...(meta ?? {}), nowMs: tLater }),
    })
    assert.deepEqual([...registered.keys()].sort(), ['memory_get', 'memory_remember', 'memory_revise', 'recall_memory'])
    for (const [name, def] of registered.entries()) {
      assertDshSchemaSubset(def.parameters, `${name}.parameters`)
      assertDshSchemaSubset(def.output.schema, `${name}.output.schema`)
    }
    const stashReg = new Map()
    mountStashTool({ register: (def) => stashReg.set(def.name, def) }, { file: join(dir, 'stash.json') })
    for (const [name, def] of stashReg.entries()) {
      assertDshSchemaSubset(def.parameters, `${name}.parameters`)
      assertDshSchemaSubset(def.output.schema, `${name}.output.schema`)
    }
    assert.ok(readFileSync(toolLog, 'utf8').includes('fact-memory-tools-mounted'))

    // Issue #40: 首次召回存量无指纹事实 -> 当轮不误触发回弹，但惰性补写 128B 指纹且不改 activeRevision
    const revBefore = store.activeRevision()
    const firstRecall = await registered.get('recall_memory').execute({ query: '手冲耶加雪菲' })
    assert.ok(firstRecall.count >= 1)
    assert.equal(store.activeRevision(), revBefore, '惰性补写 ctx_sig 不得改变 activeRevision')
    assert.equal(store.getContextSig(legacyId)?.byteLength, CONTEXT_SIG_BYTES)
    assert.deepEqual(store.getContextSigStats(), { activeFactCount: 1, contextSigCount: 1 })
    const shadow1 = JSON.parse(readFileSync(join(stateDir, 'views', LATENT_SHADOW_VIEW), 'utf8'))
    assert.equal(shadow1.reinstatement.calls, 1)
    assert.equal(shadow1.reinstatement.blockedByNoSig, 1)
    assert.equal(shadow1.reinstatement.backfilledSigs, 1)
    assert.equal(shadow1.reinstatement.applied, 0)
    assert.equal(shadow1.reinstatement.activeFactCount, 1)
    assert.equal(shadow1.reinstatement.contextSigCount, 1)
    assert.equal(/maxSim|targetCos|耶加雪菲/.test(JSON.stringify(shadow1)), false, 'shadow 视图严禁含评分或原话')

    // 二次召回已补指纹且超过 48h 的老事实 -> 正常触发 TCM 情境重现
    const secondRecall = await registered.get('recall_memory').execute({ query: '手冲耶加雪菲' })
    assert.ok(secondRecall.count >= 1)
    const shadow2 = JSON.parse(readFileSync(join(stateDir, 'views', LATENT_SHADOW_VIEW), 'utf8'))
    assert.equal(shadow2.reinstatement.calls, 2)
    assert.equal(shadow2.reinstatement.applied, 1)

    // upsertMemories 与 memory_remember 同值 skip 也须惰性补写缺失指纹
    const legacyId2 = store.insert({
      subject: '用户',
      predicate: '茶饮偏好',
      object: '桂花乌龙',
      type: 'fact',
      source_ref: 'legacy/2',
      quote: '喜欢桂花乌龙',
    }, t0)
    assert.equal(store.getContextSig(legacyId2), null)
    const upRes = upsertMemories(store, [{
      subject: '用户',
      predicate: '茶饮偏好',
      object: '桂花乌龙',
      type: 'fact',
      source_ref: 'legacy/2',
      quote: '喜欢桂花乌龙',
    }], tLater, {
      getContextSig: () => rt.getContextSignature(),
      canBackfillContextSig: () => rt.canBackfillContextSig(),
    })
    assert.deepEqual(upRes, { inserted: 0, superseded: 0, skipped: 1, rejected: [] })
    assert.equal(store.getContextSig(legacyId2)?.byteLength, CONTEXT_SIG_BYTES)

    const legacyId3 = store.insert({
      subject: '用户',
      predicate: '音乐偏好',
      object: '夜间爵士',
      type: 'fact',
      source_ref: 'legacy/3',
      quote: '晚上听爵士',
    }, t0)
    assert.equal(store.getContextSig(legacyId3), null)
    const remRes = await registered.get('memory_remember').execute({
      subject: '用户',
      predicate: '音乐偏好',
      object: '夜间爵士',
      type: 'fact',
      quote: '晚上听爵士',
    })
    assert.equal(remRes.action, 'skipped')
    assert.equal(store.getContextSig(legacyId3)?.byteLength, CONTEXT_SIG_BYTES)

    // P2-2: recall_memory({ deep: true }) 命中 archived 存量事实时不得补写 ctx_sig
    const archivedId = store.insert({
      subject: '用户',
      predicate: '旧地址记录',
      object: '老城区梧桐巷',
      type: 'fact',
      source_ref: 'legacy/archived',
      quote: '曾住梧桐巷',
    }, t0)
    store.archiveById(archivedId, t0 + 1000)
    assert.equal(store.getContextSig(archivedId), null)
    const beforeArchShadow = JSON.parse(readFileSync(join(stateDir, 'views', LATENT_SHADOW_VIEW), 'utf8'))
    const archRecall = await registered.get('recall_memory').execute({ query: '梧桐巷', deep: true })
    assert.ok(archRecall.count >= 1)
    assert.equal(store.getContextSig(archivedId), null, 'archived 事实不得被惰性回填 ctx_sig')
    const afterArchShadow = JSON.parse(readFileSync(join(stateDir, 'views', LATENT_SHADOW_VIEW), 'utf8'))
    assert.equal(afterArchShadow.reinstatement.backfilledSigs, beforeArchShadow.reinstatement.backfilledSigs)

    // P1: setContextSig 返回 false（如未迁移 v3 无表库）时不得虚报 backfilledSigs
    const v3Dir = join(dir, 'v3')
    mkdirSync(v3Dir, { recursive: true })
    const v3Rt = createLatentRuntime({
      stateDir: v3Dir,
      getMode: () => 'shadow',
      isContextReinstatementEnabled: () => true,
    })
    v3Rt.stepTurn('聊一下午后阅读习惯', { now: tLater - 10_000 })
    const fakeV3Store = {
      listGists: () => [{
        id: 9001,
        subject: '用户',
        predicate: '阅读习惯',
        object: '午后读科幻',
        type: 'fact',
        status: 'active',
        created_at: t0,
        valid_to: null,
        recall_count: 1,
      }],
      getContextSigs: () => new Map(),
      setContextSig: () => false,
    }
    const v3Tools = new Map()
    mountFactMemoryTools({
      tools: { register: (def) => v3Tools.set(def.name, def) },
      systemPrompt: { section: () => {} },
    }, () => fakeV3Store, join(v3Dir, 'memory.db'), join(v3Dir, 'v3.log'), {
      getContextSig: () => v3Rt.getContextSignature(),
      canReinstatementObserve: () => v3Rt.canObserveReinstatement(),
      onRecallHits: (hits, meta) => v3Rt.applyContextReinstatement(hits, { ...(meta ?? {}), nowMs: tLater }),
    })
    const v3Recall = await v3Tools.get('recall_memory').execute({ query: '午后读科幻' })
    assert.ok(v3Recall.count >= 1)
    assert.equal(v3Rt.getReinstatementTelemetry().blockedByNoSig, 1)
    assert.equal(v3Rt.getReinstatementTelemetry().backfilledSigs, 0, 'setContextSig 返回 false 时不得虚报回填计数')

    // P2-1 / P2-5: blockedByInvalidSig 透传与 null rOpts / totalHits:null 防护
    v3Rt.applyContextReinstatement(
      [{ id: 9002, sim: 0.9, created_at: t0, ctxSig: new Uint8Array(12) }],
      { totalHits: null, nowMs: tLater },
    )
    assert.equal(v3Rt.getReinstatementTelemetry().blockedByInvalidSig, 1)
    assert.equal(v3Rt.getReinstatementTelemetry().hitsObserved, 2)
    assert.doesNotThrow(() => v3Rt.applyContextReinstatement([], null))

    // PR #42 P2 闭环：canBackfillContextSig 统一门控三条惰性回填路径
    const isoDir = join(dir, 'iso-backfill')
    mkdirSync(isoDir, { recursive: true })
    const isoDbPath = join(isoDir, 'memory.db')
    let isoStore = null
    try {
      isoStore = openMemoryStore(isoDbPath)
      const isoId = isoStore.insert({
        subject: '用户',
        predicate: '运动偏好',
        object: '晨跑五公里',
        type: 'fact',
        source_ref: 'legacy/iso',
        quote: '我喜欢晨跑五公里',
      }, t0)
      let isoMode = 'shadow'
      let isoEnabled = false
      const isoRt = createLatentRuntime({
        stateDir: isoDir,
        getMode: () => isoMode,
        isContextReinstatementEnabled: () => isoEnabled,
        getContextSigStats: () => isoStore.getContextSigStats(),
      })
      isoRt.stepTurn('早晨去河边慢跑吹风', { now: tLater - 10_000 })
      const isoTools = new Map()
      mountFactMemoryTools({
        tools: { register: (def) => isoTools.set(def.name, def) },
        systemPrompt: { section: () => {} },
      }, () => isoStore, isoDbPath, join(isoDir, 'iso.log'), {
        getContextSig: () => isoRt.getContextSignature(),
        canReinstatementObserve: () => isoRt.canObserveReinstatement(),
        canBackfillContextSig: () => isoRt.canBackfillContextSig(),
        onRecallHits: (hits, meta) => isoRt.applyContextReinstatement(hits, { ...(meta ?? {}), nowMs: tLater }),
      })

      // 1) shadow + contextReinstatement=false：可观测但严禁补写 ctx_sig
      assert.equal(isoRt.canObserveReinstatement(), true)
      assert.equal(isoRt.canBackfillContextSig(), false)
      const shRecall = await isoTools.get('recall_memory').execute({ query: '晨跑五公里' })
      assert.ok(shRecall.count >= 1)
      const shTel = isoRt.getReinstatementTelemetry()
      assert.equal(shTel.calls, 1)
      assert.equal(shTel.blockedByNoSig, 1)
      assert.equal(shTel.backfilledSigs, 0)
      assert.equal(isoStore.getContextSig(isoId), null)
      const shRem = await isoTools.get('memory_remember').execute({
        subject: '用户', predicate: '运动偏好', object: '晨跑五公里', type: 'fact', quote: '我喜欢晨跑五公里',
      })
      assert.equal(shRem.action, 'skipped')
      const shUp = upsertMemories(isoStore, [{
        subject: '用户', predicate: '运动偏好', object: '晨跑五公里', type: 'fact', source_ref: 'legacy/iso', quote: '我喜欢晨跑五公里',
      }], tLater, {
        getContextSig: () => isoRt.getContextSignature(),
        canBackfillContextSig: () => isoRt.canBackfillContextSig(),
      })
      assert.equal(shUp.skipped, 1)
      assert.deepEqual(isoStore.getContextSigStats(), { activeFactCount: 1, contextSigCount: 0 })

      // 2) active + contextReinstatement=false：三条路径（含 pin 改钉）均零补写
      isoMode = 'active'
      assert.equal(isoRt.canObserveReinstatement(), false)
      assert.equal(isoRt.canBackfillContextSig(), false)
      await isoTools.get('recall_memory').execute({ query: '晨跑五公里' })
      const actRemSkip = await isoTools.get('memory_remember').execute({
        subject: '用户', predicate: '运动偏好', object: '晨跑五公里', type: 'fact', quote: '我喜欢晨跑五公里',
      })
      assert.equal(actRemSkip.action, 'skipped')
      const actRemPin = await isoTools.get('memory_remember').execute({
        subject: '用户', predicate: '运动偏好', object: '晨跑五公里', type: 'fact', quote: '我喜欢晨跑五公里', pinned: false,
      })
      assert.equal(actRemPin.action, 'updated')
      const actUp = upsertMemories(isoStore, [{
        subject: '用户', predicate: '运动偏好', object: '晨跑五公里', type: 'fact', source_ref: 'legacy/iso', quote: '我喜欢晨跑五公里',
      }], tLater, {
        getContextSig: () => isoRt.getContextSignature(),
        canBackfillContextSig: () => isoRt.canBackfillContextSig(),
      })
      assert.equal(actUp.skipped, 1)
      assert.deepEqual(isoStore.getContextSigStats(), { activeFactCount: 1, contextSigCount: 0 })

      // 3) shadow + contextReinstatement=true：允许补写 128B 指纹但不改 state.field
      isoMode = 'shadow'
      isoEnabled = true
      assert.equal(isoRt.canBackfillContextSig(), true)
      const fieldBefore = [...isoRt.getState().field]
      await isoTools.get('recall_memory').execute({ query: '晨跑五公里' })
      assert.equal(isoStore.getContextSig(isoId)?.byteLength, CONTEXT_SIG_BYTES)
      assert.deepEqual(isoRt.getState().field, fieldBefore)
    } finally {
      try { isoStore?.close?.() } catch { /* ignore */ }
    }
  } finally {
    try { store?.close?.() } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true })
  }
})
