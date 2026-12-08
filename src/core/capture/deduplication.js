export function computeContentFingerprint(msg) {
  const parts = [msg.role];
  for (const block of msg.content) {
    if (block.type === 'text') {
      parts.push(`t:${block.text.trim()}`);
    } else if (block.type === 'code') {
      parts.push(`c:${block.language || ''}:${block.code.trim()}`);
    } else if (block.type === 'image') {
      parts.push(`i:${block.url || ''}:${block.alt || ''}`);
    } else if (block.type === 'file') {
      parts.push(`f:${block.name || ''}`);
    }
  }
  return parts.join('|||');
}
export function isStableMessageId(id) {
  if (!id) return false;
  if (id.startsWith('temp-') || id.startsWith('turn-fallback-') || id.startsWith('turn-dom-')) return false;
  if (id === 'conversation-turn' || id === 'chat-message') return false;
  return true;
}

function messagesMatch(a, b) {
  if (isStableMessageId(a.id) && isStableMessageId(b.id)) {
    return a.id === b.id;
  }
  return computeContentFingerprint(a) === computeContentFingerprint(b);
}

function isContiguousSubsequence(needle, haystack) {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let start = 0; start <= haystack.length - needle.length; start++) {
    let allMatch = true;
    for (let j = 0; j < needle.length; j++) {
      if (!messagesMatch(needle[j], haystack[start + j])) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) return true;
  }
  return false;
}

export function deduplicateMessagesWithAudit(firstBatch, secondBatch) {
  const first = Array.isArray(firstBatch) ? firstBatch : [];
  const second = Array.isArray(secondBatch) ? secondBatch : [];

  const allStable = [...first, ...second].every(m => isStableMessageId(m.id));
  if (allStable) {
    const seenIds = new Set();
    const merged = [];
    let skippedDuplicateIdCount = 0;
    for (const msg of [...first, ...second]) {
      if (seenIds.has(msg.id)) {
        skippedDuplicateIdCount++;
        continue;
      }
      seenIds.add(msg.id);
      merged.push(msg);
    }
    return {
      messages: merged,
      audit: {
        totalFirstBatch: first.length,
        totalSecondBatch: second.length,
        retainedCount: merged.length,
        skippedDuplicateIdCount,
        skippedDuplicateFingerprintCount: 0,
        stableIdCount: merged.length,
        fallbackIdCount: 0
      }
    };
  }

  // Fallback ID path: merge by contiguous sequence overlap, never global text deduplication
  let merged;
  let skippedOverlap = 0;

  if (first.length === 0) {
    merged = [...second];
  } else if (second.length === 0) {
    merged = [...first];
  } else if (isContiguousSubsequence(first, second)) {
    merged = [...second];
    skippedOverlap = first.length;
  } else if (isContiguousSubsequence(second, first)) {
    merged = [...first];
    skippedOverlap = second.length;
  } else {
    let overlap = 0;
    const maxK = Math.min(first.length, second.length);
    for (let k = maxK; k >= 1; k--) {
      let matches = true;
      for (let j = 0; j < k; j++) {
        if (!messagesMatch(first[first.length - k + j], second[j])) {
          matches = false;
          break;
        }
      }
      if (matches) {
        overlap = k;
        break;
      }
    }
    skippedOverlap = overlap;
    merged = [...first, ...second.slice(overlap)];
  }

  const stableIdCount = merged.filter(m => isStableMessageId(m.id)).length;
  return {
    messages: merged,
    audit: {
      totalFirstBatch: first.length,
      totalSecondBatch: second.length,
      retainedCount: merged.length,
      skippedDuplicateIdCount: 0,
      skippedDuplicateFingerprintCount: skippedOverlap,
      stableIdCount,
      fallbackIdCount: merged.length - stableIdCount
    }
  };
}

export function deduplicateMessages(firstBatch, secondBatch) {
  return deduplicateMessagesWithAudit(firstBatch, secondBatch).messages;
}

export function reindexMessages(messages) {
  return messages.map((msg, index) => ({
    ...msg,
    id: msg.id || `msg-${index + 1}`
  }));
}