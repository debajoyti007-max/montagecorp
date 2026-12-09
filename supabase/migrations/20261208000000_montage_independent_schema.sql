-- Independent Montage Corporation Schema & RPCs
-- Shares the Supabase instance safely alongside other workloads with strict table isolation (montage_*).

-- 1. Accounts (Independent Montage users: owner, admin, reseller)
CREATE TABLE IF NOT EXISTS public.montage_accounts (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username      TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    email         TEXT NOT NULL DEFAULT '',
    role             TEXT NOT NULL DEFAULT 'reseller' CHECK (role IN ('owner', 'admin', 'reseller', 'buyer')),
    balance_usd   NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (balance_usd >= 0),
    uplink        TEXT NOT NULL DEFAULT 'system',
    status        TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'BANNED')),
    permissions      JSONB NOT NULL DEFAULT '{}'::jsonb,
    discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (discount_percent >= 0 AND discount_percent <= 90),
    allowed_products JSONB NOT NULL DEFAULT '[]'::jsonb,
    api_key_hash     TEXT NOT NULL DEFAULT '',
    api_key_enc      TEXT NOT NULL DEFAULT '',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_montage_accounts_username_lower
    ON public.montage_accounts (LOWER(username));

CREATE UNIQUE INDEX IF NOT EXISTS idx_montage_accounts_single_owner
    ON public.montage_accounts ((true))
    WHERE role = 'owner';

-- 2. Sessions
CREATE TABLE IF NOT EXISTS public.montage_sessions (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id    UUID NOT NULL REFERENCES public.montage_accounts(id) ON DELETE CASCADE,
    session_token TEXT UNIQUE NOT NULL,
    expires_at    TIMESTAMPTZ NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_montage_sessions_expires_at
    ON public.montage_sessions (expires_at);

-- 3. Products Catalog
CREATE TABLE IF NOT EXISTS public.montage_products (
    id                  TEXT PRIMARY KEY,
    name                TEXT NOT NULL,
    platform            TEXT NOT NULL DEFAULT 'Cross-Platform',
    version             TEXT NOT NULL DEFAULT '1.0.0',
    download_url        TEXT NOT NULL DEFAULT '',
    status              TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'MAINTENANCE', 'INACTIVE')),
    variants            JSONB NOT NULL DEFAULT '[]'::jsonb,
    sort_order          INT NOT NULL DEFAULT 0,
    supplier_product_id INT,
    source              TEXT NOT NULL DEFAULT 'supplier' CHECK (source IN ('supplier', 'manual')),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_montage_products_name_lower
    ON public.montage_products (LOWER(name));

CREATE UNIQUE INDEX IF NOT EXISTS idx_montage_products_supplier_id
    ON public.montage_products (supplier_product_id)
    WHERE supplier_product_id IS NOT NULL;

-- 4. License Keys
CREATE TABLE IF NOT EXISTS public.montage_licenses (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    license_key      TEXT UNIQUE NOT NULL,
    product_id       TEXT NOT NULL REFERENCES public.montage_products(id) ON DELETE RESTRICT,
    product_name     TEXT NOT NULL,
    plan_duration    TEXT NOT NULL,
    plan_days        NUMERIC(8, 2) NOT NULL DEFAULT 1,
    creator_username TEXT NOT NULL,
    devices_used     INT NOT NULL DEFAULT 0 CHECK (devices_used >= 0),
    devices_max      INT NOT NULL DEFAULT 1 CHECK (devices_max >= 1),
    device_hwid      TEXT NOT NULL DEFAULT '',
    status               TEXT NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'ACTIVE', 'PAUSED', 'EXPIRED', 'BANNED')),
    is_paused            BOOLEAN NOT NULL DEFAULT false,
    paused_at            TIMESTAMPTZ NULL,
    expires_at           TIMESTAMPTZ NULL,
    supplier_duration_id INT,
    supplier_cost_usd    NUMERIC(10, 2) NOT NULL DEFAULT 0,
    client_price_usd     NUMERIC(10, 2) NOT NULL DEFAULT 0,
    profit_usd           NUMERIC(10, 2) NOT NULL DEFAULT 0,
    upstream_ref         TEXT NOT NULL DEFAULT '',
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_montage_licenses_creator_lower
    ON public.montage_licenses (LOWER(creator_username), created_at DESC);

-- 5. Seller Balance Deposits
CREATE TABLE IF NOT EXISTS public.montage_deposits (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id  TEXT UNIQUE NOT NULL,
    username    TEXT NOT NULL,
    pay_usd     NUMERIC(10, 2) NOT NULL CHECK (pay_usd > 0),
    credit_usd  NUMERIC(10, 2) NOT NULL CHECK (credit_usd > 0),
    payable_inr NUMERIC(12, 2) NOT NULL CHECK (payable_inr > 0),
    method            TEXT NOT NULL DEFAULT 'UPI',
    utr               TEXT UNIQUE NOT NULL,
    status            TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'COMPLETED', 'REJECTED')),
    reviewed_by       TEXT NOT NULL DEFAULT '',
    youpi_payment_id  TEXT NOT NULL DEFAULT '',
    youpi_status      TEXT NOT NULL DEFAULT '',
    settlement_state  TEXT NOT NULL DEFAULT '',
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. Public Storefront Buyer Orders
CREATE TABLE IF NOT EXISTS public.montage_buyer_orders (
    id                TEXT PRIMARY KEY,
    buyer_username    TEXT NOT NULL DEFAULT '',
    buyer_email       TEXT NOT NULL,
    product_id        TEXT NOT NULL,
    product_name      TEXT NOT NULL,
    plan_slot         TEXT NOT NULL,
    plan_days         NUMERIC(8, 2) NOT NULL DEFAULT 1,
    amount_usd        NUMERIC(10, 2) NOT NULL CHECK (amount_usd >= 0),
    amount_inr        NUMERIC(12, 2) NOT NULL CHECK (amount_inr >= 0),
    method            TEXT NOT NULL,
    payment_ref       TEXT UNIQUE NOT NULL,
    status            TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'COMPLETED', 'REJECTED')),
    license_key       TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
    duration_id       INT NOT NULL DEFAULT 0,
    supplier_cost_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
    youpi_payment_id  TEXT NOT NULL DEFAULT '',
    youpi_status      TEXT NOT NULL DEFAULT '',
    settlement_state  TEXT NOT NULL DEFAULT '',
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_montage_buyer_orders_user_lower
    ON public.montage_buyer_orders (LOWER(buyer_username), created_at DESC);

-- 7. Audit Activities
CREATE TABLE IF NOT EXISTS public.montage_activities (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title          TEXT NOT NULL,
    event_type     TEXT NOT NULL,
    product_name   TEXT NOT NULL DEFAULT '',
    details        TEXT NOT NULL DEFAULT '',
    actor_username TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'SUCCESS',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. Shop Bot Configurations per Seller
CREATE TABLE IF NOT EXISTS public.montage_shop_bots (
    username                  TEXT PRIMARY KEY,
    bot_username              TEXT NOT NULL DEFAULT '@MontageShopBot',
    bot_token                 TEXT NOT NULL DEFAULT '',
    enabled                   BOOLEAN NOT NULL DEFAULT false,
    notify_on_key_mint        BOOLEAN NOT NULL DEFAULT true,
    notify_on_deposit         BOOLEAN NOT NULL DEFAULT true,
    notify_on_low_balance     BOOLEAN NOT NULL DEFAULT true,
    low_balance_threshold_usd NUMERIC(10, 2) NOT NULL DEFAULT 2,
    welcome_message           TEXT NOT NULL DEFAULT 'Welcome to Montage Corporation automated fulfillment.',
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 9. System Configuration Key-Value Store
CREATE TABLE IF NOT EXISTS public.montage_config (
    key        TEXT PRIMARY KEY,
    value      JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 10. API Idempotency Cache & HWID Self-Reset Log
CREATE TABLE IF NOT EXISTS public.montage_idempotency (
    idem_key       TEXT PRIMARY KEY,
    actor_username TEXT NOT NULL,
    response_json  JSONB NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.montage_hwid_resets (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    license_key TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_montage_hwid_resets_key_time
    ON public.montage_hwid_resets (license_key, created_at DESC);

-- Enable Row Level Security (strict service_role backend isolation)
ALTER TABLE public.montage_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.montage_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.montage_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.montage_licenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.montage_deposits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.montage_buyer_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.montage_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.montage_shop_bots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.montage_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.montage_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.montage_hwid_resets ENABLE ROW LEVEL SECURITY;

-- Seed default Montage configuration (catalog is synced cleanly from upstream supplier API)
INSERT INTO public.montage_config (key, value)
VALUES (
    'system_settings',
    jsonb_build_object(
        'brandName', 'MONTAGE CORPORATION',
        'apiBaseUrl', '',
        'upiId', '8170859653-2@ybl',
        'trc20Address', '',
        'usdtToInrRate', 90,
        'allowBuyerSelfHwidReset', true,
        'maintenanceMode', false
    )
)
ON CONFLICT (key) DO NOTHING;

-- RPC 1: Login with bcrypt verification + session token issuance
CREATE OR REPLACE FUNCTION public.rpc_montage_login(
    p_username TEXT,
    p_password TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_acc public.montage_accounts%ROWTYPE;
    v_token TEXT;
    v_exp TIMESTAMPTZ := now() + INTERVAL '14 days';
BEGIN
    SELECT * INTO v_acc
    FROM public.montage_accounts
    WHERE LOWER(username) = LOWER(TRIM(COALESCE(p_username, '')))
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid username or password.');
    END IF;

    IF v_acc.status = 'BANNED' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Account is suspended.');
    END IF;

    IF extensions.crypt(COALESCE(p_password, ''), v_acc.password_hash) != v_acc.password_hash THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid username or password.');
    END IF;

    v_token := 'mc_sess_' || encode(extensions.gen_random_bytes(24), 'hex');
    INSERT INTO public.montage_sessions (account_id, session_token, expires_at)
    VALUES (v_acc.id, v_token, v_exp);

    DELETE FROM public.montage_sessions WHERE expires_at < now();

    INSERT INTO public.montage_activities (title, event_type, details, actor_username, status)
    VALUES ('Portal Sign In', 'AUTH', 'Session started for @' || v_acc.username, v_acc.username, 'SUCCESS');

    RETURN jsonb_build_object(
        'success', true,
        'session_token', v_token,
        'user', jsonb_build_object(
            'id', v_acc.id,
            'username', v_acc.username,
            'email', v_acc.email,
            'role', v_acc.role,
            'balanceUsd', v_acc.balance_usd,
            'uplink', v_acc.uplink,
            'status', v_acc.status,
            'permissions', v_acc.permissions,
            'discountPercent', COALESCE(v_acc.discount_percent, 0),
            'allowedProducts', COALESCE(v_acc.allowed_products, '[]'::jsonb)
        )
    );
END;
$$;

-- RPC 2: Create account (with atomic parent balance transfer + discount clamping)
CREATE OR REPLACE FUNCTION public.rpc_montage_create_account(
    p_actor_username   TEXT,
    p_username         TEXT,
    p_password         TEXT,
    p_email            TEXT DEFAULT '',
    p_role             TEXT DEFAULT 'reseller',
    p_initial_balance  NUMERIC DEFAULT 0,
    p_permissions      JSONB DEFAULT '{}'::jsonb,
    p_discount_percent NUMERIC DEFAULT 0,
    p_allowed_products JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_actor public.montage_accounts%ROWTYPE;
    v_clean_user TEXT := LOWER(TRIM(COALESCE(p_username, '')));
    v_clean_pass TEXT := COALESCE(p_password, '');
    v_bal NUMERIC := GREATEST(0, ROUND(COALESCE(p_initial_balance, 0)::NUMERIC, 2));
    v_disc NUMERIC := LEAST(90, GREATEST(0, ROUND(COALESCE(p_discount_percent, 0)::NUMERIC, 2)));
    v_role TEXT := CASE WHEN LOWER(COALESCE(p_role, 'reseller')) = 'admin' THEN 'admin' ELSE 'reseller' END;
    v_new_id UUID;
BEGIN
    IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin')
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Forbidden: service_role required.');
    END IF;

    IF v_clean_user !~ '^[a-z0-9_.-]{3,32}$' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Username must be 3-32 alphanumeric characters (a-z, 0-9, _.-).');
    END IF;
    IF LENGTH(v_clean_pass) < 4 THEN
        RETURN jsonb_build_object('success', false, 'error', 'Password must be at least 4 characters.');
    END IF;

    IF p_actor_username IS NULL OR TRIM(p_actor_username) = '' THEN
        v_role := 'owner';
        v_disc := 0;
        IF EXISTS (SELECT 1 FROM public.montage_accounts WHERE role = 'owner') THEN
            RETURN jsonb_build_object('success', false, 'error', 'Root Owner already exists.');
        END IF;
    ELSE
        SELECT * INTO v_actor
        FROM public.montage_accounts
        WHERE LOWER(username) = LOWER(TRIM(p_actor_username))
        FOR UPDATE;

        IF NOT FOUND OR v_actor.status = 'BANNED' THEN
            RETURN jsonb_build_object('success', false, 'error', 'Unauthorized actor.');
        END IF;
        IF v_role = 'admin' AND v_actor.role != 'owner' THEN
            RETURN jsonb_build_object('success', false, 'error', 'Only Owners can create Admin accounts.');
        END IF;
        IF v_actor.role NOT IN ('owner', 'admin') THEN
            v_disc := LEAST(v_disc, COALESCE(v_actor.discount_percent, 0));
        END IF;
        IF v_actor.role != 'owner' AND v_bal > 0 THEN
            IF v_actor.balance_usd < v_bal THEN
                RETURN jsonb_build_object('success', false, 'error', 'Insufficient wallet balance to fund initial credit.');
            END IF;
            UPDATE public.montage_accounts
            SET balance_usd = ROUND((balance_usd - v_bal)::NUMERIC, 2), updated_at = now()
            WHERE id = v_actor.id;
        END IF;
    END IF;

    INSERT INTO public.montage_accounts (
        username, password_hash, email, role, balance_usd, uplink, status, permissions, discount_percent, allowed_products
    ) VALUES (
        v_clean_user,
        extensions.crypt(v_clean_pass, extensions.gen_salt('bf', 10)),
        TRIM(COALESCE(p_email, '')),
        v_role,
        v_bal,
        COALESCE(v_actor.username, 'system'),
        'ACTIVE',
        COALESCE(p_permissions, '{}'::jsonb),
        v_disc,
        COALESCE(p_allowed_products, '[]'::jsonb)
    )
    RETURNING id INTO v_new_id;

    INSERT INTO public.montage_activities (title, event_type, details, actor_username, status)
    VALUES (
        'Account Created',
        'ACCOUNT',
        'Created ' || v_role || ' @' || v_clean_user || ' ($' || v_bal || ', ' || v_disc || '% disc)',
        COALESCE(v_actor.username, v_clean_user),
        'SUCCESS'
    );

    RETURN jsonb_build_object('success', true, 'id', v_new_id, 'username', v_clean_user, 'role', v_role);
EXCEPTION WHEN unique_violation THEN
    IF SQLERRM ILIKE '%idx_montage_accounts_single_owner%' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Root Owner already exists.');
    END IF;
    RETURN jsonb_build_object('success', false, 'error', 'Username already exists.');
END;
$$;

-- RPC 3: Update password securely with bcrypt
CREATE OR REPLACE FUNCTION public.rpc_montage_update_password(
    p_username        TEXT,
    p_new_password    TEXT,
    p_keep_session    TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_acc public.montage_accounts%ROWTYPE;
BEGIN
    IF LENGTH(COALESCE(p_new_password, '')) < 4 THEN
        RETURN jsonb_build_object('success', false, 'error', 'Password must be at least 4 characters.');
    END IF;

    SELECT * INTO v_acc FROM public.montage_accounts WHERE LOWER(username) = LOWER(TRIM(COALESCE(p_username, ''))) LIMIT 1;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Account not found.');
    END IF;

    UPDATE public.montage_accounts
    SET password_hash = extensions.crypt(p_new_password, extensions.gen_salt('bf', 10)),
        updated_at = now()
    WHERE id = v_acc.id;

    DELETE FROM public.montage_sessions
    WHERE account_id = v_acc.id
      AND session_token != COALESCE(p_keep_session, '');

    INSERT INTO public.montage_activities (title, event_type, details, actor_username, status)
    VALUES ('Password Updated', 'SECURITY', 'Updated password for @' || v_acc.username, v_acc.username, 'SUCCESS');

    RETURN jsonb_build_object('success', true);
END;
$$;

-- RPC 4: Atomic key minting with FOR UPDATE lock + idempotency cache
CREATE OR REPLACE FUNCTION public.rpc_montage_mint_keys(
    p_actor_username TEXT,
    p_product_id     TEXT,
    p_product_name   TEXT,
    p_plan_duration  TEXT,
    p_plan_days      NUMERIC,
    p_unit_price_usd NUMERIC,
    p_quantity       INT,
    p_devices_max    INT,
    p_keys           TEXT[],
    p_idem_key       TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_actor public.montage_accounts%ROWTYPE;
    v_existing_idem RECORD;
    v_qty INT := GREATEST(1, COALESCE(p_quantity, 1));
    v_key_count INT := COALESCE(array_length(p_keys, 1), 0);
    v_total_cost NUMERIC;
    v_new_bal NUMERIC;
    v_clean_idem TEXT := TRIM(COALESCE(p_idem_key, ''));
    v_scoped_idem TEXT;
    v_k TEXT;
    v_payload JSONB;
BEGIN
    IF v_key_count < 1 OR v_key_count != v_qty THEN
        RETURN jsonb_build_object('success', false, 'error', 'Quantity mismatch with generated keys.');
    END IF;

    SELECT * INTO v_actor
    FROM public.montage_accounts
    WHERE LOWER(username) = LOWER(TRIM(COALESCE(p_actor_username, '')))
    FOR UPDATE;

    IF NOT FOUND OR v_actor.status = 'BANNED' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Account unavailable or banned.');
    END IF;

    IF v_clean_idem != '' THEN
        v_scoped_idem := LOWER(v_actor.username) || ':' || v_clean_idem;
        SELECT * INTO v_existing_idem
        FROM public.montage_idempotency
        WHERE idem_key = v_scoped_idem
          AND created_at > now() - INTERVAL '24 hours';
        IF FOUND THEN
            RETURN v_existing_idem.response_json || jsonb_build_object('idempotent', true);
        END IF;
    END IF;

    v_total_cost := CASE
        WHEN v_actor.role = 'owner' THEN 0
        ELSE ROUND((GREATEST(0, COALESCE(p_unit_price_usd, 0)) * GREATEST(1, p_devices_max) * v_key_count)::NUMERIC, 2)
    END;

    IF v_actor.role != 'owner' AND v_actor.balance_usd < v_total_cost THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Insufficient balance: need $' || v_total_cost || ', have $' || v_actor.balance_usd || '.'
        );
    END IF;

    IF v_actor.role != 'owner' AND v_total_cost > 0 THEN
        UPDATE public.montage_accounts
        SET balance_usd = ROUND((balance_usd - v_total_cost)::NUMERIC, 2), updated_at = now()
        WHERE id = v_actor.id
        RETURNING balance_usd INTO v_new_bal;
    ELSE
        v_new_bal := v_actor.balance_usd;
    END IF;

    FOREACH v_k IN ARRAY p_keys LOOP
        INSERT INTO public.montage_licenses (
            license_key, product_id, product_name, plan_duration, plan_days,
            creator_username, devices_used, devices_max, device_hwid, status, is_paused
        ) VALUES (
            v_k, p_product_id, p_product_name, p_plan_duration, GREATEST(0.01, COALESCE(p_plan_days, 1)),
            v_actor.username, 0, GREATEST(1, p_devices_max), '', 'WAITING', false
        );
    END LOOP;

    INSERT INTO public.montage_activities (title, event_type, product_name, details, actor_username, status)
    VALUES (
        'Keys Minted (' || COALESCE(array_length(p_keys, 1), 0) || 'x)',
        'KEY_GENERATION',
        p_product_name,
        p_product_name || ' · ' || p_plan_duration || ' · $' || v_total_cost,
        v_actor.username,
        'SUCCESS'
    );

    v_payload := jsonb_build_object(
        'success', true,
        'idempotent', false,
        'keys', to_jsonb(p_keys),
        'totalCostUsd', v_total_cost,
        'remainingBalanceUsd', v_new_bal,
        'product', p_product_name,
        'plan', p_plan_duration
    );

    IF v_clean_idem != '' THEN
        INSERT INTO public.montage_idempotency (idem_key, actor_username, response_json, created_at)
        VALUES (v_scoped_idem, v_actor.username, v_payload, now())
        ON CONFLICT (idem_key) DO UPDATE SET response_json = EXCLUDED.response_json, created_at = now();
    END IF;

    RETURN v_payload;
END;
$$;

-- RPC 4b: Two-Phase Saga RPCs (Reserve -> Upstream Purchase -> Finalize OR Auto-Refund)
CREATE OR REPLACE FUNCTION public.rpc_montage_reserve_mint(
    p_actor_username         TEXT,
    p_product_id             TEXT,
    p_unit_price_usd         NUMERIC,
    p_supplier_unit_cost_usd NUMERIC,
    p_quantity               INT,
    p_devices_max            INT DEFAULT 1,
    p_idem_key               TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_actor public.montage_accounts%ROWTYPE;
    v_existing_idem RECORD;
    v_qty INT := GREATEST(1, COALESCE(p_quantity, 1));
    v_dev INT := GREATEST(1, COALESCE(p_devices_max, 1));
    v_clean_idem TEXT := TRIM(COALESCE(p_idem_key, ''));
    v_scoped_idem TEXT;
    v_disc NUMERIC := 0;
    v_eff_unit_price NUMERIC;
    v_total_cost NUMERIC;
    v_supplier_total NUMERIC;
    v_new_bal NUMERIC;
    v_order_ref TEXT;
BEGIN
    IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin')
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Forbidden: service_role required.');
    END IF;

    SELECT * INTO v_actor
    FROM public.montage_accounts
    WHERE LOWER(username) = LOWER(TRIM(COALESCE(p_actor_username, '')))
    FOR UPDATE;

    IF NOT FOUND OR v_actor.status = 'BANNED' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Account unavailable or banned.');
    END IF;

    IF v_actor.role = 'reseller' AND COALESCE((v_actor.permissions->>'generateKeys')::boolean, true) = false THEN
        RETURN jsonb_build_object('success', false, 'error', 'Key generation permission is disabled on your account.');
    END IF;

    IF v_actor.role != 'owner' AND jsonb_array_length(COALESCE(v_actor.allowed_products, '[]'::jsonb)) > 0 THEN
        IF NOT (v_actor.allowed_products @> to_jsonb(p_product_id)) THEN
            RETURN jsonb_build_object('success', false, 'error', 'This product is not unlocked for your reseller account.');
        END IF;
    END IF;

    IF v_clean_idem != '' THEN
        v_scoped_idem := LOWER(v_actor.username) || ':' || v_clean_idem;
        SELECT * INTO v_existing_idem
        FROM public.montage_idempotency
        WHERE idem_key = v_scoped_idem
          AND created_at > now() - INTERVAL '24 hours';
        IF FOUND THEN
            IF COALESCE(v_existing_idem.response_json->>'status', '') = 'IN_PROGRESS' THEN
                IF v_existing_idem.created_at > now() - INTERVAL '2 minutes' THEN
                    RETURN jsonb_build_object('success', false, 'inProgress', true, 'error', 'Order with this idempotency key is already in progress.');
                END IF;
            ELSIF COALESCE((v_existing_idem.response_json->>'success')::boolean, false) = true THEN
                RETURN v_existing_idem.response_json || jsonb_build_object('idempotent', true);
            END IF;
        END IF;
    END IF;

    v_disc := LEAST(90, GREATEST(0, COALESCE(v_actor.discount_percent, 0)));
    v_eff_unit_price := ROUND((GREATEST(0, COALESCE(p_unit_price_usd, 0)) * (100 - v_disc) / 100.0)::NUMERIC, 2);
    v_total_cost := CASE
        WHEN v_actor.role = 'owner' THEN 0
        ELSE ROUND((v_eff_unit_price * v_dev * v_qty)::NUMERIC, 2)
    END;
    v_supplier_total := ROUND((GREATEST(0, COALESCE(p_supplier_unit_cost_usd, 0)) * v_qty)::NUMERIC, 2);

    IF v_actor.role != 'owner' AND v_actor.balance_usd < v_total_cost THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Insufficient balance: need $' || v_total_cost || ', have $' || v_actor.balance_usd || '.'
        );
    END IF;

    IF v_actor.role != 'owner' AND v_total_cost > 0 THEN
        UPDATE public.montage_accounts
        SET balance_usd = ROUND((balance_usd - v_total_cost)::NUMERIC, 2), updated_at = now()
        WHERE id = v_actor.id
        RETURNING balance_usd INTO v_new_bal;
    ELSE
        v_new_bal := v_actor.balance_usd;
    END IF;

    v_order_ref := 'ORD-' || UPPER(encode(extensions.gen_random_bytes(6), 'hex'));

    IF v_clean_idem != '' THEN
        INSERT INTO public.montage_idempotency (idem_key, actor_username, response_json, created_at)
        VALUES (
            v_scoped_idem,
            v_actor.username,
            jsonb_build_object('status', 'IN_PROGRESS', 'orderRef', v_order_ref),
            now()
        )
        ON CONFLICT (idem_key) DO UPDATE SET response_json = EXCLUDED.response_json, created_at = now();
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'idempotent', false,
        'reserved', true,
        'orderRef', v_order_ref,
        'totalCostUsd', v_total_cost,
        'supplierCostUsd', v_supplier_total,
        'effectiveUnitPriceUsd', v_eff_unit_price,
        'discountPercent', v_disc,
        'remainingBalanceUsd', v_new_bal
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_montage_finalize_mint(
    p_actor_username       TEXT,
    p_order_ref            TEXT,
    p_product_id           TEXT,
    p_product_name         TEXT,
    p_plan_duration        TEXT,
    p_plan_days            NUMERIC,
    p_devices_max          INT,
    p_keys                 TEXT[],
    p_supplier_duration_id INT,
    p_supplier_cost_usd    NUMERIC,
    p_client_price_usd     NUMERIC,
    p_idem_key             TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_actor public.montage_accounts%ROWTYPE;
    v_key_count INT := COALESCE(array_length(p_keys, 1), 0);
    v_per_client NUMERIC;
    v_per_sup NUMERIC;
    v_per_profit NUMERIC;
    v_total_profit NUMERIC;
    v_k TEXT;
    v_clean_idem TEXT := TRIM(COALESCE(p_idem_key, ''));
    v_payload JSONB;
BEGIN
    IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin')
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Forbidden: service_role required.');
    END IF;

    IF v_key_count < 1 THEN
        RETURN jsonb_build_object('success', false, 'error', 'No keys returned to finalize.');
    END IF;

    SELECT * INTO v_actor
    FROM public.montage_accounts
    WHERE LOWER(username) = LOWER(TRIM(COALESCE(p_actor_username, '')))
    LIMIT 1;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Actor account not found.');
    END IF;

    v_per_client := ROUND((GREATEST(0, COALESCE(p_client_price_usd, 0)) / v_key_count)::NUMERIC, 2);
    v_per_sup := ROUND((GREATEST(0, COALESCE(p_supplier_cost_usd, 0)) / v_key_count)::NUMERIC, 2);
    v_per_profit := ROUND((v_per_client - v_per_sup)::NUMERIC, 2);
    v_total_profit := ROUND((GREATEST(0, COALESCE(p_client_price_usd, 0)) - GREATEST(0, COALESCE(p_supplier_cost_usd, 0)))::NUMERIC, 2);

    FOREACH v_k IN ARRAY p_keys LOOP
        INSERT INTO public.montage_licenses (
            license_key, product_id, product_name, plan_duration, plan_days,
            creator_username, devices_used, devices_max, device_hwid, status, is_paused,
            supplier_duration_id, supplier_cost_usd, client_price_usd, profit_usd, upstream_ref
        ) VALUES (
            v_k, p_product_id, p_product_name, p_plan_duration, GREATEST(0.01, COALESCE(p_plan_days, 1)),
            v_actor.username, 0, GREATEST(1, COALESCE(p_devices_max, 1)), '', 'WAITING', false,
            p_supplier_duration_id, v_per_sup, v_per_client, v_per_profit, COALESCE(p_order_ref, '')
        )
        ON CONFLICT (license_key) DO NOTHING;
    END LOOP;

    INSERT INTO public.montage_activities (title, event_type, product_name, details, actor_username, status)
    VALUES (
        'Keys Minted (' || v_key_count || 'x)',
        'KEY_GENERATION',
        p_product_name,
        COALESCE(p_order_ref, '') || ' · ' || p_plan_duration || ' · $' || COALESCE(p_client_price_usd, 0),
        v_actor.username,
        'SUCCESS'
    );

    v_payload := jsonb_build_object(
        'success', true,
        'idempotent', false,
        'orderRef', COALESCE(p_order_ref, ''),
        'keys', to_jsonb(p_keys),
        'totalCostUsd', COALESCE(p_client_price_usd, 0),
        'supplierCostUsd', COALESCE(p_supplier_cost_usd, 0),
        'profitUsd', v_total_profit,
        'remainingBalanceUsd', v_actor.balance_usd,
        'product', p_product_name,
        'plan', p_plan_duration
    );

    IF v_clean_idem != '' THEN
        INSERT INTO public.montage_idempotency (idem_key, actor_username, response_json, created_at)
        VALUES (LOWER(v_actor.username) || ':' || v_clean_idem, v_actor.username, v_payload, now())
        ON CONFLICT (idem_key) DO UPDATE SET response_json = EXCLUDED.response_json, created_at = now();
    END IF;

    RETURN v_payload;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_montage_refund_mint(
    p_actor_username TEXT,
    p_refund_usd     NUMERIC,
    p_order_ref      TEXT,
    p_reason         TEXT,
    p_idem_key       TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_actor public.montage_accounts%ROWTYPE;
    v_refund NUMERIC := GREATEST(0, ROUND(COALESCE(p_refund_usd, 0)::NUMERIC, 2));
    v_new_bal NUMERIC;
    v_refund_key TEXT;
    v_clean_idem TEXT := TRIM(COALESCE(p_idem_key, ''));
BEGIN
    IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin')
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Forbidden: service_role required.');
    END IF;

    SELECT * INTO v_actor
    FROM public.montage_accounts
    WHERE LOWER(username) = LOWER(TRIM(COALESCE(p_actor_username, '')))
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Actor account not found.');
    END IF;

    v_refund_key := 'refund:' || LOWER(v_actor.username) || ':' || COALESCE(p_order_ref, '');
    IF EXISTS (SELECT 1 FROM public.montage_idempotency WHERE idem_key = v_refund_key) THEN
        RETURN jsonb_build_object('success', true, 'alreadyRefunded', true, 'balanceUsd', v_actor.balance_usd);
    END IF;

    IF v_refund > 0 THEN
        UPDATE public.montage_accounts
        SET balance_usd = ROUND((balance_usd + v_refund)::NUMERIC, 2), updated_at = now()
        WHERE id = v_actor.id
        RETURNING balance_usd INTO v_new_bal;
    ELSE
        v_new_bal := v_actor.balance_usd;
    END IF;

    INSERT INTO public.montage_idempotency (idem_key, actor_username, response_json, created_at)
    VALUES (
        v_refund_key,
        v_actor.username,
        jsonb_build_object('refunded', true, 'amountUsd', v_refund, 'orderRef', p_order_ref),
        now()
    );

    IF v_clean_idem != '' THEN
        DELETE FROM public.montage_idempotency
        WHERE idem_key = LOWER(v_actor.username) || ':' || v_clean_idem
          AND COALESCE(response_json->>'status', '') = 'IN_PROGRESS';
    END IF;

    INSERT INTO public.montage_activities (title, event_type, details, actor_username, status)
    VALUES (
        'Balance Refunded',
        'MINT_REFUND',
        COALESCE(p_order_ref, '') || ' · $' || v_refund || ' · ' || LEFT(COALESCE(p_reason, 'Upstream failure'), 160),
        v_actor.username,
        'REFUNDED'
    );

    RETURN jsonb_build_object('success', true, 'refundedUsd', v_refund, 'balanceUsd', v_new_bal);
END;
$$;

-- RPC 5: Atomic balance adjustment (add or set)
CREATE OR REPLACE FUNCTION public.rpc_montage_adjust_balance(
    p_actor_username  TEXT,
    p_target_username TEXT,
    p_amount_usd      NUMERIC,
    p_mode            TEXT DEFAULT 'add'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_actor public.montage_accounts%ROWTYPE;
    v_target public.montage_accounts%ROWTYPE;
    v_amt NUMERIC := ROUND(COALESCE(p_amount_usd, 0)::NUMERIC, 2);
    v_next_bal NUMERIC;
BEGIN
    SELECT * INTO v_actor FROM public.montage_accounts WHERE LOWER(username) = LOWER(TRIM(p_actor_username)) FOR UPDATE;
    IF NOT FOUND OR v_actor.role NOT IN ('owner', 'admin') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Owner or Admin role required.');
    END IF;

    SELECT * INTO v_target FROM public.montage_accounts WHERE LOWER(username) = LOWER(TRIM(p_target_username)) FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Target account not found.');
    END IF;

    IF v_actor.role = 'owner' AND LOWER(COALESCE(p_mode, 'add')) = 'set' THEN
        IF v_amt < 0 THEN
            RETURN jsonb_build_object('success', false, 'error', 'Balance cannot be negative.');
        END IF;
        UPDATE public.montage_accounts SET balance_usd = v_amt, updated_at = now()
        WHERE id = v_target.id RETURNING balance_usd INTO v_next_bal;
    ELSE
        IF v_amt <= 0 THEN
            RETURN jsonb_build_object('success', false, 'error', 'Transfer amount must be positive.');
        END IF;
        IF v_actor.role != 'owner' THEN
            IF v_actor.balance_usd < v_amt THEN
                RETURN jsonb_build_object('success', false, 'error', 'Insufficient balance for transfer.');
            END IF;
            UPDATE public.montage_accounts
            SET balance_usd = ROUND((balance_usd - v_amt)::NUMERIC, 2), updated_at = now()
            WHERE id = v_actor.id;
        END IF;
        UPDATE public.montage_accounts
        SET balance_usd = ROUND((balance_usd + v_amt)::NUMERIC, 2), updated_at = now()
        WHERE id = v_target.id RETURNING balance_usd INTO v_next_bal;
    END IF;

    INSERT INTO public.montage_activities (title, event_type, details, actor_username, status)
    VALUES (
        'Wallet Adjustment',
        'BALANCE',
        '@' || v_actor.username || ' ' || LOWER(COALESCE(p_mode, 'add')) || ' $' || v_amt || ' -> @' || v_target.username || ' (Bal: $' || v_next_bal || ')',
        v_actor.username,
        'SUCCESS'
    );

    RETURN jsonb_build_object('success', true, 'targetBalanceUsd', v_next_bal);
END;
$$;

-- RPC 6: Atomic deposit review & credit OR rejection (enforces downline check for admins)
CREATE OR REPLACE FUNCTION public.rpc_montage_review_deposit(
    p_actor_username TEXT,
    p_deposit_id     UUID,
    p_decision       TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_actor public.montage_accounts%ROWTYPE;
    v_dep public.montage_deposits%ROWTYPE;
    v_target public.montage_accounts%ROWTYPE;
    v_dec TEXT := UPPER(TRIM(COALESCE(p_decision, '')));
    v_allowed BOOLEAN := false;
BEGIN
    IF v_dec NOT IN ('COMPLETED', 'REJECTED') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid decision.');
    END IF;

    SELECT * INTO v_actor
    FROM public.montage_accounts
    WHERE LOWER(username) = LOWER(TRIM(COALESCE(p_actor_username, '')));
    IF NOT FOUND OR v_actor.role NOT IN ('owner', 'admin') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Admin or Owner required.');
    END IF;

    SELECT * INTO v_dep FROM public.montage_deposits WHERE id = p_deposit_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Deposit not found.');
    END IF;
    IF v_dep.status != 'PENDING' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Deposit already processed (' || v_dep.status || ').');
    END IF;

    IF v_actor.role = 'owner' THEN
        v_allowed := true;
    ELSE
        WITH RECURSIVE downline AS (
            SELECT LOWER(username) AS uname FROM public.montage_accounts WHERE LOWER(uplink) = LOWER(v_actor.username)
            UNION ALL
            SELECT LOWER(a.username) FROM public.montage_accounts a INNER JOIN downline d ON LOWER(a.uplink) = d.uname
        )
        SELECT EXISTS (SELECT 1 FROM downline WHERE uname = LOWER(v_dep.username)) INTO v_allowed;
    END IF;

    IF NOT v_allowed THEN
        RETURN jsonb_build_object('success', false, 'error', 'Forbidden: Depositor is outside your downline.');
    END IF;

    IF v_dec = 'COMPLETED' THEN
        SELECT * INTO v_target FROM public.montage_accounts WHERE LOWER(username) = LOWER(v_dep.username) FOR UPDATE;
        IF NOT FOUND THEN
            RETURN jsonb_build_object('success', false, 'error', 'Depositor account not found.');
        END IF;
        UPDATE public.montage_accounts
        SET balance_usd = ROUND((balance_usd + v_dep.credit_usd)::NUMERIC, 2), updated_at = now()
        WHERE id = v_target.id;
    END IF;

    UPDATE public.montage_deposits
    SET status = v_dec, reviewed_by = v_actor.username, updated_at = now()
    WHERE id = v_dep.id;

    INSERT INTO public.montage_activities (title, event_type, details, actor_username, status)
    VALUES (
        'Deposit ' || INITCAP(v_dec),
        'DEPOSIT',
        v_dep.payment_id || ' ($' || v_dep.credit_usd || ') -> @' || v_dep.username,
        v_actor.username,
        'SUCCESS'
    );

    RETURN jsonb_build_object('success', true, 'status', v_dec);
END;
$$;

-- RPC 7: Atomic buyer storefront order approval + key issuance using immutable plan_days
CREATE OR REPLACE FUNCTION public.rpc_montage_review_buyer_order(
    p_actor_username    TEXT,
    p_order_id          TEXT,
    p_decision          TEXT,
    p_license_key       TEXT DEFAULT '',
    p_supplier_cost_usd NUMERIC DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_ord public.montage_buyer_orders%ROWTYPE;
    v_dec TEXT := UPPER(TRIM(COALESCE(p_decision, '')));
    v_sup_cost NUMERIC := GREATEST(0, ROUND(COALESCE(p_supplier_cost_usd, 0)::NUMERIC, 2));
    v_profit NUMERIC;
BEGIN
    IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin')
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Forbidden: service_role required.');
    END IF;

    IF v_dec NOT IN ('COMPLETED', 'REJECTED') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid decision.');
    END IF;

    SELECT * INTO v_ord FROM public.montage_buyer_orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Buyer order not found.');
    END IF;
    IF v_ord.status != 'PENDING' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Order already processed (' || v_ord.status || ').');
    END IF;

    IF v_dec = 'COMPLETED' THEN
        v_profit := ROUND((GREATEST(0, v_ord.amount_usd) - v_sup_cost)::NUMERIC, 2);
        INSERT INTO public.montage_licenses (
            license_key, product_id, product_name, plan_duration, plan_days,
            creator_username, devices_used, devices_max, device_hwid, status, is_paused,
            supplier_duration_id, supplier_cost_usd, client_price_usd, profit_usd, upstream_ref
        ) VALUES (
            p_license_key, v_ord.product_id, v_ord.product_name, v_ord.plan_slot, GREATEST(0.01, COALESCE(v_ord.plan_days, 1)),
            p_actor_username, 0, 1, '', 'WAITING', false,
            NULLIF(v_ord.duration_id, 0), v_sup_cost, v_ord.amount_usd, v_profit, v_ord.id
        )
        ON CONFLICT (license_key) DO NOTHING;
    END IF;

    UPDATE public.montage_buyer_orders
    SET status = v_dec,
        license_key = CASE WHEN v_dec = 'COMPLETED' THEN p_license_key ELSE 'REJECTED' END,
        supplier_cost_usd = CASE WHEN v_dec = 'COMPLETED' THEN v_sup_cost ELSE 0 END,
        updated_at = now()
    WHERE id = v_ord.id;

    INSERT INTO public.montage_activities (title, event_type, product_name, details, actor_username, status)
    VALUES (
        'Buyer Order ' || INITCAP(v_dec),
        'BUYER_ORDER',
        v_ord.product_name,
        v_ord.id || ' -> ' || CASE WHEN v_dec = 'COMPLETED' THEN p_license_key ELSE 'REJECTED' END,
        p_actor_username,
        'SUCCESS'
    );

    RETURN jsonb_build_object('success', true, 'status', v_dec);
END;
$$;

-- RPC 8: Atomic HWID verify/bind, buyer self-reset, and staff key action
CREATE OR REPLACE FUNCTION public.rpc_montage_verify_license(
    p_license_key TEXT,
    p_hwid        TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_lic public.montage_licenses%ROWTYPE;
    v_key TEXT := UPPER(TRIM(COALESCE(p_license_key, '')));
    v_hwid TEXT := TRIM(COALESCE(p_hwid, ''));
    v_now TIMESTAMPTZ := clock_timestamp();
    v_next_exp TIMESTAMPTZ;
    v_next_status TEXT;
    v_bound TEXT[];
BEGIN
    IF v_key = '' THEN
        RETURN jsonb_build_object('success', false, 'code', 400, 'error', 'License key is required.');
    END IF;
    IF v_hwid = '' OR LENGTH(v_hwid) > 128 OR POSITION(',' IN v_hwid) > 0 OR v_hwid !~ '^[A-Za-z0-9_.:-]+$' THEN
        RETURN jsonb_build_object('success', false, 'code', 400, 'error', 'Valid comma-free HWID is required.');
    END IF;

    SELECT * INTO v_lic FROM public.montage_licenses WHERE license_key = v_key FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 404, 'error', 'Invalid license key.');
    END IF;
    IF v_lic.status = 'BANNED' THEN
        RETURN jsonb_build_object('success', false, 'code', 403, 'error', 'License key is banned.');
    END IF;
    IF v_lic.is_paused OR v_lic.status = 'PAUSED' THEN
        RETURN jsonb_build_object('success', false, 'code', 403, 'error', 'License key is currently paused.');
    END IF;
    IF v_lic.expires_at IS NOT NULL AND v_lic.expires_at <= v_now THEN
        UPDATE public.montage_licenses SET status = 'EXPIRED', updated_at = v_now WHERE id = v_lic.id;
        RETURN jsonb_build_object('success', false, 'code', 403, 'error', 'License key has expired.');
    END IF;

    v_bound := CASE
        WHEN COALESCE(TRIM(v_lic.device_hwid), '') = '' THEN ARRAY[]::TEXT[]
        ELSE string_to_array(v_lic.device_hwid, ',')
    END;

    IF NOT (v_hwid = ANY(v_bound)) THEN
        IF COALESCE(array_length(v_bound, 1), 0) >= v_lic.devices_max THEN
            RETURN jsonb_build_object(
                'success', false, 'code', 403,
                'error', 'Device limit reached (' || v_lic.devices_max || '/' || v_lic.devices_max || '). Reset HWID from portal.'
            );
        END IF;
        v_bound := array_append(v_bound, v_hwid);
    END IF;

    v_next_exp := COALESCE(v_lic.expires_at, v_now + (GREATEST(0.01, COALESCE(v_lic.plan_days, 1)) || ' days')::INTERVAL);
    v_next_status := 'ACTIVE';

    UPDATE public.montage_licenses
    SET expires_at = v_next_exp,
        device_hwid = array_to_string(v_bound, ','),
        devices_used = COALESCE(array_length(v_bound, 1), 0),
        status = v_next_status,
        updated_at = v_now
    WHERE id = v_lic.id;

    RETURN jsonb_build_object(
        'success', true,
        'valid', true,
        'key', v_lic.license_key,
        'product', v_lic.product_name,
        'plan', v_lic.plan_duration,
        'status', v_next_status,
        'expires_at', v_next_exp,
        'devices_used', COALESCE(array_length(v_bound, 1), 0),
        'devices_max', v_lic.devices_max
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_montage_buyer_self_reset(
    p_license_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_lic public.montage_licenses%ROWTYPE;
    v_key TEXT := UPPER(TRIM(COALESCE(p_license_key, '')));
    v_recent INT;
    v_now TIMESTAMPTZ := clock_timestamp();
    v_next_status TEXT;
BEGIN
    IF v_key = '' THEN
        RETURN jsonb_build_object('success', false, 'code', 400, 'error', 'License key is required.');
    END IF;

    SELECT * INTO v_lic FROM public.montage_licenses WHERE license_key = v_key FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 404, 'error', 'License key not found.');
    END IF;
    IF v_lic.status = 'BANNED' THEN
        RETURN jsonb_build_object('success', false, 'code', 403, 'error', 'Cannot reset HWID on a BANNED key.');
    END IF;
    IF v_lic.expires_at IS NOT NULL AND v_lic.expires_at <= v_now THEN
        RETURN jsonb_build_object('success', false, 'code', 400, 'error', 'Cannot reset HWID on an EXPIRED key.');
    END IF;

    SELECT COUNT(*) INTO v_recent
    FROM public.montage_hwid_resets
    WHERE license_key = v_key
      AND created_at >= v_now - INTERVAL '24 hours';

    IF v_recent >= 2 THEN
        RETURN jsonb_build_object('success', false, 'code', 429, 'error', 'Daily self-reset limit reached (2/2 today). Contact your seller.');
    END IF;

    INSERT INTO public.montage_hwid_resets (license_key, created_at) VALUES (v_key, v_now);

    v_next_status := CASE
        WHEN v_lic.is_paused THEN 'PAUSED'
        WHEN v_lic.expires_at IS NOT NULL THEN 'ACTIVE'
        ELSE 'WAITING'
    END;

    UPDATE public.montage_licenses
    SET device_hwid = '', devices_used = 0, status = v_next_status, updated_at = v_now
    WHERE id = v_lic.id;

    INSERT INTO public.montage_activities (title, event_type, details, actor_username, status)
    VALUES ('Buyer Self HWID Reset', 'HWID_RESET', 'Device binding cleared by buyer for ' || v_key, 'buyer_portal', 'SUCCESS');

    RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_montage_key_action(
    p_actor_username TEXT,
    p_license_key    TEXT,
    p_action         TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_lic public.montage_licenses%ROWTYPE;
    v_key TEXT := UPPER(TRIM(COALESCE(p_license_key, '')));
    v_act TEXT := LOWER(TRIM(COALESCE(p_action, '')));
    v_now TIMESTAMPTZ := clock_timestamp();
    v_next_paused BOOLEAN;
    v_next_exp TIMESTAMPTZ;
    v_next_status TEXT;
BEGIN
    SELECT * INTO v_lic FROM public.montage_licenses WHERE license_key = v_key FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 404, 'error', 'License key not found.');
    END IF;

    IF v_act = 'pause' THEN
        IF v_lic.status = 'BANNED' THEN
            RETURN jsonb_build_object('success', false, 'code', 400, 'error', 'Cannot pause or resume a BANNED key.');
        END IF;
        v_next_paused := NOT COALESCE(v_lic.is_paused, false);
        v_next_exp := v_lic.expires_at;
        IF NOT v_next_paused AND v_lic.paused_at IS NOT NULL AND v_lic.expires_at IS NOT NULL THEN
            v_next_exp := v_lic.expires_at + GREATEST(INTERVAL '0', v_now - v_lic.paused_at);
        END IF;
        v_next_status := CASE
            WHEN v_next_paused THEN 'PAUSED'
            WHEN v_next_exp IS NOT NULL AND v_next_exp <= v_now THEN 'EXPIRED'
            WHEN v_next_exp IS NOT NULL THEN 'ACTIVE'
            ELSE 'WAITING'
        END;
        UPDATE public.montage_licenses
        SET is_paused = v_next_paused,
            paused_at = CASE WHEN v_next_paused THEN v_now ELSE NULL END,
            expires_at = v_next_exp,
            status = v_next_status,
            updated_at = v_now
        WHERE id = v_lic.id;
    ELSIF v_act = 'reset_hwid' THEN
        v_next_status := CASE
            WHEN v_lic.status = 'BANNED' THEN 'BANNED'
            WHEN v_lic.is_paused THEN 'PAUSED'
            WHEN v_lic.expires_at IS NOT NULL AND v_lic.expires_at <= v_now THEN 'EXPIRED'
            WHEN v_lic.expires_at IS NOT NULL THEN 'ACTIVE'
            ELSE 'WAITING'
        END;
        UPDATE public.montage_licenses
        SET device_hwid = '', devices_used = 0, status = v_next_status, updated_at = v_now
        WHERE id = v_lic.id;
    ELSIF v_act IN ('ban', 'unban') THEN
        v_next_status := CASE
            WHEN v_act = 'ban' THEN 'BANNED'
            WHEN v_lic.is_paused THEN 'PAUSED'
            WHEN v_lic.expires_at IS NOT NULL AND v_lic.expires_at <= v_now THEN 'EXPIRED'
            WHEN v_lic.expires_at IS NOT NULL THEN 'ACTIVE'
            ELSE 'WAITING'
        END;
        UPDATE public.montage_licenses SET status = v_next_status, updated_at = v_now WHERE id = v_lic.id;
    ELSIF v_act = 'delete' THEN
        DELETE FROM public.montage_licenses WHERE id = v_lic.id;
    ELSE
        RETURN jsonb_build_object('success', false, 'code', 400, 'error', 'Unsupported key action.');
    END IF;

    INSERT INTO public.montage_activities (title, event_type, details, actor_username, status)
    VALUES ('Key ' || INITCAP(REPLACE(v_act, '_', ' ')), 'MODERATION', v_key || ' (' || v_act || ')', p_actor_username, 'SUCCESS');

    RETURN jsonb_build_object('success', true);
END;
$$;

-- Restrict RPC execution strictly to backend service_role
REVOKE ALL ON FUNCTION public.rpc_montage_login(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_montage_login(TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_montage_create_account(TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, JSONB, NUMERIC, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_montage_create_account(TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, JSONB, NUMERIC, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_montage_reserve_mint(TEXT, TEXT, NUMERIC, NUMERIC, INT, INT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_montage_reserve_mint(TEXT, TEXT, NUMERIC, NUMERIC, INT, INT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_montage_finalize_mint(TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, INT, TEXT[], INT, NUMERIC, NUMERIC, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_montage_finalize_mint(TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, INT, TEXT[], INT, NUMERIC, NUMERIC, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_montage_refund_mint(TEXT, NUMERIC, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_montage_refund_mint(TEXT, NUMERIC, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_montage_update_password(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_montage_update_password(TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_montage_mint_keys(TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, INT, INT, TEXT[], TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_montage_mint_keys(TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, INT, INT, TEXT[], TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_montage_adjust_balance(TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_montage_adjust_balance(TEXT, TEXT, NUMERIC, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_montage_review_deposit(TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_montage_review_deposit(TEXT, UUID, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_montage_review_buyer_order(TEXT, TEXT, TEXT, TEXT, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_montage_review_buyer_order(TEXT, TEXT, TEXT, TEXT, NUMERIC) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_montage_verify_license(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_montage_verify_license(TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_montage_buyer_self_reset(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_montage_buyer_self_reset(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_montage_key_action(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_montage_key_action(TEXT, TEXT, TEXT) TO service_role;

-- RPC 11: Buyer self-registration with strict least-privilege defaults
CREATE OR REPLACE FUNCTION public.rpc_montage_register_buyer(
    p_username TEXT,
    p_email    TEXT,
    p_password TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_clean_user TEXT := LOWER(TRIM(COALESCE(p_username, '')));
    v_clean_email TEXT := LOWER(TRIM(COALESCE(p_email, '')));
    v_clean_pass TEXT := COALESCE(p_password, '');
    v_new_id UUID;
    v_token TEXT;
    v_exp TIMESTAMPTZ := now() + INTERVAL '14 days';
    v_perms JSONB := jsonb_build_object(
        'generateKeys', true,
        'keyHistory', true,
        'transactions', false,
        'telegramBot', false,
        'addBalance', true,
        'deposits', true,
        'subResellers', false,
        'deviceReset', true,
        'resetKeys', false,
        'apiAccess', false,
        '_configured', true
    );
BEGIN
    IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin')
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') != 'service_role' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Forbidden: service_role required.');
    END IF;

    IF v_clean_user !~ '^[a-z0-9_.-]{3,32}$' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Username must be 3-32 characters (a-z, 0-9, _.-).');
    END IF;
    IF v_clean_email = '' OR v_clean_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Valid email address is required.');
    END IF;
    IF LENGTH(v_clean_pass) < 6 THEN
        RETURN jsonb_build_object('success', false, 'error', 'Password must be at least 6 characters.');
    END IF;

    IF EXISTS (SELECT 1 FROM public.montage_accounts WHERE LOWER(email) = v_clean_email) THEN
        RETURN jsonb_build_object('success', false, 'error', 'An account with this email already exists.');
    END IF;

    INSERT INTO public.montage_accounts (
        username, password_hash, email, role, balance_usd, uplink, status, permissions, discount_percent, allowed_products
    ) VALUES (
        v_clean_user,
        extensions.crypt(v_clean_pass, extensions.gen_salt('bf', 10)),
        v_clean_email,
        'buyer',
        0,
        'self_signup',
        'ACTIVE',
        v_perms,
        0,
        '[]'::jsonb
    )
    RETURNING id INTO v_new_id;

    v_token := 'mc_sess_' || encode(extensions.gen_random_bytes(24), 'hex');
    INSERT INTO public.montage_sessions (account_id, session_token, expires_at)
    VALUES (v_new_id, v_token, v_exp);

    INSERT INTO public.montage_activities (title, event_type, details, actor_username, status)
    VALUES ('Buyer Registered', 'AUTH', 'Registered buyer @' || v_clean_user, v_clean_user, 'SUCCESS');

    RETURN jsonb_build_object(
        'success', true,
        'session_token', v_token,
        'user', jsonb_build_object(
            'id', v_new_id,
            'username', v_clean_user,
            'email', v_clean_email,
            'role', 'buyer',
            'balanceUsd', 0,
            'uplink', 'self_signup',
            'status', 'ACTIVE',
            'permissions', v_perms,
            'discountPercent', 0,
            'allowedProducts', '[]'::jsonb
        )
    );
EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success', false, 'error', 'Username already exists.');
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_montage_register_buyer(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_montage_register_buyer(TEXT, TEXT, TEXT) TO service_role;
