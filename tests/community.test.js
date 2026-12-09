// Tests für die Community-Ebene: Filter ohne Personenbezug
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { communityLayer, communityDropped, communityStats, fromCommunity, sameLayer, COMMUNITY_CODES } from '../web/js/community.js';

const layer = {
  tags: [
    { id: 't1', code: 'shot', v: 120.5, team: 'home', outcome: 'on', place: null, players: { home: 7, guest: null }, comment: 'Spieler Heim 7 schießt', loc: { x: 8.5, y: -2.25 } },
    { id: 't2', code: 'faceoff', v: 60, team: 'guest', outcome: 'guest', place: 'center', players: { home: 9, guest: 12 }, comment: '' },
    { id: 't3', code: 'goalie', v: 0, team: 'home', players: { home: 1, guest: null }, comment: '' },
    { id: 't4', code: 'special', v: 300, team: null, players: { home: null, guest: null }, comment: 'Verletzung von #12' },
    { id: 't5', code: 'empty_net', v: 3500, end: 3560, team: 'guest', players: { home: null, guest: null }, comment: '', extra: 'weg' },
    { id: 't6', code: 'penalty_shot', v: 4000, team: 'home', outcome: 'goal', shootout: true, players: { home: 10, guest: null }, comment: '' },
    { id: 't7', code: 'unbekannt', v: 10 }
  ],
  complete: { 1: { home: true, guest: false }, 2: { home: 'ja' }, x: { home: true } },
  lineups: { 9001: { home: [7, 9], guest: [12] } },
  goalDesc: {
    9001: { origin: 'fb:origin.transition', tag: [], cause: ['fb:cause.none'], raw: { pass_count: 3, name: 'Spieler' }, note: 'Spieler Heim 7' },
    'x1': { origin: 'fb:origin.transition' }
  }
};

test('Community-Ebene: nur erlaubte Codes, keine Spieler, Kommentare, Aufstellungen oder fremden Felder', () => {
  const c = communityLayer(layer);
  assert.deepEqual(c.tags.map(t => t.id), ['t2', 't1', 't5', 't6']);
  for (const t of c.tags) {
    assert.ok(COMMUNITY_CODES.includes(t.code));
    assert.equal(t.players, undefined);
    assert.equal(t.comment, undefined);
    assert.equal(t.extra, undefined);
  }
  assert.deepEqual(c.tags.find(t => t.id === 't1'), { id: 't1', code: 'shot', v: 120.5, team: 'home', outcome: 'on', loc: { x: 8.5, y: -2.25 } });
  assert.deepEqual(c.tags.find(t => t.id === 't5'), { id: 't5', code: 'empty_net', v: 3500, team: 'guest', end: 3560 });
  assert.equal(c.tags.find(t => t.id === 't6').shootout, true);
  assert.equal(c.lineups, undefined);
  assert.ok(!JSON.stringify(c).includes('Spieler'));
});

test('Community-Ebene: Haken nur als true, Torbeschreibungen nur mit Begriffen und Zahlen; „Keine“ bleibt', () => {
  const c = communityLayer(layer);
  assert.deepEqual(c.complete, { 1: { home: true } });
  assert.deepEqual(c.goalDesc, { 9001: { origin: 'fb:origin.transition', tag: [], cause: ['fb:cause.none'], raw: { pass_count: 3 } } });
});

test('Community-Ebene: zweimal filtern ändert nichts, unsinnige Eingaben ergeben eine leere Ebene', () => {
  const c = communityLayer(layer);
  assert.deepEqual(communityLayer(c), c);
  assert.ok(sameLayer(layer, c));
  assert.deepEqual(communityLayer(null ?? {}), { tags: [], complete: {}, goalDesc: {} });
  assert.deepEqual(communityLayer({ tags: 'x', complete: 3, goalDesc: [] }), { tags: [], complete: {}, goalDesc: {} });
});

test('Community-Ebene: Hinweis, was wegfällt, und Kennzahlen', () => {
  assert.deepEqual(communityDropped(layer), { tags: 3, players: 4, comments: 2, lineups: 1 });
  assert.deepEqual(communityStats(communityLayer(layer)), { tags: 4, goals: 1 });
});

test('Community-Ebene als Tag-Ebene: Spieler leer, Kommentar leer, Aufstellungen leer', () => {
  const t = fromCommunity(communityLayer(layer));
  assert.deepEqual(t.lineups, {});
  assert.ok(t.tags.every(x => x.players.home === null && x.players.guest === null && x.comment === ''));
  assert.equal(t.tags.find(x => x.id === 't2').place, 'center');
  assert.equal(t.tags.find(x => x.id === 't1').place, null);
});

test('Community-Playlist: ohne Notizen und ohne Labels mit Personen, eigene Playlist bleibt', async () => {
  const { communityPlaylist } = await import('../web/js/community.js');
  const pl = { id: 'Abcdefghij-_', name: 'Überzahl', created: 'x', updated: 'y', items: [{
    id: 'aaaaaaaa', g: 58668, v: 'lfIFpRsE55I', s: 10, e: 20, code: 'Tor BAL', side: 'home', kind: 'goal', team: 'Baltic Storms',
    labels: [['Spielstand', '1:0'], ['Spieler', '#7 Spieler Heim 7'], ['Vorlage', '#9'], ['Auf dem Feld BAL', '#7 #9'], ['Torhüter', '#1'],
      ['Torhüter raus', 'BAL'], ['Spieler TVEH', '#12'], ['Gegenspieler', '#3'], ['Kommentar', 'gut'], ['Stärke', '5 gegen 4']],
    vocab: ['fb:origin.transition', 'Spieler'], note: 'Spieler Heim 7 besser staffeln', ev: 9001, tag: null
  }] };
  const c = communityPlaylist(pl);
  assert.deepEqual(c.items[0].labels, [['Spielstand', '1:0'], ['Torhüter raus', 'BAL'], ['Stärke', '5 gegen 4']]);
  assert.equal(c.items[0].note, '');
  assert.deepEqual(c.items[0].vocab, ['fb:origin.transition']);
  assert.ok(!JSON.stringify(c).includes('Spieler Heim'));
  assert.equal(pl.items[0].note, 'Spieler Heim 7 besser staffeln');
  assert.equal(communityPlaylist({ id: 'kaputt' }), null);
});
