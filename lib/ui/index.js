/**
 * Arupa 3.1 跨 Agent 统一 UI 与交互式 CLI 域 facade（`dsh-arupa/ui`）。
 * 零外部依赖、零 DSH/Cordis 依赖、零反向 `lib/mcp` 或 `lib/agy` 依赖。
 */

export { CANONICAL_UI_CONTRACT } from './canonical-contract.js'

export {
  UI_CONFIG_FILENAME,
  DEFAULT_RUNTIME_UI_CONFIG,
  normalizeRuntimeUiConfig,
  inspectRuntimeUiConfig,
  readRuntimeUiConfig,
  writeRuntimeUiConfig,
} from './runtime-config.js'

export {
  defaultJepaTargetDir,
  installJepaRuntime,
} from './jepa-installer.js'

export {
  buildDashboardViewModel,
  handleUiAction,
} from './view-model.js'

export {
  DASHBOARD_RESOURCE_URI,
  DASHBOARD_MIME_TYPE,
  renderDashboardHtml,
} from './dashboard-html.js'

export { startLocalUiServer } from './http-console.js'

export {
  MENU_ITEMS,
  createCliMenuState,
  stepCliMenuKey,
  renderNonInteractiveSummary,
  renderCliMenuFrame,
  runInteractiveCliMenu,
} from './cli-menu.js'
