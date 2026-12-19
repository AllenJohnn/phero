import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { launchExtensionContext, installProviderRoutes } from './extension-harness.js';
import { buildChatGptApiPageHtml } from './mock-pages.js';

test.describe('Accessibility (axe-core) & responsive layout checks', () => {
  test('popup has zero serious or critical axe-core violations', async () => {
    const { context, extensionId, close } = await launchExtensionContext();
    try {
      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/ui/popup/index.html`);
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(300);

      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa'])
        .analyze();
      const blocking = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
      expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);

      // Open Settings (Options) view and audit it too
      const settingsBtn = page.locator('button[aria-label*="Settings"], button[title*="Settings"]').first();
      if (await settingsBtn.count()) {
        await settingsBtn.click();
        await page.waitForTimeout(200);
        const optResults = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
        const optBlocking = optResults.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
        expect(optBlocking, JSON.stringify(optBlocking, null, 2)).toEqual([]);
      }
    } finally {
      await close();
    }
  });

  for (const width of [360, 768, 1280]) {
    test(`floating pill does not cover composer or send button at ${width}px`, async () => {
      const { context, close } = await launchExtensionContext();
      try {
        await installProviderRoutes(context, url => {
          if (url === 'https://chatgpt.com/c/layout-test') {
            return { body: buildChatGptApiPageHtml({ title: 'Layout Check' }) };
          }
          return { status: 404, body: '' };
        });

        const page = await context.newPage();
        await page.setViewportSize({ width, height: 720 });
        await page.goto('https://chatgpt.com/c/layout-test');
        await page.waitForSelector('#phero-floating-host', { state: 'attached', timeout: 10000 });
        await page.waitForTimeout(250);

        const overlap = await page.evaluate(() => {
          const host = document.getElementById('phero-floating-host');
          const pillBtn = host?.shadowRoot?.querySelector('button[aria-label*="Continue conversation"]')
            || host?.querySelector('button[aria-label*="Continue conversation"]');
          const sendBtn = document.querySelector('[data-testid="send-button"]');
          if (!pillBtn || !sendBtn) return { ok: true, skipped: true };
          const a = pillBtn.getBoundingClientRect();
          const b = sendBtn.getBoundingClientRect();
          const intersects = !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
          return { ok: !intersects, pill: a.toJSON(), send: b.toJSON() };
        });
        expect(overlap.ok, JSON.stringify(overlap)).toBe(true);
      } finally {
        await close();
      }
    });
  }
});
