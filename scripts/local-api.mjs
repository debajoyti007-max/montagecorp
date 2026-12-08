import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const API_DIR = path.join(ROOT, '.api-dist');
const PORT = Number(process.env.API_PORT || 8787);

function loadEnvLocal() {
  const envPath = path.join(ROOT, '.env.local');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    const rawVal = trimmed.slice(eq + 1).trim();
    const v = rawVal.replace(/^(['"])(.*)\1$/, '$2');
    if (!process.env[k]) process.env[k] = v;
  }
}

loadEnvLocal();

const ROUTE_MAP = new Map([
  ['/api/auth/login', 'router.js'],
  ['/api/auth/logout', 'router.js'],
  ['/api/auth/register', 'router.js'],
  ['/api/auth/setup-owner', 'router.js'],
  ['/api/portal/public', 'router.js'],
  ['/api/portal/state', 'router.js'],
  ['/api/portal/settings', 'router.js'],
  ['/api/keys/generate', 'router.js'],
  ['/api/keys/action', 'router.js'],
  ['/api/v1/generate_key', 'v1/generate_key.js'],
  ['/api/v1/generate_key.php', 'v1/generate_key.js'],
  ['/api/v1/verify_key', 'v1/verify_key.js'],
  ['/api/v1/catalog', 'router.js'],
  ['/api/deposits', 'router.js'],
  ['/api/accounts/manage', 'router.js'],
  ['/api/admin/action', 'router.js'],
  ['/api/buyer/public', 'router.js'],
  ['/api/payments/youpi-webhook', 'router.js']
]);

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    const relFile = ROUTE_MAP.get(reqUrl.pathname);
    if (!relFile) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: `Route not found: ${reqUrl.pathname}` }));
      return;
    }

    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const rawBody = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
    const method = (req.method || 'GET').toUpperCase();
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) headers.set(k, v.join(', '));
      else if (typeof v === 'string') headers.set(k, v);
    }

    const webReq = new Request(reqUrl.toString(), {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : rawBody
    });

    const mod = await import(pathToFileURL(path.join(API_DIR, relFile)).href);
    const handler = mod[method];
    if (typeof handler !== 'function') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: `Method ${method} not allowed` }));
      return;
    }

    const webRes = await handler(webReq);
    const outHeaders = {};
    webRes.headers.forEach((v, k) => {
      outHeaders[k] = v;
    });
    res.writeHead(webRes.status, outHeaders);
    const buf = Buffer.from(await webRes.arrayBuffer());
    res.end(buf);
  } catch (err) {
    console.error('Local API bridge error:', err);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, error: err instanceof Error ? err.message : 'Internal server error' }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Montage local API bridge listening on http://127.0.0.1:${PORT}`);
});
