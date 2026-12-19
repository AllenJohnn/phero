import { describe, it, expect, beforeEach } from 'vitest';
import { fetchChatGPTConversationViaApi } from '@/adapters/chatgpt/api-client.js';
import { REASON_CODES } from '@/adapters/chatgpt/completeness.js';
import { clearPartialCaptureResume, loadPartialCaptureResume } from '@/adapters/chatgpt/capture-resume.js';

function makeMessages(total) {
  return Array.from({ length: total }, (_, i) => ({
    id: `msg-${i}`,
    parent: i === 0 ? null : `msg-${i - 1}`,
    create_time: 1730000000 + i * 5,
    author: { role: i % 2 === 0 ? 'user' : 'assistant' },
    content: { content_type: 'text', parts: [`Message #${i}`] }
  }));
}

function makePaginatedMockFetch(allMessages, {
  pageSize = 100,
  mutatePage = null,
  convId = 'stress-conv'
} = {}) {
  const total = allMessages.length;
  const jsonRes = (body, status = 200, headers = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: k => headers[k] ?? headers[k.toLowerCase()] ?? null },
    json: async () => body
  });

  const callCounts = new Map();

  return async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname === '/api/auth/session') {
      return jsonRes({ accessToken: 'tok-stress' });
    }
    if (parsed.pathname === `/backend-api/conversation/${convId}`) {
      return jsonRes({ detail: 'no legacy' }, 404);
    }
    const before = parsed.searchParams.get('before') || parsed.searchParams.get('cursor');
    const key = before || 'FIRST';
    const seen = (callCounts.get(key) || 0) + 1;
    callCounts.set(key, seen);

    let endIdx = total;
    if (before && before.startsWith('cur-')) {
      endIdx = Number(before.slice(4));
    }
    const startIdx = Math.max(0, endIdx - pageSize);
    const slice = allMessages.slice(startIdx, endIdx);
    const payload = {
      conversation_id: convId,
      title: `Stress ${total}`,
      current_node: allMessages[total - 1].id,
      messages: slice,
      page_info: {
        has_previous_page: startIdx > 0,
        start_cursor: startIdx > 0 ? `cur-${startIdx}` : null
      }
    };

    if (mutatePage) {
      const override = mutatePage({ key, seen, startIdx, endIdx, payload, jsonRes });
      if (override) return override;
    }

    return jsonRes(payload);
  };
}

describe('ChatGPT completeness stress matrix (unit)', () => {
  beforeEach(() => {
    clearPartialCaptureResume('stress-conv');
  });

  for (const [total, pageSize] of [
    [100, 10],
    [100, 50],
    [100, 100],
    [500, 50],
    [500, 100],
    [2000, 100],
    [5000, 100]
  ]) {
    it(`captures ${total} messages with pageSize=${pageSize} as COMPLETE with matching SHA-256 report`, async () => {
      const all = makeMessages(total);
      const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/stress-conv', {
        fetchImpl: makePaginatedMockFetch(all, { pageSize }),
        sleepFn: async () => {},
        skipLegacyFallback: true
      });
      expect(res.ok).toBe(true);
      expect(res.completeness).toBe('COMPLETE');
      expect(res.reasonCode).toBe(REASON_CODES.OK);
      expect(res.messages).toHaveLength(total);
      expect(res.pageCount).toBe(Math.ceil(total / pageSize));
      expect(res.verificationReport.messageIdHashes).toHaveLength(total);
    });
  }

  it('returns PARTIAL with CURSOR_REPEATED when cursor repeats', async () => {
    const all = makeMessages(120);
    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/stress-conv', {
      fetchImpl: makePaginatedMockFetch(all, {
        pageSize: 40,
        mutatePage: ({ key, payload, jsonRes }) => {
          if (key === 'cur-80') {
            return jsonRes({
              ...payload,
              page_info: { has_previous_page: true, start_cursor: 'cur-80' }
            });
          }
          return null;
        }
      }),
      sleepFn: async () => {},
      skipLegacyFallback: true
    });
    expect(res.ok).toBe(true);
    expect(res.completeness).toBe('PARTIAL');
    expect(res.reasonCode).toBe(REASON_CODES.CURSOR_REPEATED);
    expect(res.messages.length).toBeLessThan(120);
  });

  it('returns PARTIAL (never COMPLETE) when API returns empty page with has_previous_page: true', async () => {
    const all = makeMessages(100);
    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/stress-conv', {
      fetchImpl: makePaginatedMockFetch(all, {
        pageSize: 50,
        mutatePage: ({ key, payload, jsonRes }) => {
          if (key === 'cur-50') {
            return jsonRes({
              ...payload,
              messages: [],
              page_info: { has_previous_page: true, start_cursor: 'cur-0' }
            });
          }
          return null;
        }
      }),
      sleepFn: async () => {},
      skipLegacyFallback: true
    });
    expect(res.completeness).toBe('PARTIAL');
    expect([REASON_CODES.CURSOR_NO_PROGRESS, REASON_CODES.CURSOR_UNRESOLVED]).toContain(res.reasonCode);
  });

  it('recovers from 429 and 500 mid-capture and returns COMPLETE', async () => {
    const all = makeMessages(150);
    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/stress-conv', {
      fetchImpl: makePaginatedMockFetch(all, {
        pageSize: 50,
        mutatePage: ({ key, seen, jsonRes }) => {
          if (key === 'cur-100' && seen === 1) return jsonRes({}, 429, { 'Retry-After': '0' });
          if (key === 'cur-50' && seen === 1) return jsonRes({}, 500);
          return null;
        }
      }),
      sleepFn: async () => {},
      skipLegacyFallback: true
    });
    expect(res.completeness).toBe('COMPLETE');
    expect(res.messages).toHaveLength(150);
  });

  it('refreshes token once on 401 mid-capture, then ends PARTIAL with AUTH_EXPIRED and caches resume state', async () => {
    const all = makeMessages(150);
    let sessionCalls = 0;
    const baseFetch = makePaginatedMockFetch(all, {
      pageSize: 50,
      mutatePage: ({ key, jsonRes }) => {
        if (key === 'cur-100') return jsonRes({ error: 'expired' }, 401);
        return null;
      }
    });
    const fetchImpl = async url => {
      if (new URL(url).pathname === '/api/auth/session') {
        sessionCalls++;
        return { ok: true, status: 200, json: async () => ({ accessToken: `tok-${sessionCalls}` }) };
      }
      return baseFetch(url);
    };

    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/stress-conv', {
      fetchImpl,
      sleepFn: async () => {},
      skipLegacyFallback: true
    });
    expect(sessionCalls).toBe(2); // initial + 1 refresh attempt
    expect(res.completeness).toBe('PARTIAL');
    expect(res.reasonCode).toBe(REASON_CODES.AUTH_EXPIRED);
    expect(loadPartialCaptureResume('stress-conv')).not.toBeNull();
  });

  it('handles network drop mid-capture as PARTIAL with NETWORK_ERROR and resumes from cache', async () => {
    const all = makeMessages(150);
    let shouldDrop = true;
    const fetchImpl = makePaginatedMockFetch(all, {
      pageSize: 50,
      mutatePage: ({ key }) => {
        if (shouldDrop && key === 'cur-50') {
          throw new TypeError('Failed to fetch');
        }
        return null;
      }
    });

    const firstAttempt = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/stress-conv', {
      fetchImpl,
      sleepFn: async () => {},
      skipLegacyFallback: true
    });
    expect(firstAttempt.completeness).toBe('PARTIAL');
    expect(firstAttempt.reasonCode).toBe(REASON_CODES.NETWORK_ERROR);
    expect(loadPartialCaptureResume('stress-conv')).not.toBeNull();

    // Resume after network comes back
    shouldDrop = false;
    const resumedAttempt = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/stress-conv', {
      fetchImpl,
      sleepFn: async () => {},
      resumeFromCache: true,
      skipLegacyFallback: true
    });
    expect(resumedAttempt.completeness).toBe('COMPLETE');
    expect(resumedAttempt.messages).toHaveLength(150);
  });

  it('flags CONVERSATION_MODIFIED when current_node changes mid-capture', async () => {
    const all = makeMessages(100);
    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/stress-conv', {
      fetchImpl: makePaginatedMockFetch(all, {
        pageSize: 50,
        mutatePage: ({ key, payload, jsonRes }) => {
          if (key === 'cur-50') {
            return jsonRes({
              ...payload,
              current_node: 'msg-new-arrival-999'
            });
          }
          return null;
        }
      }),
      sleepFn: async () => {},
      skipLegacyFallback: true
    });
    expect(res.completeness).toBe('PARTIAL');
    expect(res.reasonCode).toBe(REASON_CODES.CONVERSATION_MODIFIED);
  });
});
