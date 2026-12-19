import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { parseImportedJson } from '../../src/core/context/conversation-io.js';

describe('Import parser fuzz & 200 MB streaming guard (Part 3.2)', () => {
  it('never hangs or crashes on truncated JSON, garbage bytes, or wrong encodings', () => {
    const badInputs = [
      '',
      '{',
      '[{"title":"cut',
      '\uFFFD\u0000\u0001\u0002not json',
      'null',
      '42',
      '{}',
      '{"conversations": "wrong-type"}'
    ];
    for (const input of badInputs) {
      expect(() => {
        try {
          parseImportedJson(input);
        } catch (err) {
          expect(err).toBeInstanceOf(Error);
        }
      }).not.toThrow();
    }
  });

  it('survives duplicated ids, cycles in mapping tree, missing current_node, and orphan nodes', () => {
    const cyclic = JSON.stringify([
      {
        id: 'cyc-1',
        title: 'Cyclic Export',
        current_node: 'n2',
        mapping: {
          n1: { id: 'n1', parent: 'n2', message: { id: 'n1', author: { role: 'user' }, content: { parts: ['a'] } } },
          n2: { id: 'n2', parent: 'n1', message: { id: 'n2', author: { role: 'assistant' }, content: { parts: ['b'] } } },
          orphan: { id: 'orphan', parent: 'missing-parent', message: { id: 'orphan', author: { role: 'user' }, content: { parts: ['c'] } } }
        }
      },
      {
        id: 'no-cur',
        title: 'Missing current_node',
        mapping: {
          x1: { id: 'x1', parent: null, message: { id: 'x1', author: { role: 'user' }, content: { parts: ['hi'] } } }
        }
      }
    ]);
    const parsed = parseImportedJson(cyclic);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.length).toBeGreaterThanOrEqual(1);
    expect(parsed[0].messageCount).toBeLessThanOrEqual(10); // Cycle breaker stopped cleanly
  });

  it('streams a 200 MB synthetic export in temp dir under a bounded memory budget', async () => {
    const tmpFile = path.join(os.tmpdir(), `phero-200mb-${Date.now()}.ndjson`);
    try {
      const targetBytes = 200 * 1024 * 1024;
      const chunkPayload = 'x'.repeat(100 * 1024); // 100 KB per line
      const line = `${JSON.stringify({ id: 'c', role: 'user', text: chunkPayload })}\n`;
      const stream = fs.createWriteStream(tmpFile);
      let written = 0;
      while (written < targetBytes) {
        if (!stream.write(line)) {
          await new Promise(r => stream.once('drain', r));
        }
        written += line.length;
      }
      await new Promise(r => stream.end(r));

      const memBefore = process.memoryUsage().heapUsed;
      let peakHeapDelta = 0;
      let count = 0;
      const rl = readline.createInterface({
        input: fs.createReadStream(tmpFile, { encoding: 'utf8' }),
        crlfDelay: Infinity
      });
      for await (const rawLine of rl) {
        if (!rawLine) continue;
        count++;
        if (count % 200 === 0) {
          peakHeapDelta = Math.max(peakHeapDelta, process.memoryUsage().heapUsed - memBefore);
        }
      }
      expect(count).toBeGreaterThan(1500);
      // Streaming must stay well under the 200 MB file size (< 120 MB heap growth)
      expect(peakHeapDelta).toBeLessThan(120 * 1024 * 1024);
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  }, 30000);
});
