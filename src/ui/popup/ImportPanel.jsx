import React, { useState, useRef } from 'react';
import { parseImportFile } from '../../core/context/import-parser.js';
import { launchPreparedHandoffViaBg } from '../../content/handoff-bg-client.js';
import { getProviderName } from '../../shared/provider-meta.js';
import { AlertIcon, ClaudeLogo, ChatGPTLogo, GeminiLogo, SpinnerIcon, TransitArrow } from '../icons/index.jsx';
import { Button, Card, Toast } from '../components/primitives.jsx';

const ALL_DESTINATIONS = ['claude', 'chatgpt', 'gemini'];

function buildExtractionFromImport(parsed) {
  const sourceProvider = parsed.sourceProvider || 'chatgpt';
  const messages = parsed.turns.map((t, idx) => ({
    id: `import-${idx + 1}`,
    role: t.role,
    content: [{ type: 'text', text: t.text }]
  }));
  return {
    conversation: {
      id: `import-${Date.now()}`,
      title: parsed.title || 'Imported Conversation',
      sourceProvider,
      messages,
      ...(parsed.dateRange ? { dateRange: parsed.dateRange } : {})
    },
    completeness: 'COMPLETE',
    isComplete: true,
    method: 'IMPORT',
    stats: { messages: messages.length, codeBlocks: 0, images: 0, files: 0, branches: 0 }
  };
}

export const ImportPanel = ({ onClose, defaultDestination = 'claude', deliveryMode = 'file' }) => {
  const [parsed, setParsed] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef(null);

  const handleFile = async file => {
    if (!file) return;
    setError('');
    setParsed(null);
    setBusy(true);
    try {
      const result = await parseImportFile(file);
      setParsed(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse file.');
    } finally {
      setBusy(false);
    }
  };

  const handleContinue = async dest => {
    if (!parsed) return;
    setBusy(true);
    setError('');
    try {
      const extraction = buildExtractionFromImport(parsed);
      const res = await launchPreparedHandoffViaBg({
        extraction,
        sourceProvider: parsed.sourceProvider || 'chatgpt',
        destinationProvider: dest,
        deliveryMode
      });
      if (!res?.success) {
        throw new Error(res?.error || 'Failed to launch destination.');
      }
      setTimeout(() => window.close?.(), 400);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start handoff.');
    } finally {
      setBusy(false);
    }
  };

  const dests = ALL_DESTINATIONS
    .filter(id => id !== parsed?.sourceProvider)
    .sort((a, b) => (a === defaultDestination ? -1 : b === defaultDestination ? 1 : 0));

  const dateText = parsed?.dateRange
    ? (parsed.dateRange.start === parsed.dateRange.end
      ? parsed.dateRange.start
      : `${parsed.dateRange.start} → ${parsed.dateRange.end}`)
    : null;
  const metaParts = parsed ? [
    `${parsed.turns.length} ${parsed.turns.length === 1 ? 'message' : 'messages'}`,
    ...(dateText ? [dateText] : []),
    ...(parsed.sourceProvider ? [`from ${getProviderName(parsed.sourceProvider) || parsed.sourceProvider}`] : [])
  ] : [];

  return (
    <Card className="space-y-3" aria-label="Import conversation">
      <div className="flex items-center justify-between border-b border-[var(--phero-border)] pb-2">
        <div>
          <h2 className="text-xs font-semibold text-[var(--phero-text-primary)]">Import</h2>
          <p className="text-[10px] text-[var(--phero-text-muted)]">.md or .zip export</p>
        </div>
        <Button variant="secondary" size="sm" onClick={onClose}>Back</Button>
      </div>

      <div
        onDragOver={e => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={e => {
          e.preventDefault();
          setDragging(false);
          handleFile(e.dataTransfer?.files?.[0]);
        }}
        className={`p-3 rounded-[var(--phero-r-md)] border border-dashed text-center space-y-2 phero-transition ${
          dragging
            ? 'border-[var(--phero-focus-ring)] bg-[var(--phero-accent-soft)]'
            : 'border-[var(--phero-border-hover)] bg-[var(--phero-bg)]'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".md,.zip"
          className="sr-only"
          aria-label="Choose .md or .zip file"
          onChange={e => handleFile(e.target.files?.[0])}
        />
        <p className="text-[11px] text-[var(--phero-text-secondary)]">
          Drop a PHERO <span className="font-medium text-[var(--phero-text-primary)]">.md</span> or <span className="font-medium text-[var(--phero-text-primary)]">.zip</span> file here
        </p>
        <Button variant="secondary" size="sm" onClick={() => inputRef.current?.click()} disabled={busy}>
          {busy && !parsed ? <SpinnerIcon size={11} /> : null}
          <span>Choose file</span>
        </Button>
      </div>

      {error && (
        <Toast tone="danger" role="alert" className="flex items-start gap-1.5 text-[11px]">
          <AlertIcon size={12} className="shrink-0 mt-0.5" />
          <span>{error}</span>
        </Toast>
      )}

      {parsed && (
        <div className="space-y-2">
          <div className="px-2.5 py-2 rounded-[var(--phero-r-sm)] bg-[var(--phero-bg)] border border-[var(--phero-border)] space-y-0.5">
            <div className="text-xs font-semibold text-[var(--phero-text-primary)] truncate">{parsed.title}</div>
            <div className="text-[10px] text-[var(--phero-text-secondary)]">{metaParts.join(' · ')}</div>
          </div>
          <div className="space-y-1.5">
            {dests.map((id, idx) => (
              <Button
                key={id}
                variant={idx === 0 ? 'primary' : 'secondary'}
                size="sm"
                className="w-full justify-between"
                disabled={busy}
                onClick={() => handleContinue(id)}
              >
                <span className="flex items-center gap-2">
                  {id === 'claude' && <ClaudeLogo size={14} />}
                  {id === 'chatgpt' && <ChatGPTLogo size={14} style={{ color: '#10A37F' }} />}
                  {id === 'gemini' && <GeminiLogo size={14} />}
                  <span>Continue in {getProviderName(id) || id}</span>
                </span>
                <TransitArrow size={12} />
              </Button>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
};
