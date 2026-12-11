// ===== Seite „Anmelden“ (anmelden.html) =====
// Zustände: Adresse eingeben → Mail ist unterwegs; Link aus der Mail (#code=…) → „Jetzt anmelden“; angemeldet.
// Der Link meldet nicht sofort an, sondern erst nach dem Klick: Virenscanner von Mailprogrammen rufen Links vorab auf
// und würden den Einmal-Code sonst verbrauchen. Der Code steht hinter #, erreicht also kein Serverprotokoll.
import { esc } from './format.js';
import { fetchUser, authPost, rememberReturn, takeReturn, renderAccountPanel } from './account.js';
import { syncAll } from './cloud.js';
import { passkeysSupported, conditionalSupported, loginWithPasskey } from './passkey.js';

const body = document.getElementById('loginBody');
const show = html => { stopSuggest(); body.innerHTML = html; };

// Passkey-Vorschlag im Adressfeld (mediation: 'conditional'): Die Anfrage wartet still, bis jemand im Feld einen
// Passkey wählt. Die Challenge gilt 5 Minuten, deshalb wird die Anfrage alle 4 Minuten erneuert. Jeder Zustandswechsel
// der Seite (show) und der Knopf „Mit Passkey anmelden“ brechen sie ab, sonst lehnt der Browser die zweite Anfrage ab.
const SUGGEST_RENEW_MS = 4 * 60 * 1000;
let suggest = null;
function stopSuggest() {
  if (!suggest) return;
  clearTimeout(suggest.timer);
  suggest.ctrl.abort();
  suggest = null;
}
async function startSuggest() {
  stopSuggest();
  if (!(await conditionalSupported()) || !document.getElementById('email')) return;
  const mine = suggest = { ctrl: new AbortController(), timer: setTimeout(() => { if (suggest === mine) startSuggest(); }, SUGGEST_RENEW_MS) };
  try {
    const user = await loginWithPasskey({ conditional: true, signal: mine.ctrl.signal });
    if (suggest === mine) { suggest = null; clearTimeout(mine.timer); }
    loggedIn(user, true);
  } catch (e) {
    if (e.name === 'AbortError' || suggest !== mine) return;  // abgebrochen oder erneuert
    clearTimeout(mine.timer);
    suggest = null;
    requestForm(document.getElementById('email')?.value || '', e.message);
  }
}

function requestForm(email = '', error = '') {
  show(`<h1>Anmelden</h1>
    <p>Gib deine E-Mail-Adresse ein. Du bekommst einen Link, mit dem du dich ohne Passwort anmeldest.</p>
    <form id="reqForm" class="login-form">
      <label for="email">E-Mail-Adresse</label>
      <input id="email" type="email" name="email" autocomplete="email webauthn" required maxlength="254" value="${esc(email)}">
      <button class="btn" type="submit">Link anfordern</button>
    </form>
    <p class="note ${error ? 'warn' : ''}" role="status">${esc(error)}</p>
    ${passkeysSupported() ? `<div class="login-passkey">
      <p>Du hast schon einen Passkey angelegt? Dann geht es ohne Mail, mit Face ID, Fingerabdruck oder per QR-Code vom Handy. Viele Browser schlagen den Passkey auch direkt im Adressfeld vor.</p>
      <div class="acc-actions"><button class="btn ghost" id="passkeyBtn">Mit Passkey anmelden</button></div>
    </div>` : ''}`);
  document.getElementById('passkeyBtn')?.addEventListener('click', async (ev) => {
    ev.currentTarget.disabled = true;
    stopSuggest();
    try {
      loggedIn(await loginWithPasskey(), true);
    } catch (e) {
      requestForm(document.getElementById('email')?.value || email, e.message);
    }
  });
  const form = document.getElementById('reqForm');
  form.email.focus();
  startSuggest();
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    stopSuggest();
    const btn = form.querySelector('button');
    btn.disabled = true;
    const addr = form.email.value.trim();
    try {
      await authPost('request', { email: addr });
      sent(addr);
    } catch (e) {
      requestForm(addr, e.message);
    }
  };
}

function sent(addr) {
  show(`<h1>Schau in dein Postfach</h1>
    <p>Wir haben einen Link an <strong>${esc(addr)}</strong> geschickt. Er gilt 15 Minuten und nur einmal.</p>
    <p class="note">Nichts angekommen? Schau im Spam-Ordner nach und prüf die Adresse. Mehr als drei Mails pro Stunde an dieselbe Adresse verschicken wir nicht.</p>
    <div class="acc-actions"><button class="btn ghost" id="otherAddr">Andere Adresse eingeben</button></div>`);
  document.getElementById('otherAddr').onclick = () => requestForm(addr);
}

function redeem(code) {
  show(`<h1>Anmelden</h1>
    <p>Klick auf „Jetzt anmelden“, um dich in diesem Browser anzumelden.</p>
    <div class="acc-actions"><button class="btn" id="verifyBtn">Jetzt anmelden</button></div>
    <p class="note" role="status"></p>`);
  const btn = document.getElementById('verifyBtn');
  btn.focus();
  btn.onclick = async () => {
    btn.disabled = true;
    try {
      const { user } = await authPost('verify', { code });
      loggedIn(user, true);
    } catch (e) {
      requestForm('', e.message);
    }
  };
}

function loggedIn(user, fresh = false) {
  const back = takeReturn(), target = back === './' ? 'mein.html' : back;
  show(`<h1>${fresh ? 'Du bist angemeldet' : 'Dein Account'}</h1><div id="accPanel"></div>
    <div class="acc-actions"><a class="btn" href="${esc(target)}">${back === './' ? 'Zu „Mein FloorTag“' : 'Weiter, wo du warst'}</a>
    ${back === './' ? '' : '<a class="btn ghost" href="mein.html">Mein FloorTag</a>'}<a class="btn ghost" href="team.html">Deine Teams</a></div>`);
  renderAccountPanel(document.getElementById('accPanel'), user, { onChange: () => setTimeout(() => requestForm(), 1500),
    extra: fresh && passkeysSupported() ? '<p class="note">Tipp: Leg unten einen Passkey an, dann brauchst du beim nächsten Mal keine Mail.</p>' : '' });
  if (fresh) firstSync();
}
// Gleich nach der Anmeldung die Stände dieses Browsers mit dem Account abgleichen (cloud.js)
async function firstSync() {
  const panel = document.getElementById('accPanel');
  const note = document.createElement('p');
  note.className = 'note'; note.setAttribute('role', 'status');
  note.textContent = 'Deine Stände werden mit dem Account abgeglichen …';
  panel.after(note);
  try {
    const r = await syncAll();
    if (!r) { note.remove(); return; }
    const parts = [];
    if (r.pushed) parts.push(`${r.pushed} ${r.pushed === 1 ? 'Spiel' : 'Spiele'} aus diesem Browser hochgeladen`);
    if (r.changedLocal) parts.push(`${r.changedLocal} von deinen anderen Geräten übernommen`);
    note.textContent = parts.length ? `Abgeglichen: ${parts.join(', ')}.` : 'Abgeglichen. Deine Stände sind auf dem aktuellen Stand.';
  } catch (e) {
    note.textContent = 'Der Abgleich klappt gerade nicht. Er läuft beim nächsten Öffnen eines Spiels oder der Übersicht erneut.';
  }
}

async function init() {
  const code = new URLSearchParams(location.hash.slice(1)).get('code');
  if (code) {
    history.replaceState(null, '', location.pathname); // Code nicht im Verlauf stehen lassen
    return redeem(code);
  }
  if (document.referrer) rememberReturn(document.referrer);
  const { available, user } = await fetchUser();
  if (!available) return show('<h1>Anmelden</h1><p>Die Anmeldung ist gerade nicht erreichbar. Versuch es später noch einmal.</p>');
  if (user) return loggedIn(user);
  requestForm();
}

init();
// Link aus der Mail in einem Tab, in dem die Seite schon offen ist: nur der Teil hinter # ändert sich
addEventListener('hashchange', () => { if (location.hash.includes('code=')) init(); });
