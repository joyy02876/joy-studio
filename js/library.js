const DB_NAME = 'joy.library.v1';
const DB_VERSION = 2;
const STORE = 'photos';
const FOLDERS = 'folders';
const THUMBS = 'thumbs';

const RAW_EXT = new Set(['cr2', 'cr3', 'nef', 'arw', 'dng', 'raf', 'orf', 'rw2', 'pef', 'srw', '3fr', 'x3f', 'rwl', 'nrw']);
const IMG_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp', 'tif', 'tiff']);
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
  if (type.includes('heic') || type.includes('heif')) return false;
  return type.startsWith('image/');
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

async function embeddedPreview(file) {
  const { u8, cands } = await jpegCandidates(file);
  if (!cands.length) return null;
  for (const c of cands) {
    const blob = new Blob([u8.slice(c.start, c.end)], { type: 'image/jpeg' });
    try {
      const bmp = await createImageBitmap(blob);
      return { blob, bmp };
    } catch { /* try the next largest */ }
  }
  return null;
}

async function derived(bmp, max) {
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  canvas.width = 0;
  canvas.height = 0;
  return blob;
}

export async function importFile(file, opts = {}) {
  if (!file || !isSupported(file)) throw new Error('unsupported');
  if (file.size > MAX_BYTES) throw new Error('too-big');
  const ext = extOf(file.name);
  const raw = RAW_EXT.has(ext);

  let bmp = null;
  let previewBlob = null;
  try {
    if (raw) {
      const found = await embeddedPreview(file);
      if (!found) throw new Error('no-preview');
      bmp = found.bmp;
      previewBlob = found.blob;
    } else {
      try {
        bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      } catch (e) {
        throw new Error('decode');
      }
    }

    const preview = previewBlob || await derived(bmp, 1600);
    const thumb = await derived(bmp, 480);
    const width = bmp.width;
    const height = bmp.height;
    const mpx = Math.round((width * height) / 10000) / 100;
    bmp.close();

    const time = file.lastModified || Date.now();
    seq += 1;
    const id = `imp_${Date.now().toString(36)}_${seq.toString(36)}`;
    const path = opts.path || file.webkitRelativePath || file.name;
    const meta = {
      id,
      file: path,
      title: stemOf(file.name),
      width,
      height,
      mpx,
      taken: new Date(time).toISOString(),
      time,
      local: true,
      raw,
      camera: '',
      previewFrom: raw ? 'embedded' : 'file',
      size: file.size,
      project: !!opts.project,
      srcName: opts.srcName || '',
      handle: opts.handle || null,
      dir: opts.dir || null,
    };
    return {
      meta,
      preview,
      thumb,
      original: opts.keepOriginal === false ? null : file,
      originalName: file.name,
      raw,
      size: file.size,
    };
  } catch (e) {
    if (bmp && bmp.close) bmp.close();
    throw e;
  }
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
