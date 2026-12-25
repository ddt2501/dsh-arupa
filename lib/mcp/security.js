/**
 * Arupa 3.0 MCP 安全边界与请求校验（零外部依赖，仅用 Node 22 原生 `node:crypto`）。
 *
 * 红线（PLAN §5.3）：
 *   1. 严格回环绑定：仅允许 `127.0.0.1` / `::1`（拒绝 `0.0.0.0`、`localhost` 绑定及任何非回环 IP）；
 *   2. 256-bit 动态 Bearer Token + SHA-256 `crypto.timingSafeEqual` 恒时校验（拒空白弱令牌）；
 *   3. 防 DNS Rebinding / CSRF：凡携带 `Origin` 头的浏览器请求一律 `403`；严格白名单校验 `Host` 与精确端口；
 *   4. 明确拒绝旧版 HTTP+SSE（`GET /sse` → `405`），仅接收 Streamable HTTP `POST /mcp`（`Content-Type: application/json`）；
 *   5. 流式请求体上限（默认 1 MB → `413`），预检 `Content-Length` 并安全排空以完整回传 413。
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export const MCP_PROTOCOL_VERSION = '2025-03-26'
export const MAX_HTTP_BODY_BYTES = 1024 * 1024
export const MIN_TOKEN_LENGTH = 32

const LOOPBACK_BIND_HOSTS = new Set(['127.0.0.1', '::1', '[::1]'])

export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false
  return LOOPBACK_BIND_HOSTS.has(host.trim().toLowerCase())
}

export function normalizeBindHost(host = '127.0.0.1') {
  const h = typeof host === 'string' ? host.trim().toLowerCase() : ''
  if (h === '[::1]') return '::1'
  return h
}

export function generateAuthToken() {
  return randomBytes(32).toString('hex')
}

export function isStrongToken(token) {
  if (typeof token !== 'string') return false
  const trimmed = token.trim()
  if (trimmed.length < MIN_TOKEN_LENGTH || /\s/.test(trimmed)) return false
  return new Set(trimmed).size >= 4
}

function sha256Digest(str) {
  return createHash('sha256').update(String(str ?? ''), 'utf8').digest()
}

export function verifyBearerToken(authHeader, expectedToken) {
  if (!isStrongToken(expectedToken)) return false
  if (typeof authHeader !== 'string') return false
  const m = /^bearer ([^\s]+)$/i.exec(authHeader.trim())
  if (!m) return false
  const presented = m[1]
  return timingSafeEqual(sha256Digest(presented), sha256Digest(expectedToken))
}

function isAllowedHostHeader(hostHeader, port) {
  if (typeof hostHeader !== 'string' || !Number.isInteger(port) || port <= 0 || port > 65535) return false
  const norm = hostHeader.trim().toLowerCase()
  return norm === `127.0.0.1:${port}`
    || norm === `localhost:${port}`
    || norm === `[::1]:${port}`
}

function isJsonContentType(header) {
  if (typeof header !== 'string') return false
  const base = header.split(';')[0].trim().toLowerCase()
  return base === 'application/json'
}

export function validateHttpRequest(req, { port, token, maxBodyBytes = MAX_HTTP_BODY_BYTES } = {}) {
  const headers = req?.headers ?? {}
  if (headers.origin !== undefined) {
    return { ok: false, status: 403, code: 'ORIGIN_FORBIDDEN', message: 'Browser Origin header is forbidden' }
  }
  if (!isAllowedHostHeader(headers.host, port)) {
    return { ok: false, status: 403, code: 'HOST_FORBIDDEN', message: 'Invalid Host header' }
  }

  let pathname = ''
  try {
    pathname = new URL(String(req?.url ?? '/'), 'http://127.0.0.1').pathname
  } catch {
    return { ok: false, status: 400, code: 'BAD_URL', message: 'Malformed request URL' }
  }

  const method = String(req?.method ?? '').toUpperCase()
  if (pathname === '/sse') {
    return { ok: false, status: 405, code: 'METHOD_NOT_ALLOWED', message: 'Legacy HTTP+SSE (2024-11-05) is not supported; use POST /mcp' }
  }
  if (pathname !== '/mcp') {
    return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Not found' }
  }
  if (method !== 'POST') {
    return { ok: false, status: 405, code: 'METHOD_NOT_ALLOWED', message: 'Only POST /mcp is supported' }
  }
  if (!verifyBearerToken(headers.authorization, token)) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', message: 'Invalid or missing Bearer token' }
  }
  if (headers['content-type'] !== undefined && !isJsonContentType(headers['content-type'])) {
    return { ok: false, status: 415, code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Content-Type must be application/json' }
  }
  if (headers['content-length'] !== undefined) {
    const cl = Number(headers['content-length'])
    if (Number.isFinite(cl) && cl > maxBodyBytes) {
      return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', message: `Request body exceeds ${maxBodyBytes} bytes` }
    }
  }
  return { ok: true, pathname, method }
}

export function readBoundedJsonBody(req, maxBytes = MAX_HTTP_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let settled = false

    const fail = (status, code, message, destroyStream = false) => {
      if (settled) return
      settled = true
      const err = new Error(message)
      err.status = status
      err.code = code
      reject(err)
      if (destroyStream) {
        try { req.destroy() } catch { /* ignore */ }
      } else {
        try { req.resume() } catch { /* ignore */ }
      }
    }

    req.on('data', (chunk) => {
      if (settled) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buf.length
      if (total > maxBytes) {
        // Drain remaining body without destroying socket so HTTP 413 flushes cleanly
        fail(413, 'PAYLOAD_TOO_LARGE', `Request body exceeds ${maxBytes} bytes`, false)
        return
      }
      chunks.push(buf)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      try {
        const raw = Buffer.concat(chunks, total).toString('utf8')
        if (!raw.trim()) {
          const err = new Error('Empty JSON body')
          err.status = 400
          err.code = 'INVALID_JSON'
          reject(err)
          return
        }
        resolve(JSON.parse(raw))
      } catch {
        const err = new Error('Invalid JSON body')
        err.status = 400
        err.code = 'INVALID_JSON'
        reject(err)
      }
    })
    req.on('close', () => {
      if (!settled && !req.complete) {
        fail(400, 'CLIENT_ABORTED', 'Request closed before body completed', true)
      }
    })
    req.on('error', () => {
      fail(400, 'READ_ERROR', 'Failed to read request body', true)
    })
  })
}
