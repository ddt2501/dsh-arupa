/**
 * ports 域宿主无关纯内核 facade（供 `lib/core.js` 与 `lib/mcp/` 复用）。
 * 严禁 re-export DSH 适配器（llm / session-source / channel-delivery）。
 */

export {
  TURN_GATE_ROLES,
  PERMISSION_DENIED_CODE,
  TurnGateError,
  normalizeTurnRole,
  createStaticTurnGate,
  createTurnGate,
  resolveTurnContext,
  assertOwnerTurn,
  assertMemoryWriteAllowed,
  assertMemoryReadAllowed,
} from './turn-gate.js'

export { createMemoryToolRegistry } from './tool-registry.js'

export {
  DEFAULT_JEPA_MODEL_ID,
  DEFAULT_JEPA_MODEL_FILE,
  JEPA_V4_MODEL_ID,
  JEPA_V4_ENCODER_FILE,
  JEPA_V4_PREDICTOR_FILE,
  DEFAULT_JEPA_TOKENIZER_FILE,
  DEFAULT_JEPA_MANIFEST_FILE,
  JEPA_INTRINSIC_DIM,
  extractIntrinsic13,
  extractIntrinsic13V4,
  fuseM3AndPragmaticScores,
  resolveJepaRuntimeDir,
  verifyJepaRuntimeBundle,
  createNoopPragmaticEncoder,
  createPragmaticEncoderPort,
} from './pragmatic-encoder.js'
