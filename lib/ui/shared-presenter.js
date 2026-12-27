/**
 * Arupa 跨端共享纯前端展示内核（Single Source of Truth）。
 *
 * 零外部依赖、零 Node 专属内置依赖、零 innerHTML：
 *   - 统一维护 `redactDisplayText` 展示层防呆脱敏、白话轴名映射、轻量 XSS 安全 Markdown 词法/块级 AST 解析器、
 *     以及 3D 深空高维潜态星图（PSF 离屏星点 + 球谐星云壳 + 暖金内核吸积环 + 迟滞锁定 + 坍缩波纹）控制器；
 *   - Node 单测与 `lib/ui/` 直接 ES `import` 调用；
 *   - `lib/ui/dashboard-html.js` 在渲染期直接注入 `renderSharedPresenterScript()`；
 *   - `lib/client.js`（DSH 浏览器无打包器直载脚本）内嵌同源生成的 `SHARED_PRESENTER` 区段，
 *     由单测强制逐字节对齐校验与 `new vm.Script()` 静态语法编译门禁。
 */

export const SHARED_PRESENTER_BEGIN = '// BEGIN SHARED_PRESENTER (synced from lib/ui/shared-presenter.js)'
export const SHARED_PRESENTER_END = '// END SHARED_PRESENTER'

const PLAIN_SETTLED_MAP = Object.freeze({
  settled: '性格底色稳定',
  adapting: '自然磨合微调中',
  fluid: '近期话题活跃变化中',
})

const PLAIN_AXIS_LABELS = Object.freeze({
  essence: '表达收放',
  presence: '回应主动度',
  mitsein: '相处温度',
  temporality: '记忆跨度',
  boundary: '分寸边界',
  meaning: '说话节奏',
})

function finiteOr(v, fallback) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return fallback
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

function redactDisplayText(raw) {
  return String(raw ?? '')
    .replace(/(?<![A-Za-z0-9-])(cli|ou|oc|om|on|app)_(?:(?=[A-Za-z0-9_-]*[0-9])[A-Za-z0-9_-]{4,}|[A-Za-z0-9_-]{12,})(?:…|\.\.\.)?/gi, '$1_***')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,})\b/g, '***')
    .replace(/(?<![A-Za-z0-9\\])\\\\[A-Za-z0-9_.-]+(?:\\[^\s\r\n\\/`"'，。；：)\]}>）\]」]+(?:(?: [A-Za-z0-9_.-]+)+(?=(?:\\)|\.[A-Za-z0-9]{1,8}(?:$|[\s`"'，。；：)\]}>）\]」])))?(?:\.[A-Za-z0-9]{1,8})?)+/g, '[path]')
    .replace(/(?<![A-Za-z0-9])[A-Za-z]:(?:(?:\\|\/)[^\s\r\n\\/`"'，。；：)\]}>）\]」]+(?:(?: [A-Za-z0-9_.-]+)+(?=(?:\\|\/)|\.[A-Za-z0-9]{1,8}(?:$|[\s`"'，。；：)\]}>）\]」])))?(?:\.[A-Za-z0-9]{1,8})?)+/g, '[path]')
    .replace(/(?<![A-Za-z0-9:])\/(?:Users|home|root|var|tmp|opt|private|mnt)(?:\/[^\s\r\n\\/`"'，。；：)\]}>）\]」]+(?:(?: [A-Za-z0-9_.-]+)+(?=\/|\.[A-Za-z0-9]{1,8}(?:$|[\s`"'，。；：)\]}>）\]」])))?(?:\.[A-Za-z0-9]{1,8})?)+/g, '[path]')
}

function extractCoreOneLine(corePreview, fallbackText) {
  const raw = String(corePreview || '').replace(/<!--[\s\S]*?-->/g, ' ').split(/\r?\n/)
  for (let i = 0; i < raw.length; i++) {
    const line = redactDisplayText(
      raw[i].trim()
        .replace(/^#{1,6}\s+/, '')
        .replace(/^[-*+]\s+/, '')
        .replace(/\*\*/g, '')
        .trim(),
    )
    if (line && line.length >= 4 && !/^---+$/.test(line)) {
      return line.length > 44 ? (line.slice(0, 44) + '…') : line
    }
  }
  return fallbackText
}

function formatJepaModelValue(j, draftEnabled) {
  if (!j || !j.installed) return 'M3（未安装 JEPA 运行包）'
  const on = typeof draftEnabled === 'boolean' ? draftEnabled : (j.enabled !== false)
  if (!on) return 'M3（JEPA 已手动关闭）'
  if (j.mode === 'jepa-onnx' || j.mode === 'jepa-ready') return 'JEPA (' + j.mode + ')'
  if (!j.reason || j.reason === 'not-initialized') return 'JEPA（按需就绪）'
  return 'M3 回退 (' + j.reason + ')'
}

function parseInlineMarkdownTokens(rawLine) {
  const text = redactDisplayText(rawLine)
  const tokens = []
  const re = /(\*\*[^*]+\*\*|\x60[^\x60]+\x60)/g
  let last = 0
  let m
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) tokens.push({ type: 'text', text: text.slice(last, m.index) })
    const tok = m[0]
    if (tok.slice(0, 2) === '**' && tok.slice(-2) === '**') {
      tokens.push({ type: 'strong', text: tok.slice(2, -2) })
    } else {
      tokens.push({ type: 'code', text: tok.slice(1, -1) })
    }
    last = m.index + tok.length
  }
  if (last < text.length || tokens.length === 0) {
    tokens.push({ type: 'text', text: text.slice(last) })
  }
  return tokens
}

function parseMarkdownBlocks(rawText) {
  const lines = String(rawText ?? '').split(/\r?\n/)
  const blocks = []
  let i = 0
  while (i < lines.length) {
    const trimmed = lines[i].trim()
    if (!trimmed) { i++; continue }
    if (trimmed.indexOf('\x60\x60\x60') === 0) {
      const codeLines = []
      i++
      while (i < lines.length && lines[i].trim().indexOf('\x60\x60\x60') !== 0) {
        codeLines.push(redactDisplayText(lines[i]))
        i++
      }
      if (i < lines.length) i++
      blocks.push({ type: 'pre', text: codeLines.join('\n') })
      continue
    }
    if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
      blocks.push({ type: 'hr' })
      i++
      continue
    }
    const hm = /^(#{1,3})\s+(.+?)\s*$/.exec(trimmed)
    if (hm) {
      blocks.push({ type: 'heading', level: hm[1].length, tokens: parseInlineMarkdownTokens(hm[2]) })
      i++
      continue
    }
    if (trimmed.charAt(0) === '>') {
      const qLines = []
      while (i < lines.length && lines[i].trim().charAt(0) === '>') {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      blocks.push({ type: 'blockquote', tokens: parseInlineMarkdownTokens(qLines.join(' ')) })
      continue
    }
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(parseInlineMarkdownTokens(lines[i].trim().replace(/^[-*+]\s+/, '')))
        i++
      }
      blocks.push({ type: 'ul', items })
      continue
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(parseInlineMarkdownTokens(lines[i].trim().replace(/^\d+\.\s+/, '')))
        i++
      }
      blocks.push({ type: 'ol', items })
      continue
    }
    blocks.push({ type: 'p', tokens: parseInlineMarkdownTokens(trimmed) })
    i++
  }
  return blocks
}

function makePsfSprite(size, stops) {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const g = c.getContext && c.getContext('2d')
  if (!g) return null
  const half = size * 0.5
  const grad = g.createRadialGradient(half, half, 0, half, half, half)
  for (let i = 0; i < stops.length; i++) {
    grad.addColorStop(stops[i][0], stops[i][1])
  }
  g.fillStyle = grad
  g.fillRect(0, 0, size, size)
  return c
}

function buildStarfieldScene(snap, corePreview) {
  const visual = snap?.visual && typeof snap.visual === 'object' && !Array.isArray(snap.visual)
    ? snap.visual
    : {}
  const posture = Array.isArray(visual.posture) ? visual.posture : [0, 0, 0, 0, 0, 0]
  const dispersion = Array.isArray(visual.dispersion) && visual.dispersion.length
    ? visual.dispersion
    : [0.45, 0.45, 0.45, 0.45, 0.45, 0.45]
  const spectrum = Array.isArray(visual.spectrum) && visual.spectrum.length ? visual.spectrum : [0.2]
  const axes = Array.isArray(snap?.axes) ? snap.axes.slice(0, 6) : []
  const seeds = Array.isArray(snap?.illuminatedSeeds)
    ? snap.illuminatedSeeds.filter((s) => s && typeof s === 'object' && typeof s.label === 'string' && s.label.trim()).slice(0, 6)
    : []

  let avgSigma = 0
  for (let i = 0; i < 6; i++) avgSigma += Math.max(0, Math.min(1, finiteOr(dispersion[i], 0.45)))
  avgSigma /= 6

  let prng = 0x9e3779b9
  for (let i = 0; i < 6; i++) {
    prng = Math.imul(prng ^ (Math.round(finiteOr(posture[i], 0) * 997) & 0xffff), 0x85ebca6b) >>> 0
  }
  prng = Math.imul(prng ^ ((Number(snap?.turnCount) || 0) & 0xffff), 0xc2b2ae35) >>> 0
  const rand = () => {
    prng = (prng + 0x6d2b79f5) >>> 0
    let t = Math.imul(prng ^ (prng >>> 15), 1 | prng)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  const bgStars = []
  for (let i = 0; i < 75; i++) {
    const bMag = Math.pow(rand(), 2.2)
    bgStars.push({
      u: rand(),
      v: rand(),
      size: 0.45 + bMag * 0.95,
      alpha: 0.14 + bMag * 0.62,
      color: i % 6 === 0 ? '#ffe4bd' : (i % 4 === 0 ? '#c4dfff' : '#edf3ff'),
    })
  }

  const shellParticles = []
  const SHELL_N = 210
  const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
  for (let si = 0; si < SHELL_N; si++) {
    const isBand = si >= 136
    let ux, uy, uz, lon, lat
    if (!isBand) {
      const y0 = 1 - (2 * (si + 0.5)) / 136
      const rLat = Math.sqrt(Math.max(0, 1 - y0 * y0))
      const theta = GOLDEN_ANGLE * si
      ux = Math.cos(theta) * rLat
      uy = y0
      uz = Math.sin(theta) * rLat
      lon = Math.atan2(uz, ux)
      lat = Math.asin(Math.max(-1, Math.min(1, uy)))
    } else {
      lon = rand() * Math.PI * 2
      lat = (rand() + rand() + rand() - 1.5) * 0.42
      ux = Math.cos(lat) * Math.cos(lon)
      uy = Math.sin(lat)
      uz = Math.cos(lat) * Math.sin(lon)
    }
    let harm = 0
    for (let hk = 0; hk < 6; hk++) {
      const pk = Math.max(-1, Math.min(1, finiteOr(posture[hk], 0)))
      const dk = Math.max(0, Math.min(1, finiteOr(dispersion[hk], 0.45)))
      harm += (pk * 0.042 + (dk - 0.35) * 0.025) * Math.cos((hk + 1) * lon + (hk % 2 === 0 ? 1 : -1) * lat * 1.4)
    }
    const specVal = Math.max(0, Math.min(1, finiteOr(spectrum[si % spectrum.length], 0.15)))
    const rUnit = 0.94 + Math.max(-0.12, Math.min(0.18, harm)) + specVal * 0.08 + (rand() - 0.5) * 0.06
    const mag = Math.pow(rand(), 2.1)
    const spIdx = si % 10 === 0 ? 3 : (si % 5 === 0 ? 2 : (si % 2 === 0 ? 1 : 0))
    const flatColor = spIdx === 3 ? '#ffd894' : (spIdx === 2 ? '#f5ead6' : (spIdx === 1 ? '#b2edf7' : '#9acbff'))
    shellParticles.push({
      kind: 'shell',
      bx: ux * rUnit, by: uy * rUnit, bz: uz * rUnit,
      mag, size: 0.9 + mag * 1.35 + specVal * 0.35,
      alpha: 0.24 + mag * 0.54 + specVal * 0.16,
      color: flatColor, spriteIdx: spIdx,
      resonant: mag > 0.45 || specVal > 0.38,
      phase: rand() * Math.PI * 2,
      ox: 0, oy: 0, vx: 0, vy: 0,
    })
  }

  const coreParticles = []
  const ctCos = Math.cos(0.34), ctSin = Math.sin(0.34)
  const coreMaxR = 0.24 + Math.max(0, Math.min(1, avgSigma)) * 0.07
  for (let ci = 0; ci < 38; ci++) {
    const cAng = (Math.PI * 2 * ci) / 38 + (rand() - 0.5) * 0.25
    const cR = 0.11 + rand() * (coreMaxR - 0.11)
    const cy0 = (rand() - 0.5) * 0.04
    const cz0 = Math.sin(cAng) * cR
    const cx0 = Math.cos(cAng) * cR
    coreParticles.push({
      kind: 'core',
      bx: cx0,
      by: cy0 * ctCos - cz0 * ctSin,
      bz: cy0 * ctSin + cz0 * ctCos,
      mag: 0.3 + rand() * 0.55,
      size: 0.9 + rand() * 0.85,
      alpha: 0.36 + rand() * 0.46,
      color: ci % 3 === 0 ? '#fff4d4' : '#f7c56e',
      spriteIdx: ci % 2 === 0 ? 3 : 2,
      phase: rand() * Math.PI * 2,
      ox: 0, oy: 0, vx: 0, vy: 0,
    })
  }

  const makeRing3D = (radiusUnit, tiltX, tiltZ, color, frontAlpha, backAlpha, dashed) => {
    const pts = []
    const cosX = Math.cos(tiltX), sinX = Math.sin(tiltX)
    const cosZ = Math.cos(tiltZ), sinZ = Math.sin(tiltZ)
    for (let i = 0; i < 72; i++) {
      const ang = (Math.PI * 2 * i) / 72
      const x0 = Math.cos(ang) * radiusUnit
      const z0 = Math.sin(ang) * radiusUnit
      const y1 = -z0 * sinX
      const z1 = z0 * cosX
      pts.push({ x: x0 * cosZ - y1 * sinZ, y: x0 * sinZ + y1 * cosZ, z: z1 })
    }
    return { pts, color, frontAlpha, backAlpha, dashed: Boolean(dashed) }
  }
  const armillaryRings = [
    makeRing3D(1.09, 0.48, 0.14, '#e6b86e', 0.18, 0.06, false),
    makeRing3D(1.02, -0.18, -0.08, '#9ecae6', 0.15, 0.05, true),
  ]

  const settledKey = typeof snap?.settledness === 'string' ? snap.settledness : 'adapting'
  const settledLabel = (typeof snap?.settledLabel === 'string' && snap.settledLabel.trim())
    ? snap.settledLabel.trim()
    : (Object.prototype.hasOwnProperty.call(PLAIN_SETTLED_MAP, settledKey)
        ? PLAIN_SETTLED_MAP[settledKey]
        : PLAIN_SETTLED_MAP.adapting)
  const coreTarget = {
    kind: 'core',
    bx: 0, by: 0, bz: 0,
    label: '恒星内核 · 长期性格底色',
    detail: extractCoreOneLine(corePreview, settledLabel + ' · 60 天慢态锚点'),
    screenX: 0, screenY: 0, screenZ: 0, screenP: 1, depth01: 0.52,
  }

  const beacons = []
  for (let b = 0; b < 6; b++) {
    const ax = axes[b] && typeof axes[b] === 'object' ? axes[b] : null
    const axKey = ax ? String(ax.id ?? ax.key ?? '') : ''
    const label = ax?.plainLabel || (axKey && PLAIN_AXIS_LABELS[axKey]) || ax?.label || ('特质 ' + (b + 1))
    const bp = Math.max(-1, Math.min(1, finiteOr(posture[b], 0)))
    const bLat = (b % 2 === 0 ? 0.30 : -0.30) + bp * 0.22
    const bLon = (Math.PI * 2 * b) / 6
    const bRad = 0.99 + Math.abs(bp) * 0.08
    beacons.push({
      kind: 'trait',
      bx: bRad * Math.cos(bLat) * Math.cos(bLon),
      by: bRad * Math.sin(bLat),
      bz: bRad * Math.cos(bLat) * Math.sin(bLon),
      label: redactDisplayText(label),
      detail: redactDisplayText(ax?.qualitative || '保持平衡'),
      phase: b * 0.9,
      screenX: 0, screenY: 0, screenZ: 0, screenP: 1, depth01: 0.5,
    })
  }

  const memoryStars = seeds.map((s, ms) => {
    const mLat = ms % 2 === 0 ? 0.42 : -0.40
    const mLon = (Math.PI * 2 * ms) / Math.max(1, seeds.length) + 0.5
    const mRad = 1.15
    return {
      kind: 'memory',
      bx: mRad * Math.cos(mLat) * Math.cos(mLon),
      by: mRad * Math.sin(mLat),
      bz: mRad * Math.cos(mLat) * Math.sin(mLon),
      label: redactDisplayText(s.label || '已唤醒记忆'),
      phase: ms * 1.1,
      screenX: 0, screenY: 0, screenZ: 0, screenP: 1, depth01: 0.5,
    }
  })

  return {
    bgStars,
    shellParticles,
    coreParticles,
    armillaryRings,
    coreTarget,
    beacons,
    memoryStars,
    allTargets: [coreTarget].concat(beacons, memoryStars),
  }
}

function projectStarfieldPoint3D(x, y, z, cosY, sinY, cosX, sinX, cx, cy, fov, R) {
  const x1 = x * cosY + z * sinY
  const z1 = -x * sinY + z * cosY
  const y2 = y * cosX - z1 * sinX
  const z2 = y * sinX + z1 * cosX
  const p = fov / Math.max(80, fov - z2)
  const depth01 = Math.max(0, Math.min(1, (z2 / Math.max(1, R) + 1) * 0.5))
  return { sx: cx + x1 * p, sy: cy + y2 * p, z: z2, p, depth01 }
}

function mountStarfieldCanvas(canvas, getHudEl, snap, corePreview, isTabActiveFn) {
  if (!canvas) return null
  const ctx = canvas.getContext && canvas.getContext('2d')
  if (!ctx) return null
  const readHud = () => (typeof getHudEl === 'function' ? getHudEl() : getHudEl)
  const defaultHudText = '拖拽旋转 3D 天球 · 划过星云拨动尘埃 · 悬停中心暖金核或亮星查看'
  const initHud = readHud()
  if (initHud) initHud.textContent = defaultHudText

  const scene = buildStarfieldScene(snap, corePreview)
  const bgStars = scene.bgStars
  const shellParticles = scene.shellParticles
  const coreParticles = scene.coreParticles
  const armillaryRings = scene.armillaryRings
  const coreTarget = scene.coreTarget
  const beacons = scene.beacons
  const memoryStars = scene.memoryStars
  const allTargets = scene.allTargets

  const psfBlue = makePsfSprite(32, [[0, '#ffffff'], [0.18, 'rgba(182, 222, 255, 0.78)'], [0.46, 'rgba(86, 152, 232, 0.22)'], [1, 'rgba(40, 88, 178, 0)']])
  const psfCyan = makePsfSprite(32, [[0, '#ffffff'], [0.18, 'rgba(184, 246, 252, 0.76)'], [0.46, 'rgba(66, 192, 212, 0.22)'], [1, 'rgba(30, 118, 148, 0)']])
  const psfIvory = makePsfSprite(32, [[0, '#fffdf8'], [0.2, 'rgba(255, 240, 212, 0.72)'], [0.48, 'rgba(214, 172, 118, 0.20)'], [1, 'rgba(148, 96, 46, 0)']])
  const psfGold = makePsfSprite(32, [[0, '#fffdf5'], [0.18, 'rgba(255, 224, 142, 0.85)'], [0.45, 'rgba(232, 158, 62, 0.28)'], [1, 'rgba(162, 84, 18, 0)']])
  const psfCore = makePsfSprite(96, [
    [0, '#ffffff'],
    [0.09, 'rgba(255, 246, 218, 0.96)'],
    [0.22, 'rgba(255, 212, 128, 0.62)'],
    [0.44, 'rgba(226, 144, 52, 0.22)'],
    [0.72, 'rgba(138, 72, 24, 0.06)'],
    [1, 'rgba(92, 42, 12, 0)'],
  ])
  const psfList = [psfBlue, psfCyan, psfIvory, psfGold]

  const reducedMotion = Boolean(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const pointer = { active: false, x: 0, y: 0 }
  const drag = { active: false, lastX: 0, lastY: 0, moved: 0, yaw: 0, pitch: 0, velYaw: 0, velPitch: 0 }
  let autoYaw = 0.25
  let rotSpeedScale = 1
  let lockedTarget = null
  let pinnedTarget = null
  let collapsePulse = 0
  let rafId = null
  let resizeObs = null
  let cssW = 640
  const cssH = 332
  let dpr = 1
  let disposed = false
  let lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now()
  let simTime = 0
  let lastHudText = defaultHudText
  const bgCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null

  const canAnimate = () => !disposed && (typeof document === 'undefined' || !document.hidden) && (!isTabActiveFn || isTabActiveFn())
  const raf = (fn) => {
    if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(fn)
    const t = setTimeout(() => fn(Date.now()), 16)
    t.unref?.()
    return t
  }
  const cancelRaf = (id) => {
    if (id === null) return
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id)
    else clearTimeout(id)
  }

  const resetAmbientOffsets = () => {
    for (let i = 0; i < shellParticles.length; i++) {
      shellParticles[i].ox = 0; shellParticles[i].oy = 0; shellParticles[i].vx = 0; shellParticles[i].vy = 0
    }
    for (let j = 0; j < coreParticles.length; j++) {
      coreParticles[j].ox = 0; coreParticles[j].oy = 0; coreParticles[j].vx = 0; coreParticles[j].vy = 0
    }
  }

  const bakeBackdrop = () => {
    if (!bgCanvas) return
    bgCanvas.width = Math.max(1, Math.round(cssW * dpr))
    bgCanvas.height = Math.max(1, Math.round(cssH * dpr))
    const g = bgCanvas.getContext && bgCanvas.getContext('2d')
    if (!g) return
    g.setTransform?.(dpr, 0, 0, dpr, 0, 0)
    const cx = cssW * 0.5
    const cy = cssH * 0.46
    const maxR = Math.max(cssW, cssH) * 0.72
    const voidGrad = g.createRadialGradient(cx, cy, 12, cx, cy, maxR)
    voidGrad.addColorStop(0, '#070e1d')
    voidGrad.addColorStop(0.55, '#03060d')
    voidGrad.addColorStop(1, '#010308')
    g.fillStyle = voidGrad
    g.fillRect(0, 0, cssW, cssH)

    g.save?.()
    g.translate?.(cx, cy)
    g.rotate?.(-0.38)
    g.scale?.(1.9, 0.56)
    const bandGrad = g.createRadialGradient(0, 0, 8, 0, 0, maxR * 0.48)
    bandGrad.addColorStop(0, 'rgba(64, 92, 148, 0.14)')
    bandGrad.addColorStop(0.55, 'rgba(42, 62, 108, 0.08)')
    bandGrad.addColorStop(1, 'rgba(2, 4, 10, 0)')
    g.fillStyle = bandGrad
    g.beginPath(); g.arc(0, 0, maxR * 0.48, 0, Math.PI * 2); g.fill()

    const hazeGrad = g.createRadialGradient(-20, 8, 2, -20, 8, maxR * 0.25)
    hazeGrad.addColorStop(0, 'rgba(176, 122, 64, 0.08)')
    hazeGrad.addColorStop(1, 'rgba(176, 122, 64, 0)')
    g.fillStyle = hazeGrad
    g.beginPath(); g.arc(-20, 8, maxR * 0.25, 0, Math.PI * 2); g.fill()

    g.scale?.(1, 0.34)
    const riftGrad = g.createRadialGradient(14, -6, 4, 14, -6, maxR * 0.38)
    riftGrad.addColorStop(0, 'rgba(2, 4, 10, 0.32)')
    riftGrad.addColorStop(1, 'rgba(2, 4, 10, 0)')
    g.fillStyle = riftGrad
    g.beginPath(); g.arc(14, -6, maxR * 0.38, 0, Math.PI * 2); g.fill()
    g.restore?.()

    for (let i = 0; i < bgStars.length; i++) {
      const s = bgStars[i]
      g.globalAlpha = s.alpha
      g.fillStyle = s.color
      g.fillRect(s.u * cssW, s.v * cssH, s.size, s.size)
    }

    const scale = Math.min(1.12, Math.max(0.76, Math.min(cssW / 440, (cssH - 36) / 270)))
    const rDial = 126 * scale
    g.globalAlpha = 1
    g.strokeStyle = 'rgba(130, 158, 196, 0.11)'
    g.lineWidth = 0.55
    g.beginPath(); g.arc(cx, cy, rDial, 0, Math.PI * 2); g.stroke()
    for (let tk = 0; tk < 72; tk++) {
      const tAng = (Math.PI * 2 * tk) / 72 - Math.PI / 2
      const isCard = tk % 18 === 0
      const isMaj = tk % 6 === 0
      const tIn = rDial - (isCard ? 5 : (isMaj ? 3 : 1.5))
      g.strokeStyle = isCard ? 'rgba(232, 184, 109, 0.38)' : (isMaj ? 'rgba(143, 165, 196, 0.22)' : 'rgba(143, 165, 196, 0.09)')
      g.lineWidth = isCard ? 0.85 : 0.5
      g.beginPath()
      g.moveTo(cx + Math.cos(tAng) * tIn, cy + Math.sin(tAng) * tIn)
      g.lineTo(cx + Math.cos(tAng) * (rDial + (isCard ? 3 : 1)), cy + Math.sin(tAng) * (rDial + (isCard ? 3 : 1)))
      g.stroke()
    }
  }

  const applyAmbientPerturb = (hx, hy, obj, radius, strength, cx, cy) => {
    if (pointer.active && !drag.active && !lockedTarget) {
      const dx = (hx + obj.ox) - pointer.x
      const dy = (hy + obj.oy) - pointer.y
      const distSq = dx * dx + dy * dy
      if (distSq > 0.25 && distSq < radius * radius) {
        const dist = Math.sqrt(distSq)
        const falloff = 1 - dist / radius
        const push = falloff * falloff * strength
        const nx = dx / dist, ny = dy / dist
        obj.vx += (nx - ny * 0.3) * push
        obj.vy += (ny + nx * 0.3) * push
      }
    }
    if (collapsePulse > 0.02) {
      const dxC = cx - (hx + obj.ox)
      const dyC = cy - (hy + obj.oy)
      const lenC = Math.sqrt(dxC * dxC + dyC * dyC) || 1
      const inward = (collapsePulse > 0.65 ? -1 : 1) * collapsePulse * 1.4
      obj.vx += (dxC / lenC) * inward * 0.35
      obj.vy += (dyC / lenC) * inward * 0.35
    }
    obj.vx = (obj.vx - obj.ox * 0.068) * 0.85
    obj.vy = (obj.vy - obj.oy * 0.068) * 0.85
    obj.ox += obj.vx
    obj.oy += obj.vy
  }

  const drawDiffractionCross = (x, y, arm, color, alpha, width) => {
    ctx.save?.()
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.globalAlpha = alpha
    ctx.beginPath()
    ctx.moveTo(x - arm, y); ctx.lineTo(x + arm, y)
    ctx.moveTo(x, y - arm); ctx.lineTo(x, y + arm)
    ctx.stroke()
    ctx.restore?.()
  }

  const truncateToWidth = (text, maxW) => {
    let s = String(text || '')
    if (!ctx.measureText || ctx.measureText(s).width <= maxW) return s
    while (s.length > 2 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1)
    return s + '…'
  }

  const drawArmillaryHalf = (ring, projectedRing, wantFront) => {
    ctx.save?.()
    ctx.strokeStyle = ring.color
    ctx.lineWidth = 0.65
    ctx.globalAlpha = wantFront ? ring.frontAlpha : ring.backAlpha
    if (ring.dashed) ctx.setLineDash?.([4, 6])
    let drawing = false
    ctx.beginPath()
    for (let i = 0; i <= projectedRing.length; i++) {
      const pt = projectedRing[i % projectedRing.length]
      if (wantFront ? pt.z >= 0 : pt.z < 0) {
        if (!drawing) { ctx.moveTo(pt.sx, pt.sy); drawing = true }
        else ctx.lineTo(pt.sx, pt.sy)
      } else {
        drawing = false
      }
    }
    ctx.stroke()
    ctx.restore?.()
  }

  const drawCallout = (target) => {
    const isMem = target.kind === 'memory'
    const isCore = target.kind === 'core'
    const accent = isCore ? '#ffcf70' : (isMem ? '#ffd984' : '#7ae8f0')
    const glow = isCore ? 'rgba(255, 207, 112, 0.88)' : (isMem ? 'rgba(255, 217, 132, 0.85)' : 'rgba(122, 232, 240, 0.85)')
    const tx = target.screenX, ty = target.screenY

    ctx.save?.()
    ctx.strokeStyle = glow
    ctx.lineWidth = 1.1
    ctx.beginPath(); ctx.arc(tx, ty, isCore ? 17 : 12, 0, Math.PI * 2); ctx.stroke()
    ctx.setLineDash?.([3, 4])
    ctx.lineWidth = 0.85
    ctx.globalAlpha = 0.78
    ctx.beginPath(); ctx.arc(tx, ty, isCore ? 23 : 18, 0, Math.PI * 2); ctx.stroke()
    ctx.restore?.()

    const prefix = isCore ? '☉ ' : (isMem ? '✦ 唤醒记忆：' : '◈ ')
    const line1Raw = prefix + target.label + (pinnedTarget === target ? ' [已固定]' : '')
    const line2Raw = isMem ? '当前高维流形共振点亮的记忆锚点' : target.detail
    const maxInnerW = Math.min(242, Math.max(140, cssW - 44))
    ctx.save?.()
    ctx.font = '600 12px "PingFang SC","Microsoft YaHei",system-ui,sans-serif'
    const line1 = truncateToWidth(line1Raw, maxInnerW)
    const w1 = ctx.measureText ? ctx.measureText(line1).width : line1.length * 10
    ctx.font = '400 11px "PingFang SC","Microsoft YaHei",system-ui,sans-serif'
    const line2 = truncateToWidth(line2Raw, maxInnerW)
    const w2 = ctx.measureText ? ctx.measureText(line2).width : line2.length * 9
    const boxW = Math.ceil(Math.max(w1, w2) + 22)
    const boxH = 44
    const placeRight = tx < cssW * 0.56
    const gap = isCore ? 32 : 26
    let boxX = placeRight ? tx + gap : tx - gap - boxW
    if (boxX + boxW > cssW - 10) boxX = tx - gap - boxW
    if (boxX < 10) boxX = 10
    if (boxX + boxW > cssW - 10) boxX = Math.max(10, cssW - 10 - boxW)
    let boxY = ty - boxH * 0.5
    if (boxY < 10) boxY = 10
    if (boxY + boxH > cssH - 42) boxY = Math.max(10, cssH - 42 - boxH)

    const edgeX = boxX + boxW * 0.5 > tx ? boxX : boxX + boxW
    const edgeY = boxY + boxH * 0.5
    ctx.strokeStyle = glow
    ctx.globalAlpha = 0.72
    ctx.lineWidth = 0.85
    ctx.beginPath()
    ctx.moveTo(tx + (edgeX > tx ? (isCore ? 17 : 12) : -(isCore ? 17 : 12)), ty)
    ctx.lineTo(edgeX, edgeY)
    ctx.stroke()

    ctx.globalAlpha = 1
    const rr = 8
    ctx.beginPath()
    ctx.moveTo(boxX + rr, boxY)
    ctx.lineTo(boxX + boxW - rr, boxY)
    ctx.quadraticCurveTo?.(boxX + boxW, boxY, boxX + boxW, boxY + rr)
    ctx.lineTo(boxX + boxW, boxY + boxH - rr)
    ctx.quadraticCurveTo?.(boxX + boxW, boxY + boxH, boxX + boxW - rr, boxY + boxH)
    ctx.lineTo(boxX + rr, boxY + boxH)
    ctx.quadraticCurveTo?.(boxX, boxY + boxH, boxX, boxY + boxH - rr)
    ctx.lineTo(boxX, boxY + rr)
    ctx.quadraticCurveTo?.(boxX, boxY, boxX + rr, boxY)
    ctx.closePath?.()
    ctx.fillStyle = 'rgba(4, 8, 18, 0.90)'; ctx.fill()
    ctx.strokeStyle = isCore ? 'rgba(255, 207, 112, 0.58)' : (isMem ? 'rgba(255, 217, 132, 0.54)' : 'rgba(122, 232, 240, 0.52)')
    ctx.lineWidth = 0.95; ctx.stroke()
    ctx.fillStyle = accent
    ctx.font = '600 12px "PingFang SC","Microsoft YaHei",system-ui,sans-serif'
    ctx.fillText?.(line1, boxX + 11, boxY + 18)
    ctx.fillStyle = '#c8d7eb'
    ctx.font = '400 11px "PingFang SC","Microsoft YaHei",system-ui,sans-serif'
    ctx.fillText?.(line2, boxX + 11, boxY + 34)
    ctx.restore?.()
  }

  const updateTargetLock = (scale) => {
    let nearAny = drag.active || Boolean(pinnedTarget)
    if (!pointer.active || drag.active) {
      lockedTarget = null
      return nearAny
    }
    let bestFrontOuter = null, bestFrontOuterD = Infinity
    let bestBackOuter = null, bestBackOuterD = Infinity
    const coreDist = Math.hypot(coreTarget.screenX - pointer.x, coreTarget.screenY - pointer.y)
    if (coreDist <= 52) nearAny = true
    let curLockedDist = Infinity
    for (let i = 0; i < allTargets.length; i++) {
      const t = allTargets[i]
      const dSq = (t.screenX - pointer.x) ** 2 + (t.screenY - pointer.y) ** 2
      if (dSq <= 52 * 52) nearAny = true
      const d = Math.sqrt(dSq)
      if (t === lockedTarget) curLockedDist = d
      if (t.kind === 'core') continue
      if (t.screenZ > 15 * scale) {
        if (d < bestFrontOuterD) { bestFrontOuterD = d; bestFrontOuter = t }
      } else if (d < bestBackOuterD) {
        bestBackOuterD = d; bestBackOuter = t
      }
    }
    let closest = null, closestDist = Infinity
    if (bestFrontOuterD <= 20) { closest = bestFrontOuter; closestDist = bestFrontOuterD }
    else if (coreDist <= 26) { closest = coreTarget; closestDist = coreDist }
    else if (bestFrontOuterD <= 30) { closest = bestFrontOuter; closestDist = bestFrontOuterD }
    else if (bestBackOuterD <= 30) { closest = bestBackOuter; closestDist = bestBackOuterD }
    if (lockedTarget && curLockedDist <= 44) {
      if (closest && closest !== lockedTarget && closestDist < 22 && closestDist + 4 < curLockedDist) {
        lockedTarget = closest
      }
    } else {
      lockedTarget = closest
    }
    return nearAny || Boolean(lockedTarget)
  }

  const drawFrame = (dt) => {
    if (disposed) return
    simTime += dt
    if (collapsePulse > 0) collapsePulse = Math.max(0, collapsePulse - dt * 1.0)
    const cx = cssW * 0.5
    const cy = cssH * 0.46
    const scale = Math.min(1.12, Math.max(0.76, Math.min(cssW / 440, (cssH - 36) / 270)))
    const R = 104 * scale
    const fov = 350 * scale
    if (!drag.active) {
      drag.yaw += drag.velYaw
      drag.pitch = Math.max(-1.05, Math.min(1.05, drag.pitch + drag.velPitch))
      drag.velYaw *= 0.92; drag.velPitch *= 0.92
    }
    const parYaw = pointer.active && !drag.active ? ((pointer.x - cx) / Math.max(1, cssW)) * 0.07 : 0
    const parPitch = pointer.active && !drag.active ? ((pointer.y - cy) / Math.max(1, cssH)) * 0.05 : 0
    const yaw = autoYaw + drag.yaw + parYaw
    const pitch = Math.max(-1.05, Math.min(1.05, -0.28 + drag.pitch + parPitch))
    const cosY = Math.cos(yaw), sinY = Math.sin(yaw)
    const cosX = Math.cos(pitch), sinX = Math.sin(pitch)

    for (let i = 0; i < allTargets.length; i++) {
      const tg = allTargets[i]
      if (tg.kind === 'core') {
        tg.screenX = cx; tg.screenY = cy; tg.screenZ = 0; tg.screenP = 1; tg.depth01 = 0.52
      } else {
        const tp = projectStarfieldPoint3D(tg.bx * R, tg.by * R, tg.bz * R, cosY, sinY, cosX, sinX, cx, cy, fov, R)
        tg.screenX = tp.sx; tg.screenY = tp.sy; tg.screenZ = tp.z; tg.screenP = tp.p; tg.depth01 = tp.depth01
      }
    }
    const shouldBrake = updateTargetLock(scale)
    const targetSpeed = shouldBrake ? 0 : 1
    rotSpeedScale += (targetSpeed - rotSpeedScale) * 0.22
    if (Math.abs(rotSpeedScale) < 0.01 && targetSpeed === 0) rotSpeedScale = 0
    if (!reducedMotion) autoYaw += dt * 0.13 * rotSpeedScale
    if (canvas.style) {
      canvas.style.cursor = drag.active ? 'grabbing' : (lockedTarget ? 'pointer' : 'grab')
    }

    if (bgCanvas) ctx.drawImage?.(bgCanvas, 0, 0, cssW, cssH)

    const projectedRings = []
    for (let ri = 0; ri < armillaryRings.length; ri++) {
      const rPts = armillaryRings[ri].pts
      const outPts = []
      for (let rj = 0; rj < rPts.length; rj++) {
        outPts.push(projectStarfieldPoint3D(rPts[rj].x * R, rPts[rj].y * R, rPts[rj].z * R, cosY, sinY, cosX, sinX, cx, cy, fov, R))
      }
      projectedRings.push(outPts)
      drawArmillaryHalf(armillaryRings[ri], outPts, false)
    }

    if (collapsePulse > 0.01) {
      const wR = (22 + (1 - collapsePulse) * 165) * scale
      ctx.save?.()
      ctx.strokeStyle = 'rgba(130, 224, 240, ' + (collapsePulse * 0.62).toFixed(3) + ')'
      ctx.lineWidth = 1.2 + collapsePulse * 1.1
      ctx.beginPath(); ctx.arc(cx, cy, wR, 0, Math.PI * 2); ctx.stroke()
      ctx.strokeStyle = 'rgba(255, 214, 132, ' + (collapsePulse * 0.45).toFixed(3) + ')'
      ctx.lineWidth = 0.85
      ctx.beginPath(); ctx.arc(cx, cy, Math.max(8, wR * 0.66), 0, Math.PI * 2); ctx.stroke()
      ctx.restore?.()
    }

    const backList = []
    const frontList = []
    const frontResonant = []
    const doPerturb = !reducedMotion || pointer.active || collapsePulse > 0
    for (let i = 0; i < shellParticles.length; i++) {
      const sp = shellParticles[i]
      const sProj = projectStarfieldPoint3D(sp.bx * R, sp.by * R, sp.bz * R, cosY, sinY, cosX, sinX, cx, cy, fov, R)
      if (doPerturb) applyAmbientPerturb(sProj.sx, sProj.sy, sp, 74, 2.0 * (0.3 + 0.7 * sProj.depth01), cx, cy)
      const ssx = sProj.sx + sp.ox, ssy = sProj.sy + sp.oy
      let alphaS = Math.min(0.92, sp.alpha * (0.16 + 0.84 * sProj.depth01))
      if (sProj.z >= 0) {
        const dcx = ssx - cx, dcy = ssy - cy
        if (dcx * dcx + dcy * dcy < (24 * scale) * (24 * scale)) alphaS *= 0.45
        if (sp.resonant && sProj.depth01 > 0.56 && frontResonant.length < 44) frontResonant.push({ x: ssx, y: ssy })
        frontList.push({ sx: ssx, sy: ssy, mag: sp.mag, size: sp.size * sProj.p, alpha: alphaS, color: sp.color, spriteIdx: sp.spriteIdx, phase: sp.phase, kind: 'shell' })
      } else {
        backList.push({ sx: ssx, sy: ssy, mag: sp.mag, size: sp.size * sProj.p, alpha: alphaS, color: sp.color, spriteIdx: sp.spriteIdx, phase: sp.phase, kind: 'shell' })
      }
    }
    for (let j = 0; j < coreParticles.length; j++) {
      const cp = coreParticles[j]
      const cProj = projectStarfieldPoint3D(cp.bx * R, cp.by * R, cp.bz * R, cosY, sinY, cosX, sinX, cx, cy, fov, R)
      if (doPerturb) applyAmbientPerturb(cProj.sx, cProj.sy, cp, 56, 0.9 * (0.3 + 0.7 * cProj.depth01), cx, cy)
      const cItem = { sx: cProj.sx + cp.ox, sy: cProj.sy + cp.oy, mag: cp.mag, size: cp.size * cProj.p, alpha: Math.min(0.92, cp.alpha * (0.35 + 0.65 * cProj.depth01)), color: cp.color, spriteIdx: cp.spriteIdx, phase: cp.phase, kind: 'core' }
      if (cProj.z >= 0) frontList.push(cItem)
      else backList.push(cItem)
    }

    const renderStarBatch = (list) => {
      for (let k = 0; k < list.length; k++) {
        const item = list[k]
        const twk = reducedMotion ? 1 : (0.86 + 0.14 * Math.sin(simTime * 1.8 + item.phase))
        ctx.globalAlpha = Math.max(0.08, Math.min(0.95, item.alpha * twk))
        const sprite = item.mag >= 0.52 ? psfList[item.spriteIdx] : null
        if (sprite && ctx.drawImage) {
          const ds = Math.max(5.5, (4.8 + item.mag * 5.8) * (item.size / 1.4))
          ctx.drawImage(sprite, item.sx - ds * 0.5, item.sy - ds * 0.5, ds, ds)
        } else {
          const ps = item.size < 1.15 ? 1.1 : 1.35
          ctx.fillStyle = item.color
          ctx.fillRect(item.sx - ps * 0.5, item.sy - ps * 0.5, ps, ps)
        }
      }
      ctx.globalAlpha = 1
    }

    renderStarBatch(backList)
    const corePulse = reducedMotion ? 1 : (0.96 + 0.06 * Math.sin(simTime * 1.5))
    const coreSize = 68 * scale * corePulse
    if (psfCore && ctx.drawImage) {
      ctx.save?.()
      ctx.globalCompositeOperation = 'lighter'
      ctx.drawImage(psfCore, cx - coreSize * 0.5, cy - coreSize * 0.5, coreSize, coreSize)
      ctx.restore?.()
    }
    drawDiffractionCross(cx, cy, 16 * scale, '#ffe8b2', 0.56, 0.85)
    ctx.fillStyle = '#fffdf5'
    ctx.beginPath(); ctx.arc(cx, cy, 2.8 * scale, 0, Math.PI * 2); ctx.fill()

    ctx.save?.()
    ctx.strokeStyle = 'rgba(130, 214, 232, 0.14)'
    ctx.lineWidth = 0.45
    ctx.beginPath()
    for (let ga = 0; ga < frontResonant.length; ga++) {
      for (let gb = ga + 1; gb < frontResonant.length; gb++) {
        const gdx = frontResonant[ga].x - frontResonant[gb].x
        if (gdx > 30 || gdx < -30) continue
        const gdy = frontResonant[ga].y - frontResonant[gb].y
        if (gdy > 30 || gdy < -30) continue
        if (gdx * gdx + gdy * gdy < 900) {
          ctx.moveTo(frontResonant[ga].x, frontResonant[ga].y)
          ctx.lineTo(frontResonant[gb].x, frontResonant[gb].y)
        }
      }
    }
    ctx.stroke()
    ctx.restore?.()

    renderStarBatch(frontList)
    if (pointer.active && !drag.active && !lockedTarget) {
      ctx.save?.()
      ctx.strokeStyle = 'rgba(138, 224, 240, 0.18)'
      ctx.lineWidth = 0.55
      ctx.beginPath()
      for (let cf = 0; cf < frontList.length; cf++) {
        const fi = frontList[cf]
        if (fi.kind !== 'shell' || fi.alpha < 0.32) continue
        const cdx = fi.sx - pointer.x
        if (cdx > 58 || cdx < -58) continue
        const cdy = fi.sy - pointer.y
        if (cdy > 58 || cdy < -58) continue
        if (cdx * cdx + cdy * cdy < 58 * 58) {
          ctx.moveTo(fi.sx, fi.sy)
          ctx.lineTo(pointer.x, pointer.y)
        }
      }
      ctx.stroke()
      ctx.restore?.()
    }

    for (let rFront = 0; rFront < armillaryRings.length; rFront++) {
      drawArmillaryHalf(armillaryRings[rFront], projectedRings[rFront], true)
    }

    const outerSorted = beacons.concat(memoryStars).sort((a, b) => a.screenZ - b.screenZ)
    for (let st = 0; st < outerSorted.length; st++) {
      const obj = outerSorted[st]
      const dAlpha = 0.42 + 0.58 * obj.depth01
      const pulse = reducedMotion ? 1 : (0.9 + 0.1 * Math.sin(simTime * 2.1 + obj.phase))
      if (obj.kind === 'trait') {
        const sSize = (22 + 6 * obj.depth01) * obj.screenP * pulse
        const spImg = st % 2 === 0 ? psfCyan : psfBlue
        ctx.save?.(); ctx.globalAlpha = dAlpha
        if (spImg && ctx.drawImage) ctx.drawImage(spImg, obj.screenX - sSize * 0.5, obj.screenY - sSize * 0.5, sSize, sSize)
        ctx.restore?.()
        drawDiffractionCross(obj.screenX, obj.screenY, (8 + 3 * obj.depth01) * obj.screenP, '#d4f4ff', dAlpha * 0.72, 0.8)
        ctx.fillStyle = '#ffffff'; ctx.globalAlpha = Math.min(1, dAlpha + 0.1)
        ctx.beginPath(); ctx.arc(obj.screenX, obj.screenY, Math.max(1.8, 2.2 * obj.screenP), 0, Math.PI * 2); ctx.fill()
        ctx.globalAlpha = 1
      } else {
        const mSize = (28 + 6 * obj.depth01) * obj.screenP * pulse
        ctx.save?.(); ctx.globalAlpha = dAlpha
        if (psfGold && ctx.drawImage) ctx.drawImage(psfGold, obj.screenX - mSize * 0.5, obj.screenY - mSize * 0.5, mSize, mSize)
        ctx.restore?.()
        drawDiffractionCross(obj.screenX, obj.screenY, (12 + 4 * obj.depth01) * obj.screenP, '#ffe4a3', dAlpha * 0.85, 0.9)
        ctx.fillStyle = '#fffdf5'; ctx.globalAlpha = Math.min(1, dAlpha + 0.1)
        ctx.beginPath(); ctx.arc(obj.screenX, obj.screenY, Math.max(2.1, 2.6 * obj.screenP), 0, Math.PI * 2); ctx.fill()
        ctx.globalAlpha = 1
      }
    }

    const focusTarget = pinnedTarget || lockedTarget
    const hudEl = readHud()
    if (focusTarget) {
      drawCallout(focusTarget)
      const fPrefix = focusTarget.kind === 'core' ? '☉ ' : (focusTarget.kind === 'memory' ? '✦ 唤醒记忆：' : ('◈ ' + focusTarget.label + '：'))
      const fBody = focusTarget.kind === 'memory' ? focusTarget.label : focusTarget.detail
      const fHud = fPrefix + (focusTarget.kind === 'core' ? (focusTarget.label + ' — ' + fBody) : fBody) + (pinnedTarget === focusTarget ? '  [已固定，点击空白处解除]' : '  [点击固定]')
      if (hudEl && fHud !== lastHudText) { lastHudText = fHud; hudEl.textContent = fHud }
    } else if (hudEl && lastHudText !== defaultHudText) {
      lastHudText = defaultHudText
      hudEl.textContent = defaultHudText
    }
  }

  const resizeCanvas = () => {
    if (disposed) return
    const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null
    cssW = Math.max(240, Math.round(rect?.width || canvas.parentElement?.clientWidth || 640))
    dpr = Math.min(1.75, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1))
    canvas.width = Math.round(cssW * dpr)
    canvas.height = Math.round(cssH * dpr)
    ctx.setTransform?.(dpr, 0, 0, dpr, 0, 0)
    bakeBackdrop()
    drawFrame(0)
  }

  const tick = (now) => {
    if (disposed) return
    rafId = null
    if (!canAnimate()) return
    const dt = Math.min(0.05, Math.max(0.008, (now - lastTime) / 1000))
    lastTime = now
    drawFrame(dt)
    const needsMore = !reducedMotion || pointer.active || drag.active || collapsePulse > 0.01
      || Math.abs(drag.velYaw) > 0.0005 || Math.abs(drag.velPitch) > 0.0005
    if (needsMore) {
      rafId = raf(tick)
    } else if (reducedMotion) {
      resetAmbientOffsets()
      drawFrame(0)
    }
  }

  const ensureLoop = () => {
    if (!canAnimate() || rafId !== null) return
    lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now()
    rafId = raf(tick)
  }

  const onPointerDown = (e) => {
    const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : { left: 0, top: 0 }
    const px = e.clientX - rect.left, py = e.clientY - rect.top
    pointer.active = true; pointer.x = px; pointer.y = py
    drag.active = true; drag.lastX = px; drag.lastY = py; drag.moved = 0; drag.velYaw = 0; drag.velPitch = 0
    try { canvas.setPointerCapture?.(e.pointerId) } catch { /* ignore */ }
    if (reducedMotion) ensureLoop()
  }
  const onPointerMove = (e) => {
    const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : { left: 0, top: 0 }
    const px = e.clientX - rect.left, py = e.clientY - rect.top
    pointer.active = true; pointer.x = px; pointer.y = py
    if (drag.active) {
      const dx = px - drag.lastX, dy = py - drag.lastY
      drag.lastX = px; drag.lastY = py; drag.moved += Math.hypot(dx, dy)
      drag.velYaw = dx * 0.008; drag.velPitch = dy * 0.007
      drag.yaw += drag.velYaw
      drag.pitch = Math.max(-1.05, Math.min(1.05, drag.pitch + drag.velPitch))
    }
    if (reducedMotion) ensureLoop()
  }
  const onPointerUp = (e) => {
    if (!drag.active) return
    drag.active = false
    try { canvas.releasePointerCapture?.(e.pointerId) } catch { /* ignore */ }
    if (drag.moved < 6) {
      drawFrame(0)
      if (lockedTarget) pinnedTarget = pinnedTarget === lockedTarget ? null : lockedTarget
      else { pinnedTarget = null; collapsePulse = 1.0 }
      ensureLoop()
    }
  }
  const onPointerCancel = () => { drag.active = false; pointer.active = false; lockedTarget = null }
  const onPointerLeave = (e) => {
    pointer.active = false; lockedTarget = null
    if (!canvas.hasPointerCapture || !canvas.hasPointerCapture(e.pointerId)) drag.active = false
    if (reducedMotion && collapsePulse <= 0) resetAmbientOffsets()
    if (reducedMotion) drawFrame(0)
  }
  const onVisibilityChange = () => {
    if (canAnimate()) ensureLoop()
    else if (rafId !== null) { cancelRaf(rafId); rafId = null }
  }

  canvas.addEventListener?.('pointerdown', onPointerDown)
  canvas.addEventListener?.('pointermove', onPointerMove)
  canvas.addEventListener?.('pointerup', onPointerUp)
  canvas.addEventListener?.('pointercancel', onPointerCancel)
  canvas.addEventListener?.('pointerleave', onPointerLeave)
  if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', onVisibilityChange)
  if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
    resizeObs = new ResizeObserver(resizeCanvas)
    resizeObs.observe(canvas.parentElement)
  } else if (typeof window !== 'undefined') {
    window.addEventListener?.('resize', resizeCanvas)
  }

  resizeCanvas()
  if (!reducedMotion && canAnimate()) ensureLoop()

  return {
    setActive(active) {
      if (active && canAnimate()) ensureLoop()
      else if (!active && rafId !== null) { cancelRaf(rafId); rafId = null }
    },
    triggerWave() {
      collapsePulse = 1.0
      ensureLoop()
    },
    cleanup() {
      disposed = true
      if (rafId !== null) { cancelRaf(rafId); rafId = null }
      canvas.removeEventListener?.('pointerdown', onPointerDown)
      canvas.removeEventListener?.('pointermove', onPointerMove)
      canvas.removeEventListener?.('pointerup', onPointerUp)
      canvas.removeEventListener?.('pointercancel', onPointerCancel)
      canvas.removeEventListener?.('pointerleave', onPointerLeave)
      if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', onVisibilityChange)
      if (resizeObs) resizeObs.disconnect()
      else if (typeof window !== 'undefined') window.removeEventListener?.('resize', resizeCanvas)
    },
  }
}

const SHARED_PRESENTER_FUNCTIONS = [
  finiteOr,
  redactDisplayText,
  extractCoreOneLine,
  formatJepaModelValue,
  parseInlineMarkdownTokens,
  parseMarkdownBlocks,
  makePsfSprite,
  buildStarfieldScene,
  projectStarfieldPoint3D,
  mountStarfieldCanvas,
]

export function renderSharedPresenterScript({ indent = '' } = {}) {
  const rawBlock = [
    SHARED_PRESENTER_BEGIN,
    `const PLAIN_SETTLED_MAP = ${JSON.stringify(PLAIN_SETTLED_MAP, null, 2)}`,
    `const PLAIN_AXIS_LABELS = ${JSON.stringify(PLAIN_AXIS_LABELS, null, 2)}`,
    ...SHARED_PRESENTER_FUNCTIONS.map((fn) => fn.toString().replace(/\r\n/g, '\n')),
    SHARED_PRESENTER_END,
  ].join('\n\n')

  if (!indent) return rawBlock
  return rawBlock
    .split('\n')
    .map((line) => (line.length > 0 ? `${indent}${line}` : ''))
    .join('\n')
}

export function extractSharedPresenterRegion(sourceText) {
  const text = String(sourceText ?? '').replace(/\r\n/g, '\n')
  const lines = text.split('\n')
  const startIdx = lines.findIndex((l) => l.trim() === SHARED_PRESENTER_BEGIN)
  const endIdx = lines.findIndex((l, idx) => idx > startIdx && l.trim() === SHARED_PRESENTER_END)
  if (startIdx < 0 || endIdx < 0) return null
  return lines.slice(startIdx, endIdx + 1).join('\n')
}

export {
  PLAIN_SETTLED_MAP,
  PLAIN_AXIS_LABELS,
  finiteOr,
  redactDisplayText,
  extractCoreOneLine,
  formatJepaModelValue,
  parseInlineMarkdownTokens,
  parseMarkdownBlocks,
  makePsfSprite,
  buildStarfieldScene,
  projectStarfieldPoint3D,
  mountStarfieldCanvas,
}
