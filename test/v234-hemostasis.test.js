/**
 * v2.3.4 只读止血回归测试：
 *   1. compileSeedManifold：核心域公平轮转防饥饿、projects 受限对比槽位、
 *      priorField 排除 projects 并按核心类质心加权（纯项目库兜底）。
 *   2. createLatentRuntime().getSemanticBridge()：跳过 projects 种子，不污染 Term-RI docCount/vocabSize。
 *   3. proactive collectSeeds / collectMaterial：动态扫描 02-USER/ 与 03-RELATIONSHIP/，
 *      跳过 _ 前缀、元文件、非 .md 与符号链接，保留 02-USER/梗.md 独立读取且不重复断言。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  LATENT_DIM,
  SEED_CATEGORIES,
  compileSeedManifold,
  cosineSimilarity,
  vectorNorm,
  isZeroVector,
} from '../lib/latent/index.js'
import { createLatentRuntime } from '../lib/latent-runtime.js'
import { collectSeeds, clearThemesCache } from '../lib/proactive/themes.js'
import { collectMaterial, listVaultAssertionFiles, clearMaterialCache } from '../lib/proactive/material.js'

function makeAssertionDoc(path, prefix, count) {
  const lines = ['---', '断言:']
  for (let i = 0; i < count; i++) {
    lines.push(`  - ${prefix}第${i}条独特性描述词汇_${i}_示例`)
  }
  lines.push('---', '')
  return { path, content: lines.join('\n') }
}

function makeManyDocs(dir, prefix, totalCount, perDoc = 20) {
  const docs = []
  let rem = totalCount
  let docIdx = 0
  while (rem > 0) {
    const n = Math.min(perDoc, rem)
    docs.push(makeAssertionDoc(`${dir}/${prefix}_${docIdx}.md`, `${prefix}_${docIdx}_`, n))
    rem -= n
    docIdx++
  }
  return docs
}

test('compileSeedManifold：05-PROJECTS 不拉偏 priorField，但保留非零 projects 质心', () => {
  const coreDocs = [
    ...makeManyDocs('01-IDENTITY', '身份锚点', 6),
    ...makeManyDocs('03-RELATIONSHIP', '共在默契', 6),
    ...makeManyDocs('04-INSIGHTS', '深层洞察', 4),
    ...makeManyDocs('02-USER', '用户习惯', 6),
  ]
  const projDocs = makeManyDocs('05-PROJECTS', '编译器任务流水账', 20)

  const withoutProj = compileSeedManifold(coreDocs)
  const withProj = compileSeedManifold([...coreDocs, ...projDocs])

  assert.ok(withProj.counts.projects > 0, 'projects 质心仍应保留用于任务对比')
  assert.equal(isZeroVector(withProj.categoryCentroids.projects), false)
  assert.ok(Math.abs(vectorNorm(withProj.priorField) - 1) < 1e-9)
  assert.ok(
    cosineSimilarity(withProj.priorField, withoutProj.priorField) > 0.999999,
    '有核心种子时，加入 projects 不应改变 priorField',
  )
})

test('compileSeedManifold：纯 05-PROJECTS 库优雅兜底（突破 16 限制），空库与极小 maxSeeds 边界安全', () => {
  const projOnly = compileSeedManifold(makeManyDocs('05-PROJECTS', '纯项目实验', 24))
  assert.equal(projOnly.counts.projects, 24, '纯项目库不应误用 max(16, floor(maxSeeds/8)) 截断')
  assert.equal(projOnly.seedCount, 24)
  assert.ok(Math.abs(vectorNorm(projOnly.priorField) - 1) < 1e-9)
  assert.ok(cosineSimilarity(projOnly.priorField, projOnly.categoryCentroids.projects) > 0.999999)

  const projOnlyCapped = compileSeedManifold(makeManyDocs('05-PROJECTS', '纯项目上限', 40), { maxSeeds: 32 })
  assert.equal(projOnlyCapped.counts.projects, 32)
  assert.equal(projOnlyCapped.seedCount, 32)

  const empty = compileSeedManifold([])
  assert.equal(empty.seedCount, 0)
  assert.equal(isZeroVector(empty.priorField), true)

  const tiny = compileSeedManifold(
    [...makeManyDocs('01-IDENTITY', '身份微集', 10), ...makeManyDocs('05-PROJECTS', '项目微集', 20)],
    { maxSeeds: 12 },
  )
  assert.ok(tiny.seedCount <= 12)
})

test('compileSeedManifold：maxSeeds 下核心域公平轮转零饥饿，且 projects 真实触发 cap 截断', () => {
  // 1) 核心超过 maxSeeds：轮转保障 identity / relationship / insights / other 零饥饿
  const fullCoreDocs = [
    ...makeManyDocs('02-USER', '用户高频偏好', 200),
    ...makeManyDocs('01-IDENTITY', '身份边界', 20),
    ...makeManyDocs('03-RELATIONSHIP', '关系弧线', 20),
    ...makeManyDocs('04-INSIGHTS', '认知模型', 20),
    ...makeManyDocs('misc', '其他散记', 20),
    ...makeManyDocs('05-PROJECTS', '工程进度', 100),
  ]
  const manifold = compileSeedManifold(fullCoreDocs, { maxSeeds: 128 })
  assert.equal(manifold.seedCount, 128)
  assert.equal(manifold.counts.identity, 20, '01-IDENTITY 不应被大目录饿死')
  assert.equal(manifold.counts.relationship, 20, '03-RELATIONSHIP 不应被大目录饿死')
  assert.equal(manifold.counts.insights, 20, '04-INSIGHTS 不应被大目录饿死')
  assert.equal(manifold.counts.other, 20, 'other 域应参与公平轮转')
  assert.equal(manifold.counts.projects, 0)
  for (const cat of SEED_CATEGORIES) {
    assert.equal(manifold.categoryCentroids[cat].length, LATENT_DIM)
  }

  // 2) 核心未占满时，projects 真实触发 max(16, floor(maxSeeds/8)) 截断
  const cap128 = compileSeedManifold(
    [...makeManyDocs('01-IDENTITY', '核', 60), ...makeManyDocs('05-PROJECTS', '项', 40)],
    { maxSeeds: 128 },
  )
  assert.equal(cap128.counts.identity, 60)
  assert.equal(cap128.counts.projects, 16, 'maxSeeds=128 时 projects 应精确截断在 16')
  assert.equal(cap128.seedCount, 76)

  const cap256 = compileSeedManifold(
    [...makeManyDocs('01-IDENTITY', '核二', 100), ...makeManyDocs('05-PROJECTS', '项二', 60)],
    { maxSeeds: 256 },
  )
  assert.equal(cap256.counts.identity, 100)
  assert.equal(cap256.counts.projects, 32, 'maxSeeds=256 时 projects 应精确截断在 32')
  assert.equal(cap256.seedCount, 132)
})

test('compileSeedManifold：priorField 按核心类别质心加权，不被原始条数淹没', () => {
  const docs = [
    ...makeManyDocs('02-USER', '日常偏好条目', 80),
    ...makeManyDocs('01-IDENTITY', '核心身份锚点', 10),
  ]
  const manifold = compileSeedManifold(docs)
  assert.equal(manifold.counts.user, 80)
  assert.equal(manifold.counts.identity, 10)
  const simId = cosineSimilarity(manifold.priorField, manifold.categoryCentroids.identity)
  const simUser = cosineSimilarity(manifold.priorField, manifold.categoryCentroids.user)
  assert.ok(
    simId > simUser,
    `identity 权重 1.0 应大于 user 0.6（实际 simId=${simId.toFixed(4)}, simUser=${simUser.toFixed(4)}）`,
  )
})

test('getSemanticBridge：新增 05-PROJECTS 文件不改变 Term-RI docCount / vocabSize', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arupa-v234-bridge-'))
  try {
    const vault = join(dir, 'VAULT')
    const state = join(dir, 'state')
    mkdirSync(join(vault, '01-IDENTITY'), { recursive: true })
    mkdirSync(join(vault, '05-PROJECTS'), { recursive: true })
    mkdirSync(state, { recursive: true })

    writeFileSync(
      join(vault, '01-IDENTITY', 'core-seed.md'),
      '---\n断言:\n  - 保持克制清晰的工程表达\n  - 遇事优先验证实证\n---\n',
      'utf8',
    )

    const rt = createLatentRuntime({
      paths: { vault, state, dataRoot: dir },
      vaultDir: vault,
      getMode: () => 'active',
      isSemanticBridgeEnabled: () => true,
      getActiveFactDocs: () => [
        '桂花乌龙 茶馆 散步 秋天',
        '手冲 耶加雪菲 咖啡 花香',
      ],
      getActiveFactRevision: () => 'rev-1',
    })

    const b1 = rt.getSemanticBridge({ force: true })
    assert.ok(b1 && b1.docCount > 0)

    writeFileSync(
      join(vault, '05-PROJECTS', 'pipeline-work.md'),
      '---\n断言:\n  - 重构编译器词法状态机提升吞吐率\n  - 迁移容器镜像仓库与流水线\n---\n',
      'utf8',
    )

    const b2 = rt.getSemanticBridge({ force: true })
    assert.ok(rt.getSeedManifold().counts.projects > 0, '确认 05-PROJECTS/pipeline-work.md 已实际刷新载入 seedManifold')
    assert.equal(b2.docCount, b1.docCount, 'projects 种子不应进入 Term-RI docCount')
    assert.equal(b2.vocabSize, b1.vocabSize, 'projects 种子不应污染 Term-RI vocabSize')
    rt.dispose?.()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('proactive collectSeeds / collectMaterial：动态通扫 02-USER 与 03-RELATIONSHIP，跳过元文件/模板/软链且不重复梗', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arupa-v234-proactive-'))
  try {
    clearMaterialCache()
    clearThemesCache()
    const vault = join(dir, 'VAULT')
    const raw = join(dir, 'RAW')
    const userDir = join(vault, '02-USER')
    const relDir = join(vault, '03-RELATIONSHIP')
    mkdirSync(userDir, { recursive: true })
    mkdirSync(relDir, { recursive: true })
    mkdirSync(raw, { recursive: true })

    // 非硬编码自定义文件名
    writeFileSync(join(userDir, 'custom-pref.md'), '---\n断言:\n  - 喜欢在雨夜泡热红茶\n---\n', 'utf8')
    writeFileSync(join(relDir, 'seed-bond.md'), '---\n断言:\n  - 习惯用简短的暗号确认收工\n---\n', 'utf8')

    // 梗页（只应走 readJokes / ourJokes，不应再从 assertions 重复读）
    writeFileSync(
      join(userDir, '梗.md'),
      '---\n断言:\n  - 梗页frontmatter断言不应重复进入notes\n---\n\n## 当前已知的梗\n## 2026-12-01 - 窗边橘猫\n每次雨天都会探头。\n',
      'utf8',
    )

    // 应跳过的噪声文件
    writeFileSync(join(userDir, '_template.md'), '---\n断言:\n  - 模板断言不得读取\n---\n', 'utf8')
    writeFileSync(join(relDir, '00-INDEX.md'), '---\n断言:\n  - 索引断言不得读取\n---\n', 'utf8')
    writeFileSync(join(relDir, 'notes.txt'), '---\n断言:\n  - 非md断言不得读取\n---\n', 'utf8')

    const secretTarget = join(dir, 'secret.md')
    writeFileSync(secretTarget, '---\n断言:\n  - 越界软链断言不得读取\n---\n', 'utf8')
    let symlinkCreated = false
    try {
      symlinkSync(secretTarget, join(relDir, 'linked.md'))
      symlinkCreated = true
    } catch {
      // Windows 非管理员可能不允许创建文件符号链接
    }

    const paths = { vault, raw, dataRoot: dir }
    const { seeds } = collectSeeds(paths)
    const mat = collectMaterial(paths, 3)

    assert.ok(seeds.some((s) => s.source === 'wiki:02-USER/custom-pref.md' && s.seed.includes('雨夜泡热红茶')))
    assert.ok(seeds.some((s) => s.source === 'wiki:03-RELATIONSHIP/seed-bond.md' && s.seed.includes('暗号确认收工')))
    assert.ok(seeds.some((s) => s.source === 'wiki:02-USER/梗' && s.seed.includes('窗边橘猫')))
    assert.ok(!seeds.some((s) => s.seed.includes('梗页frontmatter断言不应重复')))
    assert.ok(!seeds.some((s) => s.seed.includes('模板断言不得读取')))
    assert.ok(!seeds.some((s) => s.seed.includes('索引断言不得读取')))
    assert.ok(!seeds.some((s) => s.seed.includes('非md断言不得读取')))
    if (symlinkCreated) {
      assert.ok(!seeds.some((s) => s.seed.includes('越界软链断言不得读取')))
    }

    assert.ok(mat && mat.hasContent)
    assert.ok(mat.notes.some((n) => n.includes('雨夜泡热红茶')))
    assert.ok(mat.notes.some((n) => n.includes('暗号确认收工')))
    assert.ok(!mat.notes.some((n) => n.includes('梗页frontmatter断言不应重复')))
    assert.ok(!mat.notes.some((n) => n.includes('模板断言不得读取')))
    assert.ok(!mat.notes.some((n) => n.includes('索引断言不得读取')))
    assert.ok(!mat.notes.some((n) => n.includes('非md断言不得读取')))
    if (symlinkCreated) {
      assert.ok(!mat.notes.some((n) => n.includes('越界软链断言不得读取')))
    }
    assert.ok(mat.jokes.some((j) => j.includes('窗边橘猫')))

    // listVaultAssertionFiles 安全与边界：路径穿越、非数组 excludeNames、大小写 .MD、目录软链/junction 与 32 文件上限
    assert.deepEqual(listVaultAssertionFiles(vault, '../secret'), [])
    assert.deepEqual(listVaultAssertionFiles(vault, '02-USER/../../other'), [])
    assert.deepEqual(listVaultAssertionFiles(vault, '02-USER/nested'), [])
    assert.deepEqual(listVaultAssertionFiles(vault, '/etc'), [])
    assert.deepEqual(listVaultAssertionFiles(vault, '..'), [])

    writeFileSync(join(relDir, 'UPPER.MD'), '---\n断言:\n  - 大写后缀应可读取\n---\n', 'utf8')
    const relList = listVaultAssertionFiles(vault, '03-RELATIONSHIP', 'not-an-array')
    assert.ok(relList.some((f) => f.name === 'UPPER.MD'))
    const relExcl = listVaultAssertionFiles(vault, '03-RELATIONSHIP', ['upper.md'])
    assert.ok(!relExcl.some((f) => f.name === 'UPPER.MD'))

    const outsideDir = join(dir, 'outside-dir')
    mkdirSync(outsideDir, { recursive: true })
    writeFileSync(join(outsideDir, 'leak.md'), '---\n断言:\n  - 越界目录软链不得读取\n---\n', 'utf8')
    let dirLinkCreated = false
    try {
      symlinkSync(outsideDir, join(vault, '04-LINK'), 'junction')
      dirLinkCreated = true
    } catch {
      try {
        symlinkSync(outsideDir, join(vault, '04-LINK'), 'dir')
        dirLinkCreated = true
      } catch { /* host disallowed */ }
    }
    if (dirLinkCreated) {
      assert.deepEqual(listVaultAssertionFiles(vault, '04-LINK'), [])
    }

    const capDir = join(vault, '09-CAP')
    mkdirSync(capDir, { recursive: true })
    for (let i = 0; i < 35; i++) {
      writeFileSync(join(capDir, `p-${String(i).padStart(2, '0')}.md`), '---\n断言:\n  - 样本\n---\n', 'utf8')
    }
    const cappedList = listVaultAssertionFiles(vault, '09-CAP')
    assert.equal(cappedList.length, 32, '单目录扫描上限应精确为 32')
    assert.equal(cappedList[0].name, 'p-00.md')
    assert.equal(cappedList[31].name, 'p-31.md')
  } finally {
    clearMaterialCache()
    clearThemesCache()
    rmSync(dir, { recursive: true, force: true })
  }
})
