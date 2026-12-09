# Montage Corporation

Full-stack digital license storefront, reseller distribution portal, and supplier fulfillment bridge built with React, TypeScript, Vite, Vercel Serverless Functions, Razorpay Standard Checkout, and Supabase Postgres.

---

## Architecture Overview

```text
montagecorp/
├── api/
│   ├── router.ts                 # Unified Vercel Serverless router (/api/router?route=...)
│   ├── _lib/
│   │   ├── buyerFulfill.ts       # Atomic distributed lock & idempotent buyer order fulfillment
│   │   ├── cache.ts              # In-memory TTL & inflight request coalescing
│   │   ├── depositHelper.ts      # Shared Razorpay wallet deposit creation helper
│   │   ├── portalConfig.ts       # Roles, permissions, deposit tiers, variant normalization
│   │   ├── razorpay.ts           # Razorpay Order API, encrypted settings, HMAC signature verification
│   │   ├── razorpayFulfill.ts    # Atomic payment capture & order/deposit fulfillment verifier
│   │   ├── supabase.ts           # Supabase REST/RPC client, AES-256-GCM encryption, mint Saga
│   │   └── supplier.ts           # sellerdashboard.store catalog sync & key generation bridge
│   ├── _routes/                  # Auth, portal bootstrap, keys, deposits, accounts, admin, buyer, webhook
│   └── v1/
│       ├── generate_key.ts       # Bearer API endpoint (/api/v1/generate_key & generate_key.php)
│       └── verify_key.ts         # License + HWID validation endpoint (/api/v1/verify_key)
├── src/
│   ├── api/client.ts             # Typed frontend API client & public catalog localStorage cache
│   ├── components/               # TopBar, DrawerMenu, CreateAccountModal, WalletDepositSection
│   ├── data/constants.ts         # Themes, tiers, default permissions, currency helpers
│   ├── pages/                    # AdminPages, SellerPages, BuyerPages, LoginPage, ProfilePage
│   ├── styles/montage.css        # Design system styling
│   ├── types/portal.ts           # Shared UI & payload TypeScript interfaces
│   └── utils/                    # Razorpay Checkout modal SDK loader & motion helpers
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
| **Owner (`owner`)** | Full platform control, supplier API & Razorpay gateway settings, unlimited minting | Admin credit management (`Add` / `Set`) | Uncapped; manages catalog, markups, and all accounts |
| **Admin (`admin`)** | Manages downline resellers & buyers, reviews downline/buyer deposits | Razorpay `DEPOSIT_TIERS` (`+200%`) or Owner adjustments | Can set downline discounts & `allowedProducts` within own bounds |
| **Reseller (`reseller`)** | Bulk Key Generator (`1–20` keys), Key History, API Key access, Sub-Sellers, Shop Bot | Wholesale tiers (`DEPOSIT_TIERS`) via Razorpay + credit transfers | Per-account discount (`0–90%`), product allowlist, granular permission toggles |
| **Buyer (`buyer`)** | Public Showcase & Pop-up checkout, Wallet & Credits (`buyer-wallet`), My Orders, Key Verification & HWID Reset | **1:1 Wallet Credits** (`BUYER_DEPOSIT_TIERS`: `$1 -> $1` up to `$50 -> $50`) via Razorpay | Individual permissions (`addBalance`, `generateKeys` for `WALLET` checkout, `deviceReset`), optional VIP discount & `allowedProducts` |

### Checkout & Payment Flow (Razorpay + Internal Wallet Credits)
1. **Order Creation (`POST /api/buyer/public` / `POST /api/deposits`)**: Computes INR payable (`Math.round(amountInr * 100)` paise, enforcing minimum `100` paise), creates a Razorpay Order (`currency: 'INR'`, `payment_capture: 1`) via Basic Auth with `RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET`, and records an atomic `rzp_order:...` mapping.
2. **Razorpay Standard Modal (`src/utils/razorpay.ts`)**: Dynamically loads `https://checkout.razorpay.com/v1/checkout.js` and opens the Razorpay Checkout popup supporting UPI, Cards, NetBanking, and Wallets, handling `payment.failed` and `modal.ondismiss` cleanly.
3. **Cryptographic Verification & Fulfillment (`action: 'verify_razorpay'` / Webhook)**:
   - Verifies Checkout HMAC-SHA256 `${order_id}|${payment_id}` with `KEY_SECRET` via `razorpay` SDK `validatePaymentVerification`, confirms captured status/amount against the Razorpay Payments API, and immediately delivers the license key or credits the user's wallet.
   - Supports webhook delivery at `POST /api/payments/razorpay-webhook` verifying `X-Razorpay-Signature` with `RAZORPAY_WEBHOOK_SECRET` for `payment.captured` and `order.paid` events.
4. **Wallet Credits (`WALLET`)**: Signed-in buyers (with `generateKeys` enabled) spend pre-loaded wallet credits for instant automated license delivery via the Two-Phase Mint Saga.

---

## Environment Setup

Copy `.env.example` to `.env.local` and configure credentials:

```bash
cp .env.example .env.local
```

Required variables:
- `SUPABASE_URL` & `SUPABASE_SECRET_KEY` (server-side only; never prefix secrets with `VITE_`)
- `SUPPLIER_API_URL` & `SUPPLIER_API_TOKEN` (upstream `sellerdashboard.store` API credentials)
- `RAZORPAY_ENABLED`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` (Razorpay Standard Checkout credentials, also configurable AES-256-GCM encrypted in Owner Gateway Settings)
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_RAZORPAY_KEY_ID` (public client keys; never expose `KEY_SECRET`)

Optional variables:
- `RAZORPAY_WEBHOOK_SECRET` — enables `X-Razorpay-Signature` webhook verification at `/api/payments/razorpay-webhook`
- `MONTAGE_SETUP_KEY` — enables one-time Root Owner initialization via `/api/auth/setup-owner`
- `API_PORT` — local API bridge port for `npm run dev:api` (defaults to `8787`)

---

## Development & Verification Commands

Requires **Node.js 24.x**.

```bash
# Install dependencies (includes official `razorpay` Node SDK)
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
2. Set production environment variables on Vercel (including `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `VITE_RAZORPAY_KEY_ID`, and optional `RAZORPAY_WEBHOOK_SECRET`), and configure your Razorpay Dashboard webhook URL to `https://montage-corporation.vercel.app/api/payments/razorpay-webhook` for `payment.captured` and `order.paid` events.
