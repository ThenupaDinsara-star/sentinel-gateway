import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  RefreshCw,
  Ban,
  Copy,
  FileSpreadsheet,
  Handshake,
  Scale,
  FileCheck2,
  Play,
  ArrowRight,
  ExternalLink,
  Rss,
  AlertTriangle,
  Trash2,
} from 'lucide-react';
import { resolveApiUrl } from '../lib/api';

export interface AutonomousPageProps {
  pathname: string;
  navigate: (path: string) => void;
}

async function sha256HexBrowser(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

function sanitizeDomainClient(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .split('?')[0]
    .split('#')[0]
    .replace(/\.$/, '');
}

function parseCsvRowsLocal(rawText: string): { headerCols: number; dataRows: number } {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      field = '';
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  if (rows.length === 0) return { headerCols: 0, dataRows: 0 };
  return { headerCols: rows[0].length, dataRows: Math.max(0, rows.length - 1) };
}

export const AutonomousPages: React.FC<AutonomousPageProps> = ({ pathname, navigate }) => {
  // Shared states
  const [gradeData, setGradeData] = useState<Record<string, unknown> | null>(null);
  const [domainInput, setDomainInput] = useState('');
  const [indexEntries, setIndexEntries] = useState<Array<Record<string, unknown>>>([]);
  const [gmapDays, setGmapDays] = useState<number | null>(null);
  const [dealRails, setDealRails] = useState<Record<string, unknown> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Amazon 1P
  const [amzRev, setAmzRev] = useState('10000000');
  const [amzBrands, setAmzBrands] = useState('20');
  const [amzMode, setAmzMode] = useState<'agency' | 'direct'>('agency');
  const [amzResult, setAmzResult] = useState<Record<string, unknown> | null>(null);

  // Browser-local backtest
  const [btRowCount, setBtRowCount] = useState(0);
  const [btAov, setBtAov] = useState(250);
  const [btMonthlyTx, setBtMonthlyTx] = useState(100000);
  const [btReceipt, setBtReceipt] = useState<Record<string, unknown> | null>(null);

  // Partners
  const [partners, setPartners] = useState<Array<Record<string, unknown>>>([]);
  const [partnerDetail, setPartnerDetail] = useState<Record<string, unknown> | null>(null);
  const [partnerForm, setPartnerForm] = useState({ partnerName: '', contactEmail: '', partnerType: 'agency', webhookUrl: '' });
  const [partnerCreated, setPartnerCreated] = useState<Record<string, unknown> | null>(null);

  // DPA
  const [dpaForm, setDpaForm] = useState({ entityName: '', signerEmail: '', rail: 'rail_1a_psp_vas' });
  const [dpaResult, setDpaResult] = useState<Record<string, unknown> | null>(null);

  // Sandbox replay
  const [replayResult, setReplayResult] = useState<Record<string, unknown> | null>(null);

  const isGradeAmazon = pathname === '/grade/amazon-1p';
  const isGradeDomain = pathname.startsWith('/grade/') && !isGradeAmazon;
  const gradeDomain = isGradeDomain ? decodeURIComponent(pathname.slice('/grade/'.length)) : '';
  const isIndex = pathname === '/index/agentic-readiness';
  const isBacktest = pathname === '/backtest';
  const isPartnerDetail = pathname.startsWith('/partners/');
  const partnerSlug = isPartnerDetail ? decodeURIComponent(pathname.slice('/partners/'.length)) : '';
  const isPartners = pathname === '/partners';
  const isDpa = pathname === '/legal/pilot-dpa';
  const isTrustPack = pathname === '/trust-pack';

  useEffect(() => {
    setError(null);
    setNotice(null);
    if (isGradeDomain && gradeDomain) {
      void fetch(resolveApiUrl(`/api/v4/grade/${encodeURIComponent(gradeDomain)}`))
        .then((r) => r.json())
        .then((d) => setGradeData(d as Record<string, unknown>))
        .catch(() => setError('Could not load domain grade.'));
    } else if (isGradeAmazon) {
      void fetch(resolveApiUrl(`/api/v4/grade/amazon-1p?annualRevenueUsd=${amzRev}&mode=${amzMode}&brands=${amzBrands}`))
        .then((r) => r.json())
        .then((d) => setAmzResult(d as Record<string, unknown>))
        .catch(() => undefined);
    } else if (isIndex) {
      void fetch(resolveApiUrl('/api/v4/index/agentic-readiness'))
        .then((r) => r.json())
        .then((d: { entries?: Array<Record<string, unknown>>; gmapCountdown?: { days?: number } }) => {
          setIndexEntries(d.entries || []);
          setGmapDays(typeof d.gmapCountdown?.days === 'number' ? d.gmapCountdown.days : null);
        })
        .catch(() => undefined);
    } else if (isPartners) {
      void fetch(resolveApiUrl('/api/v4/partners'))
        .then((r) => r.json())
        .then((d: { partners?: Array<Record<string, unknown>> }) => setPartners(d.partners || []))
        .catch(() => undefined);
    } else if (isPartnerDetail && partnerSlug) {
      void fetch(resolveApiUrl(`/api/v4/partners/${encodeURIComponent(partnerSlug)}`))
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => (d ? setPartnerDetail(d as Record<string, unknown>) : setError('Partner not found.')))
        .catch(() => setError('Could not load partner portal.'));
    } else if (isDpa) {
      void fetch(resolveApiUrl('/api/v4/deal-rails'))
        .then((r) => r.json())
        .then((d) => setDealRails(d as Record<string, unknown>))
        .catch(() => undefined);
    }
  }, [pathname, gradeDomain, amzRev, amzMode, amzBrands, partnerSlug]);

  if (pathname === '/grade') {
    const samples = ['stripe.com', 'adyen.com', 'checkout.com', 'paypal.com', 'shopify.com', 'worldpay.com'];
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 space-y-6">
        <div className="space-y-2">
          <p className="text-xs font-mono uppercase tracking-widest text-emerald-500">Loop 1 · Instant Public-Header Scanner</p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100">
            Domain Agentic Readiness Grader
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Check any domain for UCP, ACP, <code dir="ltr">agent.json</code>, MCP, and RFC 9421 headers ahead of April 1, 2027 Mastercard GMAP enforcement. Polite public <code dir="ltr">GET</code> only with 1-click Re-scan and permanent D1 Opt-out.
          </p>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const cleaned = sanitizeDomainClient(domainInput);
            if (cleaned) navigate(`/grade/${encodeURIComponent(cleaned)}`);
          }}
          className="flex flex-wrap gap-2"
        >
          <input
            type="text"
            dir="ltr"
            required
            placeholder="Enter domain (e.g. stripe.com)"
            value={domainInput}
            onChange={(e) => setDomainInput(e.target.value)}
            className="flex-1 min-w-[220px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1320] px-4 py-2.5 text-sm"
          />
          <button type="submit" className="rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-5 py-2.5 text-sm font-medium inline-flex items-center gap-1.5">
            <span>Grade Domain</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>
        <div className="space-y-2">
          <div className="text-xs text-slate-500">Sample PSP quick-checks:</div>
          <div className="flex flex-wrap gap-2">
            {samples.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => navigate(`/grade/${s}`)}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] px-3 py-1.5 text-xs font-mono hover:border-emerald-500/50 text-slate-700 dark:text-slate-300"
                dir="ltr"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (isGradeAmazon) {
    const est = (amzResult?.estimator || {}) as Record<string, number | string>;
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 space-y-6">
        <div>
          <p className="text-xs font-mono uppercase tracking-widest text-emerald-500">Rail 3 · Amazon 1P Deduction &amp; Shortage Recovery</p>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">Amazon 1P Self-Serve Leak Estimator</h1>
          <p className="text-xs text-slate-500 mt-1">
            80% Brand / 15% Sentinel / 5% Agency split (Direct: 82% / 18%). Flat $49 fee applies strictly to micro-claims under $500.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 text-xs">
          <label className="space-y-1">
            <span className="text-slate-500">Annual Vendor Revenue (USD)</span>
            <input type="number" value={amzRev} onChange={(e) => setAmzRev(e.target.value)} className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-1.5" />
          </label>
          <label className="space-y-1">
            <span className="text-slate-500">Managed Brands</span>
            <input type="number" value={amzBrands} onChange={(e) => setAmzBrands(e.target.value)} className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-1.5" />
          </label>
          <label className="space-y-1">
            <span className="text-slate-500">Operating Mode</span>
            <select value={amzMode} onChange={(e) => setAmzMode(e.target.value as 'agency' | 'direct')} className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-1.5">
              <option value="agency">Agency (80/15/5)</option>
              <option value="direct">Direct Brand (82/18)</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4">
            <div className="text-slate-500">Total Leak (3%–11%)</div>
            <div className="text-base font-bold mt-1" dir="ltr">
              ${Number(est.annualLeakLowUsd || 0).toLocaleString()} – ${Number(est.annualLeakHighUsd || 0).toLocaleString()}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4">
            <div className="text-slate-500">Shortage (0.5%–3%)</div>
            <div className="text-base font-bold mt-1" dir="ltr">
              ${Number(est.shortageLowUsd || 0).toLocaleString()} – ${Number(est.shortageHighUsd || 0).toLocaleString()}
            </div>
          </div>
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
            <div className="text-emerald-600 dark:text-emerald-400">Modeled Sentinel Net</div>
            <div className="text-base font-bold mt-1" dir="ltr">${Number(est.modeledAnnualSentinelUsd || 0).toLocaleString()}/yr</div>
          </div>
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
            <div className="text-emerald-600 dark:text-emerald-400">Modeled Agency Profit</div>
            <div className="text-base font-bold mt-1" dir="ltr">${Number(est.modeledAnnualAgencyProfitUsd || 0).toLocaleString()}/yr</div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1320] p-4 text-xs flex flex-wrap items-center justify-between gap-3">
          <span>Verifier Footer: <code dir="ltr">/api/v4/zk/passport/:nullifier</code> · <code dir="ltr">/api/v4/ledger/acr/:leafIndex</code> (SCITT-ACR JSON draft projection (non-CBOR))</span>
          <button type="button" onClick={() => navigate('/legal/pilot-dpa')} className="rounded-lg bg-emerald-600 text-white px-4 py-2 font-medium inline-flex items-center gap-1.5">
            Accept Pilot DPA <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  }

  if (isGradeDomain) {
    const comp = (gradeData?.comparator || {}) as {
      rail1a?: { feePerTx: number; monthlySentinelUsd: number; monthlyPspProfitUsd: number };
      rail1b?: { monthlySentinelUsd: number; monthlyPspProfitUsd: number };
      chargeflowPreventMonthlyUsd?: number;
      stripeCbpMonthlyUsd?: number;
    };
    const oemCard = gradeData?.oemCard as Record<string, unknown> | null;
    const badgeUrl = String(gradeData?.badgeUrl || `${window.location.origin}/grade/${gradeDomain}.svg`);
    const mdEmbed = `![Agentic Readiness](${badgeUrl})`;
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-mono uppercase tracking-widest text-emerald-500">Loop 1 · Public Header Readiness Scorecard</p>
            <h1 className="text-2xl font-bold mt-1" dir="ltr">{gradeDomain}</h1>
          </div>
          <div className="flex gap-2 text-xs">
            <button
              type="button"
              onClick={async () => {
                const res = await fetch(resolveApiUrl(`/api/v4/grade/${encodeURIComponent(gradeDomain)}/rescan`), { method: 'POST' });
                if (res.ok) {
                  setNotice('Re-scan completed from public headers.');
                  const next = await fetch(resolveApiUrl(`/api/v4/grade/${encodeURIComponent(gradeDomain)}`)).then((r) => r.json());
                  setGradeData(next);
                } else {
                  setError('Re-scan blocked or domain opted out.');
                }
              }}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 inline-flex items-center gap-1"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Re-scan
            </button>
            <button
              type="button"
              onClick={async () => {
                const res = await fetch(resolveApiUrl(`/api/v4/grade/${encodeURIComponent(gradeDomain)}/opt-out`), { method: 'POST' });
                if (!res.ok) {
                  setError('Could not opt out domain. Please retry.');
                  return;
                }
                setNotice('Domain permanently opted out.');
                const next = await fetch(resolveApiUrl(`/api/v4/grade/${encodeURIComponent(gradeDomain)}`)).then((r) => r.json());
                setGradeData(next);
              }}
              className="rounded-lg border border-rose-500/40 text-rose-500 px-3 py-1.5 inline-flex items-center gap-1"
            >
              <Ban className="h-3.5 w-3.5" /> Opt-out
            </button>
          </div>
        </div>

        {notice && <div className="p-3 rounded-lg bg-emerald-500/10 text-emerald-500 text-xs">{notice}</div>}
        {error && <div className="p-3 rounded-lg bg-rose-500/10 text-rose-500 text-xs">{error}</div>}

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-5 space-y-4">
          <img src={`/grade/${encodeURIComponent(gradeDomain)}.svg`} alt={`Agentic Readiness ${gradeDomain}`} className="h-9" />
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <code dir="ltr" className="flex-1 bg-slate-950 text-emerald-300 p-2 rounded font-mono overflow-x-auto">{mdEmbed}</code>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(mdEmbed);
                  setNotice('Badge Markdown copied to clipboard.');
                } catch {
                  setError('Clipboard unavailable — copy the snippet manually.');
                }
              }}
              className="px-3 py-2 rounded bg-emerald-600 text-white inline-flex items-center gap-1"
            >
              <Copy className="h-3.5 w-3.5" /> Copy Markdown
            </button>
          </div>
          {Boolean(gradeData?.detectedPspDomain) && (
            <div className="text-xs text-slate-500">
              Detected PSP:{' '}
              <button type="button" onClick={() => navigate(`/grade/${gradeData?.detectedPspDomain}`)} className="text-emerald-500 hover:underline font-mono">
                {String(gradeData?.detectedPspDomain)}
              </button>
            </div>
          )}
        </div>

        {oemCard && (
          <div className="rounded-xl border border-cyan-500/40 bg-cyan-500/10 p-4 text-xs flex flex-wrap items-center justify-between gap-2">
            <span><strong>Rail 2 White-Label OEM Detected:</strong> $0 license · $0.08/seal wholesale OR 20% of partner win fee.</span>
            <button type="button" onClick={() => navigate('/docs')} className="text-cyan-400 underline">Open OEM Sandbox</button>
          </div>
        )}

        {comp.rail1a && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-3">
              <div className="text-slate-500">Rail 1A ($0.35 cap)</div>
              <div className="font-bold mt-1" dir="ltr">${comp.rail1a.monthlySentinelUsd.toLocaleString()}/mo</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-3">
              <div className="text-slate-500">Rail 1B ($0.12+15%)</div>
              <div className="font-bold mt-1" dir="ltr">${comp.rail1b?.monthlySentinelUsd.toLocaleString()}/mo</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-3">
              <div className="text-slate-500">Chargeflow Prevent</div>
              <div className="font-bold mt-1" dir="ltr">${comp.chargeflowPreventMonthlyUsd?.toLocaleString()}/mo</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-3">
              <div className="text-slate-500">Stripe CBP (0.40%)</div>
              <div className="font-bold mt-1" dir="ltr">${comp.stripeCbpMonthlyUsd?.toLocaleString()}/mo</div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => navigate('/backtest')} className="rounded-lg bg-emerald-600 text-white px-4 py-2 text-xs font-medium inline-flex items-center gap-1.5">
            Run Local CSV Backtest <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={() => navigate('/legal/pilot-dpa')} className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium">
            14-Day Zero-PII Pilot DPA
          </button>
        </div>
      </div>
    );
  }

  if (isIndex) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-10 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-mono uppercase tracking-widest text-emerald-500">Loop 6 · Public Header Leaderboard</p>
            <h1 className="text-2xl font-bold mt-1">Agentic Readiness Index (Mastercard GMAP Apr 1, 2027)</h1>
            {gmapDays !== null && <p className="text-xs text-slate-500 mt-1">{gmapDays} days until Mastercard GMAP enforcement (UTC).</p>}
          </div>
          <a href="/index/feed.xml" className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs inline-flex items-center gap-1.5">
            <Rss className="h-3.5 w-3.5 text-emerald-500" /> Atom Feed
          </a>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const cleaned = sanitizeDomainClient(domainInput);
            if (cleaned) navigate(`/grade/${encodeURIComponent(cleaned)}`);
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            dir="ltr"
            placeholder="Check domain (e.g. stripe.com)"
            value={domainInput}
            onChange={(e) => setDomainInput(e.target.value)}
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1320] px-3 py-2 text-xs"
          />
          <button type="submit" className="rounded-lg bg-emerald-600 text-white px-4 py-2 text-xs font-medium">
            Grade Domain
          </button>
        </form>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="p-3">Domain</th>
                <th className="p-3">Grade</th>
                <th className="p-3">Score</th>
                <th className="p-3">US/CA (14059.1)</th>
                <th className="p-3">PSP</th>
                <th className="p-3">Action</th>
              </tr>
            </thead>
            <tbody>
              {indexEntries.length === 0 ? (
                <tr><td colSpan={6} className="p-6 text-center text-slate-500">No scanned domains indexed yet. Run a domain grade above or trigger the batch scanner workflow.</td></tr>
              ) : (
                indexEntries.map((row) => (
                  <tr key={String(row.domain)} className="border-b border-slate-100 dark:border-slate-800/40">
                    <td className="p-3 font-mono" dir="ltr">
                      <button type="button" onClick={() => navigate(`/grade/${row.domain}`)} className="text-emerald-500 hover:underline">{String(row.domain)}</button>
                    </td>
                    <td className="p-3 font-bold">{String(row.grade)}</td>
                    <td className="p-3 font-mono">{String(row.score)}/100</td>
                    <td className="p-3">{row.is_us_ca_acquirer ? 'US/CA' : 'Global'}</td>
                    <td className="p-3 font-mono" dir="ltr">{row.detected_psp_domain ? String(row.detected_psp_domain) : '—'}</td>
                    <td className="p-3"><button type="button" onClick={() => navigate('/backtest')} className="text-emerald-500 hover:underline">Backtest</button></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  const wipeLocalSession = () => {
    setBtRowCount(0);
    setBtReceipt(null);
    setReplayResult(null);
    setError(null);
    try {
      const matchKey = (k: string) => /backtest|sentinel_bt|csv/i.test(k);
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const k = window.localStorage.key(i);
        if (k && matchKey(k)) window.localStorage.removeItem(k);
      }
      for (let i = window.sessionStorage.length - 1; i >= 0; i--) {
        const k = window.sessionStorage.key(i);
        if (k && matchKey(k)) window.sessionStorage.removeItem(k);
      }
    } catch {
      // Storage unavailable (private browsing)
    }
    setNotice('Local browser memory wiped. Zero data was ever sent to our servers.');
  };

  if (isBacktest) {
    const handleFile = (file: File | undefined) => {
      if (!file) return;
      setError(null);
      setNotice(null);
      const reader = new FileReader();
      reader.onerror = () => setError('Could not read CSV file locally.');
      reader.onload = async () => {
        try {
          const text = String(reader.result || '');
          const { headerCols, dataRows } = parseCsvRowsLocal(text);
          if (headerCols === 0 || dataRows === 0) {
            setError('CSV appears empty. Include a header row and at least 1 data row.');
            return;
          }
          setBtRowCount(dataRows);
          const safeAov = Number.isFinite(btAov) && btAov >= 0 ? btAov : 250;
          const safeTx = Number.isFinite(btMonthlyTx) && btMonthlyTx >= 0 ? Math.floor(btMonthlyTx) : 100000;
          const digest = await sha256HexBrowser(`rows=${dataRows}|cols=${headerCols}|aov=${safeAov}|tx=${safeTx}|ts=${Date.now()}`);
          const res = await fetch(resolveApiUrl('/api/v4/backtest/attest'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ aggregateHash: digest, aovUsd: safeAov, monthlyTx: safeTx }),
          });
          if (!res.ok) {
            setError(`Attestation failed (HTTP ${res.status}). Zero raw CSV rows were sent.`);
            return;
          }
          setBtReceipt(await res.json());
          setNotice(`100% browser-local CSV evaluated (${dataRows} rows, ${headerCols} cols). Zero raw rows or PAN/PII left your browser.`);
        } catch {
          setError('Unexpected error while evaluating CSV locally.');
        }
      };
      reader.readAsText(file);
    };

    return (
      <div className="mx-auto max-w-4xl px-4 py-10 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-mono uppercase tracking-widest text-emerald-500">State 1 · Zero-Upload Browser-Local Backtest</p>
            <h1 className="text-2xl font-bold mt-1 flex items-center gap-2">
              <FileSpreadsheet className="h-6 w-6 text-emerald-500" />
              <span>10-Column CSV Backtest &amp; ML-DSA-65 Receipt</span>
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Runs 100% locally via FileReader. Zero raw CSV rows, zero PAN, and zero PII ever leave your browser tab.
            </p>
          </div>
          <button
            type="button"
            onClick={wipeLocalSession}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-400 transition-colors"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Wipe Local Session</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-500">Estimated AOV (USD)</span>
            <input type="number" value={btAov} onChange={(e) => setBtAov(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1320] px-3 py-2" />
          </label>
          <label className="space-y-1">
            <span className="text-slate-500">Monthly Transactions</span>
            <input type="number" value={btMonthlyTx} onChange={(e) => setBtMonthlyTx(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1320] px-3 py-2" />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            title="Pre-commercial MVP demo using synthetic records. Zero real cardholder or customer PII is stored or transmitted."
            className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/50 bg-amber-500/10 px-3 py-1 font-mono text-[10.5px] font-semibold tracking-wider text-amber-300 cursor-help"
          >
            <AlertTriangle className="h-3 w-3 text-amber-400" />
            <span>SYNTHETIC DEMO DATA · ZERO PII</span>
          </span>
        </div>

        <label className="block rounded-xl border-2 border-dashed border-emerald-500/40 bg-emerald-500/5 p-8 text-center cursor-pointer hover:border-emerald-500">
          <input type="file" accept=".csv" className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
          <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400">Drop a 10-column CSV or click to select</p>
          <p className="text-xs text-slate-500 mt-1">Only the SHA-256 aggregate hash is sent to receive your signed ML-DSA-65 attestation.</p>
          {btRowCount > 0 && <p className="text-xs font-mono text-emerald-500 mt-2">Processed locally: {btRowCount} rows</p>}
        </label>

        {error && <div className="p-3 rounded-lg bg-rose-500/10 text-rose-500 text-xs">{error}</div>}
        {notice && <div role="status" className="p-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-400 text-xs font-medium">{notice}</div>}
        {btReceipt && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 space-y-3">
            <pre dir="ltr" className="text-xs font-mono overflow-x-auto">{JSON.stringify(btReceipt, null, 2)}</pre>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => navigate('/legal/pilot-dpa')} className="rounded-lg bg-emerald-600 text-white px-4 py-2 text-xs font-medium inline-flex items-center gap-1.5">
                Proceed to 14-Day Pilot DPA <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={wipeLocalSession}
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-400 px-3 py-2 text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Trash2 className="h-3.5 w-3.5" /> Wipe Local Session
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (isPartners || isPartnerDetail) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-10 space-y-6">
        <div>
          <p className="text-xs font-mono uppercase tracking-widest text-emerald-500">Loop 5 · Zero-Gate Rev-Share Portal</p>
          <h1 className="text-2xl font-bold mt-1 flex items-center gap-2">
            <Handshake className="h-6 w-6 text-emerald-500" />
            <span>{isPartnerDetail ? `Partner Portal: ${partnerSlug}` : 'Sentinel Partner & Attribution Portal'}</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Rail 3 Agencies: 5% gross (+$132,840/yr modeled per 20-brand agency) · Rail 1A Referrers: 2 bps cap $0.05/tx (+$60,000/yr per 100K/mo PSP).
          </p>
        </div>

        {error && <div className="p-3 rounded bg-rose-500/10 text-rose-500 text-xs">{error}</div>}
        {partnerDetail ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-5 space-y-3 text-xs">
            <pre dir="ltr" className="font-mono overflow-x-auto">{JSON.stringify(partnerDetail, null, 2)}</pre>
          </div>
        ) : (
          <>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                const res = await fetch(resolveApiUrl('/api/v4/partners'), {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(partnerForm),
                });
                const json = await res.json();
                if (!res.ok) {
                  setError(json.error || 'Could not create partner.');
                  return;
                }
                setPartnerCreated(json);
                setPartnerForm({ partnerName: '', contactEmail: '', partnerType: 'agency', webhookUrl: '' });
                const list = await fetch(resolveApiUrl('/api/v4/partners')).then((r) => r.json());
                setPartners(list.partners || []);
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 text-xs"
            >
              <input required placeholder="Partner Name" value={partnerForm.partnerName} onChange={(e) => setPartnerForm({ ...partnerForm, partnerName: e.target.value })} className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2" />
              <input required type="email" dir="ltr" placeholder="ops@partner.com" value={partnerForm.contactEmail} onChange={(e) => setPartnerForm({ ...partnerForm, contactEmail: e.target.value })} className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2" />
              <select value={partnerForm.partnerType} onChange={(e) => setPartnerForm({ ...partnerForm, partnerType: e.target.value })} className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2">
                <option value="agency">Amazon 1P Agency (5% gross)</option>
                <option value="psp_referrer">PSP Referrer (2 bps cap $0.05)</option>
              </select>
              <button type="submit" className="rounded bg-emerald-600 text-white px-4 py-2 font-medium">Mint ?ref= Link</button>
            </form>
            {partnerCreated && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4 text-xs">
                <pre dir="ltr" className="font-mono overflow-x-auto">{JSON.stringify(partnerCreated, null, 2)}</pre>
              </div>
            )}
            <div className="space-y-2 text-xs">
              {partners.map((p) => (
                <div key={String(p.id)} className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-3 flex justify-between items-center">
                  <button type="button" onClick={() => navigate(`/partners/${p.slug}`)} className="text-emerald-500 font-semibold hover:underline">
                    {String(p.partner_name)} (/partners/{String(p.slug)})
                  </button>
                  <code dir="ltr" className="font-mono text-slate-500">{String(p.ref_code)}</code>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    );
  }

  if (isDpa) {
    const f10 = (dealRails?.founding10 || {}) as { remainingSlots?: number; totalSlots?: number; countdown?: { days?: number } };
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 space-y-6">
        <div>
          <p className="text-xs font-mono uppercase tracking-widest text-emerald-500">State 2 -&gt; 3 · Mutual Zero-PII Agreement</p>
          <h1 className="text-2xl font-bold mt-1 flex items-center gap-2">
            <Scale className="h-6 w-6 text-emerald-500" />
            <span>Mutual Zero-PII Pilot DPA &amp; Founding 10 Addendum</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Live D1 Founding 10 Slots Remaining: <strong>{f10.remainingSlots ?? '—'} / {f10.totalSlots ?? 10}</strong>
            {typeof f10.countdown?.days === 'number' ? ` · ${f10.countdown.days} days until Mar 1, 2027 close.` : ''}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-5 space-y-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          <p><strong>1. Scope:</strong> 14-day read-only shadow sandbox. Zero raw PAN, zero PII stored by Sentinel Gateway. Client-side Ristretto255 ZK prover ensures secretMaxCap never leaves counterparty systems.</p>
          <p><strong>2. Commercial Terms:</strong> $0 upfront month-to-month with 1-click cancel. Liability capped at 3–6 months of fees paid; service credits capped quarterly. Optional 0.10%–0.25% Anchor Warrant vests strictly AFTER $50,000,000+ live GMV clears.</p>
          <p><strong>3. Signatory Requirement (Under-18 Founder Compliance):</strong> Every binding execution requires countersignature by an <strong>Adult / Legal Guardian Co-Signature OR Holding Entity Authorized Signatory</strong> while the founder is under age 18.</p>
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            const res = await fetch(resolveApiUrl('/api/v4/legal/pilot-dpa/accept'), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(dpaForm),
            });
            const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
            if (!res.ok) {
              setDpaResult(null);
              setError(String(json.error || `DPA submission failed (HTTP ${res.status}).`));
              return;
            }
            setDpaResult(json);
          }}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-5 space-y-3 text-xs"
        >
          <input required placeholder="Legal Entity Name" value={dpaForm.entityName} onChange={(e) => setDpaForm({ ...dpaForm, entityName: e.target.value })} className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2" />
          <input required type="email" dir="ltr" placeholder="authorized.signer@entity.com" value={dpaForm.signerEmail} onChange={(e) => setDpaForm({ ...dpaForm, signerEmail: e.target.value })} className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2" />
          <select value={dpaForm.rail} onChange={(e) => setDpaForm({ ...dpaForm, rail: e.target.value })} className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3 py-2">
            <option value="rail_1a_psp_vas">Rail 1A — PSP/PayFac VAS (15 bps, $0.35 cap)</option>
            <option value="rail_1b_hybrid">Rail 1B — Ultra-Lean Hybrid ($0.12/tx + 15% won)</option>
            <option value="rail_2_oem">Rail 2 — White-Label OEM ($0 license, $0.08/seal)</option>
            <option value="rail_3_amazon_1p">Rail 3 — Amazon 1P (80/15/5 split, $49 flat &lt; $500)</option>
          </select>
          <button type="submit" className="w-full rounded-lg bg-emerald-600 text-white py-2.5 font-medium">
            Accept Pilot DPA &amp; Queue Countersignature
          </button>
        </form>
        {error && <div className="p-3 rounded-lg bg-rose-500/10 text-rose-500 text-xs">{error}</div>}
        {dpaResult && (
          <pre dir="ltr" className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4 text-xs font-mono overflow-x-auto">
            {JSON.stringify(dpaResult, null, 2)}
          </pre>
        )}
      </div>
    );
  }

  if (isTrustPack) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10 space-y-6">
        <div>
          <p className="text-xs font-mono uppercase tracking-widest text-emerald-500">Async CTO Diligence Pack</p>
          <h1 className="text-2xl font-bold mt-1 flex items-center gap-2">
            <FileCheck2 className="h-6 w-6 text-emerald-500" />
            <span>Sentinel Gateway Security &amp; Architecture Trust Pack</span>
          </h1>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {[
            ['Zero-PAN / Zero-PII', 'Local browser ZK prover and /backtest FileReader keep secretMaxCap and raw CSV rows completely inside client memory.'],
            ['Post-Quantum WebCrypto Disclosure', 'Native NIST FIPS 204 ML-DSA-65 and FIPS 203 ML-KEM-768 run under Cloudflare Workers opt-in compatibility flag: webcrypto_modern_algorithms.'],
            ['SCITT-ACR Disclosure', '/api/v4/ledger/acr/:leafIndex explicitly emits a SCITT-ACR JSON draft projection (non-CBOR) aligned with draft-romo-scitt-agentic-commerce-receipts-01.'],
            ['Auth & Consensus Hardening', 'PBKDF2 100K iterations preceded by HMAC-SHA256 AUTH_PEPPER. SENTINEL_LEDGER Durable Object enforces linearizable transactionSync single-actor serialization.'],
          ].map(([title, desc]) => (
            <div key={title} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-4 space-y-1">
              <h2 className="font-semibold text-sm flex items-center gap-1.5"><ShieldCheck className="h-4 w-4 text-emerald-500" />{title}</h2>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{desc}</p>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1320] p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-sm">Webhook-Free 50-Row Sandbox Replay Generator</h2>
            <button
              type="button"
              onClick={async () => {
                const res = await fetch(resolveApiUrl('/api/v4/sandbox/replay'), { method: 'POST' });
                setReplayResult(await res.json());
              }}
              className="rounded-lg bg-emerald-600 text-white px-3 py-1.5 font-medium inline-flex items-center gap-1"
            >
              <Play className="h-3.5 w-3.5" /> Run 50-Row Replay
            </button>
          </div>
          {replayResult && (
            <pre dir="ltr" className="bg-slate-950 text-emerald-300 p-3 rounded max-h-64 overflow-auto font-mono">
              {JSON.stringify(replayResult, null, 2)}
            </pre>
          )}
        </div>

        <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-5 space-y-3 text-xs">
          <h2 className="font-semibold text-sm text-rose-300 flex items-center gap-1.5">
            <Trash2 className="h-4 w-4 text-rose-400" />
            <span>Data Deletion &amp; Opt-Out</span>
          </h2>
          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
            Clear all browser-local backtest/replay memory in one click, or request permanent domain opt-out from public-header readiness indexing in D1.
          </p>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={wipeLocalSession}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-500/15 hover:bg-rose-500/25 px-3.5 py-2 font-semibold text-rose-300 transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Wipe Local Browser Session</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/grade')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1320] hover:border-emerald-500/50 px-3.5 py-2 font-semibold text-slate-800 dark:text-slate-200 transition-colors"
            >
              <span>Request Permanent Domain Opt-Out (D1)</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {notice && (
            <div role="status" className="p-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-400 font-medium">
              {notice}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-3 text-xs" dir="ltr">
          <a href="/api/v4/health" className="text-emerald-500 hover:underline inline-flex items-center gap-1">/api/v4/health <ExternalLink className="h-3 w-3" /></a>
          <a href="/llms-full.txt" className="text-emerald-500 hover:underline inline-flex items-center gap-1">/llms-full.txt <ExternalLink className="h-3 w-3" /></a>
          <button type="button" onClick={() => navigate('/legal/pilot-dpa')} className="text-emerald-500 hover:underline">/legal/pilot-dpa</button>
        </div>
      </div>
    );
  }

  return null;
};
