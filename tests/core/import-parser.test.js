import { describe, it, expect } from 'vitest';
import {
  parseImportFile,
  MAX_IMPORT_ZIP_ENTRIES,
  MAX_IMPORT_UNCOMPRESSED_BYTES
} from '@/core/context/import-parser.js';
import { renderConversationToMarkdown, splitMarkdown } from '@/core/context/markdown-renderer.js';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRaw(bytes) {
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    }
  });
  const reader = source.pipeThrough(new CompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

async function buildTestZip(entries) {
  const enc = new TextEncoder();
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const raw = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
    const method = e.method ?? 0;
    const comp = method === 8 ? await deflateRaw(raw) : raw;
    const crc = crc32(raw);
    const declaredSize = e.declaredUncompressedSize ?? raw.byteLength;

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, comp.byteLength, true);
    lv.setUint32(22, declaredSize, true);
    lv.setUint16(26, nameBytes.length, true);
    lfh.set(nameBytes, 30);
    localParts.push(lfh, comp);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, comp.byteLength, true);
    cv.setUint32(24, declaredSize, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);

    offset += lfh.byteLength + comp.byteLength;
  }
  const cdSize = cdParts.reduce((s, p) => s + p.byteLength, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const all = [...localParts, ...cdParts, eocd];
  const out = new Uint8Array(all.reduce((s, p) => s + p.byteLength, 0));
  let p = 0;
  for (const part of all) {
    out.set(part, p);
    p += part.byteLength;
  }
  return out;
}

function makeFile(name, data, type = 'application/octet-stream') {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return {
    name,
    type,
    size: bytes.byteLength,
    async text() {
      return new TextDecoder().decode(bytes);
    },
    async arrayBuffer() {
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    }
  };
}

describe('import-parser (.md and .zip only)', () => {
  it('round-trips a PHERO-exported .md file identically', async () => {
    const original = {
      id: 'c1',
      title: 'Architecture Notes',
      sourceProvider: 'chatgpt',
      messages: [
        { id: '1', role: 'user', content: [{ type: 'text', text: 'First question\n---\nWith divider' }] },
        { id: '2', role: 'assistant', content: [{ type: 'text', text: 'Answer:\n\n```js\nconsole.log(42);\n```' }] },
        { id: '3', role: 'user', content: [{ type: 'text', text: 'Follow up' }] }
      ]
    };
    const md = renderConversationToMarkdown(original, {
      capturedAt: '2026-12-30T00:00:00.000Z',
      completeness: 'COMPLETE'
    });
    const parsed = await parseImportFile(makeFile('export.md', md, 'text/markdown'));
    expect(parsed.title).toBe('Architecture Notes');
    expect(parsed.sourceProvider).toBe('chatgpt');
    expect(parsed.turns).toEqual([
      { role: 'user', text: 'First question\n---\nWith divider' },
      { role: 'assistant', text: 'Answer:\n\n```js\nconsole.log(42);\n```' },
      { role: 'user', text: 'Follow up' }
    ]);
  });

  it('round-trips a multi-part deflate+stored .zip sorted by part NN and ignores non-.md files', async () => {
    const messages = Array.from({ length: 10 }, (_, i) => ({
      id: `m-${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: [{ type: 'text', text: `Turn ${i}: ` + 'a'.repeat(180) }]
    }));
    const md = renderConversationToMarkdown({
      id: 'cz',
      title: 'Zipped Thread',
      sourceProvider: 'claude',
      messages
    }, { capturedAt: '2026-12-30T00:00:00.000Z', completeness: 'COMPLETE' });
    const parts = splitMarkdown(md, 900, { title: 'Zipped Thread', date: new Date('2026-12-30T00:00:00.000Z') });
    expect(parts.length).toBeGreaterThan(2);

    // Insert reversed to verify numeric NN sorting
    const zipBytes = await buildTestZip([
      { name: 'README.txt', data: 'ignore me', method: 0 },
      ...parts.slice().reverse().map((part, i) => ({
        name: part.filename,
        data: part.content,
        method: i % 2 === 0 ? 8 : 0
      }))
    ]);

    const parsed = await parseImportFile(makeFile('phero-export.zip', zipBytes, 'application/zip'));
    expect(parsed.title).toBe('Zipped Thread');
    expect(parsed.sourceProvider).toBe('claude');
    expect(parsed.turns).toHaveLength(10);
    for (let i = 0; i < 10; i++) {
      expect(parsed.turns[i].role).toBe(i % 2 === 0 ? 'user' : 'assistant');
      expect(parsed.turns[i].text).toContain(`Turn ${i}: `);
    }
  });

  it('falls back to a single context block for non-PHERO markdown', async () => {
    const raw = '# Random Notes\n\nJust some unstructured text.';
    const parsed = await parseImportFile(makeFile('notes.md', raw, 'text/markdown'));
    expect(parsed.sourceProvider).toBeNull();
    expect(parsed.dateRange).toBeNull();
    expect(parsed.turns).toEqual([{ role: 'user', text: raw }]);
  });

  it('rejects empty files, unsupported extensions (.json), bad zips, oversized zips, path traversal, and >200 entries', async () => {
    await expect(parseImportFile(makeFile('empty.md', ''))).rejects.toThrow(/empty/i);
    await expect(parseImportFile(makeFile('chat.json', '{}'))).rejects.toThrow(/\.md and \.zip/i);
    await expect(parseImportFile(makeFile('bad.zip', new Uint8Array(40).fill(9)))).rejects.toThrow(/invalid zip/i);

    const oversized = await buildTestZip([
      { name: 'part-01-of-01.md', data: '# hi', declaredUncompressedSize: MAX_IMPORT_UNCOMPRESSED_BYTES + 1 }
    ]);
    await expect(parseImportFile(makeFile('bomb.zip', oversized))).rejects.toThrow(/50 MB/i);

    const traversal = await buildTestZip([{ name: '../evil.md', data: '# nope' }]);
    await expect(parseImportFile(makeFile('evil.zip', traversal))).rejects.toThrow(/path traversal/i);

    const tooMany = await buildTestZip(
      Array.from({ length: MAX_IMPORT_ZIP_ENTRIES + 1 }, (_, i) => ({ name: `f-${i}.md`, data: 'x' }))
    );
    await expect(parseImportFile(makeFile('many.zip', tooMany))).rejects.toThrow(/too many entries/i);
  });
});
