import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ErrorBoundary } from '@/ui/components/ErrorBoundary.jsx';

const ExplodingChild = ({ shouldThrow = true }) => {
  if (shouldThrow) {
    throw new Error('Synthetic UI crash');
  }
  return <div>Recovered</div>;
};

describe('React ErrorBoundary (Popup & FloatingPill)', () => {
  it('catches rendering errors, displays readable fallback, and copies diagnostic info', async () => {
    const spyError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });

    render(
      <ErrorBoundary surface="popup" providerId="chatgpt">
        <ExplodingChild shouldThrow={true} />
      </ErrorBoundary>
    );

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText(/PHERO popup encountered an error/i)).toBeInTheDocument();
    expect(screen.getByText('Synthetic UI crash')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Copy diagnostic info/i }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalled();
    });
    const diag = JSON.parse(writeText.mock.calls[0][0]);
    expect(diag.sourceProvider).toBe('chatgpt');
    expect(diag.errorCode).toBe('ui_render_error');
    expect(diag.errorTitle).toBe('Error');

    spyError.mockRestore();
  });

  it('renders pill fallback with Copy diagnostic info inside pill surface', () => {
    const spyError = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary surface="pill" providerId="claude">
        <ExplodingChild shouldThrow={true} />
      </ErrorBoundary>
    );
    expect(screen.getByText(/PHERO floating button encountered an error/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy diagnostic info/i })).toBeInTheDocument();
    spyError.mockRestore();
  });
});
