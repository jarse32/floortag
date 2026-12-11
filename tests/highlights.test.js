// Tests für Torszenen aus dem Saisonmanager als Sync-Vorschlag
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tapTimes, goalSuggestions, offsetText, TAP_LEAD, TAP_LAG, STREAM_LAG } from '../web/js/highlights.js';

const VIDEO = 'jstvUBMlqoY';
const hl = (calibrated, scenes) => ({ video_id: VIDEO, calibrated, scenes });
const scenes = [
  { event_id: 1, period: 1, start: 843, end: 863 },
  { event_id: 2, period: 1, start: 1132, end: 1152 },
  { event_id: 3, period: 2, start: 3000, end: 3020 }
];
const goals = [{ event_id: 1, period: 1 }, { event_id: 2, period: 1 }, { event_id: 3, period: 2 }];

test('Antippen liegt nach dem Vorlauf der Szene', () => {
  assert.equal(tapTimes(hl(true, scenes), VIDEO)[1].v, 843 + TAP_LEAD.calibrated);
  assert.equal(tapTimes(hl(false, scenes), VIDEO)[1].v, 843 + TAP_LEAD.uncalibrated);
});

test('Szenen eines anderen Videos oder ohne Szenen ergeben nichts', () => {
  assert.equal(tapTimes(hl(true, scenes), 'andereVideo'), null);
  assert.equal(tapTimes({ video_id: null, calibrated: null, scenes: [] }, VIDEO), null);
  assert.equal(tapTimes(null, VIDEO), null);
  assert.equal(goalSuggestions({ hl: hl(true, scenes), videoId: 'andereVideo', goals }), null);
});

test('Kalibriert: Tor kurz vor dem Antippen, ohne Versatz', () => {
  const sg = goalSuggestions({ hl: hl(true, scenes), videoId: VIDEO, goals });
  assert.equal(sg.from, 'calibrated');
  assert.equal(sg.offset, 0);
  assert.deepEqual(sg.items[0], { id: 1, v: 843 + 12 - TAP_LAG });
  assert.equal(sg.items.length, 3);
});

test('Unkalibriert: Standardversatz, weil das Bild der Halle hinterherläuft', () => {
  const sg = goalSuggestions({ hl: hl(false, scenes), videoId: VIDEO, goals });
  assert.equal(sg.from, 'default');
  assert.equal(sg.items[0].v, 843 + 15 - TAP_LAG + STREAM_LAG);
});

test('Gesetzte Tore bestimmen den Versatz für die übrigen (Median)', () => {
  // Tor 1 liegt 18 s nach der Schätzung ohne Versatz
  const placed = { 1: 843 + 15 - TAP_LAG + 18 };
  const sg = goalSuggestions({ hl: hl(false, scenes), videoId: VIDEO, goals, placed });
  assert.equal(sg.from, 'placed');
  assert.equal(sg.samples, 1);
  assert.equal(sg.offset, 18);
  assert.deepEqual(sg.items.map(i => i.id), [2, 3]);
  assert.equal(sg.items[0].v, 1132 + 15 - TAP_LAG + 18);
  // Zwei gesetzte Tore: Median aus beiden
  const two = goalSuggestions({ hl: hl(false, scenes), videoId: VIDEO, goals, placed: { ...placed, 2: 1132 + 15 - TAP_LAG + 10 } });
  assert.equal(two.offset, 14);
  assert.equal(two.total, 3);
});

test('Ohne Vorschlag: gesetzte und „nicht im Video“ markierte Tore, falscher Abschnitt, unbekannte Tore', () => {
  const sg = goalSuggestions({
    hl: hl(true, scenes), videoId: VIDEO,
    goals: [...goals.slice(0, 2), { event_id: 3, period: 3 }, { event_id: 9, period: 1 }],
    missing: { 2: true }
  });
  assert.deepEqual(sg.items.map(i => i.id), [1]);
  assert.equal(sg.total, 2);
  // „nicht im Video“ zählt nicht für den Versatz
  const m = goalSuggestions({ hl: hl(false, scenes), videoId: VIDEO, goals, placed: { 1: 9999 }, missing: { 1: true } });
  assert.equal(m.from, 'default');
});

test('Nie vor dem Videobeginn', () => {
  const sg = goalSuggestions({ hl: hl(true, [{ event_id: 1, period: 1, start: 0, end: 20 }]), videoId: VIDEO, goals: [goals[0]], placed: {} });
  assert.equal(sg.items[0].v, 8);
  const early = goalSuggestions({ hl: hl(true, [{ event_id: 1, period: 1, start: 0, end: 20 }, { event_id: 2, period: 1, start: 500, end: 520 }]),
    videoId: VIDEO, goals: goals.slice(0, 2), placed: { 2: 100 } });
  assert.equal(early.items[0].v, 0);
});

test('Text zur Herkunft des Versatzes', () => {
  assert.match(offsetText({ from: 'placed', offset: 18, samples: 1 }), /\+18 s aus deinem gesetzten Tor/);
  assert.match(offsetText({ from: 'placed', offset: -3, samples: 4 }), /−3 s aus deinen 4 gesetzten Toren/);
  assert.match(offsetText({ from: 'calibrated', offset: 0 }), /kalibriert/);
  assert.match(offsetText({ from: 'default', offset: 20 }), /nicht kalibriert/);
});
