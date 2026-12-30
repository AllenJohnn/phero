/**
 * Maps raw errors to actionable user-facing guidance and produces
 * non-sensitive diagnostic snapshots for bug reports.
 */

function sanitizeUserErrorMessage(raw = '') {
  const firstLine = String(raw || '').split(/\r?\n/)[0].trim();
  const noStack = firstLine.replace(/\s+at\s+\S+:\d+:\d+.*$/i, '').trim();
  if (!noStack || /^[[{]/.test(noStack) || /"stack"\s*:/.test(noStack)) {
    return 'Something went wrong. Try again or download as .md.';
  }
  return noStack.slice(0, 180);
}

export function formatActionableError(rawError, context = {}) {
  const rawMessage =
    typeof rawError === 'string'
      ? rawError
      : rawError instanceof Error
      ? rawError.message
      : 'Unexpected transfer error.';
  const message = sanitizeUserErrorMessage(rawMessage);
  const lower = rawMessage.toLowerCase();

  if (lower.includes('receiving end') || lower.includes('could not establish connection')) {
    return {
      code: 'refresh_needed',
      title: 'Page connection expired',
      message: 'Please refresh the chat tab once, then try again.'
    };
  }

  if (
    lower.includes('logged out') ||
    lower.includes('session') ||
    lower.includes('401') ||
    lower.includes('unauthorized')
  ) {
    return {
      code: 'logged_out',
      title: 'Session expired or logged out',
      message: 'Sign in again on this tab, refresh the page, and retry capture.'
    };
  }

  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('too many requests')) {
    return {
      code: 'rate_limited',
      title: 'Provider rate limit reached',
      message: 'Wait a minute and try again, or download the chat as .md locally.'
    };
  }

  if (
    lower.includes('quota') ||
    lower.includes('indexeddb') ||
    context.quotaExceeded
  ) {
    return {
      code: 'quota_exceeded',
      title: 'Browser storage quota full',
      message: 'Free up site storage or click "Download .md" and attach the file manually.'
    };
  }

  if (lower.includes('no file input') || lower.includes('attach')) {
    return {
      code: 'no_file_input',
      title: 'File input unavailable',
      message: 'The destination did not accept automatic upload. Attach the downloaded .md file manually, then press Send.'
    };
  }

  if (
    lower.includes('endpoint changed') ||
    lower.includes('endpoint_changed') ||
    lower.includes('import from export') ||
    lower.includes('404') ||
    lower.includes('405')
  ) {
    return {
      code: 'ENDPOINT_CHANGED',
      title: 'Provider API changed',
      message: 'ChatGPT changed its internal API; use Import from export instead.'
    };
  }

  if (
    lower.includes('api') ||
    lower.includes('unexpected response')
  ) {
    return {
      code: 'api_changed',
      title: 'Provider endpoint changed or unavailable',
      message: `${message} PHERO will fall back to DOM scroll capture when available.`
    };
  }

  if (lower.includes('conversation changed') || lower.includes('conversation_changed')) {
    return {
      code: 'conversation_changed',
      title: 'Conversation changed mid-capture',
      message: 'Navigation changed the active chat while capturing. Stay on one chat and try again.'
    };
  }

  if (lower.includes('extension context invalidated') || lower.includes('reload this tab')) {
    return {
      code: 'extension_updated',
      title: 'Extension was updated',
      message: 'Reload this tab once so PHERO can reconnect.'
    };
  }

  if (lower.includes('abort') || lower.includes('cancel')) {
    return {
      code: 'cancelled',
      title: 'Capture cancelled',
      message: 'Capture was stopped before completion.'
    };
  }

  return {
    code: 'generic',
    title: 'Transfer issue',
    message
  };
}

const REASON_MESSAGES = {
  OK: 'All completeness checks passed.',
  PAGINATION_NOT_ENDED: 'Earlier pages may still exist (API did not reach has_previous_page = false).',
  PAGINATION_UNKNOWN: 'Endpoint did not report whether earlier pages exist.',
  HEAD_PARENT_UNLOADED: 'The oldest captured message still references an older unloaded message.',
  HEAD_UNKNOWN: 'Start-of-chat parent check is not available from this endpoint.',
  TAIL_MISMATCH: 'The latest captured message does not match the active tip of the chat.',
  TAIL_UNKNOWN: 'Active tip (current_node) was not provided by the endpoint.',
  CHAIN_BROKEN: 'A parent link broke inside the captured sequence (a middle page may be missing).',
  CHAIN_UNKNOWN: 'Chain verification is not available from this endpoint (parent links are not provided).',
  NOT_AVAILABLE: 'Not available from this endpoint.',
  DUPLICATE_IDS: 'Duplicate message IDs were detected in the capture.',
  TIMESTAMP_DECREASING: 'Some replies have timestamps a few seconds out of order. Message order from ChatGPT is unchanged; this is usually overlapping reasoning/tool steps.',
  ORDER_UNKNOWN: 'Not enough timestamps were provided to verify message order.',
  CURSOR_REPEATED: 'Could not load earlier pages because the provider returned the same page twice. Retry or use Import from export.',
  CURSOR_NO_PROGRESS: 'Could not load earlier messages from the provider. Retry or use Import from export.',
  CURSOR_MISSING: 'The provider indicated earlier messages exist but did not provide a way to load them. Retry or use Import from export.',
  CURSOR_UNRESOLVED: 'Could not load earlier pages automatically. Retry or use Import from export.',
  PAGE_LIMIT_EXCEEDED: 'Capture hit the maximum page safety limit before reaching the start.',
  BYTE_LIMIT_EXCEEDED: 'Capture hit the maximum byte safety limit before reaching the start.',
  DOM_HAS_MORE: 'The visible page shows more turns than the capture retrieved.',
  DOM_COUNT_HIGHER: 'The visible page shows more turns than the capture retrieved.',
  DOM_COUNT_DIFFERS: 'Captured turn count differs from currently mounted DOM turns (often due to virtualization).',
  LEGACY_MISMATCH: 'Legacy endpoint count or boundary hashes did not match the paginated API capture.',
  NOT_CROSS_CHECKED: 'Legacy cross-check was unavailable; verified using primary endpoint evidence only.',
  AUTH_EXPIRED: 'Your session expired mid-capture. Refresh/sign in and retry to resume.',
  NETWORK_ERROR: 'A network interruption stopped capture mid-way. Retry to resume from the last good page.',
  ENDPOINT_CHANGED: 'ChatGPT changed its internal API; use Import from export instead.',
  CONVERSATION_MODIFIED: 'A new message arrived while capturing. Retry for a fresh snapshot.',
  USER_FINISHED_EARLY: 'You ended capture early with the messages retrieved so far.',
  DOM_NO_PROGRESS: 'Reached the 3-minute limit without loading older messages.',
  ORDER_BROKEN: 'Post-merge guard detected message order broken relative to source order.',
  STAGE_TIMEOUT: 'A capture stage reached its safety time limit; keeping what was already captured.'
};

export function formatReasonCodePlainEnglish(code) {
  if (!code) return null;
  if (String(code).startsWith('STAGE_TIMEOUT:')) {
    const stage = String(code).slice('STAGE_TIMEOUT:'.length) || 'capture';
    return `The "${stage}" stage reached its time limit; keeping what was already captured.`;
  }
  return REASON_MESSAGES[code] || `Capture could not be fully verified (${code}).`;
}

/**
 * Builds non-sensitive technical diagnostics. Never includes conversation text,
 * auth tokens, cookies, or query parameters.
 */
export function buildDiagnosticInfo({
  providerId = null,
  destination = null,
  deliveryMode = null,
  summary = null,
  selectorHealth = null,
  error = null,
  verificationReport = null,
  version = '0.8.1'
} = {}) {
  const payload = {
    extensionVersion: version,
    sourceProvider: providerId,
    destinationProvider: destination,
    deliveryMode,
    completeness: summary?.completeness || null,
    reasonCode: summary?.reasonCode || null,
    captureMethod: summary?.method || null,
    messageCount: summary?.verificationReport?.messageCount ?? summary?.roleCounts?.shownTurns ?? summary?.stats?.messages ?? null,
    totalRaw: summary?.roleCounts?.totalRaw ?? summary?.verificationReport?.totalRaw ?? null,
    roleCounts: summary?.roleCounts || summary?.stats?.roleCounts || null,
    totalBytes: summary?.totalBytes ?? null,
    partCount: summary?.partCount ?? null,
    warnings: Array.isArray(summary?.warnings) ? summary.warnings : [],
    selectorHealth: Array.isArray(selectorHealth?.lines) ? selectorHealth.lines : (selectorHealth?.selectors || null),
    missingSelectors: Array.isArray(selectorHealth?.missing) ? selectorHealth.missing : [],
    verificationReport: verificationReport || summary?.verificationReport || null,
    errorCode: error?.code || null,
    errorTitle: error?.title || null,
    timestamp: new Date().toISOString()
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Non-cryptographic deterministic hash so conversation URLs/IDs are never exported raw.
 */
function hashUrlSafe(raw = '') {
  const s = String(raw || '');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `h_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Builds a complete, sanitized test report for live testing (no message text,
 * no tokens, no raw URLs containing conversation IDs).
 */
export function buildFullTestReport({
  version = '0.8.1',
  providerId = null,
  destination = null,
  deliveryMode = null,
  summary = null,
  selectorHealth = null,
  verificationReport = null,
  liveReport = null,
  trace = [],
  error = null,
  pageUrl = null
} = {}) {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const effectiveReport = verificationReport || summary?.verificationReport || liveReport || {
    stage: 'idle',
    status: 'IDLE',
    elapsedMs: 0,
    pageLog: [],
    trace: [],
    v2PayloadKeys: null
  };
  const reportTrace = Array.isArray(trace) && trace.length > 0
    ? trace
    : (Array.isArray(effectiveReport?.trace) ? effectiveReport.trace : []);
  const report = {
    extensionVersion: version,
    browser: nav.userAgent || 'unknown',
    os: nav.platform || 'unknown',
    provider: providerId,
    destinationProvider: destination,
    pageHash: pageUrl ? hashUrlSafe(pageUrl) : null,
    messageCount: effectiveReport?.messageCount ?? summary?.roleCounts?.shownTurns ?? summary?.stats?.messages ?? null,
    selectorHealth: selectorHealth || null,
    stage: effectiveReport?.stage || null,
    elapsedMs: effectiveReport?.elapsedMs ?? 0,
    pageLog: Array.isArray(effectiveReport?.pageLog) ? effectiveReport.pageLog : [],
    v2PayloadKeys: effectiveReport?.v2PayloadKeys || null,
    ...(effectiveReport?.dropLedger ? { dropLedger: effectiveReport.dropLedger } : {}),
    ...(Array.isArray(effectiveReport?.contentTypesSeen) ? { contentTypesSeen: effectiveReport.contentTypesSeen } : {}),
    traceLast50: reportTrace.slice(-50),
    verificationReport: effectiveReport,
    handoff: {
      deliveryMode,
      partCount: summary?.partCount ?? null,
      totalBytes: summary?.totalBytes ?? null
    },
    lastErrorCode: error?.code || null,
    timestamp: new Date().toISOString()
  };
  return JSON.stringify(report, null, 2);
}
