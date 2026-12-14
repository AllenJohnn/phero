import { AdapterRegistry } from '../../adapters/registry.js';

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
  const d = date instanceof Date ? date : new Date(date);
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
        const label = block.alt || block.name || 'image';
        return `[Image: ${label}]`;
      }
      if (block.type === 'file') {
        const label = block.name || 'attached_file';
        return `[File: ${label}]`;
      }
      return String(block.text || '').trim();
    })
    .filter(Boolean)
    .join('\n\n');
}

function getProviderDisplayName(sourceProvider) {
  if (!sourceProvider) return 'Unknown';
  try {
    const adapter = AdapterRegistry.getInstance().getAdapter(sourceProvider);
    if (adapter?.name) return adapter.name;
  } catch {}
  return sourceProvider.charAt(0).toUpperCase() + sourceProvider.slice(1);
}

function getRoleDisplay(role) {
  if (role === 'user') return 'User';
  if (role === 'assistant') return 'Assistant';
  return 'System';
}

export function renderConversationToMarkdown(conversation, options = {}) {
  const title = conversation?.title || 'Conversation';
  const source = getProviderDisplayName(conversation?.sourceProvider);
  const capturedIso = options.capturedAt
    ? new Date(options.capturedAt).toISOString()
    : new Date().toISOString();
  const messages = conversation?.messages || [];
  const completeness = options.completeness || 'COMPLETE';

  const branchInfo = options.branchInfo || conversation?.metadata?.branchInfo || null;
  const branchText = branchInfo && branchInfo.alternateCount > 0
    ? ` · Branch ${branchInfo.exportedBranchIndex} of ${branchInfo.totalBranches} (${branchInfo.alternateCount} ${branchInfo.alternateCount === 1 ? 'alternate' : 'alternates'})`
    : '';

  const header = [
    `# ${title}`,
    `Source: ${source} · Captured: ${capturedIso} · Messages: ${messages.length} · Completeness: ${completeness}${branchText}`
  ].join('\n');

  const bodyParts = messages.map((msg, index) => {
    const heading = `## ${index + 1}. ${getRoleDisplay(msg.role)}`;
    const body = renderMessageBlocksToMarkdown(msg.content);
    return `${heading}\n${body}`;
  });

  if (bodyParts.length === 0) {
    return `${header}\n`;
  }
  return `${header}\n\n${bodyParts.join('\n\n')}\n`;
}

function utf8ByteLength(str) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).byteLength;
  }
  return Buffer.byteLength(str, 'utf8');
}

/**
 * Splits a rendered markdown conversation at message boundaries (`\n\n## `)
 * into <= maxBytes parts, preserving the title/metadata header on every part.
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

  // Extract header before first "## " section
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

  // Reserve room for part header line
  const makePartHeader = (idx, total) => {
    const pad = Math.max(2, String(total).length);
    const partLabel = `Part ${String(idx).padStart(pad, '0')} of ${String(total).padStart(pad, '0')}`;
    return header ? `${header} · ${partLabel}\n\n` : `# ${partLabel}\n\n`;
  };

  // Greedy bin-packing across message boundaries (estimate overhead from 99 parts max)
  const reserveBytes = utf8ByteLength(makePartHeader(1, 99));
  const rawChunks = [];
  let current = [];
  let currentBytes = reserveBytes;

  for (const section of sections) {
    const secBytes = utf8ByteLength(section) + 2;
    if (current.length > 0 && currentBytes + secBytes > maxBytes) {
      rawChunks.push(current);
      current = [section];
      currentBytes = reserveBytes + secBytes;
    } else {
      current.push(section);
      currentBytes += secBytes;
    }
  }
  if (current.length > 0) {
    rawChunks.push(current);
  }

  const totalParts = rawChunks.length;
  return rawChunks.map((chunkSections, idx) => {
    const partIndex = idx + 1;
    const partHeader = totalParts > 1 ? makePartHeader(partIndex, totalParts) : (header ? `${header}\n\n` : '');
    const content = `${partHeader}${chunkSections.join('\n\n')}\n`;
    return {
      partIndex,
      totalParts,
      filename: buildMarkdownFilename(title, date, partIndex, totalParts),
      content,
      byteLength: utf8ByteLength(content)
    };
  });
}
