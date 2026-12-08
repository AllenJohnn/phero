import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fetchChatGPTConversationViaApi } from '@/adapters/chatgpt/api-client.js';

function jsonResponse(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => headers[name] ?? null },
    json: async () => body
  };
}

describe('ChatGPT API Client', () => {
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
});
