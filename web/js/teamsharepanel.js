// ===== Bereich „Im Team teilen“ in der Spielansicht (Etappe 4, Schritt 5b) =====
// Angemeldet lässt sich der eigene Stand eines Spiels für eigene Teams freigeben: Mitglieder sehen ihn
// live und nur lesend (Szenen-Seite, Teamseite). Ohne Anmeldung bleibt der Bereich verborgen.
import { cloudUser, fetchShareTeams, setShare } from './cloud.js';
import { esc } from './format.js';

export function mountTeamShare(section, { current, toast }) {
  const panel = section.querySelector('[data-panel]');
  let shown = null; // Spiel und Video, für die der Bereich gerade gilt

  async function refresh() {
    const cur = current();
    const user = await cloudUser();
    if (!user || !cur) { section.hidden = true; return; }
    const key = `${cur.gameId}:${cur.videoId}`;
    shown = key;
    let info;
    try { info = await fetchShareTeams(cur.gameId, cur.videoId); }
    catch (e) { if (shown === key) section.hidden = true; return; }
    if (shown !== key) return;
    section.hidden = false;
    panel.innerHTML = render(info);
  }

  function render({ teams }) {
    if (!teams.length) return `<p class="note">Du bist noch in keinem Team. <a href="team.html">Team anlegen oder beitreten</a></p>`;
    const n = teams.filter(t => t.shared).length;
    return `<p class="note">Mitglieder deines Teams sehen deinen Stand dieses Spiels mit Tags, Torbeschreibungen und Aufstellungen, immer den aktuellen und nur lesend, z. B. auf der Szenen-Seite. Jugendspieler erscheinen dort nur mit Rückennummer.</p>
      <div class="ts-teams">${teams.map(t => `<label class="check"><input type="checkbox" data-share-team="${t.id}" ${t.shared ? 'checked' : ''}> Für „${esc(t.name)}“ freigeben</label>`).join('')}</div>
      ${n ? `<p class="note ts-on">Freigegeben für ${n === 1 ? 'ein Team' : `${n} Teams`}. Haken raus nimmt die Freigabe sofort zurück.</p>` : ''}`;
  }

  panel.addEventListener('change', async e => {
    const box = e.target.closest('[data-share-team]'); const cur = current();
    if (!box || !cur) return;
    const on = box.checked, team = Number(box.dataset.shareTeam);
    box.disabled = true;
    try {
      const info = await setShare(cur.gameId, cur.videoId, team, on);
      panel.innerHTML = render(info);
      const name = (info.teams.find(t => t.id === team) || {}).name || 'das Team';
      toast(on ? `Dein Stand ist jetzt für „${name}“ sichtbar.` : `Freigabe für „${name}“ zurückgenommen.`);
    } catch (err) {
      box.checked = !on; box.disabled = false;
      toast(err.message);
    }
  });

  return { refresh };
}
