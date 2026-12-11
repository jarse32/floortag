// ===== Seite „Szenen“: Szenen eines Teams über alle Spiele einer Liga =====
// Nur gesyncte Szenen: eigener Stand in diesem Browser (mit Tags) oder veröffentlichter Sync (ohne Tags).
// Es wird nichts gespeichert außer der zuletzt gewählten Liga und dem Team.
import { syncAll, fetchSharedList, fetchSharedState } from './cloud.js';
import { state } from './state.js';
import { fmt, esc, ago } from './format.js';
import { SCENE_GROUPS, PERSON_ROLES, catLabel, collectScenes, countByCat, loadGameState, sideOf, teamsOf, hasSyncData, playersOf, matchesPlayer, matchesVocab, countVocab, VOCAB_FILTER_FACETS } from './scenes.js';
import { loadVocabulary } from './vocab.js';
import { installTooltips } from './tooltip.js';
installTooltips();
import { setVocabulary, getVocabulary, label as vlabel, conceptsOf } from './goaldesc.js';
import { fetchIndex, fetchPublished } from './publish.js';
import { ppGaps } from './ppstart.js';
import { sceneUrl, gameUrl, canShareNative } from './scenelink.js';
import { hasConsent, giveConsent } from './consent.js';
import * as yt from './player.js';
import { overlayText } from './overlay.js';
import { mountStage, EMPTY_MODEL } from './stageview.js';
import { createRemote } from './remoteplayer.js';
import { TOOLS, STYLES, COLORS, DEFAULTS, LINE_TOOLS, createSketch, startShape, extendShape, finishShape } from './draw.js';
import { SHARE_PREFIX, decodeShare, encodeShare, applySharePayload, buildSharePayload } from './share.js';
import { isTeamPayload, selectionOf, teamEntry, teamPayload, LONG_LINK } from './teamshare.js';
import { fetchLeagueInfo } from './leagueinfo.js';
import { ownVideos } from './storage.js';
import { installShortcuts, SCENES_SHORTCUTS } from './shortcuts.js';
import { createPlaylist, addScenes, sceneOf, moveItem, removeItem, setNote, shiftItem, rename, totalSec, gameCount, ID_RE, cleanPlaylist } from './playlist.js';
import { listPlaylists, getPlaylist, savePlaylist, deletePlaylist, syncPlaylists, onPlaylistsChanged, teamOf, fetchMyTeams, setPlaylistTeam, fetchTeamPlaylists, fetchTeamPlaylist, saveTeamPlaylist } from './playliststore.js';
import { cloudUser } from './cloud.js';
import { fetchCommunityBest, fetchCommunityList, fetchCommunityLayer, reportCommunity, fetchCommunityPlaylists, fetchCommunityPlaylist, fetchMyCommunityPlaylist, publishCommunityPlaylist, withdrawCommunityPlaylist } from './communitystore.js';
import { REPORT_REASONS, communityPlaylist } from './community.js';
import { readOwnTags } from './storage.js';
import { favButton } from './favstore.js';
import { favScene, favPlaylist, favTeamPlaylist, favCommunityPlaylist } from './favorites.js';
import { progressChips, stageChip, localMeta } from './badges.js';
installShortcuts(() => SCENES_SHORTCUTS);

const $ = s => document.querySelector(s);
const PREFS = 'floortag:scenes';
const view = {
  leagues: [], schedule: null, team: null, games: [], scenes: [], run: 0,
  filter: new Set(['goal']), gameFilter: 'all', tab: 'scenes',
  vfilter: new Set(), // Torbeschreibung: gewählte Begriffe des Vokabulars (z. B. fb:origin.transition)
  player: null, roles: new Set(['goal', 'assist']), // Spielerauswahl: Kennung (player_id) und Rollen
  current: null, playAll: false, pending: null, rate: 1, ppGap: null,
  loop: false, shuffle: false, rank: new Map(), // Dauerschleife, zufällige Reihenfolge (Zufallszahl pro Szene)
  present: false, fsLost: false, stopped: null, black: false, // Präsentieren: aktiv, Szene, an deren Ende angehalten wurde, Bild schwarz
  ytControls: false, switching: null, // YouTube-Bedienung freigegeben; Szenenwechsel, bei dem das Bild schwarz bleibt, bis das Video läuft
  remote: false, // Präsentation im Beamer-Fenster, hier die Referentenansicht
  draw: false, // Zeichnen: Video angehalten, Zeiger malt statt zu steuern
  single: null, // Einzelspiel: { g, data, video, shared, pub, league } statt Liga
  sharedTeam: null, // Teilen-Link eines Teams (#ft=…): nur die Spiele und Stände aus dem Link
  loaded: [], // geladene Spiele der Ligaansicht { g, data, video, pub, pubVersion, entry } (für „Auswahl teilen“)
  overlayUntil: 0, // bis wann die Einblendung unten links steht (danach blendet sie aus, außer „Einblendung bleibt“)
  picked: new Set(), // angekreuzte Szenen (sceneKey) für „An Playlist anhängen“
  playlist: null, // geöffnete Playlist (?playlist=…): die Liste kommt dann aus ihren Momentaufnahmen
  editNote: null, // Eintrag der Playlist, dessen Notiz gerade bearbeitet wird
  plTeam: null, // Team-Playlist eines anderen Mitglieds: { von, von_rolle, rev, team_id, team_name, can_edit }
  teamPls: null, myTeams: null, // Team-Playlisten anderer und eigene Teams (angemeldet), für den Reiter und „Sichtbar für“
  plCommunity: null, // geöffnete Community-Playlist: { id, version, mine }
  commPls: null, commFilter: '', // Community-Playlisten für den Reiter und der Suchtext
  myComm: undefined // eigene Veröffentlichung der geöffneten eigenen Playlist (undefined = unbekannt, null = keine)
};
// Vorlieben fürs Präsentieren (nur diese werden gespeichert)
const PRESENT_PREFS = 'floortag:present';
// Zeichnen: Werkzeug, Linienart, Farbe und ob die Zeichnung beim Weiterspielen stehen bleibt
const pres = { stopAfter: true, overlay: true, overlayKeep: false, players: false, drawTool: DEFAULTS.tool, drawStyle: DEFAULTS.style, drawColor: DEFAULTS.color, drawKeep: false };
try { Object.assign(pres, JSON.parse(localStorage.getItem(PRESENT_PREFS) || '{}')); } catch (e) { /* ignorieren */ }
if (!TOOLS.some(([k]) => k === pres.drawTool)) pres.drawTool = DEFAULTS.tool;
if (!STYLES.some(([k]) => k === pres.drawStyle)) pres.drawStyle = DEFAULTS.style;
if (!COLORS.some(([k]) => k === pres.drawColor)) pres.drawColor = DEFAULTS.color;
function savePresent() { try { localStorage.setItem(PRESENT_PREFS, JSON.stringify(pres)); } catch (e) { /* ignorieren */ } }

async function getJson(url) {
  const res = await fetch(url);
  const type = res.headers.get('Content-Type') || '';
  if (!type.includes('application/json')) throw new Error('Der Proxy antwortet nicht. Lokal muss die Seite über „php -S localhost:8000 -t web“ laufen.');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Fehler ${res.status} beim Laden.`);
  return data;
}
function showError(msg) { const e = $('#pageError'); e.textContent = msg; e.hidden = !msg; }
let toastTimer = null;
function showToast(text, link = null) {
  const t = $('#toast'); t.textContent = text; t.hidden = false;
  if (link) { const a = document.createElement('a'); a.href = link.href; a.textContent = link.text; t.append(' ', a); }
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 6000);
}
$('#toast').addEventListener('click', () => { $('#toast').hidden = true; });

function savePrefs() {
  if (view.sharedTeam) return; // Auswahl aus einem geteilten Link ist nicht die eigene
  // Im Einzelspiel bleiben Liga und Team der Ligaansicht erhalten, nur die Filter werden gemerkt
  const prev = view.single ? readPrefs() : null;
  const league = prev ? prev.league : $('#leagueSelect').value, team = prev ? prev.team : view.team;
  try { localStorage.setItem(PREFS, JSON.stringify({ league, team, filter: [...view.filter] })); } catch (e) { /* ignorieren */ }
}
function readPrefs() {
  try { return JSON.parse(localStorage.getItem(PREFS) || '{}') || {}; } catch (e) { return {}; }
}
function updateUrl() {
  const url = new URL(location.href);
  url.search = '';
  if (view.playlist) {
    url.searchParams.set('playlist', view.playlist.id);
    if (view.plTeam) url.searchParams.set('von', view.plTeam.von);
    if (view.plCommunity) { url.searchParams.delete('playlist'); url.searchParams.set('cpl', view.plCommunity.id); }
    history.replaceState(null, '', url); return;
  }
  if (view.single) {
    url.searchParams.set('spiel', view.single.g.id);
    url.searchParams.set('video', view.single.video);
    if (view.single.fromTeam) url.searchParams.set('geteilt', `${view.single.fromTeam.team}.${view.single.fromTeam.von}`);
  } else if ($('#leagueSelect').value) url.searchParams.set('liga', $('#leagueSelect').value);
  if (view.team) url.searchParams.set('team', view.team);
  if (view.filter.size) url.searchParams.set('filter', [...view.filter].join(','));
  if (view.player != null) { url.searchParams.set('spieler', view.player); url.searchParams.set('rolle', [...view.roles].join(',')); }
  if (view.vfilter.size) url.searchParams.set('tb', [...view.vfilter].map(id => id.replace(/^fb:/, '')).join(','));
  history.replaceState(null, '', url);
}

// ===== Stände in diesem Browser =====
// Map Spiel-ID → [{ video, synced, tags }]
function scanLocal() {
  const map = new Map();
  for (let i = 0; i < localStorage.length; i++) {
    const m = (localStorage.key(i) || '').match(/^floortag:(\d+):(.+)$/);
    if (!m || m[2] === 'ohne-video') continue;
    let synced = false, tags = 0;
    try { synced = hasSyncData(JSON.parse(localStorage.getItem(m[0]) || '{}')); } catch (e) { /* kaputt */ }
    try {
      const d = JSON.parse(localStorage.getItem(`floortag-tags:${m[1]}:${m[2]}`) || 'null');
      tags = d ? (Array.isArray(d) ? d : d.tags || []).length : 0;
    } catch (e) { /* kaputt */ }
    const id = Number(m[1]);
    if (!map.has(id)) map.set(id, []);
    map.get(id).push({ video: m[2], synced, tags });
  }
  return map;
}
// Ligen, die in eigenen Spielen vorkommen (falls nicht in der Liste von Floorball Deutschland)
function knownLeagues() {
  const map = new Map();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i) || '';
    if (!k.startsWith('floortag-meta:')) continue;
    try { const m = JSON.parse(localStorage.getItem(k)); if (m && m.leagueId) map.set(String(m.leagueId), m.league || `Liga ${m.leagueId}`); } catch (e) { /* kaputt */ }
  }
  return map;
}

// ===== Liga und Team =====
async function loadLeagues() {
  try { view.leagues = (await getJson('api/league.php?list=1')).leagues || []; } catch (e) { view.leagues = []; }
  const listed = new Set(view.leagues.map(l => String(l.id)));
  const others = [...knownLeagues()].filter(([id]) => !listed.has(id));
  $('#leagueSelect').innerHTML = '<option value="">Liga wählen …</option>' +
    view.leagues.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('') +
    (others.length ? `<optgroup label="Ligen deiner Spiele">${others.map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join('')}</optgroup>` : '');
}
async function loadSchedule(id, team = null) {
  view.schedule = null; view.team = null;
  $('#teamSelect').disabled = true;
  $('#teamSelect').innerHTML = '<option value="">Spielplan wird geladen …</option>';
  showError('');
  try {
    view.schedule = await getJson(`api/league.php?id=${encodeURIComponent(id)}`);
  } catch (e) { showError(e.message); $('#teamSelect').innerHTML = '<option value="">–</option>'; return; }
  const teams = teamsOf(view.schedule.games);
  $('#teamSelect').innerHTML = '<option value="">Team wählen …</option>' + teams.map(t => `<option ${t === team ? 'selected' : ''}>${esc(t)}</option>`).join('');
  $('#teamSelect').disabled = false;
  if (team && teams.includes(team)) loadTeam(team); else updateUrl();
}

// Spiele des Teams sammeln und die Szenen aller gesyncten Spiele laden
async function loadTeam(team) {
  const run = ++view.run;
  if (team !== view.team && view.team != null) view.player = null; // anderes Team, andere Spieler
  view.team = team; view.current = null; view.playAll = false;
  // Teilen-Link eines anderen Teams gilt nicht mehr
  if (view.sharedTeam && view.sharedTeam.team !== team) leaveSharedTeam();
  const shared = view.sharedTeam;
  savePrefs(); updateUrl();
  const local = shared ? new Map() : scanLocal();
  const entries = new Map(shared ? shared.gs.map(e => [Number(e.g), e]) : []);
  const pubByGame = new Map();
  const teamByGame = shared ? new Map() : await teamStates();
  const commByGame = shared ? new Map() : await fetchCommunityBest(view.schedule.games.filter(g => sideOf(g, team) && g.result).map(g => g.id)).catch(() => new Map());
  if (!shared) try {
    for (const [video, entry] of Object.entries(await fetchIndex() || {})) {
      const prev = pubByGame.get(entry.game_id);
      if (!prev || entry.periods > prev.periods) pubByGame.set(entry.game_id, { ...entry, video });
    }
  } catch (e) { /* ohne veröffentlichte Syncs */ }
  view.games = view.schedule.games.filter(g => sideOf(g, team)).map(g => {
    const mine = local.get(Number(g.id)) || [];
    const own = mine.find(x => x.synced) || null;
    const pub = pubByGame.get(Number(g.id)) || null, entry = entries.get(Number(g.id)) || null;
    const fromTeam = teamByGame.get(Number(g.id)) || null, fromCommunity = commByGame.get(Number(g.id)) || null;
    // Reihenfolge: eigener Stand mit Tags, im Team freigegebener Stand, Community-Tags, eigener Sync ohne Tags, veröffentlichter Sync
    const ownTags = own ? own.tags > 0 : false;
    const source = shared ? (entry ? 'shared' : null) : own && ownTags ? 'own' : fromTeam ? 'team' : fromCommunity ? 'community' : own ? 'own' : pub ? 'published' : null;
    return { ...g, side: sideOf(g, team), own, pub, entry, fromTeam, fromCommunity, tags: Math.max(0, ...mine.map(x => x.tags)), source, scenes: 0, error: null };
  }).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  view.scenes = [];
  document.querySelector('.sc-tabs').hidden = false;
  render();

  const todo = view.games.filter(g => g.result && g.source);
  const loaded = [];
  for (const [n, g] of todo.entries()) {
    $('#loadNote').textContent = `Szenen werden geladen … ${n} von ${todo.length} Spielen`;
    try {
      const entry = g.entry, ft = g.source === 'team' ? g.fromTeam : null, fc = g.source === 'community' ? g.fromCommunity : null;
      const video = entry ? entry.vid : ft ? ft.video_id : fc ? fc.video_id : g.own ? g.own.video : g.pub.video;
      const comm = fc ? await fetchCommunityLayer(fc.id) : null;
      if (fc && !comm) throw new Error('Diese Community-Tags gibt es nicht mehr.');
      if (comm) g.tags = comm.tagLayer.tags.length;
      const data = await getJson(`api/game.php?id=${encodeURIComponent(g.id)}`);
      const teamState = ft ? await fetchSharedState(ft.team_id, ft.von, g.id, ft.video_id) : null;
      if (ft && !teamState) throw new Error('Die Freigabe wurde gerade zurückgenommen.');
      // Veröffentlichter Sync: im Teilen-Link die genannte Version, sonst die neueste
      const needPub = entry ? !entry.s && entry.pv : g.source === 'published' || g.source === 'community';
      const res = needPub ? (await fetchPublished(video, entry ? entry.pv : undefined)) || {} : {};
      if (run !== view.run) return; // inzwischen ein anderes Team gewählt
      loaded.push({ g, data, pub: res.sync || null, pubVersion: res.version || null, video, entry, team: teamState, community: comm ? comm.tagLayer : null });
    } catch (e) { g.error = e.message; }
  }
  if (run !== view.run) return;
  view.loaded = loaded;
  // Abstand Strafe → Spielbeginn: wo gesetzt, gilt der eigene; sonst der Durchschnitt aus allen Spielen mit gesetzten Beginnen.
  // Laden und Auswerten jeweils ohne await dazwischen: der Zustand gehört in dieser Zeit diesem Spiel
  const load = loadLoaded;
  const gaps = loaded.flatMap(x => (load(x) ? ppGaps() : []));
  view.ppGap = gaps.length ? { sec: Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length), count: gaps.length } : null;
  for (const x of loaded) {
    const { g, video } = x;
    try {
      if (!load(x)) continue;
      if (view.ppGap && !ppGaps().length) state.ppDelay = view.ppGap.sec;
      const opp = g.side === 'home' ? g.guest : g.home;
      const list = collectScenes(g.side).map(c => ({ ...c, gameId: g.id, video, date: g.date, opp, home: g.side === 'home', result: g.result }));
      g.scenes = list.length; g.tags = state.tags.length; g.video = video;
      view.scenes.push(...list);
    } catch (e) { g.error = e.message; }
  }
  if (run !== view.run) return;
  const synced = view.games.filter(g => g.result && g.source).length, played = view.games.filter(g => g.result).length;
  const gapNote = view.ppGap ? ` · Über- und Unterzahl ohne gesetzten Beginn starten ${view.ppGap.sec} s nach der Strafe (Durchschnitt aus ${view.ppGap.count} gesetzten)` : '';
  $('#loadNote').textContent = shared
    ? `${synced} ${synced === 1 ? 'Spiel' : 'Spiele'} aus dem geteilten Link${gapNote}`
    : `${synced} von ${played} gespielten Spielen mit Sync${gapNote}`;
  render();
}
// Ein geladenes Spiel in den Zustand holen (ohne await, siehe loadTeam); gibt die Quelle zurück
function loadLoaded(x) {
  return loadGameState(x.data, x.video, { pub: x.pub, league: view.schedule.league, entry: x.entry, team: x.team, community: x.community });
}

// ===== Im Team freigegebene Stände (Etappe 4, Schritt 5b) =====
// Spalte „Sync“: Team und ob der Stand vom Trainer stammt (Einzelspiel: Name aus view.single)
function teamCell(g) {
  const ft = g.fromTeam, name = ft ? ft.team_name : (view.single && view.single.teamState && view.single.teamState.name) || 'deinem Team';
  return `aus „${esc(name)}“${ft && ft.von_rolle === 'trainer' ? ' (Trainer)' : ''}`;
}
let sharedListPromise = null;
function sharedList() {
  sharedListPromise ||= fetchSharedList().catch(() => null);
  return sharedListPromise;
}
// Map Spiel-ID → bester freigegebener Stand eines anderen Teammitglieds (Trainer vor Mitglied, dann der neueste)
async function teamStates() {
  const map = new Map();
  for (const s of (await sharedList()) || []) {
    if (s.mine) continue;
    const prev = map.get(s.game_id);
    const better = !prev || (s.von_rolle === 'trainer' && prev.von_rolle !== 'trainer') || (s.von_rolle === prev.von_rolle && s.updated > prev.updated);
    if (better) map.set(s.game_id, s);
  }
  return map;
}

// ===== Community-Tags (Einzelspiel): Herkunft, Auswahl der Ebene, Melden =====
function showCommunityNote(c) {
  const el = $('#communityNote');
  el.hidden = !c;
  if (!c) return;
  const opts = c.list.length > 1 ? ` <select data-community-pick aria-label="Community-Ebene wählen">${c.list.map((l, i) => `<option value="${esc(l.id)}" ${l.id === c.info.id ? 'selected' : ''}>${i === 0 ? 'Vollständigste' : `Ebene ${i + 1}`}: ${l.tags} Tags, ${l.goals} Tore${l.mine ? ' (deine)' : ''}</option>`).join('')}</select>` : '';
  el.innerHTML = `Du siehst Tags und Torbeschreibungen aus der Community${c.info.mine ? ' (deine eigene Veröffentlichung)' : ''}: ${c.info.tags} ${c.info.tags === 1 ? 'Tag' : 'Tags'}, ${c.info.goals} ${c.info.goals === 1 ? 'beschriebenes Tor' : 'beschriebene Tore'}, ohne Spieler.${opts}
    <button class="tr-link" data-report="${esc(c.info.id)}:${esc(c.info.version)}">Melden</button>`;
}
$('#communityNote').addEventListener('change', async e => {
  const sel = e.target.closest('[data-community-pick]');
  if (!sel || !view.single || !view.single.community) return;
  const c = view.single.community, info = c.list.find(l => l.id === Number(sel.value));
  try {
    const layer = info ? await fetchCommunityLayer(info.id) : null;
    if (!layer) { showToast('Diese Community-Tags gibt es nicht mehr.'); return; }
    view.single.community = { ...c, info, tagLayer: layer.tagLayer };
    selectSingleTeam(view.team);
  } catch (err) { showToast(err.message); }
});
// Melden (Szenen-Seite: Hinweis im Einzelspiel und Reiter „Spiele“)
let reportTarget = null;
document.addEventListener('click', e => {
  const b = e.target.closest('[data-report]');
  if (!b) return;
  const [id, version] = b.dataset.report.split(':').map(Number);
  reportTarget = { id, version, kind: b.dataset.reportKind || null };
  $('#reportTitle').textContent = reportTarget.kind === 'playlist' ? 'Community-Playlist melden' : 'Community-Tags melden';
  $('#reportReasons').innerHTML = REPORT_REASONS.map(([k, t], i) => `<label class="check"><input type="radio" name="reason" value="${k}" ${i === 0 ? 'checked' : ''}> ${esc(t)}</label>`).join('');
  $('#reportText').value = ''; $('#reportContact').value = '';
  $('#reportDialog').showModal();
});
$('#reportDialog').querySelector('[data-report-cancel]').addEventListener('click', () => $('#reportDialog').close());
$('#reportForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!reportTarget) return;
  const btn = $('#reportSend');
  btn.disabled = true;
  try {
    await reportCommunity({ ...reportTarget, reason: ($('#reportForm').querySelector('input[name=reason]:checked') || {}).value,
      text: $('#reportText').value, contact: $('#reportContact').value });
    $('#reportDialog').close();
    showToast('Danke, deine Meldung ist beim Betreiber angekommen.');
  } catch (err) { showToast(`Melden hat nicht geklappt: ${err.message}`); }
  btn.disabled = false;
});

// ===== Teilen-Link eines Teams =====
function showSharedNote() {
  const el = $('#sharedNote'), p = view.sharedTeam;
  el.hidden = !p;
  if (!p) return;
  const own = new URL(location.href); own.hash = '';
  el.innerHTML = `Du siehst die Szenen aus einem geteilten Link, mit den Tags und Torbeschreibungen der geteilten Auswahl. In deinem Browser wird nichts gespeichert.
    <a href="${esc(own.toString())}" data-own-view>Eigene Stände ansehen</a>`;
}
function leaveSharedTeam() {
  view.sharedTeam = null;
  history.replaceState(null, '', location.pathname + location.search);
  showSharedNote();
}
$('#sharedNote').addEventListener('click', e => {
  if (!e.target.closest('[data-own-view]')) return;
  e.preventDefault();
  leaveSharedTeam();
  if (view.team && view.schedule) loadTeam(view.team);
});

// Link zur aktuellen Auswahl: Liga, Team und Filter in der Adresse, die Stände dahinter (#ft=…)
async function shareSelection() {
  const list = filtered();
  if (!list.length) { showToast('Wähl zuerst Szenen aus, die du teilen möchtest.'); return; }
  let payload, games = 1;
  if (view.single) {
    // Einzelspiel: wie „Link teilen“ in der Spielansicht; der Stand des Spiels ist geladen
    const { data, video, pub, league, shared, teamState, community } = view.single;
    loadGameState(data, video, { pub, league, team: teamState, community: community && community.tagLayer });
    if (shared) applySharePayload(shared);
    payload = buildSharePayload();
  } else {
    const pick = selectionOf(list);
    const entries = [];
    for (const x of view.loaded) {
      const source = loadLoaded(x);
      if (!source) continue;
      // Entspricht der Stand einer veröffentlichten Version, genügt deren Nummer
      const pv = x.entry ? x.entry.pv || null
        : source === 'published' ? x.pubVersion
        : state.syncSource && !state.syncSource.edited ? state.syncSource.version : null;
      entries.push(teamEntry(pv, pick.get(`${x.g.id}:${x.video}`)));
    }
    games = entries.length;
    payload = teamPayload($('#leagueSelect').value, view.team, entries);
  }
  updateUrl();
  const url = new URL(location.href);
  url.hash = SHARE_PREFIX + await encodeShare(payload);
  const link = url.toString();
  const goals = view.single ? Object.keys(payload.d || {}).length : payload.gs.reduce((n, e) => n + Object.keys(e.d || {}).length, 0);
  const what = `${list.length} ${list.length === 1 ? 'Szene' : 'Szenen'}${view.single ? '' : ` aus ${games} ${games === 1 ? 'Spiel' : 'Spielen'}`}`;
  const long = link.length > LONG_LINK ? ` Der Link ist sehr lang (${Math.round(link.length / 1000)} kB). Manche Messenger kürzen so lange Links; grenz die Auswahl dann weiter ein.` : '';
  if (canShareNative()) { try { await navigator.share({ title: `Szenen ${view.team}`, url: link }); } catch (e) { /* abgebrochen */ } return; }
  try { await navigator.clipboard.writeText(link); showToast(`Link kopiert: ${what}${goals ? `, ${goals} ${goals === 1 ? 'Tor' : 'Tore'} mit Torbeschreibung` : ''}.${long}`); }
  catch (e) { window.prompt('Link zur Auswahl', link); }
}

// ===== Einzelspiel =====
// ?spiel=58668&video=… zeigt nur dieses Spiel, z. B. aus „Präsentieren“ in der Spielansicht.
// Mit #ft=… (Teilen-Link) gilt der Stand aus dem Link, mit Tags; sonst der eigene Stand, sonst der veröffentlichte Sync.
// Gespeichert wird dabei nichts (loadGameState setzt sharedView).
async function loadSingle(id, video, shared, team, fromTeam = null) {
  showError('');
  $('#leagueLabel').hidden = true;
  $('#loadNote').textContent = 'Spiel wird geladen …';
  let data;
  try { data = await getJson(`api/game.php?id=${encodeURIComponent(id)}`); }
  catch (e) { showError(e.message); $('#loadNote').textContent = ''; return; }
  const g = { id: data.id, home: data.home_team_name, guest: data.guest_team_name, date: data.date, result: data.result_string || '' };
  video = video || (shared && shared.vid) || ownVideos(id)[0] || null;
  if (!video) { showError('Zu diesem Spiel kenne ich kein Video. Öffne es zuerst in der Spielansicht.'); $('#loadNote').textContent = ''; return; }
  let league = null, pub = null;
  try { league = await fetchLeagueInfo(data.league_id); } catch (e) { /* Standardlängen */ }
  // Im Team freigegebener Stand (?geteilt=<Team>.<Account>): gilt statt des eigenen
  let teamState = null;
  if (fromTeam && !shared) {
    try { teamState = await fetchSharedState(fromTeam.team, fromTeam.von, id, video); } catch (e) { /* unten gemeldet */ }
    if (!teamState) showError('Dieser Stand ist für dich nicht (mehr) freigegeben. Du siehst deinen eigenen bzw. den veröffentlichten.');
    else teamState.name = ((await sharedList()) || []).find(s => s.team_id === fromTeam.team && s.von === fromTeam.von && s.game_id === id)?.team_name || 'deinem Team';
  }
  if (!shared && !teamState) { try { pub = ((await fetchPublished(video)) || {}).sync || null; } catch (e) { /* ohne veröffentlichten Sync */ } }
  // Community-Tags, wenn es keine eigenen Tags gibt (oder ausdrücklich ?community=<Ebene>, z. B. aus einer Meldung)
  let community = null;
  const wantComm = Number(new URLSearchParams(location.search).get('community')) || null;
  if (!shared && !teamState && (wantComm || !readOwnTags(id, video).tags.length)) {
    try {
      const list = await fetchCommunityList(video);
      const pick = list.find(l => l.id === wantComm) || list[0];
      const layer = pick ? await fetchCommunityLayer(pick.id) : null;
      if (layer) community = { list, info: pick, tagLayer: layer.tagLayer };
    } catch (e) { /* ohne Community-Tags */ }
  }
  view.single = { g, data, video, shared, pub, league, teamState, community, fromTeam: teamState ? fromTeam : null };
  const back = `./?spiel=${encodeURIComponent(g.id)}&video=${encodeURIComponent(video)}${shared ? location.hash : ''}`;
  $('#singleGame').hidden = false;
  $('#singleGame').innerHTML = `<strong>${esc(g.home)} <span class="score">${esc(g.result)}</span> ${esc(g.guest)}</strong> · ${esc(date(g.date))}
    · <a href="${esc(back)}">Zurück zum Spiel</a>${data.league_id ? ` · <a data-league-link href="szenen.html?liga=${esc(data.league_id)}">Alle Spiele der Liga</a>` : ''}`;
  $('#teamSelect').innerHTML = [g.home, g.guest].map(t => `<option>${esc(t)}</option>`).join('');
  $('#teamSelect').disabled = false;
  selectSingleTeam([g.home, g.guest].includes(team) ? team : g.home);
}
function selectSingleTeam(team) {
  const { g, data, video, shared, pub, league, teamState, community } = view.single;
  if (team !== view.team && view.team != null) view.player = null; // anderes Team, andere Spieler
  view.team = team; view.current = null; view.playAll = false;
  $('#teamSelect').value = team;
  const side = sideOf(g, team), opp = side === 'home' ? g.guest : g.home;
  let source = null;
  try {
    source = loadGameState(data, video, { pub, league, team: teamState, community: community && community.tagLayer });
    if (shared) { applySharePayload(shared); source = 'shared'; }
  } catch (e) { showError(`Der Stand lässt sich nicht laden: ${e.message}`); }
  view.scenes = source ? collectScenes(side).map(c => ({ ...c, gameId: g.id, video, date: g.date, opp, home: side === 'home', result: g.result })) : [];
  view.games = [{ ...g, side, source, video, scenes: view.scenes.length, tags: source ? state.tags.length : 0, fromCommunity: community ? community.info : null }];
  const from = { shared: 'Stand aus dem geteilten Link, mit Tags', own: 'dein Stand aus diesem Browser', published: 'veröffentlichter Sync, ohne Tags',
    team: `Stand aus „${teamState && teamState.name}“, mit Tags (nur lesen)`,
    community: community && `Community-Tags (Version ${community.info.version}, ohne Spieler) mit veröffentlichtem Sync` }[source];
  $('#loadNote').textContent = from ? `${view.scenes.length} Szenen · ${from}` : 'Zu diesem Spiel gibt es noch keinen Sync.';
  showCommunityNote(source === 'community' ? community : null);
  const ll = document.querySelector('[data-league-link]');
  if (ll) ll.href = `szenen.html?liga=${encodeURIComponent(data.league_id)}&team=${encodeURIComponent(team)}`;
  savePrefs(); updateUrl(); render();
}

// ===== Darstellung =====
const date = d => (d ? new Date(`${d}T12:00`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: '2-digit' }) : '');
const sceneKey = s => s.pk || `${s.gameId}:${s.video}:${s.start}:${s.code}`;
// Szenen des gewählten Spielers (ohne Auswahl alle); Kategorien grenzen weiter ein, ohne Kategorie gilt beim Spieler alles
const byPlayer = () => view.scenes.filter(s => matchesPlayer(s, view.player, view.roles));
// Grundmenge vor der Torbeschreibung: Kategorien, ohne Kategorie beim Spieler alles, nur mit Torbeschreibung alle Tore und Gegentore
function byCategory() {
  const list = byPlayer();
  if (view.filter.size) return list.filter(s => s.cats.some(c => view.filter.has(c)));
  if (view.player != null) return list;
  return view.vfilter.size ? list.filter(s => s.kind === 'goal') : [];
}
function filtered() {
  let list = view.playlist ? view.playlist.items.map(sceneOf) : byCategory();
  if (view.vfilter.size && !view.playlist) list = list.filter(s => matchesVocab(s, view.vfilter));
  if (!view.shuffle) return list;
  const r = s => { const k = sceneKey(s); if (!view.rank.has(k)) view.rank.set(k, Math.random()); return view.rank.get(k); };
  return list.slice().sort((a, b) => r(a) - r(b));
}
// Neue Zufallsreihenfolge; die gerade laufende Szene bleibt vorn, damit nichts doppelt kommt
function reshuffle(keepFirst) {
  view.rank = new Map();
  if (keepFirst) view.rank.set(keepFirst, -1);
}

function render() {
  const list = filtered();
  $('#sceneCount').textContent = view.scenes.length ? `(${list.length})` : '';
  $('#listHead').hidden = !list.length;
  $('#listCount').textContent = `${list.length} ${list.length === 1 ? 'Szene' : 'Szenen'}`;
  for (const k of [...view.picked]) if (!list.some(s => sceneKey(s) === k)) view.picked.delete(k); // nur Gezeigtes bleibt angekreuzt
  $('#pickAllBtn').hidden = $('#addToPlBtn').hidden = $('#shareSelBtn').hidden = !!view.playlist;
  $('#pickAllBtn').textContent = view.picked.size ? 'Häkchen entfernen' : 'Alle ankreuzen';
  $('#addToPlBtn').textContent = view.picked.size ? `${view.picked.size} an Playlist anhängen` : 'Alle an Playlist anhängen';
  $('#gameCount').textContent = view.games.length ? `(${view.games.length})` : '';
  document.querySelectorAll('[data-stab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.stab === view.tab)));
  const pl = !!view.playlist;
  document.querySelector('.sc-tabs').hidden = pl;
  document.querySelector('[data-stab="games"]').hidden = !!view.single;
  $('#scenesPanel').hidden = pl ? false : view.tab !== 'scenes' || !view.team;
  $('#gamesPanel').hidden = pl || view.tab !== 'games' || !view.team;
  $('#playlistsPanel').hidden = pl || view.tab !== 'playlists';
  $('#teamForm').hidden = pl;
  $('#plHead').hidden = !pl;
  $('#playerFilter').hidden = $('#filters').hidden = pl;
  $('#playlistCount').textContent = `(${listPlaylists().length})`;
  renderPlaylistHead();
  renderPlaylists();
  renderPlayerFilter();
  renderFilters();
  renderScenes(list);
  renderGames();
  renderNow();
}

function renderPlayerFilter() {
  const players = playersOf(view.scenes);
  if (!players.length) { $('#playerFilter').innerHTML = ''; return; }
  const count = (n, one, many) => (n ? `${n} ${n === 1 ? one : many}` : '');
  const opt = p => {
    const info = [count(p.goal, 'Tor', 'Tore'), count(p.assist, 'Vorlage', 'Vorlagen'), count(p.penalty, 'Strafe', 'Strafen')].filter(Boolean).join(', ');
    return `<option value="${esc(p.id)}" ${p.id === view.player ? 'selected' : ''}>${esc(p.label)}${info ? ` (${esc(info)})` : ''}</option>`;
  };
  $('#playerFilter').innerHTML = `<div class="sc-group"><span class="sc-gtitle">Spieler</span>
    <select id="playerSelect" aria-label="Spieler wählen"><option value="">Alle Spieler</option>${players.map(opt).join('')}</select>
    ${view.player != null ? PERSON_ROLES.map(([k, l]) => `<button class="sc-chip" data-role="${k}" aria-pressed="${view.roles.has(k)}">${l}</button>`).join('') : ''}</div>`;
}

function renderFilters() {
  const n = countByCat(byPlayer());
  const chip = k => `<button class="sc-chip" data-cat="${esc(k)}" aria-pressed="${view.filter.has(k)}" ${n[k] ? '' : 'disabled'}>${esc(catLabel(k))} <span>${n[k] || 0}</span></button>`;
  const tagCats = Object.keys(n).filter(k => k.startsWith('tag:')).sort((a, b) => catLabel(a).localeCompare(catLabel(b), 'de'));
  $('#filters').innerHTML = SCENE_GROUPS.map(g => `<div class="sc-group"><span class="sc-gtitle">${esc(g.title)}</span>${g.cats.map(([k]) => chip(k)).join('')}</div>`).join('') +
    `<div class="sc-group"><span class="sc-gtitle">Eigene Tags</span>${tagCats.length ? tagCats.map(chip).join('') : `<span class="note">${view.sharedTeam ? 'Der geteilte Link enthält keine Tags dieser Art.' : 'Nur aus Spielen, die du in diesem Browser getaggt hast.'}</span>`}</div>` +
    vocabFiltersHtml() +
    (view.filter.size || view.vfilter.size ? '<button class="btn small quiet sc-clear" data-clear>Auswahl aufheben</button>' : '');
}
// Torbeschreibung: Begriffe, die in den Toren der aktuellen Auswahl vorkommen, je Frage; Unterbegriffe eingerückt
function vocabFiltersHtml() {
  const vocab = getVocabulary();
  if (!vocab) return '';
  const base = view.filter.size || view.player != null ? byCategory() : byPlayer().filter(s => s.kind === 'goal');
  const n = countVocab(base.filter(s => s.kind === 'goal'));
  const described = base.some(s => (s.vocab || []).some(id => !/^fb:(context|strength)\./.test(id)));
  const chip = c => `<button class="sc-chip${c.broader ? ' sub' : ''}" data-vc="${esc(c.id)}" aria-pressed="${view.vfilter.has(c.id)}" ${n[c.id] || view.vfilter.has(c.id) ? '' : 'disabled'} data-tip="${esc((c.definition || {}).de || '')}" data-tip-title="${esc(vlabel(c.id))}">${esc(vlabel(c.id))} <span>${n[c.id] || 0}</span></button>`;
  const rows = VOCAB_FILTER_FACETS.map(f => {
    const list = conceptsOf(f).filter(c => n[c.id] || view.vfilter.has(c.id));
    return list.length ? `<div class="sc-vrow"><span class="sc-vname">${esc(vlabel(f))}</span>${list.map(chip).join('')}</div>` : '';
  }).join('');
  return `<div class="sc-group sc-vocab"><span class="sc-gtitle">Torbeschreibung</span>${rows}
    ${described ? '' : '<span class="note">Entstehung, Vorlage, Schusstechnik usw. gibt es nur für Tore, die du in diesem Browser beschrieben hast (Spielansicht, Modus Analyse, „Tor beschreiben“).</span>'}</div>`;
}

function sceneText(s) {
  const l = Object.fromEntries(s.labels);
  const where = [l.Abschnitt, l.Spielzeit].filter(Boolean).join(' · ');
  const detail = ['Spielstand', 'Spieler', 'Vorlage', 'Ergebnis', 'Ort', 'Stärke', 'Spielsituation', 'Entstehung', 'Kommentar']
    .filter(k => l[k]).map(k => (k === 'Vorlage' ? `Vorlage ${l[k]}` : l[k])).join(' · ');
  return { where, detail };
}

const LINK_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/></svg>';
function renderScenes(list) {
  const el = $('#sceneList');
  if (view.playlist) { renderPlaylistItems(el, list); return; }
  if (!view.team) { el.innerHTML = ''; return; }
  if (!view.scenes.length) {
    el.innerHTML = `<li class="ov-empty">${view.games.some(g => g.source) ? 'Szenen werden geladen …' : 'Für dieses Team gibt es noch kein Spiel mit Sync. Unter „Spiele“ siehst du, welche Spiele noch fehlen.'}</li>`;
    return;
  }
  if (!view.filter.size && view.player == null && !view.vfilter.size) { el.innerHTML = '<li class="ov-empty">Wähl oben mindestens eine Kategorie, einen Spieler oder einen Begriff der Torbeschreibung.</li>'; return; }
  if (view.player != null && !view.roles.size) { el.innerHTML = '<li class="ov-empty">Wähl beim Spieler mindestens eine Rolle: Tore, Vorlagen oder Strafen.</li>'; return; }
  if (!list.length) { el.innerHTML = `<li class="ov-empty">Keine Szenen in dieser Auswahl.${view.player != null && view.filter.size ? ' Mit „Auswahl aufheben“ siehst du alle Szenen des Spielers.' : ''}</li>`; return; }
  const linkLabel = canShareNative() ? 'Szene teilen' : 'Link zur Szene kopieren';
  let html = '', lastGame = null;
  list.forEach((s, i) => {
    if (s.gameId !== lastGame) {
      lastGame = s.gameId;
      html += `<li class="sc-game">${esc(date(s.date))} · ${s.home ? 'gegen' : 'bei'} ${esc(s.opp)} <span class="score">${esc(s.result || '')}</span></li>`;
    }
    const { where, detail } = sceneText(s);
    const cur = view.current === sceneKey(s);
    const k = sceneKey(s);
    html += `<li class="sc-row ${s.side || ''} ${cur ? 'sel' : ''}" data-i="${i}">
      <label class="sc-pick" title="Für „An Playlist anhängen“ ankreuzen"><input type="checkbox" data-pick="${esc(k)}" ${view.picked.has(k) ? 'checked' : ''} aria-label="Szene ankreuzen"></label>
      <button class="sc-play" data-play="${i}">
        <span class="sc-where">${esc(where)}<small>${Math.round(s.end - s.start)} s</small></span>
        <span><span class="sc-code">${esc(s.code)}</span>${detail ? `<br><span class="sc-detail">${esc(detail)}</span>` : ''}</span>
      </button><button class="tr-link" data-link="${i}" title="${linkLabel}" aria-label="${linkLabel}">${LINK_ICON}</button>${favButton(favScene(s, view.team), { small: true })}</li>`;
  });
  el.innerHTML = html;
}

function renderGames() {
  if (!view.team) return;
  const played = view.games.filter(g => g.result);
  const groups = {
    all: ['Alle', view.games],
    untagged: ['Ohne Tags', played.filter(g => !g.tags)],
    unsynced: ['Ohne Sync', played.filter(g => !g.source)]
  };
  $('#gameFilter').innerHTML = Object.entries(groups).map(([k, [label, list]]) => `<button data-gfilter="${k}" aria-pressed="${view.gameFilter === k}">${label} (${list.length})</button>`).join('');
  const shown = groups[view.gameFilter][1];
  if (!shown.length) { $('#gameList').innerHTML = '<p class="ov-empty">Keine Spiele in dieser Auswahl.</p>'; return; }
  const syncCell = g => g.source === 'shared' ? 'aus dem Link' : g.source === 'own' ? 'eigener Sync'
    : g.source === 'team' ? teamCell(g)
    : g.source === 'community' ? `Community-Tags · <button class="tr-link" data-report="${esc(g.fromCommunity.id)}:${esc(g.fromCommunity.version)}">Melden</button>`
    : g.source === 'published' ? '<span class="ov-pub">öffentlicher Sync</span>' : g.result ? '<span class="te-info">kein Sync</span>' : '';
  // Stand der genutzten Quelle als farbige Marken (badges.js): eigener Stand und Team-Freigaben mit Stufe und
  // Torbeschreibung, Community-Tags als Stufe 2, veröffentlichter Sync als Stufe 1
  const standCell = g => g.source === 'own' ? progressChips((localMeta(g.id, g.own && g.own.video) || {}).progress)
    : g.source === 'team' ? progressChips(g.fromTeam.meta && g.fromTeam.meta.progress)
    : g.source === 'community' ? stageChip(2, 'Stufe 2: Tags aus der Community (ohne Spieler)')
    : g.source === 'published' ? progressChips(null, { published: true }) : '';
  $('#gameList').innerHTML = `<div class="ov-tablewrap"><table class="stats ov-table sc-games">
    <thead><tr><th>Datum</th><th>Spiel</th><th>Sync</th><th>Stand</th><th>Tags</th><th>Szenen</th><th></th></tr></thead>
    <tbody>${shown.map(g => `<tr class="${g.result ? '' : 'upcoming'}">
      <td class="ov-d">${esc(date(g.date))}</td>
      <td>${esc(g.home)} <span class="score">${esc(g.result || '–')}</span> ${esc(g.guest)}${g.error ? `<br><span class="error">${esc(g.error)}</span>` : ''}</td>
      <td>${syncCell(g)}</td>
      <td>${g.result ? standCell(g) : ''}</td>
      <td>${g.result ? (g.tags || '–') : ''}</td>
      <td>${g.source && g.result ? g.scenes : ''}</td>
      <td class="ov-a">${g.result ? `<a class="btn small ${g.source ? 'ghost' : ''}" href="${esc(gameUrl(g.id, g.video || (g.own && g.own.video) || (g.pub && g.pub.video)))}">${g.source ? 'Öffnen' : 'Syncen'}</a>` : '<span class="te-info">noch nicht gespielt</span>'}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

function renderNow() {
  const list = filtered(), i = list.findIndex(s => sceneKey(s) === view.current);
  $('#playAllBtn').textContent = view.playAll ? 'Anhalten' : 'Alle abspielen';
  $('#playAllBtn').disabled = !list.length;
  $('#presentBtn').disabled = !list.length;
  $('#beamerBtn').disabled = !list.length;
  $('#prevBtn').disabled = i <= 0;
  $('#nextBtn').disabled = !list.length || (i >= list.length - 1 && !view.loop);
  $('#loopBtn').setAttribute('aria-pressed', String(view.loop));
  $('#shuffleBtn').setAttribute('aria-pressed', String(view.shuffle));
  const s = list[i];
  renderPresent(list, i);
  $('#nowPlaying').textContent = s ? `${i + 1} von ${list.length} · ${s.code} · ${date(s.date)} ${s.home ? 'gegen' : 'bei'} ${s.opp}` : list.length ? `${list.length} Szenen` : '';
}

// ===== Abspielen =====
// out ist der Player, der gerade spielt: hier im Fenster (player.js) oder im Beamer-Fenster (remoteplayer.js).
// Beide haben dieselbe Schnittstelle; alles Folgende spricht nur out an.
let out = yt, remote = null;
const playerHandlers = {
  onLoad: () => { $('#playerEmpty').hidden = true; $('#consent').hidden = true; },
  onReady: () => { if (view.pending) { const p = view.pending; view.pending = null; out.playAt(p.video, p.t); } },
  // Nach einem Videowechsel setzt YouTube das Tempo zurück
  onStateChange() {
    if (out.isPlaying() && out.getRate() !== view.rate) out.setRate(view.rate);
    if (view.present) { checkSwitch(); renderPresent(); }
  },
  onError: msg => showToast(msg)
};
yt.initPlayer('player', playerHandlers);
function play(i) {
  const s = filtered()[i]; if (!s) return;
  view.current = sceneKey(s);
  view.stopped = null; view.black = false;
  leaveDraw(); sketch.reset(); // neue Szene: leeres Blatt
  if (view.present) startSwitch(s);
  if (!hasConsent()) {
    view.pending = { video: s.video, t: s.start };
    $('#playerEmpty').hidden = true; $('#consent').hidden = false;
  } else if (!out.isReady()) {
    view.pending = { video: s.video, t: s.start };
    out.loadVideo(s.video);
  } else out.playAt(s.video, s.start);
  renderScenes(filtered()); renderNow();
  const row = document.querySelector(`.sc-row[data-i="${i}"]`);
  const box = document.querySelector('.sc-side');
  if (row && box && box.scrollHeight > box.clientHeight + 1 && getComputedStyle(box).overflowY !== 'visible') {
    const r = row.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - b.height / 3;
  } else if (row) row.scrollIntoView({ block: 'nearest' });
}
function step(dir) {
  const list = filtered(), i = list.findIndex(s => sceneKey(s) === view.current);
  const j = i + dir;
  if (j >= 0 && j < list.length) play(j);
  else if (dir > 0 && view.loop && list.length) {
    // Dauerschleife: wieder von vorn, gemischt in neuer Reihenfolge (die letzte Szene kommt nicht gleich wieder)
    if (view.shuffle && list.length > 1) { const last = view.current; reshuffle(); if (sceneKey(filtered()[0]) === last) view.rank.set(last, 2); }
    play(0);
  } else if (dir > 0 && view.present) { out.pause(); view.stopped = view.current; renderNow(); }
  else if (dir > 0 && view.playAll) { view.playAll = false; out.pause(); renderNow(); showToast('Alle Szenen abgespielt.'); }
}
$('#consentBtn').addEventListener('click', () => {
  giveConsent($('#consentRemember').checked);
  if (view.pending && view.present) startSwitch({ start: view.pending.t });
  if (view.pending) out.loadVideo(view.pending.video);
});
// Playlist: nach dem Nachlauf zur nächsten Szene
// Präsentieren: mit „Nach jeder Szene anhalten“ pausiert das Video am Ende, sonst geht es weiter.
// Wer danach mit der Leertaste weiterspielt, läuft über das Ende hinaus (kein zweites Anhalten).
setInterval(() => {
  if (remote && remote.win && remote.win.closed) { exitPresent(); return; }
  checkSwitch();
  if (view.remote) renderRemoteTime();
  if (!(view.playAll || view.present) || !view.current || !out.isPlaying()) return;
  const s = filtered().find(x => sceneKey(x) === view.current);
  if (!s || out.now() < s.end) return;
  if (view.present && pres.stopAfter) {
    if (view.stopped !== view.current) { view.stopped = view.current; out.pause(); renderNow(); }
  } else step(1);
}, 250);

// ===== Präsentieren =====
// Hier im Fenster: Vollbild des eigenen Rahmens um den Player (nicht YouTubes Vollbild, sonst wäre die Einblendung verdeckt).
// Auf zweitem Bildschirm: Video und Bühne im Beamer-Fenster (praesentation.html), hier die Referentenansicht.
const stage = $('#stage');
const renderStage = mountStage(stage);

// Was über dem Video liegt, als Modell für stageview.js (hier oder im Beamer-Fenster gezeichnet)
function presentModel(list, i) {
  if (!view.present) return EMPTY_MODEL;
  const s = list[i];
  const t = s ? overlayText(s, s.team || view.team, { players: pres.players }) : null;
  const carding = pres.overlay && !!s && !!view.switching && !view.black;
  const stoppedHere = s && view.stopped === view.current && !view.black;
  let pause = null;
  if (stoppedHere) {
    const next = list[i + 1] || (view.loop ? list[0] : null);
    pause = next
      ? `Szene ${i + 1} von ${list.length} · Weiter mit →: ${next.code}${next.gameId !== s.gameId ? ` · ${next.home ? 'gegen' : 'bei'} ${next.opp}` : ''}`
      : `Alle ${list.length} Szenen gezeigt · ← zurück, R noch einmal, Esc beendet`;
  }
  return {
    overlay: pres.overlay && s && !view.black && !carding ? { title: t.title, line: t.line, side: s.side || '', faded: !pres.overlayKeep && Date.now() >= view.overlayUntil } : null,
    // Ankündigung beim Szenenwechsel: groß die Szenenart, darunter Situation und Spiel
    card: carding ? { count: `Szene ${i + 1} von ${list.length}`, code: t.code, detail: t.detail, title: t.title, note: s.note || '', side: s.side || '' } : null,
    pause, black: view.black, switching: !!view.switching, ytControls: view.ytControls,
    drawing: view.switching ? null : drawingShapes()
  };
}
function renderPresent(list = filtered(), i = list.findIndex(s => sceneKey(s) === view.current)) {
  stage.classList.toggle('presenting', view.present && !view.remote);
  stage.classList.toggle('remote', view.present && view.remote);
  const model = presentModel(list, i);
  lastModel = model;
  // Referentenansicht: die Zeichnung steht hier auf einer leeren 16:9-Fläche, das Video läuft im Beamer-Fenster
  renderStage(view.remote ? { ...EMPTY_MODEL, drawing: model.drawing } : model);
  if (remote) remote.render(model);
  renderDrawBar();
  if (view.remote) renderRemote(list, i);
  const s = list[i];
  $('#prCount').textContent = s ? `${i + 1} / ${list.length}` : '';
  stage.querySelector('[data-pr="toggle"]').textContent = out.isPlaying() ? 'Pause' : 'Weiter';
  stage.querySelector('[data-pr="stop"]').setAttribute('aria-pressed', String(pres.stopAfter));
  stage.querySelector('[data-pr="overlay"]').setAttribute('aria-pressed', String(pres.overlay));
  stage.querySelector('[data-pr="players"]').setAttribute('aria-pressed', String(pres.players));
  stage.querySelector('[data-pr="keep"]').setAttribute('aria-pressed', String(pres.overlayKeep));
  stage.querySelector('[data-pr="draw"]').setAttribute('aria-pressed', String(view.draw));
  const ytb = stage.querySelector('[data-pr="yt"]');
  ytb.setAttribute('aria-pressed', String(view.ytControls));
  ytb.textContent = view.ytControls ? 'Fertig' : 'YouTube-Bedienung';
}

// Referentenansicht im Hauptfenster, solange das Video im Beamer-Fenster läuft
function renderRemote(list, i) {
  const s = list[i], next = s ? (list[i + 1] || (view.loop ? list[0] : null)) : list[0];
  const t = s ? overlayText(s, s.team || view.team, { players: true }) : null;
  $('#prrStatus').textContent = !remote.connected() ? 'Beamer-Fenster wird geöffnet …'
    : !remote.started() ? 'Im Beamer-Fenster einmal auf „Präsentation starten“ klicken. Danach bedienst du alles hier.'
      : view.black ? 'Bild schwarz (B schaltet zurück)'
        : view.switching ? 'Ankündigung läuft'
          : view.stopped === view.current ? 'Angehalten am Szenenende'
            : out.isPlaying() ? 'Läuft' : 'Angehalten';
  $('#prrCount').textContent = s ? `Szene ${i + 1} von ${list.length}` : `${list.length} Szenen`;
  $('#prrCode').textContent = t ? t.code : 'Noch keine Szene gewählt';
  $('#prrDetail').textContent = t ? [t.detail, s.note && `Notiz: ${s.note}`].filter(Boolean).join(' · ') : '';
  $('#prrTitle').textContent = t ? t.title : '';
  $('#prrNext').textContent = next ? `Danach: ${next.code}${!s || next.gameId !== s.gameId ? ` · ${next.home ? 'gegen' : 'bei'} ${next.opp}` : ''}` : 'Danach: keine weitere Szene';
  renderRemoteTime();
}
function renderRemoteTime() {
  const s = filtered().find(x => sceneKey(x) === view.current);
  if (!s || !remote) { $('#prrTime').textContent = ''; return; }
  const left = Math.round(s.end - out.now());
  $('#prrTime').textContent = left > 0 ? `noch ${fmt(left)}` : 'Szene zu Ende';
}

// Szenenwechsel: Nach jedem Sprung puffert YouTube an der neuen Stelle. Statt Ladekreis und altem Bild
// bleibt das Bild schwarz, bis das Video dort läuft; dann kurze Aufblende.
// Mit Einblendung kündigt eine große Tafel die Szene an. Sie steht mindestens CARD_MIN ms, damit sie lesbar ist;
// ist das Video früher bereit, wird es so lange angehalten (kein Verlust beim Vorlauf).
const CARD_MIN = 1800, SWITCH_MAX = 5000;
// Die Einblendung unten links steht nach dem Szenenwechsel OVERLAY_MS lang und blendet dann aus
const OVERLAY_MS = 6000;
let switchTimer = null, overlayTimer = null;
function showOverlayFor() {
  view.overlayUntil = Date.now() + OVERLAY_MS;
  clearTimeout(overlayTimer);
  overlayTimer = setTimeout(() => { if (view.present) renderPresent(); }, OVERLAY_MS + 50);
}
// Mit Notiz (Playlist) steht die Tafel länger, je nach Länge der Notiz bis zu 4 s mehr
const cardMin = s => CARD_MIN + (pres.overlay && s.note ? Math.min(4000, s.note.length * 50) : 0);
function startSwitch(s) {
  const min = cardMin(s);
  view.switching = { start: s.start, since: Date.now(), ready: false, held: false, min };
  clearTimeout(switchTimer);
  switchTimer = setTimeout(() => endSwitch(true), Math.max(SWITCH_MAX, min + 500)); // spätestens dann wieder Bild, falls YouTube hängt
  if (view.present) renderPresent();
}
// resume: ein für die Tafel angehaltenes Video weiterspielen (nicht beim Beenden der Präsentation)
function endSwitch(resume = false) {
  const sw = view.switching;
  view.switching = null;
  clearTimeout(switchTimer);
  if (resume && sw && sw.held) out.play();
  if (sw && view.present) showOverlayFor();
  renderPresent();
}
function checkSwitch() {
  const sw = view.switching;
  if (!sw) return;
  if (!sw.ready && out.isPlaying()) {
    const t = out.rawNow();
    sw.ready = t >= sw.start - 0.5 && t <= sw.start + 3;
  }
  if (!sw.ready) return;
  if (pres.overlay && Date.now() - sw.since < sw.min) {
    if (out.isPlaying()) { out.pause(); sw.held = true; }
    return;
  }
  endSwitch(true);
}
function setBlack(on) {
  view.black = on;
  if (on) out.pause();
}
// mode: 'here' (Vollbild in diesem Fenster) oder 'beamer' (zweites Fenster, hier die Referentenansicht)
function enterPresent(mode = 'here') {
  const list = filtered(); if (!list.length) return;
  if (view.present) exitPresent();
  if (mode === 'beamer') {
    if (typeof BroadcastChannel === 'undefined') { showToast('Dieser Browser kann kein zweites Fenster steuern. Nimm „Präsentieren“ oder Chrome.'); return; }
    const id = Math.random().toString(36).slice(2, 12).padEnd(8, '0');
    // Sofort öffnen (noch innerhalb des Klicks), sonst blockiert der Browser das Fenster
    const win = window.open(`praesentation.html#${id}`, 'floortag-beamer', 'popup,width=960,height=600');
    if (!win) { showToast('Der Browser hat das Beamer-Fenster blockiert. Erlaube Pop-ups für FloorTag und versuch es noch einmal.'); return; }
    if (yt.isPlaying()) yt.pause();
    remote = createRemote(id, {
      onHello: () => renderNow(),
      // Erst nach dem Startklick darf das Beamer-Fenster abspielen: aktuelle Szene dann neu ankündigen
      onStarted: () => { const l = filtered(), j = l.findIndex(s => sceneKey(s) === view.current); if (j >= 0) play(j); else renderNow(); },
      onKey: key => document.dispatchEvent(new KeyboardEvent('keydown', { key })),
      onBye: () => exitPresent()
    });
    remote.win = win;
    remote.initPlayer('player', playerHandlers);
    out = remote;
    view.remote = true;
    placeOnOtherScreen(win);
  } else {
    stage.appendChild($('#toast')); // Meldungen sind sonst im Vollbild unsichtbar
    // Ohne Fullscreen-API (iPhone) bleibt es bei der großen Ansicht im Fenster
    // Als App vom Home-Bildschirm gibt es keine Browserleisten: dort reicht das Fenster, und die Tipp-Warnung
    // von Safari im Element-Vollbild (Stifttipps sehen für iPadOS wie eine Tastatur aus) bleibt aus
    const req = isInstalledApp() ? null : (stage.requestFullscreen || stage.webkitRequestFullscreen);
    // Manche Umgebungen lehnen das Vollbild ab, ohne Fehler zu melden: dann füllt die Präsentation das Fenster
    const fallback = () => { if (view.present && !view.remote && !(document.fullscreenElement || document.webkitFullscreenElement)) stage.classList.add('pseudo-full'); };
    // Ohne Vollbild sofort das Fenster füllen (fallback selbst prüft view.present, das erst unten gesetzt wird)
    if (req) { Promise.resolve(req.call(stage)).catch(fallback); setTimeout(fallback, 600); }
    else stage.classList.add('pseudo-full');
  }
  view.present = true; view.playAll = false;
  const i = list.findIndex(s => sceneKey(s) === view.current);
  play(i >= 0 ? i : 0);
  activity();
}
// Mit Erlaubnis („Fenster auf allen Bildschirmen verwalten“) legt Chrome das Beamer-Fenster auf den anderen Bildschirm
async function placeOnOtherScreen(win) {
  if (!window.screen.isExtended || !('getScreenDetails' in window)) return;
  try {
    const sd = await window.getScreenDetails();
    const other = sd.screens.find(x => x !== sd.currentScreen);
    if (!other || win.closed) return;
    win.moveTo(other.availLeft, other.availTop);
    win.resizeTo(other.availWidth, other.availHeight);
  } catch (e) { /* nicht erlaubt: Fenster bleibt hier und lässt sich hinüberziehen */ }
}
function isInstalledApp() {
  return navigator.standalone === true || window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
}
function exitPresent() {
  if (!view.present) return;
  view.present = false; view.fsLost = false; view.stopped = null; view.black = false; view.ytControls = false;
  leaveDraw(); sketch.reset(); endSwitch();
  if (remote) {
    const r = remote, win = r.win;
    remote = null; out = yt; view.remote = false;
    r.close();
    try { if (win && !win.closed) win.close(); } catch (e) { /* schon zu */ }
    view.pending = null;
  }
  stage.classList.remove('pseudo-full', 'active');
  document.body.appendChild($('#toast'));
  if (document.fullscreenElement === stage) document.exitFullscreen().catch(() => {});
  else if (document.webkitFullscreenElement === stage) document.webkitExitFullscreen();
  renderNow();
}
// Vollbild verlassen beendet die Präsentation. Ausnahme: beim Zeichnen mit Finger oder Stift. iPadOS schließt das
// Vollbild bei Gesten (nach unten ziehen, zusammenkneifen), die beim Zeichnen mit aufgelegter Hand leicht entstehen;
// dann läuft die Präsentation im Fenster weiter und die Zeichnung bleibt.
const fsChange = () => {
  // Wieder im Vollbild (nach restoreFullscreen): die Ersatzlösung im Fenster aufheben
  if (document.fullscreenElement || document.webkitFullscreenElement) { stage.classList.remove('pseudo-full'); return; }
  if (!view.present || view.remote || document.fullscreenElement || document.webkitFullscreenElement || stage.classList.contains('pseudo-full')) return;
  if (view.draw && (touchUi || penSeen)) {
    stage.classList.add('pseudo-full');
    view.fsLost = true;
    showToast('Das Vollbild wurde beendet. Die Präsentation läuft im Fenster weiter, „Fertig“ holt das Vollbild zurück.');
    return;
  }
  exitPresent();
};
// Nach dem Zeichnen das verlorene Vollbild zurückholen; nur aus einem Tipp oder Klick heraus aufrufen
function restoreFullscreen() {
  if (!view.fsLost || !view.present || view.remote) return;
  view.fsLost = false;
  const req = stage.requestFullscreen || stage.webkitRequestFullscreen;
  if (req) { try { Promise.resolve(req.call(stage)).catch(() => {}); } catch (e) { /* bleibt im Fenster */ } }
}
document.addEventListener('fullscreenchange', fsChange);
document.addEventListener('webkitfullscreenchange', fsChange);
window.addEventListener('pagehide', () => { if (remote) exitPresent(); });
// Mauszeiger und Bedienleiste verschwinden nach zwei Sekunden ohne Bewegung (nur hier im Vollbild),
// mit dem Finger nach vier Sekunden, weil man die Leiste dort erst durch Tippen holt
let idleTimer = null, touchUi = false;
function activity() {
  if (!view.present || view.remote) return;
  stage.classList.add('active');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => stage.classList.remove('active'), touchUi ? 4000 : 2000);
}
stage.addEventListener('mousemove', e => { if (!touchUi) activity(); });
// Berührung erkennen: größere Tasten, und jedes Antippen der Leiste hält sie offen
stage.addEventListener('pointerdown', e => {
  touchUi = e.pointerType !== 'mouse';
  stage.classList.toggle('touch', touchUi);
  if (touchUi && e.target.closest('#prBar')) activity();
});
function presentAction(a) {
  const list = filtered(), i = list.findIndex(s => sceneKey(s) === view.current);
  if (a === 'next') { if (i < 0) play(0); else step(1); }
  else if (a === 'prev') step(-1);
  else if (a === 'again') { if (i >= 0) play(i); }
  else if (a === 'toggle') {
    if (view.black) setBlack(false);
    // Weiterspielen beendet das Zeichnen und wischt die Zeichnung weg (außer „Beim Weiterspielen behalten“)
    if (view.draw) restoreFullscreen();
    leaveDraw();
    if (!out.isPlaying() && !pres.drawKeep) sketch.clear();
    if (i < 0) play(0); else out.togglePlay();
  } else if (a === 'black') setBlack(!view.black);
  else if (a === 'stop') { pres.stopAfter = !pres.stopAfter; savePresent(); }
  else if (a === 'overlay') {
    // Ausgeblendet: erst wieder zeigen; sichtbar: ganz abschalten (bzw. wieder einschalten)
    const faded = pres.overlay && !pres.overlayKeep && Date.now() >= view.overlayUntil;
    if (!faded) { pres.overlay = !pres.overlay; savePresent(); }
    if (pres.overlay) showOverlayFor();
  } else if (a === 'keep') { pres.overlayKeep = !pres.overlayKeep; savePresent(); if (!pres.overlayKeep) showOverlayFor(); }
  else if (a === 'players') { pres.players = !pres.players; savePresent(); }
  else if (a === 'yt') view.ytControls = !view.ytControls;
  else if (a === 'draw') { if (view.draw) { leaveDraw(); restoreFullscreen(); } else enterDraw(); }
  else if (a === 'exit') exitPresent();
  renderNow();
}
$('#presentBtn').addEventListener('click', () => enterPresent('here'));
$('#beamerBtn').addEventListener('click', () => enterPresent('beamer'));
stage.querySelector('#prBar').addEventListener('click', e => { const b = e.target.closest('[data-pr]'); if (b) presentAction(b.dataset.pr); });
$('#prPen').addEventListener('click', () => presentAction('draw'));
// Klick aufs Video: Pause / weiter (die Klickfläche hält den Fokus auf der Seite, damit die Tasten ankommen).
// Mit dem Finger: Tippen holt zuerst nur die Leiste, erst ein zweites Tippen hält an bzw. spielt weiter;
// Wischen nach links zeigt die nächste Szene, nach rechts die vorige.
const SWIPE_MIN = 50;
let touchStart = null;
const shield = $('#prShield');
shield.addEventListener('pointerdown', e => {
  // Apple Pencil aufs Video: Zeichnen beginnt sofort, der erste Strich zählt schon
  if (e.pointerType === 'pen' && view.present) { touchStart = null; enterDraw(); renderNow(); beginStroke(e); return; }
  if (e.pointerType !== 'mouse') touchStart = { x: e.clientX, y: e.clientY };
});
shield.addEventListener('pointercancel', () => { touchStart = null; });
shield.addEventListener('pointerup', e => {
  if (!touchStart) return;
  const dx = e.clientX - touchStart.x, dy = e.clientY - touchStart.y;
  touchStart = null;
  if (Math.abs(dx) >= SWIPE_MIN && Math.abs(dx) > Math.abs(dy) * 1.5) presentAction(dx < 0 ? 'next' : 'prev');
  else if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
    const shown = stage.classList.contains('active');
    activity();
    if (shown) presentAction('toggle');
  }
});
shield.addEventListener('click', () => { if (touchUi) return; activity(); presentAction('toggle'); });

// ===== Zeichnen beim Präsentieren =====
// Video anhalten und Linien, Pfeile und Formen einzeichnen (Logik in draw.js). Die Zeichnung ist Teil des
// Bühnenmodells und erscheint so auch im Beamer-Fenster. Sie gilt nur für die Szene: Szenenwechsel und
// Weiterspielen wischen sie weg, Rückgängig holt auch „Alles löschen“ zurück.
const sketch = createSketch();
let draft = null, drawPointer = null, penSeen = false, lastModel = EMPTY_MODEL, drawFrame = 0;
const drawLayer = stage.querySelector('.pr-draw');
const drawBar = $('#drawBar');
function drawingShapes() { return draft ? [...sketch.shapes, draft] : sketch.shapes; }
function enterDraw() {
  if (!view.present) return;
  if (view.switching) endSwitch();
  if (view.black) setBlack(false);
  if (out.isPlaying()) out.pause();
  view.draw = true;
  stage.classList.add('drawing');
  drawBar.hidden = false;
  $('#prPen').setAttribute('aria-pressed', 'true'); $('#prPen').setAttribute('aria-label', 'Zeichnen beenden');
}
function leaveDraw() {
  view.draw = false; draft = null; drawPointer = null;
  stage.classList.remove('drawing');
  drawBar.hidden = true;
  $('#prPen').setAttribute('aria-pressed', 'false'); $('#prPen').setAttribute('aria-label', 'Zeichnen');
}
// Beim Ziehen nur die Zeichnung erneuern, höchstens einmal pro Bild
function refreshDrawing() {
  if (drawFrame) return;
  drawFrame = requestAnimationFrame(() => {
    drawFrame = 0;
    const m = { ...lastModel, drawing: drawingShapes() };
    lastModel = m;
    renderStage(view.remote ? { ...EMPTY_MODEL, drawing: m.drawing } : m);
    if (remote) remote.render(m);
    renderDrawBar();
  });
}
function drawAction(a) {
  if (a === 'undo') sketch.undo();
  else if (a === 'redo') sketch.redo();
  else if (a === 'clear') { if (sketch.shapes.length) { sketch.clear(); showToast('Zeichnung gelöscht. Z holt sie zurück.'); } }
  else if (a === 'keep') { pres.drawKeep = !pres.drawKeep; savePresent(); }
  else if (a === 'done') { leaveDraw(); restoreFullscreen(); }
  renderNow();
}
const ICONS = {
  pen: '<path d="M4 17c3-6 5 2 8-4s5-3 8-7"/>',
  line: '<path d="M5 19 19 5"/>',
  arrow: '<path d="M5 19 18 6M10 6h8v8"/>',
  curve: '<path d="M4 19C5 10 11 6 18 7M14 3.5 18.5 7 15 11"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="8" ry="6"/>',
  rect: '<rect x="4" y="6" width="16" height="12" rx="1.5"/>',
  cross: '<path d="m6 6 12 12M18 6 6 18"/>',
  solid: '<path d="M3 12h18"/>',
  dashed: '<path d="M3 12h4m4 0h4m4 0h2"/>',
  zigzag: '<path d="m3 12 3-4 3 8 3-8 3 8 3-8 3 4"/>'
};
const icon = k => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg>`;
$('#drawTools').innerHTML = TOOLS.map(([k, l]) => `<button class="dr-btn" data-tool="${k}" aria-label="${l}" title="${l}">${icon(k)}</button>`).join('');
$('#drawStyles').innerHTML = STYLES.map(([k, l]) => `<button class="dr-btn" data-style="${k}" aria-label="${l}" title="${l}">${icon(k)}</button>`).join('');
$('#drawColors').innerHTML = COLORS.map(([c, l], i) => `<button class="dr-color" data-color="${c}" style="--c:${c}" aria-label="${l}" title="${l} (${i + 1})"></button>`).join('');
function renderDrawBar() {
  if (drawBar.hidden) return;
  // Zickzack gibt es nur bei Linien, beim Kreuz gar keine Linienart
  const lineTool = LINE_TOOLS.includes(pres.drawTool);
  drawBar.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === pres.drawTool)));
  drawBar.querySelectorAll('[data-style]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.style === pres.drawStyle));
    b.disabled = pres.drawTool === 'cross' || (b.dataset.style === 'zigzag' && !lineTool);
  });
  drawBar.querySelectorAll('[data-color]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.color === pres.drawColor)));
  drawBar.querySelector('[data-dr="undo"]').disabled = !sketch.canUndo();
  drawBar.querySelector('[data-dr="redo"]').disabled = !sketch.canRedo();
  drawBar.querySelector('[data-dr="clear"]').disabled = !sketch.shapes.length;
  drawBar.querySelector('[data-dr="keep"]').setAttribute('aria-pressed', String(pres.drawKeep));
}
function setDrawPref(key, value) {
  pres[key] = value;
  // Zickzack nur bei Linien: bei Formen auf durchgezogen zurück
  if (pres.drawStyle === 'zigzag' && !LINE_TOOLS.includes(pres.drawTool)) pres.drawStyle = 'solid';
  savePresent(); renderDrawBar();
}
drawBar.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.tool) setDrawPref('drawTool', b.dataset.tool);
  else if (b.dataset.style) setDrawPref('drawStyle', b.dataset.style);
  else if (b.dataset.color) setDrawPref('drawColor', b.dataset.color);
  else if (b.dataset.dr) drawAction(b.dataset.dr);
});
// Tasten beim Präsentieren rund ums Zeichnen; true, wenn die Taste verbraucht ist
function drawKey(e) {
  const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey;
  if (e.altKey) return false;
  // Z bzw. ⌘/Strg+Z zurück, mit Umschalt (oder Strg+Y) wiederholen
  if (k === 'z' || (k === 'y' && e.ctrlKey && !e.metaKey)) {
    const redo = k === 'y' || e.shiftKey;
    if (!view.draw && !(redo ? sketch.canRedo() : sketch.canUndo())) return false;
    drawAction(redo ? 'redo' : 'undo'); return true;
  }
  if (mod) return false;
  if (k === 'c' && (view.draw || sketch.shapes.length)) { drawAction('clear'); return true; }
  if (!view.draw) return false;
  if (k === 'escape') { leaveDraw(); renderNow(); return true; }
  const n = Number(e.key);
  if (n >= 1 && n <= COLORS.length) { setDrawPref('drawColor', COLORS[n - 1][0]); return true; }
  return false;
}
// Zeiger: Maus, Finger und Stift. Hat das Tablet einmal einen Stift gesehen, malt der Finger nicht mehr
// (aufgelegte Hand); die Leisten lassen sich weiter mit dem Finger bedienen.
const toPoint = ev => { const r = drawLayer.getBoundingClientRect(); return [(ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height]; };
// Strich beginnen; auch vom Stift auf der Klickfläche aus (die Zeichenfläche übernimmt dann den Zeiger)
function beginStroke(e) {
  if (!view.draw || drawPointer !== null || e.button > 0) return;
  if (e.pointerType === 'pen') penSeen = true;
  else if (e.pointerType === 'touch' && penSeen) return;
  e.preventDefault();
  drawPointer = e.pointerId;
  try { drawLayer.setPointerCapture(e.pointerId); } catch (err) { /* ohne Erfassung geht es auch */ }
  draft = startShape({ tool: pres.drawTool, style: pres.drawStyle, color: pres.drawColor }, toPoint(e));
  refreshDrawing();
}
drawLayer.addEventListener('pointerdown', beginStroke);
// Touch-Standardverhalten beim Zeichnen unterdrücken, damit Safari keine Gesten erkennt (Zoomen, Vollbild schließen)
const stopTouch = e => { if (view.draw && e.cancelable) e.preventDefault(); };
drawLayer.addEventListener('touchstart', stopTouch, { passive: false });
drawLayer.addEventListener('touchmove', stopTouch, { passive: false });
drawLayer.addEventListener('pointermove', e => {
  if (e.pointerId !== drawPointer || !draft) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  for (const ev of evs.length ? evs : [e]) draft = extendShape(draft, toPoint(ev));
  refreshDrawing();
});
const endStroke = keep => e => {
  if (e.pointerId !== drawPointer) return;
  if (keep && draft) sketch.add(finishShape(draft));
  draft = null; drawPointer = null;
  refreshDrawing();
};
drawLayer.addEventListener('pointerup', endStroke(true));
drawLayer.addEventListener('pointercancel', endStroke(false));

// ===== Playlisten (Etappe 6) =====
// Anhängen aus der Szenenliste, Liste aller Playlisten (Reiter), Playlist-Ansicht (?playlist=…).
// In der Playlist-Ansicht kommt die Liste aus den Momentaufnahmen (filtered); Abspielen und Präsentieren bleiben gleich.
const secText = sec => { const m = Math.floor(sec / 60), r = Math.round(sec % 60); return m ? `${m}:${String(r).padStart(2, '0')} Min.` : `${r} s`; };
const plMeta = pl => {
  const n = pl.items.length, g = gameCount(pl);
  return `${n} ${n === 1 ? 'Szene' : 'Szenen'} · ${secText(totalSec(pl))}${n ? ` · ${g} ${g === 1 ? 'Spiel' : 'Spiele'}` : ''}`;
};
const plUrl = (id, von = null) => `szenen.html?playlist=${encodeURIComponent(id)}${von != null ? `&von=${encodeURIComponent(von)}` : ''}`;

// Playlist ändern: speichern, neu zeichnen; die gerade laufende Szene bleibt ausgewählt
function changePlaylist(next) {
  if (next === view.playlist || plReadOnly()) return;
  view.playlist = next;
  if (view.plTeam) saveTeam(next); else { try { savePlaylist(next); } catch (e) { showToast(e.message); } }
  render();
}
// Team-Playlist eines anderen Mitglieds (nur Trainer): sofort am Account speichern, eins nach dem anderen.
// Hat inzwischen jemand anders gespeichert, gilt dessen Fassung (Hinweis), die eigene Änderung ist dann verloren.
let teamSave = Promise.resolve();
function saveTeam(pl) {
  const t = view.plTeam;
  teamSave = teamSave.then(async () => {
    if (view.plTeam !== t || view.playlist.id !== pl.id) return;
    try {
      const r = await saveTeamPlaylist(t.von, pl.id, t.rev, view.playlist);
      if (r.conflict) {
        if (!r.conflict.data) { showError('Diese Playlist ist für dich nicht mehr freigegeben.'); return; }
        t.rev = r.conflict.rev; view.playlist = r.conflict.data;
        showToast('Jemand hat die Playlist gerade geändert. Du siehst jetzt den neuen Stand; deine letzte Änderung fehlt darin.');
        render();
      } else t.rev = r.rev;
    } catch (e) { showToast(`Speichern hat nicht geklappt: ${e.message}`); }
  });
}
const plReadOnly = () => !!view.plCommunity || (!!view.plTeam && !view.plTeam.can_edit);
const roleName = r => (r === 'trainer' ? 'Trainer' : 'Mitglied');

function renderPlaylistHead() {
  const pl = view.playlist, t = view.plTeam;
  const cm = view.plCommunity;
  $('#plTeamNote').hidden = !pl || (!t && !cm);
  renderPlCommunity();
  if (!pl) return;
  if (document.activeElement !== $('#plName')) $('#plName').value = pl.name;
  $('#plName').readOnly = plReadOnly();
  $('#plMeta').textContent = plMeta(pl);
  const plFav = cm ? favCommunityPlaylist({ ...cm, name: pl.name, items: pl.items.length })
    : t ? favTeamPlaylist({ ...t, name: pl.name, items: pl.items.length }) : favPlaylist(pl);
  $('#plFav').innerHTML = favButton(plFav);
  document.title = `FloorTag · ${pl.name}`;
  $('#plDelete').hidden = !!t || !!cm;
  $('#plCopy').hidden = !t && !cm;
  if (cm) $('#plTeamNote').innerHTML = `Playlist aus der Community${cm.mine ? ' (deine eigene Veröffentlichung)' : ''}, ohne Notizen und ohne Spieler. Du kannst sie ansehen und präsentieren; mit „Als eigene Playlist kopieren“ bekommst du eine eigene Fassung zum Bearbeiten.
    <button class="tr-link" data-report="${esc(cm.id)}:${esc(cm.version)}" data-report-kind="playlist">Melden</button>`;
  if (t) {
    $('#plTeamNote').textContent = `Playlist aus „${t.team_name}“, angelegt von einem ${roleName(t.von_rolle)}. `
      + (t.can_edit ? 'Als Trainer kannst du sie bearbeiten; Änderungen sieht das ganze Team sofort.' : 'Du kannst sie ansehen und präsentieren, aber nicht ändern. Mit „Als eigene Playlist kopieren“ bekommst du eine eigene Fassung.');
  }
  // Eigene Playlist: „Sichtbar für“ (nur mit Teams)
  const teams = view.myTeams || [];
  $('#plVisLabel').hidden = !!t || !!cm || !teams.length;
  if (!t && teams.length) {
    const cur = teamOf(pl.id);
    $('#plVis').innerHTML = `<option value="">Nur für mich</option>` + teams.map(x => `<option value="${esc(x.id)}" ${cur && cur.id === x.id ? 'selected' : ''}>Team „${esc(x.name)}“</option>`).join('');
  }
}

const ARROW_UP = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg>';
const ARROW_DOWN = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
function renderPlaylistItems(el, list) {
  const pl = view.playlist;
  if (!pl.items.length) {
    el.innerHTML = `<li class="ov-empty">Diese Playlist ist leer.${view.plTeam ? '' : ' Kreuz unter „Szenen“ Szenen an und tipp auf „An Playlist anhängen“.'}</li>`;
    return;
  }
  const order = new Map(pl.items.map((x, i) => [x.id, i])), ro = plReadOnly();
  el.innerHTML = list.map((s, i) => {
    const { where, detail } = sceneText(s);
    const cur = view.current === sceneKey(s), pos = order.get(s.pk), editing = view.editNote === s.pk;
    const game = `${esc(date(s.date))} · ${esc(s.team)} ${s.home ? 'gegen' : 'bei'} ${esc(s.opp)} <span class="score">${esc(s.result || '')}</span>`;
    return `<li class="sc-row pl-row ${s.side || ''} ${cur ? 'sel' : ''}" data-i="${i}">
      <span class="pl-num">${pos + 1}</span>
      <div class="pl-main">
        <button class="sc-play" data-play="${i}">
          <span class="sc-where">${esc(where)}<small>${Math.round(s.end - s.start)} s</small></span>
          <span><span class="sc-code">${esc(s.code)}</span><br><span class="sc-detail">${game}${detail ? ` · ${esc(detail)}` : ''}</span>
          ${s.note && !editing ? `<br><span class="pl-note">${esc(s.note)}</span>` : ''}</span>
        </button>
        ${editing ? `<div class="pl-noteedit"><input data-note-input="${esc(s.pk)}" maxlength="200" value="${esc(s.note)}" placeholder="z. B. „Achtet auf die Staffelung links“" aria-label="Notiz zur Szene">
          <button class="btn small" data-note-done="${esc(s.pk)}">Fertig</button></div>` : ''}
        ${(cur || editing) && !ro ? `<div class="pl-tools" role="group" aria-label="Szene anpassen">
          <span>Beginn</span><button class="btn small ghost" data-shift="start:-1:${esc(s.pk)}">−1 s</button><button class="btn small ghost" data-shift="start:1:${esc(s.pk)}">+1 s</button>
          <span>Ende</span><button class="btn small ghost" data-shift="end:-1:${esc(s.pk)}">−1 s</button><button class="btn small ghost" data-shift="end:1:${esc(s.pk)}">+1 s</button>
          ${editing ? '' : `<button class="btn small ghost" data-note="${esc(s.pk)}">${s.note ? 'Notiz ändern' : 'Notiz'}</button>`}
        </div>` : ''}
      </div>
      ${favButton(favScene(s, s.team), { small: true })}
      ${ro ? '' : `<div class="pl-side">
        <button class="tr-link" data-move="-1:${esc(s.pk)}" title="Nach oben" aria-label="Nach oben" ${pos === 0 || view.shuffle ? 'disabled' : ''}>${ARROW_UP}</button>
        <button class="tr-link" data-move="1:${esc(s.pk)}" title="Nach unten" aria-label="Nach unten" ${pos === pl.items.length - 1 || view.shuffle ? 'disabled' : ''}>${ARROW_DOWN}</button>
        <button class="tr-link" data-remove="${esc(s.pk)}" title="Aus der Playlist entfernen" aria-label="Aus der Playlist entfernen">✕</button>
      </div>`}</li>`;
  }).join('');
  if (view.editNote) { const inp = el.querySelector('[data-note-input]'); if (inp && document.activeElement !== inp) inp.focus(); }
}

let plStore = 'In diesem Browser gespeichert.';
function renderPlaylists() {
  if (view.playlist || view.tab !== 'playlists') return;
  $('#plStoreNote').textContent = plStore;
  renderCommunityPlaylists();
  const all = listPlaylists();
  $('#playlistList').innerHTML = all.length ? `<div class="ov-tablewrap"><table class="stats ov-table pl-table">
    <thead><tr><th>Deine Playlisten</th><th>Szenen</th><th>Sichtbar für</th><th>Geändert</th><th></th></tr></thead>
    <tbody>${all.map(pl => `<tr>
      <td>${favButton(favPlaylist(pl), { small: true })} <a href="${esc(plUrl(pl.id))}"><strong>${esc(pl.name)}</strong></a></td>
      <td>${esc(plMeta(pl))}</td>
      <td>${teamOf(pl.id) ? `Team „${esc(teamOf(pl.id).name || teamName(teamOf(pl.id).id))}“` : 'nur dich'}</td>
      <td class="ov-d">${esc(pl.updated ? ago(pl.updated) : '')}</td>
      <td class="ov-a"><a class="btn small" href="${esc(plUrl(pl.id))}">Öffnen</a> <button class="btn small quiet" data-pl-del="${esc(pl.id)}">Löschen</button></td>
    </tr>`).join('')}</tbody></table></div>`
    : '<p class="ov-empty">Noch keine Playlist. Kreuz unter „Szenen“ Szenen an und tipp auf „An Playlist anhängen“.</p>';
  const tp = view.teamPls || [];
  $('#teamPlaylists').innerHTML = tp.length ? `<div class="ov-tablewrap"><table class="stats ov-table pl-table">
    <thead><tr><th>Aus deinen Teams</th><th>Szenen</th><th>Team</th><th>Geändert</th><th></th></tr></thead>
    <tbody>${tp.map(p => `<tr>
      <td>${favButton(favTeamPlaylist(p), { small: true })} <a href="${esc(plUrl(p.id, p.von))}"><strong>${esc(p.name)}</strong></a></td>
      <td>${p.items} ${p.items === 1 ? 'Szene' : 'Szenen'}</td>
      <td>„${esc(p.team_name)}“, von einem ${roleName(p.von_rolle)}${p.can_edit ? '' : ' · nur lesen'}</td>
      <td class="ov-d">${esc(p.updated ? ago(p.updated) : '')}</td>
      <td class="ov-a"><a class="btn small" href="${esc(plUrl(p.id, p.von))}">Öffnen</a></td>
    </tr>`).join('')}</tbody></table></div>` : '';
}
const teamName = id => ((view.myTeams || []).find(t => t.id === id) || {}).name || 'Team';

// ===== Community-Playlisten =====
// Reiter „Playlisten“: „Aus der Community“ mit Suche nach Name oder Team
function renderCommunityPlaylists() {
  const all = view.commPls || [];
  const q = view.commFilter.trim().toLowerCase();
  const shown = q ? all.filter(p => [p.name, ...p.teams].some(x => x.toLowerCase().includes(q))) : all;
  const el = $('#communityPlaylists');
  if (!all.length) { el.innerHTML = ''; return; }
  const input = document.activeElement && document.activeElement.id === 'commFilter';
  el.innerHTML = `<div class="pl-comm-head"><h3>Aus der Community</h3>
      <input id="commFilter" type="search" placeholder="Name oder Team suchen" aria-label="Community-Playlisten durchsuchen" value="${esc(view.commFilter)}"></div>
    ${shown.length ? `<div class="ov-tablewrap"><table class="stats ov-table pl-table">
    <thead><tr><th>Playlist</th><th>Szenen</th><th>Teams</th><th>Geändert</th><th></th></tr></thead>
    <tbody>${shown.map(p => `<tr>
      <td>${favButton(favCommunityPlaylist(p), { small: true })} <a href="szenen.html?cpl=${esc(p.id)}"><strong>${esc(p.name)}</strong></a>${p.mine ? ' <span class="note">(deine)</span>' : ''}</td>
      <td>${p.items} ${p.items === 1 ? 'Szene' : 'Szenen'} · ${p.games} ${p.games === 1 ? 'Spiel' : 'Spiele'}</td>
      <td>${esc(p.teams.join(', '))}</td>
      <td class="ov-d">${esc(ago(p.updated))}</td>
      <td class="ov-a"><a class="btn small" href="szenen.html?cpl=${esc(p.id)}">Öffnen</a></td>
    </tr>`).join('')}</tbody></table></div>` : '<p class="ov-empty">Keine Community-Playlist passt zur Suche.</p>'}`;
  if (input) { const f = $('#commFilter'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
}
$('#communityPlaylists').addEventListener('input', e => {
  if (e.target.id !== 'commFilter') return;
  view.commFilter = e.target.value;
  renderCommunityPlaylists();
});
async function loadCommunityPlaylists() {
  try { view.commPls = await fetchCommunityPlaylists(); } catch (e) { view.commPls = null; }
  if (!view.playlist) renderCommunityPlaylists();
}

// Eigene Playlist: Bereich „Für alle veröffentlichen“ (nur angemeldet; view.myComm vom Server)
function renderPlCommunity() {
  const el = $('#plCommunity'), pl = view.playlist;
  const own = pl && !view.plTeam && !view.plCommunity && view.myComm !== undefined && view.loggedIn;
  el.hidden = !own;
  if (!own) return;
  const mine = view.myComm;
  const same = mine && mine.data && JSON.stringify(communityPlaylist(pl)?.items.map(x => [x.v, x.s, x.e, x.code, x.labels])) === JSON.stringify((mine.data.items || []).map(x => [x.v, x.s, x.e, x.code, x.labels]))
    && communityPlaylist(pl)?.name === mine.data.name;
  const info = `Für alle veröffentlichen heißt: Andere finden eine Kopie unter „Playlisten“ → „Aus der Community“ und können sie präsentieren und kopieren, ohne deinen Namen. Notizen und alle Angaben zu Spielern bleiben bei dir. Es gelten die <a href="nutzungsbedingungen.html" target="_blank">Nutzungsbedingungen</a>.`;
  if (mine && mine.hidden) { el.innerHTML = `<p class="note warn">Die veröffentlichte Fassung wurde nach einer Meldung ausgeblendet. <button class="tr-link" data-cpl="withdraw">Zurückziehen</button></p>`; return; }
  el.innerHTML = mine
    ? `<p class="note">Für alle veröffentlicht als Version ${mine.version}, ${esc(ago(mine.updated))}. ${same ? 'Seitdem unverändert.' : 'Die Playlist hat sich seitdem geändert.'}
        ${same ? '' : '<button class="btn small" data-cpl="publish">Neue Version veröffentlichen</button>'} <button class="btn small quiet" data-cpl="withdraw">Zurückziehen</button>
        <a href="szenen.html?cpl=${esc(mine.id)}">So sehen es andere</a></p>`
    : `<details class="pl-comm-box"><summary>Für alle veröffentlichen</summary><p class="note">${info}</p>
        <button class="btn small" data-cpl="publish">Für alle veröffentlichen</button></details>`;
}
async function refreshMyComm() {
  const pl = view.playlist;
  view.loggedIn = !!(await cloudUser());
  if (!pl || view.plTeam || view.plCommunity || !view.loggedIn) { view.myComm = undefined; renderPlCommunity(); return; }
  try { view.myComm = await fetchMyCommunityPlaylist(pl.id); } catch (e) { view.myComm = undefined; }
  renderPlCommunity();
}
$('#plCommunity').addEventListener('click', async e => {
  const b = e.target.closest('[data-cpl]'), pl = view.playlist;
  if (!b || !pl) return;
  b.disabled = true;
  try {
    if (b.dataset.cpl === 'publish') {
      const r = await publishCommunityPlaylist(pl);
      showToast(`„${pl.name}“ ist für alle veröffentlicht (Version ${r.version}), ohne Notizen und Spieler.`);
    } else {
      if (!confirm('Die veröffentlichte Fassung löschen? Deine eigene Playlist bleibt.')) { b.disabled = false; return; }
      await withdrawCommunityPlaylist(pl.id);
      showToast('Veröffentlichung zurückgezogen.');
    }
  } catch (err) { showToast(`Das hat nicht geklappt: ${err.message}`); }
  refreshMyComm();
});
async function openCommunityPlaylist(id) {
  let r = null;
  try { r = /^\d{1,12}$/.test(id) ? await fetchCommunityPlaylist(id) : null; } catch (e) { showError(e.message); return false; }
  const data = r && cleanPlaylist(r.data);
  if (!data) { showError('Diese Community-Playlist gibt es nicht (mehr).'); view.tab = 'playlists'; return false; }
  view.playlist = data;
  view.plCommunity = { id: r.id, version: r.version, mine: r.mine };
  view.team = null;
  return true;
}

// Löschen mit Rückfrage; „Rückgängig“ legt sie wieder an
function removePlaylist(pl) {
  if (!pl || !confirm(`Playlist „${pl.name}“ mit ${pl.items.length} ${pl.items.length === 1 ? 'Szene' : 'Szenen'} löschen?`)) return false;
  deletePlaylist(pl.id);
  return true;
}

// ===== An Playlist anhängen =====
let addList = [];
function openAddDialog() {
  const list = filtered();
  addList = view.picked.size ? list.filter(s => view.picked.has(sceneKey(s))) : list;
  if (!addList.length) { showToast('Wähl zuerst Szenen aus.'); return; }
  const all = listPlaylists();
  $('#plWhat').textContent = `${addList.length} ${addList.length === 1 ? 'Szene' : 'Szenen'}${view.picked.size ? ' (angekreuzt)' : ' (alle der Liste)'} aus Sicht von „${view.team}“. Szenen, die schon in der Playlist sind, kommen nicht doppelt.`;
  const last = all[0];
  $('#plChoices').innerHTML = all.map(pl => `<label><input type="radio" name="pl" value="${esc(pl.id)}" ${pl === last ? 'checked' : ''}> ${esc(pl.name)} <span class="note">${esc(plMeta(pl))}</span></label>`).join('');
  $('#plNewRadio').checked = !all.length;
  const cats = [...view.filter].map(catLabel).join(', ');
  $('#plNewName').value = [view.team, cats].filter(Boolean).join(' · ').slice(0, 80);
  $('#plDialog').showModal();
  if (!all.length) $('#plNewName').select();
}
function addToPlaylist() {
  const id = (new FormData($('#plForm')).get('pl') || '').toString();
  let pl = id ? getPlaylist(id) : createPlaylist($('#plNewName').value || view.team);
  if (!pl) { showToast('Diese Playlist gibt es nicht mehr.'); return; }
  const r = addScenes(pl, addList, view.team);
  if (r.added || !id) { try { savePlaylist(r.playlist); } catch (e) { showToast(e.message); return; } }
  view.picked.clear();
  const parts = [`${r.added} ${r.added === 1 ? 'Szene' : 'Szenen'} an „${r.playlist.name}“ angehängt`];
  if (r.skipped) parts.push(`${r.skipped} ${r.skipped === 1 ? 'war' : 'waren'} schon drin`);
  if (r.full) parts.push(`${r.full} passten nicht mehr hinein (höchstens 300)`);
  showToast(`${parts.join(', ')}.`, { href: plUrl(r.playlist.id), text: 'Playlist öffnen' });
  render();
}
$('#plForm').addEventListener('submit', e => { e.preventDefault(); $('#plDialog').close(); addToPlaylist(); });
$('#plForm').addEventListener('click', e => { if (e.target.closest('[data-pl-cancel]')) $('#plDialog').close(); });
$('#plNewName').addEventListener('focus', () => { $('#plNewRadio').checked = true; });
$('#addToPlBtn').addEventListener('click', openAddDialog);
$('#pickAllBtn').addEventListener('click', () => {
  if (view.picked.size) view.picked.clear(); else filtered().forEach(s => view.picked.add(sceneKey(s)));
  render();
});
$('#sceneList').addEventListener('change', e => {
  const c = e.target.closest('[data-pick]');
  if (!c) return;
  if (c.checked) view.picked.add(c.dataset.pick); else view.picked.delete(c.dataset.pick);
  render();
});

// ===== Bearbeiten in der Playlist-Ansicht =====
$('#sceneList').addEventListener('click', e => {
  if (!view.playlist) return;
  const b = e.target.closest('[data-move],[data-remove],[data-shift],[data-note],[data-note-done]');
  if (!b) return;
  const pl = view.playlist;
  if (b.dataset.move) { const [dir, id] = b.dataset.move.split(':'); changePlaylist(moveItem(pl, id, Number(dir))); }
  else if (b.dataset.remove) {
    const id = b.dataset.remove, i = pl.items.findIndex(x => x.id === id), it = pl.items[i];
    if (view.current === id) view.current = null;
    changePlaylist(removeItem(pl, id));
    showToast(`„${it.code}“ entfernt.`);
    const t = $('#toast'), undo = document.createElement('button');
    undo.className = 'linkbtn'; undo.textContent = 'Rückgängig';
    undo.addEventListener('click', () => {
      const cur = view.playlist; if (!cur || cur.id !== pl.id) return;
      const items = cur.items.slice(); items.splice(Math.min(i, items.length), 0, it);
      changePlaylist({ ...cur, items, updated: new Date().toISOString() });
    });
    t.append(' ', undo);
  } else if (b.dataset.shift) {
    const [which, sec, id] = b.dataset.shift.split(':');
    changePlaylist(shiftItem(pl, id, which, Number(sec)));
    const it = view.playlist.items.find(x => x.id === id);
    if (it && view.current === id) out.seek(which === 'start' ? it.s : Math.max(it.s, it.e - 3)); // gleich zeigen, wo die Szene jetzt beginnt bzw. endet
  } else if (b.dataset.note) { view.editNote = b.dataset.note; render(); }
  else if (b.dataset.noteDone) saveNote(b.dataset.noteDone);
});
function saveNote(id) {
  const inp = document.querySelector(`[data-note-input="${CSS.escape(id)}"]`);
  view.editNote = null;
  if (inp) changePlaylist(setNote(view.playlist, id, inp.value));
  render();
}
$('#sceneList').addEventListener('keydown', e => {
  const inp = e.target.closest('[data-note-input]');
  if (!inp) return;
  if (e.key === 'Enter') { e.preventDefault(); saveNote(inp.dataset.noteInput); }
  else if (e.key === 'Escape') { e.preventDefault(); view.editNote = null; render(); }
});
$('#plName').addEventListener('change', e => {
  if (!view.playlist) return;
  const next = rename(view.playlist, e.target.value);
  if (next === view.playlist) e.target.value = view.playlist.name; else changePlaylist(next);
});
$('#plName').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
$('#plVis').addEventListener('change', async e => {
  const pl = view.playlist; if (!pl || view.plTeam) return;
  const teamId = e.target.value ? Number(e.target.value) : null;
  e.target.disabled = true;
  try {
    await setPlaylistTeam(pl.id, teamId);
    showToast(teamId ? `„${pl.name}“ ist jetzt für das Team „${teamName(teamId)}“ sichtbar. Trainer des Teams können sie bearbeiten.` : `„${pl.name}“ ist jetzt nur für dich sichtbar.`);
  } catch (err) { showToast(`Das hat nicht geklappt: ${err.message}`); }
  e.target.disabled = false;
  renderPlaylistHead();
});
$('#plCopy').addEventListener('click', () => {
  const src = view.playlist; if (!src) return;
  const copy = { ...createPlaylist(`${src.name} (Kopie)`), items: src.items.map(x => ({ ...x })) };
  try { savePlaylist(copy); } catch (e) { showToast(e.message); return; }
  location.href = plUrl(copy.id);
});
$('#plDelete').addEventListener('click', () => { if (removePlaylist(view.playlist)) location.href = 'szenen.html'; });
$('#playlistList').addEventListener('click', e => {
  const b = e.target.closest('[data-pl-del]');
  if (b && removePlaylist(getPlaylist(b.dataset.plDel))) render();
});

// Playlist öffnen (?playlist=…): keine Liga, kein Team, keine Spiele laden
async function openTeamPlaylist(id, von) {
  let r = null;
  try { r = ID_RE.test(id) && /^\d{1,9}$/.test(von) ? await fetchTeamPlaylist(von, id) : null; } catch (e) { showError(e.message); return false; }
  if (!r || !r.data) { showError('Diese Playlist ist für dich nicht (mehr) freigegeben. Bist du angemeldet und noch im Team?'); view.tab = 'playlists'; return false; }
  view.playlist = r.data;
  view.plTeam = { von: r.von, von_rolle: r.von_rolle, rev: r.rev, team_id: r.team_id, team_name: r.team_name, can_edit: r.can_edit };
  view.team = null;
  return true;
}
function openPlaylist(id) {
  const pl = ID_RE.test(id) ? getPlaylist(id) : null;
  if (!pl) { showError('Diese Playlist gibt es in diesem Browser nicht. Angemeldet erscheint sie nach dem Abgleich mit deinem Account.'); view.tab = 'playlists'; return false; }
  view.playlist = pl;
  view.team = null;
  $('#loadNote').textContent = '';
  return true;
}
// Nach einem Abgleich mit dem Account: Liste bzw. geöffnete Playlist neu holen
onPlaylistsChanged(() => {
  if (view.playlist && !view.plTeam) {
    const fresh = getPlaylist(view.playlist.id);
    if (!fresh) { showToast('Diese Playlist wurde auf einem anderen Gerät gelöscht.'); }
    else view.playlist = fresh;
  }
  render();
});
async function syncPlaylistsNow() {
  try {
    const [r, tp, teams] = await Promise.all([syncPlaylists(), fetchTeamPlaylists().catch(() => null), fetchMyTeams().catch(() => null)]);
    view.teamPls = tp; view.myTeams = teams;
    plStore = r ? 'In diesem Browser gespeichert und mit deinem Account abgeglichen.' : 'In diesem Browser gespeichert. Angemeldet erscheinen deine Playlisten auf allen Geräten.';
    if (r && r.errors) plStore += ' Ein Teil ließ sich gerade nicht abgleichen.';
  } catch (e) { plStore = 'In diesem Browser gespeichert. Der Abgleich mit dem Account klappt gerade nicht.'; }
  if (!view.playlist) renderPlaylists(); else renderPlaylistHead();
  refreshMyComm();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncPlaylistsNow(); });

// ===== Bedienung =====
async function shareScene(s) {
  const url = sceneUrl(new URL('./', location.href).toString(), { game: s.gameId, video: s.video, t: s.start, event: s.eventId ?? null });
  const text = `${s.code} · ${date(s.date)} ${s.home ? 'gegen' : 'bei'} ${s.opp}`;
  if (canShareNative()) { try { await navigator.share({ title: text, url }); } catch (e) { /* abgebrochen */ } return; }
  try { await navigator.clipboard.writeText(url); showToast(`Link zur Szene kopiert: ${text}`); }
  catch (e) { window.prompt('Link zur Szene', url); }
}

$('#leagueSelect').addEventListener('change', e => { if (view.sharedTeam) leaveSharedTeam(); view.games = []; view.scenes = []; render(); if (e.target.value) loadSchedule(e.target.value); savePrefs(); });
$('#teamSelect').addEventListener('change', e => { if (!e.target.value) return; if (view.single) selectSingleTeam(e.target.value); else loadTeam(e.target.value); });
$('#teamForm').addEventListener('submit', e => e.preventDefault());
// Ein geteilter Link auf dieselbe Seite ändert nur den Teil hinter #: neu laden, damit er gilt
window.addEventListener('hashchange', () => { if (location.hash.startsWith(SHARE_PREFIX)) location.reload(); });
$('#shareSelBtn').addEventListener('click', () => shareSelection().catch(e => showToast(`Teilen hat nicht geklappt: ${e.message}`)));

document.querySelectorAll('[data-stab]').forEach(b => b.addEventListener('click', () => { view.tab = b.dataset.stab; render(); }));
$('#filters').addEventListener('click', e => {
  const b = e.target.closest('[data-cat]'), v = e.target.closest('[data-vc]');
  if (b) { const k = b.dataset.cat; view.filter.has(k) ? view.filter.delete(k) : view.filter.add(k); }
  else if (v) { const k = v.dataset.vc; view.vfilter.has(k) ? view.vfilter.delete(k) : view.vfilter.add(k); }
  else if (e.target.closest('[data-clear]')) { view.filter.clear(); view.vfilter.clear(); }
  else return;
  view.playAll = false;
  savePrefs(); updateUrl(); render();
});
$('#playerFilter').addEventListener('change', e => {
  if (e.target.id !== 'playerSelect') return;
  view.player = e.target.value || null;
  view.playAll = false;
  updateUrl(); render();
});
$('#playerFilter').addEventListener('click', e => {
  const b = e.target.closest('[data-role]'); if (!b) return;
  const k = b.dataset.role; view.roles.has(k) ? view.roles.delete(k) : view.roles.add(k);
  view.playAll = false;
  updateUrl(); render();
});
$('#sceneList').addEventListener('click', e => {
  const p = e.target.closest('[data-play]');
  if (p) { play(Number(p.dataset.play)); return; }
  const l = e.target.closest('[data-link]');
  if (l) shareScene(filtered()[Number(l.dataset.link)]);
});
$('#gameFilter').addEventListener('click', e => {
  const b = e.target.closest('[data-gfilter]'); if (!b) return;
  view.gameFilter = b.dataset.gfilter; renderGames();
});
$('#playAllBtn').addEventListener('click', () => {
  view.playAll = !view.playAll;
  if (view.playAll) {
    const list = filtered(), i = list.findIndex(s => sceneKey(s) === view.current);
    play(i >= 0 ? i : 0);
  } else { out.pause(); renderNow(); }
});
$('#prevBtn').addEventListener('click', () => step(-1));
$('#loopBtn').addEventListener('click', () => { view.loop = !view.loop; renderNow(); });
// Zufällig: beim Einschalten neu mischen, die laufende Szene bleibt Nummer 1; beim Ausschalten wieder nach Datum
$('#shuffleBtn').addEventListener('click', () => {
  view.shuffle = !view.shuffle;
  if (view.shuffle) reshuffle(view.current);
  render();
});
// Spulen und Abspieltempo
document.querySelectorAll('[data-seek]').forEach(b => b.addEventListener('click', () => out.seek(out.now() + Number(b.dataset.seek))));
const RATES = [0.5, 1, 1.5, 2];
function setRate(r) {
  view.rate = r; out.setRate(r);
  document.querySelectorAll('[data-rate]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.rate) === r)));
}
document.querySelectorAll('[data-rate]').forEach(b => b.addEventListener('click', () => setRate(Number(b.dataset.rate))));
$('#nextBtn').addEventListener('click', () => step(1));
document.addEventListener('keydown', e => {
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if (view.present && drawKey(e)) { e.preventDefault(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (view.present) {
    // Präsenter-Fernbedienungen senden Bild ab/auf, Pfeiltasten und B bzw. Punkt
    const map = { arrowright: 'next', pagedown: 'next', n: 'next', arrowleft: 'prev', pageup: 'prev', p: 'prev', r: 'again', b: 'black', '.': 'black', e: 'overlay', k: 'toggle', ' ': 'toggle', y: 'yt', d: 'draw' };
    if (map[k]) { e.preventDefault(); presentAction(map[k]); return; }
    if (k === 'escape') { exitPresent(); return; }
  } else if (k === 'f') { enterPresent('here'); return; }
  if (k === 'k' || k === ' ') { e.preventDefault(); out.togglePlay(); }
  else if (k === 'n') step(1);
  else if (k === 'p') step(-1);
  else if (k === 'j' || k === 'l') out.seek(out.now() + (k === 'j' ? -5 : 5));
  else if (e.key === '-' || e.key === '+') {
    const i = RATES.indexOf(view.rate), next = RATES[Math.min(RATES.length - 1, Math.max(0, i + (e.key === '+' ? 1 : -1)))];
    if (next !== view.rate) setRate(next);
  }
});

// ===== Start: ?liga=…&team=…&filter=… hat Vorrang vor der letzten Wahl =====
async function init() {
  const params = new URLSearchParams(location.search), prefs = readPrefs();
  const filter = params.get('filter') ?? (Array.isArray(prefs.filter) ? prefs.filter.join(',') : null);
  if (filter != null) view.filter = new Set(filter.split(',').filter(Boolean));
  const pid = params.get('spieler');
  if (pid && /^n?\d{1,9}$/.test(pid)) view.player = pid;
  const roles = (params.get('rolle') || '').split(',').filter(r => PERSON_ROLES.some(([k]) => k === r));
  if (roles.length) view.roles = new Set(roles);
  const tb = (params.get('tb') || '').split(',').filter(x => /^[a-z_]+(\.[a-z0-9_]+)+$/.test(x));
  if (tb.length) view.vfilter = new Set(tb.map(x => `fb:${x}`));
  // Torbeschreibung braucht das Vokabular, bevor die Szenen gesammelt werden.
  // Angemeldet zugleich die eigenen Stände mit dem Account abgleichen (höchstens ein paar Sekunden warten)
  const cloud = Promise.race([syncAll().catch(() => null), new Promise(ok => setTimeout(ok, 5000))]);
  try { setVocabulary(await loadVocabulary()); } catch (e) { /* ohne Vokabular kein Filter nach Torbeschreibung */ }
  await cloud;
  // Playlist: kommt aus diesem Browser (vorher mit dem Account abgeglichen)
  const plId = params.get('playlist');
  if (plId) {
    await Promise.race([syncPlaylistsNow(), new Promise(ok => setTimeout(ok, 4000))]);
    const von = params.get('von');
    if (von ? await openTeamPlaylist(plId, von) : openPlaylist(plId)) { render(); refreshMyComm(); return; }
  } else if (params.get('cpl')) {
    syncPlaylistsNow();
    if (await openCommunityPlaylist(params.get('cpl'))) { render(); return; }
  } else syncPlaylistsNow();
  loadCommunityPlaylists();
  if (params.get('reiter') === 'playlisten') view.tab = 'playlists';
  // Einzelspiel aus der Spielansicht bzw. einem Teilen-Link
  const single = params.get('spiel');
  if (single && /^\d{1,9}$/.test(single)) {
    const vid = params.get('video');
    let shared = null;
    if (location.hash.startsWith(SHARE_PREFIX)) {
      try { shared = await decodeShare(location.hash.slice(SHARE_PREFIX.length)); }
      catch (e) { showError(`Der geteilte Link lässt sich nicht öffnen: ${e.message}`); return; }
    }
    const gt = (params.get('geteilt') || '').match(/^(\d{1,9})\.(\d{1,9})$/);
    await loadSingle(Number(single), vid && /^[\w-]{11}$/.test(vid) ? vid : null, shared, params.get('team'), gt ? { team: Number(gt[1]), von: Number(gt[2]) } : null);
    return;
  }
  // Teilen-Link eines Teams: Liga und Team aus dem Link
  if (location.hash.startsWith(SHARE_PREFIX)) {
    try {
      const p = await decodeShare(location.hash.slice(SHARE_PREFIX.length));
      if (!isTeamPayload(p)) throw new Error('Der Link gehört zu keinem Team.');
      view.sharedTeam = p;
    } catch (e) { showError(`Der geteilte Link lässt sich nicht öffnen: ${e.message}`); history.replaceState(null, '', location.pathname + location.search); }
  }
  showSharedNote();
  await loadLeagues();
  const st = view.sharedTeam;
  const league = (st && st.liga) || params.get('liga') || prefs.league;
  const team = (st && st.team) || params.get('team') || prefs.team || null;
  if (league && /^\d{1,9}$/.test(league)) {
    if (![...$('#leagueSelect').options].some(o => o.value === league)) $('#leagueSelect').insertAdjacentHTML('beforeend', `<option value="${esc(league)}">Liga ${esc(league)}</option>`);
    $('#leagueSelect').value = league;
    loadSchedule(league, team);
  }
  render();
}
init();
