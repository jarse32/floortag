// Tests für den Abgleich des eigenen Stands mit dem Account (cloudmerge.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flatten, unflatten, mergeLayer, planGame, baseHashes, hashesOf, sameState } from '../web/js/cloudmerge.js';

const tag = (id, v, extra = {}) => ({ id, code: 'shot', v, team: 'home', outcome: null, ...extra });
const sync = (extra = {}) => ({ periods: { 1: { start: 300, end: 1900 } }, placed: { 11: 900, 12: 1100 }, leadIn: 8, syncSource: null, ...extra });
const tags = (list, extra = {}) => ({ tags: list, complete: {}, lineups: {}, goalDesc: {}, ...extra });
const st = (s, t, meta = null) => ({ sync: s, tags: t, meta });
// Basis aus einem Stand, wie nach einem Abgleich
const baseOf = (x, rev = 1) => ({ rev, h: baseHashes(x) });

test('Zerlegen und Zusammensetzen ergibt denselben Stand (ohne leere Felder)', () => {
  const t = tags([tag('b', 20), tag('a', 10)], { lineups: { 11: { home: [7], guest: [] } }, goalDesc: { 11: { 'fb:origin': 'fb:origin.transition' } } });
  const back = unflatten(flatten(t));
  assert.deepEqual(back.tags.map(x => x.id), ['a', 'b']); // nach Videozeit
  assert.deepEqual(back.lineups, t.lineups);
  assert.deepEqual(back.goalDesc, t.goalDesc);
  assert.equal(back.complete, undefined);
  assert.deepEqual(unflatten(flatten(sync())), sync());
  assert.deepEqual([...flatten([tag('x', 1)]).keys()], ['tags#x']); // ganz alte Tag-Ebene: nur die Liste
});

test('Nur eine Seite geändert: diese Änderung gilt, auch Löschen', () => {
  const b = tags([tag('a', 10), tag('b', 20)]);
  const local = tags([tag('a', 10), tag('b', 20, { outcome: 'goal' })]);           // hier ergänzt
  const remote = tags([tag('a', 10)]);                                               // dort b gelöscht … und hier geändert
  const r = mergeLayer(hashesOf(b), local, remote);
  assert.deepEqual(r.result.tags.map(t => t.id), ['a', 'b'], 'geändert schlägt gelöscht');
  const r2 = mergeLayer(hashesOf(b), b, remote);
  assert.deepEqual(r2.result.tags.map(t => t.id), ['a'], 'unverändert hier, gelöscht dort → gelöscht');
  const r3 = mergeLayer(hashesOf(b), tags([tag('b', 20)]), b);
  assert.deepEqual(r3.result.tags.map(t => t.id), ['b'], 'gelöscht hier, unverändert dort → gelöscht');
});

test('Gleichzeitige Ergänzungen auf zwei Geräten bleiben beide erhalten', () => {
  const b = tags([tag('a', 10)]);
  const r = mergeLayer(hashesOf(b), tags([tag('a', 10), tag('hier', 15)]), tags([tag('a', 10), tag('dort', 30)]));
  assert.deepEqual(r.result.tags.map(t => t.id), ['a', 'hier', 'dort']);
  assert.equal(r.conflicts, 0);
});

test('Beide ändern denselben Eintrag: dieses Gerät gilt, gezählt als Widerspruch', () => {
  const b = sync();
  const r = mergeLayer(hashesOf(b), sync({ placed: { 11: 905, 12: 1100 } }), sync({ placed: { 11: 910, 12: 1200 } }));
  assert.deepEqual(r.result.placed, { 11: 905, 12: 1200 });
  assert.equal(r.conflicts, 1);
});

test('Neues Gerät ohne eigenen Stand: alles vom Account', () => {
  const remote = { rev: 3, ...st(sync(), tags([tag('a', 10)]), { home: 'Heim', updated: '2026-12-01' }) };
  const p = planGame({ base: null, local: null, remote });
  assert.deepEqual(p.write.tags, remote.tags);
  assert.deepEqual(p.write.meta, remote.meta);
  assert.equal(p.push, null);
});

test('Nur in diesem Browser: hochladen', () => {
  const local = st(sync(), tags([tag('a', 10)]));
  const p = planGame({ base: null, local, remote: null });
  assert.equal(p.write, undefined);
  assert.deepEqual(p.push.tags, local.tags);
});

test('Erster Abgleich mit Stand auf beiden Seiten: gleiche Szene wird nicht doppelt', () => {
  const local = st(sync(), tags([tag('l1', 10.4, { outcome: 'saved' }), tag('l2', 50)]));
  const remote = { rev: 2, ...st(sync({ placed: { 11: 900, 12: 1100, 13: 1500 } }), tags([tag('r1', 10, { comment: 'gut' }), tag('r2', 80)])) };
  const p = planGame({ base: null, local, remote });
  assert.deepEqual(p.state.tags.tags.map(t => t.id), ['l1', 'l2', 'r2']);
  assert.equal(p.state.tags.tags[0].comment, 'gut', 'leere Angabe ergänzt');
  assert.deepEqual(p.state.sync.placed, { 11: 900, 12: 1100, 13: 1500 });
  assert.ok(p.write && p.push);
});

test('Am Account gelöscht, hier unverändert: hier auch löschen; hier geändert: wieder hochladen', () => {
  const local = st(sync(), tags([tag('a', 10)]));
  assert.equal(planGame({ base: baseOf(local), local, remote: null }).write, null);
  const changed = st(sync(), tags([tag('a', 10), tag('b', 20)]));
  const p = planGame({ base: baseOf(local), local: changed, remote: null });
  assert.equal(p.write, undefined);
  assert.ok(p.push);
});

test('Hier gelöscht, am Account unverändert: dort löschen; dort geändert: zurückholen', () => {
  const remote = { rev: 4, ...st(sync(), tags([tag('a', 10)])) };
  assert.equal(planGame({ base: baseOf(remote), local: null, remote }).remove, true);
  const newer = { rev: 5, ...st(sync(), tags([tag('a', 10), tag('b', 20)])) };
  const p = planGame({ base: baseOf(remote), local: null, remote: newer });
  assert.equal(p.remove, false);
  assert.deepEqual(p.write.tags.tags.map(t => t.id), ['a', 'b']);
});

test('Alles gleich: nichts schreiben, nichts hochladen; nur Eckdaten zählen nicht als Änderung', () => {
  const local = st(sync(), tags([tag('a', 10)]), { updated: '2026-12-09' });
  const remote = { rev: 1, ...st(sync(), tags([tag('a', 10)]), { updated: '2026-12-01' }) };
  const p = planGame({ base: baseOf(local), local, remote });
  assert.equal(p.write, undefined);
  assert.equal(p.push, null);
  assert.ok(sameState(p.state, local));
});

test('Hier ergänzt, dort ergänzt: beide Seiten bekommen das Ergebnis', () => {
  const b = st(sync(), tags([tag('a', 10)]));
  const local = st(sync({ leadIn: 6 }), tags([tag('a', 10), tag('hier', 15)]));
  const remote = { rev: 2, ...st(sync({ periods: { 1: { start: 300, end: 1900 }, 2: { start: 2500, end: null } } }), tags([tag('a', 10), tag('dort', 30)])) };
  const p = planGame({ base: baseOf(b), local, remote });
  assert.deepEqual(p.state.tags.tags.map(t => t.id), ['a', 'hier', 'dort']);
  assert.equal(p.state.sync.leadIn, 6);
  assert.deepEqual(Object.keys(p.state.sync.periods), ['1', '2']);
  assert.ok(p.write && p.push);
});

test('Leerer Stand zählt wie kein Stand', () => {
  const p = planGame({ base: null, local: st({}, tags([])), remote: null });
  assert.equal(p.push, null);
  assert.equal(p.write, undefined);
});
