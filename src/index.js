const encoder = new TextEncoder();
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const digest = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))].map(v => v.toString(16).padStart(2, '0')).join('');
const id = () => crypto.randomUUID();
const iterations = 100000; // Cloudflare Workers Web Crypto currently caps PBKDF2 at 100,000 iterations.

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
  return `${btoa(String.fromCharCode(...salt))}:${btoa(String.fromCharCode(...new Uint8Array(bits)))}`;
}
async function verifyPassword(password, stored) {
  try {
    const [saltText, hashText] = stored.split(':');
    const salt = Uint8Array.from(atob(saltText), char => char.charCodeAt(0));
    const expected = Uint8Array.from(atob(hashText), char => char.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256));
    if (bits.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < bits.length; i++) diff |= bits[i] ^ expected[i];
    return diff === 0;
  } catch { return false; }
}
function getCookie(request, name) {
  return (request.headers.get('Cookie') || '').split(';').map(part => part.trim()).find(part => part.startsWith(`${name}=`))?.slice(name.length + 1) || '';
}
async function readJson(request) {
  const raw = await request.text();
  if (raw.length > 10000) throw new Error('Request is too large.');
  try { return JSON.parse(raw || '{}'); } catch { throw new Error('Invalid JSON request.'); }
}
async function adminFor(request, env) {
  const token = getCookie(request, 'room_session');
  if (!token) return null;
  return env.DB.prepare('SELECT users.id, users.is_admin FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>?')
    .bind(await digest(token), Date.now()).first();
}
const defaultPermissions = { board_read: true, board_create: true, board_update: true, board_delete: true, chat_read: true, chat_create: true, chat_update: true, chat_delete: true, csv_import: true, csv_export: true };

async function authRoutes(request, env) {
  const url = new URL(request.url);
  if (url.pathname === '/api/bootstrap' && request.method === 'POST') {
    if (!env.ADMIN_PASSWORD) return json({ error: 'Set ADMIN_PASSWORD as a Worker secret first.' }, 503);
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    if (count.n) return json({ error: 'Initial administrator already exists.' }, 409);
    const body = await readJson(request);
    const username = String(body.username || 'admin').trim();
    const password = String(body.password || '');
    if (password !== env.ADMIN_PASSWORD) return json({ error: 'Password does not match ADMIN_PASSWORD.' }, 403);
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username) || password.length < 12) return json({ error: 'Use a 3–32 character username and a password of at least 12 characters.' }, 400);
    await env.DB.prepare('INSERT INTO users(id,username,password_hash,is_admin,permissions) VALUES(?,?,?,1,?)')
      .bind(id(), username, await hashPassword(password), JSON.stringify(defaultPermissions)).run();
    return json({ ok: true, message: 'Administrator created. Sign in now.' });
  }
  if (url.pathname === '/api/login' && request.method === 'POST') {
    const body = await readJson(request);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const user = await env.DB.prepare('SELECT * FROM users WHERE username=? COLLATE NOCASE').bind(username).first();
    if (!user || !await verifyPassword(password, user.password_hash)) return json({ error: 'Invalid username or password.' }, 401);
    const token = [...crypto.getRandomValues(new Uint8Array(32))].map(byte => byte.toString(16).padStart(2, '0')).join('');
    await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(await digest(token), user.id, Date.now() + 7 * 86400000).run();
    return json({ user: { id: user.id, username: user.username, is_admin: !!user.is_admin, permissions: JSON.parse(user.permissions || '{}') } }, 200, {
      'set-cookie': `room_session=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800`
    });
  }
  if (url.pathname === '/api/users' && request.method === 'POST') {
    const admin = await adminFor(request, env);
    if (!admin) return json({ error: 'Sign in required.' }, 401);
    if (!admin.is_admin) return json({ error: 'Administrator only.' }, 403);
    const body = await readJson(request);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username) || password.length < 12) return json({ error: 'Username must be 3–32 valid characters and password at least 12 characters.' }, 400);
    try {
      await env.DB.prepare('INSERT INTO users(id,username,password_hash,permissions) VALUES(?,?,?,?)')
        .bind(id(), username, await hashPassword(password), JSON.stringify(defaultPermissions)).run();
    } catch { return json({ error: 'Username is already in use.' }, 409); }
    return json({ ok: true }, 201);
  }
  return null;
}

import app, { RoomHub } from './worker.js';
export { RoomHub };
export default {
  async fetch(request, env, ctx) {
    try {
      const response = await authRoutes(request, env);
      if (response) return response;
      return app.fetch(request, env, ctx);
    } catch (error) {
      console.error(error);
      return json({ error: error.message || 'Internal error.' }, 500);
    }
  }
};
