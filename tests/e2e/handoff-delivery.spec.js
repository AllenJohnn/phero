import { test, expect } from '@playwright/test';
import {
  launchExtensionContext,
  installProviderRoutes,
  triggerFloatingPillHandoff,
  ensureMockDestinationLoaded
} from './extension-harness.js';
import {
  buildChatGptApiPageHtml,
  buildDestinationMockPageHtml
} from './mock-pages.js';

function createLargeConversationPayload(targetBytes = 12 * 1024 * 1024) {
  const chunkLine = 'A'.repeat(2000) + ' implementation detail line for stress testing.';
  const msgBody = Array.from({ length: 16 }, () => chunkLine).join('\n'); // ~32.8 KB per msg
  const totalMsgs = Math.ceil(targetBytes / msgBody.length);
  const messages = [];
  for (let i = 0; i < totalMsgs; i++) {
    messages.push({
      id: `big-${i}`,
      parent: i === 0 ? null : `big-${i - 1}`,
      create_time: 1730000000 + i * 5,
      author: { role: i % 2 === 0 ? 'user' : 'assistant' },
      content: {
        content_type: 'text',
        parts: i === 0
          ? ['SENTINEL_12MB_FIRST_MESSAGE']
          : i === totalMsgs - 1
          ? ['FINAL_12MB_REQUEST']
          : [msgBody]
      }
    });
  }
  return {
    title: 'Huge 12MB E2E Conversation',
    current_node: messages[messages.length - 1].id,
    page_info: { has_previous_page: false, start_cursor: null },
    messages
  };
}

test.describe('Large file handoff & destination attach flows (E2E)', () => {
  test('transfers a ~12 MB conversation as multi-part .md via chunked IDB with tiny session storage and attaches in Claude', async () => {
    const bigPayload = createLargeConversationPayload(12 * 1024 * 1024);
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://chatgpt.com/c/huge-12mb') {
          return { body: buildChatGptApiPageHtml({ title: 'Huge 12MB Thread' }) };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: { accessToken: 'tok-e2e' } };
        }
        if (url.startsWith('https://chatgpt.com/backend-api/conversations/huge-12mb')) {
          return { contentType: 'application/json', body: bigPayload };
        }
        if (url.startsWith('https://claude.ai/new')) {
          return { body: buildDestinationMockPageHtml({ provider: 'claude', attachMode: 'input' }) };
        }
        return { status: 404, body: '' };
      });

      const sourcePage = await context.newPage();
      await sourcePage.goto('https://chatgpt.com/c/huge-12mb');

      const destPagePromise = context.waitForEvent('page', { timeout: 25000 });
      await triggerFloatingPillHandoff(sourcePage, 'Claude');
      const destPage = await destPagePromise;
      await ensureMockDestinationLoaded(destPage, 'https://claude.ai/new');

      await destPage.waitForFunction(
        () => (window.__PHERO_DEST_STATE__?.attachedFiles?.length || 0) >= 2 &&
          (document.querySelector('.ProseMirror')?.textContent || '').includes('FINAL_12MB_REQUEST') &&
          (document.getElementById('phero-injection-banner-host')?.shadowRoot?.textContent || '').includes('Conversation file attached'),
        null,
        { timeout: 25000 }
      );

      const destResult = await destPage.evaluate(() => ({
        files: window.__PHERO_DEST_STATE__.attachedFiles,
        sendClicked: window.__PHERO_DEST_STATE__.sendClicked,
        composerText: document.querySelector('.ProseMirror')?.textContent || ''
      }));

      expect(destResult.files.length).toBeGreaterThanOrEqual(7); // ~12MB / 1.5MB parts
      expect(destResult.files[0].name).toMatch(/part-01-of-/);
      expect(destResult.composerText).toContain('Read all attached parts in order completely');
      expect(destResult.sendClicked).toBe(false);

      await expect.poll(async () => {
        const all = await serviceWorker.evaluate(async () => chrome.storage.session.get(null));
        return Object.keys(all).filter(k => k.includes('handoff')).length;
      }, { timeout: 5000 }).toBe(0);
    } finally {
      await close();
    }
  });

  for (const attachMode of ['input', 'paste', 'drop', 'none']) {
    test(`delivers .md attachment via "${attachMode}" mode cleanly and isolates unrelated tabs`, async () => {
      const smallChat = createLargeConversationPayload(150 * 1024); // ~150 KB -> forces .md attachment (> 60k chars)
      const { context, serviceWorker, close } = await launchExtensionContext();
      try {
        await installProviderRoutes(context, url => {
          if (url === `https://chatgpt.com/c/attach-${attachMode}`) {
            return { body: buildChatGptApiPageHtml({ title: `Attach ${attachMode}` }) };
          }
          if (url === 'https://chatgpt.com/api/auth/session') {
            return { contentType: 'application/json', body: { accessToken: 'tok-e2e' } };
          }
          if (url.startsWith(`https://chatgpt.com/backend-api/conversations/attach-${attachMode}`)) {
            return { contentType: 'application/json', body: smallChat };
          }
          if (url.startsWith('https://claude.ai/new')) {
            return { body: buildDestinationMockPageHtml({ provider: 'claude', attachMode }) };
          }
          return { status: 404, body: '' };
        });

        const sourcePage = await context.newPage();
        sourcePage.on('pageerror', e => console.log('[SRC PAGEERR]', e));
        await sourcePage.goto(`https://chatgpt.com/c/attach-${attachMode}`);

        const destPagePromise = context.waitForEvent('page', { timeout: 20000 });
        await triggerFloatingPillHandoff(sourcePage, 'Claude');
        const destPage = await destPagePromise;
        await ensureMockDestinationLoaded(destPage, 'https://claude.ai/new');

        if (attachMode === 'none') {
          await destPage.waitForSelector('#phero-injection-banner-host', { timeout: 15000 });
          await destPage.waitForFunction(
            () => (document.getElementById('phero-injection-banner-host')?.shadowRoot?.textContent || '')
              .includes('Files were sent to Claude'),
            null,
            { timeout: 25000 }
          );
          const bannerText = await destPage.evaluate(
            () => document.getElementById('phero-injection-banner-host')?.shadowRoot?.textContent || ''
          );
          expect(bannerText).toContain('Files were sent to Claude');
          expect(bannerText).toContain('press send');
        } else {
          await destPage.waitForFunction(
            () => (window.__PHERO_DEST_STATE__?.attachedFiles?.length || 0) >= 1,
            null,
            { timeout: 15000 }
          );
          const methodUsed = await destPage.evaluate(() => window.__PHERO_DEST_STATE__.methodUsed);
          expect(methodUsed).toBe(attachMode);
        }

        const composerText = await destPage.locator('.ProseMirror').textContent();
        expect(composerText).toContain('FINAL_12MB_REQUEST');
        expect(await destPage.evaluate(() => window.__PHERO_DEST_STATE__.sendClicked)).toBe(false);

        // Wrong-tab isolation + clear-after-consume: a second unrelated claude.ai tab must stay clean
        const secondTab = await context.newPage();
        await secondTab.goto('https://claude.ai/new');
        await secondTab.waitForTimeout(1000);
        const secondComposer = await secondTab.locator('.ProseMirror').textContent();
        const secondFiles = await secondTab.evaluate(() => window.__PHERO_DEST_STATE__.attachedFiles.length);
        expect(secondComposer.trim()).toBe('');
        expect(secondFiles).toBe(0);
      } finally {
        await close();
      }
    });
  }

  test('replaces loading banner with warning banner and fallback download/copy when chunk retrieval fails in file mode', async () => {
    const smallChat = createLargeConversationPayload(150 * 1024);
    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, url => {
        if (url === 'https://chatgpt.com/c/chunk-fail') {
          return { body: buildChatGptApiPageHtml({ title: 'Chunk Fail E2E' }) };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: { accessToken: 'tok-e2e' } };
        }
        if (url.startsWith('https://chatgpt.com/backend-api/conversations/chunk-fail')) {
          return { contentType: 'application/json', body: smallChat };
        }
        if (url.startsWith('https://claude.ai/new')) {
          return { body: buildDestinationMockPageHtml({ provider: 'claude', attachMode: 'input' }) };
        }
        return { status: 404, body: '' };
      });

      const sourcePage = await context.newPage();
      await sourcePage.goto('https://chatgpt.com/c/chunk-fail');

      // Delete IndexedDB chunks right when the destination tab opens so
      // PHERO_GET_PENDING_HANDOFF succeeds (showing "Preparing Claude…")
      // while PHERO_GET_HANDOFF_CHUNK returns null.
      const destPagePromise = context.waitForEvent('page', { timeout: 20000 });
      await triggerFloatingPillHandoff(sourcePage, 'Claude');
      const destPage = await destPagePromise;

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

      await ensureMockDestinationLoaded(destPage, 'https://claude.ai/new');

      // Banner must NOT remain stuck on "Preparing Claude…"
      await destPage.waitForSelector('#phero-injection-banner-host', { timeout: 15000 });
      await destPage.waitForFunction(
        () => {
          const text = document.getElementById('phero-injection-banner-host')?.shadowRoot?.textContent || '';
          return text.length > 0 && !text.includes('Preparing Claude');
        },
        null,
        { timeout: 8000 }
      );

      const bannerText = await destPage.evaluate(
        () => document.getElementById('phero-injection-banner-host')?.shadowRoot?.textContent || ''
      );
      expect(bannerText).not.toContain('Preparing Claude');
      expect(bannerText).toMatch(/Copy|Download|fallback|could/i);
    } finally {
      await close();
    }
  });
});
