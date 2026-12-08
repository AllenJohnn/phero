import { Logger } from '../../shared/logger.js';
const SESSION_STORAGE_KEY_PREFIX = 'phero_handoff_';
export const HANDOFF_DEFAULT_TTL_MS = 5 * 60 * 1000;
export class SessionStorageManager {
  static getStorageArea() {
    if (typeof chrome !== 'undefined' && chrome.storage?.session) {
      return chrome.storage.session;
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      return chrome.storage.local;
    }
    return {
      get: async _keys => ({}),
      set: async _items => {},
      remove: async _keys => {},
      clear: async () => {}
    };
  }
  static async saveHandoff(payload) {
    const storage = this.getStorageArea();
    const directKey = `${SESSION_STORAGE_KEY_PREFIX}id_${payload.handoffId}`;
    const targetKey = payload.targetTabId != null
      ? `${SESSION_STORAGE_KEY_PREFIX}tab_${payload.targetTabId}`
      : `${SESSION_STORAGE_KEY_PREFIX}${payload.destinationProvider}`;
    const data = {
      [targetKey]: payload,
      [directKey]: payload
    };
    await storage.set(data);
    Logger.info('Saved handoff to ephemeral session storage', {
      handoffId: payload.handoffId,
      destination: payload.destinationProvider,
      targetTabId: payload.targetTabId ?? null
    });
  }
  static async getPendingHandoff(destination, tabId = null) {
    const storage = this.getStorageArea();
    const key = tabId != null
      ? `${SESSION_STORAGE_KEY_PREFIX}tab_${tabId}`
      : `${SESSION_STORAGE_KEY_PREFIX}${destination}`;
    const result = await storage.get(key);
    const payload = result[key];
    if (!payload) return null;
    if (Date.now() > payload.expiresAt) {
      Logger.warn('Pending handoff has expired, purging', {
        handoffId: payload.handoffId
      });
      await this.clearHandoff(payload.handoffId, payload.destinationProvider, payload.targetTabId);
      return null;
    }
    if (tabId != null && payload.targetTabId !== tabId) {
      return null;
    }
    if (destination && payload.destinationProvider !== destination) {
      return null;
    }
    return payload;
  }
  static async getHandoffById(handoffId) {
    const storage = this.getStorageArea();
    const key = `${SESSION_STORAGE_KEY_PREFIX}id_${handoffId}`;
    const result = await storage.get(key);
    const payload = result[key];
    if (!payload) return null;
    if (Date.now() > payload.expiresAt) {
      await this.clearHandoff(handoffId, payload.destinationProvider, payload.targetTabId);
      return null;
    }
    return payload;
  }
  static async clearHandoff(handoffId, destination, tabId = null) {
    const storage = this.getStorageArea();
    const directKey = `${SESSION_STORAGE_KEY_PREFIX}id_${handoffId}`;
    const keysToRemove = [directKey];
    let resolvedDestination = destination;
    let resolvedTabId = tabId;
    if (!resolvedDestination || resolvedTabId == null) {
      const result = await storage.get(directKey);
      const stored = result?.[directKey];
      if (!resolvedDestination) resolvedDestination = stored?.destinationProvider;
      if (resolvedTabId == null) resolvedTabId = stored?.targetTabId ?? null;
    }
    if (resolvedDestination) {
      keysToRemove.push(`${SESSION_STORAGE_KEY_PREFIX}${resolvedDestination}`);
    }
    if (resolvedTabId != null) {
      keysToRemove.push(`${SESSION_STORAGE_KEY_PREFIX}tab_${resolvedTabId}`);
    }
    await storage.remove(keysToRemove);
    Logger.info('Cleared ephemeral handoff payload', {
      handoffId
    });
  }
}