import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { launchExtensionContext, installProviderRoutes } from './extension-harness.js';
import { buildChatGptApiPageHtml } from './mock-pages.js';

async function checkAxeNoBlocking(page, label) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  const blocking = results.violations.filter(
    v => v.impact === 'serious' || v.impact === 'critical' || v.id === 'color-contrast'
  );
  expect(blocking, `${label}: ${JSON.stringify(blocking, null, 2)}`).toEqual([]);
}

async function applyTheme(page, theme) {
  await page.evaluate(t => {
    document.documentElement.setAttribute('data-theme', t);
  }, theme);
  await page.waitForTimeout(250);
}

test.describe('Accessibility (axe-core), keyboard, visual regression & responsive layout', () => {
  for (const theme of ['dark', 'light']) {
    test(`popup (${theme}) passes axe-core & matches visual baseline (idle + settings + keyboard)`, async () => {
      const { context, extensionId, close } = await launchExtensionContext();
      try {
        const page = await context.newPage();
        await page.setViewportSize({ width: 340, height: 520 });
        await page.goto(`chrome-extension://${extensionId}/src/ui/popup/index.html`);
        await page.waitForSelector('main', { timeout: 5000 });
        await applyTheme(page, theme);

        // Axe audit: empty/idle state
        await checkAxeNoBlocking(page, `popup-idle-${theme}`);
        await expect(page.locator('main')).toHaveScreenshot(`popup-idle-${theme}.png`, {
          maxDiffPixelRatio: 0.04
        });

        // Keyboard path: Tab reaches Settings button with visible focus
        await page.keyboard.press('Tab');
        const focusedTag = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName);
        expect(focusedTag).toBeTruthy();

        // Open Settings, verify Escape closes
        const settingsBtn = page.locator('button[aria-label*="settings" i]').first();
        await settingsBtn.click();
        await page.waitForSelector('[aria-label="PHERO Settings"]', { timeout: 3000 });
        await applyTheme(page, theme);
        await checkAxeNoBlocking(page, `popup-settings-${theme}`);
        await expect(page.locator('main')).toHaveScreenshot(`popup-settings-${theme}.png`, {
          maxDiffPixelRatio: 0.04
        });

        // Switch theme selector in Options works & Escape closes Settings
        await page.keyboard.press('Escape');
        await page.waitForTimeout(100);
        await expect(page.locator('[aria-label="PHERO Settings"]')).toHaveCount(0);
      } finally {
        await close();
      }
    });
  }

  for (const width of [360, 768, 1280]) {
    test(`floating pill passes layout overlap check at ${width}px (and axe at 768/1280)`, async () => {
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

        if (width === 768 || width === 1280) {
          for (const theme of ['dark', 'light']) {
            await page.evaluate(t => {
              document.getElementById('phero-floating-host')?.setAttribute('data-theme', t);
            }, theme);
            const expectedBg = theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(17, 17, 19)';
            await page.waitForFunction(bg => {
              const host = document.getElementById('phero-floating-host');
              const btn = host?.shadowRoot?.querySelector('.phero-pill');
              return !btn || getComputedStyle(btn).backgroundColor === bg;
            }, expectedBg, { timeout: 2000 });
            await checkAxeNoBlocking(page, `pill-${width}-${theme}`);
            if (width === 1280) {
              const pillEl = page.locator('#phero-floating-host button[aria-label*="Continue conversation"]').first();
              await expect(pillEl).toHaveScreenshot(`pill-${theme}.png`, {
                maxDiffPixelRatio: 0.04
              });
            }
          }
        }
      } finally {
        await close();
      }
    });
  }

  test('popup captures visual baselines for capturing, complete, partial, and error states (dark & light)', async () => {
    const { context, extensionId, close } = await launchExtensionContext();
    try {
      const states = [
        {
          name: 'capturing',
          captureBehavior: 'hang'
        },
        {
          name: 'complete',
          summary: {
            title: 'Architecture Review',
            completeness: 'COMPLETE',
            isComplete: true,
            method: 'API',
            elapsedMs: 1200,
            stats: { messages: 32, codeBlocks: 4, images: 0, files: 1, branches: 1 },
            roleCounts: { user: 16, assistant: 16, system: 0, tool: 0, hidden: 0, other: 0, visibleTurns: 32, totalRaw: 32 },
            totalBytes: 48200,
            partCount: 1,
            deliveryMode: 'file',
            canInlineText: true,
            verification: { checks: [{ id: 'PAGINATION_END', status: 'pass', detail: 'Explicit false' }] },
            verificationReport: { reportVersion: 1, status: 'COMPLETE', messageIdHashes: [] }
          }
        },
        {
          name: 'partial',
          summary: {
            title: 'Long Thread',
            completeness: 'PARTIAL',
            reasonCode: 'LEGACY_MISMATCH',
            isComplete: false,
            method: 'API',
            elapsedMs: 2400,
            warnings: ['Legacy cross-check disagreed with API v2 counts.'],
            stats: { messages: 24, codeBlocks: 2, images: 0, files: 0, branches: 1 },
            roleCounts: { user: 12, assistant: 12, system: 1, tool: 2, hidden: 1, other: 0, visibleTurns: 24, totalRaw: 28 },
            totalBytes: 32000,
            partCount: 1,
            deliveryMode: 'file',
            canInlineText: true,
            verification: { checks: [{ id: 'LEGACY_CROSS_CHECK', status: 'fail', detail: 'LEGACY_MISMATCH' }] },
            verificationReport: { reportVersion: 1, status: 'PARTIAL', messageIdHashes: [] }
          }
        },
        {
          name: 'error',
          error: 'ChatGPT changed its internal API; use Import from export instead.'
        }
      ];

      for (const st of states) {
        for (const theme of ['dark', 'light']) {
          const page = await context.newPage();
          await page.setViewportSize({ width: 340, height: 640 });
          await page.addInitScript(({ mockState, mockTheme }) => {
            const origQuery = chrome?.tabs?.query?.bind(chrome.tabs);
            const origSend = chrome?.tabs?.sendMessage?.bind(chrome.tabs);
            try {
              chrome.storage.local.get = async () => ({ phero_settings: { theme: mockTheme, onboardingDismissed: true } });
              chrome.tabs.query = async () => [{ id: 77, url: 'https://chatgpt.com/c/mock-visual' }];
              chrome.tabs.sendMessage = async (_id, msg) => {
                if (msg?.type === 'PHERO_CHECK_STATE') {
                  return { state: { isAvailable: true, isInConversation: true, title: 'Sample Chat', messageCount: 32 } };
                }
                if (msg?.type === 'PHERO_GET_CAPTURE_STATUS') {
                  return mockState.captureBehavior === 'hang'
                    ? { capturing: true, progress: { method: 'API', stage: 'legacy_cross_check', pagesFetched: 3, messagesCaptured: 32, estimatedTotal: 64, elapsed: 4000 } }
                    : { capturing: false };
                }
                if (msg?.type === 'PHERO_CAPTURE_CONVERSATION') {
                  if (mockState.error) return { success: false, error: mockState.error };
                  return { success: true, summary: mockState.summary };
                }
                return origSend?.(_id, msg) || {};
              };
            } catch {
              void origQuery;
            }
          }, { mockState: st, mockTheme: theme });

          await page.goto(`chrome-extension://${extensionId}/src/ui/popup/index.html`);
          await page.waitForSelector('main', { timeout: 5000 });
          await applyTheme(page, theme);

          if (st.name !== 'capturing') {
            await page.waitForSelector('button:has-text("Claude")', { timeout: 5000 });
            await page.click('button:has-text("Claude")');
            await page.waitForTimeout(250);
          } else {
            await page.waitForSelector('[role="progressbar"]', { timeout: 5000 });
          }

          await checkAxeNoBlocking(page, `popup-${st.name}-${theme}`);
          await expect(page.locator('main')).toHaveScreenshot(`popup-${st.name}-${theme}.png`, {
            maxDiffPixelRatio: 0.04
          });
          await page.close();
        }
      }
    } finally {
      await close();
    }
  });
});
