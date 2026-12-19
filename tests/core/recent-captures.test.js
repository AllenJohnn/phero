import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  recordRecentCapture,
  getRecentCaptures,
  clearRecentCaptures,
  recordLastHandoff,
  getLastHandoff,
  clearAllPheroData,
  MAX_RECENT_CAPTURES
} from '@/core/storage/recent-captures.js';

function makeMockArea() {
  const map = new Map();
  return {
    get: vi.fn(async key => {
      if (typeof key === 'string') return map.has(key) ? { [key]: map.get(key) } : {};
      return Object.fromEntries(map.entries());
    }),
    set: vi.fn(async obj => {
      for (const [k, v] of Object.entries(obj)) map.set(k, v);
    }),
    remove: vi.fn(async key => {
      map.delete(key);
    }),
    clear: vi.fn(async () => {
      map.clear();
    })
  };
}

describe('Recent captures, last handoff, and clear-all data (E4/F3)', () => {
  beforeEach(() => {
    chrome.storage.local = makeMockArea();
    chrome.storage.session = makeMockArea();
  });

  it('caps recent captures at 10 metadata-only entries and never stores message text', async () => {
    for (let i = 0; i < 14; i++) {
      await recordRecentCapture({
        title: `Chat ${i}`,
        provider: 'chatgpt',
        completeness: 'COMPLETE',
        messageCount: i + 1,
        method: 'API',
        secretText: 'NEVER_STORE_THIS'
      });
    }
    const list = await getRecentCaptures();
    expect(list).toHaveLength(MAX_RECENT_CAPTURES);
    expect(list[0].title).toBe('Chat 13');
    expect(JSON.stringify(list)).not.toContain('NEVER_STORE_THIS');

    await clearRecentCaptures();
    expect(await getRecentCaptures()).toEqual([]);
  });

  it('records last handoff and wipes all local/session storage on clearAllPheroData', async () => {
    await recordLastHandoff({ provider: 'claude', status: 'COMPLETE' });
    await recordRecentCapture({ title: 'Keep?', provider: 'claude', messageCount: 5 });
    expect((await getLastHandoff())?.provider).toBe('claude');

    await clearAllPheroData();
    expect(await getLastHandoff()).toBeNull();
    expect(await getRecentCaptures()).toEqual([]);
  });
});
