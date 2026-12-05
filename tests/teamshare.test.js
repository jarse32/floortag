// Tests für den Teilen-Link eines Teams (Seite „Szenen“)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { state } from '../web/js/state.js';
import { addTag } from '../web/js/tags.js';
import { buildSyncFile } from '../web/js/storage.js';
import { encodeShare, decodeShare } from '../web/js/share.js';
import { collectScenes, loadGameState } from '../web/js/scenes.js';
import { selectionOf, teamEntry, teamPayload, isTeamPayload, applyTeamEntry, KEEP_ALWAYS } from '../web/js/teamshare.js';
import { setup } from './helpers.js';

const FIXTURE = JSON.parse(readFileSync(new URL('../fixtures/spiel_58668.json', import.meta.url), 'utf8'));

// Spiel mit Sync, Tags und Torbeschreibungen für zwei Tore
function work() {
  const s = setup(undefined, { videoId: 'lfIFpRsE55I' });
  s.periods = { 1: { start: 300, end: 1920 }, 2: { start: 2520, end: 4140 }, 3: { start: 4740, end: 6360 } };
  s.placed = { 1: 500 };
  const shot = addTag({ code: 'shot', v: 950, team: 'guest', outcome: 'on' });
  const counter = addTag({ code: 'counter', v: 1200, team: 'home' });
  addTag({ code: 'empty_net', v: 6200, team: 'guest' });
  s.goalDesc = { 1: { origin: 'fb:origin.transition' }, 2: { origin: 'fb:origin.set_piece' } };
  s.lineups = { 1: { home: [14], guest: [] }, 2: { home: [9], guest: [] } };
  return { s, shot, counter };
}

test('Auswahl je Spiel: Ereignisse und Tags der gezeigten Szenen', () => {
  const sel = selectionOf([
    { gameId: 1, video: 'a', eventId: 3 }, { gameId: 1, video: 'a', tagId: 't1' }, { gameId: 2, video: 'b', eventId: 5 }
  ]);
  assert.deepEqual([...sel.get('1:a').events], [3]);
  assert.deepEqual([...sel.get('1:a').tags], ['t1']);
  assert.deepEqual([...sel.get('2:b').events], [5]);
});

test('Szenen aus Tags tragen die Tag-ID, damit die Auswahl sie findet', () => {
  const { counter } = work();
  const scenes = collectScenes('home');
  assert.ok(scenes.some(x => x.tagId === counter.id));
});

test('Eintrag: veröffentlichte Version statt Sync, Analyse nur für die Auswahl', () => {
  const { counter } = work();
  const e = teamEntry(4, { events: new Set([1]), tags: new Set([counter.id]) });
  assert.equal(e.pv, 4);
  assert.equal(e.s, undefined, 'kein Sync, wenn die Version genügt');
  assert.deepEqual(e.t.map(t => t.c).sort(), ['counter', 'empty_net'], 'Konter gewählt, Torhüter raus immer dabei');
  assert.deepEqual(Object.keys(e.d), ['1']);
  assert.deepEqual(Object.keys(e.l), ['1']);
  assert.equal(e.o.leadIn, 8);
});

test('Eintrag ohne veröffentlichte Version trägt den Sync; ohne Auswahl nur die immer nötigen Tags', () => {
  work();
  const e = teamEntry(null);
  assert.equal(e.s.periods[2].start, 2520);
  assert.equal(e.s.placed[1], 500);
  assert.ok(e.t.every(t => KEEP_ALWAYS.has(t.c)));
  assert.equal(e.d, undefined);
});

test('Hin und zurück über den Link: Sync, Tags und Torbeschreibung kommen an', async () => {
  const { counter } = work();
  const e = teamEntry(null, { events: new Set([1]), tags: new Set([counter.id]) });
  const text = await encodeShare(teamPayload(2449, 'Team A', [e]));
  const p = await decodeShare(text);
  assert.ok(isTeamPayload(p));
  assert.equal(p.liga, '2449');
  setup(); // anderer, leerer Stand
  const source = loadGameState(structuredClone(FIXTURE), p.gs[0].vid, { entry: p.gs[0] });
  assert.equal(source, 'shared');
  assert.equal(state.periods[1].start, 300);
  assert.deepEqual(state.goalDesc, { 1: { origin: 'fb:origin.transition' } });
  assert.equal(state.tags.length, 2);
  assert.equal(state.sharedView, true, 'nichts wird gespeichert');
  assert.equal(state.hideYouth, true, 'Jugendspieler nur mit Nummer');
});

test('Eintrag mit Version: der veröffentlichte Sync wird geladen, die Analyse aus dem Link kommt dazu', () => {
  const { counter } = work();
  const pub = buildSyncFile();
  const e = teamEntry(3, { events: new Set([2]), tags: new Set([counter.id]) });
  setup();
  applyTeamEntry(e, pub);
  assert.equal(state.periods[3].start, 4740);
  assert.deepEqual(Object.keys(state.goalDesc), ['2']);
  assert.ok(state.tags.some(t => t.code === 'counter'));
});

test('Teilen-Link eines Spiels ist kein Team-Link', () => {
  assert.equal(isTeamPayload({ v: 1, g: 58668 }), false);
  assert.equal(isTeamPayload(teamPayload(null, 'X', [])), true);
});
