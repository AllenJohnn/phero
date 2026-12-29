import { test, expect } from '@playwright/test';
import { launchExtensionContext, installProviderRoutes } from './extension-harness.js';
import { buildChatGptApiPageHtml } from './mock-pages.js';

function makeSoakMessages(total) {
  return Array.from({ length: total }, (_, i) => ({
    id: `soak-m-${i}`,
    parent: i === 0 ? null : `soak-m-${i - 1}`,
    create_time: 1730000000 + i * 3,
    author: { role: i % 2 === 0 ? 'user' : 'assistant' },
    content: { content_type: 'text', parts: [`Soak payload #${i} ${'x'.repeat(24)}`] }
  }));
}

test.describe('Part A4: Soak & chaos E2E', () => {
  test('10,000-message chaos capture with faults (429/500/truncated/duped/out-of-order/missing page_info) never yields false COMPLETE or unhandled rejection', async () => {
    const all = makeSoakMessages(10000);
    const { context, serviceWorker, close } = await launchExtensionContext();
    const pageErrors = [];
    try {
      let reqNum = 0;
      await installProviderRoutes(context, url => {
        if (url === 'https://chatgpt.com/c/soak-10k') {
          return { body: buildChatGptApiPageHtml({ title: 'Soak 10K Chaos' }) };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: { accessToken: 'tok-soak' } };
        }
        if (url.startsWith('https://chatgpt.com/backend-api/conversations/soak-10k')) {
          reqNum++;
          const parsed = new URL(url);
          const before = parsed.searchParams.get('before');
          const endIdx = before ? Number(before.slice(2)) : all.length;
          const startIdx = Math.max(0, endIdx - 200);

          // Deterministic chaos pattern across requests
          if (reqNum === 2) {
            return { status: 429, headers: { 'Retry-After': '0' }, contentType: 'application/json', body: { error: 'rate_limit' } };
          }
          if (reqNum === 4) {
            return { status: 500, contentType: 'text/plain', body: 'server boom' };
          }
          if (reqNum === 6) {
            // Truncated malformed JSON
            return { status: 200, contentType: 'application/json', body: '{"messages":[{"id":"bad' };
          }
          let slice = all.slice(startIdx, endIdx);
          if (reqNum === 3 && slice.length > 5) {
            // Duplicate messages + out-of-order timestamps inside page
            slice = [slice[0], slice[0], ...slice.slice(1).reverse()];
          }
          // Intentionally omit page_info on final page so completeness cannot prove END
          const omitPageInfo = reqNum >= 5;
          return {
            contentType: 'application/json',
            body: {
              conversation_id: 'soak-10k',
              title: 'Soak 10K Chaos',
              current_node: all[all.length - 1].id,
              messages: slice,
              ...(omitPageInfo ? {} : {
                page_info: {
                  has_previous_page: startIdx > 0,
                  start_cursor: startIdx > 0 ? `p-${startIdx}` : null
                }
              })
            }
          };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      page.on('pageerror', err => pageErrors.push(err.message));
      await page.goto('https://chatgpt.com/c/soak-10k');
      await page.waitForSelector('#phero-floating-host', { state: 'attached', timeout: 10000 });
      const heapBefore = await page.evaluate(() => performance.memory?.usedJSHeapSize || 0);

      const res = await serviceWorker.evaluate(async () => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find(t => t.url && t.url.includes('/c/soak-10k'));
        return chrome.tabs.sendMessage(target.id, {
          type: 'PHERO_CAPTURE_CONVERSATION',
          destinationProvider: 'claude'
        });
      });

      expect(res.success).toBe(true);
      expect(res.summary.completeness).not.toBe('COMPLETE');
      expect(['PARTIAL', 'UNKNOWN']).toContain(res.summary.completeness);
      expect(res.summary.reasonCode || res.summary.warnings?.length).toBeTruthy();

      const heapAfter = await page.evaluate(() => performance.memory?.usedJSHeapSize || 0);
      expect(heapAfter - heapBefore).toBeLessThan(150 * 1024 * 1024);
      expect(pageErrors).toEqual([]);
    } finally {
      await close();
    }
  });

  test('tab closed mid-capture and offline->online transition never produce unhandled rejections or stuck banners', async () => {
    const { context, serviceWorker, close } = await launchExtensionContext();
    const errors = [];
    try {
      await installProviderRoutes(context, async url => {
        if (url === 'https://chatgpt.com/c/soak-close') {
          return { body: buildChatGptApiPageHtml({ title: 'Close Mid Capture' }) };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: { accessToken: 'tok-close' } };
        }
        if (url.startsWith('https://chatgpt.com/backend-api/conversations/soak-close')) {
          await new Promise(r => setTimeout(r, 800));
          return { status: 503, body: '' };
        }
        if (url.startsWith('https://claude.ai/')) {
          return { body: '<!DOCTYPE html><html><body><div contenteditable="true" class="ProseMirror"></div><input type="file"/></body></html>' };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      page.on('pageerror', err => errors.push(err.message));
      await page.goto('https://chatgpt.com/c/soak-close');
      await page.waitForSelector('#phero-floating-host', { state: 'attached', timeout: 10000 });

      // Simulate offline then online
      await context.setOffline(true);
      await page.waitForTimeout(100);
      await context.setOffline(false);

      // Start capture then close tab mid-flight
      const capturePromise = serviceWorker.evaluate(async () => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find(t => t.url && t.url.includes('/c/soak-close'));
        if (!target) return { aborted: true };
        try {
          return await chrome.tabs.sendMessage(target.id, {
            type: 'PHERO_CAPTURE_CONVERSATION',
            destinationProvider: 'claude'
          });
        } catch (err) {
          return { aborted: true, message: err?.message || '' };
        }
      });
      await page.waitForTimeout(150);
      await page.close();
      const capRes = await capturePromise;
      expect(capRes.aborted || capRes.summary?.completeness !== 'COMPLETE').toBe(true);

      // Two destination tabs with missing handoff chunk (also simulates SW storage wipe mid-handoff):
      // neither stays stuck on "Preparing Claude…"
      const tab1 = await context.newPage();
      const tab2 = await context.newPage();
      await serviceWorker.evaluate(async () => {
        const record = {
          handoffId: 'soak-missing-chunk',
          sourceProvider: 'chatgpt',
          destinationProvider: 'claude',
          deliveryMode: 'file',
          hasIdbMarkdown: true,
          totalParts: 1,
          filenames: ['soak.md'],
          createdAt: Date.now(),
          expiresAt: Date.now() + 60000
        };
        await chrome.storage.session.set({
          phero_handoff_claude: record,
          'phero_handoff_id_soak-missing-chunk': record
        });
      });
      await Promise.all([tab1.goto('https://claude.ai/new'), tab2.goto('https://claude.ai/new')]);
      for (const t of [tab1, tab2]) {
        await t.waitForFunction(() => {
          const h = document.getElementById('phero-injection-banner-host');
          const txt = h?.shadowRoot?.textContent || h?.textContent || '';
          return !txt.includes('Preparing Claude…');
        }, null, { timeout: 12000 });
      }
      expect(errors).toEqual([]);
    } finally {
      await close();
    }
  });
});
