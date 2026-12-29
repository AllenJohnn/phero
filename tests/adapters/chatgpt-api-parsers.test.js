import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  parseLegacyMappingPayload,
  parseFlatMessagesPayload,
  splitMarkdownBlocks
} from '@/adapters/chatgpt/api-parsers.js';

describe('ChatGPT API Parsers', () => {
  it('splits fenced markdown code blocks cleanly inside text', () => {
    const blocks = splitMarkdownBlocks('Intro\n\n```js\nconsole.log(1);\n```\n\nOutro');
    expect(blocks).toEqual([
      { type: 'text', text: 'Intro' },
      { type: 'code', language: 'js', code: 'console.log(1);' },
      { type: 'text', text: 'Outro' }
    ]);
  });

  it('parses legacy mapping fixture, filters hidden/tool/system, and counts branches', () => {
    const fixture = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-api-legacy.json'), 'utf-8')
    );
    const parsed = parseLegacyMappingPayload(fixture);

    expect(parsed.messages.map(m => m.id)).toEqual(['msg-u1', 'msg-code', 'msg-final']);
    expect(parsed.branchCount).toBe(1);
    expect(parsed.currentNode).toBe('node-final');
    expect(parsed.messages[0].timestamp).toBe(1730001000);
  });

  it('parses flat paginated fixture messages, images, files, repeated messages, and branches', () => {
    const fixture = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-api-new.json'), 'utf-8')
    );
    // Combine oldest -> middle -> newest
    const allRaw = [
      ...fixture.pages[2].messages,
      ...fixture.pages[1].messages,
      ...fixture.pages[0].messages
    ];

    const parsed = parseFlatMessagesPayload(allRaw, {
      currentNode: fixture.pages[0].current_node,
      hasVersions: fixture.pages[0].has_versions,
      title: fixture.title
    });

    expect(parsed.messages.map(m => m.id)).toEqual([
      'msg-001', 'msg-002', 'msg-003', 'msg-004', 'msg-005', 'msg-006'
    ]);
    // Repeated "continue" messages preserved
    expect(parsed.messages[2].content[0].text).toBe('continue');
    expect(parsed.messages[4].content[0].text).toBe('continue');

    // Image & file references include id and name/url
    expect(parsed.messages[3].content).toEqual([
      { type: 'text', text: 'Reviewing the uploaded architecture diagram:' },
      { type: 'image', url: 'file-service://img-queue-01', alt: 'Queue topology diagram', id: 'file-service://img-queue-01' },
      { type: 'file', name: 'worker-config.yaml', id: 'file-cfg-01' }
    ]);

    // Code block extracted from markdown in msg-006
    expect(parsed.messages[5].content[1]).toMatchObject({
      type: 'code',
      language: 'javascript'
    });
    expect(parsed.branchCount).toBe(1);
  });

  it('tracks active branch, alternate regenerated answers, per-role counts, and includeToolAndSystem option', () => {
    const regen = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-regenerated.json'), 'utf-8')
    );

    const defaultParsed = parseLegacyMappingPayload(regen);
    expect(defaultParsed.branch).toBe('active');
    expect(defaultParsed.alternateVersionsCount).toBe(2);
    expect(defaultParsed.messages.map(m => m.id)).toEqual(['msg-u1', 'msg-a1-v3', 'msg-a2']);
    expect(defaultParsed.roleCounts).toEqual({
      user: 1,
      assistant: 2,
      system: 1,
      toolCalls: 0,
      tool: 1,
      hidden: 0,
      other: 0,
      shownTurns: 3,
      visibleTurns: 3,
      totalRaw: 5
    });

    const withTools = parseLegacyMappingPayload(regen, { includeToolAndSystem: true });
    expect(withTools.messages.map(m => m.id)).toEqual(['msg-s1', 'msg-u1', 'msg-a1-v3', 'msg-t1', 'msg-a2']);
  });
});
