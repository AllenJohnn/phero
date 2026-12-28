import React from 'react';
import { AlertIcon, CopyIcon } from '../icons/index.jsx';
import { Button, Disclosure, Toast } from '../components/primitives.jsx';

function sanitizeErrorMessage(msg = '') {
  const firstLine = String(msg).split(/\r?\n/)[0].trim();
  return firstLine.replace(/\s+at\s+\S+:\d+:\d+.*$/i, '').slice(0, 220) || 'Something went wrong.';
}

export const PopupDiagnosticsBar = ({
  showSelectorHealth,
  onToggleSelectorHealth,
  checkingHealth,
  selectorHealth,
  onRunSelectorHealthCheck,
  recordedSample,
  onRecordSample,
  copiedDiag,
  onCopyDiagnostics,
  errorInfo,
  onOpenImport,
  warningMessage
}) => (
  <>
    <div className="pt-2 border-t border-[var(--phero-border)] space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Disclosure
          label="Selector health"
          open={showSelectorHealth}
          onToggle={onToggleSelectorHealth}
        >
          <div
            className="p-2 rounded-[var(--phero-r-sm)] bg-[var(--phero-surface)] border border-[var(--phero-border)] text-[10px] font-mono text-[var(--phero-text-primary)] space-y-1"
            role="region"
            aria-label="Selector health results"
          >
            {checkingHealth ? (
              <div className="text-[var(--phero-text-secondary)]">Checking selectors...</div>
            ) : selectorHealth?.lines ? (
              <pre className="whitespace-pre-wrap leading-relaxed">{selectorHealth.lines.join('\n')}</pre>
            ) : (
              <div className="text-[var(--phero-text-secondary)]">No results yet.</div>
            )}
            <button
              type="button"
              onClick={onRunSelectorHealthCheck}
              disabled={checkingHealth}
              className="text-[10px] font-sans font-medium text-[var(--phero-focus-ring)] hover:underline cursor-pointer disabled:opacity-50"
            >
              Re-check
            </button>
          </div>
        </Disclosure>
        <div className="flex items-center gap-1.5 shrink-0 self-start">
          {process.env.NODE_ENV !== 'production' && (
            <button
              type="button"
              onClick={onRecordSample}
              className="text-[10px] font-medium text-[var(--phero-text-secondary)] hover:text-[var(--phero-text-primary)] underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)] rounded px-0.5"
            >
              {recordedSample ? 'Sample saved' : 'Record sample'}
            </button>
          )}
          <Button variant="ghost" size="sm" onClick={onCopyDiagnostics} className="text-[10px] px-1.5 py-0.5">
            <CopyIcon size={10} />
            <span>{copiedDiag ? 'Diagnostic info copied' : 'Copy diagnostic info'}</span>
          </Button>
        </div>
      </div>
    </div>

    {errorInfo && (
      <Toast tone="danger" role="alert" className="mt-2 space-y-1.5">
        <div className="flex items-start gap-1.5">
          <AlertIcon size={13} className="shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">{errorInfo.title}</div>
            <div>{sanitizeErrorMessage(errorInfo.message)}</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {errorInfo.code === 'ENDPOINT_CHANGED' && (
            <Button variant="warn" size="sm" onClick={onOpenImport}>
              Import from export
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={onCopyDiagnostics}>
            <CopyIcon size={11} />
            <span>{copiedDiag ? 'Diagnostic info copied' : 'Copy diagnostics'}</span>
          </Button>
        </div>
      </Toast>
    )}

    {warningMessage && (
      <Toast tone="warn" role="status" className="mt-2 flex items-start gap-1.5">
        <AlertIcon size={13} className="shrink-0 mt-0.5" />
        <span>{warningMessage}</span>
      </Toast>
    )}
  </>
);
