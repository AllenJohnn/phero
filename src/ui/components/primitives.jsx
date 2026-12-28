import React from 'react';

const BTN_VARIANTS = {
  primary: 'bg-[var(--phero-accent)] hover:bg-[var(--phero-accent-hover)] text-[var(--phero-accent-text)] border border-transparent font-semibold',
  secondary: 'bg-[var(--phero-surface)] hover:bg-[var(--phero-surface-hover)] text-[var(--phero-text-primary)] border border-[var(--phero-border)] hover:border-[var(--phero-border-hover)] font-medium',
  ghost: 'bg-transparent hover:bg-[var(--phero-surface-hover)] text-[var(--phero-text-secondary)] hover:text-[var(--phero-text-primary)] border border-transparent font-medium',
  warn: 'bg-[var(--phero-warn-bg)] hover:opacity-90 text-[var(--phero-warn-text)] border border-[var(--phero-warn-border)] font-semibold',
  danger: 'bg-[var(--phero-danger-bg)] hover:opacity-90 text-[var(--phero-danger-text)] border border-[var(--phero-danger-border)] font-medium'
};

const BTN_SIZES = {
  sm: 'px-2 py-1 text-[11px] rounded-[var(--phero-r-sm)]',
  md: 'px-3 py-1.5 text-xs rounded-[var(--phero-r-sm)]'
};

export const Button = ({
  variant = 'secondary',
  size = 'md',
  type = 'button',
  className = '',
  children,
  ...rest
}) => (
  <button
    type={type}
    className={`inline-flex items-center justify-center gap-1.5 phero-transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)] ${BTN_VARIANTS[variant] || BTN_VARIANTS.secondary} ${BTN_SIZES[size] || BTN_SIZES.md} ${className}`}
    {...rest}
  >
    {children}
  </button>
);

export const Card = ({ className = '', children, ...rest }) => (
  <div
    className={`p-3 rounded-[var(--phero-r-md)] bg-[var(--phero-card)] border border-[var(--phero-border)] ${className}`}
    {...rest}
  >
    {children}
  </div>
);

const BADGE_TONES = {
  success: 'bg-[var(--phero-success-bg)] text-[var(--phero-success-text)] border border-[var(--phero-success-border)]',
  warn: 'bg-[var(--phero-warn-bg)] text-[var(--phero-warn-text)] border border-[var(--phero-warn-border)]',
  danger: 'bg-[var(--phero-danger-bg)] text-[var(--phero-danger-text)] border border-[var(--phero-danger-border)]',
  neutral: 'bg-[var(--phero-neutral-bg)] text-[var(--phero-neutral-text)] border border-[var(--phero-neutral-border)]',
  accent: 'bg-[var(--phero-accent-soft)] text-[var(--phero-text-primary)] border border-[var(--phero-accent)]'
};

export const Badge = ({ tone = 'neutral', className = '', children, ...rest }) => (
  <span
    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--phero-r-sm)] text-[11px] font-semibold shrink-0 ${BADGE_TONES[tone] || BADGE_TONES.neutral} ${className}`}
    {...rest}
  >
    {children}
  </span>
);

export const ProgressBar = ({ value = null, max = 100, label = 'Capture progress' }) => {
  const isDeterminate = typeof value === 'number' && Number.isFinite(value) && typeof max === 'number' && max > 0;
  const pct = isDeterminate ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : null;
  return (
    <div
      className="phero-progress-track"
      role="progressbar"
      aria-label={label}
      aria-valuemin={isDeterminate ? 0 : undefined}
      aria-valuemax={isDeterminate ? max : undefined}
      aria-valuenow={isDeterminate ? Math.min(max, Math.max(0, value)) : undefined}
    >
      <div
        className={`phero-progress-fill${isDeterminate ? '' : ' phero-progress-indeterminate'}`}
        style={isDeterminate ? { width: `${pct}%` } : undefined}
      />
    </div>
  );
};

export const Disclosure = ({ label, open, onToggle, className = '', children }) => (
  <div className={className}>
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="text-[11px] font-medium text-[var(--phero-text-secondary)] hover:text-[var(--phero-text-primary)] phero-transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--phero-focus-ring)] rounded px-0.5 py-0.5"
    >
      {open ? `▾ ${label}` : `▸ ${label}`}
    </button>
    {open && <div className="mt-1.5">{children}</div>}
  </div>
);

export const Toast = ({ tone = 'neutral', role = 'status', className = '', children }) => (
  <div
    role={role}
    className={`p-2 rounded-[var(--phero-r-md)] text-[11px] leading-snug ${BADGE_TONES[tone] || BADGE_TONES.neutral} ${className}`}
  >
    {children}
  </div>
);
