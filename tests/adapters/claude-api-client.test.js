import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  attemptNetworkCapture,
  ClaudeApiError,
  resetClaudeOrgCache
} from '@/adapters/claude/network-capture.js';
import claudeFixture from '../fixtures/claude-api.json';

describe('Claude same-origin API capture', () => {
  beforeEach(() => {
    resetClaudeOrgCache();
  });

  it('fetches /api/organizations once, caches org id, and captures complete conversation tree', async () => {
    const fetchMock = vi.fn(async url => {
      if (url.endsWith('/api/organizations')) {
        return {
          ok: true,
          status: 200,
          json: async () => [{ uuid: 'org-123', capabilities: ['chat'] }]
        };
      }
      if (url.includes('/api/organizations/org-123/chat_conversations/')) {
        return {
          ok: true,
          status: 200,
          json: async () => claudeFixture
        };
      }
      throw new Error(`Unexpected url: ${url}`);
    });

    const progressEvents = [];
    const first = await attemptNetworkCapture('https://claude.ai/chat/conv-111', {
      fetchImpl: fetchMock,
      onProgress: p => progressEvents.push(p)
    });

    expect(first.completeness).toBe('COMPLETE');
    expect(first.captureMethod).toBe('API');
    expect(first.messages.length).toBeGreaterThan(0);
    expect(progressEvents.length).toBeGreaterThanOrEqual(2);

    await attemptNetworkCapture('https://claude.ai/chat/conv-222', {
      fetchImpl: fetchMock
    });

    const orgCalls = fetchMock.mock.calls.filter(([u]) => u.endsWith('/api/organizations'));
    expect(orgCalls).toHaveLength(1);
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ credentials: 'include' });
  });

  it('surfaces readable UNAUTHORIZED error on HTTP 401/403', async () => {
    const fetchMock = vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) }));

    await expect(
      attemptNetworkCapture('https://claude.ai/chat/conv-111', { fetchImpl: fetchMock })
    ).rejects.toThrow(ClaudeApiError);
  });

  it('retries 429 and resolves if subsequent response succeeds', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async url => {
      if (url.endsWith('/api/organizations')) {
        return { ok: true, status: 200, json: async () => [{ uuid: 'org-1' }] };
      }
      calls++;
      if (calls === 1) {
        return { ok: false, status: 429, headers: new Headers({ 'Retry-After': '0' }) };
      }
      return { ok: true, status: 200, json: async () => claudeFixture };
    });

    const res = await attemptNetworkCapture('https://claude.ai/chat/conv-111', {
      fetchImpl: fetchMock,
      sleepFn: async () => {}
    });

    expect(calls).toBe(2);
    expect(res.completeness).toBe('COMPLETE');
  });

  it('marks broken parent chain as PARTIAL with warning and supports includeThinkingAndTools', async () => {
    const partialPayload = {
      uuid: 'conv-broken',
      name: 'Broken Tree',
      current_leaf_message_uuid: 'leaf-2',
      chat_messages: [
        {
          uuid: 'leaf-2',
          parent_message_uuid: 'missing-parent',
          sender: 'assistant',
          content: [
            { type: 'thinking', thinking: 'Reasoning step' },
            { type: 'text', text: 'Answer body' }
          ]
        }
      ]
    };

    const fetchMock = vi.fn(async url => {
      if (url.endsWith('/api/organizations')) {
        return { ok: true, status: 200, json: async () => [{ uuid: 'org-1' }] };
      }
      return { ok: true, status: 200, json: async () => partialPayload };
    });

    const res = await attemptNetworkCapture('https://claude.ai/chat/conv-broken', {
      fetchImpl: fetchMock,
      includeThinkingAndTools: true
    });

    expect(res.completeness).toBe('PARTIAL');
    expect(res.warnings[0]).toMatch(/missing-parent/);
    expect(res.messages[0].content[0].text).toContain('[thinking]');
  });
});
