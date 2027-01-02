#!/usr/bin/env node
/**
 * 安装：把开发仓同步到 DSH profile 的安装目录，并校验「包声明即契约」。
 *
 * 背景（docs/INSTALL-ISOLATION.md）：开发仓与安装目录分离，安装目录是**真实副本**。
 * 以前这一步靠文档里的手写 robocopy 命令 + 口头排除清单；2026-12-01 把 docs/ 一起排除，
 * 导致 UI 报「插件声明的详细介绍文件无效」。这里把排除清单和校验都写死成代码。
 *
 * 用法：
 *   node scripts/install.mjs --profile desktop|web|all [--dry]
 *
 * 排除（相对仓库根）：目录 .git / test / archive / scripts；文件 PROGRESS.md / AGENTS.md。
 * docs/ **必须复制**——package.json 的 files 与 locale 的 meta.detail 都声明了它。
 *
 * --dry 只打印将执行的命令与安装后校验清单，不创建/修改任何文件。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const PROFILES_ROOT = process.env.DSH_PROFILES_ROOT ?? join(homedir(), '.dsh', 'profiles')
const PROFILES = ['desktop', 'web']

const EXCLUDE_DIRS = ['.git', 'test', 'archive', 'scripts', 'apps'].map((d) => join(REPO_ROOT, d))
const EXCLUDE_FILES = ['PROGRESS.md', 'AGENTS.md'].map((f) => join(REPO_ROOT, f))

const USAGE = `用法: node scripts/install.mjs --profile desktop|web|all [--dry]

  --profile <p>  要安装到的 profile（desktop / web / all，必填）
  --dry          只打印将执行的命令，不做任何修改
  -h, --help     显示本帮助

源目录: ${REPO_ROOT}
profiles 根: ${PROFILES_ROOT}（可用 DSH_PROFILES_ROOT 覆盖）`

function fail(msg, code = 1) {
  console.error(`\n[install] 错误: ${msg}`)
  process.exit(code)
}

function parseArgs(argv) {
  let profile = null
  let dry = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry') dry = true
    else if (a === '-h' || a === '--help') { console.log(USAGE); process.exit(0) }
    else if (a === '--profile') profile = argv[++i] ?? null
    else if (a.startsWith('--profile=')) profile = a.slice('--profile='.length)
    else fail(`未知参数: ${a}\n\n${USAGE}`, 2)
  }
  if (!profile) fail(`缺少 --profile\n\n${USAGE}`, 2)
  if (!PROFILES.includes(profile) && profile !== 'all') {
    fail(`--profile 只能是 desktop / web / all（收到: ${profile}）`, 2)
  }
  return { dry, targets: profile === 'all' ? PROFILES : [profile] }
}

/** Windows 命令行引号（够用即可；这些路径不含引号） */
const q = (s) => (/[\s&|<>^]/.test(s) ? `"${s}"` : s)
const renderCmd = (cmd, args) => [cmd, ...args.map(q)].join(' ')

function targetOf(profile) {
  return join(PROFILES_ROOT, profile, 'node_modules', 'dsh-arupa')
}

function robocopyArgs(target) {
  return [
    REPO_ROOT,
    target,
    '/E', '/PURGE',
    '/XD', ...EXCLUDE_DIRS,
    '/XF', ...EXCLUDE_FILES,
    '/R:1', '/W:1',
    '/NFL', '/NDL', '/NJH', '/NJS', '/NP',
  ]
}

/** robocopy 位掩码 → 可读状态（0-7 都是成功） */
function describeRobocopy(code) {
  const bits = []
  if (code & 1) bits.push('有复制')
  if (code & 2) bits.push('额外项已清')
  if (code & 4) bits.push('存在不匹配项')
  return bits.length ? bits.join(' + ') : '无变化'
}

/** 安装后校验：源/副本版本一致 + files 里每个路径 + 两份 DETAIL。返回问题列表。 */
function verify(target, srcVersion) {
  const problems = []
  console.log(`\n[install] 校验 ${target}`)

  const pkgPath = join(target, 'package.json')
  let pkg
  try {
    pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
    console.log(`  package.json version: ${pkg.version}（源 ${srcVersion}）`)
    if (pkg.version !== srcVersion) {
      problems.push(`安装副本版本陈旧: ${pkg.version} != 源 ${srcVersion}（同步未生效或被别的安装覆盖）`)
    }
  } catch (e) {
    problems.push(`package.json 不可读（${pkgPath}）: ${e?.message ?? e}`)
    return problems
  }

  const files = Array.isArray(pkg.files) ? pkg.files : []
  if (files.length === 0) problems.push('package.json 的 files 为空或缺失（无法校验契约）')
  for (const entry of files) {
    const p = join(target, entry)
    if (existsSync(p)) console.log(`  ✓ files: ${entry}`)
    else problems.push(`files 声明了但安装副本缺失: ${entry}`)
  }

  for (const rel of ['docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
    const p = join(target, rel)
    if (existsSync(p)) console.log(`  ✓ ${rel}`)
    else problems.push(`缺失: ${rel}（locale meta.detail 指向它，缺失会导致 UI 报「详细介绍文件无效」）`)
  }
  return problems
}

const { dry, targets } = parseArgs(process.argv.slice(2))
const srcVersion = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')).version

console.log(`[install] 源: ${REPO_ROOT}`)
console.log(`[install] profiles 根: ${PROFILES_ROOT}`)
console.log(`[install] 排除目录: ${EXCLUDE_DIRS.map((p) => p.replace(REPO_ROOT + '\\', '')).join(', ')}`)
console.log(`[install] 排除文件: ${EXCLUDE_FILES.map((p) => p.replace(REPO_ROOT + '\\', '')).join(', ')}`)
console.log(`[install] 保留 docs/（files 与 locale meta.detail 都声明了它）`)
console.log(`[install] 模式: ${dry ? '--dry（只打印，不执行）' : '真实安装'}`)

let failed = false
for (const profile of targets) {
  const target = targetOf(profile)
  const cmd = renderCmd('robocopy', robocopyArgs(target))
  console.log(`\n[install] ${profile} → ${target}`)
  if (dry) {
    console.log(`  ${cmd}`)
    console.log(`  [dry] 未执行；真实安装后自动校验 package.json version / files 路径 / docs/DETAIL*.md`)
    continue
  }
  if (process.platform !== 'win32') fail('robocopy 只在 Windows 上可用；当前平台: ' + process.platform)

  const r = spawnSync('robocopy', robocopyArgs(target), { stdio: 'inherit' })
  if (r.error) {
    failed = true
    console.error(`  ✗ 无法启动 robocopy: ${r.error.message}`)
    continue
  }
  if (r.status === null) {
    failed = true
    console.error('  ✗ robocopy 被信号中断')
    continue
  }
  // robocopy 退出码是**位掩码**：1=有复制 2=有额外项 4=有不匹配项 8=失败 16=严重错误。
  // /PURGE 下“清掉目标里的多余文件”恰恰返回 2/3，属于正常成功；
  // 只有 >=8 才是真失败。0-7 一律视为成功，但打印时区分发生了什么。
  if (r.status >= 8) {
    failed = true
    console.error(`  ✗ robocopy 退出码 ${r.status}（>=8 为失败），安装不完整: ${target}`)
    continue
  }
  console.log(`  robocopy 退出码 ${r.status}: ${describeRobocopy(r.status)}`)

  const problems = verify(target, srcVersion)
  if (problems.length) {
    failed = true
    for (const p of problems) console.error(`  ✗ ${p}`)
  } else {
    console.log(`  ✓ ${profile} 安装校验通过`)
  }
}

if (dry) console.log('\n[install] --dry 完成：以上命令一条都没有执行。')
else if (failed) {
  console.error('\n[install] 有 profile 安装或校验失败，见上方 ✗ 项。')
  process.exit(1)
} else console.log('\n[install] 全部完成。重载/重启 DSH 后生效。')
