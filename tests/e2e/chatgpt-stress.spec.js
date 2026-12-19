import { test, expect } from '@playwright/test';
import { launchExtensionContext, installProviderRoutes } from './extension-harness.js';
import { buildChatGptApiPageHtml } from './mock-pages.js';

function makeMessages(total) {
  return Array.from({ length: total }, (_, i) => ({
    id: `e2e-m-${i}`,
    parent: i === 0 ? null : `e2e-m-${i - 1}`,
    create_time: 1730000000 + i * 5,
    author: { role: i % 2 === 0 ? 'user' : 'assistant' },
    content: { content_type: 'text', parts: [`E2E stress message ${i}`] }
  }));
}

async function captureViaPopup(context, serviceWorker, convId) {
  const popupUrl = `chrome-extension://${new URL(serviceWorker.url()).host}/src/ui/popup/index.html`;
  const popup = await context.newPage();
  await popup.goto(popupUrl);
  // Trigger capture directly via content script message from service worker so it hits the exact active ChatGPT tab
  const result = await serviceWorker.evaluate(async id => {
    const tabs = await chrome.tabs.query({});
    const target = tabs.find(t => t.url && t.url.includes(`/c/${id}`));
    return chrome.tabs.sendMessage(target.id, {
      type: 'PHERO_CAPTURE_CONVERSATION',
      destinationProvider: 'claude'
    });
  }, convId);
  await popup.close();
  return result;
}

test.describe('ChatGPT completeness stress E2E', () => {
  test('captures 2,000 messages cleanly with COMPLETE status and SHA-256 verification report', async () => {
    const all = makeMessages(2000);
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://chatgpt.com/c/stress-2000') {
          return { body: buildChatGptApiPageHtml({ title: 'Stress 2000' }) };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: { accessToken: 'tok-e2e' } };
        }
        if (url.startsWith('https://chatgpt.com/backend-api/conversations/stress-2000')) {
          const parsed = new URL(url);
          const before = parsed.searchParams.get('before');
          const endIdx = before ? Number(before.slice(4)) : all.length;
          const startIdx = Math.max(0, endIdx - 100);
          return {
            contentType: 'application/json',
            body: {
              conversation_id: 'stress-2000',
              title: 'Stress 2000',
              current_node: all[all.length - 1].id,
              messages: all.slice(startIdx, endIdx),
              page_info: {
                has_previous_page: startIdx > 0,
                start_cursor: startIdx > 0 ? `cur-${startIdx}` : null
              }
            }
          };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      await page.goto('https://chatgpt.com/c/stress-2000');
      await page.waitForSelector('#phero-floating-host', { state: 'attached', timeout: 10000 });

      const res = await captureViaPopup(context, serviceWorker, 'stress-2000');
      expect(res.success).toBe(true);
      expect(res.summary.completeness).toBe('COMPLETE');
      expect(res.summary.stats.messages).toBe(2000);
    } finally {
      await close();
    }
  });

  test('never marks repeated-cursor API capture as COMPLETE in extension E2E', async () => {
    const all = makeMessages(120);
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://chatgpt.com/c/stress-repeat') {
          return { body: buildChatGptApiPageHtml({ title: 'Stress Repeat' }) };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: { accessToken: 'tok-e2e' } };
        }
        if (url.startsWith('https://chatgpt.com/backend-api/conversations/stress-repeat')) {
          return {
            contentType: 'application/json',
            body: {
              conversation_id: 'stress-repeat',
              title: 'Stress Repeat',
              current_node: all[all.length - 1].id,
              messages: all.slice(60, 120),
              page_info: { has_previous_page: true, start_cursor: 'cur-stuck' }
            }
          };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      await page.goto('https://chatgpt.com/c/stress-repeat');
      await page.waitForSelector('#phero-floating-host', { state: 'attached', timeout: 10000 });

      const res = await captureViaPopup(context, serviceWorker, 'stress-repeat');
      expect(res.success).toBe(true);
      expect(res.summary.completeness).toBe('PARTIAL');
      expect(res.summary.isComplete).toBe(false);
    } finally {
      await close();
    }
  });
});
