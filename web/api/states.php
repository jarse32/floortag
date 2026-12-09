<?php
/**
 * FloorTag – eigener Stand am Account (Logik in lib/states.php, Abgleich im Browser in js/cloud.js)
 *
 * Nur angemeldet. Nur JSON.
 * GET  api/states.php                          → { states: [{ game_id, video_id, rev, updated }] }
 * GET  api/states.php?spiel=58668&video=ID     → { game_id, video_id, rev, updated, sync, tags, meta }  (404: keiner)
 * POST { action: put, game_id, video_id, base_rev, sync, tags, meta } → { rev, updated }
 * POST { action: delete, game_id, video_id, base_rev }                → { deleted: true }
 * Passt base_rev nicht: 409 { error, current } mit dem aktuellen Stand (oder null), der Browser führt zusammen.
 */

require_once __DIR__ . '/lib/auth.php';
require_once __DIR__ . '/lib/states.php';

const STATES_MAX_BODY = 2000000;
const STATES_WRITES_PER_MIN = 120; // pro Account

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

function respond(int $status, array $data): never {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

try {
    $db = ft_db();
} catch (Throwable $e) {
    error_log('FloorTag states: Datenbank nicht erreichbar: ' . get_class($e) . ' ' . $e->getMessage());
    respond(503, ['error' => 'Der Abgleich mit dem Account ist gerade nicht erreichbar.']);
}

try {
    $method = $_SERVER['REQUEST_METHOD'];
    if ($method !== 'GET' && $method !== 'POST') respond(405, ['error' => 'Nur GET und POST sind erlaubt.']);
    $user = ft_session_user($db, (string) ($_COOKIE['ft_session'] ?? ''));
    if (!$user) respond(401, ['error' => 'Bitte melde dich an.']);
    $uid = (int) $user['id'];

    if ($method === 'GET') {
        if (!isset($_GET['spiel'])) respond(200, ['states' => ft_states_list($db, $uid)]);
        $g = (string) $_GET['spiel']; $v = (string) ($_GET['video'] ?? '');
        if (!ctype_digit($g) || strlen($g) > 9 || !ft_state_video_ok($v)) respond(400, ['error' => 'Ungültiges Spiel oder Video.']);
        $row = ft_state_get($db, $uid, (int) $g, $v);
        if (!$row) respond(404, ['error' => 'Für dieses Spiel gibt es keinen Stand am Account.']);
        respond(200, $row);
    }

    // Nur JSON: fremde Seiten können per Formular kein application/json schicken
    if (!str_starts_with(strtolower((string) ($_SERVER['CONTENT_TYPE'] ?? '')), 'application/json')) respond(415, ['error' => 'Nur JSON wird angenommen.']);
    $raw = file_get_contents('php://input', false, null, 0, STATES_MAX_BODY + 1);
    if (strlen((string) $raw) > STATES_MAX_BODY) respond(413, ['error' => 'Der Stand ist zu groß.']);
    $in = json_decode((string) $raw, true);
    $layers = json_decode((string) $raw); // Ebenen als Objekte, damit {} nicht zu [] wird
    if (!is_array($in) || !is_object($layers)) respond(400, ['error' => 'Ungültige Anfrage.']);
    $g = $in['game_id'] ?? null; $v = (string) ($in['video_id'] ?? ''); $base = $in['base_rev'] ?? null;
    if (!is_int($g) || $g <= 0 || $g > 999999999 || !ft_state_video_ok($v) || !is_int($base) || $base < 0) respond(400, ['error' => 'Ungültiges Spiel, Video oder Revision.']);
    if (!ft_take_budget($db, "states:$uid", STATES_WRITES_PER_MIN)) respond(429, ['error' => 'Gerade wird sehr viel gespeichert. Der Abgleich versucht es gleich noch einmal.']);

    $res = match ($in['action'] ?? null) {
        'put' => ft_state_put($db, $uid, $g, $v, $base, $layers->sync ?? null, $layers->tags ?? null, $layers->meta ?? null),
        'delete' => ft_state_delete($db, $uid, $g, $v, $base),
        default => respond(400, ['error' => 'Unbekannte Aktion.']),
    };
    if (array_key_exists('conflict', $res)) respond(409, ['error' => 'Der Stand am Account hat sich inzwischen geändert.', 'current' => $res['conflict']]);
    respond(200, $res);
} catch (FtStateError $e) {
    respond($e->status, ['error' => $e->getMessage()]);
} catch (Throwable $e) {
    error_log('FloorTag states: ' . get_class($e) . ' ' . $e->getMessage());
    respond(500, ['error' => 'Beim Abgleich ist etwas schiefgegangen.']);
}
