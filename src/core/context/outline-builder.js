export const DEFAULT_OUTLINE_RECENT_MESSAGES = 20;
export const USER_SNIPPET_MAX_CHARS = 160;

function extractPlainText(content = []) {
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (block?.type === 'text' && block.text) {
      parts.push(String(block.text));
    }
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Builds a deterministic local outline (no network calls, no AI summarisation)
 * for older messages:
 * - First 160 chars of each older user message
 * - All code block languages and line counts
 * - All referenced file names
 */
export function buildLocalConversationOutline(olderMessages = []) {
  const userLines = [];
  const codeLines = [];
  const fileLines = [];

  for (let i = 0; i < olderMessages.length; i++) {
    const msg = olderMessages[i];
    const turnNumber = i + 1;

    if (msg?.role === 'user') {
      const text = extractPlainText(msg.content);
      if (text) {
        const snippet = text.slice(0, USER_SNIPPET_MAX_CHARS);
        userLines.push(`- Turn ${turnNumber}: ${snippet}`);
      }
    }

    const blocks = Array.isArray(msg?.content) ? msg.content : [];
    for (const block of blocks) {
      if (block?.type === 'code') {
        const lang = block.language || 'text';
        const codeStr = String(block.code || '');
        const lineCount = codeStr ? codeStr.split(/\r?\n/).length : 0;
        codeLines.push(`- Turn ${turnNumber}: \`${lang}\` (${lineCount} ${lineCount === 1 ? 'line' : 'lines'})`);
      } else if (block?.type === 'file') {
        const name = block.name || 'attached_file';
        fileLines.push(`- Turn ${turnNumber}: ${name}`);
      }
    }
  }

  const sections = [
    `### Outline of Earlier Messages (${olderMessages.length} older turns)`
  ];

  if (userLines.length > 0) {
    sections.push(`#### Earlier User Messages (first ${USER_SNIPPET_MAX_CHARS} chars)\n${userLines.join('\n')}`);
  }
  if (codeLines.length > 0) {
    sections.push(`#### Earlier Code Blocks\n${codeLines.join('\n')}`);
  }
  if (fileLines.length > 0) {
    sections.push(`#### Earlier Files\n${fileLines.join('\n')}`);
  }

  return sections.join('\n\n');
}

/**
 * Replaces older messages with a compact local outline message while keeping
 * the most recent `recentCount` messages verbatim.
 */
export function buildOutlinedConversation(conversation, recentCount = DEFAULT_OUTLINE_RECENT_MESSAGES) {
  const messages = Array.isArray(conversation?.messages) ? conversation.messages : [];
  const safeRecent = Math.max(1, Math.floor(recentCount || DEFAULT_OUTLINE_RECENT_MESSAGES));
  if (messages.length <= safeRecent) {
    return conversation;
  }

  const splitIndex = messages.length - safeRecent;
  const olderMessages = messages.slice(0, splitIndex);
  const recentMessages = messages.slice(splitIndex);
  const outlineText = buildLocalConversationOutline(olderMessages);

  const outlineMessage = {
    id: 'phero-local-outline',
    role: 'system',
    content: [{ type: 'text', text: outlineText }]
  };

  return {
    ...conversation,
    messages: [outlineMessage, ...recentMessages],
    metadata: {
      ...(conversation.metadata || {}),
      outlinedOlderCount: olderMessages.length,
      recentMessagesCount: recentMessages.length,
      outlineMode: true
    }
  };
}
