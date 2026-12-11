// Farbige Marken für Stufe und Torbeschreibung
import test from 'node:test';
import assert from 'node:assert/strict';
import { stageChip, vocabChip, progressChips, progressText, localMeta, localMetaIndex } from '../web/js/badges.js';

const prog = (stage, vocab = null) => ({ stage, sync: { done: 9, total: 12, periodsSet: 2, periodsTotal: 3, started: true, complete: false },
  tags: stage >= 2 ? 40 : 0, shotsComplete: false, lineups: { covered: 0, total: 0 }, vocab });

test('Stufe als farbige Marke mit Zahl und Kurzname', () => {
  assert.match(stageChip(0), /class="chip st-0".*<b>0<\/b> Video/);
  assert.match(stageChip(3), /class="chip st-3".*<b>3<\/b> Vollständig/);
  assert.match(stageChip(7), /st-3/);
  assert.match(stageChip(1, 'a "b"'), /title="a &quot;b&quot;"/);
});

test('Torbeschreibung: Profil mit Punkten, teilweise als Zahl, sonst nichts', () => {
  assert.match(vocabChip({ goals: 9, described: 9, profile: 'extended', profileLabel: 'Erweitert' }), /chip vp-2.*<i class="on"><\/i><i class="on"><\/i><i class=""><\/i><\/span>Erweitert/);
  assert.match(vocabChip({ goals: 9, described: 9, profile: 'detailed' }), /vp-3.*Detail/);
  assert.match(vocabChip({ goals: 9, described: 3, profile: null }), /chip vp-0.*Torbeschr\. 3\/9/);
  assert.equal(vocabChip({ goals: 9, described: 0, profile: null }), '');
  assert.equal(vocabChip({ goals: 0, described: 0, profile: null }), '');
  assert.equal(vocabChip(null), '');
});

test('Beide Marken; Profil auch bei Stufe 3; veröffentlichter Sync ohne Stand zählt als Stufe 1', () => {
  const h = progressChips(prog(3, { goals: 5, described: 5, profile: 'basic', profileLabel: 'Basis' }));
  assert.match(h, /st-3.*vp-1.*Basis/);
  assert.match(h, /Sync 9 von 12 Ereignissen/);
  assert.match(progressChips(null, { published: true }), /st-1/);
  assert.equal(progressChips(null), '');
  assert.equal(progressText(prog(1)), 'Sync 9 von 12 Ereignissen, 2 von 3 Abschnitten');
});

test('Eigener Stand: je Spiel das Video mit der höchsten Stufe', () => {
  const data = { 'floortag-meta:1:aaaaaaaaaaa': { progress: { stage: 1 } }, 'floortag-meta:1:bbbbbbbbbbb': { progress: { stage: 2 } },
    'floortag-meta:2:ccccccccccc': { progress: { stage: 0 } }, 'floortag:1:aaaaaaaaaaa': {}, 'floortag-meta:3:x': 'kaputt' };
  const keys = Object.keys(data);
  const store = { length: keys.length, key: i => keys[i], getItem: k => (typeof data[k] === 'string' ? '{' : JSON.stringify(data[k] ?? null)) };
  const idx = localMetaIndex(store);
  assert.deepEqual([...idx.keys()].sort(), [1, 2]);
  assert.equal(idx.get(1).video, 'bbbbbbbbbbb');
  assert.equal(localMeta(1, 'aaaaaaaaaaa', store).progress.stage, 1);
  assert.equal(localMeta(1, null, store).progress.stage, 2);
  assert.equal(localMeta(9, null, store), null);
});
