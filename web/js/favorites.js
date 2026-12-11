// ===== Sterne („Griffbereit“ auf Mein FloorTag) =====
// Ohne DOM und ohne localStorage: Sterne bauen, prüfen, abgleichen. Gespeichert wird in favstore.js.
//
// Stern: { k, t, title, sub, href, at, item? }
//   k     Schlüssel, beginnt mit der Art: pl:<ID> (eigene Playlist), tpl:<Account>.<ID> (Playlist aus dem Team),
//         cpl:<ID> (Community-Playlist), game:<Spiel>:<Video>, scene:<Herkunft wie originKey in playlist.js>
//   href  Link auf eine eigene Seite (./?… oder szenen.html?…)
//   item  nur bei Szenen: Momentaufnahme wie ein Playlist-Eintrag (ohne Notiz), damit daraus eine Playlist wird
// Der Server bereinigt dasselbe (ft_fav_clean in api/lib/favorites.php); ändert sich das Format, beide Stellen ändern.
import { itemOf, originKey, createPlaylist, newId, cleanPlaylist } from './playlist.js';

export const FAVS_MAX = 500;
export const KINDS = ['pl', 'tpl', 'cpl', 'game', 'scene'];
export const KIND_LABEL = { pl: 'Playlist', tpl: 'Playlist aus dem Team', cpl: 'Community-Playlist', game: 'Spiel', scene: 'Szene' };
const HREF_RE = /^(\.\/\?|szenen\.html\?)[^\s"'<>\\]*$/;
const VIDEO_RE = /^[\w-]{11}$/;
const ISO_RE = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/;
const str = (v, max) => (typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, max) : '');
const dateDe = d => (/^\d{4}-\d\d-\d\d/.test(d || '') ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '');
const nowIso = () => new Date().toISOString();

// ===== Sterne bauen =====
const plMeta = n => `${n} ${n === 1 ? 'Szene' : 'Szenen'}`;
export const favPlaylist = (pl, at = nowIso()) => ({ k: `pl:${pl.id}`, t: 'pl', title: pl.name, sub: plMeta(pl.items ? pl.items.length : 0),
  href: `szenen.html?playlist=${encodeURIComponent(pl.id)}`, at });
export const favTeamPlaylist = (p, at = nowIso()) => ({ k: `tpl:${p.von}.${p.id}`, t: 'tpl', title: p.name || 'Playlist',
  sub: `${plMeta(p.items || 0)} · Team „${p.team_name || ''}“`, href: `szenen.html?playlist=${encodeURIComponent(p.id)}&von=${encodeURIComponent(p.von)}`, at });
export const favCommunityPlaylist = (p, at = nowIso()) => ({ k: `cpl:${p.id}`, t: 'cpl', title: p.name || 'Playlist',
  sub: `${plMeta(p.items || 0)}${p.teams && p.teams.length ? ` · ${p.teams.join(', ')}` : ''}`, href: `szenen.html?cpl=${encodeURIComponent(p.id)}`, at });

// Spiel: g = { gameId, video, home, guest, date, result, league }; href ändert den Link (z. B. freigegebener Stand im Team)
export function favGame(g, href = null, at = nowIso()) {
  const v = VIDEO_RE.test(g.video || '') ? g.video : null;
  return { k: `game:${g.gameId}:${v || 'ohne-video'}`, t: 'game',
    title: g.home && g.guest ? `${g.home} – ${g.guest}` : `Spiel ${g.gameId}`,
    sub: [dateDe(g.date), g.result, g.league].filter(Boolean).join(' · '),
    href: href || `./?spiel=${encodeURIComponent(g.gameId)}${v ? `&video=${v}` : ''}`, at };
}

// Szene der Seite „Szenen“ (bzw. aus einer Playlist): team = Team, aus dessen Sicht sie gezeigt wird
export function favScene(scene, team, at = nowIso()) {
  const item = itemOf(scene, team);
  delete item.id; delete item.note;
  const l = Object.fromEntries(item.labels);
  const where = [l.Abschnitt, l.Spielzeit].filter(Boolean).join(' ');
  const t = Math.max(0, Math.round(item.s));
  return { k: `scene:${originKey(item)}`, t: 'scene', title: item.code || 'Szene',
    sub: [dateDe(item.date), item.team && item.opp ? `${item.team} ${item.home ? 'gegen' : 'bei'} ${item.opp}` : '', item.result, where].filter(Boolean).join(' · '),
    href: `./?spiel=${item.g}&video=${item.v}&t=${t}${item.ev != null ? `&e=${item.ev}` : ''}&modus=ansehen`, at, item };
}

// ===== Prüfen =====
export function cleanFav(f) {
  if (!f || typeof f !== 'object' || typeof f.k !== 'string' || f.k.length > 200 || /[\x00-\x1f\x7f]/.test(f.k)) return null;
  const kind = f.k.slice(0, f.k.indexOf(':'));
  if (!KINDS.includes(kind) || f.t !== kind || f.k.length <= kind.length + 1) return null;
  if (typeof f.href !== 'string' || f.href.length > 600 || !HREF_RE.test(f.href)) return null;
  const out = { k: f.k, t: kind, title: str(f.title, 160), sub: str(f.sub, 240), href: f.href, at: ISO_RE.test(f.at || '') ? f.at : nowIso() };
  if (!out.title) return null;
  if (kind === 'scene') {
    if (!f.item || typeof f.item !== 'object' || !VIDEO_RE.test(f.item.v || '')) return null;
    out.item = f.item;
  }
  return out;
}
export const cleanFavs = list => {
  const seen = new Map();
  for (const f of Array.isArray(list) ? list : []) { const c = cleanFav(f); if (c && !seen.has(c.k)) seen.set(c.k, c); }
  return [...seen.values()];
};
export const sortFavs = list => list.slice().sort((a, b) => b.at.localeCompare(a.at) || a.k.localeCompare(b.k));

// ===== Abgleich mit dem Account =====
// Dreiwege über die Schlüssel: base = Schlüssel beim letzten Abgleich (null ohne Basis, z. B. erster Abgleich oder
// anderer Account im selben Browser). Bleibt, was auf beiden Seiten da ist oder seit der Basis auf einer Seite dazukam;
// was seit der Basis auf einer Seite weggenommen wurde, fällt weg. Ohne Basis: alles von beiden Seiten.
// Gibt { list, add: [Sterne für den Server], remove: [Schlüssel für den Server] } zurück.
export function planFavs({ base, local, remote }) {
  const B = new Set(base || []);
  const L = new Map(cleanFavs(local).map(f => [f.k, f]));
  const R = new Map(cleanFavs(remote).map(f => [f.k, f]));
  const keep = new Map();
  for (const [k, f] of L) if (R.has(k) || !B.has(k)) keep.set(k, f);       // hier da: bleibt, außer anderswo weggenommen
  for (const [k, f] of R) if (!keep.has(k) && !B.has(k) && !L.has(k)) keep.set(k, f); // anderswo dazugekommen
  for (const [k, f] of R) if (keep.has(k) && L.has(k) && !B.has(k)) keep.set(k, L.get(k).at >= f.at ? L.get(k) : f);
  const list = sortFavs([...keep.values()]).slice(0, FAVS_MAX);
  const final = new Set(list.map(f => f.k));
  return {
    list,
    add: list.filter(f => !R.has(f.k) || JSON.stringify(R.get(f.k)) !== JSON.stringify(f)),
    remove: [...R.keys()].filter(k => !final.has(k))
  };
}

// ===== Aus Sternen eine Playlist =====
// Alle Szenen-Sterne (älteste zuerst, so wie sie gesammelt wurden) als neue Playlist
export function favsToPlaylist(favs, name, now = nowIso(), rand = Math.random) {
  const pl = createPlaylist(name, now, rand);
  const scenes = favs.filter(f => f.t === 'scene' && f.item).sort((a, b) => a.at.localeCompare(b.at));
  pl.items = scenes.map(f => ({ ...f.item, id: newId(8, rand), note: '' }));
  return cleanPlaylist(pl);
}
