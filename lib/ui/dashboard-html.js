/**
 * Arupa 3.1 跨 Agent 统一单文件 Web UI 模板（MCP App `SEP-1865` & `arupa ui` 共用）。
 *
 * 视觉与安全约束：
 *   - 零外网请求、零外部依赖、单文件 HTML（远低于 10 MiB 上限）；
 *   - 严格零 `innerHTML` 写入：所有动态内容与 Markdown 均经 `document.createElement` / `textContent` 安全构造；
 *   - 全宽交互式星空点阵 `<canvas>`（鼠标扰动、悬停星标读数、一键坍缩波纹、支持 `prefers-reduced-motion` 与隐藏页暂停）；
 *   - 极简底线四页签（观星与总览 / 白盒记忆库 / 人格档案 / 运行与诊断），面向普通用户去黑话直白表达；
 *   - 自动绑定 MCP App 主题变量（`--color-*`），并自带深浅色 fallback 与手动切换；
 *   - 剪贴板写入优先使用 `navigator.clipboard.writeText`，受限时回退 `<textarea>` + `document.execCommand('copy')`。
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
    gap: 15px;
  }
  /* Hero Banner */
  .hero {
    position: relative;
    overflow: hidden;
    border-radius: 12px;
    border: 1px solid rgba(92, 225, 230, 0.24);
    background: linear-gradient(128deg, #050810 0%, #081020 56%, #0c1528 100%);
    padding: 15px 18px;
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
    font-family: inherit;
    font-size: 11px;
    line-height: 1.4;
  }
  .hero-pill-toggle {
    cursor: pointer;
    padding: 2px 6px 2px 8px;
    gap: 6px;
    transition: background 0.16s ease, border-color 0.16s ease, opacity 0.16s ease;
  }
  .hero-pill-toggle:hover:not(:disabled) {
    background: rgba(255,255,255,0.12);
    border-color: rgba(92,225,230,0.42);
  }
  .hero-pill-toggle:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .hero-pill-toggle:disabled { opacity: 0.62; cursor: wait; }
  .pill-switch {
    position: relative;
    display: inline-block;
    width: 22px;
    height: 12px;
    border-radius: 999px;
    background: rgba(148,163,184,0.34);
    border: 1px solid rgba(255,255,255,0.14);
    flex-shrink: 0;
    transition: background 0.16s ease, border-color 0.16s ease;
  }
  .pill-switch.is-on {
    background: rgba(52,211,153,0.72);
    border-color: rgba(52,211,153,0.92);
  }
  .pill-knob {
    position: absolute;
    top: 1px;
    left: 1px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #f8fafc;
    transition: transform 0.16s ease;
  }
  .pill-switch.is-on .pill-knob {
    transform: translateX(10px);
  }
  .dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; }
  .hero-svg { position: relative; flex-shrink: 0; width: 124px; height: 86px; display: block; }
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
    padding: 6px 12px; border-radius: 7px; cursor: pointer;
    border: 1px solid var(--line);
    background: var(--bg-secondary); color: var(--fg-primary);
  }
  .btn:hover:not(:disabled) { border-color: var(--accent); }
  .btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .btn-primary {
    background: var(--accent); color: var(--accent-ink); border-color: transparent;
  }
  .btn-warm {
    border-color: rgba(232, 184, 109, 0.46);
    color: var(--accent-warm);
    background: rgba(232, 184, 109, 0.08);
  }
  .btn-quiet { padding: 3px 8px; font-size: 11px; }
  .btn-danger { color: var(--danger); border-color: rgba(248, 113, 113, 0.35); }
  .btn:focus-visible, .input:focus-visible, .textarea:focus-visible, .select:focus-visible, .tab-btn:focus-visible {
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
  .panel { display: flex; flex-direction: column; gap: 13px; }
  .sec-head { display: flex; flex-direction: column; gap: 2px; }
  .sec-title { font-size: 13.5px; font-weight: 600; margin: 0; color: var(--fg-primary); }
  .hint { font-size: 11.5px; color: var(--fg-secondary); }
  .sep { height: 1px; background: var(--line-subtle); border: none; margin: 2px 0; }
  .wiki-grid { display: grid; grid-template-columns: minmax(150px, 210px) minmax(0, 1fr); gap: 14px; align-items: start; }
  .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media (max-width: 560px) {
    .wiki-grid, .two-col { grid-template-columns: 1fr; }
    .wiki-list { border-right: none !important; padding-right: 0 !important; border-bottom: 1px solid var(--line-subtle); padding-bottom: 10px; max-height: 180px !important; }
  }

  /* Interactive 3D Hypersphere Astrolabe Observatory */
  .starfield-stage {
    position: relative;
    width: 100%;
    border-radius: 12px;
    border: 1px solid rgba(140, 178, 224, 0.22);
    background: radial-gradient(circle at 50% 48%, #070d1b 0%, #03060d 66%, #010308 100%);
    overflow: hidden;
  }
  .starfield-canvas {
    width: 100%;
    height: 332px;
    display: block;
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  .starfield-hud {
    position: absolute;
    left: 12px;
    right: 12px;
    bottom: 10px;
    padding: 5px 10px;
    border-radius: 8px;
    background: rgba(6, 11, 22, 0.72);
    border: 1px solid rgba(148, 163, 184, 0.18);
    color: #dbe8f8;
    font-size: 11.5px;
    line-height: 1.4;
    pointer-events: none;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .legend-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 14px;
    font-size: 11.5px;
    color: var(--fg-secondary);
  }
  .legend-group { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 14px; }
  .legend-item { display: inline-flex; align-items: center; gap: 5px; }
  .swatch { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
  .swatch-gold { background: #ffe4a3; box-shadow: 0 0 6px rgba(255, 228, 163, 0.65); }
  .swatch-cyan { background: #5ce1e6; box-shadow: 0 0 6px rgba(92, 225, 230, 0.65); }
  .swatch-star { background: #f2c16b; transform: rotate(45deg); border-radius: 1px; width: 7px; height: 7px; }

  .collapse-card {
    padding: 13px 15px;
    border-radius: 10px;
    border: 1px solid rgba(92, 225, 230, 0.28);
    background: var(--bg-secondary);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .obsession-card {
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid rgba(232, 184, 109, 0.36);
    background: rgba(232, 184, 109, 0.06);
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }
  .chip-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .chip {
    display: inline-flex; align-items: center; gap: 4px;
    padding: 2px 8px; border-radius: 999px; font-size: 11px;
    background: var(--bg-tertiary); color: var(--fg-secondary);
    border: 1px solid var(--line-subtle);
  }
  .chip-cyan { background: rgba(92, 225, 230, 0.14); border-color: rgba(92, 225, 230, 0.32); color: #5ce1e6; }
  .chip-gold { background: rgba(232, 184, 109, 0.12); border-color: rgba(232, 184, 109, 0.32); color: var(--accent-warm); }
  .chip-btn { cursor: pointer; font-family: inherit; }
  .chip-btn[aria-pressed="true"] { border-color: var(--accent); color: var(--fg-primary); font-weight: 600; }

  .quote {
    margin: 0; padding-left: 11px;
    border-left: 2px solid var(--accent);
    color: var(--fg-primary); line-height: 1.6;
  }
  .axes-grid {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px 14px;
    padding-top: 8px; border-top: 1px solid var(--line-subtle);
  }
  .axis-label { font-size: 11px; color: var(--fg-secondary); }
  .axis-val { font-size: 12px; color: var(--fg-primary); }

  /* Manas & Whitebox */
  .manas-item {
    padding: 6px 0 6px 10px;
    border-left: 2px solid var(--line);
    display: flex; flex-direction: column; gap: 2px;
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
  .diag-box {
    padding: 10px 12px;
    border-radius: 9px;
    border: 1px solid var(--line);
    background: var(--bg-secondary);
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
    collapseOpen: false,
    collapseLoading: false,
    collapsedData: null,
    obsessionOpen: false,
    genesisOpen: null,
    pendingGenesis: { userName: '', assistantName: '', selfDescription: '', coreTraits: '', tone: '', taboos: '', overwriteWithBackup: false },
    pendingSettings: null,
    jepaToggling: false,
  };

  var rpcId = 1;
  var pendingRpc = new Map();
  var initialized = false;
  var activeCanvasCleanup = null;
  var triggerCanvasCollapseWave = null;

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

  function copyFallbackExec(text) {
    var ta = null;
    try {
      ta = document.createElement('textarea');
      ta.value = String(text || '');
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      return Boolean(document.execCommand && document.execCommand('copy'));
    } catch (_e) {
      return false;
    } finally {
      if (ta && ta.parentNode) ta.parentNode.removeChild(ta);
    }
  }

  function copyTextSafe(text, okMsg) {
    var payload = String(text || '');
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(payload).then(function () {
        setNotice(okMsg || '已复制到剪贴板。', 'ok');
      }).catch(function () {
        if (copyFallbackExec(payload)) setNotice(okMsg || '已复制到剪贴板。', 'ok');
        else setNotice('当前宿主限制了剪贴板写入，请手动选中文本复制。', 'err');
      });
      return;
    }
    if (copyFallbackExec(payload)) setNotice(okMsg || '已复制到剪贴板。', 'ok');
    else setNotice('当前宿主限制了剪贴板写入，请手动选中文本复制。', 'err');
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
      state.pendingSettings = {
        latent: Object.assign({}, cfg.latent || {}),
        proactive: Object.assign({}, cfg.proactive || {}),
        diagnostics: {
          showHookInjection: Boolean(cfg.diagnostics && cfg.diagnostics.showHookInjection),
        },
        jepa: {
          enabled: !(cfg.jepa && cfg.jepa.enabled === false),
        },
      };
    }
    if (state.genesisOpen === null) {
      var hasCore = Boolean(view.persona && view.persona.corePreview && String(view.persona.corePreview).trim());
      var hasV2Vault = Boolean(
        (view.runtime && view.runtime.migration && view.runtime.migration.hasVault)
        || (view.whitebox && view.whitebox.wiki && view.whitebox.wiki.layout === 'v2' && view.whitebox.wiki.docCount > 0)
      );
      state.genesisOpen = !hasCore && !hasV2Vault;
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

  function formatJepaModelValue(j) {
    if (!j || !j.installed) return 'M3（未安装 JEPA 运行包）';
    if (j.enabled === false) return 'M3（JEPA 已手动关闭）';
    if (j.mode === 'jepa-onnx') return 'JEPA (' + j.mode + ')';
    if (j.mode === 'jepa-ready') return 'JEPA (' + j.mode + ')';
    return 'M3 回退' + (j.reason ? ' (' + j.reason + ')' : '');
  }

  async function toggleJepaEnabled(nextEnabled) {
    if (state.jepaToggling || !state.view) return;
    state.jepaToggling = true;
    render();
    try {
      var res = await callUiAction('save_settings', { settings: { jepa: { enabled: Boolean(nextEnabled) } } });
      if (res && res.ok) {
        if (res.config && state.view.persona) state.view.persona.config = res.config;
        if (state.pendingSettings) {
          state.pendingSettings.jepa = { enabled: Boolean(res.config && res.config.jepa ? res.config.jepa.enabled !== false : nextEnabled) };
        }
        if (res.jepa) {
          if (state.view.header) state.view.header.jepa = res.jepa;
          if (state.view.runtime) state.view.runtime.jepa = res.jepa;
        }
        var onNow = Boolean(res.jepa && res.jepa.enabled !== false);
        var modeNow = (res.jepa && res.jepa.mode) || 'm3-fallback';
        if (!onNow) setNotice('已关闭 JEPA，自动无损回退至 M3。', 'ok');
        else if (modeNow === 'jepa-onnx') setNotice('已开启 JEPA 端侧语用编码。', 'ok');
        else setNotice('已开启 JEPA 偏好，当前运行回退至 M3' + ((res.jepa && res.jepa.reason) ? ' (' + res.jepa.reason + ')' : '') + '。', 'ok');
      } else {
        setNotice((res && res.error) || '切换 JEPA 失败', 'err');
      }
    } catch (_e) {
      setNotice('切换 JEPA 失败，请稍后重试。', 'err');
    } finally {
      state.jepaToggling = false;
      render();
    }
  }

  function buildHero(hdr) {
    var mode = hdr.latentMode || 'active';
    var modeText = mode === 'active' ? '活跃陪伴' : (mode === 'off' ? '已静止' : '静默观测');
    var modeColor = mode === 'active' ? '#5ce1e6' : (mode === 'off' ? '#6b7a90' : '#e8b86d');
    var jepa = hdr.jepa || {};
    var jepaInstalled = Boolean(jepa.installed);
    var jepaOn = jepaInstalled && jepa.enabled !== false;
    var jepaLive = jepaOn && (jepa.mode === 'jepa-onnx' || jepa.mode === 'jepa-ready');
    var jepaColor = jepaLive ? '#34d399' : '#e8b86d';
    var jepaPill;
    if (!jepaInstalled) {
      jepaPill = el('span', { className: 'hero-pill', title: '未安装 JEPA 运行包，当前使用纯代数 M3 模式' }, [
        el('span', { className: 'dot', style: { background: '#e8b86d' } }),
        'M3',
      ]);
    } else if (hdr.writable) {
      var toggleLabel = jepaOn ? (jepaLive ? 'JEPA' : 'JEPA → M3') : 'JEPA 关 · M3';
      jepaPill = el('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': jepaOn ? 'true' : 'false',
        'aria-label': jepaOn ? '关闭 JEPA 并回退至 M3' : '开启 JEPA 端侧语义编码',
        title: jepaOn ? '点击关闭 JEPA，自动无损回退至 M3' : '点击开启 JEPA 端侧语义编码',
        disabled: state.jepaToggling,
        className: 'hero-pill hero-pill-toggle',
        onClick: function () { toggleJepaEnabled(!jepaOn); },
      }, [
        el('span', { className: 'dot', style: { background: jepaColor } }),
        el('span', null, toggleLabel),
        el('span', { className: 'pill-switch' + (jepaOn ? ' is-on' : ''), 'aria-hidden': 'true' }, [
          el('span', { className: 'pill-knob' }),
        ]),
      ]);
    } else {
      jepaPill = el('span', { className: 'hero-pill' }, [
        el('span', { className: 'dot', style: { background: jepaColor } }),
        jepaLive ? 'JEPA' : 'M3',
      ]);
    }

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
        el('div', { className: 'hero-sub' }, '跨会话长期记忆与实时性格星空面板 · 低打扰、可查可改。'),
        el('div', { className: 'hero-meta' }, [
          el('span', { className: 'hero-pill' }, [el('span', { className: 'dot', style: { background: modeColor } }), modeText]),
          jepaPill,
          el('span', null, String(hdr.layout || 'v3').toUpperCase() + ' · 累计 ' + String(hdr.turnCount || 0) + ' 轮 · 记忆 ' + String(hdr.factCount || 0) + ' 条'),
        ]),
      ]),
      heroSvg,
    ]);
  }

  function extractCoreOneLine(corePreview, fallbackText) {
    var raw = String(corePreview || '')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .split(/\r?\n/);
    for (var i = 0; i < raw.length; i++) {
      var line = raw[i].trim()
        .replace(/^#{1,6}\s+/, '')
        .replace(/^[-*+]\s+/, '')
        .replace(/\*\*/g, '')
        .trim();
      if (line && line.length >= 4 && !/^---+$/.test(line)) {
        return line.length > 44 ? (line.slice(0, 44) + '…') : line;
      }
    }
    return fallbackText;
  }

  function makePsfSprite(size, stops) {
    var c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    var g = c.getContext && c.getContext('2d');
    if (!g) return null;
    var half = size * 0.5;
    var grad = g.createRadialGradient(half, half, 0, half, half, half);
    for (var i = 0; i < stops.length; i++) {
      grad.addColorStop(stops[i][0], stops[i][1]);
    }
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function buildStarfieldStage(snap, corePreview) {
    var defaultHudText = '拖拽旋转 3D 天球 · 划过星云拨动尘埃 · 悬停中心暖金核或亮星查看';
    var stage = el('div', { className: 'starfield-stage' });
    var canvas = el('canvas', { className: 'starfield-canvas', role: 'img', 'aria-label': '交互式 3D 深空高维球面与恒星内核图' });
    var hud = el('div', { className: 'starfield-hud' }, defaultHudText);
    stage.appendChild(canvas);
    stage.appendChild(hud);

    var visual = snap.visual || {};
    var posture = Array.isArray(visual.posture) ? visual.posture : [0, 0, 0, 0, 0, 0];
    var dispersion = Array.isArray(visual.dispersion) ? visual.dispersion : [0.45, 0.45, 0.45, 0.45, 0.45, 0.45];
    var spectrum = Array.isArray(visual.spectrum) && visual.spectrum.length ? visual.spectrum : [0.2];
    var axes = Array.isArray(snap.axes) ? snap.axes.slice(0, 6) : [];
    var seeds = Array.isArray(snap.illuminatedSeeds) ? snap.illuminatedSeeds.slice(0, 6) : [];

    var avgSigma = 0;
    for (var sIdx = 0; sIdx < 6; sIdx++) avgSigma += Number(dispersion[sIdx]) || 0.45;
    avgSigma /= 6;

    // Deterministic PRNG seeded by 1024D posture projection
    var prng = 0x9e3779b9;
    for (var pIdx = 0; pIdx < 6; pIdx++) {
      prng = Math.imul(prng ^ (Math.round((Number(posture[pIdx]) || 0) * 997) & 0xffff), 0x85ebca6b) >>> 0;
    }
    prng = Math.imul(prng ^ ((Number(snap.turnCount) || 0) & 0xffff), 0xc2b2ae35) >>> 0;
    function rand() {
      prng = (prng + 0x6d2b79f5) >>> 0;
      var t = Math.imul(prng ^ (prng >>> 15), 1 | prng);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    // Pre-baked offscreen PSF star sprites (allocated once per mount for low-spec PC smoothness)
    var psfBlue = makePsfSprite(32, [[0, '#ffffff'], [0.18, 'rgba(182, 222, 255, 0.78)'], [0.46, 'rgba(86, 152, 232, 0.22)'], [1, 'rgba(40, 88, 178, 0)']]);
    var psfCyan = makePsfSprite(32, [[0, '#ffffff'], [0.18, 'rgba(184, 246, 252, 0.76)'], [0.46, 'rgba(66, 192, 212, 0.22)'], [1, 'rgba(30, 118, 148, 0)']]);
    var psfIvory = makePsfSprite(32, [[0, '#fffdf8'], [0.2, 'rgba(255, 240, 212, 0.72)'], [0.48, 'rgba(214, 172, 118, 0.20)'], [1, 'rgba(148, 96, 46, 0)']]);
    var psfGold = makePsfSprite(32, [[0, '#fffdf5'], [0.18, 'rgba(255, 224, 142, 0.85)'], [0.45, 'rgba(232, 158, 62, 0.28)'], [1, 'rgba(162, 84, 18, 0)']]);
    var psfCore = makePsfSprite(96, [
      [0, '#ffffff'],
      [0.09, 'rgba(255, 246, 218, 0.96)'],
      [0.22, 'rgba(255, 212, 128, 0.62)'],
      [0.44, 'rgba(226, 144, 52, 0.22)'],
      [0.72, 'rgba(138, 72, 24, 0.06)'],
      [1, 'rgba(92, 42, 12, 0)'],
    ]);
    var psfList = [psfBlue, psfCyan, psfIvory, psfGold];

    // 1. Static deep-space backdrop stars (baked onto offscreen bgCanvas on resize)
    var bgStars = [];
    for (var bs = 0; bs < 75; bs++) {
      var bMag = Math.pow(rand(), 2.2);
      bgStars.push({
        u: rand(),
        v: rand(),
        size: 0.45 + bMag * 0.95,
        alpha: 0.14 + bMag * 0.62,
        color: bs % 6 === 0 ? '#ffe4bd' : (bs % 4 === 0 ? '#c4dfff' : '#edf3ff'),
      });
    }

    // 2. 3D Hypersphere Star Cloud (210 stars: ~65% Fibonacci shell + ~35% equatorial galactic band)
    var shellParticles = [];
    var SHELL_N = 210;
    var GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
    for (var si = 0; si < SHELL_N; si++) {
      var isBand = si >= 136;
      var ux, uy, uz, lon, lat;
      if (!isBand) {
        var y0 = 1 - (2 * (si + 0.5)) / 136;
        var rLat = Math.sqrt(Math.max(0, 1 - y0 * y0));
        var theta = GOLDEN_ANGLE * si;
        ux = Math.cos(theta) * rLat;
        uy = y0;
        uz = Math.sin(theta) * rLat;
        lon = Math.atan2(uz, ux);
        lat = Math.asin(Math.max(-1, Math.min(1, uy)));
      } else {
        lon = rand() * Math.PI * 2;
        lat = (rand() + rand() + rand() - 1.5) * 0.42;
        ux = Math.cos(lat) * Math.cos(lon);
        uy = Math.sin(lat);
        uz = Math.cos(lat) * Math.sin(lon);
      }
      var harm = 0;
      for (var hk = 0; hk < 6; hk++) {
        var pk = Math.max(-1, Math.min(1, Number(posture[hk]) || 0));
        var dk = Math.max(0, Math.min(1, Number(dispersion[hk]) || 0.45));
        harm += (pk * 0.042 + (dk - 0.35) * 0.025) * Math.cos((hk + 1) * lon + (hk % 2 === 0 ? 1 : -1) * lat * 1.4);
      }
      var specVal = Math.max(0, Math.min(1, Number(spectrum[si % spectrum.length]) || 0.15));
      var rUnit = 0.94 + Math.max(-0.12, Math.min(0.18, harm)) + specVal * 0.08 + (rand() - 0.5) * 0.06;
      var mag = Math.pow(rand(), 2.1);
      var spIdx = si % 10 === 0 ? 3 : (si % 5 === 0 ? 2 : (si % 2 === 0 ? 1 : 0));
      var flatColor = spIdx === 3 ? '#ffd894' : (spIdx === 2 ? '#f5ead6' : (spIdx === 1 ? '#b2edf7' : '#9acbff'));
      shellParticles.push({
        kind: 'shell',
        bx: ux * rUnit,
        by: uy * rUnit,
        bz: uz * rUnit,
        mag: mag,
        size: 0.9 + mag * 1.35 + specVal * 0.35,
        alpha: 0.24 + mag * 0.54 + specVal * 0.16,
        color: flatColor,
        spriteIdx: spIdx,
        resonant: mag > 0.45 || specVal > 0.38,
        phase: rand() * Math.PI * 2,
        ox: 0, oy: 0, vx: 0, vy: 0,
      });
    }

    // 3. Inclined inner warm-gold accretion dust ring (38 fine stars around core)
    var coreParticles = [];
    var coreTilt = 0.34;
    var ctCos = Math.cos(coreTilt), ctSin = Math.sin(coreTilt);
    var coreMaxR = 0.24 + Math.max(0, Math.min(1, avgSigma)) * 0.07;
    for (var ci = 0; ci < 38; ci++) {
      var cAng = (Math.PI * 2 * ci) / 38 + (rand() - 0.5) * 0.25;
      var cR = 0.11 + rand() * (coreMaxR - 0.11);
      var cy0 = (rand() - 0.5) * 0.04;
      var cz0 = Math.sin(cAng) * cR;
      var cx0 = Math.cos(cAng) * cR;
      var cy1 = cy0 * ctCos - cz0 * ctSin;
      var cz1 = cy0 * ctSin + cz0 * ctCos;
      coreParticles.push({
        kind: 'core',
        bx: cx0,
        by: cy1,
        bz: cz1,
        mag: 0.3 + rand() * 0.55,
        size: 0.9 + rand() * 0.85,
        alpha: 0.36 + rand() * 0.46,
        color: ci % 3 === 0 ? '#fff4d4' : '#f7c56e',
        spriteIdx: ci % 2 === 0 ? 3 : 2,
        phase: rand() * Math.PI * 2,
        ox: 0, oy: 0, vx: 0, vy: 0,
      });
    }

    // 4. Two whisper-thin 3D celestial graticule great circles
    function makeRing3D(radiusUnit, tiltX, tiltZ, color, frontAlpha, backAlpha, dashed) {
      var pts = [];
      var cosX = Math.cos(tiltX), sinX = Math.sin(tiltX);
      var cosZ = Math.cos(tiltZ), sinZ = Math.sin(tiltZ);
      var segs = 72;
      for (var i = 0; i < segs; i++) {
        var ang = (Math.PI * 2 * i) / segs;
        var x0 = Math.cos(ang) * radiusUnit;
        var z0 = Math.sin(ang) * radiusUnit;
        var y1 = -z0 * sinX;
        var z1 = z0 * cosX;
        var x2 = x0 * cosZ - y1 * sinZ;
        var y2 = x0 * sinZ + y1 * cosZ;
        pts.push({ x: x2, y: y2, z: z1 });
      }
      return { pts: pts, color: color, frontAlpha: frontAlpha, backAlpha: backAlpha, dashed: Boolean(dashed) };
    }
    var armillaryRings = [
      makeRing3D(1.09, 0.48, 0.14, '#e6b86e', 0.18, 0.06, false),
      makeRing3D(1.02, -0.18, -0.08, '#9ecae6', 0.15, 0.05, true),
    ];

    // 5. Interactive Warm-Gold Stellar Core target (always visible & hover-lockable)
    var coreSummary = extractCoreOneLine(corePreview, (snap.settledLabel || '性格底色稳定') + ' · 60 天慢态锚点');
    var coreTarget = {
      kind: 'core',
      bx: 0, by: 0, bz: 0,
      label: '恒星内核 · 长期性格底色',
      detail: coreSummary,
      screenX: 0, screenY: 0, screenZ: 0, screenP: 1, depth01: 0.52,
    };

    // 6. Six Trait Navigational Stars (NEVER repelled by pointer!)
    var beacons = [];
    for (var b = 0; b < 6; b++) {
      var ax = axes[b] || { plainLabel: '特质 ' + (b + 1), qualitative: '保持平衡' };
      var bp = Math.max(-1, Math.min(1, Number(posture[b]) || 0));
      var bLat = (b % 2 === 0 ? 0.30 : -0.30) + bp * 0.22;
      var bLon = (Math.PI * 2 * b) / 6;
      var bRad = 0.99 + Math.abs(bp) * 0.08;
      beacons.push({
        kind: 'trait',
        bx: bRad * Math.cos(bLat) * Math.cos(bLon),
        by: bRad * Math.sin(bLat),
        bz: bRad * Math.cos(bLat) * Math.sin(bLon),
        label: ax.plainLabel || ax.label || ('特质 ' + (b + 1)),
        detail: ax.qualitative || '保持平衡',
        phase: b * 0.9,
        screenX: 0, screenY: 0, screenZ: 0, screenP: 1, depth01: 0.5,
      });
    }

    // 7. Illuminated Memory Diffraction Stars on outer celestial shell (NEVER repelled!)
    var memoryStars = [];
    for (var ms = 0; ms < seeds.length; ms++) {
      var mLat = ms % 2 === 0 ? 0.42 : -0.40;
      var mLon = (Math.PI * 2 * ms) / Math.max(1, seeds.length) + 0.5;
      var mRad = 1.15;
      memoryStars.push({
        kind: 'memory',
        bx: mRad * Math.cos(mLat) * Math.cos(mLon),
        by: mRad * Math.sin(mLat),
        bz: mRad * Math.cos(mLat) * Math.sin(mLon),
        label: (seeds[ms] && seeds[ms].label) ? String(seeds[ms].label) : '已唤醒记忆',
        phase: ms * 1.1,
        screenX: 0, screenY: 0, screenZ: 0, screenP: 1, depth01: 0.5,
      });
    }

    var allTargets = [coreTarget].concat(beacons, memoryStars);
    var reducedMotion = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    var pointer = { active: false, x: 0, y: 0 };
    var drag = { active: false, downX: 0, downY: 0, lastX: 0, lastY: 0, moved: 0, yaw: 0, pitch: 0, velYaw: 0, velPitch: 0 };
    var autoYaw = 0.25;
    var rotSpeedScale = 1;
    var lockedTarget = null;
    var pinnedTarget = null;
    var collapsePulse = 0;
    var rafId = null;
    var resizeObs = null;
    var cssW = 640;
    var cssH = 332;
    var dpr = 1;
    var disposed = false;
    var lastTime = performance.now();
    var simTime = 0;
    var lastHudText = defaultHudText;

    var ctx = canvas.getContext && canvas.getContext('2d');
    var bgCanvas = document.createElement('canvas');

    function resetAmbientOffsets() {
      for (var i = 0; i < shellParticles.length; i++) {
        shellParticles[i].ox = 0; shellParticles[i].oy = 0; shellParticles[i].vx = 0; shellParticles[i].vy = 0;
      }
      for (var j = 0; j < coreParticles.length; j++) {
        coreParticles[j].ox = 0; coreParticles[j].oy = 0; coreParticles[j].vx = 0; coreParticles[j].vy = 0;
      }
    }

    function bakeBackdrop() {
      bgCanvas.width = Math.max(1, Math.round(cssW * dpr));
      bgCanvas.height = Math.max(1, Math.round(cssH * dpr));
      var g = bgCanvas.getContext && bgCanvas.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);

      var cx = cssW * 0.5;
      var cy = cssH * 0.46;
      var maxR = Math.max(cssW, cssH) * 0.72;
      var voidGrad = g.createRadialGradient(cx, cy, 12, cx, cy, maxR);
      voidGrad.addColorStop(0, '#070e1d');
      voidGrad.addColorStop(0.55, '#03060d');
      voidGrad.addColorStop(1, '#010308');
      g.fillStyle = voidGrad;
      g.fillRect(0, 0, cssW, cssH);

      // Subtle diagonal Milky Way dust band & warm galactic-core haze
      g.save();
      g.translate(cx, cy);
      g.rotate(-0.38);
      g.scale(1.9, 0.56);
      var bandGrad = g.createRadialGradient(0, 0, 8, 0, 0, maxR * 0.48);
      bandGrad.addColorStop(0, 'rgba(64, 92, 148, 0.14)');
      bandGrad.addColorStop(0.55, 'rgba(42, 62, 108, 0.08)');
      bandGrad.addColorStop(1, 'rgba(2, 4, 10, 0)');
      g.fillStyle = bandGrad;
      g.beginPath();
      g.arc(0, 0, maxR * 0.48, 0, Math.PI * 2);
      g.fill();

      var hazeGrad = g.createRadialGradient(-20, 8, 2, -20, 8, maxR * 0.25);
      hazeGrad.addColorStop(0, 'rgba(176, 122, 64, 0.08)');
      hazeGrad.addColorStop(1, 'rgba(176, 122, 64, 0)');
      g.fillStyle = hazeGrad;
      g.beginPath();
      g.arc(-20, 8, maxR * 0.25, 0, Math.PI * 2);
      g.fill();

      // Subtle dark cosmic dust rift
      g.scale(1, 0.34);
      var riftGrad = g.createRadialGradient(14, -6, 4, 14, -6, maxR * 0.38);
      riftGrad.addColorStop(0, 'rgba(2, 4, 10, 0.32)');
      riftGrad.addColorStop(1, 'rgba(2, 4, 10, 0)');
      g.fillStyle = riftGrad;
      g.beginPath();
      g.arc(14, -6, maxR * 0.38, 0, Math.PI * 2);
      g.fill();
      g.restore();

      // Crisp multi-magnitude deep-field pinpoint stars
      for (var i = 0; i < bgStars.length; i++) {
        var s = bgStars[i];
        g.globalAlpha = s.alpha;
        g.fillStyle = s.color;
        g.fillRect(s.u * cssW, s.v * cssH, s.size, s.size);
      }

      // Whisper-thin astronomical degree ring reticle (no cartoon diamonds)
      var scale = Math.min(1.12, Math.max(0.76, Math.min(cssW / 440, (cssH - 36) / 270)));
      var rDial = 126 * scale;
      g.globalAlpha = 1;
      g.strokeStyle = 'rgba(130, 158, 196, 0.11)';
      g.lineWidth = 0.55;
      g.beginPath();
      g.arc(cx, cy, rDial, 0, Math.PI * 2);
      g.stroke();
      for (var tk = 0; tk < 72; tk++) {
        var tAng = (Math.PI * 2 * tk) / 72 - Math.PI / 2;
        var isCard = tk % 18 === 0;
        var isMaj = tk % 6 === 0;
        var tIn = rDial - (isCard ? 5 : (isMaj ? 3 : 1.5));
        g.strokeStyle = isCard ? 'rgba(232, 184, 109, 0.38)' : (isMaj ? 'rgba(143, 165, 196, 0.22)' : 'rgba(143, 165, 196, 0.09)');
        g.lineWidth = isCard ? 0.85 : 0.5;
        g.beginPath();
        g.moveTo(cx + Math.cos(tAng) * tIn, cy + Math.sin(tAng) * tIn);
        g.lineTo(cx + Math.cos(tAng) * (rDial + (isCard ? 3 : 1)), cy + Math.sin(tAng) * (rDial + (isCard ? 3 : 1)));
        g.stroke();
      }
    }

    function resizeCanvas() {
      if (!ctx || disposed) return;
      var rect = canvas.getBoundingClientRect();
      cssW = Math.max(240, Math.round(rect.width || stage.clientWidth || 640));
      cssH = 332;
      dpr = Math.min(1.75, Math.max(1, window.devicePixelRatio || 1));
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bakeBackdrop();
      drawFrame(0);
    }

    function project3D(x, y, z, cosY, sinY, cosX, sinX, cx, cy, fov, R) {
      var x1 = x * cosY + z * sinY;
      var z1 = -x * sinY + z * cosY;
      var y2 = y * cosX - z1 * sinX;
      var z2 = y * sinX + z1 * cosX;
      var p = fov / Math.max(80, fov - z2);
      var d01 = Math.max(0, Math.min(1, (z2 / Math.max(1, R) + 1) * 0.5));
      return { sx: cx + x1 * p, sy: cy + y2 * p, z: z2, p: p, depth01: d01 };
    }

    function applyAmbientPerturb(hx, hy, obj, radius, strength, cx, cy) {
      if (pointer.active && !drag.active && !lockedTarget) {
        var px = hx + obj.ox;
        var py = hy + obj.oy;
        var dx = px - pointer.x;
        var dy = py - pointer.y;
        var distSq = dx * dx + dy * dy;
        if (distSq > 0.25 && distSq < radius * radius) {
          var dist = Math.sqrt(distSq);
          var falloff = 1 - dist / radius;
          var push = falloff * falloff * strength;
          var nx = dx / dist;
          var ny = dy / dist;
          obj.vx += (nx - ny * 0.3) * push;
          obj.vy += (ny + nx * 0.3) * push;
        }
      }
      if (collapsePulse > 0.02) {
        var dxC = cx - (hx + obj.ox);
        var dyC = cy - (hy + obj.oy);
        var lenC = Math.sqrt(dxC * dxC + dyC * dyC) || 1;
        var inward = (collapsePulse > 0.65 ? -1 : 1) * collapsePulse * 1.4;
        obj.vx += (dxC / lenC) * inward * 0.35;
        obj.vy += (dyC / lenC) * inward * 0.35;
      }
      obj.vx = (obj.vx - obj.ox * 0.068) * 0.85;
      obj.vy = (obj.vy - obj.oy * 0.068) * 0.85;
      obj.ox += obj.vx;
      obj.oy += obj.vy;
    }

    function drawDiffractionCross(x, y, arm, color, alpha, width) {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.moveTo(x - arm, y);
      ctx.lineTo(x + arm, y);
      ctx.moveTo(x, y - arm);
      ctx.lineTo(x, y + arm);
      ctx.stroke();
      ctx.restore();
    }

    function drawRoundedRect(x, y, w, h, r) {
      var rr = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.lineTo(x + w - rr, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
      ctx.lineTo(x + w, y + h - rr);
      ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
      ctx.lineTo(x + rr, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
      ctx.lineTo(x, y + rr);
      ctx.quadraticCurveTo(x, y, x + rr, y);
      ctx.closePath();
    }

    function truncateToWidth(text, maxW) {
      var s = String(text || '');
      if (ctx.measureText(s).width <= maxW) return s;
      while (s.length > 2 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
      return s + '…';
    }

    function drawArmillaryHalf(ring, projectedRing, wantFront) {
      ctx.save();
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 0.65;
      ctx.globalAlpha = wantFront ? ring.frontAlpha : ring.backAlpha;
      if (ring.dashed) ctx.setLineDash([4, 6]);
      var drawing = false;
      ctx.beginPath();
      for (var i = 0; i <= projectedRing.length; i++) {
        var pt = projectedRing[i % projectedRing.length];
        var match = wantFront ? pt.z >= 0 : pt.z < 0;
        if (match) {
          if (!drawing) { ctx.moveTo(pt.sx, pt.sy); drawing = true; }
          else ctx.lineTo(pt.sx, pt.sy);
        } else {
          drawing = false;
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    function drawCallout(target) {
      var isMem = target.kind === 'memory';
      var isCore = target.kind === 'core';
      var accent = isCore ? '#ffcf70' : (isMem ? '#ffd984' : '#7ae8f0');
      var glow = isCore ? 'rgba(255, 207, 112, 0.88)' : (isMem ? 'rgba(255, 217, 132, 0.85)' : 'rgba(122, 232, 240, 0.85)');
      var tx = target.screenX;
      var ty = target.screenY;

      // Dual concentric astrolabe lock reticle
      ctx.save();
      ctx.strokeStyle = glow;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(tx, ty, isCore ? 17 : 12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([3, 4]);
      ctx.lineWidth = 0.85;
      ctx.globalAlpha = 0.78;
      ctx.beginPath();
      ctx.arc(tx, ty, isCore ? 23 : 18, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      var prefix = isCore ? '☉ ' : (isMem ? '✦ 唤醒记忆：' : '◈ ');
      var line1Raw = prefix + target.label + (pinnedTarget === target ? ' [已固定]' : '');
      var line2Raw = isMem ? '当前高维流形共振点亮的记忆锚点' : target.detail;
      var maxInnerW = Math.min(242, Math.max(140, cssW - 44));
      ctx.save();
      ctx.font = '600 12px "PingFang SC","Microsoft YaHei",system-ui,sans-serif';
      var line1 = truncateToWidth(line1Raw, maxInnerW);
      var w1 = ctx.measureText(line1).width;
      ctx.font = '400 11px "PingFang SC","Microsoft YaHei",system-ui,sans-serif';
      var line2 = truncateToWidth(line2Raw, maxInnerW);
      var w2 = ctx.measureText(line2).width;
      var boxW = Math.ceil(Math.max(w1, w2) + 22);
      var boxH = 44;

      var placeRight = tx < cssW * 0.56;
      var gap = isCore ? 32 : 26;
      var anchorX = placeRight ? tx + gap : tx - gap;
      var boxX = placeRight ? anchorX : anchorX - boxW;
      if (boxX + boxW > cssW - 10) boxX = tx - gap - boxW;
      if (boxX < 10) boxX = 10;
      if (boxX + boxW > cssW - 10) boxX = Math.max(10, cssW - 10 - boxW);
      var boxY = ty - boxH * 0.5;
      if (boxY < 10) boxY = 10;
      if (boxY + boxH > cssH - 42) boxY = Math.max(10, cssH - 42 - boxH);

      var edgeX = boxX + boxW * 0.5 > tx ? boxX : boxX + boxW;
      var edgeY = boxY + boxH * 0.5;
      ctx.strokeStyle = glow;
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(tx + (edgeX > tx ? (isCore ? 17 : 12) : -(isCore ? 17 : 12)), ty);
      ctx.lineTo(edgeX, edgeY);
      ctx.stroke();

      ctx.globalAlpha = 1;
      drawRoundedRect(boxX, boxY, boxW, boxH, 8);
      ctx.fillStyle = 'rgba(4, 8, 18, 0.90)';
      ctx.fill();
      ctx.strokeStyle = isCore ? 'rgba(255, 207, 112, 0.58)' : (isMem ? 'rgba(255, 217, 132, 0.54)' : 'rgba(122, 232, 240, 0.52)');
      ctx.lineWidth = 0.95;
      ctx.stroke();

      ctx.fillStyle = accent;
      ctx.font = '600 12px "PingFang SC","Microsoft YaHei",system-ui,sans-serif';
      ctx.fillText(line1, boxX + 11, boxY + 18);
      ctx.fillStyle = '#c8d7eb';
      ctx.font = '400 11px "PingFang SC","Microsoft YaHei",system-ui,sans-serif';
      ctx.fillText(line2, boxX + 11, boxY + 34);
      ctx.restore();
    }

    function updateTargetLock(scale) {
      var nearAny = drag.active || Boolean(pinnedTarget);
      var nearThreshSq = 52 * 52;
      if (!pointer.active || drag.active) {
        lockedTarget = null;
        return nearAny;
      }

      var bestFrontOuter = null, bestFrontOuterD = Infinity;
      var bestBackOuter = null, bestBackOuterD = Infinity;
      var coreDist = Math.hypot(coreTarget.screenX - pointer.x, coreTarget.screenY - pointer.y);
      if (coreDist <= 52) nearAny = true;
      var curLockedDist = Infinity;

      for (var i = 0; i < allTargets.length; i++) {
        var t = allTargets[i];
        var dx = t.screenX - pointer.x;
        var dy = t.screenY - pointer.y;
        var dSq = dx * dx + dy * dy;
        if (dSq <= nearThreshSq) nearAny = true;
        var d = Math.sqrt(dSq);
        if (t === lockedTarget) curLockedDist = d;
        if (t.kind === 'core') continue;
        if (t.screenZ > 15 * scale) {
          if (d < bestFrontOuterD) { bestFrontOuterD = d; bestFrontOuter = t; }
        } else if (d < bestBackOuterD) {
          bestBackOuterD = d; bestBackOuter = t;
        }
      }

      // Smart priority: front-hemisphere outer star wins when directly hovered (<= 20px),
      // otherwise warm-gold core locks smoothly within 26px.
      var closest = null, closestDist = Infinity;
      if (bestFrontOuterD <= 20) {
        closest = bestFrontOuter; closestDist = bestFrontOuterD;
      } else if (coreDist <= 26) {
        closest = coreTarget; closestDist = coreDist;
      } else if (bestFrontOuterD <= 30) {
        closest = bestFrontOuter; closestDist = bestFrontOuterD;
      } else if (bestBackOuterD <= 30) {
        closest = bestBackOuter; closestDist = bestBackOuterD;
      }

      if (lockedTarget && curLockedDist <= 44) {
        if (closest && closest !== lockedTarget && closestDist < 22 && closestDist + 4 < curLockedDist) {
          lockedTarget = closest;
        }
      } else {
        lockedTarget = closest;
      }
      return nearAny || Boolean(lockedTarget);
    }

    function drawFrame(dt) {
      if (!ctx || disposed) return;
      simTime += dt;
      if (collapsePulse > 0) collapsePulse = Math.max(0, collapsePulse - dt * 1.0);

      var cx = cssW * 0.5;
      var cy = cssH * 0.46;
      var scale = Math.min(1.12, Math.max(0.76, Math.min(cssW / 440, (cssH - 36) / 270)));
      var R = 104 * scale;
      var fov = 350 * scale;

      if (!drag.active) {
        drag.yaw += drag.velYaw;
        drag.pitch = Math.max(-1.05, Math.min(1.05, drag.pitch + drag.velPitch));
        drag.velYaw *= 0.92;
        drag.velPitch *= 0.92;
      }

      var parYaw = pointer.active && !drag.active ? ((pointer.x - cx) / Math.max(1, cssW)) * 0.07 : 0;
      var parPitch = pointer.active && !drag.active ? ((pointer.y - cy) / Math.max(1, cssH)) * 0.05 : 0;
      var yaw = autoYaw + drag.yaw + parYaw;
      var pitch = Math.max(-1.05, Math.min(1.05, -0.28 + drag.pitch + parPitch));
      var cosY = Math.cos(yaw), sinY = Math.sin(yaw);
      var cosX = Math.cos(pitch), sinX = Math.sin(pitch);

      for (var ti = 0; ti < allTargets.length; ti++) {
        var tg = allTargets[ti];
        if (tg.kind === 'core') {
          tg.screenX = cx; tg.screenY = cy; tg.screenZ = 0; tg.screenP = 1; tg.depth01 = 0.52;
        } else {
          var tp = project3D(tg.bx * R, tg.by * R, tg.bz * R, cosY, sinY, cosX, sinX, cx, cy, fov, R);
          tg.screenX = tp.sx; tg.screenY = tp.sy; tg.screenZ = tp.z; tg.screenP = tp.p; tg.depth01 = tp.depth01;
        }
      }

      var shouldBrake = updateTargetLock(scale);
      var targetSpeed = shouldBrake ? 0 : 1;
      rotSpeedScale += (targetSpeed - rotSpeedScale) * 0.22;
      if (Math.abs(rotSpeedScale) < 0.01 && targetSpeed === 0) rotSpeedScale = 0;
      if (!reducedMotion) autoYaw += dt * 0.13 * rotSpeedScale;

      if (drag.active) canvas.style.cursor = 'grabbing';
      else if (lockedTarget) canvas.style.cursor = 'pointer';
      else canvas.style.cursor = 'grab';

      // 1. Single-blit pre-baked deep-space Milky Way backdrop
      ctx.drawImage(bgCanvas, 0, 0, cssW, cssH);

      // 2. Pre-project graticule rings & draw back halves
      var projectedRings = [];
      for (var ri = 0; ri < armillaryRings.length; ri++) {
        var rPts = armillaryRings[ri].pts;
        var outPts = [];
        for (var rj = 0; rj < rPts.length; rj++) {
          outPts.push(project3D(rPts[rj].x * R, rPts[rj].y * R, rPts[rj].z * R, cosY, sinY, cosX, sinX, cx, cy, fov, R));
        }
        projectedRings.push(outPts);
        drawArmillaryHalf(armillaryRings[ri], outPts, false);
      }

      // 3. Collapse wave ripple
      if (collapsePulse > 0.01) {
        var prog = 1 - collapsePulse;
        var wR = (22 + prog * 165) * scale;
        ctx.save();
        ctx.strokeStyle = 'rgba(130, 224, 240, ' + (collapsePulse * 0.62).toFixed(3) + ')';
        ctx.lineWidth = 1.2 + collapsePulse * 1.1;
        ctx.beginPath();
        ctx.arc(cx, cy, wR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 214, 132, ' + (collapsePulse * 0.45).toFixed(3) + ')';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(8, wR * 0.66), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 4. Project shell + core accretion particles; split by z around 0 so the golden core sits INSIDE the 3D sphere
      var backList = [];
      var frontList = [];
      var frontResonant = [];
      var doPerturb = !reducedMotion || pointer.active || collapsePulse > 0;
      for (var i = 0; i < shellParticles.length; i++) {
        var sp = shellParticles[i];
        var sProj = project3D(sp.bx * R, sp.by * R, sp.bz * R, cosY, sinY, cosX, sinX, cx, cy, fov, R);
        if (doPerturb) applyAmbientPerturb(sProj.sx, sProj.sy, sp, 74, 2.0 * (0.3 + 0.7 * sProj.depth01), cx, cy);
        var ssx = sProj.sx + sp.ox;
        var ssy = sProj.sy + sp.oy;
        var alphaS = Math.min(0.92, sp.alpha * (0.16 + 0.84 * sProj.depth01));
        if (sProj.z >= 0) {
          var dcx = ssx - cx, dcy = ssy - cy;
          if (dcx * dcx + dcy * dcy < (24 * scale) * (24 * scale)) alphaS *= 0.45;
          if (sp.resonant && sProj.depth01 > 0.56 && frontResonant.length < 44) {
            frontResonant.push({ x: ssx, y: ssy });
          }
          frontList.push({ z: sProj.z, sx: ssx, sy: ssy, mag: sp.mag, size: sp.size * sProj.p, alpha: alphaS, color: sp.color, spriteIdx: sp.spriteIdx, phase: sp.phase, kind: 'shell' });
        } else {
          backList.push({ z: sProj.z, sx: ssx, sy: ssy, mag: sp.mag, size: sp.size * sProj.p, alpha: alphaS, color: sp.color, spriteIdx: sp.spriteIdx, phase: sp.phase, kind: 'shell' });
        }
      }
      for (var j = 0; j < coreParticles.length; j++) {
        var cp = coreParticles[j];
        var cProj = project3D(cp.bx * R, cp.by * R, cp.bz * R, cosY, sinY, cosX, sinX, cx, cy, fov, R);
        if (doPerturb) applyAmbientPerturb(cProj.sx, cProj.sy, cp, 56, 0.9 * (0.3 + 0.7 * cProj.depth01), cx, cy);
        var cItem = { z: cProj.z, sx: cProj.sx + cp.ox, sy: cProj.sy + cp.oy, mag: cp.mag, size: cp.size * cProj.p, alpha: Math.min(0.92, cp.alpha * (0.35 + 0.65 * cProj.depth01)), color: cp.color, spriteIdx: cp.spriteIdx, phase: cp.phase, kind: 'core' };
        if (cProj.z >= 0) frontList.push(cItem);
        else backList.push(cItem);
      }

      function renderStarBatch(list) {
        for (var k = 0; k < list.length; k++) {
          var item = list[k];
          var twk = reducedMotion ? 1 : (0.86 + 0.14 * Math.sin(simTime * 1.8 + item.phase));
          ctx.globalAlpha = Math.max(0.08, Math.min(0.95, item.alpha * twk));
          var sprite = item.mag >= 0.52 ? psfList[item.spriteIdx] : null;
          if (sprite) {
            var ds = Math.max(5.5, (4.8 + item.mag * 5.8) * (item.size / 1.4));
            ctx.drawImage(sprite, item.sx - ds * 0.5, item.sy - ds * 0.5, ds, ds);
          } else {
            var ps = item.size < 1.15 ? 1.1 : 1.35;
            ctx.fillStyle = item.color;
            ctx.fillRect(item.sx - ps * 0.5, item.sy - ps * 0.5, ps, ps);
          }
        }
        ctx.globalAlpha = 1;
      }

      // Draw back hemisphere stars
      renderStarBatch(backList);

      // 5. Luminous Warm-Gold Stellar Core (visible inside the 3D hypersphere!)
      var corePulse = reducedMotion ? 1 : (0.96 + 0.06 * Math.sin(simTime * 1.5));
      var coreSize = 68 * scale * corePulse;
      if (psfCore) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(psfCore, cx - coreSize * 0.5, cy - coreSize * 0.5, coreSize, coreSize);
        ctx.restore();
      }
      drawDiffractionCross(cx, cy, 16 * scale, '#ffe8b2', 0.56, 0.85);
      ctx.fillStyle = '#fffdf5';
      ctx.beginPath();
      ctx.arc(cx, cy, 2.8 * scale, 0, Math.PI * 2);
      ctx.fill();

      // 6. Manhattan-culled fine constellation filaments on front hemisphere
      ctx.save();
      ctx.strokeStyle = 'rgba(130, 214, 232, 0.14)';
      ctx.lineWidth = 0.45;
      ctx.beginPath();
      for (var ga = 0; ga < frontResonant.length; ga++) {
        for (var gb = ga + 1; gb < frontResonant.length; gb++) {
          var gdx = frontResonant[ga].x - frontResonant[gb].x;
          if (gdx > 30 || gdx < -30) continue;
          var gdy = frontResonant[ga].y - frontResonant[gb].y;
          if (gdy > 30 || gdy < -30) continue;
          if (gdx * gdx + gdy * gdy < 900) {
            ctx.moveTo(frontResonant[ga].x, frontResonant[ga].y);
            ctx.lineTo(frontResonant[gb].x, frontResonant[gb].y);
          }
        }
      }
      ctx.stroke();
      ctx.restore();

      // Draw front hemisphere stars (with gentle cursor filaments when browsing empty space)
      renderStarBatch(frontList);
      if (pointer.active && !drag.active && !lockedTarget) {
        ctx.save();
        ctx.strokeStyle = 'rgba(138, 224, 240, 0.18)';
        ctx.lineWidth = 0.55;
        ctx.beginPath();
        for (var cf = 0; cf < frontList.length; cf++) {
          var fi = frontList[cf];
          if (fi.kind !== 'shell' || fi.alpha < 0.32) continue;
          var cdx = fi.sx - pointer.x;
          if (cdx > 58 || cdx < -58) continue;
          var cdy = fi.sy - pointer.y;
          if (cdy > 58 || cdy < -58) continue;
          if (cdx * cdx + cdy * cdy < 58 * 58) {
            ctx.moveTo(fi.sx, fi.sy);
            ctx.lineTo(pointer.x, pointer.y);
          }
        }
        ctx.stroke();
        ctx.restore();
      }

      // 7. Front halves of whisper-thin 3D graticule rings
      for (var rFront = 0; rFront < armillaryRings.length; rFront++) {
        drawArmillaryHalf(armillaryRings[rFront], projectedRings[rFront], true);
      }

      // 8. Z-sorted realistic astronomical targets (6 navigational stars + golden memory diffraction stars)
      var outerSorted = beacons.concat(memoryStars).sort(function (a, b) { return a.screenZ - b.screenZ; });
      for (var st = 0; st < outerSorted.length; st++) {
        var obj = outerSorted[st];
        var dAlpha = 0.42 + 0.58 * obj.depth01;
        var pulse = reducedMotion ? 1 : (0.9 + 0.1 * Math.sin(simTime * 2.1 + obj.phase));
        if (obj.kind === 'trait') {
          var sSize = (22 + 6 * obj.depth01) * obj.screenP * pulse;
          var spImg = st % 2 === 0 ? psfCyan : psfBlue;
          ctx.save();
          ctx.globalAlpha = dAlpha;
          if (spImg) ctx.drawImage(spImg, obj.screenX - sSize * 0.5, obj.screenY - sSize * 0.5, sSize, sSize);
          ctx.restore();
          drawDiffractionCross(obj.screenX, obj.screenY, (8 + 3 * obj.depth01) * obj.screenP, '#d4f4ff', dAlpha * 0.72, 0.8);
          ctx.fillStyle = '#ffffff';
          ctx.globalAlpha = Math.min(1, dAlpha + 0.1);
          ctx.beginPath();
          ctx.arc(obj.screenX, obj.screenY, Math.max(1.8, 2.2 * obj.screenP), 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        } else {
          var mSize = (28 + 6 * obj.depth01) * obj.screenP * pulse;
          ctx.save();
          ctx.globalAlpha = dAlpha;
          if (psfGold) ctx.drawImage(psfGold, obj.screenX - mSize * 0.5, obj.screenY - mSize * 0.5, mSize, mSize);
          ctx.restore();
          drawDiffractionCross(obj.screenX, obj.screenY, (12 + 4 * obj.depth01) * obj.screenP, '#ffe4a3', dAlpha * 0.85, 0.9);
          ctx.fillStyle = '#fffdf5';
          ctx.globalAlpha = Math.min(1, dAlpha + 0.1);
          ctx.beginPath();
          ctx.arc(obj.screenX, obj.screenY, Math.max(2.1, 2.6 * obj.screenP), 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      }

      // 9. Focus callout & HUD sync
      var focusTarget = pinnedTarget || lockedTarget;
      if (focusTarget) {
        drawCallout(focusTarget);
        var fPrefix = focusTarget.kind === 'core' ? '☉ ' : (focusTarget.kind === 'memory' ? '✦ 唤醒记忆：' : '◈ ' + focusTarget.label + '：');
        var fBody = focusTarget.kind === 'memory' ? focusTarget.label : focusTarget.detail;
        var fHud = fPrefix + (focusTarget.kind === 'core' ? (focusTarget.label + ' — ' + fBody) : fBody)
          + (pinnedTarget === focusTarget ? '  [已固定，点击空白处解除]' : '  [点击固定]');
        if (fHud !== lastHudText) { lastHudText = fHud; hud.textContent = fHud; }
      } else if (lastHudText !== defaultHudText) {
        lastHudText = defaultHudText;
        hud.textContent = defaultHudText;
      }
    }

    function tick(now) {
      if (disposed) return;
      rafId = null;
      if (document.hidden) return;
      var dt = Math.min(0.05, Math.max(0.008, (now - lastTime) / 1000));
      lastTime = now;
      drawFrame(dt);
      var needsMore = !reducedMotion || pointer.active || drag.active || collapsePulse > 0.01
        || Math.abs(drag.velYaw) > 0.0005 || Math.abs(drag.velPitch) > 0.0005;
      if (needsMore) {
        rafId = requestAnimationFrame(tick);
      } else if (reducedMotion) {
        resetAmbientOffsets();
        drawFrame(0);
      }
    }

    function ensureLoop() {
      if (disposed || document.hidden || rafId !== null) return;
      lastTime = performance.now();
      rafId = requestAnimationFrame(tick);
    }

    function onPointerDown(e) {
      var rect = canvas.getBoundingClientRect();
      var px = e.clientX - rect.left;
      var py = e.clientY - rect.top;
      pointer.active = true;
      pointer.x = px;
      pointer.y = py;
      drag.active = true;
      drag.downX = px;
      drag.downY = py;
      drag.lastX = px;
      drag.lastY = py;
      drag.moved = 0;
      drag.velYaw = 0;
      drag.velPitch = 0;
      try { if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId); } catch (_e) {}
      if (reducedMotion) ensureLoop();
    }

    function onPointerMove(e) {
      var rect = canvas.getBoundingClientRect();
      var px = e.clientX - rect.left;
      var py = e.clientY - rect.top;
      pointer.active = true;
      pointer.x = px;
      pointer.y = py;
      if (drag.active) {
        var dx = px - drag.lastX;
        var dy = py - drag.lastY;
        drag.lastX = px;
        drag.lastY = py;
        drag.moved += Math.hypot(dx, dy);
        drag.velYaw = dx * 0.008;
        drag.velPitch = dy * 0.007;
        drag.yaw += drag.velYaw;
        drag.pitch = Math.max(-1.05, Math.min(1.05, drag.pitch + drag.velPitch));
      }
      if (reducedMotion) ensureLoop();
    }

    function onPointerUp(e) {
      if (!drag.active) return;
      drag.active = false;
      try { if (canvas.releasePointerCapture) canvas.releasePointerCapture(e.pointerId); } catch (_e) {}
      if (drag.moved < 6) {
        drawFrame(0);
        if (lockedTarget) {
          pinnedTarget = pinnedTarget === lockedTarget ? null : lockedTarget;
        } else {
          pinnedTarget = null;
          collapsePulse = 1.0;
        }
        ensureLoop();
      }
    }

    function onPointerCancel() {
      drag.active = false;
      pointer.active = false;
      lockedTarget = null;
    }

    function onPointerLeave(e) {
      pointer.active = false;
      lockedTarget = null;
      if (!canvas.hasPointerCapture || !canvas.hasPointerCapture(e.pointerId)) {
        drag.active = false;
      }
      if (reducedMotion && collapsePulse <= 0) {
        resetAmbientOffsets();
      }
      if (reducedMotion) drawFrame(0);
    }

    function triggerWave() {
      collapsePulse = 1.0;
      ensureLoop();
    }

    function onVisibilityChange() {
      if (!document.hidden) ensureLoop();
      else if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
    }

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerCancel);
    canvas.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('visibilitychange', onVisibilityChange);

    if (typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(resizeCanvas);
      resizeObs.observe(stage);
    } else {
      window.addEventListener('resize', resizeCanvas);
    }

    triggerCanvasCollapseWave = triggerWave;
    activeCanvasCleanup = function () {
      disposed = true;
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (resizeObs) resizeObs.disconnect();
      else window.removeEventListener('resize', resizeCanvas);
    };

    requestAnimationFrame(function () {
      if (disposed) return;
      resizeCanvas();
      if (!reducedMotion) ensureLoop();
    });

    return stage;
  }

  function renderOverview() {
    var obs = state.view.observatory || {};
    if (obs.restricted) {
      return el('section', { className: 'panel' }, [
        el('div', { className: 'sec-head' }, [
          el('h2', { className: 'sec-title' }, '性格与记忆星空'),
          el('span', { className: 'hint' }, obs.hint || '当前为只读非本人视角，潜态星图与状态坍缩仅对本人开放。'),
        ]),
      ]);
    }

    var snap = obs.snapshot || {};
    var activeSnap = (state.collapsedData && state.collapsedData.snapshot) || snap;
    var activeManas = (state.collapsedData && Array.isArray(state.collapsedData.manas))
      ? state.collapsedData.manas
      : (Array.isArray(obs.manas) ? obs.manas : []);
    var ob = (state.collapsedData && state.collapsedData.obsession) || obs.obsession || { active: false, phaseLabel: '当前无特殊起念', notes: [] };
    var settledLabel = snap.settledLabel || '自然磨合微调中';
    var turnCount = Number(snap.turnCount || 0);

    var corePreview = (state.view.persona && state.view.persona.corePreview) || '';
    var nodes = [
      buildStarfieldStage(snap, corePreview),
      el('div', { className: 'legend-strip' }, [
        el('div', { className: 'legend-group' }, [
          el('span', { className: 'legend-item' }, [el('span', { className: 'swatch swatch-gold' }), '☉ 暖金恒星核 = 长期性格底色（悬停/点击可看）']),
          el('span', { className: 'legend-item' }, [el('span', { className: 'swatch swatch-cyan' }), '● 3D 星云球面 = 高维潜态分布（拖拽旋转）']),
          el('span', { className: 'legend-item' }, [el('span', { className: 'swatch swatch-star' }), '✦ 亮星芒 = 性格信标与唤醒记忆（靠近即停）']),
        ]),
        el('span', { className: 'chip chip-cyan' }, settledLabel + ' · 累计 ' + String(turnCount) + ' 轮'),
      ]),
      el('div', { className: 'chip-row' }, [
        el('button', {
          type: 'button', className: 'btn btn-primary', disabled: state.collapseLoading,
          onClick: async function () {
            if (state.collapseOpen) {
              state.collapseOpen = false;
              state.collapsedData = null;
              render();
              return;
            }
            if (typeof triggerCanvasCollapseWave === 'function') triggerCanvasCollapseWave();
            state.collapseLoading = true;
            render();
            var res = await callUiAction('observe_collapse', {});
            state.collapseLoading = false;
            if (res && res.ok) {
              state.collapseOpen = true;
              state.collapsedData = {
                snapshot: res.snapshot || snap,
                manas: Array.isArray(res.manas) ? res.manas : [],
                obsession: res.obsession || ob,
              };
              render();
              if (typeof triggerCanvasCollapseWave === 'function') triggerCanvasCollapseWave();
            } else {
              setNotice((res && res.error) || '状态坍缩失败', 'err');
            }
          },
        }, state.collapseLoading ? '正在坍缩…' : (state.collapseOpen ? '散去此刻快照' : '一键坍缩此刻状态')),
        el('button', {
          type: 'button', className: 'btn btn-warm',
          onClick: function () {
            state.obsessionOpen = !state.obsessionOpen;
            render();
          },
        }, state.obsessionOpen ? '收起 Agent 当前起念' : '查看 Agent 当前起念'),
      ]),
    ];

    if (state.collapseOpen) {
      var axes = Array.isArray(activeSnap.axes) ? activeSnap.axes : [];
      var seeds = Array.isArray(activeSnap.illuminatedSeeds) ? activeSnap.illuminatedSeeds : [];
      nodes.push(el('div', { className: 'collapse-card' }, [
        el('div', { className: 'card-head' }, [
          el('strong', { style: { fontSize: '12.5px' } }, '此刻状态坍缩快照（只读 · 收起即散，不写入记忆）'),
          el('button', {
            type: 'button', className: 'btn btn-quiet',
            onClick: function () { state.collapseOpen = false; state.collapsedData = null; render(); },
          }, '散去快照'),
        ]),
        activeSnap.dwellingText
          ? el('blockquote', { className: 'quote' }, activeSnap.dwellingText)
          : el('span', { className: 'hint' }, '对话还少，暂未形成明显倾向。'),
        activeSnap.uncertaintyNote ? el('div', { className: 'hint' }, activeSnap.uncertaintyNote) : null,
        axes.length ? el('div', { className: 'axes-grid' }, axes.map(function (ax) {
          return el('div', null, [
            el('div', { className: 'axis-label' }, ax.plainLabel || ax.label),
            el('div', { className: 'axis-val' }, ax.qualitative),
          ]);
        })) : null,
        seeds.length ? el('div', { className: 'chip-row' }, [
          el('span', { className: 'hint' }, '当前唤醒的记忆：'),
        ].concat(seeds.map(function (s) {
          return el('span', { className: 'chip chip-gold' }, s.label || '');
        }))) : null,
        activeManas.length ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', paddingTop: '6px', borderTop: '1px solid var(--line-subtle)' } }, [
          el('span', { className: 'hint', style: { fontWeight: '600' } }, '近期阶段变化（每 5 天自动小结）'),
        ].concat(activeManas.slice(0, 3).map(function (c) {
          return el('div', { className: 'manas-item' }, [
            el('strong', { style: { fontSize: '11.5px' } }, c.date + (c.evolutionAnchor ? ' · ' + c.evolutionAnchor : '')),
            c.totalObservation ? el('span', { className: 'hint' }, c.totalObservation) : null,
          ]);
        }))) : null,
      ]));
    }

    if (state.obsessionOpen) {
      var notes = Array.isArray(ob.notes) ? ob.notes : [];
      nodes.push(el('div', { className: 'obsession-card' }, [
        el('div', { className: 'card-head' }, [
          el('strong', { style: { fontSize: '12.5px', color: 'var(--accent-warm)' } }, 'Agent 当前起念（目标驱动的主动搭讪线索 · 自动演化无需手填）'),
          el('span', { className: 'chip chip-gold' }, ob.phaseLabel || '当前无特殊起念'),
        ]),
        ob.active && ob.anchorCue
          ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px' } }, [
              el('div', { style: { fontSize: '12.5px' } }, '当前惦记的事：' + ob.anchorCue),
              notes.length ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px', paddingLeft: '10px', borderLeft: '2px solid rgba(232,184,109,0.4)' } }, notes.map(function (n) {
                return el('div', { className: 'hint' }, '· ' + n.text + (n.date ? ' (' + n.date + ')' : ''));
              })) : null,
              (ob.createdDate || ob.expiresDate) ? el('span', { className: 'hint' }, '窗口期：' + (ob.createdDate || '—') + ' ~ ' + (ob.expiresDate || '—')) : null,
            ])
          : el('span', { className: 'hint' }, ob.inRefractory
              ? ('刚聊过不久，冷却沉淀至 ' + (ob.refractoryUntilDate || '—') + '。')
              : '当前心境平稳，暂无攒着没说的主动搭讪念头。'),
      ]));
    }

    return el('section', { className: 'panel' }, nodes);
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
                    copyTextSafe(activeDoc.content || '', '已复制全文。');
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
        docs.length ? el('div', { className: 'wiki-grid' }, [el('div', { className: 'wiki-list' }, listNodes), readerNode]) : el('span', { className: 'hint' }, '暂无白盒文档；可在「人格档案」的空白库初始化向导中创建模板。'),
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
    var hasCore = Boolean(p.corePreview && String(p.corePreview).trim());
    var mig = (state.view.runtime && state.view.runtime.migration) || {};
    var hasV2Vault = Boolean(mig.hasVault && !mig.alreadyV3);
    var isOpen = state.genesisOpen === null ? (!hasCore && !hasV2Vault) : Boolean(state.genesisOpen);

    var children = [
      el('div', { className: 'sec-head' }, [
        el('h2', { className: 'sec-title' }, '当前人格核心（IDENTITY/CORE.md）'),
        el('span', { className: 'hint' }, p.hasHandwrittenFiles ? '检测到手写人格文件：默认拒写保护，不会静默覆盖。' : '查看当前生效的人格设定与同级人格档案。'),
      ]),
      hasV2Vault ? el('div', { className: 'status-banner err' }, '检测到旧版 V2 VAULT 记忆目录：为避免新建 WIKI/ 遮蔽既有记忆，请先前往「运行与诊断」执行 V2 → V3 零损迁移。') : null,
      siblings.length ? el('div', { className: 'chip-row' }, siblings.map(function (item) {
        return el('span', { className: 'chip' + (item.active ? ' chip-cyan' : '') }, item.id + ' (' + item.layout + ')' + (item.active ? ' · 当前' : ''));
      })) : null,
      hasCore ? el('pre', { className: 'md-pre', style: { maxHeight: '190px', overflowY: 'auto' } }, p.corePreview) : el('span', { className: 'hint' }, '尚未创建 IDENTITY/CORE.md，可通过下方空白库初始化向导快速生成。'),
      el('hr', { className: 'sep' }),
      el('div', null, [
        el('button', {
          type: 'button', className: 'btn',
          onClick: function () { state.genesisOpen = !isOpen; render(); },
        }, isOpen ? '收起空白库初始化向导' : '展开空白库初始化向导（仅新安装或重置模板时使用）'),
      ]),
    ];

    if (isOpen) {
      children.push(
        el('div', { className: 'collapse-card', style: { borderColor: 'var(--line)' } }, [
          el('div', { className: 'sec-head' }, [
            el('h3', { className: 'sec-title', style: { fontSize: '12.5px' } }, '空白库快速初始化（生成初始 CORE.md 与 WIKI 模板）'),
            el('span', { className: 'hint' }, '仅适合初次空库建档；与「观星与总览」里的状态坍缩及 Agent 起念无关。'),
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
          el('label', { className: 'toggle-row', style: { borderBottom: 'none', paddingBottom: '2px' } }, [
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
                  state.genesisOpen = false;
                  ingestView(res.view);
                  setNotice('已生成初始人格模板并刷新视图。', 'ok');
                } else {
                  setNotice((res && res.error) || '初始化失败', 'err');
                }
              },
            }, '生成初始人格模板'),
          ]),
        ]),
      );
    }

    return el('section', { className: 'panel' }, children);
  }

  function renderRuntime() {
    var rt = state.view.runtime || {};
    var j = rt.jepa || {};
    var mig = rt.migration || {};
    var writable = Boolean(state.view.header && state.view.header.writable);
    var cfg = state.pendingSettings || {
      latent: Object.assign({}, (state.view.persona && state.view.persona.config && state.view.persona.config.latent) || {}),
      proactive: Object.assign({}, (state.view.persona && state.view.persona.config && state.view.persona.config.proactive) || {}),
      diagnostics: Object.assign({}, (state.view.persona && state.view.persona.config && state.view.persona.config.diagnostics) || {}),
      jepa: Object.assign({}, (state.view.persona && state.view.persona.config && state.view.persona.config.jepa) || {}),
    };
    var lat = cfg.latent || {};
    var diag = cfg.diagnostics || {};
    var jepaCfg = cfg.jepa || {};

    var toggles = [
      ['associativePriming', '闲聊无声联想浮现', '在每轮尾部低调带出相关记忆碎片，不打断对话缓存。'],
      ['selfUtteranceSeeds', '历史回应参考', '适度引用 1–2 组过去聊过的相似回应，保持语气连贯。'],
      ['sedimentEnabled', '每 5 天阶段自动小结', '纯本地计算慢态变化方向，零额外模型费用。'],
      ['semanticBridge', '近义联想扩展', '纯内存共现词桥接，删改记忆后立即生效。'],
      ['nonlinearDynamics', '情绪防抖与边界避让', '避免同一天反复刷屏或触碰已避让话题。'],
      ['contextReinstatement', '老话题氛围回弹', '重新聊到旧话题时自动恢复相近对话状态。'],
      ['obsessionEnabled', '执念势阱孵化（跨端四态）', '允许日常对话孵化单一活跃起念槽，供主动脉搏与静默筹备消费。'],
    ];
    var proCfg = cfg.proactive || (cfg.proactive = {});
    var proStat = (state.view.runtime && state.view.runtime.proactive) || {};

    return el('section', { className: 'panel' }, [
      el('div', { className: 'kv-grid' }, [
        el('div', { className: 'kv-cell' }, [el('div', { className: 'kv-k' }, '宿主表面'), el('div', { className: 'kv-v' }, state.view.header.hostSurface || 'mcp-app')]),
        el('div', { className: 'kv-cell' }, [el('div', { className: 'kv-k' }, '端侧语义模型'), el('div', { className: 'kv-v' }, formatJepaModelValue(j))]),
        el('div', { className: 'kv-cell' }, [el('div', { className: 'kv-k' }, '数据布局'), el('div', { className: 'kv-v' }, mig.alreadyV3 ? 'V3 WIKI/ 三域' : String(mig.layout || 'v2'))]),
      ]),
      el('div', { className: 'kv-grid', style: { marginTop: '8px' } }, [
        el('div', { className: 'kv-cell' }, [el('div', { className: 'kv-k' }, '主动脉搏 / 今日'), el('div', { className: 'kv-v' }, (proStat.enabled === false ? '已关' : '就绪') + ' · ' + String(proStat.todayCount || 0) + ' / ' + String(proStat.maxPerDay || 2))]),
        el('div', { className: 'kv-cell' }, [el('div', { className: 'kv-k' }, '休眠待整理切片'), el('div', { className: 'kv-v' }, String(proStat.sleepBufferCount || 0) + ' 轮')]),
        el('div', { className: 'kv-cell' }, [el('div', { className: 'kv-k' }, '最近记忆衰减'), el('div', { className: 'kv-v' }, proStat.lastDecayDate || '待首次满 7 天')]),
      ]),
      el('hr', { className: 'sep' }),
      el('div', { className: 'diag-box' }, [
        el('div', { className: 'sec-head', style: { marginBottom: '4px' } }, [
          el('h2', { className: 'sec-title' }, '诊断与日志开关'),
        ]),
        el('label', { className: 'toggle-row', style: { borderBottom: 'none', paddingBottom: '2px' } }, [
          el('input', {
            type: 'checkbox', checked: Boolean(diag.showHookInjection), disabled: !writable,
            onChange: function (e) { diag.showHookInjection = e.target.checked; },
          }),
          el('span', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, [
            el('strong', { style: { fontSize: '12.5px', fontWeight: '500' } }, '在对话思维链中显示人格与历史片段注入（测试诊断模式）'),
            el('span', { className: 'hint' }, '默认关闭（静默隐藏注入，避免日常聊天出戏）。开启后，会话开场的人格加载与每轮唤醒的历史切片会在思维链步骤中明文显示。'),
          ]),
        ]),
        j.installed ? el('label', { className: 'toggle-row', style: { borderBottom: 'none', paddingBottom: '2px', marginTop: '4px' } }, [
          el('input', {
            type: 'checkbox', checked: jepaCfg.enabled !== false, disabled: !writable,
            onChange: function (e) { jepaCfg.enabled = e.target.checked; },
          }),
          el('span', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, [
            el('strong', { style: { fontSize: '12.5px', fontWeight: '500' } }, '启用 JEPA 端侧语用编码（关闭则自动无损回退 M3）'),
            el('span', { className: 'hint' }, '与顶部胶囊开关实时同步；无需卸载运行包，关闭后立即回退纯代数 M3。'),
          ]),
        ]) : null,
        el('label', { className: 'toggle-row', style: { borderBottom: 'none', paddingBottom: '2px', marginTop: '4px' } }, [
          el('input', {
            type: 'checkbox', checked: proCfg.enabled !== false, disabled: !writable,
            onChange: function (e) { proCfg.enabled = e.target.checked; },
          }),
          el('span', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, [
            el('strong', { style: { fontSize: '12.5px', fontWeight: '500' } }, '启用跨端主动脉搏与休眠期静默整理（Heartbeat）'),
            el('span', { className: 'hint' }, '零 IM 绑定，遵循 NO_REPLY 静默契约与 23:00–08:00 免打扰；需由 AGY 定时侧车或宿主轮询 arupa heartbeat。'),
          ]),
        ]),
      ]),
      el('div', { className: 'sec-head' }, [
        el('h2', { className: 'sec-title' }, '潜态运行开关（AGY / CLI / 本地控制台共享）'),
        el('span', { className: 'hint' }, '修改后下轮对话立即生效。'),
      ]),
      el('label', { className: 'field', style: { maxWidth: '240px' } }, [
        el('span', { className: 'field-label' }, '运行模式'),
        el('select', {
          className: 'select', disabled: !writable, value: lat.mode || 'active',
          onChange: function (e) { lat.mode = e.target.value; },
        }, [
          el('option', { value: 'active' }, '活跃陪伴（Active）'),
          el('option', { value: 'shadow' }, '静默观测（Shadow）'),
          el('option', { value: 'off' }, '暂停演进（Off）'),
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
            var res = await callUiAction('save_settings', { settings: { latent: lat, proactive: proCfg, diagnostics: diag, jepa: jepaCfg } });
            if (res && res.ok) {
              state.pendingSettings = null;
              await reloadState();
              setNotice('已保存运行与诊断设置，下轮对话立即生效。', 'ok');
            } else {
              setNotice((res && res.error) || '保存失败', 'err');
            }
          },
        }, '保存运行与诊断设置'),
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
    if (typeof activeCanvasCleanup === 'function') {
      try { activeCanvasCleanup(); } catch (_e) {}
    }
    activeCanvasCleanup = null;
    triggerCanvasCollapseWave = null;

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
      ['persona', '人格档案'],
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
        appInfo: { name: '无相 · Arupa', version: '3.1.2' },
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
