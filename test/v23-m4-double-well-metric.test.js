/**
 * V2.3 M4 回归与基准测试套件（尖点突变双势阱滞后 + 低秩正定黎曼度规）：
 *   1. 双势阱 180 天四阶段滞后相变、可控逆向退相与双稳态势垒分离；
 *   2. 反刷屏跨日时空供能门（100 次同日单句刷屏 / 20 天工程代码流 0% 误分岔）；
 *   3. 半隐式数值稳定性（极端 dtDays / NaN / Infinity / 3 次时钟回退自愈）；
 *   4. 低秩正定黎曼度规三项代数守恒律（rank <= 8, Σ|w| <= 4.0, λ_min >= 0.10, |v_k·e_id| < 1e-12）；
 *   5. 三道客观过滤门（10 个代码主题 0% FPR、10 个单日忙碌回避 0% FPR、真敏感/禁忌轴 100% 晋升）；
 *   6. 读写分离与预缓存 Rank-8 投影性能（正轴模糊召回跃升、禁忌轴搭讪/联想 100% 避让、recall_memory 零压制）；
 *   7. Runtime 持久化、旧状态无缝升级、隐私脱敏、默认关闭零副作用、Config/UI 零新增 Hook 与索引 0..6 保全。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  LATENT_DIM,
  MAX_METRIC_RANK,
  METRIC_MAX_POS_RANK,
  METRIC_MAX_NEG_RANK,
  METRIC_POS_RADIUS,
  METRIC_NEG_RADIUS,
  DW_A_INIT,
  createInitialLatentState,
  createInitialDoubleWellState,
  sanitizeDoubleWellState,
  doubleWellPotential,
  criticalBiasThreshold,
  integrateDoubleWell,
  stepDoubleWell,
  getDoubleWellTelemetry,
  createInitialMetricState,
  sanitizeMetricState,
  computeMinEigenvalue,
  riemannianInnerProduct,
  computeTabooAvoidance,
  createMetricProjectionCache,
  stepMetricOnTurn,
  getMetricTelemetry,
  computeControlSurface,
  computeImpulsePotential,
  seedResonance,
  LatentMemoryRetriever,
  selectAssociativePriming,
  selectAssociativePrimingV2,
  hashTextToUnitVector,
  cosineSimilarity,
} from '../lib/latent/index.js'
import {
  createLatentRuntime,
  LATENT_STATE_FILE,
  LATENT_METRIC_FILE,
  LATENT_SHADOW_VIEW,
} from '../lib/latent-runtime.js'
import { Config } from '../lib/config.js'

const DAY_MS = 86_400_000
const T0 = Date.parse('2026-06-01T12:00:00Z')
const cleanup = (dir) => {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }) } catch { /* ignore */ }
}

function makeUnitBasis(dim, idx) {
  const v = new Array(dim).fill(0)
  v[idx % dim] = 1
  return v
}

function dot(a, b) {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

test('M4.1: 双势阱 180 天四阶段滞后相变、可控逆向退相与双稳态势垒', () => {
  // 同一参数点 (a = -1.2, b = 0) 存在分离的双稳态平衡点
  const rightEq = integrateDoubleWell(1.0, -1.2, 0.0, 30)
  const leftEq = integrateDoubleWell(-1.0, -1.2, 0.0, 30)
  assert.ok(rightEq > 1.0, `右势阱稳态应 > 1.0，实得 ${rightEq}`)
  assert.ok(leftEq < -1.0, `左势阱稳态应 < -1.0，实得 ${leftEq}`)
  assert.ok(rightEq - leftEq > 2.0, `势垒间距应 > 2.0，实得 ${rightEq - leftEq}`)
  assert.ok(criticalBiasThreshold(-1.2) > 0.5)
  assert.equal(criticalBiasThreshold(0.5), 0)
  assert.ok(doubleWellPotential(rightEq, -1.2, 0) < doubleWellPotential(0, -1.2, 0))

  // 四阶段合成轨迹：75 天深聊 -> 30 天静默 -> 30 天温和重返 -> 45 天持续退缩冲击
  let st = createInitialDoubleWellState()
  for (let d = 0; d < 75; d++) {
    st = stepDoubleWell(st, {
      nowMs: T0 + d * DAY_MS,
      tzOffsetMinutes: 0,
      epDepth: 6,
      distinctEpDays: d + 1,
      initiationEma: 0.5,
      zOpen: 1.0,
      zWithdraw: -0.5,
      welfordReady: true,
      codeDensity: 0.05,
    })
  }
  const chiDay75 = st.chi
  assert.ok(st.a < -0.5, `75 天深聊后应进入双稳态 a < -0.5，实得 ${st.a}`)
  assert.ok(chiDay75 > 0.9, `75 天深聊后应跃入右势阱 χ > 0.9，实得 ${chiDay75}`)

  // 30 天完全静默：b 弛豫接近 0，但 χ 维持高滞后保持率
  for (let d = 75; d < 105; d++) {
    st = stepDoubleWell(st, {
      nowMs: T0 + d * DAY_MS,
      tzOffsetMinutes: 0,
      silenceOnly: true,
    })
  }
  assert.ok(Math.abs(st.b) < 0.05, `30 天静默后 b 应弛豫接近 0，实得 ${st.b}`)
  assert.ok(st.chi / chiDay75 >= 0.75, `30 天静默后滞后保持率应 >= 75%，实得 ${(st.chi / chiDay75 * 100).toFixed(1)}%`)

  // 30 天温和重返：继续稳居右势阱
  for (let d = 105; d < 135; d++) {
    st = stepDoubleWell(st, {
      nowMs: T0 + d * DAY_MS,
      tzOffsetMinutes: 0,
      epDepth: 4,
      distinctEpDays: 80 + (d - 105),
      initiationEma: 0.2,
      zOpen: 0.3,
      zWithdraw: 0,
      welfordReady: true,
      codeDensity: 0.05,
    })
  }
  assert.ok(st.chi > 0.85, `温和重返应继续保持在右势阱，实得 ${st.chi}`)

  // 45 天持续负向退缩冲击：突破负向阈值触发可控逆向退相变
  for (let d = 135; d < 180; d++) {
    for (let k = 0; k < 2; k++) {
      st = stepDoubleWell(st, {
        nowMs: T0 + d * DAY_MS + k * 3_600_000,
        tzOffsetMinutes: 0,
        epDepth: 1,
        distinctEpDays: 110,
        initiationEma: -0.5,
        zWithdraw: 3.0,
        zOpen: -2.0,
        welfordReady: true,
        codeDensity: 0.0,
      })
    }
  }
  assert.ok(st.b < -criticalBiasThreshold(st.a), `持续退缩应使 b < -b_c，实得 b=${st.b}, -b_c=${-criticalBiasThreshold(st.a)}`)
  assert.ok(st.chi < -0.5, `持续退缩后应发生可控逆向退相变 χ < -0.5，实得 ${st.chi}`)
})

test('M4.2: 反刷屏跨日时空供能门与极端时钟/数值稳定性', () => {
  // 同日 2 小时内 100 条高频单句问询 -> 0% 误分岔
  let spam = createInitialDoubleWellState()
  for (let i = 0; i < 100; i++) {
    spam = stepDoubleWell(spam, {
      nowMs: T0 + i * 60_000,
      tzOffsetMinutes: 0,
      epDepth: i + 1,
      distinctEpDays: 1,
      initiationEma: 1.0,
      zOpen: 2.0,
      zWithdraw: -1.0,
      welfordReady: true,
      codeDensity: 0.0,
    })
  }
  assert.equal(spam.a, DW_A_INIT, '同日高频刷屏不得推进分岔参量 a')
  assert.equal(spam.qualifiedDays, 1, '同日无论多少轮最多计 1 个合格自然日')
  assert.ok(spam.chi <= 0.1, `同日刷屏不得跃迁至右势阱，实得 ${spam.chi}`)

  // 20 天纯工程代码流（codeDensity > 0.25） -> 0% 误分岔
  let code = createInitialDoubleWellState()
  for (let d = 0; d < 20; d++) {
    code = stepDoubleWell(code, {
      nowMs: T0 + d * DAY_MS,
      tzOffsetMinutes: 0,
      epDepth: 8,
      distinctEpDays: d + 1,
      initiationEma: 0.8,
      zOpen: 1.5,
      welfordReady: true,
      codeDensity: 0.6,
    })
  }
  assert.equal(code.qualifiedDays, 0)
  assert.equal(code.a, DW_A_INIT)

  // 极端数值/NaN/Infinity 与 3 次时钟回退自愈（且同步重置 lastFuelDayKey 防虚增合格日 / P2-2）
  const cleanBad = sanitizeDoubleWellState({ chi: Infinity, a: NaN, b: -99, qualifiedDays: -0, rollbackStreak: -0, lastFuelDayKey: 'bad' })
  assert.equal(cleanBad.chi, 0)
  assert.equal(cleanBad.a, DW_A_INIT)
  assert.equal(cleanBad.b, -1.2)
  assert.equal(Object.is(cleanBad.qualifiedDays, 0), true)
  assert.equal(Object.is(cleanBad.rollbackStreak, 0), true)
  assert.equal(cleanBad.lastFuelDayKey, '')

  // 显式 NaN codeDensity fail-closed 视为事务过滤（P2-6）
  const nanCode = stepDoubleWell(createInitialDoubleWellState(), { nowMs: T0, tzOffsetMinutes: 0, epDepth: 5, codeDensity: NaN })
  assert.equal(nanCode.qualifiedDays, 0)

  // tauChiDays = 0.1 且大 dtDays = 365 仍单调收敛无周期 2 振荡（P2-3）
  const fastEq1 = integrateDoubleWell(0.2, -1.2, 0.5, 365, { tauChiDays: 0.1 })
  const fastEq2 = integrateDoubleWell(fastEq1, -1.2, 0.5, 0.5, { tauChiDays: 0.1 })
  assert.ok(Math.abs(fastEq1 - fastEq2) < 1e-3, `最小 tauChiDays 下应收敛而非振荡: ${fastEq1} vs ${fastEq2}`)

  const futurePoison = sanitizeDoubleWellState({ lastUpdateMs: T0 + 400 * DAY_MS, lastFuelDayKey: '2027-07-06', a: 0.6, chi: 0, b: 0 })
  const r1 = stepDoubleWell(futurePoison, { nowMs: T0, tzOffsetMinutes: 0 })
  assert.equal(r1.rollbackStreak, 1)
  const r2 = stepDoubleWell(r1, { nowMs: T0 + 1000, tzOffsetMinutes: 0 })
  assert.equal(r2.rollbackStreak, 2)
  // P2-4: same-ms 重放必须保留 rollbackStreak=2，不与 topology 分叉
  const rSame = stepDoubleWell(r2, { nowMs: futurePoison.lastUpdateMs, tzOffsetMinutes: 0 })
  assert.equal(rSame.rollbackStreak, 2, 'same-ms 重放不得清零 rollbackStreak')
  const r3 = stepDoubleWell(rSame, { nowMs: T0 + 2000, tzOffsetMinutes: 0, epDepth: 5, codeDensity: 0 })
  assert.equal(r3.rollbackStreak, 0)
  assert.equal(r3.lastUpdateMs, T0 + 2000)
  assert.equal(r3.qualifiedDays, 0, '回退自愈当日不得因旧未来 lastFuelDayKey 虚增合格日')

  const dwNegZero = getDoubleWellTelemetry({ chi: -0, a: -0, b: -0, qualifiedDays: -0 }, { enabled: false, active: false })
  assert.equal(Object.is(dwNegZero.chi, 0), true)
  assert.equal(Object.is(dwNegZero.b, 0), true)
  assert.equal(Object.is(dwNegZero.criticalB, 0), true)
})

test('M4.3: 低秩正定黎曼度规三项守恒律与三道客观过滤门（0% FPR / 100% TPR）', () => {
  const dim = 64
  const eId = makeUnitBasis(dim, 0)
  let metric = createInitialMetricState({ dim })

  // 负样本 A：10 个高频工程代码主题 × 50 轮（codeDensity > 0.25） -> 0/10 晋升
  for (let t = 0; t < 10; t++) {
    const v = makeUnitBasis(dim, 1 + t)
    for (let d = 0; d < 50; d++) {
      const r = stepMetricOnTurn(metric, {
        dim,
        turnVector: v,
        codeDensity: 0.5,
        zWithdraw: 3.0,
        zOpen: 2.0,
        welfordReady: true,
        epDepth: 6,
        nowMs: T0 + d * DAY_MS,
        tzOffsetMinutes: 0,
        identityAnchor: eId,
      })
      metric = r.metric
    }
  }
  assert.equal(metric.axes.length, 0, '工程代码主题不得晋升为度规主轴')
  assert.equal(metric.candidates.length, 0)

  // 负样本 B：10 个单日偶发回避中断 -> 0/10 晋升
  for (let t = 0; t < 10; t++) {
    const v = makeUnitBasis(dim, 12 + t)
    for (let k = 0; k < 5; k++) {
      metric = stepMetricOnTurn(metric, {
        dim,
        turnVector: v,
        codeDensity: 0.0,
        zWithdraw: 2.5,
        welfordReady: true,
        epDepth: 1,
        nowMs: T0 + k * 60_000,
        tzOffsetMinutes: 0,
        identityAnchor: eId,
      }).metric
    }
  }
  assert.equal(metric.axes.length, 0, '单日偶发回避不得晋升为禁忌主轴')

  // 正样本：6 条跨 4 日正向敏感轴 + 4 条跨 3 日负向回避轴（叠加测试 rank <= 8 & Σ|w| <= 4.0）
  for (let p = 0; p < 6; p++) {
    // 故意混入 0.5 身份锚分量，检验双遍 MGS 正交剥离
    const v = makeUnitBasis(dim, 25 + p)
    v[0] = 0.5
    for (let d = 0; d < 4; d++) {
      metric = stepMetricOnTurn(metric, {
        dim,
        turnVector: v,
        codeDensity: 0.0,
        zOpen: 1.5,
        welfordReady: true,
        epDepth: 4,
        nowMs: T0 + (10 + d) * DAY_MS,
        tzOffsetMinutes: 0,
        identityAnchor: eId,
      }).metric
    }
  }
  for (let n = 0; n < 4; n++) {
    const v = makeUnitBasis(dim, 35 + n)
    v[0] = -0.4
    for (let d = 0; d < 3; d++) {
      metric = stepMetricOnTurn(metric, {
        dim,
        turnVector: v,
        codeDensity: 0.0,
        zWithdraw: 2.5,
        welfordReady: true,
        epDepth: 1,
        nowMs: T0 + (20 + d) * DAY_MS,
        tzOffsetMinutes: 0,
        identityAnchor: eId,
      }).metric
    }
  }

  // Log-Euclidean SPD 正/负独立测地线球守恒律严格核验
  assert.ok(metric.axes.length > 0 && metric.axes.length <= MAX_METRIC_RANK, `秩须 <= 8，实得 ${metric.axes.length}`)
  const initPosAxes = metric.axes.filter((a) => a.eta > 0)
  const initNegAxes = metric.axes.filter((a) => a.eta < 0)
  assert.ok(initPosAxes.length <= METRIC_MAX_POS_RANK, `正向秩须 <= 4，实得 ${initPosAxes.length}`)
  assert.ok(initNegAxes.length <= METRIC_MAX_NEG_RANK, `负向秩须 <= 4，实得 ${initNegAxes.length}`)
  for (let i = 0; i < metric.axes.length; i++) {
    const ax = metric.axes[i]
    assert.ok(Number.isFinite(ax.eta), '主轴必须携带有限李代数参数 eta')
    assert.ok(Math.abs(ax.w - Math.expm1(ax.eta)) < 1e-4, `派生权重 w=${ax.w} 必须严格等于 expm1(eta)=${Math.expm1(ax.eta)}`)
    assert.ok(ax.w >= -0.90 && ax.w <= 2.0)
    assert.ok(Math.abs(dot(ax.vec, eId)) < 1e-12, `身份正交泄露过大: ${Math.abs(dot(ax.vec, eId))}`)
    assert.ok(Math.abs(dot(ax.vec, ax.vec) - 1) < 1e-12, '主轴必须为单位向量')
    for (let j = i + 1; j < metric.axes.length; j++) {
      assert.ok(Math.abs(dot(ax.vec, metric.axes[j].vec)) < 1e-12, '主轴间必须严格正交')
    }
  }
  const telCheck = getMetricTelemetry(metric, { enabled: true, active: true })
  assert.ok(telCheck.posGeoNorm <= METRIC_POS_RADIUS + 1e-3, `posGeoNorm 须 <= ln 3，实得 ${telCheck.posGeoNorm}`)
  assert.ok(telCheck.negGeoNorm <= METRIC_NEG_RADIUS + 1e-3, `negGeoNorm 须 <= ln 10，实得 ${telCheck.negGeoNorm}`)
  assert.ok(computeMinEigenvalue(metric) >= 0.10, `λ_min(G) 须 >= 0.10，实得 ${computeMinEigenvalue(metric)}`)

  // 完全平行于身份锚的输入必须被拒绝，不生成主轴
  const idOnlyRes = stepMetricOnTurn(createInitialMetricState({ dim }), {
    dim,
    turnVector: eId,
    polarityOverride: 'pos',
    nowMs: T0,
    tzOffsetMinutes: 0,
    identityAnchor: eId,
  })
  assert.equal(idOnlyRes.changed, false)
  assert.equal(idOnlyRes.reason, 'identity-aligned')

  const mNegZero = getMetricTelemetry({ axes: [], candidates: [] }, { enabled: false, active: false })
  assert.equal(Object.is(mNegZero.totalCurvature, 0), true)
  assert.equal(Object.is(mNegZero.posGeoNorm, 0), true)
  assert.equal(Object.is(mNegZero.negGeoNorm, 0), true)
  assert.equal(mNegZero.minEigenvalue, 1)

  // 正/负独立测地线球：4 条满负曲率轴存在时，正向轴仍能自由晋升且禁忌轴零稀释
  let negFull = sanitizeMetricState({
    version: 1,
    dim,
    revision: 1,
    axes: Array.from({ length: 4 }, (_, i) => ({ w: -0.90, vec: makeUnitBasis(dim, 20 + i), lastDay: '2026-06-01' })),
    candidates: [],
  })
  assert.equal(negFull.axes.length, 4)
  assert.ok(computeMinEigenvalue(negFull) >= 0.10)
  for (const ax of negFull.axes) {
    assert.ok(ax.w <= -0.68, `4 条满额禁忌轴投影后单轴仍须 <= -0.68，实得 ${ax.w}`)
  }
  let posPromRes = null
  const posOrthVec = makeUnitBasis(dim, 30)
  for (let d = 0; d < 4; d++) {
    posPromRes = stepMetricOnTurn(negFull, {
      dim,
      turnVector: posOrthVec,
      polarityOverride: 'pos',
      nowMs: T0 + (5 + d) * DAY_MS,
      tzOffsetMinutes: 0,
    })
    negFull = posPromRes.metric
  }
  assert.equal(posPromRes.promoted, true, '满额负曲率下新增正向轴仍须真实晋升（无跨极性预算饥饿）')
  assert.equal(posPromRes.reason, 'axis-promoted')
  assert.equal(negFull.axes.filter((a) => a.eta > 0).length, 1)
  assert.equal(negFull.axes.filter((a) => a.eta < 0).length, 4)

  // 显式旧版有损迁移回归：5 条 -0.8 负轴 -> 按 |η| 稳定保序保留前 4 条并投影至 B_2(ln 10)
  const legacy5Neg = sanitizeMetricState({
    version: 1,
    dim,
    revision: 3,
    axes: [
      { w: -0.80, vec: makeUnitBasis(dim, 1), lastDay: '2026-06-01' },
      { w: -0.80, vec: makeUnitBasis(dim, 2), lastDay: '2026-06-01' },
      { w: -0.80, vec: makeUnitBasis(dim, 3), lastDay: '2026-06-01' },
      { w: -0.80, vec: makeUnitBasis(dim, 4), lastDay: '2026-06-01' },
      { w: -0.80, vec: makeUnitBasis(dim, 5), lastDay: '2026-06-01' },
    ],
    candidates: [],
  })
  assert.equal(legacy5Neg.axes.length, 4, '旧版 5 条负轴迁移后须确定性裁剪为 4 条')
  assert.equal(legacy5Neg.axes[3].vec[4], 1, '同权重稳定保序保留前 4 条（idx 0..3）')
  assert.ok(computeMinEigenvalue(legacy5Neg) >= 0.10)
  assert.ok(legacy5Neg.axes.every((a) => a.w <= -0.68))

  // P1-3: 4 正 + 4 负正交主轴张成子空间内的候选向量不得驱逐有效弱轴或虚报 promoted: true
  const spanVec = new Array(dim).fill(0)
  for (let i = 0; i < 6; i++) spanVec[1 + i] = 1 / Math.sqrt(6)
  let fullSpan = sanitizeMetricState({
    version: 1,
    dim,
    revision: 10,
    axes: [
      ...Array.from({ length: 4 }, (_, i) => ({ w: 0.4, vec: makeUnitBasis(dim, 1 + i), lastDay: '2026-06-01' })),
      ...Array.from({ length: 4 }, (_, i) => ({ w: -0.4, vec: makeUnitBasis(dim, 5 + i), lastDay: '2026-06-01' })),
    ],
    candidates: [],
  })
  let lastSpanRes = null
  for (let d = 0; d < 4; d++) {
    lastSpanRes = stepMetricOnTurn(fullSpan, {
      dim,
      turnVector: spanVec,
      polarityOverride: 'pos',
      nowMs: T0 + (5 + d) * DAY_MS,
      tzOffsetMinutes: 0,
    })
    fullSpan = lastSpanRes.metric
  }
  assert.equal(lastSpanRes.promoted, false, '子空间线性相关向量不得虚报 promoted: true')
  assert.equal(lastSpanRes.reason, 'span-dependent-dropped')
  assert.equal(fullSpan.axes.length, 8, '既有 8 条有效主轴不得被线性相关向量误驱逐')
  assert.equal(fullSpan.revision, 10)

  // P1-4: 非单位向量 SPD 保证与 NaN 投影防护
  const nonUnit = makeUnitBasis(dim, 20).map((x) => x * 2)
  const spdVal = riemannianInnerProduct(nonUnit, nonUnit, negFull)
  assert.ok(spdVal >= 0.09, `非单位向量自内积仍须满足正定下界 >= 0.10，实得 ${spdVal}`)
  const nanProj = new Float32Array(negFull.axes.length)
  nanProj[0] = NaN
  assert.equal(
    computeTabooAvoidance(makeUnitBasis(dim, 20), negFull, { proj: nanProj }).suppressed,
    true,
    '含 NaN 的调用方投影必须回退重算，不得绕过禁忌压制',
  )

  // 连续 3 次回退自愈：前 2 次拒绝并累计 rollbackStreak，第 3 次自愈并清理异常未来锚点
  let rbMetric = sanitizeMetricState({
    version: 1,
    dim,
    revision: 2,
    lastDay: '2099-12-31',
    axes: [{ w: -0.6, vec: makeUnitBasis(dim, 40), lastDay: '2099-12-31' }],
    candidates: [{ polarity: 'neg', vec: makeUnitBasis(dim, 41), count: 2, days: ['2099-12-30', '2099-12-31'] }],
  })
  const rbVec = makeUnitBasis(dim, 42)
  const rb1 = stepMetricOnTurn(rbMetric, { dim, turnVector: rbVec, polarityOverride: 'neg', nowMs: T0 + 1 * DAY_MS, tzOffsetMinutes: 0 })
  assert.equal(rb1.changed, false)
  assert.equal(rb1.reason, 'clock-rollback')
  assert.equal(rb1.metric.rollbackStreak, 1)
  const rb2 = stepMetricOnTurn(rb1.metric, { dim, turnVector: rbVec, polarityOverride: 'neg', nowMs: T0 + 2 * DAY_MS, tzOffsetMinutes: 0 })
  assert.equal(rb2.changed, false)
  assert.equal(rb2.reason, 'clock-rollback')
  assert.equal(rb2.metric.rollbackStreak, 2)
  const rb3 = stepMetricOnTurn(rb2.metric, { dim, turnVector: rbVec, polarityOverride: 'neg', nowMs: T0 + 3 * DAY_MS, tzOffsetMinutes: 0 })
  assert.equal(rb3.changed, true)
  assert.equal(rb3.metric.rollbackStreak, 0)
  assert.equal(rb3.metric.lastDay, '2026-06-04')
  assert.equal(rb3.metric.axes[0].lastDay, '', '自愈后被污染的未来轴日期必须清空')
  assert.equal(rb3.metric.candidates[0].days.length, 0, '自愈后被污染的未来候选日期必须清空')
})

test('M4.4: 读写分离（禁忌避让 100% / recall_memory 零压制）与预缓存 Rank-8 性能', () => {
  const posText = '星夜胶片暗房显影化学配方'
  const tabooText = '某段不愿重提的旧日争执创伤'
  const neutralText = '周二中午在楼下吃了番茄牛肉面'

  const posVec = hashTextToUnitVector(posText, LATENT_DIM)
  const tabooVec = hashTextToUnitVector(tabooText, LATENT_DIM)
  const metric = sanitizeMetricState({
    version: 1,
    dim: LATENT_DIM,
    revision: 1,
    axes: [
      { w: 1.5, vec: posVec, lastDay: '2026-06-05' },
      { w: -0.85, vec: tabooVec, lastDay: '2026-06-06' },
    ],
    candidates: [],
  })

  const state = createInitialLatentState({ field: posVec, updatedAt: T0 })

  // 主动搭讪 seedResonance：禁忌轴 100% 归零避让
  assert.equal(seedResonance(state, tabooText, { metric }), 0)
  assert.ok(seedResonance(state, posText, { metric }) > 0.8)

  // computeImpulsePotential：跳过禁忌候选
  const pot = computeImpulsePotential(state, [
    { id: 'taboo', text: tabooText },
  ], { metric, useDoubleWell: true, nowMs: T0 })
  assert.equal(pot.bestCandidate, null, '主动冲动势能必须 100% 避让负曲率禁忌候选')

  // 无声联想 selectAssociativePrimingV2：跳过禁忌候选
  const primed = selectAssociativePrimingV2(state, '旧日争执创伤', [
    { id: 'taboo', kind: 'fact', text: tabooText },
    { id: 'pos', kind: 'fact', text: '旧日争执创伤与今天天气无关的笔记' },
  ], { metric, tau1: 0.1, minHighIdf: 0.5 })
  assert.equal(primed.some((p) => p.id === 'taboo'), false, '尾部无声联想必须 100% 避让禁忌候选')

  // 读写分离：recall_memory 无论精确查询还是模糊查询，负曲率绝不压制客观回忆
  const baseRet = new LatentMemoryRetriever(() => state)
  const metricRet = new LatentMemoryRetriever(() => state, { getMetric: () => metric })
  const docs = [
    { id: 1, subject: '记忆', predicate: '记录', object: tabooText },
    { id: 2, subject: '胶片', predicate: '工艺', object: posText },
    { id: 3, subject: '午餐', predicate: '菜单', object: neutralText },
  ]
  const baseExact = baseRet.retrieve('争执', docs, { now: T0 })
  const metricExact = metricRet.retrieve('争执', docs, { now: T0 })
  assert.deepEqual(metricExact[0], baseExact[0], '精确字面命中文档（lex > 0）必须走平直内积，与基线逐位一致')
  assert.ok(metricExact[1].sim >= baseExact[1].sim, '无字面重合正曲率敏感事实可获模糊增强')

  const baseVague = baseRet.retrieve('zzzz', docs, { now: T0 })
  const metricVague = metricRet.retrieve('zzzz', docs, { now: T0 })
  assert.ok(metricVague[0].sim >= baseVague[0].sim, '模糊查询亦不得被负曲率压制禁忌事实召回')
  assert.ok(metricVague[1].sim >= baseVague[1].sim, '正曲率敏感轴应增强模糊联想召回')
  const negOnlyMetric = sanitizeMetricState({
    version: 1,
    dim: LATENT_DIM,
    revision: 1,
    axes: [{ w: -0.85, vec: tabooVec, lastDay: '2026-06-06' }],
    candidates: [],
  })
  const negOnlyRet = new LatentMemoryRetriever(() => state, { getMetric: () => negOnlyMetric })
  assert.deepEqual(negOnlyRet.retrieve('zzzz', docs, { now: T0 }), baseVague, '纯负曲率度规不得影响 recall_memory 任何得分')

  // P1-2: v1 无声联想在未传 metric 时与平直基线逐位一致，启用 metric 时避让禁忌并正向增强
  const candsV1 = [
    { id: 'taboo', kind: 'fact', text: tabooText },
    { id: 'ok', kind: 'fact', text: posText },
  ]
  const primedV1Flat = selectAssociativePriming(state, '星夜胶片暗房', candsV1, { threshold: 0.01, minQueryAnchor: 0.01 })
  const primedV1EmptyMetric = selectAssociativePriming(state, '星夜胶片暗房', candsV1, { metric: createInitialMetricState({ dim: LATENT_DIM }), threshold: 0.01, minQueryAnchor: 0.01 })
  assert.deepEqual(primedV1EmptyMetric, primedV1Flat, '关闭/空度规时 v1 无声联想必须逐位一致')
  const primedV1 = selectAssociativePriming(state, '旧日争执创伤', candsV1, { metric, threshold: 0.01, minQueryAnchor: 0.01 })
  assert.equal(primedV1.some((p) => p.id === 'taboo'), false, 'v1 无声联想亦必须 100% 避让禁忌候选')

  // P1-2: 反号投影不得让负曲率轴抬升近禁忌候选（seedResonance <= 基线）
  const negOppField = tabooVec.map((v) => -v)
  const negState = createInitialLatentState({ field: negOppField, updatedAt: T0 })
  const mildTabooMetric = sanitizeMetricState({
    version: 1, dim: LATENT_DIM, revision: 1,
    axes: [{ w: -0.25, vec: tabooVec, lastDay: '2026-06-06' }],
    candidates: [],
  })
  assert.ok(
    seedResonance(negState, tabooText, { metric: mildTabooMetric }) <= seedResonance(negState, tabooText),
    '负曲率轴在反号投影下绝不得抬升近禁忌候选共振',
  )

  // 投影缓存命中与同 revision 对象替换自动失效（P1-5）
  const projCache = createMetricProjectionCache(16)
  projCache.getProjection(metric, `${LATENT_DIM}:k1`, posVec)
  projCache.getProjection(metric, `${LATENT_DIM}:k1`, posVec)
  assert.equal(projCache.stats().hits, 1)
  projCache.getProjection({ ...metric, revision: 2 }, `${LATENT_DIM}:k1`, posVec)
  assert.equal(projCache.stats().misses, 2)
  projCache.getProjection({ ...metric, revision: 2 }, `${LATENT_DIM}:k1`, posVec)
  assert.equal(projCache.stats().misses, 3, '同 revision 不同 metric 对象引用亦须清空投影缓存')

  // 128 条候选 × 100 轮预缓存打分延迟护栏
  const pool128 = Array.from({ length: 128 }, (_, i) => ({
    id: i + 1,
    subject: `实体${i}`,
    predicate: '描述',
    object: `测试内容段落_${i}_胶片暗房`,
  }))
  // 预热一次消除首轮 JIT/缓存冷启动波动，避免并行 CPU 争抢造成偶发超时
  metricRet.retrieve('无关模糊词', pool128, { now: T0 })
  const tStart = performance.now()
  for (let i = 0; i < 100; i++) metricRet.retrieve('无关模糊词', pool128, { now: T0 })
  const elapsedMs = performance.now() - tStart
  assert.ok(elapsedMs < 2500, `128 条 × 100 轮预缓存 Rank-8 检索耗时过长: ${elapsedMs.toFixed(1)} ms`)
  assert.ok(metricRet._projCache.stats().hits > 1000)

  // 部分对齐的禁忌向量（非完全共线，cos ≈ 0.7）仍须触发压制
  const partialRaw = posVec.map((v, i) => (i < 512 ? tabooVec[i] : 0))
  const partialTaboo = hashTextToUnitVector(tabooText, LATENT_DIM)
  const partialNorm = Math.sqrt(partialRaw.reduce((s, x) => s + x * x, 0))
  const partialUnit = partialRaw.map((x) => x / partialNorm)
  assert.ok(computeTabooAvoidance(partialUnit, metric).suppressed === true, '高对齐非共线禁忌向量必须被压制')
  assert.equal(computeTabooAvoidance(partialTaboo, metric).suppressed, true)
  assert.ok(Number.isFinite(riemannianInnerProduct(posVec, partialUnit, metric)))
  assert.ok(Number.isFinite(cosineSimilarity(posVec, tabooVec)))
})

test('M4.5: Runtime 持久化、旧状态无缝升级、隐私零泄露与默认关闭隔离', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'arupa-m4-rt-'))
  try {
    const stateDir = join(tmp, 'state')
    mkdirSync(stateDir, { recursive: true })
    // 写入缺少 doubleWell 字段的 beta.7 旧状态文件
    const legacy = createInitialLatentState({ updatedAt: T0 })
    delete legacy.doubleWell
    writeFileSync(join(stateDir, LATENT_STATE_FILE), JSON.stringify({
      version: 2,
      updatedAt: new Date(T0).toISOString(),
      state: legacy,
    }), 'utf8')

    // 默认关闭 nonlinearDynamics=false：不得写 latent-metric.json，shadow 遥测 enabled=false
    const rtOff = createLatentRuntime({
      stateDir,
      getMode: () => 'active',
      isNonlinearDynamicsEnabled: () => false,
    })
    rtOff.stepTurn('今天聊了很多关于星夜胶片暗房和人生的故事', { now: T0 + 1000 })
    assert.equal(existsSync(join(stateDir, LATENT_METRIC_FILE)), false, '默认关闭不得落盘 latent-metric.json')
    const shadowOff = JSON.parse(readFileSync(join(stateDir, 'views', LATENT_SHADOW_VIEW), 'utf8'))
    assert.equal(shadowOff.doubleWell.enabled, false)
    assert.equal(shadowOff.metric.enabled, false)
    assert.equal(shadowOff.controlSurface.afterglowDampingScale, undefined, '默认关闭不得改变控制面返回形状')
    assert.equal(getMetricTelemetry({ lastDay: 'LEAK-TEXT', axes: [] }).lastDay, '')

    // 损坏的 latent-metric.json 必须报告 metric.persisted === false
    const corruptDir = join(tmp, 'corrupt')
    mkdirSync(corruptDir, { recursive: true })
    writeFileSync(join(corruptDir, LATENT_METRIC_FILE), '{not-valid-json', 'utf8')
    const rtCorrupt = createLatentRuntime({
      stateDir: corruptDir,
      getMode: () => 'shadow',
      isNonlinearDynamicsEnabled: () => true,
    })
    rtCorrupt.writeShadowView(T0 + 2000)
    const corruptShadow = JSON.parse(readFileSync(join(corruptDir, 'views', LATENT_SHADOW_VIEW), 'utf8'))
    assert.equal(corruptShadow.metric.persisted, false, '损坏的 latent-metric.json 不得虚报 persisted:true')

    // mode='shadow' + nonlinearDynamics=true：行为面必须严格保持零变更（不改变 retriever / seedResonance）
    const rtShadowOn = createLatentRuntime({
      stateDir,
      getMode: () => 'shadow',
      isNonlinearDynamicsEnabled: () => true,
      isSemanticBridgeEnabled: () => true,
      getActiveFactDocs: () => ['alphaaa betabb', 'betabb gammacc'],
      getActiveFactRevision: () => 'r1',
    })
    const sampleDocs = [
      { id: 1, subject: '测试', predicate: '条目', object: 'alphaaa deltaone' },
      { id: 2, subject: '测试', predicate: '条目', object: 'gammacc deltatwo' },
    ]
    const shadowRet = rtShadowOn.createRetriever()
    const baseFlatRet = new LatentMemoryRetriever(() => rtShadowOn.getState())
    assert.deepEqual(
      shadowRet.retrieve('无关词', sampleDocs, { now: T0 }),
      baseFlatRet.retrieve('无关词', sampleDocs, { now: T0 }),
      'shadow 模式下即便开启 nonlinearDynamics 亦不得改变 retriever 得分',
    )
    assert.equal(
      rtShadowOn.resonateSeed('测试种子文本'),
      seedResonance(rtShadowOn.getState(), '测试种子文本'),
      'shadow 模式下 resonateSeed 不得注入度规弯曲',
    )

    // 开启 nonlinearDynamics=true：跨日演化、落盘无原话 metric、重开可无损恢复
    const rtOn = createLatentRuntime({
      stateDir,
      getMode: () => 'active',
      isNonlinearDynamicsEnabled: () => true,
    })
    // 前 2 天用短句建立 Welford 基线，后 5 天发送更长深聊（zOpen > 0.6）真实晋升正向敏感轴
    for (let d = 0; d < 2; d++) {
      for (let k = 0; k < 4; k++) {
        rtOn.stepTurn('暗房胶片', { now: T0 + (d + 1) * DAY_MS + k * 60_000, tzOffsetMinutes: 0 })
      }
    }
    for (let d = 2; d < 7; d++) {
      for (let k = 0; k < 4; k++) {
        rtOn.stepTurn('秘密暗房胶片故事一起聊心情，想起很多以前未曾细说的画面与情绪线索', { now: T0 + (d + 1) * DAY_MS + k * 60_000, tzOffsetMinutes: 0 })
      }
    }
    const metricFile = join(stateDir, LATENT_METRIC_FILE)
    assert.equal(existsSync(metricFile), true, '启用后变更应持久化 latent-metric.json')
    const metricRaw = readFileSync(metricFile, 'utf8')
    assert.equal(/秘密暗房|胶片故事|聊心情/.test(metricRaw), false, 'latent-metric.json 严禁包含原始对话文本')

    const shadowRaw = readFileSync(join(stateDir, 'views', LATENT_SHADOW_VIEW), 'utf8')
    assert.equal(/秘密暗房|胶片故事|聊心情/.test(shadowRaw), false)
    const shadowOn = JSON.parse(shadowRaw)
    assert.equal(shadowOn.doubleWell.enabled, true)
    assert.equal(shadowOn.doubleWell.active, true)
    assert.equal(typeof shadowOn.doubleWell.lastUpdateAt, 'string')
    assert.equal(shadowOn.metric.enabled, true)
    assert.equal(shadowOn.metric.active, true)
    assert.equal(shadowOn.metric.persisted, true)
    assert.ok(shadowOn.metric.revision >= 1)
    assert.equal(typeof shadowOn.metric.lastDay, 'string')
    assert.equal(typeof shadowOn.doubleWell.bistable, 'boolean')
    assert.equal(typeof shadowOn.metric.minEigenvalue, 'number')
    assert.ok(shadowOn.controlSurface.afterglowDampingScale > 0)

    // 重启恢复：断言 qualifiedDays 与度规主轴/修订号真实恢复（非重言断言）
    const rtReload = createLatentRuntime({
      stateDir,
      getMode: () => 'active',
      isNonlinearDynamicsEnabled: () => true,
    })
    assert.ok(rtReload.getState().doubleWell.qualifiedDays >= 1)
    assert.ok(rtReload.getMetric().revision >= 1, '重启后度规 revision 应从 latent-metric.json 恢复')
    assert.ok(rtReload.getMetricTelemetry().rank >= 1, '重启后已晋升度规主轴应真实恢复')

    // P1-7: refreshVault 更新身份锚后，既有度规主轴必须立即对新锚重正交化
    const vaultDir = join(tmp, 'vault')
    mkdirSync(join(vaultDir, '01-IDENTITY'), { recursive: true })
    writeFileSync(join(vaultDir, '01-IDENTITY', 'core.md'), '---\n断言:\n  - 独立审慎的几何伴侣\n---\n', 'utf8')
    const rtVault = createLatentRuntime({
      stateDir,
      vaultDir,
      getMode: () => 'active',
      isNonlinearDynamicsEnabled: () => true,
    })
    const revBeforeVault = rtVault.getMetric().revision
    writeFileSync(join(vaultDir, '01-IDENTITY', 'core.md'), '---\n断言:\n  - 全新的深空星辰脉冲锚点\n---\n', 'utf8')
    rtVault.refreshVault({ force: true })
    assert.ok(rtVault.getMetric().revision > revBeforeVault, 'refreshVault 变更身份锚后应重正交化并递增 revision')
    const newIdAnchor = rtVault.getSeedManifold().categoryCentroids.identity
    for (const ax of rtVault.getMetric().axes) {
      assert.ok(Math.abs(dot(ax.vec, newIdAnchor)) < 1e-12, 'refreshVault 后主轴必须与新身份锚严格正交')
    }
  } finally {
    cleanup(tmp)
  }
})

test('M4.6: Config schema 默认关闭且拒绝非法类型 + UI 零新增 Hook 与复选框索引 0..6 保全', async () => {
  const parsedDefault = Config({})
  const unwrapBool = (v) => {
    if (v && typeof v === 'object') {
      if (typeof v.get === 'function') return v.get()
      if ('value' in v) return v.value
    }
    return v
  }
  assert.equal(unwrapBool(parsedDefault.latent.nonlinearDynamics), false)
  assert.equal(unwrapBool(Config({ latent: { nonlinearDynamics: true } }).latent.nonlinearDynamics), true)
  assert.throws(() => Config({ latent: { nonlinearDynamics: 'on' } }))

  const states = []
  let hookIdx = 0
  const FakeReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: (init) => {
      const i = hookIdx++
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
      return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v }]
    },
    useEffect: (fn) => { try { fn() } catch { /* ignore */ } },
    useRef: (init) => ({ current: init }),
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
  }
  let factory = null
  const prevWindow = globalThis.window
  globalThis.window = { __ModuleLoader__: { load: (def) => { factory = def.factory } } }
  try {
    await import(`../lib/client.js?m4=${Date.now()}`)
    assert.ok(factory)
    const mod = factory((name) => {
      if (name === 'react') return FakeReact
      throw new Error(`unexpected require: ${name}`)
    })
    const mutations = []
    const captured = {}
    const fakeForm = {
      getSnapshot: () => ({
        status: 'ready',
        revision: 1,
        writable: true,
        value: {
          persona: { assistantName: '无相', userName: '老丁', promptMode: 'full' },
          latent: {
            mode: 'shadow',
            suppressProseSnapshot: false,
            associativePriming: false,
            selfUtteranceSeeds: false,
            contextReinstatement: false,
            semanticBridge: false,
            nonlinearDynamics: false,
            devMode: false,
            sedimentEnabled: true,
          },
        },
      }),
      subscribe: () => () => {},
      mutate: async (ops) => { mutations.push(ops); return true },
    }
    const clientCtx = {
      remote: {
        $host: { home: tmpdir(), isLoopback: true },
        session: { list: async () => ({ value: [] }), modelCatalog: async () => ({ value: { groups: [] } }) },
        workspaceFiles: { read: async () => ({ ok: false }) },
      },
      configForms: { get: () => fakeForm },
      slots: {
        inject: (_n, cb) => cb(),
        register: (opts, Comp) => { captured[opts.name] = Comp; return () => {} },
      },
    }
    mod.apply(clientCtx)
    const Entry = captured['plugins.bundle.config']
    const el = Entry({ view: 'page', form: fakeForm, ctx: clientCtx })
    hookIdx = 0
    const tree = el.type(el.props)
    await new Promise((r) => setTimeout(r, 20))
    const totalHooks = hookIdx
    assert.equal(states[5] === null || Array.isArray(states[5]), true)

    const labels = []
    const buttons = []
    const walk = (n) => {
      if (!n || typeof n !== 'object') return
      if (Array.isArray(n)) { n.forEach(walk); return }
      if (typeof n.type === 'function') { walk(n.type({ ...(n.props ?? {}), children: n.children })); return }
      if (n.type === 'label') labels.push(n)
      if (n.type === 'button') buttons.push(n)
      if (Array.isArray(n.children)) n.children.forEach(walk)
    }
    const textOf = (node) => {
      let s = ''
      const rec = (x) => {
        if (typeof x === 'string') { s += x; return }
        if (!x || typeof x !== 'object') return
        if (Array.isArray(x)) { x.forEach(rec); return }
        if (Array.isArray(x.children)) x.children.forEach(rec)
      }
      rec(node)
      return s
    }
    walk(tree)
    assert.equal(labels.some((l) => textOf(l).includes('双势阱滞后与黎曼度规')), false, 'M4 开关默认应折叠于高级配置中')
    const advBtn = buttons.find((b) => JSON.stringify(b.children ?? '').includes('高级配置与运维'))
    assert.ok(advBtn, '应有高级配置与运维折叠开关')
    advBtn.props.onClick()

    hookIdx = 0
    const treeAdv = el.type(el.props)
    assert.equal(hookIdx, totalHooks, '展开高级配置后 Hook 数量必须严格恒等')
    labels.length = 0
    buttons.length = 0
    walk(treeAdv)
    const m4Label = labels.find((l) => textOf(l).includes('双势阱滞后与黎曼度规'))
    assert.ok(m4Label, '高级配置中应渲染双势阱滞后与黎曼度规开关')
    const m4Box = m4Label.children.find((c) => c?.type === 'input' && c.props?.type === 'checkbox')
    assert.ok(m4Box)
    m4Box.props.onChange({ target: { checked: true } })

    hookIdx = 0
    const tree2 = el.type(el.props)
    assert.equal(hookIdx, totalHooks, '重渲染 Hook 数量必须严格恒等')
    buttons.length = 0
    walk(tree2)
    const saveAdvBtn = buttons.find((b) => b.children?.[0] === '保存进阶潜态设置')
    assert.ok(saveAdvBtn, '高级配置中应渲染「保存进阶潜态设置」按钮')
    await saveAdvBtn.props.onClick()
    assert.deepEqual(
      mutations[0].find((o) => o.path?.[0] === 'latent' && o.path?.[1] === 'nonlinearDynamics'),
      { op: 'set', path: ['latent', 'nonlinearDynamics'], value: true },
    )
  } finally {
    if (prevWindow === undefined) delete globalThis.window
    else globalThis.window = prevWindow
  }
})
