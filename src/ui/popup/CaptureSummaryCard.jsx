import React, { useState } from 'react';
import { AlertIcon, CheckIcon, SpinnerIcon, TransitArrow, CopyIcon } from '../icons/index.jsx';
import { formatReasonCodePlainEnglish } from './error-helper.js';

function formatBytes(bytes = 0) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function formatShortDate(ms) {
  if (!ms) return null;
  try {
    return new Date(ms).toISOString().slice(0, 10);
  } catch {
    return null;
  }
}

export const CaptureSummaryCard = ({
  summary,
  destinationName,
  deliveryMode,
  onChangeDeliveryMode,
  largeChatStrategy = 'all',
  onChangeLargeChatStrategy,
  excludeOldestCount = 0,
  onChangeExcludeOldestCount,
  onConfirmSend,
  onRetryCapture,
  onCancel,
  sending = false
}) => {
  const [showChecks, setShowChecks] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);

  const completeness = summary?.completeness || (summary?.isComplete ? 'COMPLETE' : 'PARTIAL');
  const isComplete = completeness === 'COMPLETE';
  const isUnknown = completeness === 'UNKNOWN';
  const isPartial = !isComplete;
  const stats = summary?.stats || {};
  const roleCounts = summary?.roleCounts || stats.roleCounts || null;
  const checks = Array.isArray(summary?.verification?.checks) ? summary.verification.checks : [];
  const altVersions = summary?.alternateVersionsCount ?? 0;
  const reasonText = isPartial && summary?.reasonCode ? formatReasonCodePlainEnglish(summary.reasonCode) : null;
  const durationLabel = formatDuration(summary?.elapsedMs);
  const startDate = formatShortDate(summary?.dateRange?.start);
  const endDate = formatShortDate(summary?.dateRange?.end);
  const dateRangeLabel = startDate && endDate ? (startDate === endDate ? startDate : `${startDate} – ${endDate}`) : null;
  const totalMsgCount = stats.messages ?? 0;
  const visibleMsgCount = roleCounts
    ? ((roleCounts.user ?? 0) + (roleCounts.assistant ?? 0))
    : totalMsgCount;
  const approxTokens = Math.max(1, Math.round((summary?.totalBytes || 0) / 4));

  const warnings = Array.isArray(summary?.warnings) && summary.warnings.length > 0
    ? summary.warnings
    : summary?.warning
    ? [summary.warning]
    : [];

  const handleCopyReport = async () => {
    if (!summary?.verificationReport) return;
    try {
      await navigator.clipboard?.writeText(JSON.stringify(summary.verificationReport, null, 2));
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2000);
    } catch {}
  };

  const badgeClasses = isComplete
    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
    : isUnknown
    ? 'bg-zinc-500/20 text-zinc-200 border border-zinc-500/40'
    : 'bg-amber-500/15 text-amber-300 border border-amber-500/30';

  return (
    <div className="p-3 rounded-lg bg-[#141416] border border-[#232326] space-y-2.5" aria-live="polite">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[#F4F4F6] truncate">
            {summary?.title || 'Captured Conversation'}
          </div>
          <div className="text-[11px] text-[#A1A1AA] mt-0.5">
            Ready to transfer to {destinationName}
            {summary?.method ? ` · ${summary.method}` : ''}
            {durationLabel ? ` · ${durationLabel}` : ''}
          </div>
          {dateRangeLabel && (
            <div className="text-[10px] text-[#9494A3] mt-0.5">{dateRangeLabel}</div>
          )}
        </div>
        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold shrink-0 ${badgeClasses}`}>
          {isComplete ? <CheckIcon size={11} /> : <AlertIcon size={11} />}
          <span>{completeness}</span>
        </span>
      </div>

      <dl className="grid grid-cols-2 gap-1.5 text-[11px]">
        <div className="px-2 py-1 rounded bg-[#09090B] border border-[#1E1E22]">
          <dt className="text-[#9494A3]">Messages</dt>
          <dd className="text-[#F4F4F6] font-medium">{visibleMsgCount}</dd>
          {roleCounts && (
            <div className="text-[10px] text-[#9494A3]">
              {visibleMsgCount} visible: {roleCounts.user ?? 0} user, {roleCounts.assistant ?? 0} assistant
            </div>
          )}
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

      {roleCounts && (
        <div className="px-2 py-1.5 rounded bg-[#09090B] border border-[#1E1E22] text-[10px] text-[#A1A1AA] space-y-1">
          <div className="flex items-center justify-between text-[#D4D4D8] font-medium">
            <span>What gets sent</span>
            <span>~{approxTokens.toLocaleString()} tokens (estimate)</span>
          </div>
          <div className="flex flex-wrap gap-x-2 gap-y-0.5">
            <span>Hidden: <strong className="text-[#F4F4F6]">{roleCounts.hidden ?? 0}</strong></span>
            <span>Tool: <strong className="text-[#F4F4F6]">{roleCounts.tool ?? 0}</strong></span>
            <span>System: <strong className="text-[#F4F4F6]">{roleCounts.system ?? 0}</strong></span>
            {(roleCounts.other ?? 0) > 0 && (
              <span>Other: <strong className="text-[#F4F4F6]">{roleCounts.other}</strong></span>
            )}
          </div>
          {totalMsgCount > 2 && onChangeExcludeOldestCount && (
            <label className="flex items-center justify-between gap-2 pt-1 border-t border-[#1E1E22] text-[10px] text-[#A1A1AA]">
              <span>Exclude oldest messages</span>
              <input
                type="number"
                min={0}
                max={Math.max(0, totalMsgCount - 1)}
                value={excludeOldestCount}
                aria-label="Exclude oldest N messages"
                onChange={e => {
                  const n = Math.max(0, Math.min(totalMsgCount - 1, Math.floor(Number(e.target.value) || 0)));
                  onChangeExcludeOldestCount(n);
                }}
                className="w-16 px-1.5 py-0.5 rounded bg-[#141416] border border-[#232326] text-[11px] text-[#F4F4F6] text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
              />
            </label>
          )}
          {excludeOldestCount > 0 && (
            <div className="text-[10px] text-amber-300">
              Sending {Math.max(1, totalMsgCount - excludeOldestCount)} of {totalMsgCount} messages
            </div>
          )}
        </div>
      )}

      {altVersions > 0 && (
        <div className="text-[10px] text-[#A1A1AA] px-0.5">
          Active branch only ({altVersions} alternate {altVersions === 1 ? 'answer' : 'answers'} skipped)
        </div>
      )}

      {(checks.length > 0 || summary?.verificationReport) && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            {checks.length > 0 && (
              <button
                type="button"
                onClick={() => setShowChecks(prev => !prev)}
                aria-expanded={showChecks}
                className="text-[11px] font-medium text-[#A1A1AA] hover:text-[#F4F4F6] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded px-0.5"
              >
                {showChecks ? '▾ How we verified this' : '▸ How we verified this'}
              </button>
            )}
            {summary?.verificationReport && (
              <button
                type="button"
                onClick={handleCopyReport}
                className="inline-flex items-center gap-1 text-[10px] font-medium text-[#A1A1AA] hover:text-[#F4F4F6] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded px-1 py-0.5"
              >
                <CopyIcon size={10} />
                <span>{copiedReport ? 'Report copied' : 'Copy verification report'}</span>
              </button>
            )}
          </div>
          {showChecks && (
            <ul className="p-2 rounded bg-[#09090B] border border-[#1E1E22] space-y-1 text-[10px]">
              {checks.map(chk => (
                <li key={chk.id} className="flex items-start gap-1.5">
                  <span className={chk.status === 'pass' ? 'text-emerald-400' : (chk.status === 'fail' || chk.status === 'warning') ? 'text-amber-400' : 'text-zinc-400'}>
                    {chk.status === 'pass' ? '✓' : chk.status === 'warning' ? '⚠' : chk.status === 'fail' ? '✕' : '?'}
                  </span>
                  <span className="text-[#D4D4D8]">
                    <strong>{chk.id}</strong>{chk.status === 'warning' ? ' (warning)' : ''}: {chk.detail}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {(reasonText || warnings.length > 0) && (
        <div className="p-2 rounded bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-300 space-y-1">
          {reasonText && (
            <div className="flex items-start gap-1.5 font-medium">
              <AlertIcon size={12} className="shrink-0 mt-0.5" />
              <span>{reasonText}</span>
            </div>
          )}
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

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#1E1E22]">
        <button
          type="button"
          onClick={onCancel}
          disabled={sending}
          className="px-2.5 py-1.5 rounded-md text-xs font-medium text-[#A1A1AA] hover:text-[#F4F4F6] hover:bg-[#18181B] border border-[#232326] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] cursor-pointer disabled:opacity-50"
        >
          Back
        </button>
        {isPartial && onRetryCapture && (
          <button
            type="button"
            onClick={onRetryCapture}
            disabled={sending}
            className="px-2.5 py-1.5 rounded-md text-xs font-medium text-[#F4F4F6] bg-[#18181B] hover:bg-[#27272A] border border-[#36363A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] cursor-pointer disabled:opacity-50"
          >
            Retry full capture
          </button>
        )}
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
              <span>{isPartial ? `Continue anyway (${totalMsgCount} messages)` : `Continue in ${destinationName}`}</span>
              <TransitArrow size={13} />
            </>
          )}
        </button>
      </div>
    </div>
  );
};
