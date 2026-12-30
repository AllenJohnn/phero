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

  it('renders CaptureSummaryCard with single summary line, collapsed Details, PARTIAL warning, and very large chat options', () => {
    const onConfirmSend = vi.fn();
    const onChangeDeliveryMode = vi.fn();
    const onChangeLargeChatStrategy = vi.fn();
    const onRetryCapture = vi.fn();
    const onSaveMd = vi.fn();
    render(
      <CaptureSummaryCard
        destinationName="Gemini"
        deliveryMode="file"
        onChangeDeliveryMode={onChangeDeliveryMode}
        largeChatStrategy="all"
        onChangeLargeChatStrategy={onChangeLargeChatStrategy}
        onConfirmSend={onConfirmSend}
        onSaveMd={onSaveMd}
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
          roleCounts: { user: 400, assistant: 400, system: 2, tool: 5, hidden: 1, totalRaw: 808, shownTurns: 800 },
          verification: {
            checks: [
              { id: 'PAGINATION_END', status: 'fail', detail: 'Hit cap' },
              { id: 'TAIL_IS_CURRENT', status: 'pass', detail: 'Matches tip' },
              { id: 'ORDER', status: 'warning', maxDropSeconds: 5, detail: 'Some replies have timestamps a few seconds out of order (max 5 s).' }
            ]
          },
          verificationReport: { reportVersion: 1, status: 'PARTIAL', messageIdHashes: [] },
          isVeryLarge: true,
          recentMessagesCount: 20,
          canInlineText: false,
          stats: { messages: 800, codeBlocks: 24, images: 3, files: 1, branches: 3 }
        }}
      />
    );

    expect(screen.getByText('PARTIAL')).toBeInTheDocument();
    expect(screen.getByText(/800 messages · 4 files · ~2450k tokens · 9\.35 MB \(7 parts\)/)).toBeInTheDocument();
    expect(screen.getByText(/Very large chat/i)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Send all parts' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /Trim to recent 20 messages \+ outline/i }));
    expect(onChangeLargeChatStrategy).toHaveBeenCalledWith('outline');
    expect(screen.getByRole('radio', { name: 'Paste' })).toBeDisabled();

    // Details start collapsed; ORDER <= 10s must never show as a banner or inside Details
    expect(screen.queryByText(/PAGINATION_END/)).not.toBeInTheDocument();
    expect(screen.queryByText(/max 5 s/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Details/i }));
    expect(screen.getByText(/PAGINATION_END/)).toBeInTheDocument();
    expect(screen.getByText(/TAIL_IS_CURRENT/)).toBeInTheDocument();
    expect(screen.queryByText(/max 5 s/)).not.toBeInTheDocument();
    expect(screen.getByText(/Active branch only \(3 alternate answers skipped\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy verification report/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Save as \.md/i }));
    expect(onSaveMd).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryCapture).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Continue anyway \(800 messages\)/i }));
    expect(onConfirmSend).toHaveBeenCalledTimes(1);
  });

  it('renders streamlined OptionsPanel with only core user settings', () => {
    const onUpdateSettings = vi.fn();
    const onClose = vi.fn();
    render(
      <OptionsPanel
        settings={{
          theme: 'system',
          defaultDestination: 'claude',
          defaultDeliveryMode: 'auto',
          strictVerification: true,
          deepVerifyAfterCapture: false,
          largeChatThresholdBytes: 8 * 1024 * 1024,
          largeChatRecentCount: 20
        }}
        onUpdateSettings={onUpdateSettings}
        onClose={onClose}
      />
    );

    fireEvent.change(screen.getByLabelText('Default destination'), { target: { value: 'gemini' } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ defaultDestination: 'gemini' });

    fireEvent.change(screen.getByLabelText('Default delivery mode'), { target: { value: 'file' } });
    expect(onUpdateSettings).toHaveBeenCalledWith({ defaultDeliveryMode: 'file' });

    fireEvent.click(screen.getByLabelText(/Deep verify after capture/i));
    expect(onUpdateSettings).toHaveBeenCalledWith({ deepVerifyAfterCapture: true });

    expect(screen.getByLabelText('Trim to most recent N messages')).toBeInTheDocument();
    expect(screen.getByText('Preferences')).toBeInTheDocument();
    expect(screen.getByText('Verification')).toBeInTheDocument();
    expect(screen.getByText('Large chats')).toBeInTheDocument();
    expect(screen.getByText('Diagnostics')).toBeInTheDocument();
    expect(screen.getByText(/Alt\+Shift\+P/)).toBeInTheDocument();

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
    fireEvent.click(screen.getByRole('button', { name: /Details/i }));
    expect(screen.getByText('768 conversation turns (205 internal records not sent)')).toBeInTheDocument();
  });
});
