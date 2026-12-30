import React, { useState, useMemo } from 'react';
import {
  parseImportedMarkdown,
  parseImportedJson,
  parseImportedZipBuffer
} from '../../core/context/conversation-io.js';
import { formatShortDate } from '../../shared/date-utils.js';
import { Button, Card, Toast } from '../components/primitives.jsx';

export const ImportPanel = ({ onSelectConversation, onClose, includeToolAndSystem = false }) => {
  const [items, setItems] = useState([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const handleFileChange = async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setLoading(true);
    try {
      const name = file.name.toLowerCase();
      if (name.endsWith('.zip')) {
        const buf = await file.arrayBuffer();
        const parsed = await parseImportedZipBuffer(buf, { includeToolAndSystem });
        setItems(parsed);
        if (parsed.length === 0) setError('No conversations found in that ZIP archive.');
      } else if (name.endsWith('.json')) {
        const text = await file.text();
        const parsed = parseImportedJson(text, { includeToolAndSystem });
        setItems(parsed);
        if (parsed.length === 0) setError('No supported conversations found in that JSON file.');
      } else if (name.endsWith('.md') || name.endsWith('.markdown')) {
        const text = await file.text();
        const conv = parseImportedMarkdown(text, file.name.replace(/\.(md|markdown)$/i, ''));
        if (conv.messages.length === 0) {
          setError('No PHERO message headings found in that Markdown file.');
          setItems([]);
        } else {
          setItems([{
            id: conv.id,
            title: conv.title,
            date: formatShortDate(conv.createdAt) || '',
            messageCount: conv.messages.length,
            sourceProvider: conv.sourceProvider,
            conversation: conv
          }]);
        }
      } else {
        setError('Choose a .md, .json, or .zip export file.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse import file.');
    } finally {
      setLoading(false);
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(it =>
      it.title.toLowerCase().includes(q) ||
      it.date.includes(q) ||
      it.sourceProvider.toLowerCase().includes(q)
    );
  }, [items, query]);

  return (
    <Card className="space-y-2.5" aria-label="Import conversation">
      <div className="flex items-center justify-between border-b border-[var(--phero-border)] pb-2">
        <h2 className="text-xs font-semibold text-[var(--phero-text-primary)]">Import conversation</h2>
        <Button variant="ghost" size="sm" onClick={onClose}>Back</Button>
      </div>

      <p className="text-[10px] text-[var(--phero-text-secondary)] leading-relaxed">
        Accepts PHERO <code>.md</code>/<code>.json</code>, ChatGPT exports (<code>conversations.json</code> / <code>.zip</code>), or Claude exports. Runs 100% locally.
      </p>

      <input
        type="file"
        accept=".md,.markdown,.json,.zip"
        aria-label="Choose conversation export file"
        onChange={handleFileChange}
        className="w-full text-[11px] text-[var(--phero-text-secondary)] file:mr-2 file:px-2.5 file:py-1 file:rounded file:border file:border-[var(--phero-border)] file:bg-[var(--phero-surface)] file:text-[var(--phero-text-primary)] file:text-[11px] file:cursor-pointer"
      />

      {loading && (
        <div className="text-[11px] text-[var(--phero-text-secondary)]" role="status">Parsing export file locally…</div>
      )}

      {error && (
        <Toast tone="warn" role="alert">{error}</Toast>
      )}

      {items.length > 0 && (
        <div className="space-y-1.5">
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={`Search ${items.length} conversation(s)…`}
            aria-label="Search imported conversations"
            className="w-full px-2 py-1 rounded bg-[var(--phero-bg)] border border-[var(--phero-border)] text-[11px] text-[var(--phero-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)]"
          />
          <ul className="max-h-48 overflow-y-auto space-y-1" role="list">
            {filtered.map(item => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onSelectConversation(item)}
                  className="w-full text-left px-2 py-1.5 rounded bg-[var(--phero-bg)] border border-[var(--phero-border)] hover:border-[var(--phero-accent)] text-[11px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)]"
                >
                  <div className="font-medium text-[var(--phero-text-primary)] truncate">{item.title}</div>
                  <div className="text-[10px] text-[var(--phero-text-muted)]">
                    {item.sourceProvider} · {item.messageCount} msgs{item.date ? ` · ${item.date}` : ''}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
};
