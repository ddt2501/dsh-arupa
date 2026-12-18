#!/usr/bin/env node
/**
 * inspect-latent.mjs —— V2.0 潜态住相一键只读巡检 CLI（0 写入 / 0 GPU / 0 LLM / 0 路径与原话泄露）。
 *
 * 用法：
 *   node RUNTIME/scripts/inspect-latent.mjs --data-root <DATA>
 *   node RUNTIME/scripts/inspect-latent.mjs --data-root <DATA> --json
 *   node RUNTIME/scripts/inspect-latent.mjs --data-root <DATA> --assistant-name 助手 --markdown
 */

import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { resolvePaths } from '../../lib/paths.js'
import { readVaultSeedDocs } from '../../lib/presence.js'
import { createLatentRuntime, LATENT_SHADOW_VIEW, LATENT_STATE_FILE } from '../../lib/latent-runtime.js'
import { LATENT_DIM, renderLatentSnapshotMarkdown } from '../../lib/latent/index.js'

const DATE_JSON_RE = /^(\d{4}-\d{2}-\d{2})\.json$/
const ALLOWED_MODES = new Set(['off', 'shadow', 'active'])
const ALLOWED_SETTLED = new Set(['settled', 'adapting', 'fluid'])
const MAX_READ_BYTES = 1048576 // 1 MiB safe cap for diagnostic JSON files

const USAGE = [
  '用法: node RUNTIME/scripts/inspect-latent.mjs [选项]',
  '  --data-root <dir>        人格实例根目录',
  '  --state-dir <dir>        可选覆盖状态目录（默认 <dataRoot>/RUNTIME/state）',
  '  --assistant-name <name>  助手显示名（默认: 助手）',
  '  --json                   输出脱敏后的 JSON 诊断报告',
  '  --markdown               仅输出单向只读显影 Markdown 快照',
  '  -h, --help               显示帮助',
].join('\n')

function stripBom(s) {
  return s && s.charCodeAt(0) === 0xfeff ? s.slice(1) : s
}

function readJsonReadOnly(file) {
  try {
    if (!file || !existsSync(file)) return null
    const lst = lstatSync(file)
    if (!lst.isFile() || lst.isSymbolicLink() || lst.size <= 0 || lst.size > MAX_READ_BYTES) return null
    const flags = constants.O_RDONLY | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
    const fd = openSync(file, flags)
    try {
      const fst = fstatSync(fd)
      if (!fst.isFile() || fst.size <= 0 || fst.size > MAX_READ_BYTES) return null
      const buf = Buffer.allocUnsafe(fst.size)
      let offset = 0
      while (offset < fst.size) {
        const n = readSync(fd, buf, offset, fst.size - offset, offset)
        if (n <= 0) break
        offset += n
      }
      const parsed = JSON.parse(stripBom(buf.subarray(0, offset).toString('utf8')))
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
    } finally {
      closeSync(fd)
    }
  } catch {
    return null
  }
}

function allowEnum(val, set, fallback = null) {
  return typeof val === 'string' && set.has(val) ? val : fallback
}

function finiteOrNull(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function sanitizeControlSurface(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const mem = raw.memory && typeof raw.memory === 'object' ? raw.memory : null
  const pro = raw.proactive && typeof raw.proactive === 'object' ? raw.proactive : null
  const smp = raw.sampler && typeof raw.sampler === 'object' ? raw.sampler : null
  return {
    settledness: finiteOrNull(raw.settledness),
    memory: mem ? {
      fieldWeight: finiteOrNull(mem.fieldWeight),
      deepBias: typeof mem.deepBias === 'boolean' ? mem.deepBias : false,
      temporalHorizon: allowEnum(mem.temporalHorizon, new Set(['immediate', 'balanced', 'longitudinal']), 'balanced'),
      temporalGain: finiteOrNull(mem.temporalGain),
    } : null,
    proactive: pro ? {
      silenceFactor: finiteOrNull(pro.silenceFactor),
      resonanceWeight: finiteOrNull(pro.resonanceWeight),
      preferAxis: allowEnum(pro.preferAxis, new Set(['relation', 'current']), 'relation'),
    } : null,
    sampler: smp ? {
      temperatureOffset: finiteOrNull(smp.temperatureOffset),
      topP: finiteOrNull(smp.topP),
      presencePenalty: finiteOrNull(smp.presencePenalty),
      pacing: allowEnum(smp.pacing, new Set(['concise', 'balanced', 'expansive']), 'balanced'),
    } : null,
  }
}

function parseArgs(argv) {
  const out = {
    help: false,
    dataRoot: '',
    stateDir: '',
    assistantName: '助手',
    json: false,
    markdown: false,
  }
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
    } else if (a === '--state-dir') {
      out.stateDir = take(i, a); i++
    } else if (a === '--assistant-name') {
      out.assistantName = take(i, a); i++
    } else if (a === '--json') {
      out.json = true
    } else if (a === '--markdown') {
      out.markdown = true
    } else {
      throw new Error(`未知参数: ${a}`)
    }
  }
  if (out.json && out.markdown) {
    throw new Error('--json 与 --markdown 不能同时指定')
  }
  return out
}

function listSedimentDates(sedimentDir) {
  try {
    if (!sedimentDir || !existsSync(sedimentDir)) return []
    return readdirSync(sedimentDir)
      .filter((f) => DATE_JSON_RE.test(f))
      .map((f) => f.slice(0, 10))
      .sort()
      .reverse()
  } catch {
    return []
  }
}

function main() {
  let args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error(`[inspect-latent] ${err?.message ?? err}\n\n${USAGE}`)
    process.exit(2)
  }
  if (args.help) {
    console.log(USAGE)
    return
  }

  try {
    const paths = resolvePaths({
      dataRoot: args.dataRoot || undefined,
      stateDir: args.stateDir || undefined,
      assistantName: args.assistantName,
    })

    const vaultDocs = readVaultSeedDocs(paths.vault)
    const stateFile = join(paths.state, LATENT_STATE_FILE)
    const persistedRaw = readJsonReadOnly(stateFile)
    const pState = persistedRaw?.state
    const persistedStateFound = Boolean(
      pState &&
      typeof pState === 'object' &&
      !Array.isArray(pState) &&
      pState.dim === LATENT_DIM &&
      Array.isArray(pState.field) &&
      pState.field.length === LATENT_DIM,
    )

    const rt = createLatentRuntime({
      paths,
      stateDir: paths.state,
      vaultDir: paths.vault,
      manasDataDir: paths.manasData,
      canWrite: () => false,
    })
    const state = rt.getState()
    const manifold = rt.getSeedManifold()
    const snapshot = rt.getSnapshot({ assistantName: args.assistantName })

    const shadowRaw = readJsonReadOnly(join(paths.state, 'views', LATENT_SHADOW_VIEW))
    const shadow = shadowRaw
      ? {
          mode: allowEnum(shadowRaw.mode, ALLOWED_MODES, 'unknown'),
          turnCount: Number.isInteger(shadowRaw.turnCount) && shadowRaw.turnCount >= 0 ? shadowRaw.turnCount : 0,
          settledness: allowEnum(shadowRaw.settledness, ALLOWED_SETTLED, 'adapting'),
          recentTurnCount: Array.isArray(shadowRaw.recentTurns) ? shadowRaw.recentTurns.length : 0,
          recentRecallCount: Array.isArray(shadowRaw.recentRecalls) ? shadowRaw.recentRecalls.length : 0,
          reorderedRecalls: Array.isArray(shadowRaw.recentRecalls)
            ? shadowRaw.recentRecalls.filter((r) => r?.reordered === true).length
            : 0,
          lastSedimentDate: typeof shadowRaw.lastSedimentDate === 'string' && DATE_JSON_RE.test(`${shadowRaw.lastSedimentDate}.json`)
            ? shadowRaw.lastSedimentDate
            : null,
          controlSurface: sanitizeControlSurface(shadowRaw.controlSurface),
        }
      : null

    const presenceRaw = readJsonReadOnly(join(paths.state, 'views', 'presence.json'))
    const sedimentDates = listSedimentDates(join(paths.manasData, 'manas-latent'))

    const report = {
      ok: true,
      readOnly: true,
      vault: {
        docCount: vaultDocs.length,
        seedCount: manifold.seedCount,
        counts: manifold.counts,
      },
      runtime: {
        persistedStateFound,
        dim: state.dim,
        turnCount: state.turnCount,
        updatedAt: state.updatedAt,
        settledness: snapshot.settledness,
        illuminatedSeeds: snapshot.illuminatedSeeds,
        hasPrevPosture: Array.isArray(snapshot.visual?.prevPosture) && snapshot.visual.prevPosture.length === 6,
      },
      shadow,
      presenceView: {
        found: Boolean(presenceRaw),
        hasLatentVisual: Boolean(
          presenceRaw?.latent?.visual &&
          typeof presenceRaw.latent.visual === 'object' &&
          !Array.isArray(presenceRaw.latent.visual),
        ),
        mode: allowEnum(presenceRaw?.latent?.mode, ALLOWED_MODES, null),
      },
      sediments: {
        count: sedimentDates.length,
        latestDate: sedimentDates[0] ?? null,
      },
      snapshot: {
        orientationSummary: snapshot.orientationSummary,
        dwellingText: snapshot.dwellingText,
        trajectoryNote: snapshot.trajectoryNote,
        axes: snapshot.axes,
      },
    }

    if (args.json) {
      console.log(JSON.stringify(report))
      return
    }
    if (args.markdown) {
      process.stdout.write(renderLatentSnapshotMarkdown(snapshot))
      return
    }

    const lines = [
      `V2.0 潜态住相只读诊断（0 写入 / 0 评分 / 0 路径泄露）`,
      `- Vault 白盒种子：${report.vault.docCount} 篇文档 · ${report.vault.seedCount} 颗种子（关系=${report.vault.counts.relationship ?? 0}, 用户=${report.vault.counts.user ?? 0}, 洞察=${report.vault.counts.insights ?? 0}, 项目=${report.vault.counts.projects ?? 0}）`,
      `- 实时态持久化：${report.runtime.persistedStateFound ? '已落盘' : '尚无持久化（处于初始先验）'} · D=${report.runtime.dim} · 轮次=${report.runtime.turnCount} · 定相=${report.runtime.settledness}`,
      `- Shadow 遥测视图：${shadow ? `mode=${shadow.mode} · 近期演进=${shadow.recentTurnCount} · 检索对照=${shadow.recentRecallCount}（重排=${shadow.reorderedRecalls}）` : '尚未生成'}`,
      `- 5 天几何沉淀：${report.sediments.count} 期${report.sediments.latestDate ? `（最新 ${report.sediments.latestDate}）` : ''}`,
      `- 共在显影视图：${report.presenceView.found ? (report.presenceView.hasLatentVisual ? `已含星云环签名（mode=${report.presenceView.mode ?? 'unknown'}）` : '已存在但未含潜态视觉签名') : '尚未生成'}`,
      '',
      renderLatentSnapshotMarkdown(snapshot).trimEnd(),
      '',
    ]
    process.stdout.write(lines.join('\n'))
  } catch (err) {
    console.error(`[inspect-latent] 巡检失败: ${err?.message ?? err}`)
    process.exit(1)
  }
}

main()
