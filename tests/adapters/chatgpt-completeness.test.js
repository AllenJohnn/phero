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

  it('flags DUPLICATE_IDS, tolerates 2s decrease, and returns COMPLETE with warning on larger timestamp decrease', () => {
    const equalTs = makeChain(3).map(m => ({ ...m, create_time: 1700000100 }));
    expect(verifyCapture({ rawChain: equalTs, hasPreviousPage: false, currentNode: 'm-2' }).status).toBe(COMPLETENESS.COMPLETE);

    const withinTolerance = makeChain(3);
    withinTolerance[2].create_time = withinTolerance[1].create_time - 2;
    const tolRes = verifyCapture({ rawChain: withinTolerance, hasPreviousPage: false, currentNode: 'm-2' });
    expect(tolRes.status).toBe(COMPLETENESS.COMPLETE);
    expect(tolRes.checks.find(c => c.id === 'ORDER').status).toBe(CHECK_STATUS.PASS);

    const decreasing = makeChain(3);
    decreasing[2].create_time = decreasing[1].create_time - 5;
    const decRes = verifyCapture({ rawChain: decreasing, hasPreviousPage: false, currentNode: 'm-2' });
    expect(decRes.status).toBe(COMPLETENESS.COMPLETE);
    expect(decRes.reasonCode).toBe(REASON_CODES.OK);
    const orderCheck = decRes.checks.find(c => c.id === 'ORDER');
    expect(orderCheck.status).toBe(CHECK_STATUS.WARNING);
    expect(orderCheck.reasonCode).toBe(REASON_CODES.TIMESTAMP_DECREASING);
    expect(orderCheck.detail).toBe('Some replies have timestamps a few seconds out of order (max 5 s). Message order from ChatGPT is unchanged; this is usually overlapping reasoning/tool steps.');
    expect(decRes.warnings[0]).toBe(orderCheck.detail);
    expect(orderCheck.detail).not.toMatch(/chain is intact/i);

    const midDrop = makeChain(3);
    midDrop[2].create_time = midDrop[1].create_time - 23;
    const midRes = verifyCapture({ rawChain: midDrop, hasPreviousPage: false, currentNode: 'm-2' });
    const midOrder = midRes.checks.find(c => c.id === 'ORDER');
    expect(midOrder.status).toBe(CHECK_STATUS.WARNING);
    expect(midOrder.detail).toBe('Some replies have timestamps a few seconds out of order (max 23 s). Message order from ChatGPT is unchanged; this is usually overlapping reasoning/tool steps.');
    expect(midRes.warnings[0]).toBe(midOrder.detail);
    expect(orderCheck.anomalies).toHaveLength(1);
    expect(orderCheck.anomalies[0]).toMatchObject({
      index: 2,
      prevRole: 'assistant',
      role: 'user'
    });
    expect(orderCheck.anomalies[0].idHashPrefix).toMatch(/^[a-f0-9]{12}$/);
    expect(orderCheck.anomalies[0].prevIdHashPrefix).toMatch(/^[a-f0-9]{12}$/);

    const dup = makeChain(3);
    dup.push({ id: 'm-1', parent: 'm-2', create_time: 1700000999 });
    const dupRes = verifyCapture({ rawChain: dup, hasPreviousPage: false, currentNode: 'm-1' });
    expect(dupRes.status).toBe(COMPLETENESS.PARTIAL);
    expect(dupRes.checks.find(c => c.id === 'NO_DUPLICATES').reasonCode).toBe(REASON_CODES.DUPLICATE_IDS);
  });

  it('ignores hidden system message with later create_time at index 4 and returns COMPLETE with warning', () => {
    const rawChain = makeChain(6);
    rawChain[4] = {
      id: 'm-4',
      parent: 'm-3',
      author: { role: 'system' },
      metadata: { is_visually_hidden_from_conversation: true },
      create_time: 1700009999
    };
    const res = verifyCapture({
      rawChain,
      rawMessages: rawChain,
      hasPreviousPage: false,
      currentNode: 'm-5'
    });
    expect(res.status).toBe(COMPLETENESS.COMPLETE);
    expect(res.checks.find(c => c.id === 'ORDER').status).toBe(CHECK_STATUS.WARNING);
  });

  it('returns COMPLETE with warning when messages have null or 0 timestamps', () => {
    const rawChain = makeChain(4);
    rawChain[1].create_time = null;
    rawChain[2].create_time = 0;
    const res = verifyCapture({
      rawChain,
      rawMessages: rawChain,
      hasPreviousPage: false,
      currentNode: 'm-3'
    });
    expect(res.status).toBe(COMPLETENESS.COMPLETE);
    expect(res.checks.find(c => c.id === 'ORDER').status).toBe(CHECK_STATUS.WARNING);
  });

  it('fixes swapped pair at merged API+DOM boundary by walking parent chain from current_node', () => {
    const chain = makeChain(5);
    // Swap indices 2 and 3 (boundary) in insertion order while parent links remain valid
    const swapped = [chain[0], chain[1], chain[3], chain[2], chain[4]];
    const res = verifyCapture({
      rawChain: swapped,
      rawMessages: swapped,
      hasPreviousPage: false,
      currentNode: 'm-4'
    });
    expect(res.status).toBe(COMPLETENESS.COMPLETE);
    expect(res.checks.find(c => c.id === 'CHAIN_INTEGRITY').status).toBe(CHECK_STATUS.PASS);
    expect(res.checks.find(c => c.id === 'ORDER').status).toBe(CHECK_STATUS.PASS);
  });

  it('reports PARTIAL with CHAIN_BROKEN on a real chain break even if timestamps are valid', () => {
    const chain = makeChain(5);
    chain[3].parent = 'non-existent-parent';
    const res = verifyCapture({
      rawChain: chain,
      rawMessages: chain,
      hasPreviousPage: false,
      currentNode: 'm-4'
    });
    expect(res.status).toBe(COMPLETENESS.PARTIAL);
    expect(res.reasonCode).toBe(REASON_CODES.CHAIN_BROKEN);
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
    expect(domSmaller.checks.find(c => c.id === 'COUNT_CONSISTENCY').status).toBe(CHECK_STATUS.PASS);
    expect(domSmaller.checks.find(c => c.id === 'COUNT_CONSISTENCY').info).toBe(true);
    expect(domSmaller.status).toBe(COMPLETENESS.COMPLETE);

    // DOM count higher than captured -> fail / PARTIAL (DOM_HAS_MORE)
    const domHigher = verifyCapture({
      rawChain,
      rawMessages: rawChain,
      hasPreviousPage: false,
      currentNode: 'm-3',
      domTurnCount: 10
    });
    expect(domHigher.checks.find(c => c.id === 'COUNT_CONSISTENCY').reasonCode).toBe(REASON_CODES.DOM_HAS_MORE);
    expect(domHigher.status).toBe(COMPLETENESS.PARTIAL);
    expect(domHigher.reasonCode).toBe(REASON_CODES.DOM_HAS_MORE);
  });

  it('never passes HEAD_IS_ROOT or CHAIN_INTEGRITY when parent metadata is missing', () => {
    const noParentChain = [
      { id: 'm-0', create_time: 10, author: { role: 'user' } },
      { id: 'm-1', create_time: 20, author: { role: 'assistant' } }
    ];
    const res = verifyCapture({
      rawChain: noParentChain,
      rawMessages: noParentChain,
      hasPreviousPage: false,
      currentNode: 'm-1'
    });
    expect(res.checks.find(c => c.id === 'HEAD_IS_ROOT').status).toBe(CHECK_STATUS.UNKNOWN);
    expect(res.checks.find(c => c.id === 'CHAIN_INTEGRITY').status).toBe(CHECK_STATUS.UNKNOWN);
    expect(res.status).toBe(COMPLETENESS.UNKNOWN);

    // Single message without parent metadata must not vacuously pass CHAIN_INTEGRITY
    const singleNoParent = [{ id: 'm-0', create_time: 10, author: { role: 'user' } }];
    const singleRes = verifyCapture({
      rawChain: singleNoParent,
      rawMessages: singleNoParent,
      hasPreviousPage: false,
      currentNode: 'm-0'
    });
    expect(singleRes.checks.find(c => c.id === 'HEAD_IS_ROOT').status).toBe(CHECK_STATUS.UNKNOWN);
    expect(singleRes.checks.find(c => c.id === 'CHAIN_INTEGRITY').status).toBe(CHECK_STATUS.UNKNOWN);
    expect(singleRes.status).toBe(COMPLETENESS.UNKNOWN);
  });

  it('accepts client-created-root and knownRootNodeIds as positive HEAD_IS_ROOT evidence', () => {
    const clientRoot = makeChain(2, { rootParent: 'client-created-root' });
    expect(verifyCapture({
      rawChain: clientRoot,
      rawMessages: clientRoot,
      hasPreviousPage: false,
      currentNode: 'm-1'
    }).status).toBe(COMPLETENESS.COMPLETE);

    const knownRoot = makeChain(2, { rootParent: 'custom-root-node-id' });
    expect(verifyCapture({
      rawChain: knownRoot,
      rawMessages: knownRoot,
      hasPreviousPage: false,
      currentNode: 'm-1',
      knownRootNodeIds: ['custom-root-node-id']
    }).status).toBe(COMPLETENESS.COMPLETE);

    // Without knownRootNodeIds, an unrecognized parent string fails HEAD_IS_ROOT
    expect(verifyCapture({
      rawChain: knownRoot,
      rawMessages: knownRoot,
      hasPreviousPage: false,
      currentNode: 'm-1'
    }).status).toBe(COMPLETENESS.PARTIAL);
  });

  it('excludes tool-recipient assistant messages and user_editable_context system messages from visibleTurns', () => {
    const rawMessages = [
      { id: 's1', parent: null, author: { role: 'system' }, metadata: { is_user_system_message: true }, content: { content_type: 'user_editable_context' } },
      { id: 'u1', parent: 's1', author: { role: 'user' }, content: { content_type: 'text' } },
      { id: 'a-tool', parent: 'u1', author: { role: 'assistant' }, recipient: 'python', content: { content_type: 'code' } },
      { id: 't1', parent: 'a-tool', author: { role: 'tool' }, content: { content_type: 'execution_output' } },
      { id: 'h1', parent: 't1', author: { role: 'assistant' }, metadata: { is_visually_hidden_from_conversation: true }, content: { content_type: 'text' } },
      { id: 'a1', parent: 'h1', author: { role: 'assistant' }, content: { content_type: 'text' } }
    ];
    const res = verifyCapture({
      rawChain: rawMessages,
      rawMessages,
      hasPreviousPage: false,
      currentNode: 'a1'
    });
    expect(res.stats.roleCounts).toEqual({
      user: 1,
      assistant: 1,
      system: 1,
      toolCalls: 1,
      tool: 1,
      hidden: 1,
      other: 0,
      shownTurns: 2,
      visibleTurns: 2,
      totalRaw: 6
    });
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
      toolCalls: 0,
      tool: 1,
      hidden: 1,
      other: 1,
      shownTurns: 2,
      visibleTurns: 2,
      totalRaw: 6
    });
  });
});
