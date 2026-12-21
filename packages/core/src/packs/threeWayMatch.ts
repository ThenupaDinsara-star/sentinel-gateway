// Dual-Mode 3-Way Match Policy Pack (Freight/Parcel & Retail 1P).
// Freight/Parcel: Rate Con <-> BoL <-> Invoice
// Retail 1P: PO <-> Signed POD <-> ASN <-> Invoice

import type { PolicyFinding, PolicyPack, PolicyRule, RuleTraceEntry } from '../ir';

export interface ThreeWayTolerances {
  money?: number; // default 0.02
  qty?: number; // default 0
}

export interface ThreeWayAccessorial {
  code: string;
  description?: string;
  amount: number;
}

export interface ThreeWayLineItem {
  sku: string;
  description?: string;
  po_qty?: number;
  po_unit_price?: number;
  asn_qty?: number;
  pod_qty?: number;
  invoiced_qty?: number;
  invoiced_unit_price?: number;
}

export interface ThreeWayMatchPayload {
  mode: 'freight' | 'retail_1p';
  currency?: string;
  invoice_number: string;
  prior_invoice_numbers?: string[];
  tolerances?: ThreeWayTolerances;

  // Freight/Parcel mode: Rate Con <-> BoL <-> Invoice
  freight?: {
    rate_con: {
      base_rate: number;
      weight_or_units?: number;
      approved_accessorials?: ThreeWayAccessorial[];
    };
    bol: {
      bol_number?: string;
      weight_or_units?: number;
    };
    invoice: {
      bol_number?: string;
      base_rate: number;
      weight_or_units?: number;
      accessorials?: ThreeWayAccessorial[];
      total_amount: number;
    };
  };

  // Retail 1P mode: PO <-> Signed POD <-> ASN <-> Invoice
  retail_1p?: {
    po_number: string;
    pod: {
      signed: boolean;
      signer_name?: string;
      signed_at?: string;
    };
    lines: ThreeWayLineItem[];
  };
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function moneyTol(p: ThreeWayMatchPayload): number {
  const t = p.tolerances?.money;
  return typeof t === 'number' && Number.isFinite(t) && t >= 0 ? t : 0.02;
}

function qtyTol(p: ThreeWayMatchPayload): number {
  const t = p.tolerances?.qty;
  return typeof t === 'number' && Number.isFinite(t) && t >= 0 ? t : 0;
}

function normCode(s: string): string {
  return s.trim().toUpperCase();
}

const threeWayMatchRules: PolicyRule<ThreeWayMatchPayload>[] = [
  // Shared duplicate invoice check
  {
    ruleId: '3WM-DUPLICATE-INVOICE',
    clause: '3-Way Match / Duplicate Guard',
    title: 'Duplicate Invoice Detection',
    severity: 'CRITICAL',
    category: 'duplicate',
    description: 'Rejects invoice numbers that match a previously processed invoice.',
    evaluate: ({ payload }) => {
      const prior = payload.prior_invoice_numbers ?? [];
      const cur = normCode(payload.invoice_number);
      const dup = prior.some((p) => normCode(p) === cur);
      if (dup) {
        const amt = payload.freight?.invoice.total_amount ?? 0;
        return {
          status: 'FAIL',
          finding: {
            severity: 'CRITICAL',
            verdict: 'FAIL',
            fieldPath: 'invoice_number',
            exposureAmount: roundMoney(amt),
            exposureCurrency: payload.currency || 'USD',
            exposureKey: `three-way-match:duplicate:${cur}`,
            message: `Duplicate invoice detected: "${payload.invoice_number}" already exists in prior_invoice_numbers.`,
            remediation: 'Verify against AP ledger and hold duplicate invoice from payment.',
          },
        };
      }
      return { status: 'PASS' };
    },
  },

  // Freight mode: rate variance
  {
    ruleId: '3WM-FREIGHT-RATE-VARIANCE',
    clause: 'Rate Con <-> Invoice',
    title: 'Freight Base Rate Variance',
    severity: 'HIGH',
    category: 'freight',
    description: 'Invoice base freight rate must match Rate Confirmation within configured money tolerance.',
    evaluate: ({ payload }) => {
      if (payload.mode !== 'freight' || !payload.freight) {
        return { status: 'SKIPPED', message: 'Not in freight mode.' };
      }
      const tol = moneyTol(payload);
      const expected = payload.freight.rate_con.base_rate;
      const billed = payload.freight.invoice.base_rate;
      const diff = roundMoney(billed - expected);
      if (Math.abs(diff) > tol) {
        return {
          status: 'FAIL',
          finding: {
            severity: 'HIGH',
            verdict: 'FAIL',
            fieldPath: 'freight.invoice.base_rate',
            exposureAmount: roundMoney(Math.max(0, diff)),
            exposureCurrency: payload.currency || 'USD',
            exposureKey: `three-way-match:${normCode(payload.invoice_number)}:rate-variance`,
            message: `Freight base rate variance: invoiced ${billed.toFixed(2)} vs Rate Con ${expected.toFixed(2)} (diff ${diff.toFixed(2)}, tolerance ${tol.toFixed(2)}).`,
            remediation: 'Short-pay variance or request corrected carrier invoice matching Rate Con.',
          },
        };
      }
      return { status: 'PASS', message: `diff=${diff.toFixed(2)}` };
    },
  },

  // Freight mode: unauthorized accessorials
  {
    ruleId: '3WM-FREIGHT-ACCESSORIAL',
    clause: 'Rate Con <-> Invoice (Accessorials)',
    title: 'Unauthorized Accessorial Charge Check',
    severity: 'HIGH',
    category: 'freight',
    description: 'Flags accessorial charges billed on invoice that are not authorized or exceed approved Rate Con amounts.',
    evaluate: ({ payload }) => {
      if (payload.mode !== 'freight' || !payload.freight) {
        return { status: 'SKIPPED', message: 'Not in freight mode.' };
      }
      const tol = moneyTol(payload);
      const approved = new Map<string, number>();
      for (const acc of payload.freight.rate_con.approved_accessorials ?? []) {
        const key = normCode(acc.code);
        approved.set(key, (approved.get(key) ?? 0) + acc.amount);
      }
      const findings: Array<Omit<PolicyFinding, 'packId' | 'ruleId' | 'clause' | 'severity'>> = [];
      for (const acc of payload.freight.invoice.accessorials ?? []) {
        const key = normCode(acc.code);
        const allowed = approved.get(key);
        if (allowed === undefined) {
          findings.push({
            verdict: 'FAIL',
            fieldPath: `freight.invoice.accessorials.${key}`,
            exposureAmount: roundMoney(Math.max(0, acc.amount)),
            exposureCurrency: payload.currency || 'USD',
            exposureKey: `three-way-match:${normCode(payload.invoice_number)}:acc:${key}`,
            message: `Unauthorized accessorial "${acc.code}" ($${acc.amount.toFixed(2)}) billed without Rate Con approval.`,
            remediation: 'Request signed Rate Con addendum or dispute unauthorized accessorial.',
          });
        } else if (acc.amount - allowed > tol) {
          const over = roundMoney(acc.amount - allowed);
          findings.push({
            verdict: 'FAIL',
            fieldPath: `freight.invoice.accessorials.${key}`,
            exposureAmount: over,
            exposureCurrency: payload.currency || 'USD',
            exposureKey: `three-way-match:${normCode(payload.invoice_number)}:acc:${key}`,
            message: `Accessorial "${acc.code}" overbilled by $${over.toFixed(2)} (billed ${acc.amount.toFixed(2)} vs approved ${allowed.toFixed(2)}).`,
            remediation: 'Cap payment at approved accessorial amount.',
          });
        }
      }
      return findings.length === 0 ? { status: 'PASS' } : { status: 'FAIL', findings };
    },
  },

  // Freight mode: weight/unit mismatch vs BoL
  {
    ruleId: '3WM-FREIGHT-WEIGHT',
    clause: 'BoL <-> Invoice',
    title: 'Freight Weight / Unit Mismatch',
    severity: 'HIGH',
    category: 'freight',
    description: 'Invoice billed weight/units must match BoL weight/units within configured qty tolerance.',
    evaluate: ({ payload }) => {
      if (payload.mode !== 'freight' || !payload.freight) {
        return { status: 'SKIPPED', message: 'Not in freight mode.' };
      }
      const bolW = payload.freight.bol.weight_or_units;
      const invW = payload.freight.invoice.weight_or_units;
      if (bolW === undefined || invW === undefined) {
        return { status: 'SKIPPED', message: 'Weight/units omitted.' };
      }
      const tol = qtyTol(payload);
      if (Math.abs(invW - bolW) > tol) {
        return {
          status: 'FAIL',
          finding: {
            severity: 'HIGH',
            verdict: 'FAIL',
            fieldPath: 'freight.invoice.weight_or_units',
            exposureCurrency: payload.currency || 'USD',
            message: `Weight/unit mismatch: Invoice (${invW}) vs BoL (${bolW}), tolerance ${tol}.`,
            remediation: 'Reconcile certified scale ticket / BoL weight against carrier invoice.',
          },
        };
      }
      return { status: 'PASS' };
    },
  },

  // Retail 1P mode: signed POD check
  {
    ruleId: '3WM-RETAIL-POD-SIGNATURE',
    clause: 'Retail 1P / Signed POD',
    title: 'Proof of Delivery Signature Verification',
    severity: 'CRITICAL',
    category: 'retail_1p',
    description: 'Requires signed POD with signer name before clearing Retail 1P invoice for payment.',
    evaluate: ({ payload }) => {
      if (payload.mode !== 'retail_1p' || !payload.retail_1p) {
        return { status: 'SKIPPED', message: 'Not in retail_1p mode.' };
      }
      const pod = payload.retail_1p.pod;
      if (!pod.signed || !pod.signer_name?.trim()) {
        const invoiceValue = payload.retail_1p.lines.reduce(
          (s, l) => s + (l.invoiced_qty ?? 0) * (l.invoiced_unit_price ?? l.po_unit_price ?? 0),
          0
        );
        return {
          status: 'FAIL',
          finding: {
            severity: 'CRITICAL',
            verdict: 'FAIL',
            fieldPath: 'retail_1p.pod.signed',
            exposureAmount: roundMoney(invoiceValue),
            exposureCurrency: payload.currency || 'USD',
            exposureKey: `three-way-match:${normCode(payload.invoice_number)}:pod-unsigned`,
            message: 'Missing POD signature or signer name for Retail 1P delivery; high shortage/non-receipt chargeback risk.',
            remediation: 'Obtain signed Proof of Delivery (POD) with receiver name and timestamp.',
          },
        };
      }
      return { status: 'PASS' };
    },
  },

  // Retail 1P mode: unit price variance (PO <-> Invoice)
  {
    ruleId: '3WM-RETAIL-PRICE-VARIANCE',
    clause: 'PO <-> Invoice',
    title: 'Retail 1P Unit Price Variance',
    severity: 'HIGH',
    category: 'retail_1p',
    description: 'Invoiced unit price must match PO unit price within configured money tolerance.',
    evaluate: ({ payload }) => {
      if (payload.mode !== 'retail_1p' || !payload.retail_1p) {
        return { status: 'SKIPPED', message: 'Not in retail_1p mode.' };
      }
      const tol = moneyTol(payload);
      const findings: Array<Omit<PolicyFinding, 'packId' | 'ruleId' | 'clause' | 'severity'>> = [];
      for (const line of payload.retail_1p.lines) {
        if (line.po_unit_price === undefined || line.invoiced_unit_price === undefined) continue;
        const diff = roundMoney(line.invoiced_unit_price - line.po_unit_price);
        if (Math.abs(diff) > tol) {
          const qty = line.invoiced_qty ?? line.po_qty ?? 0;
          const exposure = roundMoney(Math.max(0, diff * qty));
          findings.push({
            verdict: 'FAIL',
            fieldPath: `retail_1p.lines.${line.sku}.invoiced_unit_price`,
            exposureAmount: exposure,
            exposureCurrency: payload.currency || 'USD',
            exposureKey: `three-way-match:${normCode(payload.invoice_number)}:price:${line.sku}`,
            message: `SKU ${line.sku} unit price variance: invoiced ${line.invoiced_unit_price.toFixed(2)} vs PO ${line.po_unit_price.toFixed(2)} (diff ${diff.toFixed(2)}, exposure ${exposure.toFixed(2)}).`,
            remediation: 'Align invoice price to PO price or submit PO price amendment.',
          });
        }
      }
      return findings.length === 0 ? { status: 'PASS' } : { status: 'FAIL', findings };
    },
  },

  // Retail 1P mode: qty short-ship / over-ship & shortage chargeback risk
  {
    ruleId: '3WM-RETAIL-QTY-AND-CHARGEBACK',
    clause: 'PO <-> ASN <-> POD <-> Invoice',
    title: 'Quantity Variance & Shortage Chargeback Risk',
    severity: 'HIGH',
    category: 'retail_1p',
    description: 'Detects short-ship, over-ship, and invoiced-vs-POD shortage chargeback risk across PO, ASN, POD, and Invoice.',
    evaluate: ({ payload }) => {
      if (payload.mode !== 'retail_1p' || !payload.retail_1p) {
        return { status: 'SKIPPED', message: 'Not in retail_1p mode.' };
      }
      const tol = qtyTol(payload);
      const findings: Array<Omit<PolicyFinding, 'packId' | 'ruleId' | 'clause' | 'severity'>> = [];
      for (const line of payload.retail_1p.lines) {
        const poQty = line.po_qty;
        const asnQty = line.asn_qty;
        const podQty = line.pod_qty;
        const invQty = line.invoiced_qty;
        const unitPrice = line.po_unit_price ?? line.invoiced_unit_price ?? 0;

        if (poQty !== undefined && invQty !== undefined && Math.abs(invQty - poQty) > tol) {
          const kind = invQty < poQty ? 'short-ship' : 'over-ship';
          const delta = Math.abs(invQty - poQty);
          findings.push({
            verdict: 'FAIL',
            fieldPath: `retail_1p.lines.${line.sku}.invoiced_qty`,
            exposureAmount: roundMoney(delta * unitPrice),
            exposureCurrency: payload.currency || 'USD',
            exposureKey: `three-way-match:${normCode(payload.invoice_number)}:qty-po:${line.sku}`,
            message: `SKU ${line.sku} ${kind} vs PO: invoiced ${invQty} vs PO ${poQty} (tolerance ${tol}).`,
            remediation: `Reconcile ${kind} with retailer receiving records and adjust invoice.`,
            metadata: { kind, delta, chargeback_risk: false },
          });
        }

        if (asnQty !== undefined && poQty !== undefined && Math.abs(asnQty - poQty) > tol) {
          findings.push({
            verdict: 'FAIL',
            fieldPath: `retail_1p.lines.${line.sku}.asn_qty`,
            exposureCurrency: payload.currency || 'USD',
            message: `SKU ${line.sku} ASN quantity (${asnQty}) mismatches PO quantity (${poQty}).`,
            remediation: 'Reconcile ASN shipment count against Purchase Order.',
          });
        }

        if (podQty !== undefined && invQty !== undefined && invQty - podQty > tol) {
          const shortage = invQty - podQty;
          const risk = roundMoney(shortage * unitPrice);
          findings.push({
            verdict: 'FAIL',
            fieldPath: `retail_1p.lines.${line.sku}.pod_qty`,
            exposureAmount: risk,
            exposureCurrency: payload.currency || 'USD',
            exposureKey: `three-way-match:${normCode(payload.invoice_number)}:chargeback:${line.sku}`,
            message: `SKU ${line.sku} shortage chargeback risk: invoiced ${invQty} exceeds signed POD received qty ${podQty} (shortage ${shortage} units, est. $${risk.toFixed(2)}).`,
            remediation: 'Issue credit memo for unreceived units or dispute retailer shortage claim with carrier POD.',
            metadata: { kind: 'shortage_chargeback', shortage, chargeback_risk: true },
          });
        }
      }
      return findings.length === 0 ? { status: 'PASS' } : { status: 'FAIL', findings };
    },
  },
];

export const threeWayMatchPack: PolicyPack<ThreeWayMatchPayload> = {
  id: 'three-way-match',
  name: 'Dual-Mode 3-Way Match (Freight/Parcel & Retail 1P)',
  version: '2.0.0',
  authority: 'Sentinel Accounts Payable & Freight Audit Engine',
  effectiveDate: '2026-12-01',
  defaultCurrency: 'USD',
  disclaimer:
    'Automated invoice matching and chargeback-risk analysis only — verify carrier/retailer agreements before withholding payment.',
  rules: threeWayMatchRules,
  postProcess: (ctx, findings, _trace: RuleTraceEntry[]) => {
    const chargeback_risk_usd = roundMoney(
      findings
        .filter((f) => (f.metadata as Record<string, unknown> | undefined)?.chargeback_risk === true)
        .reduce((s, f) => s + (f.exposureAmount ?? 0), 0)
    );
    return {
      mode: ctx.payload.mode,
      tolerances: { money: moneyTol(ctx.payload), qty: qtyTol(ctx.payload) },
      finding_count: findings.length,
      chargeback_risk_usd,
      matched: findings.length === 0,
    };
  },
};
