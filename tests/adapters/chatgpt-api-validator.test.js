import { describe, it, expect } from 'vitest';
import { validateChatGPTChain } from '@/adapters/chatgpt/api-validator.js';
import { COMPLETENESS } from '@/core/capture/result-contract.js';

describe('ChatGPT API Chain Validator', () => {
  it('returns COMPLETE for a valid contiguous chain reaching current_node with no previous page', () => {
    const res = validateChatGPTChain({
      rawChain: [
        { id: 'm1', parent: null },
        { id: 'm2', parent: 'm1' },
        { id: 'm3', parent: 'm2' }
      ],
      hasPreviousPage: false,
      currentNode: 'm3',
      hitPageCap: false
    });
    expect(res.completeness).toBe(COMPLETENESS.COMPLETE);
    expect(res.warnings).toEqual([]);
  });

  it('returns PARTIAL when hasPreviousPage is true or page cap was hit', () => {
    const res = validateChatGPTChain({
      rawChain: [{ id: 'm2', parent: 'm1' }, { id: 'm3', parent: 'm2' }],
      hasPreviousPage: true,
      currentNode: 'm3',
      hitPageCap: true
    });
    expect(res.completeness).toBe(COMPLETENESS.PARTIAL);
    expect(res.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('returns PARTIAL when last message does not match current_node', () => {
    const res = validateChatGPTChain({
      rawChain: [{ id: 'm1', parent: null }, { id: 'm2', parent: 'm1' }],
      hasPreviousPage: false,
      currentNode: 'm3'
    });
    expect(res.completeness).toBe(COMPLETENESS.PARTIAL);
    expect(res.warnings[0]).toContain('current_node');
  });

  it('returns PARTIAL when a parent link skips a message', () => {
    const res = validateChatGPTChain({
      rawChain: [
        { id: 'm1', parent: null },
        { id: 'm3', parent: 'm2' }
      ],
      hasPreviousPage: false,
      currentNode: 'm3'
    });
    expect(res.completeness).toBe(COMPLETENESS.PARTIAL);
    expect(res.warnings[0]).toContain('Broken parent chain');
  });
});
