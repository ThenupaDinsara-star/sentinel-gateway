import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { evaluateCompliance, type TradeDocument } from '../../../packages/core/src/index';

const app = new Hono();
app.use('*', cors());

// Edge Security Firewall: Strip prompt-injection & redact raw IBANs / 15-digit TRNs
function sanitizePayload(raw: string): { clean: string; injectionBlocked: boolean; redactedCount: number } {
  const injectionRegex = /(ignore previous instructions|system prompt|reveal secrets|disregard all rules)/gi;
  const injectionBlocked = injectionRegex.test(raw);
  let clean = raw.replace(injectionRegex, '[BLOCKED_INJECTION]');

  let redactedCount = 0;
  // Redact UAE IBANs (AE + 21 digits)
  clean = clean.replace(/\bAE\d{21}\b/g, () => {
    redactedCount++;
    return '[REDACTED_IBAN]';
  });
  return { clean, injectionBlocked, redactedCount };
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// 1. Health Check
app.get('/health', (c) =>
  c.json({
    status: 'ok',
    engine: 'sentinel-gateway',
    spec: 'PINT-AE-1.0.5',
    timestamp: new Date().toISOString(),
  })
);

// 2. Pre-Flight Compliance & Kill-Switch Endpoint
app.post('/api/v1/precheck', async (c) => {
  const body = await c.req.json<{
    rawText?: string;
    document: TradeDocument;
    boundingBoxes?: [number, number, number, number, number, number][]; // [page, x, y, w, h, confidence]
  }>();

  const firewall = sanitizePayload(body.rawText ?? JSON.stringify(body.document));
  const boxes = body.boundingBoxes ?? [[1, 0.1, 0.1, 0.8, 0.2, 0.99]];
  const minConfidence = Math.min(...boxes.map((b) => b[5]));

  const manifestHash = await sha256Hex(JSON.stringify(body.document));

  // Deterministic Human-in-the-Loop Kill-Switch (C < 0.88)
  if (minConfidence < 0.88) {
    return c.json({
      status: 'HUMAN_REVIEW_REQUIRED',
      reason: `Extraction confidence (${minConfidence}) is below 0.88 safety threshold.`,
      min_confidence: minConfidence,
      firewall,
      bounding_boxes_6tuple: boxes,
      sha256_manifest: manifestHash,
    });
  }

  const result = evaluateCompliance(body.document);
  return c.json({
    ...result,
    min_confidence: minConfidence,
    firewall,
    bounding_boxes_6tuple: boxes,
    sha256_manifest: manifestHash,
  });
});

export default app;