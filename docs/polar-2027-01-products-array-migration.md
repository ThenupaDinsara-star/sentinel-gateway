# Polar.sh `2026-10` -> `2027-01` (`products` Array) Migration Guide

Sentinel Gateway pins `Polar-Version: 2026-10` on every outbound Polar API call and expects `"api_version": "2026-10"` on webhook registrations so the **January 11, 2027** `Current -> 2027-01` cutover cannot break checkout or webhook verification.

## Current State (`v6.0.0-autonomous-engine`)
- `apps/worker/src/saas/billingRouter.ts` sends `Polar-Version: 2026-10` on `/checkouts/` and `/customer-sessions/`.
- Checkout payload already passes the `products: [productId]` array format.
- Webhooks use Standard Webhooks (`whsec_` base64 + `webhook-id`, `webhook-timestamp`, `webhook-signature`).
- Bills `>= $2,500/mo` automatically route away from Polar (`3.4% + $0.30`) to **B2B Wire/ACH (`~$25` flat)** or **`x402` Base USDC** (when `TREASURY_WALLET` is bound).

## Upgrade Checklist for `2027-01`
1. Create a Polar sandbox webhook pinned to `"api_version": "2027-01"`.
2. Diff event payloads (`order.paid`, `subscription.active`, `subscription.updated`, `subscription.revoked`) for any renamed customer/product array fields.
3. Add a feature flag `POLAR_API_VERSION` (default `'2026-10'`) in `billingRouter.ts` to test `2027-01` in sandbox before flipping production.
4. Keep `products: string[]` as the sole checkout product parameter (never regress to deprecated `product_id`).
