import { createCosmicStarfield } from './starfield.js'
import {
  cosineUnit,
  decodeSemBlobB64,
  downloadJepaModelsOnAndroid,
  encodeSemPassageBlobB64,
  encodeSemQueryB64,
  encodeStyleV4,
  ensureNativeJepaReady,
  getJepaStatus,
  predictPragmaticV4,
} from './jepa-client.js'
import { createInitialLatentState, sanitizeLatentState, stepLatentState } from './v4/manifold.js'
import { foldFieldSpectrum } from './v4/vector.js'
import { redactSensitiveIdentifiers } from './v4/seeds.js'
import { rollTemperamentSeed } from './v4/temperament.js'
import { createSelfUtteranceSeed, selectSelfUtteranceSeeds, formatSelfUtteranceSuffix } from './v4/utterances.js'
import {
  DMN_CORESET_MAX,
  buildAutoAdjV2Prompt,
  buildHighTensionDeltaPrompt,
  classifyTpnVsDmnTurn,
  classifyTurnTension,
  clusterHighTensionSituations,
  composeV4DynamicC2Tail,
  createInitialCPersonaState,
  evaluateHighTensionGate,
  insertDmnCoreset128,
  sanitizeAutoAdjV2,
  sanitizePostureMicroShift,
  selectDmnSlicesV4,
  stepCPersona64,
} from './v4/v4-disposition.js'

const RELEASE_BASE = 'https://github.com/ddt2501/dsh-arupa/releases/download/v4.0.0-android-alpha.1'
const GITEE_RELEASE_BASE = 'https://gitee.com/hamapiface/dsh-arupa/releases/download/v4.0.0-android-alpha.1'

const EFFORT_LABELS = Object.freeze({
  off: '思考 · 关',
  low: '思考 · 低',
  medium: '思考 · 中',
  high: '思考 · 高',
})
const EFFORT_CYCLE = ['off', 'low', 'medium', 'high']

async function invoke(cmd, args = {}) {
  let fn = window.__TAURI__?.core?.invoke
  if (typeof fn !== 'function') {
    const deadline = Date.now() + 3000
    while (Date.now() < deadline && typeof fn !== 'function') {
      await new Promise((r) => setTimeout(r, 40))
      fn = window.__TAURI__?.core?.invoke
    }
  }
  if (typeof fn !== 'function') return Promise.reject(new Error('Tauri runtime unavailable'))
  return fn(cmd, args)
}

function listen(evt, cb) {
  const fn = window.__TAURI__?.event?.listen
  if (typeof fn !== 'function') return Promise.resolve(() => {})
  return fn(evt, cb)
}

function el(tag, attrs, children) {
  const node = document.createElement(tag)
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue
      if (k === 'className') node.className = String(v)
      else if (k === 'value') node.value = String(v)
      else if (k === 'checked') node.checked = Boolean(v)
      else if (k === 'disabled') node.disabled = Boolean(v)
      else if (k === 'open') node.open = Boolean(v)
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v)
      else node.setAttribute(k, v === true ? '' : String(v))
    }
  }
  if (children !== null && children !== undefined) {
    const arr = Array.isArray(children) ? children : [children]
    for (const c of arr) {
      if (c === null || c === undefined || c === false) continue
      node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c)
    }
  }
  return node
}

function showToast(msg, ms = 2400) {
  const t = document.getElementById('toast')
  if (!t) return
  t.textContent = msg
  t.classList.remove('hidden')
  clearTimeout(showToast._timer)
  showToast._timer = setTimeout(() => t.classList.add('hidden'), ms)
}

function copyTextFallback(text) {
  try {
    const ta = document.createElement('textarea')
    ta.value = String(text ?? '')
    ta.setAttribute('readonly', '')
    if (ta.style) {
      ta.style.position = 'fixed'
      ta.style.top = '-9999px'
      ta.style.opacity = '0'
    }
    document.body?.appendChild?.(ta)
    ta.select?.()
    const ok = Boolean(document.execCommand?.('copy'))
    ta.parentNode?.removeChild?.(ta)
    return ok
  } catch {
    return false
  }
}

async function copyToClipboardSafe(text, okMsg = '已复制到剪贴板') {
  const s = String(text ?? '')
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(s)
      showToast(okMsg, 1800)
      return true
    }
  } catch { /* fallback below */ }
  if (copyTextFallback(s)) {
    showToast(okMsg, 1800)
    return true
  }
  showToast('当前环境不支持自动复制，请长按文本选区', 2200)
  return false
}

/** 根据云端供应商与模型自动识别思考能力（纯函数） */
export function detectThinkingCapability({ baseUrl = '', model = '', provider = null } = {}) {
  const m = String(model || '').trim().toLowerCase()
  const u = String(baseUrl || '').trim().toLowerCase()
  const cached = Array.isArray(provider?.cachedModels) ? provider.cachedModels.map((x) => String(x).toLowerCase()) : []
  const unsupported = Array.isArray(provider?.unsupportedReasoningModels) ? provider.unsupportedReasoningModels.map((x) => String(x).toLowerCase()) : []

  if (m && unsupported.includes(m)) {
    return { kind: 'unsupported', label: '思考 · 不支持', options: ['off'] }
  }
  if (m.includes('deepseek-reasoner') || m.endsWith('-r1') || m.includes('/deepseek-r1')) {
    return {
      kind: 'native',
      label: '✦ 原生深思',
      toggleToChat: m.includes('deepseek-reasoner') && (u.includes('deepseek.com') || cached.includes('deepseek-chat')),
      options: ['high'],
    }
  }
  if (m.startsWith('deepseek-') || m.includes('/deepseek-') || u.includes('deepseek.com')) {
    return { kind: 'effort', label: '思考等级', options: ['off', 'low', 'high'] }
  }
  if (
    m.includes('gemini-2.5') || m.includes('gemini-3') || /^o[134](-|$)/.test(m)
    || m.includes('gpt-5') || m.includes('thinking') || m.includes('claude-sonnet-4')
    || m.includes('claude-opus-4') || m.includes('qwen3')
  ) {
    return { kind: 'effort', label: '思考等级', options: EFFORT_CYCLE }
  }
  return { kind: 'effort_optional', label: '思考等级(自动探测)', options: EFFORT_CYCLE }
}

/** 无官方 usage 回传时的轻量确定性 Token 估算 */
export function estimateTokenCount(text) {
  const s = String(text ?? '')
  if (!s) return 0
  let cjk = 0
  let other = 0
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i)
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3000 && code <= 0x303f) || (code >= 0xff00 && code <= 0xffef)) {
      cjk += 1
    } else if (!/\s/.test(s[i])) {
      other += 1
    }
  }
  return Math.max(1, Math.round(cjk * 0.72 + other * 0.28))
}

/** 剥离模型内联 `<think>...</think>` / `<thought>...</thought>` 思考块（支持流式未闭合态，忽略 fenced code blocks 内示例） */
export function extractThinkTags(rawText) {
  const s = String(rawText ?? '')
  if (!s.includes('<think>') && !s.includes('<thought>')) return { reasoning: '', content: s }
  let reasoning = ''
  let content = ''
  let idx = 0
  let inFence = false
  while (idx < s.length) {
    if (s.startsWith('```', idx)) {
      inFence = !inFence
      content += '```'
      idx += 3
      continue
    }
    if (!inFence) {
      const tag = s.startsWith('<think>', idx)
        ? { openLen: 7, closeTag: '</think>' }
        : (s.startsWith('<thought>', idx) ? { openLen: 9, closeTag: '</thought>' } : null)
      if (tag) {
        const close = s.indexOf(tag.closeTag, idx + tag.openLen)
        if (close < 0) {
          reasoning += s.slice(idx + tag.openLen)
          break
        }
        reasoning += s.slice(idx + tag.openLen, close) + '\n'
        idx = close + tag.closeTag.length
        continue
      }
    }
    content += s[idx]
    idx += 1
  }
  return { reasoning: reasoning.trim(), content: content.trimStart() }
}

/** 将一句自然语言快捷事实拆成 (subject, predicate, object) 三元组 */
export function parseQuickFactText(raw) {
  const s = String(raw ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (s.length < 2) return null
  const mOwned = /^我的([^的，。]{1,8})(?:叫|是|叫作)\s*(.+)$/.exec(s)
  if (mOwned) return { subject: '用户', predicate: mOwned[1].trim(), object: mOwned[2].replace(/[。！]$/, '').trim() }
  const mSelf = /^(?:我|平时|通常)(?:喜欢|爱|常喝|常吃|习惯|住在|讨厌|不爱|不吃|养了|有一只|在)(.+)$/.exec(s)
  if (mSelf) {
    const verb = s.slice(0, s.length - mSelf[1].length).replace(/^(?:我|平时|通常)/, '') || '偏好'
    return { subject: '用户', predicate: verb, object: mSelf[1].replace(/[。！]$/, '').trim() }
  }
  const colonIdx = s.search(/[：:=]/)
  if (colonIdx > 0 && colonIdx < s.length - 1) {
    const left = s.slice(0, colonIdx).trim()
    const right = s.slice(colonIdx + 1).trim()
    if (left && right) return { subject: '用户', predicate: left.slice(0, 20), object: right.replace(/[。！]$/, '') }
  }
  return { subject: '用户', predicate: '日常备注', object: s.replace(/[。！]$/, '') }
}

function renderInlineMarkdownDom(lineText) {
  const nodes = []
  const re = /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g
  let last = 0
  let m
  while ((m = re.exec(lineText)) !== null) {
    if (m.index > last) nodes.push(document.createTextNode(lineText.slice(last, m.index)))
    const tok = m[0]
    if (tok.startsWith('**') && tok.endsWith('**')) {
      nodes.push(el('strong', { className: 'md-strong' }, tok.slice(2, -2)))
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      nodes.push(el('em', { className: 'md-em' }, tok.slice(1, -1)))
    } else {
      nodes.push(el('code', { className: 'md-code' }, tok.slice(1, -1)))
    }
    last = m.index + tok.length
  }
  if (last < lineText.length || nodes.length === 0) {
    nodes.push(document.createTextNode(lineText.slice(last)))
  }
  return nodes
}

/** 零 innerHTML 纯 DOM 安全轻量 Markdown 渲染器 */
export function renderSafeMarkdownDom(rawText) {
  const wrap = el('div', { className: 'msg-content' })
  const lines = String(rawText ?? '').split(/\r?\n/)
  let i = 0
  while (i < lines.length) {
    const trimmed = lines[i].trim()
    if (!trimmed) { i++; continue }
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim() || 'code'
      const codeLines = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      const codeTxt = codeLines.join('\n')
      const preBox = el('div', { className: 'md-pre' }, [
        el('div', { className: 'md-pre-head' }, [
          el('span', null, lang),
          el('button', {
            className: 'mini-act',
            type: 'button',
            onClick: (ev) => { ev.stopPropagation?.(); copyToClipboardSafe(codeTxt, '代码已复制') },
          }, '复制'),
        ]),
        el('pre', null, codeTxt),
      ])
      wrap.appendChild(preBox)
      continue
    }
    if (trimmed.startsWith('>')) {
      const qLines = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      wrap.appendChild(el('blockquote', { className: 'md-quote' }, renderInlineMarkdownDom(qLines.join(' '))))
      continue
    }
    if (/^[-*+]\s+/.test(trimmed)) {
      const ul = el('ul', { className: 'md-list' })
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        ul.appendChild(el('li', null, renderInlineMarkdownDom(lines[i].trim().replace(/^[-*+]\s+/, ''))))
        i++
      }
      wrap.appendChild(ul)
      continue
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      const ol = el('ol', { className: 'md-list' })
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        ol.appendChild(el('li', null, renderInlineMarkdownDom(lines[i].trim().replace(/^\d+\.\s+/, ''))))
        i++
      }
      wrap.appendChild(ol)
      continue
    }
    wrap.appendChild(el('p', { className: 'md-p' }, renderInlineMarkdownDom(trimmed)))
    i++
  }
  return wrap
}

const appState = {
  coreMd: '',
  rollLock: null,
  latentState: createInitialLatentState(),
  dispositionV4: {
    version: 1,
    cPersonaState: createInitialCPersonaState(),
    voiceRegisterBaseline: '',
    allCentroids32: [],
    highTensionClusters: [],
    usedCounts: Object.create(null),
    gateStateByConv: Object.create(null),
    bgTokensUsed: 0,
  },
  selfUtterances: [],
  chatHistory: [],
  facts: [],
  byok: {
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    assistantName: '无相',
    userName: '你',
    sterileMode: true,
    autoMemoryMode: 'off',
    temperature: 0.7,
    reasoningEffort: 'off',
    activeProviderId: 'deepseek',
    providers: [],
    hasApiKey: false,
    apiKeyMasked: '',
  },
  jepa: getJepaStatus(),
  lastLatencyMs: 0,
  rolledPreview: null,
  resetChallenge: null,
  busy: false,
  reqSeq: 0,
  cancelRequested: false,
  activeRequestId: '',
  webSearchEnabled: false,
  smartMemBuffer: [],
  smartMemTimer: null,
  smartMemExtracting: false,
  updateInfo: null,
  updateBusy: false,
  updatePollTimer: null,
  updateDownloading: false,
  updateReadyToInstall: false,
  updateStatusText: '',
  currentAppVersionCode: 4000001,
  currentAppVersionName: '4.0.0-alpha.6',
  distillBusy: false,
  forkBusy: false,
  backfillRunning: false,
  modelDownloadBusy: false,
  modelDownloadTarget: '',
  modelDownloadText: '',
  modelFetchBusy: false,
  editingProviderId: null,
  settingsDraft: null,
  draftFetchedModels: [],
  activeUserActionIdx: -1,
}

let activeStreamRefs = null

const starfield = createCosmicStarfield(document.getElementById('cosmos'), {
  onTapCore: () => {
    starfield.setState({ collapse: 1.0 })
    openSheet('sheet-observatory')
    renderObservatorySheet()
  },
  onTapStar: (hit) => {
    const tip = document.getElementById('star-tooltip')
    if (!tip) return
    if (hit.kind === 'trait') {
      const sign = hit.data.value >= 0.08 ? '扬起' : (hit.data.value <= -0.08 ? '收敛' : '平稳')
      tip.textContent = `◈ ${hit.data.label} · ${sign}`
    } else {
      const detail = hit.data.object ? ` · ${hit.data.object}` : ''
      tip.textContent = `✦ 潜忆星座：${hit.data.label}${detail}`
    }
    tip.classList.remove('hidden')
    clearTimeout(tip._t)
    tip._t = setTimeout(() => tip.classList.add('hidden'), 2200)
  },
})

function activeProviderObj() {
  const list = Array.isArray(appState.byok.providers) ? appState.byok.providers : []
  return list.find((p) => p.id === appState.byok.activeProviderId) || list[0] || null
}

function getFactMemNodes() {
  return (Array.isArray(appState.facts) ? appState.facts : []).map((f) => {
    if (f.semVecB64 && !f._semVec384) {
      f._semVec384 = decodeSemBlobB64(f.semVecB64)
    }
    return {
      id: f.id,
      subject: f.subject,
      predicate: f.predicate,
      object: redactSensitiveIdentifiers(String(f.object || '')).slice(0, 48),
      pinned: Boolean(f.pinned),
      recallCount: Number(f.recallCount ?? f.recall_count) || 0,
      semVec384: f._semVec384 || null,
    }
  })
}

function syncStarfieldLatents(extra = {}) {
  const spec42 = foldFieldSpectrum(appState.latentState.field, 42)
  starfield.setState({
    posture: appState.latentState.posture,
    memNodes: getFactMemNodes(),
    fieldSpectrum: spec42,
    slowField: appState.latentState.slowField || null,
    manasField: appState.latentState.manasField || null,
    field: appState.latentState.field || null,
    selfUtterances: Array.isArray(appState.selfUtterances) ? appState.selfUtterances.slice(0, 48) : [],
    cPersona64: appState.dispositionV4?.cPersonaState?.cPersona64 || null,
    ...extra,
  })
}

function anySheetOpen() {
  return ['sheet-observatory', 'sheet-facts', 'sheet-settings', 'sheet-quick-model', 'sheet-onboarding']
    .some((id) => {
      const n = document.getElementById(id)
      return n && !n.classList.contains('hidden')
    })
}

function openSheet(id) {
  const n = document.getElementById(id)
  if (!n) return
  n.classList.remove('hidden')
  try {
    if (typeof window.history?.pushState === 'function' && window.location?.hash !== `#${id}`) {
      window.history.pushState({ sheet: id }, '', `#${id}`)
    }
  } catch { /* ignore non-browser env */ }
}

function closeSheet(id) {
  document.getElementById(id)?.classList.add('hidden')
  if (id === 'sheet-observatory') {
    starfield.setState({ collapse: 0.0 })
  } else if (id === 'sheet-settings') {
    appState.settingsDraft = null
    appState.draftFetchedModels = []
  }
}

function closeAllSheets() {
  for (const id of ['sheet-observatory', 'sheet-facts', 'sheet-settings', 'sheet-quick-model', 'sheet-onboarding']) {
    closeSheet(id)
  }
}

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => closeSheet(btn.getAttribute('data-close')))
})

for (const id of ['sheet-observatory', 'sheet-facts', 'sheet-settings', 'sheet-quick-model', 'sheet-onboarding']) {
  const sheetEl = document.getElementById(id)
  sheetEl?.addEventListener?.('click', (ev) => {
    if (ev.target === sheetEl) closeSheet(id)
  })
}

window.addEventListener?.('keydown', (e) => {
  if (e.key === 'Escape' && anySheetOpen()) closeAllSheets()
})

window.addEventListener?.('popstate', () => {
  if (anySheetOpen()) closeAllSheets()
})

function updateSendButtonState() {
  const btn = document.getElementById('btn-send')
  const inp = document.getElementById('chat-input')
  if (!btn || !inp) return
  if (appState.busy) {
    btn.disabled = false
    btn.className = 'send-btn is-streaming'
    btn.textContent = '■'
    btn.setAttribute('aria-label', '停止生成')
  } else if (String(inp.value || '').trim().length > 0) {
    btn.disabled = false
    btn.className = 'send-btn is-ready'
    btn.textContent = '✦'
    btn.setAttribute('aria-label', '发送')
  } else {
    btn.disabled = false
    btn.className = 'send-btn is-empty'
    btn.textContent = '✦'
    btn.setAttribute('aria-label', '发送')
  }
}

function autoGrowTextarea() {
  const inp = document.getElementById('chat-input')
  if (!inp) return
  if (inp.style) {
    inp.style.height = 'auto'
    const nextH = Math.min(116, Math.max(24, Number(inp.scrollHeight) || 24))
    inp.style.height = `${nextH}px`
  }
  updateSendButtonState()
}

function updateComposerStrip() {
  const prov = activeProviderObj()
  const pName = prov?.name || '模型'
  const mName = appState.byok.model || prov?.model || '未选择'
  const qLabel = document.getElementById('quick-model-label')
  if (qLabel) qLabel.textContent = `${pName} · ${mName}`

  const cap = detectThinkingCapability({
    baseUrl: appState.byok.baseUrl,
    model: mName,
    provider: prov,
  })
  const tBtn = document.getElementById('btn-thinking-level')
  const tLabel = document.getElementById('thinking-label')
  if (tBtn && tLabel) {
    const eff = appState.byok.reasoningEffort || 'off'
    if (cap.kind === 'native') {
      tLabel.textContent = cap.toggleToChat ? '✦ 原生深思(点切标准)' : '✦ 原生深思'
      tBtn.className = 'chip-btn is-thinking-on'
    } else if (cap.kind === 'unsupported') {
      tLabel.textContent = '思考 · 不支持'
      tBtn.className = 'chip-btn chip-subtle'
    } else {
      tLabel.textContent = EFFORT_LABELS[eff] || '思考 · 关'
      tBtn.className = eff !== 'off' ? 'chip-btn is-thinking-on' : 'chip-btn'
    }
  }
  const wsBtn = document.getElementById('btn-web-search')
  const wsLabel = document.getElementById('web-search-label')
  if (wsBtn && wsLabel) {
    const on = Boolean(appState.webSearchEnabled)
    wsBtn.setAttribute('aria-pressed', on ? 'true' : 'false')
    wsLabel.textContent = on ? '🌐 联网 · 开' : '🌐 联网 · 关'
  }
  updateSendButtonState()
}

function getAutoMemoryMode() {
  const m = String(appState.byok?.autoMemoryMode || '').trim().toLowerCase()
  if (m === 'smart' || m === 'local' || m === 'off') return m
  return appState.byok?.sterileMode === false ? 'smart' : 'off'
}

function unwrapLlmOnce(res) {
  if (res && typeof res === 'object') {
    const tok = Number(res.totalTokens) || 0
    if (tok > 0) {
      appState.dispositionV4.bgTokensUsed = (Number(appState.dispositionV4.bgTokensUsed) || 0) + tok
    }
    return String(res.content ?? '').trim()
  }
  return String(res ?? '').trim()
}

function readAndroidVersionInfo() {
  try {
    const raw = window.ArupaJepaNative?.getAppVersionJson?.()
    if (raw) {
      const p = JSON.parse(raw)
      if (p && Number.isFinite(Number(p.versionCode))) {
        appState.currentAppVersionCode = Number(p.versionCode)
        if (typeof p.versionName === 'string' && p.versionName) {
          appState.currentAppVersionName = p.versionName
        }
        return {
          platform: String(p.platform || 'android'),
          versionName: appState.currentAppVersionName,
          versionCode: appState.currentAppVersionCode,
        }
      }
    }
  } catch { /* ignore */ }
  return {
    platform: window.ArupaJepaNative ? 'android' : 'desktop',
    versionName: appState.currentAppVersionName || '4.0.0-alpha.6',
    versionCode: Number(appState.currentAppVersionCode) || 4000001,
  }
}

async function checkForAppUpdate({ silent = false } = {}) {
  if (appState.updateBusy) return null
  appState.updateBusy = true
  const isSettingsOpen = () => !document.getElementById('sheet-settings')?.classList?.contains('hidden')
  if (!silent) {
    appState.updateStatusText = '正在检查更新…'
    if (isSettingsOpen()) renderSettingsSheet()
  }
  try {
    const ver = readAndroidVersionInfo()
    const info = await invoke('check_app_update', { currentVersionCode: ver.versionCode })
    appState.updateInfo = info
    if (!info?.hasUpdate) {
      appState.updateReadyToInstall = false
    } else {
      let stillReady = false
      try {
        const stRaw = window.ArupaJepaNative?.getApkUpdateStatusJson?.()
        const st = stRaw ? JSON.parse(stRaw) : null
        stillReady = Boolean(
          st?.readyToInstall
          && st?.sha256
          && info?.liteSha256
          && String(st.sha256).toLowerCase() === String(info.liteSha256).toLowerCase()
        )
      } catch {
        stillReady = false
      }
      appState.updateReadyToInstall = stillReady
    }
    if (info?.hasUpdate && info?.latestVersionName) {
      appState.updateStatusText = `发现新版本 v${info.latestVersionName}（轻量更新 ~${Math.max(1, Math.round((Number(info.liteBytes) || 16 * 1024 * 1024) / 1048576))} MB）`
      if (silent) {
        showToast(`发现新版本 v${info.latestVersionName}，可在「设定」一键增量更新`, 3500)
      }
    } else {
      appState.updateStatusText = `当前已为最新（v${ver.versionName} · code ${ver.versionCode}）`
      if (!silent) showToast('当前已是最新版本', 2000)
    }
    return info
  } catch (err) {
    if (!silent) {
      appState.updateStatusText = `检查更新失败: ${String(err?.message ?? err)}`
      showToast(appState.updateStatusText, 3000)
    }
    return null
  } finally {
    appState.updateBusy = false
    if (isSettingsOpen()) renderSettingsSheet()
  }
}

function startAndroidApkUpdate() {
  const info = appState.updateInfo
  if (!info?.hasUpdate || !info?.liteUrl || !info?.liteSha256) {
    return showToast('暂无可下载的新版本清单')
  }
  const bridge = window.ArupaJepaNative
  if (!bridge?.startApkUpdateDownload) {
    return showToast('桌面端请从仓库 Releases 获取新版安装包', 3000)
  }
  let startRes = { ok: false, error: '启动失败' }
  try {
    const startRaw = bridge.startApkUpdateDownload(info.liteUrl, info.liteSha256)
    startRes = startRaw ? JSON.parse(startRaw) : startRes
  } catch (e) {
    startRes = { ok: false, error: String(e?.message ?? e) }
  }
  if (!startRes.ok) {
    return showToast(startRes.error || '启动增量下载失败', 3500)
  }
  if (appState.updatePollTimer) {
    clearTimeout(appState.updatePollTimer)
    appState.updatePollTimer = null
  }
  appState.updateDownloading = true
  appState.updateReadyToInstall = false
  appState.updateStatusText = '正在安全下载增量更新包…'
  renderSettingsSheet()

  const poll = () => {
    appState.updatePollTimer = null
    try {
      const stRaw = bridge.getApkUpdateStatusJson?.()
      const st = stRaw ? JSON.parse(stRaw) : null
      if (!st) {
        appState.updateDownloading = false
        renderSettingsSheet()
        return
      }
      const dlMb = (Number(st.downloadedBytes || 0) / 1048576).toFixed(1)
      const totMb = st.totalBytes > 0 ? ` / ${(Number(st.totalBytes) / 1048576).toFixed(1)} MB` : ' MB'
      if (st.state === 'downloading') {
        appState.updateStatusText = `下载中 ${dlMb}${totMb} (${st.percent || 0}%)`
        const progEl = document.getElementById('update-status-line')
        if (progEl) progEl.textContent = appState.updateStatusText
        appState.updatePollTimer = setTimeout(poll, 350)
      } else if (st.state === 'ready' && st.readyToInstall) {
        appState.updateDownloading = false
        appState.updateReadyToInstall = true
        appState.updateStatusText = `已通过 SHA-256 校验（${dlMb} MB），可立即覆盖安装（保留全部本地记忆与模型）`
        renderSettingsSheet()
        showToast('增量更新包已就绪，请点击「立即安装更新」', 3500)
      } else {
        appState.updateDownloading = false
        appState.updateReadyToInstall = false
        appState.updateStatusText = st.error || (st.state === 'idle' ? '下载已取消' : '更新包未就绪，请重试')
        renderSettingsSheet()
        if (st.state === 'error' && st.error) showToast(st.error, 3500)
      }
    } catch {
      appState.updateDownloading = false
      renderSettingsSheet()
    }
  }
  appState.updatePollTimer = setTimeout(poll, 250)
}

function updateHud() {
  const dot = document.getElementById('jepa-dot')
  const badge = document.getElementById('jepa-badge')
  const brand = document.getElementById('brand-title')
  if (brand) brand.textContent = `${appState.byok.assistantName || '无相'} · Arupa`
  if (dot && badge) {
    if (appState.jepa.ready) {
      dot.classList.add('ready')
      badge.textContent = appState.lastLatencyMs > 0 ? `JEPA ${appState.lastLatencyMs.toFixed(1)}ms` : 'JEPA-v2.1'
    } else {
      dot.classList.remove('ready')
      badge.textContent = 'V4 · M3'
    }
  }
  updateComposerStrip()
  syncStarfieldLatents()
}

function isFeedNearBottom(feed) {
  if (!feed) return true
  const gap = (Number(feed.scrollHeight) || 0) - (Number(feed.scrollTop) || 0) - (Number(feed.clientHeight) || 0)
  return gap < 84
}

function updateScrollBottomBtn() {
  const feed = document.getElementById('chat-feed')
  const btn = document.getElementById('btn-scroll-bottom')
  if (!feed || !btn) return
  if (isFeedNearBottom(feed)) btn.classList.add('hidden')
  else btn.classList.remove('hidden')
}

function formatMessageMeta(m) {
  const parts = []
  if (m.meta) parts.push(m.meta)
  if (m.aborted) parts.push('已停止')
  if (m.usage && Number(m.usage.totalTokens) > 0) {
    const u = m.usage
    const cacheStr = Number(u.cachedTokens) > 0 ? ` · 缓存${u.cachedTokens}` : ''
    parts.push(`↑${u.promptTokens} ↓${u.completionTokens} · ${u.totalTokens} tok${cacheStr}`)
  } else if (m.estTokens > 0) {
    parts.push(`≈${m.estTokens} tok`)
  }
  return parts.join(' · ')
}

function buildAiBubbleNode(m, absIdx) {
  const extracted = extractThinkTags(m.text || '')
  const thoughtText = [m.reasoning || '', extracted.reasoning || ''].filter(Boolean).join('\n').trim()
  const bodyText = extracted.content || (thoughtText ? '' : (m.text || ''))

  const thoughtOpen = typeof m._userThoughtOpen === 'boolean' ? m._userThoughtOpen : false
  const secSuffix = m.thinkSec ? `${m.thinkSec}s · ` : ''
  const thoughtSummary = m.streaming && !bodyText
    ? `✦ 思考中 · ${secSuffix}${thoughtText.length} 字（点此展开思维链 / 点 ■ 停止）`
    : `✦ 已思考 ${secSuffix}${thoughtText.length} 字（点击展开思维链）`
  const thoughtEl = thoughtText
    ? el('details', {
        className: 'msg-thought',
        open: thoughtOpen,
        onToggle: (ev) => {
          m._userThoughtOpen = Boolean(ev?.currentTarget?.open ?? ev?.target?.open)
        },
      }, [
        el('summary', null, thoughtSummary),
        el('div', { className: 'msg-thought-body' }, thoughtText),
      ])
    : null

  const bodyEl = bodyText
    ? renderSafeMarkdownDom(bodyText)
    : el('div', { className: 'msg-content' }, [el('p', { className: 'md-p' }, m.streaming ? '…' : '')])

  const metaStr = formatMessageMeta(m)
  const metaEl = metaStr ? el('div', { className: 'msg-meta' }, metaStr) : null

  const actionsEl = m.streaming
    ? null
    : el('div', { className: 'msg-actions' }, [
        el('button', {
          className: 'mini-act',
          type: 'button',
          onClick: () => copyToClipboardSafe(bodyText || m.text || '', '已复制回复'),
        }, '复制'),
        el('button', {
          className: 'mini-act',
          type: 'button',
          onClick: () => regenerateFromTurn(absIdx),
        }, '重写'),
        el('button', {
          className: 'mini-act',
          type: 'button',
          onClick: () => deleteTurnAt(absIdx),
        }, '删除'),
      ])

  const footer = (metaEl || actionsEl)
    ? el('div', { className: 'msg-footer' }, [metaEl, actionsEl])
    : null

  return el('div', { className: 'msg-ai' }, [thoughtEl, bodyEl, footer])
}

function renderChat({ preserveScroll = false } = {}) {
  const feed = document.getElementById('chat-feed')
  if (!feed) return
  const wasNearBottom = preserveScroll ? isFeedNearBottom(feed) : true
  while (feed.firstChild) feed.removeChild(feed.firstChild)
  activeStreamRefs = null

  const total = appState.chatHistory.length
  const sliceStart = Math.max(0, total - 24)
  for (let i = sliceStart; i < total; i++) {
    const m = appState.chatHistory[i]
    if (m.role === 'user') {
      const showUserActs = appState.activeUserActionIdx === i
      const wrap = el('div', { className: 'msg-user-wrap' }, [
        el('div', {
          className: 'msg-user',
          onClick: () => {
            appState.activeUserActionIdx = appState.activeUserActionIdx === i ? -1 : i
            renderChat({ preserveScroll: true })
          },
        }, m.text),
        showUserActs
          ? el('div', { className: 'msg-user-actions' }, [
              el('button', {
                className: 'mini-act',
                type: 'button',
                onClick: (ev) => { ev.stopPropagation?.(); copyToClipboardSafe(m.text, '已复制提问') },
              }, '复制'),
              el('button', {
                className: 'mini-act',
                type: 'button',
                onClick: (ev) => {
                  ev.stopPropagation?.()
                  const inp = document.getElementById('chat-input')
                  if (inp) {
                    inp.value = m.text
                    autoGrowTextarea()
                    inp.focus?.()
                  }
                  appState.activeUserActionIdx = -1
                  renderChat({ preserveScroll: true })
                },
              }, '填入重编'),
              el('button', {
                className: 'mini-act',
                type: 'button',
                onClick: (ev) => { ev.stopPropagation?.(); deleteTurnAt(i) },
              }, '删除'),
            ])
          : null,
      ])
      feed.appendChild(wrap)
    } else {
      const aiNode = buildAiBubbleNode(m, i)
      feed.appendChild(aiNode)
      if (m.streaming) {
        activeStreamRefs = { idx: i, node: aiNode }
      }
    }
  }
  if (wasNearBottom) {
    feed.scrollTop = feed.scrollHeight
  }
  updateScrollBottomBtn()
}

function patchStreamingAiBubble(aiIdx) {
  const feed = document.getElementById('chat-feed')
  const m = appState.chatHistory[aiIdx]
  if (!feed || !m || !activeStreamRefs || activeStreamRefs.idx !== aiIdx) {
    return renderChat({ preserveScroll: true })
  }
  const nearBottom = isFeedNearBottom(feed)
  const prevScrollTop = Number(feed.scrollTop) || 0
  const nextNode = buildAiBubbleNode(m, aiIdx)
  if (typeof feed.replaceChild === 'function' && activeStreamRefs.node) {
    feed.replaceChild(nextNode, activeStreamRefs.node)
    activeStreamRefs.node = nextNode
  } else {
    renderChat({ preserveScroll: true })
    return
  }
  if (nearBottom) feed.scrollTop = feed.scrollHeight
  else feed.scrollTop = prevScrollTop
  updateScrollBottomBtn()
}

function buildPolarRingSvg(cVec = []) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 180 180')
  svg.setAttribute('width', '140')
  svg.setAttribute('height', '140')
  const cx = 90, cy = 90, rBase = 48
  const guide = document.createElementNS(ns, 'circle')
  guide.setAttribute('cx', String(cx))
  guide.setAttribute('cy', String(cy))
  guide.setAttribute('r', String(rBase))
  guide.setAttribute('fill', 'none')
  guide.setAttribute('stroke', 'rgba(232,224,208,0.16)')
  guide.setAttribute('stroke-width', '1')
  svg.appendChild(guide)
  const pts = []
  const dim = 32
  for (let i = 0; i < dim; i++) {
    const v = Number(cVec[i]) || 0
    const r = rBase + Math.max(-18, Math.min(26, v * 85))
    const a = (i / dim) * Math.PI * 2 - Math.PI / 2
    pts.push(`${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`)
  }
  const poly = document.createElementNS(ns, 'polygon')
  poly.setAttribute('points', pts.join(' '))
  poly.setAttribute('fill', 'rgba(212,175,106,0.14)')
  poly.setAttribute('stroke', '#d4af6a')
  poly.setAttribute('stroke-width', '1.4')
  svg.appendChild(poly)
  return svg
}

function renderObservatorySheet() {
  const body = document.getElementById('obs-body')
  if (!body) return
  while (body.firstChild) body.removeChild(body.firstChild)
  const d = appState.dispositionV4
  const j = appState.jepa

  const curMemMode = getAutoMemoryMode()
  const memSelect = el('select', {
    className: 'input',
    onChange: async (e) => {
      const nextMode = e.target.value
      appState.byok.autoMemoryMode = nextMode
      appState.byok.sterileMode = nextMode === 'off'
      if (nextMode !== 'smart') {
        if (appState.smartMemTimer) { clearTimeout(appState.smartMemTimer); appState.smartMemTimer = null }
        appState.smartMemBuffer = []
      }
      await invoke('save_byok_config', {
        config: {
          baseUrl: appState.byok.baseUrl,
          model: appState.byok.model,
          apiKey: null,
          clearApiKey: false,
          assistantName: appState.byok.assistantName,
          userName: appState.byok.userName,
          sterileMode: nextMode === 'off',
          autoMemoryMode: nextMode,
          temperature: appState.byok.temperature ?? 0.7,
          reasoningEffort: appState.byok.reasoningEffort || 'off',
          profileId: appState.byok.activeProviderId,
        },
      })
      const descMap = {
        smart: '已启用智能提炼（空闲 2 分钟低耗批处理 + 原话核验）',
        local: '已切换仅本地关键词记事（0 Token 零消耗）',
        off: '已关闭自动记录事实（仅手动记星尘）',
      }
      showToast(descMap[nextMode] || '已更新记忆提取方式', 2800)
    },
  }, [
    el('option', { value: 'smart', selected: curMemMode === 'smart' }, '智能提炼（推荐 · 空闲 2 分钟极省批处理）'),
    el('option', { value: 'local', selected: curMemMode === 'local' }, '仅本地关键词（0 Token）'),
    el('option', { value: 'off', selected: curMemMode === 'off' }, '关闭自动记录（纯净零打扰）'),
  ])

  body.appendChild(el('div', { className: 'block' }, [
    el('span', { className: 'block-k' }, '星核感知 · 自动从对话记忆事实'),
    el('span', { className: 'block-v' }, j.ready
      ? `端侧潜空间已在线（手机本地推理 ${appState.lastLatencyMs > 0 ? `${appState.lastLatencyMs.toFixed(1)} ms` : '就绪'} · 零额外流量）`
      : '轻量化代数模式运行中（可在「设定」拉取 147MB 端侧潜空间模型）'),
    memSelect,
    el('span', { className: 'hint' }, `后台记事与休眠累计消耗：${Number(d.bgTokensUsed) || 0} tok（默认关思考 · 智能批处理仅在空闲 2 分钟触发且强制原话核验防幻觉）`),
  ]))

  const ringWrap = el('div', { className: 'block', style: 'align-items:center;' }, [
    el('span', { className: 'block-k', style: 'align-self:flex-start;' }, `长期性格重心分布环 · 已沉淀 ${d.cPersonaState.count} 轮`),
    buildPolarRingSvg(d.cPersonaState.cPersona64),
  ])
  body.appendChild(ringWrap)

  body.appendChild(el('div', { className: 'block' }, [
    el('span', { className: 'block-k' }, '日常说话语感基底（常驻）'),
    el('span', { className: 'block-v' }, d.voiceRegisterBaseline || '尚未休眠提炼（聊满 6 轮可在下方一键提炼，或延续初见底色）'),
  ]))

  const clusters = Array.isArray(d.highTensionClusters) ? d.highTensionClusters : []
  body.appendChild(el('div', { className: 'block' }, [
    el('span', { className: 'block-k' }, `高张力情境接话姿态（已留存 ${clusters.length}/2 组）`),
    clusters.length
      ? el('div', null, clusters.map((c) => el('div', { className: 'block-v' }, `情境 #${c.clusterId}: ${c.postureDelta}`)))
      : el('span', { className: 'hint' }, '普通闲聊保持安静，仅遇烦恼吐槽或观点碰撞时精准触发。'),
  ]))

  body.appendChild(el('div', { className: 'row' }, [
    el('button', {
      className: 'btn btn-gold',
      type: 'button',
      onClick: runManualSleepDistill,
    }, '立即休眠复盘（提炼语感）'),
    el('button', {
      className: 'btn',
      type: 'button',
      onClick: () => runAbForkPreview(),
    }, '原生 vs V4 语感对比'),
  ]))

  body.appendChild(el('details', { className: 'tech-disclosure' }, [
    el('summary', null, '展开研究员白盒参数（V4 遥测）'),
    el('div', { className: 'tech-disclosure-body' }, [
      el('div', null, `Encoder/Pred: ${j.ready ? 'JEPA-v2.1 arm64 INT8+FP32' : 'Algebraic Fallback'}`),
      el('div', null, `慢向量维度: 64D ZCA whitened (M3 orth strip)`),
      el('div', null, `门控阈值: τ_high ∈ [0.38, 0.45] · Coreset-128 当前留存 ${appState.selfUtterances.length} 条`),
      el('div', null, `Auto-Adj v2: ${d.voiceRegisterBaseline ? `${d.voiceRegisterBaseline.length} 字` : '未生成'}`),
    ]),
  ]))
}

function renderFactsSheet() {
  const body = document.getElementById('facts-body')
  if (!body) return
  while (body.firstChild) body.removeChild(body.firstChild)

  const quickIn = el('input', {
    className: 'input',
    placeholder: '记下一件事，例：我常喝冰美式不加糖 / 我的猫叫煤球',
  })
  const subjIn = el('input', { className: 'input', placeholder: '主语（例：用户）' })
  const predIn = el('input', { className: 'input', placeholder: '属性（例：常喝咖啡）' })
  const objIn = el('input', { className: 'input', placeholder: '内容（例：冰美式不加糖）' })

  const saveTriple = async (s, p, o, quoteTxt, srcRef) => {
    const b64 = await encodeSemPassageBlobB64(`${s} ${p} ${o}`)
    await invoke('sqlite_upsert_fact', {
      subject: s,
      predicate: p,
      object: o,
      factType: 'fact',
      quote: quoteTxt,
      sourceRef: srcRef,
      importance: 0.75,
      pinned: false,
      semVecB64: b64,
    })
    appState.facts = await invoke('sqlite_list_facts', { includeArchived: false })
    updateHud()
    renderFactsSheet()
    showToast(b64 ? '已点亮新星尘（语义索引已生成）' : '已点亮新星尘')
  }

  body.appendChild(el('div', { className: 'block' }, [
    el('span', { className: 'block-k' }, '一键记下新事实'),
    quickIn,
    el('button', {
      className: 'btn btn-gold',
      type: 'button',
      onClick: async () => {
        const raw = quickIn.value.trim()
        const parsed = parseQuickFactText(raw)
        if (!parsed) return showToast('请输入至少几个字再保存')
        await saveTriple(parsed.subject, parsed.predicate, parsed.object, raw, 'mobile:quick')
      },
    }, '记入星尘库'),
    el('details', { className: 'tech-disclosure' }, [
      el('summary', null, '展开三格精细录入 & 技术参数'),
      el('div', { className: 'tech-disclosure-body' }, [
        subjIn, predIn, objIn,
        el('button', {
          className: 'btn',
          type: 'button',
          onClick: async () => {
            const s = subjIn.value.trim(), p = predIn.value.trim(), o = objIn.value.trim()
            if (!s || !p || !o) return showToast('请填全主语/属性/内容')
            await saveTriple(s, p, o, `${s}${p}：${o}`, 'mobile:manual')
          },
        }, '按三元组写入'),
        el('span', null, '存储引擎: SQLite v5 · 384D Float16 z_sem (768 B/条)，与性格流形物理隔离'),
      ]),
    ]),
  ]))

  if (!appState.facts.length) {
    body.appendChild(el('span', { className: 'hint' }, '暂无记忆星尘。'))
    return
  }
  for (const f of appState.facts) {
    body.appendChild(el('div', { className: 'block' }, [
      el('div', { className: 'row', style: 'justify-content:space-between;' }, [
        el('span', { className: 'block-k' }, `${f.pinned ? '★ 常驻核心' : '✦ 记忆星尘'} · 被唤起 ${f.recallCount ?? f.recall_count ?? 0} 次`),
        el('div', { className: 'row' }, [
          el('button', {
            className: 'btn',
            type: 'button',
            onClick: async () => {
              await invoke('sqlite_toggle_pin_or_archive', { id: f.id, mode: f.pinned ? 'unpin' : 'pin' })
              appState.facts = await invoke('sqlite_list_facts', { includeArchived: false })
              renderFactsSheet()
              updateHud()
            },
          }, f.pinned ? '取消常驻' : '置顶常驻'),
          el('button', {
            className: 'btn',
            type: 'button',
            onClick: async () => {
              await invoke('sqlite_toggle_pin_or_archive', { id: f.id, mode: 'archive' })
              appState.facts = await invoke('sqlite_list_facts', { includeArchived: false })
              renderFactsSheet()
              updateHud()
            },
          }, '归档'),
        ]),
      ]),
      el('span', { className: 'block-v' }, `${f.predicate}：${f.object}`),
      el('span', { className: 'hint' }, `原话：${f.quote}`),
    ]))
  }
}

function renderQuickModelSheet() {
  const body = document.getElementById('quick-model-body')
  if (!body) return
  while (body.firstChild) body.removeChild(body.firstChild)

  const providers = Array.isArray(appState.byok.providers) ? appState.byok.providers : []
  const activeProv = activeProviderObj()

  body.appendChild(el('div', { className: 'block' }, [
    el('span', { className: 'block-k' }, '已保存的供应商'),
    providers.length
      ? el('div', { className: 'row' }, providers.map((p) => el('button', {
          className: `provider-tab${p.id === appState.byok.activeProviderId ? ' is-active' : ''}`,
          type: 'button',
          onClick: async () => {
            try {
              const view = await invoke('select_provider_profile', { profileId: p.id, model: null, reasoningEffort: null })
              appState.byok = { ...appState.byok, ...view }
              updateHud()
              renderQuickModelSheet()
              showToast(`已切换至 ${p.name}`)
            } catch (e) {
              showToast(`切换失败: ${String(e?.message ?? e)}`)
            }
          },
        }, `${p.name}${p.hasApiKey ? '' : ' (未配Key)'}`)))
      : el('span', { className: 'hint' }, '暂无已保存供应商，请在「设定」添加。'),
  ]))

  const cachedModels = Array.isArray(activeProv?.cachedModels) ? activeProv.cachedModels : []
  body.appendChild(el('div', { className: 'block' }, [
    el('div', { className: 'row', style: 'justify-content:space-between;' }, [
      el('span', { className: 'block-k' }, `${activeProv?.name || '当前'} · 可用模型`),
      el('button', {
        className: 'btn btn-gold',
        type: 'button',
        disabled: Boolean(appState.modelFetchBusy),
        onClick: async () => {
          appState.modelFetchBusy = true
          renderQuickModelSheet()
          try {
            const res = await invoke('fetch_llm_models', {
              baseUrl: appState.byok.baseUrl,
              apiKey: null,
              profileId: activeProv?.id || null,
            })
            if (res?.byok) appState.byok = { ...appState.byok, ...res.byok }
            showToast(`已拉取 ${(res?.models || []).length} 个模型`)
          } catch (e) {
            showToast(`拉取失败: ${String(e?.message ?? e)}`, 3200)
          } finally {
            appState.modelFetchBusy = false
            updateHud()
            renderQuickModelSheet()
          }
        },
      }, appState.modelFetchBusy ? '正在拉取…' : '拉取模型列表'),
    ]),
    cachedModels.length
      ? el('div', { className: 'row' }, cachedModels.slice(0, 40).map((mId) => el('button', {
          className: `provider-tab${mId === appState.byok.model ? ' is-active' : ''}`,
          type: 'button',
          onClick: async () => {
            try {
              const view = await invoke('select_provider_profile', {
                profileId: activeProv?.id || appState.byok.activeProviderId,
                model: mId,
                reasoningEffort: null,
              })
              appState.byok = { ...appState.byok, ...view }
              updateHud()
              closeSheet('sheet-quick-model')
              showToast(`已切至模型 ${mId}`)
            } catch (e) {
              showToast(`切换失败: ${String(e?.message ?? e)}`)
            }
          },
        }, mId)))
      : el('span', { className: 'hint' }, '点击右上角「拉取模型列表」直接获取该供应商支持的所有模型，或前往「设定」手输。'),
  ]))

  body.appendChild(el('button', {
    className: 'btn',
    type: 'button',
    onClick: () => {
      closeSheet('sheet-quick-model')
      openSheet('sheet-settings')
      renderSettingsSheet()
    },
  }, '打开供应商与 API Key 详细设定…'))
}

function renderSettingsSheet() {
  const body = document.getElementById('settings-body')
  if (!body) return
  while (body.firstChild) body.removeChild(body.firstChild)

  const providers = Array.isArray(appState.byok.providers) ? appState.byok.providers : []
  const isNewMode = appState.editingProviderId === '__new__'
  const editProf = isNewMode
    ? null
    : (providers.find((p) => p.id === (appState.editingProviderId || appState.byok.activeProviderId)) || activeProviderObj())
  const draftPid = isNewMode ? '__new__' : (editProf?.id || appState.byok.activeProviderId || 'deepseek')
  if (appState.settingsDraft?.pid !== draftPid) {
    appState.settingsDraft = null
    appState.draftFetchedModels = []
  }
  const dr = appState.settingsDraft

  const nameIn = el('input', {
    className: 'input',
    value: dr ? dr.name : (isNewMode ? '' : (editProf?.name || 'DeepSeek')),
    placeholder: '例：DeepSeek / 中转站 / 火山方舟',
  })
  const baseIn = el('input', {
    className: 'input',
    value: dr ? dr.baseUrl : (isNewMode ? '' : (editProf?.baseUrl || appState.byok.baseUrl)),
    placeholder: 'https://api.deepseek.com/v1',
  })
  const modelIn = el('input', {
    className: 'input',
    value: dr ? dr.model : (isNewMode ? '' : (editProf?.model || appState.byok.model)),
    placeholder: 'deepseek-chat',
  })
  const keyIn = el('input', {
    className: 'input',
    type: 'password',
    value: dr ? dr.apiKey : '',
    placeholder: (!isNewMode && editProf?.hasApiKey)
      ? `已配置 (${editProf.apiKeyMasked}) · 留空保持不变`
      : 'sk-...',
  })

  const cachedList = appState.draftFetchedModels.length
    ? appState.draftFetchedModels
    : (Array.isArray(editProf?.cachedModels) ? editProf.cachedModels : [])
  const modelSelect = el('select', { className: 'select' }, [
    el('option', { value: '' }, cachedList.length ? `已缓存 ${cachedList.length} 个模型 — 点选填入` : '尚未拉取列表，可点右侧「拉取列表」'),
    ...cachedList.map((mId) => el('option', { value: mId, selected: mId === modelIn.value }, mId)),
  ])
  const curEffort = dr ? dr.effort : (editProf?.reasoningEffort || 'off')
  const effortSelect = el('select', { className: 'select' }, [
    el('option', { value: 'off', selected: curEffort === 'off' }, '关（默认标准响应，最快最省 Token）'),
    el('option', { value: 'low', selected: curEffort === 'low' }, '低（轻量思考）'),
    el('option', { value: 'medium', selected: curEffort === 'medium' }, '中（均衡思考）'),
    el('option', { value: 'high', selected: curEffort === 'high' }, '高（深度思考）'),
  ])
  const syncDraft = () => {
    appState.settingsDraft = {
      pid: draftPid,
      name: nameIn.value,
      baseUrl: baseIn.value,
      model: modelIn.value,
      apiKey: keyIn.value,
      effort: effortSelect.value,
    }
  }
  for (const inp of [nameIn, baseIn, modelIn, keyIn]) {
    inp.addEventListener('input', syncDraft)
  }
  effortSelect.addEventListener('change', syncDraft)
  modelSelect.addEventListener('change', () => {
    if (modelSelect.value) {
      modelIn.value = modelSelect.value
      syncDraft()
    }
  })

  const providerTabs = el('div', { className: 'row' }, [
    ...providers.map((p) => el('button', {
      className: `provider-tab${(!isNewMode && editProf?.id === p.id) ? ' is-active' : ''}`,
      type: 'button',
      onClick: () => {
        appState.editingProviderId = p.id
        appState.settingsDraft = null
        appState.draftFetchedModels = []
        renderSettingsSheet()
      },
    }, `${p.name}${p.id === appState.byok.activeProviderId ? ' ✓' : ''}`)),
    el('button', {
      className: `provider-tab${isNewMode ? ' is-active' : ''}`,
      type: 'button',
      onClick: () => {
        appState.editingProviderId = '__new__'
        appState.settingsDraft = null
        appState.draftFetchedModels = []
        renderSettingsSheet()
      },
    }, '＋ 新增供应商'),
  ])

  body.appendChild(el('div', { className: 'block' }, [
    el('span', { className: 'block-k' }, '多供应商管理 & BYOK 模型直连（密钥仅存本机私有目录）'),
    providerTabs,
    el('div', { className: 'row' }, [
      el('button', {
        className: 'btn',
        type: 'button',
        onClick: () => { nameIn.value = 'DeepSeek'; baseIn.value = 'https://api.deepseek.com/v1'; modelIn.value = 'deepseek-chat'; syncDraft() },
      }, 'DeepSeek'),
      el('button', {
        className: 'btn',
        type: 'button',
        onClick: () => { nameIn.value = 'Gemini'; baseIn.value = 'https://generativelanguage.googleapis.com/v1beta/openai'; modelIn.value = 'gemini-2.5-flash'; syncDraft() },
      }, 'Gemini OpenAI'),
      el('button', {
        className: 'btn',
        type: 'button',
        onClick: () => { nameIn.value = 'OpenAI'; baseIn.value = 'https://api.openai.com/v1'; modelIn.value = 'gpt-4o-mini'; syncDraft() },
      }, 'OpenAI'),
    ]),
    el('div', { className: 'field' }, [el('label', null, '供应方名称'), nameIn]),
    el('div', { className: 'field' }, [el('label', null, 'Base URL'), baseIn]),
    el('div', { className: 'field' }, [
      el('label', null, 'Model（可手输，也可从服务器拉取后下拉点选）'),
      el('div', { className: 'row' }, [
        el('div', { style: 'flex:1;min-width:160px;' }, modelIn),
        el('button', {
          className: 'btn',
          type: 'button',
          disabled: Boolean(appState.modelFetchBusy),
          onClick: async () => {
            syncDraft()
            appState.modelFetchBusy = true
            renderSettingsSheet()
            try {
              const res = await invoke('fetch_llm_models', {
                baseUrl: appState.settingsDraft.baseUrl.trim(),
                apiKey: appState.settingsDraft.apiKey.trim() || null,
                profileId: isNewMode ? null : (editProf?.id || null),
              })
              if (res?.byok) appState.byok = { ...appState.byok, ...res.byok }
              const list = Array.isArray(res?.models) ? res.models : []
              appState.draftFetchedModels = list
              showToast(`已拉取 ${list.length} 个可用模型`)
              if (list.length && !appState.settingsDraft.model.trim()) {
                appState.settingsDraft.model = list[0]
              }
            } catch (e) {
              showToast(`拉取模型失败: ${String(e?.message ?? e)}`, 3400)
            } finally {
              appState.modelFetchBusy = false
              renderSettingsSheet()
            }
          },
        }, appState.modelFetchBusy ? '拉取中…' : '拉取列表'),
      ]),
      cachedList.length ? modelSelect : null,
    ]),
    el('div', { className: 'field' }, [el('label', null, 'API Key'), keyIn]),
    el('div', { className: 'field' }, [el('label', null, '默认思考等级（不支持时自动安全回退）'), effortSelect]),
    el('div', { className: 'row' }, [
      el('button', {
        className: 'btn btn-gold',
        type: 'button',
        onClick: async () => {
          try {
            const view = await invoke('save_byok_config', {
              config: {
                baseUrl: baseIn.value.trim(),
                model: modelIn.value.trim(),
                apiKey: keyIn.value.trim() || null,
                clearApiKey: false,
                assistantName: appState.byok.assistantName,
                userName: appState.byok.userName,
                sterileMode: getAutoMemoryMode() === 'off',
                autoMemoryMode: getAutoMemoryMode(),
                temperature: appState.byok.temperature ?? 0.7,
                reasoningEffort: effortSelect.value,
                profileId: isNewMode ? null : (editProf?.id || null),
                providerName: nameIn.value.trim() || null,
              },
            })
            appState.byok = { ...appState.byok, ...view }
            appState.editingProviderId = view.activeProviderId
            appState.settingsDraft = null
            appState.draftFetchedModels = []
            keyIn.value = ''
            updateHud()
            renderSettingsSheet()
            showToast('已保存并启用该供应商配置')
          } catch (e) {
            showToast(`保存失败: ${String(e?.message ?? e)}`, 3500)
          }
        },
      }, '保存并启用'),
      (!isNewMode && editProf?.hasApiKey) ? el('button', {
        className: 'btn',
        type: 'button',
        onClick: async () => {
          const view = await invoke('save_byok_config', {
            config: {
              baseUrl: editProf.baseUrl,
              model: editProf.model,
              apiKey: null,
              clearApiKey: true,
              assistantName: appState.byok.assistantName,
              userName: appState.byok.userName,
              sterileMode: getAutoMemoryMode() === 'off',
              autoMemoryMode: getAutoMemoryMode(),
              temperature: appState.byok.temperature ?? 0.7,
              reasoningEffort: editProf.reasoningEffort || 'off',
              profileId: editProf.id,
              providerName: editProf.name,
              preserveActive: true,
            },
          })
          appState.byok = { ...appState.byok, ...view }
          appState.settingsDraft = null
          updateHud()
          renderSettingsSheet()
          showToast('已清除该供应商本地 Key')
        },
      }, '清除 Key') : null,
      (!isNewMode && providers.length > 1 && editProf) ? el('button', {
        className: 'btn btn-danger',
        type: 'button',
        onClick: async () => {
          try {
            const view = await invoke('delete_provider_profile', { profileId: editProf.id })
            appState.byok = { ...appState.byok, ...view }
            appState.editingProviderId = view.activeProviderId
            updateHud()
            renderSettingsSheet()
            showToast('已删除供应商配置')
          } catch (e) {
            showToast(String(e?.message ?? e))
          }
        },
      }, '删除配置') : null,
    ]),
  ]))

  const j = appState.jepa
  const giteeBtn = el('button', {
    id: 'btn-dl-gitee',
    className: 'btn btn-gold',
    type: 'button',
    disabled: Boolean(appState.modelDownloadBusy),
  }, appState.modelDownloadBusy && appState.modelDownloadTarget === 'btn-dl-gitee'
    ? (appState.modelDownloadText || '正在拉取模型…')
    : '从 Gitee 国内源拉取端侧模型 (推荐)')
  const ghBtn = el('button', {
    id: 'btn-dl-gh',
    className: 'btn',
    type: 'button',
    disabled: Boolean(appState.modelDownloadBusy),
  }, appState.modelDownloadBusy && appState.modelDownloadTarget === 'btn-dl-gh'
    ? (appState.modelDownloadText || '正在拉取模型…')
    : 'GitHub 备用源')

  const runModelDownload = async (encSrc, base, label, btnId) => {
    if (appState.modelDownloadBusy) return
    appState.modelDownloadBusy = true
    appState.modelDownloadTarget = btnId
    appState.modelDownloadText = `正在连接 ${label}…`
    try {
      renderSettingsSheet()
      showToast(`正在从 ${label} 后台拉取端侧潜空间模型 (~147 MB)…`, 5000)
      const res = await downloadJepaModelsOnAndroid(
        encSrc,
        `${base}/arupa_jepa_v4_predictor.onnx`,
        `${base}/tokenizer.json`,
        (st) => {
          const stage = st?.downloadStage ? ` · ${st.downloadStage}` : ''
          const txt = `正在拉取 ${Number(st?.downloadedMb || 0).toFixed(1)} MB${stage}…`
          appState.modelDownloadText = txt
          const curBtn = document.getElementById(btnId)
          if (curBtn) curBtn.textContent = txt
        },
      )
      appState.jepa = getJepaStatus()
      updateHud()
      showToast(res.ok ? '端侧模型已安装就绪' : (res.error || '下载失败'), 4000)
    } finally {
      appState.modelDownloadBusy = false
      appState.modelDownloadTarget = ''
      appState.modelDownloadText = ''
      renderSettingsSheet()
    }
  }
  giteeBtn.addEventListener('click', () => runModelDownload(
    [
      `${GITEE_RELEASE_BASE}/arupa_jepa_v4_multihead_int8.onnx.part1`,
      `${GITEE_RELEASE_BASE}/arupa_jepa_v4_multihead_int8.onnx.part2`,
    ],
    GITEE_RELEASE_BASE,
    'Gitee 国内源',
    'btn-dl-gitee',
  ))
  ghBtn.addEventListener('click', () => runModelDownload(
    `${RELEASE_BASE}/arupa_jepa_v4_multihead_int8.onnx`,
    RELEASE_BASE,
    'GitHub 源',
    'btn-dl-gh',
  ))
  body.appendChild(el('div', { className: 'block' }, [
    el('span', { className: 'block-k' }, '端侧潜空间本地运行时'),
    el('span', { className: 'block-v' }, j.ready
      ? `已就绪 · 本地权重 ${Number(j.modelSizeMb || 147.4).toFixed(1)} MB · arm64 CPU`
      : '尚未就绪（若使用轻量包，可直接从 Gitee 国内源一键拉取 147MB 本地潜空间模型）'),
    !j.ready ? el('div', { className: 'row' }, [giteeBtn, ghBtn]) : null,
  ]))

  const locked = Boolean(appState.rollLock?.locked || (appState.coreMd && appState.coreMd.trim()))
  const resetBox = el('div', { className: 'block', style: 'border-color:rgba(248,113,113,0.32);' }, [
    el('span', { className: 'block-k', style: 'color:var(--danger);' }, '先天底色锁定与恢复出厂人设'),
    el('span', { className: 'hint' }, locked ? '当前已锁定（仅在二次确认重置后可重新抽取 ROLL）。' : '当前尚未建角，可打开初见抽卡。'),
    !locked
      ? el('button', {
          className: 'btn btn-gold',
          type: 'button',
          onClick: () => { closeSheet('sheet-settings'); openSheet('sheet-onboarding'); renderOnboardingSheet() },
        }, '打开初见 ROLL 设定')
      : (appState.resetChallenge
          ? el('div', { className: 'row' }, [
              el('span', { className: 'hint', style: 'color:var(--danger);' }, appState.resetChallenge.warning),
              el('button', {
                className: 'btn btn-danger',
                type: 'button',
                onClick: async () => {
                  const res = await invoke('reset_factory_persona_native', { confirmToken: appState.resetChallenge.confirmToken })
                  appState.resetChallenge = null
                  if (res.ok) {
                    await bootstrap()
                    closeSheet('sheet-settings')
                    openSheet('sheet-onboarding')
                    renderOnboardingSheet()
                    showToast('已备份人设并恢复出厂（记忆星尘完整保留）')
                  } else {
                    renderSettingsSheet()
                    showToast(res.error || '重置失败')
                  }
                },
              }, '确认清空并解锁 ROLL'),
              el('button', {
                className: 'btn',
                type: 'button',
                onClick: () => { appState.resetChallenge = null; renderSettingsSheet() },
              }, '取消'),
            ])
          : el('button', {
              className: 'btn btn-danger',
              type: 'button',
              onClick: async () => {
                const res = await invoke('reset_factory_persona_native', { confirmToken: null })
                if (res.code === 'CONFIRMATION_REQUIRED') {
                  appState.resetChallenge = res
                  renderSettingsSheet()
                }
              },
            }, '恢复出厂人设…')),
  ])
  body.appendChild(resetBox)

  const verInfo = readAndroidVersionInfo()
  const updInfo = appState.updateInfo
  const updBox = el('div', { className: 'block' }, [
    el('span', { className: 'block-k' }, '版本与增量更新'),
    el('span', { className: 'block-v' }, `当前版本：v${verInfo.versionName}（code ${verInfo.versionCode}）`),
    el('span', { id: 'update-status-line', className: 'hint' }, appState.updateStatusText
      || '轻量增量包约 ~16 MB，覆盖安装完整保留本地记忆数据库、API 密钥与已下载的 147MB 潜空间模型。'),
    updInfo?.notes ? el('span', { className: 'hint' }, `更新说明：${updInfo.notes}`) : null,
    el('div', { className: 'row' }, [
      el('button', {
        className: 'btn',
        type: 'button',
        disabled: Boolean(appState.updateBusy || appState.updateDownloading),
        onClick: () => { checkForAppUpdate({ silent: false }) },
      }, appState.updateBusy ? '正在检查…' : '检查更新'),
      (updInfo?.hasUpdate && !appState.updateReadyToInstall) ? el('button', {
        className: 'btn btn-gold',
        type: 'button',
        disabled: Boolean(appState.updateDownloading),
        onClick: startAndroidApkUpdate,
      }, appState.updateDownloading ? '正在下载…' : `下载增量包 (~${Math.max(1, Math.round((Number(updInfo.liteBytes) || 16 * 1024 * 1024) / 1048576))} MB)`) : null,
      appState.updateReadyToInstall ? el('button', {
        className: 'btn btn-gold',
        type: 'button',
        onClick: () => {
          try {
            const raw = window.ArupaJepaNative?.installDownloadedUpdateApk?.()
            const r = raw ? JSON.parse(raw) : { ok: false, error: '当前端不支持直装' }
            if (!r.ok) showToast(r.error || '调起安装器失败', 3500)
          } catch (e) {
            showToast(String(e?.message ?? e), 3500)
          }
        },
      }, '立即安装更新') : null,
    ]),
  ])
  body.appendChild(updBox)
}

function renderOnboardingSheet() {
  const body = document.getElementById('onboarding-body')
  if (!body) return
  while (body.firstChild) body.removeChild(body.firstChild)

  const aIn = el('input', { className: 'input', value: appState.byok.assistantName || '无相' })
  const uIn = el('input', { className: 'input', value: appState.byok.userName || '你' })
  const customAnchor = el('input', { className: 'input', placeholder: '留空则按左侧 ROLL 原型生成；填写则走手工底色' })
  const rp = appState.rolledPreview || rollTemperamentSeed(Date.now())
  appState.rolledPreview = rp

  body.appendChild(el('div', { className: 'block' }, [
    el('span', { className: 'block-k' }, `二十面体先天底色采样 · ${rp.title}（T0=${rp.T0} · γ0=${rp.gamma0}）`),
    el('span', { className: 'block-v' }, rp.previewDescription),
    el('span', { className: 'hint' }, `语感倾向：${rp.suggestedTone}`),
    el('div', { className: 'row' }, [
      el('button', {
        className: 'btn',
        type: 'button',
        onClick: () => {
          appState.rolledPreview = rollTemperamentSeed(Math.floor(Math.random() * 1e9))
          renderOnboardingSheet()
        },
      }, '重新 ROLL'),
    ]),
  ]))

  body.appendChild(el('div', { className: 'block' }, [
    el('div', { className: 'field' }, [el('label', null, 'TA 的名字'), aIn]),
    el('div', { className: 'field' }, [el('label', null, '对你的称呼'), uIn]),
    el('div', { className: 'field' }, [el('label', null, '或手工定调一句话底色（可选）'), customAnchor]),
    el('button', {
      className: 'btn btn-gold',
      type: 'button',
      onClick: async () => {
        const aName = aIn.value.trim() || '无相'
        const uName = uIn.value.trim() || '你'
        const custom = customAnchor.value.trim()
        const coreMd = custom
          ? `<!-- generated-by: dsh-arupa:genesis -->\n# CORE\n\n关系定位：${custom}。\n`
          : `<!-- generated-by: dsh-arupa:genesis -->\n# CORE\n\n关系定位：${aName}以「${rp.title}」底色与${uName}自然对话协作。\n语感基底：${rp.suggestedTone}。\n`
        const lockJson = JSON.stringify({
          version: 1,
          locked: true,
          reason: custom ? 'manual-genesis' : 'roll-applied',
          archetypeId: custom ? 'manual' : rp.archetypeId,
          T0: rp.T0,
          gamma0: rp.gamma0,
        }, null, 2)
        appState.byok.assistantName = aName
        appState.byok.userName = uName
        appState.coreMd = coreMd
        appState.rollLock = JSON.parse(lockJson)
        if (!custom && !appState.dispositionV4.voiceRegisterBaseline) {
          appState.dispositionV4.voiceRegisterBaseline = sanitizeAutoAdjV2(rp.suggestedTone) || ''
        }
        await invoke('save_byok_config', {
          config: {
            baseUrl: appState.byok.baseUrl,
            model: appState.byok.model,
            apiKey: null,
            clearApiKey: false,
            assistantName: aName,
            userName: uName,
            sterileMode: getAutoMemoryMode() === 'off',
            autoMemoryMode: getAutoMemoryMode(),
            temperature: appState.byok.temperature ?? 0.7,
            reasoningEffort: appState.byok.reasoningEffort || 'off',
            profileId: appState.byok.activeProviderId,
          },
        })
        await invoke('write_workspace_file', { relPath: 'IDENTITY/CORE.md', content: coreMd })
        await invoke('write_workspace_file', { relPath: 'RUNTIME/state/persona-roll-lock.json', content: lockJson })
        await persistV4Files()
        updateHud()
        closeSheet('sheet-onboarding')
        showToast('先天底色已锁定')
      },
    }, '确认并锁定底色'),
  ]))
}

async function persistV4Files() {
  await invoke('write_workspace_file', {
    relPath: 'RUNTIME/state/latent-v4-disposition.json',
    content: JSON.stringify(appState.dispositionV4),
  })
  await invoke('write_workspace_file', {
    relPath: 'RUNTIME/state/latent-self-utterances.json',
    content: JSON.stringify({ version: 2, items: appState.selfUtterances }),
  })
  await invoke('write_workspace_file', {
    relPath: 'RUNTIME/state/latent-state.json',
    content: JSON.stringify({ version: 2, state: appState.latentState }),
  })
}

async function persistChatHistory() {
  await invoke('write_workspace_file', {
    relPath: 'RUNTIME/state/chat-history.json',
    content: JSON.stringify(appState.chatHistory.slice(-40)),
  })
}

async function runManualSleepDistill() {
  if (!appState.byok.hasApiKey) return showToast('需先在「设定」填入 API Key 才能执行休眠复盘')
  if (appState.distillBusy) return showToast('正在执行休眠复盘，请稍候…')
  const v4Pool = appState.selfUtterances.filter((it) => Array.isArray(it.zPredW) && it.zPredW.length === 32)
  if (v4Pool.length < 6) return showToast(`需累积至少 6 轮干净日常回复才能提炼（当前 ${v4Pool.length} 轮）`)
  const cls = clusterHighTensionSituations(v4Pool, { k: 3, seed: 42 })
  if (!cls.ok) return showToast('聚簇样本不足')
  appState.distillBusy = true
  try {
    showToast('正在静默复盘日常语感与高张力接话姿态…', 4000)
    const adjPrompt = buildAutoAdjV2Prompt(v4Pool.slice(-12).map((it) => ({ q: it.promptText || '', a: it.text })))
    const rawAdj = unwrapLlmOnce(await invoke('call_llm_once', {
      baseUrl: appState.byok.baseUrl,
      model: appState.byok.model,
      prompt: adjPrompt,
      maxTokens: 96,
      temperature: 0.2,
    }))
    const cleanAdj = sanitizeAutoAdjV2(rawAdj)
    if (cleanAdj) appState.dispositionV4.voiceRegisterBaseline = cleanAdj
    appState.dispositionV4.allCentroids32 = cls.allCentroids32
    const nextClusters = []
    for (const hc of cls.retainedClusters) {
      const negs = cls.clusters.filter((c) => c.clusterId !== hc.clusterId).flatMap((c) => c.samples.slice(0, 2))
      const p = buildHighTensionDeltaPrompt(hc.samples, negs.slice(0, 4))
      const rawDel = unwrapLlmOnce(await invoke('call_llm_once', {
        baseUrl: appState.byok.baseUrl,
        model: appState.byok.model,
        prompt: p,
        maxTokens: 64,
        temperature: 0.2,
      }))
      const cleanDel = sanitizePostureMicroShift(rawDel)
      if (cleanDel) {
        nextClusters.push({
          clusterId: hc.clusterId,
          highTensionRatio: hc.highTensionRatio,
          centroid32: hc.centroid32,
          postureDelta: cleanDel,
        })
      }
    }
    if (nextClusters.length) appState.dispositionV4.highTensionClusters = nextClusters
    await persistV4Files()
    renderObservatorySheet()
    showToast(cleanAdj ? `复盘完成：${cleanAdj}` : '已更新高张力姿态')
  } catch (err) {
    showToast(`复盘失败: ${String(err?.message ?? err)}`, 3500)
  } finally {
    appState.distillBusy = false
  }
}

async function runAbForkPreview() {
  if (!appState.byok.hasApiKey) return showToast('请先在「设定」填入 BYOK API Key')
  if (appState.forkBusy) return showToast('正在生成平行分叉对照，请稍候…')
  const q = appState.chatHistory.slice().reverse().find((m) => m.role === 'user')?.text || '今天加班好累，不知道怎么收尾。'
  const baseSys = appState.coreMd || '保持自然对话。'
  const tail = composeV4DynamicC2Tail({
    slicesSuffix: '',
    voiceRegisterBaseline: appState.dispositionV4.voiceRegisterBaseline,
    firedPostureDelta: appState.dispositionV4.highTensionClusters[0]?.postureDelta || '',
  })
  appState.forkBusy = true
  try {
    showToast('正在生成 A/B 平行分叉对照…', 4000)
    const [resA, resB] = await Promise.all([
      invoke('call_llm_once', {
        baseUrl: appState.byok.baseUrl,
        model: appState.byok.model,
        prompt: `${baseSys}\n\n用户说：${q}`,
        maxTokens: 180,
        temperature: 0.7,
      }),
      invoke('call_llm_once', {
        baseUrl: appState.byok.baseUrl,
        model: appState.byok.model,
        prompt: `${baseSys}\n\n${tail}\n\n用户说：${q}`,
        maxTokens: 180,
        temperature: 0.7,
      }),
    ])
    const rawA = unwrapLlmOnce(resA)
    const rawB = unwrapLlmOnce(resB)
    await persistV4Files()
    const body = document.getElementById('obs-body')
    body?.appendChild(el('div', { className: 'block', style: 'border-color:rgba(92,225,230,0.35);' }, [
      el('span', { className: 'block-k' }, `分叉对比（问句：${q.slice(0, 24)}）`),
      el('span', { className: 'block-v' }, `[原生无尾部注入]\n${rawA}`),
      el('span', { className: 'block-v' }, `[V4 语感基底]\n${rawB}`),
    ]))
  } catch (err) {
    showToast(`分叉对照失败: ${String(err?.message ?? err)}`, 3500)
  } finally {
    appState.forkBusy = false
  }
}

async function backfillMissingFactVectors() {
  if (appState.backfillRunning || !appState.jepa.ready) return
  appState.backfillRunning = true
  try {
    for (const f of appState.facts) {
      if (f.semVecB64) continue
      const triple = `${f.subject} ${f.predicate} ${f.object}`
      const b64 = await encodeSemPassageBlobB64(triple)
      if (b64) {
        f.semVecB64 = b64
        f._semVec384 = decodeSemBlobB64(b64)
        await invoke('sqlite_set_semantic_vec', { id: f.id, semVecB64: b64 })
      }
    }
    syncStarfieldLatents()
  } catch {
    // non-fatal background backfill
  } finally {
    appState.backfillRunning = false
  }
}

async function recallSemFacts(query) {
  const qVec = await encodeSemQueryB64(query)
  const qLower = query.toLowerCase()
  const scored = []
  const hitIds = []
  const scoresById = Object.create(null)
  let hasUnembedded = false
  for (const f of appState.facts) {
    const triple = `${f.subject} ${f.predicate} ${f.object}`
    const lex = triple.toLowerCase().includes(qLower) || qLower.split(/\s+/).some((w) => w.length >= 2 && triple.toLowerCase().includes(w))
    let cos = null
    if (qVec && f.semVecB64) {
      const fVec = f._semVec384 || (f._semVec384 = decodeSemBlobB64(f.semVecB64))
      if (fVec) cos = cosineUnit(qVec, fVec)
    } else if (qVec && !f.semVecB64) {
      hasUnembedded = true
    }
    const semNorm = cos !== null ? Math.max(0, cos) : 0
    scoresById[f.id] = Math.max(lex ? 0.55 : 0, semNorm)
    const passes = lex || f.pinned || (cos !== null && cos >= 0.35)
    if (passes) {
      const sc = (lex ? 0.45 : 0) + (f.pinned ? 0.25 : 0) + semNorm * 0.65
      scored.push({ f, sc })
    }
  }
  if (hasUnembedded) {
    setTimeout(() => { backfillMissingFactVectors() }, 0)
  }
  scored.sort((a, b) => b.sc - a.sc)
  const top = scored.slice(0, 4).map((x) => x.f)
  for (const t of top) hitIds.push(t.id)
  if (hitIds.length) {
    await invoke('sqlite_reinforce_facts', { ids: hitIds })
    for (const f of top) {
      f.recallCount = (Number(f.recallCount ?? f.recall_count) || 0) + 1
    }
  }
  return { top, hitIds, scoresById, usedSem: Boolean(qVec) }
}

async function maybeAutoExtractFactInBackground(query) {
  if (getAutoMemoryMode() !== 'local') return false
  const clean = String(query ?? '').trim()
  if (clean.length < 4 || clean.length > 48 || /[？?]$/.test(clean)) return false
  if (!/(?:我|平时|习惯|最爱|喜欢|讨厌|不吃|养了|住在|我的[^的]{1,6}(?:叫|是))/.test(clean)) return false
  const parsed = parseQuickFactText(clean)
  if (!parsed || parsed.predicate === '日常备注' || !parsed.object || parsed.object.length < 2) return false
  const dup = appState.facts.some((f) => String(f.object || '').includes(parsed.object) || clean === f.quote)
  if (dup) return false
  try {
    const b64 = await encodeSemPassageBlobB64(`${parsed.subject} ${parsed.predicate} ${parsed.object}`)
    await invoke('sqlite_upsert_fact', {
      subject: parsed.subject,
      predicate: parsed.predicate,
      object: parsed.object,
      factType: 'fact',
      quote: clean,
      sourceRef: 'mobile:auto-note',
      importance: 0.70,
      pinned: false,
      semVecB64: b64,
    })
    appState.facts = await invoke('sqlite_list_facts', { includeArchived: false })
    return true
  } catch {
    return false
  }
}

export async function flushSmartFactIdleExtract() {
  if (appState.smartMemTimer) {
    clearTimeout(appState.smartMemTimer)
    appState.smartMemTimer = null
  }
  if (getAutoMemoryMode() !== 'smart' || appState.smartMemExtracting) return 0
  if (appState.busy) {
    if (appState.smartMemBuffer.length > 0) {
      appState.smartMemTimer = setTimeout(() => {
        appState.smartMemTimer = null
        flushSmartFactIdleExtract()
      }, 30_000)
    }
    return 0
  }
  if (!appState.byok.hasApiKey || appState.smartMemBuffer.length === 0) return 0
  const batch = appState.smartMemBuffer.slice(0, 4)
  const dialogueTxt = batch.map((t, idx) => `[${idx + 1}] 用户: ${t.user}\n助手: ${t.assistant.slice(0, 120)}`).join('\n')
  const prompt = [
    '你是冷静克制的记忆记录员。请仅从以下【用户】发言中提取值得长期记住的条目，最多 3 条；没有明确内容时返回 []：',
    '1) 客观个人事实/偏好（饮食偏好、作息、宠物、居住地、忌口、工作习惯等，type="fact" 或 "preference"）；',
    '2) 强烈情感转折、严肃价值观/哲学感悟、标志性共同经历或关系里程碑（type="episode" 或 "relation"，里程碑 importance 可给 0.95）。',
    '每条必须是 JSON 对象 {"subject":"用户","predicate":"属性","object":"具体内容","type":"fact","quote":"原文逐字片段(>=4字)","importance":0.75}，严禁编造 quote！仅输出合法 JSON 数组。',
    dialogueTxt,
  ].join('\n\n')
  appState.smartMemExtracting = true
  try {
    const rawOut = unwrapLlmOnce(await invoke('call_llm_once', {
      baseUrl: appState.byok.baseUrl,
      model: appState.byok.model,
      prompt,
      maxTokens: 320,
      temperature: 0.1,
    }))
    appState.smartMemBuffer.splice(0, batch.length)
    const m = rawOut.match(/\[[\s\S]*\]/)
    if (!m) {
      await persistV4Files()
      return 0
    }
    const items = JSON.parse(m[0])
    if (!Array.isArray(items)) {
      await persistV4Files()
      return 0
    }
    let savedCount = 0
    for (const it of items.slice(0, 3)) {
      const subj = String(it?.subject || '用户').trim().slice(0, 20) || '用户'
      const pred = String(it?.predicate || '').trim().slice(0, 24)
      const obj = String(it?.object || '').trim().slice(0, 64)
      const quote = String(it?.quote || '').trim()
      // 严苛原话校验：quote 必须 >= 4 字且在单条用户发言中逐字出现，绝不跨轮拼接或幻觉入库
      if (!pred || !obj || quote.length < 4 || !batch.some((t) => t.user.includes(quote))) continue
      const dup = appState.facts.some((f) => String(f.object || '') === obj || (f.quote && f.quote === quote))
      if (dup) continue
      const b64 = await encodeSemPassageBlobB64(`${subj} ${pred} ${obj}`)
      const imp = Math.max(0.4, Math.min(0.95, Number(it?.importance) || 0.72))
      const validTypes = new Set(['fact', 'preference', 'episode', 'relation'])
      const rawType = String(it?.type || '').trim().toLowerCase()
      const factType = validTypes.has(rawType) ? rawType : 'fact'
      await invoke('sqlite_upsert_fact', {
        subject: subj,
        predicate: pred,
        object: obj,
        factType,
        quote,
        sourceRef: 'mobile:smart-idle',
        importance: imp,
        pinned: false,
        semVecB64: b64,
      })
      savedCount += 1
    }
    if (savedCount > 0) {
      appState.facts = await invoke('sqlite_list_facts', { includeArchived: false })
      showToast(`空闲智能提炼：已记下 ${savedCount} 条新事实`, 2200)
    }
    await persistV4Files()
    return savedCount
  } catch {
    try { await persistV4Files() } catch { /* ignore */ }
    return 0
  } finally {
    appState.smartMemExtracting = false
  }
}

function scheduleSmartFactIdleExtract(query, reply) {
  if (getAutoMemoryMode() !== 'smart') return
  const u = String(query ?? '').trim()
  if (u.length < 4) return
  appState.smartMemBuffer.push({ user: u.slice(0, 240), assistant: String(reply ?? '').slice(0, 200) })
  if (appState.smartMemBuffer.length > 6) appState.smartMemBuffer.shift()
  if (appState.smartMemTimer) clearTimeout(appState.smartMemTimer)
  appState.smartMemTimer = setTimeout(() => {
    appState.smartMemTimer = null
    flushSmartFactIdleExtract()
  }, 120_000)
}

export function buildChatMessagesForTurn({
  coreMd = '',
  priorHistory = [],
  query = '',
  factCard = '',
  c2Tail = '',
} = {}) {
  const messages = []
  if (typeof coreMd === 'string' && coreMd.trim()) {
    messages.push({ role: 'system', content: coreMd })
  }
  const hist = Array.isArray(priorHistory) ? priorHistory : []
  for (const m of hist) {
    const rawTxt = typeof m?.text === 'string' ? m.text.trim() : ''
    const txt = m?.role === 'assistant' ? extractThinkTags(rawTxt).content.trim() : rawTxt
    if (!txt) continue
    if (
      m.role === 'assistant'
      && (
        txt.startsWith('[请求未完成]')
        || txt === '（已停止生成）'
        || txt.startsWith('（思考过程耗尽')
        || txt.startsWith('（模型仅返回了思考草稿')
      )
    ) continue
    const role = m.role === 'assistant' ? 'assistant' : 'user'
    const last = messages[messages.length - 1]
    if (last && last.role === role) {
      last.content = `${last.content}\n${txt}`
    } else {
      messages.push({ role, content: txt })
    }
  }
  const dynamicBlocks = [factCard, c2Tail].map((s) => String(s ?? '').trim()).filter(Boolean)
  if (dynamicBlocks.length > 0) {
    messages.push({
      role: 'system',
      content: `[无相引擎后台潜态上下文 · 系统自动注入，非用户发言；仅作内部记忆与语感校准，严禁当作用户粘贴内容或在回复中提及本标签]\n\n${dynamicBlocks.join('\n\n')}`,
    })
  }
  const qStr = String(query ?? '')
  const tail = messages[messages.length - 1]
  if (tail && tail.role === 'user') {
    tail.content = `${tail.content}\n${qStr}`
  } else {
    messages.push({ role: 'user', content: qStr })
  }
  return messages
}

async function executeTurn(query, { aiInsertIndex = null, userIndex = null } = {}) {
  appState.busy = true
  appState.cancelRequested = false
  appState.activeUserActionIdx = -1
  appState.reqSeq = (appState.reqSeq || 0) + 1
  const reqId = `req-${Date.now()}-${appState.reqSeq}`
  appState.activeRequestId = reqId
  updateSendButtonState()
  starfield.setState({ collapse: 0.62, tokenPulse: 0.7 })

  let unlisten = () => {}
  let aiIdx = -1
  try {
    const userPos = Number.isInteger(userIndex) ? userIndex : (appState.chatHistory.length - 1)
    const histTexts = appState.chatHistory.slice(Math.max(0, userPos - 3), userPos).map((m) => m.text).filter(Boolean)

    const stepRes = stepLatentState(appState.latentState, query, { now: Date.now() })
    appState.latentState = stepRes.state

    let zPredQueryW = null
    const predOut = await predictPragmaticV4(histTexts, query)
    if (predOut?.zPredWhitened) {
      zPredQueryW = predOut.zPredWhitened
      appState.lastLatencyMs = predOut.latencyMs
    }
    if (appState.cancelRequested) throw new Error('__USER_ABORTED_PRE_STREAM__')

    const factRec = await recallSemFacts(query)
    if (appState.cancelRequested) throw new Error('__USER_ABORTED_PRE_STREAM__')

    let pickedSlices = []
    if (zPredQueryW && appState.selfUtterances.some((it) => Array.isArray(it.zPredW) && Array.isArray(it.zaStyleW))) {
      pickedSlices = selectDmnSlicesV4({
        zPredQueryW,
        cPersona64: appState.dispositionV4.cPersonaState.count > 0 ? appState.dispositionV4.cPersonaState.cPersona64 : null,
        pool: appState.selfUtterances,
        usedCounts: appState.dispositionV4.usedCounts,
        curTurn: appState.latentState.turnCount,
        excludeRecentTurns: 3,
        maxItems: 2,
      })
    } else if (appState.selfUtterances.length > 0 && appState.latentState.turnCount > 3) {
      pickedSlices = selectSelfUtteranceSeeds(appState.latentState, query, appState.selfUtterances, { maxItems: 2, excludeRecentTurns: 3 })
    }
    const slicesSuffix = formatSelfUtteranceSuffix(pickedSlices, { includePrompt: true })
    const gateRes = evaluateHighTensionGate(zPredQueryW, appState.dispositionV4, {
      convId: 'mobile-main',
      turnCount: appState.latentState.turnCount,
    })
    if (gateRes.fired) {
      appState.dispositionV4.gateStateByConv['mobile-main'] = { lastFiredTurn: appState.latentState.turnCount }
    }
    const c2Tail = composeV4DynamicC2Tail({
      slicesSuffix,
      voiceRegisterBaseline: appState.dispositionV4.voiceRegisterBaseline,
      firedPostureDelta: gateRes.fired ? gateRes.text : '',
    })

    syncStarfieldLatents({
      illuminatedIds: factRec.hitIds,
      recallScores: factRec.scoresById,
      collapse: 0.68,
      gatePulse: gateRes.fired ? 0.9 : 0.0,
    })

    const factCard = factRec.top.length
      ? `[记忆参考（纯事实）]\n${factRec.top.map((f) => `- ${f.subject} › ${f.predicate}=${f.object}`).join('\n')}`
      : ''
    const priorEnd = userPos
    const messages = buildChatMessagesForTurn({
      coreMd: appState.coreMd,
      priorHistory: appState.chatHistory.slice(Math.max(0, priorEnd - 10), priorEnd),
      query,
      factCard,
      c2Tail,
    })

    const aiObj = {
      role: 'assistant',
      text: '',
      reasoning: '',
      meta: '',
      usage: null,
      estTokens: 0,
      aborted: false,
      streaming: true,
      startedAtMs: Date.now(),
      thinkSec: 0,
    }
    aiIdx = aiInsertIndex !== null
      ? (appState.chatHistory.splice(aiInsertIndex, 0, aiObj), aiInsertIndex)
      : (appState.chatHistory.push(aiObj) - 1)
    renderChat()

    let streamed = ''
    let streamedReasoning = ''
    let streamUsage = null
    let streamAborted = false
    let streamDowngraded = false

    unlisten = await listen('arupa://llm-delta', (ev) => {
      const p = ev.payload
      if (!p || p.requestId !== reqId) return
      if (p.reasoningDelta) {
        streamedReasoning += p.reasoningDelta
        appState.chatHistory[aiIdx].reasoning = streamedReasoning
        appState.chatHistory[aiIdx].thinkSec = Math.max(1, Math.round((Date.now() - aiObj.startedAtMs) / 1000))
      }
      if (p.delta) {
        streamed += p.delta
        appState.chatHistory[aiIdx].text = streamed
        if (
          (streamed.includes('<think>') && !streamed.includes('</think>'))
          || (streamed.includes('<thought>') && !streamed.includes('</thought>'))
        ) {
          appState.chatHistory[aiIdx].thinkSec = Math.max(1, Math.round((Date.now() - aiObj.startedAtMs) / 1000))
        }
      }
      if (p.usage) streamUsage = p.usage
      if (p.aborted) streamAborted = true
      if (p.reasoningDowngraded) streamDowngraded = true
      if (p.delta || p.reasoningDelta) {
        starfield.pulseToken?.(0.55)
        patchStreamingAiBubble(aiIdx)
      }
    })
    if (appState.cancelRequested) throw new Error('__USER_ABORTED_PRE_STREAM__')

    const effEffort = appState.byok.reasoningEffort || 'off'
    const thinkCap = detectThinkingCapability({
      baseUrl: appState.byok.baseUrl,
      model: appState.byok.model,
      provider: activeProviderObj(),
    })
    const res = await invoke('stream_llm_chat', {
      requestId: reqId,
      baseUrl: appState.byok.baseUrl,
      model: appState.byok.model,
      profileId: appState.byok.activeProviderId || null,
      reasoningEffort: effEffort,
      webSearch: Boolean(appState.webSearchEnabled),
      messages,
      temperature: appState.byok.temperature ?? 0.7,
      maxTokens: (effEffort !== 'off' || thinkCap.kind === 'native') ? 8192 : 4096,
    })
    const resObj = typeof res === 'string' ? { content: res } : (res || {})
    const rawReply = String(resObj.content || streamed || '').trim()
    const inlineSplit = extractThinkTags(rawReply)
    const reply = inlineSplit.content.trim()
    const fullReason = [String(resObj.reasoning || streamedReasoning || '').trim(), inlineSplit.reasoning]
      .filter(Boolean)
      .join('\n')
      .trim()
    const finalUsage = resObj.usage || streamUsage || null
    const wasAborted = Boolean(resObj.aborted || streamAborted)
    const wasDowngraded = Boolean(resObj.reasoningDowngraded || streamDowngraded)

    appState.chatHistory[aiIdx].streaming = false
    appState.chatHistory[aiIdx].text = reply || (wasAborted ? '（已停止生成）' : '')
    appState.chatHistory[aiIdx].reasoning = fullReason
    appState.chatHistory[aiIdx].usage = finalUsage
    appState.chatHistory[aiIdx].aborted = wasAborted
    appState.chatHistory[aiIdx].estTokens = finalUsage ? 0 : (estimateTokenCount(query) + estimateTokenCount(reply + fullReason))

    const tags = []
    if (factRec.hitIds.length) tags.push(`星丝 ${factRec.hitIds.length}`)
    if (gateRes.fired) tags.push(`张力共振`)
    if (resObj.webSearchUsed) tags.push('🌐 已联网')
    if (appState.lastLatencyMs > 0) tags.push(`JEPA ${appState.lastLatencyMs.toFixed(1)}ms`)
    appState.chatHistory[aiIdx].meta = tags.join(' · ')

    if (wasDowngraded) {
      appState.byok.reasoningEffort = 'off'
      const prov = activeProviderObj()
      if (prov) {
        prov.reasoningEffort = 'off'
        if (!Array.isArray(prov.unsupportedReasoningModels)) prov.unsupportedReasoningModels = []
        if (!prov.unsupportedReasoningModels.includes(appState.byok.model)) {
          prov.unsupportedReasoningModels.push(appState.byok.model)
        }
      }
      showToast('当前模型不支持思考调节，已自动回退标准模式', 2600)
    }

    const isThinkingExhaustedFallback =
      reply.startsWith('（思考过程耗尽') || reply.startsWith('（模型仅返回了思考草稿')
    if (reply && !wasAborted && !isThinkingExhaustedFallback) {
      const preHy = classifyTpnVsDmnTurn({ promptText: query, replyText: reply })
      if (preHy.route === 'dmn') {
        const sty = await encodeStyleV4(preHy.cleanText)
        let admit = true
        let zaW = null
        if (sty?.zStyleWhitened) {
          appState.lastLatencyMs = sty.latencyMs || appState.lastLatencyMs
          const fullHy = classifyTpnVsDmnTurn({ promptText: query, replyText: preHy.cleanText, zStyleWhitened: sty.zStyleWhitened })
          if (fullHy.route === 'tpn' || !sty.m3?.admitted) admit = false
          else {
            zaW = sty.m3.zClean
            appState.dispositionV4.cPersonaState = stepCPersona64(appState.dispositionV4.cPersonaState, zaW, sty.m3.weight)
          }
        }
        if (admit) {
          const seed = createSelfUtteranceSeed(preHy.cleanText, appState.latentState, { now: Date.now(), promptText: query })
          if (seed) {
            seed.tension = classifyTurnTension(query, preHy.cleanText)
            if (zaW) seed.zaStyleW = zaW
            if (zPredQueryW) seed.zPredW = zPredQueryW
            insertDmnCoreset128(appState.selfUtterances, seed, DMN_CORESET_MAX)
          }
        }
      }
      const mode = getAutoMemoryMode()
      if (mode === 'local') {
        const noted = await maybeAutoExtractFactInBackground(query)
        if (noted) showToast('已从日常对话顺手点亮一条星尘', 1800)
      } else if (mode === 'smart') {
        scheduleSmartFactIdleExtract(query, reply)
      }
    }
    await persistV4Files()
    await persistChatHistory()
  } catch (err) {
    const abortedPre = String(err?.message ?? err) === '__USER_ABORTED_PRE_STREAM__'
    const errText = abortedPre ? '（已停止生成）' : `[请求未完成] ${String(err?.message ?? err)}`
    if (aiIdx < 0) {
      const placeholder = {
        role: 'assistant',
        text: errText,
        reasoning: '',
        meta: '',
        usage: null,
        estTokens: 0,
        aborted: abortedPre,
        streaming: false,
      }
      aiIdx = aiInsertIndex !== null
        ? (appState.chatHistory.splice(aiInsertIndex, 0, placeholder), aiInsertIndex)
        : (appState.chatHistory.push(placeholder) - 1)
    } else if (appState.chatHistory[aiIdx]) {
      appState.chatHistory[aiIdx].streaming = false
      appState.chatHistory[aiIdx].aborted = abortedPre
      appState.chatHistory[aiIdx].text = errText
    }
  } finally {
    try { unlisten() } catch { /* noop */ }
    appState.busy = false
    appState.cancelRequested = false
    appState.activeRequestId = ''
    activeStreamRefs = null
    starfield.setState({ collapse: 0.0 })
    renderChat()
    updateHud()
  }
}

async function regenerateFromTurn(aiIdx) {
  if (appState.busy) return showToast('正在生成回复，请先停止当前输出')
  let uIdx = aiIdx - 1
  while (uIdx >= 0 && appState.chatHistory[uIdx]?.role !== 'user') uIdx--
  if (uIdx < 0) return showToast('未找到对应的提问，无法重写')
  const q = appState.chatHistory[uIdx].text
  appState.chatHistory.splice(aiIdx, 1)
  renderChat()
  await executeTurn(q, { aiInsertIndex: aiIdx, userIndex: uIdx })
}

async function deleteTurnAt(idx) {
  if (appState.busy) return showToast('生成中暂不可删除记录')
  if (idx < 0 || idx >= appState.chatHistory.length) return
  appState.chatHistory.splice(idx, 1)
  appState.activeUserActionIdx = -1
  renderChat({ preserveScroll: true })
  await persistChatHistory()
}

async function sendTurn() {
  if (appState.busy) {
    appState.cancelRequested = true
    if (appState.activeRequestId) {
      await invoke('cancel_llm_stream', { requestId: appState.activeRequestId }).catch(() => {})
      showToast('正在停止生成…', 1200)
    }
    return
  }
  const inp = document.getElementById('chat-input')
  const query = String(inp?.value || '').trim()
  if (!query) return
  if (!appState.byok.hasApiKey) {
    openSheet('sheet-settings')
    renderSettingsSheet()
    return showToast('请先填入你的 API Key')
  }
  if (inp) {
    inp.value = ''
    autoGrowTextarea()
  }
  appState.chatHistory.push({ role: 'user', text: query })
  renderChat()
  await executeTurn(query)
}

async function cycleThinkingControl() {
  if (appState.busy) return
  const prov = activeProviderObj()
  const curModel = appState.byok.model || prov?.model || ''
  const cap = detectThinkingCapability({ baseUrl: appState.byok.baseUrl, model: curModel, provider: prov })
  if (cap.kind === 'unsupported') {
    return showToast('当前模型在云端返回不支持思考等级参数', 2400)
  }
  if (cap.kind === 'native') {
    if (cap.toggleToChat) {
      const view = await invoke('select_provider_profile', {
        profileId: prov?.id || appState.byok.activeProviderId,
        model: 'deepseek-chat',
        reasoningEffort: 'off',
      })
      appState.byok = { ...appState.byok, ...view }
      updateHud()
      return showToast('已切回 deepseek-chat 标准模式')
    }
    return showToast('当前模型已内置原生深度思考')
  }
  const curEff = appState.byok.reasoningEffort || 'off'
  const cycleOpts = Array.isArray(cap.options) && cap.options.length > 1 ? cap.options : EFFORT_CYCLE
  const curIdx = cycleOpts.indexOf(curEff)
  const nextEff = cycleOpts[(curIdx >= 0 ? curIdx + 1 : 0) % cycleOpts.length]
  const view = await invoke('select_provider_profile', {
    profileId: prov?.id || appState.byok.activeProviderId,
    model: null,
    reasoningEffort: nextEff,
  })
  appState.byok = { ...appState.byok, ...view }
  updateHud()
  showToast(`已切换：${EFFORT_LABELS[nextEff]}`)
}

async function startNewChatScreen() {
  if (appState.busy) return showToast('请先停止当前生成后再开启新对话')
  if (!appState.chatHistory.length) return showToast('当前已是全新对话画布')
  appState.chatHistory = []
  appState.activeUserActionIdx = -1
  renderChat()
  await persistChatHistory()
  showToast('已清屏开启新话题（记忆与性格完整保留）')
}

async function bootstrap() {
  try {
    const rawInsets = window.ArupaJepaNative?.getSafeInsetsJson?.()
    if (rawInsets) {
      const parsed = JSON.parse(rawInsets)
      if (Number.isFinite(parsed?.top)) document.documentElement.style.setProperty('--safe-top', `${parsed.top}px`)
      if (Number.isFinite(parsed?.bottom)) document.documentElement.style.setProperty('--safe-bottom', `${parsed.bottom}px`)
    }
  } catch { /* ignore inset init failure */ }

  let data = null
  try {
    data = await invoke('read_bootstrap_state')
  } catch (err) {
    showToast(`读取本地档案失败: ${String(err?.message ?? err)}`, 4000)
  }
  if (data) {
    appState.coreMd = data.coreMd || ''
    appState.rollLock = data.rollLock || null
    appState.rolledPreview = null
    appState.dispositionV4 = data.dispositionV4
      ? {
          version: 1,
          cPersonaState: data.dispositionV4.cPersonaState || createInitialCPersonaState(),
          voiceRegisterBaseline: data.dispositionV4.voiceRegisterBaseline || '',
          allCentroids32: data.dispositionV4.allCentroids32 || [],
          highTensionClusters: data.dispositionV4.highTensionClusters || [],
          usedCounts: data.dispositionV4.usedCounts || Object.create(null),
          gateStateByConv: data.dispositionV4.gateStateByConv || Object.create(null),
          bgTokensUsed: Number(data.dispositionV4.bgTokensUsed) || 0,
        }
      : {
          version: 1,
          cPersonaState: createInitialCPersonaState(),
          voiceRegisterBaseline: '',
          allCentroids32: [],
          highTensionClusters: [],
          usedCounts: Object.create(null),
          gateStateByConv: Object.create(null),
          bgTokensUsed: 0,
        }
    appState.selfUtterances = Array.isArray(data.selfUtterances?.items) ? data.selfUtterances.items : []
    appState.latentState = data.latentState?.state
      ? sanitizeLatentState(data.latentState.state)
      : createInitialLatentState()
    appState.chatHistory = Array.isArray(data.chatHistory)
      ? data.chatHistory.map((m) => ({ ...m, streaming: false }))
      : []
    if (data.byok) appState.byok = { ...appState.byok, ...data.byok }
  }
  if (data) {
    try {
      const factRows = await invoke('sqlite_list_facts', { includeArchived: false })
      if (Array.isArray(factRows)) appState.facts = factRows
    } catch { /* non-fatal on boot */ }
  }

  updateHud()
  renderChat()

  if (data && !appState.coreMd && !appState.rollLock?.locked) {
    openSheet('sheet-onboarding')
    renderOnboardingSheet()
  }

  ensureNativeJepaReady()
    .then(() => {
      appState.jepa = getJepaStatus()
      updateHud()
      if (appState.jepa.ready && appState.facts.some((f) => !f.semVecB64)) {
        setTimeout(() => { backfillMissingFactVectors() }, 200)
      }
    })
    .catch(() => {})

  if (typeof window.ArupaJepaNative?.getAppVersionJson === 'function') {
    readAndroidVersionInfo()
    try {
      const k = 'arupa_last_update_check_ms'
      const lastMs = Number(window.localStorage?.getItem?.(k) || 0)
      const nowMs = Date.now()
      if (!Number.isFinite(lastMs) || nowMs - lastMs >= 6 * 3600 * 1000) {
        window.localStorage?.setItem?.(k, String(nowMs))
        setTimeout(() => { checkForAppUpdate({ silent: true }) }, 1800)
      }
    } catch { /* ignore storage error */ }
  }
}

document.getElementById('btn-core-inspect')?.addEventListener('click', () => {
  starfield.setState({ collapse: 1.0 })
  openSheet('sheet-observatory')
  renderObservatorySheet()
})
document.getElementById('btn-facts')?.addEventListener('click', () => {
  openSheet('sheet-facts')
  renderFactsSheet()
})
document.getElementById('btn-settings')?.addEventListener('click', () => {
  appState.editingProviderId = appState.byok.activeProviderId || null
  openSheet('sheet-settings')
  renderSettingsSheet()
})
document.getElementById('btn-quick-model')?.addEventListener('click', () => {
  openSheet('sheet-quick-model')
  renderQuickModelSheet()
})
document.getElementById('btn-thinking-level')?.addEventListener('click', () => {
  cycleThinkingControl().catch((err) => showToast(String(err?.message ?? err)))
})
document.getElementById('btn-web-search')?.addEventListener('click', () => {
  appState.webSearchEnabled = !appState.webSearchEnabled
  updateComposerStrip()
  showToast(
    appState.webSearchEnabled
      ? '已开启按需联网检索（本轮允许云端搜网页，不写进长期记忆库）'
      : '已关闭联网检索（100% 保护 Prefix Cache 命中）',
    2400,
  )
})
document.getElementById('btn-new-chat')?.addEventListener('click', () => {
  startNewChatScreen().catch((err) => showToast(String(err?.message ?? err)))
})
document.getElementById('btn-scroll-bottom')?.addEventListener('click', () => {
  const feed = document.getElementById('chat-feed')
  if (feed) feed.scrollTop = feed.scrollHeight
  updateScrollBottomBtn()
})
document.getElementById('chat-feed')?.addEventListener('scroll', () => {
  updateScrollBottomBtn()
})
document.getElementById('btn-send')?.addEventListener('click', sendTurn)

const chatInp = document.getElementById('chat-input')
chatInp?.addEventListener('input', autoGrowTextarea)
chatInp?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    sendTurn()
  }
})
chatInp?.addEventListener('focus', () => starfield.setState({ keyboardOpen: true }))
chatInp?.addEventListener('blur', () => starfield.setState({ keyboardOpen: false }))

if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
  const syncViewport = () => {
    const vv = window.visualViewport
    const kbdPx = Math.max(0, Math.round((window.innerHeight || vv.height) - vv.height - (vv.offsetTop || 0)))
    document.documentElement?.style?.setProperty?.('--kbd-offset', `${kbdPx}px`)
    starfield.setState({ keyboardOpen: kbdPx > 80 })
  }
  window.visualViewport.addEventListener('resize', syncViewport)
  window.visualViewport.addEventListener('scroll', syncViewport)
}

bootstrap().catch((err) => showToast(`初始化失败: ${String(err?.message ?? err)}`, 4000))
