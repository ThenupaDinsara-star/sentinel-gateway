export interface TimingMetric {
  name: string;
  durMs: number;
  desc?: string;
}

export interface ApiMeta {
  status: number;
  ok: boolean;
  elapsedMs: number;
  requestId: string | null;
  serverTiming: TimingMetric[];
  headers: Record<string, string>;
}

export interface ApiResponse<T = Record<string, unknown>> {
  data: T;
  meta: ApiMeta;
  error?: string;
}

const STORAGE_KEY_BASE = 'sentinel_api_base_url';
const STORAGE_KEY_TENANT = 'sentinel_tenant_id';

export function getApiBaseUrl(): string {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY_BASE);
    if (saved && saved.trim()) {
      return saved.trim().replace(/\/+$/, '');
    }
  } catch {
    // Ignore storage errors in sandboxed iframes
  }
  return '';
}

export function setApiBaseUrl(url: string): void {
  try {
    const clean = url.trim().replace(/\/+$/, '');
    if (!clean) {
      window.localStorage.removeItem(STORAGE_KEY_BASE);
    } else {
      window.localStorage.setItem(STORAGE_KEY_BASE, clean);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getSavedTenantId(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY_TENANT) || '';
  } catch {
    return '';
  }
}

export function setSavedTenantId(id: string): void {
  try {
    if (!id.trim()) window.localStorage.removeItem(STORAGE_KEY_TENANT);
    else window.localStorage.setItem(STORAGE_KEY_TENANT, id.trim());
  } catch {
    // Ignore
  }
}

export function resolveApiUrl(path: string): string {
  const base = getApiBaseUrl();
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalized}`;
}

export function parseServerTiming(headerValue: string | null): TimingMetric[] {
  if (!headerValue) return [];
  const metrics: TimingMetric[] = [];
  for (const part of headerValue.split(',')) {
    const segments = part.split(';').map((s) => s.trim()).filter(Boolean);
    if (segments.length === 0) continue;
    const name = segments[0];
    let durMs = 0;
    let desc: string | undefined;
    for (const seg of segments.slice(1)) {
      const [k, v] = seg.split('=');
      if (k === 'dur' && v !== undefined) {
        const parsed = Number(v);
        if (Number.isFinite(parsed)) durMs = parsed;
      } else if (k === 'desc' && v !== undefined) {
        desc = v.replace(/^"|"$/g, '');
      }
    }
    metrics.push({ name, durMs, ...(desc ? { desc } : {}) });
  }
  return metrics;
}

export function randomIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
}

function extractHeaders(res: Response): Record<string, string> {
  const interesting = [
    'server-timing',
    'x-request-id',
    'x-sentinel-firewall',
    'x-sentinel-injection-blocked',
    'x-sentinel-spec',
    'x-sentinel-stateless',
    'mcp-protocol-version',
    'x-a2a-protocol-version',
    'www-authenticate',
    'payment-required',
    'payment-receipt',
    'content-type',
  ];
  const out: Record<string, string> = {};
  for (const k of interesting) {
    const v = res.headers.get(k);
    if (v !== null) out[k] = v;
  }
  return out;
}

export async function apiRequest<T = Record<string, unknown>>(
  path: string,
  init: RequestInit = {}
): Promise<ApiResponse<T>> {
  const t0 = performance.now();
  const url = resolveApiUrl(path);
  try {
    const res = await fetch(url, init);
    const elapsedMs = Number((performance.now() - t0).toFixed(2));
    const ct = res.headers.get('content-type') || '';
    let data: unknown;
    if (ct.includes('application/json')) {
      data = await res.json();
    } else {
      data = { text: await res.text() };
    }
    const headers = extractHeaders(res);
    const meta: ApiMeta = {
      status: res.status,
      ok: res.ok,
      elapsedMs,
      requestId: res.headers.get('x-request-id'),
      serverTiming: parseServerTiming(res.headers.get('server-timing')),
      headers,
    };
    if (!res.ok) {
      const rec = data as Record<string, unknown>;
      const errMsg =
        typeof rec?.error === 'string'
          ? rec.error
          : typeof rec?.error === 'object' && rec.error && typeof (rec.error as Record<string, unknown>).message === 'string'
            ? String((rec.error as Record<string, unknown>).message)
            : `HTTP ${res.status}`;
      return { data: data as T, meta, error: errMsg };
    }
    return { data: data as T, meta };
  } catch (err) {
    const elapsedMs = Number((performance.now() - t0).toFixed(2));
    const message = err instanceof Error ? err.message : 'Network error';
    return {
      data: {} as T,
      meta: {
        status: 0,
        ok: false,
        elapsedMs,
        requestId: null,
        serverTiming: [],
        headers: {},
      },
      error: message,
    };
  }
}

export async function postJson<T = Record<string, unknown>>(
  path: string,
  body: unknown,
  extraHeaders: Record<string, string> = {}
): Promise<ApiResponse<T>> {
  return apiRequest<T>(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
}

export interface AgentSseEvent {
  type: string;
  taskId: string;
  step: number;
  timestamp: string;
  data: Record<string, unknown>;
  receivedAtMs: number;
}

export async function streamAgentRun(
  body: Record<string, unknown>,
  onEvent: (ev: AgentSseEvent) => void,
  signal?: AbortSignal
): Promise<{ ok: boolean; status: number; error?: string; requestId?: string | null }> {
  const url = resolveApiUrl('/v1/agent/run?stream=true');
  const startMs = performance.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({ ...body, stream: true }),
      signal,
    });
    const requestId = res.headers.get('x-request-id');
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const j = (await res.json()) as Record<string, unknown>;
        if (typeof j.error === 'string') msg = j.error;
      } catch {
        // Ignore parse failure
      }
      return { ok: false, status: res.status, error: msg, requestId };
    }
    const ct = res.headers.get('content-type') || '';
    if (!res.body || ct.includes('application/json')) {
      const json = (await res.json()) as Record<string, unknown>;
      onEvent({
        type: 'agent.complete',
        taskId: String(json.taskId ?? 'run'),
        step: Number(json.stepsExecuted ?? 0),
        timestamp: new Date().toISOString(),
        data: json,
        receivedAtMs: Number((performance.now() - startMs).toFixed(1)),
      });
      return { ok: true, status: res.status, requestId };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const flushFrame = (frame: string) => {
      const lines = frame.split(/\r?\n/);
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length === 0) return;
      const raw = dataLines.join('\n');
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        onEvent({
          type: String(parsed.type ?? eventName),
          taskId: String(parsed.taskId ?? ''),
          step: Number(parsed.step ?? 0),
          timestamp: String(parsed.timestamp ?? new Date().toISOString()),
          data: (parsed.data as Record<string, unknown>) ?? parsed,
          receivedAtMs: Number((performance.now() - startMs).toFixed(1)),
        });
      } catch {
        onEvent({
          type: eventName,
          taskId: '',
          step: 0,
          timestamp: new Date().toISOString(),
          data: { raw },
          receivedAtMs: Number((performance.now() - startMs).toFixed(1)),
        });
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() || '';
      for (const part of parts) {
        if (part.trim()) flushFrame(part);
      }
    }
    if (buffer.trim()) flushFrame(buffer);
    return { ok: true, status: res.status, requestId };
  } catch (err) {
    if (signal?.aborted) {
      return { ok: false, status: 0, error: 'Stream aborted by user' };
    }
    return { ok: false, status: 0, error: err instanceof Error ? err.message : 'SSE network error' };
  }
}

export async function sha256HexClient(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
