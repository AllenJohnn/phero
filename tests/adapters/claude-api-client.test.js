import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  attemptNetworkCapture,
  ClaudeApiError,
  resetClaudeOrgCache
} from '@/adapters/claude/network-capture.js';
import claudeFixture from '../fixtures/claude-api.json';
import branchedFixture from '../fixtures/claude-branched-tools.json';
import outOfOrderFixture from '../fixtures/claude-regenerated-out-of-order.json';
import { extractClaudeConversation } from '@/adapters/claude/extractor.js';
import { renderConversationToMarkdown } from '@/core/context/markdown-renderer.js';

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

  it('falls back across multiple organizations (personal vs team) when primary org returns 403/404', async () => {
    const fetchMock = vi.fn(async url => {
      if (url.endsWith('/api/organizations')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            { uuid: 'org-personal', name: 'Personal', capabilities: ['chat'] },
            { uuid: 'org-team', name: 'Team Workspace', capabilities: ['chat'] }
          ]
        };
      }
      if (url.includes('/api/organizations/org-personal/chat_conversations/')) {
        return { ok: false, status: 404, json: async () => ({ error: 'not found in personal' }) };
      }
      if (url.includes('/api/organizations/org-team/chat_conversations/')) {
        return { ok: true, status: 200, json: async () => claudeFixture };
      }
      throw new Error(`Unexpected url: ${url}`);
    });

    const res = await attemptNetworkCapture('https://claude.ai/chat/team-conv-1', {
      fetchImpl: fetchMock
    });

    expect(res.completeness).toBe('COMPLETE');
    expect(res.messages.length).toBeGreaterThan(0);
    // Subsequent call remembers working org-team first
    await attemptNetworkCapture('https://claude.ai/chat/team-conv-2', { fetchImpl: fetchMock });
    const secondConvCalls = fetchMock.mock.calls.filter(([u]) => u.includes('team-conv-2'));
    expect(secondConvCalls).toHaveLength(1);
    expect(secondConvCalls[0][0]).toContain('/org-team/');
  });

  it('handles 403 across all orgs, empty orgs, and 429 rate-limit on /api/organizations', async () => {
    const forbiddenFetch = vi.fn(async url => {
      if (url.endsWith('/api/organizations')) {
        return { ok: true, status: 200, json: async () => [{ uuid: 'org-1', capabilities: ['chat'] }] };
      }
      return { ok: false, status: 403, json: async () => ({}) };
    });
    await expect(
      attemptNetworkCapture('https://claude.ai/chat/c1', { fetchImpl: forbiddenFetch })
    ).rejects.toMatchObject({ status: 403, code: 'UNAUTHORIZED' });

    resetClaudeOrgCache();
    const emptyOrgsFetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => [] }));
    await expect(
      attemptNetworkCapture('https://claude.ai/chat/c1', { fetchImpl: emptyOrgsFetch })
    ).rejects.toMatchObject({ code: 'MISSING_ORG' });

    resetClaudeOrgCache();
    const rateLimitedOrgsFetch = vi.fn(async () => ({
      ok: false,
      status: 429,
      headers: new Headers({ 'Retry-After': '0' })
    }));
    await expect(
      attemptNetworkCapture('https://claude.ai/chat/c1', {
        fetchImpl: rateLimitedOrgsFetch,
        maxRetries: 1,
        sleepFn: async () => {}
      })
    ).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' });
  });

  it('reports exported branch index and alternate count, and fences tool blocks only when enabled', async () => {
    const fetchMock = vi.fn(async url => {
      if (url.endsWith('/api/organizations')) {
        return { ok: true, status: 200, json: async () => [{ uuid: 'org-b', capabilities: ['chat'] }] };
      }
      return { ok: true, status: 200, json: async () => branchedFixture };
    });

    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
      url: 'https://claude.ai/chat/claude-conv-branched-001'
    });

    const offRes = await extractClaudeConversation(dom.window.document, {
      fetchImpl: fetchMock,
      includeThinkingAndTools: false
    });
    expect(offRes.branchInfo).toEqual({
      exportedBranchId: 'leaf-b',
      exportedBranchIndex: 2,
      totalBranches: 3,
      alternateCount: 2
    });
    expect(offRes.branch).toBe('active');
    expect(offRes.alternateVersionsCount).toBe(2);
    expect(offRes.stats.branches).toBe(3);
    const mdOff = renderConversationToMarkdown(offRes.conversation, { completeness: offRes.completeness });
    expect(mdOff).toContain('Branch 2 of 3 (2 alternates)');
    expect(mdOff).not.toContain('sql_inspect');
    expect(mdOff).not.toContain('[thinking]');

    const onRes = await extractClaudeConversation(dom.window.document, {
      fetchImpl: fetchMock,
      includeThinkingAndTools: true
    });
    const mdOn = renderConversationToMarkdown(onRes.conversation, { completeness: onRes.completeness });
    expect(mdOn).toContain('[thinking]');
    expect(mdOn).toContain('```tool_use');
    expect(mdOn).toContain('sql_inspect');
    expect(mdOn).toContain('```tool_result');
  });

  it('reconstructs active branch by parent walk even when chat_messages is out of order', async () => {
    const fetchMock = vi.fn(async url => {
      if (url.endsWith('/api/organizations')) {
        return { ok: true, status: 200, json: async () => [{ uuid: 'org-ooo', capabilities: ['chat'] }] };
      }
      return { ok: true, status: 200, json: async () => outOfOrderFixture };
    });

    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
      url: 'https://claude.ai/chat/claude-conv-ooo-001'
    });

    const res = await extractClaudeConversation(dom.window.document, { fetchImpl: fetchMock });
    expect(res.completeness).toBe('COMPLETE');
    expect(res.conversation.messages.map(m => m.id)).toEqual([
      'msg-u1',
      'msg-a1-active',
      'msg-u2-edited',
      'msg-a2-active'
    ]);
    expect(res.branch).toBe('active');
    expect(res.alternateVersionsCount).toBe(1);
    expect(res.branchInfo).toMatchObject({
      exportedBranchId: 'msg-a2-active',
      totalBranches: 2,
      alternateCount: 1
    });
  });
});
