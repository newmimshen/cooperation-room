const encoder = new TextEncoder();
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});

function cookie(request, name) {
  return (request.headers.get('Cookie') || '')
    .split(';')
    .map(part => part.trim())
    .find(part => part.startsWith(`${name}=`))
    ?.slice(name.length + 1) || '';
}

async function sessionUser(request, env) {
  const token = cookie(request, 'room_session');
  if (!token) return null;
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token)))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('');
  return env.DB.prepare(`
    SELECT users.id, users.username, users.is_admin, users.permissions
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).bind(hash, Date.now()).first();
}

function rejectForeignOrigin(request) {
  const origin = request.headers.get('Origin');
  return origin && origin !== new URL(request.url).origin;
}

async function handleExtraApi(request, env) {
  const url = new URL(request.url);
  if (!['/api/presence', '/api/messages'].includes(url.pathname)) return null;
  if (rejectForeignOrigin(request)) return json({ error: 'Invalid origin.' }, 403);

  const user = await sessionUser(request, env);
  if (!user) return json({ error: 'Sign in required.' }, 401);

  if (url.pathname === '/api/presence' && request.method === 'GET') {
    const result = await env.DB.prepare(`
      SELECT users.id, users.username, presence.last_seen
      FROM users LEFT JOIN presence ON presence.user_id = users.id
      ORDER BY users.username COLLATE NOCASE
    `).all();
    const cutoff = Date.now() - 75_000;
    return json({ users: result.results.map(row => ({
      id: row.id,
      username: row.username,
      active: Number(row.last_seen) >= cutoff
    })) });
  }

  if (url.pathname === '/api/presence' && request.method === 'POST') {
    let body;
    try { body = await request.json(); }
    catch { return json({ error: 'Invalid JSON request.' }, 400); }
    if (body.active === true) {
      await env.DB.prepare(`
        INSERT INTO presence(user_id, last_seen) VALUES(?, ?)
        ON CONFLICT(user_id) DO UPDATE SET last_seen = excluded.last_seen
      `).bind(user.id, Date.now()).run();
    }
    return json({ ok: true });
  }

  if (url.pathname === '/api/messages' && request.method === 'DELETE') {
    let permissions = {};
    try { permissions = JSON.parse(user.permissions || '{}'); } catch {}
    if (!user.is_admin && permissions.chat_delete !== true) {
      return json({ error: 'You do not have permission to delete chat messages.' }, 403);
    }
    const images = await env.DB.prepare('SELECT image_key FROM messages WHERE image_key IS NOT NULL').all();
    const deleted = await env.DB.prepare('DELETE FROM messages').run();
    if (env.IMAGES) {
      await Promise.allSettled(images.results.map(({ image_key }) => env.IMAGES.delete(image_key)));
    }
    const room = env.ROOMS.get(env.ROOMS.idFromName('main-room'));
    await room.fetch('https://room.internal/broadcast', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'refresh' })
    });
    return json({ ok: true, deleted: deleted.meta?.changes || 0 });
  }

  return null;
}

import app from './worker.js';
export { RoomHub } from './worker.js';

export default {
  async fetch(request, env, ctx) {
    try {
      const extraResponse = await handleExtraApi(request, env);
      if (extraResponse) return extraResponse;
      return await app.fetch(request, env, ctx);
    } catch (error) {
      console.error(error);
      return json({ error: error.message || 'Internal error.' }, 500);
    }
  }
};
