/**
 * Arupa 4.0 AGY 原生插件部署器（同时兼容 AGY Desktop 与 AGY CLI）。
 *
 * 严格遵循 AGY `plugins.md` / `hooks.md` / `mcp_servers.md`：
 *   - `hooks.json` 置于插件根目录（原生插件不走 extension staging）；
 *   - `plugin.json`、`mcp_config.json`、`hooks/run-hook.mjs`、`rules/AGENTS.md`、`skills/<name>/SKILL.md`；
 *   - **绝不使用 `$PLUGIN_DATA`** 作为 `dataRoot`，统一绑定外置共享路径（默认 `~/.arupa/personas/default`）；
 *   - 绝不覆盖既有 `CORE.md`、`WIKI/` 或 `memory.db`。
 */

import { randomBytes } from 'node:crypto'
import { closeSync, constants, existsSync, lstatSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { PACKAGE_ROOT, expandHomePath, resolvePaths, resolveActiveWikiLayout } from '../paths.js'
import { openMemoryStore } from '../memory/core.js'
import { resolveJepaRuntimeDir } from '../ports/core.js'
import { resolveAgyDataRoot } from './env-gate.js'
import { ensureSafeDir } from './turn-lock.js'

const PLUGIN_NAME = 'arupa'

function readPkgVersion(pkgRoot) {
  try {
    const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'))
    return typeof pkg?.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '4.0.0-dev'
  } catch {
    return '4.0.0-dev'
  }
}

function buildPluginFiles({ mcpScript, hookScript, dataRoot, jepaDir, version, logoSvg }) {
  const mcpEnv = {
    ARUPA_DATA_ROOT: dataRoot,
    ...(jepaDir ? { ARUPA_JEPA_DIR: jepaDir } : {}),
  }
  const pluginJson = JSON.stringify({
    name: PLUGIN_NAME,
    version,
    description: 'Arupa 4.0 (Event Horizon) cross-session persona and fact memory engine for Antigravity Desktop and CLI.',
    ...(logoSvg ? { logo: 'assets/logo.svg' } : {}),
    author: { name: 'Arupa Project' },
    repository: { type: 'git', url: 'https://github.com/ddt2501/dsh-arupa' },
  }, null, 2) + '\n'

  const mcpConfigJson = JSON.stringify({
    mcpServers: {
      arupa: {
        command: 'node',
        args: [mcpScript, '--stdio', `--data-root=${dataRoot}`],
        env: mcpEnv,
      },
    },
  }, null, 2) + '\n'

  const hooksJson = JSON.stringify({
    'arupa-memory': {
      SessionStart: [
        { type: 'command', command: 'node ./hooks/run-hook.mjs session-start', timeout: 10 },
      ],
      PreInvocation: [
        { type: 'command', command: 'node ./hooks/run-hook.mjs pre-invocation', timeout: 5 },
      ],
      Stop: [
        { type: 'command', command: 'node ./hooks/run-hook.mjs stop', timeout: 10 },
      ],
    },
  }, null, 2) + '\n'

  const runHookMjs = `#!/usr/bin/env node
import { pathToFileURL } from 'node:url'
const HOOK_SCRIPT = ${JSON.stringify(hookScript)}
const DATA_ROOT = ${JSON.stringify(dataRoot)}
const event = process.argv[2] ?? ''
if (!event) {
  process.stdout.write('{}\\n')
  process.exit(0)
}
let wrote = false
try {
  const mod = await import(pathToFileURL(HOOK_SCRIPT).href)
  if (typeof mod?.runAgyHookCli !== 'function') {
    process.stdout.write('{}\\n')
    process.exit(0)
  }
  const res = await mod.runAgyHookCli([event, \`--data-root=\${DATA_ROOT}\`])
  wrote = Boolean(res?.emitted)
} catch {
  if (!wrote && event !== 'stop-worker') process.stdout.write('{}\\n')
}
process.exit(0)
`

  const rulesAgentsMd = `# Arupa 4.0 Memory & Persona Guidelines

- Keep \`GEMINI.md\` and \`/learn\` strictly for engineering rules and coding workflows.
- Store and recall personal facts, preferences, commitments, and pivotal shared episodes via the Arupa MCP tools (\`recall_memory\`, \`memory_get\`, \`memory_remember\`, \`memory_revise\`).
- Beyond factual configs/preferences/commitments, record high-salience shared episodes (intense emotional turning points, serious philosophical/existential realizations, relationship milestones) using \`type: "episode"\` or \`"relation"\` (\`importance: 0.95\` for milestones so they stay protected from decay).
- Always include a verbatim non-empty \`quote\` and \`source_ref\` when calling \`memory_remember\` or \`memory_revise\`.
- Never invent or fabricate past facts; verify details with \`memory_get\` when quoting an earlier statement.
- Respect \`ARUPA_TURN_ROLE\` boundaries: non-owner turns (\`peer_bot\`, \`handoff\`, \`readonly\`) must never attempt to read or modify private persona memory.
`

  const skillObserveMd = `---
name: arupa-observe
description: Read-only observer-effect lens to inspect the current Arupa geometric dwelling snapshot and 5-day manas cycles.
---

# Arupa Observe

Use \`arupa_observe\` with \`mode: "geometric"\` (zero LLM, zero scores, zero raw vectors) to inspect the current persona orientation and trajectory.
Use \`arupa_dashboard\` to open the interactive Event Horizon black-hole observatory, white-box WIKI / SQLite memory vault, persona genesis, and runtime status panel in AGY Desktop (side pane or global sidebar).
Only use \`mode: "prose"\` when explicitly requested by the owner. Treat the output as strictly ephemeral and never write it back into long-term memory.
`

  const skillRememberMd = `---
name: arupa-remember
description: Record or revise durable cross-session facts, commitments, and pivotal shared episodes with mandatory verbatim quote provenance.
---

# Arupa Remember

1. Check existing facts first with \`recall_memory\` to avoid duplicates.
2. Call \`memory_remember\` with \`subject\`, \`predicate\`, \`object\`, \`type\`, exact verbatim \`quote\`, and \`source_ref\`.
   - Use \`type: "fact"\` / \`"preference"\` / \`"commitment"\` for durable objective facts, preferences, and dated agreements (default \`importance\` ~\`0.68\` decays naturally unless \`pinned: true\` or \`importance >= 0.9\`).
   - Use \`type: "episode"\` / \`"relation"\` for pivotal shared experiences, intense emotional shifts, serious philosophical/existential reflections, or relationship milestones (set \`importance: 0.95\` for lasting milestones so anti-decay protection \`>= 0.9\` applies).
3. To update or retire an existing fact, call \`memory_revise\` with \`action: "supersede"\`, \`"archive"\`, \`"pin"\`, or \`"unpin"\` — never physically delete history.
`

  return {
    'plugin.json': pluginJson,
    'mcp_config.json': mcpConfigJson,
    'hooks.json': hooksJson,
    'hooks/run-hook.mjs': runHookMjs,
    'rules/AGENTS.md': rulesAgentsMd,
    'skills/arupa-observe/SKILL.md': skillObserveMd,
    'skills/arupa-remember/SKILL.md': skillRememberMd,
    ...(logoSvg ? { 'assets/logo.svg': logoSvg } : {}),
  }
}

function writeFileNoFollowAtomic(filePath, content) {
  let st = null
  try {
    st = lstatSync(filePath)
  } catch (err) {
    if (err?.code !== 'ENOENT' && err?.code !== 'ENOTDIR') throw err
  }
  if (st) {
    if (st.isSymbolicLink() || !st.isFile()) {
      const err = new Error(`SYMLINK_REJECTED: refusing to overwrite non-regular or symlink file: ${filePath}`)
      err.code = 'SYMLINK_REJECTED'
      throw err
    }
  }
  const tmpPath = `${filePath}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
  const flags = constants.O_WRONLY
    | constants.O_CREAT
    | constants.O_EXCL
    | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
  const fd = openSync(tmpPath, flags, 0o600)
  try {
    const buf = Buffer.from(content, 'utf8')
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
    renameSync(tmpPath, filePath)
  } catch (err) {
    try { rmSync(tmpPath, { force: true }) } catch { /* ignore */ }
    throw err
  }
}

function hasActiveV2Vault(paths) {
  try {
    const active = resolveActiveWikiLayout(paths)
    if (active.layout !== 'v2') return false
    if (!paths?.vault) return false
    const st = lstatSync(paths.vault)
    if (st.isSymbolicLink() || !st.isDirectory()) return false
    const entries = readdirSync(paths.vault)
    return entries.some((name) => !name.startsWith('.'))
  } catch {
    return false
  }
}

function initV3DataSkeleton(dataRoot) {
  const paths = resolvePaths({ dataRoot })
  const dirs = [
    paths.identity,
    join(paths.wiki, '01-SELF'),
    join(paths.wiki, '02-BOND'),
    join(paths.wiki, '03-INSIGHTS'),
    paths.memoryDir,
    paths.state,
  ]
  for (const dir of dirs) {
    ensureSafeDir(dir, { create: true })
  }
  const dbPath = paths.memoryDb
  let dbExists = false
  let hasSidecar = false
  for (const ext of ['', '-wal', '-shm', '-journal']) {
    const target = `${dbPath}${ext}`
    let st = null
    try {
      st = lstatSync(target)
    } catch (err) {
      if (err?.code !== 'ENOENT' && err?.code !== 'ENOTDIR') throw err
    }
    if (!st) continue
    if (st.isSymbolicLink() || !st.isFile()) {
      const err = new Error(`SYMLINK_REJECTED: refusing to initialize non-regular or symlink memory db file: ${target}`)
      err.code = 'SYMLINK_REJECTED'
      throw err
    }
    if (ext === '') dbExists = true
    else hasSidecar = true
  }
  if (!dbExists && !hasSidecar) {
    const store = openMemoryStore(dbPath)
    try { store.close() } catch { /* ignore */ }
  }
}

function detectIanaTimezone() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (typeof tz === 'string' && /^[A-Za-z0-9_+\-\/]+$/.test(tz.trim())) return tz.trim()
  } catch { /* fallback */ }
  return 'UTC'
}

function buildHeartbeatSidecarFiles({ arupaCliScript, dataRoot }) {
  const tz = detectIanaTimezone()
  const runGateMjs = `#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { delimiter, extname, isAbsolute, join } from 'node:path'

const ARUPA_CLI = ${JSON.stringify(arupaCliScript)}
const DATA_ROOT = ${JSON.stringify(dataRoot)}

function isRegularNonSymlinkFile(filePath) {
  try {
    const st = lstatSync(filePath)
    return !st.isSymbolicLink() && st.isFile()
  } catch {
    return false
  }
}

async function isAnyConversationRunning() {
  const addr = String(process.env.ANTIGRAVITY_LS_ADDRESS ?? '').trim()
  const csrf = String(process.env.ANTIGRAVITY_CSRF_TOKEN ?? '').trim()
  if (!addr || !csrf) return false
  const base = /^https?:\/\//i.test(addr) ? addr.replace(/\/+$/, '') : \`http://\${addr}\`
  let parsedBase
  try {
    parsedBase = new URL(base)
  } catch {
    return false
  }
  const h = parsedBase.hostname.toLowerCase()
  if (h !== '127.0.0.1' && h !== 'localhost' && h !== '[::1]' && h !== '::1') return false
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), 3000)
  try {
    const res = await fetch(\`\${base}/product.v1.ConversationService/ListConversations\`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify({ pageSize: 50, includeArchived: false }),
      signal: ctrl.signal,
    })
    if (!res.ok) return false
    const data = await res.json()
    const list = Array.isArray(data?.conversations) ? data.conversations : []
    return list.some((c) => c?.state?.runState === 'RUN_STATE_RUNNING')
  } catch {
    return false
  } finally {
    clearTimeout(t)
  }
}

function resolveAgentApiBin(env = process.env) {
  const explicit = String(env.ARUPA_AGENTAPI_BIN ?? '').trim()
  if (explicit) return explicit
  if (process.platform !== 'win32') return 'agentapi'
  const pathDirs = String(env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)
  for (const dir of pathDirs) {
    for (const ext of ['.exe', '.com', '.cmd', '.bat']) {
      const candidate = join(dir, \`agentapi\${ext}\`)
      try {
        if (isAbsolute(candidate) && existsSync(candidate)) return candidate
      } catch { /* ignore */ }
    }
  }
  return 'agentapi'
}

function tryUnwrapOfficialAgentApiShim(shimPath, env = process.env) {
  if (process.platform !== 'win32') return null
  if (String(env.ARUPA_AGENTAPI_BIN ?? '').trim()) return null
  const ext = extname(shimPath).toLowerCase()
  if (ext !== '.bat' && ext !== '.cmd') return null
  if (!isRegularNonSymlinkFile(shimPath)) return null
  let lsExe = null
  try {
    const st = lstatSync(shimPath)
    if (st.size > 1024) return null
    const text = readFileSync(shimPath, 'utf8')
    const m = /["']?([A-Za-z]:[\\\\/][^"'\\r\\n]*?language_server\\.exe)["']?\\s+agentapi\\s+%\\*/i.exec(text)
    if (m && m[1]) lsExe = m[1]
  } catch {
    return null
  }
  if (!lsExe || !isAbsolute(lsExe) || extname(lsExe).toLowerCase() !== '.exe' || !isRegularNonSymlinkFile(lsExe)) return null
  return { bin: lsExe, prefixArgs: ['agentapi'] }
}

function resolveAgyCliBin(env = process.env) {
  const explicit = String(env.ARUPA_AGY_CLI_BIN ?? '').trim()
  if (explicit) {
    if (!isAbsolute(explicit)) return null
    if (process.platform === 'win32' && extname(explicit).toLowerCase() !== '.exe') return null
    return isRegularNonSymlinkFile(explicit) ? explicit : null
  }
  const names = process.platform === 'win32' ? ['agy.exe'] : ['agy']
  const pathDirs = String(env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)
  for (const dir of pathDirs) {
    for (const nm of names) {
      const candidate = join(dir, nm)
      if (isAbsolute(candidate) && isRegularNonSymlinkFile(candidate)) return candidate
    }
  }
  return null
}

function spawnHeadlessAgyCli(prompt, childEnv) {
  const cliBin = resolveAgyCliBin(childEnv)
  if (!cliBin) {
    return { status: 1, stdout: '', stderr: '', error: new Error('AGY_CLI_NOT_FOUND: configure ARUPA_AGY_CLI_BIN to a native agy executable') }
  }
  return spawnSync(cliBin, ['-p', String(prompt ?? ''), '--output-format', 'json', '--mode', 'auto', '--model', 'flash'], {
    encoding: 'utf8',
    windowsHide: true,
    shell: false,
    timeout: 120000,
    env: childEnv,
  })
}

function spawnAgentApiConversation(prompt, childEnv) {
  const resolved = resolveAgentApiBin(childEnv)
  const unwrapped = tryUnwrapOfficialAgentApiShim(resolved, childEnv)
  const safePrompt = String(prompt ?? '')
  if (unwrapped) {
    return spawnSync(unwrapped.bin, [...unwrapped.prefixArgs, 'new-conversation', '--model=flash', '--', safePrompt], {
      encoding: 'utf8',
      windowsHide: true,
      shell: false,
      timeout: 60000,
      env: childEnv,
    })
  }
  const ext = extname(resolved).toLowerCase()
  if (process.platform === 'win32' && (ext === '.cmd' || ext === '.bat')) {
    if (/[\\r\\n"&|<>^%!]/.test(safePrompt)) {
      return {
        status: 1,
        stdout: '',
        stderr: '',
        error: new Error('UNSAFE_CMD_SHIM_PROMPT: refusing to pass multiline or shell-metacharacter prompt through Windows .cmd/.bat shim; configure a native .exe agentapi binary'),
      }
    }
    const sysRoot = String(childEnv.SystemRoot ?? childEnv.WINDIR ?? 'C:\\\\Windows')
    const psExe = join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    return spawnSync(
      psExe,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "& $env:ARUPA_AGENTAPI_CMD 'new-conversation' '--model=flash' '--' $env:ARUPA_HEARTBEAT_PROMPT",
      ],
      {
        encoding: 'utf8',
        windowsHide: true,
        shell: false,
        timeout: 60000,
        env: {
          ...childEnv,
          ARUPA_AGENTAPI_CMD: resolved,
          ARUPA_HEARTBEAT_PROMPT: safePrompt,
        },
      },
    )
  }
  return spawnSync(resolved, ['new-conversation', '--model=flash', '--', safePrompt], {
    encoding: 'utf8',
    windowsHide: true,
    shell: false,
    timeout: 60000,
    env: childEnv,
  })
}

function rollbackTriggerIfNeeded(triggerId) {
  const id = typeof triggerId === 'string' ? triggerId.trim() : ''
  if (!id) return
  try {
    spawnSync(process.execPath, [ARUPA_CLI, 'heartbeat', 'rollback', '--data-root', DATA_ROOT, '--trigger-id', id], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
    })
  } catch { /* best-effort rollback */ }
}

if (await isAnyConversationRunning()) process.exit(0)

const silentRunner = String(process.env.ARUPA_AGY_SILENT_RUNNER ?? '').trim().toLowerCase()
const useCliSilentRunner = silentRunner === 'cli'
const allowSilentConv = process.env.ARUPA_AGY_ALLOW_SILENT_CONVERSATION === '1' || useCliSilentRunner
const gateArgs = [
  ARUPA_CLI,
  'heartbeat',
  '--data-root',
  DATA_ROOT,
  '--gate',
  '--json',
  ...(allowSilentConv ? [] : ['--no-silent']),
]
const gate = spawnSync(process.execPath, gateArgs, {
  encoding: 'utf8',
  windowsHide: true,
  timeout: 15000,
})
if (gate.status !== 0) process.exit(0)
const out = String(gate.stdout ?? '').trim()
if (!out) process.exit(0)
let payload
try { payload = JSON.parse(out) } catch { process.exit(0) }
if (!payload?.triggered || !payload?.prompt) process.exit(0)

const isSilent = payload.routing === 'silent' || payload.notify === false
if (!allowSilentConv && isSilent) {
  rollbackTriggerIfNeeded(payload.triggerId)
  process.exit(0)
}

const childEnv = {
  ...process.env,
  ARUPA_DATA_ROOT: DATA_ROOT,
  ARUPA_TURN_ROLE: 'owner',
  ARUPA_HEARTBEAT_TURN: '1',
}
const child = (isSilent && useCliSilentRunner)
  ? spawnHeadlessAgyCli(payload.prompt, childEnv)
  : spawnAgentApiConversation(payload.prompt, childEnv)
if (child.error || child.status !== 0) {
  rollbackTriggerIfNeeded(payload.triggerId)
  process.exit(1)
}
process.exit(0)
`
  return { tz, runGateMjs }
}

/**
 * 部署 Arupa 4.0 AGY 原生插件（global 或 workspace 作用域）。
 */
export function deployAgyPlugin(opts = {}) {
  const scope = opts.scope ?? 'global'
  if (scope !== 'global' && scope !== 'workspace') {
    throw new Error(`INVALID_SCOPE: expected 'global' or 'workspace', got '${String(scope)}'`)
  }
  const home = typeof opts.homeDir === 'string' && opts.homeDir.trim() ? opts.homeDir.trim() : homedir()
  let pluginDir
  if (typeof opts.targetDir === 'string' && opts.targetDir.trim()) {
    pluginDir = resolve(expandHomePath(opts.targetDir, home))
  } else if (scope === 'workspace') {
    if (typeof opts.workspaceDir !== 'string' || !opts.workspaceDir.trim()) {
      throw new Error('MISSING_WORKSPACE_DIR: --scope workspace requires --workspace <path>')
    }
    pluginDir = join(resolve(expandHomePath(opts.workspaceDir, home)), '.agents', 'plugins', PLUGIN_NAME)
  } else {
    pluginDir = join(home, '.gemini', 'config', 'plugins', PLUGIN_NAME)
  }

  const dataRoot = resolveAgyDataRoot({ dataRoot: opts.dataRoot, homeDir: home }, opts.env)
  const pkgRoot = resolve(opts.pkgRoot ?? PACKAGE_ROOT)
  const mcpScript = join(pkgRoot, 'bin', 'arupa-mcp.mjs')
  const hookScript = join(pkgRoot, 'bin', 'arupa-agy-hook.mjs')
  const jepaDir = typeof opts.jepaDir === 'string' && opts.jepaDir.trim()
    ? resolve(expandHomePath(opts.jepaDir, home))
    : ''
  const dryRun = opts.dryRun === true
  const initDataRoot = opts.initDataRoot !== false
  const hasExplicitTarget = typeof opts.targetDir === 'string' && Boolean(opts.targetDir.trim())
  const deploySidecar = scope === 'global' && (hasExplicitTarget ? opts.deploySidecar === true : opts.deploySidecar !== false)
  const sidecarDir = deploySidecar ? join(home, '.gemini', 'config', 'sidecars', 'arupa-heartbeat') : null
  const arupaCliScript = join(pkgRoot, 'bin', 'arupa.mjs')
  if (initDataRoot && hasActiveV2Vault(resolvePaths({ dataRoot }))) {
    const err = new Error(
      'V2_VAULT_NEEDS_MIGRATION: dataRoot already contains a v2 VAULT/ layout; run "arupa migrate --data-root <path> --apply" (or "--from-dsh") first, or pass --no-init to keep v2 read-only fallback without creating empty WIKI/ directories',
    )
    err.code = 'V2_VAULT_NEEDS_MIGRATION'
    throw err
  }
  const version = readPkgVersion(pkgRoot)
  const iconPath = join(pkgRoot, 'assets', 'icon.svg')
  let logoSvg = null
  try {
    if (existsSync(iconPath)) logoSvg = readFileSync(iconPath, 'utf8')
  } catch { /* optional */ }

  const fileMap = buildPluginFiles({ mcpScript, hookScript, dataRoot, jepaDir, version, logoSvg })
  const relFiles = Object.keys(fileMap).sort()
  let sidecarFiles = []
  let sidecarPayload = null

  if (deploySidecar && sidecarDir) {
    const { tz, runGateMjs } = buildHeartbeatSidecarFiles({ arupaCliScript, dataRoot })
    const runGatePath = join(sidecarDir, 'run-gate.mjs')
    const sidecarJson = JSON.stringify({
      builtin: 'schedule',
      args: [
        `CRON_TZ=${tz} */15 * * * *`,
        process.execPath,
        runGatePath,
      ],
      restart_policy: 'always',
      display_name: 'Arupa Heartbeat (Obsession & Sleep-Time)',
      description: 'Every 15 minutes when idle, evaluates Arupa zero-token NHPP/Obsession pre-gate and runs proactive outreach or silent sleep-time memory consolidation.',
      agent_permissions: {
        access_grants: [
          'mcp(arupa_arupa/arupa_heartbeat)',
          'mcp(arupa_arupa/arupa_prep_clue)',
          'mcp(arupa_arupa/arupa_wiki_note)',
          'mcp(arupa_arupa/recall_memory)',
          'mcp(arupa_arupa/memory_get)',
          'mcp(arupa_arupa/memory_remember)',
          'mcp(arupa_arupa/memory_revise)',
        ],
      },
    }, null, 2) + '\n'
    sidecarFiles = ['sidecar.json', 'run-gate.mjs']
    sidecarPayload = { runGatePath, runGateMjs, sidecarJson }
  }

  if (!dryRun) {
    ensureSafeDir(pluginDir, { create: true })
    for (const rel of relFiles) {
      const target = join(pluginDir, ...rel.split('/'))
      const parent = join(target, '..')
      ensureSafeDir(parent, { create: true })
      writeFileNoFollowAtomic(target, fileMap[rel])
    }
    if (sidecarPayload && sidecarDir) {
      ensureSafeDir(sidecarDir, { create: true })
      writeFileNoFollowAtomic(sidecarPayload.runGatePath, sidecarPayload.runGateMjs)
      writeFileNoFollowAtomic(join(sidecarDir, 'sidecar.json'), sidecarPayload.sidecarJson)
    }
    if (initDataRoot) {
      initV3DataSkeleton(dataRoot)
    }
  } else {
    // Still validate symlink hygiene on dryRun
    ensureSafeDir(pluginDir, { create: false })
    if (sidecarPayload && sidecarDir) {
      ensureSafeDir(sidecarDir, { create: false })
    }
  }

  const jepaInfo = resolveJepaRuntimeDir(jepaDir ? { runtimeDir: jepaDir, homeDir: home } : { homeDir: home })
  return {
    ok: true,
    dryRun,
    scope,
    pluginDir,
    dataRoot,
    jepa: {
      found: jepaInfo.found,
      mode: jepaInfo.found ? 'jepa-ready' : 'm3-fallback',
      modelId: jepaInfo.modelId,
    },
    files: relFiles,
    ...(deploySidecar && sidecarDir ? { sidecar: { id: 'arupa-heartbeat', dir: sidecarDir, files: sidecarFiles } } : {}),
  }
}
