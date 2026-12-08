import { describe, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import {
  isReverseScrollContainer,
  findActiveScrollContainer,
  getScrollMetrics,
  executeScrollUp,
  getVisibleTurnRange
} from '@/core/capture/scroll-helper.js';

describe('Scroll Helper - Normal and column-reverse containers', () => {
  it('detects column-reverse container and reports negative minScrollTop', () => {
    const dom = new JSDOM(`
      <div id="rev" style="display: flex; flex-direction: column-reverse; overflow-y: auto; height: 500px;">
        <div data-turn-id="t1">Msg 1</div>
      </div>
    `);
    const rev = dom.window.document.getElementById('rev');
    Object.defineProperty(rev, 'scrollHeight', { value: 2500, writable: true });
    Object.defineProperty(rev, 'clientHeight', { value: 500, writable: true });
    Object.defineProperty(rev, 'scrollTop', { value: 0, writable: true });

    expect(isReverseScrollContainer(rev)).toBe(true);
    const metricsAtBottom = getScrollMetrics(rev, dom.window.document);
    expect(metricsAtBottom.isReverse).toBe(true);
    expect(metricsAtBottom.minScrollTop).toBe(-2000);
    expect(metricsAtBottom.isAtTop).toBe(false);

    rev.scrollTop = -2000;
    const metricsAtTop = getScrollMetrics(rev, dom.window.document);
    expect(metricsAtTop.isAtTop).toBe(true);
  });

  it('prefers firstTurn.scrollIntoView and steps negative scrollTop on column-reverse', async () => {
    const dom = new JSDOM(`
      <div id="rev" style="display: flex; flex-direction: column-reverse; overflow-y: auto; height: 500px;">
        <div data-turn-id="t10">Msg 10</div>
      </div>
    `);
    const rev = dom.window.document.getElementById('rev');
    const t10 = rev.querySelector('[data-turn-id="t10"]');
    t10.scrollIntoView = vi.fn();

    Object.defineProperty(rev, 'scrollHeight', { value: 2500, writable: true });
    Object.defineProperty(rev, 'clientHeight', { value: 500, writable: true });
    Object.defineProperty(rev, 'scrollTop', { value: 0, writable: true });

    const metrics = await executeScrollUp(dom.window.document, rev);
    expect(t10.scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
    expect(rev.scrollTop).toBe(-400);
    expect(metrics.isAtTop).toBe(false);
  });

  it('finds scroll container from turn ancestors and reads data-turn-id range', () => {
    const dom = new JSDOM(`
      <div id="outer">
        <div id="scroller" style="overflow-y: auto; height: 400px;">
          <section data-turn-id="a1">Hi</section>
          <section data-turn-id="a2">There</section>
        </div>
      </div>
    `);
    const scroller = dom.window.document.getElementById('scroller');
    Object.defineProperty(scroller, 'scrollHeight', { value: 1200 });
    Object.defineProperty(scroller, 'clientHeight', { value: 400 });

    const turns = Array.from(dom.window.document.querySelectorAll('[data-turn-id]'));
    expect(findActiveScrollContainer(dom.window.document, turns)).toBe(scroller);

    const range = getVisibleTurnRange(dom.window.document);
    expect(range.earliestTurnId).toBe('a1');
    expect(range.latestTurnId).toBe('a2');
  });
});
