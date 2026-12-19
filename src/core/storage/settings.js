import { DEFAULT_MARKDOWN_PART_BYTES } from '../context/markdown-renderer.js';

export const SETTINGS_STORAGE_KEY = 'phero_settings';
export const DELIVERY_PREFERENCE_KEY = 'phero_delivery_mode';

export const DEFAULT_LARGE_CHAT_BYTES = 8 * 1024 * 1024;
export const DEFAULT_LARGE_CHAT_MAX_PARTS = 6;
export const DEFAULT_LARGE_CHAT_RECENT_COUNT = 20;

export const DEFAULT_SETTINGS = {
  defaultDeliveryMode: 'auto', // 'auto' | 'file' | 'text'
  partSizeBytes: DEFAULT_MARKDOWN_PART_BYTES,
  largeChatThresholdBytes: DEFAULT_LARGE_CHAT_BYTES,
  largeChatMaxParts: DEFAULT_LARGE_CHAT_MAX_PARTS,
  largeChatRecentCount: DEFAULT_LARGE_CHAT_RECENT_COUNT,
  includeThinkingAndTools: false,
  includeToolAndSystem: false,
  debugLogging: false,
  experimentalGeminiRpc: false,
  onboardingDismissed: false
};

function getLocalStorage() {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    return chrome.storage.local;
  }
  return null;
}

export async function getSettings() {
  const storage = getLocalStorage();
  if (!storage) return { ...DEFAULT_SETTINGS };
  try {
    const res = await storage.get([SETTINGS_STORAGE_KEY, DELIVERY_PREFERENCE_KEY]);
    const saved = res?.[SETTINGS_STORAGE_KEY] || {};
    const legacyDelivery = res?.[DELIVERY_PREFERENCE_KEY];
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      ...(legacyDelivery && !saved.defaultDeliveryMode ? { defaultDeliveryMode: legacyDelivery } : {})
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(partial) {
  const storage = getLocalStorage();
  const current = await getSettings();
  const next = {
    ...current,
    ...partial
  };
  if (storage) {
    await storage.set({
      [SETTINGS_STORAGE_KEY]: next,
      [DELIVERY_PREFERENCE_KEY]: next.defaultDeliveryMode
    });
  }
  return next;
}

export async function getDeliveryModePreference() {
  const storage = getLocalStorage();
  if (!storage) return null;
  try {
    const res = await storage.get([DELIVERY_PREFERENCE_KEY, SETTINGS_STORAGE_KEY]);
    return res?.[DELIVERY_PREFERENCE_KEY] || res?.[SETTINGS_STORAGE_KEY]?.defaultDeliveryMode || null;
  } catch {
    return null;
  }
}

export async function saveDeliveryModePreference(mode) {
  const storage = getLocalStorage();
  if (!storage) return mode;
  await storage.set({ [DELIVERY_PREFERENCE_KEY]: mode });
  return mode;
}
