// Tests für das Schuss-Modul: Datensätze, Verknüpfung mit Toren, Angriffsrichtung, Export, Datenschutz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addTag, updateTag } from '../web/js/tags.js';
import { computeStats } from '../web/js/stats.js';
import { homeAttacksRight, attacksRight, teamForHalf, flipDirection, retargetShot, linkGoals, shotRecords, shotBuckets, goalCoverage,
  exportShots, toShotCsv, toShotJson, pseudonym, SHOT_SCHEMA_VERSION, strengthConcept, situationText,
  goalsWithoutShot, createGoalShots, goalFeatures, featureCoverage } from '../web/js/shots.js';
import { buildClips } from '../web/js/export.js';
import { packTag, unpackTag } from '../web/js/share.js';
import { mergeTagLayer } from '../web/js/merge.js';
import { setup, miniGame } from './helpers.js';

// Drittel 1–3 im Verhältnis 1:1: Videozeit = 1000/3000/5000 + Spielzeit
let id = 1;
const goal = (team, period, time, extra = {}) => ({ event_id: id++, event_type: 'goal', event_team: team, period, time, home_goals: 1, guest_goals: 0, goal_type: 'regular', ...extra });
const pen = (team, period, time) => ({ event_id: id++, event_type: 'penalty', event_team: team, period, time, penalty_type: 'penalty_2' });
function linear(evts = [], extra = {}) {
  const s = setup(miniGame(evts, extra));
  s.periods[1] = { start: 1000, end: 2200 };
  s.periods[2] = { start: 3000, end: 4200 };
  s.periods[3] = { start: 5000, end: 6200 };
  return s;
}
const players = {
  home: [{ player_id: 2001, trikot_number: 7, player_firstname: 'Spieler', player_name: 'Heim 7', youth: false },
    { player_id: 2002, trikot_number: 9, player_firstname: 'Spieler', player_name: 'Heim 9', youth: true }],
  guest: [{ player_id: 3001, trikot_number: 12, player_firstname: 'Spieler', player_name: 'Gast 12', youth: false }]
};
const shot = (team, v, outcome, loc = null) => addTag({ code: 'shot', v, team, outcome, loc });

test('Angriffsrichtung: Standard wechselt jedes Drittel, gesetzte Abschnitte bestimmen die übrigen', () => {
  const s = linear();
  assert.deepEqual([1, 2, 3, 4].map(homeAttacksRight), [true, false, true, false]);
  s.shotDir = { 2: 'right' };
  assert.deepEqual([1, 2, 3].map(homeAttacksRight), [false, true, false]);
  assert.equal(attacksRight('guest', 2), false);
  assert.equal(teamForHalf(true, 2), 'home');
  assert.equal(teamForHalf(false, 2), 'guest');
});

test('Seiten tauschen: Schüsse des Abschnitts wechseln das Team, die Position bleibt', () => {
  const s = linear();
  const a = shot('home', 1100, 'on', { x: 6, y: 2 });
  a.players.home = 7;
  const b = shot('home', 3100, 'off', { x: 8, y: 0 }); // 2. Drittel bleibt
  const c = shot('guest', 1200, 'off');                  // ohne Position bleibt
  const changed = flipDirection(1);
  assert.equal(s.shotDir[1], 'left');
  assert.deepEqual(changed.map(t => t.id), [a.id]);
  assert.equal(a.team, 'guest');
  assert.deepEqual(a.players, { home: null, guest: 7 });
  assert.deepEqual(a.loc, { x: 6, y: 2 });
  assert.equal(b.team, 'home');
  assert.equal(c.team, 'guest');
});

test('Team von Hand ändern: Punkt bleibt auf dem Feld', () => {
  linear();
  const t = shot('home', 1100, 'on', { x: 6, y: 2 });
  retargetShot(t, 'guest');
  assert.deepEqual(t.loc, { x: 27, y: -2 });
});

test('Schuss mit Ergebnis „Tor“ wird dem nächsten Tor desselben Teams zugeordnet', () => {
  const g1 = goal('home', 1, '5:00'), g2 = goal('guest', 1, '5:10'), g3 = goal('home', 1, '15:00');
  linear([g1, g2, g3]);
  const a = shot('home', 1303, 'goal', { x: 5, y: 1 }); // 3 s nach g1 (Videozeit 1300)
  const b = shot('guest', 1305, 'goal');                  // g2 bei 1310
  const c = shot('home', 1700, 'goal');                   // zu weit von g3 (1900)
  const links = linkGoals();
  assert.equal(links[a.id], g1.event_id);
  assert.equal(links[b.id], g2.event_id);
  assert.equal(c.id in links, false);
  const cov = goalCoverage();
  assert.deepEqual(cov.home, [1, 2]);
  assert.deepEqual(cov.guest, [0, 1]); // ohne Position zählt nicht
});

test('Statistik zählt Tor-Schüsse nicht doppelt', () => {
  const g1 = goal('home', 1, '5:00');
  linear([g1]);
  shot('home', 1300, 'goal', { x: 5, y: 1 });
  shot('home', 1400, 'on', { x: 9, y: 0 });
  const st = computeStats('all');
  assert.equal(st.home.goals, 1);
  assert.equal(st.home.shots, 2); // ein Tor (Saisonmanager) und ein Schuss aufs Tor
});

test('Datensatz: abgeleitete Spielzeit, Spielstärke, Distanz und Winkel', () => {
  const p = pen('guest', 2, '4:00');
  linear([p]);
  const t = shot('home', 3000 + 4 * 60 + 30, 'on', { x: 6, y: 0 });
  const [r] = shotRecords();
  assert.equal(r.period, 2);
  assert.equal(r.game_time, '04:30');
  assert.equal(r.game_time_s, 270);
  assert.equal(r.video_time_s, t.v);
  assert.equal(r.distance_m, 6);
  assert.equal(r.angle_deg, 15.2);
  assert.equal(r.distance_x_angle, 91.2);
  assert.deepEqual([r.shot_location_x, r.shot_location_y], [30.5, 10]);
  assert.deepEqual([r.strength, r.situation, r.strength_vocab], ['5v4', 'pp', 'fb:strength.pp.5v4']);
  assert.deepEqual([r.is_goal, r.on_target, r.result], [0, 1, 'on']);
});

test('Datensatz: Torhüter raus ergibt 6 gegen 5', () => {
  linear();
  addTag({ code: 'empty_net', v: 6000, team: 'home' });
  shot('home', 6050, 'off', { x: 10, y: 3 });
  shot('guest', 6060, 'blocked', { x: 20, y: 0 });
  const [a, b] = shotRecords();
  assert.deepEqual([a.strength, a.situation, a.extra_attacker, a.opponent_net_empty], ['6v5', 'ea', 1, 0]);
  assert.deepEqual([b.strength, b.situation, b.extra_attacker, b.opponent_net_empty], ['5v6', 'en', 0, 1]);
  assert.equal(situationText({ strength: [6, 5], powerPlay: true }), 'Überzahl 6gg5');
  assert.equal(situationText({ strength: [5, 5] }), '5gg5');
  // Ohne den genauen Begriff im Vokabular nur die oberste Ebene
  assert.equal(strengthConcept({ strength: [6, 3] }, id => id !== 'fb:strength.pp.6v3'), 'fb:strength.pp');
});

test('Datensatz ohne Position und außerhalb der Drittel', () => {
  linear();
  shot('home', 500, null);
  const [r] = shotRecords();
  assert.equal(r.x_m, null);
  assert.equal(r.distance_m, null);
  assert.equal(r.period, null);
  assert.equal(r.strength, null);
  assert.equal(r.is_goal, null);
});

test('Trefferquote nach Distanz und Winkel', () => {
  const g1 = goal('home', 1, '5:00');
  linear([g1]);
  shot('home', 1300, 'goal', { x: 3, y: 0 });
  shot('home', 1400, 'on', { x: 3, y: 1 });
  shot('guest', 1500, 'off', { x: 15, y: 0 });
  shot('guest', 1600, 'off'); // ohne Position: zählt nicht
  const b = shotBuckets(shotRecords());
  assert.deepEqual(b.distance[0].home, { shots: 2, goals: 1 });
  assert.deepEqual(b.distance[4].guest, { shots: 1, goals: 0 });
  assert.deepEqual(b.distance[0].all, { shots: 2, goals: 1 });
  const total = b.angle.reduce((n, x) => n + x.all.shots, 0);
  assert.equal(total, 3);
});

test('Export mit Namen: Jugendspieler nur mit Nummer', async () => {
  linear([], { players });
  const a = shot('home', 1100, 'on', { x: 6, y: 0 }); a.players.home = 7;
  const b = shot('home', 1200, 'off', { x: 8, y: 0 }); b.players.home = 9;
  const [ra, rb] = await exportShots({ privacy: 'names' });
  assert.deepEqual([ra.shooter_id, ra.shooter_number, ra.shooter_name], ['2001', 7, 'Spieler Heim 7']);
  assert.deepEqual([rb.shooter_number, rb.shooter_name], [9, null]);
});

test('Export pseudonymisiert: stabil, ohne Nummer und Name; „ohne Spieler“ lässt alles weg', async () => {
  linear([], { players });
  const a = shot('home', 1100, 'on', { x: 6, y: 0 }); a.players.home = 7;
  const b = shot('home', 1150, 'on', { x: 6, y: 0 }); b.players.home = 7;
  const c = shot('guest', 1200, 'off', { x: 8, y: 0 }); c.players.guest = 12;
  const recs = await exportShots({ privacy: 'pseudonym', secret: 'geheim' });
  assert.match(recs[0].shooter_id, /^P[0-9a-f]{10}$/);
  assert.equal(recs[0].shooter_id, recs[1].shooter_id);
  assert.notEqual(recs[0].shooter_id, recs[2].shooter_id);
  assert.equal(recs[0].shooter_number, null);
  assert.equal(recs[0].shooter_name, null);
  // Gleiche Person in einem anderen Spiel: gleiches Pseudonym (player_id), anderer Schlüssel: anderes
  assert.equal(recs[0].shooter_id, await pseudonym('geheim', 'id:2001'));
  assert.notEqual(recs[0].shooter_id, await pseudonym('anders', 'id:2001'));
  const none = await exportShots({ privacy: 'none' });
  assert.deepEqual([none[0].shooter_id, none[0].shooter_number, none[0].shooter_name], [null, null, null]);
});

test('JSON und CSV: Schema-Version, Felder, spätere Merkmale als eigene Spalten', async () => {
  linear();
  const a = shot('home', 1100, 'on', { x: 6, y: -1.5 });
  updateTag(a.id, { attrs: { hand: 'backhand' } });
  shot('guest', 1200, 'blocked');
  const recs = await exportShots({ privacy: 'none' });
  const json = toShotJson(recs, { privacy: 'none', vocabulary: '0.3.0', created: 'x' });
  assert.equal(json.format, 'floortag-shots');
  assert.equal(json.schema_version, SHOT_SCHEMA_VERSION);
  assert.equal(json.shots.length, 2);
  assert.equal(json.fields.distance_m.de, 'Distanz zur Mitte der Torlinie (m)');
  assert.equal(json.shots[0].features.hand, 'backhand');
  const csv = toShotCsv(recs).trim().split('\n');
  const head = csv[0].split(',');
  assert.equal(head[0], 'game_id');
  assert.ok(head.includes('distance_x_angle'));
  assert.equal(head[head.length - 1], 'feature_hand');
  const row = csv[1].split(',');
  assert.equal(row[head.indexOf('y_m')], '-1.5');
  assert.equal(row[head.indexOf('feature_hand')], 'backhand');
  assert.equal(csv[2].split(',')[head.indexOf('x_m')], '');
});

test('Teilen-Link und Zusammenführen nehmen Position und Merkmale mit', () => {
  linear();
  const t = shot('home', 1100, 'on', { x: 6.2, y: -1.4 });
  t.attrs = { blockers: 2 };
  const back = unpackTag(packTag(t), 0);
  assert.deepEqual(back.loc, { x: 6.2, y: -1.4 });
  assert.deepEqual(back.attrs, { blockers: 2 });
  // Eigener Stand ohne Position, anderer mit: Position wird ergänzt, Merkmale je Schlüssel
  const own = { tags: [{ ...structuredClone(t), loc: undefined, attrs: { hand: 'forehand' } }] };
  delete own.tags[0].loc;
  const { result, stats } = mergeTagLayer(own, { tags: [back] });
  assert.deepEqual(result.tags[0].loc, { x: 6.2, y: -1.4 });
  assert.deepEqual(result.tags[0].attrs, { hand: 'forehand', blockers: 2 });
  assert.equal(stats.filled, 1);
  assert.equal(result.tags.length, 1);
});

test('Tore ohne Torschuss als Schüsse anlegen: mit Torschütze, ohne Penalty- und Eigentore', () => {
  const g1 = goal('home', 1, '5:00', { number: 7 }), g2 = goal('guest', 1, '8:00', { number: 12 });
  const pen1 = goal('home', 2, '3:00', { goal_type: 'penalty_shot' });
  linear([g1, g2, pen1]);
  shot('home', 1302, 'goal', { x: 5, y: 0 }); // g1 hat schon einen
  assert.deepEqual(goalsWithoutShot().map(e => e.event_id), [g2.event_id]);
  const created = createGoalShots();
  assert.equal(created.length, 1);
  assert.deepEqual([created[0].v, created[0].team, created[0].outcome, created[0].players.guest, created[0].loc], [1480, 'guest', 'goal', 12, undefined]);
  assert.deepEqual(goalsWithoutShot(), []);
  assert.equal(createGoalShots().length, 0); // zweimal ändert nichts
});

test('Tor-Schüsse übernehmen die Torbeschreibung als Merkmale, mit Hinweis auf die Abdeckung', async () => {
  const g1 = goal('home', 1, '5:00');
  const s = linear([g1]);
  s.goalDesc = { [g1.event_id]: { origin: 'fb:origin.transition', finish: 'fb:finish.one_timer', tag: [], cause: ['fb:cause.none'], raw: { pass_count: 2, shot_location: [30, 10] } } };
  assert.deepEqual(goalFeatures(g1.event_id), { origin: 'fb:origin.transition', finish: 'fb:finish.one_timer', tag: [], raw_pass_count: 2 });
  const a = shot('home', 1300, 'goal', { x: 6, y: 0 });
  a.attrs = { hand: 'forehand', finish: 'fb:finish.rebound' }; // Torbeschreibung geht vor
  shot('home', 1400, 'off', { x: 9, y: 2 });
  const recs = await exportShots({ privacy: 'none' });
  assert.equal(recs[0].features_source, 'goal_description');
  assert.equal(recs[0].features.finish, 'fb:finish.one_timer');
  assert.equal(recs[0].features.hand, 'forehand');
  assert.equal(recs[1].features_source, null);
  const cov = featureCoverage(recs);
  assert.deepEqual(cov.origin, { goals: 1, goals_total: 1, other: 0, other_total: 1, only_goals: true });
  assert.equal(toShotJson(recs).feature_coverage.finish.only_goals, true);
  const csv = toShotCsv(recs).trim().split('\n');
  const head = csv[0].split(',');
  assert.equal(csv[1].split(',')[head.indexOf('feature_tag')], 'none');
  assert.equal(csv[1].split(',')[head.indexOf('feature_origin')], 'fb:origin.transition');
});

test('Clip-Export: Distanz und Winkel an Torschuss und Tor', () => {
  const g1 = goal('home', 1, '5:00');
  linear([g1]);
  shot('home', 1300, 'goal', { x: 6, y: 0 });
  shot('guest', 1400, 'on', { x: 10, y: 0 });
  const clips = buildClips();
  const labels = c => Object.fromEntries(c.labels);
  const goalClip = clips.find(c => c.kind === 'goal'), shotClip = clips.find(c => c.kind === 'tag' && c.side === 'guest');
  assert.deepEqual([labels(goalClip).Distanz, labels(goalClip).Winkel], ['6,0 m', '15,2°']);
  assert.deepEqual([labels(shotClip).Distanz, labels(shotClip).Winkel], ['10,0 m', '9,1°']);
});
