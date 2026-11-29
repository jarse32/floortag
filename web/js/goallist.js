// ===== Alle Tore aus allen eigenen Spielen (Reiter „Tore“ der Übersicht) =====
// Ohne DOM: Zeilen für das gerade geladene Spiel und Laden eines eigenen Stands zum Bearbeiten.
// Gespeichert wird beim Bearbeiten wie in der Spielansicht (saveTags), nur für eigene Stände.
import { state } from './state.js';
import { prepareGame, describe, teamShort, periodTitle } from './game.js';
import { restore } from './storage.js';
import { buildClips } from './export.js';
import { goalSituations, situationLabels } from './stats.js';
import { fmtGame } from './format.js';
import { gameSec } from './game.js';
import { describableGoals, descriptionOf, reachedProfile, openQuestions, isDone, label } from './goaldesc.js';

// Einstellungen, die pro Spiel neu beginnen (sonst erbt ein Spiel die Werte des vorherigen)
const SETTINGS = ['periodLen', 'otLen', 'pauseLen', 'ppDelay', 'leadIn', 'leadOut', 'counterLen', 'kleinfeld', 'hideYouth', 'lengthSource', 'syncSource'];
const DEFAULTS = Object.fromEntries(SETTINGS.map(k => [k, state[k]]));

// Eigenen Stand eines Spiels in den Zustand laden, so dass Änderungen gespeichert werden dürfen
export function loadOwnGame(data, video) {
  prepareGame(data);
  Object.assign(state, DEFAULTS);
  state.videoId = video === 'ohne-video' ? null : video;
  state.sharedView = false;
  restore();
}

// Tore des geladenen Spiels als Zeilen; profile bestimmt „offen“ und die fehlenden Fragen
export function goalRows(profile) {
  const goals = describableGoals(), sits = goalSituations();
  const starts = new Map(buildClips().filter(c => c.kind === 'goal').map(c => [c.eventId, c.start]));
  return goals.map(e => {
    const desc = descriptionOf(e, sits, goals), d = describe(e);
    const p = Math.floor(e.period);
    return {
      eventId: e.event_id, side: e.event_team, team: teamShort(e.event_team),
      period: p, periodLabel: periodTitle(p, true), time: fmtGame(gameSec(e)), score: d.score, text: d.text, sub: d.sub,
      situation: situationLabels(sits[e.event_id]),
      reached: reachedProfile(desc), done: isDone(e, profile, sits, goals),
      open: openQuestions(profile, desc).map(q => label(q.facet.id)),
      start: starts.has(e.event_id) ? starts.get(e.event_id) : null
    };
  });
}

// Filter der Liste: team = Teamname oder '', which = 'all' | 'for' | 'against' (aus Sicht des Teams)
export function filterRows(rows, { onlyOpen = false, team = '', which = 'all', keep = null } = {}) {
  return rows.filter(r => {
    // Die gerade bearbeitete Zeile bleibt stehen, auch wenn sie inzwischen fertig ist (Team-Filter gilt weiter)
    if (onlyOpen && r.done && !(keep && r.key === keep)) return false;
    if (!team) return true;
    const own = r.side === 'home' ? r.home : r.guest;
    if (r.home !== team && r.guest !== team) return false;
    if (which === 'for') return own === team;
    if (which === 'against') return own !== team;
    return true;
  });
}

// Nächstes offenes Tor nach key (über alle Spiele, ringsum), sonst null
export function nextOpenRow(rows, key) {
  const i = rows.findIndex(r => r.key === key);
  const order = [...rows.slice(i + 1), ...rows.slice(0, i + 1)];
  return order.find(r => r.key !== key && !r.done) || null;
}
