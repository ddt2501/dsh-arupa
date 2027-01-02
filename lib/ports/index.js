/**
 * ports 域 facade（V3.0 A2b · 五大 Core Ports 契约与 DSH 适配器）。
 * 严格无环：仅依赖本域、`../core/*`、`node:*` 与根共享基础设施。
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
  createDshTurnGate,
} from './turn-gate.js'

export {
  LLM_PORT_ERROR_CODES,
  LlmPortError,
  isLlmPort,
  createDshLlmPort,
} from './llm.js'

export {
  createDshSessionSourcePort,
} from './session-source.js'

export {
  SAFE_STATE_KEY_RE,
  INVALID_STATE_KEY_CODE,
  createDshChannelDeliveryPort,
} from './channel-delivery.js'

export {
  createDshToolRegistryPort,
  createMemoryToolRegistry,
} from './tool-registry.js'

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
