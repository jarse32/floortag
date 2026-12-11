# Live-Erfassung während des Spiels (Plan, Stand 11.12.2026)

Noch nicht umgesetzt. Idee: Während des Spiels werden auf dem Handy Ereignisse getippt, nach dem Spiel werden sie mit dem Video abgeglichen und landen als Tags in der Tag-Ebene. Nebenbei entsteht fast der ganze Sync.

## Entscheidungen

- **Erste Version ohne Spielerdaten.** Live zählt nur, *wann* etwas passiert ist und mit welchem Ergebnis (z. B. Schuss aufs Tor, daneben, geblockt). Spieler, Ort und alles Weitere kommen in der Nachbearbeitung über den vorhandenen Nachtrag dazu.
- **Uhrzeit statt Spielzeit.** Jeder Live-Tag trägt die Uhrzeit des Geräts (Epoch-ms, nie lokale Zeit). Live kennt man die Spielzeit nicht verlässlich (Uhr wird gestoppt, ist oft nicht sichtbar). Uhrzeit und Video laufen beide in Echtzeit, also gilt innerhalb eines durchgehenden Videoabschnitts `Videozeit = Uhrzeit + Versatz`.
- **Ein Anker pro Drittel** (der getippte Anpfiff). Mehr braucht es nur bei Sprüngen im Video (Streamabbruch, geschnittene Pausen). Anker an jedem Bully bringen nichts, eine Gerätuhr driftet über ein Spiel nur um Millisekunden.
- **Live-Ebene pro Spiel, nicht pro Video.** Beim Tippen ist das Video noch unbekannt. Die Rohdaten bleiben erhalten, dieselbe Erfassung lässt sich auf mehrere Videos anwenden (Livestream, geschnittenes VOD, zweite Kamera).
- **Grundsatz des Tag-Standards gilt auch live:** jede Szene einmal, aus Sicht des handelnden Teams. Ein Save wird nicht getippt, er ist ein Schuss „aufs Tor“ des Gegners (Gegenperspektive entsteht im Export).

## Freischaltung für Beta-Tester

- Die Live-Erfassung gibt es zuerst nur für freigeschaltete Accounts. Bisher kennt das Backend nur Rollen im Team (`trainer`, `member`), keine Rechte am Account.
- Vorschlag: Tabelle `user_features` (Account, Funktion wie `live`, Datum; neue Migration), Verwaltung durch den Betreiber per SSH wie bei der Community (`php lib/user-admin.php grant <Adresse> live | revoke … | list`). `api/auth.php` liefert die freigeschalteten Funktionen mit (`features: ['live']`), die Oberfläche zeigt Einstieg und Live-Seite nur dann.
- Alternative: Freischaltung je Team, dann bekommen alle Mitglieder eines Beta-Teams die Funktion. Bequemer für Vereine, aber weniger genau. Beides lässt sich kombinieren (Account oder eines seiner Teams).
- **Ehrlich bleiben:** Der Code ist öffentlich und läuft im Browser, eine Sperre nur in der Oberfläche lässt sich umgehen. Das ist für eine Beta in Ordnung (Funktionsschalter, kein Schutz). Was am Server liegt (Abgleich der Live-Ebene mit dem Account), prüft der Server selbst.
- Ohne Account gibt es die Live-Erfassung in der Beta nicht. Das passt, weil der Abgleich über den Account ohnehin der sichere Weg ist (iOS-Falle, siehe unten).

## Relive: im Video tippen wie live

- Gleiche Oberfläche wie live, aber neben dem laufenden YouTube-Video (Modus Analyse, z. B. „Wie live erfassen“). Video groß, darunter bzw. daneben die großen Knöpfe, nichts zum Nachtragen.
- Einfacher als live: Die Tags bekommen gleich die **Videozeit**, ein Abgleich entfällt. Tempo und Pause sind egal, gespeichert wird direkt in der Tag-Ebene.
- Nutzen: schnelles Erfassen in einem Durchgang statt Szene für Szene, Üben für Erfasser vor dem ersten echten Einsatz, und Beta-Tester können die Live-Oberfläche ohne laufendes Spiel ausprobieren.
- Reihenfolge: Relive zuerst bauen. Die Oberfläche ist dieselbe, ohne die Schwierigkeiten mit Uhrzeit, Offline-Betrieb und Abgleich. Live kommt dann als zweiter Zeitgeber dazu.
- Optional „Uhr ausblenden“: Videozeit und Spielstand des Streams verdecken, damit sich Relive wie live anfühlt. Nur für Übungszwecke, eher später.

## Schüsse aus dem Saisonmanager (Stand 11.12.2026)

Geprüft am 11.12.2026 an Spiel 58845 (1. FBL Herren) im Browser und im Quellcode des Saisonmanagers (öffentlich, `floorballdeutschland/saisonmanager-api`, Stand v2.13.1).

### Der Saisonmanager macht im Tablet-Modus schon fast das, was wir planen

- Im **Tablet-Modus** tippt das Sekretariat jeden Schuss an (Tabelle `game_shots`, Uhrzeit `tapped_at`), dazu „vorgemerkte Szenen“ (`kind: 'mark'`) und Pfostentreffer (`result: 'post'`). Tore werden mit ihrem Schuss verknüpft.
- Die Videozeit rechnet er **über die Uhrzeit**, genau wie unser Plan (`app/services/stream_timeline.rb`): `Videozeit = tapped_at − Streamstart + Versatz`. Der Streamstart ist `actualStartTime` von YouTube, gespeichert von einem eigenen Stream-Wächter. Der Versatz (Bild läuft der Halle 10–30 s hinterher) wird pro Übertragung **kalibriert**: Jemand stoppt das Video an der richtigen Stelle einer Szene, daraus ergibt sich `offset_seconds`. Ohne Kalibrierung gilt 0.
- Spiele ohne Tablet haben nur `added_at` der Ereignisse, das liegt 1,5 bis über 3 Minuten hinter dem Tor und taugt laut Saisonmanager nicht für Szenen. Deshalb gibt es Highlights nur für Tablet-Spiele.
- `tablet_capture` (Bool) und `tablet_shots_complete` (Bool oder `null`) stehen in `games/{id}.json`. In der 2. FBL war die Tablet-Erfassung in keinem gespeicherten Spiel an, in der 1. FBL teils (58845, 58879).

### Zwei Endpunkte

- **`games/{id}/highlights.json`** (öffentlich mit API-Key, kein Zusatzpaket nötig, 404 ohne Tablet): `video_id`, `calibrated` und Szenen mit `kind` (`goal`, `mark`, `post`), `start`/`end` in Videosekunden (20 s), Team, Abschnitt, Spielzeit, Stand, Schütze und Vorlage. Das Antippen liegt kalibriert 12 s nach `start`, unkalibriert 15 s danach. **Das ist ein fertiger Sync-Vorschlag für alle Tore** (und für Pfostentreffer und vorgemerkte Szenen als Tags).
- **`games/{id}/detailed_stats.json`** (braucht am API-Key das **Zusatzpaket `detailed_stats`**, wird laut Quellcode „individuell vereinbart und von Hand gesetzt“): `complete`, je Team und Drittel Summen (Schüsse, aufs Tor, daneben, geblockt, Pfosten, nach Spielstärke), Torhüter mit Saves und Fangquote, Spieler mit Schüssen, Freischläge mit Position und **jeder einzelne Schuss**: `team`, `period`, `result` (`goal`, `saved`, `missed`, `blocked`, `post`), `x`/`y` (0–1), `shooter`, `event_id` (bei Toren), `situation`, `strength`, `empty_net`, `extra_attacker`, `from_free_hit`, `from_penalty_shot`, `game_time`. Spiel 58845: 79 Schüsse.
- **Lücke:** Die Schüsse tragen weder `tapped_at` noch eine Videozeit, und `game_time` war in 58845 bei allen leer. Die Reihenfolge entspricht aber dem Antippen (sortiert nach `tapped_at`). Ins Video setzen lassen sich also nur Tore (über `highlights`), die übrigen Schüsse nur der Reihe nach.
- **Stand unseres Keys (geprüft 11.12.2026, Spiel 58845):** `highlights.json` liefert HTTP 200 (18 Szenen), `detailed_stats.json` HTTP 403 „Diese Daten sind für diesen API-Schlüssel nicht freigeschaltet.“ Das Zusatzpaket fehlt also, auch für den übergangsweise genutzten Dashboard-Key.
- Die Website selbst holt beides über eine anonyme Sitzung. FloorTag darf das nicht nachahmen, sondern geht über den eigenen Key und den Proxy.

### Was daraus folgt

1. **Zusatzpaket `detailed_stats` für den FloorTag-Key beantragen** (zusammen mit dem eigenen Key, siehe Saisonmanager-API in der CLAUDE.md). Dabei anfragen, ob `detailed_stats` je Schuss die Videosekunde (wie bei `highlights`) und vor allem `tapped_at` mitliefern kann; `tapped_at` hilft auch bei Vereinsstreams, die der Saisonmanager nicht kennt (siehe Bestandsaufnahme unten). Das rechnet der Saisonmanager für Pfosten und Marken schon, für alle Schüsse wäre es dieselbe Rechnung. Möglich als Issue im öffentlichen Repo.
2. **Highlights als Sync-Vorschlag** (gebaut 11.12.2026, siehe „Torszenen aus dem Saisonmanager“ in der CLAUDE.md): In Tablet-Spielen Torpositionen aus `highlights.json` vorschlagen (Antippen = `start` + 12 bzw. 15 s, minus wenige Sekunden bis zum Tor), nur wenn `video_id` zum geladenen Video passt. Unkalibriert mit Hinweis „ungefähr“. Proxy braucht dafür eine eigene, gecachte Abfrage.
3. **Schüsse aus dem Saisonmanager übernehmen:** Liefert der Saisonmanager Videozeiten je Schuss, werden die Schüsse direkt Tags (Code `shot`, Ergebnis `saved` → `on`, `missed` → `off`, `blocked`, `goal`; Pfosten als `off` mit Merkmal Pfosten; Position umrechnen auf `loc`). Ohne Videozeiten: **Relive mit Reihenfolge**. Man tippt im Video nur „Schuss“ pro Team, FloorTag ordnet der Reihe nach den nächsten Saisonmanager-Schuss dieses Teams zu und übernimmt Ergebnis, Schütze und Position; zwischen zwei Toren ist die Zahl der Schüsse bekannt, Abweichungen meldet die Ansicht.
4. **Abgrenzung:** In Tablet-Spielen ist das Live-Tippen von Schüssen in FloorTag doppelte Arbeit. Dort bleiben für die FloorTag-Live-Erfassung Bullys, Ballgewinne, Konter und „Szene merken“. Der eigentliche Platz der FloorTag-Live-Erfassung sind Spiele **ohne** Tablet: 2. FBL, Regionalligen, Jugend, Damen.
5. **Datenmodell angleichen:** Ergebnisse, Marken und Pfosten so benennen, dass sie sich 1:1 auf den Saisonmanager abbilden lassen (`mark` wie dort). Dann lassen sich beide Quellen zusammenführen.
6. **Abgleich unserer Live-Tags in Tablet-Spielen:** Die Torszenen aus `highlights.json` liefern Videozeiten, unsere live getippten Tore die Uhrzeit. Daraus ergibt sich der Versatz ohne eigenen Anker.
7. Statistik: `tablet_shots_complete` bzw. `complete` gilt wie der eigene Haken „Schüsse vollständig“; Vergleich „Saisonmanager: 52 Schüsse, getaggt: 48“.

### Synct der Saisonmanager das Video schon automatisch?

Für Tablet-Spiele **ja, für Tore, Pfosten und vorgemerkte Szenen**: über die Uhrzeit des Antippens und den Streamstart, auf wenige Sekunden genau nach der Kalibrierung. Für die übrigen Schüsse rechnet er nichts öffentlich aus. Für Spiele ohne Tablet nein.

**Einschränkung:** Nur für Übertragungen, die der Saisonmanager selbst kennt. Das sind die Livestreams über den YouTube-Kanal des Verbands, angelegt im Streaming-Bereich des Saisonmanagers (`StreamBroadcast`, gepflegt vom Stream-Wächter, `app/services/stream_watchdog.rb`). Nur für sie speichert er den Streamstart (`actualStartTime`) und die Länge der Aufzeichnung. Ein Link am Spiel auf einen Vereinskanal, Twitch o. Ä. reicht nicht: Dann liefert `highlights.json` `video_id: null` und keine Szenen, obwohl die Schüsse samt `tapped_at` intern vorliegen.

## Spiele mit Tablet-Erfassung (Bestandsaufnahme 11.12.2026)

Geprüft über den lokalen Proxy: alle 223 gespielten Spiele der Ligen von Floorball Deutschland der Saison (1. FBL Herren und Damen, 2. FBL Nord/West und Süd/Ost, FD-Pokal Herren und Damen; die Trophys hatten noch keine Spiele). **18 Spiele** mit Tablet, bei allen sind die Schüsse vollständig, **12** mit Torszenen, davon **4** kalibriert.

| Liga | gespielt | Tablet | mit Torszenen | kalibriert |
|---|---|---|---|---|
| 1. FBL Herren | 77 | 7 | 6 | 3 |
| 1. FBL Damen | 28 | 4 | 4 | 1 |
| 2. FBL Herren Süd/Ost | 24 | 3 | 2 | 0 |
| 2. FBL Herren Nord/West | 46 | 1 | 0 | 0 |
| FD-Pokal Herren | 46 | 1 | 0 | 0 |
| FD-Pokal Damen | 2 | 2 | 0 | 0 |

- **Mit Torszenen, kalibriert:** 58845 (Berlin Rockets – Blau-Weiß 96 Schenefeld, 18 Szenen), 58874 (DJK Holzbüttgen – Floor Fighters Chemnitz, 16), 58763 (Floorball BB United – Dümptener Füchse, Damen, 11), 58856 (Berlin Rockets – Floor Fighters Chemnitz, 7).
- **Mit Torszenen, nicht kalibriert:** 58849, 58868, 58879 (Heimspiele UHC Sparkasse Weißenfels, Herren), 58765, 58773 (Weißenfels, Damen), 58772 (Floorball BB United – MFBC Leipzig, Damen), 58962, 58975 (ESV Ingolstadt Schanzer Ducks). Gute Kandidaten, um `TAP_LAG` und `STREAM_LAG` nachzumessen: 58868 und 58879.
- **Tablet, Video bekannt, aber keine Szenen:** 58869 (DJK Holzbüttgen – Unihockey Igels Dresden), kalibriert; vermutlich Tore nicht mit Schüssen verknüpft.
- **Tablet, Link am Spiel, aber keine Verbandsübertragung:** 58697 (TSV Tollwut Ebersgöns – ETV Piranhhas Hamburg II, 2. FBL Nord/West, YouTube-Livestream), 59663 und 63473 (Weißenfels im Pokal, YouTube), 58971 (USV Halle Saalebiber – FC Rennsteig Avalanche, Twitch).
- **Tablet ohne Link:** 59662 (Berlin Rockets – Blau-Weiß 96 Schenefeld, Pokal Damen).
- Das Tablet hängt am **Heimverein**: alle Tablet-Spiele sind Heimspiele von Weißenfels, Berlin Rockets, Holzbüttgen, BB United, Ingolstadt, Ebersgöns oder Halle.

**Folgerung:** Die Spiele mit Vereinsstream sind genau die Lücke, die FloorTag füllen kann. Liefert `detailed_stats` je Schuss `tapped_at`, rechnet FloorTag die Videozeit selbst: Streamstart über die YouTube Data API (`liveStreamingDetails.actualStartTime`, Key nur im Proxy) oder ohne API über einen Anker von Hand (ein gesetztes Tor ergibt den Versatz, wie bei den Live-Tags). Das ist das stärkste Argument für die Anfrage beim Saisonmanager (Punkt 1 oben).

## Erste Version (MVP)

Reihenfolge: zuerst die gemeinsame Oberfläche als Relive im Video (siehe oben), dann die Live-Seite mit Uhrzeit. Beides nur für freigeschaltete Accounts.

### Seite `live.html`

- Spiel vorher wählen (Spielplan bzw. Spiel-ID). Teams und Ergebnisstruktur werden geladen und lokal gehalten, damit die Seite in der Halle ohne Netz weiterläuft.
- Fürs Handy gebaut: große Knöpfe, eine Hälfte pro Team, fest nach Teamfarbe (nicht nach Spielfeldseite, sonst kippt es beim Seitenwechsel), hoher Kontrast.
- Ablauf der Abschnitte: „Anpfiff“, „Drittelende“, Verlängerung, Penaltyschießen. Der Anpfiff ist der Anker für den Abgleich.
- Knöpfe (Teilmenge des Katalogs in `tags.js`, gleiche Schlüssel):
  - Torschuss mit Ergebnis: aufs Tor (gehalten), daneben, geblockt, Tor (`shot` mit `on`/`off`/`blocked`/`goal`)
  - Bully mit Gewinner (`faceoff`)
  - Ballgewinn (`turnover`)
  - Torhüter raus (Phase, `empty_net`)
  - Strafe, Auszeit (nur als Anker für die Saisonmanager-Ereignisse, siehe unten)
  - **„Szene merken“**: neutrale Marke für „später ansehen“, ohne Code-Bedeutung. Bisher nicht im Katalog, neuer Schlüssel nötig (Vorschlag `mark`).
- „Rückgängig“ für den letzten Tag, Liste zum Korrigieren in der Drittelpause.
- Jeder Tag wird sofort gespeichert (`floortag-live:<Spiel>`), Absturz oder Neuladen dürfen nichts kosten.
- Bildschirm bleibt an (Screen Wake Lock API).

### Datenmodell (Entwurf)

```js
{
  v: 1, game: 58668,
  device: 'a1b2c3',            // zufällige Kennung des Geräts, für spätere Mehrfacherfassung
  role: 'all',                 // Erfassungsbereich, in der ersten Version immer „all“
  clockOffset: 0,              // Abweichung Gerät ↔ Serverzeit in ms (später, siehe unten)
  periods: [{ period: 1, start: 1765468800000, end: 1765470900000 }],
  tags: [{ id: 'l1', key: 'shot', team: 'home', outcome: 'blocked', at: 1765468912345 }]
}
```

### Abgleich in der Spielansicht (Modus Analyse)

- „Live-Erfassung übernehmen“: Versatz pro Drittel.
  - Ist der Drittelbeginn im Sync gesetzt, ergibt sich der Versatz ohne Klick (Anpfiff in Uhrzeit ↔ Drittelbeginn in Videozeit).
  - Sonst „Jetzt setzen“ am Anpfiff im Video.
- Vorschau „Erste drei Tags prüfen“, globaler Feinversatz ±1 s.
- Übernahme in die Tag-Ebene über `mergeTagLayer` (wiederholbar ohne Dubletten). Live-Tags tragen eine eigene ID-Reihe, damit ein zweiter Abgleich sie wiedererkennt.
- Live-Tags in einer Lücke des Videos (vor dem ersten bzw. nach dem letzten Bild, zwischen freien Ankern) werden gemeldet statt still verschoben.
- Logik ohne DOM in einem eigenen Modul (Vorschlag `js/livesync.js`) mit Tests.

## Danach

### Sync aus der Live-Erfassung

- Live-Tore, Strafen und Auszeiten werden nach Reihenfolge, Team und Stand den Ereignissen aus dem Saisonmanager zugeordnet. Anpfiff und Drittelende ergeben die Drittelgrenzen.
- Das ergibt **Vorschläge** für die Sync-Ebene, nie automatisch übernommen („Vorschläge übernehmen“, einzeln abwählbar).
- Live-Tore werden keine eigenen Tags „Tor“, sie sind Anker für die Saisonmanager-Tore. Ein live getipptes `shot`/`goal` bleibt nur, wenn es zusätzlich eine Position bekommt (Schuss-Modul).
- Uneindeutige Zuordnung (Tor vergessen, doppelt getippt) zeigt die Ansicht als offen an.

### Live-Statistik für die Drittelpause

- Schüsse je Ergebnis, Bully-Quote, Ballgewinne pro Drittel und Team, direkt auf der Live-Seite (Grundlage `stats.js`).
- Nutzen auch ganz ohne Video: Spiele ohne Stream, Scouting des Gegners von der Tribüne.

### Mehrere Erfasser

- Jedes Gerät wählt einen **Bereich** (`role`). Am sinnvollsten ist die **Aufteilung nach Team**: Erfasser A tippt alles, was Team A tut (Schüsse, Bullys, Ballgewinne), Erfasser B das Gleiche für Team B. Das passt zum Grundsatz „aus Sicht des handelnden Teams“ und erzeugt keine Dubletten.
- Nicht nach „Schüsse“ und „Saves“ trennen: Ein Save ist derselbe Schuss aus der Gegenperspektive, das würde doppelt zählen bzw. widersprüchliche Ergebnisse erzeugen. Geht nur, wenn einer die Schüsse tippt und der andere nur etwas anderes (z. B. Bullys oder Blöcke auf dem Feld).
- Uhren der Geräte weichen um Sekunden ab: entweder tippt jedes Gerät den Anpfiff selbst (eigener Anker), oder die Seite misst beim Start den Versatz zur Serverzeit (`Date`-Kopf einer API-Antwort, `clockOffset`).
- Zusammenführen über die vorhandene Logik (`mergeTagLayer`), Weg zwischen Geräten über den Account oder eine Datei.

### Block auf dem Feld (noch unentschieden)

- Idee: Vor dem Spiel die Blöcke des eigenen Teams anlegen (Block 1–3, Überzahl, Unterzahl, je mit Spielern). Live ein Umschalter „Auf dem Feld: B1 B2 B3 ÜZ UZ“ als Zustand mit Uhrzeit.
- Gewinn: Aufstellungen bei Toren ergeben sich nach dem Abgleich automatisch (`lineups.js`), damit Plus/Minus, dazu Schüsse und Bullys je Block, Eiszeit je Block.
- Aufwand: Wechsel alle 45–90 s, das ist eine eigene Aufgabe für eine Person und kaum nebenbei zu schaffen. Fliegende Einzelwechsel bildet ein Block nur ungefähr ab (Aufstellungen bleiben im Nachtrag korrigierbar).
- Vorschlag: nicht in der ersten Version, aber im Datenmodell als Phase vorsehen und als eigener Bereich (`role: 'lines'`) für eine zweite Person.

### Offline und Geräte

- Service Worker, damit die Live-Seite nach einmaligem Laden ohne Netz startet (bisher gibt es nur das Manifest).
- **iOS:** Die Home-Bildschirm-App hat einen eigenen `localStorage`, getrennt von Safari. Wer in der App tippt und in Safari abgleicht, findet nichts. Lösung: Abgleich über den Account (wie Stände und Sterne), ohne Account Export und Import der Live-Datei.

### Später denkbar

- YouTube-Livestreams: Die Data API liefert die echte Startzeit (`actualStartTime`). Daraus ein Startwert für den Versatz ohne jeden Anker, genau nur auf etwa ±10 s (Vorlauf, DVR-Schnitt), also nur als Vorschlag. Braucht einen YouTube-Key auf dem Server.
- Kalibrierung der Reaktionszeit aus den Toren, deren Stelle im Sync von Hand gesetzt ist.

## Hinweise

- **Reaktionszeit:** Wer tippt, ist 1–3 s zu spät. Wird der Anker (Anpfiff) ebenfalls live getippt, ist er gleich spät, der Fehler hebt sich weitgehend auf. Der Vorlauf der Clips (Standard 8 s) deckt den Rest ab.
- **Geschnittene Videos:** Fehlen im VOD Pausen, ist der Anker pro Drittel Pflicht; fehlt ein Stück mitten im Drittel, braucht es freie Anker bzw. „nicht im Video“ wie bisher.
- **Wer tippt?** Realistisch nicht der Trainer an der Bande, sondern jemand von der Bank oder Tribüne. Deshalb keine Pflichtfelder, so wenig Knöpfe wie möglich.
- **Datenschutz:** Die erste Version enthält keine Personen. Mit Blöcken werden es Leistungsdaten mit Personenbezug, dann gelten die Regeln der Tag-Ebene (privat, Team, Jugendschutz). Keine neuen Datenflüsse, gespeichert wird lokal bzw. am Account.
