/**
 * Non-network selector health check against a provider config.
 * Records matched selector index (never message content or tokens).
 *
 * Status rules:
 * - 'ok': composer and turnContainers matched (and fileInput OR attachButton matched).
 * - 'degraded': a fallback selector matched, fileInput+attachButton are both missing, or page is still settling (<5s).
 * - 'broken': composer or turnContainers are missing after page has settled >= 5 seconds.
 */
export function checkSelectorHealth(doc, config, options = {}) {
  const settledMs = typeof options.settledMs === 'number' ? options.settledMs : 5000;
  const result = {
    provider: config?.provider || 'unknown',
    providerId: config?.provider || 'unknown',
    configVersion: config?.version || 'unknown',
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
  if (!doc || !config?.selectors) {
    result.status = 'broken';
    result.allPass = false;
    result.lines = ['FAIL unsupported provider tab'];
    return result;
  }

  for (const [name, candidates] of Object.entries(config.selectors)) {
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

  // Treat fileInput as optional when attachButton matched (created on demand on ChatGPT)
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
    {
      key: 'composer',
      label: 'composer',
      pass: composerOk,
      matchCount: result.selectors.composer?.matchCount || 0
    },
    {
      key: 'fileInput',
      label: fileInputOptionalNote ? 'file input (optional)' : 'file input',
      pass: uploadControlOk,
      matchCount: result.selectors.fileInput?.matchCount || 0
    },
    {
      key: 'turnContainers',
      label: 'turn containers',
      pass: turnsOk,
      matchCount: result.selectors.turnContainers?.matchCount || 0
    }
  ];
  result.allPass = result.status === 'ok';
  result.lines = result.items.map(item =>
    item.pass
      ? `PASS ${item.label} (${item.matchCount}${item.key === 'fileInput' && fileInputOptionalNote ? ', attach button matched' : ''})`
      : `FAIL ${item.label} (0 matches)`
  );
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
