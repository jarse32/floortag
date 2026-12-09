// Tests für den Beginn von Über- und Unterzahl nach einer Strafe
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../web/js/state.js';
import { events } from '../web/js/game.js';
import { timeOf } from '../web/js/sync.js';
import { buildClips } from '../web/js/export.js';
import { ppDelayEstimate, phaseOfPenalty, ppStartOf, setPpStart } from '../web/js/ppstart.js';
import { buildSyncFile, applySyncFile } from '../web/js/storage.js';
import { setup } from './helpers.js';

function synced(overrides = {}) {
  const s = setup(undefined, overrides);
  s.periods[1] = { start: 1000, end: 2600 };
  s.periods[2] = { start: 3200, end: 4800 };
  s.periods[3] = { start: 5400, end: 7000 };
  return s;
}
const pens = () => events().filter(e => e.event_type === 'penalty');
const box = () => buildClips().filter(c => c.kind === 'boxplay').map(c => Math.round(c.start * 10) / 10);

test('Geschätzter Beginn: Strafe plus Abstand, nicht für den Teil nach der Drittelpause', () => {
  synced({ ppDelay: 0 });
  const [a0, b0, c0] = box();
  state.ppDelay = 30;
  const [a, b, c] = box();
  assert.equal(Math.round(a - a0), 30); // Strafe TVEH bei 18:45 im 1. Drittel
  assert.equal(b, b0);                  // Rest ab Beginn des 2. Drittels
  assert.equal(Math.round(c - c0), 30);
});

test('Gesetzter Beginn gilt und verbessert die Schätzung der übrigen Strafen', () => {
  synced();
  const [first, second] = pens();
  setPpStart(first, timeOf(first) + 50);
  assert.deepEqual(ppStartOf(first), { v: Math.round((timeOf(first) + 50) * 10) / 10, set: true });
  assert.equal(ppDelayEstimate(), 50);
  assert.equal(Math.round(ppStartOf(second).v - timeOf(second)), 50);
  assert.equal(box()[0], state.ppStart[first.event_id]);
  setPpStart(first, null);
  assert.equal(ppDelayEstimate(), 30);
});

test('Nie vor der Strafe; jede Strafe dieses Spiels beginnt eine Phase', () => {
  synced();
  const [first] = pens();
  setPpStart(first, timeOf(first) - 20);
  assert.equal(state.ppStart[first.event_id], Math.round(timeOf(first) * 10) / 10);
  assert.ok(pens().every(e => phaseOfPenalty(e)));
  assert.equal(phaseOfPenalty(events().find(e => e.event_type === 'goal')), null);
});

test('Phase kürzer als der Abstand bleibt beim Pfiff', () => {
  synced({ ppDelay: 0 });
  const raw = box();
  state.ppDelay = 170; // länger als jede Phase im Video
  assert.deepEqual(box(), raw);
});

test('Sync-Datei enthält gesetzte Beginne und den Abstand', () => {
  synced({ ppDelay: 40 });
  const [first] = pens();
  setPpStart(first, timeOf(first) + 33);
  const file = buildSyncFile();
  assert.deepEqual(file.pp_starts, [{ event_id: first.event_id, video_sec: state.ppStart[first.event_id] }]);
  assert.equal(file.pp_delay_sec, 40);
  state.ppStart = {}; state.ppDelay = 30;
  applySyncFile(file);
  assert.equal(state.ppStart[first.event_id], file.pp_starts[0].video_sec);
  assert.equal(state.ppDelay, 40);
});

test('Strafe am Drittelende: Phase beginnt mit dem nächsten Abschnitt, dort nichts zu setzen', async () => {
  const { phaseAfterBreak } = await import('../web/js/ppstart.js');
  const { miniGame } = await import('./helpers.js');
  setup(miniGame([{ event_id: 8, event_type: 'penalty', event_team: 'guest', period: 1, time: '20:00', penalty_type: 'penalty_2' }]));
  const e = events().find(x => x.event_id === 8);
  assert.equal(phaseOfPenalty(e), null);
  const ph = phaseAfterBreak(e);
  assert.deepEqual([ph.team, ph.p, ph.from], ['home', 2, 0]);
});

test('Gesetzter Beginn nach dem Drittelende: keine Szene im alten Drittel, Überzahl ab dem gesetzten Beginn', async () => {
  const { ppGaps, ppStartPlacement } = await import('../web/js/ppstart.js');
  const { buildChapters } = await import('../web/js/chapters.js');
  synced({ chapterPowerplay: true });
  const [first] = pens(); // Strafe bei 18:45 im 1. Drittel, Phase läuft ins 2. Drittel
  const before = buildClips().filter(c => c.kind === 'boxplay').length;
  setPpStart(first, 3220); // erst nach der Pause gespielt
  assert.equal(ppStartPlacement(first), 'nextPeriod');
  const clips = buildClips().filter(c => c.kind === 'boxplay');
  assert.equal(clips.length, before - 1);
  assert.ok(!clips.some(c => c.start < 2600 && c.end > 2590 && c.end - c.start <= 2)); // keine 1-s-Szene am Drittelende
  assert.ok(clips.some(c => c.start === 3220));
  assert.deepEqual(ppGaps(), []); // zählt nicht für den Durchschnitt
  assert.equal(ppDelayEstimate(), state.ppDelay);
  const ch = buildChapters().text;
  assert.match(ch, /^53:40 Überzahl/m); // Kapitel beim gesetzten Beginn im 2. Drittel
});

test('Gesetzter Beginn nach dem Ende der Phase: Pfiff gilt, Warnung, nicht im Durchschnitt', async () => {
  const { ppGaps, ppStartPlacement, phaseEndOf } = await import('../web/js/ppstart.js');
  const { periodLength } = await import('../web/js/game.js');
  synced({ ppDelay: 0 });
  const raw = box();
  const e = pens().find(x => { const ph = phaseOfPenalty(x); return ph && ph.to < periodLength(ph.p); });
  assert.ok(e);
  setPpStart(e, phaseEndOf(e) + 10);
  assert.equal(ppStartPlacement(e), 'afterEnd');
  assert.deepEqual(ppGaps(), []);
  assert.deepEqual(box(), raw); // beim Pfiff wie ohne Abstand, keine 1-s-Szene
});
