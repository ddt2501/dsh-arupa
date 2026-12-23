/**
 * V3.0-A2a 回归与不变量测试套件：
 *   1. 单一规范 decohereField + lib/latent 零 node:* / 零循环依赖（impulse <-> manifold）；
 *   2. P0 时间增益解耦与 Predict-Update SSM（dt=0 非零吸收、dt=240h 无增益放大）；
 *   3. 连发拆泡不变性 charNormCap（1×240 字 vs 5×48 字连发，90s 后重置）；
 *   4. 无 Vault 冷启动 warmup30 质心锚点（第 30 轮冻结无损 warmupAnchorField、体积 < 48KB、Lyapunov ≤ 60.5°）；
 *   5. codeDensity v2 语法上下文精度与召回（裸英文散文 0 误报、中文闲聊 0 误报、真代码 > 0.30）；
 *   6. 双势阱对称退缩节流与语义重标定（同日 20 次只施 1 次、深聊轻退缩减半、持续退缩可逆）；
 *   7. Q→A 自言种子混合键、可选 posture 兼容、Rank-8 禁忌避让与 Runtime 持久化往返；
 *   8. Hyb50（BM25 + Term-RI）与归一化日期标签 [YYYY-MM-DD] + 读写分离守恒；
 *   9. 观测者透镜认识论/偶然双不确定性与体积上限；
 *  10. 自包含零原文行为事件日志（紧凑无损向量、checkpoint、全向量忠实重放、gamma 统一与单调时钟）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'

import * as vecMod from '../lib/latent/vector.js'
import * as impMod from '../lib/latent/impulse.js'
import {
  LATENT_DIM,
  DEFAULT_ALPHA_M_OBS,
  DEFAULT_WARMUP_TURNS,
  bytesToBase64,
  base64ToBytes,
  encodeCompactUnitVector,
  decodeCompactUnitVector,
  quantizeField1Bit,
  cosineSimilarity,
  isZeroVector,
  hashTextToUnitVector,
  createInitialLatentState,
  stepLatentState,
  stepTopologyOnUserTurn,
  computeCodeDensity,
  hasStrongCodeShape,
  createInitialDoubleWellState,
  stepDoubleWell,
  createInitialMetricState,
  sanitizeMetricState,
  createSelfUtteranceSeed,
  selectSelfUtteranceSeeds,
  formatSelfUtteranceSuffix,
  formatIsoDateTag,
  computeBm25Scores,
  compileTermRiBridge,
  scoreHybridBm25TermRi,
  LatentMemoryRetriever,
  projectLatentSnapshot,
  renderLatentSnapshotMarkdown,
  createLatentEvent,
  createLatentLifecycleEvent,
  createLatentCheckpoint,
  serializeLatentEvent,
  parseLatentEventLine,
  replayLatentEvents,
} from '../lib/latent/index.js'
import {
  createLatentRuntime,
  mountLatentRuntime,
  LATENT_EVENTS_FILE,
  LATENT_SELF_UTTERANCES_FILE,
} from '../lib/latent-runtime.js'

const LATENT_DIR = fileURLToPath(new URL('../lib/latent', import.meta.url))
const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const T0 = Date.parse('2026-10-01T10:00:00Z')

const angRad = (a, b) => Math.acos(Math.min(1, Math.max(-1, cosineSimilarity(a, b))))
const cleanup = (dir) => {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 }) } catch { /* ignore */ }
}

test('A2a.1: decohereField 唯一规范实现、Base64 严格校验与 lib/latent 零环零 node:*', () => {
  assert.equal(impMod.decohereField, vecMod.decohereField, 'impulse.js 必须直接复用并重导出 vector.decohereField')

  const manifoldSrc = readFileSync(join(LATENT_DIR, 'manifold.js'), 'utf8')
  const impulseSrc = readFileSync(join(LATENT_DIR, 'impulse.js'), 'utf8')
  assert.ok(!/from\s+['"]\.\/impulse\.js['"]/.test(manifoldSrc), 'manifold.js 不得反向依赖 impulse.js')
  assert.ok(/from\s+['"]\.\/manifold\.js['"]/.test(impulseSrc), 'impulse.js 仍可单向依赖 manifold.js')

  for (const name of readdirSync(LATENT_DIR)) {
    if (!name.endsWith('.js')) continue
    const src = readFileSync(join(LATENT_DIR, name), 'utf8')
    assert.ok(!/from\s+['"]node:/.test(src), `${name} 不得依赖 node:*`)
    assert.ok(!/from\s+['"][^.]/.test(src), `${name} 不得依赖第三方包`)
  }

  // RFC 4648 base64 严格往返与非法输入拒收
  const sample = new Uint8Array([0, 1, 2, 127, 128, 254, 255])
  const b64 = bytesToBase64(sample)
  assert.deepEqual(Array.from(base64ToBytes(b64)), Array.from(sample))
  assert.equal(base64ToBytes('abc'), null, '非 4 倍数长度必须拒收')
  assert.equal(base64ToBytes('$$$='), null, '非法字符必须拒收')
  assert.equal(base64ToBytes('AB=='), null, '非零尾随填充位必须拒收')
  assert.equal(base64ToBytes('===='), null)
  assert.equal(base64ToBytes('A==='), null)
  assert.equal(base64ToBytes('AB=C'), null)
  assert.equal(base64ToBytes('AB==AAAA'), null)
  assert.equal(base64ToBytes('AAB='), null)
  // Antipodal slerpUnit(f, -f, 0.5) must stay unit norm (never collapse to zero)
  const fUnit = hashTextToUnitVector('反极点测试向量', LATENT_DIM)
  const negF = fUnit.map((x) => -x)
  const mid = vecMod.slerpUnit(fUnit, negF, 0.5, LATENT_DIM)
  assert.ok(!isZeroVector(mid) && Math.abs(vecMod.vectorNorm(mid) - 1) < 1e-6)

  // Compact lossless unit-vector codec: sparse (Int16) & dense (Int8) roundtrip + tamper rejection
  const sparseEnc = encodeCompactUnitVector(fUnit, LATENT_DIM)
  const sparseDec = decodeCompactUnitVector(sparseEnc, LATENT_DIM)
  assert.ok(sparseDec && cosineSimilarity(fUnit, sparseDec) >= 0.999999, '稀疏编码重建 cos 必须 >= 0.999999')
  const denseVec = vecMod.normalizeVector(Array.from({ length: LATENT_DIM }, (_, i) => Math.sin(i * 0.37) + 0.1), LATENT_DIM)
  const denseEnc = encodeCompactUnitVector(denseVec, LATENT_DIM)
  const denseDec = decodeCompactUnitVector(denseEnc, LATENT_DIM)
  assert.ok(denseDec && cosineSimilarity(denseVec, denseDec) >= 0.9999, '稠密编码重建 cos 必须 >= 0.9999')
  assert.equal(decodeCompactUnitVector('bad!', LATENT_DIM), null)
  assert.equal(decodeCompactUnitVector(bytesToBase64(new Uint8Array([0x99, 0x01, 0x02])), LATENT_DIM), null)
})

test('A2a.2: P0 Predict-Update 时间增益解耦（dt=0 非零吸收，dt=240h 无增益放大）', () => {
  let st = createInitialLatentState({ updatedAt: T0 })
  for (let i = 0; i < 6; i++) {
    st = stepLatentState(st, { text: '周末在西湖边散步喝桂花乌龙茶聊胶片摄影故事', now: T0 + i * 120_000 }).state
  }

  // dt = 0 连续输入：中态 m_t 不再冻结饥饿
  const sameTs = Date.parse(st.updatedAt)
  const r0 = stepLatentState(st, {
    text: '突然想到一个新方向：我们把数据库索引和并发队列重新设计一下，顺便把边界测试用例全部补齐。',
    now: sameTs,
  })
  const dM0 = 1 - cosineSimilarity(st.manasField, r0.state.manasField)
  const ang0 = angRad(st.manasField, r0.state.manasField)
  assert.ok(dM0 > 1e-6 && ang0 > 1e-3, `dt=0 时中态必须产生非零吸收更新，实得 1-cos=${dM0}, ang=${ang0}`)

  // dt = 240h 长沉默后单句重逢：相对 Predict 后的中态角位移必须与 dt=0 同量级有界
  const mPred240 = vecMod.decohereField(st.manasField, st.slowField, 240, 1.0, LATENT_DIM, 120)
  const r240 = stepLatentState(st, {
    text: '突然想到一个新方向：我们把数据库索引和并发队列重新设计一下，顺便把边界测试用例全部补齐。',
    now: sameTs + 240 * HOUR_MS,
  })
  const angFromPred240 = angRad(mPred240, r240.state.manasField)
  const angFromPrev0 = angRad(st.manasField, r0.state.manasField)
  assert.ok(angFromPred240 <= 0.15, `240h 重逢单步观察角位移必须有界，实得 ${angFromPred240.toFixed(4)} rad`)
  assert.ok(angFromPred240 <= Math.max(0.08, angFromPrev0 * 2.5), `240h 观察增益不得放大 (${angFromPred240.toFixed(4)} vs ${angFromPrev0.toFixed(4)})`)

  // P2-3 regression: monotonic updatedAt on clock rollback in stepLatentState
  const rolled = stepLatentState(st, { text: '时钟回退测试消息', now: sameTs - 3600_000 })
  assert.equal(rolled.state.updatedAt, st.updatedAt, 'stepLatentState 遇时钟回退必须保持 updatedAt 单调不倒退')
  assert.equal(rolled.signals.silenceHours, 0)

  // P1-1 regression: non-balanced temperament decohereGamma parity (vivid=0.08 vs calm=0.28)
  const tmpV = mkdtempSync(join(tmpdir(), 'v3-a2a-gv-'))
  const tmpC = mkdtempSync(join(tmpdir(), 'v3-a2a-gc-'))
  try {
    const rtV = createLatentRuntime({ stateDir: tmpV, getMode: () => 'active', getTemperamentMode: () => 'vivid' })
    const rtC = createLatentRuntime({ stateDir: tmpC, getMode: () => 'active', getTemperamentMode: () => 'calm' })
    rtV.stepTurn('周末一起去西湖边散步拍胶片照片喝桂花乌龙', { now: T0 })
    rtC.stepTurn('周末一起去西湖边散步拍胶片照片喝桂花乌龙', { now: T0 })
    rtV.stepTurn('突然切换话题聊聊数据库事务隔离级别与锁升级', { now: T0 + 180_000 })
    rtC.stepTurn('突然切换话题聊聊数据库事务隔离级别与锁升级', { now: T0 + 180_000 })
    const beforeV = rtV.getState()
    const beforeC = rtC.getState()
    assert.ok(rtV.getTemperament().gamma0 < rtC.getTemperament().gamma0, 'vivid gamma0 应小于 calm gamma0')
    rtV.stepTurn('', { now: T0 + 180_000 + 12 * HOUR_MS })
    rtC.stepTurn('', { now: T0 + 180_000 + 12 * HOUR_MS })
    const afterV = rtV.getState()
    const afterC = rtC.getState()
    const distV = angRad(afterV.field, beforeV.manasField)
    const distC = angRad(afterC.field, beforeC.manasField)
    assert.ok(distC < distV, `calm (gamma0=0.28) 退相干应比 vivid (gamma0=0.08) 更靠近中态锚 (calm=${distC.toFixed(4)}, vivid=${distV.toFixed(4)})`)
  } finally {
    cleanup(tmpV)
    cleanup(tmpC)
  }
})

test('A2a.3: charNormCap 90s 连发拆泡不变性（5 泡 vs 1 条总位移近似收敛且 90s 后重置）', () => {
  let warm = createInitialLatentState({ updatedAt: T0 })
  for (let i = 0; i < 8; i++) {
    warm = stepLatentState(warm, { text: '平时一起聊天散步看书聊生活的日常片段记录', now: T0 + i * 180_000 }).state
  }
  const baseTs = Date.parse(warm.updatedAt) + 5 * 60_000
  const bubbles = [
    '今天下午我去老街喝了一杯手冲耶加雪菲，',
    '阳光正好洒在木桌上面特别舒服放松，',
    '顺便带了胶片相机在湖边拍了两卷风景，',
    '回来的路上看到一只橘猫趴在窗台晒太阳，',
    '感觉整个人都被这股安静的节奏治愈了。',
  ]
  const joined = bubbles.join('')

  // charNormCap
  const singleCap = stepLatentState(warm, { text: joined, now: baseTs }).state
  let splitCap = warm
  for (let i = 0; i < bubbles.length; i++) {
    splitCap = stepLatentState(splitCap, { text: bubbles[i], now: baseTs + i * 10_000 }).state
  }
  const dSingleCap = angRad(warm.manasField, singleCap.manasField)
  const dSplitCap = angRad(warm.manasField, splitCap.manasField)
  const ratioCap = dSplitCap / Math.max(1e-9, dSingleCap)

  // fixed 模式对照（5 泡会显著超调）
  const singleFix = stepLatentState(warm, { text: joined, now: baseTs }, { burstMode: 'fixed' }).state
  let splitFix = warm
  for (let i = 0; i < bubbles.length; i++) {
    splitFix = stepLatentState(splitFix, { text: bubbles[i], now: baseTs + i * 10_000 }, { burstMode: 'fixed' }).state
  }
  const dSingleFix = angRad(warm.manasField, singleFix.manasField)
  const dSplitFix = angRad(warm.manasField, splitFix.manasField)
  const ratioFix = dSplitFix / Math.max(1e-9, dSingleFix)

  assert.ok(ratioCap < ratioFix, `charNormCap 位移比 (${ratioCap.toFixed(3)}) 应严格优于 fixed (${ratioFix.toFixed(3)})`)
  assert.ok(ratioCap <= 1.5, `charNormCap 5 泡拆发位移比应靠近 1.0，实得 ${ratioCap.toFixed(3)}`)

  // 预算耗尽后同窗口再发不放大；满 90s 后预算重置
  const afterExhaust = stepLatentState(splitCap, { text: '立刻再发一条非常长非常长的新话题关于编译器前端优化与字节码生成。', now: baseTs + 50_000 }).state
  assert.ok(afterExhaust.burstAlphaUsed <= DEFAULT_ALPHA_M_OBS + 1e-6)
  const afterWindow = stepLatentState(afterExhaust, { text: '过了两分钟重新开启一个新话题聊聊今晚吃什么。', now: baseTs + 180_000 }).state
  assert.ok(afterWindow.burstAlphaUsed > 0 && afterWindow.burstAlphaUsed <= DEFAULT_ALPHA_M_OBS + 1e-6)

  // P1-2 regression: steady 60s cadence (<90s gap) MUST still reset burst window every 90s (never freeze manasField)
  let steady = warm
  const steadyStart = Date.parse(warm.updatedAt) + 5 * 60_000
  const mAtTurn1 = stepLatentState(steady, { text: '稳态六十秒节拍第一条消息聊聊完全不同的主题数据库分片。', now: steadyStart }).state
  steady = mAtTurn1
  const mAfterOne = steady.manasField
  for (let i = 1; i <= 4; i++) {
    steady = stepLatentState(steady, { text: `稳态六十秒节拍第${i + 1}条消息继续深入讨论数据库分片与索引设计。`, now: steadyStart + i * 60_000 }).state
  }
  assert.ok(1 - cosineSimilarity(mAfterOne, steady.manasField) > 1e-5, '稳态 60s 对话节拍绝不得永久冻结中态 m_t')
})

test('A2a.4: 无 Vault 冷启动 warmup30 质心锚点（第 30 轮冻结、体积 < 48KB、Lyapunov ≤ 60.5°）', () => {
  const diverseTopics = [
    '周末去西湖边散步拍胶片照片', '今天煮了一壶桂花乌龙茶味道不错', '整理书桌发现了去年写的读书笔记',
    '晚饭做了番茄牛腩炖土豆特别香', '早上跑步五公里空气很清新', '看了部老电影配乐让人印象深刻',
    '给阳台的多肉和绿萝浇了点水', '打算周末去美术馆看摄影展', '最近在学弹吉他基础和弦切换',
    '雨天听着轻音乐翻完半本小说', '中午在街角小馆吃了碗葱油拌面', '想起小时候夏天在院子里乘凉',
    '整理衣柜准备迎接接下来的降温', '朋友推荐了一家很安静的独立书店', '今晚月亮很圆晚风也很温柔',
    '早上现磨手冲咖啡提神醒脑', '写完本周复盘清单感觉踏实多了', '下午逛农贸市场买了新鲜草莓',
    '看纪录片了解了很多星空与海洋知识', '整理相册把旅行风景挑出来洗印', '试着用陶土捏了个小茶杯坯子',
    '晚上沿河堤慢走遇到一只粘人橘猫', '跟家人视频聊起最近的生活日常', '整理工具箱顺手修好了台灯开关',
    '周末打算早起去爬后山看日出', '翻出旧信件想起好多温暖的往事', '换上新洗晒好的棉质床单真舒服',
    '下午烤了一盘蔓越莓曲奇香味满屋', '把手机里多余的截图和缓存清理完', '今晚想早点休息明天精力满满',
  ]
  let st = createInitialLatentState({ updatedAt: T0 })
  for (let i = 1; i <= DEFAULT_WARMUP_TURNS - 1; i++) {
    st = stepLatentState(st, { text: diverseTopics[i - 1], now: T0 + i * 3600_000 }).state
    assert.equal(st.warmupAnchorField, undefined, `第 ${i} 轮不应提前冻结 warmupAnchorField`)
  }
  st = stepLatentState(st, { text: diverseTopics[DEFAULT_WARMUP_TURNS - 1], now: T0 + DEFAULT_WARMUP_TURNS * 3600_000 }).state
  assert.equal(st.warmupCount, DEFAULT_WARMUP_TURNS)
  assert.equal(st.warmupAnchorField?.length, LATENT_DIM, '第 30 轮应冻结精确 warmupAnchorField 质心锚点')
  const r4 = (v) => Array.from(v, (x) => Math.round(x * 1e4) / 1e4)
  const diskJson = JSON.stringify({
    ...st,
    field: r4(st.field),
    manasField: r4(st.manasField),
    slowField: r4(st.slowField),
    vsaField: r4(st.vsaField),
    warmupAnchorField: r4(st.warmupAnchorField),
  })
  assert.ok(Buffer.byteLength(diskJson, 'utf8') < 49152, `含 warmupAnchorField 后落盘状态 JSON 仍须 < 48KB，实得 ${Buffer.byteLength(diskJson, 'utf8')}B`)

  // 随后连续 20 轮剧烈跨主题偏移（无 seedManifold），slowField 必须受 Lyapunov ≤ π/3 保护
  const anchorVec = st.warmupAnchorField.slice()
  for (let i = 1; i <= 20; i++) {
    st = stepLatentState(st, { text: `极端切换话题 kubernetes pod crashloop yaml ${i}`, now: T0 + (30 + i * 24) * 3600_000 }).state
  }
  const driftDeg = angRad(st.slowField, anchorVec) * (180 / Math.PI)
  assert.ok(driftDeg <= 60.5, `无 Vault warmup30 后慢态漂移必须 ≤ 60.5°，实得 ${driftDeg.toFixed(2)}°`)

  // P0-1 regression: upgrading mature legacy v2 state (turnCount=500, no warmupCount, no Vault) must NOT wipe slowField
  const matureSlow = hashTextToUnitVector('成熟六十天慢态底色记忆锚点', LATENT_DIM)
  const matureLegacy = {
    version: 2,
    dim: LATENT_DIM,
    turnCount: 500,
    updatedAt: new Date(T0).toISOString(),
    field: hashTextToUnitVector('临时刚聊过的短期技术话题', LATENT_DIM),
    manasField: hashTextToUnitVector('临时刚聊过的短期技术话题', LATENT_DIM),
    slowField: matureSlow,
    vsaField: new Array(LATENT_DIM).fill(0),
    posture: [0.1, 0.1, 0.2, 0.3, 0, 0.1],
    dispersion: [0.3, 0.3, 0.3, 0.3, 0.3, 0.3],
  }
  const upgraded = stepLatentState(matureLegacy, { text: '完全不同的单句测试输入', now: T0 + 3600_000 }).state
  assert.ok(cosineSimilarity(upgraded.slowField, matureSlow) > 0.99, '旧 v2 成熟状态升级首轮绝不得抹除既有 slowField')
  assert.ok(upgraded.warmupCount >= 500)
})

test('A2a.5: codeDensity v2 语法上下文匹配（裸英文散文 0 误报、中文闲聊 0 误报、真代码检出）', () => {
  const cleanProse = [
    'Let me return home from class and select a gift for my friend.',
    'I learned a lot from yesterday and I want to import good habits into daily life.',
    '今天下午去老街散步喝茶，晚霞特别漂亮，心情很舒畅。',
  ]
  for (const s of cleanProse) {
    assert.equal(computeCodeDensity(s), 0, `纯净散文必须零误报: ${s}`)
    assert.equal(hasStrongCodeShape(s), false, `纯净散文不得命中硬代码形态: ${s}`)
  }

  const codeSnippets = [
    '```js\nconst res = await fetchData(id);\nreturn res.items;\n```',
    'Traceback (most recent call last):\n  File "app.py", line 12\nError: boom',
    'const handleClick = (x) => { if (x === 1) return x.toString(); }',
    'SELECT id, name FROM users WHERE active = 1;',
  ]
  for (const c of codeSnippets) {
    assert.ok(computeCodeDensity(c) > 0.30, `真实代码密度应 > 0.30，实得 ${computeCodeDensity(c)} for ${c}`)
  }
  assert.equal(hasStrongCodeShape(codeSnippets[0]), true)
  assert.equal(hasStrongCodeShape(codeSnippets[1]), true)

  // P0-2 ReDoS guard + P2-8 prose/date FP guards
  const redosStart = performance.now()
  assert.equal(computeCodeDensity(`SELECT${' '.repeat(5000)}!`), 0)
  assert.ok(performance.now() - redosStart < 100, '对抗空白输入绝不得触发 ReDoS')
  assert.equal(computeCodeDensity('Meeting on 2026/10/01 about plans'), 0)
  assert.equal(hasStrongCodeShape('2026/10/01 and/or/maybe'), false)
  assert.equal(computeCodeDensity('Python is great for scripting'), 0)
})

test('A2a.6: 双势阱对称退缩节流（同日限 1 次 + 深聊轻退缩减半 + 持续退缩可逆退相）', () => {
  // 同日 20 次高频退缩只触发 1 次冲击
  const once = stepDoubleWell(createInitialDoubleWellState(), {
    nowMs: T0,
    tzOffsetMinutes: 0,
    epDepth: 1,
    zWithdraw: 3.0,
    welfordReady: true,
    codeDensity: 0,
  })
  let spam = once
  for (let i = 1; i < 20; i++) {
    spam = stepDoubleWell(spam, {
      nowMs: T0 + i * 60_000,
      tzOffsetMinutes: 0,
      epDepth: 1,
      zWithdraw: 3.0,
      welfordReady: true,
      codeDensity: 0,
    })
  }
  assert.equal(spam.b, once.b, '同日多次退缩不得重复叠压偏置 b')
  assert.ok(spam.lastWithdrawDayKey.length === 10)

  // 深聊内的温和短句（epDepth>=3 && zWithdraw<2）冲击减半
  const deepMild = stepDoubleWell(createInitialDoubleWellState(), {
    nowMs: T0,
    tzOffsetMinutes: 0,
    epDepth: 5,
    zWithdraw: 1.5,
    welfordReady: true,
    codeDensity: 0,
  })
  const shallowSame = stepDoubleWell(createInitialDoubleWellState(), {
    nowMs: T0,
    tzOffsetMinutes: 0,
    epDepth: 1,
    zWithdraw: 1.5,
    welfordReady: true,
    codeDensity: 0,
  })
  assert.ok(Math.abs(deepMild.b) < Math.abs(shallowSame.b), `深聊温和短句冲击 (${deepMild.b}) 应小于浅层退缩 (${shallowSame.b})`)

  // 持续 45 天每日退缩仍能从右势阱可控逆向退相
  let st = { ...createInitialDoubleWellState(), a: -1.2, chi: 1.0, b: 0, lastUpdateMs: T0 }
  for (let d = 1; d <= 45; d++) {
    st = stepDoubleWell(st, {
      nowMs: T0 + d * DAY_MS,
      tzOffsetMinutes: 0,
      epDepth: 1,
      zWithdraw: 3.0,
      welfordReady: true,
      codeDensity: 0,
    })
  }
  assert.ok(st.chi < -0.5, `持续每日退缩应发生逆向退相变，实得 chi=${st.chi}`)
})

test('A2a.7: Q→A 自言种子混合键、可选 posture、Rank-8 禁忌避让与 Runtime 持久化', async () => {
  const f = hashTextToUnitVector('共同语境背景场', LATENT_DIM)
  const sQa = createSelfUtteranceSeed(
    '别着急，先把日志按时间线捋一遍，我陪你慢慢找根因。',
    { dim: LATENT_DIM, turnCount: 2, field: f, vsaField: f, posture: [0.1, 0.2, 0.8, 0.3, -0.1, 0.4] },
    { promptText: '线上告警炸锅了好焦虑', at: '2026-10-01T10:00:00.000Z' },
  )
  assert.ok(sQa.promptText && sQa.qaKeyField?.length === LATENT_DIM && sQa.posture?.length === 6)

  // 无 promptText/posture 的旧池种子平滑兼容
  const sLegacy = {
    id: 'utt-legacy',
    text: '先去喝口温水休息五分钟，回来再接着处理剩下的细节。',
    at: '2026-10-01T09:00:00.000Z',
    turnCount: 1,
    dim: LATENT_DIM,
    field: f,
    vsaField: f,
  }
  const curState = { dim: LATENT_DIM, turnCount: 12, field: f, slowField: f, vsaField: f, posture: [0.1, 0.2, 0.8, 0.3, -0.1, 0.4] }
  const pickedQa = selectSelfUtteranceSeeds(curState, '告警炸锅了好焦虑', [sLegacy, sQa], { maxItems: 2, excludeRecentTurns: 3 })
  assert.equal(pickedQa.length, 2)
  assert.equal(pickedQa[pickedQa.length - 1].id, sQa.id, 'Q→A 混合键应将匹配提问语境的种子置入最末黄金槽位')
  assert.ok(!('score' in pickedQa[0]) && !('relevance' in pickedQa[0]), '不得泄露任何打分字段')
  assert.ok(formatSelfUtteranceSuffix(pickedQa).includes('- 切片 1：'), '默认格式化须保持兼容')
  assert.ok(formatSelfUtteranceSuffix(pickedQa, { includePrompt: true }).includes('对方提及「线上告警炸锅了好焦虑」时'))

  // Rank-8 负曲率禁忌避让
  const tabooVec = hashTextToUnitVector(sQa.text.toLowerCase(), LATENT_DIM)
  const metric = sanitizeMetricState({
    version: 1, dim: LATENT_DIM, revision: 1,
    axes: [{ w: -0.88, vec: tabooVec, lastDay: '2026-10-01' }],
    candidates: [],
  })
  const pickedFiltered = selectSelfUtteranceSeeds(curState, '告警炸锅了好焦虑', [sLegacy, sQa], { maxItems: 2, metric })
  assert.equal(pickedFiltered.some((x) => x.id === sQa.id), false, '命中禁忌轴的自言切片必须 100% 过滤')

  // Runtime 持久化/重载往返（且不冗余落盘 qaKeyField）
  const tmp = mkdtempSync(join(tmpdir(), 'v3-a2a-utt-'))
  try {
    const rt1 = createLatentRuntime({
      stateDir: tmp,
      getMode: () => 'active',
      isSelfUtteranceSeedsEnabled: () => true,
      enableEventLog: false,
    })
    rt1.stepTurn('晚上失眠睡不着想听你讲点安静的故事', { now: T0, agentId: 'a1' })
    const rec = rt1.recordSelfUtterance('窗外的风很轻，我们先把明天的待办放下，慢慢聊点轻松的。', {
      now: T0 + 2000,
      promptText: '晚上失眠睡不着',
    })
    assert.ok(rec)
    const rawSaved = JSON.parse(readFileSync(join(tmp, LATENT_SELF_UTTERANCES_FILE), 'utf8'))
    assert.equal(rawSaved.items[0].promptText, '晚上失眠睡不着')
    assert.equal('qaKeyField' in rawSaved.items[0], false, '落盘应省略可由 promptText+text 重建的冗余 qaKeyField')

    const rt2 = createLatentRuntime({
      stateDir: tmp,
      getMode: () => 'active',
      isSelfUtteranceSeedsEnabled: () => true,
      enableEventLog: false,
    })
    assert.equal(rt2.getSelfUtteranceCount(), 1, '重启后 Q→A 自言种子必须无损恢复')

    // P2-2: selectUtterancesForAgent forwards optional includePrompt flag (default stays false/compatible)
    rt2.stepTurn('第一轮预热推进回合计数', { now: T0 + 10_000 })
    rt2.stepTurn('第二轮预热推进回合计数', { now: T0 + 20_000 })
    rt2.stepTurn('第三轮预热推进回合计数', { now: T0 + 30_000 })
    rt2.stepTurn('第四轮预热推进回合计数', { now: T0 + 40_000 })
    const defSfx = rt2.selectUtterancesForAgent({ id: 'a1' }, { query: '晚上失眠睡不着', minResonance: 0.01 })
    const qaSfx = rt2.selectUtterancesForAgent({ id: 'a1' }, { query: '晚上失眠睡不着', minResonance: 0.01, includePrompt: true })
    assert.ok(defSfx.includes('窗外的风很轻') && !defSfx.includes('对方提及'), '默认后缀不得改变既有单句格式')
    assert.ok(qaSfx.includes('对方提及「晚上失眠睡不着」时，曾回应：'), '显式 includePrompt:true 应输出成对 Q→A 示范')

    // P1-1 regression: mountLatentRuntime idle hook MUST capture real promptText before clearing query map
    const handlers = new Map()
    const cleanups = []
    let fakeAgent
    const fakeScope = {
      agents: { roots: () => (fakeAgent ? [fakeAgent] : []) },
      on: (ev, fn) => { handlers.set(ev, fn); return () => {} },
      effect: (fn) => { const d = fn(); if (typeof d === 'function') cleanups.push(d) },
    }
    let turnMessages = [
      { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '今天工作压力好大想聊聊天' }] },
    ]
    fakeAgent = {
      id: 'live-1',
      depth: 0,
      session: {
        deriveMessages: () => turnMessages,
      },
    }
    mountLatentRuntime(fakeScope, rt2)
    await handlers.get('agent/pre-step')({ agent: fakeAgent, step: 1, messages: turnMessages }, async () => ({}))
    turnMessages = [
      ...turnMessages,
      { role: 'assistant', content: [{ type: 'text', text: '辛苦了呀，先把肩膀放轻松，慢慢跟我说说今天发生了什么。' }] },
    ]
    handlers.get('agent/status')({ agent: fakeAgent, status: 'idle' })
    for (const c of cleanups) c()
    const liveSaved = JSON.parse(readFileSync(join(tmp, LATENT_SELF_UTTERANCES_FILE), 'utf8'))
    assert.ok(liveSaved.items.some((x) => x.promptText === '今天工作压力好大想聊聊天'), 'mountLatentRuntime 必须在清零 query 前真实捕获 Q→A promptText')
  } finally {
    cleanup(tmp)
  }
})

test('A2a.8: Hyb50（BM25 + Term-RI）与归一化日期标签 [YYYY-MM-DD]', () => {
  assert.equal(formatIsoDateTag('2026-10-15T08:30:00Z'), '2026-10-15')
  assert.equal(formatIsoDateTag(Date.parse('2026-10-15T00:00:00Z')), '2026-10-15')
  assert.equal(formatIsoDateTag('bad-date'), '')

  const docs = [
    { id: 1, subject: 'alpha01x', predicate: 'connects', object: 'bravo01y relay', created_at: '2026-10-15T09:00:00Z' },
    { id: 2, subject: 'bravo01y', predicate: 'anchors', object: 'charlie01z basin', created_at: '2026-11-02T09:00:00Z' },
    { id: 3, subject: 'noise01q', predicate: 'tracks', object: 'sector01m metric01w', created_at: '2026-09-01T09:00:00Z' },
  ]
  for (let k = 2; k <= 25; k++) {
    const tag = String(k).padStart(2, '0')
    docs.push({ id: docs.length + 1, subject: `alpha${tag}x`, predicate: 'connects', object: `bravo${tag}y relay` })
    docs.push({ id: docs.length + 1, subject: `bravo${tag}y`, predicate: 'anchors', object: `charlie${tag}z basin` })
  }
  for (let i = 2; i <= 150; i++) {
    docs.push({ id: docs.length + 1, subject: `noise${i}q`, predicate: 'tracks', object: `sector${i}m metric${i}w` })
  }
  const bm = computeBm25Scores('2026-10-15', docs.slice(0, 3).map((d) => `[${formatIsoDateTag(d.created_at)}] ${d.subject} ${d.predicate} ${d.object}`))
  assert.ok(bm[0] > 0 && bm[1] === 0 && bm[2] === 0, '归一化日期标签必须命中对应日期文档')

  const bridge = compileTermRiBridge(docs, { dim: LATENT_DIM })
  assert.ok(bridge.lambda >= 0.4, `期望 Term-RI 语料 lambda >= 0.4，实得 ${bridge.lambda}`)
  const hyb = scoreHybridBm25TermRi('alpha01x', docs, { bridge, dim: LATENT_DIM })
  assert.equal(hyb[0], Math.max(...hyb), '精确字面匹配应稳居第一')
  assert.ok(hyb[1] > hyb[2], `Term-RI 间接共现文档得分 (${hyb[1]}) 应高于无关噪音 (${hyb[2]})`)

  // P1-6 regression: LatentMemoryRetriever must NEVER degrade exact literal match (charLex = 1.0)
  const exactRet = new LatentMemoryRetriever(() => createInitialLatentState())
  const exactRes = exactRet.retrieve('手冲咖啡', [{ id: 1, subject: '饮品', predicate: '手冲', object: '咖啡' }])
  assert.ok(exactRes[0].sim >= 0.45, `精确字面匹配不得被 BM25 拉低，实得 sim=${exactRes[0].sim}`)
  const zeroRet = new LatentMemoryRetriever(() => createInitialLatentState())
  const r = zeroRet.retrieve('qqqwww', [{ id: 1, subject: 'aaa', predicate: 'bbb', object: 'ccc' }])
  assert.equal(r[0].sim, 0)

  // P2-1: production LatentMemoryRetriever with Term-RI bridge + date tag query
  const bridgeRet = new LatentMemoryRetriever(() => createInitialLatentState(), { getBridge: () => bridge })
  const prodDateRes = bridgeRet.retrieve('2026-10-15 alpha01x', docs.slice(0, 3))
  assert.equal(prodDateRes[0].sim, Math.max(...prodDateRes.map((x) => x.sim)), '生产 retriever 应优先命中日期与词面匹配文档')
  const prodBridgeRes = bridgeRet.retrieve('alpha01x', docs.slice(0, 3))
  assert.ok(prodBridgeRes[1].sim > prodBridgeRes[2].sim, `生产 retriever 挂载 Term-RI 后间接文档得分 (${prodBridgeRes[1].sim}) 应高于无关噪音 (${prodBridgeRes[2].sim})`)
})

test('A2a.9: 观测者透镜认识论/偶然双不确定性与字节预算', () => {
  const cold = createInitialLatentState({ updatedAt: T0 })
  const sEpistemic = projectLatentSnapshot(stepLatentState(cold, { text: '你好呀', now: T0 }).state)
  assert.equal(sEpistemic.uncertaintyKind, 'epistemic')
  assert.ok(sEpistemic.dwellingText.includes('澄静留白'))
  assert.ok(renderLatentSnapshotMarkdown(sEpistemic).includes('认识状态：'))

  const aleatoricState = {
    ...cold,
    turnCount: 20,
    field: hashTextToUnitVector('多变复杂话题张力测试', LATENT_DIM),
    dispersion: [0.75, 0.75, 0.75, 0.75, 0.75, 0.75],
  }
  const sAleatoric = projectLatentSnapshot(aleatoricState)
  assert.equal(sAleatoric.uncertaintyKind, 'aleatoric')
  assert.ok(sAleatoric.dwellingText.includes('真实张力'))

  const settledState = {
    ...aleatoricState,
    dispersion: [0.22, 0.22, 0.22, 0.22, 0.22, 0.22],
  }
  const sSettled = projectLatentSnapshot(settledState)
  assert.equal(sSettled.uncertaintyKind, 'settled')

  for (const s of [sEpistemic, sAleatoric, sSettled]) {
    assert.ok(Buffer.byteLength(JSON.stringify(s), 'utf8') < 4096)
    assert.ok(!/"score"|"rating"|"affinity"|%|打分|得分|好感度|评分/i.test(JSON.stringify(s) + renderLatentSnapshotMarkdown(s)))
  }
})

test('A2a.10: 自包含零原文事件溯源（紧凑无损全向量忠实重放、checkpoint、gamma 统一与单调时钟）', async () => {
  const secretPhrase = 'PRIVATE_SECRET_DO_NOT_LOG_98765'
  const st0 = createInitialLatentState({ updatedAt: T0 })
  const r1 = stepLatentState(st0, { text: `这是一条私密对话 ${secretPhrase}`, now: T0 + 60_000 })
  const evt = createLatentEvent({ ts: T0 + 60_000, role: 'user', epBoundary: true, decohereGamma: 0.28 }, r1, { dim: LATENT_DIM, vsaObs: r1.vsaObs })
  const line = serializeLatentEvent(evt)
  assert.ok(!line.includes(secretPhrase), '事件日志严禁包含任何原始文本')
  assert.ok(parseLatentEventLine(line), '合法事件行必须通过白名单校验')

  // 拒收含原文字段、未知字段、负时间戳、错 kind 与非法向量编码
  assert.equal(parseLatentEventLine(JSON.stringify({ ...evt, text: 'oops' })), null)
  assert.equal(parseLatentEventLine(JSON.stringify({ ...evt, content: 'oops' })), null)
  assert.equal(parseLatentEventLine(JSON.stringify({ ...evt, extraUnknownKey: 'nope' })), null)
  assert.equal(parseLatentEventLine(JSON.stringify({ ...evt, ts: -10 })), null)
  assert.equal(parseLatentEventLine(JSON.stringify({ ...evt, obsVecB64: 'bad!' })), null)
  assert.equal(parseLatentEventLine(JSON.stringify({ ...evt, kind: 'bogus' })), null)
  assert.equal(parseLatentEventLine(JSON.stringify({ ...evt, v: 99 })), null)
  const circ = { v: 1, kind: 'turn' }
  circ.self = circ
  assert.equal(replayLatentEvents([circ], { dim: LATENT_DIM }).skipped, 1)

  // P0 + P1-2: Checkpoint + 10 轮真实 stepLatentState/topology/doubleWell 全向量忠实重放（零外部 initialState 参数）
  const topics = [
    '周末去西湖边散步拍胶片照片',
    '排查数据库索引与并发锁冲突问题',
    '今天煮了一壶桂花乌龙茶味道不错',
    '整理书桌发现了去年写的读书笔记',
    '晚上沿河堤慢走遇到一只粘人橘猫',
    'SELECT id, name FROM users WHERE active = 1;',
    '看了部老电影配乐让人印象深刻',
    '打算周末去美术馆看摄影展',
    '写完本周复盘清单感觉踏实多了',
    '今晚想早点休息明天精力满满',
  ]
  const gammaTest = 0.28 // calm non-balanced temperament
  const cp0 = createLatentCheckpoint(st0, { ts: T0, dim: LATENT_DIM, decohereGamma: gammaTest })
  const streamLines = [serializeLatentEvent(cp0)]
  let realState = st0
  for (let i = 0; i < topics.length; i++) {
    const ts = T0 + (i + 1) * 900_000
    const res = stepLatentState(realState, { text: topics[i], now: ts }, { decohereGamma: gammaTest })
    const nextTopo = stepTopologyOnUserTurn(res.state.topology, { nowMs: ts, textLength: topics[i].length })
    const welfordReady = nextTopo.welfordLogL.n >= 8
    const nextDw = stepDoubleWell(res.state.doubleWell, {
      nowMs: ts,
      epDepth: nextTopo.epDepth,
      distinctEpDays: nextTopo.distinctEpDays,
      initiationEma: nextTopo.initiationEma,
      zWithdraw: nextTopo.lastWithdrawZ,
      zOpen: nextTopo.lastOpenZ,
      welfordReady,
      codeDensity: res.signals.codeDensity,
    })
    realState = { ...res.state, topology: nextTopo, doubleWell: nextDw }
    streamLines.push(serializeLatentEvent(createLatentEvent(
      { ts, arrivalMs: ts, decohereGamma: gammaTest, nonlinearEnabled: true, role: 'user' },
      res,
      { dim: LATENT_DIM, vsaObs: res.vsaObs, decohereGamma: gammaTest },
    )))
  }
  const repParity = replayLatentEvents(streamLines.join('\n'), { dim: LATENT_DIM })
  assert.equal(repParity.checkpoints, 1)
  assert.equal(repParity.count, topics.length)
  assert.equal(repParity.skipped, 0)
  assert.ok(cosineSimilarity(repParity.state.field, realState.field) >= 0.9999, `field cos 必须 >= 0.9999，实得 ${cosineSimilarity(repParity.state.field, realState.field)}`)
  assert.ok(cosineSimilarity(repParity.state.manasField, realState.manasField) >= 0.9999, `manasField cos 必须 >= 0.9999，实得 ${cosineSimilarity(repParity.state.manasField, realState.manasField)}`)
  assert.ok(cosineSimilarity(repParity.state.slowField, realState.slowField) >= 0.9999, `slowField cos 必须 >= 0.9999，实得 ${cosineSimilarity(repParity.state.slowField, realState.slowField)}`)
  assert.ok(cosineSimilarity(repParity.state.vsaField, realState.vsaField) >= 0.9995, `vsaField cos 必须 >= 0.9995，实得 ${cosineSimilarity(repParity.state.vsaField, realState.vsaField)}`)
  assert.deepEqual(repParity.state.posture, realState.posture)
  assert.deepEqual(repParity.state.dispersion, realState.dispersion)
  assert.deepEqual(repParity.state.observer, realState.observer)
  assert.deepEqual(repParity.state.topology, realState.topology)
  assert.deepEqual(repParity.state.doubleWell, realState.doubleWell)

  // P2-3: 乱序回退时间戳重放同样保持 updatedAt 单调不倒退
  const backTs = T0 + 1000
  const backRes = stepLatentState(realState, { text: '回退时间事件', now: backTs }, { decohereGamma: gammaTest })
  assert.equal(backRes.state.updatedAt, realState.updatedAt)
  const backLine = serializeLatentEvent(createLatentEvent({ ts: backTs, arrivalMs: backTs, decohereGamma: gammaTest }, backRes, { vsaObs: backRes.vsaObs }))
  const repWithBack = replayLatentEvents([...streamLines, backLine].join('\n'), { dim: LATENT_DIM })
  assert.equal(repWithBack.state.updatedAt, realState.updatedAt)

  // 200 条事件确定性快速重放
  const fastLines = [serializeLatentEvent(cp0)]
  let cur = st0
  for (let i = 0; i < 200; i++) {
    const ts = T0 + (i + 1) * 120_000
    const res = stepLatentState(cur, { text: `模拟对话轮次 ${i} 聊日常与工作平衡`, now: ts })
    cur = res.state
    fastLines.push(serializeLatentEvent(createLatentEvent({ ts, role: 'user' }, res, { vsaObs: res.vsaObs })))
  }
  const ndjson = fastLines.join('\n')
  const tStart = performance.now()
  const rep1 = replayLatentEvents(ndjson, { dim: LATENT_DIM })
  const elapsedMs = performance.now() - tStart
  const rep2 = replayLatentEvents(ndjson, { dim: LATENT_DIM })
  assert.equal(rep1.count, 200)
  assert.equal(rep1.skipped, 0)
  assert.deepEqual(rep1.state, rep2.state, '同事件流重放必须完全确定性一致')
  assert.ok(elapsedMs < 1000, `200 条事件忠实重放应 < 1000ms，实得 ${elapsedMs.toFixed(1)}ms`)

  // Runtime 实盘全生命周期 E2E：stepTurn -> markAssistantIdle -> markProactiveSent -> applyContextReinstatement -> mountLatentRuntime handlers
  const tmp = mkdtempSync(join(tmpdir(), 'v3-a2a-evt-'))
  try {
    const rt = createLatentRuntime({
      stateDir: tmp,
      getMode: () => 'active',
      getTemperamentMode: () => 'vivid',
      isContextReinstatementEnabled: () => true,
      isNonlinearDynamicsEnabled: () => true,
      isSedimentEnabled: () => false,
    })
    rt.stepTurn(`你好呀 ${secretPhrase}`, { now: T0 + 1000 })
    assert.equal(rt.markAssistantIdle(T0 + 120_000), true)
    assert.equal(rt.markProactiveSent(T0 + 3_600_000), true)
    rt.stepTurn('周末一起去西湖边散步拍胶片照片', { now: T0 + 3_720_000, isProactiveReply: true })
    assert.equal(rt.markAssistantIdle(T0 + 3_800_000), true)

    // Trigger real context-reinstatement mutation (aged >48h fact, sim >= 0.55)
    const oldTargetVec = hashTextToUnitVector('去年秋天在杭州老茶馆喝桂花乌龙聊胶片相机', LATENT_DIM)
    const oldSig = quantizeField1Bit(oldTargetVec, LATENT_DIM)
    const reinRes = rt.applyContextReinstatement(
      [{ id: 42, sim: 0.92, created_at: new Date(T0 - 72 * HOUR_MS).toISOString(), ctxSig: oldSig }],
      { nowMs: T0 + 4_000_000, totalHits: 1, missingSigCount: 0, backfilledCount: 0 },
    )
    assert.equal(reinRes.applied, true, 'context-reinstatement 必须实际生效以覆盖迁移事件')
    rt.stepTurn('晚饭做了番茄牛腩炖土豆特别香', { now: T0 + 7_200_000 })
    assert.equal(rt.markAssistantIdle(T0 + 7_320_000), true)

    // Drive a real turn through mountLatentRuntime handlers (agent/pre-step + agent/status idle)
    const handlers = new Map()
    const cleanups = []
    let fakeAgent
    const fakeScope = {
      agents: { roots: () => (fakeAgent ? [fakeAgent] : []) },
      on: (ev, fn) => { handlers.set(ev, fn); return () => {} },
      effect: (fn) => { const d = fn(); if (typeof d === 'function') cleanups.push(d) },
    }
    let msgs = [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '刚才的散步真舒服呀' }] }]
    fakeAgent = { id: 'e2e-1', depth: 0, session: { deriveMessages: () => msgs } }
    mountLatentRuntime(fakeScope, rt)
    await handlers.get('agent/pre-step')({ agent: fakeAgent, step: 1, messages: msgs }, async () => ({}))
    msgs = [...msgs, { role: 'assistant', content: [{ type: 'text', text: '嗯嗯，慢一点走确实最放松。' }] }]
    handlers.get('agent/status')({ agent: fakeAgent, status: 'idle' })
    for (const c of cleanups) c()

    // Verify allow-list rejects unknown keys on all 3 lifecycle event kinds
    const idleEvt = createLatentLifecycleEvent('assistant-idle', { ts: T0 + 5000 })
    const proEvt = createLatentLifecycleEvent('proactive-sent', { ts: T0 + 6000 })
    const reiEvt = createLatentLifecycleEvent('context-reinstatement', { ts: T0 + 7000, nextField: oldTargetVec }, { dim: LATENT_DIM })
    assert.ok(parseLatentEventLine(serializeLatentEvent(idleEvt)))
    assert.ok(parseLatentEventLine(serializeLatentEvent(proEvt)))
    assert.ok(parseLatentEventLine(serializeLatentEvent(reiEvt)))
    assert.equal(parseLatentEventLine(JSON.stringify({ ...idleEvt, text: 'nope' })), null)
    assert.equal(parseLatentEventLine(JSON.stringify({ ...idleEvt, ts: -1 })), null)
    assert.equal(parseLatentEventLine(JSON.stringify({ ...proEvt, extra: 1 })), null)
    assert.equal(parseLatentEventLine(JSON.stringify({ ...proEvt, ts: 9e15 })), null)
    assert.equal(parseLatentEventLine(JSON.stringify({ ...reiEvt, nextFieldB64: '' })), null)
    assert.equal(parseLatentEventLine(JSON.stringify({ ...reiEvt, text: 'nope' })), null)
    assert.equal(parseLatentEventLine(JSON.stringify({ ...reiEvt, ts: -5 })), null)

    // MAX_VEC_B64_LEN = 5464 supports dense Int8 at MAX_LATENT_DIM = 4096
    const dense4096 = vecMod.normalizeVector(Array.from({ length: 4096 }, (_, i) => Math.sin(i * 0.13) + 0.05), 4096)
    const rei4096 = createLatentLifecycleEvent('context-reinstatement', { ts: T0 + 8000, nextField: dense4096 }, { dim: 4096 })
    assert.equal(rei4096.nextFieldB64.length, 5464)
    assert.ok(parseLatentEventLine(serializeLatentEvent(rei4096), { dim: 4096 }))
    assert.equal(parseLatentEventLine(JSON.stringify({ ...rei4096, nextFieldB64: `${rei4096.nextFieldB64}AAAA` }), { dim: 4096 }), null)

    const logFile = join(tmp, LATENT_EVENTS_FILE)
    assert.equal(existsSync(logFile), true)
    const content = readFileSync(logFile, 'utf8')
    assert.ok(!content.includes(secretPhrase), '落盘 latent-events.ndjson 严禁包含原文')
    const lines = content.trim().split('\n')
    const parsedKinds = lines.map((l) => parseLatentEventLine(l)?.kind)
    assert.equal(parsedKinds[0], 'checkpoint', '事件卷首行必须为自包含 checkpoint')
    assert.ok(parsedKinds.includes('assistant-idle'), '事件流必须记录 assistant-idle')
    assert.ok(parsedKinds.includes('proactive-sent'), '事件流必须记录 proactive-sent')
    assert.ok(parsedKinds.includes('context-reinstatement'), '事件流必须记录 context-reinstatement')
    const firstTurn = parseLatentEventLine(lines[1])
    assert.equal(firstTurn?.kind, 'turn')
    assert.equal(firstTurn?.decohereGamma, rt.getTemperament().gamma0, '事件记录 decohereGamma 必须与人格一致')
    assert.ok(firstTurn.obsVecB64.length > 0 && firstTurn.vsaVecB64.length > 0)

    const liveState = rt.getState()
    const liveRep = replayLatentEvents(content, { dim: LATENT_DIM })
    assert.equal(liveRep.checkpoints, 1, '关闭自动沉淀时全卷仅应含 1 个卷首 checkpoint，避免掩盖真实重放差异')
    assert.equal(liveRep.skipped, 0)
    assert.ok(cosineSimilarity(liveRep.state.field, liveState.field) >= 0.999, `live field cos 必须 >= 0.999，实得 ${cosineSimilarity(liveRep.state.field, liveState.field)}`)
    assert.ok(cosineSimilarity(liveRep.state.manasField, liveState.manasField) >= 0.999)
    assert.ok(cosineSimilarity(liveRep.state.slowField, liveState.slowField) >= 0.999)
    assert.ok(cosineSimilarity(liveRep.state.vsaField, liveState.vsaField) >= 0.999)
    assert.deepEqual(liveRep.state.posture, liveState.posture)
    assert.deepEqual(liveRep.state.topology, liveState.topology, '真实运行日志重放 topology 必须与运行时完全一致')
    assert.deepEqual(liveRep.state.doubleWell, liveState.doubleWell, '真实运行日志重放 doubleWell 必须与运行时完全一致')
    for (let i = 0; i < liveState.observer.mean.length; i++) {
      assert.ok(Math.abs(liveRep.state.observer.mean[i] - liveState.observer.mean[i]) <= 1e-3)
      assert.ok(Math.abs(liveRep.state.observer.sigma[i] - liveState.observer.sigma[i]) <= 1e-3)
    }

    // 确认 context-reinstatement 事件本身会真实改变重放后的 field（截取至该事件处比对，避免后续 83d 退相干掩盖）
    const reinIdx = parsedKinds.indexOf('context-reinstatement')
    assert.ok(reinIdx > 0)
    const upToRein = lines.slice(0, reinIdx + 1).join('\n')
    const beforeRein = lines.slice(0, reinIdx).join('\n')
    const repWithRein = replayLatentEvents(upToRein, { dim: LATENT_DIM })
    const repWithoutRein = replayLatentEvents(beforeRein, { dim: LATENT_DIM })
    assert.ok(cosineSimilarity(repWithoutRein.state.field, repWithRein.state.field) < 0.998, 'context-reinstatement 必须可观测地改变重放 field')

    // Round 2 P2-2: replayNonlinear boolean override in both directions (false -> off, true -> on, non-boolean -> event default)
    const noDwRep = replayLatentEvents(streamLines.join('\n'), { dim: LATENT_DIM, replayNonlinear: false })
    assert.deepEqual(noDwRep.state.doubleWell, createInitialDoubleWellState(), 'replayNonlinear:false 必须阻止 doubleWell 更新')
    const offStreamLine = serializeLatentEvent(createLatentEvent(
      { ts: T0 + 1000, arrivalMs: T0 + 1000, nonlinearEnabled: false },
      stepLatentState(st0, { text: '测试开启覆盖', now: T0 + 1000 }),
    ))
    const forceOnRep = replayLatentEvents([serializeLatentEvent(cp0), offStreamLine].join('\n'), { dim: LATENT_DIM, replayNonlinear: true })
    assert.ok(forceOnRep.state.doubleWell.lastUpdateMs > 0, 'replayNonlinear:true 必须能强制启用 doubleWell 更新')
    const badOverrideRep = replayLatentEvents([serializeLatentEvent(cp0), offStreamLine].join('\n'), { dim: LATENT_DIM, replayNonlinear: 'true' })
    assert.equal(badOverrideRep.state.doubleWell.lastUpdateMs, 0, '非布尔 replayNonlinear 应回退至事件默认 nonlinearEnabled')
  } finally {
    cleanup(tmp)
  }
})
