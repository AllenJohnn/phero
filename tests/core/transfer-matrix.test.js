import { describe, it, expect } from 'vitest';
import { ChatGPTAdapter } from '@/adapters/chatgpt/index.js';
import { ClaudeAdapter } from '@/adapters/claude/index.js';
import { GeminiAdapter } from '@/adapters/gemini/index.js';
describe('Six-Way Destination Transfer Matrix', () => {
  const adapters = [new ChatGPTAdapter(), new ClaudeAdapter(), new GeminiAdapter()];
  const getAdapter = id => adapters.find(a => a.id === id);
  it('registers all 3 AI provider adapters', () => {
    expect(adapters.length).toBe(3);
    expect(adapters.map(a => a.id).sort()).toEqual(['chatgpt', 'claude', 'gemini'].sort());
  });
  it('ChatGPT adapter exposes exactly Claude and Gemini as destinations', () => {
    const chatgpt = getAdapter('chatgpt');
    expect(chatgpt).toBeDefined();
    expect(chatgpt?.supportedDestinations.sort()).toEqual(['claude', 'gemini'].sort());
    expect(chatgpt?.supportedDestinations).not.toContain('chatgpt');
  });
  it('Claude adapter exposes exactly ChatGPT and Gemini as destinations', () => {
    const claude = getAdapter('claude');
    expect(claude).toBeDefined();
    expect(claude?.supportedDestinations.sort()).toEqual(['chatgpt', 'gemini'].sort());
    expect(claude?.supportedDestinations).not.toContain('claude');
  });
  it('Gemini adapter exposes exactly ChatGPT and Claude as destinations', () => {
    const gemini = getAdapter('gemini');
    expect(gemini).toBeDefined();
    expect(gemini?.supportedDestinations.sort()).toEqual(['chatgpt', 'claude'].sort());
    expect(gemini?.supportedDestinations).not.toContain('gemini');
  });
  it('verifies all 6 directed pairwise transfers are validly configured', () => {
    const expectedPairs = [['chatgpt', 'claude'], ['chatgpt', 'gemini'], ['claude', 'chatgpt'], ['claude', 'gemini'], ['gemini', 'chatgpt'], ['gemini', 'claude']];
    for (const [src, dest] of expectedPairs) {
      const srcAdapter = getAdapter(src);
      const destAdapter = getAdapter(dest);
      expect(srcAdapter).toBeDefined();
      expect(destAdapter).toBeDefined();
      expect(srcAdapter?.supportedDestinations).toContain(dest);
      expect(destAdapter?.getDestinationUrl()).toBeTruthy();
    }
  });
});