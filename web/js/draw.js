// ===== Zeichnen beim Präsentieren =====
// Linien, Pfeile und Formen über dem angehaltenen Video, wie an der Taktiktafel.
// Ohne DOM: Formen sind Daten mit Koordinaten von 0 bis 1 relativ zum Video (16:9), damit sie nach
// Vollbild, Drehen des Tablets und im Beamer-Fenster an derselben Stelle liegen.
// Gezeichnet wird als SVG mit viewBox 1600 × 900 (stageview.js).

export const W = 1600, H = 900;

// Werkzeuge: Freihand, Linie, Pfeil, Kreis (Ellipse), Rechteck, Kreuz (Markierung, ein Tipp)
export const TOOLS = [
  ['pen', 'Freihand'], ['line', 'Linie'], ['arrow', 'Pfeil'],
  ['ellipse', 'Kreis'], ['rect', 'Rechteck'], ['cross', 'Kreuz']
];
// Linienarten wie an der Taktiktafel: Pass/Schuss durchgezogen, Laufweg gestrichelt, Lauf mit Ball im Zickzack
export const STYLES = [['solid', 'Durchgezogen'], ['dashed', 'Gestrichelt'], ['zigzag', 'Zickzack']];
// Kräftige Farben, die auf hellem Hallenboden und am Beamer gut sichtbar sind
export const COLORS = [
  ['#FFD23F', 'Gelb'], ['#FF4D4D', 'Rot'], ['#3D8BFF', 'Blau'],
  ['#2BD576', 'Grün'], ['#FFFFFF', 'Weiß'], ['#111111', 'Schwarz']
];
export const DEFAULTS = { tool: 'arrow', style: 'solid', color: COLORS[0][0] };

const STROKE = 7;          // Strichstärke in viewBox-Einheiten
const HEAD = 30;           // Länge der Pfeilspitze
const WAVE = 34, AMP = 11; // Zickzack: Abstand zweier Spitzen und Ausschlag
const CROSS = 22;          // halbe Größe des Kreuzes
const MIN_LEN = 12;        // kürzere Linien und Formen gelten als versehentliches Tippen

const px = p => [p[0] * W, p[1] * H];
const r1 = n => Math.round(n * 10) / 10;
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const pts = list => list.map(p => `${r1(p[0])},${r1(p[1])}`).join(' ');

// ===== Verlauf mit Rückgängig und Wiederholen =====
// Jede Änderung (Form hinzu, alles löschen) legt den vorigen Stand ab; Rückgängig holt ihn zurück.
export function createSketch() {
  let shapes = [], past = [], future = [];
  const commit = next => { past.push(shapes); shapes = next; future = []; };
  return {
    get shapes() { return shapes; },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    add(shape) { if (shape) commit([...shapes, shape]); },
    clear() { if (shapes.length) commit([]); },
    undo() { if (!past.length) return false; future.push(shapes); shapes = past.pop(); return true; },
    redo() { if (!future.length) return false; past.push(shapes); shapes = future.pop(); return true; },
    // Neue Szene: leeres Blatt ohne Verlauf
    reset() { shapes = []; past = []; future = []; }
  };
}

// ===== Eingabe: aus Zeigerpunkten (0–1) wird eine Form =====
export function startShape(opts, p) {
  const { tool, style, color } = opts;
  return { tool, style: tool === 'cross' ? 'solid' : style, color, points: [clamp(p)] };
}
// Freihand sammelt Punkte (mit Mindestabstand), alle anderen Werkzeuge haben Anfang und Ende
export function extendShape(shape, p) {
  const q = clamp(p), pts0 = shape.points;
  if (shape.tool === 'cross') return shape;
  if (shape.tool === 'pen') {
    const last = pts0[pts0.length - 1];
    if (dist(px(last), px(q)) < 3) return shape;
    return { ...shape, points: [...pts0, q] };
  }
  return { ...shape, points: [pts0[0], q] };
}
// Fertige Form oder null, wenn sie zu klein ist (versehentliches Tippen)
export function finishShape(shape) {
  if (!shape) return null;
  if (shape.tool === 'cross') return shape;
  const p = shape.points.map(px);
  if (p.length < 2) return null;
  if (shape.tool === 'pen') return pathLength(p) >= MIN_LEN ? { ...shape, points: shape.points.map(roundPt) } : null;
  const [a, b] = p;
  const big = shape.tool === 'ellipse' || shape.tool === 'rect'
    ? Math.abs(b[0] - a[0]) >= MIN_LEN || Math.abs(b[1] - a[1]) >= MIN_LEN
    : dist(a, b) >= MIN_LEN;
  return big ? { ...shape, points: shape.points.map(roundPt) } : null;
}
const clamp = p => [Math.min(1, Math.max(0, p[0])), Math.min(1, Math.max(0, p[1]))];
const roundPt = p => [Math.round(p[0] * 10000) / 10000, Math.round(p[1] * 10000) / 10000];

function pathLength(p) {
  let len = 0;
  for (let i = 1; i < p.length; i++) len += dist(p[i - 1], p[i]);
  return len;
}

// ===== Geometrie =====
// Punkt bei Länge s entlang des Linienzugs, dazu die Richtung dort
function pointAt(p, s) {
  for (let i = 1; i < p.length; i++) {
    const d = dist(p[i - 1], p[i]);
    if (s <= d || i === p.length - 1) {
      const f = d ? Math.min(1, s / d) : 0;
      return { x: p[i - 1][0] + (p[i][0] - p[i - 1][0]) * f, y: p[i - 1][1] + (p[i][1] - p[i - 1][1]) * f, dx: d ? (p[i][0] - p[i - 1][0]) / d : 1, dy: d ? (p[i][1] - p[i - 1][1]) / d : 0 };
    }
    s -= d;
  }
  return { x: p[0][0], y: p[0][1], dx: 1, dy: 0 };
}

// Zickzack entlang eines Linienzugs: Spitzen abwechselnd links und rechts, Anfang und Ende auf der Linie.
// tail: so viel am Ende gerade lassen (für die Pfeilspitze, damit ihre Richtung klar ist)
export function zigzag(p, tail = 0) {
  const len = pathLength(p), zz = Math.max(0, len - tail);
  const n = Math.max(1, Math.round(zz / (WAVE / 2)));
  const step = zz / n, out = [[p[0][0], p[0][1]]];
  for (let i = 1; i < n; i++) {
    const q = pointAt(p, i * step), side = i % 2 ? 1 : -1;
    out.push([q.x - q.dy * AMP * side, q.y + q.dx * AMP * side]);
  }
  const e = pointAt(p, zz);
  out.push([e.x, e.y]);
  if (tail > 0) out.push(p[p.length - 1]);
  return out;
}

// Pfeilspitze am Punkt b, Richtung von a nach b
export function arrowHead(a, b, size = HEAD) {
  const d = dist(a, b) || 1, ux = (b[0] - a[0]) / d, uy = (b[1] - a[1]) / d;
  const bx = b[0] - ux * size, by = b[1] - uy * size, w = size * 0.55;
  return [[bx - uy * w, by + ux * w], [b[0], b[1]], [bx + uy * w, by - ux * w]];
}

// ===== SVG =====
const DASH = `stroke-dasharray="${STROKE * 3} ${STROKE * 2.2}"`;
const attrs = (color, style) => `fill="none" stroke="${color}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"${style === 'dashed' ? ` ${DASH}` : ''}`;
const COLOR_OK = /^#[0-9a-f]{6}$/i;

// Eine Form als SVG-Markup (Farbe wird geprüft, weil Modelle auch aus dem anderen Fenster kommen)
export function shapeSvg(shape) {
  if (!shape || !Array.isArray(shape.points) || !shape.points.length) return '';
  const color = COLOR_OK.test(shape.color) ? shape.color : DEFAULTS.color;
  const p = shape.points.map(px), a = p[0], b = p[p.length - 1];
  const style = shape.style === 'zigzag' && !['pen', 'line', 'arrow'].includes(shape.tool) ? 'solid' : shape.style;
  const line = list => `<polyline points="${pts(list)}" ${attrs(color, style === 'zigzag' ? 'solid' : style)}/>`;
  switch (shape.tool) {
    case 'cross': {
      const [x, y] = a, c = CROSS;
      return `<path d="M${r1(x - c)} ${r1(y - c)}L${r1(x + c)} ${r1(y + c)}M${r1(x + c)} ${r1(y - c)}L${r1(x - c)} ${r1(y + c)}" ${attrs(color, 'solid')}/>`;
    }
    case 'ellipse': {
      const rx = Math.abs(b[0] - a[0]) / 2, ry = Math.abs(b[1] - a[1]) / 2;
      return `<ellipse cx="${r1((a[0] + b[0]) / 2)}" cy="${r1((a[1] + b[1]) / 2)}" rx="${r1(rx)}" ry="${r1(ry)}" ${attrs(color, style)}/>`;
    }
    case 'rect':
      return `<rect x="${r1(Math.min(a[0], b[0]))}" y="${r1(Math.min(a[1], b[1]))}" width="${r1(Math.abs(b[0] - a[0]))}" height="${r1(Math.abs(b[1] - a[1]))}" rx="4" ${attrs(color, style)}/>`;
    case 'arrow': {
      const body = style === 'zigzag' ? zigzag([a, b], HEAD * 1.6) : [a, b];
      // Die Linie endet unter der Spitze, sonst schaut ihr rundes Ende vorn heraus
      const head = arrowHead(a, b), d = dist(a, b) || 1;
      const end = [b[0] - (b[0] - a[0]) / d * STROKE, b[1] - (b[1] - a[1]) / d * STROKE];
      return line([...body.slice(0, -1), end]) + `<polygon points="${pts(head)}" fill="${color}" stroke="${color}" stroke-width="${STROKE * 0.6}" stroke-linejoin="round"/>`;
    }
    case 'line':
      return line(style === 'zigzag' ? zigzag([a, b]) : [a, b]);
    case 'pen':
      return line(style === 'zigzag' && p.length > 1 ? zigzag(p) : p);
    default:
      return '';
  }
}

export function sketchSvg(shapes = []) {
  return Array.isArray(shapes) ? shapes.map(shapeSvg).join('') : '';
}
