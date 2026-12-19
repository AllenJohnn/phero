import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  extractActiveBranchFromExport,
  compareExportWithReport,
  findConversationInExportPath
} from '../../scripts/verify-against-export.mjs';
import { sha256HexSync } from '@/adapters/chatgpt/verification-report.js';

function makeTestZipBuffer(files) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const comp = zlib.deflateRawSync(file.data);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt32LE(comp.length, 18);
    localHeader.writeUInt32LE(file.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localParts.push(localHeader, nameBuf, comp);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(8, 10);
    cdHeader.writeUInt32LE(comp.length, 20);
    cdHeader.writeUInt32LE(file.data.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt32LE(offset, 42);
    cdParts.push(cdHeader, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cdSize = cdParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, ...cdParts, eocd]);
}

function makeLinearExportConv(id, title, count = 40) {
  const mapping = {
    root: { id: 'root', parent: null, children: ['n-0'], message: null }
  };
  for (let i = 0; i < count; i++) {
    mapping[`n-${i}`] = {
      id: `n-${i}`,
      parent: i === 0 ? 'root' : `n-${i - 1}`,
      children: i === count - 1 ? [] : [`n-${i + 1}`],
      message: {
        id: `m-${i}`,
        author: { role: i % 2 === 0 ? 'user' : 'assistant' },
        create_time: 1700000000 + i * 10,
        content: { content_type: 'text', parts: [`turn ${i}`] }
      }
    };
  }
  return { id, title, current_node: `n-${count - 1}`, mapping };
}

function makeReportFromIds(ids, roleCounts, status = 'COMPLETE') {
  const messageIdHashes = ids.map(id => sha256HexSync(id));
  return {
    status,
    totalMessages: ids.length,
    roleCounts,
    firstMessageIdHash: messageIdHashes[0] || null,
    lastMessageIdHash: messageIdHashes[messageIdHashes.length - 1] || null,
    messageIdHashes
  };
}

describe('verify-against-export CLI helpers', () => {
  const linearConv = makeLinearExportConv('conv-40', 'Linear Forty', 40);
  const regenConv = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-regenerated.json'), 'utf8')
  );

  it('passes on an exact complete match', () => {
    const exp = extractActiveBranchFromExport(linearConv);
    const ids = Array.from({ length: 40 }, (_, i) => `m-${i}`);
    const report = makeReportFromIds(ids, exp.roleCounts);
    const res = compareExportWithReport(exp, report);
    expect(res.pass).toBe(true);
    expect(res.firstMismatchIndex).toBe(-1);
  });

  it('fails on truncated capture missing oldest 20 messages', () => {
    const exp = extractActiveBranchFromExport(linearConv);
    const ids = Array.from({ length: 20 }, (_, i) => `m-${i + 20}`);
    const report = makeReportFromIds(ids, { ...exp.roleCounts, user: 10, assistant: 10, visibleTurns: 20, totalRaw: 20 }, 'PARTIAL');
    const res = compareExportWithReport(exp, report);
    expect(res.pass).toBe(false);
    expect(res.firstMismatchIndex).toBe(0);
    expect(res.mismatches.some(m => m.includes('totalMessages'))).toBe(true);
  });

  it('fails on missing middle page and reports exact mismatch index', () => {
    const exp = extractActiveBranchFromExport(linearConv);
    const ids = [
      ...Array.from({ length: 15 }, (_, i) => `m-${i}`),
      ...Array.from({ length: 15 }, (_, i) => `m-${i + 25}`)
    ];
    const report = makeReportFromIds(ids, { ...exp.roleCounts, totalRaw: 30, visibleTurns: 30 });
    const res = compareExportWithReport(exp, report);
    expect(res.pass).toBe(false);
    expect(res.firstMismatchIndex).toBe(15);
  });

  it('fails on duplicated page and reports exact mismatch index', () => {
    const exp = extractActiveBranchFromExport(linearConv);
    const ids = [
      ...Array.from({ length: 20 }, (_, i) => `m-${i}`),
      ...Array.from({ length: 5 }, (_, i) => `m-${i + 15}`),
      ...Array.from({ length: 20 }, (_, i) => `m-${i + 20}`)
    ];
    const report = makeReportFromIds(ids, { ...exp.roleCounts, totalRaw: 45, visibleTurns: 45 });
    const res = compareExportWithReport(exp, report);
    expect(res.pass).toBe(false);
    expect(res.firstMismatchIndex).toBe(20);
  });

  it('matches active branch only for regenerated-answer fixture', () => {
    const exp = extractActiveBranchFromExport(regenConv);
    expect(exp.alternateVersionsCount).toBe(2);
    const report = makeReportFromIds(['msg-s1', 'msg-u1', 'msg-a1-v3', 'msg-t1', 'msg-a2'], exp.roleCounts);
    const res = compareExportWithReport(exp, report);
    expect(res.pass).toBe(true);
  });

  it('streams sharded conversations-*.json files from a directory and zip archive', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phero-export-test-'));
    try {
      const shard0 = [makeLinearExportConv('conv-a', 'First Shard', 4)];
      const shard1 = [linearConv];
      fs.writeFileSync(path.join(tmpDir, 'conversations-000.json'), JSON.stringify(shard0));
      fs.writeFileSync(path.join(tmpDir, 'conversations-001.json'), JSON.stringify(shard1));

      const foundInDir = await findConversationInExportPath(tmpDir, 'Linear Forty');
      expect(foundInDir?.id).toBe('conv-40');

      const zipBuf = makeTestZipBuffer([
        { name: 'conversations-000.json', data: Buffer.from(JSON.stringify(shard0)) },
        { name: 'conversations-001.json', data: Buffer.from(JSON.stringify(shard1)) }
      ]);
      const zipPath = path.join(tmpDir, 'export.zip');
      fs.writeFileSync(zipPath, zipBuf);

      const foundInZip = await findConversationInExportPath(zipPath, 'conv-40');
      expect(foundInZip?.title).toBe('Linear Forty');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
