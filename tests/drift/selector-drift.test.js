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
});
