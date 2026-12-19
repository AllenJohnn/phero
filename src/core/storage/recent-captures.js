export const RECENT_CAPTURES_KEY = 'phero_recent_captures';
export const LAST_HANDOFF_KEY = 'phero_last_handoff';
export const MAX_RECENT_CAPTURES = 10;

function getLocal() {
  return typeof chrome !== 'undefined' && chrome.storage?.local ? chrome.storage.local : null;
}

/**
 * Stores metadata-only summary of recent captures (never message text or tokens).
 */
export async function recordRecentCapture(entry) {
  const storage = getLocal();
  if (!storage || !entry) return [];
  const safeEntry = {
    title: String(entry.title || 'Conversation').slice(0, 80),
    provider: entry.provider || 'chatgpt',
    completeness: entry.completeness || 'UNKNOWN',
    messageCount: Number(entry.messageCount) || 0,
    method: entry.method || 'API',
    timestamp: Date.now()
  };
  const existing = await getRecentCaptures();
  const next = [safeEntry, ...existing].slice(0, MAX_RECENT_CAPTURES);
  await storage.set({ [RECENT_CAPTURES_KEY]: next });
  return next;
}

export async function getRecentCaptures() {
  const storage = getLocal();
  if (!storage) return [];
  try {
    const res = await storage.get(RECENT_CAPTURES_KEY);
    return Array.isArray(res?.[RECENT_CAPTURES_KEY]) ? res[RECENT_CAPTURES_KEY] : [];
  } catch {
    return [];
  }
}

export async function clearRecentCaptures() {
  const storage = getLocal();
  if (!storage) return;
  await storage.remove(RECENT_CAPTURES_KEY);
}

export async function recordLastHandoff(result) {
  const storage = getLocal();
  if (!storage || !result) return null;
  const safe = {
    provider: result.provider || 'claude',
    status: result.status || 'UNKNOWN',
    timestamp: Date.now()
  };
  await storage.set({ [LAST_HANDOFF_KEY]: safe });
  return safe;
}

export async function getLastHandoff() {
  const storage = getLocal();
  if (!storage) return null;
  try {
    const res = await storage.get(LAST_HANDOFF_KEY);
    return res?.[LAST_HANDOFF_KEY] || null;
  } catch {
    return null;
  }
}

/**
 * Clears all PHERO local & session storage (and requests IndexedDB purge if available).
 */
export async function clearAllPheroData() {
  try {
    await chrome?.storage?.local?.clear?.();
  } catch {}
  try {
    await chrome?.storage?.session?.clear?.();
  } catch {}
  try {
    if (typeof indexedDB !== 'undefined') {
      await new Promise(resolve => {
        const req = indexedDB.deleteDatabase('phero_handoff_db');
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    }
  } catch {}
}
