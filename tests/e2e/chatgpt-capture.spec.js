import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { launchExtensionContext, installProviderRoutes } from './extension-harness.js';
import { buildChatGptApiPageHtml, buildChatGptDomPageHtml } from './mock-pages.js';

function createPaginatedChatGptDataset(total = 1500) {
  const messages = [];
  for (let i = 0; i < total; i++) {
    const id = `msg-${String(i).padStart(4, '0')}`;
    const parent = i === 0 ? null : `msg-${String(i - 1).padStart(4, '0')}`;
    const role = i % 2 === 0 ? 'user' : 'assistant';
    let text;
    if (i === 0) {
      text = 'SENTINEL_FIRST_MESSAGE_0000';
    } else if (role === 'user' && i % 4 === 0) {
      text = 'continue';
    } else if (i === total - 1) {
      text = 'FINAL_LAST_MESSAGE_1499';
    } else {
      text = `Turn ${i} content payload`;
    }
    messages.push({
      id,
      parent,
      author: { role },
      create_time: 1700000000 + i,
      content: { content_type: 'text', parts: [text] }
    });
  }
  return messages;
}

async function sendTabMessageFromSw(serviceWorker, urlSubstring, payload) {
  return serviceWorker.evaluate(
    async ({ substr, msg }) => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find(t => (t.url || '').includes(substr));
      if (!tab?.id) throw new Error(`Tab matching ${substr} not found`);
      return await chrome.tabs.sendMessage(tab.id, msg);
    },
    { substr: urlSubstring, msg: payload }
  );
}

test.describe('ChatGPT capture E2E (extension in Chromium)', () => {
  test('captures 1,500-message paginated API chat and exports ordered .md file', async () => {
    const dataset = createPaginatedChatGptDataset(1500);
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://chatgpt.com/c/paginated-1500') {
          return { body: buildChatGptApiPageHtml({ title: '1500 Message Thread' }) };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return {
            contentType: 'application/json',
            body: { accessToken: 'mock-session-token-e2e' }
          };
        }
        if (url.startsWith('https://chatgpt.com/backend-api/conversations/paginated-1500')) {
          const parsedUrl = new URL(url);
          const before = parsedUrl.searchParams.get('before');
          const limit = Number(parsedUrl.searchParams.get('num_turns') || 100);
          const endIdx = before ? Number(before) : dataset.length;
          const startIdx = Math.max(0, endIdx - limit);
          const slice = dataset.slice(startIdx, endIdx);
          return {
            contentType: 'application/json',
            body: {
              title: '1500 Message Thread',
              current_node: dataset[dataset.length - 1].id,
              page_info: {
                has_previous_page: startIdx > 0,
                start_cursor: String(startIdx)
              },
              messages: slice
            }
          };
        }
        return { status: 404, body: 'not found' };
      });

      const page = await context.newPage();
      await page.goto('https://chatgpt.com/c/paginated-1500');
      await page.locator('#phero-floating-host').waitFor({ state: 'attached', timeout: 10000 });

      const captureRes = await sendTabMessageFromSw(serviceWorker, 'paginated-1500', {
        type: 'PHERO_CAPTURE_CONVERSATION',
        destinationProvider: 'claude'
      });

      expect(captureRes.success).toBe(true);
      expect(captureRes.summary.method).toBe('API');
      expect(captureRes.summary.completeness).toBe('COMPLETE');
      expect(captureRes.summary.stats.messages).toBe(1500);

      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 15000 }),
        sendTabMessageFromSw(serviceWorker, 'paginated-1500', {
          type: 'PHERO_EXPORT_MD',
          useCached: true
        })
      ]);

      const filePath = await download.path();
      const markdown = fs.readFileSync(filePath, 'utf8');
      expect(markdown).toContain('## 1. User');
      expect(markdown).toContain('SENTINEL_FIRST_MESSAGE_0000');
      expect(markdown).toContain('## 1500. Assistant');
      expect(markdown).toContain('FINAL_LAST_MESSAGE_1499');
      expect(markdown.indexOf('SENTINEL_FIRST_MESSAGE_0000')).toBeLessThan(
        markdown.indexOf('FINAL_LAST_MESSAGE_1499')
      );
      expect(markdown.match(/^continue$/gm)?.length).toBeGreaterThanOrEqual(370);
    } finally {
      await close();
    }
  });

  test('falls back to virtualized DOM scroll and restores original scrollTop', async () => {
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://chatgpt.com/c/dom-virtualized') {
          return {
            body: buildChatGptDomPageHtml({
              mode: 'virtualized',
              totalMessages: 20,
              windowSize: 6,
              stepSize: 4
            })
          };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: {} };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      await page.goto('https://chatgpt.com/c/dom-virtualized');
      await page.locator('#phero-floating-host').waitFor({ state: 'attached', timeout: 10000 });
      await page.waitForTimeout(150);

      const scrollBefore = await page.evaluate(() => document.getElementById('scroller').scrollTop);
      const captureRes = await sendTabMessageFromSw(serviceWorker, 'dom-virtualized', {
        type: 'PHERO_CAPTURE_CONVERSATION',
        destinationProvider: 'claude'
      });
      const scrollAfter = await page.evaluate(() => document.getElementById('scroller').scrollTop);

      expect(captureRes.success).toBe(true);
      expect(captureRes.summary.method).toBe('DOM');
      expect(captureRes.summary.completeness).toBe('COMPLETE');
      expect(captureRes.summary.stats.messages).toBe(20);
      expect(Math.abs(scrollAfter - scrollBefore)).toBeLessThan(120);
    } finally {
      await close();
    }
  });

  test('captures 60/60 messages with 800ms lazy loading and no spinner', async () => {
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://chatgpt.com/c/lazy-no-spinner') {
          return {
            body: buildChatGptDomPageHtml({
              mode: 'lazy_no_spinner',
              totalMessages: 60,
              windowSize: 12,
              stepSize: 12,
              delayMs: 800
            })
          };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: {} };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      await page.goto('https://chatgpt.com/c/lazy-no-spinner');
      await page.locator('#phero-floating-host').waitFor({ state: 'attached', timeout: 10000 });
      await page.waitForTimeout(150);

      const captureRes = await sendTabMessageFromSw(serviceWorker, 'lazy-no-spinner', {
        type: 'PHERO_CAPTURE_CONVERSATION',
        destinationProvider: 'claude'
      });

      expect(captureRes.success).toBe(true);
      expect(captureRes.summary.method).toBe('DOM');
      expect(captureRes.summary.completeness).toBe('COMPLETE');
      expect(captureRes.summary.stats.messages).toBe(60);
    } finally {
      await close();
    }
  });

  test('captures 40/40 messages in column-reverse scroller', async () => {
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://chatgpt.com/c/column-reverse') {
          return {
            body: buildChatGptDomPageHtml({
              mode: 'column_reverse',
              totalMessages: 40,
              windowSize: 10,
              stepSize: 10
            })
          };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: {} };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      await page.goto('https://chatgpt.com/c/column-reverse');
      await page.locator('#phero-floating-host').waitFor({ state: 'attached', timeout: 10000 });
      await page.waitForTimeout(150);

      const captureRes = await sendTabMessageFromSw(serviceWorker, 'column-reverse', {
        type: 'PHERO_CAPTURE_CONVERSATION',
        destinationProvider: 'claude'
      });

      expect(captureRes.success).toBe(true);
      expect(captureRes.summary.method).toBe('DOM');
      expect(captureRes.summary.completeness).toBe('COMPLETE');
      expect(captureRes.summary.stats.messages).toBe(40);
    } finally {
      await close();
    }
  });

  test('preserves all 60 messages including identical repeated "continue" turns without IDs', async () => {
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://chatgpt.com/c/repeated-no-ids') {
          return {
            body: buildChatGptDomPageHtml({
              mode: 'repeated_no_ids',
              totalMessages: 60,
              windowSize: 15,
              stepSize: 10
            })
          };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: {} };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      await page.goto('https://chatgpt.com/c/repeated-no-ids');
      await page.locator('#phero-floating-host').waitFor({ state: 'attached', timeout: 10000 });
      await page.waitForTimeout(150);

      const captureRes = await sendTabMessageFromSw(serviceWorker, 'repeated-no-ids', {
        type: 'PHERO_CAPTURE_CONVERSATION',
        destinationProvider: 'claude'
      });

      expect(captureRes.success).toBe(true);
      expect(captureRes.summary.method).toBe('DOM');
      expect(captureRes.summary.completeness).toBe('COMPLETE');
      expect(captureRes.summary.stats.messages).toBe(60);
    } finally {
      await close();
    }
  });

  test('adapts ChatGPT pagination to renamed cursor key and page_token param', async () => {
    const dataset = createPaginatedChatGptDataset(250);
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://chatgpt.com/c/adaptive-paging') {
          return { body: buildChatGptApiPageHtml({ title: 'Adaptive Paging Thread' }) };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return {
            contentType: 'application/json',
            body: { accessToken: 'mock-adaptive-token' }
          };
        }
        if (url.startsWith('https://chatgpt.com/backend-api/conversations/adaptive-paging')) {
          const parsedUrl = new URL(url);
          const pageToken = parsedUrl.searchParams.get('page_token');
          const hasAnyPagingParam = ['before', 'cursor', 'page_token', 'offset'].some(p => parsedUrl.searchParams.has(p));
          const limit = Number(parsedUrl.searchParams.get('num_turns') || 100);
          const endIdx = !hasAnyPagingParam
            ? dataset.length
            : pageToken !== null
              ? Number(pageToken)
              : dataset.length;
          const startIdx = Math.max(0, endIdx - limit);
          const slice = dataset.slice(startIdx, endIdx);
          return {
            contentType: 'application/json',
            body: {
              title: 'Adaptive Paging Thread',
              current_node: dataset[dataset.length - 1].id,
              page_info: {
                has_prev_page: startIdx > 0,
                previous_page_token: startIdx > 0 ? String(startIdx) : null
              },
              messages: slice
            }
          };
        }
        return { status: 404, body: 'not found' };
      });

      const page = await context.newPage();
      await page.goto('https://chatgpt.com/c/adaptive-paging');
      await page.locator('#phero-floating-host').waitFor({ state: 'attached', timeout: 10000 });

      const captureRes = await sendTabMessageFromSw(serviceWorker, 'adaptive-paging', {
        type: 'PHERO_CAPTURE_CONVERSATION',
        destinationProvider: 'claude'
      });

      expect(captureRes.success).toBe(true);
      expect(captureRes.summary.method).toBe('API');
      expect(captureRes.summary.completeness).toBe('COMPLETE');
      expect(captureRes.summary.stats.messages).toBe(250);
    } finally {
      await close();
    }
  });

  test('does not hang at top after 429 API storm when DOM is seeded and loads nothing older', async () => {
    const apiMessages = Array.from({ length: 12 }, (_, i) => ({
      id: `api-seed-${i}`,
      parent: i === 0 ? 'older-missing-0' : `api-seed-${i - 1}`,
      author: { role: i % 2 === 0 ? 'user' : 'assistant' },
      create_time: 1700000000 + i * 10,
      content: { content_type: 'text', parts: [`Seeded message ${i}`] }
    }));
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://chatgpt.com/c/top-hang-repro') {
          const turnsHtml = apiMessages.slice(0, 4).map((m, idx) => `
            <article data-testid="conversation-turn-${idx + 50}" data-turn-id="turn-mismatch-${idx}">
              <div data-message-id="${m.id}" data-message-author-role="${m.author.role}">
                <div class="markdown"><p>${m.content.parts[0]}</p></div>
              </div>
            </article>
          `).join('\n');
          return {
            body: `<!DOCTYPE html><html><body><main id="scroller" style="height:400px;overflow-y:auto;">${turnsHtml}</main><form><div id="prompt-textarea" contenteditable="true"></div></form></body></html>`
          };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: { accessToken: 'mock-token' } };
        }
        if (url.startsWith('https://chatgpt.com/backend-api/conversations/top-hang-repro')) {
          const parsedUrl = new URL(url);
          if (!parsedUrl.searchParams.has('before') && !parsedUrl.searchParams.has('cursor') && !parsedUrl.searchParams.has('page_token') && !parsedUrl.searchParams.has('offset')) {
            return {
              contentType: 'application/json',
              body: {
                title: 'Top Hang Repro',
                current_node: apiMessages[apiMessages.length - 1].id,
                page_info: { has_previous_page: true, start_cursor: 'page2' },
                messages: apiMessages
              }
            };
          }
          // Return non-retriable repeated page so API stops immediately with 12 msgs and hands off to DOM
          return {
            contentType: 'application/json',
            body: {
              title: 'Top Hang Repro',
              current_node: apiMessages[apiMessages.length - 1].id,
              page_info: { has_previous_page: true, start_cursor: 'page2' },
              messages: apiMessages
            }
          };
        }
        if (url.startsWith('https://chatgpt.com/backend-api/conversation/top-hang-repro')) {
          return { status: 404, contentType: 'application/json', body: { error: 'not found' } };
        }
        return { status: 404, body: 'not found' };
      });

      const page = await context.newPage();
      await page.goto('https://chatgpt.com/c/top-hang-repro');
      await page.locator('#phero-floating-host').waitFor({ state: 'attached', timeout: 10000 });

      // Start capture, let it reach top with countdown, then send Finish Early to verify clean terminal result
      const capturePromise = sendTabMessageFromSw(serviceWorker, 'top-hang-repro', {
        type: 'PHERO_CAPTURE_CONVERSATION',
        destinationProvider: 'claude'
      });

      await page.waitForTimeout(2500);
      await sendTabMessageFromSw(serviceWorker, 'top-hang-repro', {
        type: 'PHERO_FINISH_CAPTURE_EARLY'
      }).catch(() => {});

      const captureRes = await capturePromise;
      expect(captureRes.success).toBe(true);
      expect(captureRes.summary.stats.messages).toBeGreaterThanOrEqual(12);
      expect(captureRes.summary.completeness).toBe('PARTIAL');
      expect(captureRes.summary.reasonCode).toBe('USER_FINISHED_EARLY');
      const boundary = captureRes.summary.verification?.checks?.find(c => c.id === 'API_DOM_BOUNDARY');
      expect(boundary?.status).toBe('pass');
    } finally {
      await close();
    }
  });
});
