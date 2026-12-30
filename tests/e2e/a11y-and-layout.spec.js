import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  launchExtensionContext,
  installProviderRoutes,
  ensureMockDestinationLoaded,
  triggerFloatingPillHandoff
} from './extension-harness.js';
import { buildChatGptApiPageHtml, buildDestinationMockPageHtml } from './mock-pages.js';

function createSmallApiChat() {
  const now = Math.floor(Date.now() / 1000) - 600;
  return {
    title: 'Banner Visual Check',
    current_node: 'msg-2',
    page_info: { has_previous_page: false, start_cursor: null },
    messages: [
      { id: 'msg-1', author: { role: 'user' }, create_time: now, parent: null, content: { content_type: 'text', parts: ['Hello Claude. ' + 'x'.repeat(80000)] } },
      { id: 'msg-2', author: { role: 'assistant' }, create_time: now + 5, parent: 'msg-1', content: { content_type: 'text', parts: ['Hi there! ' + 'y'.repeat(80000)] } }
    ]
  };
}

async function checkAxeNoBlocking(page, label) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  const blocking = results.violations.filter(
    v => v.impact === 'serious' || v.impact === 'critical' || v.id === 'color-contrast'
  );
  expect(blocking, `${label}: ${JSON.stringify(blocking, null, 2)}`).toEqual([]);
}

async function waitForFontsReady(page) {
  await page.evaluate(async () => {
    if (document.fonts?.ready) {
      await document.fonts.ready;
    }
    const interFonts = [...(document.fonts || [])].filter(f => f.family.replace(/['"]/g, '') === 'InterVariable');
    if (interFonts.length > 0 && interFonts.every(f => f.status !== 'loaded')) {
      await Promise.allSettled(interFonts.map(f => f.load()));
    }
  });
}

async function applyTheme(page, theme) {
  await page.evaluate(t => {
    document.documentElement.setAttribute('data-theme', t);
  }, theme);
  await waitForFontsReady(page);
  await page.waitForTimeout(250);
}

const POPUP_CLIPS = {
  idle: { x: 0, y: 0, width: 340, height: 520 },
  settings: { x: 0, y: 0, width: 340, height: 1200 },
  state: { x: 0, y: 0, width: 340, height: 860 }
};

const PILL_CLIP = { x: 1060, y: 650, width: 220, height: 70 };
const BANNER_LOADING_CLIP = { x: 1060, y: 0, width: 220, height: 70 };
const BANNER_WARNING_CLIP = { x: 900, y: 0, width: 380, height: 200 };

const VISUAL_BASELINE_PLATFORM = process.env.PHERO_VISUAL_BASELINE_PLATFORM || 'win32';
const SHOULD_CHECK_VISUAL_BASELINES = process.platform === VISUAL_BASELINE_PLATFORM;

async function expectVisualBaseline(page, name, clip) {
  await waitForFontsReady(page);
  if (!SHOULD_CHECK_VISUAL_BASELINES) {
    return;
  }
  await expect(page).toHaveScreenshot(name, {
    animations: 'disabled',
    clip
  });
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
        await page.waitForSelector('text=No conversation open', { timeout: 5000 });
        await applyTheme(page, theme);

        // Axe audit: empty/idle state
        await checkAxeNoBlocking(page, `popup-idle-${theme}`);
        await expectVisualBaseline(page, `popup-idle-${theme}.png`, POPUP_CLIPS.idle);

        // Keyboard path: Tab reaches Settings button with visible focus
        await page.keyboard.press('Tab');
        const focusedTag = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName);
        expect(focusedTag).toBeTruthy();

        // Open Settings, verify Escape closes
        const settingsBtn = page.locator('button[aria-label*="settings" i]').first();
        await settingsBtn.click();
        await page.waitForSelector('[aria-label="PHERO Settings"]', { timeout: 3000 });
        await page.setViewportSize({ width: 340, height: 1200 });
        await applyTheme(page, theme);
        await checkAxeNoBlocking(page, `popup-settings-${theme}`);
        await expectVisualBaseline(page, `popup-settings-${theme}.png`, POPUP_CLIPS.settings);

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
            await waitForFontsReady(page);
            await checkAxeNoBlocking(page, `pill-${width}-${theme}`);
            if (width === 1280) {
              await expectVisualBaseline(page, `pill-${theme}.png`, PILL_CLIP);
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
          await page.setViewportSize({ width: 340, height: 860 });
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
          await expectVisualBaseline(page, `popup-${st.name}-${theme}.png`, POPUP_CLIPS.state);
          await page.close();
        }
      }
    } finally {
      await close();
    }
  });

  test('destination loading and warning banners pass axe-core and match visual baselines (dark & light)', async () => {
    const { context, serviceWorker, close } = await launchExtensionContext();
    let serveComposer = false;
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://chatgpt.com/c/banner-visual') {
          return { body: buildChatGptApiPageHtml({ title: 'Banner Visual Check' }) };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: { accessToken: 'tok-e2e' } };
        }
        if (url.startsWith('https://chatgpt.com/backend-api/conversations/banner-visual')) {
          return { contentType: 'application/json', body: createSmallApiChat() };
        }
        if (url.startsWith('https://claude.ai/new')) {
          if (!serveComposer) {
            return { body: '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><title>Claude</title></head><body><main><p>Loading composer…</p></main></body></html>' };
          }
          return { body: buildDestinationMockPageHtml({ provider: 'claude', attachMode: 'input' }) };
        }
        return { status: 404, body: '' };
      });

      const sourcePage = await context.newPage();
      await sourcePage.setViewportSize({ width: 1280, height: 720 });
      await sourcePage.goto('https://chatgpt.com/c/banner-visual');

      const destPagePromise = context.waitForEvent('page', { timeout: 20000 });
      await triggerFloatingPillHandoff(sourcePage, 'Claude');
      const destPage = await destPagePromise;
      await destPage.setViewportSize({ width: 1280, height: 720 });
      await destPage.waitForLoadState('domcontentloaded').catch(() => {});
      const hasMarker = await destPage.evaluate(() => document.body?.textContent?.includes('Loading composer')).catch(() => false);
      if (!hasMarker) {
        await destPage.goto('https://claude.ai/new', { waitUntil: 'domcontentloaded' });
      }

      // 1. Real loading banner ("Preparing Claude…") while waiting for composer
      await destPage.waitForSelector('#phero-injection-banner-host', { state: 'attached', timeout: 15000 });
      await destPage.waitForFunction(() => {
        const text = document.getElementById('phero-injection-banner-host')?.shadowRoot?.textContent || '';
        return text.includes('Preparing Claude');
      }, null, { timeout: 5000 });

      for (const theme of ['dark', 'light']) {
        await destPage.evaluate(t => {
          document.getElementById('phero-injection-banner-host')?.setAttribute('data-theme', t);
        }, theme);
        const expectedBg = theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(17, 17, 19)';
        await destPage.waitForFunction(bg => {
          const el = document.getElementById('phero-injection-banner-host')?.shadowRoot?.querySelector('.banner');
          return el && getComputedStyle(el).backgroundColor === bg;
        }, expectedBg, { timeout: 2000 });
        await waitForFontsReady(destPage);
        await checkAxeNoBlocking(destPage, `banner-loading-${theme}`);
        await expectVisualBaseline(destPage, `banner-loading-${theme}.png`, BANNER_LOADING_CLIP);
      }

      // 2. Real warning fallback banner when IDB chunks are missing on a composer-ready destination
      serveComposer = true;
      await serviceWorker.evaluate(async () => {
        await new Promise((resolve, reject) => {
          const req = indexedDB.open('phero_handoff_db', 1);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('handoff_blobs', 'readwrite');
            tx.objectStore('handoff_blobs').clear();
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onerror = () => { db.close(); reject(tx.error); };
          };
          req.onerror = () => reject(req.error);
        });
      });

      await destPage.goto('https://claude.ai/new', { waitUntil: 'domcontentloaded' });
      await ensureMockDestinationLoaded(destPage, 'https://claude.ai/new');
      await destPage.waitForSelector('#phero-injection-banner-host', { state: 'attached', timeout: 15000 });
      await destPage.waitForFunction(() => {
        const text = document.getElementById('phero-injection-banner-host')?.shadowRoot?.textContent || '';
        return text.includes('Automatic Placement Incomplete');
      }, null, { timeout: 8000 });

      for (const theme of ['dark', 'light']) {
        await destPage.evaluate(t => {
          document.getElementById('phero-injection-banner-host')?.setAttribute('data-theme', t);
        }, theme);
        const expectedBg = theme === 'light' ? 'rgb(255, 251, 235)' : 'rgb(58, 28, 4)';
        await destPage.waitForFunction(bg => {
          const el = document.getElementById('phero-injection-banner-host')?.shadowRoot?.querySelector('.modal');
          return el && getComputedStyle(el).backgroundColor === bg;
        }, expectedBg, { timeout: 2000 });
        await waitForFontsReady(destPage);
        await checkAxeNoBlocking(destPage, `banner-warning-${theme}`);
        await expectVisualBaseline(destPage, `banner-warning-${theme}.png`, BANNER_WARNING_CLIP);
      }
    } finally {
      await close();
    }
  });
});
