import React, { useEffect, useState, useRef, lazy, Suspense } from 'react';
import { AlertIcon, CopyIcon, SpinnerIcon } from '../icons/index.jsx';
import { Logger } from '../../shared/logger.js';
import { getProviderName } from '../../shared/provider-meta.js';
import {
  getSettings,
  saveSettings,
  getDeliveryModePreference,
  saveDeliveryModePreference
} from '../../core/storage/settings.js';
import { CaptureProgressPanel } from './CaptureProgressPanel.jsx';
import { CaptureSummaryCard } from './CaptureSummaryCard.jsx';
const OptionsPanel = lazy(() => import('./OptionsPanel.jsx').then(m => ({ default: m.OptionsPanel })));
const ImportPanel = lazy(() => import('./ImportPanel.jsx').then(m => ({ default: m.ImportPanel })));
import { PopupHeader } from './PopupHeader.jsx';
import { PopupDestinationsList } from './PopupIdleSections.jsx';
import { ErrorBoundary } from '../components/ErrorBoundary.jsx';
import { Button, Toast } from '../components/primitives.jsx';
import { formatActionableError, buildFullTestReport } from './error-helper.js';
import { applyThemeAttribute, watchSystemTheme } from '../styles/theme.js';

const SUPPORTED_DESTINATIONS = {
  chatgpt: ['claude', 'gemini'],
  claude: ['chatgpt', 'gemini'],
  gemini: ['chatgpt', 'claude']
};

function sanitizeErrorMessage(msg = '') {
  const firstLine = String(msg).split(/\r?\n/)[0].trim();
  return firstLine.replace(/\s+at\s+\S+:\d+:\d+.*$/i, '').slice(0, 220) || 'Something went wrong.';
}

const PopupInner = () => {
  const [loading, setLoading] = useState(true);
  const [providerId, setProviderId] = useState(null);
  const [capturing, setCapturing] = useState(false);
  const [captureProgress, setCaptureProgress] = useState(null);
  const [capturedSummary, setCapturedSummary] = useState(null);
  const [deliveryMode, setDeliveryMode] = useState('file');
  const [largeChatStrategy, setLargeChatStrategy] = useState('all');
  const [transferring, setTransferring] = useState(false);
  const [savingMd, setSavingMd] = useState(false);
  const [pendingDest, setPendingDest] = useState(null);
  const [transferSuccess, setTransferSuccess] = useState(false);
  const [errorInfo, setErrorInfo] = useState(null);
  const [conversationState, setConversationState] = useState(null);
  const [showOptions, setShowOptions] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [settings, setSettings] = useState(null);
  const [copiedDetails, setCopiedDetails] = useState(false);
  const [selectorHealth, setSelectorHealth] = useState(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [deepVerifyState, setDeepVerifyState] = useState({ running: false, result: null });

  const lastProgressUpdateRef = useRef(0);
  useEffect(() => {
    const listener = message => {
      if (message?.type === 'PHERO_CAPTURE_PROGRESS' && message.progress) {
        const now = Date.now();
        const isStageBoundary = Boolean(message.progress.statusText) || message.progress.phase === 'complete';
        if (isStageBoundary || now - lastProgressUpdateRef.current >= 250) {
          lastProgressUpdateRef.current = now;
          setCaptureProgress(message.progress);
        }
      }
    };
    chrome.runtime?.onMessage?.addListener?.(listener);
    return () => chrome.runtime?.onMessage?.removeListener?.(listener);
  }, []);

  useEffect(() => {
    async function initPopup() {
      try {
        const loadedSettings = await getSettings();
        setSettings(loadedSettings);
        applyThemeAttribute(document.documentElement, loadedSettings.theme || 'system');
        const savedMode = await getDeliveryModePreference();
        setDeliveryMode(
          savedMode === 'file' || savedMode === 'text'
            ? savedMode
            : (loadedSettings.defaultDeliveryMode === 'text' ? 'text' : 'file')
        );

        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.id || !tab.url) return;
        const host = new URL(tab.url).hostname;
        if (host.includes('chatgpt.com') || host.includes('openai.com')) setProviderId('chatgpt');
        else if (host.includes('claude.ai')) setProviderId('claude');
        else if (host.includes('gemini.google.com') || host.includes('bard.google.com')) setProviderId('gemini');

        try {
          const response = await chrome.tabs.sendMessage(tab.id, { type: 'PHERO_CHECK_STATE' });
          if (response?.state) setConversationState(response.state);
          const statusRes = await chrome.tabs.sendMessage(tab.id, { type: 'PHERO_GET_CAPTURE_STATUS' });
          if (statusRes?.capturing) {
            setCapturing(true);
            setCaptureProgress(statusRes.progress || { method: 'API', messagesCaptured: 0, elapsed: 0 });
          }
        } catch { /* ignore */ }
      } catch (err) {
        Logger.error('Failed to query tab in popup', err);
      } finally {
        setLoading(false);
      }
    }
    initPopup();
  }, []);

  useEffect(() => {
    const pref = settings?.theme || 'system';
    applyThemeAttribute(document.documentElement, pref);
    if (pref !== 'system') return undefined;
    return watchSystemTheme(() => applyThemeAttribute(document.documentElement, 'system'));
  }, [settings?.theme]);

  useEffect(() => {
    const onKeyDown = e => {
      if (e.key !== 'Escape') return;
      if (showImport) setShowImport(false);
      else if (showOptions) setShowOptions(false);
      else if (capturedSummary && !transferring) {
        setCapturedSummary(null);
        setPendingDest(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showImport, showOptions, capturedSummary, transferring]);

  const sendTabMessageWithInject = async (tabId, message) => {
    try {
      return await chrome.tabs.sendMessage(tabId, message);
    } catch {
      if (chrome.scripting) {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
        await new Promise(r => setTimeout(r, 120));
        return chrome.tabs.sendMessage(tabId, message);
      }
      throw new Error('Could not establish connection. Receiving end does not exist.');
    }
  };

  const handleSelectDestination = async (dest, { resumeFromCache = false, forceCrossCheck = false } = {}) => {
    try {
      setCapturing(true);
      setCaptureProgress({ method: providerId === 'chatgpt' ? 'API' : 'DOM', messagesCaptured: 0, pagesFetched: 0, elapsed: 0 });
      setPendingDest(dest);
      setCapturedSummary(null);
      setLargeChatStrategy('all');
      setTransferSuccess(false);
      setErrorInfo(null);

      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error('No active tab found.');

      const response = await sendTabMessageWithInject(tab.id, {
        type: 'PHERO_CAPTURE_CONVERSATION',
        destinationProvider: dest,
        deliveryMode: settings?.defaultDeliveryMode || 'auto',
        resumeFromCache,
        forceCrossCheck
      });

      if (response?.cancelled) {
        setErrorInfo(formatActionableError('cancelled'));
        setPendingDest(null);
        return;
      }
      if (!response?.success || !response.summary) {
        throw new Error(response?.error || 'No active conversation found.');
      }

      setCapturedSummary(response.summary);
      setDeepVerifyState({ running: false, result: response.summary?.verificationReport?.deepVerify || null });
      if (settings?.deepVerifyAfterCapture && response.summary?.method === 'API') {
        handleDeepVerify();
      }
      if (response.summary.canInlineText === false) {
        setDeliveryMode('file');
      } else if (response.summary.deliveryMode === 'text' || response.summary.deliveryMode === 'file') {
        const savedPref = await getDeliveryModePreference();
        setDeliveryMode(savedPref === 'file' || savedPref === 'text' ? savedPref : response.summary.deliveryMode);
      }
    } catch (err) {
      Logger.error('Error capturing conversation from popup', err);
      setErrorInfo(formatActionableError(err));
      setPendingDest(null);
    } finally {
      setCapturing(false);
    }
  };

  const handleCancelCapture = async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id) await chrome.tabs.sendMessage(tab.id, { type: 'PHERO_CANCEL_CAPTURE' });
    } catch { /* ignore */ }
    setCapturing(false);
    setPendingDest(null);
  };

  const handleDeepVerify = async () => {
    setDeepVerifyState({ running: true, result: null });
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) {
        setDeepVerifyState({ running: false, result: { status: 'unavailable', label: 'Deep check: not available' } });
        return;
      }
      const res = await sendTabMessageWithInject(tab.id, { type: 'PHERO_DEEP_VERIFY' });
      const result = res?.result || { status: 'unavailable', label: 'Deep check: not available' };
      setDeepVerifyState({ running: false, result });
      setCapturedSummary(prev => prev ? {
        ...prev,
        verificationReport: prev.verificationReport ? { ...prev.verificationReport, deepVerify: result } : prev.verificationReport
      } : prev);
    } catch {
      setDeepVerifyState({ running: false, result: { status: 'unavailable', label: 'Deep check: not available' } });
    }
  };

  const handleCancelDeepVerify = async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id) await chrome.tabs.sendMessage(tab.id, { type: 'PHERO_CANCEL_DEEP_VERIFY' });
    } catch { /* ignore */ }
    setDeepVerifyState({ running: false, result: { status: 'cancelled', label: 'Deep check: cancelled' } });
  };

  const handleChangeDeliveryMode = async nextMode => {
    setDeliveryMode(nextMode);
    await saveDeliveryModePreference(nextMode).catch(() => {});
  };

  const handleConfirmSend = async () => {
    if (!pendingDest) return;
    try {
      setTransferring(true);
      setErrorInfo(null);
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error('No active tab found.');
      const response = await sendTabMessageWithInject(tab.id, {
        type: 'PHERO_TRIGGER_HANDOFF',
        destinationProvider: pendingDest,
        useCached: Boolean(capturedSummary),
        deliveryMode,
        largeChatStrategy,
        recentMessagesCount: capturedSummary?.recentMessagesCount || settings?.largeChatRecentCount
      });

      if (response?.success) {
        setTransferSuccess(true);
        setTransferring(false);
        const isPartial =
          response.isComplete === false ||
          (capturedSummary?.completeness && capturedSummary.completeness !== 'COMPLETE');
        if (!isPartial) setTimeout(() => window.close(), 900);
      } else {
        setErrorInfo(formatActionableError(response?.error || 'Transfer failed.', { quotaExceeded: Boolean(response?.quotaExceeded) }));
        setTransferring(false);
      }
    } catch (err) {
      Logger.error('Error triggering handoff from popup', err);
      setErrorInfo(formatActionableError(err));
      setTransferring(false);
    }
  };

  const handleSaveMd = async () => {
    try {
      setSavingMd(true);
      setErrorInfo(null);
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) return;
      const response = await sendTabMessageWithInject(tab.id, {
        type: 'PHERO_EXPORT_MD',
        useCached: Boolean(capturedSummary)
      });
      if (response && !response.success) throw new Error(response.error || 'Save failed');
    } catch (err) {
      Logger.error('Save as .md failed', err);
      setErrorInfo(formatActionableError(err));
    } finally {
      setSavingMd(false);
    }
  };

  const handleUpdateSettings = async partial => {
    setSettings(await saveSettings(partial));
  };

  const handleCopyFullTestReport = async () => {
    let storedHealth = selectorHealth;
    let pageUrl = null;
    let tabReport = capturedSummary?.verificationReport || null;
    let liveReport = null;
    let sharedTrace = [];
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      pageUrl = tab?.url || null;
      if (tab?.id) {
        try {
          const liveHealth = await sendTabMessageWithInject(tab.id, { type: 'PHERO_CHECK_SELECTOR_HEALTH' });
          if (liveHealth?.success && liveHealth.health) storedHealth = liveHealth.health;
        } catch { /* ignore */ }
        try {
          const statusRes = await chrome.tabs.sendMessage(tab.id, { type: 'PHERO_GET_CAPTURE_STATUS' });
          if (statusRes?.liveReport) liveReport = statusRes.liveReport;
          if (!tabReport && statusRes?.lastVerificationReport) tabReport = statusRes.lastVerificationReport;
        } catch { /* ignore */ }
        try {
          const repRes = await chrome.runtime.sendMessage({ type: 'PHERO_GET_TAB_REPORT', tabId: tab.id });
          if (repRes?.success && repRes.found && repRes.report && !tabReport) tabReport = repRes.report;
        } catch { /* ignore */ }
        try {
          const traceRes = await chrome.runtime.sendMessage({ type: 'PHERO_GET_TRACE', limit: 50, tabId: tab.id });
          if (traceRes?.success && Array.isArray(traceRes.trace)) sharedTrace = traceRes.trace;
        } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
    const reportJson = buildFullTestReport({
      version: '0.9.0',
      providerId,
      destination: pendingDest,
      deliveryMode,
      summary: capturedSummary,
      selectorHealth: storedHealth,
      verificationReport: tabReport,
      liveReport,
      trace: sharedTrace,
      error: errorInfo,
      pageUrl
    });
    try {
      await navigator.clipboard?.writeText(reportJson);
      setCopiedDetails(true);
      setTimeout(() => setCopiedDetails(false), 2000);
    } catch { /* ignore */ }
  };

  const runSelectorHealthCheck = async () => {
    try {
      setCheckingHealth(true);
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) return;
      const res = await sendTabMessageWithInject(tab.id, { type: 'PHERO_CHECK_SELECTOR_HEALTH' });
      setSelectorHealth(res?.success && res.health ? res.health : { lines: ['FAIL selector check unavailable'] });
    } catch {
      setSelectorHealth({ lines: ['FAIL selector check unavailable (refresh tab)'] });
    } finally {
      setCheckingHealth(false);
    }
  };

  const pendingDestName = pendingDest ? (getProviderName(pendingDest) || pendingDest) : 'destination';
  const destinations = providerId
    ? (SUPPORTED_DESTINATIONS[providerId] || []).map(id => ({ id, name: getProviderName(id) || id }))
    : [];

  return (
    <main className="w-[320px] min-h-[220px] bg-[var(--phero-bg)] text-[var(--phero-text-primary)] p-3.5 font-sans antialiased select-none border border-[var(--phero-border)] rounded-[var(--phero-r-lg)] shadow-lg">
      <div className="sr-only" aria-live="polite">
        {capturing ? 'Capturing conversation' : capturedSummary ? `Capture ${capturedSummary.completeness || 'complete'}` : ''}
      </div>
      <PopupHeader
        providerId={providerId}
        showOptions={showOptions}
        onToggleOptions={() => {
          setShowImport(false);
          setShowOptions(prev => !prev);
        }}
      />

      {showImport ? (
        <Suspense fallback={<div className="p-3 text-xs text-[var(--phero-text-secondary)]">Loading import…</div>}>
          <ImportPanel
            defaultDestination={settings?.defaultDestination || 'claude'}
            deliveryMode={deliveryMode}
            onClose={() => setShowImport(false)}
          />
        </Suspense>
      ) : showOptions && settings ? (
        <Suspense fallback={<div className="p-3 text-xs text-[var(--phero-text-secondary)]">Loading settings…</div>}>
          <OptionsPanel
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onCheckSelectorHealth={runSelectorHealthCheck}
            selectorHealth={selectorHealth}
            checkingHealth={checkingHealth}
            onCopyFullTestReport={handleCopyFullTestReport}
            onOpenImport={() => {
              setShowOptions(false);
              setShowImport(true);
            }}
            onClose={() => setShowOptions(false)}
          />
        </Suspense>
      ) : loading ? (
        <div className="space-y-2 py-2" role="status" aria-label="Detecting workspace">
          <div className="h-10 rounded-[var(--phero-r-md)] bg-[var(--phero-card)] border border-[var(--phero-border)] animate-pulse motion-reduce:animate-none" />
          <div className="h-9 rounded-[var(--phero-r-md)] bg-[var(--phero-card)] border border-[var(--phero-border)] animate-pulse motion-reduce:animate-none" />
          <span className="sr-only">Detecting workspace...</span>
        </div>
      ) : !providerId ? (
        <div className="p-3 rounded-[var(--phero-r-md)] bg-[var(--phero-card)] border border-[var(--phero-border)] text-center space-y-1.5">
          <div className="text-xs font-semibold text-[var(--phero-text-primary)]">No conversation open</div>
          <p className="text-[11px] text-[var(--phero-text-secondary)] leading-relaxed">
            Open a ChatGPT, Claude, or Gemini chat tab to continue it elsewhere.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {errorInfo ? (
            <Toast tone="danger" role="alert" className="space-y-2">
              <div className="flex items-start gap-1.5">
                <AlertIcon size={13} className="shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">{errorInfo.title}</div>
                  <div>{sanitizeErrorMessage(errorInfo.message)}</div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button variant="secondary" size="sm" onClick={() => setErrorInfo(null)}>
                  Back
                </Button>
                <Button variant="secondary" size="sm" onClick={handleCopyFullTestReport}>
                  <CopyIcon size={11} />
                  <span>{copiedDetails ? 'Copied details' : 'Copy details'}</span>
                </Button>
              </div>
            </Toast>
          ) : capturing ? (
            <CaptureProgressPanel
              progress={captureProgress}
              destinationName={pendingDestName}
              onCancel={handleCancelCapture}
            />
          ) : capturedSummary ? (
            <CaptureSummaryCard
              summary={capturedSummary}
              destinationName={pendingDestName}
              deliveryMode={deliveryMode}
              onChangeDeliveryMode={handleChangeDeliveryMode}
              largeChatStrategy={largeChatStrategy}
              onChangeLargeChatStrategy={setLargeChatStrategy}
              onConfirmSend={handleConfirmSend}
              onSaveMd={handleSaveMd}
              savingMd={savingMd}
              onRunFullCheck={() => {
                if (pendingDest) handleSelectDestination(pendingDest, { forceCrossCheck: true });
              }}
              onDeepVerify={handleDeepVerify}
              onCancelDeepVerify={handleCancelDeepVerify}
              deepVerifyState={deepVerifyState}
              onRetryCapture={() => handleSelectDestination(pendingDest, { resumeFromCache: true })}
              onCancel={() => {
                setCapturedSummary(null);
                setPendingDest(null);
              }}
              sending={transferring}
              sent={transferSuccess}
            />
          ) : (
            <>
              {conversationState?.isInConversation && (
                <div className="p-2.5 rounded-[var(--phero-r-md)] bg-[var(--phero-card)] border border-[var(--phero-border)]">
                  <div className="text-[13px] font-medium text-[var(--phero-text-primary)] truncate mb-0.5">
                    {conversationState.title || 'Current Conversation'}
                  </div>
                  <div className="text-[11px] text-[var(--phero-text-secondary)] flex items-center justify-between">
                    <span>Ready to capture</span>
                    {conversationState.isStreaming && (
                      <span className="text-[var(--phero-warn-text)] flex items-center gap-1">
                        <SpinnerIcon size={10} />
                        Generating...
                      </span>
                    )}
                  </div>
                </div>
              )}
              <PopupDestinationsList
                destinations={destinations}
                defaultDestination={settings?.defaultDestination}
                transferring={transferring}
                capturing={capturing}
                transferSuccess={transferSuccess}
                pendingDest={pendingDest}
                onSelectDestination={handleSelectDestination}
              />
            </>
          )}
        </div>
      )}
    </main>
  );
};

export const Popup = () => (
  <ErrorBoundary surface="popup">
    <PopupInner />
  </ErrorBoundary>
);
