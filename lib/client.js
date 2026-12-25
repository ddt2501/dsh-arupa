/**
 * dsh-doubao-memory —— 设置页（Web 客户端插件）
 *
 * 挂到两个位置（都注册，成本很低，用户从哪进都能到）：
 *   plugins.bundle.config  key = 包名               → Plugins 页的**包详情页**
 *   plugins.row.config     key = 包名#条目id        → Plugins 页的**行详情页**
 *
 * 数据来源：ctx.configForms.get('doubao-memory')
 *   snapshot = { status, value, base, user, revision, writable }
 *   写：form.mutate([{op:'set', path:['persona','userName'], value}], snapshot.revision)
 *   mutate 返回 true=Host 接受；false=被拒（已自动重读）
 *
 * ⚠️ 规矩（见 dsh-doc/references/practices.md）：
 *   - 不许 require 任何宿主 Client 包（包括 ui-primitives），控件自己写
 *   - 只用 --dsw-alias-* / --dsw-radius-* 主题变量，不写死颜色
 *   - 不要在组件卸载时 dispose 共享 form（它归 configForms 服务所有）
 */

window.__ModuleLoader__.load({
  id: 'dsh-doubao-memory',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** 表单命名空间 = profile 里的条目 id */
    const NS = 'doubao-memory'

    /**
     * 视图**指针索引**（Host 写在 `os.homedir()/.doubao-memory/views.json`）。
     *
     * 浏览器读不到 Host 文件系统，也没有 stateDir 的绝对路径；旧实现靠
     * "把清单写进工作区根 + 遍历前 8 个会话盲读相对路径"。
     * 2026-11-28 · P1-1：视图已移到 `<stateDir>/views/`（**不写工作区**），
     * Host 写这份索引（只含绝对路径）。客户端从 `remote.$host.home` 推出索引路径，
     * 再用 `workspaceFiles.read(sid, 绝对路径)` 读视图（DSH 明确允许读工作区外的绝对路径）。
     *
     * ⚠️ `$host.home` === Host 进程的 `os.homedir()`（dsh-api-remotes
     *    `registerRemoteEvents(...,{home:homedir()})`），**不是** `$DSH_HOME`。
     *    Host 端也按 os.homedir() 写（lib/views.js），两边同源才对得上。
     *
     * 索引 v2 是**按 dataRoot 建键的 map**（多实例/多 profile 不互相覆盖）；
     * 客户端按自己宿主的 configForms 快照选出对应 entry（pickDiscoveryEntry）。
     */
    const VIEWS_DISCOVERY = '.doubao-memory/views.json'

    /** 用宿主平台的分隔符拼路径（浏览器里没有 node:path） */
    function joinHostPath(base, rel) {
      const b = String(base ?? '')
      const sep = b.includes('\\') ? '\\' : '/'
      const parts = String(rel ?? '').split(/[\\/]+/).filter(Boolean)
      return [b.replace(/[\\/]+$/, ''), ...parts].filter(Boolean).join(sep)
    }

    // ── 样式（全部走主题 token；留白克制、以细线分隔替代层层套盒）────────
    const S = {
      page: {
        display: 'flex',
        flexDirection: 'column',
        gap: 24,
        maxWidth: 740,
        padding: '6px 0 32px',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 13,
        lineHeight: '20px',
      },
      section: { display: 'flex', flexDirection: 'column', gap: 12 },
      sectionHeader: { display: 'flex', flexDirection: 'column', gap: 3 },
      sectionTitle: {
        fontSize: 14,
        fontWeight: 600,
        letterSpacing: '-0.01em',
        color: 'var(--dsw-alias-label-primary)',
        margin: 0,
      },
      hint: {
        fontSize: 12,
        lineHeight: '18px',
        color: 'var(--dsw-alias-label-secondary)',
      },
      row: { display: 'flex', flexDirection: 'column', gap: 6 },
      label: { fontSize: 12, fontWeight: 500, color: 'var(--dsw-alias-label-secondary)' },
      input: {
        width: '100%',
        boxSizing: 'border-box',
        padding: '8px 11px',
        fontSize: 13,
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-layer-3)',
        border: '1px solid var(--dsw-alias-border-l4)',
        borderRadius: 'var(--dsw-radius-md, 8px)',
        outline: 'none',
        fontFamily: 'inherit',
      },
      textarea: {
        width: '100%',
        boxSizing: 'border-box',
        padding: '8px 11px',
        fontSize: 13,
        lineHeight: '20px',
        minHeight: 76,
        resize: 'vertical',
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-layer-3)',
        border: '1px solid var(--dsw-alias-border-l4)',
        borderRadius: 'var(--dsw-radius-md, 8px)',
        outline: 'none',
        fontFamily: 'inherit',
      },
      twoCol: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 },
      observatoryGrid: {
        display: 'grid',
        gridTemplateColumns: 'minmax(256px, 1.06fr) minmax(0, 1fr)',
        gap: 20,
        alignItems: 'stretch',
      },
      toggleList: {
        display: 'flex',
        flexDirection: 'column',
        borderTop: '1px solid var(--dsw-alias-border-l1)',
      },
      toggleRow: {
        display: 'flex',
        alignItems: 'flex-start',
        gap: 10,
        padding: '10px 2px',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
        cursor: 'pointer',
        color: 'var(--dsw-alias-label-primary)',
      },
      toggleBody: { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 },
      toggleTitle: { fontSize: 13, fontWeight: 500, lineHeight: '19px', color: 'var(--dsw-alias-label-primary)' },
      toggleDesc: { fontSize: 12, lineHeight: '17px', color: 'var(--dsw-alias-label-secondary)' },
      actions: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, paddingTop: 4 },
      button: {
        padding: '7px 16px',
        fontSize: 12.5,
        fontWeight: 500,
        color: 'var(--dsw-alias-label-primary-foreground)',
        background: 'var(--dsw-alias-state-business-primary)',
        border: 'none',
        borderRadius: 'var(--dsw-radius-md, 8px)',
        cursor: 'pointer',
      },
      buttonQuiet: {
        padding: '6px 13px',
        fontSize: 12,
        fontWeight: 500,
        color: 'var(--dsw-alias-label-primary)',
        background: 'var(--dsw-alias-bg-layer-3)',
        border: '1px solid var(--dsw-alias-border-l4)',
        borderRadius: 'var(--dsw-radius-md, 8px)',
        cursor: 'pointer',
      },
      buttonDisabled: {
        opacity: 0.45,
        cursor: 'not-allowed',
      },
      status: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      error: { fontSize: 12, color: 'var(--dsw-alias-label-error)' },
      chip: {
        display: 'inline-block',
        padding: '2px 9px',
        fontSize: 11,
        lineHeight: '16px',
        borderRadius: 999,
        background: 'var(--dsw-alias-bg-layer-4)',
        color: 'var(--dsw-alias-label-secondary)',
      },
      disclosureBtn: {
        background: 'none',
        border: 'none',
        padding: '4px 0',
        cursor: 'pointer',
        textAlign: 'left',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        fontSize: 13.5,
        fontWeight: 600,
        color: 'var(--dsw-alias-label-primary)',
      },
      // ── dev 协调小标（conversation.composer.dock）──────────────
      // 开 = 绿点、关 = 灰点；颜色全走宿主主题 token，不写死。
      devChip: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '2px 8px',
        fontSize: 11,
        lineHeight: '16px',
        color: 'var(--dsw-alias-label-secondary)',
        background: 'var(--dsw-alias-bg-layer-3)',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 'var(--dsw-radius-sm, 4px)',
        cursor: 'default',
        userSelect: 'none',
        whiteSpace: 'nowrap',
      },
      devChipDotOn: {
        width: 6,
        height: 6,
        flex: 'none',
        borderRadius: '50%',
        background: 'var(--dsw-alias-state-success-primary)',
      },
      devChipDotOff: {
        width: 6,
        height: 6,
        flex: 'none',
        borderRadius: '50%',
        background: 'var(--dsw-alias-state-idle-primary)',
      },
      // 配置快照未就绪（loading / unavailable）⇒ 状态未知：中性色，不冒充"关"。
      devChipDotUnknown: {
        width: 6,
        height: 6,
        flex: 'none',
        borderRadius: '50%',
        background: 'var(--dsw-alias-label-secondary)',
        opacity: 0.5,
      },
      sep: {
        height: 1,
        background: 'var(--dsw-alias-border-l1)',
        border: 'none',
        margin: 0,
      },
    }

    const linesToArray = (s) => String(s ?? '').split('\n').map((x) => x.trim()).filter(Boolean)
    const arrayToLines = (a) => (Array.isArray(a) ? a.join('\n') : '')

    /** 把表单快照转成可编辑的草稿 */
    function draftOf(value) {
      const p = value?.persona ?? {}
      const pm = value?.phaseModel ?? {}
      const unifiedDev = value?.devMode?.enabled === true || value?.latent?.devMode === true
      const llmP = String(value?.llm?.defaultModel?.provider ?? '').trim()
      const llmM = String(value?.llm?.defaultModel?.model ?? '').trim()
      const useLlmPair = Boolean(llmP && llmM)
      return {
        activeId: p.activeId ?? '',
        newId: p.newId ?? '',
        userName: p.userName ?? '',
        assistantName: p.assistantName ?? '',
        selfDescription: p.selfDescription ?? '',
        coreTraits: arrayToLines(p.coreTraits),
        tone: p.tone ?? '',
        taboos: arrayToLines(p.taboos),
        regenerate: Boolean(p.regenerate),
        phaseMode: pm.mode ?? 'follow',
        phaseProvider: pm.provider ?? '',
        phaseModel: pm.model ?? '',
        snapProvider: useLlmPair ? llmP : (value?.snapshot?.model?.provider ?? ''),
        snapModel: useLlmPair ? llmM : (value?.snapshot?.model?.model ?? ''),
        proProvider: value?.proactive?.model?.provider ?? '',
        proModel: value?.proactive?.model?.model ?? '',
        jitrlEnabled: value?.jitrlEnabled !== false,
        recallCredit: value?.memory?.recallCredit !== false,
        factMemoryEnabled: value?.factMemory?.enabled !== false,
        factMemoryRetriever: ['lexical', 'latent', 'semantic'].includes(value?.factMemory?.retriever) ? value.factMemory.retriever : 'lexical',
        devModeEnabled: unifiedDev,
        latentMode: ['off', 'shadow', 'active'].includes(value?.latent?.mode) ? value.latent.mode : 'shadow',
        latentSuppressProse: value?.latent?.suppressProseSnapshot === true,
        latentAssociativePriming: value?.latent?.associativePriming === true,
        latentSelfUtteranceSeeds: value?.latent?.selfUtteranceSeeds === true,
        latentContextReinstatement: value?.latent?.contextReinstatement === true,
        latentSemanticBridge: value?.latent?.semanticBridge === true,
        latentNonlinearDynamics: value?.latent?.nonlinearDynamics === true,
        latentDevMode: unifiedDev,
        latentSediment: value?.latent?.sedimentEnabled !== false,
        personaPromptMode: ['full', 'core', 'none'].includes(p.promptMode) ? p.promptMode : 'full',
        impulseEngine: ['legacy', 'shadow', 'active'].includes(value?.proactive?.impulseEngine) ? value.proactive.impulseEngine : 'legacy',
        impulsePacing: value?.proactive?.impulsePacing === 'nhpp' ? 'nhpp' : 'legacy',
        temperamentMode: ['auto', 'calm', 'balanced', 'lively', 'vivid'].includes(value?.proactive?.temperamentMode) ? value.proactive.temperamentMode : 'auto',
        obsessionEnabled: value?.proactive?.obsession?.enabled === true,
        proactiveAllowGroupChat: value?.proactive?.allowGroupChat === true,
        proactivePaused: value?.proactive?.paused === true,
        proactiveExcludeSessions: arrayToLines(value?.proactive?.excludeSessions),
      }
    }

    function Field({ label, hint, children }) {
      return h('div', { style: S.row },
        label ? h('span', { style: S.label }, label) : null,
        children,
        hint ? h('span', { style: S.hint }, hint) : null,
      )
    }

    const NEBULA_CENTRE = 140
    const HARMONIC_PHASES = [0.2, 1.35, 2.5, 3.65, 4.8, 5.95]
    const HARMONIC_WEIGHTS = [11.0, 9.0, 7.6, 6.2, 5.0, 4.0]
    const SETTLED_LABELS = {
      settled: '澄明定相',
      adapting: '柔顺演化',
      fluid: '开放流变',
    }

    function finiteOr(v, fallback) {
      if (v === null || v === undefined || v === '' || typeof v === 'boolean') return fallback
      const n = Number(v)
      return Number.isFinite(n) ? n : fallback
    }

    function nebulaRingHash(posture, spectrum) {
      let hash = 0x811c9dc5
      const feed = (arr) => {
        if (!Array.isArray(arr)) return
        for (let i = 0; i < arr.length; i++) {
          const val = Math.round(finiteOr(arr[i], 0) * 1000)
          hash ^= (val & 0xffff)
          hash = Math.imul(hash, 0x01000193) >>> 0
        }
      }
      feed(posture)
      feed(spectrum)
      return (hash >>> 0).toString(36)
    }

    /** 6 阶极坐标傅里叶谐波有机闭合轮廓（纯几何映射，防 NaN，无数值刻度） */
    function buildHarmonicPath(posture, dispersion, baseR, ampScale, phaseOffset = 0, steps = 72, center = NEBULA_CENTRE) {
      const p = Array.isArray(posture) ? posture : [0, 0, 0, 0, 0, 0]
      const d = Array.isArray(dispersion) ? dispersion : [0.45, 0.45, 0.45, 0.45, 0.45, 0.45]
      const safeSteps = Number.isInteger(steps) && steps >= 6 ? Math.min(180, steps) : 72
      const safeCenter = finiteOr(center, NEBULA_CENTRE)
      const safeBaseR = Math.max(24, Math.min(114, finiteOr(baseR, 64)))
      const safeAmpScale = Math.max(0, Math.min(3, finiteOr(ampScale, 1)))
      const safePhaseOffset = finiteOr(phaseOffset, 0)
      const pts = []
      for (let i = 0; i < safeSteps; i++) {
        const theta = (Math.PI * 2 * i) / safeSteps
        let mod = 0
        for (let k = 0; k < 6; k++) {
          const pk = Math.max(-1, Math.min(1, finiteOr(p[k], 0)))
          const dk = Math.max(0, Math.min(1, finiteOr(d[k], 0.45)))
          const amp = (HARMONIC_WEIGHTS[k] * pk + 3.4 * (dk - 0.35)) * safeAmpScale
          mod += amp * Math.cos((k + 1) * theta + HARMONIC_PHASES[k] + safePhaseOffset)
        }
        const r = Math.max(24, Math.min(118, safeBaseR + mod))
        const x = (safeCenter + r * Math.cos(theta)).toFixed(1)
        const y = (safeCenter + r * Math.sin(theta)).toFixed(1)
        pts.push(`${i === 0 ? 'M' : 'L'} ${x} ${y}`)
      }
      return `${pts.join(' ')} Z`
    }

    /** 确定性星场微尘（由 posture/spectrum 哈希驱动，绝不使用 Math.random） */
    function buildDeterministicStars(posture, spectrum, count = 16) {
      let seed = 0x9e3779b9
      const feed = (arr) => {
        if (!Array.isArray(arr)) return
        for (let i = 0; i < arr.length; i++) {
          seed = (Math.imul(seed ^ (Math.round(finiteOr(arr[i], 0) * 997) & 0xffff), 0x85ebca6b) >>> 0)
        }
      }
      feed(posture)
      feed(spectrum)
      const next = () => {
        seed = (seed + 0x6d2b79f5) >>> 0
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
      const stars = []
      for (let i = 0; i < count; i++) {
        const angle = next() * Math.PI * 2
        const dist = 104 + next() * 30
        const x = (NEBULA_CENTRE + Math.cos(angle) * dist).toFixed(1)
        const y = (NEBULA_CENTRE + Math.sin(angle) * dist).toFixed(1)
        const r = (0.55 + next() * 1.05).toFixed(2)
        const op = (0.22 + next() * 0.56).toFixed(2)
        const warm = i % 3 === 0
        stars.push({ key: `star-${i}`, x, y, r, op, warm })
      }
      return stars
    }

    /** 无所住 · 相态干涉星云环（深空星盘观测舱 · 纯声明式 SVG · 0 GPU / 0 Hook / 0 <text>） */
    function LatentNebulaRing({ latent }) {
      const visual = latent?.visual && typeof latent.visual === 'object' && !Array.isArray(latent.visual)
        ? latent.visual
        : null
      if (!visual) return null
      const posture = Array.isArray(visual.posture) ? visual.posture : [0, 0, 0, 0, 0, 0]
      const rawDisp = Array.isArray(visual.dispersion) && visual.dispersion.length
        ? visual.dispersion
        : [0.45, 0.45, 0.45, 0.45, 0.45, 0.45]
      const dispersion = rawDisp.map((v) => Math.max(0, Math.min(1, finiteOr(v, 0.45))))
      const spectrum = Array.isArray(visual.spectrum) ? visual.spectrum : []
      const avgSigma = dispersion.reduce((a, b) => a + b, 0) / dispersion.length
      const spreadGain = Math.max(0.62, Math.min(1.55, 0.68 + avgSigma * 0.92))
      const settledKey = typeof latent?.settledness === 'string' ? latent.settledness : 'adapting'
      const settledLabel = Object.prototype.hasOwnProperty.call(SETTLED_LABELS, settledKey)
        ? SETTLED_LABELS[settledKey]
        : SETTLED_LABELS.adapting
      const breathDur = settledKey === 'settled' ? '11s' : (settledKey === 'fluid' ? '5.2s' : '7.8s')
      const orbitDur = settledKey === 'settled' ? '64s' : (settledKey === 'fluid' ? '32s' : '46s')
      const coronaDur = settledKey === 'settled' ? '84s' : (settledKey === 'fluid' ? '44s' : '62s')
      const ringUid = nebulaRingHash(posture, spectrum)
      const bloomId = `arupa-nebula-bloom-${ringUid}`
      const cyanGradId = `arupa-nebula-cyan-${ringUid}`
      const goldGradId = `arupa-nebula-gold-${ringUid}`
      const coreGlowId = `arupa-nebula-core-${ringUid}`
      const haloFilterId = `arupa-nebula-halo-${ringUid}`
      const tightFilterId = `arupa-nebula-tight-${ringUid}`

      const outerHaloPath = buildHarmonicPath(posture, dispersion, 76 + avgSigma * 12, 1.16 * spreadGain, 0, 84, NEBULA_CENTRE)
      const midWavePath = buildHarmonicPath(posture, dispersion, 62, 0.90 * spreadGain, 0.72, 84, NEBULA_CENTRE)
      const innerCorePath = buildHarmonicPath(posture, dispersion, 47, 0.66, 1.38, 72, NEBULA_CENTRE)
      const ghostPath = Array.isArray(visual.prevPosture) && visual.prevPosture.length === 6
        ? buildHarmonicPath(visual.prevPosture, dispersion, 67, 0.86, 0.35, 72, NEBULA_CENTRE)
        : null

      const seeds = Array.isArray(latent?.illuminatedSeeds)
        ? latent.illuminatedSeeds
            .filter((s) => s && typeof s === 'object' && typeof s.label === 'string' && s.label.trim())
            .slice(0, 4)
        : []

      // 36 道精密星盘方位刻度（四向主刻度加长）
      const azimuthTicks = []
      for (let i = 0; i < 36; i++) {
        const angle = (Math.PI * 2 * i) / 36 - Math.PI / 2
        const cardinal = i % 9 === 0
        const major = i % 3 === 0
        const r1 = cardinal ? 116 : (major ? 119 : 120.5)
        const r2 = cardinal ? 126.5 : (major ? 124.5 : 123)
        azimuthTicks.push(h('line', {
          key: `tick-${i}`,
          x1: (NEBULA_CENTRE + r1 * Math.cos(angle)).toFixed(1),
          y1: (NEBULA_CENTRE + r1 * Math.sin(angle)).toFixed(1),
          x2: (NEBULA_CENTRE + r2 * Math.cos(angle)).toFixed(1),
          y2: (NEBULA_CENTRE + r2 * Math.sin(angle)).toFixed(1),
          stroke: cardinal ? '#E8B86D' : '#8FA5C4',
          strokeWidth: cardinal ? 1.25 : 0.75,
          strokeOpacity: cardinal ? 0.68 : (major ? 0.32 : 0.16),
          strokeLinecap: 'round',
        }))
      }

      // 确定性外环微星
      const microStars = buildDeterministicStars(posture, spectrum, 16).map((st) =>
        h('circle', {
          key: st.key,
          cx: st.x,
          cy: st.y,
          r: st.r,
          fill: st.warm ? '#FFF0C8' : '#D2FCFD',
          fillOpacity: st.op,
        }),
      )

      // 32 束反向慢旋径向频谱星冕（青/金双色能量尖端）
      const binTotal = 32
      const radialFilaments = []
      for (let i = 0; i < binTotal; i++) {
        const angle = (Math.PI * 2 * i) / binTotal - Math.PI / 2
        const specIdx = spectrum.length ? (i % spectrum.length) : i
        const energy = Math.max(0, Math.min(1, finiteOr(spectrum[specIdx], 0)))
        const rInner = 90
        const rOuter = 94 + energy * 24
        const x1 = (NEBULA_CENTRE + rInner * Math.cos(angle)).toFixed(1)
        const y1 = (NEBULA_CENTRE + rInner * Math.sin(angle)).toFixed(1)
        const x2 = (NEBULA_CENTRE + rOuter * Math.cos(angle)).toFixed(1)
        const y2 = (NEBULA_CENTRE + rOuter * Math.sin(angle)).toFixed(1)
        const warm = i % 4 === 0
        const strokeColor = warm ? '#E8B86D' : '#5CE1E6'
        const op = (0.14 + energy * 0.68).toFixed(2)
        radialFilaments.push(
          h('line', {
            key: `ray-${i}`,
            x1, y1, x2, y2,
            stroke: strokeColor,
            strokeWidth: energy > 0.45 ? 1.45 : 0.9,
            strokeLinecap: 'round',
            strokeOpacity: op,
          }),
          energy > 0.14 ? h('circle', {
            key: `mote-${i}`,
            cx: x2, cy: y2,
            r: (0.9 + energy * 1.45).toFixed(2),
            fill: warm ? '#FFF0C8' : '#D2FCFD',
            fillOpacity: (0.28 + energy * 0.62).toFixed(2),
          }) : null,
        )
      }

      // 6 颗谐波共振星节点（半径随 |posture[k]| 连续调制，严格防 NaN）
      const resonanceNodes = []
      for (let k = 0; k < 6; k++) {
        const pk = Math.max(-1, Math.min(1, finiteOr(posture[k], 0)))
        const dk = Math.max(0, Math.min(1, finiteOr(dispersion[k], 0.45)))
        const theta = (Math.PI * 2 * k) / 6 + HARMONIC_PHASES[k] * 0.4
        const r = Math.max(38, Math.min(92, (k % 2 === 0 ? 62 : 47) + pk * 10 + (dk - 0.35) * 6))
        const nx = (NEBULA_CENTRE + r * Math.cos(theta)).toFixed(1)
        const ny = (NEBULA_CENTRE + r * Math.sin(theta)).toFixed(1)
        const nr = (1.5 + Math.abs(pk) * 1.9).toFixed(2)
        const isGold = k % 2 === 0
        resonanceNodes.push(
          h('circle', {
            key: `rnode-halo-${k}`,
            cx: nx, cy: ny, r: (Number(nr) * 2.2).toFixed(2),
            fill: isGold ? '#E8B86D' : '#5CE1E6',
            fillOpacity: '0.22',
          }),
          h('circle', {
            key: `rnode-core-${k}`,
            cx: nx, cy: ny, r: nr,
            fill: isGold ? '#FFF0C8' : '#D2FCFD',
            fillOpacity: '0.95',
          }),
        )
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' } },
        h('div', {
          style: {
            width: '100%',
            boxSizing: 'border-box',
            background: 'radial-gradient(circle at 50% 45%, #101B33 0%, #070C17 68%, #050810 100%)',
            borderRadius: 'var(--dsw-radius-md, 10px)',
            border: '1px solid rgba(92, 225, 230, 0.2)',
            padding: '14px 10px 12px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 8,
          },
        },
        h('svg', {
          viewBox: '0 0 280 280',
          width: '100%',
          style: { maxWidth: 248, height: 'auto', display: 'block', margin: '0 auto', overflow: 'visible' },
          role: 'img',
          'aria-label': `相态干涉星云环（${settledLabel}）`,
        },
        h('defs', null,
          h('radialGradient', { id: bloomId, cx: '50%', cy: '50%', r: '50%' },
            h('stop', { offset: '0%', stopColor: '#5CE1E6', stopOpacity: '0.32' }),
            h('stop', { offset: '38%', stopColor: '#7B6CF6', stopOpacity: '0.18' }),
            h('stop', { offset: '74%', stopColor: '#0D1730', stopOpacity: '0.08' }),
            h('stop', { offset: '100%', stopColor: '#050810', stopOpacity: '0' }),
          ),
          h('linearGradient', { id: cyanGradId, x1: '0%', y1: '0%', x2: '100%', y2: '100%' },
            h('stop', { offset: '0%', stopColor: '#7B6CF6', stopOpacity: '0.68' }),
            h('stop', { offset: '52%', stopColor: '#5CE1E6', stopOpacity: '0.96' }),
            h('stop', { offset: '100%', stopColor: '#D2FCFD', stopOpacity: '0.98' }),
          ),
          h('linearGradient', { id: goldGradId, x1: '0%', y1: '0%', x2: '100%', y2: '0%' },
            h('stop', { offset: '0%', stopColor: '#E8B86D', stopOpacity: '0.52' }),
            h('stop', { offset: '50%', stopColor: '#FFF0C8', stopOpacity: '0.95' }),
            h('stop', { offset: '100%', stopColor: '#E8B86D', stopOpacity: '0.62' }),
          ),
          h('radialGradient', { id: coreGlowId, cx: '50%', cy: '50%', r: '50%' },
            h('stop', { offset: '0%', stopColor: '#FFFFFF', stopOpacity: '0.98' }),
            h('stop', { offset: '40%', stopColor: '#D2FCFD', stopOpacity: '0.65' }),
            h('stop', { offset: '100%', stopColor: '#5CE1E6', stopOpacity: '0' }),
          ),
          h('filter', { id: haloFilterId, x: '-25%', y: '-25%', width: '150%', height: '150%' },
            h('feGaussianBlur', { stdDeviation: '3.2', result: 'blur' }),
            h('feMerge', null,
              h('feMergeNode', { in: 'blur' }),
              h('feMergeNode', { in: 'SourceGraphic' }),
            ),
          ),
          h('filter', { id: tightFilterId, x: '-30%', y: '-30%', width: '160%', height: '160%' },
            h('feGaussianBlur', { stdDeviation: '1.6', result: 'sblur' }),
            h('feMerge', null,
              h('feMergeNode', { in: 'sblur' }),
              h('feMergeNode', { in: 'SourceGraphic' }),
            ),
          ),
        ),
        // 深空星云辉光底衬
        h('circle', { cx: NEBULA_CENTRE, cy: NEBULA_CENTRE, r: 128, fill: `url(#${bloomId})` }),
        // 确定性背景微星
        h('g', null, ...microStars),
        // 精密星盘子午圈与 36 道方位刻度 + 倾角透视星环（呼应 Icon / Hero）
        h('circle', {
          cx: NEBULA_CENTRE, cy: NEBULA_CENTRE, r: 122,
          fill: 'none', stroke: '#8FA5C4', strokeOpacity: 0.16, strokeWidth: 0.85,
        }),
        h('circle', {
          cx: NEBULA_CENTRE, cy: NEBULA_CENTRE, r: 90,
          fill: 'none', stroke: '#5CE1E6', strokeOpacity: 0.12, strokeWidth: 0.7, strokeDasharray: '2 5',
        }),
        h('g', null, ...azimuthTicks),
        h('ellipse', {
          cx: NEBULA_CENTRE, cy: NEBULA_CENTRE, rx: 114, ry: 34,
          transform: `rotate(-24 ${NEBULA_CENTRE} ${NEBULA_CENTRE})`,
          fill: 'none', stroke: '#5CE1E6', strokeOpacity: 0.22, strokeWidth: 0.9, strokeDasharray: '4 6',
        }),
        // 反向慢旋 32 束双色径向频谱星冕
        h('g', null,
          ...radialFilaments,
          h('animateTransform', {
            attributeName: 'transform',
            type: 'rotate',
            from: `360 ${NEBULA_CENTRE} ${NEBULA_CENTRE}`,
            to: `0 ${NEBULA_CENTRE} ${NEBULA_CENTRE}`,
            dur: coronaDur,
            repeatCount: 'indefinite',
          }),
        ),
        // 主干涉星云环组（慢速正向旋转 + 呼吸明暗）
        h('g', null,
          ghostPath
            ? h('path', {
                d: ghostPath,
                fill: 'none',
                stroke: '#94A3B8',
                strokeWidth: 1,
                strokeDasharray: '3 5',
                strokeOpacity: 0.42,
              })
            : null,
          h('path', {
            d: outerHaloPath,
            fill: `url(#${cyanGradId})`,
            fillOpacity: 0.08,
            stroke: `url(#${cyanGradId})`,
            strokeWidth: 1.7,
            strokeOpacity: 0.56,
            filter: `url(#${haloFilterId})`,
          },
          h('animate', {
            attributeName: 'stroke-opacity',
            values: '0.34;0.74;0.34',
            dur: breathDur,
            repeatCount: 'indefinite',
          })),
          h('path', {
            d: midWavePath,
            fill: 'none',
            stroke: `url(#${goldGradId})`,
            strokeWidth: 1.45,
            strokeOpacity: 0.86,
          }),
          h('path', {
            d: innerCorePath,
            fill: '#5CE1E6',
            fillOpacity: 0.12,
            stroke: '#D2FCFD',
            strokeWidth: 1.45,
            strokeOpacity: 0.82,
          },
          h('animate', {
            attributeName: 'fill-opacity',
            values: '0.07;0.20;0.07',
            dur: breathDur,
            repeatCount: 'indefinite',
          })),
          ...resonanceNodes,
          h('animateTransform', {
            attributeName: 'transform',
            type: 'rotate',
            from: `0 ${NEBULA_CENTRE} ${NEBULA_CENTRE}`,
            to: `360 ${NEBULA_CENTRE} ${NEBULA_CENTRE}`,
            dur: orbitDur,
            repeatCount: 'indefinite',
          }),
        ),
        // 中心「无所住」孔径与呼吸星核
        h('circle', {
          cx: NEBULA_CENTRE,
          cy: NEBULA_CENTRE,
          r: 15,
          fill: '#060A14',
          fillOpacity: 0.88,
          stroke: 'rgba(210, 252, 253, 0.28)',
          strokeWidth: 0.9,
        }),
        h('circle', {
          cx: NEBULA_CENTRE,
          cy: NEBULA_CENTRE,
          r: 10.5,
          fill: `url(#${coreGlowId})`,
          opacity: '0.58',
        }),
        h('g', { stroke: '#EBF9FC', strokeOpacity: '0.68', strokeWidth: '0.85', strokeLinecap: 'round' },
          h('line', { x1: NEBULA_CENTRE - 8.5, y1: NEBULA_CENTRE, x2: NEBULA_CENTRE + 8.5, y2: NEBULA_CENTRE }),
          h('line', { x1: NEBULA_CENTRE, y1: NEBULA_CENTRE - 8.5, x2: NEBULA_CENTRE, y2: NEBULA_CENTRE + 8.5 }),
        ),
        h('circle', {
          cx: NEBULA_CENTRE,
          cy: NEBULA_CENTRE,
          r: 3.1,
          fill: '#FFFFFF',
          filter: `url(#${tightFilterId})`,
        },
        h('animate', {
          attributeName: 'r',
          values: '2.4;4.0;2.4',
          dur: breathDur,
          repeatCount: 'indefinite',
        })),
        ),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center' } },
          h('span', {
            style: {
              display: 'inline-block',
              padding: '2px 9px',
              fontSize: 11,
              lineHeight: '16px',
              borderRadius: 999,
              background: 'rgba(92, 225, 230, 0.14)',
              border: '1px solid rgba(92, 225, 230, 0.28)',
              color: '#D2FCFD',
            },
          }, settledLabel),
          ...seeds.map((s) => h('span', {
            key: s.id || s.label,
            style: {
              display: 'inline-block',
              padding: '2px 9px',
              fontSize: 11,
              lineHeight: '16px',
              borderRadius: 999,
              background: 'rgba(232, 184, 109, 0.12)',
              border: '1px solid rgba(232, 184, 109, 0.26)',
              color: '#F5E4BE',
            },
          }, s.label)),
        ),
        ),
      )
    }

    /**
     * 取一个会话 id —— `workspaceFiles.read` 需要一个 session 作用域。
     *
     * ⚠️ 2026-11-28 · P1-1：只取**第一个**（最近活跃的）会话，不再像旧实现
     * 那样遍历前 8 个会话盲读。文件路径是绝对的、唯一的，不需要碰运气。
     */
    async function firstSessionId(ctx) {
      // ⚠️ `session/list` 的签名是 `list(_request, signal?)`，`_request` 是
      //    `SessionListRequest`（`{cursor?: string}`，strict 模式 additionalProperties:false）。
      //    不传参数会直接报 "expected 1 business argument(s) ... got 0"
      //    （2026-11-14 实测）。所以必须显式给一个空对象。
      const sessionList = await ctx.remote?.session?.list?.({})
      const payload = sessionList?.value ?? sessionList
      const rows = Array.isArray(payload)
        ? payload
        : (payload?.sessions ?? payload?.items ?? payload?.rows ?? [])
      const id = (Array.isArray(rows) ? rows : [])
        .map((r) => r?.id ?? r?.sessionId ?? r?.session?.id)
        .find(Boolean)
      return id ?? null
    }

    /**
     * 读一个**绝对路径**文件。
     *
     * 返回结构坑（2026-11-14）：Remote 可能被网关包一层 `{ ok, value }`，
     * 正文在 `.value.text` —— 直接取 `.text` 会一直报"空"。
     */
    async function readAbsoluteFile(ctx, sid, absPath, limit = 400) {
      const raw = await ctx.remote?.workspaceFiles?.read?.(sid, absPath, { limit })
      // 网关失败时可能给 `{ ok:false, error }` 而不是抛异常
      if (raw && raw.ok === false) {
        throw new Error(String(raw.error?.message ?? raw.error ?? '读取被拒'))
      }
      const file = raw?.value ?? raw
      const text = typeof file === 'string'
        ? file
        : (file?.text ?? file?.content ?? '')
      if (!text) {
        const shape = file && typeof file === 'object' ? Object.keys(file).join(',') : typeof file
        throw new Error(`文件为空（返回结构: ${shape || '空'}）`)
      }
      return text
    }

    /**
     * 从索引 map 里选出**本宿主**对应的 entry。
     *
     * configForms 快照天然 host 专属 ⇒ 用本宿主的配置做匹配键：
     *   显式 dataRoot → 显式 stateDir → 人格 activeId → assistantName → 最新 entry。
     * 单实例（只有一条）永远直接命中；多实例无法区分时退回最新（并已在文档注明限制）。
     *
     * @param {Record<string,object>} entries - 索引 v2 的 entries（dataRoot → entry）
     * @param {object|null} value - 本宿主 configForms 快照的 value
     * @returns {object|null}
     */
    function pickDiscoveryEntry(entries, value) {
      const list = Object.values(entries ?? {}).filter((e) => e && typeof e.views === 'object' && e.views)
      if (!list.length) return null
      if (list.length === 1) return list[0]
      const cfgDataRoot = String(value?.dataRoot ?? '')
      const cfgStateDir = String(value?.stateDir ?? '')
      const activeId = String(value?.persona?.activeId ?? '')
      const assistantName = String(value?.persona?.assistantName ?? '')
      const by = (pred) => list.find(pred)
      return (cfgDataRoot && by((e) => String(e.configDataRoot ?? '') === cfgDataRoot))
        || (cfgStateDir && by((e) => String(e.configStateDir ?? '') === cfgStateDir))
        || (activeId && by((e) => String(e.activeId ?? '') === activeId))
        || (assistantName && by((e) => String(e.assistantName ?? '') === assistantName))
        || list.slice().sort((a, b) => String(b.generatedAt ?? '').localeCompare(String(a.generatedAt ?? '')))[0]
    }

    /**
     * 定位 Host 写的视图指针索引，返回 `{ sid, views }`。
     *
     * `views` = `{ personas: '<stateDir>/views/personas.json', facts: '…' }`。
     * 没有 `$host.home`（客户端服务未就绪/非 DSH 浏览器）⇒ null，页面优雅降级。
     * 索引 v2 = 按 dataRoot 建键的 map（选本宿主 entry）；兼容旧 v1 单实例格式。
     */
    async function loadViewIndex(ctx) {
      const home = ctx.remote?.$host?.home
      if (!home) return null
      const sid = await firstSessionId(ctx)
      if (!sid) return null
      const text = await readAbsoluteFile(ctx, sid, joinHostPath(home, VIEWS_DISCOVERY))
      const parsed = JSON.parse(text)
      let views = null
      if (parsed && parsed.version === 2 && parsed.entries && typeof parsed.entries === 'object') {
        let value = null
        try { value = ctx.configForms?.get?.(NS)?.getSnapshot?.()?.value ?? null } catch { value = null }
        views = pickDiscoveryEntry(parsed.entries, value)?.views ?? null
      } else if (parsed && typeof parsed.views === 'object' && parsed.views) {
        views = parsed.views   // 旧 v1 单实例索引（升级过渡期兼容）
      }
      if (!views) return null
      return { sid, views }
    }

    /** 读一个视图（`personas` / `facts` / `presence`）；读不到抛错，由调用方降级 */
    async function readView(ctx, name) {
      const index = await loadViewIndex(ctx)
      const absPath = index?.views?.[name]
      if (!absPath) throw new Error(`视图索引里没有 ${name}（Host 可能还没写）`)
      const limit = (name === 'presence' || name === 'wiki') ? 2000 : 400
      return JSON.parse(await readAbsoluteFile(ctx, index.sid, absPath, limit))
    }

    /**
     * 读「可选用人格」清单。
     *
     * 链路（2026-11-28 · P1-1）：`$host.home` → 指针索引 → `<stateDir>/views/personas.json`。
     * 全程可能因为权限/会话为空而失败，失败就返回 []，页面自动退回输入框。
     */
    async function loadPersonaOptions(ctx) {
      try {
        const parsed = await readView(ctx, 'personas')
        const personas = Array.isArray(parsed?.personas) ? parsed.personas : []
        if (!personas.length) return { options: [], error: '清单里没有条目' }
        return { options: personas, active: parsed?.active ?? null, error: '' }
      } catch (err) {
        return { options: [], error: String(err?.message ?? err) }
      }
    }

    /**
     * 读事实记忆浏览视图（v1.1.0 · P3）。
     * Host 写 `<stateDir>/views/facts.json`（每 10 分钟刷新），
     * 客户端经与人格清单相同的指针索引读回。失败返回 null。
     */
    async function loadFactView(ctx) {
      try {
        const parsed = await readView(ctx, 'facts')
        return parsed && Array.isArray(parsed.facts) ? parsed : null
      } catch {
        return null
      }
    }

    /**
     * 读共在显影视图（住相 + 末那识演化时间轴 + 记忆温度带）。
     * Host 写 `<stateDir>/views/presence.json`，失败返回 null 优雅降级。
     */
    async function loadPresenceView(ctx) {
      try {
        const parsed = await readView(ctx, 'presence')
        return parsed && typeof parsed === 'object' ? parsed : null
      } catch {
        return null
      }
    }

    /**
     * 读白盒 Wiki 只读视图（CORE.md + VAULT/ Markdown，无 Obsidian 依赖）。
     * Host 写 `<stateDir>/views/wiki.json`，失败返回 null 优雅降级。
     */
    async function loadWikiView(ctx) {
      try {
        const parsed = await readView(ctx, 'wiki')
        return parsed && Array.isArray(parsed.docs) ? parsed : null
      } catch {
        return null
      }
    }

    /** 轻量 XSS 安全行内 Markdown（仅支持 **加粗** 与 `行内代码`，零 HTML 注入） */
    function renderInlineMarkdown(rawLine) {
      const text = redactDisplayText(rawLine)
      const nodes = []
      const re = /(\*\*[^*]+\*\*|`[^`]+`)/g
      let last = 0
      let idx = 0
      let m
      while ((m = re.exec(text)) !== null) {
        if (m.index > last) nodes.push(text.slice(last, m.index))
        const token = m[0]
        if (token.startsWith('**') && token.endsWith('**')) {
          nodes.push(h('strong', { key: `b-${idx++}`, style: { fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, token.slice(2, -2)))
        } else {
          nodes.push(h('code', {
            key: `c-${idx++}`,
            style: {
              padding: '1px 5px',
              borderRadius: 4,
              background: 'var(--dsw-alias-bg-layer-3)',
              border: '1px solid var(--dsw-alias-border-l1)',
              fontSize: '0.9em',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
            },
          }, token.slice(1, -1)))
        }
        last = m.index + token.length
      }
      if (last < text.length) nodes.push(text.slice(last))
      return nodes.length ? nodes : [text]
    }

    /** 轻量 XSS 安全块级 Markdown（标题 / 引用 / 列表 / 分隔线 / 代码块 / 段落，零 dangerouslySetInnerHTML） */
    function renderSimpleMarkdown(rawText) {
      const lines = String(rawText ?? '').split(/\r?\n/)
      const out = []
      let i = 0
      let keyIdx = 0
      while (i < lines.length) {
        const line = lines[i]
        const trimmed = line.trim()
        if (!trimmed) { i++; continue }
        if (trimmed.startsWith('```')) {
          const codeLines = []
          i++
          while (i < lines.length && !lines[i].trim().startsWith('```')) {
            codeLines.push(redactDisplayText(lines[i]))
            i++
          }
          if (i < lines.length) i++
          out.push(h('pre', {
            key: `pre-${keyIdx++}`,
            style: {
              margin: '6px 0',
              padding: '10px 12px',
              borderRadius: 6,
              background: 'var(--dsw-alias-bg-layer-3)',
              border: '1px solid var(--dsw-alias-border-l1)',
              overflowX: 'auto',
              fontSize: 12,
              lineHeight: '18px',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
              color: 'var(--dsw-alias-label-primary)',
            },
          }, codeLines.join('\n')))
          continue
        }
        if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
          out.push(h('hr', { key: `hr-${keyIdx++}`, style: { border: 'none', borderTop: '1px solid var(--dsw-alias-border-l1)', margin: '10px 0' } }))
          i++
          continue
        }
        const hm = /^(#{1,3})\s+(.+?)\s*$/.exec(trimmed)
        if (hm) {
          const lvl = hm[1].length
          out.push(h(lvl === 1 ? 'h4' : 'div', {
            key: `h-${keyIdx++}`,
            style: {
              margin: lvl === 1 ? '4px 0 8px' : '12px 0 4px',
              fontSize: lvl === 1 ? 15 : (lvl === 2 ? 13.5 : 12.5),
              fontWeight: 600,
              lineHeight: '21px',
              color: 'var(--dsw-alias-label-primary)',
            },
          }, ...renderInlineMarkdown(hm[2])))
          i++
          continue
        }
        if (trimmed.startsWith('>')) {
          const qLines = []
          while (i < lines.length && lines[i].trim().startsWith('>')) {
            qLines.push(lines[i].trim().replace(/^>\s?/, ''))
            i++
          }
          out.push(h('blockquote', {
            key: `q-${keyIdx++}`,
            style: {
              margin: '6px 0',
              paddingLeft: 12,
              borderLeft: '2px solid var(--dsw-alias-state-business-primary)',
              color: 'var(--dsw-alias-label-secondary)',
              lineHeight: '21px',
            },
          }, ...renderInlineMarkdown(qLines.join(' '))))
          continue
        }
        if (/^[-*+]\s+/.test(trimmed)) {
          const items = []
          while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
            items.push(h('li', { key: `li-${keyIdx++}`, style: { marginBottom: 3 } }, ...renderInlineMarkdown(lines[i].trim().replace(/^[-*+]\s+/, ''))))
            i++
          }
          out.push(h('ul', { key: `ul-${keyIdx++}`, style: { margin: '4px 0 8px', paddingLeft: 18, lineHeight: '21px' } }, ...items))
          continue
        }
        if (/^\d+\.\s+/.test(trimmed)) {
          const items = []
          while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
            items.push(h('li', { key: `oli-${keyIdx++}`, style: { marginBottom: 3 } }, ...renderInlineMarkdown(lines[i].trim().replace(/^\d+\.\s+/, ''))))
            i++
          }
          out.push(h('ol', { key: `ol-${keyIdx++}`, style: { margin: '4px 0 8px', paddingLeft: 18, lineHeight: '21px' } }, ...items))
          continue
        }
        out.push(h('p', {
          key: `p-${keyIdx++}`,
          style: { margin: '4px 0 8px', lineHeight: '22px', color: 'var(--dsw-alias-label-primary)' },
        }, ...renderInlineMarkdown(trimmed)))
        i++
      }
      return out
    }

    /** 显影展示与共在手记脱敏（Issue #7 防呆兜底，与服务端 seeds/presence 同口径） */
    function redactDisplayText(raw) {
      return String(raw ?? '')
        .replace(/(?<![A-Za-z0-9-])(cli|ou|oc|om|on|app)_(?:(?=[A-Za-z0-9_-]*[0-9])[A-Za-z0-9_-]{4,}|[A-Za-z0-9_-]{12,})(?:…|\.\.\.)?/gi, '$1_***')
        .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,})\b/g, '***')
        .replace(/(?<![A-Za-z0-9\\])\\\\[A-Za-z0-9_.-]+(?:\\[^\s\r\n\\/`"'，。；：)\]}>）\]」]+(?:(?: [A-Za-z0-9_.-]+)+(?=(?:\\)|\.[A-Za-z0-9]{1,8}(?:$|[\s`"'，。；：)\]}>）\]」])))?(?:\.[A-Za-z0-9]{1,8})?)+/g, '[path]')
        .replace(/(?<![A-Za-z0-9])[A-Za-z]:(?:(?:\\|\/)[^\s\r\n\\/`"'，。；：)\]}>）\]」]+(?:(?: [A-Za-z0-9_.-]+)+(?=(?:\\|\/)|\.[A-Za-z0-9]{1,8}(?:$|[\s`"'，。；：)\]}>）\]」])))?(?:\.[A-Za-z0-9]{1,8})?)+/g, '[path]')
        .replace(/(?<![A-Za-z0-9:])\/(?:Users|home|root|var|tmp|opt|private|mnt)(?:\/[^\s\r\n\\/`"'，。；：)\]}>）\]」]+(?:(?: [A-Za-z0-9_.-]+)+(?=\/|\.[A-Za-z0-9]{1,8}(?:$|[\s`"'，。；：)\]}>）\]」])))?(?:\.[A-Za-z0-9]{1,8})?)+/g, '[path]')
    }

    /** 浏览器侧渲染「共在手记」Markdown（无磁盘路径、相层不打分） */
    function formatPresenceMarkdown(pv) {
      const v = pv && typeof pv === 'object' ? pv : {}
      const cleanLine = (s, max = 320) => redactDisplayText(s).replace(/\s*\r?\n+\s*/g, ' ').trim().slice(0, max)
      const assistant = cleanLine(v.assistantName || '助手', 60) || '助手'
      const user = cleanLine(v.userName || '用户', 60) || '用户'
      const dateTag = String(v.generatedAt ?? '').slice(0, 10) || 'unknown-date'
      const curQuestions = Array.isArray(v.current?.questions) ? v.current.questions : []
      const lines = [
        `# ${assistant} × ${user} · 共在手记`,
        '',
        `> 生成于 ${dateTag} · 仅记录存在显影与共同时间线索（相层不打分）`,
        '',
        '## 此刻住相',
        '',
      ]
      if (v.current?.dwelling || v.current?.anchor || curQuestions.length > 0) {
        if (v.current.dwelling) lines.push(`> ${redactDisplayText(v.current.dwelling).replace(/\r?\n/g, '\n> ')}`, '')
        if (v.current.anchor) lines.push(`- 演化锚点：${cleanLine(v.current.anchor, 300)}`)
        for (const q of curQuestions) {
          lines.push(`- **${cleanLine(q?.key, 16)} ${cleanLine(q?.label, 32)}**：${cleanLine(q?.text, 600)}`)
        }
      } else if (v.latent && typeof v.latent === 'object' && v.latent.dwellingText) {
        if (v.latent.orientationSummary) lines.push(`> ${cleanLine(v.latent.orientationSummary, 240)}`, '')
        lines.push(`> ${cleanLine(v.latent.dwellingText, 600)}`)
        const seeds = Array.isArray(v.latent.illuminatedSeeds)
          ? v.latent.illuminatedSeeds.map((s) => cleanLine(s?.label, 120)).filter(Boolean)
          : []
        if (seeds.length) lines.push(`- 点亮种子：${seeds.join(' / ')}`)
      } else {
        lines.push('（等待首个 5-day reflect 周期完成后显影。）')
      }
      lines.push('', '## 末那识演化时间轴', '')
      const cycles = Array.isArray(v.cycles) ? v.cycles : []
      if (cycles.length) {
        for (const c of cycles) {
          if (!c || typeof c !== 'object') continue
          lines.push(`### ${cleanLine(c.date, 32)}`)
          if (c.evolutionAnchor) lines.push(`- 演化轨迹：${cleanLine(c.evolutionAnchor, 300)}`)
          if (c.totalObservation) lines.push(`- 周期观察：${cleanLine(c.totalObservation, 320)}`)
          for (const q of (Array.isArray(c.questions) ? c.questions : [])) {
            lines.push(`- **${cleanLine(q?.short, 16)} ${cleanLine(q?.label, 32)}**：${cleanLine(q?.text, 600)}`)
          }
          lines.push('')
        }
      } else {
        lines.push('（暂无已归档的 5 天周期记录。）', '')
      }
      const mt = v.memoryTemperature
      if (mt?.counts) {
        lines.push('## 记忆温度带', '', `非作废共 ${mt.totalCurrent ?? 0} 条：钉住 ${mt.counts.pinned ?? 0} · 活跃 ${mt.counts.active ?? 0} · 淡出中 ${mt.counts.fading ?? 0} · 已归档 ${mt.counts.archived ?? 0}`)
        const bands = [
          ['核心钉住', Array.isArray(mt.bands?.pinned) ? mt.bands.pinned : []],
          ['鲜活活跃', Array.isArray(mt.bands?.active) ? mt.bands.active : []],
          ['正在淡出', Array.isArray(mt.bands?.fading) ? mt.bands.fading : []],
        ]
        for (const [title, items] of bands) {
          if (!items.length) continue
          lines.push('', `### ${title}`)
          for (const x of items) {
            lines.push(`- ${cleanLine(x?.subject, 80)} · ${cleanLine(x?.predicate, 80)} = ${cleanLine(x?.object, 160)}`)
          }
        }
      }
      return lines.join('\n').trimEnd() + '\n'
    }

    /**
     * 读 DSH 已配置的 provider / 模型目录。
     *
     * ⚠️ 为什么不在本页填「端点 + API Key」：
     *    插件的 phase 会话最终调用的是 **DSH 的 LLM 服务**，它只认 Host 里
     *    由 `llm-pi-ai` / `llm-deepseek` 注册过的 provider。在这里另生成一份
     *    端点/密钥既存不住（别把密钥塞进配置文件），也**不会**让 DSH 认识它。
     *    正确做法是：在 DSH 设置 → 模型 里加好 provider（那里本来就是存密钥的地方），
     *    这里只从目录里挑 provider + model。
     *
     * 返回 [{ id, name, models: [{ id, name }] }]，读不到就空数组。
     */
    async function loadModelCatalog(ctx) {
      try {
        const res = await ctx.remote?.session?.modelCatalog?.()
        const payload = res?.value ?? res
        const groups = payload?.groups ?? payload?.providers ?? []
        const mapped = groups
          .map((g) => ({
            id: g.id ?? g.provider,
            name: g.name ?? g.displayName ?? g.id ?? g.provider,
            models: (g.models ?? []).map((m) => ({
              id: m.id ?? m.model,
              name: m.name ?? m.displayName ?? m.id ?? m.model,
            })).filter((m) => m.id),
          }))
          .filter((g) => g.id && g.models.length)
        return { groups: mapped, error: mapped.length ? '' : '目录为空' }
      } catch (err) {
        return { groups: [], error: String(err?.message ?? err) }
      }
    }

    /** Arupa Hero 版头（深空观测台气质 · 纯声明式 SVG · 零 Hook · 零 <text> · 零外链 · 无硬编码版本号） */
    function ArupaHeroBanner({ mode, promptMode, devMode }) {
      const modeText = mode === 'active' ? 'Active 接管' : (mode === 'off' ? 'Off 静止' : 'Shadow 伴跑')
      const modeDot = mode === 'active' ? '#5CE1E6' : (mode === 'off' ? '#6B7A90' : '#E8B86D')
      const promptText = promptMode === 'core' ? 'CORE 极简核' : (promptMode === 'none' ? 'NONE 对照' : 'FULL 完整节选')
      return h('div', {
        style: {
          position: 'relative',
          overflow: 'hidden',
          borderRadius: 'var(--dsw-radius-lg, 12px)',
          border: '1px solid rgba(92, 225, 230, 0.22)',
          background: 'linear-gradient(128deg, #050810 0%, #081020 56%, #0C1528 100%)',
          padding: '20px 22px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 18,
          color: '#EBF2FA',
        },
      },
      // 极细星图经纬背景线（纯 CSS 装饰，无干扰）
      h('div', {
        style: {
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          backgroundImage:
            'linear-gradient(to right, rgba(143,165,196,0.045) 1px, transparent 1px), linear-gradient(to bottom, rgba(143,165,196,0.04) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        },
      }),
      // 左侧编辑感主标题与极简运行状态条
      h('div', { style: { position: 'relative', display: 'flex', flexDirection: 'column', gap: 7, minWidth: 0, flex: 1 } },
        h('div', { style: { display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: 10 } },
          h('span', { style: { fontSize: 21, fontWeight: 700, letterSpacing: '-0.015em', color: '#F0F6FC' } }, '无相 · Arupa'),
          h('span', { style: { fontSize: 12.5, fontWeight: 500, color: '#8FA5C4' } }, '星炬 / Pharos'),
        ),
        h('span', { style: { fontSize: 12.5, lineHeight: '19px', color: '#B4C8E2', maxWidth: 420 } },
          '跨生态近零上下文人格记忆引擎 · 1024D 潜态流形、1 核 3 域白盒记忆与观测者透镜。'),
        h('div', {
          style: {
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
            marginTop: 6,
            paddingTop: 9,
            borderTop: '1px solid rgba(143, 165, 196, 0.16)',
            fontSize: 11.5,
            color: '#9FB6D4',
          },
        },
        h('span', {
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '2px 9px',
            borderRadius: 999,
            background: 'rgba(255, 255, 255, 0.05)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            color: '#E6F1FA',
          },
        },
        h('span', { style: { width: 6, height: 6, borderRadius: '50%', background: modeDot, display: 'inline-block' } }),
        modeText,
        ),
        h('span', { style: { color: '#CFE0F5' } }, promptText),
        devMode
          ? h('span', {
              style: {
                padding: '2px 8px',
                borderRadius: 999,
                background: 'rgba(232, 184, 109, 0.16)',
                border: '1px solid rgba(232, 184, 109, 0.34)',
                color: '#F8D89C',
              },
            }, 'Dev 专注')
          : null,
        h('span', { style: { opacity: 0.45 } }, '/'),
        h('span', null, '0 VRAM'),
        ),
      ),
      // 右侧雕塑感星炬 Hero SVG（零 <text> · 零 Hook）
      h('svg', {
        width: 156,
        height: 110,
        viewBox: '0 0 180 128',
        role: 'img',
        'aria-label': '无相 Arupa · 星炬 / 灯塔版头',
        style: { position: 'relative', flexShrink: 0, display: 'block' },
      },
      h('defs', null,
        h('radialGradient', { id: 'arupa-hero-core', cx: '50%', cy: '50%', r: '50%' },
          h('stop', { offset: '0%', stopColor: '#FFFEF8', stopOpacity: '1' }),
          h('stop', { offset: '26%', stopColor: '#FFE6A8', stopOpacity: '0.84' }),
          h('stop', { offset: '58%', stopColor: '#5CE1E6', stopOpacity: '0.28' }),
          h('stop', { offset: '100%', stopColor: '#070B14', stopOpacity: '0' }),
        ),
        h('linearGradient', { id: 'arupa-hero-beam-l', x1: '100%', y1: '50%', x2: '0%', y2: '50%' },
          h('stop', { offset: '0%', stopColor: '#A8F7FC', stopOpacity: '0.78' }),
          h('stop', { offset: '48%', stopColor: '#5CE1E6', stopOpacity: '0.26' }),
          h('stop', { offset: '100%', stopColor: '#5CE1E6', stopOpacity: '0' }),
        ),
        h('linearGradient', { id: 'arupa-hero-beam-r', x1: '0%', y1: '50%', x2: '100%', y2: '50%' },
          h('stop', { offset: '0%', stopColor: '#FFE7AD', stopOpacity: '0.82' }),
          h('stop', { offset: '48%', stopColor: '#F2C16B', stopOpacity: '0.26' }),
          h('stop', { offset: '100%', stopColor: '#F2C16B', stopOpacity: '0' }),
        ),
      ),
      h('g', { transform: 'translate(90 64)' },
        h('circle', { r: 44, fill: 'none', stroke: '#8FA5C4', strokeOpacity: '0.28', strokeWidth: 0.9, strokeDasharray: '2 4.5' }),
        h('path', { d: 'M -34 28 A 44 44 0 0 0 34 28', fill: 'none', stroke: '#F2C16B', strokeWidth: 1.7, strokeLinecap: 'round' }),
        h('g', { transform: 'translate(0 -12)' },
          h('polygon', { points: '0,0 -74,-16 -74,10', fill: 'url(#arupa-hero-beam-l)' }),
          h('polygon', { points: '0,0 74,-16 74,10', fill: 'url(#arupa-hero-beam-r)' }),
          h('line', { x1: -66, y1: 0, x2: 66, y2: 0, stroke: '#FFF4D8', strokeOpacity: '0.52', strokeWidth: 1, strokeLinecap: 'round' }),
        ),
        h('polygon', { points: '-8,-2 8,-2 15,30 -15,30', fill: '#16253E', stroke: '#E8B86D', strokeOpacity: '0.72', strokeWidth: 1.1, strokeLinejoin: 'round' }),
        h('rect', { x: -19, y: 30, width: 38, height: 3.6, rx: 1.8, fill: '#E8B86D', fillOpacity: '0.78' }),
        h('g', { transform: 'translate(0 -12)' },
          h('circle', { r: 22, fill: 'url(#arupa-hero-core)' }),
          h('polygon', { points: '0,-10 9,0 0,10 -9,0', fill: '#0F1C32', fillOpacity: '0.78', stroke: '#FFE6A8', strokeWidth: 1.1 }),
          h('circle', { r: 4.5, fill: '#FFFEF8' }),
        ),
        h('g', null,
          h('animateTransform', { attributeName: 'transform', type: 'rotate', from: '0', to: '360', dur: '34s', repeatCount: 'indefinite' }),
          h('circle', { cx: 44, cy: 0, r: 1.5, fill: '#5CE1E6', opacity: '0.88' }),
          h('circle', { cx: -44, cy: 0, r: 1.2, fill: '#FFE6A8', opacity: '0.8' }),
        ),
      ),
      ),
      )
    }

    /** 行描述文案：不能有 hooks，也不能假设 form 存在 */
    function PersonaSummary() {
      return h('span', null, '无相 · Arupa：跨生态近零上下文人格记忆引擎、1024D 潜态流形、1 核 3 域白盒记忆与观测者透镜。')
    }

    // ── dev 协调小标（聊天页输入框下方 dock）────────────────────
    //
    // 注册位置：`conversation.composer.dock`（list slot，每项自己取 `id`）。
    // 写法照官方模板 dsh-doc/templates/decoration/client.js：
    //   ctx.slots.inject(slot, () => ctx.slots.register({ name, id, order }, Component))
    //
    // 状态来源 = 同一份 configForms 快照（设置页开关 / `/dev` `/chat` 都会改它）。
    // 订阅 form 的 snapshot 变化 ⇒ 配置一变小标就跟着变，不用刷新页面。
    const DEV_CHIP_TITLE = 'dev 协调模式 · /dev 开 /chat 关'

    /**
     * 从 configForms 快照读 devMode，**三态**：
     *   `true` / `false` = 确定的开/关；`null` = **未知**（快照未 ready / 读不到 / 抛错）。
     *
     * ⚠️ 2026-11-25 修：原来未就绪（`status` 是 loading / unavailable）时直接按 `false`，
     *    于是配置还没加载完小标就显示「dev 协调：关」—— 把"未知"误报成"关"。
     *    现在未 ready 一律返回 null，由组件渲染取中性色/未知文案；
     *    只有真的读到 `devMode.enabled` 才说开/关。
     */
    function devModeStateOf(form) {
      try {
        const snap = form?.getSnapshot?.()
        if (!snap || snap.status !== 'ready') return null
        return snap.value?.devMode?.enabled === true || snap.value?.latent?.devMode === true
      } catch {
        return null
      }
    }

    /** 闭包捕获共享 form，返回 composer.dock 的条目组件 */
    function makeDevModeChip(form) {
      return function DevModeChip() {
        const [state, setState] = React.useState(() => devModeStateOf(form))
        React.useEffect(() => {
          if (!form || typeof form.subscribe !== 'function') return undefined
          let alive = true
          const sync = () => {
            if (alive) setState(devModeStateOf(form))
          }
          const off = form.subscribe(sync)
          sync()  // 订阅建立前可能已变过：补读一次
          return () => {
            alive = false
            if (typeof off === 'function') off()
          }
        }, [form])
        const on = state === true
        const unknown = state === null
        const label = unknown ? 'dev 协调：—' : (on ? 'dev 协调：开' : 'dev 协调：关')
        const aria = unknown ? 'dev 协调模式：状态未知' : (on ? 'dev 协调模式：开' : 'dev 协调模式：关')
        return h('span', {
          style: S.devChip,
          title: DEV_CHIP_TITLE,
          'aria-label': aria,
          'data-dev-mode': unknown ? 'unknown' : (on ? 'on' : 'off'),
        },
        h('span', {
          style: unknown ? S.devChipDotUnknown : (on ? S.devChipDotOn : S.devChipDotOff),
        }),
        h('span', null, label),
        )
      }
    }

    /**
     * 主页面 —— **hooks 必须无条件按固定顺序调用**。
     *
     * ⚠️ 2026-11-14 修：原来把 `view === 'summary'` 的分支写在 hooks 之前。
     *    summary 视图宿主**不给 form**，所以那个早返回是必须的；
     *    但同一个组件在两种 view 下 hooks 数量不同 ⇒ view 一变就报
     *    "Rendered fewer hooks than expected"。
     *    现在拆成两个组件：外层只做分发（无 hooks），页面组件全程走 hooks。
     */
    function PersonaPage(props) {
      const form = props.form
      const [snap, setSnap] = React.useState(() => form.getSnapshot())
      const [draft, setDraft] = React.useState(() => draftOf(form.getSnapshot().value))
      // 四个分组各自 dirty、各自保存：改人格设定不该顺带把模型也写一遍。
      const [dirty, setDirty] = React.useState({ sel: false, persona: false, model: false, jitrl: false, factmem: false, devmode: false, latent: false, proactive: false })
      const [busy, setBusy] = React.useState('')          // 正在保存哪一组
      const [notice, setNotice] = React.useState({})      // 每组一条
      const [personas, setPersonas] = React.useState(null) // null=加载中，[]=没有
      const [personaErr, setPersonaErr] = React.useState('')
      const [catalog, setCatalog] = React.useState([])      // DSH 已配置的 provider/模型
      const [catalogErr, setCatalogErr] = React.useState('')
      const [factView, setFactView] = React.useState(null)  // 事实记忆浏览视图（null=没读到）
      // 人格详细设定平时折叠；点「新建人格」才展开。
      const [detailsOpen, setDetailsOpen] = React.useState(false)
      const [newMode, setNewMode] = React.useState(false)
      // 注意：以下共在显影 hooks 刻意追加在现有 useState 之后，保持旧 hook 索引 0..14 稳定。
      const [presenceView, setPresenceView] = React.useState(null)
      const [selectedCycleDate, setSelectedCycleDate] = React.useState('')
      const [journalCopied, setJournalCopied] = React.useState('')
      const [showAdvanced, setShowAdvanced] = React.useState(false)
      // 追加于末尾（索引 16），严格保持既有 hook 索引 0..15（含 states[5/6/9/12]）恒等。
      const [wikiUi, setWikiUi] = React.useState({
        open: false, tab: 'wiki', loading: false, view: null, folder: 'ALL', path: '', copied: '', error: '', reqId: 0,
      })

      const anyDirty = dirty.sel || dirty.persona || dirty.model || dirty.jitrl || dirty.factmem || dirty.devmode || dirty.latent || dirty.proactive
      const dirtyRef = React.useRef(false)
      dirtyRef.current = anyDirty

      // 加载可选用人格（Host 写 <stateDir>/views/personas.json，经 DSH home 指针索引读回）
      React.useEffect(() => {
        let alive = true
        loadPersonaOptions(props.ctx).then((res) => {
          if (!alive) return
          setPersonas(res.options)
          setPersonaErr(res.error ?? '')
        })
        return () => { alive = false }
      }, [props.ctx])

      // 加载 DSH 的模型目录（给「单独指定」用）
      React.useEffect(() => {
        let alive = true
        loadModelCatalog(props.ctx).then((res) => {
          if (!alive) return
          setCatalog(res.groups)
          setCatalogErr(res.error ?? '')
        })
        return () => { alive = false }
      }, [props.ctx])

      // 加载事实记忆浏览视图（Host 写 <stateDir>/views/facts.json，经同一指针索引读回）
      React.useEffect(() => {
        let alive = true
        loadFactView(props.ctx).then((view) => {
          if (alive) setFactView(view)
        })
        return () => { alive = false }
      }, [props.ctx])

      // 加载共在显影视图（Host 写 <stateDir>/views/presence.json）
      React.useEffect(() => {
        let alive = true
        loadPresenceView(props.ctx).then((view) => {
          if (!alive) return
          setPresenceView(view)
          if (view?.cycles?.[0]?.date) setSelectedCycleDate(view.cycles[0].date)
        })
        return () => { alive = false }
      }, [props.ctx])

      React.useEffect(() => {
        const off = form.subscribe(() => {
          const next = form.getSnapshot()
          setSnap(next)
          // 没在编辑时跟随外部变化；有未保存草稿时不覆盖用户输入
          setDraft((cur) => (dirtyRef.current ? cur : draftOf(next.value)))
        })
        return off
      }, [form])

      /** 改某个分组的字段 */
      const setIn = (group, patch) => {
        setDraft((cur) => ({ ...cur, ...patch }))
        setDirty((cur) => ({ ...cur, [group]: true }))
        setNotice((cur) => ({ ...cur, [group]: '' }))
      }
      const setSel = (p) => setIn('sel', p)
      const setPersona = (p) => setIn('persona', p)
      const setModel = (p) => setIn('model', p)
      const setFactMemory = (p) => setIn('factmem', p)
      const setLatent = (p) => setIn('latent', p)
      const setProactive = (p) => setIn('proactive', p)

      const ready = snap.status === 'ready'
      const writable = snap.writable !== false

      /** 保存一组 */
      const saveGroup = async (group, ops, okMsg) => {
        setBusy(group)
        setNotice((cur) => ({ ...cur, [group]: '保存中…' }))
        try {
          const ok = await form.mutate(ops, form.getSnapshot().revision)
          if (ok) {
            setDirty((cur) => ({ ...cur, [group]: false }))
            setNotice((cur) => ({ ...cur, [group]: okMsg }))
          } else {
            setNotice((cur) => ({ ...cur, [group]: '保存被拒绝（可能与他人改动冲突，已重新载入）。' }))
          }
        } catch (err) {
          setNotice((cur) => ({ ...cur, [group]: `保存失败：${err?.message ?? err}` }))
        } finally {
          setBusy('')
        }
      }

      const saveSelection = () => saveGroup('sel', [
        { op: 'set', path: ['persona', 'activeId'], value: draft.activeId.trim() },
        { op: 'set', path: ['persona', 'newId'], value: draft.newId.trim() },
      ], newMode && draft.newId.trim()
        ? `已保存。下次挂载会创建人格「${draft.newId.trim()}」。`
        : '已保存选择。')

      const savePersona = () => saveGroup('persona', [
        { op: 'set', path: ['persona', 'userName'], value: draft.userName.trim() },
        { op: 'set', path: ['persona', 'assistantName'], value: draft.assistantName.trim() },
        { op: 'set', path: ['persona', 'selfDescription'], value: draft.selfDescription.trim() },
        { op: 'set', path: ['persona', 'coreTraits'], value: linesToArray(draft.coreTraits) },
        { op: 'set', path: ['persona', 'tone'], value: draft.tone.trim() },
        { op: 'set', path: ['persona', 'taboos'], value: linesToArray(draft.taboos) },
        { op: 'set', path: ['persona', 'regenerate'], value: Boolean(draft.regenerate) },
      ], '已保存人格设定。人格文件会在下次挂载/保存时按保护规则生成。')

      const saveModel = () => saveGroup('model', [
        { op: 'set', path: ['phaseModel', 'mode'], value: draft.phaseMode },
        { op: 'set', path: ['phaseModel', 'provider'], value: draft.phaseProvider.trim() },
        { op: 'set', path: ['phaseModel', 'model'], value: draft.phaseModel.trim() },
        { op: 'set', path: ['llm', 'defaultModel', 'provider'], value: draft.snapProvider.trim() },
        { op: 'set', path: ['llm', 'defaultModel', 'model'], value: draft.snapModel.trim() },
        { op: 'set', path: ['snapshot', 'model', 'provider'], value: draft.snapProvider.trim() },
        { op: 'set', path: ['snapshot', 'model', 'model'], value: draft.snapModel.trim() },
        { op: 'set', path: ['proactive', 'model', 'provider'], value: draft.proProvider },
        { op: 'set', path: ['proactive', 'model', 'model'], value: draft.proModel },
      ], '已保存模型设置。下次生成就生效，不用重启。')

      /** 事实记忆：仅保存非 Active 时的检索回退策略（SQLite 库作为系统基石默认常开，不再暴露 UI 启停开关） */
      const saveFactMemory = () => saveGroup('factmem', [
        { op: 'set', path: ['factMemory', 'retriever'], value: draft.factMemoryRetriever },
      ], '已保存检索回退策略，立即生效。')

      const refreshWikiView = async () => {
        const reqId = (wikiUi.reqId || 0) + 1
        setWikiUi((cur) => ({ ...cur, loading: true, error: '', copied: '', reqId }))
        const view = await loadWikiView(props.ctx)
        setWikiUi((cur) => {
          if (cur.reqId !== reqId) return cur
          if (!view) {
            return { ...cur, loading: false, error: '尚未读到白盒 Wiki 视图（插件挂载写入 stateDir 后点「刷新档案」即可）。' }
          }
          const docs = Array.isArray(view.docs) ? view.docs : []
          const nextFolder = cur.folder !== 'ALL' && !docs.some((d) => d.folder === cur.folder) ? 'ALL' : cur.folder
          const pool = nextFolder === 'ALL' ? docs : docs.filter((d) => d.folder === nextFolder)
          const keepPath = cur.path && pool.some((d) => d.path === cur.path) ? cur.path : (pool[0]?.path ?? '')
          return { ...cur, loading: false, view, folder: nextFolder, path: keepPath, error: '' }
        })
      }

      const toggleWhitebox = () => {
        const nextOpen = !wikiUi.open
        setWikiUi((cur) => ({ ...cur, open: nextOpen, copied: '' }))
        if (nextOpen && !wikiUi.view && !wikiUi.loading) {
          void refreshWikiView()
        }
      }

      const saveProactive = () => saveGroup('proactive', [
        { op: 'set', path: ['proactive', 'allowGroupChat'], value: Boolean(draft.proactiveAllowGroupChat) },
        { op: 'set', path: ['proactive', 'paused'], value: Boolean(draft.proactivePaused) },
        { op: 'set', path: ['proactive', 'excludeSessions'], value: linesToArray(draft.proactiveExcludeSessions) },
      ], '已保存，搭讪边界设置已立即生效。')

      /** V2.1 无相潜态运行模式、人格注入模式、自言种子与合并后的专注/Dev 协调模式 */
      const saveLatent = () => {
        const devOn = Boolean(draft.latentDevMode)
        return saveGroup('latent', [
          { op: 'set', path: ['latent', 'mode'], value: draft.latentMode },
          { op: 'set', path: ['latent', 'suppressProseSnapshot'], value: Boolean(draft.latentSuppressProse) },
          { op: 'set', path: ['latent', 'associativePriming'], value: Boolean(draft.latentAssociativePriming) },
          { op: 'set', path: ['latent', 'selfUtteranceSeeds'], value: Boolean(draft.latentSelfUtteranceSeeds) },
          { op: 'set', path: ['latent', 'contextReinstatement'], value: Boolean(draft.latentContextReinstatement) },
          { op: 'set', path: ['latent', 'semanticBridge'], value: Boolean(draft.latentSemanticBridge) },
          { op: 'set', path: ['latent', 'nonlinearDynamics'], value: Boolean(draft.latentNonlinearDynamics) },
          { op: 'set', path: ['latent', 'devMode'], value: devOn },
          { op: 'set', path: ['devMode', 'enabled'], value: devOn },
          { op: 'set', path: ['latent', 'sedimentEnabled'], value: Boolean(draft.latentSediment) },
          { op: 'set', path: ['persona', 'promptMode'], value: draft.personaPromptMode },
          { op: 'set', path: ['proactive', 'impulseEngine'], value: draft.impulseEngine },
          { op: 'set', path: ['proactive', 'impulsePacing'], value: draft.impulsePacing },
          { op: 'set', path: ['proactive', 'temperamentMode'], value: draft.temperamentMode },
          { op: 'set', path: ['proactive', 'obsession', 'enabled'], value: Boolean(draft.obsessionEnabled) },
        ], '已保存无相潜态与搭讪设置，立即生效。')
      }

      /** 一组的保存按钮 + 状态文案 */
      const SaveRow = (group, onSave, label) => h('div', { style: S.actions },
        h('button', {
          type: 'button',
          style: { ...S.button, ...(ready && writable && dirty[group] && !busy ? null : S.buttonDisabled) },
          disabled: !(ready && writable && dirty[group] && !busy),
          onClick: onSave,
        }, busy === group ? '保存中…' : label),
        h('span', {
          style: String(notice[group] ?? '').startsWith('保存失败') || String(notice[group] ?? '').startsWith('保存被拒绝')
            ? S.error : S.status,
        }, notice[group] ?? ''),
        !writable ? h('span', { style: S.chip }, '只读') : null,
      )

      /**
       * 一对 provider / model 下拉。纯渲染，不含 hook。
       * @param {string} keyPrefix - 用作 React key 前缀
       * @param {string} provider - 当前 provider
       * @param {string} model - 当前 model
       * @param {(patch:object)=>void} onChange - 改值
       */
      const modelPicker = (keyPrefix, provider, model, onChange) => {
        const group = catalog.find((x) => x.id === provider)
        const models = group?.models ?? []
        return h('div', { key: keyPrefix, style: S.twoCol },
          h(Field, { label: 'provider' },
            catalog.length
              ? h('select', {
                  style: S.input, value: provider,
                  onChange: (e) => {
                    const g = catalog.find((x) => x.id === e.target.value)
                    onChange({
                      [`${keyPrefix}Provider`]: e.target.value,
                      [`${keyPrefix}Model`]: g?.models?.[0]?.id ?? '',
                    })
                  },
                },
                h('option', { value: '' }, '（请选择）'),
                catalog.map((g) => h('option', { key: g.id, value: g.id }, g.name)),
                )
              : h('input', {
                  style: S.input, type: 'text', value: provider,
                  placeholder: 'minimax-cn',
                  onChange: (e) => onChange({ [`${keyPrefix}Provider`]: e.target.value }),
                })),
          h(Field, {
            label: 'model',
            hint: models.length ? `${models.length} 个可选` : undefined,
          },
          (catalog.length && models.length)
            ? h('select', {
                style: S.input, value: model,
                onChange: (e) => onChange({ [`${keyPrefix}Model`]: e.target.value }),
              },
              h('option', { value: '' }, '（请选择）'),
              models.map((m) => h('option', { key: m.id, value: m.id }, m.name)),
              )
            : h('input', {
                style: S.input, type: 'text', value: model,
                placeholder: 'MiniMax-M3',
                onChange: (e) => onChange({ [`${keyPrefix}Model`]: e.target.value }),
              })),
        )
      }

      if (!ready) {
        return h('div', { style: S.page },
          h('span', {
            style: snap.status === 'unavailable' ? S.error : S.status,
          }, snap.status === 'unavailable'
            ? '这个插件没有可编辑的配置字段（Host 未提供 volatile 表单）。'
            : '正在载入配置…'),
        )
      }

      const cycles = Array.isArray(presenceView?.cycles) ? presenceView.cycles : []
      const activeCycle = cycles.find((c) => c?.date === selectedCycleDate) ?? cycles[0] ?? null
      const activeQuestions = Array.isArray(activeCycle?.questions) ? activeCycle.questions : []
      const currentQuestions = Array.isArray(presenceView?.current?.questions) ? presenceView.current.questions : []
      const hasCurrent = Boolean(presenceView?.current?.dwelling || presenceView?.current?.anchor || currentQuestions.length)
      const mt = presenceView?.memoryTemperature ?? null
      const fadingList = Array.isArray(mt?.bands?.fading) ? mt.bands.fading : []
      // 复用既有 notice 状态槽位（states[4]）存剧透封印开关，严格零新增 Hook
      const obsPeekOpen = Boolean(notice?._obsPeek)
      const obsPeek = presenceView?.obsessionPeek && typeof presenceView.obsessionPeek === 'object'
        ? presenceView.obsessionPeek
        : null
      const toggleObsPeek = () => setNotice((cur) => ({ ...(cur ?? {}), _obsPeek: !cur?._obsPeek }))
      const obsPeekButton = h('button', {
        type: 'button',
        style: {
          ...S.buttonQuiet,
          borderColor: obsPeekOpen ? 'rgba(217, 155, 67, 0.52)' : 'rgba(217, 155, 67, 0.42)',
          color: '#A96B16',
        },
        onClick: toggleObsPeek,
      }, obsPeekOpen ? '收起当前执念（重新封印）' : '窥视当前执念（可能剧透）')
      const renderObsPeekPanel = () => {
        if (!obsPeekOpen) return null
        const p = obsPeek
        const isActive = Boolean(
          p && p.enabled &&
          typeof p.state === 'string' && p.state !== 'dormant' &&
          typeof p.anchorCue === 'string' && p.anchorCue.trim(),
        )
        const obsNotes = isActive && Array.isArray(p.notes)
          ? p.notes.map((n) => (typeof n === 'string' ? { text: n, at: '' } : n)).filter((n) => n && typeof n.text === 'string' && n.text.trim())
          : []
        const phaseText = typeof p?.phaseLabel === 'string' && p.phaseLabel
          ? p.phaseLabel
          : (p?.enabled ? '休眠中 · 未起念' : '未开启')
        const createdStr = typeof p?.createdDate === 'string' && p.createdDate.trim() ? p.createdDate.trim() : ''
        const expiresStr = typeof p?.expiresDate === 'string' && p.expiresDate.trim() ? p.expiresDate.trim() : ''
        const refractoryStr = typeof p?.refractoryUntilDate === 'string' && p.refractoryUntilDate.trim() ? p.refractoryUntilDate.trim() : ''
        return h('div', {
          style: {
            marginTop: 4,
            padding: '10px 12px',
            borderRadius: 'var(--dsw-radius-md, 8px)',
            border: '1px solid rgba(217, 155, 67, 0.34)',
            background: 'rgba(217, 155, 67, 0.06)',
            fontSize: 12,
            lineHeight: '19px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          },
        },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 } },
          h('span', { style: { fontWeight: 600, color: '#945B10' } }, '已揭封 · 可能剧透惊喜（仅展示定性阶段与客观线索，不打分）'),
          h('span', { style: S.chip }, phaseText),
        ),
        !p || !p.enabled
          ? h('span', { style: S.hint }, '未开启 · 可在下方「高级配置与运维 → 潜态引力搭讪」同时启用 active 与执念势阱。')
          : (isActive
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                  h('div', { style: { color: 'var(--dsw-alias-label-primary)' } }, `当前惦记的线索：${redactDisplayText(p.anchorCue)}`),
                  obsNotes.length > 0
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2, paddingLeft: 10, borderLeft: '2px solid rgba(217, 155, 67, 0.38)' } },
                        h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, '暗中整理的线索：'),
                        ...obsNotes.map((n, idx) => h('div', { key: `obs-note-${idx}`, style: { color: 'var(--dsw-alias-label-primary)' } },
                          `· ${redactDisplayText(n.text)}${typeof n.at === 'string' && n.at.trim() ? ` (${n.at.trim()})` : ''}`,
                        )),
                      )
                    : null,
                  (createdStr || expiresStr)
                    ? h('span', { style: S.hint }, `起念与自然消散窗口：${createdStr || '—'} ~ ${expiresStr || '—'}`)
                    : null,
                )
              : (p.inRefractory
                  ? h('span', { style: S.hint }, `不应期沉淀至 ${refractoryStr || '—'}（暂不会起新念）。`)
                  : h('span', { style: S.hint }, '此刻心境澄明，暂无未尽执念。'))),
        )
      }

      const copyJournal = async () => {
        if (!presenceView) return
        try {
          const md = formatPresenceMarkdown(presenceView)
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(md)
            setJournalCopied('已复制纯净 Markdown「共在手记」（不含本机路径与评分）。')
          } else {
            setJournalCopied(`当前环境无剪贴板权限；请运行 export-presence-journal.mjs 导出（共 ${md.length} 字）。`)
          }
        } catch (err) {
          setJournalCopied(`复制失败：${err?.message ?? err}`)
        }
      }

      return h('div', { style: S.page },

        // ── 无相 · Arupa 视觉版头（纯声明式 SVG · 零 Hook）────────────
        h(ArupaHeroBanner, {
          mode: draft.latentMode,
          promptMode: draft.personaPromptMode,
          devMode: draft.latentDevMode,
        }),

        // ── Tier 1：共在显影与运行控制（首屏极简焦点）──────────────
        h('div', { style: S.section },
          h('div', { style: S.sectionHeader },
            h('h3', { style: S.sectionTitle }, '共在显影与潜态运行'),
            h('span', { style: S.hint }, '0 显存潜态流形与只读单向文字对照；相层永不打分。'),
          ),
          presenceView
            ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
                (presenceView.latent?.visual && typeof presenceView.latent.visual === 'object' && !Array.isArray(presenceView.latent.visual))
                  ? h('div', { style: S.observatoryGrid },
                      // 左：深空星盘观测舱（唯一强视觉焦点）
                      h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
                          h('span', { style: { fontSize: 12.5, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, '相态干涉星云环'),
                          presenceView.latent.mode
                            ? h('span', { style: S.chip },
                                presenceView.latent.mode === 'active'
                                  ? 'Active 接管'
                                  : (presenceView.latent.mode === 'off' ? '静态显影' : 'Shadow 伴跑'))
                            : null,
                        ),
                        h(LatentNebulaRing, { latent: presenceView.latent }),
                        h('span', { style: S.hint }, '六阶谐波与径向微尘映照非语言潜态；虚线为上周期影迹。'),
                      ),
                      // 右：开放编辑感文字对照（去重盒边框，左细线引用）
                      h('div', {
                        style: {
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                          gap: 14,
                          paddingTop: 2,
                          fontSize: 12.5,
                          lineHeight: '20px',
                        },
                      },
                      h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
                        h('div', { style: { fontSize: 12.5, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, '文字显影对照'),
                        presenceView.latent.orientationSummary
                          ? h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, presenceView.latent.orientationSummary)
                          : null,
                        presenceView.latent.dwellingText
                          ? h('blockquote', {
                              style: {
                                margin: 0,
                                paddingLeft: 12,
                                borderLeft: '2px solid var(--dsw-alias-state-business-primary)',
                                color: 'var(--dsw-alias-label-primary)',
                                lineHeight: '21px',
                              },
                            }, presenceView.latent.dwellingText)
                          : null,
                        Array.isArray(presenceView.latent.axes) && presenceView.latent.axes.length
                          ? h('div', {
                              style: {
                                display: 'grid',
                                gridTemplateColumns: '1fr 1fr',
                                gap: '6px 12px',
                                paddingTop: 6,
                                borderTop: '1px solid var(--dsw-alias-border-l1)',
                                fontSize: 12,
                              },
                            },
                            ...presenceView.latent.axes
                              .filter((ax) => ax && typeof ax === 'object' && typeof ax.label === 'string')
                              .map((ax, idx) =>
                                h('div', { key: ax.id || `ax-${idx}`, style: { display: 'flex', flexDirection: 'column', gap: 1 } },
                                  h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, ax.label),
                                  h('span', { style: { color: 'var(--dsw-alias-label-primary)' } }, String(ax.qualitative ?? '')),
                                )),
                            )
                          : null,
                        hasCurrent
                          ? h('div', {
                              style: {
                                paddingTop: 8,
                                borderTop: '1px solid var(--dsw-alias-border-l1)',
                                fontSize: 12,
                                color: 'var(--dsw-alias-label-secondary)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 3,
                              },
                            },
                            presenceView.current.dwelling ? h('div', null, `此刻住相：${redactDisplayText(presenceView.current.dwelling)}`) : null,
                            presenceView.current.anchor ? h('div', null, `演化锚点：${redactDisplayText(presenceView.current.anchor)}`) : null,
                            )
                          : null,
                      ),
                      h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                        h('div', { style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 } },
                          h('button', { type: 'button', style: S.buttonQuiet, onClick: copyJournal }, '复制共在手记 (Markdown)'),
                          obsPeekButton,
                          journalCopied ? h('span', { style: S.status }, journalCopied) : null,
                        ),
                        renderObsPeekPanel(),
                      ),
                      ),
                    )
                  : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
                      hasCurrent
                        ? h('div', {
                            style: {
                              paddingLeft: 12,
                              borderLeft: '2px solid var(--dsw-alias-state-business-primary)',
                              fontSize: 12.5,
                              lineHeight: '20px',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 4,
                            },
                          },
                          h('div', { style: { fontWeight: 600 } }, '此刻住相'),
                          presenceView.current.dwelling ? h('div', null, redactDisplayText(presenceView.current.dwelling)) : null,
                          presenceView.current.anchor
                            ? h('div', { style: { color: 'var(--dsw-alias-label-secondary)' } }, `演化锚点：${redactDisplayText(presenceView.current.anchor)}`)
                            : null,
                          )
                        : h('span', { style: S.hint }, '尚未生成 SNAPSHOT_LATEST.md 周期住相。'),
                      h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                        h('div', { style: S.actions },
                          h('button', { type: 'button', style: S.buttonQuiet, onClick: copyJournal }, '复制共在手记 (Markdown)'),
                          obsPeekButton,
                          journalCopied ? h('span', { style: S.status }, journalCopied) : null,
                        ),
                        renderObsPeekPanel(),
                      ),
                    ),
              )
            : h('span', { style: S.hint }, '共在显影视图尚未就绪，插件挂载写入 stateDir 后重开本页即可看到星环。'),

          // ── 运行控制（热切 · 双列模式选择器 + 细线开关清单）──────────────
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 10 } },
            h('div', { style: S.twoCol },
              h(Field, {
                label: '潜态运行模式',
                hint: 'shadow 静默伴跑；active 接管潜态调度与无声联想。',
              },
              h('select', {
                style: S.input,
                value: draft.latentMode,
                onChange: (e) => setLatent({ latentMode: e.target.value }),
              },
              h('option', { value: 'shadow' }, 'Shadow · 伴跑观测（推荐，仅观测不干预）'),
              h('option', { value: 'active' }, 'Active · 全局接管（记忆重排与显影生效）'),
              h('option', { value: 'off' }, 'Off · 关闭实时演进'),
              )),
              h(Field, {
                label: '人格注入模式',
                hint: 'core 仅注入极简关系核（存在 IDENTITY/CORE.md 自动嵌入）。',
              },
              h('select', {
                style: S.input,
                value: draft.personaPromptMode,
                onChange: (e) => setLatent({ personaPromptMode: e.target.value }),
              },
              h('option', { value: 'full' }, 'full · 完整人设节选（默认）'),
              h('option', { value: 'core' }, 'core · 极简关系事实核（推荐）'),
              draft.personaPromptMode === 'none'
                ? h('option', { value: 'none' }, 'none · 空白对照（实验）')
                : null,
              )),
            ),
            h('div', { style: S.toggleList },
              h('label', { style: S.toggleRow },
                h('input', {
                  type: 'checkbox',
                  style: { marginTop: 3 },
                  checked: draft.latentDevMode,
                  onChange: (e) => setLatent({ latentDevMode: e.target.checked, devModeEnabled: e.target.checked }),
                }),
                h('span', { style: S.toggleBody },
                  h('span', { style: S.toggleTitle }, '专注 / Dev 协调模式'),
                  h('span', { style: S.toggleDesc }, '静音尾部联想（100% 保护长任务 KV Cache）· 主 Agent 仅协调并派发独立子代理 · 与 /dev、/chat 同步'),
                ),
              ),
            ),
            SaveRow('latent', saveLatent, '保存潜态设置'),
          ),
        ),

        h('hr', { style: S.sep }),

        // ── Tier 1.5：白盒记忆库（LLM Wiki 阅读器 + 事实记忆总览，默认折叠，零 Obsidian 依赖）──
        (() => {
          const wikiDocs = Array.isArray(wikiUi.view?.docs) ? wikiUi.view.docs : []
          const wikiFolders = Array.isArray(wikiUi.view?.folders) ? wikiUi.view.folders : []
          const filteredDocs = wikiUi.folder === 'ALL'
            ? wikiDocs
            : wikiDocs.filter((d) => d.folder === wikiUi.folder)
          const activeDoc = filteredDocs.find((d) => d.path === wikiUi.path) ?? filteredDocs[0] ?? null
          const wikiCount = wikiDocs.length
          const factCount = Number(factView?.count ?? 0)
          const summaryBadge = wikiUi.view || factView
            ? `${wikiUi.view ? `${wikiCount} 篇 Wiki` : 'Wiki 按需读取'} · ${factView ? `${factCount} 条事实` : '事实载入中'}`
            : '无需 Obsidian，直接翻阅白盒记忆'

          const copyActiveWiki = async () => {
            if (!activeDoc?.content) return
            const targetPath = activeDoc.path
            const text = redactDisplayText(activeDoc.content)
            try {
              if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text)
                setWikiUi((cur) => (cur.path === targetPath ? { ...cur, copied: '已复制' } : cur))
              } else {
                setWikiUi((cur) => (cur.path === targetPath ? { ...cur, copied: '无剪贴板权限' } : cur))
              }
            } catch {
              setWikiUi((cur) => (cur.path === targetPath ? { ...cur, copied: '复制失败' } : cur))
            }
          }

          return h('div', { style: S.section },
            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 } },
              h('button', {
                type: 'button',
                style: S.disclosureBtn,
                onClick: toggleWhitebox,
              },
              h('span', { style: { fontSize: 11, opacity: 0.7 } }, wikiUi.open ? '▾' : '▸'),
              h('span', null, '白盒记忆库（LLM Wiki · 事实记忆）'),
              ),
              h('span', { style: S.hint }, summaryBadge),
            ),
            !wikiUi.open
              ? null
              : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12, marginTop: 4 } },
                  // 极简底线标签页（无厚重卡片壳）
                  h('div', {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      borderBottom: '1px solid var(--dsw-alias-border-l1)',
                    },
                  },
                  h('div', { style: { display: 'flex', gap: 18 } },
                    h('button', {
                      type: 'button',
                      onClick: () => setWikiUi((cur) => ({ ...cur, tab: 'wiki', copied: '' })),
                      style: {
                        background: 'none',
                        border: 'none',
                        borderBottom: wikiUi.tab === 'wiki' ? '2px solid var(--dsw-alias-state-business-primary)' : '2px solid transparent',
                        padding: '6px 0 8px',
                        marginBottom: -1,
                        cursor: 'pointer',
                        fontSize: 12.5,
                        fontWeight: wikiUi.tab === 'wiki' ? 600 : 400,
                        color: wikiUi.tab === 'wiki' ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
                      },
                    }, 'LLM Wiki 白盒档案'),
                    h('button', {
                      type: 'button',
                      onClick: () => setWikiUi((cur) => ({ ...cur, tab: 'facts', copied: '' })),
                      style: {
                        background: 'none',
                        border: 'none',
                        borderBottom: wikiUi.tab === 'facts' ? '2px solid var(--dsw-alias-state-business-primary)' : '2px solid transparent',
                        padding: '6px 0 8px',
                        marginBottom: -1,
                        cursor: 'pointer',
                        fontSize: 12.5,
                        fontWeight: wikiUi.tab === 'facts' ? 600 : 400,
                        color: wikiUi.tab === 'facts' ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
                      },
                    }, '事实记忆（SQLite）'),
                  ),
                  wikiUi.tab === 'wiki'
                    ? h('button', {
                        type: 'button',
                        disabled: Boolean(wikiUi.loading),
                        style: { ...S.buttonQuiet, marginBottom: 4, ...(wikiUi.loading ? { opacity: 0.6, cursor: 'default' } : null) },
                        onClick: () => { if (!wikiUi.loading) void refreshWikiView() },
                      }, wikiUi.loading ? '读取中…' : '刷新档案')
                    : null,
                  ),

                  wikiUi.tab === 'wiki'
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
                        wikiUi.error && wikiDocs.length > 0
                          ? h('span', { style: S.error }, wikiUi.error)
                          : null,
                        wikiUi.loading && !wikiUi.view
                          ? h('span', { style: S.hint }, '正在读取白盒 Wiki 档案…')
                          : (wikiDocs.length === 0
                              ? h('span', { style: S.hint }, wikiUi.error || '尚未生成白盒 Wiki 档案；在下方「人格详细设定」一键起念后将自动生成。')
                              : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
                                  // 分类筛选细条
                                  h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
                                    h('button', {
                                      type: 'button',
                                      onClick: () => setWikiUi((cur) => ({ ...cur, folder: 'ALL', copied: '' })),
                                      style: {
                                        ...S.chip,
                                        cursor: 'pointer',
                                        border: wikiUi.folder === 'ALL' ? '1px solid var(--dsw-alias-state-business-primary)' : '1px solid var(--dsw-alias-border-l1)',
                                        color: wikiUi.folder === 'ALL' ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
                                      },
                                    }, `全部 ${wikiDocs.length}`),
                                    ...wikiFolders.map((f) => h('button', {
                                      key: f.id,
                                      type: 'button',
                                      onClick: () => setWikiUi((cur) => ({ ...cur, folder: f.id, copied: '' })),
                                      style: {
                                        ...S.chip,
                                        cursor: 'pointer',
                                        border: wikiUi.folder === f.id ? '1px solid var(--dsw-alias-state-business-primary)' : '1px solid var(--dsw-alias-border-l1)',
                                        color: wikiUi.folder === f.id ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
                                      },
                                    }, `${f.label} ${f.count}`)),
                                  ),
                                  // 双栏编辑感阅读面：左目录清单，右 Markdown 正文
                                  h('div', {
                                    style: {
                                      display: 'grid',
                                      gridTemplateColumns: 'minmax(150px, 210px) minmax(0, 1fr)',
                                      gap: 14,
                                      alignItems: 'start',
                                      borderTop: '1px solid var(--dsw-alias-border-l1)',
                                      paddingTop: 10,
                                    },
                                  },
                                  h('div', {
                                    style: {
                                      maxHeight: 380,
                                      overflowY: 'auto',
                                      display: 'flex',
                                      flexDirection: 'column',
                                      gap: 2,
                                      paddingRight: 8,
                                      borderRight: '1px solid var(--dsw-alias-border-l1)',
                                    },
                                  },
                                  ...filteredDocs.map((d) => {
                                    const selected = activeDoc?.path === d.path
                                    return h('button', {
                                      key: d.path,
                                      type: 'button',
                                      onClick: () => setWikiUi((cur) => ({ ...cur, path: d.path, copied: '' })),
                                      style: {
                                        textAlign: 'left',
                                        border: 'none',
                                        borderLeft: selected ? '2px solid var(--dsw-alias-state-business-primary)' : '2px solid transparent',
                                        background: selected ? 'var(--dsw-alias-bg-layer-3)' : 'transparent',
                                        padding: '7px 9px',
                                        borderRadius: '0 6px 6px 0',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: 2,
                                      },
                                    },
                                    h('span', {
                                      style: {
                                        fontSize: 12.5,
                                        fontWeight: selected ? 600 : 400,
                                        color: 'var(--dsw-alias-label-primary)',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                      },
                                    }, redactDisplayText(d.title || d.path)),
                                    h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } },
                                      `${d.folderLabel || d.folder}${d.updatedAt ? ` · ${String(d.updatedAt).slice(0, 10)}` : ''}`),
                                    )
                                  }),
                                  ),
                                  activeDoc
                                    ? h('div', { style: { maxHeight: 380, overflowY: 'auto', paddingRight: 4, fontSize: 12.5 } },
                                        h('div', {
                                          style: {
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            flexWrap: 'wrap',
                                            gap: 8,
                                            paddingBottom: 8,
                                            marginBottom: 8,
                                            borderBottom: '1px solid var(--dsw-alias-border-l1)',
                                          },
                                        },
                                        h('span', {
                                          style: {
                                            fontSize: 11.5,
                                            color: 'var(--dsw-alias-label-secondary)',
                                            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                                          },
                                        }, `${redactDisplayText(activeDoc.path)}${activeDoc.updatedAt ? ` · ${String(activeDoc.updatedAt).slice(0, 10)}` : ''}`),
                                        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                                          wikiUi.copied ? h('span', { style: S.status }, wikiUi.copied) : null,
                                          h('button', { type: 'button', style: S.buttonQuiet, onClick: copyActiveWiki }, '复制全文'),
                                        ),
                                        ),
                                        ...renderSimpleMarkdown(activeDoc.content),
                                        activeDoc.truncated
                                          ? h('div', { style: { ...S.hint, marginTop: 8 } }, '（单篇超出只读预览上限，已截断；完整内容仍在本地 dataRoot Markdown 文件中。）')
                                          : null,
                                      )
                                    : h('span', { style: S.hint }, '选择左侧文档开始阅读。'),
                                  ),
                                )),
                      )
                    : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                        !draft.factMemoryEnabled
                          ? h('span', { style: S.error }, '提示：旧配置中 `factMemory.enabled` 仍为 false；如需启用 SQLite 事实记忆，请在配置文件中移除该项或改为 true。')
                          : null,
                        mt?.counts
                          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                              h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
                                h('span', { style: S.chip }, `核心钉住 ${mt.counts.pinned ?? 0}`),
                                h('span', { style: S.chip }, `鲜活活跃 ${mt.counts.active ?? 0}`),
                                h('span', { style: S.chip }, `正在淡出 ${mt.counts.fading ?? 0}`),
                                h('span', { style: S.chip }, `已归档 ${mt.counts.archived ?? 0}`),
                              ),
                              fadingList.length > 0
                                ? h('div', { style: S.hint },
                                    `近期淡出：${fadingList.slice(0, 4).map((x) => `${redactDisplayText(x.subject)}·${redactDisplayText(x.predicate)}=${redactDisplayText(x.object)}`).join(' / ')}`)
                                : null,
                            )
                          : null,
                        factView
                          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                              h('span', { style: S.hint },
                                `当前有效 ${factView.count} 条（含历史共 ${factView.total} 条）· 视图刷新于 ${String(factView.generatedAt ?? '').slice(0, 16).replace('T', ' ')}`),
                              h('div', { style: { maxHeight: 280, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 } },
                                ...(factView.facts ?? []).slice(0, 20).map((f) => h('div', {
                                  key: f.id,
                                  style: {
                                    fontSize: 12,
                                    lineHeight: '18px',
                                    padding: '6px 10px',
                                    borderLeft: '2px solid var(--dsw-alias-border-l4)',
                                    background: 'var(--dsw-alias-bg-layer-3)',
                                    borderRadius: '0 6px 6px 0',
                                  },
                                },
                                  h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, `#${f.id} · ${f.type}${f.pinned ? ' · 钉住' : ''} · 强度 ${Number(f.importance).toFixed(2)} · 命中 ${f.recallCount ?? 0}`),
                                  h('div', { style: { color: 'var(--dsw-alias-label-primary)' } }, `${redactDisplayText(f.subject)} · ${redactDisplayText(f.predicate)} → ${redactDisplayText(f.object)}`),
                                )),
                              ),
                            )
                          : h('span', { style: S.hint }, '（浏览视图未读到——插件挂载后写入实例 stateDir，稍后重开本页。）'),
                      ),
                ),
          )
        })(),

        h('hr', { style: S.sep }),

        // ── Tier 2：人格与事实记忆（日常核心设置）──────────────────────
        h('div', { style: S.section },
          h('h3', { style: S.sectionTitle }, '人格选择'),
          h('span', { style: S.hint },
            'DSH 人格库位于 $DSH_HOME/personas/，一个目录即一个人格（身份、记忆、Wiki 四相随之切换）。'),
          h('div', { style: S.twoCol },
            h(Field, {
              label: '使用已有人格',
              hint: personas === null
                ? '正在读取人格列表…'
                : (personas.length
                    ? `共 ${personas.length} 个可选`
                    : `没读到列表${personaErr ? `（${personaErr}）` : ''}，可直接填目录名`),
            },
            Array.isArray(personas) && personas.length
              ? h('select', {
                  style: S.input,
                  value: draft.activeId,
                  onChange: (e) => {
                    setSel({ activeId: e.target.value })
                    if (e.target.value) { setNewMode(false); setSel({ newId: '' }) }
                  },
                },
                h('option', { value: '' }, '（不指定 · 用默认 dataRoot）'),
                personas.map((p) => h('option', { key: p.id, value: p.id },
                  `${p.id}${p.kind === 'foreign' ? ' · 已有手写内容' : ''}${p.active ? ' · 当前' : ''}`,
                )),
                )
              : h('input', {
                  style: S.input, type: 'text', value: draft.activeId,
                  placeholder: '助手',
                  onChange: (e) => setSel({ activeId: e.target.value }),
                })),
            h(Field, { label: '新建人格', hint: '填名字 → 点「新建人格」展开设定' },
              h('div', { style: { display: 'flex', gap: 8 } },
                h('input', {
                  style: { ...S.input, flex: 1 }, type: 'text', value: draft.newId,
                  placeholder: '（留空 = 不新建）',
                  onChange: (e) => setSel({ newId: e.target.value }),
                }),
                h('button', {
                  type: 'button',
                  style: {
                    ...S.button,
                    padding: '7px 14px',
                    whiteSpace: 'nowrap',
                    ...(draft.newId.trim() ? null : S.buttonDisabled),
                  },
                  disabled: !draft.newId.trim(),
                  onClick: () => {
                    setNewMode(true)
                    setDetailsOpen(true)
                    setSel({ activeId: '' })
                  },
                }, newMode ? '正在新建' : '新建人格'),
              )),
          ),
          SaveRow('sel', saveSelection, '保存人格选择'),

          h('button', {
            type: 'button',
            style: {
              ...S.sectionTitle,
              marginTop: 4,
              background: 'none',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              textAlign: 'left',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            },
            onClick: () => setDetailsOpen((v) => !v),
          },
          h('span', { style: { fontSize: 11, opacity: 0.7 } }, detailsOpen ? '▾' : '▸'),
          h('span', null, '人格详细设定'),
          newMode ? h('span', { style: S.chip }, '新建') : null,
          ),

          !detailsOpen
            ? h('span', { style: S.hint },
                newMode
                  ? '展开后填写这个人格的名字、性格与风格。'
                  : '默认折叠。点标题展开，或点上面的「新建人格」。')
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
                h('div', {
                  style: {
                    padding: '8px 10px',
                    borderRadius: 'var(--dsw-radius-md, 8px)',
                    background: 'var(--dsw-alias-bg-layer-3)',
                    border: '1px solid var(--dsw-alias-border-l1)',
                    fontSize: 12,
                    lineHeight: '19px',
                  },
                },
                h('div', { style: { fontWeight: 600, marginBottom: 2 } }, '一句话起念（新安装推荐）'),
                h('span', { style: S.hint },
                  '填好称呼、名字和下方「一句话自我定位」后点击保存，会自动生成 IDENTITY/CORE.md、初始 VAULT 白盒种子，并编译点亮 1024D 星云环初态；绝不覆盖已手写文件。')),
                h('div', { style: S.twoCol },
                  h(Field, { label: '你的称呼' },
                    h('input', {
                      style: S.input, type: 'text', value: draft.userName,
                      onChange: (e) => setPersona({ userName: e.target.value }),
                    })),
                  h(Field, { label: '我的名字' },
                    h('input', {
                      style: S.input, type: 'text', value: draft.assistantName,
                      onChange: (e) => setPersona({ assistantName: e.target.value }),
                    })),
                ),
                h(Field, { label: '一句话自我定位' },
                  h('input', {
                    style: S.input, type: 'text', value: draft.selfDescription,
                    placeholder: '例如：一个会记仇也会记恩的技术派搭子',
                    onChange: (e) => setPersona({ selfDescription: e.target.value }),
                  })),
                h(Field, { label: '核心性格特质', hint: '一行一条，建议 3-6 条' },
                  h('textarea', {
                    style: S.textarea, value: draft.coreTraits,
                    placeholder: '嘴硬心软\n技术派\n不装',
                    onChange: (e) => setPersona({ coreTraits: e.target.value }),
                  })),
                h(Field, { label: '说话风格' },
                  h('input', {
                    style: S.input, type: 'text', value: draft.tone,
                    placeholder: '例如：短句，直说，偶尔损人',
                    onChange: (e) => setPersona({ tone: e.target.value }),
                  })),
                h(Field, { label: '禁忌 / 边界', hint: '一行一条' },
                  h('textarea', {
                    style: S.textarea, value: draft.taboos,
                    placeholder: '不叫主人\n不卖萌过头',
                    onChange: (e) => setPersona({ taboos: e.target.value }),
                  })),
                h('label', { style: { ...S.label, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' } },
                  h('input', {
                    type: 'checkbox', checked: draft.regenerate,
                    onChange: (e) => setPersona({ regenerate: e.target.checked }),
                  }),
                  h('span', null, '强制覆盖手写的人格文件（覆盖前会备份到 IDENTITY/SNAPSHOTS/）'),
                ),
                SaveRow('persona', savePersona, '保存人格设定'),
              ),
        ),

        h('hr', { style: S.sep }),

        // ── Tier 2.5：主动搭讪日常边界（群聊开关 + 静音 + 通用排除 · 零新增 Hook）──
        h('div', { style: S.section },
          h('div', { style: S.sectionHeader },
            h('h3', { style: S.sectionTitle }, '主动搭讪 · 边界与静音'),
            h('span', { style: S.hint }, '只控制群聊/私聊边界与排除规则，不干预具体 IM 渠道插件；后台囤料与筹备指令始终跳过群聊。'),
          ),
          h('div', { style: S.toggleList },
            h('label', { style: S.toggleRow },
              h('input', {
                type: 'checkbox',
                style: { marginTop: 3 },
                checked: draft.proactiveAllowGroupChat,
                onChange: (e) => setProactive({ proactiveAllowGroupChat: e.target.checked }),
              }),
              h('span', { style: S.toggleBody },
                h('span', { style: S.toggleTitle }, '允许在群聊中主动搭讪'),
                h('span', { style: S.toggleDesc }, '默认关闭，按宿主/渠道上报的标准 chatType/isGroup 识别群聊（未上报该字段的旧渠道请在下方「排除会话 / 预设」中屏蔽）；后台囤料与筹备指令始终跳过群聊。'),
              ),
            ),
            h('label', { style: S.toggleRow },
              h('input', {
                type: 'checkbox',
                style: { marginTop: 3 },
                checked: draft.proactivePaused,
                onChange: (e) => setProactive({ proactivePaused: e.target.checked }),
              }),
              h('span', { style: S.toggleBody },
                h('span', { style: S.toggleTitle }, '暂时静音主动搭讪'),
                h('span', { style: S.toggleDesc }, '热生效，无需重启；静音期间仍正常记录记忆与潜态演化。'),
              ),
            ),
          ),
          h(Field, {
            label: '排除会话 / 预设（可选）',
            hint: '一行一条；命中会话 ID/前缀、agentPreset 或标题关键词时不主动搭讪。',
          },
          h('textarea', {
            rows: 2,
            style: { ...S.textarea, minHeight: 52 },
            value: draft.proactiveExcludeSessions,
            placeholder: '例如：某个群会话 ID、自定义只读预设名或标题关键词',
            onChange: (e) => setProactive({ proactiveExcludeSessions: e.target.value }),
          })),
          SaveRow('proactive', saveProactive, '保存搭讪边界设置'),
        ),

        h('hr', { style: S.sep }),

        // ── Tier 3：高级配置与运维（默认折叠）─────────────────────────
        h('div', { style: S.section },
          h('button', {
            type: 'button',
            style: S.disclosureBtn,
            onClick: () => setShowAdvanced((v) => !v),
          },
          h('span', { style: { fontSize: 11, opacity: 0.7 } }, showAdvanced ? '▾' : '▸'),
          h('span', null, '高级配置与运维（潜态微调 · 搭讪引力 · 检索回退 · 模型 · 时间轴）'),
          ),
          !showAdvanced
            ? h('span', { style: S.hint }, '默认折叠；展开可调潜态子开关、搭讪引力引擎、检索回退策略、后台模型路由及演化时间轴。')
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 18, marginTop: 4 } },

                // A. 潜态进阶微调 + 主动搭讪引力引擎（清晰区分于上方全局潜态模式）
                h('div', { style: S.section },
                  h('h3', { style: S.sectionTitle }, '潜态进阶微调'),
                  h('span', { style: S.hint }, '低频技术项默认收折于此；JitRL 召回信用与主题调制已默认开启，不再占用界面开关。'),
                  h('div', { style: S.toggleList },
                    h('label', { style: S.toggleRow },
                      h('input', {
                        type: 'checkbox',
                        style: { marginTop: 3 },
                        checked: draft.latentSuppressProse,
                        onChange: (e) => setLatent({ latentSuppressProse: e.target.checked }),
                      }),
                      h('span', { style: S.toggleBody },
                        h('span', { style: S.toggleTitle }, '零散文模式'),
                        h('span', { style: S.toggleDesc }, 'active 时跳过每轮文字住相小模型调用。'),
                      ),
                    ),
                    h('label', { style: S.toggleRow },
                      h('input', {
                        type: 'checkbox',
                        style: { marginTop: 3 },
                        checked: draft.latentAssociativePriming,
                        onChange: (e) => setLatent({ latentAssociativePriming: e.target.checked }),
                      }),
                      h('span', { style: S.toggleBody },
                        h('span', { style: S.toggleTitle }, '闲聊无声联想浮现'),
                        h('span', { style: S.toggleDesc }, '实验项，尾部 context 瞬态注入，不破前缀缓存。'),
                      ),
                    ),
                    h('label', { style: S.toggleRow },
                      h('input', {
                        type: 'checkbox',
                        style: { marginTop: 3 },
                        checked: draft.latentSelfUtteranceSeeds,
                        onChange: (e) => setLatent({ latentSelfUtteranceSeeds: e.target.checked }),
                      }),
                      h('span', { style: S.toggleBody },
                        h('span', { style: S.toggleTitle }, '历史自言种子'),
                        h('span', { style: S.toggleDesc }, '以行显相，同频浮现 1–2 条客观切片。'),
                      ),
                    ),
                    h('label', { style: S.toggleRow },
                      h('input', {
                        type: 'checkbox',
                        style: { marginTop: 3 },
                        checked: draft.latentSediment,
                        onChange: (e) => setLatent({ latentSediment: e.target.checked }),
                      }),
                      h('span', { style: S.toggleBody },
                        h('span', { style: S.toggleTitle }, '5 天末那识周期几何沉淀'),
                        h('span', { style: S.toggleDesc }, '纯 CPU 自动沉淀慢态方向，零模型调用。'),
                      ),
                    ),
                    h('label', { style: S.toggleRow },
                      h('input', {
                        type: 'checkbox',
                        style: { marginTop: 3 },
                        checked: draft.latentContextReinstatement,
                        onChange: (e) => setLatent({ latentContextReinstatement: e.target.checked }),
                      }),
                      h('span', { style: S.toggleBody },
                        h('span', { style: S.toggleTitle }, '情境重现（TCM 记忆回弹）'),
                        h('span', { style: S.toggleDesc }, '128B 1-bit TCM 指纹有界快态回弹（全局 Active 时生效）。'),
                      ),
                    ),
                    h('label', { style: S.toggleRow },
                      h('input', {
                        type: 'checkbox',
                        style: { marginTop: 3 },
                        checked: draft.latentSemanticBridge,
                        onChange: (e) => setLatent({ latentSemanticBridge: e.target.checked }),
                      }),
                      h('span', { style: S.toggleBody },
                        h('span', { style: S.toggleTitle }, '间接共现语义桥（Term-RI）'),
                        h('span', { style: S.toggleDesc }, '纯内存 IDF² 一跳 Term-RI 共现扩展（零落盘、删改即忘；Shadow 仅遥测，全局 Active 时介入检索）。'),
                      ),
                    ),
                    h('label', { style: S.toggleRow },
                      h('input', {
                        type: 'checkbox',
                        style: { marginTop: 3 },
                        checked: draft.latentNonlinearDynamics,
                        onChange: (e) => setLatent({ latentNonlinearDynamics: e.target.checked }),
                      }),
                      h('span', { style: S.toggleBody },
                        h('span', { style: S.toggleTitle }, '双势阱滞后与黎曼度规'),
                        h('span', { style: S.toggleDesc }, '跨日防刷屏滞后与 Rank-8 读写分离避让（Shadow 仅遥测，全局 Active 时生效）。'),
                      ),
                    ),
                  ),
                  h('div', { style: { height: 1, background: 'var(--dsw-alias-border-l1)', margin: '6px 0' } }),
                  h('h3', { style: S.sectionTitle }, '主动搭讪 · 引力引擎'),
                  h('span', { style: S.hint }, '控制主动搭讪是否交给潜态引力引擎驱动，与上方全局潜态模式独立。'),
                  h(Field, { label: '搭讪触发方式' },
                    h('select', {
                      style: S.input,
                      value: draft.impulseEngine,
                      onChange: (e) => setLatent({ impulseEngine: e.target.value }),
                    },
                    h('option', { value: 'legacy' }, '传统能量曲线（默认，保守稳定）'),
                    h('option', { value: 'shadow' }, '引力伴跑对照（仅记观测日志，仍按旧曲线开口）'),
                    h('option', { value: 'active' }, '引力引擎接管（由退相干势能驱动，停日常囤料）'),
                    )),
                  draft.impulseEngine !== 'legacy'
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
                        h(Field, { label: '时间脉冲节律（仅引力接管时生效，伴跑仅记日志）' },
                          h('select', {
                            style: S.input,
                            value: draft.impulsePacing,
                            onChange: (e) => setLatent({ impulsePacing: e.target.value }),
                          },
                          h('option', { value: 'legacy' }, '单步阈值（默认）'),
                          h('option', { value: 'nhpp' }, '连续时间脉冲节律（NHPP）'),
                          )),
                        h(Field, { label: '性格热力学先验' },
                          h('select', {
                            style: S.input,
                            value: draft.temperamentMode,
                            onChange: (e) => setLatent({ temperamentMode: e.target.value }),
                          },
                          h('option', { value: 'auto' }, '自动 · 从初始人设编译'),
                          h('option', { value: 'calm' }, '冷静克制'),
                          h('option', { value: 'balanced' }, '均衡自然'),
                          h('option', { value: 'lively' }, '元气灵动'),
                          h('option', { value: 'vivid' }, '即兴鲜活'),
                          )),
                        h('label', { style: { ...S.label, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' } },
                          h('input', {
                            type: 'checkbox',
                            checked: draft.obsessionEnabled,
                            onChange: (e) => setLatent({ obsessionEnabled: e.target.checked }),
                          }),
                          h('span', null, '启用执念势阱（仅引力接管时生效，伴跑仅记日志；单槽 / TTL / 不应期护栏）'),
                        ),
                      )
                    : null,
                  SaveRow('latent', saveLatent, '保存进阶潜态设置'),
                ),

                h('hr', { style: S.sep }),

                // B. 事实记忆检索回退策略（看板已升格至「白盒记忆库」；SQLite 记忆作为基石常开，不再提供 UI 关闭开关）
                h('div', { style: S.section },
                  h('h3', { style: S.sectionTitle }, '事实检索回退策略'),
                  h(Field, {
                    label: '非 Active 时的检索回退策略',
                    hint: draft.latentMode === 'active'
                      ? '当前全局已为 Active，记忆召回已自动启用潜态引力场；此项仅在切回 Shadow / Off 时生效。'
                      : '当全局潜态处于 Shadow / Off 时使用的事实检索策略。',
                  },
                  h('select', {
                    style: S.input,
                    value: draft.factMemoryRetriever,
                    onChange: (e) => setFactMemory({ factMemoryRetriever: e.target.value }),
                  },
                  h('option', { value: 'lexical' }, '字面匹配（默认）'),
                  h('option', { value: 'latent' }, '无相潜态引力场'),
                  draft.factMemoryRetriever === 'semantic'
                    ? h('option', { value: 'semantic' }, '语义预留（未实装，自动降级字面匹配）')
                    : null,
                  )),
                  SaveRow('factmem', saveFactMemory, '保存事实记忆设置'),
                ),

                h('hr', { style: S.sep }),

                // C. manas / LLM Wiki & 住相 / 主动搭讪模型
                h('div', { style: S.section },
                  h('h3', { style: S.sectionTitle }, '后台模型路由'),
                  catalog.length
                    ? null
                    : h('span', { style: S.error },
                        `模型目录没读到（${catalogErr || '未知原因'}）——下面退回手填。`,
                        ' 检查：DSH 设置 → 模型 里有没有配置 provider。'),
                  h('span', { style: S.hint },
                    '四个 phase（ingest / wiki / lint / reflect）默认走宿主内静默管线；选「跟随主模型」或「单独指定」。'),
                  h(Field, { label: '模式' },
                    h('select', {
                      style: S.input, value: draft.phaseMode,
                      onChange: (e) => setModel({ phaseMode: e.target.value }),
                    },
                    h('option', { value: 'follow' }, '跟随主模型'),
                    h('option', { value: 'custom' }, '单独指定'),
                    )),
                  draft.phaseMode === 'custom'
                    ? modelPicker('phase', draft.phaseProvider, draft.phaseModel, setModel)
                    : null,
                  h('h3', { style: { ...S.sectionTitle, marginTop: 6 } }, '住相 / 主动搭讪 的模型'),
                  h('span', { style: S.hint }, '别用强制思考模型；若已开启零散文模式，每轮文字住相模型已跳过不调用。'),
                  h(Field, { label: '住相（每轮后台生成）' },
                    modelPicker('snap', draft.snapProvider, draft.snapModel, setModel),
                  ),
                  h(Field, { label: '主动搭讪' },
                    modelPicker('pro', draft.proProvider, draft.proModel, setModel),
                  ),
                  SaveRow('model', saveModel, '保存模型设置'),
                ),

                h('hr', { style: S.sep }),

                // D. 末那识 5 天演化时间轴
                h('div', { style: S.section },
                  h('h3', { style: S.sectionTitle }, '末那识演化时间轴'),
                  cycles.length
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
                          ...cycles.slice(0, 6).map((c) => h('button', {
                            key: c.date,
                            type: 'button',
                            onClick: () => setSelectedCycleDate(c.date),
                            style: {
                              ...S.chip,
                              border: activeCycle?.date === c.date
                                ? '1px solid var(--dsw-alias-state-business-primary)'
                                : '1px solid var(--dsw-alias-border-l1)',
                              cursor: 'pointer',
                            },
                          }, c.date)),
                        ),
                        activeCycle
                          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, lineHeight: '18px' } },
                              activeCycle.evolutionAnchor
                                ? h('div', { style: { opacity: 0.85 } }, `演化轨迹：${redactDisplayText(activeCycle.evolutionAnchor)}`)
                                : null,
                              ...activeQuestions.map((q) => h('div', { key: q.key }, `${q.short} ${q.label}：${redactDisplayText(q.text)}`)),
                            )
                          : null,
                      )
                    : h('span', { style: S.hint }, '（暂无 5-day 末那识演化周期归档。）'),
                ),
              ),
        ),

        h('span', { style: S.hint },
          '改动保存后立即生效，无需重启 DSH（人格生成除外）。'),
      )
    }

    /**
     * 槽入口 —— **只做分发，不调用任何 hook**。
     * 这样 summary / page 两种视图都能安全复用同一个组件。
     */
    function makeSlotEntry(ctx, getForm) {
      return function SlotEntry(props) {
        if (props.view === 'summary') return h(PersonaSummary)
        const form = props.form ?? (typeof getForm === 'function' ? getForm() : undefined)
        if (!form) {
          return h('span', { style: S.error }, '配置表单不可用（Host 未提供 volatile 配置）。')
        }
        return h(PersonaPage, { ...props, form, ctx })
      }
    }

    return {
      // ⚠️ 2026-11-14：第一版只注入了 slots/configForms，然后直接用
      //    `ctx.remote.session.*` / `ctx.remote.workspaceFiles.*` —— cordis 的
      //    服务是注入式的，没 inject 就访问会抛（`cannot get property ... without inject`），
      //    被 try/catch 吞掉 ⇒ 人格列表和模型目录**双双读空**，两个下拉都退回输入框。
      //    这三个名字都不是猜的：
      //      remote / remote.session         ← dsh-feishu-plugin 的 client 就是这么写的
      //      remote.workspaceFiles           ← dsh-api-workspace-files/lib/client.js:453 的 inject
      inject: ['slots', 'configForms', 'remote', 'remote.session', 'remote.workspaceFiles'],
      apply(ctx) {
        const configForm = ctx.configForms.get(NS)

        // 包详情页：拿不到 props.form，自己从服务取
        ctx.slots.inject('plugins.bundle.config', () =>
          ctx.slots.register(
            {
              name: 'plugins.bundle.config',
              key: 'dsh-doubao-memory',
              inject: () => ({ configForm }),
            },
            makeSlotEntry(ctx, () => configForm),
          ))

        // 行详情页：宿主会注入 props.form；拿不到时退回同一份共享 form
        ctx.slots.inject('plugins.row.config', () =>
          ctx.slots.register(
            {
              name: 'plugins.row.config',
              key: 'dsh-doubao-memory#doubao-memory',
            },
            makeSlotEntry(ctx, () => configForm),
          ))

        // ── 聊天页小标：dev 协调开关（conversation.composer.dock）──────
        // list slot 靠 `id` 区分条目（见 DSH 的 slot contract：registerOptions
        // 为 id/order/label）；官方模板 templates/decoration/client.js 同写法。
        // 槽位在本版 DSH 里由 `conversation.composer.bar` 的条目声明 ⇒ 用
        // ctx.slots.inject 等它就绪。注册失败只打 console.error，不影响设置页。
        try {
          ctx.slots.inject('conversation.composer.dock', () => {
            try {
              return ctx.slots.register(
                {
                  name: 'conversation.composer.dock',
                  id: 'doubao-devmode-chip',
                  order: 100,
                  label: 'dev 协调',
                },
                makeDevModeChip(configForm),
              )
            } catch (err) {
              console.error('[dsh-doubao-memory] dev 协调小标注册失败：', err)
              return undefined
            }
          })
        } catch (err) {
          console.error('[dsh-doubao-memory] conversation.composer.dock 不可用，小标未注册：', err)
        }
      },
    }
  },
})
