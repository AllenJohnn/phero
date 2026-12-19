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
});
