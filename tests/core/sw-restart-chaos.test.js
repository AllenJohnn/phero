import { describe, it, expect, beforeEach, vi } from 'vitest';
import { BackgroundHandoffManager } from '@/background/handoff-manager.js';
import { HandoffIndexedDBStore } from '@/core/storage/handoff-idb.js';
import { SessionStorageManager } from '@/core/storage/session.js';
import {
  appendTraceEntry,
  getRecentTrace,
  saveTabReport,
  getTabReport,
  resetTraceStoreForTests
} from '@/background/trace-store.js';

function createFakeSessionStorage() {
  const map = new Map();
  return {
    get: async keys => {
      if (keys === null || keys === undefined) {
        return Object.fromEntries(map.entries());
      }
      if (typeof keys === 'string') {
        return map.has(keys) ? { [keys]: map.get(keys) } : {};
      }
      const out = {};
      for (const k of keys) {
        if (map.has(k)) out[k] = map.get(k);
      }
      return out;
    },
    set: async obj => {
      for (const [k, v] of Object.entries(obj)) {
        map.set(k, JSON.parse(JSON.stringify(v)));
      }
    },
    remove: async keys => {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) map.delete(k);
    }
  };
}

describe('MV3 Service Worker restart survival (Part 2.4)', () => {
  let sharedIdbBacking;
  let sharedSession;

  beforeEach(() => {
    resetTraceStoreForTests();
    sharedIdbBacking = new Map();
    sharedSession = createFakeSessionStorage();
    globalThis.chrome = {
      storage: { session: sharedSession },
      tabs: {
        create: vi.fn(async () => ({ id: 707 }))
      }
    };
  });

  function makePersistentStore() {
    const store = new HandoffIndexedDBStore(null);
    store._memoryFallback = sharedIdbBacking;
    return store;
  }

  it('survives service worker restart mid-chunk-upload and mid-destination-wait', async () => {
    const handoffId = 'sw-restart-1';
    const expiresAt = Date.now() + 5 * 60 * 1000;

    // Worker generation #1 uploads first chunk
    let mgr = new BackgroundHandoffManager(makePersistentStore());
    await mgr.appendMarkdownChunk({
      handoffId,
      partIndex: 1,
      totalParts: 2,
      filename: 'part-01-of-02.md',
      chunk: 'Hello ',
      done: false,
      expiresAt
    });
    await appendTraceEntry({ stage: 'handoff', event: 'chunk_1_uploaded', tabId: 707 });

    // SIMULATE SW TERMINATION (module state wiped)
    BackgroundHandoffManager.instance = null;
    resetTraceStoreForTests();

    // Worker generation #2 finishes part 1, uploads part 2, starts handoff
    mgr = new BackgroundHandoffManager(makePersistentStore());
    await mgr.appendMarkdownChunk({
      handoffId,
      partIndex: 1,
      totalParts: 2,
      filename: 'part-01-of-02.md',
      chunk: 'world!',
      done: true,
      expiresAt
    });
    await mgr.appendMarkdownChunk({
      handoffId,
      partIndex: 2,
      totalParts: 2,
      filename: 'part-02-of-02.md',
      chunk: 'Part two content',
      done: true,
      expiresAt
    });
    const startRes = await mgr.startHandoff({
      handoffId,
      sourceProvider: 'chatgpt',
      destinationProvider: 'claude',
      deliveryMode: 'file',
      partCount: 2,
      filenames: ['part-01-of-02.md', 'part-02-of-02.md'],
      expiresAt
    });
    expect(startRes.success).toBe(true);
    await saveTabReport(707, { status: 'COMPLETE', verificationReport: { status: 'COMPLETE', totalMessages: 2 } });

    // SIMULATE ANOTHER SW TERMINATION while waiting for destination tab to load
    BackgroundHandoffManager.instance = null;
    resetTraceStoreForTests();

    // Worker generation #3 serves destination tab and preserves trace + tab report
    mgr = new BackgroundHandoffManager(makePersistentStore());
    const pending = await mgr.getPendingHandoff('claude', 707);
    expect(pending?.handoffId).toBe(handoffId);

    const p1 = await mgr.getMarkdownChunk(handoffId, { partIndex: 1, offset: 0 }, 707, 'claude');
    const p2 = await mgr.getMarkdownChunk(handoffId, { partIndex: 2, offset: 0 }, 707, 'claude');
    expect(p1?.chunk).toBe('Hello world!');
    expect(p2?.chunk).toBe('Part two content');

    const trace = await getRecentTrace(50, 707);
    expect(trace.some(e => e.event === 'chunk_1_uploaded')).toBe(true);

    const rep = await getTabReport(707);
    expect(rep?.verificationReport?.status).toBe('COMPLETE');

    // Clear removes metadata & blobs cleanly
    await mgr.clearHandoff(handoffId, 'claude', 707);
    expect(await SessionStorageManager.getPendingHandoff('claude', 707)).toBeNull();
  });
});
