// Playlisten: Momentaufnahmen, Bearbeiten, Aufräumen und Abgleich mit dem Account
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPlaylist, itemOf, sceneOf, addScenes, moveItem, removeItem, setNote, shiftItem, rename,
  totalSec, gameCount, cleanPlaylist, originKey, planPlaylist, playlistHash, MAX_ITEMS, MAX_NOTE
} from '../web/js/playlist.js';

// Zufall mit fester Folge, damit IDs vorhersagbar sind
function seq() { let n = 0; return () => ((n++ * 0.6180339887) % 1); }
const T = '2026-12-09T10:00:00.000Z', T2 = '2026-12-09T11:00:00.000Z';

const scene = (over = {}) => ({
  gameId: 58668, video: 'lfIFpRsE55I', start: 123.44, end: 136.06, code: 'Tor BAL', side: 'home', kind: 'goal',
  labels: [['Abschnitt', '1. Drittel'], ['Spielzeit', '5:53'], ['Spieler', '#7 Spieler Heim 7']],
  date: '2026-10-12', opp: 'TV Eiche Horn Bremen', home: true, result: '5:4', eventId: 1001, cats: ['goal'], vocab: ['fb:origin.transition'],
  ...over
});

test('Eintrag ist eine Momentaufnahme der Szene mit Herkunft', () => {
  const it = itemOf(scene(), 'Baltic Storms', seq());
  assert.equal(it.id.length, 8);
  assert.deepEqual([it.g, it.v, it.s, it.e, it.ev, it.tag, it.team], [58668, 'lfIFpRsE55I', 123.4, 136.1, 1001, null, 'Baltic Storms']);
  assert.deepEqual(it.labels[2], ['Spieler', '#7 Spieler Heim 7']);
  const sc = sceneOf(it);
  assert.equal(sc.pk, it.id);
  assert.equal(sc.start, 123.4);
  assert.equal(sc.team, 'Baltic Storms');
  assert.deepEqual(sc.vocab, ['fb:origin.transition']);
});

test('Anhängen lässt gleiche Szenen weg, auch nach verschobener Zeit', () => {
  let pl = createPlaylist('  Überzahl   Oktober ', T, seq());
  assert.equal(pl.name, 'Überzahl Oktober');
  assert.equal(pl.id.length, 12);
  let r = addScenes(pl, [scene(), scene({ eventId: 1002, start: 300, end: 310 })], 'Baltic Storms', { now: T2, rand: seq() });
  assert.equal(r.added, 2);
  assert.equal(r.playlist.updated, T2);
  pl = r.playlist;
  // gleiches Ereignis mit anderem Start (z. B. Sync nachgebessert) und ein Tag
  r = addScenes(pl, [scene({ start: 125 }), scene({ eventId: undefined, tagId: 't1', code: 'Torschuss BAL', start: 400, end: 410 })], 'Baltic Storms', { now: T2, rand: seq() });
  assert.deepEqual([r.added, r.skipped], [1, 1]);
  assert.equal(r.playlist.items.length, 3);
  // nichts Neues: Playlist bleibt dasselbe Objekt
  const again = addScenes(r.playlist, [scene()], 'Baltic Storms');
  assert.equal(again.playlist, r.playlist);
});

test('Szenen ohne Ereignis oder Tag gelten über Zeit und Code als gleich', () => {
  const a = { g: 1, v: 'abcdefghijk', s: 10.04, code: 'Überzahl BAL' };
  assert.equal(originKey(a), originKey({ gameId: 1, video: 'abcdefghijk', start: 10, code: 'Überzahl BAL' }));
});

test('Höchstzahl an Einträgen', () => {
  const many = Array.from({ length: MAX_ITEMS + 5 }, (_, i) => scene({ eventId: i, start: i * 20, end: i * 20 + 10 }));
  const r = addScenes(createPlaylist('Viel', T), many, 'X');
  assert.equal(r.added, MAX_ITEMS);
  assert.equal(r.full, 5);
});

test('Reihenfolge, Entfernen, Notiz, Umbenennen', () => {
  let pl = addScenes(createPlaylist('A', T), [scene({ eventId: 1 }), scene({ eventId: 2 }), scene({ eventId: 3 })], 'X', { rand: seq() }).playlist;
  const [a, b, c] = pl.items.map(x => x.id);
  pl = moveItem(pl, c, -1, T2);
  assert.deepEqual(pl.items.map(x => x.id), [a, c, b]);
  assert.equal(moveItem(pl, a, -1), pl, 'erster Eintrag lässt sich nicht weiter nach oben schieben');
  pl = removeItem(pl, c);
  assert.deepEqual(pl.items.map(x => x.id), [a, b]);
  pl = setNote(pl, a, '  Achtet auf die Staffelung links  ');
  assert.equal(pl.items[0].note, 'Achtet auf die Staffelung links');
  assert.equal(setNote(pl, a, 'x'.repeat(500)).items[0].note.length, MAX_NOTE);
  assert.equal(rename(pl, '   '), pl, 'leerer Name ändert nichts');
  assert.equal(rename(pl, 'Neu').name, 'Neu');
});

test('Beginn und Ende verschieben, mindestens zwei Sekunden, nicht vor 0', () => {
  let pl = addScenes(createPlaylist('A', T), [scene({ start: 1, end: 6 })], 'X').playlist;
  const id = pl.items[0].id;
  pl = shiftItem(pl, id, 'start', -5);
  assert.equal(pl.items[0].s, 0);
  pl = shiftItem(pl, id, 'start', 10);
  assert.equal(pl.items[0].s, 4);
  pl = shiftItem(pl, id, 'end', -10);
  assert.equal(pl.items[0].e, 6);
  pl = shiftItem(pl, id, 'end', 1);
  assert.equal(pl.items[0].e, 7);
  assert.equal(totalSec(pl), 3);
  assert.equal(gameCount(pl), 1);
});

test('Aufräumen verwirft Unbrauchbares und kürzt Felder', () => {
  assert.equal(cleanPlaylist(null), null);
  assert.equal(cleanPlaylist({ id: 'kurz' }), null);
  const pl = cleanPlaylist({
    id: 'abcdefghijkl', name: 'x'.repeat(200), items: [
      { id: 'aaaaaaaa', g: 5, v: 'lfIFpRsE55I', s: 10, e: 20, code: 'Tor', side: 'home', labels: [['A', 'B'], 'kaputt'], ev: { böse: 1 }, note: 'n' },
      { id: 'aaaaaaaa', g: 5, v: 'lfIFpRsE55I', s: 30, e: 40 }, // doppelte ID bekommt eine neue
      { id: 'bbbbbbbb', g: 5, v: 'kein-video', s: 1, e: 2 },
      { id: 'cccccccc', g: 5, v: 'lfIFpRsE55I', s: 5, e: 5 }
    ]
  });
  assert.equal(pl.name.length, 80);
  assert.equal(pl.items.length, 2);
  assert.deepEqual(pl.items[0].labels, [['A', 'B']]);
  assert.equal(pl.items[0].ev, null);
  assert.notEqual(pl.items[1].id, 'aaaaaaaa');
});

test('Abgleich: nur eine Seite geändert, diese gilt', () => {
  const pl = addScenes(createPlaylist('A', T), [scene()], 'X').playlist;
  const base = { rev: 3, h: playlistHash(pl) };
  assert.equal(planPlaylist({ base, local: pl, remote: { rev: 3, data: pl } }).action, 'none');
  const edited = rename(pl, 'B');
  assert.equal(planPlaylist({ base, local: edited, remote: { rev: 3, data: pl } }).action, 'push');
  assert.equal(planPlaylist({ base, local: pl, remote: { rev: 4, data: edited } }).action, 'take');
  assert.equal(planPlaylist({ base, local: null, remote: { rev: 3, data: pl } }).action, 'deleteRemote');
  assert.equal(planPlaylist({ base, local: pl, remote: null }).action, 'deleteLocal');
});

test('Abgleich: beide geändert, dieses Gerät gilt; gelöscht gegen geändert, geändert bleibt', () => {
  const pl = addScenes(createPlaylist('A', T), [scene()], 'X').playlist;
  const base = { rev: 3, h: playlistHash(pl) };
  const mine = rename(pl, 'Meins'), theirs = rename(pl, 'Fremd');
  const r = planPlaylist({ base, local: mine, remote: { rev: 4, data: theirs } });
  assert.deepEqual([r.action, r.data.name], ['push', 'Meins']);
  assert.equal(planPlaylist({ base, local: null, remote: { rev: 4, data: theirs } }).action, 'take');
  assert.equal(planPlaylist({ base, local: mine, remote: null }).action, 'push');
});

test('Abgleich ohne Basis: Einträge vom Account kommen dazu', () => {
  const pl = addScenes(createPlaylist('A', T), [scene({ eventId: 1 })], 'X', { rand: seq() }).playlist;
  const other = addScenes(pl, [scene({ eventId: 2 })], 'X', { rand: () => 0.99 }).playlist;
  const r = planPlaylist({ base: null, local: pl, remote: { rev: 1, data: other } });
  assert.equal(r.action, 'push');
  assert.equal(r.data.items.length, 2);
  assert.equal(planPlaylist({ base: null, local: null, remote: { rev: 1, data: other } }).action, 'take');
  assert.equal(planPlaylist({ base: null, local: pl, remote: null }).action, 'push');
});
