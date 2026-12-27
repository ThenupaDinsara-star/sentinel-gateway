import React, { useState, useEffect } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, X } from 'lucide-react';
import { Ltr, Money } from '../i18n/index';

export { Ltr, Money };

export function Card({
  children,
  className = '',
  hero = false,
}: {
  children: React.ReactNode;
  className?: string;
  hero?: boolean;
}) {
  return (
    <div
      className={`print-card card-elevated rounded-xl ${
        hero ? 'hero-specular' : ''
      } ${className}`}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  subtitle,
  action,
  icon,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="px-5 py-4 border-b border-border flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        {icon ? <div className="mt-0.5 text-fg-muted shrink-0">{icon}</div> : null}
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-fg leading-snug break-words">
            {title}
          </h3>
          {subtitle ? (
            <p className="text-[13px] text-fg-dim mt-0.5 leading-snug break-words">{subtitle}</p>
          ) : null}
        </div>
      </div>
      {action ? <div className="shrink-0 flex flex-wrap items-center gap-2 max-w-full">{action}</div> : null}
    </div>
  );
}

export type Tone = 'pass' | 'hold' | 'block' | 'info' | 'neutral';

const TONE_CLASSES: Record<Tone, string> = {
  pass: 'bg-pass/12 text-pass-ink',
  hold: 'bg-hold/12 text-hold-ink',
  block: 'bg-block/12 text-block-ink',
  info: 'bg-info/12 text-info-ink',
  neutral: 'bg-elevated text-fg-muted',
};

export function Badge({
  children,
  tone = 'neutral',
  className = '',
  mono = false,
}: {
  children: React.ReactNode;
  tone?: Tone;
  className?: string;
  mono?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[12px] font-medium rounded-md whitespace-nowrap shrink-0 ${
        mono ? 'font-mono tracking-normal tabular-nums' : ''
      } ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function verdictTone(status?: string | null): Tone {
  const s = (status || '').toUpperCase();
  if (
    s === 'PASS' ||
    s === 'COMPLETED' ||
    s === 'APPROVED' ||
    s === 'VALID' ||
    s === 'VERIFIED' ||
    s === 'OK' ||
    s === 'BLOCKED' ||
    s === 'REDACTED' ||
    s === 'NEUTRALIZED' ||
    s === 'DEFENDED' ||
    s === 'WAIVED' ||
    s === 'SETTLED'
  ) {
    return 'pass';
  }
  if (
    s === 'VOIDABLE' ||
    s === 'FAIL' ||
    s === 'CRITICAL' ||
    s === 'REJECTED' ||
    s === 'OVERDUE' ||
    s === 'ESCAPED' ||
    s === 'FAILED'
  ) {
    return 'block';
  }
  if (
    s === 'HUMAN_REVIEW_REQUIRED' ||
    s === 'INPUT_REQUIRED' ||
    s === 'HOLD' ||
    s === 'PENDING' ||
    s === 'ADVISORY' ||
    s === 'WARNING_7D' ||
    s === 'CRITICAL_48H' ||
    s === 'HIGH' ||
    s === 'DISPUTED' ||
    s === 'PACKET_READY' ||
    s === 'WARN'
  ) {
    return 'hold';
  }
  return 'info';
}

export function Button({
  children,
  variant = 'secondary',
  size = 'sm',
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'emerald' | 'secondary' | 'danger' | 'pass' | 'ghost';
  size?: 'xs' | 'sm' | 'md';
}) {
  const v = {
    primary: 'bg-fg text-bg border border-transparent hover:opacity-90 font-medium',
    emerald: 'bg-pass text-[#04140e] border border-transparent font-semibold hover:brightness-105',
    secondary: 'bg-elevated text-fg border border-border-strong hover:bg-subtle',
    danger: 'bg-block/15 text-block-ink border border-block/30 hover:bg-block/20',
    pass: 'bg-pass/15 text-pass-ink border border-pass/30 hover:bg-pass/20',
    ghost: 'bg-transparent text-fg-muted border border-transparent hover:bg-elevated hover:text-fg',
  }[variant];
  const s = {
    xs: 'px-2.5 py-1.5 text-[12px] gap-1.5',
    sm: 'px-3.5 py-2 text-[13px] gap-1.5',
    md: 'px-4 py-2.5 text-[14px] gap-2',
  }[size];
  return (
    <button
      type="button"
      {...props}
      className={`ease-sentinel inline-flex items-center justify-center font-medium rounded-md transition-[background-color,color,opacity,border-color,filter] disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap ${v} ${s} ${className}`}
    >
      {children}
    </button>
  );
}

export function HashChip({
  value,
  label,
  truncate = true,
}: {
  value?: string | null;
  label?: string;
  truncate?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="text-[12px] font-mono text-fg-dim">--</span>;
  const shown = truncate && value.length > 22 ? `${value.slice(0, 10)}...${value.slice(-8)}` : value;
  const onCopy = () => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };
  return (
    <button
      type="button"
      onClick={onCopy}
      title={value}
      data-code="true"
      className="ltr-pin ease-sentinel inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-elevated hover:bg-subtle text-[12px] font-mono text-fg-muted hover:text-fg transition-colors max-w-full"
    >
      {label ? <span className="text-fg-dim">{label}:</span> : null}
      <span className="truncate">{shown}</span>
      {copied ? (
        <Check className="w-3.5 h-3.5 text-pass-ink shrink-0" strokeWidth={1.75} />
      ) : (
        <Copy className="w-3.5 h-3.5 text-fg-dim shrink-0" strokeWidth={1.5} />
      )}
    </button>
  );
}

export function CodeBlock({
  code,
  maxHeight = '320px',
  label,
}: {
  code: string;
  maxHeight?: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };
  return (
    <div className="print-proof rounded-lg overflow-hidden bg-bg border border-border">
      {label ? (
        <div className="px-3.5 py-2 border-b border-border bg-elevated flex items-center justify-between gap-2">
          <Ltr className="text-[12px] font-mono text-fg-muted truncate">{label}</Ltr>
          <button
            type="button"
            onClick={copy}
            className="no-print ease-sentinel inline-flex items-center gap-1 text-[12px] text-fg-muted hover:text-fg shrink-0"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-pass-ink" strokeWidth={1.75} />
            ) : (
              <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
            )}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      ) : null}
      <pre
        style={{ maxHeight }}
        data-code="true"
        className="ltr-pin text-[12px] leading-relaxed font-mono p-3.5 overflow-auto text-fg-muted"
      >
        {code}
      </pre>
    </div>
  );
}

export function Disclosure({
  label,
  summary,
  defaultOpen = false,
  open: controlledOpen,
  onToggle,
  children,
  className = '',
}: {
  label: string;
  summary?: React.ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onToggle?: (next: boolean) => void;
  children: React.ReactNode;
  className?: string;
}) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const toggle = () => {
    const next = !isOpen;
    if (controlledOpen === undefined) setInternalOpen(next);
    onToggle?.(next);
  };
  return (
    <div className={`border-t border-border ${className}`}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={isOpen}
        className="ease-sentinel w-full px-5 py-3 flex items-center justify-between gap-3 text-[13.5px] text-fg-muted hover:text-fg hover:bg-elevated/50 transition-colors"
      >
        <span className="inline-flex items-center gap-2 font-medium">
          {isOpen ? (
            <ChevronDown className="w-4 h-4 text-fg-dim" strokeWidth={1.6} />
          ) : (
            <ChevronRight className="w-4 h-4 text-fg-dim rtl:rotate-180" strokeWidth={1.6} />
          )}
          {label}
        </span>
        {summary ? <span className="text-[12px] text-fg-dim">{summary}</span> : null}
      </button>
      {isOpen ? <div className="px-5 pb-5 pt-1">{children}</div> : null}
    </div>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  widthClass = 'max-w-2xl',
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  widthClass?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="no-print fixed inset-0 z-50 flex justify-end bg-black/65" onClick={onClose}>
      <div
        className={`relative w-full ${widthClass} h-full bg-surface border-s border-border-strong flex flex-col shadow-popover`}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-border flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-fg">{title}</h2>
            {subtitle ? <p className="text-[13px] text-fg-dim mt-0.5">{subtitle}</p> : null}
          </div>
          <Button variant="ghost" size="xs" onClick={onClose} aria-label="Close drawer">
            <X className="w-4 h-4" strokeWidth={1.6} />
          </Button>
        </div>
        <div className="flex-1 overflow-auto p-6">{children}</div>
      </div>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidthClass = 'max-w-xl',
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  maxWidthClass?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${maxWidthClass} max-h-[90vh] flex flex-col bg-surface border border-border-strong rounded-xl shadow-popover overflow-hidden`}
      >
        <div className="px-6 py-4 border-b border-border flex items-start justify-between gap-3 shrink-0">
          <div>
            <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-fg">{title}</h2>
            {subtitle ? <p className="text-[13px] text-fg-dim mt-0.5">{subtitle}</p> : null}
          </div>
          <Button variant="ghost" size="xs" onClick={onClose} aria-label="Close modal">
            <X className="w-4 h-4" strokeWidth={1.6} />
          </Button>
        </div>
        <div className="p-6 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function StatTile({
  label,
  value,
  sub,
  tone = 'neutral',
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: Tone;
}) {
  const accent = {
    pass: 'text-pass-ink',
    hold: 'text-hold-ink',
    block: 'text-block-ink',
    info: 'text-info-ink',
    neutral: 'text-fg',
  }[tone];
  return (
    <div className="print-card card-elevated rounded-lg px-4 py-3.5">
      <div className="text-[12.5px] font-medium text-fg-dim">{label}</div>
      <div className={`text-[20px] font-semibold tabular-nums tracking-[-0.02em] mt-1 leading-tight ${accent}`}>
        {value}
      </div>
      {sub ? <div className="text-[12px] text-fg-muted mt-1 leading-snug">{sub}</div> : null}
    </div>
  );
}

export function Skeleton({
  className = 'h-4 w-full',
}: {
  className?: string;
}) {
  return <div aria-hidden="true" className={`rounded-md skeleton-shimmer ${className}`} />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-xl bg-elevated/60">
      <div className="text-fg-dim mb-3">{icon}</div>
      <p className="text-[14px] font-semibold text-fg">{title}</p>
      <p className="text-[13.5px] text-fg-muted mt-1 max-w-md leading-relaxed">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
