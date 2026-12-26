/**
 * Arupa 3.1 跨 Agent 统一单文件 Web UI 模板（MCP App `SEP-1865` & `arupa ui` 共用）。
 *
 * 视觉与安全约束：
 *   - 零外网请求、零外部依赖、单文件 HTML（远低于 10 MiB 上限）；
 *   - 严格零 `innerHTML` 写入：所有动态内容与 Markdown 均经 `document.createElement` / `textContent` 安全构造；
 *   - 忠实复刻 DSH 成熟四层布局：深空星炬 Hero 版头 + 相态干涉星云环 + 极简底线四页签（观星与总览 / 白盒记忆库 / 人格与起念 / 运行与诊断）；
 *   - 自动绑定 MCP App 主题变量（`--color-*`），并自带深浅色 fallback 与手动切换；
 *   - `prefers-reduced-motion` 自动静止旋转/呼吸动画。
 */

export const DASHBOARD_RESOURCE_URI = 'ui://arupa/dashboard.html'
export const DASHBOARD_MIME_TYPE = 'text/html;profile=mcp-app'

export function renderDashboardHtml({ localMode = false } = {}) {
  const localBootScript = localMode
    ? '<script>window.__ARUPA_LOCAL__={apiPath:"/api/rpc"};</script>'
    : ''

  return String.raw`<!doctype html>
<html lang="zh-CN" data-theme="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>无相 · Arupa</title>
<style>
  :root, [data-theme="dark"] {
    --bg-primary: var(--color-background-primary, #0c111a);
    --bg-secondary: var(--color-background-secondary, #131a26);
    --bg-tertiary: var(--color-background-tertiary, #1a2333);
    --fg-primary: var(--color-text-primary, #e6edf5);
    --fg-secondary: var(--color-text-secondary, #93a4bc);
    --fg-muted: var(--color-text-tertiary, #6d7f98);
    --line: var(--color-border-primary, rgba(148, 163, 184, 0.2));
    --line-subtle: var(--color-border-secondary, rgba(148, 163, 184, 0.12));
    --accent: #5ce1e6;
    --accent-warm: #e8b86d;
    --accent-ink: #071019;
    --danger: #f87171;
    --ok: #34d399;
    --font-ui: var(--font-sans, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, -apple-system, sans-serif);
    --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    color-scheme: dark;
  }
  [data-theme="light"] {
    --bg-primary: var(--color-background-primary, #f7f8fb);
    --bg-secondary: var(--color-background-secondary, #ffffff);
    --bg-tertiary: var(--color-background-tertiary, #eef2f7);
    --fg-primary: var(--color-text-primary, #111827);
    --fg-secondary: var(--color-text-secondary, #4b5563);
    --fg-muted: var(--color-text-tertiary, #6b7280);
    --line: var(--color-border-primary, rgba(15, 23, 42, 0.14));
    --line-subtle: var(--color-border-secondary, rgba(15, 23, 42, 0.08));
    --accent: #0d9488;
    --accent-warm: #b45309;
    --accent-ink: #ffffff;
    --danger: #dc2626;
    --ok: #059669;
    color-scheme: light;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0;
    background: var(--bg-primary);
    color: var(--fg-primary);
    font-family: var(--font-ui);
    font-size: 13px;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
  }
  .shell {
    max-width: 820px;
    margin: 0 auto;
    padding: 14px 16px 28px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  /* Hero Banner */
  .hero {
    position: relative;
    overflow: hidden;
    border-radius: 12px;
    border: 1px solid rgba(92, 225, 230, 0.24);
    background: linear-gradient(128deg, #050810 0%, #081020 56%, #0c1528 100%);
    padding: 16px 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    color: #ebf2fa;
  }
  .hero-grid {
    position: absolute; inset: 0; pointer-events: none;
    background-image:
      linear-gradient(to right, rgba(143,165,196,0.045) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(143,165,196,0.04) 1px, transparent 1px);
    background-size: 48px 48px;
  }
  .hero-copy { position: relative; flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
  .hero-title-row { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px; }
  .hero-title { font-size: 19px; font-weight: 700; letter-spacing: -0.015em; color: #f0f6fc; margin: 0; }
  .hero-codename { font-size: 12px; color: #8fa5c4; }
  .hero-sub { font-size: 12px; color: #b4c8e2; max-width: 440px; }
  .hero-meta {
    display: flex; align-items: center; flex-wrap: wrap; gap: 7px;
    margin-top: 4px; padding-top: 8px;
    border-top: 1px solid rgba(143, 165, 196, 0.16);
    font-size: 11px; color: #a9bfd9;
  }
  .hero-pill {
    display: inline-flex; align-items: center; gap: 5px;
    padding: 2px 8px; border-radius: 999px;
    background: rgba(255,255,255,0.06);
    border: 1px solid rgba(255,255,255,0.12);
    color: #e6f1fa;
  }
  .dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; }
  .hero-svg { position: relative; flex-shrink: 0; width: 132px; height: 92px; display: block; }
  @media (max-width: 480px) { .hero-svg { display: none; } }

  /* Tabs */
  .nav-bar {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    border-bottom: 1px solid var(--line);
    flex-wrap: wrap;
  }
  .tabs { display: flex; gap: 16px; overflow-x: auto; }
  .tab-btn {
    background: none; border: none; border-bottom: 2px solid transparent;
    padding: 6px 0 8px; margin-bottom: -1px;
    cursor: pointer; font-family: inherit; font-size: 12.5px; font-weight: 500;
    color: var(--fg-secondary); white-space: nowrap;
  }
  .tab-btn[aria-selected="true"] {
    color: var(--fg-primary); font-weight: 600;
    border-bottom-color: var(--accent);
  }
  .nav-actions { display: flex; align-items: center; gap: 6px; padding-bottom: 4px; }

  /* Buttons & Inputs */
  .btn {
    font-family: inherit; font-size: 12px; font-weight: 500;
    padding: 5px 11px; border-radius: 7px; cursor: pointer;
    border: 1px solid var(--line);
    background: var(--bg-secondary); color: var(--fg-primary);
  }
  .btn:hover:not(:disabled) { border-color: var(--accent); }
  .btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .btn-primary {
    background: var(--accent); color: var(--accent-ink); border-color: transparent;
  }
  .btn-quiet { padding: 3px 8px; font-size: 11px; }
  .btn-danger { color: var(--danger); border-color: rgba(248, 113, 113, 0.35); }
  .btn:focus-visible, .input:focus-visible, .tab-btn:focus-visible {
    outline: 2px solid var(--accent); outline-offset: 2px;
  }
  .input, .textarea, .select {
    width: 100%; font-family: inherit; font-size: 12.5px;
    padding: 7px 10px; border-radius: 7px;
    border: 1px solid var(--line);
    background: var(--bg-secondary); color: var(--fg-primary);
  }
  .textarea { min-height: 68px; resize: vertical; line-height: 1.5; }

  /* Layout Sections */
  .panel { display: flex; flex-direction: column; gap: 14px; }
  .sec-head { display: flex; flex-direction: column; gap: 2px; }
  .sec-title { font-size: 13.5px; font-weight: 600; margin: 0; color: var(--fg-primary); }
  .hint { font-size: 11.5px; color: var(--fg-secondary); }
  .sep { height: 1px; background: var(--line-subtle); border: none; margin: 2px 0; }
  .obs-grid { display: grid; grid-template-columns: minmax(220px, 1fr) minmax(0, 1.15fr); gap: 18px; align-items: start; }
  .wiki-grid { display: grid; grid-template-columns: minmax(150px, 210px) minmax(0, 1fr); gap: 14px; align-items: start; }
  .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media (max-width: 560px) {
    .obs-grid, .wiki-grid, .two-col { grid-template-columns: 1fr; }
    .wiki-list { border-right: none !important; padding-right: 0 !important; border-bottom: 1px solid var(--line-subtle); padding-bottom: 10px; max-height: 180px !important; }
  }

  /* Nebula Observatory */
  .nebula-box {
    background: radial-gradient(circle at 50% 45%, #101b33 0%, #070c17 68%, #050810 100%);
    border-radius: 10px; border: 1px solid rgba(92, 225, 230, 0.22);
    padding: 12px 10px 10px;
    display: flex; flex-direction: column; align-items: center; gap: 8px;
  }
  .nebula-svg { width: 100%; max-width: 244px; height: auto; display: block; overflow: visible; }
  .chip-row { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip {
    display: inline-flex; align-items: center; gap: 4px;
    padding: 2px 8px; border-radius: 999px; font-size: 11px;
    background: var(--bg-tertiary); color: var(--fg-secondary);
    border: 1px solid var(--line-subtle);
  }
  .chip-cyan { background: rgba(92, 225, 230, 0.14); border-color: rgba(92, 225, 230, 0.3); color: #d2fcfd; }
  .chip-gold { background: rgba(232, 184, 109, 0.12); border-color: rgba(232, 184, 109, 0.28); color: #f5e4be; }
  .chip-btn { cursor: pointer; font-family: inherit; }
  .chip-btn[aria-pressed="true"] { border-color: var(--accent); color: var(--fg-primary); font-weight: 600; }

  .quote {
    margin: 0; padding-left: 11px;
    border-left: 2px solid var(--accent);
    color: var(--fg-primary); line-height: 1.6;
  }
  .axes-grid {
    display: grid; grid-template-columns: 1fr 1fr; gap: 7px 12px;
    padding-top: 8px; border-top: 1px solid var(--line-subtle);
  }
  .axis-label { font-size: 11px; color: var(--fg-secondary); }
  .axis-val { font-size: 12px; color: var(--fg-primary); }

  /* Manas & Whitebox */
  .manas-item {
    padding: 8px 0 8px 11px;
    border-left: 2px solid var(--line);
    display: flex; flex-direction: column; gap: 3px;
  }
  .wiki-list {
    max-height: 360px; overflow-y: auto;
    display: flex; flex-direction: column; gap: 2px;
    padding-right: 8px; border-right: 1px solid var(--line-subtle);
  }
  .wiki-item {
    text-align: left; border: none; border-left: 2px solid transparent;
    background: transparent; padding: 6px 8px; border-radius: 0 6px 6px 0;
    cursor: pointer; font-family: inherit; display: flex; flex-direction: column; gap: 1px;
  }
  .wiki-item[aria-current="true"] {
    border-left-color: var(--accent); background: var(--bg-tertiary);
  }
  .wiki-item-title { font-size: 12px; font-weight: 500; color: var(--fg-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wiki-item-sub { font-size: 10.5px; color: var(--fg-muted); }
  .reader { max-height: 380px; overflow-y: auto; padding-right: 4px; font-size: 12.5px; line-height: 1.65; }
  .reader-head {
    display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px;
    padding-bottom: 6px; margin-bottom: 8px; border-bottom: 1px solid var(--line-subtle);
  }
  .mono { font-family: var(--font-mono); font-size: 11px; color: var(--fg-secondary); }
  .md-h { margin: 10px 0 4px; font-weight: 600; color: var(--fg-primary); }
  .md-p { margin: 4px 0 7px; }
  .md-pre {
    margin: 6px 0; padding: 9px 11px; border-radius: 6px;
    background: var(--bg-tertiary); border: 1px solid var(--line-subtle);
    font-family: var(--font-mono); font-size: 11.5px; overflow-x: auto; white-space: pre-wrap;
  }
  .md-code {
    padding: 1px 4px; border-radius: 4px;
    background: var(--bg-tertiary); border: 1px solid var(--line-subtle);
    font-family: var(--font-mono); font-size: 0.9em;
  }

  /* Facts */
  .fact-row {
    padding: 8px 10px;
    border-left: 2px solid var(--line);
    background: var(--bg-secondary);
    border-radius: 0 6px 6px 0;
    display: flex; flex-direction: column; gap: 3px;
  }
  .fact-row.pinned { border-left-color: var(--accent-warm); }
  .fact-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 11px; color: var(--fg-secondary); }
  .fact-body { font-size: 12.5px; color: var(--fg-primary); }
  .fact-quote { font-size: 11px; color: var(--fg-muted); }

  /* Forms & Toggles */
  .field { display: flex; flex-direction: column; gap: 4px; }
  .field-label { font-size: 11.5px; font-weight: 500; color: var(--fg-secondary); }
  .toggle-list { display: flex; flex-direction: column; border-top: 1px solid var(--line-subtle); }
  .toggle-row {
    display: flex; align-items: flex-start; gap: 9px;
    padding: 9px 2px; border-bottom: 1px solid var(--line-subtle);
    cursor: pointer;
  }
  .status-banner {
    padding: 7px 10px; border-radius: 7px; font-size: 12px;
    background: var(--bg-tertiary); border: 1px solid var(--line); color: var(--fg-primary);
  }
  .status-banner.err { border-color: rgba(248, 113, 113, 0.45); color: var(--danger); }
  .status-banner.ok { border-color: rgba(52, 211, 153, 0.4); color: var(--ok); }
  .kv-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
  .kv-cell { padding: 8px 10px; border-left: 2px solid var(--line); background: var(--bg-secondary); border-radius: 0 6px 6px 0; }
  .kv-k { font-size: 11px; color: var(--fg-secondary); }
  .kv-v { font-size: 13px; font-weight: 600; color: var(--fg-primary); margin-top: 2px; }

  @media (prefers-reduced-motion: reduce) {
    svg animate, svg animateTransform { display: none; }
  }
</style>
</head>
<body>
<div class="shell" id="app"></div>
__ARUPA_LOCAL_BOOT__
<script>
(function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var LOCAL_CFG = window.__ARUPA_LOCAL__ || null;
  var localToken = '';
  if (LOCAL_CFG) {
    try {
      var hash = String(location.hash || '');
      var m = /[#&]token=([0-9a-fA-F]{16,128})/.exec(hash);
      if (m) {
        localToken = m[1];
        history.replaceState(null, '', location.pathname + location.search);
      }
    } catch (_e) {}
  }

  var state = {
    tab: 'overview',
    wikiSub: 'wiki',
    wikiFolder: 'ALL',
    factBand: 'all',
    factQuery: '',
    loading: true,
    notice: null,
    noticeKind: '',
    view: null,
    theme: document.documentElement.getAttribute('data-theme') || 'dark',
    hostCaps: {},
    pendingGenesis: { userName: '', assistantName: '', selfDescription: '', coreTraits: '', tone: '', taboos: '', overwriteWithBackup: false },
    pendingSettings: null,
  };

  var rpcId = 1;
  var pendingRpc = new Map();
  var initialized = false;

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === 'className') node.className = String(v);
        else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
        else if (k.indexOf('on') === 0 && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'value') node[k] = v;
        else node.setAttribute(k, v === true ? '' : String(v));
      }
    }
    if (children !== undefined && children !== null) {
      var arr = Array.isArray(children) ? children : [children];
      for (var j = 0; j < arr.length; j++) {
        var c = arr[j];
        if (c === null || c === undefined || c === false) continue;
        node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
      }
    }
    return node;
  }

  function svgEl(tag, attrs, children) {
    var node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var v = attrs[k];
        if (v === null || v === undefined) continue;
        node.setAttribute(k, String(v));
      }
    }
    if (children) {
      var arr = Array.isArray(children) ? children : [children];
      for (var j = 0; j < arr.length; j++) {
        if (arr[j]) node.appendChild(arr[j]);
      }
    }
    return node;
  }

  function applyTheme(theme) {
    if (theme !== 'dark' && theme !== 'light') return;
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.colorScheme = theme;
  }

  function applyHostVars(vars) {
    if (!vars || typeof vars !== 'object') return;
    var keys = Object.keys(vars);
    for (var i = 0; i < keys.length; i++) {
      var v = vars[keys[i]];
      if (typeof v === 'string') document.documentElement.style.setProperty(keys[i], v);
    }
  }

  function setNotice(msg, kind) {
    state.notice = msg || null;
    state.noticeKind = kind || '';
    render();
  }

  function postHost(msg) {
    try { window.parent.postMessage(msg, '*'); } catch (_e) {}
  }

  function sendHostRequest(method, params) {
    return new Promise(function (resolve, reject) {
      var id = rpcId++;
      pendingRpc.set(id, { resolve: resolve, reject: reject });
      postHost({ jsonrpc: '2.0', id: id, method: method, params: params || {} });
      setTimeout(function () {
        if (pendingRpc.has(id)) {
          pendingRpc.delete(id);
          reject(new Error('timeout'));
        }
      }, 15000);
    });
  }

  async function callUiAction(action, params) {
    if (LOCAL_CFG) {
      var resp = await fetch(LOCAL_CFG.apiPath, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Arupa-UI-Token': localToken,
        },
        body: JSON.stringify({ action: action, params: params || {} }),
      });
      var data = await resp.json();
      if (!resp.ok) return { ok: false, error: data.error || ('HTTP ' + resp.status) };
      return data;
    }
    var rpcRes = await sendHostRequest('tools/call', {
      name: 'arupa_ui_action',
      arguments: Object.assign({ action: action }, params || {}),
    });
    if (rpcRes && rpcRes.structuredContent) return rpcRes.structuredContent;
    if (rpcRes && rpcRes.isError) return { ok: false, error: (rpcRes.content && rpcRes.content[0] && rpcRes.content[0].text) || '调用失败' };
    return { ok: false, error: '未收到结构化响应' };
  }

  function attachContext(label, text) {
    if (LOCAL_CFG || !state.hostCaps || !state.hostCaps.updateModelContext) {
      setNotice('当前宿主不支持附加对话上下文。', '');
      return;
    }
    sendHostRequest('ui/update-model-context', {
      content: [{
        type: 'text',
        text: text,
        _meta: { 'com.google.antigravity/ui': { label: label } },
      }],
    }).then(function () {
      setNotice('已附加至下一条对话：' + label, 'ok');
    }).catch(function () {
      setNotice('附加失败，宿主未接受上下文。', 'err');
    });
  }

  function ingestView(view) {
    if (!view || typeof view !== 'object') return;
    state.view = view;
    state.loading = false;
    var cfg = view.persona && view.persona.config;
    if (cfg && !state.pendingSettings) {
      state.pendingSettings = JSON.parse(JSON.stringify(cfg));
    }
    if (cfg && !state.pendingGenesis.userName && !state.pendingGenesis.assistantName) {
      state.pendingGenesis.userName = cfg.userName || '用户';
      state.pendingGenesis.assistantName = cfg.assistantName || '助手';
    }
    render();
  }

  async function reloadState(extraParams) {
    state.loading = true;
    render();
    try {
      var res = await callUiAction('load_state', Object.assign({
        band: state.factBand,
        query: state.factQuery,
      }, extraParams || {}));
      if (res && res.ok && res.view) {
        state.pendingSettings = null;
        ingestView(res.view);
      } else {
        state.loading = false;
        setNotice((res && res.error) || '加载状态失败', 'err');
      }
    } catch (e) {
      state.loading = false;
      setNotice('连接宿主失败：' + String(e && e.message || e), 'err');
    }
  }

  function renderInlineMd(line) {
    var frag = document.createDocumentFragment();
    var re = /(\*\*[^*]+\*\*|\x60[^\x60]+\x60)/g;
    var last = 0;
    var m;
    while ((m = re.exec(line)) !== null) {
      if (m.index > last) frag.appendChild(document.createTextNode(line.slice(last, m.index)));
      var tok = m[0];
      if (tok.slice(0, 2) === '**' && tok.slice(-2) === '**') {
        frag.appendChild(el('strong', null, tok.slice(2, -2)));
      } else {
        frag.appendChild(el('code', { className: 'md-code' }, tok.slice(1, -1)));
      }
      last = m.index + tok.length;
    }
    if (last < line.length) frag.appendChild(document.createTextNode(line.slice(last)));
    return frag;
  }

  function renderMarkdown(raw) {
    var wrap = el('div');
    var lines = String(raw || '').split(/\r?\n/);
    var i = 0;
    while (i < lines.length) {
      var t = lines[i].trim();
      if (!t) { i++; continue; }
      if (t.indexOf('\x60\x60\x60') === 0) {
        var code = [];
        i++;
        while (i < lines.length && lines[i].trim().indexOf('\x60\x60\x60') !== 0) {
          code.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        wrap.appendChild(el('pre', { className: 'md-pre' }, code.join('\n')));
        continue;
      }
      if (/^---+$/.test(t) || /^\*\*\*+$/.test(t)) {
        wrap.appendChild(el('hr', { className: 'sep' }));
        i++;
        continue;
      }
      var hm = /^(#{1,3})\s+(.+)$/.exec(t);
      if (hm) {
        var hNode = el('div', { className: 'md-h', style: { fontSize: hm[1].length === 1 ? '14.5px' : '13px' } });
        hNode.appendChild(renderInlineMd(hm[2]));
        wrap.appendChild(hNode);
        i++;
        continue;
      }
      if (t.charAt(0) === '>') {
        var qs = [];
        while (i < lines.length && lines[i].trim().charAt(0) === '>') {
          qs.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        var bq = el('blockquote', { className: 'quote' });
        bq.appendChild(renderInlineMd(qs.join(' ')));
        wrap.appendChild(bq);
        continue;
      }
      if (/^[-*+]\s+/.test(t)) {
        var ul = el('ul', { style: { margin: '4px 0 8px', paddingLeft: '18px' } });
        while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
          var li = el('li');
          li.appendChild(renderInlineMd(lines[i].trim().replace(/^[-*+]\s+/, '')));
          ul.appendChild(li);
          i++;
        }
        wrap.appendChild(ul);
        continue;
      }
      var p = el('p', { className: 'md-p' });
      p.appendChild(renderInlineMd(t));
      wrap.appendChild(p);
      i++;
    }
    return wrap;
  }

  function buildHero(hdr) {
    var mode = hdr.latentMode || 'active';
    var modeText = mode === 'active' ? 'Active 接管' : (mode === 'off' ? 'Off 静止' : 'Shadow 伴跑');
    var modeColor = mode === 'active' ? '#5ce1e6' : (mode === 'off' ? '#6b7a90' : '#e8b86d');
    var jepa = hdr.jepa || {};
    var jepaText = jepa.mode === 'jepa-onnx' ? 'JEPA-ONNX 就绪' : (jepa.mode === 'jepa-ready' ? 'JEPA 包就绪' : 'M3 回退');
    var jepaColor = jepa.mode === 'jepa-onnx' || jepa.mode === 'jepa-ready' ? '#34d399' : '#e8b86d';

    var heroSvg = svgEl('svg', { viewBox: '0 0 180 128', class: 'hero-svg', role: 'img', 'aria-label': '无相 Arupa 星炬版头' }, [
      svgEl('defs', null, [
        svgEl('radialGradient', { id: 'h-core', cx: '50%', cy: '50%', r: '50%' }, [
          svgEl('stop', { offset: '0%', 'stop-color': '#fffef8', 'stop-opacity': '1' }),
          svgEl('stop', { offset: '28%', 'stop-color': '#ffe6a8', 'stop-opacity': '0.84' }),
          svgEl('stop', { offset: '60%', 'stop-color': '#5ce1e6', 'stop-opacity': '0.26' }),
          svgEl('stop', { offset: '100%', 'stop-color': '#070b14', 'stop-opacity': '0' }),
        ]),
        svgEl('linearGradient', { id: 'h-bl', x1: '100%', y1: '50%', x2: '0%', y2: '50%' }, [
          svgEl('stop', { offset: '0%', 'stop-color': '#a8f7fc', 'stop-opacity': '0.78' }),
          svgEl('stop', { offset: '100%', 'stop-color': '#5ce1e6', 'stop-opacity': '0' }),
        ]),
        svgEl('linearGradient', { id: 'h-br', x1: '0%', y1: '50%', x2: '100%', y2: '50%' }, [
          svgEl('stop', { offset: '0%', 'stop-color': '#ffe7ad', 'stop-opacity': '0.82' }),
          svgEl('stop', { offset: '100%', 'stop-color': '#f2c16b', 'stop-opacity': '0' }),
        ]),
      ]),
      svgEl('g', { transform: 'translate(90 64)' }, [
        svgEl('circle', { r: '44', fill: 'none', stroke: '#8fa5c4', 'stroke-opacity': '0.28', 'stroke-width': '0.9', 'stroke-dasharray': '2 4.5' }),
        svgEl('path', { d: 'M -34 28 A 44 44 0 0 0 34 28', fill: 'none', stroke: '#f2c16b', 'stroke-width': '1.7', 'stroke-linecap': 'round' }),
        svgEl('g', { transform: 'translate(0 -12)' }, [
          svgEl('polygon', { points: '0,0 -74,-16 -74,10', fill: 'url(#h-bl)' }),
          svgEl('polygon', { points: '0,0 74,-16 74,10', fill: 'url(#h-br)' }),
          svgEl('line', { x1: '-66', y1: '0', x2: '66', y2: '0', stroke: '#fff4d8', 'stroke-opacity': '0.5', 'stroke-width': '1' }),
        ]),
        svgEl('polygon', { points: '-8,-2 8,-2 15,30 -15,30', fill: '#16253e', stroke: '#e8b86d', 'stroke-opacity': '0.72', 'stroke-width': '1.1', 'stroke-linejoin': 'round' }),
        svgEl('rect', { x: '-19', y: '30', width: '38', height: '3.6', rx: '1.8', fill: '#e8b86d', 'fill-opacity': '0.78' }),
        svgEl('g', { transform: 'translate(0 -12)' }, [
          svgEl('circle', { r: '22', fill: 'url(#h-core)' }),
          svgEl('polygon', { points: '0,-10 9,0 0,10 -9,0', fill: '#0f1c32', 'fill-opacity': '0.78', stroke: '#ffe6a8', 'stroke-width': '1.1' }),
          svgEl('circle', { r: '4.5', fill: '#fffef8' }),
        ]),
        svgEl('g', null, [
          svgEl('animateTransform', { attributeName: 'transform', type: 'rotate', from: '0', to: '360', dur: '34s', repeatCount: 'indefinite' }),
          svgEl('circle', { cx: '44', cy: '0', r: '1.5', fill: '#5ce1e6', opacity: '0.88' }),
          svgEl('circle', { cx: '-44', cy: '0', r: '1.2', fill: '#ffe6a8', opacity: '0.8' }),
        ]),
      ]),
    ]);

    return el('header', { className: 'hero' }, [
      el('div', { className: 'hero-grid' }),
      el('div', { className: 'hero-copy' }, [
        el('div', { className: 'hero-title-row' }, [
          el('h1', { className: 'hero-title' }, hdr.title || '无相 · Arupa'),
          el('span', { className: 'hero-codename' }, hdr.codename || '星炬 / Pharos'),
        ]),
        el('div', { className: 'hero-sub' }, '跨生态近零上下文人格记忆引擎 · 1024D 潜态流形、1 核 3 域白盒记忆与观测者透镜。'),
        el('div', { className: 'hero-meta' }, [
          el('span', { className: 'hero-pill' }, [el('span', { className: 'dot', style: { background: modeColor } }), modeText]),
          el('span', { className: 'hero-pill' }, [el('span', { className: 'dot', style: { background: jepaColor } }), jepaText]),
          el('span', null, String(hdr.layout || 'v3').toUpperCase() + ' · 轮次 ' + String(hdr.turnCount || 0) + ' · 记忆 ' + String(hdr.factCount || 0)),
        ]),
      ]),
      heroSvg,
    ]);
  }

  function buildHarmonicPath(posture, dispersion, baseR, ampScale, phaseOffset, steps) {
    var PHASES = [0.2, 1.35, 2.5, 3.65, 4.8, 5.95];
    var WEIGHTS = [11, 9, 7.6, 6.2, 5, 4];
    var pts = [];
    var c = 140;
    for (var i = 0; i < steps; i++) {
      var theta = (Math.PI * 2 * i) / steps;
      var mod = 0;
      for (var k = 0; k < 6; k++) {
        var pk = Math.max(-1, Math.min(1, Number(posture[k]) || 0));
        var dk = Math.max(0, Math.min(1, Number(dispersion[k]) || 0.45));
        mod += (WEIGHTS[k] * pk + 3.4 * (dk - 0.35)) * ampScale * Math.cos((k + 1) * theta + PHASES[k] + phaseOffset);
      }
      var r = Math.max(24, Math.min(118, baseR + mod));
      pts.push((i === 0 ? 'M ' : 'L ') + (c + r * Math.cos(theta)).toFixed(1) + ' ' + (c + r * Math.sin(theta)).toFixed(1));
    }
    return pts.join(' ') + ' Z';
  }

  function buildNebulaSvg(snap) {
    var v = snap.visual || {};
    var posture = Array.isArray(v.posture) ? v.posture : [0, 0, 0, 0, 0, 0];
    var dispersion = Array.isArray(v.dispersion) ? v.dispersion : [0.45, 0.45, 0.45, 0.45, 0.45, 0.45];
    var spectrum = Array.isArray(v.spectrum) ? v.spectrum : [];
    var settled = snap.settledness || 'adapting';
    var breathDur = settled === 'settled' ? '11s' : (settled === 'fluid' ? '5.2s' : '7.8s');
    var orbitDur = settled === 'settled' ? '64s' : (settled === 'fluid' ? '32s' : '46s');
    var coronaDur = settled === 'settled' ? '84s' : (settled === 'fluid' ? '44s' : '62s');
    var settledMap = { settled: '澄明定相', adapting: '柔顺演化', fluid: '开放流变' };
    var settledLabel = settledMap[settled] || '柔顺演化';
    var avgSigma = dispersion.reduce(function (a, b) { return a + (Number(b) || 0.45); }, 0) / 6;
    var gain = Math.max(0.62, Math.min(1.55, 0.68 + avgSigma * 0.92));

    var ticks = [];
    for (var i = 0; i < 36; i++) {
      var ang = (Math.PI * 2 * i) / 36 - Math.PI / 2;
      var card = i % 9 === 0;
      var maj = i % 3 === 0;
      var r1 = card ? 116 : (maj ? 119 : 120.5);
      var r2 = card ? 126.5 : (maj ? 124.5 : 123);
      ticks.push(svgEl('line', {
        x1: (140 + r1 * Math.cos(ang)).toFixed(1), y1: (140 + r1 * Math.sin(ang)).toFixed(1),
        x2: (140 + r2 * Math.cos(ang)).toFixed(1), y2: (140 + r2 * Math.sin(ang)).toFixed(1),
        stroke: card ? '#e8b86d' : '#8fa5c4', 'stroke-width': card ? '1.25' : '0.75',
        'stroke-opacity': card ? '0.68' : (maj ? '0.32' : '0.16'),
      }));
    }

    var rays = [];
    for (var j = 0; j < 32; j++) {
      var a = (Math.PI * 2 * j) / 32 - Math.PI / 2;
      var e = Math.max(0, Math.min(1, Number(spectrum[j % Math.max(1, spectrum.length)]) || 0.12));
      var rOut = 94 + e * 24;
      rays.push(svgEl('line', {
        x1: (140 + 90 * Math.cos(a)).toFixed(1), y1: (140 + 90 * Math.sin(a)).toFixed(1),
        x2: (140 + rOut * Math.cos(a)).toFixed(1), y2: (140 + rOut * Math.sin(a)).toFixed(1),
        stroke: j % 4 === 0 ? '#e8b86d' : '#5ce1e6',
        'stroke-width': e > 0.45 ? '1.45' : '0.9', 'stroke-opacity': (0.16 + e * 0.65).toFixed(2),
        'stroke-linecap': 'round',
      }));
    }

    var seed = 0x9e3779b9;
    for (var s = 0; s < 6; s++) seed = Math.imul(seed ^ (Math.round((Number(posture[s]) || 0) * 997) & 0xffff), 0x85ebca6b) >>> 0;
    var stars = [];
    for (var k = 0; k < 16; k++) {
      seed = (seed + 0x6d2b79f5) >>> 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      var u1 = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      seed = (seed + 0x6d2b79f5) >>> 0;
      var u2 = (seed >>> 0) / 4294967296;
      var sa = u1 * Math.PI * 2;
      var sd = 104 + u2 * 30;
      stars.push(svgEl('circle', {
        cx: (140 + Math.cos(sa) * sd).toFixed(1), cy: (140 + Math.sin(sa) * sd).toFixed(1),
        r: k % 3 === 0 ? '1.2' : '0.75', fill: k % 3 === 0 ? '#fff0c8' : '#d2fcfd', 'fill-opacity': '0.55',
      }));
    }

    var outerPath = buildHarmonicPath(posture, dispersion, 76 + avgSigma * 12, 1.16 * gain, 0, 72);
    var midPath = buildHarmonicPath(posture, dispersion, 62, 0.9 * gain, 0.72, 72);
    var innerPath = buildHarmonicPath(posture, dispersion, 47, 0.66, 1.38, 60);
    var ghostPath = Array.isArray(v.prevPosture) && v.prevPosture.length === 6
      ? buildHarmonicPath(v.prevPosture, dispersion, 67, 0.86, 0.35, 60)
      : null;

    var ringGroupChildren = [
      ghostPath ? svgEl('path', { d: ghostPath, fill: 'none', stroke: '#94a3b8', 'stroke-width': '1', 'stroke-dasharray': '3 5', 'stroke-opacity': '0.42' }) : null,
      svgEl('path', { d: outerPath, fill: '#5ce1e6', 'fill-opacity': '0.08', stroke: '#5ce1e6', 'stroke-width': '1.6', 'stroke-opacity': '0.62' }, [
        svgEl('animate', { attributeName: 'stroke-opacity', values: '0.35;0.76;0.35', dur: breathDur, repeatCount: 'indefinite' }),
      ]),
      svgEl('path', { d: midPath, fill: 'none', stroke: '#e8b86d', 'stroke-width': '1.4', 'stroke-opacity': '0.84' }),
      svgEl('path', { d: innerPath, fill: '#5ce1e6', 'fill-opacity': '0.12', stroke: '#d2fcfd', 'stroke-width': '1.4', 'stroke-opacity': '0.82' }),
      svgEl('animateTransform', { attributeName: 'transform', type: 'rotate', from: '0 140 140', to: '360 140 140', dur: orbitDur, repeatCount: 'indefinite' }),
    ];

    var svg = svgEl('svg', { viewBox: '0 0 280 280', class: 'nebula-svg', role: 'img', 'aria-label': '相态干涉星云环（' + settledLabel + '）' }, [
      svgEl('defs', null, [
        svgEl('radialGradient', { id: 'n-bloom', cx: '50%', cy: '50%', r: '50%' }, [
          svgEl('stop', { offset: '0%', 'stop-color': '#5ce1e6', 'stop-opacity': '0.3' }),
          svgEl('stop', { offset: '42%', 'stop-color': '#7b6cf6', 'stop-opacity': '0.16' }),
          svgEl('stop', { offset: '100%', 'stop-color': '#050810', 'stop-opacity': '0' }),
        ]),
      ]),
      svgEl('circle', { cx: '140', cy: '140', r: '128', fill: 'url(#n-bloom)' }),
      svgEl('g', null, stars),
      svgEl('circle', { cx: '140', cy: '140', r: '122', fill: 'none', stroke: '#8fa5c4', 'stroke-opacity': '0.16', 'stroke-width': '0.85' }),
      svgEl('circle', { cx: '140', cy: '140', r: '90', fill: 'none', stroke: '#5ce1e6', 'stroke-opacity': '0.12', 'stroke-width': '0.7', 'stroke-dasharray': '2 5' }),
      svgEl('g', null, ticks),
      svgEl('ellipse', { cx: '140', cy: '140', rx: '114', ry: '34', transform: 'rotate(-24 140 140)', fill: 'none', stroke: '#5ce1e6', 'stroke-opacity': '0.22', 'stroke-width': '0.9', 'stroke-dasharray': '4 6' }),
      svgEl('g', null, rays.concat([svgEl('animateTransform', { attributeName: 'transform', type: 'rotate', from: '360 140 140', to: '0 140 140', dur: coronaDur, repeatCount: 'indefinite' })])),
      svgEl('g', null, ringGroupChildren),
      svgEl('circle', { cx: '140', cy: '140', r: '15', fill: '#060a14', stroke: 'rgba(210,252,253,0.3)', 'stroke-width': '0.9' }),
      svgEl('line', { x1: '132', y1: '140', x2: '148', y2: '140', stroke: '#ebf9fc', 'stroke-opacity': '0.68', 'stroke-width': '0.85' }),
      svgEl('line', { x1: '140', y1: '132', x2: '140', y2: '148', stroke: '#ebf9fc', 'stroke-opacity': '0.68', 'stroke-width': '0.85' }),
      svgEl('circle', { cx: '140', cy: '140', r: '3.1', fill: '#ffffff' }, [
        svgEl('animate', { attributeName: 'r', values: '2.4;4.0;2.4', dur: breathDur, repeatCount: 'indefinite' }),
      ]),
    ]);

    var seeds = Array.isArray(snap.illuminatedSeeds) ? snap.illuminatedSeeds : [];
    var tags = [el('span', { className: 'chip chip-cyan' }, settledLabel)];
    for (var m = 0; m < Math.min(4, seeds.length); m++) {
      if (seeds[m] && seeds[m].label) tags.push(el('span', { className: 'chip chip-gold' }, seeds[m].label));
    }
    return el('div', { className: 'nebula-box' }, [svg, el('div', { className: 'chip-row', style: { justifyContent: 'center' } }, tags)]);
  }

  function renderOverview() {
    var obs = state.view.observatory || {};
    if (obs.restricted) {
      return el('section', { className: 'panel' }, [
        el('div', { className: 'sec-head' }, [
          el('h2', { className: 'sec-title' }, '星炬观星台'),
          el('span', { className: 'hint' }, obs.hint || '当前视角无权查看潜态观星。'),
        ]),
      ]);
    }
    var snap = obs.snapshot || {};
    var manas = Array.isArray(obs.manas) ? obs.manas : [];
    var axes = Array.isArray(snap.axes) ? snap.axes : [];

    var rightChildren = [
      el('div', { className: 'sec-title', style: { fontSize: '12.5px' } }, '文字显影对照'),
      snap.orientationSummary ? el('div', { className: 'hint' }, snap.orientationSummary) : null,
      snap.dwellingText ? el('blockquote', { className: 'quote' }, snap.dwellingText) : el('div', { className: 'hint' }, '尚未沉淀对话潜态。'),
      axes.length ? el('div', { className: 'axes-grid' }, axes.map(function (ax) {
        return el('div', null, [
          el('div', { className: 'axis-label' }, ax.label),
          el('div', { className: 'axis-val' }, ax.qualitative),
        ]);
      })) : null,
      el('div', { className: 'chip-row', style: { paddingTop: '6px' } }, [
        el('button', {
          type: 'button', className: 'btn',
          onClick: function () {
            if (!obs.journalMarkdown || !navigator.clipboard) {
              setNotice('当前环境无剪贴板权限。', '');
              return;
            }
            navigator.clipboard.writeText(obs.journalMarkdown).then(function () {
              setNotice('已复制纯净 Markdown「共在手记」。', 'ok');
            }).catch(function () {
              setNotice('复制被浏览器或宿主拒绝。', 'err');
            });
          },
        }, '复制共在手记'),
      ]),
    ];

    return el('section', { className: 'panel' }, [
      el('div', { className: 'sec-head' }, [
        el('h2', { className: 'sec-title' }, '共在显影与潜态观星'),
        el('span', { className: 'hint' }, '0 显存潜态流形与只读单向显影；相层永不打分。'),
      ]),
      el('div', { className: 'obs-grid' }, [
        buildNebulaSvg(snap),
        el('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, rightChildren),
      ]),
      el('hr', { className: 'sep' }),
      el('div', { className: 'sec-head' }, [
        el('h3', { className: 'sec-title', style: { fontSize: '12.5px' } }, '5 天末那识几何沉淀'),
        el('span', { className: 'hint' }, '纯 CPU 自动沉淀慢态方向，零额外模型调用。'),
      ]),
      manas.length
        ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } }, manas.slice(0, 4).map(function (c) {
            return el('div', { className: 'manas-item' }, [
              el('strong', { style: { fontSize: '12px' } }, c.date + (c.evolutionAnchor ? '  ' + c.evolutionAnchor : '')),
              c.totalObservation ? el('span', { className: 'hint' }, c.totalObservation) : null,
            ]);
          }))
        : el('span', { className: 'hint' }, '暂无已归档的 5 天周期记录。'),
    ]);
  }

  function renderWhitebox() {
    var wb = state.view.whitebox || {};
    var wiki = wb.wiki || { docs: [], folders: [], activeDoc: null };
    var facts = wb.facts || { counts: {}, items: [] };
    var writable = Boolean(state.view.header && state.view.header.writable);
    var canCtx = !LOCAL_CFG && state.hostCaps && state.hostCaps.updateModelContext;

    var subBar = el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' } }, [
      el('div', { className: 'chip-row' }, [
        el('button', { type: 'button', className: 'chip chip-btn', 'aria-pressed': state.wikiSub === 'wiki', onClick: function () { state.wikiSub = 'wiki'; render(); } }, 'WIKI 白盒档案 (' + (wiki.docCount || 0) + ')'),
        el('button', { type: 'button', className: 'chip chip-btn', 'aria-pressed': state.wikiSub === 'facts', onClick: function () { state.wikiSub = 'facts'; render(); } }, '事实记忆 SQLite (' + (facts.totalCurrent || 0) + ')'),
      ]),
    ]);

    if (state.wikiSub === 'wiki') {
      var docs = wiki.docs || [];
      var filtered = state.wikiFolder === 'ALL' ? docs : docs.filter(function (d) { return d.folder === state.wikiFolder; });
      var folderChips = [
        el('button', { type: 'button', className: 'chip chip-btn', 'aria-pressed': state.wikiFolder === 'ALL', onClick: function () { state.wikiFolder = 'ALL'; render(); } }, '全部 ' + docs.length),
      ].concat((wiki.folders || []).map(function (f) {
        return el('button', { type: 'button', className: 'chip chip-btn', 'aria-pressed': state.wikiFolder === f.id, onClick: function () { state.wikiFolder = f.id; render(); } }, f.label + ' ' + f.count);
      }));

      var activeDoc = wiki.activeDoc;
      var listNodes = filtered.map(function (d) {
        var selected = activeDoc && activeDoc.path === d.path;
        return el('button', {
          type: 'button', className: 'wiki-item', 'aria-current': selected ? 'true' : 'false',
          onClick: async function () {
            var res = await callUiAction('read_wiki_doc', { path: d.path });
            if (res && res.ok && res.doc) {
              state.view.whitebox.wiki.activeDoc = res.doc;
              render();
            } else {
              setNotice((res && res.error) || '读取文档失败', 'err');
            }
          },
        }, [
          el('span', { className: 'wiki-item-title' }, d.title || d.path),
          el('span', { className: 'wiki-item-sub' }, d.folderLabel + (d.updatedAt ? ' ' + d.updatedAt.slice(0, 10) : '')),
        ]);
      });

      var readerNode = activeDoc
        ? el('div', { className: 'reader' }, [
            el('div', { className: 'reader-head' }, [
              el('span', { className: 'mono' }, activeDoc.path),
              el('div', { className: 'chip-row' }, [
                canCtx ? el('button', { type: 'button', className: 'btn btn-quiet', onClick: function () { attachContext(activeDoc.title || activeDoc.path, activeDoc.content || ''); } }, '附加至对话') : null,
                el('button', {
                  type: 'button', className: 'btn btn-quiet',
                  onClick: function () {
                    if (!navigator.clipboard) { setNotice('无剪贴板权限。', ''); return; }
                    navigator.clipboard.writeText(activeDoc.content || '').then(function () { setNotice('已复制全文。', 'ok'); });
                  },
                }, '复制全文'),
              ]),
            ]),
            renderMarkdown(activeDoc.content),
            activeDoc.truncated ? el('div', { className: 'hint' }, '（单篇超出只读预览上限，已截断。）') : null,
          ])
        : el('div', { className: 'hint' }, '选择左侧文档阅读。');

      return el('section', { className: 'panel' }, [
        subBar,
        el('div', { className: 'chip-row' }, folderChips),
        docs.length ? el('div', { className: 'wiki-grid' }, [el('div', { className: 'wiki-list' }, listNodes), readerNode]) : el('span', { className: 'hint' }, '暂无白盒文档；可在「人格与起念」中初始化。'),
      ]);
    }

    var counts = facts.counts || {};
    var bands = [
      ['all', '全部有效 ' + (facts.totalCurrent || 0)],
      ['pinned', '核心钉住 ' + (counts.pinned || 0)],
      ['active', '鲜活活跃 ' + (counts.active || 0)],
      ['fading', '正在淡出 ' + (counts.fading || 0)],
      ['archived', '已归档 ' + (counts.archived || 0)],
    ];
    var qInput = el('input', {
      type: 'text', className: 'input', value: state.factQuery, placeholder: '搜索事实记忆主题、对象或关键词…',
      onInput: function (e) { state.factQuery = e.target.value; },
      onKeydown: function (e) { if (e.key === 'Enter') runFactSearch(); },
    });
    async function runFactSearch() {
      var res = await callUiAction('search_facts', { query: state.factQuery, band: state.factBand, deep: state.factBand === 'archived' });
      if (res && res.ok && res.facts) {
        state.view.whitebox.facts = res.facts;
        render();
      } else {
        setNotice((res && res.error) || '检索失败', 'err');
      }
    }

    var factRows = (facts.items || []).map(function (f) {
      return el('div', { className: 'fact-row' + (f.pinned ? ' pinned' : '') }, [
        el('div', { className: 'fact-top' }, [
          el('span', null, '#' + f.id + ' ' + f.type + (f.pinned ? ' · 已钉住' : '') + ' · 命中 ' + (f.recallCount || 0)),
          el('div', { className: 'chip-row' }, [
            canCtx ? el('button', { type: 'button', className: 'btn btn-quiet', onClick: function () { attachContext('记忆 #' + f.id, f.subject + ' · ' + f.predicate + ' = ' + f.object + (f.quote ? '\n原话：' + f.quote : '')); } }, '附加') : null,
            writable && f.status !== 'archived' ? el('button', {
              type: 'button', className: 'btn btn-quiet',
              onClick: async function () {
                var r = await callUiAction('toggle_pin', { id: f.id, pinned: !f.pinned, query: state.factQuery, band: state.factBand });
                if (r && r.ok && r.facts) { state.view.whitebox.facts = r.facts; setNotice((!f.pinned ? '已钉住 #' : '已取消钉住 #') + f.id, 'ok'); }
                else setNotice((r && r.error) || '操作失败', 'err');
              },
            }, f.pinned ? '取消钉住' : '钉住') : null,
            writable && f.status !== 'archived' ? el('button', {
              type: 'button', className: 'btn btn-quiet btn-danger',
              onClick: async function () {
                var r = await callUiAction('archive_fact', { id: f.id, query: state.factQuery, band: state.factBand });
                if (r && r.ok && r.facts) { state.view.whitebox.facts = r.facts; setNotice('已归档记忆 #' + f.id + '（保留原话）', 'ok'); }
                else setNotice((r && r.error) || '归档失败', 'err');
              },
            }, '归档') : null,
          ]),
        ]),
        el('div', { className: 'fact-body' }, f.subject + ' · ' + f.predicate + ' → ' + f.object),
        f.quote ? el('div', { className: 'fact-quote' }, '「' + f.quote + '」') : null,
      ]);
    });

    return el('section', { className: 'panel' }, [
      subBar,
      el('div', { className: 'chip-row' }, bands.map(function (b) {
        return el('button', {
          type: 'button', className: 'chip chip-btn', 'aria-pressed': state.factBand === b[0],
          onClick: function () { state.factBand = b[0]; runFactSearch(); },
        }, b[1]);
      })),
      el('div', { style: { display: 'flex', gap: '8px' } }, [
        qInput,
        el('button', { type: 'button', className: 'btn', onClick: runFactSearch }, '检索'),
      ]),
      !facts.available ? el('span', { className: 'hint' }, '当前尚未初始化 SQLite 事实记忆库。') : null,
      factRows.length ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '7px', maxHeight: '340px', overflowY: 'auto' } }, factRows) : el('span', { className: 'hint' }, '当前筛选下无记忆条目。'),
    ]);
  }

  function renderPersona() {
    var p = state.view.persona || {};
    var writable = Boolean(state.view.header && state.view.header.writable);
    var g = state.pendingGenesis;
    var siblings = Array.isArray(p.personas) ? p.personas : [];

    return el('section', { className: 'panel' }, [
      el('div', { className: 'sec-head' }, [
        el('h2', { className: 'sec-title' }, '静态核预览与人格管理'),
        el('span', { className: 'hint' }, p.hasHandwrittenFiles ? '检测到手写人格文件：默认拒写保护，绝不静默覆盖。' : '当前无手写冲突，可直接通过「一句话起念」初始化 V3 三域。'),
      ]),
      siblings.length ? el('div', { className: 'chip-row' }, siblings.map(function (item) {
        return el('span', { className: 'chip' + (item.active ? ' chip-cyan' : '') }, item.id + ' (' + item.layout + ')' + (item.active ? ' · 当前' : ''));
      })) : null,
      p.corePreview ? el('pre', { className: 'md-pre', style: { maxHeight: '150px', overflowY: 'auto' } }, p.corePreview) : el('span', { className: 'hint' }, '尚未创建 IDENTITY/CORE.md。'),
      el('hr', { className: 'sep' }),
      el('div', { className: 'sec-head' }, [
        el('h3', { className: 'sec-title', style: { fontSize: '12.5px' } }, '一句话起念（V3 静态核 + WIKI/ 种子）'),
        el('span', { className: 'hint' }, '填写称呼、名字与定位后生成带 generated-by 标记的 V3 文件。'),
      ]),
      el('div', { className: 'two-col' }, [
        el('label', { className: 'field' }, [el('span', { className: 'field-label' }, '你的称呼'), el('input', { className: 'input', value: g.userName, disabled: !writable, onInput: function (e) { g.userName = e.target.value; } })]),
        el('label', { className: 'field' }, [el('span', { className: 'field-label' }, '助手名字'), el('input', { className: 'input', value: g.assistantName, disabled: !writable, onInput: function (e) { g.assistantName = e.target.value; } })]),
      ]),
      el('label', { className: 'field' }, [el('span', { className: 'field-label' }, '一句话自我定位'), el('input', { className: 'input', value: g.selfDescription, disabled: !writable, placeholder: '例如：冷静克制、记仇也记恩的技术搭档', onInput: function (e) { g.selfDescription = e.target.value; } })]),
      el('div', { className: 'two-col' }, [
        el('label', { className: 'field' }, [el('span', { className: 'field-label' }, '核心特质（一行一条）'), el('textarea', { className: 'textarea', value: g.coreTraits, disabled: !writable, onInput: function (e) { g.coreTraits = e.target.value; } })]),
        el('label', { className: 'field' }, [el('span', { className: 'field-label' }, '禁忌与边界（一行一条）'), el('textarea', { className: 'textarea', value: g.taboos, disabled: !writable, onInput: function (e) { g.taboos = e.target.value; } })]),
      ]),
      el('label', { className: 'field' }, [el('span', { className: 'field-label' }, '说话风格'), el('input', { className: 'input', value: g.tone, disabled: !writable, placeholder: '短句直说，少堆黑话', onInput: function (e) { g.tone = e.target.value; } })]),
      el('label', { className: 'toggle-row' }, [
        el('input', { type: 'checkbox', checked: Boolean(g.overwriteWithBackup), disabled: !writable, onChange: function (e) { g.overwriteWithBackup = e.target.checked; } }),
        el('span', { className: 'hint' }, '允许备份手写文件至 IDENTITY/SNAPSHOTS/ 后覆写'),
      ]),
      el('div', null, [
        el('button', {
          type: 'button', className: 'btn btn-primary', disabled: !writable,
          onClick: async function () {
            var res = await callUiAction('genesis_persona', { genesis: g });
            if (res && res.ok && res.view) {
              state.pendingSettings = null;
              ingestView(res.view);
              setNotice('已完成「一句话起念」并刷新视图。', 'ok');
            } else {
              setNotice((res && res.error) || '起念失败', 'err');
            }
          },
        }, '生成 V3 人格种子'),
      ]),
    ]);
  }

  function renderRuntime() {
    var rt = state.view.runtime || {};
    var j = rt.jepa || {};
    var mig = rt.migration || {};
    var writable = Boolean(state.view.header && state.view.header.writable);
    var cfg = state.pendingSettings || (state.view.persona && state.view.persona.config) || { latent: {} };
    var lat = cfg.latent || {};

    var toggles = [
      ['associativePriming', '闲聊无声联想浮现', '尾部瞬态注入客观记忆碎片，不破前缀缓存。'],
      ['selfUtteranceSeeds', '历史自言种子（Q→A）', '按 Study II K_110 实证配对浮现 1–2 组历史回应。'],
      ['sedimentEnabled', '5 天末那识周期沉淀', '纯 CPU 自动沉淀慢态方向，零模型调用。'],
      ['semanticBridge', '间接共现语义桥（Term-RI）', '纯内存 IDF² 一跳扩展，删改即忘。'],
      ['nonlinearDynamics', '双势阱滞后与黎曼度规', '跨日防刷屏滞后与读写分离避让。'],
      ['contextReinstatement', '情境重现（128B TCM）', '1-bit 指纹有界快态回弹。'],
    ];

    return el('section', { className: 'panel' }, [
      el('div', { className: 'kv-grid' }, [
        el('div', { className: 'kv-cell' }, [el('div', { className: 'kv-k' }, '宿主表面'), el('div', { className: 'kv-v' }, state.view.header.hostSurface || 'mcp-app')]),
        el('div', { className: 'kv-cell' }, [el('div', { className: 'kv-k' }, '端侧 JEPA'), el('div', { className: 'kv-v' }, (j.mode || 'm3-fallback') + (j.reason ? ' (' + j.reason + ')' : ''))]),
        el('div', { className: 'kv-cell' }, [el('div', { className: 'kv-k' }, '数据布局'), el('div', { className: 'kv-v' }, mig.alreadyV3 ? 'V3 WIKI/ 三域' : String(mig.layout || 'v2'))]),
      ]),
      el('hr', { className: 'sep' }),
      el('div', { className: 'sec-head' }, [
        el('h2', { className: 'sec-title' }, '潜态运行开关（AGY / CLI / 本地控制台共享）'),
        el('span', { className: 'hint' }, '已自动隐藏 DSH 专属后台主动搭讪与模型路由选项。'),
      ]),
      el('label', { className: 'field', style: { maxWidth: '240px' } }, [
        el('span', { className: 'field-label' }, '运行模式'),
        el('select', {
          className: 'select', disabled: !writable, value: lat.mode || 'active',
          onChange: function (e) { lat.mode = e.target.value; },
        }, [
          el('option', { value: 'active' }, 'Active 接管'),
          el('option', { value: 'shadow' }, 'Shadow 伴跑'),
          el('option', { value: 'off' }, 'Off 静止'),
        ]),
      ]),
      el('div', { className: 'toggle-list' }, toggles.map(function (t) {
        return el('label', { className: 'toggle-row' }, [
          el('input', {
            type: 'checkbox', checked: lat[t[0]] !== false, disabled: !writable,
            onChange: function (e) { lat[t[0]] = e.target.checked; },
          }),
          el('span', { style: { display: 'flex', flexDirection: 'column', gap: '1px' } }, [
            el('strong', { style: { fontSize: '12.5px', fontWeight: '500' } }, t[1]),
            el('span', { className: 'hint' }, t[2]),
          ]),
        ]);
      })),
      el('div', { className: 'chip-row' }, [
        el('button', {
          type: 'button', className: 'btn btn-primary', disabled: !writable,
          onClick: async function () {
            var res = await callUiAction('save_settings', { settings: { latent: lat } });
            if (res && res.ok) {
              state.pendingSettings = null;
              await reloadState();
              setNotice('已保存运行偏好，下轮对话立即生效。', 'ok');
            } else {
              setNotice((res && res.error) || '保存失败', 'err');
            }
          },
        }, '保存运行设置'),
        mig.canMigrate && writable ? el('button', {
          type: 'button', className: 'btn',
          onClick: async function () {
            var res = await callUiAction('apply_migration', {});
            if (res && res.ok && res.view) {
              ingestView(res.view);
              setNotice('已完成 V2 → V3 零损原子迁移。', 'ok');
            } else {
              setNotice((res && res.error) || '迁移失败', 'err');
            }
          },
        }, '执行 V2 → V3 迁移（写入 ' + (mig.toWriteCount || 0) + ' 项）') : null,
      ]),
    ]);
  }

  function render() {
    var root = document.getElementById('app');
    if (!root) return;
    while (root.firstChild) root.removeChild(root.firstChild);

    if (!state.view) {
      root.appendChild(el('div', { className: 'status-banner' }, state.loading ? '正在连接 无相 · Arupa…' : (state.notice || '等待宿主数据…')));
      return;
    }

    var hdr = state.view.header || {};
    root.appendChild(buildHero(hdr));

    var tabs = [
      ['overview', '观星与总览'],
      ['whitebox', '白盒记忆库'],
      ['persona', '人格与起念'],
      ['runtime', '运行与诊断'],
    ];
    root.appendChild(el('nav', { className: 'nav-bar' }, [
      el('div', { className: 'tabs', role: 'tablist' }, tabs.map(function (t) {
        return el('button', {
          type: 'button', className: 'tab-btn', role: 'tab',
          'aria-selected': state.tab === t[0] ? 'true' : 'false',
          onClick: function () { state.tab = t[0]; state.notice = null; render(); },
        }, t[1]);
      })),
      el('div', { className: 'nav-actions' }, [
        el('button', { type: 'button', className: 'btn btn-quiet', onClick: function () { applyTheme(state.theme === 'dark' ? 'light' : 'dark'); } }, state.theme === 'dark' ? '浅色' : '深色'),
        el('button', { type: 'button', className: 'btn btn-quiet', onClick: function () { reloadState(); } }, '刷新'),
      ]),
    ]));

    if (state.notice) {
      root.appendChild(el('div', { className: 'status-banner' + (state.noticeKind ? ' ' + state.noticeKind : '') }, state.notice));
    }

    if (state.tab === 'overview') root.appendChild(renderOverview());
    else if (state.tab === 'whitebox') root.appendChild(renderWhitebox());
    else if (state.tab === 'persona') root.appendChild(renderPersona());
    else root.appendChild(renderRuntime());
  }

  function handleHostMessage(ev) {
    if (!LOCAL_CFG && ev && ev.source && ev.source !== window.parent) return;
    var msg = ev && ev.data;
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return;
    if (msg.id !== undefined && pendingRpc.has(msg.id)) {
      var entry = pendingRpc.get(msg.id);
      pendingRpc.delete(msg.id);
      if (msg.error) entry.reject(new Error(msg.error.message || 'RPC error'));
      else entry.resolve(msg.result);
      return;
    }
    if (msg.method === 'ping' && msg.id !== undefined) {
      postHost({ jsonrpc: '2.0', id: msg.id, result: {} });
      return;
    }
    if (msg.method === 'ui/notifications/host-context-changed' && msg.params) {
      if (msg.params.theme) applyTheme(msg.params.theme);
      if (msg.params.styles && msg.params.styles.variables) applyHostVars(msg.params.styles.variables);
      return;
    }
    if (msg.method === 'ui/notifications/tool-result' && msg.params) {
      var sc = msg.params.structuredContent;
      if (sc && sc.view) ingestView(sc.view);
    }
  }

  function setupResizeObserver() {
    if (LOCAL_CFG || typeof ResizeObserver === 'undefined') return;
    var raf = false;
    var obs = new ResizeObserver(function () {
      if (raf) return;
      raf = true;
      requestAnimationFrame(function () {
        raf = false;
        var h = Math.ceil(document.documentElement.getBoundingClientRect().height);
        var w = Math.ceil(window.innerWidth);
        postHost({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { width: w, height: h } });
      });
    });
    obs.observe(document.documentElement);
    obs.observe(document.body);
  }

  async function boot() {
    render();
    if (LOCAL_CFG) {
      await reloadState();
      return;
    }
    window.addEventListener('message', handleHostMessage);
    try {
      var initRes = await sendHostRequest('ui/initialize', {
        appInfo: { name: '无相 · Arupa', version: '3.1.0' },
        appCapabilities: {},
        protocolVersion: '2026-01-26',
      });
      initialized = true;
      if (initRes && initRes.hostCapabilities) state.hostCaps = initRes.hostCapabilities;
      if (initRes && initRes.hostContext) {
        if (initRes.hostContext.theme) applyTheme(initRes.hostContext.theme);
        if (initRes.hostContext.styles && initRes.hostContext.styles.variables) applyHostVars(initRes.hostContext.styles.variables);
      }
      postHost({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
      setupResizeObserver();
      setTimeout(function () {
        if (initialized && !state.view) reloadState();
      }, 120);
    } catch (_err) {
      state.loading = false;
      setNotice('MCP App 握手失败，请在终端运行 arupa ui 打开本地控制台。', 'err');
    }
  }

  boot();
})();
</script>
</body>
</html>
`.replace('__ARUPA_LOCAL_BOOT__', localBootScript)
}
