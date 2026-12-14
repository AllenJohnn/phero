import { describe, it, expect } from 'vitest';
import {
  buildLocalConversationOutline,
  buildOutlinedConversation
} from '@/core/context/outline-builder.js';

describe('Local Conversation Outline Builder', () => {
  it('summarizes older user messages (160 chars), code language/line counts, and file names locally', () => {
    const longPrompt = 'A'.repeat(220);
    const older = [
      {
        id: 'm1',
        role: 'user',
        content: [
          { type: 'text', text: longPrompt },
          { type: 'file', name: 'schema.sql' }
        ]
      },
      {
        id: 'm2',
        role: 'assistant',
        content: [
          { type: 'text', text: 'Here is the migration script.' },
          { type: 'code', language: 'python', code: 'line1\nline2\nline3\nline4' }
        ]
      }
    ];

    const outline = buildLocalConversationOutline(older);
    expect(outline).toContain('Outline of Earlier Messages (2 older turns)');
    expect(outline).toContain(`Turn 1: ${'A'.repeat(160)}`);
    expect(outline).not.toContain('A'.repeat(161));
    expect(outline).toContain('Turn 2: `python` (4 lines)');
    expect(outline).toContain('Turn 1: schema.sql');
  });

  it('replaces older turns with local outline while keeping recent N messages verbatim', () => {
    const messages = Array.from({ length: 10 }, (_, i) => ({
      id: `m-${i + 1}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: [{ type: 'text', text: `Turn ${i + 1} content` }]
    }));

    const outlined = buildOutlinedConversation({
      id: 'conv-1',
      title: 'Long Chat',
      sourceProvider: 'chatgpt',
      messages
    }, 4);

    expect(outlined.messages).toHaveLength(5); // 1 outline + 4 recent
    expect(outlined.messages[0].id).toBe('phero-local-outline');
    expect(outlined.messages[0].content[0].text).toContain('Turn 1: Turn 1 content');
    expect(outlined.messages[0].content[0].text).toContain('Turn 5: Turn 5 content');
    expect(outlined.messages[1].id).toBe('m-7');
    expect(outlined.messages[4].id).toBe('m-10');
    expect(outlined.metadata.outlinedOlderCount).toBe(6);
  });
});
