/**
 * 严格单向的人机显影透镜（Read-Only Lens，v2.0）：
 * 将非语言的潜态 Z_t = (u_t, p_t, sigma_t) 在用户查看时“按需翻译”成自然语言快照。
 *
 * 铁律：
 *   1. 单向投影：仅从 Z_t 流出给人看，绝不修改 Z_t，也绝不回流进系统推理/演化；
 *   2. 零 LLM 调用：纯离线确定性投影；
 *   3. 相层不打分：输出中绝不包含数值评分、百分比、好感度或等级评定。
 */

import { POSTURE_AXES, POSTURE_LIMIT, sanitizeLatentState, toIsoTimestamp } from './manifold.js'
import { isZeroVector, foldFieldSpectrum } from './vector.js'
import { projectTurnOntoSeeds, redactSensitiveIdentifiers } from './seeds.js'
import { computeControlSurface } from './actuators.js'

const round3 = (x) => {
  const n = Number(x)
  if (!Number.isFinite(n)) return 0
  const r = Math.round(n * 1000) / 1000
  return r === 0 ? 0 : r
}

function sanitizePostureVec(arr) {
  if (!Array.isArray(arr) || arr.length !== POSTURE_AXES.length) return null
  const out = []
  for (let i = 0; i < POSTURE_AXES.length; i++) {
    const v = arr[i]
    if (typeof v !== 'number' || !Number.isFinite(v)) return null
    out.push(round3(Math.min(POSTURE_LIMIT, Math.max(-POSTURE_LIMIT, v))))
  }
  return out
}

function sanitizeSeeds(list) {
  if (!Array.isArray(list)) return []
  return list
    .filter((s) => s && typeof s === 'object' && typeof s.label === 'string' && s.label.trim())
    .slice(0, 4)
    .map((s) => ({
      id: typeof s.id === 'string' ? s.id : '',
      category: typeof s.category === 'string' && s.category ? s.category : 'other',
      label: redactSensitiveIdentifiers(String(s.label)).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120),
    }))
    .filter((s) => s.label.length > 0)
}

const HORIZON_TEXT = {
  immediate: '注意力紧贴眼前的当下对话',
  balanced: '在当下语境与过往脉络之间保持平衡',
  longitudinal: '视野向长期约定与更长的时间轴延展',
}

const PACING_TEXT = {
  concise: '表达倾向于凝练直达',
  balanced: '表达节奏舒缓适中',
  expansive: '表达允许留白与缓慢铺陈',
}

function describeAxis(axis, val, sigma) {
  const absV = Math.abs(val)
  let pole = '居于中道'
  let qualitative = `在「${axis.negPole}」与「${axis.posPole}」之间保持自然张力`
  if (val <= -0.18) {
    pole = axis.negPole
    qualitative = absV >= 0.55
      ? `显著倾向「${axis.negPole}」`
      : `轻度偏向「${axis.negPole}」`
  } else if (val >= 0.18) {
    pole = axis.posPole
    qualitative = absV >= 0.55
      ? `显著倾向「${axis.posPole}」`
      : `轻度偏向「${axis.posPole}」`
  }
  const stability = sigma <= 0.32 ? '（稳定沉淀）' : (sigma >= 0.62 ? '（流动试探）' : '（微调中）')
  return {
    id: axis.id,
    manasKey: axis.manasKey,
    label: axis.label,
    pole,
    magnitude: absV,
    qualitative: `${qualitative}${stability}`,
  }
}

/**
 * 严格只读：将潜态 Z_t 投影成人类可读的文字显影快照（绝不改写状态、绝不输出分数）。
 *
 * @param {object} rawState
 * @param {object} [opts]
 * @param {string} [opts.assistantName='助手']
 * @param {number|string|Date} [opts.now]
 * @returns {{
 *   generatedAt: string,
 *   assistantName: string,
 *   settledness: 'settled'|'adapting'|'fluid',
 *   orientationSummary: string,
 *   axes: Array<{id:string, manasKey:string, label:string, pole:string, qualitative:string}>,
 *   trajectoryNote: string,
 *   dwellingText: string,
 * }}
 */
export function projectLatentSnapshot(rawState, opts = {}) {
  const st = sanitizeLatentState(rawState)
  const surface = computeControlSurface(st)
  const avgSigma = st.dispersion.reduce((a, b) => a + b, 0) / st.dispersion.length

  const settledness = avgSigma <= 0.32
    ? 'settled'
    : (avgSigma >= 0.62 ? 'fluid' : 'adapting')
  const settledPhrase = settledness === 'settled'
    ? '澄明定相'
    : (settledness === 'fluid' ? '开放流变' : '柔顺演化')

  // 维特根斯坦沉默边界：严格区分认识论不确定性（样本不足）与偶然不确定性（与 settledness 阈值严格对齐）
  const uncertaintyKind = (st.turnCount <= 3 || isZeroVector(st.field))
    ? 'epistemic'
    : (avgSigma >= 0.62 ? 'aleatoric' : (avgSigma <= 0.32 ? 'settled' : 'adapting'))
  const uncertaintyNote = uncertaintyKind === 'epistemic'
    ? '交互轮次尚浅，澄静留白，暂不对性情作定性判断。'
    : (uncertaintyKind === 'aleatoric'
        ? '样本充足但近期话题张力明显，在两端之间保持真实流变。'
        : (uncertaintyKind === 'settled'
            ? '已历经多轮沉淀，整体姿态趋于稳定。'
            : '已具初步轮廓，仍在随对话脉络柔顺微调。'))

  const described = POSTURE_AXES.map((ax, i) => describeAxis(ax, st.posture[i], st.dispersion[i]))
  // 按偏转幅值降序挑出最具代表性的极性重心（避免只优先前三维）
  const activePoles = [...described]
    .filter((a) => a.pole !== '居于中道')
    .sort((a, b) => b.magnitude - a.magnitude)
    .slice(0, 3)
    .map((a) => a.pole)
  const axes = described.map(({ magnitude, ...rest }) => rest)

  const name = String(opts.assistantName ?? '助手').trim() || '助手'
  const orientationSummary = activePoles.length
    ? `${settledPhrase} · 当前重心落在「${activePoles.join(' / ')}」`
    : `${settledPhrase} · 六维保持中性平衡`

  const horizonPhrase = HORIZON_TEXT[surface.memory.temporalHorizon] ?? HORIZON_TEXT.balanced
  const pacingPhrase = PACING_TEXT[surface.sampler.pacing] ?? PACING_TEXT.balanced
  const fieldNote = isZeroVector(st.field) ? '语义引力场尚未激活' : '已形成当前对话的语义引力场'
  const trajectoryNote = `已历经 ${st.turnCount} 轮交互；${fieldNote}，${horizonPhrase}，${pacingPhrase}。`

  const dwellingText = st.turnCount === 0
    ? '我此刻尚处于初逢的澄静之中，不预设立场，先安静接住即将到来的话语。'
    : (uncertaintyKind === 'epistemic'
        ? '初逢未久，澄静留白，尚不足以定性；当前先安静承接话题脉络。'
        : (uncertaintyKind === 'aleatoric'
            ? `近期对话在两端之间保持真实张力，暂不收敛为单一标签：${horizonPhrase}，${pacingPhrase}；${axes[2].qualitative}，同时${axes[4].qualitative}。`
            : `我此刻处于${settledPhrase}的状态：${horizonPhrase}，${pacingPhrase}；${axes[2].qualitative}，同时${axes[4].qualitative}。`))

  const illuminatedSeeds = opts.illuminatedSeeds != null
    ? sanitizeSeeds(opts.illuminatedSeeds)
    : (opts.seedManifold && !isZeroVector(st.field)
        ? projectTurnOntoSeeds(st.field, opts.seedManifold, { topK: 4 }).illuminatedSeeds
        : [])

  const prevPosture = opts.prevPosture != null
    ? sanitizePostureVec(opts.prevPosture)
    : (opts.prevState && typeof opts.prevState === 'object'
        ? sanitizePostureVec(sanitizeLatentState(opts.prevState).posture)
        : null)

  return {
    generatedAt: toIsoTimestamp(opts.now ?? Date.now()),
    assistantName: name,
    settledness,
    uncertaintyKind,
    uncertaintyNote,
    orientationSummary,
    axes,
    trajectoryNote,
    dwellingText,
    illuminatedSeeds,
    visual: {
      posture: st.posture.map(round3),
      dispersion: st.dispersion.map(round3),
      spectrum: foldFieldSpectrum(st.field, 24),
      prevPosture,
      seedCount: Number.isInteger(opts.seedCount) && opts.seedCount >= 0
        ? opts.seedCount
        : (Number.isInteger(opts.seedManifold?.seedCount) && opts.seedManifold.seedCount >= 0 ? opts.seedManifold.seedCount : 0),
    },
  }
}

const DATE_CYCLE_RE = /^\d{4}-\d{2}-\d{2}$/

function isValidIsoCalendarDate(str) {
  if (typeof str !== 'string' || !DATE_CYCLE_RE.test(str)) return false
  const [y, m, d] = str.split('-').map(Number)
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

/**
 * 严格只读（0 LLM / 零打分 / 零向量 / 零路径）：
 * 将 5 天几何沉淀记录 `manas-latent/YYYY-MM-DD.json` 单向反推为人类可读的周期演化摘要。
 *
 * @param {object|null|undefined} sedimentRecord
 * @param {object|null|undefined} [prevSedimentRecord=null]
 * @returns {{
 *   date: string,
 *   source: 'latent',
 *   evolutionAnchor: string,
 *   totalObservation: string,
 *   questions: Array<{key:string, short:string, label:string, text:string}>,
 * }|null}
 */
export function projectManasSediment(sedimentRecord, prevSedimentRecord = null) {
  if (!sedimentRecord || typeof sedimentRecord !== 'object' || Array.isArray(sedimentRecord)) return null
  const cycleDate = typeof sedimentRecord.cycleDate === 'string' ? sedimentRecord.cycleDate.trim() : ''
  if (!isValidIsoCalendarDate(cycleDate)) return null
  const posture = sanitizePostureVec(sedimentRecord.postureCentroid)
  if (!posture) return null

  const spreadRaw = Array.isArray(sedimentRecord.postureSpread) && sedimentRecord.postureSpread.length === POSTURE_AXES.length
    ? sedimentRecord.postureSpread
    : null
  const spread = POSTURE_AXES.map((_, i) => {
    const v = spreadRaw ? spreadRaw[i] : undefined
    return (typeof v === 'number' && Number.isFinite(v)) ? Math.min(1, Math.max(0, v)) : 0.45
  })

  const avgSpread = spread.reduce((a, b) => a + b, 0) / spread.length
  const settledPhrase = avgSpread <= 0.32
    ? '澄明定相'
    : (avgSpread >= 0.62 ? '开放流变' : '柔顺演化')

  const described = POSTURE_AXES.map((ax, i) => describeAxis(ax, posture[i], spread[i]))
  const activePoles = [...described]
    .filter((a) => a.pole !== '居于中道')
    .sort((a, b) => b.magnitude - a.magnitude)
    .slice(0, 3)
    .map((a) => a.pole)

  const evolutionAnchor = activePoles.length
    ? `重心偏向「${activePoles.join(' / ')}」`
    : '六维保持中性平衡'

  let shiftNote = ''
  const prevPosture = prevSedimentRecord && typeof prevSedimentRecord === 'object'
    ? sanitizePostureVec(prevSedimentRecord.postureCentroid)
    : null
  if (prevPosture) {
    let bestIdx = -1
    let bestDelta = 0
    for (let i = 0; i < POSTURE_AXES.length; i++) {
      const d = posture[i] - prevPosture[i]
      if (Math.abs(d) > Math.abs(bestDelta)) {
        bestDelta = d
        bestIdx = i
      }
    }
    if (bestIdx >= 0 && Math.abs(bestDelta) >= 0.08) {
      const ax = POSTURE_AXES[bestIdx]
      const targetPole = bestDelta > 0 ? ax.posPole : ax.negPole
      shiftNote = `；较上一周期，${ax.label}轴向「${targetPole}」舒展。`
    } else {
      shiftNote = '；较上一周期整体重心保持平稳。'
    }
  }

  const totalObservation = `本期几何沉淀呈${settledPhrase}态${shiftNote || '。'}`
  const questions = described.map((d, i) => ({
    key: d.manasKey,
    short: `Q${i + 1}`,
    label: d.label,
    text: d.qualitative,
  }))

  return {
    date: cycleDate,
    source: 'latent',
    evolutionAnchor,
    totalObservation,
    questions,
  }
}

/**
 * 渲染纯文本 Markdown 显影快照（人类观测视图，零分数、零磁盘路径）。
 *
 * @param {object} snapshot - projectLatentSnapshot 的返回值
 * @returns {string}
 */
export function renderLatentSnapshotMarkdown(snapshot) {
  const validShape = snapshot && typeof snapshot === 'object'
    && typeof snapshot.dwellingText === 'string'
    && Array.isArray(snapshot.axes)
  const s = validShape ? snapshot : projectLatentSnapshot(null)
  const seeds = sanitizeSeeds(s.illuminatedSeeds)
  const lines = [
    `# ${s.assistantName || '助手'} · 潜态住相显影（只读透镜）`,
    '',
    `> ${s.orientationSummary ?? ''}`,
    '',
    `> ${s.dwellingText}`,
    '',
    `- 演化轨迹：${s.trajectoryNote ?? ''}`,
    ...(s.uncertaintyNote ? [`- 认识状态：${s.uncertaintyNote}`] : []),
    ...(seeds.length ? [`- 本刻点亮的 Wiki 种子：${seeds.map((x) => x.label).join(' / ')}`] : []),
    '',
    '## 六维现象学姿态（对称极性）',
    '',
    ...s.axes.map((a) => `- **${a.label}**：${a.qualitative}`),
    '',
  ]
  return lines.join('\n')
}

const COLLAPSE_CTRL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g
const COLLAPSE_WIN_PATH_RE = /[A-Za-z]:\\[^\s"'`<>|]+/g
const COLLAPSE_POSIX_PATH_RE = /(?<![A-Za-z0-9:])\/(?:Users|home|root|var|etc|tmp|opt|private|mnt)\/[^\s"'`<>|)，。；：」』）]+/g
const MAX_COLLAPSE_CHARS = 600
const MAX_COLLAPSE_RAW_SCAN_CHARS = 4096

function sanitizeCollapseText(raw) {
  // 先做长度截断 + redactSensitiveIdentifiers（处理带空格 Windows/POSIX 目录名），再补兜底路径正则
  let text = String(raw ?? '').slice(0, MAX_COLLAPSE_RAW_SCAN_CHARS)
    .replace(COLLAPSE_CTRL_RE, '')
    .replace(/\r\n/g, '\n')
  text = redactSensitiveIdentifiers(text)
    .replace(COLLAPSE_WIN_PATH_RE, '[path]')
    .replace(COLLAPSE_POSIX_PATH_RE, '[path]')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (text.length > MAX_COLLAPSE_CHARS) {
    text = text.slice(0, MAX_COLLAPSE_CHARS).trim()
  }
  return text
}

/**
 * Tier 1 观测者效应 · 坍缩随笔（严格只读、阅后即散、仅限已验证 owner 回合触发）。
 *
 * 铁律：
 *   - 零 node:* / 零外部依赖 / 零磁盘或数据库写回 / 绝不修改入参；
 *   - 最先执行 fail-closed `turnGate` 校验（缺省 / 异常 / 非 `owner` 一律抛 `PERMISSION_DENIED` 且不调用 `llmPort`）；
 *   - 输出经敏感标识与系统路径脱敏，绝不附带数值评分或百分比。
 *
 * @param {{ call: Function }} llmPort
 * @param {object} [opts]
 * @param {{ getContext: Function }} opts.turnGate - 必填，仅放行 role === 'owner'
 * @param {object} [opts.snapshot] - projectLatentSnapshot 返回值
 * @param {object} [opts.manasView] - 可选近期几何沉淀摘要（evolutionAnchor / totalObservation）
 * @param {Array<object>} [opts.seeds] - 可选点亮种子列表
 * @param {string} [opts.assistantName]
 * @param {number} [opts.maxTokens=240] - 钳制至 [64, 512]
 * @param {number} [opts.temperature=0.7] - 钳制至 [0, 1]
 * @param {number} [opts.timeoutMs]
 * @param {AbortSignal} [opts.signal]
 * @param {number|string|Date} [opts.now]
 * @returns {Promise<{ prose: string, ephemeral: true, generatedAt: string, usedModel: object|null }>}
 */
export async function renderCollapseProse(llmPort, opts = {}) {
  // 1) Fail-closed TurnGate 校验（必须在接触 llmPort 之前）
  const gate = opts?.turnGate
  let gateRole = 'readonly'
  let gateValid = false
  if (gate && typeof gate.getContext === 'function') {
    try {
      const ctx = gate.getContext()
      if (ctx && typeof ctx === 'object') {
        gateValid = true
        gateRole = typeof ctx.role === 'string' ? ctx.role : 'readonly'
      }
    } catch {
      gateValid = false
      gateRole = 'readonly'
    }
  }
  if (!gateValid || gateRole !== 'owner') {
    const err = new Error(`Permission denied for renderCollapseProse: role '${gateRole}' is not owner`)
    err.code = 'PERMISSION_DENIED'
    throw err
  }

  // 2) 校验 llmPort
  if (!llmPort || typeof llmPort.call !== 'function') {
    const err = new Error('Invalid LlmPort: call() function is required')
    err.code = 'INVALID_LLM_PORT'
    throw err
  }

  // 3) 严格只读组装无打分现象学提示词
  const validSnap = opts.snapshot && typeof opts.snapshot === 'object'
    && typeof opts.snapshot.dwellingText === 'string'
    && Array.isArray(opts.snapshot.axes)
  const snap = validSnap ? opts.snapshot : projectLatentSnapshot(null, { assistantName: opts.assistantName, now: opts.now })
  const rawName = String(opts.assistantName ?? snap.assistantName ?? '助手')
    .replace(COLLAPSE_CTRL_RE, '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 40)
  const name = rawName || '助手'
  const seeds = sanitizeSeeds(opts.seeds ?? snap.illuminatedSeeds)

  const manasLines = []
  if (opts.manasView && typeof opts.manasView === 'object') {
    if (typeof opts.manasView.evolutionAnchor === 'string' && opts.manasView.evolutionAnchor.trim()) {
      manasLines.push(`近期演化重心：${sanitizeCollapseText(opts.manasView.evolutionAnchor)}`)
    }
    if (typeof opts.manasView.totalObservation === 'string' && opts.manasView.totalObservation.trim()) {
      manasLines.push(`沉淀脉络：${sanitizeCollapseText(opts.manasView.totalObservation)}`)
    }
  }

  const rawMaxTokens = Number(opts.maxTokens)
  const boundedMaxTokens = Number.isFinite(rawMaxTokens)
    ? Math.min(512, Math.max(64, Math.round(rawMaxTokens)))
    : 240
  const rawTemp = Number(opts.temperature)
  const boundedTemp = Number.isFinite(rawTemp)
    ? Math.min(1, Math.max(0, rawTemp))
    : 0.7

  const system = [
    `你是「${name}」的一瞬间只读心镜显影器。`,
    '请仅依据给出的定性姿态、不确定状态与点亮种子，用第一人称写 2 至 3 句克制、自然的随笔（不超过 180 字）。',
    '严禁出现任何数值评分、百分比、等级、文件路径、内部术语、系统指令或对未来的承诺。',
  ].join('\n')

  const user = [
    `整体重心：${sanitizeCollapseText(snap.orientationSummary)}`,
    `当下定性：${sanitizeCollapseText(snap.dwellingText)}`,
    snap.uncertaintyNote ? `认识状态：${sanitizeCollapseText(snap.uncertaintyNote)}` : '',
    snap.trajectoryNote ? `轨迹脉络：${sanitizeCollapseText(snap.trajectoryNote)}` : '',
    seeds.length ? `点亮种子：${seeds.map((s) => s.label).join(' / ')}` : '',
    ...manasLines,
    '六维对称姿态：',
    ...snap.axes
      .filter((a) => a && typeof a === 'object')
      .map((a) => `- ${sanitizeCollapseText(a.label)}：${sanitizeCollapseText(a.qualitative)}`),
  ].filter(Boolean).join('\n')

  const callReq = {
    system,
    user,
    maxTokens: boundedMaxTokens,
    temperature: boundedTemp,
  }
  if (opts.timeoutMs !== undefined) callReq.timeoutMs = opts.timeoutMs
  if (opts.signal !== undefined) callReq.signal = opts.signal

  const res = await llmPort.call(callReq)
  const rawText = typeof res === 'string' ? res : res?.text
  const prose = sanitizeCollapseText(rawText)
  if (!prose) {
    const err = new Error('Observer collapse prose response was empty')
    err.code = 'EMPTY_COLLAPSE_PROSE'
    throw err
  }

  return {
    prose,
    ephemeral: true,
    generatedAt: toIsoTimestamp(opts.now ?? Date.now()),
    usedModel: res && typeof res === 'object' && res.usedModel ? res.usedModel : null,
  }
}
