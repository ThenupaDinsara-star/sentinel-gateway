// Structured counter-argument & rebuttal checklists for FMC 541 and UCP 600 findings (pure TS, zero deps).

export const REBUTTAL_DISCLAIMER = 'Operational Checklist — Not Legal Advice' as const;

export interface RebuttalGuidance {
  ruleId: string;
  clause: string;
  authority: string;
  title: string;
  likelyCounterArguments: string[];
  counterEvidenceChecklist: string[];
  escalationNote: string;
  disclaimer: typeof REBUTTAL_DISCLAIMER;
}

export interface RebuttalMatrixEntry extends RebuttalGuidance {
  affectedCount: number;
  sourceRuleIds: string[];
  severities: string[];
}

export interface RebuttalMatrix {
  disclaimer: typeof REBUTTAL_DISCLAIMER;
  totalFindings: number;
  entries: RebuttalMatrixEntry[];
}

interface CatalogItem {
  aliases: string[];
  clause: string;
  authority: string;
  title: string;
  likelyCounterArguments: string[];
  counterEvidenceChecklist: string[];
  escalationNote: string;
}

const REBUTTAL_CATALOG: readonly CatalogItem[] = [
  {
    aliases: ['541.6(A)', '541_6_A', 'FMC_541_6_A', 'FMC-541.6(A)', '541.6A'],
    clause: '46 CFR § 541.6(a)',
    authority: 'Federal Maritime Commission (46 CFR Part 541)',
    title: 'Identifying Information (B/L, Container, Ports, Dates)',
    likelyCounterArguments: [
      'Carrier claims missing identifying details appeared in an attached CSV, portal view, or prior email notice.',
      'Carrier asserts the invoice number or voyage reference alone satisfies identification.',
    ],
    counterEvidenceChecklist: [
      'Preserve the complete original invoice PDF/EDI payload showing omitted Bill of Lading, container number, port of discharge, or earliest/latest free-time dates.',
      'Screenshot any linked portal view as of receipt date (timestamped) proving details were absent on the invoice itself.',
      'Reference 46 CFR § 541.6(a) requirement that mandated elements appear on the invoice face.',
    ],
    escalationNote: 'Under § 541.5, omission of mandatory § 541.6 content may eliminate the obligation to pay the invoiced charge.',
  },
  {
    aliases: ['541.6(B)', '541_6_B', 'FMC_541_6_B', 'FMC-541.6(B)', '541.6B'],
    clause: '46 CFR § 541.6(b)',
    authority: 'Federal Maritime Commission (46 CFR Part 541)',
    title: 'Timing & Free-Time Information',
    likelyCounterArguments: [
      'Carrier claims vessel ETA/ATA or terminal availability shifts were posted on the marine terminal website.',
      'Carrier contends free-time end date was implied by the standard tariff schedule.',
    ],
    counterEvidenceChecklist: [
      'Collect container availability timestamp, gate-out / empty-return EIRs, and terminal appointment unavailability screenshots.',
      'Compare stated free-time dates against actual weekend/holiday exclusions and tariff start rules.',
      'Archive the exact invoice omitting specific chargeable dates or free-time expiration date.',
    ],
    escalationNote: 'Document every day where container pickup or return was practically impossible (dual-transaction or closed terminal evidence).',
  },
  {
    aliases: ['541.6(C)', '541_6_C', 'FMC_541_6_C', 'FMC-541.6(C)', '541.6C'],
    clause: '46 CFR § 541.6(c)',
    authority: 'Federal Maritime Commission (46 CFR Part 541)',
    title: 'Rate / Basis & Tariff Citations',
    likelyCounterArguments: [
      'Carrier asserts the applicable tariff rule was incorporated by reference in the service contract or B/L terms.',
      'Carrier points to a generic homepage URL rather than the specific active tariff page.',
    ],
    counterEvidenceChecklist: [
      'Archive the exact URL cited on the invoice (or absence of one) and record HTTP response / broken link / login-wall evidence.',
      'Obtain the governing service contract free-time and rate addendum active on the shipment date.',
      'Recalculate tiered daily rates line-by-line against the quoted rule and currency.',
    ],
    escalationNote: 'Flag inaccessible, login-gated, or non-specific tariff links in the § 541.8 dispute submission.',
  },
  {
    aliases: ['541.6(D)', '541_6_D', 'FMC_541_6_D', 'FMC-541.6(D)', '541.6D'],
    clause: '46 CFR § 541.6(d)',
    authority: 'Federal Maritime Commission (46 CFR Part 541)',
    title: 'Dispute Contact Information & Instructions',
    likelyCounterArguments: [
      'Carrier states a general customer-service email or phone line was listed in the email footer or web portal.',
      'Carrier claims billed party already knew its account representative.',
    ],
    counterEvidenceChecklist: [
      'Capture the full invoice showing missing contact name/email/telephone, missing fee-mitigation instructions, or unmonitored bounce-back responses.',
      'Save delivery/bounce receipts for any dispute sent to the listed contact channel.',
      'Keep evidence showing whether the invoice gave instructions on how to request waiver, mitigation, or refund.',
    ],
    escalationNote: 'Send disputes via both the invoiced channel and a documented secondary carrier compliance contact to preserve the § 541.8 record.',
  },
  {
    aliases: ['541.6(E)', '541_6_E', 'FMC_541_6_E', 'FMC-541.6(E)', '541.6E'],
    clause: '46 CFR § 541.6(e)',
    authority: 'Federal Maritime Commission (46 CFR Part 541)',
    title: 'Compliance Certifications Statement',
    likelyCounterArguments: [
      'Carrier claims omission of the certification statement is a harmless clerical formatting error.',
      'Carrier later emails a revised boilerplate footer after the 30-day issuance window.',
    ],
    counterEvidenceChecklist: [
      'Preserve the exact first-issued invoice showing absence of either required § 541.6(e) certification (rule compliance + non-contribution statement).',
      'Retain timestamps of any belated "re-issued" invoice attempting to retroactively insert certifications.',
      'Compare invoice text verbatim against the statutory certification statements.',
    ],
    escalationNote: 'Verify whether any re-issued invoice falls outside the 30-day § 541.7 issuance clock.',
  },
  {
    aliases: ['541.7', '541_7', 'FMC_541_7', 'FMC-541.7'],
    clause: '46 CFR § 541.7',
    authority: 'Federal Maritime Commission (46 CFR Part 541)',
    title: '30-Day Invoice Issuance Deadline',
    likelyCounterArguments: [
      'Carrier claims the clock started when the terminal billed the carrier rather than when the last charge accrued.',
      'Carrier argues an earlier internal draft or portal posting stopped the 30-day clock.',
      'Carrier cites NVOCC pass-through exception under § 541.7(b) (requires strict 30-day issuance from receipt of underlying invoice).',
    ],
    counterEvidenceChecklist: [
      'Pin down the exact date charges last accrued using terminal gate-out / empty-return EIR.',
      'Capture the exact email/EDI receipt timestamp showing when the invoice was actually issued to the billed party.',
      'If carrier invokes NVOCC § 541.7(b), demand dated proof of when the NVOCC received the underlying VOCC/MTO invoice.',
    ],
    escalationNote: 'Invoices issued past the 30-day statutory deadline are challenged as eliminating the payment obligation under § 541.5 / § 541.7.',
  },
  {
    aliases: ['541.8', '541_8', 'FMC_541_8', 'FMC-541.8'],
    clause: '46 CFR § 541.8',
    authority: 'Federal Maritime Commission (46 CFR Part 541)',
    title: 'Dispute Window, Response Clock & Billing Stay',
    likelyCounterArguments: [
      'Carrier claims the billed party forfeited dispute rights by using a carrier web form incorrectly or missing an internal 7-day policy.',
      'Carrier asserts it may place the account on credit hold or demand payment during pending resolution.',
    ],
    counterEvidenceChecklist: [
      'Archive timestamped submission receipt showing the dispute was filed within 30 calendar days of invoice issuance.',
      'Log any failure by the billing party to attempt resolution within 30 days of receiving the dispute.',
      'Preserve any credit-hold, lien, or collection threat notices issued during the active dispute.',
    ],
    escalationNote: 'Maintain a clean chronological dossier (EIRs, availability logs, emails, invoices) in case of FMC informal dispute resolution or complaint.',
  },
  {
    aliases: ['ART_14B', '14(B)', 'UCP_14B', 'UCP_600_14B', 'UCP-14B'],
    clause: 'UCP 600 Art. 14(b)',
    authority: 'ICC UCP 600',
    title: '5-Banking-Day Examination Period',
    likelyCounterArguments: [
      'Issuing/confirming bank excludes local public holidays or weekends to extend the 5-banking-day deadline.',
      'Bank argues presentation was incomplete and the clock only started when the final missing page arrived.',
    ],
    counterEvidenceChecklist: [
      'Retain courier POD / SWIFT presentation acknowledgment fixing Day 0 of receipt.',
      'Verify official banking holiday calendar at the examining bank location for the exact date range.',
      'Archive the refusal notice timestamp (Art. 16 preclusion rule applies if notice is late).',
    ],
    escalationNote: 'If a bank fails to issue a compliant Art. 16 refusal notice within 5 banking days, it may be precluded from claiming discrepancy.',
  },
  {
    aliases: ['ART_14C', '14(C)', 'UCP_14C', 'UCP_600_14C', 'UCP_PRESENTATION'],
    clause: 'UCP 600 Art. 14(c)',
    authority: 'ICC UCP 600',
    title: '21-Day Late Presentation Discrepancy',
    likelyCounterArguments: [
      'Bank counts 21 calendar days strictly from on-board date rather than courier dispatch date.',
      'Bank notes LC specifies a shorter presentation period in Field 48 that overrides the 21-day default.',
    ],
    counterEvidenceChecklist: [
      'Verify the exact shipped-on-board date stamped on the Bill of Lading vs. the bank presentation receipt date.',
      'Check MT700 Field 48 ("Period for Presentation") and Field 31D (Expiry Date) for overrides.',
      'Request an applicant waiver promptly if presentation is factually past the deadline.',
    ],
    escalationNote: 'Document waiver correspondence clearly while preserving underlying LC terms.',
  },
  {
    aliases: ['ART_6', 'UCP_6', 'UCP_EXPIRY', 'UCP_600_EXPIRY', 'MOD_11_EXPIRY'],
    clause: 'UCP 600 Art. 6(d)',
    authority: 'ICC UCP 600',
    title: 'Credit Expiry Date Exceeded',
    likelyCounterArguments: [
      'Bank rejects presentation arriving after expiry at the stated place of presentation.',
      'Bank notes expiry fell on a banking day, so Art. 29(a) extension does not apply.',
    ],
    counterEvidenceChecklist: [
      'Check MT700 Field 31D expiry date and place of presentation; verify whether expiry fell on a non-banking day under Art. 29(a).',
      'Retain courier timestamp and bank teller/desk intake log.',
      'If expired, request a formal MT707 amendment extending Field 31D before re-presentation.',
    ],
    escalationNote: 'Do not rely on verbal assurances; only an authenticated MT707 amendment restores validity.',
  },
  {
    aliases: ['ART_18', 'UCP_18', 'UCP_INVOICE'],
    clause: 'UCP 600 Art. 18',
    authority: 'ICC UCP 600',
    title: 'Commercial Invoice Description / Currency / Amount',
    likelyCounterArguments: [
      'Bank cites minor wording differences between MT700 Field 45A goods description and commercial invoice line items.',
      'Bank rejects invoice issued in a different currency from the LC.',
    ],
    counterEvidenceChecklist: [
      'Compare Field 45A goods description verbatim against invoice description line-by-line.',
      'Verify beneficiary and applicant names match LC Field 59 / Field 50.',
      'Confirm invoice currency and gross amount comply with Art. 18(b) and Art. 30 tolerances.',
    ],
    escalationNote: 'Art. 18(c) requires the commercial invoice goods description to correspond strictly with the LC wording.',
  },
  {
    aliases: ['ART_20', 'UCP_20', 'UCP_BL', 'UCP_PORTS', 'UCP_SHIPMENT'],
    clause: 'UCP 600 Art. 20',
    authority: 'ICC UCP 600',
    title: 'Bill of Lading Ports, Carrier & Latest Shipment Date',
    likelyCounterArguments: [
      'Bank flags port-of-loading / port-of-discharge string mismatch or un-signed on-board notation.',
      'Bank asserts actual shipment date exceeded MT700 Field 44C latest shipment date.',
    ],
    counterEvidenceChecklist: [
      'Check B/L shipped-on-board date stamp, carrier name, and master/agent signature notation.',
      'Cross-verify UN/LOCODE and exact port names against LC Fields 44E and 44F.',
      'Confirm transshipment clauses align with LC Field 43T and Art. 20(c).',
    ],
    escalationNote: 'If goods have not yet sailed or correction is feasible, obtain carrier B/L reissue before presentation.',
  },
  {
    aliases: ['ART_30', 'UCP_30', 'UCP_AMOUNT', 'UCP_TOLERANCE'],
    clause: 'UCP 600 Art. 30',
    authority: 'ICC UCP 600',
    title: 'Credit Amount & Tolerance Variance',
    likelyCounterArguments: [
      'Bank rejects invoice exceeding LC amount or stated percentage tolerance (Field 39A).',
      'Bank applies Art. 30(b) 5% rule strictly to unit count or prevents exceeding total LC value.',
    ],
    counterEvidenceChecklist: [
      'Verify MT700 Field 32B amount and Field 39A tolerance ("about" / "approximately" = +/- 10% under Art. 30(a)).',
      'Check prior partial drawings under the same LC to confirm remaining balance.',
      'Reconcile line totals, freight, and insurance sub-lines against invoice payable total.',
    ],
    escalationNote: 'Either issue a corrected compliant invoice within balance or request an MT707 amount amendment.',
  },
];

function normalizeKey(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, '');
}

function findCatalogItem(ruleId: string): CatalogItem | undefined {
  const norm = normalizeKey(ruleId);
  for (const item of REBUTTAL_CATALOG) {
    for (const alias of item.aliases) {
      if (norm === alias || norm.includes(alias)) {
        return item;
      }
    }
  }
  return undefined;
}

/**
 * Returns structured counter-argument and counter-evidence checklist guidance for a given ruleId.
 * Always includes the mandatory operational disclaimer.
 */
export function getRebuttalGuidance(ruleId: string): RebuttalGuidance {
  const matched = findCatalogItem(ruleId);
  if (matched) {
    return {
      ruleId,
      clause: matched.clause,
      authority: matched.authority,
      title: matched.title,
      likelyCounterArguments: [...matched.likelyCounterArguments],
      counterEvidenceChecklist: [...matched.counterEvidenceChecklist],
      escalationNote: matched.escalationNote,
      disclaimer: REBUTTAL_DISCLAIMER,
    };
  }

  return {
    ruleId,
    clause: ruleId,
    authority: 'Applicable Trade / Regulatory Rule',
    title: `Rule Finding: ${ruleId}`,
    likelyCounterArguments: [
      'Counterparty may assert the defect is immaterial, cured by external correspondence, or covered by contract exception.',
    ],
    counterEvidenceChecklist: [
      'Preserve the original unmodified document payload with receipt timestamp and canonical SHA-256 hash.',
      'Assemble supporting contract terms, port/bank/tax records, and written communication logs.',
      'Submit a written factual objection citing the specific rule ID and requested corrective action.',
    ],
    escalationNote: 'Review findings with qualified trade compliance or legal counsel before initiating formal proceedings.',
    disclaimer: REBUTTAL_DISCLAIMER,
  };
}

/**
 * Builds a deduplicated, ordered rebuttal matrix from a list of policy findings.
 */
export function buildRebuttalMatrix(
  findings: Array<{ ruleId: string; clause?: string; severity?: string; message?: string }>
): RebuttalMatrix {
  const grouped = new Map<
    string,
    { guidance: RebuttalGuidance; count: number; sourceRuleIds: Set<string>; severities: Set<string> }
  >();

  for (const finding of findings) {
    const guidance = getRebuttalGuidance(finding.ruleId);
    const key = guidance.clause;
    const existing = grouped.get(key);
    if (existing) {
      existing.count += 1;
      existing.sourceRuleIds.add(finding.ruleId);
      if (finding.severity) existing.severities.add(finding.severity);
    } else {
      grouped.set(key, {
        guidance,
        count: 1,
        sourceRuleIds: new Set([finding.ruleId]),
        severities: new Set(finding.severity ? [finding.severity] : []),
      });
    }
  }

  const entries: RebuttalMatrixEntry[] = Array.from(grouped.values())
    .map((g) => ({
      ...g.guidance,
      affectedCount: g.count,
      sourceRuleIds: Array.from(g.sourceRuleIds).sort(),
      severities: Array.from(g.severities).sort(),
    }))
    .sort((a, b) => {
      if (b.affectedCount !== a.affectedCount) return b.affectedCount - a.affectedCount;
      return a.clause < b.clause ? -1 : a.clause > b.clause ? 1 : 0;
    });

  return {
    disclaimer: REBUTTAL_DISCLAIMER,
    totalFindings: findings.length,
    entries,
  };
}
