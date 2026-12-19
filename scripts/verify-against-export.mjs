import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function extractActiveBranchFromExport(conversation) {
  const mapping = conversation?.mapping || {};
  const currentNode = conversation?.current_node || null;
  const chain = [];
  const visited = new Set();
  let curr = currentNode;

  while (curr && mapping[curr] && !visited.has(curr)) {
    visited.add(curr);
    const node = mapping[curr];
    chain.push(node);
    curr = node.parent;
  }
  chain.reverse();

  const rawMessages = chain.filter(n => n?.message).map(n => n.message);
  const roleCounts = {
    user: 0,
    assistant: 0,
    system: 0,
    tool: 0,
    hidden: 0,
    other: 0,
    visibleTurns: 0,
    totalRaw: 0
  };

  let alternateVersionsCount = 0;
  for (const node of Object.values(mapping)) {
    if (Array.isArray(node?.children) && node.children.length > 1) {
      alternateVersionsCount += node.children.length - 1;
    }
  }

  for (const msg of rawMessages) {
    roleCounts.totalRaw++;
    if (msg.metadata?.is_visually_hidden_from_conversation === true) {
      roleCounts.hidden++;
      continue;
    }
    const role = msg.author?.role;
    if (role === 'user') {
      roleCounts.user++;
      roleCounts.visibleTurns++;
    } else if (role === 'assistant') {
      roleCounts.assistant++;
      roleCounts.visibleTurns++;
    } else if (role === 'system') {
      roleCounts.system++;
      if (msg.metadata?.is_user_system_message || msg.content?.content_type === 'user_editable_context') {
        roleCounts.visibleTurns++;
      }
    } else if (role === 'tool') {
      roleCounts.tool++;
    } else {
      roleCounts.other++;
    }
  }

  const messageIdHashes = rawMessages
    .map(m => m?.id)
    .filter(id => id !== undefined && id !== null && String(id).length > 0)
    .map(id => sha256Hex(String(id)));

  return {
    id: conversation?.id || conversation?.conversation_id || null,
    title: conversation?.title || '',
    totalMessages: messageIdHashes.length,
    roleCounts,
    alternateVersionsCount,
    firstMessageIdHash: messageIdHashes[0] || null,
    lastMessageIdHash: messageIdHashes[messageIdHashes.length - 1] || null,
    messageIdHashes
  };
}

/**
 * Compares an extracted official export conversation against a PHERO verification report.
 */
export function compareExportWithReport(exportData, report) {
  const mismatches = [];
  let firstMismatchIndex = -1;

  if (exportData.totalMessages !== report.totalMessages) {
    mismatches.push(`totalMessages mismatch: export=${exportData.totalMessages}, report=${report.totalMessages}`);
  }

  if (exportData.firstMessageIdHash !== report.firstMessageIdHash) {
    mismatches.push(`firstMessageIdHash mismatch: export=${exportData.firstMessageIdHash}, report=${report.firstMessageIdHash}`);
  }

  if (exportData.lastMessageIdHash !== report.lastMessageIdHash) {
    mismatches.push(`lastMessageIdHash mismatch: export=${exportData.lastMessageIdHash}, report=${report.lastMessageIdHash}`);
  }

  const roleKeys = ['user', 'assistant', 'system', 'tool', 'hidden', 'other', 'visibleTurns', 'totalRaw'];
  for (const key of roleKeys) {
    const expVal = exportData.roleCounts?.[key] ?? 0;
    const repVal = report.roleCounts?.[key] ?? 0;
    if (expVal !== repVal) {
      mismatches.push(`roleCounts.${key} mismatch: export=${expVal}, report=${repVal}`);
    }
  }

  const expHashes = exportData.messageIdHashes || [];
  const repHashes = report.messageIdHashes || [];
  const maxLen = Math.max(expHashes.length, repHashes.length);
  for (let i = 0; i < maxLen; i++) {
    if (expHashes[i] !== repHashes[i]) {
      firstMismatchIndex = i;
      mismatches.push(`messageIdHashes[${i}] mismatch: export=${expHashes[i] ?? '<missing>'}, report=${repHashes[i] ?? '<missing>'}`);
      break;
    }
  }

  return {
    pass: mismatches.length === 0,
    firstMismatchIndex,
    mismatches,
    exportSummary: {
      id: exportData.id,
      title: exportData.title,
      totalMessages: exportData.totalMessages,
      roleCounts: exportData.roleCounts,
      alternateVersionsCount: exportData.alternateVersionsCount
    },
    reportSummary: {
      status: report.status,
      totalMessages: report.totalMessages,
      roleCounts: report.roleCounts
    }
  };
}

/**
 * Extracts `conversations*.json` entries from a standard ZIP buffer using Node built-in zlib.
 */
export function readConversationJsonEntriesFromZip(zipBuf) {
  const entries = [];
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65557); i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: End of Central Directory not found.');
  }
  const cdCount = zipBuf.readUInt16LE(eocdOffset + 10);
  let cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < cdCount; i++) {
    if (zipBuf.readUInt32LE(cdOffset) !== 0x02014b50) break;
    const method = zipBuf.readUInt16LE(cdOffset + 10);
    const compSize = zipBuf.readUInt32LE(cdOffset + 20);
    const nameLen = zipBuf.readUInt16LE(cdOffset + 28);
    const extraLen = zipBuf.readUInt16LE(cdOffset + 30);
    const commentLen = zipBuf.readUInt16LE(cdOffset + 32);
    const localOffset = zipBuf.readUInt32LE(cdOffset + 42);
    const fileName = zipBuf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');
    cdOffset += 46 + nameLen + extraLen + commentLen;

    const baseName = path.posix.basename(fileName);
    if (!/^conversations(-\d+)?\.json$/i.test(baseName)) continue;

    if (zipBuf.readUInt32LE(localOffset) !== 0x04034b50) continue;
    const lNameLen = zipBuf.readUInt16LE(localOffset + 26);
    const lExtraLen = zipBuf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compressed = zipBuf.subarray(dataStart, dataStart + compSize);

    let raw;
    if (method === 0) {
      raw = compressed;
    } else if (method === 8) {
      raw = zlib.inflateRawSync(compressed);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${fileName}`);
    }
    entries.push({ fileName, text: raw.toString('utf8') });
  }
  return entries;
}

/**
 * Streams a top-level JSON array of conversation objects from disk without loading all into RAM.
 */
export async function findConversationInJsonStream(readable, query) {
  const target = String(query || '').trim().toLowerCase();
  let inArray = false;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let objectBuf = '';

  const matchesQuery = obj => {
    const id = String(obj?.id || obj?.conversation_id || '').toLowerCase();
    const title = String(obj?.title || '').toLowerCase();
    return id === target || title === target || (title && title.includes(target));
  };

  for await (const chunk of readable) {
    const str = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (!inArray) {
        if (ch === '[') inArray = true;
        continue;
      }

      if (depth === 0) {
        if (ch === '{') {
          depth = 1;
          objectBuf = '{';
          inString = false;
          escaped = false;
        }
        continue;
      }

      objectBuf += ch;
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const parsed = JSON.parse(objectBuf);
          objectBuf = '';
          if (matchesQuery(parsed)) return parsed;
        }
      }
    }
  }
  return null;
}

export async function findConversationInExportPath(exportPath, query) {
  const resolved = path.resolve(exportPath);
  const stat = fs.statSync(resolved);

  if (stat.isDirectory()) {
    const files = fs.readdirSync(resolved)
      .filter(f => /^conversations(-\d+)?\.json$/i.test(f))
      .sort();
    for (const file of files) {
      const found = await findConversationInJsonStream(
        fs.createReadStream(path.join(resolved, file), { encoding: 'utf8' }),
        query
      );
      if (found) return found;
    }
    return null;
  }

  if (resolved.toLowerCase().endsWith('.zip')) {
    const entries = readConversationJsonEntriesFromZip(fs.readFileSync(resolved));
    for (const entry of entries) {
      const list = JSON.parse(entry.text);
      if (!Array.isArray(list)) continue;
      const target = String(query || '').trim().toLowerCase();
      const hit = list.find(c => {
        const id = String(c?.id || c?.conversation_id || '').toLowerCase();
        const title = String(c?.title || '').toLowerCase();
        return id === target || title === target || (title && title.includes(target));
      });
      if (hit) return hit;
    }
    return null;
  }

  return findConversationInJsonStream(fs.createReadStream(resolved, { encoding: 'utf8' }), query);
}

async function runCli() {
  const [, , exportPath, query, reportPath] = process.argv;
  if (!exportPath || !query || !reportPath) {
    console.error('Usage: npm run verify:export -- <conversations.json|export.zip|dir> <conversationId-or-title> <phero-verification-report.json>');
    process.exit(2);
  }
  const conversation = await findConversationInExportPath(exportPath, query);
  if (!conversation) {
    console.error(`FAIL: Conversation "${query}" not found in ${exportPath}`);
    process.exit(1);
  }
  const report = JSON.parse(fs.readFileSync(path.resolve(reportPath), 'utf8'));
  const exportData = extractActiveBranchFromExport(conversation);
  const result = compareExportWithReport(exportData, report);

  if (result.pass) {
    console.log(`PASS: ${exportData.title || exportData.id} (${exportData.totalMessages} messages, exact SHA-256 id order match)`);
    console.log('Roles:', JSON.stringify(exportData.roleCounts));
    process.exit(0);
  } else {
    console.error(`FAIL: ${exportData.title || exportData.id} (firstMismatchIndex=${result.firstMismatchIndex})`);
    for (const line of result.mismatches) {
      console.error(`  - ${line}`);
    }
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runCli().catch(err => {
    console.error(`FAIL: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
