import { Logger } from '../../shared/logger.js';
import { HANDOFF_DEFAULT_TTL_MS, HANDOFF_HARD_CAP_MS, computeSlidingExpiresAt } from './session.js';

export const HANDOFF_IDB_NAME = 'phero_handoff_db';
export const HANDOFF_IDB_VERSION = 1;
export const HANDOFF_IDB_STORE = 'handoff_blobs';
export const HANDOFF_CHUNK_CHARS = 512 * 1024; // <= 512 KB ASCII / <= 1 MB IPC safety cap

const SHARED_TEXT_ENCODER = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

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

function makePartKey(handoffId, partIndex) {
  return `${handoffId}::part::${partIndex}`;
}

function utf8ByteLength(str) {
  if (SHARED_TEXT_ENCODER) {
    return SHARED_TEXT_ENCODER.encode(str).byteLength;
  }
  return str.length;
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

  async _putRecord(record) {
    const db = await this._openDb();
    if (!db) {
      this._memoryFallback.set(record.handoffId, record);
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

  async _getRawRecord(key) {
    const db = await this._openDb();
    if (!db) {
      return this._memoryFallback.get(key) || null;
    }
    try {
      const tx = db.transaction(HANDOFF_IDB_STORE, 'readonly');
      const result = await requestToPromise(tx.objectStore(HANDOFF_IDB_STORE).get(key));
      return result || null;
    } finally {
      db.close?.();
    }
  }

  async saveParts(handoffId, parts, expiresAt) {
    const list = parts || [];
    const filenames = [];
    const createdAt = Date.now();

    for (let idx = 0; idx < list.length; idx++) {
      const p = list[idx];
      const partIndex = p.partIndex ?? idx + 1;
      const content = String(p.content || '');
      filenames.push(p.filename);
      await this._putRecord({
        handoffId: makePartKey(handoffId, partIndex),
        parentHandoffId: handoffId,
        partIndex,
        totalParts: p.totalParts ?? list.length,
        filename: p.filename,
        content,
        byteLength: p.byteLength ?? utf8ByteLength(content),
        createdAt,
        expiresAt
      });
    }

    await this._putRecord({
      handoffId,
      isManifest: true,
      partCount: list.length,
      filenames,
      createdAt,
      expiresAt
    });
  }

  async appendPartChunk(handoffId, { partIndex, totalParts, filename, chunk, done, expiresAt }) {
    const partKey = makePartKey(handoffId, partIndex);
    const db = await this._openDb();
    if (!db) {
      const existingPart = this._memoryFallback.get(partKey) || null;
      const nextContent = (existingPart?.content || '') + String(chunk || '');
      const resolvedExpiresAt = expiresAt ?? existingPart?.expiresAt ?? Date.now() + 5 * 60 * 1000;
      this._memoryFallback.set(partKey, {
        handoffId: partKey,
        parentHandoffId: handoffId,
        partIndex,
        totalParts,
        filename: filename || existingPart?.filename,
        content: nextContent,
        byteLength: done ? utf8ByteLength(nextContent) : 0,
        createdAt: existingPart?.createdAt || Date.now(),
        expiresAt: resolvedExpiresAt
      });
      const manifest = this._memoryFallback.get(handoffId) || null;
      const nextPartCount = Math.max(manifest?.partCount || 0, totalParts || partIndex);
      const filenames = Array.isArray(manifest?.filenames) ? manifest.filenames.slice() : [];
      if (filename && filenames[partIndex - 1] !== filename) {
        filenames[partIndex - 1] = filename;
      }
      if (!manifest || manifest.partCount !== nextPartCount || filenames[partIndex - 1] !== manifest.filenames?.[partIndex - 1]) {
        this._memoryFallback.set(handoffId, {
          handoffId,
          isManifest: true,
          partCount: nextPartCount,
          filenames,
          createdAt: manifest?.createdAt || Date.now(),
          expiresAt: resolvedExpiresAt
        });
      }
      return;
    }

    try {
      // Single readwrite transaction avoids 3-4 DB open/close cycles per chunk
      const tx = db.transaction(HANDOFF_IDB_STORE, 'readwrite');
      const store = tx.objectStore(HANDOFF_IDB_STORE);
      const existingPart = (await requestToPromise(store.get(partKey))) || null;
      const manifest = (await requestToPromise(store.get(handoffId))) || null;
      const nextContent = (existingPart?.content || '') + String(chunk || '');
      const resolvedExpiresAt = expiresAt ?? existingPart?.expiresAt ?? Date.now() + 5 * 60 * 1000;
      const now = Date.now();

      store.put({
        handoffId: partKey,
        parentHandoffId: handoffId,
        partIndex,
        totalParts,
        filename: filename || existingPart?.filename,
        content: nextContent,
        byteLength: done ? utf8ByteLength(nextContent) : 0,
        createdAt: existingPart?.createdAt || now,
        expiresAt: resolvedExpiresAt
      });

      const nextPartCount = Math.max(manifest?.partCount || 0, totalParts || partIndex);
      const filenames = Array.isArray(manifest?.filenames) ? manifest.filenames.slice() : [];
      if (filename && filenames[partIndex - 1] !== filename) {
        filenames[partIndex - 1] = filename;
      }
      if (!manifest || manifest.partCount !== nextPartCount || filenames[partIndex - 1] !== manifest.filenames?.[partIndex - 1]) {
        store.put({
          handoffId,
          isManifest: true,
          partCount: nextPartCount,
          filenames,
          createdAt: manifest?.createdAt || now,
          expiresAt: resolvedExpiresAt
        });
      }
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

  async getRecord(handoffId) {
    return this._getRawRecord(handoffId);
  }

  async extendExpiry(handoffId, requestedExpiresAt = null, now = Date.now()) {
    const manifest = await this._getRawRecord(handoffId);
    if (!manifest) return null;
    const createdAt = typeof manifest.createdAt === 'number' && Number.isFinite(manifest.createdAt)
      ? manifest.createdAt
      : now;
    const hardCapAt = createdAt + HANDOFF_HARD_CAP_MS;
    if (now > hardCapAt || (manifest.expiresAt && now > manifest.expiresAt)) {
      await this.deleteHandoff(handoffId);
      return null;
    }
    const sliding = computeSlidingExpiresAt(createdAt, now, HANDOFF_DEFAULT_TTL_MS, HANDOFF_HARD_CAP_MS);
    const nextExpiresAt = typeof requestedExpiresAt === 'number' && Number.isFinite(requestedExpiresAt)
      ? Math.min(Math.max(requestedExpiresAt, sliding), hardCapAt)
      : sliding;

    await this._putRecord({
      ...manifest,
      createdAt,
      expiresAt: nextExpiresAt
    });

    if (manifest.isManifest) {
      const partCount = manifest.partCount || 0;
      for (let i = 1; i <= partCount; i++) {
        const partKey = makePartKey(handoffId, i);
        const part = await this._getRawRecord(partKey);
        if (part) {
          await this._putRecord({
            ...part,
            createdAt: typeof part.createdAt === 'number' && Number.isFinite(part.createdAt) ? part.createdAt : createdAt,
            expiresAt: nextExpiresAt
          });
        }
      }
    }
    return nextExpiresAt;
  }

  async getChunk(handoffId, { partIndex = 1, offset = 0, chunkChars = HANDOFF_CHUNK_CHARS } = {}) {
    const now = Date.now();
    const manifest = await this._getRawRecord(handoffId);
    if (!manifest) return null;
    const createdAt = typeof manifest.createdAt === 'number' && Number.isFinite(manifest.createdAt)
      ? manifest.createdAt
      : now;
    if (now > createdAt + HANDOFF_HARD_CAP_MS || (manifest.expiresAt && now > manifest.expiresAt)) {
      await this.deleteHandoff(handoffId);
      return null;
    }

    const nextExpiresAt = computeSlidingExpiresAt(createdAt, now, HANDOFF_DEFAULT_TTL_MS, HANDOFF_HARD_CAP_MS);

    let part;
    let totalParts;
    if (manifest.isManifest) {
      part = await this._getRawRecord(makePartKey(handoffId, partIndex));
      totalParts = part?.totalParts || manifest.partCount || 1;
    } else {
      // Legacy single-record compatibility
      part = manifest.parts?.find(p => p.partIndex === partIndex) || manifest.parts?.[partIndex - 1];
      totalParts = manifest.parts?.length || 1;
    }

    if (!part) return null;

    // Extend sliding TTL on both manifest and read part record (capped at 30m from creation).
    await this._putRecord({
      ...manifest,
      createdAt,
      expiresAt: nextExpiresAt
    });
    if (manifest.isManifest) {
      await this._putRecord({
        ...part,
        createdAt: typeof part.createdAt === 'number' && Number.isFinite(part.createdAt) ? part.createdAt : createdAt,
        expiresAt: nextExpiresAt
      });
    }

    const end = Math.min(offset + chunkChars, part.content.length);
    const chunk = part.content.slice(offset, end);
    const partDone = end >= part.content.length;
    const allDone = partDone && partIndex >= totalParts;

    return {
      handoffId,
      partIndex: part.partIndex,
      totalParts,
      filename: part.filename,
      chunk,
      nextOffset: end,
      partDone,
      done: allDone,
      expiresAt: nextExpiresAt
    };
  }

  async deleteHandoff(handoffId) {
    const manifest = await this._getRawRecord(handoffId);
    const partCount = manifest?.partCount || manifest?.parts?.length || 0;

    this._memoryFallback.delete(handoffId);
    const prefix = `${handoffId}::part::`;
    for (const key of Array.from(this._memoryFallback.keys())) {
      if (key.startsWith(prefix)) {
        this._memoryFallback.delete(key);
      }
    }

    const db = await this._openDb();
    if (!db) return;
    try {
      const tx = db.transaction(HANDOFF_IDB_STORE, 'readwrite');
      const store = tx.objectStore(HANDOFF_IDB_STORE);
      store.delete(handoffId);
      for (let i = 1; i <= partCount; i++) {
        store.delete(makePartKey(handoffId, i));
      }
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
