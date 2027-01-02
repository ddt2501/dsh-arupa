/**
 * 发布边界测试 —— 把「发布快照只含产品文件」焊成机器护栏。
 *
 * 背景：release.mjs 以前用 `git add -A` 打孤儿快照，把 scripts/ test/ archive/
 * 等开发工具链一起推上了公开仓。现在快照边界定为：
 *
 *   进快照 = package.json + package.json.files 每项 + node_modules/（vendored 依赖）
 *   不进   = scripts/ test/ archive/ PROGRESS.md .backup/ .gitignore 等未声明文件
 *
 * 这里断言三件事：
 *   1. package.json files 每项在仓库里存在（白名单不能含空路径）；
 *   2. scripts/ test/ archive/ 不在 files 里（防止未来有人把开发目录加进发布白名单）；
 *   3. install.mjs 的排除清单与快照边界一致（test/ archive/ scripts/ PROGRESS.md 都排除，
 *      docs/ 不排除——locale 的 meta.detail 依赖它）。
 *
 * 只读文件，不写任何东西。刻意写成**单条 test**，新增计数可预期。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const posix = (p) => p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')

/** 从 install.mjs 源码里取 `const NAME = [...]` 数组里的字符串项 */
function extractStringArray(src, name) {
  const m = new RegExp(`const\\s+${name}\\s*=\\s*\\[([^\\]]*)\\]`).exec(src)
  assert.ok(m, `install.mjs 里找不到 ${name} 数组（排除清单契约变了？）`)
  return [...m[1].matchAll(/'([^']+)'|"([^"]+)"/g)].map((x) => x[1] ?? x[2]).map(posix)
}

test('发布边界：快照 = files 白名单 + package.json + node_modules，开发工具链不进', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const files = pkg.files
  assert.ok(Array.isArray(files) && files.length > 0, 'package.json 缺少非空 files 数组（快照白名单的唯一来源）')
  const declared = files.map(posix)
  const problems = []

  // ── 1. files 每项存在（发布前白名单前置检查同一条规则）─────────
  for (const entry of declared) {
    if (!existsSync(join(ROOT, entry))) problems.push(`package.json files 声明了但仓库中不存在: ${entry}`)
  }

  // ── 2. 开发目录不得进发布白名单 ──────────────────────────────
  for (const dir of ['scripts', 'test', 'archive']) {
    if (declared.some((p) => p === dir || p.startsWith(`${dir}/`))) {
      problems.push(`files 里混入开发目录: ${dir}/（开发工具链不进发布物）`)
    }
  }
  if (declared.includes('PROGRESS.md')) problems.push('files 里混入开发进度文件: PROGRESS.md')

  // ── 3. install.mjs 排除清单 ↔ 快照边界一致 ───────────────────
  const src = readFileSync(join(ROOT, 'scripts', 'install.mjs'), 'utf8')
  const excludeDirs = extractStringArray(src, 'EXCLUDE_DIRS')
  const excludeFiles = extractStringArray(src, 'EXCLUDE_FILES')
  for (const dir of ['test', 'archive', 'scripts']) {
    if (!excludeDirs.includes(dir)) problems.push(`install.mjs 排除目录缺 ${dir}/（与发布快照边界不一致）`)
  }
  if (!excludeFiles.includes('PROGRESS.md')) problems.push('install.mjs 排除文件缺 PROGRESS.md（与发布快照边界不一致）')
  if (excludeDirs.includes('docs') || excludeFiles.includes('docs')) {
    problems.push('install.mjs 排除了 docs/（locale meta.detail 依赖它，必须安装）')
  }

  // ── 4. RUNTIME/scripts/ 不得混入测试脚本或夹具（不进发布包）──
  const runtimeScriptsDir = join(ROOT, 'RUNTIME', 'scripts')
  if (existsSync(runtimeScriptsDir)) {
    for (const entry of readdirSync(runtimeScriptsDir, { withFileTypes: true })) {
      if (entry.isFile() && /^test-.*\.mjs$/.test(entry.name)) {
        problems.push(`RUNTIME/scripts/ 混入测试脚本: ${entry.name}（应移至 scripts/ 或 archive/legacy-scripts/）`)
      }
      if (entry.isDirectory() && entry.name === 'fixtures') {
        problems.push('RUNTIME/scripts/ 混入 fixtures/ 目录（应移至 test/support/）')
      }
    }
  }

  assert.deepEqual(problems, [], `发布边界不一致（${problems.length} 处）：\n${problems.join('\n')}`)
})
