/**
 * PR-A 核心体验引擎测试：
 *   1. Schema v2 → v3 无损迁移（due_at 列、memory 视图、idx_gist_type_due 索引）；
 *   2. commitment 生活节拍时间验证（normalizeDueAt / commitmentWindowPhase）；
 *   3. 抽取与幂等 upsert（commitment 缺/错 due_at 拒收，改期自动 supersede）；
 *   4. 读写双通工具 memory_remember / memory_revise（原话 provenance、非物理删除、现开只读可见、onWrite 触发）；
 *   5. 主动搭讪 commitment 种子集成（纯 ASCII id、到期窗优先加分、usedSeeds 单次消费不唠叨、缺库安全降级）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import {
  openMemoryStore,
  SCHEMA_VERSION,
  normalizeDueAt,
  commitmentWindowPhase,
  readDueCommitments,
} from '../lib/memory/index.js'
import { extractFactsFromText, buildExtractPrompt, parseFactsJson } from '../lib/memory/extract.js'
import { ageMemory } from '../lib/memory/dynamics.js'
import { upsertMemories } from '../lib/memory/upsert.js'
import { mountFactMemoryTools } from '../lib/memory/tools.js'
import {
  collectSeeds,
  scoreThemes,
  selectTheme,
  advanceTheme,
  expandTheme,
  COMMITMENT_SOURCE_BONUS,
} from '../lib/proactive/themes.js'

const DAY = 86_400_000
const HOUR = 3_600_000

function cleanup(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  } catch { /* ignore */ }
}

function tmpDb() {
  const dir = mkdtempSync(join(tmpdir(), 'mem-commit-'))
  return { dir, dbPath: join(dir, 'memory.db') }
}

test('schema v3: v2 库无损迁移到 v3，保留旧数据且 memory 视图暴露 due_at', () => {
  const { dir, dbPath } = tmpDb()
  try {
    const v2 = new DatabaseSync(dbPath)
    v2.exec(`
      CREATE TABLE memory_gist (
        id INTEGER PRIMARY KEY, subject TEXT NOT NULL, predicate TEXT NOT NULL,
        object TEXT NOT NULL, type TEXT NOT NULL, importance REAL DEFAULT 0.5,
        stability REAL NOT NULL, recall_count INTEGER DEFAULT 0, last_recalled TEXT,
        pinned INTEGER DEFAULT 0, status TEXT DEFAULT 'active', forget_stage INTEGER DEFAULT 0,
        forget_since TEXT, valid_to TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE memory_detail (
        id INTEGER PRIMARY KEY, quote TEXT NOT NULL, source_ref TEXT NOT NULL,
        confidence REAL DEFAULT 0.8, valid_from TEXT NOT NULL, superseded_by INTEGER
      );
      CREATE VIEW memory AS
        SELECT g.id, g.subject, g.predicate, g.object, g.type,
               d.source_ref, d.quote, d.confidence, d.valid_from,
               g.valid_to, d.superseded_by,
               g.importance, g.stability, g.recall_count, g.last_recalled,
               g.pinned, g.forget_stage, g.forget_since, g.status, g.created_at
        FROM memory_gist g JOIN memory_detail d ON g.id = d.id;
      CREATE VIRTUAL TABLE memory_fts USING fts5(
        subject, predicate, object,
        content='memory_gist', content_rowid='id', tokenize='trigram'
      );
      CREATE TRIGGER gist_ai AFTER INSERT ON memory_gist BEGIN
        INSERT INTO memory_fts(rowid, subject, predicate, object)
        VALUES (new.id, new.subject, new.predicate, new.object);
      END;
      CREATE TRIGGER gist_ad AFTER DELETE ON memory_gist BEGIN
        INSERT INTO memory_fts(memory_fts, rowid, subject, predicate, object)
        VALUES ('delete', old.id, old.subject, old.predicate, old.object);
      END;
      CREATE TRIGGER gist_au AFTER UPDATE ON memory_gist BEGIN
        INSERT INTO memory_fts(memory_fts, rowid, subject, predicate, object)
        VALUES ('delete', old.id, old.subject, old.predicate, old.object);
        INSERT INTO memory_fts(rowid, subject, predicate, object)
        VALUES (new.id, new.subject, new.predicate, new.object);
      END;
      INSERT INTO memory_gist (id, subject, predicate, object, type, importance, stability, pinned, status, created_at)
        VALUES (1, '用户', '城市', '杭州', 'fact', 0.8, 365, 1, 'active', '2026-12-01T00:00:00.000Z');
      INSERT INTO memory_detail (id, quote, source_ref, confidence, valid_from)
        VALUES (1, '我住在杭州', 'session/old', 0.9, '2026-12-01T00:00:00.000Z');
      PRAGMA user_version = 2;
    `)
    v2.close()

    const store = openMemoryStore(dbPath)
    assert.equal(SCHEMA_VERSION, 4)
    assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 4)
    const row = store.get(1)
    assert.equal(row.object, '杭州')
    assert.equal(row.due_at, null)
    const indexes = store.db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((r) => r.name)
    assert.ok(indexes.includes('idx_gist_type_due'))
    store.close()
  } finally {
    cleanup(dir)
  }
})

test('dynamics: normalizeDueAt 与 commitmentWindowPhase 严格校验 ISO 格式与窗口边界', () => {
  assert.equal(normalizeDueAt(null), null)
  assert.equal(normalizeDueAt('  '), null)
  assert.equal(normalizeDueAt('2026-12-20'), '2026-12-20')
  assert.equal(normalizeDueAt('2026-12-20T09:30:00+08:00'), '2026-12-20T09:30:00+08:00')
  assert.equal(normalizeDueAt('2026-12-20T01:30:00Z'), '2026-12-20T01:30:00Z')
  // 非法日期/格式/类型
  assert.equal(normalizeDueAt('2026-02-30'), undefined)
  assert.equal(normalizeDueAt('2026-13-01'), undefined)
  assert.equal(normalizeDueAt('2026-12-20T25:00:00Z'), undefined)
  assert.equal(normalizeDueAt('next friday'), undefined)
  assert.equal(normalizeDueAt(20261220), undefined)

  // date-only 窗口：24h 前 upcoming → 当天 today → 72h 后 followup → 窗外 null
  assert.equal(commitmentWindowPhase('2026-12-20', '2026-12-18T23:59:59Z'), null)
  assert.equal(commitmentWindowPhase('2026-12-20', '2026-12-19T12:00:00Z'), 'upcoming')
  assert.equal(commitmentWindowPhase('2026-12-20', '2026-12-20T10:00:00Z'), 'today')
  assert.equal(commitmentWindowPhase('2026-12-20', '2026-12-22T12:00:00Z'), 'followup')
  // 带时区偏移 ISO datetime、微秒、Date 对象 now 与非法窗口边界
  assert.equal(normalizeDueAt('2026-12-20T09:30:00.123456+08:00'), '2026-12-20T09:30:00.123456+08:00')
  assert.equal(commitmentWindowPhase('2026-12-20T10:00:00+08:00', '2026-12-20T01:00:00Z'), 'upcoming') // 09:00 CST vs 10:00 CST
  assert.equal(commitmentWindowPhase('2026-12-20T10:00:00+08:00', '2026-12-20T02:00:00Z'), 'today')    // 准点
  assert.equal(commitmentWindowPhase('2026-12-20T10:00:00+08:00', new Date('2026-12-20T02:00:00.500Z')), 'followup')
  assert.equal(commitmentWindowPhase('2026-12-20', '2026-12-20T10:00:00Z', { windowBeforeMs: Number.NaN }), null)
  assert.equal(commitmentWindowPhase('2026-12-20', '2026-12-20T10:00:00Z', { windowAfterMs: -1 }), null)
  // YYYY-MM-DD 本地时区偏移：UTC+8 的 2026-12-20 00:00+08:00 = 2026-12-19 16:00Z
  assert.equal(commitmentWindowPhase('2026-12-20', '2026-12-19T17:00:00Z', { tzOffsetMinutes: 480 }), 'today')
})

test('extract & upsert: commitment 支持合法 due_at、拒收缺/错 due_at、改期触发 supersede', () => {
  const { dir, dbPath } = tmpDb()
  try {
    const prompt = buildExtractPrompt('[用户] 我下周日要去体检', { today: '2026-12-13' })
    assert.ok(prompt.length < 800, `prompt 应保持短小（当前 ${prompt.length}）`)
    assert.ok(prompt.includes('commitment'))
    assert.ok(prompt.includes('2026-12-13'))

    const src = '[用户] 12月20号我要去年度体检，记得提醒我一下'
    const parsedOk = parseFactsJson(JSON.stringify({
      memories: [{
        subject: '用户',
        predicate: '年度体检',
        object: '医院年度体检',
        type: 'commitment',
        due_at: '2026-12-20',
        quote: '12月20号我要去年度体检',
        confidence: 0.9,
      }],
    }), { sourceRef: 'session/c1', sourceText: src })
    assert.equal(parsedOk.memories.length, 1)
    assert.equal(parsedOk.memories[0].due_at, '2026-12-20')

    const parsedMissingDue = parseFactsJson(JSON.stringify({
      memories: [{
        subject: '用户',
        predicate: '年度体检',
        object: '医院年度体检',
        type: 'commitment',
        quote: '12月20号我要去年度体检',
      }],
    }), { sourceRef: 'session/c1', sourceText: src })
    assert.equal(parsedMissingDue.memories.length, 0)
    assert.ok(parsedMissingDue.rejected[0].reason.includes('due_at'))

    const parsedBadDue = parseFactsJson(JSON.stringify({
      memories: [{
        subject: '用户',
        predicate: '年度体检',
        object: '医院年度体检',
        type: 'commitment',
        due_at: '2026-02-30',
        quote: '12月20号我要去年度体检',
      }],
    }), { sourceRef: 'session/c1', sourceText: src })
    assert.equal(parsedBadDue.memories.length, 0)
    assert.ok(parsedBadDue.rejected[0].reason.includes('due_at'))

    // upsert：首次入库 → 同值跳过 → 改期（due_at 变化）触发 supersede
    const store = openMemoryStore(dbPath)
    const r1 = upsertMemories(store, parsedOk.memories, Date.parse('2026-12-13T10:00:00Z'))
    assert.equal(r1.inserted, 1)

    const r2 = upsertMemories(store, parsedOk.memories, Date.parse('2026-12-13T11:00:00Z'))
    assert.equal(r2.skipped, 1)

    const rescheduled = [{ ...parsedOk.memories[0], due_at: '2026-12-22' }]
    const r3 = upsertMemories(store, rescheduled, Date.parse('2026-12-14T10:00:00Z'))
    assert.equal(r3.superseded, 1)

    const cur = store.findCurrent('用户', '年度体检')
    assert.equal(cur.due_at, '2026-12-22')
    assert.equal(store.list().length, 1)
    assert.equal(store.list({ includeSuperseded: true }).length, 2)
    store.close()
  } finally {
    cleanup(dir)
  }
})

test('store: listDueCommitments 仅返回活跃未作废的窗口内 commitment', () => {
  const { dir, dbPath } = tmpDb()
  try {
    const store = openMemoryStore(dbPath)
    assert.throws(() => store.insert({
      subject: '用户', predicate: '约定', object: '体检', type: 'commitment',
      source_ref: 's', quote: '体检',
    }), /due_at/)

    const idToday = store.insert({
      subject: '用户', predicate: '面试', object: '前端终面', type: 'commitment',
      due_at: '2026-12-20', source_ref: 's', quote: '20号去终面',
    })
    const idFar = store.insert({
      subject: '用户', predicate: '体检', object: '年度体检', type: 'commitment',
      due_at: '2026-12-30', source_ref: 's', quote: '30号去体检',
    })
    const idArchived = store.insert({
      subject: '用户', predicate: '旧约', object: '已取消', type: 'commitment',
      due_at: '2026-12-20', source_ref: 's', quote: '20号有旧约',
    })
    store.archiveById(idArchived)

    const due = store.listDueCommitments(Date.parse('2026-12-20T09:00:00Z'))
    assert.deepEqual(due.map((r) => ({ id: r.id, phase: r.phase })), [{ id: idToday, phase: 'today' }])
    assert.ok(idFar > 0)
    store.close()
  } finally {
    cleanup(dir)
  }
})

test('tools: memory_remember 与 memory_revise 读写闭环、现开只读可见、非物理删除', async () => {
  const { dir, dbPath } = tmpDb()
  try {
    const store = openMemoryStore(dbPath)
    const registered = []
    let writeViewCount = 0
    const mockScope = {
      tools: { register: (d) => registered.push(d) },
      systemPrompt: { section: () => {} },
    }
    mountFactMemoryTools(mockScope, () => store, dbPath, join(dir, 'test.log'), {
      onWrite: () => { writeViewCount++ },
    })

    const remember = registered.find((d) => d.name === 'memory_remember')
    const revise = registered.find((d) => d.name === 'memory_revise')
    const recall = registered.find((d) => d.name === 'recall_memory')
    const get = registered.find((d) => d.name === 'memory_get')
    assert.ok(remember && revise && recall && get)

    // 1) 非法 due_at 拒收
    const bad = await remember.execute({
      subject: '用户', predicate: '体检', object: '体检', type: 'commitment',
      due_at: '明天', quote: '明天去体检',
    })
    assert.equal(bad.ok, false)
    assert.equal(bad.action, 'rejected')

    // 2) 记住一条 commitment → 立刻通过现开只读 recall_memory & memory_get 可查
    const ins = await remember.execute({
      subject: '用户', predicate: '出差', object: '去上海开会', type: 'commitment',
      due_at: '2026-12-20', quote: '20号我要去上海出差开会',
    })
    assert.equal(ins.ok, true)
    assert.equal(ins.action, 'inserted')
    assert.equal(writeViewCount, 1)

    const recalled = await recall.execute({ query: '上海开会' })
    assert.equal(recalled.count, 1)
    assert.ok(recalled.text.includes('2026-12-20'))

    const full1 = await get.execute({ id: ins.id })
    assert.equal(full1.found, true)
    assert.ok(full1.text.includes('2026-12-20'))

    // 3) supersede：改期到 2026-12-21，旧记录保留历史链（valid_to 非空 + superseded_by）
    const sup = await revise.execute({
      id: ins.id,
      action: 'supersede',
      new_object: '改到杭州出差',
      new_due_at: '2026-12-21',
      quote: '行程改了，21号去杭州出差',
      reason: '用户改期',
    })
    assert.equal(sup.ok, true)
    assert.equal(sup.action, 'supersede')
    assert.notEqual(sup.id, ins.id)
    assert.equal(store.get(ins.id).valid_to != null, true)
    assert.equal(store.get(ins.id).superseded_by, sup.id)
    assert.equal(store.get(sup.id).due_at, '2026-12-21')

    // 不允许对已作废的旧 id 再次 revise
    const staleRev = await revise.execute({ id: ins.id, action: 'archive' })
    assert.equal(staleRev.ok, false)

    // 4) pin → unpin → archive，再 pin 复活，物理行数始终未减
    const countBefore = store.count()
    const pinnedRes = await revise.execute({ id: sup.id, action: 'pin' })
    assert.equal(pinnedRes.ok, true)
    assert.equal(store.get(sup.id).pinned, 1)

    const archRes = await revise.execute({ id: sup.id, action: 'archive' })
    assert.equal(archRes.ok, true)
    assert.equal(store.get(sup.id).status, 'archived')
    assert.equal(store.get(sup.id).pinned, 0)
    assert.equal(store.count(), countBefore, 'archive 不得物理删除记录')

    const reviveRes = await revise.execute({ id: sup.id, action: 'pin' })
    assert.equal(reviveRes.ok, true)
    assert.equal(store.get(sup.id).status, 'active')
    assert.equal(store.get(sup.id).pinned, 1)
    assert.ok(writeViewCount >= 5)

    store.close()
  } finally {
    cleanup(dir)
  }
})

test('proactive: 到期 commitment 进入候选池，ASCII id、高优选中、消费一次后永不唠叨、缺库降级', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proactive-commit-'))
  try {
    const vault = join(dir, 'VAULT')
    const raw = join(dir, 'RAW')
    const memoryDb = join(dir, 'RUNTIME', 'memory', 'memory.db')
    mkdirSync(join(vault, '02-USER'), { recursive: true })
    mkdirSync(raw, { recursive: true })
    writeFileSync(join(vault, '02-USER', '梗.md'), '# 梗\n\n## 当前已知的梗\n\n## 2026-12-19 - 早安问候\n每天早上互相打个招呼\n', 'utf8')

    // 1) 尚未建库时安全降级，不抛错、不影响其它种子
    const beforeDb = collectSeeds({ vault, raw, memoryDb }, { now: '2026-12-20T09:00:00Z' })
    assert.equal(beforeDb.seeds.some((s) => s.source === 'memory:commitment'), false)
    assert.equal(beforeDb.seeds.length, 1)

    // 2) 写入一条今天到期的 commitment 和一条十天后的未来 commitment
    const store = openMemoryStore(memoryDb)
    const idDue = store.insert({
      subject: '用户',
      predicate: '作品汇报',
      object: '下午三点产品演示',
      type: 'commitment',
      due_at: '2026-12-20',
      source_ref: 'session/p1',
      quote: '20号下午三点要做产品演示',
    })
    store.insert({
      subject: '用户',
      predicate: '元旦旅行',
      object: '去海边看日出',
      type: 'commitment',
      due_at: '2027-01-01',
      source_ref: 'session/p1',
      quote: '元旦去海边',
    })
    store.close()

    // 到期库只读返回 1 条
    assert.equal(readDueCommitments(memoryDb, { now: '2026-12-20T09:00:00Z' }).length, 1)

    const { seeds } = collectSeeds({ vault, raw, memoryDb }, { now: '2026-12-20T09:00:00Z' })
    const commitSeed = seeds.find((s) => s.source === 'memory:commitment')
    assert.ok(commitSeed, '到期 commitment 应进入候选池')
    assert.equal(commitSeed.id, `commitment-${idDue}`)
    assert.match(commitSeed.id, /^[a-zA-Z0-9_-]+$/, 'seed.id 必须是纯 ASCII（per-record key 约束）')
    assert.equal(commitSeed.axis, 'current')
    assert.ok(expandTheme(commitSeed).includes('不要像闹钟'))

    // 即使偏好 relation 轴，COMMITMENT_SOURCE_BONUS 也只略低于跨轴+fresh吗？同分下验证加分存在
    const scored = scoreThemes(seeds, {}, { now: '2026-12-20T09:00:00Z' })
    const commitEntry = scored.find((x) => x.seed.id === commitSeed.id)
    const jokeEntry = scored.find((x) => x.seed.source.startsWith('wiki:'))
    assert.equal(commitEntry.score - jokeEntry.score, COMMITMENT_SOURCE_BONUS)

    const picked = selectTheme(seeds, {}, { now: '2026-12-20T09:00:00Z' })
    assert.equal(picked.seed.id, commitSeed.id)

    // 3) 说完一次（advanceTheme 记入 usedSeeds）后，哪怕在 3 天/冷却后也不会再重复同一条话头
    const themeStates = {
      [commitSeed.id]: advanceTheme(null, commitSeed, '2026-12-20T09:05:00Z'),
    }
    const nextScored = scoreThemes(seeds, themeStates, { now: '2026-12-21T09:00:00Z' })
    assert.equal(nextScored.some((x) => x.seed.id === commitSeed.id), false, 'commitment 说过一次即进入 usedSeeds，不再重复')
  } finally {
    cleanup(dir)
  }
})

test('audit regressions: archived 复写复活、confidence=null 不降为 0、today 透传、未来节点免提前休眠、坏库安全降级', async () => {
  const { dir, dbPath } = tmpDb()
  try {
    // 1) extractFactsFromText 透传 today 给 prompt
    let seenPrompt = ''
    await extractFactsFromText('[用户] 明天去复查', async (p) => { seenPrompt = p; return '{"memories":[]}' }, { today: '2026-12-18' })
    assert.ok(seenPrompt.includes('今日日期：2026-12-18'))

    // 2) 未来 commitment（低 confidence=0.4）在到期窗关闭前不会被 ageMemory 打入 dormant
    const futureAged = ageMemory({
      type: 'commitment',
      due_at: '2026-12-30',
      importance: 0.44,
      stability: 45,
      pinned: 0,
      recall_count: 0,
      created_at: '2026-12-01T00:00:00Z',
    }, Date.parse('2026-12-28T00:00:00Z'))
    assert.equal(futureAged.status, 'active')
    // 超过到期后 72h 且低 R 才允许正常进入 dormant
    const expiredAged = ageMemory({
      type: 'commitment',
      due_at: '2026-10-01',
      importance: 0.44,
      stability: 45,
      pinned: 0,
      recall_count: 0,
      created_at: '2026-09-01T00:00:00Z',
    }, Date.parse('2026-12-28T00:00:00Z'))
    assert.equal(expiredAged.status, 'dormant')

    // 3) memory_remember / upsertMemories：归档后同值重新记住应 supersede 复活为 active，而不是 skipped；confidence=null 保持 0.9
    const store = openMemoryStore(dbPath)
    const registered = []
    mountFactMemoryTools({
      tools: { register: (d) => registered.push(d) },
      systemPrompt: { section: () => {} },
    }, () => store, dbPath, join(dir, 'reg.log'))
    const remember = registered.find((d) => d.name === 'memory_remember')
    const revise = registered.find((d) => d.name === 'memory_revise')

    const rNullConf = await remember.execute({
      subject: '用户', predicate: '体检', object: '医院体检', type: 'commitment',
      due_at: '2026-12-25', quote: '25号医院体检', confidence: null,
    })
    assert.equal(rNullConf.ok, true)
    assert.equal(store.get(rNullConf.id).confidence, 0.9)

    // 同值跳过与 pin 切换
    const rSkip = await remember.execute({
      subject: '用户', predicate: '体检', object: '医院体检', type: 'commitment',
      due_at: '2026-12-25', quote: '25号医院体检',
    })
    assert.equal(rSkip.action, 'skipped')

    const rPinToggle = await remember.execute({
      subject: '用户', predicate: '体检', object: '医院体检', type: 'commitment',
      due_at: '2026-12-25', quote: '25号医院体检', pinned: true,
    })
    assert.equal(rPinToggle.action, 'updated')
    assert.equal(store.get(rNullConf.id).pinned, 1)

    const rUnpin = await revise.execute({ id: rNullConf.id, action: 'unpin' })
    assert.equal(rUnpin.ok, true)
    assert.equal(store.get(rNullConf.id).pinned, 0)

    // 归档后重新记住（同值 + 同 due_at）必须 supersede 复活为 active
    await revise.execute({ id: rNullConf.id, action: 'archive' })
    assert.equal(store.get(rNullConf.id).status, 'archived')

    const revivedViaTool = await remember.execute({
      subject: '用户', predicate: '体检', object: '医院体检', type: 'commitment',
      due_at: '2026-12-25', quote: '还是按原计划25号体检',
    })
    assert.equal(revivedViaTool.ok, true)
    assert.equal(revivedViaTool.action, 'superseded')
    assert.equal(store.get(revivedViaTool.id).status, 'active')
    assert.equal(store.get(rNullConf.id).valid_to != null, true)

    // upsertMemories 对 archived 同值也应 supersede 复活，且非法 confidence 字符串在 memory_remember 拒收
    await revise.execute({ id: revivedViaTool.id, action: 'archive' })
    const revivedViaUpsert = upsertMemories(store, [{
      subject: '用户', predicate: '体检', object: '医院体检', type: 'commitment',
      due_at: '2026-12-25', quote: '确定25号体检', source_ref: 's',
    }])
    assert.equal(revivedViaUpsert.superseded, 1)

    const badConf = await remember.execute({
      subject: '用户', predicate: '测试', object: 'x', type: 'fact',
      quote: 'x', confidence: 'invalid',
    })
    assert.equal(badConf.ok, false)
    assert.equal(badConf.action, 'rejected')

    // revise supersede 省略 new_due_at 时沿用旧 due_at；清空 commitment 的 due_at 必须拒收
    const cur = store.findCurrent('用户', '体检')
    const keepDue = await revise.execute({
      id: cur.id, action: 'supersede', new_object: '改到二院体检', quote: '换到二院体检',
    })
    assert.equal(keepDue.ok, true)
    assert.equal(store.get(keepDue.id).due_at, '2026-12-25')

    const clearDue = await revise.execute({
      id: keepDue.id, action: 'supersede', new_object: '体检', new_due_at: '', quote: '去掉时间',
    })
    assert.equal(clearDue.ok, false)

    store.close()

    // 4) readDueCommitments 对损坏库文件与非法参数路径均安全降级返回 []
    const corruptDb = join(dir, 'corrupt.db')
    writeFileSync(corruptDb, 'not a sqlite file', 'utf8')
    assert.deepEqual(readDueCommitments(corruptDb), [])
    assert.deepEqual(readDueCommitments(12345), [])
  } finally {
    cleanup(dir)
  }
})
