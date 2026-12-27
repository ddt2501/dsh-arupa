/**
 * Arupa 3.0 零外部依赖 JSON-RPC 2.0 MCP 协议分发器（Spec `2025-03-26`）。
 */

import { redactSensitiveIdentifiers } from '../latent/index.js'
import { PERMISSION_DENIED_CODE } from '../ports/core.js'
import { MCP_PROTOCOL_VERSION } from './security.js'

const ERR_INVALID_REQUEST = -32600
const ERR_METHOD_NOT_FOUND = -32601
const ERR_INVALID_PARAMS = -32602
const ERR_INTERNAL = -32603
const ERR_PERMISSION_DENIED = -32001
const ERR_NOT_FOUND = -32002

function okResponse(id, result) {
  return { jsonrpc: '2.0', id, result }
}

function errorResponse(id, code, message, data) {
  const err = { code, message: String(message ?? 'Error') }
  if (data !== undefined) err.data = data
  return { jsonrpc: '2.0', id: id ?? null, error: err }
}

function isValidRequestId(id) {
  return id === null || typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id))
}

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v))
}

export function createJsonRpcDispatcher(core) {
  return async function dispatch(message) {
    if (!isPlainObject(message) || message.jsonrpc !== '2.0') {
      return errorResponse(null, ERR_INVALID_REQUEST, 'Invalid JSON-RPC 2.0 request')
    }
    const isNotification = !Object.prototype.hasOwnProperty.call(message, 'id')
    const { id, method, params } = message
    if (!isNotification && !isValidRequestId(id)) {
      return errorResponse(null, ERR_INVALID_REQUEST, 'Invalid JSON-RPC 2.0 request id')
    }
    if (typeof method !== 'string' || !method) {
      return errorResponse(isNotification ? null : id, ERR_INVALID_REQUEST, 'Missing method')
    }
    if (params !== undefined && !isPlainObject(params)) {
      return isNotification ? null : errorResponse(id, ERR_INVALID_PARAMS, 'params must be an object')
    }
    if (isNotification) {
      return null
    }
    try {
      if (method === 'initialize') {
        return okResponse(id, {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: {
            name: 'arupa-mcp',
            version: core.version ?? '3.0.0-dev',
          },
        })
      }
      if (method === 'ping') {
        return okResponse(id, {})
      }
      if (method === 'tools/list') {
        return okResponse(id, { tools: core.tools })
      }
      if (method === 'tools/call') {
        const name = params?.name
        if (typeof name !== 'string' || !name.trim()) {
          return errorResponse(id, ERR_INVALID_PARAMS, 'tools/call requires string params.name')
        }
        if (params?.arguments !== undefined && !isPlainObject(params.arguments)) {
          return errorResponse(id, ERR_INVALID_PARAMS, 'tools/call arguments must be an object')
        }
        const result = await core.callTool(name.trim(), params?.arguments ?? {})
        return okResponse(id, result)
      }
      if (method === 'resources/list') {
        return okResponse(id, { resources: core.resources })
      }
      if (method === 'resources/read') {
        const uri = params?.uri
        if (typeof uri !== 'string' || !uri.trim()) {
          return errorResponse(id, ERR_INVALID_PARAMS, 'resources/read requires string params.uri')
        }
        const result = await core.readResource(uri.trim())
        return okResponse(id, result)
      }
      if (method === 'prompts/list') {
        return okResponse(id, { prompts: core.prompts })
      }
      if (method === 'prompts/get') {
        const name = params?.name
        if (typeof name !== 'string' || !name.trim()) {
          return errorResponse(id, ERR_INVALID_PARAMS, 'prompts/get requires string params.name')
        }
        if (params?.arguments !== undefined && !isPlainObject(params.arguments)) {
          return errorResponse(id, ERR_INVALID_PARAMS, 'prompts/get arguments must be an object')
        }
        const result = core.getPrompt(name.trim(), params?.arguments ?? {})
        return okResponse(id, result)
      }
      return errorResponse(id, ERR_METHOD_NOT_FOUND, `Method not found: ${redactSensitiveIdentifiers(method).slice(0, 64)}`)
    } catch (err) {
      if (err?.code === PERMISSION_DENIED_CODE) {
        return errorResponse(id, ERR_PERMISSION_DENIED, redactSensitiveIdentifiers(String(err.message ?? 'Permission denied')), { code: PERMISSION_DENIED_CODE })
      }
      if (err?.code === 'RESOURCE_NOT_FOUND' || err?.code === 'PROMPT_NOT_FOUND') {
        return errorResponse(id, ERR_NOT_FOUND, redactSensitiveIdentifiers(String(err.message ?? 'Not found')), { code: err.code })
      }
      if (err?.code === 'SYMLINK_REJECTED' || err?.code === 'PATH_ESCAPE') {
        return errorResponse(id, ERR_INTERNAL, 'Resource access rejected by containment policy', { code: err.code })
      }
      // Never leak raw host paths, SQLite internals, or API secrets
      return errorResponse(id, ERR_INTERNAL, 'Internal error', { code: 'INTERNAL_ERROR' })
    }
  }
}
