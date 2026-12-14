import { describe, it, expect } from 'vitest';
import {
  getSafeFence,
  renderConversationToMarkdown,
  splitMarkdown,
  buildMarkdownFilename
} from '@/core/context/markdown-renderer.js';

describe('Markdown Renderer & Splitter', () => {
  it('uses fence longer than any nested backtick run inside code blocks', () => {
    expect(getSafeFence('plain code')).toBe('```');
    expect(getSafeFence('contains ``` triple backticks')).toBe('````');
    expect(getSafeFence('contains ```` and `````')).toBe('``````');

    const md = renderConversationToMarkdown({
      id: 'c1',
      title: 'Fence Test',
      sourceProvider: 'chatgpt',
      messages: [
        {
          id: '1',
          role: 'assistant',
          content: [
            {
              type: 'code',
              language: 'markdown',
              code: 'Example:\n```js\nconsole.log(1);\n```'
            }
          ]
        }
      ]
    }, { capturedAt: '2026-10-01T00:00:00.000Z', completeness: 'COMPLETE' });

    expect(md).toContain('````markdown\nExample:\n```js\nconsole.log(1);\n```\n````');
  });

  it('renders header, ordered turns, images, and files without truncation', () => {
    const md = renderConversationToMarkdown({
      id: 'c2',
      title: 'Project Plan',
      sourceProvider: 'chatgpt',
      messages: [
        {
          id: '1',
          role: 'user',
          content: [
            { type: 'text', text: 'See uploaded assets:' },
            { type: 'image', url: 'asset://1', alt: 'architecture.png' },
            { type: 'file', name: 'requirements.pdf' }
          ]
        },
        {
          id: '2',
          role: 'assistant',
          content: [{ type: 'text', text: 'Reviewed.' }]
        }
      ]
    }, { capturedAt: '2026-10-01T12:00:00.000Z', completeness: 'COMPLETE' });

    expect(md).toContain('# Project Plan\nSource: ChatGPT · Captured: 2026-10-01T12:00:00.000Z · Messages: 2 · Completeness: COMPLETE');
    expect(md).toContain('## 1. User\nSee uploaded assets:\n\n[Image: architecture.png]\n\n[File: requirements.pdf]');
    expect(md).toContain('## 2. Assistant\nReviewed.');
  });

  it('splits large markdown at message boundaries with part headers and sanitised filenames', () => {
    const messages = Array.from({ length: 12 }, (_, i) => ({
      id: `m-${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: [{ type: 'text', text: `Message ${i}: ` + 'x'.repeat(250) }]
    }));

    const md = renderConversationToMarkdown({
      id: 'c3',
      title: 'My Cool Chat! / v2',
      sourceProvider: 'chatgpt',
      messages
    }, { capturedAt: '2026-10-01T00:00:00.000Z', completeness: 'COMPLETE' });

    const parts = splitMarkdown(md, 1000, {
      title: 'My Cool Chat! / v2',
      date: new Date('2026-10-01T00:00:00.000Z')
    });

    expect(parts.length).toBeGreaterThan(2);
    expect(parts[0].filename).toMatch(/^phero-my-cool-chat-v2-2026-10-01-part-01-of-\d{2}\.md$/);
    for (const part of parts) {
      expect(part.byteLength).toBeLessThanOrEqual(1000);
      expect(part.content).toContain('# My Cool Chat! / v2');
      expect(part.content).toContain(`Part ${String(part.partIndex).padStart(2, '0')} of ${String(part.totalParts).padStart(2, '0')}`);
      expect(part.content).toContain('## Table of Contents');
    }

    // Reassembled sections preserve every single message in order
    const allJoined = parts.map(p => p.content).join('\n');
    for (let i = 0; i < 12; i++) {
      expect(allJoined).toContain(`## ${i + 1}. `);
      expect(allJoined).toContain(`Message ${i}: `);
    }
  });

  it('builds single-file sanitised filename', () => {
    expect(buildMarkdownFilename('API Design (v2)', new Date('2026-10-05T00:00:00Z'))).toBe(
      'phero-api-design-v2-2026-10-05.md'
    );
  });
});
