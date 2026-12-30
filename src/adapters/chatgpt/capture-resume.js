const RESUME_KEY_PREFIX = 'phero_chatgpt_resume_';
export const RESUME_TTL_MS = 10 * 60 * 1000; // 10 minutes

const memoryCache = new Map();

function getTabSessionStorage() {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
    if (typeof globalThis.sessionStorage !== 'undefined' && globalThis.sessionStorage) {
      return globalThis.sessionStorage;
    }
  } catch { /* ignore */ }
  return null;
}

export function savePartialCaptureResume(conversationId, state) {
  if (!conversationId || !state) return;
  const entry = {
    conversationId,
    savedAt: Date.now(),
    expiresAt: Date.now() + RESUME_TTL_MS,
    title: state.title || 'ChatGPT Conversation',
    currentNode: state.currentNode || null,
    hasVersions: Boolean(state.hasVersions),
    lastCursor: state.lastCursor || null,
    lastCursorUrl: state.lastCursorUrl || null,
    lockedParam: state.lockedParam || null,
    seenCursors: Array.isArray(state.seenCursors) ? state.seenCursors : [],
    pagesNewestToOldest: Array.isArray(state.pagesNewestToOldest) ? state.pagesNewestToOldest : [],
    pageSizes: Array.isArray(state.pageSizes) ? state.pageSizes : [],
    pageMeta: Array.isArray(state.pageMeta) ? state.pageMeta : [],
    totalBytes: state.totalBytes || 0
  };
  memoryCache.set(conversationId, entry);
  const storage = getTabSessionStorage();
  if (storage) {
    try {
      storage.setItem(`${RESUME_KEY_PREFIX}${conversationId}`, JSON.stringify(entry));
    } catch {
      // Quota exceeded in sessionStorage; keep in-memory copy for this tab session
    }
  }
}

export function loadPartialCaptureResume(conversationId, now = Date.now()) {
  if (!conversationId) return null;
  let entry = memoryCache.get(conversationId) || null;
  if (!entry) {
    const storage = getTabSessionStorage();
    if (storage) {
      try {
        const raw = storage.getItem(`${RESUME_KEY_PREFIX}${conversationId}`);
        if (raw) entry = JSON.parse(raw);
      } catch { /* ignore */ }
    }
  }
  if (!entry) return null;
  if (entry.expiresAt && now > entry.expiresAt) {
    clearPartialCaptureResume(conversationId);
    return null;
  }
  return entry;
}

export function clearPartialCaptureResume(conversationId) {
  if (!conversationId) return;
  memoryCache.delete(conversationId);
  const storage = getTabSessionStorage();
  if (storage) {
    try {
      storage.removeItem(`${RESUME_KEY_PREFIX}${conversationId}`);
    } catch { /* ignore */ }
  }
}
