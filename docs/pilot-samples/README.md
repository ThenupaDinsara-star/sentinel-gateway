# Sentinel Gateway — Synthetic Pilot Samples

All payloads in this directory are **100% synthetic** (`"synthetic": true`), PII-safe fixtures for testing Sentinel Gateway endpoints and `@sentinel/sdk`. They contain zero real company names, zero real TRNs, zero real IBANs, and zero real bill-of-lading/container identifiers.

## Files

| File | Policy Pack | Purpose |
| --- | --- | --- |
| `01-fmc541-missing-cert-and-late.json` | `fmc541` | Ocean detention invoice violating § 541.6(e)(1)-(2) certifications and the § 541.7 30-day issuance clock (44 days elapsed). |
| `02-fmc541-arithmetic-overcharge.json` | `fmc541` | Demurrage invoice with a `days × rate_per_day` arithmetic mismatch (`$450` expected vs `$750` billed) and missing § 541.6(d)(2) `dispute_url`. |
| `03-fmc541-nvocc-passthrough.json` | `fmc541` | NVOCC pass-through billed to a drayage carrier: triggers the post-Sept 23, 2025 `World Shipping Council v. FMC` vacatur advisory on § 541.4 (non-voiding) and omits § 541.6(a)(4) `liability_basis`. |
| `04-ucp600-discrepant-lc-bundle.json` | `ucp600` | Discrepant LC bundle (amount over LC limit, late shipment, port of discharge mismatch, claused BoL). |
| `05-pint-ae-v105-invoice.json` | `pint-ae` | Compliant UAE Peppol PINT AE v1.0.5 tax invoice (`typeCode: "380"`, `+04:00` offset, synthetic TRNs/IBAN). |

## Quick Usage

### FMC 541 Scan / Full Clear

```bash
curl -sS -X POST https://sentinel-gateway.acrn-vault.workers.dev/v1/clear \
  -H 'Content-Type: application/json' \
  --data-binary @docs/pilot-samples/01-fmc541-missing-cert-and-late.json | jq .
```

### UCP 600 Bundle

```bash
curl -sS -X POST https://sentinel-gateway.acrn-vault.workers.dev/v1/clear \
  -H 'Content-Type: application/json' \
  --data-binary @docs/pilot-samples/04-ucp600-discrepant-lc-bundle.json | jq .
```

### UAE PINT AE v1.0.5 Validation

```bash
curl -sS -X POST https://sentinel-gateway.acrn-vault.workers.dev/v1/validate \
  -H 'Content-Type: application/json' \
  --data-binary @docs/pilot-samples/05-pint-ae-v105-invoice.json | jq .
```

## Notice

Automated invoice verification, cryptographic archiving, and factual draft generation only — not legal advice, not a bank, not a customs broker, and not an FTA-accredited ASP.
