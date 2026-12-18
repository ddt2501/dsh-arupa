/**
 * latent 域 facade（v2.0 · 无模型潜态住相内核）。
 * 严格零外部域耦合：只依赖 node:* 与本域内部模块。
 */

export {
  LATENT_DIM,
  MAX_LATENT_DIM,
  fnv1a32,
  zeroVector,
  vectorNorm,
  isZeroVector,
  normalizeVector,
  hashTextToUnitVector,
  cosineSimilarity,
  blendUnitVectors,
} from './vector.js'

export {
  LATENT_SCHEMA_VERSION,
  POSTURE_LIMIT,
  SIGMA_MIN,
  SIGMA_MAX,
  DEFAULT_SIGMA,
  POSTURE_AXES,
  parseTsMs,
  toIsoTimestamp,
  sanitizeLatentState,
  createInitialLatentState,
  extractTurnSignals,
  stepLatentState,
  sedimentManasCycle,
} from './manifold.js'

export {
  computeControlSurface,
  seedResonance,
  LatentMemoryRetriever,
} from './actuators.js'

export {
  projectLatentSnapshot,
  renderLatentSnapshotMarkdown,
} from './lens.js'
