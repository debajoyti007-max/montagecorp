-- Forward migration for Buyer Portal accounts, YouPI-PG checkout metadata, and order fulfillment hardening
ALTER TABLE public.montage_accounts
  DROP CONSTRAINT IF EXISTS montage_accounts_role_check;

ALTER TABLE public.montage_accounts
  ADD CONSTRAINT montage_accounts_role_check CHECK (role IN ('owner', 'admin', 'reseller', 'buyer'));

ALTER TABLE public.montage_buyer_orders
  ADD COLUMN IF NOT EXISTS buyer_username TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS youpi_payment_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS youpi_status TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS settlement_state TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_montage_buyer_orders_user_lower
  ON public.montage_buyer_orders (LOWER(buyer_username), created_at DESC);

ALTER TABLE public.montage_deposits
  ADD COLUMN IF NOT EXISTS youpi_payment_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS youpi_status TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS settlement_state TEXT NOT NULL DEFAULT '';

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
        'generateKeys', false,
        'keyHistory', false,
        'transactions', false,
        'telegramBot', false,
        'addBalance', false,
        'deposits', false,
        'subResellers', false,
        'deviceReset', false,
        'resetKeys', false,
        'apiAccess', false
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
