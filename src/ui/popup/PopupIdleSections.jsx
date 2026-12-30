import React from 'react';
import {
  ClaudeLogo,
  ChatGPTLogo,
  GeminiLogo,
  TransitArrow,
  CheckIcon
} from '../icons/index.jsx';

export const PopupDestinationsList = ({
  destinations = [],
  transferring,
  capturing,
  transferSuccess,
  pendingDest,
  defaultDestination = null,
  onSelectDestination
}) => {
  const ordered = defaultDestination
    ? [...destinations].sort((a, b) => (a.id === defaultDestination ? -1 : b.id === defaultDestination ? 1 : 0))
    : destinations;
  return (
    <div className="space-y-1.5">
      <div className="text-[11px] font-medium text-[var(--phero-text-secondary)] px-0.5 mb-1">
        Continue in
      </div>
      {ordered.map((destAdapter, idx) => {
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
                {destAdapter.id === 'chatgpt' && <ChatGPTLogo size={15} style={{ color: '#10A37F' }} />}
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
};

