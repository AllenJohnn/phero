import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { fetchChatGPTConversationViaApi } from '../../src/adapters/chatgpt/api-client.js';
import { parseFlatMessagesPayload } from '../../src/adapters/chatgpt/api-parsers.js';
import { verifyCapture } from '../../src/adapters/chatgpt/completeness.js';
import { buildVerificationReport } from '../../src/adapters/chatgpt/verification-report.js';
import { renderConversationToMarkdown } from '../../src/core/context/markdown-renderer.js';
import { CaptureSummaryCard } from '../../src/ui/popup/CaptureSummaryCard.jsx';

const CONV_ID = '11111111-2222-3333-4444-666666666666';
const PAGE_URL = `https://chatgpt.com/c/${CONV_ID}`;

function makeV2NoParents(count = 6) {
  return Array.from({ length: count }, (_, i) => ({
    id: `m-${i}`,
    create_time: 1730000000 + i * 10,
    author: { role: i % 2 === 0 ? 'user' : 'assistant' },
    content: { content_type: 'text', parts: [`Secret body ${i}`] }
  }));
}

function makeLegacyFromIds(ids, { overrideMiddleId = null, reachRoot = true } = {}) {
  const mapping = {
    'client-created-root': {
      id: 'client-created-root',
      parent: null,
      children: [ids[0]],
      message: null
    }
  };
  ids.forEach((id, i) => {
    const actualId = overrideMiddleId && i === Math.floor(ids.length / 2) ? overrideMiddleId : id;
    const prevParent = i === 0
      ? (reachRoot ? 'client-created-root' : 'missing-unloaded-root')
      : ids[i - 1];
    mapping[id] = {
      id,
      parent: prevParent,
      children: i < ids.length - 1 ? [ids[i + 1]] : [],
      message: {
        id: actualId,
        author: { role: i % 2 === 0 ? 'user' : 'assistant' },
        create_time: 1730000000 + i * 10,
        content: { content_type: 'text', parts: [`Legacy body ${i}`] }
      }
    };
  });
  return {
    conversation_id: CONV_ID,
    title: 'Deadlock Test',
    current_node: ids[ids.length - 1],
    mapping
  };
}

function makeFetch({ v2Messages, legacyStatus = 200, legacyBody = null }) {
  return vi.fn(async (url) => {
    if (url.includes('/api/auth/session')) {
      return { ok: true, status: 200, json: async () => ({ accessToken: 'tok-test' }) };
    }
    if (url.includes('/backend-api/conversations/')) {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          conversation_id: CONV_ID,
          title: 'Deadlock Test',
          current_node: v2Messages[v2Messages.length - 1].id,
          messages: v2Messages,
          page_info: { has_previous_page: false, start_cursor: null }
        })
      };
    }
    if (url.includes('/backend-api/conversation/')) {
      return {
        ok: legacyStatus >= 200 && legacyStatus < 300,
        status: legacyStatus,
        headers: new Headers(),
        json: async () => legacyBody || {}
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  });
}

describe('ChatGPT v2 HEAD_UNKNOWN / CHAIN_UNKNOWN verification deadlock', () => {
  it('upgrades to COMPLETE when v2 lacks parents but legacy mapping proves root + exact ordered id hashes + tail', async () => {
    const msgs = makeV2NoParents(6);
    const legacy = makeLegacyFromIds(msgs.map(m => m.id));
    const res = await fetchChatGPTConversationViaApi(PAGE_URL, {
      fetchImpl: makeFetch({ v2Messages: msgs, legacyStatus: 200, legacyBody: legacy }),
      forceCrossCheck: true,
      sleepFn: async () => {},
      interPageDelayMs: 0,
      domTurnCount: 2
    });

    expect(res.completeness).toBe('COMPLETE');
    const cc = res.verification.checks.find(c => c.id === 'LEGACY_CROSS_CHECK');
    expect(cc?.status).toBe('pass');
    expect(res.verificationReport.checks.some(c => c.id === 'LEGACY_CROSS_CHECK' && c.status === 'pass')).toBe(true);
    expect(res.verificationReport.v2PayloadKeys).toEqual({
      oldestMessageKeys: expect.arrayContaining(['id', 'create_time', 'author', 'content']),
      newestMessageKeys: expect.arrayContaining(['id', 'create_time', 'author', 'content']),
      pageInfoKeys: expect.arrayContaining(['has_previous_page', 'start_cursor'])
    });
    // Zero values leaked into v2PayloadKeys
    expect(JSON.stringify(res.verificationReport.v2PayloadKeys)).not.toContain('Secret body');
  });

  it('stays UNKNOWN with explicit LEGACY_CROSS_CHECK reason on legacy 404 and 413', async () => {
    const msgs = makeV2NoParents(6);
    for (const status of [404, 413]) {
      const res = await fetchChatGPTConversationViaApi(PAGE_URL, {
        fetchImpl: makeFetch({ v2Messages: msgs, legacyStatus: status }),
        forceCrossCheck: true,
        sleepFn: async () => {},
        interPageDelayMs: 0
      });
      expect(res.completeness).toBe('UNKNOWN');
      const cc = res.verification.checks.find(c => c.id === 'LEGACY_CROSS_CHECK');
      expect(cc?.status).toBe('unknown');
      expect(cc?.detail).toContain(String(status));
    }
  });

  it('marks PARTIAL (LEGACY_MISMATCH) when legacy has same length but different middle message id', async () => {
    const msgs = makeV2NoParents(6);
    const legacy = makeLegacyFromIds(msgs.map(m => m.id), { overrideMiddleId: 'm-swapped-999' });
    const res = await fetchChatGPTConversationViaApi(PAGE_URL, {
      fetchImpl: makeFetch({ v2Messages: msgs, legacyStatus: 200, legacyBody: legacy }),
      forceCrossCheck: true,
      sleepFn: async () => {},
      interPageDelayMs: 0
    });
    expect(res.completeness).toBe('PARTIAL');
    expect(res.reasonCode).toBe('LEGACY_MISMATCH');
    const cc = res.verification.checks.find(c => c.id === 'LEGACY_CROSS_CHECK');
    expect(cc?.status).toBe('fail');
  });

  it('maps alternative parent field names (parent_id, parentId, previous_node, prev_node_id, parent_message_id)', () => {
    const parsed = parseFlatMessagesPayload([
      { id: 'a', parent_id: null, author: { role: 'user' }, content: { parts: ['hi'] } },
      { id: 'b', parentId: 'a', author: { role: 'assistant' }, content: { parts: ['yo'] } },
      { id: 'c', previous_node: 'b', author: { role: 'user' }, content: { parts: ['q2'] } },
      { id: 'd', prev_node_id: 'c', author: { role: 'assistant' }, content: { parts: ['a2'] } },
      { id: 'e', parent_message_id: 'd', author: { role: 'user' }, content: { parts: ['q3'] } }
    ], { currentNode: 'e' });
    expect(parsed.rawChain.map(m => m.parent)).toEqual([null, 'a', 'b', 'c', 'd']);
  });

  it('reports COUNT_CONSISTENCY as pass/info when captured visible turns > mounted DOM (virtualized)', () => {
    const chain = Array.from({ length: 10 }, (_, i) => ({
      id: `v-${i}`,
      parent: i === 0 ? null : `v-${i - 1}`,
      create_time: 1730000000 + i * 5,
      author: { role: i % 2 === 0 ? 'user' : 'assistant' }
    }));
    const v = verifyCapture({
      rawChain: chain,
      rawMessages: chain,
      messages: chain.map(m => ({ id: m.id, role: m.author.role })),
      hasPreviousPage: false,
      currentNode: 'v-9',
      domTurnCount: 3,
      pages: [{ newIdsAdded: 10, overlapCount: 0, byteSize: 100 }]
    });
    const cc = v.checks.find(c => c.id === 'COUNT_CONSISTENCY');
    expect(cc?.status).toBe('pass');
    expect(cc?.info).toBe(true);
  });

  it('keeps shownTurns, visible, hidden, tool, system, and totalRaw counts identical across report, markdown front matter, and card', () => {
    const roleCounts = {
      user: 147,
      assistant: 147,
      system: 20,
      toolCalls: 0,
      tool: 154,
      hidden: 100,
      empty: 64,
      other: 0,
      shownTurns: 294,
      visibleTurns: 294,
      totalRaw: 632
    };
    const rawMessages = Array.from({ length: 632 }, (_, i) => ({
      id: `r-${i}`,
      author: { role: i < 147 ? 'user' : i < 294 ? 'assistant' : i < 314 ? 'system' : i < 468 ? 'tool' : 'user' },
      metadata: i >= 468 && i < 568 ? { is_visually_hidden_from_conversation: true } : {}
    }));
    const renderedMessages = Array.from({ length: 294 }, (_, i) => ({
      id: `r-${i}`,
      role: i < 147 ? 'user' : 'assistant',
      content: [{ type: 'text', text: `msg ${i}` }]
    }));

    const report = buildVerificationReport({
      verification: { status: 'UNKNOWN', reasonCode: 'HEAD_UNKNOWN', checks: [] },
      rawMessages,
      messages: renderedMessages,
      roleCounts
    });
    expect(report.visibleMessages).toBe(294);
    expect(report.totalRaw).toBe(632);
    expect(report.messageCount).toBe(294);
    expect(report.renderedInMarkdown).toBe(294);

    const md = renderConversationToMarkdown(
      { title: 'Counts Check', sourceProvider: 'chatgpt', messages: renderedMessages },
      { completeness: 'UNKNOWN', roleCounts }
    );
    expect(md).toContain('counts: {total:632,shown:294,visible:294,user:147,assistant:147,tool_calls:0,tool:154,hidden:100,system:20,empty:64,other:0}');

    const onRunFullCheck = vi.fn();
    render(
      React.createElement(CaptureSummaryCard, {
        summary: {
          title: 'Counts Check',
          completeness: 'UNKNOWN',
          reasonCode: 'HEAD_UNKNOWN',
          stats: { messages: 294, visibleTurns: 294, codeBlocks: 0, images: 0, files: 0, branches: 1 },
          roleCounts,
          verification: { checks: [{ id: 'HEAD_IS_ROOT', status: 'unknown', detail: 'no parent' }] },
          verificationReport: report,
          totalBytes: 1000,
          partCount: 1
        },
        destinationName: 'Claude',
        deliveryMode: 'file',
        onChangeDeliveryMode: () => {},
        onConfirmSend: () => {},
        onCancel: () => {},
        onRunFullCheck
      })
    );

    expect(screen.getByText(/Start-of-chat parent check is not available from this endpoint/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Details/i }));
    expect(screen.getByText(/Shown: 294 \(147 user, 147 assistant\)/i)).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: /Run full check/i });
    fireEvent.click(btn);
    expect(onRunFullCheck).toHaveBeenCalledTimes(1);
  });
});
