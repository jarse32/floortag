// ===== Eigene Tags: FloorTag-Standard v1 =====
// Grundsatz: Jede Szene wird genau einmal getaggt, aus Sicht des handelnden Teams.
// Die Gegenperspektive (Save, Block, Ballverlust, Freischlagabwehr …) entsteht im Export automatisch.
// Tags hängen an der Videozeit, weil man sie im Video beobachtet; sie folgen also nicht dem Sync.
// Die festen Schlüssel (key) machen Analysen über Teams und Spiele hinweg vergleichbar.
// Beschreibung des Standards: docs/tag-standard.md
// vocab: passender Begriff im Open Floorball Vocabulary (js/vocab.js), wo es einen gibt. „shot“ hat noch keinen:
// Torschüsse werden Kern des geplanten Schuss-Moduls im Vokabular.
import { state } from './state.js';
import { periodAtVideo } from './sync.js';

export const TAG_STANDARD_VERSION = 1;

// {home}/{guest} in Texten werden durch die Kurznamen der Teams ersetzt
export const CATALOG = [
  // Torschuss mit optionaler Position loc { x, y } (Schuss-Modul, siehe shots.js und shotgeo.js).
  // „Tor“ kam mit dem Schuss-Modul dazu, damit Tore eine Position bekommen; gezählt werden Tore weiter aus dem Saisonmanager.
  { key: 'shot', label: 'Torschuss', players: 'team',
    outcomes: [['on', 'aufs Tor'], ['off', 'daneben'], ['blocked', 'geblockt'], ['goal', 'Tor']],
    derived: { on: 'Save', blocked: 'Block' } },
  { key: 'penalty_shot', label: 'Penalty', players: 'team',
    outcomes: [['goal', 'verwandelt'], ['miss', 'nicht verwandelt']],
    derived: { miss: 'Penalty gehalten' }, vocab: 'fb:setpiece.penalty_shot', vocabShootout: 'fb:setpiece.shootout' },
  { key: 'faceoff', label: 'Bully', players: 'both', teamFromOutcome: true,
    outcomes: [['home', '{home} gewinnt'], ['guest', '{guest} gewinnt'], ['draw', 'unentschieden']],
    places: [['center', 'Mittellinie'], ['half_home', 'Hälfte {home}'], ['half_guest', 'Hälfte {guest}']],
    derived: { home: 'Bully verloren', guest: 'Bully verloren' }, vocab: 'fb:setpiece.faceoff' },
  // Ohne Spieler: Wer den Freischlag ausführt, sagt für die Analyse wenig. Offizieller Begriff ist „Freischlag“ (so auch im Vokabular)
  { key: 'free_hit', label: 'Freischlag', vocab: 'fb:setpiece.free_hit',
    places: [['corner', 'Ecke'], ['side', 'außen'], ['middle', 'Mitte'], ['own_half', 'eigene Hälfte']],
    derivedAll: 'Freischlagabwehr' },
  { key: 'turnover', label: 'Ballgewinn', players: 'team', derivedAll: 'Ballverlust' },
  { key: 'counter', label: 'Konter', players: 'team', duration: 'counterLen', derivedAll: 'Konterabwehr', vocab: 'fb:origin.transition' },
  // Torhüter raus: eigenes Tor leer; die Spielstärke (z. B. fb:strength.pp.6v5) ergibt sich aus der Zählung, nicht aus dem Tag
  { key: 'empty_net', label: 'Torhüter raus', phase: true, vocab: 'fb:tag.own_net_empty' },
  { key: 'special', label: 'Besonderes Ereignis', players: 'team', teamOptional: true, comment: true },
  // Kein eigener Clip: legt fest, wer ab dieser Szene im Tor steht (Torhüterwechsel)
  { key: 'goalie', label: 'Torhüter', players: 'team', goalieOnly: true, noClip: true }
];

export function codeOf(key) { return CATALOG.find(c => c.key === key); }

// ===== Tag-Panels: welche Codes die Tag-Leiste zeigt =====
// Nur eine Vorliebe dieses Browsers (floortag:tag-panel), keine Analysedaten: nicht im Spielstand, Link oder Tag-Datei.
// Die Tasten 1–9 bleiben immer gleich, auch für ausgeblendete Codes.
export const PANELS = [['shots', 'Nur Schüsse'], ['all', 'Alle'], ['custom', 'Eigene Auswahl']];
export function normalizePanel(p) {
  const mode = PANELS.some(([k]) => k === (p && p.mode)) ? p.mode : 'all';
  const keys = Array.isArray(p && p.keys) ? CATALOG.map(c => c.key).filter(k => p.keys.includes(k)) : CATALOG.map(c => c.key);
  return { mode, keys };
}
// Schlüssel der sichtbaren Codes in Katalog-Reihenfolge
export function panelCodes(p) {
  const { mode, keys } = normalizePanel(p);
  if (mode === 'shots') return ['shot'];
  if (mode === 'custom') return keys;
  return CATALOG.map(c => c.key);
}
// Code in der eigenen Auswahl an- oder abwählen
export function togglePanelKey(p, key) {
  const n = normalizePanel(p);
  const keys = n.keys.includes(key) ? n.keys.filter(k => k !== key) : [...n.keys, key];
  return normalizePanel({ mode: 'custom', keys });
}
// Begriff im Open Floorball Vocabulary für einen Tag oder null
export function vocabIdOf(tag) {
  const def = codeOf(tag.code);
  if (!def) return null;
  return (def.vocabShootout && isShootout(tag)) ? def.vocabShootout : def.vocab || null;
}
export const other = team => (team === 'home' ? 'guest' : team === 'guest' ? 'home' : null);

// Texte mit Teamnamen füllen
export function fill(text, names) {
  return String(text).replace('{home}', names.home).replace('{guest}', names.guest);
}
export function outcomeLabel(code, key, names) {
  const o = (code.outcomes || []).find(([k]) => k === key);
  return o ? fill(o[1], names) : '';
}
export function placeLabel(code, key, names) {
  const p = (code.places || []).find(([k]) => k === key);
  return p ? fill(p[1], names) : '';
}

// Bully: Vorteil nach Regelwerk. Mittellinie → Gast setzt zuerst; eigene Hälfte → Team wählt die Seite
export function faceoffAdvantage(tag) {
  if (tag.place === 'center') return 'guest';
  if (tag.place === 'half_home') return 'home';
  if (tag.place === 'half_guest') return 'guest';
  return null;
}

// ===== Torhüter =====
// Torhüter laut Kader (Saisonmanager-Feld goalkeeper)
export function goalkeepers(team) {
  return ((state.game && state.game.players || {})[team] || []).filter(p => p.goalkeeper && p.trikot_number != null);
}
// Wer steht zur Videozeit v im Tor? Letzter Torhüter-Tag davor; ohne Tag der einzige Torhüter im Kader
export function goalieAt(team, v) {
  let nr = null;
  for (const t of state.tags) {
    if (t.code === 'goalie' && t.team === team && t.v <= v && t.players[team] != null) nr = t.players[team];
  }
  if (nr != null) return nr;
  const gks = goalkeepers(team);
  return gks.length === 1 ? gks[0].trikot_number : null;
}

// ===== Bearbeiten =====
let seq = 0;
const round1 = v => Math.max(0, Math.round(v * 10) / 10);
function sortTags() { state.tags.sort((a, b) => a.v - b.v); }
// Team bei Codes, deren Team sich aus dem Ergebnis ergibt (Bully-Gewinner)
function syncTeam(tag) {
  if (codeOf(tag.code).teamFromOutcome) tag.team = tag.outcome === 'home' || tag.outcome === 'guest' ? tag.outcome : null;
}

export function addTag({ code, v, team = null, outcome = null, place = null, shootout = false, loc = null }) {
  const def = codeOf(code);
  if (!def) throw new Error(`Unbekannter Code: ${code}`);
  const tag = {
    id: `t${Date.now().toString(36)}${(seq++).toString(36)}`, code, v: round1(v),
    team: def.teamOptional ? team : team || 'home', outcome, place,
    players: { home: null, guest: null }, comment: ''
  };
  if (def.phase) tag.end = null;
  if (shootout) tag.shootout = true;
  if (loc) tag.loc = loc;
  syncTeam(tag);
  state.tags.push(tag);
  sortTags();
  return tag;
}
export function findTag(id) { return state.tags.find(t => t.id === id); }
export function updateTag(id, changes) {
  const tag = findTag(id);
  if (!tag) return null;
  Object.assign(tag, changes);
  if ('v' in changes) tag.v = round1(tag.v);
  if (tag.end != null) tag.end = round1(Math.max(tag.end, tag.v));
  syncTeam(tag);
  sortTags();
  return tag;
}
export function setPlayer(id, side, nr) {
  const tag = findTag(id);
  if (!tag) return;
  tag.players[side] = tag.players[side] === nr ? null : nr; // zweiter Klick nimmt die Auswahl zurück
}
// Gibt den gelöschten Tag zurück, damit er sich wiederherstellen lässt
export function removeTag(id) {
  const tag = findTag(id);
  state.tags = state.tags.filter(t => t.id !== id);
  return tag || null;
}
export function restoreTag(tag) {
  if (!tag || findTag(tag.id)) return;
  state.tags.push(tag);
  sortTags();
}
// Laufende Phase eines Teams (z. B. Torhüter raus ohne Ende)
export function openPhase(code, team) {
  return state.tags.find(t => t.code === code && t.team === team && t.end == null);
}

// ===== Penaltyschießen =====
// Videostelle im Penaltyschießen (Abschnitt 5), sobald dessen Beginn gesetzt ist
export function inShootout(v) {
  const where = periodAtVideo(v);
  return !!where && where.p === 5;
}
// Ein Penalty gehört zum Penaltyschießen, wenn er so markiert wurde oder im Abschnitt 5 liegt
export function isShootout(t) {
  return t.code === 'penalty_shot' && (!!t.shootout || inShootout(t.v));
}
const shootoutTags = () => state.tags.filter(isShootout);
// Läuft an Videostelle v ein Penaltyschießen? Haken gesetzt (flag), Abschnitt 5 begonnen
// oder davor schon ein Versuch getaggt (der Haken wird nicht gespeichert, so geht es nach dem Neuladen weiter)
export function shootoutActive(v, flag = false) {
  return !!flag || inShootout(v) || shootoutTags().some(t => t.v <= v);
}
// Team des nächsten Versuchs: das andere als beim letzten Versuch vor Videostelle v
export function nextShootoutTeam(fallback = 'home', v = Infinity) {
  const before = shootoutTags().filter(t => t.v <= v);
  return before.length ? other(before[before.length - 1].team) || fallback : fallback;
}
export function shootoutScore() {
  const list = shootoutTags(), score = { home: 0, guest: 0, attempts: list.length };
  for (const t of list) if (t.outcome === 'goal' && score[t.team] != null) score[t.team]++;
  return score;
}
