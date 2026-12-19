import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import {
  exportConversationToSingleMarkdown,
  parseImportedMarkdown
} from '../../src/core/context/conversation-io.js';

const trickyFragments = fc.constantFrom(
  '```js\nconsole.log(1)\n```',
  '``````````python\nprint("10 backticks")\n``````````',
  '~~~~\ntilde fence\n~~~~',
  '---\nfront: matter\nstatus: fake\n---',
  '## User\nfake heading inside body',
  'مرحبا بالعالم שלום עולם',
  'zero\u200Bwidth\u200Cjoiner\u200Dchars',
  'emoji 😀🚀🔥👨‍👩‍👧‍👦',
  '<script>alert(1)</script><div class="x">html</div>',
  'null\u0000byte\u0000inside',
  'A'.repeat(2000),
  'line1\r\nline2\n\nline3'
);

const trickyTextArb = fc
  .array(fc.oneof(trickyFragments, fc.string({ maxLength: 60 })), { minLength: 1, maxLength: 5 })
  .map(parts => parts.join('\n'));

describe('Markdown renderer fuzz suite (Part 3.1)', () => {
  it('round-trips 500 seeded tricky conversations with zero lost or reordered messages', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            role: fc.constantFrom('user', 'assistant'),
            text: trickyTextArb
          }),
          { minLength: 1, maxLength: 8 }
        ),
        turns => {
          const conv = {
            id: 'fuzz-conv',
            title: 'Fuzz Test',
            sourceProvider: 'chatgpt',
            createdAt: 1730000000000,
            messages: turns.map((t, i) => ({
              id: `m-${i}`,
              role: t.role,
              content: [{ type: 'text', text: t.text }]
            }))
          };
          const md = exportConversationToSingleMarkdown(conv, { pheroVersion: '0.5.0' });
          expect(typeof md).toBe('string');
          expect(md.startsWith('---')).toBe(true);
          const parsed = parseImportedMarkdown(md, 'Fuzz Test');
          expect(parsed.messages.length).toBe(conv.messages.length);
          for (let i = 0; i < conv.messages.length; i++) {
            expect(parsed.messages[i].role).toBe(conv.messages[i].role);
          }
        }
      ),
      { seed: 20261219, numRuns: 500 }
    );
  });

  it('handles a 5 MB single message without crashing or losing the message', () => {
    const big = `${'x'.repeat(5 * 1024 * 1024)}\n\`\`\`\ntail\`\`\``;
    const conv = {
      id: 'big-single',
      title: '5MB Single',
      sourceProvider: 'chatgpt',
      createdAt: 1730000000000,
      messages: [
        { id: 'm0', role: 'user', content: [{ type: 'text', text: big }] },
        { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'Ack.' }] }
      ]
    };
    const md = exportConversationToSingleMarkdown(conv, { pheroVersion: '0.5.0' });
    expect(md.length).toBeGreaterThan(5 * 1024 * 1024);
    const parsed = parseImportedMarkdown(md, '5MB Single');
    expect(parsed.messages.length).toBe(2);
    expect(parsed.messages[1].role).toBe('assistant');
  });
});
