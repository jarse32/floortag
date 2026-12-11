// ===== Seite „Teams“ (team.html, Etappe 4, Schritt 4a) =====
// Eigene Teams über api/teams.php; Trainer verwalten Mitglieder und Einladungslinks.
// Einladungslink: team.html#einladung=<Code>. Der Code steht hinter # (kein Serverprotokoll) und verschwindet nach dem Lesen
// aus der Adresse; ohne Anmeldung merkt sich rememberReturn die Adresse samt Code für die Rückkehr nach dem Login.
import { esc } from './format.js';
import { fetchUser, rememberReturn } from './account.js';
import { gameUrl } from './scenelink.js';
import { fetchSharedList } from './cloud.js';
import { progressChips, localMeta } from './badges.js';

const API = 'api/teams.php';
const body = document.getElementById('teamsBody');
const ROLE = { trainer: 'Trainer', member: 'Mitglied' };
const dateDe = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }); };

let teams = [];
let mySyncs = []; // dem eigenen Account zugeordnete veröffentlichte Syncs
let shared = [];  // im Team freigegebene Stände (Schritt 5b)
let me = null;              // angemeldeter Account oder null
let invite = null;          // { code, team: { name, role } } solange eine Einladung offen ist
const fresh = {};           // Team-ID → gerade erzeugter Link (nur in dieser Ansicht sichtbar)
const notes = {};           // Team-ID bzw. 'new' → Meldung { text, warn }

async function api(action, data = {}) {
  let r;
  try {
    r = await fetch(API, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...data }) });
  } catch (e) {
    throw new Error('Keine Verbindung. Bist du online?');
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Da ist etwas schiefgegangen.');
  if (d.teams) teams = d.teams;
  if (d.my_syncs) mySyncs = d.my_syncs;
  return d;
}

const noteHtml = key => notes[key] ? `<p class="note ${notes[key].warn ? 'warn' : ''}" role="status">${esc(notes[key].text)}</p>` : '';

function inviteHtml() {
  if (!invite) return notes.invite ? `<section class="team-card">${noteHtml('invite')}</section>` : '';
  const t = invite.team;
  return `<section class="team-card team-invite">
    <h2>Einladung ins Team „${esc(t.name)}“</h2>
    <p>Du trittst als <strong>${ROLE[t.role]}</strong> bei.${t.role === 'trainer' ? ' Trainer verwalten Mitglieder und Einladungen.' : ''}</p>
    <p class="note">Trainer des Teams sehen deine E-Mail-Adresse. Austreten kannst du jederzeit.</p>
    <div class="acc-actions">${invite.loggedIn
      ? '<button class="btn" data-act="join">Team beitreten</button>'
      : '<a class="btn" href="anmelden.html">Anmelden und beitreten</a>'}
      <button class="btn ghost" data-act="dismiss">Nicht beitreten</button></div>
    ${noteHtml('invite')}
  </section>`;
}

function memberRow(t, m) {
  const lastTrainer = m.role === 'trainer' && t.trainers_count <= 1;
  return `<tr>
    <td>${esc(m.email)}${m.me ? ' <span class="note">(du)</span>' : ''}</td>
    <td><select data-act="role" data-team="${t.id}" data-user="${m.id}" aria-label="Rolle von ${esc(m.email)}" ${lastTrainer ? 'disabled title="Ein Team braucht mindestens einen Trainer"' : ''}>
      ${Object.entries(ROLE).map(([k, v]) => `<option value="${k}" ${k === m.role ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
    <td class="note">seit ${esc(dateDe(m.joined))}</td>
    <td>${m.me ? '' : `<button class="btn small quiet" data-act="remove" data-team="${t.id}" data-user="${m.id}" data-email="${esc(m.email)}" ${lastTrainer ? 'disabled' : ''}>Entfernen</button>`}</td>
  </tr>`;
}

// Zugeordnete veröffentlichte Syncs: Spiel öffnen (mit Video), bearbeiten dürfen alle Mitglieder
function syncsHtml(list, empty) {
  if (!list || !list.length) return `<p class="note">${empty}</p>`;
  const date = d => (d ? esc(dateDe(d)) + ' · ' : '');
  return `<ul class="team-syncs">${list.map(s => `<li><a href="${esc(gameUrl(s.game_id, s.video_id))}">${s.home && s.guest ? `${esc(s.home)} – ${esc(s.guest)}` : `Spiel ${s.game_id}`}</a>
    ${progressChips((localMeta(s.game_id, s.video_id) || {}).progress, { published: true })}
    <span class="note">${date(s.date)}${s.result ? esc(s.result) + ' · ' : ''}Version ${s.version}</span></li>`).join('')}</ul>`;
}
// Im Team freigegebene Stände: öffnen auf der Szenen-Seite (nur lesen), wer freigegeben hat nur als Rolle
// (Trainer sehen die Adresse ohnehin in der Mitgliederliste)
function sharedHtml(t) {
  const list = shared.filter(s => s.team_id === t.id);
  if (!list.length) return `<p class="note">Noch keine. Im Spiel unter „Im Team teilen“ gibst du deinen Stand mit Tags und Torbeschreibungen für das Team frei.</p>`;
  const who = s => {
    if (s.mine) return 'von dir';
    const m = t.role === 'trainer' && (t.members || []).find(x => x.id === s.von);
    return m ? `von ${esc(m.email)}` : s.von_rolle === 'trainer' ? 'vom Trainer' : 'von einem Mitglied';
  };
  return `<ul class="team-syncs">${list.map(s => {
    const m = s.meta || {}, p = m.progress || {};
    const title = m.home && m.guest ? `${esc(m.home)} – ${esc(m.guest)}` : `Spiel ${s.game_id}`;
    const url = `szenen.html?spiel=${s.game_id}&video=${encodeURIComponent(s.video_id)}&geteilt=${t.id}.${s.von}`;
    return `<li><a href="${esc(url)}">${title}</a>
      ${p.stage != null ? progressChips(p) : ''}
      <span class="note">${m.date ? esc(dateDe(m.date)) + ' · ' : ''}${m.result ? esc(m.result) + ' · ' : ''}${who(s)}</span></li>`;
  }).join('')}</ul>`;
}
const TEAM_SYNCS_EMPTY = 'Noch keine. Im Spiel unter „Veröffentlichen“ gibst du einen Sync dem Team, dann können ihn alle Mitglieder bearbeiten.';

function teamHtml(t) {
  const head = `<div class="team-head"><h2>${esc(t.name)}</h2><span class="team-role">${ROLE[t.role]}</span>
    <span class="note">${t.members_count} ${t.members_count === 1 ? 'Mitglied' : 'Mitglieder'}</span></div>`;
  if (t.role !== 'trainer') {
    return `<section class="team-card">${head}
      <p class="note">Mitglied seit ${esc(dateDe(t.joined))}. Mitglieder und Einladungen verwalten die Trainer.</p>
      <h3>Syncs des Teams</h3>${syncsHtml(t.syncs, TEAM_SYNCS_EMPTY)}
      <h3>Geteilte Stände</h3>${sharedHtml(t)}
      <div class="acc-actions"><button class="btn ghost acc-danger" data-act="leave" data-team="${t.id}">Austreten …</button></div>
      ${noteHtml(t.id)}</section>`;
  }
  const link = fresh[t.id];
  return `<section class="team-card">${head}
    <h3>Mitglieder</h3>
    <div class="ov-tablewrap"><table class="team-members"><tbody>${t.members.map(m => memberRow(t, m)).join('')}</tbody></table></div>
    <h3>Syncs des Teams</h3>${syncsHtml(t.syncs, TEAM_SYNCS_EMPTY)}
    <h3>Geteilte Stände</h3>${sharedHtml(t)}
    <h3>Einladen</h3>
    <p class="note">Ein Link für alle, z. B. für die Mannschaftsgruppe. Er gilt 14 Tage und lässt sich jederzeit zurückziehen. Wer beitritt, braucht einen Account.</p>
    <div class="team-row">
      <label>Rolle <select data-invite-role="${t.id}"><option value="member">Mitglied</option><option value="trainer">Trainer</option></select></label>
      <button class="btn small" data-act="invite" data-team="${t.id}">Einladungslink erstellen</button>
    </div>
    ${link ? `<div class="team-link"><input readonly value="${esc(link.url)}" aria-label="Einladungslink">
      <button class="btn small" data-act="copy" data-team="${t.id}">Link kopieren</button>
      <p class="note">Der Link ist nur jetzt zu sehen. Gespeichert wird er nicht, nur ein Fingerabdruck zum Prüfen.</p></div>` : ''}
    ${t.invites.length ? `<ul class="team-invites">${t.invites.map(i => `<li>Link für ${ROLE[i.role]} · gültig bis ${esc(dateDe(i.expires))}
      <button class="btn small quiet" data-act="revoke" data-team="${t.id}" data-invite="${i.id}">Zurückziehen</button></li>`).join('')}</ul>` : ''}
    <h3>Team</h3>
    <div class="team-row">
      <input type="text" maxlength="80" value="${esc(t.name)}" data-name="${t.id}" aria-label="Teamname">
      <button class="btn small ghost" data-act="rename" data-team="${t.id}">Umbenennen</button>
      ${t.trainers_count > 1 ? `<button class="btn small ghost" data-act="leave" data-team="${t.id}">Austreten …</button>` : ''}
      <button class="btn small ghost acc-danger" data-act="delete" data-team="${t.id}">Team löschen …</button>
    </div>
    ${noteHtml(t.id)}
  </section>`;
}

function render() {
  if (!me) return renderLoggedOut();
  body.innerHTML = `${inviteHtml()}
    <h1>Deine Teams</h1>
    ${teams.length ? teams.map(teamHtml).join('') : '<p>Du bist noch in keinem Team. Leg eins an oder lass dich von einem Trainer einladen.</p>'}
    ${mySyncs.length ? `<section class="team-card"><h2>Deinem Account zugeordnet</h2>${syncsHtml(mySyncs, '')}
      <p class="note">Diese Syncs kannst du auf jedem Gerät bearbeiten, auf dem du angemeldet bist. Im Spiel unter „Veröffentlichen“ gibst du sie einem Team.</p></section>` : ''}
    <section class="team-card team-new">
      <h2>Neues Team</h2>
      <form class="team-row" id="newTeam">
        <input type="text" name="name" maxlength="80" required placeholder="z. B. Herren 1" aria-label="Name des neuen Teams">
        <button class="btn small" type="submit">Team anlegen</button>
      </form>
      <p class="note">Du wirst Trainer des Teams. Veröffentlichte Syncs, die du dem Team gibst, können alle Mitglieder bearbeiten.</p>
      ${noteHtml('new')}
    </section>`;
  document.getElementById('newTeam').onsubmit = async (ev) => {
    ev.preventDefault();
    await run('new', () => api('create', { name: ev.target.name.value }), 'Team angelegt.');
  };
}

// Aktion ausführen, Meldung am Team (bzw. 'new'/'invite') zeigen, neu zeichnen
async function run(key, fn, ok = '') {
  for (const k of Object.keys(notes)) delete notes[k];
  try {
    await fn();
    if (ok) notes[key] = { text: ok };
  } catch (e) {
    notes[key] = { text: e.message, warn: true };
  }
  render();
}

body.addEventListener('change', (ev) => {
  const s = ev.target.closest('select[data-act="role"]');
  if (s) run(Number(s.dataset.team), () => api('role', { team: Number(s.dataset.team), user: Number(s.dataset.user), role: s.value }), 'Rolle geändert.');
});

body.addEventListener('click', async (ev) => {
  const b = ev.target.closest('button[data-act]');
  if (!b) return;
  const team = Number(b.dataset.team), t = teams.find(x => x.id === team);
  switch (b.dataset.act) {
    case 'join':
      return run('invite', async () => {
        const { joined } = await api('join', { code: invite.code });
        invite = null;
        notes[joined.team_id] = { text: `Du bist jetzt ${ROLE[joined.role]} im Team „${joined.name}“.` };
      });
    case 'dismiss': invite = null; delete notes.invite; return render();
    case 'invite':
      return run(team, async () => {
        const role = body.querySelector(`[data-invite-role="${team}"]`).value;
        const d = await api('invite', { team, role });
        fresh[team] = { url: d.link };
      });
    case 'copy': {
      const url = fresh[team] && fresh[team].url;
      try { await navigator.clipboard.writeText(url); notes[team] = { text: 'Link kopiert.' }; }
      catch (e) { notes[team] = { text: 'Kopieren ging nicht. Markier den Link und kopier ihn von Hand.', warn: true }; }
      return render();
    }
    case 'revoke': return run(team, () => api('revoke', { team, invite: b.dataset.invite }), 'Einladungslink zurückgezogen. Er funktioniert nicht mehr.');
    case 'rename': return run(team, () => api('rename', { team, name: body.querySelector(`[data-name="${team}"]`).value }), 'Name geändert.');
    case 'remove':
      if (!confirm(`${b.dataset.email} aus dem Team „${t.name}“ entfernen?`)) return;
      return run(team, () => api('remove', { team, user: Number(b.dataset.user) }), 'Entfernt.');
    case 'leave':
      if (!confirm(`Aus dem Team „${t.name}“ austreten? Zurück geht es nur mit einer neuen Einladung.`)) return;
      return run('new', () => api('leave', { team }), `Du bist aus „${t.name}“ ausgetreten.`);
    case 'delete':
      if (!confirm(`Team „${t.name}“ für alle ${t.members_count} Mitglieder endgültig löschen? Das lässt sich nicht rückgängig machen.`)) return;
      return run('new', () => api('delete', { team }), `Team „${t.name}“ gelöscht.`);
  }
});

function renderLoggedOut() {
  body.innerHTML = `${inviteHtml()}
    <h1>Teams</h1><p>Melde dich an, um deine Teams zu sehen oder einem Team beizutreten.</p>
    ${invite ? '' : '<div class="acc-actions"><a class="btn" href="anmelden.html">Anmelden</a></div>'}`;
}

async function init() {
  const code = new URLSearchParams(location.hash.slice(1)).get('einladung');
  const { available, user } = await fetchUser();
  if (code) {
    if (!user) rememberReturn(location.href); // nach dem Login mit Code zurück hierher
    history.replaceState(null, '', location.pathname);
    try {
      const r = await fetch(`${API}?einladung=${encodeURIComponent(code)}`, { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Diese Einladung lässt sich gerade nicht öffnen.');
      invite = { code, team: d.team, loggedIn: !!user };
    } catch (e) {
      notes.invite = { text: e.message, warn: true };
    }
  }
  if (!available) { body.innerHTML = '<h1>Teams</h1><p>Teams sind gerade nicht erreichbar. Versuch es später noch einmal.</p>'; return; }
  me = user;
  if (!user) return render();
  try {
    const r = await fetch(API, { credentials: 'same-origin', cache: 'no-store' });
    const d = await r.json();
    teams = d.teams || [];
    mySyncs = d.my_syncs || [];
  } catch (e) {
    teams = [];
  }
  try { shared = (await fetchSharedList()) || []; } catch (e) { shared = []; }
  render();
}

init();
addEventListener('hashchange', () => { if (location.hash.includes('einladung=')) init(); });
