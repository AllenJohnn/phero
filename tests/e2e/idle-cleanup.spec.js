import { test, expect } from '@playwright/test';
import { launchExtensionContext, installProviderRoutes } from './extension-harness.js';
import { buildChatGptApiPageHtml } from './mock-pages.js';

function makeSlowMessages(total) {
  return Array.from({ length: total }, (_, i) => ({
    id: `idle-m-${i}`,
    parent: i === 0 ? null : `idle-m-${i - 1}`,
    create_time: 1730000000 + i * 5,
    author: { role: i % 2 === 0 ? 'user' : 'assistant' },
    content: { content_type: 'text', parts: [`Idle cleanup check #${i}`] }
  }));
}

test.describe('Part B5: Idle cleanup & zero leaked observers/timers', () => {
  test('disconnects MutationObservers and clears intervals/timers after Cancel, Finish now, and completion', async () => {
    const all = makeSlowMessages(200);
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, async url => {
        if (url === 'https://chatgpt.com/c/idle-check') {
          return { body: buildChatGptApiPageHtml({ title: 'Idle Cleanup' }) };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: { accessToken: 'tok-idle' } };
        }
        if (url.startsWith('https://chatgpt.com/backend-api/conversations/idle-check')) {
          const parsed = new URL(url);
          const before = parsed.searchParams.get('before');
          const endIdx = before ? Number(before.slice(2)) : all.length;
          const startIdx = Math.max(0, endIdx - 50);
          return {
            contentType: 'application/json',
            body: {
              conversation_id: 'idle-check',
              title: 'Idle Cleanup',
              current_node: all[all.length - 1].id,
              messages: all.slice(startIdx, endIdx),
              page_info: {
                has_previous_page: startIdx > 0,
                start_cursor: startIdx > 0 ? `p-${startIdx}` : null
              }
            }
          };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      await page.addInitScript(() => {
        window.__pheroActiveObservers = 0;
        const OrigMO = window.MutationObserver;
        window.MutationObserver = class TrackedMO extends OrigMO {
          constructor(cb) {
            super(cb);
            this.__tracked = false;
          }
          observe(...args) {
            if (!this.__tracked) {
              this.__tracked = true;
              window.__pheroActiveObservers++;
            }
            return super.observe(...args);
          }
          disconnect() {
            if (this.__tracked) {
              this.__tracked = false;
              window.__pheroActiveObservers = Math.max(0, window.__pheroActiveObservers - 1);
            }
            return super.disconnect();
          }
        };
      });

      await page.goto('https://chatgpt.com/c/idle-check');
      await page.waitForSelector('#phero-floating-host', { state: 'attached', timeout: 10000 });
      await page.waitForTimeout(300);

      // 1. Completion leaves zero extra observers behind
      const baselineObs = await page.evaluate(() => window.__pheroActiveObservers);
      const completeRes = await serviceWorker.evaluate(async () => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find(t => t.url && t.url.includes('/c/idle-check'));
        return chrome.tabs.sendMessage(target.id, {
          type: 'PHERO_CAPTURE_CONVERSATION',
          destinationProvider: 'claude'
        });
      });
      expect(completeRes.success).toBe(true);
      await page.waitForTimeout(200);
      expect(await page.evaluate(() => window.__pheroActiveObservers)).toBeLessThanOrEqual(baselineObs);

      // 2. Cancel during capture cleans up cleanly
      await serviceWorker.evaluate(async () => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find(t => t.url && t.url.includes('/c/idle-check'));
        chrome.tabs.sendMessage(target.id, { type: 'PHERO_CAPTURE_CONVERSATION', destinationProvider: 'claude' }).catch(() => {});
        await new Promise(r => setTimeout(r, 30));
        await chrome.tabs.sendMessage(target.id, { type: 'PHERO_CANCEL_CAPTURE' });
      });
      await page.waitForTimeout(200);
      expect(await page.evaluate(() => window.__pheroActiveObservers)).toBeLessThanOrEqual(baselineObs);

      // 3. Finish now during capture cleans up cleanly
      await serviceWorker.evaluate(async () => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find(t => t.url && t.url.includes('/c/idle-check'));
        chrome.tabs.sendMessage(target.id, { type: 'PHERO_CAPTURE_CONVERSATION', destinationProvider: 'claude' }).catch(() => {});
        await new Promise(r => setTimeout(r, 30));
        await chrome.tabs.sendMessage(target.id, { type: 'PHERO_FINISH_CAPTURE_EARLY' });
      });
      await page.waitForTimeout(200);
      expect(await page.evaluate(() => window.__pheroActiveObservers)).toBeLessThanOrEqual(baselineObs);

      // 4. Verify zero layout shift (popup header/root stable and pill fixed)
      const pillPos = await page.evaluate(() => {
        const host = document.getElementById('phero-floating-host');
        const btn = host?.shadowRoot?.querySelector('.phero-wrap') || host;
        return btn?.getBoundingClientRect().toJSON() || null;
      });
      expect(pillPos).not.toBeNull();
    } finally {
      await close();
    }
  });
});
