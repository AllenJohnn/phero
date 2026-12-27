import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import fs from 'fs';
import path from 'path';
import {
  CHATGPT_TURN_SELECTORS,
  selectChatGPTTurnElements,
  extractChatGPTTurnId
} from '@/adapters/chatgpt/selectors.js';
import { CHATGPT_CONFIG } from '@/adapters/chatgpt/config.js';
import { detectChatGPTState } from '@/adapters/chatgpt/detector.js';

describe('ChatGPT Turn Selector Config Chain', () => {
  it('defines selectors directly from CHATGPT_CONFIG in expected priority order', () => {
    expect(CHATGPT_TURN_SELECTORS).toBe(CHATGPT_CONFIG.selectors.turnContainers);
    expect(CHATGPT_TURN_SELECTORS).toEqual(
      expect.arrayContaining([
        'article[data-testid^="conversation-turn"]',
        'article[data-turn-id]',
        '[data-turn-id]',
        '[data-turn-id-container]',
        '[data-turn-key]',
        '[data-message-author-role]',
        'article'
      ])
    );
  });

  it('selects turns from chatgpt-turn-id.html fixture using [data-turn-id] and extracts IDs', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-turn-id.html'), 'utf-8');
    const dom = new JSDOM(html, { url: 'https://chatgpt.com/c/turn-id-test' });
    const turns = selectChatGPTTurnElements(dom.window.document);
    expect(turns.length).toBe(2);
    expect(extractChatGPTTurnId(turns[0])).toBe('turn-001');
    expect(extractChatGPTTurnId(turns[1])).toBe('turn-002');

    const state = detectChatGPTState(dom.window.document);
    expect(state.messageCount).toBe(2);
    expect(state.isInConversation).toBe(true);
  });

  it('falls back down selector chain when earlier selectors are absent', () => {
    const domKey = new JSDOM('<div><div data-turn-key="tk-1">A</div><div data-turn-key="tk-2">B</div></div>');
    expect(selectChatGPTTurnElements(domKey.window.document).map(extractChatGPTTurnId)).toEqual(['tk-1', 'tk-2']);

    const domContainer = new JSDOM('<div><div data-turn-id-container="tc-1">A</div></div>');
    expect(selectChatGPTTurnElements(domContainer.window.document).map(extractChatGPTTurnId)).toEqual(['tc-1']);

    const domRole = new JSDOM('<div><div data-message-author-role="user" data-message-id="m-1">A</div></div>');
    expect(selectChatGPTTurnElements(domRole.window.document).map(extractChatGPTTurnId)).toEqual(['m-1']);

    const domArticle = new JSDOM('<div><article data-testid="conversation-turn-1">A</article></div>');
    expect(selectChatGPTTurnElements(domArticle.window.document).map(extractChatGPTTurnId)).toEqual(['conversation-turn-1']);
  });
});
