import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { CaptureSummaryCard } from '@/ui/popup/CaptureSummaryCard.jsx';
import { CaptureProgressPanel } from '@/ui/popup/CaptureProgressPanel.jsx';
import { OptionsPanel } from '@/ui/popup/OptionsPanel.jsx';
import { ImportPanel } from '@/ui/popup/ImportPanel.jsx';
import { FloatingPill } from '@/ui/floating-action/FloatingPill.jsx';
import { formatActionableError } from '@/ui/popup/error-helper.js';

function assertNoGarbageStrings(container) {
  const text = container.textContent || '';
  expect(text).not.toMatch(/\bundefined\b/);
  expect(text).not.toMatch(/\bnull\b/);
  expect(text).not.toMatch(/\bNaN\b/);
}

describe('Popup & Pill empty/missing data resilience + pluralization (v0.9.0)', () => {
  it('renders every popup/pill surface cleanly with empty or missing data (no undefined/null/NaN)', () => {
    const c1 = render(
      <CaptureSummaryCard
        summary={{ stats: { messages: 1 }, totalBytes: NaN, partCount: 1 }}
        destinationName={undefined}
        deliveryMode="file"
        onChangeDeliveryMode={() => {}}
        onConfirmSend={() => {}}
        onCancel={() => {}}
      />
    );
    assertNoGarbageStrings(c1.container);
    expect(c1.container.textContent).toContain('1 message');
    expect(c1.container.textContent).toContain('1 part');
    expect(c1.container.textContent).not.toContain('1 messages');
    expect(c1.container.textContent).not.toContain('1 parts');

    const c2 = render(<CaptureProgressPanel progress={{}} onCancel={() => {}} />);
    assertNoGarbageStrings(c2.container);

    const c3 = render(<OptionsPanel settings={{}} onUpdateSettings={() => {}} onClose={() => {}} />);
    assertNoGarbageStrings(c3.container);

    const c4 = render(<ImportPanel onClose={() => {}} />);
    assertNoGarbageStrings(c4.container);

    const c5 = render(<FloatingPill sourceProvider="chatgpt" />);
    assertNoGarbageStrings(c5.container);

    const err = formatActionableError(undefined);
    expect(`${err.title} ${err.message}`).not.toMatch(/undefined|null|NaN/);
  });
});
