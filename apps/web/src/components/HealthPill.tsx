import React, { useState, useRef, useEffect } from 'react';
import { Activity, CheckCircle2, Globe, RefreshCw, AlertTriangle, XCircle } from 'lucide-react';
import { getApiBaseUrl, setApiBaseUrl } from '../lib/api';
import { DICTIONARY, Ltr, formatNumber, type Locale } from '../i18n/index';
import type { HealthState } from '../lib/health';
import { Button } from './ui';

export function HealthPill({
  health,
  onRefresh,
  onlineLabel,
  offlineLabel,
  locale = 'en',
}: {
  health: HealthState;
  onRefresh: () => void;
  onlineLabel: string;
  offlineLabel: string;
  locale?: Locale;
}) {
  const [open, setOpen] = useState(false);
  const [baseUrlInput, setBaseUrlInput] = useState(getApiBaseUrl());
  const [latencySamples, setLatencySamples] = useState<number[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  const dict = DICTIONARY[locale];

  useEffect(() => {
    const elapsedMs = health.meta?.elapsedMs;
    if (health.status !== 'ok' || typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs)) {
      return;
    }
    setLatencySamples((samples) => [...samples.slice(-7), elapsedMs]);
  }, [health]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const dotColor =
    health.status === 'ok'
      ? 'bg-pass'
      : health.status === 'loading'
        ? 'bg-info'
        : health.status === 'degraded'
          ? 'bg-hold'
          : 'bg-block';

  const statusText =
    health.status === 'ok'
      ? `${onlineLabel} · ${formatNumber(health.meta?.elapsedMs ?? 0, locale, 0)}ms`
      : health.status === 'loading'
        ? dict.connecting
        : health.status === 'degraded'
          ? dict.degraded
          : offlineLabel;

  const totalDur = health.meta?.elapsedMs ?? 0;
  const maxTiming = Math.max(
    1,
    totalDur,
    ...(health.meta?.serverTiming.map((t) => t.durMs) ?? [1])
  );

  const saveBaseUrl = () => {
    setApiBaseUrl(baseUrlInput);
    onRefresh();
  };

  return (
    <div
      className="relative"
      ref={ref}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={() => {
          if (health.status === 'offline') {
            onRefresh();
            return;
          }
          setOpen((o) => !o);
        }}
        aria-expanded={open}
        aria-label={health.status === 'offline' ? dict.retry : statusText}
        title={health.status === 'offline' ? dict.retry : undefined}
        className={`health-capsule health-${health.status} ease-sentinel inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-[11px] font-medium transition-colors`}
      >
        <span
          className={`health-beacon w-1.5 h-1.5 rounded-full shrink-0 ${dotColor} ${
            health.status === 'ok' ? 'live-pulse' : ''
          }`}
        />
        <span className="text-fg-muted whitespace-nowrap">{statusText}</span>
        <svg className="health-sparkline" viewBox="0 0 28 16" aria-hidden="true">
          {Array.from({ length: 8 }, (_, index) => {
            const offset = 8 - latencySamples.length;
            const sample = latencySamples[index - offset];
            const barHeight = sample === undefined ? 2 : 3 + (sample / Math.max(1, ...latencySamples)) * 11;
            return (
              <rect
                key={index}
                x={index * 3.5 + 0.5}
                y={15 - barHeight}
                width="2.2"
                height={barHeight}
                rx="0.5"
                className={sample === undefined ? 'health-sparkline-empty' : 'health-sparkline-bar'}
              />
            );
          })}
        </svg>
        {health.meta && health.status !== 'ok' ? (
          <Ltr className="hidden md:inline font-mono text-[10px] text-fg-dim tabular-nums">
            {formatNumber(health.meta.elapsedMs, locale, 0)}ms
          </Ltr>
        ) : null}
      </button>

      {open ? (
        <div className="absolute end-0 pt-1.5 w-80 max-w-[calc(100vw-2rem)] z-50">
          <div className="glass-panel bg-surface border border-border-strong rounded-md shadow-popover overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-border flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {health.status === 'ok' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-pass-ink shrink-0" strokeWidth={1.75} />
                ) : health.status === 'degraded' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-hold-ink shrink-0" strokeWidth={1.75} />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-block-ink shrink-0" strokeWidth={1.75} />
                )}
                <span className="text-xs font-semibold text-fg truncate">{dict.healthTitle}</span>
              </div>
              <Button variant="ghost" size="xs" onClick={onRefresh} aria-label={dict.refresh}>
                <RefreshCw className="w-3 h-3" strokeWidth={1.5} />
              </Button>
            </div>

            <div className="p-3.5 space-y-3">
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="bg-elevated rounded-md px-2.5 py-1.5">
                  <div className="text-fg-dim text-[11px]">{dict.httpStatus}</div>
                  <Ltr className="font-mono text-fg tabular-nums">
                    {health.meta?.status ?? '--'}
                  </Ltr>
                </div>
                <div className="bg-elevated rounded-md px-2.5 py-1.5">
                  <div className="text-fg-dim text-[11px]">{dict.specification}</div>
                  <Ltr className="font-mono text-fg">{health.spec ?? '--'}</Ltr>
                </div>
              </div>

              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-fg-dim mb-2">
                  <Activity className="w-3 h-3" strokeWidth={1.5} />
                  {dict.serverTimingLabel}
                </div>
                {health.meta && health.meta.serverTiming.length > 0 ? (
                  <div className="space-y-2">
                    {health.meta.serverTiming.map((t) => (
                      <div key={t.name} className="space-y-1">
                        <div className="flex justify-between text-[11px] font-mono">
                          <Ltr className="text-fg-muted">{t.name}</Ltr>
                          <Ltr className="text-fg tabular-nums">{t.durMs.toFixed(3)} ms</Ltr>
                        </div>
                        <div className="h-1 rounded-full bg-elevated overflow-hidden">
                          <div
                            className="h-full bg-info rounded-full"
                            style={{ width: `${Math.max(4, Math.min(100, (t.durMs / maxTiming) * 100))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                    <div className="flex justify-between text-[11px] font-mono pt-1.5 border-t border-border">
                      <span className="text-fg-dim">{dict.roundTrip}</span>
                      <Ltr className="text-fg tabular-nums">{totalDur.toFixed(1)} ms</Ltr>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-fg-dim">{health.error || dict.noServerTiming}</p>
                )}
              </div>

              {health.meta?.requestId ? (
                <div className="text-[11px] font-mono text-fg-dim truncate">
                  req: <Ltr className="text-fg-muted">{health.meta.requestId}</Ltr>
                </div>
              ) : null}

              <div className="pt-2 border-t border-border space-y-1.5">
                <label className="flex items-center gap-1.5 text-[11px] text-fg-dim">
                  <Globe className="w-3 h-3" strokeWidth={1.5} />
                  {dict.apiBaseOverride}
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={baseUrlInput}
                    onChange={(e) => setBaseUrlInput(e.target.value)}
                    placeholder={dict.sameOriginDefault}
                    className="ltr-pin flex-1 px-2.5 py-1 text-[11px] font-mono rounded-md bg-bg border border-border text-fg placeholder:text-fg-dim focus:border-info"
                  />
                  <Button size="xs" variant="secondary" onClick={saveBaseUrl}>
                    {dict.apply}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
