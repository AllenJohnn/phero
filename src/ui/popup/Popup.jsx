import React, { useEffect, useState } from 'react';
import { SpinnerIcon } from '../icons/index.jsx';
import { Logger } from '../../shared/logger.js';
import { AdapterRegistry } from '../../adapters/registry.js';
import {
  getSettings,
  saveSettings,
  getDeliveryModePreference,
  saveDeliveryModePreference
} from '../../core/storage/settings.js';
import {
  recordRecentCapture,
  getRecentCaptures,
  clearRecentCaptures,
  recordLastHandoff,
  getLastHandoff,
  clearAllPheroData
} from '../../core/storage/recent-captures.js';
import { CaptureProgressPanel } from './CaptureProgressPanel.jsx';
import { CaptureSummaryCard } from './CaptureSummaryCard.jsx';
import { OptionsPanel } from './OptionsPanel.jsx';
import { ImportPanel } from './ImportPanel.jsx';
import { PopupHeader } from './PopupHeader.jsx';
import { PopupDiagnosticsBar } from './PopupDiagnosticsBar.jsx';
import { PopupDestinationsList, PopupExportImportRow } from './PopupIdleSections.jsx';
import { ErrorBoundary } from '../components/ErrorBoundary.jsx';
import { formatActionableError, buildDiagnosticInfo, buildFullTestReport } from './error-helper.js';
import { launchPreparedHandoff, prepareHandoffPreview } from '../../content/handoff-launcher.js';
import { applyThemeAttribute, watchSystemTheme } from '../styles/theme.js';

const PopupInner = () => {
  const [loading, setLoading] = useState(true);
  const [providerId, setProviderId] = useState(null);
  const [capturing, setCapturing] = useState(false);
  const [captureProgress, setCaptureProgress] = useState(null);
  const [capturedSummary, setCapturedSummary] = useState(null);
  const [importedItem, setImportedItem] = useState(null);
  const [deliveryMode, setDeliveryMode] = useState('file');
  const [largeChatStrategy, setLargeChatStrategy] = useState('all');
  const [excludeOldestCount, setExcludeOldestCount] = useState(0);
  const [transferring, setTransferring] = useState(false);
  const [pendingDest, setPendingDest] = useState(null);
  const [transferSuccess, setTransferSuccess] = useState(false);
  const [errorInfo, setErrorInfo] = useState(null);
  const [warningMessage, setWarningMessage] = useState(null);
  const [conversationState, setConversationState] = useState(null);
  const [exportingType, setExportingType] = useState(null);
  const [showOptions, setShowOptions] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [recentCaptures, setRecentCaptures] = useState([]);
  const [lastHandoff, setLastHandoff] = useState(null);
  const [settings, setSettings] = useState(null);
  const [copiedDiag, setCopiedDiag] = useState(false);
  const [showSelectorHealth, setShowSelectorHealth] = useState(false);
  const [selectorHealth, setSelectorHealth] = useState(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [recordedSample, setRecordedSample] = useState(false);
  const [deepVerifyState, setDeepVerifyState] = useState({ running: false, result: null });

  const lastProgressUpdateRef = React.useRef(0);
  useEffect(() => {
    const listener = message => {
      if (message?.type === 'PHERO_CAPTURE_PROGRESS' && message.progress) {
        const now = Date.now();
        // Throttle live capture progress updates to <= 4 per second to avoid jank
        const isStageBoundary = Boolean(message.progress.statusText) || message.progress.phase === 'complete';
        if (isStageBoundary || now - lastProgressUpdateRef.current >= 250) {
          lastProgressUpdateRef.current = now;
          setCaptureProgress(message.progress);
        }
      }
    };
    chrome.runtime?.onMessage?.addListener?.(listener);
    return () => {
      chrome.runtime?.onMessage?.removeListener?.(listener);
    };
  }, []);

  useEffect(() => {
    async function initPopup() {
      try {
        const loadedSettings = await getSettings();
        setSettings(loadedSettings);
        applyThemeAttribute(document.documentElement, loadedSettings.theme || 'system');
        setRecentCaptures(await getRecentCaptures().catch(() => []));
        setLastHandoff(await getLastHandoff().catch(() => null));
        const savedMode = await getDeliveryModePreference();
        if (savedMode === 'file' || savedMode === 'text') {
          setDeliveryMode(savedMode);
        } else if (loadedSettings.defaultDeliveryMode === 'text') {
          setDeliveryMode('text');
        } else {
          setDeliveryMode('file');
        }

        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.id || !tab.url) {
          setLoading(false);
          return;
        }
        const url = new URL(tab.url);
        if (url.hostname.includes('chatgpt.com') || url.hostname.includes('openai.com')) {
          setProviderId('chatgpt');
        } else if (url.hostname.includes('claude.ai')) {
          setProviderId('claude');
        } else if (url.hostname.includes('gemini.google.com') || url.hostname.includes('bard.google.com')) {
          setProviderId('gemini');
        }
        try {
          const response = await chrome.tabs.sendMessage(tab.id, { type: 'PHERO_CHECK_STATE' });
          if (response && response.state) {
            setConversationState(response.state);
          }
          const statusRes = await chrome.tabs.sendMessage(tab.id, { type: 'PHERO_GET_CAPTURE_STATUS' });
          if (statusRes?.capturing) {
            setCapturing(true);
            setCaptureProgress(statusRes.progress || { method: 'API', messagesCaptured: 0, elapsed: 0 });
          }
        } catch {}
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
      if (e.key === 'Escape') {
        if (showOptions) {
          setShowOptions(false);
        } else if (showImport) {
          setShowImport(false);
        } else if (capturedSummary && !transferring) {
          setImportedItem(null);
          setCapturedSummary(null);
          setPendingDest(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showOptions, showImport, capturedSummary, transferring]);

  const sendTabMessageWithInject = async (tabId, message) => {
    try {
      return await chrome.tabs.sendMessage(tabId, message);
    } catch {
      if (chrome.scripting) {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
        await new Promise(r => setTimeout(r, 120));
        return await chrome.tabs.sendMessage(tabId, message);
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
      setExcludeOldestCount(0);
      setTransferSuccess(false);
      setWarningMessage(null);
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
      recordRecentCapture({
        title: response.summary.title,
        provider: providerId,
        completeness: response.summary.completeness,
        messageCount: response.summary.stats?.messages ?? 0,
        method: response.summary.method
      }).then(list => setRecentCaptures(list)).catch(() => {});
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
    } catch {}
    setCapturing(false);
    setPendingDest(null);
  };

  const handleFinishEarly = async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id) await chrome.tabs.sendMessage(tab.id, { type: 'PHERO_FINISH_CAPTURE_EARLY' });
    } catch {}
  };

  const handleDeepVerify = async () => {
    setDeepVerifyState({ running: true, result: null });
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) {
        setDeepVerifyState({ running: false, result: { status: 'unavailable', label: 'Deep: not available' } });
        return;
      }
      const res = await sendTabMessageWithInject(tab.id, { type: 'PHERO_DEEP_VERIFY' });
      const result = res?.result || { status: 'unavailable', label: 'Deep: not available' };
      setDeepVerifyState({ running: false, result });
      setCapturedSummary(prev => prev ? {
        ...prev,
        verificationReport: prev.verificationReport ? { ...prev.verificationReport, deepVerify: result } : prev.verificationReport
      } : prev);
    } catch {
      setDeepVerifyState({ running: false, result: { status: 'unavailable', label: 'Deep: not available' } });
    }
  };

  const handleCancelDeepVerify = async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id) await chrome.tabs.sendMessage(tab.id, { type: 'PHERO_CANCEL_DEEP_VERIFY' });
    } catch {}
    setDeepVerifyState({ running: false, result: { status: 'cancelled', label: 'Deep: cancelled' } });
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
      const response = importedItem
        ? await launchPreparedHandoff({
            extraction: {
              conversation: importedItem.conversation,
              isComplete: false,
              completeness: 'UNKNOWN',
              method: 'import',
              totalTurnsDetected: importedItem.messageCount,
              warnings: ['Imported locally from file.'],
              stats: { messages: importedItem.messageCount, codeBlocks: 0, images: 0, files: 0, branches: 0 }
            },
            sourceProvider: importedItem.sourceProvider || 'chatgpt',
            destinationProvider: pendingDest,
            deliveryMode,
            largeChatStrategy,
            recentMessagesCount: capturedSummary?.recentMessagesCount,
            excludeOldestCount
          })
        : await (async () => {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (!tab?.id) throw new Error('No active tab found.');
            return sendTabMessageWithInject(tab.id, {
              type: 'PHERO_TRIGGER_HANDOFF',
              destinationProvider: pendingDest,
              useCached: Boolean(capturedSummary),
              deliveryMode,
              largeChatStrategy,
              recentMessagesCount: capturedSummary?.recentMessagesCount,
              excludeOldestCount
            });
          })();

      if (response && response.success) {
        setImportedItem(null);
        setTransferSuccess(true);
        setTransferring(false);
        const isPartial =
          response.isComplete === false ||
          (capturedSummary && capturedSummary.completeness && capturedSummary.completeness !== 'COMPLETE');
        recordLastHandoff({ provider: pendingDest, status: isPartial ? 'PARTIAL' : 'COMPLETE' })
          .then(h => setLastHandoff(h))
          .catch(() => {});
        if (isPartial) {
          setWarningMessage(
            response.warning || capturedSummary?.warning || 'Capture may be incomplete; earlier messages might be missing.'
          );
        } else {
          setTimeout(() => window.close(), 1100);
        }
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

  const handleExport = async format => {
    try {
      setExportingType(format);
      setErrorInfo(null);
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) return;
      const response = await sendTabMessageWithInject(tab.id, {
        type: format === 'md' ? 'PHERO_EXPORT_MD' : 'PHERO_EXPORT',
        useCached: Boolean(capturedSummary)
      });
      if (response && !response.success) throw new Error(response.error || 'Export failed');
    } catch (err) {
      Logger.error('Export failed', err);
      setErrorInfo(formatActionableError(err));
    } finally {
      setExportingType(null);
    }
  };

  const handleUpdateSettings = async partial => {
    const next = await saveSettings(partial);
    setSettings(next);
    if (partial.debugLogging !== undefined) Logger.setEnabled(Boolean(partial.debugLogging));
  };

  const handleCopyDiagnostics = async () => {
    const diagText = buildDiagnosticInfo({
      providerId,
      destination: pendingDest,
      deliveryMode,
      summary: capturedSummary,
      selectorHealth,
      error: errorInfo
    });
    try {
      await navigator.clipboard?.writeText(diagText);
      setCopiedDiag(true);
      setTimeout(() => setCopiedDiag(false), 2000);
    } catch {}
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
        } catch {}
        try {
          const statusRes = await chrome.tabs.sendMessage(tab.id, { type: 'PHERO_GET_CAPTURE_STATUS' });
          if (statusRes?.liveReport) liveReport = statusRes.liveReport;
          if (!tabReport && statusRes?.lastVerificationReport) tabReport = statusRes.lastVerificationReport;
        } catch {}
        try {
          const repRes = await chrome.runtime.sendMessage({ type: 'PHERO_GET_TAB_REPORT', tabId: tab.id });
          if (repRes?.success && repRes.found && repRes.report && !tabReport) tabReport = repRes.report;
        } catch {}
        try {
          const traceRes = await chrome.runtime.sendMessage({ type: 'PHERO_GET_TRACE', limit: 50, tabId: tab.id });
          if (traceRes?.success && Array.isArray(traceRes.trace)) sharedTrace = traceRes.trace;
        } catch {}
      }
      if (!storedHealth) {
        const res = await chrome.storage.local.get('phero_selector_health');
        if (res?.phero_selector_health) storedHealth = res.phero_selector_health;
      }
    } catch {}
    const reportJson = buildFullTestReport({
      version: '0.7.4',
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
    try { await navigator.clipboard?.writeText(reportJson); } catch {}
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

  const handleToggleSelectorHealth = () => {
    const next = !showSelectorHealth;
    setShowSelectorHealth(next);
    if (next && !selectorHealth && !checkingHealth) runSelectorHealthCheck();
  };

  const handleRecordSample = async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) return;
      const res = await sendTabMessageWithInject(tab.id, { type: 'PHERO_RECORD_SAMPLE' });
      if (res?.success && res.sample) {
        try { await navigator.clipboard?.writeText(JSON.stringify(res.sample, null, 2)); } catch {}
        setRecordedSample(true);
        setTimeout(() => setRecordedSample(false), 2000);
      }
    } catch (err) {
      Logger.error('Record sample failed', err);
    }
  };

  const registry = AdapterRegistry.getInstance();
  const pendingDestAdapter = pendingDest ? registry.getAdapter(pendingDest) : null;
  const pendingDestName = pendingDestAdapter ? pendingDestAdapter.name : 'destination';
  const destinations = providerId
    ? (registry.getAdapter(providerId)?.supportedDestinations || []).map(id => registry.getAdapter(id)).filter(Boolean)
    : [];

  return (
    <main className="w-[320px] min-h-[340px] bg-[var(--phero-bg)] text-[var(--phero-text-primary)] p-3.5 font-sans antialiased select-none border border-[var(--phero-border)] rounded-[var(--phero-r-lg)] shadow-lg">
      <div className="sr-only" aria-live="polite">
        {capturing ? 'Capturing conversation' : capturedSummary ? `Capture ${capturedSummary.completeness || 'complete'}` : ''}
      </div>
      <PopupHeader
        providerId={providerId}
        showOptions={showOptions}
        onToggleOptions={() => setShowOptions(prev => !prev)}
      />

      {showOptions && settings ? (
        <OptionsPanel
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          onClearAllData={async () => {
            await clearAllPheroData();
            setRecentCaptures([]);
            setLastHandoff(null);
            setSettings(await getSettings());
          }}
          onCopyFullTestReport={handleCopyFullTestReport}
          onClose={() => setShowOptions(false)}
        />
      ) : showImport ? (
        <ImportPanel
          includeToolAndSystem={Boolean(settings?.includeToolAndSystem)}
          onSelectConversation={item => {
            setShowImport(false);
            const dest = item.sourceProvider === 'claude' ? 'chatgpt' : 'claude';
            const preview = prepareHandoffPreview(
              { conversation: item.conversation, isComplete: false, completeness: 'UNKNOWN' },
              dest,
              { deliveryMode, partSizeBytes: settings?.partSizeBytes }
            );
            setImportedItem(item);
            setCapturedSummary({
              title: item.title,
              completeness: 'UNKNOWN',
              isComplete: false,
              method: 'import',
              warnings: ['Imported locally from file.'],
              stats: { messages: item.messageCount, codeBlocks: 0, images: 0, files: 0, branches: 0 },
              totalBytes: preview.totalBytes,
              partCount: preview.partCount,
              deliveryMode: preview.deliveryMode,
              canInlineText: preview.canInlineText,
              isVeryLarge: preview.isVeryLarge,
              recentMessagesCount: preview.recentMessagesCount
            });
            setPendingDest(dest);
          }}
          onClose={() => setShowImport(false)}
        />
      ) : loading ? (
        <div className="space-y-2 py-2" role="status" aria-label="Detecting workspace">
          <div className="h-10 rounded-[var(--phero-r-md)] bg-[var(--phero-card)] border border-[var(--phero-border)] animate-pulse motion-reduce:animate-none" />
          <div className="h-9 rounded-[var(--phero-r-md)] bg-[var(--phero-card)] border border-[var(--phero-border)] animate-pulse motion-reduce:animate-none" />
          <div className="h-9 rounded-[var(--phero-r-md)] bg-[var(--phero-card)] border border-[var(--phero-border)] animate-pulse motion-reduce:animate-none" />
          <span className="sr-only">Detecting workspace...</span>
        </div>
      ) : !providerId ? (
        <div className="p-3 rounded-[var(--phero-r-md)] bg-[var(--phero-card)] border border-[var(--phero-border)] text-center space-y-1.5">
          <div className="text-xs font-semibold text-[var(--phero-text-primary)]">No conversation open</div>
          <p className="text-[11px] text-[var(--phero-text-secondary)] leading-relaxed">
            Open a ChatGPT, Claude, or Gemini chat tab to capture and continue seamlessly.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {settings && !settings.onboardingDismissed && !capturing && !capturedSummary && (
            <div className="p-2.5 rounded-[var(--phero-r-md)] bg-[var(--phero-card)] border border-[var(--phero-accent)]/40 text-[11px] space-y-1.5" role="region" aria-label="Quick start tips">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--phero-text-primary)]">Quick start</span>
                <button
                  type="button"
                  onClick={() => handleUpdateSettings({ onboardingDismissed: true })}
                  className="text-[10px] text-[var(--phero-text-secondary)] hover:text-[var(--phero-text-primary)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)] rounded px-1"
                >
                  Dismiss
                </button>
              </div>
              <ol className="list-decimal list-inside text-[var(--phero-text-secondary)] space-y-0.5 text-[10px]">
                <li>Capture the active conversation</li>
                <li>Choose destination (Claude, Gemini, ChatGPT)</li>
                <li>Review the handoff &amp; press Send</li>
              </ol>
            </div>
          )}
          {conversationState && conversationState.isInConversation && !capturing && !capturedSummary && (
            <div className="p-2.5 rounded-[var(--phero-r-md)] bg-[var(--phero-card)] border border-[var(--phero-border)]">
              <div className="text-[13px] font-medium text-[var(--phero-text-primary)] truncate mb-1">
                {conversationState.title || 'Current Conversation'}
              </div>
              <div className="text-[11px] text-[var(--phero-text-secondary)] flex items-center justify-between">
                <span>{conversationState.messageCount} messages</span>
                {conversationState.isStreaming && (
                  <span className="text-[var(--phero-warn-text)] flex items-center gap-1">
                    <SpinnerIcon size={10} />
                    Generating...
                  </span>
                )}
              </div>
            </div>
          )}

          {capturing ? (
            <CaptureProgressPanel
              progress={captureProgress}
              destinationName={pendingDestName}
              onCancel={handleCancelCapture}
              onFinishEarly={handleFinishEarly}
              onCopyReport={handleCopyFullTestReport}
            />
          ) : capturedSummary ? (
            <CaptureSummaryCard
              summary={capturedSummary}
              destinationName={pendingDestName}
              deliveryMode={deliveryMode}
              onChangeDeliveryMode={handleChangeDeliveryMode}
              largeChatStrategy={largeChatStrategy}
              onChangeLargeChatStrategy={setLargeChatStrategy}
              excludeOldestCount={excludeOldestCount}
              onChangeExcludeOldestCount={setExcludeOldestCount}
              onConfirmSend={handleConfirmSend}
              onRunFullCheck={() => {
                if (pendingDest) handleSelectDestination(pendingDest, { forceCrossCheck: true });
              }}
              onDeepVerify={handleDeepVerify}
              onCancelDeepVerify={handleCancelDeepVerify}
              deepVerifyState={deepVerifyState}
              onRetryCapture={() => {
                if (importedItem) {
                  setImportedItem(null);
                  setCapturedSummary(null);
                  setShowImport(true);
                  return;
                }
                handleSelectDestination(pendingDest, { resumeFromCache: true });
              }}
              onCancel={() => {
                setImportedItem(null);
                setCapturedSummary(null);
                setPendingDest(null);
              }}
              sending={transferring}
            />
          ) : (
            <PopupDestinationsList
              destinations={destinations}
              transferring={transferring}
              capturing={capturing}
              transferSuccess={transferSuccess}
              pendingDest={pendingDest}
              onSelectDestination={handleSelectDestination}
            />
          )}

          <PopupExportImportRow
            exportingType={exportingType}
            capturing={capturing}
            onExport={handleExport}
            onOpenImport={() => setShowImport(true)}
            lastHandoff={lastHandoff}
            recentCaptures={recentCaptures}
            showRecents={!capturing && !capturedSummary}
            onClearRecentCaptures={async () => {
              await clearRecentCaptures();
              setRecentCaptures([]);
            }}
          />

          <PopupDiagnosticsBar
            showSelectorHealth={showSelectorHealth}
            onToggleSelectorHealth={handleToggleSelectorHealth}
            checkingHealth={checkingHealth}
            selectorHealth={selectorHealth}
            onRunSelectorHealthCheck={runSelectorHealthCheck}
            recordedSample={recordedSample}
            onRecordSample={handleRecordSample}
            copiedDiag={copiedDiag}
            onCopyDiagnostics={handleCopyDiagnostics}
            errorInfo={errorInfo}
            onOpenImport={() => {
              setErrorInfo(null);
              setShowImport(true);
            }}
            warningMessage={warningMessage}
          />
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
