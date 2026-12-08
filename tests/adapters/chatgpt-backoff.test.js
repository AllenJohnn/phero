import { describe, it, expect, vi } from 'vitest';
import {
  parseRetryAfterMs,
  computeBackoffDelayMs,
  fetchWithRetry,
  ChatGPTApiError
} from '@/adapters/chatgpt/api-backoff.js';

function makeResponse(status, body = {}, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: name => headers[name] ?? headers[name.toLowerCase()] ?? null
    },
    json: async () => body
  };
}

describe('ChatGPT API Backoff & Retry', () => {
  it('parses Retry-After integer seconds and HTTP date', () => {
    expect(parseRetryAfterMs('3')).toBe(3000);
    expect(parseRetryAfterMs('0')).toBe(0);
    const futureDate = new Date(100000).toUTCString();
    expect(parseRetryAfterMs(futureDate, 95000)).toBe(5000);
    expect(parseRetryAfterMs(null)).toBeNull();
  });

  it('retries 429 honoring Retry-After and succeeds', async () => {
    const sleepCalls = [];
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(makeResponse(429, {}, { 'Retry-After': '2' }))
      .mockResolvedValueOnce(makeResponse(503))
      .mockResolvedValueOnce(makeResponse(200, { ok: true }));

    const res = await fetchWithRetry('https://chatgpt.com/test', () => ({ headers: {} }), {
      fetchImpl,
      baseDelayMs: 100,
      maxDelayMs: 5000,
      randomFn: () => 0,
      sleepFn: async ms => { sleepCalls.push(ms); }
    });

    expect(res.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleepCalls).toEqual([2000, 200]);
  });

  it('refreshes token once on 401 and throws readable error if 401 persists', async () => {
    const onUnauthorized = vi.fn().mockResolvedValue(true);
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(makeResponse(401))
      .mockResolvedValueOnce(makeResponse(200, { ok: true }));

    const res = await fetchWithRetry('https://chatgpt.com/test', () => ({}), {
      fetchImpl,
      onUnauthorized,
      sleepFn: async () => {}
    });
    expect(res.status).toBe(200);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    const fetchAlways401 = vi.fn().mockResolvedValue(makeResponse(401));
    await expect(
      fetchWithRetry('https://chatgpt.com/test', () => ({}), {
        fetchImpl: fetchAlways401,
        onUnauthorized: vi.fn().mockResolvedValue(true),
        sleepFn: async () => {}
      })
    ).rejects.toThrow(ChatGPTApiError);
    expect(fetchAlways401).toHaveBeenCalledTimes(2);
  });

  it('caps retries and throws ChatGPTApiError on repeated 429', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(makeResponse(429));
    await expect(
      fetchWithRetry('https://chatgpt.com/test', () => ({}), {
        fetchImpl,
        maxRetries: 2,
        sleepFn: async () => {}
      })
    ).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('computes exponential backoff with jitter capped by maxDelayMs', () => {
    expect(computeBackoffDelayMs(0, { baseDelayMs: 500, maxDelayMs: 5000, randomFn: () => 0.5 })).toBe(625);
    expect(computeBackoffDelayMs(10, { baseDelayMs: 500, maxDelayMs: 5000, randomFn: () => 0.5 })).toBe(5000);
  });
});
