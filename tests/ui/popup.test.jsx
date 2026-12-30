import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { Popup } from '@/ui/popup/Popup.jsx';

describe('Popup (v0.8.0 lean flow)', () => {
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

  it('keeps popup open and requires explicit Continue anyway when capture is PARTIAL', async () => {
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
            reasonCode: 'PAGE_LIMIT_EXCEEDED',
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

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('closes popup after transfer succeeds when capture is COMPLETE', async () => {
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
      vi.advanceTimersByTime(1000);
    });

    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('supports Cancel during capture (single error view with Copy details) and Save as .md on result card', async () => {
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
      return Promise.resolve({});
    });

    render(<Popup />);
    await screen.findByText('Claude');

    fireEvent.click(screen.getByText('Claude'));
    await screen.findByRole('button', { name: 'Cancel' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await screen.findByText(/Capture cancelled/i);
    expect(screen.getByRole('button', { name: /Copy details/i })).toBeInTheDocument();

    // Return to idle and capture cleanly to test Save as .md on the result card
    chrome.tabs.sendMessage = vi.fn(async (_tabId, msg) => {
      if (msg.type === 'PHERO_CAPTURE_CONVERSATION') {
        return {
          success: true,
          summary: {
            title: 'Demo',
            completeness: 'COMPLETE',
            isComplete: true,
            method: 'API',
            stats: { messages: 5, codeBlocks: 0, images: 0, files: 0, branches: 0 },
            totalBytes: 1024,
            partCount: 1,
            deliveryMode: 'file',
            canInlineText: true
          }
        };
      }
      if (msg.type === 'PHERO_EXPORT_MD') {
        return { success: true, filenames: ['demo.md'] };
      }
      return {};
    });

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await screen.findByText('Claude');
    fireEvent.click(screen.getByText('Claude'));
    await screen.findByRole('button', { name: /Save as \.md/i });
    fireEvent.click(screen.getByRole('button', { name: /Save as \.md/i }));
    await waitFor(() => {
      expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(10, expect.objectContaining({ type: 'PHERO_EXPORT_MD' }));
    });
  });

  it('exposes Selector health and Copy full test report inside Settings', async () => {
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
      return {};
    });

    render(<Popup />);
    await screen.findByRole('button', { name: 'Open settings' });
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));

    const healthToggle = await screen.findByRole('button', { name: /Selector health/i });
    expect(healthToggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(healthToggle);
    await screen.findByText(/FAIL file input \(0 matches\)/);

    fireEvent.click(screen.getByRole('button', { name: /Copy full test report/i }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalled();
    });
  });
});
