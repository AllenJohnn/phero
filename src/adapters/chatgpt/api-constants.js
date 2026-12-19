export const CHATGPT_API_ENDPOINTS = {
  SESSION: '/api/auth/session',
  CONVERSATIONS_V2: id => `/backend-api/conversations/${encodeURIComponent(id)}`,
  CONVERSATION_LEGACY: id => `/backend-api/conversation/${encodeURIComponent(id)}`
};

export const CHATGPT_API_QUERY_PARAMS = {
  INCLUDE_HAS_VERSIONS_KEY: 'include_has_versions',
  INCLUDE_HAS_VERSIONS_VALUE: 'true',
  NUM_TURNS_KEY: 'num_turns',
  NUM_TURNS_VALUE: '100',
  BEFORE_CURSOR_KEY: 'before'
};

export const CHATGPT_PAGE_INFO_FIELDS = {
  CONTAINER: 'page_info',
  HAS_PREVIOUS_PAGE: 'has_previous_page',
  START_CURSOR: 'start_cursor'
};

export const CHATGPT_MAX_PAGES = 2000;

export const CHATGPT_BACKOFF_DEFAULTS = {
  maxRetries: 8,
  baseDelayMs: 500,
  maxDelayMs: 30000,
  interPageDelayMs: 120,
  maxInterPageDelayMs: 4000,
  cooldownMs: 60000,
  maxCooldownRounds: 3
};

/**
 * Extracts a ChatGPT conversation ID from standard, GPT, or project URLs:
 * - /c/<uuid>
 * - /g/<gpt>/c/<uuid>
 * - /project/<project>/c/<uuid> (or /g/.../project/.../c/<uuid>)
 */
export function extractChatGPTConversationId(hrefOrUrl) {
  try {
    const url = hrefOrUrl instanceof URL ? hrefOrUrl : new URL(String(hrefOrUrl), 'https://chatgpt.com');
    const segments = url.pathname.split('/').filter(Boolean);
    const cIndex = segments.lastIndexOf('c');
    if (cIndex !== -1 && segments[cIndex + 1]) {
      const candidate = segments[cIndex + 1];
      if (/^[a-zA-Z0-9-]+$/.test(candidate)) {
        return candidate;
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}
