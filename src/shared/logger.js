const SENSITIVE_KEY_PATTERN = /^(token|accessToken|cookie|authorization|password|secret|messages|content|text|code|continuationPrompt|shortPrompt)$/i;
const SENSITIVE_VALUE_PATTERNS = [
  [/Bearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]'],
  [/\b(?:cookie|set-cookie|authorization)\s*:\s*[^\r\n]+/gi, '[REDACTED_HEADER]'],
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g, '[REDACTED_JWT]'],
  [/\bsk-[A-Za-z0-9_-]{12,}/g, '[REDACTED_KEY]']
];

export function redactSensitiveText(str) {
  let out = String(str ?? '');
  for (const [pattern, replacement] of SENSITIVE_VALUE_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== 'object') return typeof meta === 'string' ? redactSensitiveText(meta) : meta;
  if (Array.isArray(meta)) return `[Array(${meta.length})]`;
  const safe = {};
  for (const [key, val] of Object.entries(meta)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      safe[key] = '[REDACTED]';
    } else if (val && typeof val === 'object') {
      safe[key] = sanitizeMeta(val);
    } else if (typeof val === 'string') {
      safe[key] = redactSensitiveText(val);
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
      // eslint-disable-next-line no-console
      console.log(`[PHERO] ${message}`, sanitizeMeta(meta));
    } else {
      // eslint-disable-next-line no-console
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
    console.error(`[PHERO] ERROR: ${redactSensitiveText(message)} - ${redactSensitiveText(errMessage)}`);
  }
}