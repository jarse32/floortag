// Tests für die Anbindung an das Open Floorball Vocabulary (feste Kopie in web/vocab/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VOCAB_VERSION, VOCAB_URL, vocabLabel } from '../web/js/vocab.js';
import { CATALOG, addTag, vocabIdOf } from '../web/js/tags.js';
import { tagClips } from '../web/js/export.js';
import { buildTagFile } from '../web/js/storage.js';
import { setup } from './helpers.js';

const vocab = JSON.parse(readFileSync(new URL(`../web/${VOCAB_URL}`, import.meta.url), 'utf8'));
const ids = new Set(vocab.concepts.map(c => c.id));
const names = { home: 'BAL', guest: 'TVEH' };
const label = (c, g) => Object.fromEntries(c.labels)[g];

test('Vokabular: Kopie passt zur eingetragenen Version', () => {
  assert.equal(vocab.version, VOCAB_VERSION);
  assert.equal(vocab.namespace, 'fb');
});

test('Vokabular: alle Begriffe aus dem Tag-Katalog gibt es in dieser Version', () => {
  const used = CATALOG.flatMap(c => [c.vocab, c.vocabShootout]).filter(Boolean);
  assert.deepEqual(used.sort(), ['fb:origin.transition', 'fb:setpiece.faceoff', 'fb:setpiece.free_hit', 'fb:setpiece.penalty_shot', 'fb:setpiece.shootout', 'fb:tag.own_net_empty']);
  for (const id of used) assert.ok(ids.has(id), `${id} fehlt im Vokabular ${VOCAB_VERSION}`);
  assert.ok(ids.has('fb:strength.pp.6v5'));
});

test('Vokabular: Bezeichnungen wie im Vokabular (Freischlag, Bully, Profile)', () => {
  assert.equal(vocabLabel(vocab, 'fb:setpiece.free_hit'), 'Freischlag');
  assert.equal(CATALOG.find(c => c.key === 'free_hit').label, vocabLabel(vocab, 'fb:setpiece.free_hit'));
  assert.equal(vocabLabel(vocab, 'fb:setpiece.faceoff'), 'Bully');
  assert.deepEqual(['basic', 'extended', 'detailed'].map(p => vocabLabel(vocab, p)), ['Basis', 'Erweitert', 'Detail']);
  assert.equal(vocabLabel(vocab, 'fb:gibtsnicht'), 'fb:gibtsnicht');
});

test('Vokabular: Tag → Begriff, Penaltyschießen eigener Begriff, Torschuss noch ohne', () => {
  const s = setup();
  assert.equal(vocabIdOf(addTag({ code: 'free_hit', v: 1, team: 'home', place: 'corner' })), 'fb:setpiece.free_hit');
  assert.equal(vocabIdOf(addTag({ code: 'counter', v: 1, team: 'home' })), 'fb:origin.transition');
  assert.equal(vocabIdOf(addTag({ code: 'penalty_shot', v: 1, team: 'home', outcome: 'goal' })), 'fb:setpiece.penalty_shot');
  assert.equal(vocabIdOf(addTag({ code: 'penalty_shot', v: 1, team: 'home', outcome: 'goal', shootout: true })), 'fb:setpiece.shootout');
  assert.equal(vocabIdOf(addTag({ code: 'shot', v: 1, team: 'home', outcome: 'on' })), null);
  assert.ok(s);
});

test('Vokabular: Export trägt den Begriff am Clip des handelnden Teams, nicht an der Gegenperspektive', () => {
  setup();
  const [own, derived] = tagClips(addTag({ code: 'free_hit', v: 100, team: 'home', place: 'corner' }), names);
  assert.equal(label(own, 'Vokabular'), 'fb:setpiece.free_hit');
  assert.equal(label(derived, 'Vokabular'), undefined);
  assert.equal(label(tagClips(addTag({ code: 'shot', v: 200, team: 'home', outcome: 'off' }), names)[0], 'Vokabular'), undefined);
});

test('Vokabular: Tag-Datei nennt die Version', () => {
  setup();
  assert.equal(buildTagFile().vocabulary, VOCAB_VERSION);
});
