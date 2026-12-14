import { AdapterRegistry } from '../adapters/registry.js';
import { Logger } from '../shared/logger.js';
import { fetchChunkedMarkdownParts } from '../core/storage/handoff-transport.js';
import { attachMarkdownFiles } from '../shared/file-attach.js';

const INJECTION_BANNER_ID = 'phero-injection-banner-host';
export class InjectionCoordinator {
  static async checkAndPerformInjection(destinationProvider, doc = document, options = {}) {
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

    try {
      if (localController.signal.aborted) return;
      Logger.info('Checking for pending handoff', {
        destination: destinationProvider
      });
      const response = await chrome.runtime.sendMessage({
        type: 'PHERO_GET_PENDING_HANDOFF',
        destinationProvider
      });
      const handoff = response?.handoff || null;
      if (!handoff || localController.signal.aborted) {
        if (!handoff) Logger.info('No pending handoff found for this tab');
        return;
      }
      Logger.info('Found pending handoff, starting injection pipeline', {
        handoffId: handoff.handoffId
      });
      const registry = AdapterRegistry.getInstance();
      const adapter = registry.getAdapter(destinationProvider);
      if (!adapter) {
        throw new Error(`No adapter found for destination: ${destinationProvider}`);
      }
      this.showStatusBanner(`Preparing ${adapter.name}…`, 'loading', doc);

      const useFileMode = Boolean(handoff.hasIdbMarkdown && handoff.deliveryMode !== 'text');
      let attachResult = null;
      let promptToInsert = handoff.continuationPrompt;

      if (useFileMode) {
        try {
          await adapter.waitForInputReady(doc, options.inputTimeoutMs ?? 12000);
        } catch {}
        const parts = await fetchChunkedMarkdownParts(handoff, undefined, { signal: localController.signal });
        if (localController.signal.aborted) return;
        if (parts.length > 0) {
          attachResult = await attachMarkdownFiles(
            doc,
            parts,
            adapter.getAttachmentSelectors?.() || {},
            options.attachOptions
          );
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

      if (useFileMode && attachResult && !attachResult.attached) {
        this.showStatusBanner(
          attachResult.bannerText || 'Attach the downloaded file, then press send',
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
        const successText = attachResult?.attached
          ? 'Conversation file attached · Review & Send'
          : 'Conversation ready · Review & Send';
        this.showStatusBanner(successText, 'success', doc);
        await chrome.runtime.sendMessage({
          type: 'PHERO_CLEAR_HANDOFF',
          handoffId: handoff.handoffId,
          destinationProvider: handoff.destinationProvider
        });
        setTimeout(() => {
          this.removeBanner(doc);
        }, 3500);
      } else {
        Logger.warn('Injection failed verification, presenting fallback copy', {
          error: result.error ?? 'Unknown error'
        });
        this.showFallbackBanner({ ...handoff, continuationPrompt: promptToInsert }, doc);
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
      Logger.error('Error during injection coordination', err);
    } finally {
      win?.removeEventListener?.('pagehide', onPageHide);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }
  static showStatusBanner(text, type, doc = document, { persistent = false } = {}) {
    this.removeBanner(doc);
    const host = doc.createElement('div');
    host.id = INJECTION_BANNER_ID;
    doc.body.appendChild(host);
    const shadow = host.attachShadow({
      mode: 'open'
    });
    const bg = type === 'success' ? '#064E3B' : type === 'warning' ? '#451A03' : '#18181B';
    const border = type === 'success' ? '#059669' : type === 'warning' ? '#D97706' : '#3F3F46';
    const color = type === 'success' ? '#A7F3D0' : type === 'warning' ? '#FDE68A' : '#E4E4F7';
    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          position: fixed;
          top: 1rem;
          right: 1.5rem;
          z-index: 2147483647;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }
        .banner {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          padding: 0.5rem 0.85rem;
          background: ${bg};
          border: 1px solid ${border};
          color: ${color};
          border-radius: 9999px;
          font-size: 12px;
          font-weight: 500;
          box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.3);
          transition: all 0.2s ease;
        }
        .dismiss {
          background: transparent;
          border: none;
          color: inherit;
          cursor: pointer;
          font-size: 12px;
          padding: 0 0.25rem;
        }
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
  static showFallbackBanner(handoff, doc = document) {
    this.removeBanner(doc);
    const host = doc.createElement('div');
    host.id = INJECTION_BANNER_ID;
    doc.body.appendChild(host);
    const shadow = host.attachShadow({
      mode: 'open'
    });
    const destAdapter = AdapterRegistry.getInstance().getAdapter(handoff.destinationProvider);
    const destName = destAdapter ? destAdapter.name : handoff.destinationProvider;
    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          position: fixed;
          top: 1rem;
          right: 1.5rem;
          z-index: 2147483647;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }
        .modal {
          width: 320px;
          padding: 0.85rem;
          background: #09090B;
          border: 1px solid #7F1D1D;
          color: #F4F4F5;
          border-radius: 0.75rem;
          font-size: 12px;
          box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.5);
        }
        .title {
          font-weight: 600;
          color: #FDA4AF;
          margin-bottom: 0.25rem;
        }
        .desc {
          color: #A1A1AA;
          font-size: 11px;
          line-height: 1.4;
          margin-bottom: 0.75rem;
        }
        .actions {
          display: flex;
          justify-content: flex-end;
          gap: 0.5rem;
        }
        button {
          padding: 0.35rem 0.65rem;
          border-radius: 0.375rem;
          font-size: 11px;
          font-weight: 500;
          cursor: pointer;
          border: 1px solid transparent;
        }
        .btn-dismiss {
          background: transparent;
          color: #71717A;
        }
        .btn-copy {
          background: #27272A;
          color: #F4F4F5;
          border-color: #3F3F46;
        }
        .btn-retry {
          background: #2563EB;
          color: white;
        }
      </style>
      <div class="modal">
        <div class="title">Automatic Placement Incomplete</div>
        <div class="desc"></div>
        <div class="actions">
          <button class="btn-dismiss" id="btn-dismiss">Dismiss</button>
          <button class="btn-retry" id="btn-retry">Retry</button>
          <button class="btn-copy" id="btn-copy">Copy continuation</button>
        </div>
      </div>
    `;
    shadow.querySelector('.desc').textContent = `PHERO prepared the context but couldn't place it into ${destName}'s editor. You can copy the continuation prompt below.`;
    shadow.getElementById('btn-dismiss')?.addEventListener('click', () => {
      this.removeBanner(doc);
    });
    shadow.getElementById('btn-retry')?.addEventListener('click', () => {
      this.checkAndPerformInjection(handoff.destinationProvider, doc);
    });
    shadow.getElementById('btn-copy')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(handoff.continuationPrompt);
        const btn = shadow.getElementById('btn-copy');
        if (btn) btn.textContent = 'Copied!';
        setTimeout(() => this.removeBanner(doc), 1500);
      } catch (err) {
        Logger.error('Failed to copy prompt', err);
      }
    });
  }
  static removeBanner(doc = document) {
    const existing = doc.getElementById(INJECTION_BANNER_ID);
    if (existing) {
      existing.remove();
    }
  }
}