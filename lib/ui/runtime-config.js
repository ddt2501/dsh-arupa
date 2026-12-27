/**
 * Arupa 3.1 宿主无关运行偏好持久化（`<paths.state>/arupa-ui-config.json`）。
 *
 * 严格约束：
 *   - 仅依赖 Node 内置模块与根共享 `../statefile.js` / `../writer-lock.js`；
 *   - 逐段 `lstatSync` 拒绝 symlink/junction + `realpathSync` 包含校验（严格限定在 `paths.dataRoot` 内）；
 *   - 有界读取（<= 32 KB），`O_NOFOLLOW | O_NONBLOCK` + inode 匹配，跨进程写锁 + 原子写盘。
 */

import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path'
import { writeFileAtomicSync } from '../statefile.js'
import { withArupaWriterLockSync } from '../writer-lock.js'

export const UI_CONFIG_FILENAME = 'arupa-ui-config.json'
const MAX_UI_CONFIG_BYTES = 32 * 1024
const VALID_LATENT_MODES = new Set(['active', 'shadow', 'off'])
const HH_MM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export const DEFAULT_RUNTIME_UI_CONFIG = Object.freeze({
  version: 1,
  userName: '用户',
  assistantName: '助手',
  latent: Object.freeze({
    mode: 'active',
    associativePriming: true,
    selfUtteranceSeeds: true,
    includeUtterancePrompt: true,
    sedimentEnabled: true,
    semanticBridge: true,
    nonlinearDynamics: true,
    contextReinstatement: true,
    obsessionEnabled: true,
  }),
  proactive: Object.freeze({
    enabled: true,
    maxPerDay: 2,
    maxUnanswered: 2,
    quietHours: Object.freeze({ start: '23:00', end: '08:00' }),
  }),
  diagnostics: Object.freeze({
    showHookInjection: false,
  }),
  jepa: Object.freeze({
    enabled: true,
  }),
  updatedAt: null,
})

function lstatOrNull(p) {
  try {
    return lstatSync(p)
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return null
    throw err
  }
}

function isEqualOrInside(parentDir, childPath) {
  const rel = relative(resolve(parentDir), resolve(childPath))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel))
}

function makeCodeError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

function assertNoSymlinkChain(rootDir, targetPath, { allowMissing = false } = {}) {
  if (!rootDir || !targetPath) throw makeCodeError('PATH_ESCAPE', 'Missing rootDir or targetPath')
  const absRoot = resolve(rootDir)
  const absTarget = resolve(targetPath)
  if (!isEqualOrInside(absRoot, absTarget)) throw makeCodeError('PATH_ESCAPE', 'Config path escapes dataRoot')

  const parsedRoot = parsePath(absRoot)
  const rootSegs = absRoot.slice(parsedRoot.root.length).split(/[\\/]+/).filter(Boolean)
  let curRoot = parsedRoot.root
  for (const seg of rootSegs) {
    curRoot = join(curRoot, seg)
    const rst = lstatOrNull(curRoot)
    if (!rst) {
      if (allowMissing) return { exists: false, stat: null }
      return { exists: false, stat: null }
    }
    if (rst.isSymbolicLink()) throw makeCodeError('SYMLINK_REJECTED', 'dataRoot ancestor is a symlink')
  }
  const realRoot = realpathSync(absRoot)

  const rel = relative(absRoot, absTarget)
  if (!rel) return { exists: true, stat: lstatOrNull(absRoot) }
  const segs = rel.split(/[\\/]+/).filter(Boolean)
  let cur = absRoot
  for (let i = 0; i < segs.length; i++) {
    const isLeaf = i === segs.length - 1
    cur = join(cur, segs[i])
    const st = lstatOrNull(cur)
    if (!st) return { exists: false, stat: null }
    if (st.isSymbolicLink()) throw makeCodeError('SYMLINK_REJECTED', 'Config path contains symlink')
    if (!isLeaf && !st.isDirectory()) throw makeCodeError('PATH_ESCAPE', 'Config parent is not a directory')
    if (isLeaf && !st.isFile()) throw makeCodeError('PATH_ESCAPE', 'Config target is not a regular file')
    const realCur = realpathSync(cur)
    if (!isEqualOrInside(realRoot, realCur)) throw makeCodeError('PATH_ESCAPE', 'Config realpath escapes dataRoot')
  }
  return { exists: true, stat: lstatOrNull(absTarget) }
}

function cleanLabel(raw, fallback, maxLen = 40) {
  if (typeof raw !== 'string') return fallback
  const s = raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen)
  return s || fallback
}

function readBool(val, fallback) {
  return typeof val === 'boolean' ? val : fallback
}

export function normalizeRuntimeUiConfig(raw, fallback = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const fb = fallback && typeof fallback === 'object' && !Array.isArray(fallback) ? fallback : {}
  const fbLatent = fb.latent && typeof fb.latent === 'object' ? fb.latent : {}
  const srcLatent = src.latent && typeof src.latent === 'object' ? src.latent : {}
  const fbDiag = fb.diagnostics && typeof fb.diagnostics === 'object' ? fb.diagnostics : {}
  const srcDiag = src.diagnostics && typeof src.diagnostics === 'object' ? src.diagnostics : {}
  const fbPro = fb.proactive && typeof fb.proactive === 'object' ? fb.proactive : {}
  const srcPro = src.proactive && typeof src.proactive === 'object' ? src.proactive : {}
  const fbQuiet = fbPro.quietHours && typeof fbPro.quietHours === 'object' ? fbPro.quietHours : {}
  const srcQuiet = srcPro.quietHours && typeof srcPro.quietHours === 'object' ? srcPro.quietHours : {}
  const fbJepa = fb.jepa && typeof fb.jepa === 'object' ? fb.jepa : {}
  const srcJepa = src.jepa && typeof src.jepa === 'object' ? src.jepa : {}

  const clampInt = (v, fbVal, lo, hi) => {
    const n = Number(v)
    if (!Number.isInteger(n)) return fbVal
    return Math.min(hi, Math.max(lo, n))
  }
  const cleanHhMm = (v, fbVal) => (typeof v === 'string' && HH_MM_RE.test(v.trim()) ? v.trim() : fbVal)

  const rawMode = typeof srcLatent.mode === 'string'
    ? srcLatent.mode.trim().toLowerCase()
    : (typeof fbLatent.mode === 'string' ? fbLatent.mode.trim().toLowerCase() : DEFAULT_RUNTIME_UI_CONFIG.latent.mode)
  const mode = VALID_LATENT_MODES.has(rawMode) ? rawMode : DEFAULT_RUNTIME_UI_CONFIG.latent.mode

  return {
    version: 1,
    userName: cleanLabel(src.userName, cleanLabel(fb.userName, DEFAULT_RUNTIME_UI_CONFIG.userName)),
    assistantName: cleanLabel(src.assistantName, cleanLabel(fb.assistantName, DEFAULT_RUNTIME_UI_CONFIG.assistantName)),
    latent: {
      mode,
      associativePriming: readBool(srcLatent.associativePriming, readBool(fbLatent.associativePriming, DEFAULT_RUNTIME_UI_CONFIG.latent.associativePriming)),
      selfUtteranceSeeds: readBool(srcLatent.selfUtteranceSeeds, readBool(fbLatent.selfUtteranceSeeds, DEFAULT_RUNTIME_UI_CONFIG.latent.selfUtteranceSeeds)),
      includeUtterancePrompt: readBool(srcLatent.includeUtterancePrompt, readBool(fbLatent.includeUtterancePrompt, DEFAULT_RUNTIME_UI_CONFIG.latent.includeUtterancePrompt)),
      sedimentEnabled: readBool(srcLatent.sedimentEnabled, readBool(fbLatent.sedimentEnabled, DEFAULT_RUNTIME_UI_CONFIG.latent.sedimentEnabled)),
      semanticBridge: readBool(srcLatent.semanticBridge, readBool(fbLatent.semanticBridge, DEFAULT_RUNTIME_UI_CONFIG.latent.semanticBridge)),
      nonlinearDynamics: readBool(srcLatent.nonlinearDynamics, readBool(fbLatent.nonlinearDynamics, DEFAULT_RUNTIME_UI_CONFIG.latent.nonlinearDynamics)),
      contextReinstatement: readBool(srcLatent.contextReinstatement, readBool(fbLatent.contextReinstatement, DEFAULT_RUNTIME_UI_CONFIG.latent.contextReinstatement)),
      obsessionEnabled: readBool(srcLatent.obsessionEnabled, readBool(fbLatent.obsessionEnabled, DEFAULT_RUNTIME_UI_CONFIG.latent.obsessionEnabled)),
    },
    proactive: {
      enabled: readBool(srcPro.enabled, readBool(fbPro.enabled, DEFAULT_RUNTIME_UI_CONFIG.proactive.enabled)),
      maxPerDay: clampInt(srcPro.maxPerDay, clampInt(fbPro.maxPerDay, DEFAULT_RUNTIME_UI_CONFIG.proactive.maxPerDay, 1, 10), 1, 10),
      maxUnanswered: clampInt(srcPro.maxUnanswered, clampInt(fbPro.maxUnanswered, DEFAULT_RUNTIME_UI_CONFIG.proactive.maxUnanswered, 1, 5), 1, 5),
      quietHours: {
        start: cleanHhMm(srcQuiet.start, cleanHhMm(fbQuiet.start, DEFAULT_RUNTIME_UI_CONFIG.proactive.quietHours.start)),
        end: cleanHhMm(srcQuiet.end, cleanHhMm(fbQuiet.end, DEFAULT_RUNTIME_UI_CONFIG.proactive.quietHours.end)),
      },
    },
    diagnostics: {
      showHookInjection: readBool(
        srcDiag.showHookInjection,
        readBool(fbDiag.showHookInjection, DEFAULT_RUNTIME_UI_CONFIG.diagnostics.showHookInjection),
      ),
    },
    jepa: {
      enabled: readBool(
        srcJepa.enabled,
        readBool(fbJepa.enabled, DEFAULT_RUNTIME_UI_CONFIG.jepa.enabled),
      ),
    },
    updatedAt: typeof src.updatedAt === 'string' && src.updatedAt.trim()
      ? src.updatedAt.trim().slice(0, 40)
      : (typeof fb.updatedAt === 'string' ? fb.updatedAt.trim().slice(0, 40) : null),
  }
}

function readRawRuntimeUiObject(paths) {
  if (!paths?.dataRoot || !paths?.state) return null
  const cfgPath = join(paths.state, UI_CONFIG_FILENAME)
  const check = assertNoSymlinkChain(paths.dataRoot, cfgPath, { allowMissing: true })
  if (!check.exists || !check.stat) return null
  if (check.stat.size <= 0 || check.stat.size > MAX_UI_CONFIG_BYTES) return null

  const flags = constants.O_RDONLY
    | (typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0)
    | (typeof constants.O_NONBLOCK === 'number' ? constants.O_NONBLOCK : 0)
  const fd = openSync(cfgPath, flags)
  try {
    const fst = fstatSync(fd, { bigint: true })
    const lst = lstatSync(cfgPath, { bigint: true })
    if (!fst.isFile() || fst.size <= 0n || fst.size > BigInt(MAX_UI_CONFIG_BYTES)) return null
    if (lst.ino && fst.ino && (fst.dev !== lst.dev || fst.ino !== lst.ino)) {
      throw makeCodeError('SYMLINK_REJECTED', 'Config file changed during open')
    }
    const size = Number(fst.size)
    const buf = Buffer.allocUnsafe(size)
    let off = 0
    while (off < size) {
      const n = readSync(fd, buf, off, size - off, off)
      if (n <= 0) break
      off += n
    }
    const raw = JSON.parse(buf.subarray(0, off).toString('utf8').replace(/^\uFEFF/, ''))
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null
  } catch (err) {
    if (err?.code === 'SYMLINK_REJECTED' || err?.code === 'PATH_ESCAPE') throw err
    return null
  } finally {
    closeSync(fd)
  }
}

export function inspectRuntimeUiConfig(paths) {
  const raw = readRawRuntimeUiObject(paths)
  if (!raw) {
    return {
      exists: false,
      raw: null,
      hasLatentMode: false,
      hasAssociativePriming: false,
      hasSelfUtteranceSeeds: false,
      hasIncludeUtterancePrompt: false,
      hasSedimentEnabled: false,
      hasSemanticBridge: false,
      hasNonlinearDynamics: false,
      hasContextReinstatement: false,
      hasObsessionEnabled: false,
      hasProactiveEnabled: false,
      hasJepaEnabled: false,
    }
  }
  const rawMode = typeof raw.latent?.mode === 'string' ? raw.latent.mode.trim().toLowerCase() : ''
  return {
    exists: true,
    raw,
    hasLatentMode: VALID_LATENT_MODES.has(rawMode),
    hasAssociativePriming: typeof raw.latent?.associativePriming === 'boolean',
    hasSelfUtteranceSeeds: typeof raw.latent?.selfUtteranceSeeds === 'boolean',
    hasIncludeUtterancePrompt: typeof raw.latent?.includeUtterancePrompt === 'boolean',
    hasSedimentEnabled: typeof raw.latent?.sedimentEnabled === 'boolean',
    hasSemanticBridge: typeof raw.latent?.semanticBridge === 'boolean',
    hasNonlinearDynamics: typeof raw.latent?.nonlinearDynamics === 'boolean',
    hasContextReinstatement: typeof raw.latent?.contextReinstatement === 'boolean',
    hasObsessionEnabled: typeof raw.latent?.obsessionEnabled === 'boolean',
    hasProactiveEnabled: typeof raw.proactive?.enabled === 'boolean',
    hasJepaEnabled: typeof raw.jepa?.enabled === 'boolean',
  }
}

export function readRuntimeUiConfig(paths, fallback = {}) {
  const baseFallback = normalizeRuntimeUiConfig(fallback, DEFAULT_RUNTIME_UI_CONFIG)
  const raw = readRawRuntimeUiObject(paths)
  return raw ? normalizeRuntimeUiConfig(raw, baseFallback) : baseFallback
}

export function writeRuntimeUiConfig(paths, patch = {}, currentFallback = {}) {
  if (!paths?.dataRoot || !paths?.state) {
    throw makeCodeError('INVALID_ARGS', 'Missing paths.dataRoot or paths.state')
  }
  const cfgPath = join(paths.state, UI_CONFIG_FILENAME)
  assertNoSymlinkChain(paths.dataRoot, cfgPath, { allowMissing: true })
  const parentDir = dirname(cfgPath)
  mkdirSync(parentDir, { recursive: true })
  assertNoSymlinkChain(paths.dataRoot, cfgPath, { allowMissing: true })

  return withArupaWriterLockSync(paths.state, () => {
    assertNoSymlinkChain(paths.dataRoot, cfgPath, { allowMissing: true })
    const current = readRuntimeUiConfig(paths, currentFallback)
    const p = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}
    const merged = normalizeRuntimeUiConfig({
      userName: p.userName !== undefined ? p.userName : current.userName,
      assistantName: p.assistantName !== undefined ? p.assistantName : current.assistantName,
      latent: {
        ...current.latent,
        ...(p.latent && typeof p.latent === 'object' ? p.latent : {}),
      },
      proactive: {
        ...current.proactive,
        ...(p.proactive && typeof p.proactive === 'object' ? p.proactive : {}),
        quietHours: {
          ...current.proactive.quietHours,
          ...(p.proactive?.quietHours && typeof p.proactive.quietHours === 'object' ? p.proactive.quietHours : {}),
        },
      },
      diagnostics: {
        ...current.diagnostics,
        ...(p.diagnostics && typeof p.diagnostics === 'object' ? p.diagnostics : {}),
      },
      jepa: {
        ...current.jepa,
        ...(p.jepa && typeof p.jepa === 'object' ? p.jepa : {}),
      },
      updatedAt: new Date().toISOString(),
    }, current)
    writeFileAtomicSync(cfgPath, JSON.stringify(merged, null, 2) + '\n')
    return merged
  })
}
