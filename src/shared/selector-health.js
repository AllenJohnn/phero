import { CHATGPT_CONFIG } from '../adapters/chatgpt/config.js';
import { CLAUDE_CONFIG } from '../adapters/claude/config.js';
import { GEMINI_CONFIG } from '../adapters/gemini/config.js';
import { findActiveScrollContainer, isHtmlElement } from '../core/capture/scroll-helper.js';

export const PROVIDER_CONFIGS = {
  chatgpt: CHATGPT_CONFIG,
  claude: CLAUDE_CONFIG,
  gemini: GEMINI_CONFIG
};

export function getTurnElementsForProvider(doc, providerId) {
  const cfg = typeof providerId === 'string' ? PROVIDER_CONFIGS[providerId] : providerId;
  if (!doc || !cfg?.selectors?.turnContainers) return [];
  for (const sel of cfg.selectors.turnContainers) {
    try {
      const list = Array.from(doc.querySelectorAll(sel));
      if (list.length > 0) {
        return list.filter(el => !list.some(other => other !== el && other.contains(el)));
      }
    } catch { /* ignore */ }
  }
  return [];
}

/**
 * Non-network selector health check against a provider ID or config object.
 * Records matched selector index (never message content or tokens).
 */
export function checkSelectorHealth(doc, providerOrConfig, options = {}) {
  const isProviderId = typeof providerOrConfig === 'string';
  const cfg = isProviderId ? PROVIDER_CONFIGS[providerOrConfig] : providerOrConfig;
  const settledMs = typeof options.settledMs === 'number' ? options.settledMs : 5000;
  const result = {
    provider: cfg?.provider || (isProviderId ? providerOrConfig : 'unknown'),
    providerId: cfg?.provider || (isProviderId ? providerOrConfig : 'unknown'),
    configVersion: cfg?.version || 'unknown',
    checkedAt: Date.now(),
    settledMs,
    status: 'ok',
    allPass: true,
    selectors: {},
    details: {},
    missing: [],
    reasonCodes: [],
    items: [],
    lines: []
  };
  if (!doc || !cfg?.selectors) {
    result.status = 'broken';
    result.allPass = false;
    result.lines = ['FAIL unsupported provider tab'];
    return result;
  }

  for (const [name, candidates] of Object.entries(cfg.selectors)) {
    let matched = false;
    let matchedSelector = null;
    let matchedIndex = -1;
    let matchCount = 0;
    for (let i = 0; i < candidates.length; i++) {
      const sel = candidates[i];
      try {
        const list = doc.querySelectorAll ? doc.querySelectorAll(sel) : (doc.querySelector(sel) ? [doc.querySelector(sel)] : []);
        if (list && list.length > 0) {
          matched = true;
          matchedSelector = sel;
          matchedIndex = i;
          matchCount = list.length;
          break;
        }
      } catch {
        // Ignore invalid selector in older DOM implementations
      }
    }
    result.selectors[name] = { matched, selector: matchedSelector, index: matchedIndex, matchCount };
    result.details[name] = { matched, matchedIndex, matchCount, selector: matchedSelector };
    if (!matched && (name === 'composer' || name === 'fileInput' || name === 'attachButton' || name === 'turnContainers')) {
      result.missing.push(name);
      result.reasonCodes.push(`SELECTOR_MISSING:${name}`);
    }
  }

  const composerOk = Boolean(result.selectors.composer?.matched);
  const turnsOk = Boolean(result.selectors.turnContainers?.matched);
  const fileInputOk = Boolean(result.selectors.fileInput?.matched);
  const attachButtonOk = Boolean(result.selectors.attachButton?.matched);
  const uploadControlOk = fileInputOk || attachButtonOk;
  const fileInputOptionalNote = !fileInputOk && attachButtonOk;

  if (fileInputOptionalNote) {
    result.details.fileInput = {
      ...result.details.fileInput,
      optional: true,
      note: 'Created on demand via attachButton'
    };
  }

  const usedFallbackComposer = composerOk && result.selectors.composer.index > 1;
  const usedFallbackTurns = turnsOk && result.selectors.turnContainers.index > 1;

  if (!composerOk || !turnsOk) {
    if (settledMs >= 5000) {
      result.status = 'broken';
    } else {
      result.status = 'degraded';
      result.reasonCodes.push('PAGE_SETTLING');
    }
  } else if (!uploadControlOk || usedFallbackComposer || usedFallbackTurns) {
    result.status = 'degraded';
    if (usedFallbackComposer) result.reasonCodes.push('SELECTOR_FALLBACK:composer');
    if (usedFallbackTurns) result.reasonCodes.push('SELECTOR_FALLBACK:turnContainers');
  } else {
    result.status = 'ok';
  }

  result.items = [
    { key: 'composer', label: 'composer', pass: composerOk, matchCount: result.selectors.composer?.matchCount || 0 },
    { key: 'fileInput', label: fileInputOptionalNote ? 'file input (optional)' : 'file input', pass: uploadControlOk, matchCount: result.selectors.fileInput?.matchCount || 0 },
    { key: 'turnContainers', label: 'turn containers', pass: turnsOk, matchCount: result.selectors.turnContainers?.matchCount || 0 }
  ];
  result.allPass = result.status === 'ok';
  result.lines = result.items.map(item =>
    item.pass
      ? `PASS ${item.label} (${item.matchCount}${item.key === 'fileInput' && fileInputOptionalNote ? ', attach button matched' : ''})`
      : `FAIL ${item.label} (0 matches)`
  );

  if (isProviderId) {
    const turnElements = getTurnElementsForProvider(doc, cfg);
    let scrollPass = false;
    try {
      const container = findActiveScrollContainer(doc, turnElements);
      if (isHtmlElement(container)) {
        scrollPass = container.scrollHeight > container.clientHeight + 5 || turnElements.length > 0;
      } else if (doc.documentElement) {
        scrollPass = doc.documentElement.scrollHeight > (doc.defaultView?.innerHeight || 0);
      }
    } catch { /* ignore */ }
    result.items.push({ key: 'scrollContainer', label: 'scroll container', pass: scrollPass, matchCount: scrollPass ? 1 : 0 });
    result.lines.push(scrollPass ? 'PASS scroll container (1)' : 'FAIL scroll container (0 matches)');
    result.allPass = result.status === 'ok' && scrollPass;
  }

  return result;
}

export function formatMissingSelectorBanner(providerName, missing = []) {
  const missingLabel = missing.includes('attachButton') || missing.includes('fileInput')
    ? 'attach button'
    : missing.includes('composer')
      ? 'composer'
      : 'input control';
  return `Couldn't find the ${missingLabel} on ${providerName}. Downloaded the file instead.`;
}
