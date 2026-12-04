const encoder = new TextEncoder();
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers
  }
});

function cookie(request, name) {
  return (request.headers.get('Cookie') || '')
    .split(';')
    .map(part => part.trim())
    .find(part => part.startsWith(`${name}=`))
    ?.slice(name.length + 1) || '';
}

async function digest(value) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function verifyPassword(password, storedHash) {
  try {
    const [saltText, hashText] = storedHash.split(':');
    const salt = Uint8Array.from(atob(saltText), character => character.charCodeAt(0));
    const expected = Uint8Array.from(atob(hashText), character => character.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
    for (const iterations of [100000, 210000]) {
      try {
        const bits = new Uint8Array(await crypto.subtle.deriveBits(
          { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256
        ));
        if (bits.length !== expected.length) continue;
        let difference = 0;
        for (let index = 0; index < bits.length; index++) difference |= bits[index] ^ expected[index];
        if (difference === 0) return true;
      } catch {}
    }
  } catch {}
  return false;
}

async function sessionUser(request, env) {
  const token = cookie(request, 'room_session');
  if (!token) return null;
  return env.DB.prepare(`
    SELECT users.id, users.username, users.is_admin, users.permissions
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).bind(await digest(token), Date.now()).first();
}

function rejectForeignOrigin(request) {
  const origin = request.headers.get('Origin');
  return origin && origin !== new URL(request.url).origin;
}

// Create on demand as well as shipping the migration. This avoids presence
// silently failing on deployments where the D1 migration has not been applied.
async function ensurePresenceTable(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS presence (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    last_seen INTEGER NOT NULL
  )`).run();
}

async function handleExtraApi(request, env) {
  const url = new URL(request.url);
  if (!['/api/login', '/api/presence', '/api/messages'].includes(url.pathname)) return null;
  if (rejectForeignOrigin(request)) return json({ error: 'Invalid origin.' }, 403);

  if (url.pathname === '/api/login' && request.method === 'POST') {
    let body;
    try { body = await request.json(); }
    catch { return json({ error: 'Invalid JSON request.' }, 400); }
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const user = await env.DB.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').bind(username).first();
    if (!user || !await verifyPassword(password, user.password_hash)) {
      return json({ error: 'Invalid username or password.' }, 401);
    }
    const token = [...crypto.getRandomValues(new Uint8Array(32))]
      .map(byte => byte.toString(16).padStart(2, '0')).join('');
    await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)')
      .bind(await digest(token), user.id, Date.now() + 7 * 86400000).run();
    return json({ user: {
      id: user.id,
      username: user.username,
      is_admin: !!user.is_admin,
      permissions: JSON.parse(user.permissions || '{}')
    } }, 200, {
      'set-cookie': `room_session=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800`
    });
  }

  const user = await sessionUser(request, env);
  if (!user) return json({ error: 'Sign in required.' }, 401);

  if (url.pathname === '/api/presence' && (request.method === 'GET' || request.method === 'POST')) {
    await ensurePresenceTable(env.DB);
    if (request.method === 'POST') {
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

    const result = await env.DB.prepare(`
      SELECT users.id, users.username, presence.last_seen
      FROM users LEFT JOIN presence ON presence.user_id = users.id
      ORDER BY users.username COLLATE NOCASE
    `).all();
    const cutoff = Date.now() - 75_000;
    return json({ users: result.results.map(row => ({
      id: row.id,
      username: row.username,
      active: row.last_seen !== null && Number(row.last_seen) >= cutoff
    })) });
  }

  if (url.pathname === '/api/messages' && request.method === 'DELETE') {
    let permissions = {};
    try { permissions = JSON.parse(user.permissions || '{}'); } catch {}
    if (!user.is_admin && permissions.chat_delete !== true) {
      return json({ error: 'You do not have permission to delete chat messages.' }, 403);
    }
    const images = await env.DB.prepare('SELECT image_key FROM messages WHERE image_key IS NOT NULL').all();
    const deleted = await env.DB.prepare('DELETE FROM messages').run();
    if (env.IMAGES) await Promise.allSettled(images.results.map(({ image_key }) => env.IMAGES.delete(image_key)));
    const room = env.ROOMS.get(env.ROOMS.idFromName('main-room'));
    await room.fetch('https://room.internal/broadcast', {
      method: 'POST', headers: { 'content-type': 'application/json' },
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
