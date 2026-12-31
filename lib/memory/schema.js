/**
 * 记忆库 Schema 与版本化迁移 —— 存储结构的唯一真相源。
 *
 * ## 分层（v2，token 效率 + 模块化）
 *   - **memory_gist**（轻）：三元组 + 强度/温度字段。排序、召回、老化只用它（窄表）。
 *   - **memory_detail**（重）：原话 quote + 出处 source_ref + 元数据。按 id 才取。
 *   - **memory**（视图）：gist ⋈ detail，向后兼容旧的 `SELECT * FROM memory`。
 *   - **memory_fts**：FTS5 trigram，content=memory_gist，触发器挂在 gist 上。
 *
 * 召回默认只回 gist（~10-20 tok/条），出处只在 memory_get 核对时取 —— 这是 token 效率的根。
 *
 * ## 扩展余地（留足冗余接口）
 *   - 迁移按 user_version 顺序执行；未来加列/加表（如 memory_vector 语义向量、
 *     memory_edge 图关系）只需追加一个 migration 步骤，不破坏既有数据。
 *   - gist/detail 的列划分稳定；新增"召回可见"字段进 gist，"仅核对"字段进 detail。
 *
 * ## 版本
 *   v1：单 memory 表（历史）。
 *   v2：gist/detail 物理分层 + memory 视图。
 *   v3：memory_gist 增加可空 due_at（生活节拍 / commitment 到期节点），绝不复用 valid_to。
 *   v4：新增独立窄表 memory_context(id, ctx_sig BLOB 128B) 存放 V2.3 M2 1-bit TCM 情境指纹，
 *       不改热表与 FTS 触发器，随 memory_gist 级联删除。
 *   v5：新增独立窄表 memory_semantic(id, sem_vec BLOB 768B Float16) 存放 V4 均值中心化 z_sem，
 *       实现事实记忆检索与性格/潜态系统的物理分治（随 memory_gist 级联删除）。
 */

export const SCHEMA_VERSION = 5

/** V2.3 M2：128 字节 1-bit 情境指纹窄表 */
const MEMORY_CONTEXT_TABLE = `
  CREATE TABLE IF NOT EXISTS memory_context (
    id      INTEGER PRIMARY KEY REFERENCES memory_gist(id) ON DELETE CASCADE,
    ctx_sig BLOB NOT NULL CHECK(typeof(ctx_sig) = 'blob' AND length(ctx_sig) = 128)
  );
`

/** V4：768 字节 Float16 均值中心化 z_sem (384D) 窄表 */
const MEMORY_SEMANTIC_TABLE = `
  CREATE TABLE IF NOT EXISTS memory_semantic (
    id      INTEGER PRIMARY KEY REFERENCES memory_gist(id) ON DELETE CASCADE,
    sem_vec BLOB NOT NULL CHECK(typeof(sem_vec) = 'blob' AND length(sem_vec) = 768)
  );
`

/** gist 列（召回/排序/老化/有效性所需） */
const GIST_COLS = `
  id            INTEGER PRIMARY KEY,
  subject       TEXT NOT NULL,
  predicate     TEXT NOT NULL,
  object        TEXT NOT NULL,
  type          TEXT NOT NULL,
  importance    REAL DEFAULT 0.5,
  stability     REAL NOT NULL,
  recall_count  INTEGER DEFAULT 0,
  last_recalled TEXT,
  pinned        INTEGER DEFAULT 0,
  status        TEXT DEFAULT 'active',
  forget_stage  INTEGER DEFAULT 0,
  forget_since  TEXT,
  valid_to      TEXT,
  due_at        TEXT,
  created_at    TEXT NOT NULL
`

/** detail 列（出处/原话/元数据，按 id 才取） */
const DETAIL_COLS = `
  id            INTEGER PRIMARY KEY,
  quote         TEXT NOT NULL,
  source_ref    TEXT NOT NULL,
  confidence    REAL DEFAULT 0.8,
  valid_from    TEXT NOT NULL,
  superseded_by INTEGER
`

/** memory 视图：gist ⋈ detail（保留 v1/v2 列序并向后兼容追加 g.due_at） */
const MEMORY_VIEW = `
  CREATE VIEW IF NOT EXISTS memory AS
  SELECT g.id, g.subject, g.predicate, g.object, g.type,
         d.source_ref, d.quote, d.confidence, d.valid_from,
         g.valid_to, d.superseded_by,
         g.importance, g.stability, g.recall_count, g.last_recalled,
         g.pinned, g.forget_stage, g.forget_since, g.status, g.created_at,
         g.due_at
  FROM memory_gist g JOIN memory_detail d ON g.id = d.id
`

/** FTS5（trigram）+ gist 同步触发器 + 索引 */
const FTS_AND_INDEXES = `
  CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
    subject, predicate, object,
    content='memory_gist', content_rowid='id', tokenize='trigram'
  );
  CREATE TRIGGER IF NOT EXISTS gist_ai AFTER INSERT ON memory_gist BEGIN
    INSERT INTO memory_fts(rowid, subject, predicate, object)
    VALUES (new.id, new.subject, new.predicate, new.object);
  END;
  CREATE TRIGGER IF NOT EXISTS gist_ad AFTER DELETE ON memory_gist BEGIN
    INSERT INTO memory_fts(memory_fts, rowid, subject, predicate, object)
    VALUES ('delete', old.id, old.subject, old.predicate, old.object);
  END;
  CREATE TRIGGER IF NOT EXISTS gist_au AFTER UPDATE ON memory_gist BEGIN
    INSERT INTO memory_fts(memory_fts, rowid, subject, predicate, object)
    VALUES ('delete', old.id, old.subject, old.predicate, old.object);
    INSERT INTO memory_fts(rowid, subject, predicate, object)
    VALUES (new.id, new.subject, new.predicate, new.object);
  END;
  CREATE INDEX IF NOT EXISTS idx_gist_sp ON memory_gist(subject, predicate);
  CREATE INDEX IF NOT EXISTS idx_gist_status ON memory_gist(status, forget_stage);
  CREATE INDEX IF NOT EXISTS idx_gist_type_due ON memory_gist(type, due_at);
`

/** v3 → v4：幂等创建 memory_context 窄表（128B 1-bit TCM 情境指纹） */
function migrateV3toV4(db) {
  db.exec(MEMORY_CONTEXT_TABLE)
}

/** v4 → v5：幂等创建 memory_semantic 窄表（768B Float16 384D z_sem） */
function migrateV4toV5(db) {
  db.exec(MEMORY_SEMANTIC_TABLE)
}

/** 全新库：直接建 v5 结构 */
function createV5Fresh(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS memory_gist (${GIST_COLS});`)
  db.exec(`CREATE TABLE IF NOT EXISTS memory_detail (${DETAIL_COLS});`)
  db.exec(MEMORY_VIEW)
  db.exec(FTS_AND_INDEXES)
  migrateV3toV4(db)
  migrateV4toV5(db)
}

/** v1 → v2：拆单表为 gist/detail，保留全部数据，memory 降为视图 */
function migrateV1toV2(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS memory_gist (${GIST_COLS});`)
  db.exec(`CREATE TABLE IF NOT EXISTS memory_detail (${DETAIL_COLS});`)
  db.exec(`
    INSERT INTO memory_gist
      (id, subject, predicate, object, type, importance, stability, recall_count,
       last_recalled, pinned, status, forget_stage, forget_since, valid_to, created_at)
    SELECT id, subject, predicate, object, type, importance, stability, recall_count,
       last_recalled, pinned, status, forget_stage, forget_since, valid_to, created_at
    FROM memory;
  `)
  db.exec(`
    INSERT INTO memory_detail
      (id, quote, source_ref, confidence, valid_from, superseded_by)
    SELECT id, quote, source_ref, confidence, valid_from, superseded_by
    FROM memory;
  `)
  // 拆完再拆旧结构（视图要占用 memory 这个名字，必须先 drop 旧表）
  db.exec(`
    DROP TRIGGER IF EXISTS memory_ai;
    DROP TRIGGER IF EXISTS memory_ad;
    DROP TRIGGER IF EXISTS memory_au;
    DROP TABLE IF EXISTS memory_fts;
    DROP TABLE IF EXISTS memory;
  `)
  db.exec(MEMORY_VIEW)
  db.exec(FTS_AND_INDEXES)
}

/** v2 → v3：为 memory_gist 幂等加 due_at 列并刷新 memory 视图与索引 */
function migrateV2toV3(db) {
  const cols = db.prepare('PRAGMA table_info(memory_gist)').all().map((c) => c.name)
  if (!cols.includes('due_at')) {
    db.exec('ALTER TABLE memory_gist ADD COLUMN due_at TEXT;')
  }
  db.exec('DROP VIEW IF EXISTS memory;')
  db.exec(MEMORY_VIEW)
  db.exec('CREATE INDEX IF NOT EXISTS idx_gist_type_due ON memory_gist(type, due_at);')
}

/**
 * 幂等迁移：按 user_version 分派（事务原子提交，失败回滚不留半迁移态）。
 *   0（全新）→ 建 v4；1 → 迁 v2→v3→v4；2 → 迁 v3→v4；3 → 迁 v4；≥4 → 无操作。
 */
export function migrate(db) {
  const ver = db.prepare('PRAGMA user_version').get().user_version
  if (ver >= SCHEMA_VERSION) return
  if (ver !== 0 && ver !== 1 && ver !== 2 && ver !== 3 && ver !== 4) {
    throw new Error(`memory schema: 未知版本 ${ver}，无法迁移到 ${SCHEMA_VERSION}`)
  }
  db.exec('BEGIN')
  try {
    if (ver === 0) {
      createV5Fresh(db)
    } else if (ver === 1) {
      migrateV1toV2(db)
      migrateV2toV3(db)
      migrateV3toV4(db)
      migrateV4toV5(db)
    } else if (ver === 2) {
      migrateV2toV3(db)
      migrateV3toV4(db)
      migrateV4toV5(db)
    } else if (ver === 3) {
      migrateV3toV4(db)
      migrateV4toV5(db)
    } else {
      migrateV4toV5(db)
    }
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    db.exec('COMMIT')
  } catch (err) {
    try { db.exec('ROLLBACK') } catch { /* ignore rollback errors */ }
    throw err
  }
}