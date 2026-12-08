// 註冊：直接建立已啟用的帳號（Email 免驗證），前端拿到 ok 後自己 signInWithPassword
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const MAX_USERS = 300;
const MAX_PER_HOUR = 10;

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply({ ok: false, error: '只接受 POST' }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const name = String(body.name || '').trim().slice(0, 40);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!name) return reply({ ok: false, error: '請輸入老師名字' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ ok: false, error: 'Email 格式不對' });
    if (password.length < 8) return reply({ ok: false, error: '密碼至少要 8 個字' });

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const { count: total } = await admin.from('profiles').select('id', { count: 'exact', head: true });
    if ((total || 0) >= MAX_USERS) return reply({ ok: false, error: '帳號數已達上限，請聯絡管理員' });
    const since = new Date(Date.now() - 3600 * 1000).toISOString();
    const { count: recent } = await admin.from('profiles').select('id', { count: 'exact', head: true }).gte('created_at', since);
    if ((recent || 0) >= MAX_PER_HOUR) return reply({ ok: false, error: '註冊太頻繁，請一小時後再試' });

    const { error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { name }
    });
    if (error) {
      const msg = /already|registered|exists/i.test(error.message) ? '這個 Email 已經註冊過了' : '註冊失敗，請稍後再試';
      return reply({ ok: false, error: msg });
    }
    return reply({ ok: true });
  } catch (_e) {
    return reply({ ok: false, error: '註冊失敗，請稍後再試' }, 500);
  }
});
