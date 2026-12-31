/**
 * Arupa 跨端统一 UI 标准设计参照契约（Single Source of Truth）。
 *
 * 零外部依赖、零内部依赖；固化现役 AGY MCP App / `arupa ui` 基准界面的
 * 信息架构、天体图层、主题双胶囊、事实温度带、标准动作、共享展示内核与宿主能力矩阵。
 * 详规见 `docs/SPEC-CANONICAL-UI.md`。
 */

export const CANONICAL_UI_CONTRACT = Object.freeze({
  specVersion: '1.3.0',
  codename: '视界 / Event Horizon',
  specDocPath: 'docs/SPEC-CANONICAL-UI.md',
  referenceFiles: Object.freeze([
    'lib/ui/shared-presenter.js',
    'lib/ui/dashboard-html.js',
    'lib/ui/view-model.js',
    'lib/ui/runtime-config.js',
    'lib/ui/cli-menu.js',
    'lib/client.js',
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
    'roll_persona_seed',
    'reset_factory_persona',
  ]),
  hostCapabilityMatrix: Object.freeze({
    agyMcpApp: Object.freeze({
      transport: 'mcp-app-jsonrpc',
      directActions: Object.freeze([
        'load_state', 'read_wiki_doc', 'search_facts', 'plan_migration',
        'observe_collapse', 'toggle_pin', 'archive_fact', 'save_settings',
        'genesis_persona', 'apply_migration', 'roll_persona_seed', 'reset_factory_persona',
      ]),
      extras: Object.freeze(['updateModelContext', 'showHookInjection']),
    }),
    localWebConsole: Object.freeze({
      transport: 'loopback-http-csrf',
      directActions: Object.freeze([
        'load_state', 'read_wiki_doc', 'search_facts', 'plan_migration',
        'observe_collapse', 'toggle_pin', 'archive_fact', 'save_settings',
        'genesis_persona', 'apply_migration', 'roll_persona_seed', 'reset_factory_persona',
      ]),
      extras: Object.freeze(['showHookInjection']),
    }),
    cliMenu: Object.freeze({
      transport: 'in-process-writer-lock',
      directActions: Object.freeze([
        'toggle_pin', 'archive_fact', 'save_settings', 'genesis_persona', 'apply_migration',
        'roll_persona_seed', 'reset_factory_persona',
      ]),
      viewBackedCapabilities: Object.freeze(['load_state', 'plan_migration', 'observe_collapse']),
      keybindings: Object.freeze({
        toggle_pin: 'p',
        archive_fact: 'a',
        apply_migration: 'm',
        toggle_jepa: 't',
        roll_persona_seed: 'r',
        reset_factory_persona: 'x',
      }),
    }),
    dshSettingsSlot: Object.freeze({
      transport: 'cordis-configForms+readonly-workspaceFiles',
      directActions: Object.freeze([]),
      nativeHostBridges: Object.freeze(['configForms.mutate', 'workspaceFiles.read']),
      viewBackedCapabilities: Object.freeze([
        'load_state', 'read_wiki_doc', 'search_facts', 'observe_collapse',
        'save_settings', 'genesis_persona',
      ]),
      delegatedToLocalConsoleOrCli: Object.freeze([
        'toggle_pin', 'archive_fact', 'plan_migration', 'apply_migration',
      ]),
      rationale: 'DSH 浏览器插槽不走 handleUiAction RPC，仅注入 configForms.mutate 与只读 workspaceFiles.read 读取宿主静态视图；钉住/归档/V2→V3 迁移统一委托同机 arupa ui 或 arupa 菜单承担。',
    }),
  }),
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
