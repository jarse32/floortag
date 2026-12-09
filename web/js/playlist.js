// ===== Playlisten (Etappe 6): eigene Zusammenstellungen von Szenen für die Videobesprechung =====
// Ohne DOM und ohne localStorage: arbeitet auf einfachen Objekten, gespeichert wird in playliststore.js.
//
// Eine Playlist ist eine Liste von Momentaufnahmen: Jeder Eintrag trägt alles, was zum Abspielen und für die
// Einblendung nötig ist (Video, Start, Ende, Code, Labels, Spiel), dazu den Verweis auf die Herkunft
// (Spiel, Ereignis- bzw. Tag-ID). Abgespielt wird immer aus der Momentaufnahme; ändert sich später der Sync,
// bleibt die Playlist, wie sie ist.
//
// Playlist: { id, name, created, updated, items: [Eintrag] }
// Eintrag:  { id, g, v, s, e, code, side, kind, labels, date, opp, home, result, team, ev, tag, vocab, note }

export const PLAYLIST_VERSION = 1;
export const MAX_NAME = 80;
export const MAX_NOTE = 200;
export const MAX_ITEMS = 300;
export const MIN_LEN = 2; // Sekunden, kürzer lässt sich eine Szene nicht stellen

const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export const ID_RE = /^[\w-]{12}$/;
const ITEM_ID_RE = /^[\w-]{8}$/;
const VIDEO_RE = /^[\w-]{11}$/;

// Zufällige ID (rand: Funktion für Tests)
export function newId(len = 12, rand = Math.random) {
  let s = '';
  for (let i = 0; i < len; i++) s += ID_CHARS[Math.floor(rand() * 64)];
  return s;
}

const round = t => Math.round(t * 10) / 10;
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

export function createPlaylist(name, now = new Date().toISOString(), rand = Math.random) {
  return { id: newId(12, rand), name: cleanName(name) || 'Neue Playlist', created: now, updated: now, items: [] };
}
export function cleanName(name) { return str(name, MAX_NAME).replace(/\s+/g, ' ').trim(); }

// Herkunft einer Szene: Ereignis bzw. Tag, sonst Zeit und Code. Gleiche Herkunft = dieselbe Szene.
export function originKey(x) {
  const g = x.g ?? x.gameId, v = x.v ?? x.video;
  const ev = x.ev ?? x.eventId, tag = x.tag ?? x.tagId;
  if (ev != null) return `${g}:${v}:e${ev}:${x.code}`;
  if (tag != null) return `${g}:${v}:t${tag}:${x.code}`;
  return `${g}:${v}:${round(x.s ?? x.start)}:${x.code}`;
}

// Szene der Seite „Szenen“ → Eintrag. team: Name des Teams, aus dessen Sicht die Szene gezeigt wird.
export function itemOf(scene, team, rand = Math.random) {
  return {
    id: newId(8, rand),
    g: Number(scene.gameId), v: scene.video, s: round(scene.start), e: round(scene.end),
    code: scene.code || '', side: scene.side || null, kind: scene.kind || null,
    labels: (scene.labels || []).map(([k, v]) => [String(k), String(v)]),
    date: scene.date || '', opp: scene.opp || '', home: !!scene.home, result: scene.result || '', team: team || '',
    ev: scene.eventId ?? null, tag: scene.tagId ?? null,
    vocab: Array.isArray(scene.vocab) ? scene.vocab.slice() : [],
    note: ''
  };
}

// Eintrag → Szene für die Seite „Szenen“ (gleiche Felder wie collectScenes, dazu pk, team und note)
export function sceneOf(item) {
  return {
    pk: item.id, gameId: item.g, video: item.v, start: item.s, end: item.e, code: item.code, side: item.side, kind: item.kind,
    labels: item.labels, date: item.date, opp: item.opp, home: item.home, result: item.result, team: item.team,
    eventId: item.ev, tagId: item.tag, vocab: item.vocab || [], note: item.note || '', cats: []
  };
}

const touch = (pl, now) => ({ ...pl, updated: now || new Date().toISOString() });

// Szenen anhängen; schon enthaltene (gleiche Herkunft) fallen weg. Gibt { playlist, added, skipped, full } zurück.
export function addScenes(pl, scenes, team, { now, rand = Math.random } = {}) {
  const have = new Set(pl.items.map(originKey));
  const items = pl.items.slice();
  let added = 0, skipped = 0, full = 0;
  for (const sc of scenes) {
    const team1 = sc.team || team;
    const it = itemOf(sc, team1, rand);
    const k = originKey(it);
    if (have.has(k)) { skipped++; continue; }
    if (items.length >= MAX_ITEMS) { full++; continue; }
    have.add(k); items.push(it); added++;
  }
  return { playlist: added ? touch({ ...pl, items }, now) : pl, added, skipped, full };
}

const indexOf = (pl, itemId) => pl.items.findIndex(x => x.id === itemId);

export function moveItem(pl, itemId, dir, now) {
  const i = indexOf(pl, itemId), j = i + dir;
  if (i < 0 || j < 0 || j >= pl.items.length) return pl;
  const items = pl.items.slice();
  [items[i], items[j]] = [items[j], items[i]];
  return touch({ ...pl, items }, now);
}
export function removeItem(pl, itemId, now) {
  if (indexOf(pl, itemId) < 0) return pl;
  return touch({ ...pl, items: pl.items.filter(x => x.id !== itemId) }, now);
}
export function setNote(pl, itemId, note, now) {
  const text = str(note, MAX_NOTE).trim();
  return updateItem(pl, itemId, it => (it.note === text ? null : { ...it, note: text }), now);
}
// Beginn bzw. Ende verschieben (Sekunden); die Szene bleibt mindestens MIN_LEN lang und beginnt nicht vor 0
export function shiftItem(pl, itemId, which, sec, now) {
  return updateItem(pl, itemId, it => {
    let { s, e } = it;
    if (which === 'start') s = Math.max(0, Math.min(round(s + sec), round(e - MIN_LEN)));
    else e = Math.max(round(e + sec), round(s + MIN_LEN));
    return s === it.s && e === it.e ? null : { ...it, s, e };
  }, now);
}
function updateItem(pl, itemId, fn, now) {
  const i = indexOf(pl, itemId);
  if (i < 0) return pl;
  const next = fn(pl.items[i]);
  if (!next) return pl;
  const items = pl.items.slice(); items[i] = next;
  return touch({ ...pl, items }, now);
}
export function rename(pl, name, now) {
  const n = cleanName(name);
  return !n || n === pl.name ? pl : touch({ ...pl, name: n }, now);
}

export const totalSec = pl => pl.items.reduce((sum, x) => sum + Math.max(0, x.e - x.s), 0);
export const gameCount = pl => new Set(pl.items.map(x => x.g)).size;

const idOrNull = v => (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 40) ? v : null;

// Daten aus localStorage, Sicherung oder vom Server prüfen und aufräumen; null, wenn unbrauchbar
export function cleanPlaylist(d) {
  if (!d || typeof d !== 'object' || !ID_RE.test(d.id || '')) return null;
  const items = [];
  const seen = new Set();
  for (const x of Array.isArray(d.items) ? d.items.slice(0, MAX_ITEMS) : []) {
    if (!x || typeof x !== 'object' || !VIDEO_RE.test(x.v || '') || !Number.isFinite(x.s) || !Number.isFinite(x.e) || x.e <= x.s) continue;
    const id = ITEM_ID_RE.test(x.id || '') && !seen.has(x.id) ? x.id : newId(8);
    seen.add(id);
    items.push({
      id, g: Number(x.g) || 0, v: x.v, s: round(x.s), e: round(x.e),
      code: str(x.code, 120), side: x.side === 'home' || x.side === 'guest' ? x.side : null, kind: str(x.kind, 30) || null,
      labels: Array.isArray(x.labels) ? x.labels.filter(l => Array.isArray(l) && l.length === 2).slice(0, 40).map(([k, v]) => [str(String(k), 60), str(String(v), 300)]) : [],
      date: str(x.date, 10), opp: str(x.opp, 120), home: !!x.home, result: str(x.result, 40), team: str(x.team, 120),
      ev: idOrNull(x.ev), tag: idOrNull(x.tag),
      vocab: Array.isArray(x.vocab) ? x.vocab.filter(v => typeof v === 'string').slice(0, 60) : [],
      note: str(x.note, MAX_NOTE)
    });
  }
  return { id: d.id, name: cleanName(d.name) || 'Playlist', created: str(d.created, 30), updated: str(d.updated, 30), items };
}

// ===== Abgleich mit dem Account =====
// FNV-1a wie in cloudmerge.js; geprüft wird die ganze Playlist (Name und Einträge, ohne Zeitstempel)
function hashStr(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export const playlistHash = pl => (pl ? hashStr(JSON.stringify([pl.name, pl.items])) : null);

// Was beim Abgleich einer Playlist passiert. base: { rev, h } vom letzten Abgleich (oder null),
// local: Playlist in diesem Browser (oder null), remote: { rev, data } am Account (oder null).
// Ergebnis: { action: 'none' | 'push' | 'take' | 'deleteRemote' | 'deleteLocal', data }
// Regeln wie beim eigenen Stand: nur eine Seite geändert → diese gilt, auch Löschen; beide geändert → dieses Gerät gilt,
// gelöscht gegen geändert → geändert bleibt. Ohne Basis kommen Einträge, die hier fehlen, dazu.
export function planPlaylist({ base, local, remote }) {
  const rData = remote ? remote.data : null;
  if (!base) {
    if (local && rData) {
      if (playlistHash(local) === playlistHash(rData)) return { action: 'none', data: local };
      const ids = new Set(local.items.map(x => x.id)), keys = new Set(local.items.map(originKey));
      const extra = rData.items.filter(x => !ids.has(x.id) && !keys.has(originKey(x)));
      return { action: 'push', data: extra.length ? { ...local, items: [...local.items, ...extra].slice(0, MAX_ITEMS) } : local };
    }
    if (local) return { action: 'push', data: local };
    if (rData) return { action: 'take', data: rData };
    return { action: 'none', data: null };
  }
  const lChanged = playlistHash(local) !== base.h;
  const rChanged = !remote || remote.rev !== base.rev;
  if (!lChanged && !rChanged) return { action: 'none', data: local };
  if (lChanged && !rChanged) return local ? { action: 'push', data: local } : { action: 'deleteRemote', data: null };
  if (!lChanged && rChanged) return rData ? { action: 'take', data: rData } : { action: 'deleteLocal', data: null };
  // beide geändert
  if (!local) return rData ? { action: 'take', data: rData } : { action: 'none', data: null };
  return { action: 'push', data: local };
}
