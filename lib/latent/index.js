/**
 * latent 域 facade（v2.0 · 无模型潜态住相内核）。
 * 严格零外部域耦合：零 node:* 与零外部依赖，只依赖本域内部模块。
 */

export {
  LATENT_DIM,
  MAX_LATENT_DIM,
  fnv1a32,
  zeroVector,
  vectorNorm,
  isZeroVector,
  normalizeVector,
  foldFieldSpectrum,
  hashTextToUnitVector,
  cosineSimilarity,
  blendUnitVectors,
} from './vector.js'

export {
  SEED_MANIFOLD_VERSION,
  SEED_CATEGORIES,
  SKIP_VAULT_META_FILES,
  classifyVaultPath,
  redactSensitiveIdentifiers,
  parseWikiSeedDocument,
  compileSeedManifold,
  projectTurnOntoSeeds,
} from './seeds.js'

export {
  LATENT_SCHEMA_VERSION,
  POSTURE_LIMIT,
  SIGMA_MIN,
  SIGMA_MAX,
  DEFAULT_SIGMA,
  TAU_FAST_HOURS,
  TAU_MANAS_HOURS,
  TAU_SLOW_HOURS,
  POSTURE_AXES,
  parseTsMs,
  toIsoTimestamp,
  sanitizeLatentState,
  createInitialLatentState,
  extractTurnSignals,
  stepLatentState,
  sedimentManasCycle,
  updateSlowFieldOnSediment,
} from './manifold.js'

export {
  DEFAULT_SLERP_MAX_RAD,
  DEFAULT_LYAPUNOV_MAX_RAD,
  mix32,
  denseBipolarVector,
  clearVsaCache,
  bindVectors,
  permuteVector,
  bundleVectors,
  slerpClamp,
  lyapunovClamp,
  extractStructuredSlots,
  encodeStructuredFrame,
  encodeTurnVsa,
  unbindRole,
} from './vsa.js'

export {
  OBSERVER_LIMIT,
  OBSERVER_VAR_MIN,
  OBSERVER_VAR_MAX,
  DEFAULT_OBSERVER_VAR,
  OBSERVER_AXES,
  createInitialObserverState,
  sanitizeObserverState,
  extractObserverMeasurements,
  stepKalmanObserver,
} from './kalman.js'

export {
  isNoisyUtteranceText,
  createSelfUtteranceSeed,
  selectSelfUtteranceSeeds,
  formatSelfUtteranceSuffix,
} from './utterances.js'

export {
  computeControlSurface,
  seedResonance,
  LatentMemoryRetriever,
  selectAssociativePriming,
  selectAssociativePrimingV2,
} from './actuators.js'

export {
  projectLatentSnapshot,
  renderLatentSnapshotMarkdown,
} from './lens.js'

export {
  TEMPERAMENT_BOUNDS,
  TEMPERAMENT_PRESETS,
  deriveTemperamentPrior,
  resolveTemperament,
} from './temperament.js'

export {
  DEFAULT_IMPULSE_CONFIG,
  DEFAULT_NHPP_CONFIG,
  decohereField,
  computeImpulsePotential,
  evaluateSpontaneousIgnition,
  evaluateNhppIgnition,
} from './impulse.js'

export {
  EPISODE_GAP_MS,
  BURST_WINDOW_MAX,
  WELFORD_ALPHA,
  WELFORD_SIGMA_FLOOR,
  WELFORD_HUBER_K,
  WELFORD_WARMUP,
  CIRCADIAN_TAU_DAYS,
  CIRCADIAN_MIN_SAMPLES,
  CIRCADIAN_MIN_SPAN_DAYS,
  CIRCADIAN_CLAMP,
  PROACTIVE_REPLY_WINDOW_MS,
  createInitialTopologyState,
  sanitizeTopologyState,
  computeBurstiness,
  getLocalHourFloat,
  evaluateCircadianDelta,
  markTopologyAssistantIdle,
  markTopologyProactiveSent,
  stepTopologyOnUserTurn,
  getTopologySignals,
} from './topology.js'

export {
  OBSESSION_STATES,
  DEFAULT_OBSESSION_CONFIG,
  createDormantObsession,
  sanitizeObsessionState,
  stepObsessionOnTurn,
  applyObsessionEcho,
  shouldPrepareObsession,
  markObsessionPrepAttempt,
  appendObsessionNote,
  consumeObsessionBurst,
} from './obsession.js'

export {
  CONTEXT_SIG_BITS,
  CONTEXT_SIG_BYTES,
  REINSTATEMENT_MIN_SIM,
  REINSTATEMENT_MIN_AGE_HOURS,
  REINSTATEMENT_MAX_RAD,
  REINSTATEMENT_COOLDOWN_TURNS,
  quantizeField1Bit,
  dequantizeField1Bit,
  hammingCosine1Bit,
  computeReinstatementStep,
} from './reinstatement.js'

export {
  SEMANTIC_BRIDGE_VERSION,
  BRIDGE_MAX_LAMBDA,
  BRIDGE_COLD_START_NORM,
  BRIDGE_ELEMENTAL_NONZEROS,
  MAX_BRIDGE_DOCS,
  MAX_BRIDGE_VOCAB,
  MAX_TOKENS_PER_DOC,
  MAX_BRIDGE_DOC_CHARS,
  HUB_DF_RATIO,
  HUB_MIN_DOCS,
  extractBridgeTokens,
  compileTermRiBridge,
  encodeContextVector,
  encodeWithBridge,
  getBridgeTelemetry,
} from './semantic-bridge.js'
