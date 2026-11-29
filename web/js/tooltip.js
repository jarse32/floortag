// ===== Schnelle Tooltips für Elemente mit data-tip (Text) und optional data-tip-title =====
// Erscheinen sofort beim Drüberfahren bzw. bei Tastaturfokus, nur bei Maus und Tastatur.
// Auf Touch-Geräten gibt es kein Hover; dort zeigt die Oberfläche die Erklärung an anderer Stelle.
let tip = null, anchor = null;

function show(el) {
  const text = el.dataset.tip;
  if (!text) return hide();
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'tip';
    tip.setAttribute('role', 'tooltip');
    document.body.append(tip);
  }
  anchor = el;
  tip.innerHTML = '';
  if (el.dataset.tipTitle) { const t = document.createElement('strong'); t.textContent = el.dataset.tipTitle; tip.append(t); }
  tip.append(document.createTextNode(text));
  tip.hidden = false;
  // Unter dem Element, wenn kein Platz ist darüber; immer im Fenster
  const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, gap = 6;
  let top = r.bottom + gap;
  if (top + h > window.innerHeight - 4) top = r.top - h - gap;
  const left = Math.min(Math.max(4, r.left + r.width / 2 - w / 2), window.innerWidth - w - 4);
  tip.style.top = `${Math.max(4, top)}px`;
  tip.style.left = `${left}px`;
}
function hide() { if (tip) tip.hidden = true; anchor = null; }

export function installTooltips() {
  if (!window.matchMedia || !matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  document.addEventListener('mouseover', e => {
    const el = e.target.closest('[data-tip]');
    if (el !== anchor) el ? show(el) : hide();
  });
  document.addEventListener('focusin', e => { const el = e.target.closest('[data-tip]'); if (el) show(el); });
  document.addEventListener('focusout', hide);
  // Nach einem Klick zeichnet die Liste oft neu; das alte Element ist dann weg
  document.addEventListener('click', () => requestAnimationFrame(() => { if (anchor && !document.contains(anchor)) hide(); }));
  window.addEventListener('scroll', hide, true);
}
