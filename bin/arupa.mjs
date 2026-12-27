#!/usr/bin/env node
/**
 * Arupa 3.0 (Pharos) 统一 CLI 入口（零外部依赖）。
 *
 * 子命令：
 *   arupa migrate ...         透传至 bin/arupa-migrate.mjs（原地升级 / 回滚 / --from-dsh 克隆）
 *   arupa mcp ...             透传至 bin/arupa-mcp.mjs（Stdio / Streamable HTTP MCP 服务）
 *   arupa deploy ...          部署 AGY 原生插件（global / workspace，共享外置 dataRoot）
 *   arupa turn-step ...       执行单轮潜态步进并返回脱敏瞬态后缀
 *   arupa health [--data-root <path>] [--no-jepa] [--jepa-dir <path>] [--json]
 *   arupa jepa-status [--jepa-dir <path>] [--json]
 *   arupa --version | --help
 */

import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve, dirname, join } from 'node:path'
import { createArupaMcpCore } from '../lib/mcp/index.js'
import { assertOwnerTurn, resolveJepaRuntimeDir, createPragmaticEncoderPort, createStaticTurnGate } from '../lib/ports/core.js'
import { arupaTurnStep, deployAgyPlugin, resolveAgyDataRoot, resolveAgyTurnGate, withArupaWriterLock } from '../lib/agy/index.js'
import { installJepaRuntime, readRuntimeUiConfig, runInteractiveCliMenu, startLocalUiServer } from '../lib/ui/index.js'
import {
  evaluateHeartbeatTick,
  commitProactiveSpeak,
  getProactiveStatusView,
  rollbackHeartbeatTrigger,
} from '../lib/proactive/core.js'
import { expandHomePath, resolvePaths } from '../lib/paths.js'

const BIN_DIR = dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = resolve(BIN_DIR, '..')

function readVersion() {
  try {
    return JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8')).version ?? '3.0.0-dev'
  } catch {
    return '3.0.0-dev'
  }
}

function parseFlags(argv, boolAllow, valueAllow) {
  const flags = new Set()
  const values = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`)
    const eq = arg.indexOf('=')
    const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2)
    if (boolAllow.has(name)) {
      if (eq >= 0) throw new Error(`Flag --${name} does not accept a value`)
      flags.add(name)
      continue
    }
    if (!valueAllow.has(name)) throw new Error(`Unknown flag: --${name}`)
    const val = eq >= 0 ? arg.slice(eq + 1) : argv[++i]
    if (!val || !val.trim() || val.startsWith('--')) throw new Error(`Missing value for --${name}`)
    if (Object.hasOwn(values, name)) throw new Error(`Duplicate flag: --${name}`)
    values[name] = val
  }
  return { flags, values }
}

function parseSimpleArgs(argv) {
  return parseFlags(argv, new Set(['json', 'no-jepa', 'help']), new Set(['data-root', 'jepa-dir']))
}

function printHelp() {
  console.log(`arupa v${readVersion()} — Arupa 3.0 (Pharos) Unified CLI`)
  console.log('')
  console.log('Commands:')
  console.log('  menu               Interactive terminal menu (default when run with no args in a TTY)')
  console.log('  ui                 Launch loopback web console (--data-root, --port, --host, --open, --no-jepa)')
  console.log('  migrate ...        Zero-loss v2->v3 layout migration, rollback & --from-dsh clone')
  console.log('  mcp ...            Zero-dependency MCP server (--stdio / --http)')
  console.log('  deploy             Deploy native AGY plugin (--target agy --scope global|workspace --data-root)')
  console.log('  turn-step          Step latent state once and emit sanitized suffix (--data-root --text)')
  console.log('  health             Sanitized health & degraded-mode check (--data-root, --json)')
  console.log('  jepa-status        Check shared JEPA sidecar runtime status (--jepa-dir, --json)')
  console.log('  jepa-install       Verify and install local JEPA runtime (--from <path> [--target] [--dry-run] [--json])')
  console.log('  heartbeat          Evaluate zero-token NHPP/Obsession pre-gate, ack, or status')
  console.log('  --version          Print package version')
  console.log('  --help             Show this help')
}

function openBrowserNoShell(url) {
  try {
    if (process.platform === 'win32') {
      const p = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore', windowsHide: true })
      p.unref()
      return true
    }
    const opener = process.platform === 'darwin' ? 'open' : 'xdg-open'
    const p = spawn(opener, [url], { detached: true, stdio: 'ignore', windowsHide: true })
    p.unref()
    return true
  } catch {
    return false
  }
}

const [cmd, ...rest] = process.argv.slice(2)

try {
  if (!cmd) {
    const canTty = Boolean(process.stdin.isTTY && process.stdout.isTTY && process.env.CI !== 'true' && process.env.ARUPA_NON_INTERACTIVE !== '1')
    if (canTty) {
      const dataRoot = resolveAgyDataRoot({}, process.env)
      const pathsForRoot = resolvePaths({ dataRoot })
      const enc = createPragmaticEncoderPort({
        enabled: true,
        isEnabled: () => {
          try { return readRuntimeUiConfig(pathsForRoot).jepa.enabled !== false } catch { return false }
        },
      })
      if (enc.status().enabled) await enc.ready()
      const res = await runInteractiveCliMenu({
        dataRoot,
        pragmaticEncoder: enc,
        version: readVersion(),
        withLock: (fn) => withArupaWriterLock(join(dataRoot, 'RUNTIME', 'state'), fn),
        onDeployAgy: async (scope) => deployAgyPlugin({ scope, dataRoot, initDataRoot: false }),
        onLaunchUi: async () => {
          const srv = await startLocalUiServer({ dataRoot, pragmaticEncoder: enc, version: readVersion(), withLock: (fn) => withArupaWriterLock(join(dataRoot, 'RUNTIME', 'state'), fn) })
          openBrowserNoShell(srv.launchUrl)
          return srv
        },
      })
      enc.dispose()
      process.exit(res.exitCode ?? 0)
    }
    printHelp()
    process.exit(0)
  }
  if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    printHelp()
    process.exit(0)
  }
  if (cmd === 'menu') {
    const { flags, values } = parseFlags(rest, new Set(['no-jepa', 'help']), new Set(['data-root', 'jepa-dir']))
    if (flags.has('help')) {
      console.log('Usage: arupa menu [--data-root <path>] [--no-jepa] [--jepa-dir <path>]')
      process.exit(0)
    }
    const dataRoot = resolveAgyDataRoot({ dataRoot: values['data-root'] }, process.env)
    const pathsForRoot = resolvePaths({ dataRoot })
    const enc = createPragmaticEncoderPort({
      enabled: !flags.has('no-jepa'),
      ...(values['jepa-dir'] ? { runtimeDir: expandHomePath(values['jepa-dir']) } : {}),
      ...(flags.has('no-jepa') ? {} : {
        isEnabled: () => {
          try { return readRuntimeUiConfig(pathsForRoot).jepa.enabled !== false } catch { return false }
        },
      }),
    })
    if (!flags.has('no-jepa') && enc.status().enabled) await enc.ready()
    const res = await runInteractiveCliMenu({
      dataRoot,
      pragmaticEncoder: enc,
      version: readVersion(),
      withLock: (fn) => withArupaWriterLock(join(dataRoot, 'RUNTIME', 'state'), fn),
      onDeployAgy: async (scope) => deployAgyPlugin({ scope, dataRoot, initDataRoot: false }),
      onLaunchUi: async () => {
        const srv = await startLocalUiServer({ dataRoot, pragmaticEncoder: enc, version: readVersion(), withLock: (fn) => withArupaWriterLock(join(dataRoot, 'RUNTIME', 'state'), fn) })
        openBrowserNoShell(srv.launchUrl)
        return srv
      },
    })
    enc.dispose()
    process.exit(res.exitCode ?? 0)
  }
  if (cmd === 'ui') {
    const { flags, values } = parseFlags(rest, new Set(['open', 'no-jepa', 'json', 'help']), new Set(['data-root', 'host', 'port', 'jepa-dir']))
    if (flags.has('help')) {
      console.log('Usage: arupa ui [--data-root <path>] [--host 127.0.0.1] [--port 0] [--open] [--no-jepa] [--jepa-dir <path>] [--json]')
      process.exit(0)
    }
    const dataRoot = resolveAgyDataRoot({ dataRoot: values['data-root'] }, process.env)
    const pathsForRoot = resolvePaths({ dataRoot })
    const port = values.port !== undefined ? Number(values.port) : 0
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Invalid --port: ${values.port}`)
    const enc = createPragmaticEncoderPort({
      enabled: !flags.has('no-jepa'),
      ...(values['jepa-dir'] ? { runtimeDir: expandHomePath(values['jepa-dir']) } : {}),
      ...(flags.has('no-jepa') ? {} : {
        isEnabled: () => {
          try { return readRuntimeUiConfig(pathsForRoot).jepa.enabled !== false } catch { return false }
        },
      }),
    })
    if (!flags.has('no-jepa') && enc.status().enabled) await enc.ready()
    const srv = await startLocalUiServer({
      dataRoot,
      host: values.host ?? '127.0.0.1',
      port,
      pragmaticEncoder: enc,
      version: readVersion(),
      withLock: (fn) => withArupaWriterLock(join(dataRoot, 'RUNTIME', 'state'), fn),
    })
    if (flags.has('json')) console.log(JSON.stringify({ ok: true, host: srv.host, port: srv.port, url: srv.launchUrl }, null, 2))
    else console.log(`[arupa ui] Listening on ${srv.launchUrl} (Ctrl+C to stop)`)
    if (flags.has('open')) openBrowserNoShell(srv.launchUrl)
    const shutdown = async () => {
      await srv.close()
      enc.dispose()
      process.exit(0)
    }
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
    await new Promise(() => {})
  }
  if (cmd === 'jepa-install') {
    const { flags, values } = parseFlags(rest, new Set(['dry-run', 'json', 'help']), new Set(['from', 'target']))
    if (flags.has('help')) {
      console.log('Usage: arupa jepa-install --from <dir-or-archive> [--target <dir>] [--dry-run] [--json]')
      process.exit(0)
    }
    if (!values.from) throw new Error('Missing required --from <dir-or-archive>')
    const res = installJepaRuntime({
      fromPath: values.from,
      targetDir: values.target,
      dryRun: flags.has('dry-run'),
    })
    if (flags.has('json')) console.log(JSON.stringify(res, null, 2))
    else console.log(`[arupa jepa-install] ok=${res.ok} dryRun=${res.dryRun} installed=${res.installed} modelId=${res.modelId ?? 'none'} reason=${res.reason ?? 'none'}`)
    process.exit(res.ok ? 0 : 1)
  }
  if (cmd === '--version' || cmd === '-v') {
    console.log(readVersion())
    process.exit(0)
  }
  if (cmd === 'migrate') {
    const script = join(BIN_DIR, 'arupa-migrate.mjs')
    const r = spawnSync(process.execPath, [script, ...rest], { stdio: 'inherit' })
    process.exit(r.status ?? 1)
  }
  if (cmd === 'mcp') {
    const script = join(BIN_DIR, 'arupa-mcp.mjs')
    const r = spawnSync(process.execPath, [script, ...rest], { stdio: 'inherit' })
    process.exit(r.status ?? 1)
  }
  if (cmd === 'deploy') {
    const { flags, values } = parseFlags(
      rest,
      new Set(['dry-run', 'no-init', 'json', 'help']),
      new Set(['target', 'scope', 'workspace', 'target-dir', 'data-root', 'jepa-dir']),
    )
    if (flags.has('help')) {
      console.log('Usage: arupa deploy --target agy [--scope global|workspace] [--workspace <path>] [--target-dir <path>] [--data-root <path>] [--jepa-dir <path>] [--dry-run] [--no-init] [--json]')
      process.exit(0)
    }
    const target = (values.target ?? 'agy').toLowerCase()
    if (target !== 'agy') throw new Error(`Unsupported deploy target: ${target} (only 'agy' is supported)`)
    const res = deployAgyPlugin({
      scope: values.scope ?? 'global',
      workspaceDir: values.workspace,
      targetDir: values['target-dir'],
      dataRoot: values['data-root'],
      jepaDir: values['jepa-dir'],
      dryRun: flags.has('dry-run'),
      initDataRoot: !flags.has('no-init'),
    })
    if (flags.has('json')) console.log(JSON.stringify(res, null, 2))
    else console.log(`[arupa deploy] ok=${res.ok} dryRun=${res.dryRun} scope=${res.scope} pluginDir=${res.pluginDir} dataRoot=${res.dataRoot} jepaMode=${res.jepa.mode}`)
    process.exit(0)
  }
  if (cmd === 'turn-step') {
    const { flags, values } = parseFlags(
      rest,
      new Set(['json', 'help']),
      new Set(['data-root', 'text', 'conv-id', 'step', 'turn-key']),
    )
    if (flags.has('help')) {
      console.log('Usage: arupa turn-step --data-root <path> --text <msg> [--conv-id <id>] [--step <n>] [--turn-key <key>] [--json]')
      process.exit(0)
    }
    if (!values.text) throw new Error('Missing required --text')
    const stepIdx = values.step !== undefined ? Number(values.step) : undefined
    if (stepIdx !== undefined && !Number.isInteger(stepIdx)) throw new Error(`Invalid --step: ${values.step}`)
    const envGate = resolveAgyTurnGate(process.env)
    const res = await arupaTurnStep({
      dataRoot: values['data-root'],
      turnGate: envGate.turnGate,
      userText: values.text,
      conversationId: values['conv-id'],
      stepIdx,
      turnKey: values['turn-key'],
    })
    if (flags.has('json')) console.log(JSON.stringify(res, null, 2))
    else console.log(res.suffix || `[arupa turn-step] turnCount=${res.turnCount} skipped=${res.skipped}`)
    process.exit(0)
  }
  if (cmd === 'health') {
    const { flags, values } = parseSimpleArgs(rest)
    const dataRoot = values['data-root'] ? expandHomePath(values['data-root']) : undefined
    const pathsForRoot = resolvePaths({ dataRoot })
    const core = createArupaMcpCore({
      dataRoot,
      turnGate: createStaticTurnGate({ role: 'owner', source: 'cli-health' }),
      pragmaticEncoder: createPragmaticEncoderPort({
        enabled: !flags.has('no-jepa'),
        ...(values['jepa-dir'] ? { runtimeDir: expandHomePath(values['jepa-dir']) } : {}),
        ...(flags.has('no-jepa') ? {} : {
          isEnabled: () => {
            try { return readRuntimeUiConfig(pathsForRoot).jepa.enabled !== false } catch { return false }
          },
        }),
      }),
    })
    if (!flags.has('no-jepa')) await core.ready()
    const health = core.buildHealth()
    core.dispose()
    if (flags.has('json')) {
      console.log(JSON.stringify(health, null, 2))
    } else {
      console.log(`[arupa health] ok=${health.ok} degraded=${health.degraded} layout=${health.layout} factMemoryReady=${health.factMemoryReady} jepaMode=${health.jepa.mode}`)
    }
    process.exit(0)
  }
  if (cmd === 'jepa-status') {
    const { flags, values } = parseSimpleArgs(rest)
    const info = resolveJepaRuntimeDir(values['jepa-dir'] ? { runtimeDir: expandHomePath(values['jepa-dir']) } : {})
    const out = {
      found: info.found,
      modelId: info.modelId,
      mode: info.found ? 'jepa-ready' : 'm3-fallback',
      reason: info.reason,
      hasManifest: Boolean(info.manifestPath),
    }
    if (flags.has('json')) console.log(JSON.stringify(out, null, 2))
    else console.log(`[arupa jepa-status] found=${out.found} mode=${out.mode} reason=${out.reason ?? 'none'}`)
    process.exit(0)
  }
  if (cmd === 'heartbeat') {
    const sub = rest[0] && !rest[0].startsWith('--') ? rest[0] : 'tick'
    const subRest = sub === 'tick' && rest[0] !== 'tick' ? rest : rest.slice(1)
    if (sub === 'status') {
      const { flags, values } = parseFlags(subRest, new Set(['json', 'help']), new Set(['data-root']))
      if (flags.has('help')) {
        console.log('Usage: arupa heartbeat status [--data-root <path>] [--json]')
        process.exit(0)
      }
      const dataRoot = resolveAgyDataRoot({ dataRoot: values['data-root'] }, process.env)
      const envGate = resolveAgyTurnGate(process.env)
      assertOwnerTurn(envGate.turnGate, 'cli:heartbeat:status')
      const pathsForRoot = resolvePaths({ dataRoot })
      const uiCfg = readRuntimeUiConfig(pathsForRoot)
      const status = getProactiveStatusView(pathsForRoot, { uiConfig: uiCfg })
      if (flags.has('json')) console.log(JSON.stringify(status, null, 2))
      else console.log(`[arupa heartbeat status] enabled=${status.enabled} obsession=${status.obsession.state} today=${status.todayCount}/${status.maxPerDay} unanswered=${status.unansweredCount}/${status.maxUnanswered} sleepBuffer=${status.sleepBufferCount} lastDecay=${status.lastDecayDate ?? 'never'}`)
      process.exit(0)
    }
    if (sub === 'ack') {
      const { flags, values } = parseFlags(subRest, new Set(['json', 'help']), new Set(['data-root', 'trigger-id', 'text']))
      if (flags.has('help')) {
        console.log('Usage: arupa heartbeat ack --trigger-id <id> --text <draft> [--data-root <path>] [--json]')
        process.exit(0)
      }
      if (!values['trigger-id'] || !values['trigger-id'].trim()) throw new Error('Missing required --trigger-id')
      if (!values.text) throw new Error('Missing required --text')
      const dataRoot = resolveAgyDataRoot({ dataRoot: values['data-root'] }, process.env)
      const envGate = resolveAgyTurnGate(process.env)
      assertOwnerTurn(envGate.turnGate, 'cli:heartbeat:ack')
      const pathsForRoot = resolvePaths({ dataRoot })
      const uiCfg = readRuntimeUiConfig(pathsForRoot)
      const res = await withArupaWriterLock(pathsForRoot.state, async () => commitProactiveSpeak(pathsForRoot, {
        triggerId: values['trigger-id'] ?? '',
        draftText: values.text,
        uiConfig: uiCfg,
      }))
      if (flags.has('json')) console.log(JSON.stringify(res, null, 2))
      else console.log(res.approved ? res.finalText : 'NO_REPLY')
      process.exit(0)
    }
    if (sub === 'rollback') {
      const { flags, values } = parseFlags(subRest, new Set(['json', 'help']), new Set(['data-root', 'trigger-id']))
      if (flags.has('help')) {
        console.log('Usage: arupa heartbeat rollback --trigger-id <id> [--data-root <path>] [--json]')
        process.exit(0)
      }
      if (!values['trigger-id'] || !values['trigger-id'].trim()) throw new Error('Missing required --trigger-id')
      const dataRoot = resolveAgyDataRoot({ dataRoot: values['data-root'] }, process.env)
      const envGate = resolveAgyTurnGate(process.env)
      assertOwnerTurn(envGate.turnGate, 'cli:heartbeat:rollback')
      const pathsForRoot = resolvePaths({ dataRoot })
      const res = await withArupaWriterLock(pathsForRoot.state, async () => rollbackHeartbeatTrigger(pathsForRoot, {
        triggerId: values['trigger-id'].trim(),
      }))
      if (flags.has('json')) console.log(JSON.stringify(res, null, 2))
      else console.log(`[arupa heartbeat rollback] rolledBack=${res.rolledBack} reason=${res.reason}`)
      process.exit(0)
    }
    if (sub !== 'tick') throw new Error(`Unknown heartbeat subcommand: ${sub}`)
    const { flags, values } = parseFlags(
      subRest,
      new Set(['gate', 'force', 'no-silent', 'json', 'help']),
      new Set(['data-root', 'action', 'webhook']),
    )
    if (flags.has('help')) {
      console.log('Usage: arupa heartbeat [tick] [--data-root <path>] [--gate] [--force] [--action proactive_speak|silent_prep|silent_consolidate] [--webhook http://127.0.0.1:...] [--json]')
      process.exit(0)
    }
    const webhookUrl = values.webhook ?? ''
    if (webhookUrl) {
      let parsedUrl
      try { parsedUrl = new URL(webhookUrl) } catch { throw new Error('Invalid --webhook URL') }
      const host = parsedUrl.hostname.toLowerCase()
      const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
      if (parsedUrl.protocol !== 'http:' || !isLoopback || parsedUrl.username || parsedUrl.password) {
        throw new Error('WEBHOOK_LOOPBACK_ONLY: --webhook only accepts credential-free http://127.0.0.1 / localhost / [::1]')
      }
    }
    const dataRoot = resolveAgyDataRoot({ dataRoot: values['data-root'] }, process.env)
    const pathsForRoot = resolvePaths({ dataRoot })
    const uiCfg = readRuntimeUiConfig(pathsForRoot)
    const envGate = resolveAgyTurnGate(process.env)
    if (envGate.disabled) {
      if (!flags.has('gate')) console.log(JSON.stringify({ triggered: false, action: 'noop', reason: 'disabled' }))
      process.exit(0)
    }
    assertOwnerTurn(envGate.turnGate, 'cli:heartbeat:tick')
    const tickRes = await withArupaWriterLock(pathsForRoot.state, async () => evaluateHeartbeatTick(pathsForRoot, {
      uiConfig: uiCfg,
      force: flags.has('force'),
      forceAction: values.action ?? '',
      allowSilent: !flags.has('no-silent'),
    }))
    if (tickRes.triggered && webhookUrl) {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 5000)
      try {
        const whRes = await fetch(webhookUrl, {
          method: 'POST',
          redirect: 'error',
          headers: { 'Content-Type': 'application/cloudevents+json' },
          body: JSON.stringify(tickRes),
          signal: ctrl.signal,
        })
        if (!whRes.ok) {
          throw new Error(`Webhook delivery failed with HTTP ${whRes.status}`)
        }
      } catch (whErr) {
        if (tickRes.triggerId) {
          try {
            await withArupaWriterLock(pathsForRoot.state, async () => rollbackHeartbeatTrigger(pathsForRoot, { triggerId: tickRes.triggerId }))
          } catch { /* best-effort */ }
        }
        throw whErr
      } finally {
        clearTimeout(timer)
      }
    }
    if (flags.has('gate') && !tickRes.triggered) {
      process.exit(0)
    }
    if (flags.has('json') || flags.has('gate')) {
      console.log(JSON.stringify(tickRes, null, 2))
    } else {
      console.log(`[arupa heartbeat] triggered=${tickRes.triggered} action=${tickRes.action} reason=${tickRes.reason ?? 'ok'}`)
    }
    process.exit(0)
  }
  console.error(`[arupa] Unknown command: ${cmd}`)
  printHelp()
  process.exit(1)
} catch (err) {
  console.error(`[arupa] ERROR: ${err?.message ?? err}`)
  process.exit(1)
}
