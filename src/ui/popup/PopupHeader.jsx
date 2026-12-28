import React from 'react';
import { PheroLogo, SettingsIcon } from '../icons/index.jsx';
import { Badge, Button } from '../components/primitives.jsx';

const PROVIDER_BADGE_MAP = {
  chatgpt: { name: 'ChatGPT', color: 'var(--phero-chatgpt, #10A37F)' },
  claude: { name: 'Claude', color: 'var(--phero-claude, #D97706)' },
  gemini: { name: 'Gemini', color: 'var(--phero-gemini, #1A73E8)' }
};

export const PopupHeader = ({ providerId, showOptions, onToggleOptions }) => {
  const info = PROVIDER_BADGE_MAP[providerId] || null;
  return (
    <header className="flex items-center justify-between pb-3 mb-3 border-b border-[var(--phero-border)]">
      <div className="flex items-center gap-1.5">
        <span className="flex items-center justify-center text-[var(--phero-accent)]">
          <PheroLogo size={16} />
        </span>
        <span className="text-[13px] font-bold tracking-tight text-[var(--phero-text-primary)]">
          PHERO
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          onClick={onToggleOptions}
          aria-label="Open settings"
          aria-expanded={showOptions}
          title="Settings"
          className="p-1.5"
        >
          <SettingsIcon size={14} />
        </Button>
        {info && (
          <Badge tone="neutral">
            <span>{info.name}</span>
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: info.color }}
              aria-hidden="true"
            />
          </Badge>
        )}
      </div>
    </header>
  );
};
