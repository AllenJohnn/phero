import { describe, it, expect, beforeEach } from 'vitest';
import {
  DEFAULT_SETTINGS,
  getSettings,
  saveSettings,
  getDeliveryModePreference,
  saveDeliveryModePreference
} from '@/core/storage/settings.js';

describe('Settings & Delivery Mode Storage', () => {
  beforeEach(async () => {
    const keys = await chrome.storage.local.get(null);
    if (keys && Object.keys(keys).length > 0) {
      await chrome.storage.local.remove(Object.keys(keys));
    }
  });

  it('returns defaults with thinking/tools off and debug logging off', async () => {
    const settings = await getSettings();
    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect(settings.includeThinkingAndTools).toBe(false);
    expect(settings.strictVerification).toBe(true);
    expect(settings.theme).toBe('system');
    expect(settings.debugLogging).toBe(false);
    expect(settings.experimentalGeminiRpc).toBe(false);
  });

  it('persists and merges updated settings and delivery preference', async () => {
    await saveSettings({ partSizeBytes: 500000, debugLogging: true });
    await saveDeliveryModePreference('text');

    const settings = await getSettings();
    expect(settings.partSizeBytes).toBe(500000);
    expect(settings.debugLogging).toBe(true);
    expect(await getDeliveryModePreference()).toBe('text');
  });
});
