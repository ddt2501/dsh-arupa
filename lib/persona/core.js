/**
 * 宿主无关 persona 域内核 facade（`lib/persona/core.js`）。
 *
 * 严格零 `persona-prompt.js` / `agent-utils.js` / DSH / Cordis 依赖；
 * 专供 `lib/core.js` 与 `lib/ui/view-model.js` 等宿主无关层安全消费。
 */

export {
  ALLOWED_GENESIS_CATEGORIES,
  PERSONA_ROLL_LOCK_FILE,
  FACTORY_RESET_CHALLENGE_FILE,
  buildGenesisPrompt,
  parseGenesisResponse,
  buildGenesisFallback,
  applyGenesisToWorkspace,
  runPersonaGenesis,
  deriveGenesisTemperament,
  isPersonaRollLocked,
  lockPersonaRoll,
  rollPersonaSeedForWorkspace,
  resetFactoryPersona,
} from '../persona-genesis.js'
