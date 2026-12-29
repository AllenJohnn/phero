import { DEFAULT_MARKDOWN_PART_BYTES } from '../context/markdown-renderer.js';
import { migrateSettings, CURRENT_SCHEMA_VERSION } from './migrations.js';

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
  strictVerification: true,
  deepVerifyAfterCapture: false,
  theme: 'system',
  debugLogging: false,
  experimentalGeminiRpc: false,
  onboardingDismissed: false,
  verboseDiagnostics: false,
  schemaVersion: CURRENT_SCHEMA_VERSION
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
    return migrateSettings({
      ...saved,
      ...(legacyDelivery && !saved.defaultDeliveryMode ? { defaultDeliveryMode: legacyDelivery } : {})
    }, DEFAULT_SETTINGS);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(partial) {
  const storage = getLocalStorage();
  const current = await getSettings();
  const next = migrateSettings({
    ...current,
    ...partial,
    schemaVersion: CURRENT_SCHEMA_VERSION
  }, DEFAULT_SETTINGS);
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
