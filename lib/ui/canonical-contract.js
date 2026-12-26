/**
 * Arupa 跨端统一 UI 标准设计参照契约（Single Source of Truth）。
 *
 * 零外部依赖、零内部依赖；固化现役 AGY MCP App / `arupa ui` 基准界面的
 * 信息架构、天体图层、主题双胶囊、事实温度带、标准动作与宿主扩展插槽。
 * 详规见 `docs/SPEC-CANONICAL-UI.md`。
 */

export const CANONICAL_UI_CONTRACT = Object.freeze({
  specVersion: '1.0.0',
  codename: '星炬 / Pharos',
  specDocPath: 'docs/SPEC-CANONICAL-UI.md',
  referenceFiles: Object.freeze([
    'lib/ui/dashboard-html.js',
    'lib/ui/view-model.js',
    'lib/ui/runtime-config.js',
    'lib/ui/cli-menu.js',
  ]),
  tabs: Object.freeze([
    Object.freeze({ id: 'overview', label: '观星与总览' }),
    Object.freeze({ id: 'whitebox', label: '白盒记忆库' }),
    Object.freeze({ id: 'persona', label: '人格档案' }),
    Object.freeze({ id: 'runtime', label: '运行与诊断' }),
  ]),
  observatory: Object.freeze({
    starLayers: Object.freeze(['core', 'trait', 'memory']),
    maxDpr: 1.75,
    primaryActions: Object.freeze(['一键坍缩此刻状态', '查看 Agent 当前起念']),
  }),
  heroPills: Object.freeze({
    latentModes: Object.freeze(['active', 'shadow', 'off']),
    jepaStates: Object.freeze([
      'uninstalled-static-m3',
      'installed-switch-on',
      'installed-switch-off-m3',
      'installed-degraded-m3',
    ]),
  }),
  factTemperatureBands: Object.freeze(['all', 'pinned', 'active', 'fading', 'archived']),
  uiActions: Object.freeze([
    'load_state',
    'read_wiki_doc',
    'search_facts',
    'plan_migration',
    'observe_collapse',
    'toggle_pin',
    'archive_fact',
    'save_settings',
    'genesis_persona',
    'apply_migration',
  ]),
  hostExtensionSlot: Object.freeze({
    hostTab: 'runtime',
    capabilities: Object.freeze([
      'updateModelContext',
      'showHookInjection',
      'dshPhaseAndProactiveForms',
    ]),
  }),
  cliMenuCount: 7,
})
