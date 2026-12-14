const DROP_KEY_REGEX = /^(token|accessToken|access_token|refreshToken|refresh_token|authorization|cookie|cookies|headers|set-cookie|secret|password|apiKey|api_key|session|sessionToken|session_token|snlm0e|bearer)$/i;
const ID_KEY_REGEX = /^(id|uuid|parent|current_node|leaf_uuid|asset_pointer|.*_id|.*_uuid|.*Id|.*Uuid)$/i;
const ID_ATTR_REGEX = /^(id|data-turn-id|data-message-id|data-turn-key|data-test-id)$/i;

/**
 * Deterministic 32-bit FNV-1a hash formatted as `id:<8-hex>`.
 */
export function hashIdentifier(value) {
  const str = String(value ?? '');
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `id:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Recursively sanitises any JSON-compatible value:
 * - Drops token, cookie, header, and auth keys entirely
 * - Hashes ID-like string/number values
 * - Replaces every other string with `<str:N>` (character length only)
 * - Preserves keys, types, booleans, numbers, nulls, and array lengths
 */
export function sanitizeJsonSample(value, keyName = '', seen = new WeakSet()) {
  if (value === null || value === undefined) {
    return value === undefined ? null : null;
  }

  if (typeof value === 'string') {
    if (keyName && ID_KEY_REGEX.test(keyName)) {
      return hashIdentifier(value);
    }
    return `<str:${value.length}>`;
  }

  if (typeof value === 'number') {
    if (keyName && ID_KEY_REGEX.test(keyName)) {
      return hashIdentifier(value);
    }
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value !== 'object') {
    return `<${typeof value}>`;
  }

  if (seen.has(value)) {
    return '<circular>';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map(item => sanitizeJsonSample(item, '', seen));
  }

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (DROP_KEY_REGEX.test(k)) {
      continue;
    }
    out[k] = sanitizeJsonSample(v, k, seen);
  }
  return out;
}

function serializeElementStructure(el, depth = 0, maxDepth = 6, maxChildren = 12) {
  if (!el || el.nodeType !== 1) return null;
  const attrs = {};
  if (el.attributes) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name;
      if (DROP_KEY_REGEX.test(name)) continue;
      if (ID_ATTR_REGEX.test(name)) {
        attrs[name] = hashIdentifier(attr.value);
      } else {
        attrs[name] = `<str:${String(attr.value || '').length}>`;
      }
    }
  }

  let directTextLen = 0;
  for (const node of Array.from(el.childNodes || [])) {
    if (node.nodeType === 3) {
      const trimmed = (node.textContent || '').trim();
      if (trimmed) directTextLen += trimmed.length;
    }
  }

  const children = [];
  if (depth < maxDepth && el.children) {
    const slice = Array.from(el.children).slice(0, maxChildren);
    for (const child of slice) {
      const serialized = serializeElementStructure(child, depth + 1, maxDepth, maxChildren);
      if (serialized) children.push(serialized);
    }
  }

  return {
    tag: String(el.tagName || 'div').toLowerCase(),
    attrs,
    ...(directTextLen > 0 ? { text: `<str:${directTextLen}>` } : {}),
    childCount: el.children ? el.children.length : 0,
    children
  };
}

/**
 * Captures a sanitised structural snapshot of DOM turn containers without
 * recording any real message text or raw identifiers.
 */
export function sanitizeDomTurnMarkup(doc, providerId = 'unknown', turnElements = []) {
  if (!doc) {
    return { provider: providerId, turnCount: 0, sampleTurns: [] };
  }
  const turns = Array.isArray(turnElements) ? turnElements : Array.from(turnElements || []);
  const sampled = turns.length <= 5
    ? turns
    : [...turns.slice(0, 3), ...turns.slice(-2)];

  return {
    provider: providerId,
    turnCount: turns.length,
    sampleTurns: sampled.map(el => serializeElementStructure(el)).filter(Boolean)
  };
}

let lastSanitizedApiSample = null;

export function recordSanitizedApiSample(providerId, rawPayload) {
  if (!rawPayload || typeof rawPayload !== 'object') return null;
  lastSanitizedApiSample = {
    provider: providerId,
    recordedAt: new Date().toISOString(),
    payload: sanitizeJsonSample(rawPayload)
  };
  return lastSanitizedApiSample;
}

export function getLastSanitizedApiSample() {
  return lastSanitizedApiSample;
}

export function resetLastSanitizedApiSample() {
  lastSanitizedApiSample = null;
}
