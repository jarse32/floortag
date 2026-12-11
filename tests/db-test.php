<?php
/**
 * Tests für web/api/lib/db.php: Zugangsdaten, Migrationen, Platzhalter.
 * Aufruf im Repo-Wurzelverzeichnis: php tests/db-test.php (bzw. npm run test:db)
 *
 * Ohne weitere Angaben gegen eine SQLite-Datei im Temp-Ordner. Gegen eine lokale, LEERE MariaDB:
 *   FT_DB_TEST_DSN='mysql:host=127.0.0.1;dbname=floortag_test;charset=utf8mb4' FT_DB_USER=… FT_DB_PASS=… php tests/db-test.php
 */

require __DIR__ . '/../web/api/lib/syncs.php';
require __DIR__ . '/../web/api/lib/auth.php';
require __DIR__ . '/../web/api/lib/access.php';
require __DIR__ . '/../web/api/lib/states.php';
require __DIR__ . '/../web/api/lib/playlists.php';
require __DIR__ . '/../web/api/lib/community.php';
require __DIR__ . '/../web/api/lib/mail.php';
require __DIR__ . '/../web/api/lib/passkeys.php';
require __DIR__ . '/../web/api/lib/favorites.php';

$fails = 0;
function check(string $name, bool $ok, string $detail = ''): void {
    global $fails;
    echo ($ok ? 'ok    ' : 'FEHLER ') . $name . ($ok || $detail === '' ? '' : ": $detail") . "\n";
    if (!$ok) $fails++;
}
function clear_env(): void { foreach (['FT_DB_DSN', 'FT_DB_HOST', 'FT_DB_NAME', 'FT_DB_USER', 'FT_DB_PASS'] as $k) putenv($k); }


// ===== Nachgebauter Authenticator für die Passkey-Tests =====
final class CborBytes { public function __construct(public string $b) {} }
function cbor_head(int $major, int $n): string {
    if ($n < 24) return chr(($major << 5) | $n);
    if ($n < 256) return chr(($major << 5) | 24) . chr($n);
    if ($n < 65536) return chr(($major << 5) | 25) . pack('n', $n);
    return chr(($major << 5) | 26) . pack('N', $n);
}
function cbor_enc(mixed $v): string {
    if ($v instanceof CborBytes) return cbor_head(2, strlen($v->b)) . $v->b;
    if (is_int($v)) return $v >= 0 ? cbor_head(0, $v) : cbor_head(1, -1 - $v);
    if (is_string($v)) return cbor_head(3, strlen($v)) . $v;
    if (is_array($v)) { $o = cbor_head(5, count($v)); foreach ($v as $k => $x) $o .= cbor_enc($k) . cbor_enc($x); return $o; }
    throw new Exception('cbor');
}
// Authenticator mit ES256 oder RS256; $flags Standard UP|UV|BE
final class FakeAuthenticator {
    public $key; public string $credId; public int $count = 0; public array $cose;
    public function __construct(public string $alg = 'ES256', public string $rpId = 'tag.example', public string $origin = 'https://tag.example') {
        $this->key = $alg === 'ES256' ? openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC])
            : openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        $d = openssl_pkey_get_details($this->key);
        $this->cose = $alg === 'ES256'
            ? [1 => 2, 3 => -7, -1 => 1, -2 => new CborBytes(str_pad($d['ec']['x'], 32, "\0", STR_PAD_LEFT)), -3 => new CborBytes(str_pad($d['ec']['y'], 32, "\0", STR_PAD_LEFT))]
            : [1 => 3, 3 => -257, -1 => new CborBytes($d['rsa']['n']), -2 => new CborBytes($d['rsa']['e'])];
        $this->credId = random_bytes(20);
    }
    private function cdj(string $type, string $challenge, ?string $origin = null): string {
        return json_encode(['type' => $type, 'challenge' => $challenge, 'origin' => $origin ?? $this->origin, 'crossOrigin' => false]);
    }
    public function create(array $options, int $flags = 0x1d, ?string $origin = null): array {
        $ad = hash('sha256', $this->rpId, true) . chr($flags | 0x40) . pack('N', $this->count)
            . hex2bin('fbfc3007154e4ecc8c0b6e020557d7bd') . pack('n', strlen($this->credId)) . $this->credId . cbor_enc($this->cose);
        $att = cbor_enc(['fmt' => 'none', 'attStmt' => [], 'authData' => new CborBytes($ad)]);
        return ['id' => wa_b64u_encode($this->credId), 'type' => 'public-key', 'response' => [
            'clientDataJSON' => wa_b64u_encode($this->cdj('webauthn.create', $options['challenge'], $origin)), 'attestationObject' => wa_b64u_encode($att)]];
    }
    public function get(array $options, string $handle, int $flags = 0x1d, ?string $rpId = null): array {
        if ($this->count) $this->count++;
        $ad = hash('sha256', $rpId ?? $this->rpId, true) . chr($flags) . pack('N', $this->count);
        $cdj = $this->cdj('webauthn.get', $options['challenge']);
        openssl_sign($ad . hash('sha256', $cdj, true), $sig, $this->key, OPENSSL_ALGO_SHA256);
        return ['id' => wa_b64u_encode($this->credId), 'type' => 'public-key', 'response' => [
            'clientDataJSON' => wa_b64u_encode($cdj), 'authenticatorData' => wa_b64u_encode($ad), 'signature' => wa_b64u_encode($sig), 'userHandle' => $handle]];
    }
}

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

    // ===== Accounts (lib/auth.php) =====
    check('Adressen: klein, getrimmt, ungültige abgelehnt', ft_normalize_email(' A.B@Example.ORG ') === 'a.b@example.org'
        && ft_normalize_email('kein-at') === null && ft_normalize_email("a@b.de\r\nBcc: x@y.de") === null);
    $sentMails = [];
    $send = function ($to, $subject, $text) use (&$sentMails) { $sentMails[] = [$to, $subject, $text]; };
    check('Anmeldelink anfordern', ft_login_request($db, 'Spieler@Example.org', $send, 'https://tag.example/') === 'sent'
        && $sentMails[0][0] === 'spieler@example.org' && str_contains($sentMails[0][2], 'https://tag.example/anmelden.html#code='));
    preg_match('/#code=([\w-]+)/', $sentMails[0][2], $m);
    $r = ft_login_verify($db, $m[1]);
    check('Code einlösen legt Account an', $r && $r['user']['email'] === 'spieler@example.org' && strlen($r['token']) === 43);
    check('Code nur einmal', ft_login_verify($db, $m[1]) === null && ft_login_verify($db, '') === null && ft_login_verify($db, 'falsch') === null);
    check('Session findet den Account', ft_session_user($db, $r['token'])['email'] === 'spieler@example.org' && ft_session_user($db, 'falsch') === null);
    // Abgelaufener Code
    ft_login_request($db, 'spieler@example.org', $send, 'https://tag.example');
    preg_match('/#code=([\w-]+)/', end($sentMails)[2], $m2);
    $db->prepare('UPDATE login_codes SET expires = ? WHERE code_hash = ?')->execute([ft_iso(time() - 1), hash('sha256', $m2[1])]);
    check('Abgelaufener Code gilt nicht', ft_login_verify($db, $m2[1]) === null);
    // Gleiche Adresse meldet sich erneut an: derselbe Account, zweite Session
    ft_login_request($db, 'spieler@example.org', $send, 'https://tag.example');
    preg_match('/#code=([\w-]+)/', end($sentMails)[2], $m3);
    check('Viertes Anfordern in der Stunde wird still begrenzt', ft_login_request($db, 'spieler@example.org', $send, 'x') === 'limited' && count($sentMails) === 3);
    $r2 = ft_login_verify($db, $m3[1]);
    check('Zweite Anmeldung: gleicher Account', $r2['user']['id'] === $r['user']['id'] && (int) $db->query('SELECT COUNT(*) FROM sessions')->fetchColumn() === 2);
    // Verlängerung: last_seen älter als ein Tag
    $db->prepare('UPDATE sessions SET last_seen = ?, expires = ? WHERE token_hash = ?')->execute([ft_iso(time() - 2 * 86400), ft_iso(time() + 3600), hash('sha256', $r['token'])]);
    ft_session_user($db, $r['token'], $renewed);
    $exp = $db->query("SELECT expires FROM sessions WHERE token_hash = '" . hash('sha256', $r['token']) . "'")->fetchColumn();
    check('Genutzte Session verlängert sich', $renewed > time() + 89 * 86400 && $exp > ft_iso(time() + 89 * 86400));
    $db->prepare('UPDATE sessions SET expires = ? WHERE token_hash = ?')->execute([ft_iso(time() - 1), hash('sha256', $r2['token'])]);
    check('Abgelaufene Session gilt nicht', ft_session_user($db, $r2['token']) === null);
    ft_logout($db, $r['token']);
    check('Abmelden beendet die Session', ft_session_user($db, $r['token']) === null);
    // Mail scheitert: Code wird wieder entfernt
    $before = (int) $db->query('SELECT COUNT(*) FROM login_codes')->fetchColumn();
    try { ft_login_request($db, 'neu@example.org', function () { throw new FtMailError('x'); }, 'x'); check('Fehler beim Versand kommt an', false); }
    catch (FtMailError $e) { check('Fehler beim Versand: kein Code bleibt liegen', (int) $db->query('SELECT COUNT(*) FROM login_codes')->fetchColumn() === $before); }
    // Aufräumen: ein Jahr ungenutzt
    ft_login_request($db, 'alt@example.org', $send, 'x');
    preg_match('/#code=([\w-]+)/', end($sentMails)[2], $m4);
    $old = ft_login_verify($db, $m4[1]);
    $db->prepare('UPDATE users SET last_login = ? WHERE id = ?')->execute([ft_iso(time() - 366 * 86400), $old['user']['id']]);
    ft_auth_cleanup($db);
    check('Aufräumen: ungenutzter Account samt Session weg, aktiver bleibt',
        ft_user_by_email($db, 'alt@example.org') === null && ft_session_user($db, $old['token']) === null && ft_user_by_email($db, 'spieler@example.org') !== null
        && (int) $db->query('SELECT COUNT(*) FROM login_codes WHERE expires <= ' . $db->quote(ft_iso(time())))->fetchColumn() === 0);
    ft_auth_cleanup($db, time() + 7200);
    check('Aufräumen: alte Mail-Budgets (Hashes der Adressen) weg', (int) $db->query("SELECT COUNT(*) FROM rate_limits WHERE bucket LIKE 'login:%'")->fetchColumn() === 0);
    $u = ft_user_by_email($db, 'spieler@example.org');
    ft_delete_user($db, $u['id']);
    check('Account löschen', ft_user_by_email($db, 'spieler@example.org') === null && (int) $db->query('SELECT COUNT(*) FROM sessions WHERE user_id = ' . (int) $u['id'])->fetchColumn() === 0);

    // ===== Teams (lib/teams.php) =====
    $mk = function (string $email) use ($db): int {
        $db->prepare('INSERT INTO users (email, created, last_login) VALUES (?, ?, ?)')->execute([$email, ft_now(), ft_now()]);
        return (int) $db->lastInsertId();
    };
    $err = function (callable $f): ?int { try { $f(); return null; } catch (FtTeamError $e) { return $e->status; } };
    [$tA, $tB, $tC] = [$mk('trainer@example.org'), $mk('mitglied@example.org'), $mk('dritte@example.org')];
    $team = ft_team_create($db, $tA, "  Herren\t1  ");
    $mine = ft_teams_of($db, $tA);
    check('Team anlegen: Name bereinigt, Ersteller ist Trainer', count($mine) === 1 && $mine[0]['name'] === 'Herren 1' && $mine[0]['role'] === 'trainer'
        && $mine[0]['members'][0]['email'] === 'trainer@example.org' && $mine[0]['members'][0]['me'] === true);
    check('Teamname leer oder zu lang abgelehnt', $err(fn() => ft_team_create($db, $tA, '   ')) === 400 && $err(fn() => ft_team_create($db, $tA, str_repeat('x', 81))) === 400);
    $inv = ft_team_invite($db, $tA, $team, 'member');
    check('Einladung: nur Hash gespeichert, Info ohne Anmeldung', (int) $db->query("SELECT COUNT(*) FROM team_invites WHERE code_hash = " . $db->quote(hash('sha256', $inv['code'])))->fetchColumn() === 1
        && ft_team_invite_info($db, $inv['code'])['name'] === 'Herren 1' && ft_team_invite_info($db, 'falsch') === null);
    check('Nur Trainer laden ein', $err(fn() => ft_team_invite($db, $tB, $team, 'member')) === 404);
    $j = ft_team_join($db, $tB, $inv['code']);
    check('Beitreten als Mitglied, zweimal ändert nichts', $j['role'] === 'member' && ft_team_join($db, $tB, $inv['code'])['role'] === 'member' && ft_team_count($db, $team) === 2);
    $theirs = ft_teams_of($db, $tB);
    check('Mitglieder sehen keine Adressen und Einladungen', !isset($theirs[0]['members']) && !isset($theirs[0]['invites']) && $theirs[0]['members_count'] === 2);
    check('Mitglieder dürfen nicht verwalten', $err(fn() => ft_team_rename($db, $tB, $team, 'X')) === 403 && $err(fn() => ft_team_set_role($db, $tB, $team, $tB, 'trainer')) === 403
        && $err(fn() => ft_team_remove($db, $tB, $team, $tA)) === 403 && $err(fn() => ft_team_delete($db, $tB, $team)) === 403);
    check('Letzter Trainer kann nicht austreten und sich nicht herabstufen', $err(fn() => ft_team_remove($db, $tA, $team, $tA)) === 409
        && $err(fn() => ft_team_set_role($db, $tA, $team, $tA, 'member')) === 409);
    $trainerInv = ft_team_invite($db, $tA, $team, 'trainer');
    check('Trainer-Link macht ein Mitglied zum Trainer', ft_team_join($db, $tB, $trainerInv['code'])['role'] === 'trainer' && ft_team_count($db, $team, 'trainer') === 2);
    ft_team_set_role($db, $tA, $team, $tB, 'member');
    check('Rolle ändern', ft_team_role($db, $team, $tB) === 'member');
    ft_team_revoke($db, $tA, $team, $trainerInv['id']);
    check('Zurückgezogener Link gilt nicht mehr', ft_team_invite_info($db, $trainerInv['code']) === null && $err(fn() => ft_team_join($db, $tC, $trainerInv['code'])) === 404
        && count(ft_teams_of($db, $tA)[0]['invites']) === 1);
    $db->prepare('UPDATE team_invites SET expires = ?')->execute([ft_iso(time() - 1)]);
    check('Abgelaufener Link gilt nicht mehr', ft_team_invite_info($db, $inv['code']) === null && ft_teams_of($db, $tA)[0]['invites'] === []);
    for ($i = 0; $i < TEAM_INVITES_MAX; $i++) ft_team_invite($db, $tA, $team, 'member');
    check('Höchstens ' . TEAM_INVITES_MAX . ' offene Links', $err(fn() => ft_team_invite($db, $tA, $team, 'member')) === 409);
    ft_team_remove($db, $tB, $team, $tB);
    check('Mitglied tritt aus', ft_team_role($db, $team, $tB) === null && ft_teams_of($db, $tB) === []);
    for ($i = 2; $i <= TEAMS_AS_TRAINER_MAX; $i++) ft_team_create($db, $tA, "Team $i");
    check('Höchstens ' . TEAMS_AS_TRAINER_MAX . ' Teams als Trainer', $err(fn() => ft_team_create($db, $tA, 'Eins zu viel')) === 409);
    // Übergabe beim Löschen: Team mit Mitgliedern → dienstältestes wird Trainer; Team allein → weg
    $db->prepare('DELETE FROM team_invites WHERE team_id = ?')->execute([$team]);
    $code = ft_team_invite($db, $tA, $team, 'member')['code'];
    ft_team_invite($db, $tA, $team + 1, 'member'); // Link in einem Team, das beim Löschen wegfällt
    ft_team_join($db, $tC, $code);
    ft_team_join($db, $tB, $code);
    $db->prepare('UPDATE team_members SET joined = ? WHERE user_id = ?')->execute(['2026-01-01T00:00:00Z', $tB]);
    $teamsBefore = (int) $db->query('SELECT COUNT(*) FROM teams')->fetchColumn();
    ft_delete_user($db, $tA);
    check('Account löschen: dienstältestes Mitglied wird Trainer', ft_team_role($db, $team, $tB) === 'trainer' && ft_team_role($db, $team, $tC) === 'member' && ft_team_count($db, $team) === 2);
    check('Account löschen: Teams ohne andere Mitglieder fallen weg', (int) $db->query('SELECT COUNT(*) FROM teams')->fetchColumn() === 1 && $teamsBefore === TEAMS_AS_TRAINER_MAX
        && (int) $db->query('SELECT COUNT(*) FROM team_invites WHERE team_id <> ' . $team)->fetchColumn() === 0);
    ft_team_delete($db, $tB, $team);
    check('Team löschen nimmt Mitglieder und Links mit', (int) $db->query('SELECT COUNT(*) FROM teams')->fetchColumn() === 0
        && (int) $db->query('SELECT COUNT(*) FROM team_members')->fetchColumn() === 0 && (int) $db->query('SELECT COUNT(*) FROM team_invites')->fetchColumn() === 0);

    // ===== Syncs zuordnen (lib/access.php) =====
    $t2 = ft_team_create($db, $tB, 'Damen');
    ft_team_join($db, $tC, ft_team_invite($db, $tB, $t2, 'member')['code']);
    $tD = $mk('fremd@example.org');
    sync_create($db, 'Vid_eins_01', 1, str_repeat('e', 64));
    sync_create($db, 'Vid_zwei_02', 1, str_repeat('f', 64));
    check('Ohne Zuordnung: keine Rechte über Accounts', sync_rights($db, 'Vid_eins_01', $tB) === ['edit' => false, 'assign' => false] && sync_owner($db, 'Vid_eins_01') === null);
    sync_assign($db, 'Vid_eins_01', $tB, $t2);
    sync_assign($db, 'Vid_zwei_02', $tC, 'me');
    check('Team: Trainer bearbeitet und ordnet zu, Mitglied bearbeitet, Fremde nichts',
        sync_rights($db, 'Vid_eins_01', $tB) === ['edit' => true, 'assign' => true] && sync_rights($db, 'Vid_eins_01', $tC) === ['edit' => true, 'assign' => false]
        && sync_rights($db, 'Vid_eins_01', $tD) === ['edit' => false, 'assign' => false] && sync_rights($db, 'Vid_eins_01', null)['edit'] === false);
    check('Account: nur der eigene', sync_rights($db, 'Vid_zwei_02', $tC) === ['edit' => true, 'assign' => true] && sync_rights($db, 'Vid_zwei_02', $tB)['edit'] === false);
    check('Einem fremden Team zuordnen geht nicht', $err(fn() => sync_assign($db, 'Vid_zwei_02', $tD, $t2)) === 404);
    $info = sync_access_info($db, 'Vid_eins_01', $tD, false);
    check('Eigentümer nur für Berechtigte', !array_key_exists('owner', $info) && sync_access_info($db, 'Vid_eins_01', $tC, false)['owner']['name'] === 'Damen'
        && sync_access_info($db, 'Vid_eins_01', null, true)['owner']['type'] === 'team' && !isset(sync_access_info($db, 'Vid_eins_01', null, true)['teams']));
    check('Syncs eines Teams und Accounts', array_column(syncs_owned($db, 'team_id', $t2), 'video_id') === ['Vid_eins_01'] && array_column(syncs_owned($db, 'user_id', $tC), 'video_id') === ['Vid_zwei_02']);
    sync_assign($db, 'Vid_eins_01', $tB, 'none');
    check('Zuordnung aufheben', sync_owner($db, 'Vid_eins_01') === null);
    sync_assign($db, 'Vid_eins_01', $tB, $t2);
    ft_delete_user($db, $tC);
    check('Account löschen nimmt seine Zuordnungen mit, Sync bleibt', sync_owner($db, 'Vid_zwei_02') === null && sync_row($db, 'Vid_zwei_02') !== null);
    ft_team_delete($db, $tB, $t2);
    check('Team löschen nimmt seine Zuordnungen mit', (int) $db->query('SELECT COUNT(*) FROM sync_owners')->fetchColumn() === 0 && sync_row($db, 'Vid_eins_01') !== null);
    $db->exec('DELETE FROM syncs');

    // ===== Eigener Stand am Account (lib/states.php) =====
    $sA = $mk('stand-a@example.org'); $sB = $mk('stand-b@example.org');
    $layer = json_decode('{"periods":{},"placed":{"11":900},"syncSource":null}'); // als Objekte wie in api/states.php
    $r1 = ft_state_put($db, $sA, 58668, 'lfIFpRsE55I', 0, $layer, json_decode('{"tags":[{"id":"a","v":1}]}'), null);
    check('Stand anlegen: Revision 1', $r1['rev'] === 1);
    $got = ft_state_get($db, $sA, 58668, 'lfIFpRsE55I');
    check('Leeres Objekt bleibt {} (nicht [])', json_encode($got['sync']) === '{"periods":{},"placed":{"11":900},"syncSource":null}', json_encode($got['sync']));
    check('Stand eines Accounts sieht kein anderer', ft_state_get($db, $sB, 58668, 'lfIFpRsE55I') === null && ft_states_list($db, $sB) === []);
    check('Veraltete Revision: Konflikt mit aktuellem Stand', ft_state_put($db, $sA, 58668, 'lfIFpRsE55I', 0, $layer, null, null)['conflict']['rev'] === 1);
    check('Passende Revision: Revision 2', ft_state_put($db, $sA, 58668, 'lfIFpRsE55I', 1, $layer, null, null)['rev'] === 2
        && ft_state_get($db, $sA, 58668, 'lfIFpRsE55I')['tags'] === null);
    ft_state_put($db, $sA, 58668, 'ohne-video', 0, $layer, null, null);
    check('Liste ohne Inhalte', count(ft_states_list($db, $sA)) === 2 && !isset(ft_states_list($db, $sA)[0]['sync']));
    check('Löschen nur mit passender Revision', isset(ft_state_delete($db, $sA, 58668, 'lfIFpRsE55I', 1)['conflict'])
        && ft_state_delete($db, $sA, 58668, 'lfIFpRsE55I', 2) === ['deleted' => true] && ft_state_get($db, $sA, 58668, 'lfIFpRsE55I') === null);
    try { ft_state_put($db, $sA, 1, 'ohne-video', 0, ['x' => str_repeat('a', STATE_MAX_BYTES)], null, null); check('Zu großer Stand abgelehnt', false); }
    catch (FtStateError $e) { check('Zu großer Stand abgelehnt', $e->status === 413); }
    check('Video-IDs: 11 Zeichen oder ohne-video', ft_state_video_ok('lfIFpRsE55I') && ft_state_video_ok('ohne-video') && !ft_state_video_ok('../x') && !ft_state_video_ok('ohne'));
    // Freigaben für ein Team (Schritt 5b)
    $sC = $mk('stand-c@example.org');
    $tm = ft_team_create($db, $sA, 'Freigabe-Team');
    ft_team_join($db, $sB, ft_team_invite($db, $sA, $tm, 'member')['code']);
    $teamsA = ft_state_teams($db, $sA, 58668, 'ohne-video');
    check('Freigaben: eigene Teams ohne Haken', $teamsA['exists'] && $teamsA['teams'] === [['id' => $tm, 'name' => 'Freigabe-Team', 'shared' => false]]);
    $fail = function (callable $f): ?int { try { $f(); return null; } catch (FtStateError | FtTeamError $e) { return $e->status; } };
    check('Nur eigene Stände und nur eigene Teams', $fail(fn() => ft_state_share($db, $sA, 1, 'ohne-video', $tm, true)) === 404
        && $fail(fn() => ft_state_share($db, $sC, 58668, 'ohne-video', $tm, true)) === 404);
    ft_state_share($db, $sA, 58668, 'ohne-video', $tm, true);
    ft_state_share($db, $sA, 58668, 'ohne-video', $tm, true); // zweimal schadet nicht
    $list = ft_shared_list($db, $sB);
    check('Mitglied sieht die Freigabe ohne Adresse', count($list) === 1 && $list[0]['von'] === $sA && $list[0]['von_rolle'] === 'trainer' && !$list[0]['mine']
        && !str_contains(json_encode($list), 'example.org'));
    check('Mitglied liest den freigegebenen Stand, Fremde nicht', ft_shared_get($db, $sB, $tm, $sA, 58668, 'ohne-video')['sync']->placed->{'11'} === 900
        && ft_shared_get($db, $sC, $tm, $sA, 58668, 'ohne-video') === null && ft_shared_get($db, $sB, $tm, $sA, 58668, 'lfIFpRsE55I') === null);
    ft_state_put($db, $sA, 58668, 'ohne-video', 1, json_decode('{"placed":{"11":950}}'), null, null);
    check('Freigabe ist live: neuer Stand sofort sichtbar', ft_shared_get($db, $sB, $tm, $sA, 58668, 'ohne-video')['sync']->placed->{'11'} === 950);
    ft_state_share($db, $sB, 58668, 'ohne-video', $tm, false); // fremde Freigabe abschalten geht nicht (nur eigene)
    check('Nur eigene Freigaben abschaltbar', count(ft_shared_list($db, $sB)) === 1);
    ft_state_put($db, $sB, 58668, 'ohne-video', 0, json_decode('{"placed":{}}'), null, null);
    ft_state_share($db, $sB, 58668, 'ohne-video', $tm, true);
    ft_team_remove($db, $sB, $tm, $sB);
    check('Wer austritt, nimmt seine Freigaben mit', (int) $db->query("SELECT COUNT(*) FROM state_shares WHERE user_id = $sB")->fetchColumn() === 0 && ft_shared_list($db, $sB) === []);
    ft_state_delete($db, $sA, 58668, 'ohne-video', 2);
    check('Stand gelöscht: Freigabe weg', (int) $db->query('SELECT COUNT(*) FROM state_shares')->fetchColumn() === 0);
    ft_state_put($db, $sA, 58668, 'ohne-video', 0, $layer, null, null);
    ft_state_share($db, $sA, 58668, 'ohne-video', $tm, true);
    ft_delete_user($db, $sA);
    check('Account löschen nimmt seine Stände und Freigaben mit', (int) $db->query("SELECT COUNT(*) FROM user_states WHERE user_id = $sA")->fetchColumn() === 0
        && (int) $db->query('SELECT COUNT(*) FROM state_shares')->fetchColumn() === 0);

    // ===== Playlisten am Account (lib/playlists.php) =====
    $pA = $mk('playlist-a@example.org'); $pB = $mk('playlist-b@example.org');
    $pl = fn(string $name, array $items = []) => json_decode(json_encode(['id' => 'Abcdefghij-_', 'name' => $name, 'created' => 'x', 'updated' => 'y',
        'items' => $items, 'extra' => new stdClass()]));
    $item = ['id' => 'aaaaaaaa', 'g' => 58668, 'v' => 'lfIFpRsE55I', 's' => 10.5, 'e' => 20, 'code' => 'Tor BAL', 'labels' => [['Spielzeit', '5:53']]];
    $pfail = function (callable $f): ?int { try { $f(); return null; } catch (FtPlaylistError $e) { return $e->status; } };
    check('Playlist anlegen: Revision 1', ft_playlist_put($db, $pA, 'Abcdefghij-_', 0, $pl('Überzahl', [$item]))['rev'] === 1);
    $got = ft_playlist_get($db, $pA, 'Abcdefghij-_');
    check('Playlist lesen: Inhalt unverändert, {} bleibt {}', $got['data']->name === 'Überzahl' && $got['data']->items[0]->s === 10.5
        && json_encode($got['data']->extra) === '{}', json_encode($got));
    check('Playlist eines Accounts sieht kein anderer', ft_playlist_get($db, $pB, 'Abcdefghij-_') === null && ft_playlists_list($db, $pB) === []);
    check('Gleiche ID bei einem anderen Account: eigene Playlist', ft_playlist_put($db, $pB, 'Abcdefghij-_', 0, $pl('Andere'))['rev'] === 1
        && ft_playlist_get($db, $pA, 'Abcdefghij-_')['data']->name === 'Überzahl');
    check('Playlist: veraltete Revision gibt Konflikt', ft_playlist_put($db, $pA, 'Abcdefghij-_', 0, $pl('X'))['conflict']['rev'] === 1
        && ft_playlist_put($db, $pA, 'Abcdefghij-_', 1, $pl('Neu'))['rev'] === 2);
    check('Playlist: ID muss passen, Name nötig, Szenen geprüft',
        $pfail(fn() => ft_playlist_put($db, $pA, 'Zzzzzzzzzzzz', 0, $pl('X'))) === 400
        && $pfail(fn() => ft_playlist_put($db, $pA, 'Abcdefghij-_', 2, $pl('   '))) === 400
        && $pfail(fn() => ft_playlist_put($db, $pA, 'Abcdefghij-_', 2, $pl(str_repeat('ä', 81)))) === 400
        && $pfail(fn() => ft_playlist_put($db, $pA, 'Abcdefghij-_', 2, $pl('X', [['v' => '../etc', 's' => 1, 'e' => 2]]))) === 400
        && $pfail(fn() => ft_playlist_put($db, $pA, 'Abcdefghij-_', 2, $pl('X', array_fill(0, PLAYLIST_ITEMS_MAX + 1, $item)))) === 400
        && ft_playlist_put($db, $pA, 'Abcdefghij-_', 2, $pl(str_repeat('ä', 80)))['rev'] === 3);
    check('Playlist löschen nur mit passender Revision', isset(ft_playlist_delete($db, $pA, 'Abcdefghij-_', 1)['conflict'])
        && ft_playlist_delete($db, $pA, 'Abcdefghij-_', 3) === ['deleted' => true] && ft_playlists_list($db, $pA) === []
        && ft_playlist_delete($db, $pA, 'Abcdefghij-_', 3) === ['deleted' => true]);
    // Team-Playlisten
    $pT = $mk('playlist-trainer@example.org'); $pM = $mk('playlist-mitglied@example.org'); $pX = $mk('playlist-fremd@example.org');
    $ptm = ft_team_create($db, $pT, 'Playlist-Team');
    ft_team_join($db, $pM, ft_team_invite($db, $pT, $ptm, 'member')['code']);
    ft_playlist_put($db, $pM, 'TeamListe-01', 0, json_decode(json_encode(['id' => 'TeamListe-01', 'name' => 'Vom Mitglied', 'items' => [$item]])));
    $tfail = function (callable $f): ?int { try { $f(); return null; } catch (FtPlaylistError | FtTeamError $e) { return $e->status; } };
    check('Team-Playlist: nur für eigene Teams, nur eigene Playlisten', $tfail(fn() => ft_playlist_set_team($db, $pX, 'TeamListe-01', $ptm)) === 404
        && $tfail(fn() => ft_playlist_set_team($db, $pM, 'Gibtsnicht01', $ptm)) === 404);
    check('Vor der Freigabe sieht das Team nichts', ft_team_playlists($db, $pT) === [] && ft_team_playlist_get($db, $pT, $pM, 'TeamListe-01') === null);
    ft_playlist_set_team($db, $pM, 'TeamListe-01', $ptm);
    $tl = ft_team_playlists($db, $pT);
    check('Trainer sieht die Team-Playlist ohne Adresse und darf bearbeiten', count($tl) === 1 && $tl[0]['name'] === 'Vom Mitglied' && $tl[0]['items'] === 1
        && $tl[0]['von'] === $pM && $tl[0]['von_rolle'] === 'member' && $tl[0]['can_edit'] && !str_contains(json_encode($tl), 'example.org'));
    check('Eigene Liste nennt das Team', ft_playlists_list($db, $pM)[0]['team_name'] === 'Playlist-Team' && ft_team_playlists($db, $pM) === []);
    check('Fremde sehen sie nicht', ft_team_playlists($db, $pX) === [] && ft_team_playlist_get($db, $pX, $pM, 'TeamListe-01') === null);
    $edit = json_decode(json_encode(['id' => 'TeamListe-01', 'name' => 'Vom Trainer geändert', 'items' => [$item]]));
    check('Trainer speichert mit Revision in die Playlist des Besitzers', ft_team_playlist_put($db, $pT, $pM, 'TeamListe-01', 1, $edit)['rev'] === 2
        && ft_playlist_get($db, $pM, 'TeamListe-01')['data']->name === 'Vom Trainer geändert'
        && ft_team_playlist_put($db, $pT, $pM, 'TeamListe-01', 1, $edit)['conflict']['rev'] === 2);
    // Trainer gibt eigene frei: Mitglied liest, darf aber nicht bearbeiten
    ft_playlist_put($db, $pT, 'TeamListe-02', 0, json_decode(json_encode(['id' => 'TeamListe-02', 'name' => 'Vom Trainer', 'items' => []])));
    ft_playlist_set_team($db, $pT, 'TeamListe-02', $ptm);
    $mg = ft_team_playlist_get($db, $pM, $pT, 'TeamListe-02');
    check('Mitglied liest Trainer-Playlist, nur lesen', $mg && !$mg['can_edit'] && $mg['von_rolle'] === 'trainer'
        && $tfail(fn() => ft_team_playlist_put($db, $pM, $pT, 'TeamListe-02', 1, json_decode(json_encode(['id' => 'TeamListe-02', 'name' => 'X', 'items' => []])))) === 403);
    ft_playlist_set_team($db, $pT, 'TeamListe-02', null);
    check('Wieder privat: Team sieht sie nicht mehr', ft_team_playlist_get($db, $pM, $pT, 'TeamListe-02') === null);
    ft_team_remove($db, $pM, $ptm, $pM);
    check('Wer austritt, nimmt seine Freigaben mit', ft_playlists_list($db, $pM)[0]['team_id'] === null && ft_team_playlists($db, $pT) === []);
    ft_team_join($db, $pM, ft_team_invite($db, $pT, $ptm, 'member')['code']);
    ft_playlist_set_team($db, $pM, 'TeamListe-01', $ptm);
    ft_team_delete($db, $pT, $ptm);
    check('Team gelöscht: Playlist wird privat und bleibt', ft_playlists_list($db, $pM)[0]['team_id'] === null
        && $db->query("SELECT visibility FROM playlists WHERE id = 'TeamListe-01'")->fetchColumn() === 'private');
    foreach ([$pT, $pM, $pX] as $u) ft_delete_user($db, $u);
    ft_delete_user($db, $pB);
    check('Account löschen nimmt seine Playlisten mit', (int) $db->query('SELECT COUNT(*) FROM playlists')->fetchColumn() === 0);

    // ===== Community-Ebene (lib/community.php) =====
    $cA = $mk('community-a@example.org'); $cB = $mk('community-b@example.org');
    $cfail = function (callable $f): ?int { try { $f(); return null; } catch (FtCommunityError $e) { return $e->status; } };
    $layerIn = json_decode(json_encode([
        'tags' => [
            ['id' => 't1', 'code' => 'shot', 'v' => 120.5, 'team' => 'home', 'outcome' => 'on', 'players' => ['home' => 7, 'guest' => null], 'comment' => 'Spieler Heim 7', 'loc' => ['x' => 8.5, 'y' => -2.25]],
            ['id' => 't2', 'code' => 'goalie', 'v' => 0, 'team' => 'home', 'players' => ['home' => 1, 'guest' => null]],
            ['id' => 't3', 'code' => 'special', 'v' => 30, 'comment' => 'Verletzung #12'],
            ['id' => 't4', 'code' => 'empty_net', 'v' => 3500, 'end' => null, 'team' => 'guest', 'x' => 'weg'],
        ],
        'complete' => ['1' => ['home' => true, 'guest' => 'ja']],
        'lineups' => ['9001' => ['home' => [7]]],
        'goalDesc' => ['9001' => ['origin' => 'fb:origin.transition', 'tag' => [], 'note' => 'Spieler Heim 7', 'raw' => ['pass_count' => 3]]],
    ]));
    $clean = ft_community_clean($layerIn);
    check('Community: Whitelist wie im Browser (ohne Spieler, Kommentare, Aufstellungen, Torhüter)',
        json_encode($clean, JSON_UNESCAPED_UNICODE) === '{"tags":[{"id":"t1","code":"shot","v":120.5,"team":"home","outcome":"on","loc":{"x":8.5,"y":-2.25}},{"id":"t4","code":"empty_net","v":3500,"team":"guest","end":null}],"complete":{"1":{"home":true}},"goalDesc":{"9001":{"origin":"fb:origin.transition","tag":[],"raw":{"pass_count":3}}}}',
        json_encode($clean, JSON_UNESCAPED_UNICODE));
    check('Community: ohne veröffentlichten Sync kein Veröffentlichen', $cfail(fn() => ft_community_publish($db, $cA, 'Comm_Vid_01', 4711, $layerIn)) === 409);
    sync_create($db, 'Comm_Vid_01', 4711, str_repeat('c', 64));
    check('Community: Sync eines anderen Spiels zählt nicht', $cfail(fn() => ft_community_publish($db, $cA, 'Comm_Vid_01', 4712, $layerIn)) === 409);
    check('Community: leere Ebene wird abgelehnt', $cfail(fn() => ft_community_publish($db, $cA, 'Comm_Vid_01', 4711, json_decode('{"tags":[{"code":"goalie","v":1}]}'))) === 400);
    $p1 = ft_community_publish($db, $cA, 'Comm_Vid_01', 4711, $layerIn, '2026-12-09T10:00:00Z');
    $p2 = ft_community_publish($db, $cA, 'Comm_Vid_01', 4711, $layerIn, '2026-12-09T11:00:00Z');
    check('Community: Veröffentlichen ergibt Versionen derselben Ebene', $p1['version'] === 1 && $p2['version'] === 2 && $p1['id'] === $p2['id'] && $p2['tags'] === 2 && $p2['goals'] === 1);
    $more = json_decode(json_encode(['tags' => [['code' => 'shot', 'v' => 5, 'team' => 'guest']], 'goalDesc' => ['9001' => ['origin' => 'fb:origin.transition'], '9002' => ['origin' => 'fb:origin.transition']]]));
    $pB = ft_community_publish($db, $cB, 'Comm_Vid_01', 4711, $more, '2026-12-09T09:00:00Z');
    $list = ft_community_list($db, 'Comm_Vid_01', $cA);
    check('Community: mehrere Ebenen pro Video, vollständigste zuerst, „mine“ ohne Adresse', count($list) === 2 && $list[0]['id'] === $pB['id'] && !$list[0]['mine'] && $list[1]['mine']
        && !str_contains(json_encode($list), 'example.org') && !array_key_exists('user_id', $list[0]));
    $best = ft_community_best($db, [4711, 9999]);
    check('Community: beste Ebene je Spiel', array_keys($best) === [4711] && $best[4711]['id'] === $pB['id']);
    $g = ft_community_get($db, $p1['id'], 1);
    check('Community: Version lesen, Daten gefiltert', $g['shown_version'] === 1 && count($g['versions']) === 2 && $g['data']->tags[0]->id === 't1' && !isset($g['data']->lineups)
        && ft_community_get($db, $p1['id'], 7) === null);
    $rep = ft_community_report($db, $p1['id'], 2, 'person', 'Enthält einen Namen', 'melder@example.org');
    check('Community: Melden prüft Grund, Text und Kontakt', $rep['layer_id'] === $p1['id'] && $cfail(fn() => ft_community_report($db, $p1['id'], 1, 'x', 'Text', null)) === 400
        && $cfail(fn() => ft_community_report($db, $p1['id'], 1, 'other', ' ', null)) === 400
        && $cfail(fn() => ft_community_report($db, $p1['id'], 1, 'other', 'Text', 'keine-adresse')) === 400
        && $cfail(fn() => ft_community_report($db, 999999, 1, 'other', 'Text', null)) === 404);
    check('Community: Meldungen für den Betreiber', count(ft_community_reports($db)) === 1 && ft_community_close_report($db, $rep['id'])
        && ft_community_reports($db) === [] && ft_community_reports($db, false)[0]['contact'] === null);
    ft_community_hide($db, $p1['id'], true);
    check('Community: ausgeblendet wird nicht mehr ausgeliefert, Besitzer sieht es', ft_community_get($db, $p1['id']) === null && count(ft_community_list($db, 'Comm_Vid_01')) === 1
        && ft_community_mine($db, $cA, 'Comm_Vid_01')['hidden'] === true && $cfail(fn() => ft_community_publish($db, $cA, 'Comm_Vid_01', 4711, $layerIn)) === 403);
    ft_community_hide($db, $p1['id'], false);
    check('Community: alle eigenen Ebenen', count(ft_community_mine_all($db, $cA)) === 1 && ft_community_mine_all($db, $cA)[0]['video_id'] === 'Comm_Vid_01');
    check('Community: zurückziehen löscht Ebene und Versionen', ft_community_withdraw($db, $cA, 'Comm_Vid_01') && !ft_community_withdraw($db, $cA, 'Comm_Vid_01')
        && ft_community_mine($db, $cA, 'Comm_Vid_01') === null
        && (int) $db->query('SELECT COUNT(*) FROM community_versions WHERE layer_id = ' . $p1['id'])->fetchColumn() === 0);
    for ($i = 0; $i < COMMUNITY_MAX_VERSIONS + 3; $i++) ft_community_publish($db, $cB, 'Comm_Vid_01', 4711, $more);
    check('Community: höchstens ' . COMMUNITY_MAX_VERSIONS . ' Versionen', (int) $db->query('SELECT COUNT(*) FROM community_versions WHERE layer_id = ' . $pB['id'])->fetchColumn() === COMMUNITY_MAX_VERSIONS);
    // Community-Playlisten
    $cpl = json_decode(json_encode(['id' => 'CommPlayl-01', 'name' => '  Überzahl  BAL ', 'items' => [
        ['id' => 'aaaaaaaa', 'g' => 58668, 'v' => 'lfIFpRsE55I', 's' => 10, 'e' => 20, 'code' => 'Tor BAL', 'side' => 'home', 'team' => 'Baltic Storms',
         'labels' => [['Spielstand', '1:0'], ['Spieler', '#7 Spieler Heim 7'], ['Auf dem Feld BAL', '#7'], ['Torhüter', '#1'], ['Torhüter raus', 'BAL']],
         'vocab' => ['fb:origin.transition', 'x'], 'note' => 'Spieler Heim 7 staffeln', 'ev' => 9001],
        ['id' => 'bbbbbbbb', 'g' => 58668, 'v' => 'kaputt', 's' => 1, 'e' => 2],
    ]]));
    $cp = ft_community_playlist_publish($db, $cA, 'CommPlayl-01', $cpl, '2026-12-09T12:00:00Z');
    $cg = ft_community_playlist_get($db, $cp['id']);
    check('Community-Playlist: ohne Notizen und Personen-Labels, Name aufgeräumt', $cp['version'] === 1 && $cp['items'] === 1 && $cg['name'] === 'Überzahl BAL'
        && $cg['data']->items[0]->labels == [['Spielstand', '1:0'], ['Torhüter raus', 'BAL']] && $cg['data']->items[0]->note === ''
        && $cg['data']->items[0]->vocab === ['fb:origin.transition'] && !str_contains(json_encode($cg, JSON_UNESCAPED_UNICODE), 'Spieler Heim') && $cg['teams'] === ['Baltic Storms']);
    check('Community-Playlist: neue Version, Liste ohne Besitzer', ft_community_playlist_publish($db, $cA, 'CommPlayl-01', $cpl)['version'] === 2
        && count(ft_community_playlists($db)) === 1 && !ft_community_playlists($db)[0]['mine'] && ft_community_playlists($db, $cA)[0]['mine']
        && !array_key_exists('user_id', ft_community_playlists($db)[0]));
    check('Community-Playlist: ID muss passen, Szenen nötig', $cfail(fn() => ft_community_playlist_publish($db, $cA, 'Andere-ID-01', $cpl)) === 400
        && $cfail(fn() => ft_community_playlist_publish($db, $cA, 'CommPlayl-02', json_decode('{"id":"CommPlayl-02","name":"Leer","items":[]}'))) === 400);
    $pr = ft_community_playlist_report($db, $cp['id'], 'person', 'Name in der Playlist', null);
    ft_community_playlist_hide($db, $cp['id'], true);
    check('Community-Playlist: melden und ausblenden', $pr['playlist'] === $cp['id'] && count(ft_community_playlist_reports($db)) === 1
        && ft_community_playlist_get($db, $cp['id']) === null && ft_community_playlists($db) === []
        && ft_community_playlist_mine($db, $cA, 'CommPlayl-01')['hidden'] === true
        && $cfail(fn() => ft_community_playlist_publish($db, $cA, 'CommPlayl-01', $cpl)) === 403);
    ft_community_playlist_hide($db, $cp['id'], false);
    check('Community-Playlist: zurückziehen', ft_community_playlist_withdraw($db, $cA, 'CommPlayl-01') && ft_community_playlist_mine($db, $cA, 'CommPlayl-01') === null
        && (int) $db->query('SELECT COUNT(*) FROM community_playlist_reports')->fetchColumn() === 0);
    ft_community_playlist_publish($db, $cA, 'CommPlayl-01', $cpl);
    ft_delete_user($db, $cA); ft_delete_user($db, $cB);
    check('Community: Account löschen nimmt seine Ebenen mit', (int) $db->query('SELECT COUNT(*) FROM community_layers')->fetchColumn() === 0
        && (int) $db->query('SELECT COUNT(*) FROM community_versions')->fetchColumn() === 0
        && (int) $db->query('SELECT COUNT(*) FROM community_playlists')->fetchColumn() === 0);

    // ===== Passkeys (lib/webauthn.php, lib/passkeys.php) =====
    [$cb] = wa_cbor_decode(cbor_enc(['a' => [1 => -7, -2 => new CborBytes("\x01\x02")], 'n' => 70000]));
    check('CBOR: Maps, negative Zahlen, Bytes, große Zahlen', $cb['a'][1] === -7 && wa_bytes($cb['a'][-2]) === "\x01\x02" && $cb['n'] === 70000);
    $paErr = function (callable $f): ?int { try { $f(); return null; } catch (FtPasskeyError $e) { return $e->status; } };
    $rp = ['id' => 'tag.example', 'origin' => 'https://tag.example'];
    check('RP-ID und Herkunft aus der Basisadresse', wa_rp_from_base('https://tag.floorballdashboard.app/') === ['id' => 'tag.floorballdashboard.app', 'origin' => 'https://tag.floorballdashboard.app']
        && wa_rp_from_base('http://localhost:8002') === ['id' => 'localhost', 'origin' => 'http://localhost:8002']);
    ft_login_request($db, 'pass@example.org', $send, 'x');
    preg_match('/#code=([\w-]+)/', end($sentMails)[2], $pm);
    $pu = ft_login_verify($db, $pm[1])['user'];
    $opt = ft_passkey_register_options($db, $pu, $rp);
    check('Passkey-Optionen: auffindbar, mit Verifizierung, ohne Attestation', $opt['authenticatorSelection']['residentKey'] === 'required'
        && $opt['authenticatorSelection']['userVerification'] === 'required' && $opt['attestation'] === 'none' && $opt['rp']['id'] === 'tag.example'
        && $opt['user']['name'] === 'pass@example.org' && $opt['user']['id'] !== (string) $pu['id'] && $opt['excludeCredentials'] === []);
    $fa = new FakeAuthenticator();
    $list = ft_passkey_register($db, $pu, $fa->create($opt), $opt['user']['id'], '', $rp);
    check('Passkey hinzufügen (ES256), Name aus der AAGUID', count($list) === 1 && $list[0]['name'] === 'iCloud-Schlüsselbund' && $list[0]['synced'] && $list[0]['last_used'] === null);
    check('Challenge der Registrierung nur einmal', $paErr(fn() => ft_passkey_register($db, $pu, $fa->create($opt), $opt['user']['id'], '', $rp)) === 400);
    $opt2 = ft_passkey_register_options($db, $pu, $rp);
    check('Zweiter Passkey: gleiche Kennung des Accounts, erster wird ausgeschlossen', $opt2['user']['id'] === $opt['user']['id']
        && $opt2['excludeCredentials'][0]['id'] === wa_b64u_encode($fa->credId));
    check('Gleichen Passkey nicht doppelt', $paErr(fn() => ft_passkey_register($db, $pu, $fa->create($opt2), $opt2['user']['id'], '', $rp)) === 409);
    $opt3 = ft_passkey_register_options($db, $pu, $rp);
    check('Falsche Herkunft bei der Registrierung abgelehnt', $paErr(fn() => ft_passkey_register($db, $pu, (new FakeAuthenticator())->create($opt3, 0x1d, 'https://boese.example'), $opt3['user']['id'], '', $rp)) === 400);
    $opt4 = ft_passkey_register_options($db, $pu, $rp);
    check('Ohne Verifizierung (Face ID/PIN) abgelehnt', $paErr(fn() => ft_passkey_register($db, $pu, (new FakeAuthenticator())->create($opt4, 0x01), $opt4['user']['id'], '', $rp)) === 400);
    $rsa = new FakeAuthenticator('RS256');
    $opt5 = ft_passkey_register_options($db, $pu, $rp);
    $list = ft_passkey_register($db, $pu, $rsa->create($opt5), $opt5['user']['id'], '  Windows   Laptop ', $rp);
    check('Passkey hinzufügen (RS256) mit eigenem Namen', count($list) === 2 && $list[1]['name'] === 'Windows Laptop');

    $lo = ft_passkey_login_options($db, $rp);
    check('Anmelde-Optionen ohne Adresse', $lo['rpId'] === 'tag.example' && $lo['allowCredentials'] === [] && $lo['userVerification'] === 'required');
    $lr = ft_passkey_login($db, $fa->get($lo, $opt['user']['id']), $rp);
    check('Mit Passkey anmelden (Zähler 0 wie iCloud)', $lr['user']['email'] === 'pass@example.org' && ft_session_user($db, $lr['token'])['id'] === $pu['id']
        && ft_passkey_list($db, $pu['id'])[0]['last_used'] !== null);
    check('Anmelde-Challenge nur einmal', $paErr(fn() => ft_passkey_login($db, $fa->get($lo, $opt['user']['id']), $rp)) === 400);
    $lo = ft_passkey_login_options($db, $rp);
    check('Mit RS256-Passkey anmelden', ft_passkey_login($db, $rsa->get($lo, $opt['user']['id']), $rp)['user']['id'] === $pu['id']);
    $lo = ft_passkey_login_options($db, $rp);
    $bad = $fa->get($lo, $opt['user']['id']); $bad['response']['signature'] = wa_b64u_encode(str_repeat("\x30", 70));
    check('Falsche Signatur abgelehnt', $paErr(fn() => ft_passkey_login($db, $bad, $rp)) === 401);
    $lo = ft_passkey_login_options($db, $rp);
    check('Passkey einer anderen Seite abgelehnt', $paErr(fn() => ft_passkey_login($db, $fa->get($lo, $opt['user']['id'], 0x1d, 'boese.example'), $rp)) === 401);
    $lo = ft_passkey_login_options($db, $rp);
    check('Unbekannter Passkey abgelehnt', $paErr(fn() => ft_passkey_login($db, (new FakeAuthenticator())->get($lo, $opt['user']['id']), $rp)) === 401);
    $lo = ft_passkey_login_options($db, $rp);
    check('Fremde Kennung des Accounts abgelehnt', $paErr(fn() => ft_passkey_login($db, $fa->get($lo, 'AAAAAAAAAAAAAAAAAAAAAA'), $rp)) === 401);
    // Zählender Passkey (Sicherheitsschlüssel): Zähler muss wachsen
    $hw = new FakeAuthenticator(); $hw->count = 5;
    $opt6 = ft_passkey_register_options($db, $pu, $rp);
    ft_passkey_register($db, $pu, $hw->create($opt6), $opt6['user']['id'], 'Schlüssel', $rp);
    $lo = ft_passkey_login_options($db, $rp);
    check('Zählender Passkey: wachsender Zähler gilt', ft_passkey_login($db, $hw->get($lo, $opt['user']['id']), $rp)['user']['id'] === $pu['id']);
    $hw->count = 3; $lo = ft_passkey_login_options($db, $rp);
    check('Zählender Passkey: zurückgesprungener Zähler abgelehnt', $paErr(fn() => ft_passkey_login($db, $hw->get($lo, $opt['user']['id']), $rp)) === 401);
    $db->prepare('UPDATE passkey_challenges SET expires = ?')->execute([ft_iso(time() - 1)]);
    $lo = ft_passkey_login_options($db, $rp);
    $db->prepare('UPDATE passkey_challenges SET expires = ?')->execute([ft_iso(time() - 1)]);
    check('Abgelaufene Challenge gilt nicht', $paErr(fn() => ft_passkey_login($db, $fa->get($lo, $opt['user']['id']), $rp)) === 400);
    $ids = array_column(ft_passkey_list($db, $pu['id']), 'id');
    check('Passkey umbenennen', ft_passkey_rename($db, $pu['id'], $ids[0], 'iPhone')[0]['name'] === 'iPhone'
        && $paErr(fn() => ft_passkey_rename($db, $pu['id'], $ids[0], '  ')) === 400);
    ft_login_request($db, 'fremd@example.org', $send, 'x');
    preg_match('/#code=([\w-]+)/', end($sentMails)[2], $pm2);
    $other = ft_login_verify($db, $pm2[1])['user'];
    ft_passkey_delete($db, $other['id'], $ids[0]);
    ft_passkey_rename($db, $other['id'], $ids[0], 'Gekapert');
    check('Fremde Passkeys lassen sich weder entfernen noch umbenennen', count(ft_passkey_list($db, $pu['id'])) === 3 && ft_passkey_list($db, $pu['id'])[0]['name'] === 'iPhone');
    $optOther = ft_passkey_register_options($db, $other, $rp);
    check('Challenge eines anderen Accounts gilt nicht', $paErr(fn() => ft_passkey_register($db, $pu, (new FakeAuthenticator())->create($optOther), $opt['user']['id'], '', $rp)) === 400);
    check('Passkey entfernen', count(ft_passkey_delete($db, $pu['id'], $ids[0])) === 2);
    $lo = ft_passkey_login_options($db, $rp);
    check('Entfernter Passkey meldet nicht mehr an', $paErr(fn() => ft_passkey_login($db, $fa->get($lo, $opt['user']['id']), $rp)) === 401);
    ft_passkey_register_options($db, $pu, $rp);
    ft_delete_user($db, $pu['id']); ft_delete_user($db, $other['id']);
    check('Account löschen nimmt Passkeys und Challenges mit', (int) $db->query('SELECT COUNT(*) FROM passkeys')->fetchColumn() === 0
        && (int) $db->query('SELECT COUNT(*) FROM passkey_challenges WHERE user_id IS NOT NULL')->fetchColumn() === 0);

    // ===== Sterne (lib/favorites.php) =====
    $fvErr = function (callable $f): ?int { try { $f(); return null; } catch (FtFavError $e) { return $e->status; } };
    $fg = fn(int $g, string $at = '2026-12-11T10:00:00.000Z') => ['k' => "game:$g:lfIFpRsE55I", 't' => 'game', 'title' => "Spiel $g", 'sub' => '', 'href' => "./?spiel=$g&video=lfIFpRsE55I", 'at' => $at];
    check('Stern prüfen: gültig, javascript:-Link und fremde Adresse abgelehnt, Art muss passen',
        ft_fav_clean($fg(1)) !== null && ft_fav_clean(['href' => 'javascript:alert(1)'] + $fg(1)) === null
        && ft_fav_clean(['href' => 'https://boese.example/?x'] + $fg(1)) === null && ft_fav_clean(['t' => 'pl'] + $fg(1)) === null
        && ft_fav_clean(['k' => 'game:'] + $fg(1)) === null && ft_fav_clean(['title' => ''] + $fg(1)) === null);
    $sc = ['k' => 'scene:1:lfIFpRsE55I:e9:Tor BAL', 't' => 'scene', 'title' => 'Tor BAL', 'sub' => '', 'href' => './?spiel=1&t=5&modus=ansehen', 'at' => '2026-12-11T10:00:00.000Z',
        'item' => ['v' => 'lfIFpRsE55I', 's' => 5, 'e' => 15, 'labels' => [['Spieler', '#7']]]];
    check('Szenen-Stern braucht Momentaufnahme mit Video, höchstens ' . FAV_ITEM_MAX . ' Bytes', ft_fav_clean($sc) !== null
        && ft_fav_clean(['item' => null] + $sc) === null && ft_fav_clean(['item' => ['v' => 'x']] + $sc) === null
        && ft_fav_clean(['item' => ['v' => 'lfIFpRsE55I', 'pad' => str_repeat('x', FAV_ITEM_MAX)]] + $sc) === null);
    ft_login_request($db, 'stern@example.org', $send, 'x');
    preg_match('/#code=([\w-]+)/', end($sentMails)[2], $fm);
    $fu = ft_login_verify($db, $fm[1])['user']['id'];
    $list = ft_favs_apply($db, $fu, [$fg(1, '2026-12-11T10:00:01.000Z'), $fg(2, '2026-12-11T10:00:02.000Z'), $sc, ['k' => 'kaputt']], []);
    check('Sterne speichern, neueste zuerst, ungültige fallen weg', array_column($list, 'k') === ['game:2:lfIFpRsE55I', 'game:1:lfIFpRsE55I', 'scene:1:lfIFpRsE55I:e9:Tor BAL']
        && $list[2]['item']['labels'][0][1] === '#7');
    $list = ft_favs_apply($db, $fu, [['title' => 'Neu'] + $fg(1, '2026-12-11T10:00:01.000Z')], ['game:2:lfIFpRsE55I']);
    check('Stern ersetzen und entfernen', array_column($list, 'k') === ['game:1:lfIFpRsE55I', 'scene:1:lfIFpRsE55I:e9:Tor BAL'] && $list[0]['title'] === 'Neu');
    ft_login_request($db, 'stern2@example.org', $send, 'x');
    preg_match('/#code=([\w-]+)/', end($sentMails)[2], $fm2);
    $fu2 = ft_login_verify($db, $fm2[1])['user']['id'];
    check('Sterne sind privat', ft_favs_list($db, $fu2) === [] && count(ft_favs_list($db, $fu)) === 2);
    $many = array_map(fn($i) => $fg(1000 + $i), range(1, FAVS_MAX));
    check('Mehr als ' . FAVS_MAX . ' Sterne: abgelehnt, nichts geändert', $fvErr(fn() => ft_favs_apply($db, $fu, $many, [])) === 409 && count(ft_favs_list($db, $fu)) === 2);
    ft_delete_user($db, $fu); ft_delete_user($db, $fu2);
    check('Account löschen nimmt die Sterne mit', (int) $db->query('SELECT COUNT(*) FROM favorites')->fetchColumn() === 0);

    // ===== Mail (lib/mail.php) =====
    $msg = ft_mail_message('noreply@example.org', 'a@b.de', 'Anmelden bei FloorTag', "Zeile 1\n.Punkt\nÄ", 0);
    [$head, $mbody] = explode("\r\n\r\n", $msg, 2);
    check('Mail: Kopfzeilen mit CRLF, Betreff kodiert, Text als Base64', str_contains($head, "Subject: =?UTF-8?B?" . base64_encode('Anmelden bei FloorTag') . "?=")
        && str_contains($head, 'Content-Transfer-Encoding: base64') && !preg_match("/[^\r]\n/", $msg)
        && base64_decode(str_replace("\r\n", '', $mbody)) === "Zeile 1\r\n.Punkt\r\nÄ");
    check('Mail: Zeilenumbrüche im Betreff werden entfernt', !str_contains(ft_mail_message('a@b.de', 'c@d.de', "x\r\nBcc: e@f.de", 't'), "\r\nBcc:"));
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
