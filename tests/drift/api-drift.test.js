import { describe, it, expect } from 'vitest';
import { validateChatGPTApiResponse, validateClaudeApiResponse } from '../../src/adapters/chatgpt/schema-guard.js';

describe('API drift schema guard suite (5 shape-change fixtures)', () => {
  it('fixture 1: renamed page_info warns/flags without crashing', () => {
    const res = validateChatGPTApiResponse({
      messages: [{ id: 'm1', author: { role: 'user' }, create_time: 1700000000 }],
      pagination: { hasPrev: true, nextToken: 'abc' }
    });
    expect(res.ok).toBe(true);
  });

  it('fixture 2: messages wrapped inside data returns ENDPOINT_CHANGED with field names only', () => {
    const res = validateChatGPTApiResponse({
      data: { messages: [{ id: 'secret-id', text: 'do not leak this text' }] },
      paging: { has_more: false }
    });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('ENDPOINT_CHANGED');
    expect(res.missingFields).toContain('top_level_messages_wrapped_in_data');
    expect(res.missingFields).toContain('page_info');
    expect(res.diagnostic).not.toContain('do not leak this text');
  });

  it('fixture 3: role field moved is reported as a missing field warning (never crashes)', () => {
    const res = validateChatGPTApiResponse({
      messages: [{ id: 'm1', create_time: 1700000000, speaker: { kind: 'human' } }]
    });
    expect(res.ok).toBe(true);
    expect(res.warnings).toContain('missing:messages[0].author.role');
  });

  it('fixture 4: numeric cursor instead of string is flagged cleanly', () => {
    const res = validateChatGPTApiResponse({
      messages: [{ id: 'm1', author: { role: 'assistant' }, create_time: 1700000000 }],
      page_info: { start_cursor: 42, has_previous_page: true }
    });
    expect(res.ok).toBe(true);
    expect(res.warnings).toContain('page_info.start_cursor_non_string');
  });

  it('fixture 5: missing create_time is reported cleanly', () => {
    const res = validateChatGPTApiResponse({
      messages: [{ id: 'm1', author: { role: 'user' } }]
    });
    expect(res.ok).toBe(true);
    expect(res.warnings).toContain('missing:messages[0].create_time');
  });

  it('Claude API drift returns ENDPOINT_CHANGED with missing field names', () => {
    const res = validateClaudeApiResponse({ items: [{ id: 'x', body: 'private text' }] });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('ENDPOINT_CHANGED');
    expect(res.missingFields).toEqual(['chat_messages']);
    expect(res.diagnostic).not.toContain('private text');
  });
});
