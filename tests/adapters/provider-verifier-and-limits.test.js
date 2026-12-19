import { describe, it, expect } from 'vitest';
import { verifyClaudeCapture, verifyGeminiCapture } from '@/core/capture/provider-verifier.js';
import { planDestinationDelivery, DESTINATION_LIMITS } from '@/core/context/destination-limits.js';
import { REASON_CODES } from '@/adapters/chatgpt/completeness.js';

describe('Claude & Gemini capture verification + destination limits', () => {
  it('verifies Claude API captures with uuid/parent chain, duplicate, and order checks', () => {
    const rawMessages = [
      { uuid: 'c-1', parent_message_uuid: null, sender: 'human', created_at: '2026-12-01T10:00:00Z' },
      { uuid: 'c-2', parent_message_uuid: 'c-1', sender: 'assistant', created_at: '2026-12-01T10:00:05Z' }
    ];
    const ok = verifyClaudeCapture({ rawMessages, paginationEnd: true, method: 'API' });
    expect(ok.status).toBe('COMPLETE');
    expect(ok.reasonCode).toBe(REASON_CODES.OK);

    // Broken parent chain -> PARTIAL
    const broken = verifyClaudeCapture({
      rawMessages: [
        rawMessages[0],
        { ...rawMessages[1], parent_message_uuid: 'missing-parent' }
      ],
      paginationEnd: true,
      method: 'API'
    });
    expect(broken.status).toBe('PARTIAL');
    expect(broken.reasonCode).toBe(REASON_CODES.CHAIN_BROKEN);

    // Duplicate uuid -> PARTIAL
    const dup = verifyClaudeCapture({
      rawMessages: [rawMessages[0], rawMessages[0]],
      paginationEnd: true,
      method: 'API'
    });
    expect(dup.status).toBe('PARTIAL');
    expect(dup.reasonCode).toBe(REASON_CODES.DUPLICATE_IDS);
  });

  it('never marks Gemini DOM/RPC capture COMPLETE without top + quiet-period proof', () => {
    const msgs = [{ id: 'g-1', role: 'user', content: [{ type: 'text', text: 'Hi' }] }];

    expect(verifyGeminiCapture({ messages: msgs, reachedTop: false }).status).toBe('UNKNOWN');
    expect(verifyGeminiCapture({ messages: msgs, reachedTop: true, quietPeriodProven: false }).status).toBe('UNKNOWN');
    expect(verifyGeminiCapture({ messages: msgs, reachedTop: true, hasLoadMore: true }).status).toBe('PARTIAL');
    expect(verifyGeminiCapture({ messages: msgs, method: 'RPC' }).status).toBe('UNKNOWN');
    expect(verifyGeminiCapture({ messages: msgs, reachedTop: true, quietPeriodProven: true }).status).toBe('COMPLETE');
  });

  it('plans multi-part splitting for 2 MB and 10 MB markdown across Claude and Gemini limits', () => {
    expect(DESTINATION_LIMITS.claude.maxFileBytes).toBe(10 * 1024 * 1024);
    expect(DESTINATION_LIMITS.gemini.maxFileBytes).toBe(10 * 1024 * 1024);

    const claude2mb = planDestinationDelivery({ destinationId: 'claude', totalBytes: 2 * 1024 * 1024, charLength: 2_000_000 });
    expect(claude2mb.deliveryMode).toBe('file');
    expect(claude2mb.estimatedParts).toBe(2);
    expect(claude2mb.exceedsMaxParts).toBe(false);

    const claude10mb = planDestinationDelivery({ destinationId: 'claude', totalBytes: 10 * 1024 * 1024, charLength: 10_000_000 });
    expect(claude10mb.deliveryMode).toBe('file');
    expect(claude10mb.estimatedParts).toBeGreaterThanOrEqual(7);
    expect(claude10mb.exceedsMaxParts).toBe(true);

    const gemini10mb = planDestinationDelivery({ destinationId: 'gemini', totalBytes: 10 * 1024 * 1024, charLength: 10_000_000 });
    expect(gemini10mb.deliveryMode).toBe('file');
    expect(gemini10mb.estimatedParts).toBeGreaterThanOrEqual(7);
    expect(gemini10mb.exceedsMaxParts).toBe(false);
  });
});
