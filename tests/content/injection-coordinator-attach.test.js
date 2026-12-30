import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { InjectionCoordinator } from '@/content/injection-coordinator.js';
import { AdapterRegistry } from '@/adapters/registry.js';
import * as fileAttach from '@/shared/file-attach.js';

describe('InjectionCoordinator File Attachment Flow', () => {
  const shortPrompt = 'You are continuing a conversation.\n\nAttached file: part-01.md\nRead it completely before answering.\n\n=== INSTRUCTIONS ===\nContinue from where the conversation stopped; do not restart.';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('fetches chunked .md from background, attaches via file input, inserts short prompt, and clears handoff', async () => {
    const dom = new JSDOM(`
      <html><body>
        <input type="file" />
        <div class="ProseMirror" contenteditable="true"><p><br></p></div>
      </body></html>
    `, { url: 'https://claude.ai/new' });
    const doc = dom.window.document;
    const input = doc.querySelector('input[type="file"]');
    input.addEventListener('change', () => {
      const chip = doc.createElement('div');
      chip.setAttribute('data-testid', 'file-attachment');
      chip.textContent = input.files[0].name;
      doc.body.appendChild(chip);
    });

    chrome.runtime.sendMessage.mockImplementation(async msg => {
      if (msg.type === 'PHERO_GET_PENDING_HANDOFF') {
        return {
          handoff: {
            handoffId: 'h-file-1',
            destinationProvider: 'claude',
            deliveryMode: 'file',
            hasIdbMarkdown: true,
            partCount: 1,
            filenames: ['part-01.md'],
            shortPrompt
          }
        };
      }
      if (msg.type === 'PHERO_GET_HANDOFF_CHUNK') {
        return {
          success: true,
          chunkData: {
            handoffId: 'h-file-1',
            partIndex: 1,
            totalParts: 1,
            filename: 'part-01.md',
            chunk: '# Transcript\n\n## 1. User\nHello',
            partDone: true,
            done: true
          }
        };
      }
      if (msg.type === 'PHERO_CLEAR_HANDOFF') {
        return { success: true };
      }
      return {};
    });

    await InjectionCoordinator.checkAndPerformInjection('claude', doc, {
      attachOptions: { verifyTimeoutMs: 200 }
    });

    expect(doc.querySelector('[data-testid="file-attachment"]')?.textContent).toBe('part-01.md');
    expect(doc.querySelector('.ProseMirror')?.textContent).toContain('Read it completely before answering');
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'PHERO_CLEAR_HANDOFF',
      handoffId: 'h-file-1',
      destinationProvider: 'claude'
    }));
  });

  it('downloads .md, inserts short prompt, and displays instruction banner when all attach methods fail', async () => {
    const dom = new JSDOM(`
      <html><body>
        <rich-textarea><div class="ql-editor" contenteditable="true"><p><br></p></div></rich-textarea>
      </body></html>
    `, { url: 'https://gemini.google.com/app' });
    const doc = dom.window.document;
    dom.window.URL.createObjectURL = vi.fn(() => 'blob:mock-md');
    dom.window.URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(dom.window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    chrome.runtime.sendMessage.mockImplementation(async msg => {
      if (msg.type === 'PHERO_GET_PENDING_HANDOFF') {
        return {
          handoff: {
            handoffId: 'h-dl-1',
            destinationProvider: 'gemini',
            deliveryMode: 'file',
            hasIdbMarkdown: true,
            partCount: 1,
            filenames: ['chat.md'],
            shortPrompt
          }
        };
      }
      if (msg.type === 'PHERO_GET_HANDOFF_CHUNK') {
        return {
          success: true,
          chunkData: { partIndex: 1, totalParts: 1, filename: 'chat.md', chunk: '# Chat', partDone: true, done: true }
        };
      }
      return { success: true };
    });

    vi.spyOn(fileAttach, 'attachMarkdownFiles').mockImplementationOnce(async d => {
      fileAttach.triggerMarkdownDownloads(d, [{ filename: 'chat.md', content: '# Chat' }]);
      return {
        attached: false,
        method: 'download',
        filenames: ['chat.md'],
        bannerText: 'Attach the downloaded file, then press send'
      };
    });

    await InjectionCoordinator.checkAndPerformInjection('gemini', doc, {
      attachOptions: { verifyTimeoutMs: 50 }
    });

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(doc.querySelector('.ql-editor')?.textContent).toContain('Read it completely before answering');
    const bannerHost = doc.getElementById('phero-injection-banner-host');
    expect(bannerHost?.shadowRoot?.querySelector('.text')?.textContent).toBe('Attach the downloaded file, then press send');
    clickSpy.mockRestore();
  });

  it('replaces loading banner with warning banner and download/copy fallback when chunk fetch fails', async () => {
    const dom = new JSDOM(`
      <html><body>
        <div class="ProseMirror" contenteditable="true"><p><br></p></div>
      </body></html>
    `, { url: 'https://claude.ai/new' });
    const doc = dom.window.document;

    chrome.runtime.sendMessage.mockImplementation(async msg => {
      if (msg.type === 'PHERO_GET_PENDING_HANDOFF') {
        return {
          handoff: {
            handoffId: 'h-chunk-fail',
            destinationProvider: 'claude',
            deliveryMode: 'file',
            hasIdbMarkdown: true,
            partCount: 1,
            filenames: ['part-01.md'],
            shortPrompt
          }
        };
      }
      if (msg.type === 'PHERO_GET_HANDOFF_CHUNK') {
        return { success: false, error: 'Handoff markdown chunk not found or expired' };
      }
      return { success: true };
    });

    await InjectionCoordinator.checkAndPerformInjection('claude', doc);

    const bannerHost = doc.getElementById('phero-injection-banner-host');
    const bannerText = bannerHost?.shadowRoot?.textContent || '';
    expect(bannerText).not.toContain('Preparing Claude');
    expect(bannerHost?.shadowRoot?.querySelector('[data-banner-type="warning"]')).not.toBeNull();
    expect(bannerHost?.shadowRoot?.getElementById('btn-download')).not.toBeNull();
    expect(bannerHost?.shadowRoot?.getElementById('btn-copy')).not.toBeNull();
  });

  it('replaces loading banner with warning banner when fetchChunkedMarkdownParts times out', async () => {
    vi.useFakeTimers();
    const dom = new JSDOM(`
      <html><body>
        <div class="ProseMirror" contenteditable="true"><p><br></p></div>
      </body></html>
    `, { url: 'https://claude.ai/new' });
    const doc = dom.window.document;

    chrome.runtime.sendMessage.mockImplementation(msg => {
      if (msg.type === 'PHERO_GET_PENDING_HANDOFF') {
        return Promise.resolve({
          handoff: {
            handoffId: 'h-fetch-timeout',
            destinationProvider: 'claude',
            deliveryMode: 'file',
            hasIdbMarkdown: true,
            partCount: 1,
            filenames: ['part-01.md'],
            shortPrompt
          }
        });
      }
      if (msg.type === 'PHERO_GET_HANDOFF_CHUNK') {
        return new Promise(() => {}); // hang forever
      }
      return Promise.resolve({ success: true });
    });

    const promise = InjectionCoordinator.checkAndPerformInjection('claude', doc);
    await vi.advanceTimersByTimeAsync(30050);
    await promise;

    const bannerHost = doc.getElementById('phero-injection-banner-host');
    const bannerText = bannerHost?.shadowRoot?.textContent || '';
    expect(bannerText).not.toContain('Preparing Claude');
    expect(bannerText).toContain('timed out');
    expect(bannerHost?.shadowRoot?.getElementById('btn-download')).not.toBeNull();
    expect(bannerHost?.shadowRoot?.getElementById('btn-copy')).not.toBeNull();
  });

  it('downloads .md and replaces loading banner with warning banner when attachMarkdownFiles times out', async () => {
    vi.useFakeTimers();
    const dom = new JSDOM(`
      <html><body>
        <div class="ProseMirror" contenteditable="true"><p><br></p></div>
      </body></html>
    `, { url: 'https://claude.ai/new' });
    const doc = dom.window.document;
    const downloadSpy = vi.spyOn(fileAttach, 'triggerMarkdownDownloads').mockImplementation(() => {});
    vi.spyOn(fileAttach, 'attachMarkdownFiles').mockImplementation(() => new Promise(() => {}));

    chrome.runtime.sendMessage.mockImplementation(async msg => {
      if (msg.type === 'PHERO_GET_PENDING_HANDOFF') {
        return {
          handoff: {
            handoffId: 'h-attach-timeout',
            destinationProvider: 'claude',
            deliveryMode: 'file',
            hasIdbMarkdown: true,
            partCount: 1,
            filenames: ['part-01.md'],
            shortPrompt
          }
        };
      }
      if (msg.type === 'PHERO_GET_HANDOFF_CHUNK') {
        return {
          success: true,
          chunkData: { partIndex: 1, totalParts: 1, filename: 'part-01.md', chunk: '# Full Transcript', partDone: true, done: true }
        };
      }
      return { success: true };
    });

    const promise = InjectionCoordinator.checkAndPerformInjection('claude', doc);
    await vi.advanceTimersByTimeAsync(30050);
    await promise;

    expect(downloadSpy).toHaveBeenCalledTimes(1);
    const bannerHost = doc.getElementById('phero-injection-banner-host');
    const bannerText = bannerHost?.shadowRoot?.textContent || '';
    expect(bannerText).not.toContain('Preparing Claude');
    expect(bannerText).toContain('timed out');
    expect(bannerHost?.shadowRoot?.getElementById('btn-download')).not.toBeNull();
    expect(bannerHost?.shadowRoot?.getElementById('btn-copy')).not.toBeNull();
  });

  it('replaces loading banner with warning banner and download/copy fallback on unexpected outer catch error', async () => {
    const dom = new JSDOM(`
      <html><body>
        <div class="ProseMirror" contenteditable="true"><p><br></p></div>
      </body></html>
    `, { url: 'https://claude.ai/new' });
    const doc = dom.window.document;
    const registry = AdapterRegistry.getInstance();
    const claudeAdapter = registry.getAdapter('claude');
    vi.spyOn(claudeAdapter, 'injectPrompt').mockRejectedValueOnce(new Error('Unexpected DOM crash'));

    chrome.runtime.sendMessage.mockImplementation(async msg => {
      if (msg.type === 'PHERO_GET_PENDING_HANDOFF') {
        return {
          handoff: {
            handoffId: 'h-outer-err',
            destinationProvider: 'claude',
            deliveryMode: 'text',
            hasIdbMarkdown: false,
            continuationPrompt: shortPrompt
          }
        };
      }
      return { success: true };
    });

    await InjectionCoordinator.checkAndPerformInjection('claude', doc);

    const bannerHost = doc.getElementById('phero-injection-banner-host');
    const bannerText = bannerHost?.shadowRoot?.textContent || '';
    expect(bannerText).not.toContain('Preparing Claude');
    expect(bannerHost?.shadowRoot?.querySelector('[data-banner-type="warning"]')).not.toBeNull();
    expect(bannerText).toContain('Unexpected DOM crash');
    expect(bannerHost?.shadowRoot?.getElementById('btn-copy')).not.toBeNull();
  });

  it('v0.8.1: does not trigger download fallback when attach times out after files were already dispatched', async () => {
    vi.useFakeTimers();
    const dom = new JSDOM(`
      <html><body>
        <input type="file" />
        <rich-textarea><div class="ql-editor" contenteditable="true"><p><br></p></div></rich-textarea>
      </body></html>
    `, { url: 'https://gemini.google.com/app' });
    const doc = dom.window.document;
    const downloadSpy = vi.spyOn(fileAttach, 'triggerMarkdownDownloads').mockImplementation(() => {});
    const attachSpy = vi.spyOn(fileAttach, 'attachMarkdownFiles').mockImplementation((_d, _p, _c, opts) => {
      opts?.onDispatch?.('input', ['part-01.md']);
      return new Promise(() => {});
    });

    chrome.runtime.sendMessage.mockImplementation(async msg => {
      if (msg.type === 'PHERO_GET_PENDING_HANDOFF') {
        return {
          handoff: {
            handoffId: 'h-dispatched-timeout',
            destinationProvider: 'gemini',
            deliveryMode: 'file',
            hasIdbMarkdown: true,
            partCount: 1,
            filenames: ['part-01.md'],
            shortPrompt
          }
        };
      }
      if (msg.type === 'PHERO_GET_HANDOFF_CHUNK') {
        return {
          success: true,
          chunkData: { partIndex: 1, totalParts: 1, filename: 'part-01.md', chunk: '# Chat', partDone: true, done: true }
        };
      }
      return { success: true };
    });

    const promise = InjectionCoordinator.checkAndPerformInjection('gemini', doc, { attachTimeoutMs: 500 });
    await vi.advanceTimersByTimeAsync(600);
    await promise;

    expect(attachSpy).toHaveBeenCalledTimes(1);
    expect(downloadSpy).not.toHaveBeenCalled();
    const bannerText = doc.getElementById('phero-injection-banner-host')?.shadowRoot?.textContent || '';
    expect(bannerText).toContain('Files were sent to Gemini');
    expect(bannerText).toContain('press send');

    // Second invocation for same handoffId on same page must not call attachMarkdownFiles again
    const secondPromise = InjectionCoordinator.checkAndPerformInjection('gemini', doc, { attachTimeoutMs: 500 });
    await vi.advanceTimersByTimeAsync(2000);
    await secondPromise;
    expect(attachSpy).toHaveBeenCalledTimes(1);
  });

  it('v0.9.0: does not download truncated partial parts when chunk 2 of 2 fails and clears stale banner timers', async () => {
    vi.useFakeTimers();
    const dom = new JSDOM('<html><body><div class="ProseMirror" contenteditable="true"><p><br></p></div></body></html>', {
      url: 'https://claude.ai/new'
    });
    const doc = dom.window.document;
    const downloadSpy = vi.spyOn(fileAttach, 'triggerMarkdownDownloads').mockImplementation(() => {});

    chrome.runtime.sendMessage.mockImplementation(async msg => {
      if (msg.type === 'PHERO_GET_PENDING_HANDOFF') {
        return {
          handoff: {
            handoffId: 'h-partial-chunk-fail',
            destinationProvider: 'claude',
            deliveryMode: 'file',
            hasIdbMarkdown: true,
            partCount: 2,
            filenames: ['part-01.md', 'part-02.md'],
            shortPrompt
          }
        };
      }
      if (msg.type === 'PHERO_GET_HANDOFF_CHUNK') {
        if (msg.partIndex === 1) {
          return { success: true, chunkData: { partIndex: 1, totalParts: 2, filename: 'part-01.md', chunk: '# P1', partDone: true, done: false } };
        }
        return { success: false, error: 'Missing chunk 2' };
      }
      return { success: true };
    });

    await InjectionCoordinator.checkAndPerformInjection('claude', doc);
    expect(downloadSpy).not.toHaveBeenCalled();
    expect(doc.getElementById('phero-injection-banner-host')?.shadowRoot?.getElementById('btn-copy')).not.toBeNull();

    // Ensure replacing banner clears any previous timer
    InjectionCoordinator.showStatusBanner('First', 'success', doc);
    InjectionCoordinator.showStatusBanner('Second', 'warning', doc, { persistent: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(doc.getElementById('phero-injection-banner-host')?.shadowRoot?.textContent).toContain('Second');
  });

  it('v0.9.0: guards concurrent checkAndPerformInjection calls on the same document', async () => {
    const dom = new JSDOM('<html><body><div class="ProseMirror" contenteditable="true"><p><br></p></div></body></html>', {
      url: 'https://claude.ai/new'
    });
    const doc = dom.window.document;
    let resolvePending;
    chrome.runtime.sendMessage.mockImplementation(msg => {
      if (msg.type === 'PHERO_GET_PENDING_HANDOFF') {
        return new Promise(r => { resolvePending = r; });
      }
      return Promise.resolve({ success: true });
    });

    const p1 = InjectionCoordinator.checkAndPerformInjection('claude', doc);
    const p2 = InjectionCoordinator.checkAndPerformInjection('claude', doc);
    resolvePending({ handoff: null });
    await Promise.all([p1, p2]);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });
});
