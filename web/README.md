# web

Alles, was auf `tag.floorballdashboard.app` hochgeladen wird. Native ES-Module, kein Build-Schritt.

Start im Repo-Wurzelverzeichnis mit `php -S localhost:8000 -t web`, dann `http://localhost:8000/` öffnen.

## Aufbau

- `index.html` – Spielansicht
- `uebersicht.html` – Übersicht: deine Spiele nach Stufen und Liga-Spielpläne
- `api/game.php` – Proxy zum Saisonmanager mit Dateicache (`api/cache/`), Key aus `SM_KEY` oder `api/config.php`
- `api/league.php` – Proxy für den Spielplan einer Liga (kompakt, Cache 1 Stunde)
- `anmelden.html` – Anmelden per Link in der E-Mail, Account ansehen und löschen (`js/login.js`)
- `team.html` – Teams anlegen und verwalten, Einladung annehmen (`js/teams.js`)
- `api/sync.php` – veröffentlichte Syncs pro Video mit Versionen, Vorschlägen und Bearbeitungsschlüssel (Datenbank)
- `api/auth.php` – Accounts: Link anfordern, Code einlösen, Session-Cookie, Abmelden, Löschen
- `api/teams.php` – Teams: anlegen, umbenennen, löschen, Einladungslinks, beitreten, Rollen, austreten
- `api/states.php` – eigener Stand am Account (Sync, Tags, Eckdaten je Spiel und Video) mit Revision für den Abgleich; Freigaben für Teams (`share`/`unshare`, `?geteilt=1`)
- `api/status.php` – Zustand von Datenbank und Schema (nach jedem Deploy aufrufen)
- `api/community.php` – Community-Ebene für Tags und Community-Playlisten: lesen ohne Anmeldung (`?video=`, `?spiele=`, `?id=`, `?playlisten=1`, `?playlist=`), veröffentlichen und zurückziehen angemeldet, melden für alle (Mail an `FLOORTAG_REPORT_TO`)
- `api/playlists.php` – Playlisten am Account (Liste, lesen, `put`/`delete` mit Revision), für ein Team freigeben (`team`), Team-Playlisten anderer (`?team=1`, `?von=…&id=…`, `team_put` für Trainer)
- `api/lib/` – gesperrt: `db.php` (Verbindung, Migrationen, Transaktionen, Budget), `migrations.php`, `syncs.php`, `auth.php`, `teams.php`, `access.php` (wer darf welchen Sync bearbeiten), `states.php` (Stände am Account), `playlists.php` (Playlisten am Account), `community.php` (Community-Ebene, Whitelist), `community-admin.php` (Meldungen, ausblenden, löschen; nur Kommandozeile), `mail.php` (SMTP), `import-syncs.php` (nur Kommandozeile)
- `vocab/` – feste Kopie des Open Floorball Vocabulary (CC0), aktualisieren mit `npm run vocab -- v0.3.1`
- `css/fonts.css`, `fonts/` – selbst gehostete Schriften Barlow und Barlow Condensed (OFL 1.1)
- `css/tokens.css` – Farb- und Schrift-Tokens für Hell- und Dunkelmodus
- `css/app.css` – Layout und Komponenten
- `js/main.js` – Einstieg: Spiel laden (per ID, Datei oder `?spiel=`), Event-Handler, Tastatur
- `js/state.js` – Zustand (gespeichert) und UI-Zustand
- `js/format.js` – reine Helfer: Zeitformate, Escaping, Video-ID
- `js/game.js` – Saisonmanager-Daten: Ereignisse, Abschnitte, Beschriftungen
- `js/sync.js` – Sync-Logik: Anker, Interpolation, Grenzen, Vorschläge
- `js/chapters.js` – YouTube-Kapitelmarken
- `js/storage.js` – localStorage und Sync-Datei
- `js/tags.js` – eigene Tags: Standard-Katalog, Bearbeiten, Penaltyschießen (siehe docs/tag-standard.md)
- `js/help.js` – Anleitung je Modus (Texte, einmalig automatisch)
- `js/cloudmerge.js` – Abgleich des eigenen Stands zwischen Geräten (Dreiwege pro Eintrag, ohne DOM)
- `js/cloud.js` – Abgleich mit `api/states.php`: beim Öffnen eines Spiels, nach dem Speichern, in Übersicht und Szenen
- `js/teamsharepanel.js` – Bereich „Im Team teilen“ in der Spielansicht
- `js/community.js` – Community-Ebene ohne DOM: Filter ohne Personenbezug (`communityLayer`), gleiche Regeln wie der Server
- `js/communitystore.js`, `js/communitypanel.js` – Zugriff auf `api/community.php` und Bereich „Für die Community veröffentlichen“
- `js/playlist.js` – Playlisten ohne DOM: Momentaufnahmen von Szenen, Bearbeiten, Aufräumen, Abgleich (`planPlaylist`)
- `js/playliststore.js` – Playlisten im localStorage (`floortag-playlist:<ID>`) und Abgleich mit `api/playlists.php`
- `js/account.js` – Account: Abfrage und Aktionen über `api/auth.php`, Knopf „Account“ in den Kopfzeilen (`[data-account]`, nur angemeldet)
- `js/overview.js` – Übersichtsseite
- `js/schedule.js` – Spielplan nach Spieltagen (Gruppieren, Startspieltag)
- `js/progress.js` – Fortschritt eines Spiels in Stufen (für die Übersicht)
- `js/publish.js` – Sync veröffentlichen, beim Laden übernehmen oder anbieten
- `js/share.js` – Teilen-Link für den Modus Ansehen (Stand komprimiert im #-Teil der Adresse)
- `js/lineups.js` – Aufstellung bei Toren („auf dem Feld“) für Plus/Minus
- `js/stats.js` – Statistik je Team und Abschnitt (Schüsse, Torhüter, Bully, Überzahl …) und Kopierformat
- `js/phases.js` – Über- und Unterzahlphasen aus den Strafen (Regeln wie im Dashboard)
- `js/export.js` – Clip-Modell und Export für Videoanalyse (Sportscode-XML, CSV) und Schnitt (EDL)
- `js/player.js` – YouTube-IFrame-API
- `js/render.js` – Darstellung
