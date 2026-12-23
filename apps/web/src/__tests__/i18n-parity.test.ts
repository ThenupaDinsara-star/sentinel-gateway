import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ar, en, type TranslationKey } from '../i18n/index';
import { AGENT_PRESETS } from '../lib/presets';
import { buildChecklistForPreset } from '../workspaces/AgentMissionControl';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_SRC_DIR = path.resolve(__dirname, '..');

const ARABIC_GLYPH_RE = /[\u0600-\u06FF]/;
const LATIN_ACRONYM_ALLOWLIST = new Set<TranslationKey>(['privacyValue', 'labTabMcp', 'labTabA2a']);
const STALE_TOKENS = ['v2.0.0-final', 'Node v22', 'v22.23.5', 'node_version'] as const;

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

  it('has no exact English fallback values in Arabic outside the acronym allowlist', () => {
    const leakedEnglish = (Object.keys(en) as TranslationKey[]).filter(
      (key) => ar[key] === en[key] && !LATIN_ACRONYM_ALLOWLIST.has(key)
    );
    expect(leakedEnglish).toEqual([]);
  });

  it('provides Arabic titles, subtitles, tags, descriptions, facts, and rule titles for every preset', () => {
    for (const preset of AGENT_PRESETS) {
      for (const [field, value] of Object.entries({
        title: preset.ar.title,
        subtitle: preset.ar.subtitle,
        tag: preset.ar.tag,
        description: preset.ar.description,
      })) {
        expect(value.trim(), `${preset.id} has an empty Arabic ${field}`).not.toBe('');
        expect(ARABIC_GLYPH_RE.test(value), `${preset.id} ${field} has no Arabic glyph`).toBe(true);
      }

      for (const fact of preset.ar.briefFacts) {
        expect(fact.label.trim()).not.toBe('');
        expect(fact.value.trim()).not.toBe('');
        expect(ARABIC_GLYPH_RE.test(fact.label)).toBe(true);
        expect(ARABIC_GLYPH_RE.test(fact.value)).toBe(true);
      }

      for (const rule of buildChecklistForPreset(preset)) {
        expect(rule.arTitle.trim(), `${preset.id} ${rule.code} has an empty Arabic rule title`).not.toBe('');
        expect(ARABIC_GLYPH_RE.test(rule.arTitle), `${preset.id} ${rule.code} has no Arabic glyph`).toBe(true);
      }
    }
  });

  it('contains zero stale version or node runtime strings in apps/web/src', () => {
    const files = walkFiles(WEB_SRC_DIR);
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
});
