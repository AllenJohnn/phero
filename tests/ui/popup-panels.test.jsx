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

  it('shows merged API+DOM count, stop reason statusText, legacy method, pages fetched, and ETA after 3 samples', () => {
    const { rerender } = render(
      <CaptureProgressPanel
        destinationName="Claude"
        progress={{ method: 'API', pagesFetched: 6, messagesCaptured: 600, elapsed: 1000, statusText: 'API stopped at page 6: RATE_LIMITED, switching to legacy' }}
        onCancel={vi.fn()}
      />
    );
    expect(screen.getByText('API stopped at page 6: RATE_LIMITED, switching to legacy')).toBeInTheDocument();
    expect(screen.getByText('6')).toBeInTheDocument();

    rerender(
      <CaptureProgressPanel
        destinationName="Claude"
        progress={{ method: 'legacy', pagesFetched: 6, messagesCaptured: 606, elapsed: 2000 }}
        onCancel={vi.fn()}
      />
    );
    expect(screen.getByText('legacy')).toBeInTheDocument();

    rerender(
      <CaptureProgressPanel
        destinationName="Claude"
        progress={{ method: 'DOM', pagesFetched: 6, messagesCaptured: 612, elapsed: 3000, progressLabel: '612 msgs: 600 API + 12 DOM', estimatedTotal: 636 }}
        onCancel={vi.fn()}
      />
    );
    expect(screen.getByText('612 msgs: 600 API + 12 DOM')).toBeInTheDocument();
    expect(screen.getByText(/ETA/)).toBeInTheDocument();
  });

  it('renders CaptureSummaryCard with PARTIAL warning requiring explicit Send anyway and very large chat options', () => {
    const onConfirmSend = vi.fn();
    const onChangeDeliveryMode = vi.fn();
    const onChangeLargeChatStrategy = vi.fn();
    const onRetryCapture = vi.fn();
    render(
      <CaptureSummaryCard
        destinationName="Gemini"
        deliveryMode="file"
        onChangeDeliveryMode={onChangeDeliveryMode}
        largeChatStrategy="all"
        onChangeLargeChatStrategy={onChangeLargeChatStrategy}
        onConfirmSend={onConfirmSend}
        onRetryCapture={onRetryCapture}
        onCancel={vi.fn()}
        summary={{
          title: 'Architecture Discussion',
          completeness: 'PARTIAL',
          reasonCode: 'PAGE_LIMIT_EXCEEDED',
          warnings: ['API pagination hit page cap'],
          totalBytes: 9800000,
          partCount: 7,
          elapsedMs: 1250,
          method: 'API',
          alternateVersionsCount: 3,
          roleCounts: { user: 400, assistant: 400, system: 2, tool: 5, hidden: 1 },
          verification: {
            checks: [
              { id: 'PAGINATION_END', status: 'fail', detail: 'Hit cap' },
              { id: 'TAIL_IS_CURRENT', status: 'pass', detail: 'Matches tip' }
            ]
          },
          verificationReport: { reportVersion: 1, status: 'PARTIAL', messageIdHashes: [] },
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
    expect(screen.getByText(/Active branch only \(3 alternate answers skipped\)/)).toBeInTheDocument();
    expect(screen.getAllByText('800').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Branch 2\/3 \(2 alternates\)/)).toBeInTheDocument();
    expect(screen.getByText(/9\.35 MB \(7 parts\)/)).toBeInTheDocument();
    expect(screen.getByText(/Very large chat/i)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Send all parts' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /Send recent 20 messages \+ outline of older ones/i }));
    expect(onChangeLargeChatStrategy).toHaveBeenCalledWith('outline');
    expect(screen.getByRole('radio', { name: 'Paste as text' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /How we verified this/i }));
    expect(screen.getByText(/PAGINATION_END/)).toBeInTheDocument();
    expect(screen.getByText(/TAIL_IS_CURRENT/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy verification report/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry full capture' }));
    expect(onRetryCapture).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Continue anyway \(800 messages\)/i }));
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

    expect(screen.getByText('Capture')).toBeInTheDocument();
    expect(screen.getByText('Handoff')).toBeInTheDocument();
    expect(screen.getByText('Privacy')).toBeInTheDocument();
    expect(screen.getByText('Diagnostics')).toBeInTheDocument();
    expect(screen.getByText(/Alt\+Shift\+P/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Include tool and system messages/i));
    expect(onUpdateSettings).toHaveBeenCalledWith({ includeToolAndSystem: true });

    fireEvent.click(screen.getByRole('button', { name: 'Show tips again' }));
    expect(onUpdateSettings).toHaveBeenCalledWith({ onboardingDismissed: false });

    fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    expect(onUpdateSettings).toHaveBeenCalledWith(expect.objectContaining({ defaultDeliveryMode: 'auto' }));

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('distinguishes raw API records fetched during progress from conversation turns at completion (v0.7.4)', () => {
    render(
      <CaptureProgressPanel
        destinationName="Claude"
        progress={{ method: 'API', pagesFetched: 7, messagesCaptured: 973, elapsed: 4000 }}
        onCancel={vi.fn()}
        onFinishEarly={vi.fn()}
      />
    );
    expect(screen.getByText('Reading chat: 973 records fetched')).toBeInTheDocument();
    expect(screen.getByText('Records fetched')).toBeInTheDocument();
    expect(screen.getByText('973 records')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Finish now with what I have \(973 records fetched\)/i })).toBeInTheDocument();
    expect(screen.queryByText(/Messages captured/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/973 messages/i)).not.toBeInTheDocument();

    render(
      <CaptureSummaryCard
        destinationName="Claude"
        deliveryMode="file"
        onChangeDeliveryMode={vi.fn()}
        onConfirmSend={vi.fn()}
        onCancel={vi.fn()}
        summary={{
          title: 'Real 973 Chat',
          completeness: 'COMPLETE',
          method: 'API',
          totalBytes: 50000,
          partCount: 1,
          roleCounts: {
            user: 327,
            assistant: 441,
            toolCalls: 27,
            tool: 68,
            hidden: 110,
            system: 0,
            other: 0,
            shownTurns: 768,
            visibleTurns: 768,
            totalRaw: 973
          },
          stats: { messages: 768, codeBlocks: 0, images: 0, files: 0, branches: 0 }
        }}
      />
    );
    expect(screen.getByText('768 conversation turns (205 internal records not sent)')).toBeInTheDocument();
  });
});
