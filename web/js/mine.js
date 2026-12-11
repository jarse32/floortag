// ===== Seite „Mein FloorTag“ (mein.html) =====
// Sammelt, was sonst verstreut liegt: oben „Griffbereit“ (alles mit Stern, favstore.js), darunter je Team ein Block
// mit Playlisten, freigegebenen Spielen und Syncs des Teams (nur angemeldet), zuletzt „Nur für mich“ (private
// Playlisten, zuletzt bearbeitete Spiele). Liest nur vorhandene Schnittstellen; neu sind nur die Sterne.
import { esc } from './format.js';
import { cloudUser, fetchSharedList } from './cloud.js';
import { listPlaylists, syncPlaylists, onPlaylistsChanged, teamOf, fetchTeamPlaylists, savePlaylist } from './playliststore.js';
import { listFavs, favButton, onFavsChanged, syncFavs } from './favstore.js';
import { KIND_LABEL, favPlaylist, favTeamPlaylist, favGame, favsToPlaylist } from './favorites.js';
import { gameUrl } from './scenelink.js';
import { progressChips, localMeta } from './badges.js';

const body = document.getElementById('mineBody');
const ROLE = { trainer: 'Trainer', member: 'Mitglied' };
const FILTERS = [['all', 'Alle'], ['pl', 'Playlisten'], ['game', 'Spiele'], ['scene', 'Szenen']];
const RECENT_MAX = 6;
const dateDe = d => (/^\d{4}-\d\d-\d\d/.test(d || '') ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '');
const plUrl = (id, von = null) => `szenen.html?playlist=${encodeURIComponent(id)}${von != null ? `&von=${encodeURIComponent(von)}` : ''}`;
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const view = { user: undefined, teams: null, teamPls: [], shared: [], filter: 'all', note: '', loading: true };

// Stand eines Spiel-Sterns aus dem eigenen Stand im Browser (Schlüssel game:<Spiel>:<Video>)
function gameChips(f) {
  if (f.t !== 'game') return '';
  const [, g, v] = f.k.split(':');
  const m = localMeta(g, v === 'ohne-video' ? 'ohne-video' : v);
  return m && m.progress ? progressChips(m.progress) : '';
}

// ===== Griffbereit =====
const kindOf = f => (f.t === 'tpl' || f.t === 'cpl' ? 'pl' : f.t);
function favsHtml() {
  const all = listFavs();
  const n = k => all.filter(f => k === 'all' || kindOf(f) === k).length;
  const shown = all.filter(f => view.filter === 'all' || kindOf(f) === view.filter);
  const scenes = all.filter(f => f.t === 'scene').length;
  const chips = all.length ? `<div class="segbtns ov-filter" role="group" aria-label="Sterne filtern">${FILTERS.map(([k, l]) =>
    `<button data-filter="${k}" aria-pressed="${view.filter === k}">${l} (${n(k)})</button>`).join('')}</div>` : '';
  const list = shown.length ? `<ul class="mine-list">${shown.map(f => `<li>${favButton(f)}
      <span class="mine-text"><a href="${esc(f.href)}">${esc(f.title)}</a> <span class="mine-kind">${KIND_LABEL[f.t]}</span>${gameChips(f)}
      ${f.sub ? `<span class="note">${esc(f.sub)}</span>` : ''}</span></li>`).join('')}</ul>`
    : `<p class="ov-empty">${all.length ? 'Nichts in dieser Auswahl.' : 'Noch nichts mit Stern. Tipp in den Szenen, bei Playlisten oder bei deinen Spielen auf ☆, dann liegt es hier griffbereit, z. B. für die nächste Videobesprechung.'}</p>`;
  return `<section class="team-card mine-favs">
    <div class="team-head"><h2>Griffbereit</h2><span class="note">${count(all.length, 'Stern', 'Sterne')}</span></div>
    ${chips}${list}
    ${scenes ? `<div class="acc-actions"><button class="btn small" data-act="favs-playlist">${count(scenes, 'Szene', 'Szenen')} als Playlist anlegen</button>
      <span class="note">Für die Besprechung: in der Playlist sortieren, Notizen schreiben, präsentieren.</span></div>` : ''}
    ${view.user === null ? '<p class="note">Ohne Anmeldung liegen deine Sterne nur in diesem Browser.</p>' : ''}
    ${view.note ? `<p class="note warn" role="status">${esc(view.note)}</p>` : ''}
  </section>`;
}

// ===== Teams =====
const li = (fav, extra = '') => `<li>${favButton(fav, { small: true })}<span class="mine-text"><a href="${esc(fav.href)}">${esc(fav.title)}</a>
  ${extra || (fav.sub ? `<span class="note">${esc(fav.sub)}</span>` : '')}</span></li>`;
const listOr = (items, empty) => (items.length ? `<ul class="mine-list compact">${items.join('')}</ul>` : `<p class="note">${empty}</p>`);

function teamHtml(t) {
  const own = listPlaylists().filter(pl => (teamOf(pl.id) || {}).id === t.id).map(pl => li(favPlaylist(pl), `<span class="note">${count(pl.items.length, 'Szene', 'Szenen')} · von dir</span>`));
  const others = view.teamPls.filter(p => p.team_id === t.id).map(p => li(favTeamPlaylist(p),
    `<span class="note">${count(p.items, 'Szene', 'Szenen')} · von einem ${ROLE[p.von_rolle] || 'Mitglied'}${p.can_edit ? '' : ' · nur lesen'}</span>`));
  const shared = view.shared.filter(s => s.team_id === t.id).map(s => {
    const m = s.meta || {}, p = m.progress || {};
    const href = s.mine ? gameUrl(s.game_id, s.video_id) : `szenen.html?spiel=${s.game_id}&video=${encodeURIComponent(s.video_id)}&geteilt=${t.id}.${s.von}`;
    const fav = favGame({ gameId: s.game_id, video: s.video_id, home: m.home, guest: m.guest, date: m.date, result: m.result, league: m.league }, href);
    return li(fav, `${p.stage != null ? progressChips(p) : ''}<span class="note">${[dateDe(m.date), m.result,
      s.mine ? 'von dir' : s.von_rolle === 'trainer' ? 'vom Trainer' : 'von einem Mitglied'].filter(Boolean).map(esc).join(' · ')}</span>`);
  });
  const syncs = (t.syncs || []).map(s => li(favGame({ gameId: s.game_id, video: s.video_id, home: s.home, guest: s.guest, date: s.date, result: s.result }),
    `${progressChips((localMeta(s.game_id, s.video_id) || {}).progress, { published: true })}<span class="note">${[dateDe(s.date), s.result, `Version ${s.version}`].filter(Boolean).map(esc).join(' · ')}</span>`));
  return `<section class="team-card">
    <div class="team-head"><h2>${esc(t.name)}</h2><span class="team-role">${ROLE[t.role]}</span>
      <span class="note">${count(t.members_count, 'Mitglied', 'Mitglieder')}</span></div>
    <h3>Playlisten</h3>${listOr([...others, ...own], 'Noch keine. In einer eigenen Playlist stellst du unter „Sichtbar für“ das Team ein.')}
    <h3>Geteilte Spiele</h3>${listOr(shared, 'Noch keine. Im Spiel unter „Im Team teilen“ gibst du deinen Stand mit Tags für das Team frei.')}
    <h3>Syncs des Teams</h3>${listOr(syncs, 'Noch keine. Im Spiel unter „Veröffentlichen“ gibst du einen Sync dem Team.')}
    <div class="acc-actions"><a class="btn small ghost" href="szenen.html">Szenen ansehen</a><a class="btn small ghost" href="team.html">Team verwalten</a></div>
  </section>`;
}
function teamsHtml() {
  if (!view.user) return '';
  if (view.teams === null) return `<section class="team-card"><p class="note">${view.loading ? 'Deine Teams werden geladen …' : 'Deine Teams lassen sich gerade nicht laden.'}</p></section>`;
  if (!view.teams.length) return `<section class="team-card"><h2>Teams</h2><p>Du bist noch in keinem Team. Unter <a href="team.html">Deine Teams</a> legst du eins an; Mitglieder lädst du mit einem Link ein.</p></section>`;
  return view.teams.map(teamHtml).join('');
}

// ===== Nur für mich =====
function recentGames() {
  const out = [];
  for (let i = 0; i < localStorage.length; i++) {
    const m = (localStorage.key(i) || '').match(/^floortag-meta:(\d+):(.+)$/);
    if (!m) continue;
    try { const meta = JSON.parse(localStorage.getItem(m[0])); if (meta) out.push({ gameId: Number(m[1]), video: m[2], ...meta }); } catch (e) { /* kaputt: weglassen */ }
  }
  return out.sort((a, b) => (b.updated || '').localeCompare(a.updated || '')).slice(0, RECENT_MAX);
}
function privateHtml() {
  const pls = listPlaylists().filter(pl => !teamOf(pl.id)).map(pl => li(favPlaylist(pl)));
  const games = recentGames().map(g => li(favGame(g), `${progressChips(g.progress)}<span class="note">${[dateDe(g.date), g.result].filter(Boolean).map(esc).join(' · ')}</span>`));
  return `<section class="team-card">
    <div class="team-head"><h2>Nur für mich</h2></div>
    <h3>Playlisten</h3>${listOr(pls, 'Keine privaten Playlisten. Auf der Seite „Szenen“ kreuzt du Szenen an und hängst sie an eine Playlist.')}
    <h3>Zuletzt bearbeitet</h3>${listOr(games, 'Noch keine Spiele in diesem Browser.')}
    <div class="acc-actions"><a class="btn small ghost" href="uebersicht.html">Alle Spiele in der Übersicht</a><a class="btn small ghost" href="szenen.html?reiter=playlisten">Alle Playlisten</a></div>
  </section>`;
}

function render() {
  if (view.user === undefined) return;
  body.innerHTML = `<h1>Mein FloorTag</h1>${favsHtml()}${teamsHtml()}${privateHtml()}`;
}

body.addEventListener('click', e => {
  const f = e.target.closest('[data-filter]');
  if (f) { view.filter = f.dataset.filter; render(); return; }
  if (e.target.closest('[data-act="favs-playlist"]')) {
    const pl = favsToPlaylist(listFavs(), `Griffbereit ${dateDe(new Date().toISOString())}`);
    try { savePlaylist(pl); } catch (err) { view.note = err.message; render(); return; }
    location.href = plUrl(pl.id);
  }
});

async function loadTeams() {
  const r = await fetch('api/teams.php', { credentials: 'same-origin', cache: 'no-store' });
  if (!r.ok) throw new Error(`Fehler ${r.status}`);
  view.teams = (await r.json()).teams || [];
}

async function init() {
  view.user = await cloudUser();
  render();
  onFavsChanged(render);
  onPlaylistsChanged(render);
  if (!view.user) return;
  await Promise.allSettled([
    loadTeams(),
    fetchTeamPlaylists().then(x => { view.teamPls = x || []; }),
    fetchSharedList().then(x => { view.shared = x || []; }),
    syncPlaylists(),
    syncFavs()
  ]);
  view.loading = false;
  render();
}
init();
