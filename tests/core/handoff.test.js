import { describe, it, expect, beforeEach } from 'vitest';
import { SessionStorageManager } from '@/core/storage/session.js';
describe('Handoff Ephemeral Storage & Lifecycle', () => {
  beforeEach(async () => {
    await chrome.storage.session.clear();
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
});