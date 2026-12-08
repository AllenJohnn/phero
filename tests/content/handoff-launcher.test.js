import { describe, it, expect, vi } from 'vitest';
import {
  prepareHandoffArtifacts,
  launchPreparedHandoff,
  resolveEffectiveDeliveryMode
} from '@/content/handoff-launcher.js';
import { INLINE_TEXT_FALLBACK_THRESHOLD_CHARS } from '@/core/context/prompt-builder.js';

describe('Handoff Launcher', () => {
  const makeExtraction = (msgCount, textLen = 40) => ({
    isComplete: true,
    completeness: 'COMPLETE',
    method: 'API',
    warnings: [],
    stats: { messages: msgCount, codeBlocks: 0, images: 0, files: 0, branches: 0 },
    totalTurnsDetected: msgCount,
    conversation: {
      id: 'c-1',
      title: 'Big Chat',
      sourceProvider: 'chatgpt',
      createdAt: Date.now(),
      messages: Array.from({ length: msgCount }, (_, i) => ({
        id: `m-${i}`,
        role: i % 2 === 0 ? 'user' : 'assistant',
        content: [{ type: 'text', text: `Msg ${i} ` + 'a'.repeat(textLen) }]
      }))
    }
  });

  it('defaults to file mode for large chats (>= 60,000 chars) even when text mode is requested', () => {
    expect(resolveEffectiveDeliveryMode(INLINE_TEXT_FALLBACK_THRESHOLD_CHARS, 'text')).toBe('file');
    expect(resolveEffectiveDeliveryMode(1000, 'text')).toBe('text');
    expect(resolveEffectiveDeliveryMode(1000, 'auto')).toBe('file');
  });

  it('prepares multi-part markdown and short prompt and streams chunks cleanly', async () => {
    const extraction = makeExtraction(20, 200);
    const artifacts = prepareHandoffArtifacts(extraction, 'claude', { partSizeBytes: 1500 });
    expect(artifacts.parts.length).toBeGreaterThan(2);
    expect(artifacts.shortPrompt).toContain('Read all attached parts in order completely before answering');

    const sent = [];
    const res = await launchPreparedHandoff({
      extraction,
      sourceProvider: 'chatgpt',
      destinationProvider: 'claude',
      deliveryMode: 'file',
      partSizeBytes: 1500,
      sendMessageFn: async msg => {
        sent.push(msg);
        return { success: true, tabId: 99 };
      }
    });

    expect(res.success).toBe(true);
    expect(res.deliveryMode).toBe('file');
    expect(sent.filter(m => m.type === 'PHERO_PUT_HANDOFF_CHUNK').length).toBe(artifacts.parts.length);
    const startMsg = sent.find(m => m.type === 'PHERO_START_HANDOFF');
    expect(startMsg.payload.hasIdbMarkdown).toBe(true);
    expect(startMsg.payload.conversation).toBeUndefined();
  });
});
