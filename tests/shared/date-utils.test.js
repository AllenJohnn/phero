import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  normalizeTimestampToMs,
  formatShortDate,
  computeMessageDateRange,
  formatDateRangeLabel,
  formatDateRangeIso
} from '../../src/shared/date-utils.js';
import { CaptureSummaryCard } from '../../src/ui/popup/CaptureSummaryCard.jsx';
import { renderConversationToMarkdown } from '../../src/core/context/markdown-renderer.js';
import { buildFileAttachmentPrompt, buildContinuationPrompt } from '../../src/core/context/prompt-builder.js';
import { parseImportFile } from '../../src/core/context/import-parser.js';

describe('date-utils timestamp normalization & date-range tag (v0.8.1)', () => {
  it('normalizes seconds (< 1e11) to ms and rejects 0, negative, NaN, null, and pre-2015 placeholders', () => {
    expect(normalizeTimestampToMs(1788072736)).toBe(1788072736000);
    expect(normalizeTimestampToMs(1788072736000)).toBe(1788072736000);
    expect(normalizeTimestampToMs(1788072)).toBeNull(); // 1970-01-21 placeholder bug class
    expect(normalizeTimestampToMs(1400000000)).toBeNull(); // 2014 (< 2015)
    expect(normalizeTimestampToMs(0)).toBeNull();
    expect(normalizeTimestampToMs(-100)).toBeNull();
    expect(normalizeTimestampToMs(NaN)).toBeNull();
    expect(normalizeTimestampToMs(null)).toBeNull();
  });

  it('formats both seconds and ms timestamps to YYYY-MM-DD and rejects pre-2015 strings', () => {
    expect(formatShortDate(1788072736)).toBe('2026-08-30');
    expect(formatShortDate(1788072736000)).toBe('2026-08-30');
    expect(formatShortDate('1970-01-21T00:00:00.000Z')).toBeNull();
    expect(formatShortDate('2026-10-01T12:00:00.000Z')).toBe('2026-10-01');
    expect(formatShortDate(null)).toBeNull();
  });

  it('computes min/max across mixed ordering, mixed seconds/ms, and ignores invalid timestamps', () => {
    const range = computeMessageDateRange([
      { create_time: 1788072736000 }, // 2026-08-30 (ms, placed first)
      { create_time: null },
      { create_time: 0 },
      { create_time: 1788072 }, // 1970-01-21 placeholder
      { create_time: 1773273600 }, // 2026-03-12 (seconds, placed middle)
      { create_time: 1798588800 } // 2026-12-30 (seconds, placed last)
    ]);
    expect(formatDateRangeLabel(range)).toBe('12 Mar 2026 → 30 Dec 2026');
    expect(formatDateRangeIso(range)).toBe('2026-03-12 → 2026-12-30');
  });

  it('collapses single-day ranges to one date and returns null when all timestamps are missing', () => {
    expect(formatDateRangeLabel({ start: 1798588800, end: 1798620000 })).toBe('30 Dec 2026');
    expect(formatDateRangeIso({ start: 1798588800, end: 1798620000 })).toBe('2026-12-30');
    expect(computeMessageDateRange([{ create_time: null }, { create_time: 0 }, {}])).toBeNull();
    expect(formatDateRangeLabel(null)).toBeNull();
  });

  it('CaptureSummaryCard renders formatted date-range tag for seconds and ms and collapses same-day', () => {
    const baseSummary = {
      title: 'Date Range Chat',
      completeness: 'COMPLETE',
      stats: { messages: 2, codeBlocks: 0, images: 0, files: 0, branches: 0 },
      totalBytes: 512,
      partCount: 1,
      method: 'API'
    };

    const { rerender } = render(
      React.createElement(CaptureSummaryCard, {
        summary: { ...baseSummary, dateRange: { start: 1773273600, end: 1798588800 } },
        destinationName: 'Claude',
        deliveryMode: 'file',
        onChangeDeliveryMode: () => {},
        onConfirmSend: () => {},
        onCancel: () => {}
      })
    );
    expect(screen.getByText('12 Mar 2026 → 30 Dec 2026')).toBeInTheDocument();
    expect(screen.queryByText(/1970-01-21/)).not.toBeInTheDocument();

    rerender(
      React.createElement(CaptureSummaryCard, {
        summary: { ...baseSummary, dateRange: { start: 1798588800000, end: 1798620000000 } },
        destinationName: 'Claude',
        deliveryMode: 'file',
        onChangeDeliveryMode: () => {},
        onConfirmSend: () => {},
        onCancel: () => {}
      })
    );
    expect(screen.getByText('30 Dec 2026')).toBeInTheDocument();
  });

  it('emits date_range in markdown front matter, spans line in prompts, and round-trips through Import', async () => {
    const conv = {
      id: 'c-dr',
      title: 'Span Test',
      sourceProvider: 'chatgpt',
      messages: [
        { id: '1', role: 'user', create_time: 1773273600, content: [{ type: 'text', text: 'Start' }] },
        { id: '2', role: 'assistant', create_time: 1798588800, content: [{ type: 'text', text: 'End' }] }
      ]
    };
    const md = renderConversationToMarkdown(conv, { capturedAt: '2026-12-30T00:00:00.000Z' });
    expect(md).toContain('date_range: 2026-03-12 → 2026-12-30');

    expect(buildFileAttachmentPrompt(conv, { filenames: ['span.md'] }))
      .toContain('Conversation spans 12 Mar 2026 → 30 Dec 2026.');
    expect(buildContinuationPrompt(conv, { destinationProvider: 'claude' }))
      .toContain('Conversation spans 12 Mar 2026 → 30 Dec 2026.');

    const imported = await parseImportFile({
      name: 'span.md',
      size: md.length,
      async text() { return md; },
      async arrayBuffer() { return new TextEncoder().encode(md).buffer; }
    });
    expect(imported.dateRange).toEqual({ start: '2026-03-12', end: '2026-12-30' });
  });
});
