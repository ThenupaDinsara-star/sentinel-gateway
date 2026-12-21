# Sentinel Gateway — Cloudflare Email Routing Forwarder

Ready-to-deploy Cloudflare Email Routing Worker template that parses incoming emails and forwards them to Sentinel Gateway's `POST /v1/ingest/email` endpoint with Web Crypto HMAC-SHA256 signing.

## Exact Signing Contract

Matches `apps/worker/src/clearing.ts` (`POST /v1/ingest/email`):

- HTTP header: `X-Ingest-Signature: sha256=<lowercase-hex-hmac-sha256(INGEST_WEBHOOK_SECRET, rawBody)>`
- Deduplication key: `message_id` (extracted from `Message-ID` header with angle brackets stripped, or generated UUID fallback)
- Optional fields forwarded: `from`, `to`, `subject`, `text`, `received_at`, `tenant_id` (validated RFC 4122 UUID), and `attachments` metadata (`filename`, `contentType`, `size`, optional `contentBase64` when raw message <= 256 KiB).

## Setup

1. Ensure Sentinel Gateway has `INGEST_WEBHOOK_SECRET` configured.
2. Deploy this template from `templates/email-forwarder/`:

```bash
wrangler secret put INGEST_WEBHOOK_SECRET
# Optional: scope forwarded messages to a tenant UUID
wrangler secret put SENTINEL_TENANT_ID
wrangler deploy
```

3. In the Cloudflare Dashboard, open **Email → Email Routing → Routing Rules**, and bind your intake address (for example `invoices@your-domain.example`) to the `sentinel-email-forwarder` Worker.

## Type Check

```bash
npx tsc --noEmit --strict src/index.ts
```

## Notes

- Zero runtime dependencies (pure Web Crypto + Web Streams APIs).
- Rejects messages via `message.setReject(...)` when `INGEST_WEBHOOK_SECRET` is missing or when `/v1/ingest/email` returns a non-2xx status.
- Never commit real secrets into `wrangler.jsonc`.
