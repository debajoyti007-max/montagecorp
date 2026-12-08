import { DEFAULT_SHOP_BOT, roundMoney, type ShopBotConfig } from '../../_lib/portalConfig.js';
import {
  errorResponse,
  jsonResponse,
  readJsonBody,
  resolveSessionAccount,
  rotateApiKeyForUser,
  sbFetch,
  sbRpc
} from '../../_lib/supabase.js';

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await resolveSessionAccount(request);
    if (!actor) {
      return errorResponse('Unauthorized: Please sign in again.', 401);
    }

    const body = await readJsonBody<{
      type?: 'shop_bot' | 'rotate_api_key' | 'password';
      shopBot?: Partial<ShopBotConfig>;
      newPassword?: string;
    }>(request);

    const privileged = actor.role === 'owner' || actor.role === 'admin';

    if (body.type === 'shop_bot') {
      if (!privileged && !actor.permissions.telegramBot) {
        return errorResponse('Permission denied: Shop Bot access is disabled.', 403);
      }
      const incoming = body.shopBot ?? {};
      const rows = await sbFetch<{ bot_token?: string }[]>(
        `/rest/v1/montage_shop_bots?username=eq.${encodeURIComponent(actor.username.toLowerCase())}&select=bot_token&limit=1`
      );
      const prevToken = Array.isArray(rows) ? rows[0]?.bot_token || '' : '';
      const rawToken = typeof incoming.botToken === 'string' ? incoming.botToken.trim() : '';
      const resolvedToken = rawToken && !rawToken.startsWith('••••') ? rawToken : prevToken;

      await sbFetch('/rest/v1/montage_shop_bots?on_conflict=username', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          username: actor.username.toLowerCase(),
          bot_username:
            typeof incoming.botUsername === 'string' ? incoming.botUsername.trim() : DEFAULT_SHOP_BOT.botUsername,
          bot_token: resolvedToken,
          enabled: typeof incoming.enabled === 'boolean' ? incoming.enabled : DEFAULT_SHOP_BOT.enabled,
          notify_on_key_mint:
            typeof incoming.notifyOnKeyMint === 'boolean'
              ? incoming.notifyOnKeyMint
              : DEFAULT_SHOP_BOT.notifyOnKeyMint,
          notify_on_deposit:
            typeof incoming.notifyOnDeposit === 'boolean'
              ? incoming.notifyOnDeposit
              : DEFAULT_SHOP_BOT.notifyOnDeposit,
          notify_on_low_balance:
            typeof incoming.notifyOnLowBalance === 'boolean'
              ? incoming.notifyOnLowBalance
              : DEFAULT_SHOP_BOT.notifyOnLowBalance,
          low_balance_threshold_usd:
            typeof incoming.lowBalanceThresholdUsd === 'number' && incoming.lowBalanceThresholdUsd >= 0
              ? roundMoney(incoming.lowBalanceThresholdUsd)
              : DEFAULT_SHOP_BOT.lowBalanceThresholdUsd,
          welcome_message:
            typeof incoming.welcomeMessage === 'string' ? incoming.welcomeMessage : DEFAULT_SHOP_BOT.welcomeMessage,
          updated_at: new Date().toISOString()
        })
      });

      return jsonResponse({ success: true });
    }

    if (body.type === 'rotate_api_key') {
      if (!privileged && !actor.permissions.apiAccess) {
        return errorResponse('Permission denied: API Access is disabled on this account.', 403);
      }
      const apiKey = await rotateApiKeyForUser(actor.username);
      return jsonResponse({ success: true, apiKey });
    }

    if (body.type === 'password') {
      const nextPass = typeof body.newPassword === 'string' ? body.newPassword : '';
      if (nextPass.length < 4) {
        return errorResponse('Password must be at least 4 characters.', 400);
      }
      const rpcRes = await sbRpc<{ success?: boolean; error?: string }>('rpc_montage_update_password', {
        p_username: actor.username,
        p_new_password: nextPass,
        p_keep_session: actor.sessionToken
      });
      if (!rpcRes?.success) {
        return errorResponse(rpcRes?.error || 'Password update failed.', 400);
      }
      return jsonResponse({ success: true });
    }

    return errorResponse('Unsupported settings update type.', 400);
  } catch (err) {
    console.error('POST /api/portal/settings error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Settings update failed.', 500);
  }
}
