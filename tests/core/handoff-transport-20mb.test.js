import { describe, it, expect } from 'vitest';
import {
  sendChunkedHandoff,
  fetchChunkedMarkdownParts,
  MAX_SINGLE_IPC_BYTES
} from '@/core/storage/handoff-transport.js';
import { HandoffIndexedDBStore } from '@/core/storage/handoff-idb.js';

describe('20 MB chunked payload transfer (Part 2.3)', () => {
  it('streams 20 MB total while keeping every single sendMessage payload <= 1 MB', async () => {
    const store = new HandoffIndexedDBStore(null); // in-memory backing store
    const partSize = 2 * 1024 * 1024; // 2 MB per part x 10 parts = 20 MB
    const partBody = 'A'.repeat(partSize);
    const parts = Array.from({ length: 10 }, (_, i) => ({
      partIndex: i + 1,
      totalParts: 10,
      filename: `phero-big-part-${String(i + 1).padStart(2, '0')}-of-10.md`,
      content: partBody,
      byteLength: partSize
    }));

    let maxMessageBytes = 0;
    let messageCount = 0;
    let savedMetadata = null;

    const sendMessageFn = async msg => {
      messageCount++;
      const encodedLen = new TextEncoder().encode(JSON.stringify(msg)).byteLength;
      if (encodedLen > maxMessageBytes) maxMessageBytes = encodedLen;

      if (msg.type === 'PHERO_PUT_HANDOFF_CHUNK') {
        await store.appendPartChunk(msg.handoffId, msg);
        return { success: true };
      }
      if (msg.type === 'PHERO_START_HANDOFF') {
        savedMetadata = msg.payload;
        return { success: true, tabId: 42 };
      }
      if (msg.type === 'PHERO_GET_HANDOFF_CHUNK') {
        const chunkData = await store.getChunk(msg.handoffId, {
          partIndex: msg.partIndex,
          offset: msg.offset
        });
        return { success: Boolean(chunkData), chunkData };
      }
      return { success: false };
    };

    const startRes = await sendChunkedHandoff({
      handoffId: 'handoff-20mb',
      sourceProvider: 'chatgpt',
      destinationProvider: 'claude',
      deliveryMode: 'file',
      markdownParts: parts,
      totalPartsHint: 10,
      shortPrompt: 'Continue.',
      sendMessageFn
    });

    expect(startRes.success).toBe(true);
    expect(savedMetadata.totalBytes).toBe(20 * 1024 * 1024);
    expect(maxMessageBytes).toBeLessThanOrEqual(MAX_SINGLE_IPC_BYTES + 2048);
    expect(messageCount).toBeGreaterThanOrEqual(40);

    const fetched = await fetchChunkedMarkdownParts(savedMetadata, sendMessageFn);
    expect(fetched).toHaveLength(10);
    expect(fetched.reduce((sum, p) => sum + p.byteLength, 0)).toBe(20 * 1024 * 1024);
    expect(fetched[0].content.length).toBe(partSize);
    expect(fetched[9].content.length).toBe(partSize);
  });
});
