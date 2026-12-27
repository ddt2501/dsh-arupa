/**
 * Arupa 3.1 `arupa ui` 本地回环 Web 控制台服务器（零外部依赖）。
 *
 * 安全基线：
 *   - 强制回环绑定（127.0.0.1 / ::1 / localhost），拒 0.0.0.0；
 *   - 256-bit 随机 Bearer/Header Token（经 URL `#token=...` 传入，前端首帧立即抹除）；
 *   - 严格 Host 头 + 精确绑定端口校验防 DNS Rebinding、严格 Origin 校验防跨站请求；
 *   - 严格 CSP / Cache-Control: no-store / nosniff / frame-ancestors 'none'；
 *   - 连接数上限与 headers/request 超时保护 + 顶层异常隔离；
 *   - `GET /` 零用户数据、零 Token 注入。
 */

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { resolvePaths } from '../paths.js'
import { createStaticTurnGate } from '../ports/core.js'
import { renderDashboardHtml } from './dashboard-html.js'
import { handleUiAction } from './view-model.js'

const MAX_BODY_BYTES = 256 * 1024
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost'])
const CSP_HEADER = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

function isLoopbackHost(host) {
  const clean = String(host ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '')
  return LOOPBACK_HOSTS.has(clean)
}

function constantTimeTokenMatch(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false
  const a = Buffer.from(provided.trim(), 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length || a.length === 0) return false
  return timingSafeEqual(a, b)
}

function parseHostHeader(hostHeader) {
  if (typeof hostHeader !== 'string') return null
  const raw = hostHeader.trim().toLowerCase()
  if (!raw) return null
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']')
    if (end <= 1) return null
    const host = raw.slice(1, end)
    const rest = raw.slice(end + 1)
    if (!rest) return { host, port: null }
    if (!rest.startsWith(':') || !/^\d+$/.test(rest.slice(1))) return null
    const port = Number(rest.slice(1))
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null
    return { host, port }
  }
  const firstColon = raw.indexOf(':')
  const lastColon = raw.lastIndexOf(':')
  if (firstColon !== lastColon) return null
  if (lastColon < 0) return { host: raw, port: null }
  const host = raw.slice(0, lastColon)
  const portStr = raw.slice(lastColon + 1)
  if (!host || !/^\d+$/.test(portStr)) return null
  const port = Number(portStr)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null
  return { host, port }
}

function isAllowedLoopbackHostHeader(hostHeader, boundPort) {
  const parsed = parseHostHeader(hostHeader)
  if (!parsed || !isLoopbackHost(parsed.host)) return false
  if (Number.isInteger(boundPort) && boundPort > 0) {
    if (parsed.port === boundPort) return true
    if (boundPort === 80 && parsed.port === null) return true
    return false
  }
  return true
}

function readJsonBodyBounded(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let done = false
    const onData = (chunk) => {
      if (done) return
      total += chunk.length
      if (total > maxBytes) {
        done = true
        try { req.off?.('data', onData) ?? req.removeListener?.('data', onData) } catch { /* ignore */ }
        reject(Object.assign(new Error('Payload too large'), { status: 413, closeConnection: true }))
        return
      }
      chunks.push(chunk)
    }
    req.on('data', onData)
    req.on('end', () => {
      if (done) return
      done = true
      try {
        const text = Buffer.concat(chunks, total).toString('utf8')
        const parsed = text.trim() ? JSON.parse(text) : {}
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('JSON object required'), { status: 400 }))
          return
        }
        resolve(parsed)
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }))
      }
    })
    req.on('error', () => {
      if (done) return
      done = true
      reject(Object.assign(new Error('Read error'), { status: 400 }))
    })
  })
}

function sendJson(res, status, payload, { closeConnection = false, req = null } = {}) {
  if (res.headersSent || res.writableEnded || res.destroyed) return
  const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8')
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(bodyBuf.length),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  }
  if (closeConnection) headers.Connection = 'close'
  if (closeConnection && req && !req.readableEnded && !req.complete && !req.destroyed) {
    const maxDrain = MAX_BODY_BYTES * 8
    let drained = 0
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      try { req.off?.('data', onChunk) ?? req.removeListener?.('data', onChunk) } catch { /* ignore */ }
      try { req.off?.('end', finish) ?? req.removeListener?.('end', finish) } catch { /* ignore */ }
      try { req.off?.('close', finish) ?? req.removeListener?.('close', finish) } catch { /* ignore */ }
      try { req.off?.('error', finish) ?? req.removeListener?.('error', finish) } catch { /* ignore */ }
      try { if (!res.writableEnded && !res.destroyed) res.end() } catch { /* ignore */ }
    }
    const onChunk = (c) => {
      drained += c?.length ?? 0
      if (drained > maxDrain) finish()
    }
    const timer = setTimeout(finish, 500)
    timer.unref?.()
    try {
      res.writeHead(status, headers)
      res.write(bodyBuf)
      req.on('data', onChunk)
      req.once('end', finish)
      req.once('close', finish)
      req.once('error', finish)
      req.resume?.()
    } catch {
      finish()
    }
    return
  }
  try {
    res.writeHead(status, headers)
    res.end(bodyBuf)
  } catch { /* socket already closed */ }
}

export async function startLocalUiServer({
  dataRoot,
  paths: injectedPaths,
  host = '127.0.0.1',
  port = 0,
  pragmaticEncoder,
  version = '3.1.0',
  withLock,
  turnGate,
  actionHandler = handleUiAction,
} = {}) {
  const normalizedHost = String(host ?? '127.0.0.1').trim()
  if (!isLoopbackHost(normalizedHost)) {
    throw Object.assign(new Error(`UI_NON_LOOPBACK_REJECTED: ${normalizedHost}`), { code: 'UI_NON_LOOPBACK_REJECTED' })
  }
  const paths = injectedPaths && typeof injectedPaths === 'object'
    ? injectedPaths
    : resolvePaths({ dataRoot })
  const gate = turnGate ?? createStaticTurnGate({ role: 'owner', source: 'local-ui' })
  const token = randomBytes(32).toString('hex')
  const html = renderDashboardHtml({ localMode: true })

  let boundPort = 0
  let baseUrl = ''

  const server = createServer(async (req, res) => {
    try {
      if (!isAllowedLoopbackHostHeader(req.headers.host, boundPort)) {
        sendJson(res, 403, { ok: false, code: 'FORBIDDEN_HOST', error: 'Forbidden host header' })
        return
      }
      const urlPath = (req.url ?? '/').split('?')[0]

      if (req.method === 'GET' && (urlPath === '/' || urlPath === '/index.html')) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': CSP_HEADER,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'Referrer-Policy': 'no-referrer',
        })
        res.end(html)
        return
      }

      if (req.method === 'POST' && urlPath === '/api/rpc') {
        const origin = req.headers.origin
        if (origin !== undefined) {
          const expectedOrigins = new Set([
            baseUrl,
            `http://127.0.0.1:${boundPort}`,
            `http://localhost:${boundPort}`,
            `http://[::1]:${boundPort}`,
          ])
          if (!expectedOrigins.has(String(origin).trim())) {
            sendJson(res, 403, { ok: false, code: 'FORBIDDEN_ORIGIN', error: 'Cross-origin request rejected' })
            return
          }
        }
        const ctype = String(req.headers['content-type'] ?? '').toLowerCase()
        if (ctype.split(';')[0].trim() !== 'application/json') {
          sendJson(res, 415, { ok: false, code: 'UNSUPPORTED_MEDIA_TYPE', error: 'Content-Type must be application/json' })
          return
        }
        const providedTok = String(req.headers['x-arupa-ui-token'] ?? '')
        if (!constantTimeTokenMatch(providedTok, token)) {
          sendJson(res, 401, { ok: false, code: 'UNAUTHORIZED', error: 'Invalid or missing UI token' })
          return
        }

        let body
        try {
          body = await readJsonBodyBounded(req)
        } catch (err) {
          sendJson(res, err?.status ?? 400, { ok: false, code: 'INVALID_REQUEST', error: err?.message ?? 'Bad request' }, { closeConnection: Boolean(err?.closeConnection), req })
          return
        }
        const result = await actionHandler({
          action: body.action,
          params: body.params ?? {},
          paths,
          turnGate: gate,
          pragmaticEncoder,
          version,
          hostSurface: 'local-web',
          withLock,
        })
        sendJson(res, 200, result)
        return
      }

      sendJson(res, 404, { ok: false, code: 'NOT_FOUND', error: 'Not found' })
    } catch {
      sendJson(res, 500, { ok: false, code: 'INTERNAL_ERROR', error: 'Internal server error' })
    }
  })
  server.headersTimeout = 10_000
  server.requestTimeout = 30_000
  server.maxConnections = 64

  await new Promise((resolveBind, rejectBind) => {
    server.once('error', rejectBind)
    server.listen(port, normalizedHost, () => {
      server.removeListener('error', rejectBind)
      resolveBind()
    })
  })

  const addr = server.address()
  boundPort = typeof addr === 'object' && addr ? addr.port : port
  const displayHost = normalizedHost.includes(':') ? `[${normalizedHost}]` : normalizedHost
  baseUrl = `http://${displayHost}:${boundPort}`

  return {
    host: normalizedHost,
    port: boundPort,
    baseUrl,
    launchUrl: `${baseUrl}/#token=${token}`,
    close: () => new Promise((resolveClose) => {
      try { server.closeIdleConnections?.() } catch { /* ignore */ }
      server.close(() => resolveClose())
    }),
  }
}
