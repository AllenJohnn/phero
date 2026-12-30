import {
  FRONT_MATTER_DELIMITER,
  TURN_HEADING_PREFIX,
  ROLE_LABELS
} from './markdown-renderer.js';

export const MAX_IMPORT_ZIP_ENTRIES = 200;
export const MAX_IMPORT_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;

const ROLE_BY_LABEL = Object.fromEntries(
  Object.entries(ROLE_LABELS).map(([k, v]) => [v.toLowerCase(), k])
);
const ESCAPED_BOUNDARY_RE = /^\\(---|=== (?:INSTRUCTIONS|CONTEXT|IMPORTANT CONTEXT|PREVIOUS WORK|CONVERSATION HISTORY|RECENT CONVERSATION) ===)$/gm;
const PART_INDEX_RE = /part-(\d+)-of-\d+/i;
const DATE_RANGE_LINE_RE = /^date_range:\s*(.+)$/i;

const textDecoder = new TextDecoder('utf-8');

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const HEADING_PREFIX_ESC = escapeRegex(TURN_HEADING_PREFIX.trim());
const ROLE_PATTERN = Object.values(ROLE_LABELS).map(escapeRegex).join('|');
const TURN_HEADING_RE = new RegExp(`^${HEADING_PREFIX_ESC}\\s+\\d+\\.\\s+(${ROLE_PATTERN})(?:\\s*)$`, 'gm');

function normalizeProviderId(label) {
  const s = String(label || '').trim().toLowerCase();
  if (!s || s === 'unknown') return null;
  if (s.includes('chatgpt') || s.includes('openai')) return 'chatgpt';
  if (s.includes('claude') || s.includes('anthropic')) return 'claude';
  if (s.includes('gemini') || s.includes('bard')) return 'gemini';
  return null;
}

function parseDateRangeValue(raw) {
  if (!raw) return null;
  const parts = String(raw).split(/→|->/).map(s => s.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const start = parts[0];
  const end = parts[1] || parts[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return null;
  return { start, end };
}

function parseFrontMatter(text) {
  const delim = FRONT_MATTER_DELIMITER;
  if (!text.startsWith(`${delim}\n`) && !text.startsWith(`${delim}\r\n`)) {
    return { meta: {}, body: text };
  }
  const endMatch = text.match(new RegExp(`^${escapeRegex(delim)}\\r?\\n([\\s\\S]*?)\\r?\\n${escapeRegex(delim)}(?:\\r?\\n|$)`));
  if (!endMatch) return { meta: {}, body: text };
  const meta = {};
  for (const rawLine of endMatch[1].split(/\r?\n/)) {
    const idx = rawLine.indexOf(':');
    if (idx <= 0) continue;
    const key = rawLine.slice(0, idx).trim().toLowerCase();
    const val = rawLine.slice(idx + 1).trim();
    meta[key] = val;
    const dr = DATE_RANGE_LINE_RE.exec(rawLine.trim());
    if (dr) meta.date_range = dr[1].trim();
  }
  return { meta, body: text.slice(endMatch[0].length) };
}

function extractTitle(body) {
  const m = body.match(/^#\s+(.+?)(?:\s*·\s*Part\s+\d+\s+of\s+\d+)?\s*$/m);
  return m ? m[1].trim() : null;
}

function parseMarkdownText(rawText, fallbackTitle = 'Imported Conversation') {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n');
  if (!normalized.trim()) {
    throw new Error('Imported file is empty.');
  }
  const { meta, body } = parseFrontMatter(normalized);
  const title = extractTitle(body) || fallbackTitle;
  const sourceProvider = normalizeProviderId(meta.source);
  const dateRange = parseDateRangeValue(meta.date_range);

  TURN_HEADING_RE.lastIndex = 0;
  const matches = [];
  let match;
  while ((match = TURN_HEADING_RE.exec(body)) !== null) {
    matches.push({
      start: match.index,
      bodyStart: match.index + match[0].length,
      role: ROLE_BY_LABEL[match[1].toLowerCase()] || 'user'
    });
  }

  if (matches.length === 0) {
    // Generic fallback: non-PHERO markdown treated as a single context block.
    return {
      turns: [{ role: 'user', text: normalized.trim() }],
      title,
      sourceProvider,
      dateRange
    };
  }

  const turns = matches.map((entry, idx) => {
    const end = idx + 1 < matches.length ? matches[idx + 1].start : body.length;
    const rawSlice = body.slice(entry.bodyStart, end).replace(/^\n+/, '').replace(/\n+$/, '');
    const text = rawSlice.replace(ESCAPED_BOUNDARY_RE, '$1');
    return { role: entry.role, text };
  });

  return { turns, title, sourceProvider, dateRange };
}

function assertSafeZipPath(entryName) {
  const name = String(entryName || '');
  if (!name || name.includes('\0') || name.startsWith('/') || name.startsWith('\\') || /^[A-Za-z]:/.test(name)) {
    throw new Error('ZIP contains an unsafe file path.');
  }
  const segments = name.split(/[\\/]/);
  if (segments.some(seg => seg === '..')) {
    throw new Error('ZIP contains path traversal entry.');
  }
}

function findEocdOffset(bytes) {
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

async function inflateDeflateRaw(compressedBytes, remainingBudget) {
  const DecompCtor = globalThis.DecompressionStream;
  const StreamCtor = globalThis.ReadableStream;
  if (typeof DecompCtor !== 'function' || typeof StreamCtor !== 'function') {
    throw new Error('ZIP deflate decompression is not supported in this browser.');
  }
  const source = new StreamCtor({
    start(controller) {
      controller.enqueue(compressedBytes);
      controller.close();
    }
  });
  const stream = source.pipeThrough(new DecompCtor('deflate-raw'));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > remainingBudget) {
        await reader.cancel().catch(() => { /* ignore */ });
        throw new Error('ZIP exceeds maximum allowed uncompressed size (50 MB).');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function sortPartEntries(entries) {
  return [...entries].sort((a, b) => {
    const ma = a.name.match(PART_INDEX_RE);
    const mb = b.name.match(PART_INDEX_RE);
    if (ma && mb) return Number(ma[1]) - Number(mb[1]);
    return a.name.localeCompare(b.name);
  });
}

function stripLeadingPartHeader(mdText) {
  const normalized = String(mdText || '').replace(/\r\n/g, '\n');
  TURN_HEADING_RE.lastIndex = 0;
  const m = TURN_HEADING_RE.exec(normalized);
  return m ? normalized.slice(m.index) : '';
}

async function extractMarkdownPartsFromZip(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 22) {
    throw new Error('Invalid or corrupted ZIP file.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(bytes);
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP file (missing directory record).');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  if (totalEntries > MAX_IMPORT_ZIP_ENTRIES) {
    throw new Error(`ZIP contains too many entries (max ${MAX_IMPORT_ZIP_ENTRIES}).`);
  }
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset + cdSize > bytes.length) {
    throw new Error('Invalid ZIP file (truncated central directory).');
  }

  const entries = [];
  let cursor = cdOffset;
  let declaredTotalBytes = 0;
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error('Invalid ZIP central directory entry.');
    }
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd > bytes.length) {
      throw new Error('Invalid ZIP entry filename.');
    }
    const name = textDecoder.decode(bytes.subarray(cursor + 46, nameEnd));
    assertSafeZipPath(name);
    cursor = nameEnd + extraLen + commentLen;

    if (name.endsWith('/') || name.startsWith('__MACOSX/') || !/\.md$/i.test(name)) {
      continue;
    }
    declaredTotalBytes += uncompressedSize;
    if (declaredTotalBytes > MAX_IMPORT_UNCOMPRESSED_BYTES) {
      throw new Error('ZIP exceeds maximum allowed uncompressed size (50 MB).');
    }
    entries.push({ name, method, compressedSize, localOffset });
  }

  if (entries.length === 0) {
    throw new Error('ZIP contains no .md conversation files.');
  }

  const sorted = sortPartEntries(entries);
  const texts = [];
  let actualTotalBytes = 0;

  for (const entry of sorted) {
    const off = entry.localOffset;
    if (off + 30 > bytes.length || view.getUint32(off, true) !== 0x04034b50) {
      throw new Error('Invalid ZIP local file header.');
    }
    const localNameLen = view.getUint16(off + 26, true);
    const localExtraLen = view.getUint16(off + 28, true);
    const dataStart = off + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > bytes.length) {
      throw new Error('Invalid ZIP file (truncated entry data).');
    }
    const compressed = bytes.subarray(dataStart, dataEnd);
    const remaining = MAX_IMPORT_UNCOMPRESSED_BYTES - actualTotalBytes;
    let fileBytes;
    if (entry.method === 0) {
      if (compressed.byteLength > remaining) {
        throw new Error('ZIP exceeds maximum allowed uncompressed size (50 MB).');
      }
      fileBytes = compressed;
    } else if (entry.method === 8) {
      fileBytes = await inflateDeflateRaw(compressed, remaining);
    } else {
      throw new Error(`Unsupported ZIP compression method: ${entry.method}`);
    }
    actualTotalBytes += fileBytes.byteLength;
    texts.push(textDecoder.decode(fileBytes));
  }

  return texts;
}

function titleFromFilename(name = '') {
  const base = String(name || '').replace(/\.(md|zip)$/i, '').replace(/[-_]+/g, ' ').trim();
  return base || 'Imported Conversation';
}

export async function parseImportFile(file) {
  if (!file || typeof file.arrayBuffer !== 'function') {
    throw new Error('No file selected.');
  }
  const name = String(file.name || '').trim();
  const isZip = /\.zip$/i.test(name);
  const isMd = /\.md$/i.test(name);
  if (!isZip && !isMd) {
    throw new Error('Only .md and .zip exports are supported.');
  }
  if (file.size === 0) {
    throw new Error('Imported file is empty.');
  }

  const fallbackTitle = titleFromFilename(name);
  if (isMd) {
    const raw = await file.text();
    return parseMarkdownText(raw, fallbackTitle);
  }

  const buf = await file.arrayBuffer();
  const partTexts = await extractMarkdownPartsFromZip(buf);
  const combined = partTexts
    .map((part, idx) => (idx === 0 ? part : stripLeadingPartHeader(part)))
    .filter(Boolean)
    .join('\n\n');
  return parseMarkdownText(combined, fallbackTitle);
}
