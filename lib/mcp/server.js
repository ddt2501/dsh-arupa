/**
 * Arupa 3.0 零外部依赖 MCP 双传输服务器（Stdio + Streamable HTTP `2025-03-26`）。
 *
 * - Stdio：逐行串行 JSON-RPC 2.0；**严禁向 stdout 写任何日志**。
 * - HTTP：强制回环（`127.0.0.1` / `::1`）、256-bit Bearer Token（绝不写入日志）、
 *         `Origin` 拒绝、`Host` 白名单、拒 `GET /sse`、`Content-Type` 校验、1 MB 请求体上限、连接超时。
 */

import http from 'node:http'
import readline from 'node:readline'
import { createJsonRpcDispatcher } from './protocol.js'
import {
  MCP_PROTOCOL_VERSION,
  MAX_HTTP_BODY_BYTES,
  MIN_TOKEN_LENGTH,
  isLoopbackHost,
  normalizeBindHost,
  generateAuthToken,
  isStrongToken,
  validateHttpRequest,
  readBoundedJsonBody,
} from './security.js'

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.headersSent || res.writableEnded || res.destroyed) return
  const body = JSON.stringify(payload)
  try {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
      ...extraHeaders,
    })
    res.end(body)
  } catch { /* socket already closed */ }
}

export function startStdioServer(core, { input = process.stdin, output = process.stdout } = {}) {
  const dispatch = createJsonRpcDispatcher(core)
  const rl = readline.createInterface({ input, crlfDelay: Infinity })
  let closed = false
  let chain = Promise.resolve()

  const writeLine = (obj) => {
    if (closed || !obj || output.destroyed || output.writableEnded) return
    try {
      output.write(`${JSON.stringify(obj)}\n`)
    } catch { /* ignore broken pipe */ }
  }

  rl.on('line', (rawLine) => {
    if (closed) return
    const line = String(rawLine ?? '').trim()
    if (!line) return
    chain = chain.then(async () => {
      if (closed) return
      let parsed
      try {
        parsed = JSON.parse(line)
      } catch {
        writeLine({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
        return
      }
      const response = await dispatch(parsed)
      if (response !== null) writeLine(response)
    }).catch(() => {
      writeLine({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } })
    })
  })

  return {
    close() {
      if (closed) return
      closed = true
      try { rl.close() } catch { /* ignore */ }
    },
    drain: () => chain,
  }
}

export function startHttpServer(core, opts = {}) {
  const rawHost = opts.host ?? '127.0.0.1'
  if (!isLoopbackHost(rawHost)) {
    const err = new Error(`MCP_NON_LOOPBACK_REJECTED: refusing to bind to ${String(rawHost)}`)
    err.code = 'MCP_NON_LOOPBACK_REJECTED'
    return Promise.reject(err)
  }
  const host = normalizeBindHost(rawHost)
  const requestedPort = opts.port ?? 0
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    const err = new Error(`MCP_INVALID_PORT: ${String(requestedPort)}`)
    err.code = 'MCP_INVALID_PORT'
    return Promise.reject(err)
  }
  const token = opts.token ?? generateAuthToken()
  if (!isStrongToken(token)) {
    const err = new Error(`MCP_TOKEN_WEAK: Bearer token must be at least ${MIN_TOKEN_LENGTH} non-whitespace chars`)
    err.code = 'MCP_TOKEN_WEAK'
    return Promise.reject(err)
  }
  const maxBodyBytes = Number.isInteger(opts.maxBodyBytes) && opts.maxBodyBytes > 0
    ? opts.maxBodyBytes
    : MAX_HTTP_BODY_BYTES

  const dispatch = createJsonRpcDispatcher(core)
  let boundPort = requestedPort

  const server = http.createServer(async (req, res) => {
    try {
      const check = validateHttpRequest(req, { port: boundPort, token, maxBodyBytes })
      if (!check.ok) {
        const headers = check.status === 405 ? { Allow: 'POST' } : (check.status === 413 ? { Connection: 'close' } : {})
        if (check.status === 413) {
          try { req.resume() } catch { /* ignore */ }
        }
        sendJson(res, check.status, {
          jsonrpc: '2.0',
          id: null,
          error: { code: check.status, message: check.message, data: { code: check.code } },
        }, headers)
        return
      }
      let body
      try {
        body = await readBoundedJsonBody(req, maxBodyBytes)
      } catch (err) {
        const status = err?.status ?? 400
        sendJson(res, status, {
          jsonrpc: '2.0',
          id: null,
          error: { code: status === 413 ? -32000 : -32700, message: String(err?.message ?? 'Invalid body'), data: { code: err?.code ?? 'INVALID_BODY' } },
        }, status === 413 ? { Connection: 'close' } : {})
        return
      }
      const response = await dispatch(body)
      if (response === null) {
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          res.writeHead(202, {
            'Cache-Control': 'no-store',
            'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
          })
          res.end()
        }
        return
      }
      sendJson(res, 200, response)
    } catch {
      sendJson(res, 500, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: 'Internal error', data: { code: 'INTERNAL_ERROR' } },
      })
    }
  })
  server.headersTimeout = 10_000
  server.requestTimeout = 30_000
  server.maxConnections = 64

  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening)
      reject(err)
    }
    const onListening = () => {
      server.removeListener('error', onError)
      const addr = server.address()
      boundPort = typeof addr === 'object' && addr ? addr.port : requestedPort
      const urlHost = host === '::1' ? '[::1]' : host
      resolve({
        server,
        host,
        port: boundPort,
        url: `http://${urlHost}:${boundPort}/mcp`,
        token,
        close: () => new Promise((resClose) => {
          try { server.closeIdleConnections?.() } catch { /* ignore */ }
          server.close(() => resClose())
        }),
      })
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(requestedPort, host)
  })
}
