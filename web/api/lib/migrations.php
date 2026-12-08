<?php
/**
 * FloorTag – Migrationen des Datenbankschemas
 *
 * Jede Migration bekommt die nächste Nummer und wird nie mehr geändert, wenn sie einmal auf dem Server lief.
 * Änderungen am Schema immer als neue Migration. CREATE TABLE über ft_ddl() (Platzhalter {id}, {ref},
 * {longtext}, {table}), damit dasselbe SQL in MariaDB und SQLite läuft.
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
    ];
}
