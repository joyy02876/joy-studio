/* JOY STUDIO — Smart Sort (v58)
   Interactive, approval-gated culling workflow. Originals are never touched
   until the user explicitly approves the final operation. */
import { t, getLang } from './i18n.js?v=59';
import {
  isSupported, importFile, failedImportRecord, canUseFs, walkProject,
  ensurePermission, verifyCopy, ssAll, ssGet, ssPut, ssDel,
} from './library.js?v=59';
import {
  analyzeLocal, analyzeRemote, buildSimilarityGroups, preferredMember,
} from './smartsort-engine.js?v=59';

const LS_ACTIVE = 'joy.smartsort.active.v1';
const LS_PROVIDER = 'joy.smartsort.provider.v1';
const SS_KEY = 'joy.smartsort.key';
const RAW_EXT = new Set(['cr2', 'cr3', 'nef', 'arw', 'dng', 'raf', 'rw2', 'orf', 'srw', 'pef', 'nrw', '3fr', 'erf', 'iiq', 'rwl']);
const JPG_EXT = new Set(['jpg', 'jpeg']);
const CLS_ORDER = { green: 0, yellow: 1, uncertain: 2, red: 3, unclassified: 4, none: 5, failed: 6 };
const T = (k, v) => t(k, v);

const ss = {
  el: null, bridge: null, active: false, inited: false,
  session: null, images: [], folders: [],
  view: { type: 'all', id: null },
  search: '', sort: 'time', filter: 'all',
  sel: new Set(), focusId: null,
  mode: 'grid',
  compare: { groupId: null, focusIdx: 0, zoom: 1, full: false },
  approval: null,
  modal: null,
  provider: { mode: 'local', endpoint: '', key: '' },
  analysisRunning: false, cancelFlag: false,
  importJob: null, importCancel: false,
  thumbIO: null, thumbUrls: new Map(), previewUrls: new Map(),
  liveFiles: new Map(),
  dest: null, destName: '', conflictPolicy: 'rename', opType: 'copy',
  plan: null,
  toastTimer: 0,
  approvalCancel: false,
};

/* ------------------------------------------------------------------ utils ---- */
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function clone(v) { return JSON.parse(JSON.stringify(v ?? null)); }
function uid(prefix) { return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`; }
function yieldFrame() { return new Promise((r) => setTimeout(r, 0)); }
function extOf(name) { const m = /\.([^.]+)$/.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; }
function stemOf(name) { return String(name || '').replace(/\.[^.]+$/, ''); }
function dirOf(path) { const s = String(path || ''); const i = s.lastIndexOf('/'); return i >= 0 ? s.slice(0, i + 1) : ''; }
function loc() { return getLang() === 'fr' ? 'fr-FR' : 'en-US'; }
function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1048576) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)} KB`;
  if (v < 1073741824) return `${(v / 1048576).toFixed(1)} MB`;
  return `${(v / 1073741824).toFixed(2)} GB`;
}
function fmtDate(ms) {
  if (!ms || !Number.isFinite(+ms)) return '';
  try { return new Date(+ms).toLocaleString(loc(), { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
}
function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
function toast(msg) {
  if (ss.bridge?.toast) { try { ss.bridge.toast(msg); return; } catch { /* fall through */ } }
  const el = ss.el?.querySelector('#ss-toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(ss.toastTimer);
  ss.toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}
function imgById(id) { return ss.images.find((i) => i.id === id) || null; }
function folderById(id) { return ss.folders.find((f) => f.id === id) || null; }

/* -------------------------------------------------------------- persistence ---- */
function loadProvider() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_PROVIDER) || '{}');
    ss.provider.mode = raw.mode === 'remote' && raw.endpoint ? 'remote' : 'local';
    ss.provider.endpoint = raw.endpoint || '';
  } catch { ss.provider.mode = 'local'; ss.provider.endpoint = ''; }
  try { ss.provider.key = sessionStorage.getItem(SS_KEY) || ''; } catch { ss.provider.key = ''; }
}
function saveProvider() {
  try {
    localStorage.setItem(LS_PROVIDER, JSON.stringify({ mode: ss.provider.mode, endpoint: ss.provider.endpoint }));
    if (ss.provider.key) sessionStorage.setItem(SS_KEY, ss.provider.key); else sessionStorage.removeItem(SS_KEY);
  } catch { /* storage unavailable */ }
}
async function saveSession() {
  if (!ss.session) return;
  try { await ssPut('smartSessions', ss.session); } catch (err) { console.warn('Smart Sort: session save failed', err); }
}
function plainImage(img) {
  return (img && (img._dirHandle || img._fileHandle)) ? { ...img, _dirHandle: null, _fileHandle: null } : img;
}
async function saveTx(txn) {
  try { await ssPut('smartTx', txn); return true; } catch {
    try { const plain = { ...txn, destHandle: null }; await ssPut('smartTx', plain); return false; } catch (err) { console.warn('Smart Sort: transaction save failed', err); return false; }
  }
}
async function syncFoldersStore() {
  if (!ss.session) return;
  try {
    const all = await ssAll('smartFolders');
    for (const f of all) if (f.importSessionId === ss.session.id) await ssDel('smartFolders', f.id);
    for (const f of ss.folders) await ssPut('smartFolders', f);
  } catch (err) { console.warn('Smart Sort: folder sync failed', err); }
}
function revokeUrls() {
  for (const u of ss.thumbUrls.values()) { try { URL.revokeObjectURL(u); } catch { /* ignore */ } }
  for (const u of ss.previewUrls.values()) { try { URL.revokeObjectURL(u); } catch { /* ignore */ } }
  ss.thumbUrls.clear(); ss.previewUrls.clear();
}

/* ------------------------------------------------------------------ folders ---- */
function isPendingSuggestion(f) { return !!f && !!f.isAISuggested && !f.accepted && !f.rejected; }
function isConfirmedFolder(f) { return !!f && (!f.isAISuggested || !!f.accepted); }
function folderPath(id) {
  const out = [];
  let cur = folderById(id);
  const seen = new Set();
  while (cur && !seen.has(cur.id)) { seen.add(cur.id); out.unshift(cur); cur = cur.parentFolderId ? folderById(cur.parentFolderId) : null; }
  return out;
}
function folderNames(id) { return folderPath(id).map((f) => f.name); }
function subtreeIds(id) {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of ss.folders) if (f.parentFolderId && out.has(f.parentFolderId) && !out.has(f.id)) { out.add(f.id); grew = true; }
  }
  return out;
}
function rootFolders(confirmed) {
  const list = ss.folders.filter((f) => (confirmed ? isConfirmedFolder(f) : isPendingSuggestion(f)));
  const ids = new Set(list.map((f) => f.id));
  return list.filter((f) => !f.parentFolderId || !ids.has(f.parentFolderId)).sort((a, b) => a.name.localeCompare(b.name, loc(), { numeric: true }));
}
function childFolders(pid, confirmed) {
  return ss.folders.filter((f) => f.parentFolderId === pid && (confirmed ? isConfirmedFolder(f) : isPendingSuggestion(f))).sort((a, b) => a.name.localeCompare(b.name, loc(), { numeric: true }));
}

/* ------------------------------------------------------------------- shots ---- */
function primaryOf(img) {
  if (img?.primaryId) { const p = imgById(img.primaryId); if (p) return p; }
  return img;
}
function effClass(img) {
  if (!img) return 'none';
  if (img.manualClassification === 'unclassified') return 'unclassified';
  if (img.manualClassification) return img.manualClassification;
  if (img.analysisStatus === 'failed') return 'failed';
  if (img.analysis?.classification) return img.analysis.classification;
  return 'none';
}
function confirmedFolderOf(shot) {
  const id = shot.primary.folderId;
  const f = id ? folderById(id) : null;
  return (f && isConfirmedFolder(f)) ? id : null;
}
function pendingFolderOf(shot) {
  const id = shot.primary.proposedFolderId;
  const f = id ? folderById(id) : null;
  return isPendingSuggestion(f) ? f : null;
}
function captureTime(img) {
  const m = img?.metadata || {};
  return m.captureTime || 0;
}
function sortShotsFn(mode) {
  return (a, b) => {
    if (mode === 'name') return a.primary.originalFilename.localeCompare(b.primary.originalFilename, loc(), { numeric: true });
    if (mode === 'class') {
      const ca = CLS_ORDER[effClass(a.primary)] ?? 9;
      const cb = CLS_ORDER[effClass(b.primary)] ?? 9;
      if (ca !== cb) return ca - cb;
      return (b.primary.analysis?.confidence || 0) - (a.primary.analysis?.confidence || 0);
    }
    if (mode === 'confidence') return (b.primary.analysis?.confidence || -1) - (a.primary.analysis?.confidence || -1);
    const ta = captureTime(a.primary); const tb = captureTime(b.primary);
    if (ta !== tb) { if (!ta) return 1; if (!tb) return -1; return ta - tb; }
    return a.primary.originalFilename.localeCompare(b.primary.originalFilename, loc(), { numeric: true });
  };
}
function allShots() {
  const mem = new Map();
  for (const img of ss.images) {
    if (img.primaryId) { if (!mem.has(img.primaryId)) mem.set(img.primaryId, []); mem.get(img.primaryId).push(img); }
  }
  const out = [];
  for (const img of ss.images) if (!img.primaryId) out.push({ id: img.id, primary: img, members: [img, ...(mem.get(img.id) || [])], pair: !!img.rawJpegPairId });
  return out;
}
function shots() { return allShots().sort(sortShotsFn(ss.sort)); }
function shotByPrimary(id) {
  const p = imgById(id);
  if (!p) return null;
  const prim = primaryOf(p);
  return { id: prim.id, primary: prim, members: [prim, ...ss.images.filter((m) => m.primaryId === prim.id)], pair: !!prim.rawJpegPairId };
}
function groupMembers(gid) {
  if (!gid) return [];
  return allShots().filter((s) => s.primary.similarityGroupId === gid).sort(sortShotsFn('time'));
}
function similarityActive(s) { return !!s.primary.similarityGroupId && !s.primary.noSimGroup && groupMembers(s.primary.similarityGroupId).length >= 2; }
function preferredOfGroup(gid) {
  const members = groupMembers(gid);
  if (members.length < 2) return null;
  return preferredMember(members.map((m) => ({ id: m.id, analysis: m.primary.analysis, effectiveness: effClass(m.primary), manual: !!m.primary.manualClassification })));
}

function visibleShots() {
  let list = shots();
  const v = ss.view;
  if (v.type === 'unsorted') list = list.filter((s) => !confirmedFolderOf(s) && !pendingFolderOf(s));
  else if (v.type === 'cls') list = list.filter((s) => effClass(s.primary) === v.id);
  else if (v.type === 'similar') list = list.filter(similarityActive);
  else if (v.type === 'folder') { const sub = subtreeIds(v.id); list = list.filter((s) => { const fid = confirmedFolderOf(s); return !!fid && sub.has(fid); }); }
  else if (v.type === 'sug') { const sub = subtreeIds(v.id); list = list.filter((s) => { const f = pendingFolderOf(s); return !!f && sub.has(f.id); }); }
  if (ss.filter && ss.filter !== 'all') {
    list = list.filter((s) => {
      const c = effClass(s.primary);
      if (ss.filter === 'unclassified') return c === 'unclassified' || c === 'none' || c === 'failed';
      if (ss.filter === 'pairs') return s.pair;
      return c === ss.filter;
    });
  }
  const q = ss.search.trim().toLowerCase();
  if (q) {
    list = list.filter((s) => s.primary.originalFilename.toLowerCase().includes(q)
      || s.members.some((m) => m.originalFilename.toLowerCase().includes(q))
      || String(s.primary.analysis?.genre || '').toLowerCase().includes(q));
  }
  return list;
}
function viewTitle() {
  const v = ss.view;
  if (v.type === 'all') return T('ss.nav.all');
  if (v.type === 'unsorted') return T('ss.nav.unsorted');
  if (v.type === 'cls') return CLS_LABEL_KEY[v.id] ? T(CLS_LABEL_KEY[v.id]) : T('ss.nav.' + v.id);
  if (v.type === 'similar') return T('ss.nav.similar');
  if (v.type === 'folder') return folderNames(v.id).join(' / ') || T('ss.nav.all');
  if (v.type === 'sug') { const f = folderById(v.id); return `${T('ss.side.suggested')} · ${folderNames(v.id).join(' / ') || f?.name || ''}`; }
  return T('ss.nav.all');
}
const CLS_LABEL_KEY = {
  green: 'ss.cls.green', yellow: 'ss.cls.yellow', red: 'ss.cls.red',
  uncertain: 'ss.cls.uncertain', unclassified: 'ss.cls.unclassified', none: 'ss.cls.none', failed: 'ss.cls.failed',
};
const CLS_ICON = { green: '✓', yellow: '!', red: '✕', uncertain: '?', unclassified: '–', none: '·', failed: '!' };
function clsBadge(cls, extra = '') {
  return `<span class="ss-badge ss-b-${esc(cls)} ${extra}" data-ss-cls="${esc(cls)}"><span class="ss-badge-ic" aria-hidden="true">${CLS_ICON[cls] || '·'}</span><span class="ss-badge-tx">${esc(T(CLS_LABEL_KEY[cls] || 'ss.cls.none'))}</span></span>`;
}

/* ----------------------------------------------------------------- history ---- */
function decisionSnap(img) {
  return {
    folderId: img.folderId || null,
    proposedFolderId: img.proposedFolderId || null,
    manualClassification: img.manualClassification || null,
    selectedForApproval: !!img.selectedForApproval,
    noSimGroup: !!img.noSimGroup,
    keepAll: !!img.keepAll,
  };
}
function sameSnap(a, b) {
  return a.folderId === b.folderId && a.proposedFolderId === b.proposedFolderId && a.manualClassification === b.manualClassification
    && a.selectedForApproval === b.selectedForApproval && a.noSimGroup === b.noSimGroup && a.keepAll === b.keepAll;
}
function imageIdsOfShots(list) { return list.flatMap((s) => s.members.map((m) => m.id)); }
async function applyOp(label, mutate, imageIdsHint) {
  const beforeFolders = clone(ss.folders);
  const hint = imageIdsHint || null;
  const before = hint ? new Map(hint.map((id) => [id, decisionSnap(imgById(id) || {})])) : null;
  await mutate();
  const delta = { label, foldersBefore: beforeFolders, foldersAfter: clone(ss.folders), images: [] };
  let ids;
  if (hint) ids = hint;
  else {
    // diff all images against a fresh capture is impossible after mutation; use touched ids passed via mutate result
    ids = [];
  }
  for (const id of ids) { const img = imgById(id); if (!img) continue; const b = before?.get(id); const a = decisionSnap(img); if (b && !sameSnap(b, a)) delta.images.push({ id, before: b, after: a }); }
  const foldersChanged = JSON.stringify(beforeFolders) !== JSON.stringify(delta.foldersAfter);
  if (!delta.images.length && !foldersChanged) return false;
  ss.session.undoStack = ss.session.undoStack || [];
  ss.session.undoStack.push(delta);
  if (ss.session.undoStack.length > 80) ss.session.undoStack.shift();
  ss.session.redoStack = [];
  await saveSession();
  if (foldersChanged) await syncFoldersStore();
  await Promise.all(delta.images.map((d) => { const img = imgById(d.id); return img ? ssPut('smartImages', plainImage(img)) : null; }));
  return true;
}
/* Like applyOp but snapshots every image — used for bulk/structural operations. */
async function applyOpAll(label, mutate) {
  const beforeFolders = clone(ss.folders);
  const before = new Map(ss.images.map((img) => [img.id, decisionSnap(img)]));
  await mutate();
  const delta = { label, foldersBefore: beforeFolders, foldersAfter: clone(ss.folders), images: [] };
  for (const img of ss.images) {
    const b = before.get(img.id); const a = decisionSnap(img);
    if (b && !sameSnap(b, a)) delta.images.push({ id: img.id, before: b, after: a });
  }
  const foldersChanged = JSON.stringify(beforeFolders) !== JSON.stringify(delta.foldersAfter);
  if (!delta.images.length && !foldersChanged) return false;
  ss.session.undoStack = ss.session.undoStack || [];
  ss.session.undoStack.push(delta);
  if (ss.session.undoStack.length > 80) ss.session.undoStack.shift();
  ss.session.redoStack = [];
  await saveSession();
  if (foldersChanged) await syncFoldersStore();
  await Promise.all(delta.images.map((d) => { const img = imgById(d.id); return img ? ssPut('smartImages', plainImage(img)) : null; }));
  return true;
}
async function applyDelta(d, side) {
  ss.folders = clone(side === 'before' ? d.foldersBefore : d.foldersAfter);
  const touched = [];
  for (const item of d.images) { const img = imgById(item.id); if (img) { Object.assign(img, item[side]); touched.push(img); } }
  await syncFoldersStore();
  await Promise.all(touched.map((img) => ssPut('smartImages', plainImage(img))));
  await recomputeSimilarity();
  pruneSelection();
  return touched;
}
async function undo() {
  const st = ss.session?.undoStack;
  if (!st || !st.length) { toast(T('ss.toast.nothingUndo')); return; }
  const d = st.pop();
  ss.session.redoStack = ss.session.redoStack || [];
  ss.session.redoStack.push(d);
  await applyDelta(d, 'before');
  await saveSession();
  renderAll();
  toast(T('ss.toast.undo', { label: T(d.label) }));
}
async function redo() {
  const st = ss.session?.redoStack;
  if (!st || !st.length) { toast(T('ss.toast.nothingRedo')); return; }
  const d = st.pop();
  ss.session.undoStack = ss.session.undoStack || [];
  ss.session.undoStack.push(d);
  await applyDelta(d, 'after');
  await saveSession();
  renderAll();
  toast(T('ss.toast.redo', { label: T(d.label) }));
}

/* ------------------------------------------------------------- similarity ---- */
async function recomputeSimilarity() {
  const list = allShots();
  const shotsIn = list.map((s) => {
    const p = s.primary;
    return {
      id: p.id,
      hash: p.analysis?.hash || p.analysis?.metrics?.hash || '',
      aspect: p.analysis?.aspect || (p.metadata?.width && p.metadata?.height ? p.metadata.width / p.metadata.height : 0),
      time: captureTime(p) || 0,
      noSimGroup: !!p.noSimGroup,
    };
  }).filter((s) => s.hash || s.noSimGroup);
  const { groups, groupOf } = buildSimilarityGroups(shotsIn);
  const changed = [];
  for (const s of list) {
    const p = s.primary;
    const gid = groupOf.get(p.id) || null;
    if ((p.similarityGroupId || null) !== gid) { p.similarityGroupId = gid; changed.push(p); }
  }
  if (changed.length) await Promise.all(changed.map((p) => ssPut('smartImages', plainImage(p))));
  return groups;
}
function pruneSelection() {
  const valid = new Set(ss.images.map((i) => i.id));
  for (const id of [...ss.sel]) if (!valid.has(id)) ss.sel.delete(id);
  if (ss.focusId && !imgById(ss.focusId)?.analysis && !imgById(ss.focusId)) ss.focusId = null;
}

/* ------------------------------------------------------------------ import ---- */
function makeSession(sourceLabel, sourceKind) {
  return {
    id: uid('ss'),
    name: sourceLabel || T('ss.session.defaultName'),
    sourceLabel: sourceLabel || T('ss.session.filesLabel'),
    sourceKind: sourceKind || 'files',
    sourceLocation: sourceLabel || T('ss.session.filesLabel'),
    createdAt: Date.now(),
    status: 'active',
    imageCount: 0,
    analysisProgress: { done: 0, total: 0, failed: 0 },
    analysis: { status: 'idle', done: 0, total: 0, failed: 0, provider: 'local' },
    undoStack: [],
    redoStack: [],
    importIssues: [],
    suggestionsGenres: '',
  };
}
async function ensureSession(label, kind) {
  if (!ss.session) {
    ss.session = makeSession(label, kind);
    ss.images = []; ss.folders = [];
    ss.view = { type: 'all', id: null };
    ss.sel = new Set(); ss.focusId = null; ss.mode = 'grid';
    try { localStorage.setItem(LS_ACTIVE, ss.session.id); } catch { /* ignore */ }
    await saveSession();
  }
}
function pairUp(allImages) {
  for (const img of allImages) { delete img.rawJpegPairId; delete img.primaryId; delete img.isPrimary; }
  const groups = new Map();
  for (const img of allImages) {
    const ext = extOf(img.originalFilename);
    const kind = RAW_EXT.has(ext) ? 'raw' : (JPG_EXT.has(ext) ? 'jpg' : null);
    if (!kind) continue;
    const key = dirOf(img.sourceLocation || img.originalFilename).toLowerCase() + '|' + stemOf(img.originalFilename).toLowerCase();
    if (!groups.has(key)) groups.set(key, { raw: [], jpg: [] });
    groups.get(key)[kind].push(img);
  }
  const pairs = [];
  for (const [key, g] of groups) {
    if (!g.raw.length || !g.jpg.length) continue;
    const raw = g.raw[0]; const jpg = g.jpg[0];
    const pid = `pair_${fnv(key)}`;
    raw.rawJpegPairId = pid; jpg.rawJpegPairId = pid;
    raw.primaryId = jpg.id; raw.isPrimary = false;
    jpg.isPrimary = true;
    pairs.push({ id: pid, primaryId: jpg.id, memberIds: [jpg.id, raw.id], rawId: raw.id, jpgId: jpg.id });
  }
  return pairs;
}
function newSmartImage({ id, sessionId, file, rec, sourceLocation, sourceKind, handleAvailable, hasHandle, dirHandle, fileHandle }) {
  const meta = rec.meta || {};
  const now = Date.now();
  const lastMod = file?.lastModified || 0;
  const takenExif = meta.takenExif || 0;
  const captureTime = takenExif || lastMod || 0;
  const timeSource = takenExif ? 'exif' : (lastMod ? 'file-modified' : 'unknown');
  const ext = extOf(file?.name || '');
  return {
    id,
    importSessionId: sessionId,
    originalFilename: file?.name || rec.originalName || 'photo',
    sourceLocation: sourceLocation || file?.name || 'photo',
    sourceKind: sourceKind || 'files',
    fileType: RAW_EXT.has(ext) ? 'raw' : (JPG_EXT.has(ext) ? 'jpeg' : (ext || 'file')),
    fileSize: file?.size || rec.size || 0,
    raw: RAW_EXT.has(ext),
    metadata: {
      width: meta.width || 0,
      height: meta.height || 0,
      camera: meta.camera || '',
      lens: meta.lens || '',
      takenExif,
      captureTime,
      timeSource,
      previewFrom: meta.previewFrom || '',
      lastModified: lastMod,
    },
    rawJpegPairId: null,
    primaryId: null,
    isPrimary: true,
    previewReference: { store: 'smartPreviews', key: id },
    analysisStatus: 'queued',
    analysisError: '',
    analysis: null,
    handleAvailable: !!handleAvailable,
    originalStored: !!rec.original,
    folderId: null,
    proposedFolderId: null,
    manualClassification: null,
    selectedForApproval: false,
    noSimGroup: false,
    keepAll: false,
    similarityGroupId: null,
    approvedAt: 0,
    approvalTx: null,
    catalogId: null,
    createdAt: now,
    updatedAt: now,
    _dirHandle: dirHandle || null,
    _fileHandle: fileHandle || null,
  };
}
async function addImportedFile(file, opts) {
  const session = ss.session;
  const id = 'ssi_' + fnv(`${session.id}|${opts.sourceLocation}|${file.size}|${file.lastModified}`) + '_' + Math.random().toString(36).slice(2, 6);
  let rec = null;
  let issue = null;
  if (!isSupported(file)) {
    issue = { name: file.name, reason: 'unsupported', size: file.size };
    return { issue };
  }
  try { rec = await importFile(file, { id, keepOriginal: true, path: opts.sourceLocation, srcName: session.sourceLabel }); }
  catch (err) {
    if (err?.kind === 'unsupported' || err?.kind === 'too-big') { issue = { name: file.name, reason: err.kind, size: file.size }; return { issue }; }
    // Keep the file in the session with a failed preview so the user sees it and nothing is silent.
    try {
      rec = failedImportRecord(file, err, { id, path: opts.sourceLocation, srcName: session.sourceLabel, keepOriginal: true });
      issue = { name: file.name, reason: err?.kind || 'decode', size: file.size, kept: true };
    } catch {
      issue = { name: file.name, reason: err?.kind || 'decode', size: file.size };
      return { issue };
    }
  }
  const recId = rec?.meta?.id || id;
  const image = newSmartImage({
    id: recId, sessionId: session.id, file, rec, sourceLocation: opts.sourceLocation, sourceKind: opts.sourceKind,
    handleAvailable: !!opts.dirHandle, dirHandle: opts.dirHandle, fileHandle: opts.fileHandle,
  });
  if (!rec.preview) {
    image.analysisStatus = 'failed';
    image.analysisError = 'preview';
    image.analysis = null;
  }
  try {
    await ssPut('smartPreviews', { id: recId, preview: rec.preview || null, thumb: rec.thumb || null, original: rec.original || null });
  } catch (err) {
    // Quota: keep previews, skip storing original bytes (path/name access only when supported).
    try { await ssPut('smartPreviews', { id: recId, preview: rec.preview || null, thumb: rec.thumb || null, original: null }); } catch { /* ignore */ }
    image.originalStored = false;
  }
  try { await ssPut('smartImages', plainImage(image)); } catch (err) { console.warn('Smart Sort: image save failed', err); }
  ss.images.push(image);
  if (opts.fileHandle && opts.dirHandle) { ss.liveFiles.set(recId, file); try { await ssPut('smartSources', { id: recId, handle: opts.fileHandle, dir: opts.dirHandle }); } catch { /* handle not persistable */ } }
  else if (file) ss.liveFiles.set(recId, file);
  return { image, issue };
}
/* Import from a picked folder via File System Access API (keeps real source handles). */
async function importFsDirectory(rootHandle, label) {
  await ensureSession(label, 'fs-folder');
  ss.importJob = { label: T('ss.imp.adding', { name: label }), done: 0, total: 0 };
  ss.importCancel = false;
  renderAll();
  let issues = [];
  const walked = await walkProject(rootHandle, { max: 3000, depth: 8 });
  ss.importJob.total = walked.length;
  renderAll();
  const newOnes = [];
  for (const item of walked) {
    if (ss.importCancel) { issues.push({ name: '', reason: 'cancelled', size: 0 }); break; }
    const rel = `${label}/${item.path}`;
    ss.importJob.label = item.path;
    updateImportProgress();
    const res = await addImportedFile(item.file, { sourceLocation: rel, sourceKind: 'fs-folder', dirHandle: item.dir, fileHandle: item.handle });
    if (res.image) newOnes.push(res.image);
    if (res.issue) issues.push(res.issue);
    ss.importJob.done += 1;
    updateImportProgress();
    await yieldFrame();
  }
  await finishImport(newOnes, issues);
}
/* Import from an <input> selection (files or webkitdirectory). */
async function importFileList(fileList, label, kind) {
  const files = Array.from(fileList || []);
  await ensureSession(label, kind);
  ss.importJob = { label: T('ss.imp.adding', { name: label || '' }), done: 0, total: files.length };
  ss.importCancel = false;
  renderAll();
  const issues = [];
  const newOnes = [];
  for (const file of files) {
    if (ss.importCancel) { issues.push({ name: '', reason: 'cancelled', size: 0 }); break; }
    const rel = (kind === 'folder-input' && file.webkitRelativePath) ? file.webkitRelativePath : file.name;
    const sourceLocation = kind === 'folder-input' && !file.webkitRelativePath ? `${label}/${file.name}` : rel;
    ss.importJob.label = file.name;
    updateImportProgress();
    const res = await addImportedFile(file, { sourceLocation, sourceKind: kind });
    if (res.image) newOnes.push(res.image);
    if (res.issue) issues.push(res.issue);
    ss.importJob.done += 1;
    updateImportProgress();
    await yieldFrame();
  }
  await finishImport(newOnes, issues);
}
async function finishImport(newOnes, issues) {
  const session = ss.session;
  if (newOnes.length) {
    pairUp(ss.images);
    await Promise.all(ss.images.filter((i) => i.rawJpegPairId).map((i) => ssPut('smartImages', plainImage(i))));
  }
  session.imageCount = ss.images.length;
  session.status = 'active';
  const realIssues = issues.filter((i) => i.reason !== 'cancelled');
  if (realIssues.length) {
    session.importIssues = [...(session.importIssues || []), ...realIssues.map((i) => ({ ...i, at: Date.now() }))].slice(-200);
  }
  // New images are selected for approval? No — default excluded until chosen/analyzed; keep explicit.
  ss.importJob = null;
  await saveSession();
  ss.view = { type: 'all', id: null };
  ss.mode = 'grid';
  renderAll();
  const cancelled = issues.some((i) => i.reason === 'cancelled');
  toast(cancelled ? T('ss.toast.importCancelled', { n: newOnes.length }) : T('ss.toast.imported', { n: newOnes.length }));
  if (realIssues.length) openModal({ type: 'issues', issues: realIssues });
}
function updateImportProgress() {
  const el = ss.el?.querySelector('#ss-import-progress');
  if (!el || !ss.importJob) return;
  const j = ss.importJob;
  el.hidden = false;
  el.querySelector('.ss-imp-label').textContent = j.label || '';
  el.querySelector('.ss-imp-count').textContent = `${j.done} / ${j.total}`;
  const bar = el.querySelector('.ss-bar i');
  if (bar) bar.style.width = `${j.total ? Math.min(100, Math.round((j.done / j.total) * 100)) : 0}%`;
}

/* ---------------------------------------------------------------- analysis ---- */
function counts() {
  const list = allShots();
  let analyzed = 0; let failed = 0; let done = 0;
  for (const s of list) {
    const p = s.primary;
    if (p.analysis) analyzed++;
    if (p.analysisStatus === 'failed') failed++;
    if (p.analysis || p.analysisStatus === 'failed') done++;
  }
  return { total: list.length, done, analyzed, failed };
}
function analysisUi() {
  const c = counts();
  const a = ss.session?.analysis || {};
  const running = ss.analysisRunning;
  const status = running ? 'running' : (a.status || 'idle');
  return { c, a, running, status, analyzed: c.analyzed, failed: c.failed, total: c.total, done: c.done };
}
function analyzeButtonHtml() {
  if (ss.mode === 'approval') return '';
  const u = analysisUi();
  const pending = u.total - u.done;
  if (u.running) return `<button class="tbtn ss-btn-danger" id="ss-analyze" data-ss-act="cancel-analysis">${esc(T('ss.cancelAnalysis'))}</button>`;
  if (!u.total) return `<button class="tbtn" id="ss-analyze" disabled>${esc(T('ss.analyze'))}</button>`;
  if (pending > 0) {
    const label = u.a.status === 'cancelled' || u.a.status === 'paused' ? T('ss.resumeAnalysis', { n: pending }) : T('ss.analyzePending', { n: pending });
    return `<button class="tbtn primary" id="ss-analyze" data-ss-act="analyze">${esc(label)}</button>`;
  }
  return `<button class="tbtn" id="ss-analyze" data-ss-act="analyze">${esc(T('ss.reanalyze'))}</button>`;
}
function refreshProgressDom() {
  const but = ss.el?.querySelector('#ss-analyze');
  if (but) { const tmp = document.createElement('div'); tmp.innerHTML = analyzeButtonHtml(); const next = tmp.firstElementChild; if (next) but.replaceWith(next); }
  const card = ss.el?.querySelector('#ss-progress');
  if (card) card.outerHTML = progressCardHtml();
  const top = ss.el?.querySelector('.ss-top-actions'); // selection-specific buttons do not depend on analysis
  void top;
}
function progressCardHtml() {
  const u = analysisUi();
  let label;
  if (u.running) label = T('ss.analyzingN', { done: u.a.done || 0, total: u.a.total || u.total });
  else if (u.a.status === 'cancelled' || u.a.status === 'paused') label = T('ss.analyzeCancelled', { done: u.analyzed || 0 });
  else if (u.a.status === 'failed') label = T('ss.analyzeFailed');
  else if (u.analyzed > 0 && u.done >= u.total) label = T('ss.analyzeDone', { n: u.analyzed });
  else if (u.a.status === 'idle' || !u.total) label = T('ss.side.notAnalyzed');
  else label = T('ss.side.progress', { done: u.done, total: u.total });
  const pct = u.a.total ? Math.round((u.a.done || 0) / u.a.total * 100) : (u.total && !u.running ? 100 : 0);
  const prov = ss.provider.mode === 'remote' && ss.provider.endpoint ? 'remote' : 'local';
  return `<section class="ss-progress-card" id="ss-progress">
    <div class="ss-side-h">${esc(T('ss.side.analysis'))}</div>
    <div class="ss-progress-line">${esc(label)}</div>
    <div class="ss-bar"><i style="width:${u.running ? pct : (u.analyzed ? Math.round(u.done / Math.max(1, u.total) * 100) : 0)}%"></i></div>
    <div class="ss-progress-meta"><span>${esc(prov === 'remote' ? T('ss.side.providerRemote') : T('ss.side.providerLocal'))}</span>
      <button class="ss-link" data-ss-act="open-settings">${esc(T('ss.side.settings'))}</button></div>
    ${u.failed ? `<div class="ss-progress-warn">${esc(T('ss.side.failedN', { n: u.failed }))}</div>` : ''}
  </section>`;
}
async function startAnalysis() {
  if (ss.analysisRunning || !ss.session) return;
  // Failed items with a preview are retried; preview-less failures stay failed.
  let pending = allShots().filter((s) => s.primary.analysisStatus !== 'done' && s.primary.analysisStatus !== 'analyzing');
  if (!pending.length) { toast(T('ss.toast.nothingAnalyze')); return; }
  const retryable = [];
  for (const s of pending) {
    if (s.primary.analysisStatus === 'failed') {
      const pre = await ssGet('smartPreviews', s.primary.id);
      if (!pre?.preview) continue;
      s.primary.analysisStatus = 'queued';
    }
    retryable.push(s);
  }
  pending = retryable;
  if (!pending.length) { toast(T('ss.toast.nothingAnalyze')); return; }
  ss.analysisRunning = true; ss.cancelFlag = false;
  const session = ss.session;
  session.analysis = { ...(session.analysis || {}), status: 'running', provider: (ss.provider.mode === 'remote' && ss.provider.endpoint) ? 'remote' : 'local', total: pending.length, done: 0, failed: 0, error: '' };
  renderAll();
  let done = 0; let failed = 0; let lastErr = '';
  for (const shot of pending) {
    if (ss.cancelFlag || ss.session?.id !== session.id) break;
    const p = shot.primary;
    p.analysisStatus = 'analyzing';
    p.analysisError = '';
    refreshProgressDom();
    refreshCardState(p.id);
    await yieldFrame();
    const pre = await ssGet('smartPreviews', p.id);
    if (!pre?.preview) {
      p.analysisStatus = 'failed'; p.analysisError = 'preview'; failed++; done++;
      await ssPut('smartImages', plainImage(p)); refreshProgressDom(); refreshCardState(p.id); continue;
    }
    try {
      let analysis;
      if (ss.provider.mode === 'remote' && ss.provider.endpoint) {
        analysis = await analyzeRemote(pre.preview, p.metadata, { endpoint: ss.provider.endpoint, key: ss.provider.key });
      } else {
        analysis = await analyzeLocal(pre.preview, p.metadata);
      }
      p.analysis = analysis; p.analysisStatus = 'done'; p.analysisError = '';
    } catch (err) {
      p.analysisStatus = 'failed';
      p.analysis = null;
      lastErr = err?.kind === 'remote-http' ? `remote-http:${err.status || ''}` : (err?.kind || err?.name || 'error');
      p.analysisError = lastErr;
      failed++;
    }
    done++;
    session.analysis = { ...session.analysis, done, failed, total: pending.length };
    try { await ssPut('smartImages', plainImage(p)); } catch (err) { console.warn('Smart Sort: analysis save failed', err); }
    refreshProgressDom();
    refreshCardState(p.id);
    await yieldFrame();
  }
  const cancelled = ss.cancelFlag && done < pending.length;
  const succeeded = done - failed;
  ss.analysisRunning = false;
  for (const img of ss.images) if (img.analysisStatus === 'analyzing') { img.analysisStatus = 'queued'; await ssPut('smartImages', plainImage(img)); }
  session.analysis = { ...session.analysis, status: cancelled ? 'cancelled' : (succeeded === 0 && failed > 0 ? 'failed' : 'done'), done, failed, total: pending.length, error: lastErr, updatedAt: Date.now() };
  ss.providerError = lastErr || '';
  await recomputeSimilarity();
  if (done > 0) await generateSuggestions();
  const c = counts();
  session.analysisProgress = { done: c.analyzed, total: c.total, failed: c.failed };
  session.status = ss.images.length ? 'analyzed' : 'active';
  await saveSession();
  pruneSelection();
  renderAll();
  if (cancelled) toast(T('ss.toast.analysisCancelled', { n: done }));
  else toast(T('ss.toast.analysisDone', { n: done, failed }));
}
function cancelAnalysis() {
  if (!ss.analysisRunning) return;
  ss.cancelFlag = true;
  renderAll();
}

/* ------------------------------------------------------------- suggestions ---- */
function sugChildKey(shot, genre) {
  const m = shot.primary.analysis?.metrics || {};
  const skin = m.skinFrac ?? 0; const sky = m.skyFrac ?? 0; const score = m.score ?? 0;
  if (genre === 'sports') return skin >= 0.04 ? 'players' : 'action';
  if (genre === 'events') return skin >= 0.035 ? 'people' : 'details';
  if (genre === 'landscape') return sky >= 0.16 ? 'openviews' : 'nature';
  if (genre === 'portrait') return score >= 0.6 ? 'topPicks' : 'secondLook';
  if (genre === 'street') return score >= 0.6 ? 'topPicks' : 'secondLook';
  return null;
}
async function generateSuggestions() {
  const session = ss.session;
  if (!session) return;
  // Remove previous unaccepted, untouched suggestions; keep accepted and user-modified ones.
  const removable = new Set(ss.folders.filter((f) => f.isAISuggested && !f.accepted && !f.rejected && !f.userModified).map((f) => f.id));
  if (removable.size) {
    for (const f of ss.folders) if (f.parentFolderId && removable.has(f.parentFolderId)) f.parentFolderId = null;
    ss.folders = ss.folders.filter((f) => !removable.has(f.id));
  }
  const changed = [];
  for (const img of ss.images) if (img.proposedFolderId || img.manualClassification || img.folderId) { /* manual decisions always win */ }
  for (const img of ss.images) {
    if (img.manualClassification || img.folderId) { if (img.proposedFolderId) { img.proposedFolderId = null; changed.push(img); } continue; }
    if (img.proposedFolderId) { img.proposedFolderId = null; changed.push(img); }
  }
  const now = Date.now();
  const byGenre = new Map();
  for (const shot of allShots()) {
    const p = shot.primary;
    if (p.folderId || p.manualClassification) continue;
    if (!p.analysis) continue;
    const cls = effClass(p);
    if (cls !== 'green' && cls !== 'yellow') continue;
    const g = p.analysis.genre || 'other';
    if (!byGenre.has(g)) byGenre.set(g, []);
    byGenre.get(g).push(shot);
  }
  const sig = [];
  for (const [genre, list] of byGenre) {
    if (!list.length) continue;
    sig.push(`${genre}:${list.length}`);
    const root = {
      id: uid('ssf'), importSessionId: session.id, name: T('ss.folder.' + genre), parentFolderId: null,
      isAISuggested: true, accepted: false, rejected: false, userModified: false, genre, createdAt: now,
    };
    ss.folders.push(root);
    const buckets = new Map();
    if (list.length >= 2) {
      for (const shot of list) {
        const k = sugChildKey(shot, genre);
        if (!k) continue;
        if (!buckets.has(k)) buckets.set(k, []);
        buckets.get(k).push(shot);
      }
    }
    const eligible = buckets.size >= 2;
    if (eligible) {
      for (const [k, members] of buckets) {
        const child = {
          id: uid('ssf'), importSessionId: session.id, name: T('ss.folder.' + k), parentFolderId: root.id,
          isAISuggested: true, accepted: false, rejected: false, userModified: false, genre, createdAt: now,
        };
        ss.folders.push(child);
        for (const shot of members) {
          for (const m of shot.members) { m.proposedFolderId = child.id; changed.push(m); }
        }
      }
    } else {
      for (const shot of list) {
        for (const m of shot.members) { m.proposedFolderId = root.id; changed.push(m); }
      }
    }
  }
  session.suggestionsGenres = sig.join(',');
  const seen = new Set();
  await Promise.all(changed.filter((m) => { if (seen.has(m.id)) return false; seen.add(m.id); return true; }).map((m) => ssPut('smartImages', plainImage(m))));
  await syncFoldersStore();
}

/* ------------------------------------------------------------- folder actions ---- */
function decisionTargets(shotList) { return shotList.flatMap((s) => s.members); }
function shotsOfSelection() { return shots().filter((s) => ss.sel.has(s.id) || (s.primary.primaryId && ss.sel.has(s.primary.primaryId)) || s.members.some((m) => ss.sel.has(m.id))); }
async function moveShotsToFolder(primaryIds, folderId, labelKey) {
  const list = primaryIds.map((id) => shotByPrimary(id)).filter(Boolean);
  if (!list.length) return false;
  const ok = await applyOpAll(labelKey || 'ss.hist.move', () => {
    for (const s of list) for (const m of s.members) { m.folderId = folderId || null; m.proposedFolderId = null; }
  });
  if (ok) { ss.sel.clear(); await saveSession(); renderAll(); }
  return ok;
}
async function acceptSuggestion(id) {
  const f = folderById(id);
  if (!f) return;
  // Accept pending ancestors too so the accepted path is coherent.
  const acceptIds = new Set(subtreeIds(id));
  let cur = f.parentFolderId ? folderById(f.parentFolderId) : null;
  while (cur) { if (isPendingSuggestion(cur)) acceptIds.add(cur.id); cur = cur.parentFolderId ? folderById(cur.parentFolderId) : null; }
  const moved = await applyOpAll('ss.hist.accept', () => {
    for (const fo of ss.folders) if (acceptIds.has(fo.id) && fo.isAISuggested) { fo.accepted = true; fo.userModified = true; }
    for (const img of ss.images) if (img.proposedFolderId && acceptIds.has(img.proposedFolderId)) { img.folderId = img.proposedFolderId; img.proposedFolderId = null; }
  });
  if (moved) { toast(T('ss.toast.sugAccepted', { n: folderNames(id).join(' / ') })); await saveSession(); renderAll(); }
}
async function rejectSuggestion(id) {
  const sub = subtreeIds(id);
  const ok = await applyOpAll('ss.hist.reject', () => {
    for (const fo of ss.folders) if (sub.has(fo.id) && isPendingSuggestion(fo)) fo.rejected = true;
    for (const img of ss.images) if (img.proposedFolderId && sub.has(img.proposedFolderId)) img.proposedFolderId = null;
  });
  if (ok) { toast(T('ss.toast.sugRejected')); await saveSession(); renderAll(); }
}
async function createFolder(name, parentId, moveIds) {
  const clean = String(name || '').trim();
  if (!clean) return null;
  const f = {
    id: uid('ssf'), importSessionId: ss.session.id, name: clean.slice(0, 80), parentFolderId: parentId || null,
    isAISuggested: false, accepted: true, rejected: false, userModified: true, createdAt: Date.now(),
  };
  const list = (moveIds || []).map((id) => shotByPrimary(id)).filter(Boolean);
  const ok = await applyOpAll('ss.hist.newFolder', () => {
    ss.folders.push(f);
    for (const s of list) for (const m of s.members) { m.folderId = f.id; m.proposedFolderId = null; }
  });
  if (ok) { ss.sel.clear(); await saveSession(); renderAll(); toast(T('ss.toast.folderCreated', { name: f.name })); }
  return f;
}
async function renameFolder(id, name) {
  const clean = String(name || '').trim();
  const f = folderById(id);
  if (!f || !clean) return;
  const ok = await applyOpAll('ss.hist.rename', () => {
    for (const fo of ss.folders) if (fo.id === id || subtreeIds(id).has(fo.id)) { if (fo.id === id) { fo.name = clean.slice(0, 80); fo.userModified = true; } }
  });
  if (ok) { toast(T('ss.toast.renamed', { name: clean })); await saveSession(); renderAll(); }
}
async function mergeFolders(sourceId, targetId) {
  const src = folderById(sourceId); const dst = folderById(targetId);
  if (!src || !dst || sourceId === targetId) return;
  const sub = subtreeIds(sourceId);
  if (sub.has(targetId)) { toast(T('ss.toast.mergeSelf')); return; }
  const ok = await applyOpAll('ss.hist.merge', () => {
    for (const img of ss.images) {
      if (img.folderId && sub.has(img.folderId)) img.folderId = targetId;
      if (img.proposedFolderId && sub.has(img.proposedFolderId)) { img.proposedFolderId = null; if (!img.manualClassification) img.folderId = targetId; }
    }
    ss.folders = ss.folders.filter((f) => !sub.has(f.id));
  });
  if (ok) {
    if (ss.view.type === 'folder' && sub.has(ss.view.id)) ss.view = { type: 'folder', id: targetId };
    if (ss.view.type === 'sug' && sub.has(ss.view.id)) ss.view = { type: 'folder', id: targetId };
    toast(T('ss.toast.merged', { a: src.name, b: dst.name }));
    await saveSession(); renderAll();
  }
}
async function splitSelection(folderId, name) {
  const f = folderById(folderId);
  const list = shotsOfSelection();
  if (!f || !list.length) return;
  const clean = String(name || '').trim() || T('ss.folder.splitDefault', { name: f.name });
  const nf = {
    id: uid('ssf'), importSessionId: ss.session.id, name: clean.slice(0, 80), parentFolderId: f.parentFolderId || null,
    isAISuggested: false, accepted: true, rejected: false, userModified: true, createdAt: Date.now(),
  };
  const ids = new Set(list.map((s) => s.id));
  const ok = await applyOpAll('ss.hist.split', () => {
    ss.folders.push(nf);
    for (const s of list) for (const m of s.members) { m.folderId = nf.id; m.proposedFolderId = null; }
  });
  if (ok) { ss.sel.clear(); toast(T('ss.toast.split', { n: ids.size, name: nf.name })); await saveSession(); renderAll(); }
}
async function deleteFolder(id) {
  const f = folderById(id);
  if (!f) return;
  const sub = subtreeIds(id);
  const up = f.parentFolderId && folderById(f.parentFolderId) ? f.parentFolderId : null;
  const ok = await applyOpAll('ss.hist.deleteFolder', () => {
    for (const img of ss.images) {
      if (img.folderId && sub.has(img.folderId)) img.folderId = up;
      if (img.proposedFolderId && sub.has(img.proposedFolderId)) img.proposedFolderId = null;
    }
    ss.folders = ss.folders.filter((x) => !sub.has(x.id));
  });
  if (ok) {
    if ((ss.view.type === 'folder' || ss.view.type === 'sug') && sub.has(ss.view.id)) ss.view = up ? { type: 'folder', id: up } : { type: 'all', id: null };
    toast(T('ss.toast.folderDeleted', { name: f.name }));
    await saveSession(); renderAll();
  }
}

/* ------------------------------------------------------- classification / selects ---- */
function selectedPrimaryIds() { return [...ss.sel].filter((id) => imgById(id) && !imgById(id).primaryId); }
function setClassForShots(list, cls, labelKey) {
  if (!list.length) return Promise.resolve(false);
  return applyOpAll(labelKey || 'ss.hist.classify', () => {
    for (const s of list) for (const m of s.members) m.manualClassification = cls;
  });
}
async function bulkClassify(cls) {
  const list = shotsOfSelection();
  if (!list.length) { toast(T('ss.toast.selectFirst')); return; }
  const ok = await setClassForShots(list, cls, 'ss.hist.classify');
  if (ok) { toast(cls ? T('ss.toast.classN', { n: list.length, label: T(CLS_LABEL_KEY[cls]) }) : T('ss.toast.overrideCleared', { n: list.length })); await saveSession(); renderAll(); }
}
async function markForApproval(list, value, labelKey) {
  const shotsList = list || shotsOfSelection();
  if (!shotsList.length) { toast(T('ss.toast.selectFirst')); return; }
  const ok = await applyOpAll(labelKey || (value ? 'ss.hist.mark' : 'ss.hist.exclude'), () => {
    for (const s of shotsList) for (const m of s.members) m.selectedForApproval = !!value;
  });
  if (ok) {
    toast(value ? T('ss.toast.markedN', { n: shotsList.length }) : T('ss.toast.excludedN', { n: shotsList.length }));
    await saveSession(); renderAll();
  }
}
async function removeFromFolders() {
  const list = shotsOfSelection();
  if (!list.length) { toast(T('ss.toast.selectFirst')); return; }
  const ok = await applyOpAll('ss.hist.removeFolder', () => {
    for (const s of list) for (const m of s.members) { m.folderId = null; m.proposedFolderId = null; }
  });
  if (ok) { ss.sel.clear(); toast(T('ss.toast.removedN', { n: list.length })); await saveSession(); renderAll(); }
}
async function detachFromGroup(id, labelKey) {
  const p = imgById(id);
  if (!p) return;
  const prim = primaryOf(p);
  await applyOpAll(labelKey || 'ss.hist.detach', () => { prim.noSimGroup = true; });
  await recomputeSimilarity();
  await saveSession(); renderAll(); toast(T('ss.toast.detached'));
}
async function rejoinGroup(id) {
  const p = imgById(id);
  if (!p) return;
  const prim = primaryOf(p);
  await applyOpAll('ss.hist.rejoin', () => { prim.noSimGroup = false; });
  await recomputeSimilarity();
  await saveSession(); renderAll(); toast(T('ss.toast.rejoined'));
}
async function keepAllInGroup(gid) {
  const members = groupMembers(gid);
  if (members.length < 2) return;
  await applyOpAll('ss.hist.keepAll', () => {
    for (const s of members) for (const m of s.members) { m.selectedForApproval = true; m.keepAll = true; m.noSimGroup = false; }
  });
  await recomputeSimilarity();
  await saveSession(); renderAll(); toast(T('ss.toast.keepAll', { n: members.length }));
}

/* ------------------------------------------------------------ session load ---- */
export async function openSmart() {
  if (!ss.inited) initSmartSort();
  ss.active = true;
  ss.el.hidden = false;
  ss.el.closest('#view-cull')?.classList.add('ss-active');
  loadProvider();
  let sid = '';
  try { sid = localStorage.getItem(LS_ACTIVE) || ''; } catch { /* ignore */ }
  let session = sid ? await ssGet('smartSessions', sid) : null;
  if (!session) {
    const all = await ssAll('smartSessions');
    all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    session = all[0] || null;
  }
  if (session) await loadSession(session);
  else { ss.session = null; ss.images = []; ss.folders = []; ss.view = { type: 'all', id: null }; ss.mode = 'grid'; renderAll(); }
}
export function closeSmart() {
  ss.active = false;
  ss.modal = null;
  if (ss.el) { ss.el.hidden = true; ss.el.innerHTML = ''; }
  ss.el?.closest('#view-cull')?.classList.remove('ss-active');
  if (ss.mode === 'approval') ss.mode = 'grid';
  if (ss.approval?.view === 'running') ss.approval = null;
  if (ss.mode === 'compare') ss.mode = 'grid';
}
export function isSmartOpen() { return !!ss.active; }

async function loadSession(session) {
  revokeUrls();
  ss.liveFiles.clear();
  ss.session = session;
  session.undoStack = session.undoStack || [];
  session.redoStack = session.redoStack || [];
  const imgs = await ssAll('smartImages');
  ss.images = imgs.filter((i) => i.importSessionId === session.id).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const fls = await ssAll('smartFolders');
  ss.folders = fls.filter((f) => f.importSessionId === session.id);
  ss.view = { type: 'all', id: null };
  ss.sel = new Set(); ss.focusId = null; ss.mode = 'grid'; ss.search = ''; ss.filter = 'all'; ss.sort = 'time';
  ss.approval = null; ss.plan = null; ss.dest = null; ss.destName = ''; ss.modal = null; ss.compare = { groupId: null, focusIdx: 0, zoom: 1, full: false };
  try { localStorage.setItem(LS_ACTIVE, session.id); } catch { /* ignore */ }
  const wasRunning = session.analysis?.status === 'running' || session.analysis?.status === 'paused';
  let fixed = false;
  for (const img of ss.images) if (img.analysisStatus === 'analyzing') { img.analysisStatus = 'queued'; await ssPut('smartImages', plainImage(img)); fixed = true; }
  if (session.analysis?.status === 'running') { session.analysis.status = 'paused'; await saveSession(); }
  void fixed;
  renderAll();
  if (wasRunning && !ss.analysisRunning) setTimeout(() => { if (ss.active && ss.session?.id === session.id && !ss.analysisRunning) startAnalysis(); }, 40);
}

/* ---------------------------------------------------------- lazy thumbnails ---- */
async function getPreviewBlob(id, kind = 'preview') {
  const pre = await ssGet('smartPreviews', id);
  return pre ? pre[kind] || null : null;
}
async function loadThumb(el) {
  const id = el.dataset.thumb;
  const kind = el.dataset.kind === 'preview' ? 'preview' : 'thumb';
  if (!id) return;
  delete el.dataset.thumb;
  const map = kind === 'preview' ? ss.previewUrls : ss.thumbUrls;
  let url = map.get(id);
  if (!url) {
    let blob = await getPreviewBlob(id, kind);
    if (!blob && kind === 'preview') blob = await getPreviewBlob(id, 'thumb');
    if (!blob) { el.closest('.ss-thumb, .ss-info-img, .ss-cmp-img')?.classList.add('ss-noimg'); return; }
    url = URL.createObjectURL(blob);
    map.set(id, url);
  }
  if (el.isConnected) { el.src = url; el.classList.add('ready'); }
  else { el.dataset.thumb = id; el.dataset.kind = kind; }
}
function observeThumbs() {
  if (!ss.el) return;
  if (!ss.thumbIO) {
    ss.thumbIO = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (en.isIntersecting) { ss.thumbIO.unobserve(en.target); loadThumb(en.target); }
      }
    }, { rootMargin: '500px' });
  }
  const imgs = ss.el.querySelectorAll('img[data-thumb]');
  for (const el of imgs) {
    if (el.dataset.eager) loadThumb(el); else ss.thumbIO.observe(el);
  }
}
function refreshCardState(id) {
  if (!ss.el) return;
  const cards = ss.el.querySelectorAll('.ss-card');
  for (const card of cards) {
    if (card.dataset.ssId !== id) continue;
    const shot = shotByPrimary(id);
    if (!shot) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = cardHtml(shot);
    const next = tmp.firstElementChild;
    card.replaceWith(next);
    observeThumbs();
    return;
  }
}

/* ---------------------------------------------------------------- rendering ---- */
const BOOKMARK_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';

function fileTypeLabel(img) {
  const ext = extOf(img.originalFilename).toUpperCase();
  if (img.fileType === 'raw') return `${T('ss.type.raw')} · ${ext}`;
  if (img.fileType === 'jpeg') return `${T('ss.type.jpeg')} · ${ext}`;
  return `${T('ss.type.other')} · ${ext || img.fileType}`;
}
function explanationHtml(img, a) {
  if (!a) return '';
  if (a.customExplanation) return `${esc(a.customExplanation)}${a.provider === 'remote' ? ` <span class="ss-dim">${esc(T('ss.remoteNote'))}</span>` : ''}`;
  const reasons = (a.reasons || []).map((k) => T('ss.' + k)).filter(Boolean);
  const base = T('ss.explain.' + (a.classification || 'uncertain'));
  return `${esc(base)}${reasons.length ? ` <span class="ss-reasons">${esc(reasons.join(' · '))}</span>` : ''}`;
}
function observationsHtml(a) {
  const o = a.observations || {};
  const rows = [];
  if (o.focusDetail) rows.push(T('ss.obs.focus.' + o.focusDetail));
  if (o.exposure) rows.push(T('ss.obs.exposure.' + o.exposure, { h: o.highlights, s: o.shadows }));
  if (o.contrast) rows.push(T('ss.obs.contrast.' + o.contrast, { h: o.highlights, s: o.shadows }));
  if (o.color) rows.push(T('ss.obs.color.' + o.color));
  if (o.subject) rows.push(T('ss.obs.subject.' + o.subject));
  if (o.obstructionRisk) rows.push(T('ss.obs.obstruction'));
  return `<ul class="ss-obs">${rows.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`;
}

function cardHtml(shot) {
  const p = shot.primary;
  const id = p.id;
  const cls = effClass(p);
  const sel = ss.sel.has(id);
  const foc = ss.focusId === id;
  const conf = p.analysis?.confidence;
  const manual = !!p.manualClassification;
  const pending = pendingFolderOf(shot);
  const confirmed = confirmedFolderOf(shot);
  const sim = similarityActive(shot) ? (groupMembers(p.similarityGroupId).length) : 0;
  const approved = !!p.approvedAt;
  const stCls = p.analysisStatus === 'analyzing' ? 'ss-st-analyzing' : (p.analysisStatus === 'failed' ? 'ss-st-failed' : '');
  return `<article class="ss-card ${sel ? 'sel' : ''} ${foc ? 'focused' : ''} ${approved ? 'approved' : ''}" data-ss-id="${esc(id)}" tabindex="0" aria-label="${esc(p.originalFilename)}">
    <button class="ss-check ${sel ? 'on' : ''}" data-ss-act="toggle-sel" data-id="${esc(id)}" role="checkbox" aria-checked="${sel}" aria-label="${esc(T('ss.card.select'))}" title="${esc(T('ss.card.select'))}"><span aria-hidden="true">${sel ? '✓' : ''}</span></button>
    <button class="ss-thumb ${stCls}" data-ss-act="focus" data-id="${esc(id)}" tabindex="-1" aria-label="${esc(T('ss.card.open', { name: p.originalFilename }))}">
      <img data-thumb="${esc(id)}" alt="" draggable="false">
      ${p.analysisStatus === 'analyzing' ? '<span class="ss-spin" aria-hidden="true"></span>' : ''}
      ${p.analysisStatus === 'queued' ? `<span class="ss-pill ss-pill-q">${esc(T('ss.card.queued'))}</span>` : ''}
      ${shot.pair ? `<span class="ss-pill ss-pill-pair">${esc(T('ss.card.pair'))}</span>` : ''}
      ${sim ? `<span class="ss-pill ss-pill-sim">${esc(T('ss.card.similarN', { n: sim }))}</span>` : ''}
    </button>
    <div class="ss-card-foot">
      <div class="ss-foot-l">${clsBadge(cls)}${conf != null ? `<span class="ss-conf" title="${esc(T('ss.confidence'))}">${Math.round(conf)}%</span>` : ''}${manual ? `<span class="ss-manual" title="${esc(T('ss.cls.manual'))}">${esc(T('ss.cls.manualShort'))}</span>` : ''}</div>
      <button class="ss-approve ${p.selectedForApproval ? 'on' : ''}" data-ss-act="toggle-approve" data-id="${esc(id)}" aria-pressed="${!!p.selectedForApproval}" title="${esc(p.selectedForApproval ? T('ss.info.marked') : T('ss.info.mark'))}">${BOOKMARK_SVG}<span>${esc(p.selectedForApproval ? T('ss.card.keepOn') : T('ss.card.keep'))}</span></button>
    </div>
    <div class="ss-card-name" title="${esc(p.originalFilename)}">${esc(p.originalFilename)}</div>
    ${pending ? `<div class="ss-card-folder pending">${esc(T('ss.card.suggestedTo', { name: pending.name }))}</div>` : (confirmed ? `<div class="ss-card-folder">${esc(folderNames(confirmed).join(' / '))}</div>` : '')}
  </article>`;
}

function navCounts() {
  const c = { all: 0, green: 0, yellow: 0, red: 0, uncertain: 0, unclassified: 0, none: 0, failed: 0, unsorted: 0, similar: 0 };
  const groups = new Set();
  for (const s of allShots()) {
    c.all++;
    const cl = effClass(s.primary);
    c[cl] = (c[cl] || 0) + 1;
    if (!confirmedFolderOf(s) && !pendingFolderOf(s)) c.unsorted++;
    if (similarityActive(s)) groups.add(s.primary.similarityGroupId);
  }
  c.similar = groups.size;
  return c;
}
function folderShotCount(f, confirmed) {
  const sub = subtreeIds(f.id);
  let n = 0;
  for (const s of allShots()) {
    if (confirmed) { const fid = confirmedFolderOf(s); if (fid && sub.has(fid)) n++; }
    else { const pf = pendingFolderOf(s); if (pf && sub.has(pf.id)) n++; }
  }
  return n;
}
function navBtn(viewType, viewId, label, count, extraCls = '') {
  const active = ss.view.type === viewType && (viewId || null) === (ss.view.id || null);
  const dot = viewType === 'cls' ? `<i class="ss-dot ss-d-${viewId}" aria-hidden="true"></i>` : '';
  return `<button class="ss-nav ${active ? 'on' : ''} ${extraCls}" data-ss-act="nav" data-view="${viewType}" data-id="${esc(viewId || '')}" aria-current="${active ? 'page' : 'false'}"><span class="ss-nav-l">${dot}${esc(label)}</span><span class="ss-nav-c">${count}</span></button>`;
}
function folderTreeHtml(parentId, confirmed) {
  const nodes = parentId ? childFolders(parentId, confirmed) : rootFolders(confirmed);
  let out = '';
  for (const f of nodes) {
    const active = (confirmed && ss.view.type === 'folder' && ss.view.id === f.id) || (!confirmed && ss.view.type === 'sug' && ss.view.id === f.id);
    const count = folderShotCount(f, confirmed);
    out += `<div class="ss-frow ${active ? 'on' : ''}">
      <button class="ss-fname" data-ss-act="nav" data-view="${confirmed ? 'folder' : 'sug'}" data-id="${esc(f.id)}" title="${esc(folderNames(f.id).join(' / '))}"><span class="ss-fnm">${esc(f.name)}</span><span class="ss-fc">${count}</span></button>
      ${confirmed
    ? `<button class="ss-fmenu" data-ss-act="folder-menu" data-id="${esc(f.id)}" aria-label="${esc(T('ss.tb.folderActions'))}" title="${esc(T('ss.folder.actionsTitle'))}">⋯</button>`
    : `<span class="ss-facts"><button class="ss-fact ok" data-ss-act="accept-sug" data-id="${esc(f.id)}" aria-label="${esc(T('ss.side.accept'))}" title="${esc(T('ss.side.accept'))}">✓</button><button class="ss-fact no" data-ss-act="reject-sug" data-id="${esc(f.id)}" aria-label="${esc(T('ss.side.reject'))}" title="${esc(T('ss.side.reject'))}">✕</button></span>`}
    </div>`;
    out += folderTreeHtml(f.id, confirmed).replace(/^([\s\S]+)$/, (m) => `<div class="ss-fkids">${m}</div>`);
  }
  return out;
}
function sideHtml() {
  const c = navCounts();
  const pend = rootFolders(false);
  return `<aside class="ss-side" aria-label="${esc(T('ss.side.label'))}">
    <nav class="ss-side-nav">
      ${navBtn('all', '', T('ss.nav.all'), c.all)}
      ${navBtn('unsorted', '', T('ss.nav.unsorted'), c.unsorted)}
      <div class="ss-side-sub">${esc(T('ss.side.candidates'))}</div>
      ${navBtn('cls', 'green', T('ss.nav.green'), c.green)}
      ${navBtn('cls', 'yellow', T('ss.nav.yellow'), c.yellow)}
      ${navBtn('cls', 'red', T('ss.nav.red'), c.red)}
      ${navBtn('cls', 'uncertain', T('ss.nav.uncertain'), c.uncertain)}
      ${navBtn('similar', '', T('ss.nav.similar'), c.similar)}
    </nav>
    <section class="ss-side-sec">
      <div class="ss-side-h">${esc(T('ss.side.suggested'))}</div>
      ${pend.length ? `<div class="ss-ftree">${folderTreeHtml(null, false)}</div>` : `<p class="ss-side-hint">${esc(T('ss.side.noSuggestions'))}</p>`}
    </section>
    <section class="ss-side-sec">
      <div class="ss-side-h ss-side-h-row"><span>${esc(T('ss.side.folders'))}</span><button class="ss-link" id="ss-new-folder" data-ss-act="new-folder" data-parent="">＋ ${esc(T('ss.side.newFolder'))}</button></div>
      ${rootFolders(true).length ? `<div class="ss-ftree">${folderTreeHtml(null, true)}</div>` : `<p class="ss-side-hint">${esc(T('ss.side.noFolders'))}</p>`}
    </section>
    ${progressCardHtml()}
    ${(ss.session.importIssues?.length) ? `<button class="ss-link ss-issues-link" data-ss-act="show-issues">${esc(T('ss.imp.issuesLink', { n: ss.session.importIssues.length }))}</button>` : ''}
  </aside>`;
}

function topBarHtml() {
  const selected = allShots().filter((s) => s.primary.selectedForApproval).length;
  const sess = ss.session;
  return `<header class="ss-top">
    <div class="ss-title">
      <button class="tbtn ss-back" data-ss-act="close" title="${esc(T('ss.backCull'))}">‹ ${esc(T('ss.backCull'))}</button>
      <div class="ss-heading"><h2>${esc(T('ss.title'))}</h2><span class="ss-sess">${esc(sess?.name || '')} · ${ss.images.length} ${esc(T('ss.card.photos'))}</span></div>
    </div>
    <div class="ss-top-actions">
      <button class="tbtn" data-ss-act="add-photos">＋ ${esc(T('ss.addPhotos'))}</button>
      <button class="tbtn" data-ss-act="add-folder">${esc(T('ss.importFolder'))}</button>
      ${analyzeButtonHtml()}
      <span class="ss-top-sep" aria-hidden="true"></span>
      <button class="tbtn ss-ic" data-ss-act="undo" ${ss.session.undoStack?.length ? '' : 'disabled'} title="${esc(T('ss.undo'))} (Ctrl+Z)" aria-label="${esc(T('ss.undo'))}">↶</button>
      <button class="tbtn ss-ic" data-ss-act="redo" ${ss.session.redoStack?.length ? '' : 'disabled'} title="${esc(T('ss.redo'))} (Ctrl+Shift+Z)" aria-label="${esc(T('ss.redo'))}">↷</button>
      <button class="tbtn" data-ss-act="shortcuts" title="${esc(T('ss.keys.title'))}" aria-label="${esc(T('ss.keys.title'))}">?</button>
      <button class="tbtn primary ss-review-btn" data-ss-act="review">${esc(T('ss.review'))} (${selected})</button>
    </div>
  </header>`;
}
function childFoldersRow() {
  const v = ss.view;
  let nodes = [];
  let confirmed = true;
  let viewType = 'folder';
  if (v.type === 'folder') { nodes = childFolders(v.id, true); confirmed = true; }
  else if (v.type === 'sug') { nodes = childFolders(v.id, false); confirmed = false; viewType = 'sug'; }
  else return '';
  if (!nodes.length) return '';
  return `<div class="ss-childfolders">${nodes.map((f) => `<button class="ss-chipbtn" data-ss-act="nav" data-view="${viewType}" data-id="${esc(f.id)}">${esc(f.name)} <em>${folderShotCount(f, confirmed)}</em></button>`).join('')}</div>`;
}
function toolbarHtml() {
  const v = ss.view;
  let crumbs = '';
  if (v.type === 'folder') {
    crumbs = `<nav class="ss-crumbs" aria-label="${esc(T('ss.info.breadcrumbs'))}"><button data-ss-act="nav" data-view="all">${esc(T('ss.side.folders'))}</button>${folderPath(v.id).map((f, i, arr) => ` <span aria-hidden="true">›</span> ${i === arr.length - 1 ? `<b>${esc(f.name)}</b>` : `<button data-ss-act="nav" data-view="folder" data-id="${esc(f.id)}">${esc(f.name)}</button>`}`).join('')}</nav>`;
  } else if (v.type === 'sug') {
    crumbs = `<nav class="ss-crumbs" aria-label="${esc(T('ss.info.breadcrumbs'))}"><button data-ss-act="nav" data-view="all">${esc(T('ss.nav.all'))}</button> <span aria-hidden="true">›</span> <span>${esc(T('ss.side.suggested'))}</span>${folderPath(v.id).map((f) => ` <span aria-hidden="true">›</span> <b>${esc(f.name)}</b>`).join('')}</nav>`;
  }
  const folderMode = v.type === 'folder' || v.type === 'sug';
  const visible = visibleShots();
  return `<div class="ss-toolbar">
    <div class="ss-tb-row">
      <div class="ss-tb-title">${crumbs || `<h3>${esc(viewTitle())}</h3>`}<span class="ss-count">${esc(T('ss.tb.visibleN', { n: visible.length }))}</span></div>
      <div class="ss-tb-tools">
        <label class="ss-search"><span aria-hidden="true">⌕</span><input id="ss-search" type="search" placeholder="${esc(T('ss.tb.searchPh'))}" value="${esc(ss.search)}" aria-label="${esc(T('ss.tb.searchPh'))}" autocomplete="off"></label>
        <select id="ss-sort" class="ss-select" aria-label="${esc(T('ss.tb.sort'))}">
          <option value="time" ${ss.sort === 'time' ? 'selected' : ''}>${esc(T('ss.tb.sortTime'))}</option>
          <option value="name" ${ss.sort === 'name' ? 'selected' : ''}>${esc(T('ss.tb.sortName'))}</option>
          <option value="class" ${ss.sort === 'class' ? 'selected' : ''}>${esc(T('ss.tb.sortClass'))}</option>
          <option value="confidence" ${ss.sort === 'confidence' ? 'selected' : ''}>${esc(T('ss.tb.sortConfidence'))}</option>
        </select>
        <select id="ss-filter" class="ss-select" aria-label="${esc(T('ss.tb.filter'))}">
          <option value="all" ${ss.filter === 'all' ? 'selected' : ''}>${esc(T('ss.tb.filterAll'))}</option>
          <option value="green" ${ss.filter === 'green' ? 'selected' : ''}>${esc(T('ss.cls.short.green'))}</option>
          <option value="yellow" ${ss.filter === 'yellow' ? 'selected' : ''}>${esc(T('ss.cls.short.yellow'))}</option>
          <option value="red" ${ss.filter === 'red' ? 'selected' : ''}>${esc(T('ss.cls.short.red'))}</option>
          <option value="uncertain" ${ss.filter === 'uncertain' ? 'selected' : ''}>${esc(T('ss.cls.short.uncertain'))}</option>
          <option value="unclassified" ${ss.filter === 'unclassified' ? 'selected' : ''}>${esc(T('ss.cls.short.unclassified'))}</option>
          <option value="pairs" ${ss.filter === 'pairs' ? 'selected' : ''}>${esc(T('ss.tb.filterPairs'))}</option>
        </select>
        <button class="tbtn ss-small" data-ss-act="sel-all-visible">${esc(T('ss.tb.selectAll'))}</button>
        ${folderMode && v.type === 'folder' ? `<button class="tbtn ss-small" data-ss-act="folder-menu" data-id="${esc(v.id)}">⋯ ${esc(T('ss.tb.folderActions'))}</button>` : ''}
        ${folderMode && v.type === 'sug' ? `<button class="tbtn ss-small primary" data-ss-act="accept-sug" data-id="${esc(v.id)}">✓ ${esc(T('ss.side.accept'))}</button><button class="tbtn ss-small" data-ss-act="reject-sug" data-id="${esc(v.id)}">✕ ${esc(T('ss.side.reject'))}</button>` : ''}
      </div>
    </div>
    ${childFoldersRow()}
  </div>`;
}
function selBarHtml() {
  const ids = selectedPrimaryIds();
  if (!ids.length) return '';
  const folders = ss.folders.filter(isConfirmedFolder).sort((a, b) => a.name.localeCompare(b.name, loc(), { numeric: true }));
  const canSplit = ss.view.type === 'folder';
  return `<div class="ss-selbar" id="ss-selbar" role="region" aria-label="${esc(T('ss.sel.bar'))}">
    <span class="ss-sel-n">${esc(T('ss.sel.n', { n: ids.length }))}</span>
    <div class="ss-sel-group"><label for="ss-move-select">${esc(T('ss.sel.moveTo'))}</label>
      <select id="ss-move-select" class="ss-select" aria-label="${esc(T('ss.sel.moveTo'))}"><option value="">${esc(T('ss.sel.movePlaceholder'))}</option><option value="__unsorted">${esc(T('ss.sel.unsorted'))}</option><option value="__new">＋ ${esc(T('ss.sel.newFolder'))}</option>${folders.map((f) => `<option value="${esc(f.id)}">${esc(folderNames(f.id).join(' / '))}</option>`).join('')}</select>
    </div>
    <div class="ss-sel-group ss-cls-btns" role="group" aria-label="${esc(T('ss.sel.classify'))}">
      ${['green', 'yellow', 'red', 'uncertain', 'unclassified'].map((c) => `<button class="ss-cbtn ss-c-${c}" data-ss-act="bulk-class" data-cls="${c}" title="${esc(T(CLS_LABEL_KEY[c]))}">${CLS_ICON[c]} ${esc(T('ss.cls.short.' + c))}</button>`).join('')}
      <button class="ss-cbtn ss-c-ai" data-ss-act="bulk-class" data-cls="" title="${esc(T('ss.sel.clearOverride'))}">${esc(T('ss.sel.aiBtn'))}</button>
    </div>
    <div class="ss-sel-group ss-sel-acts">
      <button class="tbtn ss-small" data-ss-act="sel-mark">${esc(T('ss.sel.mark'))}</button>
      <button class="tbtn ss-small" data-ss-act="sel-exclude">${esc(T('ss.sel.exclude'))}</button>
      <button class="tbtn ss-small" data-ss-act="sel-remove-folder">${esc(T('ss.sel.removeFolder'))}</button>
      ${canSplit ? `<button class="tbtn ss-small" data-ss-act="split-open">${esc(T('ss.sel.split'))}</button>` : ''}
      <button class="tbtn ss-small" data-ss-act="sel-clear">${esc(T('ss.sel.clear'))}</button>
    </div>
  </div>`;
}
function gridHtml() {
  const list = visibleShots();
  if (!list.length) {
    const filtered = ss.search || ss.filter !== 'all';
    return `<div class="ss-empty-grid"><p>${esc(T(filtered ? 'ss.tb.emptyFiltered' : 'ss.tb.emptyView'))}</p>${filtered ? `<button class="tbtn" data-ss-act="clear-filters">${esc(T('ss.tb.clearFilters'))}</button>` : ''}</div>`;
  }
  if (ss.view.type === 'similar') {
    const order = [];
    const byG = new Map();
    for (const s of list) {
      const gid = s.primary.similarityGroupId;
      if (!byG.has(gid)) { byG.set(gid, []); order.push(gid); }
      byG.get(gid).push(s);
    }
    return order.map((gid, idx) => {
      const members = byG.get(gid);
      const pref = preferredOfGroup(gid);
      const prefName = pref ? (imgById(pref.id)?.originalFilename || '') : '';
      const keepAll = members.every((m) => m.primary.keepAll);
      return `<section class="ss-group" data-gid="${esc(gid)}">
        <header class="ss-group-h">
          <div class="ss-group-t"><b>${esc(T('ss.cmp.groupN', { n: idx + 1 }))}</b><span>${esc(T('ss.cmp.count', { n: members.length }))}</span>${pref ? `<span class="ss-chip ss-chip-pref">${esc(T('ss.cmp.preferred', { name: prefName }))}</span>` : ''}</div>
          <div class="ss-group-btns"><button class="tbtn ss-small primary" data-ss-act="compare-open" data-gid="${esc(gid)}">${esc(T('ss.cmp.open'))}</button><button class="tbtn ss-small" data-ss-act="keepall" data-gid="${esc(gid)}" ${keepAll ? 'disabled' : ''}>${esc(keepAll ? T('ss.info.keepAllOn') : T('ss.info.keepAll'))}</button></div>
        </header>
        <div class="ss-grid">${members.map(cardHtml).join('')}</div>
      </section>`;
    }).join('');
  }
  return `<div class="ss-grid">${list.map(cardHtml).join('')}</div>`;
}
function infoHtml() {
  const p = ss.focusId ? imgById(ss.focusId) : null;
  if (!p) return `<aside class="ss-info ss-info-empty" aria-label="${esc(T('ss.info.panel'))}"><div class="ss-info-hint">${esc(T('ss.info.selectHint'))}</div></aside>`;
  const prim = primaryOf(p);
  const shot = shotByPrimary(prim.id);
  if (!shot) return '';
  const cls = effClass(prim);
  const a = prim.analysis;
  const meta = prim.metadata || {};
  const gid = (prim.similarityGroupId && !prim.noSimGroup) ? prim.similarityGroupId : '';
  const members = gid ? groupMembers(gid) : [];
  const pref = members.length >= 2 ? preferredOfGroup(gid) : null;
  const isPref = !!pref && pref.id === prim.id;
  const confirmed = confirmedFolderOf(shot);
  const pending = pendingFolderOf(shot);
  return `<aside class="ss-info" id="ss-info" aria-label="${esc(T('ss.info.panel'))}">
    <div class="ss-info-head"><span class="ss-info-name" title="${esc(prim.originalFilename)}">${esc(prim.originalFilename)}</span><button class="ss-icon-btn" data-ss-act="focus-clear" aria-label="${esc(T('ss.info.close'))}" title="${esc(T('ss.info.close'))}">✕</button></div>
    <div class="ss-info-img"><img data-thumb="${esc(prim.id)}" data-kind="preview" data-eager="1" alt="${esc(T('ss.info.preview', { name: prim.originalFilename }))}" draggable="false">${prim.analysisStatus === 'analyzing' ? '<span class="ss-spin" aria-hidden="true"></span>' : ''}</div>
    <div class="ss-info-sec">
      <div class="ss-info-row">${clsBadge(cls)}<span class="ss-info-state">${prim.manualClassification ? esc(T('ss.info.manualResult')) : (a ? esc(T('ss.info.aiResult')) : esc(T('ss.info.notAnalyzed')))}</span></div>
      <p class="ss-explain">${a ? explanationHtml(prim, a) : esc(prim.analysisStatus === 'failed' ? T('ss.info.failedMsg') : T('ss.info.notAnalyzedMsg'))}</p>
      ${a ? `<div class="ss-conf-line">${esc(T('ss.confidence'))}: <b>${Math.round(a.confidence || 0)}%</b> · ${esc(a.provider === 'remote' ? T('ss.info.remoteConf') : T('ss.info.heuristicConf'))}</div>` : ''}
    </div>
    <div class="ss-info-sec">
      <div class="ss-info-lbl">${esc(T('ss.info.override'))}</div>
      <div class="ss-override-row" role="group" aria-label="${esc(T('ss.info.override'))}">
        ${['green', 'yellow', 'red', 'uncertain', 'unclassified'].map((c) => `<button class="ss-ov ss-ov-${c} ${prim.manualClassification === c ? 'on' : ''}" data-ss-act="override" data-id="${esc(prim.id)}" data-cls="${c}" aria-pressed="${prim.manualClassification === c}">${CLS_ICON[c]} ${esc(T('ss.cls.short.' + c))}</button>`).join('')}
        ${prim.manualClassification ? `<button class="ss-ov ss-ov-ai" data-ss-act="override-clear" data-id="${esc(prim.id)}">${esc(T('ss.ov.ai'))}</button>` : ''}
      </div>
      ${prim.manualClassification ? `<p class="ss-dim ss-small">${esc(T('ss.overrideNote'))}</p>` : ''}
    </div>
    ${a ? `<div class="ss-info-sec">
      <div class="ss-info-lbl">${esc(T('ss.info.scene'))}</div>
      <div class="ss-kv"><span>${esc(T('ss.genre.' + (a.genre || 'other')))}</span><span class="ss-dim">· ${esc(T('ss.genreConfidence'))} ${Math.round(a.genreConfidence || 0)}%</span></div>
      <div class="ss-info-lbl">${esc(T('ss.info.subjects'))}</div>
      <div class="ss-kv">${(a.subjects && a.subjects.length) ? a.subjects.map((s) => `<span class="ss-chip">${esc(T('ss.subj.' + s))}</span>`).join('') : `<span class="ss-dim">${esc(T('ss.info.none'))}</span>`}</div>
      <div class="ss-info-lbl">${esc(T('ss.info.technical'))}</div>
      ${observationsHtml(a)}
    </div>` : ''}
    <div class="ss-info-sec">
      <div class="ss-info-lbl">${esc(T('ss.info.similar'))}</div>
      ${members.length >= 2 ? `<div class="ss-kv"><span>${esc(T('ss.info.group', { n: members.length }))}</span>${isPref ? `<span class="ss-chip ss-chip-pref">${esc(T('ss.info.pref'))}</span>` : ''}</div>
        ${pref ? `<p class="ss-dim ss-small">${esc(T('ss.info.prefNote', { name: imgById(pref.id)?.originalFilename || '' }))}</p>` : ''}
        <div class="ss-info-btns"><button class="tbtn ss-small primary" data-ss-act="compare-open" data-gid="${esc(gid)}">${esc(T('ss.info.openCompare'))}</button>${prim.noSimGroup ? '' : `<button class="tbtn ss-small" data-ss-act="detach" data-id="${esc(prim.id)}">${esc(T('ss.info.detach'))}</button>`}<button class="tbtn ss-small" data-ss-act="keepall" data-gid="${esc(gid)}" ${prim.keepAll ? 'disabled' : ''}>${esc(prim.keepAll ? T('ss.info.keepAllOn') : T('ss.info.keepAll'))}</button></div>`
    : `<div class="ss-dim">${esc(T('ss.info.similarNone'))}</div>${prim.noSimGroup ? `<button class="tbtn ss-small" data-ss-act="rejoin" data-id="${esc(prim.id)}">${esc(T('ss.info.rejoin'))}</button>` : ''}`}
    </div>
    <div class="ss-info-sec">
      <div class="ss-info-lbl">${esc(T('ss.info.file'))}</div>
      <dl class="ss-dl">
        <dt>${esc(T('ss.info.name'))}</dt><dd>${esc(prim.originalFilename)}</dd>
        <dt>${esc(T('ss.info.type'))}</dt><dd>${esc(fileTypeLabel(prim))}${shot.pair ? ` · ${esc(T('ss.info.pair'))}` : ''}</dd>
        ${meta.width ? `<dt>${esc(T('ss.info.dims'))}</dt><dd>${meta.width} × ${meta.height}</dd>` : ''}
        <dt>${esc(T('ss.info.size'))}</dt><dd>${esc(fmtBytes(prim.fileSize))}</dd>
        <dt>${esc(T('ss.info.date'))}</dt><dd>${meta.captureTime ? `${esc(fmtDate(meta.captureTime))} <span class="ss-dim">(${esc(T('ss.time.' + meta.timeSource))})</span>` : esc(T('ss.info.unknown'))}</dd>
        <dt>${esc(T('ss.info.camera'))}</dt><dd>${esc(meta.camera || T('ss.info.unknown'))}</dd>
        <dt>${esc(T('ss.info.lens'))}</dt><dd>${esc(meta.lens || T('ss.info.unknown'))}</dd>
        <dt>${esc(T('ss.info.source'))}</dt><dd class="ss-break">${esc(prim.sourceLocation)}</dd>
        ${shot.pair ? `<dt>${esc(T('ss.info.pair'))}</dt><dd>${esc(shot.members.map((m) => m.originalFilename).join(' + '))}</dd>` : ''}
        ${confirmed ? `<dt>${esc(T('ss.info.folder'))}</dt><dd>${esc(folderNames(confirmed).join(' / '))}</dd>` : ''}
        ${pending ? `<dt>${esc(T('ss.info.suggested'))}</dt><dd>${esc(folderNames(pending.id).join(' / '))}</dd>` : ''}
      </dl>
    </div>
    <div class="ss-info-actions">
      <button class="tbtn ${prim.selectedForApproval ? 'primary' : ''}" data-ss-act="toggle-approve" data-id="${esc(prim.id)}" aria-pressed="${!!prim.selectedForApproval}">${esc(prim.selectedForApproval ? T('ss.info.marked') : T('ss.info.mark'))}</button>
      ${prim.catalogId ? `<button class="tbtn" data-ss-act="open-edit" data-id="${esc(prim.id)}">${esc(T('ss.info.edit'))}</button>` : ''}
      ${a?.provider === 'remote' && a.endpointHost ? `<div class="ss-dim ss-small ss-break">${esc(T('ss.info.remoteHost', { host: a.endpointHost }))}</div>` : ''}
    </div>
  </aside>`;
}

function importInputsHtml() {
  return `<input type="file" id="ss-file-input" multiple accept="image/*,.jpg,.jpeg,.png,.webp,.avif,.heic,.heif,.cr2,.cr3,.nef,.arw,.dng,.raf,.rw2,.orf,.srw,.pef,.nrw" hidden>
  <input type="file" id="ss-folder-input" webkitdirectory directory multiple hidden>`;
}
function welcomeCardHtml() {
  return `<div class="ss-welcome">
    <div class="ss-welcome-card">
      <div class="ss-kicker">${esc(T('ss.kicker'))}</div>
      <h2>${esc(T('ss.empty.title'))}</h2>
      <p class="ss-lead">${esc(T('ss.empty.lead'))}</p>
      <div class="ss-welcome-actions">
        <button class="tbtn primary ss-big" data-ss-act="add-photos">＋ ${esc(T('ss.addPhotos'))}</button>
        <button class="tbtn ss-big" data-ss-act="add-folder">${esc(T('ss.importFolder'))}</button>
        ${canUseFs() ? `<button class="tbtn ss-big" data-ss-act="pick-fs-folder">${esc(T('ss.imp.fsOpen'))}</button>` : ''}
      </div>
      <ul class="ss-welcome-points">
        <li><b>${esc(T('ss.empty.b1t'))}</b> ${esc(T('ss.empty.b1'))}</li>
        <li><b>${esc(T('ss.empty.b2t'))}</b> ${esc(T('ss.empty.b2'))}</li>
        <li><b>${esc(T('ss.empty.b3t'))}</b> ${esc(T('ss.empty.b3'))}</li>
      </ul>
      <p class="ss-note">${esc(canUseFs() ? T('ss.empty.noteFs') : T('ss.imp.folderFallback'))}</p>
    </div>
  </div>`;
}
function emptyHtml() {
  return `<header class="ss-top ss-top-simple">
      <div class="ss-title"><button class="tbtn ss-back" data-ss-act="close">‹ ${esc(T('ss.backCull'))}</button><div class="ss-heading"><h2>${esc(T('ss.title'))}</h2></div></div>
    </header>
    <div class="ss-body ss-body-welcome">${welcomeCardHtml()}</div>
    ${importJobHtml()}
    ${importInputsHtml()}`;
}
function importJobHtml() {
  if (!ss.importJob) return '';
  const j = ss.importJob;
  return `<div class="ss-import-progress" id="ss-import-progress" role="status">
    <span class="ss-imp-t">${esc(T('ss.imp.adding', { name: '' }))}</span>
    <span class="ss-imp-label">${esc(j.label || '')}</span>
    <span class="ss-imp-count">${j.done} / ${j.total}</span>
    <div class="ss-bar"><i style="width:${j.total ? Math.min(100, Math.round((j.done / j.total) * 100)) : 0}%"></i></div>
    <button class="ss-link" data-ss-act="cancel-import">${esc(T('ss.imp.cancel'))}</button>
  </div>`;
}
function shellHtml() {
  const body = ss.mode === 'compare'
    ? compareHtml()
    : `<div class="ss-body">${sideHtml()}<main class="ss-main" id="ss-main">${toolbarHtml()}${selBarHtml()}<div class="ss-grid-scroll" id="ss-grid-scroll">${gridHtml()}</div></main>${infoHtml()}</div>`;
  return `<div class="ss-shell">
    ${topBarHtml()}
    ${importJobHtml()}
    ${body}
    ${importInputsHtml()}
    ${modalHtml()}
    <div class="ss-toast" id="ss-toast" hidden role="status"></div>
  </div>`;
}
function renderAll() {
  if (!ss.el) return;
  let inner;
  if (ss.mode === 'approval' && ss.approval) inner = approvalHtml();
  else if (!ss.session || !ss.images.length) inner = `<div class="ss-shell">${ss.importJob ? '' : ''}${emptyHtml()}${modalHtml()}<div class="ss-toast" id="ss-toast" hidden role="status"></div></div>`;
  else inner = shellHtml();
  ss.el.innerHTML = inner;
  requestAnimationFrame(() => { if (ss.active) observeThumbs(); });
  if (ss.approval?.view === 'running') updateApprovalProgressDom();
}

/* ----------------------------------------------------------------- compare ---- */
function compareHtml() {
  const gid = ss.compare.groupId;
  const members = groupMembers(gid);
  if (members.length < 2) {
    return `<div class="ss-body ss-body-welcome"><div class="ss-welcome-card"><p class="ss-lead">${esc(T('ss.cmp.empty'))}</p><button class="tbtn primary" data-ss-act="compare-close">${esc(T('ss.cmp.close'))}</button></div></div>`;
  }
  const pref = preferredOfGroup(gid);
  const focusIdx = Math.max(0, Math.min(members.length - 1, ss.compare.focusIdx || 0));
  const zoom = ss.compare.zoom || 1;
  const keepAll = members.every((m) => m.primary.keepAll);
  const prefName = pref ? (imgById(pref.id)?.originalFilename || '') : '';
  const prefReasons = pref ? (pref.reasons || []).map((k) => T('ss.' + k)).filter(Boolean).join(' · ') : '';
  const panes = members.map((m, i) => {
    const p = m.primary;
    const cls = effClass(p);
    const isPref = !!pref && pref.id === p.id;
    return `<article class="ss-pane ${i === focusIdx ? 'focused' : ''}" data-ss-id="${esc(p.id)}" data-idx="${i}" tabindex="0" aria-label="${esc(p.originalFilename)}">
      <div class="ss-pane-stage ${zoom > 1 ? 'zoomed' : ''}" data-stage="${esc(p.id)}">
        <img class="ss-cmp-img ${zoom > 1 ? 'zoomed' : ''}" data-thumb="${esc(p.id)}" data-kind="preview" data-eager="1" style="--ss-zoom:${zoom}" alt="${esc(p.originalFilename)}" draggable="false">
        ${isPref ? `<span class="ss-pref-badge">◆ ${esc(T('ss.cmp.aiPref'))}</span>` : ''}
        <div class="ss-pane-zoom">
          <button class="ss-zb" data-ss-act="zoom-out" aria-label="${esc(T('ss.cmp.zoomOut'))}" title="${esc(T('ss.cmp.zoomOut'))}">−</button>
          <button class="ss-zb ss-zval" data-ss-act="zoom-reset" title="${esc(T('ss.cmp.reset'))}">${Math.round(zoom * 100)}%</button>
          <button class="ss-zb" data-ss-act="zoom-in" aria-label="${esc(T('ss.cmp.zoomIn'))}" title="${esc(T('ss.cmp.zoomIn'))}">＋</button>
        </div>
      </div>
      <div class="ss-pane-info">
        <div class="ss-pane-top"><span class="ss-pane-name" title="${esc(p.originalFilename)}">${esc(p.originalFilename)}</span>${clsBadge(cls)}</div>
        <div class="ss-pane-meta">${p.analysis?.confidence != null ? `${Math.round(p.analysis.confidence)}% · ` : ''}${esc(T('ss.genre.' + (p.analysis?.genre || 'other')))} · ${esc(fmtBytes(p.fileSize))}</div>
        ${isPref && prefReasons ? `<p class="ss-pane-why">${esc(T('ss.cmp.prefWhy', { reasons: prefReasons }))}</p>` : ''}
        <div class="ss-pane-acts">
          <button class="tbtn ss-small ${p.selectedForApproval ? 'primary' : ''}" data-ss-act="pane-approve" data-id="${esc(p.id)}" aria-pressed="${!!p.selectedForApproval}">${esc(p.selectedForApproval ? T('ss.cmp.marked') : T('ss.cmp.mark'))}</button>
          <button class="tbtn ss-small" data-ss-act="detach" data-id="${esc(p.id)}">${esc(T('ss.cmp.detach'))}</button>
        </div>
      </div>
    </article>`;
  }).join('');
  return `<div class="ss-compare ${ss.compare.full ? 'ss-fullscreen' : ''}" id="ss-compare" role="region" aria-label="${esc(T('ss.cmp.title'))}">
    <header class="ss-cmp-head">
      <div class="ss-cmp-title"><button class="tbtn ss-small" data-ss-act="compare-close" title="${esc(T('ss.cmp.close'))}">‹ ${esc(T('ss.cmp.close'))}</button><h3>${esc(T('ss.cmp.title'))}</h3><span class="ss-count">${esc(T('ss.cmp.count', { n: members.length }))}</span>${pref ? `<span class="ss-chip ss-chip-pref">${esc(T('ss.cmp.preferred', { name: prefName }))}</span>` : ''}<span class="ss-dim ss-small">${esc(T('ss.cmp.youDecide'))}</span></div>
      <div class="ss-cmp-tools">
        <button class="tbtn ss-small" data-ss-act="compare-prev" aria-label="${esc(T('ss.cmp.prev'))}" title="${esc(T('ss.cmp.prev'))}">‹</button>
        <span class="ss-dim ss-small ss-cmp-pos" id="ss-cmp-pos">${focusIdx + 1} / ${members.length}</span>
        <button class="tbtn ss-small" data-ss-act="compare-next" aria-label="${esc(T('ss.cmp.next'))}" title="${esc(T('ss.cmp.next'))}">›</button>
        <button class="tbtn ss-small" data-ss-act="keepall" data-gid="${esc(gid)}" ${keepAll ? 'disabled' : ''}>${esc(keepAll ? T('ss.info.keepAllOn') : T('ss.cmp.keepAll'))}</button>
        <button class="tbtn ss-small" data-ss-act="compare-full">${esc(ss.compare.full ? T('ss.cmp.exitFull') : T('ss.cmp.full'))}</button>
      </div>
    </header>
    ${pref && prefReasons ? `<p class="ss-cmp-note">${esc(T('ss.cmp.prefNote', { name: prefName, reasons: prefReasons }))}</p>` : ''}
    <div class="ss-compare-panes" id="ss-compare-panes">${panes}</div>
  </div>`;
}

/* ------------------------------------------------------------------ modals ---- */
function issueLabel(reason) {
  const map = {
    unsupported: 'ss.imp.issue.unsupported', 'too-big': 'ss.imp.issue.too-big', 'no-preview': 'ss.imp.issue.no-preview',
    decode: 'ss.imp.issue.decode', encode: 'ss.imp.issue.decode', preview: 'ss.imp.issue.preview', cancelled: 'ss.imp.cancelled',
  };
  return T(map[reason] || 'ss.imp.issue.decode');
}
function modalHtml() {
  if (!ss.modal) return '';
  const m = ss.modal;
  let title = ''; let body = ''; let wide = false;
  if (m.type === 'folder-new') {
    title = T(m.parentId ? 'ss.folder.newSubTitle' : 'ss.folder.newTitle');
    const moving = m.moveIds ? m.moveIds.length : 0;
    body = `<p class="ss-dim">${esc(moving ? T('ss.folder.newNoteMove', { n: moving }) : T('ss.folder.newNote'))}</p>
      <input class="ss-input" id="ss-modal-input" type="text" maxlength="80" placeholder="${esc(T('ss.folder.namePh'))}" value="${esc(m.name || '')}" autocomplete="off">
      <div class="ss-modal-btns"><button class="tbtn" data-ss-act="modal-close">${esc(T('ss.cancel'))}</button><button class="tbtn primary" data-ss-act="modal-ok" id="ss-modal-ok">${esc(T('ss.folder.create'))}</button></div>`;
  } else if (m.type === 'folder-rename') {
    const f = folderById(m.id);
    title = T('ss.folder.renameTitle');
    body = `<p class="ss-dim">${esc(T('ss.folder.renameNote'))}</p>
      <input class="ss-input" id="ss-modal-input" type="text" maxlength="80" value="${esc(f?.name || '')}" autocomplete="off">
      <div class="ss-modal-btns"><button class="tbtn" data-ss-act="modal-close">${esc(T('ss.cancel'))}</button><button class="tbtn primary" data-ss-act="modal-ok" id="ss-modal-ok">${esc(T('ss.folder.renameGo'))}</button></div>`;
  } else if (m.type === 'folder-menu') {
    const f = folderById(m.id);
    title = T('ss.folder.actionsTitle');
    const hasSel = shotsOfSelection().length > 0 && ss.view.type === 'folder' && ss.view.id === m.id;
    const canMerge = ss.folders.filter((x) => isConfirmedFolder(x) && !subtreeIds(m.id).has(x.id)).length > 0;
    body = `<div class="ss-menu-list">
        <button class="ss-menu-item" data-ss-act="menu-rename" data-id="${esc(m.id)}">${esc(T('ss.folder.rename'))}</button>
        <button class="ss-menu-item" data-ss-act="menu-subfolder" data-id="${esc(m.id)}">${esc(T('ss.folder.subfolder'))}</button>
        <button class="ss-menu-item" data-ss-act="menu-merge" data-id="${esc(m.id)}" ${canMerge ? '' : 'disabled'}>${esc(T('ss.folder.merge'))}</button>
        ${hasSel ? `<button class="ss-menu-item" data-ss-act="menu-split" data-id="${esc(m.id)}">${esc(T('ss.sel.split'))} (${shotsOfSelection().length})</button>` : ''}
        <button class="ss-menu-item danger" data-ss-act="menu-delete" data-id="${esc(m.id)}">${esc(T('ss.folder.removeTitle'))}</button>
      </div>
      <p class="ss-note">${esc(T('ss.folder.menuNote'))}</p>
      ${!hasSel && f ? `<p class="ss-dim ss-small">${esc(T('ss.folder.splitHint'))}</p>` : ''}
      <div class="ss-modal-btns"><button class="tbtn" data-ss-act="modal-close">${esc(T('ss.close'))}</button></div>`;
  } else if (m.type === 'folder-merge') {
    const src = folderById(m.sourceId);
    const targets = ss.folders.filter((x) => isConfirmedFolder(x) && !subtreeIds(m.sourceId).has(x.id)).sort((a, b) => folderNames(a.id).join('/').localeCompare(folderNames(b.id).join('/'), loc(), { numeric: true }));
    title = T('ss.folder.mergeTitle');
    body = `<p class="ss-dim">${esc(T('ss.folder.mergeNote', { name: src?.name || '' }))}</p>
      <select class="ss-select ss-full" id="ss-modal-select" aria-label="${esc(T('ss.folder.mergeTarget'))}">${targets.map((t) => `<option value="${esc(t.id)}">${esc(folderNames(t.id).join(' / '))}</option>`).join('')}</select>
      <div class="ss-modal-btns"><button class="tbtn" data-ss-act="modal-close">${esc(T('ss.cancel'))}</button><button class="tbtn primary" data-ss-act="modal-ok" id="ss-modal-ok">${esc(T('ss.folder.mergeGo'))}</button></div>`;
  } else if (m.type === 'folder-split') {
    const f = folderById(m.id);
    const n = shotsOfSelection().length;
    title = T('ss.folder.splitTitle');
    body = `<p class="ss-dim">${esc(T('ss.folder.splitNote', { n }))}</p>
      <input class="ss-input" id="ss-modal-input" type="text" maxlength="80" value="${esc(T('ss.folder.splitDefault', { name: f?.name || '' }))}" autocomplete="off">
      <div class="ss-modal-btns"><button class="tbtn" data-ss-act="modal-close">${esc(T('ss.cancel'))}</button><button class="tbtn primary" data-ss-act="modal-ok" id="ss-modal-ok">${esc(T('ss.folder.splitGo'))}</button></div>`;
  } else if (m.type === 'folder-delete') {
    const f = folderById(m.id);
    title = T('ss.folder.removeTitle');
    body = `<p>${esc(T('ss.folder.removeNote', { name: f?.name || '' }))}</p>
      <div class="ss-modal-btns"><button class="tbtn" data-ss-act="modal-close">${esc(T('ss.cancel'))}</button><button class="tbtn ss-btn-danger" data-ss-act="modal-ok" id="ss-modal-ok">${esc(T('ss.folder.removeGo'))}</button></div>`;
  } else if (m.type === 'confirm-approval') {
    wide = true;
    title = T('ss.cf.title');
    const op = m.op; const plans = ss.plan;
    const n = plans ? plans.entries.length : 0;
    const bodyKey = op === 'move' ? 'ss.cf.moveBody' : op === 'copy' ? 'ss.cf.copyBody' : 'ss.cf.catalogBody';
    body = `<p class="ss-cf-lead">${esc(T(bodyKey, { n, dest: ss.destName || T('ss.ap.destNone'), src: ss.session?.sourceLabel || '' }))}</p>
      ${op === 'move' ? `<p class="ss-warn-box">${esc(T('ss.cf.moveWarn'))}</p>` : ''}
      ${op !== 'copy' ? `<p class="ss-dim ss-small">${esc(T('ss.cf.' + (op === 'move' ? 'moveExtra' : 'catalogWarn')))}</p>` : ''}
      <div class="ss-modal-btns"><button class="tbtn" data-ss-act="modal-close" id="ss-confirm-cancel">${esc(T('ss.cf.cancel'))}</button><button class="tbtn primary" data-ss-act="confirm-approve-go" id="ss-confirm-approve">${esc(T(op === 'move' ? 'ss.cf.confirmMove' : op === 'copy' ? 'ss.cf.confirmCopy' : 'ss.cf.confirmCatalog', { n }))}</button></div>`;
  } else if (m.type === 'rollback-confirm') {
    title = T('ss.rb.confirmTitle');
    const txn = m.txn;
    const n = (txn?.operationLog || []).filter((l) => l.created && l.status === 'copied').length;
    const movedN = (txn?.operationLog || []).filter((l) => l.status === 'moved').length;
    body = `<p>${esc(T('ss.rb.confirmBody', { n }))}</p>
      ${movedN ? `<p class="ss-warn-box">${esc(T('ss.rb.movedWarn', { n: movedN }))}</p>` : ''}
      <p class="ss-dim ss-small">${esc(T('ss.rb.catalogNote'))}</p>
      <div class="ss-modal-btns"><button class="tbtn" data-ss-act="modal-close">${esc(T('ss.cf.cancel'))}</button><button class="tbtn ss-btn-danger" data-ss-act="confirm-rollback-go" id="ss-confirm-rollback">${esc(T('ss.rb.confirmGo', { n }))}</button></div>`;
  } else if (m.type === 'issues') {
    wide = true;
    title = T('ss.imp.issuesTitle');
    body = `<p class="ss-dim">${esc(T('ss.imp.issuesNote'))}</p>
      <ul class="ss-issue-list">${(m.issues || []).map((i) => `<li><b>${esc(i.name || T('ss.imp.issue.file'))}</b><span>${esc(issueLabel(i.reason))}</span></li>`).join('')}</ul>
      <div class="ss-modal-btns"><button class="tbtn primary" data-ss-act="modal-close">${esc(T('ss.close'))}</button></div>`;
  } else if (m.type === 'settings') {
    wide = true;
    title = T('ss.set.title');
    body = `<div class="ss-set-grid">
        <label class="ss-radio-card"><input type="radio" name="ss-prov" value="local" ${ss.provider.mode === 'local' ? 'checked' : ''}><span><b>${esc(T('ss.set.local'))}</b><em>${esc(T('ss.set.localDesc'))}</em></span></label>
        <label class="ss-radio-card"><input type="radio" name="ss-prov" value="remote" ${ss.provider.mode === 'remote' ? 'checked' : ''}><span><b>${esc(T('ss.set.remote'))}</b><em>${esc(T('ss.set.remoteDesc'))}</em></span></label>
      </div>
      <div class="ss-remote-fields ${ss.provider.mode === 'remote' ? '' : 'off'}">
        <label class="ss-field"><span>${esc(T('ss.set.endpoint'))}</span><input class="ss-input" id="ss-set-endpoint" type="url" inputmode="url" placeholder="https://…" value="${esc(ss.provider.endpoint || '')}" autocomplete="off"></label>
        <label class="ss-field"><span>${esc(T('ss.set.key'))}</span><input class="ss-input" id="ss-set-key" type="password" placeholder="${esc(T('ss.set.keyPh'))}" value="${esc(ss.provider.key || '')}" autocomplete="off"></label>
        <p class="ss-note">${esc(T('ss.set.keyNote'))}</p>
      </div>
      <ul class="ss-set-notes"><li>${esc(T('ss.set.privacy'))}</li><li>${esc(T('ss.set.cost'))}</li><li>${esc(T('ss.set.honest'))}</li></ul>
      <div class="ss-modal-btns"><button class="tbtn" data-ss-act="modal-close">${esc(T('ss.cancel'))}</button><button class="tbtn primary" data-ss-act="settings-save" id="ss-set-save">${esc(T('ss.set.save'))}</button></div>`;
  } else if (m.type === 'shortcuts') {
    title = T('ss.keys.title');
    const rows = [['← / →', 'ss.keys.move'], ['Space', 'ss.keys.sel'], ['P', 'ss.keys.keep'], ['X', 'ss.keys.exclude'], ['1 – 4', 'ss.keys.cls'], ['C', 'ss.keys.compare'], ['Ctrl/⌘ Z', 'ss.keys.undo'], ['Ctrl/⌘ ⇧ Z', 'ss.keys.redo'], ['Esc', 'ss.keys.esc']];
    body = `<dl class="ss-keys">${rows.map(([k, v]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(T(v))}</dd>`).join('')}</dl>
      <div class="ss-modal-btns"><button class="tbtn primary" data-ss-act="modal-close">${esc(T('ss.close'))}</button></div>`;
  }
  const closable = m.type !== 'confirm-approval';
  return `<div class="ss-modal" id="ss-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}" data-mtype="${esc(m.type)}">
    <div class="ss-modal-box ${wide ? 'ss-modal-wide' : ''}">
      <div class="ss-modal-head"><h3>${esc(title)}</h3>${closable ? `<button class="ss-icon-btn" data-ss-act="modal-close" aria-label="${esc(T('ss.close'))}">✕</button>` : ''}</div>
      <div class="ss-modal-body">${body}</div>
    </div>
  </div>`;
}
function openModal(m) { ss.modal = m; renderAll(); requestAnimationFrame(() => { const i = ss.el?.querySelector('#ss-modal-input'); if (i) { i.focus(); i.select?.(); } const s = ss.el?.querySelector('#ss-modal-select'); if (s) s.focus(); }); }
function closeModal() { ss.modal = null; renderAll(); }

/* ---------------------------------------------------------------- approval ---- */
function selectedShotList() { return allShots().filter((s) => s.primary.selectedForApproval); }
function computePlan() {
  const selected = selectedShotList();
  const total = allShots().length;
  const entries = [];
  for (const s of selected) {
    const folder = confirmedFolderOf(s);
    const names = folder ? folderNames(folder) : [];
    for (const m of s.members) {
      entries.push({
        imageId: m.id, primaryId: s.primary.id, isPrimary: m.id === s.primary.id, filename: m.originalFilename,
        folderId: folder || '', folderPath: names, destRelative: [...names, m.originalFilename].join('/'),
        size: m.fileSize || 0, source: m.sourceLocation, type: m.fileType, raw: !!m.raw,
        handleAvailable: !!m.handleAvailable, sourceKind: m.sourceKind,
      });
    }
  }
  const seen = new Map();
  for (const e of entries) seen.set(e.destRelative.toLowerCase(), (seen.get(e.destRelative.toLowerCase()) || 0) + 1);
  const dupNames = [...seen.entries()].filter(([, n]) => n > 1).map(([k]) => k);
  const dupGroups = new Set();
  for (const s of selected) if (similarityActive(s)) dupGroups.add(s.primary.similarityGroupId);
  const pairs = selected.filter((s) => s.pair).map((s) => ({ shotId: s.id, names: s.members.map((m) => m.originalFilename) }));
  const tree = {};
  for (const e of entries) {
    const key = e.folderPath.join('/');
    if (!tree[key]) tree[key] = { path: e.folderPath, files: [] };
    tree[key].files.push(e.filename);
  }
  const sources = [...new Set(selected.map((s) => { const locn = s.primary.sourceLocation || ''; const d = dirOf(locn).replace(/\/$/, ''); return d || locn; }).filter(Boolean))];
  const bytes = entries.reduce((a, e) => a + (e.size || 0), 0);
  const canMove = canUseFs() && !!ss.dest && entries.length > 0 && selected.every((s) => s.members.every((m) => m.handleAvailable && m.sourceKind === 'fs-folder'));
  return {
    selectedCount: selected.length, fileCount: entries.length, excludedCount: total - selected.length,
    entries, pairs, dupNames, potentialDupCount: dupGroups.size, dupGroups: [...dupGroups], tree, sources, bytes, canMove,
    selectedPrimaryIds: selected.map((s) => s.id), conflictsExisting: ss.plan?.conflictsExisting || [],
    destError: ss.plan?.destError || '',
  };
}
function openApproval() {
  if (!ss.session || !ss.images.length) return;
  ss.mode = 'approval';
  ss.approval = { view: 'review', txn: null };
  ss.opType = ss.dest ? (ss.opType === 'move' && ss.plan?.canMove ? 'move' : 'copy') : 'catalog';
  ss.conflictPolicy = ss.conflictPolicy || 'rename';
  ss.plan = computePlan();
  ss.plan.conflictsExisting = []; ss.plan.conflictCount = 0; ss.plan.destError = '';
  renderAll();
  loadTxns().then(() => { if (ss.mode === 'approval' && ss.approval?.view === 'review') renderAll(); });
  if (ss.dest) checkExistingConflicts();
}
function backToWorkspace() {
  if (ss.approvalBusy) return;
  ss.mode = 'grid';
  ss.approval = null;
  ss.modal = null;
  renderAll();
}
async function loadTxns() {
  try {
    const all = await ssAll('smartTx');
    ss.txns = all.filter((t) => t.importSessionId === ss.session?.id).sort((a, b) => (b.approvalTimestamp || 0) - (a.approvalTimestamp || 0));
  } catch { ss.txns = []; }
}
async function getDirForPath(root, segments, create) {
  let d = root;
  for (const seg of segments) { if (!seg) continue; d = await d.getDirectoryHandle(seg, { create: !!create }); }
  return d;
}
async function existsIn(dir, name) {
  try { await dir.getFileHandle(name); return true; } catch { return false; }
}
// DOMException.code is a legacy number (22 = QuotaExceededError); only app-assigned string codes are user-facing reasons.
function reasonCode(err) {
  return (typeof err?.code === 'string' && err.code) || 'error';
}
async function uniqueNameIn(dir, name, used) {
  const m = /^(.*?)(\.[^.]+)?$/.exec(name);
  const base = m[1]; const ext = m[2] || '';
  const taken = async (n) => (used && used.has(n)) || existsIn(dir, n);
  if (!(await taken(name))) return name;
  for (let i = 1; i < 1000; i++) {
    const cand = `${base}-${i}${ext}`;
    if (!(await taken(cand))) return cand;
  }
  return `${base}-${Date.now()}${ext}`;
}
async function checkExistingConflicts() {
  const plan = computePlan();
  plan.conflictsExisting = []; plan.destError = '';
  if (!ss.dest || !plan.entries.length) { ss.plan = plan; renderAll(); return; }
  try {
    const okr = await ensurePermission(ss.dest, 'read');
    if (!okr) plan.destError = 'permission';
    else {
      const dirCache = new Map();
      for (const e of plan.entries) {
        const key = e.folderPath.join('/');
        if (!dirCache.has(key)) {
          let d = null;
          try { d = await getDirForPath(ss.dest, e.folderPath, false); } catch { d = null; }
          dirCache.set(key, d);
        }
        const dir = dirCache.get(key);
        if (dir && await existsIn(dir, e.filename)) plan.conflictsExisting.push({ key: e.destRelative, name: e.filename, folder: key });
      }
    }
  } catch (err) { plan.destError = err?.name || 'error'; }
  ss.plan = plan;
  renderAll();
}
async function chooseDestination() {
  if (!canUseFs()) { toast(T('ss.ap.noFs')); return; }
  try {
    const h = await window.showDirectoryPicker({ id: 'joy-smartsort-dest', mode: 'readwrite' });
    if (!h) return;
    const ok = await ensurePermission(h, 'readwrite');
    if (!ok) { toast(T('ss.toast.destPerm')); return; }
    ss.dest = h; ss.destName = h.name || 'destination';
    if (ss.opType === 'catalog') ss.opType = 'copy';
    ss.plan = computePlan();
    ss.plan.conflictsExisting = [];
    await checkExistingConflicts();
  } catch (err) {
    if (err?.name !== 'AbortError') { console.warn('Smart Sort: destination pick failed', err); toast(T('ss.toast.destPickFail')); }
  }
}
async function getSourceFile(img) {
  let f = ss.liveFiles.get(img.id) || null;
  if (!f) {
    let src = null;
    try { src = await ssGet('smartSources', img.id); } catch { src = null; }
    if (src?.handle) {
      try {
        if (src.dir) {
          const okr = await ensurePermission(src.dir, 'read');
          if (!okr) throw Object.assign(new Error('source permission'), { code: 'source-permission' });
        }
        f = await src.handle.getFile();
      } catch (err) { if (err?.code) throw err; }
    }
    if (!f) {
      const pre = await ssGet('smartPreviews', img.id);
      if (pre?.original) f = pre.original;
    }
  }
  if (!f) throw Object.assign(new Error('source unavailable'), { code: 'source-unavailable' });
  return f;
}
function txListHtml() {
  const list = ss.txns || [];
  if (!list.length) return `<p class="ss-dim ss-small">${esc(T('ss.res.noTx'))}</p>`;
  const typeKey = (t) => t === 'copy' ? 'ss.tx.copy' : t === 'move' ? 'ss.tx.move' : 'ss.tx.catalog';
  return `<ul class="ss-tx-ul">${list.slice(0, 12).map((t) => `<li><span>${esc(fmtDate(t.approvalTimestamp))} · ${esc(t.destination || '')} · ${esc(T(typeKey(t.operationType)))} · ${(t.operationLog || []).length} ${esc(T('ss.res.files'))}</span><span class="ss-dim">${esc(T('ss.res.st.' + (t.operationStatus || 'completed')))}</span><button class="ss-link" data-ss-act="view-tx" data-id="${esc(t.id)}">${esc(T('ss.res.view'))}</button></li>`).join('')}</ul>`;
}
function approvalHtml() {
  const ap = ss.approval || { view: 'review' };
  const header = `<header class="ss-top ss-top-simple"><div class="ss-title"><button class="tbtn ss-back" data-ss-act="approval-back" ${ap.view === 'running' ? 'disabled' : ''}>‹ ${esc(T('ss.ap.back'))}</button><div class="ss-heading"><h2>${esc(T('ss.ap.title'))}</h2><span class="ss-sess">${esc(ss.session?.name || '')}</span></div></div></header>`;
  let body;
  if (ap.view === 'review') body = approvalReviewHtml();
  else if (ap.view === 'running') body = approvalRunningHtml();
  else body = approvalResultHtml();
  return `<div class="ss-shell ss-approval-shell">${header}${body}${modalHtml()}<div class="ss-toast" id="ss-toast" hidden role="status"></div></div>`;
}
function approvalReviewHtml() {
  const plan = ss.plan || computePlan();
  ss.plan = plan;
  if (!plan.selectedCount) {
    return `<div class="ss-ap-wrap" id="ss-approval"><div class="ss-ap-empty"><h3>${esc(T('ss.ap.noSelection'))}</h3><p class="ss-dim">${esc(T('ss.ap.pickSome'))}</p><button class="tbtn primary" data-ss-act="approval-back">${esc(T('ss.ap.back'))}</button></div><section class="ss-ap-card ss-tx-list"><h3>${esc(T('ss.res.transactions'))}</h3>${txListHtml()}</section></div>`;
  }
  const fsAvailable = canUseFs();
  const destChosen = !!ss.dest;
  let op = ss.opType;
  if (!destChosen) op = 'catalog';
  if (op === 'move' && !plan.canMove) op = 'copy';
  ss.opType = op;
  const conflicts = [];
  for (const d of plan.dupNames) conflicts.push({ key: d, kind: 'duplicate-name', name: d.split('/').pop(), path: d });
  const existingKeys = new Set();
  for (const c of (plan.conflictsExisting || [])) { existingKeys.add(c.key); conflicts.push({ key: c.key, kind: 'exists', name: c.name, path: c.key }); }
  const conflictCount = conflicts.length;
  const treeKeys = Object.keys(plan.tree).sort();
  return `<div class="ss-ap-wrap" id="ss-approval">
    <p class="ss-ap-lead">${esc(T('ss.ap.lead'))} <span class="ss-dim">${esc(T('ss.ap.filesNote', { n: plan.fileCount }))}</span></p>
    <div class="ss-ap-grid">
      <section class="ss-ap-card">
        <h3>${esc(T('ss.ap.destCard'))}</h3>
        <dl class="ss-dl">
          <dt>${esc(T('ss.ap.source'))}</dt><dd>${esc(ss.session.sourceLabel || T('ss.session.filesLabel'))}${plan.sources.length ? ` <span class="ss-dim">(${esc(plan.sources.slice(0, 3).join(', '))}${plan.sources.length > 3 ? '…' : ''})</span>` : ''}</dd>
          <dt>${esc(T('ss.ap.destination'))}</dt><dd>${ss.dest ? `<b>${esc(ss.destName)}</b>` : `<span class="ss-dim">${esc(T('ss.ap.destNone'))}</span>`}${fsAvailable ? ` <button class="tbtn ss-small" data-ss-act="choose-dest" id="ss-choose-dest">${esc(ss.dest ? T('ss.ap.changeDest') : T('ss.ap.chooseDest'))}</button>` : ''}</dd>
        </dl>
        ${!fsAvailable ? `<p class="ss-warn-box">${esc(T('ss.ap.noFs'))}</p>` : `<p class="ss-note">${esc(T('ss.ap.destNote'))}</p>`}
        ${plan.destError ? `<p class="ss-warn-box">${esc(T('ss.ap.destErr'))}</p>` : ''}
        <h3>${esc(T('ss.ap.opTitle'))}</h3>
        <div class="ss-op-list" role="radiogroup" aria-label="${esc(T('ss.ap.opTitle'))}">
          <label class="ss-op ${op === 'copy' ? 'on' : ''} ${destChosen ? '' : 'off'}"><input type="radio" name="ss-op" value="copy" ${op === 'copy' ? 'checked' : ''} ${destChosen ? '' : 'disabled'}><span><b>${esc(T('ss.ap.opCopy'))}</b><em>${esc(T('ss.ap.opCopyNote'))}</em></span></label>
          <label class="ss-op ${op === 'move' ? 'on' : ''} ${plan.canMove ? '' : 'off'}"><input type="radio" name="ss-op" value="move" ${op === 'move' ? 'checked' : ''} ${plan.canMove ? '' : 'disabled'}><span><b>${esc(T('ss.ap.opMove'))}</b><em>${esc(plan.canMove ? T('ss.ap.opMoveNote') : (destChosen ? T('ss.ap.moveUnavailable') : T('ss.ap.moveNeedDest')))}</em></span></label>
          <label class="ss-op ${op === 'catalog' ? 'on' : ''}"><input type="radio" name="ss-op" value="catalog" ${op === 'catalog' ? 'checked' : ''}><span><b>${esc(T('ss.ap.opCatalog'))}</b><em>${esc(T('ss.ap.opCatalogNote'))}</em></span></label>
        </div>
        ${existingKeys.size ? `<p class="ss-dim ss-small">${esc(T('ss.ap.existsNote', { n: existingKeys.size }))}</p>` : ''}
      </section>
      <section class="ss-ap-card ss-ap-summary">
        <h3>${esc(T('ss.ap.summary'))}</h3>
        <div class="ss-ap-stats">
          <div><b data-stat="selected">${plan.selectedCount}</b><span>${esc(T('ss.ap.selected'))}</span></div>
          <div><b data-stat="excluded">${plan.excludedCount}</b><span>${esc(T('ss.ap.excluded'))}</span></div>
          <div><b data-stat="pairs">${plan.pairs.length}</b><span>${esc(T('ss.ap.pairs'))}</span></div>
          <div><b data-stat="dups">${plan.potentialDupCount}</b><span>${esc(T('ss.ap.potentialDup'))}</span></div>
          <div><b data-stat="conflicts">${conflictCount}</b><span>${esc(T('ss.ap.conflicts'))}</span></div>
          <div><b data-stat="bytes">${esc(fmtBytes(plan.bytes))}</b><span>${esc(T('ss.ap.storage'))}</span></div>
        </div>
        <p class="ss-dim ss-small">${esc(T('ss.ap.storageNote'))}</p>
        ${conflictCount ? `<div class="ss-conflicts" id="ss-conflicts"><h4>${esc(T('ss.ap.conflicts'))}</h4><ul>${conflicts.slice(0, 40).map((c) => `<li data-kind="${esc(c.kind)}"><b>${esc(c.name)}</b> <span class="ss-dim">${esc(T(c.kind === 'exists' ? 'ss.ap.conflictExists' : 'ss.ap.conflictDup'))}</span></li>`).join('')}</ul>${conflicts.length > 40 ? `<p class="ss-dim ss-small">${esc(T('ss.ap.more', { n: conflicts.length - 40 }))}</p>` : ''}
          <div class="ss-field"><label for="ss-conflict-policy">${esc(T('ss.ap.conflictPolicy'))}</label>
            <select id="ss-conflict-policy" class="ss-select ss-full" aria-label="${esc(T('ss.ap.conflictPolicy'))}"><option value="rename" ${ss.conflictPolicy === 'rename' ? 'selected' : ''}>${esc(T('ss.ap.renamePolicy'))}</option><option value="skip" ${ss.conflictPolicy === 'skip' ? 'selected' : ''}>${esc(T('ss.ap.skipPolicy'))}</option></select>
          </div><p class="ss-note">${esc(T('ss.ap.noOverwrite'))}</p></div>` : `<p class="ss-ok-line" id="ss-no-conflicts">✓ ${esc(T('ss.ap.none'))}</p>`}
        ${plan.potentialDupCount ? `<p class="ss-dim ss-small">${esc(T('ss.ap.dupNote', { n: plan.potentialDupCount }))}</p>` : ''}
      </section>
      <section class="ss-ap-card ss-ap-tree">
        <h3>${esc(T('ss.ap.hierarchy'))}</h3>
        <div class="ss-tree" id="ss-tree">${treeKeys.map((k) => { const t = plan.tree[k]; return `<details open><summary>${t.path.length ? t.path.map(esc).join(' / ') : esc(T('ss.ap.rootFiles'))} <em>${t.files.length}</em></summary><ul>${t.files.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></details>`; }).join('')}</div>
        <p class="ss-note">${esc(T('ss.ap.hierarchyNote'))}</p>
      </section>
      <section class="ss-ap-card ss-ap-go">
        <h3>${esc(T('ss.ap.approveTitle'))}</h3>
        <p>${esc(T(op === 'copy' ? 'ss.ap.approveCopy' : op === 'move' ? 'ss.ap.approveMove' : 'ss.ap.approveCatalog'))}</p>
        ${plan.pairs.length ? `<p class="ss-dim ss-small">${esc(T('ss.ap.pairsNote', { n: plan.pairs.length }))}</p>` : ''}
        <button class="tbtn primary ss-big ss-approve-btn" data-ss-act="approve-request" id="ss-approve">${esc(T(op === 'move' ? 'ss.ap.approveMoveBtn' : op === 'copy' ? 'ss.ap.approveCopyBtn' : 'ss.ap.approveCatalogBtn', { n: plan.fileCount }))}</button>
        <p class="ss-note">${esc(T('ss.ap.reviewNote'))}</p>
        ${plan.excludedCount ? `<p class="ss-note">${esc(T('ss.ap.excludedNote', { n: plan.excludedCount }))}</p>` : ''}
      </section>
    </div>
    <section class="ss-ap-card ss-tx-list"><h3>${esc(T('ss.res.transactions'))}</h3>${txListHtml()}</section>
  </div>`;
}
function approvalRunningHtml() {
  const txn = ss.txn || ss.approval?.txn;
  const log = txn?.operationLog || [];
  const total = ss.plan?.entries.length || 1;
  return `<div class="ss-ap-wrap" id="ss-approval"><div class="ss-ap-card ss-run-card"><h3>${esc(T('ss.run.title'))}</h3><p class="ss-dim">${esc(T('ss.run.copying', { dest: txn?.destination || '' }))}</p><div class="ss-bar"><i id="ss-run-bar" style="width:${Math.round(log.length / total * 100)}%"></i></div><div class="ss-run-line"><span id="ss-run-file">${esc(txn?.current || '')}</span><span id="ss-run-count">${log.length} / ${ss.plan?.entries.length || ''}</span></div><ul class="ss-run-log">${log.map((l) => `<li class="ss-log-${esc(l.status)}"><span>${esc(l.filename)}</span><span>${esc(T('ss.status.' + l.status))}</span></li>`).join('')}</ul><p class="ss-note">${esc(T('ss.run.note'))}</p></div></div>`;
}
function updateApprovalProgressDom() {
  const txn = ss.txn; if (!txn) return;
  const log = txn.operationLog || [];
  const total = ss.plan?.entries.length || 1;
  const bar = ss.el?.querySelector('#ss-run-bar'); if (bar) bar.style.width = `${Math.round(log.length / total * 100)}%`;
  const cnt = ss.el?.querySelector('#ss-run-count'); if (cnt) cnt.textContent = `${log.length} / ${ss.plan?.entries.length || ''}`;
  const cur = ss.el?.querySelector('#ss-run-file'); if (cur) cur.textContent = txn.current || '';
  const list = ss.el?.querySelector('.ss-run-log');
  if (list) list.innerHTML = log.slice(-16).map((l) => `<li class="ss-log-${esc(l.status)}"><span>${esc(l.filename)}</span><span>${esc(T('ss.status.' + l.status))}</span></li>`).join('');
}
function logNote(l) {
  const parts = [];
  if (l.status === 'failed') parts.push(T('ss.reason.' + (l.reason || 'error')) + (l.message ? ` — ${l.message}` : ''));
  if (l.status === 'skipped') parts.push(T('ss.reason.conflict'));
  if (l.note === 'source-not-removed') parts.push(T('ss.note.sourceNotRemoved'));
  if (l.rollback === 'removed') parts.push(T('ss.rb.noteRemoved'));
  if (l.rollback === 'moved-not-restored') parts.push(T('ss.rb.noteMoved'));
  if (l.rollback === 'error') parts.push(T('ss.rb.noteError'));
  return parts.join(' · ');
}
function approvalResultHtml() {
  const txn = ss.txn || ss.approval?.txn;
  if (!txn) return '';
  const log = txn.operationLog || [];
  const count = (s) => log.filter((l) => l.status === s).length;
  const copied = count('copied'); const moved = count('moved'); const failed = count('failed'); const skipped = count('skipped'); const cataloged = count('catalog');
  const status = txn.operationStatus || 'completed';
  const cat = txn.catalog || {};
  const canRollback = !!(ss.txn?.destHandle) && log.some((l) => l.created && l.status === 'copied') && status !== 'rolled-back';
  const firstOk = (cat.imageIds || [])[0] || null;
  const typeKey = txn.operationType === 'catalog' ? 'ss.ap.opCatalog' : txn.operationType === 'move' ? 'ss.ap.opMove' : 'ss.ap.opCopy';
  return `<div class="ss-ap-wrap" id="ss-approval" data-status="${esc(status)}">
    <div class="ss-ap-card ss-res-card">
      <div class="ss-res-head"><h3 id="ss-res-status">${esc(T('ss.res.st.' + status))}</h3><span class="ss-chip">${esc(T(typeKey))}</span></div>
      <p class="ss-dim">${esc(T('ss.res.summary', { copied, moved, failed, skipped }))}</p>
      ${txn.fatal ? `<p class="ss-warn-box">${esc(T('ss.res.fatal', { msg: txn.fatal }))}</p>` : ''}
      ${!failed && !skipped && !txn.fatal ? `<p class="ss-ok-line">✓ ${esc(T('ss.res.noErrors'))}</p>` : ''}
      <div class="ss-ap-stats">
        <div><b>${txn.operationType === 'catalog' ? cataloged : copied + moved}</b><span>${esc(T(txn.operationType === 'catalog' ? 'ss.ap.opCatalog' : 'ss.res.done'))}</span></div>
        ${txn.operationType !== 'catalog' ? `<div><b>${copied}</b><span>${esc(T('ss.res.copied'))}</span></div>` : ''}
        ${txn.operationType === 'move' ? `<div><b>${moved}</b><span>${esc(T('ss.res.moved'))}</span></div>` : ''}
        <div><b>${skipped}</b><span>${esc(T('ss.res.skipped'))}</span></div>
        <div><b>${failed}</b><span>${esc(T('ss.res.failed'))}</span></div>
        <div><b>${cat.stored || 0}</b><span>${esc(T('ss.res.catalogAdded'))}</span></div>
      </div>
      ${cat.error ? `<p class="ss-warn-box">${esc(T('ss.res.catalogFail', { msg: cat.error }))}</p>` : ''}
      ${txn.rollback ? `<p class="ss-warn-box">${esc(T('ss.rb.done', { n: txn.rollback.removed, s: txn.rollback.skippedMoved, e: txn.rollback.errors }))}</p>` : ''}
      <div class="ss-res-actions">
        ${cat.stored ? `<button class="tbtn primary" data-ss-act="open-catalog" id="ss-open-catalog">${esc(T('ss.res.openCatalog'))}</button>` : ''}
        ${firstOk ? `<button class="tbtn" data-ss-act="open-edit" data-id="${esc(firstOk)}" id="ss-open-edit-approved">${esc(T('ss.res.openEdit'))}</button>` : ''}
        ${failed ? `<button class="tbtn" data-ss-act="retry-failed" id="ss-retry-failed">${esc(T('ss.res.retry', { n: failed }))}</button>` : ''}
        ${canRollback ? `<button class="tbtn ss-btn-danger" data-ss-act="rollback-request" id="ss-rollback">${esc(T('ss.res.rollback'))}</button>` : ''}
        <button class="tbtn" data-ss-act="approval-back">${esc(T('ss.ap.back'))}</button>
      </div>
      <h4>${esc(T('ss.res.log'))}</h4>
      <div class="ss-log-wrap"><table class="ss-log-table" id="ss-log-table"><thead><tr><th>${esc(T('ss.res.file'))}</th><th>${esc(T('ss.res.dest'))}</th><th>${esc(T('ss.res.status'))}</th><th>${esc(T('ss.res.note'))}</th></tr></thead><tbody>
        ${log.map((l) => `<tr class="ss-log-${esc(l.status)}" data-image="${esc(l.imageId || '')}"><td>${esc(l.filename)}</td><td class="ss-break">${esc(l.destRelative || '')}</td><td>${esc(T('ss.status.' + l.status))}</td><td>${esc(logNote(l))}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="ss-note">${esc(T('ss.res.approvalNote'))}</p>
    </div>
    <section class="ss-ap-card ss-tx-list"><h3>${esc(T('ss.res.transactions'))}</h3>${txListHtml()}</section>
  </div>`;
}

async function approveSelected() {
  const plan = ss.plan || computePlan(); ss.plan = plan;
  if (!plan.entries.length) return;
  let op = ss.opType;
  if (!ss.dest) op = 'catalog';
  if (op === 'move' && !plan.canMove) op = 'copy';
  await executeApproval(op);
}

async function addApprovedToCatalog(txn) {
  const logByImage = new Map((txn.operationLog || []).map((l) => [l.imageId, l]));
  const recs = [];
  for (const pid of (txn.selectedShotIds || [])) {
    const shot = shotByPrimary(pid);
    if (!shot) continue;
    const ok = shot.members.every((m) => { const l = logByImage.get(m.id); return l && ['copied', 'moved', 'catalog'].includes(l.status); });
    if (!ok) continue;
    const pre = await ssGet('smartPreviews', pid);
    if (!pre?.preview || !pre?.thumb) continue;
    const p = shot.primary; const meta = p.metadata || {};
    let file = null;
    try { file = await getSourceFile(p); } catch { file = null; }
    const log = logByImage.get(pid);
    const id = 'ssa_' + pid;
    const width = meta.width || 0; const height = meta.height || 0;
    const time = meta.captureTime || Date.now();
    recs.push({
      meta: {
        id, file: log?.destRelative || p.originalFilename, title: stemOf(p.originalFilename), width, height,
        mpx: width && height ? Math.round((width * height) / 10000) / 100 : 0,
        taken: new Date(time).toISOString(), time, added: Date.now(), local: true, raw: !!p.raw,
        camera: meta.camera || '', lens: meta.lens || '', takenExif: meta.takenExif || 0, previewFrom: meta.previewFrom || '',
        size: p.fileSize || 0, project: false, smartSort: true, smartSession: ss.session.id, srcName: ss.session.sourceLabel || '',
      },
      preview: pre.preview, thumb: pre.thumb, original: file, originalName: p.originalFilename, raw: !!p.raw, size: p.fileSize || 0,
    });
  }
  let res = { ids: [], stored: 0, failed: 0 };
  if (recs.length && ss.bridge?.addApproved) {
    try { res = (await ss.bridge.addApproved(recs)) || res; }
    catch (err) { res = { ids: [], stored: 0, failed: recs.length, error: String(err?.message || err).slice(0, 200) }; }
  }
  res.ids = res.ids || [];
  res.imageIds = res.ids.map((id) => String(id).replace(/^ssa_/, ''));
  res.records = recs.map((r) => ({ id: r.meta.id, title: r.meta.title }));
  for (const pid of res.imageIds) {
    const img = imgById(pid);
    if (img) { img.approvedAt = Date.now(); img.catalogId = 'ssa_' + pid; img.approvalTx = txn.id; img.updatedAt = Date.now(); await ssPut('smartImages', plainImage(img)); }
  }
  if (txn.operationType !== 'catalog' && ss.dest && ss.bridge?.registerFolder) {
    try {
      const rootRes = await ss.bridge.registerFolder(ss.dest, ss.destName || ss.dest.name || 'Smart Sort');
      txn.catalogFolders = rootRes ? [rootRes] : [];
      const tops = new Set();
      for (const e of (ss.plan?.entries || [])) if (e.folderPath.length) tops.add(e.folderPath[0]);
      for (const top of tops) {
        try {
          const sub = await ss.dest.getDirectoryHandle(top, { create: false });
          const r = await ss.bridge.registerFolder(sub, top);
          if (r) txn.catalogFolders.push(r);
        } catch { /* subfolder could not be registered; root still is */ }
      }
    } catch (err) { txn.catalogFolderError = String(err?.message || err).slice(0, 160); }
  }
  return res;
}

async function executeApproval(op) {
  if (ss.approvalBusy) return;
  const plan = ss.plan || computePlan();
  ss.plan = plan;
  if (!plan.entries.length) return;
  ss.approvalBusy = true;
  ss.modal = null;
  ss.approval = { view: 'running', txn: null };
  const txn = {
    id: uid('txn'), importSessionId: ss.session.id,
    destination: op === 'catalog' ? T('ss.ap.destCatalog') : (ss.destName || 'destination'),
    selectedImageIds: plan.entries.map((e) => e.imageId), selectedShotIds: plan.selectedPrimaryIds,
    folderStructure: plan.tree, operationType: op, approvalTimestamp: Date.now(),
    operationStatus: 'in-progress', operationLog: [], conflictPolicy: ss.conflictPolicy,
    sourceLabel: ss.session.sourceLabel || '', destName: ss.destName || '',
    destHandle: op === 'catalog' ? null : ss.dest, current: '', autoRenamed: 0,
  };
  ss.txn = txn;
  ss.approval.txn = txn;
  await saveTx(txn);
  ss.mode = 'approval';
  renderAll();
  let copied = 0, moved = 0, skipped = 0, failed = 0;
  try {
    if (op === 'catalog') {
      for (const entry of plan.entries) {
        const img = imgById(entry.imageId); if (!img) continue;
        txn.operationLog.push({ imageId: entry.imageId, filename: entry.filename, source: img.sourceLocation, folderPath: entry.folderPath, destRelative: entry.destRelative, bytes: entry.size, status: 'catalog', created: false });
        updateApprovalProgressDom();
        await yieldFrame();
      }
    } else {
      const dest = ss.dest;
      if (!dest) throw Object.assign(new Error('no destination'), { code: 'destination' });
      const okPerm = await ensurePermission(dest, 'readwrite');
      if (!okPerm) throw Object.assign(new Error('destination permission'), { code: 'dest-permission' });
      const usedByDir = new Map();
      const dirCache = new Map();
      for (const entry of plan.entries) {
        const img = imgById(entry.imageId);
        txn.current = entry.filename;
        updateApprovalProgressDom();
        await yieldFrame();
        const log = { imageId: entry.imageId, filename: entry.filename, source: img?.sourceLocation || '', folderPath: entry.folderPath, destRelative: entry.destRelative, bytes: entry.size, status: 'pending', created: false };
        let freshDir = null; let freshName = '';
        try {
          if (!img) throw Object.assign(new Error('missing image'), { code: 'source-unavailable' });
          const srcFile = await getSourceFile(img);
          const dirKey = entry.folderPath.join('/');
          if (!dirCache.has(dirKey)) dirCache.set(dirKey, await getDirForPath(dest, entry.folderPath, true));
          const dir = dirCache.get(dirKey);
          if (!usedByDir.has(dirKey)) usedByDir.set(dirKey, new Set());
          const used = usedByDir.get(dirKey);
          let finalName = entry.filename;
          if ((await existsIn(dir, finalName)) || used.has(finalName)) {
            if (ss.conflictPolicy === 'skip') {
              log.status = 'skipped'; skipped++;
              txn.operationLog.push(log);
              await saveTx(txn); updateApprovalProgressDom();
              continue;
            }
            finalName = await uniqueNameIn(dir, finalName, used);
            log.renamedFrom = entry.filename;
            txn.autoRenamed = (txn.autoRenamed || 0) + 1;
          }
          used.add(finalName);
          log.destRelative = [...entry.folderPath, finalName].join('/');
          log.destName = finalName;
          const target = await dir.getFileHandle(finalName, { create: true });
          freshDir = dir; freshName = finalName;
          const w = await target.createWritable();
          try { await w.write(srcFile); await w.close(); } catch (werr) { try { await w.abort?.(); } catch { /* ignore */ } throw werr; }
          const written = await target.getFile();
          const verified = await verifyCopy(srcFile, written);
          if (!verified) {
            try { await dir.removeEntry(finalName); } catch { /* leave for conflict policy next run */ }
            freshDir = null;
            log.status = 'failed'; log.reason = 'verification'; failed++;
            txn.operationLog.push(log);
            await saveTx(txn); updateApprovalProgressDom();
            continue;
          }
          log.created = true; log.verified = true; freshDir = null;
          if (op === 'move') {
            try {
              let srcDir = img._dirHandle || null;
              let srcHandle = img._fileHandle || null;
              if (!srcDir || !srcHandle) {
                let srcMeta = null;
                try { srcMeta = await ssGet('smartSources', log.imageId); } catch { srcMeta = null; }
                srcDir = srcDir || srcMeta?.dir || null;
                srcHandle = srcHandle || srcMeta?.handle || null;
              }
              if (!srcDir || !srcHandle) throw Object.assign(new Error('no source handle'), { code: 'move-unavailable' });
              const okw = await ensurePermission(srcDir, 'readwrite');
              if (!okw) throw Object.assign(new Error('source write permission'), { code: 'move-permission' });
              await srcDir.removeEntry(img.originalFilename);
              log.status = 'moved'; moved++;
            } catch (merr) {
              log.status = 'copied'; log.note = 'source-not-removed'; copied++;
              log.message = merr?.code || merr?.message || '';
            }
          } else { log.status = 'copied'; copied++; }
          txn.operationLog.push(log);
          await saveTx(txn);
        } catch (err) {
          if (freshDir) { try { await freshDir.removeEntry(freshName); } catch { /* leave for conflict policy next run */ } }
          log.status = 'failed'; log.reason = reasonCode(err);
          log.message = String(err?.message || err || '').slice(0, 220); failed++;
          txn.operationLog.push(log);
          await saveTx(txn);
        }
        updateApprovalProgressDom();
        await yieldFrame();
      }
    }
  } catch (err) { txn.fatal = String(err?.message || err || '').slice(0, 260); }
  try { txn.catalog = await addApprovedToCatalog(txn); }
  catch (err) { txn.catalog = { ids: [], stored: 0, failed: 0, error: String(err?.message || err).slice(0, 200) }; }
  const okCount = txn.operationLog.filter((l) => ['copied', 'moved', 'catalog'].includes(l.status)).length;
  txn.operationStatus = txn.fatal ? 'failed' : (failed > 0 ? (okCount > 0 ? 'partial' : 'failed') : 'completed');
  txn.completedAt = Date.now();
  txn.current = '';
  await saveTx(txn);
  ss.approvalBusy = false;
  ss.approval = { view: 'result', txn };
  await loadTxns();
  await saveSession();
  renderAll();
}

async function retryFailed() {
  const txn = ss.txn;
  if (!txn || ss.approvalBusy) return;
  const failedLogs = (txn.operationLog || []).filter((l) => l.status === 'failed');
  if (!failedLogs.length) return;
  if (txn.operationType === 'catalog') {
    // Catalog-only retry: simply try adding approved again.
    try { txn.catalog = await addApprovedToCatalog(txn); } catch (err) { txn.catalog = { ids: [], stored: 0, failed: 0, error: String(err?.message || err).slice(0, 200) }; }
    await saveTx(txn); await loadTxns(); renderAll(); return;
  }
  ss.approvalBusy = true;
  ss.approval = { view: 'running', txn };
  ss.txn = txn;
  renderAll();
  const dest = ss.dest;
  if (!dest) { ss.approvalBusy = false; ss.approval = { view: 'result', txn }; renderAll(); toast(T('ss.ap.destErr')); return; }
  const okPerm = await ensurePermission(dest, 'readwrite');
  if (!okPerm) { ss.approvalBusy = false; ss.approval = { view: 'result', txn }; renderAll(); toast(T('ss.err.destPerm')); return; }
  const usedByDir = new Map();
  for (const l of failedLogs) {
    const entry = (ss.plan?.entries || []).find((e) => e.imageId === l.imageId) || { imageId: l.imageId, filename: l.filename, folderPath: l.folderPath || [], destRelative: l.destRelative };
    const img = imgById(l.imageId);
    txn.current = entry.filename;
    updateApprovalProgressDom();
    await yieldFrame();
    const dirKey = entry.folderPath.join('/');
    let freshDir = null; let freshName = '';
    try {
      if (!img) throw Object.assign(new Error('missing image'), { code: 'source-unavailable' });
      const srcFile = await getSourceFile(img);
      const dir = await getDirForPath(dest, entry.folderPath, true);
      if (!usedByDir.has(dirKey)) usedByDir.set(dirKey, new Set());
      const used = usedByDir.get(dirKey);
      let finalName = entry.filename;
      if ((await existsIn(dir, finalName)) || used.has(finalName)) {
        if (ss.conflictPolicy === 'skip') { l.status = 'skipped'; l.reason = 'conflict'; l.message = ''; await saveTx(txn); updateApprovalProgressDom(); continue; }
        finalName = await uniqueNameIn(dir, finalName, used);
        l.renamedFrom = entry.filename;
      }
      used.add(finalName);
      l.destRelative = [...entry.folderPath, finalName].join('/');
      l.destName = finalName;
      const target = await dir.getFileHandle(finalName, { create: true });
      freshDir = dir; freshName = finalName;
      const w = await target.createWritable();
      try { await w.write(srcFile); await w.close(); } catch (werr) { try { await w.abort?.(); } catch { /* ignore */ } throw werr; }
      const written = await target.getFile();
      if (!(await verifyCopy(srcFile, written))) {
        try { await dir.removeEntry(finalName); } catch { /* leave for conflict policy next run */ }
        freshDir = null;
        l.status = 'failed'; l.reason = 'verification'; await saveTx(txn); updateApprovalProgressDom(); continue;
      }
      l.created = true; l.verified = true; l.reason = ''; l.message = ''; freshDir = null;
      if (txn.operationType === 'move') {
        try {
          let srcDir = img._dirHandle || null;
          let srcHandle = img._fileHandle || null;
          if (!srcDir || !srcHandle) {
            let srcMeta = null;
            try { srcMeta = await ssGet('smartSources', l.imageId); } catch { srcMeta = null; }
            srcDir = srcDir || srcMeta?.dir || null;
            srcHandle = srcHandle || srcMeta?.handle || null;
          }
          const okw = srcDir ? await ensurePermission(srcDir, 'readwrite') : false;
          if (!srcDir || !srcHandle || !okw) throw Object.assign(new Error('source write permission'), { code: 'move-permission' });
          await srcDir.removeEntry(img.originalFilename);
          l.status = 'moved';
        } catch { l.status = 'copied'; l.note = 'source-not-removed'; }
      } else l.status = 'copied';
    } catch (err) {
      if (freshDir) { try { await freshDir.removeEntry(freshName); } catch { /* leave for conflict policy next run */ } }
      l.status = 'failed'; l.reason = reasonCode(err); l.message = String(err?.message || err || '').slice(0, 220);
    }
    await saveTx(txn);
    updateApprovalProgressDom();
    await yieldFrame();
  }
  try { txn.catalog = await addApprovedToCatalog(txn); }
  catch (err) { txn.catalog = { ids: [], stored: 0, failed: 0, error: String(err?.message || err).slice(0, 200) }; }
  const failed = txn.operationLog.filter((l) => l.status === 'failed').length;
  const okCount = txn.operationLog.filter((l) => ['copied', 'moved', 'catalog'].includes(l.status)).length;
  txn.operationStatus = failed > 0 ? (okCount > 0 ? 'partial' : 'failed') : 'completed';
  txn.current = '';
  await saveTx(txn);
  ss.approvalBusy = false;
  ss.approval = { view: 'result', txn };
  await loadTxns();
  renderAll();
}

async function rollbackTxn() {
  const txn = ss.txn;
  if (!txn || ss.approvalBusy) return;
  ss.modal = null;
  const dest = txn.destHandle || (ss.dest && txn.destination === ss.destName ? ss.dest : null);
  if (!dest) { toast(T('ss.rb.noHandle')); renderAll(); return; }
  const okp = await ensurePermission(dest, 'readwrite');
  if (!okp) { toast(T('ss.err.destPerm')); renderAll(); return; }
  const created = (txn.operationLog || []).filter((l) => l.created && l.status === 'copied');
  let removed = 0; let errors = 0; let skippedMoved = 0;
  for (const l of txn.operationLog || []) {
    if (l.status === 'moved' && l.created) { l.rollback = 'moved-not-restored'; skippedMoved++; continue; }
    if (!(l.created && l.status === 'copied')) continue;
    try {
      const segs = (l.destRelative || '').split('/');
      const dir = await getDirForPath(dest, segs.slice(0, -1), false);
      await dir.removeEntry(segs[segs.length - 1]);
      l.rollback = 'removed'; removed++;
    } catch (err) { l.rollback = 'error'; l.rollbackError = String(err?.message || err).slice(0, 120); errors++; }
  }
  txn.rollback = { at: Date.now(), removed, errors, skippedMoved, attempted: created.length };
  if (removed && !errors) txn.operationStatus = 'rolled-back';
  await saveTx(txn);
  await loadTxns();
  renderAll();
  toast(T('ss.rb.done', { n: removed, s: skippedMoved, e: errors }));
}

async function viewTxn(id) {
  const all = await ssAll('smartTx');
  const found = all.find((t) => t.id === id);
  if (!found) return;
  ss.txn = (ss.txn && ss.txn.id === found.id) ? ss.txn : found;
  ss.approval = { view: 'result', txn: ss.txn };
  ss.mode = 'approval';
  renderAll();
}

/* ----------------------------------------------------------------- events ---- */
async function pickFsFolder() {
  if (!canUseFs()) { toast(T('ss.imp.folderFallback')); return; }
  try {
    const h = await window.showDirectoryPicker({ id: 'joy-smartsort-src', mode: 'read' });
    if (!h) return;
    const ok = await ensurePermission(h, 'read');
    if (!ok) { toast(T('ss.toast.srcPerm')); return; }
    await importFsDirectory(h, h.name || 'folder');
  } catch (err) {
    if (err?.name !== 'AbortError') { console.warn('Smart Sort: folder pick failed', err); toast(T('ss.toast.importFailed')); }
  }
}
function refreshGridOnly() {
  const sc = ss.el?.querySelector('#ss-grid-scroll');
  if (!sc) return;
  const list = visibleShots();
  const cnt = ss.el?.querySelector('.ss-count');
  if (cnt) cnt.textContent = T('ss.tb.visibleN', { n: list.length });
  sc.innerHTML = gridHtml();
  requestAnimationFrame(() => observeThumbs());
}
async function toggleApproveShot(id, force) {
  const p = imgById(id);
  if (!p) return;
  const prim = primaryOf(p);
  const shot = shotByPrimary(prim.id);
  if (!shot) return;
  const next = force !== undefined ? force : !prim.selectedForApproval;
  const ok = await applyOpAll(next ? 'ss.hist.mark' : 'ss.hist.exclude', () => { for (const m of shot.members) m.selectedForApproval = next; });
  if (ok) { await saveSession(); renderAll(); }
}
async function quickOverride(id, cls) {
  const p = imgById(id);
  if (!p) return;
  const prim = primaryOf(p);
  const shot = shotByPrimary(prim.id);
  if (!shot) return;
  const next = prim.manualClassification === cls ? null : cls;
  const ok = await applyOpAll('ss.hist.classify', () => { for (const m of shot.members) m.manualClassification = next; });
  if (ok) { await saveSession(); renderAll(); }
}
function shiftCompare(delta) {
  const members = groupMembers(ss.compare.groupId);
  if (members.length < 2) return;
  ss.compare.focusIdx = ((ss.compare.focusIdx || 0) + delta + members.length) % members.length;
  renderAll();
  requestAnimationFrame(() => {
    const pane = ss.el?.querySelector('.ss-pane.focused');
    if (pane) { try { pane.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch { /* ignore */ } }
  });
}
async function modalOk() {
  const m = ss.modal;
  if (!m) return;
  if (m.type === 'folder-new') {
    const v = ss.el?.querySelector('#ss-modal-input')?.value || '';
    ss.modal = null;
    await createFolder(v, m.parentId || null, m.moveIds || null);
    return;
  }
  if (m.type === 'folder-rename') {
    const v = ss.el?.querySelector('#ss-modal-input')?.value || '';
    ss.modal = null;
    await renameFolder(m.id, v);
    return;
  }
  if (m.type === 'folder-merge') {
    const v = ss.el?.querySelector('#ss-modal-select')?.value || '';
    if (!v) return;
    ss.modal = null;
    await mergeFolders(m.sourceId, v);
    return;
  }
  if (m.type === 'folder-split') {
    const v = ss.el?.querySelector('#ss-modal-input')?.value || '';
    ss.modal = null;
    await splitSelection(m.id, v);
    return;
  }
  if (m.type === 'folder-delete') {
    ss.modal = null;
    await deleteFolder(m.id);
    return;
  }
}
async function saveSettingsModal() {
  const mode = ss.el?.querySelector('input[name="ss-prov"]:checked')?.value || 'local';
  const endpoint = (ss.el?.querySelector('#ss-set-endpoint')?.value || '').trim();
  const key = ss.el?.querySelector('#ss-set-key')?.value || '';
  if (mode === 'remote' && !/^https?:\/\//i.test(endpoint)) { toast(T('ss.set.badEndpoint')); return; }
  ss.provider.mode = mode === 'remote' ? 'remote' : 'local';
  ss.provider.endpoint = endpoint;
  ss.provider.key = key;
  saveProvider();
  ss.modal = null;
  renderAll();
  toast(T('ss.toast.settingsSaved'));
}
async function handleClick(e) {
  if (e.target?.id === 'ss-modal' && ss.modal && !['confirm-approval', 'rollback-confirm'].includes(ss.modal.type)) { closeModal(); return; }
  const el = e.target?.closest?.('[data-ss-act]');
  if (!el || !ss.el?.contains(el)) return;
  const act = el.dataset.ssAct;
  const id = el.dataset.id || '';
  switch (act) {
    case 'close': if (ss.bridge?.closeSmart) ss.bridge.closeSmart(); else closeSmart(); break;
    case 'add-photos': { const inp = ss.el.querySelector('#ss-file-input'); if (inp) inp.click(); break; }
    case 'add-folder': {
      if (canUseFs()) pickFsFolder();
      else { const inp = ss.el.querySelector('#ss-folder-input'); if (inp) inp.click(); }
      break;
    }
    case 'pick-fs-folder': pickFsFolder(); break;
    case 'cancel-import': ss.importCancel = true; break;
    case 'analyze': startAnalysis(); break;
    case 'cancel-analysis': cancelAnalysis(); break;
    case 'undo': await undo(); break;
    case 'redo': await redo(); break;
    case 'shortcuts': openModal({ type: 'shortcuts' }); break;
    case 'review': openApproval(); break;
    case 'nav': {
      const vt = el.dataset.view || 'all';
      const vid = id || null;
      if (vt === 'cls') ss.view = { type: 'cls', id: vid };
      else if (vt === 'folder' || vt === 'sug') ss.view = { type: vt, id: vid };
      else ss.view = { type: vt, id: null };
      ss.sel.clear();
      if (ss.mode === 'compare') ss.mode = 'grid';
      renderAll();
      break;
    }
    case 'new-folder': openModal({ type: 'folder-new', parentId: el.dataset.parent || null, moveIds: null }); break;
    case 'accept-sug': await acceptSuggestion(id); break;
    case 'reject-sug': await rejectSuggestion(id); break;
    case 'folder-menu': openModal({ type: 'folder-menu', id }); break;
    case 'menu-rename': openModal({ type: 'folder-rename', id }); break;
    case 'menu-subfolder': openModal({ type: 'folder-new', parentId: id, moveIds: null }); break;
    case 'menu-merge': openModal({ type: 'folder-merge', sourceId: id }); break;
    case 'menu-split': { const f = folderById(id); openModal({ type: 'folder-split', id, name: T('ss.folder.splitDefault', { name: f?.name || '' }) }); break; }
    case 'menu-delete': openModal({ type: 'folder-delete', id }); break;
    case 'modal-close': closeModal(); break;
    case 'modal-ok': await modalOk(); break;
    case 'settings-save': await saveSettingsModal(); break;
    case 'open-settings': openModal({ type: 'settings' }); break;
    case 'show-issues': openModal({ type: 'issues', issues: ss.session.importIssues || [] }); break;
    case 'toggle-sel': {
      if (ss.sel.has(id)) ss.sel.delete(id); else ss.sel.add(id);
      renderAll();
      break;
    }
    case 'focus': ss.focusId = id; renderAll(); break;
    case 'focus-clear': ss.focusId = null; renderAll(); break;
    case 'toggle-approve':
    case 'pane-approve': await toggleApproveShot(id); break;
    case 'override': {
      const p = imgById(id); if (!p) break;
      const cls = el.dataset.cls;
      const shot = shotByPrimary(primaryOf(p).id);
      if (!shot) break;
      const ok = await applyOpAll('ss.hist.classify', () => { for (const m of shot.members) m.manualClassification = cls; });
      if (ok) { await saveSession(); renderAll(); }
      break;
    }
    case 'override-clear': {
      const p = imgById(id); if (!p) break;
      const shot = shotByPrimary(primaryOf(p).id);
      if (!shot) break;
      const ok = await applyOpAll('ss.hist.clearOverride', () => { for (const m of shot.members) m.manualClassification = null; });
      if (ok) { await saveSession(); renderAll(); }
      break;
    }
    case 'sel-all-visible': { for (const s of visibleShots()) ss.sel.add(s.id); renderAll(); break; }
    case 'sel-clear': ss.sel.clear(); renderAll(); break;
    case 'sel-mark': await markForApproval(null, true); break;
    case 'sel-exclude': await markForApproval(null, false); break;
    case 'sel-remove-folder': await removeFromFolders(); break;
    case 'bulk-class': await bulkClassify(el.dataset.cls || null); break;
    case 'split-open': {
      const folderId = ss.view.type === 'folder' ? ss.view.id : null;
      if (!folderId) break;
      if (!shotsOfSelection().length) { toast(T('ss.toast.selectFirst')); break; }
      const f = folderById(folderId);
      openModal({ type: 'folder-split', id: folderId, name: T('ss.folder.splitDefault', { name: f?.name || '' }) });
      break;
    }
    case 'clear-filters': ss.search = ''; ss.filter = 'all'; renderAll(); break;
    case 'compare-open': ss.compare = { groupId: el.dataset.gid || '', focusIdx: 0, zoom: 1, full: false }; ss.mode = 'compare'; renderAll(); break;
    case 'compare-close': ss.mode = 'grid'; ss.compare.full = false; renderAll(); break;
    case 'compare-prev': shiftCompare(-1); break;
    case 'compare-next': shiftCompare(1); break;
    case 'compare-full': ss.compare.full = !ss.compare.full; renderAll(); break;
    case 'zoom-in': ss.compare.zoom = Math.min(4, (ss.compare.zoom || 1) + 0.5); renderAll(); break;
    case 'zoom-out': ss.compare.zoom = Math.max(1, (ss.compare.zoom || 1) - 0.5); renderAll(); break;
    case 'zoom-reset': ss.compare.zoom = 1; renderAll(); break;
    case 'detach': {
      await detachFromGroup(id);
      if (ss.mode === 'compare' && groupMembers(ss.compare.groupId).length < 2) { ss.mode = 'grid'; ss.compare.full = false; renderAll(); }
      break;
    }
    case 'rejoin': await rejoinGroup(id); break;
    case 'keepall': await keepAllInGroup(el.dataset.gid); break;
    case 'approval-back': if (!ss.approvalBusy) backToWorkspace(); break;
    case 'choose-dest': await chooseDestination(); break;
    case 'approve-request': openModal({ type: 'confirm-approval', op: ss.opType === 'move' ? 'move' : (ss.dest && ss.opType !== 'catalog' ? 'copy' : (ss.dest && ss.opType === 'catalog' ? 'catalog' : 'catalog')) }); break;
    case 'confirm-approve-go': { const op = ss.modal?.op || ss.opType; await askApproveGo(op); break; }
    case 'retry-failed': await retryFailed(); break;
    case 'rollback-request': openModal({ type: 'rollback-confirm', txn: ss.txn }); break;
    case 'confirm-rollback-go': await rollbackTxn(); break;
    case 'view-tx': await viewTxn(id); break;
    case 'open-catalog': if (ss.bridge?.openCatalog) ss.bridge.openCatalog(); break;
    case 'open-edit': { const p = imgById(id); if (p?.catalogId && ss.bridge?.openEdit) ss.bridge.openEdit(p.catalogId); break; }
    default: break;
  }
}
async function askApproveGo(op) {
  ss.modal = null;
  if (op === 'move' && ss.plan?.canMove) ss.opType = 'move';
  else if (op === 'copy' && ss.dest) ss.opType = 'copy';
  else ss.opType = 'catalog';
  await approveSelected();
}
async function handleChange(e) {
  const t = e.target;
  if (!t?.id && !t?.name) return;
  if (t.id === 'ss-file-input') {
    const files = Array.from(t.files || []);
    t.value = '';
    if (!files.length) return;
    const label = files.length > 1 ? T('ss.session.filesN', { n: files.length }) : files[0].name;
    await importFileList(files, label, 'files');
    return;
  }
  if (t.id === 'ss-folder-input') {
    const files = Array.from(t.files || []);
    const label = files[0]?.webkitRelativePath?.split('/')[0] || T('ss.session.folderLabel');
    t.value = '';
    if (files.length) await importFileList(files, label, 'folder-input');
    return;
  }
  if (t.id === 'ss-sort') { ss.sort = t.value; renderAll(); return; }
  if (t.id === 'ss-filter') { ss.filter = t.value; renderAll(); return; }
  if (t.id === 'ss-conflict-policy') { ss.conflictPolicy = t.value === 'skip' ? 'skip' : 'rename'; renderAll(); return; }
  if (t.id === 'ss-move-select') {
    const v = t.value;
    if (!v) return;
    const ids = selectedPrimaryIds();
    if (!ids.length) return;
    if (v === '__unsorted') await moveShotsToFolder(ids, null);
    else if (v === '__new') openModal({ type: 'folder-new', parentId: null, moveIds: ids });
    else await moveShotsToFolder(ids, v);
    return;
  }
  if (t.name === 'ss-op' && t.type === 'radio') {
    const v = t.value;
    if (v === 'copy' && !ss.dest) return;
    if (v === 'move' && !ss.plan?.canMove) return;
    ss.opType = v;
    renderAll();
    return;
  }
  if (t.name === 'ss-prov' && t.type === 'radio') {
    ss.provider.mode = t.value === 'remote' ? 'remote' : 'local';
    const fields = ss.el.querySelector('.ss-remote-fields');
    if (fields) fields.classList.toggle('off', t.value !== 'remote');
    if (t.value === 'remote') ss.el.querySelector('#ss-set-endpoint')?.focus();
  }
}
function handleKeydown(e) {
  const tag = (e.target?.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
  if (ss.modal) {
    if (e.key === 'Escape') {
      if (!['confirm-approval', 'rollback-confirm'].includes(ss.modal.type)) { e.preventDefault(); closeModal(); }
      return;
    }
    if (e.key === 'Enter' && ['folder-new', 'folder-rename', 'folder-split'].includes(ss.modal.type) && tag === 'input') { e.preventDefault(); modalOk(); }
    return;
  }
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); redo(); return; }
  if (typing) { if (e.key === 'Escape') e.target.blur(); return; }
  if (ss.mode === 'compare') {
    if (e.key === 'ArrowLeft') { e.preventDefault(); shiftCompare(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); shiftCompare(1); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); ss.compare.zoom = Math.min(4, (ss.compare.zoom || 1) + 0.5); renderAll(); }
    else if (e.key === '-') { e.preventDefault(); ss.compare.zoom = Math.max(1, (ss.compare.zoom || 1) - 0.5); renderAll(); }
    else if (e.key === '0') { e.preventDefault(); ss.compare.zoom = 1; renderAll(); }
    else if (e.key.toLowerCase() === 'f') { e.preventDefault(); ss.compare.full = !ss.compare.full; renderAll(); }
    else if (e.key === 'Escape') { e.preventDefault(); if (ss.compare.full) { ss.compare.full = false; renderAll(); } else { ss.mode = 'grid'; renderAll(); } }
    return;
  }
  if (ss.mode === 'approval') { if (e.key === 'Escape' && !ss.approvalBusy) backToWorkspace(); return; }
  if (tag === 'button' && e.key === ' ') return;
  const list = visibleShots();
  if (!list.length) return;
  const idx = list.findIndex((s) => s.id === ss.focusId);
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    const next = idx < 0 ? (e.key === 'ArrowRight' ? 0 : list.length - 1) : (idx + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length;
    ss.focusId = list[next].id;
    renderAll();
    requestAnimationFrame(() => { ss.el?.querySelector('.ss-card.focused')?.scrollIntoView({ block: 'nearest' }); });
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    if (ss.focusId) { ss.focusId = null; renderAll(); }
    else if (ss.sel.size) { ss.sel.clear(); renderAll(); }
    return;
  }
  if (ss.focusId) {
    const k = e.key.toLowerCase();
    if (e.key === ' ') { e.preventDefault(); if (ss.sel.has(ss.focusId)) ss.sel.delete(ss.focusId); else ss.sel.add(ss.focusId); renderAll(); }
    else if (k === 'p') { e.preventDefault(); toggleApproveShot(ss.focusId); }
    else if (k === 'x') { e.preventDefault(); toggleApproveShot(ss.focusId, false); }
    else if (['1', '2', '3', '4'].includes(e.key)) { e.preventDefault(); quickOverride(ss.focusId, ['green', 'yellow', 'red', 'uncertain'][+e.key - 1]); }
    else if (k === 'c') {
      const p = imgById(ss.focusId);
      if (p && p.similarityGroupId && !p.noSimGroup && groupMembers(p.similarityGroupId).length >= 2) {
        e.preventDefault();
        ss.compare = { groupId: p.similarityGroupId, focusIdx: 0, zoom: 1, full: false };
        ss.mode = 'compare';
        renderAll();
      }
    }
  }
}
let panState = null;
function panDown(e) {
  if (ss.mode !== 'compare' || (ss.compare.zoom || 1) <= 1) return;
  const stage = e.target?.closest?.('.ss-pane-stage');
  if (!stage) return;
  panState = { stage, x: e.clientX, y: e.clientY, left: stage.scrollLeft, top: stage.scrollTop };
  stage.classList.add('panning');
}
function panMove(e) {
  if (!panState) return;
  panState.stage.scrollLeft = panState.left - (e.clientX - panState.x);
  panState.stage.scrollTop = panState.top - (e.clientY - panState.y);
}
function panUp() {
  if (panState) { panState.stage.classList.remove('panning'); panState = null; }
}

/* ------------------------------------------------------------------- init ---- */
export function initSmartSort(opts = {}) {
  if (opts.bridge) ss.bridge = { ...(ss.bridge || {}), ...opts.bridge };
  ss.el = document.getElementById('ss-root');
  if (!ss.el) return;
  if (ss.inited) return;
  ss.inited = true;
  ss.el.addEventListener('click', handleClick);
  ss.el.addEventListener('change', handleChange);
  ss.el.addEventListener('input', (e) => { if (e.target?.id === 'ss-search') { ss.search = e.target.value; refreshGridOnly(); } });
  ss.el.addEventListener('keydown', handleKeydown);
  ss.el.addEventListener('pointerdown', panDown);
  window.addEventListener('pointermove', panMove);
  window.addEventListener('pointerup', panUp);
  loadProvider();
}
export function rerenderSmartSort() {
  if (!ss.active || !ss.el || ss.el.hidden) return;
  renderAll();
}
export function getSmartSnapshot() {
  return {
    active: ss.active, inited: ss.inited, mode: ss.mode, view: ss.view, search: ss.search, sort: ss.sort, filter: ss.filter,
    session: ss.session ? {
      id: ss.session.id, name: ss.session.name, status: ss.session.status, sourceLabel: ss.session.sourceLabel,
      imageCount: ss.session.imageCount, analysis: ss.session.analysis, analysisProgress: ss.session.analysisProgress,
      undo: (ss.session.undoStack || []).length, redo: (ss.session.redoStack || []).length, issues: ss.session.importIssues || [],
    } : null,
    images: ss.images.map((i) => {
      const prim = primaryOf(i);
      return {
        id: i.id, name: i.originalFilename, source: i.sourceLocation, primaryId: i.primaryId || null, pair: !!i.rawJpegPairId,
        status: i.analysisStatus, cls: effClass(prim), manual: i.manualClassification || null, folderId: i.folderId || null,
        proposed: i.proposedFolderId || null, keep: !!i.selectedForApproval, noSimGroup: !!i.noSimGroup, simGroup: prim.similarityGroupId || null,
        approvedAt: i.approvedAt || 0, catalogId: i.catalogId || null, originalStored: !!i.originalStored, handleAvailable: !!i.handleAvailable,
        metadata: i.metadata, error: i.analysisError || '',
        analysis: prim.analysis ? {
          cls: prim.analysis.classification, conf: prim.analysis.confidence, genre: prim.analysis.genre,
          reasons: prim.analysis.reasons, subjects: prim.analysis.subjects, provider: prim.analysis.provider,
          hash: prim.analysis.hash || prim.analysis.metrics?.hash || '', score: prim.analysis.metrics?.score,
          custom: prim.analysis.customExplanation || '', host: prim.analysis.endpointHost || '',
        } : null,
      };
    }),
    folders: ss.folders.map((f) => ({ id: f.id, name: f.name, parentId: f.parentFolderId || null, suggested: !!f.isAISuggested, accepted: !!f.accepted, rejected: !!f.rejected, userModified: !!f.userModified })),
    sel: [...ss.sel], focusId: ss.focusId, compare: { ...ss.compare },
    approval: ss.approval ? { view: ss.approval.view, txnId: ss.approval.txn?.id || null } : null,
    txn: ss.txn ? {
      id: ss.txn.id, op: ss.txn.operationType, status: ss.txn.operationStatus, dest: ss.txn.destination,
      log: (ss.txn.operationLog || []).map((l) => ({ file: l.filename, dest: l.destRelative, status: l.status, reason: l.reason || '', note: l.note || '', rollback: l.rollback || '', created: !!l.created })),
      catalog: ss.txn.catalog || null, rollback: ss.txn.rollback || null, fatal: ss.txn.fatal || '',
    } : null,
    plan: ss.plan ? {
      selected: ss.plan.selectedCount, files: ss.plan.fileCount, excluded: ss.plan.excludedCount, pairs: ss.plan.pairs.length,
      dupGroups: ss.plan.potentialDupCount, dupNames: ss.plan.dupNames, conflictsExisting: (ss.plan.conflictsExisting || []).map((c) => c.key),
      bytes: ss.plan.bytes, canMove: ss.plan.canMove,
    } : null,
    dest: ss.destName || '', opType: ss.opType, conflictPolicy: ss.conflictPolicy, liveFiles: ss.liveFiles.size,
    provider: { mode: ss.provider.mode, endpoint: ss.provider.endpoint, hasKey: !!ss.provider.key },
    projectBusy: false,
    counts: counts(),
  };
}
export function getSmartBridgeForTests() { return { ss }; }

