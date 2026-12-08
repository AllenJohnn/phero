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
  const destinations = currentAdapter ? currentAdapter.supportedDestinations.map(id => registry.getAdapter(id)).filter(Boolean) : [];
  const getIcon = id => {
    switch (id) {
      case 'claude':
        return <ClaudeLogo size={15} />;
      case 'chatgpt':
        return <ChatGPTLogo size={15} />;
      case 'gemini':
        return <GeminiLogo size={15} />;
      default:
        return null;
    }
  };
  return (
    <div
      role="menu"
      aria-label="Continue conversation in another AI provider"
      className="absolute bottom-11 right-0 w-52 rounded-xl border border-[#232326] bg-[#09090B]/95 p-1.5 text-[#F4F4F6] shadow-2xl backdrop-blur-md z-50 font-sans select-none"
      onClick={e => e.stopPropagation()}
    >
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-[#1E1E22] mb-1">
        <span className="text-[11px] font-medium text-[#A1A1AA]">
          Continue in
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close provider menu"
          className="text-[#A1A1AA] hover:text-[#F4F4F6] text-xs px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] transition-colors cursor-pointer"
        >
          ✕
        </button>
      </div>

      <div className="space-y-1">
        {destinations.map(destAdapter => (
          <button
            key={destAdapter.id}
            type="button"
            role="menuitem"
            onClick={() => onSelectDestination(destAdapter.id)}
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium text-[#EDEDEF] bg-[#111113] hover:bg-[#18181B] border border-[#232326] hover:border-[#36363A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] transition-all duration-150 text-left group cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <div className="flex items-center justify-center w-4 h-4">
                {getIcon(destAdapter.id)}
              </div>
              <span className="font-medium text-[#F4F4F6]">{destAdapter.name}</span>
            </div>
            <TransitArrow
              size={12}
              className="text-[#A1A1AA] group-hover:text-[#EDEDEF] group-hover:translate-x-0.5 transition-all duration-150"
            />
          </button>
        ))}
      </div>
    </div>
  );
};