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
