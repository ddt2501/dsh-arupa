/**
 * V2.2 稀有私下筹备系统指令与专用记录工具（V3.0 A1a/A1b：独立纯模块，零依赖 gather/stash）。
 * 严禁包含 ψ、打分、阈值或“执念”内部工程术语，只给客观线索与分寸。
 */

export const PREP_CLUE_TOOL = 'prep_clue'
export const PREP_CLUE_MAX_LEN = 120

/**
 * 清洗单行客观线索（去控制字符/方括号标签，限长）。
 * @param {unknown} raw
 * @param {number} [maxLen=120]
 * @returns {string}
 */
export function sanitizeObsessionClue(raw, maxLen = PREP_CLUE_MAX_LEN) {
  return String(raw ?? '')
    .replace(/[\r\n\t\[\]【】<>「」]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

/**
 * @param {object} [opts]
 * @param {string} [opts.anchorCue='']
 * @param {string} [opts.guidance='']
 * @returns {string}
 */
export function buildObsessionPrepInstruction({ anchorCue = '', guidance = '' } = {}) {
  const cue = sanitizeObsessionClue(anchorCue, 80)
  const lines = [
    '【系统指令 · 后台线索整理】这条不是用户在说话，是插件给你的后台任务；不要向用户回应它、不要提到它。',
    '',
    cue
      ? `围绕这个你一直惦记的客观线索，默默做一次简短准备：「${cue}」。`
      : '围绕你最近留意到的一条关系向线索，默默做一次简短准备。',
    '1. 如需补一点客观资料，用 `web_search` 搜**一次**即可（不要多轮）。',
    '2. 整理成一句具体的客观线索（≤120 字，不写情绪词、不汇报工作）。',
    `3. 调 \`${PREP_CLUE_TOOL}({ clue, source: "prep:clue" })\` 记录。`,
    '   —— 拒收也算完成，不要重试。',
    '',
    '做完这一步就结束。不要给用户发消息，不要解释。',
  ]
  if (guidance) {
    lines.push('', '【分寸】' + guidance)
  }
  return lines.join('\n')
}

/**
 * 挂载 V2.2 专用 `prep_clue` 工具（仅 active 模式按需挂载；不触碰事实记忆库）。
 *
 * @param {object} toolsService
 * @param {object} [opts]
 * @param {(note: { text: string, source: string, countAttempt: boolean, nowMs: number }) => any} [opts.onNote]
 * @returns {boolean} 是否成功注册
 */
export function mountPrepClueTool(toolsService, opts = {}) {
  if (!toolsService || typeof toolsService.register !== 'function') return false
  const onNote = typeof opts.onNote === 'function' ? opts.onNote : null
  if (!onNote) return false
  try {
    toolsService.register({
      name: PREP_CLUE_TOOL,
      description: '后台线索整理专用：记下一条简短客观线索（≤120 字，不含情绪词）。不写入事实记忆库。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['clue'],
        properties: {
          clue: { type: 'string', description: '简短客观线索（≤120 字，不含情绪词）。' },
          source: { type: 'string', enum: ['prep:clue'], description: '来源标记，固定为 prep:clue。' },
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['ok', 'reason'],
          properties: {
            ok: { type: 'boolean' },
            reason: { type: 'string' },
          },
        },
        render: (_args, value) => [{ type: 'text', text: value.ok ? '已记录客观线索。' : `未记录（${value.reason}）。` }],
      },
      async execute(args) {
        if (!args || typeof args !== 'object') return { ok: false, reason: 'invalid-args' }
        if (args.source !== undefined && args.source !== 'prep:clue') {
          return { ok: false, reason: 'invalid-source' }
        }
        const clue = sanitizeObsessionClue(args.clue, PREP_CLUE_MAX_LEN)
        if (!clue) return { ok: false, reason: 'empty-clue' }
        try {
          const res = await onNote({
            text: clue,
            source: 'prep:clue',
            countAttempt: false,
            nowMs: Date.now(),
          })
          if (res && typeof res === 'object' && (res.appended === false || res.recorded === false)) {
            return { ok: false, reason: String(res.reason ?? 'rejected') }
          }
          return { ok: true, reason: 'recorded' }
        } catch {
          return { ok: false, reason: 'record-failed' }
        }
      },
    })
    return true
  } catch {
    return false
  }
}
