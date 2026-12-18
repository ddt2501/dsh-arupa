#!/usr/bin/env node
/**
 * export-presence-journal.mjs —— 导出「共在手记」Markdown CLI（只读安全，零工作区污染）。
 *
 * 用法：
 *   node RUNTIME/scripts/export-presence-journal.mjs --data-root <DATA>
 *   node RUNTIME/scripts/export-presence-journal.mjs --data-root <DATA> --out journal.md
 *   node RUNTIME/scripts/export-presence-journal.mjs --data-root <DATA> --assistant-name 助手 --user-name 用户 --max-cycles 6
 */

import { resolvePaths } from '../../lib/paths.js'
import { summarizeMemoryTemperature } from '../../lib/memory/index.js'
import { buildPresenceView, renderPresenceJournalMarkdown } from '../../lib/presence.js'
import { createLatentRuntime } from '../../lib/latent-runtime.js'
import { writeFileAtomicSync } from '../../lib/statefile.js'

const USAGE = [
  '用法: node RUNTIME/scripts/export-presence-journal.mjs [选项]',
  '  --data-root <dir>        人格实例根目录',
  '  --out <file>             写入目标 Markdown 文件（省略则输出到 stdout）',
  '  --assistant-name <name>  助手显示名（默认: 助手）',
  '  --user-name <name>       用户称呼（默认: 用户）',
  '  --max-cycles <n>         最多导出最近 N 个末那识周期（正整数，默认: 12）',
  '  -h, --help               显示帮助',
].join('\n')

function parseArgs(argv) {
  const out = { help: false, dataRoot: '', out: '', maxCycles: 12, assistantName: '助手', userName: '用户' }
  const take = (i, flag) => {
    const val = argv[i + 1]
    if (val === undefined || val === '' || val.startsWith('-')) {
      throw new Error(`选项 ${flag} 缺少有效参数值`)
    }
    return val
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') {
      out.help = true
      return out
    } else if (a === '--data-root') {
      out.dataRoot = take(i, a); i++
    } else if (a === '--out') {
      out.out = take(i, a); i++
    } else if (a === '--assistant-name') {
      out.assistantName = take(i, a); i++
    } else if (a === '--user-name') {
      out.userName = take(i, a); i++
    } else if (a === '--max-cycles') {
      const raw = take(i, a); i++
      if (!/^\d+$/.test(raw) || Number(raw) <= 0) {
        throw new Error(`--max-cycles 必须为正整数，收到: ${raw}`)
      }
      out.maxCycles = Number(raw)
    } else {
      throw new Error(`未知参数: ${a}`)
    }
  }
  return out
}

function main() {
  let args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error(`[export-presence-journal] ${err?.message ?? err}\n\n${USAGE}`)
    process.exit(2)
  }
  if (args.help) {
    console.log(USAGE)
    return
  }

  try {
    const paths = resolvePaths({
      dataRoot: args.dataRoot || undefined,
      assistantName: args.assistantName,
    })
    let latent = null
    try {
      const rt = createLatentRuntime({
        paths,
        stateDir: paths.state,
        vaultDir: paths.vault,
        manasDataDir: paths.manasData,
        canWrite: () => false,
      })
      if (rt.getState().turnCount > 0 || rt.getSeedManifold().seedCount > 0) {
        latent = rt.getSnapshot({ assistantName: args.assistantName })
      }
    } catch { /* keep optional */ }
    const view = buildPresenceView(paths, {
      assistantName: args.assistantName,
      userName: args.userName,
      maxCycles: args.maxCycles,
      memoryTemperature: summarizeMemoryTemperature(paths.memoryDb),
      latent,
    })
    const md = renderPresenceJournalMarkdown(view)
    if (args.out) {
      writeFileAtomicSync(args.out, md)
      console.log(JSON.stringify({ ok: true, out: args.out, cycles: view.cycles.length }))
    } else {
      process.stdout.write(md)
    }
  } catch (err) {
    console.error(`[export-presence-journal] 导出失败: ${err?.message ?? err}`)
    process.exit(1)
  }
}

main()
