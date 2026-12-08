import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import {
  waitForCaptureCondition,
  computeStallTimeoutMs,
  hasLoadingIndicator
} from '@/core/capture/wait-helper.js';

describe('Capture Wait Helper', () => {
  it('grows timeout with consecutive stalls up to cap', () => {
    expect(computeStallTimeoutMs(1000, 0)).toBe(1000);
    expect(computeStallTimeoutMs(1000, 2)).toBe(3000);
    expect(computeStallTimeoutMs(1000, 20, 8)).toBe(8000);
    expect(computeStallTimeoutMs(0, 3)).toBe(0);
  });

  it('resolves immediately when new turn IDs are added via DOM mutation', async () => {
    const dom = new JSDOM('<html><body><div id="list"><div data-turn-id="t2">2</div></div></body></html>');
    const doc = dom.window.document;
    const beforeRange = { turnIds: ['t2'], earliestTurnId: 't2', totalTurnsInDom: 1 };

    setTimeout(() => {
      const older = doc.createElement('div');
      older.setAttribute('data-turn-id', 't1');
      older.textContent = '1';
      doc.getElementById('list').prepend(older);
    }, 20);

    const res = await waitForCaptureCondition(doc, {
      beforeTurnRange: beforeRange,
      timeoutMs: 1000
    });
    expect(res).toEqual({ progressed: true, reason: 'turns' });
  });

  it('resolves when container scrollHeight changes even without turn mutations', async () => {
    const dom = new JSDOM('<html><body><div id="c"></div></body></html>');
    const doc = dom.window.document;
    const c = doc.getElementById('c');
    let h = 1000;
    Object.defineProperty(c, 'scrollHeight', { get: () => h });
    Object.defineProperty(c, 'clientHeight', { value: 500 });
    Object.defineProperty(c, 'scrollTop', { value: 0 });

    setTimeout(() => { h = 1800; }, 25);

    const res = await waitForCaptureCondition(doc, {
      container: c,
      beforeScrollHeight: 1000,
      timeoutMs: 1000,
      pollIntervalMs: 15
    });
    expect(res).toEqual({ progressed: true, reason: 'scrollHeight' });
  });

  it('resolves when loading indicator disappears', async () => {
    const dom = new JSDOM('<html><body><svg class="animate-spin"></svg></body></html>');
    const doc = dom.window.document;
    expect(hasLoadingIndicator(doc)).toBe(true);

    setTimeout(() => {
      doc.querySelector('svg')?.remove();
    }, 20);

    const res = await waitForCaptureCondition(doc, {
      hadLoadingBefore: true,
      timeoutMs: 1000
    });
    expect(res).toEqual({ progressed: true, reason: 'loading_cleared' });
  });

  it('aborts cleanly when AbortSignal triggers', async () => {
    const dom = new JSDOM('<html><body></body></html>');
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 15);

    const res = await waitForCaptureCondition(dom.window.document, {
      timeoutMs: 5000,
      signal: controller.signal
    });
    expect(res).toEqual({ progressed: false, reason: 'aborted' });
  });
});
