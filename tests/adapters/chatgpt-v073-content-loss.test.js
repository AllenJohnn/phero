import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { fetchChatGPTConversationViaApi } from '../../src/adapters/chatgpt/api-client.js';
import { renderConversationToMarkdown } from '../../src/core/context/markdown-renderer.js';
import { CaptureSummaryCard } from '../../src/ui/popup/CaptureSummaryCard.jsx';
import { buildDiagnosticInfo, buildFullTestReport } from '../../src/ui/popup/error-helper.js';

const fixture = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-v2-multimodal-loss.json'), 'utf8')
);
const CONV_ID = fixture.conversation_id;
const PAGE_URL = `https://chatgpt.com/c/${CONV_ID}`;

function makeV2Fetch() {
  return vi.fn(async url => {
    if (url.includes('/api/auth/session')) {
      return { ok: true, status: 200, json: async () => ({ accessToken: 'tok-v073' }) };
    }
    if (url.includes('/backend-api/conversations/')) {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => fixture
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  });
}

describe('v0.7.3 reproduction: non-text and empty v2 turns must not be silently dropped', () => {
  it('renders every user-visible shown turn (text or placeholder) and keeps shownTurns == renderedInMarkdown == messageCount everywhere', async () => {
    const res = await fetchChatGPTConversationViaApi(PAGE_URL, {
      fetchImpl: makeV2Fetch(),
      sleepFn: async () => {},
      interPageDelayMs: 0
    });

    expect(res.ok).toBe(true);
    expect(res.completeness).toBe('COMPLETE');

    const md = renderConversationToMarkdown(
      { title: res.title, sourceProvider: 'chatgpt', messages: res.messages },
      { completeness: res.completeness, roleCounts: res.roleCounts }
    );

    // 20 total raw:
    // - 1 system (m-sys-1) excluded
    // - 1 hidden (m-u-hidden) excluded
    // - 1 toolCall (m-a-toolcall) excluded
    // - 1 tool (m-tool-1) excluded
    // - 1 truly empty (m-u-empty) excluded as not shown ("empty")
    // => 15 shown turns written to markdown (with text or placeholder)!
    expect(res.messages.length).toBe(15);
    expect(res.roleCounts.shownTurns).toBe(15);
    expect(res.roleCounts.visibleTurns).toBe(15);
    expect(res.roleCounts.totalRaw).toBe(20);
    expect(res.verificationReport.renderedInMarkdown).toBe(15);
    expect(res.verificationReport.messageCount).toBe(15);
    expect(res.verificationReport.visibleMessages).toBe(15);
    expect(res.verificationReport.shownMessages).toBe(15);

    const headings = [...md.matchAll(/^## \d+\. (User|Assistant)$/gm)];
    expect(headings.length).toBe(15);

    // Excluded turns must NOT appear
    expect(md).not.toContain('HIDDEN_INTERNAL_MARKER');
    expect(md).not.toContain('You are a helpful assistant.');
    expect(md).not.toContain("print('toolcall')");

    // Placeholders and accompanying text appear in exact interleaved order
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

    // Markdown front matter matches exact shown count
    expect(md).toContain('counts: {total:20,shown:15,visible:15,user:6,assistant:9,tool_calls:1,tool:1,hidden:1,system:1,empty:1,other:0}');
    expect(res.roleCounts.empty).toBe(1);
    expect(res.verificationReport.dropLedger.totalDropped).toBe(1);
    expect(res.verificationReport.dropLedger.byReason).toEqual({ empty_text: 1 });
    expect(res.verificationReport.dropLedger.byContentType).toEqual({ text: 1 });
  });

  it('regression: card, report, diagnostics, full test report, and markdown front matter all agree on shownTurns with not-shown listed separately', async () => {
    const res = await fetchChatGPTConversationViaApi(PAGE_URL, {
      fetchImpl: makeV2Fetch(),
      sleepFn: async () => {},
      interPageDelayMs: 0
    });

    const summary = {
      title: res.title,
      completeness: res.completeness,
      reasonCode: res.reasonCode,
      method: res.method,
      stats: { messages: res.messages.length, codeBlocks: 0, images: 3, files: 2, branches: 0 },
      roleCounts: res.roleCounts,
      verification: res.verification,
      verificationReport: res.verificationReport,
      totalBytes: 2048,
      partCount: 1
    };

    const md = renderConversationToMarkdown(
      { title: res.title, sourceProvider: 'chatgpt', messages: res.messages },
      { completeness: res.completeness, roleCounts: res.roleCounts }
    );
    const diag = JSON.parse(buildDiagnosticInfo({ providerId: 'chatgpt', summary }));
    const full = JSON.parse(buildFullTestReport({
      providerId: 'chatgpt',
      summary,
      verificationReport: res.verificationReport
    }));

    const expected = 15;
    expect(res.messages.length).toBe(expected);
    expect(res.roleCounts.shownTurns).toBe(expected);
    expect(res.roleCounts.visibleTurns).toBe(expected);
    expect(res.verificationReport.messageCount).toBe(expected);
    expect(res.verificationReport.visibleMessages).toBe(expected);
    expect(res.verificationReport.shownMessages).toBe(expected);
    expect(res.verificationReport.renderedInMarkdown).toBe(expected);
    expect(diag.messageCount).toBe(expected);
    expect(full.messageCount).toBe(expected);
    expect(full.verificationReport.messageCount).toBe(expected);
    expect(full.verificationReport.renderedInMarkdown).toBe(expected);
    expect(md).toContain(`Messages: ${expected} (`);
    expect(md).toContain(`shown:${expected},visible:${expected}`);
    expect(md).toContain('1 empty separate');

    render(
      React.createElement(CaptureSummaryCard, {
        summary,
        destinationName: 'Claude',
        deliveryMode: 'file',
        onChangeDeliveryMode: () => {},
        onConfirmSend: () => {},
        onCancel: () => {}
      })
    );

    fireEvent.click(screen.getByRole('button', { name: /Details/i }));
    expect(screen.getByText(/Shown: 15 \(6 user, 9 assistant\)/i)).toBeInTheDocument();
    expect(screen.getByText(/empty/i)).toBeInTheDocument();
    expect(screen.queryByText(/Rendered in markdown:/i)).not.toBeInTheDocument();
  });

  it('reports HEAD_IS_ROOT and CHAIN_INTEGRITY as not available from this endpoint on v2 (never unknown/lacks parent_id)', async () => {
    const res = await fetchChatGPTConversationViaApi(PAGE_URL, {
      fetchImpl: makeV2Fetch(),
      sleepFn: async () => {},
      interPageDelayMs: 0
    });

    const head = res.verification.checks.find(c => c.id === 'HEAD_IS_ROOT');
    const chain = res.verification.checks.find(c => c.id === 'CHAIN_INTEGRITY');
    expect(head?.status).toBe('not_available');
    expect(chain?.status).toBe('not_available');
    expect(head?.detail).toMatch(/not available from this endpoint/i);
    expect(chain?.detail).toMatch(/not available from this endpoint/i);
    expect(head?.detail).not.toMatch(/lacks parent_id|lacks parent metadata/i);
    expect(chain?.detail).not.toMatch(/lacks parent_id|lacks parent metadata/i);
    expect(JSON.stringify(res.verificationReport.checks)).not.toMatch(/lacks parent_id|lacks parent metadata/i);
  });
});
