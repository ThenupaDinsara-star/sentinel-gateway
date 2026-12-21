# `@sentinel/sdk`

Zero-dependency TypeScript/ESM client SDK for the Sentinel Gateway edge clearinghouse. Built strictly on standard Web APIs (`fetch`, `Headers`, `URLSearchParams`, `TextDecoder`, `FormData`), so it works in Cloudflare Workers, Node.js 18+, Deno, Bun, and modern browsers.

## Install / Import

Workspace import inside `sentinel-gateway`:

```ts
import { SentinelClient, SentinelApiError } from '@sentinel/sdk';
```

## Quick Start

```ts
import { SentinelClient, SentinelApiError } from '@sentinel/sdk';

const client = new SentinelClient({
  baseUrl: 'https://sentinel-gateway.acrn-vault.workers.dev',
  // Optional: tenant API key sent as Authorization: Bearer <apiKey>
  // apiKey: process.env.SENTINEL_API_KEY,
  // Optional: RFC 4122 UUID tenant scope sent as X-Tenant-Id and query/body param
  // tenantId: '00000000-0000-4000-8000-000000000001',
});

const health = await client.health();
console.log(health.status, health.spec);
```

## FMC 46 CFR Part 541 Scan & Auto-Clear

```ts
const scan = await client.scanFmc541(
  {
    invoice: {
      invoice_number: 'DND-SYN-2026-0001',
      issuer_role: 'ocean_carrier',
      billed_party_role: 'consignee',
      shipment_direction: 'import',
      charge_type: 'detention',
      currency: 'USD',
      total_amount_due: 2400,
    },
  },
  { idempotencyKey: 'scan-dnd-0001' }
);

console.log(scan.run_id, scan.verdict, scan.voidable);
console.log('Offline certificate:', client.getCertificateUrl(scan.run_id));
```

## PINT AE v1.0.5 Validation (with `C < 0.88` Kill-Switch)

```ts
const res = await client.validate({
  minConfidence: 0.96,
  document: {
    docType: 'PINT_AE_INVOICE',
    invoiceNumber: 'INV-SYN-2026-0005',
    issueDate: '2026-12-01',
    dueDate: '2026-12-31',
    typeCode: '380',
    currency: 'AED',
    sellerName: 'Al Noor Trading LLC (Synthetic)',
    sellerTrn15: '100000000000001',
    buyerName: 'Emirates Logistics Co (Synthetic)',
    buyerTrn15: '100000000000002',
    lines: [
      {
        description: 'Synthetic freight consulting services',
        quantity: 1,
        unitPrice: 1000,
        lineTotal: 1000,
        vatRate: 5,
        vatCategory: 'S',
      },
    ],
    netTotal: 1000,
    vatTotal: 50,
    grossTotal: 1050,
  },
});

if (res.status === 'HUMAN_REVIEW_REQUIRED') {
  console.log('Held by kill-switch:', res.reason);
} else {
  console.log(res.status, res.sha256_manifest);
}
```

## Streaming Autonomous Agent Events (SSE)

```ts
for await (const event of client.streamAgent({
  packId: 'fmc541',
  invoice: { invoice_number: 'DND-SYN-2026-0002', total_amount_due: 1500 },
})) {
  console.log(event.step, event.type, event.data);
}
```

## A2A v1.0 Discovery & Messaging

```ts
const card = await client.getAgentCard();
console.log(card.protocolVersion, card.signatureScheme, card.cardSha256);

const rpc = await client.a2aSendMessage({
  id: 'msg-1',
  message: {
    role: 'user',
    parts: [
      {
        kind: 'data',
        data: {
          packId: 'fmc541',
          invoice: { invoice_number: 'DND-SYN-2026-0003', total_amount_due: 900 },
        },
      },
    ],
  },
});
console.log(rpc.result);
```

## Error Handling

Non-2xx responses (and JSON-RPC errors from `a2aSendMessage`) throw `SentinelApiError`:

```ts
try {
  await client.listAudit();
} catch (err) {
  if (err instanceof SentinelApiError) {
    console.error(err.status, err.code, err.requestId, err.message);
  }
}
```

## Notice

Automated invoice verification, cryptographic archiving, and factual draft generation only — not legal advice, not a bank, not a customs broker, and not an FTA-accredited ASP.
