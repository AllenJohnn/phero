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

  it('returns streamlined defaults with strict verification on and deep verify off', async () => {
    const settings = await getSettings();
    expect(settings).toMatchObject(DEFAULT_SETTINGS);
    expect(settings.defaultDestination).toBe('claude');
    expect(settings.strictVerification).toBe(true);
    expect(settings.deepVerifyAfterCapture).toBe(false);
    expect(settings.theme).toBe('system');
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
