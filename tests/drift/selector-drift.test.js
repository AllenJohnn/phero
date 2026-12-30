import { describe, it, expect, vi } from 'vitest';
import { CHATGPT_CONFIG } from '../../src/adapters/chatgpt/config.js';
import { CLAUDE_CONFIG } from '../../src/adapters/claude/config.js';
import { GEMINI_CONFIG } from '../../src/adapters/gemini/config.js';
import { checkSelectorHealth, formatMissingSelectorBanner } from '../../src/shared/selector-health.js';
import { attachMarkdownFiles, resetAttachedFilesSession } from '../../src/shared/file-attach.js';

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

  it('drift fallback ladder still delivers via input, paste, drop, or download when selectors shift', async () => {
    const parts = [{ filename: 'drift.md', content: '# Drift Test\n\n## 1. User\nHello' }];

    // 1. Renamed composer & new file input still works via input
    const inputDoc = makeDoc('<form><textarea aria-label="Ask anything"></textarea><input type="file" data-new="1"/></form>');
    const inputEl = inputDoc.querySelector('input[type="file"]');
    inputEl.addEventListener('change', () => {
      const chip = inputDoc.createElement('div');
      chip.className = 'file-attachment-chip';
      chip.textContent = 'drift.md';
      inputDoc.body.appendChild(chip);
    });
    const rInput = await attachMarkdownFiles(inputDoc, parts, {
      composerSelectors: ['textarea[aria-label="Ask anything"]'],
      fileInputSelectors: ['input[type="file"]'],
      chipSelectors: ['.file-attachment-chip']
    }, { verifyTimeoutMs: 200 });
    expect(rInput).toMatchObject({ attached: true, method: 'input' });
    resetAttachedFilesSession(inputDoc);

    // 2. Missing file input falls back to paste
    const pasteDoc = makeDoc('<form><div contenteditable="true" data-renamed="composer"></div></form>');
    const composer = pasteDoc.querySelector('[contenteditable="true"]');
    composer.addEventListener('paste', () => {
      const chip = pasteDoc.createElement('div');
      chip.className = 'file-attachment-chip';
      chip.textContent = 'drift.md';
      pasteDoc.body.appendChild(chip);
    });
    const rPaste = await attachMarkdownFiles(pasteDoc, parts, {
      composerSelectors: ['[contenteditable="true"]'],
      fileInputSelectors: ['input[type="file"]'],
      chipSelectors: ['.file-attachment-chip']
    }, { verifyTimeoutMs: 200 });
    expect(rPaste).toMatchObject({ attached: true, method: 'paste' });
    resetAttachedFilesSession(pasteDoc);

    // 3. Missing file input & paste throws falls back to drop
    const dropDoc = makeDoc('<div class="drop-area"><div contenteditable="true"></div></div>');
    const dropComposer = dropDoc.querySelector('[contenteditable="true"]');
    vi.spyOn(dropComposer, 'dispatchEvent').mockImplementation(() => { throw new Error('paste blocked'); });
    const dropZone = dropDoc.querySelector('.drop-area');
    dropZone.addEventListener('drop', () => {
      const chip = dropDoc.createElement('div');
      chip.className = 'file-attachment-chip';
      chip.textContent = 'drift.md';
      dropDoc.body.appendChild(chip);
    });
    const rDrop = await attachMarkdownFiles(dropDoc, parts, {
      composerSelectors: ['[contenteditable="true"]'],
      fileInputSelectors: ['input[type="file"]'],
      dropzoneSelectors: ['.drop-area'],
      chipSelectors: ['.file-attachment-chip']
    }, { verifyTimeoutMs: 200 });
    expect(rDrop).toMatchObject({ attached: true, method: 'drop' });
    resetAttachedFilesSession(dropDoc);

    // 4. Completely missing turn container / composer / file input falls back to download
    const dlDoc = makeDoc('<main><p>Unknown layout</p></main>');
    const origCreateObjectURL = globalThis.URL.createObjectURL;
    const origRevokeObjectURL = globalThis.URL.revokeObjectURL;
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:mock-drift');
    globalThis.URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(globalThis.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const rDl = await attachMarkdownFiles(dlDoc, parts, {
      composerSelectors: ['[data-missing="composer"]'],
      fileInputSelectors: ['input[type="file"]'],
      dropzoneSelectors: ['[data-missing="drop"]'],
      chipSelectors: ['.file-attachment-chip']
    }, { verifyTimeoutMs: 100 });
    expect(rDl).toMatchObject({ attached: false, method: 'download' });
    expect(clickSpy).toHaveBeenCalledTimes(1);
    clickSpy.mockRestore();
    globalThis.URL.createObjectURL = origCreateObjectURL;
    globalThis.URL.revokeObjectURL = origRevokeObjectURL;
  });
});
