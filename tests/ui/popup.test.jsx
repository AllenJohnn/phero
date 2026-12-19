import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { Popup } from '@/ui/popup/Popup.jsx';

describe('Popup', () => {
  let closeSpy;

  beforeEach(() => {
    vi.clearAllMocks();
    closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});
    chrome.tabs.query = vi.fn(async () => [{ id: 10, url: 'https://chatgpt.com/c/abc' }]);
    chrome.storage.local.get.mockResolvedValue({});
    chrome.storage.local.set.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    closeSpy.mockRestore();
  });

  it('keeps popup open and requires explicit Send anyway when capture is PARTIAL', async () => {
    chrome.tabs.sendMessage = vi.fn(async (_tabId, msg) => {
      if (msg.type === 'PHERO_CHECK_STATE') {
        return { state: { isAvailable: true, isInConversation: true, title: 'Partial Chat', messageCount: 12 } };
      }
      if (msg.type === 'PHERO_CAPTURE_CONVERSATION') {
        return {
          success: true,
          summary: {
            title: 'Partial Chat',
            completeness: 'PARTIAL',
            isComplete: false,
            method: 'DOM',
            warnings: ['History incomplete: only 12 turns captured.'],
            warning: 'History incomplete: only 12 turns captured.',
            stats: { messages: 12, codeBlocks: 1, images: 0, files: 0, branches: 0 },
            totalBytes: 2400,
            partCount: 1,
            deliveryMode: 'text',
            canInlineText: true
          }
        };
      }
      if (msg.type === 'PHERO_TRIGGER_HANDOFF') {
        return { success: true, isComplete: false, warning: 'History incomplete: only 12 turns captured.' };
      }
      return {};
    });

    render(<Popup />);
    await screen.findByText('Claude');

    fireEvent.click(screen.getByText('Claude'));
    await screen.findByText('PARTIAL');

    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Continue anyway \(12 messages\)/i }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getAllByText('History incomplete: only 12 turns captured.').length).toBeGreaterThanOrEqual(1);

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('closes popup after 1100ms when capture is COMPLETE and transfer succeeds', async () => {
    chrome.tabs.sendMessage = vi.fn(async (_tabId, msg) => {
      if (msg.type === 'PHERO_CHECK_STATE') {
        return { state: { isAvailable: true, isInConversation: true, title: 'Full Chat', messageCount: 4 } };
      }
      if (msg.type === 'PHERO_CAPTURE_CONVERSATION') {
        return {
          success: true,
          summary: {
            title: 'Full Chat',
            completeness: 'COMPLETE',
            isComplete: true,
            method: 'API',
            warnings: [],
            stats: { messages: 4, codeBlocks: 0, images: 0, files: 0, branches: 0 },
            totalBytes: 512,
            partCount: 1,
            deliveryMode: 'file',
            canInlineText: true
          }
        };
      }
      if (msg.type === 'PHERO_TRIGGER_HANDOFF') {
        return { success: true, isComplete: true };
      }
      return {};
    });

    render(<Popup />);
    await screen.findByText('Claude');

    fireEvent.click(screen.getByText('Claude'));
    await screen.findByText('COMPLETE');

    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Continue in Claude/i }));
      await Promise.resolve();
      await Promise.resolve();
    });

    act(() => {
      vi.advanceTimersByTime(1200);
    });

    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('supports Download .md, Export JSON, and Cancel during capture', async () => {
    let resolveCapture;
    chrome.tabs.sendMessage = vi.fn((_tabId, msg) => {
      if (msg.type === 'PHERO_CHECK_STATE') {
        return Promise.resolve({ state: { isAvailable: true, isInConversation: true, title: 'Demo', messageCount: 5 } });
      }
      if (msg.type === 'PHERO_CAPTURE_CONVERSATION') {
        return new Promise(res => {
          resolveCapture = res;
        });
      }
      if (msg.type === 'PHERO_CANCEL_CAPTURE') {
        resolveCapture?.({ success: false, cancelled: true });
        return Promise.resolve({ success: true, cancelled: true });
      }
      if (msg.type === 'PHERO_EXPORT_MD') {
        return Promise.resolve({ success: true, filenames: ['demo.md'] });
      }
      if (msg.type === 'PHERO_EXPORT') {
        return Promise.resolve({ success: true, filename: 'demo.json' });
      }
      return Promise.resolve({});
    });

    render(<Popup />);
    await screen.findByText('Download .md');

    fireEvent.click(screen.getByRole('button', { name: /Download conversation as Markdown/i }));
    await waitFor(() => {
      expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(10, expect.objectContaining({ type: 'PHERO_EXPORT_MD' }));
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Export conversation as JSON/i })).not.toBeDisabled();
    });
    fireEvent.click(screen.getByRole('button', { name: /Export conversation as JSON/i }));
    await waitFor(() => {
      expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(10, expect.objectContaining({ type: 'PHERO_EXPORT' }));
    });

    fireEvent.click(screen.getByText('Claude'));
    await screen.findByRole('button', { name: 'Cancel' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await screen.findByText(/Capture cancelled/i);
  });

  it('exposes Copy diagnostic info, collapsed Selector health check, and dev-only Record sample', async () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });

    chrome.tabs.sendMessage = vi.fn(async (_tabId, msg) => {
      if (msg.type === 'PHERO_CHECK_STATE') {
        return { state: { isAvailable: true, isInConversation: true, title: 'Diag Chat', messageCount: 3 } };
      }
      if (msg.type === 'PHERO_CHECK_SELECTOR_HEALTH') {
        return {
          success: true,
          health: {
            providerId: 'chatgpt',
            allPass: false,
            lines: [
              'PASS composer (1)',
              'FAIL file input (0 matches)',
              'PASS turn containers (3)',
              'PASS scroll container (1)'
            ]
          }
        };
      }
      if (msg.type === 'PHERO_RECORD_SAMPLE') {
        return {
          success: true,
          sample: {
            providerId: 'chatgpt',
            apiSample: { payload: { title: '<str:9>' } },
            domSample: { provider: 'chatgpt', turnCount: 3, sampleTurns: [] }
          }
        };
      }
      return {};
    });

    render(<Popup />);
    await screen.findByText('Copy diagnostic info');

    // Selector health starts collapsed
    const healthToggle = screen.getByRole('button', { name: /Selector health/i });
    expect(healthToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region', { name: 'Selector health results' })).not.toBeInTheDocument();

    // Expanding runs selector health check and renders plain PASS/FAIL lines
    fireEvent.click(healthToggle);
    await screen.findByText(/FAIL file input \(0 matches\)/);
    expect(screen.getByText(/PASS composer \(1\)/)).toBeInTheDocument();

    // Copy diagnostic info works without an error state
    fireEvent.click(screen.getByRole('button', { name: /Copy diagnostic info/i }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalled();
    });
    const diagPayload = JSON.parse(writeText.mock.calls[0][0]);
    expect(diagPayload.sourceProvider).toBe('chatgpt');
    expect(diagPayload.selectorHealth).toContain('FAIL file input (0 matches)');

    // Dev-only Record sample sends PHERO_RECORD_SAMPLE
    fireEvent.click(screen.getByRole('button', { name: /Record sample/i }));
    await screen.findByText('Sample saved');
    expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(10, { type: 'PHERO_RECORD_SAMPLE' });
  });
});
