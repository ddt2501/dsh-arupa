/**
 * dsh-arupa —— 设置页（Web 客户端插件）
 *
 * 挂到两个位置（都注册，成本很低，用户从哪进都能到）：
 *   plugins.bundle.config  key = 包名               → Plugins 页的**包详情页**
 *   plugins.row.config     key = 包名#条目id        → Plugins 页的**行详情页**
 *
 * 数据来源：ctx.configForms.get('arupa')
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
  id: 'dsh-arupa',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** 表单命名空间 = profile 里的条目 id */
    const NS = 'arupa'

    /**
     * 视图**指针索引**（Host 写在 `os.homedir()/.dsh-arupa/views.json`）。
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
    const VIEWS_DISCOVERY = '.dsh-arupa/views.json'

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
        jepaEnabled: value?.jepa?.enabled !== false,
      }
    }

    function Field({ label, hint, children }) {
      return h('div', { style: S.row },
        label ? h('span', { style: S.label }, label) : null,
        children,
        hint ? h('span', { style: S.hint }, hint) : null,
      )
    }

    function copyTextFallback(text) {
      if (typeof document === 'undefined' || !document.body) return false
      let ta = null
      try {
        ta = document.createElement('textarea')
        ta.value = String(text ?? '')
        ta.setAttribute('readonly', '')
        ta.style.position = 'fixed'
        ta.style.top = '-9999px'
        ta.style.left = '-9999px'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.focus()
        ta.select()
        return Boolean(document.execCommand && document.execCommand('copy'))
      } catch {
        return false
      } finally {
        if (ta && ta.parentNode) ta.parentNode.removeChild(ta)
      }
    }

    // BEGIN SHARED_PRESENTER (synced from lib/ui/shared-presenter.js)

    const PLAIN_SETTLED_MAP = {
      "settled": "性格底色稳定",
      "adapting": "自然磨合微调中",
      "fluid": "近期话题活跃变化中"
    }

    const PLAIN_AXIS_LABELS = {
      "essence": "表达收放",
      "presence": "回应主动度",
      "mitsein": "相处温度",
      "temporality": "记忆跨度",
      "boundary": "分寸边界",
      "meaning": "说话节奏"
    }

    function finiteOr(v, fallback) {
      if (v === null || v === undefined || v === '' || typeof v === 'boolean') return fallback
      const n = Number(v)
      return Number.isFinite(n) ? n : fallback
    }

    function redactDisplayText(raw) {
      return String(raw ?? '')
        .replace(/(?<![A-Za-z0-9-])(cli|ou|oc|om|on|app)_(?:(?=[A-Za-z0-9_-]*[0-9])[A-Za-z0-9_-]{4,}|[A-Za-z0-9_-]{12,})(?:…|\.\.\.)?/gi, '$1_***')
        .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,})\b/g, '***')
        .replace(/(?<![A-Za-z0-9\\])\\\\[A-Za-z0-9_.-]+(?:\\[^\s\r\n\\/`"'，。；：)\]}>）\]」]+(?:(?: [A-Za-z0-9_.-]+)+(?=(?:\\)|\.[A-Za-z0-9]{1,8}(?:$|[\s`"'，。；：)\]}>）\]」])))?(?:\.[A-Za-z0-9]{1,8})?)+/g, '[path]')
        .replace(/(?<![A-Za-z0-9])[A-Za-z]:(?:(?:\\|\/)[^\s\r\n\\/`"'，。；：)\]}>）\]」]+(?:(?: [A-Za-z0-9_.-]+)+(?=(?:\\|\/)|\.[A-Za-z0-9]{1,8}(?:$|[\s`"'，。；：)\]}>）\]」])))?(?:\.[A-Za-z0-9]{1,8})?)+/g, '[path]')
        .replace(/(?<![A-Za-z0-9:])\/(?:Users|home|root|var|tmp|opt|private|mnt)(?:\/[^\s\r\n\\/`"'，。；：)\]}>）\]」]+(?:(?: [A-Za-z0-9_.-]+)+(?=\/|\.[A-Za-z0-9]{1,8}(?:$|[\s`"'，。；：)\]}>）\]」])))?(?:\.[A-Za-z0-9]{1,8})?)+/g, '[path]')
    }

    function extractCoreOneLine(corePreview, fallbackText) {
      const raw = String(corePreview || '').replace(/<!--[\s\S]*?-->/g, ' ').split(/\r?\n/)
      for (let i = 0; i < raw.length; i++) {
        const line = redactDisplayText(
          raw[i].trim()
            .replace(/^#{1,6}\s+/, '')
            .replace(/^[-*+]\s+/, '')
            .replace(/\*\*/g, '')
            .trim(),
        )
        if (line && line.length >= 4 && !/^---+$/.test(line)) {
          return line.length > 44 ? (line.slice(0, 44) + '…') : line
        }
      }
      return fallbackText
    }

    function formatJepaModelValue(j, draftEnabled) {
      if (!j || !j.installed) return 'M3（未安装 JEPA 运行包）'
      const on = typeof draftEnabled === 'boolean' ? draftEnabled : (j.enabled !== false)
      if (!on) return 'M3（JEPA 已手动关闭）'
      if (j.mode === 'jepa-onnx' || j.mode === 'jepa-ready') return 'JEPA (' + j.mode + ')'
      if (!j.reason || j.reason === 'not-initialized') return 'JEPA（按需就绪）'
      return 'M3 回退 (' + j.reason + ')'
    }

    function parseInlineMarkdownTokens(rawLine) {
      const text = redactDisplayText(rawLine)
      const tokens = []
      const re = /(\*\*[^*]+\*\*|\x60[^\x60]+\x60)/g
      let last = 0
      let m
      while ((m = re.exec(text)) !== null) {
        if (m.index > last) tokens.push({ type: 'text', text: text.slice(last, m.index) })
        const tok = m[0]
        if (tok.slice(0, 2) === '**' && tok.slice(-2) === '**') {
          tokens.push({ type: 'strong', text: tok.slice(2, -2) })
        } else {
          tokens.push({ type: 'code', text: tok.slice(1, -1) })
        }
        last = m.index + tok.length
      }
      if (last < text.length || tokens.length === 0) {
        tokens.push({ type: 'text', text: text.slice(last) })
      }
      return tokens
    }

    function parseMarkdownBlocks(rawText) {
      const lines = String(rawText ?? '').split(/\r?\n/)
      const blocks = []
      let i = 0
      while (i < lines.length) {
        const trimmed = lines[i].trim()
        if (!trimmed) { i++; continue }
        if (trimmed.indexOf('\x60\x60\x60') === 0) {
          const codeLines = []
          i++
          while (i < lines.length && lines[i].trim().indexOf('\x60\x60\x60') !== 0) {
            codeLines.push(redactDisplayText(lines[i]))
            i++
          }
          if (i < lines.length) i++
          blocks.push({ type: 'pre', text: codeLines.join('\n') })
          continue
        }
        if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
          blocks.push({ type: 'hr' })
          i++
          continue
        }
        const hm = /^(#{1,3})\s+(.+?)\s*$/.exec(trimmed)
        if (hm) {
          blocks.push({ type: 'heading', level: hm[1].length, tokens: parseInlineMarkdownTokens(hm[2]) })
          i++
          continue
        }
        if (trimmed.charAt(0) === '>') {
          const qLines = []
          while (i < lines.length && lines[i].trim().charAt(0) === '>') {
            qLines.push(lines[i].trim().replace(/^>\s?/, ''))
            i++
          }
          blocks.push({ type: 'blockquote', tokens: parseInlineMarkdownTokens(qLines.join(' ')) })
          continue
        }
        if (/^[-*+]\s+/.test(trimmed)) {
          const items = []
          while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
            items.push(parseInlineMarkdownTokens(lines[i].trim().replace(/^[-*+]\s+/, '')))
            i++
          }
          blocks.push({ type: 'ul', items })
          continue
        }
        if (/^\d+\.\s+/.test(trimmed)) {
          const items = []
          while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
            items.push(parseInlineMarkdownTokens(lines[i].trim().replace(/^\d+\.\s+/, '')))
            i++
          }
          blocks.push({ type: 'ol', items })
          continue
        }
        blocks.push({ type: 'p', tokens: parseInlineMarkdownTokens(trimmed) })
        i++
      }
      return blocks
    }

    function makePsfSprite(size, stops) {
      if (typeof document === 'undefined') return null
      const c = document.createElement('canvas')
      c.width = size
      c.height = size
      const g = c.getContext && c.getContext('2d')
      if (!g) return null
      const half = size * 0.5
      const grad = g.createRadialGradient(half, half, 0, half, half, half)
      for (let i = 0; i < stops.length; i++) {
        grad.addColorStop(stops[i][0], stops[i][1])
      }
      g.fillStyle = grad
      g.fillRect(0, 0, size, size)
      return c
    }

    function buildStarfieldScene(snap, corePreview) {
      const visual = snap?.visual && typeof snap.visual === 'object' && !Array.isArray(snap.visual)
        ? snap.visual
        : {}
      const posture = Array.isArray(visual.posture) ? visual.posture : [0, 0, 0, 0, 0, 0]
      const dispersion = Array.isArray(visual.dispersion) && visual.dispersion.length
        ? visual.dispersion
        : [0.45, 0.45, 0.45, 0.45, 0.45, 0.45]
      const spectrum = Array.isArray(visual.spectrum) && visual.spectrum.length ? visual.spectrum : [0.2]
      const axes = Array.isArray(snap?.axes) ? snap.axes.slice(0, 6) : []
      const seeds = Array.isArray(snap?.illuminatedSeeds)
        ? snap.illuminatedSeeds.filter((s) => s && typeof s === 'object' && typeof s.label === 'string' && s.label.trim()).slice(0, 6)
        : []

      let avgSigma = 0
      for (let i = 0; i < 6; i++) avgSigma += Math.max(0, Math.min(1, finiteOr(dispersion[i], 0.45)))
      avgSigma /= 6

      let prng = 0x9e3779b9
      for (let i = 0; i < 6; i++) {
        prng = Math.imul(prng ^ (Math.round(finiteOr(posture[i], 0) * 997) & 0xffff), 0x85ebca6b) >>> 0
      }
      prng = Math.imul(prng ^ ((Number(snap?.turnCount) || 0) & 0xffff), 0xc2b2ae35) >>> 0
      const rand = () => {
        prng = (prng + 0x6d2b79f5) >>> 0
        let t = Math.imul(prng ^ (prng >>> 15), 1 | prng)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }

      const bgStars = []

      const cosNodes = Array.isArray(snap?.cosmos?.sky128) && snap.cosmos.sky128.length === 128 ? snap.cosmos.sky128 : null
      const shellParticles = []
      const SHELL_N = 128
      const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
      for (let si = 0; si < SHELL_N; si++) {
        let bx, by, bz, mag, spIdx
        if (cosNodes) {
          const cn = cosNodes[si]
          bx = finiteOr(cn.bx, 0)
          by = finiteOr(cn.by, 0)
          bz = finiteOr(cn.bz, 0)
          mag = Math.max(0.08, Math.min(1, finiteOr(cn.energy, 0.3)))
          spIdx = Number.isInteger(cn.colorIdx) && cn.colorIdx >= 0 && cn.colorIdx <= 3 ? cn.colorIdx : (si % 4)
        } else {
          const y0 = 1 - (2 * (si + 0.5)) / SHELL_N
          const rLat = Math.sqrt(Math.max(0, 1 - y0 * y0))
          const theta = GOLDEN_ANGLE * si
          const ux0 = Math.cos(theta) * rLat
          const uy0 = y0
          const uz0 = Math.sin(theta) * rLat
          const lon = Math.atan2(uz0, ux0)
          const lat = Math.asin(Math.max(-1, Math.min(1, uy0)))
          let harm = 0
          for (let hk = 0; hk < 6; hk++) {
            const pk = Math.max(-1, Math.min(1, finiteOr(posture[hk], 0)))
            const dk = Math.max(0, Math.min(1, finiteOr(dispersion[hk], 0.45)))
            harm += (pk * 0.055 + (dk - 0.35) * 0.032) * Math.cos((hk + 1) * lon + (hk % 2 === 0 ? 1 : -1) * lat * 1.4)
          }
          const specVal = Math.max(0, Math.min(1, finiteOr(spectrum[si % spectrum.length], 0.15)))
          const rUnit = 0.92 + Math.max(-0.14, Math.min(0.22, harm)) + specVal * 0.12
          bx = ux0 * rUnit; by = uy0 * rUnit; bz = uz0 * rUnit
          mag = Math.max(0.10, Math.min(1, specVal * 0.72 + Math.abs(finiteOr(posture[si % 6], 0)) * 0.28 + 0.14))
          spIdx = mag > 0.68 ? 3 : (mag > 0.50 ? 2 : (si % 2 === 0 ? 1 : 0))
        }
        const specVal = Math.max(0, Math.min(1, finiteOr(spectrum[si % spectrum.length], 0.15)))
        const flatColor = spIdx === 3 ? '#ffd894' : (spIdx === 2 ? '#f5ead6' : (spIdx === 1 ? '#b2edf7' : '#9acbff'))
        shellParticles.push({
          kind: 'shell',
          bx, by, bz,
          mag, size: 0.95 + mag * 1.35 + specVal * 0.30,
          alpha: 0.26 + mag * 0.54 + specVal * 0.16,
          color: flatColor, spriteIdx: spIdx,
          resonant: mag > 0.45 || specVal > 0.38,
          phase: (cosNodes && Number.isFinite(cosNodes[si].phase)) ? cosNodes[si].phase : (rand() * Math.PI * 2),
          ox: 0, oy: 0, vx: 0, vy: 0,
        })
      }

      const axisTiltRaw = snap?.cosmos?.axisTilt
      const axisTilt = {
        tx: Math.max(-0.55, Math.min(0.55, finiteOr(axisTiltRaw?.tx, 0.28 + finiteOr(posture[0], 0) * 0.22))),
        tz: Math.max(-0.45, Math.min(0.45, finiteOr(axisTiltRaw?.tz, 0.14 + finiteOr(posture[1], 0) * 0.18))),
      }
      const cosTx = Math.cos(axisTilt.tx), sinTx = Math.sin(axisTilt.tx)
      const cosTz = Math.cos(axisTilt.tz), sinTz = Math.sin(axisTilt.tz)
      const rotateDiskPoint = (lx, ly, lz) => {
        const y1 = ly * cosTx - lz * sinTx
        const z1 = ly * sinTx + lz * cosTx
        return { x: lx * cosTz - y1 * sinTz, y: lx * sinTz + y1 * cosTz, z: z1 }
      }

      const diskSrc = Array.isArray(snap?.cosmos?.disk64) && snap.cosmos.disk64.length === 64 ? snap.cosmos.disk64 : null
      const coreParticles = []
      const coreScaleBase = (0.115 + Math.max(0, Math.min(1, avgSigma)) * 0.025)
      for (let ci = 0; ci < 64; ci++) {
        const dItem = diskSrc ? diskSrc[ci] : null
        const u = (ci + 0.5) / 64
        const rRatio = dItem ? finiteOr(dItem.rRatio, 1.48 + (3.35 - 1.48) * u) : (1.48 + (3.35 - 1.48) * Math.pow(u, 0.88))
        const ang0 = dItem ? finiteOr(dItem.ang0, 0) : ((ci * GOLDEN_ANGLE * 1.7) % (Math.PI * 2))
        const omega = dItem ? finiteOr(dItem.omega, 1.8 / Math.pow(rRatio / 1.48, 1.5)) : (1.8 / Math.pow(rRatio / 1.48, 1.5))
        const flux = dItem ? finiteOr(dItem.flux, 0.55) : Math.max(0.25, Math.min(1, 0.35 + finiteOr(spectrum[ci % spectrum.length], 0.25) * 0.55))
        const cR = rRatio * coreScaleBase
        const cy0 = ((ci % 5) - 2) * 0.008
        const rp = rotateDiskPoint(Math.cos(ang0) * cR, cy0, Math.sin(ang0) * cR)
        const warmFlag = dItem ? Boolean(dItem.warm) : (ci % 3 !== 0)
        coreParticles.push({
          kind: 'core',
          bx: rp.x, by: rp.y, bz: rp.z,
          rRatio, cR, ang0, omega, flux, cy0,
          mag: 0.32 + flux * 0.55,
          size: 0.88 + flux * 0.78,
          alpha: 0.32 + flux * 0.52,
          color: warmFlag ? '#ffe09c' : '#ffba6a',
          spriteIdx: ci % 2 === 0 ? 3 : 2,
          phase: ang0,
          ox: 0, oy: 0, vx: 0, vy: 0,
        })
      }

      const echoRaw = Array.isArray(snap?.cosmos?.echoes) ? snap.cosmos.echoes.slice(0, 48) : []
      const echoParticles = echoRaw.map((ec, ei) => ({
        kind: 'echo',
        bx: finiteOr(ec.bx, 0),
        by: finiteOr(ec.by, 0),
        bz: finiteOr(ec.bz, 0),
        weight: Math.max(0.2, Math.min(1, finiteOr(ec.weight, 0.65))),
        highTension: Boolean(ec.highTension),
        phase: finiteOr(ec.phase, ei * 1.13),
        ox: 0, oy: 0, vx: 0, vy: 0,
      }))

      const makeRing3D = (radiusUnit, tiltX, tiltZ, color, frontAlpha, backAlpha, dashed) => {
        const pts = []
        const cosX = Math.cos(tiltX), sinX = Math.sin(tiltX)
        const cosZ = Math.cos(tiltZ), sinZ = Math.sin(tiltZ)
        for (let i = 0; i < 72; i++) {
          const ang = (Math.PI * 2 * i) / 72
          const x0 = Math.cos(ang) * radiusUnit
          const z0 = Math.sin(ang) * radiusUnit
          const y1 = -z0 * sinX
          const z1 = z0 * cosX
          pts.push({ x: x0 * cosZ - y1 * sinZ, y: x0 * sinZ + y1 * cosZ, z: z1 })
        }
        return { pts, color, frontAlpha, backAlpha, dashed: Boolean(dashed) }
      }
      const armillaryRings = [
        makeRing3D(1.09, axisTilt.tx + 0.16, axisTilt.tz, '#e6b86e', 0.18, 0.06, false),
        makeRing3D(1.02, -axisTilt.tx * 0.65, -axisTilt.tz * 0.6, '#9ecae6', 0.15, 0.05, true),
      ]

      const settledKey = typeof snap?.settledness === 'string' ? snap.settledness : 'adapting'
      const settledLabel = (typeof snap?.settledLabel === 'string' && snap.settledLabel.trim())
        ? snap.settledLabel.trim()
        : (Object.prototype.hasOwnProperty.call(PLAIN_SETTLED_MAP, settledKey)
            ? PLAIN_SETTLED_MAP[settledKey]
            : PLAIN_SETTLED_MAP.adapting)
      const coreTarget = {
        kind: 'core',
        bx: 0, by: 0, bz: 0,
        label: '黑洞视界核 · 长期性格底色',
        detail: extractCoreOneLine(corePreview, settledLabel + ' · 60 天慢态锚点'),
        screenX: 0, screenY: 0, screenZ: 0, screenP: 1, depth01: 0.52,
      }

      const beacons = []
      for (let b = 0; b < 6; b++) {
        const ax = axes[b] && typeof axes[b] === 'object' ? axes[b] : null
        const axKey = ax ? String(ax.id ?? ax.key ?? '') : ''
        const label = ax?.plainLabel || (axKey && PLAIN_AXIS_LABELS[axKey]) || ax?.label || ('特质 ' + (b + 1))
        const bp = Math.max(-1, Math.min(1, finiteOr(posture[b], 0)))
        const bLat = (b % 2 === 0 ? 0.30 : -0.30) + bp * 0.22
        const bLon = (Math.PI * 2 * b) / 6
        const bRad = 0.99 + Math.abs(bp) * 0.08
        beacons.push({
          kind: 'trait',
          bx: bRad * Math.cos(bLat) * Math.cos(bLon),
          by: bRad * Math.sin(bLat),
          bz: bRad * Math.cos(bLat) * Math.sin(bLon),
          label: redactDisplayText(label),
          detail: redactDisplayText(ax?.qualitative || '保持平衡'),
          phase: b * 0.9,
          screenX: 0, screenY: 0, screenZ: 0, screenP: 1, depth01: 0.5,
        })
      }

      const cosMems = Array.isArray(snap?.cosmos?.memories) && snap.cosmos.memories.length > 0 ? snap.cosmos.memories : null
      const memoryStars = cosMems
        ? cosMems.slice(0, 28).map((m, ms) => ({
            kind: 'memory',
            bx: finiteOr(m.bx, 0),
            by: finiteOr(m.by, 0),
            bz: finiteOr(m.bz, 0),
            label: redactDisplayText(m.label || '潜忆星点'),
            detail: redactDisplayText(m.detail || '潜存于 384D 语义星空中的长期记忆'),
            lit: Boolean(m.lit),
            pinned: Boolean(m.pinned),
            hiddenByDefault: m.hiddenByDefault !== false && !m.lit,
            phase: finiteOr(m.phase, ms * 1.1),
            screenX: 0, screenY: 0, screenZ: 0, screenP: 1, depth01: 0.5,
          }))
        : seeds.map((s, ms) => {
            const mLat = ms % 2 === 0 ? 0.42 : -0.40
            const mLon = (Math.PI * 2 * ms) / Math.max(1, seeds.length) + 0.5
            const mRad = 1.15
            return {
              kind: 'memory',
              bx: mRad * Math.cos(mLat) * Math.cos(mLon),
              by: mRad * Math.sin(mLat),
              bz: mRad * Math.cos(mLat) * Math.sin(mLon),
              label: redactDisplayText(s.label || '已唤醒记忆'),
              detail: '当前高维流形共振点亮的记忆锚点',
              lit: true,
              pinned: false,
              hiddenByDefault: false,
              phase: ms * 1.1,
              screenX: 0, screenY: 0, screenZ: 0, screenP: 1, depth01: 0.5,
            }
          })

      const memoryBonds = Array.isArray(snap?.cosmos?.bonds)
        ? snap.cosmos.bonds
            .filter((b) => b && Number.isInteger(b.i) && Number.isInteger(b.j) && b.i >= 0 && b.j >= 0 && b.i < memoryStars.length && b.j < memoryStars.length)
            .slice(0, 36)
            .map((b) => ({ i: b.i, j: b.j, strength: Math.max(0.1, Math.min(1, finiteOr(b.strength, 0.4))) }))
        : []

      return {
        bgStars,
        shellParticles,
        coreParticles,
        echoParticles,
        armillaryRings,
        coreTarget,
        beacons,
        memoryStars,
        memoryBonds,
        axisTilt,
        allTargets: [coreTarget].concat(beacons, memoryStars),
      }
    }

    function projectStarfieldPoint3D(x, y, z, cosY, sinY, cosX, sinX, cx, cy, fov, R) {
      const x1 = x * cosY + z * sinY
      const z1 = -x * sinY + z * cosY
      const y2 = y * cosX - z1 * sinX
      const z2 = y * sinX + z1 * cosX
      const p = fov / Math.max(80, fov - z2)
      const depth01 = Math.max(0, Math.min(1, (z2 / Math.max(1, R) + 1) * 0.5))
      return { sx: cx + x1 * p, sy: cy + y2 * p, z: z2, p, depth01 }
    }

    function mountStarfieldCanvas(canvas, getHudEl, snap, corePreview, isTabActiveFn) {
      if (!canvas) return null
      const ctx = canvas.getContext && canvas.getContext('2d')
      if (!ctx) return null
      const readHud = () => (typeof getHudEl === 'function' ? getHudEl() : getHudEl)
      const defaultHudText = '拖拽旋转 3D 纯潜态星穹 · 点击黑洞视界核激发磁星日冕 · 点触潜星揭晓隐藏记忆星座'
      const initHud = readHud()
      if (initHud) initHud.textContent = defaultHudText

      const scene = buildStarfieldScene(snap, corePreview)
      const bgStars = scene.bgStars
      const shellParticles = scene.shellParticles
      const coreParticles = scene.coreParticles
      const echoParticles = Array.isArray(scene.echoParticles) ? scene.echoParticles : []
      const armillaryRings = scene.armillaryRings
      const coreTarget = scene.coreTarget
      const beacons = scene.beacons
      const memoryStars = scene.memoryStars
      const memoryBonds = Array.isArray(scene.memoryBonds) ? scene.memoryBonds : []
      const axisTilt = scene.axisTilt || { tx: 0.28, tz: 0.14 }
      const allTargets = scene.allTargets

      const psfBlue = makePsfSprite(32, [[0, '#ffffff'], [0.18, 'rgba(182, 222, 255, 0.78)'], [0.46, 'rgba(86, 152, 232, 0.22)'], [1, 'rgba(40, 88, 178, 0)']])
      const psfCyan = makePsfSprite(32, [[0, '#ffffff'], [0.18, 'rgba(184, 246, 252, 0.76)'], [0.46, 'rgba(66, 192, 212, 0.22)'], [1, 'rgba(30, 118, 148, 0)']])
      const psfIvory = makePsfSprite(32, [[0, '#fffdf8'], [0.2, 'rgba(255, 240, 212, 0.72)'], [0.48, 'rgba(214, 172, 118, 0.20)'], [1, 'rgba(148, 96, 46, 0)']])
      const psfGold = makePsfSprite(32, [[0, '#fffdf5'], [0.18, 'rgba(255, 224, 142, 0.85)'], [0.45, 'rgba(232, 158, 62, 0.28)'], [1, 'rgba(162, 84, 18, 0)']])
      const psfList = [psfBlue, psfCyan, psfIvory, psfGold]

      const jetFilaments = []
      for (let jd = -1; jd <= 1; jd += 2) {
        for (let ji = 0; ji < 6; ji++) {
          jetFilaments.push({
            dir: jd,
            u: (ji % 2 === 0 ? 1 : -1) * (0.28 + 0.72 * ((ji + 0.5) / 6)),
            phi: (ji * 2.3999632 + (jd > 0 ? 0.2 : 1.9)) % (Math.PI * 2),
            isCore: ji % 2 === 0,
          })
        }
      }
      const dipoleArches = []
      for (let ai = 0; ai < 10; ai++) {
        dipoleArches.push({
          phi: (ai * Math.PI * 2) / 10 + (ai % 2 === 0 ? 0.12 : -0.10),
          shellL: 2.25 + (ai % 4) * 0.65,
          twistSign: ai % 2 === 0 ? 1 : -1,
        })
      }
      const jetParticles = []
      for (let pd = -1; pd <= 1; pd += 2) {
        for (let pi = 0; pi < 24; pi++) {
          jetParticles.push({
            dir: pd,
            u: (pi % 2 === 0 ? 1 : -1) * (0.16 + 0.84 * (((pi * 7 + 3) % 24) / 23)),
            phi: ((pi * 137.508 + (pd > 0 ? 17 : 193)) % 360) * (Math.PI / 180),
            s: (pi / 24 + (pd > 0 ? 0.09 : 0.47)) % 1.0,
            spd: 0.30 + (pi % 6) * 0.07,
            size: 0.85 + (pi % 4) * 0.28,
            gyroPhase: pi * 1.13,
            warmGold: pi % 3 !== 0,
          })
        }
      }
      const archParticles = []
      for (let api = 0; api < 28; api++) {
        const arch = dipoleArches[api % dipoleArches.length]
        archParticles.push({
          arch,
          dir: api % 2 === 0 ? 1 : -1,
          s: (api / 28 + (api % 3) * 0.11) % 1.0,
          spd: 0.22 + (api % 5) * 0.05,
          size: 0.78 + (api % 3) * 0.26,
          warmGold: api % 4 !== 0,
        })
      }

      const reducedMotion = Boolean(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      const pointer = { active: false, x: 0, y: 0 }
      const drag = { active: false, lastX: 0, lastY: 0, moved: 0, yaw: 0, pitch: 0, velYaw: 0, velPitch: 0 }
      let autoYaw = 0.25
      let rotSpeedScale = 1
      let lockedTarget = null
      let pinnedTarget = null
      let collapsePulse = 0
      let externalExcited = false
      let excCur = 0
      let excVel = 0
      let diskPhase = 0
      let rafId = null
      let resizeObs = null
      let cssW = 640
      const cssH = 332
      let dpr = 1
      let disposed = false
      let lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now()
      let simTime = 0
      let lastHudText = defaultHudText
      const bgCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null

      const canAnimate = () => !disposed && (typeof document === 'undefined' || !document.hidden) && (!isTabActiveFn || isTabActiveFn())
      const raf = (fn) => {
        if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(fn)
        const t = setTimeout(() => fn(Date.now()), 16)
        t.unref?.()
        return t
      }
      const cancelRaf = (id) => {
        if (id === null) return
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id)
        else clearTimeout(id)
      }

      const resetAmbientOffsets = () => {
        for (let i = 0; i < shellParticles.length; i++) {
          shellParticles[i].ox = 0; shellParticles[i].oy = 0; shellParticles[i].vx = 0; shellParticles[i].vy = 0
        }
        for (let j = 0; j < coreParticles.length; j++) {
          coreParticles[j].ox = 0; coreParticles[j].oy = 0; coreParticles[j].vx = 0; coreParticles[j].vy = 0
        }
      }

      const bakeBackdrop = () => {
        if (!bgCanvas) return
        bgCanvas.width = Math.max(1, Math.round(cssW * dpr))
        bgCanvas.height = Math.max(1, Math.round(cssH * dpr))
        const g = bgCanvas.getContext && bgCanvas.getContext('2d')
        if (!g) return
        g.setTransform?.(dpr, 0, 0, dpr, 0, 0)
        const cx = cssW * 0.5
        const cy = cssH * 0.46
        const maxR = Math.max(cssW, cssH) * 0.72
        const voidGrad = g.createRadialGradient(cx, cy, 12, cx, cy, maxR)
        voidGrad.addColorStop(0, '#070e1d')
        voidGrad.addColorStop(0.55, '#03060d')
        voidGrad.addColorStop(1, '#010308')
        g.fillStyle = voidGrad
        g.fillRect(0, 0, cssW, cssH)

        g.save?.()
        g.translate?.(cx, cy)
        g.rotate?.(-0.38)
        g.scale?.(1.9, 0.56)
        const bandGrad = g.createRadialGradient(0, 0, 8, 0, 0, maxR * 0.48)
        bandGrad.addColorStop(0, 'rgba(64, 92, 148, 0.14)')
        bandGrad.addColorStop(0.55, 'rgba(42, 62, 108, 0.08)')
        bandGrad.addColorStop(1, 'rgba(2, 4, 10, 0)')
        g.fillStyle = bandGrad
        g.beginPath(); g.arc(0, 0, maxR * 0.48, 0, Math.PI * 2); g.fill()

        const hazeGrad = g.createRadialGradient(-20, 8, 2, -20, 8, maxR * 0.25)
        hazeGrad.addColorStop(0, 'rgba(176, 122, 64, 0.08)')
        hazeGrad.addColorStop(1, 'rgba(176, 122, 64, 0)')
        g.fillStyle = hazeGrad
        g.beginPath(); g.arc(-20, 8, maxR * 0.25, 0, Math.PI * 2); g.fill()

        g.scale?.(1, 0.34)
        const riftGrad = g.createRadialGradient(14, -6, 4, 14, -6, maxR * 0.38)
        riftGrad.addColorStop(0, 'rgba(2, 4, 10, 0.32)')
        riftGrad.addColorStop(1, 'rgba(2, 4, 10, 0)')
        g.fillStyle = riftGrad
        g.beginPath(); g.arc(14, -6, maxR * 0.38, 0, Math.PI * 2); g.fill()
        g.restore?.()

        for (let i = 0; i < bgStars.length; i++) {
          const s = bgStars[i]
          g.globalAlpha = s.alpha
          g.fillStyle = s.color
          g.fillRect(s.u * cssW, s.v * cssH, s.size, s.size)
        }

        const scale = Math.min(1.12, Math.max(0.76, Math.min(cssW / 440, (cssH - 36) / 270)))
        const rDial = 126 * scale
        g.globalAlpha = 1
        g.strokeStyle = 'rgba(130, 158, 196, 0.11)'
        g.lineWidth = 0.55
        g.beginPath(); g.arc(cx, cy, rDial, 0, Math.PI * 2); g.stroke()
        for (let tk = 0; tk < 72; tk++) {
          const tAng = (Math.PI * 2 * tk) / 72 - Math.PI / 2
          const isCard = tk % 18 === 0
          const isMaj = tk % 6 === 0
          const tIn = rDial - (isCard ? 5 : (isMaj ? 3 : 1.5))
          g.strokeStyle = isCard ? 'rgba(232, 184, 109, 0.38)' : (isMaj ? 'rgba(143, 165, 196, 0.22)' : 'rgba(143, 165, 196, 0.09)')
          g.lineWidth = isCard ? 0.85 : 0.5
          g.beginPath()
          g.moveTo(cx + Math.cos(tAng) * tIn, cy + Math.sin(tAng) * tIn)
          g.lineTo(cx + Math.cos(tAng) * (rDial + (isCard ? 3 : 1)), cy + Math.sin(tAng) * (rDial + (isCard ? 3 : 1)))
          g.stroke()
        }
      }

      const applyAmbientPerturb = (hx, hy, obj, radius, strength, cx, cy) => {
        if (pointer.active && !drag.active && !lockedTarget) {
          const dx = (hx + obj.ox) - pointer.x
          const dy = (hy + obj.oy) - pointer.y
          const distSq = dx * dx + dy * dy
          if (distSq > 0.25 && distSq < radius * radius) {
            const dist = Math.sqrt(distSq)
            const falloff = 1 - dist / radius
            const push = falloff * falloff * strength
            const nx = dx / dist, ny = dy / dist
            obj.vx += (nx - ny * 0.3) * push
            obj.vy += (ny + nx * 0.3) * push
          }
        }
        if (collapsePulse > 0.02) {
          const dxC = cx - (hx + obj.ox)
          const dyC = cy - (hy + obj.oy)
          const lenC = Math.sqrt(dxC * dxC + dyC * dyC) || 1
          const inward = (collapsePulse > 0.65 ? -1 : 1) * collapsePulse * 1.4
          obj.vx += (dxC / lenC) * inward * 0.35
          obj.vy += (dyC / lenC) * inward * 0.35
        }
        obj.vx = (obj.vx - obj.ox * 0.068) * 0.85
        obj.vy = (obj.vy - obj.oy * 0.068) * 0.85
        obj.ox += obj.vx
        obj.oy += obj.vy
      }

      const drawDiffractionCross = (x, y, arm, color, alpha, width) => {
        ctx.save?.()
        ctx.strokeStyle = color
        ctx.lineWidth = width
        ctx.globalAlpha = alpha
        ctx.beginPath()
        ctx.moveTo(x - arm, y); ctx.lineTo(x + arm, y)
        ctx.moveTo(x, y - arm); ctx.lineTo(x, y + arm)
        ctx.stroke()
        ctx.restore?.()
      }

      const truncateToWidth = (text, maxW) => {
        let s = String(text || '')
        if (!ctx.measureText || ctx.measureText(s).width <= maxW) return s
        while (s.length > 2 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1)
        return s + '…'
      }

      const drawArmillaryHalf = (ring, projectedRing, wantFront) => {
        ctx.save?.()
        ctx.strokeStyle = ring.color
        ctx.lineWidth = 0.65
        ctx.globalAlpha = wantFront ? ring.frontAlpha : ring.backAlpha
        if (ring.dashed) ctx.setLineDash?.([4, 6])
        let drawing = false
        ctx.beginPath()
        for (let i = 0; i <= projectedRing.length; i++) {
          const pt = projectedRing[i % projectedRing.length]
          if (wantFront ? pt.z >= 0 : pt.z < 0) {
            if (!drawing) { ctx.moveTo(pt.sx, pt.sy); drawing = true }
            else ctx.lineTo(pt.sx, pt.sy)
          } else {
            drawing = false
          }
        }
        ctx.stroke()
        ctx.restore?.()
      }

      const drawCallout = (target) => {
        const isMem = target.kind === 'memory'
        const isCore = target.kind === 'core'
        const accent = isCore ? '#f5ead6' : (isMem ? '#ffd984' : '#7ae8f0')
        const glow = isCore ? 'rgba(244, 232, 206, 0.88)' : (isMem ? 'rgba(255, 217, 132, 0.85)' : 'rgba(122, 232, 240, 0.85)')
        const tx = target.screenX, ty = target.screenY

        ctx.save?.()
        ctx.strokeStyle = glow
        ctx.lineWidth = 1.1
        ctx.beginPath(); ctx.arc(tx, ty, isCore ? 21 : 12, 0, Math.PI * 2); ctx.stroke()
        ctx.setLineDash?.([3, 4])
        ctx.lineWidth = 0.85
        ctx.globalAlpha = 0.78
        ctx.beginPath(); ctx.arc(tx, ty, isCore ? 27 : 18, 0, Math.PI * 2); ctx.stroke()
        ctx.restore?.()

        const prefix = isCore ? '● ' : (isMem ? (target.hiddenByDefault ? '✦ 潜忆星座：' : '✦ 唤醒记忆：') : '◈ ')
        const line1Raw = prefix + target.label + (pinnedTarget === target ? (isCore ? ' [激发中]' : ' [已固定]') : '')
        const line2Raw = isMem ? (target.detail || '潜存于 384D 语义星空中的长期记忆') : target.detail
        const maxInnerW = Math.min(242, Math.max(140, cssW - 44))
        ctx.save?.()
        ctx.font = '600 12px "PingFang SC","Microsoft YaHei",system-ui,sans-serif'
        const line1 = truncateToWidth(line1Raw, maxInnerW)
        const w1 = ctx.measureText ? ctx.measureText(line1).width : line1.length * 10
        ctx.font = '400 11px "PingFang SC","Microsoft YaHei",system-ui,sans-serif'
        const line2 = truncateToWidth(line2Raw, maxInnerW)
        const w2 = ctx.measureText ? ctx.measureText(line2).width : line2.length * 9
        const boxW = Math.ceil(Math.max(w1, w2) + 22)
        const boxH = 44
        const placeRight = tx < cssW * 0.56
        const gap = isCore ? 32 : 26
        let boxX = placeRight ? tx + gap : tx - gap - boxW
        if (boxX + boxW > cssW - 10) boxX = tx - gap - boxW
        if (boxX < 10) boxX = 10
        if (boxX + boxW > cssW - 10) boxX = Math.max(10, cssW - 10 - boxW)
        let boxY = ty - boxH * 0.5
        if (boxY < 10) boxY = 10
        if (boxY + boxH > cssH - 42) boxY = Math.max(10, cssH - 42 - boxH)

        const edgeX = boxX + boxW * 0.5 > tx ? boxX : boxX + boxW
        const edgeY = boxY + boxH * 0.5
        ctx.strokeStyle = glow
        ctx.globalAlpha = 0.72
        ctx.lineWidth = 0.85
        ctx.beginPath()
        ctx.moveTo(tx + (edgeX > tx ? (isCore ? 17 : 12) : -(isCore ? 17 : 12)), ty)
        ctx.lineTo(edgeX, edgeY)
        ctx.stroke()

        ctx.globalAlpha = 1
        const rr = 8
        ctx.beginPath()
        ctx.moveTo(boxX + rr, boxY)
        ctx.lineTo(boxX + boxW - rr, boxY)
        ctx.quadraticCurveTo?.(boxX + boxW, boxY, boxX + boxW, boxY + rr)
        ctx.lineTo(boxX + boxW, boxY + boxH - rr)
        ctx.quadraticCurveTo?.(boxX + boxW, boxY + boxH, boxX + boxW - rr, boxY + boxH)
        ctx.lineTo(boxX + rr, boxY + boxH)
        ctx.quadraticCurveTo?.(boxX, boxY + boxH, boxX, boxY + boxH - rr)
        ctx.lineTo(boxX, boxY + rr)
        ctx.quadraticCurveTo?.(boxX, boxY, boxX + rr, boxY)
        ctx.closePath?.()
        ctx.fillStyle = 'rgba(4, 8, 18, 0.90)'; ctx.fill()
        ctx.strokeStyle = isCore ? 'rgba(255, 207, 112, 0.58)' : (isMem ? 'rgba(255, 217, 132, 0.54)' : 'rgba(122, 232, 240, 0.52)')
        ctx.lineWidth = 0.95; ctx.stroke()
        ctx.fillStyle = accent
        ctx.font = '600 12px "PingFang SC","Microsoft YaHei",system-ui,sans-serif'
        ctx.fillText?.(line1, boxX + 11, boxY + 18)
        ctx.fillStyle = '#c8d7eb'
        ctx.font = '400 11px "PingFang SC","Microsoft YaHei",system-ui,sans-serif'
        ctx.fillText?.(line2, boxX + 11, boxY + 34)
        ctx.restore?.()
      }

      const updateTargetLock = (scale) => {
        let nearAny = drag.active || Boolean(pinnedTarget)
        if (!pointer.active || drag.active) {
          lockedTarget = null
          return nearAny
        }
        let bestFrontOuter = null, bestFrontOuterD = Infinity
        let bestBackOuter = null, bestBackOuterD = Infinity
        const coreDist = Math.hypot(coreTarget.screenX - pointer.x, coreTarget.screenY - pointer.y)
        if (coreDist <= 52) nearAny = true
        let curLockedDist = Infinity
        for (let i = 0; i < allTargets.length; i++) {
          const t = allTargets[i]
          const dSq = (t.screenX - pointer.x) ** 2 + (t.screenY - pointer.y) ** 2
          if (dSq <= 52 * 52) nearAny = true
          const d = Math.sqrt(dSq)
          if (t === lockedTarget) curLockedDist = d
          if (t.kind === 'core') continue
          if (t.screenZ > 15 * scale) {
            if (d < bestFrontOuterD) { bestFrontOuterD = d; bestFrontOuter = t }
          } else if (d < bestBackOuterD) {
            bestBackOuterD = d; bestBackOuter = t
          }
        }
        let closest = null, closestDist = Infinity
        if (bestFrontOuterD <= 20) { closest = bestFrontOuter; closestDist = bestFrontOuterD }
        else if (coreDist <= 26) { closest = coreTarget; closestDist = coreDist }
        else if (bestFrontOuterD <= 30) { closest = bestFrontOuter; closestDist = bestFrontOuterD }
        else if (bestBackOuterD <= 30) { closest = bestBackOuter; closestDist = bestBackOuterD }
        if (lockedTarget && curLockedDist <= 44) {
          if (closest && closest !== lockedTarget && closestDist < 22 && closestDist + 4 < curLockedDist) {
            lockedTarget = closest
          }
        } else {
          lockedTarget = closest
        }
        return nearAny || Boolean(lockedTarget)
      }

      const drawFrame = (dt) => {
        if (disposed) return
        simTime += dt
        if (collapsePulse > 0) collapsePulse = Math.max(0, collapsePulse - dt * 1.0)
        const cx = cssW * 0.5
        const cy = cssH * 0.46
        const scale = Math.min(1.12, Math.max(0.76, Math.min(cssW / 440, (cssH - 36) / 270)))
        const R = 104 * scale
        const fov = 350 * scale
        if (!drag.active) {
          drag.yaw += drag.velYaw
          drag.pitch = Math.max(-1.05, Math.min(1.05, drag.pitch + drag.velPitch))
          drag.velYaw *= 0.92; drag.velPitch *= 0.92
        }
        const parYaw = pointer.active && !drag.active ? ((pointer.x - cx) / Math.max(1, cssW)) * 0.07 : 0
        const parPitch = pointer.active && !drag.active ? ((pointer.y - cy) / Math.max(1, cssH)) * 0.05 : 0
        const yaw = autoYaw + drag.yaw + parYaw
        const pitch = Math.max(-1.05, Math.min(1.05, -0.28 + drag.pitch + parPitch))
        const cosY = Math.cos(yaw), sinY = Math.sin(yaw)
        const cosX = Math.cos(pitch), sinX = Math.sin(pitch)

        for (let i = 0; i < allTargets.length; i++) {
          const tg = allTargets[i]
          if (tg.kind === 'core') {
            tg.screenX = cx; tg.screenY = cy; tg.screenZ = 0; tg.screenP = 1; tg.depth01 = 0.52
          } else {
            const tp = projectStarfieldPoint3D(tg.bx * R, tg.by * R, tg.bz * R, cosY, sinY, cosX, sinX, cx, cy, fov, R)
            tg.screenX = tp.sx; tg.screenY = tp.sy; tg.screenZ = tp.z; tg.screenP = tp.p; tg.depth01 = tp.depth01
          }
        }
        const shouldBrake = updateTargetLock(scale)
        const targetSpeed = shouldBrake ? 0 : 1
        rotSpeedScale += (targetSpeed - rotSpeedScale) * 0.22
        if (Math.abs(rotSpeedScale) < 0.01 && targetSpeed === 0) rotSpeedScale = 0
        if (!reducedMotion) autoYaw += dt * 0.13 * rotSpeedScale
        if (canvas.style) {
          canvas.style.cursor = drag.active ? 'grabbing' : (lockedTarget ? 'pointer' : 'grab')
        }

        if (bgCanvas) ctx.drawImage?.(bgCanvas, 0, 0, cssW, cssH)

        const projectedRings = []
        for (let ri = 0; ri < armillaryRings.length; ri++) {
          const rPts = armillaryRings[ri].pts
          const outPts = []
          for (let rj = 0; rj < rPts.length; rj++) {
            outPts.push(projectStarfieldPoint3D(rPts[rj].x * R, rPts[rj].y * R, rPts[rj].z * R, cosY, sinY, cosX, sinX, cx, cy, fov, R))
          }
          projectedRings.push(outPts)
          drawArmillaryHalf(armillaryRings[ri], outPts, false)
        }

        const cosTxMag = Math.cos(axisTilt.tx), sinTxMag = Math.sin(axisTilt.tx)
        const cosTzMag = Math.cos(axisTilt.tz), sinTzMag = Math.sin(axisTilt.tz)
        const rotateMag = (lx, ly, lz) => {
          const y1 = ly * cosTxMag - lz * sinTxMag
          const z1 = ly * sinTxMag + lz * cosTxMag
          return { x: lx * cosTzMag - y1 * sinTzMag, y: lx * sinTzMag + y1 * cosTzMag, z: z1 }
        }
        const evalJetPt = (dir, u, phi, s, excVal, tSec, rHUnit, gyroPhase, gyroAmp) => {
          const eClamp = Math.min(1.2, excVal)
          const uAbs = Math.abs(u)
          const axial = dir * rHUnit * (0.94 + s * (1.80 + 4.85 * eClamp) * (1 - 0.16 * u * u))
          const throat = 0.28 - 0.09 * Math.sin(Math.min(1, s * 4.0) * Math.PI * 0.5)
          const flare = (0.82 + 1.55 * eClamp) * Math.pow(s, 1.48)
          const rad = rHUnit * uAbs * (throat + flare)
          const ang = phi + dir * (1.35 * Math.pow(s, 1.15) + 0.26 * Math.sin(4.2 * s - tSec * 2.4 + phi * 2.0))
          const waveX = rHUnit * (0.14 + 0.10 * eClamp) * Math.pow(s, 1.25) * Math.sin(4.8 * s - tSec * 2.6 + u * 3.1)
          const waveZ = rHUnit * (0.12 + 0.09 * eClamp) * Math.pow(s, 1.25) * Math.cos(4.1 * s - tSec * 2.3 - u * 2.7)
          let lx = rad * Math.cos(ang) + waveX
          let lz = rad * Math.sin(ang) + waveZ
          if (gyroAmp > 0) {
            const gAng = gyroPhase + tSec * 5.8 + s * 10.5
            lx += rHUnit * gyroAmp * Math.cos(gAng)
            lz += rHUnit * gyroAmp * Math.sin(gAng)
          }
          const r3 = rotateMag(lx, axial, lz)
          return projectStarfieldPoint3D(r3.x * R, r3.y * R, r3.z * R, cosY, sinY, cosX, sinX, cx, cy, fov, R)
        }
        const evalArchPt = (arch, s, dir, excVal, tSec, rHUnit) => {
          const th0 = 0.22
          const th = dir > 0 ? (th0 + s * (Math.PI - 2 * th0)) : (Math.PI - th0 - s * (Math.PI - 2 * th0))
          const sinT = Math.sin(th)
          const cosT = Math.cos(th)
          const effL = rHUnit * arch.shellL * (0.85 + 0.48 * Math.min(1.2, excVal))
          const rDip = Math.max(rHUnit * 0.96, effL * sinT * sinT)
          const twistPhi = arch.phi + arch.twistSign * 0.34 * sinT + 0.06 * Math.sin(s * 6.28 - tSec * 1.8)
          const lx = rDip * sinT * Math.cos(twistPhi)
          const ly = rDip * cosT
          const lz = rDip * sinT * Math.sin(twistPhi)
          const r3 = rotateMag(lx, ly, lz)
          return projectStarfieldPoint3D(r3.x * R, r3.y * R, r3.z * R, cosY, sinY, cosX, sinX, cx, cy, fov, R)
        }

        const isCoreActive = externalExcited || pinnedTarget === coreTarget
        const excTarget = isCoreActive ? 1.0 : 0.0
        if (reducedMotion) {
          excCur = excTarget
          excVel = 0
        } else {
          const stepN = Math.max(0.5, Math.min(3.5, dt / 0.016))
          excVel = (excVel + (excTarget - excCur) * 0.14 * stepN) * Math.pow(0.76, stepN)
          excCur = Math.max(0, Math.min(1.18, excCur + excVel))
        }
        const exc = Math.min(1.25, excCur + collapsePulse * 0.45)
        if (!reducedMotion) diskPhase += dt * (1 + 1.25 * exc)
        const coronaVis = 0.04 + 0.96 * Math.min(1.15, exc)
        const bhRad = 15.5 * scale * (1 - 0.05 * Math.min(1, exc))
        const rHUnit = bhRad / Math.max(1, R)
        const breath = reducedMotion ? 0.5 : (0.5 + 0.5 * Math.sin(simTime * 1.6))

        if (collapsePulse > 0.01) {
          const wR = (22 + (1 - collapsePulse) * 165) * scale
          ctx.save?.()
          ctx.strokeStyle = 'rgba(130, 224, 240, ' + (collapsePulse * 0.62).toFixed(3) + ')'
          ctx.lineWidth = 1.2 + collapsePulse * 1.1
          ctx.beginPath(); ctx.arc(cx, cy, wR, 0, Math.PI * 2); ctx.stroke()
          ctx.strokeStyle = 'rgba(255, 214, 132, ' + (collapsePulse * 0.45).toFixed(3) + ')'
          ctx.lineWidth = 0.85
          ctx.beginPath(); ctx.arc(cx, cy, Math.max(8, wR * 0.66), 0, Math.PI * 2); ctx.stroke()
          ctx.restore?.()
        }

        const backList = []
        const frontList = []
        const frontResonant = []
        const doPerturb = !reducedMotion || pointer.active || collapsePulse > 0
        for (let i = 0; i < shellParticles.length; i++) {
          const sp = shellParticles[i]
          const sProj = projectStarfieldPoint3D(sp.bx * R, sp.by * R, sp.bz * R, cosY, sinY, cosX, sinX, cx, cy, fov, R)
          if (doPerturb) applyAmbientPerturb(sProj.sx, sProj.sy, sp, 74, 2.0 * (0.3 + 0.7 * sProj.depth01), cx, cy)
          const ssx = sProj.sx + sp.ox, ssy = sProj.sy + sp.oy
          const alphaS = Math.min(0.92, sp.alpha * (0.16 + 0.84 * sProj.depth01))
          if (sProj.z >= 0) {
            if (sp.resonant && sProj.depth01 > 0.56 && frontResonant.length < 44) frontResonant.push({ x: ssx, y: ssy })
            frontList.push({ sx: ssx, sy: ssy, mag: sp.mag, size: sp.size * sProj.p, alpha: alphaS, color: sp.color, spriteIdx: sp.spriteIdx, phase: sp.phase, kind: 'shell' })
          } else {
            backList.push({ sx: ssx, sy: ssy, mag: sp.mag, size: sp.size * sProj.p, alpha: alphaS, color: sp.color, spriteIdx: sp.spriteIdx, phase: sp.phase, kind: 'shell' })
          }
        }
        for (let j = 0; j < coreParticles.length; j++) {
          const cp = coreParticles[j]
          const angNow = cp.ang0 + diskPhase * cp.omega * 0.55
          const rOrbit = Math.max(rHUnit * 1.42, cp.cR) * (1 - 0.05 * Math.min(1, exc))
          const lx = Math.cos(angNow) * rOrbit
          const ly = cp.cy0
          const lz = Math.sin(angNow) * rOrbit
          const rot = rotateMag(lx, ly, lz)
          const cProj = projectStarfieldPoint3D(rot.x * R, rot.y * R, rot.z * R, cosY, sinY, cosX, sinX, cx, cy, fov, R)
          if (doPerturb) applyAmbientPerturb(cProj.sx, cProj.sy, cp, 56, 0.9 * (0.3 + 0.7 * cProj.depth01), cx, cy)
          const dopplerBeam = Math.max(0.42, Math.min(1.55, (0.95 + 0.25 * Math.min(1, exc)) - 0.42 * ((cProj.sx - cx) / Math.max(12, R * 0.35))))
          const cItem = { sx: cProj.sx + cp.ox, sy: cProj.sy + cp.oy, mag: cp.mag * dopplerBeam, size: cp.size * cProj.p, alpha: Math.min(0.95, cp.alpha * dopplerBeam * (0.35 + 0.65 * cProj.depth01)), color: cp.color, spriteIdx: cp.spriteIdx, phase: cp.phase, kind: 'core' }
          if (cProj.z >= 0) frontList.push(cItem)
          else backList.push(cItem)
        }
        for (let ei = 0; ei < echoParticles.length; ei++) {
          const ep = echoParticles[ei]
          const eProj = projectStarfieldPoint3D(ep.bx * R, ep.by * R, ep.bz * R, cosY, sinY, cosX, sinX, cx, cy, fov, R)
          const eItem = { sx: eProj.sx, sy: eProj.sy, mag: ep.highTension ? 0.56 : 0.30, size: (ep.highTension ? 1.45 : 1.05) * eProj.p, alpha: (ep.highTension ? 0.55 : 0.28) * (0.3 + 0.7 * eProj.depth01), color: ep.highTension ? '#ffcf80' : '#b8d4e8', spriteIdx: ep.highTension ? 3 : 2, phase: ep.phase, kind: 'echo' }
          if (eProj.z >= 0) frontList.push(eItem)
          else backList.push(eItem)
        }

        const farCoronaSegs = []
        const nearCoronaSegs = []
        const SEG_N = 12
        if (exc > 0.02) {
          for (let jfi = 0; jfi < jetFilaments.length; jfi++) {
            const ln = jetFilaments[jfi]
            let prev = evalJetPt(ln.dir, ln.u, ln.phi, 0, exc, simTime, rHUnit, 0, 0)
            for (let k = 1; k <= SEG_N; k++) {
              const s1 = k / SEG_N
              const sMid = (k - 0.5) / SEG_N
              const cur = evalJetPt(ln.dir, ln.u, ln.phi, s1, exc, simTime, rHUnit, 0, 0)
              const mz = 0.5 * (prev.z + cur.z)
              const alpha = (0.02 + 0.28 * Math.min(1.15, exc)) * Math.pow(1 - 0.76 * sMid, 1.1) * (0.55 + 0.45 * Math.abs(ln.u))
              const seg = {
                x0: prev.sx, y0: prev.sy, x1: cur.sx, y1: cur.sy,
                alpha,
                width: ln.isCore ? (0.95 - 0.45 * sMid) : (0.72 - 0.35 * sMid),
                rgb: ln.isCore ? '248, 240, 222' : (k % 2 === 0 ? '122, 232, 240' : '212, 175, 106'),
              }
              if (mz < 0) farCoronaSegs.push(seg)
              else nearCoronaSegs.push(seg)
              prev = cur
            }
          }
        }
        if (exc > 0.04) {
          const ARCH_N = 16
          for (let dai = 0; dai < dipoleArches.length; dai++) {
            const arch = dipoleArches[dai]
            let prev = evalArchPt(arch, 0, 1, exc, simTime, rHUnit)
            for (let k = 1; k <= ARCH_N; k++) {
              const s1 = k / ARCH_N
              const cur = evalArchPt(arch, s1, 1, exc, simTime, rHUnit)
              const mz = 0.5 * (prev.z + cur.z)
              const alpha = (0.02 + 0.16 * Math.min(1.1, exc)) * (0.35 + 0.65 * Math.sin(s1 * Math.PI))
              const seg = {
                x0: prev.sx, y0: prev.sy, x1: cur.sx, y1: cur.sy,
                alpha,
                width: 0.68,
                rgb: dai % 2 === 0 ? '122, 232, 240' : '212, 175, 106',
              }
              if (mz < 0) farCoronaSegs.push(seg)
              else nearCoronaSegs.push(seg)
              prev = cur
            }
          }
        }

        const farCoronaPts = []
        const nearCoronaPts = []
        const pRate = 0.55 + 2.25 * Math.min(1.15, exc)
        if (exc > 0.02) {
          for (let jpi = 0; jpi < jetParticles.length; jpi++) {
            const jp = jetParticles[jpi]
            if (!reducedMotion) {
              jp.s += jp.spd * pRate * dt
              if (jp.s >= 1.0) jp.s -= 1.0
            }
            const ptCur = evalJetPt(jp.dir, jp.u, jp.phi, jp.s, exc, simTime, rHUnit, jp.gyroPhase, 0.045)
            const trail = 0.055 + 0.045 * Math.min(1, exc)
            const ptMid = evalJetPt(jp.dir, jp.u, jp.phi, Math.max(0, jp.s - trail * 0.5), exc, simTime, rHUnit, jp.gyroPhase, 0.032)
            const ptTail = evalJetPt(jp.dir, jp.u, jp.phi, Math.max(0, jp.s - trail), exc, simTime, rHUnit, jp.gyroPhase, 0.022)
            const alpha = coronaVis * (0.34 + 0.60 * Math.min(1.1, exc)) * Math.min(1, jp.s / 0.07) * Math.pow(Math.max(0, 1 - jp.s), 1.15)
            const pItem = { ptCur, ptMid, ptTail, alpha, size: jp.size * ptCur.p * (1 + 0.22 * Math.min(1, exc)), warmGold: jp.warmGold, cyanAccent: !jp.warmGold && exc > 0.35 }
            if (ptCur.z < 0) farCoronaPts.push(pItem)
            else nearCoronaPts.push(pItem)
          }
        }
        if (exc > 0.04) {
          for (let api = 0; api < archParticles.length; api++) {
            const ap = archParticles[api]
            if (!reducedMotion) {
              ap.s += ap.spd * (0.65 + 1.45 * Math.min(1, exc)) * dt
              if (ap.s >= 1.0) ap.s -= 1.0
            }
            const ptCur = evalArchPt(ap.arch, ap.s, ap.dir, exc, simTime, rHUnit)
            const ptMid = evalArchPt(ap.arch, Math.max(0, ap.s - 0.028), ap.dir, exc, simTime, rHUnit)
            const ptTail = evalArchPt(ap.arch, Math.max(0, ap.s - 0.056), ap.dir, exc, simTime, rHUnit)
            const alpha = coronaVis * (0.28 + 0.48 * Math.min(1, exc)) * (0.25 + 0.75 * Math.sin(ap.s * Math.PI))
            const pItem = { ptCur, ptMid, ptTail, alpha, size: ap.size * ptCur.p, warmGold: ap.warmGold, cyanAccent: !ap.warmGold }
            if (ptCur.z < 0) farCoronaPts.push(pItem)
            else nearCoronaPts.push(pItem)
          }
        }

        const drawCoronaSegs = (segs) => {
          ctx.save?.()
          ctx.lineCap = 'round'
          for (let si = 0; si < segs.length; si++) {
            const s = segs[si]
            if (s.alpha <= 0.004) continue
            ctx.strokeStyle = 'rgba(' + s.rgb + ', ' + Math.min(0.85, s.alpha).toFixed(3) + ')'
            ctx.lineWidth = Math.max(0.35, s.width)
            ctx.beginPath()
            ctx.moveTo(s.x0, s.y0)
            ctx.lineTo(s.x1, s.y1)
            ctx.stroke()
          }
          ctx.restore?.()
        }

        const drawCoronaParticles = (list) => {
          for (let li = 0; li < list.length; li++) {
            const item = list[li]
            if (item.alpha <= 0.01) continue
            const rgb = item.cyanAccent ? '92, 225, 230' : (item.warmGold ? '224, 184, 112' : '244, 236, 220')
            ctx.strokeStyle = 'rgba(' + rgb + ', ' + Math.min(0.75, item.alpha * 0.68).toFixed(3) + ')'
            ctx.lineWidth = Math.max(0.65, item.size * 0.85)
            ctx.beginPath()
            ctx.moveTo(item.ptTail.sx, item.ptTail.sy)
            ctx.lineTo(item.ptMid.sx, item.ptMid.sy)
            ctx.lineTo(item.ptCur.sx, item.ptCur.sy)
            ctx.stroke()
            ctx.fillStyle = 'rgba(' + rgb + ', ' + Math.min(0.95, item.alpha).toFixed(3) + ')'
            ctx.beginPath()
            ctx.arc(item.ptCur.sx, item.ptCur.sy, item.size, 0, Math.PI * 2)
            ctx.fill()
          }
        }

        const renderStarBatch = (list) => {
          for (let k = 0; k < list.length; k++) {
            const item = list[k]
            const twk = reducedMotion ? 1 : (0.86 + 0.14 * Math.sin(simTime * 1.8 + item.phase))
            ctx.globalAlpha = Math.max(0.08, Math.min(0.95, item.alpha * twk))
            const sprite = item.mag >= 0.52 ? psfList[item.spriteIdx] : null
            if (sprite && ctx.drawImage) {
              const ds = Math.max(5.5, (4.8 + item.mag * 5.8) * (item.size / 1.4))
              ctx.drawImage(sprite, item.sx - ds * 0.5, item.sy - ds * 0.5, ds, ds)
            } else {
              const ps = item.size < 1.15 ? 1.1 : 1.35
              ctx.fillStyle = item.color
              ctx.fillRect(item.sx - ps * 0.5, item.sy - ps * 0.5, ps, ps)
            }
          }
          ctx.globalAlpha = 1
        }

        const activeTarget = pinnedTarget || lockedTarget
        const focusMemIdx = activeTarget && activeTarget.kind === 'memory' ? memoryStars.indexOf(activeTarget) : -1
        const linkedMemIdx = new Set()
        if (memoryBonds.length > 0 && memoryStars.length > 1) {
          for (let bi = 0; bi < memoryBonds.length; bi++) {
            const b = memoryBonds[bi]
            if (b.i === focusMemIdx) linkedMemIdx.add(b.j)
            if (b.j === focusMemIdx) linkedMemIdx.add(b.i)
          }
        }

        const drawMemoryBondsHalf = (wantFront) => {
          if (memoryBonds.length === 0 || memoryStars.length <= 1) return
          for (let bi = 0; bi < memoryBonds.length; bi++) {
            const b = memoryBonds[bi]
            const ma = memoryStars[b.i]
            const mb = memoryStars[b.j]
            if (!ma || !mb) continue
            const avgZ = 0.5 * (ma.screenZ + mb.screenZ)
            if (wantFront ? avgZ < 0 : avgZ >= 0) continue
            const isHot = b.i === focusMemIdx || b.j === focusMemIdx || ma.lit || mb.lit
            ctx.save?.()
            ctx.strokeStyle = isHot ? 'rgba(255, 217, 132, 0.58)' : 'rgba(138, 178, 224, 0.08)'
            ctx.lineWidth = isHot ? (0.85 + b.strength * 0.75) : 0.45
            ctx.globalAlpha = isHot ? (0.42 + 0.46 * Math.min(ma.depth01, mb.depth01)) : (0.16 * Math.min(ma.depth01, mb.depth01))
            ctx.beginPath()
            ctx.moveTo(ma.screenX, ma.screenY)
            ctx.lineTo(mb.screenX, mb.screenY)
            ctx.stroke()
            ctx.restore?.()
          }
        }

        const outerAll = beacons.concat(memoryStars).sort((a, b) => a.screenZ - b.screenZ)
        const farOuter = []
        const nearOuter = []
        for (let oi = 0; oi < outerAll.length; oi++) {
          if (outerAll[oi].screenZ < 0) farOuter.push(outerAll[oi])
          else nearOuter.push(outerAll[oi])
        }
        const drawOuterHalf = (list) => {
          for (let st = 0; st < list.length; st++) {
            const obj = list[st]
            const dAlpha = 0.42 + 0.58 * obj.depth01
            const pulse = reducedMotion ? 1 : (0.9 + 0.1 * Math.sin(simTime * 2.1 + obj.phase))
            if (obj.kind === 'trait') {
              const sSize = (22 + 6 * obj.depth01) * obj.screenP * pulse
              const spImg = st % 2 === 0 ? psfCyan : psfBlue
              ctx.save?.(); ctx.globalAlpha = dAlpha
              if (spImg && ctx.drawImage) ctx.drawImage(spImg, obj.screenX - sSize * 0.5, obj.screenY - sSize * 0.5, sSize, sSize)
              ctx.restore?.()
              drawDiffractionCross(obj.screenX, obj.screenY, (8 + 3 * obj.depth01) * obj.screenP, '#d4f4ff', dAlpha * 0.72, 0.8)
              ctx.fillStyle = '#ffffff'; ctx.globalAlpha = Math.min(1, dAlpha + 0.1)
              ctx.beginPath(); ctx.arc(obj.screenX, obj.screenY, Math.max(1.8, 2.2 * obj.screenP), 0, Math.PI * 2); ctx.fill()
              ctx.globalAlpha = 1
            } else {
              const mIdx = memoryStars.indexOf(obj)
              const revealed = obj.lit || obj === activeTarget || linkedMemIdx.has(mIdx)
              if (revealed) {
                const mSize = (28 + 6 * obj.depth01) * obj.screenP * pulse
                ctx.save?.(); ctx.globalAlpha = dAlpha
                if (psfGold && ctx.drawImage) ctx.drawImage(psfGold, obj.screenX - mSize * 0.5, obj.screenY - mSize * 0.5, mSize, mSize)
                ctx.restore?.()
                drawDiffractionCross(obj.screenX, obj.screenY, (12 + 4 * obj.depth01) * obj.screenP, '#ffe4a3', dAlpha * 0.85, 0.9)
                ctx.fillStyle = '#fffdf5'; ctx.globalAlpha = Math.min(1, dAlpha + 0.1)
                ctx.beginPath(); ctx.arc(obj.screenX, obj.screenY, Math.max(2.1, 2.6 * obj.screenP), 0, Math.PI * 2); ctx.fill()
                ctx.globalAlpha = 1
              } else {
                const hSize = (11 + 3 * obj.depth01) * obj.screenP
                ctx.save?.(); ctx.globalAlpha = dAlpha * 0.58
                if (psfIvory && ctx.drawImage) ctx.drawImage(psfIvory, obj.screenX - hSize * 0.5, obj.screenY - hSize * 0.5, hSize, hSize)
                ctx.restore?.()
                ctx.fillStyle = obj.pinned ? '#f7dfa8' : '#dde8f8'
                ctx.globalAlpha = dAlpha * (obj.pinned ? 0.82 : 0.62)
                ctx.beginPath(); ctx.arc(obj.screenX, obj.screenY, Math.max(1.3, 1.75 * obj.screenP), 0, Math.PI * 2); ctx.fill()
                ctx.globalAlpha = 1
              }
            }
          }
        }

        // ── Pass 1: Far Hemisphere (z < 0, occluded cleanly behind black hole) ──
        renderStarBatch(backList)
        drawCoronaSegs(farCoronaSegs)
        drawCoronaParticles(farCoronaPts)
        drawMemoryBondsHalf(false)
        drawOuterHalf(farOuter)

        // ── Pass 2: Central Black Hole Event Horizon & Relativistic Photon Ring ──
        if (exc > 0.02) {
          for (let pd = -1; pd <= 1; pd += 2) {
            const pMid = evalJetPt(pd, 0, 0, 0.22, exc, simTime, rHUnit, 0, 0)
            const cuspR = bhRad * (1.15 + 1.45 * Math.min(1.15, exc))
            const cusp = ctx.createRadialGradient(pMid.sx, pMid.sy, 0, pMid.sx, pMid.sy, cuspR)
            cusp.addColorStop(0, 'rgba(248, 240, 222, ' + (0.02 + 0.18 * Math.min(1.1, exc)).toFixed(3) + ')')
            cusp.addColorStop(0.45, 'rgba(212, 175, 106, ' + (0.01 + 0.10 * Math.min(1.1, exc)).toFixed(3) + ')')
            cusp.addColorStop(1, 'rgba(4, 6, 10, 0)')
            ctx.fillStyle = cusp
            ctx.beginPath(); ctx.arc(pMid.sx, pMid.sy, cuspR, 0, Math.PI * 2); ctx.fill()
          }
        }
        const haloRad = bhRad * (1.95 + 1.30 * Math.min(1.2, exc))
        const halo = ctx.createRadialGradient(cx, cy, bhRad * 0.82, cx, cy, haloRad)
        halo.addColorStop(0, 'rgba(248, 240, 222, ' + (0.24 + 0.42 * Math.min(1.15, exc) + 0.05 * breath).toFixed(3) + ')')
        halo.addColorStop(0.42, 'rgba(212, 175, 106, ' + (0.11 + 0.24 * Math.min(1.15, exc)).toFixed(3) + ')')
        halo.addColorStop(1, 'rgba(4, 6, 10, 0)')
        ctx.fillStyle = halo
        ctx.beginPath(); ctx.arc(cx, cy, haloRad, 0, Math.PI * 2); ctx.fill()

        // Pure Black Event Horizon Void Core (strict circular arc -> zero searchlight polygons)
        ctx.fillStyle = '#020306'
        ctx.beginPath(); ctx.arc(cx, cy, bhRad, 0, Math.PI * 2); ctx.fill()

        // Multi-harmonic Perturbed Platinum Photon Ring
        const rimSteps = 72
        const waveAmp = exc * 0.92
        ctx.strokeStyle = 'rgba(244, 236, 220, ' + (0.64 + 0.34 * Math.min(1, exc)).toFixed(3) + ')'
        ctx.lineWidth = 1.25 + 0.90 * Math.min(1.1, exc)
        ctx.beginPath()
        for (let i = 0; i <= rimSteps; i++) {
          const th = (i / rimSteps) * Math.PI * 2
          const perturb = waveAmp * (
            0.046 * Math.sin(3 * th - simTime * 4.4)
            + 0.031 * Math.sin(5 * th + simTime * 6.8)
            + 0.019 * Math.cos(8 * th - simTime * 9.6)
          )
          const rr = bhRad * (1 + perturb)
          const rx = cx + Math.cos(th) * rr
          const ry = cy + Math.sin(th) * rr
          if (i === 0) ctx.moveTo(rx, ry)
          else ctx.lineTo(rx, ry)
        }
        ctx.stroke()

        if (exc > 0.08) {
          ctx.strokeStyle = 'rgba(212, 175, 106, ' + (0.34 * Math.min(1.2, exc)).toFixed(3) + ')'
          ctx.lineWidth = 0.85 + 0.55 * Math.min(1, exc)
          ctx.beginPath()
          for (let i = 0; i <= rimSteps; i++) {
            const th = (i / rimSteps) * Math.PI * 2
            const perturb = waveAmp * (
              0.062 * Math.sin(2 * th + simTime * 3.1)
              + 0.038 * Math.cos(4 * th - simTime * 5.7)
            )
            const rr = bhRad * (1.11 + 0.08 * exc + perturb)
            const rx = cx + Math.cos(th) * rr
            const ry = cy + Math.sin(th) * rr
            if (i === 0) ctx.moveTo(rx, ry)
            else ctx.lineTo(rx, ry)
          }
          ctx.stroke()
        }

        const dopplerOff = simTime * (0.45 + 0.9 * exc)
        ctx.strokeStyle = 'rgba(255, 248, 228, ' + (0.30 + 0.42 * Math.min(1, exc)).toFixed(3) + ')'
        ctx.lineWidth = 1.65 + 0.85 * Math.min(1, exc)
        ctx.beginPath()
        ctx.arc(cx, cy, bhRad + 0.6, dopplerOff + Math.PI * 0.68, dopplerOff + Math.PI * 1.46)
        ctx.stroke()

        // ── Pass 3: Near Hemisphere (z >= 0, sweeps cleanly in front of black hole) ──
        drawCoronaSegs(nearCoronaSegs)
        drawCoronaParticles(nearCoronaPts)
        renderStarBatch(frontList)

        ctx.save?.()
        ctx.strokeStyle = 'rgba(130, 214, 232, 0.14)'
        ctx.lineWidth = 0.45
        ctx.beginPath()
        for (let ga = 0; ga < frontResonant.length; ga++) {
          for (let gb = ga + 1; gb < frontResonant.length; gb++) {
            const gdx = frontResonant[ga].x - frontResonant[gb].x
            if (gdx > 30 || gdx < -30) continue
            const gdy = frontResonant[ga].y - frontResonant[gb].y
            if (gdy > 30 || gdy < -30) continue
            if (gdx * gdx + gdy * gdy < 900) {
              ctx.moveTo(frontResonant[ga].x, frontResonant[ga].y)
              ctx.lineTo(frontResonant[gb].x, frontResonant[gb].y)
            }
          }
        }
        ctx.stroke()
        ctx.restore?.()

        if (pointer.active && !drag.active && !lockedTarget) {
          ctx.save?.()
          ctx.strokeStyle = 'rgba(138, 224, 240, 0.18)'
          ctx.lineWidth = 0.55
          ctx.beginPath()
          for (let cf = 0; cf < frontList.length; cf++) {
            const fi = frontList[cf]
            if (fi.kind !== 'shell' || fi.alpha < 0.32) continue
            const cdx = fi.sx - pointer.x
            if (cdx > 58 || cdx < -58) continue
            const cdy = fi.sy - pointer.y
            if (cdy > 58 || cdy < -58) continue
            if (cdx * cdx + cdy * cdy < 58 * 58) {
              ctx.moveTo(fi.sx, fi.sy)
              ctx.lineTo(pointer.x, pointer.y)
            }
          }
          ctx.stroke()
          ctx.restore?.()
        }

        for (let rFront = 0; rFront < armillaryRings.length; rFront++) {
          drawArmillaryHalf(armillaryRings[rFront], projectedRings[rFront], true)
        }
        drawMemoryBondsHalf(true)
        drawOuterHalf(nearOuter)

        const focusTarget = activeTarget
        const hudEl = readHud()
        if (focusTarget) {
          drawCallout(focusTarget)
          const fPrefix = focusTarget.kind === 'core' ? '● ' : (focusTarget.kind === 'memory' ? (focusTarget.hiddenByDefault ? '✦ 潜忆星座：' : '✦ 唤醒记忆：') : ('◈ ' + focusTarget.label + '：'))
          const fBody = focusTarget.kind === 'memory' ? focusTarget.label : focusTarget.detail
          const coreSuffix = pinnedTarget === focusTarget ? '  [能量激发中 · 再点或点空白收起]' : '  [点击激发日冕并固定]'
          const normSuffix = pinnedTarget === focusTarget ? '  [已固定，点击空白处解除]' : '  [点击固定]'
          const fHud = fPrefix + (focusTarget.kind === 'core' ? (focusTarget.label + ' — ' + fBody) : fBody) + (focusTarget.kind === 'core' ? coreSuffix : normSuffix)
          if (hudEl && fHud !== lastHudText) { lastHudText = fHud; hudEl.textContent = fHud }
        } else if (hudEl && lastHudText !== defaultHudText) {
          lastHudText = defaultHudText
          hudEl.textContent = defaultHudText
        }
      }

      const resizeCanvas = () => {
        if (disposed) return
        const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null
        cssW = Math.max(240, Math.round(rect?.width || canvas.parentElement?.clientWidth || 640))
        dpr = Math.min(1.75, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1))
        canvas.width = Math.round(cssW * dpr)
        canvas.height = Math.round(cssH * dpr)
        ctx.setTransform?.(dpr, 0, 0, dpr, 0, 0)
        bakeBackdrop()
        drawFrame(0)
      }

      const tick = (now) => {
        if (disposed) return
        rafId = null
        if (!canAnimate()) return
        const dt = Math.min(0.05, Math.max(0.008, (now - lastTime) / 1000))
        lastTime = now
        drawFrame(dt)
        const isCoreActiveNow = externalExcited || pinnedTarget === coreTarget
        const excTargetNow = isCoreActiveNow ? 1.0 : 0.0
        const needsMore = !reducedMotion || pointer.active || drag.active || collapsePulse > 0.01
          || Math.abs(excTargetNow - excCur) > 0.004
          || Math.abs(drag.velYaw) > 0.0005 || Math.abs(drag.velPitch) > 0.0005
        if (needsMore) {
          rafId = raf(tick)
        } else if (reducedMotion) {
          resetAmbientOffsets()
          drawFrame(0)
        }
      }

      const ensureLoop = () => {
        if (!canAnimate() || rafId !== null) return
        lastTime = typeof performance !== 'undefined' ? performance.now() : Date.now()
        rafId = raf(tick)
      }

      const onPointerDown = (e) => {
        const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : { left: 0, top: 0 }
        const px = e.clientX - rect.left, py = e.clientY - rect.top
        pointer.active = true; pointer.x = px; pointer.y = py
        drag.active = true; drag.lastX = px; drag.lastY = py; drag.moved = 0; drag.velYaw = 0; drag.velPitch = 0
        try { canvas.setPointerCapture?.(e.pointerId) } catch { /* ignore */ }
        if (reducedMotion) ensureLoop()
      }
      const onPointerMove = (e) => {
        const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : { left: 0, top: 0 }
        const px = e.clientX - rect.left, py = e.clientY - rect.top
        pointer.active = true; pointer.x = px; pointer.y = py
        if (drag.active) {
          const dx = px - drag.lastX, dy = py - drag.lastY
          drag.lastX = px; drag.lastY = py; drag.moved += Math.hypot(dx, dy)
          drag.velYaw = dx * 0.008; drag.velPitch = dy * 0.007
          drag.yaw += drag.velYaw
          drag.pitch = Math.max(-1.05, Math.min(1.05, drag.pitch + drag.velPitch))
        }
        if (reducedMotion) ensureLoop()
      }
      const onPointerUp = (e) => {
        if (!drag.active) return
        drag.active = false
        try { canvas.releasePointerCapture?.(e.pointerId) } catch { /* ignore */ }
        if (drag.moved < 6) {
          drawFrame(0)
          if (lockedTarget) pinnedTarget = pinnedTarget === lockedTarget ? null : lockedTarget
          else { pinnedTarget = null; collapsePulse = 1.0 }
          drawFrame(0)
          ensureLoop()
        }
      }
      const onPointerCancel = () => { drag.active = false; pointer.active = false; lockedTarget = null }
      const onPointerLeave = (e) => {
        pointer.active = false; lockedTarget = null
        if (!canvas.hasPointerCapture || !canvas.hasPointerCapture(e.pointerId)) drag.active = false
        if (reducedMotion && collapsePulse <= 0) resetAmbientOffsets()
        if (reducedMotion) drawFrame(0)
      }
      const onVisibilityChange = () => {
        if (canAnimate()) ensureLoop()
        else if (rafId !== null) { cancelRaf(rafId); rafId = null }
      }

      canvas.addEventListener?.('pointerdown', onPointerDown)
      canvas.addEventListener?.('pointermove', onPointerMove)
      canvas.addEventListener?.('pointerup', onPointerUp)
      canvas.addEventListener?.('pointercancel', onPointerCancel)
      canvas.addEventListener?.('pointerleave', onPointerLeave)
      if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', onVisibilityChange)
      if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
        resizeObs = new ResizeObserver(resizeCanvas)
        resizeObs.observe(canvas.parentElement)
      } else if (typeof window !== 'undefined') {
        window.addEventListener?.('resize', resizeCanvas)
      }

      resizeCanvas()
      if (!reducedMotion && canAnimate()) ensureLoop()

      return {
        setActive(active) {
          if (active && canAnimate()) ensureLoop()
          else if (!active && rafId !== null) { cancelRaf(rafId); rafId = null }
        },
        triggerWave() {
          collapsePulse = 1.0
          ensureLoop()
        },
        setExcited(active) {
          externalExcited = Boolean(active)
          if (reducedMotion) drawFrame(0)
          else ensureLoop()
        },
        cleanup() {
          disposed = true
          if (rafId !== null) { cancelRaf(rafId); rafId = null }
          canvas.removeEventListener?.('pointerdown', onPointerDown)
          canvas.removeEventListener?.('pointermove', onPointerMove)
          canvas.removeEventListener?.('pointerup', onPointerUp)
          canvas.removeEventListener?.('pointercancel', onPointerCancel)
          canvas.removeEventListener?.('pointerleave', onPointerLeave)
          if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', onVisibilityChange)
          if (resizeObs) resizeObs.disconnect()
          else if (typeof window !== 'undefined') window.removeEventListener?.('resize', resizeCanvas)
        },
      }
    }

    // END SHARED_PRESENTER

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
    const wsReadModeByRemote = typeof WeakMap === 'function' ? new WeakMap() : null

    function isFsBusinessFailure(errOrRaw) {
      const code = String(errOrRaw?.error?.code ?? errOrRaw?.code ?? '')
      const msg = String(errOrRaw?.error?.message ?? errOrRaw?.message ?? errOrRaw?.error ?? '')
      return /ENOENT|EACCES|EPERM|EISDIR|not[-_ ]found|permission|denied|unauthorized|forbidden|outside/i.test(code + ' ' + msg)
    }

    async function invokeWorkspaceReadCompat(ctx, sid, absPath, limit) {
      const remoteObj = ctx?.remote
      const cached = (wsReadModeByRemote && remoteObj && typeof remoteObj === 'object')
        ? wsReadModeByRemote.get(remoteObj)
        : null
      const preferLocation = cached
        ? cached === 'location'
        : Boolean(typeof ctx?.get === 'function' && (ctx.get('remote:models', false) || ctx.get('remote.models', false)))
      const modes = cached ? [cached] : (preferLocation ? ['location', 'string'] : ['string', 'location'])

      let lastErr = null
      let lastRaw = null
      for (let i = 0; i < modes.length; i++) {
        const mode = modes[i]
        try {
          const raw = mode === 'location'
            ? await ctx.remote?.workspaceFiles?.read?.(sid, { path: absPath }, { limit })
            : await ctx.remote?.workspaceFiles?.read?.(sid, absPath, { limit })
          if (raw && raw.ok === false) {
            if (i === 0 && modes.length > 1 && !isFsBusinessFailure(raw)) {
              lastRaw = raw
              continue
            }
            if (wsReadModeByRemote && remoteObj && typeof remoteObj === 'object' && isFsBusinessFailure(raw)) {
              wsReadModeByRemote.set(remoteObj, mode)
            }
            return raw
          }
          if (wsReadModeByRemote && remoteObj && typeof remoteObj === 'object' && raw !== undefined) {
            wsReadModeByRemote.set(remoteObj, mode)
          }
          return raw
        } catch (err) {
          lastErr = err
          if (i === 0 && modes.length > 1 && !isFsBusinessFailure(err)) {
            continue
          }
          throw err
        }
      }
      if (lastErr) throw lastErr
      return lastRaw
    }

    async function readAbsoluteFile(ctx, sid, absPath, limit = 400) {
      const raw = await invokeWorkspaceReadCompat(ctx, sid, absPath, limit)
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

    /** 轻量 XSS 安全 Markdown React 适配器（词法/块级 AST 与脱敏均复用 SHARED_PRESENTER） */
    function renderInlineTokensReact(tokens) {
      const nodes = []
      let idx = 0
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i]
        if (tok.type === 'strong') {
          nodes.push(h('strong', { key: `b-${idx++}`, style: { fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, tok.text))
        } else if (tok.type === 'code') {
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
          }, tok.text))
        } else if (tok.text) {
          nodes.push(tok.text)
        }
      }
      return nodes.length ? nodes : ['']
    }

    function renderSimpleMarkdown(rawText) {
      const blocks = parseMarkdownBlocks(rawText)
      const out = []
      let keyIdx = 0
      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i]
        if (b.type === 'pre') {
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
          }, b.text))
        } else if (b.type === 'hr') {
          out.push(h('hr', { key: `hr-${keyIdx++}`, style: { border: 'none', borderTop: '1px solid var(--dsw-alias-border-l1)', margin: '10px 0' } }))
        } else if (b.type === 'heading') {
          const lvl = b.level
          out.push(h(lvl === 1 ? 'h4' : 'div', {
            key: `h-${keyIdx++}`,
            style: {
              margin: lvl === 1 ? '4px 0 8px' : '12px 0 4px',
              fontSize: lvl === 1 ? 15 : (lvl === 2 ? 13.5 : 12.5),
              fontWeight: 600,
              lineHeight: '21px',
              color: 'var(--dsw-alias-label-primary)',
            },
          }, ...renderInlineTokensReact(b.tokens)))
        } else if (b.type === 'blockquote') {
          out.push(h('blockquote', {
            key: `q-${keyIdx++}`,
            style: {
              margin: '6px 0',
              paddingLeft: 12,
              borderLeft: '2px solid var(--dsw-alias-state-business-primary)',
              color: 'var(--dsw-alias-label-secondary)',
              lineHeight: '21px',
            },
          }, ...renderInlineTokensReact(b.tokens)))
        } else if (b.type === 'ul' || b.type === 'ol') {
          const items = b.items.map((toks) => h('li', { key: `li-${keyIdx++}`, style: { marginBottom: 3 } }, ...renderInlineTokensReact(toks)))
          out.push(h(b.type, { key: `list-${keyIdx++}`, style: { margin: '4px 0 8px', paddingLeft: 18, lineHeight: '21px' } }, ...items))
        } else {
          out.push(h('p', {
            key: `p-${keyIdx++}`,
            style: { margin: '4px 0 8px', lineHeight: '22px', color: 'var(--dsw-alias-label-primary)' },
          }, ...renderInlineTokensReact(b.tokens)))
        }
      }
      return out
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
        let res
        if (typeof ctx?.remote?.session?.modelCatalog === 'function') {
          res = await ctx.remote?.session?.modelCatalog?.()
        } else {
          // DSH 0.4.0+ 将模型目录迁至 remote:models.catalog()；用 ctx.get(..., false) 避免未声明 inject 触发 Cordis 代理抛错，同时保持 0.2/0.3 挂载兼容
          const modelsSvc = (typeof ctx?.get === 'function'
            ? (ctx.get('remote:models', false) ?? ctx.get('remote.models', false))
            : null) ?? (!ctx?.get ? ctx?.remote?.models : null)
          res = await modelsSvc?.catalog?.()
        }
        if (res && res.ok === false) {
          throw new Error(String(res.error?.message ?? res.error ?? '读取模型目录失败'))
        }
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

    /** Arupa 统一视界 Hero 版头（双胶囊 + 紧凑遥测 · 纯声明式 SVG · 零 Hook · 零 <text> · 无硬编码版本号） */
    function ArupaHeroBanner({ mode, devMode, jepa, jepaEnabled, layout, turnCount, factCount, writable, jepaSaving, onToggleJepa }) {
      const modeText = mode === 'active' ? '活跃陪伴' : (mode === 'off' ? '已静止' : '静默观测')
      const modeDot = mode === 'active' ? '#5CE1E6' : (mode === 'off' ? '#6B7A90' : '#E8B86D')
      const j = jepa && typeof jepa === 'object' ? jepa : {}
      const jepaInstalled = Boolean(j.installed)
      const jepaOn = jepaInstalled && (typeof jepaEnabled === 'boolean' ? jepaEnabled : j.enabled !== false)
      const jepaLive = jepaOn && (j.mode === 'jepa-onnx' || j.mode === 'jepa-ready')
      const jepaStandby = jepaOn && !jepaLive && (!j.reason || j.reason === 'not-initialized')
      const jepaDot = (jepaLive || jepaStandby) ? '#34D399' : '#E8B86D'
      let jepaPill = null
      if (!jepaInstalled) {
        jepaPill = h('span', {
          title: '未安装 JEPA 运行包，当前使用纯代数 M3 模式',
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '2px 8px',
            borderRadius: 999,
            background: 'rgba(255, 255, 255, 0.06)',
            border: '1px solid rgba(255, 255, 255, 0.12)',
            color: '#E6F1FA',
            fontSize: 11,
            lineHeight: 1.4,
          },
        },
        h('span', { style: { width: 6, height: 6, borderRadius: '50%', background: '#E8B86D', display: 'inline-block' } }),
        'M3',
        )
      } else if (writable) {
        const toggleLabel = jepaOn ? ((jepaLive || jepaStandby) ? 'JEPA' : 'JEPA → M3') : 'JEPA 关 · M3'
        jepaPill = h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': jepaOn ? 'true' : 'false',
          'aria-label': jepaOn ? '关闭 JEPA 并回退至 M3' : '开启 JEPA 端侧语义编码',
          title: jepaOn ? '点击关闭 JEPA，自动无损回退至 M3' : '点击开启 JEPA 端侧语义编码',
          disabled: Boolean(jepaSaving),
          onClick: () => { if (typeof onToggleJepa === 'function') onToggleJepa(!jepaOn) },
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '2px 6px 2px 8px',
            borderRadius: 999,
            background: 'rgba(255, 255, 255, 0.06)',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            color: '#E6F1FA',
            fontSize: 11,
            lineHeight: 1.4,
            fontFamily: 'inherit',
            cursor: jepaSaving ? 'wait' : 'pointer',
            opacity: jepaSaving ? 0.62 : 1,
          },
        },
        h('span', { style: { width: 6, height: 6, borderRadius: '50%', background: jepaDot, display: 'inline-block' } }),
        h('span', null, toggleLabel),
        h('span', {
          'aria-hidden': 'true',
          style: {
            position: 'relative',
            display: 'inline-block',
            width: 22,
            height: 12,
            borderRadius: 999,
            background: jepaOn ? 'rgba(52,211,153,0.72)' : 'rgba(148,163,184,0.34)',
            border: jepaOn ? '1px solid rgba(52,211,153,0.92)' : '1px solid rgba(255,255,255,0.14)',
            flexShrink: 0,
          },
        },
        h('span', {
          style: {
            position: 'absolute',
            top: 1,
            left: 1,
            width: 8,
            height: 8,
            borderRadius: '50%',
            background: '#F8FAFC',
            transform: jepaOn ? 'translateX(10px)' : 'translateX(0)',
          },
        }),
        ),
        )
      } else {
        jepaPill = h('span', {
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '2px 8px',
            borderRadius: 999,
            background: 'rgba(255, 255, 255, 0.06)',
            border: '1px solid rgba(255, 255, 255, 0.12)',
            color: '#E6F1FA',
            fontSize: 11,
            lineHeight: 1.4,
          },
        },
        h('span', { style: { width: 6, height: 6, borderRadius: '50%', background: jepaDot, display: 'inline-block' } }),
        jepaLive ? 'JEPA' : 'M3',
        )
      }
      const layoutTag = String(layout || 'v3').toUpperCase()
      return h('div', {
        style: {
          position: 'relative',
          overflow: 'hidden',
          borderRadius: 'var(--dsw-radius-lg, 12px)',
          border: '1px solid rgba(92, 225, 230, 0.24)',
          background: 'linear-gradient(128deg, #050810 0%, #081020 56%, #0C1528 100%)',
          padding: '16px 20px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          color: '#EBF2FA',
        },
      },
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
      h('div', { style: { position: 'relative', display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0, flex: 1 } },
        h('div', { style: { display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: 9 } },
          h('span', { style: { fontSize: 20, fontWeight: 700, letterSpacing: '-0.015em', color: '#F0F6FC' } }, '无相 · Arupa'),
          h('span', { style: { fontSize: 12, fontWeight: 500, color: '#8FA5C4' } }, '视界 / Event Horizon'),
        ),
        h('span', { style: { fontSize: 12, lineHeight: '18px', color: '#B4C8E2', maxWidth: 440 } },
          '跨会话长期记忆与实时性格星空面板 · 低打扰、可查可改。'),
        h('div', {
          style: {
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 7,
            marginTop: 4,
            paddingTop: 8,
            borderTop: '1px solid rgba(143, 165, 196, 0.16)',
            fontSize: 11,
            color: '#A9BFD9',
          },
        },
        h('span', {
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '2px 8px',
            borderRadius: 999,
            background: 'rgba(255, 255, 255, 0.06)',
            border: '1px solid rgba(255, 255, 255, 0.12)',
            color: '#E6F1FA',
          },
        },
        h('span', { style: { width: 6, height: 6, borderRadius: '50%', background: modeDot, display: 'inline-block' } }),
        modeText,
        ),
        jepaPill,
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
        h('span', null, `${layoutTag} · 累计 ${Number(turnCount || 0)} 轮 · 记忆 ${Number(factCount || 0)} 条`),
        ),
      ),
      h('svg', {
        width: 132,
        height: 94,
        viewBox: '0 0 180 128',
        role: 'img',
        'aria-label': '无相 Arupa · 视界黑洞版头',
        style: { position: 'relative', flexShrink: 0, display: 'block' },
      },
      h('defs', null,
        h('radialGradient', { id: 'arupa-hero-core', cx: '50%', cy: '50%', r: '50%' },
          h('stop', { offset: '0%', stopColor: '#020306', stopOpacity: '0' }),
          h('stop', { offset: '36%', stopColor: '#FFE8B4', stopOpacity: '0.52' }),
          h('stop', { offset: '62%', stopColor: '#E8B86D', stopOpacity: '0.24' }),
          h('stop', { offset: '100%', stopColor: '#070B14', stopOpacity: '0' }),
        ),
        h('linearGradient', { id: 'arupa-hero-disk', x1: '0%', y1: '50%', x2: '100%', y2: '50%' },
          h('stop', { offset: '0%', stopColor: '#FFEFCA', stopOpacity: '0.96' }),
          h('stop', { offset: '50%', stopColor: '#E8B86D', stopOpacity: '0.82' }),
          h('stop', { offset: '100%', stopColor: '#B86E2E', stopOpacity: '0.42' }),
        ),
        h('linearGradient', { id: 'arupa-hero-jet-n', x1: '50%', y1: '100%', x2: '50%', y2: '0%' },
          h('stop', { offset: '0%', stopColor: '#FFF4DA', stopOpacity: '0.88' }),
          h('stop', { offset: '55%', stopColor: '#5CE1E6', stopOpacity: '0.42' }),
          h('stop', { offset: '100%', stopColor: '#5CE1E6', stopOpacity: '0' }),
        ),
        h('linearGradient', { id: 'arupa-hero-jet-s', x1: '50%', y1: '0%', x2: '50%', y2: '100%' },
          h('stop', { offset: '0%', stopColor: '#FFF4DA', stopOpacity: '0.88' }),
          h('stop', { offset: '55%', stopColor: '#5CE1E6', stopOpacity: '0.42' }),
          h('stop', { offset: '100%', stopColor: '#5CE1E6', stopOpacity: '0' }),
        ),
      ),
      h('g', { transform: 'translate(90 64)' },
        h('circle', { r: 44, fill: 'none', stroke: '#8FA5C4', strokeOpacity: '0.24', strokeWidth: 0.9, strokeDasharray: '2 4.5' }),
        h('circle', { r: 34, fill: 'url(#arupa-hero-core)' }),
        h('g', { transform: 'rotate(-16)' },
          h('path', { d: 'M -46 0 A 46 13 0 0 1 46 0', fill: 'none', stroke: 'url(#arupa-hero-disk)', strokeWidth: 2.2, strokeOpacity: '0.45' }),
          h('path', { d: 'M -12 -14 C -28 -28 -28 -44 -8 -54', fill: 'none', stroke: '#5CE1E6', strokeOpacity: '0.46', strokeWidth: 1.0 }),
          h('path', { d: 'M 12 -14 C 28 -28 28 -44 8 -54', fill: 'none', stroke: '#E8B86D', strokeOpacity: '0.46', strokeWidth: 1.0 }),
          h('path', { d: 'M -12 14 C -28 28 -28 44 -8 54', fill: 'none', stroke: '#5CE1E6', strokeOpacity: '0.46', strokeWidth: 1.0 }),
          h('path', { d: 'M 12 14 C 28 28 28 44 8 54', fill: 'none', stroke: '#E8B86D', strokeOpacity: '0.46', strokeWidth: 1.0 }),
          h('line', { x1: 0, y1: -14, x2: 0, y2: -56, stroke: 'url(#arupa-hero-jet-n)', strokeWidth: 2.2, strokeLinecap: 'round' }),
          h('line', { x1: 0, y1: 14, x2: 0, y2: 56, stroke: 'url(#arupa-hero-jet-s)', strokeWidth: 2.2, strokeLinecap: 'round' }),
          h('circle', { r: 14.5, fill: '#020306', stroke: '#F4ECDC', strokeWidth: 1.35 }),
          h('path', { d: 'M -11 -9 A 14.5 14.5 0 0 0 -11 9', fill: 'none', stroke: '#FFF7E0', strokeWidth: 2.0, strokeLinecap: 'round' }),
          h('path', { d: 'M -48 0 A 48 13.5 0 0 0 48 0', fill: 'none', stroke: 'url(#arupa-hero-disk)', strokeWidth: 3.1, strokeLinecap: 'round' }),
          h('path', { d: 'M -34 7 A 36 10 0 0 0 34 7', fill: 'none', stroke: '#FFF3D1', strokeOpacity: '0.72', strokeWidth: 1.3, strokeLinecap: 'round' }),
        ),
        h('g', null,
          h('animateTransform', { attributeName: 'transform', type: 'rotate', from: '0', to: '360', dur: '34s', repeatCount: 'indefinite' }),
          h('circle', { cx: 44, cy: 0, r: 1.6, fill: '#5CE1E6', opacity: '0.9' }),
          h('circle', { cx: -44, cy: 0, r: 1.3, fill: '#FFE6A8', opacity: '0.84' }),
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
        open: false,
        mainTab: 'overview',
        tab: 'wiki',
        loading: false,
        view: null,
        folder: 'ALL',
        path: '',
        copied: '',
        error: '',
        reqId: 0,
        collapseOpen: false,
        factBand: 'all',
        factQuery: '',
        jepaSaving: false,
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
          const uiCfg = view?.uiConfig && typeof view.uiConfig === 'object' ? view.uiConfig : null
          if (uiCfg || typeof view?.jepa?.enabled === 'boolean') {
            const snapVal = form.getSnapshot()?.value
            setDraft((cur) => {
              if (dirtyRef.current) return cur
              const next = { ...cur }
              if (typeof view?.jepa?.enabled === 'boolean') next.jepaEnabled = view.jepa.enabled
              if (uiCfg) {
                if (typeof uiCfg.jepaEnabled === 'boolean') next.jepaEnabled = uiCfg.jepaEnabled
                if (snapVal?.latent?.mode === undefined && ['off', 'shadow', 'active'].includes(uiCfg.latentMode)) next.latentMode = uiCfg.latentMode
                if (snapVal?.latent?.associativePriming === undefined && typeof uiCfg.associativePriming === 'boolean') next.latentAssociativePriming = uiCfg.associativePriming
                if (snapVal?.latent?.selfUtteranceSeeds === undefined && typeof uiCfg.selfUtteranceSeeds === 'boolean') next.latentSelfUtteranceSeeds = uiCfg.selfUtteranceSeeds
                if (snapVal?.latent?.contextReinstatement === undefined && typeof uiCfg.contextReinstatement === 'boolean') next.latentContextReinstatement = uiCfg.contextReinstatement
                if (snapVal?.latent?.semanticBridge === undefined && typeof uiCfg.semanticBridge === 'boolean') next.latentSemanticBridge = uiCfg.semanticBridge
                if (snapVal?.latent?.nonlinearDynamics === undefined && typeof uiCfg.nonlinearDynamics === 'boolean') next.latentNonlinearDynamics = uiCfg.nonlinearDynamics
                if (snapVal?.latent?.sedimentEnabled === undefined && typeof uiCfg.sedimentEnabled === 'boolean') next.latentSediment = uiCfg.sedimentEnabled
                if (snapVal?.proactive?.obsession?.enabled === undefined && typeof uiCfg.obsessionEnabled === 'boolean') next.obsessionEnabled = uiCfg.obsessionEnabled
              }
              return next
            })
          }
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
        return () => {
          if (typeof off === 'function') off()
          dirtyRef._starCtrl?.ctrl?.cleanup?.()
          dirtyRef._starCtrl = null
        }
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
            const pvNext = await loadPresenceView(props.ctx)
            if (pvNext) setPresenceView(pvNext)
            if (group === 'factmem' || group === 'persona' || group === 'sel') {
              const fvNext = await loadFactView(props.ctx)
              if (fvNext) setFactView(fvNext)
            }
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

      const toggleJepa = async (nextOn) => {
        if (dirtyRef._jepaSaving || wikiUi.jepaSaving || !ready || !writable) return
        dirtyRef._jepaSaving = true
        setWikiUi((cur) => ({ ...cur, jepaSaving: true }))
        setNotice((cur) => ({ ...cur, jepa: '切换中…' }))
        try {
          const snapNow = form.getSnapshot()
          const snapVal = snapNow?.value?.jepa?.enabled
          const effectiveSnapVal = typeof snapVal === 'boolean' ? snapVal : true
          const curSyncRev = Number(snapNow?.value?.jepa?.syncRev) || 0
          const jepaOps = [
            { op: 'set', path: ['jepa', 'enabled'], value: Boolean(nextOn) },
            ...(effectiveSnapVal === Boolean(nextOn)
              ? [{ op: 'set', path: ['jepa', 'syncRev'], value: curSyncRev + 1 }]
              : []),
          ]
          const ok = await form.mutate(jepaOps, snapNow?.revision)
          if (ok) {
            setDraft((cur) => ({ ...cur, jepaEnabled: Boolean(nextOn) }))
            setNotice((cur) => ({ ...cur, jepa: nextOn ? '已开启 JEPA 端侧语用编码。' : '已关闭 JEPA，自动无损回退至 M3。' }))
            const pvNext = await loadPresenceView(props.ctx)
            if (pvNext) setPresenceView(pvNext)
          } else {
            setNotice((cur) => ({ ...cur, jepa: '保存失败：切换被拒绝（可能存在配置冲突）。' }))
          }
        } catch (err) {
          setNotice((cur) => ({ ...cur, jepa: `保存失败：${err?.message ?? err}` }))
        } finally {
          dirtyRef._jepaSaving = false
          setWikiUi((cur) => ({ ...cur, jepaSaving: false }))
        }
      }

      const selectMainTab = (tabId) => {
        setWikiUi((cur) => ({
          ...cur,
          mainTab: tabId,
          open: tabId === 'whitebox' ? true : cur.open,
          copied: '',
        }))
        if (tabId === 'whitebox' && !wikiUi.view && !wikiUi.loading) {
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

      const activeTab = wikiUi.mainTab || 'overview'
      dirtyRef._activeTab = activeTab
      if (dirtyRef._starCtrl?.ctrl?.setActive) {
        dirtyRef._starCtrl.ctrl.setActive(activeTab === 'overview')
      }

      const cycles = Array.isArray(presenceView?.cycles) ? presenceView.cycles : []
      const activeCycle = cycles.find((c) => c?.date === selectedCycleDate) ?? cycles[0] ?? null
      const activeQuestions = Array.isArray(activeCycle?.questions) ? activeCycle.questions : []
      const currentQuestions = Array.isArray(presenceView?.current?.questions) ? presenceView.current.questions : []
      const hasCurrent = Boolean(presenceView?.current?.dwelling || presenceView?.current?.anchor || currentQuestions.length)
      const mt = presenceView?.memoryTemperature ?? null
      const jepaStatus = presenceView?.jepa && typeof presenceView.jepa === 'object' ? presenceView.jepa : null
      const layoutName = presenceView?.layout || wikiUi.view?.layout || 'v3'
      const totalTurns = Number(presenceView?.turnCount ?? presenceView?.latent?.turnCount ?? 0)
      const totalFacts = Number(presenceView?.factCount ?? mt?.totalCurrent ?? factView?.count ?? 0)
      const corePreviewText = (() => {
        if (typeof presenceView?.corePreview === 'string' && presenceView.corePreview.trim()) {
          return redactDisplayText(presenceView.corePreview)
        }
        const docs = Array.isArray(wikiUi.view?.docs) ? wikiUi.view.docs : []
        const coreDoc = docs.find((d) => d?.path === 'IDENTITY/CORE.md')
        return typeof coreDoc?.content === 'string' ? redactDisplayText(coreDoc.content) : ''
      })()
      const hasHandwrittenCore = presenceView?.personaKind === 'foreign'
      const hasV2Vault = layoutName === 'v2' && Boolean(presenceView?.hasVault)

      // 复用既有 notice 状态槽位（states[4]）存剧透封印开关，严格零新增 Hook
      const obsPeekOpen = Boolean(notice?._obsPeek)
      const obsPeek = presenceView?.obsessionPeek && typeof presenceView.obsessionPeek === 'object'
        ? presenceView.obsessionPeek
        : null
      const toggleObsPeek = () => setNotice((cur) => ({ ...(cur ?? {}), _obsPeek: !cur?._obsPeek }))
      const collapseOpen = Boolean(wikiUi.collapseOpen)
      dirtyRef._collapseOpen = collapseOpen
      dirtyRef._starCtrl?.ctrl?.setExcited?.(collapseOpen)
      const toggleCollapse = () => {
        const nextOpen = !wikiUi.collapseOpen
        dirtyRef._collapseOpen = nextOpen
        if (nextOpen) dirtyRef._starCtrl?.ctrl?.triggerWave?.()
        dirtyRef._starCtrl?.ctrl?.setExcited?.(nextOpen)
        setWikiUi((cur) => ({ ...cur, collapseOpen: nextOpen }))
      }

      const obsPeekButton = h('button', {
        type: 'button',
        style: {
          ...S.buttonQuiet,
          borderColor: obsPeekOpen ? 'rgba(232, 184, 109, 0.56)' : 'rgba(232, 184, 109, 0.42)',
          color: '#E8B86D',
          background: 'rgba(232, 184, 109, 0.08)',
        },
        onClick: toggleObsPeek,
      }, obsPeekOpen ? '收起 Agent 当前起念' : '查看 Agent 当前起念')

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
          : (p?.enabled ? '当前无特殊起念' : '未开启')
        const createdStr = typeof p?.createdDate === 'string' && p.createdDate.trim() ? p.createdDate.trim() : ''
        const expiresStr = typeof p?.expiresDate === 'string' && p.expiresDate.trim() ? p.expiresDate.trim() : ''
        const refractoryStr = typeof p?.refractoryUntilDate === 'string' && p.refractoryUntilDate.trim() ? p.refractoryUntilDate.trim() : ''
        return h('div', {
          style: {
            marginTop: 4,
            padding: '12px 14px',
            borderRadius: 'var(--dsw-radius-md, 10px)',
            border: '1px solid rgba(232, 184, 109, 0.36)',
            background: 'rgba(232, 184, 109, 0.06)',
            fontSize: 12,
            lineHeight: '19px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          },
        },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 } },
          h('span', { style: { fontWeight: 600, color: '#E8B86D' } }, 'Agent 当前起念（目标驱动的主动搭讪线索 · 自动演化无需手填）'),
          h('span', { style: S.chip }, phaseText),
        ),
        !p || !p.enabled
          ? h('span', { style: S.hint }, '未开启 · 可在「运行与诊断 → 高级配置与运维 → 主动搭讪 · 引力引擎」同时启用引力引擎与执念势阱。')
          : (isActive
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                  h('div', { style: { color: 'var(--dsw-alias-label-primary)' } }, `当前惦记的线索：${redactDisplayText(p.anchorCue)}`),
                  obsNotes.length > 0
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2, paddingLeft: 10, borderLeft: '2px solid rgba(232, 184, 109, 0.4)' } },
                        h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, '暗中整理的线索：'),
                        ...obsNotes.map((n, idx) => h('div', { key: `obs-note-${idx}`, style: { color: 'var(--dsw-alias-label-primary)' } },
                          `· ${redactDisplayText(n.text)}${typeof n.at === 'string' && n.at.trim() ? ` (${n.at.trim()})` : ''}`,
                        )),
                      )
                    : null,
                  (createdStr || expiresStr)
                    ? h('span', { style: S.hint }, `窗口期：${createdStr || '—'} ~ ${expiresStr || '—'}`)
                    : null,
                )
              : (p.inRefractory
                  ? h('span', { style: S.hint }, `刚聊过不久，冷却沉淀至 ${refractoryStr || '—'}。`)
                  : h('span', { style: S.hint }, '当前心境平稳，暂无攒着没说的主动搭讪念头。'))),
        )
      }

      const renderCollapsePanel = () => {
        if (!collapseOpen) return null
        const lat = presenceView?.latent && typeof presenceView.latent === 'object' ? presenceView.latent : null
        const axes = Array.isArray(lat?.axes) ? lat.axes.filter((ax) => ax && typeof ax === 'object' && typeof ax.label === 'string') : []
        const seeds = Array.isArray(lat?.illuminatedSeeds)
          ? lat.illuminatedSeeds.filter((s) => s && typeof s === 'object' && typeof s.label === 'string' && s.label.trim()).slice(0, 6)
          : []
        const dwelling = lat?.dwellingText || (hasCurrent ? presenceView?.current?.dwelling : '')
        return h('div', {
          style: {
            padding: '13px 15px',
            borderRadius: 'var(--dsw-radius-md, 10px)',
            border: '1px solid rgba(92, 225, 230, 0.28)',
            background: 'var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-3))',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            fontSize: 12.5,
          },
        },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 } },
          h('strong', { style: { fontSize: 12.5 } }, '此刻状态坍缩快照（只读 · 收起即散，不写入记忆）'),
          h('button', { type: 'button', style: { ...S.buttonQuiet, padding: '3px 9px', fontSize: 11 }, onClick: toggleCollapse }, '散去快照'),
        ),
        dwelling
          ? h('blockquote', {
              style: {
                margin: 0,
                paddingLeft: 11,
                borderLeft: '2px solid #5CE1E6',
                color: 'var(--dsw-alias-label-primary)',
                lineHeight: '21px',
              },
            }, redactDisplayText(dwelling))
          : h('span', { style: S.hint }, '对话还少，暂未形成明显倾向。'),
        lat?.uncertaintyNote ? h('span', { style: S.hint }, redactDisplayText(lat.uncertaintyNote)) : null,
        hasCurrent && presenceView?.current?.anchor
          ? h('span', { style: S.hint }, `演化锚点：${redactDisplayText(presenceView.current.anchor)}`)
          : null,
        axes.length > 0
          ? h('div', {
              style: {
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                gap: '8px 14px',
                paddingTop: 8,
                borderTop: '1px solid var(--dsw-alias-border-l1)',
              },
            },
            ...axes.map((ax, idx) => {
              const axKey = String(ax.id ?? ax.key ?? '')
              const pLabel = ax.plainLabel || (axKey && PLAIN_AXIS_LABELS[axKey]) || ax.label
              return h('div', { key: axKey || `ax-${idx}`, style: { display: 'flex', flexDirection: 'column', gap: 1 } },
                h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, redactDisplayText(pLabel)),
                h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-primary)' } }, redactDisplayText(ax.qualitative ?? '')),
              )
            }),
            )
          : null,
        seeds.length > 0
          ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
              h('span', { style: S.hint }, '当前唤醒的记忆：'),
              ...seeds.map((s, idx) => h('span', {
                key: s.id || `seed-${idx}`,
                style: {
                  ...S.chip,
                  background: 'rgba(232, 184, 109, 0.12)',
                  border: '1px solid rgba(232, 184, 109, 0.3)',
                  color: '#E8B86D',
                },
              }, redactDisplayText(s.label))),
            )
          : null,
        cycles.length > 0
          ? h('div', {
              style: {
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                paddingTop: 8,
                borderTop: '1px solid var(--dsw-alias-border-l1)',
              },
            },
            h('span', { style: { ...S.hint, fontWeight: 600 } }, '近期阶段变化（每 5 天自动小结）'),
            ...cycles.slice(0, 3).map((c) => h('div', {
              key: `snap-cycle-${c.date}`,
              style: {
                padding: '5px 0 5px 10px',
                borderLeft: '2px solid var(--dsw-alias-border-l4)',
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
              },
            },
            h('strong', { style: { fontSize: 11.5 } }, `${redactDisplayText(c.date)}${c.evolutionAnchor ? ` · ${redactDisplayText(c.evolutionAnchor)}` : ''}`),
            c.totalObservation ? h('span', { style: S.hint }, redactDisplayText(c.totalObservation)) : null,
            )),
            )
          : null,
        )
      }

      const renderWhiteboxTab = () => {
        const wikiDocs = Array.isArray(wikiUi.view?.docs) ? wikiUi.view.docs : []
        const wikiFolders = Array.isArray(wikiUi.view?.folders) ? wikiUi.view.folders : []
        const filteredDocs = wikiUi.folder === 'ALL'
          ? wikiDocs
          : wikiDocs.filter((d) => d.folder === wikiUi.folder)
        const activeDoc = filteredDocs.find((d) => d.path === wikiUi.path) ?? filteredDocs[0] ?? null

        const copyActiveWiki = async () => {
          if (!activeDoc?.content) return
          const targetPath = activeDoc.path
          const text = redactDisplayText(activeDoc.content)
          try {
            if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
              await navigator.clipboard.writeText(text)
              setWikiUi((cur) => (cur.path === targetPath ? { ...cur, copied: '已复制' } : cur))
              return
            }
          } catch { /* fall through to textarea fallback */ }
          const ok = copyTextFallback(text)
          setWikiUi((cur) => (cur.path === targetPath ? { ...cur, copied: ok ? '已复制' : '无剪贴板权限' } : cur))
        }

        const activeFactItems = Array.isArray(factView?.facts) ? factView.facts : []
        const fadingFactItems = Array.isArray(factView?.fadingFacts) ? factView.fadingFacts : []
        const archivedFactItems = Array.isArray(factView?.archivedFacts) ? factView.archivedFacts : []
        const byIdSeen = new Set()
        const mergeUnique = (arr) => {
          const out = []
          for (const item of arr) {
            if (!item || typeof item !== 'object') continue
            const k = item.id !== undefined ? String(item.id) : `${item.subject}-${item.predicate}-${item.object}`
            if (byIdSeen.has(k)) continue
            byIdSeen.add(k)
            out.push(item)
          }
          return out
        }
        const factBand = wikiUi.factBand || 'all'
        const factQuery = String(wikiUi.factQuery || '').trim().toLowerCase()
        const normalizeBandOf = (f) => {
          if (f?.band) return f.band
          if (f?.status === 'archived') return 'archived'
          if (f?.pinned) return 'pinned'
          if (f?.status === 'dormant' || Number(f?.forgetStage || 0) > 0) return 'fading'
          return 'active'
        }
        const rawPool = factBand === 'archived'
          ? mergeUnique(archivedFactItems)
          : (factBand === 'fading'
              ? mergeUnique(fadingFactItems.concat(activeFactItems.filter((f) => normalizeBandOf(f) === 'fading')))
              : (factBand === 'pinned'
                  ? mergeUnique(activeFactItems.filter((f) => normalizeBandOf(f) === 'pinned'))
                  : (factBand === 'active'
                      ? mergeUnique(activeFactItems.filter((f) => normalizeBandOf(f) === 'active'))
                      : mergeUnique(activeFactItems))))
        const filteredFacts = factQuery
          ? rawPool.filter((f) => `${f.subject ?? ''} ${f.predicate ?? ''} ${f.object ?? ''} ${f.quote ?? ''}`.toLowerCase().includes(factQuery))
          : rawPool

        const countPinned = mt?.counts?.pinned ?? activeFactItems.filter((f) => normalizeBandOf(f) === 'pinned').length
        const countActive = mt?.counts?.active ?? activeFactItems.filter((f) => normalizeBandOf(f) === 'active').length
        const countFading = mt?.counts?.fading ?? (fadingFactItems.length + activeFactItems.filter((f) => normalizeBandOf(f) === 'fading').length)
        const countArchived = mt?.counts?.archived ?? archivedFactItems.length
        const countAll = mt?.totalCurrent ?? Number(factView?.count ?? activeFactItems.length)
        const factBandDefs = [
          ['all', `全部有效 ${countAll}`],
          ['pinned', `核心钉住 ${countPinned}`],
          ['active', `鲜活活跃 ${countActive}`],
          ['fading', `正在淡出 ${countFading}`],
          ['archived', `已归档 ${countArchived}`],
        ]

        return h('div', { style: S.section },
          h('div', {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              borderBottom: '1px solid var(--dsw-alias-border-l1)',
              flexWrap: 'wrap',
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
            : h('button', {
                type: 'button',
                style: { ...S.buttonQuiet, marginBottom: 4 },
                onClick: () => { loadFactView(props.ctx).then((v) => { if (v) setFactView(v) }) },
              }, '刷新记忆'),
          ),

          wikiUi.tab === 'wiki'
            ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
                wikiUi.error && wikiDocs.length > 0 ? h('span', { style: S.error }, wikiUi.error) : null,
                wikiUi.loading && !wikiUi.view
                  ? h('span', { style: S.hint }, '正在读取白盒 Wiki 档案…')
                  : (wikiDocs.length === 0
                      ? h('span', { style: S.hint }, wikiUi.error || '尚未生成白盒 Wiki 档案；在「人格档案」展开设定并保存后将自动生成。')
                      : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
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
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 9 } },
                !draft.factMemoryEnabled
                  ? h('span', { style: S.error }, '提示：旧配置中 `factMemory.enabled` 仍为 false；如需启用 SQLite 事实记忆，请在配置文件中移除该项或改为 true。')
                  : null,
                h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
                  ...factBandDefs.map(([bandKey, bandLabel]) => h('button', {
                    key: `fact-band-${bandKey}`,
                    type: 'button',
                    'aria-pressed': factBand === bandKey ? 'true' : 'false',
                    onClick: () => setWikiUi((cur) => ({ ...cur, factBand: bandKey })),
                    style: {
                      ...S.chip,
                      cursor: 'pointer',
                      border: factBand === bandKey ? '1px solid var(--dsw-alias-state-business-primary)' : '1px solid var(--dsw-alias-border-l1)',
                      color: factBand === bandKey ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
                      fontWeight: factBand === bandKey ? 600 : 400,
                    },
                  }, bandLabel)),
                ),
                h('input', {
                  type: 'text',
                  style: S.input,
                  value: wikiUi.factQuery || '',
                  placeholder: '搜索事实记忆主题、对象或关键词…',
                  onChange: (e) => setWikiUi((cur) => ({ ...cur, factQuery: e.target.value })),
                }),
                factView
                  ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                      h('span', { style: S.hint },
                        `当前有效 ${factView.count} 条（含历史共 ${factView.total} 条）· 当前筛选命中 ${filteredFacts.length} 条 · 刷新于 ${String(factView.generatedAt ?? '').slice(0, 16).replace('T', ' ')}（单条钉住/归档可在终端运行 arupa ui 或 arupa 菜单操作）`),
                      filteredFacts.length > 0
                        ? h('div', { style: { maxHeight: 320, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 } },
                            ...filteredFacts.slice(0, 40).map((f) => h('div', {
                              key: `${normalizeBandOf(f)}-${f.id}`,
                              style: {
                                fontSize: 12,
                                lineHeight: '18px',
                                padding: '7px 10px',
                                borderLeft: f.pinned ? '2px solid #E8B86D' : '2px solid var(--dsw-alias-border-l4)',
                                background: 'var(--dsw-alias-bg-layer-3)',
                                borderRadius: '0 6px 6px 0',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 2,
                              },
                            },
                            h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } },
                              `#${f.id} · ${f.type}${f.pinned ? ' · 钉住' : ''}${f.status === 'archived' ? ' · 已归档' : ''} · 命中 ${f.recallCount ?? 0}`),
                            h('div', { style: { color: 'var(--dsw-alias-label-primary)' } },
                              `${redactDisplayText(f.subject)} · ${redactDisplayText(f.predicate)} → ${redactDisplayText(f.object)}`),
                            f.quote
                              ? h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, `「${redactDisplayText(f.quote)}」`)
                              : null,
                            )),
                          )
                        : h('span', { style: S.hint }, '当前筛选下无记忆条目。'),
                    )
                  : h('span', { style: S.hint }, '（浏览视图未读到——插件挂载后写入实例 stateDir，稍后重开本页。）'),
              ),
        )
      }

      const tabItems = [
        ['overview', '观星与总览'],
        ['whitebox', '白盒记忆库'],
        ['persona', '人格档案'],
        ['runtime', '运行与诊断'],
      ]

      const latSnap = presenceView?.latent && typeof presenceView.latent === 'object' ? presenceView.latent : null
      const settledKey = typeof latSnap?.settledness === 'string' ? latSnap.settledness : 'adapting'
      const settledLabel = Object.prototype.hasOwnProperty.call(PLAIN_SETTLED_MAP, settledKey)
        ? PLAIN_SETTLED_MAP[settledKey]
        : PLAIN_SETTLED_MAP.adapting
      const starPosture = Array.isArray(latSnap?.visual?.posture) ? latSnap.visual.posture.map((x) => Math.round(finiteOr(x, 0) * 100)).join(',') : ''
      const starSeeds = Array.isArray(latSnap?.illuminatedSeeds) ? latSnap.illuminatedSeeds.map((s) => s?.label || '').join('|') : ''
      const starMemCount = Array.isArray(latSnap?.cosmos?.memories) ? latSnap.cosmos.memories.length : 0
      const starEchoCount = Array.isArray(latSnap?.cosmos?.echoes) ? latSnap.cosmos.echoes.length : 0
      const starfieldKey = `${totalTurns}:${settledKey}:${starPosture}:${starSeeds}:${totalFacts}:${starMemCount}:${starEchoCount}:${corePreviewText.slice(0, 64)}`

      dirtyRef._starParams = {
        key: starfieldKey,
        snap: latSnap || { turnCount: totalTurns, settledness: settledKey },
        corePreview: corePreviewText,
      }
      if (!dirtyRef._hudRefCb) {
        dirtyRef._hudRefCb = (node) => {
          dirtyRef._starHud = node
        }
      }
      if (!dirtyRef._canvasRefCb) {
        dirtyRef._canvasRefCb = (canvasEl) => {
          if (!canvasEl) {
            dirtyRef._starCtrl?.ctrl?.cleanup?.()
            dirtyRef._starCtrl = null
            dirtyRef._starCanvasEl = null
            return
          }
          dirtyRef._starCanvasEl = canvasEl
          const params = dirtyRef._starParams
          const cur = dirtyRef._starCtrl
          if (cur && cur.canvas === canvasEl && cur.key === params?.key) {
            cur.ctrl?.setActive?.(dirtyRef._activeTab === 'overview')
            cur.ctrl?.setExcited?.(Boolean(dirtyRef._collapseOpen))
            return
          }
          cur?.ctrl?.cleanup?.()
          const ctrl = mountStarfieldCanvas(
            canvasEl,
            () => dirtyRef._starHud ?? null,
            params?.snap ?? { turnCount: 0, settledness: 'adapting' },
            params?.corePreview ?? '',
            () => dirtyRef._activeTab === 'overview',
          )
          ctrl?.setExcited?.(Boolean(dirtyRef._collapseOpen))
          dirtyRef._starCtrl = { key: params?.key ?? '', canvas: canvasEl, ctrl }
        }
      }
      // 仅当同一 <canvas> 上的星图数据键真实变化时才重建（切页签 / 坍缩 / 起念 / 搜索绝不销毁重挂）
      if (dirtyRef._starCanvasEl && dirtyRef._starCtrl && dirtyRef._starCtrl.canvas === dirtyRef._starCanvasEl && dirtyRef._starCtrl.key !== starfieldKey) {
        dirtyRef._canvasRefCb(dirtyRef._starCanvasEl)
      }

      return h('div', { style: S.page },

        // ── 无相 · Arupa 统一视界 Hero 版头（双胶囊 + 紧凑遥测）────────────
        h(ArupaHeroBanner, {
          mode: draft.latentMode,
          devMode: draft.latentDevMode,
          jepa: jepaStatus,
          jepaEnabled: draft.jepaEnabled,
          layout: layoutName,
          turnCount: totalTurns,
          factCount: totalFacts,
          writable: ready && writable,
          jepaSaving: Boolean(wikiUi.jepaSaving),
          onToggleJepa: toggleJepa,
        }),

        // ── 4 页签标准导航栏 ────────────────────────────────────────────
        h('div', {
          role: 'tablist',
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: 18,
            borderBottom: '1px solid var(--dsw-alias-border-l1)',
            overflowX: 'auto',
          },
        },
        ...tabItems.map(([tid, tlabel]) => h('button', {
          key: `main-tab-${tid}`,
          type: 'button',
          role: 'tab',
          'aria-selected': activeTab === tid ? 'true' : 'false',
          onClick: () => selectMainTab(tid),
          style: {
            background: 'none',
            border: 'none',
            borderBottom: activeTab === tid ? '2px solid #5CE1E6' : '2px solid transparent',
            padding: '6px 0 8px',
            marginBottom: -1,
            cursor: 'pointer',
            fontSize: 12.5,
            fontWeight: activeTab === tid ? 600 : 500,
            color: activeTab === tid ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
            whiteSpace: 'nowrap',
            fontFamily: 'inherit',
          },
        }, tlabel)),
        ),

        notice?.jepa
          ? h('span', {
              style: String(notice.jepa).startsWith('保存失败') ? S.error : S.status,
            }, notice.jepa)
          : null,

        // ── Tab 1：观星与总览（3D 深空高维潜态星图 + 双标准按钮）──────────
        h('div', { style: { ...S.section, display: activeTab === 'overview' ? 'flex' : 'none', gap: 13 } },
          h('div', {
            style: {
              position: 'relative',
              width: '100%',
              borderRadius: 'var(--dsw-radius-lg, 12px)',
              border: '1px solid rgba(140, 178, 224, 0.22)',
              background: 'radial-gradient(circle at 50% 48%, #070D1B 0%, #03060D 66%, #010308 100%)',
              overflow: 'hidden',
            },
          },
          h('canvas', {
            ref: dirtyRef._canvasRefCb,
            role: 'img',
            'aria-label': '交互式 3D 深空高维球面与黑洞视界内核图',
            style: {
              width: '100%',
              height: 332,
              display: 'block',
              cursor: 'grab',
              touchAction: 'none',
              userSelect: 'none',
            },
          }),
          h('div', {
            ref: dirtyRef._hudRefCb,
            style: {
              position: 'absolute',
              left: 12,
              right: 12,
              bottom: 10,
              padding: '5px 10px',
              borderRadius: 8,
              background: 'rgba(6, 11, 22, 0.72)',
              border: '1px solid rgba(148, 163, 184, 0.18)',
              color: '#DBE8F8',
              fontSize: 11.5,
              lineHeight: '16px',
              pointerEvents: 'none',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            },
          }, '拖拽旋转 3D 纯潜态星穹 · 点击黑洞视界核激发磁星日冕 · 点触潜星揭晓隐藏记忆星座'),
          ),
          h('div', {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '8px 14px',
              fontSize: 11.5,
              color: 'var(--dsw-alias-label-secondary)',
            },
          },
          h('div', { style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px 14px' } },
            h('span', null, '● 黑洞视界核 = 长期性格底色（点击激发磁星日冕）'),
            h('span', null, '● 3D 星云球面 = 高维潜态分布（拖拽旋转）'),
            h('span', null, '✦ 亮星芒 = 性格信标与唤醒记忆（靠近即停）'),
          ),
          h('span', {
            style: {
              ...S.chip,
              background: 'rgba(92, 225, 230, 0.14)',
              border: '1px solid rgba(92, 225, 230, 0.32)',
              color: '#5CE1E6',
            },
          }, `${settledLabel} · 累计 ${totalTurns} 轮`),
          ),
          presenceView
            ? null
            : h('span', { style: S.hint }, '观星数据尚未就绪，插件挂载写入 stateDir 后重开本页即可加载完整天球。'),
          h('div', { style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 } },
            h('button', {
              type: 'button',
              style: {
                ...S.button,
                background: '#5CE1E6',
                color: '#071019',
              },
              onClick: toggleCollapse,
            }, collapseOpen ? '散去此刻快照' : '一键坍缩此刻状态'),
            obsPeekButton,
          ),
          renderCollapsePanel(),
          renderObsPeekPanel(),
        ),

        // ── Tab 2：白盒记忆库（按需挂载，保持首屏文本干净）──────────────
        activeTab === 'whitebox' ? renderWhiteboxTab() : null,

        // ── Tab 3：人格档案（CORE.md 预览 + 人格选择与详细设定）─────────
        h('div', { style: { ...S.section, display: activeTab === 'persona' ? 'flex' : 'none', gap: 14 } },
          h('div', { style: S.sectionHeader },
            h('h3', { style: S.sectionTitle }, '当前人格核心（IDENTITY/CORE.md）'),
            h('span', { style: S.hint }, hasHandwrittenCore ? '检测到手写人格文件：默认拒写保护，不会静默覆盖。' : '查看当前生效的人格设定与同级人格档案。'),
          ),
          hasV2Vault
            ? h('span', { style: S.error }, '检测到旧版 V2 VAULT 记忆目录：为避免新建 WIKI/ 遮蔽既有记忆，请先执行 V2 → V3 零损迁移。')
            : null,
          corePreviewText
            ? h('div', {
                style: {
                  margin: 0,
                  padding: '10px 12px',
                  borderRadius: 'var(--dsw-radius-md, 8px)',
                  background: 'var(--dsw-alias-bg-layer-3)',
                  border: '1px solid var(--dsw-alias-border-l1)',
                  maxHeight: 190,
                  overflowY: 'auto',
                  fontSize: 12.5,
                  lineHeight: '20px',
                  color: 'var(--dsw-alias-label-primary)',
                },
              }, ...renderSimpleMarkdown(corePreviewText))
            : h('span', { style: S.hint }, '尚未创建 IDENTITY/CORE.md，可通过下方「人格详细设定」生成初始模板。'),
          h('hr', { style: S.sep }),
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

        // ── Tab 4：运行与诊断（三宫格遥测 + 核心开关 + DSH 宿主扩展插槽）──
        h('div', { style: { ...S.section, display: activeTab === 'runtime' ? 'flex' : 'none', gap: 16 } },
          h('div', {
            style: {
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
              gap: 10,
            },
          },
          h('div', {
            style: {
              padding: '8px 10px',
              borderLeft: '2px solid var(--dsw-alias-border-l4)',
              background: 'var(--dsw-alias-bg-layer-3)',
              borderRadius: '0 6px 6px 0',
            },
          },
          h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, '宿主表面'),
          h('div', { style: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary)', marginTop: 2 } }, 'DSH (Cordis)'),
          ),
          h('div', {
            style: {
              padding: '8px 10px',
              borderLeft: '2px solid var(--dsw-alias-border-l4)',
              background: 'var(--dsw-alias-bg-layer-3)',
              borderRadius: '0 6px 6px 0',
            },
          },
          h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, '端侧语义模型'),
          h('div', { style: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary)', marginTop: 2 } }, formatJepaModelValue(jepaStatus, draft.jepaEnabled)),
          ),
          h('div', {
            style: {
              padding: '8px 10px',
              borderLeft: '2px solid var(--dsw-alias-border-l4)',
              background: 'var(--dsw-alias-bg-layer-3)',
              borderRadius: '0 6px 6px 0',
            },
          },
          h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' } }, '数据布局'),
          h('div', { style: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary)', marginTop: 2 } }, layoutName === 'v2' ? 'V2 VAULT/（可迁移至 V3）' : 'V3 WIKI/ 三域'),
          ),
          ),
          layoutName === 'v2'
            ? h('div', {
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 10,
                  padding: '10px 12px',
                  borderRadius: 'var(--dsw-radius-md, 8px)',
                  border: '1px solid rgba(232, 184, 109, 0.36)',
                  background: 'rgba(232, 184, 109, 0.08)',
                },
              },
              h('span', { style: S.hint }, '检测到旧版 V2 VAULT/ 目录：可在终端运行 arupa ui（可视化迁移）或 arupa migrate 执行整包备份 + V3 WIKI/ 零损原子迁移。'),
              h('button', {
                type: 'button',
                style: S.buttonQuiet,
                onClick: () => {
                  const cmd = 'arupa migrate'
                  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                    navigator.clipboard.writeText(cmd).catch(() => { copyTextFallback(cmd) })
                  } else {
                    copyTextFallback(cmd)
                  }
                  setNotice((cur) => ({ ...cur, latent: '已复制迁移命令：arupa migrate' }))
                },
              }, '复制 arupa migrate'),
              )
            : null,

          jepaStatus?.installed
            ? h('div', {
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '10px 12px',
                  borderRadius: 'var(--dsw-radius-md, 8px)',
                  border: '1px solid var(--dsw-alias-border-l1)',
                  background: 'var(--dsw-alias-bg-layer-3)',
                },
              },
              h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } },
                h('span', { style: { fontSize: 12.5, fontWeight: 500, color: 'var(--dsw-alias-label-primary)' } }, '启用 JEPA 端侧语用编码（关闭则自动无损回退 M3）'),
                h('span', { style: S.hint }, '与顶部胶囊开关实时同步；无需卸载运行包，关闭后立即回退纯代数 M3。'),
              ),
              h('button', {
                type: 'button',
                role: 'switch',
                'aria-checked': draft.jepaEnabled ? 'true' : 'false',
                'aria-label': draft.jepaEnabled ? '关闭 JEPA 并回退至 M3' : '开启 JEPA 端侧语义编码',
                disabled: !(ready && writable) || Boolean(wikiUi.jepaSaving),
                onClick: () => toggleJepa(!draft.jepaEnabled),
                style: {
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 999,
                  border: draft.jepaEnabled ? '1px solid rgba(52, 211, 153, 0.7)' : '1px solid var(--dsw-alias-border-l4)',
                  background: draft.jepaEnabled ? 'rgba(52, 211, 153, 0.16)' : 'var(--dsw-alias-bg-layer-2, transparent)',
                  color: 'var(--dsw-alias-label-primary)',
                  fontSize: 11.5,
                  fontWeight: 500,
                  cursor: (ready && writable && !wikiUi.jepaSaving) ? 'pointer' : 'not-allowed',
                  flexShrink: 0,
                  fontFamily: 'inherit',
                },
              },
              draft.jepaEnabled ? '已开启' : '已关闭 · M3',
              ),
              )
            : null,

          // 核心潜态与专注模式开关（保持 checkboxes[0] 为专注/Dev 模式）
          h('div', { style: S.section },
            h('div', { style: S.sectionHeader },
              h('h3', { style: S.sectionTitle }, '潜态运行开关'),
              h('span', { style: S.hint }, 'shadow 静默伴跑；active 接管潜态调度与无声联想。'),
            ),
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
              h('option', { value: 'shadow' }, 'Shadow · 静默观测（推荐，仅观测不干预）'),
              h('option', { value: 'active' }, 'Active · 活跃陪伴（记忆重排与显影生效）'),
              h('option', { value: 'off' }, 'Off · 暂停演进'),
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

          h('hr', { style: S.sep }),

          // 主动搭讪日常边界（保持 checkboxes[1], checkboxes[2]）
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
        ),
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
              key: 'dsh-arupa',
              inject: () => ({ configForm }),
            },
            makeSlotEntry(ctx, () => configForm),
          ))

        // 行详情页：宿主会注入 props.form；拿不到时退回同一份共享 form
        ctx.slots.inject('plugins.row.config', () =>
          ctx.slots.register(
            {
              name: 'plugins.row.config',
              key: 'dsh-arupa#arupa',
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
                  id: 'arupa-devmode-chip',
                  order: 100,
                  label: 'dev 协调',
                },
                makeDevModeChip(configForm),
              )
            } catch (err) {
              console.error('[dsh-arupa] dev 协调小标注册失败：', err)
              return undefined
            }
          })
        } catch (err) {
          console.error('[dsh-arupa] conversation.composer.dock 不可用，小标未注册：', err)
        }
      },
    }
  },
})
