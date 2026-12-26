/**
 * Arupa 3.0 AGY 原生插件部署器（同时兼容 AGY Desktop 与 AGY CLI）。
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
import { resolveJepaRuntimeDir } from '../ports/core.js'
import { resolveAgyDataRoot } from './env-gate.js'
import { ensureSafeDir } from './turn-lock.js'

const PLUGIN_NAME = 'arupa'

function readPkgVersion(pkgRoot) {
  try {
    const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'))
    return typeof pkg?.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '3.0.0-dev'
  } catch {
    return '3.0.0-dev'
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
    description: 'Arupa 3.0 (Pharos) cross-session persona and fact memory engine for Antigravity Desktop and CLI.',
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

  const rulesAgentsMd = `# Arupa 3.0 Memory & Persona Guidelines

- Keep \`GEMINI.md\` and \`/learn\` strictly for engineering rules and coding workflows.
- Store and recall personal facts, preferences, and cross-session agreements via the Arupa MCP tools (\`recall_memory\`, \`memory_get\`, \`memory_remember\`, \`memory_revise\`).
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
Use \`arupa_dashboard\` to open the interactive Pharos observatory, white-box WIKI / SQLite memory vault, persona genesis, and runtime status panel in AGY Desktop (side pane or global sidebar).
Only use \`mode: "prose"\` when explicitly requested by the owner. Treat the output as strictly ephemeral and never write it back into long-term memory.
`

  const skillRememberMd = `---
name: arupa-remember
description: Record or revise durable cross-session facts and commitments with mandatory verbatim quote provenance.
---

# Arupa Remember

1. Check existing facts first with \`recall_memory\` to avoid duplicates.
2. Call \`memory_remember\` with \`subject\`, \`predicate\`, \`object\`, \`type\`, exact verbatim \`quote\`, and \`source_ref\`.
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
}

/**
 * 部署 Arupa 3.0 AGY 原生插件（global 或 workspace 作用域）。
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

  if (!dryRun) {
    ensureSafeDir(pluginDir, { create: true })
    for (const rel of relFiles) {
      const target = join(pluginDir, ...rel.split('/'))
      const parent = join(target, '..')
      ensureSafeDir(parent, { create: true })
      writeFileNoFollowAtomic(target, fileMap[rel])
    }
    if (initDataRoot) {
      initV3DataSkeleton(dataRoot)
    }
  } else {
    // Still validate symlink hygiene on dryRun
    ensureSafeDir(pluginDir, { create: false })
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
  }
}
