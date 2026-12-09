// ===== Abgleich des eigenen Stands mit dem Account (Etappe 4, Schritt 5a) =====
// Ohne DOM, ohne Netz: entscheidet pro Spiel und Video, was lokal geschrieben und was hochgeladen wird.
//
// Ein Stand besteht aus zwei Ebenen, wie im localStorage:
//   sync  floortag:<Spiel>:<Video>        Drittel, Ereignisse, Anker, Einstellungen …
//   tags  floortag-tags:<Spiel>:<Video>   Tags, „Schüsse vollständig“, Aufstellungen, Torbeschreibungen
// dazu meta (floortag-meta:…, Eckdaten für die Übersicht), die nicht zusammengeführt, sondern nur mitgenommen wird.
//
// Dreiwege-Abgleich: Pro Gerät merkt sich der Browser, welchen Server-Stand er zuletzt kannte (Basis), aber nicht
// als Kopie, sondern als kurze Prüfsumme pro Eintrag. Ein Eintrag ist z. B. ein Tag (nach ID), die Aufstellung eines
// Tors, ein Drittel oder eine Einstellung. Pro Eintrag gilt:
//   - nur eine Seite hat ihn seit der Basis geändert (auch gelöscht) → diese Änderung gilt
//   - beide haben ihn geändert → der Stand dieses Geräts gilt; wurde er auf einer Seite gelöscht, bleibt die Änderung
// So kommen Löschungen auf dem anderen Gerät an und gehen gleichzeitige Ergänzungen nicht verloren.
// Ohne Basis (erster Abgleich dieses Geräts) werden die Tags wie beim Zusammenführen abgeglichen (merge.js:
// gleiche Szene = derselbe Tag), alles andere Eintrag für Eintrag, bei Widerspruch gilt dieses Gerät.

import { mergeTagLayer } from './merge.js';

export const LAYERS = ['sync', 'tags'];

// FNV-1a, 32 Bit, als Hex: reicht, um Änderungen an einem Eintrag zu erkennen
export function hashStr(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const idList = v => Array.isArray(v) && v.length > 0 && v.every(x => isPlain(x) && (typeof x.id === 'string' || typeof x.id === 'number'));

// Ebene → Map(Eintrag → JSON). Felder: Objekt → je Schlüssel ("feld.k"), Liste mit IDs → je ID ("feld#id"), sonst als Ganzes ("feld").
// Leere Objekte und Listen fallen weg (beim Laden gelten dann die Standardwerte).
export function flatten(layer) {
  const out = new Map();
  if (Array.isArray(layer)) layer = { tags: layer }; // ganz alte Tag-Ebene: nur die Liste
  if (!isPlain(layer)) return out;
  for (const [f, v] of Object.entries(layer)) {
    if (v === undefined) continue;
    if (idList(v)) for (const x of v) out.set(`${f}#${x.id}`, JSON.stringify(x));
    else if (isPlain(v)) for (const [k, x] of Object.entries(v)) { if (x !== undefined) out.set(`${f}.${k}`, JSON.stringify(x)); }
    else if (!(Array.isArray(v) && !v.length)) out.set(f, JSON.stringify(v));
  }
  return out;
}

// Map(Eintrag → JSON) → Ebene. Listen mit IDs nach Videozeit v sortiert (Tags), sonst in der Reihenfolge der Einträge.
export function unflatten(map) {
  const out = {}, lists = {};
  for (const [key, json] of map) {
    const v = JSON.parse(json);
    const m = key.match(/^([^.#]+)([.#])(.*)$/);
    if (!m) { if (!(key in out) || !isPlain(out[key])) out[key] = v; continue; }
    const [, f, sep, k] = m;
    if (sep === '.') { if (!isPlain(out[f])) out[f] = {}; out[f][k] = v; }
    else (lists[f] ||= []).push(v);
  }
  for (const [f, list] of Object.entries(lists)) {
    out[f] = list.every(x => typeof x.v === 'number') ? list.sort((a, b) => a.v - b.v) : list;
  }
  return out;
}

// Prüfsummen einer Ebene bzw. eines Stands: { sync: { Eintrag: Hash }, tags: {…} }
export function hashesOf(layer) {
  const h = {};
  for (const [k, json] of flatten(layer)) h[k] = hashStr(json);
  return h;
}
export function baseHashes(st) {
  return Object.fromEntries(LAYERS.map(l => [l, hashesOf(st && st[l])]));
}
const sameHashes = (a, b) => {
  const ka = Object.keys(a || {}), kb = Object.keys(b || {});
  return ka.length === kb.length && ka.every(k => a[k] === b[k]);
};
// Ist ein Stand seit der Basis unverändert?
export const unchangedSince = (base, st) => LAYERS.every(l => sameHashes(hashesOf(st && st[l]), base && base[l]));
export const sameState = (a, b) => LAYERS.every(l => sameHashes(hashesOf(a && a[l]), hashesOf(b && b[l])));

// Eine Ebene dreiwegig abgleichen. base: { Eintrag: Hash } oder null (kein früherer Abgleich).
// Gibt { result, conflicts } zurück; conflicts zählt Einträge, die auf beiden Seiten verschieden geändert wurden.
export function mergeLayer(base, local, remote) {
  const L = flatten(local), R = flatten(remote), B = base || {};
  const out = new Map();
  let conflicts = 0;
  for (const k of new Set([...L.keys(), ...R.keys(), ...Object.keys(B)])) {
    const l = L.get(k), r = R.get(k), b = B[k];
    const hl = l === undefined ? undefined : hashStr(l), hr = r === undefined ? undefined : hashStr(r);
    let v;
    if (l === r) v = l;
    else if (hl === b) v = r;           // hier unverändert: Änderung vom Server gilt (auch Löschen)
    else if (hr === b) v = l;           // auf dem Server unverändert: Änderung von hier gilt
    else { v = l === undefined ? r : l; if (l !== undefined && r !== undefined) conflicts++; }
    if (v !== undefined) out.set(k, v);
  }
  return { result: unflatten(out), conflicts };
}

const hasContent = st => !!st && LAYERS.some(l => flatten(st[l]).size > 0);

// Plan für ein Spiel und Video.
//   base:   { rev, h: { sync, tags } } oder null (dieses Gerät hat das Spiel noch nie abgeglichen)
//   local:  { sync, tags, meta } oder null (nichts in diesem Browser)
//   remote: { rev, sync, tags, meta } oder null (nichts am Account)
// Ergebnis: { write, push, remove, state, conflicts }
//   write:  undefined = lokal nichts ändern, null = lokal löschen, sonst { sync, tags, meta } schreiben
//   push:   null oder { sync, tags, meta } hochladen (mit base_rev = remote ? remote.rev : 0)
//   remove: true = am Account löschen (mit base_rev = remote.rev)
//   state:  der Stand danach (für die neue Basis) oder null
export function planGame({ base, local, remote }) {
  if (!hasContent(local)) local = null;
  const plan = { write: undefined, push: null, remove: false, state: null, conflicts: 0 };
  if (!local && !remote) return plan;
  if (!local) {
    // Hier gelöscht, nachdem dieses Gerät den Stand kannte: am Account löschen, außer dort hat sich seitdem etwas getan
    if (base && unchangedSince(base.h, remote)) { plan.remove = true; return plan; }
    plan.write = { sync: remote.sync ?? null, tags: remote.tags ?? null, meta: remote.meta ?? null };
    plan.state = remote;
    return plan;
  }
  if (!remote) {
    // Am Account gelöscht (z. B. auf einem anderen Gerät): hier auch löschen, außer hier hat sich seitdem etwas getan
    if (base && unchangedSince(base.h, local)) { plan.write = null; return plan; }
    plan.push = { sync: local.sync ?? null, tags: local.tags ?? null, meta: local.meta ?? null };
    plan.state = local;
    return plan;
  }
  const merged = {};
  for (const l of LAYERS) {
    if (!base && l === 'tags' && local.tags && remote.tags) {
      const norm = d => (Array.isArray(d) ? { tags: d } : d);
      merged.tags = mergeTagLayer(norm(local.tags), norm(remote.tags)).result;
      continue;
    }
    const r = mergeLayer(base ? base.h[l] : null, local[l], remote[l]);
    merged[l] = flatten(r.result).size ? r.result : null;
    plan.conflicts += r.conflicts;
  }
  // Eckdaten: die neueren; nach einem Zusammenführen rechnet die Übersicht sie ohnehin neu
  const newer = (a, b) => (a && b ? ((a.updated || '') >= (b.updated || '') ? a : b) : a || b || null);
  merged.meta = newer(local.meta, remote.meta);
  if (!sameState(merged, local)) plan.write = merged;
  if (!sameState(merged, remote)) plan.push = merged;
  plan.state = merged;
  return plan;
}
