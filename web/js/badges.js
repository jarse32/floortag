// ===== Farbige Marken für den Stand eines Spiels =====
// Eine Marke für die Stufe (0 Video, 1 Sync, 2 Tags, 3 Vollständig) und eine für das erreichte Profil der
// Torbeschreibung (Basis, Erweitert, Detail; teilweise beschrieben als „Torbeschr. 3/9“). Benutzt von allen Spiellisten:
// Übersicht, Szenen-Seite, Mein FloorTag, Teams. Grundlage ist der Fortschritt aus computeProgress (progress.js), wie er
// in floortag-meta:<Spiel>:<Video> bzw. in freigegebenen Ständen liegt. Veröffentlichte Syncs tragen nur die Sync-Ebene,
// zählen also höchstens als Stufe 1. Ohne DOM; Farben in app.css (.chip.st-…, .chip.vp-…), Werte in tokens.css.

export const STAGE_SHORT = ['Video', 'Sync', 'Tags', 'Vollständig'];
const STAGE_LONG = ['Video', 'Sync', 'Tags', 'Vollständig analysiert']; // wie STAGES in progress.js
const PROFILE_ORDER = ['basic', 'extended', 'detailed'];
const PROFILE_NAME = { basic: 'Basis', extended: 'Erweitert', detailed: 'Detail' };

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Ausführlicher Stand als Text (Tooltip, Details in der Übersicht)
export function progressText(p) {
  if (!p) return '';
  const parts = [];
  const s = p.sync || {};
  if (s.started || s.done) parts.push(`Sync ${s.done} von ${s.total} Ereignissen, ${s.periodsSet} von ${s.periodsTotal} Abschnitten${s.complete ? ' ✓' : ''}`);
  else parts.push('Noch kein Sync');
  if (p.tags) parts.push(`${p.tags} Tag${p.tags === 1 ? '' : 's'}`);
  if (p.tags && p.shotsComplete) parts.push('Schüsse vollständig');
  if (p.tags && p.lineups && p.lineups.total) parts.push(`Aufstellung ${p.lineups.covered} von ${p.lineups.total} Toren`);
  if (p.vocab && p.vocab.described) parts.push(`Torbeschreibung ${p.vocab.described} von ${p.vocab.goals} Toren${p.vocab.counts && p.vocab.counts.basic ? `, Basis bei ${p.vocab.counts.basic}` : ''}`);
  return parts.join(' · ');
}

export function stageChip(stage, title = '') {
  const st = Math.max(0, Math.min(3, Number(stage) || 0));
  const t = title || `Stufe ${st}: ${STAGE_LONG[st]}`;
  return `<span class="chip st-${st}" title="${esc(t)}"><b>${st}</b> ${STAGE_SHORT[st]}</span>`;
}

// Profil der Torbeschreibung: v = { goals, described, counts, profile, profileLabel } aus gameProfile (goaldesc.js)
export function vocabChip(v) {
  if (!v || !v.goals) return '';
  const i = PROFILE_ORDER.indexOf(v.profile);
  if (i >= 0) {
    const name = v.profileLabel || PROFILE_NAME[v.profile];
    const dots = PROFILE_ORDER.map((_, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('');
    return `<span class="chip vp-${i + 1}" title="${esc(`Torbeschreibung: alle ${v.goals} Tore nach Profil ${name}`)}"><span class="dots" aria-hidden="true">${dots}</span>${esc(name)}</span>`;
  }
  if (v.described) {
    return `<span class="chip vp-0" title="${esc(`Torbeschreibung: ${v.described} von ${v.goals} Toren begonnen, noch kein Profil für alle Tore`)}">Torbeschr. ${v.described}/${v.goals}</span>`;
  }
  return '';
}

// Beide Marken für einen Fortschritt; ohne Fortschritt, aber mit veröffentlichtem Sync: Stufe 1
export function progressChips(p, { published = false } = {}) {
  if (!p) return published ? stageChip(1, 'Stufe 1: Sync (veröffentlicht, ohne Tags)') : '';
  const text = progressText(p);
  return `<span class="chips">${stageChip(p.stage, `Stufe ${p.stage}: ${STAGE_LONG[p.stage] || ''}${text ? ` · ${text}` : ''}`)}${vocabChip(p.vocab)}</span>`;
}

// ===== Eigener Stand im Browser =====
// Eckdaten eines Spiels aus floortag-meta:…; ohne Video das Video mit der höchsten Stufe. null, wenn es keine gibt.
export function localMeta(gameId, video = null, store = globalThis.localStorage) {
  if (!store) return null;
  const read = k => { try { return JSON.parse(store.getItem(k) || 'null'); } catch (e) { return null; } };
  if (video) return read(`floortag-meta:${gameId}:${video}`);
  return localMetaIndex(store).get(Number(gameId)) || null;
}
// Alle eigenen Spiele: Map Spiel-ID → Eckdaten mit der höchsten Stufe (samt video)
export function localMetaIndex(store = globalThis.localStorage) {
  const out = new Map();
  if (!store) return out;
  try {
    for (let i = 0; i < store.length; i++) {
      const m = (store.key(i) || '').match(/^floortag-meta:(\d+):(.+)$/);
      if (!m) continue;
      let meta = null;
      try { meta = JSON.parse(store.getItem(m[0]) || 'null'); } catch (e) { /* kaputt: weglassen */ }
      if (!meta || !meta.progress) continue;
      const g = Number(m[1]), prev = out.get(g);
      if (!prev || meta.progress.stage > prev.progress.stage) out.set(g, { ...meta, video: m[2] });
    }
  } catch (e) { /* Speicher nicht verfügbar */ }
  return out;
}
