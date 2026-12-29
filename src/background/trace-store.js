/**
 * Single-writer trace & per-tab report store in the background service worker.
 * Never stores auth tokens, cookies, raw message IDs, or conversation text.
 */

import { redactSensitiveText } from '../shared/logger.js';

const MAX_TRACE_ENTRIES = 200;
const TRACE_STORAGE_KEY = 'phero_shared_trace_v1';
const TAB_REPORT_PREFIX = 'phero_tab_report_';

const SENSITIVE_FIELDS = /token|cookie|authorization|password|secret|content|text|prompt|rawId/i;

function sanitizeValue(value, depth = 0) {
  if (depth > 3 || value === null || value === undefined) return value;
  if (typeof value === 'string') return redactSensitiveText(value).slice(0, 240);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 20).map(v => sanitizeValue(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_FIELDS.test(k)) continue;
      out[k] = sanitizeValue(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

let traceBuffer = [];
let hydrated = false;
const tabReportsMemory = new Map();

function getSessionStorage() {
  try {
    return globalThis.chrome?.storage?.session || null;
  } catch {
    return null;
  }
}

export async function hydrateTraceStore() {
  if (hydrated) return;
  hydrated = true;
  const session = getSessionStorage();
  if (!session?.get) return;
  try {
    const data = await session.get(TRACE_STORAGE_KEY);
    if (Array.isArray(data?.[TRACE_STORAGE_KEY])) {
      traceBuffer = data[TRACE_STORAGE_KEY].slice(-MAX_TRACE_ENTRIES);
    }
  } catch {}
}

export async function appendTraceEntry(entry = {}) {
  await hydrateTraceStore();
  const sanitized = {
    at: new Date().toISOString(),
    stage: typeof entry.stage === 'string' ? entry.stage.slice(0, 40) : 'general',
    event: typeof entry.event === 'string' ? entry.event.slice(0, 80) : 'log',
    ...(entry.tabId !== undefined && entry.tabId !== null ? { tabId: entry.tabId } : {}),
    ...(entry.provider ? { provider: String(entry.provider).slice(0, 24) } : {}),
    ...(entry.status ? { status: String(entry.status).slice(0, 40) } : {}),
    ...(entry.code ? { code: String(entry.code).slice(0, 60) } : {}),
    ...(entry.page !== undefined ? { page: entry.page } : {}),
    ...(entry.message ? { message: redactSensitiveText(String(entry.message)).slice(0, 240) } : {}),
    ...(entry.meta && typeof entry.meta === 'object' ? { meta: sanitizeValue(entry.meta) } : {})
  };
  traceBuffer.push(sanitized);
  if (traceBuffer.length > MAX_TRACE_ENTRIES) {
    traceBuffer = traceBuffer.slice(-MAX_TRACE_ENTRIES);
  }
  const session = getSessionStorage();
  if (session?.set) {
    try {
      await session.set({ [TRACE_STORAGE_KEY]: traceBuffer });
    } catch {}
  }
  return sanitized;
}

export async function getRecentTrace(limit = 50, tabId = null) {
  await hydrateTraceStore();
  const filtered = tabId !== null && tabId !== undefined
    ? traceBuffer.filter(e => e.tabId === undefined || e.tabId === tabId)
    : traceBuffer;
  return filtered.slice(-Math.max(1, Math.min(limit, MAX_TRACE_ENTRIES)));
}

export async function clearTraceStore() {
  traceBuffer = [];
  hydrated = true;
  const session = getSessionStorage();
  if (session?.remove) {
    try {
      await session.remove(TRACE_STORAGE_KEY);
    } catch {}
  }
}

export async function saveTabReport(tabId, reportPayload) {
  const keyId = tabId !== null && tabId !== undefined ? String(tabId) : 'default';
  const safePayload = {
    savedAt: new Date().toISOString(),
    tabId: keyId,
    status: reportPayload?.status || 'UNKNOWN',
    reasonCode: reportPayload?.reasonCode || null,
    method: reportPayload?.method || null,
    messageCount: reportPayload?.messageCount ?? null,
    cancelled: Boolean(reportPayload?.cancelled),
    pendingDecision: Boolean(reportPayload?.pendingDecision),
    verificationReport: reportPayload?.verificationReport
      ? sanitizeValue(reportPayload.verificationReport)
      : null
  };
  tabReportsMemory.set(keyId, safePayload);
  const session = getSessionStorage();
  if (session?.set) {
    try {
      await session.set({ [`${TAB_REPORT_PREFIX}${keyId}`]: safePayload });
    } catch {}
  }
  return safePayload;
}

export async function getTabReport(tabId) {
  const keyId = tabId !== null && tabId !== undefined ? String(tabId) : 'default';
  const session = getSessionStorage();
  if (session?.get) {
    try {
      const storageKey = `${TAB_REPORT_PREFIX}${keyId}`;
      const data = await session.get(storageKey);
      if (data?.[storageKey]) {
        return data[storageKey];
      }
    } catch {}
  }
  return tabReportsMemory.get(keyId) || null;
}

export function resetTraceStoreForTests() {
  traceBuffer = [];
  hydrated = false;
  tabReportsMemory.clear();
}
