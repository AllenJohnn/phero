import { computeRoleCounts, CHECK_STATUS } from './role-counts.js';

let localVerifiers = null;

/**
 * Registers in-process verifier implementations (used in unit tests / Node).
 * Kept separate so dist/content.js does not bundle completeness, SHA-256, or provider-verifier.
 */
export function registerLocalVerifiers(impls) {
  localVerifiers = impls;
}

function stripMessageForIpc(msg) {
  if (!msg || typeof msg !== 'object') return msg;
  const rawParent = msg.parent !== undefined
    ? msg.parent
    : msg.parent_id !== undefined
      ? msg.parent_id
      : msg.parent_message_uuid;
  const slim = {
    id: msg.id ?? msg.uuid ?? null,
    create_time: msg.create_time ?? msg.timestamp ?? null,
    timestamp: msg.timestamp ?? msg.create_time ?? null,
    role: msg.role ?? msg.author?.role ?? null
  };
  if (rawParent !== undefined) slim.parent = rawParent;
  if (msg.uuid !== undefined) slim.uuid = msg.uuid;
  if (msg.parent_message_uuid !== undefined) slim.parent_message_uuid = msg.parent_message_uuid;
  if (msg.parentIsRoot !== undefined) slim.parentIsRoot = msg.parentIsRoot;
  if (msg.parentRole !== undefined) slim.parentRole = msg.parentRole;
  if (msg.author?.role) slim.author = { role: msg.author.role };
  if (msg.recipient) slim.recipient = msg.recipient;
  if (msg.sender) slim.sender = msg.sender;
  if (msg.metadata) {
    slim.metadata = {
      ...(msg.metadata.is_visually_hidden_from_conversation ? { is_visually_hidden_from_conversation: true } : {}),
      ...(msg.metadata.is_user_system_message ? { is_user_system_message: true } : {})
    };
  }
  if (msg.content?.content_type === 'user_editable_context') {
    slim.content = { content_type: 'user_editable_context' };
  }
  return slim;
}

function slimCapturePayload(payload = {}) {
  return {
    ...payload,
    ...(Array.isArray(payload.rawChain) ? { rawChain: payload.rawChain.map(stripMessageForIpc) } : {}),
    ...(Array.isArray(payload.rawMessages) ? { rawMessages: payload.rawMessages.map(stripMessageForIpc) } : {}),
    ...(Array.isArray(payload.messages) ? { messages: payload.messages.map(stripMessageForIpc) } : {})
  };
}

function fallbackUnknownVerification(provider, payload = {}) {
  const roleCounts = payload.roleCounts || computeRoleCounts(payload.rawMessages, payload.messages);
  return {
    status: 'UNKNOWN',
    reasonCode: 'VERIFIER_UNAVAILABLE',
    checks: [
      {
        id: 'VERIFIER_BRIDGE',
        status: CHECK_STATUS.UNKNOWN,
        reasonCode: 'VERIFIER_UNAVAILABLE',
        detail: `Background verifier unavailable for ${provider}.`
      }
    ],
    stats: { roleCounts }
  };
}

async function callBackground(type, payload) {
  if (typeof globalThis.chrome?.runtime?.sendMessage !== 'function') {
    return null;
  }
  try {
    return await globalThis.chrome.runtime.sendMessage({ type, payload });
  } catch {
    return null;
  }
}

export async function verifyChatGPTCaptureAsync(payload) {
  if (localVerifiers?.verifyCapture) return localVerifiers.verifyCapture(payload);
  const res = await callBackground('PHERO_VERIFY_CAPTURE', { provider: 'chatgpt', input: slimCapturePayload(payload) });
  return res?.verification || fallbackUnknownVerification('chatgpt', payload);
}

export async function buildChatGPTReportAsync(payload) {
  if (localVerifiers?.buildVerificationReport) return localVerifiers.buildVerificationReport(payload);
  const res = await callBackground('PHERO_BUILD_REPORT', slimCapturePayload(payload));
  return res?.report || null;
}

export async function verifyClaudeCaptureAsync(payload) {
  if (localVerifiers?.verifyClaudeCapture) return localVerifiers.verifyClaudeCapture(payload);
  const res = await callBackground('PHERO_VERIFY_CAPTURE', { provider: 'claude', input: slimCapturePayload(payload) });
  return res?.verification || fallbackUnknownVerification('claude', payload);
}

export async function verifyGeminiCaptureAsync(payload) {
  if (localVerifiers?.verifyGeminiCapture) return localVerifiers.verifyGeminiCapture(payload);
  const res = await callBackground('PHERO_VERIFY_CAPTURE', { provider: 'gemini', input: slimCapturePayload(payload) });
  return res?.verification || fallbackUnknownVerification('gemini', payload);
}
