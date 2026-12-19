/**
 * Non-network selector health check against a provider config.
 * Records matched selector index (never message content or tokens).
 */
export function checkSelectorHealth(doc, config) {
  const result = {
    provider: config?.provider || 'unknown',
    configVersion: config?.version || 'unknown',
    checkedAt: Date.now(),
    selectors: {},
    missing: [],
    reasonCodes: []
  };
  if (!doc || !config?.selectors) return result;

  for (const [name, candidates] of Object.entries(config.selectors)) {
    let matched = false;
    let matchedSelector = null;
    let matchedIndex = -1;
    for (let i = 0; i < candidates.length; i++) {
      const sel = candidates[i];
      try {
        if (doc.querySelector(sel)) {
          matched = true;
          matchedSelector = sel;
          matchedIndex = i;
          break;
        }
      } catch {
        // Ignore invalid selector in older DOM implementations
      }
    }
    result.selectors[name] = { matched, selector: matchedSelector, index: matchedIndex };
    if (!matched && (name === 'composer' || name === 'fileInput' || name === 'attachButton' || name === 'turnContainers')) {
      result.missing.push(name);
      result.reasonCodes.push(`SELECTOR_MISSING:${name}`);
    }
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
