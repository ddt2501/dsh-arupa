/**
 * 主动搭讪群聊/私聊边界（pure open-source）—— 零副作用、零私有协议耦合。
 *
 * 设计原则：
 *   - 只区分「群聊 / 私聊」以及用户自定义的通用排除规则（会话 ID/前缀、agentPreset、标题关键词）；
 *   - 绝不硬编码任何私有接力/桥接协议标记（不假设特定渠道插件、不控制宿主机/IM 渠道选择）；
 *   - 运行期标准群聊信号（`source.chatType === 'group'` / `source.isGroup === true`）
 *     使用 WeakSet 记录，绝不向可能冻结的 agent 对象写入属性。
 */

const MAX_EXCLUDE_PATTERNS = 64

/** @type {WeakSet<object>} */
let observedGroupAgents = new WeakSet()

/**
 * 从 `agent/pre-step` 的 user 消息中观测标准群聊标记（仅认通用字段）。
 *
 * @param {object} agent
 * @param {Array<object>} messages
 */
export function observeStandardGroupSignals(agent, messages) {
  if (!agent || typeof agent !== 'object' || !Array.isArray(messages)) return
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue
    const t1 = String(m?.source?.chatType ?? '').trim().toLowerCase()
    const t2 = String(m?.source?.chat_type ?? '').trim().toLowerCase()
    if (t1 === 'group' || t2 === 'group' || m?.source?.isGroup === true) {
      observedGroupAgents.add(agent)
      return
    }
  }
}

/**
 * 查询某 agent 是否曾在运行期观测到标准群聊标记。
 *
 * @param {object} agent
 * @returns {boolean}
 */
export function hasObservedGroupSignal(agent) {
  return Boolean(agent && typeof agent === 'object' && observedGroupAgents.has(agent))
}

/**
 * 清空运行期观测缓存（热重载 / 测试复位用）。
 */
export function resetObservedGroupSignals() {
  observedGroupAgents = new WeakSet()
}

/**
 * 归一化排除规则列表（去空白、去重、转小写、有界截断至 64 条）。
 *
 * @param {unknown} raw
 * @returns {string[]}
 */
export function normalizeExcludePatterns(raw) {
  const list = Array.isArray(raw)
    ? raw
    : (typeof raw === 'string' ? raw.split(/\r?\n/) : [])
  const out = []
  const seen = new Set()
  for (const item of list) {
    if (typeof item !== 'string') continue
    const norm = item.trim().toLowerCase()
    if (!norm || seen.has(norm)) continue
    seen.add(norm)
    out.push(norm)
    if (out.length >= MAX_EXCLUDE_PATTERNS) break
  }
  return out
}

function readAgentIdentity(agent, opts = {}) {
  let header = null
  try { header = agent?.session?.header ?? agent?.session?.meta ?? null } catch { header = null }
  let rawSessionId = opts?.sessionId
  if (rawSessionId == null) {
    try {
      rawSessionId = agent?.session?.id ?? header?.id ?? agent?.sessionId ?? agent?.id ?? ''
    } catch { rawSessionId = '' }
  }
  const sessionId = typeof rawSessionId === 'string' ? rawSessionId.trim().toLowerCase() : ''
  const preset = String(header?.agentPreset ?? agent?.agentPreset ?? '').trim().toLowerCase()
  const rawTitle = opts?.title ? opts.title : (header?.title ?? '')
  const title = String(rawTitle ?? '').trim().toLowerCase()
  return { header, sessionId, preset, title }
}

/**
 * 检查会话是否命中用户配置的通用排除规则。
 *
 * @param {object} agent
 * @param {object} [opts]
 * @param {string[]} [patterns]
 * @returns {{ matched: boolean, rule: string|null }}
 */
export function matchesExcludeRule(agent, opts = {}, patterns = []) {
  const list = normalizeExcludePatterns(patterns)
  if (!list.length) return { matched: false, rule: null }
  const { sessionId, preset, title } = readAgentIdentity(agent, opts)
  for (const rule of list) {
    if (
      (sessionId && (sessionId === rule || sessionId.startsWith(rule))) ||
      (preset && preset === rule) ||
      (title && title.includes(rule))
    ) {
      return { matched: true, rule }
    }
  }
  return { matched: false, rule: null }
}

/**
 * 判断会话是否为群聊（仅认标准字段、可选外部绑定 kind 与运行期标准标记）。
 *
 * @param {object} agent
 * @param {object} [opts]
 * @param {string|null} [opts.sessionId]
 * @param {string|null} [opts.title]
 * @param {{isGroup?:boolean, chatType?:string|null, chat_type?:string|null}|null} [opts.feishuChat]
 * @param {{kind?:string|null}|null} [opts.imBinding]
 * @returns {boolean}
 */
export function isGroupChatSession(agent, opts = {}) {
  const { header } = readAgentIdentity(agent, opts)
  const h1 = String(header?.chatType ?? '').trim().toLowerCase()
  const h2 = String(header?.chat_type ?? '').trim().toLowerCase()
  const headerIsGroup = header?.isGroup === true || h1 === 'group' || h2 === 'group'
  const f1 = String(opts?.feishuChat?.chatType ?? '').trim().toLowerCase()
  const f2 = String(opts?.feishuChat?.chat_type ?? '').trim().toLowerCase()
  const feishuIsGroup = opts?.feishuChat?.isGroup === true || f1 === 'group' || f2 === 'group'
  const bindingIsGroup = String(opts?.imBinding?.kind ?? '').trim().toLowerCase() === 'group'
  return Boolean(headerIsGroup || feishuIsGroup || bindingIsGroup || hasObservedGroupSignal(agent))
}

/**
 * 综合评估当前会话是否允许触发主动搭讪。
 *
 * @param {object} agent
 * @param {object} [opts]
 * @param {boolean} [opts.allowGroupChat]
 * @param {string[]|string} [opts.excludeSessions]
 * @returns {{ allowed: boolean, reason: null|'session-excluded'|'group-chat-blocked', isGroup: boolean }}
 */
export function evaluateProactiveBoundary(agent, opts = {}) {
  const allowGroupChat = opts?.allowGroupChat === true
  const isGroup = isGroupChatSession(agent, opts)
  const excluded = matchesExcludeRule(agent, opts, opts?.excludeSessions)
  if (excluded.matched) {
    return { allowed: false, reason: 'session-excluded', isGroup }
  }
  if (isGroup && !allowGroupChat) {
    return { allowed: false, reason: 'group-chat-blocked', isGroup: true }
  }
  return { allowed: true, reason: null, isGroup }
}
