import { describe, it, expect } from 'vitest';
import {
  HandoffIndexedDBStore,
  HandoffStorageQuotaError,
  HANDOFF_CHUNK_CHARS
} from '@/core/storage/handoff-idb.js';

function createMockIndexedDB({ quotaLimitBytes = Infinity } = {}) {
  const stores = new Map();

  function makeReq(executor) {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
    queueMicrotask(() => {
      try {
        executor(req);
      } catch (err) {
        req.error = err;
        req.onerror?.();
      }
    });
    return req;
  }

  return {
    open(name) {
      return makeReq(req => {
        if (!stores.has(name)) {
          stores.set(name, new Map());
        }
        const map = stores.get(name);
        const db = {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          close: () => {},
          transaction: () => {
            const tx = { oncomplete: null, onerror: null, onabort: null, error: null };
            const finish = () => queueMicrotask(() => tx.oncomplete?.());
            return {
              ...tx,
              set oncomplete(fn) { tx.oncomplete = fn; },
              get oncomplete() { return tx.oncomplete; },
              objectStore: () => ({
                put: val => {
                  const size = JSON.stringify(val).length;
                  if (size > quotaLimitBytes) {
                    const err = new Error('QuotaExceededError');
                    err.name = 'QuotaExceededError';
                    throw err;
                  }
                  map.set(val.handoffId, structuredClone(val));
                  finish();
                },
                get: key => makeReq(r => { r.result = map.get(key); r.onsuccess?.(); finish(); }),
                getAll: () => makeReq(r => { r.result = Array.from(map.values()); r.onsuccess?.(); finish(); }),
                delete: key => { map.delete(key); finish(); },
                clear: () => { map.clear(); finish(); }
              })
            };
          }
        };
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
    }
  };
}

describe('Handoff IndexedDB Store & Chunked Access', () => {
  it('stores large 12 MB+ markdown parts and reads them back in chunks without truncation', async () => {
    const store = new HandoffIndexedDBStore(createMockIndexedDB());
    const bigPart = 'A'.repeat(1024 * 1024 * 6) + 'B'.repeat(1024 * 1024 * 6); // 12M chars

    await store.saveParts('h-12mb', [
      { partIndex: 1, totalParts: 1, filename: 'big.md', content: bigPart, byteLength: bigPart.length }
    ], Date.now() + 60000);

    let offset = 0;
    let reconstructed = '';
    let chunksCount = 0;
    while (true) {
      const res = await store.getChunk('h-12mb', { partIndex: 1, offset, chunkChars: HANDOFF_CHUNK_CHARS });
      expect(res).not.toBeNull();
      reconstructed += res.chunk;
      chunksCount++;
      if (res.partDone) break;
      offset = res.nextOffset;
    }

    expect(chunksCount).toBeGreaterThan(20);
    expect(reconstructed.length).toBe(bigPart.length);
    expect(reconstructed.startsWith('AAAA')).toBe(true);
    expect(reconstructed.endsWith('BBBB')).toBe(true);
  });

  it('supports chunked upload, expiry purge, and full startup purge', async () => {
    const store = new HandoffIndexedDBStore(createMockIndexedDB());
    const future = Date.now() + 60000;

    await store.appendPartChunk('h-up', {
      partIndex: 1, totalParts: 1, filename: 'p1.md', chunk: 'Hello ', done: false, expiresAt: future
    });
    await store.appendPartChunk('h-up', {
      partIndex: 1, totalParts: 1, filename: 'p1.md', chunk: 'World', done: true, expiresAt: future
    });

    const chunk = await store.getChunk('h-up', { partIndex: 1, offset: 0 });
    expect(chunk.chunk).toBe('Hello World');
    expect(chunk.done).toBe(true);

    await store.saveParts('h-expired', [{ filename: 'old.md', content: 'old' }], Date.now() - 1000);
    await store.purge({ all: false });
    expect(await store.getRecord('h-expired')).toBeNull();
    expect(await store.getRecord('h-up')).not.toBeNull();

    await store.purge({ all: true });
    expect(await store.getRecord('h-up')).toBeNull();
  });

  it('throws HandoffStorageQuotaError when IndexedDB rejects due to quota', async () => {
    const store = new HandoffIndexedDBStore(createMockIndexedDB({ quotaLimitBytes: 100 }));
    await expect(
      store.saveParts('h-quota', [{ filename: 'huge.md', content: 'x'.repeat(500) }], Date.now() + 60000)
    ).rejects.toThrow(HandoffStorageQuotaError);
  });
});
