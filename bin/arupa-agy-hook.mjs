#!/usr/bin/env node
/**
 * Arupa 3.0 AGY Lifecycle Hook CLI（零外部依赖，严格 protojson stdout）。
 *
 * 子命令：
 *   arupa-agy-hook session-start  [--data-root <path>]
 *   arupa-agy-hook pre-invocation [--data-root <path>]
 *   arupa-agy-hook stop           [--data-root <path>] [--sync]
 *   arupa-agy-hook stop-worker    [--data-root <path>]
 *
 * 红线：
 *   - stdout 仅允许输出合法 protojson 对象，严禁写任何日志；
 *   - 任何非预期异常一律 fail-open 输出 `{}`；
 *   - `stop` 默认校验门控后拉起 detached `stop-worker` 并立刻返回 `{}`，不阻塞主退出。
 */

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  resolveAgyDataRoot,
  resolveAgyTurnGate,
  handleSessionStart,
  handlePreInvocation,
  handleStop,
} from '../lib/agy/index.js'

const MAX_STDIN_BYTES = 2 * 1024 * 1024
const VALID_EVENTS = new Set(['session-start', 'pre-invocation', 'stop', 'stop-worker'])

function parseArgs(argv) {
  const event = argv[0] ?? ''
  const flags = new Set()
  const values = {}
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) continue
    const eq = arg.indexOf('=')
    const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2)
    if (name === 'sync') {
      flags.add('sync')
      continue
    }
    if (name === 'data-root') {
      const val = eq >= 0 ? arg.slice(eq + 1) : argv[++i]
      if (val && val.trim() && (eq >= 0 || !val.startsWith('--'))) values['data-root'] = val
    }
  }
  return { event, flags, values }
}

function readBoundedStdin(maxBytes = MAX_STDIN_BYTES) {
  return new Promise((resolve) => {
    const chunks = []
    let total = 0
    let done = false
    const finish = (str) => {
      if (done) return
      done = true
      resolve(str)
    }
    if (process.stdin.isTTY) {
      finish('')
      return
    }
    process.stdin.on('data', (chunk) => {
      if (done) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      if (total + buf.length > maxBytes) {
        finish('')
        return
      }
      total += buf.length
      chunks.push(buf)
    })
    process.stdin.on('end', () => finish(Buffer.concat(chunks, total).toString('utf8')))
    process.stdin.on('error', () => finish(''))
    process.stdin.resume()
  })
}

function emitJson(obj) {
  const safe = obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {}
  process.stdout.write(`${JSON.stringify(safe)}\n`)
}

try {
  const { event, flags, values } = parseArgs(process.argv.slice(2))
  if (!VALID_EVENTS.has(event)) {
    emitJson({})
    process.exit(0)
  }

  const rawStdin = await readBoundedStdin()
  let payload = {}
  if (rawStdin.trim()) {
    try {
      const parsed = JSON.parse(rawStdin.replace(/^\uFEFF/, ''))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed
    } catch {
      emitJson({})
      process.exit(0)
    }
  }

  const envGate = resolveAgyTurnGate(process.env)
  if (envGate.disabled || !envGate.valid) {
    emitJson({})
    process.exit(0)
  }
  const dataRoot = resolveAgyDataRoot({ dataRoot: values['data-root'] }, process.env)

  if (event === 'session-start') {
    emitJson(await handleSessionStart(payload, { dataRoot, envGate }))
    process.exit(0)
  }
  if (event === 'pre-invocation') {
    emitJson(await handlePreInvocation(payload, { dataRoot, envGate }))
    process.exit(0)
  }
  if (event === 'stop' && !flags.has('sync')) {
    if (payload.continuationActive === true || envGate.disabled || !envGate.valid || envGate.role !== 'owner') {
      emitJson({})
      process.exit(0)
    }
    const selfPath = fileURLToPath(import.meta.url)
    const worker = spawn(process.execPath, [selfPath, 'stop-worker', `--data-root=${dataRoot}`], {
      detached: true,
      stdio: ['pipe', 'ignore', 'ignore'],
      env: process.env,
      windowsHide: true,
    })
    await new Promise((resolveDone) => {
      let finished = false
      const finish = () => {
        if (finished) return
        finished = true
        clearTimeout(flushTimer)
        resolveDone()
      }
      const flushTimer = setTimeout(finish, 400)
      worker.on('error', finish)
      worker.stdin.on('error', finish)
      try {
        worker.stdin.end(JSON.stringify(payload), finish)
      } catch {
        finish()
      }
    })
    worker.unref()
    emitJson({})
    process.exit(0)
  }
  if (event === 'stop' || event === 'stop-worker') {
    await handleStop(payload, { dataRoot, envGate })
    if (event === 'stop') emitJson({})
    process.exit(0)
  }
  emitJson({})
  process.exit(0)
} catch {
  // Hooks fail open cleanly without polluting stdout
  emitJson({})
  process.exit(0)
}
