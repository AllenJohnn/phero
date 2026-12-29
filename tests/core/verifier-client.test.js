import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  registerLocalVerifiers,
  verifyChatGPTCaptureAsync,
  buildChatGPTReportAsync,
  verifyClaudeCaptureAsync,
  verifyGeminiCaptureAsync
} from '../../src/core/capture/verifier-client.js';

describe('verifier-client', () => {
  const originalSendMessage = globalThis.chrome?.runtime?.sendMessage;

  beforeEach(() => {
    registerLocalVerifiers(null);
  });

  afterEach(() => {
    registerLocalVerifiers(null);
    if (globalThis.chrome?.runtime) {
      globalThis.chrome.runtime.sendMessage = originalSendMessage;
    }
    vi.restoreAllMocks();
  });

  it('delegates all calls to registered local verifiers when set', async () => {
    const impls = {
      verifyCapture: vi.fn(async () => ({ status: 'COMPLETE' })),
      buildVerificationReport: vi.fn(async () => ({ reportVersion: 1 })),
      verifyClaudeCapture: vi.fn(async () => ({ status: 'PARTIAL' })),
      verifyGeminiCapture: vi.fn(async () => ({ status: 'UNKNOWN' }))
    };
    registerLocalVerifiers(impls);

    expect(await verifyChatGPTCaptureAsync({ a: 1 })).toEqual({ status: 'COMPLETE' });
    expect(await buildChatGPTReportAsync({ b: 2 })).toEqual({ reportVersion: 1 });
    expect(await verifyClaudeCaptureAsync({ c: 3 })).toEqual({ status: 'PARTIAL' });
    expect(await verifyGeminiCaptureAsync({ d: 4 })).toEqual({ status: 'UNKNOWN' });
    expect(impls.verifyCapture).toHaveBeenCalledWith({ a: 1 });
    expect(impls.buildVerificationReport).toHaveBeenCalledWith({ b: 2 });
    expect(impls.verifyClaudeCapture).toHaveBeenCalledWith({ c: 3 });
    expect(impls.verifyGeminiCapture).toHaveBeenCalledWith({ d: 4 });
  });

  it('slims message arrays before sending IPC to background worker', async () => {
    const sendMessage = vi.fn(async (msg) => {
      if (msg.type === 'PHERO_BUILD_REPORT') return { report: { ok: true } };
      return { verification: { status: 'COMPLETE', provider: msg.payload.provider } };
    });
    globalThis.chrome = globalThis.chrome || {};
    globalThis.chrome.runtime = { ...(globalThis.chrome.runtime || {}), sendMessage };

    const richPayload = {
      rawChain: [
        {
          id: 'n1',
          uuid: 'u1',
          parent_id: 'root',
          parent_message_uuid: 'pu1',
          parentIsRoot: true,
          parentRole: 'system',
          create_time: 100,
          author: { role: 'assistant' },
          sender: 'assistant',
          content: { content_type: 'user_editable_context', parts: ['secret-body'] },
          metadata: { is_visually_hidden_from_conversation: true, is_user_system_message: true, extra: 'drop' }
        },
        null
      ],
      rawMessages: [{ id: 'm1', role: 'user', timestamp: 200, content: 'secret-text' }],
      messages: [{ uuid: 'm2', parent: 'm1', role: 'assistant', content: 'secret-reply' }]
    };

    expect(await verifyChatGPTCaptureAsync(richPayload)).toEqual({ status: 'COMPLETE', provider: 'chatgpt' });
    expect(await verifyClaudeCaptureAsync(richPayload)).toEqual({ status: 'COMPLETE', provider: 'claude' });
    expect(await verifyGeminiCaptureAsync(richPayload)).toEqual({ status: 'COMPLETE', provider: 'gemini' });
    expect(await buildChatGPTReportAsync(richPayload)).toEqual({ ok: true });

    const sentInput = sendMessage.mock.calls[0][0].payload.input;
    expect(sentInput.rawChain[0]).toEqual({
      id: 'n1',
      uuid: 'u1',
      parent: 'root',
      parent_message_uuid: 'pu1',
      parentIsRoot: true,
      parentRole: 'system',
      create_time: 100,
      timestamp: 100,
      role: 'assistant',
      author: { role: 'assistant' },
      sender: 'assistant',
      content: { content_type: 'user_editable_context' },
      metadata: { is_visually_hidden_from_conversation: true, is_user_system_message: true }
    });
    expect(sentInput.rawChain[1]).toBeNull();
    expect(sentInput.rawMessages[0].content).toBeUndefined();
    expect(sentInput.messages[0].content).toBeUndefined();
  });

  it('returns UNKNOWN/VERIFIER_UNAVAILABLE when background IPC throws or is unavailable', async () => {
    globalThis.chrome = globalThis.chrome || {};
    globalThis.chrome.runtime = {
      ...(globalThis.chrome.runtime || {}),
      sendMessage: vi.fn(async () => {
        throw new Error('SW asleep');
      })
    };

    const res1 = await verifyChatGPTCaptureAsync({ messages: [{ id: '1', role: 'user' }] });
    expect(res1.status).toBe('UNKNOWN');
    expect(res1.reasonCode).toBe('VERIFIER_UNAVAILABLE');
    expect(res1.checks[0].id).toBe('VERIFIER_BRIDGE');
    expect(res1.stats.roleCounts).toBeDefined();

    expect(await buildChatGPTReportAsync({})).toBeNull();

    globalThis.chrome.runtime.sendMessage = undefined;
    const resClaude = await verifyClaudeCaptureAsync({});
    const resGemini = await verifyGeminiCaptureAsync({});
    expect(resClaude.status).toBe('UNKNOWN');
    expect(resGemini.status).toBe('UNKNOWN');
  });
});
