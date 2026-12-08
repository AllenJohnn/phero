import { SessionStorageManager, HANDOFF_DEFAULT_TTL_MS } from '../core/storage/session.js';
import { defaultHandoffIdbStore } from '../core/storage/handoff-idb.js';
import { AdapterRegistry } from '../adapters/registry.js';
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
      const registry = AdapterRegistry.getInstance();
      const destAdapter = registry.getAdapter(payload.destinationProvider);
      if (!destAdapter) {
        throw new Error(`Unsupported destination provider: ${payload.destinationProvider}`);
      }
      const destinationUrl = destAdapter.getDestinationUrl();
      const tab = await chrome.tabs.create({
        url: destinationUrl,
        active: true
      });
      await SessionStorageManager.saveHandoff({
        ...payload,
        targetTabId: tab?.id ?? null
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
    if (!handoff) return null;
    // Start/refresh 5-minute TTL window from destination tab load
    if (!handoff.destinationLoadedAt) {
      const updated = {
        ...handoff,
        destinationLoadedAt: Date.now(),
        expiresAt: Date.now() + HANDOFF_DEFAULT_TTL_MS
      };
      await SessionStorageManager.saveHandoff(updated);
      return updated;
    }
    return handoff;
  }
  async getMarkdownChunk(handoffId, { partIndex = 1, offset = 0 } = {}, tabId = null) {
    const handoff = await SessionStorageManager.getHandoffById(handoffId);
    if (!handoff) {
      await this.idbStore.deleteHandoff(handoffId);
      return null;
    }
    if (tabId != null && handoff.targetTabId != null && handoff.targetTabId !== tabId) {
      return null;
    }
    return this.idbStore.getChunk(handoffId, { partIndex, offset });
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
    } catch {}
  }
}