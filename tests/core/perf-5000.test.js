import { describe, it, expect } from 'vitest';
import {
  planConversationMarkdownParts,
  streamConversationMarkdownParts,
  DEFAULT_MARKDOWN_PART_BYTES
} from '@/core/context/markdown-renderer.js';
import { sendChunkedHandoff } from '@/core/storage/handoff-transport.js';
import { BackgroundHandoffManager } from '@/background/handoff-manager.js';
import { HandoffIndexedDBStore } from '@/core/storage/handoff-idb.js';

function makeConversation(count = 5000) {
  const messages = Array.from({ length: count }, (_, i) => ({
    id: `perf-${i}`,
    role: i % 2 === 0 ? 'user' : 'assistant',
    timestamp: 1730000000000 + i * 5000,
    content: [
      {
        type: 'text',
        text: `Message ${i}: discussing architecture, pagination cursors, and completeness verification details.`
      },
      ...(i % 10 === 0 ? [{ type: 'code', language: 'js', code: `export function step${i}(x) { return x + ${i}; }` }] : [])
    ]
  }));
  return {
    id: 'perf-5000',
    title: 'Perf 5000 Benchmark',
    sourceProvider: 'chatgpt',
    createdAt: Date.now(),
    messages
  };
}

describe('Performance: 5,000-message streaming render and chunked upload', () => {
  it('plans, streams, and uploads 5,000 messages quickly within memory budget', async () => {
    const conv = makeConversation(5000);
    const idb = new HandoffIndexedDBStore(null);
    const manager = new BackgroundHandoffManager(idb);
    chrome.tabs.create.mockResolvedValueOnce({ id: 901, url: 'https://claude.ai/new' });

    const memBefore = process.memoryUsage?.().heapUsed ?? 0;
    const t0 = performance.now();

    const plan = planConversationMarkdownParts(conv, DEFAULT_MARKDOWN_PART_BYTES, {
      title: conv.title,
      date: new Date('2026-12-19'),
      completeness: 'COMPLETE'
    });
    const tPlan = performance.now();

    const stream = streamConversationMarkdownParts(conv, DEFAULT_MARKDOWN_PART_BYTES, {
      title: conv.title,
      date: new Date('2026-12-19'),
      completeness: 'COMPLETE'
    });

    const startRes = await sendChunkedHandoff({
      handoffId: 'perf-5000-handoff',
      sourceProvider: 'chatgpt',
      destinationProvider: 'claude',
      deliveryMode: 'file',
      markdownPartStream: stream,
      totalPartsHint: plan.totalParts,
      shortPrompt: 'Continue from attached parts.',
      sendMessageFn: async msg => {
        if (msg.type === 'PHERO_PUT_HANDOFF_CHUNK') {
          await manager.appendMarkdownChunk(msg);
          return { success: true };
        }
        if (msg.type === 'PHERO_START_HANDOFF') {
          return manager.startHandoff(msg.payload);
        }
        return { success: true };
      }
    });

    const tEnd = performance.now();
    const memAfter = process.memoryUsage?.().heapUsed ?? 0;
    const totalMs = tEnd - t0;
    const heapDeltaMb = (memAfter - memBefore) / (1024 * 1024);

    expect(startRes.success).toBe(true);
    expect(plan.totalParts).toBeGreaterThanOrEqual(1);
    expect(totalMs).toBeLessThan(5000);
    expect(tPlan - t0).toBeLessThan(1500);
    expect(heapDeltaMb).toBeLessThan(200);
  });
});
