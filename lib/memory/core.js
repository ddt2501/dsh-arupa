/**
 * memory 域宿主无关纯内核 facade（供 `lib/core.js` 与 `lib/mcp/` 复用）。
 * 严禁 re-export `idle-extract.js` / `safety-net.js` 等触碰宿主 `agent-utils.js` 的模块。
 */

export {
  openMemoryStore,
  SCHEMA_VERSION,
  FACT_TYPES,
  normalizeDueAt,
  IMPORTANCE_FLOOR,
  ACTIVE_R_THRESHOLD,
  PROTECT_IMPORTANCE,
  readDueCommitments,
} from './store.js'

export { recallMemories, recallMemoriesDualTower, recallFacts, rankFacts, packGists } from './recall.js'
export { upsertMemories } from './upsert.js'
export { buildFactView, summarizeMemoryTemperature } from './export.js'
