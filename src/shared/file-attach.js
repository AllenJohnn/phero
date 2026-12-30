import { Logger } from './logger.js';

export const DEFAULT_CHIP_VERIFY_TIMEOUT_MS = 12000;
const CHIP_POLL_INTERVAL_MS = 100;
const PART_SUFFIX_RE = /part-\d+-of-\d+/i;

const attachedStateByDoc = new WeakMap();

function getSessionState(doc) {
  if (!doc || typeof doc !== 'object') {
    return { filenames: new Set(), handoffId: null, hadConfirmedChips: false };
  }
  let state = attachedStateByDoc.get(doc);
  if (!state) {
    state = { filenames: new Set(), handoffId: null, hadConfirmedChips: false };
    attachedStateByDoc.set(doc, state);
  }
  return state;
}

export function resetAttachedFilesSession(doc) {
  if (doc && typeof doc === 'object') {
    attachedStateByDoc.delete(doc);
  }
}

function findFirstMatch(doc, selectors = []) {
  for (const sel of selectors) {
    try {
      const el = doc.querySelector(sel);
      if (el) return el;
    } catch { /* ignore */ }
  }
  return null;
}

function getAllMatchingChips(doc, chipSelectors = []) {
  if (!chipSelectors.length) return [];
  try {
    const raw = Array.from(doc.querySelectorAll(chipSelectors.join(', ')));
    // Dedupe nested matches by keeping innermost elements so list containers
    // (e.g. [data-testid="file-attachment-list"]) don't shadow child chips,
    // and outer+inner wrapper pairs for one chip still count as 1.
    return raw.filter(el => !raw.some(other => other !== el && el.contains?.(other)));
  } catch {
    return [];
  }
}

function buildMarkdownFiles(doc, parts = []) {
  const FileCtor = doc.defaultView?.File || globalThis.File;
  return parts.map(part => {
    const filename = part.filename || 'conversation.md';
    const content = String(part.content || '');
    if (typeof FileCtor === 'function') {
      return new FileCtor([content], filename, { type: 'text/markdown' });
    }
    return { name: filename, type: 'text/markdown', size: content.length, content };
  });
}

function buildDataTransfer(doc, files = []) {
  const DataTransferCtor = doc.defaultView?.DataTransfer || globalThis.DataTransfer;
  if (typeof DataTransferCtor === 'function') {
    const dt = new DataTransferCtor();
    for (const file of files) dt.items.add(file);
    return dt;
  }
  const fileList = Object.assign([...files], { item: idx => files[idx] ?? null });
  return { files: fileList, items: { add: f => fileList.push(f) } };
}

function chipMatchesFilename(combinedLower, filename) {
  const lower = String(filename || '').toLowerCase();
  if (!lower) return false;
  if (combinedLower.includes(lower)) return true;
  if (lower.length >= 4 && combinedLower.includes(lower.slice(0, Math.min(12, lower.length)))) return true;
  const partMatch = lower.match(PART_SUFFIX_RE);
  return Boolean(partMatch && combinedLower.includes(partMatch[0].toLowerCase()));
}

function hasNewAttachmentChips(doc, chipSelectors = [], filenames = [], baselineSet = new Set()) {
  const chips = getAllMatchingChips(doc, chipSelectors);
  const newChips = chips.filter(el => !baselineSet.has(el));
  if (newChips.length === 0) return false;
  if (newChips.length >= Math.max(1, filenames.length)) return true;
  const combinedLower = newChips
    .map(c => `${c.textContent || ''} ${c.getAttribute('aria-label') || ''} ${c.getAttribute('title') || ''} ${c.getAttribute('data-filename') || ''}`)
    .join(' ')
    .toLowerCase();
  return filenames.every(fn => chipMatchesFilename(combinedLower, fn));
}

function waitForAttachmentChips(doc, chipSelectors = [], filenames = [], baselineSet = new Set(), timeoutMs = DEFAULT_CHIP_VERIFY_TIMEOUT_MS) {
  return new Promise(resolve => {
    const check = () => hasNewAttachmentChips(doc, chipSelectors, filenames, baselineSet);
    if (check()) {
      resolve(true);
      return;
    }
    if (timeoutMs <= 0) {
      resolve(false);
      return;
    }

    let settled = false;
    let timer = null;
    let pollTimer = null;
    let observer = null;

    const finish = ok => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (pollTimer) clearInterval(pollTimer);
      if (observer) observer.disconnect();
      resolve(ok);
    };

    const MutationObs = doc.defaultView?.MutationObserver || globalThis.MutationObserver;
    if (MutationObs && doc.body) {
      observer = new MutationObs(() => {
        if (check()) finish(true);
      });
      observer.observe(doc.body, { childList: true, subtree: true, attributes: true });
    }

    if (timeoutMs >= CHIP_POLL_INTERVAL_MS) {
      pollTimer = setInterval(() => {
        if (check()) finish(true);
      }, CHIP_POLL_INTERVAL_MS);
    }

    timer = setTimeout(() => finish(check()), timeoutMs);
  });
}

function waitForFileInput(doc, fileInputSelectors = [], timeoutMs = 600) {
  return new Promise(resolve => {
    const existing = findFirstMatch(doc, fileInputSelectors);
    if (existing) {
      resolve(existing);
      return;
    }
    if (timeoutMs <= 0) {
      resolve(null);
      return;
    }
    let settled = false;
    let timer = null;
    let observer = null;
    const finish = el => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (observer) observer.disconnect();
      resolve(el);
    };
    const MutationObs = doc.defaultView?.MutationObserver || globalThis.MutationObserver;
    if (MutationObs && doc.body) {
      observer = new MutationObs(() => {
        const found = findFirstMatch(doc, fileInputSelectors);
        if (found) finish(found);
      });
      observer.observe(doc.body, { childList: true, subtree: true });
    }
    timer = setTimeout(() => finish(findFirstMatch(doc, fileInputSelectors)), timeoutMs);
  });
}

function dispatchClipboardPaste(doc, target, dt) {
  const Win = doc.defaultView || globalThis;
  let event;
  if (typeof Win.ClipboardEvent === 'function') {
    try {
      event = new Win.ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
    } catch {
      event = new Win.Event('paste', { bubbles: true, cancelable: true });
    }
  } else {
    event = new Win.Event('paste', { bubbles: true, cancelable: true });
  }
  if (!event.clipboardData || event.clipboardData.files?.length !== dt.files.length) {
    try {
      Object.defineProperty(event, 'clipboardData', { value: dt, configurable: true });
    } catch { /* ignore */ }
  }
  target.dispatchEvent(event);
}

function dispatchDragDrop(doc, target, dt) {
  const Win = doc.defaultView || globalThis;
  for (const type of ['dragenter', 'dragover', 'drop']) {
    let event;
    if (typeof Win.DragEvent === 'function') {
      try {
        event = new Win.DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt });
      } catch {
        event = new Win.Event(type, { bubbles: true, cancelable: true });
      }
    } else {
      event = new Win.Event(type, { bubbles: true, cancelable: true });
    }
    if (!event.dataTransfer || event.dataTransfer.files?.length !== dt.files.length) {
      try {
        Object.defineProperty(event, 'dataTransfer', { value: dt, configurable: true });
      } catch { /* ignore */ }
    }
    target.dispatchEvent(event);
  }
}

export function triggerMarkdownDownloads(doc, parts = []) {
  const Win = doc.defaultView || globalThis;
  const BlobCtor = Win.Blob || globalThis.Blob;
  const UrlApi = Win.URL || globalThis.URL;
  for (const part of parts) {
    const filename = part.filename || 'conversation.md';
    const blob = new BlobCtor([String(part.content || '')], { type: 'text/markdown;charset=utf-8' });
    const url = UrlApi.createObjectURL(blob);
    const anchor = doc.createElement('a');
    anchor.setAttribute('href', url);
    anchor.setAttribute('download', filename);
    doc.body?.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => UrlApi.revokeObjectURL?.(url), 1000);
  }
}

/**
 * Attempts to attach .md file(s) in destination UI in priority order:
 * 1. File input[type=file] (optionally clicking attach button first)
 * 2. Paste event with clipboardData on composer
 * 3. Drag-and-drop events on dropzone
 * 4. Download fallback ONLY if no method could dispatch
 *
 * Once ANY method dispatches without throwing, never re-dispatches the same
 * files via another method in the same call; waits for chips and returns
 * { attached: 'unverified', method, filenames } if still unconfirmed.
 */
export async function attachMarkdownFiles(doc, parts = [], selectorConfig = {}, options = {}) {
  const {
    fileInputSelectors = ['input[type="file"]'],
    attachButtonSelectors = [],
    chipSelectors = ['[data-testid*="attachment" i]', '.file-attachment-chip'],
    composerSelectors = ['div[contenteditable="true"]', 'textarea'],
    dropzoneSelectors = ['div[contenteditable="true"]', 'form']
  } = selectorConfig;

  const {
    verifyTimeoutMs = DEFAULT_CHIP_VERIFY_TIMEOUT_MS,
    attachButtonWaitMs = 500,
    handoffId = null,
    onDispatch = null,
    destinationName = 'the destination'
  } = options;

  const session = getSessionState(doc);
  const existingChips = getAllMatchingChips(doc, chipSelectors);
  const isNewHandoff = Boolean(handoffId && session.handoffId !== null && session.handoffId !== handoffId);
  if (isNewHandoff || (session.hadConfirmedChips && existingChips.length === 0)) {
    session.filenames.clear();
    session.hadConfirmedChips = false;
  }
  if (handoffId) {
    session.handoffId = handoffId;
  }

  const requestedFilenames = parts.map(p => p.filename || 'conversation.md');
  const pendingParts = parts.filter((_, idx) => !session.filenames.has(requestedFilenames[idx]));
  if (pendingParts.length === 0) {
    Logger.info('Skipped duplicate attachment; file(s) already dispatched in this page session', {
      count: requestedFilenames.length
    });
    return {
      attached: true,
      alreadyAttached: true,
      skippedDuplicate: true,
      method: 'skipped',
      filenames: requestedFilenames
    };
  }

  const filenames = pendingParts.map(p => p.filename || 'conversation.md');
  const files = buildMarkdownFiles(doc, pendingParts);
  const baselineSet = new Set(existingChips);
  const Win = doc.defaultView || globalThis;
  let dispatched = false;

  const markDispatched = method => {
    dispatched = true;
    for (const fn of filenames) session.filenames.add(fn);
    try {
      onDispatch?.(method, filenames);
    } catch { /* ignore */ }
  };

  const verifyAfterDispatch = async method => {
    let ok = await waitForAttachmentChips(doc, chipSelectors, filenames, baselineSet, verifyTimeoutMs);
    if (!ok) {
      await Promise.resolve();
      ok = hasNewAttachmentChips(doc, chipSelectors, filenames, baselineSet);
    }
    if (ok) {
      session.hadConfirmedChips = true;
      Logger.info(`Attached markdown file(s) via ${method}`, { count: files.length });
      return { attached: true, method, filenames };
    }
    Logger.warn(`Files dispatched via ${method} but chip confirmation timed out; not re-dispatching`, {
      count: files.length
    });
    return {
      attached: 'unverified',
      method,
      filenames,
      bannerText: `Files were sent to ${destinationName} — check they appear, then press send`
    };
  };

  // 1. Try input[type=file]
  let fileInput = findFirstMatch(doc, fileInputSelectors);
  if (!fileInput && attachButtonSelectors.length > 0) {
    const attachBtn = findFirstMatch(doc, attachButtonSelectors);
    if (attachBtn && typeof attachBtn.click === 'function') {
      try {
        attachBtn.click();
      } catch { /* ignore */ }
      fileInput = await waitForFileInput(doc, fileInputSelectors, attachButtonWaitMs);
    }
  }
  if (fileInput) {
    try {
      const dt = buildDataTransfer(doc, files);
      try {
        fileInput.files = dt.files;
      } catch {
        Object.defineProperty(fileInput, 'files', { value: dt.files, configurable: true });
      }
      fileInput.dispatchEvent(new Win.Event('input', { bubbles: true }));
      fileInput.dispatchEvent(new Win.Event('change', { bubbles: true }));
      markDispatched('input');
    } catch (err) {
      Logger.warn('File input dispatch threw; trying next attach method', {
        error: err instanceof Error ? err.message : String(err)
      });
    }
    if (dispatched) return verifyAfterDispatch('input');
  }

  // 2. Try paste event on composer (only if step 1 did not dispatch)
  const composer = findFirstMatch(doc, composerSelectors);
  if (composer) {
    try {
      composer.focus?.();
      const dt = buildDataTransfer(doc, files);
      dispatchClipboardPaste(doc, composer, dt);
      markDispatched('paste');
    } catch (err) {
      Logger.warn('Paste dispatch threw; trying drag-and-drop', {
        error: err instanceof Error ? err.message : String(err)
      });
    }
    if (dispatched) return verifyAfterDispatch('paste');
  }

  // 3. Try dragenter / dragover / drop on dropzone (only if steps 1 & 2 did not dispatch)
  const dropzone = findFirstMatch(doc, dropzoneSelectors) || composer;
  if (dropzone) {
    try {
      const dt = buildDataTransfer(doc, files);
      dispatchDragDrop(doc, dropzone, dt);
      markDispatched('drop');
    } catch (err) {
      Logger.warn('Drag-and-drop dispatch threw; falling back to download', {
        error: err instanceof Error ? err.message : String(err)
      });
    }
    if (dispatched) return verifyAfterDispatch('drop');
  }

  // 4. Download fallback ONLY when no method dispatched
  Logger.warn('No programmatic attachment method could dispatch; falling back to file download');
  triggerMarkdownDownloads(doc, pendingParts);
  return {
    attached: false,
    method: 'download',
    filenames,
    bannerText: 'Attach the downloaded file, then press send'
  };
}
