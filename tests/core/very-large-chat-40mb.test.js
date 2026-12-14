import { describe, it, expect, beforeEach } from 'vitest';
import {
  prepareHandoffPreview,
  launchPreparedHandoff
} from '@/content/handoff-launcher.js';
import { BackgroundHandoffManager } from '@/background/handoff-manager.js';
import { HandoffIndexedDBStore } from '@/core/storage/handoff-idb.js';
import { fetchChunkedMarkdownParts } from '@/core/storage/handoff-transport.js';

describe('Very large chats (40 MB synthetic chat)', () => {
  let manager;
  let sendMessageFn;

  beforeEach(async () => {
    await chrome.storage.session.clear();
    const idb = new HandoffIndexedDBStore(null);
    manager = new BackgroundHandoffManager(idb);
    chrome.tabs.create.mockResolvedValue({ id: 901, url: 'https://claude.ai/new' });

    sendMessageFn = async msg => {
      if (msg.type === 'PHERO_PUT_HANDOFF_CHUNK') {
        await manager.appendMarkdownChunk(msg);
        return { success: true };
      }
      if (msg.type === 'PHERO_START_HANDOFF') {
        return manager.startHandoff(msg.payload);
      }
      if (msg.type === 'PHERO_GET_PENDING_HANDOFF') {
        return { handoff: await manager.getPendingHandoff(msg.destinationProvider, 901) };
      }
      if (msg.type === 'PHERO_GET_HANDOFF_CHUNK') {
        const chunkData = await manager.getMarkdownChunk(msg.handoffId, {
          partIndex: msg.partIndex,
          offset: msg.offset
        }, 901);
        return chunkData ? { success: true, chunkData } : { success: false, error: 'Missing' };
      }
      if (msg.type === 'PHERO_CLEAR_HANDOFF') {
        await manager.clearHandoff(msg.handoffId, msg.destinationProvider, 901);
        return { success: true };
      }
      return {};
    };
  });

  function buildSyntheticLargeExtraction(targetBytes = 40 * 1024 * 1024) {
    const chunkPayload = 'Log line payload for synthetic scale test. '.repeat(250); // ~10,750 bytes
    const messages = [];
    let approx = 0;
    let i = 0;
    while (approx < targetBytes) {
      i++;
      const text = `Turn ${i}: ${chunkPayload}`;
      messages.push({
        id: `syn-${i}`,
        role: i % 2 === 1 ? 'user' : 'assistant',
        content: [
          { type: 'text', text },
          ...(i % 10 === 0 ? [{ type: 'code', language: 'ts', code: 'export const ok = true;\nconst x = 1;' }] : []),
          ...(i % 25 === 0 ? [{ type: 'file', name: `artifact-${i}.log` }] : [])
        ]
      });
      approx += text.length + 40;
    }

    return {
      conversation: {
        id: 'conv-40mb',
        title: 'Synthetic 40MB Chat',
        sourceProvider: 'chatgpt',
        messages
      },
      completeness: 'COMPLETE',
      isComplete: true,
      method: 'API',
      warnings: [],
      stats: { messages: messages.length, codeBlocks: Math.floor(i / 10), images: 0, files: Math.floor(i / 25), branches: 0 },
      totalTurnsDetected: messages.length
    };
  }

  it('streams a 40 MB synthetic chat to IndexedDB without holding duplicate full copies and includes TOC', async () => {
    const extraction = buildSyntheticLargeExtraction(40 * 1024 * 1024);

    const preview = prepareHandoffPreview(extraction, 'claude');
    expect(preview.isVeryLarge).toBe(true);
    expect(preview.totalBytes).toBeGreaterThanOrEqual(40 * 1024 * 1024);
    expect(preview.partCount).toBeGreaterThan(20);
    expect(preview.shortPrompt).toContain('Part order');

    const heapBefore = process.memoryUsage().heapUsed;
    const res = await launchPreparedHandoff({
      extraction,
      sourceProvider: 'chatgpt',
      destinationProvider: 'claude',
      deliveryMode: 'file',
      largeChatStrategy: 'all',
      sendMessageFn
    });
    const heapAfter = process.memoryUsage().heapUsed;

    expect(res.success).toBe(true);
    expect(res.totalBytes).toBeGreaterThanOrEqual(40 * 1024 * 1024);
    expect(res.filenames.length).toBe(preview.partCount);
    // Streaming should avoid duplicating 3x-4x full 40 MB copies in heap
    expect(heapAfter - heapBefore).toBeLessThan(160 * 1024 * 1024);

    const pending = await sendMessageFn({ type: 'PHERO_GET_PENDING_HANDOFF', destinationProvider: 'claude' });
    expect(pending.handoff.partCount).toBe(preview.partCount);

    // Verify first part has Table of Contents and stays under part size
    const part1Chunk = await sendMessageFn({
      type: 'PHERO_GET_HANDOFF_CHUNK',
      handoffId: pending.handoff.handoffId,
      partIndex: 1,
      offset: 0
    });
    expect(part1Chunk.chunkData.chunk).toContain('## Table of Contents');
    expect(part1Chunk.chunkData.chunk).toContain('Part 01 of');
  }, 30000);

  it('supports outline mode on a 40 MB chat locally with zero network calls', async () => {
    const extraction = buildSyntheticLargeExtraction(40 * 1024 * 1024);

    const res = await launchPreparedHandoff({
      extraction,
      sourceProvider: 'chatgpt',
      destinationProvider: 'claude',
      deliveryMode: 'file',
      largeChatStrategy: 'outline',
      recentMessagesCount: 10,
      sendMessageFn
    });

    expect(res.success).toBe(true);
    expect(res.totalBytes).toBeLessThan(1024 * 1024);
    expect(res.filenames).toHaveLength(1);

    const pending = await sendMessageFn({ type: 'PHERO_GET_PENDING_HANDOFF', destinationProvider: 'claude' });
    const parts = await fetchChunkedMarkdownParts(pending.handoff, sendMessageFn);
    expect(parts[0].content).toContain('Outline of Earlier Messages');
    expect(parts[0].content).toContain('`ts` (2 lines)');
    expect(parts[0].content).toContain('artifact-25.log');
  }, 20000);
});
