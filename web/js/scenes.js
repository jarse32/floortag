// ===== Szenen eines Teams über mehrere Spiele =====
// Grundlage sind nur gesyncte Szenen: eigener Stand in diesem Browser (mit Tags) oder ein veröffentlichter Sync.
// Pro Spiel wird der Stand in den globalen Zustand geladen und mit buildClips ausgewertet, ein Spiel nach dem anderen.
import { state } from './state.js';
import { prepareGame, findEvent } from './game.js';
import { restore, restoreFrom, applySyncFile } from './storage.js';
import { buildClips } from './export.js';
import { goalSituations } from './stats.js';
import { applyLeagueLengths, leagueLengths } from './leagueinfo.js';
import { getVocabulary, within } from './goaldesc.js';
import { applyTeamEntry } from './teamshare.js';

// Feste Kategorien aus Saisonmanager-Daten und „Torhüter raus“, jeweils aus Sicht des gewählten Teams
export const SCENE_GROUPS = [
  { title: 'Tore', cats: [['goal', 'Tore'], ['goal_against', 'Gegentore']] },
  { title: 'Überzahl', cats: [['pp', 'Überzahlspiel'], ['pp_goal', 'Überzahltore'], ['pp_goal_against', 'Gegentore in Überzahl']] },
  { title: 'Unterzahl', cats: [['sh', 'Unterzahlspiel'], ['sh_goal', 'Unterzahltore'], ['sh_goal_against', 'Gegentore in Unterzahl']] },
  { title: 'Ohne Torhüter', cats: [['ea', 'Eigener Torhüter raus'], ['ea_goal', 'Tore mit 6. Feldspieler'], ['en_goal_against', 'Gegentore ins leere Tor'],
    ['ea_against', 'Gegner ohne Torhüter'], ['ea_goal_against', 'Gegentore gegen 6 Feldspieler'], ['en_goal', 'Tore ins leere Tor']] },
  { title: 'Penaltys', cats: [['ps_goal', 'Penaltytore'], ['ps_goal_against', 'Penalty-Gegentore']] },
  { title: 'Strafen und Auszeiten', cats: [['penalty', 'Strafen'], ['penalty_against', 'Strafen Gegner'], ['timeout', 'Auszeiten']] }
];
export const CAT_LABELS = Object.fromEntries(SCENE_GROUPS.flatMap(g => g.cats));
// Kategorien aus eigenen Tags heißen tag:<Bezeichnung>, z. B. tag:Torschuss oder tag:Save
export const catLabel = key => CAT_LABELS[key] || key.replace(/^tag:/, '');

// Kategorien eines Clips aus Sicht von side ('home' | 'guest'); sit = Spielsituation bei Toren
export function classify(clip, side, sit = null) {
  const own = clip.side === side, cats = [];
  if (clip.kind === 'goal') {
    cats.push(own ? 'goal' : 'goal_against');
    if (sit) {
      // Situation gilt aus Sicht des Schützen
      if (sit.powerPlay) cats.push(own ? 'pp_goal' : 'sh_goal_against');
      if (sit.shortHanded) cats.push(own ? 'sh_goal' : 'pp_goal_against');
      if (sit.extraAttacker) cats.push(own ? 'ea_goal' : 'ea_goal_against');
      if (sit.emptyNet) cats.push(own ? 'en_goal' : 'en_goal_against');
      if (sit.penaltyGoal) cats.push(own ? 'ps_goal' : 'ps_goal_against');
    }
  } else if (clip.kind === 'penalty') cats.push(own ? 'penalty' : 'penalty_against');
  else if (clip.kind === 'timeout') { if (own) cats.push('timeout'); }
  else if (clip.kind === 'powerplay') { if (own) cats.push('pp'); }
  else if (clip.kind === 'boxplay') { if (own) cats.push('sh'); }
  else if (clip.tagKey === 'empty_net') { if (clip.kind === 'tag' && clip.side) cats.push(own ? 'ea' : 'ea_against'); }
  else if ((clip.kind === 'tag' || clip.kind === 'tag-derived') && own) cats.push(`tag:${clip.label}`);
  return cats;
}

// Beteiligte Spieler des Teams an einer Szene: Torschütze, Vorlage, bestrafter Spieler.
// Kennung ist die player_id aus dem Kader dieses Spiels (Rückennummern wechseln zwischen Spielen),
// ohne Kadereintrag notfalls die Rückennummer („n7“). In der Adresse steht nur die Kennung, kein Name.
export const PERSON_ROLES = [['goal', 'Tore'], ['assist', 'Vorlagen'], ['penalty', 'Strafen']];
export function peopleOf(clip, side) {
  if (clip.eventId == null || clip.side !== side) return [];
  const e = findEvent(clip.eventId);
  if (!e) return [];
  const roster = (state.game.players || {})[side] || [];
  const person = (nr, role) => {
    const p = roster.find(x => x.trikot_number === Number(nr));
    const hidden = !p || (p.youth && state.hideYouth); // Jugendspieler nur mit Nummer
    return {
      id: p && p.player_id != null ? String(p.player_id) : `n${Number(nr)}`, nr: Number(nr), role,
      name: hidden ? '' : [p.player_firstname, p.player_name].filter(Boolean).join(' ')
    };
  };
  if (e.event_type === 'goal') return [e.number && person(e.number, 'goal'), e.assist && person(e.assist, 'assist')].filter(Boolean);
  if (e.event_type === 'penalty' && e.number) return [person(e.number, 'penalty')];
  return [];
}

// Szenen des geladenen Spiels für ein Team
export function collectScenes(side) {
  const sits = goalSituations();
  return buildClips()
    .filter(c => c.kind !== 'period')
    .map(c => ({ ...c, cats: classify(c, side, c.eventId != null ? sits[c.eventId] : null), people: peopleOf(c, side), vocab: vocabOf(c) }))
    .filter(c => c.cats.length);
}

// ===== Torbeschreibung (Open Floorball Vocabulary) =====
// Begriffe eines Tor-Clips aus dem Label „Vokabular“ (eigene Beschreibung plus Abgeleitetes wie Spielkontext)
export function vocabOf(clip) {
  if (clip.kind !== 'goal') return [];
  const l = (clip.labels || []).find(([g]) => g === 'Vokabular');
  return l ? l[1].split(' ').filter(Boolean) : [];
}
// Fragen, nach denen die Szenen-Seite filtert (Spielstärke deckt schon Über-/Unterzahl ab)
export const VOCAB_FILTER_FACETS = ['context', 'origin', 'setpiece', 'turnover', 'pass', 'shot', 'finish', 'zone', 'tag', 'cause'];
const facetOfConcept = id => { const c = (getVocabulary() || { concepts: [] }).concepts.find(x => x.id === id); return c ? c.facet : null; };
// Passt eine Szene zur Auswahl? Innerhalb einer Frage reicht ein Begriff (oder ein Unterbegriff), zwischen Fragen müssen alle passen
export function matchesVocab(scene, selected) {
  if (!selected || !selected.size) return true;
  if (scene.kind !== 'goal') return false;
  const byFacet = new Map();
  for (const id of selected) { const f = facetOfConcept(id); byFacet.set(f, [...(byFacet.get(f) || []), id]); }
  return [...byFacet.values()].every(ids => ids.some(sel => (scene.vocab || []).some(v => within(v, sel))));
}
// Anzahl Szenen je Begriff, Oberbegriffe zählen ihre Unterbegriffe mit
export function countVocab(scenes) {
  const vocab = getVocabulary(), n = {};
  if (!vocab) return n;
  for (const s of scenes) {
    const hit = new Set();
    for (const v of s.vocab || []) for (let c = vocab.concepts.find(x => x.id === v); c; c = c.broader ? vocab.concepts.find(x => x.id === c.broader) : null) hit.add(c.id);
    for (const id of hit) n[id] = (n[id] || 0) + 1;
  }
  return n;
}

// Spieler über alle Szenen: [{ id, label, numbers, goal, assist, penalty }], Namen alphabetisch, ohne Namen nach Nummer dahinter.
// Bei Nummernwechseln stehen alle Nummern im Label, z. B. „Spieler Gast 7 · #7, #17“.
export function playersOf(scenes) {
  const map = new Map();
  for (const s of scenes) for (const p of s.people || []) {
    const x = map.get(p.id) || { id: p.id, name: '', numbers: new Set(), goal: 0, assist: 0, penalty: 0 };
    if (p.name) x.name = p.name;
    x.numbers.add(p.nr);
    x[p.role]++;
    map.set(p.id, x);
  }
  return [...map.values()].map(x => {
    const numbers = [...x.numbers].sort((a, b) => a - b);
    const nrs = numbers.map(n => `#${n}`).join(', ');
    return { id: x.id, numbers, goal: x.goal, assist: x.assist, penalty: x.penalty, name: x.name, label: x.name ? `${x.name} · ${nrs}` : nrs };
  }).sort((a, b) => (!a.name - !b.name) || (a.name ? a.name.split(' ').pop().localeCompare(b.name.split(' ').pop(), 'de') || a.name.localeCompare(b.name, 'de') : a.numbers[0] - b.numbers[0]));
}

// Passt eine Szene zur Spielerauswahl? id = Kennung oder null (alle), roles = Set der Rollen
export function matchesPlayer(scene, id, roles) {
  if (id == null) return true;
  return (scene.people || []).some(p => p.id === id && roles.has(p.role));
}

// Gibt es im geladenen Zustand einen Sync?
export function hasSyncData(s = state) {
  return Object.values(s.periods || {}).some(p => p && p.start != null) || Object.keys(s.placed || {}).length > 0 || Object.keys(s.anchors || {}).length > 0;
}

// Einstellungen, die pro Spiel neu beginnen (sonst erbt ein Spiel die Längen des vorherigen)
const SETTINGS = ['periodLen', 'otLen', 'pauseLen', 'ppDelay', 'leadIn', 'leadOut', 'counterLen', 'kleinfeld', 'hideYouth', 'lengthSource', 'syncSource'];
const DEFAULTS = Object.fromEntries(SETTINGS.map(k => [k, state[k]]));

// Lädt ein Spiel mit eigenem Stand (aus diesem Browser) oder veröffentlichtem Sync; speichert nie etwas
// Mit entry (aus dem Teilen-Link eines Teams) gilt allein der Stand aus dem Link, der eigene bleibt unberührt.
// Mit team ({ sync, tags }, im Team freigegebener Stand eines anderen Accounts) gilt dieser, Jugendspieler nur mit Nummer.
// community: Tag-Ebene einer Community-Ebene (fromCommunity); gilt statt der eigenen Tags, der Sync bleibt eigener bzw. veröffentlichter
export function loadGameState(data, video, { pub = null, league = null, entry = null, team = null, community = null } = {}) {
  prepareGame(data);
  Object.assign(state, DEFAULTS);
  state.videoId = video;
  state.sharedView = true; // Schutz: save() und saveTags() schreiben in diesem Zustand nicht
  if (league) applyLeagueLengths(leagueLengths(league));
  if (entry) { applyTeamEntry(entry, pub); return hasSyncData() ? 'shared' : null; }
  if (team) {
    restoreFrom(team.sync, team.tags);
    if (!state.lengthSource && league) applyLeagueLengths(leagueLengths(league));
    state.hideYouth = true;
    return hasSyncData() ? 'team' : null;
  }
  restore();
  // Die Szenen-Seite ist zum Zeigen und Weitergeben da (Präsentieren, Playlisten fürs Team, Teilen):
  // Jugendspieler dort immer nur mit Rückennummer, auch wenn das in der eigenen Spielansicht abgeschaltet ist
  state.hideYouth = true;
  let source = hasSyncData() ? 'own' : pub ? 'published' : null;
  if (source === 'published') applySyncFile(pub);
  if (community && source) {
    state.tags = community.tags; state.complete = community.complete; state.lineups = {}; state.goalDesc = community.goalDesc;
    source = 'community';
  }
  return source;
}

// Spiel des Teams aus Sicht des Teams: 'home', 'guest' oder null
export function sideOf(game, team) {
  if (game.home === team || game.home_team_name === team) return 'home';
  if (game.guest === team || game.guest_team_name === team) return 'guest';
  return null;
}

// Alle Teams eines Spielplans, alphabetisch
export function teamsOf(games) {
  return [...new Set(games.flatMap(g => [g.home, g.guest]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
}

// Zählt Szenen je Kategorie
export function countByCat(scenes) {
  const n = {};
  for (const s of scenes) for (const c of s.cats) n[c] = (n[c] || 0) + 1;
  return n;
}
