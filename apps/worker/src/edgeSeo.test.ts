import { describe, expect, it } from 'vitest';
import app from './index';
import {
  buildLlmsFullTxt,
  buildRobotsTxt,
  buildSitemapXml,
  maybeCanonicalRedirect,
  transformHtmlStringWithSeo,
} from './edgeSeo';

const SAMPLE_HTML = `<!doctype html><html><head><title>Old</title><meta name="description" content="old" /><meta property="og:title" content="old" /></head><body><div id="root"></div></body></html>`;

describe('Apex Edge SEO, GEO & Founder Entity Graph (v5.1.0-apex-geo)', () => {
  it('injects canonical, @graph JSON-LD linking #organization + #founder, OG PNG, and first-byte HTML on / and /founder', () => {
    const origin = 'https://sentinel-gateway.example';
    const home = transformHtmlStringWithSeo(SAMPLE_HTML, '/', origin, {
      GOOGLE_SITE_VERIFICATION: 'g-verify-123',
      BING_SITE_VERIFICATION: 'b-verify-456',
    });
    expect(home).toContain(`<link rel="canonical" href="${origin}/" />`);
    expect(home).toContain('content="google-site-verification"'.replace('content=', 'name='));
    expect(home).toContain('content="g-verify-123"');
    expect(home).toContain('content="b-verify-456"');
    expect(home).toContain(`${origin}/og/og-home.png`);
    expect(home).toContain('"@id":"https://sentinel-gateway.example/#organization"');
    expect(home).toContain('"@id":"https://sentinel-gateway.example/#founder"');
    expect(home).toContain('Thenupa Weerasuriya');
    expect(home).toContain('<h1');
    expect(home).not.toContain('<title>Old</title>');

    const founder = transformHtmlStringWithSeo(SAMPLE_HTML, '/founder', origin);
    expect(founder).toContain(`<link rel="canonical" href="${origin}/founder" />`);
    expect(founder).toContain('"@type":"ProfilePage"');
    expect(founder).toContain(`${origin}/og/og-founder.png`);
  });

  it('sets noindex, nofollow on private routes like /admin', () => {
    const admin = transformHtmlStringWithSeo(SAMPLE_HTML, '/admin', 'https://sentinel-gateway.example');
    expect(admin).toContain('content="noindex, nofollow"');
    expect(admin).not.toContain('application/ld+json');
  });

  it('issues 301 redirect from *.workers.dev when APP_BASE_URL differs, exempting health and billing webhook', () => {
    const env = { APP_BASE_URL: 'https://sentinel.custom.example' };
    const r1 = maybeCanonicalRedirect(new Request('https://sentinel-gateway.acrn-vault.workers.dev/pricing?a=1'), env);
    expect(r1?.status).toBe(301);
    expect(r1?.headers.get('location')).toBe('https://sentinel.custom.example/pricing?a=1');

    const health = maybeCanonicalRedirect(new Request('https://sentinel-gateway.acrn-vault.workers.dev/api/v4/health'), env);
    expect(health).toBeNull();

    const webhook = maybeCanonicalRedirect(new Request('https://sentinel-gateway.acrn-vault.workers.dev/api/v4/billing/webhook'), env);
    expect(webhook).toBeNull();
  });

  it('serves /llms-full.txt, AI-crawler robots.txt, image-annotated sitemap.xml, and INDEXNOW_KEY.txt via Worker', async () => {
    const indexKey = 'abcd1234efgh5678';
    const env = { INDEXNOW_KEY: indexKey };

    const llms = await app.fetch(new Request('http://localhost/llms-full.txt'), env);
    expect(llms.status).toBe(200);
    expect(llms.headers.get('content-type')).toContain('text/markdown');
    expect(await llms.text()).toContain('Thenupa Weerasuriya');

    const robots = buildRobotsTxt('https://sentinel-gateway.example');
    expect(robots).toContain('OAI-SearchBot');
    expect(robots).toContain('PerplexityBot');
    expect(robots).toContain('ClaudeBot');
    expect(robots).toContain('Disallow: /admin');

    const sitemap = buildSitemapXml('https://sentinel-gateway.example');
    expect(sitemap).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
    expect(sitemap).toContain('/founder');
    expect(sitemap).toContain('/og/og-architecture.png');

    const idxRes = await app.fetch(new Request(`http://localhost/${indexKey}.txt`), env);
    expect(idxRes.status).toBe(200);
    expect(await idxRes.text()).toBe(indexKey);

    const wrongIdx = await app.fetch(new Request('http://localhost/wrongkey1234.txt'), env);
    expect(wrongIdx.status).toBe(404);
    expect(buildLlmsFullTxt('https://sentinel-gateway.example')).toContain('ML-KEM-768');
  });
});
