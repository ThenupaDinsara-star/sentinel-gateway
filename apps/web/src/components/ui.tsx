import React, { useState } from 'react';
import { Check, Copy, X } from 'lucide-react';

export function Card({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`print-card bg-surface border border-border rounded-lg ${className}`}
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
    <div className="px-4 py-3 border-b border-border flex flex-wrap items-start justify-between gap-2">
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        {icon ? <div className="mt-0.5 text-fg-muted shrink-0">{icon}</div> : null}
        <div className="min-w-0">
          <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-fg leading-snug break-words">
            {title}
          </h3>
          {subtitle ? (
            <p className="text-[11px] text-fg-muted mt-0.5 leading-snug break-words">{subtitle}</p>
          ) : null}
        </div>
      </div>
      {action ? <div className="shrink-0 flex flex-wrap items-center gap-2 max-w-full">{action}</div> : null}
    </div>
  );
}

export type Tone = 'pass' | 'hold' | 'block' | 'info' | 'neutral';

const TONE_CLASSES: Record<Tone, string> = {
  pass: 'bg-pass/10 text-pass border-pass/30',
  hold: 'bg-hold/10 text-hold border-hold/30',
  block: 'bg-block/10 text-block border-block/30',
  info: 'bg-info/10 text-info border-info/30',
  neutral: 'bg-elevated text-fg-muted border-border-strong',
};

export function Badge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: React.ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-medium uppercase tracking-wide rounded-sm border whitespace-nowrap ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function verdictTone(status?: string | null): Tone {
  const s = (status || '').toUpperCase();
  if (s === 'PASS' || s === 'COMPLETED' || s === 'APPROVED' || s === 'VALID' || s === 'VERIFIED' || s === 'OK' || s === 'BLOCKED' || s === 'REDACTED' || s === 'NEUTRALIZED') {
    return 'pass';
  }
  if (s === 'VOIDABLE' || s === 'FAIL' || s === 'CRITICAL' || s === 'REJECTED' || s === 'OVERDUE' || s === 'ESCAPED' || s === 'FAILED') {
    return 'block';
  }
  if (s === 'HUMAN_REVIEW_REQUIRED' || s === 'INPUT_REQUIRED' || s === 'HOLD' || s === 'PENDING' || s === 'ADVISORY' || s === 'WARNING_7D' || s === 'CRITICAL_48H' || s === 'HIGH') {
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
  variant?: 'primary' | 'secondary' | 'danger' | 'pass' | 'ghost';
  size?: 'xs' | 'sm' | 'md';
}) {
  const v = {
    primary: 'bg-fg text-bg border-fg hover:opacity-90',
    secondary: 'bg-elevated text-fg border-border-strong hover:bg-subtle',
    danger: 'bg-block/15 text-block border-block/40 hover:bg-block/25',
    pass: 'bg-pass/15 text-pass border-pass/40 hover:bg-pass/25',
    ghost: 'bg-transparent text-fg-muted border-transparent hover:bg-elevated hover:text-fg',
  }[variant];
  const s = {
    xs: 'px-2 py-1 text-[11px] gap-1',
    sm: 'px-3 py-1.5 text-xs gap-1.5',
    md: 'px-4 py-2 text-xs gap-2',
  }[size];
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex items-center justify-center font-medium rounded-md border transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap ${v} ${s} ${className}`}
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
  if (!value) return <span className="text-[11px] font-mono text-fg-dim">--</span>;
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
      className="ltr-pin inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-elevated border border-border hover:border-border-strong text-[11px] font-mono text-fg-muted hover:text-fg transition-colors max-w-full"
    >
      {label ? <span className="text-fg-dim">{label}:</span> : null}
      <span className="truncate">{shown}</span>
      {copied ? (
        <Check className="w-3 h-3 text-pass shrink-0" strokeWidth={1.5} />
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
  const copy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };
  return (
    <div className="border border-border rounded-md overflow-hidden bg-bg">
      {label ? (
        <div className="px-3 py-1.5 border-b border-border bg-elevated/60 flex items-center justify-between gap-2">
          <span className="ltr-pin text-[10px] font-mono uppercase tracking-wider text-fg-muted">
            {label}
          </span>
          <button
            type="button"
            onClick={copy}
            className="inline-flex items-center gap-1 text-[10px] font-mono text-fg-muted hover:text-fg"
          >
            {copied ? <Check className="w-3 h-3 text-pass" strokeWidth={1.5} /> : <Copy className="w-3 h-3" strokeWidth={1.5} />}
            {copied ? 'Copied' : 'Copy'}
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
    <div className="no-print fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[1px]">
      <div className="flex-1" onClick={onClose} />
      <div
        className={`relative w-full ${widthClass} h-full bg-surface border-s border-border flex flex-col shadow-2xl`}
        role="dialog"
        aria-modal="true"
      >
        <div className="px-5 py-3.5 border-b border-border flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-fg">{title}</h2>
            {subtitle ? <p className="text-[11px] text-fg-muted mt-0.5">{subtitle}</p> : null}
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
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-[1px]">
      <div className="w-full max-w-lg bg-surface border border-border rounded-lg shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-border flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-fg">{title}</h2>
            {subtitle ? <p className="text-[11px] text-fg-muted mt-0.5">{subtitle}</p> : null}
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
    pass: 'text-pass',
    hold: 'text-hold',
    block: 'text-block',
    info: 'text-info',
    neutral: 'text-fg',
  }[tone];
  return (
    <div className="print-card bg-surface border border-border rounded-lg px-3.5 py-3">
      <div className="text-[10px] font-mono uppercase tracking-[0.06em] text-fg-dim">
        {label}
      </div>
      <div className={`text-xl font-semibold tabular-nums mt-1 leading-tight ${accent}`}>
        {value}
      </div>
      {sub ? <div className="text-[11px] text-fg-muted mt-1 leading-snug">{sub}</div> : null}
    </div>
  );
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
    <div className="flex flex-col items-center justify-center text-center py-10 px-4 border border-dashed border-border-strong rounded-lg bg-bg/40">
      <div className="text-fg-dim mb-2.5">{icon}</div>
      <p className="text-xs font-medium text-fg">{title}</p>
      <p className="text-[11px] text-fg-muted mt-1 max-w-md">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
