import React from 'react';
import { SpinnerIcon } from '../icons/index.jsx';

function formatElapsed(elapsedMs = 0) {
  const totalSeconds = Math.max(0, Math.round(elapsedMs / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export const CaptureProgressPanel = ({ progress = {}, destinationName = 'destination', onCancel }) => {
  const method = progress.method || 'API';
  const messagesCaptured = progress.messagesCaptured ?? 0;
  const elapsed = formatElapsed(progress.elapsed ?? 0);
  const phaseText =
    progress.phase === 'pages'
      ? `Fetching history pages (${progress.pagesFetched || 1})…`
      : method === 'DOM'
      ? 'Scrolling conversation history…'
      : 'Capturing full conversation…';

  return (
    <div
      className="p-3 rounded-lg bg-[#141416] border border-[#232326] space-y-2.5"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <SpinnerIcon size={14} className="text-[#3B82F6] shrink-0" />
          <span className="text-xs font-medium text-[#F4F4F6] truncate">
            {phaseText}
          </span>
        </div>
        <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-[#18181B] border border-[#27272A] text-[#A1A1AA]">
          {method}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 text-[11px] text-[#A1A1AA]">
        <div className="px-2 py-1.5 rounded bg-[#09090B] border border-[#1E1E22]">
          <div className="text-[10px] text-[#9494A3]">Messages captured</div>
          <div className="text-xs font-semibold text-[#F4F4F6]">{messagesCaptured}</div>
        </div>
        <div className="px-2 py-1.5 rounded bg-[#09090B] border border-[#1E1E22]">
          <div className="text-[10px] text-[#9494A3]">Elapsed</div>
          <div className="text-xs font-semibold text-[#F4F4F6]">{elapsed}</div>
        </div>
        {typeof progress.pagesFetched === 'number' && progress.pagesFetched > 0 && (
          <div className="col-span-2 px-2 py-1 rounded bg-[#09090B] border border-[#1E1E22] flex items-center justify-between">
            <span className="text-[10px] text-[#9494A3]">Pages fetched</span>
            <span className="text-[11px] font-semibold text-[#F4F4F6]">{progress.pagesFetched}</span>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between pt-1">
        <span className="text-[11px] text-[#A1A1AA]">Target: {destinationName}</span>
        <button
          type="button"
          onClick={onCancel}
          className="px-2.5 py-1 rounded-md text-xs font-medium bg-[#18181B] hover:bg-[#27272A] text-[#F4F4F6] border border-[#36363A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] transition-colors cursor-pointer"
        >
          Cancel
        </button>
      </div>
    </div>
  );
};
