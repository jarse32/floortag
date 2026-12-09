// ===== Sicherung aller Stände eines Browsers =====
// „Alle Stände sichern“ in der Übersicht schreibt alle Spiele dieses Browsers in eine Datei,
// „Sicherung einspielen“ führt sie Spiel für Spiel mit dem eigenen Stand zusammen (z. B. zweiter Browser, neues Gerät).
// Ohne DOM: arbeitet auf einfachen Objekten { Schlüssel: Text } wie im localStorage.
//
// Gesichert werden:
//   floortag:<Spiel>:<Video>        Sync-Ebene
//   floortag-tags:<Spiel>:<Video>   Tag-Ebene
//   floortag-meta:<Spiel>:<Video>   Eckdaten und Fortschritt (für die Übersicht)
//   floortag-video:<Spiel>          von Hand gewähltes Video
//   floortag-publish:<Video>        Bearbeitungsschlüssel veröffentlichter Syncs
//   floortag-playlist:<ID>          Playlisten (fehlende kommen dazu, vorhandene bleiben)
// Vorlieben (Modus, Zustimmung zu YouTube, Präsentieren …) bleiben im jeweiligen Browser.

import { mergeTagLayer } from './merge.js';

export const BACKUP_FORMAT = 'floortag-backup';
const GAME_KEY = /^floortag(-tags|-meta)?:(\d+):(.+)$/;
const OTHER_KEY = /^floortag-(video:\d+|publish:[\w-]+|playlist:[\w-]{12})$/;

export const isBackupKey = k => GAME_KEY.test(k) || OTHER_KEY.test(k);

const parse = s => { try { return JSON.parse(s); } catch (e) { return null; } };

// store: { Schlüssel: Text } (alle Einträge des localStorage)
export function buildBackup(store, created = new Date().toISOString()) {
  const items = {};
  for (const [k, v] of Object.entries(store)) if (isBackupKey(k) && typeof v === 'string') items[k] = v;
  const games = new Set(Object.keys(items).map(k => k.match(GAME_KEY)).filter(Boolean).map(m => `${m[2]}:${m[3]}`));
  return { format: BACKUP_FORMAT, version: 1, created, games: games.size, items };
}

export function readBackup(d) {
  if (!d || d.format !== BACKUP_FORMAT) throw new Error('Das ist keine FloorTag-Sicherung. Sie entsteht in der Übersicht über „Alle Stände sichern“.');
  if ((d.version || 1) > 1) throw new Error('Diese Sicherung stammt aus einer neueren FloorTag-Version.');
  const items = {};
  for (const [k, v] of Object.entries(d.items || {})) if (isBackupKey(k) && typeof v === 'string') items[k] = v;
  return items;
}

// Gibt es eigene Sync-Arbeit (Drittel, Ereignisse, Anker, „nicht im Video“)? Übernommene Ligalängen zählen nicht.
function hasSyncWork(s) {
  const filled = o => !!o && typeof o === 'object' && Object.keys(o).length > 0;
  return !!s && (filled(s.periods) || filled(s.placed) || filled(s.anchors) || filled(s.missing));
}
// Nur die Sync-Ebene vergleichen, nicht Einstellungen wie Vorlauf oder Jugendschutz
const SYNC_FIELDS = ['periods', 'placed', 'anchors', 'missing', 'gsFix', 'ppStart'];
const syncOf = s => JSON.stringify(SYNC_FIELDS.map(f => (s && s[f]) || {}));

const tagLayer = s => {
  const d = parse(s);
  if (!d) return { tags: [], complete: {}, lineups: {}, goalDesc: {} };
  if (Array.isArray(d)) return { tags: d, complete: {}, lineups: {}, goalDesc: {} };
  return { tags: d.tags || [], complete: d.complete || {}, lineups: d.lineups || {}, goalDesc: d.goalDesc || {} };
};
const tagCount = l => l.tags.length + Object.keys(l.lineups).length + Object.keys(l.goalDesc).length + Object.keys(l.complete).length;

// Plant das Einspielen. own: eigener Stand { Schlüssel: Text }, items: aus readBackup.
// Gibt { writes: { Schlüssel: Text oder null zum Löschen }, report } zurück; geschrieben wird hier nichts.
// report.games: pro Spiel und Video { gameId, video, label, status: 'new'|'merged'|'same', … }
export function planImport(own, items) {
  const writes = {}, games = new Map();
  const game = (g, v) => {
    const k = `${g}:${v}`;
    if (!games.has(k)) games.set(k, { gameId: Number(g), video: v, status: 'same', tagsAdded: 0, filled: 0, syncTaken: false, syncKept: false, conflicts: [] });
    return games.get(k);
  };
  for (const [k, theirs] of Object.entries(items)) {
    const m = k.match(GAME_KEY);
    if (!m) continue;
    const [, kind = '', g, v] = m, r = game(g, v), mine = own[k];
    if (kind === '') {
      const a = parse(mine), b = parse(theirs);
      if (mine == null || (!hasSyncWork(a) && hasSyncWork(b))) { writes[k] = theirs; r.syncTaken = true; }
      else if (hasSyncWork(b) && syncOf(a) !== syncOf(b)) r.syncKept = true;
    } else if (kind === '-tags') {
      const ownLayer = tagLayer(mine), theirLayer = tagLayer(theirs);
      if (!tagCount(theirLayer)) continue;
      const { result, stats } = mergeTagLayer(ownLayer, theirLayer);
      const changed = JSON.stringify(result) !== JSON.stringify(ownLayer);
      if (changed) writes[k] = JSON.stringify(result);
      r.tagsAdded += stats.added;
      r.filled += stats.filled + stats.lineupsAdded + stats.descAdded;
      r.conflicts = stats.conflicts;
      r.tagConflicts = stats.tagConflicts;
    }
  }
  // Status und Eckdaten: neue Spiele bekommen die Eckdaten aus der Sicherung, geänderte werden neu berechnet
  for (const r of games.values()) {
    const base = `${r.gameId}:${r.video}`, metaKey = `floortag-meta:${base}`;
    const hadOwn = own[`floortag:${base}`] != null || own[`floortag-tags:${base}`] != null;
    const changed = writes[`floortag:${base}`] !== undefined || writes[`floortag-tags:${base}`] !== undefined;
    r.status = !hadOwn ? 'new' : changed ? 'merged' : 'same';
    const meta = parse(own[metaKey]) || parse(items[metaKey]);
    r.label = meta && meta.home ? `${meta.home} – ${meta.guest}${meta.date ? ` (${meta.date.split('-').reverse().join('.')})` : ''}` : `Spiel ${r.gameId}`;
    // Auch ohne Eckdaten in der Sicherung den Schlüssel aufnehmen: „Rückgängig“ entfernt dann die nachberechneten
    if (r.status === 'new') writes[metaKey] = items[metaKey] ?? null;
    else if (r.status === 'merged') writes[metaKey] = null;
  }
  // Gewähltes Video und Bearbeitungsschlüssel: übernehmen, wo eigene fehlen
  let keysAdded = 0, keysKept = 0;
  for (const [k, theirs] of Object.entries(items)) {
    if (!OTHER_KEY.test(k)) continue;
    if (own[k] == null) { writes[k] = theirs; if (k.startsWith('floortag-publish:')) keysAdded++; }
    else if (k.startsWith('floortag-publish:') && own[k] !== theirs) keysKept++;
  }
  const list = [...games.values()].sort((a, b) => a.label.localeCompare(b.label, 'de'));
  return { writes, report: { games: list, keysAdded, keysKept } };
}

// Kurzfassung für die Oberfläche
export function importSummary(report) {
  const g = report.games, n = s => g.filter(x => x.status === s).length;
  const fresh = n('new'), merged = n('merged'), same = n('same');
  if (!fresh && !merged) return g.length === 1 ? 'Nichts Neues: Das Spiel der Sicherung ist schon in diesem Browser.' : `Nichts Neues: Alle ${g.length} Spiele der Sicherung sind schon in diesem Browser.`;
  const parts = [];
  if (fresh) parts.push(fresh === 1 ? '1 Spiel neu' : `${fresh} Spiele neu`);
  if (merged) parts.push(merged === 1 ? '1 Spiel ergänzt' : `${merged} Spiele ergänzt`);
  if (same) parts.push(`${same} unverändert`);
  const tags = g.reduce((s, x) => s + (x.status === 'merged' ? x.tagsAdded : 0), 0);
  let text = parts.join(', ') + (tags ? `, dabei ${tags === 1 ? '1 Tag' : `${tags} Tags`} hinzugekommen` : '') + '.';
  if (report.keysAdded) text += ` ${report.keysAdded === 1 ? '1 Bearbeitungsschlüssel' : `${report.keysAdded} Bearbeitungsschlüssel`} übernommen.`;
  return text;
}
