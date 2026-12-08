<?php
/**
 * Tests für web/api/lib/db.php: Zugangsdaten, Migrationen, Platzhalter.
 * Aufruf im Repo-Wurzelverzeichnis: php tests/db-test.php (bzw. npm run test:db)
 *
 * Ohne weitere Angaben gegen eine SQLite-Datei im Temp-Ordner. Gegen eine lokale, LEERE MariaDB:
 *   FT_DB_TEST_DSN='mysql:host=127.0.0.1;dbname=floortag_test;charset=utf8mb4' FT_DB_USER=… FT_DB_PASS=… php tests/db-test.php
 */

require __DIR__ . '/../web/api/lib/db.php';

$fails = 0;
function check(string $name, bool $ok, string $detail = ''): void {
    global $fails;
    echo ($ok ? 'ok    ' : 'FEHLER ') . $name . ($ok || $detail === '' ? '' : ": $detail") . "\n";
    if (!$ok) $fails++;
}
function clear_env(): void { foreach (['FT_DB_DSN', 'FT_DB_HOST', 'FT_DB_NAME', 'FT_DB_USER', 'FT_DB_PASS'] as $k) putenv($k); }

$testDsn = getenv('FT_DB_TEST_DSN') ?: '';
$user = getenv('FT_DB_USER') ?: '';
$pass = getenv('FT_DB_PASS') ?: '';

// ===== Zugangsdaten =====
clear_env();
if (!defined('FLOORTAG_DB_NAME')) {
    try { ft_db_config(); check('Ohne Zugangsdaten: nicht eingerichtet', false, 'keine Ausnahme'); }
    catch (FtDbNotConfigured $e) { check('Ohne Zugangsdaten: nicht eingerichtet', true); }
} else {
    echo "--    Ohne Zugangsdaten übersprungen (config.php setzt FLOORTAG_DB_NAME)\n";
}

putenv('FT_DB_NAME=d0123456'); putenv('FT_DB_USER=d0123456'); putenv('FT_DB_PASS=geheim');
[$dsn, $u, $p] = ft_db_config();
check('MariaDB-DSN aus Umgebungsvariablen, Host Standard localhost', $dsn === 'mysql:host=localhost;dbname=d0123456;charset=utf8mb4' && $u === 'd0123456' && $p === 'geheim', $dsn);
putenv('FT_DB_NAME=d0123456 '); putenv('FT_DB_USER= d0123456 '); putenv('FT_DB_PASS= geheim ');
[$dsn, $u, $p] = ft_db_config();
check('Leerzeichen am Rand von Name und Benutzer fallen weg, beim Passwort nicht', $dsn === 'mysql:host=localhost;dbname=d0123456;charset=utf8mb4' && $u === 'd0123456' && $p === ' geheim ', "$dsn|$u|$p");
putenv('FT_DB_DSN=sqlite::memory:');
[$dsn] = ft_db_config();
check('FT_DB_DSN hat Vorrang', $dsn === 'sqlite::memory:', $dsn);
clear_env();

// ===== Migrationen =====
$migrations = ft_migrations();
check('Migrationen lückenlos ab 1 nummeriert', array_keys($migrations) === range(1, count($migrations)));
$latest = count($migrations);

$tmp = null;
if ($testDsn === '') { $tmp = tempnam(sys_get_temp_dir(), 'ftdb') . '.sqlite'; $testDsn = "sqlite:$tmp"; }
$connect = fn() => new PDO($testDsn, $user ?: null, $pass ?: null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);

try {
    $db = $connect();
    check('Leere Datenbank hat Schema 0', ft_schema_version($db) === 0);
    check("Migrieren bringt das Schema auf $latest", ft_migrate($db) === $latest && ft_schema_version($db) === $latest);
    $rows = $db->query('SELECT version, applied_at FROM schema_migrations ORDER BY version')->fetchAll();
    check('Jede Migration einmal verbucht', array_column($rows, 'version') == range(1, $latest), json_encode($rows));
    check('Zeitpunkt als ISO-8601 in UTC', (bool) preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/', $rows[0]['applied_at']), $rows[0]['applied_at']);

    $second = $connect(); // zweite Anfrage
    check('Zweites Migrieren ändert nichts', ft_migrate($second) === $latest
        && (int) $second->query('SELECT COUNT(*) FROM schema_migrations')->fetchColumn() === $latest);

    // Über ft_db() wie in einer echten Anfrage
    putenv("FT_DB_DSN=$testDsn"); if ($user) putenv("FT_DB_USER=$user"); if ($pass) putenv("FT_DB_PASS=$pass");
    $viaApi = ft_db();
    check('ft_db() verbindet und liefert das aktuelle Schema', ft_schema_version($viaApi) === $latest);
    check('ft_db() verbindet nur einmal pro Anfrage', ft_db() === $viaApi);
    clear_env();

    // Platzhalter
    $ddl = ft_ddl($db, 'CREATE TABLE t (id {id}, ref {ref}, body {longtext}){table}');
    $want = ft_db_driver($db) === 'mysql'
        ? 'CREATE TABLE t (id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, ref BIGINT UNSIGNED, body MEDIUMTEXT) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
        : 'CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, ref INTEGER, body TEXT)';
    check('Platzhalter für ' . ft_db_driver($db), $ddl === $want, $ddl);
    $db->exec($ddl);
    $db->prepare('INSERT INTO t (ref, body) VALUES (?, ?)')->execute([1, str_repeat('ä', 70000)]);
    check('Tabelle aus Platzhaltern nutzbar, Umlaute und lange Texte bleiben erhalten',
        mb_strlen($db->query('SELECT body FROM t')->fetchColumn()) === 70000 && (int) $db->lastInsertId() === 1);
    $db->exec('DROP TABLE t');
} finally {
    if ($tmp) { @unlink($tmp); @unlink(substr($tmp, 0, -7)); }
}

if ($fails) { echo "$fails Test(s) fehlgeschlagen\n"; exit(1); }
echo "Alle Datenbank-Tests bestanden\n";
