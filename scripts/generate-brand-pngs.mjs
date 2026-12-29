import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT_DIR = path.resolve(process.cwd(), 'apps/web/public/og');
fs.mkdirSync(OUT_DIR, { recursive: true });

const CHROME_CANDIDATES = ['google-chrome', 'chromium', 'chromium-browser'];
function findChrome() {
  for (const bin of CHROME_CANDIDATES) {
    try {
      const p = execFileSync('which', [bin], { encoding: 'utf8' }).trim();
      if (p) return p;
    } catch {
      /* continue */
    }
  }
  throw new Error('No Chromium/Chrome binary found on PATH');
}

const CHROME = findChrome();

const EMBLEM_SVG = `
<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" width="100%" height="100%">
  <defs>
    <linearGradient id="shieldStroke" x1="12" y1="8" x2="52" y2="58" gradientUnits="userSpaceOnUse">
      <stop stop-color="#34D399"/>
      <stop offset="1" stop-color="#06B6D4"/>
    </linearGradient>
    <linearGradient id="shieldFill" x1="12" y1="8" x2="52" y2="58" gradientUnits="userSpaceOnUse">
      <stop stop-color="#0F1D2E"/>
      <stop offset="1" stop-color="#07101C"/>
    </linearGradient>
  </defs>
  <path d="M32 6L54 15V31C54 45.2 44.3 55.6 32 59C19.7 55.6 10 45.2 10 31V15L32 6Z" fill="url(#shieldFill)" stroke="url(#shieldStroke)" stroke-width="2.75"/>
  <path d="M32 14L46 20V30.8C46 40.4 39.6 47.7 32 50.4C24.4 47.7 18 40.4 18 30.8V20L32 14Z" stroke="#10B981" stroke-opacity="0.35" stroke-width="1.25"/>
  <path d="M23.5 32.5L29.5 38.5L41.5 25.5" stroke="#34D399" stroke-width="3.75" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%; height: 100%; overflow: hidden;
    background: #050811;
    color: #F1F5F9;
    font-family: "DejaVu Sans", "Liberation Sans", sans-serif;
  }
  .canvas {
    position: relative; width: 100%; height: 100%;
    background:
      radial-gradient(ellipse 80% 60% at 82% 18%, rgba(16,185,129,0.16), transparent 60%),
      radial-gradient(ellipse 70% 55% at 15% 88%, rgba(6,182,212,0.13), transparent 60%),
      linear-gradient(180deg, #070C17 0%, #050811 55%, #04060D 100%);
    overflow: hidden;
  }
  .grid {
    position: absolute; inset: 0;
    background-image:
      linear-gradient(to right, rgba(148,163,184,0.065) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(148,163,184,0.065) 1px, transparent 1px);
    background-size: 48px 48px;
  }
  .frame {
    position: absolute; inset: 28px;
    border: 1px solid rgba(52,211,153,0.18);
    border-radius: 18px;
    background: linear-gradient(180deg, rgba(10,16,30,0.42), rgba(5,8,17,0.2));
  }
  .mono { font-family: "DejaVu Sans Mono", monospace; }
  .pill {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 7px 14px; border-radius: 999px;
    border: 1px solid rgba(52,211,153,0.35);
    background: rgba(16,185,129,0.10);
    color: #6EE7B7; font-size: 13px; font-weight: 700;
    letter-spacing: 0.08em; text-transform: uppercase;
  }
  .chip {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 9px 14px; border-radius: 10px;
    border: 1px solid rgba(148,163,184,0.18);
    background: rgba(15,23,42,0.72);
    color: #CBD5E1; font-size: 13px; font-weight: 600;
  }
  .dot-emerald { width: 8px; height: 8px; border-radius: 999px; background: #10B981; box-shadow: 0 0 12px rgba(16,185,129,0.8); }
  .dot-cyan { width: 8px; height: 8px; border-radius: 999px; background: #06B6D4; box-shadow: 0 0 12px rgba(6,182,212,0.7); }
  .accent { color: #34D399; }
  .cyan { color: #22D3EE; }
  .muted { color: #94A3B8; }
`;

function wrapCard(content, extraCss = '') {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}${extraCss}</style></head><body><div class="canvas"><div class="grid"></div><div class="frame"></div>${content}</div></body></html>`;
}

function makeStandardCard({ eyebrow, title, subtitle, chips, rightBlock = '', footerLeft, footerRight }) {
  return wrapCard(`
    <div style="position:relative;z-index:2;height:100%;padding:64px 72px;display:flex;flex-direction:column;justify-content:space-between;">
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <div style="display:flex;align-items:center;gap:14px;">
          <div style="width:46px;height:46px;">${EMBLEM_SVG}</div>
          <div>
            <div style="font-size:20px;font-weight:700;letter-spacing:-0.01em;color:#F8FAFC;">SENTINEL GATEWAY</div>
            <div class="mono" style="font-size:11px;color:#64748B;letter-spacing:0.12em;">AUTONOMOUS CLEARINGHOUSE INFRASTRUCTURE</div>
          </div>
        </div>
        <div class="pill mono"><span class="dot-emerald"></span>${eyebrow}</div>
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;gap:48px;">
        <div style="flex:1;min-width:0;">
          <h1 style="font-size:50px;line-height:1.12;font-weight:700;letter-spacing:-0.025em;color:#F8FAFC;margin-bottom:20px;">${title}</h1>
          <p style="font-size:21px;line-height:1.45;color:#94A3B8;max-width:780px;margin-bottom:28px;">${subtitle}</p>
          <div style="display:flex;flex-wrap:wrap;gap:10px;">
            ${chips.map((c, i) => `<div class="chip mono"><span class="${i % 2 === 0 ? 'dot-emerald' : 'dot-cyan'}"></span>${c}</div>`).join('')}
          </div>
        </div>
        ${rightBlock}
      </div>

      <div class="mono" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid rgba(148,163,184,0.14);padding-top:18px;font-size:13px;color:#64748B;">
        <span>${footerLeft}</span>
        <span style="color:#34D399;">${footerRight}</span>
      </div>
    </div>
  `);
}

function makeArchitectureHtml(width, height) {
  const isSquare = width === height;
  const stages = [
    ['01', 'CLIENT ZK PROVER', 'Ristretto255 Pedersen + 12-bit CDS94\n0 bits of secret cap leave browser'],
    ['02', 'EDGE FIREWALL', 'Prompt-injection quarantine, NFKC\nnormalization, 64 KiB cap, rate limits'],
    ['03', 'DETERMINISTIC ENGINE', 'Zero-LLM compliance rules & policy\nbounds (max_order, daily_cap, MCC)'],
    ['04', 'POST-QUANTUM SEAL', 'Native WebCrypto FIPS 204 ML-DSA-65\n& FIPS 203 ML-KEM-768 envelopes'],
    ['05', 'SQLITE CONSENSUS DO', 'Linearizable transactionSync nullifiers\n+ hash-chained transparency log'],
    ['06', 'OPEN AGENT RAILS', 'MCP 2026-07-28, x402 v2, MPP 402,\nSCITT-ACR JSON & SVG Passports'],
  ];
  const cols = isSquare ? 2 : 3;
  const pad = isSquare ? '64px 56px' : '56px 68px';
  const titleSize = isSquare ? 42 : width >= 1500 ? 48 : 42;
  const cardPad = isSquare ? '22px' : '24px';

  return wrapCard(`
    <div style="position:relative;z-index:2;height:100%;padding:${pad};display:flex;flex-direction:column;justify-content:space-between;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:20px;">
        <div style="display:flex;align-items:center;gap:14px;">
          <div style="width:44px;height:44px;">${EMBLEM_SVG}</div>
          <div>
            <div class="mono" style="font-size:12px;color:#34D399;letter-spacing:0.14em;">SENTINEL PROTOCOL · V5.1.0</div>
            <h1 style="font-size:${titleSize}px;line-height:1.1;font-weight:700;letter-spacing:-0.025em;color:#F8FAFC;">6-Stage Fail-Closed Clearinghouse</h1>
          </div>
        </div>
        ${!isSquare ? `<div class="pill mono"><span class="dot-cyan"></span>POST-QUANTUM · ZERO-KNOWLEDGE</div>` : ''}
      </div>

      <div style="display:grid;grid-template-columns:repeat(${cols}, 1fr);gap:18px;margin:24px 0;">
        ${stages.map(([num, name, desc], idx) => `
          <div style="border-radius:14px;border:1px solid ${idx % 2 === 0 ? 'rgba(16,185,129,0.28)' : 'rgba(6,182,212,0.26)'};background:rgba(11,18,32,0.86);padding:${cardPad};display:flex;flex-direction:column;gap:10px;position:relative;">
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <span class="mono" style="font-size:13px;font-weight:700;color:${idx % 2 === 0 ? '#34D399' : '#22D3EE'};letter-spacing:0.12em;">STAGE ${num}</span>
              <span style="width:10px;height:10px;border-radius:999px;background:${idx % 2 === 0 ? '#10B981' : '#06B6D4'};opacity:0.85;"></span>
            </div>
            <div style="font-size:${isSquare ? 19 : 21}px;font-weight:700;color:#F8FAFC;letter-spacing:-0.01em;">${name}</div>
            <div style="font-size:${isSquare ? 15 : 16}px;line-height:1.45;color:#94A3B8;white-space:pre-line;">${desc}</div>
          </div>
        `).join('')}
      </div>

      <div class="mono" style="display:flex;align-items:center;justify-content:space-between;border-top:1px solid rgba(148,163,184,0.16);padding-top:18px;font-size:13px;color:#64748B;">
        <span>sentinel-gateway.acrn-vault.workers.dev</span>
        <span style="color:#6EE7B7;">FAIL-CLOSED · LINEARIZABLE · ZERO-TRUST</span>
      </div>
    </div>
  `);
}

function makeLogoHtml() {
  return wrapCard(`
    <div style="position:relative;z-index:2;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;">
      <div style="width:280px;height:280px;filter:drop-shadow(0 0 32px rgba(16,185,129,0.28));">${EMBLEM_SVG}</div>
      <div class="mono" style="font-size:18px;font-weight:700;letter-spacing:0.22em;color:#E2E8F0;">SENTINEL</div>
    </div>
  `);
}

const SPECS = [
  {
    file: 'og-home.png',
    width: 1200,
    height: 630,
    html: makeStandardCard({
      eyebrow: 'v5.1.0 · GA',
      title: 'Autonomous <span class="accent">ZK-Blind</span> &amp; Post-Quantum Clearinghouse',
      subtitle: 'Deterministic pre-execution spend guardrails, Ristretto255 zero-knowledge cap proofs, NIST ML-DSA-65 / ML-KEM-768 edge receipts, and linearizable SQLite consensus.',
      chips: ['Ristretto255 CDS94', 'ML-DSA-65 (FIPS 204)', 'ML-KEM-768 (FIPS 203)', 'SQLite DO Ledger'],
      footerLeft: 'sentinel-gateway.acrn-vault.workers.dev',
      footerRight: '0 BITS LEAKED · FAIL-CLOSED',
    }),
  },
  {
    file: 'og-architecture.png',
    width: 1600,
    height: 900,
    html: makeArchitectureHtml(1600, 900),
  },
  {
    file: 'og-architecture-4x3.png',
    width: 1200,
    height: 900,
    html: makeArchitectureHtml(1200, 900),
  },
  {
    file: 'og-architecture-1x1.png',
    width: 1080,
    height: 1080,
    html: makeArchitectureHtml(1080, 1080),
  },
  {
    file: 'og-pricing.png',
    width: 1200,
    height: 630,
    html: makeStandardCard({
      eyebrow: 'OUTCOME RAILS',
      title: 'Zero-Upfront <span class="accent">Outcome-Based</span> Rails',
      subtitle: 'Rail 1A PSP VAS (15 bps, $0.35 cap), Rail 1B Hybrid ($0.12/tx + 15% won), Rail 2 OEM ($0 license, $0.08/seal), and Rail 3 Amazon 1P (80/15/5 split, $49 flat &lt; $500).',
      chips: ['Rail 1A · $0.075-$0.35 cap', 'Rail 1B · $0.12 + 15% won', 'Rail 2 OEM · $0.08/seal', 'Rail 3 · 80/15/5 ($49 &lt;$500)'],
      footerLeft: 'Polar 2026-10 (&lt;$2.5K/mo) · Wire/ACH (~$25 flat &gt;=$2.5K/mo)',
      footerRight: '/pricing',
    }),
  },
  {
    file: 'og-docs.png',
    width: 1200,
    height: 630,
    html: makeStandardCard({
      eyebrow: 'SPECIFICATIONS',
      title: 'Developer <span class="cyan">Specifications</span> &amp; Edge SDK',
      subtitle: 'Stateless MCP 2026-07-28 server discovery, SCITT-ACR JSON receipt projections, Chrome WebMCP bridge, and zero-install ESM SentinelGuard SDK.',
      chips: ['MCP 2026-07-28', 'SCITT-ACR Projection', 'document.modelContext', '/sdk/sentinel-guard.js'],
      footerLeft: 'Open API · Copy-Paste curl &amp; TypeScript Examples',
      footerRight: '/docs',
    }),
  },
  {
    file: 'og-founder.png',
    width: 1200,
    height: 630,
    html: makeStandardCard({
      eyebrow: 'LEADERSHIP',
      title: 'Thenupa <span class="accent">Weerasuriya</span>',
      subtitle: 'Founder &amp; Chief Architect, Sentinel Gateway. Designing deterministic neuro-symbolic clearing engines, zero-knowledge mandate proofs, and post-quantum autonomous commerce infrastructure.',
      chips: ['Zero-Knowledge Proofs', 'Post-Quantum WebCrypto', 'MCP 2026-07-28', 'Consensus Ledgers'],
      rightBlock: `<div style="width:190px;height:190px;border-radius:24px;border:1px solid rgba(52,211,153,0.35);background:rgba(15,23,42,0.85);display:flex;align-items:center;justify-content:center;padding:30px;flex-shrink:0;">${EMBLEM_SVG}</div>`,
      footerLeft: 'github.com/ThenupaDinsara-star/sentinel-gateway',
      footerRight: '/founder',
    }),
  },
  {
    file: 'logo-512.png',
    width: 512,
    height: 512,
    html: makeLogoHtml(),
  },
];

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-og-'));
try {
  for (const spec of SPECS) {
    const htmlPath = path.join(tmpDir, spec.file.replace('.png', '.html'));
    const outPath = path.join(OUT_DIR, spec.file);
    fs.writeFileSync(htmlPath, spec.html, 'utf8');
    execFileSync(
      CHROME,
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--hide-scrollbars',
        `--window-size=${spec.width},${spec.height}`,
        `--screenshot=${outPath}`,
        `file://${htmlPath}`,
      ],
      { stdio: 'pipe' }
    );
    const stat = fs.statSync(outPath);
    if (stat.size < 15 * 1024) {
      throw new Error(`${spec.file} is smaller than 15 KiB (${stat.size} bytes)`);
    }
    console.log(`Generated ${spec.file} (${spec.width}x${spec.height}) — ${stat.size} bytes`);
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
