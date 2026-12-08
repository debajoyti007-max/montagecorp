import { DEFAULT_SHOP_BOT, type ShopBotConfig } from '../_lib/portalConfig.ts';
import {
  errorResponse,
  getSysConfig,
  isRootOwner,
  jsonResponse,
  readJsonBody,
  resolveSessionAccount,
  rotateApiKeyForUser,
  sbRpc,
  setSysConfig
} from '../_lib/supabase.ts';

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

    const privileged = isRootOwner(actor) || actor.role === 'owner' || actor.role === 'admin';

    if (body.type === 'shop_bot') {
      if (!privileged && !actor.permissions.telegramBot) {
        return errorResponse('Permission denied: Shop Bot access is disabled.', 403);
      }
      const incoming = body.shopBot ?? {};
      const map = await getSysConfig<Record<string, ShopBotConfig>>('montage_shop_bots', {});
      const prev = map?.[actor.username.toLowerCase()] ?? { ...DEFAULT_SHOP_BOT };
      const rawToken = typeof incoming.botToken === 'string' ? incoming.botToken.trim() : '';
      const resolvedToken = rawToken && !rawToken.startsWith('••••') ? rawToken : prev.botToken;

      const updated: ShopBotConfig = {
        botUsername: typeof incoming.botUsername === 'string' ? incoming.botUsername.trim() : prev.botUsername,
        botToken: resolvedToken,
        enabled: typeof incoming.enabled === 'boolean' ? incoming.enabled : prev.enabled,
        notifyOnKeyMint:
          typeof incoming.notifyOnKeyMint === 'boolean' ? incoming.notifyOnKeyMint : prev.notifyOnKeyMint,
        notifyOnDeposit:
          typeof incoming.notifyOnDeposit === 'boolean' ? incoming.notifyOnDeposit : prev.notifyOnDeposit,
        notifyOnLowBalance:
          typeof incoming.notifyOnLowBalance === 'boolean' ? incoming.notifyOnLowBalance : prev.notifyOnLowBalance,
        lowBalanceThresholdInr:
          typeof incoming.lowBalanceThresholdInr === 'number' && incoming.lowBalanceThresholdInr >= 0
            ? Math.round(incoming.lowBalanceThresholdInr)
            : prev.lowBalanceThresholdInr,
        welcomeMessage:
          typeof incoming.welcomeMessage === 'string' ? incoming.welcomeMessage : prev.welcomeMessage
      };

      await setSysConfig('montage_shop_bots', {
        ...(map && typeof map === 'object' ? map : {}),
        [actor.username.toLowerCase()]: updated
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
      const nextPass = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';
      if (nextPass.length < 4) {
        return errorResponse('Password must be at least 4 characters.', 400);
      }
      const rpcRes = await sbRpc<{ success?: boolean; message?: string; error?: string }>(
        'rpc_rymon_update_password',
        {
          p_username: actor.username,
          p_new_password: nextPass,
          p_actor_username: actor.username,
          p_session_token: actor.sessionToken
        }
      );
      if (!rpcRes?.success) {
        return errorResponse(rpcRes?.message || rpcRes?.error || 'Password update failed.', 400);
      }
      return jsonResponse({ success: true });
    }

    return errorResponse('Unsupported settings update type.', 400);
  } catch (err) {
    console.error('POST /api/portal/settings error:', err);
    return errorResponse(err instanceof Error ? err.message : 'Settings update failed.', 500);
  }
}
