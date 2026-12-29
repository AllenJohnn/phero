import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fetchChatGPTConversationViaApi } from '@/adapters/chatgpt/api-client.js';
import {
  CURSOR_PARAM_STORAGE_KEY,
  clearCachedCursorParam,
  discoverPaginationInfo
} from '@/adapters/chatgpt/api-pagination.js';

function jsonResponse(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => headers[name] ?? headers[name.toLowerCase()] ?? null },
    json: async () => body
  };
}

describe('ChatGPT API Client', () => {
  beforeEach(async () => {
    await clearCachedCursorParam();
  });

  it('fetches session token, paginates 3 pages backwards, dedupes, and returns COMPLETE', async () => {
    const fixture = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-api-new.json'), 'utf-8')
    );

    const fetchImpl = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) {
        return jsonResponse(200, { accessToken: 'tok-secret-in-memory' });
      }
      const parsed = new URL(url);
      const before = parsed.searchParams.get('before');
      if (!before) return jsonResponse(200, fixture.pages[0]);
      if (before === 'cursor-page-2') return jsonResponse(200, fixture.pages[1]);
      if (before === 'cursor-page-1') return jsonResponse(200, fixture.pages[2]);
      return jsonResponse(404, {});
    });

    const progressEvents = [];
    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-new-001', {
      fetchImpl,
      onProgress: p => progressEvents.push(p)
    });

    expect(res.ok).toBe(true);
    expect(res.completeness).toBe('COMPLETE');
    expect(res.warnings).toEqual([]);
    expect(res.messages.map(m => m.id)).toEqual([
      'msg-001', 'msg-002', 'msg-003', 'msg-004', 'msg-005', 'msg-006'
    ]);
    expect(res.messages[0].content[0].text).toContain('SENTINEL_FIRST_TURN');
    expect(res.branchCount).toBe(1);
    expect(progressEvents.length).toBe(3);
    expect(progressEvents.at(-1).messagesCaptured).toBe(6);
  });

  it('discovers renamed cursor key, probes alternatives, caches working param, and clears on later failure', async () => {
    const fixture = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-api-renamed-cursor.json'), 'utf-8')
    );

    const seenParams = [];
    const fetchImpl = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) {
        return jsonResponse(200, { accessToken: 'tok-renamed' });
      }
      const parsed = new URL(url);
      for (const p of ['before', 'cursor', 'page_token', 'offset']) {
        if (parsed.searchParams.has(p)) seenParams.push(p);
      }
      const token = parsed.searchParams.get('page_token');
      if (!parsed.searchParams.has('before') && !parsed.searchParams.has('cursor') && !parsed.searchParams.has('page_token') && !parsed.searchParams.has('offset')) {
        return jsonResponse(200, fixture.pages[0]);
      }
      if (token === 'tok-page-1') {
        return jsonResponse(200, fixture.pages[1]);
      }
      // Unrecognized param returns the newest page again
      return jsonResponse(200, fixture.pages[0]);
    });

    const res1 = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-renamed-001', {
      fetchImpl
    });

    expect(res1.ok).toBe(true);
    expect(res1.completeness).toBe('COMPLETE');
    expect(res1.messages.map(m => m.id)).toEqual(['msg-r1', 'msg-r2', 'msg-r3', 'msg-r4']);
    expect(res1.messages[0].content[0].text).toContain('FIRST_RENAMED_TURN');
    expect(seenParams).toEqual(['before', 'cursor', 'page_token']);

    const stored = await chrome.storage.local.get(CURSOR_PARAM_STORAGE_KEY);
    expect(stored[CURSOR_PARAM_STORAGE_KEY]).toBe('page_token');

    // Second run uses cached page_token directly without probing before/cursor first
    const secondRunParams = [];
    const fetchSecondRun = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) {
        return jsonResponse(200, { accessToken: 'tok-renamed-2' });
      }
      const parsed = new URL(url);
      for (const p of ['before', 'cursor', 'page_token', 'offset']) {
        if (parsed.searchParams.has(p)) secondRunParams.push(p);
      }
      if (parsed.searchParams.get('page_token') === 'tok-page-1') {
        return jsonResponse(200, fixture.pages[1]);
      }
      return jsonResponse(200, fixture.pages[0]);
    });

    const res2 = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-renamed-001', {
      fetchImpl: fetchSecondRun
    });
    expect(res2.ok).toBe(true);
    expect(res2.completeness).toBe('COMPLETE');
    expect(secondRunParams).toEqual(['page_token']);

    // Third run: server switches back to `before`, cached `page_token` fails and is cleared
    const fetchThirdRun = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) {
        return jsonResponse(200, { accessToken: 'tok-renamed-3' });
      }
      const parsed = new URL(url);
      if (parsed.searchParams.get('before') === 'tok-page-1') {
        return jsonResponse(200, fixture.pages[1]);
      }
      if (parsed.searchParams.has('page_token')) {
        return jsonResponse(400, { error: 'bad param' });
      }
      return jsonResponse(200, fixture.pages[0]);
    });

    const res3 = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-renamed-001', {
      fetchImpl: fetchThirdRun
    });
    expect(res3.ok).toBe(true);
    expect(res3.completeness).toBe('COMPLETE');
    const updatedStored = await chrome.storage.local.get(CURSOR_PARAM_STORAGE_KEY);
    expect(updatedStored[CURSOR_PARAM_STORAGE_KEY]).toBe('before');
  });

  it('supports cursor given as a relative or absolute URL in links/cursor fields', async () => {
    const fixture = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-api-url-cursor.json'), 'utf-8')
    );

    const fetchImpl = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) {
        return jsonResponse(200, { accessToken: 'tok-url' });
      }
      const parsed = new URL(url);
      if (parsed.searchParams.get('cursor') === 'older-slice-1') {
        return jsonResponse(200, fixture.pages[1]);
      }
      return jsonResponse(200, fixture.pages[0]);
    });

    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-url-001', {
      fetchImpl
    });

    expect(res.ok).toBe(true);
    expect(res.completeness).toBe('COMPLETE');
    expect(res.messages.map(m => m.id)).toEqual(['msg-u1', 'msg-u2', 'msg-u3', 'msg-u4']);
    expect(res.messages[0].content[0].text).toContain('FIRST_URL_CURSOR_TURN');
  });

  it('returns PARTIAL with reason cursor_unresolved when every parameter returns the same repeated page', async () => {
    await chrome.storage.local.set({ [CURSOR_PARAM_STORAGE_KEY]: 'before' });

    const repeatedPage = {
      current_node: 'm2',
      page_info: { has_previous_page: true, start_cursor: 'cur-2' },
      messages: [
        { id: 'm1', parent: 'm0', author: { role: 'user' }, content: { content_type: 'text', parts: ['1'] } },
        { id: 'm2', parent: 'm1', author: { role: 'assistant' }, content: { content_type: 'text', parts: ['2'] } }
      ]
    };

    const fetchImpl = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) {
        return jsonResponse(200, { accessToken: 'tok-loop' });
      }
      return jsonResponse(200, repeatedPage);
    });

    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-loop', {
      fetchImpl
    });

    expect(res.ok).toBe(true);
    expect(res.completeness).toBe('PARTIAL');
    expect(res.reason).toBe('cursor_unresolved');
    expect(res.warnings.some(w => w.includes('cursor_unresolved'))).toBe(true);
    const cleared = await chrome.storage.local.get(CURSOR_PARAM_STORAGE_KEY);
    expect(cleared[CURSOR_PARAM_STORAGE_KEY]).toBeUndefined();
  });

  it('returns PARTIAL with reason cursor_unresolved when API claims previous page without a cursor', async () => {
    const fetchImpl = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) {
        return jsonResponse(200, { accessToken: 'tok-nocursor' });
      }
      return jsonResponse(200, {
        current_node: 'm2',
        page_info: { has_previous_page: true, start_cursor: null },
        messages: [
          { id: 'm2', parent: 'm1', author: { role: 'assistant' }, content: { content_type: 'text', parts: ['2'] } }
        ]
      });
    });

    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-nocursor', {
      fetchImpl
    });

    expect(res.ok).toBe(true);
    expect(res.completeness).toBe('PARTIAL');
    expect(res.reason).toBe('cursor_unresolved');
  });

  it('retries 429 in the middle of pagination and completes cleanly', async () => {
    const fixture = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-api-new.json'), 'utf-8')
    );

    let page2Attempts = 0;
    const sleepCalls = [];
    const fetchImpl = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) {
        return jsonResponse(200, { accessToken: 'tok-429' });
      }
      const before = new URL(url).searchParams.get('before');
      if (!before) return jsonResponse(200, fixture.pages[0]);
      if (before === 'cursor-page-2') {
        page2Attempts++;
        if (page2Attempts === 1) {
          return jsonResponse(429, {}, { 'Retry-After': '1' });
        }
        return jsonResponse(200, fixture.pages[1]);
      }
      if (before === 'cursor-page-1') return jsonResponse(200, fixture.pages[2]);
      return jsonResponse(404, {});
    });

    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-new-001', {
      fetchImpl,
      sleepFn: async ms => { sleepCalls.push(ms); }
    });

    expect(res.ok).toBe(true);
    expect(res.completeness).toBe('COMPLETE');
    expect(res.messages.length).toBe(6);
    expect(page2Attempts).toBe(2);
    // 120ms inter-page delay -> 1000ms Retry-After -> slowed down to 250ms after 429
    expect(sleepCalls).toEqual([120, 1000, 250]);
  });

  it('refreshes token on 401 in the middle of pagination and retries with new Bearer token', async () => {
    const fixture = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-api-new.json'), 'utf-8')
    );

    let sessionCalls = 0;
    const authHeadersSeen = [];
    const fetchImpl = vi.fn(async (url, init) => {
      if (url.endsWith('/api/auth/session')) {
        sessionCalls++;
        return jsonResponse(200, { accessToken: `tok-v${sessionCalls}` });
      }
      authHeadersSeen.push(init?.headers?.Authorization);
      const before = new URL(url).searchParams.get('before');
      if (!before) return jsonResponse(200, fixture.pages[0]);
      if (before === 'cursor-page-2') {
        if (init?.headers?.Authorization === 'Bearer tok-v1') {
          return jsonResponse(401, { error: 'expired' });
        }
        return jsonResponse(200, fixture.pages[1]);
      }
      if (before === 'cursor-page-1') return jsonResponse(200, fixture.pages[2]);
      return jsonResponse(404, {});
    });

    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-new-001', {
      fetchImpl
    });

    expect(res.ok).toBe(true);
    expect(res.completeness).toBe('COMPLETE');
    expect(res.messages.length).toBe(6);
    expect(sessionCalls).toBe(2);
    expect(authHeadersSeen).toContain('Bearer tok-v1');
    expect(authHeadersSeen).toContain('Bearer tok-v2');
  });

  it('falls back to legacy /backend-api/conversation/{id} on 404 from v2 endpoint', async () => {
    const legacy = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-api-legacy.json'), 'utf-8')
    );

    const fetchImpl = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) {
        return jsonResponse(200, { accessToken: 'tok-abc' });
      }
      if (url.includes('/backend-api/conversations/')) {
        return jsonResponse(404, {});
      }
      if (url.includes('/backend-api/conversation/conv-legacy-001')) {
        return jsonResponse(200, legacy);
      }
      return jsonResponse(404, {});
    });

    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/g/g-helper/c/conv-legacy-001', {
      fetchImpl
    });

    expect(res.ok).toBe(true);
    expect(res.completeness).toBe('COMPLETE');
    expect(res.messages.map(m => m.id)).toEqual(['msg-u1', 'msg-code', 'msg-final']);
  });

  it('returns loggedOut when session token is missing', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(401, {}));
    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-1', { fetchImpl });
    expect(res.ok).toBe(false);
    expect(res.loggedOut).toBe(true);
  });

  it('returns PARTIAL when pagination hits hard maxPages cap', async () => {
    const fetchImpl = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) {
        return jsonResponse(200, { accessToken: 'tok-cap' });
      }
      const parsed = new URL(url);
      const before = parsed.searchParams.get('before');
      if (!before) {
        return jsonResponse(200, {
          current_node: 'm3',
          page_info: { has_previous_page: true, start_cursor: 'c2' },
          messages: [{ id: 'm3', parent: 'm2', author: { role: 'assistant' }, content: { content_type: 'text', parts: ['3'] } }]
        });
      }
      return jsonResponse(200, {
        current_node: 'm3',
        page_info: { has_previous_page: true, start_cursor: 'c1' },
        messages: [{ id: 'm2', parent: 'm1', author: { role: 'user' }, content: { content_type: 'text', parts: ['2'] } }]
      });
    });

    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-cap', {
      fetchImpl,
      maxPages: 2
    });
    expect(res.ok).toBe(true);
    expect(res.completeness).toBe('PARTIAL');
    expect(res.warnings.some(w => w.includes('pagination cap'))).toBe(true);
  });

  it('keeps hasPreviousPage tri-state in discoverPaginationInfo and returns UNKNOWN when flags are missing', async () => {
    expect(discoverPaginationInfo(null)).toMatchObject({
      hasPreviousPage: undefined,
      cursor: null,
      cursorUrl: null,
      reason: 'EMPTY_OR_MALFORMED_RESPONSE'
    });
    expect(discoverPaginationInfo([])).toMatchObject({
      hasPreviousPage: undefined,
      reason: 'EMPTY_OR_MALFORMED_RESPONSE'
    });
    expect(discoverPaginationInfo({ messages: [] })).toMatchObject({
      hasPreviousPage: undefined,
      cursor: null,
      cursorUrl: null,
      reason: 'MISSING_PAGINATION_FLAG'
    });
    // Cursor present without explicit boolean sets true
    expect(discoverPaginationInfo({ page_info: { start_cursor: 'abc' } })).toMatchObject({
      hasPreviousPage: true,
      cursor: 'abc'
    });
    // Explicit boolean false stays false
    expect(discoverPaginationInfo({ page_info: { has_previous_page: false } }).hasPreviousPage).toBe(false);
    // Unrecognized cursor key with no boolean stays undefined
    expect(discoverPaginationInfo({ weird_opaque_marker: 'xyz', messages: [] })).toMatchObject({
      hasPreviousPage: undefined,
      reason: 'MISSING_PAGINATION_FLAG'
    });

    // End-to-end: v2 response with no page_info and no flags -> UNKNOWN (never COMPLETE)
    const fetchNoFlags = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) return jsonResponse(200, { accessToken: 'tok-noflags' });
      return jsonResponse(200, {
        current_node: 'm2',
        messages: [
          { id: 'm1', parent: null, create_time: 10, author: { role: 'user' }, content: { content_type: 'text', parts: ['hi'] } },
          { id: 'm2', parent: 'm1', create_time: 20, author: { role: 'assistant' }, content: { content_type: 'text', parts: ['yo'] } }
        ]
      });
    });
    const noFlagsRes = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-noflags', { fetchImpl: fetchNoFlags });
    expect(noFlagsRes.completeness).toBe('UNKNOWN');
    expect(noFlagsRes.reasonCode).toBe('PAGINATION_UNKNOWN');
  });

  it('handles unrecognized cursor key as UNKNOWN/PARTIAL (never COMPLETE)', async () => {
    const fetchImpl = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) return jsonResponse(200, { accessToken: 'tok-unrec' });
      return jsonResponse(200, {
        current_node: 'm2',
        weird_paging_key: 'opaque-cursor-123',
        messages: [
          { id: 'm1', parent: 'm0', create_time: 10, author: { role: 'user' }, content: { content_type: 'text', parts: ['hi'] } },
          { id: 'm2', parent: 'm1', create_time: 20, author: { role: 'assistant' }, content: { content_type: 'text', parts: ['yo'] } }
        ]
      });
    });
    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-unrec', { fetchImpl });
    expect(res.completeness).not.toBe('COMPLETE');
    expect(['UNKNOWN', 'PARTIAL']).toContain(res.completeness);
  });

  it('cross-checks against legacy endpoint: merges when legacy is longer and reports LEGACY_MISMATCH', async () => {
    const fetchImpl = vi.fn(async url => {
      const u = new URL(url);
      if (u.pathname === '/api/auth/session') return jsonResponse(200, { accessToken: 'tok-cc' });
      if (u.pathname === '/backend-api/conversations/conv-cc-longer') {
        return jsonResponse(200, {
          title: 'Longer Legacy',
          current_node: 'm4',
          page_info: { has_previous_page: false },
          messages: [
            { id: 'm3', parent: null, create_time: 30, author: { role: 'user' }, content: { content_type: 'text', parts: ['3'] } },
            { id: 'm4', parent: 'm3', create_time: 40, author: { role: 'assistant' }, content: { content_type: 'text', parts: ['4'] } }
          ]
        });
      }
      if (u.pathname === '/backend-api/conversation/conv-cc-longer') {
        return jsonResponse(200, {
          title: 'Longer Legacy',
          current_node: 'n4',
          mapping: {
            root: { id: 'root', parent: null, children: ['n1'], message: null },
            n1: { id: 'n1', parent: 'root', children: ['n2'], message: { id: 'm1', create_time: 10, author: { role: 'user' }, content: { content_type: 'text', parts: ['1'] } } },
            n2: { id: 'n2', parent: 'n1', children: ['n3'], message: { id: 'm2', create_time: 20, author: { role: 'assistant' }, content: { content_type: 'text', parts: ['2'] } } },
            n3: { id: 'n3', parent: 'n2', children: ['n4'], message: { id: 'm3', create_time: 30, author: { role: 'user' }, content: { content_type: 'text', parts: ['3'] } } },
            n4: { id: 'n4', parent: 'n3', children: [], message: { id: 'm4', create_time: 40, author: { role: 'assistant' }, content: { content_type: 'text', parts: ['4'] } } }
          }
        });
      }
      return jsonResponse(404, {});
    });

    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-cc-longer', { fetchImpl, forceCrossCheck: true });
    expect(res.ok).toBe(true);
    // v0.7.2: Deep verify / legacy mismatch only informs; never alters/replaces captured list
    expect(res.completeness).toBe('PARTIAL');
    expect(res.reasonCode).toBe('LEGACY_MISMATCH');
    expect(res.legacyCrossCheck).toMatchObject({
      status: 'mismatch',
      apiVisibleCount: 2,
      legacyVisibleCount: 4
    });
    expect(res.messages.map(m => m.id)).toEqual(['m3', 'm4']);
  });

  it('returns PARTIAL (LEGACY_MISMATCH) when legacy hashes disagree without being longer', async () => {
    const fetchImpl = vi.fn(async url => {
      const u = new URL(url);
      if (u.pathname === '/api/auth/session') return jsonResponse(200, { accessToken: 'tok-mm' });
      if (u.pathname === '/backend-api/conversations/conv-cc-mismatch') {
        return jsonResponse(200, {
          current_node: 'm2',
          page_info: { has_previous_page: false },
          messages: [
            { id: 'm1', parent: null, create_time: 10, author: { role: 'user' }, content: { content_type: 'text', parts: ['1'] } },
            { id: 'm2', parent: 'm1', create_time: 20, author: { role: 'assistant' }, content: { content_type: 'text', parts: ['2'] } }
          ]
        });
      }
      if (u.pathname === '/backend-api/conversation/conv-cc-mismatch') {
        return jsonResponse(200, {
          current_node: 'n2',
          mapping: {
            root: { id: 'root', parent: null, children: ['n1'], message: null },
            n1: { id: 'n1', parent: 'root', children: ['n2'], message: { id: 'other-1', create_time: 10, author: { role: 'user' }, content: { content_type: 'text', parts: ['1'] } } },
            n2: { id: 'n2', parent: 'n1', children: [], message: { id: 'm2', create_time: 20, author: { role: 'assistant' }, content: { content_type: 'text', parts: ['2'] } } }
          }
        });
      }
      return jsonResponse(404, {});
    });

    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-cc-mismatch', { fetchImpl, forceCrossCheck: true });
    expect(res.completeness).toBe('PARTIAL');
    expect(res.reasonCode).toBe('LEGACY_MISMATCH');
  });

  it('keeps COMPLETE with "not cross-checked" note when legacy returns 413 conversation_length_exceeds_limit', async () => {
    const fetchImpl = vi.fn(async url => {
      const u = new URL(url);
      if (u.pathname === '/api/auth/session') return jsonResponse(200, { accessToken: 'tok-413' });
      if (u.pathname === '/backend-api/conversations/conv-cc-413') {
        return jsonResponse(200, {
          current_node: 'm2',
          page_info: { has_previous_page: false },
          messages: [
            { id: 'm1', parent: null, create_time: 10, author: { role: 'user' }, content: { content_type: 'text', parts: ['1'] } },
            { id: 'm2', parent: 'm1', create_time: 20, author: { role: 'assistant' }, content: { content_type: 'text', parts: ['2'] } }
          ]
        });
      }
      if (u.pathname === '/backend-api/conversation/conv-cc-413') {
        return jsonResponse(413, { detail: 'conversation_length_exceeds_limit' });
      }
      return jsonResponse(404, {});
    });

    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/conv-cc-413', { fetchImpl, forceCrossCheck: true });
    expect(res.completeness).toBe('COMPLETE');
    expect(res.legacyCrossCheck).toMatchObject({
      status: 'unavailable',
      note: 'not cross-checked'
    });
    expect(res.verificationReport.crossCheck).toMatchObject({
      status: 'unavailable',
      note: 'not cross-checked'
    });
    expect(res.verification.checks.find(c => c.id === 'LEGACY_CROSS_CHECK').detail).toContain('not cross-checked');
  });
});
