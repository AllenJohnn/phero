import { test, expect } from '@playwright/test';
import {
  launchExtensionContext,
  installProviderRoutes,
  triggerFloatingPillHandoff,
  ensureMockDestinationLoaded
} from './extension-harness.js';
import { buildChatGptApiPageHtml, buildDestinationMockPageHtml } from './mock-pages.js';

const ALLOWED_HOSTS = new Set([
  'chatgpt.com',
  'chat.openai.com',
  'claude.ai',
  'gemini.google.com'
]);

test('privacy: zero requests go to any third-party host during a full handoff', async () => {
  const seenHosts = new Set();
  const unexpectedHosts = [];
  const { context, close } = await launchExtensionContext();
  try {
    await installProviderRoutes(context, url => {
      try {
        const host = new URL(url).hostname;
        seenHosts.add(host);
        if (!ALLOWED_HOSTS.has(host)) {
          unexpectedHosts.push(url);
        }
      } catch {}

      if (url === 'https://chatgpt.com/c/privacy-check') {
        return { body: buildChatGptApiPageHtml({ title: 'Privacy Check' }) };
      }
      if (url === 'https://chatgpt.com/api/auth/session') {
        return { contentType: 'application/json', body: { accessToken: 'tok-priv' } };
      }
      if (url.startsWith('https://chatgpt.com/backend-api/conversations/privacy-check')) {
        return {
          contentType: 'application/json',
          body: {
            title: 'Privacy Check',
            current_node: 'p-2',
            page_info: { has_previous_page: false, start_cursor: null },
            messages: [
              { id: 'p-1', parent: null, create_time: 1730000001, author: { role: 'user' }, content: { content_type: 'text', parts: ['Hello privacy check'] } },
              { id: 'p-2', parent: 'p-1', create_time: 1730000002, author: { role: 'assistant' }, content: { content_type: 'text', parts: ['All local!'] } }
            ]
          }
        };
      }
      if (url.startsWith('https://claude.ai/new')) {
        return { body: buildDestinationMockPageHtml({ provider: 'claude', attachMode: 'input' }) };
      }
      return { status: 404, body: '' };
    });

    const sourcePage = await context.newPage();
    await sourcePage.goto('https://chatgpt.com/c/privacy-check');

    const destPromise = context.waitForEvent('page', { timeout: 20000 });
    await triggerFloatingPillHandoff(sourcePage, 'Claude');
    const destPage = await destPromise;
    await ensureMockDestinationLoaded(destPage, 'https://claude.ai/new');

    await destPage.waitForFunction(
      () => (document.getElementById('phero-injection-banner-host')?.shadowRoot?.textContent || '')
        .includes('Conversation file attached'),
      null,
      { timeout: 15000 }
    );

    expect(unexpectedHosts).toEqual([]);
    expect(seenHosts.has('chatgpt.com')).toBe(true);
    expect(seenHosts.has('claude.ai')).toBe(true);
  } finally {
    await close();
  }
});

test('network isolation: blocks unrouted non-local hosts in pages and extension service worker', async () => {
  const harness = await launchExtensionContext();
  const { context, serviceWorker, unroutedRequests, escapedRequests, close } = harness;
  try {
    // Attempt an unrouted page fetch to an external host (aborted by default route + host-resolver-rules)
    const page = await context.newPage();
    const pageFetchFailed = await page.evaluate(async () => {
      try {
        await fetch('https://example.invalid/ping');
        return false;
      } catch {
        return true;
      }
    });
    expect(pageFetchFailed).toBe(true);
    expect(unroutedRequests.some(r => r.url.includes('example.invalid'))).toBe(true);

    // Attempt a fetch directly from the extension service worker (not intercepted by context.route, blocked by MAP * ~NOTFOUND)
    const swBlocked = await serviceWorker.evaluate(async () => {
      const results = [];
      for (const target of ['https://chatgpt.com/robots.txt', 'https://gemini.google.com/robots.txt', 'https://example.org/']) {
        try {
          await fetch(target);
          results.push({ target, blocked: false });
        } catch {
          results.push({ target, blocked: true });
        }
      }
      return results;
    });
    for (const r of swBlocked) {
      expect(r.blocked, `Expected service worker request to ${r.target} to be blocked`).toBe(true);
    }

    expect(escapedRequests).toEqual([]);
  } finally {
    await close();
  }
});
