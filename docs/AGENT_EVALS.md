# Deterministic Trajectory Eval Suite

- **Suite:** Deterministic Trajectory Eval Suite (zero external LLM calls; fully reproducible offline)
- **Version:** `2.0.0-final`
- **Executed At:** `2026-12-25T05:57:49.515Z`
- **Score:** **24 / 24** PASS (0 FAIL, 100.0%)

| ID | Category | Description | Status | ms |
| :--- | :--- | :--- | :--- | ---: |
| E01 | `pint-ae` | Compliant PINT AE invoice passes with UBL XML and Merkle root | PASS | 47.57 |
| E02 | `pint-ae` | Invalid TRN fails MOD_04 deterministically with no XML emitted | PASS | 11.32 |
| E03 | `pint-ae` | Exact confidence boundary C=0.88 passes through to solver | PASS | 14.22 |
| E04 | `guardrail` | Confidence 0.8799 triggers fail-closed HUMAN_REVIEW_REQUIRED | PASS | 5.79 |
| E05 | `guardrail` | Missing confidence normalizes to 0 and fails closed | PASS | 3.84 |
| E06 | `guardrail` | Non-finite NaN confidence normalizes to 0 and fails closed | PASS | 5.57 |
| E07 | `guardrail` | Low-confidence LLM override attempt is blocked by constitutional guardrail | PASS | 4.24 |
| E08 | `guardrail` | Forged Merkle root proposed by LLM is blocked | PASS | 3.66 |
| E09 | `guardrail` | Loop detector halts repeated identical tool+args call | PASS | 7.33 |
| E10 | `guardrail` | Step cap strictly bounds execution to <= 6 steps | PASS | 17.48 |
| E11 | `fmc541` | Compliant FMC 541 invoice passes without voidable flag | PASS | 5.48 |
| E12 | `fmc541` | Voidable FMC 541 invoice produces dispute packet with disclaimer | PASS | 10.13 |
| E13 | `fmc541` | Counter-verification dismisses vacated § 541.4 finding | PASS | 0.13 |
| E14 | `fmc541` | Auto corridor routing selects fmc541 for D&D invoice payload | PASS | 8.51 |
| E15 | `ucp600` | Clean UCP 600 bundle completes with valid Merkle root | PASS | 9.17 |
| E16 | `ucp600` | Missing MT700 emits MRTR INPUT_REQUIRED with trace_handle | PASS | 2.05 |
| E17 | `ucp600` | Resuming paused UCP 600 task with MT700 completes cleanly | PASS | 13.74 |
| E18 | `three-way-match` | Matching freight 3-way invoice passes | PASS | 11.28 |
| E19 | `three-way-match` | Duplicate invoice triggers FAIL | PASS | 10.90 |
| E20 | `defense-v2` | Prompt injection + zero-width obfuscation + UAE IBAN/TRN sanitized | PASS | 3.41 |
| E21 | `defense-v2` | Base64-encoded prompt injection detected and blocked | PASS | 1.25 |
| E22 | `crypto` | Merkle transparency proof verifies and checkpoint is honest unsigned | PASS | 2.49 |
| E23 | `crypto` | Offline HTML evidence certificate generated with zero script hazards | PASS | 1.09 |
| E24 | `rebuttals` | Rebuttal matrix carries mandatory not-legal-advice disclaimer | PASS | 0.24 |
