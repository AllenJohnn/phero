import React, { useState } from 'react';
import { DEFAULT_LARGE_CHAT_BYTES, DEFAULT_SETTINGS } from '../../core/storage/settings.js';
import { Button, Card, Disclosure } from '../components/primitives.jsx';
import { CopyIcon } from '../icons/index.jsx';

const LARGE_CHAT_THRESHOLD_OPTIONS = [
  { label: '4 MB', value: 4 * 1024 * 1024 },
  { label: '8 MB (default)', value: DEFAULT_LARGE_CHAT_BYTES },
  { label: '16 MB', value: 16 * 1024 * 1024 }
];

export const OptionsPanel = ({
  settings,
  onUpdateSettings,
  onCheckSelectorHealth,
  selectorHealth = null,
  checkingHealth = false,
  onCopyFullTestReport,
  onOpenImport,
  onClose,
  version = '0.9.0'
}) => {
  const [copiedReport, setCopiedReport] = useState(false);
  const [healthOpen, setHealthOpen] = useState(false);

  const fieldCls = 'w-full px-2 py-1.5 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)] text-xs text-[var(--phero-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)]';
  const headingCls = 'text-[10px] font-semibold uppercase tracking-wider text-[var(--phero-text-muted)]';

  return (
    <Card className="space-y-3" aria-label="PHERO Settings">
      <div className="flex items-center justify-between border-b border-[var(--phero-border)] pb-2">
        <div>
          <h2 className="text-xs font-semibold text-[var(--phero-text-primary)]">Settings</h2>
          <p className="text-[10px] text-[var(--phero-text-muted)]">v{version} · Alt+Shift+P</p>
        </div>
        <Button variant="primary" size="sm" onClick={onClose}>Done</Button>
      </div>

      <div className="space-y-3 text-xs">
        <section className="space-y-2">
          <h3 className={headingCls}>Preferences</h3>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--phero-text-secondary)]">Theme</span>
            <select
              aria-label="Theme"
              value={settings.theme || 'system'}
              onChange={e => onUpdateSettings({ theme: e.target.value })}
              className={fieldCls}
            >
              <option value="system">System</option>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--phero-text-secondary)]">Default destination</span>
            <select
              aria-label="Default destination"
              value={settings.defaultDestination || 'claude'}
              onChange={e => onUpdateSettings({ defaultDestination: e.target.value })}
              className={fieldCls}
            >
              <option value="claude">Claude</option>
              <option value="chatgpt">ChatGPT</option>
              <option value="gemini">Gemini</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--phero-text-secondary)]">Default delivery mode</span>
            <select
              aria-label="Default delivery mode"
              value={settings.defaultDeliveryMode || 'auto'}
              onChange={e => onUpdateSettings({ defaultDeliveryMode: e.target.value })}
              className={fieldCls}
            >
              <option value="auto">Auto (attach .md for long chats)</option>
              <option value="file">Always attach .md file</option>
              <option value="text">Paste as text when small</option>
            </select>
          </label>
        </section>

        <section className="space-y-2 pt-2 border-t border-[var(--phero-border)]">
          <h3 className={headingCls}>Verification</h3>
          <label className="flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.strictVerification !== false}
              onChange={e => onUpdateSettings({ strictVerification: e.target.checked })}
              className="mt-0.5 accent-[var(--phero-accent)] focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)]"
            />
            <span>
              <span className="block text-[11px] font-medium text-[var(--phero-text-primary)]">Strict verification</span>
              <span className="block text-[10px] text-[var(--phero-text-secondary)]">Require pagination end, unique IDs, and matching counts</span>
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
              <span className="block text-[11px] font-medium text-[var(--phero-text-primary)]">Deep verify after capture</span>
              <span className="block text-[10px] text-[var(--phero-text-secondary)]">Run background legacy ID check (15s cap)</span>
            </span>
          </label>
        </section>

        <section className="space-y-2 pt-2 border-t border-[var(--phero-border)]">
          <h3 className={headingCls}>Large chats</h3>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--phero-text-secondary)]">Warning threshold</span>
            <select
              aria-label="Large chat warning threshold"
              value={String(settings.largeChatThresholdBytes || DEFAULT_LARGE_CHAT_BYTES)}
              onChange={e => onUpdateSettings({ largeChatThresholdBytes: Number(e.target.value) })}
              className={fieldCls}
            >
              {LARGE_CHAT_THRESHOLD_OPTIONS.map(opt => (
                <option key={opt.value} value={String(opt.value)}>{opt.label}</option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--phero-text-secondary)]">Trim to most recent N messages</span>
            <input
              type="number"
              min={5}
              max={200}
              aria-label="Trim to most recent N messages"
              value={settings.largeChatRecentCount || 20}
              onChange={e => {
                const n = Math.max(5, Math.min(200, Math.floor(Number(e.target.value) || 20)));
                onUpdateSettings({ largeChatRecentCount: n });
              }}
              className={fieldCls}
            />
          </label>
        </section>

        <section className="space-y-2 pt-2 border-t border-[var(--phero-border)]">
          <h3 className={headingCls}>Diagnostics</h3>
          {onCheckSelectorHealth && (
            <Disclosure
              label="Selector health"
              open={healthOpen}
              onToggle={() => {
                const next = !healthOpen;
                setHealthOpen(next);
                if (next && !selectorHealth && !checkingHealth) onCheckSelectorHealth();
              }}
            >
              <div className="p-2 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)] text-[10px] text-[var(--phero-text-primary)] space-y-1">
                {checkingHealth ? (
                  <div className="text-[var(--phero-text-secondary)]">Checking selectors…</div>
                ) : selectorHealth?.lines ? (
                  <pre className="whitespace-pre-wrap leading-relaxed">{selectorHealth.lines.join('\n')}</pre>
                ) : (
                  <div className="text-[var(--phero-text-secondary)]">No results yet.</div>
                )}
                <button
                  type="button"
                  onClick={onCheckSelectorHealth}
                  disabled={checkingHealth}
                  className="text-[10px] font-medium text-[var(--phero-focus-ring)] hover:underline cursor-pointer disabled:opacity-50"
                >
                  Re-check
                </button>
              </div>
            </Disclosure>
          )}

          {onOpenImport && (
            <Button
              variant="secondary"
              size="sm"
              className="w-full"
              onClick={onOpenImport}
            >
              <span>Import .md / .zip</span>
            </Button>
          )}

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
              <CopyIcon size={11} />
              <span>{copiedReport ? 'Copied report' : 'Copy full test report'}</span>
            </Button>
          )}

          <div className="flex justify-end pt-1">
            <Button variant="ghost" size="sm" onClick={() => onUpdateSettings({ ...DEFAULT_SETTINGS })} className="text-[10px]">
              Reset to defaults
            </Button>
          </div>
        </section>
      </div>
    </Card>
  );
};
