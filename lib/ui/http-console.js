/**
 * Arupa 3.1 `arupa ui` 本地回环 Web 控制台服务器（零外部依赖）。
 *
 * 安全基线：
 *   - 强制回环绑定（127.0.0.1 / ::1 / localhost），拒 0.0.0.0；
 *   - 256-bit 随机 Bearer/Header Token（经 URL `#token=...` 传入，前端首帧立即抹除）；
 *   - 严格 Host 头校验防 DNS Rebinding、严格 Origin 校验防跨站请求；
 *   - 严格 CSP / Cache-Control: no-store / nosniff / frame-ancestors 'none'；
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

function extractHostName(hostHeader) {
  const raw = String(hostHeader ?? '').trim().toLowerCase()
  if (!raw) return ''
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']')
    return end > 1 ? raw.slice(1, end) : ''
  }
  const colon = raw.lastIndexOf(':')
  return colon >= 0 ? raw.slice(0, colon) : raw
}

function readJsonBodyBounded(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let done = false
    req.on('data', (chunk) => {
      if (done) return
      total += chunk.length
      if (total > maxBytes) {
        done = true
        req.pause()
        req.unpipe?.()
        reject(Object.assign(new Error('Payload too large'), { status: 413, closeConnection: true }))
        return
      }
      chunks.push(chunk)
    })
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

function sendJson(res, status, payload, { closeConnection = false } = {}) {
  const body = JSON.stringify(payload)
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  }
  if (closeConnection) headers.Connection = 'close'
  res.writeHead(status, headers)
  res.end(body, () => {
    if (closeConnection) {
      try { res.socket?.destroy() } catch { /* ignore */ }
    }
  })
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
    const reqHost = extractHostName(req.headers.host)
    if (!isLoopbackHost(reqHost)) {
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
        sendJson(res, err?.status ?? 400, { ok: false, code: 'INVALID_REQUEST', error: err?.message ?? 'Bad request' }, { closeConnection: Boolean(err?.closeConnection) })
        return
      }
      const result = await handleUiAction({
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
  })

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
      server.close(() => resolveClose())
    }),
  }
}
