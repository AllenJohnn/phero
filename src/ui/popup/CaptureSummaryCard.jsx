import React, { useState, memo } from 'react';
import { AlertIcon, CheckIcon, SpinnerIcon, TransitArrow, CopyIcon, FileTextIcon } from '../icons/index.jsx';
import { formatReasonCodePlainEnglish } from './error-helper.js';
import { formatDateRangeLabel } from '../../shared/date-utils.js';
import { Badge, Button, Card, Disclosure, Toast } from '../components/primitives.jsx';

function formatBytes(bytes = 0) {
  const n = Number.isFinite(Number(bytes)) && Number(bytes) > 0 ? Number(bytes) : 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTokens(bytes = 0) {
  const n = Number.isFinite(Number(bytes)) && Number(bytes) > 0 ? Number(bytes) : 0;
  const approx = Math.max(1, Math.round(n / 4));
  if (approx >= 1000) {
    return `~${Math.round(approx / 1000)}k tokens`;
  }
  return `~${approx} tokens`;
}

function plural(count, singular, pluralWord = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralWord}`;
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
  onConfirmSend,
  onSaveMd,
  savingMd = false,
  onRetryCapture,
  onRunFullCheck,
  onDeepVerify,
  onCancelDeepVerify,
  deepVerifyState = null,
  onCancel,
  sending = false,
  sent = false
}) {
  const [showDetails, setShowDetails] = useState(false);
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
  const dateLabel = formatDateRangeLabel(summary?.dateRange);

  const totalMsgCount = stats.messages ?? 0;
  const shownMsgCount = roleCounts
    ? (roleCounts.shownTurns ?? roleCounts.visibleTurns ?? ((roleCounts.user ?? 0) + (roleCounts.assistant ?? 0)))
    : totalMsgCount;
  const totalRawCount = roleCounts?.totalRaw ?? summary?.verificationReport?.totalRaw ?? totalMsgCount;
  const internalNotSentCount = Math.max(0, totalRawCount - shownMsgCount);
  const fileCount = (stats.images || 0) + (stats.files || 0);
  const partCount = summary?.partCount || 1;
  const verificationLevel = summary?.verificationLevel || summary?.verificationReport?.verificationLevel || null;
  const deepStatus = deepVerifyState?.result || summary?.verificationReport?.deepVerify || null;
  const deepRunning = Boolean(deepVerifyState?.running);

  // Only show ORDER note inside Details, and only if drop > 10 s (or hard fail)
  const visibleChecks = checks.filter(chk => {
    if (chk.id !== 'ORDER') return true;
    if (chk.status === 'fail') return true;
    if (chk.status === 'warning') {
      if (typeof chk.maxDropSeconds === 'number') return chk.maxDropSeconds > 10;
      const m = String(chk.detail || '').match(/max\s+(\d+(?:\.\d+)?)\s*s/i);
      return m ? Number(m[1]) > 10 : true;
    }
    return false;
  });

  const handleCopyReport = async () => {
    if (!summary?.verificationReport) return;
    try {
      await navigator.clipboard?.writeText(JSON.stringify(summary.verificationReport, null, 2));
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2000);
    } catch { /* ignore */ }
  };

  const badgeTone = isComplete ? 'success' : isUnknown ? 'neutral' : 'warn';
  const safeDestName = destinationName || 'destination';
  const summaryLine = `${plural(shownMsgCount, 'message')} · ${plural(fileCount, 'file')} · ${formatTokens(summary?.totalBytes)} · ${formatBytes(summary?.totalBytes)} (${plural(partCount, 'part')})`;

  return (
    <Card className="space-y-3" aria-live="polite">
      {/* Title + big status */}
      <div className="space-y-1.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[var(--phero-text-primary)] truncate">
              {summary?.title || 'Captured Conversation'}
            </div>
            {dateLabel && (
              <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded-[var(--phero-r-pill)] bg-[var(--phero-neutral-bg)] border border-[var(--phero-border)] text-[10px] text-[var(--phero-text-muted)] leading-none whitespace-nowrap">
                {dateLabel}
              </span>
            )}
          </div>
          <Badge tone={badgeTone} className="shrink-0">
            {isComplete ? <CheckIcon size={11} /> : <AlertIcon size={11} />}
            <span>{completeness}</span>
          </Badge>
        </div>
        <p className="text-[11px] text-[var(--phero-text-secondary)] leading-snug">
          {reasonText || VERDICT_COPY[completeness] || VERDICT_COPY.UNKNOWN}
        </p>
      </div>

      {/* Single summary line */}
      <div className="px-2.5 py-2 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)] text-[11px] font-medium text-[var(--phero-text-primary)]">
        {summaryLine}
      </div>

      {summary?.isVeryLarge && (
        <Toast tone="warn" role="radiogroup" className="space-y-1.5">
          <div className="flex items-start gap-1.5 font-medium">
            <AlertIcon size={12} className="shrink-0 mt-0.5" />
            <span>Very large chat ({formatBytes(summary.totalBytes)}, {plural(partCount, 'part')})</span>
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
            <span>Trim to recent {plural(summary.recentMessagesCount || 20, 'message')} + outline</span>
          </label>
        </Toast>
      )}

      {/* Compact segmented delivery control */}
      <div
        className="grid grid-cols-2 p-0.5 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)]"
        role="radiogroup"
        aria-label="Delivery method"
      >
        <button
          type="button"
          role="radio"
          aria-checked={deliveryMode === 'file'}
          onClick={() => onChangeDeliveryMode('file')}
          className={`px-2 py-1 rounded-[var(--phero-r-xs,4px)] text-[11px] font-medium phero-transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)] ${
            deliveryMode === 'file'
              ? 'bg-[var(--phero-surface)] text-[var(--phero-text-primary)] shadow-sm'
              : 'text-[var(--phero-text-secondary)] hover:text-[var(--phero-text-primary)]'
          }`}
        >
          Attach .md
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={deliveryMode === 'text'}
          disabled={summary?.canInlineText === false}
          title={summary?.canInlineText === false ? 'Too large for inline paste; use .md file attachment' : ''}
          onClick={() => onChangeDeliveryMode('text')}
          className={`px-2 py-1 rounded-[var(--phero-r-xs,4px)] text-[11px] font-medium phero-transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)] ${
            deliveryMode === 'text'
              ? 'bg-[var(--phero-surface)] text-[var(--phero-text-primary)] shadow-sm'
              : 'text-[var(--phero-text-secondary)] hover:text-[var(--phero-text-primary)]'
          }`}
        >
          Paste
        </button>
      </div>

      {/* Primary + single secondary action */}
      <div className="space-y-1.5">
        <Button
          variant={isPartial ? 'warn' : 'primary'}
          onClick={onConfirmSend}
          disabled={sending || sent}
          className="w-full"
        >
          {sent ? (
            <>
              <CheckIcon size={13} />
              <span>Sent {plural(shownMsgCount, 'message')} to {safeDestName}</span>
            </>
          ) : sending ? (
            <>
              <SpinnerIcon size={13} />
              <span>Opening {safeDestName}…</span>
            </>
          ) : (
            <>
              <span>{isPartial ? `Continue anyway (${plural(shownMsgCount, 'message')})` : `Continue in ${safeDestName}`}</span>
              <TransitArrow size={13} />
            </>
          )}
        </Button>

        <div className="flex items-center justify-between gap-1.5">
          <Button variant="secondary" size="sm" onClick={onCancel} disabled={sending}>
            Back
          </Button>
          {onSaveMd && (
            <Button variant="secondary" size="sm" onClick={onSaveMd} disabled={sending || savingMd}>
              {savingMd ? <SpinnerIcon size={11} /> : <FileTextIcon size={11} />}
              <span>Save as .md</span>
            </Button>
          )}
          {isUnknown && onRunFullCheck && (
            <Button variant="secondary" size="sm" onClick={onRunFullCheck} disabled={sending}>
              Run full check
            </Button>
          )}
          {!isUnknown && isPartial && onRetryCapture && (
            <Button variant="secondary" size="sm" onClick={onRetryCapture} disabled={sending}>
              Retry
            </Button>
          )}
        </div>
      </div>

      {/* Collapsed Details section */}
      {(visibleChecks.length > 0 || roleCounts || summary?.verificationReport) && (
        <Disclosure
          label="Details"
          open={showDetails}
          onToggle={() => setShowDetails(prev => !prev)}
        >
          <div className="p-2 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)] space-y-2 text-[10px] text-[var(--phero-text-secondary)]">
            {verificationLevel && (
              <div className="font-medium text-[var(--phero-text-primary)]">{verificationLevel}</div>
            )}

            {roleCounts && (
              <div className="space-y-0.5">
                <div className="font-medium text-[var(--phero-text-primary)]">
                  {plural(shownMsgCount, 'conversation turn')} ({plural(internalNotSentCount, 'internal record')} not sent)
                </div>
                <div>
                  Shown: {shownMsgCount} ({roleCounts.user ?? 0} user, {roleCounts.assistant ?? 0} assistant); not shown: tool-call {roleCounts.toolCalls ?? 0}, tool {roleCounts.tool ?? 0}, hidden {roleCounts.hidden ?? 0}, system {roleCounts.system ?? 0}
                  {(roleCounts.empty ?? 0) > 0 ? `, empty ${roleCounts.empty}` : ''}; total raw {totalRawCount}
                </div>
                {altVersions > 0 && (
                  <div>Active branch only ({altVersions} alternate {altVersions === 1 ? 'answer' : 'answers'} skipped)</div>
                )}
              </div>
            )}

            {deepStatus && (
              <div className="font-medium text-[var(--phero-text-primary)]">
                {deepStatus.label || 'Deep check complete'}
              </div>
            )}

            {visibleChecks.length > 0 && (
              <ul className="space-y-1">
                {visibleChecks.map(chk => (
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
            )}

            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--phero-border)]">
              {summary?.method === 'API' && onDeepVerify && (
                deepRunning ? (
                  <Button variant="secondary" size="sm" onClick={onCancelDeepVerify} disabled={sending} className="text-[10px]">
                    <SpinnerIcon size={10} />
                    <span>Cancel deep verify</span>
                  </Button>
                ) : (
                  <Button variant="secondary" size="sm" onClick={onDeepVerify} disabled={sending} className="text-[10px]">
                    Deep verify
                  </Button>
                )
              )}
              {summary?.verificationReport && (
                <Button variant="ghost" size="sm" onClick={handleCopyReport} className="text-[10px] px-1.5 py-0.5">
                  <CopyIcon size={10} />
                  <span>{copiedReport ? 'Report copied' : 'Copy verification report'}</span>
                </Button>
              )}
            </div>
          </div>
        </Disclosure>
      )}
    </Card>
  );
});
