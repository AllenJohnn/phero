import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  CURSOR_PARAM_CANDIDATES,
  CURSOR_PARAM_STORAGE_KEY,
  isUrlLike,
  resolveSameOriginUrl,
  discoverPaginationInfo,
  buildOrderedParamCandidates,
  getCachedCursorParam,
  setCachedCursorParam,
  clearCachedCursorParam
} from '../../src/adapters/chatgpt/api-pagination.js';

describe('api-pagination (mutation-hardened)', () => {
  const originalStorage = globalThis.chrome?.storage;

  afterEach(() => {
    if (globalThis.chrome) {
      globalThis.chrome.storage = originalStorage;
    }
    vi.restoreAllMocks();
  });

  it('validates URL-like strings strictly and resolves same-origin URLs only', () => {
    expect(isUrlLike(null)).toBe(false);
    expect(isUrlLike('not a url')).toBe(false);
    expect(isUrlLike('prefix https://chatgpt.com/x')).toBe(false);
    expect(isUrlLike('http://chatgpt.com/backend-api/conversations/1?before=abc')).toBe(true);
    expect(isUrlLike('  https://chatgpt.com/backend-api/conversations/1  ')).toBe(true);
    expect(isUrlLike('/backend-api/conversations/1?before=abc')).toBe(true);

    expect(resolveSameOriginUrl('plain-cursor', 'https://chatgpt.com')).toBeNull();
    expect(resolveSameOriginUrl('https://evil.example/steal', 'https://chatgpt.com')).toBeNull();
    expect(resolveSameOriginUrl('  /backend-api/c?before=2  ', 'https://chatgpt.com')).toBe(
      'https://chatgpt.com/backend-api/c?before=2'
    );
    expect(resolveSameOriginUrl('http://[::1', 'https://chatgpt.com')).toBeNull();
  });

  it('handles edge cases in discoverPaginationInfo (whitespace, numbers, array page_info, URL cursors)', () => {
    expect(discoverPaginationInfo(null).reason).toBe('EMPTY_OR_MALFORMED_RESPONSE');
    expect(discoverPaginationInfo([]).reason).toBe('EMPTY_OR_MALFORMED_RESPONSE');
    expect(discoverPaginationInfo('str').reason).toBe('EMPTY_OR_MALFORMED_RESPONSE');

    // Array page_info ignored; whitespace cursor ignored; reason returned
    const blank = discoverPaginationInfo({ page_info: ['bad'], start_cursor: '   ', prev_cursor: NaN });
    expect(blank.hasPreviousPage).toBeUndefined();
    expect(blank.cursor).toBeNull();
    expect(blank.reason).toBe('MISSING_PAGINATION_FLAG');

    // Numeric finite cursor accepted and trimmed; promotes hasPreviousPage to true
    const numCursor = discoverPaginationInfo({ page_info: { start_cursor: 42 } });
    expect(numCursor.cursor).toBe('42');
    expect(numCursor.hasPreviousPage).toBe(true);

    // String cursor with surrounding whitespace trimmed
    const trimmed = discoverPaginationInfo({ page_info: { prev_cursor: '  cur-99  ', has_previous_page: false } });
    expect(trimmed.cursor).toBe('cur-99');
    expect(trimmed.hasPreviousPage).toBe(false);

    // URL-like cursor promotes to cursorUrl and clears cursor
    const urlCur = discoverPaginationInfo(
      { page_info: { start_cursor: '/backend-api/conversations/1?cursor=u1' } },
      'https://chatgpt.com'
    );
    expect(urlCur.cursor).toBeNull();
    expect(urlCur.cursorUrl).toBe('https://chatgpt.com/backend-api/conversations/1?cursor=u1');
    expect(urlCur.hasPreviousPage).toBe(true);

    // Existing cursorUrl is preserved when cursor is also URL-like
    const bothUrl = discoverPaginationInfo(
      {
        links: { previous: '/backend-api/prev' },
        page_info: { start_cursor: '/backend-api/alt' }
      },
      'https://chatgpt.com'
    );
    expect(bothUrl.cursor).toBeNull();
    expect(bothUrl.cursorUrl).toBe('https://chatgpt.com/backend-api/prev');
  });

  it('orders cursor parameter candidates deterministically', () => {
    expect(buildOrderedParamCandidates()).toEqual(CURSOR_PARAM_CANDIDATES);
    expect(buildOrderedParamCandidates('unknown_param')).toEqual(CURSOR_PARAM_CANDIDATES);
    expect(buildOrderedParamCandidates('page_token')).toEqual(['page_token', 'before', 'cursor', 'offset']);
  });

  it('gets, sets, validates, and clears cached cursor param safely', async () => {
    const store = {};
    globalThis.chrome = globalThis.chrome || {};
    globalThis.chrome.storage = {
      local: {
        get: vi.fn(async (k) => ({ [k]: store[k] })),
        set: vi.fn(async (obj) => Object.assign(store, obj)),
        remove: vi.fn(async (k) => { delete store[k]; })
      }
    };

    await setCachedCursorParam('invalid');
    expect(store[CURSOR_PARAM_STORAGE_KEY]).toBeUndefined();

    await setCachedCursorParam('cursor');
    expect(await getCachedCursorParam()).toBe('cursor');

    store[CURSOR_PARAM_STORAGE_KEY] = 'bogus';
    expect(await getCachedCursorParam()).toBeNull();

    await clearCachedCursorParam();
    expect(store[CURSOR_PARAM_STORAGE_KEY]).toBeUndefined();

    // Missing storage and throwing storage never throw
    globalThis.chrome.storage = { local: { get: vi.fn(async () => { throw new Error('boom'); }) } };
    expect(await getCachedCursorParam()).toBeNull();
  });
});
