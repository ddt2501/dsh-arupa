#!/usr/bin/env node
/**
 * 同步或校验主仓 `lib/latent/*.js` 与独立星图终端 `apps/arupa-chatbox/dist/v4/*.js` 的一致性和浏览器纯净度。
 *
 * 用法：
 *   node scripts/sync-chatbox-v4.mjs          # 从 lib/latent/ 镜像复制到 apps/arupa-chatbox/dist/v4/
 *   node scripts/sync-chatbox-v4.mjs --check  # 只读校验两者字节全等且零 Node 专属依赖（CI/基线防漂移）
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SRC_DIR = join(ROOT, 'lib', 'latent')
const DST_DIR = join(ROOT, 'apps', 'arupa-chatbox', 'dist', 'v4')
const CHATBOX_EXTRA_V4_FILES = new Set(['unigram-dp.js'])

const args = new Set(process.argv.slice(2))
const checkOnly = args.has('--check')

if (!existsSync(SRC_DIR)) {
  console.error(`[sync-chatbox-v4] 源目录不存在: ${SRC_DIR}`)
  process.exit(1)
}
if (!checkOnly) mkdirSync(DST_DIR, { recursive: true })

const srcFiles = readdirSync(SRC_DIR, { withFileTypes: true })
  .filter((e) => e.isFile() && e.name.endsWith('.js'))
  .map((e) => e.name)
  .sort()

const problems = []
let syncedCount = 0

for (const name of srcFiles) {
  const srcPath = join(SRC_DIR, name)
  const dstPath = join(DST_DIR, name)
  const srcText = readFileSync(srcPath, 'utf8')

  if (/from\s+['"]node:/.test(srcText) || /\bBuffer\./.test(srcText)) {
    problems.push(`${name}: lib/latent 中出现了浏览器不可用的 node: 或 Buffer 调用`)
  }

  if (checkOnly) {
    if (!existsSync(dstPath)) {
      problems.push(`apps/arupa-chatbox/dist/v4/${name}: 缺失`)
      continue
    }
    const dstText = readFileSync(dstPath, 'utf8')
    if (srcText !== dstText) {
      problems.push(`apps/arupa-chatbox/dist/v4/${name}: 内容与 lib/latent/${name} 不一致`)
    }
  } else {
    const prev = existsSync(dstPath) ? readFileSync(dstPath, 'utf8') : null
    if (prev !== srcText) {
      copyFileSync(srcPath, dstPath)
      syncedCount += 1
      console.log(`  synced: dist/v4/${name}`)
    }
  }
}

if (existsSync(DST_DIR)) {
  const srcSet = new Set(srcFiles)
  const extras = readdirSync(DST_DIR, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.js') && !srcSet.has(e.name) && !CHATBOX_EXTRA_V4_FILES.has(e.name))
    .map((e) => e.name)
  for (const extra of extras) {
    problems.push(`apps/arupa-chatbox/dist/v4/${extra}: 存在 lib/latent 中已移除的残留文件`)
  }
  for (const extraName of CHATBOX_EXTRA_V4_FILES) {
    const extraPath = join(DST_DIR, extraName)
    if (!existsSync(extraPath)) {
      problems.push(`apps/arupa-chatbox/dist/v4/${extraName}: 缺失终端专用浏览器模块`)
      continue
    }
    const extraText = readFileSync(extraPath, 'utf8')
    if (/from\s+['"]node:/.test(extraText) || /\bBuffer\./.test(extraText)) {
      problems.push(`apps/arupa-chatbox/dist/v4/${extraName}: 出现了浏览器不可用的 node: 或 Buffer 调用`)
    }
  }
}

if (problems.length > 0) {
  console.error(`[sync-chatbox-v4] 校验失败 (${problems.length}):\n- ${problems.join('\n- ')}`)
  process.exit(1)
}

if (checkOnly) {
  console.log(`[sync-chatbox-v4] OK: ${srcFiles.length} 个 pure-JS V4 模块与 lib/latent 字节一致`)
} else {
  console.log(`[sync-chatbox-v4] 完成: 检查 ${srcFiles.length} 个模块，更新 ${syncedCount} 个文件`)
}
