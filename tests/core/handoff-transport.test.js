import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { sendChunkedHandoff, fetchChunkedMarkdownParts, HANDOFF_FETCH_TIMEOUT_MS } from '@/core/storage/handoff-transport.js';
import { BackgroundHandoffManager } from '@/background/handoff-manager.js';
import { HandoffIndexedDBStore, HandoffStorageQuotaError } from '@/core/storage/handoff-idb.js';

describe('Chunked Handoff Transport (12 MB+ end-to-end)', () => {
  let manager;
  let sendMessageFn;

  beforeEach(async () => {
    await chrome.storage.session.clear();
    const idb = new HandoffIndexedDBStore(null); // in-memory IDB fallback in unit test
    manager = new BackgroundHandoffManager(idb);
    chrome.tabs.create.mockResolvedValue({ id: 777, url: 'https://claude.ai/new' });

    sendMessageFn = async (msg) => {
      if (msg.type === 'PHERO_PUT_HANDOFF_CHUNK') {
        await manager.appendMarkdownChunk(msg);
        return { success: true };
      }
      if (msg.type === 'PHERO_START_HANDOFF') {
        return manager.startHandoff(msg.payload);
      }
      if (msg.type === 'PHERO_GET_PENDING_HANDOFF') {
        return { handoff: await manager.getPendingHandoff(msg.destinationProvider, 777) };
      }
      if (msg.type === 'PHERO_GET_HANDOFF_CHUNK') {
        const chunkData = await manager.getMarkdownChunk(msg.handoffId, {
          partIndex: msg.partIndex,
          offset: msg.offset
        }, 777);
        return chunkData ? { success: true, chunkData } : { success: false, error: 'Missing' };
      }
      if (msg.type === 'PHERO_CLEAR_HANDOFF') {
        await manager.clearHandoff(msg.handoffId, msg.destinationProvider, 777);
        return { success: true };
      }
      return {};
    };
  });

  it('transfers a 12 MB multi-part markdown payload via chunked IndexedDB without putting payload in session storage', async () => {
    const part1Text = 'P1-START-' + 'X'.repeat(6 * 1024 * 1024) + '-P1-END';
    const part2Text = 'P2-START-' + 'Y'.repeat(6 * 1024 * 1024) + '-P2-END';

    const startRes = await sendChunkedHandoff({
      handoffId: 'handoff-12mb',
      sourceProvider: 'chatgpt',
      destinationProvider: 'claude',
      deliveryMode: 'file',
      markdownParts: [
        { partIndex: 1, totalParts: 2, filename: 'part-01-of-02.md', content: part1Text, byteLength: part1Text.length },
        { partIndex: 2, totalParts: 2, filename: 'part-02-of-02.md', content: part2Text, byteLength: part2Text.length }
      ],
      shortPrompt: 'You are continuing... === INSTRUCTIONS ===',
      sendMessageFn
    });

    expect(startRes.success).toBe(true);
    expect(startRes.tabId).toBe(777);

    // Session storage holds only small metadata, NOT the 12 MB markdown
    const sessionDump = await chrome.storage.session.get(null);
    expect(JSON.stringify(sessionDump).length).toBeLessThan(2048);

    const pendingRes = await sendMessageFn({ type: 'PHERO_GET_PENDING_HANDOFF', destinationProvider: 'claude' });
    expect(pendingRes.handoff.partCount).toBe(2);

    const fetchedParts = await fetchChunkedMarkdownParts(pendingRes.handoff, sendMessageFn);
    expect(fetchedParts).toHaveLength(2);
    expect(fetchedParts[0].filename).toBe('part-01-of-02.md');
    expect(fetchedParts[0].content).toBe(part1Text);
    expect(fetchedParts[1].content).toBe(part2Text);

    await sendMessageFn({ type: 'PHERO_CLEAR_HANDOFF', handoffId: 'handoff-12mb', destinationProvider: 'claude' });
    expect(await manager.getPendingHandoff('claude', 777)).toBeNull();
    expect(await manager.getMarkdownChunk('handoff-12mb', { partIndex: 1, offset: 0 }, 777)).toBeNull();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('times out fetchChunkedMarkdownParts after 30s when background never responds', async () => {
    vi.useFakeTimers();
    const hangingSend = () => new Promise(() => {});

    const fetchPromise = fetchChunkedMarkdownParts(
      { handoffId: 'h-hang', destinationProvider: 'claude', partCount: 1, filenames: ['a.md'] },
      hangingSend
    );
    const assertion = expect(fetchPromise).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(HANDOFF_FETCH_TIMEOUT_MS + 10);
    await assertion;
  });

  it('surfaces quota error cleanly when storage refuses chunk', async () => {
    const failingSend = async () => ({
      success: false,
      quotaExceeded: true,
      error: new HandoffStorageQuotaError().message
    });

    await expect(
      sendChunkedHandoff({
        handoffId: 'h-q',
        sourceProvider: 'chatgpt',
        destinationProvider: 'claude',
        markdownParts: [{ filename: 'a.md', content: 'hello' }],
        shortPrompt: 'short',
        sendMessageFn: failingSend
      })
    ).rejects.toMatchObject({ quotaExceeded: true });
  });
});
