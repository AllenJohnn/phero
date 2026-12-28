import { Logger } from '../../shared/logger.js';
import { fetchWithRetry } from '../chatgpt/api-backoff.js';
import { recordSanitizedApiSample } from '../../shared/sample-sanitizer.js';

const ROOT_PARENT_UUID = '00000000-0000-4000-8000-000000000000';

let cachedOrgIds = [];
let cachedWorkingOrgId = null;

export class ClaudeApiError extends Error {
  constructor(message, { status = 0, code = 'CLAUDE_API_ERROR' } = {}) {
    super(message);
    this.name = 'ClaudeApiError';
    this.status = status;
    this.code = code;
  }
}

export function resetClaudeOrgCache() {
  cachedOrgIds = [];
  cachedWorkingOrgId = null;
}

function splitMarkdownText(text, blocksArray) {
  if (!text) return;
  const regex = /```([\w\-+]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      const precedingText = text.slice(lastIndex, match.index).trim();
      if (precedingText) {
        blocksArray.push({ type: 'text', text: precedingText });
      }
    }
    blocksArray.push({
      type: 'code',
      language: match[1] ? match[1].trim() : 'text',
      code: match[2].trim()
    });
    lastIndex = regex.lastIndex;
  }
  const trailingText = text.slice(lastIndex).trim();
  if (trailingText) {
    blocksArray.push({ type: 'text', text: trailingText });
  }
}

export function parseClaudeConversationTree(chatMessages, leafUuid, options = {}) {
  const { includeThinkingAndTools = false } = options;
  const msgMap = new Map();
  const parentIds = new Set();

  for (const msg of chatMessages) {
    if (msg?.uuid) {
      msgMap.set(msg.uuid, msg);
    }
    if (msg?.parent_message_uuid && msg.parent_message_uuid !== ROOT_PARENT_UUID) {
      parentIds.add(msg.parent_message_uuid);
    }
  }

  const leaves = chatMessages
    .filter(m => m?.uuid && !parentIds.has(m.uuid))
    .slice()
    .sort((a, b) => {
      if (typeof a.index === 'number' && typeof b.index === 'number' && a.index !== b.index) {
        return a.index - b.index;
      }
      const ta = a.created_at ? Date.parse(a.created_at) : 0;
      const tb = b.created_at ? Date.parse(b.created_at) : 0;
      return ta - tb;
    });

  const totalBranches = Math.max(1, leaves.length);
  const alternateCount = Math.max(0, totalBranches - 1);
  const leafPos = leaves.findIndex(l => l.uuid === leafUuid);
  const exportedBranchIndex = leafPos >= 0 ? leafPos + 1 : 1;

  const path = [];
  const visited = new Set();
  let currId = leafUuid;
  let reachedRoot = false;
  let brokenParentId = null;

  while (currId && currId !== ROOT_PARENT_UUID) {
    if (visited.has(currId)) {
      brokenParentId = currId;
      break;
    }
    visited.add(currId);
    const msg = msgMap.get(currId);
    if (!msg) {
      brokenParentId = currId;
      break;
    }
    path.push(msg);
    currId = msg.parent_message_uuid;
  }

  if (currId === ROOT_PARENT_UUID || !currId) {
    reachedRoot = true;
  }

  path.reverse();

  const normalized = [];
  for (const msg of path) {
    const role = msg.sender === 'human' ? 'user' : 'assistant';
    const blocks = [];

    if (msg.content && Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part.type === 'text') {
          splitMarkdownText(part.text, blocks);
        } else if (part.type === 'thinking') {
          if (includeThinkingAndTools && (part.thinking || part.text)) {
            blocks.push({
              type: 'text',
              text: `[thinking]\n${part.thinking || part.text}`
            });
          }
        } else if (part.type === 'tool_use') {
          if (includeThinkingAndTools) {
            const payload = {
              tool: part.name || 'tool_use',
              ...(part.id ? { id: part.id } : {}),
              input: part.input ?? {}
            };
            blocks.push({
              type: 'code',
              language: 'tool_use',
              code: JSON.stringify(payload, null, 2)
            });
          }
        } else if (part.type === 'tool_result') {
          if (includeThinkingAndTools) {
            const rawOut = typeof part.content === 'string'
              ? part.content
              : JSON.stringify(part.content ?? part, null, 2);
            blocks.push({
              type: 'code',
              language: 'tool_result',
              code: rawOut
            });
          }
        }
      }
    } else if (msg.text) {
      splitMarkdownText(msg.text, blocks);
    }

    const attachmentLists = [msg.attachments, msg.files];
    for (const list of attachmentLists) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const name = typeof item === 'string'
          ? item
          : item?.file_name || item?.name || item?.filename;
        if (name) {
          blocks.push({ type: 'file', name });
        }
      }
    }

    if (blocks.length > 0) {
      normalized.push({
        id: msg.uuid,
        role,
        content: blocks,
        ...(msg.created_at ? { timestamp: Date.parse(msg.created_at) || undefined } : {})
      });
    }
  }

  return {
    messages: normalized,
    reachedRoot,
    brokenParentId,
    branchCount: totalBranches,
    branchInfo: {
      exportedBranchId: leafUuid,
      exportedBranchIndex,
      totalBranches,
      alternateCount
    }
  };
}

export function parseClaudeMessages(chatMessages, leafUuid, options = {}) {
  return parseClaudeConversationTree(chatMessages, leafUuid, options).messages;
}

function createSameOriginInit() {
  return {
    method: 'GET',
    credentials: 'include',
    headers: {
      Accept: 'application/json'
    }
  };
}

async function fetchClaudeEndpoint(url, options) {
  try {
    return await fetchWithRetry(url, createSameOriginInit, {
      ...options,
      providerName: 'Claude'
    });
  } catch (err) {
    if (err?.name === 'AbortError' || err instanceof ClaudeApiError) {
      throw err;
    }
    throw new ClaudeApiError(err?.message || 'Claude request failed', {
      status: err?.status || 0,
      code: err?.code || 'CLAUDE_API_ERROR'
    });
  }
}

function resolveOrigin(url) {
  try {
    if (url && /^https?:\/\//i.test(url)) {
      return new URL(url).origin;
    }
  } catch {}
  return 'https://claude.ai';
}

function orderOrganizations(orgs) {
  const valid = [];
  for (const o of orgs) {
    const id = o?.uuid || o?.id;
    if (!id || !/^[a-zA-Z0-9-]+$/.test(String(id))) continue;
    const hasChat = Array.isArray(o?.capabilities) && o.capabilities.includes('chat');
    const isPersonal = !o?.name || /personal/i.test(String(o.name)) || o?.is_personal === true;
    valid.push({
      id: String(id),
      score: (hasChat ? 2 : 0) + (isPersonal ? 1 : 0)
    });
  }
  valid.sort((a, b) => b.score - a.score);
  return Array.from(new Set(valid.map(v => v.id)));
}

export async function getClaudeOrganizations(options = {}) {
  if (cachedOrgIds.length > 0 && !options.bypassCache) {
    return cachedOrgIds.slice();
  }

  const {
    fetchImpl = globalThis.fetch,
    origin = 'https://claude.ai',
    signal,
    maxRetries = 2,
    baseDelayMs = 200,
    maxDelayMs = 2000,
    sleepFn
  } = options;

  const res = await fetchClaudeEndpoint(`${origin}/api/organizations`, {
    fetchImpl,
    signal,
    maxRetries,
    baseDelayMs,
    maxDelayMs,
    sleepFn
  });

  if (res.status === 401 || res.status === 403) {
    throw new ClaudeApiError(
      'Claude session missing or logged out (HTTP ' + res.status + '). Sign in on claude.ai and refresh.',
      { status: res.status, code: 'UNAUTHORIZED' }
    );
  }
  if (!res.ok) {
    throw new ClaudeApiError(
      `Claude organizations endpoint responded with ${res.status}`,
      { status: res.status, code: res.status === 429 ? 'RATE_LIMITED' : 'HTTP_ERROR' }
    );
  }

  const orgs = await res.json();
  if (!Array.isArray(orgs) || orgs.length === 0) {
    throw new ClaudeApiError('No Claude organization found for active session.', {
      status: 200,
      code: 'MISSING_ORG'
    });
  }

  const orderedIds = orderOrganizations(orgs);
  if (orderedIds.length === 0) {
    throw new ClaudeApiError('Invalid Claude organization identifier returned by API.', {
      status: 200,
      code: 'INVALID_ORG'
    });
  }

  cachedOrgIds = orderedIds;
  return cachedOrgIds.slice();
}

export async function getClaudeOrganizationId(options = {}) {
  if (cachedWorkingOrgId && !options.bypassCache) {
    return cachedWorkingOrgId;
  }
  const orgIds = await getClaudeOrganizations(options);
  return orgIds[0];
}

export async function attemptNetworkCapture(url, options = {}) {
  const match = String(url || '').match(/\/chat\/([a-zA-Z0-9-]+)/);
  if (!match) return null;
  const conversationId = match[1];
  if (!/^[a-zA-Z0-9-]+$/.test(conversationId)) return null;

  const {
    fetchImpl = globalThis.fetch,
    signal,
    includeThinkingAndTools = false,
    onProgress,
    maxRetries = 2,
    baseDelayMs = 250,
    maxDelayMs = 4000,
    sleepFn
  } = options;

  const startedAt = Date.now();
  onProgress?.({
    method: 'API',
    messagesCaptured: 0,
    elapsed: 0,
    phase: 'org'
  });

  const origin = resolveOrigin(url);
  const orgOpts = {
    fetchImpl,
    origin,
    signal,
    maxRetries,
    baseDelayMs,
    maxDelayMs,
    sleepFn
  };

  let candidateOrgs = await getClaudeOrganizations(orgOpts);
  if (cachedWorkingOrgId && candidateOrgs.includes(cachedWorkingOrgId)) {
    candidateOrgs = [cachedWorkingOrgId, ...candidateOrgs.filter(id => id !== cachedWorkingOrgId)];
  }

  let res = null;
  let lastErrorStatus = 0;
  let triedFreshOrgs = false;

  for (let i = 0; i < candidateOrgs.length; i++) {
    const orgId = candidateOrgs[i];
    const endpoint = `${origin}/api/organizations/${orgId}/chat_conversations/${conversationId}?tree=True&rendering_mode=messages&render_all_tools=true`;
    const attemptRes = await fetchClaudeEndpoint(endpoint, {
      fetchImpl,
      signal,
      maxRetries,
      baseDelayMs,
      maxDelayMs,
      sleepFn
    });

    if (attemptRes.ok) {
      res = attemptRes;
      cachedWorkingOrgId = orgId;
      break;
    }

    lastErrorStatus = attemptRes.status;

    if (attemptRes.status === 401) {
      throw new ClaudeApiError(
        'Claude conversation endpoint rejected session (HTTP 401). Sign in again and refresh.',
        { status: 401, code: 'UNAUTHORIZED' }
      );
    }

    // For 403 or 404 on a specific org, refresh org list once in case user switched orgs (personal vs team)
    if (attemptRes.status === 403 || attemptRes.status === 404) {
      if (cachedWorkingOrgId === orgId) {
        cachedWorkingOrgId = null;
      }
      if (!triedFreshOrgs && i === candidateOrgs.length - 1) {
        triedFreshOrgs = true;
        const freshOrgs = await getClaudeOrganizations({ ...orgOpts, bypassCache: true });
        for (const fId of freshOrgs) {
          if (!candidateOrgs.includes(fId)) {
            candidateOrgs.push(fId);
          }
        }
      }
      continue;
    }

    throw new ClaudeApiError(
      `Claude API responded with HTTP ${attemptRes.status}`,
      { status: attemptRes.status, code: attemptRes.status === 429 ? 'RATE_LIMITED' : 'HTTP_ERROR' }
    );
  }

  if (!res) {
    if (lastErrorStatus === 403) {
      throw new ClaudeApiError(
        'Claude conversation endpoint rejected access across available organizations (HTTP 403). Sign in again and refresh.',
        { status: 403, code: 'UNAUTHORIZED' }
      );
    }
    throw new ClaudeApiError(
      `Claude API responded with HTTP ${lastErrorStatus || 404}`,
      { status: lastErrorStatus || 404, code: 'NOT_FOUND' }
    );
  }

  const data = await res.json();
  if (process.env.NODE_ENV !== 'production') {
    recordSanitizedApiSample('claude', data);
  }
  if (!data || !Array.isArray(data.chat_messages) || !data.current_leaf_message_uuid) {
    Logger.warn('[PHERO] Claude API payload missing chat_messages tree fields');
    return null;
  }

  const parsed = parseClaudeConversationTree(data.chat_messages, data.current_leaf_message_uuid, {
    includeThinkingAndTools
  });

  const warnings = [];
  if (!parsed.reachedRoot) {
    warnings.push(
      `Claude parent chain stopped at missing message ${parsed.brokenParentId}; earlier turns may be missing.`
    );
  }

  onProgress?.({
    method: 'API',
    messagesCaptured: parsed.messages.length,
    elapsed: Date.now() - startedAt,
    phase: 'complete'
  });

  return {
    messages: parsed.messages,
    conversationId: data.uuid || conversationId,
    title: data.name || 'Claude Conversation',
    totalMessages: parsed.messages.length,
    branch: 'active',
    branchCount: parsed.branchCount,
    alternateVersionsCount: parsed.branchInfo.alternateCount,
    branchInfo: parsed.branchInfo,
    completeness: parsed.reachedRoot ? 'COMPLETE' : 'PARTIAL',
    warnings,
    captureMethod: 'API'
  };
}
