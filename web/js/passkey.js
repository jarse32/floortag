// ===== Passkeys (WebAuthn) =====
// Zweiter Weg zur Anmeldung neben dem Link per Mail. Hinzufügen nur angemeldet (Account-Dialog, Anmeldeseite),
// Anmelden ohne Adresse: Der Browser zeigt die Passkeys dieser Seite an, auf einem fremden Laptop auch einen QR-Code
// fürs Handy. Server: api/auth.php (Aktionen passkey_…), Prüfung in api/lib/webauthn.php.
import { esc } from './format.js';
import { authPost } from './account.js';

export const passkeysSupported = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials;

export const b64uToBuf = s => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4));
  return Uint8Array.from(bin, c => c.charCodeAt(0)).buffer;
};
export const bufToB64u = buf => {
  let bin = '';
  for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

// Fehler des Browsers in verständliche Sätze übersetzen
function browserError(e, creating) {
  if (e?.name === 'NotAllowedError' || e?.name === 'AbortError') return new Error('Abgebrochen. Es ist nichts passiert.');
  if (creating && e?.name === 'InvalidStateError') return new Error('Auf diesem Gerät gibt es schon einen Passkey für deinen Account.');
  if (e?.name === 'SecurityError') return new Error('Passkeys gehen nur auf tag.floorballdashboard.app (bzw. lokal unter localhost).');
  return new Error('Der Browser konnte keinen Passkey verwenden. Melde dich mit dem Link per Mail an.');
}

// Kann der Browser Passkeys direkt im Eingabefeld vorschlagen (autocomplete="… webauthn")?
export async function conditionalSupported() {
  try { return passkeysSupported() && !!(await PublicKeyCredential.isConditionalMediationAvailable?.()); } catch (e) { return false; }
}

// Anmelden; gibt den Account zurück. Mit conditional wartet die Anfrage still, bis jemand im Eingabefeld einen
// vorgeschlagenen Passkey wählt; abbrechen über signal (dann kommt ein Fehler mit name 'AbortError').
export async function loginWithPasskey({ conditional = false, signal } = {}) {
  const { options: o } = await authPost('passkey_login_options');
  if (signal?.aborted) throw Object.assign(new Error('Abgebrochen.'), { name: 'AbortError' });
  let cred;
  try {
    cred = await navigator.credentials.get({ ...(conditional ? { mediation: 'conditional' } : {}), signal, publicKey: { ...o,
      challenge: b64uToBuf(o.challenge), allowCredentials: (o.allowCredentials || []).map(c => ({ ...c, id: b64uToBuf(c.id) })) } });
  } catch (e) {
    if (signal?.aborted) throw Object.assign(new Error('Abgebrochen.'), { name: 'AbortError' });
    throw browserError(e, false);
  }
  const r = cred.response;
  const { user } = await authPost('passkey_login', { credential: { id: bufToB64u(cred.rawId), type: cred.type, response: {
    clientDataJSON: bufToB64u(r.clientDataJSON), authenticatorData: bufToB64u(r.authenticatorData),
    signature: bufToB64u(r.signature), userHandle: r.userHandle ? bufToB64u(r.userHandle) : null } } });
  return user;
}

// Passkey für den angemeldeten Account anlegen; gibt die neue Liste zurück
export async function addPasskey(name = '') {
  const { options: o } = await authPost('passkey_options');
  let cred;
  try {
    cred = await navigator.credentials.create({ publicKey: { ...o, challenge: b64uToBuf(o.challenge),
      user: { ...o.user, id: b64uToBuf(o.user.id) },
      excludeCredentials: (o.excludeCredentials || []).map(c => ({ ...c, id: b64uToBuf(c.id) })) } });
  } catch (e) { throw browserError(e, true); }
  const { passkeys } = await authPost('passkey_add', { handle: o.user.id, name, credential: { id: bufToB64u(cred.rawId), type: cred.type,
    response: { clientDataJSON: bufToB64u(cred.response.clientDataJSON), attestationObject: bufToB64u(cred.response.attestationObject) } } });
  return passkeys;
}

const dateDe = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }); };

// Bereich „Passkeys“ im Account (Dialog und Anmeldeseite)
export function mountPasskeys(el) {
  if (!el) return;
  let list = null;
  let msg = '';
  let warn = false;
  let editing = null;
  const render = () => {
    const rows = (list || []).map(p => editing === p.id
      ? `<li class="pk-row"><input class="pk-name" maxlength="80" value="${esc(p.name)}" aria-label="Name des Passkeys">
          <button class="btn ghost" data-pk="save" data-id="${p.id}">Speichern</button><button class="btn ghost" data-pk="cancel">Abbrechen</button></li>`
      : `<li class="pk-row"><span class="pk-label"><strong>${esc(p.name)}</strong>
          <span class="note">angelegt ${esc(dateDe(p.created))}${p.last_used ? ` · zuletzt benutzt ${esc(dateDe(p.last_used))}` : ' · noch nicht benutzt'}${p.synced ? ' · auf deinen Geräten abgeglichen' : ''}</span></span>
          <button class="btn ghost" data-pk="edit" data-id="${p.id}">Umbenennen</button>
          <button class="btn ghost acc-danger" data-pk="delete" data-id="${p.id}">Entfernen</button></li>`).join('');
    el.innerHTML = `<h3 class="pk-head">Passkeys</h3>
      <p class="note">Mit einem Passkey meldest du dich per Face ID, Fingerabdruck oder Geräte-PIN an, ohne Mail. Auf einem fremden Laptop scannst du dafür einen QR-Code mit dem Handy. Der Link per Mail geht weiterhin.</p>
      ${list === null ? '<p class="note">Wird geladen …</p>' : list.length ? `<ul class="pk-list">${rows}</ul>` : ''}
      ${passkeysSupported() ? '<div class="acc-actions"><button class="btn ghost" data-pk="add">Passkey hinzufügen</button></div>'
        : '<p class="note">Dieser Browser kann keine Passkeys.</p>'}
      <p class="note pk-msg ${warn ? 'warn' : ''}" role="status">${esc(msg)}</p>`;
    el.querySelector('.pk-name')?.focus();
  };
  const run = async (fn, ok = '') => {
    el.querySelectorAll('button').forEach(b => { b.disabled = true; });
    try { list = await fn(); msg = ok; warn = false; editing = null; } catch (e) { msg = e.message; warn = true; }
    render();
  };
  el.onclick = (ev) => {
    const b = ev.target.closest('[data-pk]');
    if (!b) return;
    const id = Number(b.dataset.id);
    if (b.dataset.pk === 'add') return run(() => addPasskey(), 'Passkey angelegt. Ab jetzt kannst du dich damit anmelden.');
    if (b.dataset.pk === 'edit') { editing = id; msg = ''; return render(); }
    if (b.dataset.pk === 'cancel') { editing = null; return render(); }
    if (b.dataset.pk === 'save') {
      const name = el.querySelector('.pk-name').value;
      return run(async () => (await authPost('passkey_rename', { id, name })).passkeys);
    }
    if (b.dataset.pk === 'delete') return run(async () => (await authPost('passkey_delete', { id })).passkeys,
      'Entfernt. Auf dem Gerät bzw. im Passwortmanager steht der Passkey noch, bis du ihn dort löschst; anmelden kann er sich nicht mehr.');
  };
  el.onkeydown = (ev) => {
    if (!ev.target.classList.contains('pk-name')) return;
    if (ev.key === 'Enter') el.querySelector('[data-pk="save"]')?.click();
    if (ev.key === 'Escape') { ev.stopPropagation(); editing = null; render(); }
  };
  render();
  run(async () => (await authPost('passkey_list')).passkeys);
}
