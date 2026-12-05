# FloorTag

Browserbasiertes Werkzeug, das Floorball-Spielvideos auf YouTube mit den offiziellen Spieldaten aus dem Saisonmanager (Floorball Deutschland) synchronisiert. Daraus entstehen springbare Szenen, YouTube-Kapitelmarken und später gemeinsam gepflegte Analyse-Tags.

Teil des Floorball-Dashboard-Ökosystems, geplante Adresse: `tag.floorballdashboard.app`. Nicht-kommerzielles Hobbyprojekt.

## Konventionen

- Code-Kommentare, UI-Texte und Commit-Nachrichten auf Deutsch.
- UI-Texte: Satzbau aktiv und konkret, Buttons sagen, was passiert („Jetzt setzen“, „Kapitel kopieren“). Typografische Anführungszeichen („ “) und Apostroph (’) in sichtbarem Text.
- Hell- und Dunkelmodus über CSS-Variablen auf `:root`, Dunkelwerte unter `@media (prefers-color-scheme: dark)`.
- Erst kurz den Ansatz erklären, dann umsetzen. Verbesserungsvorschläge und Alternativen gern proaktiv nennen.
- Datenschutz (DSGVO) ist bei jeder Funktion mitzudenken, siehe eigener Abschnitt.
- Fixtures und Testdaten enthalten nie echte Spielernamen. Das gilt auch für Trainer, Schiedsrichter und Beispiele in Kommentaren und Doku; neue Fixtures vor dem Einchecken anonymisieren.

## Aktueller Stand

Das Frontend liegt in `web/` (native ES-Module, kein Build-Schritt, Aufbau siehe `web/README.md`). Funktionsumfang wie der Prototyp aus Etappen 1 und 2: Saisonmanager-JSON per Drag-and-drop laden, YouTube-Video wird aus `live_stream_link` übernommen, Drittelgrenzen setzen, Ereignisse schätzen und feinjustieren, YouTube-Kapitel und Sync-JSON exportieren. Zwischenstand liegt in `localStorage`. Der ursprüngliche Single-File-Prototyp liegt unverändert in `prototype/` und wird nicht weiterentwickelt.

Start lokal nur über einen Server, nicht per Doppelklick (YouTube blockiert Einbettung von `file://`, Fehler 153). Der PHP-Server liefert Frontend und Proxy zusammen aus:

```bash
php -S localhost:8000 -t web   # im Repo-Wurzelverzeichnis
# dann http://localhost:8000/?spiel=58668
```

Tests ohne Abhängigkeiten und ohne echten Key: `npm test` (Sync-Logik, freie Anker, Kapitel, Sync-Datei, Analyse-Export, Überzahlphasen, Tags, Zeichnen, Zusammenführen, Sicherung; `node --test`) und `npm run test:proxy`. Änderungen an `sync.js`, `game.js` oder `chapters.js` immer mit `npm test` prüfen.

Testfall: Spiel 58668 (2. FBL Herren Nord/West, Baltic Storms – TV Eiche Horn Bremen, 5:4), Video `lfIFpRsE55I`. Die JSON liegt anonymisiert in `fixtures/spiel_58668.json`: Spieler heißen „Spieler Heim 7“ bzw. „Spieler Gast 12“ (Vorname „Spieler“, Nachname nach Team und Rückennummer), fortlaufende Fantasie-IDs ab 1001, Trainer und Schiedsrichter ebenfalls Platzhalter; Rückennummern, `youth`/`goalkeeper`/`captain` und Ereignisse sind echt.

Repo: öffentlich auf GitHub unter `jarse32/floortag`, Branch `main`, Quellcode unter MIT (Saisonmanager-Daten ausgenommen, siehe README).

## Etappenplan

0. Datenstruktur verstehen – erledigt.
1. Sync-Prototyp lokal – erledigt, wird getestet.
2. Kapitelmarken-Export – erledigt, wird getestet.
3. **In Arbeit:** Prototyp in sinnvolle Dateien aufteilen (erledigt), API-Proxy als PHP (erledigt, lokal getestet), Spiel per ID laden statt per Datei (erledigt). Online unter `https://tag.floorballdashboard.app` seit 17.10.2026.
4. Backend und gemeinsame Syncs: PocketBase (braucht einen eigenen Server, siehe Hosting), Accounts, ein gemeinsamer Sync pro Video mit Änderungshistorie, Deploy unter `tag.floorballdashboard.app`, geschlossene Beta mit wenigen Vereinen.
5. Analyse-Tags: Code-Panel mit Floorball-Taxonomie und Tastenkürzeln, auch Ereignisse, die nicht im Saisonmanager stehen (z. B. verschossene Penaltys, Save, Block, Konter), dazu Phasen mit Dauer (z. B. Überzahl/Unterzahl), eigene Layer pro Nutzer/Verein, Sichtbarkeit privat/Verein/öffentlich, Export über das bestehende Clip-Modell (Sportscode-XML, CSV, EDL).
6. Anschauen und Vernetzen: Filter, Playlists über mehrere Spiele (begonnen: Seite „Szenen“), Deeplinks auf Szenen, Button „Szenen ansehen“ in der Floorball-Dashboard-App.

## Saisonmanager-API

- Endpunkt: `https://saisonmanager.de/api/v2/games/{id}.json`, Header `X-Api-Key`.
- Der Key kommt aus der Umgebungsvariable `SM_KEY` oder aus `web/api/config.php` (gitignored, auf dem Server per `.htaccess` gesperrt). **Der Key darf nie im Browser, im Repo oder in Logs landen.** Abfragen laufen ausschließlich über den Proxy `web/api/game.php`.
- Bis zum eigenen FloorTag-Key wird übergangsweise der Key des Floorball Dashboard genutzt (mit dem Nutzer abgestimmt).
- Für FloorTag wurde bzw. wird ein eigener Key beantragt, getrennt vom Key der App.
- Ohne Echtzeit-Freigabe liefert die API Live-Daten mit zehn Minuten Verzögerung. Für FloorTag irrelevant, weil nur abgeschlossene Spiele verarbeitet werden.
- Daten abgeschlossener Spiele (`game_status: "match_record_closed"`, `ended: true`) ändern sich kaum, also großzügig cachen.
- Quellenangabe „Daten: Saisonmanager / Floorball Deutschland“ in der Oberfläche anzeigen.

### Relevante Felder der Spiel-JSON

- `live_stream_link`, `vod_link`: YouTube-Links, `vod_link` hat Vorrang, wenn vorhanden.
- Manchmal steht dort kein YouTube-Link (z. B. Twitch, Spiel 58959) oder ein falscher. `loadGame` wählt das Video deshalb so (`pickVideo` in `storage.js`): Teilen-Link bzw. `?video=` (auch ohne Szenenzeit), dann das von Hand gewählte Video (`floortag-video:<Spiel>`, gesetzt bei „Video laden“, Sync-Datei mit anderem Video und „Als eigenen Stand übernehmen“; gelöscht, wenn man wieder das Saisonmanager-Video lädt), dann YouTube-Link aus dem Saisonmanager – außer es gibt nur zu einem anderen Video eigene Arbeit (`hasOwnWork`: Drittel, Ereignisse, Anker, „nicht im Video“ oder Tags; übernommene Ligalängen zählen nicht) –, dann das zuletzt bearbeitete Video mit eigenem Stand (`ownVideos`), zuletzt das Video eines veröffentlichten Syncs zu diesem Spiel (`index.json`). „Öffnen“ in Übersicht, Spielplan und Szenen gibt `&video=` mit (`gameUrl` in `scenelink.js`).
- `events[]`: `event_id`, `event_type` (`goal`, `penalty`, `timeout`), `event_team` (`home`/`guest`), `period` (1–3, 4 = Verlängerung, 5 = Penaltyschießen), `time` (Spielzeit **innerhalb des Abschnitts**, Format `m:ss`), `sortkey` (`"2-05:53"`).
- Tore: `home_goals`/`guest_goals` (Stand nach dem Tor), `number` (Rückennummer Schütze), `assist` (Rückennummer Vorlage), `goal_type`/`goal_type_string`.
- Strafen: `number`, `penalty_type` (z. B. `penalty_2`), `penalty_type_string`, `penalty_reason_string`.
- Auszeiten haben eine eigene ID-Reihe (z. B. `9002`), nicht in die Nummerierung der übrigen Ereignisse einordnen.
- `players.home[]`/`players.guest[]`: Zuordnung über `trikot_number`; Felder `player_name`, `player_firstname`, `youth`, `goalkeeper`, `captain`.
- `period_titles[]`: Titel der Abschnitte und Pausen (`period` 1, 1.5, 2, …), `optional` für Verlängerung und Penaltyschießen.
- `result.overtime`: ob es eine Verlängerung gab.
- **Nicht enthalten:** die Drittellänge. Sie steht in den Ligadaten (`league_id` → `leagues/{id}.json`: `periods`, `period_length`, `overtime_length` in Minuten) und wird beim Laden automatisch übernommen (`web/js/leagueinfo.js`, im Browser einen Tag zwischengespeichert unter `floortag-league:<Liga>`). `state.lengthSource` merkt sich die Herkunft: `league` oder `manual`; von Hand eingestellte Längen werden nie überschrieben, im geteilten Link wird nichts übernommen. Ein Hinweis unter den Einstellungen nennt die Herkunft. Ligen mit zwei Halbzeiten bekommen die Länge, FloorTag rechnet aber weiter mit drei Dritteln (Hinweis).

## Modi der Oberfläche

- **Sync** (Standard): Saisonmanager-Ereignisse, Drittelgrenzen, freie Anker, Kapitel und Sync-Datei. Keine Tags.
- **Analyse:** zusätzlich Tag-Leiste, Tags, Statistik, Aufstellung bei Toren und der Export für Analyse und Schnitt.
- **Ansehen:** nur Video, Ereignisse, Tags und Statistik. Ein Klick spielt die Szene ab Vorlauf ab, nichts lässt sich verändern. Gedacht für Spielerinnen und Spieler, die Szenen eines Trainers ansehen.
- Sichtbarkeit über `data-modes="…"` im Markup und `body[data-mode]` im CSS. Die Wahl merkt sich der Browser (`floortag:mode`), `?modus=ansehen|sync|analyse` in der Adresse hat Vorrang.
- Auf breiten Bildschirmen (ab 961 px) scrollt die rechte Spalte für sich (`position: sticky`, eigene Scrollleiste); „N“ und Klicks auf der Zeitleiste scrollen nur die Liste (`showRow` in `main.js`), das Video bleibt im Bild.
- Tore in der Ereignisliste tragen Marken zur Spielsituation (Überzahl 5:4, Unterzahl 4:5, „6:5 ohne Torhüter“ für Tore des Teams mit 6. Feldspieler, leeres Tor für Tore ins leere Tor des Gegners, Penalty), berechnet wie in der Statistik (`goalSituations` in `stats.js`); im Export als Label „Spielsituation“ und in den YouTube-Kapiteln als Zusatz nach „·“ (z. B. „· Unterzahl 4:5“).
- **Startseite** (Ladebereich in `index.html`, solange kein Spiel geladen ist): drei Einstiege nach Ziel (Szenen ansehen → `szenen.html`, Spiel syncen → Eingabefeld und Modus Sync, Spiele finden → Übersicht), Spiel laden mit Beispielspiel 58668 und „Wo finde ich die Spiel-ID?“, die drei Ansichten, häufige Fragen; JSON-Import aufklappbar. Texte bei neuen Funktionen mitpflegen.
- **Anleitung** (`web/js/help.js`): „?“ in der Kopfzeile öffnet eine Anleitung je Modus mit „Zeigen“ (scrollt zur Stelle und hebt sie hervor). Beim ersten Spiel bzw. ersten Wechsel in einen Modus erscheint sie einmal automatisch (`floortag:intro-seen`). Texte bei neuen Funktionen mitpflegen.
- **Tastenkürzel** (`web/js/shortcuts.js`): „?“ bzw. ⌨ in der Kopfzeile öffnet ein Fenster mit allen Kürzeln der Ansicht (Spielansicht je Modus über `gameShortcuts`, Szenen-Seite mit Präsentieren über `SCENES_SHORTCUTS`). Knöpfe mit Kürzel tragen `data-kbd="J"`; die kleine Marke oben rechts kommt allein aus dem CSS und erscheint nur bei Maus und Tastatur (`hover: hover` und `pointer: fine`, nicht bei `.touch`). Neue Kürzel immer in beiden Stellen nachtragen.
- Klick auf ein Ereignis springt in Sync/Analyse zur Szene. War das Video vorher woanders, bietet die Zeile „Dort setzen“ (Ereignis an die vorherige Stelle) und „Zurück“ an. Ohne das ging die Position verloren, wenn man erst spulte und dann das Ereignis antippte.

## Übersicht

- Eigene Seite `web/uebersicht.html` (`js/overview.js`), erreichbar über „Übersicht“ in der Kopfzeile.
- **Deine Spiele:** alle Spiele mit Stand in diesem Browser, nach Stufen filterbar: 0 · Video, 1 · Sync (Fortschritt Ereignisse und Abschnitte), 2 · Tags (mit erreichtem Vokabular-Profil der Torbeschreibung, z. B. „2 · Tags (Basis)“; „Vollständig“ ist bewusst kein Profilname), 3 · Vollständig analysiert (Schüsse aller Drittel vollständig und Aufstellung bei allen zählenden Toren). Berechnung in `js/progress.js`, beim Speichern als `floortag-meta:<Spiel>:<Video>` abgelegt; ältere Stände werden beim Öffnen der Übersicht einmal über den Proxy nachberechnet.
- **Liga-Spielplan:** Buttons für alle Ligen von Floorball Deutschland der aktuellen Saison (Bundesligen, Pokal; `api/league.php?list=1` über `game_operations/1/leagues`, Cache 1 Tag), weitere Ligen per ID. Spielplan über `api/league.php?id=…` (kompakt mit Spieltag und Ligadaten, Cache 1 Stunde, gemeinsames Abrufbudget mit `game.php`), angezeigt **pro Spieltag** mit ‹ › bzw. Pfeiltasten und Auswahlliste; zuerst der letzte Spieltag mit Ergebnissen (`js/schedule.js`). `?liga=2449&spieltag=5` öffnet direkt. Ohne eigene Spiele öffnet die Übersicht gleich den Liga-Spielplan. Der Spielplan des Saisonmanagers enthält **keine Video-Links**.
- **Zuletzt gesynct** (dritter Reiter): die 50 neuesten veröffentlichten Syncs aus `index.json`, nach `updated` sortiert, mit „vor 3 Std.“ (`ago` in `format.js`), Spiel, Liga, Version, fertigen Abschnitten und Ereignissen; Filter Alle / Von anderen / Von dir („von dir“ = Bearbeitungsschlüssel in diesem Browser, wer veröffentlicht hat, speichert der Server nicht). Teams, Datum, Liga und Ergebnis stehen seit 25.11.2026 im Index (`game_info` in `sync.php` aus dem Cache von `game.php`); ältere Einträge ergänzt `?index=1` aus dem Cache, sonst lädt die Seite das Spiel über den Proxy nach.
- **Tore** (vierter Reiter, `?reiter=tore`): alle Tore aus allen eigenen Spielen ab Stufe 1, nach Spiel gruppiert (Logik in `js/goallist.js`: `goalRows`, `filterRows`, `nextOpenRow`). Filter Profil (gemeinsam mit `floortag:vocab-profile`), „Noch offen“/„Alle“, Team mit Tore/Gegentore. Klick auf ein Tor spielt die Szene ab Vorlauf im eigenen Player (YouTube-Zustimmung wie überall) und öffnet die Beschreibung (`goalDescHtml` aus `render.js` ohne Spiel-Navigation); „Nächstes offenes Tor“ (G) springt über Spiele hinweg, J/L ±5 s, R noch einmal, K/Leertaste Pause. Gespeichert wird sofort (`loadOwnGame` lädt den eigenen Stand mit `sharedView = false`, dann `saveTags`). Die gerade offene Zeile bleibt stehen, auch wenn sie fertig ist; der Team-Filter gilt trotzdem.
- **Alle Stände sichern / Sicherung einspielen** unter „Deine Spiele“, siehe „Zusammenführen“.
- Mit dem Backend (Etappe 4) kommen veröffentlichte Syncs anderer dazu; die Stufen-Logik bleibt.

## Szenen eines Teams (Beginn von Etappe 6)

- Eigene Seite `web/szenen.html` (`js/scenespage.js`, Logik in `js/scenes.js`), verlinkt in den Kopfzeilen. Liga und Team wählen (`?liga=2449&team=…&filter=goal,pp`; letzte Wahl unter `floortag:scenes`).
- **Nur gesyncte Szenen:** pro Spiel der eigene Stand aus diesem Browser (mit Tags), sonst der veröffentlichte Sync (ohne Tags). `loadGameState` lädt ein Spiel nach dem anderen in den globalen Zustand (Einstellungen auf Standard, Ligalängen, `sharedView = true`, damit nichts gespeichert wird), `collectScenes` wertet `buildClips` aus. Clips tragen dafür `side` (und bei Tags `label`).
- Kategorien aus Sicht des Teams (`classify`): Tore/Gegentore, Überzahlspiel, Überzahltore, Gegentore in Überzahl, Unterzahlspiel, Unterzahltore, Gegentore in Unterzahl, eigener Torhüter raus/Gegner ohne Torhüter mit den Toren dazu, leeres Tor, Penaltytore, Strafen, Auszeiten; eigene Tags als `tag:<Bezeichnung>` (auch die Gegenperspektive, z. B. Save). Mehrere Chips = Vereinigung.
- Über- und Unterzahl beginnen wie im Export beim gesetzten bzw. geschätzten Spielbeginn nach der Strafe (siehe „Beginn von Über- und Unterzahl“). Spiele ohne eigenen gesetzten Beginn bekommen auf dieser Seite den Durchschnitt der gesetzten Abstände aus allen geladenen Spielen (`ppGaps` in `ppstart.js`, zwei Durchgänge in `loadTeam`); die Ladezeile nennt ihn.
- Unter dem Video: ±1/±5 s und Tempo 0,5×–2× (Tasten J/L, − / +); das Tempo wird nach jedem Videowechsel neu gesetzt.
- **Spielerauswahl:** Tor-Szenen des Teams tragen Torschütze und Vorlage, Strafen den bestraften Spieler (`peopleOf`, `playersOf`, `matchesPlayer` in `scenes.js`). Kennung ist die `player_id` aus dem Kader des jeweiligen Spiels (Ereignisse nennen nur die Rückennummer, die zwischen Spielen oft wechselt), ohne Kadereintrag notfalls `n<Nummer>`. In der Adresse steht nur die Kennung, kein Name (`?spieler=7013&rolle=goal,assist,penalty`). Die Liste zeigt Vor- und Nachname aus dem Kader mit allen benutzten Nummern („Spieler Gast 7 · #7, #17“), Jugendspieler nur mit Nummer(n), alphabetisch nach Nachname. Rollen Tore/Vorlagen/Strafen; Kategorie-Chips grenzen weiter ein, ohne Chip gelten alle Szenen des Spielers. Beim Teamwechsel wird der Spieler zurückgesetzt.
- Player mit Playlist: Klick spielt ab Vorlauf, „Alle abspielen“ schaltet nach dem Nachlauf weiter, auch über Videos hinweg (`playAt` in `player.js`), N/P. „Dauerschleife“ beginnt nach der letzten Szene wieder vorn, „Zufällig“ mischt die Reihenfolge (Zufallszahl pro Szene, jede Runde neu, die letzte Szene kommt nicht gleich wieder; Ausschalten stellt die Reihenfolge nach Datum wieder her). Beides wird nicht gespeichert. Szenen-Link pro Szene.
- **Präsentieren** (Button bzw. Taste F, für die Videobesprechung am Beamer): Vollbild des eigenen Rahmens `#stage` um den Player (nicht YouTubes Vollbild, sonst wäre die Einblendung verdeckt); lehnt die Umgebung das Vollbild ab (eingebauter Browser, iPhone), füllt die Präsentation das Fenster (`pseudo-full`). Einblendung unten links aus `overlayText` (`js/overlay.js`, ohne DOM, später auch für den MP4-Export): „Heim – Gast · Datum“ und „Code · Abschnitt Spielzeit · Stand · Situation bzw. Stärke“, Spieler nur auf Wunsch, Jugendschutz über die Clip-Labels. Die Einblendung steht nach dem Szenenwechsel 6 s (`OVERLAY_MS`, `view.overlayUntil`) und blendet dann aus; E zeigt sie noch einmal, ein zweites E schaltet sie ab, „Einblendung bleibt“ (`pres.overlayKeep`) hält sie die ganze Szene. „Nach jeder Szene anhalten“ (Standard an) pausiert am Ende des Nachlaufs und zeigt oben die nächste Szene. Tasten für Präsenter-Fernbedienungen: →/Bild ab/N, ←/Bild auf/P, Leertaste/K, R noch einmal, B oder . Schwarzbild, E Einblendung, Esc. Eine Klickfläche über dem Video hält den Tastaturfokus auf der Seite; „YouTube-Bedienung“ (Taste Y) nimmt sie weg, damit man z. B. die Qualität wählen kann, „Fertig“ holt die Tasten zurück. Mauszeiger und Bedienleiste verschwinden nach 2 s. Mit dem Finger (iPad, iPhone; erkannt über `pointerType`, Klasse `touch` an `#stage`): Tippen aufs Video holt erst die Leiste, erst ein zweites Tippen hält an bzw. spielt weiter; Wischen nach links/rechts (ab 50 px) wechselt zur nächsten/vorigen Szene; die Leiste bleibt 4 s und hat Tasten ab 44 px. Ist das Video schmaler als 600 px (iPhone hochkant, Container-Abfrage), zeigt die Leiste nur Zählung, ‹ Pause › und Beenden. Auf dem iPhone gibt es kein Element-Vollbild, die Präsentation füllt dort das Fenster; „Auf zweitem Bildschirm“ hilft auf iOS nicht (Tab statt Fenster, AirPlay spiegelt nur). Auf echten Geräten noch nicht getestet. Beim Szenenwechsel puffert YouTube an der neuen Stelle (vorladen lässt sich das nicht); bis das Video dort läuft (`rawNow` nahe Szenenbeginn, höchstens 5 s), bleibt das Bild schwarz, dann kurze Aufblende (`startSwitch`/`checkSwitch`). Mit Einblendung kündigt in dieser Zeit eine große Tafel die Szene an („Szene 3 von 6“, Code, Situation, Spiel; `code`/`detail` aus `overlayText`); sie steht mindestens 1,8 s, ein früher bereites Video wird so lange angehalten, damit vom Vorlauf nichts fehlt. Gespeichert werden nur die Vorlieben (`floortag:present`). Was über dem Video liegt, beschreibt ein Modell (`presentModel` in `scenespage.js`), gezeichnet von `mountStage` in `js/stageview.js`.
- **Zeichnen** beim Präsentieren (Button „Zeichnen“ bzw. Taste D, seit 04.12.2026): hält das Video an, Werkzeugleiste oben statt der Bedienleiste. Werkzeuge Freihand, Linie, Pfeil, Bogenpfeil (gezogen wie Freihand, geglättet, Spitze in Richtung des Bogenendes), Kreis, Rechteck, Kreuz; Linienart durchgezogen, gestrichelt, Zickzack (nur Freihand, Linie, Pfeil, Bogenpfeil); sechs Farben (Tasten 1–6). Rückgängig/Wiederholen (Z, ⇧Z, ⌘/Strg+Z), „Alles löschen“ (C, lässt sich zurücknehmen). Weiterspielen wischt die Zeichnung weg (außer „Beim Weiterspielen behalten“), Szenenwechsel und Beenden immer. Logik ohne DOM in `js/draw.js` (Formen mit Koordinaten 0–1, SVG mit viewBox 1600 × 900, Verlauf `createSketch`), gezeichnet von `mountStage` als `drawing` im Bühnenmodell, also auch im Beamer-Fenster; dort zeichnet man in der Referentenansicht auf einer leeren 16:9-Fläche. Maus, Finger und Stift über Pointer Events; sobald ein Stift erkannt ist, malt der Finger nicht mehr (aufgelegte Hand). Werkzeug, Linienart, Farbe und „behalten“ werden in `floortag:present` gemerkt, Zeichnungen nicht. Auf iPad/Apple Pencil und mit Beamer-Fenster noch nicht getestet. Später denkbar: Zeichnung an der Szene speichern, Spotlight, Einbrennen beim MP4-Export.
- **Auf zweitem Bildschirm** (Button neben „Präsentieren“): öffnet `praesentation.html#<id>` (`js/beamer.js`) als eigenes Fenster nur mit Video und Bühne; mit Erlaubnis „Fenster auf allen Bildschirmen verwalten“ legt Chrome es auf den anderen Bildschirm (`getScreenDetails`), sonst zieht man es hinüber. Vor dem Klick auf „Präsentation starten“ im Beamer-Fenster spielt nichts (Vollbild und Ton brauchen dort eine Geste), danach wird die aktuelle Szene neu angekündigt. Das Hauptfenster wird zur Referentenansicht (`.sc-stage.remote`: Status, aktuelle Szene mit Spielern und Restzeit, nächste Szene, Bedienleiste; die Liste bleibt klickbar). Verbindung über `BroadcastChannel` `floortag-beamer-<id>`, ohne Server: `js/remoteplayer.js` hat dieselbe Schnittstelle wie `player.js` (die Seite spricht nur `out` an), sammelt Befehle bis zum „hello“, rechnet die Zeit zwischen den Zustandsmeldungen (alle 200 ms) weiter und hält nach einem Sprung das Sprungziel. Tasten im Beamer-Fenster gehen ans Hauptfenster. Die YouTube-Zustimmung gibt man im Hauptfenster; das Beamer-Fenster lädt YouTube nur auf dessen Befehl. Beenden schließt das Beamer-Fenster, Schließen des Beamer-Fensters beendet die Präsentation. Im eingebauten Browser öffnen Pop-ups im selben Tab; getestet mit zwei Tabs. Nächster Schritt: Merkliste mit eigener Reihenfolge (Vorläufer der Schnittliste fürs MP4).
- Reiter „Spiele“: alle Spiele des Teams mit Sync-Quelle, Tags und Szenenzahl; Filter „Ohne Tags“ und „Ohne Sync“.
- **Einzelspiel** (`szenen.html?spiel=58668&video=…`, optional mit `#ft=…`): nur dieses Spiel, Team = eines der beiden (`loadSingle`/`selectSingleTeam`). Stand: aus dem Teilen-Link (mit Tags, `applySharePayload`), sonst eigener Stand, sonst veröffentlichter Sync; gespeichert wird nichts. Kopfzeile mit Spiel, „Zurück zum Spiel“ (mit `#ft=`) und „Alle Spiele der Liga“; Reiter „Spiele“ entfällt, Liga und Team der Ligaansicht bleiben gemerkt. Erreichbar über **„Präsentieren“** in der Kopfzeile der Spielansicht (alle Modi, auch in der geteilten Ansicht, die den `#ft=`-Teil mitgibt). So kann jeder, der einen Teilen-Link bekommt, die Szenen samt Tags präsentieren.

## Veröffentlichte Syncs (gemeinsamer Sync pro Video, Zwischenlösung bis Etappe 4)

- `api/sync.php` speichert pro Video den veröffentlichten Sync mit allen Versionen (max. 50) in `api/data/syncs/<Video>/` (per `.htaccess` gesperrt, gitignored), dazu `index.json` für die Übersicht. Lesen darf jeder, ändern nur mit **Bearbeitungsschlüssel** (beim ersten Veröffentlichen erzeugt, auf dem Server nur als SHA-256-Hash; im Browser unter `floortag-publish:<Video>`).
- Gespeichert wird nur die Sync-Ebene (Drittelgrenzen, Positionen der Saisonmanager-Ereignisse, freie Anker, „nicht im Video“, Längen); der Server verwirft alle anderen Felder. Keine Tags, keine Namen, keine IP-Adressen. Schutz: Spiel muss im Saisonmanager existieren, max. 200 kB, Schreibbudget 20/min.
- Beim Laden eines Spiels (`checkPublished` in `main.js`, Entscheidung `decideOnLoad` in `publish.js`): kein eigener Stand → übernehmen; eigener Stand unverändert auf älterer Version (`state.syncSource`) → still aktualisieren; eigener Stand verändert oder unabhängig → nur „Übernehmen“ anbieten. Tags bleiben immer unberührt.
- **Beitragen ohne Schlüssel** (Mischform): Der Server vergleicht eintragsweise mit der neuesten Version (`sync_items`/`diff_items` in `sync.php`; Einträge: Drittelbeginn/-ende, gesetztes Ereignis, „nicht im Video“, Überzahlbeginn, Spielzeitkorrektur, freier Anker, Längen). **Ergänzungen** (neuer Eintrag, der nichts berührt) werden sofort neue Version. **Änderungen** (anderer Wert, entfernt, Ereignis gesetzt statt „nicht im Video“ und umgekehrt, jede Spielzeitkorrektur) werden ein Vorschlag in `proposals.json` (max. 20 offen, gleiche Vorschläge nur einmal). Fehlende Längen im neuen Stand zählen nicht als Entfernen. Wer den Schlüssel hat, sieht die Vorschläge lesbar (`describeChange` in `publish.js`) und kann sie übernehmen (eintragsweise auf die neueste Version, Ergänzungen anderer bleiben) oder verwerfen (`action: accept|reject`). Der Beitragende behält seinen Stand als „verändert“, bis der Vorschlag übernommen ist.
- Bereich „Veröffentlichen“ (Sync und Analyse): veröffentlichen/aktualisieren, Schlüssel kopieren oder eingeben (zweites Gerät, Co-Trainer), ältere Versionen laden (gilt als eigene Änderung, lässt sich neu veröffentlichen). Der Liga-Spielplan der Übersicht zeigt öffentliche Syncs.

## Teilen-Link (Zwischenlösung bis Etappe 4)

- „Link teilen“ (Kopfzeile, Sync und Analyse) schreibt Sync, Tags, Haken und Aufstellungen kompakt und komprimiert (`deflate-raw`, base64url) in den Teil hinter `#ft=` (`web/js/share.js`). Der wird nie an den Server übertragen. Namen stehen nicht im Link, nur Rückennummern.
- Wer den Link öffnet, sieht das Spiel fest im Modus Ansehen. Es wird nichts im Browser gespeichert (`state.sharedView`), der eigene Stand bleibt unberührt. Jugendspieler erscheinen dort immer nur mit Rückennummer. Der Balken bietet „Eigenen Stand öffnen“ und „Als eigenen Stand übernehmen“ (mit Rückfrage).
- Größe: etwa 3 kB bei 400 Tags.
- „Mit eigenem Stand zusammenführen“ im Balken: Tag-Ebene aus dem Link kommt zum eigenen Stand dazu (Regeln siehe „Zusammenführen“), den Sync übernimmt nur, wer für das Video noch keinen eigenen hat. Danach lädt die Seite neu; die Meldung mit „Rückgängig“ kommt über `sessionStorage` (`floortag:merged`).

## Zusammenführen (zwei Browser, seit 04.12.2026)

- Der eigene Stand liegt nur im `localStorage` eines Browsers. Zum Zusammenführen: „Tags hinzufügen“ im Reiter „Tags“ (Tag-Datei aus dem anderen Browser, gleiches Video nötig) oder der Teilen-Link. „Tags laden“ ersetzt weiterhin, fragt aber nach, wenn eigene Tags da sind.
- Logik ohne DOM in `web/js/merge.js` (`mergeTagLayer`, `mergeSummary`): Tags mit gleicher ID oder gleichem Code, Team und höchstens 1 s Abstand (`SAME_TAG_SEC`) gelten als derselbe; der eigene bleibt, leere Angaben (Spieler, Ort, Ergebnis, Kommentar, Ende, Penaltyschießen) werden ergänzt. Wiederholbar ohne Dubletten, auch bei Teilen-Links (die tragen keine Tag-IDs, `s0`, `s1` … werden ersetzt). „Schüsse vollständig“: oder. Aufstellungen und Torbeschreibungen (je Frage, Rohfelder je Feld): Fehlendes übernehmen, bei Widerspruch gilt der eigene Stand, die Tore stehen in der Meldung.
- **Sicherung aller Stände** (Übersicht, „Deine Spiele“): „Alle Stände sichern“ lädt `floortag-sicherung-<Datum>.json` (`format: floortag-backup`) mit allen Schlüsseln `floortag:`, `floortag-tags:`, `floortag-meta:` je Spiel und Video, `floortag-video:<Spiel>` und `floortag-publish:<Video>` (Bearbeitungsschlüssel, Hinweis in der Oberfläche: nicht weitergeben); Vorlieben bleiben im Browser. „Sicherung einspielen“ plant mit `planImport` in `web/js/backup.js` (ohne DOM): neue Spiele komplett, Tag-Ebene über `mergeTagLayer`, Sync nur übernehmen, wenn der eigene fehlt oder keine Arbeit enthält (sonst bleibt er, Hinweis „weicht ab“), gewähltes Video und Bearbeitungsschlüssel nur, wo eigene fehlen. Eckdaten geänderter Spiele werden gelöscht und beim Neuladen über `fillMissingMeta` neu berechnet. Bericht pro Spiel mit Links und „Rückgängig“ (Stand davor in `sessionStorage`, `floortag:import`). Zweimal einspielen ändert nichts.
- Grundsätzlich besser wird es erst mit geräteübergreifendem Stand: als Zwischenlösung denkbar „Geräte verbinden“ (Stand im Browser verschlüsselt auf dem Server, Schlüssel nur in den eigenen Browsern), endgültig mit Etappe 4.

## Link zu einer Szene

- Jedes Ereignis (ausgewählt, mit Zeit) und jeder Tag (Kettensymbol in der Tag-Liste) lässt sich als Link verschicken: `?spiel=…&video=…&t=…&e=…&modus=ansehen` (`web/js/scenelink.js`). `t` ist die Startzeit in Videosekunden (Szene minus Vorlauf), `e` die Ereignis-ID (nur bei Saisonmanager-Ereignissen). Auf Touch-Geräten öffnet sich das Teilen-Menü (`navigator.share`), sonst wird kopiert.
- Beim Öffnen (`applyScene` in `main.js`): Modus Ansehen, das Ereignis ist ausgewählt, nach der YouTube-Zustimmung springt der Player an `t`; danach werden `t`, `e` und `video` aus der Adresse entfernt.
- Im Link stehen keine Namen und keine Tags. Wer die Tags mitsehen soll, braucht „Link teilen“. Die Zeiten der Ereignisliste kommen beim Empfänger aus dem eigenen bzw. veröffentlichten Sync; `t` gilt unabhängig davon.

## Sync-Logik

Pro Video gibt es eine Zuordnung Spielzeit → Videozeit, getrennt nach Abschnitten.

- **Anker** sind: Drittelbeginn (Spielzeit 0), Drittelende (Spielzeit = Drittellänge), jedes manuell gesetzte Ereignis und **freie Anker** („Spielzeit 15:00 liegt bei Videozeit 55:27“, `state.anchors`).
- **Schätzung** eines Ereignisses: lineare Interpolation zwischen dem nächsten Anker davor und danach im selben Abschnitt. Gibt es nur einen Anker auf einer Seite, läuft die Spielzeit 1:1 mit der Videozeit weiter.
- Jedes manuell gesetzte Ereignis wird selbst zum Anker und verbessert die Schätzung der übrigen.
- **Grenzen:** Ein Ereignis darf nicht vor dem vorherigen oder nach dem nächsten Anker liegen. Ereignisse mit gleicher Spielzeit (z. B. Tor und Auszeit bei 18:55) dürfen auf derselben Videozeit liegen.
- Penaltyschießen hat keine Spielzeit; dort wird pro Versuch mit 30 Sekunden Abstand geschätzt.
- **Falsche Spielzeit im Saisonmanager** (z. B. Tor zu früh eingetragen, Spiel 58665): Liegt die gewünschte Stelle mehr als 1 s außerhalb der Grenzen, setzt `place()` an den Rand und meldet die Stelle; die Ereigniszeile bietet „Spielzeit korrigieren und dort setzen“ an (vorausgefüllt mit `gameTimeFor`). Korrekturen liegen in `state.gsFix` (Sync-Ebene: gespeichert, im Teilen-Link, in der Sync-Datei als `game_time_fixes`, veröffentlicht über `sync.php`). Alle Rechnungen nutzen `gameSec(e)` aus `game.js` statt `state.gs`; die Liste zeigt korrigierte Zeiten mit *, die Saisonmanager-Zeit bleibt sichtbar und lässt sich wiederherstellen. Spielstände (`home_goals`/`guest_goals`) bleiben wie im Saisonmanager.

### Streamlücken und freie Anker

- Bei einem Livestream-Abbruch setzt man zwei freie Anker, einen direkt vor und einen direkt nach der Lücke. Das reicht, weil die Interpolation dann an der Lücke getrennt wird. Auch ein später Streambeginn lässt sich so abbilden (Anker statt Anpfiff).
- Die Videozeit wird beim Öffnen des Formulars festgehalten. Die Spielzeit ist mit der Rückwärtsschätzung (`gameTimeAt`) vorausgefüllt und korrigierbar. Die eingeblendete virtuelle Anzeigetafel stimmt nicht sicher 1:1 mit der echten Spieluhr überein.
- Ereignisse in der Lücke werden als **„nicht im Video“** markiert (`state.missing`): keine Zeit, kein Anker, im Export nicht enthalten. In der Kapitelliste stehen nur Tore, damit der Stand stimmt: als Zeile **ohne Zeitstempel** („Nicht im Video: 2:0 Tor BAL · …“, YouTube macht daraus kein Kapitel), einsortiert an der geschätzten Stelle (`videoTimeAt`). Die Zeile beginnt mit Text, damit YouTube den Stand nicht als Zeit liest. Strafen fehlen ganz.
- Sync-Datei Version 2: `free_anchors`, `not_in_video` und `pause_length_sec`. Version 1 wird weiter gelesen.

### Erkenntnisse aus dem ersten Test

- Die echte Dauer eines Drittels ist deutlich länger als 20 Minuten (Uhr wird gestoppt). Das Drittelende wird deshalb mit einem Faktor geschätzt: Startwert 1,35, danach der Durchschnitt aus den bereits komplett markierten Dritteln dieses Videos.
- Die Pause zwischen den Dritteln entspricht ziemlich genau 10 Minuten. Der Drittelbeginn wird deshalb aus Ende des vorherigen Drittels plus Pausenlänge (Einstellung) vorgeschlagen.
- Vorschläge werden nie automatisch übernommen, sondern als „Vorschlag ansehen“ angeboten; gesetzt wird immer bewusst durch den Nutzer.

## YouTube

- IFrame Player API, Einbindung über `youtube-nocookie.com`, mit Zwei-Klick-Lösung (`web/js/consent.js`): Vor der Zustimmung wird nichts von YouTube geladen, auch kein Vorschaubild. Alle Wege zum Player laufen über `showVideo()` in `main.js`. Die Zustimmung wird nur auf Wunsch gemerkt (`localStorage`, Schlüssel `floortag:youtube-consent`) und lässt sich in der Fußzeile widerrufen.
- `getCurrentTime()`/`seekTo()` sind nicht framegenau; für Szenen reicht das.
- iOS ignoriert `seekTo()`, solange das Video noch nie lief. `player.js` setzt dann stattdessen die Startzeit (`cueVideoById` mit `startSeconds`); Play beginnt an der Szene. Auf echtem iPhone zu prüfen, im eingebauten Browser nicht nachstellbar.
- Kapitelmarken-Regeln: erstes Kapitel bei `0:00`, mindestens drei Kapitel, mindestens 10 Sekunden pro Kapitel. Kapitel zu Ereignissen beginnen mit einem einstellbaren Vorlauf (Standard 8 Sekunden) vor dem Ereignis.
- Kapitelformat (`web/js/chapters.js`): einheitlich „Stand Art Team · Spieler, Vorlage · Zusatz“, z. B. „6:0 Tor EJB · #29 Muster, Vorlage #34 Beispiel · Überzahl 5:4“, „Strafe RSA · #93 Probe · 2 Min., Stoßen“; Pausen mit „· Stand 4:0“, am Ende „Spielende · Endstand 12:5 n. PS“.
- Beginn von Überzahl als Kapitel (Sync und Analyse, optional, `state.chapterPowerplay`, Standard aus): „Überzahl BAL · 5:4“ beim gesetzten bzw. geschätzten Spielbeginn nach der Strafe (`phaseStart`), ohne Vorlauf. Neues Kapitel auch bei Stärkewechsel (5:3), keins für die Fortsetzung nach der Drittelpause. Phasen nur aus „Torhüter raus“ (6:5) bekommen keins, die deckt das Tag-Kapitel „Torhüter raus“ ab; mit Strafe steht „· ohne Torhüter“ dabei.
- Tags als Kapitel (Analyse, optional, `state.chapterTags`): verschossene Penaltys, Penaltyschießen (jeder Versuch mit laufendem Stand, ersetzt dann das einzelne Siegtor aus dem Saisonmanager), Torhüter raus (Beginn), besondere Ereignisse (mit Kommentar). Schüsse, Bullys usw. nie.

## Export für Videoanalyse und Schnitt

- Gemeinsames Clip-Modell in `web/js/export.js` (`buildClips`): Jeder Clip hat Code, Start, Ende (Videosekunden) und Labels (Gruppe/Text). Ereignisse bekommen Vorlauf (`leadIn`, Standard 8 s) und Nachlauf (`leadOut`, Standard 5 s), Drittel werden Phasen mit echter Dauer. Eigene Tags und Phasen aus Etappe 5 sind weitere Clips, bei Phasen zählt die Dauer statt Vor- und Nachlauf.
- **Sportscode-XML** (`ALL_INSTANCES` mit `instance`/`code`/`label`, `ROWS` mit Farben 0–65535) für Nacsport, Spiideo Perform (nutzt Eiche Horn) und Hudl Sportscode. Spiideo richtet die Zeit beim Import über ein Bezugs-Tag aus, deshalb passt der Export auch zur eigenen Aufnahme.
- **CSV** mit Semikolon, Dezimalkomma und BOM für Excel.
- **EDL (CMX3600)** als echte Schnittliste für DaVinci Resolve: Timeline ab 01:00:00:00, Clips hintereinander, Umfang wählbar (Tore / Tore und Strafen / alle), Bildrate als Einstellung. Kommentare nur in ASCII. Der Import in Resolve ist noch nicht praktisch getestet.
- Codes heißen „Tor BAL“, „Strafe TVEH“, „Auszeit TVEH“. Jugendschutz gilt auch im Export.
- **Überzahl und Unterzahl** (`web/js/phases.js`) werden aus den Strafen abgeleitet, mit denselben Regeln wie `PPCalculator.swift` im Floorball Dashboard: `penalty_2` 2 Min (durch Überzahltor beendbar), `penalty_2and2` und Matchstrafen (`penalty_ms_tech`/`_full`, Regel seit 2025) 2 + 2 Min verknüpft, `penalty_5` 5 Min (nicht beendbar), `penalty_10` nur 2 Min Unterzahl. Stapelregel max. 2 gleichzeitige Strafen pro Team, Kleinfeld 1 (Einstellung, 3 statt 5 Feldspieler). Tore zählen nur bei echter Überzahl. Abweichend vom Dashboard gilt die eingestellte Drittellänge statt fest 20 Minuten. Strafzeit läuft über Drittelgrenzen weiter, im Video entstehen dann zwei Clips.
- **Beginn von Über- und Unterzahl** (`web/js/ppstart.js`): Bei der Strafe steht die Uhr, in Spielzeit beginnt die Phase beim Pfiff, gespielt wird erst später. In der Zeile der Strafe lässt sich der Beginn setzen und mit ±1/±5 s feinjustieren (`state.ppStart`, Sync-Ebene: gespeichert, Teilen-Link, Sync-Datei `pp_starts`, veröffentlicht). Ohne gesetzten Beginn: Strafe + Durchschnitt der gesetzten Abstände in diesem Video, sonst die Einstellung `ppDelay` (Standard 45 s seit 15.11.2026, vorher 30 s; gemessen wurden 42–54 s; Sync-Datei `pp_delay_sec`). Gilt für Clips, Export, Zeitleiste und Szenen; nur für Phasen, die mit einer Strafe beginnen (nicht nach der Drittelpause oder nach Ablauf einer Strafe). Ist eine Phase kürzer als der geschätzte Abstand, bleibt der Beginn beim Pfiff. Strafe genau am Drittelende (z. B. 1. Dr. 20:00, Spiel 58673): Die Phase beginnt erst mit dem nächsten Abschnitt bei 0:00, also beim Anpfiff; die Strafen-Zeile zeigt dann nur einen Hinweis statt der Bedienelemente (`phaseAfterBreak`).
- Pro Phase entstehen zwei Clips, „Überzahl BAL“ und „Unterzahl TVEH“, mit Label „Stärke“ (5 gegen 4 bzw. 4 gegen 5). Die Schnittliste kann nur Überzahlphasen enthalten. Auf der Zeitleiste zeigt ein schmales Band die Überzahl (Heim oben, Gast unten).
- Ändern sich die Strafregeln, müssen `phases.js` und `PPCalculator.swift` gemeinsam angepasst werden.

## Eigene Tags (Etappe 5, begonnen)

- Standard-Katalog „FloorTag-Standard v1“ in `web/js/tags.js`, beschrieben in `docs/tag-standard.md`: Torschuss, Penalty, Bully (mit Ort, beiden Spielern und abgeleitetem Vorteil), Freischlag (bis 29.11.2026 „Freistoß“, Schlüssel unverändert `free_hit`), Ballgewinn, Konter, Torhüter raus (Phase), Besonderes Ereignis (Kommentar).
- Grundsatz: Jede Szene wird einmal getaggt, aus Sicht des handelnden Teams; die Gegenperspektive (Save, Block, Ballverlust, Freischlagabwehr, Konterabwehr, Penalty gehalten, Bully verloren) entsteht im Export.
- Bedienung: Tag-Leiste unter dem Video (ein Klick = Code + Ergebnis bzw. Ort, Tasten 1–8, Q/W/E, T), Nachtragsleiste für Team, Spieler (Kader-Rückennummern), Ort, Kommentar, ±1 s. Reiter „Tags“ in der rechten Spalte. Modus Penaltyschießen mit automatischem Wechsel und Stand (Tasten V/X); Penalty-Tags nach dem gesetzten Beginn von Abschnitt 5 zählen automatisch als Penaltyschießen (`isShootout` in `tags.js`), das Häkchen braucht es nur ohne gesetzten Beginn und nur bis zum ersten Versuch (`shootoutActive`: danach läuft das Penaltyschießen auch nach dem Neuladen weiter). Das Team des nächsten Versuchs ist das andere als beim Versuch direkt vor der Stelle (`nextShootoutTeam(fallback, v)`); „Neue Tags für“ springt nach jedem Versuch um und zieht mit, wenn man das Team eines Versuchs korrigiert. Löschen über ✕ in der Tag-Liste, „Löschen“ im Nachtrag oder Entf/Rücktaste beim ausgewählten Tag, jeweils mit „Rückgängig“ in der Meldung.
- **Open Floorball Vocabulary** (eigenes Repo `jarse32/Open-Floorball-Vocabulary`, CC0): feste Release-Version als Kopie `web/vocab/floorball-goals-<Version>.json`, Version in `web/js/vocab.js` (`VOCAB_VERSION`), aktualisieren nur mit `npm run vocab -- v0.3.1` (lädt vom Release-Tag, prüft die Version, ersetzt die alte Kopie), danach `npm test` (`tests/vocab.test.js` prüft, dass alle benutzten IDs existieren). Nie zur Laufzeit von GitHub laden. Katalogeinträge tragen `vocab` (free_hit, faceoff, penalty_shot bzw. `vocabShootout`, counter → `fb:origin.transition`, empty_net → `fb:tag.own_net_empty`), `vocabIdOf(tag)`; im Export Label „Vokabular“ nur am Clip des handelnden Teams, Tag-Datei mit `vocabulary`. `shot` hat noch keine ID (Kern des geplanten Schuss-Moduls). Die Vokabular-Profile (Basis/Erweitert/Detail) beschreiben, welche Fragen pro Tor beantwortet sind.
- **Tor beschreiben** (`web/js/goaldesc.js`, Modus Analyse, in der Torzeile unter der Aufstellung): Facetten des Vokabulars als Chips, Profil-Umschalter Basis/Erweitert/Detail (`ui.vocabProfile`, gemerkt unter `floortag:vocab-profile`), Unterbegriffe erscheinen nach Wahl des Oberbegriffs, Zusatzmerkmale mehrfach mit „Keine“, Rohfelder als Zahlen (ohne `shot_location`). Mehrfachauswahl richtet sich allein nach `cardinality: multi` im Vokabular (seit 0.3.0: Zusatzmerkmale und Fehlerursache); ändert sich die Kardinalität einer Facette, passt `ownOf` alte Antworten an (Begriff ↔ Liste), ein „Kein …“-Begriff wie `fb:cause.none` schließt die übrigen aus und ersetzt dann das „Keine“. Gespeichert nur eigene Antworten in `state.goalDesc` (Tag-Ebene: `floortag-tags:…` als `goalDesc`, Tag-Datei `goal_descriptions`, Teilen-Link `d`). Abgeleitet (`derivedOf`): Spielstärke nach Feldspielerzahl, Spielkontext aus dem Spielstand (Siegtor/GWG geht vor), bei Penaltytoren Entstehung/Standard/Vorlage, Zusatzmerkmale leeres Tor/eigenes Tor leer/Eigentor. `askWhen` und `perspective: against` (Fehlerursache des kassierenden Teams) werden beachtet; wechselt die Entstehung, fallen nicht mehr gefragte Antworten weg. Profil erreicht (`reachedProfile`): alle Fragen beantwortet, bei Tiefe `all` mit dem genauesten Begriff; das schwächste Tor bestimmt das Spiel (`gameProfile`, in `computeProgress` als `vocab`). Übersicht: „Stufe 2 · Tags (Basis)“ und „Torbeschreibung x von y Toren“; Stufe 2 gilt auch, wenn nur Tore beschrieben sind. Export: Facette → Begriff als Labels, „Profil“ und „Vokabular“ (alle IDs). Das Vokabular lädt `main.js` beim Start (`loadVocabulary`, `setVocabulary`); ohne geladenes Vokabular gibt es keine Beschreibung und kein Profil. Der Reihe nach (`nextOpenGoal`, `goalNav`): Navigation in der Torbeschreibung mit ‹ ›, „Tor 3 von 9 · 7 noch offen für Basis“ und „Nächstes offenes Tor“ (Taste G), springt zur Szene ab Vorlauf; „Tore beschreiben (x offen)“ in der Übersicht öffnet `?modus=analyse&tor=offen` (wählt das erste offene Tor, sobald Spiel und Vokabular geladen sind, `ui.openGoal`; das Profil kommt aus `floortag:vocab-profile`). Szenen-Seite: Gruppe „Torbeschreibung“ mit den Begriffen, die in den Toren der Auswahl vorkommen, je Frage (Spielkontext, Entstehung, Standard, Ballgewinn, Vorlage, Schusstechnik, Abschluss, Zone, Zusatzmerkmale, Fehlerursache; `VOCAB_FILTER_FACETS`), Zahlen zählen Unterbegriffe mit (`countVocab`); innerhalb einer Frage „oder“, zwischen Fragen „und“, Oberbegriff trifft Unterbegriffe (`matchesVocab` in `scenes.js`, Begriffe pro Szene aus dem Export-Label „Vokabular“). Ohne Kategorie gilt der Filter für alle Tore und Gegentore, sonst grenzt er die Kategorien ein. Adresse `&tb=origin.transition,…` (ohne `fb:`). Spielkontext gibt es auch bei veröffentlichten Syncs (abgeleitet), alles andere nur aus eigenen Ständen bzw. Teilen-Links. Definitionen aus dem Vokabular erscheinen sofort als Tooltip an Begriffen, Fragen, Profilen und Rohfeldern (`data-tip`/`data-tip-title`, `web/js/tooltip.js`, nur bei Maus und Tastatur); ohne Hover (iPad, iPhone) steht unter jeder Frage die Definition des gewählten Begriffs (`.gd-def`).
- Tags hängen an der Videozeit und liegen getrennt vom Sync (`floortag-tags:<Spiel>:<Video>` im `localStorage`, eigene Tag-Datei `floortag-tags`), weil sie zur Analyse-Ebene gehören.
- Freischlag ohne Spielerauswahl. Eine beendete Phase „Torhüter raus“ lässt sich im Nachtrag mit „Torhüter wieder raus“ neu starten (neuer Tag ab der aktuellen Stelle, gleiches Team), ebenso über „Start“ bzw. Taste 7; mehrere Phasen pro Team zählen alle.
- Code **Torhüter** (Taste 9): „ab dieser Szene steht #x im Tor“, für Torhüterwechsel. Ohne Tag gilt der einzige Torhüter laut Kader (`goalkeeper`). Saves und gehaltene Penaltys tragen im Export das Label „Torhüter“.
- **Torhüter raus** fließt in die Spielstärke ein (Feldspieler: Grundzahl − Strafen + 1 ohne Torhüter), z. B. 6 gegen 5 oder 6 gegen 4. Unterzahl mit Torhüter raus ist ausgeglichen und keine Überzahlphase. Ob ein Tor ins leere Tor ging, wird in Videozeit geprüft (Phasenende genau beim Tor zählt mit), weil die Spieluhr nach dem Tor steht; eine nicht beendete Phase gilt bis Spielende, ein Ende nach dem Drittelende (bzw. ein Beginn vor dem Anpfiff) zählt bis zur Drittelgrenze. Das Beenden von Strafen durch Tore regelt weiter nur die Strafzählung wie im Dashboard.

### Fahrplan Etappe 5

1. Torhüter-Einsatz und „Torhüter raus“ in der Spielstärke – erledigt.
2. Auswertungsansicht „Statistik“ – erledigt (`web/js/stats.js`, Reiter „Statistik“, „Als Tabelle kopieren“). Je Team und Drittel: Schüsse (aufs Tor/daneben/geblockt/Tore), Saves und Fangquote je Torhüter (Tore ins leere Tor zählen nicht gegen den Torhüter), Bully-Quote (auch mit/ohne Vorteil), Ballgewinne, Penaltys, Überzahl-Effizienz. Pro Drittel und Team ein Haken „Schüsse vollständig erfasst“; ohne ihn zeigt die Statistik „unvollständig“ statt einer Quote.
3. Aufstellung bei Toren und Plus/Minus – erledigt (`web/js/lineups.js`, Auswahl beim Tor in der Ereignisliste, Tabelle in der Statistik). Schütze und Vorlage sind automatisch auf dem Feld, Torhüter bekommen kein Plus/Minus, Aufstellungen liegen auf der Tag-Ebene. Regel: Tore bei gleicher Stärke und Unterzahltore zählen (+1 für die Feldspieler des erzielenden Teams, −1 für die des Gegners), Überzahltore und Penaltytore nicht, Tore ins leere Tor schon.
4. **Als Nächstes:** Eigene Codes mit Farbe und Tastenkürzel, später als Katalog pro Verein.

Grundsatz: Standards aus dem Eishockey übernehmen, wo nichts Floorball-Eigenes dagegen spricht.

## Zusammenarbeit (ab Etappe 4)

Zwei getrennte Ebenen:

- **Sync-Ebene** (Drittelgrenzen, Positionen der offiziellen Ereignisse): objektiv, eine gemeinsame Version pro Video, wiki-artig mit Änderungshistorie, optional Status „bestätigt“ durch eine zweite Person.
- **Analyse-Ebene** (eigene Tags): subjektiv, eigene Layer pro Nutzer oder Verein, teilbar und abonnierbar, keine gemeinsame Bearbeitung.

Ein Sync gehört zu einem **Video**, nicht zu einem Spiel. Ein Spiel kann mehrere Videos haben.

## Datenschutz

- Jugendspieler (`youth: true`) werden in öffentlichen Ausgaben standardmäßig nur mit Rückennummer genannt.
- Vom Saisonmanager gesetzte Einschränkungen (z. B. gesperrte Scorerlisten) werden übernommen.
- Analyse-Tags mit Personenbezug sind Leistungsbewertungen und standardmäßig nur vereinsintern sichtbar.
- Hosting in der EU, Löschkonzept für Accounts und Tags.
- Fußzeile verlinkt Impressum und Datenschutz von floorballdashboard.app. **Offen:** Die Datenschutzerklärung erwähnt FloorTag noch nicht (YouTube-Einbettung, Proxy, localStorage). Schriften (Barlow, Barlow Condensed) sind selbst gehostet in `web/fonts/`; vor der YouTube-Zustimmung geht keine Anfrage an fremde Server.

## Repo-Struktur

```
floortag/
├── CLAUDE.md
├── README.md
├── prototype/floortag-prototyp.html   # Ausgangspunkt, nicht mehr weiterentwickeln
├── web/                               # Deploy-Ordner: Frontend (ES-Module ohne Build), uebersicht.html, api/game.php + api/league.php
├── tests/                             # Tests: Sync-Logik, Kapitel, Proxy (Fake-Saisonmanager)
└── fixtures/spiel_58668.json          # Testdaten
```

## Hosting

- `floorballdashboard.app` liegt bei **All-Inkl** (Shared Hosting, PHP und Apache, Deploy per FTP), nicht auf einem VPS. Dauerhaft laufende Prozesse (Node, Python-Dienste, PocketBase) sind dort nicht möglich.
- Der FloorTag-Proxy ist deshalb PHP, nach dem Muster von `FloorballDashboard-iOS/server/saisonmanager/saisonmanager-proxy.php`, aber eigenständig: eigener Dateicache, kein CORS, globales Abrufbudget statt IP-Sperren (keine personenbezogenen Daten).
- Die Subdomain `tag.floorballdashboard.app` zeigt auf den Inhalt von `web/`. Deploy-Schritte stehen in der README.

## Offene Fragen

- Pausenlänge pro Liga: liefert der Saisonmanager nicht (Drittellänge kommt inzwischen aus den Ligadaten). Spiele mit zwei Halbzeiten (`periods: 2`) sind noch nicht abgebildet.
- Server für Etappe 4: PocketBase läuft nicht auf All-Inkl. Optionen: kleiner VPS in der EU (z. B. Hetzner), gehostetes PocketBase oder ein PHP- und MySQL-Backend auf All-Inkl.
