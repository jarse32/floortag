// ===== Sterne speichern: im Browser und, angemeldet, am Account =====
// Im Browser: floortag-favs = [Stern] (favorites.js). Ohne Account bleibt es dabei.
// Angemeldet gleicht der Browser mit api/favorites.php ab (planFavs): beim Laden der Seite, beim Zurückkehren in den
// Tab und kurz nach jeder Änderung. Basis: floortag-favbase = { u: Account, keys: [Schlüssel beim letzten Abgleich] }.
//
// Knöpfe: favButton(stern) gibt das HTML eines ☆/★-Knopfs zurück und merkt sich den Stern; ein Klick irgendwo auf der
// Seite schaltet ihn um (ein Zuhörer für alle Knöpfe), alle Knöpfe mit demselben Schlüssel ziehen mit.
import { cleanFavs, sortFavs, planFavs, FAVS_MAX } from './favorites.js';
import { cloudUser } from './cloud.js';

const KEY = 'floortag-favs';
const BASE = 'floortag-favbase';
const API = 'api/favorites.php';
const PUSH_DELAY_MS = 800;

const parse = s => { try { return s == null ? null : JSON.parse(s); } catch (e) { return null; } };
const listeners = new Set();
export function onFavsChanged(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const notify = () => listeners.forEach(fn => { try { fn(); } catch (e) { /* ignorieren */ } });

export function listFavs() { try { return sortFavs(cleanFavs(parse(localStorage.getItem(KEY)))); } catch (e) { return []; } }
export const isFav = k => listFavs().some(f => f.k === k);
function writeFavs(list) { localStorage.setItem(KEY, JSON.stringify(sortFavs(list))); }

// Stern setzen bzw. wegnehmen; gibt true zurück, wenn er danach gesetzt ist
export function toggleFav(fav) {
  const list = listFavs();
  const on = !list.some(f => f.k === fav.k);
  if (on && list.length >= FAVS_MAX) throw new Error(`Mehr als ${FAVS_MAX} Sterne gehen nicht. Nimm erst ein paar weg.`);
  writeFavs(on ? [{ ...fav, at: new Date().toISOString() }, ...list] : list.filter(f => f.k !== fav.k));
  afterChange();
  return on;
}
export function removeFav(k) {
  writeFavs(listFavs().filter(f => f.k !== k));
  afterChange();
}
function afterChange() {
  refreshButtons();
  notify();
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => syncFavs().catch(() => {}), PUSH_DELAY_MS);
}
let pushTimer = null;

// ===== Abgleich =====
let running = null;
// Gibt { changed } zurück oder null ohne Anmeldung
export function syncFavs() {
  running = (running || Promise.resolve()).then(syncOnce, syncOnce);
  return running;
}
async function syncOnce() {
  const user = await cloudUser();
  if (!user) return null;
  const r = await fetch(API, { credentials: 'same-origin', cache: 'no-store' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Fehler ${r.status}`);
  const b = parse(localStorage.getItem(BASE));
  const before = JSON.stringify(listFavs());
  const plan = planFavs({ base: b && b.u === user.id ? b.keys : null, local: listFavs(), remote: d.favorites || [] });
  let list = plan.list;
  if (plan.add.length || plan.remove.length) {
    const w = await fetch(API, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'apply', add: plan.add, remove: plan.remove }) });
    const wd = await w.json().catch(() => ({}));
    if (!w.ok) throw new Error(wd.error || `Fehler ${w.status}`);
    list = cleanFavs(wd.favorites);
  }
  writeFavs(list);
  localStorage.setItem(BASE, JSON.stringify({ u: user.id, keys: list.map(f => f.k) }));
  const changed = JSON.stringify(listFavs()) !== before;
  if (changed) { refreshButtons(); notify(); }
  return { changed };
}

// ===== Knöpfe =====
const known = new Map(); // Schlüssel → Stern (für den Klick)
const STAR_OFF = '☆', STAR_ON = '★';
const escAttr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
export function favButton(fav, { small = false } = {}) {
  known.set(fav.k, fav);
  const on = isFav(fav.k);
  return `<button type="button" class="fav-star${small ? ' small' : ''}" data-fav="${escAttr(fav.k)}" aria-pressed="${on}"
    title="${on ? 'Stern entfernen' : 'Mit Stern merken (Mein FloorTag → Griffbereit)'}" aria-label="${on ? 'Stern entfernen' : 'Mit Stern merken'}">${on ? STAR_ON : STAR_OFF}</button>`;
}
function refreshButtons() {
  if (typeof document === 'undefined') return;
  const on = new Set(listFavs().map(f => f.k));
  document.querySelectorAll('[data-fav]').forEach(b => {
    const s = on.has(b.dataset.fav);
    b.setAttribute('aria-pressed', String(s));
    b.textContent = s ? STAR_ON : STAR_OFF;
    b.title = s ? 'Stern entfernen' : 'Mit Stern merken (Mein FloorTag → Griffbereit)';
    b.setAttribute('aria-label', s ? 'Stern entfernen' : 'Mit Stern merken');
  });
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-fav]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const fav = known.get(b.dataset.fav) || listFavs().find(f => f.k === b.dataset.fav);
    if (!fav) return;
    try { toggleFav(fav); } catch (err) { alert(err.message); }
  }, true);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncFavs().catch(() => {}); });
  syncFavs().catch(() => {});
}
