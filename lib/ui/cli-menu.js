/**
 * Arupa 4.0 零依赖标准命令行交互菜单（`arupa` TTY / `arupa menu`）。
 *
 * 严格约束：
 *   - 零外部依赖（仅 `node:readline` 与 `./view-model.js`、`./runtime-config.js`、`./jepa-installer.js`）；
 *   - 非 TTY / CI / `ARUPA_NON_INTERACTIVE=1` 立即打印静态菜单速览并返回 exitCode 0，绝不卡死管道；
 *   - 纯状态机（`createCliMenuState` / `stepCliMenuKey` / `renderCliMenuFrame`）供确定性单测；
 *   - 实时 TTY 退场 `finally` 必恢复 `setRawMode(false)` 与显示光标 `\x1b[?25h`。
 */

import readline from 'node:readline'
import { resolvePaths } from '../paths.js'
import { createStaticTurnGate } from '../ports/core.js'
import { buildDashboardViewModel, handleUiAction } from './view-model.js'
import { installJepaRuntime } from './jepa-installer.js'

export const MENU_ITEMS = Object.freeze([
  { id: 'overview', key: '1', label: '视界观星与状态坍缩', cmd: 'arupa health --json' },
  { id: 'whitebox', key: '2', label: '白盒记忆库浏览（WIKI / 事实记忆）', cmd: 'arupa ui' },
  { id: 'settings', key: '3', label: '运行开关与诊断设置', cmd: 'arupa ui' },
  { id: 'persona', key: '4', label: '人格档案与空白库初始化', cmd: 'arupa ui' },
  { id: 'deploy', key: '5', label: 'Agent 插件部署与 MCP 接入', cmd: 'arupa deploy --target agy --scope global' },
  { id: 'jepa', key: '6', label: '端侧 JEPA 运行包诊断与安装', cmd: 'arupa jepa-status --json' },
  { id: 'migrate', key: '7', label: '数据迁移与启动本地图形控制台', cmd: 'arupa migrate --dry-run / arupa ui' },
])

const LATENT_MODES = ['active', 'shadow', 'off']
const TOGGLE_KEYS = [
  ['associativePriming', '闲聊无声联想浮现', 'latent'],
  ['selfUtteranceSeeds', '历史回应参考（Q→A）', 'latent'],
  ['sedimentEnabled', '每 5 天阶段自动小结', 'latent'],
  ['semanticBridge', '近义联想扩展（Term-RI）', 'latent'],
  ['nonlinearDynamics', '情绪防抖与边界避让', 'latent'],
  ['contextReinstatement', '老话题氛围回弹', 'latent'],
  ['obsessionEnabled', '执念势阱孵化（跨端四态）', 'latent'],
  ['enabled', '跨端主动脉搏与休眠期静默整理（Heartbeat）', 'proactive'],
  ['showHookInjection', '诊断：思维链显示人格与历史片段注入（默认关闭）', 'diagnostics'],
]

export function createCliMenuState(view = null) {
  return {
    screen: 'home',
    cursor: 0,
    subCursor: 0,
    view,
    statusMsg: '',
    pendingRollSeed: null,
    pendingResetToken: '',
    shouldQuit: false,
  }
}

export function stepCliMenuKey(state, key = {}) {
  const next = { ...state, statusMsg: state.statusMsg }
  const name = String(key.name ?? '')
  const str = String(key.str ?? key.sequence ?? '')

  if ((key.ctrl && name === 'c') || str === '\u0003') {
    next.shouldQuit = true
    return { state: next, effect: null }
  }
  if (state.screen === 'home') {
    if (name === 'q' || str === 'q' || name === 'escape') {
      next.shouldQuit = true
      return { state: next, effect: null }
    }
    if (name === 'up' || str === 'k') {
      next.cursor = (state.cursor - 1 + MENU_ITEMS.length) % MENU_ITEMS.length
      return { state: next, effect: null }
    }
    if (name === 'down' || str === 'j') {
      next.cursor = (state.cursor + 1) % MENU_ITEMS.length
      return { state: next, effect: null }
    }
    if (/^[1-7]$/.test(str)) {
      const idx = Number(str) - 1
      next.cursor = idx
      next.screen = MENU_ITEMS[idx].id
      next.subCursor = 0
      next.statusMsg = ''
      return { state: next, effect: { type: 'enter', screen: next.screen } }
    }
    if (name === 'return' || name === 'enter') {
      const target = MENU_ITEMS[state.cursor]
      next.screen = target.id
      next.subCursor = 0
      next.statusMsg = ''
      return { state: next, effect: { type: 'enter', screen: next.screen } }
    }
    return { state: next, effect: null }
  }

  // Inside sub-screen
  if (name === 'b' || str === 'b' || name === 'backspace' || name === 'escape') {
    next.screen = 'home'
    next.subCursor = 0
    next.statusMsg = ''
    next.pendingRollSeed = null
    next.pendingResetToken = ''
    return { state: next, effect: null }
  }
  if (name === 'q' || str === 'q') {
    next.shouldQuit = true
    return { state: next, effect: null }
  }
  if (state.screen === 'settings') {
    const totalRows = 1 + TOGGLE_KEYS.length
    if (name === 'up' || str === 'k') {
      next.subCursor = (state.subCursor - 1 + totalRows) % totalRows
      return { state: next, effect: null }
    }
    if (name === 'down' || str === 'j') {
      next.subCursor = (state.subCursor + 1) % totalRows
      return { state: next, effect: null }
    }
    if (name === 'return' || name === 'enter' || name === 'space' || str === ' ') {
      if (state.subCursor === 0) {
        const curMode = state.view?.persona?.config?.latent?.mode ?? 'active'
        const nextMode = LATENT_MODES[(LATENT_MODES.indexOf(curMode) + 1) % LATENT_MODES.length]
        return { state: next, effect: { type: 'save_settings', patch: { latent: { mode: nextMode } } } }
      }
      const [k, _label, group] = TOGGLE_KEYS[state.subCursor - 1]
      if (group === 'diagnostics') {
        const curVal = Boolean(state.view?.persona?.config?.diagnostics?.[k])
        return { state: next, effect: { type: 'save_settings', patch: { diagnostics: { [k]: !curVal } } } }
      }
      if (group === 'proactive') {
        const curVal = state.view?.persona?.config?.proactive?.[k] !== false
        return { state: next, effect: { type: 'save_settings', patch: { proactive: { [k]: !curVal } } } }
      }
      const curVal = state.view?.persona?.config?.latent?.[k] !== false
      return { state: next, effect: { type: 'save_settings', patch: { latent: { [k]: !curVal } } } }
    }
  }
  if (state.screen === 'whitebox') {
    const docs = (state.view?.whitebox?.wiki?.docs ?? []).slice(0, 8)
    const facts = (state.view?.whitebox?.facts?.items ?? []).slice(0, 8)
    const maxLen = Math.max(1, docs.length + facts.length)
    if (name === 'up' || str === 'k') {
      next.subCursor = (state.subCursor - 1 + maxLen) % maxLen
      return { state: next, effect: null }
    }
    if (name === 'down' || str === 'j') {
      next.subCursor = (state.subCursor + 1) % maxLen
      return { state: next, effect: null }
    }
    if (str === 'p' && state.subCursor >= docs.length) {
      const f = facts[state.subCursor - docs.length]
      if (f) return { state: next, effect: { type: 'toggle_pin', id: f.id, pinned: !f.pinned } }
    }
    if (str === 'a' && state.subCursor >= docs.length) {
      const f = facts[state.subCursor - docs.length]
      if (f) {
        if (f.status === 'archived') {
          next.statusMsg = `记忆 #${f.id} 已处于归档状态。`
          return { state: next, effect: null }
        }
        return { state: next, effect: { type: 'archive_fact', id: f.id } }
      }
    }
  }
  if (state.screen === 'persona') {
    if (str === 'g') {
      next.pendingRollSeed = null
      next.pendingResetToken = ''
      return { state: next, effect: { type: 'genesis_prompt' } }
    }
    if (str === 'r') {
      next.pendingResetToken = ''
      if (state.pendingRollSeed !== null && state.pendingRollSeed !== undefined) {
        const seed = state.pendingRollSeed
        next.pendingRollSeed = null
        return { state: next, effect: { type: 'roll_persona_seed', seed, apply: true } }
      }
      return { state: next, effect: { type: 'roll_persona_seed', apply: false } }
    }
    if ((str === 'y' || name === 'return' || name === 'enter') && state.pendingRollSeed !== null && state.pendingRollSeed !== undefined) {
      const seed = state.pendingRollSeed
      next.pendingRollSeed = null
      return { state: next, effect: { type: 'roll_persona_seed', seed, apply: true } }
    }
    if (str === 'x') {
      next.pendingRollSeed = null
      if (state.pendingResetToken) {
        const tok = state.pendingResetToken
        next.pendingResetToken = ''
        return { state: next, effect: { type: 'reset_factory_persona', confirmToken: tok } }
      }
      return { state: next, effect: { type: 'reset_factory_persona', confirmToken: '' } }
    }
    if (state.pendingResetToken) {
      next.pendingResetToken = ''
      next.statusMsg = '已取消恢复出厂人设。'
      return { state: next, effect: null }
    }
  }
  if (state.screen === 'deploy') {
    if (str === 'g') return { state: next, effect: { type: 'deploy_agy', scope: 'global' } }
    if (str === 'w') return { state: next, effect: { type: 'deploy_agy', scope: 'workspace' } }
  }
  if (state.screen === 'jepa') {
    if (str === 'i') return { state: next, effect: { type: 'jepa_install_prompt' } }
    if ((str === 't' || name === 'space' || str === ' ') && Boolean(state.view?.runtime?.jepa?.installed)) {
      const curOn = state.view?.persona?.config?.jepa?.enabled !== false
      return { state: next, effect: { type: 'save_settings', patch: { jepa: { enabled: !curOn } } } }
    }
  }
  if (state.screen === 'migrate') {
    if (str === 'u') return { state: next, effect: { type: 'launch_ui' } }
    if (str === 'm') return { state: next, effect: { type: 'apply_migration' } }
  }
  return { state: next, effect: null }
}

export function renderNonInteractiveSummary(version = '4.0.0') {
  const lines = [
    `无相 · Arupa v${version}（视界 / Event Horizon）`,
    '当前为非交互终端，请使用子命令：',
    '',
    ...MENU_ITEMS.map((item) => `  [${item.key}] ${item.label}  →  ${item.cmd}`),
    '',
    '完整参数见: arupa --help',
  ]
  return lines.join('\n') + '\n'
}

export function renderCliMenuFrame(state, { color = false } = {}) {
  const v = state.view
  const hdr = v?.header ?? {}
  const dim = (s) => (color ? `\x1b[2m${s}\x1b[0m` : s)
  const bold = (s) => (color ? `\x1b[1m${s}\x1b[0m` : s)
  const cyan = (s) => (color ? `\x1b[36m${s}\x1b[0m` : s)
  const gold = (s) => (color ? `\x1b[33m${s}\x1b[0m` : s)

  const jepaHdr = hdr.jepa ?? {}
  const jepaLine = !jepaHdr.installed
    ? 'M3'
    : (jepaHdr.enabled === false
        ? 'M3 (JEPA 已关)'
        : (jepaHdr.mode === 'jepa-onnx' || jepaHdr.mode === 'jepa-ready' ? `JEPA (${jepaHdr.mode})` : `JEPA → M3`))
  const lines = [
    bold(`${cyan('◆')} 无相 · Arupa v${hdr.version ?? '4.0.0'}  ${dim('视界 / Event Horizon')}`),
    dim(`  布局: ${hdr.layout ?? '—'}  |  潜态: ${hdr.latentMode ?? '—'}  |  轮次: ${hdr.turnCount ?? 0}  |  记忆: ${hdr.factCount ?? 0}  |  语义: ${jepaLine}`),
    dim('  ────────────────────────────────────────────────────────────────'),
    '',
  ]

  if (state.screen === 'home') {
    for (let i = 0; i < MENU_ITEMS.length; i++) {
      const it = MENU_ITEMS[i]
      const sel = i === state.cursor
      lines.push(`  ${sel ? cyan('▸') : ' '} [${it.key}] ${sel ? bold(it.label) : it.label}`)
    }
    lines.push('', dim('  ↑/↓ 或 j/k 选择 · 数字 1-7 直达 · Enter 进入 · q / Esc 退出'))
  } else if (state.screen === 'overview') {
    const snap = v?.observatory?.snapshot
    const obs = v?.observatory?.obsession
    lines.push(bold('  [1] 视界观星与状态坍缩'), '')
    if (v?.observatory?.restricted) {
      lines.push(`  ${v.observatory.hint}`)
    } else if (snap) {
      lines.push(`  当前底色: ${cyan(snap.settledLabel || snap.settledness)}  ${dim(snap.orientationSummary)}`)
      if (snap.dwellingText) lines.push(`  状态快照: ${snap.dwellingText}`)
      lines.push('')
      for (const ax of (snap.axes ?? []).slice(0, 6)) {
        lines.push(`    · ${(ax.plainLabel || ax.label).padEnd(8)} ${ax.qualitative}`)
      }
      const seeds = (snap.illuminatedSeeds ?? []).map((s) => s.label).filter(Boolean)
      if (seeds.length) lines.push('', `  唤醒记忆: ${gold(seeds.join(' / '))}`)
      const m0 = v?.observatory?.manas?.[0]
      if (m0) lines.push('', `  近期阶段小结 (${m0.date}): ${m0.evolutionAnchor || m0.totalObservation}`)
      lines.push('', `  Agent 起念: ${obs?.phaseLabel ?? '当前无特殊起念'}${obs?.active && obs?.anchorCue ? ` — ${obs.anchorCue}` : ''}`)
    }
    lines.push('', dim('  b / Esc 返回主菜单 · q 退出'))
  } else if (state.screen === 'whitebox') {
    const docs = v?.whitebox?.wiki?.docs ?? []
    const facts = v?.whitebox?.facts
    const items = facts?.items ?? []
    lines.push(
      bold('  [2] 白盒记忆库浏览'),
      `  Wiki: ${docs.length} 篇  |  钉住 ${facts?.counts?.pinned ?? 0} · 活跃 ${facts?.counts?.active ?? 0} · 淡出 ${facts?.counts?.fading ?? 0} · 归档 ${facts?.counts?.archived ?? 0}`,
      '',
    )
    docs.slice(0, 8).forEach((d, idx) => {
      const sel = idx === state.subCursor
      lines.push(`  ${sel ? cyan('▸') : ' '} [WIKI] ${d.folderLabel} / ${d.title} (${d.path})`)
    })
    items.slice(0, 8).forEach((f, i) => {
      const sel = Math.min(8, docs.length) + i === state.subCursor
      const archTag = f.status === 'archived' ? dim(' [已归档]') : ''
      lines.push(`  ${sel ? cyan('▸') : ' '} [#${f.id}]${f.pinned ? gold(' ★') : ''}${archTag} ${f.subject} · ${f.predicate} = ${f.object}`)
    })
    lines.push('', dim('  ↑/↓ 移动 · p 钉住/取消当前记忆 · a 归档当前记忆 · b 返回'))
  } else if (state.screen === 'settings') {
    const cfg = v?.persona?.config?.latent ?? {}
    const proCfg = v?.persona?.config?.proactive ?? {}
    const diagCfg = v?.persona?.config?.diagnostics ?? {}
    lines.push(bold('  [3] 运行开关与诊断设置（跨端实时生效）'), '')
    const modeSel = state.subCursor === 0
    lines.push(`  ${modeSel ? cyan('▸') : ' '} 运行模式: ${cyan(cfg.mode ?? 'active')}  ${dim('(Enter 轮换 active/shadow/off)')}`)
    TOGGLE_KEYS.forEach(([k, label, group], i) => {
      const sel = state.subCursor === i + 1
      const on = group === 'diagnostics' ? Boolean(diagCfg[k]) : (group === 'proactive' ? proCfg[k] !== false : cfg[k] !== false)
      lines.push(`  ${sel ? cyan('▸') : ' '} [${on ? cyan('x') : ' '}] ${label}`)
    })
    lines.push('', dim('  ↑/↓ 移动 · Enter/Space 切换并保存 · b 返回'))
  } else if (state.screen === 'persona') {
    lines.push(bold('  [4] 人格档案与空白库初始化（含 V4 语感与 ROLL）'), '')
    const preview = (v?.persona?.corePreview ?? '').split(/\r?\n/).slice(0, 6)
    lines.push(...preview.map((l) => `    ${l}`), '')
    const v4d = v?.persona?.v4Disposition ?? {}
    lines.push(`  V4 常驻语感: ${v4d.voiceRegisterBaseline ? cyan(v4d.voiceRegisterBaseline) : dim('（尚未蒸馏）')}  |  有效轮次: ${v4d.cPersonaCount ?? 0}`)
    lines.push(`  ROLL 锁定态: ${v?.persona?.rollLocked ? gold('已锁定（需恢复出厂后解锁）') : cyan('未锁定（可按 r 随机抽取）')}`)
    if (v?.persona?.hasHandwrittenFiles) {
      lines.push(gold('  检测到手写人格文件：空白库初始化默认拒写保护。'))
    }
    const ps = v?.persona?.personas ?? []
    if (ps.length) {
      lines.push(`  同级人格目录: ${ps.map((p) => (p.active ? `*${p.id}` : p.id)).join(', ')}`)
    }
    lines.push('', dim('  r 抽取/确认先天底色 · x 两步确认恢复出厂人设 · g 启动初始化向导 · b 返回'))
  } else if (state.screen === 'deploy') {
    lines.push(
      bold('  [5] Agent 插件部署与 MCP 接入'),
      '',
      '  g  部署 / 刷新 AGY 全局插件（Desktop + CLI 共用）',
      '  w  部署到当前工作区 (.agents/plugins/arupa)',
      '',
      dim('  其他 MCP 客户端配置示例:'),
      '  {',
      '    "mcpServers": {',
      '      "arupa": { "command": "arupa", "args": ["mcp", "--stdio"] }',
      '    }',
      '  }',
      '',
      dim('  b 返回'),
    )
  } else if (state.screen === 'jepa') {
    const j = v?.runtime?.jepa ?? {}
    const jInstalled = Boolean(j.installed)
    const jOn = jInstalled && j.enabled !== false
    const statusText = !jInstalled
      ? 'M3（未安装 JEPA 运行包）'
      : (!jOn
          ? 'M3（已安装 JEPA · 当前手动关闭）'
          : (j.mode === 'jepa-onnx' || j.mode === 'jepa-ready' ? `JEPA 已开启 (${j.mode})` : `JEPA → M3 回退 (${j.reason ?? 'unknown'})`))
    lines.push(
      bold('  [6] 端侧 JEPA 运行包诊断与安装'),
      '',
      `  状态: ${statusText}  |  ready: ${Boolean(j.ready)}  |  modelId: ${j.modelId ?? '—'}`,
      `  说明: ${!jInstalled ? '未检测到本地 JEPA 运行包，自动运行在纯代数 M3 模式' : (!jOn ? '已手动关闭 JEPA，按 t 键可随时重新开启' : (j.reason ?? '就绪（进程内嵌侧载）'))}`,
      '',
      ...(jInstalled ? [dim('  t  切换 JEPA 开关（关闭自动回退 M3）')] : []),
      dim('  i 从本地目录/压缩包校验并安装 JEPA 运行包 · b 返回'),
    )
  } else if (state.screen === 'migrate') {
    const mig = v?.runtime?.migration ?? {}
    lines.push(
      bold('  [7] 数据迁移与启动本地图形控制台'),
      '',
      mig.alreadyV3
        ? '  当前数据根已是 V3 WIKI/ 三域布局。'
        : `  检测到 V2 布局：待写入 ${mig.toWriteCount ?? 0} 项 / 待归档 ${mig.toArchiveCount ?? 0} 项。`,
      '',
      '  u  启动本地回环图形控制台（同 AGY 原生界面）',
      ...(!mig.alreadyV3 && mig.canMigrate ? ['  m  执行 V2 → V3 零损原子迁移（整包备份）'] : []),
      '',
      dim('  b 返回'),
    )
  }

  if (state.statusMsg) {
    lines.push('', `  ${gold('›')} ${state.statusMsg}`)
  }
  return lines.join('\n') + '\n'
}

export async function runInteractiveCliMenu({
  dataRoot,
  paths: injectedPaths,
  pragmaticEncoder,
  version = '4.0.0',
  stdin = process.stdin,
  stdout = process.stdout,
  env = process.env,
  withLock,
  onDeployAgy,
  onLaunchUi,
} = {}) {
  const isInteractive = Boolean(stdin?.isTTY && stdout?.isTTY && env?.CI !== 'true' && env?.ARUPA_NON_INTERACTIVE !== '1')
  if (!isInteractive) {
    stdout.write(renderNonInteractiveSummary(version))
    return { interactive: false, exitCode: 0 }
  }

  const paths = injectedPaths && typeof injectedPaths === 'object' ? injectedPaths : resolvePaths({ dataRoot })
  const turnGate = createStaticTurnGate({ role: 'owner', source: 'cli-menu' })
  const reload = async () => buildDashboardViewModel({
    paths,
    turnGate,
    pragmaticEncoder,
    version,
    hostSurface: 'cli',
  })

  let state = createCliMenuState(await reload())
  const draw = () => {
    stdout.write('\x1b[2J\x1b[H')
    stdout.write(renderCliMenuFrame(state, { color: Boolean(stdout.isTTY) }))
  }

  const promptLine = async (question) => {
    stdin.setRawMode?.(false)
    stdout.write('\x1b[?25h')
    const rl = readline.createInterface({ input: stdin, output: stdout })
    try {
      return await new Promise((resolveAns) => rl.question(question, (ans) => resolveAns(ans.trim())))
    } finally {
      rl.close()
      readline.emitKeypressEvents(stdin)
      stdin.setRawMode?.(true)
      stdout.write('\x1b[?25l')
    }
  }

  readline.emitKeypressEvents(stdin)
  stdin.setRawMode?.(true)
  stdout.write('\x1b[?25l')

  try {
    draw()
    await new Promise((resolveDone) => {
      let busy = false
      const onKeypress = async (str, key) => {
        if (busy) return
        const { state: next, effect } = stepCliMenuKey(state, { ...(key ?? {}), str })
        state = next
        if (state.shouldQuit) {
          stdin.removeListener('keypress', onKeypress)
          resolveDone()
          return
        }
        if (effect) {
          busy = true
          try {
            if (effect.type === 'save_settings') {
              const r = await handleUiAction({ action: 'save_settings', params: { settings: effect.patch }, paths, turnGate, pragmaticEncoder, version, hostSurface: 'cli', withLock })
              state.statusMsg = r.ok ? '已保存设置。' : `失败：${r.error}`
              state.view = await reload()
            } else if (effect.type === 'toggle_pin') {
              const r = await handleUiAction({ action: 'toggle_pin', params: { id: effect.id, pinned: effect.pinned }, paths, turnGate, pragmaticEncoder, version, hostSurface: 'cli', withLock })
              state.statusMsg = r.ok ? `已${effect.pinned ? '钉住' : '取消钉住'} #${effect.id}` : `失败：${r.error}`
              state.view = await reload()
            } else if (effect.type === 'archive_fact') {
              const r = await handleUiAction({ action: 'archive_fact', params: { id: effect.id }, paths, turnGate, pragmaticEncoder, version, hostSurface: 'cli', withLock })
              state.statusMsg = r.ok ? `已非破坏性归档 #${effect.id}` : `失败：${r.error}`
              state.view = await reload()
            } else if (effect.type === 'genesis_prompt') {
              const userName = await promptLine('\n你的称呼（默认 用户）: ') || '用户'
              const assistantName = await promptLine('助手名字（默认 助手）: ') || '助手'
              const selfDescription = await promptLine('一句话自我定位: ')
              const r = await handleUiAction({
                action: 'genesis_persona',
                params: { genesis: { userName, assistantName, selfDescription } },
                paths, turnGate, pragmaticEncoder, version, hostSurface: 'cli', withLock,
              })
              state.statusMsg = r.ok ? '已完成空白库人格初始化。' : `已拦截：${r.error}`
              if (r.view) state.view = r.view
            } else if (effect.type === 'roll_persona_seed') {
              const r = await handleUiAction({
                action: 'roll_persona_seed',
                params: { seed: effect.seed, apply: effect.apply === true },
                paths, turnGate, pragmaticEncoder, version, hostSurface: 'cli', withLock,
              })
              if (!r.ok) {
                state.pendingRollSeed = null
                state.statusMsg = `ROLL 拦截：${r.error}`
              } else if (r.applied) {
                state.pendingRollSeed = null
                state.statusMsg = `已启用并锁定底色：${r.rolled?.title ?? ''}`
                if (r.view) state.view = r.view
              } else {
                state.pendingRollSeed = r.rolled?.seedInt ?? null
                state.statusMsg = `预览「${r.rolled?.title}」：${r.rolled?.previewDescription}（再按 y/r 确认启用）`
              }
            } else if (effect.type === 'reset_factory_persona') {
              const r = await handleUiAction({
                action: 'reset_factory_persona',
                params: { confirmToken: effect.confirmToken ?? '' },
                paths, turnGate, pragmaticEncoder, version, hostSurface: 'cli', withLock,
              })
              if (r.code === 'CONFIRMATION_REQUIRED' && r.confirmToken) {
                state.pendingResetToken = r.confirmToken
                state.statusMsg = `⚠ ${r.warning}（再按 x 确认，按其他键取消）`
              } else if (r.ok) {
                state.pendingResetToken = ''
                state.statusMsg = `已备份清空人设与潜态轨迹（清除 ${r.clearedCount ?? 0} 项，memory.db 保留）。`
                if (r.view) state.view = r.view
              } else {
                state.pendingResetToken = ''
                state.statusMsg = `恢复出厂失败：${r.error}`
              }
            } else if (effect.type === 'deploy_agy' && typeof onDeployAgy === 'function') {
              const res = await onDeployAgy(effect.scope)
              state.statusMsg = res?.ok ? `已部署 AGY 插件 (${effect.scope})，JEPA: ${res.jepa?.mode}` : '部署失败'
            } else if (effect.type === 'jepa_install_prompt') {
              const fromPath = await promptLine('\n请输入 JEPA 运行包目录或归档路径: ')
              if (fromPath) {
                const res = installJepaRuntime({ fromPath })
                state.statusMsg = res.ok ? `已安装 JEPA (${res.modelId})` : `安装失败: ${res.reason}`
                if (res.ok) state.view = await reload()
              }
            } else if (effect.type === 'apply_migration') {
              const r = await handleUiAction({ action: 'apply_migration', paths, turnGate, pragmaticEncoder, version, hostSurface: 'cli', withLock })
              state.statusMsg = r.ok ? `已完成迁移（写入 ${r.writtenCount} 项）` : `迁移失败: ${r.error}`
              if (r.view) state.view = r.view
            } else if (effect.type === 'launch_ui' && typeof onLaunchUi === 'function') {
              const info = await onLaunchUi()
              state.statusMsg = info?.launchUrl ? `本地控制台已启动: ${info.launchUrl}` : '本地控制台启动失败'
            } else if (effect.type === 'enter') {
              state.view = await reload()
            }
          } catch (err) {
            state.statusMsg = `操作异常: ${err?.message ?? err}`
          } finally {
            busy = false
          }
        }
        draw()
      }
      stdin.on('keypress', onKeypress)
    })
  } finally {
    stdin.setRawMode?.(false)
    stdout.write('\x1b[?25h')
  }
  return { interactive: true, exitCode: 0 }
}
