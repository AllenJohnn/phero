import { describe, it, expect } from 'vitest';
import {
  COMPLETENESS,
  CAPTURE_METHOD,
  computeConversationStats,
  buildExtractionResult
} from '@/core/capture/result-contract.js';

describe('Capture Result Contract', () => {
  it('computes accurate stats for messages, codeBlocks, images, files, and branches', () => {
    const messages = [
      {
        id: '1',
        role: 'user',
        content: [
          { type: 'text', text: 'Check this' },
          { type: 'image', url: 'img://1', alt: 'chart' },
          { type: 'file', name: 'spec.md' }
        ]
      },
      {
        id: '2',
        role: 'assistant',
        content: [
          { type: 'code', language: 'js', code: 'console.log(1);' },
          { type: 'code', language: 'py', code: 'print(1)' }
        ]
      }
    ];

    expect(computeConversationStats(messages, 3)).toEqual({
      messages: 2,
      codeBlocks: 2,
      images: 1,
      files: 1,
      branches: 3
    });
  });

  it('builds contract with completeness, method, warnings, stats, and compatibility flags', () => {
    const conversation = {
      id: 'c1',
      title: 'Test',
      sourceProvider: 'chatgpt',
      createdAt: 1000,
      messages: [{ id: '1', role: 'user', content: [{ type: 'text', text: 'hi' }] }]
    };

    const complete = buildExtractionResult({
      conversation,
      completeness: COMPLETENESS.COMPLETE,
      method: CAPTURE_METHOD.API,
      warnings: [],
      branches: 2
    });
    expect(complete.completeness).toBe('COMPLETE');
    expect(complete.method).toBe('API');
    expect(complete.isComplete).toBe(true);
    expect(complete.warnings).toEqual([]);
    expect(complete.warning).toBeUndefined();
    expect(complete.stats).toEqual({ messages: 1, codeBlocks: 0, images: 0, files: 0, branches: 2 });

    const partial = buildExtractionResult({
      conversation,
      completeness: COMPLETENESS.PARTIAL,
      method: CAPTURE_METHOD.DOM,
      warnings: ['Stopped early']
    });
    expect(partial.completeness).toBe('PARTIAL');
    expect(partial.isComplete).toBe(false);
    expect(partial.warning).toBe('Stopped early');
  });
});
