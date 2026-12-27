/**
 * Arupa 3.0 零外部依赖 MCP 双传输服务器（Stdio + Streamable HTTP `2025-03-26`）。
 *
 * - Stdio：逐行串行 JSON-RPC 2.0（流式单行上限默认 2 MiB，防无换行超大帧 OOM）；**严禁向 stdout 写任何日志**。
 * - HTTP：强制回环（`127.0.0.1` / `::1`）、256-bit Bearer Token（绝不写入日志）、
 *         `Origin` 拒绝、`Host` 白名单、拒 `GET /sse`、`Content-Type` 校验、1 MB 请求体上限、连接超时。
 */

import http from 'node:http'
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

export const MAX_STDIO_LINE_BYTES = 2 * 1024 * 1024

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.headersSent || res.writableEnded || res.destroyed) return
  const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8')
  try {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(bodyBuf.length),
      'Cache-Control': 'no-store',
      'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
      ...extraHeaders,
    })
    res.end(bodyBuf)
  } catch { /* socket already closed */ }
}

/**
 * Windows Winsock 防 `read ECONNRESET`：当服务端在客户端尚未写完超大请求体（413）时提前响应并携带
 * `Connection: close`，立即调用 `res.end()` 会触发 `socket.destroySoon()`，导致接收缓冲区残留未读字节而回发 TCP RST。
 * 此处立即发出含精确 `Content-Length` 的 413 头部与正文，再零缓冲有界排空 `req`（<= maxDrainBytes / 500ms）后调用 `res.end()`。
 */
function sendPayloadTooLargeSafely(req, res, payload, maxBodyBytes = MAX_HTTP_BODY_BYTES) {
  if (res.headersSent || res.writableEnded || res.destroyed) return
  if (req.readableEnded || req.complete || req.destroyed) {
    sendJson(res, 413, payload, { Connection: 'close' })
    return
  }
  const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8')
  const maxDrainBytes = Math.max(maxBodyBytes * 8, 8 * 1024 * 1024)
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
    try {
      if (!res.writableEnded && !res.destroyed) res.end()
    } catch { /* ignore */ }
  }
  const onChunk = (chunk) => {
    drained += chunk?.length ?? 0
    if (drained > maxDrainBytes) finish()
  }
  const timer = setTimeout(finish, 500)
  timer.unref?.()
  try {
    res.writeHead(413, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(bodyBuf.length),
      'Cache-Control': 'no-store',
      'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
      Connection: 'close',
    })
    res.write(bodyBuf)
    req.on('data', onChunk)
    req.once('end', finish)
    req.once('close', finish)
    req.once('error', finish)
    req.resume?.()
  } catch {
    finish()
  }
}

export function startStdioServer(core, {
  input = process.stdin,
  output = process.stdout,
  maxLineBytes = MAX_STDIO_LINE_BYTES,
} = {}) {
  const dispatch = createJsonRpcDispatcher(core)
  const lineLimit = Number.isInteger(maxLineBytes) && maxLineBytes > 0
    ? maxLineBytes
    : MAX_STDIO_LINE_BYTES
  let closed = false
  let chain = Promise.resolve()
  let chunks = []
  let bufferedBytes = 0
  let discardingOverlong = false

  const writeLine = (obj) => {
    if (closed || !obj || output.destroyed || output.writableEnded) return
    try {
      output.write(`${JSON.stringify(obj)}\n`)
    } catch { /* ignore broken pipe */ }
  }

  const enqueueLineTooLarge = () => {
    chain = chain.then(() => {
      if (closed) return
      writeLine({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Line too large' } })
    }).catch(() => {})
  }

  const enqueueRawLine = (rawBuf) => {
    if (closed) return
    const line = rawBuf.toString('utf8').replace(/\r$/, '').trim()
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
  }

  const onData = (chunk) => {
    if (closed || chunk == null) return
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')
    let offset = 0
    while (offset < buf.length) {
      const nl = buf.indexOf(0x0a, offset)
      if (discardingOverlong) {
        if (nl === -1) return
        discardingOverlong = false
        offset = nl + 1
        enqueueLineTooLarge()
        continue
      }
      const segEnd = nl === -1 ? buf.length : nl
      const segLen = segEnd - offset
      if (bufferedBytes + segLen > lineLimit) {
        chunks = []
        bufferedBytes = 0
        if (nl === -1) {
          discardingOverlong = true
          return
        }
        offset = nl + 1
        enqueueLineTooLarge()
        continue
      }
      if (nl === -1) {
        if (segLen > 0) {
          chunks.push(buf.subarray(offset))
          bufferedBytes += segLen
        }
        return
      }
      const tail = buf.subarray(offset, nl)
      const fullLine = chunks.length === 0
        ? tail
        : Buffer.concat([...chunks, tail], bufferedBytes + segLen)
      chunks = []
      bufferedBytes = 0
      offset = nl + 1
      enqueueRawLine(fullLine)
    }
  }

  const onEnd = () => {
    if (closed) return
    if (discardingOverlong) {
      discardingOverlong = false
      enqueueLineTooLarge()
      return
    }
    if (bufferedBytes > 0) {
      const fullLine = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, bufferedBytes)
      chunks = []
      bufferedBytes = 0
      enqueueRawLine(fullLine)
    }
  }

  const onError = () => {
    chunks = []
    bufferedBytes = 0
  }

  input.on('data', onData)
  input.on('end', onEnd)
  input.on('error', onError)
  if (typeof input.resume === 'function') {
    try { input.resume() } catch { /* ignore */ }
  }

  return {
    close() {
      if (closed) return
      closed = true
      chunks = []
      bufferedBytes = 0
      try { input.off?.('data', onData) ?? input.removeListener?.('data', onData) } catch { /* ignore */ }
      try { input.off?.('end', onEnd) ?? input.removeListener?.('end', onEnd) } catch { /* ignore */ }
      try { input.off?.('error', onError) ?? input.removeListener?.('error', onError) } catch { /* ignore */ }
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
        const errPayload = {
          jsonrpc: '2.0',
          id: null,
          error: { code: check.status, message: check.message, data: { code: check.code } },
        }
        if (check.status === 413) {
          sendPayloadTooLargeSafely(req, res, errPayload, maxBodyBytes)
          return
        }
        sendJson(res, check.status, errPayload, check.status === 405 ? { Allow: 'POST' } : {})
        return
      }
      let body
      try {
        body = await readBoundedJsonBody(req, maxBodyBytes)
      } catch (err) {
        const status = err?.status ?? 400
        const errPayload = {
          jsonrpc: '2.0',
          id: null,
          error: { code: status === 413 ? -32000 : -32700, message: String(err?.message ?? 'Invalid body'), data: { code: err?.code ?? 'INVALID_BODY' } },
        }
        if (status === 413) {
          sendPayloadTooLargeSafely(req, res, errPayload, maxBodyBytes)
          return
        }
        sendJson(res, status, errPayload)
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
