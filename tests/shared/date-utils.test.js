import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { normalizeTimestampToMs, formatShortDate } from '../../src/shared/date-utils.js';
import { CaptureSummaryCard } from '../../src/ui/popup/CaptureSummaryCard.jsx';

describe('date-utils timestamp normalization (v0.7.4)', () => {
  it('normalizes seconds (< 1e11) to milliseconds and leaves ms timestamps unchanged', () => {
    expect(normalizeTimestampToMs(1788072736)).toBe(1788072736000);
    expect(normalizeTimestampToMs(1788072736000)).toBe(1788072736000);
    expect(normalizeTimestampToMs(0)).toBeNull();
    expect(normalizeTimestampToMs(-100)).toBeNull();
    expect(normalizeTimestampToMs(NaN)).toBeNull();
    expect(normalizeTimestampToMs(null)).toBeNull();
  });

  it('formats both seconds and milliseconds timestamps to the real YYYY-MM-DD date (never 1970-01-21)', () => {
    const secDate = formatShortDate(1788072736);
    const msDate = formatShortDate(1788072736000);
    expect(secDate).toBe('2026-08-30');
    expect(msDate).toBe('2026-08-30');
    expect(secDate).not.toBe('1970-01-21');
    expect(formatShortDate('2026-10-01T12:00:00.000Z')).toBe('2026-10-01');
    expect(formatShortDate(null)).toBeNull();
  });

  it('CaptureSummaryCard renders the newest message date properly for seconds and ms timestamps', () => {
    const baseSummary = {
      title: 'Date Fix Chat',
      completeness: 'COMPLETE',
      stats: { messages: 2, codeBlocks: 0, images: 0, files: 0, branches: 0 },
      totalBytes: 512,
      partCount: 1,
      method: 'API'
    };

    const { rerender } = render(
      React.createElement(CaptureSummaryCard, {
        summary: { ...baseSummary, dateRange: { start: 1730000000, end: 1788072736 } },
        destinationName: 'Claude',
        deliveryMode: 'file',
        onChangeDeliveryMode: () => {},
        onConfirmSend: () => {},
        onCancel: () => {}
      })
    );
    expect(screen.getByText(/2026-08-30/)).toBeInTheDocument();
    expect(screen.queryByText(/1970-01-21/)).not.toBeInTheDocument();

    rerender(
      React.createElement(CaptureSummaryCard, {
        summary: { ...baseSummary, dateRange: { start: 1730000000000, end: 1788072736000 } },
        destinationName: 'Claude',
        deliveryMode: 'file',
        onChangeDeliveryMode: () => {},
        onConfirmSend: () => {},
        onCancel: () => {}
      })
    );
    expect(screen.getByText(/2026-08-30/)).toBeInTheDocument();
    expect(screen.queryByText(/1970-01-21/)).not.toBeInTheDocument();
  });
});
