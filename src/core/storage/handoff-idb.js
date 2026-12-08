import { Logger } from '../../shared/logger.js';

export const HANDOFF_IDB_NAME = 'phero_handoff_db';
export const HANDOFF_IDB_VERSION = 1;
export const HANDOFF_IDB_STORE = 'handoff_blobs';
export const HANDOFF_CHUNK_CHARS = 256 * 1024; // <= 512 KB per IPC chunk

export class HandoffStorageQuotaError extends Error {
  constructor(message = 'Extension storage quota exceeded. Download the .md file instead.') {
    super(message);
    this.name = 'HandoffStorageQuotaError';
    this.code = 'QUOTA_EXCEEDED';
  }
}

function requestToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

export class HandoffIndexedDBStore {
  constructor(indexedDBImpl = typeof indexedDB !== 'undefined' ? indexedDB : null) {
    this.indexedDB = indexedDBImpl;
    this._memoryFallback = new Map();
  }

  async _openDb() {
    if (!this.indexedDB) return null;
    const req = this.indexedDB.open(HANDOFF_IDB_NAME, HANDOFF_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(HANDOFF_IDB_STORE)) {
        db.createObjectStore(HANDOFF_IDB_STORE, { keyPath: 'handoffId' });
      }
    };
    return requestToPromise(req);
  }

  async saveParts(handoffId, parts, expiresAt) {
    const record = {
      handoffId,
      parts: (parts || []).map((p, idx) => ({
        partIndex: p.partIndex ?? idx + 1,
        totalParts: p.totalParts ?? parts.length,
        filename: p.filename,
        content: String(p.content || ''),
        byteLength: p.byteLength ?? String(p.content || '').length
      })),
      createdAt: Date.now(),
      expiresAt
    };

    const db = await this._openDb();
    if (!db) {
      this._memoryFallback.set(handoffId, record);
      return;
    }

    try {
      const tx = db.transaction(HANDOFF_IDB_STORE, 'readwrite');
      tx.objectStore(HANDOFF_IDB_STORE).put(record);
      await transactionDone(tx);
    } catch (err) {
      if (err?.name === 'QuotaExceededError' || String(err?.message || '').toLowerCase().includes('quota')) {
        throw new HandoffStorageQuotaError();
      }
      throw err;
    } finally {
      db.close?.();
    }
  }

  async appendPartChunk(handoffId, { partIndex, totalParts, filename, chunk, done, expiresAt }) {
    const existing = (await this.getRecord(handoffId)) || {
      handoffId,
      parts: [],
      createdAt: Date.now(),
      expiresAt: expiresAt ?? Date.now() + 5 * 60 * 1000
    };

    const parts = existing.parts.slice();
    const idx = parts.findIndex(p => p.partIndex === partIndex);
    if (idx === -1) {
      parts.push({
        partIndex,
        totalParts,
        filename,
        content: String(chunk || ''),
        byteLength: 0
      });
    } else {
      parts[idx] = {
        ...parts[idx],
        content: parts[idx].content + String(chunk || '')
      };
    }

    if (done) {
      const target = parts.find(p => p.partIndex === partIndex);
      if (target) {
        target.byteLength = typeof TextEncoder !== 'undefined'
          ? new TextEncoder().encode(target.content).byteLength
          : target.content.length;
      }
    }

    parts.sort((a, b) => a.partIndex - b.partIndex);
    await this.saveParts(handoffId, parts, expiresAt ?? existing.expiresAt);
  }

  async getRecord(handoffId) {
    const db = await this._openDb();
    if (!db) {
      return this._memoryFallback.get(handoffId) || null;
    }
    try {
      const tx = db.transaction(HANDOFF_IDB_STORE, 'readonly');
      const result = await requestToPromise(tx.objectStore(HANDOFF_IDB_STORE).get(handoffId));
      return result || null;
    } finally {
      db.close?.();
    }
  }

  async getChunk(handoffId, { partIndex = 1, offset = 0, chunkChars = HANDOFF_CHUNK_CHARS } = {}) {
    const record = await this.getRecord(handoffId);
    if (!record) return null;
    if (record.expiresAt && Date.now() > record.expiresAt) {
      await this.deleteHandoff(handoffId);
      return null;
    }
    const part = record.parts.find(p => p.partIndex === partIndex) || record.parts[partIndex - 1];
    if (!part) return null;

    const end = Math.min(offset + chunkChars, part.content.length);
    const chunk = part.content.slice(offset, end);
    const partDone = end >= part.content.length;
    const allDone = partDone && partIndex >= record.parts.length;

    return {
      handoffId,
      partIndex: part.partIndex,
      totalParts: record.parts.length,
      filename: part.filename,
      chunk,
      nextOffset: end,
      partDone,
      done: allDone
    };
  }

  async deleteHandoff(handoffId) {
    this._memoryFallback.delete(handoffId);
    const db = await this._openDb();
    if (!db) return;
    try {
      const tx = db.transaction(HANDOFF_IDB_STORE, 'readwrite');
      tx.objectStore(HANDOFF_IDB_STORE).delete(handoffId);
      await transactionDone(tx);
    } catch (err) {
      Logger.warn('Failed to delete handoff from IndexedDB', { handoffId });
    } finally {
      db.close?.();
    }
  }

  async purge({ all = false, now = Date.now() } = {}) {
    if (all) {
      this._memoryFallback.clear();
    } else {
      for (const [id, rec] of this._memoryFallback.entries()) {
        if (rec.expiresAt && now > rec.expiresAt) {
          this._memoryFallback.delete(id);
        }
      }
    }

    const db = await this._openDb();
    if (!db) return;
    try {
      const tx = db.transaction(HANDOFF_IDB_STORE, 'readwrite');
      const store = tx.objectStore(HANDOFF_IDB_STORE);
      if (all) {
        store.clear();
      } else {
        const allRecords = await requestToPromise(store.getAll());
        for (const rec of allRecords || []) {
          if (rec?.expiresAt && now > rec.expiresAt) {
            store.delete(rec.handoffId);
          }
        }
      }
      await transactionDone(tx);
    } catch (err) {
      Logger.warn('Failed to purge IndexedDB handoffs');
    } finally {
      db.close?.();
    }
  }
}

export const defaultHandoffIdbStore = new HandoffIndexedDBStore();
