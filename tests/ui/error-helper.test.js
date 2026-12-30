import { describe, it, expect } from 'vitest';
import { formatActionableError, buildDiagnosticInfo } from '@/ui/popup/error-helper.js';

describe('Popup error-helper', () => {
  it('maps raw errors into actionable categories', () => {
    expect(formatActionableError('401 Unauthorized session token').code).toBe('logged_out');
    expect(formatActionableError('HTTP 429 rate limit hit').code).toBe('rate_limited');
    expect(formatActionableError('IndexedDB storage quota exceeded').code).toBe('quota_exceeded');
    expect(formatActionableError('Could not establish connection. Receiving end does not exist').code).toBe('refresh_needed');
    expect(formatActionableError('Unexpected API 404 endpoint').code).toBe('ENDPOINT_CHANGED');
  });

  it('builds diagnostic metadata without leaking tokens, cookies, or conversation text', () => {
    const info = buildDiagnosticInfo({
      providerId: 'chatgpt',
      destination: 'claude',
      deliveryMode: 'file',
      summary: {
        completeness: 'PARTIAL',
        method: 'API',
        stats: { messages: 42 },
        totalBytes: 120000,
        partCount: 1,
        warnings: ['Stalled at top']
      },
      error: { code: 'rate_limited', title: 'Provider rate limit reached' }
    });

    const parsed = JSON.parse(info);
    expect(parsed.sourceProvider).toBe('chatgpt');
    expect(parsed.destinationProvider).toBe('claude');
    expect(parsed.completeness).toBe('PARTIAL');
    expect(parsed.messageCount).toBe(42);
    expect(parsed.errorCode).toBe('rate_limited');
    expect(info).not.toContain('accessToken');
    expect(info).not.toContain('Bearer');
  });

  it('strips stack traces and raw JSON from user-facing error messages (v0.9.0)', () => {
    const stackErr = new Error('Boom happened\n    at foo (file:///app/src/bar.js:42:9)\n    at baz (x:1:1)');
    const formattedStack = formatActionableError(stackErr);
    expect(formattedStack.message).toBe('Boom happened');
    expect(formattedStack.message).not.toContain('at foo');

    const jsonErr = formatActionableError('{"error":{"code":"internal","stack":"secret"}}');
    expect(jsonErr.message).not.toContain('{');
    expect(jsonErr.message).not.toContain('"stack"');
    expect(jsonErr.message).toMatch(/Something went wrong/i);
  });
});
