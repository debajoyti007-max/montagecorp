import {
  applyRateLimitHeaders,
  enforceRateLimit,
  type RateLimitRule
} from './_lib/rateLimit.js';
import { errorResponse } from './_lib/supabase.js';
import { POST as accountsManagePost } from './_routes/accounts/manage.js';
import { POST as adminActionPost } from './_routes/admin/action.js';
import { POST as authLoginPost } from './_routes/auth/login.js';
import { POST as authLogoutPost } from './_routes/auth/logout.js';
import { POST as authRegisterPost } from './_routes/auth/register.js';
import { POST as authSetupOwnerPost } from './_routes/auth/setup-owner.js';
import { POST as buyerPublicPost } from './_routes/buyer/public.js';
import { POST as depositsPost } from './_routes/deposits.js';
import { POST as keysActionPost } from './_routes/keys/action.js';
import { POST as keysGeneratePost } from './_routes/keys/generate.js';
import { POST as razorpayWebhookPost } from './_routes/payments/razorpay-webhook.js';
import { POST as portalSettingsPost } from './_routes/portal/settings.js';
import { GET as portalPublicGet } from './_routes/portal/public.js';
import { GET as portalStateGet } from './_routes/portal/state.js';
import { GET as v1CatalogGet } from './_routes/v1/catalog.js';

type RouteHandler = (request: Request) => Promise<Response>;

const GET_ROUTES = new Map<string, RouteHandler>([
  ['portal/public', portalPublicGet],
  ['portal/state', portalStateGet],
  ['v1/catalog', v1CatalogGet]
]);

const POST_ROUTES = new Map<string, RouteHandler>([
  ['auth/login', authLoginPost],
  ['auth/logout', authLogoutPost],
  ['auth/register', authRegisterPost],
  ['auth/setup-owner', authSetupOwnerPost],
  ['portal/settings', portalSettingsPost],
  ['keys/generate', keysGeneratePost],
  ['keys/action', keysActionPost],
  ['deposits', depositsPost],
  ['accounts/manage', accountsManagePost],
  ['admin/action', adminActionPost],
  ['buyer/public', buyerPublicPost],
  ['payments/razorpay-webhook', razorpayWebhookPost]
]);

const ROUTE_RATE_LIMITS: Record<string, RateLimitRule> = {
  'auth/login': {
    bucket: 'route_auth_login',
    limit: 60,
    windowMs: 10 * 60_000,
    message: 'Too many sign-in attempts from this network. Please wait a few minutes and try again.'
  },
  'auth/register': {
    bucket: 'route_auth_register',
    limit: 10,
    windowMs: 15 * 60_000,
    message: 'Too many registration attempts. Please wait 15 minutes before creating another account.'
  },
  'auth/setup-owner': {
    bucket: 'route_auth_setup_owner',
    limit: 5,
    windowMs: 15 * 60_000,
    message: 'Owner setup attempts temporarily locked. Please wait before trying again.'
  },
  'auth/logout': { bucket: 'route_auth_logout', limit: 30, windowMs: 60_000 },
  'portal/public': { bucket: 'route_portal_public', limit: 90, windowMs: 60_000 },
  'portal/state': { bucket: 'route_portal_state', limit: 90, windowMs: 60_000 },
  'portal/settings': { bucket: 'route_portal_settings', limit: 20, windowMs: 5 * 60_000 },
  'keys/generate': { bucket: 'route_keys_generate', limit: 30, windowMs: 60_000 },
  'keys/action': { bucket: 'route_keys_action', limit: 35, windowMs: 60_000 },
  deposits: { bucket: 'route_deposits', limit: 25, windowMs: 60_000 },
  'accounts/manage': { bucket: 'route_accounts_manage', limit: 30, windowMs: 60_000 },
  'admin/action': { bucket: 'route_admin_action', limit: 40, windowMs: 60_000 },
  'buyer/public': { bucket: 'route_buyer_public', limit: 60, windowMs: 60_000 },
  'v1/catalog': { bucket: 'route_v1_catalog', limit: 90, windowMs: 60_000 },
  'payments/razorpay-webhook': { bucket: 'route_rzp_webhook', limit: 300, windowMs: 60_000 }
};

function resolveRouteKey(request: Request): string {
  const url = new URL(request.url, 'https://localhost');
  const queryRoute = (url.searchParams.get('route') || '').replace(/^\/+|\/+$/g, '').toLowerCase();
  if (queryRoute) return queryRoute;
  return url.pathname.replace(/^\/api\//, '').replace(/\/+$/g, '').toLowerCase();
}

async function dispatchWithRateLimit(
  request: Request,
  route: string,
  handler: RouteHandler | undefined
): Promise<Response> {
  if (!handler) {
    return errorResponse(`Route not found: /api/${route}`, 404);
  }
  const rule = ROUTE_RATE_LIMITS[route];
  if (!rule) {
    return handler(request);
  }
  const gate = enforceRateLimit(request, rule);
  if (gate.blockedResponse) {
    return gate.blockedResponse;
  }
  const res = await handler(request);
  return applyRateLimitHeaders(res, gate.result);
}

export async function GET(request: Request): Promise<Response> {
  const route = resolveRouteKey(request);
  return dispatchWithRateLimit(request, route, GET_ROUTES.get(route));
}

export async function POST(request: Request): Promise<Response> {
  const route = resolveRouteKey(request);
  return dispatchWithRateLimit(request, route, POST_ROUTES.get(route));
}
