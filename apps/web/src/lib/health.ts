import { useCallback, useEffect, useRef, useState } from 'react';
import { parseServerTiming, type ApiMeta } from './api';

export interface HealthState {
  status: 'ok' | 'degraded' | 'offline' | 'loading';
  spec?: string;
  engine?: string;
  timestamp?: string;
  meta: ApiMeta | null;
  error?: string;
}

export const INITIAL_HEALTH_STATE: HealthState = {
  status: 'loading',
  meta: null,
};

export async function requestHealth(
  fetcher: typeof fetch = fetch,
  origin = window.location.origin,
  signal?: AbortSignal
): Promise<HealthState> {
  const startedAt = performance.now();
  try {
    const response = await fetcher(new URL('/health', origin).toString(), { signal });
    const elapsedMs = Number((performance.now() - startedAt).toFixed(2));
    const headers: Record<string, string> = {};
    for (const name of ['server-timing', 'x-request-id', 'x-sentinel-spec', 'content-type']) {
      const value = response.headers.get(name);
      if (value !== null) headers[name] = value;
    }

    let body: Record<string, unknown> = {};
    let bodyError: string | undefined;
    if ((response.headers.get('content-type') ?? '').includes('application/json')) {
      try {
        const value: unknown = await response.json();
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          body = value as Record<string, unknown>;
        } else {
          bodyError = 'Invalid /health response body';
        }
      } catch {
        bodyError = 'Invalid /health response body';
      }
    }

    const meta: ApiMeta = {
      status: response.status,
      ok: response.ok,
      elapsedMs,
      requestId: response.headers.get('x-request-id'),
      serverTiming: parseServerTiming(response.headers.get('server-timing')),
      headers,
    };

    if (response.status !== 200) {
      return { status: 'offline', meta, error: `HTTP ${response.status}` };
    }

    return {
      status: 'ok',
      spec: typeof body.spec === 'string' ? body.spec : undefined,
      engine: typeof body.engine === 'string' ? body.engine : undefined,
      timestamp: typeof body.timestamp === 'string' ? body.timestamp : undefined,
      meta,
      ...(bodyError ? { error: bodyError } : {}),
    };
  } catch (error) {
    return {
      status: 'offline',
      meta: {
        status: 0,
        ok: false,
        elapsedMs: Number((performance.now() - startedAt).toFixed(2)),
        requestId: null,
        serverTiming: [],
        headers: {},
      },
      error: error instanceof Error ? error.message : 'Health request failed',
    };
  }
}

export function useHealth() {
  const [health, setHealth] = useState<HealthState>(INITIAL_HEALTH_STATE);
  const generation = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);

  const pingHealth = useCallback(async () => {
    activeRequest.current?.abort();
    const requestGeneration = ++generation.current;
    const controller = new AbortController();
    activeRequest.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    setHealth(INITIAL_HEALTH_STATE);
    const nextState = await requestHealth(fetch, window.location.origin, controller.signal);
    window.clearTimeout(timeout);
    if (requestGeneration === generation.current) {
      activeRequest.current = null;
      setHealth(nextState);
    }
  }, []);

  useEffect(() => {
    void pingHealth();
    return () => {
      generation.current += 1;
      activeRequest.current?.abort();
    };
  }, [pingHealth]);

  return { health, pingHealth };
}
