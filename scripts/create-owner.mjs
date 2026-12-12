import { loadEnvLocal } from './load-env.mjs';

loadEnvLocal();

const [username, password, email = ''] = process.argv.slice(2);
if (!username || !password) {
  console.error('Usage: npm run create-owner -- <username> <password> [email]');
  process.exit(1);
}

const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
const secretKey = (process.env.SUPABASE_SECRET_KEY || '').trim();
if (!url || !secretKey) {
  console.error('Missing SUPABASE_URL or SUPABASE_SECRET_KEY in .env.local or environment.');
  process.exit(1);
}

const res = await fetch(`${url}/rest/v1/rpc/rpc_montage_create_account`, {
  method: 'POST',
  headers: {
    apikey: secretKey,
    Authorization: `Bearer ${secretKey}`,
    'Content-Type': 'application/json',
    'User-Agent': 'montage-cli/1.0'
  },
  body: JSON.stringify({
    p_actor_username: '',
    p_username: username.trim().toLowerCase(),
    p_password: password,
    p_email: email.trim(),
    p_role: 'owner',
    p_initial_balance: 0,
    p_permissions: {
      generateKeys: true,
      keyHistory: true,
      transactions: true,
      telegramBot: false,
      addBalance: true,
      deposits: true,
      subResellers: true,
      deviceReset: true,
      resetKeys: true,
      apiAccess: false
    }
  })
});

const data = await res.json();
if (!res.ok || !data?.success) {
  console.error('Failed creating Root Owner:', data?.error || data?.message || res.status);
  process.exit(1);
}

console.log(`Root Owner created cleanly: @${data.username} (${data.id})`);
