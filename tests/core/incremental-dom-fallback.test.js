import { describe, it, expect, vi, afterEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { CaptureOrchestrator } from '@/core/capture/orchestrator.js';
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
});
