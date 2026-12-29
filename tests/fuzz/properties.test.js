import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import {
  streamConversationMarkdownParts,
  utf8ByteLength
} from '../../src/core/context/markdown-renderer.js';
import { verifyCapture } from '../../src/adapters/chatgpt/completeness.js';
import { parseLegacyMappingPayload } from '../../src/adapters/chatgpt/api-parsers.js';
import {
  HANDOFF_DEFAULT_TTL_MS,
  HANDOFF_HARD_CAP_MS,
  computeSlidingExpiresAt,
  isHandoffExpired
} from '../../src/core/storage/session.js';

describe('Part A2: Property-based invariants (fast-check)', () => {
  it('(a) markdown render/split preserves every message once in order and keeps parts <= byte limit', () => {
    const maxBytes = 4096;
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            role: fc.constantFrom('user', 'assistant'),
            body: fc.string({ minLength: 5, maxLength: 320 }).map(s => s.replace(/[\r\n]+/g, ' ').trim() || 'msg')
          }),
          { minLength: 1, maxLength: 30 }
        ),
        (turns) => {
          const messages = turns.map((t, i) => ({
            id: `prop-m-${i}`,
            role: t.role,
            content: [{ type: 'text', text: `[TOKEN_${i}] ${t.body}` }]
          }));
          const conv = {
            id: 'prop-conv',
            title: 'Property Split Test',
            sourceProvider: 'chatgpt',
            messages
          };
          const parts = Array.from(
            streamConversationMarkdownParts(conv, maxBytes, {
              title: conv.title,
              capturedAt: '2026-12-29T00:00:00.000Z',
              date: new Date('2026-12-29T00:00:00.000Z')
            })
          );

          expect(parts.length).toBeGreaterThanOrEqual(1);
          const positions = [];
          for (const part of parts) {
            expect(part.byteLength).toBe(utf8ByteLength(part.content));
            expect(part.byteLength).toBeLessThanOrEqual(maxBytes);
          }
          const combined = parts.map(p => p.content).join('\n');
          for (let i = 0; i < messages.length; i++) {
            const marker = `[TOKEN_${i}]`;
            const first = combined.indexOf(marker);
            const last = combined.lastIndexOf(marker);
            expect(first, `missing ${marker}`).toBeGreaterThanOrEqual(0);
            expect(first, `duplicate ${marker}`).toBe(last);
            positions.push(first);
          }
          for (let i = 1; i < positions.length; i++) {
            expect(positions[i]).toBeGreaterThan(positions[i - 1]);
          }
        }
      ),
      { seed: 20261229, numRuns: 150 }
    );
  });

  it('(b) completeness verdict never returns COMPLETE unless pagination ended, chain reaches root, and tail == current_node', () => {
    fc.assert(
      fc.property(
        fc.record({
          len: fc.integer({ min: 1, max: 12 }),
          hasPreviousPage: fc.constantFrom(true, false, undefined),
          headParentMode: fc.constantFrom('null', 'root', 'unloaded', 'missing'),
          tailMatchesCurrent: fc.boolean(),
          currentNodeProvided: fc.boolean(),
          breakChainAt: fc.integer({ min: -1, max: 11 }),
          duplicateAt: fc.integer({ min: -1, max: 11 }),
          repeatedCursor: fc.boolean(),
          unresolvedCursor: fc.boolean(),
          hitPageCap: fc.boolean(),
          hitByteCap: fc.boolean(),
          stopReasonCode: fc.constantFrom(null, 'RATE_LIMITED', 'NETWORK_ERROR', 'USER_FINISHED_EARLY')
        }),
        (cfg) => {
          const chain = Array.from({ length: cfg.len }, (_, i) => {
            let parent;
            if (i === 0) {
              parent = cfg.headParentMode === 'null'
                ? null
                : cfg.headParentMode === 'root'
                  ? 'client-created-root'
                  : cfg.headParentMode === 'unloaded'
                    ? 'unloaded-parent-id'
                    : undefined;
            } else if (i === cfg.breakChainAt) {
              parent = 'wrong-parent-id';
            } else {
              parent = `m-${i - 1}`;
            }
            const id = i > 0 && i === cfg.duplicateAt ? 'm-0' : `m-${i}`;
            return {
              id,
              parent,
              create_time: 1730000000 + i * 10,
              author: { role: i % 2 === 0 ? 'user' : 'assistant' }
            };
          });

          const lastId = chain[chain.length - 1].id;
          const currentNode = !cfg.currentNodeProvided
            ? null
            : cfg.tailMatchesCurrent
              ? lastId
              : 'different-current-node';

          const res = verifyCapture({
            rawChain: chain,
            rawMessages: chain,
            messages: chain.map(m => ({ id: m.id, role: m.author.role, timestamp: m.create_time })),
            hasPreviousPage: cfg.hasPreviousPage,
            currentNode,
            pages: [{ newIdsAdded: chain.length, overlapCount: 0, byteSize: 500 }],
            repeatedCursor: cfg.repeatedCursor,
            unresolvedCursor: cfg.unresolvedCursor,
            hitPageCap: cfg.hitPageCap,
            hitByteCap: cfg.hitByteCap,
            stopReasonCode: cfg.stopReasonCode
          });

          const paginationEnded = cfg.hasPreviousPage === false
            && !cfg.hitPageCap
            && !cfg.hitByteCap
            && !cfg.unresolvedCursor
            && !cfg.stopReasonCode;
          const headReachedRoot = cfg.headParentMode === 'null' || cfg.headParentMode === 'root';
          const tailValid = cfg.currentNodeProvided && cfg.tailMatchesCurrent;
          const chainValid = cfg.breakChainAt < 1 || cfg.breakChainAt >= cfg.len;
          const noDup = cfg.duplicateAt < 1 || cfg.duplicateAt >= cfg.len;
          const cursorOk = !cfg.repeatedCursor && !cfg.unresolvedCursor && !cfg.hitPageCap && !cfg.hitByteCap;

          if (res.status === 'COMPLETE') {
            expect(paginationEnded).toBe(true);
            expect(headReachedRoot).toBe(true);
            expect(tailValid).toBe(true);
            expect(chainValid).toBe(true);
            expect(noDup).toBe(true);
            expect(cursorOk).toBe(true);
          }
        }
      ),
      { seed: 20261229, numRuns: 400 }
    );
  });

  it('(c) legacy mapping/parent-chain walk handles branches, regenerated nodes, hidden/system nodes, and null create_time', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            role: fc.constantFrom('user', 'assistant', 'system', 'tool'),
            hidden: fc.boolean(),
            nullTime: fc.boolean(),
            addBranch: fc.boolean(),
            text: fc.string({ minLength: 1, maxLength: 60 }).map(s => s.trim() || 'x')
          }),
          { minLength: 1, maxLength: 15 }
        ),
        (specs) => {
          const mapping = {
            'client-created-root': { id: 'client-created-root', parent: null, children: [], message: null }
          };
          let parentId = 'client-created-root';
          let expectedVisible = 0;

          specs.forEach((spec, idx) => {
            const nodeId = `node-${idx}`;
            const altId = `alt-${idx}`;
            const children = [];
            mapping[parentId].children.push(nodeId);
            if (spec.addBranch) {
              mapping[parentId].children.push(altId);
              mapping[altId] = {
                id: altId,
                parent: parentId,
                children: [],
                message: {
                  id: altId,
                  author: { role: 'assistant' },
                  create_time: null,
                  content: { content_type: 'text', parts: ['regenerated alternate'] }
                }
              };
            }
            mapping[nodeId] = {
              id: nodeId,
              parent: parentId,
              children,
              message: {
                id: nodeId,
                author: { role: spec.role },
                create_time: spec.nullTime ? null : 1730000000 + idx * 10,
                metadata: spec.hidden ? { is_visually_hidden_from_conversation: true } : {},
                content: { content_type: 'text', parts: [spec.text] }
              }
            };
            if (!spec.hidden && (spec.role === 'user' || spec.role === 'assistant')) {
              expectedVisible++;
            }
            parentId = nodeId;
          });

          const parsed = parseLegacyMappingPayload({
            title: 'Branch Walk',
            current_node: parentId,
            mapping
          });

          expect(parsed.rawMessages.length).toBe(specs.length);
          expect(parsed.messages.length).toBe(expectedVisible);
          expect(parsed.tailMessageId).toBe(parentId);
          expect(parsed.branchCount).toBe(specs.filter(s => s.addBranch).length);
          // Alternate branches must never leak into the active chain
          const activeIds = new Set(parsed.rawMessages.map(m => m.id));
          for (let i = 0; i < specs.length; i++) {
            expect(activeIds.has(`alt-${i}`)).toBe(false);
          }
          // Every node timestamp is either undefined (when null) or finite positive integer
          for (const m of parsed.messages) {
            if (m.timestamp !== undefined) {
              expect(Number.isFinite(m.timestamp)).toBe(true);
              expect(m.timestamp).toBeGreaterThan(0);
            }
          }
        }
      ),
      { seed: 20261229, numRuns: 200 }
    );
  });

  it('(d) handoff sliding TTL never extends past the 30-minute hard cap', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1_700_000_000_000, max: 1_900_000_000_000 }),
        fc.array(fc.integer({ min: 0, max: 10 * 60 * 1000 }), { minLength: 1, maxLength: 20 }),
        (createdAt, deltas) => {
          const hardCapAt = createdAt + HANDOFF_HARD_CAP_MS;
          let now = createdAt;
          let expiresAt = computeSlidingExpiresAt(createdAt, now, HANDOFF_DEFAULT_TTL_MS, HANDOFF_HARD_CAP_MS);
          expect(expiresAt).toBeLessThanOrEqual(hardCapAt);

          for (const d of deltas) {
            now += d;
            expiresAt = computeSlidingExpiresAt(createdAt, now, HANDOFF_DEFAULT_TTL_MS, HANDOFF_HARD_CAP_MS);
            expect(expiresAt).toBeLessThanOrEqual(hardCapAt);
            if (now > hardCapAt) {
              expect(isHandoffExpired({ createdAt, expiresAt }, now)).toBe(true);
            }
          }
          expect(isHandoffExpired({ createdAt, expiresAt: hardCapAt + 60_000 }, hardCapAt + 1)).toBe(true);
        }
      ),
      { seed: 20261229, numRuns: 300 }
    );
  });
});
