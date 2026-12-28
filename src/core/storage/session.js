import { Logger } from '../../shared/logger.js';
const SESSION_STORAGE_KEY_PREFIX = 'phero_handoff_';
export const HANDOFF_DEFAULT_TTL_MS = 5 * 60 * 1000;
export const HANDOFF_HARD_CAP_MS = 30 * 60 * 1000;

export function computeSlidingExpiresAt(createdAt, now = Date.now(), ttlMs = HANDOFF_DEFAULT_TTL_MS, hardCapMs = HANDOFF_HARD_CAP_MS) {
  const baseCreated = typeof createdAt === 'number' && Number.isFinite(createdAt) ? createdAt : now;
  const hardCapAt = baseCreated + hardCapMs;
  if (now >= hardCapAt) return hardCapAt;
  return Math.min(now + ttlMs, hardCapAt);
}

export function isHandoffExpired(payload, now = Date.now()) {
  if (!payload) return true;
  if (typeof payload.createdAt === 'number' && Number.isFinite(payload.createdAt)) {
    if (now > payload.createdAt + HANDOFF_HARD_CAP_MS) return true;
  }
  if (typeof payload.expiresAt === 'number' && Number.isFinite(payload.expiresAt)) {
    if (now > payload.expiresAt) return true;
  }
  return false;
}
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
    const destKey = `${SESSION_STORAGE_KEY_PREFIX}${payload.destinationProvider}`;
    const data = {
      [directKey]: payload,
      [destKey]: payload
    };
    if (payload.targetTabId != null) {
      data[`${SESSION_STORAGE_KEY_PREFIX}tab_${payload.targetTabId}`] = payload;
    }
    await storage.set(data);
    Logger.info('Saved handoff to ephemeral session storage', {
      handoffId: payload.handoffId,
      destination: payload.destinationProvider,
      targetTabId: payload.targetTabId ?? null
    });
  }
  static async getPendingHandoff(destination, tabId = null) {
    const storage = this.getStorageArea();
    let payload = null;
    let matchedVia = null;

    if (tabId != null) {
      const tabKey = `${SESSION_STORAGE_KEY_PREFIX}tab_${tabId}`;
      const tabResult = await storage.get(tabKey);
      if (tabResult?.[tabKey]) {
        payload = tabResult[tabKey];
        matchedVia = 'tab';
      }
    }

    if (!payload && destination) {
      const destKey = `${SESSION_STORAGE_KEY_PREFIX}${destination}`;
      const destResult = await storage.get(destKey);
      if (destResult?.[destKey]) {
        payload = destResult[destKey];
        matchedVia = 'destination';
      }
    }

    if (!payload && destination) {
      const all = await storage.get(null);
      const candidates = Object.entries(all || {})
        .filter(([k, v]) => k.startsWith(`${SESSION_STORAGE_KEY_PREFIX}id_`) && v?.destinationProvider === destination)
        .map(([, v]) => v)
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      if (candidates.length > 0) {
        payload = candidates[0];
        matchedVia = 'scan';
      }
    }

    if (!payload) {
      Logger.warn('getPendingHandoff returning null: not found', {
        destination: destination ?? null,
        tabId: tabId ?? null
      });
      return null;
    }
    if (isHandoffExpired(payload)) {
      Logger.warn('getPendingHandoff returning null: expired', {
        handoffId: payload.handoffId,
        destination: payload.destinationProvider,
        tabId: tabId ?? null
      });
      await this.clearHandoff(payload.handoffId, payload.destinationProvider, payload.targetTabId);
      return null;
    }
    if (destination && payload.destinationProvider !== destination) {
      Logger.warn('getPendingHandoff returning null: destination mismatch', {
        handoffId: payload.handoffId,
        expectedDestination: payload.destinationProvider,
        actualDestination: destination,
        tabId: tabId ?? null
      });
      return null;
    }
    if (tabId != null && payload.targetTabId != null && payload.targetTabId !== tabId) {
      Logger.warn('getPendingHandoff targetTabId mismatch; allowing because destination provider matches and handoff is unexpired', {
        handoffId: payload.handoffId,
        expectedTabId: payload.targetTabId,
        actualTabId: tabId,
        destination,
        matchedVia
      });
    }
    return payload;
  }
  static async getHandoffRecordStatus(handoffId) {
    const storage = this.getStorageArea();
    const key = `${SESSION_STORAGE_KEY_PREFIX}id_${handoffId}`;
    const result = await storage.get(key);
    const payload = result?.[key];
    if (!payload) {
      return { handoff: null, reason: 'not found' };
    }
    if (isHandoffExpired(payload)) {
      await this.clearHandoff(handoffId, payload.destinationProvider, payload.targetTabId);
      return { handoff: null, reason: 'expired' };
    }
    return { handoff: payload, reason: null };
  }
  static async getHandoffById(handoffId) {
    const { handoff, reason } = await this.getHandoffRecordStatus(handoffId);
    if (!handoff) {
      Logger.warn(`getHandoffById returning null: ${reason}`, { handoffId });
    }
    return handoff;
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