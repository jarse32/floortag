<?php
/**
 * FloorTag – Migrationen des Datenbankschemas
 *
 * Jede Migration bekommt die nächste Nummer und wird nie mehr geändert, wenn sie einmal auf dem Server lief.
 * Änderungen am Schema immer als neue Migration. CREATE TABLE über ft_ddl() (Platzhalter {id}, {ref},
 * {longtext}, {bin}, {table}), damit dasselbe SQL in MariaDB und SQLite läuft. Indexnamen sind in SQLite
 * datenbankweit eindeutig, deshalb mit Tabellennamen davor.
 */

function ft_migrations(): array {
    return [
        // 1: Buchführung der Migrationen selbst
        1 => function (PDO $db): void {
            $db->exec(ft_ddl($db, 'CREATE TABLE schema_migrations (
                version INTEGER NOT NULL PRIMARY KEY,
                applied_at VARCHAR(20) NOT NULL
            ){table}'));
        },

        // 2: Veröffentlichte Syncs (bisher Dateien unter api/data/syncs/) und Abrufbudget
        2 => function (PDO $db): void {
            // Ein Eintrag pro Video; latest = neueste Versionsnummer, events/periods für die Übersicht,
            // game_info = Eckdaten des Spiels als JSON (Teams, Liga, Datum, Ergebnis)
            $db->exec(ft_ddl($db, 'CREATE TABLE syncs (
                video_id VARCHAR(11){bin} NOT NULL PRIMARY KEY,
                game_id INTEGER NOT NULL,
                token_hash CHAR(64) NOT NULL,
                latest INTEGER NOT NULL,
                created VARCHAR(20) NOT NULL,
                updated VARCHAR(20) NOT NULL,
                events INTEGER NOT NULL DEFAULT 0,
                periods INTEGER NOT NULL DEFAULT 0,
                game_info TEXT NULL
            ){table}'));
            $db->exec('CREATE INDEX syncs_game ON syncs (game_id)');
            $db->exec('CREATE INDEX syncs_updated ON syncs (updated)');

            $db->exec(ft_ddl($db, 'CREATE TABLE sync_versions (
                video_id VARCHAR(11){bin} NOT NULL,
                version INTEGER NOT NULL,
                created VARCHAR(20) NOT NULL,
                events INTEGER NOT NULL DEFAULT 0,
                periods INTEGER NOT NULL DEFAULT 0,
                sync {longtext} NOT NULL,
                PRIMARY KEY (video_id, version),
                FOREIGN KEY (video_id) REFERENCES syncs (video_id) ON DELETE CASCADE
            ){table}'));

            $db->exec(ft_ddl($db, 'CREATE TABLE sync_proposals (
                video_id VARCHAR(11){bin} NOT NULL,
                id CHAR(8){bin} NOT NULL,
                created VARCHAR(20) NOT NULL,
                base INTEGER NOT NULL,
                sig CHAR(64) NOT NULL,
                changes {longtext} NOT NULL,
                PRIMARY KEY (video_id, id),
                FOREIGN KEY (video_id) REFERENCES syncs (video_id) ON DELETE CASCADE
            ){table}'));
            $db->exec('CREATE UNIQUE INDEX sync_proposals_sig ON sync_proposals (video_id, sig)');

            $db->exec(ft_ddl($db, 'CREATE TABLE rate_limits (
                bucket VARCHAR(40){bin} NOT NULL,
                win INTEGER NOT NULL,
                hits INTEGER NOT NULL,
                PRIMARY KEY (bucket, win)
            ){table}'));
        },

        // 3: Accounts mit Anmeldung per Link in der E-Mail. Gespeichert wird nur die E-Mail-Adresse (klein geschrieben);
        // Einmal-Codes und Sessions nur als SHA-256-Hash.
        3 => function (PDO $db): void {
            $db->exec(ft_ddl($db, 'CREATE TABLE users (
                id {id},
                email VARCHAR(254){bin} NOT NULL,
                created VARCHAR(20) NOT NULL,
                last_login VARCHAR(20) NOT NULL
            ){table}'));
            $db->exec('CREATE UNIQUE INDEX users_email ON users (email)');
            $db->exec('CREATE INDEX users_last_login ON users (last_login)');

            $db->exec(ft_ddl($db, 'CREATE TABLE login_codes (
                code_hash CHAR(64){bin} NOT NULL PRIMARY KEY,
                email VARCHAR(254){bin} NOT NULL,
                created VARCHAR(20) NOT NULL,
                expires VARCHAR(20) NOT NULL
            ){table}'));
            $db->exec('CREATE INDEX login_codes_expires ON login_codes (expires)');

            $db->exec(ft_ddl($db, 'CREATE TABLE sessions (
                token_hash CHAR(64){bin} NOT NULL PRIMARY KEY,
                user_id {ref} NOT NULL,
                created VARCHAR(20) NOT NULL,
                expires VARCHAR(20) NOT NULL,
                last_seen VARCHAR(20) NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            ){table}'));
            $db->exec('CREATE INDEX sessions_user ON sessions (user_id)');
            $db->exec('CREATE INDEX sessions_expires ON sessions (expires)');
        },

        // 4: Teams mit Rollen (trainer, member) und Einladungslinks (nur als SHA-256-Hash)
        4 => function (PDO $db): void {
            $db->exec(ft_ddl($db, 'CREATE TABLE teams (
                id {id},
                name VARCHAR(80) NOT NULL,
                created VARCHAR(20) NOT NULL
            ){table}'));

            $db->exec(ft_ddl($db, 'CREATE TABLE team_members (
                team_id {ref} NOT NULL,
                user_id {ref} NOT NULL,
                role VARCHAR(10){bin} NOT NULL,
                joined VARCHAR(20) NOT NULL,
                PRIMARY KEY (team_id, user_id),
                FOREIGN KEY (team_id) REFERENCES teams (id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            ){table}'));
            $db->exec('CREATE INDEX team_members_user ON team_members (user_id)');

            $db->exec(ft_ddl($db, 'CREATE TABLE team_invites (
                code_hash CHAR(64){bin} NOT NULL PRIMARY KEY,
                team_id {ref} NOT NULL,
                role VARCHAR(10){bin} NOT NULL,
                created VARCHAR(20) NOT NULL,
                expires VARCHAR(20) NOT NULL,
                FOREIGN KEY (team_id) REFERENCES teams (id) ON DELETE CASCADE
            ){table}'));
            $db->exec('CREATE INDEX team_invites_team ON team_invites (team_id)');
        },

        // 5: Veröffentlichte Syncs einem Account oder einem Team zuordnen (genau eins von beiden).
        // Fällt der Account bzw. das Team weg, verschwindet die Zuordnung; der Bearbeitungsschlüssel gilt weiter.
        5 => function (PDO $db): void {
            $db->exec(ft_ddl($db, 'CREATE TABLE sync_owners (
                video_id VARCHAR(11){bin} NOT NULL PRIMARY KEY,
                user_id {ref} NULL,
                team_id {ref} NULL,
                assigned VARCHAR(20) NOT NULL,
                FOREIGN KEY (video_id) REFERENCES syncs (video_id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
                FOREIGN KEY (team_id) REFERENCES teams (id) ON DELETE CASCADE
            ){table}'));
            $db->exec('CREATE INDEX sync_owners_user ON sync_owners (user_id)');
            $db->exec('CREATE INDEX sync_owners_team ON sync_owners (team_id)');
        },

        // 6: Eigener Stand pro Account, Spiel und Video (Sync-Ebene, Tag-Ebene, Eckdaten als JSON), mit Revision
        // für den Abgleich zwischen Geräten. Nur für den Account selbst lesbar; fällt mit dem Account weg.
        6 => function (PDO $db): void {
            $db->exec(ft_ddl($db, 'CREATE TABLE user_states (
                user_id {ref} NOT NULL,
                game_id INTEGER NOT NULL,
                video_id VARCHAR(11){bin} NOT NULL,
                rev INTEGER NOT NULL,
                updated VARCHAR(20) NOT NULL,
                sync_json {longtext} NULL,
                tags_json {longtext} NULL,
                meta_json {longtext} NULL,
                PRIMARY KEY (user_id, game_id, video_id),
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            ){table}'));
        },

        // 7: Eigenen Stand eines Spiels für ein Team freigeben (nur lesen). Fällt mit dem Stand, dem Account
        // oder dem Team weg; wer austritt, nimmt seine Freigaben mit (ft_team_remove).
        7 => function (PDO $db): void {
            $db->exec(ft_ddl($db, 'CREATE TABLE state_shares (
                user_id {ref} NOT NULL,
                game_id INTEGER NOT NULL,
                video_id VARCHAR(11){bin} NOT NULL,
                team_id {ref} NOT NULL,
                created VARCHAR(20) NOT NULL,
                PRIMARY KEY (user_id, game_id, video_id, team_id),
                FOREIGN KEY (user_id, game_id, video_id) REFERENCES user_states (user_id, game_id, video_id) ON DELETE CASCADE,
                FOREIGN KEY (team_id) REFERENCES teams (id) ON DELETE CASCADE
            ){table}'));
            $db->exec('CREATE INDEX state_shares_team ON state_shares (team_id)');
        },

        // 8: Playlisten (Etappe 6): Zusammenstellungen von Szenen als Momentaufnahmen, JSON wie im Browser.
        // ID kommt aus dem Browser (12 Zeichen), damit Playlisten auch ohne Verbindung entstehen können.
        // team_id und visibility für später (Team- und Community-Playlisten); bisher nur private.
        8 => function (PDO $db): void {
            $db->exec(ft_ddl($db, 'CREATE TABLE playlists (
                user_id {ref} NOT NULL,
                id CHAR(12){bin} NOT NULL,
                team_id {ref} NULL,
                visibility VARCHAR(10){bin} NOT NULL DEFAULT \'private\',
                rev INTEGER NOT NULL,
                updated VARCHAR(20) NOT NULL,
                data_json {longtext} NOT NULL,
                PRIMARY KEY (user_id, id),
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
                FOREIGN KEY (team_id) REFERENCES teams (id) ON DELETE SET NULL
            ){table}'));
            $db->exec('CREATE INDEX playlists_team ON playlists (team_id)');
        },

        // 9: Community-Ebene für Tags: bewusst veröffentlichte Momentaufnahmen ohne Personenbezug, eine Ebene pro Account
        // und Video mit Versionen. Wer veröffentlicht hat, wird nie ausgegeben (user_id nur für Bearbeiten und Löschen).
        // Meldungen (DSA) mit optionaler Kontaktadresse; fallen mit der Ebene weg.
        9 => function (PDO $db): void {
            $db->exec(ft_ddl($db, 'CREATE TABLE community_layers (
                id {id},
                user_id {ref} NOT NULL,
                video_id VARCHAR(11){bin} NOT NULL,
                game_id INTEGER NOT NULL,
                version INTEGER NOT NULL,
                created VARCHAR(20) NOT NULL,
                updated VARCHAR(20) NOT NULL,
                hidden INTEGER NOT NULL DEFAULT 0,
                tags INTEGER NOT NULL,
                goals INTEGER NOT NULL,
                UNIQUE (user_id, video_id),
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            ){table}'));
            $db->exec('CREATE INDEX community_layers_video ON community_layers (video_id)');
            $db->exec('CREATE INDEX community_layers_game ON community_layers (game_id)');
            $db->exec(ft_ddl($db, 'CREATE TABLE community_versions (
                layer_id {ref} NOT NULL,
                version INTEGER NOT NULL,
                created VARCHAR(20) NOT NULL,
                tags INTEGER NOT NULL,
                goals INTEGER NOT NULL,
                data_json {longtext} NOT NULL,
                PRIMARY KEY (layer_id, version),
                FOREIGN KEY (layer_id) REFERENCES community_layers (id) ON DELETE CASCADE
            ){table}'));
            $db->exec(ft_ddl($db, 'CREATE TABLE community_reports (
                id {id},
                layer_id {ref} NOT NULL,
                version INTEGER NOT NULL,
                reason VARCHAR(10){bin} NOT NULL,
                text {longtext} NOT NULL,
                contact VARCHAR(200) NULL,
                created VARCHAR(20) NOT NULL,
                status VARCHAR(10){bin} NOT NULL DEFAULT \'open\',
                FOREIGN KEY (layer_id) REFERENCES community_layers (id) ON DELETE CASCADE
            ){table}'));
            $db->exec('CREATE INDEX community_reports_layer ON community_reports (layer_id)');
        },

        // 10: Community-Playlisten: gefilterte Kopie einer eigenen Playlist für alle (ohne Notizen und Personen-Labels),
        // eine pro Account und Playlist, nur die neueste Version. Meldungen wie bei Community-Tags.
        10 => function (PDO $db): void {
            $db->exec(ft_ddl($db, 'CREATE TABLE community_playlists (
                id {id},
                user_id {ref} NOT NULL,
                playlist_id CHAR(12){bin} NOT NULL,
                name VARCHAR(255) NOT NULL,
                version INTEGER NOT NULL,
                created VARCHAR(20) NOT NULL,
                updated VARCHAR(20) NOT NULL,
                hidden INTEGER NOT NULL DEFAULT 0,
                items INTEGER NOT NULL,
                games INTEGER NOT NULL,
                teams_json TEXT NOT NULL,
                data_json {longtext} NOT NULL,
                UNIQUE (user_id, playlist_id),
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            ){table}'));
            $db->exec('CREATE INDEX community_playlists_updated ON community_playlists (updated)');
            $db->exec(ft_ddl($db, 'CREATE TABLE community_playlist_reports (
                id {id},
                playlist_ref {ref} NOT NULL,
                version INTEGER NOT NULL,
                reason VARCHAR(10){bin} NOT NULL,
                text {longtext} NOT NULL,
                contact VARCHAR(200) NULL,
                created VARCHAR(20) NOT NULL,
                status VARCHAR(10){bin} NOT NULL DEFAULT \'open\',
                FOREIGN KEY (playlist_ref) REFERENCES community_playlists (id) ON DELETE CASCADE
            ){table}'));
            $db->exec('CREATE INDEX community_playlist_reports_ref ON community_playlist_reports (playlist_ref)');
        },

        // 11: Passkeys (WebAuthn) als zweiter Weg zur Anmeldung neben dem Link per Mail. Gespeichert nur der öffentliche
        // Schlüssel (JSON aus wa_cose_key), die Kennung des Passkeys, ein Name und der Zähler; Challenges nur als Hash.
        11 => function (PDO $db): void {
            $db->exec(ft_ddl($db, 'CREATE TABLE passkeys (
                id {id},
                user_id {ref} NOT NULL,
                cred_hash CHAR(64){bin} NOT NULL UNIQUE,
                cred_id TEXT NOT NULL,
                user_handle VARCHAR(32){bin} NOT NULL,
                public_key TEXT NOT NULL,
                sign_count BIGINT NOT NULL DEFAULT 0,
                name VARCHAR(80) NOT NULL,
                backup INTEGER NOT NULL DEFAULT 0,
                created VARCHAR(20) NOT NULL,
                last_used VARCHAR(20) NULL,
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            ){table}'));
            $db->exec('CREATE INDEX passkeys_user ON passkeys (user_id)');
            $db->exec(ft_ddl($db, 'CREATE TABLE passkey_challenges (
                challenge_hash CHAR(64){bin} NOT NULL PRIMARY KEY,
                kind VARCHAR(5){bin} NOT NULL,
                user_id {ref} NULL,
                expires VARCHAR(20) NOT NULL
            ){table}'));
            $db->exec('CREATE INDEX passkey_challenges_expires ON passkey_challenges (expires)');
        },

        // 12: Sterne („Griffbereit“ auf Mein FloorTag): pro Account und Schlüssel ein Eintrag mit den Angaben als JSON.
        // Schlüssel nur als Hash im Primärschlüssel (er kann Umlaute enthalten und lang sein), im Klartext im JSON.
        12 => function (PDO $db): void {
            $db->exec(ft_ddl($db, 'CREATE TABLE favorites (
                user_id {ref} NOT NULL,
                fkey_hash CHAR(64){bin} NOT NULL,
                data_json TEXT NOT NULL,
                created VARCHAR(30) NOT NULL,
                PRIMARY KEY (user_id, fkey_hash),
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            ){table}'));
        },
    ];
}
