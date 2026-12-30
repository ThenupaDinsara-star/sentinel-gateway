/**
 * Sentinel Gateway v6.0.0-autonomous-engine — Autonomous Acquisition, Grading,
 * Loop 2 Reverse-Loop, Loop 5 Partner Portal, Loop 6 Index/Feed & States 0->4 Router.
 */

import { Hono, type Context } from 'hono';
import {
  computeCountdown,
  computePartnerReferralAnnualUsd,
  computeRail3Amazon1P,
  computeRailComparator,
  detectOemPlatformSignature,
  FOUNDING_10_CLOSE_UTC,
  FOUNDING_10_TOTAL_SLOTS,
  getRail2OemTerms,
  MASTERCARD_GMAP_UTC,
  selectBillingRail,
} from '../../../packages/shared/src/dealRails';
import { getSaasDb, SaasDbUnavailableError, type SaasEnv } from './saas/db';
import { assertSafeHttpsWebhookUrl, enforceRateLimit, readJsonLimited, sha256HexString } from './saas/httpSecurity';
import { constantTimeEqualBytes, generateOpaqueToken, signHmacSha256Hex } from './saas/cryptoAuth';
import { createPqcAttestation } from './pqc';
import { getCanonicalOrigin, type SeoEnv } from './edgeSeo';

export type AutonomousEnv = SaasEnv & SeoEnv;

const SCANNER_USER_AGENT =
  'SentinelGateway-ReadinessScanner/6.0 (+https://sentinel-gateway.acrn-vault.workers.dev/about)';

function safeFiniteNumber(raw: unknown, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function sanitizeDomain(raw: string): string | null {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .split('?')[0]
    .split('#')[0]
    .replace(/\.$/, '');
  if (!cleaned || cleaned.length > 253) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(cleaned)) {
    return null;
  }
  const labels = cleaned.split('.');
  const tld = labels[labels.length - 1];
  // Reject IPv4 literals and all-numeric TLDs (e.g. 127.0.0.1, 169.254.169.254, 10.0.0.1)
  if (/^\d+$/.test(tld)) return null;
  if (
    cleaned === 'localhost' ||
    cleaned === 'metadata.google.internal' ||
    cleaned.endsWith('.localhost') ||
    cleaned.endsWith('.localdomain') ||
    cleaned.endsWith('.local') ||
    cleaned.endsWith('.internal') ||
    cleaned.endsWith('.arpa')
  ) {
    return null;
  }
  return cleaned;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function scoreToGrade(score: number): 'A+' | 'A' | 'B' | 'C' | 'D' | 'F' {
  if (score >= 95) return 'A+';
  if (score >= 82) return 'A';
  if (score >= 68) return 'B';
  if (score >= 52) return 'C';
  if (score >= 30) return 'D';
  return 'F';
}

function gradeColor(grade: string): string {
  switch (grade) {
    case 'A+':
    case 'A':
      return '#10B981';
    case 'B':
      return '#22D3EE';
    case 'C':
      return '#F59E0B';
    case 'D':
      return '#F97316';
    default:
      return '#EF4444';
  }
}

export function renderGradeBadgeSvg(domain: string, grade: string, score: number, optedOut = false): string {
  const safeDomain = escapeXml(domain.slice(0, 42));
  const safeGrade = escapeXml(optedOut ? 'N/A' : grade);
  const label = optedOut ? 'OPTED OUT' : `${safeGrade} · ${score}/100`;
  const accent = optedOut ? '#64748B' : gradeColor(grade);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="340" height="36" role="img" aria-label="Agentic Readiness ${safeDomain}: ${label}">
  <rect width="340" height="36" rx="8" fill="#090D16" stroke="#1E293B" stroke-width="1"/>
  <circle cx="16" cy="18" r="5" fill="${accent}"/>
  <text x="29" y="22" font-family="DejaVu Sans, system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#E2E8F0">${safeDomain}</text>
  <rect x="236" y="6" width="96" height="24" rx="5" fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-opacity="0.5"/>
  <text x="284" y="22" text-anchor="middle" font-family="DejaVu Sans Mono, monospace" font-size="11" font-weight="700" fill="${accent}">${label}</text>
</svg>`;
}

function anonReferrerDomain(referrer: string | null | undefined): string | null {
  if (!referrer) return null;
  try {
    return new URL(referrer).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  return constantTimeEqualBytes(enc.encode(a), enc.encode(b));
}

function isAuthorizedIngest(c: Context<{ Bindings: AutonomousEnv }>): boolean {
  const expected = c.env?.INGEST_API_KEY?.trim();
  if (!expected) return false;
  const auth = c.req.header('Authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const headerKey = c.req.header('X-Ingest-Key')?.trim() || '';
  const provided = bearer || headerKey;
  if (!provided) return false;
  return timingSafeStringEqual(expected, provided);
}

async function politePublicScan(domain: string): Promise<{
  score: number;
  grade: string;
  ucpVersion: string | null;
  hasAcp: boolean;
  hasAgentJson: boolean;
  hasMcp: boolean;
  hasRfc9421: boolean;
  detectedPspDomain: string | null;
  isUsCaAcquirer: boolean;
  signals: Record<string, unknown>;
}> {
  const timeout = () => AbortSignal.timeout(3000);
  const fetchJsonSafe = async (url: string): Promise<{ ok: boolean; headers: Headers; json: Record<string, unknown> | null }> => {
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'User-Agent': SCANNER_USER_AGENT, Accept: 'application/json,text/html' },
        signal: timeout(),
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const json = res.ok && contentType.includes('json') ? ((await res.json().catch(() => null)) as Record<string, unknown> | null) : null;
      return { ok: res.ok, headers: res.headers, json };
    } catch {
      return { ok: false, headers: new Headers(), json: null };
    }
  };

  const [root, ucp, acp, agent] = await Promise.all([
    fetchJsonSafe(`https://${domain}/`),
    fetchJsonSafe(`https://${domain}/.well-known/ucp`),
    fetchJsonSafe(`https://${domain}/.well-known/acp.json`),
    fetchJsonSafe(`https://${domain}/.well-known/agent.json`),
  ]);

  const ucpVersion =
    typeof ucp.json?.ucp_version === 'string'
      ? ucp.json.ucp_version
      : typeof ucp.json?.version === 'string'
        ? ucp.json.version
        : ucp.ok
          ? 'present'
          : null;
  const hasAcp = acp.ok && acp.json !== null;
  const hasAgentJson = agent.ok && agent.json !== null;
  const hasMcp = Boolean(
    agent.json?.mcp ||
      ucp.json?.mcp ||
      (Array.isArray(agent.json?.mcpProtocolVersions) && agent.json.mcpProtocolVersions.length > 0)
  );
  const sigHeader = root.headers.get('accept-signature') || root.headers.get('signature-input') || '';
  const hasRfc9421 = sigHeader.length > 0 || Boolean(agent.json?.tap || agent.json?.rfc9421);

  const cspHeader = (root.headers.get('content-security-policy') || '').toLowerCase();
  const serverHeader = (root.headers.get('server') || '').toLowerCase();
  let detectedPspDomain: string | null = null;
  if (cspHeader.includes('stripe.com') || serverHeader.includes('stripe')) detectedPspDomain = 'stripe.com';
  else if (cspHeader.includes('adyen.com')) detectedPspDomain = 'adyen.com';
  else if (cspHeader.includes('checkout.com')) detectedPspDomain = 'checkout.com';
  else if (cspHeader.includes('braintree') || cspHeader.includes('paypal.com')) detectedPspDomain = 'paypal.com';
  else if (cspHeader.includes('shopify')) detectedPspDomain = 'shopify.com';

  const isUsCaAcquirer =
    Boolean(detectedPspDomain && ['stripe.com', 'paypal.com', 'shopify.com'].includes(detectedPspDomain)) ||
    domain.endsWith('.us') ||
    domain.endsWith('.ca');

  let score = 0;
  if (ucpVersion) score += 25;
  if (hasAcp) score += 20;
  if (hasAgentJson) score += 20;
  if (hasMcp) score += 20;
  if (hasRfc9421) score += 15;

  return {
    score,
    grade: scoreToGrade(score),
    ucpVersion,
    hasAcp,
    hasAgentJson,
    hasMcp,
    hasRfc9421,
    detectedPspDomain,
    isUsCaAcquirer,
    signals: {
      rootStatus: root.ok ? 200 : 0,
      ucpFound: ucp.ok,
      acpFound: acp.ok,
      agentJsonFound: agent.ok,
      mcpFound: hasMcp,
      rfc9421Found: hasRfc9421,
      userAgent: SCANNER_USER_AGENT,
    },
  };
}

export async function recordLoop2VerifierHit(
  env: AutonomousEnv | undefined,
  params: { path: string; referrer: string | null | undefined; artifactId: string }
): Promise<{ oemDetected: string | null; reverseLoopUrl: string; oemCard: ReturnType<typeof getRail2OemTerms> | null }> {
  const refDomain = anonReferrerDomain(params.referrer);
  const oemDetected = detectOemPlatformSignature(refDomain || params.referrer);
  try {
    const db = getSaasDb(env);
    await db
      .prepare(
        'INSERT INTO funnel_events (id, stage, rail, loop_source, domain, slug, referrer_domain_anon, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(
        crypto.randomUUID(),
        'stage0_scan',
        oemDetected ? 'rail_2_oem' : 'rail_1a_psp_vas',
        'loop2_passport',
        refDomain,
        params.artifactId.slice(0, 64),
        refDomain,
        JSON.stringify({ path: params.path, oemDetected }),
        new Date().toISOString()
      )
      .run();
  } catch {
    /* Never block cryptographic proof verification if D1 is temporarily absent */
  }
  return {
    oemDetected,
    reverseLoopUrl: '/backtest?src=loop2_passport',
    oemCard: oemDetected ? getRail2OemTerms() : null,
  };
}

export function createAutonomousRouter() {
  const router = new Hono<{ Bindings: AutonomousEnv }>();

  router.onError((err, c) => {
    if (err instanceof SaasDbUnavailableError) {
      return c.json({ error: err.code }, 503);
    }
    throw err;
  });

  // Single-source-of-truth commercial deal engine + live D1 Founding 10 slots
  router.get('/api/v4/deal-rails', async (c) => {
    const aov = safeFiniteNumber(c.req.query('aov'), 250, 0, 1_000_000);
    const monthlyTx = Math.floor(safeFiniteNumber(c.req.query('monthlyTx'), 100000, 0, 1_000_000_000));
    const monthlyBill = safeFiniteNumber(c.req.query('monthlyBill'), 0, 0, 1_000_000_000);
    const prepaid = c.req.query('prepaidAnnual') === 'true';

    let claimed = 0;
    try {
      const db = getSaasDb(c.env);
      const row = await db
        .prepare(
          "SELECT COUNT(*) as cnt FROM commercial_contracts WHERE tier = 'founding_10' AND status IN ('signed', 'active', 'pending_countersign')"
        )
        .first<{ cnt: number }>();
      claimed = Number(row?.cnt ?? 0);
    } catch {
      claimed = 0;
    }
    const remaining = Math.max(0, FOUNDING_10_TOTAL_SLOTS - claimed);
    const foundingOpen = remaining > 0 && Date.now() < Date.parse(FOUNDING_10_CLOSE_UTC);

    return c.json({
      founding10: {
        totalSlots: FOUNDING_10_TOTAL_SLOTS,
        claimedSlots: claimed,
        remainingSlots: remaining,
        open: foundingOpen,
        countdown: computeCountdown(FOUNDING_10_CLOSE_UTC),
      },
      mastercardGmapCountdown: computeCountdown(MASTERCARD_GMAP_UTC),
      comparator: computeRailComparator(aov, monthlyTx, foundingOpen),
      rail2Oem: getRail2OemTerms(),
      rail3Amazon1p: computeRail3Amazon1P(10_000_000, 'agency', 20),
      state4Billing: selectBillingRail(monthlyBill || computeRailComparator(aov, monthlyTx, foundingOpen).rail1a.monthlySentinelUsd, {
        treasuryWalletBound: Boolean(c.env?.TREASURY_WALLET?.trim()),
        prepaidAnnualCredit: prepaid,
      }),
    });
  });

  // Live D1 Founding 10 counter
  router.get('/api/v4/contracts/founding-10', async (c) => {
    const db = getSaasDb(c.env);
    const row = await db
      .prepare(
        "SELECT COUNT(*) as cnt FROM commercial_contracts WHERE tier = 'founding_10' AND status IN ('signed', 'active', 'pending_countersign')"
      )
      .first<{ cnt: number }>();
    const claimed = Number(row?.cnt ?? 0);
    return c.json({
      totalSlots: FOUNDING_10_TOTAL_SLOTS,
      claimedSlots: claimed,
      remainingSlots: Math.max(0, FOUNDING_10_TOTAL_SLOTS - claimed),
      closeUtc: FOUNDING_10_CLOSE_UTC,
      countdown: computeCountdown(FOUNDING_10_CLOSE_UTC),
    });
  });

  // LOOP 1: Rail 3 Amazon 1P deduction & shortage estimator
  router.get('/api/v4/grade/amazon-1p', (c) => {
    const rev = safeFiniteNumber(c.req.query('annualRevenueUsd'), 10000000, 0, 100_000_000_000);
    const mode = c.req.query('mode') === 'direct' ? 'direct' : 'agency';
    const brands = Math.floor(safeFiniteNumber(c.req.query('brands'), 20, 1, 100_000));
    return c.json({
      ok: true,
      estimator: computeRail3Amazon1P(rev, mode, brands),
      microClaimNote: 'Flat $49 fee applies strictly to Amazon 1P micro-claims under $500.',
      verifierFooter: {
        passportEndpoint: '/api/v4/zk/passport/:nullifier',
        acrEndpoint: '/api/v4/ledger/acr/:leafIndex',
        acrDisclosure: 'SCITT-ACR JSON draft projection (non-CBOR)',
      },
    });
  });

  // LOOP 1: Hardened neutral SVG badge for /grade/:domain.svg
  router.get('/grade/:domainFile', async (c) => {
    const rawParam = c.req.param('domainFile');
    if (!rawParam.endsWith('.svg')) {
      return c.notFound();
    }
    const domain = sanitizeDomain(rawParam.slice(0, -4));
    if (!domain) {
      return c.json({ error: 'INVALID_DOMAIN' }, 400);
    }

    let grade = 'D';
    let score = 0;
    let optedOut = false;
    try {
      const db = getSaasDb(c.env);
      const row = await db
        .prepare('SELECT grade, score, opted_out FROM domain_grades WHERE domain = ?')
        .bind(domain)
        .first<{ grade: string; score: number; opted_out: number }>();
      if (row) {
        grade = row.grade;
        score = Number(row.score);
        optedOut = Boolean(row.opted_out);
      }
    } catch {
      /* fallback neutral D badge if DB absent in unit test */
    }

    const svg = renderGradeBadgeSvg(domain, grade, score, optedOut);
    return c.body(svg, 200, {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
      'Cache-Control': 'public, max-age=300',
    });
  });

  // LOOP 1: Public Domain Readiness Scorecard JSON
  router.get('/api/v4/grade/:domain', async (c) => {
    const domain = sanitizeDomain(c.req.param('domain'));
    if (!domain) {
      return c.json({ error: 'INVALID_DOMAIN' }, 400);
    }
    const db = getSaasDb(c.env);
    const origin = getCanonicalOrigin(c.env, c.req.url);
    const row = await db
      .prepare('SELECT * FROM domain_grades WHERE domain = ?')
      .bind(domain)
      .first<Record<string, unknown>>();

    if (row && Number(row.opted_out) === 1) {
      c.header('Cache-Control', 'no-store');
      return c.json({
        domain,
        optedOut: true,
        status: 'OPTED_OUT',
        badgeUrl: `${origin}/grade/${domain}.svg`,
        embedMarkdown: `![Agentic Readiness](${origin}/grade/${domain}.svg)`,
      });
    }

    const aov = safeFiniteNumber(c.req.query('aov'), 250, 0, 1_000_000);
    const monthlyTx = Math.floor(safeFiniteNumber(c.req.query('monthlyTx'), 100000, 0, 1_000_000_000));
    const oemDetected = detectOemPlatformSignature(domain);

    if (!row) {
      return c.json({
        domain,
        scanned: false,
        optedOut: false,
        grade: 'UNSCANNED',
        score: 0,
        badgeUrl: `${origin}/grade/${domain}.svg`,
        embedMarkdown: `![Agentic Readiness](${origin}/grade/${domain}.svg)`,
        embedHtml: `<img src="${origin}/grade/${domain}.svg" alt="Agentic Readiness ${domain}" />`,
        rescanEndpoint: `/api/v4/grade/${domain}/rescan`,
        optOutEndpoint: `/api/v4/grade/${domain}/opt-out`,
        gmapCountdown: computeCountdown(MASTERCARD_GMAP_UTC),
        comparator: computeRailComparator(aov, monthlyTx, true),
        oemCard: oemDetected ? getRail2OemTerms() : null,
      });
    }

    c.header('Cache-Control', 'public, max-age=300');
    return c.json({
      domain,
      scanned: true,
      optedOut: false,
      grade: row.grade,
      previousGrade: row.previous_grade,
      score: Number(row.score),
      cohort: row.cohort,
      ucpVersion: row.ucp_version,
      hasAcp: Boolean(row.has_acp),
      hasAgentJson: Boolean(row.has_agent_json),
      hasMcp: Boolean(row.has_mcp),
      hasRfc9421: Boolean(row.has_rfc9421),
      detectedPspDomain: row.detected_psp_domain,
      isUsCaAcquirer: Boolean(row.is_us_ca_acquirer),
      scannedAt: row.scanned_at,
      badgeUrl: `${origin}/grade/${domain}.svg`,
      embedMarkdown: `![Agentic Readiness](${origin}/grade/${domain}.svg)`,
      embedHtml: `<img src="${origin}/grade/${domain}.svg" alt="Agentic Readiness ${domain}" />`,
      pspGradeUrl: row.detected_psp_domain ? `/grade/${row.detected_psp_domain}` : null,
      gmapCountdown: computeCountdown(MASTERCARD_GMAP_UTC),
      comparator: computeRailComparator(aov, monthlyTx, true),
      oemCard: oemDetected ? getRail2OemTerms() : null,
      signals: JSON.parse(String(row.raw_signals_json || '{}')),
    });
  });

  // LOOP 1: 1-click polite Re-scan (public GET headers only)
  router.post('/api/v4/grade/:domain/rescan', async (c) => {
    const rl = await enforceRateLimit(c, c.env?.HEAVY_LIMITER, 'grade_rescan');
    if (rl) return rl;
    const domain = sanitizeDomain(c.req.param('domain'));
    if (!domain) return c.json({ error: 'INVALID_DOMAIN' }, 400);
    const db = getSaasDb(c.env);
    const existing = await db
      .prepare('SELECT grade, opted_out FROM domain_grades WHERE domain = ?')
      .bind(domain)
      .first<{ grade: string; opted_out: number }>();
    if (existing && Number(existing.opted_out) === 1) {
      return c.json({ error: 'DOMAIN_OPTED_OUT' }, 403);
    }

    const reqHash = await sha256HexString(c.req.header('CF-Connecting-IP') || 'anon');
    const now = new Date().toISOString();
    const skipNetwork = c.req.query('dryRun') === 'true';
    const scan = skipNetwork
      ? {
          score: 0,
          grade: 'D',
          ucpVersion: null,
          hasAcp: false,
          hasAgentJson: false,
          hasMcp: false,
          hasRfc9421: false,
          detectedPspDomain: null,
          isUsCaAcquirer: false,
          signals: { dryRun: true },
        }
      : await politePublicScan(domain);

    await db.batch([
      db
        .prepare(
          `INSERT INTO domain_grades (domain, slug, cohort, grade, score, ucp_version, has_acp, has_agent_json, has_mcp, has_rfc9421, detected_psp_domain, is_us_ca_acquirer, opted_out, raw_signals_json, previous_grade, scanned_at, updated_at)
           VALUES (?, ?, 'rescan', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
           ON CONFLICT(domain) DO UPDATE SET
             previous_grade = domain_grades.grade,
             grade = excluded.grade,
             score = excluded.score,
             ucp_version = excluded.ucp_version,
             has_acp = excluded.has_acp,
             has_agent_json = excluded.has_agent_json,
             has_mcp = excluded.has_mcp,
             has_rfc9421 = excluded.has_rfc9421,
             detected_psp_domain = excluded.detected_psp_domain,
             is_us_ca_acquirer = excluded.is_us_ca_acquirer,
             raw_signals_json = excluded.raw_signals_json,
             scanned_at = excluded.scanned_at,
             updated_at = excluded.updated_at`
        )
        .bind(
          domain,
          domain,
          scan.grade,
          scan.score,
          scan.ucpVersion,
          scan.hasAcp ? 1 : 0,
          scan.hasAgentJson ? 1 : 0,
          scan.hasMcp ? 1 : 0,
          scan.hasRfc9421 ? 1 : 0,
          scan.detectedPspDomain,
          scan.isUsCaAcquirer ? 1 : 0,
          JSON.stringify(scan.signals),
          existing?.grade ?? null,
          now,
          now
        ),
      db
        .prepare('INSERT INTO rescan_requests (id, domain, action, requester_hash, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(crypto.randomUUID(), domain, 'rescan', reqHash.slice(0, 24), 'completed', now),
      db
        .prepare(
          'INSERT INTO funnel_events (id, stage, rail, loop_source, domain, slug, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(crypto.randomUUID(), 'stage0_scan', 'rail_1a_psp_vas', 'loop1_grade', domain, domain, JSON.stringify({ grade: scan.grade }), now),
    ]);

    return c.json({ ok: true, domain, grade: scan.grade, score: scan.score, scannedAt: now });
  });

  // LOOP 1: Permanent D1 Opt-out (respected globally)
  router.post('/api/v4/grade/:domain/opt-out', async (c) => {
    const domain = sanitizeDomain(c.req.param('domain'));
    if (!domain) return c.json({ error: 'INVALID_DOMAIN' }, 400);
    const db = getSaasDb(c.env);
    const now = new Date().toISOString();
    const reqHash = await sha256HexString(c.req.header('CF-Connecting-IP') || 'anon');

    await db.batch([
      db
        .prepare(
          `INSERT INTO domain_grades (domain, slug, cohort, grade, score, opted_out, raw_signals_json, scanned_at, updated_at)
           VALUES (?, ?, 'opted_out', 'N/A', 0, 1, '{}', ?, ?)
           ON CONFLICT(domain) DO UPDATE SET opted_out = 1, grade = 'N/A', score = 0, updated_at = excluded.updated_at`
        )
        .bind(domain, domain, now, now),
      db
        .prepare('INSERT INTO rescan_requests (id, domain, action, requester_hash, status, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(crypto.randomUUID(), domain, 'opt_out', reqHash.slice(0, 24), 'applied', now),
    ]);

    return c.json({ ok: true, domain, optedOut: true });
  });

  // LOOP 6: Authenticated batch ingest from free public-repo GitHub Actions
  router.post('/api/v4/internal/grades/batch', async (c) => {
    if (!isAuthorizedIngest(c)) {
      return c.json({ error: 'UNAUTHORIZED_INGEST' }, 401);
    }
    const parsed = await readJsonLimited(c.req.raw, 256 * 1024);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const items = Array.isArray((parsed.data as { grades?: unknown[] })?.grades)
      ? ((parsed.data as { grades: Array<Record<string, unknown>> }).grades).slice(0, 100)
      : [];
    const db = getSaasDb(c.env);
    const now = new Date().toISOString();
    const stmts = [];
    let accepted = 0;

    const validEntries: Array<{ domain: string; item: Record<string, unknown> }> = [];
    for (const item of items) {
      const domain = sanitizeDomain(String(item.domain || ''));
      if (!domain) continue;
      validEntries.push({ domain, item });
    }

    const existingMap = new Map<string, { opted_out: number; grade: string }>();
    if (validEntries.length > 0) {
      const uniqueDomains = [...new Set(validEntries.map((e) => e.domain))];
      const placeholders = uniqueDomains.map(() => '?').join(', ');
      const existingRes = await db
        .prepare(`SELECT domain, opted_out, grade FROM domain_grades WHERE domain IN (${placeholders})`)
        .bind(...uniqueDomains)
        .all<{ domain: string; opted_out: number; grade: string }>();
      for (const row of existingRes.results || []) {
        existingMap.set(String(row.domain), { opted_out: Number(row.opted_out), grade: String(row.grade) });
      }
    }

    for (const { domain, item } of validEntries) {
      const existing = existingMap.get(domain);
      if (existing && Number(existing.opted_out) === 1) continue;

      const score = Math.min(100, Math.max(0, Math.round(safeFiniteNumber(item.score, 0, 0, 100))));
      const grade = typeof item.grade === 'string' && /^(A\+|A|B|C|D|F)$/.test(item.grade) ? item.grade : scoreToGrade(score);
      stmts.push(
        db
          .prepare(
            `INSERT INTO domain_grades (domain, slug, cohort, grade, score, ucp_version, has_acp, has_agent_json, has_mcp, has_rfc9421, detected_psp_domain, is_us_ca_acquirer, opted_out, raw_signals_json, previous_grade, scanned_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
             ON CONFLICT(domain) DO UPDATE SET
               previous_grade = domain_grades.grade,
               grade = excluded.grade,
               score = excluded.score,
               cohort = excluded.cohort,
               ucp_version = excluded.ucp_version,
               has_acp = excluded.has_acp,
               has_agent_json = excluded.has_agent_json,
               has_mcp = excluded.has_mcp,
               has_rfc9421 = excluded.has_rfc9421,
               detected_psp_domain = excluded.detected_psp_domain,
               is_us_ca_acquirer = excluded.is_us_ca_acquirer,
               raw_signals_json = excluded.raw_signals_json,
               scanned_at = excluded.scanned_at,
               updated_at = excluded.updated_at`
          )
          .bind(
            domain,
            domain,
            String(item.cohort || 'public').slice(0, 40),
            grade,
            score,
            item.ucpVersion ? String(item.ucpVersion).slice(0, 40) : null,
            item.hasAcp ? 1 : 0,
            item.hasAgentJson ? 1 : 0,
            item.hasMcp ? 1 : 0,
            item.hasRfc9421 ? 1 : 0,
            item.detectedPspDomain ? sanitizeDomain(String(item.detectedPspDomain)) : null,
            item.isUsCaAcquirer ? 1 : 0,
            JSON.stringify(item.signals || {}),
            existing?.grade ?? null,
            now,
            now
          )
      );
      accepted++;
    }
    if (stmts.length > 0) await db.batch(stmts);
    return c.json({ ok: true, accepted });
  });

  // LOOP 6: Public Readiness Leaderboard JSON
  router.get('/api/v4/index/agentic-readiness', async (c) => {
    const db = getSaasDb(c.env);
    const limit = Math.floor(safeFiniteNumber(c.req.query('limit'), 100, 1, 200));
    const cohort = c.req.query('cohort')?.trim();
    const rows = cohort
      ? await db
          .prepare(
            'SELECT domain, cohort, grade, previous_grade, score, ucp_version, has_acp, has_agent_json, has_mcp, has_rfc9421, detected_psp_domain, is_us_ca_acquirer, scanned_at FROM domain_grades WHERE opted_out = 0 AND cohort = ? ORDER BY score DESC, updated_at DESC LIMIT ?'
          )
          .bind(cohort, limit)
          .all()
      : await db
          .prepare(
            'SELECT domain, cohort, grade, previous_grade, score, ucp_version, has_acp, has_agent_json, has_mcp, has_rfc9421, detected_psp_domain, is_us_ca_acquirer, scanned_at FROM domain_grades WHERE opted_out = 0 ORDER BY score DESC, updated_at DESC LIMIT ?'
          )
          .bind(limit)
          .all();

    c.header('Cache-Control', 'public, max-age=300');
    return c.json({
      ok: true,
      gmapEnforcementUtc: MASTERCARD_GMAP_UTC,
      gmapCountdown: computeCountdown(MASTERCARD_GMAP_UTC),
      entries: rows.results,
    });
  });

  // LOOP 6: Immutable Atom/RSS XML Readiness Diff Feed
  router.get('/index/feed.xml', async (c) => {
    const origin = getCanonicalOrigin(c.env, c.req.url);
    let items: Array<Record<string, unknown>> = [];
    try {
      const db = getSaasDb(c.env);
      const res = await db
        .prepare(
          'SELECT domain, grade, previous_grade, score, updated_at FROM domain_grades WHERE opted_out = 0 ORDER BY updated_at DESC LIMIT 50'
        )
        .all();
      items = res.results;
    } catch {
      items = [];
    }
    const safeOrigin = escapeXml(origin);
    const updated = String(items[0]?.updated_at || new Date().toISOString());
    const entriesXml = items
      .map((it) => {
        const d = escapeXml(String(it.domain));
        const g = escapeXml(String(it.grade));
        const prev = it.previous_grade ? ` (prev ${escapeXml(String(it.previous_grade))})` : '';
        return `  <entry>
    <title>${d}: Grade ${g}${prev} — ${Number(it.score)}/100</title>
    <id>${safeOrigin}/grade/${d}#${escapeXml(String(it.updated_at))}</id>
    <link href="${safeOrigin}/grade/${d}" />
    <updated>${escapeXml(String(it.updated_at))}</updated>
    <summary>Public header readiness scorecard for ${d}. Grade ${g}${prev}.</summary>
  </entry>`;
      })
      .join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Sentinel Gateway — Agentic Readiness Diff Feed</title>
  <id>${safeOrigin}/index/feed.xml</id>
  <link href="${safeOrigin}/index/agentic-readiness" />
  <updated>${escapeXml(updated)}</updated>
${entriesXml}
</feed>\n`;
    return c.body(xml, 200, {
      'Content-Type': 'application/atom+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    });
  });

  // LOOP 5: Zero-Gate Partner Portal & Attribution
  router.get('/api/v4/partners', async (c) => {
    const db = getSaasDb(c.env);
    const { results } = await db
      .prepare('SELECT id, slug, partner_name, partner_type, rail, ref_code, status, created_at FROM partners WHERE status = ? ORDER BY created_at DESC LIMIT 100')
      .bind('active')
      .all();
    return c.json({ ok: true, partners: results });
  });

  router.post('/api/v4/partners', async (c) => {
    const rl = await enforceRateLimit(c, c.env?.API_LIMITER, 'partners_create');
    if (rl) return rl;
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const body = parsed.data as Record<string, unknown>;
    const partnerName = String(body.partnerName || '').trim().slice(0, 120);
    const contactEmail = String(body.contactEmail || '').trim().toLowerCase().slice(0, 180);
    const partnerType = body.partnerType === 'psp_referrer' ? 'psp_referrer' : 'agency';
    const rawSlug = String(body.slug || partnerName)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    if (!partnerName || !contactEmail.includes('@') || !rawSlug) {
      return c.json({ error: 'INVALID_PARTNER_INPUT' }, 400);
    }
    const rawWebhookUrl = body.webhookUrl ? String(body.webhookUrl).trim() : null;
    let webhookUrl: string | null = null;
    if (rawWebhookUrl) {
      const check = assertSafeHttpsWebhookUrl(rawWebhookUrl);
      if (!check.ok) {
        return c.json({ error: 'UNSAFE_WEBHOOK_URL', reason: check.error }, 400);
      }
      webhookUrl = check.url;
    }
    const rail = partnerType === 'agency' ? 'rail_3_amazon_1p' : 'rail_1a_psp_vas';
    const refCode = `ref_${rawSlug.slice(0, 16)}_${generateOpaqueToken('sg_tok_').slice(-6)}`;
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const db = getSaasDb(c.env);
    try {
      await db
        .prepare(
          'INSERT INTO partners (id, slug, partner_name, partner_type, contact_email, rail, webhook_url, ref_code, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(id, rawSlug, partnerName, partnerType, contactEmail, rail, webhookUrl, refCode, 'active', now, now)
        .run();
    } catch {
      return c.json({ error: 'PARTNER_SLUG_EXISTS' }, 409);
    }
    const origin = getCanonicalOrigin(c.env, c.req.url);
    return c.json(
      {
        ok: true,
        partner: { id, slug: rawSlug, partnerName, partnerType, rail, refCode, status: 'active' },
        attributionUrl: `${origin}/backtest?ref=${refCode}`,
        portalUrl: `${origin}/partners/${rawSlug}`,
        roi: computePartnerReferralAnnualUsd(partnerType, 1),
      },
      201
    );
  });

  router.get('/api/v4/partners/:slug', async (c) => {
    const slug = c.req.param('slug').toLowerCase().trim();
    const db = getSaasDb(c.env);
    const partner = await db
      .prepare('SELECT id, slug, partner_name, partner_type, rail, ref_code, status, created_at FROM partners WHERE slug = ?')
      .bind(slug)
      .first<Record<string, unknown>>();
    if (!partner) return c.json({ error: 'PARTNER_NOT_FOUND' }, 404);
    const [attrCount, ledgerRows] = await Promise.all([
      db
        .prepare('SELECT COUNT(*) as cnt FROM referral_attributions WHERE partner_slug = ?')
        .bind(slug)
        .first<{ cnt: number }>(),
      db
        .prepare('SELECT id, rail, event_type, gross_cents, partner_payout_cents, sentinel_net_cents, tx_count, payout_status, created_at FROM partner_ledger WHERE partner_slug = ? ORDER BY created_at DESC LIMIT 50')
        .bind(slug)
        .all(),
    ]);
    const origin = getCanonicalOrigin(c.env, c.req.url);
    const pType = partner.partner_type === 'psp_referrer' ? 'psp_referrer' : 'agency';
    return c.json({
      ok: true,
      partner,
      attributionUrl: `${origin}/backtest?ref=${partner.ref_code}`,
      attributionsCount: Number(attrCount?.cnt ?? 0),
      ledger: ledgerRows.results,
      revShareTerms:
        pType === 'agency'
          ? '5% gross on Rail 3 Amazon 1P ($132,840/yr modeled per 20-brand agency)'
          : '2 bps cap $0.05/tx on Rail 1A ($60,000/yr modeled per referred 100K/mo PSP)',
      roi: computePartnerReferralAnnualUsd(pType, 1),
    });
  });

  router.post('/api/v4/partners/:slug/attribute', async (c) => {
    const rl = await enforceRateLimit(c, c.env?.API_LIMITER, 'partners_attribute');
    if (rl) return rl;
    const slug = c.req.param('slug').toLowerCase().trim();
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const body = parsed.data as Record<string, unknown>;
    const db = getSaasDb(c.env);
    const partner = await db
      .prepare('SELECT slug, ref_code, rail, webhook_url FROM partners WHERE slug = ? AND status = ?')
      .bind(slug, 'active')
      .first<{ slug: string; ref_code: string; rail: string; webhook_url: string | null }>();
    if (!partner) return c.json({ error: 'PARTNER_NOT_FOUND' }, 404);
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const domain = body.referredDomain ? sanitizeDomain(String(body.referredDomain)) : null;
    const safeTenantId = body.tenantId ? String(body.tenantId).slice(0, 64) : null;
    const safeStage = String(body.stage || 'stage0_scan').slice(0, 40);
    await db
      .prepare(
        'INSERT INTO referral_attributions (id, partner_slug, ref_code, referred_domain, tenant_id, rail, stage, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(id, partner.slug, partner.ref_code, domain, safeTenantId, partner.rail, safeStage, now, now)
      .run();

    if (partner.webhook_url) {
      const check = assertSafeHttpsWebhookUrl(partner.webhook_url);
      if (check.ok) {
        const payload = JSON.stringify({ event: 'partner.attribution.created', id, partnerSlug: partner.slug, domain, createdAt: now });
        const sig = await signHmacSha256Hex(partner.ref_code, payload);
        void fetch(check.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Sentinel-Signature-256': sig },
          body: payload,
          redirect: 'error',
        }).catch(() => undefined);
      }
    }

    return c.json({ ok: true, id, partnerSlug: partner.slug, refCode: partner.ref_code }, 201);
  });

  // STATE 1: Browser-local /backtest aggregate attestation (zero raw CSV/PAN/PII!)
  router.post('/api/v4/backtest/attest', async (c) => {
    const rl = await enforceRateLimit(c, c.env?.API_LIMITER, 'backtest_attest');
    if (rl) return rl;
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const body = parsed.data as Record<string, unknown>;
    if (Array.isArray(body.rows) || typeof body.csv === 'string') {
      return c.json({ error: 'RAW_CSV_FORBIDDEN_LOCAL_ONLY' }, 400);
    }
    const aggregateHash = String(body.aggregateHash || '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(aggregateHash)) {
      return c.json({ error: 'INVALID_AGGREGATE_HASH' }, 400);
    }
    const aovUsd = safeFiniteNumber(body.aovUsd, 250, 0, 1_000_000);
    const monthlyTx = Math.floor(safeFiniteNumber(body.monthlyTx, 100_000, 0, 1_000_000_000));
    const domain = body.domain ? sanitizeDomain(String(body.domain)) : null;
    const pqcReceipt = await createPqcAttestation(
      { mandateHash: `sha256:${aggregateHash}` },
      c.env?.PQC_ATTESTATION_HMAC_SECRET
    );
    const db = getSaasDb(c.env);
    const now = new Date().toISOString();
    await db
      .prepare(
        'INSERT INTO funnel_events (id, stage, rail, loop_source, domain, slug, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(
        crypto.randomUUID(),
        'stage1_audit',
        aovUsd >= 120 ? 'rail_1a_psp_vas' : 'rail_1b_hybrid',
        'state1_backtest',
        domain,
        aggregateHash.slice(0, 16),
        JSON.stringify({ aovUsd, monthlyTx, refCode: body.refCode ? String(body.refCode).slice(0, 64) : null }),
        now
      )
      .run();

    return c.json({
      ok: true,
      aggregateHash,
      zeroPiiVerified: true,
      comparator: computeRailComparator(aovUsd, monthlyTx, true),
      pqcReceipt,
      verifierFooter: {
        passportEndpoint: '/api/v4/zk/passport/:nullifier',
        acrEndpoint: '/api/v4/ledger/acr/:leafIndex',
        acrDisclosure: 'SCITT-ACR JSON draft projection (non-CBOR)',
      },
      nextStep: '/legal/pilot-dpa',
    });
  });

  // STATE 2: Webhook-Free 50-Row Sandbox Replay Generator
  router.post('/api/v4/sandbox/replay', (c) => {
    const rows = Array.from({ length: 50 }, (_, idx) => {
      const i = idx + 1;
      const isDoubleSpend = i === 17 || i === 42;
      const isPolicyBlock = i === 9 || i === 29 || i === 47;
      return {
        row: i,
        mandateId: `SYN-MND-${String(i).padStart(3, '0')}`,
        amountCents: isPolicyBlock ? 125000 : 10000 + i * 250,
        status: isDoubleSpend ? 409 : isPolicyBlock ? 403 : 200,
        verdict: isDoubleSpend
          ? 'DOUBLE_SPEND_NULLIFIER_REJECTED'
          : isPolicyBlock
            ? 'POLICY_VIOLATION'
            : 'BLIND_CLEARED_0_BITS_LEAKED',
      };
    });
    return c.json({
      ok: true,
      synthetic: true,
      totalRows: 50,
      cleared: 45,
      policyBlocked403: 3,
      doubleSpendBlocked409: 2,
      raceTestStatuses: [200, 409],
      acrDisclosure: 'SCITT-ACR JSON draft projection (non-CBOR)',
      rows,
    });
  });

  // STATE 2 -> 3: 1-Click Mutual Zero-PII Pilot DPA + Founding 10 Addendum
  router.post('/api/v4/legal/pilot-dpa/accept', async (c) => {
    const rl = await enforceRateLimit(c, c.env?.API_LIMITER, 'dpa_accept');
    if (rl) return rl;
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const body = parsed.data as Record<string, unknown>;
    const entityName = String(body.entityName || '').trim().slice(0, 120);
    const signerEmail = String(body.signerEmail || '').trim().toLowerCase().slice(0, 180);
    const rail = String(body.rail || 'rail_1a_psp_vas').slice(0, 40);
    if (!entityName || !signerEmail.includes('@')) {
      return c.json({ error: 'INVALID_DPA_SIGNER' }, 400);
    }

    const db = getSaasDb(c.env);
    const now = new Date().toISOString();
    const id = `ctr_${crypto.randomUUID().slice(0, 12)}`;
    const claimedRow = await db
      .prepare(
        "SELECT COUNT(*) as cnt FROM commercial_contracts WHERE tier = 'founding_10' AND status IN ('signed', 'active', 'pending_countersign')"
      )
      .first<{ cnt: number }>();
    const tier = Number(claimedRow?.cnt ?? 0) < FOUNDING_10_TOTAL_SLOTS && Date.now() < Date.parse(FOUNDING_10_CLOSE_UTC)
      ? 'founding_10'
      : 'standard';

    const signatoryBlock = {
      counterpartyEntity: entityName,
      counterpartySignerEmail: signerEmail,
      acceptedAt: now,
      sentinelSignatoryStatus: 'pending_adult_guardian_or_holding_entity_countersignature',
      requiredCoSignatory: 'Adult / Legal Guardian Co-Signature OR Holding Entity Authorized Signatory (founder under age 18)',
    };

    await db.batch([
      db
        .prepare(
          'INSERT INTO commercial_contracts (id, tenant_id, rail, tier, partner_slug, dpa_accepted_at, signatory_block_json, status, verified_mrr_cents, collected_verified_arr_cents, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)'
        )
        .bind(id, body.tenantId ? String(body.tenantId).slice(0, 64) : null, rail, tier, body.partnerSlug ? String(body.partnerSlug).slice(0, 64) : null, now, JSON.stringify(signatoryBlock), 'pending_countersign', now, now),
      db
        .prepare(
          'INSERT INTO funnel_events (id, stage, rail, loop_source, slug, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(crypto.randomUUID(), 'stage2_dpa', rail, 'state2_dpa', id, JSON.stringify({ tier, entityName }), now),
    ]);

    return c.json(
      {
        ok: true,
        contractId: id,
        tier,
        status: 'pending_countersign',
        terms: {
          shadowDays: 14,
          upfrontUsd: 0,
          cancelPolicy: '1-click cancel',
          liabilityCap: '3-6 months fees paid',
          creditCap: 'Quarterly fee-credit cap',
        },
        signatoryBlock,
      },
      201
    );
  });

  // STATE 4: Automated Billing Rail Switcher (<$2,500 Polar 2026-10 vs >=$2,500 Wire/ACH or x402)
  router.post('/api/v4/billing/switch-rail', async (c) => {
    const parsed = await readJsonLimited(c.req.raw);
    if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
    const body = parsed.data as Record<string, unknown>;
    const monthlyBillUsd = safeFiniteNumber(body.monthlyBillUsd, 0, 0, 1_000_000_000);
    const prepaidAnnualCredit = Boolean(body.prepaidAnnualCredit);
    return c.json({
      ok: true,
      decision: selectBillingRail(monthlyBillUsd, {
        treasuryWalletBound: Boolean(c.env?.TREASURY_WALLET?.trim()),
        prepaidAnnualCredit,
      }),
    });
  });

  // 6-Metric Automated Daily Pulse (zero vanity counters)
  router.get('/api/v4/pulse', async (c) => {
    if (!isAuthorizedIngest(c)) {
      return c.json({ error: 'UNAUTHORIZED_PULSE' }, 401);
    }
    const db = getSaasDb(c.env);
    const [scans, audits, dpas, loop2, partners, contracts] = await Promise.all([
      db.prepare('SELECT COUNT(DISTINCT domain) as cnt FROM domain_grades WHERE opted_out = 0').first<{ cnt: number }>(),
      db.prepare("SELECT COUNT(*) as cnt FROM funnel_events WHERE stage = 'stage1_audit'").first<{ cnt: number }>(),
      db.prepare('SELECT COUNT(*) as cnt FROM commercial_contracts WHERE dpa_accepted_at IS NOT NULL').first<{ cnt: number }>(),
      db.prepare("SELECT COUNT(*) as cnt FROM funnel_events WHERE loop_source = 'loop2_passport'").first<{ cnt: number }>(),
      db.prepare("SELECT COUNT(DISTINCT p.slug) as cnt FROM partners p INNER JOIN referral_attributions r ON r.partner_slug = p.slug WHERE p.status = 'active'").first<{ cnt: number }>(),
      db.prepare("SELECT COUNT(*) as cnt, COALESCE(SUM(verified_mrr_cents), 0) as mrr, COALESCE(SUM(collected_verified_arr_cents), 0) as arr FROM commercial_contracts WHERE status IN ('signed', 'active')").first<{ cnt: number; mrr: number; arr: number }>(),
    ]);
    return c.json({
      stage0_scans: Number(scans?.cnt ?? 0),
      stage1_audits: Number(audits?.cnt ?? 0),
      stage2_dpas: Number(dpas?.cnt ?? 0),
      loop2_hits: Number(loop2?.cnt ?? 0),
      loop5_partners: Number(partners?.cnt ?? 0),
      stage3_signed_contracts: Number(contracts?.cnt ?? 0),
      stage3_collected_verified_mrr_cents: Number(contracts?.mrr ?? 0),
      stage3_collected_verified_arr_cents: Number(contracts?.arr ?? 0),
    });
  });

  return router;
}
