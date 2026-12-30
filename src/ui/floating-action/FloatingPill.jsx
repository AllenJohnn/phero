import React, { useState, useEffect, useRef } from 'react';
import { getContentAdapterMeta, loadContentAdapter } from '../../content/content-adapters.js';
import { prepareHandoffPreviewViaBg, launchPreparedHandoffViaBg } from '../../content/handoff-bg-client.js';
import { getSettings, getDeliveryModePreference } from '../../core/storage/settings.js';
import { QuickSwitcher } from './QuickSwitcher.jsx';
import { ErrorBoundary } from '../components/ErrorBoundary.jsx';
import { PheroLogo, SpinnerIcon, CheckIcon, AlertIcon, CopyIcon } from '../icons/index.jsx';
import { Logger } from '../../shared/logger.js';

function formatElapsedShort(ms = 0) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${s % 60}s`;
}

function isRuntimeInvalidated() {
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime && 'id' in chrome.runtime && !chrome.runtime.id) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

const FloatingPillInner = ({ sourceProvider, onReloadTab }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [status, setStatus] = useState('idle');
  const [statusText, setStatusText] = useState('');
  const [captureProgress, setCaptureProgress] = useState(null);
  const [warningMessage, setWarningMessage] = useState(null);
  const [pendingDestination, setPendingDestination] = useState(null);
  const [preparedArtifacts, setPreparedArtifacts] = useState(null);
  const [copied, setCopied] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [pillPos, setPillPos] = useState(null);
  const dragRef = useRef({ active: false, moved: false, startX: 0, startY: 0, origRight: 20, origBottom: 20 });
  const lastProgressTsRef = useRef(0);
  const abortControllerRef = useRef(null);
  const finishEarlyControllerRef = useRef(null);
  const posStorageKey = `phero_pill_pos_${sourceProvider || 'default'}`;
  const collapsedStorageKey = `phero_pill_collapsed_${sourceProvider || 'default'}`;

  useEffect(() => {
    try {
      chrome?.storage?.local?.get?.([posStorageKey, collapsedStorageKey]).then?.(res => {
        if (res?.[posStorageKey] && typeof res[posStorageKey].right === 'number') {
          setPillPos(res[posStorageKey]);
        }
        if (typeof res?.[collapsedStorageKey] === 'boolean') {
          setCollapsed(res[collapsedStorageKey]);
        }
      });
    } catch {}
  }, [posStorageKey, collapsedStorageKey]);

  const clampPos = (right, bottom) => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const h = typeof window !== 'undefined' ? window.innerHeight : 800;
    return {
      right: Math.max(8, Math.min(Math.max(8, w - 56), Math.round(right))),
      bottom: Math.max(8, Math.min(Math.max(8, h - 44), Math.round(bottom)))
    };
  };

  const defaultBottom = typeof window !== 'undefined' && window.innerWidth <= 480 ? 84 : 20;
  const activePos = pillPos ? clampPos(pillPos.right, pillPos.bottom) : { right: 20, bottom: defaultBottom };

  const handlePointerDown = e => {
    if (e.button !== 0) return;
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      origRight: activePos.right,
      origBottom: activePos.bottom
    };
  };

  useEffect(() => {
    const onMove = e => {
      if (!dragRef.current.active) return;
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) dragRef.current.moved = true;
      if (dragRef.current.moved) {
        setPillPos(clampPos(dragRef.current.origRight - dx, dragRef.current.origBottom - dy));
      }
    };
    const onUp = () => {
      if (!dragRef.current.active) return;
      const moved = dragRef.current.moved;
      dragRef.current.active = false;
      if (moved) {
        setPillPos(curr => {
          if (curr) {
            try { chrome?.storage?.local?.set?.({ [posStorageKey]: curr }); } catch {}
          }
          return curr;
        });
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [posStorageKey]);

  const toggleCollapsed = () => {
    setCollapsed(prev => {
      const next = !prev;
      setIsOpen(false);
      try { chrome?.storage?.local?.set?.({ [collapsedStorageKey]: next }); } catch {}
      return next;
    });
  };

  useEffect(() => {
    const handleKeyDown = e => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        if (status === 'completeness_warning' || status === 'streaming_warning') {
          setStatus('idle');
        }
      }
    };
    const handleOrphaned = () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      setIsOpen(false);
      setCaptureProgress(null);
      setStatus('orphaned');
      setStatusText('Reload this tab');
    };
    const handleExternalProgress = e => {
      const p = e?.detail;
      if (!p) return;
      const now = Date.now();
      const urgent = Boolean(p.statusText && p.statusText.startsWith('API stopped'));
      if (!urgent && now - lastProgressTsRef.current < 250) return;
      lastProgressTsRef.current = now;
      setCaptureProgress(p);
      setStatus('extracting');
      if (urgent) {
        setStatusText(p.statusText);
      } else {
        const pagesText = p.pagesFetched ? `${p.pagesFetched}p · ` : '';
        setStatusText(
          p.method === 'API' || p.method === 'legacy'
            ? `Reading chat: ${p.messagesCaptured ?? 0} records fetched…`
            : `Capturing (${pagesText}${p.messagesCaptured ?? 0})…`
        );
      }
    };
    const handleExternalDone = e => {
      const completeness = e?.detail?.completeness;
      if (completeness === 'COMPLETE') {
        setStatus('ready');
        setStatusText('COMPLETE');
        setCaptureProgress(null);
        setTimeout(() => { setStatus('idle'); setStatusText(''); }, 4000);
      } else if (completeness === 'PARTIAL' || completeness === 'UNKNOWN') {
        setStatus('completeness_warning');
        setStatusText(completeness);
        setCaptureProgress(null);
      } else {
        setStatus('idle');
        setCaptureProgress(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('phero:orphaned', handleOrphaned);
    window.addEventListener('phero:capture-progress', handleExternalProgress);
    window.addEventListener('phero:capture-finished', handleExternalDone);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('phero:orphaned', handleOrphaned);
      window.removeEventListener('phero:capture-progress', handleExternalProgress);
      window.removeEventListener('phero:capture-finished', handleExternalDone);
    };
  }, [status]);

  const handleCancelCapture = e => {
    e?.stopPropagation?.();
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    finishEarlyControllerRef.current = null;
    try {
      window.dispatchEvent(new CustomEvent('phero:cancel-capture'));
    } catch {}
    setCaptureProgress(null);
    setStatus('idle');
    setStatusText('');
  };

  const handleFinishEarly = e => {
    e?.stopPropagation?.();
    finishEarlyControllerRef.current?.abort();
    try {
      window.dispatchEvent(new CustomEvent('phero:finish-capture-early'));
    } catch {}
  };

  const handleReloadClick = () => {
    if (typeof onReloadTab === 'function') {
      onReloadTab();
    } else {
      window.location.reload();
    }
  };

  const handleStartHandoff = async (destination, forceContinue = false) => {
    if (isRuntimeInvalidated()) {
      setIsOpen(false);
      setStatus('orphaned');
      setStatusText('Reload this tab');
      return;
    }

    try {
      setIsOpen(false);
      setPendingDestination(destination);
      setStatus('extracting');
      setStatusText('Capturing conversation…');
      setCaptureProgress({ method: sourceProvider === 'chatgpt' ? 'API' : 'DOM', messagesCaptured: 0, elapsed: 0 });

      const adapter = await loadContentAdapter(sourceProvider);
      if (!adapter) {
        throw new Error(`Source provider adapter not found: ${sourceProvider}`);
      }

      const state = await adapter.detectState(document);
      if (state.isStreaming && !forceContinue) {
        setStatus('streaming_warning');
        setWarningMessage('The assistant is still typing. Handoff now will only capture partial output.');
        return;
      }

      const controller = new AbortController();
      const finishEarlyController = new AbortController();
      abortControllerRef.current = controller;
      finishEarlyControllerRef.current = finishEarlyController;
      const settings = await getSettings().catch(() => ({}));
      const savedMode = await getDeliveryModePreference().catch(() => null);

      const extraction = await adapter.extractConversation(document, {
        signal: controller.signal,
        finishEarlySignal: finishEarlyController.signal,
        includeThinkingAndTools: settings.includeThinkingAndTools,
        experimentalGeminiRpc: settings.experimentalGeminiRpc,
        onProgress: progress => {
          const now = Date.now();
          const urgent = Boolean(progress?.statusText && progress.statusText.startsWith('API stopped'));
          if (!urgent && now - lastProgressTsRef.current < 250) return;
          lastProgressTsRef.current = now;
          setCaptureProgress(progress);
          if (urgent) {
            setStatusText(progress.statusText);
          } else {
            const count = progress?.messagesCaptured ?? 0;
            setStatusText(`Capturing (${count})…`);
          }
        }
      });

      abortControllerRef.current = null;
      finishEarlyControllerRef.current = null;

      if (controller.signal.aborted) {
        setStatus('idle');
        setCaptureProgress(null);
        return;
      }

      if (!extraction || extraction.conversation.messages.length === 0) {
        setStatus('failed');
        setStatusText('No messages found');
        setTimeout(() => setStatus('idle'), 3500);
        return;
      }

      const isComplete = extraction.isComplete !== false && extraction.completeness !== 'PARTIAL';
      if (!isComplete && !forceContinue) {
        setStatus('completeness_warning');
        setWarningMessage(
          extraction.warning ||
            extraction.warnings?.[0] ||
            'Some earlier messages may not be loaded in this view.'
        );
        return;
      }

      setStatus('building_context');
      setStatusText('Preparing handoff…');

      const deliveryMode = savedMode || settings.defaultDeliveryMode || 'auto';
      const preview = await prepareHandoffPreviewViaBg(extraction, destination, {
        deliveryMode,
        partSizeBytes: settings.partSizeBytes
      });
      setPreparedArtifacts(preview);

      setStatus('opening_destination');
      const destAdapter = getContentAdapterMeta(destination);
      const destName = destAdapter ? destAdapter.name : 'destination';
      setStatusText(`Opening ${destName}…`);

      const response = await launchPreparedHandoffViaBg({
        extraction,
        sourceProvider,
        destinationProvider: destination,
        deliveryMode: preview.deliveryMode,
        partSizeBytes: settings.partSizeBytes,
        signal: controller.signal
      });

      if (response && response.success) {
        setStatus('ready');
        setStatusText(
          preview.deliveryMode === 'file'
            ? `Ready (${preview.partCount} .md)`
            : 'Conversation ready'
        );
        setTimeout(() => {
          setStatus('idle');
          setWarningMessage(null);
          setPendingDestination(null);
          setCaptureProgress(null);
        }, 3000);
      } else {
        throw new Error(response?.error || 'Failed to open destination tab');
      }
    } catch (err) {
      abortControllerRef.current = null;
      if (isRuntimeInvalidated() || /Extension context invalidated/i.test(err?.message || '')) {
        setStatus('orphaned');
        setStatusText('Reload this tab');
        setCaptureProgress(null);
        return;
      }
      if (err?.code === 'CONVERSATION_CHANGED') {
        setStatus('failed');
        setStatusText('Chat changed; retry');
        setCaptureProgress(null);
        setTimeout(() => setStatus('idle'), 4000);
        return;
      }
      if (err?.name === 'AbortError') {
        setStatus('idle');
        setCaptureProgress(null);
        return;
      }
      Logger.error('Handoff initiation error', err);
      setStatus('failed');
      setStatusText('Could not complete transfer');
      setTimeout(() => setStatus('idle'), 4000);
    }
  };

  const handleCopyPrompt = async () => {
    const fallbackText = preparedArtifacts?.inlinePrompt || preparedArtifacts?.shortPrompt;
    if (!fallbackText) return;
    try {
      await navigator.clipboard.writeText(fallbackText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  const isBusy = status === 'extracting' || status === 'building_context' || status === 'opening_destination';

  return (
    <div
      className="phero-wrap"
      style={{ right: `${activePos.right}px`, bottom: `${activePos.bottom}px` }}
      aria-live="polite"
      onPointerDown={handlePointerDown}
    >
      {status === 'extracting' && captureProgress && (
        <div className="phero-panel" role="status">
          <div className="phero-between">
            <div className="phero-min-0">
              <div className="phero-title phero-truncate">
                {captureProgress.progressLabel
                  ? `${captureProgress.method || 'DOM'} · ${captureProgress.progressLabel}`
                  : (captureProgress.method === 'API' || captureProgress.method === 'legacy')
                    ? `Reading chat: ${captureProgress.messagesCaptured ?? 0} records fetched${captureProgress.pagesFetched ? ` (${captureProgress.pagesFetched}p)` : ''}`
                    : `${captureProgress.method || 'DOM'} · ${captureProgress.pagesFetched ? `${captureProgress.pagesFetched}p · ` : ''}${captureProgress.messagesCaptured ?? 0} turns`}
              </div>
              {captureProgress.statusText && (
                <div className="phero-warn-text" title={captureProgress.statusText}>
                  {captureProgress.statusText}
                </div>
              )}
              <div className="phero-sub">
                Elapsed {formatElapsedShort(captureProgress.elapsed)}
              </div>
            </div>
            <button type="button" onClick={handleCancelCapture} className="phero-btn">
              Cancel
            </button>
          </div>
          {(captureProgress.messagesCaptured ?? 0) > 0 && (
            <button type="button" onClick={handleFinishEarly} className="phero-btn phero-btn-warn">
              Finish now with what I have ({captureProgress.messagesCaptured} {(captureProgress.method === 'API' || captureProgress.method === 'legacy') ? 'records fetched' : 'turns'})
            </button>
          )}
        </div>
      )}

      {(status === 'completeness_warning' || status === 'streaming_warning') && (
        <div className="phero-popover phero-warn-box" role="alertdialog" aria-label={status === 'streaming_warning' ? 'Assistant is Typing' : 'History Incomplete'}>
          <div className="phero-row" style={{ alignItems: 'flex-start' }}>
            <div className="phero-warn" style={{ marginTop: '2px' }}>
              <AlertIcon size={16} />
            </div>
            <div>
              <h4 className="phero-title">
                {status === 'streaming_warning' ? 'Assistant is Typing' : 'History Incomplete'}
              </h4>
              <p className="phero-sub">
                {warningMessage || 'Some earlier messages may not be loaded in the page view.'}
              </p>
            </div>
          </div>
          <div className="phero-actions">
            <button
              type="button"
              onClick={() => {
                setStatus('idle');
                setWarningMessage(null);
              }}
              className="phero-btn"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (pendingDestination) {
                  handleStartHandoff(pendingDestination, true);
                }
              }}
              className="phero-btn phero-btn-warn"
              style={{ width: 'auto' }}
            >
              Continue anyway
            </button>
          </div>
        </div>
      )}

      {isOpen && status === 'idle' && (
        <QuickSwitcher
          sourceProvider={sourceProvider}
          onSelectDestination={dest => handleStartHandoff(dest)}
          onClose={() => setIsOpen(false)}
        />
      )}

      <div className="phero-row">
        <button
          type="button"
          onClick={() => {
            if (dragRef.current.moved) {
              dragRef.current.moved = false;
              return;
            }
            if (collapsed && status === 'idle') {
              toggleCollapsed();
              return;
            }
            if (status === 'orphaned') {
              handleReloadClick();
            } else if (status === 'idle') {
              setIsOpen(!isOpen);
            } else if (status === 'failed' && preparedArtifacts) {
              handleCopyPrompt();
            }
          }}
          disabled={isBusy}
          aria-expanded={status === 'idle' && !collapsed ? isOpen : undefined}
          aria-label={
            status === 'orphaned'
              ? 'Extension updated. Reload this tab'
              : collapsed
              ? 'Expand PHERO pill'
              : 'PHERO Continue conversation in another AI provider'
          }
          className={`phero-pill${collapsed && status === 'idle' ? ' phero-pill-collapsed' : ''}${
            status === 'ready'
              ? ' phero-pill-ready'
              : status === 'orphaned'
              ? ' phero-pill-warn'
              : status === 'failed'
              ? ' phero-pill-fail'
              : ''
          }`}
        >
          <span className="phero-icon-wrap">
            {status === 'idle' && <PheroLogo size={14} className="phero-accent" />}
            {isBusy && <SpinnerIcon size={13} className="phero-accent" />}
            {status === 'ready' && <CheckIcon size={13} className="phero-ok" />}
            {status === 'orphaned' && <AlertIcon size={13} className="phero-warn" />}
            {status === 'failed' && <AlertIcon size={13} className="phero-err" />}
          </span>

          {!(collapsed && status === 'idle') && (
            <span>{status === 'idle' ? 'Continue in…' : statusText}</span>
          )}

          {status === 'idle' && !collapsed && (
            <span className="phero-muted" aria-hidden="true">↗</span>
          )}
        </button>

        {status === 'idle' && !collapsed && (
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label="Collapse PHERO pill"
            title="Collapse"
            className="phero-icon-btn"
          >
            –
          </button>
        )}

        {status === 'failed' && preparedArtifacts && (
          <button type="button" onClick={handleCopyPrompt} className="phero-copy-pill">
            <CopyIcon size={12} />
            <span>{copied ? 'Copied' : 'Copy prompt'}</span>
          </button>
        )}
      </div>
    </div>
  );
};

export const FloatingPill = props => (
  <ErrorBoundary surface="pill" providerId={props.sourceProvider}>
    <FloatingPillInner {...props} />
  </ErrorBoundary>
);
