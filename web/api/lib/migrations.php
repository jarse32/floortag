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
    ];
}
