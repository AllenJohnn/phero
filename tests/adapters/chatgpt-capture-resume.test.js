import { describe, it, expect, beforeEach } from 'vitest';
import {
  savePartialCaptureResume,
  loadPartialCaptureResume,
  clearPartialCaptureResume,
  RESUME_TTL_MS
} from '@/adapters/chatgpt/capture-resume.js';

describe('ChatGPT capture resume cache', () => {
  beforeEach(() => {
    clearPartialCaptureResume('conv-r1');
  });

  it('saves, loads, expires after 10 minutes, and clears partial capture state', () => {
    const now = Date.now();
    savePartialCaptureResume('conv-r1', {
      title: 'Resumable',
      currentNode: 'm-10',
      lastCursor: 'cur-5',
      lockedParam: 'before',
      seenCursors: ['cur-10'],
      pagesNewestToOldest: [[{ id: 'm-10' }]],
      pageSizes: [1],
      totalBytes: 128
    });

    const loaded = loadPartialCaptureResume('conv-r1', now + 1000);
    expect(loaded).not.toBeNull();
    expect(loaded.lastCursor).toBe('cur-5');
    expect(loaded.lockedParam).toBe('before');
    expect(loaded.pagesNewestToOldest).toHaveLength(1);

    // Expired after 10 min
    expect(loadPartialCaptureResume('conv-r1', now + RESUME_TTL_MS + 1000)).toBeNull();
    // Cleared permanently after expiry
    expect(loadPartialCaptureResume('conv-r1', now)).toBeNull();
  });
});
