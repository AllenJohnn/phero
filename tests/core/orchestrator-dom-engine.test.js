import { describe, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { CaptureOrchestrator } from '@/core/capture/orchestrator.js';
import { ChatGPTCaptureStrategy } from '@/adapters/chatgpt/capture.js';

describe('DOM Capture Engine (Section 4.2)', () => {
  it('scrolls empty shell turn elements into view and awaits hydration instead of dropping them', async () => {
    const dom = new JSDOM(`
      <!DOCTYPE html><html><body>
        <div id="scroller" style="overflow-y: auto; height: 400px;">
          <section data-turn-id="t-0" data-turn-index="0" data-message-author-role="user">First turn</section>
          <section data-turn-id="t-1" data-message-author-role="assistant"></section>
        </div>
      </body></html>
    `, { url: 'https://chatgpt.com/c/shell-test' });
    const doc = dom.window.document;
    const scroller = doc.getElementById('scroller');
    Object.defineProperty(scroller, 'scrollHeight', { value: 1000 });
    Object.defineProperty(scroller, 'clientHeight', { value: 400 });
    Object.defineProperty(scroller, 'scrollTop', { value: 0, writable: true });
    Object.defineProperty(scroller, 'isConnected', { value: true });

    const shell = doc.querySelector('[data-turn-id="t-1"]');
    shell.scrollIntoView = vi.fn(() => {
      setTimeout(() => {
        shell.innerHTML = '<div class="markdown"><p>Hydrated response</p></div>';
      }, 20);
    });

    const strategy = new ChatGPTCaptureStrategy();
    const res = await CaptureOrchestrator.executeCapture(doc, strategy, {
      providerId: 'chatgpt',
      conversationId: 'shell-test'
    }, { scrollDelayMs: 50 });

    expect(shell.scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
    expect(res.totalCaptured).toBe(2);
    expect(res.conversation.messages[1].content[0].text).toBe('Hydrated response');
  });

  it('captures 60/60 messages when lazy loading has no spinner (waits through quiet-top)', async () => {
    const dom = new JSDOM(`
      <!DOCTYPE html><html><body>
        <div id="scroller" style="overflow-y: auto; height: 500px;">
          <div id="list"></div>
        </div>
      </body></html>
    `, { url: 'https://chatgpt.com/c/no-spinner-lazy' });
    const doc = dom.window.document;
    const scroller = doc.getElementById('scroller');
    const list = doc.getElementById('list');

    let start = 50;
    const total = 60;
    const render = () => {
      list.innerHTML = '';
      for (let i = start; i < total; i++) {
        const el = doc.createElement('section');
        el.setAttribute('data-turn-id', `turn-${i}`);
        if (i === 0) el.setAttribute('data-turn-index', '0');
        el.setAttribute('data-message-author-role', i % 2 === 0 ? 'user' : 'assistant');
        el.textContent = `Message ${i}`;
        list.appendChild(el);
      }
    };
    render();

    Object.defineProperty(scroller, 'scrollHeight', { get: () => (total - start) * 100 });
    Object.defineProperty(scroller, 'clientHeight', { value: 500 });
    Object.defineProperty(scroller, 'scrollTop', { value: 200, writable: true });
    Object.defineProperty(scroller, 'isConnected', { value: true });

    let pendingLoad = false;
    scroller.addEventListener('scroll', () => {
      if (scroller.scrollTop <= 5 && start > 0 && !pendingLoad) {
        pendingLoad = true;
        setTimeout(() => {
          start = Math.max(0, start - 10);
          render();
          pendingLoad = false;
        }, 60);
      }
    });

    const strategy = new ChatGPTCaptureStrategy();
    const res = await CaptureOrchestrator.executeCapture(doc, strategy, {
      providerId: 'chatgpt',
      conversationId: 'no-spinner-lazy'
    }, { scrollDelayMs: 40, quietTopMs: 200 });

    expect(res.isComplete).toBe(true);
    expect(res.totalCaptured).toBe(60);
    expect(res.conversation.messages[0].content[0].text).toBe('Message 0');
    expect(res.conversation.messages[59].content[0].text).toBe('Message 59');
  });

  it('captures 40/40 messages in a column-reverse scroller and restores scrollTop + focus', async () => {
    const dom = new JSDOM(`
      <!DOCTYPE html><html><body>
        <button id="focus-target">Focus</button>
        <div id="rev" style="display: flex; flex-direction: column-reverse; overflow-y: auto; height: 500px;">
          <div id="list"></div>
        </div>
      </body></html>
    `, { url: 'https://chatgpt.com/c/col-rev' });
    const doc = dom.window.document;
    const rev = doc.getElementById('rev');
    const list = doc.getElementById('list');
    const focusTarget = doc.getElementById('focus-target');
    focusTarget.focus();
    const focusSpy = vi.spyOn(focusTarget, 'focus');

    let start = 30;
    const render = () => {
      list.innerHTML = '';
      for (let i = start; i < start + 10; i++) {
        const el = doc.createElement('section');
        el.setAttribute('data-turn-id', `rev-${i}`);
        if (i === 0) el.setAttribute('data-turn-index', '0');
        el.setAttribute('data-message-author-role', i % 2 === 0 ? 'user' : 'assistant');
        el.textContent = `RevMsg ${i}`;
        list.appendChild(el);
      }
    };
    render();

    Object.defineProperty(rev, 'scrollHeight', { value: 2000 });
    Object.defineProperty(rev, 'clientHeight', { value: 500 });
    Object.defineProperty(rev, 'scrollTop', { value: 0, writable: true });
    Object.defineProperty(rev, 'isConnected', { value: true });

    rev.addEventListener('scroll', () => {
      if (rev.scrollTop <= -1400 && start > 0) {
        start = Math.max(0, start - 10);
        render();
        rev.scrollTop = 0; // Reset back toward bottom as older window loads
      }
    });

    const strategy = new ChatGPTCaptureStrategy();
    const res = await CaptureOrchestrator.executeCapture(doc, strategy, {
      providerId: 'chatgpt',
      conversationId: 'col-rev'
    }, { scrollDelayMs: 30, quietTopMs: 120 });

    expect(res.isComplete).toBe(true);
    expect(res.totalCaptured).toBe(40);
    expect(rev.scrollTop).toBe(0);
    expect(focusSpy).toHaveBeenCalled();
  });

  it('aborts cleanly on cancel signal, returns PARTIAL, and restores scroll position and focus', async () => {
    const dom = new JSDOM(`
      <!DOCTYPE html><html><body>
        <input id="composer" />
        <div id="scroller" style="overflow-y: auto; height: 400px;">
          <section data-turn-id="t-50" data-message-author-role="user">Only partial</section>
        </div>
      </body></html>
    `, { url: 'https://chatgpt.com/c/cancel-test' });
    const doc = dom.window.document;
    const scroller = doc.getElementById('scroller');
    const composer = doc.getElementById('composer');
    composer.focus();
    const focusSpy = vi.spyOn(composer, 'focus');

    Object.defineProperty(scroller, 'scrollHeight', { value: 2000 });
    Object.defineProperty(scroller, 'clientHeight', { value: 400 });
    Object.defineProperty(scroller, 'scrollTop', { value: 950, writable: true });
    Object.defineProperty(scroller, 'isConnected', { value: true });

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);

    const progressUpdates = [];
    const strategy = new ChatGPTCaptureStrategy();
    const res = await CaptureOrchestrator.executeCapture(doc, strategy, {
      providerId: 'chatgpt',
      conversationId: 'cancel-test'
    }, {
      scrollDelayMs: 500,
      signal: controller.signal,
      onProgress: p => progressUpdates.push(p)
    });

    expect(res.cancelled).toBe(true);
    expect(res.completeness).toBe('PARTIAL');
    expect(res.isComplete).toBe(false);
    expect(scroller.scrollTop).toBe(950);
    expect(focusSpy).toHaveBeenCalled();
    expect(progressUpdates[0]).toMatchObject({ messagesCaptured: 1, method: 'DOM' });
    expect(typeof progressUpdates[0].elapsed).toBe('number');
  });

  it('proves beginning immediately when knownFirstMessageId matches captured first message', async () => {
    const dom = new JSDOM(`
      <!DOCTYPE html><html><body>
        <div id="scroller" style="overflow-y: auto; height: 400px;">
          <section data-turn-id="api-first-id" data-message-author-role="user">Start</section>
        </div>
      </body></html>
    `);
    const doc = dom.window.document;
    const scroller = doc.getElementById('scroller');
    Object.defineProperty(scroller, 'scrollHeight', { value: 400 });
    Object.defineProperty(scroller, 'clientHeight', { value: 400 });
    Object.defineProperty(scroller, 'scrollTop', { value: 0 });
    Object.defineProperty(scroller, 'isConnected', { value: true });

    const strategy = new ChatGPTCaptureStrategy();
    const res = await CaptureOrchestrator.executeCapture(doc, strategy, {
      providerId: 'chatgpt'
    }, {
      knownFirstMessageId: 'api-first-id',
      quietTopMs: 60000
    });

    expect(res.isComplete).toBe(true);
    expect(res.completeness).toBe('COMPLETE');
  });
});
