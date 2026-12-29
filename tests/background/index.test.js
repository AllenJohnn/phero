import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { HandoffStorageQuotaError } from '../../src/core/storage/handoff-idb.js';

const mockHandoffManager = {
  purgeAllOnStartup: vi.fn(async () => {}),
  appendMarkdownChunk: vi.fn(async () => {}),
  startHandoff: vi.fn(async () => ({ success: true, targetTabId: 42 })),
  getPendingHandoff: vi.fn(async () => ({ handoffId: 'h1' })),
  getMarkdownChunk: vi.fn(async () => ({ chunk: '# hi' })),
  clearHandoff: vi.fn(async () => {})
};

const mockTraceStore = {
  appendTraceEntry: vi.fn(async (e) => ({ ...e, seq: 1 })),
  getRecentTrace: vi.fn(async () => [{ event: 'ok' }]),
  saveTabReport: vi.fn(async (_tabId, report) => ({ ...report, status: report.status || 'COMPLETE', reasonCode: report.reasonCode || null })),
  getTabReport: vi.fn(async () => ({ verificationReport: { status: 'COMPLETE' } }))
};

vi.mock('../../src/background/handoff-manager.js', () => ({
  BackgroundHandoffManager: { getInstance: () => mockHandoffManager }
}));

vi.mock('../../src/background/trace-store.js', () => mockTraceStore);

vi.mock('../../src/content/handoff-launcher.js', () => ({
  prepareHandoffPreview: vi.fn(() => ({
    deliveryMode: 'file',
    partCount: 1,
    shortPrompt: 'short',
    inlinePrompt: null
  })),
  launchPreparedHandoff: vi.fn(async ({ sendMessageFn }) => {
    const chunkRes = await sendMessageFn({ type: 'PHERO_PUT_HANDOFF_CHUNK', handoffId: 'h1' });
    const startRes = await sendMessageFn({ type: 'PHERO_START_HANDOFF', payload: { destinationProvider: 'claude' } });
    const unknownRes = await sendMessageFn({ type: 'NOPE' });
    return { success: chunkRes.success && startRes.success && !unknownRes.success, targetTabId: startRes.targetTabId };
  })
}));

describe('background/index message router', () => {
  let onMessageListener;
  let onStartupListener;

  beforeAll(async () => {
    globalThis.chrome = globalThis.chrome || {};
    globalThis.chrome.runtime = {
      ...(globalThis.chrome.runtime || {}),
      onStartup: {
        addListener: vi.fn((fn) => { onStartupListener = fn; })
      },
      onMessage: {
        addListener: vi.fn((fn) => { onMessageListener = fn; })
      }
    };
    await import('../../src/background/index.js');
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function send(msg, sender = { tab: { id: 7 } }) {
    return new Promise((resolve) => {
      const handled = onMessageListener(msg, sender, resolve);
      if (handled === false) resolve('__UNHANDLED__');
    });
  }

  it('registers startup listener and purges handoffs on startup', async () => {
    expect(typeof onStartupListener).toBe('function');
    onStartupListener();
    await Promise.resolve();
    expect(mockHandoffManager.purgeAllOnStartup).toHaveBeenCalledTimes(1);

    mockHandoffManager.purgeAllOnStartup.mockRejectedValueOnce(new Error('purge boom'));
    onStartupListener();
    await Promise.resolve();
  });

  it('ignores null messages or messages without type', async () => {
    expect(await send(null)).toBe('__UNHANDLED__');
    expect(await send({})).toBe('__UNHANDLED__');
  });

  it('handles trace and tab report messages', async () => {
    expect((await send({ type: 'PHERO_TRACE_LOG', entry: { stage: 's' } })).success).toBe(true);
    expect((await send({ type: 'PHERO_GET_TRACE', limit: 10 })).trace).toEqual([{ event: 'ok' }]);
    expect((await send({ type: 'PHERO_SAVE_TAB_REPORT', report: { status: 'PARTIAL', reasonCode: 'X' } })).success).toBe(true);
    expect((await send({ type: 'PHERO_GET_TAB_REPORT' })).found).toBe(true);

    mockTraceStore.getTabReport.mockResolvedValueOnce(null);
    const missing = await send({ type: 'PHERO_GET_TAB_REPORT', tabId: 99 });
    expect(missing.found).toBe(false);
    expect(missing.report).toBe('no capture in this tab yet');
  });

  it('handles handoff chunk put/start/get/clear and quota errors', async () => {
    expect(await send({ type: 'PHERO_PUT_HANDOFF_CHUNK', chunk: 'a' })).toEqual({ success: true });

    mockHandoffManager.appendMarkdownChunk.mockRejectedValueOnce(new HandoffStorageQuotaError('full'));
    const quota = await send({ type: 'PHERO_PUT_HANDOFF_CHUNK' });
    expect(quota.success).toBe(false);
    expect(quota.quotaExceeded).toBe(true);

    mockHandoffManager.appendMarkdownChunk.mockRejectedValueOnce(new Error('io fail'));
    const err = await send({ type: 'PHERO_PUT_HANDOFF_CHUNK' });
    expect(err.success).toBe(false);
    expect(err.quotaExceeded).toBe(false);

    expect((await send({ type: 'PHERO_START_HANDOFF', payload: { destinationProvider: 'claude' } })).success).toBe(true);
    expect((await send({ type: 'PHERO_GET_PENDING_HANDOFF', destinationProvider: 'claude' })).handoff).toEqual({ handoffId: 'h1' });
    expect((await send({ type: 'PHERO_GET_HANDOFF_CHUNK', handoffId: 'h1', partIndex: 0, offset: 0 })).success).toBe(true);

    mockHandoffManager.getMarkdownChunk.mockResolvedValueOnce(null);
    expect((await send({ type: 'PHERO_GET_HANDOFF_CHUNK', handoffId: 'h1' })).success).toBe(false);

    expect(await send({ type: 'PHERO_CLEAR_HANDOFF', handoffId: 'h1', destinationProvider: 'claude' })).toEqual({ success: true });
  });

  it('handles verify, report, preview, launch, render markdown, default, and outer catch', async () => {
    expect((await send({ type: 'PHERO_VERIFY_CAPTURE', payload: { provider: 'chatgpt', input: {} } })).success).toBe(true);
    expect((await send({ type: 'PHERO_VERIFY_CAPTURE', payload: { provider: 'claude', input: {} } })).success).toBe(true);
    expect((await send({ type: 'PHERO_VERIFY_CAPTURE', payload: { provider: 'gemini', input: {} } })).success).toBe(true);
    expect((await send({ type: 'PHERO_VERIFY_CAPTURE', payload: { provider: 'other', input: {} } })).success).toBe(false);

    expect((await send({ type: 'PHERO_BUILD_REPORT', payload: { rawChain: [], messages: [] } })).success).toBe(true);
    expect((await send({ type: 'PHERO_PREPARE_PREVIEW', payload: { extraction: {}, destinationProvider: 'claude' } })).success).toBe(true);

    const launchOk = await send({ type: 'PHERO_LAUNCH_HANDOFF', payload: { extraction: {}, destinationProvider: 'claude' } });
    expect(launchOk.success).toBe(true);
    expect(launchOk.partCount).toBe(1);

    mockHandoffManager.appendMarkdownChunk.mockRejectedValueOnce(new HandoffStorageQuotaError('full'));
    const launchFail = await send({ type: 'PHERO_LAUNCH_HANDOFF', payload: { extraction: {}, destinationProvider: 'claude' } });
    expect(launchFail.success).toBe(false);

    const rendered = await send({
      type: 'PHERO_RENDER_MARKDOWN',
      payload: {
        extraction: {
          isComplete: true,
          method: 'API',
          conversation: {
            title: 'Test',
            messages: [{ id: '1', role: 'user', content: [{ type: 'text', text: 'hello' }] }]
          }
        }
      }
    });
    expect(rendered.success).toBe(true);
    expect(rendered.parts.length).toBeGreaterThanOrEqual(1);

    expect(await send({ type: 'PHERO_UNKNOWN_EVENT' })).toEqual({ error: 'Unknown message type' });

    mockTraceStore.getRecentTrace.mockRejectedValueOnce(new Error('trace crash'));
    expect(await send({ type: 'PHERO_GET_TRACE' })).toEqual({ error: 'trace crash' });
  });
});
