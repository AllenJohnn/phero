import React, { useState, memo } from 'react';
import { AlertIcon, CheckIcon, SpinnerIcon, TransitArrow, CopyIcon } from '../icons/index.jsx';
import { formatReasonCodePlainEnglish } from './error-helper.js';
import { Badge, Button, Card, Disclosure, Toast } from '../components/primitives.jsx';
import { formatShortDate } from '../../shared/date-utils.js';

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

const VERDICT_COPY = {
  COMPLETE: 'Full conversation verified and ready.',
  PARTIAL: 'Capture stopped early; some older messages may be missing.',
  UNKNOWN: 'Completeness could not be fully confirmed.'
};

export const CaptureSummaryCard = memo(function CaptureSummaryCard({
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
  onRunFullCheck,
  onDeepVerify,
  onCancelDeepVerify,
  deepVerifyState = null,
  onCancel,
  sending = false
}) {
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
  const dateLabel = formatShortDate(summary?.dateRange?.end ?? summary?.dateRange?.start);
  const totalMsgCount = stats.messages ?? 0;
  const shownMsgCount = roleCounts
    ? (roleCounts.shownTurns ?? roleCounts.visibleTurns ?? ((roleCounts.user ?? 0) + (roleCounts.assistant ?? 0)))
    : totalMsgCount;
  const visibleMsgCount = shownMsgCount;
  const renderedInMarkdown = summary?.verificationReport?.renderedInMarkdown ?? totalMsgCount;
  const totalRawCount = roleCounts?.totalRaw ?? summary?.verificationReport?.totalRaw ?? totalMsgCount;
  const toolCallsCount = roleCounts?.toolCalls ?? 0;
  const toolCount = roleCounts?.tool ?? 0;
  const hiddenCount = roleCounts?.hidden ?? 0;
  const systemCount = roleCounts?.system ?? 0;
  const emptyCount = roleCounts?.empty ?? 0;
  const internalNotSentCount = Math.max(0, totalRawCount - shownMsgCount);
  const verificationLevel = summary?.verificationLevel || summary?.verificationReport?.verificationLevel || null;
  const deepStatus = deepVerifyState?.result || summary?.verificationReport?.deepVerify || null;
  const deepRunning = Boolean(deepVerifyState?.running);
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

  const badgeTone = isComplete ? 'success' : isUnknown ? 'neutral' : 'warn';

  return (
    <Card className="space-y-2.5" aria-live="polite">
      {/* Verdict-first header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[var(--phero-text-primary)] truncate">
            {summary?.title || 'Captured Conversation'}
          </div>
          <div className="text-[11px] text-[var(--phero-text-secondary)] mt-0.5">
            {verificationLevel
              ? `${verificationLevel} (trusts server pagination flag)`
              : (VERDICT_COPY[completeness] || VERDICT_COPY.UNKNOWN)}
          </div>
          {deepStatus && (
            <div className="text-[10px] font-medium text-[var(--phero-text-secondary)] mt-0.5">
              {deepStatus.label || (
                deepStatus.status === 'verified'
                  ? 'Deep: verified'
                  : deepStatus.status === 'mismatch'
                    ? 'Deep: mismatch'
                    : 'Deep: not available'
              )}
            </div>
          )}
          <div className="text-[10px] text-[var(--phero-text-muted)] mt-0.5">
            To {destinationName}
            {summary?.method ? ` · ${summary.method}` : ''}
            {durationLabel ? ` · ${durationLabel}` : ''}
            {dateLabel ? ` · ${dateLabel}` : ''}
          </div>
        </div>
        <Badge tone={badgeTone}>
          {isComplete ? <CheckIcon size={11} /> : <AlertIcon size={11} />}
          <span>{completeness}</span>
        </Badge>
      </div>

      {/* Key counts */}
      <dl className="grid grid-cols-2 gap-1.5 text-[11px]">
        <div className="px-2 py-1.5 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)]">
          <dt className="text-[var(--phero-text-muted)]">Messages</dt>
          <dd className="text-[var(--phero-text-primary)] font-semibold">
            {shownMsgCount}
            {roleCounts && (
              <div className="text-[10px] font-normal text-[var(--phero-text-secondary)]">
                Shown: {shownMsgCount} ({roleCounts.user ?? 0} user, {roleCounts.assistant ?? 0} assistant)
              </div>
            )}
          </dd>
        </div>
        <div className="px-2 py-1.5 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)]">
          <dt className="text-[var(--phero-text-muted)]">Code blocks</dt>
          <dd className="text-[var(--phero-text-primary)] font-semibold">{stats.codeBlocks ?? 0}</dd>
        </div>
        <div className="px-2 py-1.5 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)]">
          <dt className="text-[var(--phero-text-muted)]">Estimated size</dt>
          <dd className="text-[var(--phero-text-primary)] font-medium">
            {formatBytes(summary?.totalBytes)} ({summary?.partCount || 1} {(summary?.partCount || 1) === 1 ? 'part' : 'parts'})
          </dd>
        </div>
        <div className="px-2 py-1.5 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)]">
          <dt className="text-[var(--phero-text-muted)]">Media &amp; branches</dt>
          <dd className="text-[var(--phero-text-primary)] font-medium">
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
        <div className="px-2 py-1.5 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)] text-[10px] text-[var(--phero-text-secondary)] space-y-1">
          <div className="flex items-center justify-between text-[var(--phero-text-primary)] font-medium">
            <span>What gets sent</span>
            <span>~{approxTokens.toLocaleString()} tokens (estimate)</span>
          </div>
          <div className="font-medium text-[var(--phero-text-primary)]">
            {shownMsgCount} conversation turns ({internalNotSentCount} internal records not sent)
          </div>
          <div className="flex flex-wrap gap-x-2 gap-y-0.5">
            <span>Shown: <strong className="text-[var(--phero-text-primary)]">{shownMsgCount}</strong> ({roleCounts.user ?? 0} user, {roleCounts.assistant ?? 0} assistant); not shown: tool-call <strong className="text-[var(--phero-text-primary)]">{toolCallsCount}</strong>, tool <strong className="text-[var(--phero-text-primary)]">{toolCount}</strong>, hidden <strong className="text-[var(--phero-text-primary)]">{hiddenCount}</strong>, system <strong className="text-[var(--phero-text-primary)]">{systemCount}</strong>{emptyCount > 0 && (<>, empty <strong className="text-[var(--phero-text-primary)]">{emptyCount}</strong></>)}; total raw <strong className="text-[var(--phero-text-primary)]">{totalRawCount}</strong></span>
            {(roleCounts.other ?? 0) > 0 && (
              <span>Other: <strong className="text-[var(--phero-text-primary)]">{roleCounts.other}</strong></span>
            )}
          </div>
          {totalMsgCount > 2 && onChangeExcludeOldestCount && (
            <label className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--phero-border)] text-[10px] text-[var(--phero-text-secondary)]">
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
                className="w-16 px-1.5 py-0.5 rounded bg-[var(--phero-surface)] border border-[var(--phero-border)] text-[11px] text-[var(--phero-text-primary)] text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)]"
              />
            </label>
          )}
          {excludeOldestCount > 0 && (
            <div className="text-[10px] font-medium text-[var(--phero-warn-text)]">
              Sending {Math.max(1, totalMsgCount - excludeOldestCount)} of {totalMsgCount} messages
            </div>
          )}
        </div>
      )}

      {altVersions > 0 && (
        <div className="text-[10px] text-[var(--phero-text-secondary)] px-0.5">
          Active branch only ({altVersions} alternate {altVersions === 1 ? 'answer' : 'answers'} skipped)
        </div>
      )}

      {(checks.length > 0 || summary?.verificationReport) && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            {checks.length > 0 && (
              <Disclosure
                label="Details · How we verified this"
                open={showChecks}
                onToggle={() => setShowChecks(prev => !prev)}
              >
                <ul className="p-2 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)] space-y-1 text-[10px]">
                  {renderedInMarkdown !== shownMsgCount && (
                    <li className="text-[var(--phero-text-secondary)]">
                      Rendered in markdown: <strong>{renderedInMarkdown}</strong>
                    </li>
                  )}
                  {deepStatus?.diff && (deepStatus.diff.onlyInV2?.length > 0 || deepStatus.diff.onlyInLegacy?.length > 0) && (
                    <li className="text-[var(--phero-text-secondary)]">
                      Deep diff: only-in-v2 <strong>{deepStatus.diff.onlyInV2?.length ?? 0}</strong>, only-in-legacy <strong>{deepStatus.diff.onlyInLegacy?.length ?? 0}</strong>
                    </li>
                  )}
                  {checks.map(chk => (
                    <li key={chk.id} className="flex items-start gap-1.5">
                      <span
                        className={
                          chk.status === 'pass'
                            ? 'text-[var(--phero-success-border)]'
                            : (chk.status === 'fail' || chk.status === 'warning')
                              ? 'text-[var(--phero-warn-border)]'
                              : 'text-[var(--phero-text-muted)]'
                        }
                      >
                        {chk.status === 'pass' ? '✓' : chk.status === 'warning' ? '⚠' : chk.status === 'fail' ? '✕' : chk.status === 'not_available' ? '—' : '?'}
                      </span>
                      <span className="text-[var(--phero-text-primary)]">
                        <strong>{chk.id}</strong>{chk.status === 'warning' ? ' (warning)' : chk.status === 'not_available' ? ' (not available)' : ''}: {chk.detail}
                      </span>
                    </li>
                  ))}
                </ul>
              </Disclosure>
            )}
            {summary?.verificationReport && (
              <Button variant="ghost" size="sm" onClick={handleCopyReport} className="text-[10px] px-1.5 py-0.5 shrink-0 self-start">
                <CopyIcon size={10} />
                <span>{copiedReport ? 'Report copied' : 'Copy verification report'}</span>
              </Button>
            )}
          </div>
        </div>
      )}

      {(reasonText || warnings.length > 0) && (
        <Toast tone="warn" role="status" className="space-y-1">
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
        </Toast>
      )}

      {summary?.isVeryLarge && (
        <Toast tone="warn" role="radiogroup" className="space-y-1.5">
          <div className="flex items-start gap-1.5 font-medium">
            <AlertIcon size={12} className="shrink-0 mt-0.5" />
            <span>
              Very large chat ({formatBytes(summary.totalBytes)}, {summary.partCount} parts)
            </span>
          </div>
          <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-[var(--phero-text-primary)]">
            <input
              type="radio"
              name="phero-large-chat-strategy"
              checked={largeChatStrategy !== 'outline'}
              onChange={() => onChangeLargeChatStrategy?.('all')}
              className="accent-[var(--phero-accent)]"
            />
            <span>Send all parts</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-[var(--phero-text-primary)]">
            <input
              type="radio"
              name="phero-large-chat-strategy"
              checked={largeChatStrategy === 'outline'}
              onChange={() => onChangeLargeChatStrategy?.('outline')}
              className="accent-[var(--phero-accent)]"
            />
            <span>
              Send recent {summary.recentMessagesCount || 20} messages + outline of older ones
            </span>
          </label>
        </Toast>
      )}

      <div className="space-y-1">
        <div className="text-[11px] font-medium text-[var(--phero-text-secondary)]">Delivery method</div>
        <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Delivery method">
          <button
            type="button"
            role="radio"
            aria-checked={deliveryMode === 'file'}
            onClick={() => onChangeDeliveryMode('file')}
            className={`px-2 py-1.5 rounded-[var(--phero-r-sm)] text-[11px] font-medium border phero-transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)] ${
              deliveryMode === 'file'
                ? 'bg-[var(--phero-accent-soft)] border-[var(--phero-accent)] text-[var(--phero-text-primary)]'
                : 'bg-[var(--phero-bg)] border-[var(--phero-border)] text-[var(--phero-text-secondary)] hover:text-[var(--phero-text-primary)]'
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
            className={`px-2 py-1.5 rounded-[var(--phero-r-sm)] text-[11px] font-medium border phero-transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)] ${
              deliveryMode === 'text'
                ? 'bg-[var(--phero-accent-soft)] border-[var(--phero-accent)] text-[var(--phero-text-primary)]'
                : 'bg-[var(--phero-bg)] border-[var(--phero-border)] text-[var(--phero-text-secondary)] hover:text-[var(--phero-text-primary)]'
            }`}
          >
            Paste as text
          </button>
        </div>
      </div>

      {/* Single primary CTA per state */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--phero-border)]">
        <Button variant="secondary" onClick={onCancel} disabled={sending}>
          Back
        </Button>
        {isUnknown && onRunFullCheck && (
          <Button variant="secondary" onClick={onRunFullCheck} disabled={sending}>
            Run full check
          </Button>
        )}
        {!isUnknown && summary?.method === 'API' && onDeepVerify && (
          deepRunning ? (
            <Button variant="secondary" onClick={onCancelDeepVerify} disabled={sending}>
              <SpinnerIcon size={11} />
              <span>Cancel deep verify</span>
            </Button>
          ) : (
            <Button variant="secondary" onClick={onDeepVerify} disabled={sending}>
              Deep verify
            </Button>
          )
        )}
        {!isUnknown && isPartial && onRetryCapture && (
          <Button variant="secondary" onClick={onRetryCapture} disabled={sending}>
            Retry full capture
          </Button>
        )}
        <Button
          variant={isPartial ? 'warn' : 'primary'}
          onClick={onConfirmSend}
          disabled={sending}
          className="flex-1"
        >
          {sending ? (
            <>
              <SpinnerIcon size={13} />
              <span>Opening {destinationName}…</span>
            </>
          ) : (
            <>
              <span>{isPartial ? `Continue anyway (${visibleMsgCount} messages)` : `Continue in ${destinationName}`}</span>
              <TransitArrow size={13} />
            </>
          )}
        </Button>
      </div>
    </Card>
  );
});
