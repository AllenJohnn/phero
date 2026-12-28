export const VALID_THEMES = new Set(['system', 'dark', 'light']);

export function resolveTheme(pref = 'system') {
  if (pref === 'dark' || pref === 'light') return pref;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

export function applyThemeAttribute(el, pref = 'system') {
  if (!el || typeof el.setAttribute !== 'function') return 'dark';
  const resolved = resolveTheme(pref);
  el.setAttribute('data-theme', resolved);
  return resolved;
}

export function ensureInterFontLoaded(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.head || doc.getElementById('phero-font-face')) return;
  const getURL = globalThis.chrome?.runtime?.getURL;
  if (typeof getURL !== 'function') return;
  try {
    const fontUrl = getURL('fonts/InterVariable-Latin.woff2');
    const style = doc.createElement('style');
    style.id = 'phero-font-face';
    style.textContent = `@font-face{font-family:"InterVariable";src:url("${fontUrl}") format("woff2");font-weight:100 900;font-style:normal;font-display:swap}`;
    doc.head.appendChild(style);
  } catch {}
}

export function watchSystemTheme(onChange) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const handler = () => onChange(resolveTheme('system'));
  mq.addEventListener?.('change', handler);
  return () => mq.removeEventListener?.('change', handler);
}
