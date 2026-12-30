import React from 'react';
import ReactDOM from 'react-dom/client';
import { FloatingPill } from './FloatingPill.jsx';
import { Logger } from '../../shared/logger.js';
import { getSettings } from '../../core/storage/settings.js';
import { applyThemeAttribute, ensureInterFontLoaded, watchSystemTheme } from '../styles/theme.js';
import tokensCss from '../styles/tokens.css?inline';

const SHADOW_HOST_ID = 'phero-floating-host';

const PILL_STYLES = `${tokensCss}
:host{all:initial;z-index:2147483647;position:fixed;bottom:0;right:0;font-family:var(--phero-font-sans);color:var(--phero-text-primary)}
*{box-sizing:border-box;margin:0;padding:0}
button{background:0;border:0;font:inherit;color:inherit;cursor:pointer}
button:disabled{opacity:.55;cursor:not-allowed}
button:focus-visible{outline:2px solid var(--phero-focus-ring);outline-offset:2px}
.phero-wrap{position:fixed;z-index:999999;user-select:none}
.phero-row{display:flex;align-items:center;gap:6px}
.phero-pill{display:flex;align-items:center;gap:8px;padding:6px 12px;border-radius:var(--phero-r-pill);border:1px solid var(--phero-border);background:var(--phero-surface);color:var(--phero-text-primary);box-shadow:var(--phero-shadow-sm);font-size:12px;font-weight:500;transition:background-color .12s,border-color .12s}
.phero-pill:hover:not(:disabled),.phero-menu-item:hover,.phero-btn:hover{background:var(--phero-surface-hover);border-color:var(--phero-border-hover)}
.phero-pill-collapsed{padding:8px}
.phero-pill-ready{background:var(--phero-success-bg);border-color:var(--phero-success-border);color:var(--phero-success-text)}
.phero-pill-warn,.phero-btn-warn{background:var(--phero-warn-bg);border-color:var(--phero-warn-border);color:var(--phero-warn-text)}
.phero-pill-fail,.phero-copy-pill{background:var(--phero-danger-bg);border-color:var(--phero-danger-border);color:var(--phero-danger-text)}
.phero-icon-btn{width:24px;height:24px;display:flex;align-items:center;justify-content:center;border-radius:var(--phero-r-pill);background:var(--phero-surface);border:1px solid var(--phero-border);color:var(--phero-text-secondary);font-size:12px}
.phero-icon-btn:hover{color:var(--phero-text-primary);border-color:var(--phero-border-hover)}
.phero-popover{position:absolute;bottom:44px;right:0;border-radius:var(--phero-r-lg);border:1px solid var(--phero-border);background:var(--phero-bg);box-shadow:var(--phero-shadow-lg);z-index:50}
.phero-menu{width:208px;padding:6px}
.phero-menu-head{display:flex;align-items:center;justify-content:space-between;padding:6px 10px;border-bottom:1px solid var(--phero-border);margin-bottom:4px;font-size:11px;font-weight:500;color:var(--phero-text-secondary)}
.phero-menu-list{display:flex;flex-direction:column;gap:4px}
.phero-menu-item{width:100%;display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border-radius:var(--phero-r-md);font-size:12px;font-weight:500;background:var(--phero-surface);border:1px solid var(--phero-border);text-align:left;transition:background-color .12s,border-color .12s}
.phero-panel{margin-bottom:8px;width:288px;border-radius:var(--phero-r-lg);border:1px solid var(--phero-border);background:var(--phero-bg);padding:10px;box-shadow:var(--phero-shadow-lg);font-size:11px;display:flex;flex-direction:column;gap:8px}
.phero-warn-box{width:288px;padding:12px;border-color:var(--phero-warn-border)}
.phero-between{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.phero-title{font-size:12px;font-weight:600}
.phero-sub{font-size:11px;color:var(--phero-text-secondary);line-height:1.4;margin-top:2px}
.phero-warn-text{font-size:10px;color:var(--phero-warn-text);line-height:1.35}
.phero-btn{padding:5px 10px;border-radius:var(--phero-r-sm);font-size:11px;font-weight:500;border:1px solid var(--phero-border);background:var(--phero-surface);white-space:nowrap}
.phero-btn-warn{width:100%;font-weight:600}
.phero-actions{display:flex;justify-content:flex-end;gap:6px;padding-top:8px;margin-top:8px;border-top:1px solid var(--phero-border)}
.phero-truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.phero-accent{color:var(--phero-accent)}.phero-ok{color:var(--phero-success-border)}.phero-warn{color:var(--phero-warn-border)}.phero-err{color:var(--phero-danger-border)}.phero-muted{color:var(--phero-text-secondary)}.phero-min-0{min-width:0}
.phero-icon-wrap{display:flex;align-items:center;justify-content:center}
.phero-copy-pill{display:flex;align-items:center;gap:4px;padding:6px 10px;border-radius:var(--phero-r-pill);font-size:11px;font-weight:500;border:1px solid var(--phero-danger-border)}
.animate-spin{animation:pspin 1s linear infinite}@keyframes pspin{to{transform:rotate(360deg)}}`;

export function mountFloatingPill(sourceProvider, options = {}) {
  const existing = document.getElementById(SHADOW_HOST_ID);
  if (existing) existing.remove();

  ensureInterFontLoaded(document);
  const host = document.createElement('div');
  host.id = SHADOW_HOST_ID;
  document.body.appendChild(host);

  let currentPref = 'system';
  applyThemeAttribute(host, currentPref);
  getSettings().then(s => {
    currentPref = s?.theme || 'system';
    applyThemeAttribute(host, currentPref);
  }).catch(() => {});

  const onStorage = (changes, area) => {
    if (area === 'local' && changes.phero_settings?.newValue?.theme) {
      currentPref = changes.phero_settings.newValue.theme;
      applyThemeAttribute(host, currentPref);
    }
  };
  chrome?.storage?.onChanged?.addListener?.(onStorage);
  const stopSystemWatch = watchSystemTheme(() => {
    if (currentPref === 'system') applyThemeAttribute(host, 'system');
  });

  const shadowRoot = host.attachShadow({ mode: 'open' });
  const styleEl = document.createElement('style');
  styleEl.textContent = PILL_STYLES;
  shadowRoot.appendChild(styleEl);

  const container = document.createElement('div');
  shadowRoot.appendChild(container);
  const root = ReactDOM.createRoot(container);
  root.render(React.createElement(FloatingPill, { sourceProvider, onStartHandoff: options.onStartHandoff }));
  Logger.info('Mounted PHERO floating action pill in Shadow DOM', { sourceProvider });

  return () => {
    stopSystemWatch();
    chrome?.storage?.onChanged?.removeListener?.(onStorage);
    root.unmount();
    host.remove();
  };
}
