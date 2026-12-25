/**
 * Arupa 3.0 AGY 环境闸门与外置共享 `dataRoot` 解析（零外部依赖）。
 *
 * 硬约束：
 *   - 绝不读取 `env.PLUGIN_DATA`（AGY Desktop 与 CLI 的 `plugin_data/` 物理分离）；
 *   - `ARUPA_TURN_ROLE` 未设置时默认本地直连 `owner`；一旦显式设置，任何空/空白/未知值
 *     一律 **fail-closed** 判为 `valid: false`（拦截一切读写、注入与观察）；
 *   - `ARUPA_DISABLED=1|true` 全链路静默关闭。
 */

import { lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, parse as parsePath, resolve } from 'node:path'
import { TURN_GATE_ROLES, createStaticTurnGate } from '../ports/core.js'
import { expandHomePath } from '../paths.js'

const ROLE_SET = new Set(TURN_GATE_ROLES)

function lstatOrNull(p) {
  try {
    return lstatSync(p)
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return null
    throw err
  }
}

function assertNoExistingSymlinkAncestors(absPath) {
  const parsed = parsePath(absPath)
  const segs = absPath.slice(parsed.root.length).split(/[\\/]+/).filter(Boolean)
  let cur = parsed.root
  for (const seg of segs) {
    cur = join(cur, seg)
    const st = lstatOrNull(cur)
    if (!st) break
    if (st.isSymbolicLink()) {
      const err = new Error(`SYMLINK_REJECTED: path segment is a symlink/junction: ${cur}`)
      err.code = 'SYMLINK_REJECTED'
      throw err
    }
  }
}

/**
 * 解析 AGY 回合身份环境变量 `ARUPA_DISABLED` 与 `ARUPA_TURN_ROLE`。
 */
export function resolveAgyTurnGate(env = process.env) {
  const safeEnv = env && typeof env === 'object' ? env : {}
  const disabledRaw = typeof safeEnv.ARUPA_DISABLED === 'string'
    ? safeEnv.ARUPA_DISABLED.trim().toLowerCase()
    : ''
  if (disabledRaw === '1' || disabledRaw === 'true') {
    return {
      disabled: true,
      valid: false,
      role: 'readonly',
      source: 'env:ARUPA_DISABLED',
      turnGate: createStaticTurnGate({ role: '', source: 'env:ARUPA_DISABLED' }),
    }
  }

  if (!Object.hasOwn(safeEnv, 'ARUPA_TURN_ROLE') || safeEnv.ARUPA_TURN_ROLE === undefined) {
    return {
      disabled: false,
      valid: true,
      role: 'owner',
      source: 'agy-local',
      turnGate: createStaticTurnGate({ role: 'owner', source: 'agy-local' }),
    }
  }

  const raw = safeEnv.ARUPA_TURN_ROLE
  if (typeof raw !== 'string' || raw !== raw.trim() || !raw || !ROLE_SET.has(raw.toLowerCase()) || raw !== raw.toLowerCase()) {
    return {
      disabled: false,
      valid: false,
      role: 'readonly',
      source: 'env:ARUPA_TURN_ROLE:invalid',
      turnGate: createStaticTurnGate({ role: '', source: 'env:ARUPA_TURN_ROLE:invalid' }),
    }
  }

  return {
    disabled: false,
    valid: true,
    role: raw,
    source: 'env:ARUPA_TURN_ROLE',
    turnGate: createStaticTurnGate({ role: raw, source: 'env:ARUPA_TURN_ROLE' }),
  }
}

/**
 * 解析 AGY 端跨 Desktop + CLI 共享的外置 `dataRoot`。
 * **严禁读取 `env.PLUGIN_DATA`**（Desktop/CLI 各自拥有独立 `plugin_data` 目录）。
 */
export function resolveAgyDataRoot(opts = {}, env = process.env) {
  const safeOpts = opts && typeof opts === 'object' ? opts : {}
  const safeEnv = env && typeof env === 'object' ? env : {}
  const fromOpt = typeof safeOpts.dataRoot === 'string' && safeOpts.dataRoot.trim() ? safeOpts.dataRoot.trim() : ''
  const fromEnv = typeof safeEnv.ARUPA_DATA_ROOT === 'string' && safeEnv.ARUPA_DATA_ROOT.trim() ? safeEnv.ARUPA_DATA_ROOT.trim() : ''
  const fromCfg = typeof safeOpts.configDataRoot === 'string' && safeOpts.configDataRoot.trim() ? safeOpts.configDataRoot.trim() : ''
  const home = typeof safeOpts.homeDir === 'string' && safeOpts.homeDir.trim() ? safeOpts.homeDir.trim() : homedir()

  const chosen = fromOpt
    ? expandHomePath(fromOpt, home)
    : fromEnv
      ? expandHomePath(fromEnv, home)
      : fromCfg
        ? expandHomePath(fromCfg, home)
        : join(home, '.arupa', 'personas', 'default')
  const abs = resolve(chosen)
  assertNoExistingSymlinkAncestors(abs)
  return abs
}

/**
 * 根据 AGY Hook 传入的 `transcriptPath` 识别客户端表面（仅用于 `source_ref` 归属标注）。
 */
export function detectClientSurface(transcriptPath) {
  if (typeof transcriptPath !== 'string' || !transcriptPath) return 'agy'
  const norm = transcriptPath.replace(/\\/g, '/').toLowerCase()
  if (norm.includes('/antigravity-cli/')) return 'agy-cli'
  if (norm.includes('/antigravity/')) return 'agy-desktop'
  return 'agy'
}
