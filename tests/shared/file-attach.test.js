import { describe, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { attachMarkdownFiles } from '@/shared/file-attach.js';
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
});
