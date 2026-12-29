import { describe, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { attachMarkdownFiles, DEFAULT_CHIP_VERIFY_TIMEOUT_MS, resetAttachedFilesSession } from '@/shared/file-attach.js';
import { CLAUDE_ATTACHMENT_CONFIG } from '@/adapters/claude/selectors.js';

describe('Destination File Attach Flow', () => {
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

  it('3. falls back to dragenter/dragover/drop when input and paste fail', async () => {
    const dom = new JSDOM(`
      <html><body>
        <fieldset>
          <div class="ProseMirror" contenteditable="true"></div>
        </fieldset>
      </body></html>
    `);
    const doc = dom.window.document;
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

    const res = await attachMarkdownFiles(doc, parts, CLAUDE_ATTACHMENT_CONFIG, {
      verifyTimeoutMs: 200
    });
    expect(events).toEqual(['dragenter', 'dragover', 'drop']);
    expect(res.attached).toBe(true);
    expect(res.method).toBe('drop');
  });

  it('4. falls back to triggering .md download and returning instruction banner when all UI methods fail', async () => {
    const dom = new JSDOM('<html><body><div class="ProseMirror" contenteditable="true"></div></body></html>');
    const doc = dom.window.document;
    const win = dom.window;
    win.URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    win.URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(win.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const res = await attachMarkdownFiles(doc, parts, CLAUDE_ATTACHMENT_CONFIG, {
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

  it('waits up to 6s by default and detects a late attachment chip arriving at 3s without falling back', async () => {
    vi.useFakeTimers();
    try {
      expect(DEFAULT_CHIP_VERIFY_TIMEOUT_MS).toBe(6000);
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

  it('bounds worst-case no-chip latency to 9s (with input) and 7.5s (without input), half the old 18s ceiling', async () => {
    vi.useFakeTimers();
    try {
      const domWithInput = new JSDOM('<html><body><input type="file" /><div class="ProseMirror" contenteditable="true"></div></body></html>');
      const d1 = domWithInput.window.document;
      const origCreate = domWithInput.window.URL.createObjectURL;
      const origRevoke = domWithInput.window.URL.revokeObjectURL;
      domWithInput.window.URL.createObjectURL = vi.fn(() => 'blob:mock-1');
      domWithInput.window.URL.revokeObjectURL = vi.fn();
      const clickSpy1 = vi.spyOn(domWithInput.window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      let settled1 = false;
      const p1 = attachMarkdownFiles(d1, parts, CLAUDE_ATTACHMENT_CONFIG).then(r => { settled1 = true; return r; });
      await vi.advanceTimersByTimeAsync(9050);
      expect(settled1).toBe(true);
      const r1 = await p1;
      expect(r1).toMatchObject({ attached: false, method: 'download' });
      clickSpy1.mockRestore();
      domWithInput.window.URL.createObjectURL = origCreate;
      domWithInput.window.URL.revokeObjectURL = origRevoke;

      const domNoInput = new JSDOM('<html><body><div class="ProseMirror" contenteditable="true"></div></body></html>');
      const d2 = domNoInput.window.document;
      domNoInput.window.URL.createObjectURL = vi.fn(() => 'blob:mock-2');
      domNoInput.window.URL.revokeObjectURL = vi.fn();
      const clickSpy2 = vi.spyOn(domNoInput.window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      let settled2 = false;
      const p2 = attachMarkdownFiles(d2, parts, CLAUDE_ATTACHMENT_CONFIG).then(r => { settled2 = true; return r; });
      await vi.advanceTimersByTimeAsync(7550);
      expect(settled2).toBe(true);
      const r2 = await p2;
      expect(r2).toMatchObject({ attached: false, method: 'download' });
      clickSpy2.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });
});
