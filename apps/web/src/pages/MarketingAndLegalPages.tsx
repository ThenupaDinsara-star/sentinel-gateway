import React, { useEffect, useState } from 'react';
import { CheckCircle2, Terminal, Activity, Mail, Shield, ArrowRight } from 'lucide-react';
import { saasFetch } from '../lib/saasApi';
import { resolveApiUrl } from '../lib/api';

interface Props {
  route: 'pricing' | 'docs' | 'status' | 'contact' | 'privacy' | 'terms' | 'refund' | 'aup';
  navigate: (path: string) => void;
}

export const MarketingAndLegalPages: React.FC<Props> = ({ route, navigate }) => {
  const [health, setHealth] = useState<Record<string, unknown> | null>(null);
  const [ledgerHead, setLedgerHead] = useState<Record<string, unknown> | null>(null);
  const [contactForm, setContactForm] = useState({ name: '', email: '', topic: 'Design Partner / Enterprise', message: '' });
  const [contactResult, setContactResult] = useState<string | null>(null);
  const [contactError, setContactError] = useState<string | null>(null);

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

  if (route === 'pricing') {
    const tiers = [
      {
        name: 'Free Sandbox',
        price: '$0',
        period: '/month',
        desc: 'For local prototypes, agent evaluation, and public cryptographic proofs.',
        features: ['1,000 API verifications / mo', '2 active API keys', '2 spend policies', '1 workspace member', 'Client-side ZK prover & SQLite ledger'],
        cta: 'Start Free',
        action: () => navigate('/signup'),
      },
      {
        name: 'Pro',
        price: '$49',
        period: '/month',
        featured: true,
        desc: 'For production AI agent teams enforcing caps, webhooks, and PQC receipts.',
        features: ['50,000 API verifications / mo', '10 active API keys', '20 spend policies + HMAC webhooks', '5 team members with RBAC', 'Priority Polar Merchant-of-Record billing'],
        cta: 'Upgrade to Pro',
        action: () => navigate('/dashboard?tab=billing'),
      },
      {
        name: 'Scale',
        price: '$299',
        period: '/month',
        desc: 'For high-throughput autonomous commerce platforms & clearinghouses.',
        features: ['500,000 API verifications / mo', '100 active API keys', '100 spend policies & IP allowlists', '25 team members with RBAC', 'Full audit exports & SLA support'],
        cta: 'Choose Scale',
        action: () => navigate('/dashboard?tab=billing'),
      },
    ];
    return (
      <div className="mx-auto max-w-6xl px-4 py-10 space-y-8">
        <div className="text-center max-w-2xl mx-auto">
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100">
            Transparent Clearinghouse Pricing
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Cryptographic proof generation in your browser is always zero-cost. Pay only for managed policy enforcement, ledger telemetry, and team governance.
          </p>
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
                <div className="mt-2 flex items-baseline gap-1">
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

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1320] p-5 text-xs text-slate-600 dark:text-slate-400 space-y-2">
          <p className="font-semibold text-slate-900 dark:text-slate-100">Billing, Taxes &amp; Agentic x402 v2 Tollgate</p>
          <p>
            Subscriptions are processed via Polar.sh (Merchant of Record, handling global VAT/sales tax and receipts).
            Unauthenticated autonomous AI agents calling <code dir="ltr">/api/v4/mcp</code> beyond the free daily allowance receive dual-rail HTTP 402 challenges (<code dir="ltr">PAYMENT-REQUIRED</code> x402 v2 + <code dir="ltr">WWW-Authenticate: Payment</code> MPP).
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
        'You may cancel your Pro ($49/mo) or Scale ($299/mo) subscription at any time from Dashboard -> Billing -> Manage Subscription. Access continues until the end of the current billing period.',
        'First-time paid subscribers may request a full refund within 14 days of initial purchase if the service does not meet expectations by contacting support at /contact.',
        'Approved refunds are processed through Polar.sh (Merchant of Record) back to the original payment method.',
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
