import { Hono, type Context } from 'hono';

export interface ResendIngestEnv {
  RESEND_API_KEY?: string;
  RESEND_WEBHOOK_SECRET?: string;
  INGEST_WEBHOOK_SECRET?: string;
  RESEND_FROM_EMAIL?: string;
  FOUNDER_FALLBACK_EMAIL?: string;
  PUBLIC_BASE_URL?: string;
}

type ExecCtx = { waitUntil(promise: Promise<unknown>): void };

export type InternalDispatcher = (
  req: Request,
  env: ResendIngestEnv,
  ctx?: ExecCtx
) => Promise<Response>;

interface ResendReceivedEvent {
  type: string;
  data?: {
    email_id?: string;
    from?: string;
    to?: string[];
    subject?: string;
    message_id?: string;
  };
}

interface ResendReceivedDetail {
  text?: string;
  html?: string;
  subject?: string;
  from?: string;
  message_id?: string;
}

interface ResendAttachmentItem {
  id: string;
  filename?: string;
  content_type?: string;
  size?: number;
  download_url?: string;
}

interface InternalIngestResult {
  ok?: boolean;
  run_id?: string;
  verdict?: string;
  voidable?: boolean;
  total_exposure?: number;
  findings_count?: number;
  auto_reply_draft?: {
    subject?: string;
    body?: string;
    disclaimer?: string;
  };
}

const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
const SVIX_TOLERANCE_SEC = 300;
const DEFAULT_BASE_URL = 'https://sentinel-gateway.acrn-vault.workers.dev';
const processedSvixIds = new Set<string>();

function utf8ToArrayBuffer(str: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(str);
  const buf = new ArrayBuffer(encoded.byteLength);
  new Uint8Array(buf).set(encoded);
  return buf;
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const view = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) view[i] = bin.charCodeAt(i);
  return buf;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacSha256Hex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    utf8ToArrayBuffer(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, utf8ToArrayBuffer(body));
  return bytesToHex(new Uint8Array(sig));
}

export async function verifyResendSvixSignature(
  rawBody: string,
  headers: Headers,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<boolean> {
  const svixId = headers.get('svix-id');
  const svixTs = headers.get('svix-timestamp');
  const svixSig = headers.get('svix-signature');
  if (!svixId || !svixTs || !svixSig || !secret) return false;

  const tsNum = Number(svixTs);
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > SVIX_TOLERANCE_SEC) return false;

  const keyB64 = secret.startsWith('whsec_') ? secret.slice(6) : secret;
  let keyBuf: ArrayBuffer;
  try {
    keyBuf = base64ToArrayBuffer(keyB64);
  } catch {
    return false;
  }

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBuf,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    utf8ToArrayBuffer(`${svixId}.${svixTs}.${rawBody}`)
  );
  const expected = bytesToBase64(new Uint8Array(sigBuf));

  for (const token of svixSig.trim().split(/\s+/)) {
    const [ver, sig] = token.split(',', 2);
    if (ver === 'v1' && sig && timingSafeEqualStr(expected, sig)) return true;
  }
  return false;
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

async function fetchReceivedEmailText(emailId: string, apiKey: string): Promise<ResendReceivedDetail> {
  const res = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) return {};
  return (await res.json()) as ResendReceivedDetail;
}

async function fetchAttachmentTextInMemory(emailId: string, apiKey: string): Promise<string> {
  const listRes = await fetch(
    `https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}/attachments`,
    { headers: { Authorization: `Bearer ${apiKey}` } }
  );
  if (!listRes.ok) return '';

  const list = (await listRes.json()) as { data?: ResendAttachmentItem[] };
  const target = (list.data ?? []).find((a) => {
    const name = (a.filename ?? '').toLowerCase();
    const ct = (a.content_type ?? '').toLowerCase();
    return /\.(xml|txt|json|csv|pdf)$/.test(name) || ct.includes('xml') || ct.includes('text') || ct.includes('pdf');
  });
  if (!target?.download_url) return '';
  if (target.size && target.size > MAX_ATTACHMENT_BYTES) return '';

  const fileRes = await fetch(target.download_url);
  if (!fileRes.ok) return '';
  const len = Number(fileRes.headers.get('content-length') ?? '0');
  if (len > MAX_ATTACHMENT_BYTES) return '';

  const buf = await fileRes.arrayBuffer();
  if (buf.byteLength > MAX_ATTACHMENT_BYTES) return '';

  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  return decoded.slice(0, 200_000);
}

function buildTrojanReplyBody(result: InternalIngestResult, baseUrl: string, sender: string, rawText = ""): string {
  const runId = result.run_id ?? 'unknown';
  const proofUrl = `${baseUrl}/v1/runs/${runId}/certificate.html`;
  const activateUrl = `${baseUrl}/void?activate=80_20&ref=${runId}`;
  const parseUsdFallback=(t:string)=>{const m=t.match(/total(?:\s+due|\s+amount)?\s*[:=-]?\s*(?:usd|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);if(m)return Number(m[1].replace(/,/g,""));let sum=0;for(const x of t.matchAll(/(?:detention|demurrage|per\s*diem)(?:\s+charge)?\s*[:=-]?\s*(?:usd|\$)\s*([\d,]+(?:\.\d{1,2})?)/gi))sum+=Number(x[1].replace(/,/g,""));return sum;}; const exposure = Number(result.total_exposure ?? 0) > 0 ? Number(result.total_exposure ?? 0) : parseUsdFallback(rawText);
  const findings = Number(result.findings_count ?? 0);

  return [
    ...(exposure > 0 ? [
      `Hi,`,
      "",
      `I ran a deterministic 46 CFR Part 541 / UAE PINT AE v1.0.5 pre-check on your invoice and flagged ${findings} potential billing defect(s) representing $${exposure.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD in voidable exposure.`,
      "",
      `Under 46 CFR Part 541, detention and demurrage invoices missing mandatory statutory elements are generally non-enforceable as billed until corrected.`,
      "",
      `Verification record (zero-PII proof): ${proofUrl}`,
      "",
      `Terms if you want us to pursue recovery:`,
      `- Upfront fee: $0`,
      `- If the charge is not reduced or voided: $0 owed`,
      `- If recovered or voided: you keep 80% of confirmed savings (20% applies only on confirmed recovery)`,
      "",
      `Reply "ACTIVATE" to proceed on this invoice, or "STOP" if you do not want follow-up.`,
      "",
      `Sentinel Gateway`,
      `Factual statutory pre-check - not legal advice; review before sending.`
    ] : [
      `Hi,`,
      "",
      `I ran a deterministic 46 CFR Part 541 pre-check on your message and flagged ${findings} missing or incomplete statutory billing field(s). No itemized detention or demurrage dollar amount was included in the text provided, so exact recoverable exposure cannot be calculated yet.`,
      "",
      `Verification record (zero-PII proof): ${proofUrl}`,
      "",
      `Reply to this email with the original carrier PDF or itemized bill attached. We will calculate the exact voidable amount free - and if money is recoverable, our terms are $0 upfront (you keep 80% of confirmed savings and owe nothing unless recovered).`,
      "",
      `Sentinel Gateway`,
      `Factual statutory pre-check - not legal advice; review before sending.`
    ]),
  ]
    .filter(Boolean)
    .join('\n');
}

async function processResendEmail(
  event: NonNullable<ResendReceivedEvent['data']>,
  env: ResendIngestEnv,
  dispatchInternal: InternalDispatcher,
  execCtx?: ExecCtx
): Promise<void> {
  const emailId = event.email_id;
  const apiKey = env.RESEND_API_KEY?.trim();
  const ingestSecret = env.INGEST_WEBHOOK_SECRET?.trim();
  if (!emailId || !apiKey || !ingestSecret) {
    console.error('Resend ingest missing required secrets (RESEND_API_KEY or INGEST_WEBHOOK_SECRET)');
    return;
  }

  const [detail, attachmentText] = await Promise.all([
    fetchReceivedEmailText(emailId, apiKey),
    fetchAttachmentTextInMemory(emailId, apiKey),
  ]);

  const sender = event.from ?? detail.from ?? 'unknown@sender';
  const subject = event.subject ?? detail.subject ?? 'Sentinel Forward-to-Void Audit';
  const emailBody = detail.text?.trim() || (detail.html ? stripHtml(detail.html) : '');
  const combinedText = [emailBody, attachmentText].filter(Boolean).join('\n\n').trim();
const topReplyLine = String(emailBody || "").split(/\r?\nOn .+ wrote:/i)[0].split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0 && !l.startsWith(">")) ?? "";
if (/^[\x22\x27]?(stop|unsubscribe|opt[\s-]?out)[\x22\x27]?[.!]*$/i.test(topReplyLine)) return c.json({ ok: true, action: "opted_out", sender });
if (/^(?:please\s+)?[\x22\x27]?activate[\x22\x27]?[.!]*$/i.test(topReplyLine)) {
  const actKey = env.RESEND_API_KEY?.trim();
  const actFrom = env.RESEND_FROM_EMAIL?.trim();
  const actHasDomain = Boolean(actFrom && actFrom.includes("@") && !actFrom.toLowerCase().includes("@resend.dev"));
  const actTo = actHasDomain ? sender : env.FOUNDER_FALLBACK_EMAIL?.trim();
  const actFounder = env.FOUNDER_FALLBACK_EMAIL?.trim();
  const actMsgId = event.message_id ?? detail.message_id;
  const actSubj = subject.toLowerCase().startsWith("re:") ? subject : `Re: ${subject}`;
  const actHdrs: Record<string, string> = {};
  if (actMsgId) { actHdrs["In-Reply-To"] = actMsgId; actHdrs["References"] = actMsgId; }
  const actBareFrom = actFrom?.match(/<([^>]+)>/)?.[1] ?? actFrom;
  if (actHasDomain && actBareFrom) actHdrs["List-Unsubscribe"] = `<mailto:${actBareFrom}?subject=STOP>`;
  const actText = ["Confirmed - your activation request is logged.", "", "If not already attached, reply with the original carrier PDF, bill of lading, or remittance notice. We will finalize the 46 CFR Part 541 dispute packet on our $0-upfront / 80-20 terms (you keep 80% of confirmed savings; $0 owed if nothing is reduced or voided).", "", "Sentinel Gateway", "Factual statutory pre-check - not legal advice; review before sending."].join("\n");
  if (actKey && actTo) {
    const actRes = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${actKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: actHasDomain && actFrom ? actFrom : "Sentinel Gateway <onboarding@resend.dev>", to: [actTo], ...(actHasDomain && actBareFrom ? { reply_to: actBareFrom } : actFounder ? { reply_to: actFounder } : {}), ...(actHasDomain && actFounder && actFounder !== actTo ? { bcc: [actFounder] } : {}), subject: actHasDomain ? actSubj : `[ACTIVATE: ${sender}] ${actSubj}`, text: actText, ...(Object.keys(actHdrs).length ? { headers: actHdrs } : {}) }) });
    if (!actRes.ok) return c.json({ ok: false, error: "Resend activate reply failed", status: actRes.status }, 502);
  }
  return c.json({ ok: true, action: "activate_confirmed", sender });
}
  if (!combinedText) return;

  const internalPayload = JSON.stringify({
    message_id: event.message_id ?? emailId,
    from: sender,
    subject,
    text: combinedText,
    rawText: combinedText,
  });

  const sigHex = await hmacSha256Hex(ingestSecret, internalPayload);
  const internalReq = new Request('https://internal.sentinel/v1/ingest/email', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-ingest-signature': `sha256=${sigHex}`,
    },
    body: internalPayload,
  });

  const internalRes = await dispatchInternal(internalReq, env, execCtx);
  if (!internalRes.ok) {
    console.error('Internal /v1/ingest/email rejected:', internalRes.status, await internalRes.text());
    return;
  }

  const result = (await internalRes.json()) as InternalIngestResult;
  const baseUrl = (env.PUBLIC_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/$/, '');
  const fromEmail = env.RESEND_FROM_EMAIL?.trim();
  const hasVerifiedDomain = Boolean(fromEmail && !fromEmail.includes('resend.dev'));
  const toRecipient = hasVerifiedDomain ? sender : env.FOUNDER_FALLBACK_EMAIL?.trim();
  if (!toRecipient) return;

  const replySubject =
    (subject.toLowerCase().startsWith("re:") ? subject : `Re: ${subject} (46 CFR Part 541 review)`);

  const headers: Record<string, string> = {};
  const msgId = event.message_id ?? detail.message_id;
  if (msgId) {
    if (msgId) { headers["In-Reply-To"] = msgId; headers["References"] = msgId; }
    headers['References'] = msgId;
  }

  const bareFrom = fromEmail?.match(/<([^>]+)>/)?.[1] ?? fromEmail;
if (hasVerifiedDomain && bareFrom) headers["List-Unsubscribe"] = `<mailto:${bareFrom}?subject=STOP>`;
const replyText = buildTrojanReplyBody(result, baseUrl, sender, combinedText);
const escHtml = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const replyHtml = replyText.split(/\n{2,}/).map((p) => `<p style="margin:0 0 12px 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111827;">${escHtml(p).replace(/(https:\/\/[^\s<]+)/g, `<a href="$1" style="color:#111827;text-decoration:underline;">$1</a>`).replace(/\n/g, `<br>`)}</p>`).join(``);
const sendRes = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `forward-to-void/${emailId}`,
    },
    body: JSON.stringify({
      from: hasVerifiedDomain ? fromEmail : 'Sentinel Gateway <onboarding@resend.dev>',
      to: [toRecipient], ...(hasVerifiedDomain && bareFrom ? { reply_to: bareFrom } : env.FOUNDER_FALLBACK_EMAIL?.trim() ? { reply_to: env.FOUNDER_FALLBACK_EMAIL.trim() } : {}),
      subject: replySubject,
      text: replyText, html: replyHtml,
      headers,
    }),
  });

  if (!sendRes.ok) {
    console.error('Resend threaded reply failed:', sendRes.status, await sendRes.text());
  }
}

function getOptionalExecCtx(c: Context): ExecCtx | undefined {
  try {
    return c.executionCtx;
  } catch {
    return undefined;
  }
}

export function createResendIngestRouter(dispatchInternal: InternalDispatcher) {
  const router = new Hono<{ Bindings: ResendIngestEnv }>();

  router.post('/api/ingest/email', async (c) => {
    const webhookSecret = c.env?.RESEND_WEBHOOK_SECRET?.trim() ?? '';
    if (!webhookSecret) {
      return c.json({ ok: false, error: 'RESEND_WEBHOOK_SECRET is not configured' }, 503);
    }

    const rawBody = await c.req.text();
    const valid = await verifyResendSvixSignature(rawBody, c.req.raw.headers, webhookSecret);
    if (!valid) {
      return c.json({ ok: false, error: 'Invalid Resend webhook signature' }, 401);
    }

    let event: ResendReceivedEvent;
    try {
      event = JSON.parse(rawBody) as ResendReceivedEvent;
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON payload' }, 400);
    }

    if (event.type !== 'email.received' || !event.data?.email_id) {
      return c.json({ ok: true, ignored: true }, 200);
    }

    const svixId = c.req.header('svix-id') ?? event.data.email_id;
    if (processedSvixIds.has(svixId)) {
      return c.json({ ok: true, duplicate: true }, 200);
    }
    processedSvixIds.add(svixId);
    if (processedSvixIds.size > 500) {
      const oldest = processedSvixIds.values().next().value;
      if (oldest) processedSvixIds.delete(oldest);
    }

    const execCtx = getOptionalExecCtx(c);
    const task = processResendEmail(event.data, c.env, dispatchInternal, execCtx).catch((err) => {
      console.error('Resend inbound processing failed:', err);
    });

    if (execCtx) {
      execCtx.waitUntil(task);
    } else {
      await task;
    }

    return c.json({ ok: true, accepted: true, email_id: event.data.email_id }, 200);
  });

  return router;
}
