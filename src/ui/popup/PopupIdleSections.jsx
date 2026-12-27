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

export const PopupDestinationsList = ({
  destinations = [],
  transferring,
  capturing,
  transferSuccess,
  pendingDest,
  onSelectDestination
}) => (
  <div className="space-y-1.5">
    <div className="text-[11px] font-medium text-[#A1A1AA] px-0.5 mb-1">
      Continue in
    </div>
    {destinations.map(destAdapter => (
      <button
        key={destAdapter.id}
        type="button"
        onClick={() => onSelectDestination(destAdapter.id)}
        disabled={transferring || capturing}
        className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg bg-[#111113] border border-[#232326] hover:bg-[#18181B] hover:border-[#36363A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] transition-all duration-150 cursor-pointer group text-left"
      >
        <div className="flex items-center gap-2.5">
          <div className="flex items-center justify-center w-4 h-4">
            {destAdapter.id === 'claude' && <ClaudeLogo size={15} />}
            {destAdapter.id === 'chatgpt' && <ChatGPTLogo size={15} />}
            {destAdapter.id === 'gemini' && <GeminiLogo size={15} />}
          </div>
          <span className="text-xs font-medium text-[#F4F4F6]">
            {destAdapter.name}
          </span>
        </div>
        {transferSuccess && pendingDest === destAdapter.id ? (
          <CheckIcon size={13} className="text-[#10A37F]" />
        ) : (
          <TransitArrow
            size={13}
            className="text-[#A1A1AA] group-hover:text-[#F4F4F6] group-hover:translate-x-0.5 transition-all duration-150"
          />
        )}
      </button>
    ))}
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
}) => (
  <>
    <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[#1E1E22]">
      <button
        type="button"
        onClick={() => onExport('md')}
        disabled={exportingType !== null || capturing}
        aria-label="Download conversation as Markdown"
        className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#111113] hover:bg-[#18181B] border border-[#232326] text-[11px] font-medium text-[#E4E4E7] disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] transition-colors"
      >
        {exportingType === 'md' ? <SpinnerIcon size={12} className="text-[#3B82F6]" /> : <FileTextIcon size={12} />}
        <span>Download .md</span>
      </button>
      <button
        type="button"
        onClick={() => onExport('json')}
        disabled={exportingType !== null || capturing}
        aria-label="Export conversation as JSON"
        className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#111113] hover:bg-[#18181B] border border-[#232326] text-[11px] font-medium text-[#E4E4E7] disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] transition-colors"
      >
        {exportingType === 'json' ? <SpinnerIcon size={12} className="text-[#3B82F6]" /> : <DownloadIcon size={12} />}
        <span>Export JSON</span>
      </button>
    </div>

    <button
      type="button"
      onClick={onOpenImport}
      className="w-full px-2.5 py-1.5 rounded-md bg-[#111113] hover:bg-[#18181B] border border-[#232326] text-[11px] font-medium text-[#E4E4E7] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] transition-colors"
    >
      Import conversation (.md / .json / .zip)
    </button>

    {lastHandoff && (
      <div className="px-2 py-1 rounded bg-[#141416] border border-[#1E1E22] text-[10px] text-[#A1A1AA] flex items-center justify-between">
        <span>Last handoff: <strong className="text-[#F4F4F6]">{lastHandoff.provider}</strong></span>
        <span>{lastHandoff.status}</span>
      </div>
    )}

    {showRecents && recentCaptures.length > 0 && (
      <details className="px-2 py-1 rounded bg-[#141416] border border-[#1E1E22] text-[10px] text-[#A1A1AA]">
        <summary className="cursor-pointer font-medium text-[#D4D4D8] flex items-center justify-between">
          <span>Recent captures ({recentCaptures.length})</span>
        </summary>
        <div className="mt-1 space-y-1">
          {recentCaptures.slice(0, 5).map((r, i) => (
            <div key={i} className="flex items-center justify-between gap-2 truncate">
              <span className="truncate text-[#F4F4F6]">{r.title}</span>
              <span className="shrink-0">{r.messageCount} · {r.completeness}</span>
            </div>
          ))}
          <button
            type="button"
            onClick={onClearRecentCaptures}
            className="text-[10px] text-rose-300 hover:underline cursor-pointer"
          >
            Clear recent captures
          </button>
        </div>
      </details>
    )}
  </>
);
