import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AdapterRegistry } from '@/adapters/registry.js';
import { FloatingPill } from '@/ui/floating-action/FloatingPill.jsx';

describe('FloatingPill', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    chrome.runtime.sendMessage.mockImplementation(async msg => {
      if (msg?.type === 'PHERO_PREPARE_PREVIEW') {
        return {
          success: true,
          preview: {
            deliveryMode: 'file',
            partCount: 1,
            filenames: ['test.md'],
            totalBytes: 120,
            shortPrompt: 'Continue',
            inlinePrompt: 'Continue inline'
          }
        };
      }
      return { success: true, tabId: 42 };
    });
  });

  it('sends destinationProvider via background handoff IPC when starting handoff', async () => {
    const mockAdapter = {
      id: 'chatgpt',
      name: 'ChatGPT',
      supportedDestinations: ['claude', 'gemini'],
      detectState: vi.fn(async () => ({ isAvailable: true, isInConversation: true, isStreaming: false })),
      extractConversation: vi.fn(async () => ({
        isComplete: true,
        totalTurnsDetected: 2,
        conversation: {
          id: 'conv-1',
          title: 'Test Chat',
          sourceProvider: 'chatgpt',
          createdAt: Date.now(),
          messages: [
            { id: '1', role: 'user', content: [{ type: 'text', text: 'Hello' }] },
            { id: '2', role: 'assistant', content: [{ type: 'text', text: 'Hi there' }] }
          ]
        }
      }))
    };

    const registry = AdapterRegistry.getInstance();
    vi.spyOn(registry, 'getAdapter').mockImplementation(id => {
      if (id === 'chatgpt') return mockAdapter;
      if (id === 'claude') return { id: 'claude', name: 'Claude' };
      if (id === 'gemini') return { id: 'gemini', name: 'Gemini' };
      return null;
    });

    render(<FloatingPill sourceProvider="chatgpt" />);

    fireEvent.click(screen.getByText('Continue in…'));
    fireEvent.click(screen.getByText('Claude'));

    await waitFor(() => {
      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'PHERO_LAUNCH_HANDOFF',
          payload: expect.objectContaining({
            sourceProvider: 'chatgpt',
            destinationProvider: 'claude'
          })
        })
      );
    });
  });

  it('shows live capture progress and supports Cancel via AbortController', async () => {
    const mockAdapter = {
      id: 'chatgpt',
      name: 'ChatGPT',
      supportedDestinations: ['claude', 'gemini'],
      detectState: vi.fn(async () => ({ isAvailable: true, isInConversation: true, isStreaming: false })),
      extractConversation: vi.fn((_doc, opts) => {
        opts?.onProgress?.({ method: 'DOM', messagesCaptured: 35, elapsed: 4000 });
        return new Promise((resolve, reject) => {
          opts?.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      })
    };

    const registry = AdapterRegistry.getInstance();
    vi.spyOn(registry, 'getAdapter').mockImplementation(id => {
      if (id === 'chatgpt') return mockAdapter;
      if (id === 'claude') return { id: 'claude', name: 'Claude' };
      return null;
    });

    render(<FloatingPill sourceProvider="chatgpt" />);
    fireEvent.click(screen.getByText('Continue in…'));
    fireEvent.click(screen.getByText('Claude'));

    await screen.findByText(/DOM · 35 turns/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await screen.findByText('Continue in…');
  });

  it('ignores double-clicks while handoff is in flight and cleans up reset timer on unmount (v0.9.0)', async () => {
    let resolveHandoff;
    const onStartHandoff = vi.fn(() => new Promise(r => { resolveHandoff = r; }));
    const { unmount } = render(<FloatingPill sourceProvider="chatgpt" onStartHandoff={onStartHandoff} />);

    fireEvent.click(screen.getByText('Continue in…'));
    const claudeItem = screen.getByRole('menuitem', { name: /Claude/i });
    fireEvent.click(claudeItem);
    fireEvent.click(claudeItem);
    expect(onStartHandoff).toHaveBeenCalledTimes(1);

    resolveHandoff({ success: true });
    await screen.findByText(/Sent to Claude/);
    unmount();
  });
});
