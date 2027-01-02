/**
 * 文档契约测试 —— 防止「声明即契约」再次失效（2026-12-01 事故的机器护栏）。
 *
 * 背景：安装副本曾把 `docs/` 误排除，而 locale 的 `meta.detail` 声明了
 * `docs/DETAIL.zh.md` / `docs/DETAIL.md`；官方规则是**声明的文档必须存在，缺失即报错**
 * （UI 报「插件声明的详细介绍文件无效」，不回退 README）。docs/ 后来又漏出过
 * package.json `files` 之外的相对链接。这里把三类声明焊成一条测试：
 *
 *   1. package.json `files` 里每个路径在仓库里真实存在（目录/文件均可）；
 *   2. locale/*.json 的 `meta.detail`（及 meta 下其它指向 docs/*.md 的字段）文件存在；
 *   3. README.md / README.en.md 里指向 `docs/` 的相对链接文件存在。
 *
 * 只读文件，不写任何东西。刻意写成**单条 test**，新增计数可预期。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** docs 相对路径（posix）→ 是否真实存在 */
const existsRel = (rel) => existsSync(join(ROOT, rel))

test('docs 契约：package.json files / locale meta.detail / README docs 链接都指向真实文件', () => {
  const missing = []

  // ── 1. package.json files ────────────────────────────────────
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const files = pkg.files
  assert.ok(Array.isArray(files) && files.length > 0, 'package.json 缺少非空 files 数组')
  for (const entry of files) {
    if (!existsRel(entry)) missing.push(`package.json files → ${entry}`)
  }

  // ── 2. locale meta.detail（及其它指向 docs 的字段）──────────
  const localeDir = join(ROOT, 'locale')
  const localeFiles = readdirSync(localeDir).filter((n) => n.endsWith('.json')).sort()
  assert.ok(localeFiles.length > 0, 'locale/ 下没有 json 文件')
  for (const name of localeFiles) {
    const json = JSON.parse(readFileSync(join(localeDir, name), 'utf8'))
    const meta = json?.meta ?? {}
    const refs = []
    if (typeof meta.detail === 'string' && meta.detail) refs.push(['meta.detail', meta.detail])
    for (const [k, v] of Object.entries(meta)) {
      if (k === 'detail') continue
      if (typeof v === 'string' && /^(?:\.\/)?docs\/.+\.md$/.test(v)) refs.push([`meta.${k}`, v])
    }
    if (refs.length === 0) {
      missing.push(`locale/${name} → 缺少 meta.detail（或指向 docs/*.md 的字段）`)
      continue
    }
    for (const [field, rel] of refs) {
      if (!existsRel(rel.replace(/^\.\//, ''))) missing.push(`locale/${name} ${field} → ${rel}`)
    }
  }

  // ── 3. README 里指向 docs/ 的相对链接 ───────────────────────
  for (const name of ['README.md', 'README.en.md']) {
    const src = readFileSync(join(ROOT, name), 'utf8')
    for (const m of src.matchAll(/\]\(\s*([^)\s]+)\s*\)/g)) {
      const raw = m[1]
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) continue          // http(s): / mailto: 等
      const target = raw.split('#')[0].replace(/^\.\//, '')    // 去锚点
      if (!/^docs\//.test(target)) continue                      // 只看 docs/ 相对链接
      if (!existsRel(target)) missing.push(`${name} → ${target}`)
    }
  }

  // ── 事故点的显式兜底：两份 DETAIL 必须在 ───────────────────
  for (const rel of ['docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
    if (!existsRel(rel)) missing.push(`显式要求 → ${rel}`)
  }

  // ── 4. 插件 icon 声明与文件契约 ──────────────────────────────
  if (typeof pkg.icon !== 'string' || !pkg.icon.trim()) {
    missing.push('package.json 缺少 icon 字段')
  } else {
    const iconRel = pkg.icon.replace(/^\.\//, '')
    if (!existsRel(iconRel)) missing.push(`package.json icon → ${pkg.icon}`)
    const coveredByFiles = files.some((entry) => {
      const clean = entry.replace(/^\.\//, '').replace(/\/+$/, '')
      return iconRel === clean || iconRel.startsWith(`${clean}/`)
    })
    if (!coveredByFiles) missing.push(`package.json files 未覆盖 icon: ${pkg.icon}`)
  }

  // ── 5. DETAIL*.md 已切到新版 arupa-banner.svg，不再引旧版 preview.svg ──
  for (const rel of ['docs/DETAIL.md', 'docs/DETAIL.zh.md']) {
    if (!existsRel(rel)) continue
    const detailText = readFileSync(join(ROOT, rel), 'utf8')
    if (!detailText.includes('arupa-banner.svg')) missing.push(`${rel} 未引用 arupa-banner.svg`)
    if (detailText.includes('preview.svg')) missing.push(`${rel} 仍引用旧版 preview.svg`)
  }

  // ── 6. 常青 UI/商店资产去硬编码版本号 + README/CHANGELOG 主次版本同步 ──
  const majorMinorMatch = /^(\d+\.\d+)/.exec(String(pkg.version ?? ''))
  assert.ok(majorMinorMatch, `package.json version 格式非法: ${pkg.version}`)
  const majorMinor = majorMinorMatch[1]
  for (const rel of [
    'assets/icon.svg',
    'docs/arupa-banner.svg',
    'locale/zh.json',
    'locale/en.json',
    'docs/DETAIL.zh.md',
    'docs/DETAIL.md',
    'lib/client.js',
  ]) {
    if (!existsRel(rel)) { missing.push(`常青品牌检查缺失文件 → ${rel}`); continue }
    const content = readFileSync(join(ROOT, rel), 'utf8')
    const sanitized = content.replace(/(?:RESEARCH|PLAN)-V3\.0-PHAROS-[A-Za-z0-9_.-]+\.md/g, '')
    if (/Arupa\s+\d+\.\d+/i.test(sanitized)) {
      missing.push(`${rel} 不应硬编码版本号（匹配到 Arupa X.Y）`)
    }
    if (/\bPulsar\b|脉冲星|\bV2\.3\b|\bPharos\b|星炬|\bV3\.\d+\b/i.test(sanitized)) {
      missing.push(`${rel} 残留旧代号或旧版本标记（Pulsar / Pharos / 星炬 / V2.3 / V3.x）`)
    }
  }
  for (const rel of ['README.md', 'README.en.md', 'CHANGELOG.md']) {
    if (!existsRel(rel)) { missing.push(`版本同步检查缺失文件 → ${rel}`); continue }
    const content = readFileSync(join(ROOT, rel), 'utf8')
    if (!content.includes(majorMinor)) {
      missing.push(`${rel} 未同步当前主次版本号 ${majorMinor}`)
    }
  }
  if (existsRel('CHANGELOG.md')) {
    const chgText = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8')
    const topVerMatch = /^## \[(\d+\.\d+\.\d+[^\]]*)\]/m.exec(chgText)
    if (!topVerMatch || topVerMatch[1] !== pkg.version) {
      missing.push(`CHANGELOG.md 最新版本 (${topVerMatch?.[1] ?? 'missing'}) 与 package.json version (${pkg.version}) 不一致`)
    }
  }

  assert.deepEqual(missing, [], `声明与文件不一致（${missing.length} 处）：\n${missing.join('\n')}`)
})
