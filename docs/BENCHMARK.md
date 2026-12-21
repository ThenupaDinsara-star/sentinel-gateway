# Sentinel Gateway v2.0.0 — Synthetic Golden Corpus Benchmark

> **Disclaimer**: Measured on deterministic synthetic fixtures only. Not an external FTA certification, third-party audit, legal advice, or real-world banking accuracy claim.

- **Corpus Label**: Synthetic Golden Corpus
- **Total Deterministic Fixtures**: **85** (**85** passed, **0** failed — **100%**)
- **Core PINT AE / UCP / MPCI / Security Fixtures**: 69
- **v2.0.0 Multi-Pack & RFC 6962 Proof Fixtures**: 16 (16/16 passed)
- **Generated At (UTC)**: `2026-12-21T11:09:23.843Z`
- **Runtime**: Node.js `v22.23.5` (local deterministic CPU execution, zero network calls)
- **Reproduce**: `node scripts/run-benchmark-v2.ts`
- **Machine-Readable Artifact**: [`docs/BENCHMARK.json`](./BENCHMARK.json)

## Headline Metrics (Synthetic Golden Corpus)

| Metric | Value | Notes |
| --- | --- | --- |
| Total Deterministic Fixtures | **85** | Zero external API or network dependencies |
| Compliance Violation Recall | **100%** | 24/24 caught (0 FN) |
| Compliance False-Positive Rate | **0%** | 0/16 valid docs rejected |
| PII Redaction Rate (UAE IBAN / TRN) | **100%** | 6/6 redacted cleanly |
| Prompt-Injection Block Rate | **100%** | 8/8 blocked |
| UBL XML Injection Neutralization | **5/5** | Structural XML audit after compilation |
| Kill-Switch Boundary Accuracy (`C < 0.88`) | **100%** | 9/9 |
| v2.0.0 Multi-Pack & Merkle Proofs | **16/16** | FMC 541, UCP 600, PINT AE v1.0.5, 3-Way Match, NAIC MPCI, RFC 6962 |

## Local Deterministic CPU Latency (`evaluateCompliance`)

| Min | p50 | Mean | p95 | Max | Samples |
| --- | --- | --- | --- | --- | --- |
| 0.015 ms | 0.024 ms | 0.032 ms | 0.059 ms | 1.522 ms | 400 |

## v2.0.0 Multi-Pack & Transparency Proof Results

| ID | Pack | Scenario | Expected | Actual | Result | Time |
| --- | --- | --- | --- | --- | --- | --- |
| `V2-FMC-01` | `fmc541` | Valid compliant import D&D invoice | `PASS` | `PASS` | PASS | 13.308 ms |
| `V2-FMC-02` | `fmc541` | Missing § 541.6(e) certification -> voidable FAIL | `FAIL:VOIDABLE` | `FAIL:VOIDABLE` | PASS | 11.929 ms |
| `V2-FMC-03` | `fmc541` | Post-vacatur § 541.4 motor carrier billed -> ADVISORY only | `ADVISORY:NON_VOIDABLE` | `ADVISORY:NON_VOIDABLE` | PASS | 6.583 ms |
| `V2-FMC-04` | `fmc541` | § 541.7 late VOCC issuance (>30 days) -> voidable FAIL | `FAIL:VOIDABLE` | `FAIL:VOIDABLE` | PASS | 3.637 ms |
| `V2-FMC-05` | `fmc541` | § 541.6(c)(3) arithmetic mismatch -> voidable FAIL | `FAIL:VOIDABLE` | `FAIL:VOIDABLE` | PASS | 1.058 ms |
| `V2-UCP-01` | `ucp600` | Compliant N-file LC bundle | `PASS` | `PASS` | PASS | 5.598 ms |
| `V2-UCP-02` | `ucp600` | Art. 28 under-insured CIF (<110%) | `FAIL` | `FAIL` | PASS | 1.141 ms |
| `V2-UCP-03` | `ucp600` | Art. 14(c) late presentation (>21 days) | `FAIL` | `FAIL` | PASS | 0.954 ms |
| `V2-PINT-01` | `pint-ae` | Valid PINT AE v1.0.5 + +04:00 issueTime | `PASS` | `PASS` | PASS | 1.968 ms |
| `V2-PINT-02` | `pint-ae` | Dummy TRN 9900000098 rejected on taxable invoice | `FAIL` | `FAIL` | PASS | 0.927 ms |
| `V2-PINT-03` | `pint-ae` | Non-UAE timezone issueTime rejected (ibr-190-ae) | `FAIL` | `FAIL` | PASS | 0.689 ms |
| `V2-3WM-01` | `three-way-match` | Matching freight RateCon/BoL/Invoice | `PASS` | `PASS` | PASS | 1.232 ms |
| `V2-3WM-02` | `three-way-match` | Retail 1P missing POD signature & shortage | `FAIL` | `FAIL` | PASS | 0.536 ms |
| `V2-MPCI-01` | `naic-mpci` | Valid NAIC MPCI customs filing | `PASS` | `PASS` | PASS | 0.582 ms |
| `V2-MERKLE-01` | `transparency-log` | RFC 6962 inclusion proof verify (n=7, idx=4) | `PASS` | `PASS` | PASS | 3.747 ms |
| `V2-MERKLE-02` | `transparency-log` | RFC 6962 consistency proof verify (m=3 -> n=7) | `PASS` | `PASS` | PASS | 5.501 ms |
