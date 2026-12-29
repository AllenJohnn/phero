import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { launchExtensionContext, installProviderRoutes } from './extension-harness.js';
import { buildChatGptApiPageHtml } from './mock-pages.js';

const CONV_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

function buildRealAccount632Fixture() {
  const raw = [];
  let t = 1730000000;
  let u = 0; let a = 0; let tc = 0; let tl = 0; let h = 0;
  let anomalyCount = 0;

  while (raw.length < 632) {
    if (u < 131) {
      t += 10;
      raw.push({
        id: `u-${u}`,
        create_time: t,
        author: { role: 'user' },
        content: { content_type: 'text', parts: [`User turn ${u}`] }
      });
      u++;
    }
    if (tc < 64 && raw.length < 632) {
      t += 1;
      raw.push({
        id: `tc-${tc}`,
        create_time: t,
        recipient: 'python',
        author: { role: 'assistant' },
        content: { content_type: 'code', text: `print(${tc})` }
      });
      tc++;
    }
    if (tl < 249 && raw.length < 632) {
      const burst = Math.min(tl < 192 ? 2 : 1, 249 - tl, 632 - raw.length);
      for (let k = 0; k < burst; k++) {
        t += 1;
        raw.push({
          id: `tool-${tl}`,
          create_time: t,
          author: { role: 'tool' },
          content: { content_type: 'execution_output', text: `out ${tl}` }
        });
        tl++;
      }
    }
    if (a < 163 && raw.length < 632) {
      if (anomalyCount < 20 && a > 0 && a % 5 === 0) {
        t -= 4;
        anomalyCount++;
      } else {
        t += 8;
      }
      raw.push({
        id: `a-${a}`,
        create_time: t,
        author: { role: 'assistant' },
        content: { content_type: 'text', parts: [`Assistant turn ${a}`] }
      });
      a++;
    }
    const othersRemaining = (u < 131) || (tc < 64) || (tl < 249) || (a < 163);
    if (h < 25 && raw.length < 632 && (!othersRemaining || raw.length % 20 > 15)) {
      t += 1;
      raw.push({
        id: `h-${h}`,
        create_time: t,
        author: { role: 'user' },
        metadata: { is_visually_hidden_from_conversation: true },
        content: { content_type: 'text', parts: [`hidden ${h}`] }
      });
      h++;
    }
  }
  return raw;
}

test.describe('v0.7.2: Fast path, interleaved .md order, non-null live report, and hanging endpoints', () => {
  test('captures 632-raw fixture in < 6 s without hitting hanging legacy or settling DOM, and exports interleaved .md', async () => {
    const raw = buildRealAccount632Fixture();
    const pNewest = raw.slice(326, 632);
    const pMiddle = raw.slice(139, 326);
    const pOldest = raw.slice(0, 139);
    let legacyCalls = 0;

    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, async url => {
        if (url === `https://chatgpt.com/c/${CONV_ID}`) {
          return { body: buildChatGptApiPageHtml({ title: 'Real 632 E2E' }) };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: { accessToken: 'tok-v072-e2e' } };
        }
        if (url.startsWith(`https://chatgpt.com/backend-api/conversation/${CONV_ID}`)) {
          legacyCalls++;
          // Simulate legacy endpoint that NEVER responds
          await new Promise(() => {});
        }
        if (url.startsWith(`https://chatgpt.com/backend-api/conversations/${CONV_ID}`)) {
          const parsed = new URL(url);
          const before = parsed.searchParams.get('before');
          const slice = !before ? pNewest : before === 'cur-mid' ? pMiddle : pOldest;
          const hasPrev = !before ? true : before === 'cur-mid' ? true : false;
          const nextCur = !before ? 'cur-mid' : before === 'cur-mid' ? 'cur-old' : null;
          return {
            contentType: 'application/json',
            body: {
              conversation_id: CONV_ID,
              title: 'Real 632 E2E',
              current_node: raw[raw.length - 1].id,
              messages: slice,
              page_info: { has_previous_page: hasPrev, start_cursor: nextCur }
            }
          };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      await page.goto(`https://chatgpt.com/c/${CONV_ID}`);
      await page.waitForSelector('#phero-floating-host', { state: 'attached', timeout: 10000 });

      // Simulate DOM that never settles (continuously toggling an attribute)
      await page.evaluate(() => {
        let tick = 0;
        window.__pheroChaosTimer = setInterval(() => {
          document.body.setAttribute('data-mutation-tick', String(++tick));
        }, 50);
      });

      const t0 = Date.now();
      const captureRes = await serviceWorker.evaluate(async (convId) => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find(t => t.url && t.url.includes(`/c/${convId}`));
        return chrome.tabs.sendMessage(target.id, {
          type: 'PHERO_CAPTURE_CONVERSATION',
          destinationProvider: 'claude'
        });
      }, CONV_ID);
      const elapsedMs = Date.now() - t0;

      expect(captureRes.success).toBe(true);
      expect(elapsedMs).toBeLessThan(6000);
      expect(legacyCalls).toBe(0);

      const summary = captureRes.summary;
      expect(summary.completeness).toBe('COMPLETE');
      expect(summary.verificationLevel).toMatch(/Standard/i);
      expect(summary.roleCounts.shownTurns).toBe(294);
      expect(summary.roleCounts.toolCalls).toBe(64);
      expect(summary.roleCounts.totalRaw).toBe(632);
      expect(summary.stats.messages).toBe(294);

      // Live report is NEVER null
      const statusRes = await serviceWorker.evaluate(async (convId) => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find(t => t.url && t.url.includes(`/c/${convId}`));
        return chrome.tabs.sendMessage(target.id, { type: 'PHERO_GET_CAPTURE_STATUS' });
      }, CONV_ID);
      expect(statusRes.liveReport).not.toBeNull();
      expect(statusRes.liveReport.pageLog.length).toBe(3);
      expect(statusRes.liveReport.v2PayloadKeys?.oldestMessageKeys).toContain('id');

      // Export actual .md via extension and verify exact interleaved order + front matter counts
      const downloadPromise = page.waitForEvent('download', { timeout: 10000 });
      const exportRes = await serviceWorker.evaluate(async (convId) => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find(t => t.url && t.url.includes(`/c/${convId}`));
        return chrome.tabs.sendMessage(target.id, { type: 'PHERO_EXPORT_MD', useCached: true });
      }, CONV_ID);
      expect(exportRes.success).toBe(true);
      const download = await downloadPromise;
      const dlPath = await download.path();
      const mdContent = await fs.readFile(dlPath, 'utf8');

      expect(mdContent).toContain('counts: {total:632,shown:294,visible:294,user:131,assistant:163,tool_calls:64,tool:249,hidden:25,system:0,other:0}');
      const headings = [...mdContent.matchAll(/^## \d+\. (User|Assistant)$/gm)].map(m => m[1]);
      expect(headings.length).toBe(294);
      expect(headings.slice(0, 6)).toEqual(['User', 'Assistant', 'User', 'Assistant', 'User', 'Assistant']);

      // Optional Deep verify against hanging legacy cancels cleanly without altering captured content
      const dvPromise = serviceWorker.evaluate(async (convId) => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find(t => t.url && t.url.includes(`/c/${convId}`));
        return chrome.tabs.sendMessage(target.id, { type: 'PHERO_DEEP_VERIFY' });
      }, CONV_ID);
      await page.waitForTimeout(150);
      await serviceWorker.evaluate(async (convId) => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find(t => t.url && t.url.includes(`/c/${convId}`));
        return chrome.tabs.sendMessage(target.id, { type: 'PHERO_CANCEL_DEEP_VERIFY' });
      }, CONV_ID);
      const dvRes = await dvPromise;
      expect(dvRes.result?.status).toBe('cancelled');

      await page.evaluate(() => clearInterval(window.__pheroChaosTimer));
    } finally {
      await close();
    }
  });
});
