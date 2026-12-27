import { describe, it, expect } from 'vitest';
import {
  buildContinuationPrompt,
  buildFileAttachmentPrompt,
  INLINE_TEXT_FALLBACK_THRESHOLD_CHARS,
  canUseInlineFallback,
  CONTINUATION_HEADER_MARKER
} from '@/core/context/prompt-builder.js';
import { partitionConversation } from '@/core/context/budget.js';
describe('Context & Prompt Builder', () => {
  const sampleConversation = {
    id: 'conv-123',
    title: 'Distributed Storage Design',
    sourceProvider: 'chatgpt',
    createdAt: Date.now(),
    messages: [{
      id: '1',
      role: 'user',
      content: [{
        type: 'text',
        text: 'Rule: Must support 99.99% availability.'
      }]
    }, {
      id: '2',
      role: 'assistant',
      content: [{
        type: 'code',
        language: 'go',
        code: 'type RaftNode struct { ID int }'
      }]
    }, {
      id: '3',
      role: 'user',
      content: [{
        type: 'text',
        text: 'How do we handle network partitions?'
      }]
    }, {
      id: '4',
      role: 'assistant',
      content: [{
        type: 'text',
        text: 'We use quorum-based consensus.'
      }]
    }, {
      id: '5',
      role: 'user',
      content: [{
        type: 'text',
        text: 'Please implement the leader election loop.'
      }]
    }]
  };
  it('partitions conversation preserving recent turns and earlier code/constraints', () => {
    const partitioned = partitionConversation(sampleConversation.messages, {
      maxCharacters: 32000,
      verbatimRecentTurnsCount: 3
    });
    expect(partitioned.recentMessages.length).toBe(3);
    expect(partitioned.earlierMessages.length).toBe(2);
    expect(partitioned.extractedCodeBlocks.length).toBe(1);
    expect(partitioned.extractedCodeBlocks[0].language).toBe('go');
  });
  it('builds concise, structured continuation prompt conforming to specification', () => {
    const prompt = buildContinuationPrompt(sampleConversation);
    expect(prompt).toContain('You are continuing an ongoing conversation');
    expect(prompt).toContain('=== CONTEXT ===');
    expect(prompt).toContain('Source: ChatGPT');
    expect(prompt).toContain('Topic: Distributed Storage Design');
    expect(prompt).toContain('=== RECENT CONVERSATION ===');
    expect(prompt).not.toContain('=== CURRENT REQUEST ===');
    expect(prompt).toContain('Please implement the leader election loop.');
    expect(prompt).toContain('=== INSTRUCTIONS ===');
    expect(prompt).toContain('Continue directly from where the previous assistant stopped.');
    expect(prompt).toContain('Do not restart the task.');
    expect(prompt).toContain('Do not ask the user to repeat information already provided.');
  });

  it('builds short prompt for .md file attachments with single and multi-part files', () => {
    const single = buildFileAttachmentPrompt(sampleConversation, {
      filenames: ['phero-distributed-storage-design-2026-10-01.md']
    });
    expect(single).toContain(CONTINUATION_HEADER_MARKER);
    expect(single).toContain('phero-distributed-storage-design-2026-10-01.md');
    expect(single).toContain('Read it completely before answering.');
    expect(single).toContain('> Please implement the leader election loop.');
    expect(single).toContain('=== INSTRUCTIONS ===');
    expect(single).toContain('Continue from the last assistant message without repeating or restarting the thread.');
    expect(single).toContain('Keep code blocks, identifiers, and constraints verbatim.');

    const multi = buildFileAttachmentPrompt(sampleConversation, {
      filenames: ['part-01-of-02.md', 'part-02-of-02.md']
    });
    expect(multi).toContain('part-01-of-02.md, part-02-of-02.md');
    expect(multi).toContain('Part order (2 parts):');
    expect(multi).toContain('1. part-01-of-02.md');
    expect(multi).toContain('2. part-02-of-02.md');
    expect(multi).toContain('Read all attached parts in order completely before answering.');

    expect(INLINE_TEXT_FALLBACK_THRESHOLD_CHARS).toBe(60000);
    expect(canUseInlineFallback(59999)).toBe(true);
    expect(canUseInlineFallback(60000)).toBe(false);
  });

  it('includes explicit partial-history notice when completeness is not COMPLETE', () => {
    const partialFile = buildFileAttachmentPrompt(sampleConversation, {
      filenames: ['part-01.md'],
      completeness: 'PARTIAL'
    });
    expect(partialFile).toContain('Partial history: 5 messages (oldest part missing).');

    const partialInline = buildContinuationPrompt(sampleConversation, {
      destinationProvider: 'claude',
      completeness: 'PARTIAL'
    });
    expect(partialInline).toContain('Partial history: 5 messages (oldest part missing).');
  });

  it('matches concise prompt snapshots for Claude and Gemini destinations', () => {
    const claudePrompt = buildFileAttachmentPrompt(sampleConversation, {
      filenames: ['chat-2026-12-27.md'],
      destinationProvider: 'claude',
      completeness: 'COMPLETE'
    });
    expect(claudePrompt).toMatchInlineSnapshot(`
      "You are continuing an ongoing conversation transferred from ChatGPT ("Distributed Storage Design", 5 messages).

      Role: Continue as the assistant using the attached transcript as authoritative context.

      Attached file: chat-2026-12-27.md
      Read it completely before answering.

      Latest user request:
      > Please implement the leader election loop.

      === INSTRUCTIONS ===
      Continue from the last assistant message without repeating or restarting the thread.
      Keep code blocks, identifiers, and constraints verbatim.
      Do not summarize the whole transcript unless asked."
    `);

    const geminiPartialPrompt = buildFileAttachmentPrompt(sampleConversation, {
      filenames: ['chat-2026-12-27-part-01-of-02.md', 'chat-2026-12-27-part-02-of-02.md'],
      destinationProvider: 'gemini',
      completeness: 'PARTIAL'
    });
    expect(geminiPartialPrompt).toMatchInlineSnapshot(`
      "You are continuing an ongoing conversation transferred from ChatGPT ("Distributed Storage Design", 5 messages).

      Role: Continue as the assistant using the attached transcript in chronological order.

      Partial history: 5 messages (oldest part missing). Acknowledge this gap briefly and do not invent missing earlier context.

      Attached files (in chronological order): chat-2026-12-27-part-01-of-02.md, chat-2026-12-27-part-02-of-02.md
      Part order (2 parts):
      1. chat-2026-12-27-part-01-of-02.md
      2. chat-2026-12-27-part-02-of-02.md
      Read all attached parts in order completely before answering.

      Latest user request:
      > Please implement the leader election loop.

      === INSTRUCTIONS ===
      Continue from the last assistant message without repeating or restarting the thread.
      Keep code blocks, identifiers, and constraints verbatim.
      Do not summarize the whole transcript unless asked."
    `);
  });
});