import React, { useEffect, useState } from 'react';
import {
  PheroLogo,
  ClaudeLogo,
  ChatGPTLogo,
  GeminiLogo,
  TransitArrow,
  SpinnerIcon,
  CheckIcon,
  AlertIcon,
  DownloadIcon,
  SettingsIcon,
  FileTextIcon,
  CopyIcon
} from '../icons/index.jsx';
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
import { ErrorBoundary } from '../components/ErrorBoundary.jsx';
import { formatActionableError, buildDiagnosticInfo, buildFullTestReport } from './error-helper.js';
import { launchPreparedHandoff, prepareHandoffPreview } from '../../content/handoff-launcher.js';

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

  useEffect(() => {
    const listener = message => {
      if (message?.type === 'PHERO_CAPTURE_PROGRESS' && message.progress) {
        setCaptureProgress(message.progress);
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

        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true
        });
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
          const response = await chrome.tabs.sendMessage(tab.id, {
            type: 'PHERO_CHECK_STATE'
          });
          if (response && response.state) {
            setConversationState(response.state);
          }
          const statusRes = await chrome.tabs.sendMessage(tab.id, {
            type: 'PHERO_GET_CAPTURE_STATUS'
          });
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
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ['content.js']
        });
        await new Promise(r => setTimeout(r, 120));
        return await chrome.tabs.sendMessage(tabId, message);
      }
      throw new Error('Could not establish connection. Receiving end does not exist.');
    }
  };

  const handleSelectDestination = async (dest, { resumeFromCache = false } = {}) => {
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
        resumeFromCache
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
        if (savedPref === 'file' || savedPref === 'text') {
          setDeliveryMode(savedPref);
        } else {
          setDeliveryMode(response.summary.deliveryMode);
        }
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
      if (tab?.id) {
        await chrome.tabs.sendMessage(tab.id, { type: 'PHERO_CANCEL_CAPTURE' });
      }
    } catch {}
    setCapturing(false);
    setPendingDest(null);
  };

  const handleFinishEarly = async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id) {
        await chrome.tabs.sendMessage(tab.id, { type: 'PHERO_FINISH_CAPTURE_EARLY' });
      }
    } catch {}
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
              stats: {
                messages: importedItem.messageCount,
                codeBlocks: 0,
                images: 0,
                files: 0,
                branches: 0
              }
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
        recordLastHandoff({
          provider: pendingDest,
          status: isPartial ? 'PARTIAL' : 'COMPLETE'
        }).then(h => setLastHandoff(h)).catch(() => {});
        if (isPartial) {
          setWarningMessage(
            response.warning ||
              capturedSummary?.warning ||
              'Capture may be incomplete; earlier messages might be missing.'
          );
        } else {
          setTimeout(() => {
            window.close();
          }, 1100);
        }
      } else {
        const formatted = formatActionableError(response?.error || 'Transfer failed.', {
          quotaExceeded: Boolean(response?.quotaExceeded)
        });
        setErrorInfo(formatted);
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
      const msgType = format === 'md' ? 'PHERO_EXPORT_MD' : 'PHERO_EXPORT';
      const response = await sendTabMessageWithInject(tab.id, {
        type: msgType,
        useCached: Boolean(capturedSummary)
      });
      if (response && !response.success) {
        throw new Error(response.error || 'Export failed');
      }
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
    if (partial.debugLogging !== undefined) {
      Logger.setEnabled(Boolean(partial.debugLogging));
    }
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

  const runSelectorHealthCheck = async () => {
    try {
      setCheckingHealth(true);
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) return;
      const res = await sendTabMessageWithInject(tab.id, { type: 'PHERO_CHECK_SELECTOR_HEALTH' });
      if (res?.success && res.health) {
        setSelectorHealth(res.health);
      } else {
        setSelectorHealth({ lines: ['FAIL selector check unavailable'] });
      }
    } catch {
      setSelectorHealth({ lines: ['FAIL selector check unavailable (refresh tab)'] });
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleToggleSelectorHealth = () => {
    const next = !showSelectorHealth;
    setShowSelectorHealth(next);
    if (next && !selectorHealth && !checkingHealth) {
      runSelectorHealthCheck();
    }
  };

  const handleRecordSample = async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) return;
      const res = await sendTabMessageWithInject(tab.id, { type: 'PHERO_RECORD_SAMPLE' });
      if (res?.success && res.sample) {
        try {
          await navigator.clipboard?.writeText(JSON.stringify(res.sample, null, 2));
        } catch {}
        setRecordedSample(true);
        setTimeout(() => setRecordedSample(false), 2000);
      }
    } catch (err) {
      Logger.error('Record sample failed', err);
    }
  };

  const getProviderBadge = () => {
    const labels = {
      chatgpt: { name: 'ChatGPT', dot: 'bg-[#10A37F]' },
      claude: { name: 'Claude', dot: 'bg-[#D97706]' },
      gemini: { name: 'Gemini', dot: 'bg-[#1A73E8]' }
    };
    const info = labels[providerId];
    if (!info) return null;
    return (
      <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#141416] border border-[#232326] text-[11px] text-[#E4E4E7] font-medium tracking-tight">
        <span>{info.name}</span>
        <span className={`w-1.5 h-1.5 rounded-full ${info.dot}`} aria-hidden="true" />
      </div>
    );
  };

  const registry = AdapterRegistry.getInstance();
  const pendingDestAdapter = pendingDest ? registry.getAdapter(pendingDest) : null;
  const pendingDestName = pendingDestAdapter ? pendingDestAdapter.name : 'destination';

  return (
    <div className="w-[320px] bg-[#09090B] text-[#F4F4F6] p-3.5 font-sans antialiased select-none border border-[#232326] rounded-xl shadow-2xl">
      <div className="flex items-center justify-between pb-3 mb-3 border-b border-[#1E1E22]">
        <div className="flex items-center gap-1.5">
          <div className="flex items-center justify-center text-[#3B82F6]">
            <PheroLogo size={16} />
          </div>
          <span className="text-[13px] font-bold tracking-tight text-[#F4F4F6]">
            PHERO
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowOptions(prev => !prev)}
            aria-label="Open settings"
            aria-expanded={showOptions}
            title="Settings"
            className="p-1 text-[#A1A1AA] hover:text-[#F4F4F6] hover:bg-[#1E1E22] rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
          >
            <SettingsIcon size={14} />
          </button>
          {getProviderBadge()}
        </div>
      </div>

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
          onCopyFullTestReport={async () => {
            let storedHealth = selectorHealth;
            let pageUrl = null;
            let tabReport = capturedSummary?.verificationReport || null;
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
                  const repRes = await chrome.runtime.sendMessage({ type: 'PHERO_GET_TAB_REPORT', tabId: tab.id });
                  if (repRes?.success && repRes.found && repRes.report) tabReport = repRes.report;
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
              version: '0.5.0',
              providerId,
              destination: pendingDest,
              deliveryMode,
              summary: capturedSummary,
              selectorHealth: storedHealth,
              verificationReport: tabReport || 'no capture in this tab yet',
              trace: sharedTrace,
              error: errorInfo,
              pageUrl
            });
            try { await navigator.clipboard?.writeText(reportJson); } catch {}
          }}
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
          <div className="h-10 rounded-lg bg-[#141416] border border-[#1E1E22] animate-pulse motion-reduce:animate-none" />
          <div className="h-9 rounded-lg bg-[#141416] border border-[#1E1E22] animate-pulse motion-reduce:animate-none" />
          <div className="h-9 rounded-lg bg-[#141416] border border-[#1E1E22] animate-pulse motion-reduce:animate-none" />
          <span className="sr-only">Detecting workspace...</span>
        </div>
      ) : !providerId ? (
        <div className="py-3 px-1 text-center text-xs text-[#A1A1AA] leading-relaxed">
          Open a ChatGPT, Claude or Gemini conversation to begin.
        </div>
      ) : (
        <div className="space-y-2.5">
          {settings && !settings.onboardingDismissed && !capturing && !capturedSummary && (
            <div className="p-2.5 rounded-lg bg-[#141416] border border-[#3B82F6]/30 text-[11px] space-y-1.5" role="region" aria-label="Quick start tips">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#F4F4F6]">Quick start</span>
                <button
                  type="button"
                  onClick={() => handleUpdateSettings({ onboardingDismissed: true })}
                  className="text-[10px] text-[#A1A1AA] hover:text-[#F4F4F6] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded px-1"
                >
                  Dismiss
                </button>
              </div>
              <ol className="list-decimal list-inside text-[#D4D4D8] space-y-0.5 text-[10px]">
                <li>Capture the active conversation</li>
                <li>Choose destination (Claude, Gemini, ChatGPT)</li>
                <li>Review the handoff &amp; press Send</li>
              </ol>
            </div>
          )}
          {conversationState && conversationState.isInConversation && !capturing && !capturedSummary && (
            <div className="p-2.5 rounded-lg bg-[#141416] border border-[#232326]">
              <div className="text-[13px] font-medium text-[#F4F4F6] truncate mb-1">
                {conversationState.title || 'Current Conversation'}
              </div>
              <div className="text-[11px] text-[#A1A1AA] flex items-center justify-between">
                <span>{conversationState.messageCount} messages</span>
                {conversationState.isStreaming && (
                  <span className="text-[#F59E0B] flex items-center gap-1">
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
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[#A1A1AA] px-0.5 mb-1">
                Continue in
              </div>
              {registry.getAdapter(providerId)?.supportedDestinations.map(destId => {
                const destAdapter = registry.getAdapter(destId);
                return (
                  <button
                    key={destAdapter.id}
                    type="button"
                    onClick={() => handleSelectDestination(destAdapter.id)}
                    disabled={transferring || capturing}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg bg-[#111113] border border-[#232326] hover:bg-[#18181B] hover:border-[#36363A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] transition-all duration-150 cursor-pointer group text-left"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="flex items-center justify-center w-4 h-4">
                        {destAdapter.id === 'claude' && <ClaudeLogo size={15} />}
                        {destAdapter.id === 'chatgpt' && <ChatGPTLogo size={15} />}
                        {destAdapter.id === 'gemini' && <GeminiLogo size={15} />}
                      </div>
                      <span className="text-xs font-medium text-[#F4F4F6]">
                        {destAdapter.name}
                      </span>
                    </div>
                    {transferSuccess && pendingDest === destAdapter.id ? (
                      <CheckIcon size={13} className="text-[#10A37F]" />
                    ) : (
                      <TransitArrow
                        size={13}
                        className="text-[#A1A1AA] group-hover:text-[#F4F4F6] group-hover:translate-x-0.5 transition-all duration-150"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[#1E1E22]">
            <button
              type="button"
              onClick={() => handleExport('md')}
              disabled={exportingType !== null || capturing}
              aria-label="Download conversation as Markdown"
              className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#111113] hover:bg-[#18181B] border border-[#232326] text-[11px] font-medium text-[#E4E4E7] disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] transition-colors"
            >
              {exportingType === 'md' ? <SpinnerIcon size={12} className="text-[#3B82F6]" /> : <FileTextIcon size={12} />}
              <span>Download .md</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('json')}
              disabled={exportingType !== null || capturing}
              aria-label="Export conversation as JSON"
              className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#111113] hover:bg-[#18181B] border border-[#232326] text-[11px] font-medium text-[#E4E4E7] disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] transition-colors"
            >
              {exportingType === 'json' ? <SpinnerIcon size={12} className="text-[#3B82F6]" /> : <DownloadIcon size={12} />}
              <span>Export JSON</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowImport(true)}
            className="w-full px-2.5 py-1.5 rounded-md bg-[#111113] hover:bg-[#18181B] border border-[#232326] text-[11px] font-medium text-[#E4E4E7] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] transition-colors"
          >
            Import conversation (.md / .json / .zip)
          </button>

          {lastHandoff && (
            <div className="px-2 py-1 rounded bg-[#141416] border border-[#1E1E22] text-[10px] text-[#A1A1AA] flex items-center justify-between">
              <span>Last handoff: <strong className="text-[#F4F4F6]">{lastHandoff.provider}</strong></span>
              <span>{lastHandoff.status}</span>
            </div>
          )}

          {recentCaptures.length > 0 && !capturing && !capturedSummary && (
            <details className="px-2 py-1 rounded bg-[#141416] border border-[#1E1E22] text-[10px] text-[#A1A1AA]">
              <summary className="cursor-pointer font-medium text-[#D4D4D8] flex items-center justify-between">
                <span>Recent captures ({recentCaptures.length})</span>
              </summary>
              <div className="mt-1 space-y-1">
                {recentCaptures.slice(0, 5).map((r, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 truncate">
                    <span className="truncate text-[#F4F4F6]">{r.title}</span>
                    <span className="shrink-0">{r.messageCount} · {r.completeness}</span>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={async () => {
                    await clearRecentCaptures();
                    setRecentCaptures([]);
                  }}
                  className="text-[10px] text-rose-300 hover:underline cursor-pointer"
                >
                  Clear recent captures
                </button>
              </div>
            </details>
          )}

          <div className="pt-1 border-t border-[#1E1E22] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleToggleSelectorHealth}
                aria-expanded={showSelectorHealth}
                className="text-[11px] font-medium text-[#A1A1AA] hover:text-[#F4F4F6] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded px-1 py-0.5"
              >
                {showSelectorHealth ? '▾ Selector health' : '▸ Selector health'}
              </button>
              <div className="flex items-center gap-2">
                {process.env.NODE_ENV !== 'production' && (
                  <button
                    type="button"
                    onClick={handleRecordSample}
                    className="text-[10px] font-medium text-[#A1A1AA] hover:text-[#F4F4F6] underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded px-0.5"
                  >
                    {recordedSample ? 'Sample saved' : 'Record sample'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopyDiagnostics}
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-[#A1A1AA] hover:text-[#F4F4F6] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded px-1 py-0.5"
                >
                  <CopyIcon size={10} />
                  <span>{copiedDiag ? 'Diagnostic info copied' : 'Copy diagnostic info'}</span>
                </button>
              </div>
            </div>

            {showSelectorHealth && (
              <div
                className="p-2 rounded bg-[#111113] border border-[#232326] text-[10px] font-mono text-[#D4D4D8] space-y-1"
                role="region"
                aria-label="Selector health results"
              >
                {checkingHealth ? (
                  <div className="text-[#A1A1AA]">Checking selectors...</div>
                ) : selectorHealth?.lines ? (
                  <pre className="whitespace-pre-wrap leading-relaxed">{selectorHealth.lines.join('\n')}</pre>
                ) : (
                  <div className="text-[#A1A1AA]">No results yet.</div>
                )}
                <button
                  type="button"
                  onClick={runSelectorHealthCheck}
                  disabled={checkingHealth}
                  className="text-[10px] font-sans font-medium text-[#3B82F6] hover:underline cursor-pointer disabled:opacity-50"
                >
                  Re-check
                </button>
              </div>
            )}
          </div>

          {errorInfo && (
            <div
              className="mt-2 text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 p-2.5 rounded-lg leading-snug space-y-1.5"
              role="alert"
            >
              <div className="flex items-start gap-1.5">
                <AlertIcon size={13} className="shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-rose-200">{errorInfo.title}</div>
                  <div>{errorInfo.message}</div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {errorInfo.code === 'ENDPOINT_CHANGED' && (
                  <button
                    type="button"
                    onClick={() => {
                      setErrorInfo(null);
                      setShowImport(true);
                    }}
                    className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-200 hover:text-white underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
                  >
                    <span>Import from export</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopyDiagnostics}
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-rose-200 hover:text-white underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
                >
                  <CopyIcon size={11} />
                  <span>{copiedDiag ? 'Diagnostic info copied' : 'Copy diagnostic info'}</span>
                </button>
              </div>
            </div>
          )}

          {warningMessage && (
            <div
              className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 p-2 rounded-lg leading-snug"
              role="status"
            >
              <AlertIcon size={13} className="shrink-0 mt-0.5" />
              <span>{warningMessage}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const Popup = () => (
  <ErrorBoundary surface="popup">
    <PopupInner />
  </ErrorBoundary>
);
