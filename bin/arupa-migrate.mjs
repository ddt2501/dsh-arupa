#!/usr/bin/env node
/**
 * Arupa v3.0 (Pharos) 零损迁移 CLI（随发布包 `bin/` 分发）
 *
 * 用法：
 *   arupa-migrate --data-root <path> --dry-run [--json]
 *   arupa-migrate --data-root <path> --apply [--json]
 *   arupa-migrate --data-root <path> --rollback <archiveName> [--json]
 *   arupa-migrate --from-dsh <srcPath> --to <dstPath> (--dry-run | --apply) [--json]
 */
import { planMigration, applyMigration, rollbackMigration } from '../lib/migrate.js'
import { expandHomePath } from '../lib/paths.js'

const VALUE_FLAGS = new Set(['data-root', 'rollback', 'from-dsh', 'to'])
const BOOL_FLAGS = new Set(['dry-run', 'apply', 'json', 'help'])

function parseCliArgs(argv) {
  const values = {}
  const flags = new Set()
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-h') {
      flags.add('help')
      continue
    }
    if (!arg.startsWith('--')) {
      throw new Error(`Unexpected positional argument: ${arg}`)
    }
    const eq = arg.indexOf('=')
    const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2)
    if (BOOL_FLAGS.has(name)) {
      if (eq >= 0) throw new Error(`Flag --${name} does not accept a value`)
      flags.add(name)
      continue
    }
    if (!VALUE_FLAGS.has(name)) {
      throw new Error(`Unknown flag: --${name}`)
    }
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
  return { values, flags }
}

function printResult(obj, asJson) {
  if (asJson) {
    console.log(JSON.stringify(obj, null, 2))
    return
  }
  console.log(`[arupa-migrate] status=${obj.status ?? (obj.alreadyV3 ? 'already-v3' : 'dry-run')}`)
  if (obj.moves) console.log(`  moves=${obj.moves.length} archived=${obj.archived.length} conflicts=${obj.conflicts.length} coreAction=${obj.coreAction}`)
  if (typeof obj.migratedCount === 'number') console.log(`  migrated=${obj.migratedCount} archived=${obj.archivedCount ?? 0}`)
  if (typeof obj.copiedCount === 'number') console.log(`  copied=${obj.copiedCount} target=${obj.targetRoot ?? ''}`)
  if (obj.archiveDir) console.log(`  archive=${obj.archiveDir}`)
  if (obj.manifestPath) console.log(`  manifest=${obj.manifestPath}`)
  if (obj.restoredFrom) console.log(`  restoredFrom=${obj.restoredFrom} vault=${obj.vaultRestoredCount} identity=${obj.identityRestoredCount}`)
}

function printUsage() {
  console.error('Usage: arupa migrate --data-root <path> (--dry-run | --apply | --rollback <name>) [--json]')
  console.error('   or: arupa migrate --from-dsh <src> --to <dst> (--dry-run | --apply) [--json]')
}

try {
  const { values, flags } = parseCliArgs(process.argv.slice(2))
  if (flags.has('help')) {
    printUsage()
    process.exit(0)
  }
  const asJson = flags.has('json')
  const dryRun = flags.has('dry-run')
  const apply = flags.has('apply')
  const rollbackRef = values.rollback
  const fromDsh = values['from-dsh'] ? expandHomePath(values['from-dsh']) : undefined
  const toDir = values.to ? expandHomePath(values.to) : undefined
  const dataRoot = values['data-root'] ? expandHomePath(values['data-root']) : undefined

  if (dryRun && apply) {
    throw new Error('Flags --dry-run and --apply are mutually exclusive')
  }
  if (rollbackRef) {
    if (!dataRoot) throw new Error('Missing --data-root for --rollback')
    if (fromDsh || toDir || apply || dryRun) {
      throw new Error('--rollback cannot be combined with --from-dsh, --to, --apply, or --dry-run')
    }
    printResult(rollbackMigration(dataRoot, rollbackRef), asJson)
  } else if (fromDsh) {
    if (dataRoot) throw new Error('--from-dsh cannot be combined with --data-root')
    if (!toDir) throw new Error('Missing --to for --from-dsh')
    if (apply) printResult(applyMigration(fromDsh, { cloneTo: toDir }), asJson)
    else printResult(planMigration(fromDsh, { cloneTo: toDir }), asJson)
  } else {
    if (toDir) throw new Error('--to requires --from-dsh')
    if (!dataRoot) {
      printUsage()
      process.exit(1)
    }
    if (apply) printResult(applyMigration(dataRoot), asJson)
    else printResult(planMigration(dataRoot), asJson)
  }
} catch (err) {
  console.error(`[arupa-migrate] ERROR: ${err?.message ?? err}`)
  process.exit(1)
}
