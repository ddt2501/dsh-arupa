/**
 * 无相 · Arupa v2.2（Arupa-Impulse）单元测试与集成验证。
 *
 * 覆盖：
 *   - M1 先天性格热力学先验（四档预设、auto 确定性编译、边界夹紧、空人设回退）
 *   - M2 静默期指数退相干与随机共振（破解静止死锁、高共振 vs 平淡分离、quiet-presence 降级）
 *   - M3 执念势阱四态机（三轨迹收敛、单槽上限、TTL、unanswered>=2、不应期、零 ψ/分数泄漏）
 *   - extract / idle-extract 零额外成本回响搭车（dormant 逐字节不变、active 三态解析、memories:[] 仍触发）
 *   - decide 集成（legacy 零回归、active 替代能量骰子、硬安全闸门保留、obsession-burst 放行）
 *   - gather / llm 文案洁净度（零 ψ、零打分、零“执念”内部术语）
 *   - latent-runtime 持久化与 JitRL 单向隔离
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  LATENT_DIM,
  TEMPERAMENT_BOUNDS,
  TEMPERAMENT_PRESETS,
  deriveTemperamentPrior,
  resolveTemperament,
  createInitialLatentState,
  stepLatentState,
  compileSeedManifold,
  hashTextToUnitVector,
  cosineSimilarity,
  decohereField,
  computeImpulsePotential,
  evaluateSpontaneousIgnition,
  OBSESSION_STATES,
  createDormantObsession,
  sanitizeObsessionState,
  stepObsessionOnTurn,
  applyObsessionEcho,
  shouldPrepareObsession,
  appendObsessionNote,
  markObsessionPrepAttempt,
  consumeObsessionBurst,
} from '../lib/latent/index.js'
import { deriveGenesisTemperament } from '../lib/persona-genesis.js'
import { createLatentRuntime, LATENT_OBSESSION_FILE, LATENT_SHADOW_VIEW } from '../lib/latent-runtime.js'
import { buildExtractPrompt, parseFactsJson, extractFactsFromMessages } from '../lib/memory/extract.js'
import { decide } from '../lib/proactive/decide.js'
import { buildObsessionPrepInstruction } from '../lib/proactive/obsession-prep.js'
import { buildPrompt } from '../lib/proactive/llm.js'

const DAY = 86_400_000
const HOUR = 3_600_000

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

test('M1: temperament presets & auto deterministic derivation', () => {
  const empty = deriveTemperamentPrior({})
  assert.equal(empty.source, 'default')
  assert.equal(empty.presetHint, 'balanced')
  assert.equal(empty.T0, TEMPERAMENT_PRESETS.balanced.T0)
  assert.equal(empty.gamma0, TEMPERAMENT_PRESETS.balanced.gamma0)

  const vividQueen = deriveTemperamentPrior({
    selfDescription: '元气满满又女王范控制欲，主动跳跃爱撒娇',
    coreTraits: ['鲜活', '执着', '偏爱'],
    tone: '直球灵动',
  })
  const calmStoic = deriveTemperamentPrior({
    selfDescription: '冷静克制沉稳理性，保持独立边界不打扰',
    coreTraits: ['简洁', '内敛'],
    tone: '客观淡定',
  })
  assert.equal(vividQueen.source, 'auto')
  assert.equal(calmStoic.source, 'auto')
  assert.ok(vividQueen.T0 > calmStoic.T0, 'vivid T0 must exceed calm T0')
  assert.ok(vividQueen.gamma0 < calmStoic.gamma0, 'vivid gamma0 must be smaller (longer afterglow)')
  assert.ok(vividQueen.T0 >= TEMPERAMENT_BOUNDS.T0[0] && vividQueen.T0 <= TEMPERAMENT_BOUNDS.T0[1])
  assert.ok(vividQueen.gamma0 >= TEMPERAMENT_BOUNDS.gamma0[0] && vividQueen.gamma0 <= TEMPERAMENT_BOUNDS.gamma0[1])
  assert.ok(calmStoic.T0 >= TEMPERAMENT_BOUNDS.T0[0] && calmStoic.T0 <= TEMPERAMENT_BOUNDS.T0[1])
  assert.ok(calmStoic.gamma0 >= TEMPERAMENT_BOUNDS.gamma0[0] && calmStoic.gamma0 <= TEMPERAMENT_BOUNDS.gamma0[1])

  // 确定性一致 & genesis facade 同值
  assert.deepEqual(deriveGenesisTemperament({ selfDescription: '元气活泼', tone: '直球' }), deriveTemperamentPrior({ selfDescription: '元气活泼', tone: '直球' }))

  // 预设覆盖 auto
  const forced = resolveTemperament('calm', { selfDescription: '元气满满女王' })
  assert.equal(forced.source, 'preset')
  assert.equal(forced.mode, 'calm')
  assert.equal(forced.T0, TEMPERAMENT_PRESETS.calm.T0)

  // 非法 mode 回退 auto
  const fallback = resolveTemperament('invalid-mode', { selfDescription: '冷静克制' })
  assert.equal(fallback.mode, 'auto')
  assert.equal(fallback.source, 'auto')
})

test('M2: exponential decoherence resolves stationary lock-in & contextual separation holds', () => {
  const u = hashTextToUnitVector('海边听雨晚安故事陪伴', LATENT_DIM)
  const m = hashTextToUnitVector('日常表格整理与格式检查', LATENT_DIM)

  const d0 = decohereField(u, m, 0, 0.2)
  const d6 = decohereField(u, m, 6, 0.2)
  const d120 = decohereField(u, m, 120, 0.2)
  assert.ok(cosineSimilarity(d0, u) > 0.9999)
  assert.ok(cosineSimilarity(d6, m) > cosineSimilarity(d0, m), 'decoherence must move u toward m over silence')
  assert.ok(cosineSimilarity(d120, m) > cosineSimilarity(d6, m), 'longer silence must move closer to manas anchor')

  // 零向量安全
  const zeroOut = decohereField(new Array(LATENT_DIM).fill(0), m, 5, 0.2)
  assert.ok(cosineSimilarity(zeroOut, m) > 0.9999)

  // 高共振 vs 平淡窗口显著分离
  const seedDocs = [
    { relPath: '03-RELATIONSHIP/bond.md', title: '约定', assertions: ['记得海边听雨的约定', '一起聊晚安和热茶'] },
  ]
  const manifold = compileSeedManifold(seedDocs)
  const candidates = [
    { id: 'c1', seed: '记得海边听雨的约定', detail: '一起聊晚安和热茶', saidTimes: 0 },
  ]
  const t0 = Date.parse('2026-12-01T10:00:00Z')
  let sHigh = createInitialLatentState({ field: manifold.priorField, updatedAt: t0 })
  sHigh = stepLatentState(sHigh, { text: '想起我们约定海边听雨，有点想你陪我聊聊晚安热茶', now: t0 + 1800_000 }, { seedManifold: manifold }).state
  sHigh = { ...sHigh, manasField: m }

  let sLow = createInitialLatentState({ field: hashTextToUnitVector('fix lint parser return null', LATENT_DIM), updatedAt: t0 })
  sLow = { ...sLow, manasField: sLow.field, posture: [-0.3, -0.45, -0.4, -0.3, -0.2, -0.4] }

  const pHigh = computeImpulsePotential(sHigh, candidates, { temperamentMode: 'balanced', nowMs: t0 + 2 * HOUR, lastInteractionMs: t0 + 1800_000 })
  const pLow = computeImpulsePotential(sLow, candidates, { temperamentMode: 'balanced', nowMs: t0 + 18 * HOUR, lastInteractionMs: t0 + 1800_000 })
  assert.ok(pHigh.basePotential - pLow.basePotential > 0.35, `expected sharp separation, got ${pHigh.basePotential} vs ${pLow.basePotential}`)

  // 无候选线索时安全降级 quiet-presence，绝不返回虚构候选
  const rng = mulberry32(7)
  const noCue = evaluateSpontaneousIgnition(sHigh, [], { temperamentMode: 'vivid', nowMs: t0 + 2 * HOUR, lastInteractionMs: t0 + 1800_000, rng })
  assert.equal(noCue.cueMode, 'quiet-presence')
  assert.equal(noCue.bestCandidate, null)
})

test('M3: obsession 3-trajectory convergence & hard guardrails', () => {
  const t0 = Date.parse('2026-12-01T10:00:00Z')
  const cue = '海边听雨的约定'

  // 轨迹 A：求而不得 → incubating → preparing → burst → 销毁 + 7 天不应期
  let obs = createDormantObsession({ nowMs: t0 })
  const spawned = stepObsessionOnTurn(obs, { tensionSignal: 0.6, anchorCue: cue, nowMs: t0 })
  assert.equal(spawned.transition, 'spawned')
  obs = spawned.obsession
  assert.equal(obs.state, OBSESSION_STATES.INCUBATING)

  // 单槽保护：活跃期间再收到高张力信号不会多生第二个槽
  const stillSingle = stepObsessionOnTurn(obs, { tensionSignal: 0.9, anchorCue: '另一个新话题', nowMs: t0 + HOUR })
  assert.equal(stillSingle.obsession.anchorCue, cue)

  obs = applyObsessionEcho(obs, 'ignored', { nowMs: t0 + 2 * HOUR }).obsession
  obs = applyObsessionEcho(obs, 'ignored', { nowMs: t0 + 4 * HOUR }).obsession
  assert.equal(obs.state, OBSESSION_STATES.PREPARING)
  assert.equal(shouldPrepareObsession(obs, { nowMs: t0 + 5 * HOUR }).shouldPrepare, true)

  const noted = appendObsessionNote(obs, { text: '晚间海边气温约18度适合带薄外套', source: 'prep:clue', nowMs: t0 + 5 * HOUR })
  assert.equal(noted.appended, true)
  obs = noted.obsession
  // 冷却期内不再重复筹备
  assert.equal(shouldPrepareObsession(obs, { nowMs: t0 + 6 * HOUR }).reason, 'prep-cooldown')

  obs = applyObsessionEcho(obs, 'ignored', { nowMs: t0 + 8 * HOUR }).obsession
  obs = applyObsessionEcho(obs, 'ignored', { nowMs: t0 + 10 * HOUR }).obsession
  assert.equal(obs.state, OBSESSION_STATES.BURST)

  const burst = consumeObsessionBurst(obs, { nowMs: t0 + 11 * HOUR })
  assert.equal(burst.consumed, true)
  // 对外 payload 严禁携带 ψ、state、score 等内部字段
  assert.deepEqual(Object.keys(burst.payload).sort(), ['anchorCue', 'notes'])
  assert.equal(burst.payload.anchorCue, cue)
  assert.equal(burst.payload.notes.length, 1)
  assert.equal(burst.obsession.state, OBSESSION_STATES.DORMANT)

  // 不应期拦截重生成
  const blocked = stepObsessionOnTurn(burst.obsession, { tensionSignal: 0.95, anchorCue: cue, nowMs: t0 + 2 * DAY })
  assert.equal(blocked.transition, 'refractory')
  assert.equal(blocked.obsession.state, OBSESSION_STATES.DORMANT)

  // 轨迹 B：持续正向满足 → 自消亡（0 爆发）
  let obsB = stepObsessionOnTurn(createDormantObsession({ nowMs: t0 }), { tensionSignal: 0.6, anchorCue: cue, nowMs: t0 }).obsession
  obsB = applyObsessionEcho(obsB, 'fulfilled', { nowMs: t0 + HOUR }).obsession
  assert.equal(obsB.state, OBSESSION_STATES.DORMANT)

  // 轨迹 C1：显式拒斥 → 消亡
  let obsC1 = stepObsessionOnTurn(createDormantObsession({ nowMs: t0 }), { tensionSignal: 0.6, anchorCue: cue, nowMs: t0 }).obsession
  obsC1 = applyObsessionEcho(obsC1, 'deflected', { nowMs: t0 + HOUR }).obsession
  assert.equal(obsC1.state, OBSESSION_STATES.DORMANT)

  // 轨迹 C2：unanswered >= 2 → 强制衰减且不因 ignored 抬升
  let obsC2 = stepObsessionOnTurn(createDormantObsession({ nowMs: t0 }), { tensionSignal: 0.6, anchorCue: cue, nowMs: t0 }).obsession
  const psiBefore = obsC2.psi
  obsC2 = applyObsessionEcho(obsC2, 'ignored', { unansweredCount: 2, nowMs: t0 + HOUR }).obsession
  assert.ok(obsC2.psi < psiBefore)

  // 轨迹 C3：TTL 到期 → 强制消亡
  let obsC3 = stepObsessionOnTurn(createDormantObsession({ nowMs: t0 }), { tensionSignal: 0.6, anchorCue: cue, nowMs: t0 }).obsession
  const expired = stepObsessionOnTurn(obsC3, { tensionSignal: 0.9, anchorCue: cue, nowMs: t0 + 11 * DAY })
  assert.equal(expired.transition, 'dissolved-ttl')
  assert.equal(expired.obsession.state, OBSESSION_STATES.DORMANT)

  // sanitize 脏数据防护
  const clean = sanitizeObsessionState({ state: 'burst', psi: 9, anchorCue: '<script>test\nline</script>', notes: [{ text: 'ok' }], prepCount: 99 })
  assert.equal(clean.psi, 1)
  assert.ok(!clean.anchorCue.includes('<') && !clean.anchorCue.includes('\n'))
  assert.ok(clean.prepCount <= 2)
})

test('extract / idle-extract piggyback: byte-identical when dormant, parses 3-state when active', async () => {
  const basePrompt = buildExtractPrompt('[用户] 今天买了咖啡', { today: '2026-12-20' })
  const emptyCuePrompt = buildExtractPrompt('[用户] 今天买了咖啡', { today: '2026-12-20', obsessionCue: '' })
  assert.equal(emptyCuePrompt, basePrompt, 'empty obsessionCue must keep prompt byte-identical')

  // 默认不附加 cueEcho 属性，兼容既有 assert.deepEqual({ memories, rejected })
  const plainParsed = parseFactsJson('{"memories":[],"cueEcho":"fulfilled"}', { sourceRef: 'test', sourceText: 'x' })
  assert.deepEqual(Object.keys(plainParsed).sort(), ['memories', 'rejected'])

  // 活跃态提示词包含客观线索但不含 ψ / 打分 / 执念 / obsession 字眼
  const activePrompt = buildExtractPrompt('[用户] 好啊周末去看海', { today: '2026-12-20', obsessionCue: '海边听雨的约定' })
  assert.ok(activePrompt.includes('cueEcho'))
  assert.ok(activePrompt.includes('海边听雨的约定'))
  assert.ok(!/psi|ψ|执念|obsession|情绪分|好感度/i.test(activePrompt))

  // 纯标点线索不触发提示词追加也不启用解析
  const punctPrompt = buildExtractPrompt('[用户] 今天买了咖啡', { today: '2026-12-20', obsessionCue: '[]「」' })
  assert.equal(punctPrompt, basePrompt)

  // memories:[] 时仍正确提取 cueEcho
  const res = await extractFactsFromMessages(
    [{ role: 'user', text: '好啊周末去看海' }],
    async () => '{"memories":[],"cueEcho":"fulfilled"}',
    { sourceRef: 'session/1', obsessionCue: '海边听雨的约定' },
  )
  assert.equal(res.memories.length, 0)
  assert.equal(res.cueEcho, 'fulfilled')
})

test('decide integration: legacy unchanged, active replaces energy dice & preserves hard gates', () => {
  const now = new Date(2026, 11, 20, 15, 0, 0)
  const cfg = {
    quietHours: { start: '23:00', end: '08:00' },
    minGapMs: 90 * 60_000,
    maxUnanswered: 2,
    energyRange: { min: 0.15, max: 0.85 },
  }
  const baseState = {
    energy: 0.10, // 旧逻辑必然 low-energy
    energyDate: '2026-12-20',
    todayCount: 0,
    unansweredCount: 0,
    paused: false,
    lastProactiveAt: null,
    lastUserMessageAt: new Date(now.getTime() - 4 * HOUR).toISOString(),
    nextEligibleAt: new Date(now.getTime() - 60_000).toISOString(),
    recentProactive: [],
  }

  // Legacy 仍因 energy < 0.25 拒绝
  const leg = decide({ ...baseState }, cfg, now, true, { theme: { seed: { id: 's1', axis: 'relation' }, state: { saidTimes: 0 } } })
  assert.equal(leg.shouldSpeak, false)
  assert.equal(leg.reason, 'low-energy')

  // Active 未点火时拒绝
  const actOff = decide({ ...baseState }, cfg, now, true, {
    impulseEngine: 'active',
    impulse: { ignited: false, cueMode: 'quiet-presence' },
    theme: null,
  })
  assert.equal(actOff.shouldSpeak, false)
  assert.equal(actOff.reason, 'impulse-below-threshold')

  // Active 点火后绕过低能量骰子并放行
  const actOn = decide({ ...baseState }, cfg, now, true, {
    impulseEngine: 'active',
    impulse: { ignited: true, cueMode: 'spontaneous-clue' },
    theme: { seed: { id: 's1', axis: 'relation' }, state: { saidTimes: 0 } },
  })
  assert.equal(actOn.shouldSpeak, true)
  assert.equal(actOn.motive, 'spontaneous')

  // 硬安全闸门仍生效：免打扰时段拦截 obsession-burst
  const quietNow = new Date(2026, 11, 20, 23, 30, 0)
  const quietBlocked = decide({ ...baseState }, cfg, quietNow, true, {
    impulseEngine: 'active',
    obsessionBurst: true,
    theme: null,
  })
  assert.equal(quietBlocked.shouldSpeak, false)
  assert.equal(quietBlocked.reason, 'quiet-hours')

  // 硬安全闸门仍生效：pausedByConfig 拦截 obsession-burst
  const pausedBlocked = decide({ ...baseState }, cfg, now, true, {
    impulseEngine: 'active',
    obsessionBurst: true,
    pausedByConfig: true,
    theme: null,
  })
  assert.equal(pausedBlocked.shouldSpeak, false)
  assert.equal(pausedBlocked.reason, 'paused')

  // 硬安全闸门通过时 obsession-burst 放行
  const burstOk = decide({ ...baseState }, cfg, now, true, {
    impulseEngine: 'active',
    obsessionBurst: true,
    theme: null,
  })
  assert.equal(burstOk.shouldSpeak, true)
  assert.equal(burstOk.motive, 'obsession-burst')
})

test('prompt & prep instruction purity: zero psi, zero scores, zero internal obsession labels', () => {
  const prep = buildObsessionPrepInstruction({ anchorCue: '海边听雨的约定', guidance: '保持轻松自然' })
  assert.ok(prep.includes('海边听雨的约定'))
  assert.ok(prep.includes('prep:clue'))
  assert.ok(!/psi|ψ|执念|obsession|theta|得分|分数/i.test(prep))

  const prompt = buildPrompt(
    { recentProactive: [] },
    { motive: 'obsession-burst' },
    new Date(2026, 11, 20, 15, 0, 0),
    null,
    { brief: '线索：海边听雨的约定\n- 晚间海边18度', guidance: '自然' },
  )
  assert.ok(!/psi|ψ|执念|obsession|theta/i.test(prompt))
})

test('latent-runtime persistence, score-free shadow view & JitRL one-way isolation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arupa-v22-rt-'))
  try {
    const stateDir = join(dir, 'state')
    const vaultDir = join(dir, 'vault')
    const rt = createLatentRuntime({
      stateDir,
      vaultDir,
      getMode: () => 'active',
      getPersona: () => ({ selfDescription: '元气活泼又克制', tone: '直球' }),
      getTemperamentMode: () => 'auto',
      isObsessionEnabled: () => true,
      getObsessionConfig: () => ({ ttlDays: 10, refractoryDays: 7 }),
    })

    const temp = rt.getTemperament()
    assert.equal(temp.mode, 'auto')
    assert.ok(temp.T0 >= 0.10 && temp.T0 <= 0.35)

    // 直接写入一个合法活跃执念验证持久化与重启加载
    mkdirSync(stateDir, { recursive: true })
    const obsPath = join(stateDir, LATENT_OBSESSION_FILE)
    const now = Date.now()
    writeFileSync(obsPath, JSON.stringify({
      version: 1,
      state: 'preparing',
      psi: 0.6,
      dim: LATENT_DIM,
      vObs: null,
      anchorCue: '海边听雨的约定',
      notes: [],
      prepCount: 0,
      lastPrepAt: null,
      createdAt: now - HOUR,
      updatedAt: now - HOUR,
      expiresAt: now + 9 * DAY,
      refractoryUntil: null,
    }), 'utf8')

    const rt2 = createLatentRuntime({
      stateDir,
      vaultDir,
      getMode: () => 'active',
      isObsessionEnabled: () => true,
      getTemperamentMode: () => 'vivid',
    })
    assert.equal(rt2.getObsession().state, 'preparing')
    assert.equal(rt2.getActiveObsessionCue(), '海边听雨的约定')
    assert.equal(rt2.shouldPrepareObsession({ nowMs: now }).shouldPrepare, true)

    // shadow view 不泄漏 ψ 或数值分数
    rt2.writeShadowView(now)
    const shadow = JSON.parse(readFileSync(join(stateDir, 'views', LATENT_SHADOW_VIEW), 'utf8'))
    assert.equal(shadow.obsessionState, 'preparing')
    assert.equal(shadow.temperament.mode, 'vivid')
    assert.ok(!('psi' in shadow))

    // 确认 runtime 没有向 JitRL 暴露任何反向写回接口
    const summary = rt2.getJitrlSummary()
    assert.equal(typeof summary, 'string')
    assert.ok(!summary.includes('preparing') && !summary.includes('0.6'))

    // 满足回响导致自消亡并原子更新磁盘
    const echoRes = rt2.applyObsessionEcho('fulfilled', { nowMs: now + HOUR })
    assert.ok(echoRes.changed)
    const diskAfter = JSON.parse(readFileSync(obsPath, 'utf8'))
    assert.ok(diskAfter.psi < 0.6)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('L3 audit regressions: prep attempt cooldown, burst TTL, stale cue, null safety & negated taboos', () => {
  const t0 = Date.parse('2026-12-01T10:00:00Z')

  // P1-1: markObsessionPrepAttempt 立即触发冷却与计数上限（防失败/拒收无限重派）
  let obs = stepObsessionOnTurn(createDormantObsession({ nowMs: t0 }), { tensionSignal: 0.6, anchorCue: '海边约定', nowMs: t0 }).obsession
  obs = applyObsessionEcho(obs, 'ignored', { nowMs: t0 + HOUR }).obsession
  obs = applyObsessionEcho(obs, 'ignored', { nowMs: t0 + 2 * HOUR }).obsession
  assert.equal(obs.state, OBSESSION_STATES.PREPARING)
  assert.equal(shouldPrepareObsession(obs, { nowMs: t0 + 3 * HOUR }).shouldPrepare, true)
  const att1 = markObsessionPrepAttempt(obs, { nowMs: t0 + 3 * HOUR })
  assert.equal(att1.marked, true)
  obs = att1.obsession
  assert.equal(shouldPrepareObsession(obs, { nowMs: t0 + 4 * HOUR }).reason, 'prep-cooldown')
  // unanswered >= 2 时禁止筹备
  assert.equal(shouldPrepareObsession(obs, { nowMs: t0 + 40 * HOUR, unansweredCount: 2 }).reason, 'unanswered-cap')
  // 第二次尝试后达到 maxPrepCount，后续即使过冷却也不再筹备
  obs = markObsessionPrepAttempt(obs, { nowMs: t0 + 40 * HOUR }).obsession
  assert.equal(shouldPrepareObsession(obs, { nowMs: t0 + 100 * HOUR }).reason, 'max-prep-reached')

  // P1-2: burst 状态超 TTL 到期后绝不触发爆发，也绝不加不应期
  obs = applyObsessionEcho(obs, 'ignored', { nowMs: t0 + 41 * HOUR }).obsession
  obs = applyObsessionEcho(obs, 'ignored', { nowMs: t0 + 42 * HOUR }).obsession
  assert.equal(obs.state, OBSESSION_STATES.BURST)
  const expBurst = consumeObsessionBurst(obs, { nowMs: t0 + 12 * DAY })
  assert.equal(expBurst.consumed, false)
  assert.equal(expBurst.expired, true)
  assert.equal(expBurst.obsession.state, OBSESSION_STATES.DORMANT)
  assert.equal(expBurst.obsession.refractoryUntil, null)

  // P1-5: decide 忽略未显式传入 opts.impulseEngine 的 cfg.impulseEngine（防死锁）
  const now = new Date(2026, 11, 20, 15, 0, 0)
  const legacyRes = decide(
    { energy: 0.6, energyDate: '2026-12-20', todayCount: 0, unansweredCount: 0, paused: false, lastUserMessageAt: new Date(now.getTime() - 4 * HOUR).toISOString(), nextEligibleAt: new Date(now.getTime() - 60_000).toISOString(), recentProactive: [] },
    { impulseEngine: 'active', quietHours: { start: '23:00', end: '08:00' }, minGapMs: 90 * 60_000, maxUnanswered: 2 },
    now,
    true,
    { theme: { seed: { id: 's1', axis: 'relation' }, state: { saidTimes: 0 } } },
  )
  assert.equal(legacyRes.shouldSpeak, true)

  // P2-4: null 不得被 Number(null) 强转为 0
  const nullFallback = stepObsessionOnTurn(createDormantObsession({ nowMs: t0 }), { tensionSignal: null, anchorCue: '海边约定', nowMs: t0 })
  assert.equal(nullFallback.transition, 'none')
  const nullTemp = computeImpulsePotential(createInitialLatentState({ updatedAt: t0 }), [], { config: { thetaImpulse: null }, temperament: { T0: null, gamma0: null } })
  assert.equal(nullTemp.thetaImpulse, 0.5)

  // P2-7: expectedCue 不匹配时忽略异步过期 echo
  const staleObs = stepObsessionOnTurn(createDormantObsession({ nowMs: t0 }), { tensionSignal: 0.6, anchorCue: '海边约定', nowMs: t0 }).obsession
  const staleRes = applyObsessionEcho(staleObs, 'fulfilled', { expectedCue: '完全不同的旧线索', nowMs: t0 + HOUR })
  assert.equal(staleRes.transition, 'stale-cue')
  assert.equal(staleRes.changed, false)

  // P2-9: 否定禁忌「不粘人 / taboos: 粘人」不应反向拉高 vivid/lingering
  const tabooCalm = deriveTemperamentPrior({
    selfDescription: '不粘人，理性克制',
    coreTraits: ['独立'],
    taboos: ['粘人', '撒娇', '控制欲'],
  })
  const plainVivid = deriveTemperamentPrior({
    selfDescription: '粘人爱撒娇，控制欲强',
    coreTraits: ['元气'],
  })
  assert.ok(tabooCalm.T0 < plainVivid.T0)
  assert.ok(tabooCalm.gamma0 > plainVivid.gamma0)

  // P2-10b: sanitize 夹紧被篡改的 expiresAt 到 createdAt + ttlDays
  const tampered = sanitizeObsessionState({
    state: 'incubating',
    psi: 0.35,
    anchorCue: '海边约定',
    createdAt: t0,
    expiresAt: t0 + 999 * DAY,
  })
  assert.equal(tampered.expiresAt, t0 + 10 * DAY)
})

test('getObsessionView & spoiler-sealed UI button: zero psi, redacted, hidden until clicked, zero new hooks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'arupa-v22-peek-'))
  const prevWindow = globalThis.window
  try {
    const stateDir = join(dir, 'state')
    const vaultDir = join(dir, 'vault')
    const osHome = join(dir, 'home')
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(join(stateDir, 'views'), { recursive: true })
    mkdirSync(join(osHome, '.dsh-arupa'), { recursive: true })

    const now = Date.now()
    writeFileSync(join(stateDir, LATENT_OBSESSION_FILE), JSON.stringify({
      version: 1,
      state: 'preparing',
      psi: 0.63,
      dim: LATENT_DIM,
      vObs: null,
      anchorCue: '海边听雨的约定 token sk-secret123456',
      notes: [{ text: '查到海边晚风18度 C:\\Users\\Alice\\note.md', source: 'prep:clue', at: now - HOUR }],
      prepCount: 1,
      lastPrepAt: now - HOUR,
      lastPrepAttemptAt: now - HOUR,
      createdAt: now - 2 * HOUR,
      updatedAt: now - HOUR,
      expiresAt: now + 9 * DAY,
      refractoryUntil: null,
    }), 'utf8')

    const rt = createLatentRuntime({
      stateDir,
      vaultDir,
      getMode: () => 'active',
      isObsessionEnabled: () => true,
    })
    const view = rt.getObsessionView({ nowMs: now })
    assert.equal(view.enabled, true)
    assert.equal(view.state, 'preparing')
    assert.equal(view.phaseLabel, '暗中筹备')
    assert.ok(!('psi' in view) && !('vObs' in view))
    assert.ok(!view.anchorCue.includes('secret123456'))
    assert.ok(!view.notes[0].text.includes('Alice'))
    assert.ok(view.createdDate && view.expiresDate)

    // UI FakeReact 验证：默认封印态不渲染 anchorCue/notes，点击揭封后展示脱敏线索且零 psi/分数，再点重新封印
    const presenceFile = join(stateDir, 'views', 'presence.json')
    writeFileSync(presenceFile, JSON.stringify({
      generatedAt: new Date(now).toISOString(),
      assistantName: '奈奈',
      userName: '牢大',
      cycles: [],
      latent: {
        mode: 'active',
        settledness: 'settled',
        dwellingText: '平静',
        visual: { posture: [0, 0, 0, 0, 0, 0], dispersion: [0.3, 0.3, 0.3, 0.3, 0.3, 0.3], spectrum: [0.2, 0.3] },
      },
      obsessionPeek: view,
    }), 'utf8')
    writeFileSync(join(osHome, '.dsh-arupa', 'views.json'), JSON.stringify({
      version: 2,
      entries: { test: { views: { presence: presenceFile } } },
    }), 'utf8')

    const states = []
    let hookIdx = 0
    const FakeReact = {
      createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() }),
      useState: (init) => {
        const i = hookIdx++
        if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
        return [states[i], (val) => { states[i] = typeof val === 'function' ? val(states[i]) : val }]
      },
      useEffect: (fn) => { try { fn() } catch {} },
      useRef: (init) => {
        const i = hookIdx++
        if (!(i in states)) states[i] = { current: init }
        return states[i]
      },
      useMemo: (fn) => fn(),
      useCallback: (fn) => fn,
      Fragment: Symbol('Fragment'),
    }
    let factory = null
    globalThis.window = { __ModuleLoader__: { load: (def) => { factory = def.factory } } }
    await import(`../lib/client.js?obsPeek=${Date.now()}`)
    const mod = factory((name) => {
      if (name === 'react') return FakeReact
      throw new Error(`unexpected require: ${name}`)
    })
    const captured = {}
    const fakeForm = {
      getSnapshot: () => ({ status: 'ready', revision: 1, writable: true, value: { persona: { assistantName: '奈奈' }, latent: { mode: 'active' }, proactive: { impulseEngine: 'active', obsession: { enabled: true } } } }),
      subscribe: () => () => {},
      mutate: async () => true,
    }
    const clientCtx = {
      remote: {
        $host: { home: osHome, isLoopback: true },
        session: { list: async () => ({ value: [{ id: 's1' }] }), modelCatalog: async () => ({ value: { groups: [] } }) },
        workspaceFiles: {
          read: async (_sid, abs) => ({ value: { text: readFileSync(abs, 'utf8') } }),
        },
      },
      configForms: { get: () => fakeForm },
      slots: { inject: (_n, cb) => cb(), register: (opts, Comp) => { captured[opts.name] = Comp; return () => {} } },
    }
    mod.apply(clientCtx)
    const Entry = captured['plugins.bundle.config']
    const el = Entry({ view: 'page', form: fakeForm, ctx: clientCtx })

    const collect = (node, buttons, texts) => {
      if (typeof node === 'string') { texts.push(node); return }
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) { node.forEach((c) => collect(c, buttons, texts)); return }
      if (typeof node.type === 'function') { collect(node.type({ ...(node.props ?? {}), children: node.children }), buttons, texts); return }
      if (node.type === 'button') buttons.push(node)
      if (Array.isArray(node.children)) node.children.forEach((c) => collect(c, buttons, texts))
    }

    hookIdx = 0
    el.type(el.props)
    await new Promise((r) => setTimeout(r, 30))

    // 1) 默认封印态：按钮存在且提示可能剧透，DOM 不含线索原文
    hookIdx = 0
    let buttons = []
    let texts = []
    collect(el.type(el.props), buttons, texts)
    const totalHooksSealed = hookIdx
    const peekBtn = buttons.find((b) => JSON.stringify(b.children ?? '').includes('查看 Agent 当前起念'))
    assert.ok(peekBtn, '默认应渲染起念封印按钮')
    assert.ok(!texts.join('\n').includes('海边听雨的约定'), '未揭封前 DOM 不得泄漏当前执念线索')
    assert.ok(!texts.join('\n').includes('查到海边晚风18度'), '未揭封前 DOM 不得泄漏筹备笔记')

    // 2) 点击揭封：展示定性阶段、脱敏线索与笔记，零 psi/打分，Hook 数恒等
    peekBtn.props.onClick()
    hookIdx = 0
    buttons = []
    texts = []
    collect(el.type(el.props), buttons, texts)
    assert.equal(hookIdx, totalHooksSealed, '揭封后 Hook 数量必须严格恒等')
    const joinedOpen = texts.join('\n')
    assert.ok(joinedOpen.includes('暗中筹备'))
    assert.ok(joinedOpen.includes('海边听雨的约定'))
    assert.ok(joinedOpen.includes('查到海边晚风18度'))
    assert.ok(!joinedOpen.includes('secret123456') && !joinedOpen.includes('Alice'))
    assert.ok(!/psi|ψ|0\.63/i.test(joinedOpen))

    // 3) 再次点击重新封印
    const closeBtn = buttons.find((b) => JSON.stringify(b.children ?? '').includes('收起 Agent 当前起念'))
    assert.ok(closeBtn, '揭封后按钮文案应切换为收起 Agent 当前起念')
    closeBtn.props.onClick()
    hookIdx = 0
    buttons = []
    texts = []
    collect(el.type(el.props), buttons, texts)
    assert.equal(hookIdx, totalHooksSealed)
    assert.ok(!texts.join('\n').includes('海边听雨的约定'))
  } finally {
    if (prevWindow === undefined) delete globalThis.window
    else globalThis.window = prevWindow
    rmSync(dir, { recursive: true, force: true })
  }
})
