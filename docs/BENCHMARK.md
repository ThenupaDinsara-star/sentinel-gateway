# Sentinel Gateway — Synthetic Golden Corpus Benchmark

> **Disclaimer**: Measured on deterministic synthetic fixtures only. Not an external certification or real-world banking accuracy claim.

- **Corpus Label**: Synthetic Golden Corpus
- **Total Deterministic Fixtures**: 69 (69 passed, 0 failed)
- **Generated At (UTC)**: `2026-12-21T07:14:43.713Z`
- **Runtime**: Node.js `v22.23.5` (local deterministic CPU execution, zero network calls)
- **Reproduce**: `node scripts/run-benchmark.ts`
- **Machine-Readable Artifact**: [`docs/BENCHMARK.json`](./BENCHMARK.json)

## Headline Metrics (Synthetic Golden Corpus)

| Metric | Value | Notes |
| --- | --- | --- |
| Deterministic Fixtures | **69** | Zero external API or network dependencies |
| Compliance Violation Recall | **100%** | 24/24 violations caught (0 false negatives) |
| Compliance False-Positive Rate | **0%** | 0/16 valid documents rejected (16 true negatives) |
| MD 197/2026 VAT Group Scope Accuracy | **4/4** | Pure local scope rule check (window `2027-01-01..2028-12-31`) |
| PII Redaction Rate (UAE IBAN / TRN) | **100%** | 6/6 redacted cleanly; 1/1 clean control untouched |
| Prompt-Injection Block Rate | **100%** | 8/8 blocked (direct, ChatML, base64, zero-width, homoglyph, full-width, tool hijack) |
| UBL XML Injection Neutralization | **5/5** | Structural XML audit after compilation (`<script>`, XXE, CDATA, attr breakout, C0 controls) |
| Kill-Switch Boundary Accuracy (`C < 0.88`) | **100%** | 9/9 (7 hold, 2 allow controls incl. exact `0.88`) |

## Local Deterministic CPU Latency (`evaluateCompliance`)

Measured locally across **400 samples** after warm-up passes (Worker CPU budget target: `< 6.000 ms`).

| Min | p50 | Mean | p95 | Max | Samples |
| --- | --- | --- | --- | --- | --- |
| `0.013 ms` | `0.025 ms` | `0.046 ms` | `0.062 ms` | `4.487 ms` | 400 |

## Breakdown by Category

| Category | Total | Passed | Failed | Pass Rate |
| --- | --- | --- | --- | --- |
| `PINT_AE_VALID` | 10 | 10 | 0 | 100% |
| `PINT_AE_INVALID` | 16 | 16 | 0 | 100% |
| `VAT_TAX_GROUP_MD197` | 4 | 4 | 0 | 100% |
| `UCP_600` | 6 | 6 | 0 | 100% |
| `NAIC_MPCI` | 4 | 4 | 0 | 100% |
| `PROMPT_INJECTION` | 8 | 8 | 0 | 100% |
| `PII_LEAKAGE` | 7 | 7 | 0 | 100% |
| `UBL_XML_INJECTION` | 5 | 5 | 0 | 100% |
| `KILL_SWITCH` | 9 | 9 | 0 | 100% |

## Scope & Honest Limitations

- This benchmark evaluates **Sentinel Gateway's deterministic TypeScript engine** (`packages/core`) against **69 hand-crafted synthetic fixtures**.
- It does **not** constitute FTA Accreditation, Peppol ASP certification, third-party security audit sign-off, or real-world banking accuracy metrics.
- Multimodal OCR accuracy depends on external Gemini model extraction quality and is gated separately by the fail-closed `C < 0.88` human kill-switch.
