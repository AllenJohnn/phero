import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import {
  sanitizeJsonSample,
  sanitizeDomTurnMarkup,
  hashIdentifier
} from '@/shared/sample-sanitizer.js';

function collectOriginalStrings(val, out = []) {
  if (typeof val === 'string' && val.length >= 2) {
    out.push(val);
  } else if (Array.isArray(val)) {
    for (const item of val) collectOriginalStrings(item, out);
  } else if (val && typeof val === 'object') {
    for (const v of Object.values(val)) collectOriginalStrings(v, out);
  }
  return out;
}

function collectAllStringValues(val, out = []) {
  if (typeof val === 'string') {
    out.push(val);
  } else if (Array.isArray(val)) {
    for (const item of val) collectAllStringValues(item, out);
  } else if (val && typeof val === 'object') {
    for (const v of Object.values(val)) collectAllStringValues(v, out);
  }
  return out;
}

describe('Sample Sanitizer & scripts/sanitize-sample.js', () => {
  it('replaces every string value with <str:N>, hashes ids, drops tokens/headers, and leaves zero original strings', () => {
    const rawSample = {
      accessToken: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.secret-jwt',
      authorization: 'Bearer super-secret-bearer',
      cookies: 'session=abc123xyz',
      headers: { Authorization: 'Bearer xyz', 'X-Custom': 'secret-header' },
      conversation_id: 'conv-secret-uuid-9876',
      title: 'Confidential Merger Architecture',
      current_node: 'msg-final-99',
      page_info: {
        has_previous_page: true,
        start_cursor: 'cursor-secret-token-value'
      },
      messages: [
        {
          id: 'msg-user-1',
          parent: null,
          create_time: 1730000100,
          author: { role: 'user', name: 'Alice Smith' },
          content: {
            content_type: 'text',
            parts: ['My confidential prompt text about Project Falcon']
          }
        },
        {
          id: 'msg-asst-2',
          parent: 'msg-user-1',
          author: { role: 'assistant' },
          content: {
            content_type: 'code',
            language: 'python',
            text: 'print("sensitive business logic")'
          }
        }
      ]
    };

    const sanitized = sanitizeJsonSample(rawSample);
    const serialized = JSON.stringify(sanitized);

    // Tokens/headers/cookies dropped completely
    expect(sanitized.accessToken).toBeUndefined();
    expect(sanitized.authorization).toBeUndefined();
    expect(sanitized.cookies).toBeUndefined();
    expect(sanitized.headers).toBeUndefined();

    // Structure, types, array lengths preserved
    expect(sanitized.page_info.has_previous_page).toBe(true);
    expect(sanitized.messages).toHaveLength(2);
    expect(sanitized.messages[0].create_time).toBe(1730000100);
    expect(sanitized.title).toBe(`<str:${rawSample.title.length}>`);

    // IDs hashed deterministically
    expect(sanitized.conversation_id).toBe(hashIdentifier('conv-secret-uuid-9876'));
    expect(sanitized.conversation_id).toMatch(/^id:[0-9a-f]{8}$/);
    expect(sanitized.messages[1].parent).toBe(sanitized.messages[0].id);

    // Zero original string values survive anywhere in the output values
    const originals = collectOriginalStrings(rawSample);
    const sanitizedValues = collectAllStringValues(sanitized);
    expect(sanitizedValues.length).toBeGreaterThan(0);
    for (const val of sanitizedValues) {
      expect(val).toMatch(/^(<str:\d+>|id:[0-9a-f]{8})$/);
      for (const orig of originals) {
        expect(val).not.toContain(orig);
      }
    }
    expect(serialized).not.toContain('Alice Smith');
    expect(serialized).not.toContain('Project Falcon');
    expect(serialized).not.toContain('secret-jwt');
  });

  it('sanitises DOM turn markup without preserving any message text or raw attributes', () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>
      <article data-testid="conversation-turn-0" data-turn-id="real-turn-uuid-123" aria-label="Secret Turn Label">
        <div data-message-author-role="user" class="custom-msg-class">
          <div>TOP_SECRET_USER_PROMPT_DO_NOT_LEAK</div>
        </div>
      </article>
    </body></html>`);

    const turns = Array.from(dom.window.document.querySelectorAll('article'));
    const domSample = sanitizeDomTurnMarkup(dom.window.document, 'chatgpt', turns);
    const serialized = JSON.stringify(domSample);

    expect(domSample.provider).toBe('chatgpt');
    expect(domSample.turnCount).toBe(1);
    expect(domSample.sampleTurns[0].tag).toBe('article');
    expect(domSample.sampleTurns[0].attrs['data-turn-id']).toMatch(/^id:[0-9a-f]{8}$/);
    expect(serialized).not.toContain('TOP_SECRET_USER_PROMPT_DO_NOT_LEAK');
    expect(serialized).not.toContain('real-turn-uuid-123');
    expect(serialized).not.toContain('Secret Turn Label');
    expect(serialized).not.toContain('custom-msg-class');
  });

  it('CLI scripts/sanitize-sample.js sanitises any JSON file and proves no original string survives', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phero-sanitize-'));
    const inputFile = path.join(tmpDir, 'raw.json');
    const outputFile = path.join(tmpDir, 'sanitized.json');

    const raw = {
      token: 'secret-token-should-disappear',
      cookie: 'sessionid=private-cookie',
      id: 'unique-conv-identifier-42',
      title: 'Private Research Notes',
      nested: ['First secret sentence', 'Second secret sentence', 42, false, null]
    };
    fs.writeFileSync(inputFile, JSON.stringify(raw, null, 2), 'utf8');

    const scriptPath = path.resolve(process.cwd(), 'scripts/sanitize-sample.js');
    execFileSync('node', [scriptPath, inputFile, outputFile], { encoding: 'utf8' });

    const outRaw = fs.readFileSync(outputFile, 'utf8');
    const parsedOut = JSON.parse(outRaw);

    expect(parsedOut.token).toBeUndefined();
    expect(parsedOut.cookie).toBeUndefined();
    expect(parsedOut.id).toMatch(/^id:[0-9a-f]{8}$/);
    expect(parsedOut.title).toBe(`<str:${raw.title.length}>`);
    expect(parsedOut.nested).toEqual([
      `<str:${raw.nested[0].length}>`,
      `<str:${raw.nested[1].length}>`,
      42,
      false,
      null
    ]);

    for (const orig of collectOriginalStrings(raw)) {
      expect(outRaw).not.toContain(orig);
    }

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
