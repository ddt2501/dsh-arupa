/**
 * latent 域 facade（v2.0 · 无模型潜态住相内核）。
 * 严格零外部域耦合：零 node:* 与零外部依赖，只依赖本域内部模块。
 */

export {
  LATENT_DIM,
  MAX_LATENT_DIM,
  DEFAULT_DECOHERE_TAU_HOURS,
  fnv1a32,
  zeroVector,
  vectorNorm,
  isZeroVector,
  normalizeVector,
  foldFieldSpectrum,
  hashTextToUnitVector,
  cosineSimilarity,
  blendUnitVectors,
  slerpUnit,
  bytesToBase64,
  base64ToBytes,
  encodeCompactUnitVector,
  decodeCompactUnitVector,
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
  DEFAULT_ALPHA_M_OBS,
  DEFAULT_BURST_WINDOW_SEC,
  DEFAULT_BURST_CHAR_REF,
  DEFAULT_WARMUP_TURNS,
  DEFAULT_DECOHERE_GAMMA,
  POSTURE_AXES,
  hasStrongCodeShape,
  computeCodeDensity,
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
  QA_PROMPT_WEIGHT,
  QA_ANSWER_WEIGHT,
  isNoisyUtteranceText,
  createSelfUtteranceSeed,
  selectSelfUtteranceSeeds,
  formatSelfUtteranceSuffix,
} from './utterances.js'

export {
  LATENT_EVENTS_SCHEMA_VERSION,
  createLatentEvent,
  createLatentLifecycleEvent,
  createLatentCheckpoint,
  serializeLatentEvent,
  parseLatentEventLine,
  replayLatentEvents,
} from './events.js'

export {
  computeControlSurface,
  seedResonance,
  formatIsoDateTag,
  computeBm25Scores,
  scoreHybridBm25TermRi,
  LatentMemoryRetriever,
  selectAssociativePriming,
  selectAssociativePrimingV2,
} from './actuators.js'

export {
  projectLatentSnapshot,
  projectManasSediment,
  renderLatentSnapshotMarkdown,
  renderCollapseProse,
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
  DAY_MS,
  MAX_SAFE_MS,
  DAY_KEY_RE,
  DEFAULT_ROLLBACK_QUORUM,
  validTsMs,
  toLocalDayKey,
  toLocalHourFloat,
  stepMonotonicWallClock,
  stepMonotonicDayKey,
} from './clock.js'

export {
  EPISODE_GAP_MS,
  BURST_WINDOW_MAX,
  WELFORD_ALPHA,
  WELFORD_SIGMA_FLOOR,
  WELFORD_HUBER_K,
  WELFORD_WARMUP,
  CIRCADIAN_TAU_DAYS,
  CIRCADIAN_SLOT_MS,
  CIRCADIAN_MIN_SAMPLES,
  CIRCADIAN_MIN_MASS,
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

export {
  DOUBLE_WELL_VERSION,
  DW_CHI_LIMIT,
  DW_A_MIN,
  DW_A_MAX,
  DW_A_INIT,
  DW_B_LIMIT,
  DW_TAU_CHI_DAYS,
  DW_TAU_A_DAYS,
  DW_TAU_B_DAYS,
  DW_MIN_QUALIFIED_DAYS,
  DW_MIN_EPISODE_DEPTH,
  DW_MAX_CODE_DENSITY,
  DW_WITHDRAW_GATE_Z,
  createInitialDoubleWellState,
  sanitizeDoubleWellState,
  doubleWellPotential,
  criticalBiasThreshold,
  integrateDoubleWell,
  stepDoubleWell,
  computeDoubleWellModulation,
  getDoubleWellTelemetry,
} from './double-well.js'

export {
  METRIC_VERSION,
  MAX_METRIC_RANK,
  METRIC_MAX_POS_RANK,
  METRIC_MAX_NEG_RANK,
  METRIC_POS_RADIUS,
  METRIC_NEG_RADIUS,
  MAX_TOTAL_CURVATURE,
  MIN_NEG_WEIGHT,
  MAX_POS_WEIGHT,
  MAX_METRIC_CANDIDATES,
  METRIC_POS_MIN_DAYS,
  METRIC_POS_MIN_COUNT,
  METRIC_NEG_MIN_DAYS,
  METRIC_NEG_MIN_COUNT,
  METRIC_MAX_CODE_DENSITY,
  METRIC_CANDIDATE_MATCH_COS,
  METRIC_AXIS_MATCH_COS,
  METRIC_AVOIDANCE_THRESHOLD,
  createInitialMetricState,
  sanitizeMetricState,
  computeMinEigenvalue,
  projectOntoMetricAxes,
  riemannianInnerProduct,
  computeTabooAvoidance,
  createMetricProjectionCache,
  stepMetricOnTurn,
  getMetricTelemetry,
} from './metric.js'
