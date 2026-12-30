import { test, expect } from '@playwright/test';
import { launchExtensionContext, installProviderRoutes } from './extension-harness.js';
import { buildChatGptApiPageHtml, buildDestinationMockPageHtml } from './mock-pages.js';

test('built extension loads with zero console errors or pageerrors across popup, content pages, and service worker (v0.9.0)', async () => {
  const { context, serviceWorker, close } = await launchExtensionContext();
  const errors = [];
  const track = (label, page) => {
    page.on('pageerror', err => errors.push(`${label} pageerror: ${err.message}`));
    page.on('console', msg => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Ignore intentionally aborted external requests in the isolated mock harness
        if (/ERR_FAILED|ERR_NAME_NOT_RESOLVED|favicon\.ico/i.test(text)) return;
        errors.push(`${label} console.error: ${text}`);
      }
    });
  };

  try {
    serviceWorker.on('pageerror', err => errors.push(`sw pageerror: ${err.message}`));
    await installProviderRoutes(context, url => {
      if (url.startsWith('https://chatgpt.com/c/clean')) {
        return { body: buildChatGptApiPageHtml({ title: 'Clean Check' }) };
      }
      if (url.startsWith('https://claude.ai/new')) {
        return { body: buildDestinationMockPageHtml({ provider: 'claude', attachMode: 'input' }) };
      }
      if (url.startsWith('https://gemini.google.com/app')) {
        return { body: buildDestinationMockPageHtml({ provider: 'gemini', attachMode: 'input' }) };
      }
      return { status: 404, body: '' };
    });

    const extId = new URL(serviceWorker.url()).host;
    const popup = await context.newPage();
    track('popup', popup);
    await popup.goto(`chrome-extension://${extId}/src/ui/popup/index.html`);
    await popup.waitForSelector('text=No conversation open', { timeout: 5000 });
    await popup.close();

    for (const [label, url] of [
      ['chatgpt', 'https://chatgpt.com/c/clean'],
      ['claude', 'https://claude.ai/new'],
      ['gemini', 'https://gemini.google.com/app']
    ]) {
      const p = await context.newPage();
      track(label, p);
      await p.goto(url);
      await p.waitForSelector('#phero-floating-host', { state: 'attached', timeout: 5000 });
      await p.waitForTimeout(300);
      await p.close();
    }

    expect(errors).toEqual([]);
  } finally {
    await close();
  }
});
