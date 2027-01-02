/**
 * 事实记忆工具 —— 按需召回通道（独立于住相，服务日常会话）。
 *
 * 注册四个工具（对齐 OpenClaw memory_search/memory_get + MemGPT/Letta 读写闭环）：
 *   - recall_memory(query, max_tokens?, deep?)：按当前问题召回相关事实（gist，省 token）。
 *   - memory_get(id)：取某条的全量 + 出处（核对时才花这份 token）。
 *   - memory_remember(...)：主动记下用户明确交待的长期事实或带时间的约定（commitment），强制原话 provenance。
 *   - memory_revise(...)：非物理删除地修正/归档/钉住已有记忆（supersede / archive / pin / unpin）。
 *
 * ## 为什么纯对象注册（不 import defineTool）
 *   插件是 link 安装，裸包名 `@deepseek-ai/dsh-tools` 解析不到（见踩坑页）。
 *   `ctx.tools.register` 直接收定义对象（output.render + JSON schema 即可），
 *   故这里手写 JSON schema，不依赖 defineTool。
 *
 * ## 扩展余地
 *   工具是薄适配层，逻辑都在 recall.js/store.js。未来加 memory_add（主动记）、
 *   memory_graph（关系查询）等，只需在此追加注册，不动底层。
 */

import { recallMemoriesDualTower } from './recall.js'
import { buildReinstatementIdf, computeFactReinstatementSim } from './retrieval.js'
import { openMemoryStore } from './store.js'
import { FACT_TYPES, IMPORTANCE_FLOOR, normalizeDueAt } from './dynamics.js'
import { log } from '../log.js'
import {
  createDshToolRegistryPort,
  assertMemoryReadAllowed,
  assertMemoryWriteAllowed,
  resolveTurnContext,
} from '../ports/index.js'

/**
 * 现开一个只读连接（读新鲜，2026-11-28 修 Bug2）。
 *
 * 长寿命 currentStore 的预编译语句/快照在运行进程里会 stale（list 现 prepare 正常、
 * get 缓存语句返回 null）。WAL 下**每次调用现开 readonly 连接**必然看到已提交写，
 * 对"缓存语句 stale"与"模块单例 stale"两种成因都免疫。成本 ~ms/次，可接受。
 *
 * 打不开（库不存在/路径缺失/IO 错）⇒ 返回 null，调用方回退主 store。
 * @param {string|null|undefined} dbPath
 * @returns {object|null}
 */
function openFreshReadonly(dbPath) {
  if (!dbPath) return null
  try {
    return openMemoryStore(dbPath, { readonly: true })
  } catch {
    return null
  }
}

/** 用完即关（关闭失败不影响结果）。 */
function closeQuietly(store) {
  if (!store) return
  try { store.close() } catch { /* ignore */ }
}

const GUIDANCE = [
  '你有一份跨会话的长期事实记忆（SQLite）。它独立于你的人格，存的是具体事实：用户的 ID、配置、偏好、过往事件，以及带时间节点的生活约定（commitment）。',
  '当对话涉及用户过往的事实/ID/配置/偏好，或你不确定某个具体值时，先用 recall_memory 查，不要凭印象编。',
  'recall_memory 返回精简事实卡；要核对某条的原话与出处，用 memory_get(id)。记忆随时间衰减，以查到的当前值为准。',
  '当用户明确要求“记住/别忘了/约好某天做某事”时，可用 memory_remember 带原话 quote 入库（commitment 须填 ISO due_at）；当用户纠偏或要求忘掉/归档某条记忆时，先查到 id 再用 memory_revise（只作废/归档，不物理擦除历史）。',
].join('\n')

/** 全量记忆 → 核对文本（含出处） */
function formatFull(m) {
  return [
    `#${m.id} ${m.subject} · ${m.predicate} = ${m.object}`,
    `类型 ${m.type}${m.due_at ? ` · 节点 ${m.due_at}` : ''} · 强度 ${Number(m.importance).toFixed(2)} · 命中 ${m.recall_count}${m.pinned ? ' · 钉住' : ''} · ${m.status}`,
    `原话：${m.quote}`,
    `出处：${m.source_ref}`,
  ].join('\n')
}

/**
 * 挂载事实记忆工具 + 引导段。
 * @param {object} scope - 已 inject ['tools','systemPrompt'] 的 cordis scope
 * @param {() => object|null} getStore - 取当前记忆库句柄（live；只用于强化与回退）
 * @param {string} [dbPath] - 记忆库路径。**读走现开只读连接**（读新鲜）；缺失时回退 getStore()。
 * @param {string} [logPath] - 诊断日志路径；强化成功/失败都记 fact-reinforced（P2-F3 计数可见性）。
 * @param {object} [opts]
 * @param {() => {retrieve: Function}} [opts.getRetriever] - 现读检索策略（P2.5：wiring 按
 *   factMemory.retriever 配置造选择器传入）。不传 ⇒ recallMemories 用默认 lexical，行为同旧版。
 */
export function mountFactMemoryTools(scope, getStore, dbPath, logPath, opts = {}) {
  const getRetriever = typeof opts.getRetriever === 'function' ? opts.getRetriever : null
  const pragmaticEncoder = opts.pragmaticEncoder ?? null
  const onJepaReady = typeof opts.onJepaReady === 'function' ? opts.onJepaReady : null
  const onWrite = typeof opts.onWrite === 'function' ? opts.onWrite : null
  const getContextSig = typeof opts.getContextSig === 'function' ? opts.getContextSig : null
  const onRecallHits = typeof opts.onRecallHits === 'function' ? opts.onRecallHits : null
  const canReinstatementObserve = typeof opts.canReinstatementObserve === 'function' ? opts.canReinstatementObserve : null
  const canBackfillContextSig = typeof opts.canBackfillContextSig === 'function' ? opts.canBackfillContextSig : null
  const allowBackfill = () => {
    const fn = canBackfillContextSig ?? canReinstatementObserve
    if (!fn) return true
    try { return fn() === true } catch { return false }
  }
  const readContextSig = () => {
    if (!getContextSig) return null
    try {
      const s = getContextSig()
      return s instanceof Uint8Array && s.byteLength === 128 ? s : null
    } catch {
      return null
    }
  }
  const encodeFactSemVec = async (subject, predicate, object) => {
    if (!pragmaticEncoder || typeof pragmaticEncoder.encodeSemanticPassage !== 'function') return null
    try {
      if (pragmaticEncoder.status?.()?.enabled === false) return null
      const text = `${subject ?? ''} ${predicate ?? ''} ${object ?? ''}`.trim()
      if (!text) return null
      const vec = await pragmaticEncoder.encodeSemanticPassage(text)
      return vec && typeof vec.length === 'number' && vec.length === 384 ? vec : null
    } catch {
      return null
    }
  }
  const notifyWrite = () => {
    if (!onWrite) return
    try { onWrite() } catch { /* 视图刷新失败不影响写库结果 */ }
  }
  const toolRegistry = opts.toolRegistry && typeof opts.toolRegistry.register === 'function'
    ? opts.toolRegistry
    : createDshToolRegistryPort(scope, { logPath })
  const turnGate = opts.turnGate
  const registeredTools = []
  const safeRegisterTool = (def) => {
    const res = toolRegistry.register(def)
    if (res?.registered) {
      registeredTools.push(def.name)
    } else if (!res?.logged) {
      log(logPath, 'error', {
        where: 'fact-memory-tool-register',
        tool: def?.name ?? 'unknown',
        message: String(res?.reason ?? 'register-failed'),
      })
    }
  }
  safeRegisterTool({
    name: 'recall_memory',
    description: '召回与当前问题相关的长期事实记忆（跨会话）。返回精简事实卡（subject › predicate=object）。涉及用户过往的 ID/配置/偏好/事件且你不确定具体值时使用。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string', description: '要召回的主题或问题，如「用户的飞书 open_id」「gitee 账号」。' },
        max_tokens: { type: 'number', description: '返回事实卡的 token 预算，默认 200。' },
        deep: { type: 'boolean', description: 'true 时连沉底（dormant/archived）记忆一起查，默认只查活跃+钉住。' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'count', 'more'],
        properties: {
          text: { type: 'string', description: '事实卡文本（可能为空）。' },
          count: { type: 'number', description: '本次返回的事实条数。' },
          more: { type: 'number', description: '还有多少条相关但未返回（可细化 query 或调大 max_tokens）。' },
          semantic_degraded: { type: 'boolean', description: '是否发生语义向量降级（true=回退词面/BM25 召回）。' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text || '（无相关事实记忆）' }],
    },
    async execute(args) {
      if (turnGate !== undefined) assertMemoryReadAllowed(turnGate, 'recall_memory')
      // 读：现开只读连接（跨进程写后立即可见）；打不开才回退主 store。
      const fresh = openFreshReadonly(dbPath)
      const store = fresh ?? getStore()
      try {
        // 检索策略现读（P2.5）：getRetriever 由 wiring 按 factMemory.retriever 配置传入；
        // 不传 ⇒ undefined ⇒ recallMemories 回落默认 lexical（行为同旧版）。
        const retriever = getRetriever ? getRetriever() : undefined
        let recalledPool = null
        const maxTokens = Number.isFinite(args.max_tokens) ? args.max_tokens : 200
        const r = await recallMemoriesDualTower(store, args.query, {
          maxTokens,
          deep: args.deep === true,
          reinforceHits: false,
          onPool: (p) => { recalledPool = p },
          pragmaticEncoder,
          onJepaReady,
          ...(retriever ? { retriever } : {}),
        })
        // V2.3 M2 TCM 情境重现：趁只读连接未关闭批量读取 128B 指纹，best-effort 通知潜态运行时
        // 强化与 M2 惰性回填共用主 store 句柄（只读连接写不了）
        const main = getStore()
        // V2.3 M2 TCM 情境重现：趁只读连接未关闭批量读取 128B 指纹，
        // 对缺少指纹的存量旧事实按「记忆再巩固（reconsolidation）」惰性补写（不改 activeRevision、不在当轮误触发回弹）
        if (onRecallHits && r.hits.length) {
          try {
            if (!canReinstatementObserve || canReinstatementObserve()) {
              const sigMap = typeof store?.getContextSigs === 'function'
                ? store.getContextSigs(r.hits.map((h) => h.id))
                : new Map()
              const idfTable = sigMap.size > 0 && recalledPool?.length
                ? buildReinstatementIdf(recalledPool)
                : null
              const enriched = []
              let missingSigCount = 0
              let backfilledCount = 0
              let liveSig = null
              let liveSigLoaded = false
              const canBackfill = allowBackfill()
              for (const h of r.hits) {
                const sig = sigMap.get(h.id)
                if (sig) {
                  enriched.push({
                    id: h.id,
                    sim: computeFactReinstatementSim(args.query, h, retriever ? (h.sim ?? 0) : 0, { idfTable }),
                    created_at: h.created_at ?? null,
                    ctxSig: sig,
                  })
                } else {
                  missingSigCount++
                  if (canBackfill && h.status !== 'archived' && main && typeof main.setContextSig === 'function') {
                    if (!liveSigLoaded) {
                      liveSigLoaded = true
                      liveSig = readContextSig()
                    }
                    if (liveSig) {
                      try {
                        if (main.setContextSig(h.id, liveSig) === true) backfilledCount++
                      } catch { /* best-effort */ }
                    }
                  }
                }
              }
              onRecallHits(enriched, {
                totalHits: r.hits.length,
                missingSigCount,
                backfilledCount,
              })
            }
          } catch { /* best-effort，绝不影响召回返回 */ }
        }
        // 强化：best-effort 走主 store，失败忽略（不影响召回结果）。
        // 成功/失败都记 fact-reinforced（P2-F3）：固化闸门靠 recall_count，
        // 静默失败会让"闸门为何恒 0"无从排查。
        const canMutateMain = turnGate === undefined
          || (() => {
            const c = resolveTurnContext(turnGate)
            return Boolean(c.valid && c.role === 'owner')
          })()
        if (main && canMutateMain) {
          if (Array.isArray(r.backfillSemVecs) && r.backfillSemVecs.length > 0 && typeof main.setSemanticVec === 'function') {
            for (const item of r.backfillSemVecs) {
              try {
                if (Number.isInteger(item?.id) && item?.vec) main.setSemanticVec(item.id, item.vec)
              } catch { /* best-effort backfill */ }
            }
          }
          for (const f of r.hits) {
            try {
              const row = main.reinforceById(f.id)
              log(logPath, 'fact-reinforced', { id: f.id, recall_count: row?.recall_count ?? null, ok: row != null })
            } catch (err) {
              log(logPath, 'fact-reinforced', { id: f.id, recall_count: null, ok: false, error: String(err?.message ?? err) })
            }
          }
        }
        return {
          text: r.text,
          count: r.hits.length,
          more: r.more,
          semantic_degraded: Boolean(r.semantic_degraded),
        }
      } finally {
        closeQuietly(fresh)
      }
    },
  })

  safeRegisterTool({
    name: 'memory_get',
    description: '按 id 取一条事实记忆的全量内容与出处（原话 quote + source_ref）。仅在需要核对某条事实的来源时用。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: { id: { type: 'number', description: 'recall_memory 返回的事实 id。' } },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'found'],
        properties: {
          text: { type: 'string', description: '记忆全量 + 出处，或未找到提示。' },
          found: { type: 'boolean', description: '是否找到该 id。' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args) {
      if (turnGate !== undefined) assertMemoryReadAllowed(turnGate, 'memory_get')
      // 读：现开只读连接（同 recall_memory，规避长连接 stale）；打不开才回退主 store。
      const fresh = openFreshReadonly(dbPath)
      const store = fresh ?? getStore()
      try {
        const m = store ? store.get(args.id) : null
        if (!m) return { text: `未找到记忆 #${args.id}`, found: false }
        return { text: formatFull(m), found: true }
      } finally {
        closeQuietly(fresh)
      }
    },
  })

  safeRegisterTool({
    name: 'memory_remember',
    description: '主动记下用户明确交待的长期事实或带日期节点的生活约定（commitment）。必须附带对话原话 quote 才允许入库；同名主题会自动取代旧值。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['subject', 'predicate', 'object', 'type', 'quote'],
      properties: {
        subject: { type: 'string', description: '主体，如「用户」「助手」或项目名。' },
        predicate: { type: 'string', description: '属性或事件名，如「体检」「面试」「生日」。' },
        object: { type: 'string', description: '具体内容或值。' },
        type: {
          type: 'string',
          enum: [...FACT_TYPES],
          description: '记忆类型：fact / preference / episode / correction / relation / commitment（带日期节点）。',
        },
        quote: { type: 'string', description: '支撑该记忆的对话原话（必填，禁止编造）。' },
        due_at: { type: 'string', description: '可选 ISO 日期或时间（如 2026-12-20 或 2026-12-20T09:00:00+08:00）；type=commitment 时必填。' },
        pinned: { type: 'boolean', description: '是否钉住（核心保护，免衰减）。' },
        confidence: { type: 'number', description: '置信度 0–1，默认 0.9（映射初始重要度 0.74，仍会自然衰减）。' },
        importance: { type: 'number', description: '可选重要度 0–1（里程碑/核心原则可设 ≥0.9 免衰减）。' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'action', 'id', 'text'],
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string', description: 'inserted / superseded / updated / skipped / rejected / unavailable' },
          id: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          text: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args) {
      if (turnGate !== undefined) assertMemoryWriteAllowed(turnGate, 'memory_remember')
      try {
        const main = getStore()
        if (!main) return { ok: false, action: 'unavailable', id: null, text: '事实记忆库当前不可用' }
        if (!args || typeof args !== 'object') {
          return { ok: false, action: 'rejected', id: null, text: '参数对象缺失' }
        }

        for (const k of ['subject', 'predicate', 'object', 'type', 'quote']) {
          if (typeof args[k] !== 'string' || !args[k].trim()) {
            return { ok: false, action: 'rejected', id: null, text: `缺少必填字符串字段 ${k}` }
          }
        }
        const subject = args.subject.trim()
        const predicate = args.predicate.trim()
        const object = args.object.trim()
        const type = args.type.trim()
        const quote = args.quote.trim()
        if (!FACT_TYPES.has(type)) {
          return { ok: false, action: 'rejected', id: null, text: `非法记忆类型 type: ${type}` }
        }
        const dueAt = normalizeDueAt(args.due_at)
        if (dueAt === undefined) {
          return { ok: false, action: 'rejected', id: null, text: `due_at 格式非法（须为 ISO 日期或时间）: ${String(args.due_at)}` }
        }
        if (type === 'commitment' && !dueAt) {
          return { ok: false, action: 'rejected', id: null, text: 'commitment 类型必须提供合法 ISO due_at' }
        }
        let confidence = 0.9
        let explicitImportance = undefined
        if (args.confidence != null) {
          if (typeof args.confidence !== 'number' || !Number.isFinite(args.confidence)) {
            return { ok: false, action: 'rejected', id: null, text: 'confidence 必须是 0–1 之间的数字' }
          }
          confidence = Math.min(1, Math.max(0, args.confidence))
        }
        if (args.importance !== undefined && args.importance !== null) {
          if (typeof args.importance !== 'number' || !Number.isFinite(args.importance)) {
            return { ok: false, action: 'rejected', id: null, text: 'importance 必须是 0–1 之间的数字' }
          }
          explicitImportance = Math.min(1, Math.max(0, args.importance))
          if (args.confidence == null) confidence = explicitImportance
        }

        const existing = main.findCurrent(subject, predicate)
        if (
          existing &&
          existing.status === 'active' &&
          existing.type === type &&
          String(existing.object).trim() === object &&
          (existing.due_at ?? null) === (dueAt ?? null)
        ) {
          // Issue #40: 同值跳过/改钉时若旧事实缺 128B 指纹，惰性补写（不改 activeRevision）
          if (allowBackfill() && typeof main.getContextSig === 'function' && typeof main.setContextSig === 'function') {
            try {
              if (!main.getContextSig(existing.id)) {
                const backfillSig = readContextSig()
                if (backfillSig) main.setContextSig(existing.id, backfillSig)
              }
            } catch { /* best-effort */ }
          }
          if (typeof main.getSemanticVec === 'function' && typeof main.setSemanticVec === 'function' && !main.getSemanticVec(existing.id)) {
            const backfillSem = await encodeFactSemVec(subject, predicate, object)
            if (backfillSem) {
              try { main.setSemanticVec(existing.id, backfillSem) } catch { /* best-effort */ }
            }
          }
          const updatedParts = []
          if (typeof args.pinned === 'boolean' && (existing.pinned === 1) !== args.pinned) {
            main.setPinnedById(existing.id, args.pinned)
            updatedParts.push(`pinned=${args.pinned}`)
          }
          const targetImp = explicitImportance !== undefined ? Math.max(IMPORTANCE_FLOOR, explicitImportance) : undefined
          if (
            targetImp !== undefined &&
            typeof main.setImportanceById === 'function' &&
            targetImp > Number(existing.importance ?? 0) + 1e-6
          ) {
            const okImp = main.setImportanceById(existing.id, targetImp)
            if (okImp) updatedParts.push(`importance=${targetImp}`)
          }
          if (updatedParts.length > 0) {
            notifyWrite()
            log(logPath, 'fact-remembered', { action: 'updated', id: existing.id, updates: updatedParts })
            return { ok: true, action: 'updated', id: existing.id, text: `已更新记忆 #${existing.id}（${updatedParts.join('，')}）` }
          }
          return { ok: true, action: 'skipped', id: existing.id, text: `已有相同有效记忆 #${existing.id}（${subject} · ${predicate}=${object}）` }
        }

        const ctxSig = readContextSig()
        const semVec = await encodeFactSemVec(subject, predicate, object)
        const payload = {
          subject,
          predicate,
          object,
          type,
          quote,
          source_ref: 'tool:memory_remember',
          confidence,
          ...(explicitImportance !== undefined ? { importance: explicitImportance } : {}),
          ...(dueAt != null ? { due_at: dueAt } : {}),
          ...(ctxSig ? { ctx_sig: ctxSig } : {}),
          ...(semVec ? { sem_vec: semVec } : {}),
          ...(typeof args.pinned === 'boolean'
            ? { pinned: args.pinned }
            : existing ? { pinned: existing.pinned === 1 } : {}),
        }
        const action = existing ? 'superseded' : 'inserted'
        const id = existing ? main.supersede(existing.id, payload) : main.insert(payload)
        notifyWrite()
        log(logPath, 'fact-remembered', { action, id, type, dueAt: dueAt ?? null })
        const suffix = dueAt ? `（节点 ${dueAt}）` : ''
        return {
          ok: true,
          action,
          id,
          text: action === 'superseded'
            ? `已更新记忆为 #${id}（取代 #${existing.id}）：${subject} · ${predicate}=${object}${suffix}`
            : `已记住 #${id}：${subject} · ${predicate}=${object}${suffix}`,
        }
      } catch (err) {
        return { ok: false, action: 'rejected', id: null, text: String(err?.message ?? err) }
      }
    },
  })

  safeRegisterTool({
    name: 'memory_revise',
    description: '非物理删除地修订已有事实记忆：supersede（以新值取代旧值，保留历史链）/ archive（归档沉底）/ pin（钉住并恢复活跃）/ unpin（取消钉住）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'action'],
      properties: {
        id: { type: 'number', description: '要修订的记忆 id。' },
        action: { type: 'string', enum: ['supersede', 'archive', 'pin', 'unpin'], description: '修订动作。' },
        new_object: { type: 'string', description: 'action=supersede 时的最新值。' },
        quote: { type: 'string', description: 'action=supersede 时的对话原话（必填）。' },
        new_due_at: { type: 'string', description: 'action=supersede 时可选的新 ISO 节点时间；省略则沿用旧值。' },
        reason: { type: 'string', description: '可选修订说明（记入诊断日志）。' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'action', 'id', 'text'],
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
          id: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          text: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args) {
      if (turnGate !== undefined) assertMemoryWriteAllowed(turnGate, 'memory_revise')
      const action = args && typeof args.action === 'string' ? args.action.trim() : ''
      try {
        const main = getStore()
        if (!main) return { ok: false, action: action || 'unavailable', id: null, text: '事实记忆库当前不可用' }
        if (!args || typeof args !== 'object') {
          return { ok: false, action: 'rejected', id: null, text: '参数对象缺失' }
        }
        if (!Number.isInteger(args.id) || args.id <= 0) {
          return { ok: false, action: action || 'rejected', id: null, text: `非法的记忆 id: ${String(args.id)}` }
        }
        if (!['supersede', 'archive', 'pin', 'unpin'].includes(action)) {
          return { ok: false, action: 'rejected', id: null, text: `不支持的修订动作: ${String(args.action)}` }
        }

        const existing = main.get(args.id)
        if (!existing) return { ok: false, action, id: null, text: `未找到记忆 #${args.id}` }
        if (existing.valid_to != null) {
          return {
            ok: false,
            action,
            id: null,
            text: `记忆 #${args.id} 已被 #${existing.superseded_by ?? '?'} 取代，请对最新有效记忆操作`,
          }
        }
        if (action === 'archive') {
          main.archiveById(args.id)
          notifyWrite()
          log(logPath, 'fact-revised', { action, id: args.id, reason: args.reason ?? null })
          return { ok: true, action, id: args.id, text: `已归档记忆 #${args.id}（历史原话仍保留，不再主动召回）` }
        }
        if (action === 'pin' || action === 'unpin') {
          const pinned = action === 'pin'
          main.setPinnedById(args.id, pinned)
          notifyWrite()
          log(logPath, 'fact-revised', { action, id: args.id, pinned, reason: args.reason ?? null })
          return { ok: true, action, id: args.id, text: pinned ? `已钉住记忆 #${args.id}（免衰减）` : `已取消钉住记忆 #${args.id}` }
        }

        // action === 'supersede'
        if (typeof args.new_object !== 'string' || !args.new_object.trim()) {
          return { ok: false, action, id: null, text: 'supersede 必须提供非空 new_object' }
        }
        if (typeof args.quote !== 'string' || !args.quote.trim()) {
          return { ok: false, action, id: null, text: 'supersede 必须提供非空对话原话 quote' }
        }
        let resolvedDueAt = existing.due_at ?? null
        if (args.new_due_at !== undefined) {
          const parsed = normalizeDueAt(args.new_due_at)
          if (parsed === undefined) {
            return { ok: false, action, id: null, text: `new_due_at 格式非法（须为 ISO 日期或时间）: ${String(args.new_due_at)}` }
          }
          resolvedDueAt = parsed
        }
        if (existing.type === 'commitment' && !resolvedDueAt) {
          return { ok: false, action, id: null, text: 'commitment 记忆取代时必须保留合法 ISO due_at' }
        }

        const ctxSig = readContextSig()
        const newObjTrim = args.new_object.trim()
        const semVec = await encodeFactSemVec(existing.subject, existing.predicate, newObjTrim)
        const newId = main.supersede(args.id, {
          subject: existing.subject,
          predicate: existing.predicate,
          object: newObjTrim,
          type: existing.type,
          quote: args.quote.trim(),
          source_ref: 'tool:memory_revise',
          confidence: 0.95,
          pinned: existing.pinned === 1,
          ...(resolvedDueAt != null ? { due_at: resolvedDueAt } : {}),
          ...(ctxSig ? { ctx_sig: ctxSig } : {}),
          ...(semVec ? { sem_vec: semVec } : {}),
        })
        notifyWrite()
        log(logPath, 'fact-revised', { action, oldId: args.id, newId, dueAt: resolvedDueAt, reason: args.reason ?? null })
        return {
          ok: true,
          action,
          id: newId,
          text: `已修订记忆：#${newId} 取代 #${args.id}（${existing.subject} · ${existing.predicate}=${args.new_object.trim()}${resolvedDueAt ? `，节点 ${resolvedDueAt}` : ''}）`,
        }
      } catch (err) {
        return { ok: false, action: 'rejected', id: null, text: String(err?.message ?? err) }
      }
    },
  })

  // 引导段：告诉主对话模型有这份记忆、何时查（只给顶层 agent）
  let guidanceMounted = false
  try {
    scope.systemPrompt.section({
      name: 'doubao-fact-memory',
      order: 62,
      interpolate: false,
      text: (context) => {
        try {
          const agent = context?.agent
          if (!agent) return ''
          const depth = agent.session?.header?.delegationDepth
          if (agent.session?.header?.origin === 'subagent' || (depth ?? 0) > 0) return ''
          return GUIDANCE
        } catch {
          return ''
        }
      },
    })
    guidanceMounted = true
  } catch (err) {
    log(logPath, 'error', { where: 'fact-memory-guidance', message: String(err?.message ?? err) })
  }
  log(logPath, 'fact-memory-tools-mounted', { tools: registeredTools, guidanceMounted })
}