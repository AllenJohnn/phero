import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { checkSelectorHealth } from '@/shared/selector-health.js';

describe('Selector Health Check', () => {
  it('reports PASS lines when ChatGPT composer, file input, turns, and scroller are present', () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>
      <main>
        <div id="scroller" style="overflow-y: auto;">
          <article data-testid="conversation-turn-0">Turn 0</article>
          <article data-testid="conversation-turn-1">Turn 1</article>
        </div>
        <form>
          <div id="prompt-textarea" contenteditable="true"></div>
          <input type="file" />
        </form>
      </main>
    </body></html>`);

    const scroller = dom.window.document.getElementById('scroller');
    Object.defineProperty(scroller, 'scrollHeight', { value: 1200, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 500, configurable: true });

    const health = checkSelectorHealth(dom.window.document, 'chatgpt');
    expect(health.allPass).toBe(true);
    expect(health.lines).toEqual([
      'PASS composer (1)',
      'PASS file input (1)',
      'PASS turn containers (2)',
      'PASS scroll container (1)'
    ]);
  });

  it('reports FAIL lines for selector lists matching zero elements', () => {
    const dom = new JSDOM('<!DOCTYPE html><html><body><div>Empty page</div></body></html>');
    const health = checkSelectorHealth(dom.window.document, 'claude');

    expect(health.allPass).toBe(false);
    expect(health.lines).toEqual([
      'FAIL composer (0 matches)',
      'FAIL file input (0 matches)',
      'FAIL turn containers (0 matches)',
      'FAIL scroll container (0 matches)'
    ]);
  });
});
