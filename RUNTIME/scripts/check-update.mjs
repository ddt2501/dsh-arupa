#!/usr/bin/env node
/**
 * 通用只读更新检查（Agent 友好 · 零外部依赖 · 零副作用）。
 *
 * 用法：
 *   node RUNTIME/scripts/check-update.mjs [--json] [--source auto|github|gitee]
 *                                         [--timeout <ms>] [--installed-dir <path>]
 *                                         [--exit-code]
 *
 * 设计约束：
 *   - 严格只读：不写磁盘、不修改人格记忆、不下载或执行远端代码；
 *   - 零外部依赖：仅使用 Node.js >=22 内建模块与 fetch；
 *   - 不硬编码任何本机代理（如需走环境 HTTP_PROXY/HTTPS_PROXY，在支持的 Node 版本上启用 NODE_USE_ENV_PROXY=1）；
 *   - 默认 GitHub Releases 优先，失败/超时自动回退 Gitee Releases。
 */

import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = fileURLToPath(new URL('.', import.meta.url))
const DEFAULT_PKG_ROOT = resolve(SCRIPT_DIR, '..', '..')
const MAX_RESPONSE_BYTES = 1024 * 1024

export const DEFAULT_SOURCES = Object.freeze({
  github: Object.freeze({
    name: 'github',
    host: 'api.github.com',
    releaseHost: 'github.com',
    url: 'https://api.github.com/repos/ddt2501/dsh-arupa/releases/latest',
    headers: Object.freeze({ Accept: 'application/vnd.github+json' }),
  }),
  gitee: Object.freeze({
    name: 'gitee',
    host: 'gitee.com',
    releaseHost: 'gitee.com',
    url: 'https://gitee.com/api/v5/repos/hamapiface/dsh-arupa/releases/latest',
    headers: Object.freeze({ Accept: 'application/json' }),
  }),
})

const PRE_ID_RE = '(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)'
const SEMVER_RE = new RegExp(
  `^[vV]?(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-(${PRE_ID_RE}(?:\\.${PRE_ID_RE})*))?(?:\\+([0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*))?$`,
)

function buildFailureResult(current, errors) {
  return {
    ok: false,
    package: 'dsh-doubao-memory',
    current,
    latest: null,
    updateAvailable: false,
    source: null,
    tag: null,
    releaseUrl: null,
    publishedAt: null,
    title: null,
    upgradeGuide: 'docs/UPDATE.md',
    errors,
  }
}

/**
 * 解析严格 SemVer 2.0 字符串（拒绝前导零，支持前导 v/V 与预发行/构建元数据）。
 *
 * @param {unknown} raw
 * @returns {{ major: number, minor: number, patch: number, prerelease: string[], version: string }|null}
 */
export function parseSemver(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  const m = SEMVER_RE.exec(trimmed)
  if (!m) return null
  const major = Number(m[1])
  const minor = Number(m[2])
  const patch = Number(m[3])
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null
  }
  const prerelease = m[4] ? m[4].split('.') : []
  return {
    major,
    minor,
    patch,
    prerelease,
    version: `${major}.${minor}.${patch}${m[4] ? `-${m[4]}` : ''}`,
  }
}

/**
 * 比较两个 SemVer 字符串大小（遵循 SemVer 2.0 优先级，大整数预发行段使用 BigInt）。
 * 返回 -1 (a < b), 0 (a == b), 1 (a > b)；任一非法则返回 null。
 *
 * @param {string} a
 * @param {string} b
 * @returns {-1|0|1|null}
 */
export function compareSemver(a, b) {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return null
  for (const k of ['major', 'minor', 'patch']) {
    if (pa[k] < pb[k]) return -1
    if (pa[k] > pb[k]) return 1
  }
  const aPre = pa.prerelease
  const bPre = pb.prerelease
  if (aPre.length === 0 && bPre.length === 0) return 0
  if (aPre.length === 0) return 1
  if (bPre.length === 0) return -1
  const len = Math.max(aPre.length, bPre.length)
  for (let i = 0; i < len; i++) {
    if (i >= aPre.length) return -1
    if (i >= bPre.length) return 1
    const ai = aPre[i]
    const bi = bPre[i]
    if (ai === bi) continue
    const aNum = /^\d+$/.test(ai)
    const bNum = /^\d+$/.test(bi)
    if (aNum && bNum) {
      const ba = BigInt(ai)
      const bb = BigInt(bi)
      return ba < bb ? -1 : 1
    }
    if (aNum !== bNum) return aNum ? -1 : 1
    return ai < bi ? -1 : 1
  }
  return 0
}

function sanitizeReleaseUrl(rawUrl, sourceName, fallbackUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return fallbackUrl
  try {
    const u = new URL(rawUrl.trim())
    const expectedHost = sourceName === 'gitee' ? 'gitee.com' : 'github.com'
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hostname !== expectedHost) {
      return fallbackUrl
    }
    return u.toString()
  } catch {
    return fallbackUrl
  }
}

/**
 * 从 GitHub 或 Gitee `/releases/latest` 响应体中提取版本信息，忽略草稿与预发行版。
 *
 * @param {unknown} payload
 * @param {'github'|'gitee'} sourceName
 * @returns {{ tag: string, latest: string, releaseUrl: string, publishedAt: string|null, title: string }|null}
 */
export function parseReleasePayload(payload, sourceName) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  if (payload.draft === true || payload.prerelease === true) return null
  const tag = typeof payload.tag_name === 'string' ? payload.tag_name.trim() : ''
  const parsed = parseSemver(tag)
  if (!parsed || parsed.prerelease.length > 0) return null
  const fallbackUrl = sourceName === 'gitee'
    ? `https://gitee.com/hamapiface/dsh-arupa/releases/tag/${encodeURIComponent(tag)}`
    : `https://github.com/ddt2501/dsh-arupa/releases/tag/${encodeURIComponent(tag)}`
  const releaseUrl = sanitizeReleaseUrl(payload.html_url, sourceName, fallbackUrl)
  const publishedAt = typeof payload.published_at === 'string'
    ? payload.published_at
    : (typeof payload.created_at === 'string' ? payload.created_at : null)
  const title = typeof payload.name === 'string' && payload.name.trim()
    ? payload.name.trim()
    : tag
  return { tag, latest: parsed.version, releaseUrl, publishedAt, title }
}

function makeTimeoutSignal(timeoutMs) {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), timeoutMs)
  t?.unref?.()
  return { signal: ac.signal, cleanup: () => clearTimeout(t) }
}

async function cancelBodyQuietly(res) {
  try { await res?.body?.cancel?.() } catch { /* ignore */ }
}

async function readJsonBounded(res, maxBytes = MAX_RESPONSE_BYTES) {
  const ctype = res.headers?.get?.('content-type')
  if (ctype && !/json/i.test(ctype)) {
    await cancelBodyQuietly(res)
    throw new Error(`unexpected content-type: ${ctype}`)
  }
  const contentLengthRaw = res.headers?.get?.('content-length')
  if (contentLengthRaw && Number(contentLengthRaw) > maxBytes) {
    await cancelBodyQuietly(res)
    throw new Error(`response exceeded ${maxBytes} bytes`)
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    const chunks = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const buf = value instanceof Uint8Array ? value : new Uint8Array(value)
        total += buf.byteLength
        if (total > maxBytes) {
          try { await reader.cancel() } catch { /* ignore */ }
          throw new Error(`response exceeded ${maxBytes} bytes`)
        }
        chunks.push(buf)
      }
    } finally {
      try { reader.releaseLock?.() } catch { /* ignore */ }
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const c of chunks) { merged.set(c, offset); offset += c.byteLength }
    return JSON.parse(new TextDecoder('utf-8').decode(merged))
  }
  if (typeof res.text === 'function') {
    const raw = await res.text()
    if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
      throw new Error(`response exceeded ${maxBytes} bytes`)
    }
    return JSON.parse(raw)
  }
  if (typeof res.json === 'function') {
    return await res.json()
  }
  throw new Error('response body is not readable as JSON')
}

function isAllowedResponseUrl(resUrl, expectedHost) {
  if (!resUrl) return true
  try {
    const u = new URL(resUrl)
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && u.hostname === expectedHost
  } catch {
    return false
  }
}

/**
 * 检查远程仓库最新稳定版。永不抛错；失败时返回 `{ ok: false, errors: [...] }`。
 *
 * @param {object} opts
 * @param {string} opts.currentVersion
 * @param {'auto'|'github'|'gitee'} [opts.source='auto']
 * @param {number} [opts.timeoutMs=6000]
 * @param {typeof globalThis.fetch} [opts.fetchImpl=globalThis.fetch]
 * @param {Record<string, {name:string, host?:string, url:string, headers?:Record<string,string>}>} [opts.sources]
 */
export async function checkForUpdate({
  currentVersion,
  source = 'auto',
  timeoutMs = 6000,
  fetchImpl = globalThis.fetch,
  sources = DEFAULT_SOURCES,
} = {}) {
  const currentParsed = parseSemver(String(currentVersion ?? ''))
  const current = currentParsed ? currentParsed.version : String(currentVersion ?? '').trim()
  if (!['auto', 'github', 'gitee'].includes(source)) {
    return buildFailureResult(current, [`invalid source: ${String(source)}`])
  }
  const clampedTimeout = Math.min(30_000, Math.max(1000, Number(timeoutMs) || 6000))
  const errors = []

  const order = source === 'github'
    ? ['github']
    : (source === 'gitee' ? ['gitee'] : ['github', 'gitee'])

  if (typeof fetchImpl !== 'function') {
    return buildFailureResult(current, ['fetch is unavailable in this Node runtime'])
  }

  for (const name of order) {
    const src = sources?.[name]
    if (!src?.url) {
      errors.push(`${name}: missing source url`)
      continue
    }
    const expectedHost = src.host ?? (name === 'gitee' ? 'gitee.com' : 'api.github.com')
    const { signal, cleanup } = makeTimeoutSignal(clampedTimeout)
    try {
      const res = await fetchImpl(src.url, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': `dsh-arupa-update-check/${current || 'unknown'}`,
          ...(src.headers ?? {}),
        },
        signal,
      })
      if (!res) {
        errors.push(`${name}: empty response`)
        continue
      }
      if (res.status >= 300 && res.status < 400) {
        await cancelBodyQuietly(res)
        errors.push(`${name}: unexpected redirect HTTP ${res.status}`)
        continue
      }
      if (!res.ok) {
        await cancelBodyQuietly(res)
        errors.push(`${name}: HTTP ${res.status ?? 'unknown'}`)
        continue
      }
      if (!isAllowedResponseUrl(res.url, expectedHost)) {
        await cancelBodyQuietly(res)
        errors.push(`${name}: unexpected redirect host`)
        continue
      }
      const data = await readJsonBounded(res)
      const rel = parseReleasePayload(data, name)
      if (!rel) {
        errors.push(`${name}: invalid or non-stable release payload`)
        continue
      }
      const cmp = compareSemver(current, rel.latest)
      if (cmp === null) {
        errors.push(`${name}: cannot compare current=${current} with latest=${rel.latest}`)
        continue
      }
      return {
        ok: true,
        package: 'dsh-doubao-memory',
        current,
        latest: rel.latest,
        updateAvailable: cmp < 0,
        source: name,
        tag: rel.tag,
        releaseUrl: rel.releaseUrl,
        publishedAt: rel.publishedAt,
        title: rel.title,
        upgradeGuide: 'docs/UPDATE.md',
        errors,
      }
    } catch (err) {
      errors.push(`${name}: ${String(err?.message ?? err)}`)
    } finally {
      cleanup()
    }
  }

  return buildFailureResult(current, errors)
}

const USAGE = `用法: node RUNTIME/scripts/check-update.mjs [options]

  --json                 输出结构化 JSON（推荐给 AI Agent / 脚本）
  --source <src>         查询源：auto | github | gitee（默认 auto：GitHub 失败自动回退 Gitee）
  --timeout <ms>         单源超时毫秒数，范围 1000..30000（默认 6000）
  --installed-dir <dir>  指定读取 package.json 的安装目录（默认脚本所属包根）
  --exit-code            有更新时退出 10，无更新退出 0，参数错误退出 2，检查失败退出 1
  -h, --help             显示本帮助`

function parseTimeoutArg(raw) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    throw new Error(`--timeout 必须是 1000..30000 的整数（收到: ${raw ?? '(空)'}）`)
  }
  const n = Number(raw.trim())
  if (!Number.isSafeInteger(n) || n < 1000 || n > 30_000) {
    throw new Error(`--timeout 必须是 1000..30000 的整数（收到: ${raw}）`)
  }
  return n
}

function parseArgs(argv) {
  const opts = { json: false, source: 'auto', timeoutMs: 6000, installedDir: DEFAULT_PKG_ROOT, exitCode: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--json') opts.json = true
    else if (a === '--exit-code') opts.exitCode = true
    else if (a === '-h' || a === '--help') opts.help = true
    else if (a === '--source') {
      const v = argv[++i]
      if (!v || v.startsWith('-')) throw new Error('--source 缺少参数（auto | github | gitee）')
      opts.source = v
    } else if (a.startsWith('--source=')) {
      const v = a.slice('--source='.length)
      if (!v) throw new Error('--source 不能为空')
      opts.source = v
    } else if (a === '--timeout') {
      const v = argv[++i]
      if (!v || v.startsWith('-')) throw new Error('--timeout 缺少毫秒参数（1000..30000）')
      opts.timeoutMs = parseTimeoutArg(v)
    } else if (a.startsWith('--timeout=')) {
      opts.timeoutMs = parseTimeoutArg(a.slice('--timeout='.length))
    } else if (a === '--installed-dir') {
      const v = argv[++i]
      if (!v || v.startsWith('-')) throw new Error('--installed-dir 缺少目录参数')
      opts.installedDir = resolve(v)
    } else if (a.startsWith('--installed-dir=')) {
      const v = a.slice('--installed-dir='.length)
      if (!v) throw new Error('--installed-dir 不能为空')
      opts.installedDir = resolve(v)
    } else {
      throw new Error(`未知参数: ${a}`)
    }
  }
  if (!['auto', 'github', 'gitee'].includes(opts.source)) {
    throw new Error(`--source 只能是 auto | github | gitee（收到: ${opts.source}）`)
  }
  return opts
}

function isMainModule() {
  if (!process.argv[1]) return false
  try {
    const a = realpathSync(resolve(process.argv[1]))
    const b = realpathSync(fileURLToPath(import.meta.url))
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
  } catch {
    return false
  }
}

async function main() {
  const rawArgs = process.argv.slice(2)
  const wantJson = rawArgs.includes('--json')
  let opts
  try {
    opts = parseArgs(rawArgs)
  } catch (err) {
    if (wantJson) {
      console.log(JSON.stringify(buildFailureResult(null, [err.message]), null, 2))
    } else {
      console.error(`[check-update] ${err.message}\n\n${USAGE}`)
    }
    process.exitCode = 2
    return
  }
  if (opts.help) {
    console.log(USAGE)
    process.exitCode = 0
    return
  }
  let currentVersion = null
  try {
    const pkg = JSON.parse(readFileSync(resolve(opts.installedDir, 'package.json'), 'utf8'))
    if (typeof pkg?.version !== 'string' || !parseSemver(pkg.version)) {
      throw new Error(`package.json version 非法或缺失: ${String(pkg?.version ?? '(空)')}`)
    }
    currentVersion = pkg.version
  } catch (err) {
    const fail = buildFailureResult(null, [`failed to read package.json: ${err?.message ?? err}`])
    if (opts.json) console.log(JSON.stringify(fail, null, 2))
    else console.error(`[check-update] 无法读取 package.json: ${err?.message ?? err}`)
    process.exitCode = 1
    return
  }

  const result = await checkForUpdate({
    currentVersion,
    source: opts.source,
    timeoutMs: opts.timeoutMs,
  })

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2))
  } else if (!result.ok) {
    console.error(`[check-update] 检查失败（当前 ${result.current}）：${result.errors.join(' | ')}`)
  } else if (result.updateAvailable) {
    console.log(`[check-update] 发现新版本：${result.current} → ${result.latest}（来源：${result.source}）`)
    console.log(`  Release: ${result.releaseUrl}`)
    console.log(`  升级说明: ${result.upgradeGuide}`)
  } else {
    console.log(`[check-update] 已是最新稳定版：${result.current}（远端 ${result.latest}，来源：${result.source}）`)
  }

  // 使用 process.exitCode 而非 process.exit()，避免 Windows Node 24 在 undici 异步句柄关闭前触发 libuv UV_HANDLE_CLOSING 断言
  if (!result.ok) {
    process.exitCode = 1
    return
  }
  if (opts.exitCode && result.updateAvailable) {
    process.exitCode = 10
    return
  }
  process.exitCode = 0
}

if (isMainModule()) {
  await main()
}
