import { describe, it, expect, vi } from 'vitest';
import * as fc from 'fast-check';
import { fetchChatGPTConversationViaApi, runDeepVerifyCrossCheck } from '../../src/adapters/chatgpt/api-client.js';
import { diffShownTurns } from '../../src/adapters/chatgpt/api-legacy.js';
import { mergeApiAndDomMessages } from '../../src/adapters/chatgpt/extractor.js';
import { parseFlatMessagesPayload, normalizeTimestamp } from '../../src/adapters/chatgpt/api-parsers.js';
import { computeRoleCounts } from '../../src/core/capture/role-counts.js';
import { verifyCapture } from '../../src/adapters/chatgpt/completeness.js';
import { renderConversationToMarkdown } from '../../src/core/context/markdown-renderer.js';

const CONV_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const PAGE_URL = `https://chatgpt.com/c/${CONV_ID}`;

/**
 * Builds the exact real-account shape (632 raw):
 * - 131 user
 * - 163 shown assistant
 * - 64 tool-call assistant (recipient !== 'all')
 * - 249 tool
 * - 25 hidden
 * Total shown = 294 (131 + 163), total raw = 632.
 * Includes 20 small regeneration anomalies of 2-7s.
 */
function buildRealAccount632Fixture() {
  const raw = [];
  let t = 1730000000;
  let u = 0; let a = 0; let tc = 0; let tl = 0; let h = 0;
  let anomalyCount = 0;

  while (raw.length < 632) {
    if (u < 131) {
      t += 10;
      raw.push({
        id: `u-${u}`,
        create_time: t,
        author: { role: 'user' },
        content: { content_type: 'text', parts: [`User turn ${u}`] }
      });
      u++;
    }
    if (tc < 64 && raw.length < 632) {
      t += 1;
      raw.push({
        id: `tc-${tc}`,
        create_time: t,
        recipient: 'python',
        author: { role: 'assistant' },
        content: { content_type: 'code', text: `print(${tc})` }
      });
      tc++;
    }
    if (tl < 249 && raw.length < 632) {
      const burst = Math.min(tl < 192 ? 2 : 1, 249 - tl, 632 - raw.length);
      for (let k = 0; k < burst; k++) {
        t += 1;
        raw.push({
          id: `tool-${tl}`,
          create_time: t,
          author: { role: 'tool' },
          content: { content_type: 'execution_output', text: `out ${tl}` }
        });
        tl++;
      }
    }
    if (a < 163 && raw.length < 632) {
      if (anomalyCount < 20 && a > 0 && a % 5 === 0) {
        t -= 4; // 4s regeneration anomaly (must stay warning, not fail)
        anomalyCount++;
      } else {
        t += 8;
      }
      raw.push({
        id: `a-${a}`,
        create_time: t,
        author: { role: 'assistant' },
        content: { content_type: 'text', parts: [`Assistant turn ${a}`] }
      });
      a++;
    }
    const othersRemaining = (u < 131) || (tc < 64) || (tl < 249) || (a < 163);
    if (h < 25 && raw.length < 632 && (!othersRemaining || raw.length % 20 > 15)) {
      t += 1;
      raw.push({
        id: `h-${h}`,
        create_time: t,
        author: { role: 'user' },
        metadata: { is_visually_hidden_from_conversation: true },
        content: { content_type: 'text', parts: [`hidden ${h}`] }
      });
      h++;
    }
  }
  return raw;
}

describe('v0.7.2: Fast path, order preservation, timestamps, timeouts, and shown-in-chat counts', () => {
  it('fast path finishes 632-raw v2 chat immediately as COMPLETE without hitting legacy endpoint, preserving order and exact counts', async () => {
    const raw = buildRealAccount632Fixture();
    expect(raw.length).toBe(632);
    // Split into exact 3 pages oldest->newest: 139, 187, 306 (fetched newest->oldest: 306, 187, 139)
    const pNewest = raw.slice(326, 632);
    const pMiddle = raw.slice(139, 326);
    const pOldest = raw.slice(0, 139);
    let legacyCalls = 0;

    const fetchImpl = vi.fn(async (url) => {
      if (url.includes('/api/auth/session')) {
        return { ok: true, status: 200, json: async () => ({ accessToken: 'tok-fast' }) };
      }
      if (url.includes('/backend-api/conversation/')) {
        legacyCalls++;
        return new Promise(() => {}); // Never responds (would hang if called on default fast path!)
      }
      const before = new URL(url).searchParams.get('before');
      const slice = !before ? pNewest : before === 'cur-mid' ? pMiddle : pOldest;
      const hasPrev = !before ? true : before === 'cur-mid' ? true : false;
      const nextCur = !before ? 'cur-mid' : before === 'cur-mid' ? 'cur-old' : null;
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          conversation_id: CONV_ID,
          title: 'Real 632 Shape',
          current_node: raw[raw.length - 1].id,
          messages: slice,
          page_info: { has_previous_page: hasPrev, start_cursor: nextCur }
        })
      };
    });

    const t0 = performance.now();
    const res = await fetchChatGPTConversationViaApi(PAGE_URL, {
      fetchImpl,
      sleepFn: async () => {},
      interPageDelayMs: 0,
      domTurnCount: 6
    });
    const elapsed = performance.now() - t0;

    expect(legacyCalls).toBe(0);
    expect(elapsed).toBeLessThan(2000);
    expect(res.completeness).toBe('COMPLETE');
    expect(res.verificationLevel).toMatch(/Standard/i);
    expect(res.messages.length).toBe(294);
    expect(res.roleCounts.toolCalls).toBe(64);
    expect(res.roleCounts.shownTurns).toBe(294);
    expect(res.roleCounts.totalRaw).toBe(632);
    // Exact interleaved order: first two shown turns are u-0 then a-0 (NOT all users then all assistants)
    expect(res.messages[0].id).toBe('u-0');
    expect(res.messages[1].id).toBe('a-0');
    expect(res.messages[2].id).toBe('u-1');
    expect(res.messages[3].id).toBe('a-1');
    // Small 2-7s regeneration anomalies stay warnings, not failures
    const orderCheck = res.verification.checks.find(c => c.id === 'ORDER');
    expect(orderCheck?.status).toBe('warning');
    // Markdown front matter agrees with exact shown count (N=294, R=632)
    const md = renderConversationToMarkdown(
      { title: res.title, sourceProvider: 'chatgpt', messages: res.messages },
      { completeness: res.completeness, roleCounts: res.roleCounts }
    );
    expect(md).toContain('counts: {total:632,shown:294,visible:294,user:131,assistant:163,tool_calls:64,tool:249,hidden:25,system:0,other:0}');
  });

  it('mergeApiAndDomMessages NEVER groups all user turns before assistant turns when DOM holds user-only ms timestamps', () => {
    const apiMessages = [];
    for (let i = 0; i < 6; i++) {
      apiMessages.push({
        id: `u-${i}`,
        role: 'user',
        timestamp: 1730000000 + i * 20,
        content: [{ type: 'text', text: `User ${i}` }]
      });
      apiMessages.push({
        id: `a-${i}`,
        role: 'assistant',
        timestamp: 1730000000 + i * 20 + 5,
        content: [{ type: 'text', text: `Assistant ${i}` }]
      });
    }
    // Simulate DOM containing only the user turns with ms Date.now() timestamps
    const userOnlyDom = Array.from({ length: 6 }, (_, i) => ({
      id: `u-${i}`,
      role: 'user',
      timestamp: Date.now() + i * 1000,
      content: [{ type: 'text', text: `DOM User ${i}` }]
    }));

    const merged = mergeApiAndDomMessages(apiMessages, userOnlyDom);
    expect(merged.map(m => m.id)).toEqual(apiMessages.map(m => m.id));
  });

  it('normalizes timestamps to seconds and treats >60s decrease as ORDER fail while <=10s stays warning', () => {
    expect(normalizeTimestamp(1730000000)).toBe(1730000000);
    expect(normalizeTimestamp(1730000000123)).toBe(1730000000.123);

    const small = [
      { id: '1', parent: null, create_time: 1000, author: { role: 'user' } },
      { id: '2', parent: '1', create_time: 993, author: { role: 'assistant' } } // -7s
    ];
    const vSmall = verifyCapture({
      rawChain: small,
      rawMessages: small,
      messages: small.map(m => ({ id: m.id, role: m.author.role, timestamp: m.create_time })),
      hasPreviousPage: false,
      currentNode: '2',
      pages: [{ newIdsAdded: 2, overlapCount: 0, byteSize: 50 }]
    });
    expect(vSmall.status).toBe('COMPLETE');
    expect(vSmall.checks.find(c => c.id === 'ORDER')?.status).toBe('warning');

    const big = [
      { id: '1', parent: null, create_time: 3000000, author: { role: 'user' } },
      { id: '2', parent: '1', create_time: 127727, author: { role: 'assistant' } } // -2.87M s
    ];
    const vBig = verifyCapture({
      rawChain: big,
      rawMessages: big,
      messages: big.map(m => ({ id: m.id, role: m.author.role, timestamp: m.create_time })),
      hasPreviousPage: false,
      currentNode: '2',
      pages: [{ newIdsAdded: 2, overlapCount: 0, byteSize: 50 }]
    });
    expect(vBig.status).toBe('PARTIAL');
    expect(vBig.checks.find(c => c.id === 'ORDER')?.status).toBe('fail');
  });

  it('property: random DOM subsets merged with API preserve exact API subsequence order', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('user', 'assistant'), { minLength: 4, maxLength: 20 }),
        fc.array(fc.boolean(), { minLength: 4, maxLength: 20 }),
        (roles, mask) => {
          const api = roles.map((r, i) => ({
            id: `msg-${i}`,
            role: r,
            timestamp: 1730000000 + i * 5,
            content: [{ type: 'text', text: `body ${i}` }]
          }));
          const domSubset = api.filter((_, i) => mask[i % mask.length]);
          const merged = mergeApiAndDomMessages(api, domSubset);
          const apiPos = new Map(api.map((m, idx) => [m.id, idx]));
          const positions = merged.filter(m => apiPos.has(m.id)).map(m => apiPos.get(m.id));
          for (let i = 1; i < positions.length; i++) {
            expect(positions[i]).toBeGreaterThan(positions[i - 1]);
          }
        }
      ),
      { seed: 20261229, numRuns: 100 }
    );
  });

  it('enforces exact shown-turns counts (excluding tool-call assistant turns)', () => {
    const raw = buildRealAccount632Fixture();
    const counts = computeRoleCounts(raw);
    expect(counts.user).toBe(131);
    expect(counts.assistant).toBe(163);
    expect(counts.toolCalls).toBe(64);
    expect(counts.tool).toBe(249);
    expect(counts.hidden).toBe(25);
    expect(counts.system).toBe(0);
    expect(counts.shownTurns).toBe(294);
    expect(counts.visibleTurns).toBe(294);
    expect(counts.totalRaw).toBe(632);

    const parsed = parseFlatMessagesPayload(raw, { currentNode: raw[raw.length - 1].id });
    expect(parsed.messages.length).toBe(294);
  });

  it('times out API phase cleanly with STAGE_TIMEOUT:api and emits non-null live report with pageLog', async () => {
    const liveSnapshots = [];
    const fetchImpl = vi.fn(async (url, init) => {
      if (url.includes('/api/auth/session')) {
        return { ok: true, status: 200, json: async () => ({ accessToken: 'tok-timeout' }) };
      }
      const before = new URL(url).searchParams.get('before');
      if (!before) {
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            conversation_id: CONV_ID,
            title: 'Timeout Test',
            current_node: 'm-1',
            messages: [
              { id: 'm-0', create_time: 100, author: { role: 'user' }, content: { content_type: 'text', parts: ['hi'] } },
              { id: 'm-1', create_time: 110, author: { role: 'assistant' }, content: { content_type: 'text', parts: ['hello'] } }
            ],
            page_info: { has_previous_page: true, start_cursor: 'cur-hang' }
          })
        };
      }
      return new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });

    const res = await fetchChatGPTConversationViaApi(PAGE_URL, {
      fetchImpl,
      sleepFn: async () => {},
      interPageDelayMs: 0,
      apiTimeoutMs: 120,
      onLiveReport: snap => liveSnapshots.push(snap)
    });

    expect(res.ok).toBe(true);
    expect(res.completeness).toBe('PARTIAL');
    expect(res.reasonCode).toBe('STAGE_TIMEOUT:api');
    expect(res.messages.length).toBe(2);
    expect(liveSnapshots.length).toBeGreaterThanOrEqual(2);
    expect(liveSnapshots.every(s => s !== null && typeof s.elapsedMs === 'number')).toBe(true);
    const withPage = liveSnapshots.find(s => Array.isArray(s.pageLog) && s.pageLog.length === 1);
    expect(withPage.pageLog[0]).toMatchObject({ pageIndex: 0, count: 2, hasPreviousPage: true, cursorPresent: true });
    expect(withPage.v2PayloadKeys?.oldestMessageKeys).toContain('id');
  });

  it('runDeepVerifyCrossCheck enforces timeout (STAGE_TIMEOUT:legacy_cross_check) and ignores classification-only diffs', async () => {
    const hangingFetch = vi.fn(async (url, init) => {
      if (url.includes('/api/auth/session')) {
        return { ok: true, status: 200, json: async () => ({ accessToken: 'tok-dv' }) };
      }
      return new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });

    const timedOut = await runDeepVerifyCrossCheck({
      conversationId: CONV_ID,
      rawMessages: [{ id: 'm-1', author: { role: 'user' }, content: { parts: ['hi'] } }],
      fetchImpl: hangingFetch,
      timeoutMs: 80
    });
    expect(timedOut.status).toBe('unavailable');
    expect(timedOut.reason).toBe('STAGE_TIMEOUT:legacy_cross_check');

    // Pure diffShownTurns returns hash prefixes only, never raw ids
    const diff = await diffShownTurns(
      [{ id: 'secret-v2-id', role: 'assistant' }],
      [{ id: 'secret-legacy-id', role: 'user' }]
    );
    expect(diff.onlyInV2[0].idHashPrefix).toMatch(/^[a-f0-9]{12}$/);
    expect(diff.onlyInV2[0].role).toBe('assistant');
    expect(JSON.stringify(diff)).not.toContain('secret-v2-id');
    expect(JSON.stringify(diff)).not.toContain('secret-legacy-id');

    // Classification-only difference (same IDs in both raw payloads, classified differently) -> verified
    const classFetch = vi.fn(async (url) => {
      if (url.includes('/api/auth/session')) {
        return { ok: true, status: 200, json: async () => ({ accessToken: 'tok-cls' }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          current_node: 'a1',
          mapping: {
            root: { id: 'root', parent: null, children: ['u1'], message: null },
            u1: { id: 'u1', parent: 'root', children: ['tc1'], message: { id: 'u1', author: { role: 'user' }, content: { parts: ['q'] } } },
            tc1: { id: 'tc1', parent: 'u1', children: ['a1'], message: { id: 'tc1', recipient: 'python', author: { role: 'assistant' }, content: { text: 'code' } } },
            a1: { id: 'a1', parent: 'tc1', children: [], message: { id: 'a1', author: { role: 'assistant' }, content: { parts: ['ans'] } } }
          }
        })
      };
    });
    const clsRes = await runDeepVerifyCrossCheck({
      conversationId: CONV_ID,
      rawMessages: [
        { id: 'u1', author: { role: 'user' }, content: { parts: ['q'] } },
        { id: 'tc1', author: { role: 'assistant' }, content: { parts: ['code'] } },
        { id: 'a1', author: { role: 'assistant' }, content: { parts: ['ans'] } }
      ],
      currentNode: 'a1',
      fetchImpl: classFetch
    });
    expect(clsRes.status).toBe('verified');
    expect(clsRes.note).toBe('classification_only_diff');
  });
});
