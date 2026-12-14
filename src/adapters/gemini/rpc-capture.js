import { splitMarkdownBlocks } from '../chatgpt/api-parsers.js';
import { recordSanitizedApiSample } from '../../shared/sample-sanitizer.js';

/**
 * Experimental optional Gemini batchexecute RPC capture (`hNvQHb`).
 * Disabled by default; only runs when `options.experimentalGeminiRpc === true`.
 * Always falls back cleanly to DOM capture on any auth, token, or format mismatch.
 */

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
  if (!Array.isArray(value) || depth > 6) return null;
  for (const item of value) {
    const found = findFirstString(item, depth + 1);
    if (found && found.trim()) return found;
  }
  return null;
}

function extractChunksFromEnvelope(rawText) {
  const withoutPrefix = rawText.replace(/^\)\]\}'\s*\r?\n?/, '');
  const lines = withoutPrefix.split(/\r?\n/);
  const parsedFrames = [];
  let malformedChunks = 0;
  let truncated = false;
  let pendingBuffer = '';
  let expectedPendingLength = null;

  const flushBuffer = (isEof = false) => {
    const trimmed = pendingBuffer.trim();
    if (!trimmed) {
      pendingBuffer = '';
      expectedPendingLength = null;
      return;
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        parsedFrames.push(parsed);
      } else {
        malformedChunks++;
      }
      pendingBuffer = '';
      expectedPendingLength = null;
    } catch {
      if (isEof) {
        malformedChunks++;
        truncated = true;
        pendingBuffer = '';
        expectedPendingLength = null;
      }
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^\d+$/.test(line)) {
      if (pendingBuffer.trim()) {
        flushBuffer(true);
      }
      expectedPendingLength = Number(line);
      continue;
    }

    if (!pendingBuffer && line.startsWith('[')) {
      try {
        const parsed = JSON.parse(line);
        if (Array.isArray(parsed)) {
          parsedFrames.push(parsed);
          expectedPendingLength = null;
          continue;
        }
      } catch {
        // Might span multiple lines or be truncated
      }
    }

    pendingBuffer = pendingBuffer ? `${pendingBuffer}\n${rawLine}` : rawLine;
    flushBuffer(false);
  }

  if (pendingBuffer.trim()) {
    flushBuffer(true);
  } else if (expectedPendingLength !== null && expectedPendingLength > 0) {
    // Length prefix appeared with no payload following it
    truncated = true;
  }

  return { parsedFrames, malformedChunks, truncated };
}

export function parseGeminiBatchEnvelope(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { messages: [], malformedChunks: 0, truncated: false, frameCount: 0 };
  }

  const { parsedFrames, malformedChunks: chunkErrors, truncated } = extractChunksFromEnvelope(rawText);
  let malformedChunks = chunkErrors;
  const messages = [];
  let index = 0;
  let frameCount = 0;

  for (const outer of parsedFrames) {
    for (const frame of outer) {
      if (!Array.isArray(frame) || frame[0] !== 'wrb.fr' || frame[1] !== GEMINI_HISTORY_RPC_ID) {
        continue;
      }
      frameCount++;
      if (typeof frame[2] !== 'string') {
        if (frame[5] !== undefined && frame[5] !== null) {
          malformedChunks++;
        }
        continue;
      }

      let inner;
      try {
        inner = JSON.parse(frame[2]);
      } catch {
        malformedChunks++;
        continue;
      }

      const turnsRoot = Array.isArray(inner?.[0]) ? inner[0] : Array.isArray(inner) ? inner : null;
      if (!turnsRoot) continue;

      for (const item of turnsRoot) {
        if (!Array.isArray(item)) continue;
        const userPrompt = findFirstString(item?.[2]);
        const modelText = findFirstString(item?.[3]);
        if (typeof userPrompt === 'string' && userPrompt.trim()) {
          const blocks = splitMarkdownBlocks(userPrompt.trim());
          messages.push({
            id: `gemini-rpc-${++index}`,
            role: 'user',
            content: blocks.length > 0 ? blocks : [{ type: 'text', text: userPrompt.trim() }]
          });
        }
        if (typeof modelText === 'string' && modelText.trim()) {
          const blocks = splitMarkdownBlocks(modelText.trim());
          messages.push({
            id: `gemini-rpc-${++index}`,
            role: 'assistant',
            content: blocks.length > 0 ? blocks : [{ type: 'text', text: modelText.trim() }]
          });
        }
      }
    }
  }

  return {
    messages,
    malformedChunks,
    truncated,
    frameCount
  };
}

export function parseGeminiBatchResponse(rawText) {
  return parseGeminiBatchEnvelope(rawText).messages;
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
  const parsed = parseGeminiBatchEnvelope(text);
  if (parsed.messages.length === 0) {
    return null;
  }

  options.onProgress?.({
    method: 'API',
    messagesCaptured: parsed.messages.length,
    elapsed: 0,
    phase: 'complete'
  });

  const warnings = ['Captured via experimental Gemini RPC; verify completeness carefully.'];
  if (parsed.truncated || parsed.malformedChunks > 0) {
    warnings.push('Gemini RPC response contained truncated or malformed chunks.');
  }

  return {
    messages: parsed.messages,
    completeness: parsed.truncated ? 'PARTIAL' : 'UNKNOWN',
    warnings
  };
}
