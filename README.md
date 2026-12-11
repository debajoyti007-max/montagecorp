# Montage Corporation

Full-stack digital license storefront, reseller distribution portal, and supplier fulfillment bridge built with React, TypeScript, Vite, Vercel Serverless Functions, and Supabase Postgres.

---

## Architecture Overview

```text
montagecorp/
├── api/
│   ├── router.ts                 # Unified Vercel Serverless router (/api/router?route=...) with rate limits
│   ├── _lib/
│   │   ├── buyerFulfill.ts       # Atomic distributed lock & idempotent buyer order fulfillment
│   │   ├── cache.ts              # In-memory TTL & inflight request coalescing
│   │   ├── portalConfig.ts       # Roles, permissions, deposit tiers, variant normalization
│   │   ├── rateLimit.ts          # Sliding-window throttling, bounded key hashing & burst cooldowns
│   │   ├── supabase.ts           # Supabase REST/RPC client, AES-256-GCM encryption, mint Saga
│   │   └── supplier.ts           # sellerdashboard.store catalog sync, balance & key generation bridge
│   ├── _routes/                  # Auth, portal bootstrap, keys, deposits, accounts, owner, buyer
│   └── v1/
│       ├── generate_key.ts       # Bearer API endpoint (/api/v1/generate_key & generate_key.php)
│       └── verify_key.ts         # License + HWID validation endpoint (/api/v1/verify_key)
├── src/
│   ├── api/client.ts             # Typed frontend API client, timeouts & public catalog cache
│   ├── components/               # TopBar, DrawerMenu, CreateAccountModal, WalletDepositSection, StorefrontFooter
│   ├── data/constants.ts         # Themes, tiers, default permissions, currency helpers
│   ├── pages/                    # AdminPages, SellerPages, BuyerPages, LoginPage, ProfilePage
│   ├── styles/montage.css        # Design system styling
│   ├── types/portal.ts           # Shared UI & payload TypeScript interfaces
│   └── utils/                    # Async debounce/cooldown/url helpers & motion utilities
├── scripts/
│   ├── load-env.mjs              # Shared .env.local loader for CLI and test scripts
│   ├── create-owner.mjs          # Bootstrap Root Owner CLI (`npm run create-owner`)
│   └── local-api.mjs             # Local HTTP bridge matching Vercel rewrites (`npm run dev:api`)
├── supabase/migrations/          # Postgres schema, RLS policies, and SECURITY DEFINER RPCs
└── tests/portal.test.mjs         # Node test runner suite (unit + mocked integration + live checks)
```

---

## Roles, Credits & Permissions

| Role | Access Scope | Wallet Credits | Product & Price Controls |
|---|---|---|---|
| **Owner (`owner`)** | Full platform control, supplier API & system settings, live supplier wallet view | Manual wallet adjustment (`Add` / `Set`) for resellers & buyers | Uncapped (`$0` internal wallet mints); manages catalog, markups, and all accounts |
| **Reseller (`reseller`)** | Bulk Key Generator (`1–20` keys), Key History, API Key access, Sub-Sellers, Shop Bot | Owner adjustments + sub-seller opening balances (`initialBalanceUsd`) | Per-account discount (`0–90%`), product allowlist, granular permission toggles |
| **Buyer (`buyer`)** | Public Showcase & Pop-up checkout, Wallet & Credits (`buyer-wallet`), My Orders, Key Verification & HWID Reset | Owner manual credit allocation (`1:1` credit spending) | Individual permissions (`addBalance`, `generateKeys` for `WALLET` checkout, `deviceReset`), optional VIP discount & `allowedProducts` |

### Checkout Flow (Wallet Credits + Payment Gateway Slot)
- **Wallet Credits (`WALLET`):** Signed-in buyers, resellers, and owners spend pre-loaded wallet credits for instant automated license delivery via the Two-Phase Mint Saga (`rpc_montage_reserve_mint` -> upstream supplier -> `rpc_montage_finalize_mint` or `rpc_montage_refund_mint` on upstream failure).
- **External Payment Gateway:** Previous Razorpay integration has been completely removed so another payment gateway can be connected cleanly via `POST /api/deposits` and `POST /api/buyer/public`.

---

## Environment Setup

Copy `.env.example` to `.env.local` and configure credentials:

```bash
cp .env.example .env.local
```

Required variables:
- `SUPABASE_URL` & `SUPABASE_SECRET_KEY` (server-side only; never prefix secrets with `VITE_`)
- `SUPPLIER_API_URL` & `SUPPLIER_API_TOKEN` (upstream `sellerdashboard.store` API credentials)
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (public client configuration)

Optional variables:
- `MONTAGE_SETUP_KEY` — enables one-time Root Owner initialization via `/api/auth/setup-owner`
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
2. Configure production environment variables on Vercel and push to `main` (or deploy with Vercel CLI).
