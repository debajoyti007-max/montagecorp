# Montage Corporation

Full-stack digital license storefront, reseller distribution portal, and supplier fulfillment bridge built with React, TypeScript, Vite, Vercel Serverless Functions, and Supabase Postgres.

---

## Architecture Overview

```text
montagecorp/
├── api/
│   ├── router.ts                 # Unified Vercel Serverless router (/api/router?route=...)
│   ├── _lib/
│   │   ├── buyerFulfill.ts       # Atomic distributed lock & idempotent buyer order fulfillment
│   │   ├── cache.ts              # In-memory TTL & inflight request coalescing
│   │   ├── depositHelper.ts      # Shared wallet deposit flow (YouPI UPI, Manual UPI, TRC20)
│   │   ├── portalConfig.ts       # Roles, permissions, deposit tiers, variant normalization
│   │   ├── supabase.ts           # Supabase REST/RPC client, AES-256-GCM encryption, mint Saga
│   │   ├── supplier.ts           # sellerdashboard.store catalog sync & key generation bridge
│   │   └── youpi.ts              # YouPI-PG session creation, polling, and HMAC verification
│   ├── _routes/                  # Auth, portal bootstrap, keys, deposits, accounts, admin, buyer, webhooks
│   └── v1/
│       ├── generate_key.ts       # Bearer API endpoint (/api/v1/generate_key & generate_key.php)
│       └── verify_key.ts         # License + HWID validation endpoint (/api/v1/verify_key)
├── src/
│   ├── api/client.ts             # Typed frontend API client & public catalog localStorage cache
│   ├── components/               # TopBar, DrawerMenu, CreateAccountModal, UpiPaymentBox, WalletDepositSection
│   ├── data/constants.ts         # Themes, tiers, default permissions, currency helpers
│   ├── pages/                    # AdminPages, SellerPages, BuyerPages, LoginPage, ProfilePage
│   ├── styles/montage.css        # Design system styling
│   ├── types/portal.ts           # Shared UI & payload TypeScript interfaces
│   └── utils/                    # NPCI UPI QR / intent URI builders & motion helpers
├── scripts/
│   ├── load-env.mjs              # Shared .env.local loader for CLI and test scripts
│   ├── create-owner.mjs          # Bootstrap Root Owner CLI (`npm run create-owner`)
│   └── local-api.mjs             # Local HTTP bridge matching Vercel rewrites (`npm run dev:api`)
├── supabase/migrations/          # Postgres schema, RLS policies, and SECURITY DEFINER RPCs
└── tests/portal.test.mjs         # Node test runner suite (unit + mocked integration + live checks)
```

---

## Roles, Credits & Permissions

| Role | Access Scope | Wallet Top-Ups | Product & Price Controls |
|---|---|---|---|
| **Owner (`owner`)** | Full platform control, supplier API & gateway settings, unlimited minting | Admin credit management (`Add` / `Set`) | Uncapped; manages catalog, markups, and all accounts |
| **Admin (`admin`)** | Manages downline resellers & buyers, reviews downline/buyer deposits | Standard `DEPOSIT_TIERS` (`+200%`) or Owner adjustments | Can set downline discounts & `allowedProducts` within own bounds |
| **Reseller (`reseller`)** | Bulk Key Generator (`1–20` keys), Key History, API Key access, Sub-Sellers, Shop Bot | Wholesale tiers (`DEPOSIT_TIERS`) + credit transfers to downline | Per-account discount (`0–90%`), product allowlist, granular permission toggles |
| **Buyer (`buyer`)** | Public Showcase & Pop-up checkout, Wallet & Credits (`buyer-wallet`), My Orders, Key Verification & HWID Reset | **1:1 Wallet Credits** (`BUYER_DEPOSIT_TIERS`: `$1 -> $1` up to `$50 -> $50`), reject bonus tiers | Individual permissions (`addBalance`, `generateKeys` for `WALLET` checkout, `deviceReset`), optional VIP discount & `allowedProducts` |

### Payment Methods
- **Wallet Credits (`WALLET`)**: Signed-in buyers (with `generateKeys` enabled) spend pre-loaded wallet credits for instant automated key delivery via the Two-Phase Mint Saga.
- **YouPI Automated UPI (`YOUPI_UPI`)**: Hosted gateway checkout (`createYoupiPaymentSession`) fulfilled on verified `RECONCILED` webhook/poll (`youpi-webhook`).
- **Dynamic PhonePe / UPI QR (`UPI`)**: Per-item NPCI `upi://pay` QR generated client-side (`8170859653-2@ybl` fallback, customizable in Owner Gateway Settings) with cross-table duplicate UTR protection.
- **USDT TRC20 (`USDT (TRC20)`)**: Manual TX hash submission queued for Owner/Admin verification.

---

## Environment Setup

Copy `.env.example` to `.env.local` and fill in your credentials:

```bash
cp .env.example .env.local
```

Required variables:
- `SUPABASE_URL` & `SUPABASE_SECRET_KEY` (server-side only; never expose with `VITE_`)
- `SUPPLIER_API_URL` & `SUPPLIER_API_TOKEN` (upstream `sellerdashboard.store` API credentials)
- `VITE_SUPABASE_URL` & `VITE_SUPABASE_ANON_KEY` (public frontend reference)

Optional variables:
- `MONTAGE_SETUP_KEY` — enables one-time Root Owner initialization via `/api/auth/setup-owner`
- `YOUPI_ENABLED`, `YOUPI_API_URL`, `YOUPI_MERCHANT_ID`, `YOUPI_MERCHANT_API_KEY`, `YOUPI_WEBHOOK_SECRET`, `YOUPI_AUTO_FULFILL_OBSERVED` — fallback env config (can also be saved AES-256-GCM encrypted in Owner Gateway Settings)
- `API_PORT` — local API bridge port for `npm run dev:api` (defaults to `8787`)

---

## Development & Verification Commands

Requires **Node.js 24.x**.

```bash
# Install dependencies
npm install

# Run local API server on :8787 + Vite frontend on :5179 (run in separate terminals)
npm run dev:api
npm run dev

# Create a Root Owner account directly against Supabase
npm run create-owner -- <username> <password> [email]

# Type-check both frontend and serverless API
npm run typecheck

# Production TypeScript + Vite bundle
npm run build

# Run automated test suite (compiles API to .api-dist and runs node:test)
npm test
```

---

## Reseller Developer API (`/api/v1`)

Accounts with `apiAccess` enabled receive a per-account Bearer key (`MC_LIVE_...`) visible in **API Access**.

### Mint Keys (`POST /api/v1/generate_key.php`)

```bash
curl -s -X POST "https://montage-corporation.vercel.app/api/v1/generate_key.php" \
  -H "Authorization: Bearer <API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{"duration_id": 0, "quantity": 1, "idempotency_key": "order-123"}'
```

### Verify Key & Bind HWID (`POST /api/v1/verify_key`)

```bash
curl -s -X POST "https://montage-corporation.vercel.app/api/v1/verify_key" \
  -H "Content-Type: application/json" \
  -d '{"key": "<LICENSE_KEY>", "hwid": "<DEVICE_HWID>"}'
```

---

## Database & Deployment

1. Apply migrations inside `supabase/migrations/` (`20261208000000_montage_independent_schema.sql`, followed by `20261208120000_montage_buyer_youpi_forward.sql` if upgrading an existing database).
2. Deploy to Vercel; `vercel.json` maps `/api/*` rewrites onto `/api/router` and `/api/v1/*`, applies `Strict-Transport-Security`, `X-Content-Type-Options`, `Referrer-Policy`, and `X-Frame-Options` headers, and serves SPA fallback routes cleanly from `/index.html`.
