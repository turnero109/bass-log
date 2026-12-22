// Bass Log — a shared sea bass fishing log for a group of anglers.
import { fetchConditions, conditionsLine, compass, moonPhase } from './conditions.js';
import * as store from './store.js';
import { LURE_PRESETS, lureArt, presetByName } from './lures.js';
import { oldMapPosition, OLD_MAP } from './oldmap.js';

const CFG = window.BASSLOG_CONFIG || {};
const RULES = CFG.BASS_RULES || { min_length_cm: 42, daily_bag: 3, catch_and_release_months: [2, 3] };
const APP = CFG.APP_NAME || 'Bass Log';
const SPECIES = ['Bass', 'Pollack', 'Mackerel', 'Wrasse', 'Flounder', 'Coalfish', 'Cod', 'Mullet', 'Other'];
const LURE_TYPES = ['Soft plastic', 'Paddletail', 'Weedless soft plastic', 'Surface / topwater', 'Hard minnow / diver',
  'Sinking pencil', 'Metal / jig', 'Spinner', 'Bait', 'Fly', 'Other'];

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let sb = null;
const S = {
  session: null, uid: null, me: null, recovery: false,
  members: [], marks: [], lures: [], trips: [], catches: [],
  outbox: [], pendingUrls: new Map(),
  loaded: false, syncing: false,
  units: localStorage.getItem('units') || 'lb',
  feedWho: 'all', feedLimit: 30,
  stats: { who: 'all', year: 'all', species: 'Bass' },
  map: null,
  formState: null
};

// =====================================================================
//  Small helpers
// =====================================================================

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

const pad = (n) => String(n).padStart(2, '0');
function localInput(d) {
  d = new Date(d);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function localDate(d) {
  d = new Date(d);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const todayStr = () => localDate(new Date());
function fmtDate(d) {
  if (!d) return '';
  const dt = typeof d === 'string' && d.length === 10 ? new Date(d + 'T12:00') : new Date(d);
  return dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}
function fmtTime(d) {
  return d ? new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
}
function timeAgo(d) {
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  if (s < 86400 * 7) return Math.round(s / 86400) + 'd ago';
  return fmtDate(d);
}
function fmtWeight(g) {
  if (!g) return '';
  if (S.units === 'kg') return (g / 1000).toFixed(2) + ' kg';
  const totalOz = g / 28.349523125;
  let lb = Math.floor(totalOz / 16);
  let oz = Math.round(totalOz - lb * 16);
  if (oz === 16) { lb += 1; oz = 0; }
  return lb ? `${lb}lb ${oz}oz` : `${oz}oz`;
}
const fmtLen = (cm) => (cm ? `${+cm} cm` : '');
function sizeLine(c) {
  return [fmtLen(c.length_cm), fmtWeight(c.weight_g)].filter(Boolean).join(' · ') || 'Size not recorded';
}
const isBass = (c) => (c.species || 'Bass') === 'Bass';

const memberName = (id) => (S.members.find((m) => m.user_id === id) || {}).display_name || 'Someone';
const isMine = (row) => row && row.owner === S.uid;

function getPos(timeout = 10000) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5), acc: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout, maximumAge: 60000 }
    );
  });
}

function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

function back(fallback = '#/feed') {
  if (history.length > 1 && S.navCount > 1) history.back();
  else go(fallback);
}

// =====================================================================
//  Data: server copy + things waiting in the outbox
// =====================================================================

const TABLE = { mark: 'marks', lure: 'lures', trip: 'trips', catch: 'catches' };

function merged(kind) {
  const base = S[TABLE[kind]];
  const pend = S.outbox.filter((o) => o.kind === kind);
  if (!pend.length) return base;
  const byId = new Map(base.map((r) => [r.id, r]));
  for (const o of pend) byId.set(o.row.id, { ...o.row, _pending: true, _error: o.error });
  return [...byId.values()];
}
const D = {
  marks: () => merged('mark').sort((a, b) => a.name.localeCompare(b.name)),
  lures: () => merged('lure').sort((a, b) => a.name.localeCompare(b.name)),
  trips: () => merged('trip').sort((a, b) => (b.trip_date + (b.started_at || '')).localeCompare(a.trip_date + (a.started_at || ''))),
  catches: () => merged('catch').sort((a, b) => new Date(b.caught_at) - new Date(a.caught_at))
};
const byId = (list, id) => list.find((r) => r.id === id);
const markName = (id) => {
  if (!id) return 'No mark';
  const m = byId(D.marks(), id);
  return m ? m.name : '🔒 Private mark';
};
const lureName = (id) => {
  const l = id && byId(D.lures(), id);
  if (!l) return '';
  const w = l.weight_g && !/\d/.test(l.name) ? ` ${+l.weight_g}g` : '';
  return l.name + w + (l.colour ? ` (${l.colour})` : '');
};

function lureThumb(l, cls = 'thumb') {
  return l && l.photo_path ? imgTag(l.photo_path, 'thumb', cls, 'Lure') : `<div class="${cls} lure-art">${lureArt(l || {})}</div>`;
}

async function loadCache() {
  const c = await store.cacheGet('data').catch(() => null);
  if (c && c.uid === S.uid) {
    Object.assign(S, { members: c.members, marks: c.marks, lures: c.lures, trips: c.trips, catches: c.catches });
    S.me = S.members.find((m) => m.user_id === S.uid) || S.me;
    S.loaded = true;
  }
}

async function loadOutbox() {
  S.outbox = await store.outboxAll().catch(() => []);
  for (const o of S.outbox) {
    for (const p of o.newPhotos || []) {
      if (!S.pendingUrls.has(p.name)) S.pendingUrls.set(p.name, URL.createObjectURL(p.thumb || p.full));
    }
  }
  updateBadge();
}

async function refresh() {
  if (!navigator.onLine || !S.uid) return false;
  const q = await Promise.all([
    sb.from('members').select('*'),
    sb.from('marks').select('*'),
    sb.from('lures').select('*'),
    sb.from('trips').select('*').order('trip_date', { ascending: false }).limit(5000),
    sb.from('catches').select('*').order('caught_at', { ascending: false }).limit(10000)
  ]).catch(() => null);
  if (!q || q.some((r) => r.error)) return false;
  [S.members, S.marks, S.lures, S.trips, S.catches] = q.map((r) => r.data || []);
  S.me = S.members.find((m) => m.user_id === S.uid) || null;
  S.loaded = true;
  store.cacheSet('data', { uid: S.uid, members: S.members, marks: S.marks, lures: S.lures, trips: S.trips, catches: S.catches }).catch(() => {});
  return true;
}

function updateBadge() {
  const b = $('#syncBadge');
  const n = S.outbox.length;
  const offline = !navigator.onLine;
  b.classList.toggle('offline', offline);
  if (!n && !offline) { b.hidden = true; return; }
  b.hidden = false;
  b.textContent = offline ? (n ? `Offline · ${n} to upload` : 'Offline') : (S.syncing ? `Uploading ${n}…` : `${n} to upload`);
}

// Save a change: it goes into the outbox first (so nothing is lost without signal), then uploads.
async function save(kind, row, extra = {}) {
  await store.outboxPut({ kind, row, newPhotos: extra.newPhotos || [], removePaths: extra.removePaths || [],
    needsConditions: !!extra.needsConditions, loc: extra.loc || null });
  await loadOutbox();
  sync();
}

const thumbOf = (p) => p.replace(/\.jpg$/, '_t.jpg');

async function upload(path, blob) {
  const { error } = await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
  if (error && !/exist|duplicate/i.test(error.message || '')) throw error;
}

async function pushItem(it) {
  const row = { ...it.row };
  delete row._pending; delete row._error;
  // 1. Photos
  const map = new Map();
  for (const p of it.newPhotos || []) {
    const base = `${S.uid}/${it.kind}/${row.id}/${p.name}`;
    await upload(base + '.jpg', p.full);
    await upload(base + '_t.jpg', p.thumb || p.full);
    map.set('pending:' + p.name, base + '.jpg');
  }
  if (it.kind === 'catch') {
    row.photo_paths = (row.photo_paths || []).map((p) => map.get(p) || p).filter((p) => !p.startsWith('pending:'));
  }
  if (it.kind === 'lure' && row.photo_path && row.photo_path.startsWith('pending:')) {
    row.photo_path = map.get(row.photo_path) || null;
  }
  // 2. Weather, sea and tide
  if (it.needsConditions) {
    let lat = null, lng = null, when = null;
    if (it.kind === 'catch') {
      const trip = byId(D.trips(), row.trip_id);
      const mark = trip && byId(D.marks(), trip.mark_id);
      if (mark && mark.lat != null) { lat = mark.lat; lng = mark.lng; }
      when = new Date(row.caught_at).getTime();
    } else if (it.kind === 'trip') {
      const mark = byId(D.marks(), row.mark_id);
      if (mark && mark.lat != null) { lat = mark.lat; lng = mark.lng; }
      when = row.started_at ? new Date(row.started_at).getTime() : new Date(row.trip_date + 'T12:00').getTime();
    }
    if (lat == null && it.loc) { lat = it.loc.lat; lng = it.loc.lng; }
    if (when && when < Date.now() + 86400000 * 14) row.conditions = await fetchConditions(lat, lng, when);
  }
  // 3. The row itself (insert or update)
  const { error } = await sb.from(TABLE[it.kind]).upsert(row);
  if (error) throw error;
  // 4. Photos that were removed
  const gone = (it.removePaths || []).filter((p) => p && !p.startsWith('pending:'));
  if (gone.length) await sb.storage.from('photos').remove(gone.flatMap((p) => [p, thumbOf(p)]));
}

async function sync() {
  if (S.syncing) { S.syncAgain = true; return; }
  if (!navigator.onLine || !S.uid || !S.me) { updateBadge(); return; }
  S.syncAgain = false;
  S.syncing = true;
  updateBadge();
  let changed = false;
  try {
    const items = await store.outboxAll();
    for (const it of items) {
      try {
        await pushItem(it);
        await store.outboxDelete(it.key);
        changed = true;
      } catch (e) {
        const msg = (e && e.message) || String(e);
        await store.outboxSetError(it.key, msg);
        if (!navigator.onLine || /fetch|network|load failed/i.test(msg)) break;
      }
    }
  } finally {
    S.syncing = false;
    await loadOutbox();
    if (changed) await refresh();
    if (!S.formState) render();
    updateBadge();
    if (S.syncAgain) sync();
  }
}

// ---- Photos ----------------------------------------------------------

const URL_CACHE_KEY = 'signedUrls';
let urlCache = {};
try { urlCache = JSON.parse(localStorage.getItem(URL_CACHE_KEY) || '{}'); } catch { urlCache = {}; }

function imgTag(path, size = 'thumb', cls = '', alt = 'Fish photo') {
  return `<img class="${cls}" alt="${esc(alt)}" data-path="${esc(path)}" data-size="${size}" loading="lazy">`;
}

async function hydrateImages(root = document) {
  const imgs = $$('img[data-path]:not([src])', root);
  if (!imgs.length) return;
  const need = new Set();
  const now = Date.now();
  for (const img of imgs) {
    const p = img.dataset.path;
    if (p.startsWith('pending:')) {
      const u = S.pendingUrls.get(p.slice(8));
      if (u) img.src = u;
      continue;
    }
    const key = img.dataset.size === 'full' ? p : thumbOf(p);
    const c = urlCache[key];
    if (c && c.exp > now) img.src = c.url;
    else need.add(key);
  }
  if (!need.size || !navigator.onLine) return;
  const { data, error } = await sb.storage.from('photos').createSignedUrls([...need], 7 * 86400);
  if (error || !data) return;
  for (const d of data) {
    if (d.signedUrl) urlCache[d.path] = { url: d.signedUrl, exp: now + 6 * 86400000 };
  }
  for (const k of Object.keys(urlCache)) if (urlCache[k].exp < now) delete urlCache[k];
  try { localStorage.setItem(URL_CACHE_KEY, JSON.stringify(urlCache)); } catch { /* storage full */ }
  for (const img of $$('img[data-path]:not([src])', root)) {
    const key = img.dataset.size === 'full' ? img.dataset.path : thumbOf(img.dataset.path);
    if (urlCache[key]) img.src = urlCache[key].url;
  }
}

// =====================================================================
//  Rules check for bass
// =====================================================================

function bassWarnings(c) {
  if (!isBass(c) || !c.kept) return [];
  const w = [];
  const when = new Date(c.caught_at || Date.now());
  if (c.length_cm && +c.length_cm < RULES.min_length_cm) {
    w.push(`Under the ${RULES.min_length_cm} cm minimum size — this bass must be released.`);
  }
  if ((RULES.catch_and_release_months || []).includes(when.getMonth() + 1)) {
    w.push('Catch-and-release season for bass — none may be kept this month.');
  }
  const day = localDate(when);
  const keptToday = D.catches().filter((x) => x.owner === S.uid && x.id !== c.id && x.kept && isBass(x) &&
    localDate(x.caught_at) === day).length;
  if (keptToday + 1 > RULES.daily_bag) {
    w.push(`That would be ${keptToday + 1} bass kept today — the limit is ${RULES.daily_bag} per angler per day.`);
  }
  return w;
}

// =====================================================================
//  Rendering
// =====================================================================

const view = () => $('#view');

function setChrome({ title = APP, tab = null, backBtn = false, fab = false, tabs = true, photoBg = false }) {
  document.body.classList.toggle('photo-bg', photoBg);
  $('#topbar').hidden = photoBg;
  $('#title').textContent = title;
  document.title = title === APP ? APP : `${title} · ${APP}`;
  $('#backBtn').hidden = !backBtn;
  $('#backBtn').onclick = () => back();
  $('#tabs').hidden = !tabs;
  $('#fab').hidden = !fab;
  $$('#tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
}

function render() {
  if (S.map) { try { S.map.remove(); } catch { /* already gone */ } S.map = null; }
  S.formState = null;
  if (!sb) return renderNoConfig();
  if (S.recovery) return renderNewPassword();
  if (!S.session) return renderAuth();
  if (!S.me) return S.loaded || !navigator.onLine ? renderJoin() : renderLoading();

  const parts = (location.hash || '#/feed').slice(2).split('/');
  const [a, b, c] = parts;
  try {
    switch (a) {
      case 'feed': return renderFeed();
      case 'trips': return renderTrips();
      case 'trip':
        if (b === 'new') return renderTripForm(null, c === 'catch');
        if (c === 'edit') return renderTripForm(b);
        return renderTrip(b);
      case 'catch':
        if (b === 'new') return renderCatchForm(null, c);
        if (c === 'edit') return renderCatchForm(b);
        return renderCatch(b);
      case 'map': S.marksView = 'today'; return renderMarks();
      case 'stats': return renderStats();
      case 'more': return renderMore();
      case 'lures': return renderLures();
      case 'lure':
        if (b === 'new') return renderLureForm(null, c);
        if (c === 'edit') return renderLureForm(b);
        return renderLure(b);
      case 'marks': return renderMarks();
      case 'mark':
        if (b === 'new') return renderMarkForm(null);
        if (c === 'edit') return renderMarkForm(b);
        return renderMark(b);
      case 'members': return renderMembers();
      case 'outbox': return renderOutbox();
      case 'install': return renderInstallHelp();
      default: return go('#/feed');
    }
  } catch (e) {
    console.error(e);
    view().innerHTML = `<div class="empty"><div class="big">⚠️</div><p>Something went wrong showing this page.</p>
      <p class="small">${esc(e.message)}</p><a class="btn" href="#/feed">Back to catches</a></div>`;
  }
}

function renderLoading() {
  setChrome({ tabs: false, photoBg: true });
  view().innerHTML = `<div class="auth">${LOGO}${TITLE()}<p>Loading…</p></div>`;
}

// ---- Group photos -----------------------------------------------------
// Shared pictures that ship with the app (fish only — no people).
const LOGO = '<img class="app-logo" src="icons/icon-192.png" alt="">';
const COMPANY = 'TURNER SOYLENT LTD';
const TITLE = () => `<h1>${esc(APP)}</h1><div class="company">${COMPANY}</div>`;
const PIC = {
  group: 'img/group.jpg', threeBass: 'img/three-bass.jpg', rods: 'img/rods.jpg', stones: 'img/bass-stones.jpg',
  rock: 'img/bass-rock.jpg', shingle: 'img/bass-shingle.jpg', sand: 'img/bass-sand.jpg',
  pebbles: 'img/bass-pebbles.jpg', tideline: 'img/bass-tideline.jpg'
};

function hero(img, title, sub, cls = '') {
  return `<div class="hero ${cls}" style="background-image:url('${img}')"><div class="hero-text">
    <div class="hero-title">${title}</div>${sub ? `<div class="hero-sub">${sub}</div>` : ''}</div></div>`;
}

function emptyState(img, title, sub) {
  return `<div class="empty-photo"><img src="${img}" alt="" loading="lazy"><div><b>${title}</b>${sub ? `<p>${sub}</p>` : ''}</div></div>`;
}

function seasonLine() {
  const year = new Date().getFullYear();
  const fish = D.catches().filter((c) => new Date(c.caught_at).getFullYear() === year);
  const best = fish.filter((c) => isBass(c) && c.length_cm).sort((a, b) => b.length_cm - a.length_cm)[0];
  const n = S.members.length;
  return [`${n} angler${n === 1 ? '' : 's'}`, `${fish.length} fish in ${year}`,
    best ? `best ${+best.length_cm} cm (${esc(memberName(best.owner))})` : ''].filter(Boolean).join(' · ');
}

// ---- Setup / sign-in --------------------------------------------------

function renderNoConfig() {
  setChrome({ tabs: false, photoBg: true });
  view().innerHTML = `<div class="auth">${LOGO}${TITLE()}
    <div class="card"><h3>Almost there</h3><p class="muted">This copy of the app isn't connected to a database yet.
    Open <b>config.js</b> and paste in your Supabase project URL and publishable key — the setup guide shows where to find them.</p></div></div>`;
}

function renderAuth(mode = 'in') {
  setChrome({ tabs: false, photoBg: true });
  const titles = { in: 'Sign in', up: 'Create account', forgot: 'Reset password' };
  view().innerHTML = `<div class="auth">${LOGO}${TITLE()}
    <p class="muted">Our shared sea bass log</p>
    <form class="card" id="authForm">
      <h3>${titles[mode]}</h3>
      <label for="email">Email</label>
      <input id="email" type="email" autocomplete="email" required>
      ${mode !== 'forgot' ? `<label for="pw">Password</label>
      <input id="pw" type="password" minlength="6" autocomplete="${mode === 'up' ? 'new-password' : 'current-password'}" required>` : ''}
      <div class="btn-row"><button class="btn primary" type="submit">${titles[mode]}</button></div>
      <div id="authMsg" class="note" hidden></div>
    </form>
    <p>${mode === 'in' ? `<button class="linkish" data-m="up">New here? Create an account</button><br>
      <button class="linkish" data-m="forgot">Forgotten password?</button>` :
      '<button class="linkish" data-m="in">Back to sign in</button>'}</p></div>`;
  $$('[data-m]').forEach((b) => b.onclick = () => renderAuth(b.dataset.m));
  const msg = (t) => { const m = $('#authMsg'); m.hidden = false; m.textContent = t; };
  $('#authForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#authForm button[type=submit]');
    btn.disabled = true;
    const email = $('#email').value.trim();
    const pw = $('#pw') && $('#pw').value;
    try {
      if (mode === 'in') {
        const { error } = await sb.auth.signInWithPassword({ email, password: pw });
        if (error) throw error;
      } else if (mode === 'up') {
        const { data, error } = await sb.auth.signUp({ email, password: pw, options: { emailRedirectTo: location.origin + location.pathname } });
        if (error) throw error;
        if (!data.session) msg('Nearly done — open the email we just sent you and tap the link to confirm. Then come back here and sign in.');
      } else {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
        if (error) throw error;
        msg('Check your email for a link to set a new password.');
      }
    } catch (err) {
      msg(err.message || 'That did not work — check your details and signal.');
    } finally {
      btn.disabled = false;
    }
  };
}

function renderNewPassword() {
  setChrome({ tabs: false, photoBg: true });
  view().innerHTML = `<div class="auth">${LOGO}<h1>New password</h1>
    <form class="card" id="pwForm"><label for="pw">New password</label>
    <input id="pw" type="password" minlength="6" autocomplete="new-password" required>
    <div class="btn-row"><button class="btn primary">Save password</button></div></form></div>`;
  $('#pwForm').onsubmit = async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.updateUser({ password: $('#pw').value });
    if (error) return toast(error.message);
    S.recovery = false;
    toast('Password changed');
    go('#/feed');
  };
}

function renderJoin() {
  setChrome({ tabs: false, photoBg: true });
  view().innerHTML = `<div class="auth">${LOGO}<h1>Join the group</h1>
    <p class="muted">Ask whoever set up the app for the group's join code.</p>
    <form class="card" id="joinForm">
      <label for="nm">Your name (as your mates know you)</label>
      <input id="nm" maxlength="40" required autocomplete="nickname">
      <label for="code">Join code</label>
      <input id="code" required autocapitalize="characters" autocomplete="off">
      <div class="btn-row"><button class="btn primary">Join</button></div>
      <div id="joinMsg" class="warn" hidden></div>
    </form>
    <p><button class="linkish" id="so">Sign out</button></p></div>`;
  $('#so').onclick = signOut;
  $('#joinForm').onsubmit = async (e) => {
    e.preventDefault();
    if (!navigator.onLine) return toast('You need signal to join');
    const { data, error } = await sb.rpc('join_group', { code: $('#code').value, name: $('#nm').value });
    const m = $('#joinMsg');
    if (error) { m.hidden = false; m.textContent = error.message; return; }
    if (!data) { m.hidden = false; m.textContent = "That join code isn't right."; return; }
    await refresh();
    toast(`Welcome, ${S.me ? S.me.display_name : ''}!`);
    go('#/feed');
  };
}

async function signOut() {
  if (S.outbox.length && !confirm(`${S.outbox.length} change(s) haven't uploaded yet and will be lost. Sign out anyway?`)) return;
  await sb.auth.signOut();
  await store.cacheClear().catch(() => {});
  localStorage.removeItem(URL_CACHE_KEY);
  urlCache = {};
  Object.assign(S, { me: null, members: [], marks: [], lures: [], trips: [], catches: [], outbox: [], loaded: false });
  go('#/feed');
}

// ---- Feed ------------------------------------------------------------

function catchCard(c) {
  const trip = byId(D.trips(), c.trip_id);
  const photo = c.photo_paths && c.photo_paths[0];
  const lure = lureName(c.lure_id);
  const cond = conditionsLine(c.conditions);
  return `<div class="card catch-card tap ${c._pending ? 'pending' : ''}" data-href="#/catch/${c.id}">
    ${photo ? imgTag(photo, 'thumb', 'photo') : '<div class="nophoto">🐟<span>No photo</span></div>'}
    <div class="body">
      <div class="spread"><div class="size">${esc(c.species || 'Bass')} · ${esc(sizeLine(c))}</div>
        <span>${c.is_private ? '<span class="pill">🔒 Private</span> ' : ''}<span class="pill ${c.kept ? 'kept' : 'released'}">${c.kept ? 'Kept' : 'Released'}</span></span></div>
      <div class="muted small">${esc(memberName(c.owner))} · ${esc(timeAgo(c.caught_at))} · ${esc(trip ? markName(trip.mark_id) : '')}</div>
      ${lure ? `<div class="small">🎣 ${esc(lure)}</div>` : ''}
      ${cond ? `<div class="small muted">🌊 ${esc(cond)}</div>` : ''}
      ${c._pending ? `<div class="small"><span class="pill wait">${c._error ? 'Upload problem — tap ⬆ above' : 'Waiting to upload'}</span></div>` : ''}
    </div></div>`;
}

function bindTaps(root = view()) {
  $$('[data-href]', root).forEach((el) => el.onclick = () => go(el.dataset.href));
}

function renderFeed() {
  setChrome({ title: APP, tab: 'feed', fab: true });
  let list = D.catches();
  if (S.feedWho === 'me') list = list.filter(isMine);
  const shown = list.slice(0, S.feedLimit);
  view().innerHTML = `
    ${hero(PIC.group, esc(APP), seasonLine(), 'big')}
    <div class="seg" style="margin-bottom:12px"><button data-w="all" class="${S.feedWho === 'all' ? 'on' : ''}">Everyone</button>
      <button data-w="me" class="${S.feedWho === 'me' ? 'on' : ''}">Just me</button></div>
    ${shown.length ? shown.map(catchCard).join('') :
      emptyState(PIC.threeBass, S.feedWho === 'me' ? "You haven't logged a fish yet" : 'No fish logged yet', 'Tap <b>＋ Log a fish</b> when you land one.')}
    ${list.length > shown.length ? '<button class="btn block" id="more">Show more</button>' : ''}`;
  $$('[data-w]').forEach((b) => b.onclick = () => { S.feedWho = b.dataset.w; S.feedLimit = 30; renderFeed(); });
  if ($('#more')) $('#more').onclick = () => { S.feedLimit += 30; renderFeed(); };
  bindTaps();
  hydrateImages();
}

// ---- Trips -----------------------------------------------------------

function myOpenTrip() {
  return D.trips().find((t) => isMine(t) && !t.ended_at && t.trip_date === todayStr());
}

function tripSummary(t) {
  const fish = D.catches().filter((c) => c.trip_id === t.id);
  const best = fish.filter(isBass).sort((a, b) => (b.length_cm || 0) - (a.length_cm || 0))[0];
  return { fish, best };
}

function renderTrips() {
  setChrome({ title: 'Trips', tab: 'trips', fab: true });
  const trips = D.trips();
  const open = myOpenTrip();
  let html = hero(PIC.tideline, 'Trips', `${trips.length} trip${trips.length === 1 ? '' : 's'} logged by the group`, 'strip');
  if (open) {
    html += `<div class="card tap" data-href="#/trip/${open.id}" style="border-color:var(--accent)">
      <div class="small" style="color:var(--accent)">● Your trip today</div><h3>${esc(markName(open.mark_id))}</h3>
      <div class="muted small">${tripSummary(open).fish.length} fish so far</div></div>`;
  } else {
    html += '<button class="btn primary block" id="newTrip" style="margin-bottom:12px">Start a trip</button>';
  }
  if (!trips.length) {
    html += emptyState(PIC.rods, 'No trips yet', 'Start one when you get to the water — blank days count too.');
  } else {
    let month = '';
    for (const t of trips) {
      const m = new Date(t.trip_date + 'T12:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
      if (m !== month) { if (month) html += '</div>'; html += `<h2>${esc(m)}</h2><div class="card">`; month = m; }
      const { fish, best } = tripSummary(t);
      html += `<div class="list-item" data-href="#/trip/${t.id}">
        <div class="thumb">${fish.length ? '🐟' : '🌊'}</div>
        <div class="grow"><div><b>${esc(markName(t.mark_id))}</b> ${t._pending ? '<span class="pill wait">Waiting</span>' : ''}</div>
        <div class="muted small">${esc(fmtDate(t.trip_date))} · ${esc(memberName(t.owner))}</div>
        <div class="small">${fish.length ? `${fish.length} fish${best && best.length_cm ? ` · best ${+best.length_cm} cm` : ''}` : 'Blank'}</div></div></div>`;
    }
    html += '</div>';
  }
  view().innerHTML = html;
  if ($('#newTrip')) $('#newTrip').onclick = () => go('#/trip/new');
  bindTaps();
}

function renderTrip(id) {
  const t = byId(D.trips(), id);
  if (!t) return notFound('trip');
  const mine = isMine(t);
  setChrome({ title: markName(t.mark_id), backBtn: true });
  const { fish } = tripSummary(t);
  const c = t.conditions;
  view().innerHTML = `
    <div class="card">
      <div class="spread"><div><h3>${esc(fmtDate(t.trip_date))}</h3>
        <div class="muted small">${esc(memberName(t.owner))}${t.started_at ? ' · ' + esc(fmtTime(t.started_at)) : ''}${t.ended_at ? '–' + esc(fmtTime(t.ended_at)) : ''}</div></div>
        ${t._pending ? '<span class="pill wait">Waiting to upload</span>' : ''}</div>
      ${c ? `<div class="small muted" style="margin-top:8px">🌊 ${esc(conditionsLine(c))}${c.moon ? ' · 🌙 ' + esc(c.moon.name) : ''}</div>` : ''}
      ${t.notes ? `<p>${esc(t.notes)}</p>` : ''}
    </div>
    ${mine ? `<div class="btn-row" style="margin-top:0">
      <button class="btn primary" id="addFish">＋ Add a fish</button>
      ${!t.ended_at && t.trip_date === todayStr() ? '<button class="btn" id="endTrip">End trip</button>' : ''}</div>` : ''}
    <h2>${fish.length} fish</h2>
    <div class="card">${fish.length ? fish.map((f) => `
      <div class="list-item" data-href="#/catch/${f.id}">
        ${f.photo_paths && f.photo_paths[0] ? imgTag(f.photo_paths[0], 'thumb', 'thumb') : '<div class="thumb">🐟</div>'}
        <div class="grow"><b>${esc(f.species)} · ${esc(sizeLine(f))}</b>
          <div class="muted small">${esc(fmtTime(f.caught_at))} · ${f.kept ? 'Kept' : 'Released'}${f.lure_id ? ' · ' + esc(lureName(f.lure_id)) : ''}</div>
          ${f.conditions && f.conditions.tide ? `<div class="small muted">${esc(f.conditions.tide.state)}</div>` : ''}</div></div>`).join('')
      : '<p class="muted">No fish on this trip (yet).</p>'}</div>
    ${mine ? `<div class="btn-row"><button class="btn" id="editTrip">Edit trip</button>
      <button class="btn danger" id="delTrip">Delete trip</button></div>` : ''}`;
  bindTaps();
  hydrateImages();
  if (!mine) return;
  $('#addFish').onclick = () => go(`#/catch/new/${t.id}`);
  $('#editTrip').onclick = () => go(`#/trip/${t.id}/edit`);
  if ($('#endTrip')) $('#endTrip').onclick = async () => {
    await save('trip', { ...stripLocal(t), ended_at: new Date().toISOString() });
    toast('Trip ended — tight lines!');
    renderTrip(id);
  };
  $('#delTrip').onclick = async () => {
    if (!confirm(`Delete this trip and its ${fish.length} fish (and their photos)? This can't be undone.`)) return;
    const paths = fish.flatMap((f) => f.photo_paths || []);
    await deleteRow('trip', t, paths);
    for (const f of fish) await store.outboxDelete('catch:' + f.id);
    await loadOutbox();
    toast('Trip deleted');
    go('#/trips');
  };
}

function stripLocal(row) {
  const r = { ...row };
  delete r._pending; delete r._error;
  return r;
}

async function deleteRow(kind, row, photoPaths = []) {
  await store.outboxDelete(kind + ':' + row.id);
  if (S[TABLE[kind]].some((r) => r.id === row.id)) {
    if (!navigator.onLine) { toast('You need signal to delete'); throw new Error('offline'); }
    const { error } = await sb.from(TABLE[kind]).delete().eq('id', row.id);
    if (error) { toast(error.message); throw error; }
    const real = photoPaths.filter((p) => p && !p.startsWith('pending:'));
    if (real.length) await sb.storage.from('photos').remove(real.flatMap((p) => [p, thumbOf(p)]));
    S[TABLE[kind]] = S[TABLE[kind]].filter((r) => r.id !== row.id);
  }
  await loadOutbox();
  refresh();
}

function notFound(what) {
  setChrome({ title: 'Not found', backBtn: true });
  view().innerHTML = `<div class="empty"><div class="big">🤷</div><p>That ${what} isn't here — it may have been deleted.</p></div>`;
}

// ---- Trip form -------------------------------------------------------

function markOptions(selected) {
  const marks = D.marks();
  const mine = marks.filter(isMine), theirs = marks.filter((m) => !isMine(m));
  const opt = (m) => `<option value="${m.id}" ${m.id === selected ? 'selected' : ''}>${esc(m.name)}${m.is_private ? ' 🔒' : ''}</option>`;
  return `<option value="">— Choose a mark —</option>
    ${mine.length ? `<optgroup label="My marks">${mine.map(opt).join('')}</optgroup>` : ''}
    ${theirs.length ? `<optgroup label="Group marks">${theirs.map((m) => `<option value="${m.id}" ${m.id === selected ? 'selected' : ''}>${esc(m.name)} (${esc(memberName(m.owner))})</option>`).join('')}</optgroup>` : ''}
    <option value="__new">＋ New mark here…</option>`;
}

function renderTripForm(id, thenCatch = false) {
  const t = id ? byId(D.trips(), id) : null;
  if (id && (!t || !isMine(t))) return notFound('trip');
  setChrome({ title: t ? 'Edit trip' : 'New trip', backBtn: true, tabs: false });
  S.formState = {};
  view().innerHTML = `<form id="f">
    <label for="date">Date</label><input id="date" type="date" value="${esc(t ? t.trip_date : todayStr())}" required>
    <label for="mark">Where are you fishing?</label><select id="mark">${markOptions(t ? t.mark_id : (D.marks().filter(isMine)[0] || {}).id)}</select>
    <div id="newMark" class="card" hidden style="margin-top:10px">
      <label for="mname" style="margin-top:0">Mark name</label><input id="mname" placeholder="e.g. Seamill rocks">
      <div class="row" style="margin-top:10px"><input type="checkbox" id="mpriv" checked><label for="mpriv" style="margin:0;color:var(--text)">Keep the exact spot private</label></div>
      <p class="small muted" id="gpsMsg">📍 We'll save your current GPS position for this mark.</p>
    </div>
    <div class="two"><div><label for="start">Started</label><input id="start" type="time" value="${esc(t && t.started_at ? fmtTime(t.started_at) : (!t ? fmtTime(new Date()) : ''))}"></div>
      <div><label for="end">Finished</label><input id="end" type="time" value="${esc(t && t.ended_at ? fmtTime(t.ended_at) : '')}"></div></div>
    <label for="notes">Notes (water clarity, weed, swell, who you were with…)</label><textarea id="notes">${esc(t ? t.notes : '')}</textarea>
    <div class="btn-row"><button class="btn primary" type="submit">${t ? 'Save trip' : thenCatch ? 'Start trip & add fish' : 'Start trip'}</button></div>
  </form>`;
  $('#backBtn').onclick = () => back('#/trips');
  const sel = $('#mark');
  const toggleNew = () => { $('#newMark').hidden = sel.value !== '__new'; if (sel.value === '__new') $('#mname').focus(); };
  sel.onchange = toggleNew;
  if (!D.marks().length) { sel.value = '__new'; toggleNew(); }
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#f button[type=submit]');
    btn.disabled = true;
    try {
      let markId = sel.value || null;
      if (markId === '__new') {
        const name = $('#mname').value.trim();
        if (!name) { toast('Give the mark a name'); return; }
        $('#gpsMsg').textContent = '📍 Getting your position…';
        const pos = await getPos();
        if (!pos) toast('No GPS fix — you can set the spot later from Marks');
        markId = store.uuid();
        await save('mark', { id: markId, owner: S.uid, name, lat: pos ? pos.lat : null, lng: pos ? pos.lng : null,
          is_private: $('#mpriv').checked, notes: null, created_at: new Date().toISOString() });
      }
      const date = $('#date').value;
      const at = (hm) => (hm ? new Date(`${date}T${hm}`).toISOString() : null);
      const row = {
        ...(t ? stripLocal(t) : { id: store.uuid(), owner: S.uid, created_at: new Date().toISOString() }),
        trip_date: date, mark_id: markId, started_at: at($('#start').value), ended_at: at($('#end').value),
        notes: $('#notes').value.trim() || null
      };
      const changedWhereWhen = !t || t.mark_id !== row.mark_id || t.started_at !== row.started_at || t.trip_date !== row.trip_date;
      await save('trip', row, { needsConditions: changedWhereWhen });
      S.formState = null;
      if (thenCatch) location.replace(`#/catch/new/${row.id}`);
      else location.replace(`#/trip/${row.id}`);
    } finally {
      btn.disabled = false;
    }
  };
}

// ---- Catch -----------------------------------------------------------

function renderCatch(id) {
  const c = byId(D.catches(), id);
  if (!c) return notFound('fish');
  const trip = byId(D.trips(), c.trip_id);
  const mine = isMine(c);
  setChrome({ title: `${c.species} · ${fmtLen(c.length_cm) || fmtDate(c.caught_at)}`, backBtn: true });
  const cond = c.conditions || {};
  const lure = c.lure_id && byId(D.lures(), c.lure_id);
  const facts = [
    ['Angler', esc(memberName(c.owner))],
    ['When', esc(`${fmtDate(c.caught_at)} at ${fmtTime(c.caught_at)}`)],
    ['Where', trip ? `<a href="#/trip/${trip.id}">${esc(markName(trip.mark_id))}</a>` : ''],
    ['Length', esc(fmtLen(c.length_cm) || '—')],
    ['Weight', esc(c.weight_g ? `${fmtWeight(c.weight_g)}` : '—')],
    ['Kept?', c.kept ? 'Kept' : 'Released'],
    ['Who sees it', c.is_private ? '🔒 Only you' : 'The whole group'],
    ['Lure', lure ? `<a class="lure-link" href="#/lure/${lure.id}">${lureThumb(lure, 'mini')}${esc(lureName(lure.id))}</a>` : '—']
  ];
  const cf = [];
  if (cond.tide) {
    const td = cond.tide;
    cf.push(['Tide', esc(td.state + (td.last && td.hours_since != null ? ` — ${td.hours_since}h after ${td.last.type} water (${fmtTime(td.last.time)})` : ''))]);
    if (td.next) cf.push(['Next', esc(`${td.next.type === 'high' ? 'High' : 'Low'} water at ${fmtTime(td.next.time)}`)]);
  }
  if (cond.weather) {
    const w = cond.weather;
    if (w.wind_mph != null) cf.push(['Wind', esc(`${w.wind_from} ${Math.round(w.wind_mph)} mph${w.gust_mph ? `, gusting ${Math.round(w.gust_mph)}` : ''}`)]);
    if (w.summary) cf.push(['Weather', esc(`${w.summary}${w.air_c != null ? `, ${Math.round(w.air_c)}°C` : ''}`)]);
    if (w.pressure_hpa) cf.push(['Pressure', esc(`${Math.round(w.pressure_hpa)} hPa${w.pressure_trend ? ' (' + w.pressure_trend.toLowerCase() + ')' : ''}`)]);
  }
  if (cond.sea) {
    if (cond.sea.wave_m != null) cf.push(['Waves', esc(`${cond.sea.wave_m} m`)]);
    if (cond.sea.sea_c != null) cf.push(['Sea temp', esc(`${cond.sea.sea_c}°C`)]);
  }
  if (cond.moon) cf.push(['Moon', esc(`${cond.moon.name} (${cond.moon.illum}%)${cond.moon.springs ? ' — springs' : ''}`)]);
  const warns = mine ? bassWarnings(c) : [];
  view().innerHTML = `
    ${c.photo_paths && c.photo_paths.length ? `<div class="gallery">${c.photo_paths.map((p) => imgTag(p, 'full', '')).join('')}</div>` : ''}
    ${c._pending ? `<div class="note">⬆ Waiting to upload${c._error ? ` — ${esc(c._error)}` : ''}</div>` : ''}
    ${warns.map((w) => `<div class="warn">⚠️ ${esc(w)}</div>`).join('')}
    <div class="card" style="margin-top:12px"><dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      ${c.notes ? `<p style="margin-bottom:0">${esc(c.notes)}</p>` : ''}</div>
    <h2>Conditions</h2>
    <div class="card">${cf.length ? `<dl class="facts">${cf.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      <p class="small muted" style="margin-bottom:0">Weather, sea and modelled tide from Open-Meteo — good for spotting patterns, not for navigation.</p>`
      : `<p class="muted" style="margin:0">${c._pending ? 'Conditions are added when the fish uploads.' : 'No conditions recorded (the mark may have no GPS position).'}</p>`}</div>
    ${mine ? `<div class="btn-row"><button class="btn" id="edit">Edit</button><button class="btn danger" id="del">Delete</button></div>` : ''}`;
  hydrateImages();
  if (!mine) return;
  $('#edit').onclick = () => go(`#/catch/${c.id}/edit`);
  $('#del').onclick = async () => {
    if (!confirm('Delete this fish and its photos? This can\'t be undone.')) return;
    await deleteRow('catch', c, c.photo_paths);
    toast('Deleted');
    back('#/feed');
  };
}

function lureOptions(selected) {
  const lures = D.lures().filter((l) => !l.retired || l.id === selected);
  const mine = lures.filter(isMine), theirs = lures.filter((l) => !isMine(l));
  const opt = (l) => `<option value="${l.id}" ${l.id === selected ? 'selected' : ''}>${esc(lureName(l.id))}</option>`;
  return `<option value="">— No lure / not sure —</option>
    ${mine.length ? `<optgroup label="My lures">${mine.map(opt).join('')}</optgroup>` : ''}
    ${theirs.length ? `<optgroup label="Group's lures">${theirs.map(opt).join('')}</optgroup>` : ''}
    <option value="__new">＋ Add a new lure…</option>`;
}

function photoPickerHtml() {
  const ph = S.formState.photos;
  return ph.map((p, i) => `<div class="ph">${p.url ? `<img src="${p.url}" alt="">` : imgTag(p.path, 'thumb', '')}
      <button type="button" data-rm="${i}" aria-label="Remove photo">✕</button></div>`).join('') +
    `<label class="add" for="photoIn" style="margin:0"><span>📷</span>Add photo</label>`;
}

function renderCatchForm(id, tripId) {
  const c = id ? byId(D.catches(), id) : null;
  if (id && (!c || !isMine(c))) return notFound('fish');
  const trip = byId(D.trips(), c ? c.trip_id : tripId);
  if (!trip || !isMine(trip)) return notFound('trip');
  setChrome({ title: c ? 'Edit fish' : 'Log a fish', backBtn: true, tabs: false });
  const lastLure = !c && D.catches().find((x) => isMine(x) && x.lure_id);
  const defTime = c ? c.caught_at : (trip.trip_date === todayStr() ? new Date() : new Date(trip.trip_date + 'T' + (trip.started_at ? fmtTime(trip.started_at) : '12:00')));
  let lb = '', oz = '', kg = '';
  if (c && c.weight_g) {
    const totalOz = c.weight_g / 28.349523125;
    lb = Math.floor(totalOz / 16); oz = Math.round(totalOz - lb * 16);
    if (oz === 16) { lb++; oz = 0; }
    kg = (c.weight_g / 1000).toFixed(2);
  }
  S.formState = {
    photos: (c ? c.photo_paths || [] : []).map((p) => p.startsWith('pending:')
      ? { kind: 'pending', path: p, url: S.pendingUrls.get(p.slice(8)) } : { kind: 'server', path: p }),
    kept: c ? c.kept : false,
    isPrivate: c ? !!c.is_private : false,
    timeEdited: !!c
  };
  const myLures = D.lures().filter((l) => isMine(l) && !l.retired);
  const pickLures = [...new Map([...D.catches().filter((x) => isMine(x) && x.lure_id).map((x) => x.lure_id), ...myLures.map((l) => l.id)]
    .map((id) => [id, byId(D.lures(), id)]).filter(([, l]) => l && !l.retired)).values()].slice(0, 10);
  view().innerHTML = `<form id="f">
    <div class="photo-picker" id="pp">${photoPickerHtml()}</div>
    <input id="photoIn" type="file" accept="image/*" multiple hidden>
    <div id="photoTime" class="note" hidden></div>
    <label for="species">Species</label>
    <select id="species">${SPECIES.map((s) => `<option ${s === (c ? c.species : 'Bass') ? 'selected' : ''}>${s}</option>`).join('')}</select>
    <label for="when">Time caught</label><input id="when" type="datetime-local" value="${esc(localInput(defTime))}" required>
    <div class="two">
      <div><label for="len">Length (cm)</label><input id="len" type="number" inputmode="decimal" step="0.5" min="0" max="150" value="${esc(c && c.length_cm ? +c.length_cm : '')}"></div>
      <div>${S.units === 'kg'
        ? `<label for="kg">Weight (kg)</label><input id="kg" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(kg)}">`
        : `<label>Weight (lb / oz)</label><div class="row"><input id="lb" type="number" inputmode="numeric" min="0" max="30" placeholder="lb" value="${esc(lb)}" aria-label="pounds">
          <input id="oz" type="number" inputmode="numeric" min="0" max="15" placeholder="oz" value="${esc(oz)}" aria-label="ounces"></div>`}</div>
    </div>
    <label>Kept or released?</label>
    <div class="seg" id="kept"><button type="button" data-k="0" class="${!S.formState.kept ? 'on' : ''}">Released</button>
      <button type="button" data-k="1" class="${S.formState.kept ? 'on' : ''}">Kept</button></div>
    <div id="warns"></div>
    <label for="lure">Lure</label>
    ${pickLures.length ? `<div class="lure-picks" id="lurePicks">${pickLures.map((l) => `<button type="button" data-lure="${l.id}">
      ${lureThumb(l, 'lp-img')}<span>${esc(l.name)}</span></button>`).join('')}</div>` : ''}
    <select id="lure">${lureOptions(c ? c.lure_id : lastLure ? lastLure.lure_id : '')}</select>
    <div id="newLure" class="card" hidden style="margin-top:10px">
      <label for="lname" style="margin-top:0">Lure name</label><input id="lname" list="presetNames" placeholder="Start typing, e.g. Komomo" autocomplete="off">
      <datalist id="presetNames">${LURE_PRESETS.map((p) => `<option value="${esc(p.name)}">`).join('')}</datalist>
      <div class="two"><div><label for="ltype">Type</label><select id="ltype">${LURE_TYPES.map((t) => `<option>${t}</option>`).join('')}</select></div>
        <div><label for="lcol">Colour</label><input id="lcol" placeholder="e.g. Ghost"></div></div>
    </div>
    <label for="notes">Notes</label><textarea id="notes" placeholder="How it took, retrieve, depth…">${esc(c ? c.notes : '')}</textarea>
    <label>Who can see this fish?</label>
    <div class="seg" id="priv"><button type="button" data-p="0" class="${!S.formState.isPrivate ? 'on' : ''}">The group</button>
      <button type="button" data-p="1" class="${S.formState.isPrivate ? 'on' : ''}">🔒 Only me</button></div>
    <p class="small muted" id="privNote" ${S.formState.isPrivate ? '' : 'hidden'}>Only you will see this fish, its photos and conditions. It's left out of everyone else's stats. Your mates still see the trip itself.</p>
    <div class="btn-row"><button class="btn primary" type="submit">${c ? 'Save changes' : 'Save fish'}</button></div>
    <p class="small muted">Tide, weather and moon are added automatically for the mark and time.</p>
  </form>`;
  $('#backBtn').onclick = () => back(`#/trip/${trip.id}`);

  const redrawPhotos = () => {
    $('#pp').innerHTML = photoPickerHtml();
    $$('[data-rm]').forEach((b) => b.onclick = () => {
      const p = S.formState.photos.splice(+b.dataset.rm, 1)[0];
      if (p.kind === 'new' && p.url) URL.revokeObjectURL(p.url);
      redrawPhotos();
    });
    hydrateImages($('#pp'));
  };
  redrawPhotos();
  $('#photoIn').onchange = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    for (const f of files) {
      try {
        const taken = await store.readPhotoTime(f);
        const { full, thumb } = await preparePhotoSafe(f);
        S.formState.photos.push({ kind: 'new', name: store.uuid().slice(0, 8), full, thumb, url: URL.createObjectURL(thumb) });
        redrawPhotos();
        if (taken && !S.formState.timeEdited && !S.formState.timeFromPhoto) usePhotoTime(taken);
      } catch (err) { toast(err.message); }
    }
  };
  // The time the photo was taken becomes the catch time (unless you've already set the time yourself).
  const usePhotoTime = (taken) => {
    S.formState.timeFromPhoto = true;
    $('#when').value = localInput(taken);
    const n = $('#photoTime');
    n.hidden = false;
    const sameDay = localDate(taken) === trip.trip_date;
    n.innerHTML = `🕑 Time set from the photo: <b>${esc(fmtDate(taken))} at ${esc(fmtTime(taken))}</b>.` +
      (sameDay ? '' : ` <span style="color:var(--warn)">That's a different day from this trip (${esc(fmtDate(trip.trip_date))}) — check it's the right photo or trip.</span>`) +
      ' You can still change the time below.';
    showWarns();
  };

  const readForm = () => {
    let weight = null;
    if (S.units === 'kg') { const v = parseFloat($('#kg').value); weight = v > 0 ? Math.round(v * 1000) : null; }
    else {
      const l = parseFloat($('#lb').value) || 0, o = parseFloat($('#oz').value) || 0;
      weight = l || o ? Math.round((l * 16 + o) * 28.349523125) : null;
    }
    const len = parseFloat($('#len').value);
    return {
      species: $('#species').value,
      caught_at: $('#when').value ? new Date($('#when').value).toISOString() : new Date().toISOString(),
      length_cm: len > 0 ? len : null,
      weight_g: weight,
      kept: S.formState.kept,
      notes: $('#notes').value.trim() || null
    };
  };
  const showWarns = () => {
    const w = bassWarnings({ ...(c || {}), ...readForm(), id: c ? c.id : null });
    $('#warns').innerHTML = w.map((x) => `<div class="warn">⚠️ ${esc(x)}</div>`).join('');
  };
  $$('#kept button').forEach((b) => b.onclick = () => {
    S.formState.kept = b.dataset.k === '1';
    $$('#kept button').forEach((x) => x.classList.toggle('on', x === b));
    showWarns();
  });
  ['#len', '#species', '#when'].forEach((s) => $(s).addEventListener('input', showWarns));
  $('#when').addEventListener('input', () => { S.formState.timeEdited = true; $('#photoTime').hidden = true; });
  $$('#priv button').forEach((b) => b.onclick = () => {
    S.formState.isPrivate = b.dataset.p === '1';
    $$('#priv button').forEach((x) => x.classList.toggle('on', x === b));
    $('#privNote').hidden = !S.formState.isPrivate;
  });
  const markPick = () => $$('#lurePicks button').forEach((b) => b.classList.toggle('on', b.dataset.lure === $('#lure').value));
  $$('#lurePicks button').forEach((b) => b.onclick = () => { $('#lure').value = b.dataset.lure; $('#newLure').hidden = true; markPick(); });
  $('#lure').addEventListener('change', markPick);
  markPick();
  $('#lname').addEventListener('input', () => {
    const p = presetByName($('#lname').value);
    if (p) $('#ltype').value = p.type;
  });
  showWarns();
  $('#lure').onchange = () => { $('#newLure').hidden = $('#lure').value !== '__new'; if (!$('#newLure').hidden) $('#lname').focus(); };

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#f button[type=submit]');
    btn.disabled = true;
    try {
      let lureId = $('#lure').value || null;
      if (lureId === '__new') {
        const name = $('#lname').value.trim();
        if (!name) { toast('Give the lure a name'); return; }
        lureId = store.uuid();
        const preset = presetByName(name);
        await save('lure', { id: lureId, owner: S.uid, name, lure_type: $('#ltype').value, colour: $('#lcol').value.trim() || null,
          brand: preset && preset.brand || null, weight_g: preset && preset.weight || null, notes: null, photo_path: null,
          retired: false, created_at: new Date().toISOString() });
      }
      const f = readForm();
      const photos = S.formState.photos;
      const row = {
        ...(c ? stripLocal(c) : { id: store.uuid(), owner: S.uid, trip_id: trip.id, created_at: new Date().toISOString(), conditions: null }),
        ...f, lure_id: lureId, is_private: S.formState.isPrivate,
        photo_paths: photos.map((p) => (p.kind === 'new' ? 'pending:' + p.name : p.path))
      };
      const removePaths = c ? (c.photo_paths || []).filter((p) => !row.photo_paths.includes(p)) : [];
      const newPhotos = photos.filter((p) => p.kind === 'new').map(({ name, full, thumb }) => ({ name, full, thumb }));
      const needsConditions = !c || c.caught_at !== row.caught_at || !c.conditions;
      let loc = null;
      const mark = byId(D.marks(), trip.mark_id);
      if (needsConditions && (!mark || mark.lat == null) && Math.abs(Date.now() - new Date(row.caught_at)) < 6 * 3600000) loc = await getPos(6000);
      await save('catch', row, { newPhotos, removePaths, needsConditions, loc });
      S.formState = null;
      toast(c ? 'Saved' : (row.kept ? 'Fish logged 🐟' : 'Fish logged — released 🐟'));
      location.replace(`#/trip/${trip.id}`);
    } finally {
      btn.disabled = false;
    }
  };
}

async function preparePhotoSafe(file) {
  try { return await store.preparePhoto(file); }
  catch { throw new Error(`Couldn't read ${file.name || 'that photo'} — try another`); }
}

// ---- Lures -----------------------------------------------------------

function lureStats(lureId) {
  const fish = D.catches().filter((c) => c.lure_id === lureId);
  const best = fish.filter((c) => c.length_cm).sort((a, b) => b.length_cm - a.length_cm)[0];
  return { fish, best };
}

function renderLures() {
  setChrome({ title: 'Lures', backBtn: true });
  const lures = D.lures();
  const row = (l) => {
    const { fish, best } = lureStats(l.id);
    return `<div class="list-item" data-href="#/lure/${l.id}">
      ${lureThumb(l)}
      <div class="grow"><b>${esc(l.name)}</b>${l.retired ? ' <span class="pill">Retired</span>' : ''}
      <div class="muted small">${esc([l.lure_type, l.colour, l.weight_g ? +l.weight_g + 'g' : ''].filter(Boolean).join(' · '))}</div>
      <div class="small">${fish.length} fish${best ? ` · best ${+best.length_cm} cm` : ''}</div></div></div>`;
  };
  const mine = lures.filter(isMine), theirs = lures.filter((l) => !isMine(l));
  const have = new Set(mine.map((l) => l.name.toLowerCase()));
  const quick = LURE_PRESETS.map((p, i) => [p, i]).filter(([p]) => p.colours || !have.has(p.name.toLowerCase()));
  view().innerHTML = `<button class="btn primary block" id="add">＋ Add a lure</button>
    <h2>My lures</h2><div class="card">${mine.length ? mine.map(row).join('') : '<p class="muted">None yet — tap a lure below to add it in one go.</p>'}</div>
    ${quick.length ? `<h2>Quick add</h2><p class="small muted" style="margin-top:-4px">Popular bass lures and baits. Tap one, add the colour, and snap a photo of your own if you like — the drawing is just a stand-in.</p>
      <div class="quick-grid">${quick.map(([p, i]) => `<button class="quick-lure" data-href="#/lure/new/${i}">
        <div class="lure-art">${lureArt(p)}</div><b>${esc(p.name)}</b><span>${p.colours ? `${p.colours.length} colours · ${p.sizes ? p.sizes.map((z) => z.label).join(' / ') : p.weights.join('g or ') + 'g'}` : esc(p.type) + (p.weight ? ` · ${p.weight}g` : '')}</span></button>`).join('')}</div>` : ''}
    ${theirs.length ? `<h2>The group's lures</h2><div class="card">${theirs.map(row).join('')}</div>` : ''}`;
  $('#add').onclick = () => go('#/lure/new');
  $('#backBtn').onclick = () => back('#/more');
  bindTaps();
  hydrateImages();
}

function renderLure(id) {
  const l = byId(D.lures(), id);
  if (!l) return notFound('lure');
  setChrome({ title: l.name, backBtn: true });
  const { fish, best } = lureStats(l.id);
  const marks = countBy(fish, (c) => { const t = byId(D.trips(), c.trip_id); return t ? markName(t.mark_id) : null; });
  view().innerHTML = `
    ${l.photo_path ? `<div class="gallery">${imgTag(l.photo_path, 'full', '', 'Lure')}</div>`
      : `<div class="lure-hero lure-art">${lureArt(l)}<span>Drawing — ${isMine(l) ? 'tap Edit to add a photo of your lure' : 'no photo yet'}</span></div>`}
    <div class="card"><dl class="facts">
      <dt>Owner</dt><dd>${esc(memberName(l.owner))}</dd>
      ${l.brand ? `<dt>Brand</dt><dd>${esc(l.brand)}</dd>` : ''}
      ${l.lure_type ? `<dt>Type</dt><dd>${esc(l.lure_type)}</dd>` : ''}
      ${l.colour ? `<dt>Colour</dt><dd>${esc(l.colour)}</dd>` : ''}
      ${l.weight_g ? `<dt>Weight</dt><dd>${+l.weight_g} g</dd>` : ''}
      <dt>Fish</dt><dd>${fish.length}${best ? ` · best ${esc(sizeLine(best))}` : ''}</dd>
    </dl>${l.notes ? `<p style="margin-bottom:0">${esc(l.notes)}</p>` : ''}</div>
    ${marks.length ? `<h2>Where it's caught</h2><div class="card">${bars(marks)}</div>` : ''}
    ${isMine(l) ? '<div class="btn-row"><button class="btn" id="edit">Edit</button><button class="btn danger" id="del">Delete</button></div>' : ''}`;
  hydrateImages();
  if (!isMine(l)) return;
  $('#edit').onclick = () => go(`#/lure/${l.id}/edit`);
  $('#del').onclick = async () => {
    if (!confirm(fish.length ? `This lure is on ${fish.length} fish. Delete it anyway? (Tip: mark it "retired" instead to keep your stats.)` : 'Delete this lure?')) return;
    await deleteRow('lure', l, [l.photo_path]);
    toast('Lure deleted');
    go('#/lures');
  };
}

function renderLureForm(id, presetIdx) {
  let l = id ? byId(D.lures(), id) : null;
  const preset = !id && presetIdx != null ? LURE_PRESETS[+presetIdx] : null;
  if (id && (!l || !isMine(l))) return notFound('lure');
  setChrome({ title: l ? 'Edit lure' : 'New lure', backBtn: true, tabs: false });
  S.formState = { photos: l && l.photo_path ? [l.photo_path.startsWith('pending:')
    ? { kind: 'pending', path: l.photo_path, url: S.pendingUrls.get(l.photo_path.slice(8)) } : { kind: 'server', path: l.photo_path }] : [] };
  const v = l || (preset ? { name: preset.name, brand: preset.brand, lure_type: preset.type, weight_g: preset.weight } : null);
  view().innerHTML = `<form id="f">
    <div class="row" style="align-items:flex-start;gap:12px"><div class="lure-art form-art" id="art">${lureArt(v || {})}</div>
      <div class="photo-picker grow" id="pp" style="grid-template-columns:repeat(2,1fr)"></div></div>
    <p class="small muted" style="margin:6px 0 0">A drawing is used until you add a photo of your own lure.</p>
    <input id="photoIn" type="file" accept="image/*" hidden>
    <label for="name">Name / model</label><input id="name" required list="presetNames" autocomplete="off" value="${esc(v ? v.name : '')}" placeholder="e.g. IMA Komomo SF-125">
    <datalist id="presetNames">${LURE_PRESETS.map((p) => `<option value="${esc(p.name)}">`).join('')}</datalist>
    <div class="two"><div><label for="brand">Brand</label><input id="brand" value="${esc(v ? v.brand : '')}"></div>
      <div><label for="type">Type</label><select id="type">${LURE_TYPES.map((t) => `<option ${v && v.lure_type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>
    ${preset && preset.colours ? `<label>Colour</label><div class="chips wrap" id="colPick">${preset.colours.map((c) => `<button type="button" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>` : ''}
    ${preset && preset.sizes ? `<label>Size</label><div class="chips wrap" id="sizePick">${preset.sizes.map((z) => `<button type="button" data-v="${esc(z.label)}">${esc(z.label)} · ${esc(z.length)} · ${z.weight}g</button>`).join('')}</div>` : ''}
    ${preset && preset.weights ? `<label>Weight</label><div class="chips wrap" id="wtPick">${preset.weights.map((w) => `<button type="button" data-v="${w}">${w}g</button>`).join('')}</div>` : ''}
    <div class="two"><div><label for="col">Colour</label><input id="col" value="${esc(l ? l.colour : preset && preset.colours ? preset.colours[0] : '')}" placeholder="e.g. Ghost, Pearl"></div>
      <div><label for="wt">Weight (g)</label><input id="wt" type="number" inputmode="decimal" step="0.5" min="0" value="${esc(v && v.weight_g ? +v.weight_g : '')}"></div></div>
    <label for="notes">Notes</label><textarea id="notes" placeholder="Hook size, retrieve that works…">${esc(l ? l.notes : '')}</textarea>
    <div class="row" style="margin-top:14px"><input type="checkbox" id="ret" ${l && l.retired ? 'checked' : ''}><label for="ret" style="margin:0;color:var(--text)">Retired (lost, worn out) — hide from the lure picker</label></div>
    <div class="btn-row"><button class="btn primary" type="submit">Save lure</button></div></form>`;
  $('#backBtn').onclick = () => back('#/lures');
  const redrawArt = () => {
    $('#art').innerHTML = lureArt({ name: $('#name').value, lure_type: $('#type').value, colour: $('#col').value });
    $$('#colPick button').forEach((b) => b.classList.toggle('on', b.dataset.v === $('#col').value));
    $$('#wtPick button').forEach((b) => b.classList.toggle('on', +b.dataset.v === +$('#wt').value));
  };
  $('#type').addEventListener('change', redrawArt);
  $('#col').addEventListener('input', redrawArt);
  $('#wt').addEventListener('input', redrawArt);
  $$('#colPick button').forEach((b) => b.onclick = () => { $('#col').value = b.dataset.v; redrawArt(); });
  $$('#wtPick button').forEach((b) => b.onclick = () => { $('#wt').value = b.dataset.v; redrawArt(); });
  const pickSize = (label) => {
    const z = preset.sizes.find((x) => x.label === label);
    $('#name').value = `${preset.name} ${z.label}`;
    $('#wt').value = z.weight;
    $$('#sizePick button').forEach((b) => b.classList.toggle('on', b.dataset.v === label));
    redrawArt();
  };
  $$('#sizePick button').forEach((b) => b.onclick = () => pickSize(b.dataset.v));
  if (preset && preset.sizes) pickSize(preset.sizes[1] ? preset.sizes[1].label : preset.sizes[0].label);
  redrawArt();
  $('#name').addEventListener('input', () => {
    const p = presetByName($('#name').value);
    if (p && !l) {
      $('#type').value = p.type;
      if (!$('#brand').value && p.brand) $('#brand').value = p.brand;
      if (!$('#wt').value && p.weight) $('#wt').value = p.weight;
    }
    redrawArt();
  });
  if (preset && !preset.colours) setTimeout(() => $('#col').focus(), 50);
  const redraw = () => {
    $('#pp').innerHTML = photoPickerHtml().replace('Add photo', S.formState.photos.length ? 'Replace' : 'Add photo');
    $$('[data-rm]').forEach((b) => b.onclick = () => { S.formState.photos = []; redraw(); });
    hydrateImages($('#pp'));
  };
  redraw();
  $('#photoIn').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const { full, thumb } = await preparePhotoSafe(f);
      S.formState.photos = [{ kind: 'new', name: store.uuid().slice(0, 8), full, thumb, url: URL.createObjectURL(thumb) }];
      redraw();
    } catch (err) { toast(err.message); }
  };
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const p = S.formState.photos[0];
    const row = {
      ...(l ? stripLocal(l) : { id: store.uuid(), owner: S.uid, created_at: new Date().toISOString() }),
      name: $('#name').value.trim(), brand: $('#brand').value.trim() || null, lure_type: $('#type').value,
      colour: $('#col').value.trim() || null, weight_g: parseFloat($('#wt').value) || null,
      notes: $('#notes').value.trim() || null, retired: $('#ret').checked,
      photo_path: p ? (p.kind === 'new' ? 'pending:' + p.name : p.path) : null
    };
    const removePaths = l && l.photo_path && l.photo_path !== row.photo_path ? [l.photo_path] : [];
    const newPhotos = p && p.kind === 'new' ? [{ name: p.name, full: p.full, thumb: p.thumb }] : [];
    await save('lure', row, { newPhotos, removePaths });
    S.formState = null;
    toast('Lure saved');
    location.replace(`#/lure/${row.id}`);
  };
}

// ---- Marks -----------------------------------------------------------

function renderMarks() {
  if (S.map) { try { S.map.remove(); } catch { /* already gone */ } S.map = null; }
  setChrome({ title: 'Marks', tab: 'marks' });
  if (!S.marksView) S.marksView = localStorage.getItem('marksView') || 'old';
  const marks = D.marks();
  const fishAt = (m) => markCatches(m.id);
  const row = (m) => {
    const n = fishAt(m).length;
    return `<div class="list-item" data-href="#/mark/${m.id}"><div class="thumb">${m.is_private ? '🔒' : '📍'}</div>
      <div class="grow"><b>${esc(m.name)}</b><div class="muted small">${m.lat != null ? 'GPS saved' : 'No GPS position'} · ${n} fish
      ${isMine(m) ? '' : ' · ' + esc(memberName(m.owner))}</div></div></div>`;
  };
  const mine = marks.filter(isMine), theirs = marks.filter((m) => !isMine(m));
  const withGps = marks.filter((m) => m.lat != null);
  const offOld = withGps.filter((m) => !oldMapPosition(m.lat, m.lng)).length;
  const old = S.marksView === 'old';
  view().innerHTML = `
    <div class="seg" style="margin-bottom:10px"><button data-v="old" class="${old ? 'on' : ''}">🗺️ Old map</button>
      <button data-v="today" class="${!old ? 'on' : ''}">🛰️ Today's map</button></div>
    <div id="map" class="marks-map ${old ? 'old' : ''}"></div>
    <p class="small muted">${!withGps.length ? 'No marks with a GPS position yet — add one below.'
      : old ? `Pins are placed from each mark's GPS onto our old map of Galloway. The old map isn't drawn to modern accuracy, so a pin can be a km or two out.${offOld ? ` ${offOld} mark${offOld === 1 ? ' is' : 's are'} outside this map's area — see Today's map.` : ''}`
      : 'Pins show the marks you can see. 🔒 = private to you.'}</p>
    <button class="btn primary block" id="add">＋ Add a mark</button>
    <p class="small muted">🔒 Private marks: only you see the name and spot. Your mates still see your fish, shown as "Private mark".</p>
    <h2>My marks</h2><div class="card">${mine.length ? mine.map(row).join('') : '<p class="muted">None yet.</p>'}</div>
    ${theirs.length ? `<h2>Shared by the group</h2><div class="card">${theirs.map(row).join('')}</div>` : ''}`;
  $$('.seg button[data-v]').forEach((b) => b.onclick = () => {
    S.marksView = b.dataset.v;
    localStorage.setItem('marksView', S.marksView);
    renderMarks();
  });
  $('#add').onclick = () => go('#/mark/new');
  bindTaps();
  const pin = (m) => {
    const n = fishAt(m).length;
    return L.divIcon({ className: '', iconSize: null, html: `<div class="map-pin ${m.is_private ? 'priv' : ''}"><span class="dot"></span><span class="lbl">${m.is_private ? '🔒 ' : ''}${esc(m.name)} · ${n}🐟</span></div>` });
  };
  const popup = (m) => {
    const fish = fishAt(m);
    const best = fish.filter(isBass).sort((a, b) => (b.length_cm || 0) - (a.length_cm || 0))[0];
    const el = document.createElement('div');
    el.innerHTML = `<b>${esc(m.name)}</b><br>${fish.length} fish${best && best.length_cm ? `, best ${+best.length_cm} cm` : ''}<br><small>${esc(memberName(m.owner))}</small><br><a href="#/mark/${m.id}">Open mark ›</a>`;
    return el;
  };
  if (old) {
    const W = OLD_MAP.width, H = OLD_MAP.height, bounds = [[0, 0], [H, W]];
    const box = $('#map').getBoundingClientRect();
    // Start zoomed so the old map fills the box (no empty margins); you can pinch in for detail.
    const cover = Math.log2(Math.max(box.width / W, box.height / H));
    const map = L.map('map', { crs: L.CRS.Simple, minZoom: cover - 0.25, maxZoom: cover + 3, zoomSnap: 0.25,
      attributionControl: false, maxBounds: bounds, maxBoundsViscosity: 1 });
    S.map = map;
    L.imageOverlay(OLD_MAP.src, bounds).addTo(map);
    map.setView([H / 2, W / 2], cover);
    const pts = [];
    for (const m of withGps) {
      const pos = oldMapPosition(m.lat, m.lng);
      if (!pos) continue;
      const ll = [H * (1 - pos.v), W * pos.u];
      L.marker(ll, { icon: pin(m) }).addTo(map).bindPopup(popup(m));
      pts.push(ll);
    }
    if (pts.length) map.setView(L.latLngBounds(pts).getCenter(), cover);
  } else {
    const map = L.map('map').setView([54.8, -4.6], 9);
    S.map = map;
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    const pts = [];
    for (const m of withGps) {
      L.marker([m.lat, m.lng], { icon: pin(m) }).addTo(map).bindPopup(popup(m));
      pts.push([m.lat, m.lng]);
    }
    if (pts.length) map.fitBounds(pts, { padding: [40, 40], maxZoom: 14 });
  }
  setTimeout(() => S.map && S.map.invalidateSize(), 100);
}

function markCatches(id) {
  return D.catches().filter((c) => { const t = byId(D.trips(), c.trip_id); return t && t.mark_id === id; });
}

function renderMark(id) {
  const m = byId(D.marks(), id);
  if (!m) return notFound('mark');
  setChrome({ title: m.name, backBtn: true });
  const fish = markCatches(id);
  const trips = D.trips().filter((t) => t.mark_id === id);
  view().innerHTML = `
    ${m.lat != null ? '<div id="mm" class="mini-map" style="margin:0 0 12px"></div>' : ''}
    ${(() => { const pos = oldMapPosition(m.lat, m.lng); return pos ? `<div class="oldmap-mini" style="background-position:${(pos.u * 100).toFixed(2)}% ${(pos.v * 100).toFixed(2)}%">
      <span class="oldmap-dot" style="left:${(pos.u * 100).toFixed(2)}%;top:${(pos.v * 100).toFixed(2)}%"></span><span class="oldmap-cap">On our old map of Galloway</span></div>` : ''; })()}
    <div class="card"><dl class="facts">
      <dt>Added by</dt><dd>${esc(memberName(m.owner))}</dd>
      <dt>Visibility</dt><dd>${m.is_private ? '🔒 Private to ' + (isMine(m) ? 'you' : 'them') : 'Shared with the group'}</dd>
      <dt>Trips</dt><dd>${trips.length} (${trips.filter((t) => !D.catches().some((c) => c.trip_id === t.id)).length} blank)</dd>
      <dt>Fish</dt><dd>${fish.length}</dd>
      ${m.lat != null ? `<dt>Position</dt><dd><a href="https://www.google.com/maps/search/?api=1&query=${m.lat},${m.lng}" target="_blank" rel="noopener">${m.lat.toFixed(4)}, ${m.lng.toFixed(4)}</a></dd>` : ''}
    </dl>${m.notes ? `<p style="margin-bottom:0">${esc(m.notes)}</p>` : ''}</div>
    ${fish.length ? `<h2>Best lures here</h2><div class="card">${bars(countBy(fish, (c) => lureName(c.lure_id) || null))}</div>
      <h2>Best tide here</h2><div class="card">${bars(countBy(fish, (c) => c.conditions && c.conditions.tide && c.conditions.tide.phase), 'natural')}</div>` : ''}
    ${isMine(m) ? '<div class="btn-row"><button class="btn" id="edit">Edit mark</button><button class="btn danger" id="del">Delete</button></div>' : ''}`;
  if (m.lat != null) miniMap('mm', m.lat, m.lng, false);
  if (!isMine(m)) return;
  $('#edit').onclick = () => go(`#/mark/${m.id}/edit`);
  $('#del').onclick = async () => {
    if (!confirm(trips.length ? `${trips.length} trip(s) use this mark. They'll be kept but show "No mark". Delete?` : 'Delete this mark?')) return;
    await deleteRow('mark', m);
    toast('Mark deleted');
    go('#/marks');
  };
}

function miniMap(elId, lat, lng, editable, onMove) {
  const map = L.map(elId, { zoomControl: true, attributionControl: true }).setView([lat ?? 55.6, lng ?? -4.9], lat != null ? 15 : 7);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
  let marker = lat != null ? L.marker([lat, lng], { draggable: editable }).addTo(map) : null;
  if (editable) {
    const place = (ll) => {
      if (!marker) marker = L.marker(ll, { draggable: true }).addTo(map);
      marker.setLatLng(ll);
      marker.off('dragend').on('dragend', () => onMove(marker.getLatLng()));
      onMove(ll);
    };
    map.on('click', (e) => place(e.latlng));
    if (marker) marker.on('dragend', () => onMove(marker.getLatLng()));
    return { map, place };
  }
  return { map };
}

function renderMarkForm(id) {
  const m = id ? byId(D.marks(), id) : null;
  if (id && (!m || !isMine(m))) return notFound('mark');
  setChrome({ title: m ? 'Edit mark' : 'New mark', backBtn: true, tabs: false });
  S.formState = { lat: m ? m.lat : null, lng: m ? m.lng : null };
  view().innerHTML = `<form id="f">
    <label for="name">Name</label><input id="name" required value="${esc(m ? m.name : '')}" placeholder="e.g. Ardrossan north beach">
    <label>Position — tap the map or drag the pin</label>
    <button type="button" class="btn block" id="gps">📍 Use where I am now</button>
    <div id="mm" class="mini-map"></div><p class="small muted" id="pos"></p>
    <div class="row" style="margin-top:6px"><input type="checkbox" id="priv" ${!m || m.is_private ? 'checked' : ''}>
      <label for="priv" style="margin:0;color:var(--text)">Private — only I can see this mark</label></div>
    <label for="notes">Notes (access, best state of tide, snags…)</label><textarea id="notes">${esc(m ? m.notes : '')}</textarea>
    <div class="btn-row"><button class="btn primary" type="submit">Save mark</button></div></form>`;
  $('#backBtn').onclick = () => back('#/marks');
  const showPos = () => { $('#pos').textContent = S.formState.lat != null ? `${(+S.formState.lat).toFixed(5)}, ${(+S.formState.lng).toFixed(5)}` : 'No position set yet.'; };
  const mm = miniMap('mm', S.formState.lat, S.formState.lng, true, (ll) => {
    S.formState.lat = +ll.lat.toFixed(5); S.formState.lng = +ll.lng.toFixed(5); showPos();
  });
  showPos();
  $('#gps').onclick = async () => {
    $('#gps').textContent = '📍 Finding you…';
    const p = await getPos();
    $('#gps').textContent = '📍 Use where I am now';
    if (!p) return toast('Couldn\'t get a GPS fix — allow location for this app, or tap the map');
    mm.place(L.latLng(p.lat, p.lng));
    mm.map.setView([p.lat, p.lng], 16);
  };
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const row = {
      ...(m ? stripLocal(m) : { id: store.uuid(), owner: S.uid, created_at: new Date().toISOString() }),
      name: $('#name').value.trim(), lat: S.formState.lat, lng: S.formState.lng,
      is_private: $('#priv').checked, notes: $('#notes').value.trim() || null
    };
    await save('mark', row);
    S.formState = null;
    toast('Mark saved');
    location.replace(`#/mark/${row.id}`);
  };
}

// ---- Map -------------------------------------------------------------

// ---- Stats -----------------------------------------------------------

function countBy(list, keyFn) {
  const m = new Map();
  for (const x of list) {
    const k = keyFn(x);
    if (k == null || k === '') continue;
    m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m.entries()];
}

// mode: 'count' = biggest first (top 8), 'natural' = sorted by label, 'given' = order as passed in.
function bars(entries, mode = 'count', limit = 8) {
  if (!entries.length) return '<p class="muted" style="margin:0">Not enough data yet.</p>';
  const list = mode === 'natural' ? entries.sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'en', { numeric: true }))
    : mode === 'given' ? entries : entries.sort((a, b) => b[1] - a[1]).slice(0, limit);
  const max = Math.max(...list.map((e) => e[1]));
  return `<div class="bars">${list.map(([k, v]) => `<div class="bar"><span class="name">${esc(k)}</span>
    <span class="track"><span class="fill" style="display:block;width:${(v / max) * 100}%"></span></span><span class="val">${v}</span></div>`).join('')}</div>`;
}

const DAY_PARTS = ['Night (0–4)', 'Dawn (4–8)', 'Morning (8–12)', 'Afternoon (12–16)', 'Evening (16–20)', 'Night (20–24)'];
const timeOfDay = (c) => DAY_PARTS[Math.floor(new Date(c.caught_at).getHours() / 4)];
function inOrder(entries, order) {
  return order.map((k) => entries.find((e) => e[0] === k)).filter(Boolean);
}

function renderStats() {
  setChrome({ title: 'Stats', tab: 'stats' });
  const st = S.stats;
  const all = D.catches();
  const years = [...new Set(all.map((c) => new Date(c.caught_at).getFullYear()))].sort((a, b) => b - a);
  let fish = all;
  let trips = D.trips();
  if (st.who !== 'all') { const who = st.who === 'me' ? S.uid : st.who; fish = fish.filter((c) => c.owner === who); trips = trips.filter((t) => t.owner === who); }
  if (st.year !== 'all') { fish = fish.filter((c) => new Date(c.caught_at).getFullYear() === +st.year); trips = trips.filter((t) => t.trip_date.startsWith(st.year)); }
  if (st.species !== 'all') fish = fish.filter((c) => (c.species || 'Bass') === st.species);
  const blank = trips.filter((t) => !fish.some((c) => c.trip_id === t.id)).length;
  const kept = fish.filter((c) => c.kept).length;
  const best = fish.filter((c) => c.length_cm).sort((a, b) => b.length_cm - a.length_cm)[0];
  const heaviest = fish.filter((c) => c.weight_g).sort((a, b) => b.weight_g - a.weight_g)[0];
  const lens = fish.filter((c) => c.length_cm).map((c) => +c.length_cm);
  const avg = lens.length ? (lens.reduce((a, b) => a + b, 0) / lens.length).toFixed(1) : '—';
  const chip = (group, val, label) => `<button data-g="${group}" data-v="${esc(val)}" class="${String(st[group]) === String(val) ? 'on' : ''}">${esc(label)}</button>`;
  const tripMark = (c) => { const t = byId(D.trips(), c.trip_id); return t ? markName(t.mark_id) : null; };
  const sizeBand = (c) => {
    if (!c.length_cm) return null;
    const b = Math.floor(c.length_cm / 5) * 5;
    return `${b}–${b + 5} cm`;
  };
  const anglers = new Map();
  for (const c of all.filter((x) => isBass(x) && x.length_cm && (st.year === 'all' || new Date(x.caught_at).getFullYear() === +st.year))) {
    if (!anglers.has(c.owner) || anglers.get(c.owner).length_cm < c.length_cm) anglers.set(c.owner, c);
  }
  const leaders = [...anglers.values()].sort((a, b) => b.length_cm - a.length_cm);
  view().innerHTML = `
    ${hero(PIC.threeBass, 'The numbers', 'What catches, where and when', 'strip')}
    <div class="chips">${chip('who', 'all', 'Everyone')}${chip('who', 'me', 'Me')}${S.members.filter((m) => m.user_id !== S.uid).map((m) => chip('who', m.user_id, m.display_name)).join('')}</div>
    <div class="chips" style="margin-top:6px">${chip('year', 'all', 'All years')}${years.map((y) => chip('year', y, y)).join('')}</div>
    <div class="chips" style="margin:6px 0 12px">${chip('species', 'Bass', 'Bass')}${chip('species', 'all', 'All species')}</div>
    <div class="kpis">
      <div class="kpi"><b>${fish.length}</b><span>fish</span></div>
      <div class="kpi"><b>${trips.length}</b><span>trips (${blank} blank)</span></div>
      <div class="kpi"><b>${trips.length ? (fish.length / trips.length).toFixed(1) : '—'}</b><span>fish per trip</span></div>
      <div class="kpi"><b>${best ? +best.length_cm : '—'}</b><span>longest (cm)</span></div>
      <div class="kpi"><b>${heaviest ? esc(fmtWeight(heaviest.weight_g)) : '—'}</b><span>heaviest</span></div>
      <div class="kpi"><b>${avg}</b><span>average cm</span></div>
    </div>
    <p class="small muted">${kept} kept · ${fish.length - kept} released</p>
    ${st.who === 'all' && st.species === 'Bass' && leaders.length ? `<h2>🏆 Biggest bass by angler</h2><div class="card">${leaders.map((c, i) => `
      <div class="list-item" data-href="#/catch/${c.id}"><div class="thumb">${['🥇', '🥈', '🥉'][i] || '🐟'}</div>
      <div class="grow"><b>${esc(memberName(c.owner))}</b> — ${+c.length_cm} cm${c.weight_g ? ' · ' + esc(fmtWeight(c.weight_g)) : ''}
      <div class="muted small">${esc(fmtDate(c.caught_at))}</div></div></div>`).join('')}</div>` : ''}
    <h2>🎣 Top lures</h2><div class="card">${bars(countBy(fish, (c) => lureName(c.lure_id) || null))}</div>
    <h2>🎣 Lure types</h2><div class="card">${bars(countBy(fish, (c) => { const l = c.lure_id && byId(D.lures(), c.lure_id); return l ? l.lure_type : null; }))}</div>
    <h2>📍 Marks</h2><div class="card">${bars(countBy(fish, tripMark))}</div>
    <h2>🌊 State of tide</h2><div class="card">${bars(countBy(fish, (c) => c.conditions && c.conditions.tide && c.conditions.tide.state))}
      <div style="margin-top:12px">${bars(countBy(fish, (c) => c.conditions && c.conditions.tide && c.conditions.tide.phase), 'natural')}</div>
      <p class="small muted" style="margin-bottom:0">Flood 2–3h = between 2 and 3 hours after low water.</p></div>
    <h2>🌙 Moon & tides</h2><div class="card">${bars(countBy(fish, (c) => c.conditions && c.conditions.moon && (c.conditions.moon.springs ? 'Springs (near new/full moon)' : 'Neaps / in between')))}</div>
    <h2>💨 Wind direction</h2><div class="card">${bars(countBy(fish, (c) => c.conditions && c.conditions.weather && c.conditions.weather.wind_from))}</div>
    <h2>🕐 Time of day</h2><div class="card">${bars(inOrder(countBy(fish, timeOfDay), DAY_PARTS), 'given')}</div>
    <h2>📅 Month</h2><div class="card">${bars(inOrder(countBy(fish, (c) => MONTHS[new Date(c.caught_at).getMonth()]), MONTHS), 'given')}</div>
    <h2>📏 Sizes</h2><div class="card">${bars(countBy(fish, sizeBand), 'natural')}</div>`;
  $$('[data-g]').forEach((b) => b.onclick = () => { S.stats[b.dataset.g] = b.dataset.v; renderStats(); });
  bindTaps();
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---- More, members, outbox -------------------------------------------

function renderMore() {
  setChrome({ title: 'More', tab: 'more' });
  view().innerHTML = `
    <div class="mosaic">${[PIC.stones, PIC.sand, PIC.rock, PIC.shingle, PIC.pebbles, PIC.rods]
      .map((p) => `<img src="${p}" alt="" loading="lazy">`).join('')}</div>
    <div class="card">
      <div class="list-item" data-href="#/lures"><div class="thumb">🎣</div><div class="grow"><b>Lures</b><div class="muted small">Your tackle box and the group's</div></div></div>
      <div class="list-item" data-href="#/members"><div class="thumb">👥</div><div class="grow"><b>Group</b><div class="muted small">${S.members.length} angler${S.members.length === 1 ? '' : 's'}${S.me && S.me.is_admin ? ' · you\'re the admin' : ''}</div></div></div>
      <div class="list-item" data-href="#/outbox"><div class="thumb">⬆️</div><div class="grow"><b>Waiting to upload</b><div class="muted small">${S.outbox.length} item(s)</div></div></div>
      <div class="list-item" data-href="#/install"><div class="thumb">📲</div><div class="grow"><b>Add to home screen</b><div class="muted small">How to install on iPhone and Android</div></div></div>
    </div>
    <h2>Settings</h2>
    <div class="card"><label style="margin-top:0">Weight units</label>
      <div class="seg" id="units"><button data-u="lb" class="${S.units === 'lb' ? 'on' : ''}">lb & oz</button><button data-u="kg" class="${S.units === 'kg' ? 'on' : ''}">kg</button></div>
      <div class="btn-row"><button class="btn" id="csv">Export catches (CSV)</button></div></div>
    <div class="card"><div class="muted small">Signed in as ${esc(S.me ? S.me.display_name : '')} (${esc(S.session.user.email)})</div>
      <div class="btn-row"><button class="btn danger" id="so">Sign out</button></div></div>
    <p class="small muted" style="text-align:center">Bass rules used for warnings: keep only bass ≥ ${RULES.min_length_cm} cm, up to ${RULES.daily_bag} per day,
      release-only in ${(RULES.catch_and_release_months || []).map((m) => MONTHS[m - 1]).join(' & ')}. Always check the current rules for where you fish.</p>`;
  bindTaps();
  $$('#units button').forEach((b) => b.onclick = () => { S.units = b.dataset.u; localStorage.setItem('units', S.units); renderMore(); });
  $('#so').onclick = signOut;
  $('#csv').onclick = exportCsv;
}

async function exportCsv() {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Date', 'Time', 'Angler', 'Species', 'Length cm', 'Weight g', 'Weight', 'Kept', 'Mark', 'Lure', 'Tide', 'Hours after turn',
    'Wind', 'Wind mph', 'Weather', 'Air °C', 'Pressure hPa', 'Waves m', 'Sea °C', 'Moon', 'Notes'];
  const rows = D.catches().map((c) => {
    const t = byId(D.trips(), c.trip_id), k = c.conditions || {}, w = k.weather || {}, s = k.sea || {}, td = k.tide || {};
    return [localDate(c.caught_at), fmtTime(c.caught_at), memberName(c.owner), c.species, c.length_cm, c.weight_g, fmtWeight(c.weight_g),
      c.kept ? 'Yes' : 'No', t ? markName(t.mark_id) : '', lureName(c.lure_id), td.state, td.hours_since, w.wind_from, w.wind_mph,
      w.summary, w.air_c, w.pressure_hpa, s.wave_m, s.sea_c, k.moon && k.moon.name, c.notes].map(q).join(',');
  });
  const blob = new Blob(['﻿' + [head.map(q).join(','), ...rows].join('\r\n')], { type: 'text/csv' });
  const name = `bass-log-${todayStr()}.csv`;
  const file = new File([blob], name, { type: 'text/csv' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch { /* cancelled */ }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function renderMembers() {
  setChrome({ title: 'Group', backBtn: true });
  const admin = S.me && S.me.is_admin;
  view().innerHTML = `
    <div class="card">${S.members.map((m) => {
      const n = D.catches().filter((c) => c.owner === m.user_id).length;
      return `<div class="list-item" style="cursor:default"><div class="thumb">${m.is_admin ? '⭐' : '🎣'}</div>
        <div class="grow"><b>${esc(m.display_name)}</b>${m.user_id === S.uid ? ' (you)' : ''}<div class="muted small">${n} fish · joined ${esc(fmtDate(m.joined_at))}</div></div>
        ${admin && m.user_id !== S.uid ? `<button class="btn danger small" data-rm="${m.user_id}">Remove</button>` : ''}</div>`;
    }).join('')}</div>
    <h2>Your name</h2>
    <form class="card" id="nameF"><input id="nm" maxlength="40" value="${esc(S.me ? S.me.display_name : '')}" required>
      <div class="btn-row"><button class="btn">Change name</button></div></form>
    ${admin ? `<h2>Invite people</h2><div class="card">
      <p style="margin-top:0">Send your mates the app link and this join code. They create an account, then enter the code.</p>
      <label>Join code</label><input id="code" placeholder="Loading…">
      <div class="btn-row"><button class="btn" id="saveCode">Change code</button><button class="btn" id="share">Share invite</button></div>
      <p class="small muted">Changing the code stops new people joining with the old one. People already in the group stay in.</p></div>` : ''}`;
  $('#backBtn').onclick = () => back('#/more');
  $('#nameF').onsubmit = async (e) => {
    e.preventDefault();
    const { error } = await sb.from('members').update({ display_name: $('#nm').value.trim() }).eq('user_id', S.uid);
    if (error) return toast(error.message);
    await refresh();
    toast('Name changed');
    renderMembers();
  };
  $$('[data-rm]').forEach((b) => b.onclick = async () => {
    if (!confirm(`Remove ${memberName(b.dataset.rm)} from the group? They won't be able to see anything. Their fish stay in the log.`)) return;
    const { error } = await sb.rpc('remove_member', { member: b.dataset.rm });
    if (error) return toast(error.message);
    await refresh();
    renderMembers();
  });
  if (!admin) return;
  const { data } = await sb.rpc('get_join_code');
  if ($('#code')) $('#code').value = data || '';
  $('#saveCode').onclick = async () => {
    const { error } = await sb.rpc('set_join_code', { code: $('#code').value });
    toast(error ? error.message : 'Join code changed');
  };
  $('#share').onclick = async () => {
    const link = location.origin + location.pathname;
    const text = `Join our bass fishing log 🐟\n1. Open ${link}\n2. Create an account\n3. Join code: ${$('#code').value}\nThen add it to your home screen.`;
    if (navigator.share) { try { await navigator.share({ text }); } catch { /* cancelled */ } }
    else { await navigator.clipboard.writeText(text); toast('Invite copied'); }
  };
}

function renderOutbox() {
  setChrome({ title: 'Waiting to upload', backBtn: true });
  const label = (o) => ({ mark: '📍 Mark', lure: '🎣 Lure', trip: '📅 Trip', catch: '🐟 Fish' }[o.kind] + ': ' +
    (o.row.name || (o.kind === 'catch' ? `${o.row.species} ${fmtLen(o.row.length_cm)}` : fmtDate(o.row.trip_date))));
  view().innerHTML = S.outbox.length ? `
    <p class="muted">These are saved on this phone and upload automatically when you have signal.</p>
    <div class="card">${S.outbox.map((o) => `<div class="list-item" style="cursor:default"><div class="grow"><b>${esc(label(o))}</b>
      ${(o.newPhotos || []).length ? `<div class="small muted">${o.newPhotos.length} photo(s)</div>` : ''}
      ${o.error ? `<div class="small" style="color:var(--bad)">${esc(o.error)}</div>` : ''}</div>
      <button class="btn danger" data-discard="${esc(o.key)}">Discard</button></div>`).join('')}</div>
    <button class="btn primary block" id="retry">Try uploading now</button>`
    : '<div class="empty"><div class="big">✅</div><p>Everything is uploaded.</p></div>';
  $('#backBtn').onclick = () => back('#/more');
  if ($('#retry')) $('#retry').onclick = () => { if (!navigator.onLine) return toast('No signal right now'); sync(); };
  $$('[data-discard]').forEach((b) => b.onclick = async () => {
    if (!confirm('Throw this change away? It has not been uploaded.')) return;
    await store.outboxDelete(b.dataset.discard);
    await loadOutbox();
    renderOutbox();
  });
}

function renderInstallHelp() {
  setChrome({ title: 'Add to home screen', backBtn: true });
  view().innerHTML = `
    <div class="card"><h3>iPhone</h3><ol>
      <li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button (square with an arrow).</li>
      <li>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
      <li>Open Bass Log from the new icon and sign in there (it keeps its own sign-in, separate from Safari).</li></ol></div>
    <div class="card"><h3>Android</h3><ol>
      <li>Open this page in <b>Chrome</b>.</li><li>Tap the <b>⋮</b> menu.</li>
      <li>Tap <b>Install app</b> or <b>Add to Home screen</b>.</li></ol></div>
    <div class="card"><h3>Location & camera</h3><p class="muted" style="margin:0">When asked, allow location (to save marks and look up the tide) and photos/camera (to add fish photos).</p></div>`;
  $('#backBtn').onclick = () => back('#/more');
}

// =====================================================================
//  Start-up
// =====================================================================

async function onSession(session) {
  const prevUid = S.uid;
  S.session = session;
  S.uid = session ? session.user.id : null;
  if (!S.uid) { render(); return; }
  if (prevUid !== S.uid) {
    await loadCache();
    await loadOutbox();
    render();
    await refresh();
    render();
    sync();
  }
}

async function start() {
  S.navCount = 0;
  window.addEventListener('hashchange', () => { S.navCount++; window.scrollTo(0, 0); render(); });
  $('#backBtn').onclick = () => back();
  $('#syncBadge').onclick = () => go('#/outbox');
  $('#fab').onclick = () => {
    const t = myOpenTrip();
    go(t ? `#/catch/new/${t.id}` : '#/trip/new/catch');
  };
  window.addEventListener('online', () => { updateBadge(); sync(); });
  window.addEventListener('offline', updateBadge);
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && S.me && !S.formState) {
      sync();
      if (await refresh()) render();
    }
  });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  if (!location.hash) history.replaceState(null, '', '#/feed');

  const ok = CFG.SUPABASE_URL && /^https:\/\//.test(CFG.SUPABASE_URL) && CFG.SUPABASE_KEY && !/PASTE/.test(CFG.SUPABASE_KEY);
  if (!ok || !window.supabase) { render(); return; }
  sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') S.recovery = true;
    setTimeout(() => onSession(session), 0);
  });
  const { data } = await sb.auth.getSession();
  await onSession(data.session);
}

start();

// Exposed for debugging in the browser console.
window.__basslog = { S, sync, refresh, moonPhase, compass };
