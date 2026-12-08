<?php
/**
 * FloorTag – Datenbankzugriff (Etappe 4)
 *
 * Auf dem Hosting MariaDB bei All-Inkl, in den Tests SQLite. Deshalb:
 * - Zugriff nur über PDO mit vorbereiteten Abfragen.
 * - SQL portabel halten; was sich unterscheidet, steht als Platzhalter in den Migrationen (ft_ddl).
 * - Zeiten als ISO-8601 in UTC aus PHP (ft_now), keine Datumsfunktionen der Datenbank.
 *
 * Zugangsdaten (nie im Repo, nie in Logs):
 * - Hosting: Konstanten FLOORTAG_DB_HOST, FLOORTAG_DB_NAME, FLOORTAG_DB_USER, FLOORTAG_DB_PASS in api/config.php
 * - lokal: Umgebungsvariablen FT_DB_HOST, FT_DB_NAME, FT_DB_USER, FT_DB_PASS
 * - Tests: FT_DB_DSN (z. B. sqlite:/tmp/floortag.sqlite), dann gelten nur FT_DB_USER und FT_DB_PASS
 *
 * Das Schema wird beim ersten Zugriff einer Anfrage auf den neuesten Stand gebracht (ft_migrate).
 * Nach einem Deploy reicht deshalb ein Aufruf von api/status.php.
 */

if (is_file(__DIR__ . '/../config.php')) require_once __DIR__ . '/../config.php';
require_once __DIR__ . '/migrations.php';

final class FtDbNotConfigured extends RuntimeException {}

// Einstellung aus Umgebungsvariable (lokal, Tests) oder Konstante (config.php auf dem Hosting).
// Leerzeichen am Rand fallen weg (beim Kopieren aus dem KAS passiert, 08.12.2026), außer beim Passwort.
function ft_db_setting(string $env, string $const, bool $trim = true): string {
    $v = getenv($env);
    if ($v === false || $v === '') $v = defined($const) ? (string) constant($const) : '';
    return $trim ? trim($v) : $v;
}

// [dsn, user, pass] oder FtDbNotConfigured
function ft_db_config(): array {
    $user = ft_db_setting('FT_DB_USER', 'FLOORTAG_DB_USER');
    $pass = ft_db_setting('FT_DB_PASS', 'FLOORTAG_DB_PASS', false);
    $dsn = getenv('FT_DB_DSN');
    if ($dsn !== false && $dsn !== '') return [$dsn, $user, $pass];
    $host = ft_db_setting('FT_DB_HOST', 'FLOORTAG_DB_HOST') ?: 'localhost';
    $name = ft_db_setting('FT_DB_NAME', 'FLOORTAG_DB_NAME');
    if ($name === '' || $user === '') throw new FtDbNotConfigured('Datenbank ist noch nicht eingerichtet');
    return ["mysql:host=$host;dbname=$name;charset=utf8mb4", $user, $pass];
}

// Verbindung (einmal pro Anfrage), Schema auf neuestem Stand
function ft_db(): PDO {
    static $db = null;
    if ($db) return $db;
    [$dsn, $user, $pass] = ft_db_config();
    $db = new PDO($dsn, $user ?: null, $pass ?: null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    if (ft_db_driver($db) === 'sqlite') {
        $db->exec('PRAGMA foreign_keys = ON');
        $db->exec('PRAGMA busy_timeout = 5000');
    } else {
        $db->exec("SET time_zone = '+00:00'");
    }
    ft_migrate($db);
    return $db;
}

function ft_db_driver(PDO $db): string { return $db->getAttribute(PDO::ATTR_DRIVER_NAME); }

// Jetzt als ISO-8601 in UTC, z. B. 2026-12-08T14:03:00Z
function ft_now(): string { return gmdate('Y-m-d\TH:i:s\Z'); }

// Platzhalter für Unterschiede zwischen MariaDB und SQLite in CREATE TABLE
function ft_ddl(PDO $db, string $sql): string {
    $mysql = ft_db_driver($db) === 'mysql';
    return strtr($sql, [
        '{id}' => $mysql ? 'BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT',
        '{ref}' => $mysql ? 'BIGINT UNSIGNED' : 'INTEGER',      // Fremdschlüssel auf {id}
        '{longtext}' => $mysql ? 'MEDIUMTEXT' : 'TEXT',          // z. B. JSON eines Syncs (bis 16 MB)
        '{bin}' => $mysql ? ' CHARACTER SET ascii COLLATE ascii_bin' : '', // Groß-/Kleinschreibung zählt (YouTube-IDs)
        '{table}' => $mysql ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci' : '',
    ]);
}

// Stand des Schemas: höchste eingespielte Migration, 0 bei leerer Datenbank
function ft_schema_version(PDO $db): int {
    try {
        return (int) $db->query('SELECT MAX(version) FROM schema_migrations')->fetchColumn();
    } catch (PDOException $e) {
        return 0; // Tabelle gibt es noch nicht
    }
}

// Spielt fehlende Migrationen der Reihe nach ein; gibt den neuen Stand zurück.
// Gleichzeitige Anfragen: MariaDB über GET_LOCK, SQLite über BEGIN IMMEDIATE. Danach wird neu gelesen,
// damit keine Migration doppelt läuft.
function ft_migrate(PDO $db): int {
    $migrations = ft_migrations();
    $latest = max(array_keys($migrations));
    if (ft_schema_version($db) >= $latest) return $latest; // üblicher Fall: eine Abfrage pro Anfrage

    $mysql = ft_db_driver($db) === 'mysql';
    if ($mysql && (int) $db->query("SELECT GET_LOCK('floortag_migrate', 15)")->fetchColumn() !== 1) {
        throw new RuntimeException('Schema wird gerade aktualisiert');
    }
    try {
        ksort($migrations);
        foreach ($migrations as $version => $migrate) {
            if ($version <= ft_schema_version($db)) continue;
            // In MariaDB beendet DDL jede Transaktion; dort schützt die Sperre, in SQLite die Transaktion
            if (!$mysql) $db->exec('BEGIN IMMEDIATE');
            try {
                if ($version > ft_schema_version($db)) {
                    $migrate($db);
                    $db->prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')->execute([$version, ft_now()]);
                }
                if (!$mysql) $db->exec('COMMIT');
            } catch (Throwable $e) {
                if (!$mysql) $db->exec('ROLLBACK');
                throw $e;
            }
        }
    } finally {
        if ($mysql) $db->query("SELECT RELEASE_LOCK('floortag_migrate')");
    }
    return ft_schema_version($db);
}

// Führt $fn in einer Transaktion aus und gibt sein Ergebnis zurück. SQLite sperrt mit BEGIN IMMEDIATE gleich
// die ganze Datenbank; in MariaDB sperrt man die betroffene Zeile mit SELECT … . ft_for_update($db).
function ft_transaction(PDO $db, callable $fn): mixed {
    $db->exec(ft_db_driver($db) === 'sqlite' ? 'BEGIN IMMEDIATE' : 'START TRANSACTION');
    try {
        $result = $fn($db);
        $db->exec('COMMIT');
        return $result;
    } catch (Throwable $e) {
        $db->exec('ROLLBACK');
        throw $e;
    }
}
function ft_for_update(PDO $db): string { return ft_db_driver($db) === 'mysql' ? ' FOR UPDATE' : ''; }

// Abrufbudget pro Zeitfenster für alle zusammen (keine IP-Adressen): true, solange noch etwas frei ist
function ft_take_budget(PDO $db, string $bucket, int $limit, int $windowSec = 60): bool {
    $win = intdiv(time(), $windowSec);
    try {
        return ft_transaction($db, function (PDO $db) use ($bucket, $limit, $win): bool {
            $st = $db->prepare('SELECT hits FROM rate_limits WHERE bucket = ? AND win = ?' . ft_for_update($db));
            $st->execute([$bucket, $win]);
            $hits = $st->fetchColumn();
            if ($hits === false) {
                $db->prepare('DELETE FROM rate_limits WHERE bucket = ? AND win < ?')->execute([$bucket, $win]);
                $db->prepare('INSERT INTO rate_limits (bucket, win, hits) VALUES (?, ?, 1)')->execute([$bucket, $win]);
                return true;
            }
            if ((int) $hits >= $limit) return false;
            $db->prepare('UPDATE rate_limits SET hits = hits + 1 WHERE bucket = ? AND win = ?')->execute([$bucket, $win]);
            return true;
        });
    } catch (PDOException $e) {
        return true; // zwei gleichzeitige erste Anfragen im Fenster: nicht blockieren
    }
}
