import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CaptureProgressPanel } from '@/ui/popup/CaptureProgressPanel.jsx';
import { CaptureSummaryCard } from '@/ui/popup/CaptureSummaryCard.jsx';
import { OptionsPanel } from '@/ui/popup/OptionsPanel.jsx';

describe('Popup sub-panels', () => {
  it('renders CaptureProgressPanel with method, count, elapsed and Cancel trigger', () => {
    const onCancel = vi.fn();
    render(
      <CaptureProgressPanel
        destinationName="Claude"
        progress={{ method: 'DOM', messagesCaptured: 145, elapsed: 65000 }}
        onCancel={onCancel}
      />
    );

    expect(screen.getByText('DOM')).toBeInTheDocument();
    expect(screen.getByText('145')).toBeInTheDocument();
    expect(screen.getByText('1m 05s')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('renders CaptureSummaryCard with PARTIAL warning requiring explicit Send anyway and very large chat options', () => {
    const onConfirmSend = vi.fn();
    const onChangeDeliveryMode = vi.fn();
    const onChangeLargeChatStrategy = vi.fn();
    render(
      <CaptureSummaryCard
        destinationName="Gemini"
        deliveryMode="file"
        onChangeDeliveryMode={onChangeDeliveryMode}
        largeChatStrategy="all"
        onChangeLargeChatStrategy={onChangeLargeChatStrategy}
        onConfirmSend={onConfirmSend}
        onCancel={vi.fn()}
        summary={{
          title: 'Architecture Discussion',
          completeness: 'PARTIAL',
          warnings: ['API pagination hit page cap'],
          totalBytes: 9800000,
          partCount: 7,
          isVeryLarge: true,
          recentMessagesCount: 20,
          canInlineText: false,
          branchInfo: {
            exportedBranchId: 'leaf-b',
            exportedBranchIndex: 2,
            totalBranches: 3,
            alternateCount: 2
          },
          stats: { messages: 800, codeBlocks: 24, images: 3, files: 1, branches: 3 }
        }}
      />
    );

    expect(screen.getByText('PARTIAL')).toBeInTheDocument();
    expect(screen.getByText('API pagination hit page cap')).toBeInTheDocument();
    expect(screen.getByText('800')).toBeInTheDocument();
    expect(screen.getByText(/Branch 2\/3 \(2 alternates\)/)).toBeInTheDocument();
    expect(screen.getByText(/9\.35 MB \(7 parts\)/)).toBeInTheDocument();
    expect(screen.getByText(/Very large chat/i)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Send all parts' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /Send recent 20 messages \+ outline of older ones/i }));
    expect(onChangeLargeChatStrategy).toHaveBeenCalledWith('outline');
    expect(screen.getByRole('radio', { name: 'Paste as text' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Send anyway/i }));
    expect(onConfirmSend).toHaveBeenCalledTimes(1);
  });

  it('renders OptionsPanel and updates settings', () => {
    const onUpdateSettings = vi.fn();
    const onClose = vi.fn();
    render(
      <OptionsPanel
        settings={{
          defaultDeliveryMode: 'auto',
          partSizeBytes: 1572864,
          includeThinkingAndTools: false,
          debugLogging: false,
          experimentalGeminiRpc: false
        }}
        onUpdateSettings={onUpdateSettings}
        onClose={onClose}
      />
    );

    fireEvent.change(screen.getByLabelText('Default delivery mode'), { target: { value: 'file' } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ defaultDeliveryMode: 'file' });

    fireEvent.click(screen.getByText(/Debug logs/i));
    expect(onUpdateSettings).toHaveBeenCalledWith({ debugLogging: true });

    expect(screen.getByText('experimental')).toBeInTheDocument();
    const geminiToggle = screen.getByLabelText(/Use experimental Gemini data capture/i);
    expect(geminiToggle).not.toBeChecked();
    fireEvent.click(geminiToggle);
    expect(onUpdateSettings).toHaveBeenCalledWith({ experimentalGeminiRpc: true });

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
