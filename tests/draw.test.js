// Tests für das Zeichnen beim Präsentieren
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSketch, startShape, extendShape, finishShape, shapeSvg, sketchSvg, zigzag, arrowHead, subPath, smooth, DEFAULTS } from '../web/js/draw.js';

const opts = (tool, style = 'solid') => ({ ...DEFAULTS, tool, style });
const drag = (tool, from, to, style) => finishShape(extendShape(startShape(opts(tool, style), from), to));

test('Rückgängig und Wiederholen, auch nach „Alles löschen“', () => {
  const sk = createSketch();
  const a = drag('line', [0.1, 0.1], [0.5, 0.5]), b = drag('rect', [0.2, 0.2], [0.4, 0.4]);
  sk.add(a); sk.add(b);
  assert.equal(sk.shapes.length, 2);
  sk.clear();
  assert.equal(sk.shapes.length, 0);
  assert.ok(sk.undo());
  assert.deepEqual(sk.shapes, [a, b]);
  sk.undo();
  assert.deepEqual(sk.shapes, [a]);
  assert.ok(sk.redo());
  assert.deepEqual(sk.shapes, [a, b]);
  // Neue Form verwirft das Wiederholen
  sk.undo(); sk.add(a);
  assert.equal(sk.canRedo(), false);
  sk.reset();
  assert.equal(sk.shapes.length, 0);
  assert.equal(sk.canUndo(), false);
});

test('Leeres Blatt löschen legt keinen Schritt an', () => {
  const sk = createSketch();
  sk.clear(); sk.add(null);
  assert.equal(sk.canUndo(), false);
});

test('Versehentliches Tippen ergibt keine Linie, ein Kreuz schon', () => {
  assert.equal(drag('arrow', [0.5, 0.5], [0.501, 0.501]), null);
  assert.equal(drag('pen', [0.5, 0.5], [0.5, 0.5]), null);
  const x = finishShape(startShape(opts('cross', 'zigzag'), [0.3, 0.3]));
  assert.equal(x.style, 'solid');
  assert.match(shapeSvg(x), /<path /);
});

test('Linie und Pfeil enden an der gezogenen Stelle, Koordinaten bleiben im Bild', () => {
  const s = drag('arrow', [0.1, 0.2], [1.4, -0.2]);
  assert.deepEqual(s.points, [[0.1, 0.2], [1, 0]]);
});

test('Zickzack beginnt und endet auf der Linie und schlägt abwechselnd aus', () => {
  const z = zigzag([[0, 0], [340, 0]]);
  assert.deepEqual(z[0], [0, 0]);
  assert.deepEqual(z[z.length - 1], [340, 0]);
  const inner = z.slice(1, -1);
  assert.ok(inner.length >= 8);
  inner.forEach((p, i) => assert.equal(Math.sign(p[1]), i % 2 ? -1 : 1));
  // Mit geradem Ende für die Pfeilspitze
  const t = zigzag([[0, 0], [340, 0]], 50);
  assert.deepEqual(t[t.length - 1], [340, 0]);
  assert.deepEqual(t[t.length - 2], [290, 0]);
});

test('Pfeilspitze zeigt in Zugrichtung', () => {
  const [l, tip, r] = arrowHead([0, 0], [100, 0], 30);
  assert.deepEqual(tip, [100, 0]);
  assert.equal(l[0], 70); assert.equal(r[0], 70);
  assert.ok(l[1] > 0 && r[1] < 0);
});

test('SVG je Werkzeug und Linienart', () => {
  assert.match(shapeSvg(drag('line', [0.1, 0.1], [0.5, 0.1], 'dashed')), /stroke-dasharray/);
  const zz = shapeSvg(drag('line', [0.1, 0.1], [0.5, 0.1], 'zigzag'));
  assert.ok(zz.match(/points="([^"]+)"/)[1].split(' ').length > 10);
  assert.match(shapeSvg(drag('arrow', [0.1, 0.1], [0.5, 0.1], 'zigzag')), /<polygon /);
  assert.match(shapeSvg(drag('ellipse', [0.1, 0.1], [0.3, 0.3], 'zigzag')), /<ellipse [^>]*fill="none"/); // Zickzack gibt es nur bei Linien
  assert.doesNotMatch(shapeSvg(drag('rect', [0.1, 0.1], [0.3, 0.3], 'zigzag')), /dasharray/);
  const pen = finishShape([[0.12, 0.1], [0.2, 0.15], [0.3, 0.1]].reduce((s, p) => extendShape(s, p), startShape(opts('pen'), [0.1, 0.1])));
  assert.equal(pen.points.length, 4);
  assert.match(shapeSvg(pen), /<polyline /);
});

test('Fremde Werte aus dem anderen Fenster landen nicht im SVG', () => {
  const svg = sketchSvg([{ tool: 'line', style: 'solid', color: '"/><script>', points: [[0, 0], [1, 1]] }, { tool: 'x' }, null]);
  assert.doesNotMatch(svg, /script/);
  assert.match(svg, new RegExp(DEFAULTS.color));
  assert.equal(sketchSvg('kaputt'), '');
});

// Viertelkreis von links unten nach rechts oben, wie mit der Hand gezogen
function curve(style) {
  let sh = startShape(opts('curve', style), [0.1, 0.8]);
  for (let i = 1; i <= 30; i++) {
    const a = Math.PI / 2 * i / 30;
    sh = extendShape(sh, [0.1 + 0.3 * (1 - Math.cos(a)), 0.8 - 0.5 * Math.sin(a)]);
  }
  return finishShape(sh);
}

test('Bogenpfeil: alle Punkte zählen, Spitze folgt dem Ende des Bogens', () => {
  const sh = curve('solid');
  assert.ok(sh.points.length > 20);
  const svg = shapeSvg(sh);
  assert.match(svg, /<polyline /);
  const tip = svg.match(/<polygon points="([^"]+)"/)[1].split(' ')[1].split(',').map(Number);
  assert.deepEqual(tip, [640, 270]);
  // Am Ende läuft der Bogen fast waagerecht: die Flügel der Spitze liegen links davon, ober- und unterhalb
  const wings = svg.match(/<polygon points="([^"]+)"/)[1].split(' ').map(q => q.split(',').map(Number));
  assert.ok(wings[0][0] < 640 && wings[2][0] < 640);
  assert.ok(Math.abs(wings[0][1] - wings[2][1]) > 20);
});

test('Bogenpfeil gestrichelt und im Zickzack', () => {
  assert.match(shapeSvg(curve('dashed')), /stroke-dasharray/);
  const zz = shapeSvg(curve('zigzag'));
  assert.ok(zz.match(/points="([^"]+)"/)[1].split(' ').length > 15);
  assert.match(zz, /<polygon /);
});

test('Teilstück und Glätten behalten Anfang und Ende', () => {
  assert.deepEqual(subPath([[0, 0], [100, 0], [100, 100]], 50, 150), [[50, 0], [100, 0], [100, 50]]);
  const raw = [[0, 0], [10, 4], [20, -4], [30, 4], [40, -4], [50, 0]];
  const sm = smooth(raw, 5);
  assert.deepEqual(sm[0], [0, 0]);
  assert.deepEqual(sm[sm.length - 1].map(Math.round), [50, 0]);
  assert.ok(Math.max(...sm.slice(3, -3).map(q => Math.abs(q[1]))) < 4);
});
