/**
 * Core Port · TurnGatePort（Fail-Closed 回合权限闸门）。
 *
 * 角色枚举：
 *   - `owner`    ：已验证的人类主人回合（唯一允许写入记忆与触发 Tier 1 坍缩随笔）
 *   - `readonly` ：只读回合（显式只读 / 自动化任务 / 已知宿主合成源）
 *   - `peer_bot` ：协作 Bot 回合（读写均拦截）
 *   - `handoff`  ：跨会话/跨端交接回合（读写均拦截）
 *
 * 安全不变量：
 *   - 缺省 / 缺失 / 抛错 / 未知角色 / 未知来源一律 fail-closed 判为 `{ valid: false, role: 'readonly' }`；
 *   - `assertOwnerTurn` 仅放行 `valid === true && role === 'owner'`；
 *   - `assertMemoryReadAllowed` 仅放行 `valid === true && (role === 'owner' || role === 'readonly')`。
 */

export const TURN_GATE_ROLES = Object.freeze(['owner', 'peer_bot', 'handoff', 'readonly'])
export const PERMISSION_DENIED_CODE = 'PERMISSION_DENIED'

const ROLE_SET = new Set(TURN_GATE_ROLES)
const KNOWN_DSH_READONLY_SOURCES = new Set([
  'schedule',
  'manas-proactive',
  'manas-gather',
  'system',
  'time-context',
  'runtime-context',
])

export class TurnGateError extends Error {
  constructor(message, { role = 'readonly', reason = 'denied' } = {}) {
    super(message)
    this.name = 'TurnGateError'
    this.code = PERMISSION_DENIED_CODE
    this.role = role
    this.reason = reason
  }
}

/** 严格规范化角色，任何未知值一律 fail-closed 回落 `'readonly'` */
export function normalizeTurnRole(raw) {
  return typeof raw === 'string' && ROLE_SET.has(raw) ? raw : 'readonly'
}

/** 创建静态 TurnGatePort（非法/缺省角色保留 `valid: false`，拒绝读写） */
export function createStaticTurnGate(opts) {
  const safeOpts = opts && typeof opts === 'object' ? opts : {}
  const { role, source = 'static' } = safeOpts
  const safeSource = typeof source === 'string' && source.trim() ? source.trim() : 'static'
  if (typeof role === 'string' && ROLE_SET.has(role)) {
    return {
      getContext: () => ({ valid: true, role, source: safeSource }),
    }
  }
  return {
    getContext: () => ({ valid: false, role: 'readonly', source: 'invalid-role' }),
  }
}

/** 创建动态 TurnGatePort（包 try/catch，异常/非对象/未知角色一律保留 `valid: false`） */
export function createTurnGate(getContextFn) {
  if (typeof getContextFn !== 'function') {
    return {
      getContext: () => ({ valid: false, role: 'readonly', source: 'fail-closed' }),
    }
  }
  return {
    getContext() {
      try {
        const ctx = getContextFn()
        if (!ctx || typeof ctx !== 'object') {
          return { valid: false, role: 'readonly', source: 'fail-closed' }
        }
        const rawValid = ctx.valid
        const rawRole = ctx.role
        const rawSource = ctx.source
        const safeSource = typeof rawSource === 'string' && rawSource.trim() ? rawSource.trim() : 'unknown'
        if ((rawValid !== undefined && rawValid !== true) || typeof rawRole !== 'string' || !ROLE_SET.has(rawRole)) {
          return { valid: false, role: 'readonly', source: rawValid === false ? safeSource : 'invalid-role' }
        }
        return { valid: true, role: rawRole, source: safeSource }
      } catch {
        return { valid: false, role: 'readonly', source: 'fail-closed' }
      }
    },
  }
}

/** 解析并校验 TurnGatePort 上下文（严格拒绝 `valid !== true` 与枚举外角色） */
export function resolveTurnContext(turnGate) {
  if (!turnGate || typeof turnGate.getContext !== 'function') {
    return { valid: false, role: 'readonly', source: 'missing-gate' }
  }
  try {
    const ctx = turnGate.getContext()
    if (!ctx || typeof ctx !== 'object') {
      return { valid: false, role: 'readonly', source: 'invalid-context' }
    }
    const rawValid = ctx.valid
    const rawRole = ctx.role
    const rawSource = ctx.source
    const safeSource = typeof rawSource === 'string' && rawSource.trim() ? rawSource.trim() : 'invalid-role'
    if ((rawValid !== undefined && rawValid !== true) || typeof rawRole !== 'string' || !ROLE_SET.has(rawRole)) {
      return { valid: false, role: 'readonly', source: safeSource }
    }
    return { valid: true, role: rawRole, source: typeof rawSource === 'string' && rawSource.trim() ? rawSource.trim() : 'unknown' }
  } catch {
    return { valid: false, role: 'readonly', source: 'gate-error' }
  }
}

/** 仅允许已验证的 owner 回合 */
export function assertOwnerTurn(turnGate, action = 'operation') {
  const ctx = resolveTurnContext(turnGate)
  if (!ctx.valid) {
    throw new TurnGateError(`Permission denied for ${action}: invalid or missing turn gate`, {
      role: ctx.role,
      reason: ctx.source,
    })
  }
  if (ctx.role !== 'owner') {
    throw new TurnGateError(`Permission denied for ${action}: role '${ctx.role}' is not owner`, {
      role: ctx.role,
      reason: 'not-owner',
    })
  }
  return ctx
}

/** 记忆写入权限断言（同 owner） */
export function assertMemoryWriteAllowed(turnGate, action = 'memory_write') {
  return assertOwnerTurn(turnGate, action)
}

/** 记忆读取权限断言（允许已验证 owner 与 readonly，拒绝 peer_bot / handoff / 缺失 / 非法 / 异常 gate） */
export function assertMemoryReadAllowed(turnGate, action = 'memory_read') {
  const ctx = resolveTurnContext(turnGate)
  if (!ctx.valid) {
    throw new TurnGateError(`Permission denied for ${action}: invalid or missing turn gate`, {
      role: ctx.role,
      reason: ctx.source,
    })
  }
  if (ctx.role !== 'owner' && ctx.role !== 'readonly') {
    throw new TurnGateError(`Permission denied for ${action}: role '${ctx.role}' cannot read memory`, {
      role: ctx.role,
      reason: 'read-denied',
    })
  }
  return ctx
}

/**
 * DSH 宿主适配：将 `{ isPhaseAgent, sourceKind, role, source }` 映射为 fail-closed TurnGatePort。
 * 缺省/模糊/未知角色/未知来源一律保留 `valid: false`（读写均拦截）；
 * 已知宿主合成只读源与 phase 会话返回 `{ valid: true, role: 'readonly' }`；
 * 仅明确的人类主人回合才会解析为 `{ valid: true, role: 'owner' }`。
 */
export function createDshTurnGate(getCtx) {
  if (typeof getCtx !== 'function') {
    return {
      getContext: () => ({ valid: false, role: 'readonly', source: 'fail-closed' }),
    }
  }
  return {
    getContext() {
      try {
        const raw = getCtx()
        if (!raw || typeof raw !== 'object') {
          return { valid: false, role: 'readonly', source: 'fail-closed' }
        }
        const rawSourceKind = raw.sourceKind
        const rawRole = raw.role
        if (rawRole !== undefined && rawRole !== null) {
          if (typeof rawRole !== 'string' || !rawRole.trim()) {
            return { valid: false, role: 'readonly', source: 'invalid-role' }
          }
        }
        if (rawSourceKind !== undefined && rawSourceKind !== null) {
          if (typeof rawSourceKind !== 'string' || !rawSourceKind.trim()) {
            return { valid: false, role: 'readonly', source: 'unknown-source' }
          }
        }
        const sourceKind = typeof rawSourceKind === 'string' ? rawSourceKind.trim().toLowerCase() : ''
        const explicitRole = typeof rawRole === 'string' ? rawRole.trim().toLowerCase() : ''
        const source = typeof raw.source === 'string' && raw.source.trim()
          ? raw.source.trim()
          : (sourceKind || 'dsh')

        if (explicitRole === 'peer_bot' || sourceKind === 'peer_bot') {
          return { valid: true, role: 'peer_bot', source }
        }
        if (explicitRole === 'handoff' || sourceKind === 'handoff') {
          return { valid: true, role: 'handoff', source }
        }
        if (explicitRole && !ROLE_SET.has(explicitRole)) {
          return { valid: false, role: 'readonly', source: 'unknown-role' }
        }
        if (Boolean(raw.isPhaseAgent) || explicitRole === 'readonly') {
          return { valid: true, role: 'readonly', source }
        }
        if (sourceKind && sourceKind !== 'user') {
          if (KNOWN_DSH_READONLY_SOURCES.has(sourceKind)) {
            return { valid: true, role: 'readonly', source }
          }
          return { valid: false, role: 'readonly', source: 'unknown-source' }
        }
        if ((explicitRole === '' || explicitRole === 'owner') && sourceKind === 'user') {
          return { valid: true, role: 'owner', source }
        }
        if (explicitRole === 'owner' && !sourceKind) {
          return { valid: true, role: 'owner', source }
        }
        return { valid: false, role: 'readonly', source: 'unverified-dsh' }
      } catch {
        return { valid: false, role: 'readonly', source: 'fail-closed' }
      }
    },
  }
}
