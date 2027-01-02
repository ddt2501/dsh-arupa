/**
 * Arupa 4.0 跨 Agent 统一单文件 Web UI 模板（MCP App `SEP-1865` & `arupa ui` 共用）。
 *
 * 视觉与安全约束：
 *   - 零外网请求、零外部依赖、单文件 HTML（远低于 10 MiB 上限）；
 *   - 严格零 `innerHTML` 写入：所有动态内容与 Markdown 均经 `document.createElement` / `textContent` 安全构造；
 *   - 全宽交互式星空点阵 `<canvas>`（鼠标扰动、悬停星标读数、一键坍缩波纹、支持 `prefers-reduced-motion` 与隐藏页暂停）；
 *   - 极简底线四页签（观星与总览 / 白盒记忆库 / 人格档案 / 运行与诊断），面向普通用户去黑话直白表达；
 *   - 自动绑定 MCP App 主题变量（`--color-*`），并自带深浅色 fallback 与手动切换；
 *   - 剪贴板写入优先使用 `navigator.clipboard.writeText`，受限时回退 `<textarea>` + `document.execCommand('copy')`。
 */

import { readFileSync } from 'node:fs'
import { renderSharedPresenterScript } from './shared-presenter.js'

const DEFAULT_PKG_VERSION = (() => {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
    return typeof pkg?.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '4.0.0-dev'
  } catch {
    return '4.0.0-dev'
  }
})()

function serializeForInlineScript(value) {
  return JSON.stringify(String(value))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

export const DASHBOARD_RESOURCE_URI = 'ui://arupa/dashboard.html'
export const DASHBOARD_MIME_TYPE = 'text/html;profile=mcp-app'

export function renderDashboardHtml({ localMode = false, version = DEFAULT_PKG_VERSION } = {}) {
  const localBootScript = localMode
    ? '<script>window.__ARUPA_LOCAL__={apiPath:"/api/rpc"};</script>'
    : ''
  const sharedPresenterScript = renderSharedPresenterScript({ indent: '  ' })
  const effectiveVersion = typeof version === 'string' && version.trim() ? version.trim() : DEFAULT_PKG_VERSION
  const safeVersionLiteral = serializeForInlineScript(effectiveVersion)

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
  .swatch-bh { background: #020306; border: 1.5px solid #f4ecdc; box-shadow: 0 0 6px rgba(244, 236, 220, 0.7); }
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
    rolledPreview: null,
    resetChallenge: null,
    pendingSettings: null,
    jepaToggling: false,
  };

  var rpcId = 1;
  var pendingRpc = new Map();
  var initialized = false;
  var activeCanvasCleanup = null;
  var triggerCanvasCollapseWave = null;
  var setCanvasExcited = null;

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

__ARUPA_SHARED_PRESENTER__

  function renderInlineTokensDom(tokens) {
    var frag = document.createDocumentFragment();
    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      if (tok.type === 'strong') frag.appendChild(el('strong', null, tok.text));
      else if (tok.type === 'code') frag.appendChild(el('code', { className: 'md-code' }, tok.text));
      else if (tok.text) frag.appendChild(document.createTextNode(tok.text));
    }
    return frag;
  }

  function renderMarkdown(raw) {
    var wrap = el('div');
    var blocks = parseMarkdownBlocks(raw);
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (b.type === 'pre') {
        wrap.appendChild(el('pre', { className: 'md-pre' }, b.text));
      } else if (b.type === 'hr') {
        wrap.appendChild(el('hr', { className: 'sep' }));
      } else if (b.type === 'heading') {
        var hNode = el('div', { className: 'md-h', style: { fontSize: b.level === 1 ? '14.5px' : '13px' } });
        hNode.appendChild(renderInlineTokensDom(b.tokens));
        wrap.appendChild(hNode);
      } else if (b.type === 'blockquote') {
        var bq = el('blockquote', { className: 'quote' });
        bq.appendChild(renderInlineTokensDom(b.tokens));
        wrap.appendChild(bq);
      } else if (b.type === 'ul' || b.type === 'ol') {
        var listNode = el(b.type, { style: { margin: '4px 0 8px', paddingLeft: '18px' } });
        for (var j = 0; j < b.items.length; j++) {
          var li = el('li');
          li.appendChild(renderInlineTokensDom(b.items[j]));
          listNode.appendChild(li);
        }
        wrap.appendChild(listNode);
      } else {
        var p = el('p', { className: 'md-p' });
        p.appendChild(renderInlineTokensDom(b.tokens));
        wrap.appendChild(p);
      }
    }
    return wrap;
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

    var heroSvg = svgEl('svg', { viewBox: '0 0 180 128', class: 'hero-svg', role: 'img', 'aria-label': '无相 Arupa · 视界黑洞版头' }, [
      svgEl('defs', null, [
        svgEl('radialGradient', { id: 'h-core', cx: '50%', cy: '50%', r: '50%' }, [
          svgEl('stop', { offset: '0%', 'stop-color': '#020306', 'stop-opacity': '0' }),
          svgEl('stop', { offset: '36%', 'stop-color': '#ffe8b4', 'stop-opacity': '0.52' }),
          svgEl('stop', { offset: '62%', 'stop-color': '#e8b86d', 'stop-opacity': '0.24' }),
          svgEl('stop', { offset: '100%', 'stop-color': '#070b14', 'stop-opacity': '0' }),
        ]),
        svgEl('linearGradient', { id: 'h-disk', x1: '0%', y1: '50%', x2: '100%', y2: '50%' }, [
          svgEl('stop', { offset: '0%', 'stop-color': '#ffefca', 'stop-opacity': '0.96' }),
          svgEl('stop', { offset: '50%', 'stop-color': '#e8b86d', 'stop-opacity': '0.82' }),
          svgEl('stop', { offset: '100%', 'stop-color': '#b86e2e', 'stop-opacity': '0.42' }),
        ]),
        svgEl('linearGradient', { id: 'h-jn', x1: '50%', y1: '100%', x2: '50%', y2: '0%' }, [
          svgEl('stop', { offset: '0%', 'stop-color': '#fff4da', 'stop-opacity': '0.88' }),
          svgEl('stop', { offset: '55%', 'stop-color': '#5ce1e6', 'stop-opacity': '0.42' }),
          svgEl('stop', { offset: '100%', 'stop-color': '#5ce1e6', 'stop-opacity': '0' }),
        ]),
        svgEl('linearGradient', { id: 'h-js', x1: '50%', y1: '0%', x2: '50%', y2: '100%' }, [
          svgEl('stop', { offset: '0%', 'stop-color': '#fff4da', 'stop-opacity': '0.88' }),
          svgEl('stop', { offset: '55%', 'stop-color': '#5ce1e6', 'stop-opacity': '0.42' }),
          svgEl('stop', { offset: '100%', 'stop-color': '#5ce1e6', 'stop-opacity': '0' }),
        ]),
      ]),
      svgEl('g', { transform: 'translate(90 64)' }, [
        svgEl('circle', { r: '44', fill: 'none', stroke: '#8fa5c4', 'stroke-opacity': '0.24', 'stroke-width': '0.9', 'stroke-dasharray': '2 4.5' }),
        svgEl('circle', { r: '34', fill: 'url(#h-core)' }),
        svgEl('g', { transform: 'rotate(-16)' }, [
          svgEl('path', { d: 'M -46 0 A 46 13 0 0 1 46 0', fill: 'none', stroke: 'url(#h-disk)', 'stroke-width': '2.2', 'stroke-opacity': '0.45' }),
          svgEl('path', { d: 'M -12 -14 C -28 -28 -28 -44 -8 -54', fill: 'none', stroke: '#5ce1e6', 'stroke-opacity': '0.46', 'stroke-width': '1.0' }),
          svgEl('path', { d: 'M 12 -14 C 28 -28 28 -44 8 -54', fill: 'none', stroke: '#e8b86d', 'stroke-opacity': '0.46', 'stroke-width': '1.0' }),
          svgEl('path', { d: 'M -12 14 C -28 28 -28 44 -8 54', fill: 'none', stroke: '#5ce1e6', 'stroke-opacity': '0.46', 'stroke-width': '1.0' }),
          svgEl('path', { d: 'M 12 14 C 28 28 28 44 8 54', fill: 'none', stroke: '#e8b86d', 'stroke-opacity': '0.46', 'stroke-width': '1.0' }),
          svgEl('line', { x1: '0', y1: '-14', x2: '0', y2: '-56', stroke: 'url(#h-jn)', 'stroke-width': '2.2', 'stroke-linecap': 'round' }),
          svgEl('line', { x1: '0', y1: '14', x2: '0', y2: '56', stroke: 'url(#h-js)', 'stroke-width': '2.2', 'stroke-linecap': 'round' }),
          svgEl('circle', { r: '14.5', fill: '#020306', stroke: '#f4ecdc', 'stroke-width': '1.35' }),
          svgEl('path', { d: 'M -11 -9 A 14.5 14.5 0 0 0 -11 9', fill: 'none', stroke: '#fff7e0', 'stroke-width': '2.0', 'stroke-linecap': 'round' }),
          svgEl('path', { d: 'M -48 0 A 48 13.5 0 0 0 48 0', fill: 'none', stroke: 'url(#h-disk)', 'stroke-width': '3.1', 'stroke-linecap': 'round' }),
          svgEl('path', { d: 'M -34 7 A 36 10 0 0 0 34 7', fill: 'none', stroke: '#fff3d1', 'stroke-opacity': '0.72', 'stroke-width': '1.3', 'stroke-linecap': 'round' }),
        ]),
        svgEl('g', null, [
          svgEl('animateTransform', { attributeName: 'transform', type: 'rotate', from: '0', to: '360', dur: '34s', repeatCount: 'indefinite' }),
          svgEl('circle', { cx: '44', cy: '0', r: '1.6', fill: '#5ce1e6', opacity: '0.9' }),
          svgEl('circle', { cx: '-44', cy: '0', r: '1.3', fill: '#ffe6a8', opacity: '0.84' }),
        ]),
      ]),
    ]);

    return el('header', { className: 'hero' }, [
      el('div', { className: 'hero-grid' }),
      el('div', { className: 'hero-copy' }, [
        el('div', { className: 'hero-title-row' }, [
          el('h1', { className: 'hero-title' }, hdr.title || '无相 · Arupa'),
          el('span', { className: 'hero-codename' }, hdr.codename || '视界 / Event Horizon'),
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

  function buildStarfieldStage(snap, corePreview) {
    var stage = el('div', { className: 'starfield-stage' });
    var canvas = el('canvas', { className: 'starfield-canvas', role: 'img', 'aria-label': '交互式 3D 深空高维球面与黑洞视界内核图' });
    var hud = el('div', { className: 'starfield-hud' }, '拖拽旋转 3D 纯潜态星穹 · 点击黑洞视界核激发磁星日冕 · 点触潜星揭晓隐藏记忆星座');
    stage.appendChild(canvas);
    stage.appendChild(hud);

    var ctrl = mountStarfieldCanvas(canvas, hud, snap, corePreview, function () { return state.tab === 'overview'; });
    triggerCanvasCollapseWave = ctrl ? function () { ctrl.triggerWave(); } : null;
    setCanvasExcited = ctrl && typeof ctrl.setExcited === 'function' ? function (on) { ctrl.setExcited(on); } : null;
    if (ctrl && typeof ctrl.setExcited === 'function' && (state.collapseOpen || state.collapseLoading)) {
      ctrl.setExcited(true);
      if (state.collapseLoading) ctrl.triggerWave();
    }
    activeCanvasCleanup = ctrl ? function () { ctrl.cleanup(); } : null;
    requestAnimationFrame(function () {
      if (ctrl && state.tab === 'overview') {
        try { window.dispatchEvent(new Event('resize')); } catch (_e) {}
      }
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
          el('span', { className: 'legend-item' }, [el('span', { className: 'swatch swatch-bh' }), '● 黑洞视界核 = 长期性格底色（点击激发磁星日冕）']),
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
              if (typeof setCanvasExcited === 'function') setCanvasExcited(false);
              render();
              return;
            }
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
              if (typeof setCanvasExcited === 'function') setCanvasExcited(true);
            } else {
              render();
              if (typeof setCanvasExcited === 'function') setCanvasExcited(false);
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
            onClick: function () { state.collapseOpen = false; state.collapsedData = null; if (typeof setCanvasExcited === 'function') setCanvasExcited(false); render(); },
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
    var v4d = p.v4Disposition || {};
    var v4Clusters = Array.isArray(v4d.highTensionClusters) ? v4d.highTensionClusters : [];

    var v4Section = el('div', { className: 'collapse-card', style: { borderColor: 'var(--line)' } }, [
      el('div', { className: 'sec-head' }, [
        el('h3', { className: 'sec-title', style: { fontSize: '12.5px' } }, 'V4 潜态语感与情境养成（只读白盒）'),
        el('span', { className: 'hint' }, '已沉淀有效轮次：' + String(v4d.cPersonaCount || 0) + ' 轮'),
      ]),
      el('div', { className: 'quote' }, v4d.voiceRegisterBaseline ? ('常驻口语基底（Auto-Adj v2）：' + v4d.voiceRegisterBaseline) : '尚未完成休眠期语感蒸馏（累积对话并触发后台整理后自动生成）。'),
      v4Clusters.length
        ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '6px' } }, v4Clusters.map(function (hc) {
            return el('span', { className: 'hint' }, '· 高张力微调簇 #' + String(hc.clusterId) + '（张力占比 ' + String(hc.highTensionRatioPct || 0) + '%）：' + hc.postureDelta);
          }))
        : el('span', { className: 'hint' }, '高张力微调簇（τ_high）：暂未激活或等待高张力簇沉淀。'),
    ]);

    var rollKids = [
      el('div', { className: 'sec-head' }, [
        el('h3', { className: 'sec-title', style: { fontSize: '12.5px' } }, '先天性情底色（ROLL）'),
        el('span', { className: 'hint' }, p.rollLocked ? '已锁定（已有生效人设）' : '当前为空白底色，可随机试抽或手工建档'),
      ]),
    ];
    if (p.rollLocked) {
      rollKids.push(el('span', { className: 'hint' }, '先天底色已锁定。如需重新抽取随机底色，请前往「运行与诊断」底部执行二次确认的“恢复出厂人设”。'));
    } else {
      rollKids.push(el('div', { className: 'chip-row' }, [
        el('button', {
          type: 'button', className: 'btn', disabled: !writable,
          onClick: async function () {
            var r = await callUiAction('roll_persona_seed', { apply: false });
            if (r && r.ok && r.rolled) {
              state.rolledPreview = r.rolled;
              render();
              setNotice('已抽样先天底色预览（尚未写入锁定）。', 'ok');
            } else {
              setNotice((r && r.error) || '抽取失败', 'err');
            }
          },
        }, state.rolledPreview ? '换一批先天底色 (ROLL)' : '随机抽取先天底色 (ROLL)'),
        state.rolledPreview ? el('button', {
          type: 'button', className: 'btn btn-primary', disabled: !writable,
          onClick: async function () {
            var r = await callUiAction('roll_persona_seed', { seed: state.rolledPreview.seedInt, apply: true });
            if (r && r.ok && r.view) {
              state.rolledPreview = null;
              state.genesisOpen = false;
              ingestView(r.view);
              setNotice('已应用并锁定随机底色。', 'ok');
            } else {
              setNotice((r && r.error) || '应用失败', 'err');
            }
          },
        }, '确认启用并锁定该底色') : null,
      ]));
      if (state.rolledPreview) {
        var rp = state.rolledPreview;
        rollKids.push(el('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px', paddingTop: '6px' } }, [
          el('strong', { style: { fontSize: '12.5px' } }, rp.title + '（T0=' + String(rp.T0) + ' · γ0=' + String(rp.gamma0) + '）'),
          el('span', { className: 'hint' }, rp.previewDescription || ''),
          el('span', { className: 'hint' }, '语感建议：' + (rp.suggestedTone || '')),
        ]));
      }
    }

    var children = [
      el('div', { className: 'sec-head' }, [
        el('h2', { className: 'sec-title' }, '当前人格核心（IDENTITY/CORE.md）'),
        el('span', { className: 'hint' }, p.hasHandwrittenFiles ? '检测到手写人格文件：默认拒写保护，不会静默覆盖。' : '查看当前生效的人格设定与同级人格档案。'),
      ]),
      hasV2Vault ? el('div', { className: 'status-banner err' }, '检测到旧版 V2 VAULT 记忆目录：为避免新建 WIKI/ 遮蔽既有记忆，请先前往「运行与诊断」执行 V2 → V3 零损迁移。') : null,
      siblings.length ? el('div', { className: 'chip-row' }, siblings.map(function (item) {
        return el('span', { className: 'chip' + (item.active ? ' chip-cyan' : '') }, item.id + ' (' + item.layout + ')' + (item.active ? ' · 当前' : ''));
      })) : null,
      hasCore ? el('pre', { className: 'md-pre', style: { maxHeight: '190px', overflowY: 'auto' } }, p.corePreview) : el('span', { className: 'hint' }, '尚未创建 IDENTITY/CORE.md，可通过下方随机 ROLL 或空白库初始化向导快速生成。'),
      v4Section,
      el('div', { className: 'collapse-card', style: { borderColor: 'var(--line)' } }, rollKids),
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
        mig.hasVault ? el('button', {
          type: 'button', className: 'btn',
          onClick: async function () {
            var res = await callUiAction('plan_migration', {});
            if (res && res.ok && res.migration) {
              var m = res.migration;
              if (state.view && state.view.runtime) state.view.runtime.migration = m;
              setNotice(
                'V2 → V3 迁移预检：源文档 ' + (m.sourceCount || 0) + ' 篇，预计写入 ' + (m.toWriteCount || 0) + ' 项' +
                (m.toArchiveCount ? '，归档备份 ' + m.toArchiveCount + ' 项' : '') +
                (m.conflictCount ? '（冲突拦截 ' + m.conflictCount + ' 项）' : '') + '。',
                m.conflictCount > 0 ? 'err' : 'ok'
              );
            } else {
              setNotice((res && res.error) || '迁移预检失败', 'err');
            }
          },
        }, '预览迁移计划') : null,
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
      writable ? el('hr', { className: 'sep' }) : null,
      writable ? el('div', { className: 'collapse-card', style: { borderColor: 'rgba(248, 113, 113, 0.35)' } }, [
        el('div', { className: 'sec-head' }, [
          el('h3', { className: 'sec-title', style: { fontSize: '12.5px', color: 'var(--danger)' } }, '恢复出厂人设（需二次确认 · 保留 SQLite 事实记忆）'),
          el('span', { className: 'hint' }, '自动备份当前人设与潜态轨迹至 IDENTITY/SNAPSHOTS/，解锁 ROLL。'),
        ]),
        state.resetChallenge
          ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, [
              el('div', { className: 'status-banner err' }, state.resetChallenge.warning || '确认恢复出厂人设？'),
              el('div', { className: 'chip-row' }, [
                el('button', {
                  type: 'button', className: 'btn',
                  style: { borderColor: 'var(--danger)', color: 'var(--danger)' },
                  onClick: async function () {
                    var tok = state.resetChallenge && state.resetChallenge.confirmToken;
                    var r2 = await callUiAction('reset_factory_persona', { confirmToken: tok });
                    state.resetChallenge = null;
                    if (r2 && r2.ok && r2.view) {
                      state.rolledPreview = null;
                      state.genesisOpen = null;
                      ingestView(r2.view);
                      setNotice('已备份并恢复出厂空白底色（SQLite 事实记忆完好保留）。', 'ok');
                    } else {
                      render();
                      setNotice((r2 && r2.error) || '恢复出厂失败', 'err');
                    }
                  },
                }, '确认备份并清空人设与养成轨迹'),
                el('button', {
                  type: 'button', className: 'btn',
                  onClick: function () { state.resetChallenge = null; render(); },
                }, '取消'),
              ]),
            ])
          : el('div', null, [
              el('button', {
                type: 'button', className: 'btn',
                style: { borderColor: 'rgba(248, 113, 113, 0.45)', color: 'var(--danger)' },
                onClick: async function () {
                  var r1 = await callUiAction('reset_factory_persona', {});
                  if (r1 && r1.code === 'CONFIRMATION_REQUIRED' && r1.confirmToken) {
                    state.resetChallenge = { confirmToken: r1.confirmToken, warning: r1.warning, expiresAt: r1.expiresAt };
                    render();
                  } else {
                    setNotice((r1 && r1.error) || '无法发起恢复出厂确认', 'err');
                  }
                },
              }, '恢复出厂人设…'),
            ]),
      ]) : null,
    ]);
  }

  function render() {
    if (typeof activeCanvasCleanup === 'function') {
      try { activeCanvasCleanup(); } catch (_e) {}
    }
    activeCanvasCleanup = null;
    triggerCanvasCollapseWave = null;
    setCanvasExcited = null;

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
        appInfo: { name: '无相 · Arupa', version: __ARUPA_APP_VERSION__ },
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
`
    .replace('__ARUPA_LOCAL_BOOT__', () => localBootScript)
    .replace('__ARUPA_SHARED_PRESENTER__', () => sharedPresenterScript)
    .replace('__ARUPA_APP_VERSION__', () => safeVersionLiteral)
}
