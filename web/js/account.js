// ===== Account (Etappe 4, Schritte 3 und 4) =====
// Anmeldung per Link in der E-Mail über api/auth.php. Das Session-Cookie ist HttpOnly, die Seite sieht nur { email, created }.
// In der Kopfzeile erscheint „Account“ nur für Angemeldete (Platzhalter [data-account]); die E-Mail-Adresse steht
// bewusst nicht in der Kopfzeile, weil sie sonst beim Präsentieren am Beamer zu sehen wäre.
import { esc } from './format.js';
import { mountPasskeys } from './passkey.js';

const API = 'api/auth.php';
const RETURN_KEY = 'floortag:login-return';

// { available, user }: available = false, wenn es (lokal ohne Datenbank) keine Anmeldung gibt
export async function fetchUser() {
  try {
    const r = await fetch(API, { credentials: 'same-origin', cache: 'no-store' });
    if (!r.ok) return { available: false, user: null };
    return { available: true, user: (await r.json()).user || null };
  } catch (e) {
    return { available: false, user: null };
  }
}

export async function authPost(action, data = {}) {
  let r;
  try {
    r = await fetch(API, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...data }) });
  } catch (e) {
    throw new Error('Keine Verbindung. Bist du online?');
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Da ist etwas schiefgegangen.');
  return d;
}

// Rücksprung nach der Anmeldung: nur Seiten dieser Adresse, nie die Anmeldeseite selbst
export function safeReturn(url, here = location.href) {
  try {
    const u = new URL(url, here);
    if (u.origin !== new URL(here).origin || /\/anmelden\.html$/.test(u.pathname)) return null;
    return u.pathname + u.search + u.hash;
  } catch (e) {
    return null;
  }
}
export function rememberReturn(url) {
  const target = safeReturn(url);
  try { if (target) localStorage.setItem(RETURN_KEY, target); } catch (e) { /* ohne Speicher geht es zur Startseite */ }
}
export function takeReturn() {
  let v = null;
  try { v = localStorage.getItem(RETURN_KEY); localStorage.removeItem(RETURN_KEY); } catch (e) { /* ignorieren */ }
  return (v && safeReturn(v)) || './';
}

// Nach Abmelden oder Löschen: Abgleich-Basen vergessen (floortag-cloud:…, siehe cloud.js), der Stand im Browser bleibt.
// Meldet sich später jemand anderes an, wird zusammengeführt statt gelöscht.
function forgetCloudBases() {
  try {
    const drop = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i) || ''; if (k.startsWith('floortag-cloud:')) drop.push(k); }
    drop.forEach(k => localStorage.removeItem(k));
  } catch (e) { /* ohne Speicher nichts zu vergessen */ }
}

const dateDe = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }); };

// Bereich „Dein Account“: Adresse, Abmelden, Account löschen (mit Rückfrage). onChange(user) nach Abmelden bzw. Löschen.
export function renderAccountPanel(el, user, { onChange = () => {}, extra = '' } = {}) {
  const show = (html) => { el.innerHTML = html; };
  const main = () => {
    show(`<p>Angemeldet als <strong>${esc(user.email)}</strong>${user.created ? ` · Account seit ${esc(dateDe(user.created))}` : ''}</p>
      ${extra}
      <div class="acc-actions">
        <button class="btn ghost" data-acc="logout">Abmelden</button>
        <button class="btn ghost acc-danger" data-acc="ask-delete">Account löschen …</button>
      </div>
      <p class="acc-msg note" role="status"></p>
      <section class="acc-passkeys"></section>`);
    mountPasskeys(el.querySelector('.acc-passkeys'));
  };
  const askDelete = () => {
    show(`<p><strong>Account endgültig löschen?</strong></p>
      <p class="note">Deine E-Mail-Adresse, alle Anmeldungen samt Passkeys und deine Stände am Account werden sofort gelöscht. Das lässt sich nicht rückgängig machen.
      Du verlässt alle Teams; bist du irgendwo der einzige Trainer, übernimmt das dienstälteste Mitglied, Teams ohne andere Mitglieder werden gelöscht.
      Was in diesem Browser gespeichert ist (Syncs, Tags), bleibt erhalten. Andere Geräte behalten ihren Stand ebenfalls.</p>
      <div class="acc-actions">
        <button class="btn acc-danger-solid" data-acc="delete">Jetzt löschen</button>
        <button class="btn ghost" data-acc="cancel">Abbrechen</button>
      </div>
      <p class="acc-msg note" role="status"></p>`);
  };
  el.onclick = async (ev) => {
    const b = ev.target.closest('[data-acc]');
    if (!b) return;
    const msg = el.querySelector('.acc-msg');
    if (b.dataset.acc === 'ask-delete') return askDelete();
    if (b.dataset.acc === 'cancel') return main();
    b.disabled = true;
    try {
      if (b.dataset.acc === 'logout') {
        await authPost('logout');
        forgetCloudBases();
        show('<p>Du bist abgemeldet. Dein Stand bleibt in diesem Browser.</p>');
      } else {
        await authPost('delete');
        forgetCloudBases();
        show('<p>Dein Account ist gelöscht.</p>');
      }
      onChange(null);
    } catch (e) {
      b.disabled = false;
      if (msg) { msg.textContent = e.message; msg.classList.add('warn'); }
    }
  };
  main();
}

// Dialog „Dein Account“ (Knopf auf mein.html)
function accountDialog(user, slot) {
  let d = document.getElementById('accountDialog');
  if (!d) {
    d = document.createElement('dialog');
    d.id = 'accountDialog';
    d.className = 'help acc-dialog';
    d.setAttribute('aria-labelledby', 'accountTitle');
    d.addEventListener('click', e => { if (e.target === d) d.close(); }); // Klick auf den Hintergrund schließt
    document.body.append(d);
  }
  d.innerHTML = `<div class="help-head"><h2 id="accountTitle">Dein Account</h2><button class="help-close" aria-label="Schließen">✕</button></div><div class="acc-body"></div>`;
  d.querySelector('.help-close').onclick = () => d.close();
  renderAccountPanel(d.querySelector('.acc-body'), user, {
    extra: '<p class="note">Deine Stände (Sync, Tags, Torbeschreibungen), Playlisten und Sterne gleichen sich automatisch mit allen Geräten ab, auf denen du angemeldet bist.</p><p><a href="team.html">Deine Teams</a> · Teams anlegen, Mitglieder einladen</p>',
    onChange: () => { slot.innerHTML = ''; }
  });
  d.showModal();
}

// Ohne Anmeldung zeigt die Kopfzeile „Mein FloorTag“ nur, wenn es in diesem Browser Sterne gibt (favstore.js)
function hasLocalFavs() {
  try { const l = JSON.parse(localStorage.getItem('floortag-favs') || '[]'); return Array.isArray(l) && l.length > 0; } catch (e) { return false; }
}

// Kopfzeile: „Mein FloorTag“ (mein.html); auf mein.html selbst stattdessen „Account“ mit Dialog
export async function mountAccount(slots = document.querySelectorAll('[data-account]')) {
  if (!slots.length) return;
  const { user } = await fetchUser();
  const onMine = document.body.dataset.page === 'mine';
  for (const slot of slots) {
    slot.innerHTML = '';
    if (onMine) {
      if (!user) continue;
      const b = document.createElement('button');
      b.className = 'btn ghost acc-btn';
      b.textContent = 'Account';
      b.title = 'Angemeldet · Account verwalten';
      b.onclick = () => accountDialog(user, slot);
      slot.append(b);
    } else if (user || hasLocalFavs()) {
      const a = document.createElement('a');
      a.className = 'btn ghost acc-btn';
      a.href = 'mein.html';
      a.textContent = 'Mein FloorTag';
      a.title = user ? 'Deine Teams, Playlisten und Sterne · Account' : 'Deine Sterne und Playlisten';
      slot.append(a);
    }
  }
}

if (typeof document !== 'undefined' && document.querySelector('[data-account]')) mountAccount();
