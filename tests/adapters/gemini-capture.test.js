import { describe, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { extractGeminiConversation } from '@/adapters/gemini/extractor.js';
import {
  extractSnlm0eToken,
  parseGeminiBatchResponse
} from '@/adapters/gemini/rpc-capture.js';

describe('Gemini capture contract & experimental RPC', () => {
  it('returns standardized result-contract fields for DOM capture and does not invoke fetch by default', async () => {
    const fetchSpy = vi.fn();
    const dom = new JSDOM(
      `<html><head><title>Gemini Demo</title><script>window.WIZ_global_data={"SNlM0e":"token_abc123"};</script></head><body>
        <div data-test-id="conversation-title">Gemini Demo</div>
        <div class="greeting">Hi</div>
        <conversation-turn data-test-id="t1"><div class="query-content"><p>Question 1</p></div></conversation-turn>
        <conversation-turn data-test-id="t2"><model-response><message-content><p>Answer 1</p><pre><code class="language-py">print(1)</code></pre></message-content></model-response></conversation-turn>
      </body></html>`,
      { url: 'https://gemini.google.com/app/abc123' }
    );

    const progress = [];
    const res = await extractGeminiConversation(dom.window.document, {
      fetchImpl: fetchSpy,
      onProgress: p => progress.push(p)
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res.method).toBe('DOM');
    expect(res.completeness).toBe('COMPLETE');
    expect(res.stats.messages).toBe(2);
    expect(res.stats.codeBlocks).toBe(1);
    expect(progress.length).toBeGreaterThanOrEqual(1);
  });

  it('extracts SNlM0e token and parses XSSI-prefixed batchexecute frame when experimentalGeminiRpc is enabled', async () => {
    const dom = new JSDOM(
      `<html><head><script>var data = {"SNlM0e":"AJ_secret_999"};</script></head><body></body></html>`,
      { url: 'https://gemini.google.com/app/conv999' }
    );

    expect(extractSnlm0eToken(dom.window.document)).toBe('AJ_secret_999');

    const innerPayload = JSON.stringify([
      [
        [null, null, [['First user prompt']], [[['First Gemini answer']]]]
      ]
    ]);
    const frameLine = JSON.stringify([['wrb.fr', 'hNvQHb', innerPayload, null, null, null, 'generic']]);
    const rawBody = `)]}'\n\n${frameLine.length}\n${frameLine}\n`;

    expect(parseGeminiBatchResponse(rawBody)).toHaveLength(2);

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => rawBody
    }));

    const res = await extractGeminiConversation(dom.window.document, {
      experimentalGeminiRpc: true,
      fetchImpl: fetchMock
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.method).toBe('API');
    expect(res.completeness).toBe('UNKNOWN');
    expect(res.conversation.messages[0].content[0].text).toBe('First user prompt');
    expect(res.conversation.messages[1].content[0].text).toBe('First Gemini answer');
  });

  it('falls back cleanly to DOM if experimental RPC returns HTTP 500', async () => {
    const dom = new JSDOM(
      `<html><head><script>var data = {"SNlM0e":"AJ_secret_999"};</script></head><body>
        <div class="greeting">Hi</div>
        <conversation-turn data-test-id="t1"><div class="query-content"><p>DOM Question</p></div></conversation-turn>
      </body></html>`,
      { url: 'https://gemini.google.com/app/conv999' }
    );

    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 500,
      text: async () => 'Error'
    }));

    const res = await extractGeminiConversation(dom.window.document, {
      experimentalGeminiRpc: true,
      fetchImpl: fetchMock
    });

    expect(res.method).toBe('DOM');
    expect(res.conversation.messages[0].content[0].text).toBe('DOM Question');
    expect(res.warnings.some(w => w.includes('HTTP 500'))).toBe(true);
  });
});
