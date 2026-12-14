import React from 'react';
import { AlertIcon, CheckIcon, SpinnerIcon, TransitArrow } from '../icons/index.jsx';

function formatBytes(bytes = 0) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const CaptureSummaryCard = ({
  summary,
  destinationName,
  deliveryMode,
  onChangeDeliveryMode,
  largeChatStrategy = 'all',
  onChangeLargeChatStrategy,
  onConfirmSend,
  onCancel,
  sending = false
}) => {
  const completeness = summary?.completeness || (summary?.isComplete ? 'COMPLETE' : 'PARTIAL');
  const isPartial = completeness !== 'COMPLETE';
  const stats = summary?.stats || {};
  const warnings = Array.isArray(summary?.warnings) && summary.warnings.length > 0
    ? summary.warnings
    : summary?.warning
    ? [summary.warning]
    : [];

  return (
    <div className="p-3 rounded-lg bg-[#141416] border border-[#232326] space-y-2.5" aria-live="polite">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[#F4F4F6] truncate">
            {summary?.title || 'Captured Conversation'}
          </div>
          <div className="text-[11px] text-[#A1A1AA] mt-0.5">
            Ready to transfer to {destinationName}
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold shrink-0 ${
            isPartial
              ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
              : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
          }`}
        >
          {isPartial ? <AlertIcon size={11} /> : <CheckIcon size={11} />}
          <span>{completeness}</span>
        </span>
      </div>

      <dl className="grid grid-cols-2 gap-1.5 text-[11px]">
        <div className="px-2 py-1 rounded bg-[#09090B] border border-[#1E1E22]">
          <dt className="text-[#9494A3]">Messages</dt>
          <dd className="text-[#F4F4F6] font-medium">{stats.messages ?? 0}</dd>
        </div>
        <div className="px-2 py-1 rounded bg-[#09090B] border border-[#1E1E22]">
          <dt className="text-[#9494A3]">Code blocks</dt>
          <dd className="text-[#F4F4F6] font-medium">{stats.codeBlocks ?? 0}</dd>
        </div>
        <div className="px-2 py-1 rounded bg-[#09090B] border border-[#1E1E22]">
          <dt className="text-[#9494A3]">Estimated size</dt>
          <dd className="text-[#F4F4F6] font-medium">
            {formatBytes(summary?.totalBytes)} ({summary?.partCount || 1} {(summary?.partCount || 1) === 1 ? 'part' : 'parts'})
          </dd>
        </div>
        <div className="px-2 py-1 rounded bg-[#09090B] border border-[#1E1E22]">
          <dt className="text-[#9494A3]">Media &amp; branches</dt>
          <dd className="text-[#F4F4F6] font-medium">
            {(stats.images || 0) + (stats.files || 0)} files
            {summary?.branchInfo && summary.branchInfo.alternateCount > 0
              ? ` · Branch ${summary.branchInfo.exportedBranchIndex}/${summary.branchInfo.totalBranches} (${summary.branchInfo.alternateCount} ${summary.branchInfo.alternateCount === 1 ? 'alternate' : 'alternates'})`
              : stats.branches > 1
                ? ` · ${stats.branches} branches`
                : ''}
          </dd>
        </div>
      </dl>

      {warnings.length > 0 && (
        <div className="p-2 rounded bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-300 space-y-1">
          {warnings.map((w, idx) => (
            <div key={idx} className="flex items-start gap-1.5">
              <AlertIcon size={12} className="shrink-0 mt-0.5" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {summary?.isVeryLarge && (
        <div
          className="p-2 rounded bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 space-y-1.5"
          role="radiogroup"
          aria-label="Very large chat options"
        >
          <div className="flex items-start gap-1.5 font-medium text-amber-300">
            <AlertIcon size={12} className="shrink-0 mt-0.5" />
            <span>
              Very large chat ({formatBytes(summary.totalBytes)}, {summary.partCount} parts)
            </span>
          </div>
          <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-[#F4F4F6]">
            <input
              type="radio"
              name="phero-large-chat-strategy"
              checked={largeChatStrategy !== 'outline'}
              onChange={() => onChangeLargeChatStrategy?.('all')}
              className="accent-[#3B82F6]"
            />
            <span>Send all parts</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-[#F4F4F6]">
            <input
              type="radio"
              name="phero-large-chat-strategy"
              checked={largeChatStrategy === 'outline'}
              onChange={() => onChangeLargeChatStrategy?.('outline')}
              className="accent-[#3B82F6]"
            />
            <span>
              Send recent {summary.recentMessagesCount || 20} messages + outline of older ones
            </span>
          </label>
        </div>
      )}

      <div className="space-y-1">
        <div className="text-[11px] font-medium text-[#A1A1AA]">Delivery method</div>
        <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Delivery method">
          <button
            type="button"
            role="radio"
            aria-checked={deliveryMode === 'file'}
            onClick={() => onChangeDeliveryMode('file')}
            className={`px-2 py-1.5 rounded-md text-[11px] font-medium border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] ${
              deliveryMode === 'file'
                ? 'bg-[#3B82F6]/20 border-[#3B82F6] text-[#F4F4F6]'
                : 'bg-[#09090B] border-[#232326] text-[#A1A1AA] hover:text-[#F4F4F6]'
            }`}
          >
            Attach as .md file
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={deliveryMode === 'text'}
            disabled={summary?.canInlineText === false}
            title={summary?.canInlineText === false ? 'Too large for inline paste; use .md file attachment' : ''}
            onClick={() => onChangeDeliveryMode('text')}
            className={`px-2 py-1.5 rounded-md text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] ${
              deliveryMode === 'text'
                ? 'bg-[#3B82F6]/20 border-[#3B82F6] text-[#F4F4F6]'
                : 'bg-[#09090B] border-[#232326] text-[#A1A1AA] hover:text-[#F4F4F6]'
            }`}
          >
            Paste as text
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#1E1E22]">
        <button
          type="button"
          onClick={onCancel}
          disabled={sending}
          className="px-2.5 py-1.5 rounded-md text-xs font-medium text-[#A1A1AA] hover:text-[#F4F4F6] hover:bg-[#18181B] border border-[#232326] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] cursor-pointer disabled:opacity-50"
        >
          Back
        </button>
        <button
          type="button"
          onClick={onConfirmSend}
          disabled={sending}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] ${
            isPartial
              ? 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40'
              : 'bg-[#3B82F6] hover:bg-[#2563EB] text-white border border-transparent'
          }`}
        >
          {sending ? (
            <>
              <SpinnerIcon size={13} />
              <span>Opening {destinationName}…</span>
            </>
          ) : (
            <>
              <span>{isPartial ? 'Send anyway' : `Continue in ${destinationName}`}</span>
              <TransitArrow size={13} />
            </>
          )}
        </button>
      </div>
    </div>
  );
};
