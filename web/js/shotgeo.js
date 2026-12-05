// ===== Geometrie des Schuss-Moduls (ohne DOM, ohne Zustand) =====
// Spielfeld 40 × 20 m, Torlinie 3,5 m vor der Bande, Tor 1,60 m breit.
// Schusskoordinaten sind auf das Angriffstor normiert:
//   Ursprung = Mitte der Torlinie, x = Abstand ins Feld (m), y = seitlicher Versatz (m),
//   y > 0 rechts in Angriffsrichtung (aus Sicht des Schützen, der aufs Tor schaut).
// Pfosten bei (0, −0,8) und (0, +0,8).
//
// Feldkoordinaten (so, wie die Kamera das Spielfeld zeigt): fx = 0 … 40 von links nach rechts,
// fy = 0 … 20 von oben (gegenüberliegende Bande) nach unten.
// Rohfeld shot_location im Open Floorball Vocabulary: x = 0 an der eigenen Grundlinie bis 40 an der
// gegnerischen, y = 0 bis 20 von links nach rechts in Angriffsrichtung.

export const FIELD = { length: 40, width: 20, goalLine: 3.5, goalWidth: 1.6 };
export const POST = FIELD.goalWidth / 2;
// Abstand der beiden Torlinien: Spiegeln auf das andere Tor
export const GOAL_TO_GOAL = FIELD.length - 2 * FIELD.goalLine;

const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

// Distanz zur Mitte der Torlinie in Metern
export function shotDistance({ x, y }) {
  return Math.hypot(x, y);
}

// Öffnungswinkel in Grad zwischen Schütze→Pfosten 1 und Schütze→Pfosten 2; auf oder hinter der Torlinie 0
export function shotAngle({ x, y }) {
  if (!(x > 0)) return 0;
  const a = [-x, -POST - y], b = [-x, POST - y];
  const cos = (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b));
  return Math.acos(Math.min(1, Math.max(-1, cos))) * 180 / Math.PI;
}

// Beides auf einmal, gerundet für Anzeige und Export (Distanz 0,1 m, Winkel 0,1°)
export function shotMetrics(loc) {
  if (!loc || typeof loc.x !== 'number' || typeof loc.y !== 'number') return null;
  return { distance: round(shotDistance(loc)), angle: round(shotAngle(loc)) };
}

// Feldpunkt → normierte Schusskoordinaten für ein Team, das nach rechts (true) bzw. links angreift
export function fieldToShot(fx, fy, attacksRight) {
  return attacksRight
    ? { x: round(FIELD.length - FIELD.goalLine - fx), y: round(fy - FIELD.width / 2) }
    : { x: round(fx - FIELD.goalLine), y: round(FIELD.width / 2 - fy) };
}
// Umkehrung: normierte Koordinaten → Feldpunkt
export function shotToField({ x, y }, attacksRight) {
  return attacksRight
    ? { fx: FIELD.length - FIELD.goalLine - x, fy: y + FIELD.width / 2 }
    : { fx: x + FIELD.goalLine, fy: FIELD.width / 2 - y };
}
// Derselbe Punkt auf dem Feld, aber vom anderen Tor aus gesehen (Team eines Schusses geändert)
export function mirrorShot({ x, y }) {
  return { x: round(GOAL_TO_GOAL - x), y: round(-y) };
}
// Rohfeld shot_location des Vokabulars [x, y]
export function toVocabLocation({ x, y }) {
  return [round(FIELD.length - FIELD.goalLine - x), round(FIELD.width / 2 + y)];
}
// Punkt auf das Spielfeld begrenzen
export function clampField(fx, fy) {
  return { fx: Math.min(FIELD.length, Math.max(0, fx)), fy: Math.min(FIELD.width, Math.max(0, fy)) };
}

// ===== Bereiche für die Trefferquote =====
// Grenzen in Metern bzw. Grad, jeweils [von, bis)
export const DISTANCE_BINS = [[0, 4], [4, 7], [7, 10], [10, 14], [14, Infinity]];
export const ANGLE_BINS = [[0, 5], [5, 10], [10, 20], [20, 40], [40, Infinity]];
export function binOf(value, bins) {
  return bins.findIndex(([a, b]) => value >= a && value < b);
}
export function binLabel([a, b], unit) {
  const n = v => String(v).replace('.', ','), u = unit === '°' ? unit : ` ${unit}`; // 5°, aber 5 m
  return b === Infinity ? `ab ${n(a)}${u}` : `${n(a)}–${n(b)}${u}`;
}
