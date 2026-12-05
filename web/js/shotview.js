// ===== Schuss-Modul: Darstellung des Spielfelds (SVG als Text, ohne Zugriff aufs DOM) =====
// Feldkoordinaten in Metern: viewBox 0 … 40 × 0 … 20, links/rechts so, wie die Kamera das Spielfeld zeigt.
// Farben kommen aus CSS-Variablen (--rink, --rink-line, --shot-goal, --shot-on, --shot-miss), also Hell und Dunkel.
import { esc } from './format.js';
import { FIELD } from './shotgeo.js';

const L = FIELD.length, W = FIELD.width, GL = FIELD.goalLine, POST = FIELD.goalWidth / 2;

// Markierungen einer Spielhälfte am Tor bei x = gx (Richtung dir = +1 ins Feld nach rechts, −1 nach links)
function goalMarks(gx, dir) {
  const back = gx - dir * 0.65, crease = gx + dir * 4 - dir * 0.65; // Torraum 4 × 5 m, hinten bündig mit dem Tor
  const rect = (x1, x2, y1, y2, cls) => `<rect class="${cls}" x="${Math.min(x1, x2)}" y="${y1}" width="${Math.abs(x2 - x1)}" height="${y2 - y1}"/>`;
  return rect(back, crease, W / 2 - 2.5, W / 2 + 2.5, 'rk-line') +
    rect(gx, gx + dir * 1, W / 2 - 1.25, W / 2 + 1.25, 'rk-line') +           // Torhüterraum 1 × 2,5 m
    rect(gx, back, W / 2 - POST, W / 2 + POST, 'rk-goal');                     // Tor 1,6 m breit
}

export function rinkSvg({ inner = '', labels = null, cls = '', title = 'Spielfeld' } = {}) {
  const lbl = labels ? `
    <text class="rk-lbl" x="${GL + 1.2}" y="1.6">${esc(labels.left)}</text>
    <text class="rk-lbl" x="${L - GL - 1.2}" y="1.6" text-anchor="end">${esc(labels.right)}</text>` : '';
  return `<svg class="rink ${cls}" viewBox="-0.3 -0.3 ${L + 0.6} ${W + 0.6}" role="img" aria-label="${esc(title)}">
    <rect class="rk-board" x="0" y="0" width="${L}" height="${W}" rx="1.5"/>
    <line class="rk-line" x1="${L / 2}" y1="0" x2="${L / 2}" y2="${W}"/>
    <circle class="rk-line" cx="${L / 2}" cy="${W / 2}" r="3"/>
    <line class="rk-line" x1="${GL}" y1="0" x2="${GL}" y2="${W}" stroke-dasharray=".3 .5"/>
    <line class="rk-line" x1="${L - GL}" y1="0" x2="${L - GL}" y2="${W}" stroke-dasharray=".3 .5"/>
    ${goalMarks(GL, 1)}${goalMarks(L - GL, -1)}${lbl}
    <g class="rk-shots">${inner}</g>
  </svg>`;
}

// Ein Schuss als Marke: Tor gefüllt mit Rand, aufs Tor gefüllt, daneben hohl, geblockt als Kreuz, ohne Ergebnis gestrichelt
export function shotMark(fx, fy, result, { r = 0.45, sel = false, id = '', title = '' } = {}) {
  const t = title ? `<title>${esc(title)}</title>` : '';
  const data = id ? ` data-shot="${esc(id)}"` : '';
  const ring = sel ? `<circle class="sm-sel" cx="${fx}" cy="${fy}" r="${r * 2.2}"/>` : '';
  if (result === 'blocked') {
    const d = r * 0.9;
    return `<g class="sm sm-blocked"${data}>${ring}<path d="M${fx - d} ${fy - d}L${fx + d} ${fy + d}M${fx - d} ${fy + d}L${fx + d} ${fy - d}"/><circle class="sm-hit" cx="${fx}" cy="${fy}" r="${r}"/>${t}</g>`;
  }
  const kind = result === 'goal' ? 'goal' : result === 'on' ? 'on' : result === 'off' ? 'off' : 'open';
  return `<g class="sm sm-${kind}"${data}>${ring}<circle cx="${fx}" cy="${fy}" r="${result === 'goal' ? r * 1.25 : r}"/>${t}</g>`;
}

// Legende unter einer Shot Map
export function shotLegend() {
  const item = (res, text) => `<span class="sl-item"><svg viewBox="-1 -1 2 2" aria-hidden="true">${shotMark(0, 0, res, { r: 0.55 })}</svg>${esc(text)}</span>`;
  return `<div class="shot-legend">${item('goal', 'Tor')}${item('on', 'aufs Tor')}${item('off', 'daneben')}${item('blocked', 'geblockt')}</div>`;
}
