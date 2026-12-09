// ===== Eigener Stand am Account: Abgleich zwischen Geräten (Etappe 4, Schritt 5a) =====
// Angemeldet gleicht der Browser seine Stände (floortag:…, floortag-tags:…, floortag-meta:… je Spiel und Video)
// automatisch mit api/states.php ab. Was zusammengeführt wird, entscheidet cloudmerge.js; hier geht es nur um
// Netz und localStorage.
//
// Basis pro Spiel und Video: floortag-cloud:<Spiel>:<Video> = { u: Account, rev, h: Prüfsummen }.
// Gehört die Basis zu einem anderen Account (anderer Nutzer im selben Browser), gilt sie als nicht vorhanden:
// dann wird zusammengeführt statt gelöscht.
//
// Ohne Anmeldung oder ohne Server passiert nichts; der Stand im Browser bleibt wie bisher nutzbar.
import { planGame, baseHashes, unchangedSince } from './cloudmerge.js';
import { fetchUser } from './account.js';

const API = 'api/states.php';
const PUSH_DELAY_MS = 2500;
const keys = (g, v) => ({ sync: `floortag:${g}:${v}`, tags: `floortag-tags:${g}:${v}`, meta: `floortag-meta:${g}:${v}`, base: `floortag-cloud:${g}:${v}` });
const GAME_KEY = /^floortag(?:-tags)?:(\d+):([\w-]{11}|ohne-video)$/;
const BASE_KEY = /^floortag-cloud:(\d+):([\w-]{11}|ohne-video)$/;

let userPromise = null;
// Angemeldeter Account oder null (einmal pro Seite gefragt)
export function cloudUser() {
  userPromise ||= fetchUser().then(r => (r.user && r.user.id != null ? r.user : null)).catch(() => null);
  return userPromise;
}

const parse = s => { try { return s == null ? null : JSON.parse(s); } catch (e) { return null; } };
function readLocal(g, v) {
  const k = keys(g, v);
  const sync = parse(localStorage.getItem(k.sync)), tags = parse(localStorage.getItem(k.tags));
  if (sync == null && tags == null) return null;
  return { sync, tags, meta: parse(localStorage.getItem(k.meta)) };
}
function writeLocal(g, v, st) {
  const k = keys(g, v);
  for (const l of ['sync', 'tags', 'meta']) {
    const val = st ? st[l] : null;
    if (val == null) localStorage.removeItem(k[l]); else localStorage.setItem(k[l], JSON.stringify(val));
  }
}
function readBase(g, v, user) {
  const b = parse(localStorage.getItem(keys(g, v).base));
  return b && b.u === user.id && b.h ? b : null;
}
function writeBase(g, v, user, rev, st) {
  const k = keys(g, v).base;
  if (rev == null) localStorage.removeItem(k);
  else localStorage.setItem(k, JSON.stringify({ u: user.id, rev, h: baseHashes(st) }));
}

async function api(method, body, query = '') {
  const r = await fetch(API + query, {
    method, credentials: 'same-origin', cache: 'no-store',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
  });
  const d = await r.json().catch(() => ({}));
  return { status: r.status, d };
}
async function fetchRemote(g, v) {
  const { status, d } = await api('GET', null, `?spiel=${g}&video=${encodeURIComponent(v)}`);
  if (status === 404) return null;
  if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
  return d;
}

// Ein Spiel abgleichen. remote: schon bekannter Server-Stand (sonst wird er geholt).
// Gibt { changedLocal, deletedLocal, pushed, removed, conflicts } zurück (removed: am Account gelöscht).
async function syncOne(user, g, v, remote) {
  if (remote === undefined) remote = await fetchRemote(g, v);
  for (let attempt = 0; attempt < 3; attempt++) {
    const base = readBase(g, v, user), local = readLocal(g, v);
    const plan = planGame({ base, local, remote });
    let rev = remote ? remote.rev : null;
    if (plan.remove) {
      const { status, d } = await api('POST', { action: 'delete', game_id: g, video_id: v, base_rev: remote.rev });
      if (status === 409) { remote = d.current; continue; }
      if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
      writeBase(g, v, user, null);
      return { changedLocal: false, deletedLocal: false, pushed: false, removed: true, conflicts: 0 };
    }
    if (plan.push) {
      const { status, d } = await api('POST', { action: 'put', game_id: g, video_id: v, base_rev: remote ? remote.rev : 0, ...plan.push });
      if (status === 409) { remote = d.current; continue; } // inzwischen anderswo geändert: neu zusammenführen
      if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
      rev = d.rev;
    }
    if (plan.write !== undefined) {
      // Während der Anfrage hier gespeichert? Dann nicht überschreiben, sondern mit dem neuen Stand noch einmal
      if (JSON.stringify(readLocal(g, v)) !== JSON.stringify(local)) { remote = await fetchRemote(g, v); continue; }
      writeLocal(g, v, plan.write);
    }
    writeBase(g, v, user, plan.state ? rev : null, plan.state);
    return { changedLocal: plan.write !== undefined, deletedLocal: plan.write === null, pushed: !!plan.push, removed: false, conflicts: plan.conflicts };
  }
  throw new Error('Der Stand ändert sich gerade auf einem anderen Gerät. Der Abgleich versucht es später noch einmal.');
}

// Nacheinander statt gleichzeitig pro Spiel, damit sich zwei Abgleiche nicht überholen
const queues = new Map();
function serial(g, v, fn) {
  const k = `${g}:${v}`;
  const next = (queues.get(k) || Promise.resolve()).catch(() => {}).then(fn);
  queues.set(k, next);
  return next;
}

// Ein Spiel abgleichen (z. B. beim Öffnen). null, wenn nicht angemeldet.
export async function syncGame(gameId, videoId) {
  const user = await cloudUser();
  if (!user) return null;
  const v = videoId || 'ohne-video';
  return serial(gameId, v, () => syncOne(user, gameId, v));
}

// Nach dem Speichern: kurz warten, dann hochladen (mehrere Änderungen ergeben einen Abgleich).
// onResult(r) bekommt das Ergebnis; hat sich dabei der Stand im Browser geändert (r.changedLocal),
// muss die Seite ihn neu laden, sonst schreibt das nächste Speichern den alten Stand zurück.
const timers = new Map();
export function schedulePush(gameId, videoId, onResult = null) {
  const v = videoId || 'ohne-video', k = `${gameId}:${v}`;
  clearTimeout(timers.get(k));
  timers.set(k, setTimeout(() => {
    timers.delete(k);
    syncGame(gameId, v).then(r => { if (r && onResult) onResult(r); })
      .catch(e => console.warn('FloorTag: Abgleich mit dem Account', e.message));
  }, PUSH_DELAY_MS));
}
// Vor dem Verlassen der Seite: ausstehende Abgleiche sofort starten (fetch mit keepalive gibt es dafür nicht
// in allen Browsern; was nicht mehr ankommt, holt der nächste Abgleich nach)
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    for (const [k, t] of timers) { clearTimeout(t); const [g, v] = k.split(':'); syncGame(Number(g), v).catch(() => {}); }
    timers.clear();
  });
}

// Alle Spiele abgleichen: Server-Liste gegen Stände und Basen in diesem Browser.
// Gibt Zahlen zurück: { changedLocal (von anderen Geräten übernommen), deletedLocal (anderswo gelöscht, hier auch),
// pushed (hochgeladen), removed (hier gelöscht, am Account auch), errors } oder null ohne Anmeldung.
export async function syncAll() {
  const user = await cloudUser();
  if (!user) return null;
  const { status, d } = await api('GET');
  if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
  const remoteRevs = new Map((d.states || []).map(s => [`${s.game_id}:${s.video_id}`, s.rev]));
  const todo = new Set(remoteRevs.keys());
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i) || '';
    const m = k.match(GAME_KEY) || k.match(BASE_KEY);
    if (m) todo.add(`${m[1]}:${m[2]}`);
  }
  const out = { changedLocal: 0, deletedLocal: 0, pushed: 0, removed: 0, errors: 0 };
  for (const k of todo) {
    const [gs, v] = k.split(':'), g = Number(gs);
    const base = readBase(g, v, user), rRev = remoteRevs.get(k);
    // Auf beiden Seiten unverändert seit dem letzten Abgleich: nichts zu tun, nichts zu holen
    if (base && rRev === base.rev && unchangedSince(base.h, readLocal(g, v))) continue;
    try {
      const r = await serial(g, v, () => syncOne(user, g, v, rRev === undefined ? null : undefined));
      if (r.deletedLocal) out.deletedLocal++; else if (r.changedLocal) out.changedLocal++;
      if (r.pushed) out.pushed++;
      if (r.removed) out.removed++;
    } catch (e) { out.errors++; }
  }
  return out;
}
// Spiel in diesem Browser löschen (Übersicht): angemeldet wird es auch am Account gelöscht,
// sofern es dort seit dem letzten Abgleich unverändert ist.
export async function removeEverywhere(gameId, videoId) {
  const user = await cloudUser();
  if (!user) return;
  await syncGame(gameId, videoId);
}

// ===== Freigaben für Teams (Schritt 5b, nur lesen) =====

// Eigene Teams mit Haken, ob dieser Stand für sie freigegeben ist: { exists, teams: [{ id, name, shared }] }
export async function fetchShareTeams(gameId, videoId) {
  const { status, d } = await api('GET', null, `?freigaben=1&spiel=${gameId}&video=${encodeURIComponent(videoId || 'ohne-video')}`);
  if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
  return d;
}
// Freigabe ein- oder ausschalten. Vorher abgleichen, damit der Stand am Account liegt und aktuell ist.
export async function setShare(gameId, videoId, teamId, on) {
  const v = videoId || 'ohne-video';
  if (on) await syncGame(gameId, v);
  const { status, d } = await api('POST', { action: on ? 'share' : 'unshare', game_id: gameId, video_id: v, team_id: teamId });
  if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
  return d;
}
// Alle Stände, die in deinen Teams freigegeben sind (auch deine eigenen, mine: true); null ohne Anmeldung
export async function fetchSharedList() {
  if (!(await cloudUser())) return null;
  const { status, d } = await api('GET', null, '?geteilt=1');
  if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
  return d.shared || [];
}
// Ein freigegebener Stand: { sync, tags, updated } oder null, wenn er nicht (mehr) freigegeben ist
export async function fetchSharedState(teamId, von, gameId, videoId) {
  const { status, d } = await api('GET', null, `?geteilt=1&team=${teamId}&von=${von}&spiel=${gameId}&video=${encodeURIComponent(videoId)}`);
  if (status === 404) return null;
  if (status !== 200) throw new Error(d.error || `Fehler ${status}`);
  return d;
}
