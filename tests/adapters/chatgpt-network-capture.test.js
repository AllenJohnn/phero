import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';
import { parseConversationMapping } from '@/adapters/chatgpt/network-capture.js';
import { extractChatGPTConversation } from '@/adapters/chatgpt/extractor.js';

describe('ChatGPT Network Capture - Legacy Mapping Parser', () => {
  it('skips hidden, tool, and non-visible system messages while keeping visible code-interpreter blocks and active branch', () => {
    const fixturePath = path.resolve(__dirname, '../fixtures/chatgpt-api-legacy.json');
    const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf-8'));

    const messages = parseConversationMapping(fixture.mapping, fixture.current_node);

    const ids = messages.map(m => m.id);
    expect(ids).toEqual(['msg-u1', 'msg-code', 'msg-final']);
    expect(ids).not.toContain('msg-sys');
    expect(ids).not.toContain('msg-hidden');
    expect(ids).not.toContain('msg-tool');
    expect(ids).not.toContain('msg-alt');

    expect(messages[0].role).toBe('user');
    expect(messages[1].role).toBe('assistant');
    expect(messages[1].content[0]).toEqual({
      type: 'code',
      language: 'python',
      code: "import csv\nrows = [{'region': 'north', 'total': 42}]"
    });
    expect(messages[2].role).toBe('assistant');
    expect(messages[2].content[0].text).toContain('Normalized 1 row');
  });

  it('extracts full paginated conversation via API primary path with stats and completeness contract', async () => {
    const fixture = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-api-new.json'), 'utf-8')
    );
    const dom = new JSDOM('<!DOCTYPE html><html><head><title>Test</title></head><body></body></html>', {
      url: 'https://chatgpt.com/c/conv-new-001'
    });

    const fetchImpl = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) {
        return { ok: true, status: 200, json: async () => ({ accessToken: 'mem-token' }) };
      }
      const before = new URL(url).searchParams.get('before');
      const body = !before ? fixture.pages[0] : before === 'cursor-page-2' ? fixture.pages[1] : fixture.pages[2];
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => body };
    });

    const result = await extractChatGPTConversation(dom.window.document, { fetchImpl });
    expect(result.method).toBe('API');
    expect(result.completeness).toBe('COMPLETE');
    expect(result.isComplete).toBe(true);
    expect(result.stats).toEqual({
      messages: 6,
      codeBlocks: 1,
      images: 1,
      files: 1,
      branches: 1,
      roleCounts: {
        user: 3,
        assistant: 3,
        system: 0,
        toolCalls: 0,
        tool: 0,
        hidden: 0,
        other: 0,
        shownTurns: 6,
        visibleTurns: 6,
        totalRaw: 6
      }
    });
    expect(result.conversation.messages[0].content[0].text).toContain('SENTINEL_FIRST_TURN');
  });

  it('falls back to DOM with logged-out warning when session token is missing', async () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-sample.html'), 'utf-8');
    const dom = new JSDOM(html, { url: 'https://chatgpt.com/c/conv-logged-out' });

    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    const result = await extractChatGPTConversation(dom.window.document, {
      fetchImpl,
      scrollDelayMs: 0
    });

    expect(result.method).toBe('DOM');
    expect(result.conversation.messages.length).toBe(5);
    expect(result.warnings.some(w => w.includes('logged out'))).toBe(true);
  });

  it('falls back to DOM engine and merges by message id when API hits cursor_unresolved', async () => {
    const html = `<!DOCTYPE html><html><head><title>Merged Chat</title></head><body>
      <main>
        <article data-testid="conversation-turn-0" data-turn-id="msg-1">
          <div data-message-author-role="user"><div>Earlier DOM message 1</div></div>
        </article>
        <article data-testid="conversation-turn-1" data-turn-id="msg-2">
          <div data-message-author-role="assistant"><div>Earlier DOM message 2</div></div>
        </article>
        <article data-testid="conversation-turn-2" data-turn-id="msg-3">
          <div data-message-author-role="user"><div>DOM copy of 3</div></div>
        </article>
      </main>
    </body></html>`;
    const dom = new JSDOM(html, { url: 'https://chatgpt.com/c/conv-merge-001' });

    const fetchImpl = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) {
        return { ok: true, status: 200, json: async () => ({ accessToken: 'tok-merge' }) };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          title: 'Merged Chat',
          current_node: 'msg-4',
          page_info: { has_previous_page: true, start_cursor: null },
          messages: [
            { id: 'msg-3', parent: 'msg-2', author: { role: 'user' }, content: { content_type: 'text', parts: ['API richer message 3'] } },
            { id: 'msg-4', parent: 'msg-3', author: { role: 'assistant' }, content: { content_type: 'text', parts: ['API message 4'] } }
          ]
        })
      };
    });

    const result = await extractChatGPTConversation(dom.window.document, {
      fetchImpl,
      scrollDelayMs: 0
    });

    expect(result.completeness).toBe('COMPLETE');
    expect(result.conversation.messages.map(m => m.id)).toEqual(['msg-1', 'msg-2', 'msg-3', 'msg-4']);
    expect(result.conversation.messages[2].content[0].text).toBe('API richer message 3');
  });
});
