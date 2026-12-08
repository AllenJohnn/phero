import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { Popup } from '@/ui/popup/Popup.jsx';

describe('Popup', () => {
  let closeSpy;

  beforeEach(() => {
    vi.clearAllMocks();
    closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});
    chrome.tabs.query = vi.fn(async () => [{ id: 10, url: 'https://chatgpt.com/c/abc' }]);
  });

  afterEach(() => {
    vi.useRealTimers();
    closeSpy.mockRestore();
  });

  it('keeps popup open and displays warning when capture is partial (isComplete === false)', async () => {
    chrome.tabs.sendMessage = vi.fn(async (_tabId, msg) => {
      if (msg.type === 'PHERO_CHECK_STATE') {
        return { state: { isAvailable: true, isInConversation: true, title: 'Partial Chat', messageCount: 12 } };
      }
      if (msg.type === 'PHERO_TRIGGER_HANDOFF') {
        return { success: true, isComplete: false, warning: 'History incomplete: only 12 turns captured.' };
      }
      return {};
    });

    render(<Popup />);
    await screen.findByText('Claude');

    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByText('Claude'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('History incomplete: only 12 turns captured.')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('closes popup after 1100ms when capture is complete', async () => {
    chrome.tabs.sendMessage = vi.fn(async (_tabId, msg) => {
      if (msg.type === 'PHERO_CHECK_STATE') {
        return { state: { isAvailable: true, isInConversation: true, title: 'Full Chat', messageCount: 4 } };
      }
      if (msg.type === 'PHERO_TRIGGER_HANDOFF') {
        return { success: true, isComplete: true };
      }
      return {};
    });

    render(<Popup />);
    await screen.findByText('Claude');

    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByText('Claude'));
      await Promise.resolve();
      await Promise.resolve();
    });

    act(() => {
      vi.advanceTimersByTime(1200);
    });

    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
