// ===== Bereich „Für die Community veröffentlichen“ in der Spielansicht (Modus Analyse) =====
// Angemeldet lässt sich die eigene Tag-Ebene eines Videos als Momentaufnahme ohne Personenbezug veröffentlichen
// (communityLayer). Jede Veröffentlichung ist eine neue Version; „Zurückziehen“ löscht alle Versionen.
// Ohne Anmeldung bleibt der Bereich verborgen (wie „Im Team teilen“).
import { cloudUser } from './cloud.js';
import { communityLayer, communityDropped, communityStats, sameLayer } from './community.js';
import { fetchMyCommunity, fetchCommunityLayer, publishCommunity, withdrawCommunity } from './communitystore.js';
import { esc, ago } from './format.js';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function mountCommunity(section, { current, toast, noSyncHint = 'Veröffentliche zuerst oben den Sync dieses Videos. Ohne ihn fehlen den anderen die Zeiten der Tore.' }) {
  const panel = section.querySelector('[data-panel]');
  let info = null; // { key, mine, data } für Spiel und Video, die gerade gelten
  let busy = false;

  async function refresh() {
    const cur = current();
    const user = await cloudUser();
    if (!user || !cur || !/^[\w-]{11}$/.test(cur.videoId)) { section.hidden = true; info = null; return; }
    const key = `${cur.gameId}:${cur.videoId}`;
    info = { key, mine: undefined, data: null };
    let mine = null, data = null;
    try {
      mine = await fetchMyCommunity(cur.videoId);
      if (mine && !mine.hidden) data = ((await fetchCommunityLayer(mine.id)) || {}).data || null;
    } catch (e) { if (info && info.key === key) section.hidden = true; return; }
    if (!info || info.key !== key) return;
    info = { key, mine, data };
    section.hidden = false;
    update();
  }

  // Neu zeichnen ohne Anfrage (nach jeder Änderung am eigenen Stand)
  function update() {
    const cur = current();
    if (!info || info.mine === undefined || !cur || `${cur.gameId}:${cur.videoId}` !== info.key) return;
    panel.innerHTML = render(cur, info);
  }

  function render(cur, { mine, data }) {
    const layer = communityLayer(cur.layer), stats = communityStats(layer), dropped = communityDropped(cur.layer);
    const gone = [dropped.players && `die Spieler an ${plural(dropped.players, 'Tag', 'Tags')}`,
      dropped.comments && plural(dropped.comments, 'Kommentar', 'Kommentare'), dropped.lineups && plural(dropped.lineups, 'Aufstellung', 'Aufstellungen'),
      dropped.tags && plural(dropped.tags, 'Torhüter- bzw. Sonder-Tag', 'Torhüter- bzw. Sonder-Tags')].filter(Boolean);
    const what = `<p class="note">Andere sehen deine Tags und Torbeschreibungen dann auf der Szenen-Seite, als „Community“ und ohne deinen Namen oder deine Adresse. Veröffentlicht wird eine Momentaufnahme: Was du danach änderst, bleibt bei dir, bis du eine neue Version veröffentlichst.</p>
      <p class="note">Enthalten: Code, Team, Zeit, Ergebnis, Ort, Schussposition und Torbeschreibungen (${plural(stats.tags, 'Tag', 'Tags')}, ${plural(stats.goals, 'beschriebenes Tor', 'beschriebene Tore')}). Nie enthalten: Spieler, auch keine Rückennummern, Aufstellungen, Torhüter und Kommentare${gone.length ? ` – hier fallen weg: ${esc(gone.join(', '))}` : ''}.</p>
      <p class="note">Es gelten die <a href="nutzungsbedingungen.html" target="_blank">Nutzungsbedingungen</a>: sachlich, nach bestem Wissen, nichts Rechtswidriges. Andere können veröffentlichte Tags übernehmen und weiterverwenden.</p>`;
    if (mine && mine.hidden) return `${what}<p class="note warn">Deine Community-Ebene zu diesem Video wurde nach einer Meldung ausgeblendet. Andere sehen sie nicht mehr. Du kannst sie zurückziehen; bei Fragen schreib an den Betreiber (Impressum).</p>
      <div class="actions"><button class="btn small quiet" data-cm-withdraw>Zurückziehen</button></div>`;
    if (!cur.hasPublishedSync) return `${what}<p class="note">${noSyncHint}</p>`;
    const empty = !stats.tags && !stats.goals;
    if (!mine) return `${what}<div class="actions"><button class="btn small" data-cm-publish ${empty || busy ? 'disabled' : ''}>Für die Community veröffentlichen</button></div>
      ${empty ? '<p class="note">Noch nichts dabei, was sich ohne Personenbezug veröffentlichen lässt.</p>' : ''}`;
    const same = data && sameLayer(data, layer);
    return `${what}<p class="note ts-on">Veröffentlicht als Version ${mine.version}, ${esc(ago(mine.updated))} · ${plural(mine.tags, 'Tag', 'Tags')}, ${plural(mine.goals, 'beschriebenes Tor', 'beschriebene Tore')}.
      ${same ? 'Dein Stand ist seitdem unverändert.' : 'Dein Stand hat sich seitdem geändert.'}</p>
      <div class="actions">${same ? '' : `<button class="btn small" data-cm-publish ${empty || busy ? 'disabled' : ''}>Neue Version veröffentlichen</button>`}
        <button class="btn small quiet" data-cm-withdraw ${busy ? 'disabled' : ''}>Zurückziehen</button></div>`;
  }

  panel.addEventListener('click', async e => {
    const cur = current();
    if (!cur || !info || busy) return;
    if (e.target.closest('[data-cm-publish]')) {
      if (!info.mine && !confirm('Deine Tags und Torbeschreibungen zu diesem Video für alle sichtbar machen? Spieler, Aufstellungen und Kommentare bleiben bei dir.')) return;
      busy = true; update();
      try {
        const r = await publishCommunity(cur.videoId, cur.gameId, cur.layer);
        toast(`Für die Community veröffentlicht, Version ${r.version}.`);
      } catch (err) { toast(`Veröffentlichen hat nicht geklappt: ${err.message}`); }
      busy = false; refresh();
    } else if (e.target.closest('[data-cm-withdraw]')) {
      if (!confirm('Deine Community-Ebene zu diesem Video mit allen Versionen löschen? Dein eigener Stand bleibt.')) return;
      busy = true; update();
      try { await withdrawCommunity(cur.videoId); toast('Community-Ebene zurückgezogen.'); }
      catch (err) { toast(`Zurückziehen hat nicht geklappt: ${err.message}`); }
      busy = false; refresh();
    }
  });

  return { refresh, update };
}
