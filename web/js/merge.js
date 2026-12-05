// ===== Tag-Ebene zusammenführen =====
// Wer in zwei Browsern getaggt hat, führt die Stände zusammen statt einen zu überschreiben:
// über „Tag-Datei hinzufügen“ oder „Mit eigenem Stand zusammenführen“ in der geteilten Ansicht.
// Ohne DOM und ohne globalen Zustand: bekommt zwei Stände { tags, complete, lineups, goalDesc }, gibt einen neuen zurück.
//
// Regeln:
// - Tags: gleiche ID oder gleicher Code, gleiches Team und höchstens 1 s auseinander gelten als derselbe Tag.
//   Dann bleibt der eigene, leere Angaben (Spieler, Ort, Ergebnis, Kommentar, Ende, Schussposition, Schussmerkmale) werden aus dem anderen ergänzt.
//   Zusammenführen ist so wiederholbar, ohne dass Tags doppelt entstehen (Teilen-Links tragen keine Tag-IDs).
// - „Schüsse vollständig“: gesetzt, wenn er in einem der beiden Stände gesetzt ist.
// - Aufstellungen und Torbeschreibungen: Fehlendes wird übernommen; sagen beide etwas anderes, bleibt der eigene
//   Stand und das Tor steht in conflicts.

export const SAME_TAG_SEC = 1;

const empty = x => x == null || x === '' || (Array.isArray(x) && !x.length);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = x => (x == null ? x : JSON.parse(JSON.stringify(x)));

// Felder eines Tags, die sich ergänzen lassen: [lesen, schreiben]
const FIELDS = [
  [t => t.outcome, (t, v) => { t.outcome = v; }],
  [t => t.place, (t, v) => { t.place = v; }],
  [t => t.comment, (t, v) => { t.comment = v; }],
  [t => t.end, (t, v) => { t.end = v; }],
  [t => t.players && t.players.home, (t, v) => { t.players = { ...t.players, home: v }; }],
  [t => t.players && t.players.guest, (t, v) => { t.players = { ...t.players, guest: v }; }],
  [t => t.loc, (t, v) => { t.loc = v; }] // Schussposition
];

// Ergänzt leere Angaben von own aus other; gibt an, ob etwas ergänzt wurde und ob sich etwas widerspricht
function fillTag(own, other) {
  let filled = false, conflict = false;
  for (const [get, set] of FIELDS) {
    const a = get(own), b = get(other);
    if (empty(b)) continue;
    if (empty(a)) { set(own, clone(b)); filled = true; } else if (!same(a, b)) conflict = true;
  }
  if (other.shootout && !own.shootout) { own.shootout = true; filled = true; }
  // Weitere Schussmerkmale (attrs) je Merkmal ergänzen
  for (const [k, v] of Object.entries(other.attrs || {})) {
    if (empty(v)) continue;
    const cur = own.attrs && own.attrs[k];
    if (empty(cur)) { own.attrs = { ...(own.attrs || {}), [k]: clone(v) }; filled = true; } else if (!same(cur, v)) conflict = true;
  }
  return { filled, conflict };
}

function mergeTags(ownTags, otherTags, stats) {
  const out = ownTags.map(clone), used = new Set(), ids = new Set(out.map(t => t.id));
  for (const t of otherTags) {
    // Erst nach ID, dann den nächstgelegenen eigenen Tag mit gleichem Code und Team
    let match = out.findIndex((o, i) => !used.has(i) && o.id === t.id);
    if (match < 0) {
      let best = SAME_TAG_SEC + 1e-9;
      out.forEach((o, i) => {
        if (used.has(i) || o.code !== t.code || (o.team || null) !== (t.team || null)) return;
        const d = Math.abs(o.v - t.v);
        if (d <= best) { best = d; match = i; }
      });
    }
    if (match >= 0) {
      used.add(match);
      stats.duplicates++;
      const r = fillTag(out[match], t);
      if (r.filled) stats.filled++;
      if (r.conflict) stats.tagConflicts++;
      continue;
    }
    const copy = clone(t);
    // ID aus dem anderen Stand behalten, außer sie ist schon vergeben (Teilen-Links nummerieren s0, s1 …)
    if (!copy.id || ids.has(copy.id) || /^s\d+$/.test(copy.id)) copy.id = `m${Date.now().toString(36)}${(stats.added).toString(36)}`;
    ids.add(copy.id);
    out.push(copy);
    used.add(out.length - 1); // ein zweiter gleicher Tag aus dem anderen Stand bleibt ein eigener Tag
    stats.added++;
  }
  return out.sort((a, b) => a.v - b.v);
}

// „Schüsse vollständig“ pro Abschnitt und Team: { 1: { home: true, guest: false }, … }
function mergeComplete(own = {}, other = {}) {
  const out = clone(own) || {};
  for (const [p, teams] of Object.entries(other || {})) {
    for (const [team, on] of Object.entries(teams || {})) {
      if (on) out[p] = { ...(out[p] || {}), [team]: true };
    }
  }
  return out;
}

// Aufstellungen pro Tor: { <event_id>: { home: [7, 12], guest: [] } }
function mergeLineups(own = {}, other = {}, stats) {
  const out = clone(own) || {};
  for (const [id, l] of Object.entries(other || {})) {
    if (!out[id]) { out[id] = clone(l); stats.lineupsAdded++; } else if (!same(sortLineup(out[id]), sortLineup(l))) stats.conflicts.add(id);
  }
  return out;
}
const sortLineup = l => ({ home: [...(l.home || [])].sort(), guest: [...(l.guest || [])].sort() });

// Torbeschreibungen pro Tor und Frage: { <event_id>: { <facet>: Begriff oder Liste, raw: {…} } }
function mergeGoalDesc(own = {}, other = {}, stats) {
  const out = clone(own) || {};
  for (const [id, d] of Object.entries(other || {})) {
    if (!out[id]) { out[id] = clone(d); stats.descAdded++; continue; }
    let added = false;
    for (const [facet, v] of Object.entries(d || {})) {
      const cur = out[id][facet];
      if (cur === undefined) { out[id][facet] = clone(v); added = true; continue; }
      if (facet === 'raw' && cur && typeof cur === 'object' && v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) {
          if (cur[k] === undefined) { cur[k] = x; added = true; } else if (!same(cur[k], x)) stats.conflicts.add(id);
        }
      } else if (!same(Array.isArray(cur) ? [...cur].sort() : cur, Array.isArray(v) ? [...v].sort() : v)) stats.conflicts.add(id);
    }
    if (added) stats.descAdded++;
  }
  return out;
}

// own, other: { tags, complete, lineups, goalDesc }. Gibt { result, stats } zurück, own bleibt unverändert.
export function mergeTagLayer(own, other) {
  const stats = { added: 0, duplicates: 0, filled: 0, tagConflicts: 0, lineupsAdded: 0, descAdded: 0, conflicts: new Set() };
  const result = {
    tags: mergeTags(own.tags || [], other.tags || [], stats),
    complete: mergeComplete(own.complete, other.complete),
    lineups: mergeLineups(own.lineups, other.lineups, stats),
    goalDesc: mergeGoalDesc(own.goalDesc, other.goalDesc, stats)
  };
  return { result, stats: { ...stats, conflicts: [...stats.conflicts].map(Number).sort((a, b) => a - b) } };
}

// Meldung für die Oberfläche, z. B. „34 Tags übernommen, 3 doppelte übersprungen.“
// goalName(id) liefert die Bezeichnung eines Tors für die Liste der Abweichungen.
export function mergeSummary(stats, goalName = id => `Tor ${id}`) {
  const parts = [];
  parts.push(stats.added === 1 ? '1 Tag übernommen' : `${stats.added} Tags übernommen`);
  if (stats.duplicates) parts.push(stats.duplicates === 1 ? '1 doppelter übersprungen' : `${stats.duplicates} doppelte übersprungen`);
  if (stats.filled) parts.push(`${stats.filled} um fehlende Angaben ergänzt`);
  if (stats.lineupsAdded) parts.push(stats.lineupsAdded === 1 ? '1 Aufstellung übernommen' : `${stats.lineupsAdded} Aufstellungen übernommen`);
  if (stats.descAdded) parts.push(stats.descAdded === 1 ? '1 Torbeschreibung ergänzt' : `${stats.descAdded} Torbeschreibungen ergänzt`);
  let text = parts.join(', ') + '.';
  if (stats.tagConflicts) text += ` Bei ${stats.tagConflicts === 1 ? '1 Tag' : `${stats.tagConflicts} Tags`} gab es abweichende Angaben, dort gilt dein Stand.`;
  if (stats.conflicts.length) text += ` Abweichende Aufstellung oder Beschreibung, dein Stand gilt: ${stats.conflicts.map(goalName).join(', ')}.`;
  return text;
}
