import { getProviderName } from '../../shared/provider-meta.js';
import { normalizeTimestampToMs } from '../../shared/date-utils.js';

export const DEFAULT_MARKDOWN_PART_BYTES = Math.floor(1.5 * 1024 * 1024);

export function getSafeFence(content) {
  const matches = String(content || '').match(/`{3,}/g);
  if (!matches) return '```';
  let maxLen = 2;
  for (const run of matches) {
    if (run.length > maxLen) maxLen = run.length;
  }
  return '`'.repeat(maxLen + 1);
}

export function sanitizeFilenameTitle(title) {
  const clean = String(title || 'conversation')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return clean || 'conversation';
}

export function formatIsoDateYmd(date = new Date()) {
  const normalized = typeof date === 'number' ? (normalizeTimestampToMs(date) ?? date) : date;
  const d = normalized instanceof Date ? normalized : new Date(normalized);
  return d.toISOString().slice(0, 10);
}

export function buildMarkdownFilename(title, date = new Date(), partIndex = 1, totalParts = 1) {
  const slug = sanitizeFilenameTitle(title);
  const ymd = formatIsoDateYmd(date);
  if (totalParts <= 1) {
    return `phero-${slug}-${ymd}.md`;
  }
  const padWidth = Math.max(2, String(totalParts).length);
  const p = String(partIndex).padStart(padWidth, '0');
  const t = String(totalParts).padStart(padWidth, '0');
  return `phero-${slug}-${ymd}-part-${p}-of-${t}.md`;
}

const UNTRUSTED_BOUNDARY_RE = /^(---|=== (?:INSTRUCTIONS|CONTEXT|IMPORTANT CONTEXT|PREVIOUS WORK|CONVERSATION HISTORY|RECENT CONVERSATION) ===)$/gm;

function escapeUntrustedBoundaries(text) {
  return String(text || '').replace(UNTRUSTED_BOUNDARY_RE, '\\$1');
}

export function renderMessageBlocksToMarkdown(blocks = []) {
  return blocks
    .map(block => {
      if (block.type === 'code') {
        const code = String(block.code || '');
        const fence = getSafeFence(code);
        const lang = block.language || '';
        return `${fence}${lang}\n${code}\n${fence}`;
      }
      if (block.type === 'image') {
        if (block.placeholder) return block.placeholder;
        const label = block.alt || block.name;
        return label ? `[Image: ${label}]` : '[Image attached]';
      }
      if (block.type === 'file') {
        if (block.placeholder) return block.placeholder;
        const label = block.name;
        return label ? `[File: ${label}]` : '[File attached]';
      }
      return escapeUntrustedBoundaries(String(block.text || '').trim());
    })
    .filter(Boolean)
    .join('\n\n');
}

function getProviderDisplayName(sourceProvider) {
  if (!sourceProvider) return 'Unknown';
  return getProviderName(sourceProvider) || (sourceProvider.charAt(0).toUpperCase() + sourceProvider.slice(1));
}

function getRoleDisplay(role) {
  if (role === 'user') return 'User';
  if (role === 'assistant') return 'Assistant';
  return 'System';
}

export function buildConversationHeader(conversation, options = {}) {
  const title = conversation?.title || 'Conversation';
  const source = getProviderDisplayName(conversation?.sourceProvider);
  const capturedIso = options.capturedAt
    ? new Date(typeof options.capturedAt === 'number' ? (normalizeTimestampToMs(options.capturedAt) ?? options.capturedAt) : options.capturedAt).toISOString()
    : new Date().toISOString();
  const messages = conversation?.messages || [];
  const completeness = options.completeness || 'COMPLETE';
  const method = options.method || 'API';
  const pheroVersion = options.pheroVersion || '0.7.4';
  const roleCounts = options.roleCounts || (() => {
    const c = { user: 0, assistant: 0, system: 0, tool: 0, hidden: 0, other: 0 };
    for (const m of messages) {
      if (m?.role === 'user') c.user++;
      else if (m?.role === 'assistant') c.assistant++;
      else if (m?.role === 'system') c.system++;
      else if (m?.role === 'tool') c.tool++;
      else c.other++;
    }
    c.visibleTurns = c.user + c.assistant;
    return c;
  })();
  const visibleTurns = roleCounts.visibleTurns ?? ((roleCounts.user ?? 0) + (roleCounts.assistant ?? 0));

  const branchInfo = options.branchInfo || conversation?.metadata?.branchInfo || null;
  const branchText = branchInfo && branchInfo.alternateCount > 0
    ? ` · Branch ${branchInfo.exportedBranchIndex} of ${branchInfo.totalBranches} (${branchInfo.alternateCount} ${branchInfo.alternateCount === 1 ? 'alternate' : 'alternates'})`
    : '';
  const altVersions = options.alternateVersionsCount ?? conversation?.metadata?.alternateVersionsCount ?? 0;
  const altText = !branchText && altVersions > 0
    ? ` · Active branch only (${altVersions} alternate ${altVersions === 1 ? 'answer' : 'answers'} skipped)`
    : '';

  const totalRawCount = roleCounts.totalRaw ?? messages.length;
  const shownTurns = roleCounts.shownTurns ?? visibleTurns;
  const emptyCount = roleCounts.empty ?? 0;
  const emptyField = emptyCount > 0 ? `,empty:${emptyCount}` : '';
  const frontMatter = [
    '---',
    `source: ${source}`,
    `captured_at: ${capturedIso}`,
    `status: ${completeness}`,
    `method: ${method}`,
    `phero_version: ${pheroVersion}`,
    ...(completeness !== 'COMPLETE' ? ['partial_history: true'] : []),
    'resume: last_assistant',
    'code: verbatim',
    `counts: {total:${totalRawCount},shown:${shownTurns},visible:${shownTurns},user:${roleCounts.user ?? 0},assistant:${roleCounts.assistant ?? 0},tool_calls:${roleCounts.toolCalls ?? 0},tool:${roleCounts.tool ?? 0},hidden:${roleCounts.hidden ?? 0},system:${roleCounts.system ?? 0}${emptyField},other:${roleCounts.other ?? 0}}`,
    '---'
  ].join('\n');

  const extraCounts = [];
  if ((roleCounts.hidden ?? 0) > 0) extraCounts.push(`${roleCounts.hidden} hidden`);
  if ((roleCounts.toolCalls ?? 0) > 0) extraCounts.push(`${roleCounts.toolCalls} tool-call`);
  if ((roleCounts.tool ?? 0) > 0) extraCounts.push(`${roleCounts.tool} tool`);
  if ((roleCounts.system ?? 0) > 0) extraCounts.push(`${roleCounts.system} system`);
  if (emptyCount > 0) extraCounts.push(`${emptyCount} empty`);
  const countDetail = extraCounts.length > 0 ? ` (${extraCounts.join(', ')} separate)` : '';

  return [
    frontMatter,
    '',
    `# ${title}`,
    `Source: ${source} · Captured: ${capturedIso} · Messages: ${shownTurns}${countDetail} · Completeness: ${completeness}${branchText}${altText}`
  ].join('\n');
}

export function renderSingleMessageMarkdown(msg, index) {
  const heading = `## ${index + 1}. ${getRoleDisplay(msg?.role)}`;
  const body = renderMessageBlocksToMarkdown(msg?.content);
  return `${heading}\n${body}`;
}

export function renderConversationToMarkdown(conversation, options = {}) {
  const header = buildConversationHeader(conversation, options);
  const messages = conversation?.messages || [];

  const bodyParts = messages.map((msg, index) => renderSingleMessageMarkdown(msg, index));

  if (bodyParts.length === 0) {
    return `${header}\n`;
  }
  return `${header}\n\n${bodyParts.join('\n\n')}\n`;
}

const SHARED_TEXT_ENCODER = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

export function utf8ByteLength(str) {
  if (SHARED_TEXT_ENCODER) {
    return SHARED_TEXT_ENCODER.encode(str).byteLength;
  }
  return Buffer.byteLength(str, 'utf8');
}

function buildMultiPartToc(ranges, filenames, maxBytes) {
  if (ranges.length <= 1) return '';
  const pad = Math.max(2, String(ranges.length).length);
  const compact = maxBytes < 4096;
  const lines = ['## Table of Contents'];
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i];
    const pStr = String(i + 1).padStart(pad, '0');
    const tStr = String(ranges.length).padStart(pad, '0');
    if (compact) {
      lines.push(`- Part ${pStr}/${tStr}: Messages ${r.startTurn}-${r.endTurn}`);
    } else {
      lines.push(`- Part ${pStr} of ${tStr} (\`${filenames[i]}\`): Messages ${r.startTurn}-${r.endTurn}`);
    }
  }
  return lines.join('\n');
}

function makePartHeader(baseHeader, partIndex, totalParts, tocBlock = '') {
  const pad = Math.max(2, String(totalParts).length);
  const partLabel = `Part ${String(partIndex).padStart(pad, '0')} of ${String(totalParts).padStart(pad, '0')}`;
  const titleLine = baseHeader ? `${baseHeader} · ${partLabel}` : `# ${partLabel}`;
  return tocBlock ? `${titleLine}\n\n${tocBlock}\n\n` : `${titleLine}\n\n`;
}

function packRangesByByteLength(lengths, maxBytes, reserveBytes) {
  const ranges = [];
  let startIdx = 0;
  let currentBytes = reserveBytes;

  for (let i = 0; i < lengths.length; i++) {
    const secBytes = lengths[i] + 2;
    if (i > startIdx && currentBytes + secBytes > maxBytes) {
      ranges.push({
        startIdx,
        endIdx: i - 1,
        startTurn: startIdx + 1,
        endTurn: i,
        bodyBytes: currentBytes - reserveBytes
      });
      startIdx = i;
      currentBytes = reserveBytes + secBytes;
    } else {
      currentBytes += secBytes;
    }
  }
  if (startIdx < lengths.length) {
    ranges.push({
      startIdx,
      endIdx: lengths.length - 1,
      startTurn: startIdx + 1,
      endTurn: lengths.length,
      bodyBytes: currentBytes - reserveBytes
    });
  }
  return ranges;
}

/**
 * Plans multi-part markdown splitting in a single O(1)-string-memory pass over
 * `conversation.messages`, without holding the full 40 MB markdown string.
 */
export function planConversationMarkdownParts(conversation, maxBytes = DEFAULT_MARKDOWN_PART_BYTES, options = {}) {
  const title = options.title || conversation?.title || 'conversation';
  const date = options.date || new Date();
  const header = buildConversationHeader(conversation, options);
  const messages = conversation?.messages || [];

  if (messages.length === 0) {
    const content = `${header}\n`;
    const bytes = utf8ByteLength(content);
    return {
      header,
      tocBlock: '',
      totalParts: 1,
      filenames: [buildMarkdownFilename(title, date, 1, 1)],
      ranges: [],
      totalBytes: bytes,
      estimatedChars: content.length
    };
  }

  const sectionBytes = new Array(messages.length);
  let totalSectionBytes = 0;
  let totalSectionChars = 0;
  for (let i = 0; i < messages.length; i++) {
    const sec = renderSingleMessageMarkdown(messages[i], i);
    const len = utf8ByteLength(sec);
    sectionBytes[i] = len;
    totalSectionBytes += len;
    totalSectionChars += sec.length;
  }

  const singleTotalBytes = utf8ByteLength(`${header}\n\n`) + totalSectionBytes + Math.max(0, messages.length - 1) * 2 + 1;
  if (singleTotalBytes <= maxBytes || messages.length <= 1) {
    return {
      header,
      tocBlock: '',
      totalParts: 1,
      filenames: [buildMarkdownFilename(title, date, 1, 1)],
      ranges: [{ startIdx: 0, endIdx: messages.length - 1, startTurn: 1, endTurn: messages.length }],
      totalBytes: singleTotalBytes,
      estimatedChars: header.length + 2 + totalSectionChars + Math.max(0, messages.length - 1) * 2 + 1
    };
  }

  // Two-pass range packing so TOC overhead is included in each part's byte budget
  let reserveBytes = utf8ByteLength(makePartHeader(header, 99, 99, ''));
  let ranges = packRangesByByteLength(sectionBytes, maxBytes, reserveBytes);
  let filenames = ranges.map((_, idx) => buildMarkdownFilename(title, date, idx + 1, ranges.length));
  let tocBlock = buildMultiPartToc(ranges, filenames, maxBytes);

  for (let pass = 0; pass < 5 && ranges.length > 1; pass++) {
    const actualReserve = utf8ByteLength(makePartHeader(header, ranges.length, ranges.length, tocBlock));
    if (actualReserve <= reserveBytes) break;
    reserveBytes = actualReserve;
    ranges = packRangesByByteLength(sectionBytes, maxBytes, reserveBytes);
    filenames = ranges.map((_, idx) => buildMarkdownFilename(title, date, idx + 1, ranges.length));
    tocBlock = buildMultiPartToc(ranges, filenames, maxBytes);
  }

  const totalParts = ranges.length;
  const finalToc = totalParts > 1 ? buildMultiPartToc(ranges, filenames, maxBytes) : '';
  let totalBytes = 0;
  for (let i = 0; i < ranges.length; i++) {
    const partHeaderStr = totalParts > 1 ? makePartHeader(header, i + 1, totalParts, finalToc) : `${header}\n\n`;
    totalBytes += utf8ByteLength(partHeaderStr) + ranges[i].bodyBytes + 1;
  }

  return {
    header,
    tocBlock: finalToc,
    totalParts,
    filenames,
    ranges,
    totalBytes,
    estimatedChars: totalBytes
  };
}

/**
 * Streams rendered markdown parts one part at a time so multi-part 40 MB chats
 * never hold duplicate full copies in memory.
 */
export function* streamConversationMarkdownParts(conversation, maxBytes = DEFAULT_MARKDOWN_PART_BYTES, options = {}) {
  const messages = conversation?.messages || [];
  const plan = planConversationMarkdownParts(conversation, maxBytes, options);

  if (messages.length === 0) {
    const content = `${plan.header}\n`;
    yield {
      partIndex: 1,
      totalParts: 1,
      filename: plan.filenames[0],
      content,
      byteLength: utf8ByteLength(content)
    };
    return;
  }

  for (let i = 0; i < plan.ranges.length; i++) {
    const range = plan.ranges[i];
    const partIndex = i + 1;
    const partHeader = plan.totalParts > 1
      ? makePartHeader(plan.header, partIndex, plan.totalParts, plan.tocBlock)
      : `${plan.header}\n\n`;

    const sections = [];
    for (let mIdx = range.startIdx; mIdx <= range.endIdx; mIdx++) {
      sections.push(renderSingleMessageMarkdown(messages[mIdx], mIdx));
    }
    const content = `${partHeader}${sections.join('\n\n')}\n`;
    yield {
      partIndex,
      totalParts: plan.totalParts,
      filename: plan.filenames[i],
      content,
      byteLength: utf8ByteLength(content)
    };
  }
}

/**
 * Splits a rendered markdown conversation at message boundaries (`\n\n## `)
 * into <= maxBytes parts, preserving the title/metadata header and TOC on multi-part files.
 */
export function splitMarkdown(md, maxBytes = DEFAULT_MARKDOWN_PART_BYTES, options = {}) {
  const title = options.title || 'conversation';
  const date = options.date || new Date();
  const totalBytes = utf8ByteLength(md);

  if (totalBytes <= maxBytes) {
    return [{
      partIndex: 1,
      totalParts: 1,
      filename: buildMarkdownFilename(title, date, 1, 1),
      content: md,
      byteLength: totalBytes
    }];
  }

  const firstSectionIdx = md.indexOf('\n\n## ');
  const header = firstSectionIdx !== -1 ? md.slice(0, firstSectionIdx) : '';
  const body = firstSectionIdx !== -1 ? md.slice(firstSectionIdx + 2) : md;
  const sections = body.split(/\n\n(?=## )/).filter(Boolean);

  if (sections.length <= 1) {
    return [{
      partIndex: 1,
      totalParts: 1,
      filename: buildMarkdownFilename(title, date, 1, 1),
      content: md,
      byteLength: totalBytes
    }];
  }

  const sectionBytes = sections.map(s => utf8ByteLength(s));
  let reserveBytes = utf8ByteLength(makePartHeader(header, 99, 99, ''));
  let ranges = packRangesByByteLength(sectionBytes, maxBytes, reserveBytes);
  let filenames = ranges.map((_, idx) => buildMarkdownFilename(title, date, idx + 1, ranges.length));
  let tocBlock = buildMultiPartToc(ranges, filenames, maxBytes);

  for (let pass = 0; pass < 5 && ranges.length > 1; pass++) {
    const actualReserve = utf8ByteLength(makePartHeader(header, ranges.length, ranges.length, tocBlock));
    if (actualReserve <= reserveBytes) break;
    reserveBytes = actualReserve;
    ranges = packRangesByByteLength(sectionBytes, maxBytes, reserveBytes);
    filenames = ranges.map((_, idx) => buildMarkdownFilename(title, date, idx + 1, ranges.length));
    tocBlock = buildMultiPartToc(ranges, filenames, maxBytes);
  }

  const totalParts = ranges.length;
  const finalToc = totalParts > 1 ? buildMultiPartToc(ranges, filenames, maxBytes) : '';

  return ranges.map((range, idx) => {
    const partIndex = idx + 1;
    const partHeader = totalParts > 1
      ? makePartHeader(header, partIndex, totalParts, finalToc)
      : (header ? `${header}\n\n` : '');
    const chunkSections = sections.slice(range.startIdx, range.endIdx + 1);
    const content = `${partHeader}${chunkSections.join('\n\n')}\n`;
    return {
      partIndex,
      totalParts,
      filename: filenames[idx],
      content,
      byteLength: utf8ByteLength(content)
    };
  });
}
