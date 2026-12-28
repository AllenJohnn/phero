import path from 'node:path';
import { chromium } from '@playwright/test';

const DIST_DIR = path.resolve(process.cwd(), 'dist');

function isInternalAllowedUrl(url) {
  return url.startsWith('chrome-extension://')
    || url.startsWith('about:')
    || url.startsWith('data:')
    || url.startsWith('blob:');
}

function safeUrlLabel(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return 'invalid-url';
  }
}

function isLocalOrInternalUrl(url) {
  if (isInternalAllowedUrl(url)) return true;
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

function getRequestInitiatorLabel(req) {
  try {
    const frame = req.frame();
    if (frame) return `frame:${frame.url().slice(0, 60)}`;
  } catch {}
  try {
    const sw = req.serviceWorker?.();
    if (sw) return `sw:${sw.url().slice(0, 60)}`;
  } catch {}
  return 'unknown';
}

/**
 * Launches headless Chromium with the built MV3 extension loaded from `dist/`.
 * Blocks ALL non-local DNS via --host-resolver-rules and installs a default
 * abort-all context.route so tests can never contact real provider hosts.
 */
export async function launchExtensionContext() {
  const unroutedRequests = [];
  const escapedRequests = [];
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    acceptDownloads: true,
    args: [
      `--disable-extensions-except=${DIST_DIR}`,
      `--load-extension=${DIST_DIR}`,
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'
    ]
  });

  const routedUrls = new Set();

  await context.route('**/*', async route => {
    const req = route.request();
    const url = req.url();
    if (isLocalOrInternalUrl(url)) {
      return route.continue();
    }
    const label = safeUrlLabel(url);
    const initiator = getRequestInitiatorLabel(req);
    unroutedRequests.push({ url: label, initiator });
    console.warn(`[E2E] Aborted unrouted request: ${label} (${initiator})`);
    return route.abort();
  });

  context.on('response', res => {
    const req = res.request();
    const url = req.url();
    if (isLocalOrInternalUrl(url)) return;
    if (routedUrls.has(url)) return;
    const initiator = getRequestInitiatorLabel(req);
    escapedRequests.push({ url: safeUrlLabel(url), initiator, status: res.status() });
  });

  let [serviceWorker] = context.serviceWorkers();
  if (!serviceWorker) {
    serviceWorker = await context.waitForEvent('serviceworker', { timeout: 15000 });
  }
  const extensionId = new URL(serviceWorker.url()).host;

  return {
    context,
    serviceWorker,
    extensionId,
    unroutedRequests,
    escapedRequests,
    __markRoutedUrl(url) {
      routedUrls.add(url);
    },
    async close() {
      await context.close();
    }
  };
}

/**
 * Installs Playwright route handlers so zero external network calls escape
 * to real chatgpt.com, claude.ai, or gemini.google.com servers.
 */
export async function installProviderRoutes(context, handlers, tracker = null) {
  await context.route('**/*', async route => {
    const req = route.request();
    const url = req.url();
    if (isLocalOrInternalUrl(url)) {
      return route.continue();
    }
    const result = await handlers(url, req);
    if (result === null || result === undefined) {
      const label = safeUrlLabel(url);
      const initiator = getRequestInitiatorLabel(req);
      tracker?.unroutedRequests?.push({ url: label, initiator });
      console.warn(`[E2E] Aborted unrouted request: ${label} (${initiator})`);
      return route.abort();
    }
    tracker?.__markRoutedUrl?.(url);
    return route.fulfill({
      status: result.status ?? 200,
      contentType: result.contentType ?? 'text/html; charset=utf-8',
      headers: result.headers,
      body: typeof result.body === 'string' ? result.body : JSON.stringify(result.body)
    });
  });
}

/**
 * Ensures a newly opened tab intercepted Playwright routes instead of hitting ~NOTFOUND DNS.
 */
export async function ensureMockDestinationLoaded(page, expectedUrl = 'https://claude.ai/new') {
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  const loaded = await page.evaluate(() => Boolean(window.__PHERO_DEST_STATE__)).catch(() => false);
  if (!loaded) {
    await page.goto(expectedUrl, { waitUntil: 'domcontentloaded' });
  }
}

/**
 * Triggers a handoff via the real PHERO FloatingPill inside the source page.
 */
export async function triggerFloatingPillHandoff(page, destinationLabel = 'Claude') {
  const pillBtn = page.locator('#phero-floating-host button[aria-label*="Continue conversation"]');
  await pillBtn.waitFor({ state: 'visible', timeout: 10000 });
  await pillBtn.click();

  const destBtn = page.locator(`#phero-floating-host button[role="menuitem"]:has-text("${destinationLabel}")`);
  await destBtn.waitFor({ state: 'visible', timeout: 5000 });
  await destBtn.click();
}
