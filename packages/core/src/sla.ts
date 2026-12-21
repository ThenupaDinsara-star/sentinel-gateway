// Deterministic statutory & operational SLA clock evaluator (pure TS, zero deps).

export type SlaClockKind =
  | 'FMC_541_7_ISSUANCE'
  | 'FMC_541_8_DISPUTE_REQUEST'
  | 'FMC_541_8_DISPUTE_RESPONSE'
  | 'UCP_600_ART_14B_EXAMINATION'
  | 'UCP_600_PRESENTATION'
  | 'UCP_600_EXPIRY'
  | 'PINT_AE_DUE_DATE'
  | 'PINT_AE_PHASE2_ASP_DEADLINE'
  | 'CUSTOM';

export type SlaUrgencyBucket = 'OVERDUE' | 'CRITICAL_48H' | 'WARNING_7D' | 'NOMINAL';

export interface SlaClockInput {
  id: string;
  kind: SlaClockKind;
  label?: string;
  /** Event/anchor date (YYYY-MM-DD) used when `dueDate` is omitted to derive the statutory deadline. */
  startDate?: string;
  /** Explicit deadline date (YYYY-MM-DD). Takes precedence over derived deadline. */
  dueDate?: string;
  /** Optional custom window length in calendar days when `dueDate` is omitted. */
  windowDays?: number;
  /** Optional override for banking-day / calendar-day metadata note. */
  reference?: string;
}

export interface EvaluatedSlaClock {
  id: string;
  kind: SlaClockKind;
  label: string;
  authority: string;
  startDate: string | null;
  dueDate: string;
  daysRemaining: number;
  urgency: SlaUrgencyBucket;
  reference?: string;
  note: string;
}

export interface SlaEvaluationSummary {
  asOfDate: string;
  clocks: EvaluatedSlaClock[];
  summary: {
    total: number;
    overdue: number;
    critical48h: number;
    warning7d: number;
    nominal: number;
  };
}

const MS_PER_DAY = 86_400_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}/;

const DEFAULT_CLOCK_SPEC: Record<
  SlaClockKind,
  { label: string; authority: string; windowDays: number; defaultDueDate?: string; note: string }
> = {
  FMC_541_7_ISSUANCE: {
    label: 'FMC § 541.7 Invoice Issuance',
    authority: '46 CFR § 541.7',
    windowDays: 30,
    note: 'Billing party must issue detention/demurrage invoice within 30 calendar days from last free day / date charges last accrued.',
  },
  FMC_541_8_DISPUTE_REQUEST: {
    label: 'FMC § 541.8 Dispute / Mitigation Request',
    authority: '46 CFR § 541.8(a)',
    windowDays: 30,
    note: 'Billed party has at least 30 calendar days from invoice issuance to request fee mitigation, refund, or waiver.',
  },
  FMC_541_8_DISPUTE_RESPONSE: {
    label: 'FMC § 541.8 Billing Party Response',
    authority: '46 CFR § 541.8(b)',
    windowDays: 30,
    note: 'Billing party must attempt to resolve a dispute within 30 calendar days after receipt (unless both parties agree to extend).',
  },
  UCP_600_ART_14B_EXAMINATION: {
    label: 'UCP 600 Art. 14(b) Document Examination',
    authority: 'ICC UCP 600 Art. 14(b)',
    windowDays: 5,
    note: 'Up to 5 banking days following presentation (approximated in calendar days when banking holiday calendar is absent).',
  },
  UCP_600_PRESENTATION: {
    label: 'UCP 600 Art. 14(c) Presentation Period',
    authority: 'ICC UCP 600 Art. 14(c)',
    windowDays: 21,
    note: 'Original transport documents must be presented no later than 21 calendar days after shipment date, and never after expiry.',
  },
  UCP_600_EXPIRY: {
    label: 'UCP 600 Art. 6 Credit Expiry',
    authority: 'ICC UCP 600 Art. 6(d)',
    windowDays: 0,
    note: 'Presentation must occur on or before the stated letter of credit expiry date.',
  },
  PINT_AE_DUE_DATE: {
    label: 'PINT AE Invoice Due Date',
    authority: 'UAE Peppol PINT AE 1.0.5',
    windowDays: 30,
    note: 'Commercial payment due date declared on the PINT AE e-invoice.',
  },
  PINT_AE_PHASE2_ASP_DEADLINE: {
    label: 'UAE MoF Phase 2 ASP Appointment Deadline',
    authority: 'UAE MoF Phased Rollout Schedule',
    windowDays: 0,
    defaultDueDate: '2027-03-31',
    note: 'Phase 2 taxpayers (< AED 50M annual revenue) must appoint an Accredited Service Provider by 2027-03-31.',
  },
  CUSTOM: {
    label: 'Custom SLA Clock',
    authority: 'Operational SLA',
    windowDays: 0,
    note: 'Custom compliance or settlement deadline.',
  },
};

function parseUtcDateMs(input: string): number {
  const m = ISO_DATE_RE.exec(input.trim());
  if (!m) {
    throw new TypeError(`Invalid ISO date (expected YYYY-MM-DD): ${input}`);
  }
  const [y, mo, d] = m[0].split('-').map(Number);
  const ms = Date.UTC(y, mo - 1, d);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== mo - 1 ||
    check.getUTCDate() !== d
  ) {
    throw new RangeError(`Invalid calendar date: ${m[0]}`);
  }
  return ms;
}

function formatUtcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Maps remaining calendar days to a deterministic urgency bucket.
 */
export function classifySlaUrgency(daysRemaining: number): SlaUrgencyBucket {
  if (daysRemaining < 0) return 'OVERDUE';
  if (daysRemaining <= 2) return 'CRITICAL_48H';
  if (daysRemaining <= 7) return 'WARNING_7D';
  return 'NOMINAL';
}

const URGENCY_ORDER: Record<SlaUrgencyBucket, number> = {
  OVERDUE: 0,
  CRITICAL_48H: 1,
  WARNING_7D: 2,
  NOMINAL: 3,
};

/**
 * Evaluates statutory and operational SLA clocks as of `asOfDate` (YYYY-MM-DD UTC).
 */
export function evaluateSlaClocks(
  items: SlaClockInput[],
  asOfDate: string
): SlaEvaluationSummary {
  const asOfMs = parseUtcDateMs(asOfDate);
  const normalizedAsOf = formatUtcDate(asOfMs);

  let overdue = 0;
  let critical48h = 0;
  let warning7d = 0;
  let nominal = 0;

  const clocks: EvaluatedSlaClock[] = items.map((item) => {
    const spec = DEFAULT_CLOCK_SPEC[item.kind] ?? DEFAULT_CLOCK_SPEC.CUSTOM;
    const startMs = item.startDate ? parseUtcDateMs(item.startDate) : null;

    let dueMs: number;
    if (item.dueDate) {
      dueMs = parseUtcDateMs(item.dueDate);
    } else if (startMs !== null) {
      const days = typeof item.windowDays === 'number' && Number.isFinite(item.windowDays)
        ? Math.floor(item.windowDays)
        : spec.windowDays;
      dueMs = startMs + days * MS_PER_DAY;
    } else if (spec.defaultDueDate) {
      dueMs = parseUtcDateMs(spec.defaultDueDate);
    } else {
      throw new TypeError(`SLA clock "${item.id}" (${item.kind}) requires dueDate or startDate`);
    }

    const daysRemaining = Math.round((dueMs - asOfMs) / MS_PER_DAY);
    const urgency = classifySlaUrgency(daysRemaining);

    if (urgency === 'OVERDUE') overdue += 1;
    else if (urgency === 'CRITICAL_48H') critical48h += 1;
    else if (urgency === 'WARNING_7D') warning7d += 1;
    else nominal += 1;

    return {
      id: item.id,
      kind: item.kind,
      label: item.label ?? spec.label,
      authority: spec.authority,
      startDate: startMs !== null ? formatUtcDate(startMs) : null,
      dueDate: formatUtcDate(dueMs),
      daysRemaining,
      urgency,
      ...(item.reference ? { reference: item.reference } : {}),
      note: spec.note,
    };
  });

  // Sort deterministically by urgency bucket, then soonest deadline, then id.
  clocks.sort((a, b) => {
    const uDiff = URGENCY_ORDER[a.urgency] - URGENCY_ORDER[b.urgency];
    if (uDiff !== 0) return uDiff;
    if (a.daysRemaining !== b.daysRemaining) return a.daysRemaining - b.daysRemaining;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return {
    asOfDate: normalizedAsOf,
    clocks,
    summary: {
      total: clocks.length,
      overdue,
      critical48h,
      warning7d,
      nominal,
    },
  };
}
