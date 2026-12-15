const DB_NAME = 'joy.library.v1';
const DB_VERSION = 3;
const STORE = 'photos';
const FOLDERS = 'folders';
const THUMBS = 'thumbs';
const SMART_STORES = ['smartSessions', 'smartImages', 'smartPreviews', 'smartFolders', 'smartTx', 'smartSources'];

const RAW_EXT = new Set(['cr2', 'cr3', 'nef', 'arw', 'dng', 'raf', 'orf', 'rw2', 'pef', 'srw', '3fr', 'x3f', 'rwl', 'nrw']);
const IMG_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'heif']);
const HEIC_EXT = new Set(['heic', 'heif']);
const MAX_BYTES = 400 * 1024 * 1024;

let seq = 0;

function extOf(name) {
  const m = /\.([^.]+)$/.exec(name || '');
  return m ? m[1].toLowerCase() : '';
}

function stemOf(name) {
  return String(name || 'photo').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim().slice(0, 60) || 'photo';
}

export function isSupportedName(name) {
  return RAW_EXT.has(extOf(name)) || IMG_EXT.has(extOf(name));
}

export function isSupported(file) {
  if (isSupportedName(file.name)) return true;
  const type = (file.type || '').toLowerCase();
  return type.startsWith('image/');
}

export function isHeic(file) {
  return HEIC_EXT.has(extOf(file?.name)) || /hei[cf]/i.test(file?.type || '');
}

export function canUseFs() {
  return typeof window.showDirectoryPicker === 'function';
}

function openDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('IndexedDB unavailable')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(FOLDERS)) db.createObjectStore(FOLDERS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(THUMBS)) db.createObjectStore(THUMBS, { keyPath: 'key' });
      for (const name of SMART_STORES) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/* ------------------------------------------------------------- photos ---- */
export async function listLocal() {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function getLocal(id) {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function putLocal(record) {
  const db = await openDB();
  const keyed = { ...record, id: record.id || record.meta?.id };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(keyed);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function removeLocal(id) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* ignore */ }
}

export async function clearPhotos() {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* ignore */ }
}

/* ------------------------------------------------------------ folders ---- */
export async function listFolders() {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(FOLDERS, 'readonly');
      const req = tx.objectStore(FOLDERS).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function putFolder(record) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(FOLDERS, 'readwrite');
    tx.objectStore(FOLDERS).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function removeFolderLocal(id) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(FOLDERS, 'readwrite');
      tx.objectStore(FOLDERS).delete(id);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* ignore */ }
}

/* ------------------------------------------- smart sort stores (v58) ---- */
async function smartOp(store, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error || new Error('smart store error'));
    tx.onabort = () => reject(tx.error || new Error('smart store aborted'));
  });
}
export async function ssAll(store) {
  try { return (await smartOp(store, 'readonly', (s) => s.getAll())) || []; } catch { return []; }
}
export async function ssGet(store, id) {
  try { return (await smartOp(store, 'readonly', (s) => s.get(id))) || null; } catch { return null; }
}
export async function ssPut(store, rec) {
  await smartOp(store, 'readwrite', (s) => s.put(rec));
}
export async function ssDel(store, id) {
  try { await smartOp(store, 'readwrite', (s) => s.delete(id)); } catch { /* already gone */ }
}
export async function ssClear(store) {
  try { await smartOp(store, 'readwrite', (s) => s.clear()); } catch { /* ignore */ }
}

/* ------------------------------------------------------- thumb cache ---- */
export async function getCachedThumb(key) {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(THUMBS, 'readonly');
      const req = tx.objectStore(THUMBS).get(key);
      req.onsuccess = () => resolve(req.result?.blob || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function putCachedThumb(key, blob) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(THUMBS, 'readwrite');
      tx.objectStore(THUMBS).put({ key, blob, at: Date.now() });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* cache is disposable */ }
}

export async function clearThumbs() {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(THUMBS, 'readwrite');
      tx.objectStore(THUMBS).clear();
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* ignore */ }
}

export async function storageEstimate() {
  try {
    const est = await navigator.storage?.estimate?.();
    return { usage: est?.usage || 0, quota: est?.quota || 0 };
  } catch {
    return { usage: 0, quota: 0 };
  }
}

/* ------------------------------------------------------------ import ---- */
async function jpegCandidates(file) {
  const buf = await file.arrayBuffer();
  const u8 = new Uint8Array(buf);
  const out = [];
  for (let i = 0; i + 3 < u8.length; i++) {
    if (u8[i] === 0xFF && u8[i + 1] === 0xD8 && u8[i + 2] === 0xFF) {
      let end = -1;
      for (let j = i + 2; j < u8.length - 1; j++) {
        if (u8[j] === 0xFF && u8[j + 1] === 0xD9) { end = j + 2; break; }
      }
      if (end > 0) {
        const len = end - i;
        if (len > 16000) out.push({ start: i, end, len });
        i = end - 1;
      }
    }
  }
  out.sort((a, b) => b.len - a.len);
  return { u8, cands: out.slice(0, 4) };
}

/* Mobile browsers are stricter about createImageBitmap (options dictionary,
   large allocations, HEIC). Try the <img> decoder first there: it honours EXIF
   orientation and lets the platform downsample huge captures. */
const PREFER_IMG = typeof navigator !== 'undefined'
  && (/Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '')
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

async function bitmapTry(source, options) {
  const bmp = await createImageBitmap(source, options);
  if (!bmp || !bmp.width || !bmp.height) {
    bmp?.close?.();
    throw new Error('empty bitmap');
  }
  return bmp;
}

async function imageElement(source) {
  const url = URL.createObjectURL(source);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  try {
    if (typeof img.decode === 'function') {
      await img.decode();
    } else {
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('img error'));
      });
    }
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('empty image');
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

async function decodeImage(source, kindHint = 'decode') {
  const bitmap = () => bitmapTry(source, { imageOrientation: 'from-image' }).then((bmp) => ({
    source: bmp, width: bmp.width, height: bmp.height, release: () => bmp.close?.(),
  }));
  const bitmapPlain = () => bitmapTry(source).then((bmp) => ({
    source: bmp, width: bmp.width, height: bmp.height, release: () => bmp.close?.(),
  }));
  const attempts = PREFER_IMG ? [() => imageElement(source), bitmap, bitmapPlain] : [bitmap, bitmapPlain, () => imageElement(source)];
  let last = null;
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (err) {
      last = err;
    }
  }
  throw Object.assign(new Error(kindHint), { kind: kindHint, cause: last });
}

async function embeddedPreview(file) {
  const { u8, cands } = await jpegCandidates(file);
  if (!cands.length) return null;
  for (const c of cands) {
    const blob = new Blob([u8.slice(c.start, c.end)], { type: 'image/jpeg' });
    try {
      return { blob, decoded: await decodeImage(blob) };
    } catch { /* try the next largest */ }
  }
  return null;
}

async function derived(decoded, max) {
  const sw = decoded.width || 1;
  const sh = decoded.height || 1;
  const scale = Math.min(1, max / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(decoded.source, 0, 0, w, h);
  let blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  if (!blob) {
    // iOS can return null from toBlob under memory pressure; dataURL still encodes.
    try { blob = await (await fetch(canvas.toDataURL('image/jpeg', 0.85))).blob(); } catch { blob = null; }
  }
  canvas.width = 0;
  canvas.height = 0;
  return blob && blob.size ? blob : null;
}

function importError(kind) {
  return Object.assign(new Error(kind), { kind });
}

const EXIF_SCAN_BYTES = 512 * 1024;

function exifAscii(dv, tiff, entryOff, le) {
  const tags = [];
  const count = dv.getUint16(entryOff, le);
  if (count > 256) return tags;
  for (let i = 0; i < count; i += 1) {
    const e = entryOff + 2 + i * 12;
    if (e + 12 > dv.byteLength) break;
    const tag = dv.getUint16(e, le);
    const type = dv.getUint16(e + 2, le);
    const n = dv.getUint32(e + 4, le);
    if (type !== 2 || !n || n > 256) continue;
    const at = n <= 4 ? e + 8 : tiff + dv.getUint32(e + 8, le);
    if (at < 0 || at + n > dv.byteLength) continue;
    let out = '';
    for (let k = 0; k < n; k += 1) {
      const ch = dv.getUint8(at + k);
      if (ch === 0) break;
      out += String.fromCharCode(ch);
    }
    out = out.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80);
    if (out) tags.push([tag, out]);
  }
  return tags;
}

function parseTiffExif(dv, tiff) {
  if (tiff + 8 > dv.byteLength) return {};
  const order = dv.getUint16(tiff, false);
  if (order !== 0x4949 && order !== 0x4d4d) return {};
  const le = order === 0x4949;
  if (dv.getUint16(tiff + 2, le) !== 42) return {};
  const ifd0 = tiff + dv.getUint32(tiff + 4, le);
  if (ifd0 + 2 > dv.byteLength) return {};
  const tags0 = new Map(exifAscii(dv, tiff, ifd0, le));
  let exifPtr = 0;
  const count = dv.getUint16(ifd0, le);
  for (let i = 0; i < Math.min(count, 256); i += 1) {
    const e = ifd0 + 2 + i * 12;
    if (e + 12 > dv.byteLength) break;
    if (dv.getUint16(e, le) === 0x8769 && dv.getUint16(e + 2, le) === 4) {
      exifPtr = tiff + dv.getUint32(e + 8, le);
    }
  }
  const tagsE = exifPtr && exifPtr + 2 <= dv.byteLength ? new Map(exifAscii(dv, tiff, exifPtr, le)) : new Map();
  const make = tags0.get(0x010f) || '';
  const model = tags0.get(0x0110) || '';
  let camera = '';
  if (make && model) camera = model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`;
  else camera = model || make;
  const lens = tagsE.get(0xa434) || '';
  const lensMake = tagsE.get(0xa433) || '';
  const lensFull = lens && lensMake && !lens.toLowerCase().includes(lensMake.toLowerCase()) ? `${lensMake} ${lens}` : lens;
  const dateRaw = tagsE.get(0x9003) || tags0.get(0x0132) || '';
  let takenExif = 0;
  const dm = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(dateRaw.trim());
  if (dm) {
    const ms = new Date(+dm[1], +dm[2] - 1, +dm[3], +dm[4], +dm[5], +dm[6]).getTime();
    if (Number.isFinite(ms) && +dm[1] > 1970) takenExif = ms;
  }
  return { camera: camera.trim().slice(0, 120), lens: lensFull.trim().slice(0, 120), takenExif };
}

async function readExifMeta(file) {
  try {
    if (!file || !file.slice) return {};
    const n = Math.min(file.size || 0, EXIF_SCAN_BYTES);
    if (n < 16) return {};
    const u8 = new Uint8Array(await file.slice(0, n).arrayBuffer());
    const dv = new DataView(u8.buffer);
    let tiff = -1;
    if (u8[0] === 0xff && u8[1] === 0xd8) {
      let off = 2;
      while (off + 4 <= u8.length) {
        if (u8[off] !== 0xff) { off += 1; continue; }
        const marker = u8[off + 1];
        if (marker === 0xda || marker === 0xd9) break;
        const len = ((u8[off + 2] << 8) | u8[off + 3]) >>> 0;
        if (len < 2) break;
        if (marker === 0xe1 && off + 10 < u8.length && u8[off + 4] === 0x45 && u8[off + 5] === 0x78 && u8[off + 6] === 0x69 && u8[off + 7] === 0x66) {
          tiff = off + 10;
          break;
        }
        off += 2 + len;
      }
    } else if ((u8[0] === 0x49 && u8[1] === 0x49) || (u8[0] === 0x4d && u8[1] === 0x4d)) {
      tiff = 0;
    } else {
      const sig = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
      outer: for (let i = 0; i + 10 < u8.length && i < 262144; i += 1) {
        for (let k = 0; k < sig.length; k += 1) if (u8[i + k] !== sig[k]) continue outer;
        tiff = i + 6;
        break;
      }
    }
    if (tiff < 0) return {};
    const meta = parseTiffExif(dv, tiff);
    return { camera: meta.camera || '', lens: meta.lens || '', takenExif: meta.takenExif || 0 };
  } catch {
    return {};
  }
}

function metaFor(file, id, opts, extra = {}) {
  const time = file.lastModified || Date.now();
  const path = opts.path || file.webkitRelativePath || file.name;
  const width = extra.width || 0;
  const height = extra.height || 0;
  return {
    id,
    file: path,
    title: stemOf(file.name),
    width,
    height,
    mpx: width && height ? Math.round((width * height) / 10000) / 100 : 0,
    taken: new Date(time).toISOString(),
    time,
    added: Date.now(),
    local: true,
    raw: extra.raw ?? RAW_EXT.has(extOf(file.name)),
    camera: extra.camera || '',
    lens: extra.lens || '',
    takenExif: extra.takenExif || 0,
    previewFrom: extra.previewFrom || '',
    size: file.size,
    project: !!opts.project,
    srcName: opts.srcName || '',
    handle: opts.handle || null,
    dir: opts.dir || null,
    ...(extra.failed ? { failed: extra.failed } : {}),
  };
}

export async function importFile(file, opts = {}) {
  if (!file || !isSupported(file)) throw importError('unsupported');
  if (file.size > MAX_BYTES) throw importError('too-big');
  const raw = RAW_EXT.has(extOf(file.name));

  let decoded = null;
  try {
    let previewBlob = null;
    if (raw) {
      const found = await embeddedPreview(file);
      if (!found) throw importError('no-preview');
      decoded = found.decoded;
      previewBlob = found.blob;
    } else {
      decoded = await decodeImage(file, isHeic(file) ? 'heic' : 'decode');
    }

    const preview = previewBlob || await derived(decoded, 1600);
    const thumb = await derived(decoded, 480) || preview;
    if (!preview) throw importError('encode');

    seq += 1;
    const id = opts.id || `imp_${Date.now().toString(36)}_${seq.toString(36)}`;
    const exif = await readExifMeta(file);
    const meta = metaFor(file, id, opts, {
      width: decoded.width,
      height: decoded.height,
      raw,
      previewFrom: raw ? 'embedded' : 'file',
      camera: exif.camera || '',
      lens: exif.lens || '',
      takenExif: exif.takenExif || 0,
    });
    return {
      meta,
      preview,
      thumb,
      original: opts.keepOriginal === false ? null : file,
      originalName: file.name,
      raw,
      size: file.size,
    };
  } finally {
    decoded?.release?.();
  }
}

/* Keeps the import even when its preview cannot be built, so nothing is lost
   silently and the entry can be retried from the stored original. */
export function failedImportRecord(file, err, opts = {}) {
  seq += 1;
  const id = opts.id || `imp_${Date.now().toString(36)}_${seq.toString(36)}`;
  const kind = err?.kind || 'decode';
  const meta = metaFor(file || { name: opts.path || 'photo', lastModified: Date.now(), size: 0 }, id, opts, {
    failed: { kind, message: String(err?.message || err || '') },
  });
  return {
    meta,
    preview: null,
    thumb: null,
    original: opts.keepOriginal === false ? null : (file && file.size <= MAX_BYTES ? file : null),
    originalName: file?.name || '',
    raw: meta.raw,
    size: file?.size || 0,
  };
}

/* ---------------------------------------------------------------- filesystem ---- */
export async function permissionState(handle, mode = 'read') {
  try {
    return await handle.queryPermission({ mode });
  } catch {
    return 'granted';
  }
}

export async function ensurePermission(handle, mode = 'read') {
  if (!handle) return false;
  const state = await permissionState(handle, mode);
  if (state === 'granted') return true;
  try {
    return (await handle.requestPermission({ mode })) === 'granted';
  } catch {
    return false;
  }
}

export async function listDirectory(dir) {
  const files = [];
  const subs = [];
  for await (const entry of dir.values()) {
    if (!entry?.name || entry.name.startsWith('.')) continue;
    if (entry.kind === 'file') {
      if (isSupportedName(entry.name)) files.push(entry);
    } else if (entry.kind === 'directory') {
      subs.push(entry);
    }
  }
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
  files.sort(byName);
  subs.sort(byName);
  return { files, subs };
}

export async function walkProject(root, { max = 3000, depth = 6 } = {}) {
  const out = [];
  async function walk(dir, prefix, level) {
    if (level > depth || out.length >= max) return;
    for await (const entry of dir.values()) {
      if (out.length >= max) return;
      if (!entry?.name || entry.name.startsWith('.')) continue;
      if (entry.kind === 'file') {
        if (!isSupportedName(entry.name)) continue;
        try {
          const file = await entry.getFile();
          out.push({ file, handle: entry, dir, path: `${prefix}${file.name}` });
        } catch { /* unreadable file */ }
      } else if (entry.kind === 'directory') {
        await walk(entry, `${prefix}${entry.name}/`, level + 1);
      }
    }
  }
  await walk(root, '', 0);
  out.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  return out;
}

export async function findSidecar(dir, fileName) {
  if (!dir || !fileName) return null;
  const stem = fileName.replace(/\.[^.]+$/, '');
  const names = [`${stem}.xmp`, `${fileName}.xmp`, `${stem}.XMP`, `${fileName}.XMP`];
  for (const name of names) {
    try {
      const handle = await dir.getFileHandle(name);
      return { name, handle };
    } catch { /* try next */ }
  }
  return null;
}

const SAMPLE_BYTES = 1024 * 1024;

async function digestText(blob) {
  try {
    const buf = await blob.arrayBuffer();
    if (window.crypto?.subtle) {
      const hash = await crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
    }
    return `len:${blob.size}`;
  } catch {
    return null;
  }
}

async function sameBytes(a, b, start, end) {
  const [x, y] = await Promise.all([a.slice(start, end).arrayBuffer(), b.slice(start, end).arrayBuffer()]);
  const ux = new Uint8Array(x);
  const uy = new Uint8Array(y);
  if (ux.length !== uy.length) return false;
  for (let i = 0; i < ux.length; i++) if (ux[i] !== uy[i]) return false;
  return true;
}

export async function verifyCopy(source, copy) {
  if (source.size !== copy.size) return false;
  if (source.size > 128 * 1024 * 1024) {
    const head = await sameBytes(source, copy, 0, Math.min(SAMPLE_BYTES, source.size));
    if (!head) return false;
    return sameBytes(source, copy, Math.max(0, source.size - SAMPLE_BYTES), source.size);
  }
  const a = await digestText(source);
  const b = await digestText(copy);
  if (a && b) return a === b;
  return true;
}
