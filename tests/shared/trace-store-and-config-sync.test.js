import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { CHATGPT_CONFIG } from '@/adapters/chatgpt/config.js';
import { CLAUDE_CONFIG } from '@/adapters/claude/config.js';
import { GEMINI_CONFIG } from '@/adapters/gemini/config.js';
import {
  appendTraceEntry,
  getRecentTrace,
  saveTabReport,
  getTabReport,
  resetTraceStoreForTests
} from '@/background/trace-store.js';
import { buildFullTestReport } from '@/ui/popup/error-helper.js';

describe('Diagnostics trace store, tab reports, and config single-source-of-truth', () => {
  beforeEach(() => {
    resetTraceStoreForTests();
  });

  it('persists sanitized trace entries (no tokens/text) and returns >= 8 entries for a full capture+handoff flow', async () => {
    const events = [
      { stage: 'health', event: 'selector_health', provider: 'chatgpt', status: 'ok', tabId: 7 },
      { stage: 'capture', event: 'capture_started', provider: 'chatgpt', tabId: 7 },
      { stage: 'verify', event: 'verify_capture', provider: 'chatgpt', status: 'COMPLETE', tabId: 7 },
      { stage: 'report', event: 'build_report', status: 'COMPLETE', tabId: 7 },
      { stage: 'capture', event: 'capture_finished', provider: 'chatgpt', status: 'COMPLETE', tabId: 7, meta: { accessToken: 'secret-token', count: 42 } },
      { stage: 'handoff', event: 'prepare_preview', provider: 'claude', status: 'file', tabId: 7 },
      { stage: 'handoff', event: 'launch_handoff', provider: 'claude', status: 'ok', tabId: 7 },
      { stage: 'handoff', event: 'get_pending_handoff', provider: 'claude', status: 'found', tabId: 7 },
      { stage: 'handoff', event: 'clear_handoff', provider: 'claude', status: 'ok', tabId: 7 }
    ];
    for (const ev of events) {
      await appendTraceEntry(ev);
    }
    const recent = await getRecentTrace(50, 7);
    expect(recent.length).toBeGreaterThanOrEqual(8);
    expect(JSON.stringify(recent)).not.toContain('secret-token');
  });

  it('persists per-tab reports and returns explicit message instead of null when absent', async () => {
    expect(await getTabReport(99)).toBeNull();
    const emptyFull = JSON.parse(buildFullTestReport({ providerId: 'chatgpt' }));
    expect(emptyFull.verificationReport).toMatchObject({
      stage: 'idle',
      status: 'IDLE',
      pageLog: [],
      trace: []
    });

    await saveTabReport(99, {
      status: 'PARTIAL',
      reasonCode: 'USER_FINISHED_EARLY',
      pendingDecision: true,
      verificationReport: { status: 'PARTIAL', totalMessages: 12 }
    });
    const stored = await getTabReport(99);
    expect(stored.pendingDecision).toBe(true);
    expect(stored.verificationReport).toMatchObject({ status: 'PARTIAL', totalMessages: 12 });
  });

  it('ensures injectors do not hardcode selectors outside their provider config.js', () => {
    const pairs = [
      { file: 'src/adapters/chatgpt/injector.js', config: CHATGPT_CONFIG },
      { file: 'src/adapters/claude/injector.js', config: CLAUDE_CONFIG },
      { file: 'src/adapters/gemini/injector.js', config: GEMINI_CONFIG }
    ];
    const selectorCallRegex = /\.querySelector(?:All)?\(\s*(['"`])([^'"`]+)\1\s*\)/g;
    for (const { file, config } of pairs) {
      const content = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      const allConfigured = new Set(Object.values(config.selectors).flat());
      let m;
      while ((m = selectorCallRegex.exec(content)) !== null) {
        expect(allConfigured.has(m[2]), `${file} has hardcoded selector not in config.js: ${m[2]}`).toBe(true);
      }
    }
  });
});
