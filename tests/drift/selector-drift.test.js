import { describe, it, expect } from 'vitest';
import { CHATGPT_CONFIG } from '../../src/adapters/chatgpt/config.js';
import { CLAUDE_CONFIG } from '../../src/adapters/claude/config.js';
import { GEMINI_CONFIG } from '../../src/adapters/gemini/config.js';
import { checkSelectorHealth, formatMissingSelectorBanner } from '../../src/core/drift/selector-health.js';

function makeDoc(html) {
  const parser = new DOMParser();
  return parser.parseFromString(`<!DOCTYPE html><html><body>${html}</body></html>`, 'text/html');
}

describe('Selector drift resilience suite', () => {
  it('survives ChatGPT drift: renamed classes, extra wrapper divs, moved file input, textarea replacement', () => {
    const doc = makeDoc(`
      <div class="wrapper-a"><div class="wrapper-b">
        <article data-turn-id="t-1"><div data-author-role="user">Hello</div></article>
      </div></div>
      <div class="moved-upload"><input type="file" /></div>
      <form><textarea placeholder="Message anything"></textarea></form>
      <button aria-label="Add files to prompt" type="button">+</button>
    `);
    const health = checkSelectorHealth(doc, CHATGPT_CONFIG);
    expect(health.selectors.composer.matched).toBe(true);
    expect(health.selectors.fileInput.matched).toBe(true);
    expect(health.selectors.attachButton.matched).toBe(true);
    expect(health.selectors.turnContainers.matched).toBe(true);
    expect(health.missing).toEqual([]);
  });

  it('survives Claude drift: changed data-testid and wrapped contenteditable', () => {
    const doc = makeDoc(`
      <div><div><div class="font-claude-message"><p>Reply</p></div></div></div>
      <div><input type="file" accept=".md" /></div>
      <div class="outer"><textarea placeholder="Reply to Claude"></textarea></div>
      <button aria-label="Upload document" type="button">Upload</button>
    `);
    const health = checkSelectorHealth(doc, CLAUDE_CONFIG);
    expect(health.selectors.composer.matched).toBe(true);
    expect(health.selectors.fileInput.matched).toBe(true);
    expect(health.selectors.attachButton.matched).toBe(true);
    expect(health.selectors.turnContainers.matched).toBe(true);
    expect(health.missing).toEqual([]);
  });

  it('survives Gemini drift: renamed classes and fallback textarea', () => {
    const doc = makeDoc(`
      <section><div data-test-id="conversation-turn"><div data-test-id="model-response">Hi</div></div></section>
      <input type="file" />
      <textarea aria-label="Enter a prompt here"></textarea>
      <button aria-label="Attach file" type="button">+</button>
    `);
    const health = checkSelectorHealth(doc, GEMINI_CONFIG);
    expect(health.selectors.composer.matched).toBe(true);
    expect(health.selectors.fileInput.matched).toBe(true);
    expect(health.selectors.attachButton.matched).toBe(true);
    expect(health.selectors.turnContainers.matched).toBe(true);
    expect(health.missing).toEqual([]);
  });

  it('reports SELECTOR_MISSING:<name> and clear fallback banner when attach/composer disappear', () => {
    const doc = makeDoc('<main><p>Empty drifted page</p></main>');
    const health = checkSelectorHealth(doc, CLAUDE_CONFIG);
    expect(health.reasonCodes).toContain('SELECTOR_MISSING:composer');
    expect(health.reasonCodes).toContain('SELECTOR_MISSING:fileInput');
    expect(health.reasonCodes).toContain('SELECTOR_MISSING:attachButton');
    expect(formatMissingSelectorBanner('Claude', health.missing)).toBe(
      "Couldn't find the attach button on Claude. Downloaded the file instead."
    );
    expect(formatMissingSelectorBanner('ChatGPT', ['composer'])).toBe(
      "Couldn't find the composer on ChatGPT. Downloaded the file instead."
    );
  });

  it('reports ok for realistic current ChatGPT DOM even without pre-mounted fileInput when attachButton matches', () => {
    const doc = makeDoc(`
      <main>
        <article data-testid="conversation-turn-1" data-turn-id="t-1">
          <div data-message-author-role="user">Hello</div>
        </article>
        <article data-testid="conversation-turn-2" data-turn-id="t-2">
          <div data-message-author-role="assistant"><div class="markdown"><p>Hi</p></div></div>
        </article>
      </main>
      <form>
        <div id="prompt-textarea" class="ProseMirror" contenteditable="true"></div>
        <button data-testid="composer-plus-btn" aria-label="Attach files" type="button">+</button>
      </form>
    `);
    const health = checkSelectorHealth(doc, CHATGPT_CONFIG, { settledMs: 6000 });
    expect(health.status).toBe('ok');
    expect(health.details.fileInput.optional).toBe(true);
  });

  it('reports degraded with fallback reason code when attributes are renamed, and broken only after 5s settle', () => {
    const renamed = makeDoc(`
      <main>
        <article><p>Fallback article turn</p></article>
      </main>
      <form>
        <div contenteditable="true"></div>
        <button aria-label="Upload" type="button">+</button>
      </form>
    `);
    const deg = checkSelectorHealth(renamed, CHATGPT_CONFIG, { settledMs: 6000 });
    expect(deg.status).toBe('degraded');
    expect(deg.reasonCodes).toContain('SELECTOR_FALLBACK:composer');
    expect(deg.reasonCodes).toContain('SELECTOR_FALLBACK:turnContainers');

    const empty = makeDoc('<main><p>Still loading</p></main>');
    expect(checkSelectorHealth(empty, CHATGPT_CONFIG, { settledMs: 1000 }).status).toBe('degraded');
    expect(checkSelectorHealth(empty, CHATGPT_CONFIG, { settledMs: 6000 }).status).toBe('broken');
  });
});
