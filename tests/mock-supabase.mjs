/* In-process stand-in for a Supabase project, used only by the Phase 3 test.
   It implements the small REST surface JOY STUDIO talks to and enforces the
   same ownership rules the real Postgres policies express:
   - workspace_state rows must belong to the bearer token's uid
   - storage objects must live under previews/<uid>/
   It is not a security product; it lets the browser test exercise real
   requests, tokens, CORS preflights and payloads without a cloud project. */
import http from 'node:http';
import crypto from 'node:crypto';

const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
const nowIso = () => new Date().toISOString();

function makeJwt(payload) {
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}.mock-signature`;
}

export async function startMock(port = 4545) {
  const state = {
    users: new Map(),
    passwords: new Map(),
    refresh: new Map(),
    rows: new Map(),
    objects: new Map(),
    log: [],
    lastUid: '',
  };

  const userJson = (u) => ({
    id: u.id,
    email: u.email,
    email_confirmed_at: u.confirmed ? nowIso() : null,
    confirmed_at: u.confirmed ? nowIso() : null,
  });

  const tokensFor = (u) => {
    const rt = `rt_${crypto.randomUUID()}`;
    state.refresh.set(rt, u.id);
    return {
      access_token: makeJwt({ sub: u.id, email: u.email, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 }),
      refresh_token: rt,
      token_type: 'bearer',
      expires_in: 3600,
      user: userJson(u),
    };
  };

  const readBody = async (req) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    return Buffer.concat(chunks);
  };

  const json = (res, status, obj, extra = {}) => {
    const body = obj === null ? '' : JSON.stringify(obj);
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'Access-Control-Expose-Headers': '*',
      ...extra,
    });
    res.end(body);
  };

  const bearer = (req) => {
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
    if (!m) return null;
    try {
      const p = JSON.parse(Buffer.from(m[1].split('.')[1], 'base64url').toString());
      return p?.sub ? p : null;
    } catch {
      return null;
    }
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const path = decodeURIComponent(url.pathname);
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || '*',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
        'Access-Control-Allow-Private-Network': 'true',
        'Access-Control-Max-Age': '600',
      });
      res.end();
      return;
    }
    const raw = await readBody(req);
    const isJson = /application\/json/i.test(req.headers['content-type'] || '');
    let body = null;
    if (raw.length && isJson) { try { body = JSON.parse(raw.toString()); } catch { body = null; } }
    const token = bearer(req);
    state.log.push({
      method: req.method,
      path,
      query: url.search,
      uid: token?.sub || '',
      apikey: !!req.headers.apikey,
      bytes: raw.length,
      contentType: req.headers['content-type'] || '',
      body: isJson ? body : null,
    });

    // ---- auth
    if (path === '/auth/v1/settings') return json(res, 200, { external: { email: true }, mailer_autoconfirm: false });

    if (path === '/auth/v1/signup' && req.method === 'POST') {
      const email = String(body?.email || '').trim().toLowerCase();
      const pw = String(body?.password || '');
      if (!email || !pw) return json(res, 422, { code: 422, msg: 'Email and password are required' });
      if (state.users.has(email)) return json(res, 422, { code: 422, msg: 'User already registered' });
      const user = { id: crypto.randomUUID(), email, confirmed: false };
      state.users.set(email, user);
      state.passwords.set(email, pw);
      return json(res, 200, { id: user.id, email, confirmation_sent_at: nowIso(), user: userJson(user) });
    }

    if (path === '/auth/v1/token' && req.method === 'POST') {
      const grant = url.searchParams.get('grant_type');
      if (grant === 'password') {
        const email = String(body?.email || '').trim().toLowerCase();
        const pw = String(body?.password || '');
        const user = state.users.get(email);
        if (!user || state.passwords.get(email) !== pw) {
          return json(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
        }
        state.lastUid = user.id;
        return json(res, 200, tokensFor(user));
      }
      if (grant === 'refresh_token') {
        const uid = state.refresh.get(String(body?.refresh_token || ''));
        if (!uid) return json(res, 400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
        const user = [...state.users.values()].find((u) => u.id === uid);
        return json(res, 200, tokensFor(user));
      }
      return json(res, 400, { error: 'unsupported_grant_type' });
    }

    if (path === '/auth/v1/logout' && req.method === 'POST') {
      if (!token) return json(res, 401, { message: 'JWT missing' });
      return json(res, 204, null);
    }

    if (path === '/auth/v1/recover' && req.method === 'POST') return json(res, 200, {});

    // ---- PostgREST
    if (path === '/rest/v1/workspace_state') {
      if (!token) return json(res, 401, { message: 'JWT missing' });
      if (req.method === 'GET') {
        const key = (url.searchParams.get('key') || '').replace(/^eq\./, '');
        const out = [];
        for (const row of state.rows.values()) {
          if (row.user_id === token.sub && (!key || row.key === key)) out.push({ key: row.key, value: row.value, updated_at: row.updated_at });
        }
        return json(res, 200, out);
      }
      if (req.method === 'POST') {
        const rows = Array.isArray(body) ? body : [body];
        for (const r of rows) {
          if (r?.user_id !== token.sub) {
            return json(res, 403, { code: '42501', message: 'new row violates row-level security policy for table "workspace_state"' });
          }
        }
        for (const r of rows) {
          if (!r?.key || r.value === undefined) return json(res, 400, { message: 'key and value are required' });
          state.rows.set(`${r.user_id}|${r.key}`, {
            user_id: r.user_id, key: r.key, value: r.value, updated_at: r.updated_at || nowIso(),
          });
        }
        return json(res, 201, null);
      }
      if (req.method === 'DELETE') {
        const key = (url.searchParams.get('key') || '').replace(/^eq\./, '');
        for (const [k, row] of state.rows) if (row.user_id === token.sub && (!key || row.key === key)) state.rows.delete(k);
        return json(res, 204, null);
      }
    }

    // ---- storage (private bucket, owner path enforced)
    const storage = /^\/storage\/v1\/object\/previews\/(.+)$/.exec(path);
    if (storage && ['POST', 'PUT'].includes(req.method)) {
      if (!token) return json(res, 401, { message: 'JWT missing' });
      const parts = storage[1].split('/');
      if (parts[0] !== token.sub) return json(res, 403, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
      if (!/^image\/jpeg$/i.test(req.headers['content-type'] || '')) return json(res, 415, { message: 'mime type not allowed' });
      if (raw.length > 2097152) return json(res, 413, { message: 'object too large' });
      state.objects.set(storage[1], { uid: token.sub, path: storage[1], bytes: raw.length, contentType: 'image/jpeg' });
      return json(res, 200, { Key: `previews/${storage[1]}` });
    }

    return json(res, 404, { message: 'not found' });
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const actual = server.address().port;
  return {
    url: `http://127.0.0.1:${actual}`,
    state,
    seedRow(uid, key, value, updatedAt = nowIso()) {
      state.rows.set(`${uid}|${key}`, { user_id: uid, key, value, updated_at: updatedAt });
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// CLI mode: `node tests/mock-supabase.mjs [port]` keeps the mock alive for
// manual exploration in a desktop browser.
if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2]) || 4545;
  const mock = await startMock(port);
  console.log(`mock Supabase on ${mock.url}`);
}
