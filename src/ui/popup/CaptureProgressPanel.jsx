import React, { useRef, memo } from 'react';
import { SpinnerIcon } from '../icons/index.jsx';
import { Badge, Button, Card, ProgressBar } from '../components/primitives.jsx';

function formatElapsed(elapsedMs = 0) {
  const totalSeconds = Math.max(0, Math.round(elapsedMs / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

function estimateEtaText(samples, estimatedTotal, isRawApi = false) {
  if (!Array.isArray(samples) || samples.length < 3) return null;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const deltaCount = (last.count ?? 0) - (first.count ?? 0);
  const deltaMs = (last.elapsed ?? 0) - (first.elapsed ?? 0);
  if (deltaCount <= 0 || deltaMs <= 0) return null;
  const ratePerSec = deltaCount / (deltaMs / 1000);
  if (typeof estimatedTotal === 'number' && estimatedTotal > last.count) {
    const remainingSec = Math.ceil((estimatedTotal - last.count) / ratePerSec);
    return `~${formatElapsed(remainingSec * 1000)} ETA`;
  }
  return `${Math.round(ratePerSec)} ${isRawApi ? 'records' : 'turns'}/s`;
}

function getStageLabel(progress, method, messagesCaptured) {
  if (progress.statusText) return progress.statusText;
  if (progress.stage === 'legacy_cross_check') return 'Legacy cross-check…';
  if (progress.stage === 'legacy') return 'Fetching full tree via legacy endpoint…';
  if (progress.stage === 'cooldown') return 'Cooling down before retrying API…';
  if (method === 'API' || method === 'legacy') {
    return `Reading chat: ${messagesCaptured} records fetched`;
  }
  if (progress.phase === 'pages') return `Fetching history pages (${progress.pagesFetched || 1})…`;
  return 'Scrolling conversation history…';
}

export const CaptureProgressPanel = memo(function CaptureProgressPanel({
  progress = {},
  destinationName = 'destination',
  onCancel,
  onFinishEarly,
  onCopyReport
}) {
  const samplesRef = useRef([]);
  const method = progress.method || 'API';
  const isRawApi = method === 'API' || method === 'legacy';
  const messagesCaptured = progress.messagesCaptured ?? 0;
  const elapsedMs = progress.elapsed ?? 0;
  const elapsed = formatElapsed(elapsedMs);

  const prevSamples = samplesRef.current;
  const lastSample = prevSamples[prevSamples.length - 1];
  if (!lastSample || lastSample.count !== messagesCaptured || lastSample.elapsed !== elapsedMs) {
    samplesRef.current = [...prevSamples.slice(-19), { count: messagesCaptured, elapsed: elapsedMs }];
  }

  const etaText = progress.etaText || estimateEtaText(samplesRef.current, progress.estimatedTotal, isRawApi);
  const phaseText = getStageLabel(progress, method, messagesCaptured);
  const hasTotal = typeof progress.estimatedTotal === 'number' && progress.estimatedTotal > 0;

  return (
    <Card className="space-y-2.5" role="status" aria-live="polite">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <SpinnerIcon size={14} className="text-[var(--phero-accent)] shrink-0" />
          <span className="text-xs font-medium text-[var(--phero-text-primary)] truncate" title={phaseText}>
            {phaseText}
          </span>
        </div>
        <Badge tone="neutral">{method}</Badge>
      </div>

      <ProgressBar
        value={hasTotal ? messagesCaptured : null}
        max={hasTotal ? progress.estimatedTotal : 100}
        label={`Capture progress via ${method}`}
      />

      <div className="grid grid-cols-2 gap-2 text-[11px]">
        <div className="px-2 py-1.5 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)]">
          <div className="text-[10px] text-[var(--phero-text-muted)]">{isRawApi ? 'Records fetched' : 'Turns found'}</div>
          <div className="text-xs font-semibold text-[var(--phero-text-primary)]">
            {progress.progressLabel || (isRawApi ? `${messagesCaptured} records` : messagesCaptured)}
          </div>
        </div>
        <div className="px-2 py-1.5 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)]">
          <div className="text-[10px] text-[var(--phero-text-muted)]">Elapsed</div>
          <div className="text-xs font-semibold text-[var(--phero-text-primary)]">
            {elapsed}
            {etaText ? (
              <span className="text-[10px] font-normal text-[var(--phero-text-secondary)] ml-1">({etaText})</span>
            ) : null}
          </div>
        </div>
        {typeof progress.pagesFetched === 'number' && progress.pagesFetched > 0 && (
          <div className="col-span-2 px-2 py-1 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)] flex items-center justify-between">
            <span className="text-[10px] text-[var(--phero-text-muted)]">Pages fetched</span>
            <span className="text-[11px] font-semibold text-[var(--phero-text-primary)]">{progress.pagesFetched}</span>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
        <span className="text-[11px] text-[var(--phero-text-secondary)]">Target: {destinationName}</span>
        <div className="flex items-center gap-1.5">
          {onFinishEarly && messagesCaptured > 0 && (
            <Button variant="warn" size="sm" onClick={onFinishEarly}>
              Finish now with what I have ({messagesCaptured} {isRawApi ? 'records fetched' : 'turns'})
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          {onCopyReport && (
            <Button variant="ghost" size="sm" onClick={onCopyReport} className="text-[10px] px-1.5 py-0.5">
              Copy full test report
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
});
