import React from 'react';
import { PheroLogo, SettingsIcon } from '../icons/index.jsx';

const PROVIDER_BADGE_MAP = {
  chatgpt: { name: 'ChatGPT', dot: 'bg-[#10A37F]' },
  claude: { name: 'Claude', dot: 'bg-[#D97706]' },
  gemini: { name: 'Gemini', dot: 'bg-[#1A73E8]' }
};

export const PopupHeader = ({ providerId, showOptions, onToggleOptions }) => {
  const info = PROVIDER_BADGE_MAP[providerId] || null;
  return (
    <div className="flex items-center justify-between pb-3 mb-3 border-b border-[#1E1E22]">
      <div className="flex items-center gap-1.5">
        <div className="flex items-center justify-center text-[#3B82F6]">
          <PheroLogo size={16} />
        </div>
        <span className="text-[13px] font-bold tracking-tight text-[#F4F4F6]">
          PHERO
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleOptions}
          aria-label="Open settings"
          aria-expanded={showOptions}
          title="Settings"
          className="p-1 text-[#A1A1AA] hover:text-[#F4F4F6] hover:bg-[#1E1E22] rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
        >
          <SettingsIcon size={14} />
        </button>
        {info && (
          <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#141416] border border-[#232326] text-[11px] text-[#E4E4E7] font-medium tracking-tight">
            <span>{info.name}</span>
            <span className={`w-1.5 h-1.5 rounded-full ${info.dot}`} aria-hidden="true" />
          </div>
        )}
      </div>
    </div>
  );
};
