import React, { useState, useEffect, useRef } from 'react';
import { getContentAdapterMeta, loadContentAdapter } from '../../content/content-adapters.js';
import { launchPreparedHandoffViaBg } from '../../content/handoff-bg-client.js';
import { ErrorBoundary } from '../components/ErrorBoundary.jsx';
import { PheroLogo, SpinnerIcon, CheckIcon, AlertIcon, ClaudeLogo, ChatGPTLogo, GeminiLogo, TransitArrow } from '../icons/index.jsx';
import { Logger } from '../../shared/logger.js';

function isRuntimeInvalidated() {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome.runtime && 'id' in chrome.runtime && !chrome.runtime.id);
  } catch {
    return true;
  }
}

const DEST_ICONS = {
  claude: <ClaudeLogo size={15} />,
  chatgpt: <ChatGPTLogo size={15} style={{ color: '#10A37F' }} />,
  gemini: <GeminiLogo size={15} />
};

const FloatingPillInner = ({ sourceProvider, onReloadTab, onStartHandoff }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [status, setStatus] = useState('idle');
  const [statusText, setStatusText] = useState('');
  const [progressText, setProgressText] = useState('');
  const resetTimerRef = useRef(null);
  const inFlightRef = useRef(false);

  const scheduleReset = ms => {
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    resetTimerRef.current = setTimeout(() => {
      resetTimerRef.current = null;
      setStatus('idle');
      setStatusText('');
    }, ms);
  };

  useEffect(() => {
    const onKeyDown = e => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    const onOrphaned = () => {
      setIsOpen(false);
      setStatus('orphaned');
      setStatusText('Reload this tab');
    };
    const onProgress = e => {
      const p = e?.detail;
      if (!p) return;
      const isApi = p.method === 'API' || p.method === 'legacy';
      setStatus('extracting');
      const label = p.progressLabel || (isApi ? `${p.messagesCaptured ?? 0} records` : `${p.messagesCaptured ?? 0} turns`);
      setProgressText(`${p.method || 'API'} · ${label}`);
      setStatusText(isApi ? `Reading chat: ${p.messagesCaptured ?? 0} records fetched…` : `Capturing (${p.messagesCaptured ?? 0})…`);
    };
    const onFinished = e => {
      const c = e?.detail?.completeness;
      setProgressText('');
      if (c === 'COMPLETE') {
        setStatus('ready');
        setStatusText('Complete');
        scheduleReset(3000);
      } else if (c === 'PARTIAL' || c === 'UNKNOWN') {
        setStatus('orphaned');
        setStatusText(c);
      } else {
        setStatus('idle');
        setStatusText('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('phero:orphaned', onOrphaned);
    window.addEventListener('phero:capture-progress', onProgress);
    window.addEventListener('phero:capture-finished', onFinished);
    return () => {
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('phero:orphaned', onOrphaned);
      window.removeEventListener('phero:capture-progress', onProgress);
      window.removeEventListener('phero:capture-finished', onFinished);
    };
  }, []);

  const handleCancel = () => {
    window.dispatchEvent(new CustomEvent('phero:cancel-capture'));
    setProgressText('');
    setStatus('idle');
    setStatusText('');
  };

  const handleSelect = async dest => {
    if (inFlightRef.current) return;
    if (isRuntimeInvalidated()) {
      setIsOpen(false);
      setStatus('orphaned');
      setStatusText('Reload this tab');
      return;
    }
    inFlightRef.current = true;
    setIsOpen(false);
    setStatus('extracting');
    setStatusText('Capturing…');
    try {
      if (typeof onStartHandoff === 'function') {
        const res = await onStartHandoff(dest);
        if (res && res.success === false) throw new Error(res.error || 'Handoff failed');
      } else {
        const adapter = await loadContentAdapter(sourceProvider);
        if (!adapter) throw new Error(`Adapter not found: ${sourceProvider}`);
        const extraction = await adapter.extractConversation(document, {
          onProgress: p => {
            window.dispatchEvent(new CustomEvent('phero:capture-progress', { detail: p }));
          }
        });
        const res = await launchPreparedHandoffViaBg({ extraction, sourceProvider, destinationProvider: dest });
        if (res && res.success === false) throw new Error(res.error || 'Handoff failed');
      }
      setStatus('ready');
      setStatusText(`Sent to ${getContentAdapterMeta(dest)?.name || dest}`);
      setProgressText('');
      scheduleReset(2500);
    } catch (err) {
      if (err?.name === 'AbortError') {
        setStatus('idle');
        setStatusText('');
        return;
      }
      Logger.error('FloatingPill handoff failed', err);
      setStatus('failed');
      setStatusText('Failed — retry');
      setProgressText('');
      scheduleReset(3000);
    } finally {
      inFlightRef.current = false;
    }
  };

  const meta = getContentAdapterMeta(sourceProvider);
  const destinations = (meta?.supportedDestinations || []).map(id => getContentAdapterMeta(id)).filter(Boolean);
  const defaultBottom = typeof window !== 'undefined' && window.innerWidth <= 480 ? 84 : 20;
  const isBusy = status === 'extracting';

  return (
    <div className="phero-wrap" style={{ right: '20px', bottom: `${defaultBottom}px` }} aria-live="polite">
      {isBusy && (
        <div className="phero-panel" role="status">
          <div className="phero-between">
            <div className="phero-min-0">
              <div className="phero-title phero-truncate">{progressText || statusText}</div>
            </div>
            <button type="button" onClick={handleCancel} className="phero-btn">Cancel</button>
          </div>
        </div>
      )}

      {isOpen && status === 'idle' && (
        <div role="menu" aria-label="Continue conversation in another AI provider" className="phero-popover phero-menu">
          <div className="phero-menu-list">
            {destinations.map(d => (
              <button key={d.id} type="button" role="menuitem" onClick={() => handleSelect(d.id)} className="phero-menu-item">
                <span className="phero-row">
                  <span className="phero-icon-wrap">{DEST_ICONS[d.id] || null}</span>
                  <span>{d.name}</span>
                </span>
                <TransitArrow size={12} className="phero-muted" />
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="phero-row">
        <button
          type="button"
          onClick={() => {
            if (status === 'orphaned') (onReloadTab || (() => window.location.reload()))();
            else if (status === 'idle') setIsOpen(v => !v);
          }}
          disabled={isBusy}
          aria-expanded={status === 'idle' ? isOpen : undefined}
          aria-label={status === 'orphaned' ? 'Extension updated. Reload this tab' : 'PHERO Continue conversation in another AI provider'}
          className={`phero-pill${status === 'ready' ? ' phero-pill-ready' : status === 'orphaned' ? ' phero-pill-warn' : status === 'failed' ? ' phero-pill-fail' : ''}`}
        >
          <span className="phero-icon-wrap">
            {status === 'idle' && <PheroLogo size={14} className="phero-accent" />}
            {isBusy && <SpinnerIcon size={13} className="phero-accent" />}
            {status === 'ready' && <CheckIcon size={13} className="phero-ok" />}
            {status === 'orphaned' && <AlertIcon size={13} className="phero-warn" />}
            {status === 'failed' && <AlertIcon size={13} className="phero-err" />}
          </span>
          <span>{status === 'idle' ? 'Continue in…' : statusText}</span>
          {status === 'idle' && <span className="phero-muted" aria-hidden="true">↗</span>}
        </button>
      </div>
    </div>
  );
};

export const FloatingPill = props => (
  <ErrorBoundary surface="pill" providerId={props.sourceProvider}>
    <FloatingPillInner {...props} />
  </ErrorBoundary>
);
