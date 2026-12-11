// ===== Darstellung =====
import { state, ui } from './state.js';
import { fmt, fmtGame, esc } from './format.js';
import { events, periodList, periodTitle, describe, teamShort as describeTeam, gameSec, isCorrected } from './game.js';
import { timeOf, bounds, suggestStart, suggestEnd, gameTimeAt, videoTimeAt } from './sync.js';
import { buildChapters, CHAPTER_TAGS } from './chapters.js';
import { buildClips, EDL_SCOPES } from './export.js';
import { powerPlayPhases } from './phases.js';
import { ppDelayEstimate, phaseStart, phaseOfPenalty, phaseAfterBreak, ppStartOf, ppStartPlacement } from './ppstart.js';
import { CATALOG, PANELS, panelCodes, normalizePanel, codeOf, fill, outcomeLabel, placeLabel, findTag, openPhase, shootoutScore, nextShootoutTeam, isShootout, faceoffAdvantage, goalieAt, goalkeepers } from './tags.js';
import { personLabel } from './game.js';
import { statPeriods, statRows, computeStats, signed, goalSituations, situationLabels } from './stats.js';
import { lineupOf, forcedPlayers, fieldPlayers } from './lineups.js';
import { goalNav, getVocabulary, PROFILES, label as vlabel, topConcepts, narrower, conceptsOf, descriptionOf, derivedOf, ownOf, noneConceptOf, questionsFor, openQuestions, reachedProfile } from './goaldesc.js';
import { getToken, describeChange, canEditPublished } from './publish.js';
import * as yt from './player.js';
import { canShareNative } from './scenelink.js';
import { homeAttacksRight, attacksRight, dirPeriodAt, shotRecords, shotBuckets, goalCoverage, situationText, isShot, positionableGoals, shotForGoal, goalsWithoutShot, linkGoals, GOAL_LINK_SEC } from './shots.js';
import { shotToField, shotMetrics, DISTANCE_BINS, ANGLE_BINS, binLabel } from './shotgeo.js';
import { rinkSvg, shotMark, shotLegend } from './shotview.js';
import { situationAtVideo } from './stats.js';
import { goalSuggestions, offsetText } from './highlights.js';

export const $ = s => document.querySelector(s);

// Farbe der Marke zur Torsituation
function badgeClass(label) {
  if (label.startsWith('Überzahl')) return 'pp';
  if (label.startsWith('Unterzahl')) return 'sh';
  if (label === 'leeres Tor') return 'en';
  if (label.endsWith('ohne Torhüter')) return 'ea';
  if (label === 'Penalty') return 'ps';
  return '';
}

export function renderAll() {
  document.body.dataset.mode = ui.mode;
  document.querySelectorAll('.modes [data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === ui.mode)));
  $('#shareBtn').hidden = !state.game; // Teilen erst, wenn ein Spiel geladen ist
  $('#presentLink').hidden = !state.game;
  if (!state.game) return;
  renderSettings();
  renderPeriods();
  renderEvents();
  renderStrip();
  renderChapters();
  renderClipNote();
  renderTagBar();
  renderTagList();
  renderPublish();
}
export function renderMatchline() {
  const g = state.game;
  const date = g.date ? new Date(g.date + 'T12:00').toLocaleDateString('de-DE') : '';
  $('#matchline').innerHTML =
    `<span class="teams">${esc(g.home_team_name)}</span><span class="score">${esc(g.result_string || '–')}</span>` +
    `<span class="teams">${esc(g.guest_team_name)}</span><span class="meta">${esc(g.league_name)}, ${esc(date)}</span>`;
}
function renderSettings() {
  $('#periodLenInput').value = state.periodLen / 60;
  $('#otLenInput').value = state.otLen / 60;
  $('#pauseLenInput').value = state.pauseLen / 60;
  const ppd = $('#ppDelayInput'); if (ppd) ppd.value = state.ppDelay;
  $('#leadInput').value = state.leadIn;
  $('#penaltyCheck').checked = state.includePenalties;
  $('#powerplayCheck').checked = state.chapterPowerplay;
  $('#chapterTags').innerHTML = '<legend>Aus deinen Tags als Kapitel</legend>' + CHAPTER_TAGS.map(([k, l]) =>
    `<label class="check"><input type="checkbox" data-chapter-tag="${k}" ${state.chapterTags.includes(k) ? 'checked' : ''}> ${esc(l)}</label>`).join('');
  $('#youthCheck').checked = state.hideYouth;
  $('#kleinfeldCheck').checked = state.kleinfeld;
  $('#leadOutInput').value = state.leadOut;
  // Herkunft der Drittellänge
  const li = ui.leagueInfo, n = $('#lengthNote');
  if (n) {
    const ligaText = li && li.period_length ? `${esc(li.name || 'Liga')}: ${li.periods || 3} × ${li.period_length} Min.${li.overtime_length ? `, Verlängerung ${li.overtime_length} Min.` : ''}` : '';
    n.innerHTML = state.lengthSource === 'league' && ligaText ? `Drittellänge und Verlängerung aus den Ligadaten (${ligaText}).`
      : state.lengthSource === 'manual' ? `Drittellänge von Hand eingestellt${ligaText ? ` (laut Ligadaten ${ligaText})` : ''}.` : '';
    if (li && li.periods && li.periods !== 3) n.innerHTML += ` Diese Liga spielt ${li.periods} Abschnitte; FloorTag rechnet bisher mit drei Dritteln.`;
  }
  $('#counterLenInput').value = state.counterLen;
  $('#fpsInput').value = state.fps;
  const scope = $('#edlScopeInput');
  if (!scope.options.length) scope.innerHTML = Object.entries(EDL_SCOPES).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('');
  scope.value = state.edlScope;
}
function renderPeriods() {
  $('#periods').innerHTML = periodList().map(p => {
    const st = state.periods[p] || {};
    const sugg = { start: suggestStart(p), end: suggestEnd(p) };
    const row = (kind, label) => `
      <div class="mark">
        <span class="lbl">${label}</span>
        <button class="timebtn" data-act="seekmark" data-p="${p}" data-kind="${kind}" ${st[kind] == null ? 'disabled' : ''}>${fmt(st[kind])}</button>
        <button class="btn small" data-act="setmark" data-p="${p}" data-kind="${kind}">Jetzt</button>
        <button class="btn small quiet" data-act="clearmark" data-p="${p}" data-kind="${kind}" aria-label="${label} entfernen" ${st[kind] == null ? 'hidden' : ''}>✕</button>
        ${st[kind] == null && sugg[kind] != null ? `<button class="suggest" data-act="seeksuggest" data-t="${sugg[kind]}">Vorschlag ${fmt(sugg[kind])} ansehen</button>` : ''}
      </div>`;
    return `<div class="period"><h3>${esc(periodTitle(p))}</h3>${row('start', 'Anpfiff')}${p < 5 ? row('end', 'Ende') + anchorRows(p) : ''}</div>`;
  }).join('');
}
// Freie Anker eines Abschnitts und das Formular zum Setzen
function anchorRows(p) {
  const rows = (state.anchors[p] || []).map((a, i) => `
    <div class="mark anchor-row">
      <span class="lbl" title="Spielzeit">◆ ${fmtGame(a.g)}</span>
      <button class="timebtn" data-act="seekanchor" data-p="${p}" data-i="${i}" title="Zur Videozeit springen">${fmt(a.v)}</button>
      <span></span>
      <button class="btn small quiet" data-act="removeanchor" data-p="${p}" data-i="${i}" aria-label="Anker bei ${fmtGame(a.g)} entfernen">✕</button>
    </div>`).join('');
  const f = ui.anchorForm;
  if (f && f.p === p) {
    const g = gameTimeAt(p, f.v);
    return rows + `
      <form class="anchor-form" data-p="${p}">
        <label>Spielzeit bei Videozeit ${fmt(f.v)}
          <input name="g" type="text" inputmode="numeric" placeholder="mm:ss" value="${g != null ? fmtGame(g) : ''}" autocomplete="off">
        </label>
        <div class="row">
          <button class="btn small" type="submit">Anker setzen</button>
          <button class="btn small quiet" type="button" data-act="cancelanchor">Abbrechen</button>
        </div>
        <p class="hint">${f.error ? `<span class="error">${esc(f.error)}</span>` : 'Vorgeschlagen ist die geschätzte Spielzeit. Korrigiere sie, wenn du es genauer weißt.'}</p>
      </form>`;
  }
  return rows + `<button class="addanchor" data-act="openanchor" data-p="${p}">Freien Anker setzen</button>`;
}

// Vorschläge aus den Torszenen des Saisonmanagers (nur Sync und Analyse, nie in der geteilten Ansicht)
export function hlSuggestions() {
  if (!ui.highlights || ui.mode === 'view' || state.sharedView || !state.game) return null;
  return goalSuggestions({ hl: ui.highlights, videoId: state.videoId, goals: events().filter(e => e.event_type === 'goal'), placed: state.placed, missing: state.missing });
}
function hlOffer(sg) {
  const n = sg && !ui.hlHidden ? sg.items.length : 0;
  if (!n) return '';
  return `<li class="events-notice hl-offer"><strong>Torszenen aus dem Saisonmanager</strong>
    <p>Für ${n === 1 ? 'ein Tor' : `${n} Tore`} ohne gesetzte Stelle kennt der Saisonmanager die Szene aus der Tablet-Erfassung (${esc(offsetText(sg))}). Prüf die Stellen danach kurz, besonders ohne Kalibrierung.</p>
    <div class="row"><button class="btn small" data-act="hlapply">${n === 1 ? 'Tor setzen' : `Alle ${n} Tore setzen`}</button>
    <button class="btn small quiet" data-act="hlhide">Ausblenden</button></div></li>`;
}
function hlRow(e, sg) {
  const it = sg && sg.items.find(i => i.id === e.event_id);
  if (!it) return '';
  return `<div class="row hl-row"><span class="hint">Saisonmanager-Szene: ${fmt(it.v)}</span>
    <button class="btn small ghost" data-act="hlseek" data-id="${e.event_id}" data-t="${it.v}">Ansehen</button>
    <button class="btn small ghost" data-act="hlplace" data-id="${e.event_id}" data-t="${it.v}">Dort setzen</button></div>`;
}

function renderEvents() {
  const evs = events(), situations = goalSituations();
  const placedCount = evs.filter(e => state.placed[e.event_id] != null).length;
  const missingCount = evs.filter(e => state.missing[e.event_id]).length;
  $('#progress').textContent = `${placedCount} von ${evs.length} gesetzt` + (missingCount ? `, ${missingCount} nicht im Video` : '');
  // Ohne jeden Sync haben Ereignisse keine Zeit: oben erklären, was zu tun ist
  const synced = Object.values(state.periods).some(p => p && p.start != null) || Object.keys(state.placed).length > 0 || Object.keys(state.anchors).length > 0;
  const notice = synced ? '' : `<li class="events-notice">${ui.mode === 'view'
    ? 'Auf diesem Gerät gibt es noch keinen Sync für dieses Video. Sync und Tags liegen nur im Browser, in dem sie gesetzt wurden. Öffne dort „Link teilen“ und schick dir den Link, dann sind Szenen und Tags hier verfügbar.'
    : 'Noch kein Sync für dieses Video. Spul zum Anpfiff des 1. Drittels und klick in der Drittelkarte bei „Anpfiff“ auf „Jetzt“. Danach springt ein Klick auf ein Ereignis zur geschätzten Szene.'}</li>`;
  const sg = hlSuggestions();
  $('#events').innerHTML = notice + hlOffer(sg) + evs.map(e => {
    const d = describe(e), t = timeOf(e), isPlaced = state.placed[e.event_id] != null, isMissing = !!state.missing[e.event_id];
    const status = isMissing ? ['nicht im Video', 'st-missing'] : isPlaced ? ['gesetzt', 'st-placed'] : t != null ? ['geschätzt', 'st-est'] : ['offen', 'st-open'];
    const sel = e.event_id === ui.selectedId;
    let tools = '';
    const editable = ui.mode !== 'view';
    if (sel && editable && isMissing) {
      tools = `<div class="ev-tools">
        <div class="row"><button class="btn small" data-act="unmissing" data-id="${e.event_id}">Doch im Video</button></div>
        <span class="hint">Dieses Ereignis fehlt im Video, zum Beispiel wegen einer Streamlücke. Es bekommt keine Zeit und kein Kapitel.</span>
      </div>`;
    } else if (sel && editable) {
      const { lo, hi } = bounds(e);
      const c = t != null ? t : yt.now();
      const min = Math.max(isFinite(lo) ? lo : 0, c - 90), max = Math.min(isFinite(hi) ? hi : c + 90, c + 90);
      tools = `<div class="ev-tools">
        ${ui.jumpFrom != null ? `<div class="jumpback">Vor dem Sprung warst du bei <strong>${fmt(ui.jumpFrom)}</strong>
          <button class="btn small" data-act="placeback" data-id="${e.event_id}">Dort setzen</button>
          <button class="btn small ghost" data-act="goback" data-id="${e.event_id}">Zurück</button></div>` : ''}
        <div class="row">
          <button class="btn small" data-act="setnow" data-id="${e.event_id}" data-kbd="Enter">Auf aktuelle Videozeit setzen</button>
          <button class="btn small ghost" data-act="jump" data-id="${e.event_id}" ${t == null ? 'disabled' : ''}>Ab ${state.leadIn} s vorher abspielen</button>
          ${t != null ? linkBtn(e.event_id) : ''}
        </div>
        <div class="row">
          <button class="btn small ghost" data-act="nudge" data-d="-5" data-id="${e.event_id}" ${t == null ? 'disabled' : ''}>−5 s</button>
          <button class="btn small ghost" data-act="nudge" data-d="-1" data-id="${e.event_id}" ${t == null ? 'disabled' : ''}>−1 s</button>
          <button class="btn small ghost" data-act="nudge" data-d="1" data-id="${e.event_id}" ${t == null ? 'disabled' : ''}>+1 s</button>
          <button class="btn small ghost" data-act="nudge" data-d="5" data-id="${e.event_id}" ${t == null ? 'disabled' : ''}>+5 s</button>
          ${isPlaced ? `<button class="btn small quiet" data-act="unplace" data-id="${e.event_id}">Schätzung verwenden</button>` : ''}
          <button class="btn small quiet" data-act="missing" data-id="${e.event_id}">Nicht im Video</button>
        </div>
        ${hlRow(e, sg)}
        ${t != null && max > min ? `<input type="range" data-id="${e.event_id}" min="${min}" max="${max}" step="0.5" value="${c}" aria-label="Videozeit feinjustieren">
        <span class="hint">Der Regler bleibt zwischen den benachbarten gesetzten Punkten.</span>` : '<span class="hint">Setze zuerst den Anpfiff des Abschnitts, dann wird die Position geschätzt.</span>'}
        ${ppHtml(e)}
        ${fixHtml(e)}
        ${ui.mode === 'analysis' && e.event_type === 'goal' && Math.floor(e.period) <= 4 ? shotGoalHtml(e, t) + lineupHtml(e) + goalDescHtml(e, situations) : ''}
      </div>`;
    }
    else if (sel && t != null) tools = `<div class="ev-tools"><div class="row">${linkBtn(e.event_id)}</div></div>`;
    return `<li class="event ${e.event_team} ${sel ? 'sel' : ''}" data-row="${e.event_id}">
      <button class="ev-head" data-act="select" data-id="${e.event_id}" aria-expanded="${sel}">
        <span class="ev-gt">${esc(periodTitle(Math.floor(e.period), true))}<br>${isCorrected(e) ? `<span class="gt-fixed" title="Spielzeit korrigiert, laut Saisonmanager ${fmtGame(state.gs[e.event_id])}">${fmtGame(gameSec(e))}*</span>` : fmtGame(gameSec(e))}</span>
        <span><span class="ev-title">${d.score ? `<span class="sc">${esc(d.score)}</span>` : ''}${esc(d.text)}</span>${situationLabels(situations[e.event_id]).map(l => ` <span class="badge ${badgeClass(l)}">${esc(l)}</span>`).join('')}${goalDescBadge(e, situations)}
          ${d.sub ? `<br><span class="ev-sub">${esc(d.sub)}</span>` : ''}</span>
        <span class="ev-vt ${status[1]}">${fmt(t)}<small>${status[0]}</small></span>
      </button>${tools}</li>`;
  }).join('');
}
// Link zur Szene: auf Handy und Tablet über das Teilen-Menü, sonst kopieren
const linkLabel = () => canShareNative() ? 'Szene teilen' : 'Link zur Szene kopieren';
const linkBtn = id => `<button class="btn small ghost" data-act="link" data-id="${id}">${linkLabel()}</button>`;
const LINK_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/></svg>';
// Beginn der Über-/Unterzahl nach einer Strafe: gesetzt oder geschätzt, feinjustierbar wie das Ereignis selbst
function ppHtml(e) {
  const t = timeOf(e), ph = t != null ? phaseOfPenalty(e) : null, s = ph && ppStartOf(e);
  if (!s) {
    // Strafe am Drittelende: Überzahl beginnt mit dem Anpfiff des nächsten Abschnitts, nichts zu setzen
    const next = t != null && phaseAfterBreak(e);
    if (!next) return '';
    const start = (state.periods[next.p] || {}).start;
    return `<div class="pp-start"><div><strong>Überzahl ${esc(describeTeam(next.team))} ${next.strength[0]} gegen ${next.strength[1]}</strong> beginnt mit dem Anpfiff: ${esc(periodTitle(next.p))}${start != null ? ` bei ${fmt(start)}` : ''}</div>
      <span class="hint">Die Strafe kam am Drittelende. Der Beginn ist der Anpfiff des nächsten Abschnitts${start != null ? '' : ', sobald du ihn setzt'}; extra setzen musst du hier nichts.</span></div>`;
  }
  // Gesetzter Beginn nach dem Ende der Phase: nach dem Drittelende Hinweis, sonst Warnung
  const place = s.set ? ppStartPlacement(e) : 'ok', phEnd = videoTimeAt(ph.p, ph.to);
  const placeHint = place === 'nextPeriod'
    ? `<p class="hint">Der Beginn liegt nach dem Drittelende. Die Überzahl wird deshalb erst im nächsten Abschnitt gespielt, ab ${fmt(s.v)}; im ${esc(periodTitle(ph.p))} gibt es keine Szene dafür.</p>`
    : place === 'afterEnd'
      ? `<p class="hint warn">Der gesetzte Beginn liegt nach dem Ende dieser Überzahl (${esc(periodTitle(ph.p))} ${fmtGame(ph.to)}, im Video bei ${fmt(phEnd)}), z. B. nach der nächsten Strafe oder einem Tor. Clips und Szenen beginnen deshalb beim Pfiff. Setz den Beginn davor oder nimm die Schätzung.</p>`
      : '';
  const id = e.event_id, nudge = d => `<button class="btn small ghost" data-act="ppnudge" data-d="${d}" data-id="${id}">${d > 0 ? '+' : '−'}${Math.abs(d)} s</button>`;
  return `<div class="pp-start">
    <div><strong>Beginn Überzahl ${esc(describeTeam(ph.team))} ${ph.strength[0]} gegen ${ph.strength[1]}</strong> bei ${fmt(s.v)}
      <span class="hint">${s.set ? 'gesetzt' : `geschätzt, ${Math.round(s.v - t)} s nach der Strafe`}</span></div>
    ${placeHint}
    <div class="row">
      <button class="btn small" data-act="ppnow" data-id="${id}">Auf aktuelle Videozeit setzen</button>
      <button class="btn small ghost" data-act="ppplay" data-id="${id}">Ab hier abspielen</button>
    </div>
    <div class="row">${nudge(-5)}${nudge(-1)}${nudge(1)}${nudge(5)}
      ${s.set ? `<button class="btn small quiet" data-act="ppunset" data-id="${id}">Schätzung verwenden</button>` : ''}</div>
    <span class="hint">Die Strafe liegt beim Pfiff, die Uhr steht dann. Setz hier, wann wieder gespielt wird; dort beginnen Über- und Unterzahl in Clips und Szenen.</span>
  </div>`;
}
// Spielzeit korrigieren: Angebot nach einem Setzen außerhalb der Reihenfolge, Hinweis bei bestehender Korrektur
function fixHtml(e) {
  const o = ui.outOfOrder && ui.outOfOrder.id === e.event_id ? ui.outOfOrder : null;
  let html = '';
  if (o && o.g != null) html += `<div class="fixbox">
      <span>Die Stelle ${fmt(o.v)} passt nicht zur Reihenfolge der Spielzeiten, das Ereignis liegt deshalb am Rand bei ${fmt(timeOf(e))}. Ist die Spielzeit im Saisonmanager falsch?</span>
      <div class="row"><label>Spielzeit <input type="text" class="fix-input" data-fix-input="${e.event_id}" value="${fmtGame(o.g)}" inputmode="numeric" aria-label="Korrigierte Spielzeit (Minuten:Sekunden)"></label>
        <button class="btn small" data-act="fixtime" data-id="${e.event_id}">Spielzeit korrigieren und bei ${fmt(o.v)} setzen</button>
        <button class="btn small quiet" data-act="fixdismiss" data-id="${e.event_id}">Nein, am Rand lassen</button></div>
    </div>`;
  if (isCorrected(e)) html += `<div class="fixnote">Spielzeit korrigiert auf <strong>${fmtGame(gameSec(e))}</strong>, laut Saisonmanager ${fmtGame(state.gs[e.event_id])}.
      <button class="btn small quiet" data-act="unfix" data-id="${e.event_id}">Saisonmanager-Zeit verwenden</button></div>`;
  return html;
}
export function renderStrip() {
  const strip = $('#strip');
  const dur = yt.duration();
  if (!dur) { strip.hidden = true; return; }
  strip.hidden = false;
  const pct = v => Math.min(100, Math.max(0, v / dur * 100));
  let html = '';
  for (const p of periodList()) {
    const st = state.periods[p] || {};
    if (st.start == null) continue;
    const end = st.end != null ? st.end : (suggestEnd(p) || st.start + 300);
    html += `<div class="seg ${st.end == null ? 'open' : ''}" style="left:${pct(st.start)}%;width:${pct(end) - pct(st.start)}%"><span>${esc(periodTitle(p, true))}</span></div>`;
  }
  for (const e of events()) {
    const t = timeOf(e);
    if (t == null) continue;
    const cls = [e.event_type, e.event_team, state.placed[e.event_id] != null ? 'is-placed' : 'is-est', e.event_id === ui.selectedId ? 'sel' : ''].join(' ');
    html += `<button class="pin ${cls}" style="left:${pct(t)}%" data-act="select" data-id="${e.event_id}" title="${esc(describe(e).text)} (${fmt(t)})"></button>`;
  }
  // Überzahlphasen als schmales Band: Heim oben, Gast unten
  const delay = ppDelayEstimate();
  for (const ph of powerPlayPhases()) {
    const raw = videoTimeAt(ph.p, ph.from), b = videoTimeAt(ph.p, ph.to);
    if (raw == null || b == null || b <= raw) continue;
    const a = phaseStart(ph, raw, b, delay);
    if (a >= b) continue;
    html += `<div class="pp-band ${ph.team}" style="left:${pct(a)}%;width:${pct(b) - pct(a)}%" title="Überzahl ${esc(describeTeam(ph.team))} ${ph.strength[0]} gegen ${ph.strength[1]}"></div>`;
  }
  for (const [p, list] of Object.entries(state.anchors)) {
    for (const a of list) html += `<div class="anchor-pin" style="left:${pct(a.v)}%" title="Freier Anker: ${esc(periodTitle(Number(p), true))} ${fmtGame(a.g)} (${fmt(a.v)})"></div>`;
  }
  html += `<div class="playhead" id="playhead" style="left:${pct(yt.now())}%"></div>`;
  strip.innerHTML = html;
}
function renderChapters() {
  const c = buildChapters();
  $('#chapters').value = c.text;
  const notes = [];
  if (c.missing) notes.push(`${c.missing} Ereignis(se) noch ohne Zeit, sie fehlen in den Kapiteln.`);
  if (c.notInVideo) notes.push(`${c.notInVideo} Ereignis(se) sind als „nicht im Video“ markiert und haben kein Kapitel.`);
  if (c.notInVideoGoals) notes.push(`${c.notInVideoGoals} Tor(e) fehlen im Video und stehen als Zeile ohne Zeit („Nicht im Video: …“) in der Liste, damit der Stand stimmt. YouTube macht daraus kein Kapitel.`);
  if (c.shifted) notes.push(`${c.shifted} Kapitel wurden verschoben, weil YouTube mindestens 10 Sekunden Abstand verlangt.`);
  if (c.count < 3) notes.push('YouTube zeigt Kapitel erst ab drei Einträgen an.');
  const n = $('#chapterNote');
  n.textContent = notes.join(' ') || 'Kapitel sind bereit zum Einfügen in die Videobeschreibung.';
  n.classList.toggle('warn', notes.length > 0);
}

// Uhr und Abspielposition, wird regelmäßig aufgerufen
export function updateClock() {
  if (!yt.isReady() || !state.game) return;
  const t = yt.now(), dur = yt.duration();
  $('#clock').textContent = fmt(t);
  const ph = document.getElementById('playhead');
  if (ph && dur) ph.style.left = `${Math.min(100, t / dur * 100)}%`;
  else if (dur && $('#strip').hidden) renderStrip();
  // Schussfeld: neuer Abschnitt im Video → Seiten neu zeichnen (nur ohne gewählten Schuss, der hat seinen Abschnitt)
  if (ui.mode === 'analysis' && ui.padPeriod != null && !(ui.tagId && isShot(findTag(ui.tagId))) && dirPeriodAt(t) !== ui.padPeriod) renderShotBar();
  // Wer an der aktuellen Stelle im Tor steht
  const gi = document.getElementById('goalieInfo');
  if (gi) {
    const names = teamNames();
    const text = 'Im Tor: ' + ['home', 'guest'].map(s => { const nr = goalieAt(s, t); return `${names[s]} ${nr != null ? '#' + nr : '?'}`; }).join(' · ');
    if (gi.textContent !== text) gi.textContent = text;
  }
}

export function showPlayerMessage(msg) {
  const el = $('#playerEmpty'); el.textContent = msg; el.hidden = false;
}

// Hinweis zum Analyse-Export: was in den Dateien landet
function renderClipNote() {
  const clips = buildClips();
  const count = kind => clips.filter(c => c.kind === kind).length;
  const scenes = count('goal') + count('penalty') + count('timeout') + count('tag'), periods = count('period'), pp = count('powerplay');
  const n = $('#clipNote');
  n.textContent = clips.length
    ? `Im Export: ${scenes} Szene(n), ${periods} Drittel und ${pp} Überzahlphase(n), jeweils auch als Unterzahl des Gegners. Szenen ohne Zeit oder „nicht im Video“ fehlen.`
    : 'Noch nichts zu exportieren. Setze zuerst Drittelgrenzen oder Ereignisse.';
  for (const id of ['#xmlBtn', '#csvBtn', '#edlBtn']) $(id).disabled = !clips.length;
}

// ===== Eigene Tags =====
const teamNames = () => ({ home: describeTeam('home'), guest: describeTeam('guest') });
const seg = (attr, opts, current) => opts.map(([k, l]) =>
  `<button data-${attr}="${k}" aria-pressed="${current === k}">${esc(l)}</button>`).join('');

function renderTagBar() {
  const names = teamNames(), team = ui.tagTeam, panel = normalizePanel(ui.tagPanel);
  const shown = new Set(panelCodes(panel));
  // Bei „Nur Schüsse“ reicht die Schuss-Leiste; die Taste behält ihre Nummer aus dem Katalog
  const groups = CATALOG.map((c, i) => {
    if (!shown.has(c.key) || (panel.mode === 'shots' && c.key === 'shot')) return '';
    let buttons;
    if (c.phase) buttons = `<button class="tagbtn" data-tag="${c.key}">${openPhase(c.key, team) ? 'beenden' : 'Start'}</button>`;
    else if (c.outcomes) buttons = c.outcomes.map(([k, l]) => `<button class="tagbtn" data-tag="${c.key}" data-outcome="${k}">${esc(fill(l, names))}</button>`).join('');
    else if (c.key === 'goalie') buttons = `<button class="tagbtn" data-tag="${c.key}">Wechsel ab hier</button>`;
    else if (c.places) buttons = c.places.map(([k, l]) => `<button class="tagbtn" data-tag="${c.key}" data-place="${k}">${esc(fill(l, names))}</button>`).join('');
    else buttons = `<button class="tagbtn" data-tag="${c.key}">Taggen</button>`;
    return `<div class="code-group"><span class="code-name"><kbd>${i + 1}</kbd> ${esc(c.label)}</span><div class="code-btns">${buttons}</div></div>`;
  }).join('');
  let so = '';
  if (ui.shootout || state.tags.some(isShootout)) {
    const sc = shootoutScore();
    so = `<span class="so-info">Stand ${sc.home}:${sc.guest} nach ${sc.attempts} Versuch${sc.attempts === 1 ? '' : 'en'}, als Nächstes ${esc(names[nextShootoutTeam(team)])}</span>`;
  }
  // Penaltyschießen nur anbieten, wo Penaltys getaggt werden (oder es schon läuft)
  const soCtl = shown.has('penalty_shot') || so ? `
      <label class="check"><input type="checkbox" id="shootoutCheck" ${ui.shootout ? 'checked' : ''}> Penaltyschießen</label>
      <span class="so-hint">Nach dem gesetzten Beginn des Penaltyschießens automatisch</span>
      ${so}` : '';
  const editor = ui.panelEdit ? `
    <div class="panel-edit">
      <span class="lbl">Codes in deiner Auswahl:</span>
      ${CATALOG.map((c, i) => `<button class="chip wide" data-panel-key="${c.key}" aria-pressed="${panel.keys.includes(c.key)}">${i + 1} · ${esc(c.label)}</button>`).join('')}
      <button class="btn small" data-panel-done>Fertig</button>
    </div>` : '';
  const empty = !groups.trim()
    ? `<p class="note">${panel.mode === 'shots' ? 'Nur Schüsse: Getaggt wird in der Schuss-Leiste unter dem Video.' : 'Keine Codes ausgewählt.'} Die übrigen Codes gehen weiter über die Tasten 1–9.</p>`
    : '';
  $('#tagbar').innerHTML = `
    <div class="tagbar-head">
      <span class="lbl">Tags</span>
      <div class="segbtns" role="group" aria-label="Welche Codes die Leiste zeigt">${seg('panel', PANELS, panel.mode)}</div>
      ${panel.mode === 'custom' && !ui.panelEdit ? '<button class="linkbtn" data-panel-edit>Auswahl ändern</button>' : ''}
      <span class="lbl">Neue Tags für</span>
      <div class="segbtns">${seg('tagteam', [['home', names.home], ['guest', names.guest]], team)}</div>
      ${soCtl}
      <span id="goalieInfo" class="goalie-info"></span>
    </div>
    ${editor}
    ${groups.trim() ? `<div class="codes">${groups}</div>` : empty}
    ${selectedShot() ? '' : tagEditor(names)}`;
  renderShotBar(names, shown.has('shot'));
}
// Gewählter Tag, wenn er ein Torschuss ist: dann steht sein Nachtrag in der Schuss-Leiste
const selectedShot = () => { const t = ui.tagId && findTag(ui.tagId); return t && isShot(t) ? t : null; };

// ===== Schuss-Modul: Schuss-Leiste direkt unter dem Video =====
// Schüsse sind der häufigste Tag, deshalb liegen Feld, Ergebnis und Schütze nebeneinander gleich unter dem Video.
// Das Feld zeigt die Spielfläche so, wie die Kamera sie im Abschnitt zeigt. Ein Tipp legt einen Torschuss an
// (Team = wer auf dieser Hälfte angreift) bzw. setzt die Position des gewählten Schusses ohne Position.
// Tore aus dem Saisonmanager ohne Torschuss: auf einmal als Schüsse anlegen, dann fehlt nur noch der Ort
function goalShotOffer() {
  const n = goalsWithoutShot().length;
  if (!n) return '';
  return `<p class="note">${n === 1 ? '1 Tor hat' : `${n} Tore haben`} noch keinen Torschuss. <button class="linkbtn" data-goalshots>Als Torschüsse anlegen</button></p>`;
}
function renderShotBar(names = teamNames(), visible = panelCodes(ui.tagPanel).includes('shot')) {
  const bar = document.getElementById('shotbar');
  if (!bar) return;
  bar.hidden = !visible; // Torschuss nicht in der eigenen Auswahl: keine Schuss-Leiste
  bar.innerHTML = visible ? shotPad(names) : '';
}
const fmtNum = (v, d = 1) => v.toFixed(d).replace('.', ',');
const RESULT_TEXT = { goal: 'Tor', on: 'aufs Tor', off: 'daneben', blocked: 'geblockt' };
function shotPad(names) {
  const sel = ui.tagId && findTag(ui.tagId);
  const p = sel && isShot(sel) ? dirPeriodAt(sel.v) : dirPeriodAt(yt.isReady() ? yt.now() : 0);
  ui.padPeriod = p;
  const right = homeAttacksRight(p);
  const marks = state.tags.filter(t => isShot(t) && t.loc && t.team && dirPeriodAt(t.v) === p).map(t => {
    const f = shotToField(t.loc, attacksRight(t.team, p));
    const isSel = sel && t.id === sel.id;
    return { isSel, html: shotMark(f.fx, f.fy, t.outcome, { sel: isSel, id: t.id, title: `${fmt(t.v)} · ${names[t.team]} · ${RESULT_TEXT[t.outcome] || 'ohne Ergebnis'}` }) };
  });
  // Gewählter Schuss zuletzt, damit er oben liegt
  const inner = marks.filter(m => !m.isSel).map(m => m.html).join('') + marks.filter(m => m.isSel).map(m => m.html).join('');
  // Beschriftung am Tor: welches Team auf dieses Tor angreift
  const labels = { left: `← ${right ? names.guest : names.home}`, right: `${right ? names.home : names.guest} →` };
  const shot = sel && isShot(sel) ? sel : null;
  const hint = shot
    ? (shot.loc ? 'Punkt ziehen verschiebt ihn, ein Tipp daneben legt einen neuen Schuss an.' : 'Tippe auf den Schussort dieses Schusses.')
    : 'Tippe beim Schuss auf die Stelle im Feld: Das legt einen Torschuss an der aktuellen Videozeit an, das Team ergibt sich aus der Hälfte. Danach Ergebnis und Schütze.';
  const dir = `${esc(names.home)} greift im ${esc(periodTitle(p))} nach ${right ? 'rechts' : 'links'} an · <button class="linkbtn" data-shotdir="${p}">Seiten tauschen</button>`;
  return `
    <div class="shotpad">
      <div class="sp-field" id="shotField">${rinkSvg({ inner, labels, cls: 'sp-rink', title: `Spielfeld ${periodTitle(p)}: Schussort antippen` })}</div>
      <div class="sp-side">
        ${shot ? tagEditor(names) : `<p class="sp-title"><strong>Torschuss</strong></p><p class="note">${esc(hint)}</p>${goalShotOffer()}`}
        <p class="note sp-foot">${shot ? `${esc(hint)} ` : ''}Tasten: <kbd>Q</kbd> aufs Tor, <kbd>W</kbd> daneben, <kbd>E</kbd> geblockt, <kbd>R</kbd> Tor. ${dir}</p>
      </div>
    </div>`;
}

// Nachtragsleiste: Team, Ergebnis, Ort, Spieler und Kommentar zum gewählten Tag
function tagEditor(names) {
  const tag = ui.tagId && findTag(ui.tagId);
  if (!tag) return '';
  const def = codeOf(tag.code), rows = [];
  if (!def.teamFromOutcome) {
    const opts = [['home', names.home], ['guest', names.guest]];
    if (def.teamOptional) opts.push(['', 'ohne Team']);
    rows.push(['Team', seg('edit-team', opts, tag.team || '')]);
  }
  if (def.outcomes) rows.push(['Ergebnis', seg('edit-outcome', def.outcomes.map(([k, l]) => [k, fill(l, names)]), tag.outcome)]);
  if (def.places) rows.push(['Ort', seg('edit-place', def.places.map(([k, l]) => [k, fill(l, names)]), tag.place)]);
  if (def.key === 'faceoff') {
    const adv = faceoffAdvantage(tag);
    if (adv) rows.push(['Vorteil', `<span class="te-info">${esc(names[adv])}${tag.team ? (tag.team === adv ? ' – mit Vorteil gewonnen' : ' – gegen den Vorteil gewonnen') : ''}</span>`]);
  }
  const sides = def.players === 'both' ? ['home', 'guest'] : def.players && tag.team ? [tag.team] : [];
  for (const side of sides) {
    const byNr = (a, b) => a.trikot_number - b.trikot_number;
    const all = ((state.game.players || {})[side] || []).filter(p => p.trikot_number != null).sort(byNr);
    // Beim Torhüter zuerst die Torhüter laut Kader, dahinter abgesetzt alle übrigen (Ersatz im Tor)
    const gks = def.goalieOnly ? goalkeepers(side).sort(byNr) : [];
    const roster = gks.length ? [...gks, ...all.filter(p => !p.goalkeeper)] : all;
    const chips = roster.map(p => `<button class="chip${gks.length && !p.goalkeeper ? ' minor' : ''}" data-edit-player="${side}:${p.trikot_number}" aria-pressed="${tag.players[side] === p.trikot_number}" title="${esc(personLabel(side, p.trikot_number))}">${p.trikot_number}</button>`).join('');
    rows.push([def.players === 'both' ? `Spieler ${names[side]}` : def.goalieOnly ? 'Torhüter' : 'Spieler', chips || '<span class="te-info">Kein Kader im Saisonmanager</span>']);
  }
  if (isShot(tag)) {
    const m = tag.loc ? shotMetrics(tag.loc) : null, sit = tag.team ? situationAtVideo(tag.team, tag.v) : null;
    const parts = m ? [`${fmtNum(m.distance)} m`, `${fmtNum(m.angle)}°`] : [];
    if (sit) parts.push(situationText(sit));
    rows.push(['Position', m
      ? `<span class="te-info">${esc(parts.join(' · '))}</span> <button data-tagact="clearloc">Position löschen</button>`
      : `<span class="te-info">Noch keine – auf das Feld tippen${sit ? ` · ${esc(situationText(sit))}` : ''}</span>`]);
    // Tor-Schuss: zugehöriges Tor; die Torbeschreibung bleibt am Tor und gilt auch für den Schuss
    if (tag.outcome === 'goal') {
      const ev = events().find(e => e.event_id === linkGoals()[tag.id]);
      rows.push(['Tor', ev
        ? `<span class="te-info">${esc(`${ev.home_goals}:${ev.guest_goals}`)} · ${esc(periodTitle(Math.floor(ev.period), true))} ${esc(fmtGame(gameSec(ev)))}</span> <button data-tagact="togoal" data-id="${ev.event_id}">Tor beschreiben</button>`
        : `<span class="te-info">Kein Tor im Saisonmanager innerhalb von ${GOAL_LINK_SEC} s</span>`]);
    }
  }
  if (def.comment) rows.push(['Kommentar', `<input type="text" data-edit-comment value="${esc(tag.comment)}" placeholder="optional" maxlength="300">`]);
  // Beendete Phase: neu starten, z. B. wenn der Torhüter am Spielende mehrmals raus- und reingeht
  const restart = def.key === 'empty_net' ? 'Torhüter wieder raus' : 'Neue Phase ab jetzt';
  if (def.phase) rows.push(['Ende', tag.end != null ? `<span class="te-info">${fmt(tag.end)}</span> <button data-tagact="endnow">Auf aktuelle Zeit setzen</button> <button data-tagact="restart">${restart}</button>` : '<button data-tagact="endnow">Jetzt beenden</button>']);
  const title = [def.label, tag.outcome && outcomeLabel(def, tag.outcome, names)].filter(Boolean).join(' · ');
  return `
    <div class="tag-editor">
      <div class="te-head">
        <strong>${esc(title)}</strong> <span class="te-time">bei ${fmt(tag.v)}</span>
        <span class="te-actions">
          <button data-tagact="nudge" data-d="-1">−1 s</button><button data-tagact="nudge" data-d="1">+1 s</button>
          <button data-tagact="seek">Ansehen</button><button data-tagact="delete" class="danger">Löschen</button>
          <button data-tagact="close" aria-label="Nachtrag schließen">✕</button>
        </span>
      </div>
      ${rows.map(([l, c]) => `<div class="te-row"><span class="te-lbl">${esc(l)}</span><div class="te-ctl">${c}</div></div>`).join('')}
    </div>`;
}

function renderTagList() {
  const names = teamNames();
  if (ui.mode === 'sync' && ui.sideTab !== 'events') ui.sideTab = 'events';
  $('#tagCount').textContent = state.tags.length ? `(${state.tags.length})` : '';
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === ui.sideTab)));
  $('#events').hidden = ui.sideTab !== 'events';
  $('#progress').hidden = ui.sideTab !== 'events';
  $('#tagPanel').hidden = ui.sideTab !== 'tags';
  $('#statsPanel').hidden = ui.sideTab !== 'stats';
  if (ui.sideTab === 'stats') renderStats();
  if (!state.tags.length) { $('#tagList').innerHTML = '<li class="empty">Noch keine Tags. Tagge über die Leiste unter dem Video.</li>'; return; }
  $('#tagList').innerHTML = state.tags.map(t => {
    const def = codeOf(t.code);
    const main = [def.label, t.outcome && outcomeLabel(def, t.outcome, names), t.place && placeLabel(def, t.place, names)].filter(Boolean).join(' · ');
    const players = ['home', 'guest'].filter(s => t.players[s] != null).map(s => personLabel(s, t.players[s])).join(', ');
    const sub = [t.team ? names[t.team] : '', players, isShootout(t) ? 'Penaltyschießen' : '', def.phase ? (t.end != null ? `bis ${fmt(t.end)}` : 'läuft') : '', t.comment].filter(Boolean).join(' · ');
    return `<li class="tagrow ${t.team || ''} ${t.id === ui.tagId ? 'sel' : ''}">
      <button data-act="selecttag" data-id="${t.id}">
        <span class="tr-time">${fmt(t.v)}</span>
        <span><span class="tr-main">${esc(main)}</span>${sub ? `<br><span class="tr-sub">${esc(sub)}</span>` : ''}</span>
      </button><button class="tr-link" data-act="linktag" data-id="${t.id}" title="${linkLabel()}" aria-label="${linkLabel()}">${LINK_ICON}</button><button class="tr-del" data-act="deltag" data-id="${t.id}" data-modes="analysis" title="Tag löschen" aria-label="Tag löschen">✕</button></li>`;
  }).join('');
}

// ===== Statistik =====
function renderStats() {
  const scope = ui.statScope, periods = statPeriods();
  const { rows, stats, names } = statRows(scope);
  const scopes = [['all', 'Gesamt'], ...periods.map(p => [String(p), periodTitle(p, true)])];
  let completeHtml;
  if (scope === 'all') {
    const done = t => periods.filter(p => state.complete[p] && state.complete[p][t]).length;
    completeHtml = `<p class="note">Schüsse vollständig erfasst: ${['home', 'guest'].map(t => `${esc(names[t])} ${done(t)} von ${periods.length} Abschnitten`).join(' · ')}. Abhaken je Drittel.</p>`;
  } else {
    completeHtml = `<div class="complete">Schüsse vollständig erfasst: ${['home', 'guest'].map(t =>
      `<label class="check"><input type="checkbox" data-complete="${t}" ${state.complete[scope] && state.complete[scope][t] ? 'checked' : ''} ${ui.mode === 'view' ? 'disabled' : ''}> ${esc(names[t])}</label>`).join('')}</div>`;
  }
  const cell = v => (Array.isArray(v) ? v.map(esc).join('<br>') : esc(v));
  const body = rows.map(r => r.length === 1
    ? `<tr class="sec"><th colspan="3">${esc(r[0])}</th></tr>`
    : `<tr><th scope="row">${esc(r[0])}</th><td>${cell(r[1])}</td><td>${cell(r[2])}</td></tr>`).join('');
  $('#statsPanel').innerHTML = `
    <div class="segbtns stat-scopes">${scopes.map(([k, l]) => `<button data-scope="${k}" aria-pressed="${String(scope) === k}">${esc(l)}</button>`).join('')}</div>
    ${completeHtml}
    ${stats.unassigned ? `<p class="note warn">${stats.unassigned} Tag(s) liegen in keinem markierten Drittel und zählen nur in „Gesamt“.</p>` : ''}
    <table class="stats"><thead><tr><th></th><th>${esc(names.home)}</th><th>${esc(names.guest)}</th></tr></thead><tbody>${body}</tbody></table>
    ${plusMinusHtml(scope, names)}
    ${shotMapHtml(scope, names)}
    <div class="export-actions"><button id="copyStatsBtn" class="btn ghost">Als Tabelle kopieren</button></div>
    <p class="note">Tore, Strafen und Überzahl stammen aus dem Saisonmanager, alles Übrige aus deinen Tags. Die Fangquote erscheint erst, wenn die Schüsse des Gegners vollständig erfasst sind.</p>`;
}

// ===== Tor beschreiben (Open Floorball Vocabulary) =====
// Kurzer Stand für die Kopfzeile eines Tors in der Analyse, z. B. „Basis ✓“
export function goalDescBadge(e, situations) {
  if (!getVocabulary() || ui.mode !== 'analysis' || e.event_type !== 'goal' || Math.floor(e.period) > 4) return '';
  const r = reachedProfile(descriptionOf(e, situations));
  return r ? ` <span class="badge gd-badge" title="Torbeschreibung: Profil ${esc(vlabel(r))} erreicht">${esc(vlabel(r))} ✓</span>` : '';
}
export function goalDescHtml(e, situations, { nav = true } = {}) {
  const vocab = getVocabulary();
  if (!vocab) return '<div class="gdesc"><span class="hint">Das Vokabular für die Torbeschreibung wird geladen …</span></div>';
  const id = e.event_id, desc = descriptionOf(e, situations), own = ownOf(id), der = derivedOf(e, situations), profile = ui.vocabProfile;
  const reached = reachedProfile(desc), open = openQuestions(profile, desc);
  const def = c => (c && c.definition && (c.definition.de || c.definition.en)) || '';
  const title = c => esc(def(c));
  const tipOf = (x, name) => `data-tip="${title(x)}" data-tip-title="${esc(name)}"`;
  const isIn = (v, top) => { for (let c = v; c; c = (vocab.concepts.find(x => x.id === c) || {}).broader) if (c === top) return true; return false; };
  const chip = (f, c, pressed, extra = '') => `<button class="sc-chip" data-gd="${esc(f.id)}" data-gdv="${esc(c.id)}" aria-pressed="${pressed}" ${tipOf(c, vlabel(c.id))}${extra}>${esc(vlabel(c.id))}</button>`;
  const status = open.length
    ? `<span class="gd-status">Für ${esc(vlabel(profile))} fehlt noch: ${open.map(q => esc(vlabel(q.facet.id))).join(', ')}</span>`
    : `<span class="gd-status ok">✓ ${esc(vlabel(profile))} vollständig</span>`;
  // Gefragte Facetten des Profils, dazu alles, was schon beantwortet ist
  const qs = questionsFor(profile, desc).filter(q => !q.derived);
  for (const f of vocab.facets) {
    if (!f.derivable && !qs.some(q => q.facet.id === f.id) && own[f.id] != null && !(Array.isArray(own[f.id]) && !own[f.id].length)) qs.push({ facet: f, level: 'all' });
  }
  const rows = qs.map(({ facet: f, level }) => {
    let ctl;
    if (f.cardinality === 'multi') {
      const fixed = der[f.id] || [];
      ctl = conceptsOf(f.id).map(c => fixed.includes(c.id)
        ? chip(f, c, true, ' disabled data-fixed="1"')
        : chip(f, c, (desc[f.id] || []).includes(c.id))).join('') +
        // Hat die Facette einen eigenen „Kein …“-Begriff (z. B. Fehlerursache), ersetzt er das „Keine“
        (noneConceptOf(f.id) ? '' : `<button class="sc-chip" data-gd="${esc(f.id)}" data-gdv="" aria-pressed="${Array.isArray(own[f.id]) && !own[f.id].length}">${fixed.length ? 'Keine weiteren' : 'Keine'}</button>`);
    } else {
      const v = desc[f.id];
      ctl = topConcepts(f.id).map(c => chip(f, c, !!v && isIn(v, c.id))).join('');
      // Genauere Ebene, sobald ein Oberbegriff mit Unterbegriffen gewählt ist
      const top = v && topConcepts(f.id).find(c => isIn(v, c.id));
      const sub = top && (level === 'all' || v !== top.id) ? narrower(top.id) : [];
      if (sub.length) ctl += `<div class="gd-sub">${sub.map(c => chip(f, c, v === c.id)).join('')}</div>`;
    }
    const from = f.cardinality !== 'multi' && der[f.id] && !own[f.id] ? ' <small>aus den Daten</small>' : '';
    const name = f.perspective === 'against' ? `${vlabel(f.id)} · ${describeTeam(e.event_team === 'home' ? 'guest' : 'home')}` : vlabel(f.id);
    // Ohne Hover (iPad, iPhone): Erklärung des gewählten Begriffs unter der Frage
    const chosen = f.cardinality === 'multi' ? null : vocab.concepts.find(c => c.id === desc[f.id]);
    const touchDef = chosen && def(chosen) ? `<span class="gd-def"><strong>${esc(vlabel(chosen.id))}:</strong> ${title(chosen)}</span>` : '';
    return `<div class="gd-row"><span class="gd-name" ${tipOf(f, vlabel(f.id))}>${esc(name)}${from}</span><div class="gd-ctl">${ctl}</div>${touchDef}</div>`;
  }).join('');
  const raws = (vocab.profiles.find(p => p.id === profile).rawFields || []).filter(r => r !== 'shot_location').map(rid => {
    const r = vocab.rawFields.find(x => x.id === rid), v = (own.raw || {})[rid];
    return `<label class="gd-raw">${esc(vlabel(rid))} <input type="number" min="0" step="${r.type === 'integer' ? 1 : 0.5}" data-gd-raw="${esc(rid)}" value="${v ?? ''}" ${tipOf(r, vlabel(rid))}></label>`;
  }).join('');
  const derivedLine = `${esc(vlabel('strength'))}: ${esc(vlabel(der.strength))} · ${esc(vlabel('context'))}: ${esc(vlabel(der.context))}`;
  return `<div class="gdesc">
    <div class="gd-head"><strong>Tor beschreiben</strong>
      <div class="segbtns gd-profiles" role="group" aria-label="Profil">${PROFILES.map(p => `<button data-gd-profile="${p}" aria-pressed="${p === profile}" ${tipOf(vocab.profiles.find(x => x.id === p), `Profil ${vlabel(p)}`)}>${esc(vlabel(p))}</button>`).join('')}</div>
      ${reached ? `<span class="badge gd-badge">${esc(vlabel(reached))} erreicht</span>` : ''}</div>
    ${nav ? navHtml(id, profile) : ''}
    <span class="hint">${derivedLine} (aus den Daten). ${status}</span>
    ${rows}
    ${raws ? `<div class="gd-raws">${raws}</div>` : ''}
    ${Object.keys(own).length ? '<button class="btn small quiet" data-gd-clear>Beschreibung löschen</button>' : ''}
    <span class="hint">Begriffe aus dem <a href="https://jarse32.github.io/Open-Floorball-Vocabulary/?lang=de" target="_blank" rel="noopener">Open Floorball Vocabulary</a> ${esc(vocab.version)}. Fährst du mit der Maus über einen Begriff oder eine Frage, siehst du die Definition.</span>
  </div>`;
}

// Navigation durch die Tore: voriges/nächstes Tor und nächstes noch offenes (Taste G)
function navHtml(id, profile) {
  const n = goalNav(id, profile);
  return `<div class="gd-nav">
    <button class="btn small ghost" data-gd-nav="${n.prev ? n.prev.event_id : ''}" ${n.prev ? '' : 'disabled'} aria-label="Voriges Tor">‹</button>
    <span>Tor ${n.index + 1} von ${n.total} · ${n.open ? `${n.open} noch offen für ${esc(vlabel(profile))}` : `alle für ${esc(vlabel(profile))} beschrieben ✓`}</span>
    <button class="btn small ghost" data-gd-nav="${n.next ? n.next.event_id : ''}" ${n.next ? '' : 'disabled'} aria-label="Nächstes Tor">›</button>
    ${n.open ? '<button class="btn small" data-gd-nav="open" data-kbd="G">Nächstes offenes Tor</button>' : ''}
  </div>`;
}

// Aufstellung bei einem Tor: Feldspieler beider Teams zum Antippen, Schütze und Vorlage fest
// Schussort eines Tors: verknüpfter Torschuss (Ergebnis „Tor“) oder Knopf, der ihn anlegt
function shotGoalHtml(e, t) {
  if (t == null || !positionableGoals().some(g => g.event_id === e.event_id)) return '';
  const shot = shotForGoal(e), m = shot && shot.loc ? shotMetrics(shot.loc) : null;
  const text = m ? `Schussort: ${fmtNum(m.distance)} m, ${fmtNum(m.angle)}°` : shot ? 'Schussort: noch nicht gesetzt' : 'Schussort: noch kein Torschuss getaggt';
  return `<div class="row shot-goal"><span class="hint">${esc(text)}</span>
    <button class="btn small ghost" data-act="shotgoal" data-id="${e.event_id}">${shot ? 'Schuss in der Tag-Leiste zeigen' : 'Schussort setzen'}</button></div>`;
}

function lineupHtml(e) {
  const names = teamNames(), lineup = lineupOf(e), forced = forcedPlayers(e), base = state.kleinfeld ? 3 : 5;
  const rows = ['home', 'guest'].map(side => {
    const chips = fieldPlayers(side).map(p => {
      const nr = p.trikot_number, on = lineup[side].includes(nr), fixed = forced[side].includes(nr);
      return `<button class="chip" data-lineup="${side}:${nr}" aria-pressed="${on}" ${fixed ? 'disabled title="Schütze oder Vorlage, immer auf dem Feld"' : `title="${esc(personLabel(side, nr))}"`}>${nr}</button>`;
    }).join('');
    const n = lineup[side].length;
    return `<div class="lineup-row"><span class="lr-team">${esc(names[side])} <small class="${n > base + 1 ? 'warn' : ''}">${n} von ${base}</small></span><div class="te-ctl">${chips || '<span class="te-info">Kein Kader</span>'}</div></div>`;
  }).join('');
  const tooMany = ['home', 'guest'].some(side => lineup[side].length > base + 1);
  return `<div class="lineup"><span class="hint">Auf dem Feld (für Plus/Minus). Schütze und Vorlage sind fest markiert.</span>${rows}
    ${tooMany ? `<span class="hint warn">Mehr als ${base + 1} Feldspieler ausgewählt.</span>` : ''}</div>`;
}

// ===== Schuss-Modul: Shot Map und Trefferquote =====
// Alle Schüsse auf ein Feld normiert: Heim greift rechts an, Gast links (unabhängig von der Kamera)
function shotMapHtml(scope, names) {
  const all = shotRecords().filter(r => r.team && (scope === 'all' || r.period === scope));
  const placed = all.filter(r => r.x_m != null);
  const cov = goalCoverage(scope);
  if (!all.length && !cov.home[1] && !cov.guest[1]) return '';
  const inner = placed.map(r => {
    const f = shotToField({ x: r.x_m, y: r.y_m }, r.team === 'home');
    return shotMark(f.fx, f.fy, r.result, { r: 0.4, title: `${r.team_name} · ${r.game_time ? `${r.period_label} ${r.game_time}` : fmt(r.video_time_s)} · ${RESULT_TEXT[r.result] || 'ohne Ergebnis'} · ${fmtNum(r.distance_m)} m, ${fmtNum(r.angle_deg)}°` });
  }).join('');
  const b = shotBuckets(placed);
  const q = x => (x.shots ? `${x.goals} von ${x.shots} (${Math.round(x.goals / x.shots * 100)} %)` : '–');
  const table = (title, bins, unit, rows) => `
    <table class="stats shotq"><thead><tr><th>${esc(title)}</th><th>${esc(names.home)}</th><th>${esc(names.guest)}</th><th>Gesamt</th></tr></thead>
    <tbody>${bins.map((bin, i) => `<tr><th scope="row">${esc(binLabel(bin, unit))}</th><td>${q(rows[i].home)}</td><td>${q(rows[i].guest)}</td><td>${q(rows[i].all)}</td></tr>`).join('')}</tbody></table>`;
  const missing = all.length - placed.length;
  const covText = ['home', 'guest'].map(t => `${esc(names[t])} ${cov[t][0]} von ${cov[t][1]}`).join(' · ');
  return `
    <h3 class="pm-title">Schüsse mit Position</h3>
    ${rinkSvg({ inner, labels: { left: `← ${names.guest}`, right: `${names.home} →` }, cls: 'shotmap', title: 'Shot Map: Schüsse beider Teams' })}
    ${shotLegend()}
    <p class="note">${placed.length} von ${all.length} getaggten Schüssen mit Position${missing ? ` (${missing} ohne)` : ''}. Tore mit Schussposition: ${covText}. Tore kommen nur in die Karte, wenn sie als Torschuss mit Ergebnis „Tor“ getaggt sind.</p>
    ${placed.length ? table('Distanz', DISTANCE_BINS, 'm', b.distance) + table('Winkel', ANGLE_BINS, '°', b.angle) : ''}
    ${placed.length ? '<p class="note">Trefferquote = Tore je Schuss mit Position (Tor, aufs Tor, daneben, geblockt). Distanz bis zur Mitte der Torlinie, Winkel zwischen den Pfosten.</p>' : ''}`;
}

function plusMinusHtml(scope, names) {
  const st = computeStats(scope);
  if (!st.pmGoals) return '';
  const note = `<p class="note ${st.pmCovered < st.pmGoals ? 'warn' : ''}">Aufstellung bei ${st.pmCovered} von ${st.pmGoals} zählenden Toren erfasst. Eintragen in der Ereignisliste beim jeweiligen Tor.</p>`;
  const table = side => {
    const list = st.plusMinus[side];
    if (!list.length) return '';
    return `<table class="stats pm"><thead><tr><th>${esc(names[side])}</th><th>+</th><th>−</th><th>±</th></tr></thead><tbody>${
      list.map(x => `<tr><th scope="row">${esc(personLabel(side, x.nr))}</th><td>${x.plus}</td><td>${x.minus}</td><td><strong>${signed(x.net)}</strong></td></tr>`).join('')}</tbody></table>`;
  };
  return `<h3 class="pm-title">Plus/Minus</h3>${note}<div class="pm-grid">${table('home')}${table('guest')}</div>`;
}

// ===== Veröffentlichen =====
const dateTime = iso => (iso ? new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

// Offene Vorschläge anderer, nur für die Person mit dem Schlüssel
function proposalsHtml(list) {
  if (!list || !list.length) return '';
  const MAX = 8;
  const item = pr => {
    const lines = pr.changes.slice(0, MAX).map(c => `<li>${esc(describeChange(c))}</li>`).join('');
    const more = pr.changes.length > MAX ? `<li class="note">und ${pr.changes.length - MAX} weitere</li>` : '';
    return `<li class="pub-proposal"><div><strong>Vorschlag vom ${esc(dateTime(pr.created))}</strong> · ${pr.changes.length} ${pr.changes.length === 1 ? 'Änderung' : 'Änderungen'}</div>
      <ul>${lines}${more}</ul>
      <div class="row"><button class="btn small" data-pub="accept" data-p="${esc(pr.id)}">Übernehmen</button>
      <button class="btn small ghost" data-pub="reject" data-p="${esc(pr.id)}">Verwerfen</button></div></li>`;
  };
  return `<div class="pub-offer"><strong>${list.length === 1 ? 'Ein Änderungsvorschlag' : `${list.length} Änderungsvorschläge`} von anderen</strong>
    <p class="note">Zeiten sind Videozeiten. Übernommen wird auf den neuesten Stand, Ergänzungen anderer bleiben erhalten.</p>
    <ul class="pub-proposals">${list.map(item).join('')}</ul></div>`;
}

// Wem der veröffentlichte Sync gehört und (für Berechtigte) Auswahl zum Ändern
function ownerHtml(a, hasToken) {
  if (!a) return '';
  const o = a.owner;
  const text = !o ? 'Bearbeiten kann nur, wer den Bearbeitungsschlüssel hat.'
    : o.type === 'team' ? `Gehört dem Team „${esc(o.name)}“. Alle Mitglieder können ihn bearbeiten, auch ohne Schlüssel.`
    : o.mine ? 'Gehört deinem Account. Du kannst ihn auf jedem Gerät bearbeiten, auf dem du angemeldet bist.'
    : 'Gehört einem anderen Account.';
  let control = '';
  if (a.can_assign && a.logged_in) {
    const cur = !o ? 'none' : o.type === 'team' ? String(o.id) : o.mine ? 'me' : '';
    const opts = [['none', 'nur Bearbeitungsschlüssel'], ['me', 'mein Account'], ...(a.teams || []).map(t => [String(t.id), `Team „${t.name}“`])];
    if (cur === '') opts.unshift(['', 'anderer Account']);
    if (o && o.type === 'team' && !opts.some(([v]) => v === cur)) opts.push([cur, `Team „${o.name}“`]);
    control = `<label class="pub-owner-pick">Gehört <select data-pub-assign>${opts.map(([v, l]) =>
      `<option value="${esc(v)}" ${v === cur ? 'selected' : ''} ${v === '' ? 'disabled' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  } else if (hasToken && !a.logged_in) {
    control = '<button class="addanchor" data-pub="login">Anmelden, um ihn deinem Account oder Team zu geben</button>';
  }
  return `<div class="pub-owner"><p class="note">${text}</p>${control}</div>`;
}

function renderPublish() {
  const el = $('#publishPanel');
  if (!el) return;
  if (!state.videoId) { el.innerHTML = '<p class="note">Zum Veröffentlichen braucht das Spiel ein Video.</p>'; return; }
  const p = ui.published, token = getToken(state.videoId), src = state.syncSource;
  const synced = Object.values(state.periods).some(x => x && x.start != null) || Object.keys(state.placed).length > 0;
  const edited = src ? src.edited : true;
  const parts = [];
  if (p && ui.publishOffer) {
    parts.push(`<div class="pub-offer">Es gibt eine veröffentlichte Version ${p.latest} vom ${esc(dateTime(p.updated))}${src ? ', die neuer ist als dein Stand' : ''}.
      <button class="btn small" data-pub="adopt">Übernehmen</button> <span class="note">ersetzt deinen Sync, deine Tags bleiben.</span></div>`);
  }
  if (!p) {
    parts.push(`<p>Noch nicht veröffentlicht. Veröffentliche deinen Sync, damit alle, die dieses Spiel öffnen, ihn direkt nutzen können.</p>
      <div class="export-actions"><button class="btn" data-pub="publish" ${synced ? '' : 'disabled'}>Sync veröffentlichen</button></div>
      ${synced ? '' : '<p class="note">Setz zuerst mindestens einen Anpfiff.</p>'}`);
  } else if (canEditPublished(state.videoId, ui.pubAccess)) {
    parts.push(`<p>Veröffentlicht · Version ${p.latest} vom ${esc(dateTime(p.updated))}. ${edited ? 'Du hast Änderungen, die noch nicht veröffentlicht sind.' : 'Dein Stand entspricht der veröffentlichten Version.'}</p>
      <div class="export-actions"><button class="btn" data-pub="publish" ${edited ? '' : 'disabled'}>Änderungen veröffentlichen</button>
      ${token ? '<button class="btn ghost" data-pub="copykey">Bearbeitungsschlüssel kopieren</button>' : ''}</div>`);
    parts.push(ownerHtml(ui.pubAccess, !!token));
    parts.push(proposalsHtml(ui.proposals));
  } else {
    // Ohne Schlüssel: Ergänzungen gehen sofort live, Änderungen an schon Gesetztem als Vorschlag
    parts.push(`<p>Für dieses Video gibt es einen veröffentlichten Sync (Version ${p.latest} vom ${esc(dateTime(p.updated))}). ${edited ? 'Dein Stand weicht davon ab.' : 'Dein Stand entspricht der veröffentlichten Version.'}</p>
      <div class="export-actions"><button class="btn" data-pub="publish" ${edited ? '' : 'disabled'}>Beitragen</button></div>
      <p class="note">Was bisher fehlt, zum Beispiel neu gesetzte Ereignisse, ein Drittelende oder der Beginn einer Überzahl, wird sofort Teil des veröffentlichten Syncs. Änderungen an schon Gesetztem gehen als Vorschlag an alle, die den Sync bearbeiten dürfen.</p>
      <details class="pub-keybox"><summary>Ich habe den Bearbeitungsschlüssel</summary>
      <form class="idform pub-key"><input name="key" type="text" placeholder="Bearbeitungsschlüssel einfügen" autocomplete="off" aria-label="Bearbeitungsschlüssel">
      <button class="btn ghost" type="submit">Schlüssel übernehmen</button></form></details>`);
  }
  if (p) {
    const list = ui.pubVersions;
    parts.push(list == null
      ? '<button class="addanchor" data-pub="versions">Ältere Versionen anzeigen</button>'
      : `<ul class="pub-versions">${list.map(v => `<li>Version ${v.version} · ${esc(dateTime(v.created))} · ${v.periods} Abschnitt(e), ${v.events} Ereignisse
          <button class="btn small ghost" data-pub="loadversion" data-v="${v.version}">Laden</button></li>`).join('')}</ul>`);
  }
  // Eigene Analyse vorhanden: deutlich sagen, dass sie hier nicht mitgeht, und den Weg dafür zeigen
  const ownAnalysis = (state.tags || []).length > 0 || Object.keys(state.lineups || {}).length > 0 || Object.keys(state.goalDesc || {}).length > 0;
  if (ownAnalysis) {
    parts.push(`<div class="pub-offer">Tags, Aufstellungen und Torbeschreibungen werden nicht veröffentlicht. Zum Weitergeben schickst du den Teilen-Link.
      <button class="btn small" data-pub="share">Link teilen</button></div>`);
  }
  parts.push('<p class="note">Veröffentlicht werden nur Drittelgrenzen und Positionen der Saisonmanager-Ereignisse, keine Tags und keine Namen.</p>');
  el.innerHTML = parts.join('');
}
