---
description: Sentinel Gateway v4.0 Hard Bans & Fail-Closed Autonomous Agent Invariants
---

# Sentinel Gateway v4.0 Invariants

1. **Identity & Commercial Positioning**
   - Identity: Autonomous Commercial Cash-Recovery & Cryptographic Dispute Agent.
   - Commercial model: **$0 Upfront / 20% Performance Recovery Fee** on verified recovered retailer deductions & chargebacks; Agentic MCP / A2A toll-gate: `$0.00` free discovery & `/verify/:id`, **3 free unauthenticated recovery audits**, `$15.00 USD` per automated audit thereafter, `$49.00 USD` per submission-ready cryptographic dispute dossier (`$0.00` under 20% contingency or non-recoverable verdict).
   - Hard bans: NO passive "compliance police officer" hero positioning, NO weak `$19/mo` or `$450/mo` SaaS hero pricing, NO generic KYB/AML/HIPAA/chatbot pivots, NO "Book a Demo" / "Contact Sales" walls blocking the 3 free audits or `/verify/:id`.

2. **Strict Honesty & Disclosures**
   - Never fabricate customers, ARR, case studies, win-rate claims, or unmeasured latency/cost metrics. Write `UNKNOWN` for anything unmeasured.
   - Disclose explicitly on `/` and in reports: `$0 ARR`, `0 paying clients`, `synthetic test fixtures`, historical `26s` extraction baseline vs newly measured ms/cost, and scope disclaimer: *Autonomous Evidence Reconciliation, Cryptographic Archiving & Submission-Ready Dispute Packet Generation — Not Legal Advice, Not a Bank, Not a Licensed Customs Broker, Not an FTA-Accredited ASP.*

3. **Autonomous AI Agent Fail-Closed Architecture**
   - **CaMeL Dual-LLM Context Isolation**: `apps/worker/src/sandbox/quarantineParser.ts` has zero tools, zero network egress, zero memory writes. Strips hidden HTML/CSS, zero-width Unicode, invisible text, PDF/email metadata prompt-injection payloads. Emits RFC 8785 canonical JSON + `injectionTelemetry` + Provenance Taint Tags (`trust_level: "TRUSTED_SYSTEM" | "UNTRUSTED_EXTERNAL"`, `origin`, `source_hash`). `planner.ts` never sees raw untrusted text.
   - **Bounded ReAct Orchestrator**: `maxSteps <= 10`. Every numeric and legal determination runs through deterministic Zero-LLM Gate 03/04. Records structured `agentTrace[]`.
   - **Autonomous Evidence Hunter**: Up to 3 autonomous recovery retries when proof is missing or composite confidence `C = 0.40*C_vision + 0.30*C_schema + 0.30*C_rule < 0.88`.
   - **Taint-Guarded Self-Verifying Memory**: Hard-blocks ANY write to long-term case memory if `trust_level === "UNTRUSTED_EXTERNAL"` unless deterministic Gate 03 passed AND `C >= 0.88`.
   - **Exact-Effect Approval Token & 1-Byte Drift Kill Switch**: HMAC-SHA256 bound over `action_type`, `retailer_or_network`, `claim_id`, `recoverable_usd`, `bundle_jcs_sha256`, `policy_revision`, and `expires_at`. Any 1-byte drift or expiry aborts with HTTP `403`, logs the attempt, and blocks `SEALED`.

4. **Baseline & Branch Lock**
   - Never modify or delete git tag `v3.1.0-final` or force-push `origin/main`.
   - Preserve 100% of `v3.1.0-final` tests and features.
   - Do not commit `package-lock.json`.
   - Keep `packages/core` pure TypeScript with zero runtime dependencies (Web Crypto only).
   - Keep Tailwind CSS v3.4 hex/rgba tokens only (no bare `oklch()`), ES2020 target, zero emojis, zero inline HTML event handlers.
