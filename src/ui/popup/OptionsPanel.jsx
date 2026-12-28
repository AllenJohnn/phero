import React from 'react';
import { DEFAULT_MARKDOWN_PART_BYTES } from '../../core/context/markdown-renderer.js';
import { DEFAULT_LARGE_CHAT_BYTES, DEFAULT_SETTINGS } from '../../core/storage/settings.js';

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

export const OptionsPanel = ({
  settings,
  onUpdateSettings,
  onClearAllData,
  onCopyFullTestReport,
  onClose,
  version = '0.5.2'
}) => {
  const [copiedReport, setCopiedReport] = React.useState(false);
  const handleExportSettings = () => {
    try {
      const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'phero-settings.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 500);
    } catch {}
  };

  const handleImportSettings = async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed && typeof parsed === 'object') {
        onUpdateSettings(parsed);
      }
    } catch {}
  };
  return (
    <div className="p-3 rounded-lg bg-[#141416] border border-[#232326] space-y-3" aria-label="PHERO Settings">
      <div className="flex items-center justify-between border-b border-[#1E1E22] pb-2">
        <div>
          <h2 className="text-xs font-semibold text-[#F4F4F6]">Settings</h2>
          <p className="text-[10px] text-[#9494A3]">v{version} · Shortcut: Alt+Shift+P</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-[11px] font-medium text-[#A1A1AA] hover:text-[#F4F4F6] px-2 py-0.5 rounded hover:bg-[#18181B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] cursor-pointer"
        >
          Done
        </button>
      </div>

      <div className="space-y-3 text-xs">
        <section className="space-y-2">
          <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--phero-text-muted)]">Appearance</h3>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--phero-text-secondary)]">Theme</span>
            <select
              aria-label="Theme"
              value={settings.theme || 'system'}
              onChange={e => onUpdateSettings({ theme: e.target.value })}
              className="w-full px-2 py-1.5 rounded bg-[var(--phero-bg)] border border-[var(--phero-border)] text-xs text-[var(--phero-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)]"
            >
              <option value="system">System (default)</option>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </label>
        </section>

        <section className="space-y-2 pt-2 border-t border-[var(--phero-border)]">
          <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--phero-text-muted)]">Capture</h3>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.strictVerification !== false}
              onChange={e => onUpdateSettings({ strictVerification: e.target.checked })}
              className="mt-0.5 accent-[#3B82F6] focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
            />
            <span>
              <span className="block text-[11px] font-medium text-[#F4F4F6]">Strict verification</span>
              <span className="block text-[10px] text-[#9494A3]">Cross-check completed ChatGPT API captures against the legacy endpoint</span>
            </span>
          </label>

          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settings.includeToolAndSystem)}
              onChange={e => onUpdateSettings({ includeToolAndSystem: e.target.checked })}
              className="mt-0.5 accent-[#3B82F6] focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
            />
            <span>
              <span className="block text-[11px] font-medium text-[#F4F4F6]">Include tool and system messages</span>
              <span className="block text-[10px] text-[#9494A3]">Excluded from .md by default (still counted)</span>
            </span>
          </label>

          <label className="flex items-start gap-2 cursor-pointer">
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
        </section>

        <section className="space-y-2 pt-2 border-t border-[#1E1E22]">
          <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[#9494A3]">Handoff</h3>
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
            <span className="text-[11px] font-medium text-[#A1A1AA]">Max characters per part (preview)</span>
            <input
              type="number"
              min={50000}
              max={10000000}
              step={50000}
              aria-label="Max characters per part"
              value={settings.partSizeBytes || DEFAULT_MARKDOWN_PART_BYTES}
              onChange={e => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 50000 && v <= 10000000) {
                  onUpdateSettings({ partSizeBytes: v });
                }
              }}
              className="w-full px-2 py-1.5 rounded bg-[#09090B] border border-[#232326] text-xs text-[#F4F4F6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
            />
            <span className="block text-[10px] text-[#9494A3]">
              A 2,000,000-char chat splits into{' '}
              <strong className="text-[#F4F4F6]">
                {Math.max(1, Math.ceil(2000000 / (settings.partSizeBytes || DEFAULT_MARKDOWN_PART_BYTES)))}
              </strong>{' '}
              part(s) at this limit.
            </span>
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
        </section>

        <section className="space-y-1.5 pt-2 border-t border-[#1E1E22]">
          <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[#9494A3]">Privacy</h3>
          <p className="text-[10px] text-[#9494A3] leading-relaxed">
            Telemetry is permanently off. PHERO only contacts the active AI provider tab and never sends data to third-party servers.
          </p>
        </section>

        <section className="space-y-2 pt-2 border-t border-[#1E1E22]">
          <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[#9494A3]">Diagnostics</h3>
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
              checked={Boolean(settings.verboseDiagnostics)}
              onChange={e => onUpdateSettings({ verboseDiagnostics: e.target.checked })}
              className="mt-0.5 accent-[#3B82F6] focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
            />
            <span>
              <span className="block text-[11px] font-medium text-[#F4F4F6]">Verbose diagnostics</span>
              <span className="block text-[10px] text-[#9494A3]">Also enabled by ?phero_debug=1 (timings &amp; selectors only)</span>
            </span>
          </label>

          {onCopyFullTestReport && (
            <button
              type="button"
              onClick={async () => {
                await onCopyFullTestReport();
                setCopiedReport(true);
                setTimeout(() => setCopiedReport(false), 2000);
              }}
              className="w-full py-1.5 rounded bg-[#3B82F6]/15 hover:bg-[#3B82F6]/25 border border-[#3B82F6]/40 text-[11px] font-medium text-[#93C5FD] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
            >
              {copiedReport ? 'Copied full test report' : 'Copy full test report'}
            </button>
          )}

          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
            <button
              type="button"
              onClick={handleExportSettings}
              className="text-[10px] font-medium text-[#A1A1AA] hover:text-[#F4F4F6] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded px-1.5 py-0.5 border border-[#232326] bg-[#09090B]"
            >
              Export settings
            </button>
            <label className="text-[10px] font-medium text-[#A1A1AA] hover:text-[#F4F4F6] cursor-pointer rounded px-1.5 py-0.5 border border-[#232326] bg-[#09090B]">
              Import settings
              <input type="file" accept=".json" onChange={handleImportSettings} className="sr-only" aria-label="Import settings JSON" />
            </label>
            <button
              type="button"
              onClick={() => onClearAllData?.()}
              className="text-[10px] font-medium text-rose-300 hover:text-rose-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded px-1.5 py-0.5 border border-rose-500/30 bg-rose-500/10"
            >
              Clear all PHERO data now
            </button>
          </div>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => onUpdateSettings({ onboardingDismissed: false })}
              className="text-[11px] font-medium text-[#3B82F6] hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded px-0.5"
            >
              Show tips again
            </button>
            <button
              type="button"
              onClick={() => onUpdateSettings({ ...DEFAULT_SETTINGS })}
              className="text-[11px] font-medium text-[#A1A1AA] hover:text-[#F4F4F6] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded px-1 py-0.5 border border-[#232326] bg-[#09090B]"
            >
              Reset to defaults
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
