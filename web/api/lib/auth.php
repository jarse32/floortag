<?php
/**
 * FloorTag – Accounts mit Anmeldung per Link in der E-Mail (Etappe 4, Schritt 3)
 *
 * - Kein Passwort. Gespeichert wird nur die E-Mail-Adresse (klein geschrieben) mit Anlage- und letztem Anmeldedatum.
 * - Einmal-Code (15 Minuten, einmal benutzbar) und Session (90 Tage, verlängert sich bei Nutzung) nur als SHA-256-Hash.
 * - Höchstens 3 Mails pro Adresse und Stunde (Budget über den Hash der Adresse), dazu ein gemeinsames Budget pro Minute.
 * - Accounts, die ein Jahr nicht benutzt wurden, löscht ft_auth_cleanup().
 * - Zusätzlich lässt sich mit Passkeys anmelden (lib/passkeys.php); der Link per Mail bleibt immer möglich.
 * Logik ohne HTTP, damit sie sich direkt testen lässt; die Schnittstelle ist api/auth.php.
 */

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/teams.php';

const LOGIN_CODE_SEC = 15 * 60;
const SESSION_SEC = 90 * 86400;
const SESSION_TOUCH_SEC = 86400;         // last_seen/expires höchstens einmal am Tag nachziehen
const ACCOUNT_IDLE_SEC = 365 * 86400;    // ungenutzte Accounts werden danach gelöscht
const LOGIN_MAILS_PER_HOUR = 3;
const LOGIN_MAILS_PER_MIN = 20;          // für alle zusammen

function ft_iso(int $ts): string { return gmdate('Y-m-d\TH:i:s\Z', $ts); }
function ft_random_token(int $bytes = 32): string { return rtrim(strtr(base64_encode(random_bytes($bytes)), '+/', '-_'), '='); }

// Adresse prüfen und vereinheitlichen; null, wenn sie keine gültige Adresse ist
function ft_normalize_email(string $email): ?string {
    $e = mb_strtolower(trim($email));
    if ($e === '' || strlen($e) > 254 || preg_match('/[\r\n]/', $e)) return null;
    return filter_var($e, FILTER_VALIDATE_EMAIL) ? $e : null;
}

// Mail mit Anmeldelink anfordern. $send(string $to, string $subject, string $text) verschickt.
// Ergebnis: 'sent', 'limited' (zu viele Mails an diese Adresse, nach außen wie 'sent'), 'busy' (gemeinsames Budget) oder 'invalid'.
function ft_login_request(PDO $db, string $email, callable $send, string $baseUrl): string {
    $email = ft_normalize_email($email);
    if ($email === null) return 'invalid';
    if (!ft_take_budget($db, 'login:' . substr(hash('sha256', $email), 0, 32), LOGIN_MAILS_PER_HOUR, 3600)) return 'limited';
    if (!ft_take_budget($db, 'mail', LOGIN_MAILS_PER_MIN)) return 'busy';
    $code = ft_random_token(24);
    $now = time();
    $db->prepare('INSERT INTO login_codes (code_hash, email, created, expires) VALUES (?, ?, ?, ?)')
        ->execute([hash('sha256', $code), $email, ft_iso($now), ft_iso($now + LOGIN_CODE_SEC)]);
    try {
        $send($email, 'Anmelden bei FloorTag', ft_login_mail_text(rtrim($baseUrl, '/') . '/anmelden.html#code=' . $code));
    } catch (Throwable $e) {
        $db->prepare('DELETE FROM login_codes WHERE code_hash = ?')->execute([hash('sha256', $code)]);
        throw $e;
    }
    return 'sent';
}

function ft_login_mail_text(string $link): string {
    return "Hallo,\n\nmit diesem Link meldest du dich bei FloorTag an:\n\n$link\n\n"
        . "Der Link gilt 15 Minuten und nur einmal. Auf der Seite klickst du dann auf „Jetzt anmelden“.\n\n"
        . "Du hast keine Anmeldung angefordert? Dann ignoriere diese Mail einfach, es passiert nichts.\n\n"
        . "FloorTag · tag.floorballdashboard.app\n"
        . "Impressum: https://floorballdashboard.app/impressum/\n"
        . "Datenschutz: https://floorballdashboard.app/datenschutz/#floortag\n";
}

// Einmal-Code einlösen: legt den Account beim ersten Mal an und eröffnet eine Session.
// Gibt ['user' => [...], 'token' => Session-Token, 'expires' => Zeitstempel] zurück oder null (unbekannt, abgelaufen, schon benutzt).
function ft_login_verify(PDO $db, string $code): ?array {
    if ($code === '' || strlen($code) > 100) return null;
    return ft_transaction($db, function (PDO $db) use ($code): ?array {
        $st = $db->prepare('SELECT email, expires FROM login_codes WHERE code_hash = ?' . ft_for_update($db));
        $st->execute([hash('sha256', $code)]);
        $row = $st->fetch();
        if (!$row) return null;
        $db->prepare('DELETE FROM login_codes WHERE code_hash = ?')->execute([hash('sha256', $code)]);
        $now = time();
        if ($row['expires'] <= ft_iso($now)) return null;
        $user = ft_user_by_email($db, $row['email']);
        if ($user) {
            $db->prepare('UPDATE users SET last_login = ? WHERE id = ?')->execute([ft_iso($now), $user['id']]);
        } else {
            $db->prepare('INSERT INTO users (email, created, last_login) VALUES (?, ?, ?)')->execute([$row['email'], ft_iso($now), ft_iso($now)]);
            $user = ft_user_by_email($db, $row['email']);
        }
        return ['user' => $user] + ft_session_create($db, $user['id'], $now);
    });
}

// Neue Session für einen Account (Link in der Mail oder Passkey): ['token' => …, 'expires' => Zeitstempel]
function ft_session_create(PDO $db, int $userId, int $now): array {
    $token = ft_random_token();
    $db->prepare('INSERT INTO sessions (token_hash, user_id, created, expires, last_seen) VALUES (?, ?, ?, ?, ?)')
        ->execute([hash('sha256', $token), $userId, ft_iso($now), ft_iso($now + SESSION_SEC), ft_iso($now)]);
    return ['token' => $token, 'expires' => $now + SESSION_SEC];
}

function ft_user_by_email(PDO $db, string $email): ?array {
    $st = $db->prepare('SELECT id, email, created FROM users WHERE email = ?');
    $st->execute([$email]);
    $u = $st->fetch();
    if (!$u) return null;
    $u['id'] = (int) $u['id'];
    return $u;
}

// Account zur Session oder null. Nutzung verlängert die Session (höchstens einmal am Tag geschrieben);
// $renewed bekommt dann den neuen Ablauf, damit das Cookie mitwachsen kann.
function ft_session_user(PDO $db, string $token, ?int &$renewed = null): ?array {
    $renewed = null;
    if ($token === '' || strlen($token) > 100) return null;
    $now = time();
    $st = $db->prepare('SELECT u.id, u.email, u.created, s.last_seen FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ?');
    $st->execute([hash('sha256', $token), ft_iso($now)]);
    $u = $st->fetch();
    if (!$u) return null;
    if ($u['last_seen'] <= ft_iso($now - SESSION_TOUCH_SEC)) {
        $db->prepare('UPDATE sessions SET last_seen = ?, expires = ? WHERE token_hash = ?')->execute([ft_iso($now), ft_iso($now + SESSION_SEC), hash('sha256', $token)]);
        $db->prepare('UPDATE users SET last_login = ? WHERE id = ?')->execute([ft_iso($now), $u['id']]);
        $renewed = $now + SESSION_SEC;
    }
    return ['id' => (int) $u['id'], 'email' => $u['email'], 'created' => $u['created']];
}

function ft_logout(PDO $db, string $token): void {
    $db->prepare('DELETE FROM sessions WHERE token_hash = ?')->execute([hash('sha256', $token)]);
}

// Account mit allem, was an ihm hängt, sofort löschen (Sessions, Codes, Mitgliedschaften). Ist er einziger Trainer
// eines Teams, wird vorher das dienstälteste Mitglied Trainer (ft_team_handover).
function ft_delete_user(PDO $db, int $userId): void {
    ft_transaction($db, function (PDO $db) use ($userId): void {
        $st = $db->prepare('SELECT email FROM users WHERE id = ?');
        $st->execute([$userId]);
        $email = $st->fetchColumn();
        if ($email !== false) $db->prepare('DELETE FROM login_codes WHERE email = ?')->execute([$email]);
        ft_team_handover($db, $userId);
        $db->prepare('DELETE FROM team_members WHERE user_id = ?')->execute([$userId]);
        $db->prepare('DELETE FROM state_shares WHERE user_id = ?')->execute([$userId]);
        $db->prepare('DELETE FROM playlists WHERE user_id = ?')->execute([$userId]);
        // Community-Ebenen samt Versionen und Meldungen (SQLite prüft Fremdschlüssel nicht immer)
        $db->prepare('DELETE FROM community_reports WHERE layer_id IN (SELECT id FROM community_layers WHERE user_id = ?)')->execute([$userId]);
        $db->prepare('DELETE FROM community_versions WHERE layer_id IN (SELECT id FROM community_layers WHERE user_id = ?)')->execute([$userId]);
        $db->prepare('DELETE FROM community_layers WHERE user_id = ?')->execute([$userId]);
        $db->prepare('DELETE FROM community_playlist_reports WHERE playlist_ref IN (SELECT id FROM community_playlists WHERE user_id = ?)')->execute([$userId]);
        $db->prepare('DELETE FROM community_playlists WHERE user_id = ?')->execute([$userId]);
        $db->prepare('DELETE FROM user_states WHERE user_id = ?')->execute([$userId]);
        $db->prepare('DELETE FROM passkey_challenges WHERE user_id = ?')->execute([$userId]);
        $db->prepare('DELETE FROM passkeys WHERE user_id = ?')->execute([$userId]);
        $db->prepare('DELETE FROM favorites WHERE user_id = ?')->execute([$userId]);
        $db->prepare('DELETE FROM sessions WHERE user_id = ?')->execute([$userId]);
        $db->prepare('DELETE FROM users WHERE id = ?')->execute([$userId]);
    });
}

// Aufräumen: abgelaufene Codes und Sessions, ein Jahr ungenutzte Accounts, alte Mail-Budgets (enthalten Hashes von Adressen)
function ft_auth_cleanup(PDO $db, ?int $now = null): void {
    $now ??= time();
    $db->prepare('DELETE FROM login_codes WHERE expires <= ?')->execute([ft_iso($now)]);
    $db->prepare('DELETE FROM sessions WHERE expires <= ?')->execute([ft_iso($now)]);
    $db->prepare('DELETE FROM passkey_challenges WHERE expires <= ?')->execute([ft_iso($now)]);
    $idle = $db->prepare('SELECT id FROM users WHERE last_login <= ?');
    $idle->execute([ft_iso($now - ACCOUNT_IDLE_SEC)]);
    foreach ($idle->fetchAll(PDO::FETCH_COLUMN) as $id) ft_delete_user($db, (int) $id);
    $db->prepare("DELETE FROM rate_limits WHERE bucket LIKE 'login:%' AND win < ?")->execute([intdiv($now, 3600)]);
}
