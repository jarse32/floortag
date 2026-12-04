// Tests für das Zusammenführen der Tag-Ebene (zwei Browser, Tag-Datei, Teilen-Link)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeTagLayer, mergeSummary } from '../web/js/merge.js';

const tag = (id, code, v, extra = {}) => ({ id, code, v, team: 'home', outcome: null, place: null, players: { home: null, guest: null }, comment: '', ...extra });

test('Tags aus beiden Browsern landen zusammen, sortiert nach Videozeit', () => {
  const own = { tags: [tag('a1', 'shot', 100), tag('a2', 'shot', 300)] };
  const other = { tags: [tag('b1', 'faceoff', 200), tag('b2', 'shot', 400)] };
  const { result, stats } = mergeTagLayer(own, other);
  assert.deepEqual(result.tags.map(t => t.id), ['a1', 'b1', 'a2', 'b2']);
  assert.equal(stats.added, 2);
  assert.equal(stats.duplicates, 0);
});

test('Gleicher Tag (ID oder Code, Team, höchstens 1 s) kommt nur einmal, leere Angaben werden ergänzt', () => {
  const own = { tags: [tag('a1', 'shot', 100, { outcome: 'on_target' }), tag('a2', 'turnover', 250)] };
  const other = { tags: [
    tag('x9', 'shot', 100.8, { outcome: 'wide', players: { home: 7, guest: null } }), // gleicher Schuss, anderes Ergebnis
    tag('a2', 'turnover', 260, { place: 'mid' }), // gleiche ID, später verschoben
    tag('x8', 'shot', 100.5, { team: 'guest' }) // anderes Team: eigener Tag
  ] };
  const { result, stats } = mergeTagLayer(own, other);
  assert.equal(result.tags.length, 3);
  const shot = result.tags.find(t => t.id === 'a1');
  assert.equal(shot.outcome, 'on_target'); // eigener Stand gilt
  assert.equal(shot.players.home, 7); // ergänzt
  assert.equal(result.tags.find(t => t.id === 'a2').place, 'mid');
  assert.equal(stats.duplicates, 2);
  assert.equal(stats.filled, 2);
  assert.equal(stats.tagConflicts, 1);
  assert.equal(stats.added, 1);
});

test('Zweimal zusammenführen ändert nichts (Teilen-Link ohne Tag-IDs)', () => {
  const own = { tags: [tag('a1', 'shot', 100)] };
  const link = { tags: [tag('s0', 'shot', 100), tag('s1', 'faceoff', 500, { outcome: 'home' })] };
  const once = mergeTagLayer(own, link).result;
  const twice = mergeTagLayer(once, link);
  assert.equal(twice.result.tags.length, 2);
  assert.equal(twice.stats.added, 0);
  assert.ok(!once.tags.some(t => /^s\d+$/.test(t.id)), 'Link-IDs werden ersetzt');
});

test('Zwei echte Tags kurz hintereinander im anderen Stand bleiben zwei', () => {
  const { result } = mergeTagLayer({ tags: [] }, { tags: [tag('b1', 'shot', 100), tag('b2', 'shot', 100.6)] });
  assert.equal(result.tags.length, 2);
  assert.notEqual(result.tags[0].id, result.tags[1].id);
});

test('„Schüsse vollständig“ gilt, wenn er in einem Stand gesetzt ist', () => {
  const { result } = mergeTagLayer({ complete: { 1: { home: true }, 2: { home: false } } }, { complete: { 1: { guest: true }, 2: { home: true }, 3: { guest: false } } });
  assert.deepEqual(result.complete, { 1: { home: true, guest: true }, 2: { home: true } });
});

test('Aufstellungen und Torbeschreibungen: Fehlendes übernehmen, Abweichungen melden', () => {
  const own = {
    lineups: { 101: { home: [7, 12], guest: [] }, 102: { home: [3], guest: [] } },
    goalDesc: { 101: { 'fb:facet.origin': 'fb:origin.transition', raw: { shot_distance: 8 } } }
  };
  const other = {
    lineups: { 101: { home: [12, 7], guest: [] }, 102: { home: [4], guest: [] }, 103: { home: [9], guest: [] } },
    goalDesc: {
      101: { 'fb:facet.origin': 'fb:origin.transition', 'fb:facet.extra': ['fb:tag.screen'], raw: { shot_distance: 9, passes: 2 } },
      104: { 'fb:facet.origin': 'fb:origin.set_piece' }
    }
  };
  const { result, stats } = mergeTagLayer(own, other);
  assert.deepEqual(result.lineups[102], { home: [3], guest: [] });
  assert.deepEqual(result.lineups[103], { home: [9], guest: [] });
  assert.deepEqual(result.goalDesc[101]['fb:facet.extra'], ['fb:tag.screen']);
  assert.deepEqual(result.goalDesc[101].raw, { shot_distance: 8, passes: 2 });
  assert.ok(result.goalDesc[104]);
  assert.deepEqual(stats.conflicts, [101, 102]); // 101: Abstand, 102: Aufstellung; 101 Reihenfolge der Aufstellung zählt nicht
  assert.equal(stats.lineupsAdded, 1);
  assert.equal(stats.descAdded, 2);
  // Eigener Stand bleibt unverändert
  assert.equal(own.goalDesc[101].raw.passes, undefined);
});

test('Meldung nennt Zahlen und abweichende Tore', () => {
  const text = mergeSummary({ added: 34, duplicates: 3, filled: 0, tagConflicts: 0, lineupsAdded: 1, descAdded: 0, conflicts: [101] }, id => `Tor ${id === 101 ? '2:1' : id}`);
  assert.equal(text, '34 Tags übernommen, 3 doppelte übersprungen, 1 Aufstellung übernommen. Abweichende Aufstellung oder Beschreibung, dein Stand gilt: Tor 2:1.');
  assert.equal(mergeSummary({ added: 1, duplicates: 0, filled: 0, tagConflicts: 0, lineupsAdded: 0, descAdded: 0, conflicts: [] }), '1 Tag übernommen.');
});
