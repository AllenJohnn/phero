import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { extractGeminiConversation } from '@/adapters/gemini/extractor.js';
import {
  extractSnlm0eToken,
  parseGeminiBatchResponse,
  parseGeminiBatchEnvelope
} from '@/adapters/gemini/rpc-capture.js';
import { GeminiCaptureStrategy } from '@/adapters/gemini/capture.js';
import { DEFAULT_SETTINGS } from '@/core/storage/settings.js';

describe('Gemini capture contract & experimental RPC', () => {
  it('keeps experimentalGeminiRpc disabled by default', () => {
    expect(Boolean(DEFAULT_SETTINGS.experimentalGeminiRpc)).toBe(false);
  });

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

  it('parses sanitised batchexecute fixture with )]}\' prefix, length-prefixed chunks, and nested JSON payloads', () => {
    const fixtureText = fs.readFileSync(
      path.resolve(__dirname, '../fixtures/gemini-batchexecute.txt'),
      'utf8'
    );

    const parsed = parseGeminiBatchEnvelope(fixtureText);
    expect(parsed.truncated).toBe(false);
    expect(parsed.malformedChunks).toBe(0);
    expect(parsed.messages).toHaveLength(4);
    expect(parsed.messages[0].role).toBe('user');
    expect(parsed.messages[0].content[0].text).toBe('<str:32>');
    expect(parsed.messages[1].role).toBe('assistant');
    expect(parsed.messages[1].content.some(b => b.type === 'code' && b.language === 'python' && b.code === 'print(42)')).toBe(true);
  });

  it('handles malformed and truncated batchexecute responses gracefully and falls back to DOM', async () => {
    // 1. Truncated mid-JSON envelope
    const truncatedRaw = `)]}'\n\n512\n[["wrb.fr","hNvQHb","[[[null,null,`;
    const truncParsed = parseGeminiBatchEnvelope(truncatedRaw);
    expect(truncParsed.messages).toEqual([]);
    expect(truncParsed.truncated).toBe(true);
    expect(truncParsed.malformedChunks).toBeGreaterThan(0);

    // 2. Malformed inner JSON payload inside wrb.fr
    const badInnerLine = JSON.stringify([['wrb.fr', 'hNvQHb', '{not valid json', null, null, null, 'generic']]);
    const badInnerRaw = `)]}'\n\n${badInnerLine.length}\n${badInnerLine}\n`;
    const badInnerParsed = parseGeminiBatchEnvelope(badInnerRaw);
    expect(badInnerParsed.messages).toEqual([]);
    expect(badInnerParsed.malformedChunks).toBe(1);

    // 3. Valid chunk 1 followed by truncated chunk 2
    const goodInner = JSON.stringify([[[null, null, [['Prompt A']], [[['Answer A']]]]]]);
    const goodLine = JSON.stringify([['wrb.fr', 'hNvQHb', goodInner, null, null, null, 'generic']]);
    const partialRaw = `)]}'\n\n${goodLine.length}\n${goodLine}\n100\n[["wrb.fr","hNvQHb","[[truncated`;
    const partialParsed = parseGeminiBatchEnvelope(partialRaw);
    expect(partialParsed.messages).toHaveLength(2);
    expect(partialParsed.truncated).toBe(true);

    // 4. Truncated RPC falls back to DOM cleanly when zero messages are parsed
    const dom = new JSDOM(
      `<html><head><script>var data = {"SNlM0e":"AJ_secret_999"};</script></head><body>
        <div class="greeting">Hi</div>
        <conversation-turn data-test-id="t1"><div class="query-content"><p>DOM fallback turn</p></div></conversation-turn>
      </body></html>`,
      { url: 'https://gemini.google.com/app/conv-malformed' }
    );
    const res = await extractGeminiConversation(dom.window.document, {
      experimentalGeminiRpc: true,
      fetchImpl: vi.fn(async () => ({ ok: true, status: 200, text: async () => truncatedRaw }))
    });
    expect(res.method).toBe('DOM');
    expect(res.conversation.messages[0].content[0].text).toBe('DOM fallback turn');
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

  it('extracts both user-query and model-response inside a single conversation-turn custom element', async () => {
    const dom = new JSDOM(
      `<html><head><title>Combined Turn</title></head><body>
        <div class="greeting">Welcome</div>
        <infinite-scroller>
          <conversation-turn data-test-id="pair-1">
            <user-query><div class="query-content">Ask something</div></user-query>
            <model-response><message-content><p>Respond clearly</p></message-content></model-response>
          </conversation-turn>
        </infinite-scroller>
      </body></html>`,
      { url: 'https://gemini.google.com/app/combined-turn' }
    );

    const res = await extractGeminiConversation(dom.window.document, { scrollDelayMs: 0 });
    expect(res.completeness).toBe('COMPLETE');
    expect(res.conversation.messages).toHaveLength(2);
    expect(res.conversation.messages[0].role).toBe('user');
    expect(res.conversation.messages[0].content[0].text).toBe('Ask something');
    expect(res.conversation.messages[1].role).toBe('assistant');
    expect(res.conversation.messages[1].content[0].text).toBe('Respond clearly');
  });

  it('clicks load-more in infinite-scroller, waits for earlier turns, and requires proof for COMPLETE', async () => {
    const dom = new JSDOM(
      `<html><head><title>Infinite Scroller</title></head><body>
        <infinite-scroller id="gemini-scroller">
          <button class="load-more-button" aria-label="Load earlier messages">Load earlier</button>
          <conversation-turn data-test-id="t2"><user-query><div class="query-content">Later question</div></user-query></conversation-turn>
          <conversation-turn data-test-id="t3"><model-response><message-content><p>Later answer</p></message-content></model-response></conversation-turn>
        </infinite-scroller>
      </body></html>`,
      { url: 'https://gemini.google.com/app/inf-1' }
    );
    const doc = dom.window.document;
    const scroller = doc.getElementById('gemini-scroller');
    Object.defineProperty(scroller, 'scrollHeight', { value: 1500, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 500, configurable: true });
    Object.defineProperty(scroller, 'scrollTop', { value: 400, writable: true, configurable: true });

    const loadMoreBtn = doc.querySelector('.load-more-button');
    loadMoreBtn.addEventListener('click', () => {
      loadMoreBtn.remove();
      const greeting = doc.createElement('div');
      greeting.className = 'greeting';
      greeting.textContent = 'Start';
      const t1 = doc.createElement('conversation-turn');
      t1.setAttribute('data-test-id', 't1');
      t1.innerHTML = '<user-query><div class="query-content">Earliest question</div></user-query>';
      scroller.prepend(t1);
      scroller.prepend(greeting);
      scroller.scrollTop = 0;
    });

    const res = await extractGeminiConversation(doc, { scrollDelayMs: 20 });
    expect(res.completeness).toBe('COMPLETE');
    expect(res.conversation.messages.map(m => m.id)).toEqual(['t1', 't2', 't3']);

    // Without beginning marker on an infinite-scroller that never settles, completeness is PARTIAL
    const noProofDom = new JSDOM(
      `<html><body>
        <infinite-scroller id="inf-noproof">
          <div data-testid="spinner" aria-busy="true">Loading...</div>
          <conversation-turn data-test-id="t2"><user-query><div class="query-content">Visible turn</div></user-query></conversation-turn>
        </infinite-scroller>
      </body></html>`,
      { url: 'https://gemini.google.com/app/inf-noproof' }
    );
    const noProofScroller = noProofDom.window.document.getElementById('inf-noproof');
    Object.defineProperty(noProofScroller, 'scrollHeight', { value: 1200, configurable: true });
    Object.defineProperty(noProofScroller, 'clientHeight', { value: 500, configurable: true });

    const partialRes = await extractGeminiConversation(noProofDom.window.document, {
      scrollDelayMs: 10,
      maxScrollAttempts: 3
    });
    expect(partialRes.completeness).toBe('PARTIAL');
  });

  it('covers GeminiCaptureStrategy fallback selectors, beginning proofs, quiet-top, disconnected scrollUp, and waitForNewMessages', async () => {
    const strategy = new GeminiCaptureStrategy();

    // Fallback when turns lack data-turn-id attributes
    const fallbackDom = new JSDOM(
      `<html><body>
        <user-query><p>First user</p></user-query>
        <user-query><p>Second user</p></user-query>
        <model-response><message-content><p>First reply</p></message-content></model-response>
      </body></html>`,
      { url: 'https://gemini.google.com/app/fallback-test' }
    );
    const fbMsgs = strategy.captureCurrentVisibleMessages(fallbackDom.window.document);
    expect(fbMsgs.map(m => m.id)).toEqual([
      'turn-fallback-1',
      'turn-fallback-2',
      'turn-fallback-3'
    ]);

    // hasProvenBeginningMarker via knownFirstMessageId
    expect(strategy.hasProvenBeginningMarker(fallbackDom.window.document, fbMsgs, 'turn-fallback-1')).toBe(true);
    expect(strategy.hasProvenBeginningMarker(fallbackDom.window.document, fbMsgs, 'missing-id')).toBe(false);

    // hasLoadMoreControl catches malformed querySelector errors
    const badDoc = { querySelector: () => { throw new Error('bad selector'); } };
    expect(strategy.hasLoadMoreControl(badDoc)).toBe(false);

    // isAtBeginning requires quietTopMs on scrollable infinite-scroller without beginning marker
    const scrollerDom = new JSDOM(
      `<html><body><infinite-scroller id="s"><conversation-turn data-test-id="x"><user-query><p>Hi</p></user-query></conversation-turn></infinite-scroller></body></html>`
    );
    const sDoc = scrollerDom.window.document;
    const sEl = sDoc.getElementById('s');
    Object.defineProperty(sEl, 'scrollHeight', { value: 1200, configurable: true });
    Object.defineProperty(sEl, 'clientHeight', { value: 500, configurable: true });
    Object.defineProperty(sEl, 'scrollTop', { value: 200, writable: true, configurable: true });
    expect(strategy.isAtBeginning(sDoc, [], {})).toBe(false);

    sEl.scrollTop = 0;
    expect(strategy.isAtBeginning(sDoc, [], {})).toBe(false);
    expect(strategy.isAtBeginning(sDoc, [], { quietTopElapsedMs: 1000, quietTopMs: 60000 })).toBe(false);
    expect(strategy.isAtBeginning(sDoc, [], { quietTopElapsedMs: 60000, quietTopMs: 60000 })).toBe(true);

    // Simple non-scrollable doc without markers is at beginning
    const flatDom = new JSDOM(`<html><body><main><p>Empty</p></main></body></html>`);
    expect(strategy.isAtBeginning(flatDom.window.document, [], {})).toBe(true);

    // scrollUp re-resolves when container is disconnected
    const detached = sDoc.createElement('div');
    await strategy.scrollUp(detached, sDoc);

    // waitForNewMessages resolves cleanly
    const progressed = await strategy.waitForNewMessages(sDoc, 'x..x', 20, { container: sEl });
    expect(typeof progressed).toBe('boolean');
  });
});
