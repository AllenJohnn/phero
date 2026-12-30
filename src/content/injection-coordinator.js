import { getContentAdapterMeta, loadContentAdapter } from './content-adapters.js';
import { Logger } from '../shared/logger.js';
import { fetchChunkedMarkdownParts, HANDOFF_FETCH_TIMEOUT_MS } from '../core/storage/handoff-transport.js';
import { attachMarkdownFiles, triggerMarkdownDownloads } from '../shared/file-attach.js';
import { formatMissingSelectorBanner } from '../shared/selector-health.js';
import { getSettings } from '../core/storage/settings.js';
import { applyThemeAttribute, ensureInterFontLoaded } from '../ui/styles/theme.js';
import tokensCss from '../ui/styles/tokens.css?inline';

const INJECTION_BANNER_ID = 'phero-injection-banner-host';
const DEFAULT_INJECTION_STEP_TIMEOUT_MS = HANDOFF_FETCH_TIMEOUT_MS;
const attemptedAttachHandoffsByDoc = new WeakMap();
const inFlightInjectionsByDoc = new WeakSet();
const bannerTimersByDoc = new WeakMap();

function scheduleBannerRemoval(doc, delayMs) {
  const prev = bannerTimersByDoc.get(doc);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    bannerTimersByDoc.delete(doc);
    InjectionCoordinator.removeBanner(doc);
  }, delayMs);
  bannerTimersByDoc.set(doc, timer);
}

function getAttemptedAttachSet(doc) {
  if (!doc || typeof doc !== 'object') return new Set();
  let set = attemptedAttachHandoffsByDoc.get(doc);
  if (!set) {
    set = new Set();
    attemptedAttachHandoffsByDoc.set(doc, set);
  }
  return set;
}

function withTimeout(promise, timeoutMs, message, onTimeout) {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        onTimeout?.();
      } catch { /* ignore */ }
      const err = new Error(message);
      err.name = 'TimeoutError';
      reject(err);
    }, timeoutMs);

    Promise.resolve(promise).then(
      val => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      },
      err => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function safeDownloadMarkdown(doc, parts) {
  if (!parts || parts.length === 0) return false;
  try {
    triggerMarkdownDownloads(doc, parts);
    return true;
  } catch (err) {
    Logger.error('Failed to trigger markdown download fallback', err);
    return false;
  }
}

export class InjectionCoordinator {
  static async checkAndPerformInjection(destinationProvider, doc = document, options = {}) {
    if (doc && typeof doc === 'object') {
      if (inFlightInjectionsByDoc.has(doc)) return;
      inFlightInjectionsByDoc.add(doc);
    }
    const localController = new AbortController();
    const externalSignal = options.signal || null;
    const onExternalAbort = () => localController.abort();
    const onPageHide = () => localController.abort();
    const win = doc.defaultView || (typeof window !== 'undefined' ? window : null);

    if (externalSignal) {
      if (externalSignal.aborted) {
        localController.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    win?.addEventListener?.('pagehide', onPageHide, { once: true });

    const fetchTimeoutMs = options.fetchTimeoutMs ?? DEFAULT_INJECTION_STEP_TIMEOUT_MS;
    const attachTimeoutMs = options.attachTimeoutMs ?? DEFAULT_INJECTION_STEP_TIMEOUT_MS;
    let handoff = null;
    let promptToInsert = '';
    let fetchedParts = [];

    try {
      if (localController.signal.aborted) return;
      Logger.info('Checking for pending handoff', {
        destination: destinationProvider
      });
      const response = await chrome.runtime.sendMessage({
        type: 'PHERO_GET_PENDING_HANDOFF',
        destinationProvider
      });
      handoff = response?.handoff || null;
      if (!handoff || localController.signal.aborted) {
        if (!handoff) Logger.info('No pending handoff found for this tab');
        return;
      }
      Logger.info('Found pending handoff, starting injection pipeline', {
        handoffId: handoff.handoffId
      });
      const adapter = await loadContentAdapter(destinationProvider);
      if (!adapter) {
        throw new Error(`No adapter found for destination: ${destinationProvider}`);
      }
      this.showStatusBanner(`Preparing ${adapter.name}…`, 'loading', doc);

      const useFileMode = Boolean(handoff.hasIdbMarkdown && handoff.deliveryMode !== 'text');
      let attachResult = null;
      promptToInsert = handoff.continuationPrompt || handoff.shortPrompt || '';

      if (useFileMode) {
        try {
          await adapter.waitForInputReady(doc, options.inputTimeoutMs ?? 12000);
        } catch { /* ignore */ }

        const fetchController = new AbortController();
        const onLocalAbortForFetch = () => fetchController.abort();
        localController.signal.addEventListener('abort', onLocalAbortForFetch, { once: true });
        try {
          fetchedParts = await withTimeout(
            fetchChunkedMarkdownParts(handoff, undefined, {
              signal: fetchController.signal,
              timeoutMs: fetchTimeoutMs
            }),
            fetchTimeoutMs,
            'Timed out retrieving conversation markdown file.',
            () => fetchController.abort()
          );
        } catch (fetchErr) {
          if (localController.signal.aborted) return;
          Logger.error('Failed to fetch chunked markdown parts', fetchErr);
          const warningText = fetchErr?.name === 'TimeoutError'
            ? `Retrieving the conversation file timed out for ${adapter.name}. Use Download .md or Copy continuation below.`
            : `Couldn't retrieve the conversation file for ${adapter.name} (${fetchErr?.message || 'unknown error'}). Use Download .md or Copy continuation below.`;
          const completeParts = handoff?.partCount && fetchedParts.length === handoff.partCount ? fetchedParts : [];
          safeDownloadMarkdown(doc, completeParts);
          this.showFallbackBanner(
            { ...handoff, destinationProvider: handoff.destinationProvider || destinationProvider, continuationPrompt: promptToInsert },
            doc,
            { warningText, parts: completeParts, variant: 'warning' }
          );
          return;
        } finally {
          localController.signal.removeEventListener('abort', onLocalAbortForFetch);
        }

        if (localController.signal.aborted) return;
        if (fetchedParts.length > 0) {
          const attemptedSet = getAttemptedAttachSet(doc);
          const handoffKey = handoff.handoffId || null;
          if (handoffKey && attemptedSet.has(handoffKey)) {
            Logger.info('Skipped repeat attachMarkdownFiles call for same handoffId on this page', {
              handoffId: handoffKey
            });
            attachResult = {
              attached: true,
              alreadyAttached: true,
              skippedDuplicate: true,
              method: 'skipped',
              filenames: fetchedParts.map(p => p.filename || 'conversation.md')
            };
          } else {
            if (handoffKey) attemptedSet.add(handoffKey);
            const dispatchState = { dispatched: false, method: null };
            try {
              attachResult = await withTimeout(
                attachMarkdownFiles(
                  doc,
                  fetchedParts,
                  adapter.getAttachmentSelectors?.() || {},
                  {
                    ...(options.attachOptions || {}),
                    handoffId: handoffKey,
                    destinationName: adapter.name,
                    onDispatch: (method, fns) => {
                      dispatchState.dispatched = true;
                      dispatchState.method = method;
                      options.attachOptions?.onDispatch?.(method, fns);
                    }
                  }
                ),
                attachTimeoutMs,
                'Timed out attaching conversation markdown file.'
              );
            } catch (attachErr) {
              if (localController.signal.aborted) return;
              if (dispatchState.dispatched) {
                // Files were already dispatched: never download or re-attach on timeout.
                Logger.warn('Attach timed out after files were dispatched; surfacing soft warning', {
                  method: dispatchState.method
                });
                attachResult = {
                  attached: 'unverified',
                  method: dispatchState.method || 'input',
                  filenames: fetchedParts.map(p => p.filename || 'conversation.md'),
                  bannerText: `Files were sent to ${adapter.name} — check they appear, then press send`
                };
              } else {
                Logger.error('Failed to attach markdown files', attachErr);
                const downloaded = safeDownloadMarkdown(doc, fetchedParts);
                const warningText = attachErr?.name === 'TimeoutError'
                  ? `Attaching the file timed out for ${adapter.name}. ${downloaded ? 'The .md file was downloaded — attach it manually' : 'Use Download .md below'} and copy the continuation prompt.`
                  : `Couldn't attach the file in ${adapter.name}. ${downloaded ? 'The .md file was downloaded — attach it manually' : 'Use Download .md below'} and copy the continuation prompt.`;
                this.showFallbackBanner(
                  { ...handoff, destinationProvider: handoff.destinationProvider || destinationProvider, continuationPrompt: promptToInsert },
                  doc,
                  { warningText, parts: fetchedParts, variant: 'warning' }
                );
                return;
              }
            }
          }
          promptToInsert = handoff.shortPrompt || handoff.continuationPrompt;
        }
      }

      if (localController.signal.aborted) return;
      let result = await adapter.injectPrompt(doc, promptToInsert);
      let retries = 0;
      while ((!result.success || !result.verified) && retries < 2 && !localController.signal.aborted) {
        retries++;
        Logger.info(`Injection failed, retrying (${retries}/2)...`);
        await new Promise(resolve => {
          const t = setTimeout(resolve, 500 * retries);
          localController.signal.addEventListener('abort', () => {
            clearTimeout(t);
            resolve();
          }, { once: true });
        });
        if (localController.signal.aborted) return;
        try {
          await adapter.waitForInputReady(doc, 2000);
          result = await adapter.injectPrompt(doc, promptToInsert);
        } catch (e) {
          Logger.warn(`Retry ${retries} failed while waiting for editor`, {
            error: e instanceof Error ? e.message : String(e)
          });
        }
      }

      if (localController.signal.aborted) return;

      if (useFileMode && attachResult && attachResult.attached === 'unverified') {
        const softBannerText = attachResult.bannerText
          || `Files were sent to ${adapter.name} — check they appear, then press send`;
        this.showStatusBanner(softBannerText, 'warning', doc, { persistent: true });
        await chrome.runtime.sendMessage({
          type: 'PHERO_CLEAR_HANDOFF',
          handoffId: handoff.handoffId,
          destinationProvider: handoff.destinationProvider
        });
        return;
      }

      if (useFileMode && attachResult && !attachResult.attached) {
        const missing = attachResult.missingSelectors || [];
        const fallbackBannerText = missing.length > 0
          ? formatMissingSelectorBanner(adapter.name, missing)
          : (attachResult.bannerText || `Couldn't find the attach button on ${adapter.name}. Downloaded the file instead.`);
        this.showStatusBanner(
          fallbackBannerText,
          'warning',
          doc,
          { persistent: true }
        );
        await chrome.runtime.sendMessage({
          type: 'PHERO_CLEAR_HANDOFF',
          handoffId: handoff.handoffId,
          destinationProvider: handoff.destinationProvider
        });
        return;
      }

      if (result.success && result.verified) {
        Logger.info('Injection successfully completed and verified');
        const isPartialHandoff = (handoff.completeness && handoff.completeness !== 'COMPLETE')
          || handoff.isCompletenessVerified === false;
        const partialCount = handoff.totalMessagesExtracted || 0;
        const partLabel = fetchedParts.length > 1 ? ` (${fetchedParts.length} parts)` : '';
        const successText = isPartialHandoff
          ? `Partial history: ${partialCount} messages (oldest part missing)${partLabel} · Review & Send`
          : attachResult?.attached
            ? `Conversation file attached${partLabel} · Review the attached file, then press Send`
            : 'Conversation ready · Review & Send';
        this.showStatusBanner(successText, isPartialHandoff ? 'warning' : 'success', doc, { persistent: isPartialHandoff });
        await chrome.runtime.sendMessage({
          type: 'PHERO_CLEAR_HANDOFF',
          handoffId: handoff.handoffId,
          destinationProvider: handoff.destinationProvider
        });
        if (!isPartialHandoff) {
          scheduleBannerRemoval(doc, 4000);
        }
      } else {
        Logger.warn('Injection failed verification, presenting fallback copy', {
          error: result.error ?? 'Unknown error'
        });
        this.showFallbackBanner(
          { ...handoff, continuationPrompt: promptToInsert },
          doc,
          { parts: fetchedParts, variant: 'warning' }
        );
      }
    } catch (err) {
      if (err?.name === 'AbortError' && localController.signal.aborted) {
        return;
      }
      Logger.error('Error during injection coordination', err);
      const downloaded = safeDownloadMarkdown(doc, fetchedParts);
      const fallbackHandoff = handoff
        ? { ...handoff, destinationProvider: handoff.destinationProvider || destinationProvider, continuationPrompt: promptToInsert || handoff.continuationPrompt || handoff.shortPrompt || '' }
        : { destinationProvider, continuationPrompt: promptToInsert || '' };
      const destAdapter = getContentAdapterMeta(destinationProvider);
      const destName = destAdapter ? destAdapter.name : destinationProvider;
      const errDetail = err instanceof Error ? err.message : String(err || 'Unknown error');
      const warningText = downloaded
        ? `PHERO hit an error while preparing ${destName} (${errDetail}). Your .md file was downloaded — attach it manually or copy the continuation below.`
        : `PHERO hit an error while preparing ${destName} (${errDetail}). Use Download .md or Copy continuation below.`;
      this.showFallbackBanner(fallbackHandoff, doc, {
        warningText,
        parts: fetchedParts,
        variant: 'warning'
      });
    } finally {
      if (doc && typeof doc === 'object') inFlightInjectionsByDoc.delete(doc);
      win?.removeEventListener?.('pagehide', onPageHide);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }
  static showStatusBanner(text, type, doc = document, { persistent = false } = {}) {
    this.removeBanner(doc);
    ensureInterFontLoaded(doc);
    const host = doc.createElement('div');
    host.id = INJECTION_BANNER_ID;
    applyThemeAttribute(host, 'system');
    getSettings().then(s => applyThemeAttribute(host, s?.theme || 'system')).catch(() => {});
    doc.body.appendChild(host);
    const shadow = host.attachShadow({
      mode: 'open'
    });
    const bg = type === 'success' ? 'var(--phero-success-bg)' : type === 'warning' ? 'var(--phero-warn-bg)' : 'var(--phero-surface)';
    const border = type === 'success' ? 'var(--phero-success-border)' : type === 'warning' ? 'var(--phero-warn-border)' : 'var(--phero-border)';
    const color = type === 'success' ? 'var(--phero-success-text)' : type === 'warning' ? 'var(--phero-warn-text)' : 'var(--phero-text-primary)';
    shadow.innerHTML = `
      <style>
        ${tokensCss}
        :host{all:initial;position:fixed;top:1rem;right:1.5rem;z-index:2147483647;font-family:var(--phero-font-sans)}
        .banner{display:flex;align-items:center;gap:.5rem;max-width:calc(100vw - 2rem);box-sizing:border-box;padding:.5rem .85rem;background:${bg};border:1px solid ${border};color:${color};border-radius:var(--phero-r-pill);font-size:var(--phero-text-sm);font-weight:var(--phero-weight-medium);box-shadow:var(--phero-shadow-sm);transition:opacity var(--phero-duration-base) var(--phero-ease)}
        .dismiss{background:transparent;border:none;color:inherit;cursor:pointer;font-size:12px;padding:0 .25rem}
        .dismiss:focus-visible{outline:2px solid var(--phero-focus-ring);outline-offset:2px}
      </style>
      <div class="banner" role="status" aria-live="polite">
        <span class="icon"></span>
        <span class="text"></span>
        ${persistent ? '<button class="dismiss" aria-label="Dismiss notification">✕</button>' : ''}
      </div>
    `;
    shadow.querySelector('.icon').textContent = type === 'success' ? '✓' : type === 'warning' ? '!' : '✦';
    shadow.querySelector('.text').textContent = text;
    if (persistent) {
      shadow.querySelector('.dismiss')?.addEventListener('click', () => this.removeBanner(doc));
    }
  }
  static showFallbackBanner(handoff, doc = document, options = {}) {
    this.removeBanner(doc);
    const {
      warningText,
      parts = [],
      variant = 'warning'
    } = options;
    const host = doc.createElement('div');
    host.id = INJECTION_BANNER_ID;
    ensureInterFontLoaded(doc);
    applyThemeAttribute(host, 'system');
    getSettings().then(s => applyThemeAttribute(host, s?.theme || 'system')).catch(() => {});
    doc.body.appendChild(host);
    const shadow = host.attachShadow({
      mode: 'open'
    });
    const destAdapter = getContentAdapterMeta(handoff.destinationProvider);
    const destName = destAdapter ? destAdapter.name : handoff.destinationProvider;
    const isWarning = variant === 'warning';
    const bg = isWarning ? 'var(--phero-warn-bg)' : 'var(--phero-danger-bg)';
    const border = isWarning ? 'var(--phero-warn-border)' : 'var(--phero-danger-border)';
    const titleColor = isWarning ? 'var(--phero-warn-text)' : 'var(--phero-danger-text)';
    const descColor = isWarning ? 'var(--phero-warn-text)' : 'var(--phero-text-secondary)';
    const canDownload = parts.length > 0 || Boolean(handoff?.handoffId && handoff?.hasIdbMarkdown);
    const canCopy = Boolean(handoff?.continuationPrompt);
    shadow.innerHTML = `
      <style>
        ${tokensCss}
        :host{all:initial;position:fixed;top:1rem;right:1.5rem;z-index:2147483647;font-family:var(--phero-font-sans)}
        .modal{width:min(340px,calc(100vw - 2rem));box-sizing:border-box;padding:.85rem;background:${bg};border:1px solid ${border};color:var(--phero-text-primary);border-radius:var(--phero-r-lg);font-size:var(--phero-text-sm);box-shadow:var(--phero-shadow-lg)}
        .title{font-weight:var(--phero-weight-semibold);color:${titleColor};margin-bottom:.25rem}
        .desc{color:${descColor};font-size:var(--phero-text-xs);line-height:1.4;margin-bottom:.75rem}
        .actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:.4rem}
        button{padding:.35rem .65rem;border-radius:var(--phero-r-sm);font-size:var(--phero-text-xs);font-weight:var(--phero-weight-medium);cursor:pointer;border:1px solid transparent}
        button:focus-visible{outline:2px solid var(--phero-focus-ring);outline-offset:2px}
        button:disabled{opacity:.6;cursor:not-allowed}
        .btn-dismiss{background:transparent;color:var(--phero-text-primary)}
        .btn-download,.btn-copy{background:var(--phero-surface);color:var(--phero-text-primary);border-color:var(--phero-border-hover)}
        .btn-retry{background:var(--phero-warn-border);color:var(--phero-bg);font-weight:var(--phero-weight-semibold)}
      </style>
      <div class="modal" role="alert" aria-live="assertive" data-banner-type="warning">
        <div class="title">Automatic Placement Incomplete</div>
        <div class="desc"></div>
        <div class="actions">
          <button class="btn-dismiss" id="btn-dismiss">Dismiss</button>
          <button class="btn-retry" id="btn-retry">Retry</button>
          ${canDownload ? '<button class="btn-download" id="btn-download">Download .md</button>' : ''}
          ${canCopy ? '<button class="btn-copy" id="btn-copy">Copy continuation</button>' : ''}
        </div>
      </div>
    `;
    shadow.querySelector('.desc').textContent = warningText || `PHERO prepared the context but couldn't place it into ${destName}'s editor. You can download the .md file or copy the continuation prompt below.`;
    shadow.getElementById('btn-dismiss')?.addEventListener('click', () => {
      this.removeBanner(doc);
    });
    shadow.getElementById('btn-retry')?.addEventListener('click', () => {
      this.checkAndPerformInjection(handoff.destinationProvider, doc);
    });
    shadow.getElementById('btn-download')?.addEventListener('click', async () => {
      const btn = shadow.getElementById('btn-download');
      if (parts.length > 0) {
        const ok = safeDownloadMarkdown(doc, parts);
        if (btn) btn.textContent = ok ? 'Downloaded!' : 'Download failed';
        return;
      }
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Downloading…';
      }
      try {
        const fetched = await withTimeout(
          fetchChunkedMarkdownParts(handoff, undefined, { timeoutMs: DEFAULT_INJECTION_STEP_TIMEOUT_MS }),
          DEFAULT_INJECTION_STEP_TIMEOUT_MS,
          'Timed out downloading conversation markdown.'
        );
        const ok = safeDownloadMarkdown(doc, fetched);
        if (btn) btn.textContent = ok ? 'Downloaded!' : 'Unavailable';
      } catch (err) {
        Logger.error('Fallback markdown download failed', err);
        if (btn) btn.textContent = 'Unavailable';
      } finally {
        if (btn) btn.disabled = false;
      }
    });
    shadow.getElementById('btn-copy')?.addEventListener('click', async () => {
      const btn = shadow.getElementById('btn-copy');
      try {
        await navigator.clipboard.writeText(handoff.continuationPrompt);
        if (btn) btn.textContent = 'Copied!';
        scheduleBannerRemoval(doc, 1500);
      } catch (err) {
        Logger.error('Failed to copy prompt', err);
        if (btn) btn.textContent = 'Copy failed';
      }
    });
  }
  static removeBanner(doc = document) {
    const timer = bannerTimersByDoc.get(doc);
    if (timer) {
      clearTimeout(timer);
      bannerTimersByDoc.delete(doc);
    }
    const existing = doc.getElementById(INJECTION_BANNER_ID);
    if (existing) {
      existing.remove();
    }
  }
}