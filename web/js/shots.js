// ===== Schuss-Modul: Torschüsse mit Position (Vorstufe für ein Expected-Goals-Modell) =====
// Ohne DOM. Gespeichert wird nur am Tag (Code „shot“): Team, Ergebnis, Schütze, Videozeit und loc { x, y }
// in Metern, normiert auf das Angriffstor (siehe shotgeo.js). Alles Übrige wird abgeleitet:
// Abschnitt und Spielzeit aus dem Sync, Spielstärke aus Strafen und „Torhüter raus“, Distanz und Winkel
// aus der Position, das Saisonmanager-Tor zu einem Schuss mit Ergebnis „Tor“.
// Später dazukommende Merkmale (Vorhand/Rückhand, Blocker, Abschlusssituation, Entstehung) liegen in tag.attrs.
import { state } from './state.js';
import { events, teamShort, periodTitle, gameSec } from './game.js';
import { timeOf, periodAtVideo } from './sync.js';
import { fmtGame } from './format.js';
import { penaltyWindowsByTeam, emptyNetWindows } from './phases.js';
import { situationAtVideo } from './stats.js';
import { shotMetrics, toVocabLocation, mirrorShot, binOf, DISTANCE_BINS, ANGLE_BINS } from './shotgeo.js';
import { addTag } from './tags.js';

// Version des Export-Schemas. Neue Felder erhöhen sie nicht (Leser ignorieren Unbekanntes),
// nur Änderungen an Bedeutung oder Namen bestehender Felder.
export const SHOT_SCHEMA_VERSION = 1;
export const SHOT_RESULTS = ['goal', 'on', 'off', 'blocked'];
// Höchstens so weit (Videosekunden) liegt ein Schuss mit Ergebnis „Tor“ vom Saisonmanager-Tor entfernt
export const GOAL_LINK_SEC = 20;
// Facetten der Torbeschreibung, die den Abschluss selbst beschreiben. Nicht dabei: Spielstärke und Spielkontext
// (stehen schon als eigene Felder bzw. folgen aus dem Spielstand) und Fehlerursache (gehört zum Gegentor).
export const SHOT_FACETS = ['origin', 'setpiece', 'turnover', 'turnover_action', 'pass', 'shot', 'finish', 'zone', 'pressure', 'tag'];
// Merkmale eines Schusses: Schlüssel wie die Facetten im Open Floorball Vocabulary, dazu hand und blockers
// (gibt es im Vokabular noch nicht). Bei Toren kommen sie aus der Torbeschreibung, sonst aus tag.attrs.
export const FUTURE_ATTRS = [...SHOT_FACETS, 'hand', 'blockers'];

const other = t => (t === 'home' ? 'guest' : 'home');
const hasLoc = t => !!t.loc && typeof t.loc.x === 'number' && typeof t.loc.y === 'number';
export const isShot = t => t && t.code === 'shot';

// ===== Angriffsrichtung im Video =====
// state.shotDir[p] = 'right' | 'left': wohin Heim im Abschnitt p angreift (so, wie die Kamera es zeigt).
// Nicht gesetzte Abschnitte: vom nächsten gesetzten aus abwechselnd; ohne Angabe greift Heim im 1. Drittel nach rechts an.
export function homeAttacksRight(p) {
  const dirs = state.shotDir || {};
  if (dirs[p]) return dirs[p] === 'right';
  const set = Object.keys(dirs).map(Number).filter(q => dirs[q]).sort((a, b) => Math.abs(a - p) - Math.abs(b - p));
  if (set.length) { const q = set[0]; return (dirs[q] === 'right') === ((p - q) % 2 === 0); }
  return p % 2 === 1;
}
export const attacksRight = (team, p) => (team === 'home' ? homeAttacksRight(p) : !homeAttacksRight(p));
// Abschnitt einer Videostelle für die Richtung; ohne markierten Abschnitt das 1. Drittel
export const dirPeriodAt = v => { const w = periodAtVideo(v); return w && w.p <= 4 ? w.p : 1; };
// Team, das auf der Hälfte angreift, auf die getippt wurde (rechte Hälfte: fx > 20)
export function teamForHalf(rightHalf, p) {
  return homeAttacksRight(p) === rightHalf ? 'home' : 'guest';
}

// Seiten eines Abschnitts tauschen. Schüsse dieses Abschnitts gehören dann zum anderen Team
// (der Punkt bleibt auf dem Feld, wo er war; geschossen wird fast immer in der Angriffshälfte).
// Gibt die geänderten Tags zurück.
export function flipDirection(p, tags = state.tags) {
  state.shotDir = { ...(state.shotDir || {}), [p]: homeAttacksRight(p) ? 'left' : 'right' };
  const changed = [];
  for (const t of tags) {
    if (!isShot(t) || !hasLoc(t) || dirPeriodAt(t.v) !== p || !t.team) continue;
    t.team = other(t.team);
    t.players = { home: t.players ? t.players.guest : null, guest: t.players ? t.players.home : null };
    changed.push(t);
  }
  return changed;
}
// Team eines Schusses von Hand geändert: Position so umrechnen, dass der Punkt auf dem Feld bleibt
export function retargetShot(tag, team) {
  if (isShot(tag) && hasLoc(tag) && tag.team && team && team !== tag.team) tag.loc = mirrorShot(tag.loc);
}

// ===== Schüsse mit Ergebnis „Tor“ ↔ Saisonmanager-Tore =====
// Ordnet jedem Tor-Schuss das nächstgelegene Tor desselben Teams zu (höchstens GOAL_LINK_SEC, jedes Tor einmal).
// Gibt { tagId: event_id } zurück.
export function linkGoals(tags = state.tags) {
  const goals = events().filter(e => e.event_type === 'goal' && Math.floor(e.period) <= 4)
    .map(e => ({ e, v: timeOf(e) })).filter(g => g.v != null);
  const pairs = [];
  for (const t of tags) {
    if (!isShot(t) || t.outcome !== 'goal') continue;
    for (const g of goals) {
      const d = Math.abs(g.v - t.v);
      if (g.e.event_team === t.team && d <= GOAL_LINK_SEC) pairs.push({ t: t.id, id: g.e.event_id, d });
    }
  }
  pairs.sort((a, b) => a.d - b.d);
  const out = {}, used = new Set();
  for (const p of pairs) if (!(p.t in out) && !used.has(p.id)) { out[p.t] = p.id; used.add(p.id); }
  return out;
}
// Tore aus dem Saisonmanager, die eine Schussposition haben könnten (ohne Penaltytore und Eigentore)
export function positionableGoals() {
  return events().filter(e => e.event_type === 'goal' && Math.floor(e.period) <= 4 && (e.event_team === 'home' || e.event_team === 'guest') &&
    !/penalty|own|eigen/i.test(e.goal_type || ''));
}
// Gibt es zu einem Tor schon einen Schuss mit Ergebnis „Tor“? Dann dessen Tag
export function shotForGoal(e, links = linkGoals()) {
  const tagId = Object.keys(links).find(k => links[k] === e.event_id);
  return tagId ? state.tags.find(t => t.id === tagId) : null;
}

// Saisonmanager-Tore mit Zeit im Video, zu denen es noch keinen Torschuss gibt
export function goalsWithoutShot(links = linkGoals()) {
  return positionableGoals().filter(e => { const v = timeOf(e); return v != null && v >= 0 && !shotForGoal(e, links); });
}
// Legt für diese Tore je einen Torschuss mit Ergebnis „Tor“ und dem Torschützen an (Ort fehlt dann noch)
export function createGoalShots() {
  return goalsWithoutShot().map(e => {
    const t = addTag({ code: 'shot', v: timeOf(e), team: e.event_team, outcome: 'goal' });
    if (e.number != null && e.number !== '') t.players[e.event_team] = Number(e.number);
    return t;
  });
}

// ===== Merkmale aus der Torbeschreibung =====
// Gespeichert bleibt die Beschreibung einmal am Tor (state.goalDesc); Tor-Schüsse lesen sie nur.
// Rohfelder kommen als raw_<Name> dazu, die Abschlussposition nicht (die liefert der Schuss selbst).
export function goalFeatures(eventId) {
  const d = (state.goalDesc || {})[eventId];
  if (!d) return {};
  const out = {};
  for (const f of SHOT_FACETS) if (d[f] !== undefined && d[f] !== null) out[f] = d[f];
  for (const [k, v] of Object.entries(d.raw || {})) if (k !== 'shot_location' && v != null && v !== '') out[`raw_${k}`] = v;
  return out;
}

// ===== Datensätze =====
// Spielsituation aus Sicht des Schützen: pp/sh nach den Strafen (wie bei Toren), sonst ea = eigener Torhüter raus
// (z. B. 6gg5), en = Tor des Gegners leer (z. B. 5gg6), even = gleiche Stärke
export const SITUATIONS = { even: 'gleiche Stärke', pp: 'Überzahl', sh: 'Unterzahl', ea: 'ohne Torhüter', en: 'Gegner ohne Torhüter' };
const situationKey = s => (!s ? null : s.powerPlay ? 'pp' : s.shortHanded ? 'sh' : s.extraAttacker && !s.emptyNet ? 'ea' : s.emptyNet && !s.extraAttacker ? 'en' : 'even');
// Spielstärke als Begriff des Vokabulars (z. B. fb:strength.pp.5v4); exists prüft, ob es ihn gibt
export function strengthConcept(s, exists = () => true) {
  if (!s) return null;
  const [a, b] = s.strength;
  const top = a > b ? 'fb:strength.pp' : a < b ? 'fb:strength.sh' : 'fb:strength.even';
  const exact = `${top}.${a}v${b}`;
  return exists(exact) ? exact : top;
}
// Kurzer Text zur Situation, z. B. „5gg5“, „Überzahl 5gg4“, „6gg5 ohne Torhüter“
export function situationText(s) {
  if (!s) return '';
  const st = `${s.strength[0]}gg${s.strength[1]}`;
  if (s.powerPlay) return `Überzahl ${st}`;
  if (s.shortHanded) return `Unterzahl ${st}`;
  return s.extraAttacker ? `${st} ohne Torhüter` : st;
}

// Alle Torschüsse des geladenen Spiels als flache Datensätze, nach Videozeit.
// player(team, nr) liefert { id, number, name } je nach Datenschutz-Variante (siehe exportShots).
export function shotRecords({ conceptExists = () => true, player = defaultPlayer } = {}) {
  const pens = penaltyWindowsByTeam(), empty = emptyNetWindows(), links = linkGoals();
  const names = { home: teamShort('home'), guest: teamShort('guest') };
  const goalById = Object.fromEntries(events().filter(e => e.event_type === 'goal').map(e => [e.event_id, e]));
  return state.tags.filter(isShot).map(t => {
    const sit = t.team ? situationAtVideo(t.team, t.v, pens, empty) : null;
    const where = periodAtVideo(t.v);
    const m = hasLoc(t) ? shotMetrics(t.loc) : null;
    const nr = t.team && t.players ? t.players[t.team] : null;
    const who = nr != null ? player(t.team, nr) : { id: null, number: null, name: null };
    const goal = links[t.id] != null ? goalById[links[t.id]] : null;
    const vloc = hasLoc(t) ? toVocabLocation(t.loc) : null;
    return {
      game_id: state.game.id, video_id: state.videoId || null, shot_id: t.id,
      team: t.team || null, team_name: t.team ? names[t.team] : null, opponent_name: t.team ? names[other(t.team)] : null,
      period: where ? where.p : null, period_label: where ? periodTitle(where.p) : null,
      game_time_s: where ? Math.round(where.g) : null, game_time: where ? fmtGame(where.g) : null,
      video_time_s: t.v,
      shooter_id: who.id, shooter_number: who.number, shooter_name: who.name,
      result: t.outcome || null,
      is_goal: t.outcome === 'goal' ? 1 : t.outcome ? 0 : null,
      on_target: t.outcome === 'goal' || t.outcome === 'on' ? 1 : t.outcome ? 0 : null,
      x_m: hasLoc(t) ? t.loc.x : null, y_m: hasLoc(t) ? t.loc.y : null,
      distance_m: m ? m.distance : null, angle_deg: m ? m.angle : null,
      distance_x_angle: m ? Math.round(m.distance * m.angle * 10) / 10 : null,
      shot_location_x: vloc ? vloc[0] : null, shot_location_y: vloc ? vloc[1] : null,
      strength: sit ? `${sit.strength[0]}v${sit.strength[1]}` : null,
      strength_own: sit ? sit.strength[0] : null, strength_opp: sit ? sit.strength[1] : null,
      situation: situationKey(sit),
      extra_attacker: sit ? (sit.extraAttacker ? 1 : 0) : null, opponent_net_empty: sit ? (sit.emptyNet ? 1 : 0) : null,
      strength_vocab: strengthConcept(sit, conceptExists),
      goal_event_id: goal ? goal.event_id : null,
      score_after: goal ? `${goal.home_goals}:${goal.guest_goals}` : null,
      game_time_goal: goal ? fmtGame(gameSec(goal)) : null,
      // Bei Toren gilt die Torbeschreibung, eigene Schussmerkmale ergänzen nur, was dort fehlt
      ...featuresOf(t, goal)
    };
  });
}
function featuresOf(t, goal) {
  const fromGoal = goal ? goalFeatures(goal.event_id) : {};
  const features = { ...(t.attrs || {}), ...fromGoal };
  const source = Object.keys(fromGoal).length ? 'goal_description' : Object.keys(t.attrs || {}).length ? 'shot' : null;
  return { features_source: source, features };
}
// Wie oft ist ein Merkmal bei Toren und bei den übrigen Schüssen erfasst? Für ein xG-Modell taugen nur Merkmale,
// die bei beiden gleich erfasst sind; sonst lernt das Modell „Merkmal vorhanden ⇒ Tor“.
export function featureCoverage(records) {
  const goals = records.filter(r => r.is_goal === 1), other = records.filter(r => r.is_goal === 0);
  const keys = [...new Set(records.flatMap(r => Object.keys(r.features || {})))].sort();
  const has = (r, k) => (r.features || {})[k] !== undefined;
  return Object.fromEntries(keys.map(k => {
    const g = goals.filter(r => has(r, k)).length, o = other.filter(r => has(r, k)).length;
    return [k, { goals: g, goals_total: goals.length, other: o, other_total: other.length, only_goals: g > 0 && o === 0 }];
  }));
}
function defaultPlayer(team, nr) {
  return { id: null, number: nr, name: null };
}

// ===== Trefferquote nach Distanz und Winkel =====
// records: Datensätze mit Position. Gibt je Bereich { shots, goals } pro Team und gesamt zurück.
export function shotBuckets(records) {
  const make = bins => bins.map(() => ({ home: { shots: 0, goals: 0 }, guest: { shots: 0, goals: 0 }, all: { shots: 0, goals: 0 } }));
  const out = { distance: make(DISTANCE_BINS), angle: make(ANGLE_BINS) };
  for (const r of records) {
    if (r.distance_m == null || !r.team || !r.result) continue;
    for (const [key, bins, value] of [['distance', DISTANCE_BINS, r.distance_m], ['angle', ANGLE_BINS, r.angle_deg]]) {
      const i = binOf(value, bins);
      if (i < 0) continue;
      for (const k of [r.team, 'all']) { out[key][i][k].shots++; if (r.is_goal) out[key][i][k].goals++; }
    }
  }
  return out;
}

// Wie viele Tore haben eine Schussposition? { home: [mit, von], guest: [mit, von] }
export function goalCoverage(scope = 'all') {
  const links = linkGoals(), out = { home: [0, 0], guest: [0, 0] };
  for (const e of positionableGoals()) {
    if (scope !== 'all' && Math.floor(e.period) !== scope) continue;
    out[e.event_team][1]++;
    const t = shotForGoal(e, links);
    if (t && hasLoc(t)) out[e.event_team][0]++;
  }
  return out;
}

// ===== Export =====
// Feldbeschreibung zweisprachig, steht in der JSON-Datei und in docs/tag-standard.md
export const SHOT_FIELDS = [
  ['game_id', 'Spiel-ID (Saisonmanager)', 'Game ID (Saisonmanager)'],
  ['video_id', 'YouTube-Video', 'YouTube video'],
  ['shot_id', 'Kennung des Tags', 'Tag ID'],
  ['team', 'Team (home/guest)', 'Team (home/guest)'],
  ['team_name', 'Team', 'Team name'],
  ['opponent_name', 'Gegner', 'Opponent'],
  ['period', 'Abschnitt (1–3, 4 = Verlängerung)', 'Period (1–3, 4 = overtime)'],
  ['period_label', 'Abschnitt (Text)', 'Period label'],
  ['game_time_s', 'Spielzeit im Abschnitt (s)', 'Game time in period (s)'],
  ['game_time', 'Spielzeit im Abschnitt (m:ss)', 'Game time in period (m:ss)'],
  ['video_time_s', 'Videozeit (s)', 'Video time (s)'],
  ['shooter_id', 'Schütze: Kennung bzw. Pseudonym', 'Shooter: ID or pseudonym'],
  ['shooter_number', 'Schütze: Rückennummer', 'Shooter: jersey number'],
  ['shooter_name', 'Schütze: Name', 'Shooter: name'],
  ['result', 'Ergebnis (goal/on/off/blocked)', 'Result (goal/on/off/blocked)'],
  ['is_goal', 'Tor (1/0)', 'Goal (1/0)'],
  ['on_target', 'Aufs Tor inkl. Tor (1/0)', 'On target incl. goal (1/0)'],
  ['x_m', 'x: Abstand ins Feld ab Mitte der Torlinie (m)', 'x: distance into the field from the goal line centre (m)'],
  ['y_m', 'y: seitlicher Versatz, positiv = rechts in Angriffsrichtung (m)', 'y: lateral offset, positive = right in attack direction (m)'],
  ['distance_m', 'Distanz zur Mitte der Torlinie (m)', 'Distance to goal line centre (m)'],
  ['angle_deg', 'Öffnungswinkel zwischen den Pfosten (°)', 'Opening angle between the posts (°)'],
  ['distance_x_angle', 'Distanz × Winkel', 'Distance × angle'],
  ['shot_location_x', 'shot_location x (Vokabular: 0 eigene bis 40 gegnerische Grundlinie)', 'shot_location x (vocabulary: 0 own to 40 opponent end line)'],
  ['shot_location_y', 'shot_location y (Vokabular: 0 bis 20 von links nach rechts)', 'shot_location y (vocabulary: 0 to 20 left to right)'],
  ['strength', 'Feldspieler eigenes Team v Gegner', 'Skaters own v opponent'],
  ['strength_own', 'Feldspieler eigenes Team', 'Skaters own team'],
  ['strength_opp', 'Feldspieler Gegner', 'Skaters opponent'],
  ['situation', 'Spielsituation: even, pp/sh (nach Strafen), ea (eigener Torhüter raus), en (Gegner ohne Torhüter)', 'Situation: even, pp/sh (by penalties), ea (own goalie pulled), en (opponent net empty)'],
  ['extra_attacker', 'eigener Torhüter raus (1/0)', 'Own goalie pulled (1/0)'],
  ['opponent_net_empty', 'Tor des Gegners leer (1/0)', 'Opponent net empty (1/0)'],
  ['strength_vocab', 'Spielstärke im Vokabular', 'Strength in the vocabulary'],
  ['goal_event_id', 'Tor im Saisonmanager (Ereignis-ID)', 'Goal in Saisonmanager (event ID)'],
  ['score_after', 'Stand nach dem Tor', 'Score after the goal'],
  ['game_time_goal', 'Spielzeit des Tors laut Saisonmanager', 'Game time of the goal (Saisonmanager)'],
  ['features_source', 'Herkunft der Merkmale: goal_description (Torbeschreibung) oder shot', 'Source of features: goal_description or shot']
];
const CSV_COLUMNS = SHOT_FIELDS.map(([k]) => k);

export const COORDINATES = {
  units: 'm', field: { length: 40, width: 20 }, goal_line_from_end_board: 3.5, goal_width: 1.6,
  origin: 'centre of the goal line of the attacked goal',
  x: 'distance into the field, perpendicular to the goal line', y: 'lateral offset, positive = right in attack direction',
  posts: [[0, -0.8], [0, 0.8]],
  angle: 'opening angle between shooter→post 1 and shooter→post 2 in degrees, 0 if x <= 0'
};

// Pseudonym: HMAC-SHA-256 mit einem Schlüssel, der nur in diesem Browser liegt, über Spiele hinweg gleich.
// Pseudonym heißt nicht anonym: Über Spiel und Zeit lassen sich Torschützen im Saisonmanager nachschlagen.
export async function pseudonym(secret, value) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(value)));
  return 'P' + [...sig.slice(0, 5)].map(b => b.toString(16).padStart(2, '0')).join('');
}
// Kennung eines Spielers über Spiele hinweg: player_id aus dem Kader, sonst Spiel und Nummer
export function playerKey(team, nr) {
  const p = ((state.game.players || {})[team] || []).find(x => x.trikot_number === nr);
  return p && p.player_id != null ? `id:${p.player_id}` : `g${state.game.id}:${team}:n${nr}`;
}

// Fertige Datensätze für den Export. privacy: 'names' | 'pseudonym' | 'none'; secret nur für pseudonym.
// Jugendspieler stehen nie mit Namen drin (wie überall nur mit Rückennummer).
export async function exportShots({ privacy = 'names', secret = '', conceptExists } = {}) {
  const ids = {};
  if (privacy === 'pseudonym') {
    for (const t of state.tags.filter(isShot)) {
      const nr = t.team && t.players ? t.players[t.team] : null;
      if (nr != null) { const k = playerKey(t.team, nr); ids[k] = ids[k] || await pseudonym(secret, k); }
    }
  }
  const player = (team, nr) => {
    if (privacy === 'none') return { id: null, number: null, name: null };
    if (privacy === 'pseudonym') return { id: ids[playerKey(team, nr)], number: null, name: null };
    const p = ((state.game.players || {})[team] || []).find(x => x.trikot_number === nr);
    const name = p && !p.youth ? [p.player_firstname, p.player_name].filter(Boolean).join(' ') : null;
    return { id: p && p.player_id != null ? String(p.player_id) : null, number: nr, name };
  };
  return shotRecords({ player, conceptExists });
}

export function toShotJson(records, { privacy = 'names', vocabulary = null, created = new Date().toISOString() } = {}) {
  const g = state.game;
  return {
    format: 'floortag-shots', schema_version: SHOT_SCHEMA_VERSION, created, generator: 'FloorTag',
    source: 'Daten: Saisonmanager / Floorball Deutschland', vocabulary,
    privacy, coordinates: COORDINATES,
    fields: Object.fromEntries(SHOT_FIELDS.map(([k, de, en]) => [k, { de, en }])),
    future_features: FUTURE_ATTRS,
    feature_coverage: featureCoverage(records),
    games: [{ game_id: g.id, video_id: state.videoId || null, home: teamShort('home'), guest: teamShort('guest'), date: g.date || null, league: g.league_name || null }],
    shots: records
  };
}

// CSV für Python und R: Komma, Dezimalpunkt, UTF-8, Spaltennamen wie in der JSON.
// Merkmale aus tag.attrs kommen als eigene Spalten feature_<Name> dazu.
export function toShotCsv(records) {
  const feats = [...new Set(records.flatMap(r => Object.keys(r.features || {})))].sort();
  const head = [...CSV_COLUMNS, ...feats.map(f => `feature_${f}`)];
  const cell = v => {
    if (v == null) return '';
    if (Array.isArray(v)) v = v.length ? v.join('|') : 'none'; // Mehrfachantwort, z. B. Zusatzmerkmale; leer = „Keine“
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = records.map(r => [...CSV_COLUMNS.map(k => r[k]), ...feats.map(f => (r.features || {})[f])]);
  return [head, ...rows].map(r => r.map(cell).join(',')).join('\n') + '\n';
}
