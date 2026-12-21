import React, { useState, useRef, useEffect } from 'react';
import { Activity, CheckCircle2, Globe, RefreshCw, AlertTriangle, XCircle } from 'lucide-react';
import { getApiBaseUrl, setApiBaseUrl, type ApiMeta } from '../lib/api';
import { Button } from './ui';

export interface HealthState {
  status: 'ok' | 'degraded' | 'offline' | 'loading';
  spec?: string;
  engine?: string;
  timestamp?: string;
  meta: ApiMeta | null;
  error?: string;
}

export function HealthPill({
  health,
  onRefresh,
  onlineLabel,
  offlineLabel,
}: {
  health: HealthState;
  onRefresh: () => void;
  onlineLabel: string;
  offlineLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const [baseUrlInput, setBaseUrlInput] = useState(getApiBaseUrl());
  const ref = useRef<HTMLDivElement>(null);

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
      ? onlineLabel
      : health.status === 'loading'
        ? 'Connecting...'
        : health.status === 'degraded'
          ? 'Degraded'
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
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="ease-sentinel inline-flex items-center gap-2 px-2.5 py-1.5 rounded-full bg-elevated hover:bg-subtle text-[11px] font-medium transition-colors"
      >
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
        <span className="hidden sm:inline text-fg-muted">{statusText}</span>
        {health.meta ? (
          <span className="ltr-pin hidden md:inline font-mono text-[10px] text-fg-dim tabular-nums">
            {health.meta.elapsedMs.toFixed(0)}ms
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="absolute end-0 pt-2 w-80 max-w-[calc(100vw-2rem)] z-50">
          <div className="bg-surface border border-border-strong rounded-xl shadow-popover overflow-hidden">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <div className="flex items-center gap-2">
                {health.status === 'ok' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-pass" strokeWidth={1.75} />
                ) : health.status === 'degraded' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-hold" strokeWidth={1.75} />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-block" strokeWidth={1.75} />
                )}
                <span className="text-xs font-semibold text-fg">Edge Clearinghouse Telemetry</span>
              </div>
              <Button variant="ghost" size="xs" onClick={onRefresh} aria-label="Ping health">
                <RefreshCw className="w-3 h-3" strokeWidth={1.5} />
              </Button>
            </div>

            <div className="p-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-2.5 text-[11px]">
                <div className="bg-elevated rounded-md px-3 py-2">
                  <div className="text-fg-dim text-[11px]">HTTP Status</div>
                  <div className="ltr-pin font-mono text-fg tabular-nums mt-0.5">
                    {health.meta?.status ?? '--'}
                  </div>
                </div>
                <div className="bg-elevated rounded-md px-3 py-2">
                  <div className="text-fg-dim text-[11px]">Specification</div>
                  <div className="ltr-pin font-mono text-fg mt-0.5">{health.spec ?? '--'}</div>
                </div>
              </div>

              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-fg-dim mb-2">
                  <Activity className="w-3 h-3" strokeWidth={1.5} />
                  Stage waterfall (Server-Timing)
                </div>
                {health.meta && health.meta.serverTiming.length > 0 ? (
                  <div className="space-y-2">
                    {health.meta.serverTiming.map((t) => (
                      <div key={t.name} className="space-y-1">
                        <div className="flex justify-between text-[11px] font-mono">
                          <span className="ltr-pin text-fg-muted">{t.name}</span>
                          <span className="ltr-pin text-fg tabular-nums">{t.durMs.toFixed(3)} ms</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-elevated overflow-hidden">
                          <div
                            className="h-full bg-info rounded-full"
                            style={{ width: `${Math.max(4, Math.min(100, (t.durMs / maxTiming) * 100))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                    <div className="flex justify-between text-[11px] font-mono pt-1.5 border-t border-border">
                      <span className="text-fg-dim">Round-trip</span>
                      <span className="ltr-pin text-fg tabular-nums">{totalDur.toFixed(1)} ms</span>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-fg-dim">
                    {health.error || 'No Server-Timing header exposed by endpoint.'}
                  </p>
                )}
              </div>

              {health.meta?.requestId ? (
                <div className="text-[11px] font-mono text-fg-dim truncate">
                  req:{' '}
                  <span className="ltr-pin text-fg-muted">{health.meta.requestId}</span>
                </div>
              ) : null}

              <div className="pt-2.5 border-t border-border space-y-2">
                <label className="flex items-center gap-1.5 text-[11px] text-fg-dim">
                  <Globe className="w-3 h-3" strokeWidth={1.5} />
                  API base URL override
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={baseUrlInput}
                    onChange={(e) => setBaseUrlInput(e.target.value)}
                    placeholder="Same-origin (default)"
                    className="ltr-pin flex-1 px-2.5 py-1.5 text-[11px] font-mono rounded-md bg-bg border border-border text-fg placeholder:text-fg-dim focus:border-info"
                  />
                  <Button size="xs" variant="secondary" onClick={saveBaseUrl}>
                    Apply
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
