/**
 * V3.0 Phase 3.0-A1a · 解耦与无损迁移前置单元测试。
 *
 * 覆盖：
 *   1. 顶层 llm.defaultModel / llm.fallbackModels 优先级与 legacy snapshot.model 无损迁移留痕；
 *   2. projectManasSediment() 严格只读、零打分、零向量、零路径、跨期定性偏移与非法输入安全返回 null；
 *   3. buildPresenceView() 双源合并（manas-latent 优先 + 历史 manas 只读回退 + 同日去重 + 坏 JSON 容错）；
 *   4. collectSeeds({ includeLegacySnapshot: false }) 停用 SNAPSHOT_LATEST.md 消费，默认 true 保持兼容；
 *   5. lib/proactive/obsession-prep.js 独立纯函数（零依赖 gather.js / stash.js）；
 *   6. lib/lint/pipeline.js 3 相 EXPECTED_PHASES（ingest / wiki / lint，缺 reflect 不报警）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Config, CONFIG_SCHEMA_VERSION, migrateConfig, resolveDefaultLlmModel } from '../lib/config.js'
import { projectManasSediment, POSTURE_AXES } from '../lib/latent/index.js'
import { readLatentManasCycles, buildPresenceView } from '../lib/presence.js'
import { collectSeeds } from '../lib/proactive/themes.js'
import {
  buildObsessionPrepInstruction,
  mountPrepClueTool,
  PREP_CLUE_TOOL,
} from '../lib/proactive/obsession-prep.js'
import { runLintPipeline } from '../lib/lint/pipeline.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

function mkTmp(prefix) {
  return mkdtempSync(join(tmpdir(), prefix))
}

test('A1a: llm.defaultModel / fallbackModels 优先读新配置，缺省无损回退 legacy snapshot.*', () => {
  // 仅 legacy
  const legacyOnly = resolveDefaultLlmModel({
    snapshot: {
      model: { provider: 'legacy-p', model: 'legacy-m', maxTokens: 160 },
      fallbackModels: [{ provider: 'fb-p', model: 'fb-m' }],
    },
  })
  assert.deepEqual(legacyOnly.defaultModel, { provider: 'legacy-p', model: 'legacy-m', maxTokens: 160 })
  assert.deepEqual(legacyOnly.fallbackModels, [{ provider: 'fb-p', model: 'fb-m' }])

  // 新旧共存 → 新配置优先
  const both = resolveDefaultLlmModel({
    llm: {
      defaultModel: { provider: 'new-p', model: 'new-m' },
      fallbackModels: [{ provider: 'new-fb', model: 'new-fb-m' }],
    },
    snapshot: {
      model: { provider: 'legacy-p', model: 'legacy-m' },
      fallbackModels: [{ provider: 'old-fb', model: 'old-fb-m' }],
    },
  })
  assert.deepEqual(both.defaultModel, { provider: 'new-p', model: 'new-m' })
  assert.deepEqual(both.fallbackModels, [{ provider: 'new-fb', model: 'new-fb-m' }])

  // 兼容 volatile .get() 引用
  const vol = resolveDefaultLlmModel({
    llm: {
      defaultModel: { provider: { get: () => 'vp' }, model: { get: () => 'vm' } },
      fallbackModels: { get: () => [{ provider: 'vfb', model: 'vfb-m' }] },
    },
  })
  assert.deepEqual(vol.defaultModel, { provider: 'vp', model: 'vm' })
  assert.deepEqual(vol.fallbackModels, [{ provider: 'vfb', model: 'vfb-m' }])

  // Config schema 包含顶层 llm 字段，默认空串（不静默覆盖 legacy snapshot.model，也不强加 maxTokens: 160）
  const parsed = Config({ llm: { defaultModel: { provider: 'p1', model: 'm1' } } })
  const resolved = resolveDefaultLlmModel(parsed)
  assert.deepEqual(resolved.defaultModel, { provider: 'p1', model: 'm1' })

  // 回归 P0-1：仅配置 legacy snapshot.model 且省略 llm 时，Config 物化后仍必须回退到 snapshot.model！
  const legacyParsed = Config({
    snapshot: { model: { provider: 'deepseek', model: 'deepseek-chat', maxTokens: 256 } },
  })
  const legacyResolved = resolveDefaultLlmModel(legacyParsed)
  assert.deepEqual(legacyResolved.defaultModel, { provider: 'deepseek', model: 'deepseek-chat', maxTokens: 256 })

  // 负 maxTokens / null / boolean 必须被忽略
  const badMt = resolveDefaultLlmModel({
    llm: { defaultModel: { provider: 'p1', model: 'm1', maxTokens: -5 } },
  })
  assert.deepEqual(badMt.defaultModel, { provider: 'p1', model: 'm1' })
})

test('A1a: migrateConfig 从 legacy snapshot.* 只增无损迁移至 llm.* 并留痕，不改原 snapshot', () => {
  const raw = {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    snapshot: {
      model: { provider: 'minimax-cn', model: 'MiniMax-M3', maxTokens: 160 },
      fallbackModels: [{ provider: 'deepseek', model: 'deepseek-chat' }],
    },
  }
  const r = migrateConfig(raw)
  assert.equal(r.migrated, true)
  assert.deepEqual(r.config.llm.defaultModel, { provider: 'minimax-cn', model: 'MiniMax-M3', maxTokens: 160 })
  assert.deepEqual(r.config.llm.fallbackModels, [{ provider: 'deepseek', model: 'deepseek-chat' }])
  assert.deepEqual(r.config.snapshot, raw.snapshot, '原 snapshot 字段必须原样保留')
  assert.ok(r.notes.some((n) => n.field === 'llm.defaultModel' && n.from === 'snapshot.model'))
  assert.ok(r.notes.some((n) => n.field === 'llm.fallbackModels' && n.from === 'snapshot.fallbackModels'))

  // 已有 llm.defaultModel 时绝不覆写
  const existing = migrateConfig({
    schemaVersion: CONFIG_SCHEMA_VERSION,
    llm: { defaultModel: { provider: 'own', model: 'own-m' } },
    snapshot: { model: { provider: 'old', model: 'old-m' } },
  })
  assert.deepEqual(existing.config.llm.defaultModel, { provider: 'own', model: 'own-m' })

  // 回归 P1-1：输入经 Schemastery Config 物化的 volatile 引用时，必须正确 unwrap 并迁移且不产出 "[object Object]"
  const liveCfg = Config({
    schemaVersion: CONFIG_SCHEMA_VERSION,
    snapshot: {
      model: { provider: 'deepseek', model: 'deepseek-chat', maxTokens: 256 },
      fallbackModels: [{ provider: 'fb1', model: 'fb1-m' }],
    },
  })
  const liveMig = migrateConfig(liveCfg)
  assert.equal(liveMig.migrated, true)
  assert.deepEqual(liveMig.config.llm.defaultModel, { provider: 'deepseek', model: 'deepseek-chat', maxTokens: 256 })
  assert.deepEqual(liveMig.config.llm.fallbackModels, [{ provider: 'fb1', model: 'fb1-m', maxTokens: 160 }])
  assert.equal(JSON.stringify(liveMig.config.llm).includes('[object Object]'), false)

  // 空白字符串不得被当成已配置
  const blankCfg = migrateConfig({
    schemaVersion: CONFIG_SCHEMA_VERSION,
    llm: { defaultModel: { provider: '   ', model: '   ' } },
    snapshot: { model: { provider: 'legacy', model: 'legacy-m' } },
  })
  assert.deepEqual(blankCfg.config.llm.defaultModel, { provider: 'legacy', model: 'legacy-m' })
})

test('A1a: projectManasSediment 只读零打分零向量零路径，跨期定性偏移准确，严格拒绝非法日期与非数值字段', () => {
  assert.equal(projectManasSediment(null), null)
  assert.equal(projectManasSediment({ cycleDate: 'bad', postureCentroid: [0, 0, 0, 0, 0, 0] }), null)
  assert.equal(projectManasSediment({ cycleDate: '2026-99-99', postureCentroid: [0, 0, 0, 0, 0, 0] }), null)
  assert.equal(projectManasSediment({ cycleDate: '2026-02-30', postureCentroid: [0, 0, 0, 0, 0, 0] }), null)
  assert.equal(projectManasSediment({ cycleDate: '2026-12-20', postureCentroid: [0, 1] }), null)
  assert.equal(projectManasSediment({ cycleDate: '2026-12-20', postureCentroid: [null, 0, 0, 0, 0, 0] }), null)
  assert.equal(projectManasSediment({ cycleDate: '2026-12-20', postureCentroid: [true, 0, 0, 0, 0, 0] }), null)

  // 非数值 postureSpread（null/bool）应回落中性 0.45，不得误判成「澄明定相」
  const nullSpread = projectManasSediment({
    cycleDate: '2026-12-20',
    postureCentroid: [0, 0, 0, 0, 0, 0],
    postureSpread: [null, null, null, null, null, null],
  })
  assert.ok(nullSpread.totalObservation.includes('柔顺演化'))

  const prev = {
    cycleDate: '2026-12-15',
    postureCentroid: [0.0, 0.0, 0.1, 0.0, 0.0, 0.0],
    postureSpread: [0.4, 0.4, 0.4, 0.4, 0.4, 0.4],
  }
  const cur = {
    cycleDate: '2026-12-20',
    postureCentroid: [0.22, -0.1, 0.62, 0.3, 0.0, -0.05],
    postureSpread: [0.25, 0.28, 0.22, 0.3, 0.26, 0.25],
    fieldCentroid: new Array(1024).fill(0.03125),
    secretPath: 'C:\\Users\\demo\\secret.json',
  }
  const curCopy = JSON.stringify(cur)
  const out = projectManasSediment(cur, prev)
  assert.equal(JSON.stringify(cur), curCopy, '严禁修改原始沉淀对象')
  assert.equal(out.date, '2026-12-20')
  assert.equal(out.source, 'latent')
  assert.equal(out.questions.length, POSTURE_AXES.length)
  assert.ok(out.totalObservation.includes('澄明定相'))
  assert.ok(out.totalObservation.includes('较上一周期'))
  const serialized = JSON.stringify(out)
  assert.equal(/fieldCentroid|secretPath|C:\\Users|0\.62|0\.22|%/.test(serialized), false, '严禁泄露向量/路径/数值评分/百分比')
})

test('A1a: buildPresenceView 双源合并（manas-latent 优先 + legacy manas 只读回退 + 坏 JSON 容错）', () => {
  const dir = mkTmp('arupa-a1a-presence-')
  try {
    const manasLatent = join(dir, 'manas-latent')
    const manasLegacy = join(dir, 'manas')
    mkdirSync(manasLatent, { recursive: true })
    mkdirSync(manasLegacy, { recursive: true })

    writeFileSync(join(manasLegacy, '2026-12-01.json'), JSON.stringify({
      evolution_anchor: '旧周期锚点',
      total_observation: '旧周期总结',
      六问: { q1_本体: '旧本体答复' },
    }))
    writeFileSync(join(manasLegacy, '2026-12-10.json'), JSON.stringify({
      evolution_anchor: '会被覆盖的旧同日锚点',
      total_observation: '旧同日总结',
      六问: { q1_本体: '旧同日本体' },
    }))
    writeFileSync(join(manasLatent, '2026-12-10.json'), JSON.stringify({
      cycleDate: '2026-12-10',
      postureCentroid: [0.3, 0.0, 0.45, 0.2, 0.0, 0.0],
      postureSpread: [0.25, 0.25, 0.25, 0.25, 0.25, 0.25],
    }))
    writeFileSync(join(manasLatent, '2026-12-15.json'), JSON.stringify({
      cycleDate: '2026-12-15',
      postureCentroid: [0.1, 0.0, 0.72, 0.2, 0.0, 0.0],
      postureSpread: [0.22, 0.24, 0.2, 0.26, 0.22, 0.25],
    }))
    writeFileSync(join(manasLatent, '2026-12-12.json'), '{broken json')
    // 回归 P1-4：坏中间对象（合法 JSON 但无有效 6D postureCentroid）、文件名与 cycleDate 不匹配、超大文件均不得污染 prevSedimentRecord 或挤占 maxCycles
    writeFileSync(join(manasLatent, '2026-12-13.json'), JSON.stringify({ cycleDate: '2026-12-13', postureCentroid: 'bad' }))
    writeFileSync(join(manasLatent, '2026-12-14.json'), JSON.stringify({
      cycleDate: '2026-12-01', // 与文件名不一致 -> 拒收
      postureCentroid: [0, 0, 0, 0, 0, 0],
    }))
    writeFileSync(join(manasLatent, '2026-12-11.json'), ' '.repeat(300 * 1024)) // >256KB -> 拒收

    const latentOnly = readLatentManasCycles(manasLatent)
    assert.equal(latentOnly.length, 2, '坏 JSON / 坏对象 / 日期不匹配 / 超大文件必须静默跳过')
    assert.equal(latentOnly[0].date, '2026-12-15')
    assert.equal(latentOnly[1].date, '2026-12-10')
    assert.ok(latentOnly[0].totalObservation.includes('较上一周期'))
    assert.ok(latentOnly[0].totalObservation.includes('共在'), '坏中间记录不得截断 2026-12-15 与 2026-12-10 的跨期比较')

    const view = buildPresenceView({ manasData: dir }, { maxCycles: 10 })
    assert.deepEqual(view.cycles.map((c) => c.date), ['2026-12-15', '2026-12-10', '2026-12-01'])
    assert.equal(view.cycles[0].source, 'latent')
    assert.equal(view.cycles[1].source, 'latent', '同日期必须以 manas-latent 为准')
    assert.equal(view.cycles[2].evolutionAnchor, '旧周期锚点', '历史 legacy manas 必须只读保留')
    // 全视图隐私与无评分校验
    const viewStr = JSON.stringify(view)
    assert.equal(/fieldCentroid|postureCentroid|0\.72|0\.45|%/.test(viewStr), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('A1a: collectSeeds 支持停用 SNAPSHOT_LATEST.md 活跃消费且保留默认兼容', () => {
  const dir = mkTmp('arupa-a1a-themes-')
  try {
    const snap = join(dir, 'SNAPSHOT_LATEST.md')
    writeFileSync(snap, [
      '# SNAPSHOT_LATEST.md',
      '',
      '## 住相',
      '```',
      '此刻平稳倾听',
      '```',
      '',
      '## 六问摘要',
      '- **Q1 本体**：稳',
      '',
      '## 元信息',
      '- 演化锚点：从容对话',
    ].join('\n'))
    const paths = { vault: join(dir, 'VAULT'), snapshotLatest: snap }
    const withLegacy = collectSeeds(paths, { includeLegacySnapshot: true })
    assert.ok(withLegacy.snapshot, 'includeLegacySnapshot=true 应保持读取')
    const withoutLegacy = collectSeeds(paths, { includeLegacySnapshot: false })
    assert.equal(withoutLegacy.snapshot, null, 'includeLegacySnapshot=false 应彻底跳过 SNAPSHOT_LATEST.md')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('A1a/A1b: obsession-prep.js 独立纯模块无 gather/stash 依赖，且 prep_clue 工具契约完备', async () => {
  const src = readFileSync(join(ROOT, 'lib', 'proactive', 'obsession-prep.js'), 'utf8')
  assert.equal(/from\s+['"]\.\/(?:gather|stash)\.js['"]/.test(src), false, '不得反向依赖 gather/stash')
  assert.equal(existsSync(join(ROOT, 'lib', 'proactive', 'gather.js')), false, 'gather.js 应已物理退役')
  assert.equal(existsSync(join(ROOT, 'lib', 'proactive', 'stash.js')), false, 'stash.js 应已物理退役')
  const msg = buildObsessionPrepInstruction({ anchorCue: '周末去看海', guidance: '轻声带过' })
  assert.ok(msg.includes('周末去看海'))
  assert.ok(msg.includes('轻声带过'))
  assert.ok(msg.includes(PREP_CLUE_TOOL), '指令应指向专用 prep_clue 工具')
  assert.ok(msg.includes('prep:clue'), '指令应保留 prep:clue 来源标记')
  assert.equal(/psi|ψ|执念|obsession|theta|得分|分数/i.test(msg), false, '指令不得泄漏内部工程术语')
  assert.equal(msg.includes('memory_remember'), false, '不得错误指令写入事实记忆库 memory_remember')

  // 工具注册、参数校验与 prep:clue 回调透传（匹配 latentRuntime.recordObsessionNote 真实返回形状 { appended, obsession }）
  const notes = []
  let nextResult = { appended: true }
  const reg = new Map()
  assert.equal(mountPrepClueTool({ register: (d) => reg.set(d.name, d) }, {}), false, '缺 onNote 不注册')
  const ok = mountPrepClueTool(
    { register: (d) => reg.set(d.name, d) },
    { onNote: (n) => { notes.push(n); return nextResult } },
  )
  assert.equal(ok, true)
  const tool = reg.get(PREP_CLUE_TOOL)
  assert.ok(tool)
  assert.equal(tool.parameters.additionalProperties, false)
  assert.deepEqual(tool.parameters.required, ['clue'])
  assert.deepEqual(tool.parameters.properties.source.enum, ['prep:clue'])
  assert.deepEqual(await tool.execute({ clue: '  【周末】\n去看海  ', source: 'prep:clue' }), { ok: true, reason: 'recorded' })
  assert.equal(notes.length, 1)
  assert.equal(notes[0].source, 'prep:clue')
  assert.equal(notes[0].countAttempt, false)
  assert.equal(notes[0].text, '周末 去看海')
  nextResult = { appended: false }
  assert.deepEqual(await tool.execute({ clue: '重复或拒收线索', source: 'prep:clue' }), { ok: false, reason: 'rejected' })
  nextResult = { appended: false, reason: 'notes-full' }
  assert.deepEqual(await tool.execute({ clue: '满额线索', source: 'prep:clue' }), { ok: false, reason: 'notes-full' })
  assert.deepEqual(await tool.execute({ clue: 'x', source: 'other' }), { ok: false, reason: 'invalid-source' })
  assert.deepEqual(await tool.execute({ clue: '   ' }), { ok: false, reason: 'empty-clue' })

  // 确认 proactive/index.js 在 markObsessionPrepAttempt 之前存在 isPrepToolReady 闸门
  const proactiveSrc = readFileSync(join(ROOT, 'lib', 'proactive', 'index.js'), 'utf8')
  const gateIdx = proactiveSrc.indexOf('cfg.isPrepToolReady()')
  const markIdx = proactiveSrc.indexOf('cfg.markObsessionPrepAttempt(')
  assert.ok(gateIdx > 0 && markIdx > gateIdx, 'maybePrepareObsession 必须先检查 isPrepToolReady 再标记尝试')
})

test('A1a: lint/pipeline.js 3 核心 phase (ingest/wiki/lint) 定义齐全时不报 missingDefined', async () => {
  const dir = mkTmp('arupa-a1a-lint-')
  try {
    const vault = join(dir, 'VAULT')
    const state = join(dir, 'state')
    mkdirSync(join(vault, '02-USER'), { recursive: true })
    mkdirSync(state, { recursive: true })
    const registry = join(dir, 'REGISTRY.json')
    writeFileSync(registry, JSON.stringify({
      phases: [{ phase: 'ingest' }, { phase: 'wiki' }, { phase: 'lint' }],
    }), 'utf8')
    const res = await runLintPipeline({
      paths: { vault, state, registry, rawConversations: join(dir, 'RAW') },
      now: new Date('2026-12-20T22:30:00+08:00'),
      semanticAlign: false,
      force: true,
    })
    assert.equal(res.phaseStatus.defined, 3)
    assert.deepEqual(res.phaseStatus.missingDefined, [], '缺少 reflect 不得再视为缺失')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
