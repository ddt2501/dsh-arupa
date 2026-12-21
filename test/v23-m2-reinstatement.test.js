import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import {
  LATENT_DIM,
  CONTEXT_SIG_BYTES,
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
import { openMemoryStore, SCHEMA_VERSION } from '../lib/memory/store.js'
import { upsertMemories } from '../lib/memory/upsert.js'
import { mountFactMemoryTools } from '../lib/memory/tools.js'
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
})
