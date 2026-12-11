# Live-Erfassung während des Spiels (Plan, Stand 11.12.2026)

Noch nicht umgesetzt. Idee: Während des Spiels werden auf dem Handy Ereignisse getippt, nach dem Spiel werden sie mit dem Video abgeglichen und landen als Tags in der Tag-Ebene. Nebenbei entsteht fast der ganze Sync.

## Entscheidungen

- **Erste Version ohne Spielerdaten.** Live zählt nur, *wann* etwas passiert ist und mit welchem Ergebnis (z. B. Schuss aufs Tor, daneben, geblockt). Spieler, Ort und alles Weitere kommen in der Nachbearbeitung über den vorhandenen Nachtrag dazu.
- **Uhrzeit statt Spielzeit.** Jeder Live-Tag trägt die Uhrzeit des Geräts (Epoch-ms, nie lokale Zeit). Live kennt man die Spielzeit nicht verlässlich (Uhr wird gestoppt, ist oft nicht sichtbar). Uhrzeit und Video laufen beide in Echtzeit, also gilt innerhalb eines durchgehenden Videoabschnitts `Videozeit = Uhrzeit + Versatz`.
- **Ein Anker pro Drittel** (der getippte Anpfiff). Mehr braucht es nur bei Sprüngen im Video (Streamabbruch, geschnittene Pausen). Anker an jedem Bully bringen nichts, eine Gerätuhr driftet über ein Spiel nur um Millisekunden.
- **Live-Ebene pro Spiel, nicht pro Video.** Beim Tippen ist das Video noch unbekannt. Die Rohdaten bleiben erhalten, dieselbe Erfassung lässt sich auf mehrere Videos anwenden (Livestream, geschnittenes VOD, zweite Kamera).
- **Grundsatz des Tag-Standards gilt auch live:** jede Szene einmal, aus Sicht des handelnden Teams. Ein Save wird nicht getippt, er ist ein Schuss „aufs Tor“ des Gegners (Gegenperspektive entsteht im Export).

## Erste Version (MVP)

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
