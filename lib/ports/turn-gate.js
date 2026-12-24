/**
 * Core Port · TurnGatePort（Fail-Closed 回合权限闸门）。
 *
 * 角色枚举：
 *   - `owner`    ：已验证的人类主人回合（唯一允许写入记忆与触发 Tier 1 坍缩随笔）
 *   - `readonly` ：只读回合（自动化任务 / 预览 / 未知来源 fail-closed 降级）
 *   - `peer_bot` ：协作 Bot 回合（读写均拦截）
 *   - `handoff`  ：跨会话/跨端交接回合（读写均拦截）
 *
 * 安全不变量：
 *   - 缺省 / 缺失 / 抛错 / 未知角色一律 fail-closed 判为 `readonly`（且标记 `valid: false`）；
 *   - `assertOwnerTurn` 仅放行 `valid === true && role === 'owner'`；
 *   - `assertMemoryReadAllowed` 仅放行 `valid === true && (role === 'owner' || role === 'readonly')`。
 */

export const TURN_GATE_ROLES = Object.freeze(['owner', 'peer_bot', 'handoff', 'readonly'])
export const PERMISSION_DENIED_CODE = 'PERMISSION_DENIED'

const ROLE_SET = new Set(TURN_GATE_ROLES)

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

/** 创建静态 TurnGatePort（常用于测试或显式受限通道） */
export function createStaticTurnGate({ role = 'readonly', source = 'static' } = {}) {
  const safeRole = normalizeTurnRole(role)
  const safeSource = typeof source === 'string' && source.trim() ? source.trim() : 'static'
  return {
    getContext: () => ({ role: safeRole, source: safeSource }),
  }
}

/** 创建动态 TurnGatePort（包 try/catch，异常/非对象一律 fail-closed 为 `'readonly'`） */
export function createTurnGate(getContextFn) {
  if (typeof getContextFn !== 'function') {
    return createStaticTurnGate({ role: 'readonly', source: 'fail-closed' })
  }
  return {
    getContext() {
      try {
        const ctx = getContextFn()
        if (!ctx || typeof ctx !== 'object') {
          return { role: 'readonly', source: 'fail-closed' }
        }
        return {
          role: normalizeTurnRole(ctx.role),
          source: typeof ctx.source === 'string' && ctx.source.trim() ? ctx.source.trim() : 'unknown',
        }
      } catch {
        return { role: 'readonly', source: 'fail-closed' }
      }
    },
  }
}

/** 解析并校验 TurnGatePort 上下文（区分合法 gate 与缺失/抛错 gate） */
export function resolveTurnContext(turnGate) {
  if (!turnGate || typeof turnGate.getContext !== 'function') {
    return { valid: false, role: 'readonly', source: 'missing-gate' }
  }
  try {
    const ctx = turnGate.getContext()
    if (!ctx || typeof ctx !== 'object') {
      return { valid: false, role: 'readonly', source: 'invalid-context' }
    }
    if (typeof ctx.role !== 'string' || !ROLE_SET.has(ctx.role)) {
      return { valid: false, role: 'readonly', source: 'invalid-role' }
    }
    const source = typeof ctx.source === 'string' && ctx.source.trim() ? ctx.source.trim() : 'unknown'
    return { valid: true, role: ctx.role, source }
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

/** 记忆读取权限断言（允许 owner 与 readonly，拒绝 peer_bot / handoff / 缺失或损坏 gate） */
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
 * 缺省/模糊上下文一律降级 `'readonly'`；只有明确的人类主人回合才会解析为 `'owner'`。
 */
export function createDshTurnGate(getCtx) {
  if (typeof getCtx !== 'function') {
    return createStaticTurnGate({ role: 'readonly', source: 'fail-closed' })
  }
  return {
    getContext() {
      try {
        const raw = getCtx()
        if (!raw || typeof raw !== 'object') {
          return { role: 'readonly', source: 'fail-closed' }
        }
        const sourceKind = typeof raw.sourceKind === 'string' ? raw.sourceKind.trim().toLowerCase() : ''
        const explicitRole = typeof raw.role === 'string' ? raw.role.trim().toLowerCase() : ''
        const source = typeof raw.source === 'string' && raw.source.trim()
          ? raw.source.trim()
          : (sourceKind || 'dsh')

        if (explicitRole === 'peer_bot' || sourceKind === 'peer_bot') {
          return { role: 'peer_bot', source }
        }
        if (explicitRole === 'handoff' || sourceKind === 'handoff') {
          return { role: 'handoff', source }
        }
        if (Boolean(raw.isPhaseAgent) || explicitRole === 'readonly') {
          return { role: 'readonly', source }
        }
        if (sourceKind && sourceKind !== 'user') {
          return { role: 'readonly', source }
        }
        if (explicitRole && explicitRole !== 'owner') {
          return { role: 'readonly', source: 'unknown-role' }
        }
        if ((explicitRole === '' || explicitRole === 'owner') && sourceKind === 'user') {
          return { role: 'owner', source }
        }
        if (explicitRole === 'owner' && !sourceKind) {
          return { role: 'owner', source }
        }
        return { role: 'readonly', source: 'unverified-dsh' }
      } catch {
        return { role: 'readonly', source: 'fail-closed' }
      }
    },
  }
}
