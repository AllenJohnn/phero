import { describe, it, expect } from 'vitest';
import {
  exportConversationToSingleMarkdown,
  exportConversationToJson,
  parseImportedMarkdown,
  parseImportedJson
} from '@/core/context/conversation-io.js';

describe('Conversation Import & Export (C1/C2)', () => {
  it('round-trips 1,000 messages and nested code fences through single .md export/import', () => {
    const messages = Array.from({ length: 1000 }, (_, i) => ({
      id: `m-${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: i === 5
        ? [
            { type: 'text', text: 'Here is a nested markdown example:' },
            { type: 'code', language: 'md', code: '```js\nconsole.log("nested");\n```' }
          ]
        : [{ type: 'text', text: `Turn ${i} content` }]
    }));

    const conv = {
      id: 'rt-1000',
      title: 'Round Trip 1000',
      sourceProvider: 'chatgpt',
      createdAt: 1730000000000,
      messages
    };

    const md = exportConversationToSingleMarkdown(conv, {
      capturedAt: 1730000000000,
      completeness: 'COMPLETE'
    });
    expect(md).toContain('---');
    expect(md).toContain('status: COMPLETE');
    expect(md).toContain('````md'); // dynamic 4-backtick outer fence!

    const parsed = parseImportedMarkdown(md);
    expect(parsed.title).toBe('Round Trip 1000');
    expect(parsed.sourceProvider).toBe('chatgpt');
    expect(parsed.messages).toHaveLength(1000);
    expect(parsed.messages[5].content.some(b => b.type === 'code' && b.code.includes('console.log("nested")'))).toBe(true);
  });

  it('strips sensitive fields from JSON export and imports ChatGPT and Claude export formats', () => {
    const json = exportConversationToJson({
      id: 'safe-1',
      title: 'Safe',
      sourceProvider: 'chatgpt',
      accessToken: 'NEVER_EXPORT',
      cookie: 'SECRET',
      messages: [{ id: '1', role: 'user', content: [{ type: 'text', text: 'Hi' }] }]
    });
    expect(json).not.toContain('NEVER_EXPORT');
    expect(json).not.toContain('SECRET');

    const fromPhero = parseImportedJson(json);
    expect(fromPhero).toHaveLength(1);
    expect(fromPhero[0].messageCount).toBe(1);

    const fromChatGptExport = parseImportedJson([{
      id: 'cg-1',
      title: 'Exported CG',
      current_node: 'n2',
      mapping: {
        n1: { id: 'n1', parent: null, children: ['n2'], message: { id: 'u1', author: { role: 'user' }, content: { parts: ['Hello'] } } },
        n2: { id: 'n2', parent: 'n1', children: [], message: { id: 'a1', author: { role: 'assistant' }, content: { parts: ['World'] } } }
      }
    }]);
    expect(fromChatGptExport[0].title).toBe('Exported CG');
    expect(fromChatGptExport[0].messageCount).toBe(2);

    const fromClaudeExport = parseImportedJson([{
      uuid: 'cl-1',
      name: 'Exported Claude',
      created_at: '2026-12-01T12:00:00Z',
      chat_messages: [
        { uuid: 'cm-1', sender: 'human', text: 'Hey Claude' },
        { uuid: 'cm-2', sender: 'assistant', text: 'Hey user' }
      ]
    }]);
    expect(fromClaudeExport[0].sourceProvider).toBe('claude');
    expect(fromClaudeExport[0].messageCount).toBe(2);
  });
});
