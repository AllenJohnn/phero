/**
 * Maps raw errors to actionable user-facing guidance and produces
 * non-sensitive diagnostic snapshots for bug reports.
 */

export function formatActionableError(rawError, context = {}) {
  const message =
    typeof rawError === 'string'
      ? rawError
      : rawError instanceof Error
      ? rawError.message
      : 'Unexpected transfer error.';

  const lower = message.toLowerCase();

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
    lower.includes('api') ||
    lower.includes('404') ||
    lower.includes('405') ||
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
  version = '0.1.0'
} = {}) {
  const payload = {
    extensionVersion: version,
    sourceProvider: providerId,
    destinationProvider: destination,
    deliveryMode,
    completeness: summary?.completeness || null,
    captureMethod: summary?.method || null,
    messageCount: summary?.stats?.messages ?? null,
    totalBytes: summary?.totalBytes ?? null,
    partCount: summary?.partCount ?? null,
    warnings: Array.isArray(summary?.warnings) ? summary.warnings : [],
    selectorHealth: Array.isArray(selectorHealth?.lines) ? selectorHealth.lines : null,
    errorCode: error?.code || null,
    errorTitle: error?.title || null,
    timestamp: new Date().toISOString()
  };
  return JSON.stringify(payload, null, 2);
}
