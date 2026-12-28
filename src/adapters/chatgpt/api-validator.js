import { COMPLETENESS } from '../../core/capture/result-contract.js';

export function validateChatGPTChain({
  rawChain = [],
  hasPreviousPage = undefined,
  currentNode = null,
  hitPageCap = false
} = {}) {
  const warnings = [];

  if (hitPageCap) {
    warnings.push('Reached maximum pagination cap before loading all messages.');
  }

  if (!Array.isArray(rawChain) || rawChain.length === 0) {
    warnings.push('No messages returned by API.');
    return { completeness: COMPLETENESS.PARTIAL, warnings };
  }

  const first = rawChain[0];
  if (hasPreviousPage === true) {
    warnings.push('API still reports an earlier page (has_previous_page=true).');
  } else if (hasPreviousPage == null && first.parent != null) {
    warnings.push('First message still references an unloaded parent.');
  }

  const last = rawChain[rawChain.length - 1];
  if (currentNode && last.id !== currentNode) {
    warnings.push(`Last message (${last.id}) does not match current_node (${currentNode}).`);
  }

  for (let i = 1; i < rawChain.length; i++) {
    const prev = rawChain[i - 1];
    const curr = rawChain[i];
    if (curr.parent !== undefined && curr.parent !== null && curr.parent !== prev.id) {
      warnings.push(`Broken parent chain at message ${curr.id} (expected parent ${prev.id}, got ${curr.parent}).`);
      break;
    }
  }

  return {
    completeness: warnings.length > 0 ? COMPLETENESS.PARTIAL : COMPLETENESS.COMPLETE,
    warnings
  };
}
