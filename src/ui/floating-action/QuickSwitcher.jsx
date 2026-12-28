import React from 'react';
import { ClaudeLogo, ChatGPTLogo, GeminiLogo, TransitArrow } from '../icons/index.jsx';
import { AdapterRegistry } from '../../adapters/registry.js';

export const QuickSwitcher = ({
  sourceProvider,
  onSelectDestination,
  onClose
}) => {
  const registry = AdapterRegistry.getInstance();
  const currentAdapter = registry.getAdapter(sourceProvider);
  const destinations = currentAdapter
    ? currentAdapter.supportedDestinations.map(id => registry.getAdapter(id)).filter(Boolean)
    : [];

  const getIcon = id => {
    if (id === 'claude') return <ClaudeLogo size={15} />;
    if (id === 'chatgpt') return <ChatGPTLogo size={15} />;
    if (id === 'gemini') return <GeminiLogo size={15} />;
    return null;
  };

  return (
    <div
      role="menu"
      aria-label="Continue conversation in another AI provider"
      className="phero-popover phero-menu"
      onClick={e => e.stopPropagation()}
    >
      <div className="phero-menu-head">
        <span>Continue in</span>
        <button type="button" onClick={onClose} aria-label="Close provider menu">
          ✕
        </button>
      </div>

      <div className="phero-menu-list">
        {destinations.map(destAdapter => (
          <button
            key={destAdapter.id}
            type="button"
            role="menuitem"
            onClick={() => onSelectDestination(destAdapter.id)}
            className="phero-menu-item"
          >
            <span className="phero-row">
              <span className="phero-icon-wrap">{getIcon(destAdapter.id)}</span>
              <span>{destAdapter.name}</span>
            </span>
            <TransitArrow size={12} className="phero-muted" />
          </button>
        ))}
      </div>
    </div>
  );
};
