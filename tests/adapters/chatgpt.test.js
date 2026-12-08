import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import fs from 'fs';
import path from 'path';
import { ChatGPTAdapter } from '@/adapters/chatgpt/index.js';
import { detectChatGPTState } from '@/adapters/chatgpt/detector.js';
import { extractChatGPTConversation } from '@/adapters/chatgpt/extractor.js';
describe('ChatGPT Adapter', () => {
  const adapter = new ChatGPTAdapter();
  it('matches valid ChatGPT URLs', () => {
    expect(adapter.matches(new URL('https://chatgpt.com/c/123-abc'))).toBe(true);
    expect(adapter.matches(new URL('https://chat.openai.com/'))).toBe(true);
    expect(adapter.matches(new URL('https://claude.ai/'))).toBe(false);
  });
  it('extracts complete conversation with turns and code blocks from fixture', async () => {
    const fixturePath = path.resolve(__dirname, '../fixtures/chatgpt-sample.html');
    const html = fs.readFileSync(fixturePath, 'utf-8');
    const dom = new JSDOM(html, {
      url: 'https://chatgpt.com/c/test-thread-id'
    });
    const state = detectChatGPTState(dom.window.document);
    expect(state.isAvailable).toBe(true);
    expect(state.isInConversation).toBe(true);
    expect(state.title).toBe('Refactoring TypeScript Engine');
    expect(state.conversationId).toBe('test-thread-id');
    const result = await extractChatGPTConversation(dom.window.document, {
      scrollDelayMs: 0,
      networkTimeoutMs: 10
    });
    expect(result.isComplete).toBe(true);
    expect(result.conversation.messages.length).toBe(5);

    // Verify turn sequence
    const [t1, t2,,, t5] = result.conversation.messages;
    expect(t1.role).toBe('user');
    expect(t1.content[0].type).toBe('text');
    expect(t1.content[0].text).toContain('modular adapter system');
    expect(t2.role).toBe('assistant');
    const codeBlock2 = t2.content.find(b => b.type === 'code');
    expect(codeBlock2).toBeDefined();
    expect(codeBlock2.code).toContain('export interface Adapter');
    expect(codeBlock2.language).toBe('typescript');
    expect(t5.role).toBe('user');
    expect(t5.content[0].text).toContain('write the Registry class');
  });
  it('detects incomplete history when top turn is lazy loaded', async () => {
    const fixturePath = path.resolve(__dirname, '../fixtures/chatgpt-incomplete.html');
    const html = fs.readFileSync(fixturePath, 'utf-8');
    const dom = new JSDOM(html, {
      url: 'https://chatgpt.com/c/long-thread-id'
    });
    globalThis.PHERO_MOCK_IS_AT_TOP = false;
    Object.defineProperty(dom.window.HTMLElement.prototype, 'scrollTop', {
      value: 100,
      configurable: true
    });
    const result = await extractChatGPTConversation(dom.window.document, {
      scrollDelayMs: 0,
      networkTimeoutMs: 10
    });
    expect(result.isComplete).toBe(false);
    expect(result.warning).toBeDefined();
    expect(result.conversation.metadata?.isTruncated).toBe(true);
  });
  it('strips internal thought blocks and citations while preserving tables and code', async () => {
    const fixturePath = path.resolve(__dirname, '../fixtures/chatgpt-reasoning-and-tables.html');
    const html = fs.readFileSync(fixturePath, 'utf-8');
    const dom = new JSDOM(html, {
      url: 'https://chatgpt.com/c/sharding-thread'
    });
    const result = await extractChatGPTConversation(dom.window.document, {
      scrollDelayMs: 0,
      networkTimeoutMs: 10
    });
    expect(result.conversation.messages.length).toBe(2);
    const assistantMsg = result.conversation.messages[1];
    const textContent = assistantMsg.content.map(c => c.type === 'text' ? c.text : '').join(' ');

    // Verify thought block was excluded
    expect(textContent).not.toContain('Thought for 8 seconds');
    expect(textContent).not.toContain('Internal reasoning details');

    // Verify table content was preserved
    expect(textContent).toContain('Horizontal');
    expect(textContent).toContain('Vertical');

    // Verify code was preserved
    const sqlCode = assistantMsg.content.find(c => c.type === 'code');
    expect(sqlCode).toBeDefined();
    expect(sqlCode.language).toBe('sql');
  });
  it('requires length > 50 and trailing INSTRUCTIONS marker to verify ChatGPT injection', async () => {
    const { injectChatGPT } = await import('@/adapters/chatgpt/injector.js');
    const dom = new JSDOM('<!DOCTYPE html><html><body><div id="prompt-textarea" contenteditable="true"></div></body></html>', {
      url: 'https://chatgpt.com/'
    });

    const truncated = await injectChatGPT(dom.window.document, 'You are continuing a short truncated text without marker');
    expect(truncated.success).toBe(true);
    expect(truncated.verified).toBe(false);

    const tooShort = await injectChatGPT(dom.window.document, 'You are continuing INSTRUCTIONS');
    expect(tooShort.verified).toBe(false);

    const fullPrompt = 'You are continuing an ongoing conversation transferred from another AI assistant.\n\n=== INSTRUCTIONS ===\nContinue from here.';
    const valid = await injectChatGPT(dom.window.document, fullPrompt);
    expect(valid.success).toBe(true);
    expect(valid.verified).toBe(true);
  });
});