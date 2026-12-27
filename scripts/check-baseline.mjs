#!/usr/bin/env node
/**
 * 测试基线检查：把「628 总数 / 623 绿 / 5 已知红」从口头约定变成可执行断言。
 *
 * 读 package.json 的 testBaseline = { tests, pass, failures: [已知红测试名...] }，
 * 跑 `node --test`，解析汇总（ℹ tests/pass/fail）与失败名（`✖ <name>` 或 TAP `not ok N - <name>`），
 * 断言：
 *   - tests >= testBaseline.tests    （会加新测试，所以只许涨）
 *   - pass  >= testBaseline.pass
 *   - 失败集合与 testBaseline.failures **完全一致**（顺序无关）
 *
 * 新增失败 ⇒ 退出 1 并列出；已知红被修好（失败消失）同样视为基线漂移，退出 1 并提示更新基线。
 *
 * 用法: node scripts/check-baseline.mjs
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'))
const baseline = pkg.testBaseline

function fail(msg) {
  console.error(`\n[baseline] ${msg}`)
  process.exit(1)
}

if (!baseline || typeof baseline !== 'object') {
  fail('package.json 缺少 testBaseline 字段（{ tests, pass, failures: [...] }）')
}
if (!Number.isInteger(baseline.tests) || !Number.isInteger(baseline.pass) || !Array.isArray(baseline.failures)) {
  fail('testBaseline 形状不对：需要 { tests: number, pass: number, failures: string[] }')
}
// 基线自身先自洽：tests 必须等于 pass + 已知红条数（本仓无 skipped/todo/cancelled）
if (baseline.tests !== baseline.pass + baseline.failures.length) {
  fail(
    `testBaseline 自相矛盾：tests=${baseline.tests} != pass(${baseline.pass}) + failures(${baseline.failures.length}) = ` +
    `${baseline.pass + baseline.failures.length}（改基线时三项要一起改）`,
  )
}

const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g
const lines = (s) => s.replace(ANSI, '').split(/\r?\n/)

const summary = { tests: null, pass: null, fail: null, cancelled: null, skipped: null, todo: null }

const requestedConcurrency = Number(process.env.ARUPA_TEST_CONCURRENCY)
const effectiveConcurrency = Number.isInteger(requestedConcurrency) && requestedConcurrency > 0
  ? requestedConcurrency
  : (process.platform === 'win32' ? 4 : 0)
const testArgs = ['--test', '--test-reporter=spec']
if (effectiveConcurrency > 0) {
  testArgs.push(`--test-concurrency=${effectiveConcurrency}`)
}

const r = spawnSync(process.execPath, testArgs, {
  cwd: REPO_ROOT,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
  windowsHide: true,
  env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
})
if (r.error) fail(`无法启动 node --test: ${r.error.message}`)

const out = lines(`${r.stdout ?? ''}\n${r.stderr ?? ''}`)

// ── 汇总数字（Node spec 用 ℹ，TAP 用 #）─────────────────────
const numberOf = (label) => new RegExp(`^(?:ℹ|#)\\s+${label}\\s+(\\d+)\\s*$`)
const MATCHERS = {
  tests: numberOf('tests'),
  pass: numberOf('pass'),
  fail: numberOf('fail'),
  cancelled: numberOf('cancelled'),
  skipped: numberOf('skipped'),
  todo: numberOf('todo'),
}
for (const line of out) {
  for (const [key, re] of Object.entries(MATCHERS)) {
    const m = re.exec(line)
    if (m) { summary[key] = Number(m[1]); break }
  }
}

if (summary.tests === null || summary.pass === null || summary.fail === null) {
  console.error(out.slice(-30).join('\n'))
  fail('无法从 node --test 输出解析出 ℹ tests / pass / fail，拒绝继续（输出格式可能变了）')
}

// ── 失败测试名（保留重复项：多重集比较，不用 Set 静默塌缩同名失败）──
const stripDuration = (s) => s.replace(/\s+\(\d+(?:\.\d+)?ms\)\s*$/, '').trim()
const isSectionHeader = (n) => n === 'failing tests:'

const failingNames = []
const marker = out.findIndex((l) => l.trim() === '✖ failing tests:')
if (marker >= 0) {
  // spec reporter 的「✖ failing tests:」段：每个失败测试恰好出现一行（前面行内已打印过，不重复计）
  for (const line of out.slice(marker + 1)) {
    const m = /^\s*✖\s+(.+)$/.exec(line)
    if (!m) continue
    const name = stripDuration(m[1])
    if (name && !isSectionHeader(name)) failingNames.push(name)
  }
} else {
  // TAP（`not ok N - name`）或没有汇总段的 spec 输出
  for (const line of out) {
    const tap = /^not ok\s+\d+\s+-\s+(.+?)(?:\s+#.*)?$/.exec(line)
    if (tap) { failingNames.push(tap[1].trim()); continue }
    const spec = /^✖\s+(.+)$/.exec(line)
    if (spec) {
      const name = stripDuration(spec[1])
      if (name && !isSectionHeader(name)) failingNames.push(name)
    }
  }
}

// ── 交叉校验：汇总自洽 + 失败名数量对得上 ────────────────────
const skipped = summary.skipped ?? 0
const todo = summary.todo ?? 0
const cancelled = summary.cancelled ?? 0
const sum = summary.pass + summary.fail + skipped + todo + cancelled
if (summary.tests !== sum) {
  fail(
    `汇总自相矛盾：tests=${summary.tests} != pass(${summary.pass}) + fail(${summary.fail}) + ` +
    `skipped(${skipped}) + todo(${todo}) + cancelled(${cancelled}) = ${sum}（解析可能不完整或报告器变了）`,
  )
}

if (failingNames.length !== summary.fail) {
  console.error(`解析到的失败测试名（${failingNames.length}）:\n${failingNames.map((n) => `  - ${n}`).join('\n') || '  (无)'}`)
  fail(`失败名数量 ${failingNames.length} 与汇总 fail=${summary.fail} 不一致，解析不完整，拒绝用不完整集合断言`)
}

// ── 多重集比较（顺序无关；同名失败按次数比较）──────────────────
function countBy(arr) {
  const m = new Map()
  for (const n of arr) m.set(n, (m.get(n) ?? 0) + 1)
  return m
}
const actualCounts = countBy(failingNames)
const baseCounts = countBy(baseline.failures)
const added = []
const gone = []
for (const [name, n] of actualCounts) {
  const b = baseCounts.get(name) ?? 0
  if (n > b) added.push(n - b > 1 ? `${name} ×${n - b}` : name)
}
for (const [name, n] of baseCounts) {
  const a = actualCounts.get(name) ?? 0
  if (n > a) gone.push(n - a > 1 ? `${name} ×${n - a}` : name)
}

// failureReasons：给已知红写原因（可选字段）
const reasons = baseline.failureReasons ?? {}
if (typeof reasons !== 'object' || Array.isArray(reasons)) {
  fail('testBaseline.failureReasons 必须是 { "<测试名>": "原因" } 对象')
}
for (const [name, reason] of Object.entries(reasons)) {
  if (typeof reason !== 'string' || !reason.trim()) fail(`failureReasons["${name}"] 必须是非空字符串`)
}

console.log('[baseline] 测试基线检查')
console.log(`  命令: node --test`)
console.log(`  基线: tests=${baseline.tests} pass=${baseline.pass} known-failures=${baseline.failures.length}`)
console.log(`  ✓ 基线自洽: ${baseline.tests} = pass(${baseline.pass}) + 已知红(${baseline.failures.length})`)
console.log(`  实测: tests=${summary.tests} pass=${summary.pass} fail=${summary.fail}` +
  (skipped || todo || cancelled ? `（skipped=${skipped} todo=${todo} cancelled=${cancelled}）` : ''))
console.log(`  ✓ 汇总自洽: tests = pass(${summary.pass}) + fail(${summary.fail}) + skipped + todo + cancelled = ${sum}`)
if (baseline.failures.length) {
  console.log(`  已知红:\n${baseline.failures.map((n) => `    - ${n}${reasons[n] ? `（${reasons[n]}）` : ''}`).join('\n')}`)
}

let ok = true
if (summary.tests === baseline.tests) console.log(`  ✓ 总测试数严格对齐 ${summary.tests} === ${baseline.tests}`)
else { ok = false; console.error(`  ✗ 总测试数漂移: 实测 ${summary.tests} !== 基线 ${baseline.tests}（增删测试后请同步更新 package.json testBaseline）`) }

if (summary.pass === baseline.pass) console.log(`  ✓ 通过数严格对齐 ${summary.pass} === ${baseline.pass}`)
else { ok = false; console.error(`  ✗ 通过数漂移: 实测 ${summary.pass} !== 基线 ${baseline.pass}`) }

if (added.length === 0 && gone.length === 0) {
  console.log(`  ✓ 失败集合完全一致（${failingNames.length} 项，均为已知红）`)
} else {
  ok = false
  console.error('  ✗ 失败集合与基线不一致')
  if (added.length) console.error(`    新增失败（${added.length}）:\n${added.map((n) => `      - ${n}`).join('\n')}`)
  if (gone.length) console.error(`    已消失/已修（${gone.length}，若是修好了请更新 testBaseline.failures）:\n${gone.map((n) => `      - ${n}`).join('\n')}`)
}

if (!ok) process.exit(1)
console.log('\n[baseline] 通过：汇总自洽、没有新增失败，已知红与基线一致。')
