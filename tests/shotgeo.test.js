// Tests für die Geometrie des Schuss-Moduls: Distanz, Öffnungswinkel, Koordinaten
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shotDistance, shotAngle, shotMetrics, fieldToShot, shotToField, mirrorShot, toVocabLocation, binOf, DISTANCE_BINS, ANGLE_BINS, binLabel } from '../web/js/shotgeo.js';

const near = (actual, expected, tol, msg) => assert.ok(Math.abs(actual - expected) <= tol, `${msg}: ${actual} statt ca. ${expected}`);

// Vorgaben des Nutzers, nachgerechnet:
// (6, 0): 2·atan(0,8/6) = 15,19°   (10, 0): 2·atan(0,08) = 9,148°, gerundet 9,1° (ursprüngliche Vorgabe „ca. 9,2°“, mit dem Nutzer korrigiert)
// (4,24, 4,24): atan(5,04/4,24) − atan(3,44/4,24) = 49,93° − 39,06° = 10,87°
// (1, 4): atan(4,8) − atan(3,2) = 78,23° − 72,65° = 5,58°
const CASES = [
  [{ x: 6, y: 0 }, 6.0, 15.2],
  [{ x: 10, y: 0 }, 10.0, 9.1],
  [{ x: 4.24, y: 4.24 }, 6.0, 10.9],
  [{ x: 1, y: 4 }, 4.1, 5.6]
];
for (const [loc, dist, angle] of CASES) {
  test(`Schuss bei (${loc.x}, ${loc.y}): ${dist} m, ca. ${angle}°`, () => {
    near(shotDistance(loc), dist, 0.05, 'Distanz');
    near(shotAngle(loc), angle, 0.05, 'Winkel');
    assert.deepEqual(shotMetrics(loc), { distance: dist, angle });
  });
}

test('Auf oder hinter der Torlinie ist der Winkel 0', () => {
  assert.equal(shotAngle({ x: -1, y: 1 }), 0);
  assert.equal(shotAngle({ x: 0, y: 3 }), 0);
  assert.equal(shotAngle({ x: 0, y: 0 }), 0);
  near(shotDistance({ x: -1, y: 1 }), 1.414, 0.001, 'Distanz hinter dem Tor');
});

test('Winkel ist symmetrisch und wird mit der Distanz kleiner', () => {
  assert.equal(shotAngle({ x: 5, y: 2 }), shotAngle({ x: 5, y: -2 }));
  assert.ok(shotAngle({ x: 3, y: 0 }) > shotAngle({ x: 8, y: 0 }));
  // Direkt vor der Torlinie zwischen den Pfosten: fast 180°
  assert.ok(shotAngle({ x: 0.01, y: 0 }) > 178);
});

test('Ohne Koordinaten keine Werte', () => {
  assert.equal(shotMetrics(null), null);
  assert.equal(shotMetrics({ x: 1 }), null);
});

test('Feldpunkt → normierte Koordinaten, je nach Angriffsrichtung', () => {
  // Angriff nach rechts: rechtes Tor bei fx = 36,5, unten im Bild = rechts in Angriffsrichtung
  assert.deepEqual(fieldToShot(30.5, 10, true), { x: 6, y: 0 });
  assert.deepEqual(fieldToShot(30.5, 14, true), { x: 6, y: 4 });
  // Angriff nach links: linkes Tor bei fx = 3,5, oben im Bild = rechts in Angriffsrichtung
  assert.deepEqual(fieldToShot(9.5, 10, false), { x: 6, y: 0 });
  assert.deepEqual(fieldToShot(9.5, 6, false), { x: 6, y: 4 });
  // Hin und zurück
  for (const right of [true, false]) {
    const f = shotToField(fieldToShot(12.3, 4.5, right), right);
    near(f.fx, 12.3, 1e-9, 'fx'); near(f.fy, 4.5, 1e-9, 'fy');
  }
});

test('Spiegeln: derselbe Feldpunkt vom anderen Tor aus', () => {
  const loc = fieldToShot(30.5, 14, true);
  assert.deepEqual(mirrorShot(loc), fieldToShot(30.5, 14, false));
  assert.deepEqual(mirrorShot(mirrorShot(loc)), loc);
});

test('Rohfeld shot_location des Vokabulars', () => {
  assert.deepEqual(toVocabLocation({ x: 0, y: 0 }), [36.5, 10]);
  assert.deepEqual(toVocabLocation({ x: 6, y: 4 }), [30.5, 14]);   // rechts in Angriffsrichtung = größeres y
  assert.deepEqual(toVocabLocation({ x: 6, y: -4 }), [30.5, 6]);
});

test('Bereiche für Distanz und Winkel', () => {
  assert.equal(binOf(0, DISTANCE_BINS), 0);
  assert.equal(binOf(4, DISTANCE_BINS), 1);
  assert.equal(binOf(25, DISTANCE_BINS), DISTANCE_BINS.length - 1);
  assert.equal(binOf(0, ANGLE_BINS), 0);
  assert.equal(binOf(15.2, ANGLE_BINS), 2);
  assert.equal(binLabel([4, 7], 'm'), '4–7 m');
  assert.equal(binLabel([14, Infinity], 'm'), 'ab 14 m');
  assert.equal(binLabel([5, 10], '°'), '5–10°');
});
