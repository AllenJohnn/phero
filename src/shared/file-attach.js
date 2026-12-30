import { Logger } from './logger.js';

export const DEFAULT_CHIP_VERIFY_TIMEOUT_MS = 6000;
const FALLBACK_CHIP_VERIFY_TIMEOUT_MS = 1500;
const CHIP_POLL_INTERVAL_MS = 100;

const attachedFilenamesByDoc = new WeakMap();

function getSessionAttachedSet(doc) {
  if (!doc || typeof doc !== 'object') return new Set();
  let set = attachedFilenamesByDoc.get(doc);
  if (!set) {
    set = new Set();
    attachedFilenamesByDoc.set(doc, set);
  }
  return set;
}

export function resetAttachedFilesSession(doc) {
  if (doc && typeof doc === 'object') {
    attachedFilenamesByDoc.delete(doc);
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
    return Array.from(doc.querySelectorAll(chipSelectors.join(', ')));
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
    for (const file of files) {
      dt.items.add(file);
    }
    return dt;
  }
  const fileList = Object.assign([...files], {
    item: idx => files[idx] ?? null
  });
  return {
    files: fileList,
    items: {
      add: f => fileList.push(f)
    }
  };
}

function hasNewAttachmentChips(doc, chipSelectors = [], filenames = [], baselineCount = 0) {
  const chips = getAllMatchingChips(doc, chipSelectors);
  if (chips.length === 0 || chips.length <= baselineCount) return false;
  if (filenames.length > 1) {
    if (chips.length >= baselineCount + filenames.length) return true;
    const combined = chips
      .map(c => `${c.textContent || ''} ${c.getAttribute('aria-label') || ''} ${c.getAttribute('data-filename') || ''}`)
      .join(' ');
    return filenames.every(fn => combined.includes(fn));
  }
  return true;
}

function waitForAttachmentChips(doc, chipSelectors = [], filenames = [], baselineCount = 0, timeoutMs = DEFAULT_CHIP_VERIFY_TIMEOUT_MS) {
  return new Promise(resolve => {
    const check = () => hasNewAttachmentChips(doc, chipSelectors, filenames, baselineCount);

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

    // Short-interval poll catches chips rendered outside observed subtrees/mutations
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
 * 4. Download fallback with user banner instructions
 * Never auto-sends.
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
    fallbackVerifyTimeoutMs = Math.min(verifyTimeoutMs, FALLBACK_CHIP_VERIFY_TIMEOUT_MS),
    attachButtonWaitMs = 500
  } = options;

  let primaryAttempted = false;
  const nextVerifyTimeout = () => {
    if (!primaryAttempted) {
      primaryAttempted = true;
      return verifyTimeoutMs;
    }
    return fallbackVerifyTimeoutMs;
  };

  const sessionSet = getSessionAttachedSet(doc);
  const requestedFilenames = parts.map(p => p.filename || 'conversation.md');
  const pendingParts = parts.filter((part, idx) => !sessionSet.has(requestedFilenames[idx]));
  if (pendingParts.length === 0) {
    Logger.info('Skipped duplicate attachment; file(s) already attached in this page session', {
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
  const baselineCount = getAllMatchingChips(doc, chipSelectors).length;
  const Win = doc.defaultView || globalThis;
  const markAttached = () => {
    for (const fn of filenames) sessionSet.add(fn);
  };

  // 1. Try input[type=file]
  let fileInput = findFirstMatch(doc, fileInputSelectors);
  if (!fileInput && attachButtonSelectors.length > 0) {
    const attachBtn = findFirstMatch(doc, attachButtonSelectors);
    if (attachBtn && typeof attachBtn.click === 'function') {
      attachBtn.click();
      fileInput = await waitForFileInput(doc, fileInputSelectors, attachButtonWaitMs);
    }
  }
  if (fileInput) {
    const dt = buildDataTransfer(doc, files);
    try {
      fileInput.files = dt.files;
    } catch {
      Object.defineProperty(fileInput, 'files', { value: dt.files, configurable: true });
    }
    fileInput.dispatchEvent(new Win.Event('input', { bubbles: true }));
    fileInput.dispatchEvent(new Win.Event('change', { bubbles: true }));
    let ok = await waitForAttachmentChips(doc, chipSelectors, filenames, baselineCount, nextVerifyTimeout());
    if (!ok) {
      // Do not immediately fall through after dispatching change: re-check baseline once.
      await Promise.resolve();
      ok = hasNewAttachmentChips(doc, chipSelectors, filenames, baselineCount);
    }
    if (ok) {
      markAttached();
      Logger.info('Attached markdown file(s) via file input', { count: files.length });
      return { attached: true, method: 'input', filenames };
    }
  }

  // 2. Try paste event on composer
  const composer = findFirstMatch(doc, composerSelectors);
  if (composer) {
    composer.focus?.();
    const dt = buildDataTransfer(doc, files);
    dispatchClipboardPaste(doc, composer, dt);
    const ok = await waitForAttachmentChips(doc, chipSelectors, filenames, baselineCount, nextVerifyTimeout());
    if (ok) {
      markAttached();
      Logger.info('Attached markdown file(s) via paste event', { count: files.length });
      return { attached: true, method: 'paste', filenames };
    }
  }

  // 3. Try dragenter / dragover / drop on dropzone
  const dropzone = findFirstMatch(doc, dropzoneSelectors) || composer;
  if (dropzone) {
    const dt = buildDataTransfer(doc, files);
    dispatchDragDrop(doc, dropzone, dt);
    const ok = await waitForAttachmentChips(doc, chipSelectors, filenames, baselineCount, nextVerifyTimeout());
    if (ok) {
      markAttached();
      Logger.info('Attached markdown file(s) via drag-and-drop', { count: files.length });
      return { attached: true, method: 'drop', filenames };
    }
  }

  // 4. Download fallback
  Logger.warn('All programmatic attachment methods failed, falling back to file download');
  triggerMarkdownDownloads(doc, pendingParts);
  return {
    attached: false,
    method: 'download',
    filenames,
    bannerText: 'Attach the downloaded file, then press send'
  };
}
