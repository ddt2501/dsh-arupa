/**
 * Arupa V4 · 5 层 100% 纯潜态星穹几何投影器（零装饰伪星点、零原始向量泄漏、零宿主路径）。
 *
 * 将高维潜态（1024D slow/manas/fast、384D z_sem 隐藏记忆星座、Coreset-128 自言回声带、
 * 64D c_persona 磁轴偏转、24/42D Kepler 相对论多普勒吸积盘）通过确定性正交基不可逆降维到 3D 球面坐标：
 *   - 供 MCP App / `arupa ui` / DSH (`shared-presenter.js`, 黑洞视界核 + 点击激发磁星日冕)
 *   - 供 V4 Cosmic Chatbox (`starfield.js`, 黑洞视界核 + 回复流式激发磁星日冕)
 * 返回结构只含低维归一化坐标与脱敏短标签，不可逆、零安全边界穿透风险。
 */

import { foldFieldSpectrum, fnv1a32, redactSensitiveIdentifiers } from '../latent/index.js'

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
const clamp = (x, lo, hi) => (x < lo ? lo : (x > hi ? hi : x))
const r4 = (x) => Math.round((Number.isFinite(x) ? x : 0) * 10000) / 10000

const sanitizeLabel = (raw, maxLen = 48) => {
  const s = redactSensitiveIdentifiers(String(raw ?? '')).replace(/[\r\n\t]+/g, ' ').trim()
  return s.length > maxLen ? `${s.slice(0, maxLen)}…` : s
}

/** 固定 3×384 / 3×64 确定性正交化基构造（与端侧 starfield.js 同源同构） */
function buildProjBasis3(dim, salt = 0x51a9d301) {
  const rows = [new Float64Array(dim), new Float64Array(dim), new Float64Array(dim)]
  for (let r = 0; r < 3; r++) {
    let s = (salt + Math.imul(r + 1, 0x9e3779b1)) >>> 0
    for (let i = 0; i < dim; i++) {
      s = (s + 0x6d2b79f5) >>> 0
      let t = Math.imul(s ^ (s >>> 15), 1 | s)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      rows[r][i] = (((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5) * 2
    }
    for (let prev = 0; prev < r; prev++) {
      let dot = 0
      for (let i = 0; i < dim; i++) dot += rows[r][i] * rows[prev][i]
      for (let i = 0; i < dim; i++) rows[r][i] -= dot * rows[prev][i]
    }
    let norm2 = 0
    for (let i = 0; i < dim; i++) norm2 += rows[r][i] * rows[r][i]
    const inv = 1 / Math.max(1e-8, Math.sqrt(norm2))
    for (let i = 0; i < dim; i++) rows[r][i] *= inv
  }
  return rows
}

const BASIS_384 = buildProjBasis3(384, 0x4b1d9c23)
const BASIS_64 = buildProjBasis3(64, 0x73e2a109)

function projectVecThroughBasis3(vec, basis, dim) {
  if (!vec || typeof vec.length !== 'number' || vec.length < dim) return null
  let x = 0, y = 0, z = 0
  const b0 = basis[0], b1 = basis[1], b2 = basis[2]
  for (let i = 0; i < dim; i++) {
    const v = Number(vec[i])
    if (!Number.isFinite(v)) continue
    x += v * b0[i]
    y += v * b1[i]
    z += v * b2[i]
  }
  const n = Math.hypot(x, y, z)
  if (n < 1e-8) return null
  return { x: x / n, y: y / n, z: z / n }
}

/** 对未预编 sem_vec 的旧事实，用 CJK 双字/单字签名哈希到 384D 单位球再降维 */
function hashTextToUnit384(text) {
  const clean = String(text ?? '').trim()
  const v = new Float64Array(384)
  if (!clean) {
    v[0] = 1
    return v
  }
  const step = Math.max(1, Math.floor(clean.length / 48))
  for (let i = 0; i < clean.length; i += step) {
    const gram = i + 1 < clean.length ? clean.slice(i, i + 2) : clean[i]
    const h = fnv1a32(gram)
    const idx = h % 384
    const sgn = ((h >>> 9) & 1) === 0 ? 1 : -1
    v[idx] += sgn * 1.0
  }
  let n2 = 0
  for (let i = 0; i < 384; i++) n2 += v[i] * v[i]
  const inv = 1 / Math.max(1e-8, Math.sqrt(n2))
  for (let i = 0; i < 384; i++) v[i] *= inv
  return v
}

const isNumericArr = (arr) => Boolean(arr && typeof arr.length === 'number' && arr.length >= 1024)

function unitVecCos(a, b, dim) {
  let s = 0, na = 0, nb = 0
  for (let i = 0; i < dim; i++) {
    const rawA = Number(a[i])
    const rawB = Number(b[i])
    const va = Number.isFinite(rawA) ? rawA : 0
    const vb = Number.isFinite(rawB) ? rawB : 0
    s += va * vb
    na += va * va
    nb += vb * vb
  }
  return s / Math.max(1e-8, Math.sqrt(na * nb))
}

/**
 * Layer 1 (128 nodes): 将 1024D slow/manas/fast 流形折叠为 128×8D 外天球节点（0 假星）。
 * 当宿主机尚未有活跃 1024D 状态（如新安装或纯快照输入）时，通过确定性谱展映射 24D/42D visual.spectrum。
 */
export function projectSky128Nodes(state = {}, visual = {}) {
  const slow = isNumericArr(state?.slowField) ? state.slowField : null
  const manas = isNumericArr(state?.manasField) ? state.manasField : null
  const fast = isNumericArr(state?.field) ? state.field : null
  const spectrum = Array.isArray(visual?.spectrum) && visual.spectrum.length
    ? visual.spectrum
    : (fast ? foldFieldSpectrum(fast, 24) : [0.2])
  const posture = Array.isArray(visual?.posture) && visual.posture.length >= 6 ? visual.posture : [0, 0, 0, 0, 0, 0]
  const dispersion = Array.isArray(visual?.dispersion) && visual.dispersion.length >= 6 ? visual.dispersion : [0.45, 0.45, 0.45, 0.45, 0.45, 0.45]

  const out = []
  for (let k = 0; k < 128; k++) {
    const y0 = 1 - (2 * (k + 0.5)) / 128
    const rRing = Math.sqrt(Math.max(0, 1 - y0 * y0))
    const theta0 = GOLDEN_ANGLE * k
    const px0 = Math.cos(theta0) * rRing
    const py0 = y0
    const pz0 = Math.sin(theta0) * rRing

    let dx = 0, dy = 0, dz = 0
    let slowNorm2 = 0, fastNorm2 = 0, signedSkew = 0
    const off = k * 8
    for (let j = 0; j < 8; j++) {
      const sv = slow ? (Number(slow[off + j]) || 0) : 0
      const mv = manas ? (Number(manas[off + j]) || 0) : 0
      const fv = fast ? (Number(fast[off + j]) || 0) : 0
      const wv = (sv * 0.55 + mv * 0.30 + fv * 0.15)
      slowNorm2 += sv * sv + mv * mv
      fastNorm2 += fv * fv
      signedSkew += wv * ((j & 1) === 0 ? 1 : -1)
      const anglePhase = (k * 0.37 + j * 1.17)
      if (j < 3) dx += wv * Math.cos(anglePhase)
      else if (j < 6) dy += wv * Math.sin(anglePhase)
      else dz += wv * Math.cos(anglePhase * 1.3)
    }

    const specVal = clamp(Number(spectrum[k % spectrum.length]) || 0, 0, 1)
    const pMod = clamp(Number(posture[k % 6]) || 0, -1, 1)
    const dMod = clamp(Number(dispersion[k % 6]) || 0.45, 0, 1)
    const lon = Math.atan2(pz0, px0)
    const lat = Math.asin(clamp(py0, -1, 1))
    const harm = (pMod * 0.048 + (dMod - 0.35) * 0.03) * Math.cos((k % 6 + 1) * lon + (k % 2 === 0 ? 1 : -1) * lat * 1.3)

    // 用 8D 潜块微扰先验球面基（无装饰随机，全由 1024D 块驱动）
    const mixScale = slow || manas || fast ? 2.4 : 0.45
    let ux = px0 + dx * mixScale + harm * Math.cos(theta0)
    let uy = py0 + dy * mixScale + harm * 0.7
    let uz = pz0 + dz * mixScale + harm * Math.sin(theta0)
    const un = Math.max(1e-8, Math.hypot(ux, uy, uz))
    ux /= un; uy /= un; uz /= un

    const rawMag = slow || manas || fast
      ? clamp(Math.sqrt(slowNorm2 * 8 + fastNorm2 * 10) * 1.15 + specVal * 0.35, 0.08, 1.0)
      : clamp(specVal * 0.72 + Math.abs(pMod) * 0.28 + 0.14, 0.08, 1.0)
    const rUnit = 0.91 + 0.22 * rawMag + harm * 0.5
    const warmRatio = fastNorm2 > slowNorm2 * 0.45 ? 1 : 0
    const colorIdx = rawMag > 0.68 && (signedSkew >= 0 || warmRatio)
      ? 3
      : (rawMag > 0.52 ? 2 : ((k + warmRatio) % 2 === 0 ? 1 : 0))

    out.push({
      bx: r4(ux * rUnit),
      by: r4(uy * rUnit),
      bz: r4(uz * rUnit),
      energy: r4(rawMag),
      colorIdx,
      phase: r4(((theta0 + signedSkew * 4) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2)),
    })
  }
  return out
}

/**
 * 构建完整 5 层纯潜态宇宙几何包（仅 owner 视角导出；严格不可逆）。
 *
 * @param {object} [opts]
 * @returns {{
 *   sky128: Array<{bx:number,by:number,bz:number,energy:number,colorIdx:number,phase:number}>,
 *   axisTilt: {tx:number, tz:number},
 *   disk64: Array<{rRatio:number,ang0:number,omega:number,flux:number,doppler:number,warm:number}>,
 *   echoes: Array<{bx:number,by:number,bz:number,weight:number,highTension:boolean,phase:number}>,
 *   memories: Array<{id:number,bx:number,by:number,bz:number,label:string,detail:string,pinned:boolean,lit:boolean,hiddenByDefault:boolean,phase:number}>,
 *   bonds: Array<{i:number,j:number,strength:number}>,
 *   modeHint: string
 * }}
 */
export function buildPureLatentCosmos({
  state = null,
  visual = {},
  cPersona64 = null,
  selfUtterances = [],
  facts = [],
  semVecMap = null,
  illuminatedSeeds = [],
  illuminatedIds = [],
} = {}) {
  const sky128 = projectSky128Nodes(state || {}, visual || {})

  // Layer 4: 64D c_persona 慢向量投影为极轴自旋倾角
  let tx = 0.28
  let tz = 0.14
  const axisProj = projectVecThroughBasis3(cPersona64, BASIS_64, 64)
  if (axisProj) {
    tx = clamp(axisProj.x * 0.52, -0.52, 0.52)
    tz = clamp(axisProj.z * 0.44, -0.44, 0.44)
  } else {
    const p = Array.isArray(visual?.posture) ? visual.posture : []
    if (p.length >= 6) {
      tx = clamp(0.24 + (Number(p[0]) || 0) * 0.22 - (Number(p[2]) || 0) * 0.12, -0.52, 0.52)
      tz = clamp(0.10 + (Number(p[1]) || 0) * 0.18 + (Number(p[4]) || 0) * 0.12, -0.44, 0.44)
    }
  }
  const axisTilt = { tx: r4(tx), tz: r4(tz) }

  // Layer 5: 64 根相对论多普勒 Keplerian 吸积盘丝（1.48–3.35× rH，正交于极轴）
  const spectrum = Array.isArray(visual?.spectrum) && visual.spectrum.length ? visual.spectrum : [0.25]
  const dispersion = Array.isArray(visual?.dispersion) && visual.dispersion.length >= 6 ? visual.dispersion : [0.45, 0.45, 0.45, 0.45, 0.45, 0.45]
  let avgSigma = 0
  for (let i = 0; i < 6; i++) avgSigma += clamp(Number(dispersion[i]) || 0.45, 0, 1)
  avgSigma /= 6

  const disk64 = []
  for (let di = 0; di < 64; di++) {
    const specVal = clamp(Number(spectrum[di % spectrum.length]) || 0.2, 0, 1)
    const u = (di + 0.5) / 64
    const rRatio = 1.48 + (3.35 - 1.48) * Math.pow(u, 0.88)
    const omega = 1.8 / Math.pow(rRatio / 1.48, 1.5)
    const ang0 = ((di * GOLDEN_ANGLE * 1.7 + specVal * 1.9) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2)
    disk64.push({
      rRatio: r4(rRatio),
      ang0: r4(ang0),
      omega: r4(omega),
      flux: r4(clamp(0.32 + specVal * 0.55 + (1 - u) * 0.25, 0.2, 1.0)),
      doppler: r4(clamp(0.45 + (1 - u) * 0.45 + avgSigma * 0.15, 0.2, 1.0)),
      warm: di % 3 === 0 ? 1 : 0,
    })
  }

  // Layer 3: Coreset-128 语感回声赤道环带（≤48 粒）
  const cosTx = Math.cos(tx), sinTx = Math.sin(tx)
  const cosTz = Math.cos(tz), sinTz = Math.sin(tz)
  const rotateTilted = (lx, ly, lz) => {
    const y1 = ly * cosTx - lz * sinTx
    const z1 = ly * sinTx + lz * cosTx
    return {
      x: lx * cosTz - y1 * sinTz,
      y: lx * sinTz + y1 * cosTz,
      z: z1,
    }
  }
  const echoes = []
  const utts = Array.isArray(selfUtterances) ? selfUtterances.slice(0, 48) : []
  for (let ui = 0; ui < utts.length; ui++) {
    const item = utts[ui]
    if (!item || typeof item !== 'object') continue
    const v64 = Array.isArray(item.zStyleW) && item.zStyleW.length === 64 ? item.zStyleW : null
    const proj = projectVecThroughBasis3(v64, BASIS_64, 64)
    let lx, ly, lz
    if (proj) {
      const lon = Math.atan2(proj.z, proj.x)
      const lat = clamp(proj.y * 0.42, -0.45, 0.45)
      const rr = 0.74 + ((ui % 7) * 0.03)
      lx = Math.cos(lat) * Math.cos(lon) * rr
      ly = Math.sin(lat) * rr * 0.65
      lz = Math.cos(lat) * Math.sin(lon) * rr
    } else {
      const h = fnv1a32(String(item.text || ui))
      const lon = ((h % 3600) / 3600) * Math.PI * 2
      const lat = ((((h >>> 12) % 200) / 200) - 0.5) * 0.52
      const rr = 0.76 + (((h >>> 20) % 100) / 100) * 0.16
      lx = Math.cos(lat) * Math.cos(lon) * rr
      ly = Math.sin(lat) * rr * 0.65
      lz = Math.cos(lat) * Math.sin(lon) * rr
    }
    const rt = rotateTilted(lx, ly, lz)
    const highTension = Boolean(item.highTension || (Number(item.tensionScore) || 0) >= 0.4)
    echoes.push({
      bx: r4(rt.x),
      by: r4(rt.y),
      bz: r4(rt.z),
      weight: r4(clamp(Number(item.weight) || 0.7, 0.25, 1.0)),
      highTension,
      phase: r4(((ui * 1.13) % (Math.PI * 2))),
    })
  }

  // Layer 2: 384D z_sem 隐藏记忆星座（默认隐入群星，点触/唤醒才亮起星座连线）
  const litIdSet = new Set(Array.isArray(illuminatedIds) ? illuminatedIds : [])
  const litSeedList = Array.isArray(illuminatedSeeds)
    ? illuminatedSeeds.filter((s) => s && typeof s === 'object' && typeof s.label === 'string' && s.label.trim())
    : []
  const litSeedLabels = new Set(litSeedList.map((s) => sanitizeLabel(s.label, 48).toLowerCase()))

  const memories = []
  const memVecs = []
  const rawFacts = Array.isArray(facts) ? facts.slice(0, 28) : []
  for (let fi = 0; fi < rawFacts.length; fi++) {
    const f = rawFacts[fi]
    if (!f || typeof f !== 'object') continue
    const subj = sanitizeLabel(f.subject || '对话', 20)
    const pred = sanitizeLabel(f.predicate || '记忆', 20)
    const obj = sanitizeLabel(f.object || '', 64)
    const label = sanitizeLabel(`${subj} · ${pred}`, 48)
    const sv = semVecMap && typeof semVecMap.get === 'function' ? semVecMap.get(f.id) : null
    const vec384 = (sv && sv.length >= 384) ? sv : hashTextToUnit384(`${subj} ${pred} ${obj}`)
    const proj = projectVecThroughBasis3(vec384, BASIS_384, 384) || { x: Math.cos(fi), y: 0.2, z: Math.sin(fi) }
    const isLit = litIdSet.has(f.id) || litSeedLabels.has(label.toLowerCase()) || litSeedLabels.has(obj.toLowerCase())
    const rad = isLit ? 0.68 : (Boolean(f.pinned) ? 0.88 : 1.06)
    memories.push({
      id: Number.isFinite(Number(f.id)) ? Number(f.id) : -(fi + 1),
      bx: r4(proj.x * rad),
      by: r4(proj.y * rad),
      bz: r4(proj.z * rad),
      label,
      detail: obj || '隐藏于潜态星空中的长期记忆',
      pinned: Boolean(f.pinned),
      lit: isLit,
      hiddenByDefault: !isLit,
      phase: r4(((fi * 1.37) % (Math.PI * 2))),
    })
    memVecs.push(vec384)
  }

  // 若暂无 SQLite 事实但存在点亮种子（如测试或纯 WIKI 种子场景），映射为亮起记忆星
  if (memories.length === 0 && litSeedList.length > 0) {
    for (let si = 0; si < Math.min(8, litSeedList.length); si++) {
      const s = litSeedList[si]
      const cleanLab = sanitizeLabel(s.label, 48)
      const vec384 = hashTextToUnit384(cleanLab)
      const proj = projectVecThroughBasis3(vec384, BASIS_384, 384) || { x: Math.cos(si), y: 0.2, z: Math.sin(si) }
      memories.push({
        id: -(si + 100),
        bx: r4(proj.x * 0.86),
        by: r4(proj.y * 0.86),
        bz: r4(proj.z * 0.86),
        label: cleanLab,
        detail: '当前高维流形共振点亮的记忆锚点',
        pinned: true,
        lit: true,
        hiddenByDefault: false,
        phase: r4(((si * 1.1) % (Math.PI * 2))),
      })
      memVecs.push(vec384)
    }
  }

  // 计算隐藏星座语义连线 bonds（≤ 36 条）
  const candBonds = []
  for (let i = 0; i < memories.length; i++) {
    for (let j = i + 1; j < memories.length; j++) {
      const sim = unitVecCos(memVecs[i], memVecs[j], 384)
      if (sim >= 0.34) {
        candBonds.push({ i, j, strength: r4(clamp((sim - 0.34) / 0.66, 0.1, 1.0)) })
      }
    }
  }
  candBonds.sort((a, b) => b.strength - a.strength)
  const bonds = candBonds.slice(0, 36)

  return {
    sky128,
    axisTilt,
    disk64,
    echoes,
    memories,
    bonds,
    modeHint: 'pure-latent-5layer',
  }
}
