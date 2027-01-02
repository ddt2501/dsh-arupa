#!/usr/bin/env node
/**
 * 发布：把 dev main 的**产品文件白名单**打成孤儿快照，强推双远程 main，再打 annotated tag。
 *
 * 以前这套流程只写在 AGENTS.md 与 docs/INSTALL-ISOLATION.md 的文字里，靠人记顺序；
 * 这里写成可执行脚本，**默认 dry-run**，必须加 --yes 才真的动远程。
 *
 * 快照边界（唯一来源 = package.json 的 files 数组，不另存一份路径清单）：
 *   进快照：package.json + files 每项 + node_modules/（vendored 运行时依赖）
 *   不进快照：scripts/ test/ archive/ PROGRESS.md .backup/ .gitignore 等一切未声明文件
 *   开发工具链留在开发仓；公开仓只放可运行的发布物（与 install.mjs 的排除清单一致）。
 *   commit 前有边界断言：暂存区混入开发目录/白名单缺失 ⇒ 打印实际路径并退出 1，不 commit。
 *
 * 用法：
 *   node scripts/release.mjs           # dry-run：前置检查 + 打印快照边界与将执行的命令
 *   node scripts/release.mjs --yes     # 真发布（强推！）
 *
 * 前置检查（任一不满足即退出 1）：
 *   1. 工作区干净（git status --porcelain 为空）
 *   2. package.json version 与 CHANGELOG 最新 `## [x.y.z]` 段一致
 *   3. tag v<version> 本地不存在
 *   4. 分支 release-v<version> 本地不存在（上次中断的残留，需先清理）
 *   5. files 白名单每项在仓库里存在、node_modules/ 存在（白名单不能含空路径）
 *
 * push 失败自动重试 3 次（间隔 3s；github 偶发 Connection reset），
 * 仍失败则**停止且不打 tag**，打印当前远程/本地 main hash 作为回滚点。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const REMOTES = ['origin', 'github']
const PUSH_RETRIES = 3
const RETRY_DELAY_MS = 3000

const USAGE = `用法: node scripts/release.mjs [--yes]

  默认 dry-run：只做前置检查并打印将执行的命令，不改仓库、不动远程。
  --yes        真正执行（会强推 origin/github 的 main 并打 tag）`

function fail(msg, code = 1) {
  console.error(`\n[release] 错误: ${msg}`)
  process.exit(code)
}

function parseArgs(argv) {
  let yes = false
  for (const a of argv) {
    if (a === '--yes') yes = true
    else if (a === '-h' || a === '--help') { console.log(USAGE); process.exit(0) }
    else fail(`未知参数: ${a}\n\n${USAGE}`, 2)
  }
  return { yes }
}

const q = (s) => (/[\s&|<>^"]/.test(s) ? `"${s.replaceAll('"', '\\"')}"` : s)
const renderGit = (args) => ['git', ...args.map(q)].join(' ')

/** 跑 git，返回 { status, stdout, stderr }；allowFail 时不抛错 */
function git(args, { allowFail = false } = {}) {
  const r = spawnSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true })
  if (r.error) throw new Error(`无法启动 git: ${r.error.message}`)
  if (r.status !== 0 && !allowFail) {
    throw new Error(`git ${args.join(' ')} 失败（退出码 ${r.status}）\n${(r.stderr || '').trim()}`)
  }
  return r
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

// ── 快照边界（白名单 = package.json files + package.json + node_modules/）─────
/** 永远不进发布物的顶层目录 / 根文件（开发工具链） */
const FORBIDDEN_TOP_DIRS = ['scripts', 'test', 'archive']
const FORBIDDEN_ROOT_FILES = ['PROGRESS.md']

const normPath = (p) => p.replace(/^\.\//, '').replace(/\/+$/, '')
const isUnder = (p, dir) => p === dir || p.startsWith(`${dir}/`)

/** 暂存/计划路径是否属于快照白名单（package.json / files 每项之下 / node_modules） */
function isWhitelisted(p, files) {
  if (p === 'package.json') return true
  if (isUnder(p, 'node_modules')) return true
  return files.some((entry) => isUnder(p, normPath(entry)))
}

/** 路径列表 → { count, topDirs, rootFiles }（顶层目录/根文件一眼看出边界） */
function summarizePaths(paths) {
  const topDirs = new Set()
  const rootFiles = new Set()
  for (const p of paths) {
    const i = p.indexOf('/')
    if (i < 0) rootFiles.add(p)
    else topDirs.add(p.slice(0, i))
  }
  return {
    count: paths.length,
    topDirs: [...topDirs].sort(),
    rootFiles: [...rootFiles].sort(),
  }
}

function printScope(paths, label) {
  const { count, topDirs, rootFiles } = summarizePaths(paths)
  console.log(`\n[release] 快照边界（${label}）`)
  console.log(`  文件数: ${count}`)
  console.log(`  顶层目录: ${topDirs.length ? topDirs.map((d) => `${d}/`).join(', ') : '(无)'}`)
  console.log(`  根文件: ${rootFiles.length ? rootFiles.join(', ') : '(无)'}`)
  console.log(`  排除: ${FORBIDDEN_TOP_DIRS.map((d) => `${d}/`).join(' ')} ${FORBIDDEN_ROOT_FILES.join(' ')}（开发工具链不进）`)
}

/** 真实执行时：暂存区里的文件（-z 避免特殊字符被 quoting） */
function stagedPaths() {
  const r = git(['diff', '--cached', '--name-only', '-z'])
  return r.stdout.split('\0').filter(Boolean).sort()
}

/** dry-run 预估：白名单范围内已被 git 跟踪的文件（前置检查已保证工作区干净） */
function listWhitelistFiles(files) {
  const r = git(['ls-files', '-z', '--', 'package.json', ...files, 'node_modules'])
  return [...new Set(r.stdout.split('\0').filter(Boolean))].sort()
}

/**
 * commit 前的边界断言。返回问题列表（空 = 通过）：
 *   1. 顶层目录不得出现 scripts/test/archive，根文件不得出现 PROGRESS.md；
 *   2. 不得有白名单之外的路径（防止孤儿分支索引残留等意外混入）；
 *   3. files 每项都必须在暂存区出现（目录项检查其下有文件）。
 */
function checkSnapshotScope(staged, files) {
  const problems = []
  const { topDirs, rootFiles } = summarizePaths(staged)
  for (const d of FORBIDDEN_TOP_DIRS) {
    if (topDirs.includes(d)) problems.push(`多出开发目录: ${d}/（开发工具链不进发布物）`)
  }
  for (const f of FORBIDDEN_ROOT_FILES) {
    if (rootFiles.includes(f)) problems.push(`多出开发文件: ${f}（不进发布物）`)
  }
  for (const p of staged) {
    if (!isWhitelisted(p, files)) problems.push(`多出白名单之外的路径: ${p}`)
  }
  for (const entry of files) {
    const norm = normPath(entry)
    if (!staged.some((p) => isUnder(p, norm))) problems.push(`缺失 files 白名单项: ${entry}`)
  }
  return problems
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 读 CHANGELOG：最新版本段号与首条标题（### 标题优先，回退首条 bullet） */
function readChangelog() {
  const lines = readFileSync(resolve(REPO_ROOT, 'CHANGELOG.md'), 'utf8').split(/\r?\n/)
  // 只认 `## [x.y.z]` 或带预发布后缀的 `## [x.y.z-beta.1]`；`## [Unreleased]` 不算版本段
  const head = lines.findIndex((l) => /^## \[\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\]/.test(l))
  if (head < 0) return { latest: null, title: null }
  const m = /^## \[([^\]]+)\]/.exec(lines[head])
  const latest = m ? m[1].trim() : null
  let end = lines.findIndex((l, i) => i > head && /^## \[/.test(l))
  if (end < 0) end = lines.length
  const body = lines.slice(head + 1, end)
  const heading = body.find((l) => /^###\s+\S/.test(l))
  const bullet = body.find((l) => /^\s*[-*]\s+\S/.test(l))
  const raw = heading
    ? heading.replace(/^###\s+/, '')
    : bullet
      ? bullet.replace(/^\s*[-*]\s+/, '')
      : null
  const title = raw ? raw.replace(/\*\*/g, '').trim() : null
  return { latest, title }
}

// ── 回滚状态（执行前采集，失败时按实际阶段输出）────────────────
/** 远程 main 在**强推前**的 hash；必须在第一次 checkout 之前采集 */
const preRemoteMain = new Map()
/** tag 是否已在本地创建（tag 阶段之后失败时状态不同） */
let tagCreated = false
/** 已成功强推 main 的远程（只回滚真正推过的） */
const pushedMainRemotes = new Set()
/** 已成功推送 tag 的远程 */
const pushedTagRemotes = new Set()

/** 执行前采集双远程 main 的事前 hash；采不到就拒绝继续（否则没有回滚点） */
function capturePreHashes() {
  for (const remote of REMOTES) {
    const r = git(['ls-remote', remote, 'refs/heads/main'], { allowFail: true })
    if (r.status !== 0) {
      throw new Error(
        `无法读取远程 ${remote} 的 main 事前 hash（${(r.stderr || '').trim() || `退出码 ${r.status}`}）；` +
        '没有回滚点，拒绝继续强推',
      )
    }
    preRemoteMain.set(remote, r.stdout.trim().split(/\s+/)[0] || null)
  }
}

/** 失败时打印：事前 hash + 只按实际做过的操作给出回滚步骤 */
function printRollback() {
  console.log('\n[release] 回滚信息（按实际执行阶段）：')
  console.log('  双远程 main 事前 hash（强推前，回滚目标）：')
  for (const remote of REMOTES) {
    const h = preRemoteMain.get(remote)
    console.log(`    ${remote.padEnd(6)}: ${h === undefined ? '(未采集)' : h ?? '(原本无 main)'}`)
  }
  const local = git(['rev-parse', 'main'], { allowFail: true })
  console.log(`  本地 main: ${local.status === 0 ? local.stdout.trim() : '(读取失败)'}（发布过程不改本地 main）`)
  const cur = git(['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true })
  console.log(`  当前分支: ${cur.status === 0 ? cur.stdout.trim() : '(读取失败)'}`)
  console.log(`  本地 tag ${tag}: ${tagCreated ? '已创建（需删除）' : '未创建'}`)

  // 快照分支上开发文件是未跟踪的，普通 checkout 会被拒绝，必须 -f（内容与 main 一致）
  const lines = ['git checkout -f main   # 必须先切回 main，否则删分支会失败']
  for (const remote of REMOTES) {
    if (!pushedMainRemotes.has(remote)) continue
    const h = preRemoteMain.get(remote)
    if (h) lines.push(`git push -f ${remote} ${h}:main   # 把 ${remote} 的 main 恢复到事前 hash`)
    else lines.push(`# ${remote} 原本无 main，无 hash 可恢复，请人工处理`)
  }
  if (tagCreated) lines.push(`git tag -d ${tag}`)
  for (const remote of REMOTES) {
    if (pushedTagRemotes.has(remote)) lines.push(`git push ${remote} :refs/tags/${tag}   # 删除已推送的远程 tag`)
  }
  lines.push(`git branch -D ${branch}   # 必须在 main 上执行`)

  console.log('\n  建议回滚步骤（按序）：')
  lines.forEach((l, i) => console.log(`   ${i + 1}) ${l}`))
}

// ── 参数与前置检查 ────────────────────────────────────────────
const { yes } = parseArgs(process.argv.slice(2))
const dry = !yes

console.log(`[release] 仓库: ${REPO_ROOT}`)
console.log(`[release] 模式: ${dry ? 'dry-run（不加 --yes 不会执行任何写操作）' : '真实发布（强推双远程 main）'}`)

const problems = []

const status = git(['status', '--porcelain'])
if (status.stdout.trim()) {
  problems.push(`工作区不干净（git status --porcelain 非空）：\n${status.stdout.trim()}`)
} else {
  console.log('  ✓ 工作区干净')
}

const currentBranch = git(['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim()
if (currentBranch !== 'main') {
  problems.push(`当前分支是 ${currentBranch}，必须切回 main 再发布（否则会把未评审分支强推成双远程 main）`)
} else {
  console.log('  ✓ 当前分支: main')
}

const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'))
const version = pkg.version
const files = Array.isArray(pkg.files) ? pkg.files : []
console.log(`  ✓ package.json version: ${version}`)

// 快照白名单必须在 add 之前就可用（缺项在这里失败，不在 add 阶段炸）
if (files.length === 0) {
  problems.push('package.json 缺少非空 files 数组（发布快照白名单的唯一来源）')
} else {
  const missingDeclared = files.filter((entry) => !existsSync(resolve(REPO_ROOT, entry)))
  if (missingDeclared.length) {
    problems.push(`package.json files 声明的路径不存在（白名单不能含空路径）：\n    ${missingDeclared.join('\n    ')}`)
  } else {
    console.log(`  ✓ 快照白名单: package.json + files ${files.length} 项 + node_modules/`)
  }
}
if (existsSync(resolve(REPO_ROOT, 'node_modules'))) {
  console.log('  ✓ node_modules/ 存在（vendored 运行时依赖进快照）')
} else {
  problems.push('node_modules/ 不存在（vendored 运行时依赖需要进快照）')
}

const { latest, title } = readChangelog()
if (!latest) {
  problems.push('CHANGELOG.md 里找不到任何 `## [x.y.z]`（或 `## [x.y.z-prerelease]`）版本段')
} else if (latest !== version) {
  problems.push(`版本号不一致：package.json=${version}，CHANGELOG 最新段=${latest}`)
} else {
  console.log(`  ✓ CHANGELOG 最新段: [${latest}]`)
}
if (!title) problems.push(`CHANGELOG [${latest ?? '?'}] 段内找不到标题/条目，无法生成 commit message`)

const tag = `v${version}`
const tagExists = git(['tag', '--list', tag]).stdout.trim()
if (tagExists) problems.push(`tag ${tag} 已存在（本地）`)
else console.log(`  ✓ tag ${tag} 本地不存在`)

// 远程同名 tag 也必须不存在（否则 push tag 会冲突/覆盖，回滚更难）
let remoteTagReadFailed = false
const remoteTagsFound = []
for (const remote of REMOTES) {
  const r = git(['ls-remote', '--tags', remote, tag], { allowFail: true })
  if (r.status !== 0) {
    remoteTagReadFailed = true
    problems.push(`无法读取远程 ${remote} 的 tag（网络/远程异常，拒绝盲发）：${(r.stderr || '').trim().split(/\r?\n/).pop() || `退出码 ${r.status}`}`)
  } else if (r.stdout.trim()) {
    remoteTagsFound.push(remote)
  }
}
if (remoteTagsFound.length) problems.push(`远程已存在 tag ${tag}: ${remoteTagsFound.join(', ')}`)
else if (!remoteTagReadFailed) console.log(`  ✓ 双远程均无 tag ${tag}`)

const branch = `release-${tag}`
const branchExists = git(['branch', '--list', branch]).stdout.trim()
if (branchExists) problems.push(`分支 ${branch} 已存在（上次中断的残留？先 git branch -D ${branch}）`)
else console.log(`  ✓ 分支 ${branch} 不存在`)

if (problems.length) {
  console.error('\n[release] 前置检查未通过：')
  for (const p of problems) console.error(`  ✗ ${p}`)
  process.exit(1)
}

const commitMessage = `dsh-arupa v${version} — ${title}`
console.log('\n[release] 前置检查通过')
console.log(`[release] 发布版本: ${tag}`)
console.log(`[release] commit message: ${commitMessage}`)

// dry-run 也让人一眼看到快照边界（按 git 已跟踪文件预估）
if (dry) printScope(listWhitelistFiles(files), 'dry-run 预估（来自 git ls-files）')

// ── 执行 ──────────────────────────────────────────────────────
/** 单条 git 命令；push=true 时走重试。失败抛错（由外层统一打回滚点）。 */
function step(args, { push = false } = {}) {
  if (dry) {
    console.log(`  [dry] ${renderGit(args)}`)
    return
  }
  console.log(`  $ ${renderGit(args)}`)
  if (push) return pushWithRetry(args)
  const r = git(args, { allowFail: true })
  if (r.status !== 0) {
    throw new Error(`命令失败（退出码 ${r.status}）: ${renderGit(args)}\n${(r.stderr || '').trim()}`)
  }
}

const attempts = PUSH_RETRIES + 1
function pushWithRetry(args) {
  let last = ''
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) {
      console.log(`  … ${RETRY_DELAY_MS / 1000}s 后重试（${attempt - 1}/${PUSH_RETRIES}）`)
      sleep(RETRY_DELAY_MS)
    }
    const r = git(args, { allowFail: true })
    if (r.status === 0) {
      if (attempt > 1) console.log(`  ✓ 第 ${attempt} 次尝试成功`)
      return
    }
    last = `${(r.stderr || r.stdout || '').trim()}` || `退出码 ${r.status}`
    console.error(`  ✗ 第 ${attempt}/${attempts} 次失败: ${last.split(/\r?\n/).slice(-3).join(' | ')}`)
  }
  throw new Error(`push 连续 ${attempts} 次失败: ${renderGit(args)}\n最后错误: ${last}`)
}

if (!dry) {
  try {
    capturePreHashes()
  } catch (e) {
    console.error(`\n[release] 中止（未做任何修改）: ${e?.message ?? e}`)
    process.exit(1)
  }
  console.log(`\n[release] 事前 main: ${REMOTES.map((r) => `${r}=${preRemoteMain.get(r) ?? '(无 main)'}`).join('  ')}`)
}

try {
  console.log(`\n[release] 1/10  git checkout --orphan ${branch}`)
  step(['checkout', '--orphan', branch])

  console.log('[release] 2/10  git add（白名单：package.json + files + node_modules/）')
  // 孤儿分支会沿用 main 的索引（全部文件都算已暂存），先清空再按白名单重建
  step(['read-tree', '--empty'])
  step(['add', '--', 'package.json'])
  for (const entry of files) step(['add', '--', entry])
  step(['add', '--', 'node_modules'])

  if (!dry) {
    const staged = stagedPaths()
    printScope(staged, 'staged（即将 commit 的快照）')
    const scopeProblems = checkSnapshotScope(staged, files)
    if (scopeProblems.length) {
      throw new Error(
        `快照边界断言失败（未 commit，检查 package.json files / git add 白名单）:\n      ${scopeProblems.join('\n      ')}`,
      )
    }
    console.log('  ✓ 边界断言通过（无 scripts/test/archive/PROGRESS.md，files 每项都在）')
  }

  console.log('[release] 3/10  git commit')
  step(['commit', '-m', commitMessage])

  console.log(`[release] 4/10  git push -f origin ${branch}:main`)
  step(['push', '-f', 'origin', `${branch}:main`], { push: true })
  if (!dry) pushedMainRemotes.add('origin')

  console.log(`[release] 5/10  git push -f github ${branch}:main`)
  step(['push', '-f', 'github', `${branch}:main`], { push: true })
  if (!dry) pushedMainRemotes.add('github')

  console.log(`[release] 6/10  git tag -a ${tag} -m "${tag}"`)
  step(['tag', '-a', tag, '-m', tag])
  if (!dry) tagCreated = true

  console.log(`[release] 7/10  git push origin ${tag}`)
  step(['push', 'origin', tag], { push: true })
  if (!dry) pushedTagRemotes.add('origin')

  console.log(`[release] 8/10  git push github ${tag}`)
  step(['push', 'github', tag], { push: true })
  if (!dry) pushedTagRemotes.add('github')

  console.log('[release] 9/10  git checkout -f main')
  // 白名单快照不含 test/scripts/archive 等开发文件，它们在快照分支上是**未跟踪**状态；
  // 普通 checkout 会拒绝覆盖这些未跟踪文件。工作区在 1/10 前已校验干净（内容与 main 一致），
  // 因此 -f 只做恢复，不丢任何改动。
  step(['checkout', '-f', 'main'])

  console.log(`[release] 10/10 git branch -D ${branch}`)
  step(['branch', '-D', branch])
} catch (e) {
  console.error(`\n[release] 中止: ${e?.message ?? e}`)
  if (!dry) printRollback()
  process.exit(1)
}

if (dry) {
  console.log('\n[release] dry-run 完成：以上命令一条都没有执行。加 --yes 才真发布。')
} else {
  console.log(`\n[release] 发布完成: ${tag}（从 ${branch} 快照强推双远程 main）`)
}
