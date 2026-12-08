import React from 'react';
export const PheroLogo = ({
  className = '',
  size = 16
}) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    {}
    <line x1="12" y1="2.5" x2="12" y2="21.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    {}
    <circle cx="12" cy="12" r="6.8" stroke="currentColor" strokeWidth="2.2" />
  </svg>;
export const ClaudeLogo = ({
  className = '',
  size = 16
}) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <path d="M13.8 3.5L12 9.2L10.2 3.5C10.1 3.2 9.7 3 9.4 3.1C9.1 3.2 8.9 3.5 9 3.8L10.6 9.8L4.8 7.6C4.5 7.5 4.1 7.7 4 8C3.9 8.3 4.1 8.7 4.4 8.8L10.2 11.2L4.6 13.9C4.3 14 4.1 14.4 4.3 14.7C4.4 15 4.8 15.2 5.1 15L10.7 12.6L8.8 18.4C8.7 18.7 8.9 19.1 9.2 19.2C9.5 19.3 9.9 19.1 10 18.8L12 13L13.8 18.8C13.9 19.1 14.3 19.3 14.6 19.2C14.9 19.1 15.1 18.7 15 18.4L13.1 12.6L18.7 15C19 15.2 19.4 15 19.5 14.7C19.6 14.4 19.4 14 19.1 13.9L13.5 11.2L19.3 8.8C19.6 8.7 19.8 8.3 19.7 8C19.6 7.7 19.2 7.5 18.9 7.6L13.1 9.8L14.7 3.8C14.8 3.5 14.6 3.2 14.3 3.1C14.1 3 13.9 3.2 13.8 3.5Z" fill="#D97706" />
  </svg>;
export const ChatGPTLogo = ({
  className = '',
  size = 16
}) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <path d="M20.5 10.2C20.2 8.3 18.8 6.8 17 6.3V5.5C17 3.6 15.4 2 13.5 2C12.3 2 11.2 2.6 10.5 3.6C9.9 3.2 9.1 3 8.3 3C6.4 3 4.8 4.6 4.8 6.5V7C3.1 7.7 2 9.3 2 11.2C2 12.7 2.8 14 4.1 14.7V15.5C4.1 17.4 5.7 19 7.6 19C8.8 19 9.9 18.4 10.6 17.4C11.2 17.8 12 18 12.8 18C14.7 18 16.3 16.4 16.3 14.5V14C18 13.3 19.1 11.7 19.1 9.8L20.5 10.2Z" stroke="#10A37F" strokeWidth="1.8" strokeLinejoin="round" />
    <circle cx="11.5" cy="10.5" r="2.5" fill="#10A37F" />
  </svg>;
export const GeminiLogo = ({
  className = '',
  size = 16
}) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <path d="M12 2C12 7.52 7.52 12 2 12C7.52 12 12 16.48 12 22C12 16.48 16.48 12 22 12C16.48 12 12 7.52 12 2Z" fill="#1A73E8" />
  </svg>;
export const TransitArrow = ({
  className = '',
  size = 14
}) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M5 12h14" />
    <path d="m13 6 6 6-6 6" />
  </svg>;
export const SpinnerIcon = ({
  className = '',
  size = 14
}) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={`animate-spin ${className}`}>
    <path d="M21 12a9 9 0 1 1-6.219-8.56" />
  </svg>;
export const CheckIcon = ({
  className = '',
  size = 14
}) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <polyline points="20 6 9 17 4 12" />
  </svg>;
export const AlertIcon = ({
  className = '',
  size = 14
}) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <circle cx="12" cy="12" r="10" />
    <line x1="12" y1="8" x2="12" y2="12" />
    <line x1="12" y1="16" x2="12.01" y2="16" />
  </svg>;
export const CopyIcon = ({
  className = '',
  size = 14
}) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>;

export const DownloadIcon = ({
  className = '',
  size = 14
}) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>;

export const SettingsIcon = ({
  className = '',
  size = 14
}) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>;

export const FileTextIcon = ({
  className = '',
  size = 14
}) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <line x1="16" y1="13" x2="8" y2="13" />
    <line x1="16" y1="17" x2="8" y2="17" />
  </svg>;

export const XIcon = ({
  className = '',
  size = 14
}) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </svg>;