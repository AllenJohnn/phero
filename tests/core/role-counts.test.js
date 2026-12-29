import { describe, it, expect } from 'vitest';
import {
  isToolCallAssistantMessage,
  isVisibleUserOrAssistantMessage,
  computeRoleCounts
} from '../../src/core/capture/role-counts.js';

describe('role-counts (mutation-hardened)', () => {
  it('classifies tool-call assistant messages accurately across edge cases', () => {
    expect(isToolCallAssistantMessage(null)).toBe(false);
    expect(isToolCallAssistantMessage(undefined)).toBe(false);
    expect(isToolCallAssistantMessage({ role: 'user', recipient: 'python' })).toBe(false);
    expect(isToolCallAssistantMessage({ role: 'assistant', recipient: 'all' })).toBe(false);
    expect(isToolCallAssistantMessage({ role: 'assistant', recipient: '   ' })).toBe(false);
    expect(isToolCallAssistantMessage({ role: 'assistant', recipient: '' })).toBe(false);
    expect(isToolCallAssistantMessage({ role: 'assistant', recipient: 'browser' })).toBe(true);
    expect(isToolCallAssistantMessage({ author: { role: 'assistant' }, recipient: 'python' })).toBe(true);
    expect(isToolCallAssistantMessage({ role: 'assistant' })).toBe(false);
  });

  it('classifies visible user/assistant messages accurately across edge cases', () => {
    expect(isVisibleUserOrAssistantMessage(null)).toBe(false);
    expect(isVisibleUserOrAssistantMessage(undefined)).toBe(false);
    expect(isVisibleUserOrAssistantMessage({ role: 'user', metadata: { is_visually_hidden_from_conversation: true } })).toBe(false);
    expect(isVisibleUserOrAssistantMessage({ role: 'assistant', recipient: 'python' })).toBe(false);
    expect(isVisibleUserOrAssistantMessage({ role: 'system' })).toBe(false);
    expect(isVisibleUserOrAssistantMessage({ role: 'tool' })).toBe(false);
    expect(isVisibleUserOrAssistantMessage({ role: 'user' })).toBe(true);
    expect(isVisibleUserOrAssistantMessage({ role: 'assistant' })).toBe(true);
    expect(isVisibleUserOrAssistantMessage({ author: { role: 'assistant' }, metadata: { is_visually_hidden_from_conversation: false } })).toBe(true);
  });

  it('counts rawMessages and skips null entries without double-counting hidden/tool messages', () => {
    const counts = computeRoleCounts([
      null,
      { role: 'user' },
      { author: { role: 'assistant' } },
      { role: 'assistant', recipient: 'python' },
      { role: 'tool' },
      { role: 'system' },
      { role: 'custom' },
      { role: 'user', metadata: { is_visually_hidden_from_conversation: true } }
    ]);
    expect(counts).toEqual({
      user: 1,
      assistant: 1,
      system: 1,
      toolCalls: 1,
      tool: 1,
      hidden: 1,
      other: 1,
      shownTurns: 2,
      visibleTurns: 2,
      totalRaw: 7
    });
  });

  it('counts normalizedMessages fallback when rawMessages is empty or null', () => {
    const counts = computeRoleCounts([], [
      null,
      { role: 'user' },
      { role: 'assistant' },
      { role: 'system' },
      { role: 'tool' },
      { role: 'tool' },
      { role: 'unknown' }
    ]);
    expect(counts).toEqual({
      user: 1,
      assistant: 1,
      system: 1,
      toolCalls: 0,
      tool: 2,
      hidden: 0,
      other: 1,
      shownTurns: 2,
      visibleTurns: 2,
      totalRaw: 6
    });

    expect(computeRoleCounts(null, null)).toEqual({
      user: 0,
      assistant: 0,
      system: 0,
      toolCalls: 0,
      tool: 0,
      hidden: 0,
      other: 0,
      shownTurns: 0,
      visibleTurns: 0,
      totalRaw: 0
    });
  });
});
