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
 * 将顶层会话分类为 `'group'`、`'dm'`、`'im-unknown'` 或 `'desktop'`。
 *
 * 关键不变量：绝不根据 `agentPreset === 'im-group'` 推断群聊——
 * 真实 DSH 网关对 dm/group 共用 channel 单一 `agentPreset`，权威依据是
 * `dsh-im-connect/sessions.json` 的 `kind`（`opts.imBinding`）。
 * 无法确认类型的新/孤立 IM 会话一律归为 `'im-unknown'`（默认 `no-group` fail-closed 拦截）。
 *
 * @param {object} agent
 * @param {object} [opts]
 * @param {string|null} [opts.sessionId]
 * @param {string|null} [opts.title]
 * @param {{chatId?:string|null, chatType?:string|null, chat_type?:string|null, threadKind?:string|null, isGroup?:boolean, isDm?:boolean}|null} [opts.feishuChat]
 * @param {{kind?:string|null, isPeer?:boolean, chatId?:string|null}|null} [opts.imBinding]
 * @returns {'group'|'dm'|'im-unknown'|'desktop'}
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
  const role = String(header?.role ?? '').trim().toLowerCase()
  const rawTitle = opts?.title ? opts.title : (header?.title ?? '')
  const title = String(rawTitle ?? '').trim()
  const feishuChat = opts?.feishuChat && typeof opts.feishuChat === 'object' ? opts.feishuChat : null
  const imBinding = opts?.imBinding && typeof opts.imBinding === 'object' ? opts.imBinding : null
  const headerChatType = String(header?.chatType ?? header?.chat_type ?? '').trim().toLowerCase()
  const feishuChatType = String(feishuChat?.chatType ?? feishuChat?.chat_type ?? '').trim().toLowerCase()
  const rawBindingKind = String(imBinding?.kind ?? '').trim().toLowerCase()
  const imBindingKind = (rawBindingKind === 'dm' || rawBindingKind === 'p2p' || rawBindingKind === 'private')
    ? 'dm'
    : (rawBindingKind === 'group' ? 'group' : null)

  let feishuChatKind = null
  if (feishuChat?.threadKind === 'group' || feishuChat?.isGroup === true || feishuChatType === 'group') {
    feishuChatKind = 'group'
  } else if (
    feishuChat?.threadKind === 'dm' ||
    feishuChat?.isDm === true ||
    feishuChatType === 'dm' ||
    feishuChatType === 'p2p' ||
    feishuChatType === 'private'
  ) {
    feishuChatKind = 'dm'
  }

  // 1) Peer 接力会话永远按群聊边界隔离
  if (preset === 'im-peer' || preset.startsWith('im-peer-') || imBinding?.isPeer === true || role === 'peer') {
    return 'group'
  }
  // 2) 单调 fail-closed：任何显式/权威/运行期群聊信号一律优先判为 'group'
  if (
    imBindingKind === 'group' ||
    headerChatType === 'group' ||
    feishuChatKind === 'group' ||
    GROUP_TEXT_RE.test(title) ||
    hasObservedGroupHint(agent)
  ) {
    return 'group'
  }
  // 3) 网关 dsh-im-connect/sessions.json 权威 dm（dm 与 group 共用 agentPreset: 'im-group'）
  if (imBindingKind === 'dm') return 'dm'
  // 4) 显式 header / Feishu dm chatType
  if (headerChatType === 'dm' || headerChatType === 'p2p' || headerChatType === 'private' || feishuChatKind === 'dm') {
    return 'dm'
  }
  // 5) 显式 DM 专属 preset
  if (preset === 'im-dm' || preset === 'im-p2p' || preset === 'im-private' || preset.startsWith('im-dm-')) {
    return 'dm'
  }
  // 6) 未能确认类型的 IM 会话：fail-closed 归为 'im-unknown'
  const isIm =
    sessionId.startsWith('dsh-im-session-') ||
    preset.startsWith('im-') ||
    origin === 'im' ||
    origin === 'feishu' ||
    Boolean(feishuChat?.chatId) ||
    Boolean(imBinding)
  if (isIm) return 'im-unknown'
  // 7) 其余为桌面/Web 会话
  return 'desktop'
}

/**
 * 判断会话类型是否允许在指定 `targetScope` 下接收主动搭讪。
 *
 * @param {'group'|'dm'|'im-unknown'|'desktop'} kind
 * @param {unknown} scope
 * @returns {boolean}
 */
export function matchesTargetScope(kind, scope) {
  const s = normalizeTargetScope(scope)
  if (s === 'all') return true
  if (s === 'no-group') return kind === 'desktop' || kind === 'dm'
  if (s === 'dm-only') return kind === 'dm'
  if (s === 'desktop-only') return kind === 'desktop'
  return false
}
