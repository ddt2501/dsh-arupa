/**
 * Arupa 3.0 (Pharos) 宿主无关纯内核出口（`dsh-arupa/core`）。
 *
 * 严格零 DSH / Cordis / UI / `agent-utils.js` / `@deepseek-ai/*` 依赖；
 * 供 MCP、AGY、CLI 及任意 Node 22+ 宿主直连复用（传递闭包由 `test/import-graph.test.js` 锁死）。
 */

export {
  V3_WIKI_DIRS,
  V2_VAULT_DIRS,
  resolvePaths,
  resolveActiveWikiLayout,
} from './paths.js'

export {
  MIGRATION_MANIFEST_VERSION,
  planMigration,
  applyMigration,
  rollbackMigration,
} from './migrate.js'

export {
  createLatentEngine,
  extractUserMessageText,
  LATENT_RUNTIME_VERSION,
} from './latent-engine.js'

export {
  buildWikiView,
  buildPresenceView,
  readLatentManasCycles,
  computeWikiViewFingerprint,
} from './presence.js'

export {
  LATENT_DIM,
  stepLatentState,
  sedimentManasCycle,
  projectLatentSnapshot,
  projectManasSediment,
  renderCollapseProse,
  LatentMemoryRetriever,
  replayLatentEvents,
  formatSelfUtteranceSuffix,
  rollTemperamentSeed,
} from './latent/index.js'

export {
  PERSONA_ROLL_LOCK_FILE,
  FACTORY_RESET_CHALLENGE_FILE,
  isPersonaRollLocked,
  lockPersonaRoll,
  rollPersonaSeedForWorkspace,
  resetFactoryPersona,
} from './persona/core.js'

export {
  openMemoryStore,
  recallMemories,
  upsertMemories,
  buildFactView,
  SCHEMA_VERSION,
} from './memory/core.js'

export {
  createTurnGate,
  createStaticTurnGate,
  assertOwnerTurn,
  assertMemoryReadAllowed,
  assertMemoryWriteAllowed,
  PERMISSION_DENIED_CODE,
  createMemoryToolRegistry,
  createPragmaticEncoderPort,
  createNoopPragmaticEncoder,
  resolveJepaRuntimeDir,
  extractIntrinsic13,
  fuseM3AndPragmaticScores,
} from './ports/core.js'

export {
  withArupaWriterLock,
  resolveAgyTurnGate,
  resolveAgyDataRoot,
  arupaTurnStep,
  deployAgyPlugin,
} from './agy/index.js'

export {
  HEARTBEAT_TURN_MARKER,
  readProactiveState,
  writeProactiveState,
  readSleepBuffer,
  isHeartbeatSyntheticInput,
  runPeriodicMemoryDecay,
  recordProactiveHumanTurn,
  recordProactiveTurnStop,
  collectCrossHostSeeds,
  evaluateHeartbeatTick,
  commitProactiveSpeak,
  ackSleepConsolidation,
  getProactiveStatusView,
  writeSafeWikiNote,
} from './proactive/core.js'
