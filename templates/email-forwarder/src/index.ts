/**
 * Cloudflare Email Routing Worker template for Sentinel Gateway.
 *
 * Parses inbound email metadata (`from`, `subject`, `message_id`, text body,
 * and optional attachment metadata), signs the exact raw JSON body with
 * Web Crypto HMAC-SHA256 using `env.INGEST_WEBHOOK_SECRET`, and POSTs it to
 * Sentinel Gateway `POST /v1/ingest/email`.
 *
 * Signature contract (matches `apps/worker/src/clearing.ts`):
 *   Header: `X-Ingest-Signature: sha256=<lowercase-hex-hmac-sha256(secret, rawBody)>`
 */

export interface ForwarderEnv {
  INGEST_WEBHOOK_SECRET: string;
  SENTINEL_INGEST_URL?: string;
  SENTINEL_TENANT_ID?: string;
  MAX_RAW_EMAIL_BYTES?: string;
}

export interface EmailAttachmentMetadata {
  filename: string;
  contentType: string;
  size: number;
  contentBase64?: string;
}

export interface IngestEmailPayload {
  message_id: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  received_at: string;
  tenant_id?: string;
  attachments?: EmailAttachmentMetadata[];
  invoice?: Record<string, unknown>;
}

/** Minimal Cloudflare Email Routing `ForwardableEmailMessage` contract. */
export interface ForwardableEmailMessage {
  readonly from: string;
  readonly to: string;
  readonly headers: Headers;
  readonly raw: ReadableStream<Uint8Array>;
  readonly rawSize: number;
  setReject(reason: string): void;
  forward(rcptTo: string, headers?: Headers): Promise<void>;
}

const DEFAULT_INGEST_URL = 'https://sentinel-gateway.acrn-vault.workers.dev/v1/ingest/email';
const DEFAULT_MAX_RAW_EMAIL_BYTES = 1_048_576; // 1 MiB
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Computes lowercase hex HMAC-SHA256 over the exact UTF-8 `rawBody` string.
 */
export async function signIngestPayload(secret: string, rawBody: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  return `sha256=${bytesToHex(new Uint8Array(sig))}`;
}

async function readStreamBounded(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      if (remaining <= 0) break;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (total >= maxBytes) break;
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function extractBodyText(rawMime: string): string {
  const headerSplit = rawMime.match(/\r?\n\r?\n/);
  if (!headerSplit || headerSplit.index === undefined) {
    return rawMime.trim().slice(0, 65_536);
  }
  return rawMime.slice(headerSplit.index + headerSplit[0].length).trim().slice(0, 65_536);
}

function extractAttachmentMetadata(rawBytes: Uint8Array, rawMime: string): EmailAttachmentMetadata[] {
  const contentType = rawMime.match(/^content-type:\s*([^\r\n]+)/im)?.[1]?.trim() ?? '';
  const filenameMatch = rawMime.match(/filename="?([^";\r\n]+)"?/i);
  if (!filenameMatch) {
    return [];
  }
  const filename = filenameMatch[1].trim();
  const safeContentType = contentType.split(';')[0]?.trim() || 'application/octet-stream';
  const entry: EmailAttachmentMetadata = {
    filename,
    contentType: safeContentType,
    size: rawBytes.byteLength,
  };
  // Include base64 content only for compact messages (<= 256 KiB).
  if (rawBytes.byteLength <= 262_144) {
    entry.contentBase64 = bytesToBase64(rawBytes);
  }
  return [entry];
}

function resolveMessageId(message: ForwardableEmailMessage): string {
  const headerId = message.headers.get('message-id')?.trim();
  if (headerId) {
    return headerId.replace(/^<|>$/g, '');
  }
  return `cf-email-${crypto.randomUUID()}`;
}

export function buildIngestPayload(
  message: ForwardableEmailMessage,
  rawBytes: Uint8Array,
  env: ForwarderEnv
): IngestEmailPayload {
  const rawMime = new TextDecoder('utf-8', { fatal: false }).decode(rawBytes);
  const subject = message.headers.get('subject')?.trim() ?? '(No subject)';
  const text = extractBodyText(rawMime);
  const attachments = extractAttachmentMetadata(rawBytes, rawMime);
  const tenantRaw = env.SENTINEL_TENANT_ID?.trim();

  const payload: IngestEmailPayload = {
    message_id: resolveMessageId(message),
    from: message.from,
    to: message.to,
    subject,
    text,
    received_at: new Date().toISOString(),
  };

  if (tenantRaw && UUID_RE.test(tenantRaw)) {
    payload.tenant_id = tenantRaw.toLowerCase();
  }
  if (attachments.length > 0) {
    payload.attachments = attachments;
  }

  return payload;
}

export async function forwardEmailToSentinel(
  message: ForwardableEmailMessage,
  env: ForwarderEnv,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const secret = env.INGEST_WEBHOOK_SECRET?.trim();
  if (!secret) {
    throw new Error('INGEST_WEBHOOK_SECRET is not configured.');
  }

  const maxRawBytesRaw = Number(env.MAX_RAW_EMAIL_BYTES ?? DEFAULT_MAX_RAW_EMAIL_BYTES);
  const maxRawBytes =
    Number.isFinite(maxRawBytesRaw) && maxRawBytesRaw > 0
      ? Math.min(Math.trunc(maxRawBytesRaw), 10_485_760)
      : DEFAULT_MAX_RAW_EMAIL_BYTES;

  const rawBytes = await readStreamBounded(message.raw, maxRawBytes);
  const payload = buildIngestPayload(message, rawBytes, env);
  const rawBody = JSON.stringify(payload);
  const signature = await signIngestPayload(secret, rawBody);
  const ingestUrl = env.SENTINEL_INGEST_URL?.trim() || DEFAULT_INGEST_URL;

  return fetchImpl(ingestUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Ingest-Signature': signature,
    },
    body: rawBody,
  });
}

export default {
  async email(message: ForwardableEmailMessage, env: ForwarderEnv): Promise<void> {
    try {
      const response = await forwardEmailToSentinel(message, env);
      if (!response.ok) {
        const reason = `Sentinel ingest rejected message (HTTP ${response.status}).`;
        console.error(reason);
        message.setReject(reason);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Email forwarding failure.';
      console.error('Sentinel email forwarder error:', msg);
      message.setReject('Unable to forward message to Sentinel Gateway.');
    }
  },
};
