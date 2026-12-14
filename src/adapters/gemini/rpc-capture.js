/**
 * Experimental optional Gemini batchexecute RPC capture (`hNvQHb`).
 * Disabled by default; only runs when `options.experimentalGeminiRpc === true`.
 * Always falls back cleanly to DOM capture on any auth, token, or format mismatch.
 */

import { recordSanitizedApiSample } from '../../shared/sample-sanitizer.js';

export const GEMINI_BATCHEXECUTE_URL =
  'https://gemini.google.com/_/BardChatUi/data/batchexecute';
export const GEMINI_HISTORY_RPC_ID = 'hNvQHb';

export function extractSnlm0eToken(doc) {
  if (!doc) return null;
  try {
    const win = doc.defaultView;
    const wizToken = win?.WIZ_global_data?.SNlM0e;
    if (typeof wizToken === 'string' && wizToken.length > 4) {
      return wizToken;
    }
  } catch {}

  const scripts = Array.from(doc.querySelectorAll('script'));
  for (const script of scripts) {
    const text = script.textContent || '';
    const match = text.match(/"SNlM0e"\s*:\s*"([^"]+)"/);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

function normalizeGeminiConversationParam(conversationId) {
  if (!conversationId) return null;
  return conversationId.startsWith('c_') ? conversationId : `c_${conversationId}`;
}

function findFirstString(value, depth = 0) {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value) || depth > 5) return null;
  for (const item of value) {
    const found = findFirstString(item, depth + 1);
    if (found && found.trim()) return found;
  }
  return null;
}

export function parseGeminiBatchResponse(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) return [];
  const cleaned = rawText.replace(/^\)\]\}'\s*\n?/, '');
  const lines = cleaned.split('\n').map(l => l.trim()).filter(Boolean);

  for (const line of lines) {
    if (!line.startsWith('[')) continue;
    try {
      const outer = JSON.parse(line);
      if (!Array.isArray(outer)) continue;
      for (const frame of outer) {
        if (!Array.isArray(frame) || frame[0] !== 'wrb.fr' || frame[1] !== GEMINI_HISTORY_RPC_ID) {
          continue;
        }
        if (typeof frame[2] !== 'string') continue;
        const inner = JSON.parse(frame[2]);
        const turnsRoot = Array.isArray(inner?.[0]) ? inner[0] : Array.isArray(inner) ? inner : null;
        if (!turnsRoot) continue;

        const messages = [];
        let index = 0;
        for (const item of turnsRoot) {
          if (!Array.isArray(item)) continue;
          const userPrompt = findFirstString(item?.[2]);
          const modelText = findFirstString(item?.[3]);
          if (typeof userPrompt === 'string' && userPrompt.trim()) {
            messages.push({
              id: `gemini-rpc-${++index}`,
              role: 'user',
              content: [{ type: 'text', text: userPrompt.trim() }]
            });
          }
          if (typeof modelText === 'string' && modelText.trim()) {
            messages.push({
              id: `gemini-rpc-${++index}`,
              role: 'assistant',
              content: [{ type: 'text', text: modelText.trim() }]
            });
          }
        }
        if (messages.length > 0) {
          return messages;
        }
      }
    } catch {
      continue;
    }
  }
  return [];
}

export async function attemptGeminiRpcCapture(doc, conversationId, options = {}) {
  if (!options.experimentalGeminiRpc) {
    return null;
  }

  const snlm0e = extractSnlm0eToken(doc);
  const rpcConvId = normalizeGeminiConversationParam(conversationId);
  if (!snlm0e || !rpcConvId) {
    return null;
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return null;
  }

  const fReq = JSON.stringify([[[GEMINI_HISTORY_RPC_ID, JSON.stringify([rpcConvId, 100, null, 1, [1], [4], null, 1]), null, 'generic']]]);
  const body = new URLSearchParams({
    'f.req': fReq,
    at: snlm0e
  }).toString();

  const res = await fetchImpl(`${GEMINI_BATCHEXECUTE_URL}?rpcids=${GEMINI_HISTORY_RPC_ID}`, {
    method: 'POST',
    credentials: 'include',
    signal: options.signal,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'
    },
    body
  });

  if (!res.ok) {
    throw new Error(`Gemini experimental RPC responded with HTTP ${res.status}`);
  }

  const text = await res.text();
  if (process.env.NODE_ENV !== 'production') {
    recordSanitizedApiSample('gemini', { rawLength: text.length, previewLines: text.split('\n').slice(0, 6) });
  }
  const messages = parseGeminiBatchResponse(text);
  if (messages.length === 0) {
    return null;
  }

  options.onProgress?.({
    method: 'API',
    messagesCaptured: messages.length,
    elapsed: 0,
    phase: 'complete'
  });

  return {
    messages,
    completeness: 'UNKNOWN',
    warnings: ['Captured via experimental Gemini RPC; verify completeness carefully.']
  };
}
