<?php
/**
 * Tests für web/api/lib/db.php: Zugangsdaten, Migrationen, Platzhalter.
 * Aufruf im Repo-Wurzelverzeichnis: php tests/db-test.php (bzw. npm run test:db)
 *
 * Ohne weitere Angaben gegen eine SQLite-Datei im Temp-Ordner. Gegen eine lokale, LEERE MariaDB:
 *   FT_DB_TEST_DSN='mysql:host=127.0.0.1;dbname=floortag_test;charset=utf8mb4' FT_DB_USER=… FT_DB_PASS=… php tests/db-test.php
 */

require __DIR__ . '/../web/api/lib/syncs.php';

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
$connect = function () use ($testDsn, $user, $pass): PDO {
    $db = new PDO($testDsn, $user ?: null, $pass ?: null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
    if (ft_db_driver($db) === 'sqlite') $db->exec('PRAGMA foreign_keys = ON'); // wie in ft_db()
    return $db;
};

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

    // ===== Veröffentlichte Syncs (lib/syncs.php) =====
    $sync = fn(int $n) => ['format' => 'floortag-sync', 'periods' => ['1' => ['start' => 1.0, 'end' => 2.0]], 'events' => array_fill(0, $n, ['event_id' => 1, 'video_sec' => 1.5]), 'not_in_video' => [9]];
    $row = sync_create($db, 'abcdefghijk', 58668, str_repeat('a', 64));
    sync_write_version($db, $row, $sync(1));
    $upper = sync_create($db, 'ABCDEFGHIJK', 58668, str_repeat('b', 64));
    check('Video-IDs unterscheiden Groß- und Kleinschreibung', sync_row($db, 'abcdefghijk')['token_hash'] === str_repeat('a', 64)
        && sync_row($db, 'ABCDEFGHIJK')['token_hash'] === str_repeat('b', 64) && sync_row($db, 'Abcdefghijk') === null);
    for ($i = 2; $i <= SYNC_MAX_VERSIONS + 3; $i++) sync_write_version($db, $row, $sync($i));
    $kept = $db->query("SELECT MIN(version) AS lo, MAX(version) AS hi, COUNT(*) AS n FROM sync_versions WHERE video_id = 'abcdefghijk'")->fetch();
    check('Nur die neuesten ' . SYNC_MAX_VERSIONS . ' Versionen bleiben', (int) $kept['n'] === SYNC_MAX_VERSIONS && (int) $kept['lo'] === 4 && (int) $kept['hi'] === SYNC_MAX_VERSIONS + 3, json_encode($kept));
    $v = sync_version($db, 'abcdefghijk', SYNC_MAX_VERSIONS + 3);
    $r = sync_row($db, 'abcdefghijk');
    check('Version und Eintrag stimmen überein', $v['sync']['events'][0]['video_sec'] === 1.5 && $r['latest'] === SYNC_MAX_VERSIONS + 3
        && (int) $db->query("SELECT events FROM syncs WHERE video_id = 'abcdefghijk'")->fetchColumn() === SYNC_MAX_VERSIONS + 4);
    sync_add_proposal($db, 'abcdefghijk', '0000beef', 3, str_repeat('c', 64), [['key' => 'e1', 'old' => 1, 'new' => 2, 'rec' => null]]);
    check('Vorschlag speichern und lesen', sync_proposals($db, 'abcdefghijk')[0]['changes'][0]['new'] === 2);
    $db->exec("DELETE FROM syncs WHERE video_id IN ('abcdefghijk', 'ABCDEFGHIJK')");
    check('Löschen eines Syncs nimmt Versionen und Vorschläge mit', (int) $db->query("SELECT COUNT(*) FROM sync_versions")->fetchColumn() === 0
        && (int) $db->query("SELECT COUNT(*) FROM sync_proposals")->fetchColumn() === 0);
    check('Alte Zeitangaben werden UTC', sync_utc('2026-11-25T13:18:00+01:00') === '2026-11-25T12:18:00Z');

    // ===== Abrufbudget =====
    $hits = 0; for ($i = 0; $i < 5; $i++) $hits += ft_take_budget($db, 'test', 3) ? 1 : 0;
    check('Budget lässt genau das Limit durch', $hits === 3);
    check('Anderer Zweck hat eigenes Budget', ft_take_budget($db, 'anderes', 3));
} finally {
    if ($tmp) { @unlink($tmp); @unlink(substr($tmp, 0, -7)); }
}

// ===== Übernahme aus den alten Dateien (lib/import-syncs.php) =====
if (!getenv('FT_DB_TEST_DSN')) {
    $src = sys_get_temp_dir() . '/ftimport-' . bin2hex(random_bytes(4));
    $dbFile = "$src.sqlite";
    $put = function (string $f, array $d) { @mkdir(dirname($f), 0755, true); file_put_contents($f, json_encode($d)); };
    $s = fn(float $v) => ['format' => 'floortag-sync', 'periods' => ['1' => ['start' => 10.0, 'end' => 20.0]], 'events' => [['event_id' => 1, 'video_sec' => $v]], 'not_in_video' => []];
    $put("$src/xYz-_123456/meta.json", ['game_id' => 99999991, 'video_id' => 'xYz-_123456', 'token_hash' => str_repeat('d', 64), 'versions' => 3, 'created' => '2026-11-25T13:18:00+01:00']);
    $put("$src/xYz-_123456/v2.json", ['version' => 2, 'created' => '2026-11-25T13:20:00+01:00', 'sync' => $s(100.0)]);
    $put("$src/xYz-_123456/v3.json", ['version' => 3, 'created' => '2026-11-26T09:00:00+01:00', 'sync' => $s(105.0)]);
    $put("$src/xYz-_123456/proposals.json", [['id' => 'ab12cd34', 'created' => '2026-11-26T10:00:00+01:00', 'base' => 3, 'sig' => str_repeat('e', 64), 'changes' => [['key' => 'e1', 'old' => 105, 'new' => 110, 'rec' => ['event_id' => 1, 'video_sec' => 110]]]]]);
    $put("$src/index.json", ['xYz-_123456' => ['game_id' => 99999991, 'version' => 3, 'home' => 'Heim', 'guest' => 'Gast', 'league_id' => 2449]]);
    $put("$src/kaputt12345/meta.json", ['video_id' => 'kaputt12345']);
    $run = function (string ...$args) use ($dbFile): array {
        $cmd = 'FT_DB_DSN=' . escapeshellarg("sqlite:$dbFile") . ' php ' . escapeshellarg(__DIR__ . '/../web/api/lib/import-syncs.php') . ' ' . implode(' ', array_map('escapeshellarg', $args)) . ' 2>&1';
        exec($cmd, $out, $code);
        return [$code, implode("\n", $out)];
    };
    $idb = fn() => new PDO("sqlite:$dbFile", null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);

    [$code, $out] = $run('--dry-run', $src);
    check('Übernahme: Probelauf meldet, speichert nichts', str_contains($out, 'Probelauf') && str_contains($out, '1 neu')
        && (int) $idb()->query('SELECT COUNT(*) FROM syncs')->fetchColumn() === 0, $out);
    [$code, $out] = $run($src);
    $i = $idb();
    $row = $i->query("SELECT * FROM syncs WHERE video_id = 'xYz-_123456'")->fetch();
    $vers = $i->query("SELECT version, created FROM sync_versions ORDER BY version")->fetchAll();
    check('Übernahme: Versionen mit Nummern und UTC-Zeiten', $row && (int) $row['latest'] === 3 && $row['token_hash'] === str_repeat('d', 64)
        && $vers === [['version' => 2, 'created' => '2026-11-25T12:20:00Z'], ['version' => 3, 'created' => '2026-11-26T08:00:00Z']]
        && $row['created'] === '2026-11-25T12:18:00Z' && $row['updated'] === '2026-11-26T08:00:00Z', json_encode([$row, $vers]));
    check('Übernahme: Vorschlag und Eckdaten aus dem alten Index', (int) $i->query('SELECT COUNT(*) FROM sync_proposals')->fetchColumn() === 1
        && json_decode($row['game_info'], true)['home'] === 'Heim');
    check('Übernahme: kaputte Einträge gemeldet, Rückgabewert 1', $code === 1 && str_contains($out, 'kaputt12345'), $out);
    $put("$src/xYz-_123456/v4.json", ['version' => 4, 'created' => '2026-12-01T09:00:00+01:00', 'sync' => $s(107.0)]);
    [, $out] = $run($src);
    check('Übernahme wiederholt: nur neue Version kommt dazu', str_contains($out, '1 ergänzt')
        && (int) $idb()->query("SELECT latest FROM syncs")->fetchColumn() === 4 && (int) $idb()->query('SELECT COUNT(*) FROM sync_versions')->fetchColumn() === 3, $out);
    [, $out] = $run($src);
    check('Übernahme ein drittes Mal: ändert nichts', str_contains($out, '1 übersprungen') && (int) $idb()->query('SELECT COUNT(*) FROM sync_versions')->fetchColumn() === 3, $out);
    exec('rm -rf ' . escapeshellarg($src) . ' ' . escapeshellarg($dbFile));
}

if ($fails) { echo "$fails Test(s) fehlgeschlagen\n"; exit(1); }
echo "Alle Datenbank-Tests bestanden\n";
