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

function resolveRouteKey(request: Request): string {
  const url = new URL(request.url, 'https://localhost');
  const queryRoute = (url.searchParams.get('route') || '').replace(/^\/+|\/+$/g, '').toLowerCase();
  if (queryRoute) return queryRoute;
  return url.pathname.replace(/^\/api\//, '').replace(/\/+$/g, '').toLowerCase();
}

export async function GET(request: Request): Promise<Response> {
  const route = resolveRouteKey(request);
  const handler = GET_ROUTES.get(route);
  if (!handler) {
    return errorResponse(`Route not found: /api/${route}`, 404);
  }
  return handler(request);
}

export async function POST(request: Request): Promise<Response> {
  const route = resolveRouteKey(request);
  const handler = POST_ROUTES.get(route);
  if (!handler) {
    return errorResponse(`Route not found: /api/${route}`, 404);
  }
  return handler(request);
}
