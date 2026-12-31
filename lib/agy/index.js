/**
 * Arupa 3.0 AGY 域 facade（`dsh-arupa/agy`）。
 * 零外部依赖、零 DSH/Cordis/`agent-utils.js` 依赖、零反向 `lib/mcp` 依赖。
 */

export {
  WRITER_LOCK_FILE,
  HOOK_CURSOR_FILE,
  ensureSafeDir,
  isHoldingArupaWriterLock,
  isPidAliveStrict,
  withArupaWriterLock,
  withArupaWriterLockSync,
  readHookCursor,
  hasTurnKey,
  hasStopKey,
  recordHookTurnKey,
} from './turn-lock.js'

export {
  resolveAgyTurnGate,
  resolveAgyDataRoot,
  detectClientSurface,
} from './env-gate.js'

export {
  readSafeCoreForSession,
  extractLatestAssistantReplyFromTranscript,
  extractRecentHistoryFromTranscript,
  arupaTurnStep,
  handleSessionStart,
  handlePreInvocation,
  handleStop,
  buildObserveUserMarkdown,
} from './hooks.js'

export { deployAgyPlugin } from './deploy.js'
