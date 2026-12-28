import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SessionStorageManager } from '@/core/storage/session.js';
import { BackgroundHandoffManager } from '@/background/handoff-manager.js';
import { HandoffIndexedDBStore } from '@/core/storage/handoff-idb.js';
import { Logger } from '@/shared/logger.js';
describe('Handoff Ephemeral Storage & Lifecycle', () => {
  beforeEach(async () => {
    await chrome.storage.session.clear();
    Logger.setEnabled(false);
  });
  afterEach(() => {
    Logger.setEnabled(false);
  });
  const mockPayload = {
    handoffId: 'test-session-999',
    sourceProvider: 'chatgpt',
    destinationProvider: 'claude',
    conversation: {
      id: 'chat-1',
      title: 'Testing',
      sourceProvider: 'chatgpt',
      createdAt: Date.now(),
      messages: []
    },
    continuationPrompt: 'You are continuing...',
    createdAt: Date.now(),
    expiresAt: Date.now() + 5 * 60 * 1000,
    status: 'opening_destination',
    isCompletenessVerified: true,
    totalMessagesExtracted: 4
  };
  it('saves and retrieves pending handoff for destination provider', async () => {
    await SessionStorageManager.saveHandoff(mockPayload);
    const retrieved = await SessionStorageManager.getPendingHandoff('claude');
    expect(retrieved).toBeDefined();
    expect(retrieved?.handoffId).toBe('test-session-999');
    expect(retrieved?.continuationPrompt).toBe('You are continuing...');
  });
  it('purges expired handoff payload automatically', async () => {
    const expiredPayload = {
      ...mockPayload,
      handoffId: 'expired-123',
      expiresAt: Date.now() - 1000 // Expired 1 second ago
    };
    await SessionStorageManager.saveHandoff(expiredPayload);
    const retrieved = await SessionStorageManager.getPendingHandoff('claude');
    expect(retrieved).toBeNull();
  });
  it('clears handoff on completion', async () => {
    await SessionStorageManager.saveHandoff(mockPayload);
    await SessionStorageManager.clearHandoff(mockPayload.handoffId, 'claude');
    const retrieved = await SessionStorageManager.getPendingHandoff('claude');
    expect(retrieved).toBeNull();
  });
  it('saves and retrieves pending handoff for Gemini destination', async () => {
    const geminiPayload = {
      ...mockPayload,
      handoffId: 'gemini-handoff-001',
      destinationProvider: 'gemini',
      continuationPrompt: 'You are continuing in Gemini...'
    };
    await SessionStorageManager.saveHandoff(geminiPayload);
    const retrieved = await SessionStorageManager.getPendingHandoff('gemini');
    expect(retrieved).toBeDefined();
    expect(retrieved?.handoffId).toBe('gemini-handoff-001');
    expect(retrieved?.destinationProvider).toBe('gemini');
    expect(retrieved?.continuationPrompt).toBe('You are continuing in Gemini...');
  });
  it('clears both id and destination keys via PHERO_CLEAR_HANDOFF even when destination is omitted', async () => {
    await import('@/background/index.js');
    const listener = chrome.runtime.onMessage.addListener.mock.calls.at(-1)?.[0];
    expect(typeof listener).toBe('function');

    await SessionStorageManager.saveHandoff(mockPayload);
    expect(await SessionStorageManager.getPendingHandoff('claude')).not.toBeNull();

    await new Promise(resolve => {
      listener({ type: 'PHERO_CLEAR_HANDOFF', handoffId: mockPayload.handoffId }, {}, resolve);
    });

    expect(await SessionStorageManager.getPendingHandoff('claude')).toBeNull();
    expect(await SessionStorageManager.getHandoffById(mockPayload.handoffId)).toBeNull();
  });
  it('allows matching destination tab on targetTabId mismatch when unexpired, isolates other destinations, and clears after consume', async () => {
    await import('@/background/index.js');
    const listener = chrome.runtime.onMessage.addListener.mock.calls.at(-1)?.[0];
    expect(typeof listener).toBe('function');

    chrome.tabs.create.mockResolvedValueOnce({ id: 202, url: 'https://claude.ai/new' });

    const startRes = await new Promise(resolve => {
      listener({
        type: 'PHERO_START_HANDOFF',
        sourceProvider: 'chatgpt',
        destinationProvider: 'claude',
        payload: { ...mockPayload, handoffId: 'tab-isolated-handoff' }
      }, { tab: { id: 101 } }, resolve);
    });
    expect(startRes.success).toBe(true);
    expect(startRes.tabId).toBe(202);

    const wrongDestRes = await new Promise(resolve => {
      listener({ type: 'PHERO_GET_PENDING_HANDOFF', destinationProvider: 'gemini' }, { tab: { id: 303 } }, resolve);
    });
    expect(wrongDestRes.handoff).toBeNull();

    const mismatchedTabRes = await new Promise(resolve => {
      listener({ type: 'PHERO_GET_PENDING_HANDOFF', destinationProvider: 'claude' }, { tab: { id: 303 } }, resolve);
    });
    expect(mismatchedTabRes.handoff).not.toBeNull();
    expect(mismatchedTabRes.handoff.handoffId).toBe('tab-isolated-handoff');

    const rightTabRes = await new Promise(resolve => {
      listener({ type: 'PHERO_GET_PENDING_HANDOFF', destinationProvider: 'claude' }, { tab: { id: 202 } }, resolve);
    });
    expect(rightTabRes.handoff).not.toBeNull();
    expect(rightTabRes.handoff.handoffId).toBe('tab-isolated-handoff');

    await new Promise(resolve => {
      listener({ type: 'PHERO_CLEAR_HANDOFF', handoffId: 'tab-isolated-handoff' }, { tab: { id: 202 } }, resolve);
    });
    const afterClear = await new Promise(resolve => {
      listener({ type: 'PHERO_GET_PENDING_HANDOFF', destinationProvider: 'claude' }, { tab: { id: 202 } }, resolve);
    });
    expect(afterClear.handoff).toBeNull();
  });

  it('logs reason for null results in getPendingHandoff and getMarkdownChunk (not found, expired, targetTabId mismatch)', async () => {
    Logger.setEnabled(true);
    const warnSpy = vi.spyOn(Logger, 'warn');
    const idb = new HandoffIndexedDBStore(null);
    const manager = new BackgroundHandoffManager(idb);

    // 1. Not found
    expect(await manager.getPendingHandoff('claude', 501)).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('not found'), expect.any(Object));
    expect(await manager.getMarkdownChunk('missing-id', { partIndex: 1, offset: 0 }, 501, 'claude')).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('not found'), expect.objectContaining({ handoffId: 'missing-id' }));

    // 2. Expired
    await SessionStorageManager.saveHandoff({
      ...mockPayload,
      handoffId: 'expired-mgr',
      targetTabId: 501,
      expiresAt: Date.now() - 1000
    });
    expect(await manager.getPendingHandoff('claude', 501)).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('expired'), expect.objectContaining({ handoffId: 'expired-mgr' }));

    await SessionStorageManager.saveHandoff({
      ...mockPayload,
      handoffId: 'expired-chunk',
      targetTabId: 501,
      expiresAt: Date.now() - 1000
    });
    expect(await manager.getMarkdownChunk('expired-chunk', { partIndex: 1, offset: 0 }, 501, 'claude')).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('expired'), expect.objectContaining({ handoffId: 'expired-chunk' }));

    // 3. targetTabId mismatch logged, allowed when destination matches and unexpired
    await SessionStorageManager.saveHandoff({
      ...mockPayload,
      handoffId: 'mismatch-ok',
      targetTabId: 501,
      expiresAt: Date.now() + 60_000
    });
    await idb.saveParts('mismatch-ok', [{ partIndex: 1, totalParts: 1, filename: 'p1.md', content: '# Hi' }], Date.now() + 60_000);
    const pending = await manager.getPendingHandoff('claude', 999);
    expect(pending?.handoffId).toBe('mismatch-ok');
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('targetTabId mismatch'), expect.objectContaining({ handoffId: 'mismatch-ok' }));

    const chunk = await manager.getMarkdownChunk('mismatch-ok', { partIndex: 1, offset: 0 }, 999, 'claude');
    expect(chunk?.chunk).toBe('# Hi');
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('targetTabId mismatch'), expect.objectContaining({ handoffId: 'mismatch-ok' }));

    // Destination mismatch still rejected
    expect(await manager.getMarkdownChunk('mismatch-ok', { partIndex: 1, offset: 0 }, 999, 'gemini')).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('destination mismatch'), expect.objectContaining({ handoffId: 'mismatch-ok' }));
    warnSpy.mockRestore();
  });

  it('survives an MV3 service worker restart because pending handoff and chunks live in storage, not memory', async () => {
    const sharedIdb = new HandoffIndexedDBStore(null);
    const firstWorker = new BackgroundHandoffManager(sharedIdb);
    chrome.tabs.create.mockResolvedValueOnce({ id: 808, url: 'https://claude.ai/new' });

    await sharedIdb.saveParts('sw-restart-1', [{ partIndex: 1, totalParts: 1, filename: 'chat.md', content: '# Saved' }], Date.now() + 60_000);
    await firstWorker.startHandoff({
      ...mockPayload,
      handoffId: 'sw-restart-1',
      destinationProvider: 'claude',
      hasIdbMarkdown: true,
      partCount: 1
    });

    // Simulate MV3 service worker termination and cold restart with a brand new manager instance
    const restartedWorker = new BackgroundHandoffManager(sharedIdb);
    const pending = await restartedWorker.getPendingHandoff('claude', 808);
    expect(pending?.handoffId).toBe('sw-restart-1');
    const chunk = await restartedWorker.getMarkdownChunk('sw-restart-1', { partIndex: 1, offset: 0 }, 808, 'claude');
    expect(chunk?.chunk).toBe('# Saved');
  });

  it('extends sliding 5-minute TTL on getPendingHandoff and chunk reads, and purges after 30-minute hard cap', async () => {
    vi.useFakeTimers();
    try {
      const start = new Date('2026-12-28T10:00:00Z').getTime();
      vi.setSystemTime(start);

      const idb = new HandoffIndexedDBStore(null);
      const manager = new BackgroundHandoffManager(idb);
      chrome.tabs.create.mockResolvedValueOnce({ id: 909, url: 'https://claude.ai/new' });

      await idb.saveParts(
        'sliding-1',
        [{ partIndex: 1, totalParts: 1, filename: 'chat.md', content: '# Sliding content' }],
        start + 5 * 60 * 1000
      );
      await manager.startHandoff({
        ...mockPayload,
        handoffId: 'sliding-1',
        destinationProvider: 'claude',
        createdAt: start,
        expiresAt: start + 5 * 60 * 1000
      });

      // Wait 4 minutes, open destination -> extends expiry past original 5-minute TTL (to +9m)
      vi.setSystemTime(start + 4 * 60 * 1000);
      const opened = await manager.getPendingHandoff('claude', 909);
      expect(opened?.expiresAt).toBe(start + 9 * 60 * 1000);
      const manifestAfterOpen = await idb.getRecord('sliding-1');
      expect(manifestAfterOpen?.expiresAt).toBe(start + 9 * 60 * 1000);
      const partAfterOpen = await idb.getRecord('sliding-1::part::1');
      expect(partAfterOpen?.expiresAt).toBe(start + 9 * 60 * 1000);

      // Wait to +7 minutes (past original 5m TTL) -> Retry / chunk read still works and extends to +12m!
      vi.setSystemTime(start + 7 * 60 * 1000);
      const chunk = await manager.getMarkdownChunk('sliding-1', { partIndex: 1, offset: 0 }, 909, 'claude');
      expect(chunk?.chunk).toBe('# Sliding content');
      expect((await idb.getRecord('sliding-1'))?.expiresAt).toBe(start + 12 * 60 * 1000);
      expect((await idb.getRecord('sliding-1::part::1'))?.expiresAt).toBe(start + 12 * 60 * 1000);

      // Keep touching every 4 minutes up to 28m -> capped at 30m hard cap
      for (const mins of [11, 15, 19, 23, 27]) {
        vi.setSystemTime(start + mins * 60 * 1000);
        const touched = await manager.getPendingHandoff('claude', 909);
        expect(touched?.handoffId).toBe('sliding-1');
        expect(touched?.expiresAt).toBe(Math.min(start + (mins + 5) * 60 * 1000, start + 30 * 60 * 1000));
      }

      // Past the 30-minute hard cap -> purged cleanly!
      vi.setSystemTime(start + 30 * 60 * 1000 + 1);
      expect(await manager.getPendingHandoff('claude', 909)).toBeNull();
      expect(await idb.getRecord('sliding-1')).toBeNull();
      expect(await idb.getRecord('sliding-1::part::1')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});