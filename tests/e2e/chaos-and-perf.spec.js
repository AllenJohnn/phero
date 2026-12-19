import { test, expect } from '@playwright/test';
import { launchExtensionContext, installProviderRoutes } from './extension-harness.js';
import { buildChatGptApiPageHtml } from './mock-pages.js';

function makeMessages(total) {
  return Array.from({ length: total }, (_, i) => ({
    id: `perf-m-${i}`,
    parent: i === 0 ? null : `perf-m-${i - 1}`,
    create_time: 1730000000 + i * 5,
    author: { role: i % 2 === 0 ? 'user' : 'assistant' },
    content: { content_type: 'text', parts: [`Message #${i} payload for perf/chaos check.`] }
  }));
}

test.describe('Handoff chaos & 5,000-message performance guards (Part 3.3 & 3.5)', () => {
  test('never leaves a stuck loading banner when chunk is missing or two destination tabs open', async () => {
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url.startsWith('https://claude.ai/')) {
          return {
            body: `<!DOCTYPE html><html lang="en"><body>
              <div contenteditable="true" class="ProseMirror"></div>
              <input type="file" />
              <button aria-label="Send Message" type="button">Send</button>
            </body></html>`
          };
        }
        return { status: 404, body: '' };
      });

      // Seed a pending handoff whose IDB markdown chunk does not exist (simulates eviction / QuotaExceeded / SW restart)
      await serviceWorker.evaluate(async () => {
        await chrome.storage.session.set({
          phero_pending_handoff: {
            handoffId: 'chaos-missing-chunk',
            sourceProvider: 'chatgpt',
            destinationProvider: 'claude',
            deliveryMode: 'file',
            hasIdbMarkdown: true,
            totalParts: 1,
            filenames: ['chaos.md'],
            shortPrompt: 'Continue chaos test',
            createdAt: Date.now(),
            expiresAt: Date.now() + 5 * 60 * 1000,
            completeness: 'COMPLETE',
            isCompletenessVerified: true
          }
        });
      });

      const tab1 = await context.newPage();
      const tab2 = await context.newPage();
      await Promise.all([
        tab1.goto('https://claude.ai/new'),
        tab2.goto('https://claude.ai/new')
      ]);
      await tab1.waitForSelector('#phero-injection-banner-host', { state: 'attached', timeout: 15000 }).catch(() => {});
      await tab1.waitForTimeout(1500);

      // Assert neither tab is stuck on "Preparing Claude…"
      for (const tab of [tab1, tab2]) {
        const text = await tab.evaluate(() => {
          const host = document.getElementById('phero-injection-banner-host');
          return host?.shadowRoot?.textContent || host?.textContent || '';
        });
        expect(text).not.toContain('Preparing Claude…');
      }
    } finally {
      await close();
    }
  });

  test('captures 5,000 messages on mock ChatGPT with bounded main-thread blocking and memory', async () => {
    const all = makeMessages(5000);
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://chatgpt.com/c/perf-5000') {
          return { body: buildChatGptApiPageHtml({ title: 'Perf 5000' }) };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: { accessToken: 'tok-perf' } };
        }
        if (url.startsWith('https://chatgpt.com/backend-api/conversations/perf-5000')) {
          const parsed = new URL(url);
          const before = parsed.searchParams.get('before');
          const endIdx = before ? Number(before.slice(2)) : all.length;
          const startIdx = Math.max(0, endIdx - 100);
          return {
            contentType: 'application/json',
            body: {
              conversation_id: 'perf-5000',
              title: 'Perf 5000',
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
      await page.goto('https://chatgpt.com/c/perf-5000');
      await page.waitForSelector('#phero-floating-host', { state: 'attached', timeout: 10000 });

      await page.evaluate(() => {
        window.__longTasks = [];
        window.__heapBefore = performance.memory?.usedJSHeapSize || 0;
        if (typeof PerformanceObserver === 'function') {
          try {
            const po = new PerformanceObserver(list => {
              for (const entry of list.getEntries()) {
                window.__longTasks.push(entry.duration);
              }
            });
            po.observe({ type: 'longtask', buffered: true });
          } catch {}
        }
      });

      const res = await serviceWorker.evaluate(async () => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find(t => t.url && t.url.includes('/c/perf-5000'));
        return chrome.tabs.sendMessage(target.id, {
          type: 'PHERO_CAPTURE_CONVERSATION',
          destinationProvider: 'claude'
        });
      });

      expect(res.success).toBe(true);
      expect(res.summary.completeness).toBe('COMPLETE');
      expect(res.summary.stats.messages).toBe(5000);

      const metrics = await page.evaluate(() => ({
        longTasks: window.__longTasks || [],
        heapDelta: performance.memory ? performance.memory.usedJSHeapSize - window.__heapBefore : 0
      }));
      const maxTask = metrics.longTasks.length > 0 ? Math.max(...metrics.longTasks) : 0;
      expect(maxTask, `Long tasks recorded: ${JSON.stringify(metrics.longTasks)}`).toBeLessThan(250);
      expect(metrics.heapDelta).toBeLessThan(120 * 1024 * 1024);
    } finally {
      await close();
    }
  });
});
