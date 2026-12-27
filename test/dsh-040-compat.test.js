/**
 * DSH 0.4.x 跨代宿主兼容回归测试（覆盖 0.2.x / 0.3.x / 0.4.0-rc.1+）：
 *   1. package.json engines.dsh 兼容 0.2.0-rc.2+、0.3.x 与 0.4.x（含 alpha / rc 预发布）；
 *   2. AgentRegistry 移除 roots() 后，listRootAgents / resolveTarget 通过 list() + session header 稳定识别顶层会话，且向后兼容旧 roots() 桩；
 *   3. Web 客户端 lib/client.js 同时兼容 0.4.0+ 的 WorkspaceLocation 对象读取 (sid, { path }, { limit }) 与 remote:models.catalog()（经 ctx.get 安全读取不触发未 inject 代理异常），以及 0.2/0.3 的旧字符串路径与 remote.session.modelCatalog()。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { listRootAgents } from '../lib/agent-utils.js'
import { resolveTarget } from '../lib/memory-system.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')

function parseSemver(ver) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(ver).trim())
  if (!m) return null
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ? m[4].split('.').map((p) => (/^\d+$/.test(p) ? Number(p) : p)) : [],
  }
}

function compareSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  if (a.patch !== b.patch) return a.patch - b.patch
  if (a.pre.length === 0 && b.pre.length === 0) return 0
  if (a.pre.length === 0) return 1
  if (b.pre.length === 0) return -1
  const len = Math.max(a.pre.length, b.pre.length)
  for (let i = 0; i < len; i++) {
    if (i >= a.pre.length) return -1
    if (i >= b.pre.length) return 1
    const pa = a.pre[i]
    const pb = b.pre[i]
    if (pa === pb) continue
    if (typeof pa === 'number' && typeof pb === 'number') return pa - pb
    if (typeof pa === 'number') return -1
    if (typeof pb === 'number') return 1
    return pa < pb ? -1 : 1
  }
  return 0
}

function satisfiesSimpleRangeIncludePrerelease(version, range) {
  const v = parseSemver(version)
  assert.ok(v, `非法版本号: ${version}`)
  const clauses = String(range).trim().split(/\s+/).filter(Boolean)
  assert.ok(clauses.length > 0, 'range 不可为空')
  for (const c of clauses) {
    const m = /^(>=|<=|>|<|=)?(.+)$/.exec(c)
    assert.ok(m, `不支持的比较子句: ${c}`)
    const op = m[1] || '='
    const target = parseSemver(m[2])
    assert.ok(target, `非法边界版本: ${m[2]}`)
    const cmp = compareSemver(v, target)
    if (op === '>=' && !(cmp >= 0)) return false
    if (op === '>' && !(cmp > 0)) return false
    if (op === '<=' && !(cmp <= 0)) return false
    if (op === '<' && !(cmp < 0)) return false
    if (op === '=' && !(cmp === 0)) return false
  }
  return true
}

test('DSH-040-1: package.json engines.dsh 放行 0.2.x / 0.3.x / 0.4.x（含 0.4.0-alpha 与 0.4.0-rc.1）并拦住 0.5.0+', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const range = pkg?.engines?.dsh
  assert.equal(typeof range, 'string')

  for (const okVer of [
    '0.2.0-rc.2',
    '0.2.2-rc.1',
    '0.3.0-rc.5',
    '0.3.1',
    '0.4.0-alpha.1',
    '0.4.0-alpha.3',
    '0.4.0-rc.1',
    '0.4.0',
    '0.4.9',
  ]) {
    assert.equal(
      satisfiesSimpleRangeIncludePrerelease(okVer, range),
      true,
      `DSH ${okVer} 应满足 engines.dsh (${range})`,
    )
  }

  for (const badVer of ['0.1.9', '0.2.0-rc.1', '0.5.0-alpha.1', '0.5.0']) {
    assert.equal(
      satisfiesSimpleRangeIncludePrerelease(badVer, range),
      false,
      `DSH ${badVer} 不应满足 engines.dsh (${range})`,
    )
  }
})

test('DSH-040-2: AgentRegistry 无 roots()（0.4.0+）时 listRootAgents 与 resolveTarget 靠 list() 精准过滤顶层会话', () => {
  const sub1 = { id: 'sess-sub-1', session: { header: { origin: 'subagent', delegationDepth: 1 } } }
  const sub2 = { id: 'sess-sub-2', session: { header: { delegationDepth: 2 } } }
  const root1 = { id: 'sess-root-1', session: { header: { delegationDepth: 0 } } }
  const root2 = { id: 'sess-root-2', session: { header: {} } }

  // DSH 0.4.0+ AgentRegistry：只有 list() 与 get()，没有 roots()
  const scope040 = {
    agents: {
      list: () => [sub1, root1, sub2, root2],
      get: (id) => [sub1, root1, sub2, root2].find((a) => a.id === id),
    },
  }
  assert.equal(scope040.agents.roots, undefined)
  assert.deepEqual(listRootAgents(scope040).map((a) => a.id), ['sess-root-1', 'sess-root-2'])
  assert.deepEqual(resolveTarget(scope040, '/tmp/w', 'session'), {
    kind: 'session',
    sessionId: 'sess-root-1',
  })

  // 向后兼容仅提供 roots() 的旧桩
  const legacyScope = {
    agents: {
      roots: () => [{ id: 'sess-legacy-root' }],
    },
  }
  assert.deepEqual(listRootAgents(legacyScope).map((a) => a.id), ['sess-legacy-root'])
  assert.deepEqual(resolveTarget(legacyScope, '/tmp/w', 'session'), {
    kind: 'session',
    sessionId: 'sess-legacy-root',
  })
})

test('DSH-040-3: lib/client.js 兼容 0.4.0+ WorkspaceLocation 对象读取与 remote:models.catalog()（零未注入代理异常）及 0.2/0.3 回退', async () => {
  let capturedSpec = null
  globalThis.window = {
    __ModuleLoader__: {
      load(s) { capturedSpec = s },
    },
  }
  const clientUrl = pathToFileURL(join(ROOT, 'lib', 'client.js')).href + `?dsh040=${Date.now()}`
  await import(clientUrl)
  assert.ok(capturedSpec, 'client.js 应通过 __ModuleLoader__.load 注册模块')

  async function mountAndCollectEffects(ctx) {
    const effects = []
    const states = []
    const ReactMock = {
      createElement(type, props, ...children) {
        return { __el: true, type, props: props ?? {}, children }
      },
      useState(init) {
        const val = typeof init === 'function' ? init() : init
        const idx = states.length
        states.push(val)
        return [
          val,
          (next) => {
            states[idx] = typeof next === 'function' ? next(states[idx]) : next
          },
        ]
      },
      useEffect(fn) {
        effects.push(fn)
      },
      useRef(init) {
        return { current: init }
      },
      useMemo(fn) { return fn() },
      useCallback(fn) { return fn },
      Fragment: Symbol('Fragment'),
    }

    const mod = capturedSpec.factory((id) => {
      if (id === 'react') return ReactMock
      throw new Error(`unexpected require: ${id}`)
    })
    const registered = []
    const fullCtx = {
      ...ctx,
      configForms: {
        get: () => ({
          getSnapshot: () => ({
            status: 'ready',
            writable: true,
            revision: 1,
            value: { persona: { activeId: 'p1', assistantName: 'A' } },
          }),
          subscribe: () => () => {},
          mutate: async () => true,
        }),
      },
      slots: {
        inject: (_name, cb) => cb(),
        register: (opts, comp) => { registered.push({ opts, comp }); return () => {} },
      },
    }
    mod.apply(fullCtx)
    const bundleEntry = registered.find((r) => r.opts?.name === 'plugins.bundle.config')
    assert.ok(bundleEntry, '应注册 plugins.bundle.config')

    function renderTree(comp, props) {
      const node = comp(props)
      if (node && node.__el && typeof node.type === 'function') {
        return renderTree(node.type, node.props)
      }
      return node
    }
    renderTree(bundleEntry.comp, { mode: 'page' })
    for (const eff of effects) {
      await eff()
    }
    // 等微任务队列跑完异步加载（loadModelCatalog / loadPersonaOptions）
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 10))
    }
    return { states }
  }

  // ── 场景 A：模拟真实 DSH 0.4.0-rc.1 客户端 ──
  // 1) 直接读 ctx.remote.models 会抛 "cannot get property without inject"（还原 Cordis 4.3 代理陷阱）；
  // 2) 必须通过 ctx.get('remote:models', false).catalog() 读取模型目录；
  // 3) workspaceFiles.read(sid, location, range) 只接受 { path: string } 对象，传字符串直接抛错。
  const wsCalls040 = []
  let catalogCalls040 = 0
  const remote040 = new Proxy(
    {
      $host: { home: '/home/tester' },
      session: {
        list: async (req) => {
          assert.deepEqual(req, {})
          return { ok: true, value: { items: [{ sessionId: 'sid-040' }] } }
        },
      },
      workspaceFiles: {
        read: async (sid, location, range) => {
          wsCalls040.push({ sid, location, range })
          if (!location || typeof location !== 'object' || typeof location.path !== 'string') {
            throw new TypeError('strictCodec: expected WorkspaceLocation object { path: string }')
          }
          if (location.path.endsWith('views.json')) {
            return {
              ok: true,
              value: {
                text: JSON.stringify({
                  version: 2,
                  entries: {
                    '/data/p1': {
                      activeId: 'p1',
                      views: {
                        personas: '/data/p1/views/personas.json',
                        facts: '/data/p1/views/facts.json',
                        presence: '/data/p1/views/presence.json',
                        wiki: '/data/p1/views/wiki.json',
                      },
                    },
                  },
                }),
              },
            }
          }
          if (location.path.endsWith('personas.json')) {
            return {
              ok: true,
              value: { text: JSON.stringify({ active: 'p1', personas: [{ id: 'p1', label: '测试人格' }] }) },
            }
          }
          return { ok: true, value: { text: '{}' } }
        },
      },
    },
    {
      get(target, prop, receiver) {
        if (prop === 'models') {
          throw new Error('cannot get property "remote:models" without inject')
        }
        return Reflect.get(target, prop, receiver)
      },
    },
  )

  const modelsService040 = {
    catalog: async () => {
      catalogCalls040++
      return {
        ok: true,
        value: {
          default: { provider: 'deepseek-official', model: 'deepseek-v4-flash' },
          routableProviders: ['deepseek-official'],
          groups: [
            {
              id: 'deepseek-official',
              name: 'DeepSeek Official',
              models: [{ id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash' }],
            },
          ],
        },
      }
    },
  }

  const res040 = await mountAndCollectEffects({
    remote: remote040,
    get(name) {
      if (name === 'remote:models') return modelsService040
      return undefined
    },
  })

  assert.equal(catalogCalls040, 1, '0.4.0+ 应经 ctx.get("remote:models", false).catalog() 读取模型目录')
  assert.ok(wsCalls040.length >= 2, '0.4.0+ 应读取 views.json 与视图文件')
  assert.equal(
    wsCalls040.every((c) => typeof c.location === 'object' && typeof c.location.path === 'string'),
    true,
    '0.4.0+ 在检测到 remote:models 时应直接以 { path } 对象调用 workspaceFiles.read（零无效字符串探测）',
  )
  assert.equal(
    res040.states.some((s) => Array.isArray(s) && s[0]?.id === 'deepseek-official' && Array.isArray(s[0]?.models)),
    true,
    '0.4.0+ 模型目录状态应成功解析写入 React state',
  )
  assert.equal(
    res040.states.some((s) => Array.isArray(s) && s[0]?.id === 'p1' && s[0]?.label === '测试人格'),
    true,
    '0.4.0+ 人格视图应成功解析写入 React state',
  )

  // ── 场景 B：向后兼容 DSH 0.2.x / 0.3.x（字符串路径 + remote.session.modelCatalog）──
  const wsCallsLegacy = []
  let legacyCatalogCalls = 0
  const resLegacy = await mountAndCollectEffects({
    remote: {
      $host: { home: '/home/legacy' },
      session: {
        list: async () => ({ ok: true, value: { sessions: [{ id: 'sid-020' }] } }),
        modelCatalog: async () => {
          legacyCatalogCalls++
          return {
            ok: true,
            value: {
              groups: [{ id: 'legacy-prov', name: 'Legacy', models: [{ id: 'm-1', name: 'M1' }] }],
            },
          }
        },
      },
      workspaceFiles: {
        read: async (sid, pathStr) => {
          wsCallsLegacy.push({ sid, pathStr })
          if (typeof pathStr !== 'string') throw new TypeError('legacy expects string path')
          if (pathStr.endsWith('views.json')) {
            return {
              ok: true,
              value: {
                text: JSON.stringify({
                  version: 2,
                  entries: { '/d': { activeId: 'p1', views: { personas: '/d/personas.json' } } },
                }),
              },
            }
          }
          return { ok: true, value: { text: JSON.stringify({ personas: [{ id: 'p-legacy', label: '旧版人格' }] }) } }
        },
      },
    },
  })
  assert.equal(legacyCatalogCalls, 1, '0.2/0.3 应继续调 remote.session.modelCatalog()')
  assert.equal(wsCallsLegacy.every((c) => typeof c.pathStr === 'string'), true, '0.2/0.3 应以字符串路径调用 workspaceFiles.read')
  assert.equal(
    resLegacy.states.some((s) => Array.isArray(s) && s[0]?.id === 'legacy-prov'),
    true,
    '0.2/0.3 模型目录状态应保持兼容',
  )
})
