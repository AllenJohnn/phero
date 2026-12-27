import React from 'react';
import { AlertIcon, CopyIcon } from '../icons/index.jsx';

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
    <div className="pt-1 border-t border-[#1E1E22] space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onToggleSelectorHealth}
          aria-expanded={showSelectorHealth}
          className="text-[11px] font-medium text-[#A1A1AA] hover:text-[#F4F4F6] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded px-1 py-0.5"
        >
          {showSelectorHealth ? '▾ Selector health' : '▸ Selector health'}
        </button>
        <div className="flex items-center gap-2">
          {process.env.NODE_ENV !== 'production' && (
            <button
              type="button"
              onClick={onRecordSample}
              className="text-[10px] font-medium text-[#A1A1AA] hover:text-[#F4F4F6] underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded px-0.5"
            >
              {recordedSample ? 'Sample saved' : 'Record sample'}
            </button>
          )}
          <button
            type="button"
            onClick={onCopyDiagnostics}
            className="inline-flex items-center gap-1 text-[10px] font-medium text-[#A1A1AA] hover:text-[#F4F4F6] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded px-1 py-0.5"
          >
            <CopyIcon size={10} />
            <span>{copiedDiag ? 'Diagnostic info copied' : 'Copy diagnostic info'}</span>
          </button>
        </div>
      </div>

      {showSelectorHealth && (
        <div
          className="p-2 rounded bg-[#111113] border border-[#232326] text-[10px] font-mono text-[#D4D4D8] space-y-1"
          role="region"
          aria-label="Selector health results"
        >
          {checkingHealth ? (
            <div className="text-[#A1A1AA]">Checking selectors...</div>
          ) : selectorHealth?.lines ? (
            <pre className="whitespace-pre-wrap leading-relaxed">{selectorHealth.lines.join('\n')}</pre>
          ) : (
            <div className="text-[#A1A1AA]">No results yet.</div>
          )}
          <button
            type="button"
            onClick={onRunSelectorHealthCheck}
            disabled={checkingHealth}
            className="text-[10px] font-sans font-medium text-[#3B82F6] hover:underline cursor-pointer disabled:opacity-50"
          >
            Re-check
          </button>
        </div>
      )}
    </div>

    {errorInfo && (
      <div
        className="mt-2 text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 p-2.5 rounded-lg leading-snug space-y-1.5"
        role="alert"
      >
        <div className="flex items-start gap-1.5">
          <AlertIcon size={13} className="shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-rose-200">{errorInfo.title}</div>
            <div>{errorInfo.message}</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {errorInfo.code === 'ENDPOINT_CHANGED' && (
            <button
              type="button"
              onClick={onOpenImport}
              className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-200 hover:text-white underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
            >
              <span>Import from export</span>
            </button>
          )}
          <button
            type="button"
            onClick={onCopyDiagnostics}
            className="inline-flex items-center gap-1 text-[10px] font-medium text-rose-200 hover:text-white underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
          >
            <CopyIcon size={11} />
            <span>{copiedDiag ? 'Diagnostic info copied' : 'Copy diagnostic info'}</span>
          </button>
        </div>
      </div>
    )}

    {warningMessage && (
      <div
        className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 p-2 rounded-lg leading-snug"
        role="status"
      >
        <AlertIcon size={13} className="shrink-0 mt-0.5" />
        <span>{warningMessage}</span>
      </div>
    )}
  </>
);
