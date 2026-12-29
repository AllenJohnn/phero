import { describe, it, expect, beforeEach } from 'vitest';
import { fetchChatGPTConversationViaApi } from '@/adapters/chatgpt/api-client.js';
import { clearPartialCaptureResume } from '@/adapters/chatgpt/capture-resume.js';

function makeMessages(total) {
  return Array.from({ length: total }, (_, i) => ({
    id: `fb-${i}`,
    parent: i === 0 ? null : `fb-${i - 1}`,
    create_time: 1730000000 + i * 5,
    author: { role: i % 2 === 0 ? 'user' : 'assistant' },
    content: { content_type: 'text', parts: [`Msg ${i}`] }
  }));
}

function makeLegacyTree(allMessages, convId = 'fb-conv') {
  const mapping = { root: { id: 'root', parent: null, children: ['n-0'], message: null } };
  for (let i = 0; i < allMessages.length; i++) {
    mapping[`n-${i}`] = {
      id: `n-${i}`,
      parent: i === 0 ? 'root' : `n-${i - 1}`,
      children: i === allMessages.length - 1 ? [] : [`n-${i + 1}`],
      message: allMessages[i]
    };
  }
  return {
    conversation_id: convId,
    title: 'Fallback Chain',
    current_node: `n-${allMessages.length - 1}`,
    mapping
  };
}

function jsonRes(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body
  };
}

describe('ChatGPT API stop trace, cooldown resume, and legacy fallback', () => {
  beforeEach(() => {
    clearPartialCaptureResume('fb-conv');
  });

  it('cools down (60s) and resumes from last good cursor after 429 burst, succeeding without legacy or DOM', async () => {
    const all = makeMessages(150);
    const sleeps = [];
    const progressEvents = [];
    let cur50Hits = 0;

    const fetchImpl = async url => {
      const u = new URL(url);
      if (u.pathname === '/api/auth/session') return jsonRes({ accessToken: 'tok-secret-never-logged' });
      if (u.pathname === '/backend-api/conversation/fb-conv') return jsonRes({}, 404);
      const before = u.searchParams.get('before');
      if (!before) {
        return jsonRes({
          conversation_id: 'fb-conv',
          title: 'Cooldown Test',
          current_node: 'fb-149',
          messages: all.slice(100, 150),
          page_info: { has_previous_page: true, start_cursor: 'cur-100' }
        });
      }
      if (before === 'cur-100') {
        return jsonRes({
          conversation_id: 'fb-conv',
          title: 'Cooldown Test',
          current_node: 'fb-149',
          messages: all.slice(50, 100),
          page_info: { has_previous_page: true, start_cursor: 'cur-50' }
        });
      }
      if (before === 'cur-50') {
        cur50Hits++;
        if (cur50Hits <= 9) return jsonRes({ detail: 'slow down' }, 429); // exhausts first 8 retries -> triggers cooldown!
        return jsonRes({
          conversation_id: 'fb-conv',
          title: 'Cooldown Test',
          current_node: 'fb-149',
          messages: all.slice(0, 50),
          page_info: { has_previous_page: false, start_cursor: null }
        });
      }
      return jsonRes({}, 404);
    };

    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/fb-conv', {
      fetchImpl,
      skipLegacyFallback: false,
      sleepFn: async ms => { sleeps.push(ms); },
      onProgress: p => progressEvents.push(p)
    });

    expect(res.completeness).toBe('COMPLETE');
    expect(res.messages).toHaveLength(150);
    expect(sleeps).toContain(60000);
    const cooldownEv = progressEvents.find(e => e.stage === 'cooldown');
    expect(cooldownEv?.statusText).toMatch(/API stopped at page 2: RATE_LIMITED.*cooling down \(1\/3\)/);
    expect(JSON.stringify(res.verificationReport)).not.toContain('tok-secret-never-logged');
    expect(JSON.stringify(res.verificationReport)).not.toContain('Msg 0');
  });

  it('switches to legacy mapping endpoint after 3 failed cooldown rounds and records stop trace', async () => {
    const all = makeMessages(120);
    const progressEvents = [];
    const sleeps = [];

    const fetchImpl = async url => {
      const u = new URL(url);
      if (u.pathname === '/api/auth/session') return jsonRes({ accessToken: 'tok-fb' });
      if (u.pathname === '/backend-api/conversation/fb-conv') {
        return jsonRes(makeLegacyTree(all));
      }
      const before = u.searchParams.get('before');
      if (!before) {
        return jsonRes({
          conversation_id: 'fb-conv',
          title: 'Fallback Chain',
          current_node: 'fb-119',
          messages: all.slice(60, 120),
          page_info: { has_previous_page: true, start_cursor: 'cur-60' }
        });
      }
      return jsonRes({ detail: 'rate limited' }, 429);
    };

    const res = await fetchChatGPTConversationViaApi('https://chatgpt.com/c/fb-conv', {
      fetchImpl,
      skipLegacyFallback: false,
      sleepFn: async ms => { sleeps.push(ms); },
      onProgress: p => progressEvents.push(p)
    });

    expect(res.completeness).toBe('COMPLETE');
    expect(res.endpointVariant).toBe('legacy_mapping');
    expect(res.messages).toHaveLength(120);
    expect(sleeps.filter(ms => ms === 60000)).toHaveLength(3);
    const legacyEv = progressEvents.find(e => e.stage === 'legacy');
    expect(legacyEv?.statusText).toBe('API stopped at page 1: RATE_LIMITED, switching to legacy');
    expect(res.apiStopInfo).toMatchObject({ code: 'RATE_LIMITED', httpStatus: 429, page: 1 });
    expect(res.verificationReport.trace.length).toBeGreaterThanOrEqual(4);
  });

  it('cancels cleanly during a 60s cooldown wait when AbortSignal fires', async () => {
    const all = makeMessages(100);
    const controller = new AbortController();

    const fetchImpl = async url => {
      const u = new URL(url);
      if (u.pathname === '/api/auth/session') return jsonRes({ accessToken: 'tok-cancel' });
      const before = u.searchParams.get('before');
      if (!before) {
        return jsonRes({
          conversation_id: 'fb-conv',
          title: 'Cancel Cooldown',
          current_node: 'fb-99',
          messages: all.slice(50, 100),
          page_info: { has_previous_page: true, start_cursor: 'cur-50' }
        });
      }
      return jsonRes({}, 429);
    };

    await expect(
      fetchChatGPTConversationViaApi('https://chatgpt.com/c/fb-conv', {
        fetchImpl,
        signal: controller.signal,
        sleepFn: async ms => {
          if (ms === 60000) {
            controller.abort();
            throw new DOMException('Aborted', 'AbortError');
          }
        }
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});
