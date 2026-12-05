// ===== Teilen-Link für die Szenen eines Teams (Seite „Szenen“) =====
// Ein Link für alle Spiele des Teams: szenen.html?liga=…&team=…&filter=…#ft=…
// Der Sync steht nur drin, wo er nötig ist: Entspricht der Stand einer veröffentlichten Version, genügt deren Nummer,
// sonst kommt der Sync vollständig mit. Die Analyse (Tags, Aufstellungen, Torbeschreibungen) kommt nur für die
// gezeigten Szenen mit, damit der Link kurz bleibt. Wie beim Teilen-Link eines Spiels: keine Namen, nichts geht an den Server.
import { state } from './state.js';
import { SETTINGS, packTag, applySharePayload } from './share.js';
import { applySyncFile } from './storage.js';

export const TEAM_KIND = 'team';
// Tags, die andere Szenen verändern (Spielstärke, leeres Tor, Torhüter bei Saves), kommen immer mit
export const KEEP_ALWAYS = new Set(['empty_net', 'goalie']);
// Ab dieser Länge kürzen manche Messenger und Mailprogramme Links
export const LONG_LINK = 30000;

export const isTeamPayload = p => !!p && p.v === 1 && p.k === TEAM_KIND && Array.isArray(p.gs);

// Was die gezeigten Szenen je Spiel und Video brauchen: Ereignisse (Tore, Strafen) und Tags
export function selectionOf(scenes) {
  const map = new Map();
  for (const s of scenes) {
    const key = `${s.gameId}:${s.video}`;
    if (!map.has(key)) map.set(key, { events: new Set(), tags: new Set() });
    if (s.eventId != null) map.get(key).events.add(Number(s.eventId));
    if (s.tagId) map.get(key).tags.add(s.tagId);
  }
  return map;
}

// Eintrag für das gerade geladene Spiel. pubVersion: veröffentlichte Version, die dem Stand entspricht (sonst null).
// pick: Auswahl aus selectionOf für dieses Spiel (ohne Auswahl nur die Tags aus KEEP_ALWAYS)
export function teamEntry(pubVersion, pick = null) {
  const e = { g: state.game.id, vid: state.videoId, o: Object.fromEntries(SETTINGS.map(k => [k, state[k]])) };
  if (pubVersion) e.pv = pubVersion;
  else e.s = { periods: state.periods, placed: state.placed, anchors: state.anchors, missing: state.missing, gsFix: state.gsFix, ppStart: state.ppStart };
  const events = pick ? pick.events : new Set(), tags = pick ? pick.tags : new Set();
  const t = state.tags.filter(x => tags.has(x.id) || KEEP_ALWAYS.has(x.code)).map(packTag);
  if (t.length) e.t = t;
  const only = obj => Object.fromEntries(Object.entries(obj || {}).filter(([id]) => events.has(Number(id))));
  const l = only(state.lineups), d = only(state.goalDesc);
  if (Object.keys(l).length) e.l = l;
  if (Object.keys(d).length) e.d = d;
  return e;
}

export function teamPayload(liga, team, entries) {
  return { v: 1, k: TEAM_KIND, liga: liga ? String(liga) : null, team, gs: entries };
}

// Übernimmt einen Eintrag in den Zustand des geladenen Spiels (prepareGame ist gelaufen).
// pub: Sync-Datei der veröffentlichten Version e.pv, wenn der Eintrag keinen eigenen Sync trägt
export function applyTeamEntry(e, pub = null) {
  applySharePayload({ v: 1, g: e.g, s: { ...(e.s || {}), ...(e.o || {}) }, t: e.t || [], c: {}, l: e.l || {}, d: e.d || {} });
  if (!e.s && pub) applySyncFile(pub);
}
