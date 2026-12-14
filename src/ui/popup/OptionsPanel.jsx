import React from 'react';
import { DEFAULT_MARKDOWN_PART_BYTES } from '../../core/context/markdown-renderer.js';
import { DEFAULT_LARGE_CHAT_BYTES } from '../../core/storage/settings.js';

const PART_SIZE_OPTIONS = [
  { label: '512 KB parts', value: 512 * 1024 },
  { label: '1.5 MB parts (default)', value: DEFAULT_MARKDOWN_PART_BYTES },
  { label: '3 MB parts', value: 3 * 1024 * 1024 }
];

const LARGE_CHAT_THRESHOLD_OPTIONS = [
  { label: '4 MB warning threshold', value: 4 * 1024 * 1024 },
  { label: '8 MB warning threshold (default)', value: DEFAULT_LARGE_CHAT_BYTES },
  { label: '16 MB warning threshold', value: 16 * 1024 * 1024 }
];

export const OptionsPanel = ({ settings, onUpdateSettings, onClose }) => {
  return (
    <div className="p-3 rounded-lg bg-[#141416] border border-[#232326] space-y-3" aria-label="PHERO Settings">
      <div className="flex items-center justify-between border-b border-[#1E1E22] pb-2">
        <h2 className="text-xs font-semibold text-[#F4F4F6]">Settings</h2>
        <button
          type="button"
          onClick={onClose}
          className="text-[11px] font-medium text-[#A1A1AA] hover:text-[#F4F4F6] px-2 py-0.5 rounded hover:bg-[#18181B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] cursor-pointer"
        >
          Done
        </button>
      </div>

      <div className="space-y-2.5 text-xs">
        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-[#A1A1AA]">Default delivery mode</span>
          <select
            aria-label="Default delivery mode"
            value={settings.defaultDeliveryMode || 'auto'}
            onChange={e => onUpdateSettings({ defaultDeliveryMode: e.target.value })}
            className="w-full px-2 py-1.5 rounded bg-[#09090B] border border-[#232326] text-xs text-[#F4F4F6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
          >
            <option value="auto">Auto (.md file for long chats)</option>
            <option value="file">Always attach as .md file</option>
            <option value="text">Paste as text when small enough</option>
          </select>
        </label>

        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-[#A1A1AA]">Markdown file split size</span>
          <select
            aria-label="Markdown file split size"
            value={String(settings.partSizeBytes || DEFAULT_MARKDOWN_PART_BYTES)}
            onChange={e => onUpdateSettings({ partSizeBytes: Number(e.target.value) })}
            className="w-full px-2 py-1.5 rounded bg-[#09090B] border border-[#232326] text-xs text-[#F4F4F6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
          >
            {PART_SIZE_OPTIONS.map(opt => (
              <option key={opt.value} value={String(opt.value)}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-[#A1A1AA]">Large chat warning threshold</span>
          <select
            aria-label="Large chat warning threshold"
            value={String(settings.largeChatThresholdBytes || DEFAULT_LARGE_CHAT_BYTES)}
            onChange={e => onUpdateSettings({ largeChatThresholdBytes: Number(e.target.value) })}
            className="w-full px-2 py-1.5 rounded bg-[#09090B] border border-[#232326] text-xs text-[#F4F4F6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
          >
            {LARGE_CHAT_THRESHOLD_OPTIONS.map(opt => (
              <option key={opt.value} value={String(opt.value)}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-start gap-2 cursor-pointer pt-0.5">
          <input
            type="checkbox"
            checked={Boolean(settings.includeThinkingAndTools)}
            onChange={e => onUpdateSettings({ includeThinkingAndTools: e.target.checked })}
            className="mt-0.5 accent-[#3B82F6] focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
          />
          <span>
            <span className="block text-[11px] font-medium text-[#F4F4F6]">Include thinking &amp; tool outputs</span>
            <span className="block text-[10px] text-[#9494A3]">Keep visible tool/code blocks where available</span>
          </span>
        </label>

        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(settings.debugLogging)}
            onChange={e => onUpdateSettings({ debugLogging: e.target.checked })}
            className="mt-0.5 accent-[#3B82F6] focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
          />
          <span>
            <span className="block text-[11px] font-medium text-[#F4F4F6]">Debug logs (no tokens or chat text)</span>
            <span className="block text-[10px] text-[#9494A3]">Off by default; safe diagnostic logs only</span>
          </span>
        </label>

        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(settings.experimentalGeminiRpc)}
            onChange={e => onUpdateSettings({ experimentalGeminiRpc: e.target.checked })}
            className="mt-0.5 accent-[#3B82F6] focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
          />
          <span>
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-[#F4F4F6]">
              <span>Use experimental Gemini data capture</span>
              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[9px] font-semibold uppercase tracking-wide">
                experimental
              </span>
            </span>
            <span className="block text-[10px] text-[#9494A3]">Uses batchexecute RPC with automatic DOM fallback</span>
          </span>
        </label>
      </div>
    </div>
  );
};
