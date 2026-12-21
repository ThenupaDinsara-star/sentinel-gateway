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
        ? 'bg-info animate-pulse'
        : health.status === 'degraded'
          ? 'bg-hold'
          : 'bg-block';

  const statusText =
    health.status === 'ok'
      ? onlineLabel
      : health.status === 'loading'
        ? 'Checking...'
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
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-elevated border border-border hover:border-border-strong text-[11px] font-medium transition-colors"
      >
        <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
        <span className="hidden sm:inline text-fg">{statusText}</span>
        <span className="ltr-pin font-mono text-fg-muted tabular-nums">
          {health.meta ? `${health.meta.elapsedMs.toFixed(0)}ms` : '--'}
        </span>
      </button>

      {open ? (
        <div className="absolute end-0 mt-2 w-80 bg-surface border border-border-strong rounded-lg shadow-2xl z-50 overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              {health.status === 'ok' ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-pass" strokeWidth={1.5} />
              ) : health.status === 'degraded' ? (
                <AlertTriangle className="w-3.5 h-3.5 text-hold" strokeWidth={1.5} />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-block" strokeWidth={1.5} />
              )}
              <span className="text-xs font-semibold text-fg">Edge Gateway Telemetry</span>
            </div>
            <Button variant="ghost" size="xs" onClick={onRefresh} aria-label="Ping health">
              <RefreshCw className="w-3 h-3" strokeWidth={1.5} />
            </Button>
          </div>

          <div className="p-3.5 space-y-3">
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="bg-elevated rounded-md px-2.5 py-1.5 border border-border">
                <div className="text-fg-dim text-[10px] font-mono uppercase">HTTP Status</div>
                <div className="ltr-pin font-mono text-fg tabular-nums">
                  {health.meta?.status ?? '--'}
                </div>
              </div>
              <div className="bg-elevated rounded-md px-2.5 py-1.5 border border-border">
                <div className="text-fg-dim text-[10px] font-mono uppercase">Spec</div>
                <div className="ltr-pin font-mono text-fg">{health.spec ?? '--'}</div>
              </div>
            </div>

            <div>
              <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-fg-dim mb-1.5">
                <Activity className="w-3 h-3" strokeWidth={1.5} />
                Server-Timing Waterfall
              </div>
              {health.meta && health.meta.serverTiming.length > 0 ? (
                <div className="space-y-1.5">
                  {health.meta.serverTiming.map((t) => (
                    <div key={t.name} className="space-y-0.5">
                      <div className="flex justify-between text-[10px] font-mono">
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
                  <div className="flex justify-between text-[10px] font-mono pt-1 border-t border-border">
                    <span className="text-fg-dim">client_rtt</span>
                    <span className="ltr-pin text-fg tabular-nums">{totalDur.toFixed(2)} ms</span>
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-fg-dim">
                  {health.error || 'No Server-Timing header exposed by endpoint.'}
                </p>
              )}
            </div>

            {health.meta?.requestId ? (
              <div className="text-[10px] font-mono text-fg-dim">
                X-Request-Id:{' '}
                <span className="ltr-pin text-fg-muted">{health.meta.requestId}</span>
              </div>
            ) : null}

            <div className="pt-2 border-t border-border space-y-1.5">
              <label className="flex items-center gap-1.5 text-[10px] font-mono uppercase text-fg-dim">
                <Globe className="w-3 h-3" strokeWidth={1.5} />
                API Base URL Override
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={baseUrlInput}
                  onChange={(e) => setBaseUrlInput(e.target.value)}
                  placeholder="Same-origin (default)"
                  className="ltr-pin flex-1 px-2 py-1 text-[11px] font-mono rounded-md bg-bg border border-border text-fg placeholder:text-fg-dim focus:outline-none focus:border-info"
                />
                <Button size="xs" variant="secondary" onClick={saveBaseUrl}>
                  Apply
                </Button>
              </div>
              <p className="text-[10px] text-fg-dim leading-snug">
                Leave blank on <span className="ltr-pin font-mono">*.workers.dev</span> for same-origin calls.
              </p>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
