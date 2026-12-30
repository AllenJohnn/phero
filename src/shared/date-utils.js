const MIN_VALID_TIMESTAMP_MS = Date.UTC(2015, 0, 1);
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Normalizes a numeric Unix timestamp (seconds or milliseconds) to epoch ms.
 * Values < 1e11 are treated as seconds and multiplied by 1000.
 * Values normalizing before 2015-01-01 (e.g., 0, placeholders, 1970-01-21) return null.
 */
export function normalizeTimestampToMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  const ms = value < 1e11 ? Math.round(value * 1000) : value;
  return ms < MIN_VALID_TIMESTAMP_MS ? null : ms;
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
    const ms = d.getTime();
    if (Number.isNaN(ms) || ms < MIN_VALID_TIMESTAMP_MS) return null;
    return d.toISOString().slice(0, 10);
  } catch {
    return null;
  }
}

/**
 * Formats a valid date value as "12 Mar 2026" in UTC (avoids timezone day shifts).
 */
function formatDisplayDate(value) {
  const iso = formatShortDate(value);
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS_SHORT[m - 1]} ${y}`;
}

function resolveRangeIsoBounds(range) {
  if (!range || typeof range !== 'object') return null;
  const a = formatShortDate(range.start);
  const b = formatShortDate(range.end);
  if (!a && !b) return null;
  if (!a) return { startIso: b, endIso: b };
  if (!b) return { startIso: a, endIso: a };
  return a <= b ? { startIso: a, endIso: b } : { startIso: b, endIso: a };
}

/**
 * Computes { start, end } (epoch ms min/max) from message create_time/timestamp fields.
 * Ignores null/0/placeholder/pre-2015 timestamps regardless of array order.
 */
export function computeMessageDateRange(messages = []) {
  let min = Infinity;
  let max = -Infinity;
  for (const msg of messages) {
    const ms = normalizeTimestampToMs(msg?.create_time ?? msg?.timestamp);
    if (ms === null) continue;
    if (ms < min) min = ms;
    if (ms > max) max = ms;
  }
  return min <= max ? { start: min, end: max } : null;
}

/**
 * Formats a date range as "2026-03-12 → 2026-12-30" (or single date if same day).
 */
export function formatDateRangeIso(range) {
  const bounds = resolveRangeIsoBounds(range);
  if (!bounds) return null;
  return bounds.startIso === bounds.endIso
    ? bounds.startIso
    : `${bounds.startIso} → ${bounds.endIso}`;
}

/**
 * Formats a date range as "12 Mar 2026 → 30 Dec 2026" (or single date if same day).
 */
export function formatDateRangeLabel(range) {
  const bounds = resolveRangeIsoBounds(range);
  if (!bounds) return null;
  const startText = formatDisplayDate(bounds.startIso);
  const endText = formatDisplayDate(bounds.endIso);
  return bounds.startIso === bounds.endIso ? startText : `${startText} → ${endText}`;
}
