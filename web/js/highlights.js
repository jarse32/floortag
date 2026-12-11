// ===== Torszenen aus dem Saisonmanager als Sync-Vorschlag =====
// Im Tablet-Modus tippt das Sekretariat jeden Schuss mit Uhrzeit an. Der Saisonmanager rechnet daraus über den
// Streamstart bei YouTube Szenen im Video (games/{id}/highlights.json, Proxy: api/game.php?id=…&highlights=1).
// Eine Szene reicht vom Vorlauf vor dem Antippen bis kurz danach: kalibriert 12 s davor, sonst 15 s
// (StreamTimeline im Saisonmanager). Ohne Kalibrierung fehlt der Versatz zwischen Halle und Bild,
// das Video läuft 10 bis 30 s hinterher, die Szene liegt also zu früh.
// Vorschläge werden nie automatisch übernommen, gesetzt wird bewusst (siehe main.js).

// Sekunden vom Beginn der Szene bis zum Antippen
export const TAP_LEAD = { calibrated: 12, uncalibrated: 15 };
// Geschätzter Abstand vom Tor bis zum Antippen am Tablet
export const TAP_LAG = 4;
// Geschätzter Versatz zwischen Halle und Bild ohne Kalibrierung (beobachtet 10 bis 30 s)
export const STREAM_LAG = 20;

// Zeitpunkt des Antippens je Tor (event_id → Videosekunde), nur wenn die Szenen zu diesem Video gehören
export function tapTimes(hl, videoId) {
  if (!hl || !videoId || hl.video_id !== videoId || !Array.isArray(hl.scenes)) return null;
  const lead = hl.calibrated ? TAP_LEAD.calibrated : TAP_LEAD.uncalibrated, taps = {};
  for (const s of hl.scenes) {
    if (s && Number.isFinite(s.start) && s.event_id != null) taps[s.event_id] = { v: s.start + lead, period: s.period };
  }
  return Object.keys(taps).length ? taps : null;
}

const median = xs => {
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Vorschläge für die Tore aus dem Saisonmanager.
// goals: Tore des Spiels ({ event_id, period }), placed/missing: wie im Zustand.
// Der Versatz kommt aus den schon gesetzten Toren mit Szene (Median), sonst kalibriert 0, unkalibriert STREAM_LAG.
// Rückgabe null ohne passende Szenen, sonst { calibrated, offset, from, samples, total, items: [{ id, v }] }
// mit items nur für Tore, die weder gesetzt noch „nicht im Video“ sind.
export function goalSuggestions({ hl, videoId, goals, placed = {}, missing = {} }) {
  const taps = tapTimes(hl, videoId);
  if (!taps) return null;
  const matched = goals.filter(e => taps[e.event_id] && Math.floor(e.period) === taps[e.event_id].period);
  if (!matched.length) return null;
  const base = e => taps[e.event_id].v - TAP_LAG;
  const diffs = matched.filter(e => placed[e.event_id] != null && !missing[e.event_id]).map(e => placed[e.event_id] - base(e));
  const offset = diffs.length ? Math.round(median(diffs) * 10) / 10 : (hl.calibrated ? 0 : STREAM_LAG);
  const items = matched
    .filter(e => placed[e.event_id] == null && !missing[e.event_id])
    .map(e => ({ id: e.event_id, v: Math.max(0, Math.round((base(e) + offset) * 10) / 10) }));
  return {
    calibrated: !!hl.calibrated, offset, from: diffs.length ? 'placed' : (hl.calibrated ? 'calibrated' : 'default'),
    samples: diffs.length, total: matched.length, items
  };
}

// Text zur Herkunft des Versatzes für die Oberfläche
export function offsetText(sg) {
  const sec = n => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(Math.round(n))} s`;
  if (sg.from === 'placed') return `Versatz ${sec(sg.offset)} aus ${sg.samples === 1 ? 'deinem gesetzten Tor' : `deinen ${sg.samples} gesetzten Toren`}`;
  if (sg.from === 'calibrated') return 'kalibriert, auf wenige Sekunden genau';
  return `nicht kalibriert, geschätzt ${sec(sg.offset)} Versatz; setz ein Tor selbst, dann passen sich die übrigen an`;
}

// Torszenen über den Proxy; nur für Spiele im Tablet-Modus, sonst gibt es keine
export async function fetchHighlights(game) {
  if (!game || !game.tablet_capture) return null;
  const res = await fetch(`api/game.php?id=${encodeURIComponent(game.id)}&highlights=1`);
  if (!res.ok || !(res.headers.get('Content-Type') || '').includes('application/json')) return null;
  return res.json();
}
