import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchExtensionContext, installProviderRoutes } from './extension-harness.js';
import { buildChatGptApiPageHtml } from './mock-pages.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.resolve(__dirname, '../fixtures/chatgpt-v2-multimodal-loss.json');

test.describe('v0.7.3: Multimodal/non-text placeholders, drop ledger, and unified counts E2E', () => {
  test('captures multimodal v2 fixture through extension and exports .md with ordered placeholders and matching front matter counts', async () => {
    const fixture = JSON.parse(await fs.readFile(fixturePath, 'utf8'));
    const convId = fixture.conversation_id;

    const { context, serviceWorker, close } = await launchExtensionContext();
    try {
      await installProviderRoutes(context, async url => {
        if (url === `https://chatgpt.com/c/${convId}`) {
          return { body: buildChatGptApiPageHtml({ title: fixture.title }) };
        }
        if (url === 'https://chatgpt.com/api/auth/session') {
          return { contentType: 'application/json', body: { accessToken: 'tok-v073-e2e' } };
        }
        if (url.startsWith(`https://chatgpt.com/backend-api/conversations/${convId}`)) {
          return { contentType: 'application/json', body: fixture };
        }
        return { status: 404, body: '' };
      });

      const page = await context.newPage();
      await page.goto(`https://chatgpt.com/c/${convId}`);
      await page.waitForSelector('#phero-floating-host', { state: 'attached', timeout: 10000 });

      const captureRes = await serviceWorker.evaluate(async id => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find(t => t.url && t.url.includes(`/c/${id}`));
        return chrome.tabs.sendMessage(target.id, {
          type: 'PHERO_CAPTURE_CONVERSATION',
          destinationProvider: 'claude'
        });
      }, convId);

      expect(captureRes.success).toBe(true);
      const summary = captureRes.summary;
      expect(summary.completeness).toBe('COMPLETE');
      expect(summary.stats.messages).toBe(15);
      expect(summary.roleCounts.shownTurns).toBe(15);
      expect(summary.roleCounts.visibleTurns).toBe(15);
      expect(summary.roleCounts.empty).toBe(1);
      expect(summary.roleCounts.totalRaw).toBe(20);

      const report = summary.verificationReport;
      expect(report.messageCount).toBe(15);
      expect(report.visibleMessages).toBe(15);
      expect(report.shownMessages).toBe(15);
      expect(report.renderedInMarkdown).toBe(15);
      expect(report.dropLedger).toEqual({
        totalDropped: 1,
        byReason: { empty_text: 1 },
        byContentType: { text: 1 }
      });
      expect(report.contentTypesSeen).toEqual([
        'canvas',
        'code',
        'execution_output',
        'multimodal_text',
        'reasoning_recap',
        'tether_browsing_display',
        'text',
        'thoughts'
      ]);

      const head = report.checks.find(c => c.id === 'HEAD_IS_ROOT');
      const chain = report.checks.find(c => c.id === 'CHAIN_INTEGRITY');
      expect(head?.status).toBe('not_available');
      expect(chain?.status).toBe('not_available');
      expect(head?.detail).toMatch(/not available from this endpoint/i);
      expect(chain?.detail).toMatch(/not available from this endpoint/i);

      // Export actual .md via extension
      const downloadPromise = page.waitForEvent('download', { timeout: 10000 });
      const exportRes = await serviceWorker.evaluate(async id => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find(t => t.url && t.url.includes(`/c/${id}`));
        return chrome.tabs.sendMessage(target.id, { type: 'PHERO_EXPORT_MD', useCached: true });
      }, convId);
      expect(exportRes.success).toBe(true);
      const download = await downloadPromise;
      const dlPath = await download.path();
      const md = await fs.readFile(dlPath, 'utf8');

      expect(md).toContain('counts: {total:20,shown:15,visible:15,user:6,assistant:9,tool_calls:1,tool:1,hidden:1,system:1,empty:1,other:0}');
      expect(md).toContain('Messages: 15 (1 hidden, 1 tool-call, 1 tool, 1 system, 1 empty separate)');
      expect(md).toContain('phero_version: 0.8.1');

      const headings = [...md.matchAll(/^## \d+\. (User|Assistant)$/gm)];
      expect(headings.length).toBe(15);

      expect(md).not.toContain('HIDDEN_INTERNAL_MARKER');
      expect(md).not.toContain('You are a helpful assistant.');
      expect(md).not.toContain("print('toolcall')");

      const markers = [
        'Hello, let us review these assets.',
        '[Reasoning summary: Planning the asset review]',
        '[Reasoning summary: Thought for 4 seconds]',
        'Sure, send the first image or file.',
        '[Image attached]',
        '[Generated image]',
        '[File attached: architecture-spec.pdf]',
        '[File attached]',
        '[Code output omitted: 3 lines]',
        '[Code output omitted]',
        '[Canvas document: Project Plan]',
        'Please annotate this screenshot:',
        '[Audio attached]',
        '[Web browsing output]',
        'All assets reviewed and complete.'
      ];
      let lastPos = -1;
      for (const marker of markers) {
        const idx = md.indexOf(marker, lastPos + 1);
        expect(idx, `expected marker "${marker}" after index ${lastPos}`).toBeGreaterThan(lastPos);
        lastPos = idx;
      }

      // Verify background tab report also stores unified messageCount = 15 (not totalRaw = 20)
      const saved = await serviceWorker.evaluate(async id => {
        const tabs = await chrome.tabs.query({});
        const target = tabs.find(t => t.url && t.url.includes(`/c/${id}`));
        return chrome.runtime.sendMessage({ type: 'PHERO_GET_TAB_REPORT', tabId: target.id }).catch(() => null);
      }, convId);
      if (saved?.meta?.messageCount !== undefined) {
        expect(saved.meta.messageCount).toBe(15);
      }
    } finally {
      await close();
    }
  });
});
