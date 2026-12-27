import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ar, en, type TranslationKey } from '../i18n/index';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_SRC_DIR = path.resolve(__dirname, '..');
const EMBED_JS_PATH = path.resolve(WEB_SRC_DIR, '..', 'public', 'embed.js');

const ARABIC_GLYPH_RE = /[\u0600-\u06FF]/;
const LATIN_ACRONYM_ALLOWLIST = new Set<TranslationKey>(['privacyValue', 'labTabMcp', 'labTabA2a', 'caseDndTag']);
const STALE_TOKENS = ['v2.0.0-final', 'v2.2.0', 'v2.2.0-final', 'v2.1', 'Node v22', 'v22.23.5', 'node_version'] as const;

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      results.push(...walkFiles(full));
    } else if (/\.(ts|tsx|css|html)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe('i18n EN/AR parity and hygiene', () => {
  it('defines a non-empty Arabic translation for every English key', () => {
    const enKeys = Object.keys(en) as TranslationKey[];
    const arKeys = Object.keys(ar) as TranslationKey[];
    expect(arKeys.sort()).toEqual([...enKeys].sort());

    const missingArabic: string[] = [];
    for (const key of enKeys) {
      const value = ar[key];
      expect(typeof value).toBe('string');
      expect(value.trim().length, `empty AR value for "${key}"`).toBeGreaterThan(0);
      if (!LATIN_ACRONYM_ALLOWLIST.has(key) && !ARABIC_GLYPH_RE.test(value)) {
        missingArabic.push(`${key}: "${value}"`);
      }
    }
    expect(missingArabic, `Keys missing Arabic glyphs: ${missingArabic.join(', ')}`).toEqual([]);
  });

  it('contains zero stale version or node runtime strings in apps/web/src and embed.js', () => {
    const files = [...walkFiles(WEB_SRC_DIR), EMBED_JS_PATH];
    expect(files.length).toBeGreaterThan(10);

    const hits: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      for (const token of STALE_TOKENS) {
        if (content.includes(token)) {
          hits.push(`${path.relative(WEB_SRC_DIR, file)}: contains "${token}"`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it('contains zero bare oklch() calls in apps/web/src', () => {
    const files = walkFiles(WEB_SRC_DIR);
    const hits: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (/\boklch\s*\(/i.test(content)) {
        hits.push(path.relative(WEB_SRC_DIR, file));
      }
    }
    expect(hits).toEqual([]);
  });
});
