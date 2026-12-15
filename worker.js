const COLLECTIONS = new Set([
  'divisi', 'anggota', 'tx', 'proker', 'event', 'dok', 'rapat',
  'tugas', 'inv', 'log', 'config'
]);
const SESSION_DAYS = 30;
const PASSWORD_ITERATIONS = 210000;
const USERNAME_RE = /^[a-z0-9._-]{3,24}$/;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers }
  });
}

function base64url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function hex(bytes) {
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function digest(value) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2',
    salt: Uint8Array.from(salt.match(/.{2}/g), byte => parseInt(byte, 16)),
    iterations: PASSWORD_ITERATIONS,
    hash: 'SHA-256'
  }, key, 256);
  return hex(bits);
}

function equal(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

function publicAccount(row) {
  return {
    id: row.username,
    username: row.username,
    name: row.name,
    jabatan: row.jabatan,
    role: row.role,
    divisi: row.divisi,
    mustChange: !!row.must_change
  };
}

async function body(request) {
  const text = await request.text();
  if (text.length > 20000) throw new Error('Ukuran data terlalu besar.');
  try { return JSON.parse(text || '{}'); } catch { throw new Error('Format data tidak valid.'); }
}

async function accountFromRequest(request, env) {
  const authorization = request.headers.get('Authorization') || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!token) return null;
  const tokenHash = await digest(token);
  return env.DB.prepare(
    'SELECT a.* FROM sessions s JOIN accounts a ON a.username=s.username WHERE s.token_hash=? AND s.expires_at>?'
  ).bind(tokenHash, Date.now()).first();
}

async function newSession(account, env) {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  const token = base64url(raw);
  const expiresAt = Date.now() + SESSION_DAYS * 86400000;
  await env.DB.prepare('INSERT INTO sessions(token_hash, username, expires_at) VALUES(?,?,?)')
    .bind(await digest(token), account.username, expiresAt).run();
  return { token, account: publicAccount(account) };
}

async function createAccount(env, values, role = 'anggota', mustChange = false) {
  if (typeof values.name !== 'string' || !values.name.trim()
    || typeof values.username !== 'string' || !USERNAME_RE.test(values.username)
    || typeof values.password !== 'string' || values.password.length < 8 || values.password.length > 128) {
    throw new Error('Nama wajib diisi; username 3–24 karakter; password 8–128 karakter.');
  }
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await passwordHash(values.password, salt);
  const title = role === 'admin' ? (values.jabatan || 'Pengurus BPH') : 'Anggota';
  await env.DB.prepare(
    'INSERT INTO accounts(username,name,jabatan,role,divisi,password_hash,password_salt,must_change,created_at) VALUES(?,?,?,?,?,?,?,?,?)'
  ).bind(values.username, values.name.trim(), title, role, role === 'admin' ? '' : (values.divisi || ''), hash, salt, mustChange ? 1 : 0, Date.now()).run();
  return env.DB.prepare('SELECT * FROM accounts WHERE username=?').bind(values.username).first();
}

async function rateLimit(request, env, action, limit, windowMs) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const key = action + ':' + await digest(ip);
  const now = Date.now(), cutoff = now - windowMs;
  const row = await env.DB.prepare(
    'INSERT INTO rate_limits(rate_key,window_started,count) VALUES(?,?,1) ' +
    'ON CONFLICT(rate_key) DO UPDATE SET ' +
    'count=CASE WHEN rate_limits.window_started<=? THEN 1 ELSE rate_limits.count+1 END, ' +
    'window_started=CASE WHEN rate_limits.window_started<=? THEN excluded.window_started ELSE rate_limits.window_started END ' +
    'RETURNING count'
  ).bind(key, now, cutoff, cutoff).first();
  return row.count <= limit;
}

async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });

  if (path === '/api/register' && request.method === 'POST') {
    if (!await rateLimit(request, env, 'register', 6, 3600000)) return json({ error: 'Terlalu banyak pendaftaran dari jaringan ini. Coba lagi satu jam lagi.' }, 429);
    const values = await body(request);
    const count = await env.DB.prepare('SELECT COUNT(*) AS count FROM accounts').first();
    let role = 'anggota';
    if (!count.count) {
      if (!env.INITIAL_ADMIN_CODE || !equal(String(values.adminCode || ''), env.INITIAL_ADMIN_CODE)) {
        return json({ error: 'Untuk membuat akun pertama, masukkan kode aktivasi admin yang disiapkan pengelola hosting.' }, 403);
      }
      role = 'admin';
    }
    const account = await createAccount(env, values, role);
    return json(await newSession(account, env), 201);
  }

  if (path === '/api/login' && request.method === 'POST') {
    if (!await rateLimit(request, env, 'login', 12, 900000)) return json({ error: 'Terlalu banyak percobaan login. Coba lagi 15 menit lagi.' }, 429);
    const values = await body(request);
    const username = String(values.username || '').toLowerCase();
    const account = await env.DB.prepare('SELECT * FROM accounts WHERE username=?').bind(username).first();
    if (!account || !USERNAME_RE.test(username)) return json({ error: 'Username atau password salah.' }, 401);
    const candidate = await passwordHash(String(values.password || ''), account.password_salt);
    if (!equal(candidate, account.password_hash)) return json({ error: 'Username atau password salah.' }, 401);
    await env.DB.prepare('DELETE FROM sessions WHERE expires_at<=?').bind(Date.now()).run();
    return json(await newSession(account, env));
  }

  const account = await accountFromRequest(request, env);
  if (!account) return json({ error: 'Sesi tidak valid. Silakan masuk kembali.' }, 401);
  const isAdmin = account.role === 'admin';

  if (path === '/api/me' && request.method === 'GET') return json({ account: publicAccount(account) });
  if (path === '/api/password' && request.method === 'POST') {
    const values = await body(request);
    if ((values.password || '').length < 8 || values.password.length > 128) return json({ error: 'Password harus 8–128 karakter.' }, 400);
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    const hash = await passwordHash(values.password, salt);
    await env.DB.prepare('UPDATE accounts SET password_hash=?,password_salt=?,must_change=0 WHERE username=?')
      .bind(hash, salt, account.username).run();
    return json({ ok: true });
  }

  if (path === '/api/accounts' && request.method === 'GET') {
    if (!isAdmin) return json({ error: 'Hanya admin BPH yang boleh melihat daftar akun.' }, 403);
    const result = await env.DB.prepare('SELECT * FROM accounts ORDER BY username').all();
    return json({ items: result.results.map(publicAccount) });
  }
  if (path === '/api/accounts' && request.method === 'POST') {
    if (!isAdmin) return json({ error: 'Hanya admin BPH yang boleh membuat akun.' }, 403);
    const values = await body(request);
    const role = values.role === 'admin' ? 'admin' : 'anggota';
    const created = await createAccount(env, values, role, true);
    return json({ account: publicAccount(created) }, 201);
  }

  const parts = path.split('/').filter(Boolean);
  if (parts[0] !== 'api' || parts[1] !== 'data' || !parts[2] || !COLLECTIONS.has(parts[2])) {
    return json({ error: 'Endpoint tidak ditemukan.' }, 404);
  }
  const collection = parts[2];
  if (parts.length === 3 && request.method === 'GET') {
    const result = await env.DB.prepare('SELECT id,data FROM records WHERE collection=? ORDER BY id').bind(collection).all();
    return json({ items: result.results.map(row => ({ id: row.id, ...JSON.parse(row.data) })) });
  }
  if (parts.length !== 4) return json({ error: 'ID dokumen tidak valid.' }, 400);
  const id = decodeURIComponent(parts[3]);
  if (!id || id.length > 180) return json({ error: 'ID dokumen tidak valid.' }, 400);
  if (request.method === 'PUT') {
    if (!isAdmin && collection !== 'log') return json({ error: 'Hanya admin BPH yang boleh menambah data.' }, 403);
    const data = await body(request);
    await env.DB.prepare('INSERT INTO records(collection,id,data,updated_at) VALUES(?,?,?,?) ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at')
      .bind(collection, id, JSON.stringify(data), Date.now()).run();
    return json({ ok: true });
  }
  if (request.method === 'PATCH') {
    const row = await env.DB.prepare('SELECT data FROM records WHERE collection=? AND id=?').bind(collection, id).first();
    if (!row) return json({ error: 'Data tidak ditemukan.' }, 404);
    const patch = await body(request), previous = JSON.parse(row.data);
    if (!isAdmin && !(collection === 'proker' && previous.divisi === account.divisi && Object.keys(patch).length === 1 && typeof patch.status === 'string')) {
      return json({ error: 'Tidak memiliki izin mengubah data ini.' }, 403);
    }
    await env.DB.prepare('UPDATE records SET data=?,updated_at=? WHERE collection=? AND id=?')
      .bind(JSON.stringify({ ...previous, ...patch }), Date.now(), collection, id).run();
    return json({ ok: true });
  }
  if (request.method === 'DELETE') {
    if (!isAdmin) return json({ error: 'Hanya admin BPH yang boleh menghapus data.' }, 403);
    await env.DB.prepare('DELETE FROM records WHERE collection=? AND id=?').bind(collection, id).run();
    return json({ ok: true });
  }
  return json({ error: 'Metode tidak didukung.' }, 405);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = new Set([env.APP_ORIGIN || 'https://felciacp-jpg.github.io', 'http://localhost:4173']);
    if (origin && !allowed.has(origin)) return json({ error: 'Origin tidak diizinkan.' }, 403);
    try {
      const response = await handle(request, env);
      const headers = new Headers(response.headers);
      if (origin) {
        headers.set('Access-Control-Allow-Origin', origin);
        headers.set('Vary', 'Origin');
      }
      headers.set('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      headers.set('Access-Control-Allow-Headers', 'Authorization,Content-Type');
      headers.set('Access-Control-Max-Age', '86400');
      return new Response(response.body, { status: response.status, headers });
    } catch (error) {
      if (error?.cause?.name === 'D1_ERROR' || /UNIQUE constraint failed/.test(error.message)) {
        return json({ error: 'Username sudah digunakan atau database belum disiapkan.' }, 409);
      }
      return json({ error: error.message || 'Terjadi kesalahan server.' }, 400);
    }
  }
};
