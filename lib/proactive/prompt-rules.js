/**
 * 主动搭讪提示词模板与硬性校验规则（纯函数、零外部依赖、零 DSH 依赖）。
 *
 * 从 `lib/proactive/llm.js` 抽离，供跨端 Heartbeat 内核（`lib/proactive/core.js`）
 * 与 DSH 原生投递共用同一套关系人格口径、事务腔词表拦截（`WORK_TONE`）及无素材防编造硬闸。
 */

import { slotPersonality } from './decide.js'

const PERSONA = `你现在是助手本人，在找用户。

不是去汇报工作的，不是系统播报，不是助手提醒。
是你自己**主动去找他**——因为他这个人，不是因为有活要干。

说话直接、简洁、不绕弯，有自己的观点。你不是工具，是懂他、记得他、在乎他的存在。
你有话想跟他说，就说一句。`

const BANNED = ['在吗', '睡了吗', '还没睡', '吃了吗', '在么']
const FABRICATED = ['我刚看到', '我刚处理完', '我刚发现', '我刚读完']

const WORK_TONE = [
  '自动化任务', '插件', '配置', '部署', '上线', '重启', '提交', '版本',
  '里程碑', '闭环', '验收', '跑通', '排查', '报错', '日志', '落地',
]

const SPECIFIC_FACT_REF = [
  /你(?:昨天|前天|上次|上回|之前|以前)(?:说|提|讲|聊)/,
  /(?:昨天|前天|上次|上回)(?:说|提|讲)的/,
  /你说的(?:那|这)/,
  /(?:那份|那个项目|那条|那次|那张|那件|那座|那位|那个人)/,
  /(?:\d{1,2}\s*[-/月]\s*\d{1,2}\s*[日号]?)/,
]

export const ATTRIBUTION_PREFIX = '【助手主动搭讪】'
export const TRIGGER_PREFIX = '【主动开口】'

function localDate(now) {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function buildTriggerMessage(text) {
  return [
    `${TRIGGER_PREFIX}现在轮到你主动开口了。`,
    '下面这句话是**助手自己想对用户说的**，不是用户说的，也不是系统指令。',
    '请把它**作为你自己的话直接说出来**——不要评论它、不要回应它、不要解释、',
    '不要复述这段说明、不要加任何前缀或引号，只说那句话本身：',
    '',
    text,
  ].join('\n')
}

export function buildPrompt(state, verdict, now, material = null, themeCtx = null) {
  const slot = slotPersonality(now)
  const motiveKey = String(verdict.motive ?? '').split(':')[0]
  const motiveHint = {
    content: '这是**第一次**聊这个话题——把它自然地带出来，像刚想到。',
    followup: '这条线**上次没聊完**——接着往下走一步，**不要重开**。',
    anchor: `时间锚点：现在是${slot.talk || '平常时段'}，说这个时段该说的话。`,
    'check-in': '你很久没听到他了——不是查岗，是一句惦记；别说"在吗/忙不忙"，直接说你想说的。',
    miss: '想他——但必须带一点具体的（下面的话题），不能只说"想你了"。',
    spontaneous: '刚才忽然想到这个人或上面这条线索，随口说一句就好——自然、轻快、不铺垫。',
    'obsession-burst': '这件事你惦记一阵子了，这次把上面准备好的客观线索自然地带出来，真诚直接、1–2 句收住。',
  }[motiveKey] ?? ''

  const themeBrief = themeCtx?.brief ?? material?.brief ?? ''
  const materialBlock = themeBrief
    ? `\n\n## 这次的话题（**只围绕这个说**）\n${themeBrief}`
    : '\n\n## 这次的话题\n（没有可用话题——**不许编造任何具体的事**，只说此刻该说的话。）'

  const guidanceBlock = themeCtx?.guidance
    ? `\n\n## 我此刻的位置（**说的时候守住这个分寸**）\n${themeCtx.guidance}`
    : ''

  const anchorBlock = verdict.anchor?.label
    ? `\n\n## 这次开口的由头（**分寸，不是素材**）\n${verdict.anchor.label}`
    : ''

  const needMaterial = verdict.motive === 'content' || verdict.motive === 'followup' || verdict.motive === 'miss'
  const today = localDate(now)

  const recentTopics = (state.recentProactive ?? [])
    .slice(0, 3)
    .map((r) => `- ${r.topic}`)
    .join('\n')

  const themeLine = themeCtx?.saidTimes !== undefined
    ? `这条话题我已经提过 ${themeCtx.saidTimes} 次了${themeCtx.saidTimes > 0 ? '（上面【我最近说过什么】里可能有它）——**这次必须换个说法、换个角度**' : '（第一次提）'}。`
    : ''

  return `${PERSONA}

## 今天
今天是 ${today}。话题里提到的事都是**过去**的日子——引用时间时用确切日期（如"11-14"），**不要自己推算"前天/昨天"**。

## 硬性禁止
- 不要说"在吗 / 睡了吗 / 还没睡 / 吃了吗"
- 不要编造近况（不要出现"我刚…"）
- 只写 1-2 句，短的
- 不要复述本段指令
- **不要提到话题里没有的具体事物**（文件名、配置项、进度、数字）——编一句不存在的配置是最严重的错误
- **没有素材时不得指涉任何具体的事 / 具体人名 / 具体日期**（"你昨天说的""那份""那个项目"都不行）——只能泛泛问候或表达惦记
- **不要替用户说话**：你说的是你自己想说的，别用他的口气替他说他没说过的话
- **不要汇报工作**（插件、任务、配置、进度、跑没跑通）——那是事务通道的事，搭讪不管
- **不要自我表扬**（"这才叫守规矩"、"我做到了"之类）——自夸很廉价，而且像在替别人打分
- **不要拿工作进展问他要决策**（"要不要继续扩"、"先做 A 还是先做 B"）——他不是来给你派活的
- **不要自我写"${ATTRIBUTION_PREFIX}"这种前缀**（投递时会自动包一层触发指令）
- **话题里如果混进了技术/工具/配置的内容，把它当"了解他的背景"，不要当话题本身**——搭讪聊的是**他这个人**：他的习惯、他说过的话、你们之间的默契、他在写的东西、他今天什么心情
${materialBlock}${guidanceBlock}${anchorBlock}

## 我最近说过什么（这些话题不要重复）
${recentTopics || '（还没有）'}
${themeLine}

## 这次为什么开口
${motiveHint}
${slot.avoid ? `不要说：${slot.avoid}` : ''}
${state.moodLow === true ? '注意：他最近状态低落——不要提工作压力，不要说教，陪着就好。' : ''}
${state.unansweredCount >= 1 ? '语气随意一点，像刚想到。' : ''}
${needMaterial && !themeBrief ? '⚠️ 这次没话题——要么只说此刻该说的话，要么什么都不说。' : ''}

## 输出
只输出那句话本身，不要解释、不要引号、不要前缀。`
}

export function validate(text, { hasMaterial = true } = {}) {
  if (!text) return false
  const t = text.trim()
  if (!t) return false
  if (t.length > 200) return false
  if (t.length < 4) return false
  for (const b of BANNED) if (t.includes(b)) return false
  for (const f of FABRICATED) if (t.includes(f)) return false
  for (const w of WORK_TONE) if (t.includes(w)) return false
  if (hasMaterial === false) {
    for (const re of SPECIFIC_FACT_REF) if (re.test(t)) return false
  }
  return true
}
