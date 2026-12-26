/**
 * Core Port · ToolRegistryPort（DSH 适配器 + 纯内存实现）。
 *
 * 将纯工具规格 `{ name, description, inputSchema, output?, handler }`（兼容旧 `{ parameters, output?, execute }`）
 * 桥接到 DSH `scope.tools.register`（完整透传 `output: { schema, render }`）
 * 或纯内存注册表（供单测与后续 `@arupa/mcp` 复用）。
 */

import { log } from '../log.js'

const SAFE_TOOL_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/

function normalizeToolSpec(toolSpec) {
  if (!toolSpec || typeof toolSpec !== 'object') {
    return { ok: false, reason: 'invalid-spec' }
  }
  const name = typeof toolSpec.name === 'string' ? toolSpec.name.trim() : ''
  if (!SAFE_TOOL_NAME_RE.test(name)) {
    return { ok: false, reason: 'invalid-tool-name' }
  }
  const handler = typeof toolSpec.handler === 'function'
    ? toolSpec.handler
    : (typeof toolSpec.execute === 'function' ? toolSpec.execute : null)
  if (!handler) {
    return { ok: false, reason: 'missing-handler' }
  }
  const description = typeof toolSpec.description === 'string' ? toolSpec.description : ''
  const hasInputSchema = Object.prototype.hasOwnProperty.call(toolSpec, 'inputSchema') && toolSpec.inputSchema !== undefined
  const hasParameters = Object.prototype.hasOwnProperty.call(toolSpec, 'parameters') && toolSpec.parameters !== undefined
  const rawSchema = hasInputSchema
    ? toolSpec.inputSchema
    : (hasParameters ? toolSpec.parameters : { type: 'object', properties: {} })
  if (!rawSchema || typeof rawSchema !== 'object' || Array.isArray(rawSchema)) {
    return { ok: false, reason: 'invalid-schema' }
  }
  const hasOutput = Object.prototype.hasOwnProperty.call(toolSpec, 'output') && toolSpec.output !== undefined
  if (hasOutput && (!toolSpec.output || typeof toolSpec.output !== 'object' || Array.isArray(toolSpec.output))) {
    return { ok: false, reason: 'invalid-output' }
  }
  const output = hasOutput ? toolSpec.output : undefined
  return { ok: true, spec: { name, description, inputSchema: rawSchema, ...(output ? { output } : {}), handler } }
}

/** 创建 DSH ToolRegistryPort 适配器（单工具异常隔离，完整透传 `output: { schema, render }`） */
export function createDshToolRegistryPort(scope, opts = {}) {
  const logPath = opts.logPath ?? null

  return {
    register(toolSpec) {
      const parsed = normalizeToolSpec(toolSpec)
      if (!parsed.ok) {
        return { registered: false, reason: parsed.reason }
      }
      if (!scope?.tools || typeof scope.tools.register !== 'function') {
        return { registered: false, reason: 'registry-unavailable' }
      }
      const { name, description, inputSchema, output, handler } = parsed.spec
      try {
        const dshDef = {
          name,
          description,
          parameters: inputSchema,
          ...(output ? { output } : {}),
          execute: handler,
        }
        const dispose = scope.tools.register(dshDef)
        return {
          registered: true,
          dispose: typeof dispose === 'function' ? dispose : undefined,
        }
      } catch (err) {
        const msg = String(err?.message ?? err)
        if (logPath) {
          try { log(logPath, 'error', { where: 'tool-registry-register', name, message: msg }) } catch { /* ignore */ }
        }
        return { registered: false, reason: msg, logged: Boolean(logPath) }
      }
    },
  }
}

function cloneEntry(entry, includeHandler = false) {
  if (!entry) return null
  return {
    name: entry.name,
    description: entry.description,
    inputSchema: entry.inputSchema,
    ...(entry.output ? { output: { ...entry.output } } : {}),
    ...(includeHandler ? { handler: entry.handler } : {}),
  }
}

/** 创建纯内存 ToolRegistryPort（供单测与 `@arupa/mcp` 共享注册器使用） */
export function createMemoryToolRegistry() {
  const tools = new Map()

  return {
    register(toolSpec) {
      const parsed = normalizeToolSpec(toolSpec)
      if (!parsed.ok) {
        return { registered: false, reason: parsed.reason }
      }
      const spec = parsed.spec
      tools.set(spec.name, spec)
      return {
        registered: true,
        dispose: () => {
          if (tools.get(spec.name) === spec) tools.delete(spec.name)
        },
      }
    },
    list() {
      return [...tools.values()].map((e) => cloneEntry(e, false))
    },
    get(name) {
      return cloneEntry(tools.get(name) ?? null, true)
    },
    has(name) {
      return tools.has(name)
    },
    async invoke(name, args, ctx) {
      const entry = tools.get(name)
      if (!entry) {
        const err = new Error(`Tool not found: ${String(name)}`)
        err.code = 'TOOL_NOT_FOUND'
        throw err
      }
      return entry.handler(args, ctx)
    },
  }
}
