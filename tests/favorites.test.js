// Sterne: bauen, prüfen, abgleichen, Playlist daraus
import test from 'node:test';
import assert from 'node:assert/strict';
import { favPlaylist, favTeamPlaylist, favCommunityPlaylist, favGame, favScene, cleanFav, planFavs, favsToPlaylist } from '../web/js/favorites.js';

const scene = (over = {}) => ({ gameId: 58668, video: 'lfIFpRsE55I', start: 120.04, end: 133, code: 'Tor BAL', side: 'home', kind: 'goal',
  labels: [['Abschnitt', '1. Drittel'], ['Spielzeit', '05:53'], ['Spieler', '#7']], date: '2026-10-11', opp: 'TV Eiche Horn Bremen', home: true,
  result: '5:4', eventId: 9001, ...over });
const at = s => `2026-12-11T10:00:0${s}.000Z`;

test('Schlüssel und Links der Sterne', () => {
  assert.equal(favPlaylist({ id: 'AbCdEfGhIjKl', name: 'Überzahl', items: [1, 2] }).k, 'pl:AbCdEfGhIjKl');
  assert.equal(favTeamPlaylist({ von: 7, id: 'AbCdEfGhIjKl', name: 'X', items: 3, team_name: 'Herren' }).href, 'szenen.html?playlist=AbCdEfGhIjKl&von=7');
  assert.equal(favCommunityPlaylist({ id: 'AbCdEfGhIjKl', name: 'X', items: 1, teams: ['A'] }).sub, '1 Szene · A');
  const g = favGame({ gameId: 58668, video: 'lfIFpRsE55I', home: 'Baltic Storms', guest: 'TV Eiche Horn Bremen', date: '2026-10-11', result: '5:4' });
  assert.deepEqual([g.k, g.title, g.sub, g.href], ['game:58668:lfIFpRsE55I', 'Baltic Storms – TV Eiche Horn Bremen', '11.10.2026 · 5:4', './?spiel=58668&video=lfIFpRsE55I']);
  assert.equal(favGame({ gameId: 5 }).k, 'game:5:ohne-video');
});

test('Szenen-Stern: Herkunft als Schlüssel, Momentaufnahme ohne Notiz, Link ab Szenenbeginn', () => {
  const f = favScene(scene(), 'Baltic Storms');
  assert.equal(f.k, 'scene:58668:lfIFpRsE55I:e9001:Tor BAL');
  assert.equal(f.href, './?spiel=58668&video=lfIFpRsE55I&t=120&e=9001&modus=ansehen');
  assert.equal(f.sub, '11.10.2026 · Baltic Storms gegen TV Eiche Horn Bremen · 5:4 · 1. Drittel 05:53');
  assert.equal(f.item.id, undefined);
  assert.equal(f.item.note, undefined);
  assert.equal(f.item.s, 120);
  assert.ok(cleanFav(f));
});

test('Prüfen: nur eigene Seiten als Link, Art passt zum Schlüssel', () => {
  const ok = favGame({ gameId: 1, video: 'lfIFpRsE55I' }, null, at(1));
  assert.ok(cleanFav(ok));
  assert.equal(cleanFav({ ...ok, href: 'javascript:alert(1)' }), null);
  assert.equal(cleanFav({ ...ok, href: 'https://boese.example/?x' }), null);
  assert.equal(cleanFav({ ...ok, href: './?spiel=1" onclick="x' }), null);
  assert.equal(cleanFav({ ...ok, t: 'pl' }), null);
  assert.equal(cleanFav({ ...ok, k: 'game:' }), null);
  assert.equal(cleanFav({ ...ok, title: '' }), null);
  assert.equal(cleanFav({ ...favScene(scene(), 'A'), item: null }), null);
  assert.equal(cleanFav({ ...ok, at: 'gestern' }).at.length, 24);
});

test('Abgleich: hier und dort dazugekommen, hier und dort weggenommen', () => {
  const a = favGame({ gameId: 1 }, null, at(1)), b = favGame({ gameId: 2 }, null, at(2)), c = favGame({ gameId: 3 }, null, at(3)), d = favGame({ gameId: 4 }, null, at(4));
  // Basis: a, b. Hier: a weg, c neu. Dort: b weg, d neu.
  const r = planFavs({ base: [a.k, b.k], local: [b, c], remote: [a, d] });
  assert.deepEqual(r.list.map(f => f.k), [d.k, c.k]);
  assert.deepEqual(r.add.map(f => f.k), [c.k]);
  assert.deepEqual(r.remove, [a.k]);
});

test('Abgleich ohne Basis: alles von beiden Seiten, nichts geht verloren', () => {
  const a = favGame({ gameId: 1 }, null, at(1)), b = favGame({ gameId: 2 }, null, at(2));
  const r = planFavs({ base: null, local: [a], remote: [b] });
  assert.deepEqual(r.list.map(f => f.k).sort(), [a.k, b.k].sort());
  assert.deepEqual(r.add.map(f => f.k), [a.k]);
  assert.deepEqual(r.remove, []);
  const same = planFavs({ base: [a.k], local: [a], remote: [a] });
  assert.deepEqual([same.add, same.remove], [[], []]);
});

test('Aus Szenen-Sternen eine Playlist, in der Reihenfolge des Sammelns', () => {
  const f1 = favScene(scene({ eventId: 1, start: 10, end: 20 }), 'A', at(2));
  const f2 = favScene(scene({ eventId: 2, start: 30, end: 40 }), 'A', at(1));
  const pl = favsToPlaylist([f1, favGame({ gameId: 1 }), f2], 'Besprechung', at(3));
  assert.equal(pl.name, 'Besprechung');
  assert.deepEqual(pl.items.map(x => x.ev), [2, 1]);
  assert.ok(pl.items.every(x => /^[\w-]{8}$/.test(x.id) && x.note === ''));
});
