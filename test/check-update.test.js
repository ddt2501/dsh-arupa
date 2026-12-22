/**
 * 通用只读更新检查脚本测试（零外网请求，全 mock fetchImpl）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import {
  parseSemver,
  compareSemver,
  parseReleasePayload,
  checkForUpdate,
} from '../RUNTIME/scripts/check-update.mjs'

const SCRIPT = fileURLToPath(new URL('../RUNTIME/scripts/check-update.mjs', import.meta.url))

test('parseSemver & compareSemver：覆盖前导 v、预发行、构建元数据、大整数与前导零拒绝', () => {
  assert.deepEqual(parseSemver('v2.3.4+build.1'), {
    major: 2, minor: 3, patch: 4, prerelease: [], version: '2.3.4',
  })
  assert.equal(parseSemver('invalid'), null)
  assert.equal(parseSemver('2.3'), null)
  assert.equal(parseSemver('01.02.03'), null)
  assert.equal(parseSemver('1.0.0-01'), null)
  assert.equal(parseSemver(''), null)

  assert.equal(compareSemver('2.3.3-beta.1', '2.3.3'), -1)
  assert.equal(compareSemver('2.3.3-beta.2', '2.3.3-beta.10'), -1)
  assert.equal(compareSemver('1.0.0-9007199254740992', '1.0.0-9007199254740993'), -1)
  assert.equal(compareSemver('2.3.3+a', 'v2.3.3+b'), 0)
  assert.equal(compareSemver('2.3.3', '2.3.4'), -1)
  assert.equal(compareSemver('2.4.0', '2.3.9'), 1)
  assert.equal(compareSemver('3.0.0', '2.9.9'), 1)
  assert.equal(compareSemver('bad', '2.3.4'), null)
  assert.equal(compareSemver('1.0.0-01', '1.0.0-1'), null)
})

test('parseReleasePayload：忽略 draft / prerelease / 非稳定 tag，拒绝非白名单 host 与 userinfo 链接', () => {
  assert.equal(parseReleasePayload({ draft: true, tag_name: 'v9.9.9' }, 'github'), null)
  assert.equal(parseReleasePayload({ prerelease: true, tag_name: 'v2.4.0-beta.1' }, 'github'), null)
  assert.equal(parseReleasePayload({ tag_name: 'v2.4.0-rc.1' }, 'github'), null)
  assert.equal(parseReleasePayload({ tag_name: 'nightly' }, 'github'), null)
  assert.equal(parseReleasePayload(null, 'github'), null)
  assert.equal(parseReleasePayload([], 'github'), null)

  for (const evil of [
    'http://evil.example/x',
    'https://evil.example/fake',
    'https://github.com@evil.example/fake',
  ]) {
    const ok = parseReleasePayload({
      tag_name: 'v2.4.0',
      html_url: evil,
      name: 'v2.4.0',
      published_at: '2026-12-22T00:00:00Z',
    }, 'github')
    assert.equal(ok.latest, '2.4.0')
    assert.equal(ok.releaseUrl, 'https://github.com/ddt2501/dsh-arupa/releases/tag/v2.4.0')
  }
})

test('checkForUpdate：GitHub 新版本、已最新、非法 source、回退 Gitee、异常响应体与全失败', async () => {
  // 1) GitHub 返回更高版本
  const newer = await checkForUpdate({
    currentVersion: '2.3.4',
    fetchImpl: async (url) => {
      assert.ok(url.includes('api.github.com'))
      return {
        ok: true,
        status: 200,
        url,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({
          tag_name: 'v2.4.0',
          html_url: 'https://github.com/ddt2501/dsh-arupa/releases/tag/v2.4.0',
          published_at: '2026-12-25T00:00:00Z',
          name: 'v2.4.0',
        }),
      }
    },
  })
  assert.equal(newer.ok, true)
  assert.equal(newer.updateAvailable, true)
  assert.equal(newer.source, 'github')
  assert.equal(newer.latest, '2.4.0')

  // 2) 已是最新 / 当前高于远端
  const ahead = await checkForUpdate({
    currentVersion: '2.5.0',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ tag_name: 'v2.3.4', name: 'v2.3.4' }),
    }),
  })
  assert.equal(ahead.ok, true)
  assert.equal(ahead.updateAvailable, false)

  // 3) 非法 source 明确返回 ok=false
  const badSrc = await checkForUpdate({ currentVersion: '2.3.4', source: 'gituhb' })
  assert.equal(badSrc.ok, false)
  assert.ok(badSrc.errors[0].includes('invalid source'))

  // 4) GitHub 返回 503 / HTML / 重定向劫持 -> 自动回退 Gitee
  for (const ghRes of [
    { ok: false, status: 503, body: { cancel: async () => {} } },
    { ok: true, status: 200, url: 'https://evil.example/api', body: { cancel: async () => {} } },
    { ok: true, status: 200, headers: new Headers({ 'content-type': 'text/html' }), text: async () => '<html>login</html>' },
  ]) {
    const calls = []
    const fb = await checkForUpdate({
      currentVersion: '2.3.4',
      fetchImpl: async (url) => {
        calls.push(url)
        if (url.includes('github.com')) return ghRes
        return {
          ok: true,
          status: 200,
          url,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () => JSON.stringify({
            tag_name: 'v2.3.5',
            html_url: 'https://gitee.com/hamapiface/dsh-arupa/releases/tag/v2.3.5',
            name: 'v2.3.5',
          }),
        }
      },
    })
    assert.equal(calls.length, 2)
    assert.equal(fb.ok, true)
    assert.equal(fb.source, 'gitee')
    assert.equal(fb.updateAvailable, true)
    assert.equal(fb.latest, '2.3.5')
    assert.equal(fb.errors.length, 1)
  }

  // 5) 全源失败 -> 不抛错，返回 ok=false + 错误详情
  const failAll = await checkForUpdate({
    currentVersion: '2.3.4',
    fetchImpl: async () => { throw new Error('network unreachable') },
  })
  assert.equal(failAll.ok, false)
  assert.equal(failAll.updateAvailable, false)
  assert.equal(failAll.latest, null)
  assert.equal(failAll.errors.length, 2)
})

test('check-update CLI：--help 与严格参数校验（含 --json 错误形状）', () => {
  const help = spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8', windowsHide: true })
  assert.equal(help.status, 0)
  assert.ok(help.stdout.includes('--json'))

  for (const args of [
    ['--source', 'invalid'],
    ['--source'],
    ['--timeout', 'abc'],
    ['--timeout', '500'],
    ['--timeout'],
    ['--installed-dir'],
    ['--installed-dir='],
    ['--installed-dir', '--json'],
  ]) {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', windowsHide: true })
    assert.equal(r.status, 2, `args=${JSON.stringify(args)} expected exit 2, got ${r.status}`)
  }

  const badJson = spawnSync(process.execPath, [SCRIPT, '--json', '--source', 'invalid'], { encoding: 'utf8', windowsHide: true })
  assert.equal(badJson.status, 2)
  const parsed = JSON.parse(badJson.stdout)
  assert.equal(parsed.ok, false)
  assert.ok(Array.isArray(parsed.errors) && parsed.errors.length === 1)
})
