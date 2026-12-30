#!/usr/bin/env node
/**
 * Offline continuation-quality experiment harness (zero network calls).
 *
 * Reads an exported conversation .md file (single or multi-part via repeated --md flags),
 * builds the PHERO handoff prompt, and computes proxy quality metrics:
 * - message coverage
 * - chronological order preservation
 * - key-entity recall against a ground-truth list (--entities "foo,bar,baz" or JSON file)
 * - rough token estimate per part (~chars / 4)
 *
 * Usage:
 *   node scripts/eval-continuation.mjs --md path/to/export.md [--md part2.md] [--entities "a,b,c"] [--dest claude]
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildFileAttachmentPrompt, buildContinuationPrompt } from '../src/core/context/prompt-builder.js';
import { streamConversationMarkdownParts, DEFAULT_MARKDOWN_PART_BYTES } from '../src/core/context/markdown-renderer.js';

function parseImportedMarkdown(markdownText, fallbackTitle = 'Imported Conversation') {
  const raw = String(markdownText || '');
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  const body = fmMatch ? raw.slice(fmMatch[0].length) : raw;
  const title = (body.match(/^#\s+(.+)$/m)?.[1] || fallbackTitle).trim();
  const re = /^##\s+\d+\.\s+(User|Assistant|System|Tool)\s*$/gm;
  const matches = [];
  let m;
  while ((m = re.exec(body)) !== null) matches.push({ index: m.index, end: re.lastIndex, role: m[1].toLowerCase() });
  const messages = matches.map((cur, i) => {
    const slice = body.slice(cur.end, i + 1 < matches.length ? matches[i + 1].index : body.length).replace(/\n---\s*$/, '').trim();
    return { id: `imp-md-${i + 1}`, role: cur.role, content: [{ type: 'text', text: slice }] };
  });
  return { id: `imported-${Date.now()}`, title, sourceProvider: 'chatgpt', createdAt: Date.now(), messages };
}

function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 4);
}

function parseArgs(argv) {
  const args = {
    mdFiles: [],
    entities: [],
    entitiesFile: null,
    dest: 'claude',
    partSizeBytes: DEFAULT_MARKDOWN_PART_BYTES,
    json: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--md' && argv[i + 1]) {
      args.mdFiles.push(argv[++i]);
    } else if (a === '--entities' && argv[i + 1]) {
      args.entities.push(...argv[++i].split(',').map(s => s.trim()).filter(Boolean));
    } else if (a === '--entities-file' && argv[i + 1]) {
      args.entitiesFile = argv[++i];
    } else if (a === '--dest' && argv[i + 1]) {
      args.dest = argv[++i];
    } else if (a === '--part-bytes' && argv[i + 1]) {
      args.partSizeBytes = Number(argv[++i]) || DEFAULT_MARKDOWN_PART_BYTES;
    } else if (a === '--json') {
      args.json = true;
    }
  }
  return args;
}

function loadEntities(args) {
  const list = [...args.entities];
  if (args.entitiesFile) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(args.entitiesFile), 'utf8'));
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item === 'string' && item.trim()) list.push(item.trim());
      }
    }
  }
  return Array.from(new Set(list));
}

function evaluateContinuation({ conversation, parts, prompt, groundTruthEntities, sourceText }) {
  const combinedParts = parts.map(p => p.content).join('\n\n');
  const combinedLower = `${prompt}\n\n${combinedParts}`.toLowerCase();

  let coveredMessages = 0;
  let lastPos = -1;
  let orderPreserved = true;

  for (const msg of conversation.messages) {
    const firstText = (msg.content || [])
      .map(b => b.text || b.code || '')
      .join(' ')
      .trim();
    const probe = firstText.slice(0, Math.min(40, firstText.length));
    if (!probe) {
      coveredMessages++;
      continue;
    }
    const idx = combinedParts.indexOf(probe, Math.max(0, lastPos));
    if (idx !== -1) {
      coveredMessages++;
      lastPos = idx;
    } else if (combinedParts.includes(probe)) {
      coveredMessages++;
      orderPreserved = false;
    }
  }

  const totalMessages = conversation.messages.length;
  const messageCoveragePct = totalMessages > 0
    ? Number(((coveredMessages / totalMessages) * 100).toFixed(2))
    : 100;

  const missingEntities = [];
  let recalledCount = 0;
  for (const entity of groundTruthEntities) {
    if (combinedLower.includes(entity.toLowerCase())) {
      recalledCount++;
    } else {
      missingEntities.push(entity);
    }
  }
  const entityRecallPct = groundTruthEntities.length > 0
    ? Number(((recalledCount / groundTruthEntities.length) * 100).toFixed(2))
    : null;

  return {
    title: conversation.title,
    sourceBytes: Buffer.byteLength(sourceText, 'utf8'),
    totalMessages,
    coveredMessages,
    messageCoveragePct,
    orderPreserved,
    partCount: parts.length,
    promptEstimatedTokens: estimateTokens(prompt),
    parts: parts.map(p => ({
      partIndex: p.partIndex,
      filename: p.filename,
      bytes: p.byteLength,
      estimatedTokens: estimateTokens(p.content)
    })),
    totalEstimatedTokens: estimateTokens(prompt) + parts.reduce((sum, p) => sum + estimateTokens(p.content), 0),
    entityRecallPct,
    recalledEntities: recalledCount,
    totalEntities: groundTruthEntities.length,
    missingEntities
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.mdFiles.length === 0) {
    console.error('Usage: node scripts/eval-continuation.mjs --md <export.md> [--entities "a,b,c"] [--entities-file path.json] [--dest claude|gemini] [--part-bytes N] [--json]');
    process.exit(1);
  }

  const rawChunks = args.mdFiles.map(f => fs.readFileSync(path.resolve(f), 'utf8'));
  const combinedSource = rawChunks.join('\n\n');
  const firstBase = path.basename(args.mdFiles[0]);
  const conversation = parseImportedMarkdown(combinedSource, firstBase);
  const parts = Array.from(
    streamConversationMarkdownParts(conversation, args.partSizeBytes, {
      title: conversation.title,
      date: new Date('2026-12-29T00:00:00.000Z'),
      pheroVersion: '0.7.0'
    })
  );
  const prompt = parts.length > 0
    ? buildFileAttachmentPrompt(conversation, {
        filenames: parts.map(p => p.filename),
        destinationProvider: args.dest,
        completeness: 'COMPLETE'
      })
    : buildContinuationPrompt(conversation, { destinationProvider: args.dest });

  const entities = loadEntities(args);
  const report = evaluateContinuation({
    conversation,
    parts,
    prompt,
    groundTruthEntities: entities,
    sourceText: combinedSource
  });

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`Continuation Eval — ${report.title}`);
  console.log(`  Messages covered : ${report.coveredMessages}/${report.totalMessages} (${report.messageCoveragePct}%)`);
  console.log(`  Order preserved  : ${report.orderPreserved ? 'YES' : 'NO'}`);
  console.log(`  Parts            : ${report.partCount}`);
  console.log(`  Prompt tokens    : ~${report.promptEstimatedTokens}`);
  for (const p of report.parts) {
    console.log(`    - Part ${p.partIndex}: ${p.filename} (${p.bytes} B, ~${p.estimatedTokens} tokens)`);
  }
  console.log(`  Total tokens     : ~${report.totalEstimatedTokens}`);
  if (report.entityRecallPct !== null) {
    console.log(`  Entity recall    : ${report.recalledEntities}/${report.totalEntities} (${report.entityRecallPct}%)`);
    if (report.missingEntities.length > 0) {
      console.log(`  Missing entities : ${report.missingEntities.join(', ')}`);
    }
  }
}

main();
