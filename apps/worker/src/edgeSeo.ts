/**
 * Sentinel Gateway v5.1.0 Apex Edge SEO, AI-Search (GEO) & Entity Graph Prerenderer.
 * Zero runtime dependencies — uses Cloudflare native HTMLRewriter when available
 * and a deterministic HTML fallback for Node.js Vitest unit tests.
 */

export interface SeoEnv {
  APP_BASE_URL?: string;
  GOOGLE_SITE_VERIFICATION?: string;
  BING_SITE_VERIFICATION?: string;
  INDEXNOW_KEY?: string;
  SAME_AS_URLS?: string;
  FOUNDER_SAME_AS_URLS?: string;
}

export const PUBLIC_SEO_ROUTES = [
  '/',
  '/about',
  '/founder',
  '/pricing',
  '/docs',
  '/status',
  '/contact',
  '/privacy',
  '/terms',
  '/refund',
  '/aup',
] as const;

export const PRIVATE_NOINDEX_PREFIXES = [
  '/login',
  '/signup',
  '/dashboard',
  '/billing',
  '/settings',
  '/admin',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/accept-invite',
] as const;

export const OG_IMAGE_FILES = [
  '/og/og-home.png',
  '/og/og-architecture.png',
  '/og/og-architecture-4x3.png',
  '/og/og-architecture-1x1.png',
  '/og/og-pricing.png',
  '/og/og-docs.png',
  '/og/og-founder.png',
  '/og/logo-512.png',
] as const;

export const AI_CRAWLERS = [
  'Googlebot',
  'Google-Extended',
  'bingbot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'GPTBot',
  'PerplexityBot',
  'Perplexity-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Applebot',
] as const;

export function getCanonicalOrigin(env: SeoEnv | undefined, requestUrl: string): string {
  const configured = env?.APP_BASE_URL?.trim().replace(/\/+$/, '');
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      /* fallback below */
    }
  }
  return new URL(requestUrl).origin;
}

export function maybeCanonicalRedirect(request: Request, env?: SeoEnv): Response | null {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const configured = env?.APP_BASE_URL?.trim().replace(/\/+$/, '');
  if (!configured) return null;
  let targetOrigin: string;
  let targetHost: string;
  try {
    const parsedTarget = new URL(configured);
    targetOrigin = parsedTarget.origin;
    targetHost = parsedTarget.hostname.toLowerCase();
  } catch {
    return null;
  }

  const url = new URL(request.url);
  const reqHost = url.hostname.toLowerCase();
  if (!reqHost.endsWith('.workers.dev') || reqHost === targetHost) return null;
  if (url.pathname === '/api/v4/health' || url.pathname === '/api/v4/billing/webhook') return null;

  return new Response(null, {
    status: 301,
    headers: {
      Location: `${targetOrigin}${url.pathname}${url.search}`,
      'Cache-Control': 'public, max-age=3600',
    },
  });
}

function parseUrlList(raw: string | undefined, defaults: string[]): string[] {
  const items = new Set<string>(defaults);
  if (raw) {
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
        items.add(trimmed);
      }
    }
  }
  return Array.from(items);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isPrivateRoute(pathname: string): boolean {
  return PRIVATE_NOINDEX_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

interface RouteMeta {
  title: string;
  description: string;
  ogImage: string;
  ogImageAlt: string;
  ogType: string;
  breadcrumbName: string;
  h1: string;
  summary: string;
  isPrivate: boolean;
}

function getRouteMeta(pathname: string): RouteMeta {
  if (isPrivateRoute(pathname)) {
    return {
      title: 'Sentinel Gateway — Workspace Portal',
      description: 'Authenticated Sentinel Gateway workspace, billing, and administration portal.',
      ogImage: '/og/og-home.png',
      ogImageAlt: 'Sentinel Gateway Autonomous Clearinghouse',
      ogType: 'website',
      breadcrumbName: 'Portal',
      h1: 'Sentinel Gateway Workspace',
      summary: 'Authenticated control plane for API keys, spend policies, webhooks, and billing.',
      isPrivate: true,
    };
  }
  if (pathname === '/about') {
    return {
      title: 'About Sentinel Gateway — Institutional Clearinghouse Architecture',
      description:
        'Sentinel Gateway is an autonomous neuro-symbolic clearinghouse combining Ristretto255 ZK cap proofs, native NIST ML-DSA-65 & ML-KEM-768, and linearizable SQLite consensus.',
      ogImage: '/og/og-architecture.png',
      ogImageAlt: 'Sentinel Gateway 6-Stage Fail-Closed Clearinghouse Architecture',
      ogType: 'website',
      breadcrumbName: 'About',
      h1: 'Sentinel Gateway — Institutional Clearinghouse Architecture',
      summary:
        'Six-stage fail-closed edge clearinghouse executing browser-side Ristretto255 Pedersen/CDS94 zero-knowledge spend-cap proofs, native WebCrypto NIST FIPS 204 ML-DSA-65 & FIPS 203 ML-KEM-768 seals, and linearizable SQLite Durable Object transparency logging.',
      isPrivate: false,
    };
  }
  if (pathname === '/founder') {
    return {
      title: 'Thenupa Weerasuriya — Founder & Chief Architect | Sentinel Gateway',
      description:
        'Executive leadership profile of Thenupa Weerasuriya, Founder & Chief Architect of Sentinel Gateway — architect of the ZK-blind Ristretto255 and post-quantum clearinghouse.',
      ogImage: '/og/og-founder.png',
      ogImageAlt: 'Thenupa Weerasuriya — Founder and Chief Architect, Sentinel Gateway',
      ogType: 'profile',
      breadcrumbName: 'Founder',
      h1: 'Thenupa Weerasuriya — Founder & Chief Architect, Sentinel Gateway',
      summary:
        'Thenupa Weerasuriya is the Founder & Chief Architect of Sentinel Gateway, leading architectural design across deterministic neuro-symbolic clearing engines, Ristretto255 zero-knowledge mandate proofs, native WebCrypto post-quantum primitives (ML-DSA-65 & ML-KEM-768), and autonomous commerce standards (MCP 2026-07-28, UCP, SCITT-ACR, RFC 9421).',
      isPrivate: false,
    };
  }
  if (pathname === '/pricing') {
    return {
      title: 'Pricing — Sentinel Gateway Commercial SaaS & HTTP 402 Clearinghouse',
      description:
        'Transparent pricing for Sentinel Gateway: Free ($0/mo, 1,000 calls), Pro ($49/mo, 50,000 calls), Scale ($299/mo, 500,000 calls) via Polar.sh, plus dual-rail x402 v2 & MPP agent tollgates.',
      ogImage: '/og/og-pricing.png',
      ogImageAlt: 'Sentinel Gateway Pricing — Free, Pro, Scale, and HTTP 402',
      ogType: 'website',
      breadcrumbName: 'Pricing',
      h1: 'Transparent Clearinghouse Pricing',
      summary:
        'Client-side zero-knowledge proving is always free. Managed multi-tenant governance, policy enforcement, HMAC webhooks, and audit logs start at $0/mo (Free), $49/mo (Pro), and $299/mo (Scale) via Polar.sh Merchant of Record.',
      isPrivate: false,
    };
  }
  if (pathname === '/docs') {
    return {
      title: 'Developer Specifications & Edge SDK — Sentinel Gateway',
      description:
        'Developer documentation for Sentinel Gateway: stateless MCP 2026-07-28, SCITT-ACR JSON projections, Chrome WebMCP bridge, Ristretto255 ZK verification, and zero-install SentinelGuard SDK.',
      ogImage: '/og/og-docs.png',
      ogImageAlt: 'Sentinel Gateway Developer Specifications and Edge SDK',
      ogType: 'article',
      breadcrumbName: 'Docs',
      h1: 'Developer Specifications & Edge SDK',
      summary:
        'Integrate Sentinel Gateway via zero-install ESM SDK (/sdk/sentinel-guard.js), stateless MCP 2026-07-28 (/api/v4/mcp), REST APIs (/api/v4/zk/*, /api/v4/pqc/*, /api/v4/ledger/*), and WebMCP.',
      isPrivate: false,
    };
  }
  if (pathname === '/status') {
    return {
      title: 'Live Status & Transparency Head — Sentinel Gateway',
      description:
        'Operational status, cryptographic algorithm modes, D1 & SQLite Durable Object binding health, and SCITT transparency log head for Sentinel Gateway.',
      ogImage: '/og/og-architecture.png',
      ogImageAlt: 'Sentinel Gateway Operational Status',
      ogType: 'website',
      breadcrumbName: 'Status',
      h1: 'Operational Status & Transparency Head',
      summary: 'Real-time health, native ML-DSA-65 / ML-KEM-768 status, and linearizable SQLite consensus ledger head.',
      isPrivate: false,
    };
  }
  if (pathname === '/contact') {
    return {
      title: 'Contact & Design Partner Support — Sentinel Gateway',
      description:
        'Contact Sentinel Gateway engineering for enterprise onboarding, billing inquiries, security disclosures, or design partner pilots.',
      ogImage: '/og/og-home.png',
      ogImageAlt: 'Contact Sentinel Gateway',
      ogType: 'website',
      breadcrumbName: 'Contact',
      h1: 'Contact & Design Partner Support',
      summary: 'Reach Sentinel Gateway engineering via the online inquiry form or thenupabusiness@gmail.com.',
      isPrivate: false,
    };
  }
  if (pathname === '/privacy' || pathname === '/terms' || pathname === '/refund' || pathname === '/aup') {
    const labelMap: Record<string, string> = {
      '/privacy': 'Privacy Policy',
      '/terms': 'Terms of Service',
      '/refund': 'Refund & Cancellation Policy',
      '/aup': 'Acceptable Use Policy',
    };
    const label = labelMap[pathname];
    return {
      title: `${label} — Sentinel Gateway`,
      description: `${label} for Sentinel Gateway autonomous clearinghouse and commercial SaaS control plane.`,
      ogImage: '/og/og-home.png',
      ogImageAlt: `Sentinel Gateway ${label}`,
      ogType: 'website',
      breadcrumbName: label,
      h1: `${label} — Sentinel Gateway`,
      summary: `Official ${label.toLowerCase()} governing Sentinel Gateway software, APIs, and Polar.sh subscriptions.`,
      isPrivate: false,
    };
  }
  if (pathname.startsWith('/verify/')) {
    const nullifier = pathname.slice('/verify/'.length);
    return {
      title: `ZK-Blind Proof Certificate ${nullifier.slice(0, 12)} — Sentinel Gateway`,
      description: `Offline-verifiable Ristretto255 ZK-blind spend-cap proof certificate signed with NIST FIPS 204 ML-DSA-65.`,
      ogImage: '/og/og-home.png',
      ogImageAlt: 'Sentinel Gateway ZK-Blind Proof Certificate',
      ogType: 'article',
      breadcrumbName: 'Proof Certificate',
      h1: 'Public ZK-Blind Proof Certificate',
      summary: `Zero-knowledge spend-cap verification certificate for nullifier ${nullifier.slice(0, 24)}… with 0 bits of secret cap leaked.`,
      isPrivate: false,
    };
  }
  return {
    title: 'Sentinel Gateway — Zero-Knowledge & Post-Quantum Agentic Clearinghouse',
    description:
      'Autonomous neuro-symbolic clearinghouse executing browser-side Ristretto255 ZK blind cap proofs, native NIST FIPS 204 ML-DSA-65 & FIPS 203 ML-KEM-768 receipts, linearizable SQLite consensus, and MCP 2026-07-28 + x402 v2 enforcement.',
    ogImage: '/og/og-home.png',
    ogImageAlt: 'Sentinel Gateway — Autonomous ZK-Blind & Post-Quantum Clearinghouse',
    ogType: 'website',
    breadcrumbName: 'Home',
    h1: 'Sentinel Gateway — Zero-Knowledge & Post-Quantum Agentic Clearinghouse',
    summary:
      'Verify autonomous AI agent spend caps with 0 bits of secret cap leaked using browser-side Ristretto255 Pedersen/CDS94 proofs, native NIST FIPS 204 ML-DSA-65 & FIPS 203 ML-KEM-768 WebCrypto primitives, and a linearizable Cloudflare SQLite Durable Object transparency log.',
    isPrivate: false,
  };
}

function buildJsonLdGraph(pathname: string, canonicalOrigin: string, env?: SeoEnv): string {
  const meta = getRouteMeta(pathname);
  const canonicalUrl = `${canonicalOrigin}${pathname === '/' ? '/' : pathname}`;
  const orgSameAs = parseUrlList(env?.SAME_AS_URLS, [
    'https://github.com/ThenupaDinsara-star/sentinel-gateway',
  ]);
  const founderSameAs = parseUrlList(env?.FOUNDER_SAME_AS_URLS, [
    'https://github.com/ThenupaDinsara-star',
  ]);
  const archImages = [
    `${canonicalOrigin}/og/og-architecture.png`,
    `${canonicalOrigin}/og/og-architecture-4x3.png`,
    `${canonicalOrigin}/og/og-architecture-1x1.png`,
  ];

  const graph: Array<Record<string, unknown>> = [
    {
      '@type': 'Organization',
      '@id': `${canonicalOrigin}/#organization`,
      name: 'Sentinel Gateway',
      alternateName: ['Sentinel Protocol Clearinghouse', 'Sentinel Gateway Clearinghouse'],
      url: canonicalOrigin,
      logo: {
        '@type': 'ImageObject',
        url: `${canonicalOrigin}/og/logo-512.png`,
        width: 512,
        height: 512,
      },
      image: archImages,
      email: 'thenupabusiness@gmail.com',
      founder: { '@id': `${canonicalOrigin}/#founder` },
      sameAs: orgSameAs,
    },
    {
      '@type': 'Person',
      '@id': `${canonicalOrigin}/#founder`,
      name: 'Thenupa Weerasuriya',
      jobTitle: 'Founder & Chief Architect',
      url: `${canonicalOrigin}/founder`,
      worksFor: { '@id': `${canonicalOrigin}/#organization` },
      image: `${canonicalOrigin}/og/og-founder.png`,
      email: 'thenupabusiness@gmail.com',
      sameAs: founderSameAs,
      knowsAbout: [
        'Zero-Knowledge Proofs',
        'Post-Quantum Cryptography',
        'Autonomous Agentic Commerce',
        'Model Context Protocol',
        'Distributed Consensus Ledgers',
      ],
    },
    {
      '@type': 'SoftwareApplication',
      '@id': `${canonicalOrigin}/#software`,
      name: 'Sentinel Gateway',
      applicationCategory: 'SecurityApplication',
      operatingSystem: 'Cloudflare Workers Edge, Web',
      softwareVersion: '5.1.0',
      url: canonicalOrigin,
      creator: { '@id': `${canonicalOrigin}/#organization` },
      author: { '@id': `${canonicalOrigin}/#founder` },
      image: archImages,
      offers: [
        { '@type': 'Offer', name: 'Free Sandbox', price: '0', priceCurrency: 'USD' },
        { '@type': 'Offer', name: 'Pro', price: '49', priceCurrency: 'USD' },
        { '@type': 'Offer', name: 'Scale', price: '299', priceCurrency: 'USD' },
      ],
    },
    {
      '@type': 'WebSite',
      '@id': `${canonicalOrigin}/#website`,
      name: 'Sentinel Gateway',
      url: canonicalOrigin,
      publisher: { '@id': `${canonicalOrigin}/#organization` },
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement:
        pathname === '/'
          ? [{ '@type': 'ListItem', position: 1, name: 'Home', item: `${canonicalOrigin}/` }]
          : [
              { '@type': 'ListItem', position: 1, name: 'Home', item: `${canonicalOrigin}/` },
              { '@type': 'ListItem', position: 2, name: meta.breadcrumbName, item: canonicalUrl },
            ],
    },
  ];

  if (pathname === '/' || pathname === '/pricing') {
    graph.push({
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'Does Sentinel Gateway ever see an agent or user secret spend cap?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'No. In the default Local Browser Proving mode, the 12-bit Ristretto255 Pedersen/CDS94 zero-knowledge proof is computed client-side, so secretMaxCap never leaves the browser and 0 bits are leaked to /api/v4/zk/verify-cap.',
          },
        },
        {
          '@type': 'Question',
          name: 'Which post-quantum cryptography standards does Sentinel Gateway enforce?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Sentinel Gateway uses native WebCrypto NIST FIPS 204 ML-DSA-65 for attestation signatures and NIST FIPS 203 ML-KEM-768 for sealed payload key encapsulation.',
          },
        },
        {
          '@type': 'Question',
          name: 'How much does Sentinel Gateway cost?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Free ($0/mo for 1,000 API verifications), Pro ($49/mo for 50,000), and Scale ($299/mo for 500,000) billed via Polar.sh Merchant of Record, plus optional x402 v2 & MPP HTTP 402 per-call settlement.',
          },
        },
      ],
    });
  } else if (pathname === '/founder') {
    graph.push({
      '@type': 'ProfilePage',
      url: canonicalUrl,
      name: 'Thenupa Weerasuriya — Founder & Chief Architect',
      mainEntity: { '@id': `${canonicalOrigin}/#founder` },
    });
  } else if (pathname === '/about') {
    graph.push({
      '@type': 'AboutPage',
      url: canonicalUrl,
      name: 'About Sentinel Gateway',
      about: { '@id': `${canonicalOrigin}/#organization` },
    });
  } else if (pathname === '/docs') {
    graph.push({
      '@type': 'TechArticle',
      headline: meta.title,
      url: canonicalUrl,
      author: { '@id': `${canonicalOrigin}/#founder` },
      publisher: { '@id': `${canonicalOrigin}/#organization` },
      image: `${canonicalOrigin}/og/og-docs.png`,
    });
  } else if (pathname.startsWith('/verify/')) {
    graph.push({
      '@type': 'DigitalDocument',
      name: meta.title,
      url: canonicalUrl,
      publisher: { '@id': `${canonicalOrigin}/#organization` },
    });
  }

  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph });
}

function buildHeadInjection(pathname: string, canonicalOrigin: string, env?: SeoEnv): string {
  const meta = getRouteMeta(pathname);
  const canonicalUrl = `${canonicalOrigin}${pathname === '/' ? '/' : pathname}`;
  const ogImageAbs = `${canonicalOrigin}${meta.ogImage}`;
  const robots = meta.isPrivate
    ? 'noindex, nofollow'
    : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';

  const lines = [
    `<title>${escapeHtml(meta.title)}</title>`,
    `<meta name="description" content="${escapeHtml(meta.description)}" />`,
    `<meta name="robots" content="${robots}" />`,
    `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`,
    `<meta property="og:site_name" content="Sentinel Gateway" />`,
    `<meta property="og:type" content="${escapeHtml(meta.ogType)}" />`,
    `<meta property="og:title" content="${escapeHtml(meta.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(meta.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`,
    `<meta property="og:image" content="${escapeHtml(ogImageAbs)}" />`,
    `<meta property="og:image:width" content="${meta.ogImage === '/og/og-architecture.png' ? '1600' : '1200'}" />`,
    `<meta property="og:image:height" content="${meta.ogImage === '/og/og-architecture.png' ? '900' : '630'}" />`,
    `<meta property="og:image:type" content="image/png" />`,
    `<meta property="og:image:alt" content="${escapeHtml(meta.ogImageAlt)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(meta.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(meta.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(ogImageAbs)}" />`,
  ];

  const googleVerify = env?.GOOGLE_SITE_VERIFICATION?.trim();
  if (googleVerify) {
    lines.push(`<meta name="google-site-verification" content="${escapeHtml(googleVerify)}" />`);
  }
  const bingVerify = env?.BING_SITE_VERIFICATION?.trim();
  if (bingVerify) {
    lines.push(`<meta name="msvalidate.01" content="${escapeHtml(bingVerify)}" />`);
  }
  if (!meta.isPrivate) {
    lines.push(`<script type="application/ld+json">${buildJsonLdGraph(pathname, canonicalOrigin, env)}</script>`);
  }
  return lines.join('\n    ');
}

function buildFirstByteHtml(pathname: string, canonicalOrigin: string): string {
  const meta = getRouteMeta(pathname);
  if (meta.isPrivate) {
    return `<main style="max-width:720px;margin:0 auto;padding:48px 24px;font-family:sans-serif;color:#e2e8f0;background:#090d16;"><h1>${escapeHtml(meta.h1)}</h1><p>${escapeHtml(meta.summary)}</p></main>`;
  }
  return `<main style="max-width:960px;margin:0 auto;padding:48px 24px;font-family:system-ui,-apple-system,sans-serif;color:#e2e8f0;background:#090d16;line-height:1.6;">
  <nav style="margin-bottom:24px;font-size:14px;">
    <a href="/" style="color:#34d399;margin-right:16px;">Sentinel Gateway</a>
    <a href="/about" style="color:#cbd5e1;margin-right:16px;">About</a>
    <a href="/founder" style="color:#cbd5e1;margin-right:16px;">Founder</a>
    <a href="/pricing" style="color:#cbd5e1;margin-right:16px;">Pricing</a>
    <a href="/docs" style="color:#cbd5e1;margin-right:16px;">Docs</a>
    <a href="/status" style="color:#cbd5e1;margin-right:16px;">Status</a>
  </nav>
  <h1 style="font-size:32px;margin:0 0 16px;color:#f8fafc;">${escapeHtml(meta.h1)}</h1>
  <p style="font-size:17px;color:#94a3b8;margin:0 0 24px;">${escapeHtml(meta.summary)}</p>
  <img src="/og/og-architecture.png" alt="Sentinel Gateway 6-Stage Fail-Closed Clearinghouse Architecture" width="1600" height="900" style="max-width:100%;height:auto;border-radius:12px;border:1px solid #1e293b;margin-bottom:24px;" />
  <section style="margin-bottom:24px;">
    <h2>Cryptographic &amp; Protocol Specifications</h2>
    <table>
      <tbody>
        <tr><th align="left">Zero-Knowledge Cap Proof</th><td>Ristretto255 Pedersen + 12-bit CDS94 Sigma OR-proofs (0 bits leaked)</td></tr>
        <tr><th align="left">Post-Quantum Signatures</th><td>Native WebCrypto NIST FIPS 204 ML-DSA-65</td></tr>
        <tr><th align="left">Post-Quantum Key Encapsulation</th><td>Native WebCrypto NIST FIPS 203 ML-KEM-768 + HKDF-SHA-256 + AES-256-GCM</td></tr>
        <tr><th align="left">Consensus Ledger</th><td>Linearizable Cloudflare SQLite Durable Object (transactionSync)</td></tr>
        <tr><th align="left">Agent Protocols</th><td>Stateless MCP 2026-07-28, Dual-Rail x402 v2 / MPP 402, UCP, SCITT-ACR JSON</td></tr>
      </tbody>
    </table>
  </section>
  <section style="margin-bottom:24px;">
    <h2>Live API Endpoints &amp; Pricing</h2>
    <p>Endpoints: <code>/api/v4/health</code>, <code>/api/v4/zk/verify-cap</code>, <code>/api/v4/pqc/attest</code>, <code>/api/v4/pqc/verify</code>, <code>/api/v4/pqc/kem-key</code>, <code>/api/v4/ledger/head</code>, <code>/api/v4/mcp</code>, <code>/sdk/sentinel-guard.js</code>, <code>/llms-full.txt</code>.</p>
    <p>Pricing: Free ($0/mo, 1,000 calls) · Pro ($49/mo, 50,000 calls) · Scale ($299/mo, 500,000 calls) via Polar.sh Merchant of Record.</p>
  </section>
  <section style="margin-bottom:24px;">
    <h2>Frequently Asked Questions</h2>
    <h3>Does Sentinel Gateway ever see an agent secret spend cap?</h3>
    <p>No. Local Browser Proving computes the Ristretto255 CDS94 proof client-side so secretMaxCap never leaves the browser.</p>
    <h3>Who founded Sentinel Gateway?</h3>
    <p>Founded and architected by <a href="/founder" style="color:#34d399;">Thenupa Weerasuriya</a>, Founder &amp; Chief Architect. Source repository: <a href="https://github.com/ThenupaDinsara-star/sentinel-gateway" style="color:#34d399;">github.com/ThenupaDinsara-star/sentinel-gateway</a>.</p>
  </section>
  <footer style="font-size:12px;color:#64748b;border-top:1px solid #1e293b;padding-top:16px;">
    <p>${escapeHtml(canonicalOrigin)} — NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.</p>
  </footer>
</main>`;
}

export function buildRobotsTxt(canonicalOrigin: string): string {
  const lines: string[] = [];
  for (const bot of AI_CRAWLERS) {
    lines.push(`User-agent: ${bot}`, 'Allow: /', 'Disallow: /admin', 'Disallow: /dashboard', 'Disallow: /api/v4/auth/', 'Disallow: /api/v4/admin/', '');
  }
  lines.push(
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /dashboard',
    'Disallow: /api/v4/auth/',
    'Disallow: /api/v4/admin/',
    `Sitemap: ${canonicalOrigin}/sitemap.xml`,
    ''
  );
  return lines.join('\n');
}

export function buildSitemapXml(canonicalOrigin: string): string {
  const imageTags = OG_IMAGE_FILES.map(
    (img) => `    <image:image><image:loc>${canonicalOrigin}${img}</image:loc></image:image>`
  ).join('\n');
  const docPaths = [...PUBLIC_SEO_ROUTES, '/llms.txt', '/llms-full.txt'];
  const urls = docPaths.map((p) => {
    const loc = `${canonicalOrigin}${p}`;
    if (p === '/') {
      return `  <url>\n    <loc>${loc}</loc>\n${imageTags}\n  </url>`;
    }
    return `  <url><loc>${loc}</loc></url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.join('\n')}\n</urlset>\n`;
}

export function buildLlmsFullTxt(canonicalOrigin: string): string {
  return `# Sentinel Gateway — Institutional Architecture Dossier (v5.1.0-apex-geo)

> **Canonical Origin:** ${canonicalOrigin}
> **Founder & Chief Architect:** Thenupa Weerasuriya (${canonicalOrigin}/founder · https://github.com/ThenupaDinsara-star)
> **Repository:** https://github.com/ThenupaDinsara-star/sentinel-gateway
> **Contact:** thenupabusiness@gmail.com
> **Positioning Disclaimer:** Cryptographic verification, spend-policy enforcement, and dispute-evidence software. NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.

## 1. Executive Summary
Sentinel Gateway is an autonomous neuro-symbolic clearinghouse and zero-knowledge post-quantum guardrail deployed on Cloudflare Workers. It enables enterprises and autonomous AI agents to prove spend-cap compliance with **0 bits of secret cap leaked**, seal receipts with **native WebCrypto NIST FIPS 204 ML-DSA-65** and **FIPS 203 ML-KEM-768**, and record nullifiers and hash-chained proofs on a **linearizable SQLite Durable Object** consensus ledger.

## 2. Six-Stage Fail-Closed Architecture
1. **Client-Side Zero-Knowledge Prover:** Ristretto255 Pedersen commitments + 12-bit Fiat-Shamir CDS94 Sigma OR-proofs computed locally in browser memory (\`secretMaxCap\` never leaves the tab).
2. **Edge Security Firewall:** NFKC/zero-width/homoglyph normalization, prompt-injection quarantine, 64 KiB JSON body limits, and Cloudflare native rate limits (\`API_LIMITER\`, \`HEAVY_LIMITER\`, \`AUTH_LIMITER\`).
3. **Deterministic Compliance Engine:** Zero-LLM evaluation of spend caps (\`max_order_cents\`, \`daily_cap_cents\`), merchant blocks, and fail-closed human review kill-switch (\`C < 0.88\`).
4. **Post-Quantum Edge Seals:** Native WebCrypto \`ML-DSA-65\` (FIPS 204) signatures (stateless cross-isolate verification) and \`ML-KEM-768\` (FIPS 203) + HKDF-SHA-256 + AES-256-GCM sealed payload envelopes.
5. **Linearizable SQLite Consensus Ledger:** \`SentinelConsensusLedger\` Durable Object executing atomic \`transactionSync\` nullifier burns, TAP nonce replay protection, and hash-chained \`transparency_log\` appends (\`SCITT-ACR\` JSON projections).
6. **Open Autonomous Agent Rails:** Stateless \`MCP 2026-07-28\` (\`server/discover\`), Dual-Rail HTTP \`402\` (\`x402 v2\` + \`MPP\`), \`UCP\`, Chrome WebMCP (\`document.modelContext\`), and zero-install ESM SDK (\`/sdk/sentinel-guard.js\`).

## 3. Public Endpoints
- \`GET ${canonicalOrigin}/api/v4/health\` — Live binding, PQC, D1, Polar, and MCP health flags.
- \`POST ${canonicalOrigin}/api/v4/zk/verify-cap\` — Blind 12-bit CDS94 verifier (returns \`403\` on invalid proof, \`409\` on replayed nullifier).
- \`GET ${canonicalOrigin}/api/v4/zk/passport/:nullifier\` — Offline-verifiable proof passport JSON.
- \`GET ${canonicalOrigin}/api/v4/zk/badge/:nullifier.svg\` — Hardened SVG trust badge (\`nosniff\`, CSP).
- \`POST ${canonicalOrigin}/api/v4/pqc/attest\` & \`/verify\` — Native NIST FIPS 204 \`ML-DSA-65\` signing & verification.
- \`GET ${canonicalOrigin}/api/v4/pqc/kem-key\` & \`POST /sealed-verify\` — Native NIST FIPS 203 \`ML-KEM-768\` encapsulation.
- \`GET ${canonicalOrigin}/api/v4/ledger/head\`, \`/entry/:leaf\`, \`/acr/:leaf\` — Linearizable SQLite log & \`SCITT-ACR\` JSON projection.
- \`POST ${canonicalOrigin}/api/v4/mcp\` — Stateless \`MCP 2026-07-28\` JSON-RPC server.
- \`GET ${canonicalOrigin}/sdk/sentinel-guard.js\` — Zero-install ESM client SDK.
- \`GET ${canonicalOrigin}/.well-known/agent.json\`, \`/ucp\`, \`/mcp/server-card.json\`, \`/security.txt\`.

## 4. Commercial SaaS Pricing (Polar.sh Merchant of Record)
- **Free Sandbox:** $0/month — 1,000 calls/mo, 2 API keys, 2 policies, 1 member.
- **Pro:** $49/month — 50,000 calls/mo, 10 API keys, 20 policies + HMAC webhooks, 5 members.
- **Scale:** $299/month — 500,000 calls/mo, 100 API keys, 100 policies + IP allowlists, 25 members.
`;
}

export function transformHtmlWithSeo(
  response: Response,
  pathname: string,
  canonicalOrigin: string,
  env?: SeoEnv
): Response {
  const headInjection = buildHeadInjection(pathname, canonicalOrigin, env);
  const rootInjection = buildFirstByteHtml(pathname, canonicalOrigin);
  const headers = new Headers(response.headers);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.delete('content-length');

  const HR = (globalThis as unknown as {
    HTMLRewriter?: new () => {
      on: (selector: string, handlers: Record<string, (el: { remove: () => void; append: (s: string, o?: { html: boolean }) => void; setInnerContent: (s: string, o?: { html: boolean }) => void }) => void>) => unknown;
      transform: (r: Response) => Response;
    };
  }).HTMLRewriter;

  if (HR) {
    const rewriter = new HR();
    const removeEl = { element: (el: { remove: () => void }) => el.remove() };
    rewriter.on('title', removeEl);
    rewriter.on('meta[name="description"]', removeEl);
    rewriter.on('meta[name="robots"]', removeEl);
    rewriter.on('meta[name="google-site-verification"]', removeEl);
    rewriter.on('meta[name="msvalidate.01"]', removeEl);
    rewriter.on('link[rel="canonical"]', removeEl);
    rewriter.on('meta[property^="og:"]', removeEl);
    rewriter.on('meta[name^="twitter:"]', removeEl);
    rewriter.on('script[type="application/ld+json"]', removeEl);
    rewriter.on('head', {
      element: (el) => {
        el.append(`\n    ${headInjection}\n`, { html: true });
      },
    });
    rewriter.on('#root', {
      element: (el) => {
        el.setInnerContent(rootInjection, { html: true });
      },
    });
    const out = rewriter.transform(new Response(response.body, { status: response.status, headers }));
    return out;
  }

  return response;
}

/**
 * Pure-JS fallback for Vitest / Node runtimes where Cloudflare HTMLRewriter is absent.
 */
export function transformHtmlStringWithSeo(
  html: string,
  pathname: string,
  canonicalOrigin: string,
  env?: SeoEnv
): string {
  const headInjection = buildHeadInjection(pathname, canonicalOrigin, env);
  const rootInjection = buildFirstByteHtml(pathname, canonicalOrigin);
  let out = html
    .replace(/<title>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta\s+name="(?:description|robots|google-site-verification|msvalidate\.01|twitter:[^"]+)"[^>]*\/?>/gi, '')
    .replace(/<meta\s+property="og:[^"]+"[^>]*\/?>/gi, '')
    .replace(/<link\s+rel="canonical"[^>]*\/?>/gi, '')
    .replace(/<script\s+type="application\/ld\+json">[\s\S]*?<\/script>/gi, '');
  out = out.replace(/<\/head>/i, `    ${headInjection}\n  </head>`);
  out = out.replace(/<div id="root"><\/div>/i, `<div id="root">${rootInjection}</div>`);
  return out;
}
