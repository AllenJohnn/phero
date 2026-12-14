import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { JSDOM } from 'jsdom';
import { FloatingPill } from '@/ui/floating-action/FloatingPill.jsx';
import { extractChatGPTConversation } from '@/adapters/chatgpt/extractor.js';
import { sendChunkedHandoff, fetchChunkedMarkdownParts } from '@/core/storage/handoff-transport.js';

describe('Resilience: Orphaned Script, SPA Navigation Abort, & Cancellation', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows "Reload this tab" in FloatingPill when extension context is orphaned', async () => {
    const reloadSpy = vi.fn();
    render(React.createElement(FloatingPill, { sourceProvider: 'chatgpt', onReloadTab: reloadSpy }));

    expect(screen.getByText('Continue in…')).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new CustomEvent('phero:orphaned'));
    });

    const reloadBtn = await screen.findByRole('button', { name: /Reload this tab/i });
    expect(reloadBtn).toHaveTextContent('Reload this tab');
    fireEvent.click(reloadBtn);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it('detects chrome.runtime.id invalidation in content script lifecycle and stops timers cleanly', async () => {
    vi.useFakeTimers();
    vi.resetModules();

    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');
    const orphanedEvents = [];
    window.addEventListener('phero:orphaned', () => orphanedEvents.push(true), { once: true });

    globalThis.chrome = {
      runtime: {
        id: 'live-ext-id',
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
        sendMessage: vi.fn()
      },
      storage: {
        local: { get: vi.fn(async () => ({})), set: vi.fn() },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() }
      }
    };
    Object.defineProperty(window, 'location', {
      value: new URL('https://chatgpt.com/c/orphan-check'),
      writable: true
    });

    vi.doMock('../../src/ui/floating-action/mount.js', () => ({
      mountFloatingPill: vi.fn(() => {
        const host = document.createElement('div');
        host.id = 'phero-floating-host';
        document.body.appendChild(host);
        return () => host.remove();
      })
    }));
    vi.doMock('../../src/content/injection-coordinator.js', () => ({
      InjectionCoordinator: { checkAndPerformInjection: vi.fn() }
    }));

    await import('../../src/content/index.js?orphan=' + Date.now());

    // Simulate extension update invalidating chrome.runtime.id
    delete globalThis.chrome.runtime.id;
    globalThis.chrome.runtime.id = undefined;

    await act(async () => {
      vi.advanceTimersByTime(1100);
    });

    expect(orphanedEvents).toHaveLength(1);
    expect(clearIntervalSpy).toHaveBeenCalled();

    vi.doUnmock('../../src/ui/floating-action/mount.js');
    vi.doUnmock('../../src/content/injection-coordinator.js');
    vi.resetModules();
  });

  it('aborts and reports when ChatGPT SPA navigation changes conversation ID mid-capture', async () => {
    const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
      url: 'https://chatgpt.com/c/conv-A'
    });

    const fetchImpl = vi.fn(async url => {
      if (url.endsWith('/api/auth/session')) {
        return { ok: true, status: 200, json: async () => ({ accessToken: 'tok-nav' }) };
      }
      // After first page arrives, simulate SPA navigation to conv-B before next page
      dom.reconfigure({ url: 'https://chatgpt.com/c/conv-B' });
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          title: 'Conv A',
          current_node: 'm2',
          page_info: { has_previous_page: true, start_cursor: 'cur-1' },
          messages: [
            { id: 'm2', parent: 'm1', author: { role: 'assistant' }, content: { content_type: 'text', parts: ['From Conv A'] } }
          ]
        })
      };
    });

    await expect(
      extractChatGPTConversation(dom.window.document, { fetchImpl })
    ).rejects.toMatchObject({ code: 'CONVERSATION_CHANGED' });
  });

  it('aborts chunked IndexedDB upload and fetch via AbortController', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      sendChunkedHandoff({
        handoffId: 'h-abort',
        sourceProvider: 'chatgpt',
        destinationProvider: 'claude',
        markdownParts: [{ partIndex: 1, totalParts: 1, filename: 'a.md', content: 'hello', byteLength: 5 }],
        shortPrompt: 'p',
        signal: controller.signal,
        sendMessageFn: vi.fn()
      })
    ).rejects.toMatchObject({ name: 'AbortError' });

    await expect(
      fetchChunkedMarkdownParts({ handoffId: 'h-abort', partCount: 1 }, vi.fn(), {
        signal: controller.signal
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});
