/**
 * Phase 3.0-A3 · 1 核 3 域双布局兼容 + 零损安全迁移与回滚测试（A3.1 – A3.14）
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import {
  PACKAGE_ROOT,
  V3_WIKI_DIRS,
  V2_VAULT_DIRS,
  resolvePaths,
  resolveActiveWikiLayout,
} from '../lib/paths.js'
import { parseWikiSeedDocument } from '../lib/latent/seeds.js'
import { buildWikiView, computeWikiViewFingerprint } from '../lib/presence.js'
import { createLatentEngine } from '../lib/latent-engine.js'
import { collectMaterial, clearMaterialCache } from '../lib/proactive/material.js'
import { collectSeeds, clearThemesCache } from '../lib/proactive/themes.js'
import { normalizeTargetPath, parseWikiJson, buildWikiPrompt } from '../lib/wiki/schema.js'
import { runWikiPipeline } from '../lib/wiki/pipeline.js'
import { runLintPipeline } from '../lib/lint/pipeline.js'
import { ageWikiPage } from '../lib/lint/aging.js'
import {
  MIGRATION_MANIFEST_VERSION,
  planMigration,
  applyMigration,
  rollbackMigration,
} from '../lib/migrate.js'

function writeFile(filePath, content) {
  mkdirSync(join(filePath, '..'), { recursive: true })
  writeFileSync(filePath, content, 'utf8')
}

function snapshotTreeHashes(rootDir, baseRel = '', out = {}) {
  const entries = readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const e of entries) {
    const full = join(rootDir, e.name)
    const rel = baseRel ? `${baseRel}/${e.name}` : e.name
    if (e.isDirectory()) {
      snapshotTreeHashes(full, rel, out)
    } else if (e.isFile()) {
      out[rel] = createHash('sha256').update(readFileSync(full)).digest('hex')
    }
  }
  return out
}

function makeTempDir(prefix = 'arupa-a3-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

function tryCreateDirSymlink(target, linkPath) {
  try {
    symlinkSync(target, linkPath, 'dir')
    return true
  } catch (err) {
    if (err?.code === 'EPERM' || err?.code === 'EACCES') return false
    throw err
  }
}

function tryCreateDirJunction(target, linkPath) {
  try {
    symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
    return true
  } catch (err) {
    if (err?.code === 'EPERM' || err?.code === 'EACCES') return false
    throw err
  }
}

function seedV2DataRoot(root) {
  writeFile(join(root, 'IDENTITY', 'IDENTITY.md'), '# 身份\n冷静可靠的协作伙伴，坚持客观与边界。\n')
  writeFile(join(root, 'IDENTITY', 'SOUL.md'), '# 灵魂\n不迎合、不伪装、保留可复盘的真实判断。\n')
  writeFile(
    join(root, 'VAULT', '01-IDENTITY', '人格准则.md'),
    '---\n类型: wiki\n分类: 01-IDENTITY\n状态: active\n重要度: 0.9\n更新: 2026-12-01\n最后强化: 2026-12-01\n强化次数: 2\n生存天数: 730\n遗忘阶段: 0\n断言:\n  - 坚持客观事实优先于迎合措辞\n---\n\n# 人格准则\n\n核心边界。\n',
  )
  // Intentionally same filename in 02-USER and 03-RELATIONSHIP to test prefix collision safety!
  writeFile(
    join(root, 'VAULT', '02-USER', '偏好.md'),
    '---\n类型: wiki\n分类: 02-USER\n状态: active\n重要度: 0.7\n更新: 2026-12-01\n最后强化: 2026-12-01\n强化次数: 1\n生存天数: 365\n遗忘阶段: 0\n断言:\n  - 用户喜欢简洁直接的表达方式\n出处:\n  - RAW/conversations/2026-12-01\n---\n\n# 偏好（用户）\n\n简洁。\n',
  )
  writeFile(
    join(root, 'VAULT', '03-RELATIONSHIP', '偏好.md'),
    '---\n类型: wiki\n分类: 03-RELATIONSHIP\n状态: active\n重要度: 0.8\n更新: 2026-12-01\n最后强化: 2026-12-01\n强化次数: 3\n生存天数: 180\n遗忘阶段: 0\n断言:\n  - 协作中直接指出问题反而更能建立信任\n---\n\n# 偏好（关系）\n\n坦诚。\n',
  )
  writeFile(
    join(root, 'VAULT', '02-USER', '梗.md'),
    '---\n类型: wiki\n分类: 02-USER\n---\n\n## 当前已知的梗\n\n## 2026-12-01 - 暗房胶片约定\n\n聊起冲卷就惦记显影时间。\n',
  )
  writeFile(
    join(root, 'VAULT', '04-INSIGHTS', '节律洞察.md'),
    '---\n类型: wiki\n分类: 04-INSIGHTS\n状态: active\n重要度: 0.6\n更新: 2026-12-01\n最后强化: 2026-12-01\n强化次数: 0\n生存天数: 90\n遗忘阶段: 0\n断言:\n  - 长沉默后的首句通常携带更高的上下文权重\n---\n\n# 节律洞察\n\n节律。\n',
  )
  writeFile(join(root, 'VAULT', '05-PROJECTS', '旧项目.md'), '# 旧项目\n已迁回 SQLite。\n')
  writeFile(join(root, 'VAULT', '00-INDEX.md'), '# 00-INDEX\n')
  writeFile(join(root, 'VAULT', '06-SCHEMA.md'), '# 06-SCHEMA\n')
  writeFile(join(root, 'VAULT', '07-INDEX.md'), '# 07-INDEX\n- [[01-IDENTITY/人格准则]]\n')
  writeFile(join(root, 'VAULT', '08-LOGS.md'), '## [2026-12-01 22:00+08:00] wiki\nlegacy log entry\n')
  writeFile(join(root, 'RAW', 'conversations', '2026-12-24.md'), '# 2026-12-24\n\n## 用户提到的新偏好/习惯/梗\n- 喜欢安静专注的夜晚\n')
  writeFile(join(root, 'RUNTIME', 'memory', 'memory.db'), 'SQLITE-DUMMY-BYTES-V4')
  writeFile(join(root, 'RUNTIME', 'state', 'latent-state.json'), JSON.stringify({ version: 2, turnCount: 42 }))
  writeFile(join(root, 'RUNTIME', 'state', 'latent-events.ndjson'), '{"type":"turn"}\n')
  writeFile(join(root, 'RUNTIME', 'manas-system', 'data', 'manas-latent', '2026-12-20.json'), '{"cycleDate":"2026-12-20"}\n')
}

test('A3.1: resolvePaths & resolveActiveWikiLayout — v3 优先、v2 只读回退与 symlink 拒绝', () => {
  const root = makeTempDir()
  const outside = makeTempDir('arupa-a3-out-')
  try {
    const paths = resolvePaths({ dataRoot: root })
    assert.equal(paths.coreMd, join(root, 'IDENTITY', 'CORE.md'))
    assert.equal(paths.wiki, join(root, 'WIKI'))
    assert.deepEqual(paths.wikiDomains, {
      self: join(root, 'WIKI', '01-SELF'),
      bond: join(root, 'WIKI', '02-BOND'),
      insights: join(root, 'WIKI', '03-INSIGHTS'),
    })
    assert.equal(paths.archive, join(root, 'ARCHIVE'))
    assert.deepEqual(V3_WIKI_DIRS, ['01-SELF', '02-BOND', '03-INSIGHTS'])
    assert.deepEqual(V2_VAULT_DIRS, ['01-IDENTITY', '02-USER', '03-RELATIONSHIP', '04-INSIGHTS', '05-PROJECTS'])

    // Empty root falls back to v2
    let active = resolveActiveWikiLayout(paths)
    assert.equal(active.layout, 'v2')
    assert.equal(active.rootDir, paths.vault)

    // Populated VAULT only -> v2
    writeFile(join(root, 'VAULT', '01-IDENTITY', 'a.md'), '# a\n')
    active = resolveActiveWikiLayout(root)
    assert.equal(active.layout, 'v2')
    assert.deepEqual(active.bondDirs, ['02-USER', '03-RELATIONSHIP'])

    // Adding WIKI/01-SELF flips precedence to v3
    mkdirSync(join(root, 'WIKI', '01-SELF'), { recursive: true })
    active = resolveActiveWikiLayout(paths)
    assert.equal(active.layout, 'v3')
    assert.equal(active.rootDir, paths.wiki)
    assert.deepEqual(active.dirs, ['01-SELF', '02-BOND', '03-INSIGHTS'])
    assert.deepEqual(active.bondDirs, ['02-BOND'])

    // Symlink WIKI/ must be rejected and fall back to v2
    rmSync(join(root, 'WIKI'), { recursive: true, force: true })
    mkdirSync(join(outside, '01-SELF'), { recursive: true })
    if (tryCreateDirSymlink(outside, join(root, 'WIKI'))) {
      active = resolveActiveWikiLayout(paths)
      assert.equal(active.layout, 'v2', 'symlink WIKI/ 不得被当作有效 v3 布局')
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('A3.2: seeds v3 映射 + presence buildWikiView/fp + LatentEngine refreshVault 切换 WIKI', () => {
  const root = makeTempDir()
  try {
    const s1 = parseWikiSeedDocument({ path: '01-SELF/核心.md', content: '---\n断言:\n  - 保持克制与客观\n---\n' })
    const s2 = parseWikiSeedDocument({ path: '02-BOND/默契.md', content: '---\n断言:\n  - 讨论代码时直奔证据\n---\n' })
    const s3 = parseWikiSeedDocument({ path: '03-INSIGHTS/观察.md', content: '---\n断言:\n  - 简化结构比堆叠参数更稳健\n---\n' })
    assert.equal(s1[0]?.category, 'identity')
    assert.equal(s2[0]?.category, 'relationship')
    assert.equal(s3[0]?.category, 'insights')

    const paths = resolvePaths({ dataRoot: root })
    writeFile(join(root, 'VAULT', '01-IDENTITY', 'v2.md'), '---\n断言:\n  - 旧版本身份锚点\n---\n# 旧身份\n旧内容。\n')
    const fpV2 = computeWikiViewFingerprint(paths)
    const viewV2 = buildWikiView(paths)
    assert.equal(viewV2.layout, 'v2')

    const engine = createLatentEngine({ paths, mode: 'active', enabled: true })
    const refV2 = engine.refreshVault({ force: true })
    assert.ok(refV2.seedCount >= 1)

    // Switch to v3 WIKI/ dynamically without restarting engine
    writeFile(join(root, 'IDENTITY', 'CORE.md'), '# CORE\n冷静客观。\n')
    writeFile(join(root, 'WIKI', '01-SELF', 'v3.md'), '---\n断言:\n  - 新三域身份锚点保持客观边界\n---\n# 新身份\n三域内容。\n')
    const fpV3 = computeWikiViewFingerprint(paths)
    assert.notEqual(fpV3, fpV2)
    const viewV3 = buildWikiView(paths)
    assert.equal(viewV3.layout, 'v3')
    assert.ok(viewV3.docs.some((d) => d.path === 'IDENTITY/CORE.md'))
    assert.ok(viewV3.docs.some((d) => d.path === '01-SELF/v3.md'))

    const refV3 = engine.refreshVault({ force: true })
    assert.ok(refV3.seedCount >= 1)
    assert.ok(
      refV3.seeds.some((s) => s.sourcePage === 'v3' && s.category === 'identity'),
      `切换到 WIKI/ 后 refreshVault({ force: true }) 必须编译 WIKI/01-SELF/v3.md: ${JSON.stringify(refV3.seeds)}`,
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
    clearMaterialCache()
    clearThemesCache()
  }
})

test('A3.3: proactive/material.js & themes.js v3 02-BOND 通扫（无硬编码梗.md）', () => {
  const root = makeTempDir()
  try {
    clearMaterialCache()
    clearThemesCache()
    const paths = resolvePaths({ dataRoot: root })
    // Put jokes & assertions inside an arbitrarily named file in WIKI/02-BOND/ (NOT 梗.md!)
    writeFile(
      join(root, 'WIKI', '02-BOND', 'rel__共享默契.md'),
      [
        '---',
        '类型: wiki',
        '分类: 02-BOND',
        '断言:',
        '  - 喜欢在晚饭后聊胶片冲卷细节',
        '---',
        '',
        '## 当前已知的梗',
        '',
        '## 2026-12-10 - 显影罐定时器',
        '',
        '总是把定影时间当成喝茶倒计时。',
        '',
      ].join('\n'),
    )
    mkdirSync(paths.rawConversations, { recursive: true })

    const mat = collectMaterial(paths, 3)
    assert.ok(mat && mat.hasContent)
    assert.ok(mat.jokes.some((j) => j.includes('显影罐定时器')), `应扫出任意文件名的 02-BOND 梗: ${JSON.stringify(mat.jokes)}`)
    assert.ok(mat.notes.some((n) => n.includes('胶片冲卷细节')), `应扫出 02-BOND 断言: ${JSON.stringify(mat.notes)}`)

    const { seeds } = collectSeeds(paths, { rawDays: 3 })
    assert.ok(seeds.some((s) => s.source === 'wiki:02-BOND/rel__共享默契.md' && (s.seed || '').includes('显影罐定时器')))
    assert.ok(seeds.some((s) => s.source === 'wiki:02-BOND/rel__共享默契.md' && (s.detail || '').includes('胶片冲卷细节')))
  } finally {
    rmSync(root, { recursive: true, force: true })
    clearMaterialCache()
    clearThemesCache()
  }
})

test('A3.4: wiki/lint v3 三域语义与报告落盘（不向 WIKI/ 写 07-INDEX/08-LOGS）', async () => {
  const root = makeTempDir()
  try {
    const paths = resolvePaths({ dataRoot: root })
    mkdirSync(paths.wikiDomains.self, { recursive: true })
    mkdirSync(paths.wikiDomains.bond, { recursive: true })
    mkdirSync(paths.wikiDomains.insights, { recursive: true })
    writeFile(
      join(paths.wikiDomains.self, '核心.md'),
      '---\n类型: wiki\n分类: 01-SELF\n状态: active\n重要度: 0.8\n更新: 2026-10-01\n最后强化: 2026-10-01\n强化次数: 1\n生存天数: 730\n遗忘阶段: 0\n断言:\n  - 保持清晰与克制\n---\n\n# 核心\n\n稳定边界。\n',
    )
    writeFile(join(paths.rawConversations, '2026-12-24.md'), '# 2026-12-24\n\n## 主题\n- 晚间复盘\n')

    // Schema v3 whitelist & degraded restriction
    assert.equal(normalizeTargetPath('01-SELF/核心', 'v3').ok, true)
    assert.equal(normalizeTargetPath('02-BOND/默契', 'v3').ok, true)
    assert.equal(normalizeTargetPath('03-INSIGHTS/观察', 'v3').ok, true)
    assert.equal(normalizeTargetPath('05-PROJECTS/旧项目', 'v3').ok, false)
    assert.equal(normalizeTargetPath('01-IDENTITY/旧', 'v3').ok, false)

    const promptV3 = buildWikiPrompt({ today: '2026-12-25', layout: 'v3', rawFiles: [], memories: [], existingPages: [] })
    assert.ok(promptV3.includes('01-SELF') && promptV3.includes('02-BOND') && promptV3.includes('03-INSIGHTS'))
    assert.ok(promptV3.includes('02-BOND/用户画像'), 'v3 prompt JSON 示例应使用 02-BOND/用户画像')
    assert.ok(!promptV3.includes('02-USER'), 'v3 prompt 不应残留 02-USER')
    assert.ok(!promptV3.includes('05-PROJECTS'))

    const parsedDegradedBlocked = parseWikiJson(
      JSON.stringify({
        actions: [{
          op: 'create', conflictClass: 'ADD', path: '01-SELF/新', title: '新',
          frontmatter: { 断言: ['测试断言'] }, body: '测试正文', sourceRefs: ['memory#1'],
        }],
      }),
      {
        layout: 'v3',
        today: '2026-12-25',
        memoryById: new Map([['1', { source_ref: 'RAW/x' }]]),
        degradedIds: new Set(['1']),
      },
    )
    assert.equal(parsedDegradedBlocked.actions.length, 0)
    assert.ok(parsedDegradedBlocked.rejected[0]?.reason?.includes('02-BOND/03-INSIGHTS'))

    const parsedDegradedOk = parseWikiJson(
      JSON.stringify({
        actions: [{
          op: 'create', conflictClass: 'ADD', path: '02-BOND/默契', title: '默契',
          frontmatter: { 断言: ['测试断言'] }, body: '测试正文', sourceRefs: ['memory#1'],
        }],
      }),
      {
        layout: 'v3',
        today: '2026-12-25',
        memoryById: new Map([['1', { source_ref: 'RAW/x' }]]),
        degradedIds: new Set(['1']),
      },
    )
    assert.equal(parsedDegradedOk.actions.length, 1)

    // runWikiPipeline on v3: creates pages in ALL 3 domains + appends to legacy no-fm page; verifies frontmatter 分类 & 生存天数
    writeFile(join(paths.wikiDomains.insights, '旧洞察.md'), '# 旧洞察\n\n还没有 frontmatter 的存量页。\n')
    const wikiRes = await runWikiPipeline({
      paths,
      force: true,
      now: new Date('2026-12-25T14:00:00Z'),
      llmCall: async () => JSON.stringify({
        actions: [
          {
            op: 'create',
            conflictClass: 'ADD',
            path: '01-SELF/自我页',
            title: '自我页',
            frontmatter: { 主题: '边界', 断言: ['保持冷静客观的协作边界'] },
            body: '稳定边界。',
            sourceRefs: ['[[RAW/conversations/2026-12-24]]'],
          },
          {
            op: 'create',
            conflictClass: 'ADD',
            path: '02-BOND/关系页',
            title: '关系页',
            frontmatter: { 主题: '节奏', 断言: ['对话注重证据与节奏'] },
            body: '双方都偏爱简洁、有实证的交流节奏。',
            sourceRefs: ['[[RAW/conversations/2026-12-24]]'],
          },
          {
            op: 'create',
            conflictClass: 'ADD',
            path: '03-INSIGHTS/洞察页',
            title: '洞察页',
            frontmatter: { 主题: '结构', 断言: ['简化结构优于堆叠参数'] },
            body: '结构精简更易验证。',
            sourceRefs: ['[[RAW/conversations/2026-12-24]]'],
          },
          {
            op: 'append',
            conflictClass: 'ADD',
            path: '03-INSIGHTS/旧洞察',
            frontmatter: { 主题: '存量洞察', 断言: ['无 frontmatter 存量页补齐时须写 V3 分类'] },
            sourceRefs: ['[[RAW/conversations/2026-12-24]]'],
          },
        ],
      }),
    })
    assert.equal(wikiRes.created.length, 3)
    assert.equal(wikiRes.appended.length, 1)
    const selfMd = readFileSync(join(paths.wikiDomains.self, '自我页.md'), 'utf8')
    const bondMd = readFileSync(join(paths.wikiDomains.bond, '关系页.md'), 'utf8')
    const insMd = readFileSync(join(paths.wikiDomains.insights, '洞察页.md'), 'utf8')
    const legacyInsMd = readFileSync(join(paths.wikiDomains.insights, '旧洞察.md'), 'utf8')
    assert.ok(selfMd.includes('分类: 01-SELF') && selfMd.includes('生存天数: 730'), selfMd)
    assert.ok(bondMd.includes('分类: 02-BOND') && bondMd.includes('生存天数: 180'), bondMd)
    assert.ok(insMd.includes('分类: 03-INSIGHTS') && insMd.includes('生存天数: 90'), insMd)
    assert.ok(legacyInsMd.includes('分类: 03-INSIGHTS') && legacyInsMd.includes('生存天数: 90'), legacyInsMd)
    assert.equal(existsSync(join(paths.wiki, '07-INDEX.md')), false, 'v3 不得在 WIKI/ 写入 07-INDEX.md')
    assert.equal(existsSync(join(paths.wiki, '08-LOGS.md')), false, 'v3 不得在 WIKI/ 写入 08-LOGS.md')
    assert.equal(existsSync(join(paths.state, 'wiki-report-latest.md')), true)

    // P2-2: migrated page in WIKI/02-BOND/ keeping legacy frontmatter 分类: 02-USER uses V3 02-BOND half-life=60 & TTL=180
    const agedV3 = ageWikiPage(
      { category: '02-USER', importance: 0.5, reinforcedCount: 0, lastReinforced: '2026-10-26', updated: '2026-06-01', ttlDays: NaN, status: 'active', forgetStage: 0 },
      '02-BOND',
      '2026-12-25',
    )
    const expectedImp60 = Math.round(Math.max(0.05, 0.5 * Math.exp(-60 / 60)) * 1000) / 1000
    assert.equal(agedV3.importance.to, expectedImp60, 'V3 目录 02-BOND 必须优先于旧 frontmatter 分类: 02-USER (halfLife=60)')
    assert.equal(agedV3.changes['状态'], 'dormant', 'V3 目录 02-BOND 默认 TTL=180，207 天应进入 dormant')
    const agedV2 = ageWikiPage(
      { category: '02-USER', importance: 0.5, reinforcedCount: 0, lastReinforced: '2026-10-26', updated: '2026-06-01', ttlDays: NaN, status: 'active', forgetStage: 0 },
      '02-USER',
      '2026-12-25',
    )
    const expectedImp90 = Math.round(Math.max(0.05, 0.5 * Math.exp(-60 / 90)) * 1000) / 1000
    assert.equal(agedV2.importance.to, expectedImp90, 'V2 目录仍保留 frontmatter 分类: 02-USER 口径 (halfLife=90)')
    assert.equal(agedV2.changes['状态'], 'active', 'V2 02-USER 默认 TTL=365，207 天仍为 active')

    // runLintPipeline on v3: ages 01-SELF/核心.md, writes state/lint-report-latest.md, NO 07-INDEX/08-LOGS in WIKI/
    const lintRes = await runLintPipeline({
      paths,
      force: true,
      semanticAlign: false,
      now: new Date('2026-12-25T14:30:00Z'),
    })
    assert.ok(lintRes.aged >= 1, `v3 01-SELF 页应被老化: aged=${lintRes.aged}`)
    assert.equal(existsSync(join(paths.wiki, '07-INDEX.md')), false)
    assert.equal(existsSync(join(paths.wiki, '08-LOGS.md')), false)
    assert.equal(existsSync(join(paths.state, 'lint-report-latest.md')), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('A3.5: planMigration 纯只读（0 写入）并拒绝 symlink 越界', () => {
  const root = makeTempDir()
  const outside = makeTempDir('arupa-a3-sym-')
  try {
    seedV2DataRoot(root)
    const before = snapshotTreeHashes(root)
    const plan = planMigration(root, { includeCorePreview: true })
    const after = snapshotTreeHashes(root)

    assert.equal(plan.version, MIGRATION_MANIFEST_VERSION)
    assert.equal(plan.detectedLayout, 'v2')
    assert.equal(plan.alreadyV3, false)
    assert.equal(plan.conflicts.length, 0)
    assert.equal(plan.coreAction, 'synthesize')
    assert.ok(plan.synthesizedCorePreview.length <= 200)
    assert.ok(plan.moves.some((m) => m.toRel === 'WIKI/02-BOND/user__偏好.md'))
    assert.ok(plan.moves.some((m) => m.toRel === 'WIKI/02-BOND/rel__偏好.md'))
    assert.ok(plan.archived.some((a) => a.fromRel === 'VAULT/05-PROJECTS/旧项目.md'))
    assert.deepEqual(after, before, 'planMigration 必须严格零写入')

    // Symlink inside VAULT/ must throw
    writeFile(join(outside, 'leak.md'), 'secret')
    if (tryCreateDirSymlink(outside, join(root, 'VAULT', '04-INSIGHTS', 'evil-link'))) {
      // listDirFilesSafe only rejects symlink files/dirs — verify top-level symlinked subdir in VAULT
      assert.throws(() => planMigration(root), /MIGRATION_SYMLINK_REJECTED/)
    } else if (tryCreateDirSymlink(outside, join(root, 'VAULT', 'evil-dir'))) {
      assert.throws(() => planMigration(root), /MIGRATION_SYMLINK_REJECTED/)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('A3.6: applyMigration 原地前缀合并、frontmatter 逐字节保真、CORE 合成与幂等', () => {
  const root = makeTempDir()
  try {
    seedV2DataRoot(root)
    const origUserPref = readFileSync(join(root, 'VAULT', '02-USER', '偏好.md'))
    const origRelPref = readFileSync(join(root, 'VAULT', '03-RELATIONSHIP', '偏好.md'))
    const origLogs = readFileSync(join(root, 'VAULT', '08-LOGS.md'))
    const origDb = readFileSync(join(root, 'RUNTIME', 'memory', 'memory.db'))

    const res = applyMigration(root, { now: Date.parse('2026-12-25T15:00:00Z') })
    assert.equal(res.status, 'migrated')
    assert.equal(res.coreSynthesized, true)
    assert.equal(existsSync(join(root, 'VAULT')), false, '原 VAULT 应迁入 ARCHIVE/VAULT-retired')
    assert.equal(existsSync(join(res.archiveDir, 'VAULT-retired')), true)
    assert.equal(existsSync(join(res.archiveDir, 'VAULT-backup')), true)
    assert.equal(existsSync(join(res.archiveDir, 'IDENTITY-backup')), true)

    // Byte-exact preservation including colliding filenames
    assert.deepEqual(readFileSync(join(root, 'WIKI', '02-BOND', 'user__偏好.md')), origUserPref)
    assert.deepEqual(readFileSync(join(root, 'WIKI', '02-BOND', 'rel__偏好.md')), origRelPref)
    assert.deepEqual(readFileSync(join(root, 'RUNTIME', 'state', 'legacy-08-logs.md')), origLogs)
    assert.deepEqual(readFileSync(join(root, 'RUNTIME', 'memory', 'memory.db')), origDb)

    const coreText = readFileSync(join(root, 'IDENTITY', 'CORE.md'), 'utf8')
    assert.ok(coreText.startsWith('# CORE') && coreText.length <= 200)

    // Idempotent second run
    const second = applyMigration(root)
    assert.equal(second.status, 'already-v3')
    assert.equal(second.noop, true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('A3.7: rollbackMigration 逐字节还原 + 篡改 SHA-256 与路径穿越拒收', () => {
  const root = makeTempDir()
  try {
    seedV2DataRoot(root)
    const origVaultHashes = snapshotTreeHashes(join(root, 'VAULT'))
    const origIdHashes = snapshotTreeHashes(join(root, 'IDENTITY'))

    const mig = applyMigration(root, { now: Date.parse('2026-12-25T15:05:00Z') })
    assert.equal(mig.status, 'migrated')

    // Reject traversal archiveRef without modifying live dirs
    assert.throws(() => rollbackMigration(root, '../escape'), /ROLLBACK_INVALID_ARCHIVE_REF/)
    assert.throws(() => rollbackMigration(root, 'a/b'), /ROLLBACK_INVALID_ARCHIVE_REF/)
    assert.equal(existsSync(join(root, 'WIKI')), true)

    // Tamper one backup file -> rollback must abort BEFORE moving WIKI/
    const backupFile = join(mig.archiveDir, 'VAULT-backup', '01-IDENTITY', '人格准则.md')
    const backupOriginal = readFileSync(backupFile)
    writeFileSync(backupFile, 'TAMPERED!', 'utf8')
    assert.throws(() => rollbackMigration(root, mig.archiveName), /ROLLBACK_BACKUP_TAMPERED/)
    assert.equal(existsSync(join(root, 'WIKI')), true, '校验失败时不得改动现行 WIKI/')
    assert.equal(existsSync(join(root, 'VAULT')), false, '校验失败时不得半写入 VAULT/')

    // Restore backup file and run real rollback
    writeFileSync(backupFile, backupOriginal)
    const rb = rollbackMigration(root, mig.archiveName, { now: Date.parse('2026-12-25T15:06:00Z') })
    assert.equal(rb.status, 'rolled-back')
    assert.equal(existsSync(join(root, 'WIKI')), false)
    assert.ok(rb.wikiSavedTo && existsSync(rb.wikiSavedTo), '回滚时现行 WIKI/ 应转存 ARCHIVE 不销毁')
    assert.deepEqual(snapshotTreeHashes(join(root, 'VAULT')), origVaultHashes)
    assert.deepEqual(snapshotTreeHashes(join(root, 'IDENTITY')), origIdHashes, '合成的 CORE.md 应移出活目录并恢复原始 IDENTITY')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('A3.8: applyMigration --from-dsh 克隆模式（源库 100% 零改动、重叠拒收、归档+运行态+混合源全无损）', () => {
  const src = makeTempDir('arupa-a3-src-')
  const dst = makeTempDir('arupa-a3-dst-')
  const mixedSrc = makeTempDir('arupa-a3-mixsrc-')
  const mixedDst = makeTempDir('arupa-a3-mixdst-')
  try {
    seedV2DataRoot(src)
    writeFile(join(src, 'VAULT', '02-USER', 'nested', 'deep.md'), '# 深层嵌套笔记\n不能丢失。\n')
    writeFile(join(src, 'RUNTIME', 'state', 'proactive.json'), JSON.stringify({ paused: true, todayCount: 1 }))
    writeFile(join(src, 'RUNTIME', 'state', 'ephemeral.tmp'), 'skip-me')
    writeFile(join(src, 'RUNTIME', 'manas-system', 'data', 'manas', '2026-12-15.json'), '{"cycle":"legacy"}\n')
    writeFile(join(src, 'MEMORY.md'), '# MEMORY\n核心事实留档。\n')
    writeFile(join(src, 'SNAPSHOT_LATEST.md'), '# SNAPSHOT\n旧周期。\n')
    const beforeSrc = snapshotTreeHashes(src)

    // Overlapping clone target rejected
    assert.throws(() => applyMigration(src, { cloneTo: join(src, 'nested') }), /MIGRATION_CLONE_OVERLAP/)
    assert.throws(() => applyMigration(src, { cloneTo: src }), /MIGRATION_CLONE_OVERLAP/)

    const res = applyMigration(src, { cloneTo: dst, now: Date.parse('2026-12-25T15:10:00Z') })
    assert.equal(res.status, 'cloned')
    assert.equal(res.mode, 'clone')
    assert.equal(res.coreSynthesized, true)
    assert.equal(res.archivedCopiedCount, res.archivedCount)

    // Source must remain byte-for-byte identical
    assert.deepEqual(snapshotTreeHashes(src), beforeSrc)

    // Target has V3 layout + SQLite + ALL non-ephemeral runtime + manas + RAW + MEMORY + SNAPSHOT + legacy logs
    assert.equal(existsSync(join(dst, 'WIKI', '01-SELF', '人格准则.md')), true)
    assert.equal(existsSync(join(dst, 'WIKI', '02-BOND', 'user__偏好.md')), true)
    assert.equal(existsSync(join(dst, 'WIKI', '02-BOND', 'rel__偏好.md')), true)
    assert.equal(existsSync(join(dst, 'WIKI', '03-INSIGHTS', '节律洞察.md')), true)
    assert.equal(existsSync(join(dst, 'IDENTITY', 'CORE.md')), true)
    assert.equal(existsSync(join(dst, 'RUNTIME', 'memory', 'memory.db')), true)
    assert.equal(existsSync(join(dst, 'RUNTIME', 'state', 'latent-state.json')), true)
    assert.equal(existsSync(join(dst, 'RUNTIME', 'state', 'latent-events.ndjson')), true)
    assert.equal(existsSync(join(dst, 'RUNTIME', 'state', 'proactive.json')), true)
    assert.equal(readFileSync(join(dst, 'RUNTIME', 'state', 'proactive.json'), 'utf8'), readFileSync(join(src, 'RUNTIME', 'state', 'proactive.json'), 'utf8'))
    assert.equal(existsSync(join(dst, 'RUNTIME', 'state', 'ephemeral.tmp')), false, '易失 .tmp 文件应跳过')
    assert.equal(existsSync(join(dst, 'RUNTIME', 'state', 'legacy-08-logs.md')), true)
    assert.equal(existsSync(join(dst, 'RUNTIME', 'manas-system', 'data', 'manas-latent', '2026-12-20.json')), true)
    assert.equal(existsSync(join(dst, 'RUNTIME', 'manas-system', 'data', 'manas', '2026-12-15.json')), true)
    assert.equal(existsSync(join(dst, 'RAW', 'conversations', '2026-12-24.md')), true)
    assert.equal(readFileSync(join(dst, 'MEMORY.md'), 'utf8'), readFileSync(join(src, 'MEMORY.md'), 'utf8'))
    assert.equal(readFileSync(join(dst, 'SNAPSHOT_LATEST.md'), 'utf8'), readFileSync(join(src, 'SNAPSHOT_LATEST.md'), 'utf8'))

    // Physically archived VAULT files must exist byte-for-byte with SHA-256 recorded in manifest
    const vaultArchDir = join(res.archiveDir, 'VAULT-archived')
    assert.equal(readFileSync(join(vaultArchDir, '05-PROJECTS', '旧项目.md'), 'utf8'), readFileSync(join(src, 'VAULT', '05-PROJECTS', '旧项目.md'), 'utf8'))
    assert.equal(readFileSync(join(vaultArchDir, '00-INDEX.md'), 'utf8'), readFileSync(join(src, 'VAULT', '00-INDEX.md'), 'utf8'))
    assert.equal(readFileSync(join(vaultArchDir, '02-USER', 'nested', 'deep.md'), 'utf8'), readFileSync(join(src, 'VAULT', '02-USER', 'nested', 'deep.md'), 'utf8'))
    const manifest = JSON.parse(readFileSync(res.manifestPath, 'utf8'))
    assert.equal(manifest.archivedCopies.length, manifest.archivedFromSource.length)
    for (const ac of manifest.archivedCopies) {
      const dstAbs = resolve(dst, ...ac.toRel.split('/'))
      assert.equal(createHash('sha256').update(readFileSync(dstAbs)).digest('hex'), ac.sha256)
    }
    assert.equal(resolveActiveWikiLayout(dst).layout, 'v3')

    // Mixed VAULT/ + non-empty WIKI/ (even non-v3 flat file!) rejected without force, backed up with force
    seedV2DataRoot(mixedSrc)
    writeFile(join(mixedSrc, 'WIKI', 'loose-non-v3.md'), '# 非三域松散 WIKI\n')
    const mixedBefore = snapshotTreeHashes(mixedSrc)
    assert.throws(() => applyMigration(mixedSrc, { cloneTo: mixedDst }), /MIGRATION_MIXED_SOURCE/)
    const mixedRes = applyMigration(mixedSrc, { cloneTo: mixedDst, force: true, now: Date.parse('2026-12-25T15:11:00Z') })
    assert.equal(mixedRes.status, 'cloned')
    assert.equal(readFileSync(join(mixedRes.archiveDir, 'WIKI-source-backup', 'loose-non-v3.md'), 'utf8'), '# 非三域松散 WIKI\n')
    assert.deepEqual(snapshotTreeHashes(mixedSrc), mixedBefore)

    // Pre-existing dst/RUNTIME/state/legacy-08-logs.md with allowNonEmpty must be backed up BEFORE Step 5 overwrites it
    const collSrc = makeTempDir('arupa-a3-collsrc-')
    const collDst = makeTempDir('arupa-a3-colldst-')
    try {
      seedV2DataRoot(collSrc)
      writeFile(join(collSrc, 'RUNTIME', 'state', 'legacy-08-logs.md'), 'SRC-LEGACY-STATE-LOG\n')
      writeFile(join(collSrc, 'RUNTIME', 'state', 'ephemeral.lock'), 'skip')
      writeFile(join(collSrc, 'RUNTIME', 'state', 'ephemeral.log'), 'skip')
      writeFile(join(collSrc, 'RUNTIME', 'state', 'x.arupa-tmp-1'), 'skip')
      writeFile(join(collSrc, 'RUNTIME', 'state', 'views', 'nested.json'), '{"ok":true}\n')
      writeFile(join(collDst, 'RUNTIME', 'state', 'legacy-08-logs.md'), 'DST-ORIGINAL-LOG\n')
      const collRes = applyMigration(collSrc, { cloneTo: collDst, allowNonEmpty: true, now: Date.parse('2026-12-25T15:12:00Z') })
      assert.equal(readFileSync(join(collRes.archiveDir, 'legacy-08-logs.prev.md'), 'utf8'), 'DST-ORIGINAL-LOG\n', 'allowNonEmpty 克隆必须备份目标既有 legacy-08-logs.md（不得被 Step 5 先覆盖）')
      assert.equal(readFileSync(join(collDst, 'RUNTIME', 'state', 'legacy-08-logs.md'), 'utf8'), readFileSync(join(collSrc, 'VAULT', '08-LOGS.md'), 'utf8'))
      assert.equal(existsSync(join(collDst, 'RUNTIME', 'state', 'views', 'nested.json')), true)
      assert.equal(existsSync(join(collDst, 'RUNTIME', 'state', 'ephemeral.lock')), false)
      assert.equal(existsSync(join(collDst, 'RUNTIME', 'state', 'ephemeral.log')), false)
      assert.equal(existsSync(join(collDst, 'RUNTIME', 'state', 'x.arupa-tmp-1')), false)
      assert.equal(JSON.parse(readFileSync(collRes.manifestPath, 'utf8')).legacyLogPrevBackedUp, true)
    } finally {
      rmSync(collSrc, { recursive: true, force: true })
      rmSync(collDst, { recursive: true, force: true })
    }
  } finally {
    rmSync(src, { recursive: true, force: true })
    rmSync(dst, { recursive: true, force: true })
    rmSync(mixedSrc, { recursive: true, force: true })
    rmSync(mixedDst, { recursive: true, force: true })
  }
})

test('A3.9: 3 份 V1 文档已迁出 docs/ + arupa-migrate.mjs --dry-run --json 冒烟', () => {
  for (const name of ['LLM_WIKI_DSH.md', 'PLAN-P1-P2-P3-IMPLEMENTATION.md', 'WikiMeta-Schema.md']) {
    assert.equal(existsSync(join(PACKAGE_ROOT, 'docs', name)), false, `docs/${name} 应在 3.0-A3 中移出 docs/`)
  }

  const root = makeTempDir()
  try {
    seedV2DataRoot(root)
    const cli = resolve(PACKAGE_ROOT, 'scripts', 'arupa-migrate.mjs')
    const out = spawnSync(process.execPath, [cli, '--data-root', root, '--dry-run', '--json'], {
      encoding: 'utf8',
    })
    assert.equal(out.status, 0, out.stderr || out.stdout)
    const json = JSON.parse(out.stdout)
    assert.equal(json.detectedLayout, 'v2')
    assert.equal(json.conflicts.length, 0)
    assert.equal(existsSync(join(root, 'WIKI')), false, 'CLI --dry-run 不得写盘')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('A3.10: NTFS junction 与越界防穿越（resolveActiveWikiLayout / plan / clone / rollback）', () => {
  const root = makeTempDir('arupa-a3-jroot-')
  const outside = makeTempDir('arupa-a3-jout-')
  const linkHolder = makeTempDir('arupa-a3-jlink-')
  try {
    seedV2DataRoot(root)
    mkdirSync(join(outside, '01-SELF'), { recursive: true })
    writeFile(join(outside, '01-SELF', 'ext.md'), '# ext\n')

    // 1) Junctioned WIKI/01-SELF inside a real WIKI/ must NOT be classified as v3
    const wikiDir = join(root, 'WIKI')
    mkdirSync(wikiDir, { recursive: true })
    const j1 = join(wikiDir, '01-SELF')
    assert.equal(tryCreateDirJunction(join(outside, '01-SELF'), j1), true, 'Windows NTFS junction 应无需管理员即可创建')
    assert.equal(resolveActiveWikiLayout(root).layout, 'v2', 'junctioned WIKI/01-SELF 不得判为有效 v3')
    rmSync(j1, { force: true })
    rmSync(wikiDir, { recursive: true, force: true })

    // 2) Junctioned WIKI/ root must also fall back to v2
    assert.equal(tryCreateDirJunction(outside, wikiDir), true)
    assert.equal(resolveActiveWikiLayout(root).layout, 'v2', 'junctioned WIKI/ 不得判为有效 v3')
    assert.throws(() => planMigration(root), /MIGRATION_SYMLINK_REJECTED/)
    rmSync(wikiDir, { force: true })

    // 3) Parent junction pointing to src must be rejected by --from-dsh clone overlap check
    const beforeSrc = snapshotTreeHashes(root)
    const jToSrc = join(linkHolder, 'alias-to-src')
    assert.equal(tryCreateDirJunction(root, jToSrc), true)
    assert.throws(
      () => applyMigration(root, { cloneTo: join(jToSrc, 'nested-clone') }),
      /MIGRATION_(SYMLINK_REJECTED|CLONE_OVERLAP)/,
    )
    assert.deepEqual(snapshotTreeHashes(root), beforeSrc, '被拒的 junction overlap 不得改动源库')
    rmSync(jToSrc, { force: true })

    // 4) Junctioned VAULT subdir rejected by planMigration
    const evilSub = join(root, 'VAULT', '04-INSIGHTS', 'evil-junc')
    assert.equal(tryCreateDirJunction(outside, evilSub), true)
    assert.throws(() => planMigration(root), /MIGRATION_SYMLINK_REJECTED/)
    rmSync(evilSub, { force: true })

    // 5) Junctioned IDENTITY rejected by rollbackMigration before touching WIKI/
    const mig = applyMigration(root, { now: Date.parse('2026-12-25T15:20:00Z') })
    const savedId = join(outside, 'id-real')
    mkdirSync(savedId, { recursive: true })
    rmSync(join(root, 'IDENTITY'), { recursive: true, force: true })
    assert.equal(tryCreateDirJunction(savedId, join(root, 'IDENTITY')), true)
    assert.throws(() => rollbackMigration(root, mig.archiveName), /MIGRATION_SYMLINK_REJECTED/)
    assert.equal(existsSync(join(root, 'WIKI')), true, '拒绝 junctioned IDENTITY 时不得移走 WIKI/')
    rmSync(join(root, 'IDENTITY'), { force: true })
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
    rmSync(linkHolder, { recursive: true, force: true })
  }
})

test('A3.11: manifest 恶意路径拒收、既有 CORE.md 保护、WIKI_EXISTS 与 CLONE_NON_EMPTY', () => {
  const root = makeTempDir('arupa-a3-edge-')
  const dst = makeTempDir('arupa-a3-dstne-')
  try {
    seedV2DataRoot(root)
    const customCore = '# CORE\n既有人工关系核，严禁覆盖。\n'
    writeFile(join(root, 'IDENTITY', 'CORE.md'), customCore)

    // Pre-existing non-empty WIKI/ blocks in-place apply without force
    writeFile(join(root, 'WIKI', '01-SELF', 'existing.md'), '# existing\n')
    assert.throws(() => applyMigration(root), /MIGRATION_WIKI_EXISTS/)
    rmSync(join(root, 'WIKI'), { recursive: true, force: true })

    // Non-empty clone destination blocks clone
    writeFile(join(dst, 'occupied.txt'), 'busy')
    assert.throws(() => applyMigration(root, { cloneTo: dst }), /MIGRATION_CLONE_NON_EMPTY/)

    // Pre-existing CORE.md is preserved on migrate AND rollback
    const mig = applyMigration(root, { now: Date.parse('2026-12-25T15:25:00Z') })
    assert.equal(mig.coreSynthesized, false)
    assert.equal(readFileSync(join(root, 'IDENTITY', 'CORE.md'), 'utf8'), customCore)

    // Malicious manifest.vaultBackupEntries.rel rejected before modifying WIKI/
    const manifestPath = mig.manifestPath
    const origManifest = readFileSync(manifestPath, 'utf8')
    for (const badRel of ['a\\b.md', 'C:evil.md', '../escape.md', 123, '/abs.md']) {
      const m = JSON.parse(origManifest)
      m.vaultBackupEntries = [{ rel: badRel, sha256: '00' }]
      writeFileSync(manifestPath, JSON.stringify(m), 'utf8')
      assert.throws(() => rollbackMigration(root, mig.archiveName), /ROLLBACK_MANIFEST_PATH_INVALID/)
      assert.equal(existsSync(join(root, 'WIKI')), true, `恶意 rel=${String(badRel)} 不得改动 WIKI/`)
    }
    writeFileSync(manifestPath, origManifest, 'utf8')

    // Valid rollback keeps original CORE.md verbatim
    const rb = rollbackMigration(root, mig.archiveName, { now: Date.parse('2026-12-25T15:26:00Z') })
    assert.equal(rb.status, 'rolled-back')
    assert.equal(readFileSync(join(root, 'IDENTITY', 'CORE.md'), 'utf8'), customCore)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(dst, { recursive: true, force: true })
  }
})

test('A3.12: SQLite WAL/journal 克隆（跳过 -shm）+ 克隆已迁移 v3 库 + 02-BOND 40 文件不饥饿', () => {
  const src = makeTempDir('arupa-a3-wal-')
  const dst1 = makeTempDir('arupa-a3-wal-d1-')
  const dst2 = makeTempDir('arupa-a3-wal-d2-')
  const bondRoot = makeTempDir('arupa-a3-bond-')
  try {
    seedV2DataRoot(src)
    writeFile(join(src, 'RUNTIME', 'memory', 'memory.db-wal'), 'WAL-BYTES')
    writeFile(join(src, 'RUNTIME', 'memory', 'memory.db-journal'), 'JOURNAL-BYTES')
    writeFile(join(src, 'RUNTIME', 'memory', 'memory.db-shm'), 'SHM-EPHEMERAL')

    const c1 = applyMigration(src, { cloneTo: dst1, now: Date.parse('2026-12-25T15:30:00Z') })
    assert.equal(c1.status, 'cloned')
    assert.equal(existsSync(join(dst1, 'RUNTIME', 'memory', 'memory.db')), true)
    assert.equal(existsSync(join(dst1, 'RUNTIME', 'memory', 'memory.db-wal')), true)
    assert.equal(existsSync(join(dst1, 'RUNTIME', 'memory', 'memory.db-journal')), true)
    assert.equal(existsSync(join(dst1, 'RUNTIME', 'memory', 'memory.db-shm')), false, '-shm 易失索引不应拷贝')

    // Cloning an already-v3 source (dst1 -> dst2) must preserve WIKI/
    const dst1Before = snapshotTreeHashes(dst1)
    const c2 = applyMigration(dst1, { cloneTo: dst2, now: Date.parse('2026-12-25T15:31:00Z') })
    assert.equal(c2.status, 'cloned')
    assert.equal(existsSync(join(dst2, 'WIKI', '02-BOND', 'user__偏好.md')), true)
    assert.deepEqual(snapshotTreeHashes(dst1), dst1Before)

    // 40 files in WIKI/02-BOND/ (38 rel__* + user__偏好.md + user__梗.md): user__* must NOT be starved by 32-file cap
    clearMaterialCache()
    clearThemesCache()
    const bondPaths = resolvePaths({ dataRoot: bondRoot })
    for (let i = 0; i < 38; i++) {
      const idx = String(i).padStart(2, '0')
      writeFile(join(bondPaths.wikiDomains.bond, `rel__note_${idx}.md`), `---\n断言:\n  - 关系笔记${idx}\n---\n`)
    }
    writeFile(
      join(bondPaths.wikiDomains.bond, 'user__梗.md'),
      '---\n类型: wiki\n---\n\n## 当前已知的梗\n\n## 2026-12-15 - 第40文件不丢失\n\n说明。\n',
    )
    writeFile(
      join(bondPaths.wikiDomains.bond, 'user__偏好.md'),
      '---\n断言:\n  - 尾部偏好断言仍然可见\n---\n',
    )
    mkdirSync(bondPaths.rawConversations, { recursive: true })
    const mat = collectMaterial(bondPaths, 3)
    assert.ok(mat.jokes.some((j) => j.includes('第40文件不丢失')), '02-BOND 超过 32 文件时 user__梗.md 不得被截断')
    assert.ok(mat.notes.some((n) => n.includes('尾部偏好断言仍然可见')), '02-BOND 超过 32 文件时 user__偏好.md 不得被截断')
    const { seeds } = collectSeeds(bondPaths, { rawDays: 3 })
    assert.ok(seeds.some((s) => (s.seed || '').includes('第40文件不丢失')))
    assert.ok(seeds.some((s) => (s.detail || '').includes('尾部偏好断言仍然可见')))
  } finally {
    rmSync(src, { recursive: true, force: true })
    rmSync(dst1, { recursive: true, force: true })
    rmSync(dst2, { recursive: true, force: true })
    rmSync(bondRoot, { recursive: true, force: true })
    clearMaterialCache()
    clearThemesCache()
  }
})

test('A3.13: arupa-migrate.mjs 严格参数解析与端到端 apply / rollback / from-dsh', () => {
  const cli = resolve(PACKAGE_ROOT, 'scripts', 'arupa-migrate.mjs')
  const run = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' })

  const root = makeTempDir('arupa-a3-cli-')
  const cloneDst = makeTempDir('arupa-a3-clidst-')
  try {
    seedV2DataRoot(root)
    const srcHashes = snapshotTreeHashes(root)

    // Invalid / contradictory flags MUST fail non-zero without side effects
    assert.notEqual(run(['--data-root', root, '--dry-run', '--apply']).status, 0)
    assert.notEqual(run(['--from-dsh', root, '--to', '--apply']).status, 0)
    assert.notEqual(run(['--data-root', '--apply']).status, 0)
    assert.notEqual(run(['--data-root', root, '--rollback', 'x', '--apply']).status, 0)
    assert.notEqual(run(['--data-root', root, '--bogus']).status, 0)
    assert.deepEqual(snapshotTreeHashes(root), srcHashes)

    // End-to-end --from-dsh --to --apply (source untouched)
    const cl = run(['--from-dsh', root, '--to', cloneDst, '--apply', '--json'])
    assert.equal(cl.status, 0, cl.stderr || cl.stdout)
    assert.equal(JSON.parse(cl.stdout).status, 'cloned')
    assert.deepEqual(snapshotTreeHashes(root), srcHashes)

    // End-to-end --apply and --rollback
    const ap = run(['--data-root', root, '--apply', '--json'])
    assert.equal(ap.status, 0, ap.stderr || ap.stdout)
    const apJson = JSON.parse(ap.stdout)
    assert.equal(apJson.status, 'migrated')
    assert.equal(existsSync(join(root, 'WIKI', '02-BOND', 'user__偏好.md')), true)

    const rb = run(['--data-root', root, '--rollback', apJson.archiveName, '--json'])
    assert.equal(rb.status, 0, rb.stderr || rb.stdout)
    assert.equal(JSON.parse(rb.stdout).status, 'rolled-back')
    assert.equal(existsSync(join(root, 'VAULT', '02-USER', '偏好.md')), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(cloneDst, { recursive: true, force: true })
  }
})

test('A3.14: force 迁移后 rollbackMigration 逐字节还原迁移前 WIKI/ 并防篡改', () => {
  const root = makeTempDir('arupa-a3-force-rb-')
  try {
    seedV2DataRoot(root)
    writeFile(join(root, 'WIKI', '01-SELF', '迁移前已有.md'), '# 迁移前已有\n不能被回滚丢弃。\n')
    const origVaultHashes = snapshotTreeHashes(join(root, 'VAULT'))
    const origPreWikiHashes = snapshotTreeHashes(join(root, 'WIKI'))

    const mig = applyMigration(root, { force: true, now: Date.parse('2026-12-25T15:40:00Z') })
    assert.equal(mig.status, 'migrated')
    assert.equal(existsSync(join(root, 'WIKI', '01-SELF', '人格准则.md')), true)

    // Non-array corrupted manifest backup entries must fail closed with ROLLBACK_MANIFEST_INVALID
    const origManifestText = readFileSync(mig.manifestPath, 'utf8')
    for (const badField of ['vaultBackupEntries', 'idBackupEntries', 'preForceWikiEntries']) {
      const m = JSON.parse(origManifestText)
      m[badField] = { corrupt: true }
      writeFileSync(mig.manifestPath, JSON.stringify(m), 'utf8')
      assert.throws(() => rollbackMigration(root, mig.archiveName), /ROLLBACK_MANIFEST_INVALID/)
      assert.equal(existsSync(join(root, 'WIKI', '01-SELF', '人格准则.md')), true, `${badField} 非数组时必须 fail-closed`)
    }
    // Traversal rel in preForceWikiEntries rejected before touching live dirs
    {
      const m = JSON.parse(origManifestText)
      m.preForceWikiEntries = [{ rel: '../evil.md', sha256: '00' }]
      writeFileSync(mig.manifestPath, JSON.stringify(m), 'utf8')
      assert.throws(() => rollbackMigration(root, mig.archiveName), /ROLLBACK_MANIFEST_PATH_INVALID/)
    }
    writeFileSync(mig.manifestPath, origManifestText, 'utf8')

    // Missing WIKI-pre-migrate file aborts rollback before mutating live dirs
    const preBackupFile = join(mig.archiveDir, 'WIKI-pre-migrate', '01-SELF', '迁移前已有.md')
    const preBackupOrig = readFileSync(preBackupFile)
    rmSync(preBackupFile)
    assert.throws(() => rollbackMigration(root, mig.archiveName), /ROLLBACK_BACKUP_MISSING/)
    assert.equal(existsSync(join(root, 'WIKI', '01-SELF', '人格准则.md')), true)

    // Tampered WIKI-pre-migrate aborts rollback BEFORE mutating live dirs
    writeFileSync(preBackupFile, 'TAMPERED!', 'utf8')
    assert.throws(() => rollbackMigration(root, mig.archiveName), /ROLLBACK_BACKUP_TAMPERED/)
    assert.equal(existsSync(join(root, 'WIKI', '01-SELF', '人格准则.md')), true)
    assert.equal(existsSync(join(root, 'VAULT')), false)
    writeFileSync(preBackupFile, preBackupOrig)

    // Real rollback restores BOTH VAULT/ AND pre-force WIKI/ byte-for-byte
    const rb = rollbackMigration(root, mig.archiveName, { now: Date.parse('2026-12-25T15:41:00Z') })
    assert.equal(rb.status, 'rolled-back')
    assert.equal(rb.preForceWikiRestoredCount, 1)
    assert.deepEqual(snapshotTreeHashes(join(root, 'VAULT')), origVaultHashes)
    assert.deepEqual(snapshotTreeHashes(join(root, 'WIKI')), origPreWikiHashes)
    assert.ok(rb.wikiSavedTo && existsSync(rb.wikiSavedTo))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
