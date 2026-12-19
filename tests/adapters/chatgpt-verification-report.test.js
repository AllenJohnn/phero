import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import { sha256Hex, sha256HexSync, buildVerificationReport } from '@/adapters/chatgpt/verification-report.js';
import { verifyCapture } from '@/adapters/chatgpt/completeness.js';

describe('ChatGPT verification report', () => {
  it('computes RFC SHA-256 hex matching node:crypto for sync and async helpers', async () => {
    const sample = 'msg-secret-id-12345';
    const expected = crypto.createHash('sha256').update(sample).digest('hex');
    expect(sha256HexSync(sample)).toBe(expected);
    expect(await sha256Hex(sample)).toBe(expected);
  });

  it('builds a privacy-safe report with hashed ids and never embeds raw ids or message text', () => {
    const rawMessages = [
      { id: 'raw-id-alpha', parent: null, create_time: 10, author: { role: 'user' }, content: { parts: ['SECRET_USER_TEXT'] } },
      { id: 'raw-id-beta', parent: 'raw-id-alpha', create_time: 20, author: { role: 'assistant' }, content: { parts: ['SECRET_ASSISTANT_TEXT'] } }
    ];
    const verification = verifyCapture({
      rawChain: rawMessages,
      rawMessages,
      hasPreviousPage: false,
      currentNode: 'raw-id-beta'
    });
    const report = buildVerificationReport({
      verification,
      rawMessages,
      pageCount: 1,
      pageSizes: [2],
      elapsedMs: 42,
      endpointVariant: 'v2_conversations',
      branch: 'active',
      alternateVersionsCount: 3
    });

    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain('raw-id-alpha');
    expect(serialized).not.toContain('raw-id-beta');
    expect(serialized).not.toContain('SECRET_USER_TEXT');
    expect(serialized).not.toContain('SECRET_ASSISTANT_TEXT');

    expect(report.status).toBe('COMPLETE');
    expect(report.messageIdHashes).toHaveLength(2);
    expect(report.firstMessageIdHash).toBe(sha256HexSync('raw-id-alpha'));
    expect(report.lastMessageIdHash).toBe(sha256HexSync('raw-id-beta'));
    expect(report.alternateVersionsCount).toBe(3);
    expect(report.endpointVariant).toBe('v2_conversations');
    expect(report.pageSizes).toEqual([2]);
  });
});
