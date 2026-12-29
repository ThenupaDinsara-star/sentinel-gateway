#!/usr/bin/env node
/**
 * Zero-dependency IndexNow submission script for Sentinel Gateway.
 * Usage: INDEXNOW_KEY=<key> [APP_BASE_URL=https://...] node scripts/ping-indexnow.mjs
 */

const baseUrl = (process.env.APP_BASE_URL || 'https://sentinel-gateway.acrn-vault.workers.dev').replace(/\/+$/, '');
const key = (process.env.INDEXNOW_KEY || '').trim();

if (!key || !/^[a-zA-Z0-9-]{8,128}$/.test(key)) {
  console.error('Error: Set INDEXNOW_KEY (8-128 alphanumeric/hyphen chars).');
  process.exit(1);
}

const host = new URL(baseUrl).hostname;
const urlList = [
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
  '/llms.txt',
  '/llms-full.txt',
].map((p) => `${baseUrl}${p}`);

const payload = {
  host,
  key,
  keyLocation: `${baseUrl}/${key}.txt`,
  urlList,
};

const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify(payload),
});

console.log(`IndexNow submitted ${urlList.length} URLs for ${host}: HTTP ${res.status}`);
if (!res.ok) {
  console.error(await res.text());
  process.exit(1);
}
