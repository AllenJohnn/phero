import { describe, it, expect } from 'vitest';
import { extractChatGPTConversationId } from '@/adapters/chatgpt/api-constants.js';

describe('ChatGPT Conversation ID Extraction', () => {
  it('extracts conversation id from /c/<uuid>', () => {
    expect(extractChatGPTConversationId('https://chatgpt.com/c/6741a2b3-8c9d-4e5f-a123-456789abcdef')).toBe(
      '6741a2b3-8c9d-4e5f-a123-456789abcdef'
    );
  });

  it('extracts conversation id from /g/<gpt>/c/<uuid>', () => {
    expect(extractChatGPTConversationId('https://chatgpt.com/g/g-abc123-coder/c/conv-999')).toBe('conv-999');
  });

  it('extracts conversation id from /project/<proj>/c/<uuid>', () => {
    expect(extractChatGPTConversationId('https://chatgpt.com/project/p-xyz/c/proj-conv-123')).toBe('proj-conv-123');
    expect(extractChatGPTConversationId('https://chatgpt.com/g/g-p-xyz/project/c/proj-conv-456')).toBe('proj-conv-456');
  });

  it('returns undefined for home or invalid URLs', () => {
    expect(extractChatGPTConversationId('https://chatgpt.com/')).toBeUndefined();
    expect(extractChatGPTConversationId('https://chatgpt.com/g/g-abc')).toBeUndefined();
    expect(extractChatGPTConversationId('not-a-url')).toBeUndefined();
  });
});
