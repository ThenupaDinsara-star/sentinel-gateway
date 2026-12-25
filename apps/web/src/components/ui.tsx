import React, { useState } from 'react';
import { AlertCircle, Check, ChevronDown, ChevronRight, Copy, X } from 'lucide-react';
import { writeTextToClipboard } from '../lib/clipboard';
import { DICTIONARY, Ltr } from '../i18n/index';

export { Ltr };

export function BdiToken({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <bdi dir="ltr" className={`unicode-isolate tabular-nums font-mono ${className}`}>
      {children}
    </bdi>
  );
}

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
      className={`print-card glass-panel bg-surface border border-border rounded-xl ${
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
    <div className="glass-header px-4 py-3 border-b border-border flex flex-wrap items-start justify-between gap-2.5">
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        {icon ? <div className="mt-0.5 text-fg-muted shrink-0">{icon}</div> : null}
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold tracking-[-0.02em] text-fg leading-snug break-words">
            {title}
          </h3>
          {subtitle ? (
            <p className="text-xs text-fg-dim mt-0.5 leading-snug break-words">{subtitle}</p>
          ) : null}
        </div>
      </div>
      {action ? <div className="shrink-0 flex flex-wrap items-center gap-2 max-w-full">{action}</div> : null}
    </div>
  );
}

export type Tone = 'pass' | 'hold' | 'block' | 'info' | 'neutral';

const TONE_CLASSES: Record<Tone, string> = {
  pass: 'bg-pass/10 text-pass-ink',
  hold: 'bg-hold/10 text-hold-ink',
  block: 'bg-block/10 text-block-ink',
  info: 'bg-info/10 text-info-ink',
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
      className={`status-badge inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold tracking-[0.015em] rounded-full whitespace-nowrap ${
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
    s === 'DEFENDED'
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
    s === 'HIGH'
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
    primary: 'bg-fg text-bg border border-transparent hover:opacity-90',
    emerald: 'bg-pass text-black border border-transparent font-semibold hover:brightness-105',
    secondary: 'bg-elevated text-fg border border-border-strong hover:bg-subtle',
    danger: 'bg-block/15 text-block-ink border border-block/30 hover:bg-block/20',
    pass: 'bg-pass/15 text-pass-ink border border-pass/30 hover:bg-pass/20',
    ghost: 'bg-transparent text-fg-muted border border-transparent hover:bg-elevated hover:text-fg',
  }[variant];
  const s = {
    xs: 'px-2.5 py-1 text-[11px] gap-1.5',
    sm: 'px-3 py-1.5 text-xs gap-1.5',
    md: 'px-3.5 py-2 text-xs gap-2',
  }[size];
  return (
    <button
      type="button"
      {...props}
      className={`ui-button ease-sentinel inline-flex items-center justify-center font-medium rounded-lg transition-[background-color,color,opacity,border-color,filter] disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap ${v} ${s} ${className}`}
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
  const [copyFailed, setCopyFailed] = useState(false);
  const locale = typeof document !== 'undefined' && document.documentElement.lang === 'ar' ? 'ar' : 'en';
  const dict = DICTIONARY[locale];
  if (!value) return <span className="text-[11px] font-mono text-fg-dim">--</span>;
  const shown = truncate && value.length > 22 ? `${value.slice(0, 10)}...${value.slice(-8)}` : value;
  const onCopy = async () => {
    setCopyFailed(false);
    try {
      await writeTextToClipboard(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  };
  return (
    <button
      type="button"
      onClick={onCopy}
      title={copyFailed ? dict.copyActionFailed : value}
      aria-label={copyFailed ? dict.copyActionFailed : dict.copy}
      className="proof-chip ltr-pin ease-sentinel inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-elevated hover:bg-subtle text-[11px] font-mono text-fg-muted hover:text-fg transition-colors max-w-full"
    >
      {label ? <Ltr className="text-fg-dim">{label}:</Ltr> : null}
      <Ltr className="truncate">{shown}</Ltr>
      {copyFailed ? (
        <AlertCircle className="w-3 h-3 text-block-ink shrink-0" strokeWidth={1.75} />
      ) : copied ? (
        <Check className="w-3 h-3 text-pass-ink shrink-0" strokeWidth={1.75} />
      ) : (
        <Copy className="w-3 h-3 text-fg-dim shrink-0" strokeWidth={1.5} />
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
  const [copyFailed, setCopyFailed] = useState(false);
  const locale = typeof document !== 'undefined' && document.documentElement.lang === 'ar' ? 'ar' : 'en';
  const dict = DICTIONARY[locale];
  const copy = async () => {
    setCopyFailed(false);
    try {
      await writeTextToClipboard(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  };
  return (
    <div className="print-proof glass-panel rounded-xl overflow-hidden bg-bg border border-border">
      {label ? (
        <div className="px-3 py-1.5 border-b border-border bg-elevated flex items-center justify-between gap-2">
          <Ltr className="text-[11px] font-mono text-fg-muted truncate">{label}</Ltr>
          <button
            type="button"
            onClick={copy}
            title={copyFailed ? dict.copyActionFailed : undefined}
            className="no-print ease-sentinel inline-flex items-center gap-1 text-[11px] text-fg-muted hover:text-fg shrink-0"
          >
            {copyFailed ? (
              <AlertCircle className="w-3 h-3 text-block-ink" strokeWidth={1.75} />
            ) : copied ? (
              <Check className="w-3 h-3 text-pass-ink" strokeWidth={1.75} />
            ) : (
              <Copy className="w-3 h-3" strokeWidth={1.5} />
            )}
            {copied ? dict.copied : copyFailed ? dict.copyActionFailed : dict.copy}
          </button>
        </div>
      ) : null}
      <pre
        style={{ maxHeight }}
        className="ltr-pin text-[11px] leading-relaxed font-mono p-3 overflow-auto text-fg-muted"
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
        className="ease-sentinel w-full px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-fg-muted hover:text-fg hover:bg-elevated/60 transition-colors"
      >
        <span className="inline-flex items-center gap-2 font-medium">
          {isOpen ? (
            <ChevronDown className="w-3.5 h-3.5 text-fg-dim" strokeWidth={1.6} />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-fg-dim rtl:rotate-180" strokeWidth={1.6} />
          )}
          {label}
        </span>
        {summary ? <span className="text-[11px] text-fg-dim">{summary}</span> : null}
      </button>
      {isOpen ? <div className="px-4 pb-4 pt-1">{children}</div> : null}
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
  if (!open) return null;
  return (
    <div className="no-print fixed inset-0 z-50 flex justify-end bg-black/65">
      <div className="flex-1" onClick={onClose} />
      <div
        className={`glass-panel relative w-full ${widthClass} h-full bg-surface border-s border-border-strong flex flex-col shadow-popover`}
        role="dialog"
        aria-modal="true"
      >
        <div className="px-5 py-3.5 border-b border-border flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold tracking-[-0.02em] text-fg">{title}</h2>
            {subtitle ? <p className="text-xs text-fg-dim mt-0.5">{subtitle}</p> : null}
          </div>
          <Button variant="ghost" size="xs" onClick={onClose} aria-label="Close drawer">
            <X className="w-4 h-4" strokeWidth={1.5} />
          </Button>
        </div>
        <div className="flex-1 overflow-auto p-5">{children}</div>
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
  maxWidthClass = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  maxWidthClass?: string;
}) {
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
        className={`glass-panel w-full ${maxWidthClass} bg-surface border border-border-strong rounded-md shadow-popover overflow-hidden`}
      >
        <div className="px-5 py-3.5 border-b border-border flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold tracking-[-0.02em] text-fg">{title}</h2>
            {subtitle ? <p className="text-xs text-fg-dim mt-0.5">{subtitle}</p> : null}
          </div>
          <Button variant="ghost" size="xs" onClick={onClose} aria-label="Close modal">
            <X className="w-4 h-4" strokeWidth={1.5} />
          </Button>
        </div>
        <div className="p-5">{children}</div>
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
    <div className="print-card bg-surface rounded-md px-3.5 py-2.5 border border-border">
      <div className="text-[11px] font-medium text-fg-dim">{label}</div>
      <div className={`text-base font-semibold tabular-nums tracking-[-0.02em] mt-0.5 leading-tight ${accent}`}>
        {value}
      </div>
      {sub ? <div className="text-[11px] text-fg-muted mt-0.5 leading-snug">{sub}</div> : null}
    </div>
  );
}

export function Skeleton({
  className = 'h-4 w-full',
}: {
  className?: string;
}) {
  return <div aria-hidden="true" className={`rounded-sm skeleton-shimmer ${className}`} />;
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
    <div className="flex flex-col items-center justify-center text-center py-10 px-5 rounded-md bg-elevated">
      <div className="text-fg-dim mb-2.5">{icon}</div>
      <p className="text-[13px] font-medium text-fg">{title}</p>
      <p className="text-xs text-fg-muted mt-1 max-w-md leading-relaxed">{description}</p>
      {action ? <div className="mt-3.5">{action}</div> : null}
    </div>
  );
}
