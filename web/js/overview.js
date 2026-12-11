// ===== Übersicht: deine Spiele nach Stufen und Spielplan einer Liga =====
// Datenquelle für „Deine Spiele“ ist der Speicher dieses Browsers (floortag:…, floortag-tags:…, floortag-meta:…).
// Mit dem Backend (Etappe 4) kommen hier die gemeinsamen Stände dazu; die Stufen-Logik bleibt gleich.
import { state, ui } from './state.js';
import { prepareGame } from './game.js';
import { restore, saveMeta, metaKey } from './storage.js';
import { STAGES } from './progress.js';
import { esc, ago } from './format.js';
import { fetchIndex, getToken, tokenVideos, claimPlan, fetchAccess, assignSync } from './publish.js';
import { gameUrl } from './scenelink.js';
import { loadVocabulary } from './vocab.js';
import { setVocabulary, getVocabulary, setAnswer, setRaw, clearDescription, label as vlabel, PROFILES } from './goaldesc.js';
import { loadOwnGame, goalRows, filterRows, nextOpenRow } from './goallist.js';
import { goalDescHtml } from './render.js';
import { saveTags } from './storage.js';
import { findEvent } from './game.js';
import { goalSituations } from './stats.js';
import { hasConsent, giveConsent } from './consent.js';
import { installTooltips } from './tooltip.js';
import * as yt from './player.js';
import { groupByDay, defaultDay, dayRange } from './schedule.js';
import { buildBackup, readBackup, planImport, importSummary } from './backup.js';
import { syncAll, cloudUser, removeEverywhere, schedulePush, fetchSharedList } from './cloud.js';
import { readOwnTags } from './storage.js';
import { mountTeamShare } from './teamsharepanel.js';
import { mountCommunity } from './communitypanel.js';
import { fetchAllMyCommunity } from './communitystore.js';
import { onLocalChange } from './storage.js';
import { favButton } from './favstore.js';
import { favGame } from './favorites.js';

const $ = s => document.querySelector(s);
const view = { shares: new Map(), shareOpen: null, syncIndex: null, tab: 'mine', filter: 'all', league: null, day: null, leagueData: null, leagues: [], published: new Map(), recent: null, recentFilter: 'all' };
// Reiter „Tore“: Spiele mit Daten, Zeilen aller Tore, offenes und laufendes Tor
const gl = { loading: null, games: [], rows: [], loaded: null, open: null, current: null, onlyOpen: true, team: '', which: 'all', pending: null };

// ===== Gespeicherte Spiele =====
function storedGames() {
  const found = new Map();
  for (let i = 0; i < localStorage.length; i++) {
    const m = (localStorage.key(i) || '').match(/^floortag(?:-tags|-meta)?:(\d+):(.+)$/);
    if (m) found.set(`${m[1]}:${m[2]}`, { gameId: Number(m[1]), video: m[2] });
  }
  return [...found.values()].map(g => {
    let meta = null;
    try { meta = JSON.parse(localStorage.getItem(metaKey(g.gameId, g.video)) || 'null'); } catch (e) { /* kaputt: neu berechnen */ }
    return { ...g, meta };
  });
}

// Ältere Stände ohne Eckdaten einmal nachberechnen (Spiel über den Proxy laden, Fortschritt speichern)
async function fillMissingMeta(games) {
  let changed = false;
  for (const g of games.filter(x => !x.meta)) {
    try {
      const res = await fetch(`api/game.php?id=${g.gameId}`);
      if (!res.ok) continue;
      prepareGame(await res.json());
      state.videoId = g.video === 'ohne-video' ? null : g.video;
      state.sharedView = false;
      restore();
      saveMeta();
      changed = true;
    } catch (e) { /* Spiel bleibt ohne Eckdaten, erscheint mit Hinweis */ }
  }
  return changed;
}

function removeGame(g) {
  for (const prefix of ['floortag', 'floortag-tags', 'floortag-meta']) {
    try { localStorage.removeItem(`${prefix}:${g.gameId}:${g.video}`); } catch (e) { /* ignorieren */ }
  }
  removeEverywhere(g.gameId, g.video).catch(() => { /* holt der nächste Abgleich nach */ });
}

// ===== Abgleich mit dem Account (cloud.js) =====
// Angemeldet: beim Öffnen alle Stände abgleichen, danach neu zeichnen, wenn etwas von anderen Geräten kam
async function syncWithAccount() {
  const el = $('#cloudStatus');
  let r;
  try { r = await syncAll(); }
  catch (e) { el.hidden = false; el.classList.add('warn'); el.textContent = 'Der Abgleich mit deinem Account klappt gerade nicht. Der Stand in diesem Browser bleibt erhalten.'; return false; }
  if (!r) return false;
  const parts = [];
  if (r.changedLocal) parts.push(`${r.changedLocal} ${r.changedLocal === 1 ? 'Spiel' : 'Spiele'} von deinen anderen Geräten übernommen`);
  if (r.pushed) parts.push(`${r.pushed} hochgeladen`);
  if (r.deletedLocal) parts.push(`${r.deletedLocal} auf einem anderen Gerät gelöscht und hier entfernt`);
  if (r.removed) parts.push(`${r.removed} auch am Account gelöscht`);
  el.hidden = false;
  el.textContent = `Mit deinem Account abgeglichen${parts.length ? `: ${parts.join(', ')}` : ''}.${r.errors ? ` ${r.errors} ${r.errors === 1 ? 'Spiel ließ' : 'Spiele ließen'} sich gerade nicht abgleichen.` : ''}`;
  return r.changedLocal > 0 || r.deletedLocal > 0;
}

// ===== Veröffentlichte Syncs dem Account zuordnen =====
// Für alle Videos mit Bearbeitungsschlüssel in diesem Browser fragt die Seite den Eigentümer ab (action: access).
// Angeboten werden nur Syncs ohne Eigentümer (claimPlan); Team-Syncs und fremde bleiben unangetastet.
const claim = { plan: null, names: new Map(), busy: false, done: null };
async function loadClaim() {
  const videos = tokenVideos();
  if (!cloudOn || !videos.length) return;
  const list = [];
  for (const video of videos) {
    let access = null;
    try { access = await fetchAccess(video); } catch (e) { /* zählt als nicht erreichbar */ }
    list.push({ video, access });
  }
  try {
    for (const [video, e] of Object.entries(await fetchIndex() || {})) {
      if (e.home && e.guest) claim.names.set(video, `${e.home} – ${e.guest}${e.date ? ` (${shortDate(e.date)})` : ''}`);
    }
  } catch (e) { /* ohne Namen: Video-ID */ }
  claim.plan = claimPlan(list);
  renderClaim();
}
function renderClaim() {
  const el = $('#claimSyncs'), p = claim.plan;
  if (!p || (!p.claim.length && !claim.done)) { el.hidden = true; return; }
  el.hidden = false;
  const name = v => esc(claim.names.get(v) || `Video ${v}`);
  const n = p.claim.length;
  const rest = [];
  if (p.team.length) rest.push(`${p.team.length} ${p.team.length === 1 ? 'gehört' : 'gehören'} einem Team (${[...new Set(p.team.map(t => `„${esc(t.name)}“`))].join(', ')}) und ${p.team.length === 1 ? 'bleibt' : 'bleiben'} dort`);
  if (p.other.length) rest.push(`${p.other.length} ${p.other.length === 1 ? 'gehört' : 'gehören'} einem anderen Account; das änderst du bei Bedarf im Spiel unter „Veröffentlichen“`);
  el.innerHTML = `${claim.done ? `<p class="note ts-on">${esc(claim.done)}</p>` : ''}
    ${n ? `<p class="note">In diesem Browser liegen Bearbeitungsschlüssel für ${n === 1 ? 'einen veröffentlichten Sync, der' : `${n} veröffentlichte Syncs, die`} noch niemandem ${n === 1 ? 'gehört' : 'gehören'}. Ordnest du ${n === 1 ? 'ihn' : 'sie'} deinem Account zu, bearbeitest du ${n === 1 ? 'ihn' : 'sie'} auf jedem Gerät, auf dem du angemeldet bist, auch ohne Schlüssel. Der Schlüssel bleibt gültig.</p>
      <details class="ov-claim-list"><summary>Welche Syncs?</summary><ul>${p.claim.map(v => `<li>${name(v)}</li>`).join('')}</ul></details>
      <div class="actions"><button class="btn small" data-claim ${claim.busy ? 'disabled' : ''}>${n === 1 ? 'Sync meinem Account zuordnen' : `Alle ${n} Syncs meinem Account zuordnen`}</button></div>` : ''}
    ${rest.length ? `<p class="note">Außerdem: ${rest.join('; ')}.</p>` : ''}`;
}
async function runClaim() {
  const p = claim.plan;
  if (!p || !p.claim.length || claim.busy) return;
  claim.busy = true; renderClaim();
  let ok = 0; const failed = [];
  for (const video of p.claim) {
    try { await assignSync(video, 'me'); ok++; } catch (e) { failed.push(video); }
  }
  claim.busy = false;
  claim.done = `${ok === 1 ? 'Ein Sync gehört' : `${ok} Syncs gehören`} jetzt deinem Account.${failed.length ? ` ${failed.length} ${failed.length === 1 ? 'ließ' : 'ließen'} sich gerade nicht zuordnen; versuch es später noch einmal.` : ''}`;
  p.mine.push(...p.claim.filter(v => !failed.includes(v)));
  p.claim = failed;
  renderClaim();
}

// ===== Sicherung aller Stände (Logik in backup.js) =====
// Einspielen schreibt die Schlüssel, merkt sich den Stand davor und lädt die Seite neu;
// geänderte Spiele bekommen dabei neue Eckdaten (fillMissingMeta). Der Bericht kommt über sessionStorage.
const IMPORT_KEY = 'floortag:import';
function localEntries() {
  const out = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k) out[k] = localStorage.getItem(k); }
  return out;
}
function downloadBackup() {
  const b = buildBackup(localEntries());
  if (!b.games) { showReport('<p>In diesem Browser gibt es noch keine Spiele zum Sichern.</p>'); return; }
  const blob = new Blob([JSON.stringify(b)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `floortag-sicherung-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  showReport(`<p>${b.games === 1 ? '1 Spiel' : `${b.games} Spiele`} gesichert. Spiel die Datei im anderen Browser in der Übersicht über „Sicherung einspielen“ ein.</p>`);
}
async function restoreBackup(file) {
  let items;
  try { items = readBackup(JSON.parse(await file.text())); } catch (e) { showReport(`<p>${esc(e.message || 'Die Datei lässt sich nicht lesen.')}</p>`); return; }
  const own = localEntries();
  const { writes, report } = planImport(own, items);
  if (!Object.keys(writes).length) { showReport(`<p>${esc(importSummary(report))}</p>`); return; }
  const before = {};
  try {
    for (const [k, v] of Object.entries(writes)) {
      before[k] = own[k] ?? null;
      if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v);
    }
  } catch (e) {
    // Speicher voll: Angefangenes zurücknehmen
    for (const [k, v] of Object.entries(before)) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (err) { /* ignorieren */ } }
    showReport('<p>Der Speicher dieses Browsers ist voll. Es wurde nichts eingespielt.</p>');
    return;
  }
  try { sessionStorage.setItem(IMPORT_KEY, JSON.stringify({ before, report })); } catch (e) { /* ohne Bericht */ }
  location.reload();
}
function showReport(html) {
  const box = $('#backupReport');
  box.innerHTML = `${html}<button class="btn small quiet" data-report-close>Schließen</button>`;
  box.hidden = false;
}
// Bericht nach dem Einspielen: Zusammenfassung, Spiele mit Hinweisen, „Rückgängig“
function showImportReport() {
  let d = null;
  try { d = JSON.parse(sessionStorage.getItem(IMPORT_KEY) || 'null'); } catch (e) { return; }
  if (!d) return;
  const notes = d.report.games.filter(g => g.status !== 'same').map(g => {
    const bits = [g.status === 'new' ? 'neu' : 'ergänzt'];
    if (g.status === 'merged' && g.tagsAdded) bits.push(g.tagsAdded === 1 ? '1 Tag dazu' : `${g.tagsAdded} Tags dazu`);
    if (g.syncTaken && g.status === 'merged') bits.push('Sync aus der Sicherung');
    if (g.syncKept) bits.push('eigener Sync bleibt, der aus der Sicherung weicht ab');
    if (g.tagConflicts) bits.push(`bei ${g.tagConflicts === 1 ? '1 Tag' : `${g.tagConflicts} Tags`} abweichende Angaben, deine gelten`);
    if (g.conflicts && g.conflicts.length) bits.push(`abweichende Aufstellung oder Beschreibung bei ${g.conflicts.length === 1 ? '1 Tor' : `${g.conflicts.length} Toren`}, deine gelten`);
    return `<li><a href="${gameUrl(g.gameId, g.video)}">${esc(g.label)}</a>: ${esc(bits.join(', '))}</li>`;
  }).join('');
  showReport(`<p><strong>Sicherung eingespielt.</strong> ${esc(importSummary(d.report))}</p>${notes ? `<ul>${notes}</ul>` : ''}<button class="btn small ghost" data-report-undo>Rückgängig</button>`);
  $('#backupReport').dataset.undo = '1';
}
function undoImport() {
  let d = null;
  try { d = JSON.parse(sessionStorage.getItem(IMPORT_KEY) || 'null'); } catch (e) { /* nichts */ }
  if (!d) return;
  for (const [k, v] of Object.entries(d.before)) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* ignorieren */ } }
  sessionStorage.removeItem(IMPORT_KEY);
  location.reload();
}

// ===== Darstellung =====
const date = d => (d ? new Date(`${d}T12:00`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
const shortDate = d => (d ? new Date(`${d}T12:00`).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '');

// Stufe 2 nennt zusätzlich das erreichte Profil der Torbeschreibung, z. B. „Stufe 2 · Tags (Basis)“.
// „Vollständig“ ist bewusst kein Profilname, damit es nicht mit Stufe 3 verwechselt wird.
function stageBadge(stage, p = null) {
  const steps = STAGES.map((_, i) => `<span class="ov-step ${i <= stage ? 'on' : ''}"></span>`).join('');
  const prof = stage === 2 && p && p.vocab && p.vocab.profileLabel ? ` (${esc(p.vocab.profileLabel)})` : '';
  const title = `Stufe ${stage}: ${STAGES[stage]}${prof ? `, Torbeschreibung nach Profil ${p.vocab.profileLabel}` : ''}`;
  return `<span class="ov-stage" title="${esc(title)}"><span class="ov-steps">${steps}</span>Stufe ${stage} · ${esc(STAGES[stage])}${prof}</span>`;
}

// „Tore beschreiben“: öffnet das Spiel im Modus Analyse beim ersten Tor, das für das gewählte Profil noch offen ist
const PROFILE_NAMES = { basic: 'Basis', extended: 'Erweitert', detailed: 'Detail' };
function vocabProfilePref() {
  try { const p = localStorage.getItem('floortag:vocab-profile'); return PROFILE_NAMES[p] ? p : 'basic'; } catch (e) { return 'basic'; }
}
function describeButton(g, p) {
  if (!p || p.stage < 1) return '';
  const v = p.vocab, pref = vocabProfilePref();
  if (v && !v.goals) return '';
  const open = v ? v.goals - (v.counts[pref] || 0) : null;
  if (open === 0) return '';
  const href = `${gameUrl(g.gameId, g.video)}&modus=analyse&tor=offen`;
  const title = `Tore nach dem Profil ${PROFILE_NAMES[pref]} beschreiben`;
  return `<a class="btn small ghost" href="${esc(href)}" title="${esc(title)}">Tore beschreiben${open != null ? ` (${open} offen)` : ''}</a>`;
}

function progressDetails(p) {
  const parts = [];
  if (p.sync.started || p.sync.done) {
    parts.push(`Sync ${p.sync.done} von ${p.sync.total} Ereignissen, ${p.sync.periodsSet} von ${p.sync.periodsTotal} Abschnitten${p.sync.complete ? ' ✓' : ''}`);
  } else parts.push('Noch kein Sync');
  if (p.tags) parts.push(`${p.tags} Tag${p.tags === 1 ? '' : 's'}`);
  if (p.tags && p.shotsComplete) parts.push('Schüsse vollständig');
  if (p.tags && p.lineups.total) parts.push(`Aufstellung ${p.lineups.covered} von ${p.lineups.total} Toren`);
  if (p.vocab && p.vocab.described) parts.push(`Torbeschreibung ${p.vocab.described} von ${p.vocab.goals} Toren${p.vocab.counts.basic ? `, Basis bei ${p.vocab.counts.basic}` : ''}`);
  return parts.join(' · ');
}

function renderMine(games) {
  const counts = [0, 0, 0, 0];
  for (const g of games) if (g.meta) counts[g.meta.progress.stage]++;
  $('#mineFilter').innerHTML = [['all', `Alle (${games.length})`], ...STAGES.map((s, i) => [String(i), `${i} · ${s} (${counts[i]})`])]
    .map(([k, l]) => `<button data-filter="${k}" aria-pressed="${view.filter === k}">${esc(l)}</button>`).join('');
  const shown = games.filter(g => view.filter === 'all' || (g.meta && String(g.meta.progress.stage) === view.filter))
    .sort((a, b) => ((b.meta && b.meta.date) || '').localeCompare((a.meta && a.meta.date) || ''));
  if (!games.length) {
    $('#mineList').innerHTML = '<p class="ov-empty">Noch keine Spiele in diesem Browser. Lade ein Spiel und setz die ersten Drittelgrenzen, dann erscheint es hier.</p>';
    return;
  }
  if (!shown.length) { $('#mineList').innerHTML = '<p class="ov-empty">Kein Spiel in dieser Stufe.</p>'; return; }
  const multiVideo = id => games.filter(x => x.gameId === id).length > 1;
  $('#mineList').innerHTML = shown.map(g => {
    const m = g.meta;
    if (!m) return `<article class="ov-card"><div><strong>Spiel ${g.gameId}</strong><p class="note">Eckdaten konnten nicht geladen werden.</p></div>
      <div class="ov-actions"><a class="btn small" href="${gameUrl(g.gameId, g.video)}">Öffnen</a></div></article>`;
    return `<article class="ov-card">
      <div class="ov-main">
        <div class="ov-date">${esc(date(m.date))}${m.league ? ` · ${esc(m.league)}` : ''}</div>
        <div class="ov-match"><span>${esc(m.home)}</span> <span class="score">${esc(m.result || '–')}</span> <span>${esc(m.guest)}</span></div>
        ${stageBadge(m.progress.stage, m.progress)}
        <div class="ov-details">${esc(progressDetails(m.progress))}${multiVideo(g.gameId) ? ` · Video ${esc(g.video)}` : ''}</div>
      </div>
      <div class="ov-actions">
        ${favButton(favGame({ ...m, gameId: g.gameId, video: g.video }))}
        <a class="btn small" href="${gameUrl(g.gameId, g.video)}">Öffnen</a>
        ${describeButton(g, m.progress)}
        ${m.leagueId ? `<button class="btn small ghost" data-open-league="${m.leagueId}">Liga ansehen</button>` : ''}
        ${cloudOn && /^[\w-]{11}$/.test(g.video) ? `<button class="btn small ghost" data-share-open="${g.gameId}:${esc(g.video)}" aria-expanded="${view.shareOpen === `${g.gameId}:${g.video}`}">Teilen</button>` : ''}
        <button class="btn small quiet" data-remove="${g.gameId}:${esc(g.video)}" aria-label="Spiel aus diesem Browser löschen">Löschen</button>
      </div>
      ${sharedLine(g)}
      ${view.shareOpen === `${g.gameId}:${g.video}` ? `<div class="ov-share" data-share-box="${g.gameId}:${esc(g.video)}">
        <section class="ov-share-part" data-share-team><h3>Im Team teilen</h3><div data-panel><p class="note">Wird geladen …</p></div></section>
        <section class="ov-share-part" data-share-comm><h3>Für die Community veröffentlichen</h3><div data-panel><p class="note">Wird geladen …</p></div></section>
      </div>` : ''}
    </article>`;
  }).join('');
  mountShare(games);
}

// ===== Teilen aus der Übersicht (nur angemeldet) =====
// Dieselben Bereiche wie in der Spielansicht: „Im Team teilen“ und „Für die Community veröffentlichen“.
// Die Karte zeigt, was schon geteilt ist (eigene Freigaben aus ?geteilt=1, eigene Community-Ebenen).
function sharedLine(g) {
  const s = view.shares.get(`${g.gameId}:${g.video}`);
  if (!s || (!s.teams.length && !s.comm)) return '';
  const parts = [];
  if (s.teams.length) parts.push(`Im Team: ${s.teams.map(n => `„${esc(n)}“`).join(', ')}`);
  if (s.comm) parts.push(s.comm.hidden ? 'Community: ausgeblendet' : `Community: Version ${s.comm.version}`);
  return `<div class="ov-shared">${parts.join(' · ')}</div>`;
}
async function loadShares() {
  if (!cloudOn) return;
  const shares = new Map();
  const at = (g, v) => { const k = `${g}:${v}`; if (!shares.has(k)) shares.set(k, { teams: [], comm: null }); return shares.get(k); };
  try {
    for (const s of (await fetchSharedList()) || []) if (s.mine) at(s.game_id, s.video_id).teams.push(s.team_name);
    for (const l of await fetchAllMyCommunity()) at(l.game_id, l.video_id).comm = { version: l.version, hidden: l.hidden };
  } catch (e) { return; }
  view.shares = shares;
}
async function hasPublishedSync(video) {
  if (!view.syncIndex) { try { view.syncIndex = (await fetchIndex()) || {}; } catch (e) { view.syncIndex = {}; } }
  return !!view.syncIndex[video];
}
let shareToast = null;
function toast(text) {
  const t = $('#toast'); t.textContent = text; t.hidden = false;
  clearTimeout(shareToast); shareToast = setTimeout(() => { t.hidden = true; }, 6000);
}
// Bereiche der geöffneten Karte einhängen; nach jeder Änderung die Zeile „Im Team … · Community …“ neu
async function mountShare(games) {
  const box = view.shareOpen && document.querySelector(`[data-share-box="${CSS.escape(view.shareOpen)}"]`);
  if (!box) return;
  const [gameId, ...rest] = view.shareOpen.split(':'); const video = rest.join(':');
  const cur = { gameId: Number(gameId), videoId: video, hasPublishedSync: await hasPublishedSync(video), layer: readOwnTags(Number(gameId), video) };
  if (!box.isConnected) return;
  const after = async text => {
    toast(text);
    await loadShares();
    const line = box.parentElement.querySelector('.ov-shared');
    const g = games.find(x => x.gameId === cur.gameId && x.video === video);
    const html = g ? sharedLine(g) : '';
    if (line) line.outerHTML = html || '<div hidden></div>'; else if (html) box.insertAdjacentHTML('beforebegin', html);
  };
  const team = mountTeamShare(box.querySelector('[data-share-team]'), { current: () => cur, toast: after });
  const comm = mountCommunity(box.querySelector('[data-share-comm]'), {
    current: () => cur, toast: after,
    noSyncHint: `Veröffentliche zuerst den Sync dieses Videos (<a href="${esc(gameUrl(cur.gameId, video))}&modus=sync">Spiel öffnen</a> → „Veröffentlichen“). Ohne ihn fehlen den anderen die Zeiten der Tore.`
  });
  team.refresh(); comm.refresh();
}

// ===== Zuletzt gesynct: veröffentlichte Syncs aller, das neueste zuerst =====
const RECENT_MAX = 50;
async function loadRecent(games) {
  $('#recentList').innerHTML = '<p class="note">Wird geladen …</p>';
  let idx = {};
  try { idx = await fetchIndex() || {}; } catch (e) { $('#recentList').innerHTML = '<p class="ov-empty">Die veröffentlichten Syncs ließen sich nicht laden.</p>'; return; }
  const list = Object.entries(idx).map(([video, e]) => ({ ...e, video }))
    .sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || ''))).slice(0, RECENT_MAX);
  // Einträge ohne Eckdaten (ältere Index-Stände): Spiel über den Proxy nachladen
  await Promise.all(list.filter(e => !e.home).map(async e => {
    try {
      const g = await getJson(`api/game.php?id=${e.game_id}`);
      Object.assign(e, { home: g.home_team_name, guest: g.guest_team_name, date: g.date, league: g.league_name, league_id: g.league_id, result: g.result_string });
    } catch (err) { /* ohne Eckdaten */ }
  }));
  view.recent = list;
  renderRecent(games);
}
function renderRecent(games) {
  if (!view.recent) return;
  const own = new Set(games.map(g => `${g.gameId}:${g.video}`));
  const mark = view.recent.map(e => ({ ...e, mine: !!getToken(e.video), local: own.has(`${e.game_id}:${e.video}`) }));
  const n = { all: mark.length, others: mark.filter(e => !e.mine).length, mine: mark.filter(e => e.mine).length };
  $('#recentFilter').innerHTML = [['all', 'Alle'], ['others', 'Von anderen'], ['mine', 'Von dir']]
    .map(([k, l]) => `<button data-rfilter="${k}" aria-pressed="${view.recentFilter === k}">${l} (${n[k]})</button>`).join('');
  const shown = mark.filter(e => view.recentFilter === 'all' || (view.recentFilter === 'mine') === e.mine);
  if (!mark.length) { $('#recentList').innerHTML = '<p class="ov-empty">Noch kein Sync veröffentlicht.</p>'; return; }
  if (!shown.length) { $('#recentList').innerHTML = `<p class="ov-empty">${view.recentFilter === 'mine' ? 'Du hast in diesem Browser noch keinen Sync veröffentlicht.' : 'Bisher gibt es nur Syncs von dir.'}</p>`; return; }
  $('#recentList').innerHTML = shown.map(e => `<article class="ov-card">
      <div class="ov-main">
        <div class="ov-date"><strong class="ov-ago" title="${esc(new Date(e.updated).toLocaleString('de-DE'))}">${esc(ago(e.updated))}</strong>${e.date ? ` · Spiel vom ${esc(shortDate(e.date))}` : ''}${e.league ? ` · ${esc(e.league)}` : ''}</div>
        <div class="ov-match">${e.home ? `<span>${esc(e.home)}</span> <span class="score">${esc(e.result || '–')}</span> <span>${esc(e.guest)}</span>` : `<span>Spiel ${esc(e.game_id)}</span>`}</div>
        <div class="ov-details"><span class="ov-pub">${e.mine ? 'von dir veröffentlicht' : 'von anderen'}</span> Version ${esc(e.version)} · ${esc(e.periods)} Abschnitt${e.periods === 1 ? '' : 'e'} fertig · ${esc(e.events)} Ereignisse${e.local ? ' · auch in deinem Browser bearbeitet' : ''}</div>
      </div>
      <div class="ov-actions">
        <a class="btn small" href="${gameUrl(e.game_id, e.video)}">Öffnen</a>
        ${e.league_id ? `<button class="btn small ghost" data-open-league="${esc(e.league_id)}">Liga ansehen</button>` : ''}
      </div>
    </article>`).join('');
}

// ===== Tore: alle Tore aus allen eigenen Spielen mit Sync =====
const gkey = g => `${g.gameId}:${g.video}`;
// Spiel in den Zustand holen (nur wenn es nicht schon geladen ist)
function ensureLoaded(g) {
  if (gl.loaded === gkey(g)) return;
  loadOwnGame(g.data, g.video);
  gl.loaded = gkey(g);
}
function rowsOf(g) {
  ensureLoaded(g);
  const m = g.meta || {};
  return goalRows(ui.vocabProfile).map(r => ({ ...r, key: `${gkey(g)}:${r.eventId}`, game: gkey(g), gameId: g.gameId, video: g.video,
    home: m.home, guest: m.guest, date: m.date, league: m.league }));
}
function rebuildRows(only = null) {
  gl.rows = gl.games.flatMap(g => (only && gkey(g) !== only ? gl.rows.filter(r => r.game === gkey(g)) : rowsOf(g)));
}
async function loadGoals(games) {
  const list = games.filter(g => g.meta && g.meta.progress.stage >= 1)
    .sort((a, b) => (b.meta.date || '').localeCompare(a.meta.date || ''));
  gl.games = [];
  for (let i = 0; i < list.length; i++) {
    $('#goalList').innerHTML = `<p class="note">Spiel ${i + 1} von ${list.length} wird geladen …</p>`;
    try { gl.games.push({ ...list[i], data: await getJson(`api/game.php?id=${list[i].gameId}`) }); } catch (e) { /* Spiel fehlt in der Liste */ }
  }
  gl.loaded = null;
  rebuildRows();
  const teams = [...new Set(gl.games.flatMap(g => [g.meta.home, g.meta.guest]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
  $('#glTeam').innerHTML = '<option value="">Alle Teams</option>' + teams.map(t => `<option ${t === gl.team ? 'selected' : ''}>${esc(t)}</option>`).join('');
  renderGoals();
}
const shownRows = () => filterRows(gl.rows, { onlyOpen: gl.onlyOpen, team: gl.team, which: gl.which, keep: gl.open });
function renderGoalBar() {
  const profile = ui.vocabProfile, open = filterRows(gl.rows, { team: gl.team, which: gl.which }).filter(r => !r.done).length;
  const total = filterRows(gl.rows, { team: gl.team, which: gl.which }).length;
  $('#glProfile').innerHTML = PROFILES.map(p => `<button data-gl-profile="${p}" aria-pressed="${p === profile}">${esc(vlabel(p))}</button>`).join('');
  $('#glOpen').innerHTML = [[true, `Noch offen (${open})`], [false, `Alle (${total})`]]
    .map(([k, l]) => `<button data-gl-only="${k}" aria-pressed="${gl.onlyOpen === k}">${esc(l)}</button>`).join('');
  $('#glWhich').hidden = !gl.team;
  $('#glWhich').innerHTML = [['all', 'Tore und Gegentore'], ['for', 'Nur Tore'], ['against', 'Nur Gegentore']]
    .map(([k, l]) => `<button data-gl-which="${k}" aria-pressed="${gl.which === k}">${l}</button>`).join('');
}
function renderGoals() {
  renderGoalBar();
  if (!getVocabulary()) { $('#goalList').innerHTML = '<p class="ov-empty">Das Vokabular für die Torbeschreibung ließ sich nicht laden.</p>'; return; }
  if (!gl.games.length) { $('#goalList').innerHTML = '<p class="ov-empty">Noch kein Spiel mit Sync in diesem Browser. Sobald Drittelgrenzen gesetzt sind, erscheinen die Tore hier.</p>'; return; }
  const rows = shownRows(), profile = vlabel(ui.vocabProfile);
  if (!rows.length) {
    $('#goalList').innerHTML = `<p class="ov-empty">${gl.onlyOpen ? `Alle Tore dieser Auswahl sind für ${esc(profile)} beschrieben. ✓` : 'Keine Tore in dieser Auswahl.'}</p>`;
    return;
  }
  // Beschreibung des offenen Tors braucht dessen Spiel im Zustand
  const openRow = rows.find(r => r.key === gl.open);
  let editor = '';
  if (openRow) {
    ensureLoaded(gl.games.find(g => gkey(g) === openRow.game));
    const next = nextOpenRow(filterRows(gl.rows, { team: gl.team, which: gl.which }), openRow.key);
    editor = `<div class="gl-edit" data-row="${openRow.eventId}">${goalDescHtml(findEvent(openRow.eventId), goalSituations(), { nav: false })}
      <div class="gl-more">
        ${next ? '<button class="btn small" data-gl-next data-kbd="G">Nächstes offenes Tor</button>' : `<span class="gl-state ok">Alle Tore dieser Auswahl für ${esc(profile)} beschrieben ✓</span>`}
        <a class="btn small ghost" href="${esc(gameUrl(openRow.gameId, openRow.video))}&modus=analyse">Im Spiel öffnen</a>
      </div></div>`;
  }
  const groups = [];
  for (const r of rows) {
    if (!groups.length || groups[groups.length - 1].game !== r.game) groups.push({ game: r.game, rows: [] });
    groups[groups.length - 1].rows.push(r);
  }
  $('#goalList').innerHTML = groups.map(({ rows: rs }) => {
    const f = rs[0];
    return `<section class="gl-game">
      <h3>${esc(f.home || '')} <span class="score">${esc((gl.games.find(g => gkey(g) === f.game).meta || {}).result || '')}</span> ${esc(f.guest || '')}
        <small>${esc(shortDate(f.date))}${f.league ? ` · ${esc(f.league)}` : ''}</small>
        <a href="${esc(gameUrl(f.gameId, f.video))}&modus=analyse">Spiel öffnen</a></h3>
      ${rs.map(r => {
        const state_ = r.done ? `<span class="gl-state ok">${esc(vlabel(r.reached))} ✓</span>`
          : `<span class="gl-state" title="Für ${esc(profile)} fehlt: ${esc(r.open.join(', '))}">${r.reached ? `${esc(vlabel(r.reached))} ✓ · ` : ''}${r.open.length} offen</span>`;
        const sub = [r.sub, ...r.situation, r.start == null ? 'ohne Zeit im Video' : ''].filter(Boolean).join(' · ');
        return `<article class="gl-row ${r.key === gl.current ? 'current' : ''}">
          <button class="gl-head" data-gl-open="${esc(r.key)}" aria-expanded="${r.key === gl.open}">
            <span class="gl-time">${esc(r.periodLabel)} ${esc(r.time)}</span>
            <span><span class="gl-score">${esc(r.score)}</span>${esc(r.text)}${sub ? `<span class="gl-sub">${esc(sub)}</span>` : ''}</span>
            ${state_}
          </button>
          ${r.key === gl.open ? editor : ''}
        </article>`;
      }).join('')}
    </section>`;
  }).join('');
}
function openGoal(key, { play = true } = {}) {
  const r = gl.rows.find(x => x.key === key);
  if (!r) return;
  gl.open = key;
  renderGoals();
  if (play) playGoal(r);
  const el = document.querySelector(`[data-gl-open="${CSS.escape(key)}"]`);
  if (el) el.scrollIntoView({ block: 'nearest' });
}
// Szene ab Vorlauf abspielen; vor der YouTube-Zustimmung wird nichts geladen
function playGoal(r) {
  gl.current = r.key;
  $('#glNow').textContent = r.start == null ? `${r.score} ${r.text}: Dieses Tor hat noch keine Zeit im Video.` : `${r.score} ${r.text} · ${r.home || ''} – ${r.guest || ''}`;
  document.querySelectorAll('.gl-row').forEach(el => el.classList.toggle('current', el.querySelector('[data-gl-open]').dataset.glOpen === r.key));
  if (r.start == null) return;
  if (!hasConsent()) { gl.pending = { video: r.video, t: r.start }; $('#playerEmpty').hidden = true; $('#consent').hidden = false; }
  else if (!yt.isReady()) { gl.pending = { video: r.video, t: r.start }; yt.loadVideo(r.video); }
  else yt.playAt(r.video, r.start);
}
// Nach einer Änderung speichern und die Zeilen dieses Spiels neu berechnen
function commitGoal() {
  saveTags();
  rebuildRows(gl.loaded);
  renderGoals();
}
function openRowOf(el) {
  const r = gl.rows.find(x => x.key === gl.open);
  if (!r || !el.closest('[data-row]')) return null;
  ensureLoaded(gl.games.find(g => gkey(g) === r.game));
  return r;
}
function setupGoals() {
  yt.initPlayer('player', {
    onLoad: () => { $('#playerEmpty').hidden = true; $('#consent').hidden = true; $('.gl-video').classList.add('active'); },
    onReady: () => { if (gl.pending) { const p = gl.pending; gl.pending = null; yt.playAt(p.video, p.t); } }
  });
  $('#consentBtn').addEventListener('click', () => {
    giveConsent($('#consentRemember').checked);
    if (gl.pending) yt.loadVideo(gl.pending.video);
  });
  $('#goalsPanel').addEventListener('click', e => {
    const t = e.target;
    const head = t.closest('[data-gl-open]');
    if (head) { const k = head.dataset.glOpen; if (gl.open === k) { gl.open = null; renderGoals(); } else openGoal(k); return; }
    const pr = t.closest('[data-gl-profile], [data-gd-profile]');
    if (pr) {
      ui.vocabProfile = pr.dataset.glProfile || pr.dataset.gdProfile;
      try { localStorage.setItem('floortag:vocab-profile', ui.vocabProfile); } catch (err) { /* ignorieren */ }
      rebuildRows(); renderGoals(); return;
    }
    const only = t.closest('[data-gl-only]');
    if (only) { gl.onlyOpen = only.dataset.glOnly === 'true'; renderGoals(); return; }
    const which = t.closest('[data-gl-which]');
    if (which) { gl.which = which.dataset.glWhich; renderGoals(); return; }
    if (t.closest('[data-gl-next]')) { nextGoal(); return; }
    const seek = t.closest('[data-gl-seek]');
    if (seek) { if (yt.isReady()) yt.seek(yt.now() + Number(seek.dataset.glSeek)); return; }
    if (t.closest('[data-gl-again]')) { const r = gl.rows.find(x => x.key === gl.current); if (r) playGoal(r); return; }
    const gd = t.closest('[data-gd]');
    if (gd && openRowOf(gd)) { setAnswer(Number(gd.closest('[data-row]').dataset.row), gd.dataset.gd, gd.dataset.gdv || null); commitGoal(); return; }
    if (t.closest('[data-gd-clear]') && openRowOf(t)) {
      if (confirm('Die Beschreibung dieses Tors löschen?')) { clearDescription(Number(t.closest('[data-row]').dataset.row)); commitGoal(); }
    }
  });
  $('#goalsPanel').addEventListener('change', e => {
    if (e.target.id === 'glTeam') { gl.team = e.target.value; gl.which = 'all'; renderGoals(); return; }
    const raw = e.target.closest('[data-gd-raw]');
    if (raw && openRowOf(raw)) { setRaw(Number(raw.closest('[data-row]').dataset.row), raw.dataset.gdRaw, raw.value); commitGoal(); }
  });
  document.addEventListener('keydown', e => {
    if (view.tab !== 'goals' || ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'g') nextGoal();
    else if (k === 'j' && yt.isReady()) yt.seek(yt.now() - 5);
    else if (k === 'l' && yt.isReady()) yt.seek(yt.now() + 5);
    else if (k === 'k' || e.key === ' ') { if (yt.isReady()) { e.preventDefault(); yt.togglePlay(); } }
    else if (k === 'r') { const r = gl.rows.find(x => x.key === gl.current); if (r) playGoal(r); }
    else return;
  });
}
function nextGoal() {
  const n = nextOpenRow(filterRows(gl.rows, { team: gl.team, which: gl.which }), gl.open);
  if (n) openGoal(n.key);
}

// ===== Liga =====
function leagueIdFrom(input) {
  const s = String(input || '').trim();
  if (/^\d{1,9}$/.test(s)) return s;
  const m = s.match(/\/(\d{2,9})-[\w-]+/) || s.match(/(\d{3,9})/);
  return m ? m[1] : null;
}
function knownLeagues(games) {
  const map = new Map();
  for (const g of games) if (g.meta && g.meta.leagueId) map.set(g.meta.leagueId, g.meta.league || `Liga ${g.meta.leagueId}`);
  return [...map.entries()];
}
async function getJson(url) {
  const res = await fetch(url);
  const type = res.headers.get('Content-Type') || '';
  if (!type.includes('application/json')) throw new Error('Der Proxy antwortet nicht. Lokal muss die Seite über „php -S localhost:8000 -t web“ laufen.');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Fehler ${res.status} beim Laden.`);
  return data;
}

// Buttons: Ligen von Floorball Deutschland (Bundesligen, Pokal) und weitere Ligen deiner Spiele
async function loadLeagueList(games) {
  try { view.leagues = (await getJson('api/league.php?list=1')).leagues || []; } catch (e) { view.leagues = []; }
  renderLeagueButtons(games);
}
function renderLeagueButtons(games) {
  const btn = (id, label) => `<button class="btn small ${String(view.league) === String(id) ? '' : 'ghost'}" data-open-league="${id}" aria-pressed="${String(view.league) === String(id)}">${esc(label)}</button>`;
  const groups = [
    ['Bundesligen', view.leagues.filter(l => /bundesliga/i.test(l.class || '') || /FBL/.test(l.name || ''))],
    ['Pokal', view.leagues.filter(l => /pokal/i.test(l.name || ''))]
  ];
  const listed = new Set(view.leagues.map(l => String(l.id)));
  const others = knownLeagues(games).filter(([id]) => !listed.has(String(id)));
  $('#leagueButtons').innerHTML = groups.filter(([, list]) => list.length)
    .map(([title, list]) => `<div class="ov-group"><span class="ov-group-title">${title}</span>${list.map(l => btn(l.id, l.name)).join('')}</div>`).join('') +
    (others.length ? `<div class="ov-group"><span class="ov-group-title">Ligen deiner Spiele</span>${others.map(([id, name]) => btn(id, name)).join('')}</div>` : '');
}

async function loadLeague(id, games, day = null) {
  view.league = String(id);
  view.day = day;
  try { localStorage.setItem('floortag:overview-league', id); } catch (e) { /* ignorieren */ }
  $('#leagueInput').value = id;
  $('#leagueError').hidden = true;
  renderLeagueButtons(games);
  $('#leagueResult').innerHTML = '<p class="note">Spielplan wird geladen …</p>';
  try {
    const data = await getJson(`api/league.php?id=${encodeURIComponent(id)}`);
    // Veröffentlichte Syncs aller: nach Spiel zusammenfassen (fehlt der Server, geht es ohne)
    view.published = new Map();
    try {
      for (const [video, entry] of Object.entries(await fetchIndex() || {})) {
        const prev = view.published.get(entry.game_id);
        if (!prev || entry.periods > prev.periods) view.published.set(entry.game_id, { ...entry, video });
      }
    } catch (e) { /* ohne Übersicht der Syncs */ }
    view.leagueData = data;
    renderLeague(games);
  } catch (e) {
    $('#leagueResult').innerHTML = '';
    const err = $('#leagueError'); err.textContent = e.message; err.hidden = false;
  }
}

function renderLeague(games) {
  const data = view.leagueData;
  const mine = new Map();
  for (const g of games) if (g.meta) {
    const prev = mine.get(g.gameId);
    if (!prev || g.meta.progress.stage > prev.progress.stage) mine.set(g.gameId, { ...g.meta, video: g.video });
  }
  const days = groupByDay(data.games, data.league.day_titles || {});
  if (view.day == null || !days.some(d => d.day === view.day)) view.day = defaultDay(days);
  const idx = days.findIndex(d => d.day === view.day);
  const cur = days[idx];
  const url = new URL(location.href);
  url.searchParams.set('liga', view.league);
  if (cur && cur.day) url.searchParams.set('spieltag', cur.day); else url.searchParams.delete('spieltag');
  history.replaceState(null, '', url);

  const hasVideoInfo = data.games.some(g => g.video);
  const name = data.league.name || (knownLeagues(games).find(([id]) => String(id) === String(data.league.id)) || [])[1] || `Liga ${data.league.id}`;
  const played = data.games.filter(g => g.result).length;
  const rows = (cur ? cur.games : []).map(g => {
    const m = mine.get(Number(g.id)), pub = view.published.get(Number(g.id));
    const pubBadge = pub ? `<span class="ov-pub" title="Veröffentlicht, Version ${pub.version}">öffentlicher Sync · ${pub.periods} Abschnitt${pub.periods === 1 ? '' : 'e'}</span>` : '';
    const videoCell = hasVideoInfo ? (g.video ? '<span class="ov-video" title="Video vorhanden">▶</span>' : '<span class="ov-novideo" title="Kein Video im Saisonmanager">–</span>') : '';
    const status = m ? stageBadge(m.progress.stage, m.progress) : g.result ? (pub ? '' : '<span class="te-info">nicht bearbeitet</span>') : '<span class="te-info">noch nicht gespielt</span>';
    return `<tr class="${g.result ? '' : 'upcoming'}">
      <td class="ov-d">${esc(shortDate(g.date))}${g.time ? `<br><span class="te-info">${esc(g.time)}</span>` : ''}</td>
      <td>${esc(g.home)} <span class="score">${esc(g.result || '–')}</span> ${esc(g.guest)}</td>
      ${hasVideoInfo ? `<td class="ov-v">${videoCell}</td>` : ''}
      <td>${status}${pubBadge}</td>
      <td class="ov-a">${g.result ? `<a class="btn small ${m || pub ? '' : 'ghost'}" href="${esc(gameUrl(g.id, (m && m.video) || (pub && pub.video)))}">${m || pub ? 'Öffnen' : 'Bearbeiten'}</a>` : ''}</td>
    </tr>`;
  }).join('');
  const options = days.map(d => `<option value="${d.day}" ${d.day === view.day ? 'selected' : ''}>${esc(d.title)}${d.from ? ` · ${esc(dayRange(d.from, d.to))}` : ''}${d.played ? '' : ' (offen)'}</option>`).join('');
  $('#leagueResult').innerHTML = `
    <h2 class="ov-league">${esc(name)}</h2>
    <p class="note">${data.games.length} Spiele, ${played} gespielt, ${data.games.filter(g => mine.has(Number(g.id))).length} von dir bearbeitet, ${data.games.filter(g => view.published.has(Number(g.id))).length} mit öffentlichem Sync. Die Stufen beziehen sich auf Stände in diesem Browser.</p>
    ${days.length ? `<div class="ov-daynav">
      <button class="btn ghost" data-day-step="-1" ${idx <= 0 ? 'disabled' : ''} aria-label="Vorheriger Spieltag">‹</button>
      <select id="daySelect" aria-label="Spieltag wählen">${options}</select>
      <button class="btn ghost" data-day-step="1" ${idx >= days.length - 1 ? 'disabled' : ''} aria-label="Nächster Spieltag">›</button>
    </div>` : ''}
    ${rows ? `<div class="ov-tablewrap"><table class="stats ov-table">
      <thead><tr><th>Datum</th><th>Spiel</th>${hasVideoInfo ? '<th>Video</th>' : ''}<th>Stufe</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>` : '<p class="ov-empty">Keine Spiele in dieser Liga.</p>'}`;
}
function stepDay(dir, games) {
  if (!view.leagueData) return;
  const days = groupByDay(view.leagueData.games, view.leagueData.league.day_titles || {});
  const i = days.findIndex(d => d.day === view.day) + dir;
  if (i >= 0 && i < days.length) { view.day = days[i].day; renderLeague(games); }
}

// ===== Ablauf =====
function setTab(tab) {
  view.tab = tab;
  document.querySelectorAll('[data-otab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.otab === tab)));
  $('#minePanel').hidden = tab !== 'mine';
  $('#leaguePanel').hidden = tab !== 'league';
  $('#recentPanel').hidden = tab !== 'recent';
  $('#goalsPanel').hidden = tab !== 'goals';
}

function loadGoalsOnce(games) {
  if (!gl.loading) gl.loading = loadGoals(games);
}

let cloudOn = false; // angemeldet: Stände gleichen sich mit dem Account ab
// Torbeschreibungen im Reiter „Tore“ gehen nach dem Speichern an den Account
onLocalChange((gameId, videoId) => { if (!state.sharedView) schedulePush(gameId, videoId); });

async function init() {
  let games = storedGames();
  const params = new URLSearchParams(location.search);
  const fromUrl = leagueIdFrom(params.get('liga'));
  // Ohne eigene Spiele gleich die Ligen zeigen; ?reiter=tore öffnet die Tore
  const wantGoals = params.get('reiter') === 'tore';
  // Nach dem Einspielen einer Sicherung: Bericht unter „Deine Spiele“
  let imported = false;
  try { imported = !!sessionStorage.getItem(IMPORT_KEY); } catch (e) { /* ohne */ }
  setTab(imported ? 'mine' : wantGoals ? 'goals' : fromUrl || !games.length ? 'league' : 'mine');
  renderMine(games);
  showImportReport();
  $('#toast').addEventListener('click', () => { $('#toast').hidden = true; });
  $('#backupBtn').addEventListener('click', downloadBackup);
  $('#restoreInput').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) restoreBackup(f); });
  $('#backupReport').addEventListener('click', e => {
    if (e.target.closest('[data-report-undo]')) undoImport();
    else if (e.target.closest('[data-report-close]')) { $('#backupReport').hidden = true; try { sessionStorage.removeItem(IMPORT_KEY); } catch (err) { /* ignorieren */ } }
  });
  loadLeagueList(games);
  // Für nachberechnete Stände: Profil der Torbeschreibung braucht das Vokabular
  try { setVocabulary(await loadVocabulary()); } catch (e) { /* ohne Profil */ }
  try { const p = localStorage.getItem('floortag:vocab-profile'); if (PROFILES.includes(p)) ui.vocabProfile = p; } catch (e) { /* Basis */ }
  installTooltips();
  setupGoals();
  if (await fillMissingMeta(games)) { games = storedGames(); renderMine(games); renderLeagueButtons(games); }
  cloudOn = !!(await cloudUser());
  const hadGames = games.length > 0;
  if (cloudOn && await syncWithAccount()) {
    games = storedGames(); renderMine(games); renderLeagueButtons(games);
    // Neues Gerät: die Spiele vom Account zeigen statt des Spielplans
    if (!hadGames && games.length && !fromUrl && !wantGoals && view.tab === 'league') setTab('mine');
    if (await fillMissingMeta(games)) { games = storedGames(); renderMine(games); renderLeagueButtons(games); }
  }
  if (wantGoals) loadGoalsOnce(games);
  if (cloudOn) { await loadShares(); renderMine(games); loadClaim(); }
  $('#claimSyncs').addEventListener('click', e => { if (e.target.closest('[data-claim]')) runClaim(); });

  document.querySelectorAll('[data-otab]').forEach(b => b.addEventListener('click', () => {
    setTab(b.dataset.otab);
    if (b.dataset.otab === 'recent' && !view.recent) loadRecent(games);
    // Beschreibungen aus dem Reiter „Tore“ ändern Stufe und Profil: neu einlesen
    if (b.dataset.otab === 'mine') { games = storedGames(); renderMine(games); }
    if (b.dataset.otab === 'goals') loadGoalsOnce(games);
  }));
  $('#recentFilter').addEventListener('click', e => {
    const b = e.target.closest('[data-rfilter]'); if (!b) return;
    view.recentFilter = b.dataset.rfilter; renderRecent(games);
  });
  $('#mineFilter').addEventListener('click', e => {
    const b = e.target.closest('[data-filter]'); if (!b) return;
    view.filter = b.dataset.filter; renderMine(games);
  });
  document.addEventListener('click', e => {
    const lg = e.target.closest('[data-open-league]');
    if (lg) { setTab('league'); loadLeague(lg.dataset.openLeague, games); return; }
    const step = e.target.closest('[data-day-step]');
    if (step) { stepDay(Number(step.dataset.dayStep), games); return; }
    const sh = e.target.closest('[data-share-open]');
    if (sh) { view.shareOpen = view.shareOpen === sh.dataset.shareOpen ? null : sh.dataset.shareOpen; renderMine(games); return; }
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      const [gameId, ...video] = rm.dataset.remove.split(':');
      const g = games.find(x => x.gameId === Number(gameId) && x.video === video.join(':'));
      if (g && confirm(`Sync, Tags und Fortschritt dieses Spiels aus diesem Browser${cloudOn ? ' und deinem Account' : ''} löschen? Das lässt sich nicht rückgängig machen.`)) {
        removeGame(g); games = storedGames(); renderMine(games); renderLeagueButtons(games);
      }
    }
  });
  $('#leagueResult').addEventListener('change', e => {
    if (e.target.id === 'daySelect') { view.day = Number(e.target.value); renderLeague(games); }
  });
  // Pfeiltasten blättern durch die Spieltage
  document.addEventListener('keydown', e => {
    if (view.tab !== 'league' || ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowLeft') stepDay(-1, games);
    if (e.key === 'ArrowRight') stepDay(1, games);
  });
  $('#leagueForm').addEventListener('submit', e => {
    e.preventDefault();
    const id = leagueIdFrom($('#leagueInput').value);
    if (id) loadLeague(id, games);
    else { const err = $('#leagueError'); err.textContent = 'Daraus konnte keine Liga-ID gelesen werden, z. B. 2449.'; err.hidden = false; }
  });

  // ?liga=2449&spieltag=5 öffnet direkt; sonst die zuletzt angesehene Liga
  let last = null;
  try { last = localStorage.getItem('floortag:overview-league'); } catch (e) { /* ignorieren */ }
  const day = Number(params.get('spieltag')) || null;
  if (fromUrl) loadLeague(fromUrl, games, day);
  else if (last) loadLeague(last, games);
}
init();
