import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { parseConversationMapping } from '@/adapters/chatgpt/network-capture.js';

describe('ChatGPT Network Capture - Legacy Mapping Parser', () => {
  it('skips hidden, tool, and non-visible system messages while keeping visible code-interpreter blocks and active branch', () => {
    const fixturePath = path.resolve(__dirname, '../fixtures/chatgpt-api-legacy.json');
    const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf-8'));

    const messages = parseConversationMapping(fixture.mapping, fixture.current_node);

    const ids = messages.map(m => m.id);
    expect(ids).toEqual(['msg-u1', 'msg-code', 'msg-final']);
    expect(ids).not.toContain('msg-sys');
    expect(ids).not.toContain('msg-hidden');
    expect(ids).not.toContain('msg-tool');
    expect(ids).not.toContain('msg-alt');

    expect(messages[0].role).toBe('user');
    expect(messages[1].role).toBe('assistant');
    expect(messages[1].content[0]).toEqual({
      type: 'code',
      language: 'python',
      code: "import csv\nrows = [{'region': 'north', 'total': 42}]"
    });
    expect(messages[2].role).toBe('assistant');
    expect(messages[2].content[0].text).toContain('Normalized 1 row');
  });
});
