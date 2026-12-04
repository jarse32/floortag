// Tests für die Sicherung aller Stände eines Browsers
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBackup, readBackup, planImport, importSummary } from '../web/js/backup.js';

const S = o => JSON.stringify(o);
const sync = periods => S({ periods, placed: {}, anchors: {}, missing: {}, periodLen: 1200 });
const tag = (id, v) => ({ id, code: 'shot', v, team: 'home', outcome: null, place: null, players: { home: null, guest: null }, comment: '' });
const meta = (home, guest, date) => S({ home, guest, date, progress: { stage: 1 } });

test('Sicherung enthält nur Spielstände, gewählte Videos und Bearbeitungsschlüssel', () => {
  const b = buildBackup({
    'floortag:1001:vidA': sync({ 1: { start: 10 } }),
    'floortag-tags:1001:vidA': S({ tags: [tag('a', 5)] }),
    'floortag-meta:1001:vidA': meta('Heim', 'Gast', '2026-11-29'),
    'floortag-video:1001': 'vidA',
    'floortag-publish:vidA': 'geheim',
    'floortag:mode': 'analysis',
    'floortag:youtube-consent': '1',
    'floortag-league:2449': '{}',
    'anderes': 'x'
  }, '2026-12-04T20:00:00Z');
  assert.equal(b.format, 'floortag-backup');
  assert.equal(b.games, 1);
  assert.deepEqual(Object.keys(b.items).sort(), ['floortag-meta:1001:vidA', 'floortag-publish:vidA', 'floortag-tags:1001:vidA', 'floortag-video:1001', 'floortag:1001:vidA']);
  assert.deepEqual(readBackup(JSON.parse(JSON.stringify(b))), b.items);
  assert.throws(() => readBackup({ format: 'floortag-tags' }), /keine FloorTag-Sicherung/);
  // Fremde Schlüssel in der Datei werden nicht eingespielt
  assert.deepEqual(readBackup({ format: 'floortag-backup', items: { 'floortag:mode': 'x', 'floortag-video:7': 'v' } }), { 'floortag-video:7': 'v' });
});

test('Einspielen: neue Spiele komplett, gemeinsame zusammengeführt, eigener Sync bleibt', () => {
  const own = {
    'floortag:1001:vidA': sync({ 1: { start: 10 } }),
    'floortag-tags:1001:vidA': S({ tags: [tag('a1', 100)], complete: {}, lineups: {}, goalDesc: { 5: { 'fb:facet.origin': 'fb:origin.transition' } } }),
    'floortag-meta:1001:vidA': meta('Heim', 'Gast', '2026-11-29'),
    'floortag:1003:vidC': sync({}), // nur Ligalängen, keine Arbeit
    'floortag-publish:vidA': 'meins'
  };
  const items = {
    'floortag:1001:vidA': sync({ 1: { start: 12 } }), // abweichender Sync: eigener bleibt
    'floortag-tags:1001:vidA': S({ tags: [tag('b1', 100.4), tag('b2', 300)], complete: {}, lineups: {}, goalDesc: { 5: { 'fb:facet.origin': 'fb:origin.set_piece' } } }),
    'floortag-meta:1001:vidA': meta('Heim', 'Gast', '2026-11-29'),
    'floortag:1002:vidB': sync({ 1: { start: 20 } }),
    'floortag-tags:1002:vidB': S({ tags: [tag('c1', 50)] }),
    'floortag-meta:1002:vidB': meta('Nord', 'Süd', '2026-10-10'),
    'floortag:1003:vidC': sync({ 1: { start: 30 } }), // eigener ohne Arbeit: übernehmen
    'floortag-video:1002': 'vidB',
    'floortag-publish:vidA': 'anderer',
    'floortag-publish:vidB': 'neu'
  };
  const { writes, report } = planImport(own, items);
  // Spiel 1001: Sync bleibt, ein Tag kommt dazu, Torbeschreibung widerspricht
  assert.equal(writes['floortag:1001:vidA'], undefined);
  const merged = JSON.parse(writes['floortag-tags:1001:vidA']);
  assert.deepEqual(merged.tags.map(t => t.id), ['a1', 'b2']);
  assert.equal(merged.goalDesc[5]['fb:facet.origin'], 'fb:origin.transition');
  assert.equal(writes['floortag-meta:1001:vidA'], null); // wird neu berechnet
  const g1 = report.games.find(g => g.gameId === 1001);
  assert.equal(g1.status, 'merged');
  assert.equal(g1.syncKept, true);
  assert.deepEqual(g1.conflicts, [5]);
  assert.equal(g1.label, 'Heim – Gast (29.11.2026)');
  // Spiel 1002: neu, mit Eckdaten und gewähltem Video
  assert.equal(report.games.find(g => g.gameId === 1002).status, 'new');
  assert.equal(writes['floortag-meta:1002:vidB'], items['floortag-meta:1002:vidB']);
  assert.equal(writes['floortag-video:1002'], 'vidB');
  // Spiel 1003: eigener Stand ohne Arbeit, Sync aus der Sicherung
  assert.equal(writes['floortag:1003:vidC'], items['floortag:1003:vidC']);
  // Neues Spiel ohne Eckdaten in der Sicherung: Schlüssel trotzdem dabei, damit „Rückgängig“ ihn entfernt
  assert.equal(planImport({}, { 'floortag:1009:vidZ': sync({ 1: { start: 1 } }) }).writes['floortag-meta:1009:vidZ'], null);
  assert.equal(report.games.find(g => g.gameId === 1003).status, 'merged');
  // Bearbeitungsschlüssel: fehlender dazu, eigener bleibt
  assert.equal(writes['floortag-publish:vidB'], 'neu');
  assert.equal(writes['floortag-publish:vidA'], undefined);
  assert.equal(report.keysAdded, 1);
  assert.equal(report.keysKept, 1);
  assert.equal(importSummary(report), '1 Spiel neu, 2 Spiele ergänzt, dabei 1 Tag hinzugekommen. 1 Bearbeitungsschlüssel übernommen.');
});

test('Zweimal einspielen ändert nichts mehr', () => {
  const own = { 'floortag:1001:vidA': sync({ 1: { start: 10 } }), 'floortag-tags:1001:vidA': S({ tags: [tag('a1', 100)] }) };
  const items = { 'floortag:1001:vidA': sync({ 1: { start: 10 } }), 'floortag-tags:1001:vidA': S({ tags: [tag('b1', 300)] }) };
  const first = planImport(own, items);
  const after = { ...own };
  for (const [k, v] of Object.entries(first.writes)) if (v == null) delete after[k]; else after[k] = v;
  const second = planImport(after, items);
  assert.deepEqual(Object.keys(second.writes), []);
  assert.equal(second.report.games[0].status, 'same');
  assert.equal(importSummary(second.report), 'Nichts Neues: Das Spiel der Sicherung ist schon in diesem Browser.');
});
