import React from 'react';
import {
  ClaudeLogo,
  ChatGPTLogo,
  GeminiLogo,
  TransitArrow,
  SpinnerIcon,
  CheckIcon,
  DownloadIcon,
  FileTextIcon
} from '../icons/index.jsx';
import { Button, Disclosure } from '../components/primitives.jsx';

export const PopupDestinationsList = ({
  destinations = [],
  transferring,
  capturing,
  transferSuccess,
  pendingDest,
  onSelectDestination
}) => (
  <div className="space-y-1.5">
    <div className="text-[11px] font-medium text-[var(--phero-text-secondary)] px-0.5 mb-1">
      Continue in
    </div>
    {destinations.map((destAdapter, idx) => {
      const isPrimary = idx === 0;
      return (
        <button
          key={destAdapter.id}
          type="button"
          onClick={() => onSelectDestination(destAdapter.id)}
          disabled={transferring || capturing}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-[var(--phero-r-md)] border phero-transition cursor-pointer group text-left disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)] ${
            isPrimary
              ? 'bg-[var(--phero-accent)] hover:bg-[var(--phero-accent-hover)] border-transparent text-[var(--phero-accent-text)]'
              : 'bg-[var(--phero-surface)] hover:bg-[var(--phero-surface-hover)] border-[var(--phero-border)] hover:border-[var(--phero-border-hover)] text-[var(--phero-text-primary)]'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <span className="flex items-center justify-center w-4 h-4">
              {destAdapter.id === 'claude' && <ClaudeLogo size={15} />}
              {destAdapter.id === 'chatgpt' && <ChatGPTLogo size={15} />}
              {destAdapter.id === 'gemini' && <GeminiLogo size={15} />}
            </span>
            <span className="text-xs font-semibold">
              {destAdapter.name}
            </span>
          </span>
          {transferSuccess && pendingDest === destAdapter.id ? (
            <CheckIcon size={13} className="text-emerald-300" />
          ) : (
            <TransitArrow
              size={13}
              className={isPrimary ? 'opacity-90' : 'text-[var(--phero-text-secondary)] group-hover:text-[var(--phero-text-primary)]'}
            />
          )}
        </button>
      );
    })}
  </div>
);

export const PopupExportImportRow = ({
  exportingType,
  capturing,
  onExport,
  onOpenImport,
  lastHandoff,
  recentCaptures,
  showRecents,
  onClearRecentCaptures
}) => {
  const [recentsOpen, setRecentsOpen] = React.useState(false);
  return (
    <>
      <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-[var(--phero-border)]">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => onExport('md')}
          disabled={exportingType !== null || capturing}
          aria-label="Download conversation as Markdown"
        >
          {exportingType === 'md' ? <SpinnerIcon size={12} /> : <FileTextIcon size={12} />}
          <span>Download .md</span>
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => onExport('json')}
          disabled={exportingType !== null || capturing}
          aria-label="Export conversation as JSON"
        >
          {exportingType === 'json' ? <SpinnerIcon size={12} /> : <DownloadIcon size={12} />}
          <span>Export JSON</span>
        </Button>
      </div>

      <Button
        variant="secondary"
        size="sm"
        onClick={onOpenImport}
        className="w-full"
      >
        Import conversation (.md / .json / .zip)
      </Button>

      {lastHandoff && (
        <div className="px-2.5 py-1.5 rounded-[var(--phero-r-sm)] bg-[var(--phero-card)] border border-[var(--phero-border)] text-[10px] text-[var(--phero-text-secondary)] flex items-center justify-between">
          <span>
            Last handoff: <strong className="text-[var(--phero-text-primary)]">{lastHandoff.provider}</strong>
          </span>
          <span>{lastHandoff.status}</span>
        </div>
      )}

      {showRecents && recentCaptures.length > 0 && (
        <Disclosure
          label={`Recent captures (${recentCaptures.length})`}
          open={recentsOpen}
          onToggle={() => setRecentsOpen(prev => !prev)}
          className="px-2.5 py-1.5 rounded-[var(--phero-r-sm)] bg-[var(--phero-card)] border border-[var(--phero-border)]"
        >
          <div className="space-y-1 text-[10px] text-[var(--phero-text-secondary)]">
            {recentCaptures.slice(0, 5).map((r, i) => (
              <div key={i} className="flex items-center justify-between gap-2 truncate">
                <span className="truncate text-[var(--phero-text-primary)]">{r.title}</span>
                <span className="shrink-0">{r.messageCount} · {r.completeness}</span>
              </div>
            ))}
            <button
              type="button"
              onClick={onClearRecentCaptures}
              className="text-[10px] font-medium text-[var(--phero-danger-text)] hover:underline cursor-pointer"
            >
              Clear recent captures
            </button>
          </div>
        </Disclosure>
      )}
    </>
  );
};
