// ===== Tor beschreiben nach dem Open Floorball Vocabulary =====
// Jedes Tor lässt sich über die Facetten des Vokabulars beschreiben (Entstehung, letzte Vorlage, Schusstechnik …).
// Gespeichert werden nur eigene Antworten, auf der Tag-Ebene: state.goalDesc = { event_id: { facette: Begriff | [Begriffe], raw: { feld: Zahl } } }.
// Spielstärke und Spielkontext leitet FloorTag ab, ebenso bei Penaltytoren Entstehung, Standard und Vorlage
// sowie die Zusatzmerkmale „Ins leere Tor“, „Eigenes Tor leer“ und „Eigentor“.
// Profile (Basis · Erweitert · Detail) legen fest, welche Facetten in welcher Tiefe gefragt sind;
// „erreicht“ ist ein Profil, wenn alle seine Fragen beantwortet sind (Rohfelder zählen nicht mit).
import { state } from './state.js';
import { events } from './game.js';
import { goalSituations } from './stats.js';

export const PROFILES = ['basic', 'extended', 'detailed'];
const DERIVED_TAGS = ['fb:tag.empty_net', 'fb:tag.own_net_empty', 'fb:tag.own_goal'];

let vocab = null;
export function setVocabulary(v) { vocab = v; }
export const getVocabulary = () => vocab;

const concept = id => vocab && vocab.concepts.find(c => c.id === id);
const facetOf = id => vocab && vocab.facets.find(f => f.id === id);
export const conceptsOf = facet => (vocab ? vocab.concepts.filter(c => c.facet === facet && !c.replacedBy) : []);
export const topConcepts = facet => conceptsOf(facet).filter(c => !c.broader);
export const narrower = id => (vocab ? vocab.concepts.filter(c => c.broader === id) : []);
// Begriff selbst oder einer seiner Oberbegriffe
export function within(id, ancestor) {
  for (let c = concept(id); c; c = c.broader ? concept(c.broader) : null) if (c.id === ancestor) return true;
  return false;
}
export function label(id, lang = 'de') {
  const item = concept(id) || (vocab && [...vocab.facets, ...vocab.profiles, ...(vocab.rawFields || [])].find(x => x.id === id));
  return item ? item.label[lang] || item.label.en || id : id;
}

// Zählende Tore (ohne Penaltyschießen)
export const describableGoals = () => events().filter(e => e.event_type === 'goal' && Math.floor(e.period) <= 4 && (e.event_team === 'home' || e.event_team === 'guest'));

// ===== Abgeleitete Antworten =====
// Spielkontext aus dem Spielstand; das Siegtor (GWG) geht vor Führungstreffer bzw. Ausbau der Führung
function contextOf(e, goals) {
  const mine = e.event_team === 'home' ? e.home_goals : e.guest_goals, theirs = e.event_team === 'home' ? e.guest_goals : e.home_goals;
  const last = goals[goals.length - 1];
  if (last && last.home_goals !== last.guest_goals) {
    const winner = last.home_goals > last.guest_goals ? 'home' : 'guest', loserFinal = Math.min(last.home_goals, last.guest_goals);
    if (e.event_team === winner && mine === loserFinal + 1) return 'fb:context.game_winning';
  }
  if (mine === theirs) return 'fb:context.equalizer';
  if (mine === theirs + 1) return 'fb:context.go_ahead';
  if (mine > theirs) return 'fb:context.extend_lead';
  return 'fb:context.reduce_deficit';
}
// Spielstärke nach Zahl der Feldspieler, möglichst genau (z. B. fb:strength.pp.5v4), sonst nur die oberste Ebene
function strengthOf(sit) {
  const [a, b] = sit.strength;
  const top = a > b ? 'fb:strength.pp' : a < b ? 'fb:strength.sh' : 'fb:strength.even';
  const exact = `${top}.${a}v${b}`;
  return concept(exact) ? exact : top;
}
// { facette: Begriff } bzw. tag: [Begriffe] für ein Tor, ohne eigene Antworten
export function derivedOf(e, sits = goalSituations(), goals = describableGoals()) {
  const sit = sits[e.event_id], out = {};
  if (!sit) return out;
  out.strength = strengthOf(sit);
  out.context = contextOf(e, goals);
  if (sit.penaltyGoal) { out.origin = 'fb:origin.set_piece'; out.setpiece = 'fb:setpiece.penalty_shot'; out.pass = 'fb:pass.none'; }
  out.tag = [sit.emptyNet && 'fb:tag.empty_net', sit.extraAttacker && 'fb:tag.own_net_empty', sit.ownGoal && 'fb:tag.own_goal'].filter(Boolean);
  return out;
}
// Facetten mit mehreren Antworten (seit Vokabular 0.3.0 Zusatzmerkmale und Fehlerursache)
const isMulti = f => !!f && f.cardinality === 'multi';
// „Kein …“-Begriff einer Mehrfach-Facette (z. B. fb:cause.none): schließt die übrigen aus, ersetzt das „Keine“
export const noneConceptOf = facetId => conceptsOf(facetId).find(c => /\.none$/.test(c.id)) || null;
// Eigene Antworten eines Tors. Ändert das Vokabular die Kardinalität einer Facette,
// werden alte Antworten angepasst (einzelner Begriff → Liste, Liste → erster Begriff).
export function ownOf(id) {
  const own = (state.goalDesc || {})[id] || {};
  if (!vocab) return own;
  const out = {};
  for (const [k, v] of Object.entries(own)) {
    const f = facetOf(k);
    if (k === 'raw' || !f) out[k] = v;
    else if (isMulti(f)) out[k] = Array.isArray(v) ? v : v ? [v] : [];
    else if (Array.isArray(v)) { if (v.length) out[k] = v[0]; }
    else out[k] = v;
  }
  return out;
}
// Wirksame Beschreibung: abgeleitet, darüber eigene Antworten; Zusatzmerkmale werden vereinigt
export function descriptionOf(e, sits, goals) {
  const d = derivedOf(e, sits, goals), own = ownOf(e.event_id), out = { ...d };
  // multiAnswered: Mehrfach-Facetten mit ausdrücklicher Antwort, auch „Keine“ (leere Liste)
  out.multiAnswered = {};
  for (const [k, v] of Object.entries(own)) {
    if (k === 'raw') continue;
    if (Array.isArray(v)) { out[k] = [...new Set([...(d[k] || []), ...v])]; out.multiAnswered[k] = true; }
    else if (v) out[k] = v;
  }
  out.tag = out.tag || d.tag || [];
  out.tagAnswered = !!out.multiAnswered.tag;
  return out;
}

// ===== Fragen und Profile =====
// Wird die Facette bei dieser Beschreibung gefragt? (askWhen: z. B. Standardsituation nur nach „Nach Standard“)
function asked(facet, desc) {
  if (!facet.askWhen) return true;
  const v = desc[facet.askWhen.facet];
  return !!v && facet.askWhen.concepts.some(c => within(v, c));
}
// Fragen eines Profils für ein Tor: [{ facet, level: 'top' | 'all', derived }]
export function questionsFor(profile, desc) {
  if (!vocab) return [];
  return vocab.facets.filter(f => f.profiles[profile] && f.profiles[profile] !== 'off' && asked(f, desc))
    .map(f => ({ facet: f, level: f.profiles[profile], derived: f.derivable }));
}
// Ist eine Frage beantwortet? Bei „all“ muss der Begriff der genaueste sein (keine Unterbegriffe mehr)
export function answered(q, desc) {
  if (q.derived) return true;
  if (isMulti(q.facet)) return !!(desc.multiAnswered || {})[q.facet.id] || (desc[q.facet.id] || []).some(id => !DERIVED_TAGS.includes(id));
  const v = desc[q.facet.id];
  if (!v || !concept(v)) return false;
  return q.level === 'top' || narrower(v).length === 0;
}
// Höchstes erreichtes Profil eines Tors oder null
export function reachedProfile(desc) {
  let reached = null;
  for (const p of PROFILES) {
    if (!questionsFor(p, desc).every(q => answered(q, desc))) break;
    reached = p;
  }
  return reached;
}
// Offene Fragen eines Profils (für den Hinweis in der Torzeile)
export const openQuestions = (profile, desc) => questionsFor(profile, desc).filter(q => !answered(q, desc));

// Zusammenfassung für ein Spiel: erreichtes Profil aller Tore (das schwächste zählt) und Zahl je Profil
export function gameProfile() {
  if (!vocab) return null;
  const goals = describableGoals(), sits = goalSituations();
  const counts = Object.fromEntries(PROFILES.map(p => [p, 0]));
  let described = 0, min = goals.length ? PROFILES.length : -1;
  for (const e of goals) {
    if (Object.keys(ownOf(e.event_id)).length) described++;
    const r = reachedProfile(descriptionOf(e, sits, goals));
    const i = r ? PROFILES.indexOf(r) : -1;
    for (let k = 0; k <= i; k++) counts[PROFILES[k]]++;
    min = Math.min(min, i);
  }
  const profile = min >= 0 && min < PROFILES.length ? PROFILES[min] : null;
  return { goals: goals.length, described, counts, profile, profileLabel: profile ? label(profile) : null };
}

// ===== Tore der Reihe nach beschreiben =====
// Ist das Tor für dieses Profil fertig beschrieben?
export function isDone(e, profile, sits, goals) {
  const r = reachedProfile(descriptionOf(e, sits, goals));
  return r != null && PROFILES.indexOf(r) >= PROFILES.indexOf(profile);
}
// Nächstes noch offenes Tor nach afterId (ringsum), sonst null; afterId null = von vorn
export function nextOpenGoal(afterId, profile) {
  if (!vocab) return null;
  const goals = describableGoals(), sits = goalSituations();
  const i = goals.findIndex(g => g.event_id === afterId);
  const order = [...goals.slice(i + 1), ...goals.slice(0, i + 1)];
  return order.find(g => g.event_id !== afterId && !isDone(g, profile, sits, goals)) || null;
}
// Stand für die Navigation: Position des Tors, Zahl der offenen Tore
export function goalNav(id, profile) {
  const goals = describableGoals(), sits = goalSituations();
  return { index: goals.findIndex(g => g.event_id === id), total: goals.length, open: goals.filter(g => !isDone(g, profile, sits, goals)).length,
    prev: goals[goals.findIndex(g => g.event_id === id) - 1] || null, next: goals[goals.findIndex(g => g.event_id === id) + 1] || null };
}

// ===== Bearbeiten =====
function entry(id) {
  state.goalDesc = state.goalDesc || {};
  return (state.goalDesc[id] = state.goalDesc[id] || {});
}
function tidy(id) {
  const d = state.goalDesc[id];
  if (d && d.raw && !Object.keys(d.raw).length) delete d.raw;
  if (d && !Object.keys(d).length) delete state.goalDesc[id];
}
// Begriff wählen bzw. wieder abwählen. Bei Entstehung fallen abhängige Antworten weg, die nicht mehr gefragt sind.
export function setAnswer(eventId, facetId, conceptId) {
  const f = facetOf(facetId), d = entry(eventId);
  if (!f) return;
  const cur = ownOf(eventId)[facetId];
  if (isMulti(f)) {
    const none = noneConceptOf(facetId);
    if (conceptId === null) d[facetId] = none ? [none.id] : []; // „Keine“
    else if (none && conceptId === none.id) {
      if ((cur || []).length === 1 && cur[0] === none.id) delete d[facetId]; else d[facetId] = [none.id];
    } else {
      const list = new Set((cur || []).filter(id => !none || id !== none.id));
      list.has(conceptId) ? list.delete(conceptId) : list.add(conceptId);
      // Letzten Begriff abgewählt: bei Zusatzmerkmalen bleibt „Keine“ stehen, sonst ist die Frage wieder offen
      if (list.size) d[facetId] = [...list];
      else if (none) delete d[facetId];
      else d[facetId] = [];
    }
  } else if (cur === conceptId) delete d[facetId];
  else d[facetId] = conceptId;
  if (facetId === 'origin') {
    for (const dep of vocab.facets.filter(x => x.askWhen && x.askWhen.facet === 'origin')) {
      if (d[dep.id] && !(d.origin && dep.askWhen.concepts.some(c => within(d.origin, c)))) delete d[dep.id];
    }
  }
  tidy(eventId);
}
// Rohfeld (Zahl) setzen; leer = entfernen
export function setRaw(eventId, field, value) {
  const d = entry(eventId);
  d.raw = d.raw || {};
  const n = Number(value);
  if (value === '' || value == null || !isFinite(n) || n < 0) delete d.raw[field];
  else d.raw[field] = Math.round(n * 10) / 10;
  tidy(eventId);
}
export function clearDescription(eventId) {
  if (state.goalDesc) delete state.goalDesc[eventId];
}

// ===== Export =====
// Labels für den Clip eines Tors: Facette → Begriff, dazu alle Begriffe als „Vokabular“
export function exportLabels(e, sits, goals) {
  if (!vocab || !describableGoals().some(g => g.event_id === e.event_id)) return [];
  const desc = descriptionOf(e, sits, goals), own = ownOf(e.event_id), out = [], ids = [];
  for (const f of vocab.facets) {
    if (f.id === 'strength') { ids.push(desc.strength); continue; } // steht schon als „Spielsituation“ im Export
    const v = desc[f.id];
    if (Array.isArray(v) ? !v.length : !v) continue;
    const list = Array.isArray(v) ? v : [v];
    out.push([label(f.id), list.map(id => label(id)).join(', ')]);
    ids.push(...list);
  }
  for (const [k, n] of Object.entries(own.raw || {})) out.push([label(k), String(n)]);
  const r = reachedProfile(desc);
  if (r) out.push(['Profil', label(r)]);
  if (ids.length) out.push(['Vokabular', ids.join(' ')]);
  return out;
}
