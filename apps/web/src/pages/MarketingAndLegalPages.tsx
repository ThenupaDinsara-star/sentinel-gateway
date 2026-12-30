import React, { useEffect, useState } from 'react';
import { CheckCircle2, Terminal, Activity, Mail, Shield, ArrowRight, ExternalLink, Layers, UserCheck } from 'lucide-react';
import { saasFetch } from '../lib/saasApi';
import { resolveApiUrl } from '../lib/api';
import {
  computeCountdown,
  computeRailComparator,
  FOUNDING_10_CLOSE_UTC,
  MASTERCARD_GMAP_UTC,
  selectBillingRail,
} from '../../../../packages/shared/src/dealRails';

interface Props {
  route: 'about' | 'founder' | 'pricing' | 'docs' | 'status' | 'contact' | 'privacy' | 'terms' | 'refund' | 'aup';
  navigate: (path: string) => void;
}

export const MarketingAndLegalPages: React.FC<Props> = ({ route, navigate }) => {
  const [health, setHealth] = useState<Record<string, unknown> | null>(null);
  const [ledgerHead, setLedgerHead] = useState<Record<string, unknown> | null>(null);
  const [contactForm, setContactForm] = useState({ name: '', email: '', topic: 'Design Partner / Enterprise', message: '' });
  const [contactResult, setContactResult] = useState<string | null>(null);
  const [contactError, setContactError] = useState<string | null>(null);

  // Pinnacle /pricing live D1 Founding 10 + interactive comparator state
  const [foundingRemaining, setFoundingRemaining] = useState<number | null>(null);
  const [foundingTotal, setFoundingTotal] = useState<number>(10);
  const [treasuryBound, setTreasuryBound] = useState<boolean>(false);
  const [compAov, setCompAov] = useState<number>(250);
  const [compTx, setCompTx] = useState<number>(100000);
  const [prepaidAnnual, setPrepaidAnnual] = useState<boolean>(false);

  useEffect(() => {
    if (route === 'status') {
      void (async () => {
        const [h, l] = await Promise.all([
          fetch(resolveApiUrl('/api/v4/health')).then((r) => r.json()).catch(() => null),
          fetch(resolveApiUrl('/api/v4/ledger/head')).then((r) => r.json()).catch(() => null),
        ]);
        setHealth(h);
        setLedgerHead(l);
      })();
    } else if (route === 'pricing') {
      void fetch(resolveApiUrl('/api/v4/deal-rails'))
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { founding10?: { remainingSlots?: number; totalSlots?: number }; state4Billing?: { x402Enabled?: boolean } } | null) => {
          if (d?.founding10) {
            setFoundingRemaining(typeof d.founding10.remainingSlots === 'number' ? d.founding10.remainingSlots : null);
            setFoundingTotal(typeof d.founding10.totalSlots === 'number' ? d.founding10.totalSlots : 10);
          }
          if (d?.state4Billing) {
            setTreasuryBound(Boolean(d.state4Billing.x402Enabled));
          }
        })
        .catch(() => undefined);
    }
  }, [route]);

  const submitContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactError(null);
    setContactResult(null);
    const res = await saasFetch<{ id?: string }>('/api/v4/support/contact', {
      method: 'POST',
      body: JSON.stringify(contactForm),
    });
    if (!res.ok) {
      setContactError(res.data.error || 'Could not submit inquiry.');
      return;
    }
    setContactResult(`Ticket ${res.data.id || 'recorded'} received. We will respond by email.`);
    setContactForm({ name: '', email: '', topic: 'Design Partner / Enterprise', message: '' });
  };

  if (route === 'about') {
    return (
      <div className="mx-auto max-w-5xl px-4 py-10 space-y-8">
        <div className="space-y-3">
          <p className="text-xs font-mono uppercase tracking-widest text-emerald-500">Institutional Infrastructure</p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2.5">
            <Layers className="h-6 w-6 text-emerald-500 shrink-0" />
            <span>Sentinel Gateway — Autonomous Neuro-Symbolic Clearinghouse</span>
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-3xl">
            Sentinel Gateway implements the Sentinel Protocol Clearinghouse Architecture: a deterministic, fail-closed edge clearing layer that verifies autonomous AI agent spend caps with zero secret disclosure, seals receipts with native WebCrypto post-quantum primitives, and records tamper-evident proofs on a linearizable SQLite consensus ledger.
          </p>
        </div>

        <figure className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-[#050811]">
          <img
            src="/og/og-architecture.png"
            alt="Sentinel Gateway 6-Stage Fail-Closed Clearinghouse Architecture"
            width={1600}
            height={900}
            className="w-full h-auto block"
          />
        </figure>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {[
            ['Deterministic Pre-Execution Clearing', 'Zero-LLM compliance gates enforce max_order_cents, daily_cap_cents, merchant blocklists, and the fail-closed human review kill-switch (C < 0.88).'],
            ['Browser-Side Ristretto255 ZK Proofs', '12-bit Fiat-Shamir CDS94 Sigma OR-proofs over Pedersen commitments prove orderAmount <= secretMaxCap with 0 bits of secret cap leaving the browser.'],
            ['Native Post-Quantum Edge Cryptography', 'NIST FIPS 204 ML-DSA-65 stateless cross-isolate signatures and NIST FIPS 203 ML-KEM-768 + HKDF-SHA-256 + AES-256-GCM sealed payload envelopes.'],
            ['Linearizable SQLite Consensus & Open Rails', 'Atomic transactionSync nullifier burns, hash-chained transparency_log, SCITT-ACR JSON projections, stateless MCP 2026-07-28, and dual-rail x402 v2 / MPP 402.'],
          ].map(([title, body]) => (
            <div key={title} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-5 space-y-1.5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{body}</p>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1320] p-5 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">Official References</div>
            <div className="text-slate-500 flex flex-wrap gap-4" dir="ltr">
              <button type="button" onClick={() => navigate('/founder')} className="text-emerald-500 hover:underline">Founder Profile (/founder)</button>
              <a href="https://github.com/ThenupaDinsara-star/sentinel-gateway" target="_blank" rel="noreferrer" className="text-emerald-500 hover:underline inline-flex items-center gap-1">
                GitHub Repository <ExternalLink className="h-3 w-3" />
              </a>
              <a href="/llms-full.txt" className="text-emerald-500 hover:underline">Architecture Dossier (/llms-full.txt)</a>
            </div>
          </div>
          <button type="button" onClick={() => navigate('/docs')} className="rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 font-medium inline-flex items-center gap-1.5">
            Developer Specs <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  if (route === 'founder') {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 space-y-8">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <p className="text-xs font-mono uppercase tracking-widest text-emerald-500">Executive Leadership</p>
              <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2.5">
                <UserCheck className="h-6 w-6 text-emerald-500 shrink-0" />
                <span>Thenupa Weerasuriya</span>
              </h1>
              <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400">
                Founder &amp; Chief Architect — Sentinel Gateway
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed pt-1">
                Thenupa Weerasuriya is the Founder and Chief Architect of Sentinel Gateway, responsible for the architectural design and implementation of its neuro-symbolic clearing engine, Ristretto255 zero-knowledge mandate verification, native post-quantum WebCrypto edge primitives, and autonomous agentic commerce protocol integrations.
              </p>
            </div>
          </div>

          <figure className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-[#050811]">
            <img
              src="/og/og-founder.png"
              alt="Thenupa Weerasuriya — Founder and Chief Architect, Sentinel Gateway"
              width={1200}
              height={630}
              className="w-full h-auto block"
            />
          </figure>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            {[
              ['Zero-Knowledge Mandate Clearing', 'Authored the client-side Ristretto255 Pedersen commitment and 12-bit Fiat-Shamir CDS94 Sigma OR-proof verifier keeping secret spend caps strictly inside the user browser.'],
              ['Post-Quantum Edge Primitives', 'Engineered stateless cross-isolate NIST FIPS 204 ML-DSA-65 attestation verification and NIST FIPS 203 ML-KEM-768 sealed payload encapsulation on Cloudflare Workers WebCrypto.'],
              ['Neuro-Symbolic Clearing Engine', 'Designed deterministic pre-execution compliance modules, CaMeL prompt-injection quarantine, and the fail-closed human review kill-switch (C < 0.88).'],
              ['Autonomous Commerce Standards', 'Built native interoperability across stateless MCP 2026-07-28, Dual-Rail HTTP 402 (x402 v2 & MPP), UCP, SCITT-ACR JSON projections, and RFC 9421 TAP signatures.'],
            ].map(([area, desc]) => (
              <div key={area} className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-1">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{area}</h2>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{desc}</p>
              </div>
            ))}
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-5 flex flex-wrap gap-4 text-xs" dir="ltr">
            <a href="https://github.com/ThenupaDinsara-star" target="_blank" rel="noreferrer" className="text-emerald-500 hover:underline inline-flex items-center gap-1">
              GitHub: ThenupaDinsara-star <ExternalLink className="h-3 w-3" />
            </a>
            <a href="https://github.com/ThenupaDinsara-star/sentinel-gateway" target="_blank" rel="noreferrer" className="text-emerald-500 hover:underline inline-flex items-center gap-1">
              Repository: sentinel-gateway <ExternalLink className="h-3 w-3" />
            </a>
            <a href="mailto:thenupabusiness@gmail.com" className="text-emerald-500 hover:underline inline-flex items-center gap-1">
              <Mail className="h-3 w-3" /> thenupabusiness@gmail.com
            </a>
          </div>
        </div>
      </div>
    );
  }

  if (route === 'pricing') {
    const f10Countdown = computeCountdown(FOUNDING_10_CLOSE_UTC);
    const gmapCountdown = computeCountdown(MASTERCARD_GMAP_UTC);
    const comp = computeRailComparator(compAov, compTx, (foundingRemaining ?? 10) > 0 && !f10Countdown.closed);
    const billing = selectBillingRail(comp.rail1a.monthlySentinelUsd, {
      treasuryWalletBound: treasuryBound,
      prepaidAnnualCredit: prepaidAnnual,
    });
    const tiers = [
      {
        name: 'Rail 1A — PSP / PayFac VAS',
        price: '15 bps',
        period: 'floor $0.075 · cap $0.35/tx',
        featured: true,
        desc: 'Founding 10 (pre-Mar 1, 2027, 24-mo lock): 10/5 bps ($0.25 Sentinel / $0.10 PSP). Standard: 12/3 bps ($0.29 / $0.06).',
        features: [
          '$0 upfront · 14-day read-only shadow sandbox',
          'Optional 0.10%–0.25% Anchor Warrant strictly post-$50M+ live GMV',
          'Live Chargeflow Prevent ($0.10/scan) vs. Stripe CBP (0.40%) comparator',
          'Auto-switches to Wire/ACH (~$25 flat) >= $2,500/mo',
        ],
        cta: 'Open Pilot DPA',
        action: () => navigate('/legal/pilot-dpa'),
      },
      {
        name: 'Rail 1B & Rail 2 OEM',
        price: '$0.12/tx',
        period: 'or $0.08/seal OEM',
        desc: 'Ultra-Lean Hybrid ($0.08/$0.04 flat + 15% won dispute: 12%/3%) or White-Label OEM ($0 license).',
        features: [
          'Auto-default for lean-margin PayFacs / low-AOV',
          "Rail 2 OEM: $0.08/seal wholesale OR 20% of partner's 25% win fee (5% gross)",
          'Client-side Ristretto255 ZK proofs (0 bits leaked)',
          'SCITT-ACR JSON draft projection (non-CBOR)',
        ],
        cta: 'Run Local Backtest',
        action: () => navigate('/backtest'),
      },
      {
        name: 'Rail 3 — Amazon 1P Recovery',
        price: '80/15/5',
        period: 'Brand / Sentinel / Agency',
        desc: 'Direct brands keep 82% / 18%. Flat $49 fee applies strictly to micro-claims under $500.',
        features: [
          '3%–11% total revenue leak & 0.5%–3% shortage estimator',
          '+$132,840/yr modeled agency profit per 20-brand agency',
          'Loop 2 verifier footer auto-attached on every export',
          'Zero-gate /partners portal with ?ref= attribution',
        ],
        cta: 'Open Amazon 1P Estimator',
        action: () => navigate('/grade/amazon-1p'),
      },
    ];
    return (
      <div className="mx-auto max-w-6xl px-4 py-10 space-y-8">
        <div className="text-center max-w-2xl mx-auto">
          <p className="text-xs font-mono uppercase tracking-widest text-emerald-500">Sentinel v6.0.0 · Outcome-Based Commercial Rails</p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 mt-1">
            Zero-Upfront Outcome-Based Rails
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Zero linear monthly SaaS fees. Start in a 14-day read-only shadow sandbox and align settlement strictly to cleared transactions and recovered claims.
          </p>
        </div>

        {/* Live D1 Founding 10 Scarcity & UTC Countdown Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4">
            <div className="text-slate-500 dark:text-slate-400">Founding 10 Remaining (Live D1)</div>
            <div className="text-lg font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-1" dir="ltr">
              {foundingRemaining !== null ? `${foundingRemaining} / ${foundingTotal} slots open` : `Live / ${foundingTotal} slots`}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4">
            <div className="text-slate-500 dark:text-slate-400">Founding Lock Advantage (100K/mo)</div>
            <div className="text-xs font-mono text-slate-900 dark:text-slate-100 mt-1" dir="ltr">
              $300K/$120K vs $348K/$72K (+$96,000 / 24mo)
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4">
            <div className="text-slate-500 dark:text-slate-400">Founding 10 Close (Mon, Mar 1, 2027)</div>
            <div className="text-lg font-bold font-mono text-slate-900 dark:text-slate-100 mt-1" dir="ltr">
              {f10Countdown.days}d {f10Countdown.hours}h UTC
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4">
            <div className="text-slate-500 dark:text-slate-400">Mastercard GMAP (Thu, Apr 1, 2027)</div>
            <div className="text-lg font-bold font-mono text-slate-900 dark:text-slate-100 mt-1" dir="ltr">
              {gmapCountdown.days}d {gmapCountdown.hours}h UTC
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {tiers.map((t) => (
            <div
              key={t.name}
              className={`rounded-xl border p-6 flex flex-col justify-between ${
                t.featured
                  ? 'border-emerald-500/60 bg-emerald-500/5 dark:bg-emerald-500/10'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320]'
              }`}
            >
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{t.name}</h2>
                <div className="mt-2 flex flex-wrap items-baseline gap-1.5">
                  <span className="text-3xl font-bold text-slate-900 dark:text-slate-100">{t.price}</span>
                  <span className="text-xs text-slate-500">{t.period}</span>
                </div>
                <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">{t.desc}</p>
                <ul className="mt-5 space-y-2 text-xs text-slate-700 dark:text-slate-300">
                  {t.features.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <button
                type="button"
                onClick={t.action}
                className="mt-6 w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium py-2.5 flex items-center justify-center gap-2"
              >
                <span>{t.cta}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>

        {/* Interactive Deal & Domestic Wire/ACH Savings Comparator */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Interactive Deal &amp; Wire/ACH Savings Comparator
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Powered by <code dir="ltr">dealRails.ts</code> comparing Rail 1A vs. Rail 1B vs. Chargeflow Prevent vs. Stripe CBP.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={prepaidAnnual}
                onChange={(e) => setPrepaidAnnual(e.target.checked)}
                className="rounded border-slate-400"
              />
              <span>15% Prepaid Annual Credit Toggle</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <label className="space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Average Order Value (AOV)</span>
                <span className="font-mono font-semibold" dir="ltr">${compAov}</span>
              </div>
              <input
                type="range"
                min={25}
                max={600}
                step={5}
                value={compAov}
                onChange={(e) => setCompAov(Number(e.target.value))}
                className="w-full accent-emerald-500"
              />
            </label>
            <label className="space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Monthly Transactions</span>
                <span className="font-mono font-semibold" dir="ltr">{compTx.toLocaleString()}</span>
              </div>
              <input
                type="range"
                min={10000}
                max={500000}
                step={10000}
                value={compTx}
                onChange={(e) => setCompTx(Number(e.target.value))}
                className="w-full accent-emerald-500"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-3">
              <div className="text-slate-500">Rail 1A (Founding 10)</div>
              <div className="text-base font-bold font-mono mt-1" dir="ltr">${comp.rail1a.monthlySentinelUsd.toLocaleString()}/mo</div>
              <div className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5" dir="ltr">PSP profit: +${comp.rail1a.annualPspProfitUsd.toLocaleString()}/yr</div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <div className="text-slate-500">Rail 1B ($0.12 + 15%)</div>
              <div className="text-base font-bold font-mono mt-1" dir="ltr">${comp.rail1b.monthlySentinelUsd.toLocaleString()}/mo</div>
              <div className="text-[11px] text-slate-500 mt-0.5" dir="ltr">PSP profit: +${comp.rail1b.annualPspProfitUsd.toLocaleString()}/yr</div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <div className="text-slate-500">Chargeflow Prevent ($0.10/scan)</div>
              <div className="text-base font-bold font-mono mt-1" dir="ltr">${comp.chargeflowPreventMonthlyUsd.toLocaleString()}/mo</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Effective Jan 1, 2027</div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <div className="text-slate-500">Stripe CBP (0.40% GMV)</div>
              <div className="text-base font-bold font-mono mt-1" dir="ltr">${comp.stripeCbpMonthlyUsd.toLocaleString()}/mo</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Uncapped % of GMV</div>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090D16] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                State 4 Billing Rail Auto-Switch:{' '}
                <span className="text-emerald-500 font-mono" dir="ltr">
                  {billing.recommendedRail === 'wire_ach_flat'
                    ? 'B2B Wire/ACH (~$25 flat)'
                    : 'Polar.sh (Polar-Version: 2026-10)'}
                </span>
              </div>
              <div className="text-slate-500" dir="ltr">
                Annual Wire/ACH savings vs. Polar Scale (3.4% + $0.30):{' '}
                <strong className="text-slate-900 dark:text-slate-100">${billing.annualSavingsVsPolarUsd.toLocaleString()}/yr</strong>
                {billing.prepaidAnnualCreditDiscountPct > 0
                  ? ` · 15% Annual Credit Net: $${billing.prepaidAnnualNetUsd.toLocaleString()}/yr`
                  : ''}
              </div>
            </div>
            <div className="text-[11px] font-mono text-slate-500" dir="ltr">
              x402 Base USDC: {treasuryBound ? 'Enabled' : 'Unbound (Standby)'}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1320] p-5 text-xs text-slate-600 dark:text-slate-400 space-y-2">
          <p className="font-semibold text-slate-900 dark:text-slate-100">State 4 Billing Rail Switcher &amp; Agentic x402 v2 Tollgate</p>
          <p>
            Monthly bills under $2,500/mo settle via Polar.sh (<code dir="ltr">Polar-Version: 2026-10</code>). Bills &gt;= $2,500/mo auto-switch to B2B Wire/ACH (~$25 flat) or <code dir="ltr">x402</code> Base USDC (when <code dir="ltr">TREASURY_WALLET</code> is bound), saving ~$9,904/yr at $25K/mo PSP and ~$13,253/yr at $33.2K/mo agency.
            See our <button type="button" onClick={() => navigate('/refund')} className="text-emerald-500 underline">Refund Policy</button>.
          </p>
        </div>
      </div>
    );
  }

  if (route === 'docs') {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://sentinel-gateway.acrn-vault.workers.dev';
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Terminal className="h-6 w-6 text-emerald-500" />
            <span>Developer Quickstart &amp; API Reference</span>
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Zero-install Edge SDK, stateless MCP 2026-07-28, and REST endpoints.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">1. Zero-Install JavaScript / TypeScript SDK</h2>
          <pre dir="ltr" className="rounded-lg bg-slate-950 text-emerald-300 p-4 text-xs overflow-x-auto">
{`import { SentinelGuard } from "${origin}/sdk/sentinel-guard.js";

const guard = new SentinelGuard({ apiKey: "sg_live_YOUR_KEY" });
const health = await guard.getHealth();
const discovery = await guard.discoverMcp();
const receipt = await guard.verifyBlindMandate(blindProofPayload);`}
          </pre>

          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">2. curl — Stateless MCP 2026-07-28 Discovery</h2>
          <pre dir="ltr" className="rounded-lg bg-slate-950 text-slate-200 p-4 text-xs overflow-x-auto">
{`curl -sX POST "${origin}/api/v4/mcp" \\
  -H "Content-Type: application/json" \\
  -H "MCP-Protocol-Version: 2026-07-28" \\
  -H "Authorization: Bearer sg_live_YOUR_KEY" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"server/discover"}'`}
          </pre>

          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">3. Key Endpoints &amp; Error Codes</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono" dir="ltr">
            <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800">POST /api/v4/zk/verify-cap — Blind 12-bit CDS94 verify</div>
            <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800">GET /api/v4/pqc/kem-key — NIST FIPS 203 ML-KEM-768</div>
            <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800">POST /api/v4/pqc/sealed-verify — KEM + AES-256-GCM</div>
            <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800">GET /api/v4/ledger/acr/:leaf — SCITT-ACR JSON</div>
            <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800">403 ZK_PROOF_INVALID / POLICY_VIOLATION</div>
            <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800">409 DOUBLE_SPEND_NULLIFIER_REJECTED</div>
          </div>
        </div>
      </div>
    );
  }

  if (route === 'status') {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 space-y-6">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
          <Activity className="h-6 w-6 text-emerald-500" />
          <span>Operational Status &amp; Transparency Head</span>
        </h1>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">Edge Health (/api/v4/health)</h2>
            <pre dir="ltr" className="text-xs font-mono text-slate-700 dark:text-slate-300 overflow-x-auto">
              {health ? JSON.stringify(health, null, 2) : 'Loading health...'}
            </pre>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">SQLite Consensus Head (/api/v4/ledger/head)</h2>
            <pre dir="ltr" className="text-xs font-mono text-slate-700 dark:text-slate-300 overflow-x-auto">
              {ledgerHead ? JSON.stringify(ledgerHead, null, 2) : 'Loading ledger head...'}
            </pre>
          </div>
        </div>
      </div>
    );
  }

  if (route === 'contact') {
    return (
      <div className="mx-auto max-w-xl px-4 py-10">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-6 space-y-4">
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Mail className="h-5 w-5 text-emerald-500" />
            <span>Contact &amp; Design Partner Support</span>
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Reach Sentinel Gateway engineering for production onboarding, enterprise limits, billing questions, or security disclosures.
          </p>
          {contactError && <div className="p-3 rounded bg-rose-500/10 text-rose-500 text-xs">{contactError}</div>}
          {contactResult && <div className="p-3 rounded bg-emerald-500/10 text-emerald-500 text-xs">{contactResult}</div>}
          <form onSubmit={submitContact} className="space-y-3">
            <input
              type="text"
              required
              placeholder="Your Name"
              value={contactForm.name}
              onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-sm"
            />
            <input
              type="email"
              required
              dir="ltr"
              placeholder="you@company.com"
              value={contactForm.email}
              onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-sm"
            />
            <select
              value={contactForm.topic}
              onChange={(e) => setContactForm({ ...contactForm, topic: e.target.value })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-sm"
            >
              <option>Design Partner / Enterprise</option>
              <option>Billing &amp; Invoices</option>
              <option>Security / Responsible Disclosure</option>
              <option>Technical Support</option>
            </select>
            <textarea
              required
              rows={4}
              placeholder="How can we help?"
              value={contactForm.message}
              onChange={(e) => setContactForm({ ...contactForm, message: e.target.value })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2 text-sm"
            />
            <button type="submit" className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium py-2.5">
              Submit Inquiry
            </button>
          </form>
        </div>
      </div>
    );
  }

  const legalContent: Record<'privacy' | 'terms' | 'refund' | 'aup', { title: string; sections: string[] }> = {
    privacy: {
      title: 'Privacy Policy — Sentinel Gateway',
      sections: [
        'Sentinel Gateway minimizes personal data by design. Zero-knowledge blind cap proofs (Ristretto255 Pedersen + 12-bit CDS94) are verified without transmitting or storing secretMaxCap when generated in local browser mode.',
        'Account records store your email address, PBKDF2-SHA256 salted password hash, workspace membership, hashed API keys, policy rules, and usage telemetry in Cloudflare D1.',
        'You may export all workspace records in JSON or permanently delete your account from Dashboard -> Settings at any time. For privacy requests, contact us via /contact.',
      ],
    },
    terms: {
      title: 'Terms of Service — Sentinel Gateway',
      sections: [
        'Sentinel Gateway provides cryptographic verification, spend-policy guardrails, and transparency logging software. Sentinel Gateway is NOT legal advice, NOT a bank, NOT a customs broker, and NOT an FTA-accredited ASP.',
        'You are responsible for safeguarding your API keys and configuring spend caps and merchant allow/block rules appropriate for your autonomous agents.',
        'Paid subscriptions are billed via Polar.sh as Merchant of Record. Service availability and rate limits apply per your selected plan tier.',
      ],
    },
    refund: {
      title: 'Refund & Cancellation Policy — Sentinel Gateway',
      sections: [
        'All commercial rails operate $0 upfront month-to-month with 1-click cancellation from Dashboard -> Billing -> Manage Subscription.',
        'Settlements under $2,500/mo processed via Polar.sh (Merchant of Record, Polar-Version: 2026-10) may request a refund within 14 days of initial charge via /contact.',
        'Optional prepaid annual credit balances are prorated per the executed Mutual Pilot DPA & Founding 10 Addendum.',
      ],
    },
    aup: {
      title: 'Acceptable Use Policy — Sentinel Gateway',
      sections: [
        'You may not use Sentinel Gateway to facilitate fraudulent chargebacks, unauthorized payment instrument testing, denial-of-service attacks, or circumvention of lawful sanctions.',
        'Automated abuse, credential stuffing, or attempts to bypass rate limits or SSRF webhook restrictions will result in immediate workspace suspension.',
      ],
    },
  };

  const doc = legalContent[route];
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-6 space-y-4">
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
          <Shield className="h-5 w-5 text-emerald-500" />
          <span>{doc.title}</span>
        </h1>
        <p className="text-xs text-slate-500">Effective Date: December 29, 2026</p>
        <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
          {doc.sections.map((s) => (
            <p key={s}>{s}</p>
          ))}
        </div>
      </div>
    </div>
  );
};
