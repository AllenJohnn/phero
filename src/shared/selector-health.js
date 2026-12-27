import { CHATGPT_CONFIG } from '../adapters/chatgpt/config.js';
import { CLAUDE_CONFIG } from '../adapters/claude/config.js';
import { GEMINI_CONFIG } from '../adapters/gemini/config.js';
import { checkSelectorHealth as checkDriftHealth } from '../core/drift/selector-health.js';
import { findActiveScrollContainer, isHtmlElement } from '../core/capture/scroll-helper.js';

export const PROVIDER_CONFIGS = {
  chatgpt: CHATGPT_CONFIG,
  claude: CLAUDE_CONFIG,
  gemini: GEMINI_CONFIG
};

export const CLAUDE_TURN_SELECTORS = CLAUDE_CONFIG.selectors.turnContainers;
export const GEMINI_TURN_SELECTORS = GEMINI_CONFIG.selectors.turnContainers;

export function getTurnElementsForProvider(doc, providerId) {
  const cfg = PROVIDER_CONFIGS[providerId];
  if (!doc || !cfg?.selectors?.turnContainers) return [];
  for (const sel of cfg.selectors.turnContainers) {
    try {
      const list = Array.from(doc.querySelectorAll(sel));
      if (list.length > 0) {
        return list.filter(el => !list.some(other => other !== el && other.contains(el)));
      }
    } catch {}
  }
  return [];
}

/**
 * Checks whether key selector lists match elements on the current provider page.
 * Delegates directly to the provider's config.js via core/drift/selector-health.js.
 */
export function checkSelectorHealth(doc, providerId, options = {}) {
  const cfg = PROVIDER_CONFIGS[providerId];
  if (!doc || !cfg) {
    return {
      providerId: providerId || 'unknown',
      status: 'broken',
      allPass: false,
      items: [],
      details: {},
      lines: ['FAIL unsupported provider tab']
    };
  }

  const health = checkDriftHealth(doc, cfg, options);
  const turnElements = getTurnElementsForProvider(doc, providerId);
  let scrollPass = false;
  try {
    const container = findActiveScrollContainer(doc, turnElements);
    if (isHtmlElement(container)) {
      scrollPass = container.scrollHeight > container.clientHeight + 5 || turnElements.length > 0;
    } else if (doc.documentElement) {
      scrollPass = doc.documentElement.scrollHeight > (doc.defaultView?.innerHeight || 0);
    }
  } catch {}

  health.items.push({
    key: 'scrollContainer',
    label: 'scroll container',
    pass: scrollPass,
    matchCount: scrollPass ? 1 : 0
  });
  health.lines.push(
    scrollPass
      ? 'PASS scroll container (1)'
      : 'FAIL scroll container (0 matches)'
  );
  health.allPass = health.status === 'ok' && scrollPass;
  return health;
}
