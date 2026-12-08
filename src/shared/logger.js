const SENSITIVE_KEY_PATTERN = /^(token|accessToken|cookie|authorization|password|secret|messages|content|text|code|continuationPrompt|shortPrompt)$/i;

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== 'object') return meta;
  if (Array.isArray(meta)) return `[Array(${meta.length})]`;
  const safe = {};
  for (const [key, val] of Object.entries(meta)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      safe[key] = '[REDACTED]';
    } else if (val && typeof val === 'object') {
      safe[key] = sanitizeMeta(val);
    } else {
      safe[key] = val;
    }
  }
  return safe;
}

export class Logger {
  static enabled = false;
  static setEnabled(val) {
    Logger.enabled = Boolean(val);
  }
  static info(message, meta) {
    if (!Logger.enabled) return;
    if (meta !== undefined) {
      console.log(`[PHERO] ${message}`, sanitizeMeta(meta));
    } else {
      console.log(`[PHERO] ${message}`);
    }
  }
  static warn(message, meta) {
    if (!Logger.enabled) return;
    if (meta !== undefined) {
      console.warn(`[PHERO] ${message}`, sanitizeMeta(meta));
    } else {
      console.warn(`[PHERO] ${message}`);
    }
  }
  static error(message, error) {
    const errMessage = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error';
    console.error(`[PHERO] ERROR: ${message} - ${errMessage}`);
  }
}