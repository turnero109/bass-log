// Local storage: an IndexedDB "outbox" of changes waiting to upload, and a cache of
// the group's data so the app still opens with no signal on the beach.

const DB_NAME = 'basslog';
let dbp = null;

function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'key' });
        if (!d.objectStoreNames.contains('cache')) d.createObjectStore('cache');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then((r) => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const reqP = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

// ---- Outbox ---------------------------------------------------------
// item: { key, seq, kind: 'mark'|'lure'|'trip'|'catch', row, newPhotos: [{name, full: Blob, thumb: Blob}],
//         removePaths: [], needsConditions: bool, error?: string }

export async function outboxPut(item) {
  const existing = await outboxGet(item.kind + ':' + item.row.id);
  const merged = { ...item, key: item.kind + ':' + item.row.id, seq: existing ? existing.seq : Date.now() + Math.random() };
  if (existing) {
    // Editing something that has not uploaded yet: keep its pending photos too.
    merged.newPhotos = [...(existing.newPhotos || []), ...(item.newPhotos || [])]
      .filter((p) => !(item.removePaths || []).includes('pending:' + p.name));
    merged.removePaths = [...(existing.removePaths || []), ...(item.removePaths || [])];
    merged.needsConditions = existing.needsConditions || item.needsConditions;
  }
  await tx('outbox', 'readwrite', (s) => s.put(merged));
  return merged;
}

export async function outboxGet(key) {
  return tx('outbox', 'readonly', (s) => reqP(s.get(key)));
}

export async function outboxAll() {
  const items = await tx('outbox', 'readonly', (s) => reqP(s.getAll()));
  return (items || []).sort((a, b) => a.seq - b.seq);
}

export async function outboxSetError(key, error) {
  const item = await outboxGet(key);
  if (item) { item.error = error; await tx('outbox', 'readwrite', (s) => s.put(item)); }
}

export async function outboxDelete(key) {
  await tx('outbox', 'readwrite', (s) => s.delete(key));
}

// ---- Cache ----------------------------------------------------------

export async function cacheSet(key, value) {
  await tx('cache', 'readwrite', (s) => s.put(value, key));
}

export async function cacheGet(key) {
  return tx('cache', 'readonly', (s) => reqP(s.get(key)));
}

export async function cacheClear() {
  await tx('cache', 'readwrite', (s) => s.clear());
  await tx('outbox', 'readwrite', (s) => s.clear());
}

// ---- Photos ---------------------------------------------------------

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that photo')); };
    img.src = url;
  });
}

function resize(img, max, quality) {
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', quality));
}

// Shrink a phone photo (often 3–8 MB) to a ~300 KB JPEG plus a small thumbnail.
export async function preparePhoto(file) {
  const { img, url } = await loadImage(file);
  try {
    const full = await resize(img, 1600, 0.82);
    const thumb = await resize(img, 720, 0.78);
    return { full, thumb };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
    (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
}

// When was this photo taken? Reads the date stored inside a JPEG or HEIC photo (EXIF).
// Only the date and time are read; the photo's location is never used, and it is removed
// when the photo is shrunk for upload.
export async function readPhotoTime(file) {
  try {
    const buf = new Uint8Array(await file.slice(0, 1024 * 1024).arrayBuffer());
    // Look for the start of the EXIF data ("MM\0*" or "II*\0"); try the first few matches.
    const starts = [];
    for (let k = 0; k < buf.length - 8 && starts.length < 12; k++) {
      if ((buf[k] === 0x4d && buf[k + 1] === 0x4d && buf[k + 2] === 0 && buf[k + 3] === 0x2a) ||
          (buf[k] === 0x49 && buf[k + 1] === 0x49 && buf[k + 2] === 0x2a && buf[k + 3] === 0)) starts.push(k);
    }
    for (const start of starts) {
      const d = parseTiffTime(buf, start);
      if (d) return d;
    }
    return null;
  } catch {
    return null;
  }
}

function parseTiffTime(buf, start) {
  try {
    const dv = new DataView(buf.buffer, buf.byteOffset + start);
    const le = dv.getUint16(0) === 0x4949;
    const u16 = (o) => dv.getUint16(o, le), u32 = (o) => dv.getUint32(o, le);
    const readIfd = (off) => {
      const tags = {};
      const n = u16(off);
      for (let e = 0; e < n; e++) {
        const p = off + 2 + e * 12;
        tags[u16(p)] = { count: u32(p + 4), valOff: p + 8 };
      }
      return tags;
    };
    const str = (t) => {
      const off = t.count > 4 ? u32(t.valOff) : t.valOff;
      let s = '';
      for (let k = 0; k < t.count; k++) { const ch = dv.getUint8(off + k); if (!ch) break; s += String.fromCharCode(ch); }
      return s;
    };
    const ifd0 = readIfd(u32(4));
    let dt = null, offset = null;
    if (ifd0[0x8769]) {
      const ex = readIfd(u32(ifd0[0x8769].valOff));
      if (ex[0x9003]) dt = str(ex[0x9003]);          // DateTimeOriginal
      if (ex[0x9011]) offset = str(ex[0x9011]);      // OffsetTimeOriginal, e.g. +01:00
    }
    if (!dt && ifd0[0x0132]) dt = str(ifd0[0x0132]); // DateTime
    const m = dt && dt.match(/(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
    if (!m) return null;
    const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` + (offset && /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : '');
    const d = new Date(iso);
    return isNaN(d) || d.getFullYear() < 2000 ? null : d;
  } catch {
    return null;
  }
}
