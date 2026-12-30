import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fetchChatGPTConversationViaApi } from '../../src/adapters/chatgpt/api-client.js';
import { parseFlatMessagesPayload } from '../../src/adapters/chatgpt/api-parsers.js';
import { buildFullTestReport } from '../../src/ui/popup/error-helper.js';

const fixture = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../fixtures/chatgpt-v2-multimodal-loss.json'), 'utf8')
);
const CONV_ID = fixture.conversation_id;
const PAGE_URL = `https://chatgpt.com/c/${CONV_ID}`;

describe('v0.7.3 drop ledger', () => {
  it('records dropped turns by reason and content_type name plus distinct contentTypesSeen without leaking content', async () => {
    const fetchImpl = vi.fn(async url => {
      if (url.includes('/api/auth/session')) {
        return { ok: true, status: 200, json: async () => ({ accessToken: 'tok-ledger' }) };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => fixture
      };
    });

    const res = await fetchChatGPTConversationViaApi(PAGE_URL, {
      fetchImpl,
      sleepFn: async () => {},
      interPageDelayMs: 0
    });

    const ledger = res.verificationReport.dropLedger;
    const seen = res.verificationReport.contentTypesSeen;

    expect(ledger).toBeTruthy();
    expect(typeof ledger.totalDropped).toBe('number');
    expect(ledger.byReason.empty_text).toBeGreaterThanOrEqual(1);
    expect(ledger.byContentType.text).toBeGreaterThanOrEqual(1);

    // Distinct content_type names seen across all raw messages (sorted, names only)
    expect(seen).toEqual([
      'canvas',
      'code',
      'execution_output',
      'multimodal_text',
      'reasoning_recap',
      'tether_browsing_display',
      'text',
      'thoughts'
    ]);

    // Privacy: never embeds message text, filenames, or prompts in ledger / report
    const full = buildFullTestReport({
      providerId: 'chatgpt',
      verificationReport: res.verificationReport
    });
    const parsedFull = JSON.parse(full);
    expect(parsedFull.dropLedger).toEqual(ledger);
    expect(parsedFull.contentTypesSeen).toEqual(seen);
    const ledgerJson = JSON.stringify({ dropLedger: parsedFull.dropLedger, contentTypesSeen: parsedFull.contentTypesSeen });
    expect(ledgerJson).not.toContain('Planning the asset review');
    expect(ledgerJson).not.toContain('architecture-spec.pdf');
    expect(ledgerJson).not.toContain('Project Plan');
    expect(ledgerJson).not.toContain('HIDDEN_INTERNAL_MARKER');

    // Sum of byContentType counts equals totalDropped and explains gap between raw shown candidates and parsed.messages
    const sumByType = Object.values(ledger.byContentType).reduce((a, b) => a + b, 0);
    const sumByReason = Object.values(ledger.byReason).reduce((a, b) => a + b, 0);
    expect(sumByType).toBe(ledger.totalDropped);
    expect(sumByReason).toBe(ledger.totalDropped);
    expect(res.messages.length + ledger.totalDropped).toBe(
      fixture.messages.filter(m => !m.metadata?.is_visually_hidden_from_conversation && (m.author.role === 'user' || m.author.role === 'assistant') && m.recipient === 'all').length
    );

    // Direct parser test returns same ledger shape
    const direct = parseFlatMessagesPayload(fixture.messages, { currentNode: fixture.current_node });
    expect(direct.dropLedger).toEqual(ledger);
    expect(direct.contentTypesSeen).toEqual(seen);
  });
});
