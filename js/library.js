const DB_NAME = 'joy.library.v1';
const STORE = 'photos';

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

export function isSupported(file) {
  const ext = extOf(file.name);
  if (RAW_EXT.has(ext) || IMG_EXT.has(ext)) return true;
  const type = (file.type || '').toLowerCase();
  if (type.includes('heic') || type.includes('heif')) return false;
  return type.startsWith('image/');
}

function openDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('IndexedDB unavailable')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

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

export async function importFile(file) {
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
    const meta = {
      id,
      file: file.webkitRelativePath || file.name,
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
    };
    return {
      meta,
      preview,
      thumb,
      original: file,
      originalName: file.name,
      raw,
    };
  } catch (e) {
    if (bmp && bmp.close) bmp.close();
    throw e;
  }
}
