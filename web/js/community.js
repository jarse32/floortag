// ===== Community-Ebene für Tags (Etappe 6, Sichtbarkeit Stufe 3) =====
// Ohne DOM und ohne Netz. Eine Community-Ebene ist eine bewusst veröffentlichte Momentaufnahme der eigenen Tag-Ebene
// eines Videos, gefiltert auf Angaben ohne Personenbezug:
//   bleibt: Code, Team, Videozeit, Ende, Ergebnis, Ort, Schussposition, Penaltyschießen, Torbeschreibungen, „Schüsse vollständig“
//   fällt weg: Spieler (auch Rückennummern), Aufstellungen, Torhüter-Tags, Kommentare, besondere Ereignisse (bestehen nur aus Kommentar)
// Der Server filtert mit derselben Whitelist noch einmal (web/api/lib/community.php, ft_community_clean).
// Ändert sich hier etwas, dort mitziehen.

import { cleanPlaylist } from './playlist.js';

export const COMMUNITY_CODES = ['shot', 'penalty_shot', 'faceoff', 'free_hit', 'turnover', 'counter', 'empty_net'];
const TOKEN = /^[a-z0-9_]{1,24}$/; // Ergebnis und Ort sind feste Schlüssel aus dem Katalog
const TERM = /^fb:[a-z0-9_.]{1,80}$/; // Begriffe aus dem Open Floorball Vocabulary
const FACET = /^[a-z_]{1,40}$/;
const num = (v, min, max) => (typeof v === 'number' && isFinite(v) && v >= min && v <= max ? Math.round(v * 10) / 10 : null);
// Schussposition in Metern ab Torlinie (x) und Mitte (y), siehe shotgeo.js
const meters = (v, max) => (typeof v === 'number' && isFinite(v) && Math.abs(v) <= max ? Math.round(v * 100) / 100 : null);

function cleanTag(t) {
  if (!t || typeof t !== 'object' || !COMMUNITY_CODES.includes(t.code)) return null;
  const v = num(t.v, 0, 86400);
  if (v == null) return null;
  const out = { id: typeof t.id === 'string' && /^[\w-]{1,24}$/.test(t.id) ? t.id : null, code: t.code, v };
  out.team = t.team === 'home' || t.team === 'guest' ? t.team : null;
  if (typeof t.outcome === 'string' && TOKEN.test(t.outcome)) out.outcome = t.outcome;
  if (typeof t.place === 'string' && TOKEN.test(t.place)) out.place = t.place;
  if ('end' in t) out.end = num(t.end, 0, 86400);
  if (t.shootout === true) out.shootout = true;
  if (t.loc && typeof t.loc === 'object') {
    const x = meters(t.loc.x, 50), y = meters(t.loc.y, 20);
    if (x != null && y != null) out.loc = { x, y };
  }
  return out;
}

function cleanDesc(d) {
  if (!d || typeof d !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(d)) {
    if (k === 'raw') {
      const raw = {};
      for (const [f, n] of Object.entries(v && typeof v === 'object' ? v : {})) {
        const x = num(n, 0, 10000);
        if (FACET.test(f) && x != null) raw[f] = x;
      }
      if (Object.keys(raw).length) out.raw = raw;
    } else if (FACET.test(k)) {
      if (typeof v === 'string' && TERM.test(v)) out[k] = v;
      else if (Array.isArray(v)) out[k] = v.filter(x => typeof x === 'string' && TERM.test(x)).slice(0, 20); // leere Liste = ausdrücklich „Keine“
    }
  }
  return Object.keys(out).length ? out : null;
}

// Tag-Ebene { tags, complete, lineups, goalDesc } → Community-Ebene { tags, complete, goalDesc }
export function communityLayer({ tags = [], complete = {}, goalDesc = {} } = {}) {
  const outTags = (Array.isArray(tags) ? tags : []).map(cleanTag).filter(Boolean).sort((a, b) => a.v - b.v).slice(0, 5000);
  const outComplete = {};
  for (const [p, c] of Object.entries(complete || {})) {
    if (!/^[1-5]$/.test(p) || !c || typeof c !== 'object') continue;
    const e = {};
    if (c.home === true) e.home = true;
    if (c.guest === true) e.guest = true;
    if (Object.keys(e).length) outComplete[p] = e;
  }
  const outDesc = {};
  for (const [id, d] of Object.entries(goalDesc || {})) {
    if (!/^\d{1,12}$/.test(id)) continue;
    const c = cleanDesc(d);
    if (c) outDesc[id] = c;
  }
  return { tags: outTags, complete: outComplete, goalDesc: outDesc };
}

// Was beim Veröffentlichen wegfällt (für den Hinweis vor dem Veröffentlichen)
export function communityDropped({ tags = [], lineups = {} } = {}) {
  const list = Array.isArray(tags) ? tags : [];
  return {
    tags: list.filter(t => t && !COMMUNITY_CODES.includes(t.code)).length,
    players: list.filter(t => t && t.players && (t.players.home != null || t.players.guest != null)).length,
    comments: list.filter(t => t && typeof t.comment === 'string' && t.comment.trim()).length,
    lineups: Object.keys(lineups || {}).length
  };
}

// Kennzahlen einer Community-Ebene: Tags und beschriebene Tore (bestimmen, welche Ebene „die vollständigste“ ist)
export function communityStats(layer) {
  return { tags: (layer && layer.tags || []).length, goals: Object.keys(layer && layer.goalDesc || {}).length };
}

// Community-Ebene als Tag-Ebene für den Zustand (restoreFrom): Felder ergänzen, die die Oberfläche erwartet
export function fromCommunity(layer) {
  const c = communityLayer(layer || {});
  return {
    tags: c.tags.map((t, i) => ({ outcome: null, place: null, ...t, id: t.id || `c${i}`, players: { home: null, guest: null }, comment: '' })),
    complete: c.complete, lineups: {}, goalDesc: c.goalDesc
  };
}

// Gleiche Ebene wie die zuletzt veröffentlichte? (dann bietet die Oberfläche kein „Aktualisieren“ an)
export function sameLayer(a, b) {
  return JSON.stringify(communityLayer(a || {})) === JSON.stringify(communityLayer(b || {}));
}

// Gründe für „Melden“ (Schlüssel wie im Server, COMMUNITY_REPORT_REASONS)
export const REPORT_REASONS = [
  ['person', 'Enthält Angaben zu Personen'],
  ['wrong', 'Absichtlich falsch oder irreführend'],
  ['abuse', 'Beleidigend oder rechtswidrig'],
  ['other', 'Etwas anderes']
];

// ===== Community-Playlisten =====
// Veröffentlicht wird eine gefilterte Kopie der eigenen Playlist; die eigene bleibt unverändert.
// Weg fallen Notizen und alle Labels mit Personen (Spieler, Gegenspieler, Vorlage, Torhüter, Aufstellung, Kommentar).
// Gleiche Regel im Server (ft_community_playlist_clean).
export const PERSON_LABEL = /^(?:Spieler|Gegenspieler|Vorlage|Auf dem Feld|Kommentar)|^Torhüter$/;
export function communityPlaylist(pl) {
  const c = cleanPlaylist(pl);
  if (!c) return null;
  return {
    id: c.id, name: c.name,
    items: c.items.map(x => ({
      ...x, labels: x.labels.filter(([k]) => !PERSON_LABEL.test(k)), vocab: x.vocab.filter(v => TERM.test(v)), note: ''
    }))
  };
}
