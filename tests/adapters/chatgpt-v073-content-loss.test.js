import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fetchChatGPTConversationViaApi } from '../../src/adapters/chatgpt/api-client.js';
import { renderConversationToMarkdown } from '../../src/core/context/markdown-renderer.js';

const fixture = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-v2-multimodal-loss.json'), 'utf8')
);
const CONV_ID = fixture.conversation_id;
const PAGE_URL = `https://chatgpt.com/c/${CONV_ID}`;

function makeV2Fetch() {
  return vi.fn(async url => {
    if (url.includes('/api/auth/session')) {
      return { ok: true, status: 200, json: async () => ({ accessToken: 'tok-v073' }) };
    }
    if (url.includes('/backend-api/conversations/')) {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => fixture
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  });
}

describe('v0.7.3 reproduction: non-text and empty v2 turns must not be silently dropped', () => {
  it('renders every user-visible shown turn (text or placeholder) and keeps shownTurns == renderedInMarkdown == messageCount everywhere', async () => {
    const res = await fetchChatGPTConversationViaApi(PAGE_URL, {
      fetchImpl: makeV2Fetch(),
      sleepFn: async () => {},
      interPageDelayMs: 0
    });

    expect(res.ok).toBe(true);
    expect(res.completeness).toBe('COMPLETE');

    const md = renderConversationToMarkdown(
      { title: res.title, sourceProvider: 'chatgpt', messages: res.messages },
      { completeness: res.completeness, roleCounts: res.roleCounts }
    );

    // 20 total raw:
    // - 1 system (m-sys-1) excluded
    // - 1 hidden (m-u-hidden) excluded
    // - 1 toolCall (m-a-toolcall) excluded
    // - 1 tool (m-tool-1) excluded
    // - 1 truly empty (m-u-empty) excluded as not shown ("empty")
    // => 15 shown turns written to markdown (with text or placeholder)!
    expect(res.messages.length).toBe(15);
    expect(res.roleCounts.shownTurns).toBe(15);
    expect(res.roleCounts.visibleTurns).toBe(15);
    expect(res.roleCounts.totalRaw).toBe(20);
    expect(res.verificationReport.renderedInMarkdown).toBe(15);
    expect(res.verificationReport.messageCount).toBe(15);
    expect(res.verificationReport.visibleMessages).toBe(15);
    expect(res.verificationReport.shownMessages).toBe(15);

    const headings = [...md.matchAll(/^## \d+\. (User|Assistant)$/gm)];
    expect(headings.length).toBe(15);

    // Excluded turns must NOT appear
    expect(md).not.toContain('HIDDEN_INTERNAL_MARKER');
    expect(md).not.toContain('You are a helpful assistant.');
    expect(md).not.toContain("print('toolcall')");

    // Placeholders and accompanying text appear in exact interleaved order
    const markers = [
      'Hello, let us review these assets.',
      '[Reasoning summary: Planning the asset review]',
      '[Reasoning summary: Thought for 4 seconds]',
      'Sure, send the first image or file.',
      '[Image attached]',
      '[Generated image]',
      '[File attached: architecture-spec.pdf]',
      '[File attached]',
      '[Code output omitted: 3 lines]',
      '[Code output omitted]',
      '[Canvas document: Project Plan]',
      'Please annotate this screenshot:',
      '[Audio attached]',
      '[Web browsing output]',
      'All assets reviewed and complete.'
    ];
    let lastPos = -1;
    for (const marker of markers) {
      const idx = md.indexOf(marker, lastPos + 1);
      expect(idx, `expected marker "${marker}" after index ${lastPos}`).toBeGreaterThan(lastPos);
      lastPos = idx;
    }

    // Markdown front matter matches exact shown count
    expect(md).toContain('shown:15,visible:15');
  });
});
