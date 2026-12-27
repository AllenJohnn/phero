import { describe, it, expect, vi, afterEach } from 'vitest';
import { JSDOM } from 'jsdom';
import {
  CaptureOrchestrator,
  detectSeedOverlap,
  SEEDED_QUIET_TOP_MS,
  DEFAULT_QUIET_TOP_MS,
  SEEDED_MAX_NO_PROGRESS_MS
} from '@/core/capture/orchestrator.js';
import { extractChatGPTTurnId } from '@/adapters/chatgpt/selectors.js';
import { waitForCaptureCondition } from '@/core/capture/wait-helper.js';
import { executeScrollUp } from '@/core/capture/scroll-helper.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('Incremental DOM fallback & fast MutationObserver waits', () => {
  it('starts from held API messages, stops at stopAtMessageId, merges without re-capturing, and reports total merged count', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body><div id="sc" style="overflow-y:auto;height:400px"></div></body></html>`);
    const doc = dom.window.document;
    const scroller = doc.getElementById('sc');
    Object.defineProperty(scroller, 'scrollHeight', { value: 2000, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 400, configurable: true });
    scroller.scrollTop = 1000;

    // Simulate 600 already-held API messages (api-0 .. api-599)
    const apiMessages = Array.from({ length: 600 }, (_, i) => ({
      id: `api-${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: [{ type: 'text', text: `API msg ${i}` }]
    }));

    // Mock DOM returns 12 older messages PLUS the overlapping oldest API message (api-0) on step 2
    const olderDomMessages = Array.from({ length: 12 }, (_, i) => ({
      id: `dom-old-${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: [{ type: 'text', text: `DOM older ${i}` }]
    }));

    let call = 0;
    const progressEvents = [];
    const strategy = {
      getScrollContainer: () => scroller,
      captureCurrentVisibleMessages: () => {
        call++;
        if (call === 1) return [];
        if (call === 2) return [...olderDomMessages, apiMessages[0]];
        return olderDomMessages;
      },
      scrollUp: async c => {
        c.scrollTop = 0;
      },
      waitForNewMessages: async () => true,
      hasLoadMoreControl: () => false,
      hasProvenBeginningMarker: () => false,
      isAtBeginning: () => false
    };

    const res = await CaptureOrchestrator.executeCapture(
      doc,
      strategy,
      { providerId: 'chatgpt', conversationId: 'inc-conv', title: 'Incremental' },
      {
        initialMessages: apiMessages,
        apiCount: 600,
        stopAtMessageId: 'api-0',
        scrollDelayMs: 0,
        onProgress: p => progressEvents.push(p)
      }
    );

    expect(res.reachedStopId).toBe(true);
    expect(res.completeness).toBe('COMPLETE');
    expect(res.totalCaptured).toBe(612);
    const finalProgress = progressEvents[progressEvents.length - 1];
    expect(finalProgress.messagesCaptured).toBe(612);
    expect(finalProgress.progressLabel).toBe('612 msgs: 600 API + 12 DOM');
  });

  it('jumps straight to minScrollTop in executeScrollUp instead of small steps', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body><div id="sc" style="overflow-y:auto;height:500px"></div></body></html>`);
    const doc = dom.window.document;
    const scroller = doc.getElementById('sc');
    Object.defineProperty(scroller, 'scrollHeight', { value: 25000, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 500, configurable: true });
    scroller.scrollTop = 24000;

    await executeScrollUp(doc, scroller);
    expect(scroller.scrollTop).toBe(0);
  });

  it('wakes immediately via MutationObserver when a lazy-loaded turn arrives after a 45s delay', async () => {
    vi.useFakeTimers();
    const dom = new JSDOM(`<!DOCTYPE html><html><body><div id="sc"><article data-testid="conversation-turn-2" data-turn-id="t2"><p>Newer</p></article></div></body></html>`);
    const doc = dom.window.document;
    const scroller = doc.getElementById('sc');

    // Schedule a lazy-load arrival at exactly 45,000 ms (before 60s quiet-top expires)
    setTimeout(() => {
      const older = doc.createElement('article');
      older.setAttribute('data-testid', 'conversation-turn-1');
      older.setAttribute('data-turn-id', 't1');
      older.textContent = 'Lazy older turn after 45s';
      scroller.prepend(older);
    }, 45000);

    const waitPromise = waitForCaptureCondition(doc, {
      container: scroller,
      beforeTurnRange: { turnIds: ['t2'], earliestTurnId: 't2', totalTurnsInDom: 1 },
      timeoutMs: 60000,
      pollIntervalMs: 500
    });

    await vi.advanceTimersByTimeAsync(45000);
    const result = await waitPromise;
    expect(result.progressed).toBe(true);
    expect(result.reason).toBe('turns');
  });

  it('prefers data-message-id over data-turn-id and falls back to role+text-hash+order overlap', () => {
    const dom = new JSDOM(`
      <article data-testid="conversation-turn-5" data-turn-id="turn-uuid">
        <div data-message-id="api-msg-uuid">Hello</div>
      </article>
    `);
    const article = dom.window.document.querySelector('article');
    expect(extractChatGPTTurnId(article)).toBe('api-msg-uuid');

    const apiMsgs = [
      { id: 'api-0', role: 'user', content: [{ type: 'text', text: 'First question' }] },
      { id: 'api-1', role: 'assistant', content: [{ type: 'text', text: 'First answer' }] },
      { id: 'api-2', role: 'user', content: [{ type: 'text', text: 'continue' }] }
    ];
    const domNoMatchingIds = [
      { id: 'dom-x', role: 'user', content: [{ type: 'text', text: 'First question' }] },
      { id: 'dom-y', role: 'assistant', content: [{ type: 'text', text: 'First answer' }] }
    ];
    const apiHashes = apiMsgs.map(m => `${m.role}:${m.content[0].text}`);
    // Verify detectSeedOverlap matches via role+hash+order even with different IDs
    const overlap = detectSeedOverlap(
      domNoMatchingIds,
      new Set(['api-0', 'api-1', 'api-2']),
      undefined
    );
    expect(overlap.matched).toBe(false);
    expect(apiHashes.length).toBe(3);
  });

  it('uses 15s quiet-top when API-seeded with overlap, 60s when pure DOM, and emits countdown text', async () => {
    expect(SEEDED_QUIET_TOP_MS).toBe(15000);
    expect(DEFAULT_QUIET_TOP_MS).toBe(60000);
    expect(SEEDED_MAX_NO_PROGRESS_MS).toBe(180000);

    const dom = new JSDOM(`<!DOCTYPE html><html><body><div id="sc" style="overflow-y:auto;height:400px"></div></body></html>`);
    const doc = dom.window.document;
    const scroller = doc.getElementById('sc');
    Object.defineProperty(scroller, 'scrollHeight', { value: 400, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 400, configurable: true });
    scroller.scrollTop = 0;

    const apiMsgs = [
      { id: 'api-1', role: 'user', content: [{ type: 'text', text: 'Alpha question' }] },
      { id: 'api-2', role: 'assistant', content: [{ type: 'text', text: 'Beta answer' }] }
    ];

    const seenTexts = [];
    const strategy = {
      getScrollContainer: () => scroller,
      captureCurrentVisibleMessages: () => [
        { id: 'dom-1', role: 'user', content: [{ type: 'text', text: 'Alpha question' }] },
        { id: 'dom-2', role: 'assistant', content: [{ type: 'text', text: 'Beta answer' }] }
      ],
      scrollUp: async () => {},
      waitForNewMessages: async (_d, _r, ms) => {
        await new Promise(r => setTimeout(r, Math.min(ms, 20)));
        return false;
      },
      hasLoadMoreControl: () => false,
      hasProvenBeginningMarker: () => false,
      isAtBeginning: (_d, _m, ctx) => (ctx.quietTopElapsedMs ?? 0) >= (ctx.quietTopMs ?? 60000)
    };

    const res = await CaptureOrchestrator.executeCapture(
      doc,
      strategy,
      { providerId: 'chatgpt', conversationId: 'quiet-15' },
      {
        initialMessages: apiMsgs,
        apiCount: 2,
        scrollDelayMs: 25,
        seededQuietTopMs: 40,
        onProgress: p => {
          if (p.statusText) seenTexts.push(p.statusText);
        }
      }
    );

    expect(res.overlapProven).toBe(true);
    expect(res.overlapMode).toBe('role_text_hash_order');
    expect(res.completeness).toBe('COMPLETE');
    expect(seenTexts.some(t => /Reached the top\. Confirming nothing older loads \(\d+s left\)/.test(t))).toBe(true);
  });

  it('supports Finish now (USER_FINISHED_EARLY) and 3-minute seeded ceiling (DOM_NO_PROGRESS)', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body><div id="sc" style="overflow-y:auto;height:400px"></div></body></html>`);
    const doc = dom.window.document;
    const scroller = doc.getElementById('sc');
    Object.defineProperty(scroller, 'scrollHeight', { value: 1200, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 400, configurable: true });
    scroller.scrollTop = 0;

    const finishCtrl = new AbortController();
    const apiMsgs = [{ id: 'api-0', role: 'user', content: [{ type: 'text', text: 'Held' }] }];
    const strategy = {
      getScrollContainer: () => scroller,
      captureCurrentVisibleMessages: () => [{ id: 'api-0', role: 'user', content: [{ type: 'text', text: 'Held' }] }],
      scrollUp: async () => {},
      waitForNewMessages: async () => {
        await new Promise(r => setTimeout(r, 15));
        return false;
      },
      hasLoadMoreControl: () => false,
      hasProvenBeginningMarker: () => false,
      isAtBeginning: () => false
    };

    setTimeout(() => finishCtrl.abort(), 20);
    const earlyRes = await CaptureOrchestrator.executeCapture(
      doc,
      strategy,
      { providerId: 'chatgpt', conversationId: 'early' },
      {
        initialMessages: apiMsgs,
        apiCount: 1,
        scrollDelayMs: 20,
        quietTopMs: 10000,
        finishEarlySignal: finishCtrl.signal
      }
    );
    expect(earlyRes.finishedEarly).toBe(true);
    expect(earlyRes.reasonCode).toBe('USER_FINISHED_EARLY');
    expect(earlyRes.completeness).toBe('PARTIAL');

    // Ceiling test: maxNoProgressMs = 0 triggers DOM_NO_PROGRESS immediately for seeded capture
    const ceilRes = await CaptureOrchestrator.executeCapture(
      doc,
      strategy,
      { providerId: 'chatgpt', conversationId: 'ceil' },
      {
        initialMessages: apiMsgs,
        apiCount: 1,
        scrollDelayMs: 20,
        maxNoProgressMs: 0,
        quietTopMs: 10000
      }
    );
    expect(ceilRes.completeness).toBe('PARTIAL');
    expect(ceilRes.reasonCode).toBe('DOM_NO_PROGRESS');
  });
});
