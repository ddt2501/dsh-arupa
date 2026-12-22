import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  LATENT_DIM,
  LATENT_SCHEMA_VERSION,
  hashTextToUnitVector,
  cosineSimilarity,
  isZeroVector,
  extractStructuredSlots,
  createInitialLatentState,
  sanitizeLatentState,
  stepLatentState,
  EPISODE_GAP_MS,
  BURST_WINDOW_MAX,
  CIRCADIAN_CLAMP,
  PROACTIVE_REPLY_WINDOW_MS,
  createInitialTopologyState,
  sanitizeTopologyState,
  computeBurstiness,
  getLocalHourFloat,
  evaluateCircadianDelta,
  markTopologyAssistantIdle,
  markTopologyProactiveSent,
  stepTopologyOnUserTurn,
  getTopologySignals,
  evaluateNhppIgnition,
} from '../lib/latent/index.js'
import { createLatentRuntime, mountLatentRuntime, LATENT_STATE_FILE, LATENT_SHADOW_VIEW } from '../lib/latent-runtime.js'
import { computeElapsedNhppDtHours } from '../lib/proactive/index.js'
import { Config } from '../lib/config.js'

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

test('topology: sanitizeTopologyState 安全升级与边界钳制', () => {
  const fromUndef = sanitizeTopologyState(undefined)
  assert.deepEqual(fromUndef, createInitialTopologyState())

  const dirty = {
    lastUserMs: -50,
    lastAssistantMs: Infinity,
    epCount: -3,
    epDepth: 99999999,
    macroReturnHours: 99999,
    initiationEma: 5,
    burstWindow: Array.from({ length: 100 }, (_, i) => (i % 2 === 0 ? i : NaN)),
    welfordLogL: { n: -1, mu: 999, var: -10 },
    welfordLogTau: { n: 5, mu: NaN, var: 999 },
    lastWithdrawZ: -99,
    lastOpenZ: 99,
    lastEpDayKey: 'bad-key',
    harmonic: { coeffs: [9, -9, NaN, 0.25], n: 30, lastMs: -1 },
  }
  const clean = sanitizeTopologyState(dirty)
  assert.equal(clean.lastUserMs, 0)
  assert.equal(clean.lastAssistantMs, 0)
  assert.equal(clean.epCount, 0)
  assert.equal(clean.epDepth, 1_000_000)
  assert.equal(clean.macroReturnHours, 8760)
  assert.equal(clean.initiationEma, 1)
  assert.ok(clean.burstWindow.length <= BURST_WINDOW_MAX)
  assert.ok(clean.burstWindow.every((v) => Number.isFinite(v) && v >= 0))
  assert.equal(clean.lastEpDayKey, '')
  assert.equal(clean.lastWithdrawZ, -8)
  assert.equal(clean.lastOpenZ, 8)
  assert.deepEqual(clean.harmonic.coeffs, [1.5, -1.5, 0, 0.25])
  assert.equal(clean.harmonic.lastMs, 0)
})

test('topology: 45m 对话簇切分保持宏观重返间隔不被次句洗白，并正确跳过连续用户追发', () => {
  const t0 = Date.parse('2026-12-01T10:00:00+08:00')
  let topo = createInitialTopologyState()

  // 第 1 轮用户 → 助手 20s 后收尾
  topo = stepTopologyOnUserTurn(topo, { nowMs: t0, textLength: 40, tzOffsetMinutes: 480 })
  topo = markTopologyAssistantIdle(topo, t0 + 20_000)
  assert.equal(topo.epCount, 1)
  assert.equal(topo.distinctEpDays, 1)

  // 36h 后重逢第 1 句 → 新簇，macroReturnHours = 36
  const tReunion = t0 + 36 * 3_600_000
  topo = stepTopologyOnUserTurn(topo, { nowMs: tReunion, textLength: 35, tzOffsetMinutes: 480 })
  assert.equal(topo.epCount, 2)
  assert.equal(topo.distinctEpDays, 2)
  assert.equal(topo.macroReturnHours, 36)
  assert.equal(topo.epDepth, 1)

  // 助手未收尾前，用户 15s 后连续追发 → 不污染 welfordLogTau，且 macroReturnHours 保持 36！
  topo = stepTopologyOnUserTurn(topo, { nowMs: tReunion + 15_000, textLength: 20, tzOffsetMinutes: 480 })
  assert.equal(topo.macroReturnHours, 36, '宏观重返间隔绝不被重逢第 2 句洗白')
  assert.equal(topo.epDepth, 2)
  assert.equal(topo.welfordLogTau.n, 0, '连续用户追发不污染人类响应潜伏期基线')

  // 助手收尾后用户 30s 回复 → 计入 welfordLogTau
  topo = markTopologyAssistantIdle(topo, tReunion + 25_000)
  topo = stepTopologyOnUserTurn(topo, { nowMs: tReunion + 55_000, textLength: 30, tzOffsetMinutes: 480 })
  assert.equal(topo.welfordLogTau.n, 1)
  assert.equal(topo.macroReturnHours, 36)

  // 非单调时钟回退：不回退 lastUserMs
  const tBefore = tReunion - 10_000
  const afterBack = stepTopologyOnUserTurn(topo, { nowMs: tBefore, textLength: 25, tzOffsetMinutes: 480 })
  assert.equal(afterBack.lastUserMs, tReunion + 55_000)
  assert.equal(afterBack.macroReturnHours, 36)

  // 间隔小于 45m 仍属同一簇；等于 45m 开启新簇；同毫秒重放忽略
  const tSame = tReunion + 55_000 + EPISODE_GAP_MS - 1000
  topo = stepTopologyOnUserTurn(topo, { nowMs: tSame, textLength: 25, tzOffsetMinutes: 480 })
  assert.equal(topo.epCount, 2)
  const dup = stepTopologyOnUserTurn(topo, { nowMs: tSame, textLength: 99, tzOffsetMinutes: 480 })
  assert.deepEqual(dup, topo, '同毫秒重放应为无操作')
  topo = stepTopologyOnUserTurn(topo, { nowMs: tSame + EPISODE_GAP_MS, textLength: 25, tzOffsetMinutes: 480 })
  assert.equal(topo.epCount, 3, '间隔恰好达到 EPISODE_GAP_MS 应开启新簇')

  // 极端时间戳 + 时区偏移不抛 RangeError、不产生 NaN、且跳过谐波伪样本写入
  assert.doesNotThrow(() => {
    const nBefore = topo.harmonic.n
    const edge = stepTopologyOnUserTurn(topo, { nowMs: 8.64e15, textLength: 10, tzOffsetMinutes: 480 })
    assert.ok(Number.isFinite(edge.harmonic.coeffs[0]))
    assert.equal(edge.harmonic.n, nBefore, '溢出时间戳不得向谐波写入伪午间样本')
  })
  assert.equal(getLocalHourFloat(8.64e15, 480), 12)
  // 严格拒绝非数字类型混入 burstWindow
  assert.equal(computeBurstiness([null, '', false, [], 10]), 0)
  assert.equal(sanitizeTopologyState({ burstWindow: [null, '', false, 15] }).burstWindow.length, 1)
})

test('topology: computeBurstiness 区分周期、随机与高阵发序列', () => {
  assert.equal(computeBurstiness([]), 0)
  assert.equal(computeBurstiness([10]), 0)
  const periodic = Array(20).fill(3600)
  assert.equal(computeBurstiness(periodic), -1)
  const bursty = [...Array(30).fill(15), 86400, 172800]
  assert.ok(computeBurstiness(bursty) > 0.6)
})

test('topology: 个体 Huber-Welford 适应简短型用户且对突降敏感', () => {
  const t0 = Date.parse('2026-12-01T09:00:00+08:00')
  let topo = createInitialTopologyState()
  for (let i = 0; i < 16; i++) {
    const tu = t0 + i * 120_000
    topo = stepTopologyOnUserTurn(topo, { nowMs: tu, textLength: 10 + (i % 3), tzOffsetMinutes: 480 })
    topo = markTopologyAssistantIdle(topo, tu + 10_000)
  }
  const normalSig = getTopologySignals(topo)
  assert.equal(normalSig.welfordReady, true)
  assert.ok(Math.abs(normalSig.zWithdraw) < 1.2, `简短型常态不应误报退缩: z=${normalSig.zWithdraw}`)

  // 对详述型用户突然只回 1 字且大幅拖延 → 触发退缩信号
  let verbose = createInitialTopologyState()
  for (let i = 0; i < 16; i++) {
    const tu = t0 + i * 120_000
    verbose = stepTopologyOnUserTurn(verbose, { nowMs: tu, textLength: 180 + (i % 15), tzOffsetMinutes: 480 })
    verbose = markTopologyAssistantIdle(verbose, tu + 20_000)
  }
  verbose = stepTopologyOnUserTurn(verbose, {
    nowMs: t0 + 16 * 120_000 + 300_000,
    textLength: 1,
    tzOffsetMinutes: 480,
  })
  assert.ok(verbose.lastWithdrawZ > 1.8, `详述型骤短骤慢应检出退缩: z=${verbose.lastWithdrawZ}`)
})

test('topology: 4 浮点本地墙钟圆谐波预热期归零，成熟期有界且零均值', () => {
  const base = Date.parse('2026-12-01T00:00:00+08:00')
  let topo = createInitialTopologyState()
  assert.equal(evaluateCircadianDelta(topo.harmonic, base + 10 * 3_600_000, { tzOffsetMinutes: 480 }), 0)

  // 连续 30 天每天 10:00 (UTC+8) 发消息
  for (let d = 0; d < 30; d++) {
    topo = stepTopologyOnUserTurn(topo, {
      nowMs: base + d * 86_400_000 + 10 * 3_600_000,
      textLength: 40,
      tzOffsetMinutes: 480,
    })
  }
  const morningDelta = evaluateCircadianDelta(topo.harmonic, base + 31 * 86_400_000 + 10 * 3_600_000, {
    quietHours: { start: '23:00', end: '08:00' },
    tzOffsetMinutes: 480,
  })
  const eveningDelta = evaluateCircadianDelta(topo.harmonic, base + 31 * 86_400_000 + 21 * 3_600_000, {
    quietHours: { start: '23:00', end: '08:00' },
    tzOffsetMinutes: 480,
  })
  assert.ok(morningDelta > eveningDelta, '晨间波峰偏置应高于晚间低谷')
  assert.ok(Math.abs(morningDelta) <= CIRCADIAN_CLAMP)
  assert.ok(Math.abs(eveningDelta) <= CIRCADIAN_CLAMP)

  // 验证非跨夜 / 日内 / 禁用 quietHours 及 24:00 均按开放窗计算（且不静默回退到 [8,22)）
  const gentleHarmonic = { coeffs: [0.12, -0.05, 0.04, 0.02], n: 30, firstMs: base - 10 * 86_400_000, lastMs: base }
  const sameDayQuiet = { start: '12:00', end: '14:00' }
  const vals = []
  for (let i = 0; i < 96; i++) {
    const hr = (24 * (i + 0.5)) / 96
    if (hr >= 12 && hr < 14) continue
    vals.push(evaluateCircadianDelta(gentleHarmonic, base + 31 * 86_400_000 + hr * 3_600_000, {
      quietHours: sameDayQuiet,
      tzOffsetMinutes: 480,
    }))
  }
  const meanSameDay = vals.reduce((a, b) => a + b, 0) / vals.length
  assert.ok(Math.abs(meanSameDay) < 0.01, `日内免打扰开放窗（未饱和）均值应严格接近 0: ${meanSameDay}`)
  const dDisabled = evaluateCircadianDelta(gentleHarmonic, base + 31 * 86_400_000 + 10 * 3_600_000, {
    quietHours: { start: '00:00', end: '00:00' },
    tzOffsetMinutes: 480,
  })
  const dOvernight = evaluateCircadianDelta(gentleHarmonic, base + 31 * 86_400_000 + 10 * 3_600_000, {
    quietHours: { start: '23:00', end: '08:00' },
    tzOffsetMinutes: 480,
  })
  assert.notEqual(dDisabled, dOvernight, '禁用免打扰不应静默回退到 23:00–08:00')
  const d24 = evaluateCircadianDelta(gentleHarmonic, base + 31 * 86_400_000 + 10 * 3_600_000, {
    quietHours: { start: '24:00', end: '08:00' },
    tzOffsetMinutes: 480,
  })
  const d00 = evaluateCircadianDelta(gentleHarmonic, base + 31 * 86_400_000 + 10 * 3_600_000, {
    quietHours: { start: '00:00', end: '08:00' },
    tzOffsetMinutes: 480,
  })
  assert.equal(d24, d00)

  // 高频短间隔（30s）连聊不得冲销 30 天作息基线（跳过首条跨越 2.5 天的正常推进，只测 k=1..49 连续 30s 突发）
  const tBurst0 = base + 31 * 86_400_000 + 23 * 3_600_000
  topo = stepTopologyOnUserTurn(topo, { nowMs: tBurst0, textLength: 12, tzOffsetMinutes: 480 })
  const beforeBurst = [...topo.harmonic.coeffs]
  for (let k = 1; k < 50; k++) {
    topo = stepTopologyOnUserTurn(topo, { nowMs: tBurst0 + k * 30_000, textLength: 12, tzOffsetMinutes: 480 })
  }
  // 连续 49 条 30s（约 24.5 分钟 ≈ 0.82 个 30min 有效槽）对 30 天每天 1 条基线（W ≈ 19）仅微调 ~4%（分量漂移 < 0.10）
  const maxDrift = Math.max(...topo.harmonic.coeffs.map((c, i) => Math.abs(c - beforeBurst[i])))
  assert.ok(maxDrift < 0.10, `连续 49 条 30s 夜间连聊不应覆写 30 天基线: maxDrift=${maxDrift}`)

  // P2-A：强饱和圆谐波截断后开放窗均值仍严格逼近 0（< 0.002）
  const satHarmonic = { coeffs: [1.2, 0.8, 0.5, -0.4], n: 40, firstMs: base - 20 * 86_400_000, lastMs: base }
  const satVals = []
  for (let i = 0; i < 96; i++) {
    const hr = (24 * (i + 0.5)) / 96
    if (hr >= 23 || hr < 8) continue
    satVals.push(evaluateCircadianDelta(satHarmonic, base + 31 * 86_400_000 + hr * 3_600_000, {
      quietHours: { start: '23:00', end: '08:00' },
      tzOffsetMinutes: 480,
    }))
  }
  const satMean = satVals.reduce((a, b) => a + b, 0) / satVals.length
  assert.ok(Math.abs(satMean) < 0.002, `强饱和谐波截断后开放窗均值应逼近 0: satMean=${satMean}`)
})

test('impulse NHPP: 跨 8 倍轮询频率保持触发率稳定、硬不应期归零、退缩门关闭自激余温', () => {
  const nowMs = Date.parse('2026-12-10T14:00:00+08:00')
  let topo = createInitialTopologyState()
  for (let i = 0; i < 12; i++) {
    const tu = nowMs - (12 - i) * 600_000
    topo = stepTopologyOnUserTurn(topo, { nowMs: tu, textLength: 80, tzOffsetMinutes: 480 })
    topo = markTopologyAssistantIdle(topo, tu + 240_000)
  }
  const st = createInitialLatentState({ updatedAt: nowMs - 6 * 60_000, topology: topo })

  // 1) 硬不应期 (< 1h)
  const hardRef = evaluateNhppIgnition(st, [], {
    nowMs,
    lastProactiveMs: nowMs - 20 * 60_000,
    temperamentMode: 'balanced',
    tzOffsetMinutes: 480,
    rng: () => 0,
  })
  assert.equal(hardRef.inHardRefractory, true)
  assert.equal(hardRef.lambda, 0)
  assert.equal(hardRef.pFire, 0)
  assert.equal(hardRef.ignited, false)

  // 1b) 时钟回退（nowMs < lastProactiveMs）fail-safe 锁入硬不应期
  const backSkew = evaluateNhppIgnition(st, [], {
    nowMs,
    lastProactiveMs: nowMs + 60_000,
    temperamentMode: 'balanced',
    tzOffsetMinutes: 480,
    rng: () => 0,
  })
  assert.equal(backSkew.inHardRefractory, true)
  assert.equal(backSkew.lambda, 0)
  assert.equal(backSkew.ignited, false)

  // 1c) 亚分钟轮询（30s vs 60s）保持连续时间比例，不再被 1/60h 地板抬高 2x
  const p30 = evaluateNhppIgnition(st, [], {
    nowMs,
    dtPollHours: 30 / 3600,
    lastProactiveMs: nowMs - 24 * 3_600_000,
    temperamentMode: 'balanced',
    tzOffsetMinutes: 480,
    rng: () => 0.99,
  })
  const p60 = evaluateNhppIgnition(st, [], {
    nowMs,
    dtPollHours: 60 / 3600,
    lastProactiveMs: nowMs - 24 * 3_600_000,
    temperamentMode: 'balanced',
    tzOffsetMinutes: 480,
    rng: () => 0.99,
  })
  assert.ok(p30.pFire < p60.pFire * 0.65, `30s 概率应约等于 60s 的一半: p30=${p30.pFire}, p60=${p60.pFire}`)
  const p1s = evaluateNhppIgnition(st, [], {
    nowMs,
    dtPollHours: 1 / 3600,
    lastProactiveMs: nowMs - 24 * 3_600_000,
    temperamentMode: 'balanced',
    tzOffsetMinutes: 480,
    rng: () => 0.99,
  })
  assert.ok(p1s.pFire > 0, `1s 轮询遥测 pFire 不应被 round4 截断为 0: ${p1s.pFire}`)

  // 1d) 超过 3h 后短尺度余温自激彻底归零
  const expiredEx = evaluateNhppIgnition(st, [], {
    nowMs: nowMs + 4 * 3_600_000,
    lastProactiveMs: nowMs - 24 * 3_600_000,
    temperamentMode: 'balanced',
    tzOffsetMinutes: 480,
    rng: () => 0.99,
  })
  assert.equal(expiredEx.exTerm, 0)

  // 2) 常态簇后余温自激 > 0；触发退缩门后 exTerm === 0
  const calm = evaluateNhppIgnition(st, [], {
    nowMs,
    lastProactiveMs: nowMs - 8 * 3_600_000,
    temperamentMode: 'balanced',
    tzOffsetMinutes: 480,
    rng: () => 0.99,
  })
  assert.ok(calm.exTerm > 0.1, `常态簇后余温应为正: ${calm.exTerm}`)
  assert.equal(calm.withdrawGated, false)

  const stWithdraw = sanitizeLatentState({
    ...st,
    topology: { ...st.topology, lastWithdrawZ: 2.5 },
  })
  const gated = evaluateNhppIgnition(stWithdraw, [], {
    nowMs,
    lastProactiveMs: nowMs - 8 * 3_600_000,
    temperamentMode: 'balanced',
    tzOffsetMinutes: 480,
    rng: () => 0.99,
  })
  assert.equal(gated.withdrawGated, true)
  assert.equal(gated.exTerm, 0)

  // 3) 跨 15m / 60m / 120m 轮询步长总期望次数高度一致（解析 + 采样）
  const rates = {}
  for (const dtMin of [15, 60, 120]) {
    const dtH = dtMin / 60
    const rng = mulberry32(4242 + dtMin)
    const stepsPerDay = Math.round(14 / dtH)
    let fires = 0
    const days = 1200
    for (let d = 0; d < days; d++) {
      for (let k = 0; k < stepsPerDay; k++) {
        const res = evaluateNhppIgnition(st, [], {
          nowMs: nowMs + 10 * 3_600_000,
          dtPollHours: dtH,
          lastProactiveMs: nowMs - 24 * 3_600_000,
          temperamentMode: 'balanced',
          tzOffsetMinutes: 480,
          rng,
        })
        if (res.ignited) fires++
      }
    }
    rates[dtMin] = fires / days
  }
  const vals = [rates[15], rates[60], rates[120]]
  assert.ok(Math.max(...vals) - Math.min(...vals) < 0.12, `跨 8 倍轮询漂移过高: ${JSON.stringify(rates)}`)
})

test('vector: 标点切段与硬删停用字压低底噪，且纯虚词短句不退化为零向量', () => {
  const a = hashTextToUnitVector('我觉得今天这个事情是不是真的有点意思呢')
  const b = hashTextToUnitVector('我觉得明天那个东西是不是真的有点麻烦呢')
  assert.ok(cosineSimilarity(a, b) < 0.35, '高骨架虚词噪音负样本对余弦应保持较低')

  const neg = hashTextToUnitVector('我不开心')
  const pos = hashTextToUnitVector('我开心')
  assert.ok(cosineSimilarity(neg, pos) < 0.5, '否定词“不”绝不应被删除导致极性反义坍缩')

  const shortStop = hashTextToUnitVector('嗯')
  assert.equal(isZeroVector(shortStop), false, '纯停用字短句应回退保底而非零向量')
  assert.equal(shortStop.length, LATENT_DIM)
})

test('vsa: extractStructuredSlots 使用本地墙钟时区并保留显式 timeSlot 优先', () => {
  // 2026-12-10T01:00:00Z = UTC 01:00 (slot 0) = UTC+8 09:00 (slot 2)
  const ts = Date.parse('2026-12-10T01:00:00Z')
  assert.equal(extractStructuredSlots('早上好', { now: ts, tzOffsetMinutes: 480 }).timeSlot, 2)
  assert.equal(extractStructuredSlots('早上好', { now: ts, tzOffsetMinutes: 0 }).timeSlot, 0)
  assert.equal(extractStructuredSlots('早上好', { now: ts, tzOffsetMinutes: 480, timeSlot: 5 }).timeSlot, 5)
  assert.equal(extractStructuredSlots('早上好', { now: null }).timeSlot, 2)
  assert.equal(extractStructuredSlots('早上好', { now: 1e16 }).timeSlot, 2)
  assert.equal(extractStructuredSlots('早上好', { now: 8.64e15, tzOffsetMinutes: 480 }).timeSlot, 2)
  assert.equal(getLocalHourFloat(ts, 480), 9)
})

test('manifold & runtime: v2.2 缺省 topology 状态无损迁移，shadow 视图零原话泄露且挂载 nhpp', () => {
  const legacyV22 = {
    version: LATENT_SCHEMA_VERSION,
    dim: LATENT_DIM,
    turnCount: 7,
    updatedAt: '2026-12-10T00:00:00.000Z',
    field: hashTextToUnitVector('老版本潜态'),
  }
  const migrated = sanitizeLatentState(legacyV22)
  assert.equal(migrated.version, LATENT_SCHEMA_VERSION)
  assert.equal(migrated.turnCount, 7)
  assert.deepEqual(migrated.topology, createInitialTopologyState())

  const stepped = stepLatentState(migrated, { text: '你好', now: Date.now() })
  assert.deepEqual(stepped.state.topology, createInitialTopologyState())

  const dir = mkdtempSync(join(tmpdir(), 'arupa-v23-m1-'))
  try {
    const rt = createLatentRuntime({
      stateDir: dir,
      getMode: () => 'shadow',
    })
    const secretPhrase = '保密测试原话XYZZY_9876'
    const t0 = Date.parse('2026-12-10T10:00:00+08:00')
    rt.stepTurn(secretPhrase, { now: t0 + 10_000, arrivalMs: t0 })
    assert.equal(rt.markAssistantIdle(t0 + 15_000), true)
    assert.equal(rt.markAssistantIdle(t0 + 10_000), false, '非单调回退时间戳应被忽略')
    const rtOff = createLatentRuntime({ stateDir: dir, getMode: () => 'off' })
    assert.equal(rtOff.markAssistantIdle(t0 + 90_000), false, 'off 模式不应推进 markAssistantIdle')

    const sig = rt.getTopologySignals()
    assert.equal(sig.epCount, 1)
    assert.equal(sig.lastUserMs, t0)
    assert.equal(sig.lastAssistantMs, t0 + 15_000)

    // 默认 opt-in：V2.2 调用方仅消耗一次 rng 且不附带 nhpp 属性
    let rngCallsDefault = 0
    const evalDefault = rt.evaluateImpulse([], {
      nowMs: t0 + 60_000,
      rng: () => { rngCallsDefault++; return 0.5 },
    })
    assert.equal(evalDefault.nhpp, undefined)
    assert.equal(rngCallsDefault, 2, 'evaluateSpontaneousIgnition Box-Muller 仅调用 rng 2 次')

    let rngCallsOptIn = 0
    const evalWithNhpp = rt.evaluateImpulse([], {
      nowMs: t0 + 60_000,
      includeNhpp: true,
      rng: () => { rngCallsOptIn++; return 0.5 },
    })
    assert.ok(evalWithNhpp.nhpp && typeof evalWithNhpp.nhpp.pFire === 'number')
    assert.equal(rngCallsOptIn, 3, 'includeNhpp:true 额外调用一次 NHPP rng')

    // 落盘零原话泄露 + 跨重启完整恢复 topology
    const stateRaw = readFileSync(join(dir, LATENT_STATE_FILE), 'utf8')
    assert.equal(stateRaw.includes(secretPhrase), false, 'latent-state.json 严禁泄露任何原始聊天文本')
    const shadowRaw = readFileSync(join(dir, 'views', LATENT_SHADOW_VIEW), 'utf8')
    assert.equal(shadowRaw.includes(secretPhrase), false, 'shadow 视图严禁泄露任何原始聊天文本')
    const shadowObj = JSON.parse(shadowRaw)
    assert.ok(shadowObj.topology && typeof shadowObj.topology.burstiness === 'number')

    const rtReloaded = createLatentRuntime({ stateDir: dir, getMode: () => 'shadow' })
    const sigReloaded = rtReloaded.getTopologySignals()
    assert.equal(sigReloaded.epCount, 1)
    assert.equal(sigReloaded.lastUserMs, t0)
    assert.equal(sigReloaded.lastAssistantMs, t0 + 15_000)

    // 磁盘上的 v2.2.0 缺失 topology 状态文件无损升级
    const v22Dir = mkdtempSync(join(tmpdir(), 'arupa-v22-mig-'))
    try {
      writeFileSync(join(v22Dir, LATENT_STATE_FILE), JSON.stringify({
        version: LATENT_SCHEMA_VERSION,
        updatedAt: '2026-12-10T00:00:00.000Z',
        state: legacyV22,
      }))
      const rtMig = createLatentRuntime({ stateDir: v22Dir, getMode: () => 'shadow' })
      assert.equal(rtMig.getState().turnCount, 7)
      assert.equal(rtMig.getTopologySignals().epCount, 0)
    } finally {
      rmSync(v22Dir, { recursive: true, force: true })
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('mountLatentRuntime: 非真人/合成 idle 不推进 markAssistantIdle 且不泄漏 arrival', async () => {
  let history = []
  const agent = { id: 'root-test', depth: 0, session: { deriveMessages: () => history } }
  const handlers = new Map()
  const scope = {
    agents: { roots: () => [agent] },
    effect(fn) { return fn() },
    on(evt, fn) {
      handlers.set(evt, fn)
      return () => handlers.delete(evt)
    },
  }
  let idleMarks = 0
  let stepCount = 0
  const recordedUtterances = []
  const runtime = {
    getMode: () => 'shadow',
    setTurnQueryForAgent: () => {},
    stepTurn: () => { stepCount++ },
    markAssistantIdle: () => { idleMarks++; return true },
    forgetAgent: () => {},
    isSelfUtteranceSeedsEnabled: () => true,
    recordSelfUtterance: (t) => { recordedUtterances.push(t) },
  }
  mountLatentRuntime(scope, runtime)
  // 合成/定时 idle（无 pending 真人消息）不得推进 markAssistantIdle
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(idleMarks, 0, '无真人 pending 的 idle 不得推进 lastAssistantMs')
  assert.equal(stepCount, 0)

  // 完整真人回合（存在新 assistant 回复）→ 触发一次 stepTurn + 一次 markAssistantIdle
  const u1 = { role: 'user', source: { kind: 'user' }, content: '嗨' }
  const a1 = { role: 'assistant', content: [{ type: 'text', text: '在呢' }] }
  handlers.get('agent/inbox/claimed')({ agent, messages: [u1] })
  await handlers.get('agent/pre-step')({ agent, step: 1, messages: [u1] }, async () => ({}))
  history = [u1, a1]
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(stepCount, 1)
  assert.equal(idleMarks, 1)

  // 随后重复 idle 不再推进
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(idleMarks, 1)

  // P1-3: 失败/中止回合（U2 后没有新的 A2 回复，仅存旧 A1）不得推进 markAssistantIdle
  const u2 = { role: 'user', source: { kind: 'user' }, content: '第二句' }
  handlers.get('agent/inbox/claimed')({ agent, messages: [u2] })
  await handlers.get('agent/pre-step')({ agent, step: 1, messages: [u2] }, async () => ({}))
  history = [u1, a1, u2]
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(stepCount, 2)
  assert.equal(idleMarks, 1, 'U2 后无新助手回复时不得推进 lastAssistantMs')

  // P1-3: 空历史或 deriveMessages 抛错时也不得推进 markAssistantIdle
  history = []
  handlers.get('agent/inbox/claimed')({ agent, messages: [u2] })
  await handlers.get('agent/pre-step')({ agent, step: 1, messages: [u2] }, async () => ({}))
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(idleMarks, 1)

  agent.session.deriveMessages = () => { throw new Error('boom') }
  handlers.get('agent/inbox/claimed')({ agent, messages: [u2] })
  await handlers.get('agent/pre-step')({ agent, step: 1, messages: [u2] }, async () => ({}))
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(idleMarks, 1)

  // 恢复后完整 U2+A2 正常推进（pre-step 时仅含 [u1, a1]，idle 时产生新的 A2）
  agent.session.deriveMessages = () => [u1, a1]
  handlers.get('agent/inbox/claimed')({ agent, messages: [u2] })
  await handlers.get('agent/pre-step')({ agent, step: 1, messages: [u2] }, async () => ({}))
  agent.session.deriveMessages = () => [u1, a1, u2, { role: 'assistant', content: [{ type: 'text', text: '收到' }] }]
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(idleMarks, 2)

  // L3 审计 P1 回归 1：pre-step 时 history 为 [u1, a1]，若 u2 未落盘即失败，idle 仍为 [u1, a1]，水位门控不得重复推进！
  const staleHistory = [u1, a1]
  agent.session.deriveMessages = () => staleHistory
  handlers.get('agent/inbox/claimed')({ agent, messages: [u2] })
  await handlers.get('agent/pre-step')({ agent, step: 1, messages: [u2] }, async () => ({}))
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(idleMarks, 2, 'U2 未入历史（陈旧 [u1,a1]）不得绕过水位门控推进 lastAssistantMs')

  // L3 审计 P1 回归 2：仅包含 tool-call / thinking 块的 assistant 中间消息不得算作真实回复
  agent.session.deriveMessages = () => [u1, a1]
  handlers.get('agent/inbox/claimed')({ agent, messages: [u2] })
  await handlers.get('agent/pre-step')({ agent, step: 1, messages: [u2] }, async () => ({}))
  agent.session.deriveMessages = () => [
    u1, a1, u2,
    { role: 'assistant', content: [{ type: 'thinking', text: '想一下' }, { type: 'tool-call', name: 'recall' }] },
  ]
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(idleMarks, 2, '仅含 thinking/tool-call 块的中止回合不得推进 lastAssistantMs')

  // L3 审计 P1 回归 3：无真实人类 user 消息（仅合成 user）不得回退匹配
  agent.session.deriveMessages = () => [{ role: 'user', source: { kind: 'manas-proactive' }, content: '合成' }]
  handlers.get('agent/inbox/claimed')({ agent, messages: [u2] })
  await handlers.get('agent/pre-step')({ agent, step: 1, messages: [u2] }, async () => ({}))
  agent.session.deriveMessages = () => [
    { role: 'user', source: { kind: 'manas-proactive' }, content: '合成' },
    { role: 'assistant', content: [{ type: 'text', text: '合成回复' }] },
  ]
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(idleMarks, 2, '仅有合成 user 消息时不得回退匹配')

  // L3 审计 P2-1 回归：同轮文本回复后附纯图片消息，仍须推进 lastAssistantMs 且保留自言文本提取
  agent.session.deriveMessages = () => [u1, a1]
  handlers.get('agent/inbox/claimed')({ agent, messages: [u2] })
  await handlers.get('agent/pre-step')({ agent, step: 1, messages: [u2] }, async () => ({}))
  agent.session.deriveMessages = () => [
    u1, a1, u2,
    { role: 'assistant', content: [{ type: 'text', text: '看图说话' }] },
    { role: 'assistant', content: [{ type: 'image', url: 'x' }] },
  ]
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(idleMarks, 3)
  assert.equal(recordedUtterances.includes('看图说话'), true, '尾部纯媒体消息不得丢弃同轮前置自言文本')

  // L3 审计 R2 P1 回归：多消息陈旧历史 [u1, a1a, a1b]（含 text+media 或 text+text）命中尾部水位后必须立即 break，不得回扫误判 a1a 为新回复
  const staleMulti = [
    u1,
    { role: 'assistant', content: [{ type: 'text', text: '旧消息甲' }] },
    { role: 'assistant', content: [{ type: 'image', url: 'old-img' }] },
  ]
  agent.session.deriveMessages = () => staleMulti
  handlers.get('agent/inbox/claimed')({ agent, messages: [u2] })
  await handlers.get('agent/pre-step')({ agent, step: 1, messages: [u2] }, async () => ({}))
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(idleMarks, 3, '陈旧多消息历史 [u1, a1a, a1b] 命中尾部水位后不得回扫误判 a1a')
  assert.equal(recordedUtterances.includes('旧消息甲'), false, '陈旧 a1a 不得泄漏入自言种子')

  // L3 审计 R2 P2-1 回归：pre-step 时 deriveMessages 抛错（watermark ok=false）时 fail-closed
  agent.session.deriveMessages = () => { throw new Error('transient') }
  handlers.get('agent/inbox/claimed')({ agent, messages: [u2] })
  await handlers.get('agent/pre-step')({ agent, step: 1, messages: [u2] }, async () => ({}))
  agent.session.deriveMessages = () => [u1, a1]
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(idleMarks, 3, 'pre-step 读取历史瞬时失败时应 fail-closed 不推进 lastAssistantMs')

  // 中断回合（inbox/claimed 后未进 pre-step 即触发 idle）不推进 stepTurn/markAssistantIdle，且不残留旧到达时间
  const beforeSteps = stepCount
  handlers.get('agent/inbox/claimed')({
    agent,
    messages: [{ role: 'user', source: { kind: 'user' }, content: '被中断的消息' }],
  })
  handlers.get('agent/status')({ agent, status: 'idle' })
  assert.equal(stepCount, beforeSteps)
  assert.equal(idleMarks, 3)
})

test('P1-1: 共享 NHPP 时钟跨多空闲 agent / idle 事件总 dt 严格守恒且 dt=0 零点火', () => {
  const t0 = Date.parse('2026-12-12T08:00:00+08:00')
  const clock = { lastEvalMs: 0 }
  const first = computeElapsedNhppDtHours(clock, t0, 3_600_000)
  assert.equal(first.dtPollHours, 1)
  clock.lastEvalMs = first.nextLastEvalMs

  let totalDt = 0
  let curMs = t0
  for (let tick = 1; tick <= 24; tick++) {
    curMs += 3_600_000
    // 模拟每轮 10 个空闲 agent + 5 个重复 idle 事件（同毫秒或几毫秒间隔）
    for (let j = 0; j < 15; j++) {
      const evMs = curMs + j * 10
      const step = computeElapsedNhppDtHours(clock, evMs, 3_600_000)
      totalDt += step.dtPollHours
      clock.lastEvalMs = step.nextLastEvalMs
    }
    // 模拟一次同毫秒/回退调用
    const dup = computeElapsedNhppDtHours(clock, curMs, 3_600_000)
    assert.equal(dup.dtPollHours, 0)
  }
  assert.ok(Math.abs(totalDt - 24.0) < 1e-4, `24h 内总 dt 必须严格守恒: totalDt=${totalDt}`)

  const st = createInitialLatentState({ updatedAt: t0 })
  const zeroEval = evaluateNhppIgnition(st, [], {
    nowMs: t0 + 10_000,
    dtPollHours: 0,
    temperamentMode: 'vivid',
    rng: () => 0,
  })
  assert.equal(zeroEval.pFire, 0)
  assert.equal(zeroEval.ignited, false)
})

test('P1-2: Config schema 显式支持 proactive.impulsePacing 默认 legacy 并接受 nhpp', () => {
  const unwrap = (v) => (v && typeof v === 'object' && typeof v.get === 'function' ? v.get() : v)
  const def = Config({})
  assert.equal(unwrap(def.proactive.impulsePacing), 'legacy')
  const nhpp = Config({ proactive: { impulsePacing: 'nhpp' } })
  assert.equal(unwrap(nhpp.proactive.impulsePacing), 'nhpp')
})

test('P1-4: markTopologyProactiveSent 与运行时 markProactiveSent 正确归因主动发起回复', () => {
  const t0 = Date.parse('2026-12-10T10:00:00+08:00')
  let topo = createInitialTopologyState()
  topo = stepTopologyOnUserTurn(topo, { nowMs: t0, textLength: 30, tzOffsetMinutes: 480 })
  const initBefore = topo.initiationEma
  topo = markTopologyProactiveSent(topo, t0 + 3 * 3_600_000)
  assert.equal(topo.lastAssistantMs, t0 + 3 * 3_600_000)
  assert.equal(topo.pendingProactiveMs, t0 + 3 * 3_600_000)

  // 24h 内回复自动归因 isProactiveReply = true，并一次性消费 pendingProactiveMs
  topo = stepTopologyOnUserTurn(topo, { nowMs: t0 + 4 * 3_600_000, textLength: 20, tzOffsetMinutes: 480 })
  assert.ok(topo.initiationEma < initBefore, `主动发起后 24h 内回复应拉低 initiationEma: ${initBefore} -> ${topo.initiationEma}`)
  assert.equal(topo.pendingProactiveMs, 0)

  // 超过 24h 窗口的回复不再归因为主动发起回复
  topo = markTopologyProactiveSent(topo, t0 + 5 * 3_600_000)
  const beforeLate = topo.initiationEma
  topo = stepTopologyOnUserTurn(topo, {
    nowMs: t0 + 5 * 3_600_000 + PROACTIVE_REPLY_WINDOW_MS + 60_000,
    textLength: 25,
    tzOffsetMinutes: 480,
  })
  assert.ok(topo.initiationEma > beforeLate, '超 24h 窗口后的回复应恢复为用户主动发起')
  assert.equal(topo.pendingProactiveMs, 0)

  // 运行时 markProactiveSent 持久生效
  const dir = mkdtempSync(join(tmpdir(), 'arupa-v23-p14-'))
  try {
    const rt = createLatentRuntime({ stateDir: dir, getMode: () => 'shadow' })
    rt.stepTurn('第一句', { now: t0, arrivalMs: t0 })
    assert.equal(rt.markProactiveSent(t0 + 2 * 3_600_000), true)
    assert.equal(rt.getTopologySignals().lastAssistantMs, t0 + 2 * 3_600_000)
    const beforeReply = rt.getTopologySignals().initiationEma
    rt.stepTurn('收到你的消息', { now: t0 + 3 * 3_600_000, arrivalMs: t0 + 3 * 3_600_000 })
    assert.ok(rt.getTopologySignals().initiationEma < beforeReply)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P1-5: 衰减有效质量核（Eckner 2017）：防刷屏 + 30d 静默权重严格随既有 W 缩放 + 旧版迁移', () => {
  const t0 = Date.parse('2026-12-01T10:00:00+08:00')
  let rapid = createInitialTopologyState()
  for (let i = 0; i < 20; i++) {
    rapid = stepTopologyOnUserTurn(rapid, { nowMs: t0 + i * 1000, textLength: 20, tzOffsetMinutes: 480 })
  }
  const rapidSig = getTopologySignals(rapid)
  assert.equal(rapidSig.harmonicReady, false, '20s 连发 20 条不得提前解锁谐波')
  assert.ok(rapidSig.harmonicMass < 1.5, `20s 连发 20 条有效质量应 < 1.5: mass=${rapidSig.harmonicMass}`)
  assert.equal(evaluateCircadianDelta(rapid.harmonic, t0 + 30_000, { tzOffsetMinutes: 480 }), 0)

  // 跨度达到 3 天且有效质量 >= 1.5 后激活
  const mature = stepTopologyOnUserTurn(rapid, { nowMs: t0 + 3 * 86_400_000 + 5_000, textLength: 20, tzOffsetMinutes: 480 })
  assert.equal(getTopologySignals(mature).harmonicReady, true)
  assert.ok(getTopologySignals(mature).harmonicMass >= 1.5)

  // 14 天白天聊天后凌晨 03:00 单小时 180 条刷屏：新增质量 <= 2.0 且不翻转白天峰值
  let daytime = createInitialTopologyState()
  for (let d = 0; d < 14; d++) {
    for (let s = 0; s < 4; s++) {
      daytime = stepTopologyOnUserTurn(daytime, {
        nowMs: t0 + d * 86_400_000 + s * 3_600_000,
        textLength: 20,
        tzOffsetMinutes: 480,
      })
    }
  }
  const massBeforeBurst = daytime.harmonic.mass
  const tNight = t0 + 14 * 86_400_000 + 17 * 3_600_000 // 次日凌晨 03:00
  for (let i = 0; i < 180; i++) {
    daytime = stepTopologyOnUserTurn(daytime, {
      nowMs: tNight + i * 20_000, // 1 小时内 180 条
      textLength: 10,
      tzOffsetMinutes: 480,
    })
  }
  const massDeltaBurst = daytime.harmonic.mass - massBeforeBurst
  assert.ok(massDeltaBurst <= 2.05, `单小时 180 条刷屏新增有效质量须 <= 2.0: delta=${massDeltaBurst}`)
  const deltaDay = evaluateCircadianDelta(daytime.harmonic, t0 + 15 * 86_400_000, { tzOffsetMinutes: 480 })
  const deltaNight = evaluateCircadianDelta(daytime.harmonic, tNight + 4_000_000, { tzOffsetMinutes: 480 })
  assert.ok(deltaDay > deltaNight, `凌晨 180 条刷屏不得翻转白天峰: day=${deltaDay}, night=${deltaNight}`)

  // 30 天静默后单条消息权重必须严格随既有有效质量 W 缩放
  const measure30dAlpha = (state) => {
    const c0Before = state.harmonic.coeffs[0]
    const last = state.harmonic.lastMs
    const dt30d = last + 30 * 86_400_000 + 12 * 3_600_000 // 相位接近反转
    const hr = ((dt30d + 480 * 60_000) / 3_600_000) % 24
    const targetC0 = Math.cos((2 * Math.PI * hr) / 24)
    const after = stepTopologyOnUserTurn(state, { nowMs: dt30d, textLength: 20, tzOffsetMinutes: 480 })
    return (after.harmonic.coeffs[0] - c0Before) / (targetC0 - c0Before)
  }

  // (a) 重度成熟用户（W ≈ 75）：30 天后单条冲击极轻（~3.5%，< 0.05）
  let heavyBase = createInitialTopologyState()
  for (let d = 0; d < 25; d++) {
    for (let s = 0; s < 5; s++) {
      heavyBase = stepTopologyOnUserTurn(heavyBase, {
        nowMs: t0 + d * 86_400_000 + s * 3_600_000,
        textLength: 20,
        tzOffsetMinutes: 480,
      })
    }
  }
  const alphaHeavy = measure30dAlpha(heavyBase)
  assert.ok(heavyBase.harmonic.mass > 60 && alphaHeavy > 0.02 && alphaHeavy < 0.06, `重度用户 W=${heavyBase.harmonic.mass} 应温和更新: effAlpha=${alphaHeavy}`)

  // (b) 稳态每天 1 条（25 天，W ≈ 17）：约 10–20%
  let steadyBase = createInitialTopologyState()
  for (let d = 0; d < 25; d++) {
    steadyBase = stepTopologyOnUserTurn(steadyBase, {
      nowMs: t0 + d * 86_400_000,
      textLength: 20,
      tzOffsetMinutes: 480,
    })
  }
  const alphaSteady = measure30dAlpha(steadyBase)
  assert.ok(alphaSteady > 0.10 && alphaSteady < 0.22, `稳态每天 1 条用户 30d 单条权重应在 0.10..0.22: effAlpha=${alphaSteady}`)

  // (c) 稀疏 2 天历史（W ≈ 2）：快速适应（> 0.50）
  let sparseBase = createInitialTopologyState()
  sparseBase = stepTopologyOnUserTurn(sparseBase, { nowMs: t0, textLength: 20, tzOffsetMinutes: 480 })
  sparseBase = stepTopologyOnUserTurn(sparseBase, { nowMs: t0 + 86_400_000, textLength: 20, tzOffsetMinutes: 480 })
  const alphaSparse = measure30dAlpha(sparseBase)
  assert.ok(alphaSparse > 0.50, `稀疏 2 天历史用户 30d 单条权重应 > 0.50: effAlpha=${alphaSparse}`)
  assert.ok(alphaHeavy < alphaSteady && alphaSteady < alphaSparse, '30d 权重必须严格随 W 增大而单调减小')

  // 旧版无 mass 字段的持久化谐波状态平滑迁移
  const legacyTopo = sanitizeTopologyState({
    harmonic: {
      coeffs: [0.5, 0.2, 0.1, -0.1],
      n: 30,
      firstMs: t0,
      lastMs: t0 + 10 * 86_400_000,
    },
  })
  assert.equal(legacyTopo.harmonic.mass, 11)
  assert.equal(getTopologySignals(legacyTopo).harmonicReady, true)
})

test('P1-6: vector.js 正确区分版本/型号/单字符标签，绝不坍缩为 cos=1.0', () => {
  const pairs = [
    ['v2.3.0', 'v2.4.0'],
    ['GPT-4', 'GPT-5'],
    ['A方案', 'B方案'],
    ['1号', '2号'],
    ['维生素C', '维生素D'],
  ]
  for (const [x, y] of pairs) {
    const sim = cosineSimilarity(hashTextToUnitVector(x), hashTextToUnitVector(y))
    assert.ok(sim < 0.85, `${x} vs ${y} 相似度过高: sim=${sim}`)
  }
  // 跨粒度子段召回（复合词与单根词保持正相关，不再因 ws: 命名空间隔离归零）
  for (const [x, y] of [['GPT', 'GPT-4'], ['v2', 'v2.3.0'], ['memory', 'dsh-doubao-memory']]) {
    const sim = cosineSimilarity(hashTextToUnitVector(x), hashTextToUnitVector(y))
    assert.ok(sim > 0.15, `${x} vs ${y} 跨粒度子段相似度应 > 0.15: sim=${sim}`)
  }
})

test('P2-B & P2-C: 异常未来时间戳 3 次回退自愈 + 极短 1–4 字用户不误触发退缩门', () => {
  const t0 = Date.parse('2026-12-10T10:00:00+08:00')
  let topo = createInitialTopologyState()
  topo = stepTopologyOnUserTurn(topo, { nowMs: t0, textLength: 20, tzOffsetMinutes: 480 })
  // 注入极端未来污染时间戳
  topo = stepTopologyOnUserTurn(topo, { nowMs: 8.64e15, textLength: 20, tzOffsetMinutes: 480 })
  assert.equal(topo.lastUserMs, 8.64e15)

  // 前 2 次回退保持防御不跳变（防 NTP/乱序）
  topo = stepTopologyOnUserTurn(topo, { nowMs: t0 + 60_000, textLength: 20, tzOffsetMinutes: 480 })
  assert.equal(topo.lastUserMs, 8.64e15)
  topo = stepTopologyOnUserTurn(topo, { nowMs: t0 + 120_000, textLength: 20, tzOffsetMinutes: 480 })
  assert.equal(topo.lastUserMs, 8.64e15)

  // 第 3 次连续正常时间戳自愈锚点并继续推进
  topo = stepTopologyOnUserTurn(topo, { nowMs: t0 + 180_000, textLength: 20, tzOffsetMinutes: 480 })
  assert.equal(topo.lastUserMs, t0 + 180_000)
  assert.equal(topo.rollbackStreak, 0)

  // P2-C：常态 1–4 字简短用户从 3 字掉到 1 字不误报退缩
  let terse = createInitialTopologyState()
  for (let i = 0; i < 20; i++) {
    const tu = t0 + i * 120_000
    terse = stepTopologyOnUserTurn(terse, { nowMs: tu, textLength: 2 + (i % 2), tzOffsetMinutes: 480 })
    terse = markTopologyAssistantIdle(terse, tu + 10_000)
  }
  terse = stepTopologyOnUserTurn(terse, { nowMs: t0 + 20 * 120_000, textLength: 1, tzOffsetMinutes: 480 })
  assert.ok(terse.lastWithdrawZ < 1.2, `1–4 字常态用户骤降至 1 字不应误触退缩门: z=${terse.lastWithdrawZ}`)

  // P2-8: 不传 tzOffsetMinutes 时精确边界 8.64e15 亦不得污染 harmonic.mass / coeffs
  let matureH = createInitialTopologyState()
  for (let d = 0; d < 25; d++) {
    matureH = stepTopologyOnUserTurn(matureH, { nowMs: t0 + d * 86_400_000, textLength: 16, tzOffsetMinutes: 480 })
  }
  const hMassBefore = matureH.harmonic.mass
  const hCoeffsBefore = [...matureH.harmonic.coeffs]
  const afterEdgeNoTz = stepTopologyOnUserTurn(matureH, { nowMs: 8.64e15, textLength: 16 })
  assert.equal(afterEdgeNoTz.harmonic.mass, hMassBefore, '精确边界 8.64e15（无 tz）不得重置 harmonic.mass')
  assert.deepEqual(afterEdgeNoTz.harmonic.coeffs, hCoeffsBefore, '精确边界 8.64e15（无 tz）不得篡改谐波系数')
})
