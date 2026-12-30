/**
 * Normalizes a numeric Unix timestamp (seconds or milliseconds) to epoch ms.
 * Values < 1e11 are treated as seconds and multiplied by 1000.
 */
export function normalizeTimestampToMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value < 1e11 ? Math.round(value * 1000) : value;
}

/**
 * Formats a Unix timestamp (seconds or milliseconds), Date, or date string as YYYY-MM-DD.
 */
export function formatShortDate(value) {
  if (value === null || value === undefined || value === '') return null;
  try {
    const normalized = typeof value === 'number' ? normalizeTimestampToMs(value) : value;
    if (normalized === null) return null;
    const d = normalized instanceof Date ? normalized : new Date(normalized);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().slice(0, 10);
  } catch {
    return null;
  }
}
