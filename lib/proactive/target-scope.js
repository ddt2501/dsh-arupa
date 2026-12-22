/**
 * 主动搭讪投递范围（targetScope）分类与匹配 —— 纯函数、零副作用。
 *
 * 目的：默认排除群聊与 Peer 接力会话（避免把 1v1 私密搭讪或后台指令发进真人群聊），
 * 并把选择权通过 `proactive.targetScope`（volatile）交给用户：
 *   - `'no-group'`（默认）：排除群聊，允许 IM 私聊与桌面/Web 端；
 *   - `'dm-only'`：仅外部 IM 私聊；
 *   - `'desktop-only'`：仅桌面 / Web 端（并禁用飞书直发旁路）；
 *   - `'all'`：全部顶层会话（含群聊；但后台 notice 仍强制跳过群聊）。
 *
 * 运行期群聊线索使用 WeakSet 记录，绝不向可能冻结的 agent 对象写入属性。
 */

export const PROACTIVE_TARGET_SCOPES = Object.freeze(['no-group', 'dm-only', 'desktop-only', 'all'])
export const DEFAULT_PROACTIVE_TARGET_SCOPE = 'no-group'

const VALID_SCOPES = new Set(PROACTIVE_TARGET_SCOPES)
const GROUP_TEXT_RE = /^(?:\[群聊消息|【群聊)/

/** @type {WeakSet<object>} */
let groupHintAgents = new WeakSet()

/**
 * 归一化 targetScope 配置值（非法值一律回落安全默认 `'no-group'`）。
 *
 * @param {unknown} raw
 * @returns {'no-group'|'dm-only'|'desktop-only'|'all'}
 */
export function normalizeTargetScope(raw) {
  return typeof raw === 'string' && VALID_SCOPES.has(raw) ? raw : DEFAULT_PROACTIVE_TARGET_SCOPE
}

function messageTextBlocks(message) {
  const content = message?.content
  if (typeof content === 'string') return [content]
  if (!Array.isArray(content)) return []
  const parts = []
  for (const block of content) {
    if (typeof block === 'string') parts.push(block)
    else if (block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts
}

function isLikelyImAgent(agent, message) {
  let header = null
  try { header = agent?.session?.header ?? agent?.session?.meta ?? null } catch { header = null }
  let rawId = ''
  try { rawId = String(agent?.session?.id ?? header?.id ?? agent?.sessionId ?? agent?.id ?? '') } catch { rawId = '' }
  const preset = String(header?.agentPreset ?? agent?.agentPreset ?? '').trim().toLowerCase()
  const origin = String(header?.origin ?? '').trim().toLowerCase()
  const sourceKind = String(message?.source?.kind ?? '').trim().toLowerCase()
  return (
    rawId.startsWith('dsh-im-session-') ||
    preset.startsWith('im-') ||
    origin === 'im' ||
    origin === 'feishu' ||
    sourceKind === 'im' ||
    sourceKind === 'feishu'
  )
}

/**
 * 从 `agent/pre-step` 的 user 消息中观测群聊线索并登记到 WeakSet。
 * 仅对明确携带 `chatType/isGroup` 标记或处于 IM 会话上下文中的消息匹配文本前缀，避免桌面引用群日志误毒化。
 *
 * @param {object} agent
 * @param {Array<object>} messages
 */
export function observeAgentSessionSignals(agent, messages) {
  if (!agent || typeof agent !== 'object' || !Array.isArray(messages)) return
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue
    const chatType = String(m?.source?.chatType ?? m?.source?.chat_type ?? '').trim().toLowerCase()
    if (chatType === 'group' || m?.source?.isGroup === true) {
      groupHintAgents.add(agent)
      return
    }
    if (!isLikelyImAgent(agent, m)) continue
    for (const blockText of messageTextBlocks(m)) {
      const trimmed = blockText.trimStart()
      if (trimmed && GROUP_TEXT_RE.test(trimmed)) {
        groupHintAgents.add(agent)
        return
      }
    }
  }
}

/**
 * 查询某 agent 是否曾在运行期被观测到群聊消息线索。
 *
 * @param {object} agent
 * @returns {boolean}
 */
export function hasObservedGroupHint(agent) {
  return Boolean(agent && typeof agent === 'object' && groupHintAgents.has(agent))
}

/**
 * 清空运行期观测缓存（热重载 / 测试复位用）。
 */
export function resetObservedSessionSignals() {
  groupHintAgents = new WeakSet()
}

/**
 * 将顶层会话分类为 `'group'`、`'dm'` 或 `'desktop'`。
 *
 * @param {object} agent
 * @param {object} [opts]
 * @param {string|null} [opts.sessionId]
 * @param {string|null} [opts.title]
 * @param {{chatId?:string|null, chatType?:string|null, chat_type?:string|null, isGroup?:boolean}|null} [opts.feishuChat]
 * @returns {'group'|'dm'|'desktop'}
 */
export function classifyAgentSession(agent, opts = {}) {
  let header = null
  try { header = agent?.session?.header ?? agent?.session?.meta ?? null } catch { header = null }
  let rawSessionId = opts?.sessionId
  if (rawSessionId == null) {
    try {
      rawSessionId = agent?.session?.id ?? header?.id ?? agent?.sessionId ?? agent?.id ?? ''
    } catch { rawSessionId = '' }
  }
  const sessionId = typeof rawSessionId === 'string' ? rawSessionId : ''
  const preset = String(header?.agentPreset ?? agent?.agentPreset ?? '').trim().toLowerCase()
  const origin = String(header?.origin ?? '').trim().toLowerCase()
  const rawTitle = opts?.title ? opts.title : (header?.title ?? '')
  const title = String(rawTitle ?? '').trim()
  const feishuChat = opts?.feishuChat && typeof opts.feishuChat === 'object' ? opts.feishuChat : null
  const headerChatType = String(header?.chatType ?? header?.chat_type ?? '').trim().toLowerCase()
  const feishuChatType = String(feishuChat?.chatType ?? feishuChat?.chat_type ?? '').trim().toLowerCase()

  const isIm =
    sessionId.startsWith('dsh-im-session-') ||
    preset.startsWith('im-') ||
    origin === 'im' ||
    origin === 'feishu' ||
    Boolean(feishuChat?.chatId)

  const isGroup =
    preset === 'im-group' ||
    preset === 'im-peer' ||
    preset.startsWith('im-group-') ||
    preset.startsWith('im-peer-') ||
    headerChatType === 'group' ||
    feishuChatType === 'group' ||
    feishuChat?.isGroup === true ||
    GROUP_TEXT_RE.test(title) ||
    hasObservedGroupHint(agent)

  if (isGroup) return 'group'
  return isIm ? 'dm' : 'desktop'
}

/**
 * 判断会话类型是否允许在指定 `targetScope` 下接收主动搭讪。
 *
 * @param {'group'|'dm'|'desktop'} kind
 * @param {unknown} scope
 * @returns {boolean}
 */
export function matchesTargetScope(kind, scope) {
  const s = normalizeTargetScope(scope)
  if (s === 'all') return true
  if (s === 'no-group') return kind !== 'group'
  if (s === 'dm-only') return kind === 'dm'
  if (s === 'desktop-only') return kind === 'desktop'
  return false
}
