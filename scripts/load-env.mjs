import fs from 'node:fs';
import path from 'node:path';

/** Loads non-empty key=value pairs from .env.local without overwriting existing process.env vars. */
export function loadEnvLocal(root = process.cwd()) {
  const envPath = path.join(root, '.env.local');
  if (!fs.existsSync(envPath)) return false;
  for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const rawVal = line.slice(eq + 1).trim();
    const val = rawVal.replace(/^(['"])(.*)\1$/, '$2');
    if (!process.env[key]) process.env[key] = val;
  }
  return true;
}
