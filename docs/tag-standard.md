# FloorTag-Standard für Tags (Version 1)

Gemeinsamer Katalog, damit Analysen über Teams, Vereine und Spiele hinweg vergleichbar sind. Eigene Codes kommen später dazu, ersetzen den Standard aber nicht. Umsetzung: `web/js/tags.js`.

## Tag-Panels

Welche Codes die Tag-Leiste zeigt, wählt man oben in der Leiste: „Nur Schüsse“ (nur die Schuss-Leiste unter dem Video), „Alle“ (Standard) oder „Eigene Auswahl“ (Haken je Code). Das ist eine Vorliebe des Browsers (`floortag:tag-panel`), keine Analysedaten: Sie steht weder im Spielstand noch im Teilen-Link oder in der Tag-Datei. Die Tasten 1–9 bleiben gleich, auch für ausgeblendete Codes. Logik in `web/js/tags.js` (`panelCodes`, `normalizePanel`, `togglePanelKey`). Benannte Panels und Kataloge pro Verein kommen mit eigenen Codes.

## Grundsätze

- **Jede Szene wird genau einmal getaggt, aus Sicht des handelnden Teams.** Die Gegenperspektive erzeugt FloorTag im Export automatisch, z. B. aus „Torschuss aufs Tor“ von Team A das „Save“ von Team B. So entstehen keine widersprüchlichen Doppelungen.
- **Tags hängen an der Videozeit**, weil man sie im Video beobachtet. Abschnitt und Spielzeit werden im Export aus dem Sync berechnet, sofern die Drittelgrenzen gesetzt sind.
- **Feste Schlüssel** (`key`) bleiben über alle Versionen gleich. Texte dürfen sich ändern, Schlüssel nicht.
- **Tags gehören zur Analyse-Ebene**, nicht zum Sync. Sie werden getrennt gespeichert (`localStorage` und Tag-Datei `floortag-tags`) und sind später pro Person oder Verein sichtbar. Tags mit Spielerbezug sind Leistungsbewertungen und standardmäßig nur vereinsintern.

## Codes

| Schlüssel | Code | Team = | Ergebnis / Ort | Art | Gegenperspektive |
|---|---|---|---|---|---|
| `shot` | Torschuss | schießendes Team | aufs Tor · daneben · geblockt · Tor; optional Schussort (siehe Schuss-Modul) | Moment | aufs Tor → Save, geblockt → Block |
| `penalty_shot` | Penalty | schießendes Team | verwandelt · nicht verwandelt | Moment | nicht verwandelt → Penalty gehalten |
| `faceoff` | Bully | Gewinner (aus dem Ergebnis) | Heim gewinnt · Gast gewinnt · unentschieden; Ort: Mittellinie · Hälfte Heim · Hälfte Gast | Moment | Bully verloren |
| `free_hit` | Freischlag | ausführendes Team (mit Ball), ohne Spieler | Ecke (Angriffsecke) · außen (seitlich in der Angriffshälfte) · Mitte (Mittelzone) · eigene Hälfte | Moment | Freischlagabwehr (gegen den Ball) |
| `turnover` | Ballgewinn | gewinnendes Team | – | Moment | Ballverlust |
| `counter` | Konter | konterndes Team | – | Zeitpunkt + Dauer (Standard 10 s) | Konterabwehr |
| `empty_net` | Torhüter raus | Team ohne Torhüter | – | Phase (Start/Ende) | – |
| `special` | Besonderes Ereignis | optional | Kommentar (optional) | Moment | – |
| `goalie` | Torhüter | Team des Torhüters | Spieler = Torhüter | ab dieser Szene (kein Clip) | – |

## Open Floorball Vocabulary

FloorTag nutzt die Begriffe des [Open Floorball Vocabulary](https://github.com/jarse32/Open-Floorball-Vocabulary), wo es passt. Eingebunden ist eine feste Release-Version als Kopie in `web/vocab/` (aktuell 0.3.0), aktualisiert mit `npm run vocab -- v0.3.1`; zur Laufzeit wird nichts von GitHub geladen. Im Export steht der Begriff als Label „Vokabular“ am Clip des handelnden Teams, die Tag-Datei nennt die Version (`vocabulary`).

| Schlüssel | Begriff im Vokabular |
|---|---|
| `free_hit` | `fb:setpiece.free_hit` (Freischlag) |
| `faceoff` | `fb:setpiece.faceoff` |
| `penalty_shot` | `fb:setpiece.penalty_shot`, im Penaltyschießen `fb:setpiece.shootout` |
| `counter` | `fb:origin.transition` |
| `empty_net` | `fb:tag.own_net_empty`; die Spielstärke (z. B. `fb:strength.pp.6v5`) ergibt sich aus der Zählung |
| `shot` | noch keiner: Torschüsse werden Kern des geplanten Schuss-Moduls im Vokabular. Der Schussort lässt sich schon in das Rohfeld `shot_location` umrechnen, die Spielstärke steht als `fb:strength.*` im Schuss-Export (siehe unten) |
| `turnover`, `special`, `goalie` | keiner |

### Tor beschreiben

Zusätzlich lässt sich jedes Tor (ohne Penaltyschießen) direkt über die Facetten des Vokabulars beschreiben, in der Ereignisliste im Modus Analyse (`web/js/goaldesc.js`). Das Profil (Basis · Erweitert · Detail) bestimmt, welche Facetten in welcher Tiefe gefragt sind. Spielstärke und Spielkontext leitet FloorTag ab, bei Penaltytoren auch Entstehung, Standard und Vorlage, dazu die Zusatzmerkmale „Ins leere Tor“, „Eigenes Tor leer“ und „Eigentor“. Ein Profil ist für ein Tor erreicht, wenn alle seine Fragen beantwortet sind, bei Tiefe „alle Ebenen“ mit dem genauesten Begriff; die Rohfelder zählen dabei nicht mit. Die Abschlussposition (`shot_location`) kommt aus dem Schuss-Modul, wenn das Tor als Torschuss mit Ergebnis „Tor“ und Schussort getaggt ist, und steht bisher nur im Schuss-Export, nicht in der Torbeschreibung. Für ein Spiel zählt das schwächste Tor. Gespeichert wird die Beschreibung auf der Tag-Ebene (`goal_descriptions` in der Tag-Datei), im Export stehen die Facetten als Labels und alle Begriffe unter „Vokabular“.

Gleichwertige Ausgänge sind bewusst zusammengefasst: verschossen und gehalten beim Penalty, aufs Tor beim Schuss und Save beim Gegner, geblockt beim Schuss und Block beim Gegner.

### Bully und Vorteil

Den Vorteil leitet FloorTag aus dem Regelwerk ab:

- **Mittellinie:** Die Gastmannschaft setzt zuerst und hat den Vorteil.
- **Hälfte eines Teams:** Das Team, dem die Hälfte gehört, wählt die Seite und hat den Vorteil.

Im Export stehen „Vorteil“ und „Mit Vorteil gewonnen: ja/nein“, dazu die Rückennummern beider beteiligten Spieler („Spieler BAL“, „Spieler TVEH“).

### Torhüter

Ein Torhüter-Tag legt fest, wer ab dieser Szene im Tor steht, z. B. nach einem Wechsel. Ohne Tag gilt der einzige Torhüter laut Kader. Saves und gehaltene Penaltys tragen im Export das Label „Torhüter“. „Torhüter raus“ fließt in die Spielstärke ein: Ein Team ohne Torhüter hat einen Feldspieler mehr (6 gegen 5, mit Strafen auch 6 gegen 4). Nimmt ein Team in Unterzahl den Torhüter raus, ist die Stärke ausgeglichen.

Tore werden dabei unterschieden: Trifft das Team **ohne** Torhüter (6. Feldspieler), trägt das Tor „6:5 ohne Torhüter“ und zählt in der Statistik unter „davon mit 6. Feldspieler“. Trifft der Gegner ins leere Tor, heißt es „leeres Tor“ und zählt nicht gegen den Torhüter. Getaggt wird in beiden Fällen dieselbe Phase „Torhüter raus“ beim Team, das den Torhüter herausnimmt.

### Penaltyschießen

Im Modus Penaltyschießen wechselt das Team automatisch ab. Das Team des ersten Versuchs wählt man über „Neue Tags für“. Der Stand wird mitgezählt. Die Tags tragen das Label „Penaltyschießen: ja“. Der Saisonmanager liefert davon meist nur den entscheidenden Treffer.

## Schuss-Modul: Schussort, Distanz und Winkel

Vorstufe für ein eigenes Expected-Goals-Modell (xG). Umsetzung: `web/js/shotgeo.js` (Geometrie, ohne DOM), `web/js/shots.js` (Datensätze und Export), `web/js/shotview.js` (Spielfeld als SVG).

**Erfassen** (Modus Analyse): In der Schuss-Leiste direkt unter dem Video liegt ein maßstabsgetreues Spielfeld (40 × 20 m), so gezeigt, wie die Kamera es sieht; daneben stehen Ergebnis, Team und Schütze des gewählten Schusses. Ein Tipp legt einen Torschuss an der aktuellen Videozeit an; das Team ist das, das auf dieser Hälfte angreift. Danach Ergebnis mit Q (aufs Tor), W (daneben), E (geblockt) oder R (Tor), Schütze per Rückennummer im Nachtrag. Ein gewählter Schuss ohne Position (z. B. über „Torschuss · aufs Tor“ angelegt) bekommt mit dem Tipp seine Position. Den Punkt eines gewählten Schusses kann man ziehen. Bei Toren aus dem Saisonmanager legt „Schussort setzen“ in der Torzeile den Schuss mit Ergebnis „Tor“ und dem Torschützen an. Fehlen mehrere, legt „Als Torschüsse anlegen“ in der Schuss-Leiste alle Tor-Schüsse auf einmal an (an der Videozeit des Tors, mit Torschütze, ohne Position; Rückgängig in der Meldung), dann bleibt nur noch der Ort zu setzen. Penalty- und Eigentore bekommen keinen Schuss.

**Seitenwechsel:** Pro Abschnitt gilt eine Angriffsrichtung („Heim greift nach rechts an“). Ohne Angabe wechselt sie jedes Drittel, beginnend mit rechts; „Seiten tauschen“ stellt sie für einen Abschnitt um, die übrigen folgen abwechselnd. Gespeichert beim Sync-Stand dieses Browsers (`shotDir`), nicht veröffentlicht. Beim Tauschen wechseln die Schüsse dieses Abschnitts das Team, die Punkte bleiben (geschossen wird fast immer in der Angriffshälfte). Ändert man das Team eines Schusses von Hand, bleibt der Punkt auf dem Feld.

**Koordinaten** (Meter, auf das Angriffstor normiert): Ursprung = Mitte der Torlinie, `x` = Abstand ins Feld, `y` = seitlicher Versatz, positiv rechts in Angriffsrichtung. Torlinie 3,5 m vor der Bande, Pfosten bei (0, −0,8) und (0, +0,8). Gespeichert am Tag als `loc: { x, y }`, auf 0,1 m gerundet. Umrechnung ins Rohfeld `shot_location` des Vokabulars: x = 36,5 − x, y = 10 + y.

**Berechnet:** Distanz = Abstand zur Mitte der Torlinie. Winkel = Öffnungswinkel zwischen Schütze→Pfosten 1 und Schütze→Pfosten 2, auf oder hinter der Torlinie (x ≤ 0) 0. Spielstärke wie bei Toren aus Strafen und „Torhüter raus“, Abschnitt und Spielzeit aus dem Sync. Ein Schuss mit Ergebnis „Tor“ gehört zum nächsten Saisonmanager-Tor desselben Teams innerhalb von 20 s; gezählt werden Tore in der Statistik weiter nur aus dem Saisonmanager.

**Anzeige** (Reiter „Statistik“): Shot Map (Heim greift rechts an, Gast links; Tor gefüllt mit Rand, aufs Tor gefüllt, daneben hohl, geblockt als Kreuz) und Trefferquote nach Distanz (0–4, 4–7, 7–10, 10–14, ab 14 m) und Winkel (0–5, 5–10, 10–20, 20–40, ab 40°), dazu wie viele Tore eine Schussposition haben.

**Export** („Videoanalyse und Schnitt“ → „Schüsse mit Position“): CSV (Komma, Dezimalpunkt, UTF-8) und JSON (`format: floortag-shots`, `schema_version: 1`, Koordinatensystem, Feldbeschreibung Deutsch und Englisch). Eine Zeile pro Schuss:

| Feld | Bedeutung |
|---|---|
| `game_id`, `video_id`, `shot_id` | Spiel, Video, Tag |
| `team`, `team_name`, `opponent_name` | home/guest und Kurznamen |
| `period`, `period_label`, `game_time_s`, `game_time`, `video_time_s` | abgeleitet aus dem Sync |
| `shooter_id`, `shooter_number`, `shooter_name` | je nach Datenschutz-Variante |
| `result`, `is_goal`, `on_target` | goal/on/off/blocked, 1/0 |
| `x_m`, `y_m`, `distance_m`, `angle_deg`, `distance_x_angle` | Position und berechnete Werte |
| `shot_location_x`, `shot_location_y` | Rohfeld des Vokabulars |
| `strength`, `strength_own`, `strength_opp`, `strength_vocab` | z. B. 5v4, `fb:strength.pp.5v4` |
| `situation`, `extra_attacker`, `opponent_net_empty` | even, pp, sh (nach Strafen), ea (eigener Torhüter raus, z. B. 6v5), en (Gegner ohne Torhüter) |
| `goal_event_id`, `score_after`, `game_time_goal` | zugeordnetes Saisonmanager-Tor |
| `features_source`, `features` bzw. `feature_<Name>` | Herkunft der Merkmale (`goal_description` oder `shot`) und die Merkmale selbst |

Schema-Regel: Neue Felder kommen ohne neue Schema-Version dazu, Leser ignorieren Unbekanntes; die Version steigt nur, wenn sich Name oder Bedeutung eines Felds ändert. Spätere Merkmale stehen am Tag unter `attrs` (Zusammenführen, Teilen-Link, Tag-Datei und Sicherung reichen sie schon durch), im Export unter `features` bzw. als Spalten `feature_<Name>`. Die Namen sind die Facetten der Torbeschreibung: `origin`, `setpiece`, `turnover`, `turnover_action`, `pass`, `shot` (Schusstechnik, `fb:shot.*`), `finish` (Abschlusssituation, z. B. Direktabnahme `fb:finish.one_timer`, Nachschuss `fb:finish.rebound`), `zone`, `pressure`, `tag`; dazu später `hand` (Vorhand/Rückhand) und `blockers` (Anzahl Blocker in der Schusslinie). Listen stehen in der CSV mit `|` getrennt, eine leere Liste als `none`.

**Torbeschreibung und Schüsse:** Ein Tor wird nur einmal beschrieben, an der Torbeschreibung (`state.goalDesc`). Ein Tor-Schuss, der zu einem Saisonmanager-Tor gehört, liest seine Merkmale von dort (`goalFeatures` in `shots.js`, Rohfelder als `raw_<Name>`, ohne `shot_location`), `features_source` ist dann `goal_description`; Angaben am Schuss selbst (`attrs`) gelten nur, wo die Beschreibung nichts sagt. Im Nachtrag des Tor-Schusses führt „Tor beschreiben“ zur Beschreibung, in der Torzeile „Schuss in der Tag-Leiste zeigen“ zurück zum Schuss. **Vorsicht beim xG-Modell:** Solange nur Tore beschrieben sind, sagt ein Merkmal fast sicher „Tor“ voraus. Der JSON-Export nennt deshalb unter `feature_coverage` je Merkmal, wie viele Tore und Nicht-Tore es tragen, und markiert `only_goals`; solche Merkmale gehören nicht ins Training, bis auch Schüsse ohne Tor sie haben.

**Datenschutz:** Schüsse sind Spielern zuordenbar. Der Export bietet drei Varianten: Name und Rückennummer (Jugendspieler immer nur mit Nummer), Pseudonym (HMAC-SHA-256 der `player_id` mit einem zufälligen Schlüssel, der nur im Browser liegt, `floortag:pseudo-key`; über Spiele hinweg gleich, ohne Nummer und Name) oder ohne Spieler. Pseudonym ist nicht anonym: Über Spiel und Zeit lassen sich Torschützen im Saisonmanager nachschlagen.

**Vorschläge für das Vokabular** (gibt es dort noch nicht, FloorTag erfindet keine IDs): Facette Schussergebnis (`fb:shot_result.goal`, `.saved`, `.missed`, `.blocked`), Facette Schusshand (`fb:hand.forehand`, `fb:hand.backhand`), Rohfelder `shot_distance_m`, `shot_angle_deg` und `blockers` (Ganzzahl), dazu eine Festlegung, wie sich die Abschlusszone (`fb:zone.*`) aus `shot_location` berechnet.

## Aus dem Saisonmanager (nicht taggen)

Tor, Strafe, Auszeit und die Drittel kommen aus dem Saisonmanager. Über- und Unterzahl berechnet FloorTag aus den Strafen. Tore zählen in Auswertungen als „Torschuss: Tor“.

## Statistik

Die Ansicht „Statistik“ wertet Tags und Saisonmanager-Daten je Team und Abschnitt aus. Die Fangquote erscheint nur, wenn die Schüsse des Gegners für alle gewählten Abschnitte als „vollständig erfasst“ abgehakt sind. Die Haken gehören zur Tag-Ebene und stehen in der Tag-Datei (`complete`). Festlegungen nach Eishockey-Vorbild: Penaltytore und Eigentore sind keine Torschüsse, Tore ins leere Tor und Penaltytore zählen nicht gegen den Torhüter, Überzahl und Unterzahl ergeben sich aus den Strafen.

## Aufstellung bei Toren und Plus/Minus

Bei jedem Tor aus dem Saisonmanager lassen sich die Feldspieler beider Teams eintragen, die auf dem Feld standen. Schütze und Vorlage sind automatisch dabei, Torhüter bekommen kein Plus/Minus. Es zählen Tore bei gleicher Stärke, Unterzahltore und Tore ins leere Tor (+1 für das erzielende Team, −1 für den Gegner). Überzahltore, Penaltytore und das Penaltyschießen zählen nicht. Ein Tor gilt als erfasst, wenn für beide Teams Spieler ausgewählt sind. Die Statistik zeigt, bei wie vielen zählenden Toren das der Fall ist. Aufstellungen gehören zur Tag-Ebene (`lineups` in der Tag-Datei), Tor-Clips tragen sie als Label „Auf dem Feld <Team>“.

## Teilen

Tags lassen sich über einen Link teilen, der Sync und Tags im Teil hinter `#ft=` trägt. Er öffnet das Spiel nur zum Ansehen. Kommentare in Tags stehen mit im Link, Namen nicht. Jugendspieler erscheinen dort immer nur mit Rückennummer.

## Labels im Export

Team, Abschnitt, Spielzeit, Ergebnis, Ort, Spieler / Gegenspieler (bzw. „Spieler <Team>“ beim Bully), Vorteil, Mit Vorteil gewonnen, Penaltyschießen, Kommentar. In der Gegenperspektive tauschen „Spieler“ und „Gegenspieler“.

## Offen

- Schüsse über alle eigenen Spiele auf einmal exportieren (bisher pro Spiel; in Python lassen sich die Dateien zusammenfügen).
- Eigene Codes mit Farbe und Tastenkürzel, später als Katalog pro Verein.
