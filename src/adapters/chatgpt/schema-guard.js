import { PHERO_ERROR_CODES } from '../../shared/errors.js';

/**
 * Hand-written zero-dependency schema guard for ChatGPT API responses.
 * Returns { ok: true, shape } or { ok: false, code: 'ENDPOINT_CHANGED', diagnostic, missingFields }.
 * Only field NAMES are ever recorded — never message text or token values.
 */
export function validateChatGPTApiResponse(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return {
      ok: false,
      code: PHERO_ERROR_CODES.ENDPOINT_CHANGED,
      missingFields: ['root_object'],
      diagnostic: `Expected JSON object, received ${data === null ? 'null' : Array.isArray(data) ? 'array' : typeof data}.`
    };
  }

  // Legacy mapping shape
  if (data.mapping !== undefined) {
    if (!data.mapping || typeof data.mapping !== 'object' || Array.isArray(data.mapping)) {
      return {
        ok: false,
        code: PHERO_ERROR_CODES.ENDPOINT_CHANGED,
        missingFields: ['mapping'],
        diagnostic: 'mapping field is not a plain object.'
      };
    }
    if (typeof data.current_node !== 'string' || !data.current_node) {
      return {
        ok: false,
        code: PHERO_ERROR_CODES.ENDPOINT_CHANGED,
        missingFields: ['current_node'],
        diagnostic: 'mapping response is missing a string current_node.'
      };
    }
    return { ok: true, shape: 'legacy_mapping' };
  }

  // Flat messages[] shape
  if (data.messages !== undefined) {
    if (!Array.isArray(data.messages)) {
      return {
        ok: false,
        code: PHERO_ERROR_CODES.ENDPOINT_CHANGED,
        missingFields: ['messages[]'],
        diagnostic: `Expected messages to be an array, received ${typeof data.messages}.`
      };
    }
    const missingFields = [];
    if (data.messages.length > 0) {
      const sample = data.messages[0];
      if (!sample || typeof sample !== 'object') {
        return {
          ok: false,
          code: PHERO_ERROR_CODES.ENDPOINT_CHANGED,
          missingFields: ['messages[0]'],
          diagnostic: 'messages[0] is not an object.'
        };
      }
      if (!('id' in sample)) missingFields.push('messages[0].id');
      if (!('author' in sample) && !('role' in sample)) missingFields.push('messages[0].author.role');
      if (!('create_time' in sample)) missingFields.push('messages[0].create_time');
      if (!('id' in sample)) {
        return {
          ok: false,
          code: PHERO_ERROR_CODES.ENDPOINT_CHANGED,
          missingFields,
          diagnostic: `messages[0] is missing required id field (missing: ${missingFields.join(', ')}).`
        };
      }
    }
    const warnings = [];
    if (data.page_info && typeof data.page_info === 'object') {
      const cursor = data.page_info.start_cursor;
      if (cursor !== undefined && cursor !== null && typeof cursor !== 'string') {
        warnings.push('page_info.start_cursor_non_string');
      }
    }
    if (missingFields.length > 0) {
      warnings.push(...missingFields.map(f => `missing:${f}`));
    }
    return { ok: true, shape: 'v2_messages', ...(warnings.length > 0 ? { warnings } : {}) };
  }

  const keys = Object.keys(data).slice(0, 8);
  const missingFields = ['messages', 'mapping'];
  if (data.data && Array.isArray(data.data?.messages)) missingFields.push('top_level_messages_wrapped_in_data');
  if (data.paging || data.pagination) missingFields.push('page_info');
  return {
    ok: false,
    code: PHERO_ERROR_CODES.ENDPOINT_CHANGED,
    missingFields,
    diagnostic: `Unrecognized response keys: [${keys.join(', ') || 'empty'}]. Missing: [${missingFields.join(', ')}].`
  };
}

/**
 * Hand-written schema guard for Claude conversation API responses.
 */
export function validateClaudeApiResponse(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return {
      ok: false,
      code: PHERO_ERROR_CODES.ENDPOINT_CHANGED,
      missingFields: ['root_object'],
      diagnostic: 'Expected Claude conversation JSON object.'
    };
  }
  const missingFields = [];
  if (!Array.isArray(data.chat_messages)) missingFields.push('chat_messages');
  if (data.chat_messages?.length > 0) {
    const sample = data.chat_messages[0];
    if (!sample?.uuid) missingFields.push('chat_messages[0].uuid');
    if (!sample?.sender && !sample?.role) missingFields.push('chat_messages[0].sender');
  }
  if (missingFields.length > 0) {
    return {
      ok: false,
      code: PHERO_ERROR_CODES.ENDPOINT_CHANGED,
      missingFields,
      diagnostic: `Claude API schema changed. Missing: [${missingFields.join(', ')}].`
    };
  }
  return { ok: true, shape: 'claude_tree' };
}
