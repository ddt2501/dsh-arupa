#!/usr/bin/env node
/**
 * Arupa 3.0 零外部依赖 MCP Server CLI（Stdio + Streamable HTTP `2025-03-26`）。
 *
 * 用法：
 *   node bin/arupa-mcp.mjs --stdio --data-root <path> [--role owner] [--no-jepa] [--jepa-dir <dir>]
 *   node bin/arupa-mcp.mjs --http --port <n> [--host 127.0.0.1] --data-root <path> (--token-env VAR | --token-file <path>)
 *
 * 安全红线：
 *   - 绝不打印 Bearer Token 到 stdout/stderr；
 *   - `--token-file` 逐段拒绝祖先 symlink/junction，仅在 `startHttpServer` 绑定成功后通过 `O_NOFOLLOW` + `0o600` 原子落盘，并在退出时清理；
 *   - `--role` 与 `--port` 严格白名单校验。
 */

import { randomBytes } from 'node:crypto'
import { closeSync, constants, fchmodSync, fstatSync, lstatSync, openSync, renameSync, rmSync, writeSync } from 'node:fs'
import { dirname, join, parse as parsePath, resolve } from 'node:path'
import {
  createArupaMcpCore,
  startStdioServer,
  startHttpServer,
  generateAuthToken,
  isLoopbackHost,
  isStrongToken,
  MIN_TOKEN_LENGTH,
} from '../lib/mcp/index.js'
import { createStaticTurnGate, createPragmaticEncoderPort, TURN_GATE_ROLES } from '../lib/ports/core.js'
import { resolveAgyDataRoot, resolveAgyTurnGate } from '../lib/agy/index.js'
import { expandHomePath, resolvePaths } from '../lib/paths.js'
import { readRuntimeUiConfig } from '../lib/ui/index.js'

const BOOL_FLAGS = new Set(['stdio', 'http', 'no-jepa', 'help'])
const VALUE_FLAGS = new Set(['data-root', 'host', 'port', 'role', 'jepa-dir', 'token-env', 'token-file', 'assistant', 'user'])
const ALLOWED_ROLES = new Set(Array.isArray(TURN_GATE_ROLES) ? TURN_GATE_ROLES : Object.values(TURN_GATE_ROLES ?? { OWNER: 'owner', PEER_BOT: 'peer_bot', HANDOFF: 'handoff', READONLY: 'readonly' }))
const PORT_RE = /^\d+$/

function parseCliArgs(argv) {
  const flags = new Set()
  const values = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-h') { flags.add('help'); continue }
    if (!arg.startsWith('--')) throw new Error(`Unexpected positional argument: ${arg}`)
    const eq = arg.indexOf('=')
    const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2)
    if (BOOL_FLAGS.has(name)) {
      if (eq >= 0) throw new Error(`Flag --${name} does not accept a value`)
      flags.add(name)
      continue
    }
    if (!VALUE_FLAGS.has(name)) throw new Error(`Unknown flag: --${name}`)
    let val
    if (eq >= 0) {
      val = arg.slice(eq + 1)
    } else {
      if (i + 1 >= argv.length) throw new Error(`Missing value for --${name}`)
      val = argv[++i]
      if (val.startsWith('--')) throw new Error(`Missing value for --${name} (got flag ${val})`)
    }
    if (!val.trim()) throw new Error(`Empty value for --${name}`)
    if (Object.hasOwn(values, name)) throw new Error(`Duplicate flag: --${name}`)
    values[name] = val
  }
  return { flags, values }
}

function lstatOrNull(p) {
  try {
    return lstatSync(p)
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return null
    throw err
  }
}

function assertNoSymlinkAncestors(absFilePath) {
  const parent = dirname(absFilePath)
  const parsed = parsePath(parent)
  const segs = parent.slice(parsed.root.length).split(/[\\/]+/).filter(Boolean)
  let cur = parsed.root
  for (const seg of segs) {
    cur = join(cur, seg)
    const st = lstatOrNull(cur)
    if (!st) throw new Error(`TOKEN_FILE_PARENT_MISSING: ${cur}`)
    if (st.isSymbolicLink()) throw new Error(`TOKEN_FILE_SYMLINK_REJECTED: ${cur}`)
    if (!st.isDirectory()) throw new Error(`TOKEN_FILE_PARENT_INVALID: ${cur}`)
  }
}

function writeTokenFileSafe(filePath, token) {
  const abs = resolve(expandHomePath(filePath))
  assertNoSymlinkAncestors(abs)
  const existing = lstatOrNull(abs)
  if (existing) {
    if (existing.isSymbolicLink()) throw new Error(`TOKEN_FILE_SYMLINK_REJECTED: ${abs}`)
    if (!existing.isFile()) throw new Error(`TOKEN_FILE_INVALID: ${abs}`)
  }
  const tmpPath = `${abs}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
  const createFlags = constants.O_WRONLY
    | constants.O_CREAT
    | constants.O_EXCL
    | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
  const fd = openSync(tmpPath, createFlags, 0o600)
  try {
    const st = fstatSync(fd)
    if (!st.isFile()) throw new Error(`TOKEN_FILE_INVALID: ${tmpPath}`)
    if (process.platform !== 'win32') {
      try { fchmodSync(fd, 0o600) } catch { /* ignore */ }
    }
    const buf = Buffer.from(`${token}\n`, 'utf8')
    let off = 0
    while (off < buf.length) {
      off += writeSync(fd, buf, off, buf.length - off)
    }
  } catch (err) {
    closeSync(fd)
    try { rmSync(tmpPath, { force: true }) } catch { /* ignore */ }
    throw err
  }
  closeSync(fd)
  try {
    renameSync(tmpPath, abs)
  } catch (err) {
    try { rmSync(tmpPath, { force: true }) } catch { /* ignore */ }
    throw err
  }
  return abs
}

function printHelp() {
  console.error('Usage: arupa-mcp (--stdio | --http) --data-root <path> [options]')
  console.error('  --stdio                Run JSON-RPC 2.0 over stdin/stdout (default)')
  console.error('  --http                 Run Streamable HTTP POST /mcp on loopback only')
  console.error('  --host <ip>            Loopback host (default 127.0.0.1; 0.0.0.0 rejected)')
  console.error('  --port <n>             TCP port for --http (default 0)')
  console.error('  --data-root <path>     Persona data root directory')
  console.error('  --role <role>          owner | peer_bot | handoff | readonly (default owner)')
  console.error('  --no-jepa              Disable JEPA PragmaticEncoderPort (force M3 fallback)')
  console.error('  --jepa-dir <path>      Explicit JEPA sidecar runtime/model directory')
  console.error('  --token-env <NAME>     Read Bearer token from env var NAME for --http (required unless --token-file is set)')
  console.error('  --token-file <path>    Write generated Bearer token (mode 0o600, no symlink, written post-bind; required unless --token-env is set)')
}

try {
  const { flags, values } = parseCliArgs(process.argv.slice(2))
  if (flags.has('help')) {
    printHelp()
    process.exit(0)
  }
  const useHttp = flags.has('http')
  const useStdio = flags.has('stdio') || !useHttp
  if (useHttp && flags.has('stdio')) {
    throw new Error('Flags --stdio and --http are mutually exclusive')
  }
  let turnGate
  if (values.role !== undefined) {
    if (!ALLOWED_ROLES.has(values.role)) {
      throw new Error(`Invalid --role: ${values.role} (allowed: ${[...ALLOWED_ROLES].join(', ')})`)
    }
    turnGate = createStaticTurnGate({ role: values.role, source: 'mcp-cli' })
  } else {
    // Respect ARUPA_TURN_ROLE / ARUPA_DISABLED env gate (defaults to local 'owner' when unset; invalid fails closed)
    turnGate = resolveAgyTurnGate(process.env).turnGate
  }

  let httpOpts = null
  if (useHttp) {
    const host = values.host ?? '127.0.0.1'
    if (!isLoopbackHost(host)) {
      throw new Error(`MCP_NON_LOOPBACK_REJECTED: ${host}`)
    }
    const portStr = values.port ?? '0'
    if (!PORT_RE.test(portStr)) {
      throw new Error(`MCP_INVALID_PORT: ${portStr}`)
    }
    const port = Number(portStr)
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error(`MCP_INVALID_PORT: ${portStr}`)
    }
    if (values['token-env'] && values['token-file']) {
      throw new Error('Flags --token-env and --token-file are mutually exclusive')
    }
    if (!values['token-env'] && !values['token-file']) {
      throw new Error('MCP_HTTP_TOKEN_REQUIRED: --http requires either --token-env <NAME> or --token-file <path>')
    }
    let token
    if (values['token-env']) {
      token = process.env[values['token-env']] ?? ''
      if (!isStrongToken(token)) {
        throw new Error(`Env var ${values['token-env']} must contain a non-whitespace token of at least ${MIN_TOKEN_LENGTH} chars`)
      }
    } else {
      token = generateAuthToken()
    }
    httpOpts = { host, port, token }
  }

  const resolvedDataRoot = values['data-root']
    ? expandHomePath(values['data-root'])
    : (process.env.ARUPA_DATA_ROOT ? resolveAgyDataRoot({}, process.env) : undefined)
  const pathsForRoot = resolvePaths({ dataRoot: resolvedDataRoot, assistantName: values.assistant })
  const pragmaticEncoder = createPragmaticEncoderPort({
    enabled: !flags.has('no-jepa'),
    ...(values['jepa-dir'] ? { runtimeDir: expandHomePath(values['jepa-dir']) } : {}),
    ...(flags.has('no-jepa') ? {} : {
      isEnabled: () => {
        try {
          return readRuntimeUiConfig(pathsForRoot, { userName: values.user, assistantName: values.assistant }).jepa.enabled !== false
        } catch {
          return false
        }
      },
    }),
  })
  const core = createArupaMcpCore({
    dataRoot: resolvedDataRoot,
    assistantName: values.assistant,
    userName: values.user,
    turnGate,
    pragmaticEncoder,
  })

  if (useHttp && httpOpts) {
    const { host, port, token } = httpOpts
    const srv = await startHttpServer(core, { host, port, token })
    let writtenTokenFile = null
    if (values['token-file']) {
      try {
        writtenTokenFile = writeTokenFileSafe(values['token-file'], token)
      } catch (err) {
        await srv.close()
        core.dispose()
        throw err
      }
    }
    // Never print the Bearer token!
    console.error(`[arupa-mcp] HTTP listening at ${srv.url}`)
    const shutdown = async () => {
      await srv.close()
      if (writtenTokenFile) {
        try { rmSync(writtenTokenFile, { force: true }) } catch { /* ignore */ }
      }
      core.dispose()
      process.exit(0)
    }
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  } else if (useStdio) {
    const srv = startStdioServer(core)
    const shutdown = async () => {
      srv.close()
      await srv.drain?.()
      core.dispose()
      process.exit(0)
    }
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  }
} catch (err) {
  console.error(`[arupa-mcp] ERROR: ${err?.message ?? err}`)
  process.exit(1)
}
