import { describe, it, expect, vi, afterEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { attachMarkdownFiles, DEFAULT_CHIP_VERIFY_TIMEOUT_MS, resetAttachedFilesSession } from '@/shared/file-attach.js';
import { CLAUDE_ATTACHMENT_CONFIG } from '@/adapters/claude/selectors.js';
import { GEMINI_CONFIG } from '@/adapters/gemini/config.js';

describe('Destination File Attach Flow', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const parts = [{ filename: 'phero-chat-2026-10-01.md', content: '# Chat\n\n## 1. User\nHello' }];

  it('1. attaches via input[type=file] (including attach button reveal) and verifies attachment chip', async () => {
    const dom = new JSDOM(`
      <html><body>
        <button aria-label="Attach files">Attach</button>
        <div class="ProseMirror" contenteditable="true"></div>
      </body></html>
    `);
    const doc = dom.window.document;
    const btn = doc.querySelector('button');
    btn.addEventListener('click', () => {
      const input = doc.createElement('input');
      input.type = 'file';
      input.addEventListener('change', () => {
        const chip = doc.createElement('div');
        chip.setAttribute('data-testid', 'file-attachment');
        chip.textContent = input.files[0].name;
        doc.body.appendChild(chip);
      });
      doc.body.appendChild(input);
    });

    const res = await attachMarkdownFiles(doc, parts, CLAUDE_ATTACHMENT_CONFIG, {
      verifyTimeoutMs: 200,
      attachButtonWaitMs: 200
    });
    expect(res).toEqual({
      attached: true,
      method: 'input',
      filenames: ['phero-chat-2026-10-01.md']
    });
  });

  it('2. falls back to paste event with clipboardData when no file input exists', async () => {
    const dom = new JSDOM(`
      <html><body>
        <div class="ProseMirror" contenteditable="true"></div>
      </body></html>
    `);
    const doc = dom.window.document;
    const composer = doc.querySelector('.ProseMirror');
    composer.addEventListener('paste', e => {
      const file = e.clipboardData?.files?.[0];
      if (file) {
        const chip = doc.createElement('div');
        chip.className = 'file-attachment';
        chip.textContent = file.name;
        doc.body.appendChild(chip);
      }
    });

    const res = await attachMarkdownFiles(doc, parts, CLAUDE_ATTACHMENT_CONFIG, {
      verifyTimeoutMs: 200
    });
    expect(res).toEqual({
      attached: true,
      method: 'paste',
      filenames: ['phero-chat-2026-10-01.md']
    });
  });

  it('3. falls back to dragenter/dragover/drop when no file input exists and paste throws', async () => {
    const dom = new JSDOM(`
      <html><body>
        <fieldset>
          <div class="ProseMirror" contenteditable="true"></div>
        </fieldset>
      </body></html>
    `);
    const doc = dom.window.document;
    const composer = doc.querySelector('.ProseMirror');
    vi.spyOn(composer, 'dispatchEvent').mockImplementation(() => {
      throw new Error('paste blocked');
    });
    const events = [];
    const fieldset = doc.querySelector('fieldset');
    for (const type of ['dragenter', 'dragover', 'drop']) {
      fieldset.addEventListener(type, e => {
        events.push(type);
        if (type === 'drop' && e.dataTransfer?.files?.length) {
          const chip = doc.createElement('div');
          chip.setAttribute('data-testid', 'file-thumbnail');
          chip.textContent = e.dataTransfer.files[0].name;
          doc.body.appendChild(chip);
        }
      });
    }

    const res = await attachMarkdownFiles(doc, parts, {
      ...CLAUDE_ATTACHMENT_CONFIG,
      dropzoneSelectors: ['fieldset']
    }, {
      verifyTimeoutMs: 200
    });
    expect(events).toEqual(['dragenter', 'dragover', 'drop']);
    expect(res.attached).toBe(true);
    expect(res.method).toBe('drop');
  });

  it('4. falls back to triggering .md download and returning instruction banner when no UI target can dispatch', async () => {
    const dom = new JSDOM('<html><body><main><p>No attach target</p></main></body></html>');
    const doc = dom.window.document;
    const win = dom.window;
    win.URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    win.URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(win.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const res = await attachMarkdownFiles(doc, parts, {
      ...CLAUDE_ATTACHMENT_CONFIG,
      dropzoneSelectors: ['[data-missing="dropzone"]']
    }, {
      verifyTimeoutMs: 50
    });
    expect(res.attached).toBe(false);
    expect(res.method).toBe('download');
    expect(res.bannerText).toBe('Attach the downloaded file, then press send');
    expect(clickSpy).toHaveBeenCalledTimes(1);
    clickSpy.mockRestore();
  });

  it('attaches multi-part files together and verifies all chips appear', async () => {
    const dom = new JSDOM('<html><body><input type="file" multiple /><div class="ProseMirror" contenteditable="true"></div></body></html>');
    const doc = dom.window.document;
    const input = doc.querySelector('input');
    input.addEventListener('change', () => {
      for (const f of Array.from(input.files)) {
        const chip = doc.createElement('div');
        chip.setAttribute('data-testid', 'file-attachment');
        chip.textContent = f.name;
        doc.body.appendChild(chip);
      }
    });

    const multi = [
      { filename: 'part-01-of-02.md', content: '# P1' },
      { filename: 'part-02-of-02.md', content: '# P2' }
    ];
    const res = await attachMarkdownFiles(doc, multi, CLAUDE_ATTACHMENT_CONFIG, { verifyTimeoutMs: 200 });
    expect(res.attached).toBe(true);
    expect(res.filenames).toEqual(['part-01-of-02.md', 'part-02-of-02.md']);
  });

  it('waits up to 12s by default and detects a late attachment chip arriving at 3s without falling back', async () => {
    vi.useFakeTimers();
    try {
      expect(DEFAULT_CHIP_VERIFY_TIMEOUT_MS).toBe(12000);
      const dom = new JSDOM('<html><body><input type="file" /><div class="ProseMirror" contenteditable="true"></div></body></html>');
      const doc = dom.window.document;
      const input = doc.querySelector('input');
      const composer = doc.querySelector('.ProseMirror');
      const pasteSpy = vi.fn();
      composer.addEventListener('paste', pasteSpy);

      input.addEventListener('change', () => {
        setTimeout(() => {
          const chip = doc.createElement('div');
          chip.setAttribute('data-testid', 'file-attachment');
          chip.textContent = 'phero-chat-2026-10-01.md';
          doc.body.appendChild(chip);
        }, 3000);
      });

      const attachPromise = attachMarkdownFiles(doc, parts, CLAUDE_ATTACHMENT_CONFIG);
      await vi.advanceTimersByTimeAsync(3050);
      const res = await attachPromise;

      expect(res).toEqual({
        attached: true,
        method: 'input',
        filenames: ['phero-chat-2026-10-01.md']
      });
      expect(pasteSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('prevents double-attaching the same filename within a single page session', async () => {
    const dom = new JSDOM('<html><body><input type="file" /><div class="ProseMirror" contenteditable="true"></div></body></html>');
    const doc = dom.window.document;
    resetAttachedFilesSession(doc);
    const input = doc.querySelector('input');
    const changeSpy = vi.fn(() => {
      const chip = doc.createElement('div');
      chip.setAttribute('data-testid', 'file-attachment');
      chip.textContent = 'phero-chat-2026-10-01.md';
      doc.body.appendChild(chip);
    });
    input.addEventListener('change', changeSpy);

    const first = await attachMarkdownFiles(doc, parts, CLAUDE_ATTACHMENT_CONFIG, { verifyTimeoutMs: 200 });
    const second = await attachMarkdownFiles(doc, parts, CLAUDE_ATTACHMENT_CONFIG, { verifyTimeoutMs: 200 });

    expect(first.attached).toBe(true);
    expect(first.method).toBe('input');
    expect(second).toMatchObject({
      attached: true,
      alreadyAttached: true,
      skippedDuplicate: true,
      method: 'skipped'
    });
    expect(changeSpy).toHaveBeenCalledTimes(1);
  });

  it('bounds worst-case no-chip wait to 12s and returns unverified without re-dispatching or downloading', async () => {
    vi.useFakeTimers();
    try {
      const domWithInput = new JSDOM('<html><body><input type="file" /><div class="ProseMirror" contenteditable="true"></div></body></html>');
      const d1 = domWithInput.window.document;
      const pasteSpy1 = vi.fn();
      d1.querySelector('.ProseMirror').addEventListener('paste', pasteSpy1);
      d1.defaultView.URL.createObjectURL = vi.fn(() => 'blob:mock-1');
      const clickSpy1 = vi.spyOn(d1.defaultView.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      let settled1 = false;
      const p1 = attachMarkdownFiles(d1, parts, CLAUDE_ATTACHMENT_CONFIG).then(r => { settled1 = true; return r; });
      await vi.advanceTimersByTimeAsync(12050);
      expect(settled1).toBe(true);
      expect(await p1).toMatchObject({ attached: 'unverified', method: 'input' });
      expect(pasteSpy1).not.toHaveBeenCalled();
      expect(clickSpy1).not.toHaveBeenCalled();
      clickSpy1.mockRestore();

      const domNoInput = new JSDOM('<html><body><div class="ProseMirror" contenteditable="true"></div></body></html>');
      const d2 = domNoInput.window.document;
      d2.defaultView.URL.createObjectURL = vi.fn(() => 'blob:mock-2');
      const clickSpy2 = vi.spyOn(d2.defaultView.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      let settled2 = false;
      const p2 = attachMarkdownFiles(d2, parts, CLAUDE_ATTACHMENT_CONFIG).then(r => { settled2 = true; return r; });
      await vi.advanceTimersByTimeAsync(12050);
      expect(settled2).toBe(true);
      expect(await p2).toMatchObject({ attached: 'unverified', method: 'paste' });
      expect(clickSpy2).not.toHaveBeenCalled();
      clickSpy2.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });

  it('v0.8.1: attaches once when input change renders truncated late chips at 3s (0 paste/drop calls)', async () => {
    vi.useFakeTimers();
    try {
      const dom = new JSDOM('<html><body><input type="file" multiple /><rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea></body></html>');
      const doc = dom.window.document;
      const input = doc.querySelector('input');
      const composer = doc.querySelector('.ql-editor');
      const pasteSpy = vi.fn();
      const dropSpy = vi.fn();
      composer.addEventListener('paste', pasteSpy);
      composer.addEventListener('drop', dropSpy);
      const multi = [
        { filename: 'phero-long-chat-part-01-of-02.md', content: '# P1' },
        { filename: 'phero-long-chat-part-02-of-02.md', content: '# P2' }
      ];
      input.addEventListener('change', () => {
        setTimeout(() => {
          for (const label of ['PHERO-LONG-C...', 'PHERO-LONG-C...']) {
            const outer = doc.createElement('uploader-file-preview');
            const inner = doc.createElement('div');
            inner.className = 'file-preview';
            inner.textContent = label;
            outer.appendChild(inner);
            doc.body.appendChild(outer);
          }
        }, 3000);
      });
      const cfg = {
        fileInputSelectors: GEMINI_CONFIG.selectors.fileInput,
        chipSelectors: GEMINI_CONFIG.selectors.chips,
        composerSelectors: GEMINI_CONFIG.selectors.composer,
        dropzoneSelectors: GEMINI_CONFIG.selectors.dropzones
      };
      let settled = false;
      const promise = attachMarkdownFiles(doc, multi, cfg).then(r => { settled = true; return r; });
      await vi.advanceTimersByTimeAsync(3100);
      expect(settled).toBe(true);
      const res = await promise;
      expect(res.attached).toBeTruthy();
      expect(res.attached).toBe(true);
      expect(res.method).toBe('input');
      expect(pasteSpy).not.toHaveBeenCalled();
      expect(dropSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('v0.8.1: returns unverified without paste/drop/download when host never renders chips after input dispatch', async () => {
    vi.useFakeTimers();
    try {
      const dom = new JSDOM('<html><body><input type="file" /><div class="ProseMirror" contenteditable="true"></div></body></html>');
      const doc = dom.window.document;
      const composer = doc.querySelector('.ProseMirror');
      const pasteSpy = vi.fn();
      const dropSpy = vi.fn();
      composer.addEventListener('paste', pasteSpy);
      composer.addEventListener('drop', dropSpy);
      dom.window.URL.createObjectURL = vi.fn(() => 'blob:mock-unverified');
      dom.window.URL.revokeObjectURL = vi.fn();
      const clickSpy = vi.spyOn(dom.window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      let settled = false;
      const promise = attachMarkdownFiles(doc, parts, CLAUDE_ATTACHMENT_CONFIG, { verifyTimeoutMs: 200 }).then(r => { settled = true; return r; });
      await vi.advanceTimersByTimeAsync(250);
      expect(settled).toBe(true);
      const res = await promise;

      expect(res).toMatchObject({ attached: 'unverified', method: 'input', filenames: ['phero-chat-2026-10-01.md'] });
      expect(pasteSpy).not.toHaveBeenCalled();
      expect(dropSpy).not.toHaveBeenCalled();
      expect(clickSpy).not.toHaveBeenCalled();
      clickSpy.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });

  it('v0.8.1: with no file input, dispatches paste once and only falls through to drop when paste throws or composer missing', async () => {
    const domNoDrop = new JSDOM('<html><body><div class="ProseMirror" contenteditable="true"></div></body></html>');
    const d1 = domNoDrop.window.document;
    d1.defaultView.URL.createObjectURL = vi.fn(() => 'blob:mock-nodrop');
    d1.defaultView.URL.revokeObjectURL = vi.fn();
    vi.spyOn(d1.defaultView.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const composer1 = d1.querySelector('.ProseMirror');
    const pasteSpy1 = vi.fn();
    const dropSpy1 = vi.fn();
    composer1.addEventListener('paste', pasteSpy1);
    composer1.addEventListener('drop', dropSpy1);
    const r1 = await attachMarkdownFiles(d1, parts, CLAUDE_ATTACHMENT_CONFIG, { verifyTimeoutMs: 50 });
    expect(r1).toMatchObject({ attached: 'unverified', method: 'paste' });
    expect(pasteSpy1).toHaveBeenCalledTimes(1);
    expect(dropSpy1).not.toHaveBeenCalled();

    const domThrow = new JSDOM('<html><body><div class="drop-area"><div class="ProseMirror" contenteditable="true"></div></div></body></html>');
    const d2 = domThrow.window.document;
    const composer2 = d2.querySelector('.ProseMirror');
    vi.spyOn(composer2, 'dispatchEvent').mockImplementation(() => { throw new Error('paste blocked'); });
    const dropZone = d2.querySelector('.drop-area');
    dropZone.addEventListener('drop', () => {
      const chip = d2.createElement('div');
      chip.setAttribute('data-testid', 'file-attachment');
      chip.textContent = parts[0].filename;
      d2.body.appendChild(chip);
    });
    const r2 = await attachMarkdownFiles(d2, parts, {
      ...CLAUDE_ATTACHMENT_CONFIG,
      dropzoneSelectors: ['.drop-area']
    }, { verifyTimeoutMs: 50 });
    expect(r2).toMatchObject({ attached: true, method: 'drop' });
  });

  it('v0.8.1: skips second invocation at dispatch time even when first call never saw chips', async () => {
    const dom = new JSDOM('<html><body><input type="file" /><div class="ProseMirror" contenteditable="true"></div></body></html>');
    const doc = dom.window.document;
    doc.defaultView.URL.createObjectURL = vi.fn(() => 'blob:mock-skip');
    doc.defaultView.URL.revokeObjectURL = vi.fn();
    vi.spyOn(doc.defaultView.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const input = doc.querySelector('input');
    const changeSpy = vi.fn();
    input.addEventListener('change', changeSpy);

    const first = await attachMarkdownFiles(doc, parts, CLAUDE_ATTACHMENT_CONFIG, { verifyTimeoutMs: 40, handoffId: 'h-dup-1' });
    const second = await attachMarkdownFiles(doc, parts, CLAUDE_ATTACHMENT_CONFIG, { verifyTimeoutMs: 40, handoffId: 'h-dup-1' });

    expect(first.attached).toBe('unverified');
    expect(second).toMatchObject({ attached: true, skippedDuplicate: true, method: 'skipped' });
    expect(changeSpy).toHaveBeenCalledTimes(1);
  });

  it('v0.8.1: resets session dedupe on new handoffId or when previously confirmed chips are removed', async () => {
    const dom = new JSDOM('<html><body><input type="file" /><div class="ProseMirror" contenteditable="true"></div></body></html>');
    const doc = dom.window.document;
    const input = doc.querySelector('input');
    const changeSpy = vi.fn(() => {
      const chip = doc.createElement('div');
      chip.setAttribute('data-testid', 'file-attachment');
      chip.textContent = parts[0].filename;
      doc.body.appendChild(chip);
    });
    input.addEventListener('change', changeSpy);

    await attachMarkdownFiles(doc, parts, CLAUDE_ATTACHMENT_CONFIG, { verifyTimeoutMs: 50, handoffId: 'h-1' });
    expect(changeSpy).toHaveBeenCalledTimes(1);

    // User removes chip
    doc.querySelector('[data-testid="file-attachment"]')?.remove();
    await attachMarkdownFiles(doc, parts, CLAUDE_ATTACHMENT_CONFIG, { verifyTimeoutMs: 50, handoffId: 'h-1' });
    expect(changeSpy).toHaveBeenCalledTimes(2);

    // New handoffId while chip is still present
    await attachMarkdownFiles(doc, parts, CLAUDE_ATTACHMENT_CONFIG, { verifyTimeoutMs: 50, handoffId: 'h-2' });
    expect(changeSpy).toHaveBeenCalledTimes(3);
  });

  it('v0.8.1: dedupes nested chip elements and matches part-NN-of-MM suffix case-insensitively', async () => {
    const dom = new JSDOM('<html><body><input type="file" multiple /></body></html>');
    const doc = dom.window.document;
    const input = doc.querySelector('input');
    const multi = [
      { filename: 'phero-long-thread-part-01-of-02.md', content: '# P1' },
      { filename: 'phero-long-thread-part-02-of-02.md', content: '# P2' }
    ];
    input.addEventListener('change', () => {
      // Single outer+inner nested chip matching BOTH selectors must count as 1, not 2;
      // only matching once part-01-of-02 and part-02-of-02 both appear.
      const outer = doc.createElement('file-attachment');
      const inner = doc.createElement('div');
      inner.setAttribute('data-test-id', 'attachment-inner');
      inner.textContent = 'PART-01-OF-02';
      outer.appendChild(inner);
      doc.body.appendChild(outer);
    });
    const cfg = {
      fileInputSelectors: GEMINI_CONFIG.selectors.fileInput,
      chipSelectors: GEMINI_CONFIG.selectors.chips,
      composerSelectors: [],
      dropzoneSelectors: []
    };
    const r = await attachMarkdownFiles(doc, multi, cfg, { verifyTimeoutMs: 80 });
    expect(r.attached).toBe('unverified');
  });

  it('v0.8.1: keeps innermost chips when a list container also matches chipSelectors (1-file and 2-file)', async () => {
    const dom = new JSDOM('<html><body><input type="file" multiple /><div data-testid="file-attachment-list"></div></body></html>');
    const doc = dom.window.document;
    const list = doc.querySelector('[data-testid="file-attachment-list"]');
    const input = doc.querySelector('input');
    input.addEventListener('change', () => {
      for (const f of Array.from(input.files)) {
        const chip = doc.createElement('div');
        chip.setAttribute('data-testid', 'file-attachment-chip');
        chip.textContent = f.name;
        list.appendChild(chip);
      }
    });
    const one = await attachMarkdownFiles(doc, [{ filename: 'single.md', content: '# S' }], CLAUDE_ATTACHMENT_CONFIG, { verifyTimeoutMs: 200 });
    expect(one).toMatchObject({ attached: true, method: 'input' });

    const multi = [
      { filename: 'part-01-of-02.md', content: '# P1' },
      { filename: 'part-02-of-02.md', content: '# P2' }
    ];
    const r = await attachMarkdownFiles(doc, multi, CLAUDE_ATTACHMENT_CONFIG, { verifyTimeoutMs: 200 });
    expect(r).toMatchObject({ attached: true, method: 'input' });
  });
});
