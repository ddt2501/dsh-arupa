#!/usr/bin/env node
/**
 * Arupa 3.0 (Pharos) 统一 CLI 入口（零外部依赖）。
 *
 * 子命令：
 *   arupa migrate ...         透传至 scripts/arupa-migrate.mjs（原地升级 / 回滚 / --from-dsh 克隆）
 *   arupa mcp ...             透传至 bin/arupa-mcp.mjs（Stdio / Streamable HTTP MCP 服务）
 *   arupa health [--data-root <path>] [--no-jepa] [--jepa-dir <path>] [--json]
 *   arupa jepa-status [--jepa-dir <path>] [--json]
 *   arupa --version | --help
 */

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve, dirname, join } from 'node:path'
import { createArupaMcpCore } from '../lib/mcp/index.js'
import { resolveJepaRuntimeDir, createPragmaticEncoderPort, createStaticTurnGate } from '../lib/ports/core.js'

const BIN_DIR = dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = resolve(BIN_DIR, '..')

function readVersion() {
  try {
    return JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8')).version ?? '3.0.0-dev'
  } catch {
    return '3.0.0-dev'
  }
}

function parseSimpleArgs(argv) {
  const flags = new Set()
  const values = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`)
    const eq = arg.indexOf('=')
    const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2)
    if (name === 'json' || name === 'no-jepa' || name === 'help') {
      if (eq >= 0) throw new Error(`Flag --${name} does not accept a value`)
      flags.add(name)
      continue
    }
    if (name !== 'data-root' && name !== 'jepa-dir') throw new Error(`Unknown flag: --${name}`)
    const val = eq >= 0 ? arg.slice(eq + 1) : argv[++i]
    if (!val || !val.trim() || val.startsWith('--')) throw new Error(`Missing value for --${name}`)
    if (Object.hasOwn(values, name)) throw new Error(`Duplicate flag: --${name}`)
    values[name] = val
  }
  return { flags, values }
}

function printHelp() {
  console.log(`arupa v${readVersion()} — Arupa 3.0 (Pharos) Unified CLI`)
  console.log('')
  console.log('Commands:')
  console.log('  migrate ...        Zero-loss v2->v3 layout migration, rollback & --from-dsh clone')
  console.log('  mcp ...            Zero-dependency MCP server (--stdio / --http)')
  console.log('  health             Sanitized health & degraded-mode check (--data-root, --json)')
  console.log('  jepa-status        Check shared JEPA sidecar runtime status (--jepa-dir, --json)')
  console.log('  --version          Print package version')
  console.log('  --help             Show this help')
}

const [cmd, ...rest] = process.argv.slice(2)

try {
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    printHelp()
    process.exit(0)
  }
  if (cmd === '--version' || cmd === '-v') {
    console.log(readVersion())
    process.exit(0)
  }
  if (cmd === 'migrate') {
    const script = join(PKG_ROOT, 'scripts', 'arupa-migrate.mjs')
    const r = spawnSync(process.execPath, [script, ...rest], { stdio: 'inherit' })
    process.exit(r.status ?? 1)
  }
  if (cmd === 'mcp') {
    const script = join(BIN_DIR, 'arupa-mcp.mjs')
    const r = spawnSync(process.execPath, [script, ...rest], { stdio: 'inherit' })
    process.exit(r.status ?? 1)
  }
  if (cmd === 'health') {
    const { flags, values } = parseSimpleArgs(rest)
    const core = createArupaMcpCore({
      dataRoot: values['data-root'],
      turnGate: createStaticTurnGate({ role: 'owner', source: 'cli-health' }),
      pragmaticEncoder: createPragmaticEncoderPort({
        enabled: !flags.has('no-jepa'),
        ...(values['jepa-dir'] ? { runtimeDir: values['jepa-dir'] } : {}),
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
    const info = resolveJepaRuntimeDir(values['jepa-dir'] ? { runtimeDir: values['jepa-dir'] } : {})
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
  console.error(`[arupa] Unknown command: ${cmd}`)
  printHelp()
  process.exit(1)
} catch (err) {
  console.error(`[arupa] ERROR: ${err?.message ?? err}`)
  process.exit(1)
}
