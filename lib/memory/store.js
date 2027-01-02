/**
 * SQLite 事实记忆存储 —— repository facade（v2 分层）。
 *
 * 设计纲领见 vault `05-PROJECTS/记忆系统升级-PRD.md`。一句话：
 *   SQLite 是记忆的**唯一权威**；wiki 是从记忆抽象出的人格材料（源与流）。
 *
 * ## 分层（见 schema.js）
 *   memory_gist（轻，召回/排序/老化）+ memory_detail（重，出处/原话）+ memory 视图（兼容）。
 *   本模块是数据访问层（repository）：只管存取，不含排序/召回策略（那些在 recall/retrieval）。
 *
 * ## 为什么 node:sqlite
 *   Node 22.5+ 内置（桌面 Node 24，SQLite 3.54.0），零原生依赖。WAL + busy_timeout
 *   跨进程读写已实测。
 *
 * ## 公共 API（稳定，供 upsert/export/recall/tools/测试复用）
 *   insert / get / getGist / getDetail / supersede / search / listGists /
 *   reinforceById / decayBatch / findCurrent / list / count / close。
 *   动力学纯函数与 SCHEMA_VERSION 从本模块 re-export（历史调用方兼容）。
 */

import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { migrate, SCHEMA_VERSION } from './schema.js'
import {
  decodeFloat16Blob,
  encodeFloat16Blob,
  JEPA_V4_SEM_DIM,
  SEM_VEC_FLOAT16_BYTES,
} from '../latent/index.js'
import {
  TYPE_STABILITY, DEFAULT_STABILITY, IMPORTANCE_FLOOR, initialImportance, retrievability, reinforce, ageMemory,
  normalizeDueAt, commitmentWindowPhase, commitmentBoundsMs,
} from './dynamics.js'

// re-export：历史调用方（测试 / recall / export）从 store.js 取这些，保持兼容
export { SCHEMA_VERSION } from './schema.js'
export {
  FACT_TYPES, TYPE_STABILITY, DEFAULT_STABILITY, STABILITY_CAP, IMPORTANCE_FLOOR,
  ACTIVE_R_THRESHOLD, PROTECT_IMPORTANCE,
  initialImportance, daysSince, retrievability, reinforce, ageMemory,
  normalizeDueAt, commitmentWindowPhase,
} from './dynamics.js'

/**
 * 打开（必要时创建 + 迁移）记忆库。
 *
 * ⚠️ 打开失败必须**关闭句柄**（2026-11-28 修 P1-3）：
 *   `new DatabaseSync()` 成功之后，`PRAGMA` / `migrate()` / 首批 `prepare()` 任何一步抛错，
 *   旧实现直接抛出去、句柄留给 GC ⇒ Windows 上文件被占住（`rmSync` 报 EPERM）、
 *   重试打开会撞锁；GC 时机不确定，等于**泄漏一个 SQLite 连接**。
 *   ⇒ 现在 open 之后的所有初始化都包在 try 里，失败先 `close()` 再把原错误抛出去。
 *
 * @param {string} dbPath
 * @param {object} [opts]
 * @param {boolean} [opts.readonly] - 只读打开（不迁移，库须已存在）
 */
export function openMemoryStore(dbPath, opts = {}) {
  if (!dbPath) throw new Error('openMemoryStore: dbPath required')
  const readonly = opts.readonly === true
  if (!readonly) mkdirSync(dirname(dbPath), { recursive: true })
  let db = null
  try {
    db = readonly ? new DatabaseSync(dbPath, { readOnly: true }) : new DatabaseSync(dbPath)
    db.exec('PRAGMA busy_timeout = 5000')
    if (!readonly) {
      db.exec('PRAGMA journal_mode = WAL')
      db.exec('PRAGMA foreign_keys = ON')
      migrate(db)
    }
    // prepare 也可能抛（坏 schema / 缺列）⇒ 同样要关句柄
    return createStore(db)
  } catch (err) {
    try {
      db?.close()
    } catch {
      // 关闭失败不掩盖**原始错误**（原错误才是要排查的那个）
    }
    throw err
  }
}

const CONTEXT_SIG_BYTES = 128

/** 校验并归一 128 字节 1-bit 情境指纹（null/undefined 允许缺省；非法形状直接拒收） */
function normalizeContextSig(sig) {
  if (sig == null) return null
  if (sig instanceof Uint8Array && sig.byteLength === CONTEXT_SIG_BYTES) {
    return new Uint8Array(sig.buffer, sig.byteOffset, sig.byteLength)
  }
  throw new Error(`memory.store: ctx_sig 必须为 ${CONTEXT_SIG_BYTES} 字节 Uint8Array`)
}

/** 校验并归一 768 字节 Float16 384D z_sem 向量（支持 Uint8Array(768) 或 Float32Array/number[](384)） */
function normalizeSemanticVecBlob(vec) {
  if (vec == null) return null
  if (vec instanceof Uint8Array && vec.byteLength === SEM_VEC_FLOAT16_BYTES) {
    return new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength)
  }
  if ((Array.isArray(vec) || vec instanceof Float32Array || vec instanceof Float64Array) && vec.length === JEPA_V4_SEM_DIM) {
    return encodeFloat16Blob(vec)
  }
  throw new Error(`memory.store: sem_vec 必须为 ${SEM_VEC_FLOAT16_BYTES} 字节 Uint8Array 或 ${JEPA_V4_SEM_DIM}D 向量`)
}

/**
 * 在已打开、已迁移的句柄上准备语句并返回 store 对象。
 *
 * 单独拆出来是为了让 `openMemoryStore` 的 try/catch 能覆盖
 * "migrate 成功之后、首批 prepare 失败"这条路径（否则句柄泄漏）。
 *
 * @param {import('node:sqlite').DatabaseSync} db
 */
function createStore(db) {
  // 可重入事务：supersede 包 insert，两者都用 tx ⇒ 嵌套调用只在最外层 BEGIN/COMMIT。
  //
  // 原子性（2026-11-28 修 P3）：
  //   - txDepth 只在 finally 里减一次 ⇒ COMMIT 失败不会再双重减到 -1（旧 bug：
  //     成功路径先减一次、COMMIT 抛错进 catch 再减一次 ⇒ depth=-1 ⇒ 永不再 BEGIN）。
  //   - COMMIT 失败 ⇒ 事务通常仍开着 ⇒ catch 里 ROLLBACK 关闭它，depth 归零，
  //     下次 insert 照常 BEGIN（无孤儿 gist：insert 的 gist+detail 同事务，整体回滚）。
  //   - ROLLBACK 也失败 ⇒ 事务状态未知（长连接可能留 stale 快照）⇒ 标记句柄失效，
  //     后续 tx 直接抛错，绝不静默在无事务/脏状态下继续写。
  const dataVersionStmt = db.prepare('PRAGMA data_version')
  const totalChangesStmt = db.prepare('SELECT total_changes() AS c')
  const getDataVersion = () => Number(dataVersionStmt.get()?.data_version ?? 0)
  const getTotalChanges = () => Number(totalChangesStmt.get()?.c ?? 0)
  let contentRevision = 0
  let nonContentDelta = 0
  let pendingContentBump = false
  let outerTxBeforeChanges = 0

  let txDepth = 0
  let txBroken = false
  const tx = (fn) => {
    if (txBroken) {
      throw new Error('memory.store: 事务句柄已失效（上次 ROLLBACK 失败），请重开记忆库')
    }
    const outermost = txDepth === 0
    if (outermost) {
      pendingContentBump = false
      outerTxBeforeChanges = getTotalChanges()
      db.exec('BEGIN')
    }
    txDepth++
    try {
      const r = fn()
      if (outermost) {
        db.exec('COMMIT')   // 失败 ⇒ 进 catch 回滚（事务仍开着）
        if (pendingContentBump) {
          contentRevision++
          pendingContentBump = false
        }
      }
      return r
    } catch (e) {
      if (outermost) {
        pendingContentBump = false
        try {
          db.exec('ROLLBACK')
        } catch (rollbackErr) {
          // ROLLBACK 失败 ⇒ 事务可能没关闭，状态未知 ⇒ 句柄失效，避免 stale 读/脏写。
          txBroken = true
          console.error('[dsh-arupa] store.tx ROLLBACK failed（句柄已失效，需重开库）:', rollbackErr)
        }
        // SQLite 的 total_changes() 不会随 ROLLBACK 回退，在此补偿消除失败事务的假阳性漂移
        const afterRb = getTotalChanges()
        if (afterRb > outerTxBeforeChanges) nonContentDelta += (afterRb - outerTxBeforeChanges)
      }
      throw e
    } finally {
      txDepth--   // 恰好一次：成功/失败/COMMIT 失败都归位
    }
  }

  const insGist = db.prepare(`
    INSERT INTO memory_gist
      (subject, predicate, object, type, importance, stability, pinned, valid_to, due_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
  `)
  const insDetail = db.prepare(`
    INSERT INTO memory_detail
      (id, quote, source_ref, confidence, valid_from)
    VALUES (?, ?, ?, ?, ?)
  `)
  // 兼容只读打开尚未迁移的 v3 旧库：缺表时不 prepare，相关读写自动优雅降级。
  const hasContextTable = Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_context'").get(),
  )
  const insContextStmt = hasContextTable
    ? db.prepare('INSERT OR REPLACE INTO memory_context (id, ctx_sig) VALUES (?, ?)')
    : null
  const getContextStmt = hasContextTable
    ? db.prepare('SELECT ctx_sig FROM memory_context WHERE id = ?')
    : null
  const delContextStmt = hasContextTable
    ? db.prepare('DELETE FROM memory_context WHERE id = ?')
    : null
  // V4：768B Float16 z_sem 语义窄表（兼容只读打开 v3/v4 旧库，优雅降级）
  const hasSemanticTable = Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_semantic'").get(),
  )
  const insSemanticStmt = hasSemanticTable
    ? db.prepare('INSERT OR REPLACE INTO memory_semantic (id, sem_vec) VALUES (?, ?)')
    : null
  const getSemanticStmt = hasSemanticTable
    ? db.prepare('SELECT sem_vec FROM memory_semantic WHERE id = ?')
    : null
  const delSemanticStmt = hasSemanticTable
    ? db.prepare('DELETE FROM memory_semantic WHERE id = ?')
    : null
  const runNonContent = (fn) => {
    const before = getTotalChanges()
    try {
      return fn()
    } finally {
      const after = getTotalChanges()
      if (after > before) nonContentDelta += (after - before)
    }
  }

  /**
   * 入库一条记忆。强制出处：subject/predicate/object/type/source_ref/quote 任一为空 ⇒ 拒收。
   * commitment 类型额外要求合法 ISO due_at。
   * @returns {number} 新 id
   */
  function insert(mem, now = Date.now()) {
    for (const k of ['subject', 'predicate', 'object', 'type', 'source_ref', 'quote']) {
      if (!String(mem?.[k] ?? '').trim()) {
        throw new Error(`memory.insert: 缺少必填字段 ${k}（无原话/出处不入库）`)
      }
    }
    const type = String(mem.type)
    const dueAt = normalizeDueAt(mem.due_at)
    if (dueAt === undefined) {
      throw new Error(`memory.insert: due_at 格式非法（须为 ISO 日期或时间）: ${String(mem.due_at)}`)
    }
    if (type === 'commitment' && !dueAt) {
      throw new Error('memory.insert: commitment 类型必须提供合法 ISO due_at')
    }
    const iso = new Date(now).toISOString()
    const confidence = Number.isFinite(mem.confidence) ? mem.confidence : 0.8
    const importance = Number.isFinite(mem.importance) ? mem.importance : initialImportance(confidence)
    const stability = Number(mem.stability || TYPE_STABILITY[type] || DEFAULT_STABILITY)
    const pinned = mem.pinned != null ? (mem.pinned ? 1 : 0) : (type === 'fact' ? 1 : 0)
    const ctxSig = normalizeContextSig(mem?.ctx_sig)
    const semVecBlob = normalizeSemanticVecBlob(mem?.sem_vec)
    return tx(() => {
      const r = insGist.run(String(mem.subject), String(mem.predicate), String(mem.object), type, importance, stability, pinned, dueAt, iso)
      const rowId = Number(r.lastInsertRowid)
      insDetail.run(rowId, String(mem.quote), String(mem.source_ref), confidence, mem.valid_from || iso)
      if (ctxSig && insContextStmt) insContextStmt.run(rowId, ctxSig)
      if (semVecBlob && insSemanticStmt) insSemanticStmt.run(rowId, semVecBlob)
      pendingContentBump = true
      return rowId
    })
  }

  const getStmt = db.prepare('SELECT * FROM memory WHERE id = ?')
  const getGistStmt = db.prepare('SELECT * FROM memory_gist WHERE id = ?')
  const getDetailStmt = db.prepare('SELECT * FROM memory_detail WHERE id = ?')
  const get = (id) => getStmt.get(id) ?? null
  const getGist = (id) => getGistStmt.get(id) ?? null
  const getDetail = (id) => getDetailStmt.get(id) ?? null

  /** 作废旧记忆并以新记忆取代（保留历史）。@returns {number} 新 id */
  function supersede(oldId, newMem, now = Date.now()) {
    return tx(() => {
      const id = insert(newMem, now)
      db.prepare('UPDATE memory_gist SET valid_to = ? WHERE id = ?').run(new Date(now).toISOString(), oldId)
      db.prepare('UPDATE memory_detail SET superseded_by = ? WHERE id = ?').run(id, oldId)
      pendingContentBump = true
      return id
    })
  }

  const ftsStmt = db.prepare(`
    SELECT g.*, d.quote, d.source_ref, d.confidence, d.valid_from, d.superseded_by, f.rank AS fts_rank
    FROM memory_fts f JOIN memory_gist g ON g.id = f.rowid JOIN memory_detail d ON d.id = g.id
    WHERE memory_fts MATCH ? ORDER BY f.rank LIMIT ?
  `)
  const likeStmt = db.prepare(`
    SELECT g.*, d.quote, d.source_ref, d.confidence, d.valid_from, d.superseded_by
    FROM memory_gist g JOIN memory_detail d ON d.id = g.id
    WHERE g.subject LIKE ? OR g.predicate LIKE ? OR g.object LIKE ? LIMIT ?
  `)

  /** 全文检索（FTS5 trigram + LIKE 兜底），返回全量行 + 可召回度 r。供 memory_get/浏览。 */
  function search(query, { limit = 20, now = Date.now() } = {}) {
    const q = String(query ?? '').trim()
    if (!q) return []
    const map = new Map()
    if ([...q].length >= 3) {
      try {
        const phrase = `"${q.replace(/"/g, '""')}"`
        for (const row of ftsStmt.all(phrase, limit)) map.set(row.id, row)
      } catch { /* MATCH 异常 ⇒ LIKE 仍跑 */ }
    }
    const pat = `%${q}%`
    for (const row of likeStmt.all(pat, pat, pat, limit)) if (!map.has(row.id)) map.set(row.id, row)
    return [...map.values()].map((row) => ({ ...row, r: retrievability(row, now) }))
  }

  /**
   * 轻量 gist 列表（召回专用，token  efficient）：只取 gist 列，不 join detail。
   * @param {object} [f]
   * @param {boolean} [f.includeSuperseded=false]
   */
  function listGists({ includeSuperseded = false } = {}) {
    const sql = includeSuperseded
      ? 'SELECT * FROM memory_gist ORDER BY id'
      : 'SELECT * FROM memory_gist WHERE valid_to IS NULL ORDER BY id'
    return db.prepare(sql).all()
  }

  /** 命中强化并写回 gist。返回更新后的全量行。 */
  function reinforceById(id, now = Date.now()) {
    const g = getGist(id)
    if (!g) return null
    const patch = reinforce(g, now)
    // 使用实测 total_changes() 差值精确抵消 FTS5 AFTER UPDATE 全列触发器的放大写入（+9）
    runNonContent(() => {
      db.prepare('UPDATE memory_gist SET importance=?, stability=?, recall_count=?, last_recalled=? WHERE id=?')
        .run(patch.importance, patch.stability, patch.recall_count, patch.last_recalled, id)
    })
    return get(id)
  }

  /** 周期老化批处理（lint 用）：对非 archived gist 推进 status/stage + 折半 recall_count。 */
  function decayBatch(now = Date.now()) {
    const rows = db.prepare("SELECT * FROM memory_gist WHERE status != 'archived'").all()
    const upd = db.prepare('UPDATE memory_gist SET status=?, forget_stage=?, forget_since=?, recall_count=? WHERE id=?')
    let archivedAny = false
    const before = getTotalChanges()
    const n = tx(() => {
      let count = 0
      for (const g of rows) {
        const p = ageMemory(g, now)
        if (p.status === 'archived' && g.status !== 'archived') {
          archivedAny = true
          pendingContentBump = true
        }
        upd.run(p.status, p.forget_stage, p.forget_since, p.recall_count, g.id)
        count++
      }
      return count
    })
    if (!archivedAny) {
      const after = getTotalChanges()
      if (after > before) nonContentDelta += (after - before)
    }
    return n
  }

  const findCurrentStmt = db.prepare(
    'SELECT * FROM memory WHERE subject = ? AND predicate = ? AND valid_to IS NULL ORDER BY id DESC LIMIT 1'
  )
  const findCurrent = (subject, predicate) => findCurrentStmt.get(subject, predicate) ?? null

  /** 全量行列表（视图，兼容 export/upsert/测试）。 */
  const list = ({ status, includeSuperseded = false } = {}) => {
    let sql = 'SELECT * FROM memory'
    const where = []
    const args = []
    if (status) { where.push('status = ?'); args.push(status) }
    if (!includeSuperseded) { where.push('valid_to IS NULL') }
    if (where.length) sql += ' WHERE ' + where.join(' AND ')
    sql += ' ORDER BY id'
    return db.prepare(sql).all(...args)
  }

  /** 非物理删除归档（置 archived + stage=3 + 取消钉住；记录与原话永久保留）。 */
  function archiveById(id, now = Date.now()) {
    let transitioned = false
    const before = getTotalChanges()
    const row = tx(() => {
      const g = getGist(id)
      if (!g || g.valid_to != null) return null
      const iso = new Date(now).toISOString()
      if (g.status !== 'archived') {
        transitioned = true
        pendingContentBump = true
      }
      db.prepare(
        "UPDATE memory_gist SET status = 'archived', forget_stage = 3, forget_since = COALESCE(forget_since, ?), pinned = 0 WHERE id = ?"
      ).run(iso, id)
      return get(id)
    })
    if (!transitioned) {
      // 在 COMMIT 后测量 total_changes() 差值，精确抵消 FTS5 延迟刷新写入
      const after = getTotalChanges()
      if (after > before) nonContentDelta += (after - before)
    }
    return row
  }

  /** 钉住或取消钉住（pinned=1 时同时恢复 active 并清空遗忘阶段）。 */
  function setPinnedById(id, pinned) {
    let restored = false
    const before = getTotalChanges()
    const row = tx(() => {
      const g = getGist(id)
      if (!g || g.valid_to != null) return null
      if (pinned) {
        if (g.status === 'archived') {
          restored = true
          pendingContentBump = true
        }
        db.prepare("UPDATE memory_gist SET pinned = 1, status = 'active', forget_stage = 0, forget_since = NULL WHERE id = ?").run(id)
      } else {
        db.prepare('UPDATE memory_gist SET pinned = 0 WHERE id = ?').run(id)
      }
      return get(id)
    })
    if (!restored) {
      // 在 COMMIT 后测量 total_changes() 差值，精确抵消 FTS5 延迟刷新写入
      const after = getTotalChanges()
      if (after > before) nonContentDelta += (after - before)
    }
    return row
  }

  /** 查询处于提醒/回响时间窗内的活跃 commitment（按真实时间排序，排除已作废/已归档）。 */
  function listDueCommitments(now = Date.now(), opts = {}) {
    const rows = db.prepare(`
      SELECT * FROM memory
      WHERE type = 'commitment' AND status = 'active' AND valid_to IS NULL AND due_at IS NOT NULL
      ORDER BY id ASC
    `).all()
    const out = []
    for (const row of rows) {
      const phase = commitmentWindowPhase(row.due_at, now, opts)
      if (phase) {
        const bounds = commitmentBoundsMs(normalizeDueAt(row.due_at), opts.tzOffsetMinutes)
        out.push({ ...row, phase, _sortMs: bounds?.startMs ?? 0 })
      }
    }
    out.sort((a, b) => a._sortMs - b._sortMs || a.id - b.id)
    return out.map(({ _sortMs, ...rest }) => rest)
  }

  const setContextSig = (id, sig) => {
    if (!Number.isInteger(id) || id <= 0) throw new Error(`memory.setContextSig: 非法 id ${String(id)}`)
    const ctxSig = normalizeContextSig(sig)
    if (!ctxSig) throw new Error('memory.setContextSig: ctx_sig 不能为空')
    if (!insContextStmt) return false
    runNonContent(() => insContextStmt.run(id, ctxSig))
    return true
  }

  const getContextSig = (id) => {
    if (!getContextStmt || !Number.isInteger(id) || id <= 0) return null
    const row = getContextStmt.get(id)
    if (!row?.ctx_sig || row.ctx_sig.byteLength !== CONTEXT_SIG_BYTES) return null
    return new Uint8Array(row.ctx_sig)
  }

  const getContextSigs = (ids) => {
    const out = new Map()
    if (!hasContextTable || !Array.isArray(ids) || !ids.length) return out
    const unique = [...new Set(ids.filter((x) => Number.isInteger(x) && x > 0))]
    if (!unique.length) return out
    const CHUNK = 200
    for (let i = 0; i < unique.length; i += CHUNK) {
      const slice = unique.slice(i, i + CHUNK)
      const placeholders = slice.map(() => '?').join(',')
      const rows = db.prepare(`SELECT id, ctx_sig FROM memory_context WHERE id IN (${placeholders})`).all(...slice)
      for (const row of rows) {
        if (row?.ctx_sig && row.ctx_sig.byteLength === CONTEXT_SIG_BYTES) {
          out.set(row.id, new Uint8Array(row.ctx_sig))
        }
      }
    }
    return out
  }

  const deleteContextSig = (id) => {
    if (!delContextStmt || !Number.isInteger(id) || id <= 0) return false
    runNonContent(() => delContextStmt.run(id))
    return true
  }

  const setSemanticVec = (id, vecOrBlob) => {
    if (!Number.isInteger(id) || id <= 0) throw new Error(`memory.setSemanticVec: 非法 id ${String(id)}`)
    const blob = normalizeSemanticVecBlob(vecOrBlob)
    if (!blob) throw new Error('memory.setSemanticVec: sem_vec 不能为空')
    if (!insSemanticStmt) return false
    runNonContent(() => insSemanticStmt.run(id, blob))
    return true
  }

  const getSemanticVec = (id) => {
    if (!getSemanticStmt || !Number.isInteger(id) || id <= 0) return null
    const row = getSemanticStmt.get(id)
    if (!row?.sem_vec || row.sem_vec.byteLength !== SEM_VEC_FLOAT16_BYTES) return null
    return new Uint8Array(row.sem_vec)
  }

  const getSemanticVecFloat32 = (id) => {
    const blob = getSemanticVec(id)
    return blob ? decodeFloat16Blob(blob, JEPA_V4_SEM_DIM) : null
  }

  const getSemanticVecs = (ids) => {
    const out = new Map()
    if (!hasSemanticTable || !Array.isArray(ids) || !ids.length) return out
    const unique = [...new Set(ids.filter((x) => Number.isInteger(x) && x > 0))]
    if (!unique.length) return out
    const CHUNK = 200
    for (let i = 0; i < unique.length; i += CHUNK) {
      const slice = unique.slice(i, i + CHUNK)
      const placeholders = slice.map(() => '?').join(',')
      const rows = db.prepare(`SELECT id, sem_vec FROM memory_semantic WHERE id IN (${placeholders})`).all(...slice)
      for (const row of rows) {
        if (row?.sem_vec && row.sem_vec.byteLength === SEM_VEC_FLOAT16_BYTES) {
          const decoded = decodeFloat16Blob(new Uint8Array(row.sem_vec), JEPA_V4_SEM_DIM)
          if (decoded) out.set(row.id, decoded)
        }
      }
    }
    return out
  }

  const deleteSemanticVec = (id) => {
    if (!delSemanticStmt || !Number.isInteger(id) || id <= 0) return false
    runNonContent(() => delSemanticStmt.run(id))
    return true
  }

  const count = () => db.prepare('SELECT count(*) c FROM memory_gist').get().c
  const activeCountStmt = db.prepare(
    "SELECT count(*) c FROM memory_gist WHERE valid_to IS NULL AND COALESCE(status, 'active') != 'archived'",
  )
  const activeSigCountStmt = hasContextTable
    ? db.prepare(
        "SELECT count(*) c FROM memory_context mc JOIN memory_gist g ON g.id = mc.id WHERE g.valid_to IS NULL AND COALESCE(g.status, 'active') != 'archived'",
      )
    : null
  const getContextSigStats = () => ({
    activeFactCount: Number(activeCountStmt.get()?.c ?? 0),
    contextSigCount: activeSigCountStmt ? Number(activeSigCountStmt.get()?.c ?? 0) : 0,
  })
  const activeGistRowsStmt = db.prepare(`
    SELECT id, subject, predicate, object
    FROM memory_gist
    WHERE valid_to IS NULL AND COALESCE(status, 'active') != 'archived'
    ORDER BY id ASC
  `)
  // O(1) 活跃集合修订签名（零全表扫描、零 SQLite schema 变更）：
  //   - PRAGMA data_version 捕获跨连接/跨进程写入；
  //   - contentRevision 显式追踪影响活跃文本/活跃集合的 store 写操作；
  //   - total_changes() - nonContentDelta 捕获绕过 store 的同连接原生 SQL 写操作，
  //     同时通过实测差值精确抵消 reinforce/pin/ctx_sig 触发的 FTS5 放大写入。
  const activeRevision = () => `${getDataVersion()}:${contentRevision}:${getTotalChanges() - nonContentDelta}`
  const listActiveGistTexts = () => activeGistRowsStmt.all()
    .map((r) => `${r.subject ?? ''} ${r.predicate ?? ''} ${r.object ?? ''}`.trim())
    .filter(Boolean)

  const setImportanceStmt = db.prepare('UPDATE memory_gist SET importance = ? WHERE id = ? AND valid_to IS NULL')
  function setImportanceById(id, importance) {
    if (!Number.isInteger(id) || id <= 0) throw new Error(`memory.setImportanceById: 非法 id ${String(id)}`)
    if (typeof importance !== 'number' || !Number.isFinite(importance)) {
      throw new Error(`memory.setImportanceById: 非法 importance ${String(importance)}`)
    }
    const clamped = Math.min(1, Math.max(IMPORTANCE_FLOOR, importance))
    let changed = 0
    runNonContent(() => {
      changed = setImportanceStmt.run(clamped, id).changes
    })
    return changed > 0
  }

  return {
    db, insert, get, getGist, getDetail, supersede, search, listGists,
    reinforceById, decayBatch, findCurrent, list, count, activeRevision, listActiveGistTexts,
    archiveById, setPinnedById, setImportanceById, listDueCommitments,
    setContextSig, getContextSig, getContextSigs, deleteContextSig, getContextSigStats,
    setSemanticVec, getSemanticVec, getSemanticVecFloat32, getSemanticVecs, deleteSemanticVec,
    close: () => db.close(),
  }
}

/**
 * 现开只读连接读取当前到期窗口内的 commitment（用于跨子系统只读消费，如主动搭讪候选池）。
 * 库不存在、未迁移或读取异常时安全返回 []，不阻塞调用方。
 *
 * @param {string|null|undefined} dbPath
 * @param {object} [opts]
 * @returns {Array<object>}
 */
export function readDueCommitments(dbPath, opts = {}) {
  let store = null
  try {
    if (!dbPath || typeof dbPath !== 'string' || !existsSync(dbPath)) return []
    store = openMemoryStore(dbPath, { readonly: true })
    return store.listDueCommitments(opts.now, opts)
  } catch {
    return []
  } finally {
    try { store?.close() } catch { /* ignore */ }
  }
}

/** 进程内当前记忆库句柄（挂载时设，召回工具读）。卸载置 null。 */
let currentStore = null
export function setFactMemoryStore(store) { currentStore = store ?? null }
export function getFactMemoryStore() { return currentStore }