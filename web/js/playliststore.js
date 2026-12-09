// ===== Playlisten speichern: im Browser und, angemeldet, am Account =====
// Im Browser: floortag-playlist:<ID> = Playlist (js/playlist.js). Ohne Account bleibt es dabei.
// Angemeldet gleicht der Browser jede Playlist mit api/playlists.php ab; was gilt, entscheidet planPlaylist.
// Basis pro Playlist: floortag-plcloud:<ID> = { u: Account, rev, h: Prüfsumme } vom letzten Abgleich.
import { cleanPlaylist, planPlaylist, playlistHash } from './playlist.js';
import { cloudUser } from './cloud.js';

const API = 'api/playlists.php';
const PUSH_DELAY_MS = 1500;
const KEY = id => `floortag-playlist:${id}`;
const BASE = id => `floortag-plcloud:${id}`;
const KEY_RE = /^floortag-playlist:([\w-]{12})$/;
const BASE_RE = /^floortag-plcloud:([\w-]{12})$/;

const parse = s => { try { return s == null ? null : JSON.parse(s); } catch (e) { return null; } };
const listeners = new Set();
// Wird nach jedem Abgleich aufgerufen, der hier etwas geändert hat (z. B. um die Liste neu zu zeichnen)
export function onPlaylistsChanged(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const notify = () => listeners.forEach(fn => { try { fn(); } catch (e) { /* ignorieren */ } });

// ===== Im Browser =====
export function getPlaylist(id) { return cleanPlaylist(parse(localStorage.getItem(KEY(id)))); }
export function listPlaylists() {
  const out = [];
  for (let i = 0; i < localStorage.length; i++) {
    const m = (localStorage.key(i) || '').match(KEY_RE);
    const pl = m && getPlaylist(m[1]);
    if (pl) out.push(pl);
  }
  return out.sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
}
function writeLocal(pl) {
  if (pl) localStorage.setItem(KEY(pl.id), JSON.stringify(pl));
}
// Speichern und (angemeldet) kurz danach abgleichen
export function savePlaylist(pl) {
  try { writeLocal(pl); } catch (e) { throw new Error('Der Speicher dieses Browsers ist voll.'); }
  schedulePush(pl.id);
}
export function deletePlaylist(id) {
  localStorage.removeItem(KEY(id));
  schedulePush(id);
}

// ===== Abgleich =====
async function api(method, body, query = '') {
  const r = await fetch(API + query, {
    method, credentials: 'same-origin', cache: 'no-store',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
  });
  const d = await r.json().catch(() => ({}));
  return { status: r.status, d };
}
function readBase(id, user) {
  const b = parse(localStorage.getItem(BASE(id)));
  return b && b.u === user.id ? b : null;
}
function writeBase(id, user, rev, pl) {
  if (rev == null) localStorage.removeItem(BASE(id));
  else localStorage.setItem(BASE(id), JSON.stringify({ u: user.id, rev, h: playlistHash(pl) }));
}
const asRemote = r => (r ? { rev: r.rev, data: cleanPlaylist(r.data) } : null);
async function fetchRemote(id) {
  const { status, d } = await api('GET', null, `?id=${encodeURIComponent(id)}`);
  if (status === 404) return null;
  if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
  return asRemote(d);
}

// Eine Playlist abgleichen. remote: schon bekannter Stand am Account (undefined = holen).
// Gibt true zurück, wenn sich dabei der Stand in diesem Browser geändert hat.
async function syncOne(user, id, remote) {
  if (remote === undefined) remote = await fetchRemote(id);
  for (let attempt = 0; attempt < 3; attempt++) {
    const base = readBase(id, user), local = getPlaylist(id);
    const { action, data } = planPlaylist({ base, local, remote });
    if (action === 'none') { writeBase(id, user, data ? (remote ? remote.rev : null) : null, data); return false; }
    if (action === 'take') { writeLocal(data); writeBase(id, user, remote.rev, data); return true; }
    if (action === 'deleteLocal') { localStorage.removeItem(KEY(id)); writeBase(id, user, null); return true; }
    if (action === 'deleteRemote') {
      const { status, d } = await api('POST', { action: 'delete', id, base_rev: remote.rev });
      if (status === 409) { remote = asRemote(d.current); continue; }
      if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
      writeBase(id, user, null);
      return false;
    }
    // push
    const { status, d } = await api('POST', { action: 'put', id, base_rev: remote ? remote.rev : 0, data });
    if (status === 409) { remote = asRemote(d.current); continue; }
    if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
    const changed = playlistHash(data) !== playlistHash(local);
    if (changed) writeLocal(data);
    writeBase(id, user, d.rev, data);
    return changed;
  }
  throw new Error('Die Playlist wurde gerade woanders geändert. Der Abgleich versucht es später noch einmal.');
}

// Abgleiche derselben Playlist nacheinander
const queues = new Map();
function serial(id, fn) {
  const next = (queues.get(id) || Promise.resolve()).catch(() => {}).then(fn);
  queues.set(id, next);
  return next;
}
const timers = new Map();
function schedulePush(id) {
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(async () => {
    timers.delete(id);
    const user = await cloudUser();
    if (!user) return;
    serial(id, () => syncOne(user, id)).then(changed => { if (changed) notify(); })
      .catch(e => console.warn('FloorTag: Abgleich der Playlist', e.message));
  }, PUSH_DELAY_MS));
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    for (const [id, t] of timers) {
      clearTimeout(t);
      cloudUser().then(user => user && serial(id, () => syncOne(user, id))).catch(() => {});
    }
    timers.clear();
  });
}

// Alle Playlisten abgleichen. Gibt { changed, errors } zurück oder null ohne Anmeldung.
export async function syncPlaylists() {
  const user = await cloudUser();
  if (!user) return null;
  const { status, d } = await api('GET');
  if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
  const revs = new Map((d.playlists || []).map(p => [p.id, p.rev]));
  ownTeams = new Map((d.playlists || []).filter(p => p.team_id != null).map(p => [p.id, { id: p.team_id, name: p.team_name }]));
  const todo = new Set(revs.keys());
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i) || '';
    const m = k.match(KEY_RE) || k.match(BASE_RE);
    if (m) todo.add(m[1]);
  }
  const out = { changed: 0, errors: 0 };
  for (const id of todo) {
    const base = readBase(id, user), rRev = revs.get(id), local = getPlaylist(id);
    if (base && rRev === base.rev && playlistHash(local) === base.h) continue; // nichts zu tun
    try {
      if (await serial(id, () => syncOne(user, id, rRev === undefined ? null : undefined))) out.changed++;
    } catch (e) { out.errors++; }
  }
  if (out.changed) notify();
  return out;
}

// ===== Team-Playlisten =====
// Eigene Playlisten, die für ein Team freigegeben sind: Map ID → { id, name } (aus dem letzten Abgleich)
let ownTeams = new Map();
export const teamOf = id => ownTeams.get(id) || null;

// Eigene Teams (für die Auswahl „Sichtbar für“); null ohne Anmeldung
export async function fetchMyTeams() {
  if (!(await cloudUser())) return null;
  const r = await fetch('api/teams.php', { credentials: 'same-origin', cache: 'no-store' });
  if (!r.ok) return null;
  return ((await r.json()).teams || []).map(t => ({ id: t.id, name: t.name, role: t.role }));
}

// Eigene Playlist für ein Team freigeben (teamId) bzw. wieder privat machen (null).
// Vorher abgleichen, damit die Playlist am Account liegt.
export async function setPlaylistTeam(id, teamId) {
  const user = await cloudUser();
  if (!user) throw new Error('Zum Freigeben musst du angemeldet sein.');
  clearTimeout(timers.get(id)); timers.delete(id);
  await serial(id, () => syncOne(user, id));
  const { status, d } = await api('POST', { action: 'team', id, team_id: teamId });
  if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
  if (teamId == null) ownTeams.delete(id); else ownTeams.set(id, { id: teamId, name: null });
  return d;
}

// Playlisten anderer Mitglieder aus den eigenen Teams; null ohne Anmeldung
export async function fetchTeamPlaylists() {
  if (!(await cloudUser())) return null;
  const { status, d } = await api('GET', null, '?team=1');
  if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
  return d.playlists || [];
}
// Eine Team-Playlist: { von, von_rolle, id, rev, team_id, team_name, can_edit, data } oder null (nicht freigegeben)
export async function fetchTeamPlaylist(von, id) {
  const { status, d } = await api('GET', null, `?von=${encodeURIComponent(von)}&id=${encodeURIComponent(id)}`);
  if (status === 404 || status === 401) return null;
  if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
  return { ...d, data: cleanPlaylist(d.data) };
}
// Trainer speichern eine Team-Playlist: { rev } oder { conflict: aktuelle Fassung }
export async function saveTeamPlaylist(von, id, baseRev, data) {
  const { status, d } = await api('POST', { action: 'team_put', von: Number(von), id, base_rev: baseRev, data });
  if (status === 409) return { conflict: d.current ? { ...d.current, data: cleanPlaylist(d.current.data) } : null };
  if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
  return { rev: d.rev };
}
