// Tests für „Tor beschreiben“ nach dem Open Floorball Vocabulary (Profile Basis · Erweitert · Detail)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VOCAB_URL } from '../web/js/vocab.js';
import {
  setVocabulary, nextOpenGoal, goalNav, derivedOf, descriptionOf, reachedProfile, openQuestions, gameProfile, setAnswer, setRaw, clearDescription, exportLabels, describableGoals
} from '../web/js/goaldesc.js';
import { computeProgress } from '../web/js/progress.js';
import { buildClips } from '../web/js/export.js';
import { buildTagFile, applyTagFile } from '../web/js/storage.js';
import { buildSharePayload, applySharePayload } from '../web/js/share.js';
import { state } from '../web/js/state.js';
import { collectScenes, matchesVocab, countVocab } from '../web/js/scenes.js';
import { setup, ev, miniGame } from './helpers.js';

setVocabulary(JSON.parse(readFileSync(new URL(`../web/${VOCAB_URL}`, import.meta.url), 'utf8')));
const desc = id => descriptionOf(ev(id));
const label = (c, g) => Object.fromEntries(c.labels)[g];
// Basis: Entstehung, letzte Vorlage, Schusstechnik (oberste Ebene)
const basic = id => { setAnswer(id, 'origin', 'fb:origin.organised'); setAnswer(id, 'pass', 'fb:pass.royal_road'); setAnswer(id, 'shot', 'fb:shot.wrist'); };

test('Abgeleitet: Spielkontext aus dem Spielstand, Siegtor geht vor', () => {
  setup();
  const ctx = id => derivedOf(ev(id)).context;
  assert.equal(ctx(1), 'fb:context.go_ahead');
  assert.equal(ctx(2), 'fb:context.extend_lead');
  assert.equal(ctx(3), 'fb:context.reduce_deficit');
  assert.equal(ctx(8), 'fb:context.equalizer');
  assert.equal(ctx(9), 'fb:context.go_ahead');
  assert.equal(ctx(11), 'fb:context.equalizer');
  assert.equal(ctx(12), 'fb:context.game_winning'); // 5:4, Heim bleibt danach vorn
});

test('Abgeleitet: Spielstärke nach Zahl der Feldspieler', () => {
  setup();
  assert.equal(derivedOf(ev(1)).strength, 'fb:strength.even.5v5');
  assert.equal(derivedOf(ev(7)).strength, 'fb:strength.even.5v5'); // Strafe Heim 16:49 ist bei 18:51 schon abgelaufen
  assert.equal(derivedOf(ev(11)).strength, 'fb:strength.sh.4v5'); // Strafe Heim 12:53, Tor Heim 13:35
  assert.deepEqual(derivedOf(ev(1)).tag, []);
});

test('Abgeleitet: Penaltytor bringt Entstehung, Standard und Vorlage mit', () => {
  setup(miniGame([
    { event_id: 1, event_type: 'goal', event_team: 'home', period: 1, time: '5:00', home_goals: 1, guest_goals: 0, goal_type: 'penalty_shot' }
  ]));
  const d = derivedOf(ev(1));
  assert.equal(d.origin, 'fb:origin.set_piece');
  assert.equal(d.setpiece, 'fb:setpiece.penalty_shot');
  assert.equal(d.pass, 'fb:pass.none');
  setAnswer(1, 'shot', 'fb:shot.wrist');
  assert.equal(reachedProfile(desc(1)), 'basic');
});

test('Profile: Basis braucht drei Antworten, Erweitert die genaueste Ebene und mehr', () => {
  setup();
  assert.equal(reachedProfile(desc(1)), null);
  assert.deepEqual(openQuestions('basic', desc(1)).map(q => q.facet.id), ['origin', 'pass', 'shot']);
  basic(1);
  assert.equal(reachedProfile(desc(1)), 'basic');
  // Erweitert: Entstehung und Schuss genauer, dazu Abschluss, Zone, Zusatzmerkmale, Fehlerursache
  assert.deepEqual(openQuestions('extended', desc(1)).map(q => q.facet.id), ['origin', 'shot', 'finish', 'zone', 'tag', 'cause']);
  setAnswer(1, 'origin', 'fb:origin.organised.direct');
  setAnswer(1, 'shot', 'fb:shot.wrist.snap');
  setAnswer(1, 'finish', 'fb:finish.one_timer');
  setAnswer(1, 'zone', 'fb:zone.slot');
  setAnswer(1, 'tag', null); // „Keine“
  setAnswer(1, 'cause', 'fb:cause.marking');
  assert.equal(reachedProfile(desc(1)), 'extended');
  assert.deepEqual(openQuestions('detailed', desc(1)).map(q => q.facet.id), ['pressure']);
  setAnswer(1, 'pressure', 'fb:pressure.low');
  assert.equal(reachedProfile(desc(1)), 'detailed');
});

test('Profile: abhängige Fragen nur bei passender Entstehung, fallen beim Wechsel weg', () => {
  setup();
  setAnswer(1, 'origin', 'fb:origin.transition.counter');
  assert.ok(openQuestions('extended', desc(1)).some(q => q.facet.id === 'turnover'));
  assert.ok(!openQuestions('extended', desc(1)).some(q => q.facet.id === 'setpiece'));
  setAnswer(1, 'turnover', 'fb:turnover.middle');
  setAnswer(1, 'origin', 'fb:origin.set_piece');
  assert.equal(state.goalDesc[1].turnover, undefined);
  assert.ok(openQuestions('extended', desc(1)).some(q => q.facet.id === 'setpiece'));
  // Nochmal antippen wählt ab; ohne Antworten verschwindet der Eintrag
  setAnswer(1, 'origin', 'fb:origin.set_piece');
  assert.equal(state.goalDesc[1], undefined);
});

test('Zusatzmerkmale: mehrere, „Keine“ und abgeleitetes leeres Tor', () => {
  setup();
  setAnswer(2, 'tag', 'fb:tag.screen');
  setAnswer(2, 'tag', 'fb:tag.backhand');
  assert.deepEqual(state.goalDesc[2].tag, ['fb:tag.screen', 'fb:tag.backhand']);
  setAnswer(2, 'tag', 'fb:tag.screen');
  assert.deepEqual(desc(2).tag, ['fb:tag.backhand']);
  setAnswer(2, 'tag', null);
  assert.deepEqual(state.goalDesc[2].tag, []);
  assert.equal(desc(2).tagAnswered, true);
});

test('Rohfelder: Zahl setzen und wieder leeren, zählen nicht fürs Profil', () => {
  setup();
  setRaw(3, 'pass_count', '4');
  assert.equal(state.goalDesc[3].raw.pass_count, 4);
  setRaw(3, 'pass_count', '');
  assert.equal(state.goalDesc[3], undefined);
  basic(3);
  clearDescription(3);
  assert.equal(state.goalDesc[3], undefined);
});

test('Spiel: das schwächste Tor bestimmt das Profil, Fortschritt nennt es', () => {
  setup();
  const ids = describableGoals().map(e => e.event_id);
  assert.equal(ids.length, 9);
  assert.equal(gameProfile().profile, null);
  for (const id of ids) basic(id);
  const g = gameProfile();
  assert.equal(g.profile, 'basic');
  assert.deepEqual([g.goals, g.described, g.counts.basic, g.counts.extended], [9, 9, 9, 0]);
  assert.equal(computeProgress().vocab.profile, 'basic');
});

test('Export: Facetten als Labels, Begriffe als „Vokabular“', () => {
  setup({ ...JSON.parse(readFileSync(new URL('../fixtures/spiel_58668.json', import.meta.url), 'utf8')) });
  state.periods[1] = { start: 300, end: 1900 };
  basic(1);
  setAnswer(1, 'cause', 'fb:cause.marking');
  const clip = buildClips().find(c => c.code === 'Tor BAL' && label(c, 'Spielstand') === '1:0');
  assert.equal(label(clip, 'Entstehung'), 'Organisierter Angriff');
  assert.equal(label(clip, 'Letzte Vorlage'), 'Querpass durch den Slot');
  assert.equal(label(clip, 'Schusstechnik'), 'Handgelenkschuss');
  assert.equal(label(clip, 'Spielkontext'), 'Führungstreffer');
  assert.equal(label(clip, 'Fehlerursache (Gegentor)'), 'Zuordnungsfehler');
  assert.equal(label(clip, 'Profil'), 'Basis');
  assert.equal(label(clip, 'Vokabular'), 'fb:strength.even.5v5 fb:context.go_ahead fb:origin.organised fb:pass.royal_road fb:shot.wrist fb:cause.marking');
  assert.deepEqual(exportLabels(ev(4)), []); // Strafe
});

test('Speichern: Tag-Datei und Teilen-Link tragen die Beschreibungen', () => {
  setup();
  basic(1);
  const file = buildTagFile(), payload = buildSharePayload();
  setup();
  applyTagFile(file);
  assert.equal(state.goalDesc[1].shot, 'fb:shot.wrist');
  setup();
  applySharePayload(payload);
  assert.equal(state.goalDesc[1].pass, 'fb:pass.royal_road');
});

test('Der Reihe nach: nächstes offenes Tor ringsum, Navigation zählt offene', () => {
  setup();
  assert.equal(nextOpenGoal(null, 'basic').event_id, 1);
  basic(1); basic(3);
  assert.equal(nextOpenGoal(1, 'basic').event_id, 2);
  assert.equal(nextOpenGoal(2, 'basic').event_id, 5); // 3 ist schon beschrieben
  assert.equal(nextOpenGoal(12, 'basic').event_id, 2); // ringsum
  const n = goalNav(3, 'basic');
  assert.deepEqual([n.index, n.total, n.open, n.prev.event_id, n.next.event_id], [2, 9, 7, 2, 5]);
  for (const e of describableGoals()) if (![1, 3].includes(e.event_id)) basic(e.event_id); // nochmal antippen würde abwählen
  assert.equal(nextOpenGoal(1, 'basic'), null);
  assert.equal(nextOpenGoal(1, 'extended').event_id, 2);
});

test('Szenen: Filter nach Torbeschreibung, Oberbegriff trifft Unterbegriffe, Fragen verknüpft mit „und“', () => {
  setup();
  state.periods = { 1: { start: 300, end: 1900 }, 2: { start: 2500, end: 4100 }, 3: { start: 4700, end: 6300 } };
  setAnswer(1, 'origin', 'fb:origin.transition.counter');
  setAnswer(2, 'origin', 'fb:origin.organised');
  setAnswer(2, 'shot', 'fb:shot.slap');
  setAnswer(3, 'origin', 'fb:origin.transition');
  const goals = collectScenes('home').filter(s => s.kind === 'goal');
  const pick = sel => goals.filter(s => matchesVocab(s, new Set(sel))).map(s => s.eventId);
  assert.deepEqual(pick(['fb:origin.transition']), [1, 3]);
  assert.deepEqual(pick(['fb:origin.transition.counter']), [1]);
  assert.deepEqual(pick(['fb:origin.transition', 'fb:origin.organised']), [1, 2, 3]);
  assert.deepEqual(pick(['fb:origin.organised', 'fb:shot.slap']), [2]);
  assert.deepEqual(pick(['fb:origin.transition', 'fb:shot.slap']), []);
  assert.deepEqual(pick(['fb:context.game_winning']), [12]); // abgeleitet, auch ohne Beschreibung
  const n = countVocab(goals);
  assert.equal(n['fb:origin.transition'], 2);
  assert.equal(n['fb:origin.transition.counter'], 1);
  assert.equal(matchesVocab({ kind: 'penalty', vocab: [] }, new Set(['fb:origin.transition'])), false);
});

test('Mehrfachauswahl: wird eine Facette mehrfach (z. B. Fehlerursache), passen sich alte Antworten an', () => {
  const base = JSON.parse(readFileSync(new URL(`../web/${VOCAB_URL}`, import.meta.url), 'utf8'));
  const multi = { ...base, facets: base.facets.map(f => (f.id === 'cause' ? { ...f, cardinality: 'multi' } : f)) };
  setup();
  state.goalDesc = { 1: { cause: 'fb:cause.marking' } }; // alter Stand: ein Begriff
  setVocabulary(multi);
  try {
    assert.deepEqual(desc(1).cause, ['fb:cause.marking']);
    setAnswer(1, 'cause', 'fb:cause.bad_change');
    assert.deepEqual(state.goalDesc[1].cause, ['fb:cause.marking', 'fb:cause.bad_change']);
    // „Kein Fehler“ schließt die übrigen aus und umgekehrt
    setAnswer(1, 'cause', 'fb:cause.none');
    assert.deepEqual(state.goalDesc[1].cause, ['fb:cause.none']);
    setAnswer(1, 'cause', 'fb:cause.lost_duel');
    assert.deepEqual(state.goalDesc[1].cause, ['fb:cause.lost_duel']);
    setAnswer(1, 'cause', 'fb:cause.lost_duel');
    assert.equal(state.goalDesc[1], undefined); // letzte Ursache abgewählt: Frage wieder offen
    basic(1);
    setAnswer(1, 'origin', 'fb:origin.organised.direct'); setAnswer(1, 'shot', 'fb:shot.wrist.snap');
    setAnswer(1, 'finish', 'fb:finish.one_timer'); setAnswer(1, 'zone', 'fb:zone.slot'); setAnswer(1, 'tag', null);
    assert.equal(reachedProfile(desc(1)), 'basic');
    setAnswer(1, 'cause', 'fb:cause.marking'); setAnswer(1, 'cause', 'fb:cause.goalie_error');
    assert.equal(reachedProfile(desc(1)), 'extended');
    const clip = buildClips().find(c => c.eventId === 1);
    assert.equal(clip, undefined); // ohne Drittelgrenzen kein Clip; Labels direkt prüfen
    const labels = Object.fromEntries(exportLabels(ev(1)));
    assert.equal(labels['Fehlerursache (Gegentor)'], 'Zuordnungsfehler, Torhüterfehler');
  } finally { setVocabulary(base); }
});

test('Tore-Liste: Zeilen über Spiele, Filter nach Team, nächstes offenes Tor ringsum', async () => {
  const { goalRows, filterRows, nextOpenRow } = await import('../web/js/goallist.js');
  setup();
  state.periods = { 1: { start: 300, end: 1900 } };
  basic(1);
  const rows = goalRows('basic').map(r => ({ ...r, key: `a:${r.eventId}`, home: 'Baltic Storms', guest: 'TV Eiche Horn Bremen' }));
  assert.equal(rows.length, 9);
  assert.equal(rows[0].done, true);
  assert.equal(rows[0].score, '1:0');
  assert.equal(rows[0].periodLabel, '1. Dr.');
  assert.ok(rows[0].start != null);
  assert.deepEqual(rows[1].open, ['Entstehung', 'Letzte Vorlage', 'Schusstechnik']);
  const other = rows.map(r => ({ ...r, key: `b:${r.eventId}`, home: 'Anderes Team', guest: 'TV Eiche Horn Bremen', done: false }));
  const all = [...rows, ...other];
  assert.equal(filterRows(all, { onlyOpen: true }).length, 17);
  assert.equal(filterRows(all, { onlyOpen: true, keep: 'a:1' }).length, 18);
  const forBal = filterRows(all, { team: 'Baltic Storms', which: 'for' });
  assert.ok(forBal.length > 0 && forBal.every(r => r.key.startsWith('a:') && r.side === 'home'));
  assert.equal(filterRows(all, { team: 'Anderes Team' }).length, 9);
  assert.equal(filterRows(all, { team: 'Anderes Team', keep: 'a:1' }).length, 9); // offene Zeile hebelt den Team-Filter nicht aus
  assert.equal(nextOpenRow(all, 'a:1').key, 'a:2');
  assert.equal(nextOpenRow(all, `b:${other[other.length - 1].eventId}`).key, 'a:2'); // ringsum, a:1 ist fertig
});
