import { describe, it, expect } from 'vitest';
import { PheroError, PHERO_ERROR_CODES, toPheroError } from '@/shared/errors.js';
import { validateChatGPTApiResponse } from '@/adapters/chatgpt/schema-guard.js';

describe('PheroError taxonomy & ChatGPT schema guard', () => {
  it('defines all required error codes and normalizes unknown errors cleanly', () => {
    const required = [
      'AUTH_EXPIRED', 'RATE_LIMITED', 'NETWORK', 'ENDPOINT_CHANGED',
      'PARSE_FAILED', 'TIMEOUT', 'ABORTED', 'STORAGE_QUOTA', 'ATTACH_FAILED'
    ];
    for (const code of required) {
      expect(PHERO_ERROR_CODES[code]).toBe(code);
      const err = new PheroError(code);
      expect(err.userMessage.length).toBeGreaterThan(5);
    }

    expect(toPheroError({ status: 401 }).code).toBe('AUTH_EXPIRED');
    expect(toPheroError({ status: 429 }).code).toBe('RATE_LIMITED');
    expect(toPheroError({ status: 404 }).code).toBe('ENDPOINT_CHANGED');
    expect(toPheroError({ name: 'TimeoutError', message: 'timed out' }).code).toBe('TIMEOUT');
    expect(toPheroError({ name: 'AbortError' }).code).toBe('ABORTED');
    expect(toPheroError({ quotaExceeded: true }).code).toBe('STORAGE_QUOTA');
    expect(toPheroError(new Error('Failed to fetch')).code).toBe('NETWORK');
  });

  it('validates v2 and legacy ChatGPT API shapes and flags unexpected shapes as ENDPOINT_CHANGED', () => {
    expect(validateChatGPTApiResponse({ messages: [{ id: 'm1', author: { role: 'user' }, create_time: 1700000000 }] })).toEqual({ ok: true, shape: 'v2_messages' });
    expect(validateChatGPTApiResponse({ mapping: { n1: {} }, current_node: 'n1' })).toEqual({ ok: true, shape: 'legacy_mapping' });

    const badEmpty = validateChatGPTApiResponse({ unexpected: true });
    expect(badEmpty.ok).toBe(false);
    expect(badEmpty.code).toBe('ENDPOINT_CHANGED');
    expect(badEmpty.diagnostic).toContain('unexpected');

    const badMsg = validateChatGPTApiResponse({ messages: [{ noId: true }] });
    expect(badMsg.ok).toBe(false);
    expect(badMsg.code).toBe('ENDPOINT_CHANGED');

    expect(validateChatGPTApiResponse(null).code).toBe('ENDPOINT_CHANGED');
  });
});
