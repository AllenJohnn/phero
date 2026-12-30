import React from 'react';
import { DEFAULT_MARKDOWN_PART_BYTES } from '../../core/context/markdown-renderer.js';
import { DEFAULT_LARGE_CHAT_BYTES, DEFAULT_SETTINGS } from '../../core/storage/settings.js';
import { Badge, Button, Card } from '../components/primitives.jsx';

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
  version = '0.7.4'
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

  const fieldCls = 'w-full px-2 py-1.5 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)] text-xs text-[var(--phero-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)]';
  const headingCls = 'text-[10px] font-semibold uppercase tracking-wider text-[var(--phero-text-muted)]';
  const labelTitleCls = 'block text-[11px] font-medium text-[var(--phero-text-primary)]';
  const labelDescCls = 'block text-[10px] text-[var(--phero-text-secondary)]';

  return (
    <Card className="space-y-3" aria-label="PHERO Settings">
      <div className="flex items-center justify-between border-b border-[var(--phero-border)] pb-2">
        <div>
          <h2 className="text-xs font-semibold text-[var(--phero-text-primary)]">Settings</h2>
          <p className="text-[10px] text-[var(--phero-text-muted)]">v{version} · Shortcut: Alt+Shift+P</p>
        </div>
        <Button variant="primary" size="sm" onClick={onClose}>Done</Button>
      </div>

      <div className="space-y-3 text-xs">
        <section className="space-y-2">
          <h3 className={headingCls}>Appearance</h3>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--phero-text-secondary)]">Theme</span>
            <select
              aria-label="Theme"
              value={settings.theme || 'system'}
              onChange={e => onUpdateSettings({ theme: e.target.value })}
              className={fieldCls}
            >
              <option value="system">System (default)</option>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </label>
        </section>

        <section className="space-y-2 pt-2 border-t border-[var(--phero-border)]">
          <h3 className={headingCls}>Capture</h3>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.strictVerification !== false}
              onChange={e => onUpdateSettings({ strictVerification: e.target.checked })}
              className="mt-0.5 accent-[var(--phero-accent)] focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)]"
            />
            <span>
              <span className={labelTitleCls}>Strict verification</span>
              <span className={labelDescCls}>Require explicit pagination end, unique IDs, and matching counts</span>
            </span>
          </label>

          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settings.deepVerifyAfterCapture)}
              onChange={e => onUpdateSettings({ deepVerifyAfterCapture: e.target.checked })}
              className="mt-0.5 accent-[var(--phero-accent)] focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)]"
            />
            <span>
              <span className={labelTitleCls}>Deep verify after capture</span>
              <span className={labelDescCls}>Optional background legacy cross-check (15s cap, never blocks delivery)</span>
            </span>
          </label>

          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settings.includeToolAndSystem)}
              onChange={e => onUpdateSettings({ includeToolAndSystem: e.target.checked })}
              className="mt-0.5 accent-[var(--phero-accent)] focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)]"
            />
            <span>
              <span className={labelTitleCls}>Include tool and system messages</span>
              <span className={labelDescCls}>Excluded from .md by default (still counted)</span>
            </span>
          </label>

          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settings.includeThinkingAndTools)}
              onChange={e => onUpdateSettings({ includeThinkingAndTools: e.target.checked })}
              className="mt-0.5 accent-[var(--phero-accent)] focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)]"
            />
            <span>
              <span className={labelTitleCls}>Include thinking &amp; tool outputs</span>
              <span className={labelDescCls}>Keep visible tool/code blocks where available</span>
            </span>
          </label>

          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settings.experimentalGeminiRpc)}
              onChange={e => onUpdateSettings({ experimentalGeminiRpc: e.target.checked })}
              className="mt-0.5 accent-[var(--phero-accent)] focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)]"
            />
            <span>
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--phero-text-primary)]">
                <span>Use experimental Gemini data capture</span>
                <Badge tone="warn" className="text-[9px] px-1.5 py-0 uppercase tracking-wide">experimental</Badge>
              </span>
              <span className={labelDescCls}>Uses batchexecute RPC with automatic DOM fallback</span>
            </span>
          </label>
        </section>

        <section className="space-y-2 pt-2 border-t border-[var(--phero-border)]">
          <h3 className={headingCls}>Handoff</h3>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--phero-text-secondary)]">Default delivery mode</span>
            <select
              aria-label="Default delivery mode"
              value={settings.defaultDeliveryMode || 'auto'}
              onChange={e => onUpdateSettings({ defaultDeliveryMode: e.target.value })}
              className={fieldCls}
            >
              <option value="auto">Auto (.md file for long chats)</option>
              <option value="file">Always attach as .md file</option>
              <option value="text">Paste as text when small enough</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--phero-text-secondary)]">Markdown file split size</span>
            <select
              aria-label="Markdown file split size"
              value={String(settings.partSizeBytes || DEFAULT_MARKDOWN_PART_BYTES)}
              onChange={e => onUpdateSettings({ partSizeBytes: Number(e.target.value) })}
              className={fieldCls}
            >
              {PART_SIZE_OPTIONS.map(opt => (
                <option key={opt.value} value={String(opt.value)}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--phero-text-secondary)]">Max characters per part (preview)</span>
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
              className={fieldCls}
            />
            <span className="block text-[10px] text-[var(--phero-text-secondary)]">
              A 2,000,000-char chat splits into{' '}
              <strong className="text-[var(--phero-text-primary)]">
                {Math.max(1, Math.ceil(2000000 / (settings.partSizeBytes || DEFAULT_MARKDOWN_PART_BYTES)))}
              </strong>{' '}
              part(s) at this limit.
            </span>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--phero-text-secondary)]">Large chat warning threshold</span>
            <select
              aria-label="Large chat warning threshold"
              value={String(settings.largeChatThresholdBytes || DEFAULT_LARGE_CHAT_BYTES)}
              onChange={e => onUpdateSettings({ largeChatThresholdBytes: Number(e.target.value) })}
              className={fieldCls}
            >
              {LARGE_CHAT_THRESHOLD_OPTIONS.map(opt => (
                <option key={opt.value} value={String(opt.value)}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </section>

        <section className="space-y-1.5 pt-2 border-t border-[var(--phero-border)]">
          <h3 className={headingCls}>Privacy</h3>
          <p className="text-[10px] text-[var(--phero-text-secondary)] leading-relaxed">
            Telemetry is permanently off. PHERO only contacts the active AI provider tab and never sends data to third-party servers.
          </p>
        </section>

        <section className="space-y-2 pt-2 border-t border-[var(--phero-border)]">
          <h3 className={headingCls}>Diagnostics</h3>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settings.debugLogging)}
              onChange={e => onUpdateSettings({ debugLogging: e.target.checked })}
              className="mt-0.5 accent-[var(--phero-accent)] focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)]"
            />
            <span>
              <span className={labelTitleCls}>Debug logs (no tokens or chat text)</span>
              <span className={labelDescCls}>Off by default; safe diagnostic logs only</span>
            </span>
          </label>

          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settings.verboseDiagnostics)}
              onChange={e => onUpdateSettings({ verboseDiagnostics: e.target.checked })}
              className="mt-0.5 accent-[var(--phero-accent)] focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)]"
            />
            <span>
              <span className={labelTitleCls}>Verbose diagnostics</span>
              <span className={labelDescCls}>Also enabled by ?phero_debug=1 (timings &amp; selectors only)</span>
            </span>
          </label>

          {onCopyFullTestReport && (
            <Button
              variant="secondary"
              size="sm"
              className="w-full"
              onClick={async () => {
                await onCopyFullTestReport();
                setCopiedReport(true);
                setTimeout(() => setCopiedReport(false), 2000);
              }}
            >
              {copiedReport ? 'Copied full test report' : 'Copy full test report'}
            </Button>
          )}

          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
            <Button variant="secondary" size="sm" onClick={handleExportSettings} className="text-[10px]">
              Export settings
            </Button>
            <label className="inline-flex items-center px-2 py-1 rounded-[var(--phero-r-sm)] text-[10px] font-medium text-[var(--phero-text-primary)] cursor-pointer border border-[var(--phero-border)] bg-[var(--phero-surface)] hover:bg-[var(--phero-surface-hover)]">
              Import settings
              <input type="file" accept=".json" onChange={handleImportSettings} className="sr-only" aria-label="Import settings JSON" />
            </label>
            <Button variant="danger" size="sm" onClick={() => onClearAllData?.()} className="text-[10px]">
              Clear all PHERO data now
            </Button>
          </div>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => onUpdateSettings({ onboardingDismissed: false })}
              className="text-[11px] font-medium text-[var(--phero-focus-ring)] hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)] rounded px-0.5"
            >
              Show tips again
            </button>
            <Button variant="secondary" size="sm" onClick={() => onUpdateSettings({ ...DEFAULT_SETTINGS })} className="text-[11px]">
              Reset to defaults
            </Button>
          </div>
        </section>
      </div>
    </Card>
  );
};
