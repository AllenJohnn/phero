import { PHERO_ERROR_CODES } from '../../shared/errors.js';

/**
 * Hand-written zero-dependency schema guard for ChatGPT API responses.
 * Returns { ok: true, shape } or { ok: false, code: 'ENDPOINT_CHANGED', diagnostic }.
 */
export function validateChatGPTApiResponse(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return {
      ok: false,
      code: PHERO_ERROR_CODES.ENDPOINT_CHANGED,
      diagnostic: `Expected JSON object, received ${data === null ? 'null' : Array.isArray(data) ? 'array' : typeof data}.`
    };
  }

  // Legacy mapping shape
  if (data.mapping !== undefined) {
    if (!data.mapping || typeof data.mapping !== 'object' || Array.isArray(data.mapping)) {
      return {
        ok: false,
        code: PHERO_ERROR_CODES.ENDPOINT_CHANGED,
        diagnostic: 'mapping field is not a plain object.'
      };
    }
    if (typeof data.current_node !== 'string' || !data.current_node) {
      return {
        ok: false,
        code: PHERO_ERROR_CODES.ENDPOINT_CHANGED,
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
        diagnostic: `Expected messages to be an array, received ${typeof data.messages}.`
      };
    }
    if (data.messages.length > 0) {
      const sample = data.messages[0];
      if (!sample || typeof sample !== 'object' || !('id' in sample)) {
        return {
          ok: false,
          code: PHERO_ERROR_CODES.ENDPOINT_CHANGED,
          diagnostic: 'messages[0] is missing required id field.'
        };
      }
    }
    return { ok: true, shape: 'v2_messages' };
  }

  const keys = Object.keys(data).slice(0, 8).join(', ');
  return {
    ok: false,
    code: PHERO_ERROR_CODES.ENDPOINT_CHANGED,
    diagnostic: `Unrecognized response keys: [${keys || 'empty'}].`
  };
}
