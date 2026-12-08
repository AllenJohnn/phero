import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import * as promptBuilder from '@/core/context/prompt-builder.js';
import { AdapterRegistry } from '@/adapters/registry.js';
import { FloatingPill } from '@/ui/floating-action/FloatingPill.jsx';

describe('FloatingPill', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    chrome.runtime.sendMessage.mockResolvedValue({ success: true, tabId: 42 });
  });

  it('passes destinationProvider to buildContinuationPrompt when starting handoff', async () => {
    const spy = vi.spyOn(promptBuilder, 'buildContinuationPrompt');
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
      expect(spy).toHaveBeenCalled();
    });

    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'conv-1' }),
      expect.objectContaining({ destinationProvider: 'claude' })
    );
  });
});
