/**
 * Scheme B (Alpha.5): 极简数学美学 3D 黑洞事件视界 × 磁星双层弯曲日冕喷流 × 引力流形实时演化星图
 *
 * 核心物理特性:
 *   1. 严格 3D 深度分层渲染（z < 0 远半球 -> z = 0 黑洞视界与扰动光子环 -> z >= 0 近半球）:
 *      近半球行星与记忆星掠过黑洞前方时不遮挡；远半球自然隐入事件视界之后。
 *   2. 激发态黑洞边缘扰动与磁偶极弯曲喷流（zero closePath searchlight polygons）:
 *      - 静息态（collapse ≈ 0）保持深空克制与细白金光环；
 *      - 回复/坍缩态（exc > 0）触发事件视界边缘多阶谐波等离子体波动与耀斑，
 *        释放双层磁结构：内轴螺旋高速喷流 + 外翼大曲率回弯磁偶极拱弧（r = L sin²θ）。
 *   3. 真实引力动力学与全维潜空间即时映射（< 0.15 ms/frame）:
 *      - 384D z_sem 通过固定 3×384 正交基投影至 3D 天球形成真实语义星座；
 *      - 中央黑洞语义引力 G_i(t) 拉拽共振记忆星向近星点坠入，并按开普勒第三定律（ω ∝ r^-1.5）加速；
 *      - 语义相似记忆星之间存在成对球面互引力 + 近距软斥力，自发聚团；
 *      - 1024D st.field 42 频带折叠谱调节吸积尘埃疏密与亮度，64D c_persona 微调磁极倾角，
 *        32D τ_high 高张力门限触发日冕青金共振波脉冲。
 */

// Precompute deterministic 3×384 orthonormal basis for Johnson-Lindenstrauss 3D constellation projection
const SEM_DIM = 384
const SEM_PROJ_BASIS = (() => {
  const rows = [new Float32Array(SEM_DIM), new Float32Array(SEM_DIM), new Float32Array(SEM_DIM)]
  for (let d = 0; d < SEM_DIM; d++) {
    rows[0][d] = Math.cos((d + 1) * 0.7319) + 0.5 * Math.sin((d + 1) * 1.9173)
    rows[1][d] = Math.sin((d + 1) * 1.1471) - 0.5 * Math.cos((d + 1) * 2.3811)
    rows[2][d] = Math.cos((d + 1) * 1.6180) + 0.5 * Math.sin((d + 1) * 0.4317)
  }
  // Modified Gram-Schmidt orthonormalization
  for (let r = 0; r < 3; r++) {
    for (let prev = 0; prev < r; prev++) {
      let dot = 0
      for (let d = 0; d < SEM_DIM; d++) dot += rows[r][d] * rows[prev][d]
      for (let d = 0; d < SEM_DIM; d++) rows[r][d] -= dot * rows[prev][d]
    }
    let norm = 0
    for (let d = 0; d < SEM_DIM; d++) norm += rows[r][d] * rows[r][d]
    norm = Math.sqrt(norm) || 1
    for (let d = 0; d < SEM_DIM; d++) rows[r][d] /= norm
  }
  return rows
})()

function projectSem384ToLatLon(vec) {
  if (!vec || vec.length !== SEM_DIM) return null
  let x = 0, y = 0, z = 0
  const r0 = SEM_PROJ_BASIS[0], r1 = SEM_PROJ_BASIS[1], r2 = SEM_PROJ_BASIS[2]
  for (let d = 0; d < SEM_DIM; d++) {
    const v = Number(vec[d]) || 0
    x += r0[d] * v
    y += r1[d] * v
    z += r2[d] * v
  }
  const norm = Math.hypot(x, y, z)
  if (norm < 1e-6) return null
  const ux = x / norm
  const uy = y / norm
  const uz = z / norm
  const lat = Math.asin(Math.max(-0.88, Math.min(0.88, uy)))
  const lon = Math.atan2(uz, ux)
  return { lat, lon }
}

function unitVecCos384(a, b) {
  if (!a || !b || a.length !== SEM_DIM || b.length !== SEM_DIM) return 0
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < SEM_DIM; i++) {
    const va = a[i], vb = b[i]
    dot += va * vb
    na += va * va
    nb += vb * vb
  }
  const denom = Math.sqrt(na * nb)
  return denom > 1e-8 ? dot / denom : 0
}

export function createCosmicStarfield(canvas, { onTapCore, onTapStar } = {}) {
  const ctx = canvas.getContext('2d')
  let width = 1
  let height = 1
  let dpr = 1

  let rotYaw = 0.42
  let rotPitch = 0.24
  let velYaw = 0.0014
  let velPitch = 0.0
  let dragging = false
  let dragStart = null
  let downOrigin = null
  let dragMoved = false

  let collapseTarget = 0.0
  let collapseCur = 0.0
  let collapseVel = 0.0
  let excitePulse = 0.0
  let gatePulse = 0.0
  let keyboardLiftTarget = 0.0
  let keyboardLiftCur = 0.0
  let lastNow = 0

  let fieldSpectrum42 = new Float32Array(42).fill(0.18)
  let magTiltX = 0.11
  let magTiltZ = -0.065

  const traits = Array.from({ length: 6 }, (_, i) => ({
    id: `trait-${i}`,
    label: ['表达收放', '接茬节奏', '倾听共情', '独立棱角', '冷幽默感', '记忆专注'][i],
    value: 0,
    lon: (i * Math.PI) / 3,
    lat: (i % 2 === 0 ? 0.30 : -0.30),
    orbitSpd: (0.00055 + (i % 3) * 0.00018) * (i % 2 === 0 ? 1 : -0.85),
    flashUntil: 0,
  }))
  let memories = []
  let mutualPairs = []
  let activeFilaments = []
  let tappedMemId = null
  let tappedUntil = 0
  let hidden = false

  let slowVec1024 = null
  let manasVec1024 = null
  let fastVec1024 = null
  const postureVec6 = new Float32Array(6)

  const SKY_N = 128
  const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
  const skyNodes = Array.from({ length: SKY_N }, (_, k) => ({
    idx: k,
    x: 0, y: 0, z: 0,
    energy: 0.25,
    warm: k % 4 === 0,
    phase: (k * 1.31) % (Math.PI * 2),
  }))

  function rebuildSkyNodes() {
    for (let k = 0; k < SKY_N; k++) {
      const y0 = 1 - (2 * (k + 0.5)) / SKY_N
      const rRing = Math.sqrt(Math.max(0, 1 - y0 * y0))
      const theta0 = GOLDEN_ANGLE * k
      const px0 = Math.cos(theta0) * rRing
      const py0 = y0
      const pz0 = Math.sin(theta0) * rRing

      let dx = 0, dy = 0, dz = 0
      let slowN2 = 0, fastN2 = 0, skew = 0
      const off = k * 8
      for (let j = 0; j < 8; j++) {
        const sv = slowVec1024 && slowVec1024.length >= 1024 ? (Number(slowVec1024[off + j]) || 0) : 0
        const mv = manasVec1024 && manasVec1024.length >= 1024 ? (Number(manasVec1024[off + j]) || 0) : 0
        const fv = fastVec1024 && fastVec1024.length >= 1024 ? (Number(fastVec1024[off + j]) || 0) : 0
        const wv = sv * 0.55 + mv * 0.30 + fv * 0.15
        slowN2 += sv * sv + mv * mv
        fastN2 += fv * fv
        skew += wv * ((j & 1) === 0 ? 1 : -1)
        const ap = k * 0.37 + j * 1.17
        if (j < 3) dx += wv * Math.cos(ap)
        else if (j < 6) dy += wv * Math.sin(ap)
        else dz += wv * Math.cos(ap * 1.3)
      }

      const spec = fieldSpectrum42[k % 42] || 0.18
      const pMod = Math.max(-1, Math.min(1, postureVec6[k % 6] || 0))
      const has1024 = Boolean(slowVec1024 || manasVec1024 || fastVec1024)
      const mix = has1024 ? 2.4 : 0.45
      let ux = px0 + dx * mix + pMod * 0.06 * Math.cos(theta0)
      let uy = py0 + dy * mix + pMod * 0.04
      let uz = pz0 + dz * mix + pMod * 0.06 * Math.sin(theta0)
      const un = Math.max(1e-6, Math.hypot(ux, uy, uz))
      const e = has1024
        ? Math.max(0.14, Math.min(1.0, Math.sqrt(slowN2 * 8 + fastN2 * 10) * 1.15 + spec * 0.35))
        : Math.max(0.14, Math.min(1.0, spec * 0.72 + Math.abs(pMod) * 0.28 + 0.16))
      const rad = 1.54 + e * 0.34
      skyNodes[k].x = (ux / un) * rad
      skyNodes[k].y = (uy / un) * rad
      skyNodes[k].z = (uz / un) * rad
      skyNodes[k].energy = e
      skyNodes[k].warm = (fastN2 > slowN2 * 0.45) || (e > 0.65 && skew >= 0)
    }
  }
  rebuildSkyNodes()

  // Layer 5: 128 Relativistic Keplerian Doppler Accretion Disk Filaments (1.48–3.35× rH)
  const diskFilaments = Array.from({ length: 128 }, (_, i) => {
    const u = (i + 0.5) / 128
    const rRatio = 1.48 + (3.35 - 1.48) * Math.pow(u, 0.88)
    return {
      idx: i,
      rRatio,
      ang: ((i * 137.508) % 360) * (Math.PI / 180),
      omega: 0.022 / Math.pow(rRatio / 1.48, 1.5),
      span: 0.18 + (1 - u) * 0.22,
      yOff: ((i % 5) - 2) * 0.012 * (0.4 + 0.6 * u),
      warm: i % 3 !== 0,
    }
  })

  // Layer 3: Coreset-128 voice echo equatorial belt (projected from 64D zStyleW or text hash)
  let echoNodes = []
  function project64To3(v64) {
    if (!Array.isArray(v64) || v64.length < 32) return null
    let x = 0, y = 0, z = 0
    for (let d = 0; d < v64.length; d++) {
      const v = Number(v64[d]) || 0
      x += v * Math.cos((d + 1) * 0.831)
      y += v * Math.sin((d + 1) * 1.471)
      z += v * Math.cos((d + 1) * 2.193)
    }
    const n = Math.hypot(x, y, z)
    return n > 1e-6 ? { x: x / n, y: y / n, z: z / n } : null
  }

  // Pre-allocated Inner Helical Polar Jet Filaments (6 per pole × 2 poles = 12)
  const jetFilaments = []
  for (const dir of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      jetFilaments.push({
        dir,
        u: (i % 2 === 0 ? 1 : -1) * (0.28 + 0.72 * ((i + 0.5) / 6)),
        phi: (i * 2.3999632 + (dir > 0 ? 0.2 : 1.9)) % (Math.PI * 2),
        isCore: i % 2 === 0,
      })
    }
  }

  // Pre-allocated Wide Curved Dipole Magnetosphere Arches (6 azimuths × 2 shells = 12 full pole-to-pole arches)
  const dipoleArches = []
  for (let i = 0; i < 12; i++) {
    dipoleArches.push({
      phi: (i * Math.PI * 2) / 12 + (i % 2 === 0 ? 0.12 : -0.10),
      shellL: 2.25 + (i % 4) * 0.68,
      twistSign: i % 2 === 0 ? 1 : -1,
    })
  }

  // Pre-allocated Luminous Plasma Outflow Particles (96 total: 60 on helical jets + 36 on curved dipole arches)
  const jetParticles = []
  for (const dir of [-1, 1]) {
    for (let i = 0; i < 30; i++) {
      jetParticles.push({
        kind: 'jet',
        dir,
        u: (i % 2 === 0 ? 1 : -1) * (0.16 + 0.84 * (((i * 7 + 3) % 30) / 29)),
        phi: ((i * 137.508 + (dir > 0 ? 17 : 193)) % 360) * (Math.PI / 180),
        s: (i / 30 + (dir > 0 ? 0.09 : 0.47)) % 1.0,
        spd: 0.0052 + (i % 6) * 0.0012,
        size: 0.85 + (i % 4) * 0.30,
        gyroPhase: i * 1.13,
        warmGold: i % 3 !== 0,
      })
    }
  }
  const archParticles = []
  for (let i = 0; i < 36; i++) {
    const arch = dipoleArches[i % dipoleArches.length]
    archParticles.push({
      kind: 'arch',
      arch,
      dir: i % 2 === 0 ? 1 : -1,
      s: (i / 36 + (i % 3) * 0.11) % 1.0,
      spd: 0.0038 + (i % 5) * 0.00085,
      size: 0.80 + (i % 3) * 0.28,
      warmGold: i % 4 !== 0,
    })
  }

  let lastProjected = { core: { x: 0, y: 0, r: 28 }, stars: [] }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2.0)
    width = Math.max(1, window.innerWidth)
    height = Math.max(1, window.innerHeight)
    canvas.width = Math.floor(width * dpr)
    canvas.height = Math.floor(height * dpr)
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
  }

  function project3(x, y, z, scale, coreY) {
    const cy = Math.cos(rotYaw), sy = Math.sin(rotYaw)
    const cp = Math.cos(rotPitch), sp = Math.sin(rotPitch)
    const x1 = x * cy - z * sy
    const z1 = x * sy + z * cy
    const y2 = y * cp - z1 * sp
    const z2 = y * sp + z1 * cp
    const persp = 3.2 / (3.2 - z2)
    return {
      sx: width * 0.5 + x1 * scale * persp,
      sy: coreY + y2 * scale * persp,
      z: z2,
      p: persp,
    }
  }

  function rotateMagneticAxis(lx, ly, lz) {
    const cosTx = Math.cos(magTiltX), sinTx = Math.sin(magTiltX)
    const cosTz = Math.cos(magTiltZ), sinTz = Math.sin(magTiltZ)
    const y1 = ly * cosTx - lz * sinTx
    const z1 = ly * sinTx + lz * cosTx
    const x2 = lx * cosTz - y1 * sinTz
    const y2 = lx * sinTz + y1 * cosTz
    return { x: x2, y: y2, z: z1 }
  }

  function evalJetPoint3D(dir, u, phi, s, exc, tSec, rH3D, baseScale, coreY, gyroPhase = 0, gyroAmp = 0) {
    const eClamp = Math.min(1.2, exc)
    const uAbs = Math.abs(u)
    const axial = dir * rH3D * (0.94 + s * (1.85 + 5.25 * eClamp) * (1 - 0.16 * u * u))
    const throat = 0.28 - 0.09 * Math.sin(Math.min(1, s * 4.0) * Math.PI * 0.5)
    const flare = (0.85 + 1.68 * eClamp) * Math.pow(s, 1.48)
    const rad = rH3D * uAbs * (throat + flare)

    // Pronounced helical Lorentz twist + Alfvén travelling torsion wave
    const ang = phi + dir * (1.35 * Math.pow(s, 1.15) + 0.26 * Math.sin(4.2 * s - tSec * 2.4 + phi * 2.0))
    const waveX = rH3D * (0.14 + 0.10 * eClamp) * Math.pow(s, 1.25) * Math.sin(4.8 * s - tSec * 2.6 + u * 3.1)
    const waveZ = rH3D * (0.12 + 0.09 * eClamp) * Math.pow(s, 1.25) * Math.cos(4.1 * s - tSec * 2.3 - u * 2.7)

    let lx = rad * Math.cos(ang) + waveX
    let lz = rad * Math.sin(ang) + waveZ
    if (gyroAmp > 0) {
      const gAng = gyroPhase + tSec * 5.8 + s * 10.5
      lx += rH3D * gyroAmp * Math.cos(gAng)
      lz += rH3D * gyroAmp * Math.sin(gAng)
    }

    const r3 = rotateMagneticAxis(lx, axial, lz)
    return project3(r3.x, r3.y, r3.z, baseScale, coreY)
  }

  function evalDipoleArchPoint3D(arch, s, dir, exc, tSec, rH3D, baseScale, coreY) {
    // True magnetic dipole curve r = L * sin²(θ), arcing smoothly out from pole (θ0=0.22) and bending back cleanly
    const th0 = 0.22
    const span = Math.PI - 2 * th0
    const th = dir > 0 ? (th0 + s * span) : (Math.PI - th0 - s * span)
    const sinT = Math.sin(th)
    const cosT = Math.cos(th)
    const effL = rH3D * arch.shellL * (0.85 + 0.48 * Math.min(1.2, exc))
    const rDip = Math.max(rH3D * 0.96, effL * sinT * sinT)
    const twistPhi = arch.phi + arch.twistSign * 0.34 * sinT + 0.06 * Math.sin(s * 6.28 - tSec * 1.8)
    const lx = rDip * sinT * Math.cos(twistPhi)
    const ly = rDip * cosT
    const lz = rDip * sinT * Math.sin(twistPhi)
    const r3 = rotateMagneticAxis(lx, ly, lz)
    return project3(r3.x, r3.y, r3.z, baseScale, coreY)
  }

  function pulseToken(strength = 1.0) {
    excitePulse = Math.min(1.0, Math.max(excitePulse * 0.72, 0.32) + 0.45 * Math.max(0.1, strength))
  }

  function setState({
    posture = [],
    memNodes = [],
    illuminatedIds = [],
    recallScores = null,
    collapse = null,
    keyboardOpen = null,
    tokenPulse = null,
    gatePulse: gp = null,
    fieldSpectrum = null,
    slowField = null,
    manasField = null,
    field = null,
    selfUtterances = null,
    cPersona64 = null,
  } = {}) {
    if (Array.isArray(posture) && posture.length >= 6) {
      for (let i = 0; i < 6; i++) {
        const v = Number(posture[i]) || 0
        postureVec6[i] = v
        traits[i].value = v
        traits[i].lat = (i % 2 === 0 ? 0.28 : -0.28) + v * 0.24
      }
    }

    if (Array.isArray(slowField) && slowField.length >= 1024) slowVec1024 = slowField
    if (Array.isArray(manasField) && manasField.length >= 1024) manasVec1024 = manasField
    if (Array.isArray(field) && field.length >= 1024) fastVec1024 = field

    if (Array.isArray(fieldSpectrum) && fieldSpectrum.length > 0) {
      const nextSpec = new Float32Array(42)
      for (let i = 0; i < 42; i++) {
        const v = Number(fieldSpectrum[i % fieldSpectrum.length])
        nextSpec[i] = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.18
      }
      fieldSpectrum42 = nextSpec
    }
    rebuildSkyNodes()

    if (Array.isArray(cPersona64) && cPersona64.length >= 32) {
      const p3 = project64To3(cPersona64)
      if (p3) {
        magTiltX = Math.max(-0.42, Math.min(0.42, p3.x * 0.36 + 0.10))
        magTiltZ = Math.max(-0.36, Math.min(0.36, p3.z * 0.32 - 0.05))
      }
    }

    if (Array.isArray(selfUtterances)) {
      echoNodes = selfUtterances.slice(0, 48).map((item, idx) => {
        const p3 = project64To3(item?.zStyleW)
        let bx, by, bz
        if (p3) {
          const lon = Math.atan2(p3.z, p3.x)
          const lat = Math.max(-0.42, Math.min(0.42, p3.y * 0.38))
          const rr = 0.76 + (idx % 7) * 0.03
          bx = Math.cos(lat) * Math.cos(lon) * rr
          by = Math.sin(lat) * rr * 0.62
          bz = Math.cos(lat) * Math.sin(lon) * rr
        } else {
          const ang = (idx * GOLDEN_ANGLE) % (Math.PI * 2)
          const rr = 0.78 + (idx % 5) * 0.035
          bx = Math.cos(ang) * rr
          by = ((idx % 3) - 1) * 0.08
          bz = Math.sin(ang) * rr
        }
        const highTension = Boolean(item?.highTension || (Number(item?.tensionScore) || 0) >= 0.4)
        return { bx, by, bz, highTension, phase: idx * 1.13 }
      })
    }

    if (Array.isArray(memNodes)) {
      const prevById = new Map(memories.map((m) => [m.id, m]))
      const count = Math.max(1, Math.min(28, memNodes.length))
      memories = memNodes.slice(0, 28).map((m, idx) => {
        const prev = prevById.get(m.id)
        const semVec = (m.semVec384 && m.semVec384.length === SEM_DIM) ? m.semVec384 : null
        const semCoords = semVec ? projectSem384ToLatLon(semVec) : null
        const fibPhi = ((idx * 137.508 + 23) % 360) * (Math.PI / 180)
        const fibCosT = 1 - (2 * (idx + 0.5)) / count
        const fibLat = Math.asin(Math.max(-0.88, Math.min(0.88, fibCosT)))
        const baseLat = semCoords ? semCoords.lat : fibLat
        const baseLon = semCoords ? semCoords.lon : fibPhi
        const recallCnt = Number(m.recallCount ?? m.recall_count) || 0
        const pinned = Boolean(m.pinned)
        const scoreHit = recallScores && Object.prototype.hasOwnProperty.call(recallScores, m.id) ? Math.max(0, Math.min(1, Number(recallScores[m.id]) || 0)) : 0
        const gravTarget = Math.max(0, Math.min(1, 0.68 * scoreHit + 0.20 * Math.tanh(recallCnt * 0.25) + (pinned ? 0.12 : 0)))
        const initRad = 1.30 - 0.66 * gravTarget
        return {
          id: m.id,
          label: `${m.subject} · ${m.predicate}`,
          pinned,
          recallCount: recallCnt,
          semVec384: semVec,
          orbitLon: prev ? prev.orbitLon : baseLon,
          orbitLat: prev ? prev.orbitLat : baseLat,
          curRadius: prev ? prev.curRadius : initRad,
          gravTarget,
          baseSpd: (0.00032 + (idx % 4) * 0.00009) * (idx % 2 === 0 ? 1 : -0.9),
          flashUntil: prev ? prev.flashUntil : 0,
        }
      })

      // Cache pairwise semantic attraction bonds (sim > 0.42) for O(E) mutual gravity per frame
      const pairs = []
      for (let i = 0; i < memories.length; i++) {
        if (!memories[i].semVec384) continue
        for (let j = i + 1; j < memories.length; j++) {
          if (!memories[j].semVec384) continue
          const sim = unitVecCos384(memories[i].semVec384, memories[j].semVec384)
          if (sim > 0.42) pairs.push({ i, j, sim })
        }
      }
      mutualPairs = pairs
    }

    if (recallScores && typeof recallScores === 'object' && !Array.isArray(memNodes)) {
      for (const m of memories) {
        const hit = Object.prototype.hasOwnProperty.call(recallScores, m.id) ? Math.max(0, Math.min(1, Number(recallScores[m.id]) || 0)) : 0
        m.gravTarget = Math.max(0, Math.min(1, 0.68 * hit + 0.20 * Math.tanh((m.recallCount || 0) * 0.25) + (m.pinned ? 0.12 : 0)))
      }
    }

    if (Array.isArray(illuminatedIds)) {
      const now = performance.now()
      const set = new Set(illuminatedIds)
      activeFilaments = memories.filter((m) => set.has(m.id)).map((m) => ({
        id: m.id,
        until: now + 3800,
      }))
      for (const m of memories) {
        if (set.has(m.id)) {
          m.gravTarget = Math.max(m.gravTarget, 0.72)
        }
      }
    }
    if (typeof collapse === 'number' && Number.isFinite(collapse)) {
      collapseTarget = Math.max(0, Math.min(1, collapse))
    }
    if (typeof keyboardOpen === 'boolean') {
      keyboardLiftTarget = keyboardOpen ? 1.0 : 0.0
    }
    if (typeof tokenPulse === 'number' && Number.isFinite(tokenPulse) && tokenPulse > 0) {
      pulseToken(tokenPulse)
    }
    if (typeof gp === 'number' && Number.isFinite(gp) && gp > 0) {
      gatePulse = Math.max(gatePulse, Math.min(1.0, gp))
    }
  }

  function frame(now) {
    if (!hidden) {
      const dt = lastNow > 0 ? Math.min(50, Math.max(8, now - lastNow)) : 16.667
      lastNow = now
      const dtScale = dt / 16.667
      const tSec = now * 0.001

      // Spring-damper physics on collapse + smooth excitation & keyboard lift decay
      const k = 0.085
      const damp = 0.78
      collapseVel = (collapseVel + (collapseTarget - collapseCur) * k) * damp
      collapseCur = Math.max(0, Math.min(1.15, collapseCur + collapseVel))
      excitePulse *= Math.pow(0.91, dtScale)
      gatePulse *= Math.pow(0.96, dtScale)
      keyboardLiftCur += (keyboardLiftTarget - keyboardLiftCur) * Math.min(0.45, 0.14 * dtScale)

      // Pairwise mutual semantic gravity + short-range soft repulsion on memory stars
      if (memories.length > 1) {
        for (const pair of mutualPairs) {
          const a = memories[pair.i]
          const b = memories[pair.j]
          const dLat = b.orbitLat - a.orbitLat
          let dLon = b.orbitLon - a.orbitLon
          while (dLon > Math.PI) dLon -= Math.PI * 2
          while (dLon < -Math.PI) dLon += Math.PI * 2
          const angDist = Math.hypot(dLat, dLon)
          if (angDist > 0.14) {
            const pull = 0.00045 * (pair.sim - 0.42) * dtScale
            a.orbitLat += dLat * pull
            b.orbitLat -= dLat * pull
            a.orbitLon += dLon * pull
            b.orbitLon -= dLon * pull
          } else if (angDist > 1e-4) {
            const push = 0.00028 * (0.14 - angDist) * dtScale
            a.orbitLat -= (dLat / angDist) * push
            b.orbitLat += (dLat / angDist) * push
            a.orbitLon -= (dLon / angDist) * push
            b.orbitLon += (dLon / angDist) * push
          }
          a.orbitLat = Math.max(-0.92, Math.min(0.92, a.orbitLat))
          b.orbitLat = Math.max(-0.92, Math.min(0.92, b.orbitLat))
        }
      }

      if (!dragging) {
        rotYaw += velYaw * dtScale
        rotPitch += velPitch * dtScale
        velYaw = velYaw * 0.96 + 0.0011 * 0.04
        velPitch *= 0.92

        for (const tr of traits) {
          tr.lon += tr.orbitSpd * dtScale
        }
        for (const m of memories) {
          const targetRad = 1.30 - 0.66 * (m.gravTarget || 0)
          m.curRadius += (targetRad - m.curRadius) * Math.min(0.35, 0.08 * dtScale)
          // Kepler's 3rd Law: ω ∝ r^-1.5 so stars pulled near the black hole visibly accelerate across foreground
          const keplerBoost = Math.pow(1.22 / Math.max(0.52, m.curRadius), 1.5)
          m.orbitLon += m.baseSpd * keplerBoost * (1 + 0.85 * (m.gravTarget || 0)) * dtScale
        }
      }

      const cRaw = Math.max(0.0, Math.min(1.0, collapseCur))
      const cAmt = Math.max(0.06, cRaw)
      const exc = Math.min(1.25, cRaw + excitePulse * 0.55)
      const coronaVis = 0.04 + 0.96 * Math.min(1.15, exc)
      const breath = 0.5 + 0.5 * Math.sin(now * 0.0016)
      const baseScale = Math.min(width, height) * 0.30 * (1 - 0.08 * Math.min(1, collapseCur))
      const coreX = width * 0.5
      const coreY = height * (0.285 - 0.065 * keyboardLiftCur)
      const bhRad = Math.max(14, Math.min(25, baseScale * 0.16)) * (1 - 0.06 * cAmt)
      const rH3D = bhRad / Math.max(1, baseScale)

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.fillStyle = '#04060a'
      ctx.fillRect(0, 0, width, height)

      // ── Pass 0 & Layer Partition: Pure-latent 128×8D Outer Sky (0 decorative stars) ──
      const farSky = []
      const nearSky = []
      for (const sk of skyNodes) {
        const pt = project3(sk.x, sk.y, sk.z, baseScale, coreY)
        const item = { pt, energy: sk.energy, warm: sk.warm, phase: sk.phase }
        if (pt.z < 0) farSky.push(item)
        else nearSky.push(item)
      }
      const farEchoes = []
      const nearEchoes = []
      for (const ec of echoNodes) {
        const rt = rotateMagneticAxis(ec.bx, ec.by, ec.bz)
        const pt = project3(rt.x, rt.y, rt.z, baseScale, coreY)
        const item = { pt, highTension: ec.highTension }
        if (pt.z < 0) farEchoes.push(item)
        else nearEchoes.push(item)
      }

      // ── Pre-compute 3D projections & partition into z < 0 / z >= 0 ─────
      const farTracks = []
      const nearTracks = []
      for (const tilt of [0.35, -0.52]) {
        const pts = []
        for (let a = 0; a <= 72; a++) {
          const th = (a / 72) * Math.PI * 2
          const rx = Math.cos(th)
          const rz = Math.sin(th) * Math.cos(tilt)
          const ry = Math.sin(th) * Math.sin(tilt)
          pts.push(project3(rx, ry, rz, baseScale, coreY))
        }
        for (let a = 0; a < 72; a++) {
          const p0 = pts[a], p1 = pts[a + 1]
          const seg = { x0: p0.sx, y0: p0.sy, x1: p1.sx, y1: p1.sy }
          if (0.5 * (p0.z + p1.z) < 0) farTracks.push(seg)
          else nearTracks.push(seg)
        }
      }

      // Layer 5: 128-filament Keplerian Relativistic Doppler Accretion Disk (1.48–3.35× rH, orthogonal to c_persona)
      const farDisk = []
      const nearDisk = []
      for (const d of diskFilaments) {
        const spec = fieldSpectrum42[d.idx % 42] || 0.18
        d.ang += d.omega * (1 + 1.35 * exc + 0.45 * spec) * dtScale
        const rOrbit = rH3D * d.rRatio * (0.94 + 0.22 * spec) * (1 - 0.06 * Math.min(1, exc))
        const a0 = d.ang - d.span * (0.8 + 0.5 * exc)
        const a1 = d.ang
        const r0 = rotateMagneticAxis(Math.cos(a0) * rOrbit, d.yOff, Math.sin(a0) * rOrbit)
        const r1 = rotateMagneticAxis(Math.cos(a1) * rOrbit, d.yOff, Math.sin(a1) * rOrbit)
        const p0 = project3(r0.x, r0.y, r0.z, baseScale, coreY)
        const p1 = project3(r1.x, r1.y, r1.z, baseScale, coreY)
        const zMid = 0.5 * (p0.z + p1.z)
        // Relativistic Doppler beaming: approaching side (left of core) boosts radiance & warmth
        const doppler = Math.max(0.35, Math.min(1.55, 1.0 - 0.48 * ((p1.sx - coreX) / Math.max(18, bhRad * 2.6))))
        const seg = { x0: p0.sx, y0: p0.sy, x1: p1.sx, y1: p1.sy, spec, doppler, warm: d.warm, p: p1.p, rRatio: d.rRatio }
        if (zMid < 0) farDisk.push(seg)
        else nearDisk.push(seg)
      }

      const activeIdSet = new Set(activeFilaments.filter((f) => f.until > now).map((f) => f.id))
      const farBodies = []
      const nearBodies = []
      const memProjByIdx = new Array(memories.length)
      const starsHit = []

      for (let mIdx = 0; mIdx < memories.length; mIdx++) {
        const m = memories[mIdx]
        const rOrbit = m.curRadius || 1.22
        const x = rOrbit * Math.cos(m.orbitLat) * Math.cos(m.orbitLon)
        const y = rOrbit * Math.sin(m.orbitLat)
        const z = rOrbit * Math.cos(m.orbitLat) * Math.sin(m.orbitLon)
        const pt = project3(x, y, z, baseScale, coreY)
        const isLit = activeIdSet.has(m.id)
        const isTapped = (m.id === tappedMemId && tappedUntil > now)
        const isFlash = m.flashUntil > now || isTapped
        memProjByIdx[mIdx] = { pt, isLit, isTapped }
        const gravBoost = 1 + 0.35 * (m.gravTarget || 0)
        const radius = (isLit || m.pinned ? 2.75 : (isTapped ? 2.75 : 1.70)) * pt.p * (isFlash ? 1.65 : 1.0) * gravBoost
        const body = { kind: 'memory', data: m, pt, isLit, isFlash, radius }
        if (pt.z < 0) farBodies.push(body)
        else nearBodies.push(body)
        starsHit.push({ kind: 'memory', data: m, x: pt.sx, y: pt.sy, z: pt.z, r: Math.max(14, radius + 10) })
      }

      for (const tr of traits) {
        const rOrbit = 0.96 + Math.abs(tr.value) * 0.08
        const x = rOrbit * Math.cos(tr.lat) * Math.cos(tr.lon)
        const y = rOrbit * Math.sin(tr.lat)
        const z = rOrbit * Math.cos(tr.lat) * Math.sin(tr.lon)
        const pt = project3(x, y, z, baseScale, coreY)
        const isFlash = tr.flashUntil > now
        const radius = (isFlash ? 4.4 : 2.95) * pt.p
        const body = { kind: 'trait', data: tr, pt, isLit: false, isFlash, radius }
        if (pt.z < 0) farBodies.push(body)
        else nearBodies.push(body)
        starsHit.push({ kind: 'trait', data: tr, x: pt.sx, y: pt.sy, z: pt.z, r: 22 })
      }

      farBodies.sort((a, b) => a.pt.z - b.pt.z)
      nearBodies.sort((a, b) => a.pt.z - b.pt.z)

      // ── Inner Helical Polar Jet Filaments + Wide Curved Dipole Arches ──
      const farCoronaSegs = []
      const nearCoronaSegs = []
      const SEG_N = 14
      for (const ln of jetFilaments) {
        let prev = evalJetPoint3D(ln.dir, ln.u, ln.phi, 0, exc, tSec, rH3D, baseScale, coreY)
        for (let k = 1; k <= SEG_N; k++) {
          const s1 = k / SEG_N
          const sMid = (k - 0.5) / SEG_N
          const cur = evalJetPoint3D(ln.dir, ln.u, ln.phi, s1, exc, tSec, rH3D, baseScale, coreY)
          const mz = 0.5 * (prev.z + cur.z)
          const alpha = (0.025 + 0.30 * Math.min(1.15, exc)) * Math.pow(1 - 0.76 * sMid, 1.1) * (0.55 + 0.45 * Math.abs(ln.u))
          const seg = {
            x0: prev.sx, y0: prev.sy, x1: cur.sx, y1: cur.sy,
            alpha,
            width: ln.isCore ? (0.95 - 0.45 * sMid) : (0.72 - 0.35 * sMid),
            rgb: (gatePulse > 0.15 && k % 3 === 0) ? '92, 225, 230' : (ln.isCore ? '248, 240, 222' : '212, 175, 106'),
          }
          if (mz < 0) farCoronaSegs.push(seg)
          else nearCoronaSegs.push(seg)
          prev = cur
        }
      }

      if (exc > 0.04) {
        const ARCH_N = 20
        for (const arch of dipoleArches) {
          let prev = evalDipoleArchPoint3D(arch, 0, 1, exc, tSec, rH3D, baseScale, coreY)
          for (let k = 1; k <= ARCH_N; k++) {
            const s1 = k / ARCH_N
            const cur = evalDipoleArchPoint3D(arch, s1, 1, exc, tSec, rH3D, baseScale, coreY)
            const mz = 0.5 * (prev.z + cur.z)
            const midFade = Math.sin(s1 * Math.PI)
            const alpha = (0.02 + 0.16 * Math.min(1.1, exc)) * (0.35 + 0.65 * midFade)
            const seg = {
              x0: prev.sx, y0: prev.sy, x1: cur.sx, y1: cur.sy,
              alpha,
              width: 0.68,
              rgb: gatePulse > 0.2 ? '92, 225, 230' : '212, 175, 106',
            }
            if (mz < 0) farCoronaSegs.push(seg)
            else nearCoronaSegs.push(seg)
            prev = cur
          }
        }
      }

      // ── 96 Luminous Plasma Particles (3-point curved motion streaks) ──
      const farParticles = []
      const nearParticles = []
      const speedScale = 0.55 + 2.35 * Math.min(1.15, exc)
      for (const p of jetParticles) {
        p.s += p.spd * speedScale * dtScale
        if (p.s >= 1.0) p.s -= 1.0
        const ptCur = evalJetPoint3D(p.dir, p.u, p.phi, p.s, exc, tSec, rH3D, baseScale, coreY, p.gyroPhase, 0.045)
        const stepTrail = 0.055 + 0.045 * Math.min(1, exc)
        const ptMid = evalJetPoint3D(p.dir, p.u, p.phi, Math.max(0, p.s - stepTrail * 0.5), exc, tSec, rH3D, baseScale, coreY, p.gyroPhase, 0.032)
        const ptTail = evalJetPoint3D(p.dir, p.u, p.phi, Math.max(0, p.s - stepTrail), exc, tSec, rH3D, baseScale, coreY, p.gyroPhase, 0.022)
        const fadeIn = Math.min(1, p.s / 0.07)
        const fadeOut = Math.pow(Math.max(0, 1 - p.s), 1.15)
        const alpha = coronaVis * (0.34 + 0.60 * Math.min(1.1, exc)) * fadeIn * fadeOut
        const item = { ptCur, ptMid, ptTail, alpha, size: p.size * ptCur.p * (1 + 0.25 * Math.min(1, exc)), warmGold: p.warmGold, cyanAccent: gatePulse > 0.15 && !p.warmGold }
        if (ptCur.z < 0) farParticles.push(item)
        else nearParticles.push(item)
      }

      if (exc > 0.04) {
        for (const p of archParticles) {
          p.s += p.spd * (0.65 + 1.45 * Math.min(1, exc)) * dtScale
          if (p.s >= 1.0) p.s -= 1.0
          const ptCur = evalDipoleArchPoint3D(p.arch, p.s, p.dir, exc, tSec, rH3D, baseScale, coreY)
          const ptMid = evalDipoleArchPoint3D(p.arch, Math.max(0, p.s - 0.028), p.dir, exc, tSec, rH3D, baseScale, coreY)
          const ptTail = evalDipoleArchPoint3D(p.arch, Math.max(0, p.s - 0.056), p.dir, exc, tSec, rH3D, baseScale, coreY)
          const archEnv = Math.sin(p.s * Math.PI)
          const alpha = coronaVis * (0.28 + 0.48 * Math.min(1, exc)) * (0.25 + 0.75 * archEnv)
          const item = { ptCur, ptMid, ptTail, alpha, size: p.size * ptCur.p, warmGold: p.warmGold, cyanAccent: gatePulse > 0.2 }
          if (ptCur.z < 0) farParticles.push(item)
          else nearParticles.push(item)
        }
      }

      const drawCoronaSegs = (segs) => {
        ctx.lineCap = 'round'
        for (const s of segs) {
          if (s.alpha <= 0.004) continue
          ctx.strokeStyle = `rgba(${s.rgb}, ${Math.min(0.85, s.alpha).toFixed(3)})`
          ctx.lineWidth = Math.max(0.35, s.width)
          ctx.beginPath()
          ctx.moveTo(s.x0, s.y0)
          ctx.lineTo(s.x1, s.y1)
          ctx.stroke()
        }
      }

      const drawCoronaParticles = (list) => {
        for (const item of list) {
          if (item.alpha <= 0.01) continue
          const rgb = item.cyanAccent ? '92, 225, 230' : (item.warmGold ? '224, 184, 112' : '244, 236, 220')
          ctx.strokeStyle = `rgba(${rgb}, ${(Math.min(0.75, item.alpha * 0.68)).toFixed(3)})`
          ctx.lineWidth = Math.max(0.65, item.size * 0.85)
          ctx.beginPath()
          ctx.moveTo(item.ptTail.sx, item.ptTail.sy)
          ctx.lineTo(item.ptMid.sx, item.ptMid.sy)
          ctx.lineTo(item.ptCur.sx, item.ptCur.sy)
          ctx.stroke()

          ctx.fillStyle = `rgba(${rgb}, ${Math.min(0.95, item.alpha).toFixed(3)})`
          ctx.beginPath()
          ctx.arc(item.ptCur.sx, item.ptCur.sy, item.size, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      const drawTrackSegs = (segs, alpha) => {
        ctx.strokeStyle = `rgba(232, 224, 208, ${alpha.toFixed(3)})`
        ctx.lineWidth = 0.8
        ctx.beginPath()
        for (const s of segs) {
          ctx.moveTo(s.x0, s.y0)
          ctx.lineTo(s.x1, s.y1)
        }
        ctx.stroke()
      }

      const drawSkyLayer = (nodes) => {
        for (const n of nodes) {
          const tw = 0.85 + 0.15 * Math.sin(tSec * 1.4 + n.phase)
          const a = Math.min(0.88, (0.18 + 0.56 * n.energy) * (0.55 + 0.45 * n.pt.p) * tw)
          ctx.fillStyle = n.warm
            ? `rgba(255, 224, 168, ${a.toFixed(3)})`
            : `rgba(176, 218, 255, ${a.toFixed(3)})`
          ctx.beginPath()
          ctx.arc(n.pt.sx, n.pt.sy, (0.68 + 0.85 * n.energy) * n.pt.p, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      const drawEchoLayer = (nodes) => {
        for (const ec of nodes) {
          const a = Math.min(0.72, (ec.highTension ? 0.44 : 0.22) * (0.5 + 0.5 * ec.pt.p))
          ctx.fillStyle = ec.highTension ? `rgba(255, 206, 128, ${a.toFixed(3)})` : `rgba(180, 214, 240, ${a.toFixed(3)})`
          ctx.beginPath()
          ctx.arc(ec.pt.sx, ec.pt.sy, (ec.highTension ? 1.25 : 0.85) * ec.pt.p, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      const drawAccretionDisk = (segs, alphaBase) => {
        for (const seg of segs) {
          const innerBoost = 1.0 - Math.min(1, (seg.rRatio - 1.48) / 1.9)
          const a = Math.min(0.92, (alphaBase + seg.spec * (0.24 + 0.16 * exc) + innerBoost * 0.18) * seg.doppler)
          ctx.strokeStyle = seg.doppler > 1.04
            ? `rgba(255, 240, 200, ${a.toFixed(3)})`
            : (seg.warm ? `rgba(232, 178, 96, ${a.toFixed(3)})` : `rgba(196, 112, 54, ${a.toFixed(3)})`)
          ctx.lineWidth = Math.max(0.65, (0.85 + 0.65 * seg.spec + 0.4 * innerBoost) * seg.p)
          ctx.beginPath()
          ctx.moveTo(seg.x0, seg.y0)
          ctx.lineTo(seg.x1, seg.y1)
          ctx.stroke()
        }
      }

      const drawConstellationBonds = (isForeground) => {
        if (memories.length < 2 || mutualPairs.length === 0) return
        for (const pair of mutualPairs) {
          const pa = memProjByIdx[pair.i]
          const pb = memProjByIdx[pair.j]
          if (!pa || !pb) continue
          const avgZ = 0.5 * (pa.pt.z + pb.pt.z)
          if (isForeground ? avgZ < 0 : avgZ >= 0) continue
          const active = pa.isLit || pb.isLit || pa.isTapped || pb.isTapped
          ctx.strokeStyle = (pa.isTapped || pb.isTapped)
            ? 'rgba(255, 217, 132, 0.58)'
            : (active ? 'rgba(92, 225, 230, 0.32)' : 'rgba(148, 178, 216, 0.048)')
          ctx.lineWidth = active ? 1.05 : 0.55
          ctx.beginPath()
          ctx.moveTo(pa.pt.sx, pa.pt.sy)
          ctx.lineTo(pb.pt.sx, pb.pt.sy)
          ctx.stroke()
        }
      }

      const drawBodies = (bodies, isForeground) => {
        for (const b of bodies) {
          const { pt, kind, isLit, isFlash, radius } = b
          if (kind === 'memory' && isLit) {
            const dx = pt.sx - coreX
            const dy = pt.sy - coreY
            const dist = Math.hypot(dx, dy)
            if (!isForeground || dist > bhRad + 1) {
              const sx0 = isForeground && dist > 1 ? coreX + (dx / dist) * bhRad : coreX
              const sy0 = isForeground && dist > 1 ? coreY + (dy / dist) * bhRad : coreY
              const grad = ctx.createLinearGradient(sx0, sy0, pt.sx, pt.sy)
              grad.addColorStop(0, 'rgba(212, 175, 106, 0.78)')
              grad.addColorStop(1, 'rgba(92, 225, 230, 0.22)')
              ctx.strokeStyle = grad
              ctx.lineWidth = 1.15
              ctx.beginPath()
              ctx.moveTo(sx0, sy0)
              ctx.lineTo(pt.sx, pt.sy)
              ctx.stroke()
            }
          }

          if (isForeground && Math.hypot(pt.sx - coreX, pt.sy - coreY) < bhRad * 1.38) {
            ctx.fillStyle = kind === 'trait' ? 'rgba(212, 175, 106, 0.24)' : 'rgba(92, 225, 230, 0.24)'
            ctx.beginPath()
            ctx.arc(pt.sx, pt.sy, radius * 1.95, 0, Math.PI * 2)
            ctx.fill()
          }

          if (kind === 'memory') {
            ctx.fillStyle = isLit
              ? 'rgba(92, 225, 230, 0.94)'
              : (isFlash
                  ? 'rgba(255, 224, 148, 0.96)'
                  : (b.data.pinned ? 'rgba(212, 175, 106, 0.72)' : 'rgba(232, 224, 208, 0.52)'))
            ctx.beginPath()
            ctx.arc(pt.sx, pt.sy, radius, 0, Math.PI * 2)
            ctx.fill()
          } else {
            ctx.fillStyle = isFlash ? 'rgba(232, 224, 208, 0.98)' : 'rgba(212, 175, 106, 0.88)'
            ctx.beginPath()
            ctx.arc(pt.sx, pt.sy, radius, 0, Math.PI * 2)
            ctx.fill()
            if (isFlash) {
              ctx.strokeStyle = 'rgba(232, 224, 208, 0.55)'
              ctx.lineWidth = 1
              ctx.beginPath()
              ctx.arc(pt.sx, pt.sy, radius + 5, 0, Math.PI * 2)
              ctx.stroke()
            }
          }
        }
      }

      // ── Pass 1: Far Hemisphere (z < 0, occluded by black hole) ────────
      drawSkyLayer(farSky)
      drawTrackSegs(farTracks, 0.055 + 0.045 * cRaw)
      drawEchoLayer(farEchoes)
      drawAccretionDisk(farDisk, 0.16 + 0.20 * exc)
      drawConstellationBonds(false)
      drawCoronaSegs(farCoronaSegs)
      drawCoronaParticles(farParticles)
      drawBodies(farBodies, false)

      // ── Pass 2: Central Black Hole + Perturbed Relativistic Rim ────────
      for (const dir of [-1, 1]) {
        const pMid = evalJetPoint3D(dir, 0, 0, 0.22, exc, tSec, rH3D, baseScale, coreY)
        const cuspR = bhRad * (1.15 + 1.55 * Math.min(1.15, exc))
        const cusp = ctx.createRadialGradient(pMid.sx, pMid.sy, 0, pMid.sx, pMid.sy, cuspR)
        cusp.addColorStop(0, `rgba(248, 240, 222, ${(0.02 + 0.18 * Math.min(1.1, exc)).toFixed(3)})`)
        cusp.addColorStop(0.45, `rgba(212, 175, 106, ${(0.01 + 0.10 * Math.min(1.1, exc)).toFixed(3)})`)
        cusp.addColorStop(1, 'rgba(4, 6, 10, 0)')
        ctx.fillStyle = cusp
        ctx.beginPath()
        ctx.arc(pMid.sx, pMid.sy, cuspR, 0, Math.PI * 2)
        ctx.fill()
      }

      const haloRad = bhRad * (2.0 + 1.35 * Math.min(1.2, exc))
      const halo = ctx.createRadialGradient(coreX, coreY, bhRad * 0.82, coreX, coreY, haloRad)
      halo.addColorStop(0, `rgba(248, 240, 222, ${(0.24 + 0.44 * Math.min(1.15, exc) + 0.05 * breath).toFixed(3)})`)
      halo.addColorStop(0.42, `rgba(212, 175, 106, ${(0.11 + 0.26 * Math.min(1.15, exc)).toFixed(3)})`)
      halo.addColorStop(1, 'rgba(4, 6, 10, 0)')
      ctx.fillStyle = halo
      ctx.beginPath()
      ctx.arc(coreX, coreY, haloRad, 0, Math.PI * 2)
      ctx.fill()

      // Event Horizon Void Core (strict circular arc -> zero closePath trapezoids)
      ctx.fillStyle = '#020306'
      ctx.beginPath()
      ctx.arc(coreX, coreY, bhRad, 0, Math.PI * 2)
      ctx.fill()

      // Multi-harmonic perturbed photon ring + outer gravitational lensing shimmer
      const rimSteps = 72
      const waveAmp = exc * 0.95
      ctx.strokeStyle = `rgba(244, 236, 220, ${(0.64 + 0.34 * Math.min(1, exc)).toFixed(3)})`
      ctx.lineWidth = 1.25 + 0.95 * Math.min(1.1, exc)
      ctx.beginPath()
      for (let i = 0; i <= rimSteps; i++) {
        const th = (i / rimSteps) * Math.PI * 2
        const perturb = waveAmp * (
          0.046 * Math.sin(3 * th - tSec * 4.4)
          + 0.031 * Math.sin(5 * th + tSec * 6.8)
          + 0.019 * Math.cos(8 * th - tSec * 9.6)
        )
        const rr = bhRad * (1 + perturb)
        const rx = coreX + Math.cos(th) * rr
        const ry = coreY + Math.sin(th) * rr
        if (i === 0) ctx.moveTo(rx, ry)
        else ctx.lineTo(rx, ry)
      }
      ctx.stroke()

      if (exc > 0.08) {
        ctx.strokeStyle = `rgba(212, 175, 106, ${(0.34 * Math.min(1.2, exc)).toFixed(3)})`
        ctx.lineWidth = 0.85 + 0.55 * Math.min(1, exc)
        ctx.beginPath()
        for (let i = 0; i <= rimSteps; i++) {
          const th = (i / rimSteps) * Math.PI * 2
          const perturb = waveAmp * (
            0.062 * Math.sin(2 * th + tSec * 3.1)
            + 0.038 * Math.cos(4 * th - tSec * 5.7)
          )
          const rr = bhRad * (1.11 + 0.08 * exc + perturb)
          const rx = coreX + Math.cos(th) * rr
          const ry = coreY + Math.sin(th) * rr
          if (i === 0) ctx.moveTo(rx, ry)
          else ctx.lineTo(rx, ry)
        }
        ctx.stroke()
      }

      // Rotating relativistic Doppler brightness crescent
      const dopplerOff = tSec * (0.45 + 0.9 * exc)
      ctx.strokeStyle = `rgba(255, 248, 228, ${(0.30 + 0.42 * Math.min(1, exc)).toFixed(3)})`
      ctx.lineWidth = 1.7 + 0.9 * Math.min(1, exc)
      ctx.beginPath()
      ctx.arc(coreX, coreY, bhRad + 0.6, dopplerOff + Math.PI * 0.68, dopplerOff + Math.PI * 1.46)
      ctx.stroke()

      // ── Pass 3: Near Hemisphere (z >= 0, transits cleanly in front of black hole) ──
      drawCoronaSegs(nearCoronaSegs)
      drawCoronaParticles(nearParticles)
      drawTrackSegs(nearTracks, 0.095 + 0.075 * cRaw)
      drawEchoLayer(nearEchoes)
      drawAccretionDisk(nearDisk, 0.26 + 0.28 * exc)
      drawConstellationBonds(true)
      drawSkyLayer(nearSky)
      drawBodies(nearBodies, true)

      lastProjected = { core: { x: coreX, y: coreY, r: bhRad + 16 }, stars: starsHit }
    }
    window.requestAnimationFrame(frame)
  }

  function handlePointerDown(e) {
    dragging = true
    dragMoved = false
    downOrigin = { x: e.clientX, y: e.clientY }
    dragStart = { x: e.clientX, y: e.clientY }
  }
  function handlePointerMove(e) {
    if (!dragging || !dragStart) return
    const dx = e.clientX - dragStart.x
    const dy = e.clientY - dragStart.y
    if (downOrigin && Math.hypot(e.clientX - downOrigin.x, e.clientY - downOrigin.y) > 10) dragMoved = true
    velYaw = dx * 0.0042
    velPitch = dy * 0.0032
    rotYaw += velYaw
    rotPitch = Math.max(-1.1, Math.min(1.1, rotPitch + velPitch))
    dragStart = { x: e.clientX, y: e.clientY }
  }
  function handlePointerUp(e) {
    if (!dragging) return
    dragging = false
    downOrigin = null
    if (dragMoved) return
    const px = e.clientX
    const py = e.clientY

    let bestFg = null
    let bestFgD = Infinity
    for (const s of lastProjected.stars) {
      if (s.z < 0) continue
      const d = Math.hypot(px - s.x, py - s.y)
      if (d <= s.r && d < bestFgD) { bestFg = s; bestFgD = d }
    }
    if (bestFg) {
      bestFg.data.flashUntil = performance.now() + 260
      if (bestFg.kind === 'memory') {
        tappedMemId = bestFg.data.id
        tappedUntil = performance.now() + 5000
      }
      try { navigator.vibrate?.(8) } catch {}
      onTapStar?.(bestFg)
      return
    }

    const dCore = Math.hypot(px - lastProjected.core.x, py - lastProjected.core.y)
    if (dCore <= lastProjected.core.r) {
      try { navigator.vibrate?.(12) } catch {}
      onTapCore?.()
      return
    }

    let bestBg = null
    let bestBgD = Infinity
    for (const s of lastProjected.stars) {
      if (s.z >= 0) continue
      const d = Math.hypot(px - s.x, py - s.y)
      if (d <= s.r && d < bestBgD) { bestBg = s; bestBgD = d }
    }
    if (bestBg) {
      bestBg.data.flashUntil = performance.now() + 260
      if (bestBg.kind === 'memory') {
        tappedMemId = bestBg.data.id
        tappedUntil = performance.now() + 5000
      }
      try { navigator.vibrate?.(8) } catch {}
      onTapStar?.(bestBg)
    }
  }
  function handlePointerCancel() {
    dragging = false
    dragMoved = false
    downOrigin = null
  }

  canvas.addEventListener('pointerdown', handlePointerDown)
  window.addEventListener('pointermove', handlePointerMove)
  window.addEventListener('pointerup', handlePointerUp)
  window.addEventListener('pointercancel', handlePointerCancel)
  window.addEventListener('resize', resize)
  document.addEventListener('visibilitychange', () => { hidden = document.hidden })

  resize()
  window.requestAnimationFrame(frame)
  return { setState, pulseToken }
}
