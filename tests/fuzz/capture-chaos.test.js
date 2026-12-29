import { describe, it, expect } from 'vitest';
import { verifyCapture } from '../../src/adapters/chatgpt/completeness.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Capture chaos matrix (200 seeded runs, Part 3.4)', () => {
  it('never reports a false COMPLETE across 200 seeded fault scenarios', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const rand = mulberry32(seed);
      const groundTruthLen = 40;
      const truth = Array.from({ length: groundTruthLen }, (_, i) => ({
        id: `m-${i}`,
        parent: i === 0 ? null : `m-${i - 1}`,
        create_time: 1730000000 + i * 10,
        author: { role: i % 2 === 0 ? 'user' : 'assistant' }
      }));

      const fault = Math.floor(rand() * 6);
      let rawChain = [...truth];
      let hasPreviousPage = false;
      let currentNode = truth[truth.length - 1].id;
      let repeatedCursor = false;
      let stopReasonCode = null;
      let pages = [{ newIdsAdded: 40, overlapCount: 0, byteSize: 4000 }];

      if (fault === 0) {
        // Missing oldest page (truncated head)
        rawChain = truth.slice(10);
        hasPreviousPage = true;
      } else if (fault === 1) {
        // Repeated cursor
        repeatedCursor = true;
        hasPreviousPage = true;
      } else if (fault === 2) {
        // Duplicated middle message
        rawChain = [...truth.slice(0, 20), truth[19], ...truth.slice(20)];
      } else if (fault === 3) {
        // Out-of-order timestamps
        rawChain = [...truth];
        rawChain[15] = { ...rawChain[15], create_time: 1720000000 };
      } else if (fault === 4) {
        // Dropped middle page (broken chain)
        rawChain = [...truth.slice(0, 10), ...truth.slice(20)];
      } else if (fault === 5) {
        // Empty page while has_previous_page === true / 429 / 500 stop
        hasPreviousPage = true;
        stopReasonCode = rand() < 0.5 ? 'RATE_LIMITED' : 'NETWORK_ERROR';
        pages = [{ newIdsAdded: 0, overlapCount: 0, byteSize: 0 }];
      }

      const res = verifyCapture({
        rawChain,
        messages: rawChain.map(m => ({ id: m.id, role: m.author.role, timestamp: m.create_time })),
        hasPreviousPage,
        currentNode,
        pages,
        pageCount: pages.length,
        repeatedCursor,
        stopReasonCode
      });

      if (fault === 3) {
        // Large timestamp decrease (>60s) must now hard-FAIL ORDER to PARTIAL
        expect(res.status, `seed=${seed} fault=${fault}`).toBe('PARTIAL');
        expect(res.checks.find(c => c.id === 'ORDER')?.status, `seed=${seed} fault=${fault}`).toBe('fail');
      } else {
        expect(res.status, `seed=${seed} fault=${fault}`).not.toBe('COMPLETE');
      }
    }
  });
});
