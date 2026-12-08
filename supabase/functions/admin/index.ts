// 管理後台：只有 role = admin／super 且啟用中的帳號能呼叫；回傳 {ok, users}
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const BAN_FOREVER = '876000h';

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
class Fail extends Error {}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: who, error: whoErr } = await sb.auth.getUser(token);
    if (whoErr || !who?.user) return reply({ ok: false, authRequired: true, error: '請重新登入' }, 401);
    const { data: me } = await sb.from('profiles').select('*').eq('id', who.user.id).maybeSingle();
    if (!me || me.status !== 'approved') return reply({ ok: false, authRequired: true, error: '帳號已停用' }, 401);
    if (me.role !== 'admin' && me.role !== 'super') return reply({ ok: false, error: '只有管理員可以使用' }, 403);
    const isSuper = me.role === 'super';

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || '');
    const p = body.payload || {};

    async function target(id: string) {
      const { data: u } = await sb.from('profiles').select('*').eq('id', String(id || '')).maybeSingle();
      if (!u) throw new Fail('找不到這個帳號');
      if (u.id === me.id) throw new Fail('不能在後台修改自己的帳號，請到設定頁');
      if (u.role === 'super') throw new Fail('不能修改最大管理員');
      if (u.role === 'admin' && !isSuper) throw new Fail('只有最大管理員能修改其他管理員');
      return u;
    }
    function checkEmail(email: string) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Fail('Email 格式不對');
    }
    function authErr(e: { message: string } | null) {
      if (!e) return;
      if (/already|registered|exists/i.test(e.message)) throw new Fail('這個 Email 已經有人用了');
      if (/password/i.test(e.message)) throw new Fail('密碼不符合規定（至少 8 個字）');
      throw new Fail('操作失敗：' + e.message);
    }

    if (action === 'adminSetStatus') {
      const u = await target(p.id);
      const status = p.status === 'approved' ? 'approved' : 'disabled';
      await sb.from('profiles').update({ status }).eq('id', u.id);
      authErr((await sb.auth.admin.updateUserById(u.id, { ban_duration: status === 'approved' ? 'none' : BAN_FOREVER })).error);
    } else if (action === 'adminSetRole') {
      if (!isSuper) throw new Fail('只有最大管理員能設定管理員');
      const u = await target(p.id);
      await sb.from('profiles').update({ role: p.role === 'admin' ? 'admin' : 'user' }).eq('id', u.id);
    } else if (action === 'adminCreateUser') {
      const name = String(p.name || '').trim().slice(0, 40);
      const email = String(p.email || '').trim().toLowerCase();
      const password = String(p.password || '');
      if (!name) throw new Fail('請輸入老師名字');
      checkEmail(email);
      if (password.length < 8) throw new Fail('密碼至少要 8 個字');
      authErr((await sb.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } })).error);
    } else if (action === 'adminUpdateUser') {
      const u = await target(p.id);
      const name = String(p.name || '').trim().slice(0, 40);
      const email = String(p.email || '').trim().toLowerCase();
      const password = String(p.password || '');
      if (!name) throw new Fail('請輸入老師名字');
      checkEmail(email);
      if (password && password.length < 8) throw new Fail('密碼至少要 8 個字');
      const patch: Record<string, unknown> = {};
      if (email !== u.email) { patch.email = email; patch.email_confirm = true; }
      if (password) patch.password = password;
      if (Object.keys(patch).length) authErr((await sb.auth.admin.updateUserById(u.id, patch)).error);
      await sb.from('profiles').update({ name, email }).eq('id', u.id);
      if (password) await sb.rpc('admin_sign_out_user', { p_uid: u.id }).then(() => {}, () => {});
    } else if (action === 'adminDeleteUser') {
      const u = await target(p.id);
      if (p.deleteData) {
        await sb.from('records').delete().eq('owner', u.id);
        await sb.from('students').delete().eq('owner', u.id);
        await sb.from('user_config').delete().eq('owner', u.id);
      } else {
        // 只刪帳號：資料改掛到保留用的 owner，之後還能由資料庫找回
        const keep = '00000000-0000-0000-0000-00000000dead';
        for (const t of ['records', 'students']) await sb.from(t).update({ owner: keep }).eq('owner', u.id);
        await sb.from('user_config').delete().eq('owner', u.id);
      }
      authErr((await sb.auth.admin.deleteUser(u.id)).error);
    } else if (action !== 'adminListUsers') {
      throw new Fail('不認得的動作');
    }

    const { data: list } = await sb.from('profiles').select('*').order('created_at', { ascending: false });
    const { data: counts } = await sb.rpc('admin_student_counts');
    const countMap = new Map((counts || []).map((r: { owner: string; n: number }) => [r.owner, Number(r.n)]));
    const fmt = (t: string | null) => t ? new Date(t).toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 16) : '';
    const users = (list || []).map((u: Record<string, string>) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role === 'super' || u.role === 'admin' ? 'admin' : 'user',
      isSuper: u.role === 'super',
      status: u.status,
      createdAt: fmt(u.created_at),
      lastLoginAt: fmt(u.last_login_at),
      studentCount: countMap.get(u.id) || 0
    }));
    return reply({ ok: true, users });
  } catch (e) {
    if (e instanceof Fail) return reply({ ok: false, error: e.message });
    return reply({ ok: false, error: '伺服器錯誤，請稍後再試' }, 500);
  }
});
