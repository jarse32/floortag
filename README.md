# FloorTag

Synchronisiert Floorball-Spielvideos auf YouTube mit den offiziellen Spieldaten aus dem Saisonmanager (Floorball Deutschland). Daraus entstehen springbare Szenen und YouTube-Kapitelmarken.

Nicht-kommerzielles Hobbyprojekt aus dem Floorball-Dashboard-Ökosystem.

## Lokal starten

Einmalig den API-Key hinterlegen, entweder als Umgebungsvariable `SM_KEY` oder in einer Datei `web/api/config.php` (Vorlage: `web/api/config.example.php`, ist gitignored).

```bash
php -S localhost:8000 -t web
```

Dann `http://localhost:8000/` öffnen und eine Spiel-ID eingeben (Testfall: `58668`) oder direkt `http://localhost:8000/?spiel=58668` aufrufen. Ohne Key lässt sich `fixtures/spiel_58668.json` weiterhin als Datei hineinziehen.

Veröffentlichte Syncs brauchen eine Datenbank. Lokal reicht SQLite (Datei unter `web/api/data/`, gitignored):

```bash
FT_DB_DSN="sqlite:$PWD/web/api/data/lokal.sqlite" php -S localhost:8000 -t web
```

Für die Anmeldung zusätzlich einen gefälschten Mailserver starten; die Mails landen als Dateien im angegebenen Ordner. Danach `http://localhost:8002/anmelden.html` öffnen (in der App: Startkonfiguration `floortag-konto`):

```bash
php tests/fake-smtp.php 18793 /tmp/floortag-mails
```

```bash
FT_DB_DSN="sqlite:$PWD/web/api/data/lokal.sqlite" FT_SMTP_HOST=127.0.0.1 FT_SMTP_PORT=18793 FT_SMTP_SECURE=none FT_MAIL_FROM=noreply@example.org FT_BASE_URL=http://localhost:8002 php -S localhost:8002 -t web
```

Tests (ohne Abhängigkeiten, brauchen keinen echten Key):

```bash
npm test             # Sync-Logik und Kapitelmarken (node --test)
npm run test:proxy   # Proxy gegen einen gefälschten Saisonmanager
npm run test:db      # Datenbank, Migrationen, Syncs, Accounts, Passkeys, Sterne, Stand-Marken, Teams, Zuordnung von Syncs, Stände am Account, Freigaben für Teams, Mailformat (SQLite, braucht PHP mit pdo_sqlite)
```

## Aufbau

- `web/` – alles, was auf den Server kommt: Frontend (ES-Module, kein Build-Schritt) und `api/game.php` als Proxy zum Saisonmanager
- `prototype/` – Single-File-Prototyp (Etappen 1 und 2), wird nicht mehr weiterentwickelt
- `tests/` – Tests für Sync-Logik, Kapitelmarken und Proxy
- `fixtures/` – Testdaten

## Deploy auf All-Inkl (`tag.floorballdashboard.app`)

Einzelne Dateien lassen sich per SSH hochladen, mit Probelauf, Diff und Sicherung der Live-Fassung:

```bash
zsh scripts/deploy.sh --dry-run web/api/status.php
zsh scripts/deploy.sh web/api/status.php
zsh scripts/deploy.sh --rollback web/api/status.php
```

Das Skript lädt nur ausdrücklich genannte Dateien, löscht nichts und lehnt `config.php`, `api/data/` und `api/cache/` ab. Ersteinrichtung von Hand:

1. Im KAS unter „Domain“ → „Subdomain hinzufügen“ die Subdomain `tag` für `floorballdashboard.app` anlegen, Zielverzeichnis z. B. `/floortag/`.
2. Für die Subdomain SSL (Let’s Encrypt) aktivieren und PHP 8.2 oder neuer einstellen.
3. Den **Inhalt** von `web/` per FTP nach `/floortag/` hochladen, ohne den Ordner `api/cache/` mit lokalen Cache-Dateien (nur dessen `.htaccess`). Die versteckten `.htaccess`-Dateien müssen mit, und eine vom Hoster angelegte `index.htm` muss gelöscht werden.
4. Auf dem Server `api/config.php` aus `api/config.example.php` anlegen und den Key sowie die Zugangsdaten der MariaDB-Datenbank (im KAS angelegt, Host `localhost`) eintragen, für die Anmeldung dazu die SMTP-Zugangsdaten eines Postfachs (siehe Vorlage). Veröffentlichte Syncs liegen seit 08.12.2026 in der Datenbank; `api/data/syncs/` enthält nur noch die alten Dateien als Sicherung (übernommen mit `php lib/import-syncs.php` im Ordner `api/`). Beim Hochladen lokale Inhalte von `api/data/` nicht mitnehmen.
5. Prüfen:
   - `https://tag.floorballdashboard.app/api/game.php?id=58668` liefert JSON.
   - `https://tag.floorballdashboard.app/api/config.php` liefert 403.
   - `https://tag.floorballdashboard.app/api/cache/` liefert 403.
   - `https://tag.floorballdashboard.app/api/data/` liefert 403.
   - `https://tag.floorballdashboard.app/api/lib/db.php` liefert 403.
   - `https://tag.floorballdashboard.app/api/status.php` liefert `{"ok":true,"database":"ok","schema":…}`. Der Aufruf bringt das Datenbankschema auf den neuesten Stand, deshalb nach jedem Deploy einmal öffnen.

Daten: Saisonmanager / Floorball Deutschland

## Lizenz

Der Quellcode in diesem Repository steht unter der [MIT-Lizenz](LICENSE).

Die Spieldaten aus dem Saisonmanager (Floorball Deutschland) fallen nicht unter diese Lizenz, ebenso wenig die Testdaten in `fixtures/spiel_58668.json`. Sie enthalten echte Spielerdaten. Die Rechte an diesen Daten liegen bei ihren jeweiligen Inhabern. Das gilt auch für alles, was der Proxy zur Laufzeit abruft und zwischenspeichert.

Ebenfalls ausgenommen sind die eingebundenen Werke Dritter mit eigener Lizenz:

- die Schriften Barlow und Barlow Condensed in `web/fonts/` (SIL Open Font License, siehe `web/fonts/OFL.txt`)
- die Kopie des Open Floorball Vocabulary in `web/vocab/` (CC0)
