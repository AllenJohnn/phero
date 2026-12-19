/**
 * Single source of truth for per-destination attachment & inline text limits.
 * Update these constants when providers change their upload or composer limits.
 */
export const DESTINATION_LIMITS = {
  chatgpt: {
    maxFileBytes: 25 * 1024 * 1024, // 25 MB per file
    maxParts: 10,
    recommendedPartBytes: Math.floor(1.5 * 1024 * 1024), // 1.5 MB
    maxInlineChars: 60000,
    label: 'ChatGPT'
  },
  claude: {
    maxFileBytes: 10 * 1024 * 1024, // 10 MB per file (conservative safe cap)
    maxParts: 5,
    recommendedPartBytes: Math.floor(1.5 * 1024 * 1024), // 1.5 MB
    maxInlineChars: 60000,
    label: 'Claude'
  },
  gemini: {
    maxFileBytes: 10 * 1024 * 1024, // 10 MB per file (conservative safe cap)
    maxParts: 10,
    recommendedPartBytes: Math.floor(1.5 * 1024 * 1024), // 1.5 MB
    maxInlineChars: 60000,
    label: 'Gemini'
  }
};

export function getDestinationLimits(destinationId) {
  return DESTINATION_LIMITS[destinationId] || DESTINATION_LIMITS.claude;
}

/**
 * Plans delivery mode and split size against the target provider's documented limits.
 */
export function planDestinationDelivery({
  destinationId,
  totalBytes = 0,
  charLength = 0,
  requestedMode = 'auto',
  partSizeBytes = null
}) {
  const limits = getDestinationLimits(destinationId);
  const safePartBytes = Math.min(partSizeBytes || limits.recommendedPartBytes, limits.maxFileBytes);
  const estimatedParts = Math.max(1, Math.ceil(totalBytes / safePartBytes));
  const canInline = charLength < limits.maxInlineChars;

  let deliveryMode = 'file';
  if (requestedMode === 'text' && canInline) {
    deliveryMode = 'text';
  }

  return {
    deliveryMode,
    partSizeBytes: safePartBytes,
    estimatedParts,
    exceedsMaxParts: estimatedParts > limits.maxParts,
    exceedsSingleFileLimit: totalBytes > limits.maxFileBytes,
    canInline,
    limits
  };
}
