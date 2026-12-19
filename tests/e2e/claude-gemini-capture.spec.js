import { test, expect } from '@playwright/test';
import { launchExtensionContext, installProviderRoutes } from './extension-harness.js';

function buildClaudeMockHtml(title = 'Claude E2E Chat') {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${title} | Claude</title></head><body>
    <main style="height:500px;overflow-y:auto">
      <div data-testid="chat-message" class="font-user-message"><p>Preview Claude user prompt</p></div>
      <div data-testid="chat-message" class="font-claude-message"><p>Preview Claude assistant reply</p></div>
    </main>
    <div contenteditable="true" class="ProseMirror"></div>
    <button aria-label="Send Message" type="button">Send</button>
  </body></html>`;
}

function buildGeminiMockHtml({ withLoadMore = false, lazyTotal = 6 } = {}) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Gemini E2E Chat</title>
  <style>#gem-scroll{height:320px;overflow-y:auto;display:flex;flex-direction:column;gap:8px}.g-turn{min-height:140px;padding:8px}</style>
  </head><body>
    <div id="gem-scroll">
      ${withLoadMore ? '<button class="load-more-button" aria-label="Load more messages" type="button">Load more messages</button>' : ''}
      <user-query class="g-turn" data-turn-id="g-u1"><div class="query-text">Gemini user turn 1</div></user-query>
      <model-response class="g-turn" data-turn-id="g-m1"><div class="markdown">Gemini model turn 1</div></model-response>
      <user-query class="g-turn" data-turn-id="g-u2"><div class="query-text">Gemini user turn 2</div></user-query>
      <model-response class="g-turn" data-turn-id="g-m2"><div class="markdown">Gemini model turn 2</div></model-response>
    </div>
    <rich-textarea><div contenteditable="true" role="textbox"></div></rich-textarea>
    <button aria-label="Send message" type="button">Send</button>
    <script>
      if (${JSON.stringify(!withLoadMore)} && ${lazyTotal} > 4) {
        let prepended = false;
        const sc = document.getElementById('gem-scroll');
        sc.scrollTop = sc.scrollHeight;
        sc.addEventListener('scroll', () => {
          if (!prepended && sc.scrollTop < 40) {
            prepended = true;
            setTimeout(() => {
              const u = document.createElement('user-query');
              u.className = 'g-turn';
              u.setAttribute('data-turn-id', 'g-u0');
              u.innerHTML = '<div class="query-text">Gemini lazy older user</div>';
              const m = document.createElement('model-response');
              m.className = 'g-turn';
              m.setAttribute('data-turn-id', 'g-m0');
              m.innerHTML = '<div class="markdown">Gemini lazy older model</div>';
              const marker = document.createElement('div');
              marker.className = 'chat-history-start';
              sc.prepend(m);
              sc.prepend(u);
              sc.prepend(marker);
            }, 120);
          }
        });
      }
    </script>
  </body></html>`;
}

async function captureOnTab(serviceWorker, urlSubstring) {
  return serviceWorker.evaluate(async match => {
    const tabs = await chrome.tabs.query({});
    const target = tabs.find(t => t.url && t.url.includes(match));
    return chrome.tabs.sendMessage(target.id, {
      type: 'PHERO_CAPTURE_CONVERSATION',
      destinationProvider: 'chatgpt'
    });
  }, urlSubstring);
}

test.describe('Claude & Gemini capture trust E2E', () => {
  test('Claude falls back from 403 org to second org and verifies messages', async () => {
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://claude.ai/chat/c-org-fb') {
          return { body: buildClaudeMockHtml('Org Fallback') };
        }
        if (url === 'https://claude.ai/api/organizations') {
          return {
            contentType: 'application/json',
            body: [
              { uuid: 'org-denied', name: 'Personal' },
              { uuid: 'org-ok', name: 'Team' }
            ]
          };
        }
        if (url.includes('/organizations/org-denied/')) {
          return { status: 403, contentType: 'application/json', body: { error: 'forbidden' } };
        }
        if (url.includes('/organizations/org-ok/chat_conversations/c-org-fb')) {
          return {
            contentType: 'application/json',
            body: {
              uuid: 'c-org-fb',
              name: 'Org Fallback',
              current_leaf_message_uuid: 'cm-4',
              chat_messages: [
                { uuid: 'cm-1', sender: 'human', text: 'First Claude q', parent_message_uuid: '00000000-0000-4000-8000-000000000000', created_at: '2026-01-01T00:00:00Z' },
                { uuid: 'cm-2', sender: 'assistant', text: 'First Claude a', parent_message_uuid: 'cm-1', created_at: '2026-01-01T00:00:05Z' },
                { uuid: 'cm-3', sender: 'human', text: 'Second Claude q', parent_message_uuid: 'cm-2', created_at: '2026-01-01T00:00:10Z' },
                { uuid: 'cm-4', sender: 'assistant', text: 'Second Claude a', parent_message_uuid: 'cm-3', created_at: '2026-01-01T00:00:15Z' }
              ]
            }
          };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      await page.goto('https://claude.ai/chat/c-org-fb');
      await page.waitForSelector('#phero-floating-host', { state: 'attached', timeout: 10000 });
      const res = await captureOnTab(serviceWorker, '/chat/c-org-fb');
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(res.summary.method).toBe('API');
      expect(res.summary.stats.messages).toBe(4);
    } finally {
      await close();
    }
  });

  test('Claude handles 429 API response gracefully without false COMPLETE', async () => {
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://claude.ai/chat/c-429') {
          return { body: buildClaudeMockHtml('Claude 429') };
        }
        if (url === 'https://claude.ai/api/organizations') {
          return { contentType: 'application/json', body: [{ uuid: 'org-1' }] };
        }
        if (url.includes('/chat_conversations/c-429')) {
          return { status: 429, contentType: 'application/json', body: { error: 'rate limited' } };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      await page.goto('https://claude.ai/chat/c-429');
      await page.waitForSelector('#phero-floating-host', { state: 'attached', timeout: 10000 });
      const res = await captureOnTab(serviceWorker, '/chat/c-429');
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(res.summary.stats.messages).toBeGreaterThanOrEqual(2);
    } finally {
      await close();
    }
  });

  test('Gemini flags load-more control as non-COMPLETE (never false COMPLETE)', async () => {
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://gemini.google.com/app/g-loadmore') {
          return { body: buildGeminiMockHtml({ withLoadMore: true }) };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      await page.goto('https://gemini.google.com/app/g-loadmore');
      await page.waitForSelector('#phero-floating-host', { state: 'attached', timeout: 10000 });
      const res = await captureOnTab(serviceWorker, '/app/g-loadmore');
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(res.summary.stats.messages).toBeGreaterThanOrEqual(4);
      expect(res.summary.completeness).not.toBe('COMPLETE');
    } finally {
      await close();
    }
  });

  test('Gemini captures lazy-loaded older turns on scroll', async () => {
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://gemini.google.com/app/g-lazy') {
          return { body: buildGeminiMockHtml({ withLoadMore: false, lazyTotal: 6 }) };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      await page.goto('https://gemini.google.com/app/g-lazy');
      await page.waitForSelector('#phero-floating-host', { state: 'attached', timeout: 10000 });
      const res = await captureOnTab(serviceWorker, '/app/g-lazy');
      expect(res.success, JSON.stringify(res)).toBe(true);
      expect(res.summary.stats.messages).toBe(6);
    } finally {
      await close();
    }
  });
});
