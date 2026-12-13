// Phase 3 acceptance: real Supabase-compatible auth against a local mock,
// RLS-shaped ownership, consent-gated sync, private preview uploads and the
// local-first guarantees (nothing uploaded without consent, nothing erased on
// sign-out). Run: node tests/phase3-accounts-sync.mjs
// Live: JOY_BASE=https://joyy02876.github.io/joy-studio/ node tests/phase3-accounts-sync.mjs
import { startMock } from './mock-supabase.mjs';
import fs from 'node:fs';

const BASE = process.env.JOY_BASE || 'http://127.0.0.1:4173/index.html';
const mock = await startMock(0);
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (payload) => `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u(payload)}.sig`;
const anonKey = jwt({ role: 'anon', iss: 'supabase', ref: 'mock' });
const serviceKey = jwt({ role: 'service_role', iss: 'supabase', ref: 'mock' });

const ver = await (await fetch(`${process.env.JOY_CDP || 'http://127.0.0.1:9223'}/json/version`)).json();
const bws = new WebSocket(ver.webSocketDebuggerUrl);
let bid = 0; const bp = new Map();
const bsend = (m, p = {}) => new Promise((res, rej) => { const i = ++bid; bp.set(i, { res, rej }); bws.send(JSON.stringify({ id: i, method: m, params: p })); });
bws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && bp.has(m.id)) { const p = bp.get(m.id); bp.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } });
await new Promise((r) => bws.addEventListener('open', r));
const ctx = (await bsend('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId;
const { targetId } = await bsend('Target.createTarget', { url: 'about:blank', browserContextId: ctx });
const list = await (await fetch(`${process.env.JOY_CDP || 'http://127.0.0.1:9223'}/json`)).json();
const page = list.find((t) => t.id === targetId);
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pend = new Map(); const errors = [];
const send = (m, p = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
  else if (m.method === 'Runtime.exceptionThrown') errors.push('EXC ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('ERR ' + m.params.args.map((a) => a.value || a.description).join(' '));
});
await new Promise((r) => ws.addEventListener('open', r));
await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const poll = async (e, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(e).catch(() => false); if (v) return v; await wait(180); } throw new Error('poll ' + e); };
const until = async (fn, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch { /* retry */ } await wait(200); } return false; };
const click = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).click()`);
const fill = (sel, v) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('input', { bubbles: true })); return el.value; })()`);
const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 86 }); fs.writeFileSync('/tmp/' + name + '.jpg', Buffer.from(s.data, 'base64')); console.log('shot', name); };
let pass = 0; const fails = [];
const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n); } else { fails.push(n); console.log('FAIL', n, x); } };

// ---------------------------------------------------------------- import a photo and make a real local edit
await send('Page.navigate', { url: `${BASE}?skipintro=1#/library` });
await poll(`!!document.getElementById('joy-file-input')`, 60000);
const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#joy-file-input' });
await send('DOM.setFileInputFiles', { files: ['/tmp/joy_imports/mix39a.jpg'], nodeId });
await poll(`document.querySelectorAll('#lib-grid .lib-loose').length >= 1`, 90000);
await ev(`location.hash = '#/presets'`);
await poll(`document.querySelectorAll('.preset-card').length >= 7`, 30000);
await ev(`document.querySelector('.preset-card').click()`);
await poll(`!document.getElementById('pv-modal').hidden`, 8000);
await ev(`document.getElementById('pvm-apply').click()`);
await poll(`!!localStorage.getItem('joy.edits.v1')`, 8000);
const localEditId = await ev(`Object.keys(JSON.parse(localStorage.getItem('joy.edits.v1')))[0]`);
ok('a real local edit exists before any account work', !!localEditId, String(localEditId));

// ---------------------------------------------------------------- unconfigured state
await ev(`location.hash = '#/settings/account'`);
await poll(`document.getElementById('acct-url')`);
const initial = await ev(`({ pw: document.querySelectorAll('#set-pane input[type=password]').length, text: document.getElementById('set-pane').textContent, url: !!document.getElementById('acct-url'), keyType: document.getElementById('acct-key').type, configured: window.__joyCloud.configured, notice: document.getElementById('acct-status').textContent })`);
ok('fresh account pane explains local operation without accounts', /without accounts/i.test(initial.text) && initial.configured === false, initial.text.slice(0, 160));
ok('no password field and no fake login before connecting a project', initial.pw === 0, String(initial.pw));
ok('setup collects only the project URL and public key', initial.url && initial.keyType === 'text');

// ---------------------------------------------------------------- key validation
await fill('#acct-url', mock.url);
await fill('#acct-key', serviceKey);
await click('#acct-connect'); await wait(400);
const served = await ev(`document.getElementById('acct-status').textContent`);
ok('service-role keys are refused in the browser', /service-role/i.test(served) && (await ev(`window.__joyCloud.configured`)) === false && (await ev(`localStorage.getItem('joy.cloud.config.v1')`)) === null, served);
await fill('#acct-url', 'ftp://not-https.example');
await fill('#acct-key', anonKey);
await click('#acct-connect'); await wait(300);
ok('non-https project URLs are refused', /URL/i.test(await ev(`document.getElementById('acct-status').textContent`)));
await fill('#acct-url', mock.url);
await fill('#acct-key', 'too-short');
await click('#acct-connect'); await wait(300);
ok('obviously invalid keys are refused', /key/i.test(await ev(`document.getElementById('acct-status').textContent`)));

// ---------------------------------------------------------------- connect + sign up + sign in
await fill('#acct-key', anonKey);
await click('#acct-connect');
await poll(`document.getElementById('acct-email')`, 15000);
const configured = await ev(`({ configured: window.__joyCloud.configured, url: JSON.parse(localStorage.getItem('joy.cloud.config.v1')).url })`);
ok('project connection is stored locally after a successful probe', configured.configured && configured.url === mock.url, JSON.stringify(configured));
ok('the project probe asked /auth/v1/settings', mock.state.log.some((r) => r.path === '/auth/v1/settings'));

await click('[data-acct-tab="up"]');
await poll(`document.getElementById('acct-pw')`);
await fill('#acct-email', 'studio@example.com');
await fill('#acct-pw', 'secret123');
await click('#acct-submit');
await poll(`/confirm the link/i.test(document.getElementById('acct-status').textContent)`, 15000);
ok('sign-up asks for email confirmation before a session exists', (await ev(`localStorage.getItem('joy.cloud.session.v1')`)) === null);
ok('sign-up reached /auth/v1/signup', mock.state.log.some((r) => r.path === '/auth/v1/signup' && r.method === 'POST'));

await fill('#acct-email', 'studio@example.com');
await fill('#acct-pw', 'secret123');
await click('#acct-submit');
await poll(`!!document.getElementById('acct-sync')`, 15000);
const signed = await ev(`({ signed: window.__joyCloud.signedIn, email: window.__joyCloud.session.user.email, session: !!localStorage.getItem('joy.cloud.session.v1'), text: document.getElementById('set-pane').textContent })`);
ok('signing in creates a real persisted session', signed.signed && signed.session && signed.email === 'studio@example.com', JSON.stringify({ signed: signed.signed, session: signed.session }));
ok('the signed-in pane shows the account email', /studio@example\.com/.test(signed.text));
await shot('p3_account_signed_in');

// expired session refreshes silently on reload
await ev(`(() => { const s = JSON.parse(localStorage.getItem('joy.cloud.session.v1')); s.expires_at = Date.now() - 1000; localStorage.setItem('joy.cloud.session.v1', JSON.stringify(s)); return true; })()`);
await send('Page.reload', { ignoreCache: true });
await poll(`!!document.getElementById('acct-sync')`, 30000);
ok('expired sessions refresh instead of signing the user out', mock.state.log.some((r) => r.path === '/auth/v1/token' && /grant_type=refresh_token/.test(r.query)) && (await ev(`window.__joyCloud.signedIn`)));

// ---------------------------------------------------------------- consent gate
const preConsent = await ev(`({ disabled: document.getElementById('acct-sync-now').disabled, syncChecked: document.getElementById('acct-sync').checked, previewsDisabled: document.getElementById('acct-previews').disabled })`);
ok('sync is off by default and the button is disabled', preConsent.disabled === true && preConsent.syncChecked === false && preConsent.previewsDisabled === true, JSON.stringify(preConsent));
ok('nothing is written to the project before consent', mock.state.rows.size === 0 && mock.state.objects.size === 0);

await click('#acct-sync');
await poll(`!document.getElementById('acct-sync-now').disabled`, 8000);
ok('turning sync on enables the sync action', await ev(`document.getElementById('acct-previews').disabled === false`));

const uid = mock.state.lastUid;
const themeNow = await ev(`document.documentElement.dataset.theme`);
await click('#acct-sync-now');
await until(() => mock.state.rows.size >= 3, 25000);
const keys = ['prefs', 'edits', 'presets'];
const rowFor = (k) => mock.state.rows.get(`${uid}|${k}`);
ok('first sync upserts prefs, edits and presets for this user only', keys.every((k) => rowFor(k)) && [...mock.state.rows.values()].every((r) => r.user_id === uid));
ok('prefs row carries the live theme, name and language', rowFor('prefs')?.value.theme === themeNow && rowFor('prefs')?.value.lang === 'en', JSON.stringify(rowFor('prefs')?.value));
ok('the user’s real local edit was pushed', !!rowFor('edits')?.value?.[localEditId]);
const restPosts = mock.state.log.filter((r) => r.path === '/rest/v1/workspace_state' && r.method === 'POST');
ok('every write carries the bearer token and apikey', restPosts.length > 0 && restPosts.every((r) => r.uid === uid && r.apikey));
ok('no previews uploaded before preview consent', mock.state.objects.size === 0);

// ---------------------------------------------------------------- pull remote changes
const later = new Date(Date.now() + 2000).toISOString();
mock.seedRow(uid, 'prefs', { theme: 'darkroom', name: 'Cloud Studio', lang: 'fr', bg: '#202020', custom: '#3b4048', wsChosen: false }, later);
mock.seedRow(uid, 'edits', { cloud_photo_1: { exposure: 0.5, contrast: 10 } }, later);
mock.seedRow(uid, 'presets', {
  categories: [{ id: 'cloudcat', name: 'Cloud', parent: null }],
  presets: [{ id: 'cloud_preset_1', name: 'Cloud Look', adj: { exposure: 0.2 }, source: 'user', category: 'cloudcat', favorite: false, created: 1 }],
  recent: ['cloud_preset_1'],
}, later);
await click('#acct-sync-now');
const pulled = await until(async () => (await ev(`document.documentElement.dataset.theme`)) === 'darkroom', 25000);
ok('remote theme is adopted', pulled);
ok('remote workspace name is adopted', (await ev(`localStorage.getItem('joy.wsname.v1')`)) === 'Cloud Studio');
ok('remote language is adopted', (await ev(`localStorage.getItem('joy.lang')`)) === 'fr');
const mergedEdits = await ev(`JSON.parse(localStorage.getItem('joy.edits.v1'))`);
ok('remote edits merge without erasing local edits', !!mergedEdits.cloud_photo_1 && !!mergedEdits[localEditId], Object.keys(mergedEdits).join(','));
const mergedPresets = await ev(`JSON.parse(localStorage.getItem('joy.presets.v2'))`);
ok('remote presets and categories merge in', mergedPresets.presets.some((p) => p.id === 'cloud_preset_1') && mergedPresets.categories.some((c) => c.id === 'cloudcat'));
await shot('p3_after_sync');

// return the interface to English through the real control
await ev(`location.hash = '#/settings/workspace'`);
await poll(`document.getElementById('set-lang')`);
await click('#set-lang');
await wait(300);
ok('the language control switches back to English', (await ev(`localStorage.getItem('joy.lang')`)) === 'en');
await ev(`location.hash = '#/settings/account'`);
await poll(`document.getElementById('acct-sync')`);

// ---------------------------------------------------------------- private preview uploads
await click('#acct-previews');
await poll(`document.getElementById('acct-previews').checked`);
await click('#acct-sync-now');
await until(() => mock.state.objects.size > 0, 30000);
const objs = [...mock.state.objects.values()];
ok('previews upload to the owner folder only', objs.length > 0 && objs.every((o) => o.uid === uid && o.path.startsWith(uid + '/')), JSON.stringify(objs.map((o) => o.path)));
ok('uploads are JPEGs under 2 MB, never originals or RAW', objs.every((o) => /\.jpg$/.test(o.path) && o.contentType === 'image/jpeg' && o.bytes > 0 && o.bytes < 2097152 && !/(cr3|cr2|nef|arw|dng|raf|orf|rw2|mix39a|IMG_)/i.test(o.path)), JSON.stringify(objs.map((o) => o.bytes)));

// ---------------------------------------------------------------- sign out keeps local work
await click('#acct-signout');
await poll(`document.getElementById('acct-email')`);
await ev(`location.hash = '#/library'`);
await poll(`document.querySelectorAll('#lib-grid .lib-loose').length >= 1`, 30000);
const afterOut = await ev(`({ session: localStorage.getItem('joy.cloud.session.v1'), edits: Object.keys(JSON.parse(localStorage.getItem('joy.edits.v1') || '{}')), photos: document.querySelectorAll('#lib-grid .lib-loose').length })`);
ok('signing out clears the session', afterOut.session === null);
ok('signing out never touches local edits or photos', afterOut.edits.includes(localEditId) && afterOut.edits.includes('cloud_photo_1') && afterOut.photos >= 1, JSON.stringify(afterOut.photos));
ok('sign-out reached the project with a bearer token', mock.state.log.some((r) => r.path === '/auth/v1/logout' && r.uid === uid));

// ---------------------------------------------------------------- password reset
await ev(`location.hash = '#/settings/account'`);
await poll(`document.getElementById('acct-forgot')`);
await click('#acct-forgot');
await poll(`document.getElementById('acct-reset-send')`);
await fill('#acct-email', 'studio@example.com');
await click('#acct-reset-send');
await poll(`/reset link sent/i.test(document.getElementById('acct-status').textContent)`, 15000);
ok('password reset uses the project recover endpoint', mock.state.log.some((r) => r.path === '/auth/v1/recover' && r.method === 'POST'));

// ---------------------------------------------------------------- remove connection + mobile
await click('#acct-remove');
await poll(`document.getElementById('acct-url')`);
ok('removing the connection forgets only cloud credentials', (await ev(`localStorage.getItem('joy.cloud.config.v1')`)) === null && (await ev(`Object.keys(JSON.parse(localStorage.getItem('joy.edits.v1'))).length`)) >= 2);

await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await ev(`location.hash = '#/settings/account'`);
await poll(`document.getElementById('acct-url')`);
await wait(400);
const mobile = await ev(`({ sw: document.documentElement.scrollWidth, iw: innerWidth, url: !!document.getElementById('acct-url'), key: !!document.getElementById('acct-key') })`);
ok('account setup fits a 390 px phone without horizontal overflow', mobile.sw <= 390 && mobile.url && mobile.key, JSON.stringify(mobile));
await shot('p3_mobile_account');

// ---------------------------------------------------------------- schema contract
const sql = fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
ok('schema enables row level security', /alter table public\.workspace_state enable row level security/i.test(sql));
ok('schema scopes rows to auth.uid() for select/insert/update/delete', (sql.match(/auth\.uid\(\) = user_id/g) || []).length >= 4);
ok('schema keeps the preview bucket private and owner-scoped', /values \('previews', 'previews', false/i.test(sql) && /storage\.foldername\(name\)\)\[1\] = auth\.uid\(\)::text/.test(sql));
ok('schema documents the public-key rule', /service_role/i.test(sql) && /anon/i.test(sql));

ok('no console errors', errors.filter((e) => !/favicon|net::ERR_|Failed to load resource/i.test(e)).length === 0, errors.slice(0, 5).join(' | '));
console.log(`\n${pass} passed, ${fails.length} failed`);
await bsend('Target.disposeBrowserContext', { browserContextId: ctx });
await mock.close();
process.exit(fails.length ? 1 : 0);
