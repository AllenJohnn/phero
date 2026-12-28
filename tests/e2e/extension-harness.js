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

/**
 * Launches headless Chromium with the built MV3 extension loaded from `dist/`.
 * Installs a default abort-all route so tests can never contact real provider hosts.
 */
export async function launchExtensionContext() {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    acceptDownloads: true,
    args: [
      `--disable-extensions-except=${DIST_DIR}`,
      `--load-extension=${DIST_DIR}`,
      '--host-resolver-rules=MAP chatgpt.com ~NOTFOUND, MAP chat.openai.com ~NOTFOUND, MAP claude.ai ~NOTFOUND, MAP gemini.google.com ~NOTFOUND, MAP *.anthropic.com ~NOTFOUND, MAP *.openai.com ~NOTFOUND'
    ]
  });

  await context.route('**/*', async route => {
    const url = route.request().url();
    if (isInternalAllowedUrl(url)) {
      return route.continue();
    }
    console.warn(`[E2E] Aborted unrouted request: ${safeUrlLabel(url)}`);
    return route.abort();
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
    async close() {
      await context.close();
    }
  };
}

/**
 * Installs Playwright route handlers so zero external network calls escape
 * to real chatgpt.com, claude.ai, or gemini.google.com servers.
 */
export async function installProviderRoutes(context, handlers) {
  await context.route('**/*', async route => {
    const url = route.request().url();
    if (isInternalAllowedUrl(url)) {
      return route.continue();
    }
    const result = await handlers(url, route.request());
    if (result === null || result === undefined) {
      console.warn(`[E2E] Aborted unrouted request: ${safeUrlLabel(url)}`);
      return route.abort();
    }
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
