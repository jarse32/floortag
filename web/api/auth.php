<?php
/**
 * FloorTag – Anmeldung per Link in der E-Mail (Logik in lib/auth.php)
 *
 * GET  api/auth.php                                  → { user: { email, created } | null }
 * POST api/auth.php { action: "request", email }     → { ok: true }   Mail mit Link anfordern (Antwort immer gleich,
 *                                                       ob es die Adresse schon gibt oder nicht)
 * POST api/auth.php { action: "verify", code }       → { user }       Code aus dem Link einlösen, setzt das Session-Cookie
 * POST api/auth.php { action: "logout" }             → { user: null }
 * POST api/auth.php { action: "delete" }             → { deleted: true }  Account sofort löschen (nur angemeldet)
 *
 * Passkeys (Logik in lib/passkeys.php):
 * POST { action: "passkey_login_options" }           → { options }    Challenge für navigator.credentials.get()
 * POST { action: "passkey_login", credential }       → { user }       anmelden, setzt das Session-Cookie
 * nur angemeldet:
 * POST { action: "passkey_list" }                    → { passkeys }
 * POST { action: "passkey_options" }                 → { options }    für navigator.credentials.create()
 * POST { action: "passkey_add", credential, handle, name } → { passkeys }
 * POST { action: "passkey_rename", id, name }        → { passkeys }
 * POST { action: "passkey_delete", id }              → { passkeys }
 *
 * - POST nur mit Content-Type application/json; zusammen mit SameSite=Lax schützt das vor fremden Formularen.
 * - Session-Cookie ft_session: HttpOnly, SameSite=Lax, Secure bei HTTPS, Pfad /.
 * - Der Link in der Mail zeigt auf FLOORTAG_BASE_URL (config.php) bzw. FT_BASE_URL, nie auf den Host der Anfrage.
 */

require_once __DIR__ . '/lib/auth.php';
require_once __DIR__ . '/lib/mail.php';
require_once __DIR__ . '/lib/passkeys.php';

const SESSION_COOKIE = 'ft_session';

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

function respond(int $status, array $data): never {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function set_session_cookie(string $value, int $expires): void {
    setcookie(SESSION_COOKIE, $value, ['expires' => $expires, 'path' => '/', 'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
        'httponly' => true, 'samesite' => 'Lax']);
}
// Was die Seite über den Account erfährt: id (nur zum Zuordnen der Abgleich-Basen in cloud.js), Adresse, Anlagedatum
function public_user(?array $u): ?array { return $u ? ['id' => (int) $u['id'], 'email' => $u['email'], 'created' => $u['created']] : null; }

try {
    $db = ft_db();
} catch (Throwable $e) {
    error_log('FloorTag auth: Datenbank nicht erreichbar: ' . get_class($e) . ' ' . $e->getMessage());
    respond(503, ['error' => 'Die Anmeldung ist gerade nicht erreichbar.']);
}

$token = (string) ($_COOKIE[SESSION_COOKIE] ?? '');
$method = $_SERVER['REQUEST_METHOD'];

try {
    if ($method === 'GET') {
        $user = $token !== '' ? ft_session_user($db, $token, $renewed) : null;
        if ($token !== '' && !$user) set_session_cookie('', 1);          // abgelaufenes Cookie wegräumen
        if ($user && $renewed) set_session_cookie($token, $renewed);
        respond(200, ['user' => public_user($user)]);
    }
    if ($method !== 'POST') respond(405, ['error' => 'Nur GET und POST sind erlaubt.']);
    if (!str_starts_with(strtolower((string) ($_SERVER['CONTENT_TYPE'] ?? '')), 'application/json')) respond(415, ['error' => 'Nur JSON wird angenommen.']);
    $in = json_decode((string) file_get_contents('php://input', false, null, 0, 20000), true);
    if (!is_array($in)) respond(400, ['error' => 'Ungültige Anfrage.']);

    switch ($in['action'] ?? null) {
        case 'request':
            ft_auth_cleanup($db);
            $base = ft_db_setting('FT_BASE_URL', 'FLOORTAG_BASE_URL') ?: 'https://tag.floorballdashboard.app';
            try {
                $result = ft_login_request($db, (string) ($in['email'] ?? ''), 'ft_send_mail', $base);
            } catch (FtMailNotConfigured $e) {
                respond(503, ['error' => 'Der Mailversand ist noch nicht eingerichtet.']);
            } catch (FtMailError $e) {
                error_log('FloorTag auth: ' . $e->getMessage());
                respond(502, ['error' => 'Die Mail ließ sich gerade nicht verschicken. Versuch es gleich noch einmal.']);
            }
            if ($result === 'invalid') respond(400, ['error' => 'Bitte eine gültige E-Mail-Adresse eingeben.']);
            if ($result === 'busy') respond(429, ['error' => 'Gerade melden sich viele an. Versuch es in einer Minute noch einmal.']);
            respond(200, ['ok' => true]); // 'sent' und 'limited' sehen gleich aus
        case 'verify':
            $r = ft_login_verify($db, (string) ($in['code'] ?? ''));
            if (!$r) respond(400, ['error' => 'Der Link ist abgelaufen oder wurde schon benutzt. Fordere einfach einen neuen an.']);
            if ($token !== '') ft_logout($db, $token); // alte Session in diesem Browser ersetzen
            set_session_cookie($r['token'], $r['expires']);
            respond(200, ['user' => public_user($r['user'])]);
        case 'logout':
            if ($token !== '') ft_logout($db, $token);
            set_session_cookie('', 1);
            respond(200, ['user' => null]);
        case 'delete':
            $user = $token !== '' ? ft_session_user($db, $token) : null;
            if (!$user) respond(401, ['error' => 'Du bist nicht angemeldet.']);
            ft_delete_user($db, $user['id']);
            set_session_cookie('', 1);
            respond(200, ['deleted' => true]);
        case 'passkey_login_options':
            respond(200, ['options' => ft_passkey_login_options($db, ft_passkey_rp())]);
        case 'passkey_login':
            $r = ft_passkey_login($db, is_array($in['credential'] ?? null) ? $in['credential'] : [], ft_passkey_rp());
            if ($token !== '') ft_logout($db, $token);
            set_session_cookie($r['token'], $r['expires']);
            respond(200, ['user' => public_user($r['user'])]);
        case 'passkey_list':
        case 'passkey_options':
        case 'passkey_add':
        case 'passkey_rename':
        case 'passkey_delete':
            $user = $token !== '' ? ft_session_user($db, $token) : null;
            if (!$user) respond(401, ['error' => 'Du bist nicht angemeldet.']);
            respond(200, match ($in['action']) {
                'passkey_list' => ['passkeys' => ft_passkey_list($db, $user['id'])],
                'passkey_options' => ['options' => ft_passkey_register_options($db, $user, ft_passkey_rp())],
                'passkey_add' => ['passkeys' => ft_passkey_register($db, $user, is_array($in['credential'] ?? null) ? $in['credential'] : [],
                    (string) ($in['handle'] ?? ''), (string) ($in['name'] ?? ''), ft_passkey_rp())],
                'passkey_rename' => ['passkeys' => ft_passkey_rename($db, $user['id'], (int) ($in['id'] ?? 0), (string) ($in['name'] ?? ''))],
                'passkey_delete' => ['passkeys' => ft_passkey_delete($db, $user['id'], (int) ($in['id'] ?? 0))],
            });
        default:
            respond(400, ['error' => 'Unbekannte Aktion.']);
    }
} catch (FtPasskeyError $e) {
    respond($e->status, ['error' => $e->getMessage()]);
} catch (Throwable $e) {
    error_log('FloorTag auth: ' . get_class($e) . ' ' . $e->getMessage());
    respond(500, ['error' => 'Da ist etwas schiefgegangen. Versuch es später noch einmal.']);
}
