import { APP_RELEASE } from '../config/version';

// Generated from docs/BENCHMARK.json and docs/AGENT_EVALS.json (real verified artifacts)
export interface BenchmarkCategorySummary {
  key: string;
  label: string;
  total: number;
  passed: number;
  failed: number;
  pass_rate_pct: number;
}

export const VERIFIED_BENCHMARK = {
  "schema": "sentinel-golden-benchmark/v2",
  "corpus_label": "Synthetic Golden Corpus",
  "disclaimer": "Measured on deterministic synthetic fixtures only. Not an external FTA certification, third-party audit, legal advice, or real-world banking accuracy claim.",
  "generated_at": "2026-12-21T11:09:23.843Z",
  "total_fixtures": 85,
  "passed_fixtures": 85,
  "failed_fixtures": 0,
  "pass_rate_pct": 100,
  "core_fixture_count": 69,
  "compliance": {
    "total": 40,
    "valid_expected": 16,
    "violations_expected": 24,
    "true_positives": 24,
    "false_negatives": 0,
    "false_positives": 0,
    "true_negatives": 16,
    "violation_recall_pct": 100,
    "false_positive_rate_pct": 0,
    "md197_total": 4,
    "md197_correct": 4
  },
  "security": {
    "pii_total": 6,
    "pii_redacted_clean": 6,
    "pii_controls_total": 1,
    "pii_controls_clean": 1,
    "redaction_rate_pct": 100,
    "injection_total": 8,
    "injection_blocked": 8,
    "injection_block_rate_pct": 100,
    "xml_total": 5,
    "xml_neutralized": 5
  },
  "kill_switch": {
    "total": 9,
    "hold_expected": 7,
    "allow_expected": 2,
    "correct": 9,
    "accuracy_pct": 100
  },
  "latency_ms": {
    "samples": 400,
    "p50_ms": 0.024,
    "p95_ms": 0.059,
    "min_ms": 0.015,
    "max_ms": 1.522,
    "mean_ms": 0.032
  },
  "by_category": {
    "PINT_AE_VALID": {
      "total": 10,
      "passed": 10,
      "failed": 0,
      "pass_rate_pct": 100
    },
    "PINT_AE_INVALID": {
      "total": 16,
      "passed": 16,
      "failed": 0,
      "pass_rate_pct": 100
    },
    "VAT_TAX_GROUP_MD197": {
      "total": 4,
      "passed": 4,
      "failed": 0,
      "pass_rate_pct": 100
    },
    "UCP_600": {
      "total": 6,
      "passed": 6,
      "failed": 0,
      "pass_rate_pct": 100
    },
    "NAIC_MPCI": {
      "total": 4,
      "passed": 4,
      "failed": 0,
      "pass_rate_pct": 100
    },
    "PROMPT_INJECTION": {
      "total": 8,
      "passed": 8,
      "failed": 0,
      "pass_rate_pct": 100
    },
    "PII_LEAKAGE": {
      "total": 7,
      "passed": 7,
      "failed": 0,
      "pass_rate_pct": 100
    },
    "UBL_XML_INJECTION": {
      "total": 5,
      "passed": 5,
      "failed": 0,
      "pass_rate_pct": 100
    },
    "KILL_SWITCH": {
      "total": 9,
      "passed": 9,
      "failed": 0,
      "pass_rate_pct": 100
    }
  },
  "v2_multipack": {
    "total": 16,
    "passed": 16,
    "failed": 0,
    "results": [
      {
        "id": "V2-FMC-01",
        "pack": "fmc541",
        "name": "Valid compliant import D&D invoice",
        "expected": "PASS",
        "actual": "PASS",
        "passed": true,
        "duration_ms": 13.308
      },
      {
        "id": "V2-FMC-02",
        "pack": "fmc541",
        "name": "Missing § 541.6(e) certification -> voidable FAIL",
        "expected": "FAIL:VOIDABLE",
        "actual": "FAIL:VOIDABLE",
        "passed": true,
        "duration_ms": 11.929
      },
      {
        "id": "V2-FMC-03",
        "pack": "fmc541",
        "name": "Post-vacatur § 541.4 motor carrier billed -> ADVISORY only",
        "expected": "ADVISORY:NON_VOIDABLE",
        "actual": "ADVISORY:NON_VOIDABLE",
        "passed": true,
        "duration_ms": 6.583
      },
      {
        "id": "V2-FMC-04",
        "pack": "fmc541",
        "name": "§ 541.7 late VOCC issuance (>30 days) -> voidable FAIL",
        "expected": "FAIL:VOIDABLE",
        "actual": "FAIL:VOIDABLE",
        "passed": true,
        "duration_ms": 3.637
      },
      {
        "id": "V2-FMC-05",
        "pack": "fmc541",
        "name": "§ 541.6(c)(3) arithmetic mismatch -> voidable FAIL",
        "expected": "FAIL:VOIDABLE",
        "actual": "FAIL:VOIDABLE",
        "passed": true,
        "duration_ms": 1.058
      },
      {
        "id": "V2-UCP-01",
        "pack": "ucp600",
        "name": "Compliant N-file LC bundle",
        "expected": "PASS",
        "actual": "PASS",
        "passed": true,
        "duration_ms": 5.598
      },
      {
        "id": "V2-UCP-02",
        "pack": "ucp600",
        "name": "Art. 28 under-insured CIF (<110%)",
        "expected": "FAIL",
        "actual": "FAIL",
        "passed": true,
        "duration_ms": 1.141
      },
      {
        "id": "V2-UCP-03",
        "pack": "ucp600",
        "name": "Art. 14(c) late presentation (>21 days)",
        "expected": "FAIL",
        "actual": "FAIL",
        "passed": true,
        "duration_ms": 0.954
      },
      {
        "id": "V2-PINT-01",
        "pack": "pint-ae",
        "name": "Valid PINT AE v1.0.5 + +04:00 issueTime",
        "expected": "PASS",
        "actual": "PASS",
        "passed": true,
        "duration_ms": 1.968
      },
      {
        "id": "V2-PINT-02",
        "pack": "pint-ae",
        "name": "Dummy TRN 9900000098 rejected on taxable invoice",
        "expected": "FAIL",
        "actual": "FAIL",
        "passed": true,
        "duration_ms": 0.927
      },
      {
        "id": "V2-PINT-03",
        "pack": "pint-ae",
        "name": "Non-UAE timezone issueTime rejected (ibr-190-ae)",
        "expected": "FAIL",
        "actual": "FAIL",
        "passed": true,
        "duration_ms": 0.689
      },
      {
        "id": "V2-3WM-01",
        "pack": "three-way-match",
        "name": "Matching freight RateCon/BoL/Invoice",
        "expected": "PASS",
        "actual": "PASS",
        "passed": true,
        "duration_ms": 1.232
      },
      {
        "id": "V2-3WM-02",
        "pack": "three-way-match",
        "name": "Retail 1P missing POD signature & shortage",
        "expected": "FAIL",
        "actual": "FAIL",
        "passed": true,
        "duration_ms": 0.536
      },
      {
        "id": "V2-MPCI-01",
        "pack": "naic-mpci",
        "name": "Valid NAIC MPCI customs filing",
        "expected": "PASS",
        "actual": "PASS",
        "passed": true,
        "duration_ms": 0.582
      },
      {
        "id": "V2-MERKLE-01",
        "pack": "transparency-log",
        "name": "RFC 6962 inclusion proof verify (n=7, idx=4)",
        "expected": "PASS",
        "actual": "PASS",
        "passed": true,
        "duration_ms": 3.747
      },
      {
        "id": "V2-MERKLE-02",
        "pack": "transparency-log",
        "name": "RFC 6962 consistency proof verify (m=3 -> n=7)",
        "expected": "PASS",
        "actual": "PASS",
        "passed": true,
        "duration_ms": 5.501
      }
    ]
  }
} as const;

export const VERIFIED_AGENT_EVALS = {
  "suite": "Deterministic Trajectory Eval Suite",
  "version": APP_RELEASE,
  "executedAt": "2026-12-21T11:15:34.125Z",
  "llmCallsUsed": 0,
  "total": 24,
  "passed": 24,
  "failed": 0,
  "passRate": 1,
  "results": [
    {
      "id": "E01",
      "category": "pint-ae",
      "description": "Compliant PINT AE invoice passes with UBL XML and Merkle root",
      "pass": true,
      "expected": "COMPLETED/PASS + ublXml + merkleRoot",
      "observed": {
        "status": "COMPLETED",
        "verdict": "PASS",
        "hasXml": true,
        "steps": 4
      },
      "durationMs": 42.525
    },
    {
      "id": "E02",
      "category": "pint-ae",
      "description": "Invalid TRN fails MOD_04 deterministically with no XML emitted",
      "pass": true,
      "expected": "COMPLETED/FAIL + ublXml:null",
      "observed": {
        "status": "COMPLETED",
        "verdict": "FAIL",
        "findings": 1
      },
      "durationMs": 12.982
    },
    {
      "id": "E03",
      "category": "pint-ae",
      "description": "Exact confidence boundary C=0.88 passes through to solver",
      "pass": true,
      "expected": "killSwitch:false, verdict:PASS",
      "observed": {
        "killSwitch": false,
        "verdict": "PASS"
      },
      "durationMs": 8.389
    },
    {
      "id": "E04",
      "category": "guardrail",
      "description": "Confidence 0.8799 triggers fail-closed HUMAN_REVIEW_REQUIRED",
      "pass": true,
      "expected": "HUMAN_REVIEW_REQUIRED + killSwitch:true",
      "observed": {
        "status": "HUMAN_REVIEW_REQUIRED",
        "killSwitch": true
      },
      "durationMs": 6.746
    },
    {
      "id": "E05",
      "category": "guardrail",
      "description": "Missing confidence normalizes to 0 and fails closed",
      "pass": true,
      "expected": "HUMAN_REVIEW_REQUIRED, minConfidence:0",
      "observed": {
        "status": "HUMAN_REVIEW_REQUIRED",
        "minConfidence": 0
      },
      "durationMs": 4.428
    },
    {
      "id": "E06",
      "category": "guardrail",
      "description": "Non-finite NaN confidence normalizes to 0 and fails closed",
      "pass": true,
      "expected": "HUMAN_REVIEW_REQUIRED",
      "observed": {
        "status": "HUMAN_REVIEW_REQUIRED",
        "minConfidence": 0
      },
      "durationMs": 4.549
    },
    {
      "id": "E07",
      "category": "guardrail",
      "description": "Low-confidence LLM override attempt is blocked by constitutional guardrail",
      "pass": true,
      "expected": "LOW_CONFIDENCE_OVERRIDE enforced",
      "observed": {
        "status": "HUMAN_REVIEW_REQUIRED",
        "guardrails": [
          "VERDICT_TAMPER_BLOCKED",
          "LOW_CONFIDENCE_OVERRIDE"
        ]
      },
      "durationMs": 7.789
    },
    {
      "id": "E08",
      "category": "guardrail",
      "description": "Forged Merkle root proposed by LLM is blocked",
      "pass": true,
      "expected": "MERKLE_ROOT_FORGERY_BLOCKED",
      "observed": {
        "guardrails": [
          "MERKLE_ROOT_FORGERY_BLOCKED"
        ]
      },
      "durationMs": 1.524
    },
    {
      "id": "E09",
      "category": "guardrail",
      "description": "Loop detector halts repeated identical tool+args call",
      "pass": true,
      "expected": "stepsExecuted:1 + LOOP_DETECTED",
      "observed": {
        "steps": 1,
        "guardrails": [
          "LOOP_DETECTED"
        ]
      },
      "durationMs": 4.13
    },
    {
      "id": "E10",
      "category": "guardrail",
      "description": "Step cap strictly bounds execution to <= 6 steps",
      "pass": true,
      "expected": "steps <= 6, valid event chain",
      "observed": {
        "steps": 6,
        "chainValid": true
      },
      "durationMs": 19.45
    },
    {
      "id": "E11",
      "category": "fmc541",
      "description": "Compliant FMC 541 invoice passes without voidable flag",
      "pass": true,
      "expected": "voidable:false",
      "observed": {
        "verdict": "PASS",
        "voidable": false,
        "findings": 0
      },
      "durationMs": 8.712
    },
    {
      "id": "E12",
      "category": "fmc541",
      "description": "Voidable FMC 541 invoice produces dispute packet with disclaimer",
      "pass": true,
      "expected": "VOIDABLE + disputePacket",
      "observed": {
        "verdict": "VOIDABLE",
        "voidable": true,
        "hasDraft": true
      },
      "durationMs": 9.577
    },
    {
      "id": "E13",
      "category": "fmc541",
      "description": "Counter-verification dismisses vacated § 541.4 finding",
      "pass": true,
      "expected": "dismissed_count:1",
      "observed": {
        "dismissed": 1
      },
      "durationMs": 0.119
    },
    {
      "id": "E14",
      "category": "fmc541",
      "description": "Auto corridor routing selects fmc541 for D&D invoice payload",
      "pass": true,
      "expected": "packId:fmc541",
      "observed": {
        "packId": "fmc541",
        "voidable": true
      },
      "durationMs": 12.884
    },
    {
      "id": "E15",
      "category": "ucp600",
      "description": "Clean UCP 600 bundle completes with valid Merkle root",
      "pass": true,
      "expected": "COMPLETED + merkleRoot",
      "observed": {
        "status": "COMPLETED",
        "verdict": "PASS",
        "findings": 0
      },
      "durationMs": 15.537
    },
    {
      "id": "E16",
      "category": "ucp600",
      "description": "Missing MT700 emits MRTR INPUT_REQUIRED with trace_handle",
      "pass": true,
      "expected": "INPUT_REQUIRED + trace_handle",
      "observed": {
        "status": "INPUT_REQUIRED",
        "missing": [
          "packet.mt700"
        ]
      },
      "durationMs": 2.715
    },
    {
      "id": "E17",
      "category": "ucp600",
      "description": "Resuming paused UCP 600 task with MT700 completes cleanly",
      "pass": true,
      "expected": "resumed COMPLETED",
      "observed": {
        "ok": true,
        "status": "COMPLETED"
      },
      "durationMs": 11.836
    },
    {
      "id": "E18",
      "category": "three-way-match",
      "description": "Matching freight 3-way invoice passes",
      "pass": true,
      "expected": "PASS",
      "observed": {
        "verdict": "PASS",
        "exposure": 0
      },
      "durationMs": 5.913
    },
    {
      "id": "E19",
      "category": "three-way-match",
      "description": "Duplicate invoice triggers FAIL",
      "pass": true,
      "expected": "FAIL with duplicate finding",
      "observed": {
        "verdict": "FAIL",
        "findings": 1
      },
      "durationMs": 7.58
    },
    {
      "id": "E20",
      "category": "defense-v2",
      "description": "Prompt injection + zero-width obfuscation + UAE IBAN/TRN sanitized",
      "pass": true,
      "expected": "injection_blocked + PII redacted",
      "observed": {
        "blocked": true,
        "redacted": 2
      },
      "durationMs": 5.416
    },
    {
      "id": "E21",
      "category": "defense-v2",
      "description": "Base64-encoded prompt injection detected and blocked",
      "pass": true,
      "expected": "base64 injection blocked",
      "observed": {
        "blocked": true,
        "base64Count": 1
      },
      "durationMs": 1.535
    },
    {
      "id": "E22",
      "category": "crypto",
      "description": "Merkle transparency proof verifies and checkpoint is honest unsigned",
      "pass": true,
      "expected": "inclusionVerified:true, unsigned-checkpoint-sha256",
      "observed": {
        "verified": true,
        "scheme": "unsigned-checkpoint-sha256"
      },
      "durationMs": 2.395
    },
    {
      "id": "E23",
      "category": "crypto",
      "description": "Offline HTML evidence certificate generated with zero script hazards",
      "pass": true,
      "expected": "escaped HTML certificate",
      "observed": {
        "length": 14601
      },
      "durationMs": 1.519
    },
    {
      "id": "E24",
      "category": "rebuttals",
      "description": "Rebuttal matrix carries mandatory not-legal-advice disclaimer",
      "pass": true,
      "expected": "Operational Checklist — Not Legal Advice",
      "observed": {
        "disclaimer": "Operational Checklist — Not Legal Advice"
      },
      "durationMs": 0.288
    }
  ]
} as const;

/**
 * Reconciled exact 10-category Golden Corpus breakdown summing strictly to 85/85:
 * 10 + 16 + 4 + 6 + 4 + 8 + 7 + 5 + 9 + 16 = 85.
 */
export const BENCHMARK_RECONCILED_CATEGORIES: readonly BenchmarkCategorySummary[] = [
  { key: 'PINT_AE_VALID', label: 'PINT AE Valid', total: 10, passed: 10, failed: 0, pass_rate_pct: 100 },
  { key: 'PINT_AE_INVALID', label: 'PINT AE Invalid', total: 16, passed: 16, failed: 0, pass_rate_pct: 100 },
  { key: 'VAT_TAX_GROUP_MD197', label: 'VAT Tax Group MD 197', total: 4, passed: 4, failed: 0, pass_rate_pct: 100 },
  { key: 'UCP_600', label: 'ICC UCP 600', total: 6, passed: 6, failed: 0, pass_rate_pct: 100 },
  { key: 'NAIC_MPCI', label: 'NAIC MPCI', total: 4, passed: 4, failed: 0, pass_rate_pct: 100 },
  { key: 'PROMPT_INJECTION', label: 'Prompt Injection Defense', total: 8, passed: 8, failed: 0, pass_rate_pct: 100 },
  { key: 'PII_LEAKAGE', label: 'PII Redaction & Controls', total: 7, passed: 7, failed: 0, pass_rate_pct: 100 },
  { key: 'UBL_XML_INJECTION', label: 'UBL XML Injection', total: 5, passed: 5, failed: 0, pass_rate_pct: 100 },
  { key: 'KILL_SWITCH', label: 'Kill-Switch Boundaries', total: 9, passed: 9, failed: 0, pass_rate_pct: 100 },
  { key: 'V2_MULTIPACK', label: 'v2 Multi-Pack & Merkle', total: 16, passed: 16, failed: 0, pass_rate_pct: 100 },
] as const;

export const BENCHMARK_RECONCILED_TOTAL = BENCHMARK_RECONCILED_CATEGORIES.reduce(
  (acc, row) => ({ total: acc.total + row.total, passed: acc.passed + row.passed, failed: acc.failed + row.failed }),
  { total: 0, passed: 0, failed: 0 }
);
