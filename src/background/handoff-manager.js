import {
  SessionStorageManager,
  HANDOFF_DEFAULT_TTL_MS,
  computeSlidingExpiresAt
} from '../core/storage/session.js';
import { defaultHandoffIdbStore } from '../core/storage/handoff-idb.js';
import { getProviderMeta } from '../shared/provider-meta.js';
import { Logger } from '../shared/logger.js';

export class BackgroundHandoffManager {
  static getInstance() {
    if (!BackgroundHandoffManager.instance) {
      BackgroundHandoffManager.instance = new BackgroundHandoffManager();
    }
    return BackgroundHandoffManager.instance;
  }
  constructor(idbStore = defaultHandoffIdbStore) {
    this.idbStore = idbStore;
    this._pendingStart = null;
  }
  async startHandoff(payload) {
    let resolveStart;
    const startGate = new Promise(resolve => {
      resolveStart = resolve;
    });
    this._pendingStart = startGate;
    try {
      Logger.info('Starting handoff process in background', {
        source: payload.sourceProvider,
        destination: payload.destinationProvider
      });
      const destMeta = getProviderMeta(payload.destinationProvider);
      if (!destMeta) {
        throw new Error(`Unsupported destination provider: ${payload.destinationProvider}`);
      }
      const destinationUrl = destMeta.destinationUrl;
      const now = Date.now();
      const createdAt = typeof payload.createdAt === 'number' && Number.isFinite(payload.createdAt) ? payload.createdAt : now;
      const expiresAt = typeof payload.expiresAt === 'number' && Number.isFinite(payload.expiresAt)
        ? payload.expiresAt
        : computeSlidingExpiresAt(createdAt, now, HANDOFF_DEFAULT_TTL_MS);
      const normalizedPayload = {
        ...payload,
        createdAt,
        expiresAt
      };
      // Persist pending handoff in storage before opening the tab so an MV3 service worker
      // restart cannot lose it between tab creation and metadata persistence.
      await SessionStorageManager.saveHandoff({
        ...normalizedPayload,
        targetTabId: null
      });
      let tab;
      try {
        tab = await chrome.tabs.create({
          url: destinationUrl,
          active: true
        });
      } catch (createErr) {
        await SessionStorageManager.clearHandoff(normalizedPayload.handoffId, normalizedPayload.destinationProvider).catch(() => {});
        throw createErr;
      }
      if (!tab || tab.id == null) {
        throw new Error('Could not open destination tab.');
      }
      await SessionStorageManager.saveHandoff({
        ...normalizedPayload,
        targetTabId: tab.id
      });
      Logger.info('Destination tab created', {
        tabId: tab.id ?? 0,
        url: destinationUrl
      });
      return {
        success: true,
        tabId: tab.id
      };
    } catch (err) {
      Logger.error('Failed to initiate handoff', err);
      await this.idbStore.deleteHandoff(payload?.handoffId).catch(() => {});
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to create destination tab'
      };
    } finally {
      resolveStart();
      if (this._pendingStart === startGate) {
        this._pendingStart = null;
      }
    }
  }
  async appendMarkdownChunk(message) {
    return this.idbStore.appendPartChunk(message.handoffId, {
      partIndex: message.partIndex,
      totalParts: message.totalParts,
      filename: message.filename,
      chunk: message.chunk,
      done: message.done,
      expiresAt: message.expiresAt
    });
  }
  async getPendingHandoff(destinationProvider, tabId = null) {
    if (this._pendingStart) {
      await this._pendingStart;
    }
    const handoff = await SessionStorageManager.getPendingHandoff(destinationProvider, tabId);
    if (!handoff) {
      await this.idbStore.purge({ now: Date.now() }).catch(() => {});
      Logger.warn('BackgroundHandoffManager.getPendingHandoff returning null', {
        destinationProvider: destinationProvider ?? null,
        tabId: tabId ?? null
      });
      return null;
    }
    // Extend sliding 5-minute TTL window (capped at 30 minutes from creation) on session and IDB records
    const now = Date.now();
    const createdAt = typeof handoff.createdAt === 'number' && Number.isFinite(handoff.createdAt) ? handoff.createdAt : now;
    const expiresAt = computeSlidingExpiresAt(createdAt, now, HANDOFF_DEFAULT_TTL_MS);
    const updated = {
      ...handoff,
      createdAt,
      destinationLoadedAt: handoff.destinationLoadedAt || now,
      expiresAt
    };
    await SessionStorageManager.saveHandoff(updated);
    if (typeof this.idbStore.extendExpiry === 'function') {
      await this.idbStore.extendExpiry(handoff.handoffId, expiresAt, now);
    }
    return updated;
  }
  async getMarkdownChunk(handoffId, { partIndex = 1, offset = 0 } = {}, tabId = null, destinationProvider = null) {
    const { handoff, reason } = await SessionStorageManager.getHandoffRecordStatus(handoffId);
    if (!handoff) {
      Logger.warn(`getMarkdownChunk returning null: ${reason}`, {
        handoffId,
        partIndex,
        offset,
        tabId: tabId ?? null
      });
      await this.idbStore.deleteHandoff(handoffId);
      return null;
    }
    if (destinationProvider && handoff.destinationProvider !== destinationProvider) {
      Logger.warn('getMarkdownChunk returning null: destination mismatch', {
        handoffId,
        expectedDestination: handoff.destinationProvider,
        actualDestination: destinationProvider,
        tabId: tabId ?? null
      });
      return null;
    }
    if (tabId != null && handoff.targetTabId != null && handoff.targetTabId !== tabId) {
      Logger.warn('getMarkdownChunk targetTabId mismatch; allowing because destination provider matches and handoff is unexpired', {
        handoffId,
        expectedTabId: handoff.targetTabId,
        actualTabId: tabId,
        destinationProvider: handoff.destinationProvider
      });
    }
    const chunk = await this.idbStore.getChunk(handoffId, { partIndex, offset });
    if (!chunk) {
      Logger.warn('getMarkdownChunk returning null: chunk not found or expired in IndexedDB', {
        handoffId,
        partIndex,
        offset,
        tabId: tabId ?? null
      });
    } else {
      const now = Date.now();
      const createdAt = typeof handoff.createdAt === 'number' && Number.isFinite(handoff.createdAt) ? handoff.createdAt : now;
      const nextExpiresAt = computeSlidingExpiresAt(createdAt, now, HANDOFF_DEFAULT_TTL_MS);
      await SessionStorageManager.saveHandoff({
        ...handoff,
        createdAt,
        expiresAt: nextExpiresAt
      });
      if (typeof this.idbStore.extendExpiry === 'function') {
        await this.idbStore.extendExpiry(handoffId, nextExpiresAt, now).catch(() => {});
      }
    }
    return chunk;
  }
  async clearHandoff(handoffId, destination, tabId = null) {
    await SessionStorageManager.clearHandoff(handoffId, destination, tabId);
    await this.idbStore.deleteHandoff(handoffId);
  }
  async purgeAllOnStartup() {
    await this.idbStore.purge({ all: true });
    try {
      const storage = SessionStorageManager.getStorageArea();
      const allItems = await storage.get(null);
      const pheroKeys = Object.keys(allItems || {}).filter(k => k.startsWith('phero_handoff_'));
      if (pheroKeys.length > 0) {
        await storage.remove(pheroKeys);
      }
    } catch { /* ignore */ }
  }
}