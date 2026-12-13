/* JOY STUDIO — optional cloud account (Supabase REST, no SDK, no CDN).
   Local-first stays the truth: nothing is sent until the user connects a
   project, signs in, and turns sync on. Only metadata and opt-in 480 px JPEG
   previews ever leave the device; photos and RAW files never do. */

const CFG_KEY = 'joy.cloud.config.v1';
const SESSION_KEY = 'joy.cloud.session.v1';
const CONSENT_KEY = 'joy.cloud.consent.v1';
const META_KEY = 'joy.cloud.meta.v1';

const read = (key, fallback) => {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v == null ? fallback : v;
  } catch {
    return fallback;
  }
};
const write = (key, value) => {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode */
  }
};

function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function b64urlJson(part) {
  const s = String(part || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  return JSON.parse(atob(s + pad));
}

export function keyRole(key) {
  const parts = String(key || '').trim().split('.');
  if (parts.length !== 3) return null;
  try {
    return b64urlJson(parts[1]).role || null;
  } catch {
    return null;
  }
}

export function normalizeConfig(url, key) {
  let parsed;
  try {
    parsed = new URL(String(url || '').trim());
  } catch {
    return { error: 'url' };
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (!(parsed.protocol === 'https:' || (parsed.protocol === 'http:' && local))) return { error: 'url' };
  const cleanKey = String(key || '').trim();
  if (cleanKey.length < 20) return { error: 'key' };
  if (keyRole(cleanKey) === 'service_role') return { error: 'service' };
  return { url: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, ''), key: cleanKey, host: parsed.host };
}

const cloudErr = (code, message = code) => Object.assign(new Error(message), { code });

function apiError(res, fallback) {
  const j = res.json || {};
  const msg = j.msg || j.message || j.error_description || j.error || fallback || `HTTP ${res.status}`;
  const s = String(msg).toLowerCase();
  let code = '';
  if (res.status === 429) code = 'rate';
  else if (/invalid login credentials/.test(s)) code = 'credentials';
  else if (/already registered|already exists|user already/.test(s)) code = 'exists';
  else if (/email not confirmed|not confirmed/.test(s)) code = 'unconfirmed';
  else if (/password should be|password is too short|weak password/.test(s)) code = 'weak';
  return Object.assign(new Error(String(msg)), { code, status: res.status });
}

function sessionFrom(json) {
  const u = json.user || {};
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token,
    expires_at: Date.now() + (Number(json.expires_in) || 3600) * 1000 - 30000,
    user: {
      id: u.id || '',
      email: u.email || '',
      confirmed: !!(u.email_confirmed_at || u.confirmed_at),
    },
  };
}

export class CloudAccount {
  constructor(hooks = {}) {
    this.hooks = hooks;
    this.config = read(CFG_KEY, null);
    this.session = read(SESSION_KEY, null);
    this.consent = Object.assign({ sync: false, previews: false }, read(CONSENT_KEY, {}));
    this.meta = Object.assign({ uid: '', rows: {}, previews: {}, syncedAt: 0 }, read(META_KEY, {}));
    this._sync = null;
    this._timer = 0;
  }

  get configured() { return !!(this.config?.url && this.config?.key); }
  get signedIn() { return !!(this.session?.access_token && this.session?.user?.id); }
  get uid() { return this.session?.user?.id || ''; }
  get host() {
    try { return new URL(this.config.url).host; } catch { return ''; }
  }

  saveConfig(url, key) {
    const next = normalizeConfig(url, key);
    if (next.error) return next;
    if (this.config?.url && this.config.url !== next.url) {
      this.session = null;
      write(SESSION_KEY, null);
      this.meta = { uid: '', rows: {}, previews: {}, syncedAt: 0 };
      write(META_KEY, this.meta);
    }
    this.config = { url: next.url, key: next.key, host: next.host };
    write(CFG_KEY, this.config);
    return { ok: true };
  }

  removeConfig() {
    this.config = null;
    this.session = null;
    this.meta = { uid: '', rows: {}, previews: {}, syncedAt: 0 };
    write(CFG_KEY, null);
    write(SESSION_KEY, null);
    write(META_KEY, this.meta);
  }

  setConsent(next) {
    this.consent = Object.assign(this.consent, next);
    write(CONSENT_KEY, this.consent);
    if (!this.consent.sync) {
      clearTimeout(this._timer);
      this._timer = 0;
    }
  }

  adoptSession(session) {
    if (this.meta.uid && this.meta.uid !== session.user.id) {
      this.meta = { uid: session.user.id, rows: {}, previews: {}, syncedAt: 0 };
    }
    this.meta.uid = session.user.id;
    this.session = session;
    write(SESSION_KEY, session);
    write(META_KEY, this.meta);
  }

  /* Supabase email-confirmation links land back on the app with tokens in the
     URL hash. Adopt them once, then restore normal routing. */
  captureRedirect() {
    const raw = String(location.hash || '').replace(/^#/, '');
    if (!/access_token=/.test(raw)) return false;
    const params = new URLSearchParams(raw);
    const token = params.get('access_token');
    const refresh = params.get('refresh_token');
    if (!token || !refresh) return false;
    let payload = {};
    try { payload = b64urlJson(token.split('.')[1]); } catch { return false; }
    this.adoptSession({
      access_token: token,
      refresh_token: refresh,
      expires_at: Date.now() + (Number(params.get('expires_in')) || 3600) * 1000 - 30000,
      user: { id: payload.sub || '', email: payload.email || '', confirmed: !!payload.email_confirmed_at },
    });
    history.replaceState(null, '', `${location.pathname}${location.search}#/settings/account`);
    return true;
  }

  async api(path, { method = 'GET', body, prefer, auth = true, keepalive = false } = {}) {
    if (!this.configured) throw cloudErr('not-configured');
    const headers = { apikey: this.config.key };
    if (auth) headers.Authorization = `Bearer ${this.session?.access_token || this.config.key}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (prefer) headers.Prefer = prefer;
    let res;
    try {
      res = await fetch(this.config.url + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        keepalive,
      });
    } catch {
      throw cloudErr('network');
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
    if (!res.ok) throw apiError(res, text.slice(0, 140));
    return json;
  }

  async test() {
    if (!this.configured) throw cloudErr('not-configured');
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 9000);
    try {
      const res = await fetch(`${this.config.url}/auth/v1/settings`, {
        headers: { apikey: this.config.key },
        signal: ctl.signal,
      });
      if (!res.ok) throw cloudErr('unreachable');
      return true;
    } catch (err) {
      throw err.code ? err : cloudErr('unreachable');
    } finally {
      clearTimeout(timer);
    }
  }

  async refresh() {
    if (!this.config || !this.session?.refresh_token) return false;
    try {
      const res = await fetch(`${this.config.url}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: { apikey: this.config.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: this.session.refresh_token }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.access_token) return false;
      const next = sessionFrom(json);
      if (!next.user.id) return false;
      this.adoptSession(next);
      return true;
    } catch {
      return false;
    }
  }

  async restore() {
    if (!this.signedIn) return false;
    if (this.session.expires_at && this.session.expires_at < Date.now() + 60000) {
      const ok = await this.refresh();
      if (!ok) {
        this.session = null;
        write(SESSION_KEY, null);
        return false;
      }
    }
    return true;
  }

  async signIn(email, password) {
    const json = await this.api('/auth/v1/token?grant_type=password', {
      method: 'POST', auth: false, body: { email, password },
    });
    if (!json?.access_token) throw cloudErr('auth', 'No session returned');
    const session = sessionFrom(json);
    if (!session.user.id) throw cloudErr('auth', 'No user returned');
    this.adoptSession(session);
    return session.user;
  }

  async signUp(email, password) {
    const json = await this.api('/auth/v1/signup', {
      method: 'POST', auth: false, body: { email, password },
    });
    if (json?.access_token && json?.user?.id) {
      this.adoptSession(sessionFrom(json));
      return { needsConfirm: false, user: this.session.user };
    }
    if (json?.user?.id) {
      return { needsConfirm: !json.user.email_confirmed_at, user: { id: json.user.id, email: json.user.email, confirmed: false } };
    }
    throw cloudErr('auth', 'No user returned');
  }

  async recover(email) {
    await this.api('/auth/v1/recover', { method: 'POST', auth: false, body: { email } });
    return true;
  }

  async signOut() {
    const token = this.session?.access_token;
    if (token && this.configured) {
      this.api('/auth/v1/logout', { method: 'POST', auth: true, keepalive: true }).catch(() => {});
    }
    this.session = null;
    this.meta = { uid: '', rows: {}, previews: {}, syncedAt: 0 };
    write(SESSION_KEY, null);
    write(META_KEY, this.meta);
    clearTimeout(this._timer);
  }

  async row(key) {
    const rows = await this.api(`/rest/v1/workspace_state?select=key,value,updated_at&key=eq.${encodeURIComponent(key)}`);
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  }

  async pushRow(key, value) {
    await this.api('/rest/v1/workspace_state?on_conflict=user_id,key', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: { user_id: this.uid, key, value, updated_at: new Date().toISOString() },
    });
  }

  async syncNow() {
    if (!this.configured) throw cloudErr('not-configured');
    if (!this.signedIn) throw cloudErr('signed-out');
    if (!this.consent.sync) throw cloudErr('consent');
    if (this._sync) return this._sync;
    this._sync = this._runSync().finally(() => { this._sync = null; });
    return this._sync;
  }

  async _runSync() {
    if (this.session.expires_at && this.session.expires_at < Date.now() + 60000) {
      await this.refresh();
      if (!this.signedIn) throw cloudErr('signed-out');
    }
    const result = { pulled: [], pushed: [], previews: 0, when: Date.now() };
    for (const key of ['prefs', 'edits', 'presets']) {
      const local = this.hooks.read ? this.hooks.read(key) : null;
      const remote = await this.row(key);
      const localStr = local == null ? '' : JSON.stringify(local);
      const localHash = hash(localStr);
      const remoteHash = remote ? hash(JSON.stringify(remote.value)) : '';
      const known = this.meta.rows[key] || '';
      let action = 'idle';
      let settledHash = localHash;
      if (!remote) {
        if (local != null) {
          await this.pushRow(key, local);
          action = 'push';
        }
      } else if (!known) {
        /* First contact on this device: the cloud already holds this account's
           workspace, so adopt it. Collections are union-merged by the hooks,
           and the merged result is pushed by the following sync. */
        this.hooks.apply?.(key, remote.value);
        action = 'pull';
        settledHash = remoteHash;
      } else if (localHash === known) {
        if (remoteHash !== known) {
          this.hooks.apply?.(key, remote.value);
          action = 'pull';
          settledHash = remoteHash;
        }
      } else if (local != null) {
        await this.pushRow(key, local);
        action = 'push';
      }
      this.meta.rows[key] = settledHash;
      if (action === 'pull') result.pulled.push(key);
      if (action === 'push') result.pushed.push(key);
    }
    if (this.consent.previews) result.previews = await this._uploadPreviews();
    this.meta.syncedAt = result.when;
    write(META_KEY, this.meta);
    return result;
  }

  async _uploadPreviews() {
    if (!this.hooks.thumbs) return 0;
    let list = [];
    try { list = await this.hooks.thumbs(); } catch { return 0; }
    let count = 0;
    for (const item of (Array.isArray(list) ? list : []).slice(0, 40)) {
      const blob = item?.blob;
      if (!blob || blob.type !== 'image/jpeg' || blob.size > 1572864) continue;
      const stamp = `${blob.size}:${blob.type}`;
      if (this.meta.previews[item.id] === stamp) continue;
      const name = String(item.id).replace(/[^a-z0-9_-]/gi, '').slice(0, 80) || `p${count}`;
      const url = `${this.config.url}/storage/v1/object/previews/${encodeURIComponent(this.uid)}/${name}.jpg`;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            apikey: this.config.key,
            Authorization: `Bearer ${this.session.access_token}`,
            'Content-Type': 'image/jpeg',
            'x-upsert': 'true',
          },
          body: blob,
        });
        if (res.ok) {
          this.meta.previews[item.id] = stamp;
          count += 1;
        }
      } catch {
        /* one failed preview should not abort the whole sync */
      }
    }
    return count;
  }

  scheduleSync() {
    if (!this.signedIn || !this.consent.sync) return;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      this.syncNow()
        .then((r) => this.hooks.onSync?.(r))
        .catch(() => {});
    }, 3500);
  }
}
