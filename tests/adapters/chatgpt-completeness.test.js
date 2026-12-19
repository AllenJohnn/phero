import { describe, it, expect } from 'vitest';
import { verifyCapture, CHECK_STATUS, REASON_CODES } from '@/adapters/chatgpt/completeness.js';
import { COMPLETENESS } from '@/core/capture/result-contract.js';

function makeChain(count = 4, opts = {}) {
  return Array.from({ length: count }, (_, i) => ({
    id: `m-${i}`,
    parent: i === 0 ? (opts.rootParent ?? null) : `m-${i - 1}`,
    create_time: 1700000000 + i * 10,
    author: { role: i % 2 === 0 ? 'user' : 'assistant' }
  }));
}

describe('ChatGPT verifyCapture completeness engine', () => {
  it('returns COMPLETE only when checks a-e all pass', () => {
    const rawChain = makeChain(4);
    const result = verifyCapture({
      rawChain,
      rawMessages: rawChain,
      hasPreviousPage: false,
      currentNode: 'm-3',
      domTurnCount: 4,
      pages: [{ newIdsAdded: 4, overlapCount: 0 }]
    });
    expect(result.status).toBe(COMPLETENESS.COMPLETE);
    expect(result.reasonCode).toBe(REASON_CODES.OK);
    expect(result.checks.find(c => c.id === 'PAGINATION_END').status).toBe(CHECK_STATUS.PASS);
    expect(result.checks.find(c => c.id === 'HEAD_IS_ROOT').status).toBe(CHECK_STATUS.PASS);
    expect(result.checks.find(c => c.id === 'TAIL_IS_CURRENT').status).toBe(CHECK_STATUS.PASS);
    expect(result.checks.find(c => c.id === 'CHAIN_INTEGRITY').status).toBe(CHECK_STATUS.PASS);
    expect(result.checks.find(c => c.id === 'NO_DUPLICATES').status).toBe(CHECK_STATUS.PASS);
    expect(result.checks.find(c => c.id === 'ORDER').status).toBe(CHECK_STATUS.PASS);
  });

  it('never upgrades to COMPLETE on DOM count match alone when has_previous_page is unknown', () => {
    const rawChain = makeChain(4);
    const result = verifyCapture({
      rawChain,
      rawMessages: rawChain,
      hasPreviousPage: undefined,
      currentNode: 'm-3',
      domTurnCount: 4
    });
    expect(result.status).toBe(COMPLETENESS.UNKNOWN);
    expect(result.reasonCode).toBe(REASON_CODES.PAGINATION_UNKNOWN);
  });

  it('flags PARTIAL when has_previous_page is true', () => {
    const rawChain = makeChain(3);
    const result = verifyCapture({
      rawChain,
      rawMessages: rawChain,
      hasPreviousPage: true,
      currentNode: 'm-2'
    });
    expect(result.status).toBe(COMPLETENESS.PARTIAL);
    expect(result.reasonCode).toBe(REASON_CODES.PAGINATION_NOT_ENDED);
  });

  it('flags HEAD_IS_ROOT failure when oldest message references unloaded parent', () => {
    const rawChain = makeChain(3, { rootParent: 'older-missing-id' });
    const result = verifyCapture({
      rawChain,
      rawMessages: rawChain,
      hasPreviousPage: false,
      currentNode: 'm-2'
    });
    expect(result.status).toBe(COMPLETENESS.PARTIAL);
    expect(result.reasonCode).toBe(REASON_CODES.HEAD_PARENT_UNLOADED);
  });

  it('flags TAIL_IS_CURRENT failure when newest id differs from current_node', () => {
    const rawChain = makeChain(3);
    const result = verifyCapture({
      rawChain,
      rawMessages: rawChain,
      hasPreviousPage: false,
      currentNode: 'm-999'
    });
    expect(result.status).toBe(COMPLETENESS.PARTIAL);
    expect(result.reasonCode).toBe(REASON_CODES.TAIL_MISMATCH);
  });

  it('reports firstBreakIndex on CHAIN_INTEGRITY failure', () => {
    const rawChain = makeChain(4);
    rawChain[2].parent = 'wrong-parent';
    const result = verifyCapture({
      rawChain,
      rawMessages: rawChain,
      hasPreviousPage: false,
      currentNode: 'm-3'
    });
    expect(result.status).toBe(COMPLETENESS.PARTIAL);
    const chainCheck = result.checks.find(c => c.id === 'CHAIN_INTEGRITY');
    expect(chainCheck.status).toBe(CHECK_STATUS.FAIL);
    expect(chainCheck.firstBreakIndex).toBe(2);
  });

  it('flags DUPLICATE_IDS and decreasing timestamps (tolerating equal timestamps)', () => {
    const equalTs = makeChain(3).map(m => ({ ...m, create_time: 1700000100 }));
    expect(verifyCapture({ rawChain: equalTs, hasPreviousPage: false, currentNode: 'm-2' }).status).toBe(COMPLETENESS.COMPLETE);

    const decreasing = makeChain(3);
    decreasing[2].create_time = decreasing[1].create_time - 5;
    expect(verifyCapture({ rawChain: decreasing, hasPreviousPage: false, currentNode: 'm-2' }).reasonCode).toBe(REASON_CODES.TIMESTAMP_DECREASING);

    const dup = makeChain(3);
    dup.push({ id: 'm-1', parent: 'm-2', create_time: 1700000999 });
    const dupRes = verifyCapture({ rawChain: dup, hasPreviousPage: false, currentNode: 'm-1' });
    expect(dupRes.checks.find(c => c.id === 'NO_DUPLICATES').reasonCode).toBe(REASON_CODES.DUPLICATE_IDS);
  });

  it('handles CURSOR_PROGRESS limits and COUNT_CONSISTENCY rules', () => {
    const rawChain = makeChain(4);
    const repeated = verifyCapture({
      rawChain,
      hasPreviousPage: false,
      currentNode: 'm-3',
      repeatedCursor: true
    });
    expect(repeated.status).toBe(COMPLETENESS.PARTIAL);
    expect(repeated.reasonCode).toBe(REASON_CODES.CURSOR_REPEATED);

    const zeroProgress = verifyCapture({
      rawChain,
      hasPreviousPage: false,
      currentNode: 'm-3',
      pages: [{ newIdsAdded: 4 }, { newIdsAdded: 0, overlapCount: 1 }]
    });
    expect(zeroProgress.status).toBe(COMPLETENESS.PARTIAL);
    expect(zeroProgress.reasonCode).toBe(REASON_CODES.CURSOR_NO_PROGRESS);

    // Virtualized DOM count smaller than captured -> unknown (still COMPLETE if a-e pass)
    const domSmaller = verifyCapture({
      rawChain,
      rawMessages: rawChain,
      hasPreviousPage: false,
      currentNode: 'm-3',
      domTurnCount: 2
    });
    expect(domSmaller.checks.find(c => c.id === 'COUNT_CONSISTENCY').status).toBe(CHECK_STATUS.UNKNOWN);
    expect(domSmaller.status).toBe(COMPLETENESS.COMPLETE);

    // DOM count higher than captured -> fail / PARTIAL
    const domHigher = verifyCapture({
      rawChain,
      rawMessages: rawChain,
      hasPreviousPage: false,
      currentNode: 'm-3',
      domTurnCount: 10
    });
    expect(domHigher.checks.find(c => c.id === 'COUNT_CONSISTENCY').reasonCode).toBe(REASON_CODES.DOM_COUNT_HIGHER);
    expect(domHigher.status).toBe(COMPLETENESS.PARTIAL);
  });

  it('counts roles including hidden, tool, system, and visibleTurns accurately', () => {
    const rawMessages = [
      { id: 's1', parent: null, author: { role: 'system' }, content: { content_type: 'text' }, create_time: 1 },
      { id: 'u1', parent: 's1', author: { role: 'user' }, content: { content_type: 'text' }, create_time: 2 },
      { id: 't1', parent: 'u1', author: { role: 'tool' }, content: { content_type: 'text' }, create_time: 3 },
      { id: 'h1', parent: 't1', author: { role: 'assistant' }, metadata: { is_visually_hidden_from_conversation: true }, create_time: 4 },
      { id: 'a1', parent: 'h1', author: { role: 'assistant' }, content: { content_type: 'text' }, create_time: 5 },
      { id: 'x1', parent: 'a1', author: { role: 'custom' }, content: { content_type: 'text' }, create_time: 6 }
    ];
    const res = verifyCapture({
      rawChain: rawMessages,
      rawMessages,
      hasPreviousPage: false,
      currentNode: 'x1'
    });
    expect(res.stats.roleCounts).toEqual({
      user: 1,
      assistant: 1,
      system: 1,
      tool: 1,
      hidden: 1,
      other: 1,
      visibleTurns: 2,
      totalRaw: 6
    });
  });
});
